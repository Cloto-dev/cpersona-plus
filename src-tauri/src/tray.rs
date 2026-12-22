//! The app's icon in the menu bar (macOS) or the tray (Windows, Linux). It keeps the
//! app running while its window is closed: closing the window hides it, and the app
//! ends only when it is quit.
//!
//! On macOS and Windows a click opens a small panel at the icon, a window of its own
//! that the screens draw (`src/tray`). Linux does not tell where the icon is, so there a
//! right click shows a native menu with the panel's words, and a left click, where the
//! desktop hands it to the app, opens the app's window. The menu leaves out the number of
//! memories: reading that is use of the service, so it is read only when the panel opens,
//! and nothing tells when a menu does.
//!
//! The icon's state is looked at again every `LOOK_EVERY`. Whether a service runs is told
//! by its proof, which is not use, so a resident app does not keep an idle service from
//! stopping. While none runs, the AI apps' settings tell a pause from no store, and they
//! are read far less often (`Settings`). Nothing here starts or stops a service: memory
//! works the same with the window closed and with the app quit.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, Manager, PhysicalPosition, Rect, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};

use crate::{connections, processes, service};

/// The app's window, by its label in the configuration.
const MAIN: &str = "main";
/// The panel's window, and the icon it belongs to.
const TRAY: &str = "tray";
/// Told to a window's screens when it opens and when it is hidden (`src/useShown.ts`).
const SHOWN: &str = "shown";

const MACOS: bool = cfg!(target_os = "macos");
/// Whether a click opens the panel; else it opens the app's window, and the icon has a
/// native menu.
const PANEL: bool = cfg!(not(target_os = "linux"));

/// How often the icon's state is looked at again.
const LOOK_EVERY: Duration = Duration::from_secs(30);
/// How often the AI apps' settings are read again while no service runs.
const SETTINGS_EVERY: Duration = Duration::from_secs(600);
/// A press on the icon takes the focus from an open panel, which hides it, just before
/// the press itself arrives. A panel hidden no longer ago than this was open.
const JUST_NOW: Duration = Duration::from_millis(250);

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

/// What the panel and the menu can ask of the app.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    /// Open the app's window.
    Open,
    /// End the app, and nothing else.
    Quit,
    /// Close the panel.
    Dismiss,
}

impl Action {
    /// The name of a menu line that does this.
    fn id(self) -> &'static str {
        match self {
            Action::Open => "open",
            Action::Quit => "quit",
            Action::Dismiss => "dismiss",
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
    fn hide_panel(&self);
    /// End the app's process.
    fn quit(&self);
}

fn act(app: &impl Does, action: Action) {
    match action {
        Action::Open => app.open_window(),
        Action::Quit => app.quit(),
        Action::Dismiss => app.hide_panel(),
    }
}

/// A line of the native menu; one without an action only says something.
#[derive(Debug, PartialEq)]
struct Entry {
    text: String,
    action: Option<Action>,
}

/// The native menu's lines, in order, each its own group.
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

/// Whether a press on the icon opens the panel, given whether the panel is open and how
/// long ago it was hidden; else it closes it.
fn opens(shown: bool, hidden_for: Option<Duration>) -> bool {
    !shown && hidden_for.is_none_or(|ago| ago > JUST_NOW)
}

/// Whether closing the window `label` hides it. The panel is always hidden, to open
/// again at once. The app's window is hidden while there is an icon to open it from and
/// to quit with (`resident`); without one, closing it ends the app.
fn hides(label: &str, resident: impl FnOnce() -> bool) -> bool {
    label == TRAY || (label == MAIN && resident())
}

/// A rectangle: its left, its top, its width and its height.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Area {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Area {
    fn over(self, by: f64) -> Self {
        Area {
            x: self.x / by,
            y: self.y / by,
            w: self.w / by,
            h: self.h / by,
        }
    }

    fn middle(self) -> (f64, f64) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }

    fn holds(self, (x, y): (f64, f64)) -> bool {
        (self.x..self.x + self.w).contains(&x) && (self.y..self.y + self.h).contains(&y)
    }
}

/// A display: all of it, and what the menu bar or the taskbar leaves, in the pixels of
/// its own scale.
#[derive(Clone, Copy, Debug)]
struct Display {
    whole: Area,
    work: Area,
    scale: f64,
}

/// Where the panel's window goes, and whether that is above the icon.
#[derive(Debug, PartialEq)]
struct Spot {
    x: f64,
    y: f64,
    above: bool,
}

/// The card in the panel's window, which is wider by the card's shadow on both sides
/// (`src/tray/tray.css`).
const CARD_WIDTH: f64 = 312.0;
/// How far the card's right edge is from the icon's middle, as the design prototype
/// hangs it, and how near it may come to the display's edge.
const CARD_RIGHT: f64 = 23.0;
const CARD_EDGE: f64 = 8.0;
/// About how tall an icon is in points: the menu bar's height, which is 22 to 38.
const ICON_HEIGHT: f64 = 24.0;

/// Where the panel's window of `size` (in points) goes for an icon at `icon`, on the
/// display that holds the icon: under it, or above it in the display's lower half, where
/// a taskbar is.
///
/// Windows has one plane of pixels for all displays, and the answer is in it. macOS lays
/// displays out in points (`points`), but the icon's place and each display's are given
/// multiplied by that display's own scale, so each display is tried in its own points,
/// and the answer is in points. A display of another scale can then seem to hold the
/// icon too; the icon has its real height only on its own.
fn place(icon: Area, displays: &[Display], size: (f64, f64), points: bool) -> Option<Spot> {
    let (display, icon) = displays
        .iter()
        .map(|d| {
            let unit = if points { d.scale } else { 1.0 };
            let whole = d.whole.over(unit);
            let work = d.work.over(unit);
            let scale = d.scale / unit;
            (Display { whole, work, scale }, icon.over(unit))
        })
        .filter(|(d, icon)| d.whole.holds(icon.middle()))
        .min_by(|(_, a), (_, b)| {
            let off = |icon: &Area| (icon.h - ICON_HEIGHT).abs();
            off(a).total_cmp(&off(b))
        })?;
    let Display { whole, work, scale } = display;
    let (width, height) = (size.0 * scale, size.1 * scale);
    let (card, edge) = (CARD_WIDTH * scale, CARD_EDGE * scale);
    let right = (icon.middle().0 + CARD_RIGHT * scale)
        .min(work.x + work.w - edge)
        .max(work.x + edge + card);
    let above = icon.middle().1 > whole.middle().1;
    Some(Spot {
        x: right + (width - card) / 2.0 - width,
        y: if above {
            icon.y.min(work.y + work.h) - height
        } else {
            (icon.y + icon.h).max(work.y)
        },
        above,
    })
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
/// the bar's 22 points tall with the mark's square 16 points in it, as the design
/// prototype draws it. Elsewhere the taskbar shows the pixels as they are, light or
/// dark, so the mark is white with a dark edge and as large as the icon. `faint` is for
/// when no service runs.
fn mark(template: bool, faint: bool) -> (Vec<u8>, u32, u32) {
    // Pixels to one of the mark's units, and the width of the edge in those units.
    let (width, height, unit, edge) = if template {
        (32, 44, 0.5, 0.0)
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
    panel: Mutex<Panel>,
    /// Wakes the thread that looks at the state, when the panel opens.
    looker: OnceLock<SyncSender<()>>,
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

#[derive(Default)]
struct Panel {
    shown: bool,
    hidden_at: Option<Instant>,
    /// What the press that is going on will do: open the panel, or close it.
    press_opens: Option<bool>,
}

impl Panel {
    /// The button went `down` on the icon, or came up: whether to open the panel or to
    /// close it now, if either.
    ///
    /// What a press does is settled when it goes down, while it can still be told that
    /// it closed an open panel. It is done then where menus open on the press (`at_once`:
    /// macOS), and else when the button comes up: Windows' taskbar takes the focus while
    /// it is down, which would hide the panel again. A button that comes up without
    /// having gone down here, as at the end of a double click, does nothing.
    fn button(&mut self, down: bool, at_once: bool) -> Option<bool> {
        if down {
            let hidden_for = self.hidden_at.map(|at| at.elapsed());
            self.press_opens = Some(opens(self.shown, hidden_for));
        }
        if down == at_once {
            self.press_opens.take()
        } else {
            None
        }
    }
}

/// Put the icon up and keep its state. On an error there is no icon, and the app goes on
/// as one that ends with its window.
pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let windows = &app.config().app.windows;
    // Made now and kept hidden: Windows cannot make a window while it handles a click,
    // and the first click finds the panel drawn.
    let panel = match windows.iter().find(|w| PANEL && w.label == TRAY) {
        Some(config) => Some(WebviewWindowBuilder::from_config(app, config)?.build()?),
        None => None,
    };
    if let Err(e) = put_icon(app) {
        if let Some(panel) = panel {
            let _ = panel.destroy();
        }
        return Err(e);
    }
    let tray = app.state::<Tray>();
    tray.made.store(true, Ordering::Relaxed);
    // One wake is enough, however often the panel opens during a look.
    let (wake, woken) = mpsc::sync_channel(1);
    let _ = tray.looker.set(wake);
    let looking = app.clone();
    thread::spawn(move || {
        let mut drawn = None;
        let mut settings = Settings::default();
        loop {
            let now = look(&looking, &mut settings);
            if drawn != Some(now) && draw(&looking, now).is_ok() {
                drawn = Some(now);
            }
            match woken.recv_timeout(LOOK_EVERY) {
                // The panel reads the settings as it opens; the icon is to say the same.
                Ok(()) => settings.forget(),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    });
    Ok(())
}

fn put_icon(app: &AppHandle) -> tauri::Result<()> {
    // Nothing is known of the services yet; the first look follows at once.
    let unknown = State::NoStore;
    let mut icon = TrayIconBuilder::with_id(TRAY)
        .icon_templated(icon(unknown))
        .tooltip(tooltip(unknown))
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                rect, button_state, ..
            } = event
            {
                clicked(icon.app_handle(), rect, button_state);
            }
        });
    if !PANEL {
        icon = icon.menu(&menu(app, unknown)?).on_menu_event(|app, event| {
            if let Some(action) = Action::of_line(event.id().as_ref()) {
                act(app, action);
            }
        });
    }
    icon.build(app).map(|_| ())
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
    if !PANEL {
        tray.set_menu(Some(menu(app, state)?))?;
    }
    Ok(())
}

fn clicked(app: &AppHandle, icon: Rect, button: MouseButtonState) {
    if !PANEL {
        return open_window(app);
    }
    let down = button == MouseButtonState::Down;
    let press_opens = app
        .state::<Tray>()
        .panel
        .lock()
        .unwrap()
        .button(down, MACOS);
    match press_opens {
        Some(true) => {
            if let Some(window) = app.get_webview_window(TRAY) {
                let _ = show_panel(app, &window, icon);
            }
        }
        Some(false) => hide_panel(app),
        None => {}
    }
}

fn show_panel(app: &AppHandle, window: &WebviewWindow, icon: Rect) -> tauri::Result<()> {
    let spot = place(
        {
            // The icon's place comes in pixels: the scale changes nothing.
            let at = icon.position.to_physical::<f64>(1.0);
            let size = icon.size.to_physical::<f64>(1.0);
            Area {
                x: at.x,
                y: at.y,
                w: size.width,
                h: size.height,
            }
        },
        &displays(window)?,
        panel_size(app),
        MACOS,
    );
    let above = spot.as_ref().is_some_and(|s| s.above);
    if let Some(Spot { x, y, .. }) = spot {
        if MACOS {
            window.set_position(LogicalPosition::new(x, y))?;
        } else {
            window.set_position(PhysicalPosition::new(x, y))?;
        }
    }
    let tray = app.state::<Tray>();
    tray.panel.lock().unwrap().shown = true;
    app.emit_to(TRAY, SHOWN, if above { "above" } else { "below" })?;
    window.show()?;
    window.set_focus()?;
    // The panel reads the state as it opens; the icon follows without waiting its turn.
    if let Some(looker) = tray.looker.get() {
        let _ = looker.try_send(());
    }
    Ok(())
}

/// The panel's window's size in points, from the configuration.
fn panel_size(app: &AppHandle) -> (f64, f64) {
    let windows = &app.config().app.windows;
    windows
        .iter()
        .find(|w| w.label == TRAY)
        .map_or((CARD_WIDTH, 0.0), |w| (w.width, w.height))
}

fn displays(window: &WebviewWindow) -> tauri::Result<Vec<Display>> {
    let area = |at: PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>| Area {
        x: at.x.into(),
        y: at.y.into(),
        w: size.width.into(),
        h: size.height.into(),
    };
    Ok(window
        .available_monitors()?
        .iter()
        .map(|m| Display {
            whole: area(*m.position(), *m.size()),
            work: area(m.work_area().position, m.work_area().size),
            scale: m.scale_factor(),
        })
        .collect())
}

fn hide_panel(app: &AppHandle) {
    {
        let tray = app.state::<Tray>();
        let mut panel = tray.panel.lock().unwrap();
        if !panel.shown {
            return;
        }
        panel.shown = false;
        panel.hidden_at = Some(Instant::now());
    }
    if let Some(window) = app.get_webview_window(TRAY) {
        let _ = window.hide();
    }
    let _ = app.emit_to(TRAY, SHOWN, false);
}

/// Bring the app's window up, from hidden, from the Dock or from behind other windows.
pub fn open_window(app: &AppHandle) {
    hide_panel(app);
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

    fn hide_panel(&self) {
        hide_panel(self);
    }

    fn quit(&self) {
        // Only this process: a service is one of its own, and stays.
        self.exit(0);
    }
}

/// What the panel's buttons and keys do.
#[tauri::command]
pub fn tray_act(app: AppHandle, action: Action) {
    act(&app, action);
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } if hides(window.label(), || resident(app)) => {
            api.prevent_close();
            if window.label() == TRAY {
                hide_panel(app);
            } else {
                hide_window(window);
            }
        }
        // Another window, or another app, was turned to.
        WindowEvent::Focused(false) if window.label() == TRAY => hide_panel(app),
        _ => {}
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
            fn hide_panel(&self) {
                self.0.borrow_mut().push("hide the panel");
            }
            fn quit(&self) {
                self.0.borrow_mut().push("end the app");
            }
        }
        for (action, does) in [
            (Action::Open, "open the window"),
            (Action::Quit, "end the app"),
            (Action::Dismiss, "hide the panel"),
        ] {
            let app = Noted::default();
            act(&app, action);
            assert_eq!(app.0.into_inner(), [does], "{action:?}");
        }
    }

    #[test]
    fn a_press_closes_an_open_panel_and_opens_a_closed_one() {
        let ago = |ms| Some(Duration::from_millis(ms));
        assert!(opens(false, None));
        assert!(opens(false, ago(1000)));
        assert!(!opens(true, None));
        assert!(!opens(true, ago(1000)));
        // The same press took the focus from the open panel and so hid it.
        assert!(!opens(false, ago(100)));
    }

    #[test]
    fn a_press_is_done_at_once_or_when_the_button_comes_up() {
        let mut panel = Panel::default();
        assert_eq!(panel.button(true, true), Some(true));
        assert_eq!(panel.button(false, true), None);

        let mut panel = Panel::default();
        assert_eq!(panel.button(true, false), None);
        assert_eq!(panel.button(false, false), Some(true));
        // A double click ends with the button coming up once more.
        assert_eq!(panel.button(false, false), None);
    }

    #[test]
    fn a_long_press_that_closed_the_panel_does_not_open_it_again() {
        // The press takes the focus, the panel hides, and the button is held.
        let mut panel = Panel {
            hidden_at: Some(Instant::now()),
            ..Panel::default()
        };
        assert_eq!(panel.button(true, false), None);
        panel.hidden_at = Instant::now().checked_sub(Duration::from_secs(1));
        assert_eq!(panel.button(false, false), Some(false));
    }

    #[test]
    fn closing_hides_the_window_only_while_the_icon_can_bring_it_back() {
        assert!(hides(MAIN, || true));
        assert!(!hides(MAIN, || false));
        assert!(hides(TRAY, || false));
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

    const SIZE: (f64, f64) = (368.0, 330.0);

    fn area(x: f64, y: f64, w: f64, h: f64) -> Area {
        Area { x, y, w, h }
    }

    /// A display at `at`, in points, with a menu bar of 24 points, as macOS gives it.
    fn mac_display(at: Area, scale: f64) -> Display {
        Display {
            whole: at.over(1.0 / scale),
            work: area(at.x, at.y + 24.0, at.w, at.h - 24.0).over(1.0 / scale),
            scale,
        }
    }

    #[test]
    fn under_the_menu_bar_the_card_hangs_a_little_right_of_the_icon() {
        let display = mac_display(area(0.0, 0.0, 1512.0, 982.0), 2.0);
        let icon = area(1000.0, 0.0, 40.0, 24.0).over(0.5);
        let spot = place(icon, &[display], SIZE, true).unwrap();
        // The card's right edge is 23 right of the icon's middle (1020), and the window
        // is 28 wider on that side.
        assert_eq!((spot.x, spot.y), (1020.0 + 23.0 + 28.0 - 368.0, 24.0));
        assert!(!spot.above);
    }

    #[test]
    fn near_an_edge_the_card_stays_on_the_display() {
        let display = mac_display(area(0.0, 0.0, 1512.0, 982.0), 2.0);
        let at = |x: f64| {
            let icon = area(x, 0.0, 40.0, 24.0).over(0.5);
            place(icon, &[display], SIZE, true).unwrap().x + 28.0
        };
        assert_eq!(at(1470.0) + CARD_WIDTH, 1512.0 - 8.0);
        assert_eq!(at(0.0), 8.0);
    }

    #[test]
    fn each_display_is_read_at_its_own_scale() {
        // A display of scale 2 with one of scale 1 on its right. Read at the other's
        // scale, an icon of the first seems to be on the second.
        let first = mac_display(area(0.0, 0.0, 1512.0, 982.0), 2.0);
        let second = mac_display(area(1512.0, 0.0, 2560.0, 1440.0), 1.0);
        let on_first = area(1000.0, 0.0, 40.0, 24.0).over(0.5);
        let on_second = area(2000.0, 0.0, 40.0, 24.0);
        for displays in [[first, second], [second, first]] {
            let x = |icon| place(icon, &displays, SIZE, true).unwrap().x;
            assert_eq!(x(on_first), 1020.0 + 51.0 - 368.0);
            assert_eq!(x(on_second), 2020.0 + 51.0 - 368.0);
        }
    }

    #[test]
    fn a_display_left_of_the_first_has_places_below_zero() {
        let left = mac_display(area(-1920.0, 100.0, 1920.0, 1080.0), 1.0);
        let icon = area(-500.0, 100.0, 40.0, 24.0);
        let spot = place(icon, &[left], SIZE, true).unwrap();
        assert_eq!((spot.x, spot.y), (-480.0 + 51.0 - 368.0, 124.0));
    }

    #[test]
    fn over_a_taskbar_the_card_sits_above_the_icon_in_pixels() {
        let display = Display {
            whole: area(0.0, 0.0, 3840.0, 2160.0),
            work: area(0.0, 0.0, 3840.0, 2064.0),
            scale: 2.0,
        };
        let icon = area(3400.0, 2080.0, 48.0, 64.0);
        let spot = place(icon, &[display], SIZE, false).unwrap();
        assert!(spot.above);
        assert_eq!(spot.y, 2064.0 - 660.0);
        assert_eq!(spot.x, 3424.0 + 102.0 - 736.0);
        // With the taskbar at the top it hangs under it.
        let display = Display {
            work: area(0.0, 96.0, 3840.0, 2064.0),
            ..display
        };
        let spot = place(area(3400.0, 16.0, 48.0, 64.0), &[display], SIZE, false).unwrap();
        assert_eq!((spot.y, spot.above), (96.0, false));
    }

    #[test]
    fn an_icon_on_no_display_has_no_place() {
        let display = mac_display(area(0.0, 0.0, 1512.0, 982.0), 2.0);
        let icon = area(9000.0, 0.0, 40.0, 24.0).over(0.5);
        assert_eq!(place(icon, &[display], SIZE, true), None);
    }

    /// The card is drawn by the screens and placed here: both take it as wide, in a
    /// window that starts hidden and is only the card to the eye.
    #[test]
    fn the_panels_window_fits_the_card() {
        let css = include_str!("../../src/tray/tray.css");
        assert!(css.contains(&format!("width: {CARD_WIDTH}px;")));
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        let panel = windows.iter().find(|w| w["label"] == TRAY).unwrap();
        assert_eq!(
            (panel["width"].as_f64(), panel["height"].as_f64()),
            (Some(SIZE.0), Some(SIZE.1))
        );
        for (key, value) in [
            // Made by `build`, which leaves it out where a menu is used.
            ("create", false),
            ("visible", false),
            ("decorations", false),
            ("shadow", false),
            ("transparent", true),
            ("alwaysOnTop", true),
            ("skipTaskbar", true),
        ] {
            assert_eq!(panel[key], value, "{key}");
        }
        assert!(windows.iter().any(|w| w["label"] == MAIN));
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
        for (x, y) in [(9, 22), (17, 14), (17, 29)] {
            assert_eq!(pixel(&mark, x, y).0, 255, "{x},{y}");
        }
        // In its middle, in its gap and in the corners.
        for (x, y) in [(17, 22), (25, 22), (0, 0), (31, 0), (0, 43), (31, 43)] {
            assert_eq!(pixel(&mark, x, y).0, 0, "{x},{y}");
        }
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
