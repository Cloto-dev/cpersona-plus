//! The address of a remote CPersona server.
//!
//! It is an https address and nothing else: a token that goes to a plain http address goes to
//! whatever listens there. One with a user, a query or a fragment is refused rather than
//! cut to size, as what a user pastes with the address can be a token, which would then be
//! taken as if all were well. The rules are those of CPersona's own clients
//! (`dashboard/client.py` and `proxy_stdio.py`), so that the app and an AI app's relay mean
//! the same server by the same entry.

use serde::Serialize;
use url::Url;

/// Why a text is not the address of a server.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Wrong {
    Empty,
    /// It has a space, the end of a line, or another character that is not seen.
    Spaces,
    /// It does not begin with `https://`.
    NotHttps,
    /// It has a user or a password.
    User,
    Query,
    Fragment,
    /// No server can be read from it.
    Unreadable,
}

/// The address below which a server has its API and its MCP endpoint: no slash at the end,
/// the host in its ASCII form, and the port only where it is not 443.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Address(String);

impl Address {
    /// The address a user means by `text`, which may be that of the MCP endpoint.
    pub fn parse(text: &str) -> Result<Address, Wrong> {
        if text.is_empty() {
            return Err(Wrong::Empty);
        }
        // Looked for in the text, as the parser below drops some and takes others.
        if text.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(Wrong::Spaces);
        }
        const HTTPS: &str = "https://";
        let start = text.get(..HTTPS.len());
        if !start.is_some_and(|start| start.eq_ignore_ascii_case(HTTPS)) {
            return Err(Wrong::NotHttps);
        }
        let rest = &text[HTTPS.len()..];
        let server = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
        if server.contains('@') {
            return Err(Wrong::User);
        }
        // The parser reads a backslash as a slash, and passes over slashes before the host.
        if server.is_empty() || text.contains('\\') {
            return Err(Wrong::Unreadable);
        }
        let url = Url::parse(text).map_err(|_| Wrong::Unreadable)?;
        if url.query().is_some() {
            return Err(Wrong::Query);
        }
        if url.fragment().is_some() {
            return Err(Wrong::Fragment);
        }
        let path = url.path().trim_end_matches('/');
        let path = path.strip_suffix("/mcp").unwrap_or(path);
        let path = path.trim_end_matches('/');
        Ok(Address(url.origin().ascii_serialization() + path))
    }

    /// An address as [`Address::as_str`] gave it; None for any other text.
    pub fn kept(text: &str) -> Option<Address> {
        Address::parse(text)
            .ok()
            .filter(|address| address.0 == text)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The MCP endpoint, which AI apps' relays reach.
    pub fn mcp(&self) -> String {
        format!("{}/mcp", self.0)
    }

    /// A route of the API.
    pub fn api(&self, route: &str) -> String {
        format!("{}/api/v1/{route}", self.0)
    }

    fn url(&self) -> Url {
        Url::parse(&self.0).expect("an address is a URL")
    }

    /// The host, and the port where it is not the usual one.
    pub fn host(&self) -> String {
        let url = self.url();
        let host = url.host_str().unwrap_or_default();
        match url.port() {
            Some(port) => format!("{host}:{port}"),
            None => host.to_owned(),
        }
    }

    /// The host's name in its own script, where [`Address::host`] has it in another form. A
    /// name can look like another one's, so the two are to be shown together.
    pub fn host_in_script(&self) -> Option<String> {
        let url = self.url();
        let host = url.host_str()?;
        let (name, read) = idna::domain_to_unicode(host);
        (read.is_ok() && name != host).then_some(name)
    }

    /// Whether `url` is of this server: https, the same host and the same port.
    pub fn serves(&self, url: &Url) -> bool {
        url.origin() == self.url().origin()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(text: &str) -> Result<String, Wrong> {
        Address::parse(text).map(|a| a.as_str().to_owned())
    }

    #[test]
    fn an_address_is_kept_in_one_form() {
        for (text, address) in [
            ("https://host.example", "https://host.example"),
            ("https://host.example/", "https://host.example"),
            ("https://host.example/mcp", "https://host.example"),
            ("https://host.example/mcp/", "https://host.example"),
            ("https://host.example/sub/mcp", "https://host.example/sub"),
            (
                "https://host.example/sub//mcp//",
                "https://host.example/sub",
            ),
            ("https://host.example/sub", "https://host.example/sub"),
            // Only as a part of its own.
            ("https://host.example/xmcp", "https://host.example/xmcp"),
            ("https://host.example/mcp/x", "https://host.example/mcp/x"),
            ("HTTPS://Host.Example:443/", "https://host.example"),
            ("https://host.example:8443/mcp", "https://host.example:8443"),
            ("https://[::1]:8443/mcp", "https://[::1]:8443"),
            ("https://記憶.example/mcp", "https://xn--bluv21g.example"),
        ] {
            assert_eq!(parsed(text).as_deref(), Ok(address), "{text}");
            assert_eq!(parsed(address).as_deref(), Ok(address), "{address}");
        }
    }

    #[test]
    fn anything_but_an_https_address_alone_is_refused_and_not_cut_to_size() {
        for (text, wrong) in [
            ("", Wrong::Empty),
            (" https://host.example", Wrong::Spaces),
            ("https://host.example\n", Wrong::Spaces),
            ("https://ho st.example", Wrong::Spaces),
            ("https://host.example/\u{0}", Wrong::Spaces),
            ("http://host.example", Wrong::NotHttps),
            ("http://127.0.0.1:8000", Wrong::NotHttps),
            ("http://localhost", Wrong::NotHttps),
            ("host.example", Wrong::NotHttps),
            ("file:///etc/hosts", Wrong::NotHttps),
            ("javascript:alert(1)", Wrong::NotHttps),
            ("https:host.example", Wrong::NotHttps),
            ("https://u:p@host.example", Wrong::User),
            ("https://token@host.example/mcp", Wrong::User),
            ("https://@host.example", Wrong::User),
            ("https://host.example?token=x", Wrong::Query),
            ("https://host.example/mcp?", Wrong::Query),
            ("https://host.example/#x", Wrong::Fragment),
            ("https://host.example#", Wrong::Fragment),
            ("https://", Wrong::Unreadable),
            ("https:///host.example", Wrong::Unreadable),
            (r"https://host.example\@evil.example", Wrong::User),
            (r"https://host.example\mcp", Wrong::Unreadable),
            ("https://host.example:99999", Wrong::Unreadable),
        ] {
            assert_eq!(parsed(text), Err(wrong), "{text:?}");
        }
    }

    #[test]
    fn the_routes_are_below_the_address() {
        let of = |text| Address::parse(text).unwrap();
        let sub = of("https://host.example/sub/mcp");
        assert_eq!(sub.mcp(), "https://host.example/sub/mcp");
        assert_eq!(
            sub.api("overview"),
            "https://host.example/sub/api/v1/overview"
        );
        assert_eq!(of("https://host.example").mcp(), "https://host.example/mcp");
    }

    #[test]
    fn only_a_whole_address_is_taken_from_the_list() {
        assert!(Address::kept("https://host.example/sub").is_some());
        for text in ["https://host.example/", "http://host.example", ""] {
            assert!(Address::kept(text).is_none(), "{text}");
        }
    }

    #[test]
    fn a_name_in_another_script_is_told_beside_its_ascii_form() {
        let of = |text| Address::parse(text).unwrap();
        let one = of("https://記憶.example:8443");
        assert_eq!(one.host(), "xn--bluv21g.example:8443");
        assert_eq!(one.host_in_script().as_deref(), Some("記憶.example"));
        let plain = of("https://host.example/sub");
        assert_eq!(plain.host(), "host.example");
        assert_eq!(plain.host_in_script(), None);
    }

    #[test]
    fn a_url_of_another_host_scheme_or_port_is_not_this_servers() {
        let of = Address::parse("https://host.example/sub").unwrap();
        let serves = |url: &str| of.serves(&Url::parse(url).unwrap());
        assert!(serves("https://host.example/anything"));
        assert!(serves("https://HOST.example:443/"));
        for other in [
            "http://host.example/sub",
            "https://host.example:8443/sub",
            "https://host.example.evil.example/sub",
        ] {
            assert!(!serves(other), "{other}");
        }
    }
}
