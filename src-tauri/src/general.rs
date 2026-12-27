//! The settings screen's general part: whether the app starts at login, and whether it
//! shows its icon in the menu bar or the tray.
//!
//! - Starting at login is an entry of the system's own (a launch agent on macOS, the
//!   user's `Run` key on Windows, an autostart file on Linux). The entry itself is the
//!   setting: there is none until the user turns it on, and one the user removes in the
//!   system's settings reads as off. It starts the app with [`AT_LOGIN`], and the app then
//!   stays without its window (`tray::begin`).
//! - The icon is kept in `settings.json` in the app's data folder, and is shown unless
//!   that says otherwise.
//!
//! The same file keeps the store the user chose in the setup and the language of the app
//! (`language`), which no switch here shows. A later version of the app can have written it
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
    #[serde(deserialize_with = "shown")]
    icon: bool,
    /// The copy of the app the login entry was last written for. An app that is moved, or
    /// whose file has another name with each version, leaves an entry that starts nothing.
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
}

/// A value this version does not know, as a later one can have kept, is that setting's default,
/// and the others still count.
fn known<'de, D: Deserializer<'de>, T: DeserializeOwned + Default>(from: D) -> Result<T, D::Error> {
    Ok(if_known(from)?.unwrap_or_default())
}

/// The same for the icon, which is shown.
fn shown<'de, D: Deserializer<'de>>(from: D) -> Result<bool, D::Error> {
    Ok(if_known(from)?.unwrap_or(Kept::default().icon))
}

fn if_known<'de, D: Deserializer<'de>, T: DeserializeOwned>(
    from: D,
) -> Result<Option<T>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).ok())
}

/// All that `file` says. One that cannot be read, or that is no JSON object, says nothing.
fn said(file: &Path) -> Map<String, Value> {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Have `file` say this of `settings`, by their names in [`Kept`]. One change is made after the
/// other: each writes the whole file, and would undo one that was made since it read it. It goes
/// through a temporary file, so the settings are the old ones or the new ones.
fn change<const N: usize>(file: &Path, settings: [(&str, Value); N]) -> io::Result<()> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    let mut all = said(file);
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
        }
    }
}

impl Kept {
    fn read(file: &Path) -> Kept {
        serde_json::from_value(Value::Object(said(file))).unwrap_or_default()
    }
}

/// What the settings change outside `settings.json`, so that a test can stand in for it.
trait System {
    fn login(&self) -> Result<bool, String>;
    fn set_login(&self, on: bool) -> Result<(), String>;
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
        Setting::Login if on => write_login(system, file),
        Setting::Login => system.set_login(false),
        Setting::Icon => {
            let before = said(file).remove("icon").unwrap_or_default();
            change(file, [("icon", on.into())]).map_err(|e| e.to_string())?;
            system.show_icon(on).inspect_err(|_| {
                let _ = change(file, [("icon", before)]);
            })
        }
    }
}

/// Write the login entry for this copy of the app.
fn write_login(system: &impl System, file: &Path) -> Result<(), String> {
    let copy = serde_json::to_value(system.this_copy()).map_err(|e| e.to_string())?;
    change(file, [("login", copy)]).map_err(|e| e.to_string())?;
    system.set_login(true).inspect_err(|_| {
        // Half an entry reads as one, and starts nothing.
        let _ = system.set_login(false);
    })
}

/// As the app starts: put the icon up if it is wanted, and have the login entry, if there
/// is one, start this copy when the one it was written for is gone. A copy that is still
/// there keeps the entry: this one can be on a disk image that is soon ejected.
fn begin(system: &impl System, file: &Path) {
    let kept = Kept::read(file);
    if kept.icon
        && let Err(e) = system.show_icon(true)
    {
        // Without its icon the app still works, and ends when its window closes.
        eprintln!("no icon in the menu bar or the tray: {e}");
    }
    if system.login() == Ok(true)
        && system.this_copy() != kept.login
        && !kept.login.is_some_and(|copy| copy.exists())
        && let Err(e) = write_login(system, file)
    {
        eprintln!("the app will not start at login: {e}");
    }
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
        written: Cell<u32>,
        icon: Cell<bool>,
        shows_icons: bool,
        entry_fails: Cell<bool>,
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
                written: Cell::new(0),
                icon: Cell::new(false),
                shows_icons: true,
                entry_fails: Cell::new(false),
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
            Ok(self.entry.borrow().is_some())
        }
        fn set_login(&self, on: bool) -> Result<(), String> {
            if on {
                self.written.set(self.written.get() + 1);
                *self.entry.borrow_mut() = Some(self.copy.borrow().clone());
                if self.entry_fails.get() {
                    return Err("the disk is full".into());
                }
            } else {
                *self.entry.borrow_mut() = None;
            }
            Ok(())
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
        for path in ["/s/one.db", there.to_str().unwrap()] {
            let new = "/s/one.db";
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
        choose(&app.file(), choice("two.db", Some("/s/one.db"))).unwrap();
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
        let store = Chosen {
            path: "/s/one.db".into(),
            new: Some("/s/one.db".into()),
        };
        choose(&app.file(), store).unwrap();
        let others = all_but_the_language(&app);
        assert_eq!(
            others,
            json!({
                "icon": false,
                "login": "/apps/one",
                "store": "/s/one.db",
                "new_store": "/s/one.db",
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
        ] {
            for value in [json!(3), json!(null), json!([]), json!({"on": false})] {
                let mut settings = all();
                settings[name] = value;
                app.holds(&settings);
                assert_eq!(Kept::read(&app.file()), expected, "{settings}");
            }
        }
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
            "updates": {"check": true, "last": 1798000000.25, "skipped": ["1.2.0", null]},
        });
        let choice = Chosen {
            path: "/s/three.db".into(),
            new: None,
        };
        type Act<'a> = &'a dyn Fn();
        let acts: [(Act, Value); 5] = [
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
                &|| choose(&app.file(), choice.clone()).unwrap(),
                json!({"store": "/s/three.db", "new_store": null}),
            ),
            (
                &|| keep_language(&app.file(), Choice::System).unwrap(),
                json!({"language": "system"}),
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
        app.set(Setting::Icon, true);
        assert_eq!(app.held(), later);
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
