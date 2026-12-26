//! CPersona servers on other computers: which are registered, signing in to them, and reading
//! their memories.
//!
//! What is where:
//!
//! - [`list`]: the servers, in a file without secrets that CPersona reads too.
//! - [`vault`] and [`credential`]: the sign-ins, in the system's store of secrets.
//! - [`net`]: every request to another computer.
//! - [`oauth`] and [`callback`]: signing in with the browser.
//! - [`look`]: what answers at an address.
//! - [`helper`]: what an AI app's relay runs this program for, to be given a token.
//! - [`commands`]: what the screens ask for.
//!
//! No token leaves this process but to the server it is for, or to the relay that asked: the
//! types that hold one can be neither printed nor sent to the screens ([`secret`]).
//!
//! The app only reads from a remote server. Everything that writes, repairs, starts or stops
//! is for a store on this computer, and is refused here for any other ([`Target`]), whatever
//! the screens offer.

mod address;
mod callback;
pub mod commands;
mod credential;
pub mod helper;
mod list;
mod look;
mod net;
mod oauth;
mod secret;
mod vault;

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use address::Address;
use callback::{Back, Ended, Port, Waiting};
use credential::{Credential, Credentials, Kind, Turn, Want, Without, now, revoke};
use list::{Api, Auth, List, Oauth, Remote, Unusable};
use look::{Looked, Unknown};
use net::{Lost, Net};
use oauth::{Broken, Offer, Request};
use secret::Secret;
use vault::{Closed, Keeper, Kept};

use crate::service::{ApiError, patience, query_text};

pub use list::is_id;

/// How long a token is waited for, a renewal under way elsewhere included.
const TOKEN_LIMIT: Duration = Duration::from_secs(30);

/// Which CPersona the screens read from, or an AI app is to use.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Target {
    /// This computer's.
    Local,
    /// The registered server of this id.
    Remote { id: String },
}

/// What the screens can read of a remote server: the routes of `/api/v1` that only answer.
const READS: [&str; 17] = [
    "entities",
    "entity",
    "episode",
    "episodes",
    "graph",
    "health",
    "map",
    "memories",
    "memory",
    "overview",
    "profiles",
    "recall",
    "recalls",
    "search",
    "state",
    "tool-surface",
    "tree",
];

/// Refuses `store` when it is no store of this computer, for what changes one: the screens
/// can take a server's id, or its address, for the store that is shown.
pub fn on_this_computer(store: &str) -> Result<(), ApiError> {
    if is_id(store) || store.contains("://") {
        return Err(local_only());
    }
    Ok(())
}

fn local_only() -> ApiError {
    ApiError::LocalOnly {
        message: "this is done for a store on this computer alone".into(),
    }
}

/// Why something about a remote server was not done, for the screens to put in words. It
/// holds no token and no address but what the user entered.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Failure {
    /// What was entered is no address of a server.
    BadAddress {
        why: address::Wrong,
    },
    /// The server is registered already, by this id.
    Duplicate {
        id: String,
    },
    /// None is registered by that id.
    UnknownRemote,
    /// Something answers there, and it is no CPersona.
    NotCpersona,
    /// The server sends requests on to another address, which is not followed.
    SendsOn,
    /// The server failed, with this status.
    ServerFails {
        status: u16,
    },
    /// The server, or its sign-in server, was not reached.
    Offline {
        message: String,
    },
    /// The system does not trust the server's certificate.
    Untrusted {
        message: String,
    },
    /// What was entered is no access token: it has a space or another character none has.
    BadToken,
    /// The server does not take the token.
    TokenRefused,
    /// The server takes no sign-in in the browser.
    NoOauth,
    /// What the server or its sign-in server says of itself does not pass a check.
    BadSignInServer {
        message: String,
    },
    /// The sign-in server registers no app by itself: the user has to enter a client id.
    ClientIdNeeded,
    /// The sign-in server refused, with OAuth's word for why (`access_denied`, for one).
    SignInRefused {
        error: String,
    },
    /// The user did not sign in within five minutes.
    TimedOut,
    Cancelled,
    /// The browser could not be opened, or could not be sent back to the app.
    NoBrowser {
        message: String,
    },
    /// The user has to sign in first.
    AuthExpired,
    KeychainUnavailable {
        message: String,
    },
    /// The list of servers cannot be read or written.
    ListUnusable {
        message: String,
    },
}

impl From<Unusable> for Failure {
    fn from(Unusable(message): Unusable) -> Failure {
        Failure::ListUnusable { message }
    }
}

impl From<Closed> for Failure {
    fn from(Closed(message): Closed) -> Failure {
        Failure::KeychainUnavailable { message }
    }
}

impl From<Lost> for Failure {
    fn from(lost: Lost) -> Failure {
        match lost {
            Lost::Offline(message) => Failure::Offline { message },
            Lost::Untrusted(message) => Failure::Untrusted { message },
        }
    }
}

impl From<Unknown> for Failure {
    fn from(why: Unknown) -> Failure {
        match why {
            Unknown::Refused => Failure::TokenRefused,
            Unknown::NotCpersona => Failure::NotCpersona,
            Unknown::SendsOn => Failure::SendsOn,
            Unknown::Fails(status) => Failure::ServerFails { status },
            Unknown::Lost(lost) => lost.into(),
        }
    }
}

impl From<Broken> for Failure {
    fn from(why: Broken) -> Failure {
        match why {
            Broken::NotOffered => Failure::NoOauth,
            Broken::Unfit(message) => Failure::BadSignInServer {
                message: message.into(),
            },
            Broken::ClientNeeded => Failure::ClientIdNeeded,
            Broken::Refused(error) => Failure::SignInRefused { error },
            Broken::Lost(lost) => lost.into(),
        }
    }
}

impl From<Ended> for Failure {
    fn from(why: Ended) -> Failure {
        match why {
            Ended::Late => Failure::TimedOut,
            Ended::Cancelled => Failure::Cancelled,
            Ended::Failed(message) => Failure::NoBrowser { message },
        }
    }
}

impl From<Without> for Failure {
    fn from(why: Without) -> Failure {
        match why {
            Without::Expired | Without::Moved => Failure::AuthExpired,
            Without::Closed(message) => Failure::KeychainUnavailable { message },
            Without::Offline(message) => Failure::Offline { message },
        }
    }
}

/// How the user signs in.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SignIn {
    /// With an access token of the server.
    Token { token: Secret },
    /// In the browser. The client id is one the user got from who runs the sign-in server;
    /// without one the app uses the one it has, or registers itself.
    Oauth {
        #[serde(default)]
        client_id: Option<String>,
    },
}

/// How far a server's sign-in goes, as the screens show it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SignedIn {
    Yes,
    /// It ended, and the user has to sign in again.
    Expired,
    /// The user signed out.
    SignedOut,
    /// The system's store of secrets did not say.
    KeychainUnavailable,
}

/// A registered server, as the screens get it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Row {
    pub id: String,
    pub label: String,
    pub base_url: String,
    /// What a user enters in an AI app the app cannot connect.
    pub mcp_url: String,
    pub host: String,
    /// The host's name in its own script, where that is another one.
    pub host_in_script: Option<String>,
    pub auth: Auth,
    /// Who the sign-in is with, and the client the app is there. Who runs the server names
    /// the two to let the app in.
    pub issuer: Option<String>,
    pub client_id: Option<String>,
    pub api: Api,
    pub server_version: Option<String>,
    pub signed_in: SignedIn,
    /// Where the sign-in is kept; None when there is none.
    pub kept: Option<Kept>,
    /// Seconds since 1970.
    pub added_at: u64,
    pub checked_at: u64,
}

/// What is found at an address before anything is sent there but the question.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Probed {
    pub base_url: String,
    pub host: String,
    pub host_in_script: Option<String>,
    /// The way to sign in to offer first.
    pub sign_in: Auth,
    /// Who the sign-in in the browser is with.
    pub issuer: Option<String>,
    /// That needs a client id from the user.
    pub client_id_needed: bool,
}

/// Opens the system's browser at a page.
pub type Browser<'a> = &'a dyn Fn(&str) -> Result<(), String>;

/// All that is needed of this computer for remote servers.
pub struct Remotes {
    list: List,
    credentials: Credentials,
    net: Net,
    waiting: Waiting,
}

impl Remotes {
    /// The app's own. `helper` is this copy of the app.
    pub fn of_the_app(home: &Path, helper: PathBuf) -> Remotes {
        let net = Net::of_this_computer();
        Remotes::with(home, helper, Keeper::of_the_app(), net)
    }

    fn with(home: &Path, helper: PathBuf, keeper: Keeper, net: Net) -> Remotes {
        Remotes {
            list: List::new(home, helper),
            credentials: Credentials {
                keeper,
                folder: list::folder(home),
            },
            net,
            waiting: Waiting::default(),
        }
    }

    /// As the app starts: has the list name this copy of the app.
    pub fn start(&self) {
        if let Err(Unusable(why)) = self.list.name_the_helper() {
            eprintln!("the list of remote servers was not renewed: {why}");
        }
    }

    fn named(&self, id: &str) -> Result<Remote, Failure> {
        self.list.find(id)?.ok_or(Failure::UnknownRemote)
    }

    fn turn(&self, id: &str) -> Result<Turn, Failure> {
        let until = Instant::now() + TOKEN_LIMIT;
        Ok(self.credentials.turn(id, until)?)
    }

    pub fn rows(&self) -> Result<Vec<Row>, Failure> {
        let all = self.list.all()?;
        Ok(all.into_iter().map(|remote| self.row(remote)).collect())
    }

    fn row(&self, remote: Remote) -> Row {
        let found = self.credentials.read(&remote.id);
        let (signed_in, kept) = match &found {
            Ok(Some((credential, kept))) => {
                let good = credential.bound == remote.base_url && credential.lasts();
                let good = if good {
                    SignedIn::Yes
                } else {
                    SignedIn::Expired
                };
                (good, Some(*kept))
            }
            Ok(None) if remote.signed_out => (SignedIn::SignedOut, None),
            Ok(None) => (SignedIn::Expired, None),
            Err(_) => (SignedIn::KeychainUnavailable, None),
        };
        let address = remote.address();
        let (issuer, client_id) = remote
            .oauth
            .filter(|_| remote.auth == Auth::Oauth)
            .map(|oauth| (oauth.issuer, oauth.client_id))
            .unzip();
        Row {
            mcp_url: address.as_ref().map(Address::mcp).unwrap_or_default(),
            host: address.as_ref().map(Address::host).unwrap_or_default(),
            host_in_script: address.as_ref().and_then(Address::host_in_script),
            id: remote.id,
            label: remote.label,
            base_url: remote.base_url,
            auth: remote.auth,
            issuer,
            client_id,
            api: remote.api,
            server_version: remote.server_version,
            signed_in,
            kept,
            added_at: remote.added_at,
            checked_at: remote.checked_at,
        }
    }

    /// The address a user entered, when no registered server has it.
    fn new_address(&self, url: &str) -> Result<Address, Failure> {
        let address = Address::parse(url).map_err(|why| Failure::BadAddress { why })?;
        let mut all = self.list.all()?.into_iter();
        match all.find(|remote| remote.base_url == address.as_str()) {
            Some(remote) => Err(Failure::Duplicate { id: remote.id }),
            None => Ok(address),
        }
    }

    /// Looks at what a user entered, without a token.
    pub fn probe(&self, url: &str) -> Result<Probed, Failure> {
        let address = self.new_address(url)?;
        let offer = self.offer(&address);
        let offer = match offer {
            Ok(offer) => Some(offer),
            // The server can still be signed in to by a token.
            Err(Failure::NoOauth | Failure::BadSignInServer { .. }) => None,
            Err(why) => return Err(why),
        };
        Ok(Probed {
            base_url: address.as_str().to_owned(),
            host: address.host(),
            host_in_script: address.host_in_script(),
            sign_in: offer.as_ref().map_or(Auth::Token, |_| Auth::Oauth),
            client_id_needed: offer.as_ref().is_some_and(|o| o.register.is_none()),
            issuer: offer.map(|offer| offer.issuer),
        })
    }

    fn offer(&self, address: &Address) -> Result<Offer, Failure> {
        let challenges = look::challenges(&self.net, address)?;
        // One that answers anyone has nobody sign in.
        let challenges = challenges.ok_or(Failure::NoOauth)?;
        Ok(oauth::offered(&self.net, address, &challenges)?)
    }

    /// Registers a server, once the user is signed in to it.
    pub fn add(
        &self,
        url: &str,
        label: &str,
        sign_in: &SignIn,
        browser: Browser,
    ) -> Result<Row, Failure> {
        let address = self.new_address(url)?;
        let label = Some(label.trim()).filter(|label| !label.is_empty());
        let label = label.map_or_else(|| address.host(), str::to_owned);
        let (credential, oauth) = self.signed(&address, None, sign_in, browser)?;
        let looked = self.looked(&address, &credential)?;
        let added = self.keep(&address, label, &credential, oauth, looked);
        added.inspect_err(|_| revoke(&self.net, &credential))
    }

    /// Notes a server the user is signed in to, and keeps the sign-in.
    fn keep(
        &self,
        address: &Address,
        label: String,
        credential: &Credential,
        oauth: Option<Oauth>,
        looked: Looked,
    ) -> Result<Row, Failure> {
        // Another window can have registered it while the user signed in.
        self.new_address(address.as_str())?;
        let id = self.new_id()?;
        let turn = self.turn(&id)?;
        let kept = self.credentials.write(&id, credential, &turn)?;
        let now = now();
        let remote = Remote {
            id: id.clone(),
            label,
            base_url: address.as_str().to_owned(),
            auth: auth_of(credential),
            oauth,
            api: looked.api,
            server_version: looked.version,
            signed_out: false,
            session_only: kept == Kept::Session,
            added_at: now,
            checked_at: now,
        };
        if let Err(why) = self.list.change(|all| all.push(remote.clone())) {
            // A sign-in no list names would stay for good.
            let _ = self.credentials.delete(&id, false, &turn);
            return Err(why.into());
        }
        Ok(self.row(remote))
    }

    /// Signs in again to a server that is registered.
    pub fn sign_in(&self, id: &str, sign_in: &SignIn, browser: Browser) -> Result<Row, Failure> {
        let remote = self.named(id)?;
        let address = remote.address().ok_or(Failure::BadAddress {
            why: address::Wrong::Unreadable,
        })?;
        let (credential, oauth) = self.signed(&address, remote.oauth, sign_in, browser)?;
        let looked = self.looked(&address, &credential)?;
        let turn = self.turn(id)?;
        let kept = self.credentials.write(id, &credential, &turn)?;
        self.changed(id, |remote| {
            remote.auth = auth_of(&credential);
            // With a token the client of before is kept, for a later sign-in in the browser.
            remote.oauth = oauth.or(remote.oauth.take());
            remote.signed_out = false;
            remote.session_only = kept == Kept::Session;
            found(remote, looked);
        })
    }

    /// The sign-in of the user at `address`; `known` is what the last one there was with.
    fn signed(
        &self,
        address: &Address,
        known: Option<Oauth>,
        sign_in: &SignIn,
        browser: Browser,
    ) -> Result<(Credential, Option<Oauth>), Failure> {
        let bound = address.as_str().to_owned();
        let entered = match sign_in {
            SignIn::Token { token } => {
                let token = token.entered().ok_or(Failure::BadToken)?;
                let kind = Kind::Token(token);
                return Ok((Credential { bound, kind }, None));
            }
            SignIn::Oauth { client_id } => client_id.as_deref().map(str::trim),
        };
        let cancelled = self.waiting.begin();
        let offer = self.offer(address)?;
        let known = known.filter(|known| known.issuer == offer.issuer);
        let port = Port::open(known.as_ref().map(|known| known.port))?;
        // The one of before stays the one that who runs the server has let in.
        let client_id = match entered.filter(|entered| !entered.is_empty()) {
            Some(entered) => entered.to_owned(),
            None => match known {
                Some(known) => known.client_id,
                None => oauth::register(&self.net, &offer, &port.back())?,
            },
        };
        let request = Request::new(port.back(), client_id.clone());
        let oauth = Oauth {
            issuer: offer.issuer.clone(),
            client_id,
            port: port.number,
        };
        let page = request.page(&offer);
        browser(page.as_str()).map_err(|message| Failure::NoBrowser { message })?;
        let back = self.back(port, &request, &offer, &cancelled)?;
        let tokens = request.exchange(&self.net, &offer, &back)?;
        let kind = Kind::Oauth(tokens);
        Ok((Credential { bound, kind }, Some(oauth)))
    }

    /// The code the browser comes back with.
    fn back(
        &self,
        port: Port,
        request: &Request,
        offer: &Offer,
        cancelled: &AtomicBool,
    ) -> Result<Secret, Failure> {
        let (issuer, named) = (&offer.issuer, offer.names_itself);
        match port.wait(&request.state, issuer, named, callback::LIMIT, cancelled)? {
            Back::Code(code) => Ok(code),
            Back::Refused(error) => Err(Failure::SignInRefused { error }),
        }
    }

    /// Ends a sign-in in the browser that is waited for.
    pub fn cancel(&self) {
        self.waiting.cancel();
    }

    /// What the server is, to one who just signed in. A sign-in it does not take is ended.
    fn looked(&self, address: &Address, credential: &Credential) -> Result<Looked, Failure> {
        let token = match &credential.kind {
            Kind::Token(token) => token,
            Kind::Oauth(tokens) => &tokens.access,
        };
        look::look(&self.net, address, token).map_err(|why| {
            revoke(&self.net, credential);
            why.into()
        })
    }

    /// Changes the entry of a server, and gives its row as it is then.
    fn changed(&self, id: &str, change: impl FnOnce(&mut Remote)) -> Result<Row, Failure> {
        let remote = self.list.change(|all| {
            let remote = all.iter_mut().find(|remote| remote.id == id)?;
            change(remote);
            Some(remote.clone())
        })?;
        Ok(self.row(remote.ok_or(Failure::UnknownRemote)?))
    }

    fn new_id(&self) -> Result<String, Failure> {
        let all = self.list.all()?;
        loop {
            let mut bytes = [0u8; 4];
            getrandom::fill(&mut bytes).expect("the system gives random bytes");
            let id = format!("r_{:08x}", u32::from_be_bytes(bytes));
            if all.iter().all(|remote| remote.id != id) {
                return Ok(id);
            }
        }
    }

    /// Looks at a server again, as after it was updated.
    pub fn check(&self, id: &str) -> Result<Row, Failure> {
        let remote = self.named(id)?;
        let address = remote.address().ok_or(Failure::AuthExpired)?;
        let looked = self.with_token(id, &address, |token| {
            match look::look(&self.net, &address, token) {
                Err(Unknown::Refused) => Ok(None),
                looked => looked.map(Some).map_err(Failure::from),
            }
        })?;
        self.changed(id, |remote| found(remote, looked))
    }

    /// Does `ask` with a token for the server, and once more with another one when the server
    /// refused the first, which `ask` tells by None.
    fn with_token<T, E: From<Without>>(
        &self,
        id: &str,
        address: &Address,
        ask: impl Fn(&Secret) -> Result<Option<T>, E>,
    ) -> Result<T, E> {
        let until = || Instant::now() + TOKEN_LIMIT;
        let token = |want| {
            self.credentials
                .token(&self.net, id, address, want, until())
        };
        let first = token(Want::Good)?;
        if let Some(done) = ask(&first)? {
            return Ok(done);
        }
        let second = token(Want::After(&first))?;
        ask(&second)?.ok_or_else(|| Without::Expired.into())
    }

    /// GETs `/api/v1/<route>` of a registered server.
    pub fn get(&self, id: &str, route: &str, query: &[(String, String)]) -> Result<Json, ApiError> {
        if !READS.contains(&route) {
            return Err(local_only());
        }
        let unknown = |message: &str| ApiError::UnknownRemote {
            message: message.into(),
        };
        let remote = self.list.find(id).map_err(|Unusable(why)| unknown(&why))?;
        let remote = remote.ok_or_else(|| unknown("no remote server is registered by that id"))?;
        if remote.api == Api::Legacy {
            return Err(look::legacy(remote.server_version));
        }
        let address = remote.address().ok_or(Without::Moved)?;
        let query = query_text(query);
        self.with_token(id, &address, |token| {
            let (net, wait) = (&self.net, patience(route));
            let answer = look::read(net, &address, route, &query, Some(token), wait);
            let answer = answer.map_err(|lost| match lost {
                Lost::Offline(message) | Lost::Untrusted(message) => {
                    ApiError::Unreachable { message }
                }
            })?;
            if answer.status == 401 {
                return Ok(None);
            }
            look::told(&answer, remote.server_version.clone(), token).map(Some)
        })
    }

    /// Ends the sign-in to a server, which stays registered.
    pub fn sign_out(&self, id: &str) -> Result<Row, Failure> {
        let remote = self.named(id)?;
        let turn = self.turn(id)?;
        let ended = self.end(&remote, &turn)?;
        drop(turn);
        let row = self.changed(id, |remote| {
            remote.signed_out = true;
            remote.session_only = false;
        });
        self.revoked(ended);
        row
    }

    /// Takes a server out of the list, and its sign-in away.
    pub fn remove(&self, id: &str) -> Result<(), Failure> {
        let remote = self.named(id)?;
        let turn = self.turn(id)?;
        // First: were the list changed first, a sign-in that stays would be nobody's.
        let ended = self.end(&remote, &turn)?;
        self.list.change(|all| all.retain(|one| one.id != id))?;
        self.credentials.forget(id, turn);
        self.revoked(ended);
        Ok(())
    }

    /// Takes a sign-in away, and gives what it was.
    fn end(&self, remote: &Remote, turn: &Turn) -> Result<Option<Credential>, Failure> {
        let kept = self.credentials.read(&remote.id).ok().flatten();
        self.credentials
            .delete(&remote.id, remote.session_only, turn)?;
        Ok(kept.map(|(credential, _)| credential))
    }

    /// Tells the sign-in server of a sign-in that is over.
    fn revoked(&self, ended: Option<Credential>) {
        if let Some(credential) = ended {
            revoke(&self.net, &credential);
        }
    }
}

fn auth_of(credential: &Credential) -> Auth {
    match credential.kind {
        Kind::Token(_) => Auth::Token,
        Kind::Oauth(_) => Auth::Oauth,
    }
}

/// Notes what a look at the server found.
fn found(remote: &mut Remote, looked: Looked) {
    remote.api = looked.api;
    remote.server_version = looked.version;
    remote.checked_at = now();
}

impl From<Without> for ApiError {
    fn from(why: Without) -> ApiError {
        match why {
            Without::Expired | Without::Moved => ApiError::AuthExpired {
                message: "the sign-in to the server ended".into(),
            },
            Without::Closed(message) => ApiError::KeychainUnavailable { message },
            Without::Offline(message) => ApiError::Unreachable { message },
        }
    }
}

#[cfg(test)]
mod standin;
#[cfg(test)]
mod tests;
