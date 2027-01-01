//! The remote servers the user registered, in `~/.cpersona/remotes.json`.
//!
//! Only the app writes the file. CPersona reads it, for an AI app whose entry names a server
//! by its id: it takes the address from here, and the program to run for the token
//! (`helper`). As the file names a program, only the user may open it. It holds no secret.
//!
//! Each AI app that is open with a server asks the helper for a token again when the file was
//! written since it last did. So that ends their use of a sign-in that is over, and it is not
//! written for nothing.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::address::Address;
use crate::connections::write::{make_folder, rename_when, write_new};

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
}

impl Remote {
    /// Its address; None when the file was changed to one the app does not write.
    pub fn address(&self) -> Option<Address> {
        Address::kept(&self.base_url)
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct File {
    version: u32,
    helper: PathBuf,
    remotes: Vec<Remote>,
}

/// The file is there and cannot be read as the list, or could not be written.
#[derive(Debug, PartialEq)]
pub struct Unusable(pub String);

pub struct List {
    file: PathBuf,
    /// This copy of the app, which CPersona runs for a token.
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

    pub fn all(&self) -> Result<Vec<Remote>, Unusable> {
        let mut remotes = self.read()?.map(|file| file.remotes).unwrap_or_default();
        let looked = self.looked.lock().unwrap();
        for remote in &mut remotes {
            let later = looked.get(&remote.id).copied().unwrap_or_default();
            remote.checked_at = remote.checked_at.max(later);
        }
        Ok(remotes)
    }

    pub fn find(&self, id: &str) -> Result<Option<Remote>, Unusable> {
        Ok(self.all()?.into_iter().find(|remote| remote.id == id))
    }

    /// Changes the list. A file that cannot be read is left as it is, and so is one that says
    /// all of it already but when a server was looked at: that is written with the next change,
    /// and lost if the app ends before.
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
        let mut remotes = self.all()?;
        let mut before = remotes.clone();
        let done = change(&mut remotes);
        for (before, now) in before.iter_mut().zip(&remotes) {
            before.checked_at = now.checked_at;
        }
        if anew || before != remotes {
            self.write(remotes)?;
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

    /// As the app starts: has the list name this copy of it, and puts right a file that
    /// CPersona would not read, as one that was copied back from a backup can be. Where nothing
    /// is registered nothing is written.
    pub fn name_the_helper(&self) -> Result<(), Unusable> {
        let _turn = self.changing.lock().unwrap();
        match self.read()? {
            Some(file)
                if !file.remotes.is_empty()
                    && (file.helper != self.helper || !is_private(&self.file)) =>
            {
                self.write(file.remotes)
            }
            _ => Ok(()),
        }
    }

    /// Through a file beside it, so that a reader has the old list or the new one.
    fn write(&self, remotes: Vec<Remote>) -> Result<(), Unusable> {
        let file = File {
            version: VERSION,
            helper: self.helper.clone(),
            remotes,
        };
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
            r#"{"version": 1, "helper": "/x", "remotes": [{"id": "r_1"}]}"#,
        ] {
            fs::write(&file, text).unwrap();
            assert!(one.all().is_err(), "{text}");
            assert!(one.change(|all| all.clear()).is_err(), "{text}");
            assert!(one.name_the_helper().is_err(), "{text}");
            assert_eq!(fs::read_to_string(&file).unwrap(), text);
        }
    }

    #[test]
    fn the_app_that_starts_names_itself_and_makes_no_list() {
        let home = Home::new("list-helper");
        let file = home.0.join(".cpersona/remotes.json");
        list(&home, "/old").name_the_helper().unwrap();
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
