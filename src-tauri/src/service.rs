//! Reading a CPersona store through its local service.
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

use std::fs;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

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
const MAX_RESPONSE: usize = 64 * 1024 * 1024;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(1);
const PROVE_TIMEOUT: Duration = Duration::from_secs(3);
const READ_TIMEOUT: Duration = Duration::from_secs(60);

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
    /// The store's settings the service was started with, by name. The values are
    /// hashes, and only the names are looked at.
    #[serde(default)]
    settings: Option<serde_json::Value>,
}

impl Record {
    /// The database the service serves, as the service spells it.
    pub fn store(&self) -> Option<&str> {
        self.store.as_ref().and_then(|v| v.as_str())
    }

    /// The CPersona version the service runs.
    pub fn version(&self) -> Option<&str> {
        self.version.as_ref().and_then(|v| v.as_str())
    }

    /// Whether the service was started with settings of the store besides its path,
    /// which each of its clients has to give alike. A record that lists none says
    /// nothing of them.
    pub fn configures_store(&self) -> bool {
        more_than_path(self.settings.as_ref()).unwrap_or(false)
    }

    /// Whether the service answers proofs. A record without the mark comes from a
    /// version that does not, and the app does not send it the token.
    fn proves(&self) -> bool {
        matches!(&self.proof, Some(serde_json::Value::Number(n)) if n.as_i64().is_some_and(|v| v >= PROOF_VERSION))
    }
}

/// Whether `settings`, the settings of a store by name, hold any besides its path; None
/// when they are not given. Only the names are looked at: a value can be an API key.
pub fn more_than_path(settings: Option<&serde_json::Value>) -> Option<bool> {
    let settings = settings?.as_object()?;
    Some(settings.keys().any(|name| name != "CPERSONA_DB_PATH"))
}

/// Why a request got no answer to pass on.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ApiError {
    /// No running service could be reached and proven.
    Unreachable { message: String },
    /// The service answered with an error.
    Http { status: u16, message: String },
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
fn same(a: &[u8], b: &[u8]) -> bool {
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

/// Prove that what listens on `stream` holds `token`. Nothing but the question,
/// which does not carry the token, is sent before the answer matches.
fn prove(stream: &mut TcpStream, token: &str, port: u16) -> Result<(), String> {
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
        .map_err(|e| format!("the proof could not be sent: {e}"))?;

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
            Err(e) => return Err(format!("the proof was not answered: {e}")),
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
        .map_err(|e| format!("the proof was not answered: {e}"))?;
    if head.status != 200 {
        return Err(format!("the proof was answered with HTTP {}", head.status));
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
fn proven(record: &Record) -> Result<TcpStream, String> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, record.port));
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

/// Whether the service `record` describes runs now: it answers the proof, and is
/// asked nothing more. The proof carries no token and the service does not count it
/// as use, so asking does not keep an idle service from stopping, as a request with
/// the token would.
pub fn answers(record: &Record) -> bool {
    proven(record).is_ok()
}

/// GET `/api/v1/<route>` from the service `record` describes, on a proven connection.
pub fn get(
    record: &Record,
    route: &str,
    query: &[(String, String)],
) -> Result<serde_json::Value, ApiError> {
    request(record, route, query, None)
}

/// POST `body` to `/api/v1/<route>` of the service `record` describes, on a proven
/// connection. When it cannot be reached after the request went out, the service may
/// have done what was asked all the same.
pub fn post(
    record: &Record,
    route: &str,
    body: &serde_json::Value,
) -> Result<serde_json::Value, ApiError> {
    request(record, route, &[], Some(body))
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
    let (status, body) = exchange(record, "/mcp/", &headers, Some(&ask))?;
    let names = (status == 200).then(|| listed(&body)).flatten();
    names.ok_or_else(|| ApiError::Http {
        status,
        message: "the service did not list its tools".into(),
    })
}

/// The tools' names in an answer to `tools/list`, sent as JSON or as an event that carries
/// it. None when it is not the whole list: a name it lacks would be taken for a tool
/// CPersona does not have.
fn listed(body: &[u8]) -> Option<Vec<String>> {
    let result = std::str::from_utf8(body)
        .ok()?
        .lines()
        .map(|line| line.strip_prefix("data:").unwrap_or(line))
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .find_map(|message| message.get("result").cloned())?;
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
) -> Result<serde_json::Value, ApiError> {
    if !valid_route(route) {
        return Err(ApiError::Http {
            status: 400,
            message: format!("not a route: {route:?}"),
        });
    }
    let mut target = format!("/api/v1/{route}");
    if !query.is_empty() {
        let pairs: Vec<String> = query
            .iter()
            .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
            .collect();
        target = format!("{target}?{}", pairs.join("&"));
    }
    let (status, body) = exchange(record, &target, "Accept: application/json\r\n", body)?;
    let value: serde_json::Value = serde_json::from_slice(&body).map_err(|_| ApiError::Http {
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
/// `headers` are whole lines.
fn exchange(
    record: &Record,
    target: &str,
    headers: &str,
    body: Option<&serde_json::Value>,
) -> Result<(u16, Vec<u8>), ApiError> {
    let unreachable = |message: String| ApiError::Unreachable { message };
    let mut stream = proven(record).map_err(unreachable)?;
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
        .set_read_timeout(Some(READ_TIMEOUT))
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

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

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
            settings: None,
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
            let head = String::from_utf8_lossy(&request).into_owned();
            let length = head
                .lines()
                .find_map(|l| l.strip_prefix("Content-Length: ")?.parse().ok())
                .unwrap_or(0);
            let mut sent = vec![0u8; length];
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
    fn a_record_tells_whether_its_service_has_settings_besides_the_stores_path() {
        let told = |settings: serde_json::Value| {
            let record = serde_json::json!({
                "store": "/s.db", "port": 1, "token": "t", "proof": 1, "settings": settings,
            });
            serde_json::from_value::<Record>(record)
                .unwrap()
                .configures_store()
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
        assert!(!record(1, "t").configures_store());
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
