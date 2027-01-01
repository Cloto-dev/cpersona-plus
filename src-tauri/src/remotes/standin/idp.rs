//! A sign-in server that holds to the rules: it knows the clients that were registered and
//! where each is sent back to, a code and a refresh token are each good for one use, a code
//! only for the proof, the client and the address it was asked with, and a second use of a
//! refresh token ends the whole sign-in.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use serde_json::{Value as Json, json};
use sha2::{Digest, Sha256};
use url::Url;

use super::{Authority, Reply, Seen, Site};

pub struct Idp {
    pub site: Site,
    pub state: Arc<Mutex<State>>,
}

/// What the server knows, and what a test has it do.
pub struct State {
    /// The part of the issuer after the host.
    pub path: &'static str,
    /// What its description says besides, or in place of, what it does; null takes one away.
    pub says: Json,
    /// Another issuer than its own, in its description.
    pub issuer: Option<String>,
    /// The clients it knows, each with the address it is sent back to; None: to any port of
    /// the user's computer.
    pub clients: HashMap<String, Option<String>>,
    /// How many clients were registered, those it forgot among them.
    pub registered: usize,
    /// It names itself in its answers, and says that it does.
    pub names_itself: bool,
    /// The audience its access tokens tell, which are JWTs then; None: they tell nothing.
    pub audience: Option<Json>,
    /// The page the browser was opened at last, by its query.
    pub asked: HashMap<String, String>,
    codes: HashMap<String, HashMap<String, String>>,
    /// The refresh tokens that were not used yet, and those that were.
    fresh: HashSet<String>,
    used: HashSet<String>,
    /// The access tokens that work now.
    pub good: HashSet<String>,
    /// How many tokens were given, and the client each was given to.
    given: usize,
    of: HashMap<String, String>,
    /// How long a token lasts, in seconds; None: it does not say.
    pub lasts: Option<u64>,
    /// It gives a new refresh token with each renewal.
    pub rotates: bool,
    /// It gives a refresh token at all.
    pub stays: bool,
    /// It does what it is asked and the connection ends before its answer.
    pub breaks_off: bool,
    /// How long it takes for a token.
    pub takes: Duration,
    /// What it answers when a token is asked for, in place of one.
    pub fails: Option<(u16, String)>,
    /// How often a refresh token was used again.
    pub reused: usize,
    pub revoked: Vec<String>,
    /// A token that is revoked ends all that the user gave its client (RFC 7009, section 2.1).
    pub ends_all: bool,
}

impl State {
    fn tokens(&mut self, client: &str) -> Json {
        self.given += 1;
        let mut access = format!("access-secret-{}", self.given);
        if let Some(audience) = &self.audience {
            let text = |part: Json| BASE64_URL_SAFE_NO_PAD.encode(part.to_string());
            let head = text(json!({"alg": "RS256", "typ": "at+jwt"}));
            let mut said = json!({"jti": access});
            if !audience.is_null() {
                said["aud"] = audience.clone();
            }
            access = format!("{head}.{}.signature", text(said));
        }
        self.of.insert(access.clone(), client.to_owned());
        self.good.insert(access.clone());
        let mut said = json!({"access_token": access, "token_type": "Bearer"});
        if let Some(lasts) = self.lasts {
            said["expires_in"] = lasts.into();
        }
        if self.stays && (self.rotates || self.given == 1) {
            let refresh = format!("refresh-secret-{}", self.given);
            self.of.insert(refresh.clone(), client.to_owned());
            self.fresh.insert(refresh.clone());
            said["refresh_token"] = refresh.into();
        }
        said
    }

    fn token(&mut self, form: &HashMap<String, String>) -> Reply {
        let no = |error: &str| Reply::json(400, json!({"error": error}));
        if let Some((status, body)) = &self.fails {
            return Reply::text(*status, "application/json", body.clone());
        }
        if !self.clients.contains_key(&form["client_id"]) {
            return no("invalid_client");
        }
        match form["grant_type"].as_str() {
            "authorization_code" => {
                let Some(asked) = self.codes.remove(&form["code"]) else {
                    return no("invalid_grant");
                };
                let proof = Sha256::digest(form["code_verifier"].as_bytes());
                let proves = asked["code_challenge"] == BASE64_URL_SAFE_NO_PAD.encode(proof);
                let same = ["client_id", "redirect_uri", "resource"];
                let same = same.iter().all(|name| asked[*name] == form[*name]);
                if !proves || !same {
                    return no("invalid_grant");
                }
            }
            "refresh_token" => {
                let refresh = &form["refresh_token"];
                if self.used.contains(refresh) {
                    self.reused += 1;
                    self.fresh.clear();
                    self.good.clear();
                    return no("invalid_grant");
                }
                if !self.fresh.contains(refresh) {
                    return no("invalid_grant");
                }
                if self.rotates {
                    self.fresh.remove(refresh);
                    self.used.insert(refresh.clone());
                }
            }
            _ => return no("unsupported_grant_type"),
        }
        Reply::json(200, self.tokens(&form["client_id"]))
    }

    fn revoke(&mut self, token: &str) {
        self.revoked.push(token.to_owned());
        if self.ends_all {
            let of = &self.of;
            let stays = |other: &String| of[other] != of[token];
            self.fresh.retain(stays);
            self.good.retain(stays);
        }
    }

    /// Ends what was given: no token of it works, nor can one be renewed.
    pub fn end(&mut self) {
        self.fresh.clear();
        self.good.clear();
    }
}

impl Idp {
    pub fn new(by: &Authority) -> Idp {
        let state = Arc::new(Mutex::new(State {
            path: "",
            says: json!({}),
            issuer: None,
            clients: HashMap::new(),
            registered: 0,
            names_itself: false,
            audience: None,
            asked: HashMap::new(),
            codes: HashMap::new(),
            fresh: HashSet::new(),
            used: HashSet::new(),
            good: HashSet::new(),
            given: 0,
            of: HashMap::new(),
            lasts: Some(3600),
            rotates: true,
            stays: true,
            breaks_off: false,
            takes: Duration::ZERO,
            fails: None,
            reused: 0,
            revoked: Vec::new(),
            ends_all: false,
        }));
        let site = {
            let state = state.clone();
            by.site(move |seen| answer(&state, seen))
        };
        Idp { site, state }
    }

    pub fn issuer(&self) -> String {
        self.site.url() + self.state.lock().unwrap().path
    }

    /// Who runs the server registers a client that is sent back to any port.
    pub fn knows(&self, client: &str) {
        let mut state = self.state.lock().unwrap();
        state.clients.insert(client.to_owned(), None);
    }

    /// How often the tokens were asked for.
    pub fn renewals(&self) -> usize {
        let seen = self.site.seen();
        let renews = |seen: &&Seen| seen.body.contains("grant_type=refresh_token");
        seen.iter().filter(renews).count()
    }

    /// What the user's browser is sent back to once they signed in on `page`.
    pub fn signs_in(&self, page: &str) -> String {
        self.shows(page)
            .expect("the server knows the client and where it is sent back to")
    }

    /// The same; None where the server shows an error and sends the browser nowhere.
    pub fn shows(&self, page: &str) -> Option<String> {
        let page = Url::parse(page).unwrap();
        assert_eq!(page.port(), Some(self.site.port));
        assert_eq!(page.path(), "/authorize");
        let asked: HashMap<_, _> = page.query_pairs().into_owned().collect();
        let mut state = self.state.lock().unwrap();
        assert_eq!(asked["response_type"], "code");
        assert_eq!(asked["code_challenge_method"], "S256");
        state.asked = asked.clone();
        let to = state.clients.get(&asked["client_id"])?.as_ref();
        if to.is_some_and(|to| *to != asked["redirect_uri"]) {
            return None;
        }
        let code = format!("code-secret-{}", state.codes.len());
        let mut back = Url::parse(&asked["redirect_uri"]).unwrap();
        back.query_pairs_mut()
            .append_pair("code", &code)
            .append_pair("state", &asked["state"]);
        if state.names_itself {
            let issuer = self.site.url() + state.path;
            back.query_pairs_mut().append_pair("iss", &issuer);
        }
        state.codes.insert(code, asked);
        Some(back.into())
    }
}

fn answer(state: &Mutex<State>, seen: &Seen) -> Reply {
    let here = format!("https://{}", seen.headers["host"]);
    let path = state.lock().unwrap().path;
    let described = format!("/.well-known/oauth-authorization-server{path}");
    match seen.path() {
        at if at == described => {
            let state = state.lock().unwrap();
            let own = format!("{here}{path}");
            let mut said = json!({
                "issuer": state.issuer.clone().unwrap_or(own),
                "authorization_endpoint": format!("{here}/authorize"),
                "token_endpoint": format!("{here}/token"),
                "registration_endpoint": format!("{here}/register"),
                "revocation_endpoint": format!("{here}/revoke"),
                "code_challenge_methods_supported": ["S256"],
                "scopes_supported": ["offline_access", "memory"],
                "authorization_response_iss_parameter_supported": state.names_itself,
            });
            for (name, value) in state.says.as_object().unwrap() {
                match value {
                    Json::Null => _ = said.as_object_mut().unwrap().remove(name),
                    value => said[name] = value.clone(),
                }
            }
            Reply::json(200, said)
        }
        "/register" => {
            let asked = seen.json();
            let back = asked["redirect_uris"][0].as_str().unwrap().to_owned();
            let mut state = state.lock().unwrap();
            let id = format!("client-{}", state.registered);
            state.registered += 1;
            state.clients.insert(id.clone(), Some(back));
            Reply::json(201, json!({"client_id": id}))
        }
        "/token" => {
            let takes = state.lock().unwrap().takes;
            thread::sleep(takes);
            let mut state = state.lock().unwrap();
            let reply = state.token(&seen.form());
            match state.breaks_off {
                true => Reply::none(),
                false => reply,
            }
        }
        "/revoke" => {
            state.lock().unwrap().revoke(&seen.form()["token"]);
            Reply::text(200, "text/plain", "")
        }
        _ => Reply::text(404, "text/html", "<html>none</html>"),
    }
}
