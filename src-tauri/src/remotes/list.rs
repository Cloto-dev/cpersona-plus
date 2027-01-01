//! The remote servers the user registered, in `~/.cpersona/remotes.json`.
//!
//! Only the app writes the file. CPersona reads it, for an AI app whose entry names a server
//! by its id: it takes the address from here, and the program to run for the token
//! (`helper`). As the file names a program, only the user may open it. It holds no secret.
//!
//! Each AI app that is open with a server asks the helper for a token again when the file was
//! written since it last did. So that ends their use of a sign-in that is over, and it is not
//! written for nothing.
//!
//! The form of the file only grows, so that CPersona and older copies of the app go on reading
//! it. What this version does not know of it is written back as it was: a field of the file, of
//! a server or of its sign-in ([`Remote::more`]), and a whole entry that it cannot read
//! ([`Entry::Unread`]), which counts as no server here and yet as none that was removed.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::value::RawValue;
use serde_json::{Map, Value as Json};

use super::address::Address;
use crate::connections::write::{make_folder, rename_when, write_new};
use crate::general::takes_over;

/// The one form of the file there is. One that says another is of a later version of the
/// app, and is not written over.
const VERSION: u32 = 1;

/// How a user is signed in to a server.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Auth {
    /// In the browser.
    Oauth,
    /// By an access token the user entered.
    Token,
}

/// What a server answers of the API the memory screens read.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Api {
    V1,
    /// It has the API and does not serve it, as who runs it has not turned that on. AI apps use
    /// it all the same.
    NotOpen,
    /// It is a CPersona from before it had one, or one that does not say its version. AI apps
    /// use it all the same.
    Legacy,
    /// It keeps the records of each user of a client apart, which the API does not do yet.
    /// AI apps use it all the same.
    PerSubject,
}

/// What the app needs to sign in at the same place again.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Oauth {
    pub issuer: String,
    pub client_id: String,
    /// The port the browser came back to. A client that was registered for it is kept to it
    /// by some servers.
    pub port: u16,
    /// The app registered the client itself, and can do so again. A list of before this was
    /// noted does not say so, and the client is then taken for the user's.
    #[serde(default)]
    pub registered: bool,
    /// As [`Remote::more`].
    #[serde(flatten)]
    pub more: Map<String, Json>,
}

/// A registered server. Times are in seconds since 1970.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Remote {
    /// `r_` and eight hexadecimal digits: what an AI app's entry names it by.
    pub id: String,
    pub label: String,
    pub base_url: String,
    pub auth: Auth,
    #[serde(default)]
    pub oauth: Option<Oauth>,
    pub api: Api,
    /// The CPersona version it said, where it says one.
    #[serde(default)]
    pub server_version: Option<String>,
    /// The user signed out here, so that there is no sign-in says nothing else.
    #[serde(default)]
    pub signed_out: bool,
    /// The system's store is known to have no sign-in to it: one there is, is held by the app
    /// alone.
    #[serde(default)]
    pub session_only: bool,
    pub added_at: u64,
    pub checked_at: u64,
    /// What a later version of the app notes and this one does not know.
    #[serde(flatten)]
    pub more: Map<String, Json>,
}

impl Remote {
    /// Its address; None when the file was changed to one the app does not write.
    pub fn address(&self) -> Option<Address> {
        Address::kept(&self.base_url)
    }
}

#[derive(Default, Deserialize, Serialize)]
struct File {
    version: u32,
    helper: PathBuf,
    remotes: Vec<Entry>,
    /// As [`Remote::more`].
    #[serde(flatten)]
    more: Map<String, Json>,
}

/// What stands for a server in the file.
#[derive(Serialize)]
#[serde(untagged)]
enum Entry {
    Read(Box<Remote>),
    /// One that is no server this version can read, word for word.
    Unread(Box<RawValue>),
}

impl<'de> Deserialize<'de> for Entry {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Entry, D::Error> {
        let text = Box::<RawValue>::deserialize(from)?;
        Ok(match serde_json::from_str(text.get()) {
            Ok(remote) => Entry::Read(remote),
            Err(_) => Entry::Unread(text),
        })
    }
}

impl Entry {
    /// The id of the server that this is an entry of, where it cannot be read.
    fn unread_id(&self) -> Option<String> {
        #[derive(Deserialize)]
        struct Named {
            id: String,
        }
        let Entry::Unread(text) = self else {
            return None;
        };
        let named = serde_json::from_str::<Named>(text.get()).ok()?;
        Some(named.id)
    }
}

impl File {
    /// Has the servers that can be read be `remotes`: those there were, changed or left out,
    /// and then new ones. The other entries stay, each in its place, as CPersona goes by the
    /// first entry of an id.
    fn set(&mut self, remotes: Vec<Remote>) {
        let mut remotes = remotes.into_iter().map(Box::new).peekable();
        let before = std::mem::take(&mut self.remotes);
        for entry in before {
            match entry {
                Entry::Read(before) => {
                    let now = remotes.next_if(|now| now.id == before.id);
                    self.remotes.extend(now.map(Entry::Read));
                }
                unread => self.remotes.push(unread),
            }
        }
        self.remotes.extend(remotes.map(Entry::Read));
    }
}

/// The file is there and cannot be read as the list, or not the entry that is asked for, or it
/// could not be written.
#[derive(Debug, PartialEq)]
pub struct Unusable(pub String);

pub struct List {
    file: PathBuf,
    /// This copy of the app, which CPersona runs for a token where the list names it.
    helper: PathBuf,
    /// One change at a time.
    changing: Mutex<()>,
    /// When the servers were looked at, by their ids, where the file has an older time.
    looked: Mutex<HashMap<String, u64>>,
}

/// CPersona's folder of the user whose home is `home`.
pub fn folder(home: &Path) -> PathBuf {
    home.join(".cpersona")
}

/// Whether `text` has the form of a server's id.
pub fn is_id(text: &str) -> bool {
    let digits = text.strip_prefix("r_");
    digits.is_some_and(|digits| {
        digits.len() == 8
            && digits
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    })
}

/// Whether this is a file and no link to one, which nobody but the user may open. CPersona
/// takes no other. On Windows the folder it is in tells who may.
fn is_private(file: &Path) -> bool {
    let Ok(found) = fs::symlink_metadata(file) else {
        return false;
    };
    #[cfg(unix)]
    let closed = {
        use std::os::unix::fs::PermissionsExt;
        found.permissions().mode() & 0o077 == 0
    };
    #[cfg(not(unix))]
    let closed = true;
    found.is_file() && closed
}

impl List {
    pub fn new(home: &Path, helper: PathBuf) -> List {
        List {
            file: folder(home).join("remotes.json"),
            helper,
            changing: Mutex::default(),
            looked: Mutex::default(),
        }
    }

    /// None when there is no file.
    fn read(&self) -> Result<Option<File>, Unusable> {
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(Unusable(format!("the list cannot be read: {e}"))),
        };
        #[derive(Deserialize)]
        struct Said {
            version: u32,
        }
        match serde_json::from_slice::<Said>(&bytes) {
            Ok(said) if said.version != VERSION => {
                return Err(Unusable("the list is of a later version".into()));
            }
            _ => {}
        }
        let file = serde_json::from_slice(&bytes);
        let file = file.map_err(|e| Unusable(format!("the list cannot be read: {e}")))?;
        Ok(Some(file))
    }

    /// The servers in `file` that can be read.
    fn servers(&self, file: &File) -> Vec<Remote> {
        let looked = self.looked.lock().unwrap();
        let read = file.remotes.iter().filter_map(|entry| match entry {
            Entry::Read(remote) => Some((**remote).clone()),
            Entry::Unread(_) => None,
        });
        let mut remotes: Vec<_> = read.collect();
        for remote in &mut remotes {
            let later = looked.get(&remote.id).copied().unwrap_or_default();
            remote.checked_at = remote.checked_at.max(later);
        }
        remotes
    }

    pub fn all(&self) -> Result<Vec<Remote>, Unusable> {
        Ok(self.servers(&self.read()?.unwrap_or_default()))
    }

    /// None when there is no such server. One whose entry cannot be read is there, and what is
    /// kept for it is not to go.
    pub fn find(&self, id: &str) -> Result<Option<Remote>, Unusable> {
        let file = self.read()?.unwrap_or_default();
        let mut remotes = self.servers(&file).into_iter();
        let mut unread = file.remotes.iter().filter_map(Entry::unread_id);
        match remotes.find(|remote| remote.id == id) {
            None if unread.any(|one| one == id) => {
                Err(Unusable("the server's entry cannot be read".into()))
            }
            found => Ok(found),
        }
    }

    /// The ids of the servers whose entries cannot be read: they are registered, and what else
    /// they are only a later version of the app knows.
    pub fn unread(&self) -> Result<Vec<String>, Unusable> {
        let file = self.read()?.unwrap_or_default();
        let is_read = |id: &String| {
            let mut all = file.remotes.iter();
            all.any(|entry| matches!(entry, Entry::Read(remote) if remote.id == *id))
        };
        let ids = file.remotes.iter().filter_map(Entry::unread_id);
        Ok(ids.filter(|id| !is_read(id)).collect())
    }

    /// Changes the list. A file that cannot be read is left as it is, and so is one that says
    /// all of it already but when a server was looked at: that is written with the next change,
    /// and lost if the app ends before. One that names a copy of the app that is gone is
    /// written all the same.
    pub fn change<T>(&self, change: impl FnOnce(&mut Vec<Remote>) -> T) -> Result<T, Unusable> {
        self.changed(false, change)
    }

    /// The same, and has the file written whatever it says already.
    pub fn change_anew<T>(
        &self,
        change: impl FnOnce(&mut Vec<Remote>) -> T,
    ) -> Result<T, Unusable> {
        self.changed(true, change)
    }

    fn changed<T>(
        &self,
        anew: bool,
        change: impl FnOnce(&mut Vec<Remote>) -> T,
    ) -> Result<T, Unusable> {
        let _turn = self.changing.lock().unwrap();
        let mut file = self.read()?.unwrap_or_default();
        let mut remotes = self.servers(&file);
        let mut before = remotes.clone();
        let done = change(&mut remotes);
        for (before, now) in before.iter_mut().zip(&remotes) {
            before.checked_at = now.checked_at;
        }
        if anew || before != remotes || self.names_one_that_is_gone(&file) {
            file.set(remotes);
            self.write(file)?;
        } else {
            let times = remotes.into_iter().map(|one| (one.id, one.checked_at));
            *self.looked.lock().unwrap() = times.collect();
        }
        Ok(done)
    }

    /// Notes whether the system's store has no sign-in to the server `id`
    /// ([`Remote::session_only`]).
    pub fn mark(&self, id: &str, session_only: bool) -> Result<(), Unusable> {
        self.change(|all| {
            if let Some(remote) = all.iter_mut().find(|one| one.id == id) {
                remote.session_only = session_only;
            }
        })
    }

    /// Has the list name this copy of the app where the one it names is gone, and puts right a
    /// file that CPersona would not read, as one that was copied back from a backup can be. Where
    /// nothing is registered nothing is written.
    pub fn name_the_helper(&self) -> Result<(), Unusable> {
        let _turn = self.changing.lock().unwrap();
        match self.read()? {
            Some(file) if self.names_one_that_is_gone(&file) => self.write(file),
            _ => Ok(()),
        }
    }

    /// Whether `file` is to be written for its helper alone.
    fn names_one_that_is_gone(&self, file: &File) -> bool {
        !file.remotes.is_empty() && self.is_to_be_named(file)
    }

    /// Whether `file` is to name this copy of the app and not the one it does. That one stays
    /// while it can be run, but in a file others could open: they could have put it there.
    fn is_to_be_named(&self, file: &File) -> bool {
        !is_private(&self.file) || takes_over(Some(&self.helper), Some(&file.helper))
    }

    /// Through a file beside it, so that a reader has the old list or the new one.
    fn write(&self, mut file: File) -> Result<(), Unusable> {
        file.version = VERSION;
        if self.is_to_be_named(&file) {
            file.helper = self.helper.clone();
        }
        let new = self.file.with_extension("json.tmp");
        let write = || -> io::Result<()> {
            let bytes = serde_json::to_vec_pretty(&file)?;
            make_folder(self.file.parent().unwrap_or(&self.file))?;
            // One left by a write that was cut off.
            let _ = fs::remove_file(&new);
            write_new(&new, &bytes, 0o600)?;
            rename_when(&new, &self.file, || Ok(()))
                .map_err(|_| io::Error::other("it could not be put in its place"))
        };
        write().map_err(|e| {
            let _ = fs::remove_file(&new);
            Unusable(format!("the list cannot be written: {e}"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remotes::tests::Home;

    pub fn remote(id: &str) -> Remote {
        Remote {
            id: id.into(),
            label: "Home".into(),
            base_url: "https://memory.example".into(),
            auth: Auth::Token,
            oauth: None,
            api: Api::V1,
            server_version: None,
            signed_out: false,
            session_only: false,
            added_at: 1,
            checked_at: 2,
            more: Map::new(),
        }
    }

    fn list(home: &Home, helper: &str) -> List {
        List::new(&home.0, helper.into())
    }

    #[test]
    fn the_file_has_the_form_cpersona_reads() {
        let home = Home::new("list-form");
        let one = list(&home, "/apps/cpersona-plus");
        assert_eq!(one.all(), Ok(vec![]));
        one.change(|all| all.push(remote("r_00000001"))).unwrap();
        let text = fs::read_to_string(home.0.join(".cpersona/remotes.json")).unwrap();
        let said: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(said["version"], 1);
        assert_eq!(said["helper"], "/apps/cpersona-plus");
        assert_eq!(said["remotes"][0]["id"], "r_00000001");
        assert_eq!(said["remotes"][0]["base_url"], "https://memory.example");
        assert_eq!(said["remotes"].as_array().unwrap().len(), 1);
        assert_eq!(one.all(), Ok(vec![remote("r_00000001")]));
        let files = fs::read_dir(home.0.join(".cpersona")).unwrap();
        assert_eq!(files.count(), 1, "nothing is left beside it");
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_may_open_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let home = Home::new("list-mode");
        let one = list(&home, "/app");
        let file = home.0.join(".cpersona/remotes.json");
        for _ in 0..2 {
            one.change(|all| all.push(remote("r_00000001"))).unwrap();
            let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&file), 0o600);
            assert_eq!(mode(&home.0.join(".cpersona")), 0o700);
            // One that was opened to others is closed again by the next change.
            fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        }
    }

    /// CPersona reads no list that others may open, and none through a link.
    #[cfg(unix)]
    #[test]
    fn a_file_cpersona_would_not_read_is_put_right_as_the_app_starts() {
        use std::os::unix::fs::PermissionsExt;
        let home = Home::new("list-right");
        let one = list(&home, "/app");
        one.change(|all| all.push(remote("r_00000001"))).unwrap();
        let file = home.list();
        let is_right = || {
            let found = fs::symlink_metadata(&file).unwrap();
            found.is_file() && found.permissions().mode() & 0o777 == 0o600
        };
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        one.name_the_helper().unwrap();
        assert!(is_right());
        // A change of the list replaces a link too, and leaves what it led to.
        for change in [false, true] {
            let elsewhere = home.0.join("elsewhere.json");
            fs::rename(&file, &elsewhere).unwrap();
            std::os::unix::fs::symlink(&elsewhere, &file).unwrap();
            match change {
                true => one.change(|all| all[0].label = "Work".into()).unwrap(),
                false => one.name_the_helper().unwrap(),
            }
            assert!(is_right(), "{change}");
            let there = fs::read_to_string(&elsewhere).unwrap();
            assert!(there.contains("Home"), "{there}");
        }
        assert_eq!(one.all().unwrap()[0].label, "Work");
    }

    #[test]
    fn a_list_that_cannot_be_read_is_not_written_over() {
        let home = Home::new("list-unread");
        let one = list(&home, "/app");
        let file = home.0.join(".cpersona/remotes.json");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        for text in [
            "",
            "{",
            r#"{"version": 2, "helper": "/x", "remotes": []}"#,
            r#"{"version": 2, "servers": {}}"#,
            r#"{"version": 1, "helper": "/x", "remotes": {}}"#,
            r#"{"version": 1, "remotes": []}"#,
        ] {
            fs::write(&file, text).unwrap();
            assert!(one.all().is_err(), "{text}");
            assert!(one.change(|all| all.clear()).is_err(), "{text}");
            assert!(one.name_the_helper().is_err(), "{text}");
            assert_eq!(fs::read_to_string(&file).unwrap(), text);
        }
    }

    /// The entries as they are written, each word for word.
    fn entries(home: &Home) -> Vec<String> {
        #[derive(Deserialize)]
        struct Said {
            remotes: Vec<Box<RawValue>>,
        }
        let text = fs::read_to_string(home.list()).unwrap();
        let said: Said = serde_json::from_str(&text).unwrap();
        said.remotes.iter().map(|one| one.get().into()).collect()
    }

    fn write(home: &Home, entries: &[&str]) {
        let entries = entries.join(", ");
        let text = format!(r#"{{"version": 1, "helper": "/app", "remotes": [{entries}]}}"#);
        fs::create_dir_all(home.list().parent().unwrap()).unwrap();
        fs::write(home.list(), text).unwrap();
    }

    #[test]
    fn an_entry_that_cannot_be_read_hides_no_other_and_stays_in_its_place() {
        let home = Home::new("list-later");
        let one = list(&home, "/app");
        let text = |id: &str| serde_json::to_string(&remote(id)).unwrap();
        let [a, b, c] = ["r_0000000a", "r_0000000b", "r_0000000c"];
        let with = |id: &str, name: &str, value: Json| {
            let mut said = serde_json::to_value(remote(id)).unwrap();
            said[name] = value;
            said.to_string()
        };
        for unread in [
            with("r_0000000d", "auth", "passkey".into()),
            with("r_0000000d", "api", "v2".into()),
            with("r_0000000d", "oauth", serde_json::json!({"issuer": 1})),
            // The same id as one that can be read has, too.
            with(b, "base_url", Json::Null),
            r#"{"id": "r_0000000d",   "n": 123456789012345678901234567890, "e": 1e400}"#.into(),
            r#"{"base_url": "https://memory.example"}"#.into(),
            "null".into(),
            "[ 1,2 ]".into(),
        ] {
            type Act<'a> = &'a dyn Fn(&mut Vec<Remote>);
            let acts: [(Act, &[&str]); 7] = [
                (&|all| all[1].label = "Work".into(), &[a, "", b, "", c]),
                (&|all| all.retain(|one| one.id != a), &["", b, "", c]),
                (&|all| all.retain(|one| one.id != b), &[a, "", "", c]),
                (&|all| all.retain(|one| one.id != c), &[a, "", b, ""]),
                (&|all| all.clear(), &["", ""]),
                (
                    &|all| all.push(remote("r_0000000e")),
                    &[a, "", b, "", c, "r_0000000e"],
                ),
                (&|_| (), &[a, "", b, "", c]),
            ];
            for (act, left) in acts {
                write(&home, &[&text(a), &unread, &text(b), &unread, &text(c)]);
                assert_eq!(one.all(), Ok(vec![remote(a), remote(b), remote(c)]));
                one.change_anew(|all| {
                    assert_eq!(all.len(), 3, "{unread}");
                    act(all);
                })
                .unwrap();
                let entries = entries(&home);
                assert_eq!(entries.len(), left.len(), "{unread}");
                for (entry, id) in entries.iter().zip(left) {
                    match id.is_empty() {
                        true => assert_eq!(*entry, unread),
                        false => {
                            let said: Remote = serde_json::from_str(entry).unwrap();
                            assert_eq!(said.id, *id, "{unread}");
                        }
                    }
                }
            }
            // Where nothing else is registered the list is still put right.
            write(&home, &[&unread]);
            let new = list(&home, "/new");
            new.name_the_helper().unwrap();
            assert_eq!((new.all(), entries(&home)), (Ok(vec![]), vec![unread]));
            assert!(fs::read_to_string(home.list()).unwrap().contains("/new"));
        }
    }

    #[test]
    fn two_entries_of_one_id_stay_two_and_go_together() {
        let home = Home::new("list-twice");
        let one = list(&home, "/app");
        let text = |id: &str| serde_json::to_string(&remote(id)).unwrap();
        let [a, b] = ["r_0000000a", "r_0000000b"];
        let ids = || -> Vec<_> { one.all().unwrap().into_iter().map(|one| one.id).collect() };
        write(&home, &[&text(a), &text(b), "0", &text(a)]);
        one.mark(a, true).unwrap();
        let marked: Vec<_> = one.all().unwrap().iter().map(|r| r.session_only).collect();
        assert_eq!(
            (ids(), marked),
            (vec![a.into(), b.into(), a.into()], vec![true, false, false])
        );
        one.change(|all| all.retain(|one| one.id != b)).unwrap();
        assert_eq!(ids(), [a, a]);
        one.change(|all| all.retain(|one| one.id != a)).unwrap();
        assert_eq!(entries(&home), ["0"]);
    }

    #[test]
    fn what_a_later_version_notes_is_written_back() {
        let home = Home::new("list-more");
        let mut said = serde_json::json!({
            "version": 1, "helper": "/app", "shared": {"with": ["x", null]},
            "remotes": [remote("r_00000001"), remote("r_00000002")],
        });
        let signs_in = serde_json::json!({
            "issuer": "https://id.example", "client_id": "c", "port": 1, "registered": true,
            "scopes": ["memory"],
        });
        said["remotes"][0]["oauth"] = signs_in;
        said["remotes"][0]["color"] = "blue".into();
        said["remotes"][1]["tags"] = serde_json::json!([1, 2.5, {"deep": true}]);
        fs::create_dir_all(home.list().parent().unwrap()).unwrap();
        fs::write(home.list(), said.to_string()).unwrap();
        let held =
            || -> Json { serde_json::from_str(&fs::read_to_string(home.list()).unwrap()).unwrap() };
        let new = list(&home, "/new");
        new.name_the_helper().unwrap();
        said["helper"] = "/new".into();
        assert_eq!(held(), said);
        new.mark("r_00000001", true).unwrap();
        said["remotes"][0]["session_only"] = true.into();
        assert_eq!(held(), said);
        new.change(|all| all.retain(|one| one.id != "r_00000002"))
            .unwrap();
        said["remotes"].as_array_mut().unwrap().pop();
        assert_eq!(held(), said);
    }

    #[test]
    fn a_server_that_cannot_be_read_is_not_taken_for_a_removed_one() {
        let home = Home::new("list-find");
        let one = list(&home, "/app");
        assert_eq!(one.find("r_00000001"), Ok(None));
        let unread = r#"{"id": "r_00000001", "auth": "passkey"}"#;
        let read = serde_json::to_string(&remote("r_00000001")).unwrap();
        write(&home, &["7", unread]);
        assert!(one.find("r_00000001").is_err());
        assert_eq!(one.unread(), Ok(vec!["r_00000001".into()]));
        assert_eq!(one.find("r_00000002"), Ok(None));
        write(&home, &[unread, &read]);
        assert_eq!(one.find("r_00000001"), Ok(Some(remote("r_00000001"))));
        assert_eq!(one.unread(), Ok(vec![]));
    }

    /// One that was opened from a disk image is gone with that.
    #[test]
    fn the_list_goes_on_naming_a_copy_of_the_app_that_is_still_there() {
        let home = Home::new("list-copies");
        let [first, second] = ["first", "second"].map(|name| home.0.join(name));
        for copy in [&first, &second] {
            fs::write(copy, "").unwrap();
        }
        let named = || {
            let text = fs::read_to_string(home.list()).unwrap();
            let said: Json = serde_json::from_str(&text).unwrap();
            PathBuf::from(said["helper"].as_str().unwrap())
        };
        let add = |list: &List| list.change(|all| all.push(remote("r_00000001"))).unwrap();
        add(&List::new(&home.0, first.clone()));
        let other = List::new(&home.0, second.clone());
        let before = fs::metadata(home.list()).unwrap().modified().unwrap();
        other.name_the_helper().unwrap();
        let after = fs::metadata(home.list()).unwrap().modified().unwrap();
        assert_eq!((named(), after), (first.clone(), before));
        // Nor does it name itself with a change of the servers.
        add(&other);
        assert_eq!(named(), first);
        // That one can go while this one runs, and then whatever is done next names this one.
        let looks = |all: &mut Vec<Remote>| all[0].checked_at += 1;
        let acts: [&dyn Fn(); 3] = [
            &|| other.name_the_helper().unwrap(),
            &|| other.change(looks).unwrap(),
            &|| other.mark("r_00000001", false).unwrap(),
        ];
        for act in acts {
            fs::write(&first, "").unwrap();
            let list = List::new(&home.0, first.clone());
            fs::remove_file(&second).unwrap();
            list.name_the_helper().unwrap();
            fs::write(&second, "").unwrap();
            act();
            assert_eq!(named(), first);
            fs::remove_file(&first).unwrap();
            act();
            assert_eq!(named(), second);
        }
    }

    /// CPersona runs what the list names, and another user of the computer could have put it
    /// there.
    #[cfg(unix)]
    #[test]
    fn a_program_named_in_a_file_others_could_open_does_not_stay() {
        use std::os::unix::fs::PermissionsExt;
        let home = Home::new("list-theirs");
        let theirs = home.0.join("theirs");
        fs::write(&theirs, "").unwrap();
        let one = list(&home, "/app");
        for change in [false, true] {
            List::new(&home.0, theirs.clone())
                .change_anew(|all| *all = vec![remote("r_00000001")])
                .unwrap();
            fs::set_permissions(home.list(), fs::Permissions::from_mode(0o666)).unwrap();
            match change {
                true => one.change_anew(|_| ()).unwrap(),
                false => one.name_the_helper().unwrap(),
            }
            let text = fs::read_to_string(home.list()).unwrap();
            assert!(
                text.contains("\"/app\"") && !text.contains("theirs"),
                "{text}"
            );
            fs::remove_file(home.list()).unwrap();
        }
    }

    #[test]
    fn the_app_that_starts_names_itself_and_makes_no_list() {
        let home = Home::new("list-helper");
        let file = home.0.join(".cpersona/remotes.json");
        list(&home, "/old").name_the_helper().unwrap();
        list(&home, "/old").change(|_| ()).unwrap();
        assert!(!home.0.join(".cpersona").exists());
        let old = list(&home, "/old");
        old.change(|all| all.push(remote("r_00000001"))).unwrap();
        let new = list(&home, "/new");
        new.name_the_helper().unwrap();
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("/new") && !text.contains("/old"), "{text}");
        assert_eq!(new.all(), Ok(vec![remote("r_00000001")]));
        // Nothing is written when it is named already.
        let before = fs::metadata(&file).unwrap().modified().unwrap();
        new.name_the_helper().unwrap();
        assert_eq!(fs::metadata(&file).unwrap().modified().unwrap(), before);
    }

    #[test]
    fn an_id_is_told_by_its_form() {
        assert!(is_id("r_7f3a9c2e"));
        for other in [
            "r_7f3a9c2",
            "r_7f3a9c2e0",
            "r_7F3A9C2E",
            "7f3a9c2e",
            "r_7f3a9c2g",
            "",
        ] {
            assert!(!is_id(other), "{other}");
        }
    }
}
