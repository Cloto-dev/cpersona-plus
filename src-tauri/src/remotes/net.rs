//! Requests to other computers: a remote server, and the server that signs users in to it.
//!
//! Every one of them is made here, and by the same rules, as each can carry a token:
//!
//! - Over https alone, to a server whose certificate the system trusts. There is no setting
//!   to leave that out. Someone with a certificate authority of their own adds it to the
//!   system's.
//! - An answer that sends the request on to another address is not followed.
//! - Through the proxy the system or the environment names, as CPersona's own relay goes.
//!   It is asked for a tunnel, so it sees which server is reached and nothing else.
//! - Within a time, and up to a length.

use std::sync::Arc;
use std::time::Duration;

use rustls::crypto::ring;
use serde_json::Value as Json;
use ureq::tls::{RootCerts, TlsConfig};
use ureq::{Agent, Proxy, http};

use super::secret::Secret;

/// How long a connection may take to be made, a part of a request's whole time.
const CONNECT_LIMIT: Duration = Duration::from_secs(10);

/// Why a request got no answer.
#[derive(Debug, PartialEq)]
pub enum Lost {
    /// The server was not reached, or did not answer in time.
    Offline(String),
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
        #[expect(
            deprecated,
            reason = "it is so for having no key exchange that a quantum computer could not \
                      undo later. The one that has builds a C library, with more tools and \
                      more licenses, on each system the app is made for"
        )]
        let provider = Arc::new(ring::default_provider());
        let tls = TlsConfig::builder()
            .root_certs(authorities)
            .unversioned_rustls_crypto_provider(provider)
            .build();
        let agent = Agent::config_builder()
            .tls_config(tls)
            .https_only(true)
            .max_redirects(0)
            .http_status_as_error(false)
            .proxy(proxy)
            .timeout_connect(Some(CONNECT_LIMIT))
            .user_agent(concat!("cpersona-plus/", env!("CARGO_PKG_VERSION")))
            .build()
            .new_agent();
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
    let tls = match &error {
        ureq::Error::Rustls(e) => Some(e),
        // The handshake's error comes as one of reading or writing.
        ureq::Error::Io(e) => e.get_ref().and_then(|e| e.downcast_ref()),
        _ => None,
    };
    if let Some(Tls::InvalidCertificate(_)) = tls {
        return Lost::Untrusted(error.to_string());
    }
    match error {
        ureq::Error::Io(e) => Lost::Offline(format!("the server did not answer: {e}")),
        ureq::Error::HostNotFound => Lost::Offline("the server's name was not found".into()),
        ureq::Error::Timeout(_) => Lost::Offline("the server did not answer in time".into()),
        ureq::Error::BodyExceedsLimit(_) => Lost::Offline("the answer is too long".into()),
        // Not in its own words, as some repeat a part of the request.
        _ => Lost::Offline("the server did not answer as one".into()),
    }
}

/// The proxy that the environment names, or that the user set in the system's settings. An
/// app that was not started from a terminal has no such variable. On Linux there is no one
/// place for that setting, and a proxy that a script chooses is not found on any system.
fn system_proxy() -> Option<Proxy> {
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

    /// The proxy for https in the network settings, with the hosts that go without it.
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
        if number("HTTPSEnable") != Some(1) {
            return None;
        }
        let host = get("HTTPSProxy")?.downcast::<CFString>()?.to_string();
        let mut proxy = Proxy::builder(ProxyProtocol::Http).host(&host);
        if let Some(port) = number("HTTPSPort").and_then(|port| port.try_into().ok()) {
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
