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
//! that opens the window and one that quits. On Linux a right click opens it, and a left
//! click, where the desktop hands it to the app, opens the window.
//!
//! The icon's state is looked at again every `LOOK_EVERY`. Whether a service runs is told
//! by its proof, which is not use, so a resident app does not keep an idle service from
//! stopping. While none runs, the AI apps' settings tell a pause from no store, and they
//! are read far less often (`Settings`). Nothing here starts or stops a service: memory
//! works the same with the window closed and with the app quit.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread::{self, Thread};
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

use crate::{connections, processes, service};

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

/// How long, at login, the app waits for the desktop to show its icon: a Linux desktop can
/// start its panel after the apps.
const PANEL_WAITS: u32 = 30;
const PANEL_WAIT: Duration = Duration::from_secs(1);

/// The state of the store the memory screens read, by the names the screens give the
/// states (`src/process/data.ts`).
#[derive(Clone, Copy, Debug, PartialEq)]
enum State {
    /// A service runs: the memory screens read one that does.
    Running,
    /// None runs, and one starts again when an AI app uses memory.
    Stopped,
    /// None runs, and no AI app's settings name a store.
    NoStore,
}

/// The state, from whether each recorded service runs. Whether the AI apps' settings name
/// a store (`configured`) is asked only when none does.
fn state(running: &[bool], configured: impl FnOnce() -> bool) -> State {
    if running.contains(&true) {
        State::Running
    } else if configured() {
        State::Stopped
    } else {
        State::NoStore
    }
}

/// Whether the AI apps' settings name a store, kept from one look to the next. Reading them
/// opens a file in the folder of every project Claude Code knows, which can be on a disk
/// that sleeps or on another computer, and a service stops by itself when no one uses it,
/// so a resident app often finds none running.
#[derive(Default)]
struct Settings {
    /// What they said, and from when on they are read again.
    said: Option<(bool, Instant)>,
}

impl Settings {
    /// The state at `now`. The settings are read (`read`) when a look finds that no service
    /// runs any more, and from then on every `SETTINGS_EVERY`.
    fn state(&mut self, running: &[bool], now: Instant, read: impl FnOnce() -> bool) -> State {
        let state = state(running, || self.name_a_store(now, read));
        if state == State::Running {
            self.forget();
        }
        state
    }

    /// An answer unlike the one before is asked again at the next look, and kept once it
    /// is the same twice: an app may have been in the middle of writing its settings.
    fn name_a_store(&mut self, now: Instant, read: impl FnOnce() -> bool) -> bool {
        if let Some((named, again)) = self.said
            && now < again
        {
            return named;
        }
        let named = read();
        let same = self.said.is_some_and(|(before, _)| before == named);
        let again = if same { now + SETTINGS_EVERY } else { now };
        self.said = Some((named, again));
        named
    }

    /// Read them again at the next look that finds no service running.
    fn forget(&mut self) {
        self.said = None;
    }
}

/// The service's word for the state, as the process screen has it.
fn word(state: State) -> Option<&'static str> {
    match state {
        State::Running => Some("実行中"),
        State::Stopped => Some("一時停止中"),
        State::NoStore => None,
    }
}

/// The icon's tooltip. The icon is drawn faint when no service runs; this says it.
fn tooltip(state: State) -> String {
    match word(state) {
        Some(word) => format!("CPersona+: {word}"),
        None => "CPersona+".into(),
    }
}

/// What the menu can ask of the app.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Action {
    /// Open the app's window.
    Open,
    /// End the app, and nothing else.
    Quit,
}

impl Action {
    /// The name of a menu line that does this.
    fn id(self) -> &'static str {
        match self {
            Action::Open => "open",
            Action::Quit => "quit",
        }
    }

    /// What the menu line of this name does, if anything.
    fn of_line(id: &str) -> Option<Action> {
        [Action::Open, Action::Quit]
            .into_iter()
            .find(|action| action.id() == id)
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
        Action::Quit => app.quit(),
    }
}

/// A line of the menu; one without an action only says something.
#[derive(Debug, PartialEq)]
struct Entry {
    text: String,
    action: Option<Action>,
}

/// The menu's lines, in order, each its own group.
fn menu_entries(state: State) -> [Entry; 3] {
    [
        Entry {
            text: match word(state) {
                Some(word) => format!("CPersonaサービス: {word}"),
                None => "CPersonaサービスに接続できません".into(),
            },
            action: None,
        },
        Entry {
            text: "管理画面を開く".into(),
            action: Some(Action::Open),
        },
        Entry {
            text: "CPersona+を終了".into(),
            action: Some(Action::Quit),
        },
    ]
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

/// The icon's pixels (RGBA), its width and its height. For macOS (`template`) it is a
/// black shape, which the menu bar recolours for light and dark, two pixels to a point:
/// the bar's 22 points tall with a mark of 14 points in it, as tall as the round icons of
/// the system beside it. Elsewhere the taskbar shows the pixels as they are, light or
/// dark, so the mark is white with a dark edge and as large as the icon. `faint` is for
/// when no service runs.
fn mark(template: bool, faint: bool) -> (Vec<u8>, u32, u32) {
    // Pixels to one of the mark's units, and the width of the edge in those units.
    let (width, height, unit, edge) = if template {
        (32, 44, 0.7, 0.0)
    } else {
        (32, 32, 0.64, 4.0)
    };
    let strength = if faint { 0.4 } else { 1.0 };
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for row in 0..height {
        for column in 0..width {
            let on_mark =
                |pixel: u32, of: u32| (f64::from(pixel) + 0.5 - f64::from(of) / 2.0) / unit + 32.0;
            let outside = outside_mark(on_mark(column, width), on_mark(row, height));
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

fn image(state: State) -> Image<'static> {
    let (pixels, width, height) = mark(MACOS, state != State::Running);
    Image::new_owned(pixels, width, height)
}

/// What the app keeps about its icon.
#[derive(Default)]
pub struct Tray {
    /// Whether the app's window was closed, and not opened since.
    closed: AtomicBool,
    /// The state the icon shows; None when it has yet to be drawn. Held while the icon is
    /// drawn, made or taken down, so a state is never kept for another icon than its own.
    drawn: Mutex<Option<State>>,
    /// The thread that looks at the state.
    looking: OnceLock<Thread>,
}

impl Tray {
    /// The app's window is closed, or is brought back: see `if_closed`.
    fn set_closed(&self, closed: bool) {
        self.closed.store(closed, Ordering::Relaxed);
    }

    fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed)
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
    let looking = thread::spawn(move || {
        let mut settings = Settings::default();
        loop {
            if looked.tray_by_id(TRAY).is_some() {
                let now = look(&looked, &mut settings);
                let tray = looked.state::<Tray>();
                let mut drawn = tray.drawn.lock().unwrap();
                if *drawn != Some(now) && draw(&looked, now).is_ok() {
                    *drawn = Some(now);
                }
            }
            thread::park_timeout(LOOK_EVERY);
        }
    });
    let _ = app.state::<Tray>().looking.set(looking.thread().clone());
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
    if let Some(looking) = tray.looking.get() {
        looking.unpark();
    }
    Ok(())
}

/// Whether the icon is up, shown by the desktop or not.
pub fn has_icon(app: &AppHandle) -> bool {
    app.tray_by_id(TRAY).is_some()
}

fn put_icon(app: &AppHandle) -> tauri::Result<()> {
    // Nothing is known of the services yet; the first look follows at once.
    let unknown = State::NoStore;
    TrayIconBuilder::with_id(TRAY)
        .icon_templated(image(unknown))
        .tooltip(tooltip(unknown))
        .menu(&menu(app, unknown)?)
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

fn menu(app: &AppHandle, state: State) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    for (i, entry) in menu_entries(state).into_iter().enumerate() {
        if i > 0 {
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        let id = entry.action.map_or("state", Action::id);
        let enabled = entry.action.is_some();
        menu.append(&MenuItem::with_id(
            app,
            id,
            entry.text,
            enabled,
            None::<&str>,
        )?)?;
    }
    Ok(menu)
}

/// The state now: whether a service runs, from proofs, and while none does what the AI
/// apps' settings say.
fn look(app: &AppHandle, settings: &mut Settings) -> State {
    let Ok(home) = app.path().home_dir() else {
        return State::NoStore;
    };
    let records = service::records(&service::service_dir(&home));
    settings.state(&processes::running(&records), Instant::now(), || {
        !connections::configured_stores(&connections::Places::of_this_computer(home)).is_empty()
    })
}

/// Show `state` on the icon.
fn draw(app: &AppHandle, state: State) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY) else {
        return Ok(());
    };
    tray.set_icon_templated(Some(image(state)))?;
    tray.set_tooltip(Some(tooltip(state)))?;
    tray.set_menu(Some(menu(app, state)?))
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
    use std::cell::{Cell, RefCell};

    use super::*;

    const RUNNING: State = State::Running;
    const STOPPED: State = State::Stopped;
    const NO_STORE: State = State::NoStore;

    #[test]
    fn one_running_service_is_enough_and_the_settings_are_then_not_read() {
        let unread = || panic!("the AI apps' settings were read");
        assert_eq!(state(&[false, true, false], unread), RUNNING);
    }

    #[test]
    fn with_none_running_the_settings_tell_a_pause_from_no_store() {
        for running in [&[] as &[bool], &[false, false]] {
            assert_eq!(state(running, || true), STOPPED);
            // Also after a pause: the last AI app may have been disconnected since.
            assert_eq!(state(running, || false), NO_STORE);
        }
    }

    /// The looks of `minutes`, two in each, at which the settings are read, and the state
    /// at the last. `running` and `named` tell what each look finds.
    fn looks(
        minutes: u32,
        running: impl Fn(u32) -> bool,
        named: impl Fn(u32) -> bool,
    ) -> (Vec<u32>, State) {
        let start = Instant::now();
        let mut settings = Settings::default();
        let mut reads = Vec::new();
        let mut last = NO_STORE;
        for look in 0..minutes * 2 {
            last = settings.state(&[running(look)], start + LOOK_EVERY * look, || {
                reads.push(look);
                named(look)
            });
        }
        (reads, last)
    }

    #[test]
    fn while_none_runs_the_settings_are_read_twice_and_then_every_ten_minutes() {
        for (named, state) in [(true, STOPPED), (false, NO_STORE)] {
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
            (vec![0, 1, 2], STOPPED)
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
        for _ in 0..2 {
            assert_eq!(settings.state(&[], now, || true), STOPPED);
        }
        assert_eq!(settings.state(&[], now, || panic!("read again")), STOPPED);
        settings.forget();
        assert_eq!(settings.state(&[], now, || false), NO_STORE);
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
        assert_eq!(word(RUNNING).unwrap(), screens_word("running"));
        assert_eq!(word(STOPPED).unwrap(), screens_word("stopped"));
        assert_eq!(word(NO_STORE), None);
        assert_ne!(screens_word("stopped"), screens_word("paused"));
    }

    #[test]
    fn the_state_is_said_and_not_only_drawn_faint() {
        assert_eq!(tooltip(RUNNING), "CPersona+: 実行中");
        assert_eq!(tooltip(STOPPED), "CPersona+: 一時停止中");
        assert_eq!(tooltip(NO_STORE), "CPersona+");
    }

    #[test]
    fn the_menu_says_the_state_and_offers_only_what_works() {
        for (now, says) in [
            (RUNNING, "CPersonaサービス: 実行中"),
            (STOPPED, "CPersonaサービス: 一時停止中"),
            (NO_STORE, "CPersonaサービスに接続できません"),
        ] {
            let lines = menu_entries(now).map(|e| (e.text, e.action));
            assert_eq!(
                lines,
                [
                    (says.to_string(), None),
                    ("管理画面を開く".to_string(), Some(Action::Open)),
                    ("CPersona+を終了".to_string(), Some(Action::Quit)),
                ]
            );
        }
        assert_ne!(Action::Open.id(), Action::Quit.id());
    }

    #[test]
    fn each_menu_line_does_what_it_says() {
        for entry in menu_entries(RUNNING) {
            if let Some(action) = entry.action {
                assert_eq!(Action::of_line(action.id()), Some(action));
            }
        }
        assert_eq!(Action::of_line("state"), None);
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
            (Action::Quit, "end the app"),
        ] {
            let app = Noted::new(true, &[Icon::Shown]);
            act(&app, action);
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
             tray::begin(app.handle(),general::at_login(std::env::args()));",
            "tauri_plugin_single_instance::init(|app,args,_|{\
             tray::launched_again(app,general::at_login(args));})",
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
        let mark = mark(true, false);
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
        let mark = mark(false, false);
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
            let (full, faint) = (mark(template, false).0, mark(template, true).0);
            assert!(full.chunks(4).any(|p| p[3] == 255));
            for (a, b) in full.chunks(4).zip(faint.chunks(4)) {
                assert_eq!(a[..3], b[..3]);
                assert!((f64::from(a[3]) * 0.4 - f64::from(b[3])).abs() <= 1.0);
            }
        }
    }

    #[test]
    fn the_icon_is_strong_only_while_a_service_runs() {
        for (now, strongest) in [(RUNNING, 255), (STOPPED, 102), (NO_STORE, 102)] {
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
