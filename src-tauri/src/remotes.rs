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

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use address::Address;
use callback::{Back, Ended, Port, Underway, Waiting};
use credential::{
    Credential, Credentials, Kind, Renewals, Turn, Want, Without, is_of_the_client, now, revoke,
};
use list::{Api, Auth, List, Oauth, Remote, Unusable};
use look::{Looked, Unknown};
use net::{Lost, Net};
use oauth::{Broken, Offer, Request};
use secret::Secret;
use vault::{Closed, Keeper, Kept};

use crate::connections::{self, Places};
use crate::language::Lang;
use crate::service::{ApiError, patience, query_text};

pub use list::is_id;

/// How long a token is waited for, a renewal under way elsewhere included.
const TOKEN_LIMIT: Duration = Duration::from_secs(30);

/// How long the app waits for a renewal as it ends. A sign-in server answers within a second or
/// so, and the system may end an app that takes long to.
const LAST_RENEWAL: Duration = Duration::from_secs(5);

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
            Lost::Offline(message) | Lost::Unanswered(message) => Failure::Offline { message },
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
            Without::Untrusted(message) => Failure::Untrusted { message },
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
        /// Who the user was shown that the sign-in is with ([`Probed::issuer`]). Where that is
        /// another by now, it is not made.
        #[serde(default)]
        issuer: Option<String>,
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
    /// The AI apps, by their ids, whose settings name the server, be it in one folder only:
    /// those that have no memory once it is removed, until they are connected to another.
    pub apps: Vec<&'static str>,
    /// Seconds since 1970.
    pub added_at: u64,
    pub checked_at: u64,
}

/// What came of removing a server.
#[derive(Debug, PartialEq, Serialize)]
pub struct Removed {
    pub removed: bool,
    /// As [`Row::apps`].
    pub apps: Vec<&'static str>,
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
    list: Arc<List>,
    credentials: Credentials,
    net: Net,
    waiting: Waiting,
    /// Where the AI apps' settings are.
    places: Places,
    /// The language to answer the browser in.
    lang: Box<dyn Fn() -> Lang + Send + Sync>,
}

/// How the user signs in, for as long as they want to.
struct With<'a> {
    how: &'a SignIn,
    browser: Browser<'a>,
    underway: &'a Underway,
}

impl With<'_> {
    /// The client id the user entered.
    fn entered(&self) -> Option<&str> {
        let SignIn::Oauth { client_id, .. } = self.how else {
            return None;
        };
        let entered = client_id.as_deref().map(str::trim);
        entered.filter(|entered| !entered.is_empty())
    }
}

/// A sign-in the user made, which is not kept yet.
struct Signed {
    credential: Credential,
    /// None when it is by a token.
    oauth: Option<Oauth>,
}

impl Signed {
    /// Whether it was made as `client`: the same one at the same sign-in server.
    fn is_of_the_client(&self, client: Option<&Oauth>) -> bool {
        let (Some(own), Some(client)) = (&self.oauth, client) else {
            return false;
        };
        own.issuer == client.issuer && own.client_id == client.client_id
    }
}

/// What the last sign-in to a registered server was with.
struct Known {
    oauth: Oauth,
    /// The sign-in server knows the client no more.
    gone: bool,
}

impl Remotes {
    /// The app's own. `helper` is this copy of the app, and `lang` tells the language it is in.
    pub fn of_the_app(
        home: PathBuf,
        helper: PathBuf,
        lang: impl Fn() -> Lang + Send + Sync + 'static,
    ) -> Remotes {
        let (places, net) = (Places::of_this_computer(home), Net::of_this_computer());
        Remotes {
            lang: Box::new(lang),
            ..Remotes::with(places, helper, Keeper::of_the_app(), net)
        }
    }

    fn with(places: Places, helper: PathBuf, keeper: Keeper, net: Net) -> Remotes {
        let list = Arc::new(List::new(&places.home, helper));
        Remotes {
            credentials: Credentials {
                list: keeper.holds().then(|| list.clone()),
                keeper,
                folder: list::folder(&places.home),
                renewals: Renewals::default(),
            },
            list,
            net,
            waiting: Waiting::default(),
            places,
            // Only the app has a browser opened.
            lang: Box::new(|| Lang::En),
        }
    }

    /// As the app starts: has the list name this copy of the app.
    pub fn start(&self) {
        if let Err(Unusable(why)) = self.list.name_the_helper() {
            eprintln!("the list of remote servers was not renewed: {why}");
        }
    }

    /// Before the app ends: a renewal that was sent is waited for a little, as the refresh
    /// token that works from then on is in its answer.
    pub fn end(&self) {
        self.credentials.renewals.end(LAST_RENEWAL);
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
        let apps = connections::apps_on_servers(&self.places);
        let row = |remote| self.row_with(remote, &apps);
        Ok(all.into_iter().map(row).collect())
    }

    fn row(&self, remote: Remote) -> Row {
        self.row_with(remote, &connections::apps_on_servers(&self.places))
    }

    /// `apps` are the AI apps that use registered servers.
    fn row_with(&self, remote: Remote, apps: &[OnServers]) -> Row {
        let found = self.credentials.read(&remote.id);
        if remote.session_only && matches!(found, Ok(Some((_, Kept::Keychain)))) {
            // The list could not be written when the system's store took it.
            self.credentials.mark(&remote.id, false);
        }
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
            apps: apps_on(apps, &remote.id),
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
        self.probed(&self.new_address(url)?, None)
    }

    /// Looks at a registered server, for the user to sign in to it again.
    pub fn probe_again(&self, id: &str) -> Result<Probed, Failure> {
        let remote = self.named(id)?;
        self.probed(&the_address(&remote)?, remote.oauth.as_ref())
    }

    /// `known` is what the last sign-in there was with.
    fn probed(&self, address: &Address, known: Option<&Oauth>) -> Result<Probed, Failure> {
        let offer = self.offer(address);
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
            client_id_needed: offer.as_ref().is_some_and(|offer| {
                let known = known.is_some_and(|known| known.issuer == offer.issuer);
                offer.register.is_none() && !known
            }),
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
        self.while_wanted(None, sign_in, browser, |with| {
            let address = self.new_address(url)?;
            let label = Some(label.trim()).filter(|label| !label.is_empty());
            let label = label.map_or_else(|| address.host(), str::to_owned);
            let signed = self.signed(&address, None, with)?;
            let row = self.keep(&address, label, &signed, with);
            row.inspect_err(|_| revoke(&self.net, &signed.credential))
        })
    }

    /// Has the user sign in, to the registered server `of` if it is to one, for as long as
    /// they want to: whatever a sign-in that was ended fails with, that is why.
    fn while_wanted(
        &self,
        of: Option<&str>,
        how: &SignIn,
        browser: Browser,
        signs_in: impl FnOnce(&With) -> Result<Row, Failure>,
    ) -> Result<Row, Failure> {
        let in_browser = matches!(how, SignIn::Oauth { .. });
        let underway = self.waiting.begin(of, in_browser);
        let row = signs_in(&With {
            how,
            browser,
            underway: &underway,
        });
        row.map_err(|why| match underway.is_over() {
            true => Failure::Cancelled,
            false => why,
        })
    }

    /// Notes a server the user is signed in to, and keeps the sign-in.
    fn keep(
        &self,
        address: &Address,
        label: String,
        signed: &Signed,
        with: &With,
    ) -> Result<Row, Failure> {
        let looked = self.looked(address, signed, with)?;
        let id = self.new_id()?;
        let turn = self.turn(&id)?;
        with.underway.settle()?;
        let kept = self.credentials.write(&id, &signed.credential, &turn)?;
        let now = now();
        let remote = Remote {
            id: id.clone(),
            label,
            base_url: address.as_str().to_owned(),
            auth: auth_of(&signed.credential),
            oauth: signed.oauth.clone(),
            api: looked.api,
            server_version: looked.version,
            signed_out: false,
            session_only: kept == Kept::Session,
            added_at: now,
            checked_at: now,
        };
        // It can have been registered while the user signed in.
        let there = self.list.change(|all| {
            let there = all.iter().find(|one| one.base_url == remote.base_url);
            let there = there.map(|there| there.id.clone());
            if there.is_none() {
                all.push(remote.clone());
            }
            there
        });
        let why = match there {
            Ok(None) => return Ok(self.row(remote)),
            Ok(Some(id)) => Failure::Duplicate { id },
            Err(why) => why.into(),
        };
        // A sign-in no list names would stay for good.
        let _ = self.credentials.delete(&id, &turn);
        self.credentials.forget(&id, turn);
        Err(why)
    }

    /// Signs in again to a server that is registered.
    pub fn sign_in(&self, id: &str, sign_in: &SignIn, browser: Browser) -> Result<Row, Failure> {
        self.while_wanted(Some(id), sign_in, browser, |with| {
            let remote = self.named(id)?;
            let address = the_address(&remote)?;
            let known = match remote.oauth {
                Some(oauth) => Some(Known {
                    oauth,
                    gone: self.turn(id)?.note().client_gone,
                }),
                None => None,
            };
            let signed = self.signed(&address, known, with);
            let signed = signed.inspect_err(|why| match with.entered() {
                // What was entered now is no client of the app's to forget.
                Some(_) => {}
                None => self.note_a_client_that_is_gone(id, why),
            })?;
            let row = self.keep_again(id, &address, &signed, with);
            row.inspect_err(|_| {
                if !self.has_another_of_the_client(id, &signed) {
                    revoke(&self.net, &signed.credential);
                }
            })
        })
    }

    /// Whether the server `id` has another sign-in than `new` that is of the same client, or
    /// may have one where that cannot be read. It could be ended with `new` ([`Self::revoked`]).
    fn has_another_of_the_client(&self, id: &str, new: &Signed) -> bool {
        let is_of_it = match self.list.find(id) {
            Ok(remote) => remote.is_some_and(|remote| new.is_of_the_client(remote.oauth.as_ref())),
            Err(_) => true,
        };
        is_of_it
            && match self.credentials.read(id) {
                Ok(kept) => {
                    kept.is_some_and(|(kept, _)| match (&kept.kind, &new.credential.kind) {
                        // It is the new one itself where that could not be taken away.
                        (Kind::Oauth(kept), Kind::Oauth(new)) => kept.access != new.access,
                        _ => false,
                    })
                }
                Err(_) => true,
            }
    }

    /// Notes for the next sign-in to `id` that the last one failed for the client, if it did.
    fn note_a_client_that_is_gone(&self, id: &str, why: &Failure) {
        if matches!(why, Failure::SignInRefused { error } if is_of_the_client(error))
            && let Ok(turn) = self.turn(id)
        {
            let mut note = turn.note();
            note.client_gone = true;
            turn.leave(&note);
        }
    }

    /// Keeps a new sign-in to a registered server, in the place of the one of before.
    fn keep_again(
        &self,
        id: &str,
        address: &Address,
        signed: &Signed,
        with: &With,
    ) -> Result<Row, Failure> {
        let looked = self.looked(address, signed, with)?;
        let turn = self.turn(id)?;
        with.underway.settle()?;
        let Some(remote) = self.list.find(id)? else {
            // It was removed meanwhile: nothing would ever take the sign-in away.
            self.credentials.forget(id, turn);
            return Err(Failure::UnknownRemote);
        };
        let is_of_the_client = signed.is_of_the_client(remote.oauth.as_ref());
        let note = turn.note();
        let before = self.credentials.read(id).ok().flatten();
        let before = before.map(|(credential, _)| credential);
        self.credentials.write(id, &signed.credential, &turn)?;
        // Last, as AI apps that are open ask for the sign-in once they see this written. It is
        // also when it says the same of the new one, which can be another user's.
        let noted = self.list.change_anew(|all| {
            let remote = all.iter_mut().find(|remote| remote.id == id)?;
            remote.auth = auth_of(&signed.credential);
            // With a token the client of before is kept, for a later sign-in in the browser.
            remote.oauth = signed.oauth.clone().or(remote.oauth.take());
            remote.signed_out = false;
            found(remote, looked);
            Some(remote.clone())
        });
        let why = match noted {
            Ok(Some(remote)) => {
                drop(turn);
                // The new one could end with it. Nobody has it any more, and it ends in time.
                self.revoked(before.filter(|_| !is_of_the_client));
                return Ok(self.row(remote));
            }
            Ok(None) => Failure::UnknownRemote,
            Err(why) => why.into(),
        };
        self.credentials.put_back(id, before.as_ref(), note, &turn);
        Err(why)
    }

    /// The sign-in of the user at `address`; `known` is what the last one there was with.
    fn signed(
        &self,
        address: &Address,
        known: Option<Known>,
        with: &With,
    ) -> Result<Signed, Failure> {
        let bound = address.as_str().to_owned();
        let shown = match with.how {
            SignIn::Token { token } => {
                let token = token.entered().ok_or(Failure::BadToken)?;
                let kind = Kind::Token(token);
                return Ok(Signed {
                    credential: Credential { bound, kind },
                    oauth: None,
                });
            }
            SignIn::Oauth { issuer, .. } => issuer,
        };
        let offer = self.offer(address)?;
        if shown.as_ref().is_some_and(|shown| *shown != offer.issuer) {
            return Err(Failure::BadSignInServer {
                message: "its sign-in server is another than the one that was shown".into(),
            });
        }
        let known = known.filter(|known| known.oauth.issuer == offer.issuer);
        let port = Port::open(known.as_ref().map(|known| known.oauth.port))?;
        with.underway.goes_on()?;
        let (client_id, registered) = self.client(&offer, &port, with.entered(), known)?;
        let request = Request::new(port.back(), client_id.clone());
        let oauth = Oauth {
            issuer: offer.issuer.clone(),
            client_id,
            port: port.number,
            registered,
        };
        let page = request.page(&offer);
        with.underway.goes_on()?;
        (with.browser)(page.as_str()).map_err(|message| Failure::NoBrowser { message })?;
        let code = self.back(port, &request, &offer, with.underway)?;
        with.underway.goes_on()?;
        let tokens = request.exchange(&self.net, &offer, &code)?;
        let kind = Kind::Oauth(tokens);
        Ok(Signed {
            credential: Credential { bound, kind },
            oauth: Some(oauth),
        })
    }

    /// The client the app is at the sign-in server, and whether it registered that itself.
    ///
    /// The one of before stays while it can, as who runs the server may have let it in alone.
    /// One the app registered is replaced when the sign-in server knows it no more, or when
    /// the port it was registered with is taken; one the user entered never is.
    fn client(
        &self,
        offer: &Offer,
        port: &Port,
        entered: Option<&str>,
        known: Option<Known>,
    ) -> Result<(String, bool), Failure> {
        if let Some(entered) = entered {
            let same = known.filter(|known| known.oauth.client_id == entered);
            let registered = same.is_some_and(|known| known.oauth.registered);
            return Ok((entered.to_owned(), registered));
        }
        let register = || oauth::register(&self.net, offer, &port.back());
        let Some(Known { oauth, gone }) = known else {
            return Ok((register()?, true));
        };
        if !oauth.registered || !gone && oauth.port == port.number {
            return Ok((oauth.client_id, oauth.registered));
        }
        match register() {
            Ok(id) => Ok((id, true)),
            // Many sign-in servers take any port of this computer.
            Err(Broken::ClientNeeded) if !gone => Ok((oauth.client_id, true)),
            Err(why) => Err(why.into()),
        }
    }

    /// The code the browser comes back with.
    fn back(
        &self,
        port: Port,
        request: &Request,
        offer: &Offer,
        underway: &Underway,
    ) -> Result<Secret, Failure> {
        let (issuer, named) = (&offer.issuer, offer.names_itself);
        let (state, lang) = (&request.state, (self.lang)());
        match port.wait(state, issuer, named, callback::LIMIT, underway, lang)? {
            Back::Code(code) => Ok(code),
            Back::Refused(error) => Err(Failure::SignInRefused { error }),
        }
    }

    /// Ends each sign-in that is underway, in the browser or by a token. One that waits for
    /// another computer's answer ends once that is there, and one that is being kept already
    /// is kept ([`Underway::settle`]).
    pub fn cancel(&self) {
        self.waiting.cancel();
    }

    /// What the server is, to one who just signed in. It is sent no token that says that it is
    /// for another.
    fn looked(&self, address: &Address, signed: &Signed, with: &With) -> Result<Looked, Failure> {
        with.underway.goes_on()?;
        let token = match &signed.credential.kind {
            Kind::Token(token) => token,
            Kind::Oauth(tokens) => {
                if oauth::is_for_another(&tokens.access, &tokens.client.resource) {
                    return Err(Failure::BadSignInServer {
                        message: "its sign-in server gave a token that is not for it".into(),
                    });
                }
                &tokens.access
            }
        };
        Ok(look::look(&self.net, address, token)?)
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
        if matches!(remote.api, Api::Legacy | Api::NotOpen) {
            return Err(look::without_the_api(remote.server_version));
        }
        let address = remote.address().ok_or(Without::Moved)?;
        let query = query_text(query);
        self.with_token(id, &address, |token| {
            let (net, wait) = (&self.net, patience(route));
            let answer = look::read(net, &address, route, &query, Some(token), wait);
            let answer = answer.map_err(|lost| match lost {
                Lost::Offline(message) | Lost::Unanswered(message) => {
                    ApiError::Unreachable { message }
                }
                Lost::Untrusted(message) => ApiError::Untrusted { message },
            })?;
            if answer.status == 401 {
                return Ok(None);
            }
            // It can be another than it was: put back to an older one, or shut.
            let version = || match look::version(net, &address, token) {
                Ok(version) => version,
                Err(_) => remote.server_version.clone(),
            };
            look::told(&answer, version, token).map(Some)
        })
    }

    /// Ends the sign-in to a server, which stays registered.
    pub fn sign_out(&self, id: &str) -> Result<Row, Failure> {
        self.named(id)?;
        self.waiting.end(id);
        let turn = self.turn(id)?;
        let ended = self.taken(id, &turn)?;
        drop(turn);
        let row = self.changed(id, |remote| remote.signed_out = true);
        self.revoked(ended);
        row
    }

    /// Takes a server out of the list, and its sign-in away. While AI apps use it that is done
    /// only `anyway`; else the answer names them, and nothing is changed.
    pub fn remove(&self, id: &str, anyway: bool) -> Result<Removed, Failure> {
        self.named(id)?;
        let apps = apps_on(&connections::apps_on_servers(&self.places), id);
        let removed = apps.is_empty() || anyway;
        if removed {
            self.take_out(id)?;
        }
        Ok(Removed { removed, apps })
    }

    fn take_out(&self, id: &str) -> Result<(), Failure> {
        self.waiting.end(id);
        let turn = self.turn(id)?;
        // First: were the list changed first, a sign-in that stays would be nobody's.
        let ended = self.taken(id, &turn)?;
        let out = self.list.change(|all| all.retain(|one| one.id != id));
        if out.is_ok() {
            self.credentials.forget(id, turn);
        }
        self.revoked(ended);
        Ok(out?)
    }

    /// Takes a sign-in away, and gives what it was.
    fn taken(&self, id: &str, turn: &Turn) -> Result<Option<Credential>, Failure> {
        let kept = self.credentials.read(id).ok().flatten();
        self.credentials.delete(id, turn)?;
        Ok(kept.map(|(credential, _)| credential))
    }

    /// Tells the sign-in server of a sign-in that is over. By its own rules that can end what
    /// else the user gave the same client with it (RFC 7009, section 2.1), so it is not told
    /// while the server has another sign-in of that client.
    fn revoked(&self, ended: Option<Credential>) {
        if let Some(credential) = ended {
            revoke(&self.net, &credential);
        }
    }
}

/// The AI apps on each registered server, as [`connections::apps_on_servers`] tells.
type OnServers = (&'static str, Vec<String>);

/// The AI apps among `apps` that are on the server `id`.
fn apps_on(apps: &[OnServers], id: &str) -> Vec<&'static str> {
    let on = apps.iter().filter(|(_, ids)| ids.iter().any(|on| on == id));
    on.map(|(app, _)| *app).collect()
}

fn the_address(remote: &Remote) -> Result<Address, Failure> {
    remote.address().ok_or(Failure::BadAddress {
        why: address::Wrong::Unreadable,
    })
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
            Without::Untrusted(message) => ApiError::Untrusted { message },
        }
    }
}

#[cfg(test)]
mod standin;
#[cfg(test)]
mod tests;
