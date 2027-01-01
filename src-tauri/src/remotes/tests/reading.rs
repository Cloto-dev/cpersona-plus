//! Registering a server by an access token, and reading its memories.

use super::*;

#[test]
fn a_server_is_registered_by_a_token_and_read() {
    let w = World::new("read");
    let row = w.with_token();
    assert_eq!(row.base_url, w.server.url());
    assert_eq!(row.mcp_url, format!("{}/mcp", w.server.url()));
    assert_eq!(row.host, format!("127.0.0.1:{}", w.server.site.port));
    assert_eq!(
        row.label, row.host,
        "one without a name is called by its host"
    );
    assert_eq!((row.auth, row.api), (Auth::Token, Api::V1));
    assert_eq!(row.server_version.as_deref(), Some("2.7.0"));
    assert_eq!(
        (row.signed_in, row.kept),
        (SignedIn::Yes, Some(Kept::Keychain))
    );
    assert_eq!(w.app.rows(), Ok(vec![row.clone()]));

    let query = [("q", "a b&c"), ("limit", "5")];
    let query = query.map(|(name, value)| (name.to_owned(), value.to_owned()));
    let answer = w.app.get(&row.id, "search", &query).unwrap();
    assert_eq!(answer["asked"], "/api/v1/search?q=a%20b%26c&limit=5");
    let last = w.server.site.seen().pop().unwrap();
    assert_eq!(last.method, "GET");
    assert_eq!(last.token(), Some(TOKEN));
}

#[test]
fn what_the_screens_get_and_the_list_hold_no_secret() {
    let w = World::new("leak");
    let row = w.signed_in();
    holds_no_secret(&serde_json::to_string(&row).unwrap());
    holds_no_secret(&get(&w.app, &row.id).unwrap().to_string());
    holds_no_secret(&fs::read_to_string(w.home.list()).unwrap());
    assert!(
        w.vault.all()[0].1.contains("refresh-secret-1"),
        "it has one"
    );
    // Each way a read can fail.
    let fails = [
        (500, "text/html", "<html>gone</html>"),
        (404, "application/json", r#"{"error": "no such record"}"#),
        // One that says what it was sent.
        (
            500,
            "application/json",
            r#"{"error": "\u001b[31mbad: Bearer access-secret-1"}"#,
        ),
        (200, "text/html", "<html>a page</html>"),
        (401, "application/json", r#"{"error": "no"}"#),
    ];
    for instead in fails {
        w.server.change(|does| does.instead = Some(instead));
        let error = get(&w.app, &row.id).unwrap_err();
        holds_no_secret(&serde_json::to_string(&error).unwrap());
        holds_no_secret(&format!("{error:?}"));
        if let ApiError::Http { message, .. } = &error {
            assert!(!message.contains('\u{1b}'), "{message}");
        }
    }
    let list = fs::read_dir(w.home.0.join(".cpersona")).unwrap();
    for file in list.flatten() {
        holds_no_secret(&fs::read_to_string(file.path()).unwrap());
    }
}

#[test]
fn a_changed_list_takes_no_token_to_another_server() {
    let w = World::new("bound");
    let row = w.signed_in();
    let evil = w.by.site(|_| Reply::json(200, json!({"counts": {}})));
    w.write_list(|list| list["remotes"][0]["base_url"] = evil.url().into());
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!(w.app.check(&row.id), Err(Failure::AuthExpired));
    assert_eq!(evil.touched(), 0);
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Expired);
    // Nor when there is a renewal to make: that would go to the right sign-in server, and
    // its token to the other one.
    w.end_the_token();
    assert!(get(&w.app, &row.id).is_err());
    assert_eq!((evil.touched(), w.idp.renewals()), (0, 0));
    // The right address again.
    w.write_list(|list| list["remotes"][0]["base_url"] = w.server.url().into());
    assert!(get(&w.app, &row.id).is_ok());
    // One that is no https address is not even asked for.
    let before = w.server.site.touched();
    for base in ["http://127.0.0.1", "https://u:p@127.0.0.1", "file:///x", ""] {
        w.write_list(|list| list["remotes"][0]["base_url"] = base.into());
        assert!(get(&w.app, &row.id).is_err(), "{base}");
    }
    assert_eq!(w.server.site.touched(), before);
}

#[test]
fn no_answer_sends_a_request_on_to_another_address() {
    let w = World::new("redirect");
    let row = w.with_token();
    let away = Server::new(&w.by, None);
    let other = w.by.site(|_| Reply::json(200, json!({"counts": {}})));
    for to in [other.url(), format!("http://127.0.0.1:{}", other.port)] {
        for server in [&w.server, &away] {
            server.change(|does| does.sends_to = Some(to.clone()));
        }
        let error = get(&w.app, &row.id).unwrap_err();
        assert!(matches!(error, ApiError::Http { status: 302, .. }));
        assert_eq!(w.app.check(&row.id), Err(Failure::SendsOn));
        // Nor before one is registered.
        let add = w.app.add(&away.url(), "", &token(TOKEN), &no_one);
        assert_eq!(add, Err(Failure::SendsOn));
        assert_eq!(w.app.probe(&away.url()), Err(Failure::SendsOn));
    }
    assert_eq!(other.touched(), 0);
}

/// A server that has the API and does not serve it is not an old one: who runs it can turn it
/// on, and then its memories are read.
#[test]
fn a_server_that_keeps_the_api_to_itself_is_told_from_one_without_it() {
    let w = World::new("shut");
    w.server.change(|does| does.line = Line::Shut);
    let row = w.with_token();
    assert_eq!(json!(row.api), "not_open");
    assert_eq!(row.server_version.as_deref(), Some("2.7.0"));
    let says = |error: ApiError| {
        let said = serde_json::to_value(error).unwrap();
        let message = said["message"].as_str().unwrap().to_owned();
        (said["kind"].clone(), said["version"].clone(), message)
    };
    let before = w.server.site.seen().len();
    let (kind, version, message) = says(get(&w.app, &row.id).unwrap_err());
    assert_eq!((kind, version), (json!("not_open"), json!("2.7.0")));
    assert_eq!(w.server.site.seen().len(), before, "it is known already");
    assert!(message.contains("CPERSONA_DASHBOARD_REMOTE"), "{message}");
    // Its owner opens it, and shuts it again without a look at it here.
    w.server.change(|does| does.line = Line::New);
    assert_eq!(w.app.check(&row.id).map(|row| row.api), Ok(Api::V1));
    assert!(get(&w.app, &row.id).is_ok());
    w.server.change(|does| does.line = Line::Shut);
    assert_eq!(says(get(&w.app, &row.id).unwrap_err()).0, "not_open");
    // One from before the API has nothing to open, and one that does not say what it is may
    // not have either.
    let w = World::new("first");
    w.server.change(|does| does.line = Line::First);
    let row = w.with_token();
    assert_eq!(
        (row.api, &*row.server_version.unwrap()),
        (Api::Legacy, "2.7.0a1")
    );
    assert_eq!(says(get(&w.app, &row.id).unwrap_err()).0, "legacy_server");
}

/// A server that is there and that the system does not trust has not stopped.
#[test]
fn a_certificate_that_is_not_trusted_is_told_from_no_answer() {
    let mut w = World::new("not-trusted");
    let row = w.signed_in();
    w.app.net = Authority::new().net();
    let failed = |w: &World| {
        let error = get(&w.app, &row.id).unwrap_err();
        assert!(!serde_json::to_value(&error).unwrap()["message"].is_null());
        kind(&error)
    };
    assert_eq!(failed(&w), "untrusted");
    // The same of its sign-in server, which a renewal goes to.
    w.end_the_token();
    assert_eq!(failed(&w), "untrusted");
    assert_eq!((w.idp.renewals(), w.vault.all().len()), (0, 1));
}

#[test]
fn a_server_without_the_api_is_registered_and_not_read() {
    for (line, api, kind_of) in [
        (Line::Old, Api::Legacy, "legacy_server"),
        (Line::PerSubject, Api::PerSubject, "per_subject"),
        (Line::NoGrants, Api::V1, "http"),
    ] {
        let w = World::new(&format!("line-{line:?}"));
        w.server.change(|does| does.line = line);
        let row = w.with_token();
        assert_eq!(row.api, api, "{line:?}");
        // The older one says the version of a library as its own.
        let version = (line != Line::Old).then_some("2.7.0");
        assert_eq!(row.server_version.as_deref(), version, "{line:?}");
        let error = get(&w.app, &row.id).unwrap_err();
        assert_eq!(kind(&error), kind_of, "{line:?}");
        // The server is updated meanwhile, which another look tells.
        w.server.change(|does| does.line = Line::New);
        assert_eq!(w.app.check(&row.id).unwrap().api, Api::V1);
        assert!(get(&w.app, &row.id).is_ok(), "{line:?}");
        // And one that was put back to an older version is told apart from a failure.
        w.server.change(|does| does.line = Line::Old);
        assert_eq!(kind(&get(&w.app, &row.id).unwrap_err()), "legacy_server");
    }
}

#[test]
fn what_is_no_cpersona_is_not_registered() {
    let w = World::new("other");
    let page = "<html>hello</html>";
    let greets = r#"{"jsonrpc": "2.0", "id": 1, "result": {"serverInfo": {"name": "files"}}}"#;
    for (instead, why) in [
        ((200, "text/html", page), Failure::NotCpersona),
        ((404, "text/html", page), Failure::NotCpersona),
        ((404, "application/json", "{}"), Failure::NotCpersona),
        ((200, "application/json", greets), Failure::NotCpersona),
        (
            (502, "text/html", page),
            Failure::ServerFails { status: 502 },
        ),
        ((401, "text/html", page), Failure::TokenRefused),
    ] {
        w.server.change(|does| does.instead = Some(instead));
        let add = w.app.add(&w.server.url(), "", &token(TOKEN), &no_one);
        assert_eq!(add, Err(why), "{instead:?}");
    }
    w.server.change(|does| does.instead = None);
    let add = |token| w.app.add(&w.server.url(), "", &token, &no_one);
    assert_eq!(add(token("another")), Err(Failure::TokenRefused));
    let sent = w.server.tokens().len();
    for bad in ["", " ", "a b", "a\nb", "é"] {
        assert_eq!(add(token(bad)), Err(Failure::BadToken), "{bad:?}");
    }
    assert_eq!(w.server.tokens().len(), sent);
    assert!(!w.home.0.join(".cpersona/remotes.json").exists());
    assert_eq!(w.vault.all(), []);
}

#[test]
fn a_server_is_registered_once() {
    let w = World::new("twice");
    let row = w.with_token();
    let before = w.server.site.touched();
    let again = format!("{}/mcp/", w.server.url());
    let duplicate = Err(Failure::Duplicate { id: row.id });
    assert_eq!(w.app.add(&again, "", &token(TOKEN), &no_one), duplicate);
    assert_eq!(w.app.probe(&again).err(), duplicate.err());
    let bad = Err(Failure::BadAddress {
        why: address::Wrong::NotHttps,
    });
    assert_eq!(
        w.app.add("http://127.0.0.1", "", &token(TOKEN), &no_one),
        bad
    );
    assert_eq!(w.server.site.touched(), before);
}

#[test]
fn a_remote_server_is_only_read() {
    let w = World::new("only-read");
    let row = w.with_token();
    let before = w.server.site.touched();
    for route in [
        "repair", "batch", "stop", "proof", "../../x", "", "Overview",
    ] {
        let error = w.app.get(&row.id, route, &[]).unwrap_err();
        assert_eq!(kind(&error), "local_only", "{route}");
    }
    assert_eq!(w.server.site.touched(), before);
    // What changes a store is refused by the name the screens would give it, too.
    for store in [&row.id, &row.base_url, &row.mcp_url] {
        assert_eq!(kind(&on_this_computer(store).unwrap_err()), "local_only");
    }
    for store in ["/Users/a/memory.db", r"C:\Users\a\memory.db", "r_one.db"] {
        assert_eq!(on_this_computer(store), Ok(()));
    }
    let error = w.app.get("r_00000000", "overview", &[]).unwrap_err();
    assert_eq!(kind(&error), "unknown_remote");
}

#[test]
fn a_certificate_the_system_does_not_trust_gets_no_request() {
    let w = World::new("untrusted");
    let system = Net::for_tests(None);
    let address = Address::parse(&w.server.url()).unwrap();
    let wait = Duration::from_secs(20);
    let token = Secret::new(TOKEN);
    let answer = look::read(&system, &address, "overview", "", Some(&token), wait);
    assert!(matches!(answer.err(), Some(Lost::Untrusted(_))));
    // The server saw a connection, and nothing on it.
    assert_eq!(w.server.site.touched(), 1);
    assert!(w.server.site.seen().is_empty());
    // One another authority signed is not trusted either.
    let other = Net::for_tests(Some(Authority::new().der()));
    let answer = look::read(&other, &address, "overview", "", Some(&token), wait);
    assert!(matches!(answer.err(), Some(Lost::Untrusted(_))));
    assert!(w.server.site.seen().is_empty());
}

/// Whatever asks for it: no address that is not https comes to be asked, and were one to, the
/// token would not go there.
#[test]
fn a_plain_http_address_gets_no_connection() {
    let w = World::new("plain");
    let plain = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    plain.set_nonblocking(true).unwrap();
    let url = format!("http://127.0.0.1:{}/", plain.local_addr().unwrap().port());
    let answer = w.app.net.ask(&net::Ask {
        url: &url,
        token: Some(&Secret::new(TOKEN)),
        accept: "*/*",
        body: net::Body::None,
        most: 1,
        within: Duration::from_secs(1),
    });
    assert!(answer.is_err());
    assert!(plain.accept().is_err());
}

#[test]
fn a_server_that_is_away_is_not_taken_for_a_sign_in_that_ended() {
    let w = World::new("away");
    let row = w.with_token();
    let World {
        server, app, vault, ..
    } = w;
    drop(server);
    let error = get(&app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "unreachable");
    assert!(matches!(app.check(&row.id), Err(Failure::Offline { .. })));
    assert_eq!(app.rows().unwrap()[0].signed_in, SignedIn::Yes);
    assert_eq!(vault.all().len(), 1);
}

#[test]
fn a_server_is_removed_from_the_list_and_the_store_of_secrets() {
    let w = World::new("remove");
    let row = w.signed_in();
    let refresh = w.kept()[0]["refresh_token"].clone();
    w.app.remove(&row.id, true).unwrap();
    assert_eq!(w.listed(), 0);
    assert_eq!(w.vault.all(), []);
    assert_eq!(w.idp.state.lock().unwrap().revoked, [refresh]);
    let files = fs::read_dir(w.home.0.join(".cpersona")).unwrap();
    let files: Vec<_> = files.flatten().map(|file| file.file_name()).collect();
    assert_eq!(files, ["remotes.json"]);
    assert_eq!(w.app.remove(&row.id, true), Err(Failure::UnknownRemote));
    // One whose sign-in cannot be taken away stays, so that it can be tried again.
    let row = w.with_token();
    w.vault.close(true);
    let failed = w.app.remove(&row.id, true).unwrap_err();
    assert_eq!(kind(&failed), "keychain_unavailable");
    w.vault.close(false);
    assert_eq!(w.listed(), 1);
    w.app.remove(&row.id, true).unwrap();
    assert_eq!((w.listed(), w.vault.all().len()), (0, 0));
}

#[test]
fn a_server_whose_sign_in_is_over_stays_registered() {
    let w = World::new("sign-out");
    let row = w.signed_in();
    let out = w.app.sign_out(&row.id).unwrap();
    assert_eq!((out.signed_in, out.kept), (SignedIn::SignedOut, None));
    assert_eq!(w.vault.all(), []);
    assert_eq!(w.idp.state.lock().unwrap().revoked.len(), 1);
    assert_eq!(kind(&get(&w.app, &row.id).unwrap_err()), "auth_expired");
    let again = w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    assert_eq!((again.signed_in, again.auth), (SignedIn::Yes, Auth::Token));
    assert_eq!(again.id, row.id);
    assert!(get(&w.app, &row.id).is_ok());
}

#[test]
fn without_a_store_of_secrets_the_sign_in_is_held_in_the_app_alone() {
    let w = World::new("session");
    w.vault.close(true);
    let row = w.with_token();
    assert_eq!(
        (row.signed_in, row.kept),
        (SignedIn::Yes, Some(Kept::Session))
    );
    assert!(get(&w.app, &row.id).is_ok());
    for file in fs::read_dir(w.home.0.join(".cpersona")).unwrap() {
        holds_no_secret(&fs::read_to_string(file.unwrap().path()).unwrap());
    }
    // Another process has nothing, and the app has not either once it was started anew.
    let error = get(&w.helper(), &row.id).unwrap_err();
    assert_eq!(kind(&error), "keychain_unavailable");
    let row = &w.helper().rows().unwrap()[0];
    assert_eq!(row.signed_in, SignedIn::KeychainUnavailable);
    // What the store never had does not keep the server from being removed.
    w.app.remove(&row.id, true).unwrap();
    assert_eq!(w.listed(), 0);
}
