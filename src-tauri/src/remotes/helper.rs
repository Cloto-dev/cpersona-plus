//! `cpersona-plus --credential-for <id> [--refresh]`: gives the relay of an AI app
//! (`cpersona proxy --remote <id>`) the address and a token of a registered server.
//!
//! The relay runs this program as macOS opens an item of the keychain to the program that
//! made it, and so that a sign-in is renewed in one place. It answers on its standard
//! output, which is the relay's pipe, and with nothing else: no window, no icon, and no word
//! of it to an app that runs. The answer is one line of JSON, `{"url", "token"}` with the
//! exit code 0, or `{"error", "message"}` with 1. `--refresh` says that the server refused
//! the token given last.
//!
//! The relay waits 20 seconds. This ends before that, so that it can say why there is none.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::credential::{Want, Without};
use super::list::Unusable;
use super::net::Net;
use super::vault::Keeper;
use super::{Remotes, is_id};

const WORD: &str = "--credential-for";
const REFRESH: &str = "--refresh";
/// How long a token is waited for: another renewal, and this one's own.
const LIMIT: Duration = Duration::from_secs(15);
/// All that is waited for longer is the system's store of secrets, which can ask the user.
const LAST: Duration = Duration::from_secs(18);

/// What the relay asked for.
#[derive(Clone, Debug, PartialEq)]
struct Asked {
    /// None for anything that is no server's id.
    id: Option<String>,
    another: bool,
}

/// What `args`, without the program's own name, ask of the helper; None when the app is to
/// start. The word alone makes it the helper, so that no mistake after it opens a window.
fn asked(args: impl IntoIterator<Item = String>) -> Option<Asked> {
    let mut args = args.into_iter().skip_while(|arg| arg != WORD);
    args.next()?;
    let mut asked = Asked {
        id: None,
        another: false,
    };
    for (at, arg) in args.enumerate() {
        match arg.as_str() {
            REFRESH if at > 0 => asked.another = true,
            id if at == 0 && is_id(id) => asked.id = Some(id.to_owned()),
            _ => asked.id = None,
        }
    }
    Some(asked)
}

/// The answer the relay gets. It has the token in it, so it cannot be printed but by
/// [`line`].
#[derive(Serialize)]
#[serde(untagged)]
enum Answer {
    Given { url: String, token: String },
    Not { error: Error, message: String },
}

/// Why there is no token, in the words the relay knows.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Error {
    AuthExpired,
    UnknownRemote,
    KeychainUnavailable,
    Offline,
}

fn not(error: Error, message: impl Into<String>) -> Answer {
    let message = message.into();
    Answer::Not { error, message }
}

impl From<Without> for Answer {
    fn from(why: Without) -> Answer {
        match why {
            Without::Expired => not(
                Error::AuthExpired,
                "The sign-in to this server ended; sign in again in CPersona+.",
            ),
            Without::Moved => not(
                Error::AuthExpired,
                "The sign-in was made at another address; sign in again in CPersona+.",
            ),
            // Without the system's own words, which can be in the user's language.
            Without::Closed(_) => not(
                Error::KeychainUnavailable,
                "The system's store of secrets, which has the sign-in, cannot be used.",
            ),
            Without::Offline(_) => not(Error::Offline, "The sign-in could not be renewed for now."),
        }
    }
}

/// The line that is written, and the exit code.
fn line(answer: &Answer) -> (String, i32) {
    let code = match answer {
        Answer::Given { .. } => 0,
        Answer::Not { .. } => 1,
    };
    let text = serde_json::to_string(answer).expect("texts are JSON");
    (text + "\n", code)
}

fn answer(remotes: &Remotes, asked: &Asked, until: Instant) -> Answer {
    let Some(id) = &asked.id else {
        let usage = format!("Give the server's id after {WORD}, then {REFRESH} or nothing.");
        return not(Error::UnknownRemote, usage);
    };
    let remote = match remotes.list.find(id) {
        Ok(Some(remote)) => remote,
        Ok(None) => return not(Error::UnknownRemote, "No server is registered by this id."),
        Err(Unusable(_)) => {
            return not(Error::UnknownRemote, "The list of servers cannot be read.");
        }
    };
    let Some(address) = remote.address() else {
        return Without::Moved.into();
    };
    let want = match asked.another {
        true => Want::Another,
        false => Want::Good,
    };
    let (net, credentials) = (&remotes.net, &remotes.credentials);
    match credentials.token(net, id, &address, want, until) {
        Ok(token) => Answer::Given {
            url: address.mcp(),
            token: token.expose().to_owned(),
        },
        Err(why) => why.into(),
    }
}

/// Has `work` answer within `last`.
fn in_time(last: Duration, work: impl FnOnce() -> Answer + Send + 'static) -> Answer {
    let (tell, told) = mpsc::channel();
    thread::spawn(move || tell.send(work()));
    told.recv_timeout(last).unwrap_or_else(|_| {
        not(
            Error::KeychainUnavailable,
            "The system's store of secrets did not answer in time.",
        )
    })
}

fn of_this_computer(home: &Path) -> Remotes {
    // The list is only read here, so no program is named in it.
    let net = Net::of_this_computer();
    Remotes::with(home, PathBuf::new(), Keeper::of_the_helper(), net)
}

/// Answers the relay, if that started this process, and gives the exit code; None when the
/// app is to start.
pub fn run() -> Option<i32> {
    let begun = Instant::now();
    let args = std::env::args_os().skip(1);
    let asked = asked(args.map(|arg| arg.to_string_lossy().into_owned()))?;
    let answer = in_time(LAST, move || match dirs::home_dir() {
        Some(home) => answer(&of_this_computer(&home), &asked, begun + LIMIT),
        None => not(Error::UnknownRemote, "The home folder was not found."),
    });
    let (text, code) = line(&answer);
    // On Windows the app has no console, and still the pipe it was started with.
    let mut out = io::stdout().lock();
    let wrote = out.write_all(text.as_bytes()).and_then(|()| out.flush());
    Some(if wrote.is_ok() { code } else { 1 })
}

#[cfg(test)]
mod tests;
