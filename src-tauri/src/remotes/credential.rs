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
//! What cannot be ruled out is that the answer to a renewal is lost: the new refresh token is
//! in it alone, and the one that was sent may work no more. It is made rare, and what happens
//! then is this:
//!
//! | What happens | What is done |
//! | --- | --- |
//! | There is no time left for the answer and for keeping it | The renewal is not begun |
//! | No answer comes, as the network fails, or one that does not tell what came of the token: the server failed, or there is no token in it that can be read | Whoever has the lock next does not send the same token at once, which a server that took it would hold for a theft ([`Note::asked`]). It is sent once more later: where the server did take it, that ends the sign-in, and the user signs in again |
//! | The app ends, or the helper has to answer | The renewal is waited for ([`Renewals`]), by the app for a few seconds |
//! | The process is killed, as the relay does to a helper that did not answer in 20 seconds | As if no answer came |
//! | The system's store does not take what came | The app holds it until the store does, tries that again by itself ([`Credentials::gives_again`]), and once more as it ends. An older one that the store has stays where it has the same refresh token, as it can be renewed still, and any other is taken out. A helper has nobody to hold it for: the sign-in is lost |
//! | The app ends before the store took a sign-in of another client | The list names that client, and the store has a sign-in of the one of before. When the user then signs in as that one again, the old sign-in is given back, and some sign-in servers end the new one with it, as it is of the same client. The user signs in once more |
//!
//! The app can hold one sign-in while the system's store has another, and either can be the
//! newer one. So they are numbered ([`Credential::number`]), by the refresh token they have,
//! and the last number that was given is noted ([`Note::number`]) before anything is kept
//! under it. One with a lower number than that is out of use ([`Note::has_a_newer`]).
//!
//! | What happens | The number |
//! | --- | --- |
//! | The user signs in | The next one |
//! | The app or a helper renews it | The next one where another refresh token came, and else the same, as what the store still has is then as good |
//! | A sign-in that did not come about is taken back, and the one of before comes back | The next one again, for whatever is left of the other. One that had a lower number than was noted does not come back |
//! | The user signs out | It stays noted, for the next sign-in |
//! | The server is removed | It goes with the note. No other server gets that id |
//! | The process ends after the number was noted and before the store has the sign-in | The one in the store has a lower number. Where a renewal was made it was used, and where the user signed in they do so again |
//! | The note is gone, or cannot be read | It counts as zero, so that nothing has a lower number: of what is held and what the store has the higher one is the newer, and the next number comes after that |
//! | The store does not say what it has | What is held is the newest where it has the number that is noted, or the store is known to have none. Else nothing is renewed or written until the store says it |
//!
//! [`bound`]: Credential::bound

use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

use super::address::Address;
use super::list::List;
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
/// How long the system's store has to take what came of it.
const TO_KEEP: Duration = Duration::from_secs(3);
/// A renewal that cannot be waited for to its end is not begun: its answer has the one new
/// refresh token there is.
const LEAST: Duration = RENEWAL_LIMIT.saturating_add(TO_KEEP);
/// For how many seconds after a renewal that got no answer the same refresh token is not
/// sent again.
const UNANSWERED: u64 = 30;
/// Longer than any note is, which has spaces up to it.
const NOTE_LENGTH: usize = 200;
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
    /// Which refresh token of this server it has, counted from one; zero until it is kept.
    pub number: u64,
    pub kind: Kind,
    /// What a later version of the app keeps with it and this one does not know. It stays
    /// through a renewal, which an older copy makes where the list names that as its helper.
    pub more: Map<String, Json>,
}

/// The form a sign-in has in the system's store. It is made only to be stored.
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Stored {
    Token {
        bound_base_url: String,
        number: u64,
        access_token: String,
        #[serde(flatten)]
        more: Map<String, Json>,
    },
    Oauth {
        bound_base_url: String,
        number: u64,
        access_token: String,
        expires_at: Option<u64>,
        refresh_token: Option<String>,
        renewed_at: u64,
        #[serde(flatten)]
        client: Client,
        // Last, as it takes what the others leave.
        #[serde(flatten)]
        more: Map<String, Json>,
    },
}

impl Credential {
    fn stored(&self) -> Secret {
        let (bound_base_url, number) = (self.bound.clone(), self.number);
        let more = self.more.clone();
        let text = |secret: &Secret| secret.expose().to_owned();
        let stored = match &self.kind {
            Kind::Token(token) => Stored::Token {
                bound_base_url,
                number,
                access_token: text(token),
                more,
            },
            Kind::Oauth(tokens) => Stored::Oauth {
                bound_base_url,
                number,
                access_token: text(&tokens.access),
                expires_at: tokens.expires_at,
                refresh_token: tokens.refresh.as_ref().map(text),
                renewed_at: tokens.renewed_at,
                client: tokens.client.clone(),
                more,
            },
        };
        Secret::new(serde_json::to_string(&stored).expect("texts and numbers are JSON"))
    }

    /// None when it is not one of the app's.
    fn of(stored: &Secret) -> Option<Credential> {
        Some(match serde_json::from_str(stored.expose()).ok()? {
            Stored::Token {
                bound_base_url,
                number,
                access_token,
                more,
            } => Credential {
                bound: bound_base_url,
                number,
                kind: Kind::Token(Secret::new(access_token)),
                more,
            },
            Stored::Oauth {
                bound_base_url,
                number,
                access_token,
                expires_at,
                refresh_token,
                renewed_at,
                client,
                more,
            } => Credential {
                bound: bound_base_url,
                number,
                kind: Kind::Oauth(Tokens {
                    access: Secret::new(access_token),
                    expires_at,
                    refresh: refresh_token.map(Secret::new),
                    renewed_at,
                    client,
                }),
                more,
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
    /// Whether the access token is to be used. One that no other can follow is used to its end.
    fn good(&self, now: u64) -> bool {
        let before = self.refresh.as_ref().map_or(0, |_| BEFORE_IT_ENDS);
        self.expires_at.is_none_or(|ends| ends > now + before)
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
    /// The same, as the system does not trust the sign-in server's certificate.
    Untrusted(String),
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
    /// Where it is noted which sign-ins the system's store does not have
    /// ([`super::list::Remote::session_only`]); None in the helper, as the app alone writes
    /// that.
    pub list: Option<Arc<List>>,
    pub renewals: Renewals,
}

/// The turn to change one server's sign-in, given up when this is dropped or the process
/// ends.
pub struct Turn {
    locked: File,
}

/// What the one who had the turn leaves for the next, in the lock's file. It has no secret. Unlike
/// all else that is kept, it is written without what this version does not know: it can be gone
/// at any time, so nothing that has to last may be noted here, nor by a later version. That has
/// its place with the sign-in ([`Credential::more`]) or in the list ([`super::list::Remote::more`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Note {
    /// The last number that a sign-in was given ([`Credential::number`]).
    pub number: u64,
    /// When the refresh token that is kept was sent, if no answer came to that.
    asked: Option<u64>,
    /// The sign-in server knows the client no more.
    pub client_gone: bool,
    /// The user did not come back from the last page that was opened with the client: they
    /// can have closed it, or the sign-in server knows the client no more and told them alone.
    pub not_back: bool,
}

impl Note {
    /// Whether another refresh token came after the one of `credential`, or another sign-in took
    /// its place. It is not renewed then, and where the system's store has it nobody is given
    /// its access token either, which can be another user's.
    fn has_a_newer(&self, credential: &Credential) -> bool {
        credential.number < self.number
    }

    /// The number that comes after all that were given, of which `before` has one: it tells
    /// where the note was gone.
    fn next(&self, before: Option<&Credential>) -> u64 {
        self.number.max(before.map_or(0, |before| before.number)) + 1
    }
}

impl Turn {
    /// One that cannot be read says nothing.
    pub fn note(&self) -> Note {
        let mut text = String::new();
        let mut file = &self.locked;
        let read = file.rewind().and_then(|()| file.read_to_string(&mut text));
        let note = read.ok().and_then(|_| serde_json::from_str(&text).ok());
        note.unwrap_or_default()
    }

    /// Nothing is done where it cannot be written: what it tells of is rare, and the sign-in
    /// itself does not depend on it.
    pub fn leave(&self, note: &Note) {
        let text = serde_json::to_string(note).expect("numbers are JSON");
        // In one write over what is there, which is of the same length: were that taken away
        // first, a process that is ended in between would leave no note at all.
        let text = format!("{text:<NOTE_LENGTH$}");
        let mut file = &self.locked;
        let wrote = file.rewind().and_then(|()| file.write_all(text.as_bytes()));
        // Without a note the newest is looked for in all places. With an old one, one that is
        // used up can be taken for the newest.
        let length = wrote.map_or(0, |()| text.len());
        let _ = file.set_len(length as u64);
    }
}

/// The renewals this process makes now, from before they are sent until what came is kept.
#[derive(Default)]
pub struct Renewals {
    underway: Mutex<Underway>,
    ended: Condvar,
}

#[derive(Default)]
struct Underway {
    count: usize,
    /// The process ends, and begins none.
    over: bool,
}

struct Renewal<'a>(&'a Renewals);

impl Drop for Renewal<'_> {
    fn drop(&mut self) {
        self.0.underway.lock().unwrap().count -= 1;
        self.0.ended.notify_all();
    }
}

impl Renewals {
    /// None once the process ends.
    fn begin(&self) -> Option<Renewal<'_>> {
        let mut underway = self.underway.lock().unwrap();
        if underway.over {
            return None;
        }
        underway.count += 1;
        Some(Renewal(self))
    }

    /// Before the process ends: has no more begin, and waits up to `most` for those underway.
    pub fn end(&self, most: Duration) {
        let mut underway = self.underway.lock().unwrap();
        underway.over = true;
        let some = |underway: &mut Underway| underway.count > 0;
        drop(self.ended.wait_timeout_while(underway, most, some));
    }
}

/// What a sign-in is kept under.
fn name(id: &str) -> String {
    format!("{KEPT_AS}{id}")
}

const KEPT_AS: &str = "remote:";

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
                Ok(()) => return Ok(Turn { locked: file }),
                Err(TryLockError::Error(e)) => return Err(failed(e)),
                Err(TryLockError::WouldBlock) if Instant::now() >= until => {
                    return Err(Without::Offline("another renewal did not end".into()));
                }
                Err(TryLockError::WouldBlock) => thread::sleep(LOOK_EVERY),
            }
        }
    }

    /// What is noted, read without the turn. None where nothing is that can be read, as on
    /// Windows for as long as another has the turn.
    fn noted(&self, id: &str) -> Option<Note> {
        let text = fs::read_to_string(self.lock_file(id)).ok()?;
        serde_json::from_str(&text).ok()
    }

    /// Whether `stored`, the sign-in to `id` that the system's store has, is out of use, so that
    /// the user has to sign in again. It is not while a process has the turn, as that can be
    /// about to give the store the one that is noted.
    pub fn is_out_of_use(&self, id: &str, stored: &Credential) -> bool {
        if self.noted(id).is_none_or(|note| !note.has_a_newer(stored)) {
            return false;
        }
        let Ok(turn) = self.turn(id, Instant::now()) else {
            return false;
        };
        // It can have been given that one since.
        let note = turn.note();
        matches!(self.newest(id, note), Ok(Some((newest, _))) if note.has_a_newer(&newest))
    }

    /// The sign-in to `id` as it is kept.
    pub fn read(&self, id: &str) -> Result<Option<(Credential, Kept)>, Closed> {
        let read = self.keeper.read(&name(id))?;
        Ok(read.and_then(|(stored, kept)| Some((Credential::of(&stored)?, kept))))
    }

    /// Gives the system's store what it did not take, now and then until it does, for as long
    /// as the app runs. In a thread of its own, as the store can ask the user and take minutes
    /// for its answer: what is held here is read at once meanwhile, and only a change of that
    /// sign-in waits.
    pub fn gives_again(&self) {
        while let Some(due) = self.keeper.due() {
            for name in due {
                // Who has the turn writes it anyway.
                self.give(&name, Instant::now());
            }
        }
    }

    /// Gives the system's store what is held here under `name`, if that is still so once there
    /// is the turn, which is waited for until `until`: none is written over a newer one, or
    /// after it was taken away.
    pub fn give(&self, name: &str, until: Instant) {
        let Some(id) = name.strip_prefix(KEPT_AS) else {
            return;
        };
        let Ok(turn) = self.turn(id, until) else {
            return;
        };
        let note = turn.note();
        match self.newest(id, note) {
            Ok(Some((credential, Kept::Session))) if !note.has_a_newer(&credential) => {
                let _ = self.keep(id, &credential, &turn, note);
            }
            // It can have had the user asked all the same, as where it is locked.
            _ => self.keeper.waits_longer(name),
        }
    }

    /// Before the app ends: gives the system's store all that it did not take, once and up to
    /// `until`. What it is given then is left to it. Nothing is tried again by itself any more.
    pub fn end(self: &Arc<Self>, until: Instant) {
        let (tells, told) = mpsc::channel::<()>();
        for name in self.keeper.end() {
            // Each on its own, as one whose turn another process has would hold up the others.
            let (own, tells) = (self.clone(), tells.clone());
            thread::spawn(move || {
                own.give(&name, until);
                drop(tells);
            });
        }
        // Nothing is sent: it ends once each is done.
        drop(tells);
        let _ = told.recv_timeout(until.saturating_duration_since(Instant::now()));
    }

    /// What the system's store has.
    fn stored(&self, id: &str) -> Result<Option<Credential>, Closed> {
        let stored = self.keeper.stored(&name(id))?;
        Ok(stored.as_ref().and_then(Credential::of))
    }

    /// The newest sign-in to `id` there is, for one who has the turn, which `note` was left
    /// for. What is held here is not the newest where a helper renewed the one in the system's
    /// store. So where the note tells of another one, and the store does not say what it has,
    /// it is not known which is the newest, and none is told.
    fn newest(&self, id: &str, note: Note) -> Result<Option<(Credential, Kept)>, Closed> {
        let found = self.read(id)?;
        if let Some((held, Kept::Session)) = &found
            && held.number != note.number
            && !self.only_here(id)
            && let Some(stored) = self.stored(id)?
            && stored.number > held.number
        {
            self.keeper.let_go(&name(id));
            return Ok(Some((stored, Kept::Keychain)));
        }
        Ok(found)
    }

    /// The sign-in to `id` that is to be ended, or to come back, for one who has `turn`: the
    /// newest, or the one held here where the system's store does not say whether that is it.
    pub fn last(&self, id: &str, turn: &Turn) -> Option<Credential> {
        match self.newest(id, turn.note()) {
            Ok(newest) => newest.map(|(credential, _)| credential),
            Err(_) => Credential::of(&self.keeper.held(&name(id))?),
        }
    }

    /// Keeps a new sign-in, in the place of `before`. `turn` is that server's.
    pub fn write(
        &self,
        id: &str,
        credential: &Credential,
        before: Option<&Credential>,
        turn: &Turn,
    ) -> Result<Kept, Closed> {
        let new = Credential {
            number: turn.note().next(before),
            ..credential.clone()
        };
        self.keep(id, &new, turn, Note::default())
    }

    /// Has the sign-in to `id` be `before` again, with what `note` told then, after another one
    /// was written that is not to stay. Where this fails too, that one is revoked and the user
    /// told to sign in again.
    pub fn put_back(&self, id: &str, before: Option<Credential>, note: Note, turn: &Turn) {
        // The one that was written has the number before this.
        let number = note.next(before.as_ref()) + 1;
        let _ = match before.filter(|before| !note.has_a_newer(before)) {
            Some(before) => {
                let again = Credential { number, ..before };
                self.keep(id, &again, turn, note).map(drop)
            }
            None => {
                turn.leave(&Note { number, ..note });
                self.delete(id, turn)
            }
        };
    }

    /// Keeps a sign-in, whose number is noted first, with the rest of `note`.
    fn keep(
        &self,
        id: &str,
        credential: &Credential,
        turn: &Turn,
        note: Note,
    ) -> Result<Kept, Closed> {
        let number = credential.number;
        turn.leave(&Note { number, ..note });
        let kept = self.keeper.write(&name(id), &credential.stored());
        let has_one = kept == Ok(Kept::Keychain)
            || !self.only_here(id) && self.has_one_still(id, credential.number);
        self.mark(id, !has_one);
        kept
    }

    /// Whether the system's store still has a sign-in to `id` after it did not take the one with
    /// `number`. An older one is of no use to anybody, and is taken out of it.
    fn has_one_still(&self, id: &str, number: u64) -> bool {
        match self.keeper.stored(&name(id)) {
            Ok(None) => false,
            Ok(Some(there)) => {
                let is_good = Credential::of(&there).is_some_and(|there| there.number >= number);
                is_good || self.keeper.clear(&name(id)).is_err()
            }
            // It is not asked for more, as it can have the user asked each time.
            Err(_) => true,
        }
    }

    /// Whether the system's store is known to have no sign-in to `id`, as for a server that
    /// is not in the list. The helper does not say so.
    fn only_here(&self, id: &str) -> bool {
        let found = self.list.as_ref().map(|list| list.find(id));
        match found {
            Some(Ok(remote)) => remote.is_none_or(|remote| remote.session_only),
            Some(Err(_)) | None => false,
        }
    }

    /// Notes whether that is so. Where the list cannot be written it stays as it is, and is
    /// put right when the servers are shown.
    pub fn mark(&self, id: &str, only_here: bool) {
        if let Some(list) = &self.list {
            let _ = list.mark(id, only_here);
        }
    }

    /// Takes the sign-in to `id` away. Where the system's store cannot be used that fails,
    /// unless it is known to have none.
    pub fn delete(&self, id: &str, _turn: &Turn) -> Result<(), Closed> {
        self.keeper.delete(&name(id), self.only_here(id))?;
        self.mark(id, true);
        Ok(())
    }

    /// Takes the lock's file away with the server it is for. Whoever waits for it finds no
    /// sign-in.
    pub fn forget(&self, id: &str, turn: Turn) {
        drop(turn);
        let _ = fs::remove_file(self.lock_file(id));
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
        let (found, kept) = made_at(address, self.read(id)?)?;
        // What this process holds is what the user signed in with in it. Else another can have
        // taken its place, and where the note cannot be read now it is waited for, with the turn.
        let noted = |note: Note| !note.has_a_newer(&found);
        let is_in_place = kept == Kept::Session || self.noted(id).is_some_and(noted);
        if is_in_place && let Some(token) = at_hand(&found, want)? {
            return Ok(token);
        }
        let turn = self.turn(id, until)?;
        let note = turn.note();
        // Another process can have renewed it, and the user signed in again or out, while
        // the turn was waited for.
        let (found, kept) = made_at(address, self.newest(id, note)?)?;
        let is_in_place = kept == Kept::Session || !note.has_a_newer(&found);
        if is_in_place && let Some(token) = at_hand(&found, want)? {
            return Ok(token);
        }
        // It would be refused each time, and some servers take a second use of a refresh
        // token for a theft. One that cannot be deleted is only that.
        let over = |note: Note| {
            turn.leave(&note);
            let _ = self.delete(id, &turn);
            Err(Without::Expired)
        };
        if note.has_a_newer(&found) {
            return match self.keeper.holds() {
                // The process that had the newer one has ended.
                true => over(note),
                false => Err(Without::Closed(
                    "it did not take the newest sign-in, which the app may hold".into(),
                )),
            };
        }
        let Kind::Oauth(tokens) = &found.kind else {
            return Err(Without::Expired);
        };
        let Some(refresh) = &tokens.refresh else {
            // Only its time tells that it ended: a server can refuse a token that is good, as
            // when it cannot check it.
            return match tokens.good(now()) {
                true => Err(Without::Expired),
                false => over(note),
            };
        };
        let later = |why: &str| Err(Without::Offline(why.into()));
        if (note.asked).is_some_and(|asked| now().abs_diff(asked) < UNANSWERED) {
            return later("the last renewal got no answer");
        }
        if until.saturating_duration_since(Instant::now()) < LEAST {
            return later("there is no time left to renew it");
        }
        let Some(_renewal) = self.renewals.begin() else {
            return later("the program ends");
        };
        let answered = Note {
            asked: None,
            ..note
        };
        turn.leave(&Note {
            asked: Some(now()),
            ..answered
        });
        match renewed(net, tokens, refresh) {
            Ok(tokens) => {
                let token = tokens.access.clone();
                let is_another = tokens.refresh.as_ref() != Some(refresh);
                let credential = Credential {
                    bound: found.bound.clone(),
                    number: found.number + u64::from(is_another),
                    kind: Kind::Oauth(tokens),
                    more: found.more.clone(),
                };
                // The sign-in server knows the client, whatever was noted of that.
                let note = Note {
                    client_gone: false,
                    not_back: false,
                    ..answered
                };
                self.keep(id, &credential, &turn, note)?;
                Ok(token)
            }
            Err(Unrenewed::Over { client_gone }) => over(Note {
                client_gone,
                ..answered
            }),
            Err(Unrenewed::Not(why)) => {
                turn.leave(&answered);
                Err(why)
            }
            Err(Unrenewed::Unanswered(why)) => Err(Without::Offline(why)),
        }
    }
}

/// The sign-in that was found, if it was made at `address`.
fn made_at(
    address: &Address,
    found: Option<(Credential, Kept)>,
) -> Result<(Credential, Kept), Without> {
    let found = found.ok_or(Without::Expired)?;
    match found.0.bound == address.as_str() {
        true => Ok(found),
        false => Err(Without::Moved),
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
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(file)
}

/// Why there are no new tokens.
enum Unrenewed {
    /// The sign-in ended, or the app is not known there any more.
    Over { client_gone: bool },
    /// The sign-in server gave none for now, or was not reached.
    Not(Without),
    /// Whether it took the refresh token is not known, or what it gave for that.
    Unanswered(String),
}

/// Has the sign-in server give new tokens for `refresh`, the refresh token of `tokens`.
fn renewed(net: &Net, tokens: &Tokens, refresh: &Secret) -> Result<Tokens, Unrenewed> {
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
        RENEWAL_LIMIT,
    );
    let answer = answer.map_err(|lost| match lost {
        Lost::Offline(why) => Unrenewed::Not(Without::Offline(why)),
        Lost::Untrusted(why) => Unrenewed::Not(Without::Untrusted(why)),
        Lost::Unanswered(why) => Unrenewed::Unanswered(why),
    })?;
    let said = answer.json();
    if answer.works() {
        let tokens =
            said.and_then(|said| Tokens::in_answer(&said, client.clone(), Some(refresh.clone())));
        // It can have taken the refresh token, and what it gave for that cannot be read.
        return tokens.ok_or_else(|| Unrenewed::Unanswered("no token was in the answer".into()));
    }
    let why = format!("the sign-in server answered with HTTP {}", answer.status);
    match refusal(&answer) {
        Some(error) if error == "invalid_grant" => Err(Unrenewed::Over { client_gone: false }),
        Some(error) if is_of_the_client(&error) => Err(Unrenewed::Over { client_gone: true }),
        // The server can have taken the refresh token before it failed, or before a gateway
        // gave up on it. A 503 says that it did nothing.
        _ if answer.status >= 500 && answer.status != 503 => Err(Unrenewed::Unanswered(why)),
        _ => Err(Unrenewed::Not(Without::Offline(why))),
    }
}

/// Whether a sign-in server refuses with this word for not knowing the client, or not as one
/// that may ask.
pub fn is_of_the_client(error: &str) -> bool {
    matches!(error, "invalid_client" | "unauthorized_client")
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
/// is another computer's. By the rules it comes with a 400 or a 401, and some send a 403.
pub fn refusal(answer: &Answer) -> Option<String> {
    if !matches!(answer.status, 400 | 401 | 403) {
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
