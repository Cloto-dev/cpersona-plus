//! The settings screen's general part: whether the app starts at login, and whether it
//! shows its icon in the menu bar or the tray.
//!
//! - Starting at login is an entry of the system's own (a launch agent on macOS, the
//!   user's `Run` key on Windows, an autostart file on Linux). The entry itself is the
//!   setting: there is none until the user turns it on, and one the user removes or turns off
//!   in the system's settings reads as off. It starts the app with [`AT_LOGIN`], and the app
//!   then stays without its window (`tray::begin`).
//! - The icon is kept in `settings.json` in the app's data folder, and is shown unless
//!   that says otherwise.
//!
//! On Windows an entry can go without the user: a newer version's installer, run by hand, has
//! the older one's uninstaller take it away. The app writes it again as it starts, for the copy
//! that `settings.json` says had it. That does not touch one the user turned off in Windows'
//! own settings, which leave the entry there and note beside it that it is off.
//!
//! The same file keeps the store the user chose in the setup, the language of the app
//! (`language`) and the looks for a newer version of it (`update`), which no switch here shows.
//! A later version of the app can have written it
//! and an older one be opened after that, so a change writes the setting it is of, and leaves
//! all the rest as it was written.
//!
//! One rule for every failure: a change that cannot be made whole is taken back, and the
//! answer to a change is what then holds, read again, so a switch never shows what is not
//! so. The screen says when that is not what was asked.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

use crate::language::Choice;
use crate::tray;

/// The argument the login entry starts the app with.
pub const AT_LOGIN: &str = "--at-login";

/// Whether an app given `args` was started by its login entry.
pub fn at_login(args: impl IntoIterator<Item = String>) -> bool {
    args.into_iter().any(|arg| arg == AT_LOGIN)
}

/// The settings as they hold now. None for one the screen cannot offer.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct General {
    /// None when the system did not say.
    pub login: Option<bool>,
    /// None when the icon cannot be shown: the desktop shows none, or it was not made.
    pub icon: Option<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Setting {
    Login,
    Icon,
}

/// What `settings.json` says of the settings this version knows.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(default)]
struct Kept {
    #[serde(deserialize_with = "or_on")]
    icon: bool,
    /// The copy of the app the login entry was last written for, None once the user turned that
    /// off here. An app that is moved, or whose file has another name with each version, leaves
    /// an entry that starts nothing.
    #[serde(deserialize_with = "known")]
    login: Option<PathBuf>,
    /// The path of the store the user chose in the setup, None until they had a choice.
    #[serde(deserialize_with = "known")]
    store: Option<String>,
    /// The path of [`Chosen::new`].
    #[serde(deserialize_with = "known")]
    new_store: Option<String>,
    #[serde(deserialize_with = "known")]
    language: Choice,
    /// What [`Checks`] has.
    #[serde(deserialize_with = "or_on")]
    update_auto: bool,
    #[serde(deserialize_with = "known")]
    update_checked: Option<u64>,
    /// Of any kind: whether a document can be read is for its reader to say.
    #[serde(deserialize_with = "known")]
    update_found: Option<Value>,
    #[serde(deserialize_with = "known")]
    update_failing: Option<u64>,
}

/// A value this version does not know, as a later one can have kept, is that setting's default,
/// and the others still count.
fn known<'de, D: Deserializer<'de>, T: DeserializeOwned + Default>(from: D) -> Result<T, D::Error> {
    Ok(if_known(from)?.unwrap_or_default())
}

/// The same for what is on unless it was turned off.
fn or_on<'de, D: Deserializer<'de>>(from: D) -> Result<bool, D::Error> {
    Ok(if_known(from)?.unwrap_or(true))
}

fn if_known<'de, D: Deserializer<'de>, T: DeserializeOwned>(
    from: D,
) -> Result<Option<T>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).ok())
}

/// All that `file` says: nothing where there is none, or where it is no JSON object. One that is
/// there and cannot be read may be whole, and is not to be written over.
fn said(file: &Path) -> io::Result<Map<String, Value>> {
    match fs::read(file) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(e),
    }
}

/// What `file` says of one setting, as it is written there.
fn written(file: &Path, name: &str) -> Result<Value, String> {
    let mut said = said(file).map_err(|e| e.to_string())?;
    Ok(said.remove(name).unwrap_or_default())
}

/// Have `file` say this of `settings`, by their names in [`Kept`]. One change is made after the
/// other: each writes the whole file, and would undo one that was made since it read it. It goes
/// through a temporary file, so the settings are the old ones or the new ones.
fn change<const N: usize>(file: &Path, settings: [(&str, Value); N]) -> io::Result<()> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    let mut all = said(file)?;
    all.extend(settings.map(|(name, value)| (name.to_owned(), value)));
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder)?;
    }
    let temp = file.with_extension("json.tmp");
    fs::write(&temp, serde_json::to_vec(&all)?)?;
    fs::rename(&temp, file)
}

/// The store the user chose in the setup.
#[derive(Clone, Debug, PartialEq)]
pub struct Chosen {
    pub path: String,
    /// The new store of that choice, by which it is still told from the one that was there
    /// before once its file is there too. It is `path` when it was chosen, and else one that
    /// was chosen before and that something came of.
    pub new: Option<String>,
}

impl Default for Kept {
    fn default() -> Self {
        Kept {
            icon: true,
            login: None,
            store: None,
            new_store: None,
            language: Choice::System,
            update_auto: true,
            update_checked: None,
            update_found: None,
            update_failing: None,
        }
    }
}

impl Kept {
    fn read(file: &Path) -> Kept {
        let said = said(file).unwrap_or_default();
        serde_json::from_value(Value::Object(said)).unwrap_or_default()
    }
}

/// What the settings change outside `settings.json`, so that a test can stand in for it.
trait System {
    fn login(&self) -> Result<bool, String>;
    fn set_login(&self, on: bool) -> Result<(), String>;
    /// Whether an entry that is not there now can have gone without the user, and is to be
    /// written again: on Windows alone, unless it was turned off in the system's settings.
    fn login_can_be_lost(&self) -> bool;
    /// This copy of the app, as the login entry would start it.
    fn this_copy(&self) -> Option<PathBuf>;
    /// Whether the desktop shows icons at all.
    fn shows_icons(&self) -> bool;
    fn has_icon(&self) -> bool;
    fn show_icon(&self, on: bool) -> Result<(), String>;
}

fn read(system: &impl System, file: &Path) -> General {
    let up = system.has_icon();
    let offered = system.shows_icons() && up == Kept::read(file).icon;
    General {
        login: system.login().ok(),
        icon: offered.then_some(up),
    }
}

fn set(system: &impl System, file: &Path, setting: Setting, on: bool) -> Result<(), String> {
    match setting {
        Setting::Login => write_login(system, file, on),
        Setting::Icon => {
            let before = written(file, "icon")?;
            change(file, [("icon", on.into())]).map_err(|e| e.to_string())?;
            system.show_icon(on).inspect_err(|_| {
                let _ = change(file, [("icon", before)]);
            })
        }
    }
}

/// Write the login entry for this copy of the app, or take it away. The file is changed first:
/// an entry the user turned off and the file still told of would be taken for a lost one.
fn write_login(system: &impl System, file: &Path, on: bool) -> Result<(), String> {
    let before = written(file, "login")?;
    let copy = system.this_copy().filter(|_| on);
    let copy = serde_json::to_value(copy).map_err(|e| e.to_string())?;
    change(file, [("login", copy)]).map_err(|e| e.to_string())?;
    system.set_login(on).inspect_err(|_| {
        if on {
            // Half an entry reads as one, and starts nothing.
            let _ = system.set_login(false);
        }
        let _ = change(file, [("login", before)]);
    })
}

/// Whether `this` copy of the app takes the place of the one that is `kept`, as what another
/// program is to start. One that is still there stays: this one can be on a disk image that is
/// soon ejected. An update in place leaves the same copy, by its path.
pub fn takes_over(this: Option<&Path>, kept: Option<&Path>) -> bool {
    this != kept && !kept.is_some_and(|kept| kept.is_absolute() && kept.is_file())
}

/// As the app starts: put the icon up if it is wanted, and have the login entry, if there
/// is one, start this copy when the one it was written for is gone ([`takes_over`]). One of
/// this copy that was lost is written again. Where a later version noted in a form of its own
/// which copy that is, the entry is left to it: this one can be on a disk image.
fn begin(system: &impl System, file: &Path) {
    let kept = Kept::read(file);
    if kept.icon
        && let Err(e) = system.show_icon(true)
    {
        // Without its icon the app still works, and ends when its window closes.
        eprintln!("no icon in the menu bar or the tray: {e}");
    }
    let this = system.this_copy();
    let is_told = kept.login.is_some() || written(file, "login") == Ok(Value::Null);
    let is_due = match system.login() {
        Ok(true) => is_told && takes_over(this.as_deref(), kept.login.as_deref()),
        Ok(false) => kept.login.is_some() && this == kept.login && system.login_can_be_lost(),
        Err(_) => false,
    };
    if is_due && let Err(e) = write_login(system, file, true) {
        eprintln!("the app will not start at login: {e}");
    }
}

/// Where Windows notes, under the name of an entry of the `Run` key, whether that is on. The
/// Task Manager and the settings turn an entry off here alone, and the note outlives it.
#[cfg(windows)]
const NOTES: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

/// Whether no note in `keys` says that the entry `name` is off. One that cannot be read could.
#[cfg(windows)]
fn no_note_says_off(keys: &[(winreg::HKEY, &str)], name: &str) -> bool {
    use winreg::RegKey;
    keys.iter().all(|(root, key)| {
        let key = RegKey::predef(*root).open_subkey(key);
        match key.and_then(|key| key.get_raw_value(name)) {
            Ok(note) => is_on(&note.bytes),
            Err(e) => e.kind() == io::ErrorKind::NotFound,
        }
    })
}

/// Whether Windows' `note` of an entry says for sure that it is on: its first byte is even, and
/// the others, which have the time it was turned off at, are zero. Microsoft does not document
/// this, so whatever else is there counts as off.
#[cfg(any(windows, test))]
fn is_on(note: &[u8]) -> bool {
    note.len() == 12 && note[0].is_multiple_of(2) && note[1..].iter().all(|byte| *byte == 0)
}

/// This copy of the app, as another program would start it.
pub fn this_copy(app: &AppHandle) -> Option<PathBuf> {
    // As the login plugin finds it: a Linux AppImage runs from a folder that is gone when
    // it ends, and is started by its own file.
    #[cfg(target_os = "linux")]
    if let Some(image) = app.env().appimage {
        return Some(image.into());
    }
    let _ = app;
    std::env::current_exe().ok()
}

impl System for AppHandle {
    fn login(&self) -> Result<bool, String> {
        self.autolaunch().is_enabled().map_err(|e| e.to_string())
    }

    fn set_login(&self, on: bool) -> Result<(), String> {
        let entry = self.autolaunch();
        if on { entry.enable() } else { entry.disable() }.map_err(|e| e.to_string())
    }

    #[cfg(windows)]
    fn login_can_be_lost(&self) -> bool {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        // The login plugin writes the entry under this name, for the computer where it may.
        let name = &self.package_info().name;
        no_note_says_off(
            &[(HKEY_CURRENT_USER, NOTES), (HKEY_LOCAL_MACHINE, NOTES)],
            name,
        )
    }

    #[cfg(not(windows))]
    fn login_can_be_lost(&self) -> bool {
        false
    }

    fn this_copy(&self) -> Option<PathBuf> {
        this_copy(self)
    }

    fn shows_icons(&self) -> bool {
        tray::icons_are_shown()
    }

    fn has_icon(&self) -> bool {
        tray::has_icon(self)
    }

    fn show_icon(&self, on: bool) -> Result<(), String> {
        tray::show_icon(self, on).map_err(|e| e.to_string())
    }
}

pub fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "the app's data folder could not be found".to_string())?;
    Ok(folder.join("settings.json"))
}

/// The store the user chose in the setup; None when there was no choice to make, or when it
/// does not count now ([`chosen`]).
pub fn chosen_store(app: &AppHandle) -> Option<Chosen> {
    chosen(&settings_file(app).ok()?)
}

/// A store that was there when it was chosen counts only while its file is there. Without it
/// the user has moved or deleted it, or its drive is not connected, and an entry that named
/// it would have CPersona make an empty one at that path. A new store counts before its file
/// is there: it is made when it is first used.
pub(crate) fn chosen(file: &Path) -> Option<Chosen> {
    let kept = Kept::read(file);
    let whole = |path: &String| Path::new(path).is_absolute();
    let (path, new) = (kept.store.filter(whole)?, kept.new_store.filter(whole));
    let counts = new.as_ref() == Some(&path) || Path::new(&path).is_file();
    counts.then_some(Chosen { path, new })
}

/// Keep the store the user chose.
pub fn choose_store(app: &AppHandle, choice: Chosen) -> Result<(), String> {
    choose(&settings_file(app)?, choice).map_err(|e| e.to_string())
}

pub(crate) fn choose(file: &Path, choice: Chosen) -> io::Result<()> {
    let settings = [
        ("store", choice.path.into()),
        ("new_store", choice.new.into()),
    ];
    change(file, settings)
}

/// The language the user chose, by the settings in `file`.
pub fn language(file: &Path) -> Choice {
    Kept::read(file).language
}

pub fn keep_language(file: &Path, language: Choice) -> io::Result<()> {
    change(file, [("language", serde_json::to_value(language)?)])
}

/// What is kept of the looks for a newer version of the app. The times are in seconds.
#[derive(Clone, Debug, PartialEq)]
pub struct Checks {
    /// Whether the app looks by itself.
    pub auto: bool,
    /// When a look last succeeded.
    pub succeeded: Option<u64>,
    /// The document that look found, None where that named no newer version.
    pub found: Option<Value>,
    /// When the first failed of those that it made by itself since, if any did.
    pub failing: Option<u64>,
}

pub fn checks(file: &Path) -> Checks {
    let kept = Kept::read(file);
    Checks {
        auto: kept.update_auto,
        succeeded: kept.update_checked,
        found: kept.update_found,
        failing: kept.update_failing,
    }
}

/// Have the app look by itself or not. Failures from before say nothing of the looks to come.
pub fn turn_checks(file: &Path, on: bool) -> io::Result<()> {
    let settings = [("update_auto", on.into()), ("update_failing", Value::Null)];
    change(file, settings)
}

/// A look succeeded `at` that time, and `found` the document of a newer version or none.
pub fn check_succeeded(file: &Path, at: u64, found: Option<&Value>) -> io::Result<()> {
    let settings = [
        ("update_checked", at.into()),
        ("update_found", found.cloned().unwrap_or_default()),
        ("update_failing", Value::Null),
    ];
    change(file, settings)
}

/// Nothing is known of the last look that succeeded, so that the next is due.
pub fn forget_check(file: &Path) -> io::Result<()> {
    let settings = [
        ("update_checked", Value::Null),
        ("update_found", Value::Null),
    ];
    change(file, settings)
}

/// The looks the app makes by itself have failed `since` that time.
pub fn checks_fail(file: &Path, since: u64) -> io::Result<()> {
    change(file, [("update_failing", since.into())])
}

pub fn start(app: &AppHandle) {
    match settings_file(app) {
        Ok(file) => begin(app, &file),
        Err(e) => eprintln!("the settings could not be read: {e}"),
    }
}

/// The general settings as they hold now.
#[tauri::command]
pub async fn general(app: AppHandle) -> Result<General, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(read(&app, &settings_file(&app)?)))
        .await
        .map_err(|e| e.to_string())?
}

/// Turn a setting on or off, and answer what holds then.
#[tauri::command]
pub async fn general_set(app: AppHandle, setting: Setting, on: bool) -> Result<General, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = settings_file(&app)?;
        if let Err(e) = set(&app, &file, setting, on) {
            eprintln!("a setting could not be changed: {e}");
        }
        Ok(read(&app, &file))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use serde_json::json;

    use super::*;

    /// A computer that has a login entry or none and shows icons or none, and can be told
    /// to fail. The entry holds the copy of the app it starts.
    struct Fake {
        folder: PathBuf,
        copy: RefCell<PathBuf>,
        entry: RefCell<Option<PathBuf>>,
        /// What Windows notes of the entry; none is Windows without it.
        note: RefCell<Option<Vec<u8>>>,
        windows: bool,
        written: Cell<u32>,
        icon: Cell<bool>,
        shows_icons: bool,
        entry_fails: Cell<bool>,
        entry_stays: Cell<bool>,
        icon_fails: Cell<bool>,
        unanswered: Cell<bool>,
    }

    impl Fake {
        fn new(name: &str) -> Fake {
            let folder =
                std::env::temp_dir().join(format!("cpp-general-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&folder);
            Fake {
                folder,
                copy: RefCell::new("/apps/one".into()),
                entry: RefCell::default(),
                note: RefCell::default(),
                windows: false,
                written: Cell::new(0),
                icon: Cell::new(false),
                shows_icons: true,
                entry_fails: Cell::new(false),
                entry_stays: Cell::new(false),
                icon_fails: Cell::new(false),
                unanswered: Cell::new(false),
            }
        }

        fn file(&self) -> PathBuf {
            self.folder.join("data").join("settings.json")
        }

        /// The app is started, again if it ran: its icon went with it.
        fn begin(&self) -> (Option<bool>, Option<bool>) {
            self.icon.set(false);
            begin(self, &self.file());
            self.read()
        }

        fn read(&self) -> (Option<bool>, Option<bool>) {
            let General { login, icon } = read(self, &self.file());
            (login, icon)
        }

        fn set(&self, setting: Setting, on: bool) -> (Option<bool>, Option<bool>) {
            let _ = set(self, &self.file(), setting, on);
            self.read()
        }

        /// Has the file be `settings`, as another copy of the app can have left it.
        fn holds(&self, settings: &Value) {
            fs::create_dir_all(self.file().parent().unwrap()).unwrap();
            fs::write(self.file(), settings.to_string()).unwrap();
        }

        fn held(&self) -> Value {
            serde_json::from_slice(&fs::read(self.file()).unwrap()).unwrap()
        }

        fn is_noted_as_on(&self) -> bool {
            self.note.borrow().as_deref().is_none_or(is_on)
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.folder);
        }
    }

    impl System for Fake {
        fn login(&self) -> Result<bool, String> {
            if self.unanswered.get() {
                return Err("no answer".into());
            }
            Ok(self.entry.borrow().is_some() && self.is_noted_as_on())
        }
        fn set_login(&self, on: bool) -> Result<(), String> {
            if on {
                self.written.set(self.written.get() + 1);
                *self.entry.borrow_mut() = Some(self.copy.borrow().clone());
                if self.entry_fails.get() {
                    return Err("the disk is full".into());
                }
                *self.note.borrow_mut() = None;
            } else if self.entry_stays.get() {
                return Err("it is locked".into());
            } else {
                *self.entry.borrow_mut() = None;
            }
            Ok(())
        }
        fn login_can_be_lost(&self) -> bool {
            self.windows && self.is_noted_as_on()
        }
        fn this_copy(&self) -> Option<PathBuf> {
            Some(self.copy.borrow().clone())
        }
        fn shows_icons(&self) -> bool {
            self.shows_icons
        }
        fn has_icon(&self) -> bool {
            self.icon.get()
        }
        fn show_icon(&self, on: bool) -> Result<(), String> {
            if on && self.icon_fails.get() {
                return Err("no tray".into());
            }
            self.icon.set(on);
            Ok(())
        }
    }

    const ON: Option<bool> = Some(true);
    const OFF: Option<bool> = Some(false);

    #[test]
    fn at_first_the_icon_shows_and_nothing_starts_at_login() {
        let app = Fake::new("first");
        assert_eq!(app.begin(), (OFF, ON));
        assert_eq!(app.written.get(), 0);
        assert!(!app.file().exists());
    }

    #[test]
    fn each_switch_changes_its_own_setting_and_stays_after_a_restart() {
        let app = Fake::new("switch");
        app.begin();
        assert_eq!(app.set(Setting::Login, true), (ON, ON));
        assert_eq!(app.set(Setting::Icon, false), (ON, OFF));
        assert_eq!(app.begin(), (ON, OFF));
        assert_eq!(app.set(Setting::Login, false), (OFF, OFF));
        assert_eq!(app.set(Setting::Icon, true), (OFF, ON));
        assert_eq!(app.begin(), (OFF, ON));
    }

    #[test]
    fn an_entry_removed_in_the_systems_settings_is_off_and_not_written_again() {
        let app = Fake::new("removed");
        app.begin();
        app.set(Setting::Login, true);
        *app.entry.borrow_mut() = None;
        *app.copy.borrow_mut() = "/apps/two".into();
        assert_eq!(app.begin(), (OFF, ON));
        assert_eq!(app.written.get(), 1);
    }

    #[test]
    fn the_entry_follows_the_app_when_it_moves_and_is_else_left_alone() {
        let app = Fake::new("moved");
        app.begin();
        app.set(Setting::Login, true);
        app.set(Setting::Icon, false);
        app.set(Setting::Icon, true);
        app.begin();
        assert_eq!(app.written.get(), 1);
        *app.copy.borrow_mut() = "/apps/two".into();
        for _ in 0..2 {
            assert_eq!(app.begin(), (ON, ON));
            assert_eq!(app.written.get(), 2);
        }
        assert_eq!(app.entry.borrow().as_deref(), Some(Path::new("/apps/two")));
    }

    #[test]
    fn another_copy_takes_the_entry_only_when_the_entrys_own_is_gone() {
        let app = Fake::new("copies");
        fs::create_dir_all(&app.folder).unwrap();
        let [first, second] = ["first", "second"].map(|name| app.folder.join(name));
        for copy in [&first, &second] {
            fs::write(copy, b"").unwrap();
        }
        let starts = || app.entry.borrow().clone();
        *app.copy.borrow_mut() = first.clone();
        app.begin();
        app.set(Setting::Login, true);

        *app.copy.borrow_mut() = second.clone();
        assert_eq!(app.begin(), (ON, ON));
        assert_eq!((starts(), app.written.get()), (Some(first.clone()), 1));

        fs::remove_file(&first).unwrap();
        assert_eq!(app.begin(), (ON, ON));
        assert_eq!((starts(), app.written.get()), (Some(second), 2));

        // Turned on by the user, it is for the copy that did it.
        fs::write(&first, b"").unwrap();
        *app.copy.borrow_mut() = first.clone();
        app.set(Setting::Login, false);
        app.set(Setting::Login, true);
        assert_eq!(starts(), Some(first));
    }

    #[test]
    fn the_copy_that_is_kept_gives_way_only_when_it_is_no_program_any_more() {
        let app = Fake::new("place");
        fs::create_dir_all(&app.folder).unwrap();
        let there = app.folder.join("there");
        fs::write(&there, b"").unwrap();
        let gone = app.folder.join("gone");
        let this = Some(Path::new("/apps/this"));
        assert!(!takes_over(this, Some(&there)));
        // This very copy, as after an update in place, be its file there just now or not.
        assert!(!takes_over(this, this));
        assert!(!takes_over(Some(&there), Some(&there)));
        // A folder, or a path from wherever a program runs, starts nothing.
        for kept in [
            Some(&*gone),
            Some(&*app.folder),
            Some("Cargo.toml".as_ref()),
            None,
        ] {
            assert!(takes_over(this, kept), "{kept:?}");
        }
        assert!(Path::new("Cargo.toml").is_file());
    }

    /// As Windows' Task Manager notes that an entry is off, and as it notes that it is on again.
    const NOTED_OFF: [u8; 12] = [3, 0, 0, 0, 0x67, 0x70, 0xab, 0x0e, 0x61, 0x26, 0xdd, 1];
    const NOTED_ON: [u8; 12] = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    #[test]
    fn only_a_note_that_is_known_to_say_so_has_an_entry_on() {
        assert!(is_on(&NOTED_ON));
        assert!(is_on(&[6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(!is_on(&NOTED_OFF));
        // Off without a time, a time alone, and none of the form.
        for note in [
            &[3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0][..],
            &[7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            &[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
            &[2, 0, 0, 0],
            &[],
        ] {
            assert!(!is_on(note), "{note:?}");
        }
    }

    /// A newer version's installer has the uninstaller of the older one take the entry away.
    #[test]
    fn an_entry_windows_uninstaller_took_is_written_again_for_the_copy_that_had_it() {
        for note in [None, Some(NOTED_ON.to_vec())] {
            let mut app = Fake::new("lost");
            app.windows = true;
            app.begin();
            assert_eq!(app.written.get(), 0, "it never had one");
            app.set(Setting::Login, true);
            *app.note.borrow_mut() = note;
            *app.entry.borrow_mut() = None;
            // Not for another copy, which the user did not turn it on in.
            *app.copy.borrow_mut() = "/apps/two".into();
            assert_eq!(app.begin(), (OFF, ON));
            *app.copy.borrow_mut() = "/apps/one".into();
            for _ in 0..2 {
                assert_eq!(app.begin(), (ON, ON));
                assert_eq!(app.written.get(), 2);
            }
            assert_eq!(app.entry.borrow().as_deref(), Some(Path::new("/apps/one")));
        }
    }

    #[test]
    fn an_entry_the_user_turned_off_does_not_come_back() {
        // In Windows' own settings: the entry is there still, until the uninstaller runs.
        let mut app = Fake::new("off-there");
        app.windows = true;
        app.set(Setting::Login, true);
        *app.note.borrow_mut() = Some(NOTED_OFF.to_vec());
        assert_eq!(app.begin(), (OFF, ON));
        *app.entry.borrow_mut() = None;
        assert_eq!(app.begin(), (OFF, ON));
        assert_eq!(app.written.get(), 1);
        // Here.
        assert_eq!(app.set(Setting::Login, true), (ON, ON));
        assert_eq!(app.set(Setting::Login, false), (OFF, ON));
        assert_eq!(app.begin(), (OFF, ON));
        assert_eq!(app.written.get(), 2);
        // Where the system does not say whether there is one.
        app.set(Setting::Login, true);
        *app.entry.borrow_mut() = None;
        app.unanswered.set(true);
        app.begin();
        assert_eq!(app.written.get(), 3);
    }

    #[test]
    fn an_entry_that_could_not_be_changed_is_told_of_as_before() {
        let mut app = Fake::new("half");
        app.windows = true;
        app.begin();
        // It did not come about, and is not taken for one that was lost.
        app.entry_fails.set(true);
        assert_eq!(app.set(Setting::Login, true), (OFF, ON));
        app.entry_fails.set(false);
        assert_eq!(app.begin(), (OFF, ON));
        // It stayed, and is still one that can be lost.
        app.set(Setting::Login, true);
        app.entry_stays.set(true);
        assert_eq!(app.set(Setting::Login, false), (ON, ON));
        *app.entry.borrow_mut() = None;
        assert_eq!(app.begin(), (ON, ON));
    }

    #[test]
    fn a_change_that_fails_is_taken_back() {
        let app = Fake::new("fails");
        app.begin();
        // The entry was begun and not finished.
        app.entry_fails.set(true);
        assert_eq!(app.set(Setting::Login, true), (OFF, ON));
        assert_eq!(app.entry.borrow().clone(), None);

        app.set(Setting::Icon, false);
        app.icon_fails.set(true);
        assert_eq!(app.set(Setting::Icon, true), (OFF, OFF));
        app.icon_fails.set(false);
        assert_eq!(app.begin(), (OFF, OFF));
    }

    #[test]
    fn a_setting_that_cannot_be_kept_is_not_changed() {
        let app = Fake::new("unkept");
        app.begin();
        // A file where the settings' folder would be.
        fs::create_dir_all(&app.folder).unwrap();
        fs::write(app.folder.join("data"), b"").unwrap();
        assert_eq!(app.set(Setting::Icon, false), (OFF, ON));
        assert_eq!(app.set(Setting::Login, true), (OFF, ON));
        assert_eq!(app.written.get(), 0);
        // Nor is an entry taken away that the file goes on telling of.
        *app.entry.borrow_mut() = Some("/apps/one".into());
        assert_eq!(app.set(Setting::Login, false), (ON, ON));
    }

    #[test]
    fn what_is_not_known_or_cannot_be_shown_is_not_offered() {
        let app = Fake::new("unknown");
        app.unanswered.set(true);
        assert_eq!(app.begin(), (None, ON));

        // The icon could not be made as the app started.
        let app = Fake::new("unmade");
        app.icon_fails.set(true);
        assert_eq!(app.begin(), (OFF, None));

        // A desktop that shows no icons, whichever way the setting is.
        let mut app = Fake::new("noicons");
        app.shows_icons = false;
        assert_eq!(app.begin(), (OFF, None));
        assert_eq!(app.set(Setting::Icon, false), (OFF, None));
    }

    #[test]
    fn settings_that_cannot_be_read_show_the_icon() {
        let app = Fake::new("unread");
        app.set(Setting::Icon, false);
        assert_eq!(app.begin(), (OFF, OFF));
        for bytes in [
            &b"{\"icon\": fal"[..],
            b"",
            b"[]",
            b"{\"icon\": \"no\"}",
            b"{}",
        ] {
            fs::write(app.file(), bytes).unwrap();
            assert_eq!(app.begin(), (OFF, ON), "{bytes:?}");
        }
    }

    /// A path from the top, as each system has them.
    fn top(path: &str) -> String {
        format!("{}{path}", if cfg!(windows) { "C:" } else { "" })
    }

    #[test]
    fn the_chosen_store_is_kept_beside_the_other_settings() {
        let app = Fake::new("store");
        app.begin();
        assert_eq!(chosen(&app.file()), None);
        app.set(Setting::Icon, false);
        let choice = |path: &str, new: Option<&str>| Chosen {
            path: path.into(),
            new: new.map(str::to_owned),
        };
        let there = app.folder.join("two.db");
        fs::write(&there, b"").unwrap();
        let new = &*top("/s/one.db");
        for path in [new, there.to_str().unwrap()] {
            choose(&app.file(), choice(path, Some(new))).unwrap();
            app.set(Setting::Login, true);
            assert_eq!(app.begin(), (ON, OFF));
            assert_eq!(chosen(&app.file()), Some(choice(path, Some(new))));
        }
        // The one that was there is gone, and there again.
        let two = chosen(&app.file());
        fs::remove_file(&there).unwrap();
        assert_eq!(chosen(&app.file()), None);
        fs::write(&there, b"").unwrap();
        assert_eq!(chosen(&app.file()), two);
        // Which store another path is depends on the folder the app runs in.
        choose(&app.file(), choice("two.db", Some(new))).unwrap();
        assert_eq!(chosen(&app.file()), None);
    }

    /// What the file holds, without the language.
    fn all_but_the_language(app: &Fake) -> Value {
        let mut kept = app.held();
        kept.as_object_mut().unwrap().remove("language");
        kept
    }

    #[test]
    fn the_language_is_kept_beside_the_other_settings() {
        let app = Fake::new("language");
        app.begin();
        assert_eq!(language(&app.file()), Choice::System);
        app.set(Setting::Icon, false);
        app.set(Setting::Login, true);
        let one = top("/s/one.db");
        let store = Chosen {
            path: one.clone(),
            new: Some(one.clone()),
        };
        choose(&app.file(), store).unwrap();
        let others = all_but_the_language(&app);
        assert_eq!(
            others,
            json!({
                "icon": false,
                "login": "/apps/one",
                "store": one,
                "new_store": one,
            })
        );
        for choice in [Choice::En, Choice::Ja, Choice::System, Choice::En] {
            keep_language(&app.file(), choice).unwrap();
            assert_eq!(language(&app.file()), choice);
            assert_eq!(all_but_the_language(&app), others);
        }
        // Nor is it lost when another one is changed, or as the app starts.
        app.set(Setting::Icon, true);
        app.set(Setting::Login, true);
        let chosen = chosen(&app.file()).unwrap();
        choose(&app.file(), chosen).unwrap();
        app.begin();
        assert_eq!(language(&app.file()), Choice::En);
    }

    #[test]
    fn a_language_that_is_not_known_is_the_systems_and_loses_no_other_setting() {
        let app = Fake::new("tongue");
        fs::create_dir_all(app.file().parent().unwrap()).unwrap();
        let others = |language: &str| {
            format!(
                "{{\"icon\": false, \"login\": \"/apps/one\", \"store\": \"/s/one.db\", \
                 \"new_store\": \"/s/one.db\"{language}}}"
            )
        };
        fs::write(app.file(), others("")).unwrap();
        let as_kept = Kept::read(&app.file());
        assert_eq!(as_kept.language, Choice::System);
        assert!(!as_kept.icon);
        for value in ["\"fr\"", "\"JA\"", "null", "3", "{\"ui\": \"ja\"}", "[]"] {
            fs::write(app.file(), others(&format!(", \"language\": {value}"))).unwrap();
            assert_eq!(Kept::read(&app.file()), as_kept, "{value}");
            keep_language(&app.file(), Choice::Ja).unwrap();
            let kept = Kept {
                language: Choice::Ja,
                ..as_kept.clone()
            };
            assert_eq!(Kept::read(&app.file()), kept, "{value}");
        }
    }

    /// All that this version knows, each other than its default.
    fn all() -> Value {
        json!({
            "icon": false,
            "login": "/apps/one",
            "store": "/s/one.db",
            "new_store": "/s/two.db",
            "language": "ja",
            "update_auto": false,
            "update_checked": 1798000000,
            "update_found": {"version": "1.2.0", "url": "https://one"},
            "update_failing": 1798000100,
        })
    }

    #[test]
    fn a_setting_of_an_unknown_kind_is_its_own_default_and_no_other_ones() {
        let app = Fake::new("kinds");
        let kept = Kept {
            icon: false,
            login: Some("/apps/one".into()),
            store: Some("/s/one.db".into()),
            new_store: Some("/s/two.db".into()),
            language: Choice::Ja,
            update_auto: false,
            update_checked: Some(1_798_000_000),
            update_found: Some(json!({"version": "1.2.0", "url": "https://one"})),
            update_failing: Some(1_798_000_100),
        };
        app.holds(&all());
        assert_eq!(Kept::read(&app.file()), kept);
        let but = |change: fn(&mut Kept)| {
            let mut kept = kept.clone();
            change(&mut kept);
            kept
        };
        for (name, expected) in [
            ("icon", but(|kept| kept.icon = true)),
            ("login", but(|kept| kept.login = None)),
            ("store", but(|kept| kept.store = None)),
            ("new_store", but(|kept| kept.new_store = None)),
            ("language", but(|kept| kept.language = Choice::System)),
            ("update_auto", but(|kept| kept.update_auto = true)),
            ("update_checked", but(|kept| kept.update_checked = None)),
            ("update_failing", but(|kept| kept.update_failing = None)),
        ] {
            for value in [json!(-3), json!(null), json!([]), json!({"on": false})] {
                let mut settings = all();
                settings[name] = value;
                app.holds(&settings);
                assert_eq!(Kept::read(&app.file()), expected, "{settings}");
            }
        }
    }

    /// It does not know which copy that is, nor so whether it is still there.
    #[test]
    fn an_entry_a_later_version_noted_in_its_own_form_is_left_to_it() {
        for login in [
            json!({"copy": "/apps/new", "hidden": true}),
            json!(["/apps/new"]),
        ] {
            let app = Fake::new("their-form");
            let settings = json!({"login": login, "x": 1});
            app.holds(&settings);
            *app.entry.borrow_mut() = Some("/apps/new".into());
            assert_eq!(app.begin(), (ON, ON));
            assert_eq!(app.held(), settings);
            assert_eq!(app.entry.borrow().as_deref(), Some(Path::new("/apps/new")));
            // The user can still turn it off here, and on for this copy.
            assert_eq!(app.set(Setting::Login, false), (OFF, ON));
            assert_eq!(app.set(Setting::Login, true), (ON, ON));
            assert_eq!(app.held(), json!({"login": "/apps/one", "x": 1}));
        }
        // One of which nothing is noted has a copy that is not known to be there.
        for settings in [json!({}), json!({"login": null})] {
            let app = Fake::new("no-form");
            app.holds(&settings);
            *app.entry.borrow_mut() = Some("/apps/old".into());
            app.begin();
            assert_eq!(app.entry.borrow().as_deref(), Some(Path::new("/apps/one")));
        }
    }

    /// As one that was copied back from a backup can be another user's.
    #[cfg(unix)]
    #[test]
    fn settings_that_are_there_and_cannot_be_read_are_not_written_over() {
        use std::os::unix::fs::PermissionsExt;
        let app = Fake::new("closed");
        app.holds(&all());
        *app.entry.borrow_mut() = Some("/apps/one".into());
        *app.copy.borrow_mut() = "/apps/two".into();
        let may = |mode| {
            fs::set_permissions(app.file(), fs::Permissions::from_mode(mode)).unwrap();
        };
        may(0o000);
        assert!(fs::read(app.file()).is_err(), "it can be read all the same");
        assert_eq!(app.begin(), (ON, ON));
        assert_eq!(app.set(Setting::Icon, false), (ON, ON));
        assert_eq!(app.set(Setting::Login, false), (ON, ON));
        assert!(keep_language(&app.file(), Choice::En).is_err());
        let choice = Chosen {
            path: "/s/three.db".into(),
            new: None,
        };
        assert!(choose(&app.file(), choice).is_err());
        assert_eq!(app.entry.borrow().as_deref(), Some(Path::new("/apps/one")));
        may(0o600);
        assert_eq!(app.held(), all());
    }

    /// An older copy of the app that is opened once, as from a disk image, takes nothing from
    /// the newer one.
    #[test]
    fn a_change_leaves_all_else_as_a_later_version_wrote_it() {
        let app = Fake::new("later");
        let later = json!({
            "icon": "when it runs",
            "login": {"copy": "/apps/one", "hidden": true},
            "store": ["/s/one.db", "/s/two.db"],
            "new_store": 7,
            "language": "fr",
            "update_auto": "weekly",
            "update_checked": {"at": 1798000000.25},
            "update_found": {"version": "1.2.0"},
            "update_failing": [],
            "updates": {"check": true, "last": 1798000000.25, "skipped": ["1.2.0", null]},
        });
        let choice = Chosen {
            path: "/s/three.db".into(),
            new: None,
        };
        type Act<'a> = &'a dyn Fn();
        let acts: [(Act, Value); 11] = [
            (&|| _ = app.begin(), json!({})),
            (
                &|| _ = app.set(Setting::Icon, false),
                json!({"icon": false}),
            ),
            (
                &|| _ = app.set(Setting::Login, true),
                json!({"login": "/apps/one"}),
            ),
            (
                &|| _ = app.set(Setting::Login, false),
                json!({"login": null}),
            ),
            (
                &|| choose(&app.file(), choice.clone()).unwrap(),
                json!({"store": "/s/three.db", "new_store": null}),
            ),
            (
                &|| keep_language(&app.file(), Choice::System).unwrap(),
                json!({"language": "system"}),
            ),
            (
                &|| turn_checks(&app.file(), false).unwrap(),
                json!({"update_auto": false, "update_failing": null}),
            ),
            (
                &|| check_succeeded(&app.file(), 9, None).unwrap(),
                json!({"update_checked": 9, "update_found": null, "update_failing": null}),
            ),
            (
                &|| check_succeeded(&app.file(), 9, Some(&json!({"version": "2"}))).unwrap(),
                json!({"update_checked": 9, "update_found": {"version": "2"}, "update_failing": null}),
            ),
            (
                &|| forget_check(&app.file()).unwrap(),
                json!({"update_checked": null, "update_found": null}),
            ),
            (
                &|| checks_fail(&app.file(), 9).unwrap(),
                json!({"update_failing": 9}),
            ),
        ];
        for (act, changed) in acts {
            app.holds(&later);
            act();
            let mut expected = later.clone();
            for (name, value) in changed.as_object().unwrap() {
                expected[name] = value.clone();
            }
            assert_eq!(app.held(), expected);
        }
        // One that did not come about is as it was written too.
        app.holds(&later);
        app.icon_fails.set(true);
        app.entry_fails.set(true);
        app.set(Setting::Icon, true);
        app.set(Setting::Login, true);
        assert_eq!(app.held(), later);
    }

    #[test]
    fn the_looks_for_a_newer_version_are_kept_and_made_until_that_is_turned_off() {
        let app = Fake::new("looks");
        let kept = |auto, succeeded: Option<u64>, failing| Checks {
            auto,
            succeeded,
            found: succeeded.map(|_| json!({"version": "1.2.0"})),
            failing,
        };
        let file = app.file();
        assert_eq!(checks(&file), kept(true, None, None));
        checks_fail(&file, 5).unwrap();
        assert_eq!(checks(&file), kept(true, None, Some(5)));
        check_succeeded(&file, 7, Some(&json!({"version": "1.2.0"}))).unwrap();
        assert_eq!(checks(&file), kept(true, Some(7), None));
        checks_fail(&file, 9).unwrap();
        turn_checks(&file, false).unwrap();
        assert_eq!(checks(&file), kept(false, Some(7), None));
        // One that failed as it was turned off is of the time before.
        checks_fail(&file, 11).unwrap();
        turn_checks(&file, true).unwrap();
        assert_eq!(checks(&file), kept(true, Some(7), None));
        // The next look finds none.
        check_succeeded(&file, 13, None).unwrap();
        assert_eq!(checks(&file).found, None);
        // One that cannot be read is told of, so that it can be forgotten with its time.
        for value in [json!(-3), json!([]), json!("1.2.0")] {
            app.holds(&json!({"update_checked": 15, "update_found": value}));
            assert_eq!(checks(&file).found, Some(value));
            forget_check(&file).unwrap();
            assert_eq!((checks(&file).found, checks(&file).succeeded), (None, None));
        }
    }

    #[test]
    fn changes_made_at_once_are_all_kept() {
        let app = Fake::new("at-once");
        for _ in 0..50 {
            app.holds(&json!({}));
            let file = app.file();
            let store = Chosen {
                path: "/s/one.db".into(),
                new: None,
            };
            std::thread::scope(|s| {
                s.spawn(|| keep_language(&file, Choice::En).unwrap());
                s.spawn(|| choose(&file, store).unwrap());
                s.spawn(|| change(&file, [("icon", false.into())]).unwrap());
            });
            let kept = Kept::read(&file);
            assert_eq!((kept.language, kept.icon), (Choice::En, false));
            assert_eq!(kept.store.as_deref(), Some("/s/one.db"));
        }
    }

    #[test]
    fn a_language_that_cannot_be_kept_is_not_changed() {
        let app = Fake::new("unspoken");
        fs::create_dir_all(&app.folder).unwrap();
        fs::write(app.folder.join("data"), b"").unwrap();
        assert!(keep_language(&app.file(), Choice::Ja).is_err());
        assert_eq!(language(&app.file()), Choice::System);
    }

    /// The notes, in a registry key of the test's own.
    #[cfg(windows)]
    #[test]
    fn a_note_in_the_registry_says_that_an_entry_is_off() {
        use winreg::enums::{HKEY_CURRENT_USER, REG_BINARY};
        use winreg::{RegKey, RegValue};

        let name = format!(r"Software\cpersona-plus-test-notes-{}", std::process::id());
        let none = format!("{name}-none");
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = user.create_subkey(&name).unwrap();
        for (entry, note) in [("on", NOTED_ON), ("off", NOTED_OFF)] {
            let note = RegValue {
                vtype: REG_BINARY,
                bytes: note.to_vec().into(),
            };
            key.set_raw_value(entry, &note).unwrap();
        }
        let keys = [(HKEY_CURRENT_USER, &*none), (HKEY_CURRENT_USER, &*name)];
        let told = ["on", "off", "neither"].map(|entry| no_note_says_off(&keys, entry));
        user.delete_subkey_all(&name).unwrap();
        assert_eq!(told, [true, false, true]);
    }

    #[test]
    fn only_the_login_entrys_argument_means_a_start_at_login() {
        let args = |list: &[&str]| at_login(list.iter().map(|a| a.to_string()));
        assert!(args(&["/apps/one", AT_LOGIN]));
        assert!(!args(&["/apps/one"]));
        assert!(!args(&["/apps/one", "--at-login-not"]));
    }

    #[test]
    fn the_window_is_made_hidden_so_that_none_shows_at_login() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["app"]["windows"][0]["visible"], false);
    }
}
