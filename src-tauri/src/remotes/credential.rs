//! A sign-in to one server, as the system's store of secrets keeps it, and the token that
//! comes of it.
//!
//! A sign-in belongs to the address it was made at, which is kept with it ([`bound`]). Before
//! any use the two are compared, so a list that another program changed takes no token to
//! another server. What a renewal needs, the address the refresh token goes to among it, is
//! kept with it too and taken from nowhere else.
//!
//! A refresh token is good for one use, by the rule of many sign-in servers, and one that is
//! used again can end the whole sign-in. The app and any number of helpers renew the same
//! one, so a renewal is made under a lock that holds between processes, in this order: take
//! the lock, read what is kept now, use it if someone renewed it meanwhile, else ask, keep
//! what came, and only then use it.
//!
//! [`bound`]: Credential::bound

use std::fs::{self, File, OpenOptions, TryLockError};
use std::io;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use super::address::Address;
use super::net::{Answer, Ask, Body, Lost, Net};
use super::secret::Secret;
use super::vault::{Closed, Keeper, Kept};
use crate::connections::write::make_folder;

/// A token is renewed this long before it ends, so that it does not end on its way.
const BEFORE_IT_ENDS: u64 = 30;
/// A helper that is told that the server refused a token is not told which: one renewed so
/// lately was renewed for the same refusal, by the app or another helper.
const JUST_RENEWED: u64 = 20;
/// How long the server that signs users in has for a renewal.
const RENEWAL_LIMIT: Duration = Duration::from_secs(10);
/// A renewal that cannot be waited for to its end is not begun: its answer has the one new
/// refresh token there is.
const LEAST: Duration = Duration::from_secs(3);
/// No answer of such a server is near this.
pub const MOST: usize = 256 * 1024;

const LOOK_EVERY: Duration = Duration::from_millis(50);

pub fn now() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |since| since.as_secs())
}

/// What the user signed in with. It holds secrets, and so cannot be printed.
#[derive(Clone)]
pub enum Kind {
    /// An access token the user entered, which cannot be renewed.
    Token(Secret),
    Oauth(Tokens),
}

/// The tokens of a sign-in in the browser, and what their renewal needs.
#[derive(Clone)]
pub struct Tokens {
    pub access: Secret,
    /// None when the server did not say: it is then good until it is refused.
    pub expires_at: Option<u64>,
    pub refresh: Option<Secret>,
    pub renewed_at: u64,
    pub client: Client,
}

/// Where and as whom tokens are asked for.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Client {
    pub token_endpoint: String,
    pub revocation_endpoint: Option<String>,
    pub client_id: String,
    /// The server the tokens are for, by the name it has at the sign-in server.
    pub resource: String,
}

#[derive(Clone)]
pub struct Credential {
    /// The address the sign-in was made at.
    pub bound: String,
    pub kind: Kind,
}

/// The form a sign-in has in the system's store. It is made only to be stored.
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Stored {
    Token {
        bound_base_url: String,
        access_token: String,
    },
    Oauth {
        bound_base_url: String,
        access_token: String,
        expires_at: Option<u64>,
        refresh_token: Option<String>,
        renewed_at: u64,
        #[serde(flatten)]
        client: Client,
    },
}

impl Credential {
    fn stored(&self) -> Secret {
        let bound_base_url = self.bound.clone();
        let text = |secret: &Secret| secret.expose().to_owned();
        let stored = match &self.kind {
            Kind::Token(token) => Stored::Token {
                bound_base_url,
                access_token: text(token),
            },
            Kind::Oauth(tokens) => Stored::Oauth {
                bound_base_url,
                access_token: text(&tokens.access),
                expires_at: tokens.expires_at,
                refresh_token: tokens.refresh.as_ref().map(text),
                renewed_at: tokens.renewed_at,
                client: tokens.client.clone(),
            },
        };
        Secret::new(serde_json::to_string(&stored).expect("texts and numbers are JSON"))
    }

    /// None when it is not one of the app's.
    fn of(stored: &Secret) -> Option<Credential> {
        Some(match serde_json::from_str(stored.expose()).ok()? {
            Stored::Token {
                bound_base_url,
                access_token,
            } => Credential {
                bound: bound_base_url,
                kind: Kind::Token(Secret::new(access_token)),
            },
            Stored::Oauth {
                bound_base_url,
                access_token,
                expires_at,
                refresh_token,
                renewed_at,
                client,
            } => Credential {
                bound: bound_base_url,
                kind: Kind::Oauth(Tokens {
                    access: Secret::new(access_token),
                    expires_at,
                    refresh: refresh_token.map(Secret::new),
                    renewed_at,
                    client,
                }),
            },
        })
    }

    /// Whether it can give a token without the user, as far as is known here.
    pub fn lasts(&self) -> bool {
        match &self.kind {
            Kind::Token(_) => true,
            Kind::Oauth(tokens) => tokens.refresh.is_some() || tokens.good(now()),
        }
    }
}

impl Tokens {
    fn good(&self, now: u64) -> bool {
        self.expires_at
            .is_none_or(|ends| ends > now + BEFORE_IT_ENDS)
    }

    /// The tokens an answer of the sign-in server gives, asked for at `now`; None when it is
    /// no such answer. One without a refresh token leaves the one that was used.
    pub fn in_answer(answer: &Json, client: Client, used: Option<Secret>) -> Option<Tokens> {
        let text = |name: &str| answer.get(name)?.as_str().filter(|text| !text.is_empty());
        if !text("token_type")?.eq_ignore_ascii_case("bearer") {
            return None;
        }
        let now = now();
        // Some servers write the number as text.
        let lasts = answer.get("expires_in");
        let lasts = lasts.and_then(|n| n.as_u64().or_else(|| n.as_str()?.parse().ok()));
        Some(Tokens {
            access: Secret::new(text("access_token")?).entered()?,
            expires_at: lasts.map(|lasts| now.saturating_add(lasts)),
            refresh: text("refresh_token").map(Secret::new).or(used),
            renewed_at: now,
            client,
        })
    }
}

/// Which token is wanted.
#[derive(Clone, Copy)]
pub enum Want<'a> {
    /// One that has not ended.
    Good,
    /// Another one than this, which the server refused.
    After(&'a Secret),
    /// Another one than the server refused, which is not known here.
    Another,
}

/// Why there is no token.
#[derive(Debug, PartialEq)]
pub enum Without {
    /// The user has to sign in again: there is no sign-in, or it ended.
    Expired,
    /// The sign-in was made at another address than the list has for the server.
    Moved,
    /// The system's store of secrets cannot be used.
    Closed(String),
    /// The sign-in may be good, and could not be renewed now.
    Offline(String),
}

impl From<Closed> for Without {
    fn from(Closed(why): Closed) -> Without {
        Without::Closed(why)
    }
}

/// The sign-ins kept, by the servers' ids.
pub struct Credentials {
    pub keeper: Keeper,
    /// Where the locks are: CPersona's folder of the user.
    pub folder: PathBuf,
}

/// The turn to change one server's sign-in, given up when this is dropped or the process
/// ends.
pub struct Turn {
    _locked: File,
}

/// What a sign-in is kept under.
fn name(id: &str) -> String {
    format!("remote:{id}")
}

impl Credentials {
    fn lock_file(&self, id: &str) -> PathBuf {
        self.folder.join(format!("remote-{id}.lock"))
    }

    /// Waits until `until` for the turn to change the sign-in to `id`.
    pub fn turn(&self, id: &str, until: Instant) -> Result<Turn, Without> {
        let failed = |e: io::Error| Without::Offline(format!("the sign-in cannot be locked: {e}"));
        make_folder(&self.folder).map_err(failed)?;
        let file = open_lock(&self.lock_file(id)).map_err(failed)?;
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(Turn { _locked: file }),
                Err(TryLockError::Error(e)) => return Err(failed(e)),
                Err(TryLockError::WouldBlock) if Instant::now() >= until => {
                    return Err(Without::Offline("another renewal did not end".into()));
                }
                Err(TryLockError::WouldBlock) => thread::sleep(LOOK_EVERY),
            }
        }
    }

    pub fn read(&self, id: &str) -> Result<Option<(Credential, Kept)>, Closed> {
        let read = self.keeper.read(&name(id))?;
        Ok(read.and_then(|(stored, kept)| Some((Credential::of(&stored)?, kept))))
    }

    /// Keeps a sign-in. `_turn` is that server's.
    pub fn write(&self, id: &str, credential: &Credential, _turn: &Turn) -> Result<Kept, Closed> {
        let (name, stored) = (name(id), credential.stored());
        // Once more: what is kept here may be the only refresh token that still works.
        self.keeper
            .write(&name, &stored)
            .or_else(|_| self.keeper.write(&name, &stored))
    }

    pub fn delete(&self, id: &str, only_here: bool, _turn: &Turn) -> Result<(), Closed> {
        self.keeper.delete(&name(id), only_here)
    }

    /// Takes the lock's file away with the server it is for. Whoever waits for it finds no
    /// sign-in.
    pub fn forget(&self, id: &str, turn: Turn) {
        drop(turn);
        let _ = fs::remove_file(self.lock_file(id));
    }

    /// The sign-in to `id`, if it was made at `address`.
    fn at(&self, id: &str, address: &Address) -> Result<Credential, Without> {
        let (credential, _) = self.read(id)?.ok_or(Without::Expired)?;
        match credential.bound == address.as_str() {
            true => Ok(credential),
            false => Err(Without::Moved),
        }
    }

    /// A token for the server `id`, which is at `address`. It is renewed over `net` where
    /// that is needed. Ends by `until`.
    pub fn token(
        &self,
        net: &Net,
        id: &str,
        address: &Address,
        want: Want,
        until: Instant,
    ) -> Result<Secret, Without> {
        let found = self.at(id, address)?;
        if let Some(token) = at_hand(&found, want)? {
            return Ok(token);
        }
        let turn = self.turn(id, until)?;
        // Another process can have renewed it, and the user signed in again or out, while
        // the turn was waited for.
        let found = self.at(id, address)?;
        if let Some(token) = at_hand(&found, want)? {
            return Ok(token);
        }
        let Kind::Oauth(tokens) = &found.kind else {
            return Err(Without::Expired);
        };
        match renewed(net, tokens, until) {
            Ok(tokens) => {
                let token = tokens.access.clone();
                let credential = Credential {
                    bound: found.bound,
                    kind: Kind::Oauth(tokens),
                };
                self.write(id, &credential, &turn)?;
                Ok(token)
            }
            Err(Without::Expired) => {
                // It would be refused each time, and some servers take a second use of a
                // refresh token for a theft. One that cannot be deleted is only that.
                let _ = self.delete(id, false, &turn);
                Err(Without::Expired)
            }
            Err(why) => Err(why),
        }
    }
}

/// The token a sign-in has for `want` as it is; None when it has to be renewed first.
fn at_hand(credential: &Credential, want: Want) -> Result<Option<Secret>, Without> {
    let tokens = match (&credential.kind, want) {
        // Another one than the server refused can have been entered since.
        (Kind::Token(token), Want::After(refused)) if token == refused => {
            return Err(Without::Expired);
        }
        (Kind::Token(token), _) => return Ok(Some(token.clone())),
        (Kind::Oauth(tokens), _) => tokens,
    };
    let now = now();
    let fits = match want {
        Want::Good => true,
        Want::After(refused) => tokens.access != *refused,
        // A clock that was set back does not make it new.
        Want::Another => now.abs_diff(tokens.renewed_at) < JUST_RENEWED,
    };
    Ok((fits && tokens.good(now)).then(|| tokens.access.clone()))
}

fn open_lock(file: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(file)
}

/// Has the sign-in server give new tokens for the refresh token of `tokens`.
fn renewed(net: &Net, tokens: &Tokens, until: Instant) -> Result<Tokens, Without> {
    let refresh = tokens.refresh.as_ref().ok_or(Without::Expired)?;
    let left = until.saturating_duration_since(Instant::now());
    if left < LEAST {
        return Err(Without::Offline("there is no time left to renew it".into()));
    }
    let client = &tokens.client;
    let answer = asked(
        net,
        &client.token_endpoint,
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh.expose()),
            ("client_id", &client.client_id),
            ("resource", &client.resource),
        ],
        left.min(RENEWAL_LIMIT),
    );
    let answer = answer.map_err(|lost| match lost {
        Lost::Offline(why) | Lost::Untrusted(why) => Without::Offline(why),
    })?;
    let said = answer.json();
    if answer.works() {
        let tokens =
            said.and_then(|said| Tokens::in_answer(&said, client.clone(), Some(refresh.clone())));
        return tokens.ok_or_else(|| Without::Offline("no token was in the answer".into()));
    }
    match refusal(&answer) {
        // The sign-in ended, or the app is not known there any more.
        Some(error)
            if ["invalid_grant", "invalid_client", "unauthorized_client"].contains(&&*error) =>
        {
            Err(Without::Expired)
        }
        _ => Err(Without::Offline(format!(
            "the sign-in server answered with HTTP {}",
            answer.status
        ))),
    }
}

/// POSTs a form to a sign-in server.
pub fn asked(
    net: &Net,
    url: &str,
    form: &[(&str, &str)],
    within: Duration,
) -> Result<Answer, Lost> {
    net.ask(&Ask {
        url,
        token: None,
        accept: "application/json",
        body: Body::Form(form),
        most: MOST,
        within,
    })
}

/// The error a sign-in server names as OAuth has it: only a word of that form, as the text
/// is another computer's.
pub fn refusal(answer: &Answer) -> Option<String> {
    if !matches!(answer.status, 400 | 401) {
        return None;
    }
    let error = answer.json()?.get("error")?.as_str()?.to_owned();
    is_error_word(&error).then_some(error)
}

pub fn is_error_word(text: &str) -> bool {
    let fits = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.');
    (1..=64).contains(&text.len()) && text.bytes().all(fits)
}

/// Tells the sign-in server that a sign-in is over. Nothing depends on it: what is kept
/// here is gone already, and a server need not offer it.
pub fn revoke(net: &Net, credential: &Credential) {
    let Kind::Oauth(tokens) = &credential.kind else {
        return;
    };
    let client = &tokens.client;
    if let Some(url) = &client.revocation_endpoint {
        let (token, hint) = match &tokens.refresh {
            Some(refresh) => (refresh, "refresh_token"),
            None => (&tokens.access, "access_token"),
        };
        let form = [
            ("token", token.expose()),
            ("token_type_hint", hint),
            ("client_id", &client.client_id),
        ];
        let _ = asked(net, url, &form, Duration::from_secs(5));
    }
}
