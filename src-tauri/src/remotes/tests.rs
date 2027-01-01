//! Remote servers as the app uses them, from the address the user enters to what the screens
//! get, against servers on this computer ([`super::standin`]) and a store of secrets in
//! memory. None of it reads or writes this computer's own files or secrets.

mod clients;
mod keeping;
mod processes;
mod reading;
mod renewing;
mod signing_in;

use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;

use serde_json::{Value as Json, json};

use super::credential::{Client, Tokens};
use super::standin::cpersona::{Line, Server, TOKEN};
use super::standin::idp::Idp;
use super::standin::{Authority, Reply};
use super::vault::fake::Fake;
use super::*;
use crate::provision::Platform;

/// A home folder for a test, taken away after it.
pub struct Home(pub PathBuf);

impl Home {
    pub fn new(name: &str) -> Home {
        let name = format!("cpp-remotes-{}-{name}", std::process::id());
        let home = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        Home(home)
    }

    pub fn list(&self) -> PathBuf {
        self.0.join(".cpersona/remotes.json")
    }

    /// The places of a user's AI apps with this folder as the user's.
    pub fn places(&self) -> Places {
        Places::under(Platform::HERE, &self.0, self.0.clone())
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A user's computer, a server and its sign-in server.
pub struct World {
    pub home: Home,
    pub by: Authority,
    pub idp: Idp,
    pub server: Server,
    pub vault: Fake,
    pub app: Remotes,
}

impl World {
    pub fn new(name: &str) -> World {
        let by = Authority::new();
        let idp = Idp::new(&by);
        let server = Server::new(&by, Some(&idp));
        World::of(name, by, idp, server)
    }

    pub fn of(name: &str, by: Authority, idp: Idp, server: Server) -> World {
        let home = Home::new(name);
        let vault = Fake::default();
        let keeper = Keeper::over(Box::new(vault.clone()), true);
        let helper = "/apps/cpersona-plus".into();
        let app = Remotes::with(home.places(), helper, keeper, by.net());
        World {
            home,
            by,
            idp,
            server,
            vault,
            app,
        }
    }

    /// Another process of the same user: what an AI app's relay runs.
    pub fn helper(&self) -> Remotes {
        let keeper = Keeper::over(Box::new(self.vault.clone()), false);
        Remotes::with(self.home.places(), PathBuf::new(), keeper, self.by.net())
    }

    /// The user's browser, in which they sign in. Where the sign-in server shows an error
    /// instead they go back to the app and give up.
    pub fn browser(&self) -> impl Fn(&str) -> Result<(), String> {
        |page| {
            match self.idp.shows(page) {
                Some(back) => _ = thread::spawn(move || visit(&back)),
                None => self.app.cancel(),
            }
            Ok(())
        }
    }

    /// Registers the server, signed in with the browser.
    pub fn signed_in(&self) -> Row {
        let oauth = in_browser(None);
        let added = self
            .app
            .add(&self.server.url(), "Home", &oauth, &self.browser());
        added.unwrap()
    }

    /// Registers the server by its access token.
    pub fn with_token(&self) -> Row {
        let added = self.app.add(&self.server.url(), "", &token(TOKEN), &no_one);
        added.unwrap()
    }

    /// Has the app run as it does, but give the store of secrets what that did not take
    /// after this time.
    pub fn gives_again_after(&mut self, again: Duration) {
        let credentials = Arc::get_mut(&mut self.app.credentials);
        credentials.expect("nothing else has it yet").keeper.again = again;
        self.app.start();
    }

    /// Has the app give the store of secrets the sign-in to `row` that it holds, now.
    pub fn gives(&self, row: &Row) {
        let name = format!("remote:{}", row.id);
        self.app.credentials.give(&name, soon());
    }

    /// Has what is noted of the server of `row` be gone, as when the user cleans up.
    pub fn forgets_the_note(&self, row: &Row) {
        let lock = format!("remote-{}.lock", row.id);
        fs::remove_file(self.app.credentials.folder.join(lock)).unwrap();
    }

    /// Has the one sign-in in the store of secrets say that it was renewed at `time`.
    pub fn has_it_renewed_at(&self, time: u32) {
        let (name, _) = self.vault.all().remove(0);
        let mut kept = self.kept().remove(0);
        kept["renewed_at"] = time.into();
        self.vault.put(&name, &kept.to_string());
    }

    /// What the store of secrets has, as JSON.
    pub fn kept(&self) -> Vec<Json> {
        let all = self.vault.all().into_iter();
        all.map(|(_, text)| serde_json::from_str(&text).unwrap())
            .collect()
    }

    /// Has the sign-in the store of secrets has end now, if it has one.
    pub fn end_what_is_kept(&self) {
        if !self.vault.all().is_empty() {
            self.end_the_token();
        }
    }

    /// Has the one sign-in there is end now, as far as the app can tell.
    pub fn end_the_token(&self) {
        let [(name, text)] = &self.vault.all()[..] else {
            panic!("there is not one sign-in");
        };
        let mut said: Json = serde_json::from_str(text).unwrap();
        said["expires_at"] = 1.into();
        said["renewed_at"] = 1.into();
        self.vault.put(name, &said.to_string());
    }

    /// Writes `list` over the list of servers, as another program could.
    pub fn write_list(&self, change: impl FnOnce(&mut Json)) {
        let text = fs::read_to_string(self.home.list()).unwrap();
        let mut said: Json = serde_json::from_str(&text).unwrap();
        change(&mut said);
        fs::write(self.home.list(), said.to_string()).unwrap();
    }

    pub fn listed(&self) -> usize {
        self.app.rows().unwrap().len()
    }
}

/// Until when a turn is waited for that nobody has. A program that another test starts just
/// then can hold it a moment longer than who had it.
pub fn soon() -> Instant {
    Instant::now() + Duration::from_secs(5)
}

/// In the browser, as the client `client_id` that the user entered.
pub fn in_browser(client_id: Option<&str>) -> SignIn {
    SignIn::Oauth {
        client_id: client_id.map(str::to_owned),
        issuer: None,
        register_again: false,
    }
}

pub fn token(text: &str) -> SignIn {
    SignIn::Token {
        token: Secret::new(text),
    }
}

/// A browser that must not be opened.
pub fn no_one(page: &str) -> Result<(), String> {
    panic!("the browser was opened at {page}");
}

/// Opens a page on this computer, as the browser does when it is sent back.
pub fn visit(url: &str) -> String {
    let url = url::Url::parse(url).unwrap();
    let port = url.port().unwrap();
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let target = &url[url::Position::BeforePath..];
    write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
    let mut answer = String::new();
    let _ = stream.read_to_string(&mut answer);
    answer
}

pub fn get(remotes: &Remotes, id: &str) -> Result<Json, ApiError> {
    remotes.get(id, "overview", &[])
}

pub fn kind(error: &impl Serialize) -> String {
    serde_json::to_value(error).unwrap()["kind"]
        .as_str()
        .unwrap()
        .to_owned()
}

/// Fails when a token, a code or a proof is in `text`.
pub fn holds_no_secret(text: &str) {
    assert!(!text.contains("-secret"), "{text}");
}
