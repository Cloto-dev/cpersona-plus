//! A CPersona server as each line of versions answers, for the tests.

use std::sync::{Arc, Mutex};

use serde_json::{Value as Json, json};

use super::idp::{Idp, State};
use super::{Authority, Reply, Seen, Site};

/// The access token the server takes besides those of its sign-in server.
pub const TOKEN: &str = "entered-secret";

/// Which CPersona it is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Line {
    /// It has `/api/v1`.
    New,
    /// It has `/api/v1` and is not set to serve it to other computers, so its MCP endpoint
    /// answers there, as it does for each address there is not.
    Shut,
    /// The same, from the pre-release before `/api/v1`.
    First,
    /// 2.6: its MCP endpoint is at `/` too and answers for each address there is not.
    Old,
    /// The API does not read for its clients, as it keeps their users apart.
    PerSubject,
    /// It knows the client and has no grant for it.
    NoGrants,
}

/// What a test has the server do.
pub struct Does {
    pub line: Line,
    /// An answer in place of every other.
    pub instead: Option<(u16, &'static str, &'static str)>,
    /// Where it sends every request on to.
    pub sends_to: Option<String>,
    /// What it says a token is for, when that is not itself.
    pub resource: Option<String>,
    /// It answers without a token.
    pub open: bool,
}

pub struct Server {
    pub site: Site,
    pub does: Arc<Mutex<Does>>,
}

impl Server {
    /// One that takes the tokens of `idp`, where there is one, and [`TOKEN`].
    pub fn new(by: &Authority, idp: Option<&Idp>) -> Server {
        let does = Arc::new(Mutex::new(Does {
            line: Line::New,
            instead: None,
            sends_to: None,
            resource: None,
            open: false,
        }));
        let idp = idp.map(|idp| (idp.site.url(), idp.state.clone()));
        let site = {
            let does = does.clone();
            by.site(move |seen| answer(&does.lock().unwrap(), idp.as_ref(), seen))
        };
        Server { site, does }
    }

    pub fn change(&self, change: impl FnOnce(&mut Does)) {
        change(&mut self.does.lock().unwrap());
    }

    pub fn url(&self) -> String {
        self.site.url()
    }

    /// The tokens it was sent, in their order.
    pub fn tokens(&self) -> Vec<String> {
        let seen = self.site.seen();
        let tokens = seen.iter().filter_map(Seen::token);
        tokens.map(str::to_owned).collect()
    }
}

fn answer(does: &Does, idp: Option<&(String, Arc<Mutex<State>>)>, seen: &Seen) -> Reply {
    if let Some(to) = &does.sends_to {
        return Reply::text(302, "text/plain", "").with("Location", to.clone() + &seen.target);
    }
    if let Some((status, kind, body)) = does.instead {
        return Reply::text(status, kind, body);
    }
    let here = format!("https://{}", seen.headers["host"]);
    const DESCRIBED: &str = "/.well-known/oauth-protected-resource/mcp";
    if let Some((idp, state)) = idp.filter(|_| seen.path() == DESCRIBED) {
        let issuer = idp.clone() + state.lock().unwrap().path;
        let own = format!("{here}/mcp");
        return Reply::json(
            200,
            json!({
                "resource": does.resource.clone().unwrap_or(own),
                "authorization_servers": [issuer],
                "scopes_supported": ["memory"],
            }),
        );
    }
    let good = |token: &str| {
        let of_idp = idp.is_some_and(|(_, state)| state.lock().unwrap().good.contains(token));
        token == TOKEN || of_idp
    };
    if !does.open && !seen.token().is_some_and(good) {
        let refused = Reply::json(401, json!({"error": "invalid_token"}));
        return match idp {
            Some(_) => refused.with(
                "WWW-Authenticate",
                format!("Bearer resource_metadata=\"{here}{DESCRIBED}\""),
            ),
            None => refused.with("WWW-Authenticate", "Bearer"),
        };
    }
    match (does.line, seen.path().strip_prefix("/api/v1/")) {
        (Line::New, Some("overview")) => Reply::json(
            200,
            json!({"counts": {"memories": 3}, "asked": seen.target}),
        ),
        (Line::New, Some(_)) => Reply::json(200, json!({"asked": seen.target})),
        (Line::PerSubject, Some(_)) => {
            let error = "This connection is scoped per user, which the read API does not narrow \
                         to yet.";
            Reply::json(403, json!({"error": error}))
        }
        (Line::NoGrants, Some(_)) => {
            Reply::json(403, json!({"error": "This client has no grants."}))
        }
        _ => mcp(does.line, seen),
    }
}

/// The MCP endpoint, which takes only what a client of MCP sends.
fn mcp(line: Line, seen: &Seen) -> Reply {
    let old = line == Line::Old;
    let accept = &seen.headers["accept"];
    if !accept.contains("application/json") || !accept.contains("text/event-stream") {
        let error = json!({"code": -32600, "message": "Not Acceptable"});
        let said = json!({"jsonrpc": "2.0", "id": "server-error", "error": error});
        return Reply::json(406, said);
    }
    let asked: Json = seen.json();
    assert_eq!(asked["method"], "initialize");
    // The version of 2.6 is that of the library it is made with.
    let version = match line {
        Line::Old => "1.26.0",
        Line::First => "2.7.0a1",
        _ => "2.7.0",
    };
    let said = json!({
        "jsonrpc": "2.0", "id": asked["id"],
        "result": {"serverInfo": {"name": "cloto-mcp-cpersona", "version": version}},
    });
    match old {
        true => Reply::text(
            200,
            "text/event-stream",
            format!("event: message\r\ndata: {said}\r\n\r\n"),
        ),
        false => Reply::json(200, said),
    }
}
