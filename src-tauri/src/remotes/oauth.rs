//! Signing in with the browser, as OAuth 2.0 has it for an app on the user's own computer
//! (RFC 8252): the system's browser is opened at the sign-in server, which sends it back to
//! a port of this computer ([`super::callback`]) with a code, and the code is exchanged for
//! tokens. The app never sees a password.
//!
//! The server the user named says which sign-in server it takes tokens from, so everything
//! it says is checked before the browser is opened. What each check keeps out:
//!
//! | Check | Without it |
//! | --- | --- |
//! | What a token is for (`resource`) is this server | A server could have the user sign in to another one, and be sent the token for it |
//! | The sign-in server's own description names the issuer that was asked for | Another server's addresses could be put in its place |
//! | Every address is https | A code or a token could be read or changed on its way |
//! | A proof key by SHA-256 goes with the request (PKCE, RFC 7636) | A program that catches the code could use it |
//! | The answer has the random `state` of the request | A page could have the app take a sign-in of someone else |
//! | The answer names the same issuer, where the server names one (RFC 9207) | One sign-in server's code could be taken to another |
//! | The sign-in server is still the one the user was shown | The server could name another one between the two |
//! | An access token says that it is for this server ([`is_for_another`]) | A sign-in server that takes no notice of `resource` could give one for another server, which this one would be sent |
//!
//! Two things are not told by these. An access token can be a text that only its sign-in
//! server can read: that one is sent to the server without knowing what it is for. And a
//! server may name an address above its own as what tokens are for, as one that serves all of
//! its host does. Where the servers of several people are told apart by the path alone, one
//! of them can so be sent a token that is good at the others: such a host is to be trusted as
//! a whole.

use std::time::Duration;

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use serde_json::{Value as Json, json};
use sha2::{Digest, Sha256};
use url::Url;

use super::address::Address;
use super::credential::{Client, MOST, Tokens, asked, refusal};
use super::net::{Answer, Ask, Body, Lost, Net};
use super::secret::Secret;

const LIMIT: Duration = Duration::from_secs(10);

/// Why a sign-in in the browser cannot be made, or was not.
#[derive(Debug, PartialEq)]
pub enum Broken {
    /// The server says nothing of one.
    NotOffered,
    /// What the server or its sign-in server says of itself does not pass. Says what.
    Unfit(&'static str),
    /// The sign-in server registers no app by itself, so the user has to enter the id of one
    /// that was registered there.
    ClientNeeded,
    /// The sign-in server refused, with OAuth's word for why.
    Refused(String),
    Lost(Lost),
}

impl From<Lost> for Broken {
    fn from(lost: Lost) -> Broken {
        Broken::Lost(lost)
    }
}

/// How users sign in to one server.
#[derive(Clone, Debug)]
pub struct Offer {
    pub issuer: String,
    /// The server, by the name it has at the sign-in server.
    pub resource: String,
    pub authorize: Url,
    pub token: Url,
    pub register: Option<Url>,
    pub revoke: Option<Url>,
    /// What to ask for: what the server says it takes, and to stay signed in where the
    /// sign-in server has that.
    pub scope: String,
    /// The sign-in server says that its answers name it.
    pub names_itself: bool,
}

fn get(net: &Net, url: &str) -> Result<Answer, Lost> {
    net.ask(&Ask {
        url,
        token: None,
        accept: "application/json",
        body: Body::None,
        most: MOST,
        within: LIMIT,
    })
}

/// The JSON object at `url`; None when there is none.
fn document(net: &Net, url: &str) -> Result<Option<Json>, Lost> {
    let answer = get(net, url)?;
    let object = answer.json().filter(Json::is_object);
    Ok(object.filter(|_| answer.status == 200))
}

/// Where a server says its description is, in the challenge of a 401 (RFC 9728 §5.1).
fn described_at(challenge: &str) -> Option<&str> {
    let (_, rest) = challenge.split_once("resource_metadata=")?;
    match rest.strip_prefix('"') {
        Some(quoted) => quoted.split('"').next(),
        None => rest.split([',', ' ']).next(),
    }
}

/// The addresses a server's description can be at: where `challenges` say, then where RFC
/// 9728 has it for the MCP endpoint, then for the whole server. Only those of the server
/// itself: it speaks for no other.
fn descriptions(address: &Address, challenges: &[String]) -> Vec<String> {
    let told = challenges.iter().filter_map(|c| described_at(c));
    let mut found: Vec<Url> = told.filter_map(|url| Url::parse(url).ok()).collect();
    let mcp = Url::parse(&address.mcp()).expect("an address is a URL");
    for path in [mcp.path(), ""] {
        let mut url = mcp.clone();
        url.set_path(&format!("/.well-known/oauth-protected-resource{path}"));
        found.push(url);
    }
    found.retain(|url| address.serves(url));
    let mut urls = Vec::new();
    for url in found {
        let url = String::from(url);
        if !urls.contains(&url) {
            urls.push(url);
        }
    }
    urls
}

/// Whether tokens for `resource` are for the MCP endpoint of `address`: it is that address
/// or one above it.
fn is_for(resource: &str, address: &Address) -> bool {
    let (Ok(resource), Ok(mcp)) = (Url::parse(resource), Url::parse(&address.mcp())) else {
        return false;
    };
    let above = resource.path().trim_end_matches('/');
    let below = mcp.path().strip_prefix(above);
    address.serves(&resource)
        && resource.query().is_none()
        && below.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Where a sign-in server's description can be (RFC 8414 §3.1, and as OpenID Connect has it),
/// in the order CPersona itself looks.
fn issuer_descriptions(issuer: &Url) -> Vec<Url> {
    let path = issuer.path().trim_end_matches('/');
    let at = |path: String| {
        let mut url = issuer.clone();
        url.set_path(&path);
        url
    };
    let mut urls = vec![
        at(format!("/.well-known/oauth-authorization-server{path}")),
        at(format!("/.well-known/openid-configuration{path}")),
        at(format!("{path}/.well-known/openid-configuration")),
    ];
    urls.dedup();
    urls
}

fn https(document: &Json, name: &str) -> Option<Url> {
    let url = Url::parse(document.get(name)?.as_str()?).ok()?;
    (url.scheme() == "https" && url.has_host()).then_some(url)
}

fn words(document: &Json, name: &str) -> Option<Vec<String>> {
    let list = document.get(name)?.as_array()?;
    let list = list.iter().filter_map(Json::as_str);
    Some(list.map(str::to_owned).collect())
}

/// How users sign in to the server at `address`, whose answers without a token had these
/// `challenges`.
pub fn offered(net: &Net, address: &Address, challenges: &[String]) -> Result<Offer, Broken> {
    let mut described = None;
    for url in descriptions(address, challenges) {
        described = document(net, &url)?.filter(|d| d.get("authorization_servers").is_some());
        if described.is_some() {
            break;
        }
    }
    let described = described.ok_or(Broken::NotOffered)?;
    let resource = described.get("resource").and_then(Json::as_str);
    let resource = resource.filter(|resource| is_for(resource, address));
    let resource = resource.ok_or(Broken::Unfit("it names another server than itself"))?;
    let issuers = words(&described, "authorization_servers").unwrap_or_default();
    let issuer = issuers.first().ok_or(Broken::NotOffered)?;
    let at = Url::parse(issuer)
        .ok()
        .filter(|url| url.scheme() == "https" && url.query().is_none() && url.fragment().is_none());
    let at = at.ok_or(Broken::Unfit("its sign-in server has no https address"))?;

    let mut why = "its sign-in server does not describe itself";
    for url in issuer_descriptions(&at) {
        let Some(said) = document(net, url.as_str())? else {
            continue;
        };
        if said.get("issuer").and_then(Json::as_str) != Some(issuer) {
            why = "its sign-in server names another issuer";
            continue;
        }
        let endpoints = https(&said, "authorization_endpoint").zip(https(&said, "token_endpoint"));
        let Some((authorize, token)) = endpoints else {
            why = "its sign-in server has no https address to sign in at";
            continue;
        };
        // Many that take it do not say so. One that says what it takes, and not this, does not.
        let proofs = words(&said, "code_challenge_methods_supported");
        if proofs.is_some_and(|proofs| !proofs.iter().any(|p| p == "S256")) {
            why = "its sign-in server does not take the proof that keeps the code safe";
            continue;
        }
        let mut scopes = words(&described, "scopes_supported").unwrap_or_default();
        const STAY: &str = "offline_access";
        let stays = words(&said, "scopes_supported").unwrap_or_default();
        if stays.iter().any(|s| s == STAY) && !scopes.iter().any(|s| s == STAY) {
            scopes.push(STAY.to_owned());
        }
        return Ok(Offer {
            issuer: issuer.clone(),
            resource: resource.to_owned(),
            authorize,
            token,
            register: https(&said, "registration_endpoint"),
            revoke: https(&said, "revocation_endpoint"),
            scope: scopes.join(" "),
            names_itself: said.get("authorization_response_iss_parameter_supported")
                == Some(&Json::Bool(true)),
        });
    }
    Err(Broken::Unfit(why))
}

/// Registers the app at the sign-in server (RFC 7591), and gives the id it has there. It is a
/// client that can keep no secret: anyone can read one in a program.
pub fn register(net: &Net, offer: &Offer, back: &str) -> Result<String, Broken> {
    let url = offer.register.as_ref().ok_or(Broken::ClientNeeded)?;
    let answer = net.ask(&Ask {
        url: url.as_str(),
        token: None,
        accept: "application/json",
        body: Body::Json(&json!({
            "client_name": "CPersona+",
            "application_type": "native",
            "redirect_uris": [back],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        })),
        most: MOST,
        within: LIMIT,
    })?;
    if answer.status >= 500 {
        return Err(Broken::Lost(Lost::Offline(format!(
            "the sign-in server answered with HTTP {}",
            answer.status
        ))));
    }
    // A server that is closed to apps it does not know answers with an error.
    let said = answer.json().filter(|_| answer.works());
    let said = said.ok_or(Broken::ClientNeeded)?;
    let method = said.get("token_endpoint_auth_method");
    let id = said.get("client_id").and_then(Json::as_str);
    let public = method.is_none_or(|method| method == "none");
    let id = id.filter(|id| public && !id.is_empty());
    id.map(str::to_owned).ok_or(Broken::ClientNeeded)
}

/// Whether an access token says that it is not for `resource`. One that is a JWT has to name
/// what it is for (RFC 9068), as CPersona asks of it; any other says nothing that can be read
/// here.
pub fn is_for_another(token: &Secret, resource: &str) -> bool {
    let parts: Vec<_> = token.expose().split('.').collect();
    let [head, said, _] = parts[..] else {
        return false;
    };
    let read = |part: &str| {
        let bytes = BASE64_URL_SAFE_NO_PAD.decode(part).ok()?;
        let said = serde_json::from_slice::<Json>(&bytes).ok()?;
        said.is_object().then_some(said)
    };
    let (Some(head), Some(said)) = (read(head), read(said)) else {
        return false;
    };
    let is_this = |audience: &Json| audience.as_str() == Some(resource);
    let is_for_this = match said.get("aud") {
        Some(Json::Array(all)) => all.iter().any(is_this),
        Some(one) => is_this(one),
        None => false,
    };
    head.get("alg").is_some() && !is_for_this
}

/// One request to sign in, and what its answer is told by. Its proof is a secret until the
/// code is used.
pub struct Request {
    proof: Secret,
    pub state: Secret,
    /// Where the browser is sent back to.
    pub back: String,
    pub client_id: String,
}

/// 32 random bytes, as text a URL takes.
fn random() -> Secret {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system gives random bytes");
    Secret::new(BASE64_URL_SAFE_NO_PAD.encode(bytes))
}

fn challenge(proof: &Secret) -> String {
    BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(proof.expose()))
}

impl Request {
    pub fn new(back: String, client_id: String) -> Request {
        Request {
            proof: random(),
            state: random(),
            back,
            client_id,
        }
    }

    /// The page the browser is opened at.
    pub fn page(&self, offer: &Offer) -> Url {
        let mut url = offer.authorize.clone();
        let mut query = url.query_pairs_mut();
        query
            .append_pair("response_type", "code")
            .append_pair("client_id", &self.client_id)
            .append_pair("redirect_uri", &self.back)
            .append_pair("state", self.state.expose())
            .append_pair("code_challenge", &challenge(&self.proof))
            .append_pair("code_challenge_method", "S256")
            .append_pair("resource", &offer.resource);
        if !offer.scope.is_empty() {
            query.append_pair("scope", &offer.scope);
        }
        drop(query);
        url
    }

    /// Exchanges the code the browser came back with for tokens.
    pub fn exchange(&self, net: &Net, offer: &Offer, code: &Secret) -> Result<Tokens, Broken> {
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code.expose()),
            ("redirect_uri", &self.back),
            ("client_id", &self.client_id),
            ("code_verifier", self.proof.expose()),
            ("resource", &offer.resource),
        ];
        let answer = asked(net, offer.token.as_str(), &form, LIMIT)?;
        if let Some(error) = refusal(&answer) {
            return Err(Broken::Refused(error));
        }
        let client = Client {
            token_endpoint: offer.token.to_string(),
            revocation_endpoint: offer.revoke.as_ref().map(Url::to_string),
            client_id: self.client_id.clone(),
            resource: offer.resource.clone(),
        };
        let said = answer.json().filter(|_| answer.works());
        let tokens = said.and_then(|said| Tokens::in_answer(&said, client, None));
        tokens.ok_or(Broken::Unfit("its sign-in server gave no token"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn address(text: &str) -> Address {
        Address::parse(text).unwrap()
    }

    /// The pair of RFC 7636, appendix B.
    #[test]
    fn the_proof_goes_with_its_sha_256() {
        let proof = Secret::new("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
        assert_eq!(
            challenge(&proof),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn each_request_has_its_own_proof_and_state() {
        let new = || Request::new("http://127.0.0.1:1/callback".into(), "id".into());
        let (one, two) = (new(), new());
        let texts = [&one.proof, &one.state, &two.proof, &two.state].map(Secret::expose);
        for (i, text) in texts.iter().enumerate() {
            assert_eq!(text.len(), 43, "32 bytes");
            assert!(!texts[..i].contains(text));
        }
    }

    #[test]
    fn only_a_token_that_can_be_read_says_what_it_is_for() {
        let own = "https://a.example/mcp";
        let part = |said: Json| BASE64_URL_SAFE_NO_PAD.encode(said.to_string());
        let head = part(json!({"alg": "RS256"}));
        let jwt = |said: Json| format!("{head}.{}.sig", part(said));
        let other = |token: &str| is_for_another(&Secret::new(token), own);
        assert!(!other(&jwt(json!({"aud": own}))));
        assert!(!other(&jwt(json!({"aud": ["https://b.example", own]}))));
        for said in [
            json!({"aud": "https://a.example/mcp/"}),
            json!({"aud": ["https://b.example"]}),
            json!({"aud": []}),
            json!({"aud": null}),
            json!({"aud": {"https://a.example/mcp": true}}),
            json!({"sub": "me"}),
        ] {
            assert!(other(&jwt(said.clone())), "{said}");
        }
        let another = part(json!({"aud": "x"}));
        for unread in [
            "opaque".to_owned(),
            "a.b.c".to_owned(),
            format!("{head}.{another}"),
            format!("{head}.{another}.c.d.e"),
            format!("{another}.{another}.sig"),
        ] {
            assert!(!other(&unread), "{unread}");
        }
    }

    #[test]
    fn a_challenge_says_where_the_servers_description_is() {
        let at = "https://a.example/.well-known/oauth-protected-resource/mcp";
        for challenge in [
            format!("Bearer resource_metadata=\"{at}\""),
            format!("Bearer error=\"x\", resource_metadata=\"{at}\", scope=\"a b\""),
            format!("Bearer resource_metadata={at}, scope=a"),
        ] {
            assert_eq!(described_at(&challenge), Some(at), "{challenge}");
        }
        assert_eq!(described_at("Bearer"), None);
    }

    #[test]
    fn a_description_is_looked_for_at_the_server_itself_alone() {
        let told = ["https://evil.example/x", "http://a.example/x"];
        let told = told.map(|url| format!("Bearer resource_metadata=\"{url}\""));
        let own = [
            "https://a.example/.well-known/oauth-protected-resource/sub/mcp",
            "https://a.example/.well-known/oauth-protected-resource",
        ];
        assert_eq!(descriptions(&address("https://a.example/sub"), &told), own);
        let same = [format!("Bearer resource_metadata=\"{}\"", own[1])];
        let both = descriptions(&address("https://a.example/sub"), &same);
        assert_eq!(both, [own[1], own[0]], "where it says comes first");
    }

    #[test]
    fn a_token_is_for_the_server_itself_or_what_it_is_a_part_of() {
        let sub = address("https://a.example/sub");
        for resource in [
            "https://a.example/sub/mcp",
            "https://a.example/sub",
            "https://a.example/",
            "https://A.example",
        ] {
            assert!(is_for(resource, &sub), "{resource}");
        }
        for resource in [
            "https://b.example/sub/mcp",
            "http://a.example/sub/mcp",
            "https://a.example:8443/sub/mcp",
            "https://a.example/other/mcp",
            "https://a.example/su",
            "https://a.example/sub/mcp/more",
            "https://a.example/sub/mcp?of=another",
            "urn:something",
        ] {
            assert!(!is_for(resource, &sub), "{resource}");
        }
    }

    #[test]
    fn a_sign_in_servers_description_is_looked_for_as_cpersona_does() {
        let urls = |issuer: &str| -> Vec<String> {
            let urls = issuer_descriptions(&Url::parse(issuer).unwrap());
            urls.into_iter().map(String::from).collect()
        };
        assert_eq!(
            urls("https://id.example/tenant/"),
            [
                "https://id.example/.well-known/oauth-authorization-server/tenant",
                "https://id.example/.well-known/openid-configuration/tenant",
                "https://id.example/tenant/.well-known/openid-configuration",
            ]
        );
        assert_eq!(
            urls("https://id.example"),
            [
                "https://id.example/.well-known/oauth-authorization-server",
                "https://id.example/.well-known/openid-configuration",
            ]
        );
    }
}
