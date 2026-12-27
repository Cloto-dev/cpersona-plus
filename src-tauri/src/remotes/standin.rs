//! Servers for the tests, reached over TLS as real ones are: each on a port of this computer,
//! with a certificate that an authority made for the test signed. The code under test is the
//! app's own, but for that it trusts that authority alone ([`Net::for_tests`]).

pub mod cpersona;
pub mod idp;

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rcgen::{BasicConstraints, CertificateParams, CertifiedIssuer, IsCa, KeyPair};
use rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::{ServerConfig, ServerConnection, StreamOwned};
use serde_json::Value as Json;

use super::net::Net;

pub struct Authority {
    issuer: CertifiedIssuer<'static, KeyPair>,
}

/// A request as a server got it.
#[derive(Clone, Debug)]
pub struct Seen {
    pub method: String,
    /// The path and the query.
    pub target: String,
    /// By their names in lower case.
    pub headers: HashMap<String, String>,
    pub body: String,
}

impl Seen {
    pub fn path(&self) -> &str {
        self.target.split('?').next().unwrap()
    }

    /// The token it was asked with.
    pub fn token(&self) -> Option<&str> {
        self.headers.get("authorization")?.strip_prefix("Bearer ")
    }

    pub fn form(&self) -> HashMap<String, String> {
        let pairs = url::form_urlencoded::parse(self.body.as_bytes());
        pairs.into_owned().collect()
    }

    pub fn json(&self) -> Json {
        serde_json::from_str(&self.body).unwrap()
    }
}

pub struct Reply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: String,
    /// The pause before each byte of the body.
    pause: Option<Duration>,
}

impl Reply {
    pub fn json(status: u16, body: Json) -> Reply {
        Reply::text(status, "application/json", body.to_string())
    }

    pub fn text(status: u16, kind: &str, body: impl Into<String>) -> Reply {
        Reply {
            status,
            headers: vec![("Content-Type", kind.into())],
            body: body.into(),
            pause: None,
        }
    }

    /// The body comes byte by byte.
    pub fn slowly(self, pause: Duration) -> Reply {
        let pause = Some(pause);
        Reply { pause, ..self }
    }

    /// The connection ends without one.
    pub fn none() -> Reply {
        Reply::text(0, "", "")
    }

    /// It is somewhere else.
    pub fn none_but_to(url: &str) -> Reply {
        Reply::text(302, "text/plain", "").with("Location", url)
    }

    pub fn with(mut self, name: &'static str, value: impl Into<String>) -> Reply {
        self.headers.push((name, value.into()));
        self
    }
}

impl Authority {
    pub fn new() -> Authority {
        let mut params = CertificateParams::new([]).unwrap();
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let issuer = CertifiedIssuer::self_signed(params, KeyPair::generate().unwrap());
        let issuer = issuer.unwrap();
        Authority { issuer }
    }

    pub fn der(&self) -> &[u8] {
        self.issuer.der()
    }

    /// Requests as the app makes them, which trust this authority.
    pub fn net(&self) -> Net {
        Net::for_tests(Some(self.der()))
    }

    /// A server that answers with `says`. It has an address and no name: `localhost` is also
    /// one the server does not listen on, which is tried first.
    pub fn site(&self, says: impl Fn(&Seen) -> Reply + Send + Sync + 'static) -> Site {
        let key = KeyPair::generate().unwrap();
        let params = CertificateParams::new(["127.0.0.1".to_owned()]).unwrap();
        let certificate = params.signed_by(&key, &self.issuer).unwrap();
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
        #[expect(deprecated, reason = "as in the code under test")]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![certificate.der().clone()], key)
            .unwrap();
        Site::new(Arc::new(config), Arc::new(says))
    }
}

type Says = Arc<dyn Fn(&Seen) -> Reply + Send + Sync>;

/// A request that waits for its answer, once it is there.
pub struct Stopped {
    there: Receiver<()>,
    _until: Sender<()>,
}

impl Stopped {
    /// Waits for the request, and has it wait for its answer until `work` is done.
    pub fn meanwhile<T>(self, work: impl FnOnce() -> T) -> T {
        let limit = Duration::from_secs(20);
        self.there.recv_timeout(limit).expect("the request came");
        work()
    }
}

/// The path of the request that waits next, and what it tells and waits for.
type Stop = Arc<Mutex<Option<(&'static str, Sender<()>, Receiver<()>)>>>;

pub struct Site {
    pub port: u16,
    seen: Arc<Mutex<Vec<Seen>>>,
    /// How many connections were made to it, whatever came over them.
    touched: Arc<AtomicUsize>,
    stop: Stop,
    over: Arc<AtomicBool>,
    serves: Option<thread::JoinHandle<()>>,
}

impl Site {
    fn new(config: Arc<ServerConfig>, says: Says) -> Site {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen: Arc<Mutex<Vec<Seen>>> = Arc::default();
        let touched = Arc::new(AtomicUsize::new(0));
        let stop = Stop::default();
        let over = Arc::new(AtomicBool::new(false));
        let says: Says = {
            let stop = stop.clone();
            Arc::new(move |request| {
                let waits = stop
                    .lock()
                    .unwrap()
                    .take_if(|(at, ..)| *at == request.path());
                if let Some((_, tell, until)) = waits {
                    let _ = tell.send(());
                    let _ = until.recv();
                }
                says(request)
            })
        };
        let serves = {
            let (seen, touched, over) = (seen.clone(), touched.clone(), over.clone());
            thread::spawn(move || {
                while !over.load(Ordering::Relaxed) {
                    let Ok((stream, _)) = listener.accept() else {
                        thread::sleep(Duration::from_millis(2));
                        continue;
                    };
                    touched.fetch_add(1, Ordering::SeqCst);
                    let (config, says, seen) = (config.clone(), says.clone(), seen.clone());
                    // Not waited for: a client can keep its connection for longer than the test.
                    thread::spawn(move || answer(stream, config, &says, &seen));
                }
            })
        };
        Site {
            port,
            seen,
            touched,
            stop,
            over,
            serves: Some(serves),
        }
    }

    pub fn url(&self) -> String {
        format!("https://127.0.0.1:{}", self.port)
    }

    /// Has the next request for `path` wait.
    pub fn stops_at(&self, path: &'static str) -> Stopped {
        let ((tell, there), (go, until)) = (channel(), channel());
        *self.stop.lock().unwrap() = Some((path, tell, until));
        Stopped { there, _until: go }
    }

    pub fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }

    pub fn touched(&self) -> usize {
        self.touched.load(Ordering::SeqCst)
    }
}

impl Drop for Site {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Relaxed);
        let _ = self.serves.take().map(thread::JoinHandle::join);
    }
}

fn answer(stream: TcpStream, config: Arc<ServerConfig>, says: &Says, seen: &Mutex<Vec<Seen>>) {
    stream.set_nonblocking(false).unwrap();
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let mut stream = StreamOwned::new(ServerConnection::new(config).unwrap(), stream);
    // A client that does not take the certificate ends here.
    let Some(request) = request(&mut stream) else {
        return;
    };
    seen.lock().unwrap().push(request.clone());
    let reply = says(&request);
    if reply.status == 0 {
        return;
    }
    let headers = reply.headers.iter();
    let headers: String = headers.map(|(n, v)| format!("{n}: {v}\r\n")).collect();
    let _ = write!(
        stream,
        "HTTP/1.1 {} X\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n",
        reply.status,
        reply.body.len(),
    );
    let at_once = reply.pause.map_or(reply.body.len().max(1), |_| 1);
    for part in reply.body.as_bytes().chunks(at_once) {
        reply.pause.inspect(|pause| thread::sleep(*pause));
        // Until the client has gone.
        if stream
            .write_all(part)
            .and_then(|()| stream.flush())
            .is_err()
        {
            break;
        }
    }
    stream.conn.send_close_notify();
    let _ = stream.flush();
    // Until the client has closed its end: what it still sent would else have the system take
    // back what it was not given yet of the answer.
    let _ = stream.sock.shutdown(Shutdown::Write);
    let _ = stream.sock.set_read_timeout(Some(Duration::from_secs(2)));
    while matches!(stream.sock.read(&mut [0; 1024]), Ok(n) if n > 0) {}
}

fn request(stream: &mut impl Read) -> Option<Seen> {
    let mut head = Vec::new();
    let mut byte = [0u8];
    while !head.ends_with(b"\r\n\r\n") {
        stream.read_exact(&mut byte).ok()?;
        head.push(byte[0]);
    }
    let head = String::from_utf8(head).unwrap();
    let mut lines = head.lines();
    let mut words = lines.next()?.split(' ');
    let (method, target) = (words.next()?.to_owned(), words.next()?.to_owned());
    let headers = lines.filter_map(|line| line.split_once(": "));
    let headers: HashMap<_, _> = headers
        .map(|(name, value)| (name.to_lowercase(), value.to_owned()))
        .collect();
    let length = headers.get("content-length").map(|n| n.parse().unwrap());
    let mut body = vec![0; length.unwrap_or(0)];
    stream.read_exact(&mut body).ok()?;
    Some(Seen {
        method,
        target,
        headers,
        body: String::from_utf8(body).unwrap(),
    })
}
