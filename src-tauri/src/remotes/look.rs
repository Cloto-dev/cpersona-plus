//! What answers at a server's address, and reading its API.

use std::time::Duration;

use serde_json::{Value as Json, json};

use super::address::Address;
use super::list::Api;
use super::net::{Answer, Ask, Body, Lost, Net};
use super::secret::Secret;
use crate::provision::older;
use crate::service::{ApiError, MAX_RESPONSE, answered, mcp_result};

const LIMIT: Duration = Duration::from_secs(20);
const MOST: usize = 4 * 1024 * 1024;
/// The most characters of a server's own words that are shown.
const LONGEST: usize = 500;

/// How the API refuses a client whose records are kept apart by user: it has no other mark
/// than these words (`PER_SUBJECT` of CPersona's `dashboard/api.py`).
const PER_SUBJECT: &str = "This connection is scoped per user";
/// The first version whose MCP server says CPersona's version: before it, it says that of the
/// library it is made with.
const SAYS_ITS_VERSION: &str = "2.7.dev0";
/// The first version with `/api/v1`. It serves that to other computers only when who runs it
/// turned it on (`CPERSONA_DASHBOARD_REMOTE`), and answers for it with its MCP endpoint else,
/// as one from before does.
const HAS_THE_API: &str = "2.7.0a2";

/// Whether a server that does not answer for the API has it, by the version it says.
fn has_the_api(version: Option<&str>) -> bool {
    version.is_some_and(|version| !older(version, HAS_THE_API))
}

/// What a server is, as its answers tell.
#[derive(Debug, PartialEq)]
pub struct Looked {
    pub api: Api,
    pub version: Option<String>,
}

/// Why that is not known.
#[derive(Debug, PartialEq)]
pub enum Unknown {
    /// It does not take the token.
    Refused,
    /// What answers there is no CPersona.
    NotCpersona,
    /// It sends requests on to another address.
    SendsOn,
    /// It failed, with this status.
    Fails(u16),
    Lost(Lost),
}

impl From<Lost> for Unknown {
    fn from(lost: Lost) -> Unknown {
        Unknown::Lost(lost)
    }
}

/// GETs a route of the API; `query` is what follows it.
pub fn read(
    net: &Net,
    address: &Address,
    route: &str,
    query: &str,
    token: Option<&Secret>,
    within: Duration,
) -> Result<Answer, Lost> {
    net.ask(&Ask {
        url: &(address.api(route) + query),
        token,
        accept: "application/json",
        body: Body::None,
        most: MAX_RESPONSE,
        within,
    })
}

/// Begins an MCP connection, which every CPersona that is reached over a network takes. It
/// keeps no state of one, so there is nothing to end.
fn greet(net: &Net, address: &Address, token: Option<&Secret>) -> Result<Answer, Lost> {
    net.ask(&Ask {
        url: &address.mcp(),
        token,
        // The endpoint answers only a client that takes both forms.
        accept: "application/json, text/event-stream",
        body: Body::Json(&json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": {"name": "cpersona-plus", "version": env!("CARGO_PKG_VERSION")},
            },
        })),
        most: MOST,
        within: LIMIT,
    })
}

/// What answers for the MCP endpoint, when that is a CPersona: its version, where it says it.
fn greeted(answer: &Answer) -> Result<Option<String>, Unknown> {
    let said = || -> Option<Json> {
        let server = mcp_result(&answer.body)?.get("serverInfo")?.clone();
        let name = server.get("name")?.as_str()?.to_lowercase();
        name.contains("cpersona").then_some(server)
    };
    match answer.status {
        200 => {
            let server = said().ok_or(Unknown::NotCpersona)?;
            let version = server.get("version").and_then(Json::as_str);
            let own = version.filter(|version| {
                crate::provision::is_version(version) && !older(version, SAYS_ITS_VERSION)
            });
            Ok(own.map(str::to_owned))
        }
        _ => Err(plain(answer).unwrap_or(Unknown::NotCpersona)),
    }
}

/// What a status alone tells.
fn plain(answer: &Answer) -> Option<Unknown> {
    match answer.status {
        401 => Some(Unknown::Refused),
        status if status == 429 || status >= 500 => Some(Unknown::Fails(status)),
        _ => answer.sends_on().then_some(Unknown::SendsOn),
    }
}

/// Looks at the server at `address`, signed in by `token`.
///
/// One from before `/api/v1` has its MCP endpoint answer for every address, and so refuses
/// the route in that endpoint's own way. A proxy before it can answer with a page. So
/// whatever is not the API's own answer has the endpoint itself asked, and it is a CPersona
/// only when that says so.
pub fn look(net: &Net, address: &Address, token: &Secret) -> Result<Looked, Unknown> {
    let answer = read(net, address, "overview", "", Some(token), LIMIT)?;
    if let Some(why) = plain(&answer) {
        return Err(why);
    }
    let said = answer.json();
    let has = |name: &str| said.as_ref().and_then(|said| said.get(name));
    let api = match answer.status {
        200 if has("counts").is_some_and(Json::is_object) => Some(Api::V1),
        403 => has("error").and_then(Json::as_str).map(|error| {
            match error.starts_with(PER_SUBJECT) {
                true => Api::PerSubject,
                // It knows the client and lets it read nothing yet.
                false => Api::V1,
            }
        }),
        _ => None,
    };
    let greeting = greet(net, address, Some(token));
    match api {
        // The API's own answer is enough; this only tells its version.
        Some(api) => Ok(Looked {
            api,
            version: greeting.ok().and_then(|a| greeted(&a).ok()).flatten(),
        }),
        None => {
            let version = greeted(&greeting?)?;
            let api = match has_the_api(version.as_deref()) {
                true => Api::NotOpen,
                false => Api::Legacy,
            };
            Ok(Looked { api, version })
        }
    }
}

/// The challenges of a server that wants to know who asks: what it says of signing in. None
/// when it answers anyone.
pub fn challenges(net: &Net, address: &Address) -> Result<Option<Vec<String>>, Unknown> {
    let answer = greet(net, address, None)?;
    match greeted(&answer) {
        Ok(_) => Ok(None),
        Err(Unknown::Refused) => Ok(Some(answer.challenges)),
        Err(why) => Err(why),
    }
}

/// `message`, which is another computer's, as it is shown: a server can say anything in it,
/// the `token` it was sent among it.
fn shown(message: &str, token: &Secret) -> String {
    let message = message.replace(token.expose(), "***");
    let seen = message.chars().filter(|c| !c.is_control());
    seen.take(LONGEST).collect()
}

/// The version a server says it is of, where it says one.
pub fn version(net: &Net, address: &Address, token: &Secret) -> Result<Option<String>, Unknown> {
    greeted(&greet(net, address, Some(token))?)
}

/// What a route's answer to `token` is to the screens. `version` gives the server's, for one
/// that does not answer for the API any more.
pub fn told(
    answer: &Answer,
    version: impl FnOnce() -> Option<String>,
    token: &Secret,
) -> Result<Json, ApiError> {
    if answer.sends_on() {
        return Err(ApiError::Http {
            status: answer.status,
            message: "the server sends the request on to another address, which is not followed"
                .into(),
        });
    }
    // The MCP endpoint answered for the route, in its own form.
    if answer
        .json()
        .is_some_and(|said| said.get("jsonrpc").is_some())
    {
        return Err(without_the_api(version()));
    }
    answered(answer.status, &answer.body).map_err(|error| match error {
        ApiError::Http {
            status: 403,
            message,
        } if message.starts_with(PER_SUBJECT) => ApiError::PerSubject {
            message: shown(&message, token),
        },
        ApiError::Http { status, message } => ApiError::Http {
            status,
            message: shown(&message, token),
        },
        error => error,
    })
}

/// Why nothing is read from a server of this version that does not answer for the API.
pub fn without_the_api(version: Option<String>) -> ApiError {
    match version {
        Some(version) if has_the_api(Some(&version)) => ApiError::NotOpen {
            version,
            message: "the server is not set to have its memories read from another computer \
                      (CPERSONA_DASHBOARD_REMOTE)"
                .into(),
        },
        version => ApiError::LegacyServer {
            version,
            message: "the server is a CPersona from before its memories could be read here".into(),
        },
    }
}
