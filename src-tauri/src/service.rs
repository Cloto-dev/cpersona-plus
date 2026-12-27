//! Reading a CPersona store through its local service, and asking a service to stop.
//!
//! A store's service listens on a loopback port and writes a record of itself
//! (port, token, version) to the services folder. A port is not an identity:
//! after a service stops, any program may take the port it had. So, as CPersona's
//! own clients do, every connection is proven before the token is sent on it: the
//! app sends a random nonce to `/api/v1/proof` and the service answers with an
//! HMAC only a holder of the token can compute, bound to the port it listens on.
//! Only then does the request, with the token, go out on that same connection.
//!
//! The token stays in this process; the screens ask for a route and get JSON.

use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::processes;

/// The proof version this client speaks; a service that recorded this version or a
/// later one answers it.
const PROOF_VERSION: i64 = 1;
const NONCE_BYTES: usize = 32;
const KEY_LABEL: &[u8] = b"cpersona-proof-key-v1";
const PROOF_LABEL: &[u8] = b"cpersona-service-proof-v1";
/// An answer to the proof is a hex SHA-256 HMAC; a head longer than this is not one.
const MAX_PROOF_HEAD: usize = 8192;
const ANSWER_BYTES: usize = 64;
/// No answer the screens ask for comes near this; more is not read.
pub const MAX_RESPONSE: usize = 64 * 1024 * 1024;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(1);
const PROVE_TIMEOUT: Duration = Duration::from_secs(3);
const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// The same for the store's health. The service answers once every check has read the whole
/// store, or says that it gave up after two minutes (`DASHBOARD_HEALTH_TIMEOUT_SECS` in its
/// `server.py`). Until then it refuses another question for it, so this is long enough for
/// it to be the one that gives up.
const HEALTH_TIMEOUT: Duration = Duration::from_secs(150);

/// How long the answer to a read of `route` is waited for.
pub fn patience(route: &str) -> Duration {
    match route {
        "health" => HEALTH_TIMEOUT,
        _ => READ_TIMEOUT,
    }
}

/// How long a service that took the request to stop is waited for. It finishes what it
/// is answering first. The embedding server allows itself a minute for that, after up to
/// two minutes of waiting for the lock its clients start it under (`FINISH_WAIT_SECS` and
/// `STOP_LOCK_WAIT_SECS` in its `service.py`); CPersona's service sets itself no limit.
pub const STOP_WAIT: Duration = Duration::from_secs(200);
const STOP_LOOK_EVERY: Duration = Duration::from_millis(100);

/// What a service wrote about itself in the services folder.
#[derive(Clone, Debug, Deserialize)]
pub struct Record {
    pub port: u16,
    token: String,
    #[serde(default)]
    pub started_at: f64,
    #[serde(default)]
    proof: Option<serde_json::Value>,
    // Read loosely: a record whose store or version is not text is still a service
    // the memory screens can read from.
    #[serde(default)]
    store: Option<serde_json::Value>,
    #[serde(default)]
    version: Option<serde_json::Value>,
    #[serde(default)]
    pid: Option<serde_json::Value>,
    /// The store's settings the service was started with, by name, each value as a hash
    /// under `salt`.
    #[serde(default)]
    settings: Option<serde_json::Value>,
    #[serde(default)]
    salt: Option<serde_json::Value>,
}

impl Record {
    /// The database the service serves, as the service spells it.
    pub fn store(&self) -> Option<&str> {
        self.store.as_ref().and_then(|v| v.as_str())
    }

    /// Whether that is `store`, which can be spelled another way.
    pub fn serves(&self, store: &str) -> bool {
        self.store().is_some_and(|s| processes::same_file(s, store))
    }

    /// The CPersona version the service runs.
    pub fn version(&self) -> Option<&str> {
        self.version.as_ref().and_then(|v| v.as_str())
    }

    /// The number of the service's process. One that ended can have left it to another
    /// program, so it is the service's only once that has answered its proof, and it is only
    /// asked about: no process is ended by it.
    pub fn pid(&self) -> Option<u32> {
        self.pid.as_ref()?.as_u64()?.try_into().ok()
    }

    /// Whether the service was started with other settings of the store than `mine`, so
    /// that it refuses a client that gives those. A record that lists none says nothing
    /// of them.
    pub fn differs(&self, mine: &Settings) -> bool {
        let salt = self.salt.as_ref().and_then(|v| v.as_str());
        let mine = mine.hashed(salt.unwrap_or_default());
        Settings::given(self.settings.as_ref()).is_some_and(|theirs| theirs != mine)
    }

    /// Whether the service was started with one of the settings `names`.
    pub fn has_any(&self, names: &[&str]) -> bool {
        Settings::given(self.settings.as_ref()).is_some_and(|theirs| theirs.has_any(names))
    }

    /// Whether the service answers proofs. A record without the mark comes from a
    /// version that does not, and the app does not send it the token.
    fn proves(&self) -> bool {
        matches!(&self.proof, Some(serde_json::Value::Number(n)) if n.as_i64().is_some_and(|v| v >= PROOF_VERSION))
    }
}

/// The settings of a store besides its path, by name, as one of its clients gives them
/// or its service has them. CPersona refuses a client whose settings differ from the
/// service's. A value can be an API key: values are only compared here, and neither
/// printed nor sent anywhere.
#[derive(Clone, Default, PartialEq)]
pub struct Settings(BTreeMap<String, String>);

impl Settings {
    /// Those a record or a note holds by name; None when it holds none.
    pub fn given(settings: Option<&serde_json::Value>) -> Option<Settings> {
        let settings = settings?.as_object()?;
        let text = |v: &serde_json::Value| v.as_str().map_or_else(|| v.to_string(), str::to_owned);
        Some(settings.iter().map(|(n, v)| (n.clone(), text(v))).collect())
    }

    /// Whether the store is opened with nothing but its path.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether one of `names` is among them, and not empty.
    pub fn has_any(&self, names: &[&str]) -> bool {
        let given = |name: &&str| self.0.get(*name).is_some_and(|value| !value.is_empty());
        names.iter().any(given)
    }

    /// As a service records them: the start of each value's hash under the service's
    /// own salt (`settings_digest` of CPersona's `service.py`).
    fn hashed(&self, salt: &str) -> Settings {
        let hash = |value: &String| {
            let mac = hmac_sha256(salt.as_bytes(), value.as_bytes());
            mac[..8].iter().map(|b| format!("{b:02x}")).collect()
        };
        Settings(self.0.iter().map(|(n, v)| (n.clone(), hash(v))).collect())
    }
}

/// The store's path is not one of them: it tells which store they are of.
impl FromIterator<(String, String)> for Settings {
    fn from_iter<T: IntoIterator<Item = (String, String)>>(all: T) -> Settings {
        let all = all.into_iter();
        Settings(all.filter(|(n, _)| n != "CPERSONA_DB_PATH").collect())
    }
}

impl fmt::Debug for Settings {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_set().entries(self.0.keys()).finish()
    }
}

/// Why a request got no answer to pass on.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ApiError {
    /// No running service could be reached and proven, or a remote server not be reached.
    Unreachable { message: String },
    /// The service answered with an error.
    Http { status: u16, message: String },
    // Of a remote server alone (`crate::remotes`):
    /// The user has to sign in to it again.
    AuthExpired { message: String },
    /// The system does not trust its certificate, or that of its sign-in server: something
    /// answers there, and it is not known to be that.
    Untrusted { message: String },
    /// It is a CPersona of this version, which has `/api/v1` and does not serve it. AI apps
    /// use it all the same.
    NotOpen { version: String, message: String },
    /// It is a CPersona from before it had `/api/v1`, of this version where it says one. AI
    /// apps use it all the same.
    LegacyServer {
        version: Option<String>,
        message: String,
    },
    /// It keeps the records of each user of a client apart, which `/api/v1` does not do yet.
    PerSubject { message: String },
    /// What was asked for is done for a store on this computer alone.
    LocalOnly { message: String },
    /// No remote server is registered by that id.
    UnknownRemote { message: String },
    /// It is registered, and this version of the app cannot read how: a later one did that.
    UnreadRemote { message: String },
    /// The system's store of secrets, which has the sign-in, cannot be used.
    KeychainUnavailable { message: String },
}

/// The folder services record themselves in: CPersona's own setting, else its default.
pub fn service_dir(home: &Path) -> PathBuf {
    match std::env::var_os("CPERSONA_SERVICE_DIR") {
        Some(dir) if !dir.is_empty() => {
            let dir = PathBuf::from(dir);
            match dir.strip_prefix("~") {
                Ok(rest) => home.join(rest),
                Err(_) => dir,
            }
        }
        _ => home.join(".cpersona").join("services"),
    }
}

/// The records in `dir` of services that answer proofs, newest first. A file that
/// cannot be read as a record is skipped: it may be one being written.
pub fn records(dir: &Path) -> Vec<Record> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<Record> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| fs::read(p).ok())
        .filter_map(|b| serde_json::from_slice::<Record>(&b).ok())
        .filter(Record::proves)
        .collect();
    found.sort_by(|a, b| b.started_at.total_cmp(&a.started_at));
    found
}

/// The first of `found` that answers as a CPersona service, with its answer.
pub fn first_running(found: &[Record]) -> Option<(Record, serde_json::Value)> {
    found.iter().find_map(|r| match get(r, "instance", &[]) {
        Ok(v) if v.get("service").and_then(|s| s.as_str()) == Some("cpersona") => {
            Some((r.clone(), v))
        }
        _ => None,
    })
}

fn framed(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    for part in parts {
        out.extend_from_slice(&(part.len() as u32).to_be_bytes());
        out.extend_from_slice(part);
    }
    out
}

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut mac =
        <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("HMAC takes a key of any length");
    mac.update(message);
    mac.finalize().into_bytes().into()
}

/// The proof a service holding `token` gives for `nonce` on `port`, in hex.
pub fn proof_answer(token: &str, nonce: &[u8], port: u16) -> String {
    let key = hmac_sha256(token.as_bytes(), KEY_LABEL);
    let mac = hmac_sha256(
        &key,
        &framed(&[PROOF_LABEL, nonce, port.to_string().as_bytes()]),
    );
    mac.iter().map(|b| format!("{b:02x}")).collect()
}

/// Constant-time comparison, so the answer is not checked a byte at a time.
pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

struct Head {
    status: u16,
    content_length: Option<usize>,
    chunked: bool,
    closes: bool,
}

fn parse_head(head: &[u8]) -> Result<Head, String> {
    let text = std::str::from_utf8(head).map_err(|_| "the answer is not an HTTP response")?;
    let mut lines = text.split("\r\n");
    let first = lines.next().unwrap_or_default();
    let mut parts = first.splitn(3, ' ');
    let version = parts.next().unwrap_or_default();
    let status = parts
        .next()
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|_| version.starts_with("HTTP/1."))
        .ok_or("the answer is not an HTTP response")?;
    let mut out = Head {
        status,
        content_length: None,
        chunked: false,
        closes: version == "HTTP/1.0",
    };
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let (name, value) = (
            name.trim().to_ascii_lowercase(),
            value.trim().to_ascii_lowercase(),
        );
        match name.as_str() {
            "content-length" => {
                out.content_length = Some(
                    value
                        .parse()
                        .map_err(|_| "the answer has no usable length")?,
                );
            }
            "transfer-encoding" => out.chunked = value.split(',').any(|v| v.trim() == "chunked"),
            "connection" => out.closes |= value.split(',').any(|v| v.trim() == "close"),
            _ => {}
        }
    }
    Ok(out)
}

/// Why a connection to a recorded port was not proven.
struct Unproven {
    message: String,
    /// Whether the connection was taken and the time for the answer ran out.
    late: bool,
}

impl Unproven {
    fn unanswered(what: &str, e: io::Error) -> Unproven {
        Unproven {
            message: format!("{what}: {e}"),
            // A wait that ran out is the one or the other, by system.
            late: matches!(
                e.kind(),
                io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
            ),
        }
    }
}

impl From<String> for Unproven {
    fn from(message: String) -> Unproven {
        Unproven {
            message,
            late: false,
        }
    }
}

impl From<&str> for Unproven {
    fn from(message: &str) -> Unproven {
        message.to_owned().into()
    }
}

/// Prove that what listens on `stream` holds `token`. Nothing but the question,
/// which does not carry the token, is sent before the answer matches.
fn prove(stream: &mut TcpStream, token: &str, port: u16) -> Result<(), Unproven> {
    let mut nonce = [0u8; NONCE_BYTES];
    getrandom::fill(&mut nonce).map_err(|e| format!("no random nonce: {e}"))?;
    let mut question = format!(
        "POST /api/v1/proof HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\
         Content-Type: application/octet-stream\r\nContent-Length: {NONCE_BYTES}\r\n\r\n"
    )
    .into_bytes();
    question.extend_from_slice(&nonce);
    stream
        .write_all(&question)
        .map_err(|e| Unproven::unanswered("the proof could not be sent", e))?;

    // Read exactly to the end of the answer: the request is sent next on this
    // connection, and nothing else may be waiting on it.
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > MAX_PROOF_HEAD {
            return Err("the answer to the proof is not an HTTP response".into());
        }
        match stream.read(&mut byte) {
            Ok(0) => return Err("the connection closed before the proof was answered".into()),
            Ok(_) => buf.push(byte[0]),
            Err(e) => return Err(Unproven::unanswered("the proof was not answered", e)),
        }
    };
    let head = parse_head(&buf[..head_end])?;
    if head.chunked || head.closes {
        return Err("the answer to the proof cannot be used on this connection".into());
    }
    let length = head
        .content_length
        .filter(|n| *n <= ANSWER_BYTES)
        .ok_or("the answer to the proof has no usable length")?;
    let mut body = vec![0u8; length];
    stream
        .read_exact(&mut body)
        .map_err(|e| Unproven::unanswered("the proof was not answered", e))?;
    if head.status != 200 {
        return Err(format!("the proof was answered with HTTP {}", head.status).into());
    }
    if !same(&body, proof_answer(token, &nonce, port).as_bytes()) {
        return Err("the answer to the proof does not match the service's record".into());
    }
    Ok(())
}

fn decode_chunked(mut body: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let line_end = body
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or("a chunked body is cut short")?;
        let size_text =
            std::str::from_utf8(&body[..line_end]).map_err(|_| "a chunk size is not text")?;
        let size =
            usize::from_str_radix(size_text.split(';').next().unwrap_or_default().trim(), 16)
                .map_err(|_| "a chunk size is not a number")?;
        body = &body[line_end + 2..];
        if size == 0 {
            return Ok(out);
        }
        if body.len() < size + 2 {
            return Err("a chunked body is cut short".into());
        }
        out.extend_from_slice(&body[..size]);
        body = &body[size + 2..];
    }
}

/// `query` as it stands after a route: nothing when there is none.
pub fn query_text(query: &[(String, String)]) -> String {
    let pairs = query.iter();
    let pairs: Vec<String> = pairs
        .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
        .collect();
    match pairs.is_empty() {
        true => String::new(),
        false => format!("?{}", pairs.join("&")),
    }
}

/// Characters a query may carry as they are; everything else is percent-encoded.
fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// A route is one lowercase name: never a path of its own, nor a query.
fn valid_route(route: &str) -> bool {
    !route.is_empty()
        && route.len() <= 32
        && route
            .bytes()
            .all(|b| b.is_ascii_lowercase() || matches!(b, b'_' | b'-'))
}

/// A connection to the service `record` describes, proven to hold its token.
fn proven(record: &Record) -> Result<TcpStream, Unproven> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, record.port));
    // One that cannot be made is not late, even when the time for it ran out: the system
    // makes it for a busy service too, and Windows can take longer than this to refuse one to
    // a port nothing listens on.
    let mut stream =
        TcpStream::connect_timeout(&address, CONNECT_TIMEOUT).map_err(|e| e.to_string())?;
    stream
        .set_read_timeout(Some(PROVE_TIMEOUT))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(PROVE_TIMEOUT))
        .map_err(|e| e.to_string())?;
    prove(&mut stream, &record.token, record.port)?;
    Ok(stream)
}

/// What a service said to its proof.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Life {
    /// It is not there.
    #[default]
    Ended,
    /// Something took the connection and is late with its answer.
    Late,
    /// It answered, so its record is its own.
    Proven,
}

impl Life {
    /// Whether it is taken to run (see [`answers`]).
    pub fn runs(self) -> bool {
        self != Life::Ended
    }
}

/// Ask the service `record` describes for its proof, and nothing more.
pub fn life(record: &Record) -> Life {
    match proven(record) {
        Ok(_) => Life::Proven,
        Err(why) if why.late => Life::Late,
        Err(_) => Life::Ended,
    }
}

/// Whether the service `record` describes runs now: it answers the proof, and is
/// asked nothing more. The proof carries no token and the service does not count it
/// as use, so asking does not keep an idle service from stopping, as a request with
/// the token would.
///
/// One that takes the connection and is late with its answer runs too: it has much to do.
/// Taken for one that has ended, it would be said to have stopped, and the embedding server
/// would be stopped under its work. Another program that took the port of a service that has
/// ended is told from it by its answer; one that says nothing at all is not.
pub fn answers(record: &Record) -> bool {
    life(record).runs()
}

/// GET `/api/v1/<route>` from the service `record` describes, on a proven connection.
pub fn get(
    record: &Record,
    route: &str,
    query: &[(String, String)],
) -> Result<serde_json::Value, ApiError> {
    request(record, route, query, None, patience(route))
}

/// POST `body` to `/api/v1/<route>` of the service `record` describes, on a proven
/// connection. When it cannot be reached after the request went out, the service may
/// have done what was asked all the same.
pub fn post(
    record: &Record,
    route: &str,
    body: &serde_json::Value,
) -> Result<serde_json::Value, ApiError> {
    post_within(record, route, body, READ_TIMEOUT)
}

/// As `post`, for a route that answers only once a long work is done: waits up to `wait`
/// for the answer.
pub fn post_within(
    record: &Record,
    route: &str,
    body: &serde_json::Value,
    wait: Duration,
) -> Result<serde_json::Value, ApiError> {
    request(record, route, &[], Some(body), wait)
}

/// Ask each of `asked`, services recorded in `dir`, to stop through its own stop route,
/// and wait up to `wait` for those that took the request to end. A service removes its
/// record as it ends, after its last answer; its port closes before that. Whether none of
/// them runs any more, as `answers` tells it: one still finishing after `wait` takes no new
/// request, and one too busy to take the request has not stopped.
pub fn stop(dir: &Path, asked: &[Record], wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    let told: Vec<&Record> = asked
        .iter()
        .filter(|r| post(r, "stop", &serde_json::json!({})).is_ok())
        .collect();
    let recorded = |r: &&Record| records(dir).iter().any(|now| now.token == r.token);
    while told.iter().any(recorded) && Instant::now() < deadline {
        thread::sleep(STOP_LOOK_EVERY);
    }
    !asked.iter().any(answers)
}

/// The names of the tools the service `record` describes shows a client that asks for the
/// list `surface` ("default", the short one, or "full"), as it answers MCP's own
/// `tools/list`. The question names no connection, so no client's list changes by it.
pub fn tools(record: &Record, surface: &str) -> Result<Vec<String>, ApiError> {
    let ask = serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"});
    // The transport answers only a client that takes both forms.
    let headers = format!(
        "Accept: application/json, text/event-stream\r\nX-CPersona-Tool-Surface: {surface}\r\n"
    );
    let (status, body) = exchange(record, "/mcp/", &headers, Some(&ask), READ_TIMEOUT)?;
    let names = (status == 200).then(|| listed(&body)).flatten();
    names.ok_or_else(|| ApiError::Http {
        status,
        message: "the service did not list its tools".into(),
    })
}

/// The result in an MCP answer, sent as JSON or as an event that carries it.
pub fn mcp_result(body: &[u8]) -> Option<serde_json::Value> {
    std::str::from_utf8(body)
        .ok()?
        .lines()
        .map(|line| line.strip_prefix("data:").unwrap_or(line))
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .find_map(|message| message.get("result").cloned())
}

/// The tools' names in an answer to `tools/list`. None when it is not the whole list: a name
/// it lacks would be taken for a tool CPersona does not have.
fn listed(body: &[u8]) -> Option<Vec<String>> {
    let result = mcp_result(body)?;
    if result.get("nextCursor").is_some_and(|next| !next.is_null()) {
        return None;
    }
    let names: Vec<String> = result
        .get("tools")?
        .as_array()?
        .iter()
        .map(|tool| Some(tool.get("name")?.as_str()?.to_owned()))
        .collect::<Option<_>>()?;
    (!names.is_empty()).then_some(names)
}

fn request(
    record: &Record,
    route: &str,
    query: &[(String, String)],
    body: Option<&serde_json::Value>,
    wait: Duration,
) -> Result<serde_json::Value, ApiError> {
    if !valid_route(route) {
        return Err(ApiError::Http {
            status: 400,
            message: format!("not a route: {route:?}"),
        });
    }
    let target = format!("/api/v1/{route}{}", query_text(query));
    let headers = "Accept: application/json\r\n";
    let (status, body) = exchange(record, &target, headers, body, wait)?;
    answered(status, &body)
}

/// What an answer of `/api/v1` says: its JSON, or why there is none.
pub fn answered(status: u16, body: &[u8]) -> Result<serde_json::Value, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body).map_err(|_| ApiError::Http {
        status,
        message: "the answer is not JSON".into(),
    })?;
    if !(200..300).contains(&status) {
        let message = value
            .get("error")
            .and_then(|e| e.as_str())
            .unwrap_or("the service refused the request");
        return Err(ApiError::Http {
            status,
            message: message.to_string(),
        });
    }
    Ok(value)
}

/// Sends one request, a POST when it has a body, to `target` of the service `record`
/// describes, on a proven connection, and returns the status and the body it answers with.
/// `headers` are whole lines, and `wait` is how long nothing may come before it is given up.
fn exchange(
    record: &Record,
    target: &str,
    headers: &str,
    body: Option<&serde_json::Value>,
    wait: Duration,
) -> Result<(u16, Vec<u8>), ApiError> {
    let unreachable = |message: String| ApiError::Unreachable { message };
    let mut stream = proven(record).map_err(|why| unreachable(why.message))?;
    let body = body.map(|b| b.to_string());
    let (method, about_body) = match &body {
        None => ("GET", String::new()),
        Some(body) => (
            "POST",
            format!(
                "Content-Type: application/json\r\nContent-Length: {}\r\n",
                body.len()
            ),
        ),
    };
    let request = format!(
        "{method} {target} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n\
         {headers}{about_body}Connection: close\r\n\r\n{}",
        record.port,
        record.token,
        body.unwrap_or_default()
    );
    stream
        .set_read_timeout(Some(wait))
        .map_err(|e| unreachable(e.to_string()))?;
    stream
        .write_all(request.as_bytes())
        .map_err(|e| unreachable(e.to_string()))?;
    let mut raw = Vec::new();
    stream
        .take(MAX_RESPONSE as u64 + 1)
        .read_to_end(&mut raw)
        .map_err(|e| unreachable(format!("the service did not answer: {e}")))?;
    if raw.len() > MAX_RESPONSE {
        return Err(unreachable("the answer is too long".into()));
    }
    let head_end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| unreachable("the answer is not an HTTP response".into()))?;
    let head = parse_head(&raw[..head_end]).map_err(unreachable)?;
    let rest = &raw[head_end + 4..];
    let body = if head.chunked {
        decode_chunked(rest).map_err(unreachable)?
    } else if let Some(n) = head.content_length {
        rest.get(..n)
            .ok_or_else(|| unreachable("the answer is cut short".into()))?
            .to_vec()
    } else {
        rest.to_vec()
    };
    Ok((head.status, body))
}

/// A stand-in for a service, for this file's tests and those of what acts on services.
#[cfg(test)]
pub mod standin {
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    use super::*;

    /// A service that runs until it is asked to stop or the test ends.
    pub struct Standin {
        pub record: Record,
        /// The first line of each request it was asked with the token.
        asked: Arc<Mutex<Vec<String>>>,
        served: Option<thread::JoinHandle<()>>,
        over: Arc<AtomicBool>,
    }

    /// What a stand-in does when it is asked to stop.
    #[derive(Clone, Copy, PartialEq)]
    pub enum Stops {
        /// Refuses.
        Never,
        /// Closes its port, finishes for this long and then removes its record.
        After(Duration),
        /// Ends and leaves its record behind.
        Untidily,
        /// Never hears of it: it takes a connection and answers nothing on it, not the
        /// proof either, as one with too much to do.
        Silent,
        /// Refuses, and answers all but the proof only after `LATE`.
        Late,
    }

    pub const LATE: Duration = Duration::from_millis(300);

    impl Standin {
        /// One recorded in `dir` for `store`, which answers `says` to all but the proof and
        /// the request to stop: as an error when it names one, as CPersona's errors do.
        pub fn new(dir: &Path, store: &str, says: &'static str, stops: Stops) -> Standin {
            fs::create_dir_all(dir).unwrap();
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            listener.set_nonblocking(true).unwrap();
            let port = listener.local_addr().unwrap().port();
            let token = format!("token-{port}");
            let file = dir.join(format!("{port}.json"));
            let body =
                serde_json::json!({"store": store, "port": port, "token": token, "proof": 1});
            fs::write(&file, body.to_string()).unwrap();
            let asked = Arc::new(Mutex::new(Vec::new()));
            let over = Arc::new(AtomicBool::new(false));
            let served = {
                let (asked, over, token) = (asked.clone(), over.clone(), token.clone());
                thread::spawn(move || {
                    let mut stopping = false;
                    let mut unanswered = Vec::new();
                    while !stopping && !over.load(Ordering::Relaxed) {
                        let Ok((mut s, _)) = listener.accept() else {
                            thread::sleep(Duration::from_millis(5));
                            continue;
                        };
                        if stops == Stops::Silent {
                            unanswered.push(s);
                            continue;
                        }
                        s.set_nonblocking(false).unwrap();
                        let line = answer(&mut s, &token, port, says, stops);
                        stopping = !matches!(stops, Stops::Never | Stops::Late)
                            && line.as_deref() == Some("POST /api/v1/stop HTTP/1.1");
                        asked.lock().unwrap().extend(line);
                    }
                    drop(listener);
                    if let Stops::After(finishes) = stops {
                        let ends = Instant::now() + finishes;
                        while Instant::now() < ends && !over.load(Ordering::Relaxed) {
                            thread::sleep(Duration::from_millis(5));
                        }
                        let _ = fs::remove_file(&file);
                    }
                })
            };
            let record = records(dir)
                .into_iter()
                .find(|r| r.token == token)
                .expect("the record just written");
            Standin {
                record,
                asked,
                served: Some(served),
                over,
            }
        }

        pub fn asked(&self) -> Vec<String> {
            self.asked.lock().unwrap().clone()
        }
    }

    impl Drop for Standin {
        fn drop(&mut self) {
            self.over.store(true, Ordering::Relaxed);
            let _ = self.served.take().map(thread::JoinHandle::join);
        }
    }

    /// Answer the proof and one request after it, and give that request's first line. None
    /// for a client that only asked the proof.
    fn answer(
        s: &mut TcpStream,
        token: &str,
        port: u16,
        says: &str,
        stops: Stops,
    ) -> Option<String> {
        loop {
            let mut head = Vec::new();
            let mut b = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") {
                if !matches!(s.read(&mut b), Ok(1)) {
                    return None;
                }
                head.push(b[0]);
            }
            let mut body = vec![0u8; body_length(&head)];
            s.read_exact(&mut body).ok()?;
            let line = String::from_utf8_lossy(&head).lines().next()?.to_owned();
            let proof = line.starts_with("POST /api/v1/proof ");
            if stops == Stops::Late && !proof {
                thread::sleep(LATE);
            }
            let (status, said) = if proof {
                (200, proof_answer(token, &body, port))
            } else if !line.starts_with("POST /api/v1/stop ") {
                let status = if says.contains(r#""error":"#) {
                    429
                } else {
                    200
                };
                (status, says.to_owned())
            } else if !matches!(stops, Stops::Never | Stops::Late) {
                (200, r#"{"stopping":true}"#.to_owned())
            } else {
                (500, r#"{"error":"no"}"#.to_owned())
            };
            let length = said.len();
            write!(
                s,
                "HTTP/1.1 {status} X\r\ncontent-length: {length}\r\n\r\n{said}"
            )
            .ok()?;
            if !proof {
                return Some(line);
            }
        }
    }

    /// How long the body is that `head`, a request's, announces.
    pub fn body_length(head: &[u8]) -> usize {
        let text = String::from_utf8_lossy(head).to_ascii_lowercase();
        text.lines()
            .find_map(|line| line.strip_prefix("content-length:")?.trim().parse().ok())
            .unwrap_or(0)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::standin::{Standin, Stops, body_length};
    use super::*;
    use std::net::TcpListener;

    // Computed with the service's own formula (cpersona/_vendored_mcp_common/service_proof.py, `answer`).
    #[test]
    fn the_proof_matches_the_services_formula() {
        let nonce: Vec<u8> = (0u8..32).collect();
        assert_eq!(
            proof_answer("test-token", &nonce, 54321),
            "a0f94c74bb6accfac522d67418021d045291702f8199fcf51fed4151b7007293"
        );
        // The port is part of what is proven.
        assert_eq!(
            proof_answer("test-token", &nonce, 54322),
            "565adc3fdec1d1a2d74c6832544303dd3c36674fe1cb2d04dc7b01c4716a40d2"
        );
    }

    /// A record of a service for `store`.
    pub(crate) fn record_of(port: u16, token: &str, store: &str) -> Record {
        Record {
            store: Some(store.into()),
            ..record(port, token)
        }
    }

    fn record(port: u16, token: &str) -> Record {
        Record {
            port,
            token: token.into(),
            started_at: 1.0,
            proof: Some(serde_json::json!(1)),
            store: None,
            version: None,
            pid: None,
            settings: None,
            salt: None,
        }
    }

    /// A stand-in for the service: answers the proof with `proof_token`'s answer,
    /// then answers one request, and hands back what that request said.
    pub(crate) fn serve_once(
        proof_token: &'static str,
        status: u16,
        body: &'static str,
    ) -> (u16, thread::JoinHandle<String>) {
        let (port, served) = serve_each(proof_token, status, [body]);
        (
            port,
            thread::spawn(move || served.join().unwrap().remove(0)),
        )
    }

    /// As `serve_once`, for one connection after another: each gets the next of `bodies`.
    pub(crate) fn serve_each<const N: usize>(
        proof_token: &'static str,
        status: u16,
        bodies: [&'static str; N],
    ) -> (u16, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let answer_next = move |body: &'static str| {
            let (mut s, _) = listener.accept().unwrap();
            let mut head = Vec::new();
            let mut b = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") {
                s.read_exact(&mut b).unwrap();
                head.push(b[0]);
            }
            assert!(
                head.starts_with(b"POST /api/v1/proof "),
                "the proof comes first"
            );
            assert!(
                !String::from_utf8_lossy(&head).contains("Bearer"),
                "the proof never carries the token"
            );
            let mut nonce = [0u8; NONCE_BYTES];
            s.read_exact(&mut nonce).unwrap();
            let answer = proof_answer(proof_token, &nonce, port);
            write!(
                s,
                "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n{answer}",
                answer.len()
            )
            .unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                match s.read(&mut b) {
                    Ok(1) => request.push(b[0]),
                    _ => break,
                }
            }
            let mut sent = vec![0u8; body_length(&request)];
            s.read_exact(&mut sent).unwrap();
            request.extend(sent);
            // A client that refused the proof has closed the connection, and writing to
            // it fails on some systems (Linux: a broken pipe); there is no one to answer.
            let _ = write!(
                s,
                "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            );
            String::from_utf8(request).unwrap()
        };
        let served = thread::spawn(move || bodies.map(answer_next).into());
        (port, served)
    }

    #[test]
    fn an_answer_is_waited_for_as_long_as_was_asked() {
        let dir = std::env::temp_dir().join(format!("cpp-service-slow-{}", std::process::id()));
        let slow = |wait| {
            let service = Standin::new(&dir, "/a.db", r#"{"ok":true}"#, Stops::Late);
            post_within(&service.record, "repair", &serde_json::json!({}), wait)
        };
        assert!(slow(standin::LATE * 20).is_ok());
        assert!(matches!(
            slow(standin::LATE / 10),
            Err(ApiError::Unreachable { .. })
        ));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_stores_health_alone_is_waited_for_longer_than_a_read() {
        // The service's own limit, and time for it to say that it was reached.
        let gives_up = Duration::from_secs(120);
        assert!(patience("health") >= gives_up + Duration::from_secs(20));
        assert!(patience("health") <= gives_up * 2);
        for route in ["state", "overview", "memories", "instance"] {
            assert_eq!(patience(route), READ_TIMEOUT, "{route}");
        }
    }

    #[test]
    fn a_proven_service_gets_the_request_with_the_token() {
        let (port, served) = serve_once("right", 200, r#"{"counts":{"memories":3}}"#);
        let value = get(
            &record(port, "right"),
            "overview",
            &[("q".into(), "a b&c".into())],
        )
        .unwrap();
        assert_eq!(value["counts"]["memories"], 3);
        let request = served.join().unwrap();
        assert!(
            request.starts_with("GET /api/v1/overview?q=a%20b%26c HTTP/1.1\r\n"),
            "{request}"
        );
        assert!(request.contains("\r\nAuthorization: Bearer right\r\n"));
    }

    #[test]
    fn a_post_sends_its_body_as_json_with_the_token() {
        let (port, served) = serve_once("right", 200, r#"{"ok":true}"#);
        let body = serde_json::json!({"choice": "é"});
        let value = post(&record(port, "right"), "tool-surface", &body).unwrap();
        assert_eq!(value["ok"], true);
        let request = served.join().unwrap();
        let (head, sent) = request.split_once("\r\n\r\n").unwrap();
        assert!(
            head.starts_with("POST /api/v1/tool-surface HTTP/1.1\r\n"),
            "{head}"
        );
        for line in [
            "Authorization: Bearer right",
            "Content-Type: application/json",
        ] {
            assert!(head.lines().any(|l| l == line), "{line}: {head}");
        }
        assert_eq!(sent, r#"{"choice":"é"}"#);
    }

    /// The tools of `body`, as a service answers `tools/list` with it.
    fn tools_of(status: u16, body: &'static str) -> Result<Vec<String>, ApiError> {
        let (port, served) = serve_once("right", status, body);
        let answer = tools(&record(port, "right"), "full");
        served.join().unwrap();
        answer
    }

    #[test]
    fn a_tool_list_is_asked_of_the_mcp_route_by_the_lists_name() {
        let (port, served) = serve_once(
            "right",
            200,
            "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"tools\":[{\"name\":\"recall\",\"description\":\"d\"},{\"name\":\"store\"}]}}\r\n\r\n",
        );
        assert_eq!(
            tools(&record(port, "right"), "default").unwrap(),
            ["recall", "store"]
        );
        let request = served.join().unwrap();
        let (head, sent) = request.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("POST /mcp/ HTTP/1.1\r\n"), "{head}");
        for line in [
            "Authorization: Bearer right",
            "Accept: application/json, text/event-stream",
            "X-CPersona-Tool-Surface: default",
        ] {
            assert!(head.lines().any(|l| l == line), "{line}: {head}");
        }
        // A named connection would be kept by the service, with the list it was shown.
        assert!(!head.contains("X-CPersona-Connection"), "{head}");
        let sent: serde_json::Value = serde_json::from_str(sent).unwrap();
        assert_eq!(sent["method"], "tools/list");
    }

    #[test]
    fn a_tool_list_that_is_not_whole_is_not_a_list() {
        assert_eq!(
            tools_of(
                200,
                r#"{"result":{"tools":[{"name":"recall"}],"nextCursor":null}}"#
            )
            .unwrap(),
            ["recall"]
        );
        for (status, body) in [
            (
                200,
                r#"{"result":{"tools":[{"name":"recall"}],"nextCursor":"2"}}"#,
            ),
            (200, r#"{"result":{"tools":[{"name":"recall"},{}]}}"#),
            (200, r#"{"result":{"tools":[]}}"#),
            (200, r#"{"error":{"code":-32600,"message":"no"}}"#),
            (200, "not an answer"),
            (503, r#"{"result":{"tools":[{"name":"recall"}]}}"#),
        ] {
            assert_eq!(
                tools_of(status, body),
                Err(ApiError::Http {
                    status,
                    message: "the service did not list its tools".into()
                }),
                "{body}"
            );
        }
    }

    #[test]
    fn a_service_that_cannot_prove_the_token_is_sent_no_post() {
        let (port, served) = serve_once("wrong", 200, "{}");
        let err = post(
            &record(port, "right"),
            "tool-surface",
            &serde_json::json!({}),
        )
        .unwrap_err();
        assert!(matches!(err, ApiError::Unreachable { .. }), "{err:?}");
        assert_eq!(served.join().unwrap(), "");
    }

    #[test]
    fn a_service_that_cannot_prove_the_token_is_not_sent_it() {
        let (port, served) = serve_once("wrong", 200, "{}");
        let err = get(&record(port, "right"), "overview", &[]).unwrap_err();
        assert!(matches!(err, ApiError::Unreachable { .. }), "{err:?}");
        // The stand-in reads until the connection ends: nothing came after the proof.
        assert_eq!(served.join().unwrap(), "");
    }

    #[test]
    fn an_error_answer_carries_the_services_message() {
        let (port, served) = serve_once(
            "right",
            409,
            r#"{"ok":false,"error":"The store cannot be read."}"#,
        );
        let err = get(&record(port, "right"), "overview", &[]).unwrap_err();
        assert_eq!(
            err,
            ApiError::Http {
                status: 409,
                message: "The store cannot be read.".into()
            }
        );
        served.join().unwrap();
    }

    #[test]
    fn a_refusal_reaches_the_screens_with_its_status() {
        // The screens tell a service without a feature by the status, so the names and
        // the values are the ones src/api.ts reads.
        let (port, served) = serve_once(
            "right",
            400,
            r#"{"ok":false,"error":"sort is one of new, old, recalled"}"#,
        );
        let err = get(&record(port, "right"), "search", &[]).unwrap_err();
        served.join().unwrap();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            serde_json::json!({
                "kind": "http",
                "status": 400,
                "message": "sort is one of new, old, recalled"
            })
        );
        let gone = ApiError::Unreachable {
            message: "no service".into(),
        };
        assert_eq!(
            serde_json::to_value(&gone).unwrap(),
            serde_json::json!({ "kind": "unreachable", "message": "no service" })
        );
    }

    /// What the stand-in was asked after the proof, once it is done; a test fails
    /// rather than waits when the stand-in was never asked at all.
    fn asked_after_proof(served: thread::JoinHandle<String>) -> String {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while !served.is_finished() {
            assert!(
                std::time::Instant::now() < deadline,
                "the stand-in was not asked the proof"
            );
            thread::sleep(Duration::from_millis(10));
        }
        served.join().unwrap()
    }

    #[test]
    fn a_running_service_is_told_by_the_proof_alone() {
        let (port, served) = serve_once("right", 200, "{}");
        assert!(answers(&record(port, "right")));
        // Nothing came after the proof: no request with the token, which the service
        // would count as use.
        assert_eq!(asked_after_proof(served), "");
    }

    #[test]
    fn a_service_that_cannot_prove_the_token_does_not_answer() {
        let (port, served) = serve_once("wrong", 200, "{}");
        assert!(!answers(&record(port, "right")));
        assert_eq!(asked_after_proof(served), "");
    }

    #[test]
    fn a_port_nothing_listens_on_does_not_answer() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        assert!(!answers(&record(port, "right")));
    }

    #[test]
    fn a_service_too_busy_to_answer_in_time_runs_and_has_not_stopped() {
        let service = Alone::new("silent", Stops::Silent);
        assert!(answers(&service.1.record));
        let started = Instant::now();
        assert!(!service.stop(LONG));
        // It did not take the request, so there is nothing to wait for.
        assert!(started.elapsed() < LONG);
    }

    #[test]
    fn a_program_that_ends_the_connection_instead_of_answering_is_no_service() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        // Once it has read the question, or before: the system ends the two differently.
        for read in [NONCE_BYTES, 0] {
            std::thread::scope(|scope| {
                scope.spawn(|| {
                    let (mut s, _) = listener.accept().unwrap();
                    let mut head = Vec::new();
                    let mut b = [0u8; 1];
                    while read > 0 && !head.ends_with(b"\r\n\r\n") {
                        s.read_exact(&mut b).unwrap();
                        head.push(b[0]);
                    }
                    s.read_exact(&mut vec![0u8; read]).unwrap();
                });
                assert!(!answers(&record(port, "right")), "{read}");
            });
        }
    }

    #[test]
    fn a_record_names_its_store_and_version() {
        let r: Record = serde_json::from_str(
            r#"{"key":"k","store":"/s.db","port":1,"pid":7,"token":"t","version":"2.7.0b1","started_at":1,"proof":1}"#,
        )
        .unwrap();
        assert_eq!((r.store(), r.version()), (Some("/s.db"), Some("2.7.0b1")));
        // A store or a version that is not text does not cost the record.
        let odd: Record =
            serde_json::from_str(r#"{"store":null,"port":1,"token":"t","version":2,"proof":1}"#)
                .unwrap();
        assert_eq!((odd.store(), odd.version()), (None, None));
    }

    #[test]
    fn a_post_carries_its_body_and_the_token_on_a_proven_connection() {
        let (port, served) = serve_once("right", 200, r#"{"stopping":true}"#);
        let body = serde_json::json!({"note": "\u{e9}"});
        let value = post(&record(port, "right"), "stop", &body).unwrap();
        assert_eq!(value["stopping"], true);
        let request = served.join().unwrap();
        assert!(
            request.starts_with("POST /api/v1/stop HTTP/1.1\r\n"),
            "{request}"
        );
        assert!(request.contains("\r\nAuthorization: Bearer right\r\n"));
        // Its length is in bytes, not in characters.
        assert!(request.contains("\r\nContent-Length: 13\r\n"), "{request}");
        assert!(
            request.ends_with("\r\n\r\n{\"note\":\"\u{e9}\"}"),
            "{request}"
        );

        let (port, served) = serve_once("wrong", 200, "{}");
        assert!(post(&record(port, "right"), "stop", &body).is_err());
        assert_eq!(asked_after_proof(served), "");
        let err = post(&record(1, "t"), "../stop", &body).unwrap_err();
        assert!(matches!(err, ApiError::Http { status: 400, .. }), "{err:?}");
    }

    const LONG: Duration = Duration::from_secs(20);

    /// A stand-in recorded in a folder of its own, which is removed with it.
    struct Alone(PathBuf, Standin);

    impl Alone {
        fn new(name: &str, stops: Stops) -> Alone {
            let dir = std::env::temp_dir().join(format!("cpp-stop-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            let service = Standin::new(&dir, "/s.db", "{}", stops);
            Alone(dir, service)
        }

        fn stop(&self, wait: Duration) -> bool {
            stop(&self.0, std::slice::from_ref(&self.1.record), wait)
        }
    }

    impl Drop for Alone {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_service_asked_to_stop_is_waited_for_until_it_has_finished() {
        let finishes = Duration::from_millis(400);
        let service = Alone::new("finishes", Stops::After(finishes));
        assert!(answers(&service.1.record));
        let started = Instant::now();
        assert!(service.stop(LONG));
        // Neither when it answers that it stops nor when its port closes: it still
        // finishes what it was asked before.
        assert!(started.elapsed() >= finishes);
        assert!(started.elapsed() < LONG / 2);
        assert_eq!(service.1.asked(), ["POST /api/v1/stop HTTP/1.1"]);
    }

    #[test]
    fn a_service_that_does_not_take_the_request_has_not_stopped() {
        let service = Alone::new("refuses", Stops::Never);
        let started = Instant::now();
        assert!(!service.stop(LONG));
        // There is nothing to wait for.
        assert!(started.elapsed() < LONG / 2);
    }

    #[test]
    fn a_service_that_answers_no_more_has_stopped_even_when_its_record_stays() {
        let wait = Duration::from_millis(300);
        for (name, stops) in [("slow", Stops::After(LONG)), ("untidy", Stops::Untidily)] {
            let service = Alone::new(name, stops);
            assert!(service.stop(wait), "{name}");
            assert_eq!(records(&service.0).len(), 1, "{name}");
        }
    }

    #[test]
    fn a_record_whose_service_is_gone_has_nothing_to_stop() {
        let service = Alone::new("gone", Stops::Untidily);
        assert!(service.stop(Duration::ZERO));
        // Its port is free for any program to take, and no one is waited for.
        let started = Instant::now();
        assert!(service.stop(LONG));
        assert!(started.elapsed() < LONG / 2);
    }

    #[test]
    fn a_stop_is_waited_for_longer_than_the_embedding_server_may_take() {
        // Its STOP_LOCK_WAIT_SECS and FINISH_WAIT_SECS.
        assert!(STOP_WAIT > Duration::from_secs(120 + 60));
    }

    #[test]
    fn a_record_tells_whether_its_service_has_settings_besides_the_stores_path() {
        let told = |settings: serde_json::Value| {
            let record = serde_json::json!({
                "store": "/s.db", "port": 1, "token": "t", "proof": 1, "settings": settings,
            });
            serde_json::from_value::<Record>(record)
                .unwrap()
                .differs(&Settings::default())
        };
        assert!(told(serde_json::json!({
            "CPERSONA_DB_PATH": "0123456789abcdef", "EMBEDDING_MODE": "fedcba9876543210",
        })));
        // The path alone, as CPersona+'s own entry gives it, and records that list none.
        assert!(!told(
            serde_json::json!({"CPERSONA_DB_PATH": "0123456789abcdef"})
        ));
        assert!(!told(serde_json::json!({})));
        assert!(!told(serde_json::Value::Null));
        assert!(!told(serde_json::json!("EMBEDDING_MODE")));
        assert!(!record(1, "t").differs(&Settings::default()));
    }

    #[test]
    fn a_clients_settings_are_compared_with_a_services_as_cpersona_compares_them() {
        let mine = |key: &str| -> Settings {
            let all = [("CPERSONA_DB_PATH", "/s.db"), ("EMBEDDING_API_KEY", key)];
            all.map(|(n, v)| (n.into(), v.into())).into_iter().collect()
        };
        let service = |salt: serde_json::Value| -> Record {
            // Hashed by CPersona 2.7.0b1's settings_digest, from "fixture-key".
            let settings = serde_json::json!({
                "CPERSONA_DB_PATH": "5c61830d68de28d2", "EMBEDDING_API_KEY": "a5783145529474f8",
            });
            serde_json::from_value(serde_json::json!({
                "port": 1, "token": "t", "proof": 1, "settings": settings, "salt": salt,
            }))
            .unwrap()
        };
        let salted = service("fixture-salt".into());
        assert!(!salted.differs(&mine("fixture-key")));
        assert!(salted.differs(&mine("another-key")));
        assert!(salted.differs(&Settings::default()));
        // Not known to be the same, and still a service the screens can read from.
        assert!(service(3.into()).differs(&mine("fixture-key")));
        assert_eq!(
            format!("{:?}", mine("fixture-key")),
            "{\"EMBEDDING_API_KEY\"}"
        );
    }

    #[test]
    fn a_route_is_one_name() {
        for bad in ["", "../stop", "overview?x=1", "Overview", "a/b", "a.b"] {
            let err = get(&record(1, "t"), bad, &[]).unwrap_err();
            assert!(
                matches!(err, ApiError::Http { status: 400, .. }),
                "{bad}: {err:?}"
            );
        }
    }

    #[test]
    fn records_without_the_proof_mark_are_left_out_and_the_newest_comes_first() {
        let dir = std::env::temp_dir().join(format!("cpp-records-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, body: &str| fs::write(dir.join(name), body).unwrap();
        write(
            "a.json",
            r#"{"store":"/a.db","port":1,"token":"t","started_at":10,"proof":1}"#,
        );
        write(
            "b.json",
            r#"{"store":"/b.db","port":2,"token":"t","started_at":20,"proof":1}"#,
        );
        write(
            "old.json",
            r#"{"store":"/old.db","port":3,"token":"t","started_at":30}"#,
        );
        write(
            "bool.json",
            r#"{"store":"/bool.db","port":4,"token":"t","started_at":40,"proof":true}"#,
        );
        write("half.json", r#"{"store":"/half.db","po"#);
        write("note.txt", "not a record");
        let found: Vec<u16> = records(&dir).into_iter().map(|r| r.port).collect();
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, [2, 1]);
    }

    #[test]
    fn chunked_bodies_are_joined() {
        assert_eq!(
            decode_chunked(b"4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n").unwrap(),
            b"{\"a\":1}"
        );
        assert!(decode_chunked(b"9\r\nabc").is_err());
    }
}

#[cfg(test)]
mod live {
    use super::*;

    /// Reads the overview of the newest running service on this machine. Run by hand:
    /// `cargo test -- --ignored live`.
    #[test]
    #[ignore = "needs a running CPersona service"]
    fn live_overview() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let found = records(&service_dir(&home));
        let (record, instance) = first_running(&found).expect("a running service");
        println!(
            "instance: version {} pid {}",
            instance["version"], instance["pid"]
        );
        let overview = get(&record, "overview", &[]).unwrap();
        println!("counts: {}", overview["counts"]);
        if let Some(out) = std::env::var_os("CPP_LIVE_OUT") {
            fs::write(out, overview.to_string()).unwrap();
        }
        assert!(overview["counts"]["memories"].is_number());
    }

    /// Reads the two tool lists: the short one is part of the full one but for the
    /// gateways, which only it shows.
    #[test]
    #[ignore = "needs a running CPersona service"]
    fn live_tool_lists() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let (record, _) = first_running(&records(&service_dir(&home))).expect("a running service");
        let (short, full) = (
            tools(&record, "default").unwrap(),
            tools(&record, "full").unwrap(),
        );
        let (kept, gateways): (Vec<_>, Vec<_>) = short.iter().partition(|n| full.contains(n));
        println!("kept {kept:?}\ngateways {gateways:?}");
        println!(
            "left out {:?}",
            full.iter()
                .filter(|n| !short.contains(n))
                .collect::<Vec<_>>()
        );
        assert!(!kept.is_empty() && kept.len() < full.len());
        assert!(gateways.iter().all(|n| n.ends_with("_ops")));
    }

    /// Reads the first page of each list a screen pages through, as the screens ask
    /// for them, and checks each total against the overview's count.
    #[test]
    #[ignore = "needs a running CPersona service"]
    fn live_lists() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let (record, _) = first_running(&records(&service_dir(&home))).expect("a running service");
        let overview = get(&record, "overview", &[]).unwrap();
        for (route, count) in [("memories", "memories"), ("episodes", "episodes")] {
            let query = [("limit".into(), "3".into()), ("offset".into(), "0".into())];
            let page = get(&record, route, &query).unwrap();
            println!("{route}: total {} rows {}", page["total"], page["rows"]);
            assert_eq!(page["total"], overview["counts"][count], "{route}");
            let rows = page["rows"].as_array().unwrap();
            assert!(rows.len() <= 3);
            assert!(
                rows.iter()
                    .all(|r| r["snippet"].is_string() && r["id"].is_number())
            );
        }
        // The graph view's network: one point per memory drawn, each in the memory list.
        let graph = get(&record, "graph", &[]).unwrap();
        assert_eq!(graph["total"], overview["counts"]["memories"]);
        let nodes = graph["nodes"].as_array().unwrap();
        let memories: Vec<&serde_json::Value> =
            nodes.iter().filter(|n| n["kind"] == "memory").collect();
        println!(
            "graph: total {} shown {} points {} lines {}",
            graph["total"],
            graph["shown"],
            nodes.len(),
            graph["links"].as_array().unwrap().len()
        );
        assert_eq!(graph["shown"].as_u64(), Some(memories.len() as u64));
        assert!(
            memories
                .iter()
                .all(|n| n["mem"].is_number() && n["agent"].is_string())
        );
    }

    /// Asks for a search as the screens do. A service that ranks a search as a recall
    /// does answers an empty query with no rows, and one from before that refuses it;
    /// either is told from what it answers.
    #[test]
    #[ignore = "needs a running CPersona service"]
    fn live_search() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let (record, instance) =
            first_running(&records(&service_dir(&home))).expect("a running service");
        // What the screens tell one service from the next by.
        let (key, version, pid) = (&instance["key"], &instance["version"], &instance["pid"]);
        println!("instance: key {key} version {version} pid {pid}");
        assert!(key.is_string() && version.is_string() && pid.is_number());
        let search = |kind: &str, q: &str, sort: &str| {
            let query = [("sort", sort), ("kind", kind), ("q", q), ("limit", "50")]
                .map(|(k, v)| (k.to_string(), v.to_string()));
            get(&record, "search", &query)
        };
        // What the screens are given for a refusal.
        let refused = |err: ApiError| {
            let seen = serde_json::to_value(err).unwrap();
            println!("refused: {seen}");
            assert_eq!(
                (&seen["kind"], &seen["status"]),
                (&"http".into(), &400.into())
            );
            assert!(seen["message"].as_str().is_some_and(|m| !m.is_empty()));
        };
        refused(search("memories", "", "no-such-order").unwrap_err());
        let empty = match search("memories", "", "relevance") {
            Ok(answer) => answer,
            Err(err) => return refused(err),
        };
        println!("empty query: {empty}");
        assert_eq!(empty["rows"], serde_json::json!([]));
        assert!(empty["vector"].is_null());
        for kind in ["memories", "episodes"] {
            let answer = search(kind, "ログイン login & 設定", "relevance").unwrap();
            println!("{kind}: {answer}");
            assert!(
                answer["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|r| r["snippet"].is_string() && r["id"].is_number())
            );
            assert!(answer["vector"].is_string() || answer["vector"].is_null());
            let agents = &answer["agents"];
            assert!(agents["searched"].as_u64().unwrap() <= agents["readable"].as_u64().unwrap());
        }
    }
}
