//! Requests to other computers: a remote server, and the server that signs users in to it.
//!
//! Every one of them is made here, and by the same rules, as each can carry a token:
//!
//! - Over https alone, to a server whose certificate the system trusts. There is no setting
//!   to leave that out. Someone with a certificate authority of their own adds it to the
//!   system's.
//! - An answer that sends the request on to another address is not followed.
//! - Through the proxy the environment or the system names, SOCKS ones among them. It is
//!   asked for a tunnel, so it sees which server is reached and nothing else.
//! - Within a time, and up to a length.

use std::cell::Cell;
use std::sync::Arc;
use std::time::Duration;

use rustls::crypto::{CryptoProvider, ring};
use serde_json::Value as Json;
use ureq::tls::{RootCerts, TlsConfig};
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{
    ConnectionDetails, Connector, DefaultConnector, NextTimeout, Transport,
};
use ureq::{Agent, Proxy, config::Config, http};

use super::secret::Secret;

/// How long a connection may take to be made, a part of a request's whole time.
const CONNECT_LIMIT: Duration = Duration::from_secs(10);

/// Why a request got no answer.
#[derive(Debug, PartialEq)]
pub enum Lost {
    /// The server was not reached: the request was not sent.
    Offline(String),
    /// The request was sent, or may have been, and no answer came to it.
    Unanswered(String),
    /// Something answered that the system does not take for the server.
    Untrusted(String),
}

/// What is sent with a request.
pub enum Body<'a> {
    None,
    Json(&'a Json),
    Form(&'a [(&'a str, &'a str)]),
}

pub struct Ask<'a> {
    pub url: &'a str,
    pub token: Option<&'a Secret>,
    pub accept: &'a str,
    pub body: Body<'a>,
    /// The most bytes that are read of the answer; a longer one is none.
    pub most: usize,
    pub within: Duration,
}

/// An answer, whatever its status. It can hold a token, so it is not printed.
pub struct Answer {
    pub status: u16,
    /// The `WWW-Authenticate` headers.
    pub challenges: Vec<String>,
    pub body: Vec<u8>,
}

impl Answer {
    pub fn json(&self) -> Option<Json> {
        serde_json::from_slice(&self.body).ok()
    }

    pub fn works(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /// Whether it sends the request on to another address.
    pub fn sends_on(&self) -> bool {
        (300..400).contains(&self.status)
    }
}

pub struct Net {
    agent: Agent,
}

thread_local! {
    /// Whether the request this thread makes failed before it had a connection. A request is
    /// made by one thread, and what is wrong tells no more of it: that a name is not found
    /// and that a network is gone can look like an answer that was lost.
    static UNSENT: Cell<bool> = const { Cell::new(false) };
}

/// Does what comes before a request is sent.
fn before_it_is_sent<T>(work: impl FnOnce() -> Result<T, ureq::Error>) -> Result<T, ureq::Error> {
    let done = work();
    UNSENT.set(done.is_err());
    done
}

#[derive(Debug, Default)]
struct Names(DefaultResolver);

impl Resolver for Names {
    fn resolve(
        &self,
        uri: &http::Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        before_it_is_sent(|| self.0.resolve(uri, config, timeout))
    }
}

/// Makes the connections, those through a proxy included.
#[derive(Debug, Default)]
struct Connections(DefaultConnector);

impl Connector for Connections {
    type Out = Box<dyn Transport>;

    fn connect(
        &self,
        details: &ConnectionDetails,
        chained: Option<()>,
    ) -> Result<Option<Self::Out>, ureq::Error> {
        before_it_is_sent(|| self.0.connect(details, chained))
    }
}

/// What all TLS of the app is done with.
#[expect(
    deprecated,
    reason = "it is so for having no key exchange that a quantum computer could not \
              undo later. The one that has builds a C library, with more tools and \
              more licenses, on each system the app is made for"
)]
pub fn cryptography() -> CryptoProvider {
    ring::default_provider()
}

impl Net {
    /// As this computer reaches others.
    pub fn of_this_computer() -> Net {
        Net::trusting(RootCerts::PlatformVerifier, system_proxy())
    }

    /// Reaches only servers with a certificate that `authority` signed, else that the system
    /// trusts, and through no proxy.
    #[cfg(test)]
    pub fn for_tests(authority: Option<&[u8]>) -> Net {
        let authorities = authority.map_or(RootCerts::PlatformVerifier, |authority| {
            let authority = ureq::tls::Certificate::from_der(authority);
            RootCerts::new_with_certs(&[authority.to_owned()])
        });
        Net::trusting(authorities, None)
    }

    fn trusting(authorities: RootCerts, proxy: Option<Proxy>) -> Net {
        let provider = Arc::new(cryptography());
        let tls = TlsConfig::builder()
            .root_certs(authorities)
            .unversioned_rustls_crypto_provider(provider)
            .build();
        let config = Agent::config_builder()
            .tls_config(tls)
            .https_only(true)
            .max_redirects(0)
            .http_status_as_error(false)
            .proxy(proxy)
            .timeout_connect(Some(CONNECT_LIMIT))
            .user_agent(concat!("cpersona-plus/", env!("CARGO_PKG_VERSION")))
            .build();
        let agent = Agent::with_parts(config, Connections::default(), Names::default());
        Net { agent }
    }

    pub fn ask(&self, ask: &Ask) -> Result<Answer, Lost> {
        let mut request = http::Request::builder()
            .uri(ask.url)
            .header("accept", ask.accept);
        if let Some(token) = ask.token {
            request = request.header("authorization", format!("Bearer {}", token.expose()));
        }
        let (kind, body) = match ask.body {
            Body::None => (None, None),
            Body::Json(value) => (Some("application/json"), Some(value.to_string())),
            Body::Form(fields) => {
                let mut form = url::form_urlencoded::Serializer::new(String::new());
                let form = form.extend_pairs(fields).finish();
                (Some("application/x-www-form-urlencoded"), Some(form))
            }
        };
        if let Some(kind) = kind {
            request = request.method("POST").header("content-type", kind);
        }
        // What cannot be sent is not repeated, as a header can be what is wrong with it.
        let unfit = |_| Lost::Offline("the request cannot be sent".into());
        let agent = &self.agent;
        let mut answer = match body {
            None => {
                let request = request.body(()).map_err(unfit)?;
                let request = agent.configure_request(request);
                agent.run(request.timeout_global(Some(ask.within)).build())
            }
            Some(body) => {
                let request = request.body(body).map_err(unfit)?;
                let request = agent.configure_request(request);
                agent.run(request.timeout_global(Some(ask.within)).build())
            }
        }
        .map_err(lost)?;
        let challenges = answer.headers().get_all("www-authenticate").iter();
        let challenges = challenges.filter_map(|c| Some(c.to_str().ok()?.to_owned()));
        let challenges = challenges.collect();
        let status = answer.status().as_u16();
        let body = answer.body_mut().with_config().limit(ask.most as u64);
        let body = body.read_to_vec().map_err(lost)?;
        Ok(Answer {
            status,
            challenges,
            body,
        })
    }
}

fn lost(error: ureq::Error) -> Lost {
    use rustls::Error as Tls;
    let unsent = UNSENT.take();
    let tls = match &error {
        ureq::Error::Rustls(e) => Some(e),
        // The handshake's error comes as one of reading or writing.
        ureq::Error::Io(e) => e.get_ref().and_then(|e| e.downcast_ref()),
        _ => None,
    };
    if let Some(Tls::InvalidCertificate(_)) = tls {
        return Lost::Untrusted(error.to_string());
    }
    let lost = match unsent {
        true => Lost::Offline,
        false => Lost::Unanswered,
    };
    lost(match error {
        ureq::Error::Io(e) => format!("the server did not answer: {e}"),
        ureq::Error::HostNotFound => "the server's name was not found".into(),
        ureq::Error::Timeout(_) => "the server did not answer in time".into(),
        ureq::Error::BodyExceedsLimit(_) => "the answer is too long".into(),
        // Not in its own words, as some repeat a part of the request.
        _ => "the server did not answer as one".into(),
    })
}

/// The proxy that the environment names, or that the user set in the system's settings. An
/// app that was not started from a terminal has no such variable. On Linux there is no one
/// place for that setting. A proxy that a script chooses is not found on any system, nor on
/// Windows one that is set for some kinds of requests and not for all: the server is then
/// reached without it.
pub fn system_proxy() -> Option<Proxy> {
    let named = Proxy::try_from_env();
    #[cfg(target_os = "macos")]
    let named = named.or_else(macos::proxy);
    named
}

#[cfg(target_os = "macos")]
mod macos {
    use core_foundation::array::CFArray;
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use ureq::{Proxy, ProxyProtocol};

    #[link(name = "CFNetwork", kind = "framework")]
    unsafe extern "C" {
        fn CFNetworkCopySystemProxySettings() -> CFDictionaryRef;
    }

    type Settings = CFDictionary<CFString, CFType>;

    /// The proxy for https in the network settings, else the one for all that has none of its
    /// own (SOCKS), with the hosts that go without it.
    pub fn proxy() -> Option<Proxy> {
        // SAFETY: the function takes nothing, and gives a dictionary that is ours to
        // release, or null. Its keys are strings.
        let settings: Settings = unsafe {
            let settings = CFNetworkCopySystemProxySettings();
            if settings.is_null() {
                return None;
            }
            TCFType::wrap_under_create_rule(settings)
        };
        proxy_in(&settings)
    }

    pub(super) fn proxy_in(settings: &Settings) -> Option<Proxy> {
        let get = |name: &str| settings.find(CFString::new(name)).map(|v| v.clone());
        let number = |name: &str| get(name)?.downcast::<CFNumber>()?.to_i64();
        let is_on = |kind: &str| number(&format!("{kind}Enable")) == Some(1);
        // A SOCKS one looks the name up itself, as it does for the system.
        let kinds = [
            ("HTTPS", ProxyProtocol::Http),
            ("SOCKS", ProxyProtocol::Socks5h),
        ];
        let (kind, protocol) = kinds.into_iter().find(|(kind, _)| is_on(kind))?;
        let host = get(&format!("{kind}Proxy"))?;
        let host = host.downcast::<CFString>()?.to_string();
        let mut proxy = Proxy::builder(protocol).host(&host);
        let port = number(&format!("{kind}Port"));
        if let Some(port) = port.and_then(|port| port.try_into().ok()) {
            proxy = proxy.port(port);
        }
        let without = get("ExceptionsList").and_then(|list| list.downcast::<CFArray>());
        for item in without.iter().flat_map(|list| list.iter()) {
            // SAFETY: each item of the list is an object, which the list holds.
            let item = unsafe { CFType::wrap_under_get_rule(*item) };
            if let Some(host) = item.downcast::<CFString>() {
                proxy = proxy.no_proxy(&host.to_string());
            }
        }
        proxy.build().ok()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn settings(on: i32) -> Settings {
            let without = ["*.local", "cpersona.example"].map(CFString::new);
            let without = CFArray::from_CFTypes(&without).into_untyped();
            CFDictionary::from_CFType_pairs(&[
                (CFString::new("HTTPSEnable"), CFNumber::from(on).as_CFType()),
                (
                    CFString::new("HTTPSProxy"),
                    CFString::new("proxy.example").as_CFType(),
                ),
                (CFString::new("HTTPSPort"), CFNumber::from(8080).as_CFType()),
                (CFString::new("ExceptionsList"), without.as_CFType()),
            ])
        }

        #[test]
        fn a_socks_proxy_of_the_network_settings_is_used_where_there_is_none_for_https() {
            let socks = |on: i32, https: i32| -> Settings {
                CFDictionary::from_CFType_pairs(&[
                    (CFString::new("SOCKSEnable"), CFNumber::from(on).as_CFType()),
                    (
                        CFString::new("SOCKSProxy"),
                        CFString::new("socks.example").as_CFType(),
                    ),
                    (CFString::new("SOCKSPort"), CFNumber::from(1081).as_CFType()),
                    (
                        CFString::new("HTTPSEnable"),
                        CFNumber::from(https).as_CFType(),
                    ),
                    (
                        CFString::new("HTTPSProxy"),
                        CFString::new("proxy.example").as_CFType(),
                    ),
                ])
            };
            assert!(proxy_in(&socks(0, 0)).is_none());
            let proxy = proxy_in(&socks(1, 0)).unwrap();
            assert_eq!((proxy.host(), proxy.port()), ("socks.example", 1081));
            assert_eq!(proxy.protocol(), ProxyProtocol::Socks5h);
            assert_eq!(proxy_in(&socks(1, 1)).unwrap().host(), "proxy.example");
        }

        #[test]
        fn the_proxy_of_the_network_settings_is_used_only_while_it_is_on() {
            assert!(proxy_in(&settings(0)).is_none());
            let proxy = proxy_in(&settings(1)).unwrap();
            assert_eq!((proxy.host(), proxy.port()), ("proxy.example", 8080));
            let without = |url: &str| proxy.is_no_proxy(&url.parse().unwrap());
            assert!(without("https://cpersona.example/mcp"));
            assert!(without("https://nas.local/"));
            assert!(!without("https://memory.example/"));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpListener, TcpStream};
    use std::process::{Command, Stdio};
    use std::sync::mpsc;
    use std::thread;

    use super::*;
    use crate::remotes::standin::{Authority, Reply};

    fn lost_at(net: &Net, url: &str) -> Lost {
        let answer = net.ask(&Ask {
            url,
            token: None,
            accept: "application/json",
            body: Body::Form(&[("a", "b")]),
            most: 1024,
            within: Duration::from_secs(5),
        });
        answer.err().expect("nobody answers")
    }

    /// Has what connects to a port of this computer be served by `serves`, once.
    fn at_a_port(serves: impl FnOnce(TcpStream) + Send + 'static) -> SocketAddr {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let at = listener.local_addr().unwrap();
        thread::spawn(move || serves(listener.accept().unwrap().0));
        at
    }

    #[test]
    fn what_fails_before_there_is_a_connection_was_not_sent() {
        let net = Net::for_tests(None);
        // No name has a part of this length, so that nobody is asked for it, and nothing can
        // be reached at that port.
        let name = format!("https://{}.invalid/", "a".repeat(64));
        for url in [&name, "https://127.0.0.1:0/"] {
            let lost = lost_at(&net, url);
            assert!(matches!(lost, Lost::Offline(_)), "{url}: {lost:?}");
        }
        // A proxy that makes none to the server.
        let refuses = at_a_port(|mut stream| {
            let _ = stream.read(&mut [0; 1024]);
            let _ = stream.write_all(b"HTTP/1.1 503 X\r\nContent-Length: 0\r\n\r\n");
        });
        let proxy = Proxy::new(&format!("http://{refuses}")).unwrap();
        let through = Net::trusting(RootCerts::PlatformVerifier, Some(proxy));
        let lost = lost_at(&through, "https://127.0.0.1:1/");
        assert!(matches!(lost, Lost::Offline(_)), "{lost:?}");
        // One that ends before the two know each other.
        let lost = lost_at(&net, &format!("https://{}/", at_a_port(drop)));
        assert!(matches!(lost, Lost::Offline(_)), "{lost:?}");
        // One that ends later can have brought the request, also after one that failed before.
        let by = Authority::new();
        let site = by.site(|_| Reply::none());
        let net = by.net();
        lost_at(&net, &name);
        let lost = lost_at(&net, &site.url());
        assert!(matches!(lost, Lost::Unanswered(_)), "{lost:?}");
        assert_eq!(site.seen().len(), 1);
        // What is known of one request is not taken for the next, which can have a connection
        // that is still open and ask for none.
        let _ = before_it_is_sent(|| Err::<(), _>(ureq::Error::ConnectionFailed));
        let told = [(); 2].map(|()| super::lost(ureq::Error::ConnectionFailed));
        assert!(matches!(told, [Lost::Offline(_), Lost::Unanswered(_)]));
    }

    /// Tells a process that it is the one that asks: for what.
    const URL: &str = "CPP_TEST_NET_URL";

    /// The process that asks; nothing when the tests are run.
    #[test]
    fn one_that_asks_as_this_computer_does() {
        let Ok(url) = std::env::var(URL) else {
            return;
        };
        let answer = Net::of_this_computer().ask(&Ask {
            url: &url,
            token: None,
            accept: "application/json",
            body: Body::None,
            most: 1024,
            within: Duration::from_secs(5),
        });
        assert!(answer.is_err());
    }

    /// Each names a proxy so in the environment. Without it a server is reached from the
    /// user's own address, which they may have wanted to hide.
    #[test]
    fn a_request_goes_through_the_proxy_of_the_environment() {
        let this = std::env::current_exe().unwrap();
        let test = concat!(module_path!(), "::one_that_asks_as_this_computer_does");
        let test = test.split_once("::").unwrap().1;
        for (name, kind, begins) in [
            ("HTTPS_PROXY", "http", &b"CONNECT 127.0.0.1:1 "[..]),
            ("https_proxy", "http", b"CONNECT 127.0.0.1:1 "),
            // The version, and the ways to sign in there that are offered.
            ("ALL_PROXY", "socks5", &[5, 1, 0]),
            ("ALL_PROXY", "socks5h", &[5, 1, 0]),
            ("HTTPS_PROXY", "socks4a", &[4, 1, 0, 1, 127, 0, 0, 1]),
        ] {
            let proxy = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let at = proxy.local_addr().unwrap();
            let (tell, told) = mpsc::channel();
            thread::spawn(move || {
                let (mut stream, _) = proxy.accept().unwrap();
                let mut first = vec![0; begins.len()];
                tell.send(stream.read_exact(&mut first).map(|()| first))
            });
            let mut asks = Command::new(&this);
            // Nothing listens at that port.
            asks.args(["--exact", test])
                .env(URL, "https://127.0.0.1:1/");
            for other in ["ALL_PROXY", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"] {
                asks.env_remove(other).env_remove(other.to_lowercase());
            }
            let asks = asks
                .env(name, format!("{kind}://{at}"))
                .stdout(Stdio::null());
            assert!(asks.status().unwrap().success(), "{name} {kind}");
            let first = told.recv_timeout(Duration::from_secs(5));
            let first = first.unwrap_or_else(|_| panic!("{name} {kind}: it was not asked"));
            assert_eq!(first.unwrap(), begins, "{name} {kind}");
        }
    }
}
