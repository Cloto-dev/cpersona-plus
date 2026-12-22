//! The app's icon in the menu bar (macOS) or the tray (Windows, Linux). It keeps the
//! app running while its window is closed: closing the window hides it, and the app
//! ends only when it is quit.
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
use std::thread;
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

/// What the app does when asked, apart from who asks, so that a test can note it instead.
trait Does {
    fn open_window(&self);
    /// End the app's process.
    fn quit(&self);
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

fn icon(state: State) -> Image<'static> {
    let (pixels, width, height) = mark(MACOS, state != State::Running);
    Image::new_owned(pixels, width, height)
}

/// What the app keeps about its icon.
#[derive(Default)]
pub struct Tray {
    /// Whether the icon was made.
    made: AtomicBool,
    /// Whether the app's window was closed, and not opened since.
    closed: AtomicBool,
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
    let app = app.clone();
    thread::spawn(move || {
        let mut drawn = None;
        let mut settings = Settings::default();
        loop {
            let now = look(&app, &mut settings);
            if drawn != Some(now) && draw(&app, now).is_ok() {
                drawn = Some(now);
            }
            thread::sleep(LOOK_EVERY);
        }
    });
    Ok(())
}

fn put_icon(app: &AppHandle) -> tauri::Result<()> {
    // Nothing is known of the services yet; the first look follows at once.
    let unknown = State::NoStore;
    TrayIconBuilder::with_id(TRAY)
        .icon_templated(icon(unknown))
        .tooltip(tooltip(unknown))
        .menu(&menu(app, unknown)?)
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
    tray.set_icon_templated(Some(icon(state)))?;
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

    #[test]
    fn quitting_ends_the_app_and_nothing_else_does() {
        #[derive(Default)]
        struct Noted(std::cell::RefCell<Vec<&'static str>>);
        impl Does for Noted {
            fn open_window(&self) {
                self.0.borrow_mut().push("open the window");
            }
            fn quit(&self) {
                self.0.borrow_mut().push("end the app");
            }
        }
        for (action, does) in [
            (Action::Open, "open the window"),
            (Action::Quit, "end the app"),
        ] {
            let app = Noted::default();
            act(&app, action);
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
