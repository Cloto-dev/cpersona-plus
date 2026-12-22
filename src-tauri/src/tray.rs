//! The app's icon in the menu bar (macOS) or the tray (Windows, Linux). It keeps the
//! app running while its window is closed: closing the window hides it, and the app
//! ends only when it is quit.
//!
//! A click on the icon opens the system's own menu: the service's state in words, a line
//! that opens the window, one that stops the service or starts it again, and one that
//! quits. On Linux a right click opens it, and a left click, where the desktop hands it to
//! the app, opens the window.
//!
//! The icon and the menu show one store (`shown`). Its state is looked at again every
//! `LOOK_EVERY`, and when the app has done something to a service. Whether a service runs
//! is told by its proof, which is not use, so a resident app does not keep an idle service
//! from stopping. While none runs, the AI apps' settings tell a pause from no store, and
//! they are read far less often (`Settings`). The app does nothing to a service unless
//! asked: memory works the same with the window closed and with the app quit.

use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, Thread};
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

use crate::connections;
use crate::controls::{self, Acts, Stage, Verb, Verbs};
use crate::processes::{self, State, Store};

/// The app's window, by its label in the configuration.
const MAIN: &str = "main";
/// The icon, by its name in the app.
const TRAY: &str = "tray";
/// Told to the window's screens when it opens and when it is hidden (`src/useShown.ts`).
const SHOWN: &str = "shown";

const MACOS: bool = cfg!(target_os = "macos");
/// How often the icon's state is looked at again.
const LOOK_EVERY: Duration = Duration::from_secs(30);
/// How often the AI apps' settings are read again while no service runs.
const SETTINGS_EVERY: Duration = Duration::from_secs(600);

/// The stores the AI apps' settings name, kept from one look to the next. Reading them
/// opens a file in the folder of every project Claude Code knows, which can be on a disk
/// that sleeps or on another computer, and a service stops by itself when no one uses it,
/// so a resident app often finds none running.
#[derive(Default)]
struct Settings {
    /// What they said, and from when on they are read again.
    said: Option<(Vec<String>, Instant)>,
}

impl Settings {
    /// The stores to count in at `now`. The settings are read (`read`) when a look finds
    /// that no service runs any more (`running`), and from then on every `SETTINGS_EVERY`;
    /// while one runs, it is the one shown, whatever they name.
    fn stores(
        &mut self,
        running: bool,
        now: Instant,
        read: impl FnOnce() -> Vec<String>,
    ) -> Vec<String> {
        if running {
            self.forget();
            return Vec::new();
        }
        self.name_stores(now, read)
    }

    /// An answer unlike the one before is asked again at the next look, and kept once it
    /// is the same twice: an app may have been in the middle of writing its settings.
    fn name_stores(&mut self, now: Instant, read: impl FnOnce() -> Vec<String>) -> Vec<String> {
        if let Some((named, again)) = &self.said
            && now < *again
        {
            return named.clone();
        }
        let named = read();
        let same = matches!(&self.said, Some((before, _)) if *before == named);
        let again = if same { now + SETTINGS_EVERY } else { now };
        self.said = Some((named.clone(), again));
        named
    }

    /// Read them again at the next look that finds no service running.
    fn forget(&mut self) {
        self.said = None;
    }
}

/// What the icon and its menu show of the store they stand for.
#[derive(Clone, Debug, Default, PartialEq)]
struct Shown {
    /// Its service's state; none while there is no store.
    state: Option<State>,
    /// What the menu can do to its service.
    control: Option<Control>,
}

/// The menu's line that stops a store's service or starts it again.
#[derive(Clone, Debug, PartialEq)]
struct Control {
    verb: Verb,
    /// The store it acts on: its path, and as the menu names it.
    store: String,
    name: String,
    /// Whether it can be chosen now: not while the app is at work on the service.
    ready: bool,
    /// What the app was last asked and could not do.
    failed: Option<Verb>,
}

/// The one store of `stores` to show, and what the CPersona the app set up (`verbs`) can
/// do to its service. A store whose service runs comes first, and of those the last
/// started: the memory screens read one that runs. Then one the app is starting, then one
/// the user keeps stopped, which only the user can start again, then the last used.
fn shown(stores: &[Store], verbs: Verbs, home: &Path) -> Shown {
    let rank = |s: &Store| match s.state() {
        State::Running => 3,
        State::Starting => 2,
        State::Held => 1,
        State::Paused => 0,
    };
    // Of stores nothing tells apart the last wins, which is to be the first named.
    let Some(store) = stores.iter().rev().max_by(|a, b| {
        let started = |s: &Store| s.started_at.unwrap_or(0.0);
        let mut order = rank(a).cmp(&rank(b));
        if !a.running {
            order = order.then_with(|| a.last_used.cmp(&b.last_used));
        }
        order.then_with(|| started(a).total_cmp(&started(b)))
    }) else {
        return Shown::default();
    };
    let (verb, can) = if store.state() == State::Held {
        (Verb::Start, verbs.start && store.startable)
    } else {
        (Verb::Hold, verbs.hold && store.holdable)
    };
    Shown {
        state: Some(store.state()),
        control: can.then(|| Control {
            verb,
            store: store.path.clone(),
            name: short_path(&store.path, home),
            ready: store.act.is_none_or(|a| a.stage != Stage::Doing),
            failed: store
                .act
                .filter(|a| a.stage != Stage::Doing)
                .map(|a| a.verb),
        }),
    }
}

/// `path` with the home folder written as ~, as the screens show paths.
fn short_path(path: &str, home: &Path) -> String {
    match Path::new(path).strip_prefix(home) {
        Ok(rest) => Path::new("~").join(rest).to_string_lossy().into_owned(),
        Err(_) => path.to_owned(),
    }
}

/// The service's word for the state, as the process screen has it.
fn word(state: State) -> &'static str {
    match state {
        State::Running => "実行中",
        State::Starting => "起動中",
        State::Held => "停止中",
        State::Paused => "一時停止中",
    }
}

/// The icon's tooltip: what the icon draws, in words.
fn tooltip(state: Option<State>) -> String {
    match state {
        Some(state) => format!("CPersona+: {}", word(state)),
        None => "CPersona+".into(),
    }
}

/// The process screen's line for an act that failed.
fn failure(verb: Verb) -> &'static str {
    match verb {
        Verb::Pause => "一時停止できませんでした。",
        Verb::Hold => "停止できませんでした。",
        Verb::Start => "起動できませんでした。",
    }
}

/// What the menu can ask of the app.
#[derive(Clone, Debug, PartialEq)]
enum Action {
    /// Open the app's window.
    Open,
    /// Hold or start the service of the store at this path.
    Service(Verb, String),
    /// End the app, and nothing else.
    Quit,
}

impl Action {
    /// The name of a menu line that does this. It names the store, so a line acts on the
    /// store it was written for, even when the menu stood open while another came to be
    /// shown.
    fn id(&self) -> String {
        match self {
            Action::Open => "open".into(),
            Action::Service(verb, store) => format!("{}:{store}", verb.word()),
            Action::Quit => "quit".into(),
        }
    }

    /// What the menu line of this name does, if anything.
    fn of_line(id: &str) -> Option<Action> {
        match id.split_once(':') {
            Some((word, store)) => [Verb::Hold, Verb::Start]
                .into_iter()
                .find(|verb| verb.word() == word)
                .map(|verb| Action::Service(verb, store.to_owned())),
            None => [Action::Open, Action::Quit]
                .into_iter()
                .find(|action| action.id() == id),
        }
    }
}

/// What the app does when asked, apart from who asks, so that a test can note it instead.
trait Does {
    fn open_window(&self);
    fn service(&self, verb: Verb, store: String);
    /// End the app's process.
    fn quit(&self);
}

fn act(app: &impl Does, action: Action) {
    match action {
        Action::Open => app.open_window(),
        Action::Service(verb, store) => app.service(verb, store),
        Action::Quit => app.quit(),
    }
}

/// A line of the menu; one without an action only says something.
#[derive(Debug, PartialEq)]
struct Entry {
    text: String,
    action: Option<Action>,
    /// Whether it can be chosen, if it does anything.
    ready: bool,
}

/// The menu's lines, in order, by group. The line that stops or starts the service is
/// there only where it works, under the name of the store it acts on.
fn menu_entries(shown: &Shown) -> [Vec<Entry>; 3] {
    let says = |text: String| Entry {
        text,
        action: None,
        ready: false,
    };
    let does = |text: &str, action: Action, ready: bool| Entry {
        text: text.into(),
        action: Some(action),
        ready,
    };
    let mut service = vec![says(match shown.state {
        Some(state) => format!("CPersonaサービス: {}", word(state)),
        None => "CPersonaサービスに接続できません".into(),
    })];
    let mut window = vec![does("管理画面を開く", Action::Open, true)];
    if let Some(control) = &shown.control {
        service.push(says(format!("記録先: {}", control.name)));
        service.extend(control.failed.map(|verb| says(failure(verb).into())));
        window.push(does(
            if control.verb == Verb::Start {
                "起動"
            } else {
                "停止"
            },
            Action::Service(control.verb, control.store.clone()),
            control.ready,
        ));
    }
    [
        service,
        window,
        vec![does("CPersona+を終了", Action::Quit, true)],
    ]
}

/// Whether closing the window `label` hides it: the app's window is hidden while there is
/// an icon to open it from and to quit with (`resident`); without one, closing it ends
/// the app.
fn hides(label: &str, resident: impl FnOnce() -> bool) -> bool {
    label == MAIN && resident()
}

/// How far a point is outside the app's mark, in the units of the 64-unit square the
/// screens draw it on (`src/search/SearchBar.tsx`); negative inside it. The mark is a
/// ring around (34.92, 32), of radius 16 and 8 wide, open to the right between the two
/// diagonals.
fn outside_mark(x: f64, y: f64) -> f64 {
    let (dx, dy) = (x - 34.92, (y - 32.0).abs());
    let ring = (dx.hypot(dy) - 16.0).abs() - 4.0;
    let gap = (dx - dy) * std::f64::consts::FRAC_1_SQRT_2;
    ring.max(gap)
}

/// As `outside_mark`, for the mark crossed out: a stroke from its upper left to its lower
/// right, 5 wide and past the ring at both ends, with 3 left clear on each side of it.
fn outside_crossed(x: f64, y: f64) -> f64 {
    let (dx, dy) = (x - 34.92, y - 32.0);
    let along = (dx + dy) * std::f64::consts::FRAC_1_SQRT_2;
    let across = (dx - dy) * std::f64::consts::FRAC_1_SQRT_2;
    let stroke = (along.abs() - 22.0).max(0.0).hypot(across) - 2.5;
    outside_mark(x, y).max(3.0 - stroke).min(stroke)
}

/// How the mark is drawn.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Drawn {
    /// In full, while a service runs.
    Full,
    /// Faint, while none does.
    Faint,
    /// Faint and crossed out, while none does and none starts until the user starts it.
    Crossed,
}

/// The icon's pixels (RGBA), its width and its height. For macOS (`template`) it is a
/// black shape, which the menu bar recolours for light and dark, two pixels to a point:
/// the bar's 22 points tall with a mark of 14 points in it, as tall as the round icons of
/// the system beside it. Elsewhere the taskbar shows the pixels as they are, light or
/// dark, so the mark is white with a dark edge and as large as the icon.
fn mark(template: bool, drawn: Drawn) -> (Vec<u8>, u32, u32) {
    // Pixels to one of the mark's units, and the width of the edge in those units.
    let (width, height, unit, edge) = if template {
        (32, 44, 0.7, 0.0)
    } else {
        (32, 32, 0.64, 4.0)
    };
    let strength = if drawn == Drawn::Full { 1.0 } else { 0.4 };
    let shape = if drawn == Drawn::Crossed {
        outside_crossed
    } else {
        outside_mark
    };
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for row in 0..height {
        for column in 0..width {
            let on_mark =
                |pixel: u32, of: u32| (f64::from(pixel) + 0.5 - f64::from(of) / 2.0) / unit + 32.0;
            let outside = shape(on_mark(column, width), on_mark(row, height));
            let covered = |outside: f64| (0.5 - outside * unit).clamp(0.0, 1.0);
            let all = covered(outside - edge);
            let white = if template || all == 0.0 {
                0.0
            } else {
                covered(outside) / all
            };
            let shade = if template {
                0
            } else {
                (26.0 + (255.0 - 26.0) * white).round() as u8
            };
            let alpha = (all * strength * 255.0).round() as u8;
            pixels.extend([shade, shade, shade, alpha]);
        }
    }
    (pixels, width, height)
}

fn icon(state: Option<State>) -> Image<'static> {
    let drawn = match state {
        Some(State::Running) => Drawn::Full,
        Some(State::Held) => Drawn::Crossed,
        Some(State::Starting | State::Paused) | None => Drawn::Faint,
    };
    let (pixels, width, height) = mark(MACOS, drawn);
    Image::new_owned(pixels, width, height)
}

/// What the app keeps about its icon.
#[derive(Default)]
pub struct Tray {
    /// Whether the icon was made.
    made: AtomicBool,
    /// Whether the app's window was closed, and not opened since.
    closed: AtomicBool,
    /// The thread that looks at the state.
    looks: Mutex<Option<Thread>>,
}

impl Tray {
    /// The app's window is closed, or is brought back: see `if_closed`.
    fn set_closed(&self, closed: bool) {
        self.closed.store(closed, Ordering::Relaxed);
    }

    /// Hide the app's window with `hide`, unless it was opened again since it was closed.
    fn if_closed(&self, hide: impl FnOnce()) {
        if self.closed.load(Ordering::Relaxed) {
            hide();
        }
    }
}

/// Put the icon up and keep its state. On an error there is no icon, and the app goes on
/// as one that ends with its window.
pub fn build(app: &AppHandle) -> tauri::Result<()> {
    put_icon(app)?;
    app.state::<Tray>().made.store(true, Ordering::Relaxed);
    let looks = {
        let app = app.clone();
        thread::spawn(move || keep_drawn(&app))
    };
    *app.state::<Tray>().looks.lock().unwrap() = Some(looks.thread().clone());
    Ok(())
}

/// Look at the state for as long as the app runs, and draw it when it has changed.
fn keep_drawn(app: &AppHandle) {
    let mut drawn = None;
    let mut settings = Settings::default();
    let mut verbs = Verbs::default();
    loop {
        let now = look(app, &mut settings, verbs);
        if drawn.as_ref() != Some(&now) && draw(app, &now).is_ok() {
            drawn = Some(now);
        }
        // Asking CPersona what it can do takes a while the first time, so the state is
        // drawn before.
        let has = controls::verbs(app);
        if has != verbs {
            verbs = has;
            continue;
        }
        thread::park_timeout(LOOK_EVERY);
    }
}

/// Look at the state again now: the app has begun or ended something it does to a service.
pub fn look_again(app: &AppHandle) {
    if let Some(looks) = &*app.state::<Tray>().looks.lock().unwrap() {
        looks.unpark();
    }
}

fn put_icon(app: &AppHandle) -> tauri::Result<()> {
    // Nothing is known of the services yet; the first look follows at once.
    let unknown = Shown::default();
    TrayIconBuilder::with_id(TRAY)
        .icon_templated(icon(unknown.state))
        .tooltip(tooltip(unknown.state))
        .menu(&menu(app, &unknown)?)
        .on_menu_event(|app, event| {
            if let Some(action) = Action::of_line(event.id().as_ref()) {
                act(app, action);
            }
        })
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button,
                button_state,
                ..
            } = event
                && opens_window(cfg!(target_os = "linux"), button, button_state)
            {
                open_window(icon.app_handle());
            }
        })
        .build(app)
        .map(|_| ())
}

/// Whether a click on the icon opens the window. Only on Linux, where the menu opens with
/// a right click alone; elsewhere a click opens the menu.
fn opens_window(linux: bool, button: MouseButton, state: MouseButtonState) -> bool {
    linux && button == MouseButton::Left && state == MouseButtonState::Up
}

fn menu(app: &AppHandle, shown: &Shown) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    for (i, group) in menu_entries(shown).into_iter().enumerate() {
        if i > 0 {
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        for entry in group {
            // A single & would mark a letter as the line's key and not be shown.
            let text = entry.text.replace('&', "&&");
            let item = match &entry.action {
                Some(action) => {
                    MenuItem::with_id(app, action.id(), text, entry.ready, None::<&str>)?
                }
                None => MenuItem::new(app, text, false, None::<&str>)?,
            };
            menu.append(&item)?;
        }
    }
    Ok(menu)
}

/// The state now: whether a service runs, from proofs, and while none does what the AI
/// apps' settings say.
fn look(app: &AppHandle, settings: &mut Settings, verbs: Verbs) -> Shown {
    let Ok(home) = app.path().home_dir() else {
        return Shown::default();
    };
    let stores = processes::look(&home, &app.state::<Acts>(), |running| {
        settings.stores(running, Instant::now(), || {
            connections::configured_stores(&connections::Places::of_this_computer(home.clone()))
        })
    });
    shown(&stores, verbs, &home)
}

/// Show `shown` on the icon.
fn draw(app: &AppHandle, shown: &Shown) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY) else {
        return Ok(());
    };
    tray.set_icon_templated(Some(icon(shown.state)))?;
    tray.set_tooltip(Some(tooltip(shown.state)))?;
    tray.set_menu(Some(menu(app, shown)?))
}

/// Bring the app's window up, from hidden, from the Dock or from behind other windows.
pub fn open_window(app: &AppHandle) {
    app.state::<Tray>().set_closed(false);
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = app.emit_to(MAIN, SHOWN, true);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn hide_window(window: &Window) {
    let hide = |window: &Window| {
        let app = window.app_handle();
        app.state::<Tray>().if_closed(|| {
            let _ = window.hide();
            let _ = app.emit_to(MAIN, SHOWN, false);
        });
    };
    window.app_handle().state::<Tray>().set_closed(true);
    if MACOS && window.is_fullscreen().unwrap_or(false) {
        // macOS moves a window out of its full-screen space with an animation, and a
        // window hidden before the animation ends leaves the empty space behind.
        let _ = window.set_fullscreen(false);
        let window = window.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(1));
            hide(&window);
        });
    } else {
        hide(window);
    }
}

impl Does for AppHandle {
    fn open_window(&self) {
        open_window(self);
    }

    fn service(&self, verb: Verb, store: String) {
        // It can take a minute, and the menu is told on the thread that draws the app.
        let app = self.clone();
        thread::spawn(move || controls::act(&app, verb, &store));
    }

    fn quit(&self) {
        // Only this process: a service is one of its own, and stays.
        self.exit(0);
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && hides(window.label(), || resident(window.app_handle()))
    {
        api.prevent_close();
        hide_window(window);
    }
}

/// Whether the app can be reached and quit without its window.
fn resident(app: &AppHandle) -> bool {
    app.state::<Tray>().made.load(Ordering::Relaxed) && icons_are_shown()
}

/// Whether the desktop shows tray icons. Some Linux desktops do not, and then the icon
/// is made all the same and never seen.
#[cfg(target_os = "linux")]
fn icons_are_shown() -> bool {
    const WATCHER: &str = "org.kde.StatusNotifierWatcher";
    let ask = || -> zbus::Result<bool> {
        let bus = zbus::blocking::Connection::session()?;
        zbus::blocking::Proxy::new(&bus, WATCHER, "/StatusNotifierWatcher", WATCHER)?
            .get_property("IsStatusNotifierHostRegistered")
    };
    ask().unwrap_or(false)
}

#[cfg(not(target_os = "linux"))]
fn icons_are_shown() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use crate::controls::Act;

    use super::*;

    const RUNNING: Option<State> = Some(State::Running);
    const STARTING: Option<State> = Some(State::Starting);
    const HELD: Option<State> = Some(State::Held);
    const PAUSED: Option<State> = Some(State::Paused);
    const NO_STORE: Option<State> = None;

    const HOME: &str = "/Users/a";
    const BOTH: Verbs = Verbs {
        hold: true,
        start: true,
    };

    /// A store no service runs for, which can be held and started.
    fn store(path: &str) -> Store {
        Store {
            path: path.into(),
            version: None,
            running: false,
            started_at: None,
            last_used: None,
            held: false,
            holdable: true,
            startable: true,
            act: None,
        }
    }

    fn running(path: &str) -> Store {
        Store {
            running: true,
            ..store(path)
        }
    }

    fn held(path: &str) -> Store {
        Store {
            held: true,
            ..store(path)
        }
    }

    fn doing(store: Store, verb: Verb, stage: Stage) -> Store {
        Store {
            act: Some(Act { verb, stage }),
            ..store
        }
    }

    fn show(stores: &[Store]) -> Shown {
        shown(stores, BOTH, Path::new(HOME))
    }

    /// The path of the store the menu acts on.
    fn acts_on(stores: &[Store]) -> String {
        show(stores).control.unwrap().store
    }

    #[test]
    fn one_running_service_is_enough_and_the_settings_are_then_not_read() {
        let named = Settings::default().stores(true, Instant::now(), || {
            panic!("the AI apps' settings were read")
        });
        assert!(named.is_empty());
        let stores = [store("/a.db"), running("/b.db"), held("/c.db")];
        assert_eq!(show(&stores).state, RUNNING);
    }

    #[test]
    fn with_none_running_the_settings_tell_a_pause_from_no_store() {
        assert_eq!(show(&[store("/a.db")]).state, PAUSED);
        assert_eq!(show(&[]), Shown::default());
        assert_eq!(show(&[]).state, NO_STORE);
    }

    #[test]
    fn the_store_shown_is_the_one_that_runs_then_starts_then_is_kept_stopped() {
        let starts = doing(held("/starts.db"), Verb::Start, Stage::Doing);
        let mut stores = vec![
            store("/paused.db"),
            held("/held.db"),
            starts,
            running("/runs.db"),
        ];
        // Whatever was used last, and whichever way round they are listed.
        stores[0].last_used = Some("2026-12-20T00:00:00+00:00".into());
        for (path, state) in [
            ("/runs.db", RUNNING),
            ("/starts.db", STARTING),
            ("/held.db", HELD),
            ("/paused.db", PAUSED),
        ] {
            for _ in 0..2 {
                assert_eq!(acts_on(&stores), path);
                assert_eq!(show(&stores).state, state);
                stores.reverse();
            }
            stores.retain(|s| s.path != path);
        }
    }

    #[test]
    fn of_two_stores_that_run_the_last_started_is_shown_and_of_two_that_do_not_the_last_used() {
        let ran = |path: &str, started: f64, used: &str| Store {
            started_at: Some(started),
            last_used: Some(used.into()),
            ..running(path)
        };
        let mut stores = [
            ran("/early.db", 10.0, "2026-12-20T00:00:00+00:00"),
            ran("/late.db", 20.0, "2026-12-19T00:00:00+00:00"),
        ];
        assert_eq!(acts_on(&stores), "/late.db");
        for store in &mut stores {
            store.running = false;
        }
        assert_eq!(acts_on(&stores), "/early.db");
        // Of stores no server has opened, the first the settings name.
        assert_eq!(acts_on(&[store("/a.db"), store("/b.db")]), "/a.db");
    }

    /// The looks of `minutes`, two in each, at which the settings are read, and the state
    /// at the last. `running` and `named` tell what each look finds.
    fn looks(
        minutes: u32,
        running: impl Fn(u32) -> bool,
        named: impl Fn(u32) -> bool,
    ) -> (Vec<u32>, Option<State>) {
        let start = Instant::now();
        let mut settings = Settings::default();
        let mut reads = Vec::new();
        let mut last = NO_STORE;
        for look in 0..minutes * 2 {
            let runs = running(look);
            let mut stores: Vec<Store> = settings
                .stores(runs, start + LOOK_EVERY * look, || {
                    reads.push(look);
                    named(look)
                        .then(|| "/a.db".to_string())
                        .into_iter()
                        .collect()
                })
                .iter()
                .map(|path| store(path))
                .collect();
            stores.extend(runs.then(|| self::running("/runs.db")));
            last = show(&stores).state;
        }
        (reads, last)
    }

    #[test]
    fn while_none_runs_the_settings_are_read_twice_and_then_every_ten_minutes() {
        for (named, state) in [(true, PAUSED), (false, NO_STORE)] {
            assert_eq!(looks(25, |_| false, |_| named), (vec![0, 1, 21, 41], state));
        }
        // A last AI app that is disconnected is noticed at the next reading.
        let (reads, state) = looks(25, |_| false, |look| look < 5);
        assert_eq!((reads, state), (vec![0, 1, 21, 22, 42], NO_STORE));
    }

    #[test]
    fn settings_read_while_an_app_writes_them_are_read_again_at_the_next_look() {
        assert_eq!(
            looks(5, |_| false, |look| look > 0),
            (vec![0, 1, 2], PAUSED)
        );
    }

    #[test]
    fn the_settings_are_read_again_as_soon_as_a_service_has_stopped() {
        // The service runs at one look only, soon after a reading.
        assert_eq!(
            looks(3, |look| look == 3, |look| look < 3),
            (vec![0, 1, 4, 5], NO_STORE)
        );
        assert_eq!(looks(30, |_| true, |_| true), (vec![], RUNNING));
    }

    #[test]
    fn the_settings_are_read_again_when_they_were_forgotten() {
        let now = Instant::now();
        let mut settings = Settings::default();
        let named = vec!["/a.db".to_string()];
        for _ in 0..2 {
            assert_eq!(settings.stores(false, now, || named.clone()), named);
        }
        assert_eq!(settings.stores(false, now, || panic!("read again")), named);
        settings.forget();
        assert!(settings.stores(false, now, Vec::new).is_empty());
    }

    /// The word the process screen has for one of its service's states.
    fn screens_word(key: &str) -> String {
        let source = include_str!("../../src/process/data.ts");
        let words = |table: &str| {
            let start = source.find(table).expect(table);
            let body = &source[start..];
            let body = &body[..body.find("};").unwrap()];
            body.lines().find_map(|line| {
                let value = line.trim().strip_prefix(key)?.strip_prefix(": \"")?;
                Some(value.strip_suffix("\",")?.to_string())
            })
        };
        // The service's table changes two of the general one's words.
        words("export const SWORD")
            .or_else(|| words("export const WORD"))
            .expect(key)
    }

    #[test]
    fn the_words_are_the_process_screens() {
        assert_eq!(word(State::Running), screens_word("running"));
        assert_eq!(word(State::Starting), screens_word("starting"));
        // The screens name the two the other way round, as the prototype does.
        assert_eq!(word(State::Paused), screens_word("stopped"));
        assert_eq!(word(State::Held), screens_word("paused"));
        assert_ne!(screens_word("stopped"), screens_word("paused"));
    }

    #[test]
    fn the_state_is_said_and_not_only_drawn_faint() {
        assert_eq!(tooltip(RUNNING), "CPersona+: 実行中");
        assert_eq!(tooltip(STARTING), "CPersona+: 起動中");
        assert_eq!(tooltip(HELD), "CPersona+: 停止中");
        assert_eq!(tooltip(PAUSED), "CPersona+: 一時停止中");
        assert_eq!(tooltip(NO_STORE), "CPersona+");
    }

    /// The menu's lines by group: each one's text, what it does and whether it can be
    /// chosen.
    fn lines(shown: &Shown) -> Vec<Vec<(String, Option<Action>, bool)>> {
        menu_entries(shown)
            .into_iter()
            .map(|group| {
                let line = |e: Entry| (e.text, e.action, e.ready);
                group.into_iter().map(line).collect()
            })
            .collect()
    }

    #[test]
    fn the_menu_says_the_state_and_offers_only_what_works() {
        // A CPersona that can neither hold nor start a service, as when none is set up.
        let without = |stores: &[Store]| shown(stores, Verbs::default(), Path::new(HOME));
        for (now, says) in [
            (without(&[running("/a.db")]), "CPersonaサービス: 実行中"),
            (without(&[store("/a.db")]), "CPersonaサービス: 一時停止中"),
            (without(&[held("/a.db")]), "CPersonaサービス: 停止中"),
            (without(&[]), "CPersonaサービスに接続できません"),
            (show(&[]), "CPersonaサービスに接続できません"),
        ] {
            assert_eq!(
                lines(&now),
                [
                    vec![(says.to_string(), None, false)],
                    vec![("管理画面を開く".to_string(), Some(Action::Open), true)],
                    vec![("CPersona+を終了".to_string(), Some(Action::Quit), true)],
                ]
            );
        }
        assert_ne!(Action::Open.id(), Action::Quit.id());
    }

    #[test]
    fn the_menu_stops_the_store_it_names_or_starts_it_when_kept_stopped() {
        for (stores, says, does, verb) in [
            (running("/Users/a/m.db"), "実行中", "停止", Verb::Hold),
            (store("/Users/a/m.db"), "一時停止中", "停止", Verb::Hold),
            (held("/Users/a/m.db"), "停止中", "起動", Verb::Start),
        ] {
            let act = Action::Service(verb, "/Users/a/m.db".into());
            assert_eq!(
                lines(&show(&[stores])),
                [
                    vec![
                        (format!("CPersonaサービス: {says}"), None, false),
                        ("記録先: ~/m.db".to_string(), None, false),
                    ],
                    vec![
                        ("管理画面を開く".to_string(), Some(Action::Open), true),
                        (does.to_string(), Some(act), true),
                    ],
                    vec![("CPersona+を終了".to_string(), Some(Action::Quit), true)],
                ]
            );
        }
    }

    #[test]
    fn the_menu_offers_each_of_the_two_only_where_the_store_and_cpersona_take_it() {
        let only = |hold: bool, start: bool| Verbs { hold, start };
        let offered = |s: Store, verbs: Verbs| shown(&[s], verbs, Path::new(HOME)).control;
        assert!(offered(running("/a.db"), only(true, false)).is_some());
        assert!(offered(running("/a.db"), only(false, true)).is_none());
        assert!(offered(held("/a.db"), only(false, true)).is_some());
        assert!(offered(held("/a.db"), only(true, false)).is_none());
        let not_there = Store {
            holdable: false,
            ..store("/a.db")
        };
        assert!(offered(not_there, BOTH).is_none());
        let unknown = Store {
            startable: false,
            ..held("/a.db")
        };
        assert!(offered(unknown, BOTH).is_none());
    }

    #[test]
    fn while_the_app_is_at_work_on_a_service_the_menu_waits_and_afterwards_says_what_failed() {
        let service = |stage| {
            let now = show(&[doing(running("/a.db"), Verb::Hold, stage)]);
            let [service, window, _] = menu_entries(&now);
            let said: Vec<String> = service.into_iter().map(|e| e.text).collect();
            (said, window[1].text.clone(), window[1].ready)
        };
        let named = ["CPersonaサービス: 実行中", "記録先: /a.db"];
        let (said, line, ready) = service(Stage::Doing);
        assert_eq!(
            (said, line.as_str(), ready),
            (named.map(String::from).to_vec(), "停止", false)
        );
        let (said, line, ready) = service(Stage::Failed);
        assert_eq!(said[..2], named.map(String::from));
        assert_eq!(said[2..], ["停止できませんでした。"]);
        assert_eq!((line.as_str(), ready), ("停止", true));
    }

    #[test]
    fn the_failures_are_the_process_screens() {
        let screen = include_str!("../../src/process/data.ts");
        for verb in [Verb::Pause, Verb::Hold, Verb::Start] {
            let line = format!("\"{}\"", failure(verb));
            assert_eq!(screen.matches(&line).count(), 1, "{line}");
        }
    }

    #[test]
    fn a_path_under_the_home_folder_is_shortened_and_no_other() {
        let short = |path: &str| short_path(path, Path::new(HOME));
        assert_eq!(
            short("/Users/a/data/m.db"),
            Path::new("~").join("data").join("m.db").to_string_lossy()
        );
        assert_eq!(short("/Users/ab/m.db"), "/Users/ab/m.db");
    }

    #[test]
    fn each_menu_line_does_what_it_says() {
        // A store's path can hold what a name is split at.
        for stores in [running("/a:b/open"), held("C:\\a b\\quit")] {
            for entry in menu_entries(&show(&[stores])).into_iter().flatten() {
                if let Some(action) = entry.action {
                    assert_eq!(Action::of_line(&action.id()), Some(action));
                }
            }
        }
        assert_eq!(Action::of_line("state"), None);
        assert_eq!(Action::of_line("pause:/a.db"), None);
    }

    #[test]
    fn quitting_ends_the_app_and_nothing_else_does() {
        #[derive(Default)]
        struct Noted(std::cell::RefCell<Vec<&'static str>>);
        impl Does for Noted {
            fn open_window(&self) {
                self.0.borrow_mut().push("open the window");
            }
            fn service(&self, verb: Verb, store: String) {
                assert_eq!(store, "/a.db");
                self.0.borrow_mut().push(verb.word());
            }
            fn quit(&self) {
                self.0.borrow_mut().push("end the app");
            }
        }
        for (action, does) in [
            (Action::Open, "open the window"),
            (Action::Service(Verb::Hold, "/a.db".into()), "hold"),
            (Action::Service(Verb::Start, "/a.db".into()), "start"),
            (Action::Quit, "end the app"),
        ] {
            let app = Noted::default();
            act(&app, action.clone());
            assert_eq!(app.0.into_inner(), [does], "{action:?}");
        }
    }

    #[test]
    fn a_click_opens_the_window_only_where_it_does_not_open_the_menu() {
        use {MouseButton::*, MouseButtonState::*};
        assert!(opens_window(true, Left, Up));
        // Once for a click, not again as the button goes down.
        assert!(!opens_window(true, Left, Down));
        assert!(!opens_window(true, Right, Up));
        assert!(!opens_window(false, Left, Up));
    }

    #[test]
    fn closing_hides_the_window_only_while_the_icon_can_bring_it_back() {
        assert!(hides(MAIN, || true));
        assert!(!hides(MAIN, || false));
        assert!(!hides("another", || true));
    }

    #[test]
    fn a_closed_window_is_hidden_unless_it_was_opened_again() {
        let tray = Tray::default();
        let hides = || {
            let mut hidden = false;
            tray.if_closed(|| hidden = true);
            hidden
        };
        assert!(!hides());
        tray.set_closed(true);
        assert!(hides());
        tray.set_closed(false);
        assert!(!hides());
    }

    /// The alpha and the shade of the pixel at (`x`, `y`) of a mark.
    fn pixel((pixels, width, _): &(Vec<u8>, u32, u32), x: u32, y: u32) -> (u8, u8) {
        let at = ((y * width + x) * 4) as usize;
        assert_eq!(pixels[at], pixels[at + 1]);
        assert_eq!(pixels[at], pixels[at + 2]);
        (pixels[at + 3], pixels[at])
    }

    #[test]
    fn the_menu_bars_mark_is_a_black_ring_open_to_the_right() {
        let mark = mark(true, Drawn::Full);
        assert_eq!((mark.1, mark.2), (32, 44));
        assert!(mark.0.chunks(4).all(|p| p[..3] == [0, 0, 0]));
        // On the ring: its left, its top and its bottom.
        for (x, y) in [(6, 22), (17, 10), (17, 33)] {
            assert_eq!(pixel(&mark, x, y).0, 255, "{x},{y}");
        }
        // In its middle, in its gap and in the corners.
        for (x, y) in [(17, 22), (28, 22), (0, 0), (31, 0), (0, 43), (31, 43)] {
            assert_eq!(pixel(&mark, x, y).0, 0, "{x},{y}");
        }
        // 28 pixels tall, 14 points, in the middle of the bar.
        let drawn = |y: &u32| (0..32).any(|x| pixel(&mark, x, *y).0 > 127);
        let rows: Vec<u32> = (0..44).filter(drawn).collect();
        assert_eq!(rows, (8..36).collect::<Vec<u32>>());
    }

    #[test]
    fn a_taskbars_mark_is_white_with_a_dark_edge() {
        let mark = mark(false, Drawn::Full);
        assert_eq!((mark.1, mark.2), (32, 32));
        // Along the middle row from the left: clear, edge, ring, edge, and in the
        // ring's middle clear again.
        assert_eq!(pixel(&mark, 0, 16).0, 0);
        assert_eq!(pixel(&mark, 3, 16), (255, 26));
        assert_eq!(pixel(&mark, 7, 16), (255, 255));
        assert_eq!(pixel(&mark, 11, 16), (255, 26));
        assert_eq!(pixel(&mark, 17, 16).0, 0);
    }

    #[test]
    fn a_faint_mark_is_the_same_shape_at_two_fifths() {
        for template in [true, false] {
            let (full, faint) = (
                mark(template, Drawn::Full).0,
                mark(template, Drawn::Faint).0,
            );
            assert!(full.chunks(4).any(|p| p[3] == 255));
            for (a, b) in full.chunks(4).zip(faint.chunks(4)) {
                assert_eq!(a[..3], b[..3]);
                assert!((f64::from(a[3]) * 0.4 - f64::from(b[3])).abs() <= 1.0);
            }
        }
    }

    #[test]
    fn the_mark_of_a_store_kept_stopped_is_crossed_out_and_no_other_is() {
        // In the ring's middle, on the ring where the stroke crosses it, and on the ring
        // beside the stroke. A taskbar's mark has its dark edge where the other is clear.
        for (template, at, faint, crossed) in [
            (
                true,
                [(17, 21), (9, 13), (11, 11)],
                [(0, 0), (102, 0), (102, 0)],
                [(102, 0), (102, 0), (0, 0)],
            ),
            (
                false,
                [(17, 15), (10, 8), (12, 7)],
                [(0, 26), (102, 255), (102, 255)],
                [(102, 255), (102, 255), (102, 26)],
            ),
        ] {
            for (drawn, pixels) in [(Drawn::Faint, faint), (Drawn::Crossed, crossed)] {
                let mark = mark(template, drawn);
                assert_eq!(at.map(|(x, y)| pixel(&mark, x, y)), pixels, "{drawn:?}");
            }
        }
        let drawn = |state| icon(state).rgba().to_vec();
        for state in [RUNNING, STARTING, PAUSED, NO_STORE] {
            assert_ne!(drawn(HELD), drawn(state), "{state:?}");
        }
    }

    #[test]
    fn the_icon_is_strong_only_while_a_service_runs() {
        for (now, strongest) in [
            (RUNNING, 255),
            (STARTING, 102),
            (HELD, 102),
            (PAUSED, 102),
            (NO_STORE, 102),
        ] {
            let icon = icon(now);
            let pixels = icon.rgba();
            let alphas = pixels.iter().skip(3).step_by(4);
            assert_eq!(alphas.max(), Some(&strongest), "{now:?}");
            // The macOS menu bar takes a black shape; a taskbar shows the pixels as they
            // are, and black ones would not be seen on a dark one.
            let black = pixels.chunks(4).all(|p| p[..3] == [0, 0, 0]);
            assert_eq!(black, cfg!(target_os = "macos"), "{now:?}");
        }
    }
}
