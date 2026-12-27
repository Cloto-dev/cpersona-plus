//! The capability that lets the app hand links to the system's browser. The opener
//! plugin compiles each `url` of the capability's scope with `glob::Pattern::new` and
//! checks an address with `Pattern::matches` (default options, so `*` also matches
//! `/`). These tests hold that scope to the app's own pages over HTTPS.

use std::{fs, path::Path};

use serde_json::Value;

/// The permissions of every capability the app is built with; the plugin joins the
/// scopes of them all.
fn permissions() -> Vec<Value> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut all = Vec::new();
    for file in fs::read_dir(dir).expect("the capabilities folder") {
        let text = fs::read_to_string(file.expect("a capability file").path())
            .expect("a readable capability");
        let capability: Value = serde_json::from_str(&text).expect("the capability is JSON");
        all.extend(
            capability["permissions"]
                .as_array()
                .expect("the capability lists permissions")
                .iter()
                .cloned(),
        );
    }
    all
}

/// A permission's name, whether it is given as a string or as an object with a scope.
fn identifier(permission: &Value) -> &str {
    permission
        .as_str()
        .or_else(|| permission["identifier"].as_str())
        .expect("every permission has a name")
}

fn opener_permissions() -> Vec<Value> {
    permissions()
        .into_iter()
        .filter(|p| identifier(p).starts_with("opener:"))
        .collect()
}

/// Whether the opener plugin would open `url`, as it decides it.
fn opens(url: &str) -> bool {
    opener_permissions().iter().any(|permission| {
        let denied = permission["deny"]
            .as_array()
            .is_some_and(|deny| !deny.is_empty());
        assert!(!denied, "the tests do not model a deny scope");
        permission["allow"].as_array().is_some_and(|allow| {
            allow.iter().any(|entry| {
                let pattern = entry["url"].as_str().expect("a scope entry is a url");
                glob::Pattern::new(pattern)
                    .expect("the plugin accepts the pattern")
                    .matches(url)
            })
        })
    })
}

#[test]
fn grants_only_the_scoped_permission_to_open_addresses() {
    // opener:default also grants allow-default-urls, which opens any http or https
    // address, and the plugin's other permissions open or reveal local files.
    let names: Vec<String> = opener_permissions()
        .iter()
        .map(|p| identifier(p).to_string())
        .collect();
    assert_eq!(names, ["opener:allow-open-url"]);
}

/// The updater's own commands would fetch and install a version without what the app looks at
/// before it does.
#[test]
fn grants_the_page_nothing_of_the_updater() {
    let all = permissions();
    assert!(!all.is_empty());
    let updater = all.iter().map(identifier).filter(|p| p.contains("updater"));
    assert_eq!(updater.count(), 0);
}

#[test]
fn opens_the_apps_own_pages() {
    for url in [
        "https://github.com/Cloto-dev/cpersona-plus",
        "https://github.com/Cloto-dev/cpersona-plus/issues",
        "https://cpersona.cloto.dev/",
    ] {
        assert!(opens(url), "{url} should open");
    }
}

#[test]
fn refuses_every_other_address() {
    for url in [
        // Not over HTTPS.
        "http://github.com/Cloto-dev/cpersona-plus",
        "http://cpersona.cloto.dev/",
        // Another account whose name starts the same way.
        "https://github.com/Cloto-dev-other/cpersona-plus",
        // Another account.
        "https://github.com/someone/cpersona-plus",
        // Hosts that start like GitHub's, or carry its address in the user name.
        "https://github.com.example.com/Cloto-dev/cpersona-plus",
        "https://github.com@example.com/Cloto-dev/cpersona-plus",
        "https://gist.github.com/Cloto-dev/cpersona-plus",
        "https://cpersona.cloto.dev.example.com/",
        "https://other.cloto.dev/",
        // GitHub's address inside another site's.
        "https://example.com/https://github.com/Cloto-dev/cpersona-plus",
        // Other schemes the plugin can open.
        "mailto:someone@example.com",
        "file:///etc/hosts",
    ] {
        assert!(!opens(url), "{url} should be refused");
    }
}
