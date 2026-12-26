//! The port of this computer the browser is sent back to after a sign-in.
//!
//! It listens on the loopback address alone, for one answer and for five minutes. Anything
//! on this computer can reach it, a page in the browser among them, so an answer counts only
//! with the `state` of the request, and only once: the port is closed as soon as it came.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use url::Url;

use super::credential::is_error_word;
use super::secret::Secret;
use crate::service::same;

/// How long the user has to sign in.
pub const LIMIT: Duration = Duration::from_secs(5 * 60);
/// How long a connection may take to say what it wants. A browser opens some before it
/// needs them.
const HEAD_LIMIT: Duration = Duration::from_secs(10);
const MOST: usize = 16 * 1024;
const PATH: &str = "/callback";
const LOOK_EVERY: Duration = Duration::from_millis(50);

/// What the browser came back with.
#[derive(PartialEq)]
pub enum Back {
    Code(Secret),
    /// The sign-in server's word for why there is none.
    Refused(String),
}

/// Why it did not come back.
#[derive(Debug, PartialEq)]
pub enum Ended {
    Late,
    Cancelled,
    /// The port could not be listened on.
    Failed(String),
}

/// The sign-ins that are waited for. A new one takes the place of the one before it, whose
/// page the user can have closed.
#[derive(Default)]
pub struct Waiting(Mutex<Option<Arc<AtomicBool>>>);

impl Waiting {
    /// Begins one, and ends the one before it.
    pub fn begin(&self) -> Arc<AtomicBool> {
        let new = Arc::new(AtomicBool::new(false));
        if let Some(old) = self.0.lock().unwrap().replace(new.clone()) {
            old.store(true, Ordering::Relaxed);
        }
        new
    }

    pub fn cancel(&self) {
        if let Some(old) = self.0.lock().unwrap().take() {
            old.store(true, Ordering::Relaxed);
        }
    }
}

pub struct Port {
    listener: TcpListener,
    pub number: u16,
}

impl Port {
    /// Opens `wanted` if it is free, as a sign-in server can keep a client to the port it was
    /// registered with, else any.
    pub fn open(wanted: Option<u16>) -> Result<Port, Ended> {
        let open = |number| TcpListener::bind((Ipv4Addr::LOCALHOST, number));
        let wanted = wanted.and_then(|number| open(number).ok());
        let listener = wanted.map_or_else(|| open(0), Ok);
        let opened = listener.and_then(|listener| {
            listener.set_nonblocking(true)?;
            let number = listener.local_addr()?.port();
            Ok(Port { listener, number })
        });
        opened.map_err(|e| Ended::Failed(e.to_string()))
    }

    /// The address the browser is sent back to.
    pub fn back(&self) -> String {
        format!("http://127.0.0.1:{}{PATH}", self.number)
    }

    /// Waits for the answer with `state`, up to `limit` and until `cancelled`. `issuer` is
    /// who it has to be of, where it says; `named` that it has to say.
    pub fn wait(
        self,
        state: &Secret,
        issuer: &str,
        named: bool,
        limit: Duration,
        cancelled: &AtomicBool,
    ) -> Result<Back, Ended> {
        let until = Instant::now() + limit;
        let wanted = Arc::new(Wanted {
            state: state.clone(),
            issuer: issuer.to_owned(),
            named,
            taken: AtomicBool::new(false),
        });
        let (tell, told) = mpsc::channel();
        loop {
            // Each on its own, as one that says nothing would keep the answer waiting.
            while let Ok((stream, _)) = self.listener.accept() {
                let (wanted, tell) = (wanted.clone(), tell.clone());
                thread::spawn(move || wanted.answer(stream, &tell));
            }
            match told.recv_timeout(LOOK_EVERY) {
                Ok(back) => return Ok(back),
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => {}
            }
            if cancelled.load(Ordering::Relaxed) {
                return Err(Ended::Cancelled);
            }
            if Instant::now() >= until {
                return Err(Ended::Late);
            }
        }
    }
}

struct Wanted {
    state: Secret,
    issuer: String,
    named: bool,
    /// The one answer came.
    taken: AtomicBool,
}

impl Wanted {
    fn answer(&self, mut stream: TcpStream, tell: &Sender<Back>) {
        let _ = stream.set_nonblocking(false);
        let Some(target) = target(&mut stream) else {
            return;
        };
        let back = self.read(&target);
        let first = || !self.taken.swap(true, Ordering::SeqCst);
        let (status, line) = match &back {
            Some(back) if first() => (
                "200 OK",
                match back {
                    Back::Code(_) => {
                        "ブラウザーでの認証が完了しました。CPersona+に戻ってください。"
                    }
                    Back::Refused(_) => "ログインは完了していません。CPersona+に戻ってください。",
                },
            ),
            _ => ("400 Bad Request", "このページは無効です。"),
        };
        let page = format!(
            "<!doctype html><html lang=\"ja\"><meta charset=\"utf-8\">\
             <title>CPersona+</title><p>{line}</p></html>"
        );
        let _ = write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\n\
             Content-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
             Content-Security-Policy: default-src 'none'\r\nConnection: close\r\n\r\n{page}",
            page.len()
        );
        // After the page, so that the browser has it before the port closes.
        if status.starts_with("200")
            && let Some(back) = back
        {
            let _ = tell.send(back);
        }
    }

    /// What the request for `target` brings; None when it is not the answer waited for.
    fn read(&self, target: &str) -> Option<Back> {
        let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
        if !target.starts_with('/') || url.path() != PATH {
            return None;
        }
        let get = |name: &str| {
            let mut pairs = url.query_pairs();
            pairs.find(|(n, _)| n == name).map(|(_, v)| v.into_owned())
        };
        let state = get("state")?;
        if !same(state.as_bytes(), self.state.expose().as_bytes()) {
            return None;
        }
        match get("iss") {
            Some(issuer) if issuer != self.issuer => return None,
            None if self.named => return None,
            _ => {}
        }
        if let Some(error) = get("error") {
            let word = is_error_word(&error).then_some(error);
            return Some(Back::Refused(word.unwrap_or_else(|| "unknown".into())));
        }
        let code = get("code").filter(|code| !code.is_empty())?;
        Some(Back::Code(Secret::new(code)))
    }
}

/// What a request for a page asks for; None when it is none, or did not come in time.
fn target(stream: &mut TcpStream) -> Option<String> {
    let until = Instant::now() + HEAD_LIMIT;
    let mut head = Vec::new();
    let mut part = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() || head.len() > MOST {
            return None;
        }
        stream.set_read_timeout(Some(left)).ok()?;
        match stream.read(&mut part) {
            Ok(n) if n > 0 => head.extend_from_slice(&part[..n]),
            _ => return None,
        }
    }
    let head = String::from_utf8(head).ok()?;
    let mut words = head.lines().next()?.split(' ');
    let target = (words.next() == Some("GET")).then(|| words.next())??;
    Some(target.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ISSUER: &str = "https://id.example";

    /// Asks for `target` as a browser does, and gives the status; None when nothing answers.
    fn browse(port: u16, target: &str) -> Option<u16> {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).ok()?;
        let request = format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
        stream.write_all(request.as_bytes()).ok()?;
        let mut answer = String::new();
        stream.read_to_string(&mut answer).ok()?;
        assert!(!answer.contains("the-code"), "it is not repeated: {answer}");
        answer.split(' ').nth(1)?.parse().ok()
    }

    /// Waits for `state` while the browser asks for each of `targets`; what came of both.
    fn wait(state: &str, named: bool, targets: &[&str]) -> (Result<Back, Ended>, Vec<Option<u16>>) {
        let port = Port::open(None).unwrap();
        let number = port.number;
        let state = Secret::new(state);
        thread::scope(|scope| {
            let limit = Duration::from_secs(2);
            let never = AtomicBool::new(false);
            let waits = scope.spawn(move || port.wait(&state, ISSUER, named, limit, &never));
            let asked = targets.iter().map(|target| browse(number, target));
            let asked = asked.collect();
            (waits.join().unwrap(), asked)
        })
    }

    fn code(back: Result<Back, Ended>) -> Option<String> {
        match back {
            Ok(Back::Code(code)) => Some(code.expose().to_owned()),
            _ => None,
        }
    }

    #[test]
    fn the_answer_with_the_state_is_taken_and_any_other_is_not() {
        let (back, asked) = wait(
            "abcdef",
            false,
            &[
                "/favicon.ico",
                "/callback?code=evil-one&state=abcdeg",
                "/callback?code=evil-two&state=abcde",
                "/callback?code=evil-three",
                "/callback?state=abcdef",
                "/other?code=evil-four&state=abcdef",
                "/callback?code=evil-five&state=abcdef&iss=https%3A%2F%2Fevil.example",
                "/callback?code=the-code&state=abcdef&iss=https%3A%2F%2Fid.example",
            ],
        );
        assert_eq!(code(back).as_deref(), Some("the-code"));
        let refused = [Some(400); 7];
        assert_eq!(asked[..7], refused);
        assert_eq!(asked[7], Some(200));
    }

    #[test]
    fn an_answer_is_taken_once() {
        let port = Port::open(None).unwrap();
        let number = port.number;
        let target = "/callback?code=the-code&state=s";
        // Both are there before either is answered.
        let streams = [0, 1].map(|_| {
            let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, number)).unwrap();
            write!(stream, "GET {target} HTTP/1.1\r\n\r\n").unwrap();
            stream
        });
        let never = AtomicBool::new(false);
        let limit = Duration::from_secs(2);
        let back = port.wait(&Secret::new("s"), ISSUER, false, limit, &never);
        assert_eq!(code(back).as_deref(), Some("the-code"));
        let mut works = 0;
        for mut stream in streams {
            let mut answer = String::new();
            let _ = stream.read_to_string(&mut answer);
            works += usize::from(answer.starts_with("HTTP/1.1 200"));
        }
        assert_eq!(works, 1);
        assert_eq!(browse(number, target), None, "the port is closed");
    }

    #[test]
    fn a_server_that_says_it_names_itself_has_to() {
        let (back, asked) = wait("s", true, &["/callback?code=the-code&state=s"]);
        assert!(back.is_err());
        assert_eq!(asked, [Some(400)]);
    }

    #[test]
    fn a_refusal_is_told_by_a_word_alone() {
        for (error, told) in [
            ("access_denied", "access_denied"),
            ("%3Cscript%3E", "unknown"),
        ] {
            let target = format!("/callback?error={error}&state=s");
            let (back, asked) = wait("s", false, &[&target]);
            assert!(back == Ok(Back::Refused(told.into())), "{error}");
            assert_eq!(asked, [Some(200)]);
        }
    }

    #[test]
    fn a_connection_that_says_nothing_keeps_nobody_waiting() {
        let port = Port::open(None).unwrap();
        let number = port.number;
        let _silent = TcpStream::connect((Ipv4Addr::LOCALHOST, number)).unwrap();
        thread::scope(|scope| {
            scope.spawn(move || browse(number, "/callback?code=the-code&state=s"));
            let never = AtomicBool::new(false);
            let limit = Duration::from_secs(3);
            let back = port.wait(&Secret::new("s"), ISSUER, false, limit, &never);
            assert_eq!(code(back).as_deref(), Some("the-code"));
        });
    }

    #[test]
    fn it_ends_when_the_time_is_over_and_when_it_is_cancelled() {
        let wait = |limit, cancelled: &AtomicBool| {
            let port = Port::open(None).unwrap();
            port.wait(&Secret::new("s"), ISSUER, false, limit, cancelled)
        };
        let never = AtomicBool::new(false);
        assert!(wait(Duration::ZERO, &never) == Err(Ended::Late));
        let waiting = Waiting::default();
        let first = waiting.begin();
        let second = waiting.begin();
        assert!(
            wait(LIMIT, &first) == Err(Ended::Cancelled),
            "by the next one"
        );
        assert!(!second.load(Ordering::Relaxed));
        waiting.cancel();
        assert!(wait(LIMIT, &second) == Err(Ended::Cancelled));
    }

    #[test]
    fn the_port_of_before_is_opened_again_while_it_is_free() {
        // A program that another test starts just then holds a port a moment longer than it
        // is open here, so it is tried with some.
        let again = |_| {
            let first = Port::open(None).unwrap();
            let number = first.number;
            let other = Port::open(Some(number)).unwrap();
            assert_ne!(other.number, number, "it is taken");
            drop(first);
            Port::open(Some(number)).unwrap().back()
                == format!("http://127.0.0.1:{number}/callback")
        };
        assert!((0..10).any(again));
    }
}
