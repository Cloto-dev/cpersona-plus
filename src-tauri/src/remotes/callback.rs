//! The port of this computer the browser is sent back to after a sign-in.
//!
//! It listens on the loopback address alone, for one answer and for five minutes. Anything
//! on this computer can reach it, a page in the browser among them, so an answer counts only
//! with the `state` of the request, and only once: the port is closed as soon as it came.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use url::Url;

use super::credential::is_error_word;
use super::secret::Secret;
use crate::language::Lang;
use crate::service::same;

/// How long the user has to sign in.
pub const LIMIT: Duration = Duration::from_secs(5 * 60);
/// How long a connection may take to say what it wants. A browser opens some before it
/// needs them.
const HEAD_LIMIT: Duration = Duration::from_secs(10);
const MOST: usize = 16 * 1024;
const PATH: &str = "/callback";
const LOOK_EVERY: Duration = Duration::from_millis(50);
/// How long a port that is wanted is waited for. The sign-in before can have had it, and a
/// program that was just being started then holds it until it runs.
const LET_GO: Duration = Duration::from_secs(1);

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

/// A sign-in of the user, from when they ask for it until it is kept. It can be ended up to
/// the moment it begins to be kept ([`Underway::settle`]), whatever it is doing: from then on
/// it is done, and ending it changes nothing.
#[derive(Default)]
pub struct Underway {
    /// The registered server it is to; None for one that is being added.
    of: Option<String>,
    in_browser: bool,
    /// Whether it may go on, one of those below.
    state: AtomicU8,
}

const GOES_ON: u8 = 0;
const OVER: u8 = 1;
const SETTLED: u8 = 2;

impl Underway {
    fn turns(&self, state: u8) -> bool {
        let order = Ordering::SeqCst;
        let turned = self.state.compare_exchange(GOES_ON, state, order, order);
        turned.is_ok()
    }

    pub fn is_over(&self) -> bool {
        self.state.load(Ordering::SeqCst) == OVER
    }

    /// Asked before each step that another computer or the user would see.
    pub fn goes_on(&self) -> Result<(), Ended> {
        match self.is_over() {
            true => Err(Ended::Cancelled),
            false => Ok(()),
        }
    }

    /// The sign-in is about to be kept. After this it cannot be ended.
    pub fn settle(&self) -> Result<(), Ended> {
        match self.turns(SETTLED) {
            true => Ok(()),
            false => Err(Ended::Cancelled),
        }
    }
}

/// The sign-ins that are underway.
#[derive(Default)]
pub struct Waiting(Mutex<Vec<Weak<Underway>>>);

impl Waiting {
    /// Begins one, to the registered server `of` if it is to one. One in the browser takes the
    /// place of any other there, whose page the user can have closed.
    pub fn begin(&self, of: Option<&str>, in_browser: bool) -> Arc<Underway> {
        if in_browser {
            self.end_those(|one| one.in_browser);
        }
        let new = Arc::new(Underway {
            of: of.map(str::to_owned),
            in_browser,
            ..Underway::default()
        });
        self.0.lock().unwrap().push(Arc::downgrade(&new));
        new
    }

    /// Whether any goes on. One that was ended does not, although it can still wait for another
    /// computer's answer.
    pub fn any(&self) -> bool {
        let all = self.0.lock().unwrap();
        let mut all = all.iter().filter_map(Weak::upgrade);
        all.any(|one| !one.is_over())
    }

    pub fn cancel(&self) {
        self.end_those(|_| true);
    }

    /// Ends those to the registered server `id`.
    pub fn end(&self, id: &str) {
        self.end_those(|one| one.of.as_deref() == Some(id));
    }

    fn end_those(&self, which: impl Fn(&Underway) -> bool) {
        self.0.lock().unwrap().retain(|one| {
            let one = one.upgrade();
            if let Some(one) = one.as_ref().filter(|one| which(one)) {
                one.turns(OVER);
            }
            one.is_some()
        });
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
        let until = Instant::now() + LET_GO;
        let own = wanted.and_then(|number| {
            loop {
                match open(number) {
                    Ok(listener) => return Some(listener),
                    Err(_) if Instant::now() < until => thread::sleep(LOOK_EVERY),
                    Err(_) => return None,
                }
            }
        });
        let listener = own.map_or_else(|| open(0), Ok);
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

    /// Waits for the answer with `state`, up to `limit` and while `underway` goes on. `issuer`
    /// is who it has to be of, where it says; `named` that it has to say. The browser is
    /// answered in `lang`.
    pub fn wait(
        self,
        state: &Secret,
        issuer: &str,
        named: bool,
        limit: Duration,
        underway: &Underway,
        lang: Lang,
    ) -> Result<Back, Ended> {
        let until = Instant::now() + limit;
        let wanted = Arc::new(Wanted {
            state: state.clone(),
            issuer: issuer.to_owned(),
            named,
            lang,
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
            underway.goes_on()?;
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
    lang: Lang,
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
        let words = self.lang.words();
        let (status, line) = match &back {
            Some(back) if first() => (
                "200 OK",
                match back {
                    Back::Code(_) => words.sign_in.done,
                    Back::Refused(_) => words.sign_in.not_done,
                },
            ),
            _ => ("400 Bad Request", words.sign_in.no_page),
        };
        let page = format!(
            "<!doctype html><html lang=\"{}\"><meta charset=\"utf-8\">\
             <title>CPersona+</title><p>{line}</p></html>",
            words.tag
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
    use crate::remotes::tests::visit;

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
            let on = Underway::default();
            let waits = scope.spawn(move || port.wait(&state, ISSUER, named, limit, &on, Lang::Ja));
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
        let on = Underway::default();
        let limit = Duration::from_secs(2);
        let back = port.wait(&Secret::new("s"), ISSUER, false, limit, &on, Lang::Ja);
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
    fn the_browser_is_answered_in_the_language_of_the_app() {
        for (lang, tag, done, not_done, no_page) in [
            (
                Lang::Ja,
                "ja",
                "ブラウザでの認証が完了しました。CPersona+に戻ってください。",
                "ログインが完了していません。CPersona+に戻ってください。",
                "無効なページです。",
            ),
            (
                Lang::En,
                "en",
                "Sign-in in the browser is complete. Go back to CPersona+.",
                "Sign-in is not complete. Go back to CPersona+.",
                "This page is not valid.",
            ),
        ] {
            for (answer, line) in [("code=c", done), ("error=access_denied", not_done)] {
                let port = Port::open(None).unwrap();
                let back = port.back();
                let pages = thread::scope(|scope| {
                    let limit = Duration::from_secs(2);
                    let on = Underway::default();
                    let state = Secret::new("s");
                    scope.spawn(move || port.wait(&state, ISSUER, false, limit, &on, lang));
                    [
                        format!("{back}?state=t"),
                        format!("{back}?{answer}&state=s"),
                    ]
                    .map(|url| visit(&url))
                });
                for (page, line) in pages.iter().zip([no_page, line]) {
                    let (head, page) = page.split_once("\r\n\r\n").unwrap();
                    assert_eq!(
                        page,
                        format!(
                            "<!doctype html><html lang=\"{tag}\"><meta charset=\"utf-8\">\
                             <title>CPersona+</title><p>{line}</p></html>"
                        )
                    );
                    let length = format!("\r\nContent-Length: {}\r\n", page.len());
                    assert!(head.contains(&length), "{head}");
                }
            }
        }
    }

    #[test]
    fn a_connection_that_says_nothing_keeps_nobody_waiting() {
        let port = Port::open(None).unwrap();
        let number = port.number;
        let _silent = TcpStream::connect((Ipv4Addr::LOCALHOST, number)).unwrap();
        thread::scope(|scope| {
            scope.spawn(move || browse(number, "/callback?code=the-code&state=s"));
            let on = Underway::default();
            let limit = Duration::from_secs(3);
            let back = port.wait(&Secret::new("s"), ISSUER, false, limit, &on, Lang::Ja);
            assert_eq!(code(back).as_deref(), Some("the-code"));
        });
    }

    #[test]
    fn it_ends_when_the_time_is_over_and_when_it_is_cancelled() {
        let wait = |limit, underway: &Underway| {
            let port = Port::open(None).unwrap();
            port.wait(&Secret::new("s"), ISSUER, false, limit, underway, Lang::Ja)
        };
        let on = Underway::default();
        assert!(wait(Duration::ZERO, &on) == Err(Ended::Late));
        let waiting = Waiting::default();
        let first = waiting.begin(None, true);
        let second = waiting.begin(None, true);
        assert!(
            wait(LIMIT, &first) == Err(Ended::Cancelled),
            "by the next one"
        );
        assert!(!second.is_over());
        waiting.cancel();
        assert!(wait(LIMIT, &second) == Err(Ended::Cancelled));
    }

    #[test]
    fn a_sign_in_is_ended_by_what_takes_its_place_and_not_once_it_is_kept() {
        let waiting = Waiting::default();
        assert!(!waiting.any());
        let home = waiting.begin(Some("home"), true);
        // One by a token is no other page in the browser.
        let token = waiting.begin(None, false);
        let work = waiting.begin(Some("work"), false);
        assert!([&home, &token, &work].iter().all(|one| !one.is_over()));
        waiting.end("work");
        assert!(work.is_over() && !home.is_over() && !token.is_over());
        assert!(work.goes_on().is_err() && work.settle().is_err());
        // It is being kept.
        home.settle().unwrap();
        waiting.cancel();
        assert!(!home.is_over() && home.goes_on().is_ok());
        assert!(token.is_over());
        assert!(waiting.any(), "until it is kept");
        drop(home);
        assert!(!waiting.any(), "the others were ended");
        // Those that are done are not remembered.
        drop((token, work));
        waiting.cancel();
        assert!(waiting.0.lock().unwrap().is_empty());
    }

    #[test]
    fn a_port_that_is_let_go_soon_is_waited_for() {
        let held = Port::open(None).unwrap();
        let number = held.number;
        let lets_go = thread::spawn(move || {
            thread::sleep(Duration::from_millis(100));
            drop(held);
        });
        assert_eq!(Port::open(Some(number)).unwrap().number, number);
        lets_go.join().unwrap();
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
