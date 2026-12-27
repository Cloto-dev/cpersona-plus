//! The app's icon in the menu bar (macOS) or the tray (Windows, Linux). It keeps the
//! app running while its window is closed: closing the window hides it, and the app
//! ends only when it is quit.
//!
//! One rule keeps the app within the user's reach: it runs without its window only while
//! the desktop shows its icon. So without the icon, as the user can choose in the
//! settings and as some Linux desktops leave no choice, closing the window ends the app
//! (`hides`), and an app that starts at login opens its window (`begin`).
//!
//! A click on the icon opens the system's own menu: the service's state in words, a line
//! that opens the window, one that stops the service or starts it again, one that updates the
//! app while there is a newer version, and one that quits. On Linux a right click opens it, and a left click, where the desktop hands it to
//! the app, opens the window.
//!
//! The icon and the menu show one store (`shown`). Its state is looked at again every
//! `LOOK_EVERY`, and when the app has done something to a service. Whether a service runs
//! is told by its proof, which is not use, so a resident app does not keep an idle service
//! from stopping. While none runs, the AI apps' settings tell a pause from no store, and
//! they are read far less often (`Settings`), but at once when the app has changed them
//! (`settings_changed`). The app does nothing to a service unless
//! asked: memory works the same with the window closed and with the app quit.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

use crate::connections::{self, Named};
use crate::controls::{self, Acts, Stage, Verb, Verbs};
use crate::language::{self, Lang};
use crate::processes::{self, State, Store};
use crate::provision;
use crate::update;
use crate::words;

/// The app's window, by its label in the configuration.
const MAIN: &str = "main";
/// The icon, by its name in the app.
const TRAY: &str = "tray";
/// Told to the window's screens when it opens and when it is hidden (`src/useShown.ts`).
const SHOWN: &str = "shown";
/// Told to them when the menu's line for an update of the app was chosen. They ask for it as if
/// their own button was pressed, as they know what the user has begun to write.
const UPDATE: &str = "update-press";

const MACOS: bool = cfg!(target_os = "macos");
/// How often the icon's state is looked at again.
const LOOK_EVERY: Duration = Duration::from_secs(30);
/// How often the AI apps' settings are read again while no service runs.
const SETTINGS_EVERY: Duration = Duration::from_secs(600);

/// How long, at login, the app waits for the desktop to show its icon: a Linux desktop can
/// start its panel after the apps.
const PANEL_WAITS: u32 = 30;
const PANEL_WAIT: Duration = Duration::from_secs(1);

/// The stores the AI apps' settings name, kept from one look to the next. Reading them
/// opens a file in the folder of every project Claude Code knows, which can be on a disk
/// that sleeps or on another computer, and a service stops by itself when no one uses it,
/// so a resident app often finds none running.
#[derive(Default)]
struct Settings {
    /// What they said, and from when on they are read again.
    said: Option<(Vec<Named>, Instant)>,
}

impl Settings {
    /// The stores to count in at `now`. The settings are read (`read`) when a look finds
    /// that the service shown does not run any more (`running`), and from then on every
    /// `SETTINGS_EVERY`; while it runs, it is the one shown, whatever they name.
    fn stores(
        &mut self,
        running: bool,
        now: Instant,
        read: impl FnOnce() -> Vec<Named>,
    ) -> Vec<Named> {
        if running {
            self.forget();
            return Vec::new();
        }
        self.name_stores(now, read)
    }

    /// An answer unlike the one before is asked again at the next look, and kept once it
    /// is the same twice: an app may have been in the middle of writing its settings.
    fn name_stores(&mut self, now: Instant, read: impl FnOnce() -> Vec<Named>) -> Vec<Named> {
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
    /// The newer version of the app that the user can agree to.
    update: Option<String>,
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
/// do to its service. The one the user chose in the setup, which the memory screens show.
/// Without a choice a store whose service runs comes first, and of those the last started:
/// the memory screens read one that runs. Then one the app is starting, then one the user
/// keeps stopped, which only the user can start again, then the last used.
fn shown(stores: &[Store], verbs: Verbs, home: &Path) -> Shown {
    let rank = |s: &Store| match s.state() {
        State::Running => 3,
        State::Starting => 2,
        State::Held => 1,
        State::Paused | State::Unstarted => 0,
    };
    // Of stores nothing tells apart the last wins, which is to be the first named.
    let first = stores.iter().rev().max_by(|a, b| {
        let started = |s: &Store| s.started_at.unwrap_or(0.0);
        let mut order = rank(a).cmp(&rank(b));
        if !a.running {
            order = order.then_with(|| a.last_used.cmp(&b.last_used));
        }
        order.then_with(|| started(a).total_cmp(&started(b)))
    });
    let Some(store) = stores.iter().find(|s| s.chosen).or(first) else {
        return Shown::default();
    };
    let (verb, can) = if store.state() == State::Held {
        (Verb::Start, verbs.start && store.startable)
    } else {
        // One that could not be started again from here is not offered to be stopped.
        let back = store.running || store.startable;
        (Verb::Hold, verbs.hold && store.holdable && back)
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
        update: None,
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
fn word(words: &words::Tray, state: State) -> &'static str {
    match state {
        State::Running => words.states.running,
        State::Starting => words.states.starting,
        State::Held => words.states.held,
        State::Paused => words.states.paused,
        State::Unstarted => words.states.unstarted,
    }
}

/// The icon's tooltip: what the icon draws, in words.
fn tooltip(words: &words::Tray, state: Option<State>) -> String {
    match state {
        Some(state) => format!("CPersona+: {}", word(words, state)),
        None => "CPersona+".into(),
    }
}

/// The process screen's line for an act that failed.
fn failure(words: &words::Tray, verb: Verb) -> &'static str {
    match verb {
        Verb::Pause => words.pause_failed,
        Verb::Hold => words.hold_failed,
        Verb::Start => words.start_failed,
    }
}

/// What the menu can ask of the app.
#[derive(Clone, Debug, PartialEq)]
enum Action {
    /// Open the app's window.
    Open,
    /// Hold or start the service of the store at this path.
    Service(Verb, String),
    /// Update the app.
    Update,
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
            Action::Update => "update".into(),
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
            None => [Action::Open, Action::Update, Action::Quit]
                .into_iter()
                .find(|action| action.id() == id),
        }
    }
}

/// Whether the icon can open the window and quit the app.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Icon {
    /// There is none: it is turned off in the settings, or could not be made.
    None,
    /// There is one, but the desktop shows no icons, or not yet.
    Unseen,
    Shown,
}

/// What the app does when asked, apart from who asks, so that a test can note it instead.
pub trait Does: Sized {
    fn open_window(&self);
    fn service(&self, verb: Verb, store: String);
    /// Open the window, and have its screens ask for the update of the app.
    fn update(&self);
    /// End the app's process.
    fn quit(&self);
    fn icon(&self) -> Icon;
    /// What the app keeps about its icon and its window.
    fn tray(&self) -> &Tray;
    /// Do `work` beside what the app does now, which it would hold up.
    fn aside(&self, work: fn(&Self));
    /// Let a moment pass for the desktop's panel to start.
    fn wait(&self);
}

fn act(app: &impl Does, action: Action) {
    match action {
        Action::Open => app.open_window(),
        Action::Service(verb, store) => app.service(verb, store),
        Action::Update => app.update(),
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
/// there only where it works, under the name of the store it acts on, and the one that updates
/// the app only while there is a newer version.
fn menu_entries(words: &words::Tray, shown: &Shown) -> Vec<Vec<Entry>> {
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
        Some(state) => (words.service)(word(words, state)),
        None => words.no_store.into(),
    })];
    let mut window = vec![does(words.open, Action::Open, true)];
    if let Some(control) = &shown.control {
        service.push(says((words.store)(&control.name)));
        service.extend(control.failed.map(|verb| says(failure(words, verb).into())));
        window.push(does(
            if control.verb == Verb::Start {
                words.start
            } else {
                words.hold
            },
            Action::Service(control.verb, control.store.clone()),
            control.ready,
        ));
    }
    let update = shown.update.as_ref();
    let update = update.map(|to| vec![does(&(words.update)(to), Action::Update, true)]);
    let quit = vec![does(words.quit, Action::Quit, true)];
    [service, window]
        .into_iter()
        .chain(update)
        .chain([quit])
        .collect()
}

/// Whether closing the window `label` hides it: the app's window is hidden while the
/// desktop shows an icon to open it from and to quit with; without one, closing it ends
/// the app.
fn hides(label: &str, icon: impl FnOnce() -> Icon) -> bool {
    label == MAIN && icon() == Icon::Shown
}

/// What the app does with its window as it starts, once its icon is up. The window is
/// made hidden, so a start by the user has to open it. One at login leaves it closed as
/// long as the icon can open it.
pub fn begin(app: &impl Does, at_login: bool) {
    if at_login {
        app.tray().set_closed(true);
        app.aside(keep_reachable);
    } else {
        app.open_window();
    }
}

/// The app was launched while it runs. A user who does that wants its window.
pub fn launched_again(app: &impl Does, at_login: bool) {
    if !at_login {
        app.open_window();
    }
}

/// Open the window if it is closed and the desktop shows no icon to open it from. An icon
/// that is there but not seen is given a while first.
fn keep_reachable(app: &impl Does) {
    for _ in 0..PANEL_WAITS {
        if !app.tray().is_closed() || app.icon() != Icon::Unseen {
            break;
        }
        app.wait();
    }
    if app.tray().is_closed() && app.icon() != Icon::Shown {
        app.open_window();
    }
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

fn image(state: Option<State>) -> Image<'static> {
    let drawn = match state {
        Some(State::Running) => Drawn::Full,
        Some(State::Held) => Drawn::Crossed,
        Some(State::Starting | State::Paused | State::Unstarted) | None => Drawn::Faint,
    };
    let (pixels, width, height) = mark(MACOS, drawn);
    Image::new_owned(pixels, width, height)
}

/// The wait between two looks, which can be cut short. It is not the thread's own parking:
/// a look asks the services in scoped threads, and the last of those to end unparks the one
/// that began them. Parked after a look, that one would wake at once, and look at the
/// services without a pause.
#[derive(Default)]
struct Wake {
    asked: Mutex<bool>,
    told: Condvar,
}

impl Wake {
    /// End the wait under way, or else the next one.
    fn ask(&self) {
        *self.asked.lock().unwrap() = true;
        self.told.notify_one();
    }

    /// Wait for `limit`, or until asked.
    fn wait(&self, limit: Duration) {
        let asked = self.asked.lock().unwrap();
        let waited = self.told.wait_timeout_while(asked, limit, |asked| !*asked);
        *waited.unwrap().0 = false;
    }
}

/// What the app keeps about its icon.
#[derive(Default)]
pub struct Tray {
    /// Whether the app's window was closed, and not opened since.
    closed: AtomicBool,
    /// The language and the state the icon shows; None when it has yet to be drawn. Held while
    /// the icon is drawn, made or taken down, so a state is never kept for another icon than
    /// its own.
    drawn: Mutex<Option<(Lang, Shown)>>,
    /// Has the thread that looks at the state look again now.
    wake: Wake,
    /// The app has changed an AI app's settings since that thread read them.
    changed: AtomicBool,
}

impl Tray {
    /// The app's window is closed, or is brought back: see `if_closed`.
    fn set_closed(&self, closed: bool) {
        self.closed.store(closed, Ordering::Relaxed);
    }

    fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed)
    }

    /// Has `settings` read again at the next look if the app has changed them since. Asked
    /// before they are read, so that a change made meanwhile has them read once more.
    fn note_change(&self, settings: &mut Settings) {
        if self.changed.swap(false, Ordering::Relaxed) {
            settings.forget();
        }
    }

    /// Hide the app's window with `hide`, unless it was opened again since it was closed.
    fn if_closed(&self, hide: impl FnOnce()) {
        if self.is_closed() {
            hide();
        }
    }
}

/// Keep the icon's state, and do what its menu asks. Called once, after the first
/// `show_icon`.
pub fn start(app: &AppHandle) {
    // For the app and not for the icon: an icon's own handler would stay, and act a second
    // time, after the icon was taken down and put up again.
    app.on_menu_event(|app, event| {
        if let Some(action) = Action::of_line(event.id().as_ref()) {
            act(app, action);
        }
    });
    let looked = app.clone();
    thread::spawn(move || {
        let mut settings = Settings::default();
        loop {
            if looked.tray_by_id(TRAY).is_some() {
                let tray = looked.state::<Tray>();
                tray.note_change(&mut settings);
                let now = look(&looked, &mut settings);
                let now = (language::now(&looked), now);
                let mut drawn = tray.drawn.lock().unwrap();
                if drawn.as_ref() != Some(&now) && draw(&looked, now.0, &now.1).is_ok() {
                    *drawn = Some(now);
                }
            }
            looked.state::<Tray>().wake.wait(LOOK_EVERY);
        }
    });
}

/// Put the icon up or take it down. On an error there is no icon, and the app goes on as
/// one that ends with its window. Drawing needs the main thread and holds the same lock,
/// so once `start` was called this must not be called on it.
pub fn show_icon(app: &AppHandle, on: bool) -> tauri::Result<()> {
    let tray = app.state::<Tray>();
    {
        let mut drawn = tray.drawn.lock().unwrap();
        if on && !has_icon(app) {
            put_icon(app)?;
            *drawn = None;
        } else if !on {
            drop(app.remove_tray_by_id(TRAY));
        }
    }
    look_again(app);
    Ok(())
}

/// Look at the state again now: the icon was put up, the app has begun or ended something it
/// does to a service or has learnt what it can do, or the user chose another language.
pub fn look_again(app: &AppHandle) {
    app.state::<Tray>().wake.ask();
}

/// Look again now, and read the AI apps' settings for it: the app has changed them, or
/// tried to. Returns at once.
pub fn settings_changed(app: &AppHandle) {
    app.state::<Tray>().changed.store(true, Ordering::Relaxed);
    look_again(app);
}

/// Whether the icon is up, shown by the desktop or not.
pub fn has_icon(app: &AppHandle) -> bool {
    app.tray_by_id(TRAY).is_some()
}

fn put_icon(app: &AppHandle) -> tauri::Result<()> {
    // Nothing is known of the services yet; the first look follows at once.
    let unknown = Shown::default();
    let lang = language::now(app);
    TrayIconBuilder::with_id(TRAY)
        .icon_templated(image(unknown.state))
        .tooltip(tooltip(&lang.words().tray, unknown.state))
        .menu(&menu(app, lang, &unknown)?)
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

fn menu(app: &AppHandle, lang: Lang, shown: &Shown) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    for (i, group) in menu_entries(&lang.words().tray, shown)
        .into_iter()
        .enumerate()
    {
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
fn look(app: &AppHandle, settings: &mut Settings) -> Shown {
    let update = update::offered(app);
    let Ok(home) = app.path().home_dir() else {
        return Shown {
            update,
            ..Shown::default()
        };
    };
    let chosen = crate::chosen(app);
    let newest = provision::newest(app);
    let acts = app.state::<Acts>();
    let stores = processes::look(&home, &acts, &newest, chosen.as_deref(), |running| {
        settings.stores(running, Instant::now(), || {
            connections::named_stores(&connections::Places::of_this_computer(home.clone()))
        })
    });
    Shown {
        update,
        ..shown(&stores, controls::commands(app).service, &home)
    }
}

/// Show `shown` on the icon, in `lang`.
fn draw(app: &AppHandle, lang: Lang, shown: &Shown) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY) else {
        return Ok(());
    };
    tray.set_icon_templated(Some(image(shown.state)))?;
    tray.set_tooltip(Some(tooltip(&lang.words().tray, shown.state)))?;
    tray.set_menu(Some(menu(app, lang, shown)?))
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

    fn update(&self) {
        open_window(self);
        let _ = self.emit_to(MAIN, UPDATE, ());
    }

    fn quit(&self) {
        // Only this process: a service is one of its own, and stays.
        self.exit(0);
    }

    fn icon(&self) -> Icon {
        if !has_icon(self) {
            Icon::None
        } else if icons_are_shown() {
            Icon::Shown
        } else {
            Icon::Unseen
        }
    }

    fn tray(&self) -> &Tray {
        self.state::<Tray>().inner()
    }

    fn aside(&self, work: fn(&Self)) {
        let app = self.clone();
        thread::spawn(move || work(&app));
    }

    fn wait(&self) {
        thread::sleep(PANEL_WAIT);
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && hides(window.label(), || window.app_handle().icon())
    {
        api.prevent_close();
        hide_window(window);
    }
}

/// Whether the desktop shows tray icons. Some Linux desktops do not, and then the icon
/// is made all the same and never seen.
#[cfg(target_os = "linux")]
pub fn icons_are_shown() -> bool {
    const WATCHER: &str = "org.kde.StatusNotifierWatcher";
    let ask = || -> zbus::Result<bool> {
        let bus = zbus::blocking::Connection::session()?;
        zbus::blocking::Proxy::new(&bus, WATCHER, "/StatusNotifierWatcher", WATCHER)?
            .get_property("IsStatusNotifierHostRegistered")
    };
    ask().unwrap_or(false)
}

#[cfg(not(target_os = "linux"))]
pub fn icons_are_shown() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use crate::controls::Act;
    use std::cell::{Cell, RefCell};

    use super::*;
    use crate::words::{EN, JA};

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
            chosen: false,
            old: false,
            version: None,
            behind: false,
            running: false,
            started_at: None,
            pid: None,
            memory: None,
            last_used: None,
            held: false,
            holdable: true,
            startable: true,
            act: None,
        }
    }

    /// The store at `path`, as an AI app's settings name it.
    fn by(path: &str) -> Named {
        Named {
            path: path.into(),
            old: false,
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
    fn the_store_chosen_in_the_setup_is_shown_whatever_else_runs() {
        let mine = |store: Store| Store {
            chosen: true,
            ..store
        };
        for (store, state) in [
            (store("/mine.db"), PAUSED),
            (held("/mine.db"), HELD),
            (running("/mine.db"), RUNNING),
        ] {
            let stores = [running("/other.db"), mine(store), held("/held.db")];
            assert_eq!(acts_on(&stores), "/mine.db");
            assert_eq!(show(&stores).state, state);
        }
    }

    #[test]
    fn a_store_only_an_old_cpersona_opens_is_not_said_to_wait() {
        let old = Store {
            old: true,
            ..store("/a.db")
        };
        assert_eq!(
            show(std::slice::from_ref(&old)).state,
            Some(State::Unstarted)
        );
        // Neither of the two is more than the other: the first is shown.
        let both = [store("/b.db"), old];
        assert_eq!(show(&both).state, PAUSED);
    }

    #[test]
    fn a_store_that_could_not_be_started_again_is_not_offered_to_be_stopped() {
        let unknown = |store: Store| Store {
            startable: false,
            ..store
        };
        assert_eq!(show(&[unknown(store("/a.db"))]).control, None);
        assert!(show(&[unknown(running("/a.db"))]).control.is_some());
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
                    named(look).then(|| by("/a.db")).into_iter().collect()
                })
                .iter()
                .map(|named| store(&named.path))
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
        let named = vec![by("/a.db")];
        for _ in 0..2 {
            assert_eq!(settings.stores(false, now, || named.clone()), named);
        }
        assert_eq!(settings.stores(false, now, || panic!("read again")), named);
        settings.forget();
        assert!(settings.stores(false, now, Vec::new).is_empty());
    }

    #[test]
    fn the_settings_are_read_again_once_after_the_app_changed_them() {
        let now = Instant::now();
        let (tray, mut settings) = (Tray::default(), Settings::default());
        let mut names = |named: Option<&str>| {
            tray.note_change(&mut settings);
            let mut read = false;
            let stores = settings.stores(false, now, || {
                read = true;
                named.into_iter().map(by).collect()
            });
            (stores.len(), read)
        };
        // Read twice, and kept from then on.
        assert_eq!(
            [(); 3].map(|()| names(None)),
            [(0, true), (0, true), (0, false)]
        );
        tray.changed.store(true, Ordering::Relaxed);
        assert_eq!(
            [(); 3].map(|()| names(Some("/a.db"))),
            [(1, true), (1, true), (1, false)]
        );
    }

    #[test]
    fn a_look_at_the_services_does_not_cut_the_wait_after_it_short() {
        let wake = Wake::default();
        let limit = Duration::from_millis(60);
        let waits = |looks: bool| {
            let began = Instant::now();
            if looks {
                // As a look asks each service beside the others.
                let asked = thread::scope(|s| s.spawn(|| true).join());
                assert!(asked.unwrap());
            }
            wake.wait(limit);
            began.elapsed() >= limit
        };
        assert_eq!([true, false, true, true].map(waits), [true; 4]);

        // Asked before it began or while it goes on, it ends, and the next one is whole.
        wake.ask();
        wake.ask();
        assert_eq!([(); 2].map(|()| waits(false)), [false, true]);
        let began = Instant::now();
        thread::scope(|s| {
            s.spawn(|| wake.wait(Duration::from_secs(20)));
            thread::sleep(limit);
            wake.ask();
        });
        assert!(began.elapsed() < Duration::from_secs(10));
        // The thread that looks waits so, and by no other way.
        let this = include_str!("tray.rs").split("mod tests").next().unwrap();
        assert_eq!(this.matches("wake.wait(LOOK_EVERY)").count(), 1);
        assert!(!this.contains("thread::park"));
    }

    /// Neither the thread that looks nor a change of an AI app's settings runs in a test.
    #[test]
    fn a_change_of_the_settings_is_told_to_the_tray_whatever_came_of_it() {
        let told = |source: &str, lines: &str| {
            let plain = |text: &str| -> String {
                let code = text.lines().filter(|l| !l.trim_start().starts_with("//"));
                code.flat_map(str::split_whitespace).collect()
            };
            plain(source).matches(&plain(lines)).count()
        };
        let change = "\
            .await
            .unwrap_or(Err(Reason::Failed.into()));
            tray::settings_changed(&told);
            done
        }";
        assert_eq!(told(include_str!("connections/write.rs"), change), 1);
        let this = include_str!("tray.rs").split("mod tests").next().unwrap();
        for lines in [
            "tray.note_change(&mut settings); let now = look(",
            "changed.store(true, Ordering::Relaxed); look_again(app);",
        ] {
            assert_eq!(told(this, lines), 1, "{lines}");
        }
    }

    /// The process screen's text of `key` in the table that begins with `table`.
    fn screens_word(lang: Lang, table: &str, key: &str) -> &'static str {
        let source = match lang {
            Lang::Ja => include_str!("../../src/words/ja/process.ts"),
            Lang::En => include_str!("../../src/words/en/process.ts"),
        };
        let (_, rest) = source.split_once(table).expect(table);
        let (table, _) = rest.split_once('}').unwrap();
        let (_, text) = table.split_once(&format!(" {key}: \"")).expect(key);
        text.split('"').next().unwrap()
    }

    #[test]
    fn the_words_are_the_process_screens() {
        for lang in [Lang::Ja, Lang::En] {
            let words = &lang.words().tray;
            let screens = |key| screens_word(lang, "const STATES: ", key);
            assert_eq!(word(words, State::Running), screens("running"));
            assert_eq!(word(words, State::Starting), screens("starting"));
            // The screens name the two the other way round, as the prototype does.
            assert_eq!(word(words, State::Paused), screens("stopped"));
            assert_eq!(word(words, State::Held), screens("paused"));
            assert_ne!(screens("stopped"), screens("paused"));
            let process = |key| screens_word(lang, "export const process", key);
            assert_eq!(word(words, State::Unstarted), process("unstarted"));
            let service = format!("{}: X", process("service"));
            assert_eq!((words.service)("X"), service);
            let verbs = |key| screens_word(lang, "  verbs: ", key);
            assert_eq!([words.hold, words.start], [verbs("hold"), verbs("start")]);
        }
    }

    #[test]
    fn the_state_is_said_and_not_only_drawn_faint() {
        let ja = |state| tooltip(&JA.tray, state);
        assert_eq!(ja(RUNNING), "CPersona+: 実行中");
        assert_eq!(ja(STARTING), "CPersona+: 起動中");
        assert_eq!(ja(HELD), "CPersona+: 停止中");
        assert_eq!(ja(PAUSED), "CPersona+: 待機中");
        assert_eq!(ja(NO_STORE), "CPersona+");
        let en = |state| tooltip(&EN.tray, state);
        assert_eq!(en(RUNNING), "CPersona+: Running");
        assert_eq!(en(STARTING), "CPersona+: Starting");
        assert_eq!(en(HELD), "CPersona+: Stopped");
        assert_eq!(en(PAUSED), "CPersona+: Idle");
        assert_eq!(en(NO_STORE), "CPersona+");
    }

    /// The menu's lines by group: each one's text, what it does and whether it can be
    /// chosen.
    fn lines(shown: &Shown) -> Vec<Vec<(String, Option<Action>, bool)>> {
        lines_in(Lang::Ja, shown)
    }

    fn lines_in(lang: Lang, shown: &Shown) -> Vec<Vec<(String, Option<Action>, bool)>> {
        menu_entries(&lang.words().tray, shown)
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
            (without(&[store("/a.db")]), "CPersonaサービス: 待機中"),
            (without(&[held("/a.db")]), "CPersonaサービス: 停止中"),
            (without(&[]), "表示する記録先なし"),
            (show(&[]), "表示する記録先なし"),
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
    fn the_menu_updates_the_app_only_while_there_is_a_newer_version() {
        for (lang, says) in [
            (Lang::Ja, "2.7.1にアップデート"),
            (Lang::En, "Update to 2.7.1"),
        ] {
            let without = show(&[running("/a.db")]);
            let with = Shown {
                update: Some("2.7.1".into()),
                ..without.clone()
            };
            // The icon is drawn again for it.
            assert_ne!(with, without);
            let mut lines = lines_in(lang, &with);
            let line = (says.to_string(), Some(Action::Update), true);
            assert_eq!(lines.remove(2), [line]);
            assert_eq!(lines, lines_in(lang, &without));
        }
    }

    /// Neither the look nor the window is there in a test. Without the second the user would
    /// agree on a page they do not see.
    #[test]
    fn the_line_for_the_update_opens_the_window_and_leaves_the_rest_to_the_page() {
        let this = include_str!("tray.rs").split("mod tests").next().unwrap();
        let code: String = this.split_whitespace().collect();
        for lines in [
            "letupdate=update::offered(app);",
            "Shown{update,..shown(&stores,controls::commands(app).service,&home)}",
            "fnupdate(&self){open_window(self);let_=self.emit_to(MAIN,UPDATE,());}",
        ] {
            assert_eq!(code.matches(lines).count(), 1, "{lines}");
        }
    }

    #[test]
    fn the_menu_stops_the_store_it_names_or_starts_it_when_kept_stopped() {
        for (stores, says, does, verb) in [
            (running("/Users/a/m.db"), "実行中", "停止", Verb::Hold),
            (store("/Users/a/m.db"), "待機中", "停止", Verb::Hold),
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
            let [service, window, _] = menu_entries(&JA.tray, &now).try_into().unwrap();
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
        assert_eq!(said[2..], ["停止に失敗しました"]);
        assert_eq!((line.as_str(), ready), ("停止", true));
    }

    #[test]
    fn the_menu_in_english_says_and_does_the_same() {
        let after = |verb| doing(running("/Users/a/m.db"), verb, Stage::Failed);
        let old = Store {
            old: true,
            ..store("/Users/a/m.db")
        };
        for (store, says, failed, does) in [
            (running("/Users/a/m.db"), "Running", None, "Stop"),
            (store("/Users/a/m.db"), "Idle", None, "Stop"),
            (held("/Users/a/m.db"), "Stopped", None, "Start"),
            (old, "Not started", None, "Stop"),
            (
                after(Verb::Pause),
                "Running",
                Some("Could not pause"),
                "Stop",
            ),
            (after(Verb::Hold), "Running", Some("Could not stop"), "Stop"),
            (
                after(Verb::Start),
                "Running",
                Some("Could not start"),
                "Stop",
            ),
        ] {
            let now = show(&[store]);
            let texts = |lang| -> Vec<Vec<String>> {
                let groups = lines_in(lang, &now).into_iter();
                groups
                    .map(|group| group.into_iter().map(|(text, ..)| text).collect())
                    .collect()
            };
            let mut service = vec![format!("CPersona service: {says}"), "Store: ~/m.db".into()];
            service.extend(failed.map(String::from));
            let window = vec!["Open CPersona+".to_string(), does.into()];
            assert_eq!(
                texts(Lang::En),
                [service, window, vec!["Quit CPersona+".into()]]
            );
            // Only the texts are others.
            let rest = |lang| -> Vec<Vec<(Option<Action>, bool)>> {
                let groups = lines_in(lang, &now).into_iter();
                groups
                    .map(|group| group.into_iter().map(|(_, a, ready)| (a, ready)).collect())
                    .collect()
            };
            assert_eq!(rest(Lang::En), rest(Lang::Ja));
        }
        assert_eq!(lines_in(Lang::En, &show(&[]))[0][0].0, "No store to show");
    }

    /// The thread that looks cannot run in a test. What it compares has the language in it,
    /// so another language alone has the icon drawn again.
    #[test]
    fn the_icon_is_drawn_again_in_another_language() {
        let this = include_str!("tray.rs").split("mod tests").next().unwrap();
        let code: String = this.split_whitespace().collect();
        for lines in [
            "letnow=(language::now(&looked),now);",
            "drawn.as_ref()!=Some(&now)&&draw(&looked,now.0,&now.1).is_ok(){*drawn=Some(now);}",
        ] {
            assert_eq!(code.matches(lines).count(), 1, "{lines}");
        }
    }

    #[test]
    fn the_failures_are_the_process_screens() {
        for lang in [Lang::Ja, Lang::En] {
            for (verb, key) in [
                (Verb::Pause, "pause"),
                (Verb::Hold, "hold"),
                (Verb::Start, "start"),
            ] {
                let screens = screens_word(lang, "  notDone: ", key);
                assert_eq!(failure(&lang.words().tray, verb), screens);
            }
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
            let now = Shown {
                update: Some("2.7.1".into()),
                ..show(&[stores])
            };
            let entries = menu_entries(&JA.tray, &now).into_iter().flatten();
            let actions: Vec<Action> = entries.filter_map(|entry| entry.action).collect();
            assert_eq!(actions.len(), 4);
            for action in actions {
                assert_eq!(Action::of_line(&action.id()), Some(action));
            }
        }
        assert_eq!(Action::of_line("state"), None);
        assert_eq!(Action::of_line("pause:/a.db"), None);
    }

    /// An app that notes what it does. Its window is `closed`, and each wait moves its icon
    /// on to the next of `icons`, the last of which stays.
    struct Noted {
        did: RefCell<Vec<&'static str>>,
        tray: Tray,
        icons: Vec<Icon>,
        waits: Cell<usize>,
    }

    impl Noted {
        fn new(closed: bool, icons: &[Icon]) -> Self {
            let tray = Tray::default();
            tray.set_closed(closed);
            Noted {
                did: RefCell::default(),
                tray,
                icons: icons.to_vec(),
                waits: Cell::new(0),
            }
        }

        /// What it does to stay within reach, and after how many waits.
        fn reached(self) -> (Vec<&'static str>, usize) {
            keep_reachable(&self);
            (self.did.into_inner(), self.waits.get())
        }
    }

    impl Does for Noted {
        fn open_window(&self) {
            self.tray.set_closed(false);
            self.did.borrow_mut().push("open the window");
        }
        fn service(&self, verb: Verb, store: String) {
            assert_eq!(store, "/a.db");
            self.did.borrow_mut().push(verb.word());
        }
        fn update(&self) {
            self.did.borrow_mut().push("update the app");
        }
        fn quit(&self) {
            self.did.borrow_mut().push("end the app");
        }
        fn icon(&self) -> Icon {
            self.icons[self.waits.get().min(self.icons.len() - 1)]
        }
        fn tray(&self) -> &Tray {
            &self.tray
        }
        fn aside(&self, work: fn(&Self)) {
            work(self);
        }
        fn wait(&self) {
            self.waits.set(self.waits.get() + 1);
        }
    }

    #[test]
    fn quitting_ends_the_app_and_nothing_else_does() {
        for (action, does) in [
            (Action::Open, "open the window"),
            (Action::Service(Verb::Hold, "/a.db".into()), "hold"),
            (Action::Service(Verb::Start, "/a.db".into()), "start"),
            (Action::Update, "update the app"),
            (Action::Quit, "end the app"),
        ] {
            let app = Noted::new(true, &[Icon::Shown]);
            act(&app, action.clone());
            assert_eq!(app.did.into_inner(), [does], "{action:?}");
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
        assert!(hides(MAIN, || Icon::Shown));
        assert!(!hides(MAIN, || Icon::Unseen));
        assert!(!hides(MAIN, || Icon::None));
        assert!(!hides("another", || Icon::Shown));
    }

    #[test]
    fn an_app_without_its_window_opens_it_unless_its_icon_is_shown() {
        const OPENS: &[&str] = &["open the window"];
        use Icon::{Shown, Unseen};
        let of = |closed, icons: &[Icon]| {
            let (did, waits) = Noted::new(closed, icons).reached();
            (did == OPENS, waits)
        };
        assert_eq!(of(true, &[Shown]), (false, 0));
        // Turned off, or not made: nothing to wait for.
        assert_eq!(of(true, &[Icon::None]), (true, 0));
        // The panel starts a little later than the app, or never.
        assert_eq!(of(true, &[Unseen, Unseen, Shown]), (false, 2));
        assert_eq!(of(true, &[Unseen]), (true, PANEL_WAITS as usize));
        // Turned off while it was waited for.
        assert_eq!(of(true, &[Unseen, Icon::None]), (true, 1));
        // An open window is left as it is.
        for icon in [Shown, Unseen, Icon::None] {
            assert_eq!(of(false, &[icon]), (false, 0));
        }
    }

    /// The states an icon can go through while an app starts, and whether it is shown at
    /// the end.
    const STARTS: [(&[Icon], bool); 4] = [
        (&[Icon::Shown], true),
        (&[Icon::Unseen, Icon::Shown], true),
        (&[Icon::Unseen], false),
        (&[Icon::None], false),
    ];

    #[test]
    fn a_start_by_the_user_opens_the_window_and_one_at_login_only_without_an_icon() {
        for (icons, shown) in STARTS {
            // As it is when the app starts: nothing was noted of its window yet.
            let app = Noted::new(false, icons);
            begin(&app, false);
            assert_eq!(*app.did.borrow(), ["open the window"], "{icons:?}");
            assert_eq!(app.waits.get(), 0, "{icons:?}");

            let app = Noted::new(false, icons);
            begin(&app, true);
            assert_eq!(app.did.borrow().is_empty(), shown, "{icons:?}");
            // Within reach either way: by the icon, or by the window.
            assert_eq!(app.tray.is_closed(), shown, "{icons:?}");
        }
    }

    #[test]
    fn a_second_launch_opens_the_window_unless_it_is_the_login_entrys() {
        for (icons, _) in STARTS {
            let app = Noted::new(true, icons);
            launched_again(&app, true);
            assert!(app.did.borrow().is_empty());
            launched_again(&app, false);
            assert_eq!(*app.did.borrow(), ["open the window"]);
        }
    }

    /// What starts the app cannot run in a test, and without one of these lines a launch
    /// shows no window, or one at login leaves nothing to open it with.
    #[test]
    fn the_app_starts_by_these_rules() {
        let source: String = include_str!("lib.rs")
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .flat_map(|line| line.split_whitespace())
            .collect();
        for call in [
            // The icon is put up first, as what is shown depends on it.
            "general::start(app.handle());\
             tray::start(app.handle());\
             letat_login=general::at_login(std::env::args());\
             tray::begin(app.handle(),at_login&&!was_updated);",
            "tauri_plugin_single_instance::init(|app,args,_|{\
             letown=&app.package_info().version;\
             ifmakes_way(&args,own,||!under_way(app).is_empty()){app.exit(0);}\
             else{tray::launched_again(app,general::at_login(args));}})",
            "tauri_plugin_autostart::Builder::new().arg(general::AT_LOGIN).build()",
            ".on_window_event(tray::on_window_event)",
        ] {
            assert_eq!(source.matches(call).count(), 1, "{call}");
        }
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
        let drawn = |state| image(state).rgba().to_vec();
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
            let icon = image(now);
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
