//! Signing in with the browser.

use super::*;

/// Signs in with the browser to a server that is not registered; `client_id` is one the user
/// entered.
fn add(w: &World, client_id: Option<&str>) -> Result<Row, Failure> {
    let client_id = client_id.map(str::to_owned);
    let oauth = SignIn::Oauth { client_id };
    w.app.add(&w.server.url(), "Home", &oauth, &w.browser())
}

#[test]
fn a_user_signs_in_with_the_browser_and_reads() {
    let w = World::new("sign-in");
    let probed = w.app.probe(&format!("{}/mcp", w.server.url())).unwrap();
    assert_eq!(probed.base_url, w.server.url());
    assert_eq!(probed.issuer, Some(w.idp.issuer()));
    assert_eq!(
        (probed.sign_in, probed.client_id_needed),
        (Auth::Oauth, false)
    );
    assert_eq!(w.server.tokens(), [""; 0], "nothing is sent to look");
    assert!(w.idp.state.lock().unwrap().clients.is_empty());

    let row = w.signed_in();
    assert_eq!((row.auth, row.api), (Auth::Oauth, Api::V1));
    assert_eq!(row.issuer, Some(w.idp.issuer()));
    assert_eq!(row.client_id.as_deref(), Some("client-0"));
    let answer = get(&w.app, &row.id).unwrap();
    assert_eq!(answer["counts"]["memories"], 3);
    // The proof was checked by the sign-in server, and so were the address and the client.
    let asked = w.idp.state.lock().unwrap().asked.clone();
    assert_eq!(asked["resource"], format!("{}/mcp", w.server.url()));
    assert_eq!(asked["scope"], "memory offline_access");
    let [kept] = &w.kept()[..] else {
        panic!("one sign-in is kept");
    };
    assert_eq!(kept["kind"], "oauth");
    assert_eq!(kept["bound_base_url"], w.server.url());
    assert_eq!(kept["access_token"], "access-secret-1");
    assert_eq!(kept["refresh_token"], "refresh-secret-1");
    assert_eq!(kept["token_endpoint"], w.idp.site.url() + "/token");
}

#[test]
fn what_a_server_says_of_its_sign_in_is_checked_before_the_browser_opens() {
    let http = |name: &str| json!({ name: "http://127.0.0.1/x" });
    let not_https = "its sign-in server has no https address to sign in at";
    let no_proof = "its sign-in server does not take the proof that keeps the code safe";
    for (says, why) in [
        (http("token_endpoint"), not_https),
        (http("authorization_endpoint"), not_https),
        (json!({"token_endpoint": null}), not_https),
        (
            json!({"code_challenge_methods_supported": ["plain"]}),
            no_proof,
        ),
        (json!({"code_challenge_methods_supported": []}), no_proof),
    ] {
        let w = World::new("unfit");
        w.idp.state.lock().unwrap().says = says.clone();
        assert_eq!(unfit(&w), why, "{says}");
    }
    let w = World::new("issuer");
    let own = w.idp.issuer();
    for issuer in [
        "https://evil.example".to_owned(),
        own.clone() + "/",
        own + "/a",
    ] {
        w.idp.state.lock().unwrap().issuer = Some(issuer);
        assert_eq!(unfit(&w), "its sign-in server names another issuer");
    }
    let w = World::new("resource");
    for resource in ["https://memory.example/mcp", "https://127.0.0.1/mcp"] {
        w.server
            .change(|does| does.resource = Some(resource.into()));
        assert_eq!(
            unfit(&w),
            "it names another server than itself",
            "{resource}"
        );
    }
}

/// Why a server's sign-in is not begun. The user can still enter a token.
fn unfit(w: &World) -> String {
    let oauth = SignIn::Oauth { client_id: None };
    let failed = w.app.add(&w.server.url(), "", &oauth, &no_one);
    let probed = w.app.probe(&w.server.url()).unwrap();
    assert_eq!((probed.sign_in, probed.issuer), (Auth::Token, None));
    match failed {
        Err(Failure::BadSignInServer { message }) => message,
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_proof_is_asked_for_also_where_the_server_does_not_say_that_it_takes_one() {
    let w = World::new("proof-unsaid");
    let unsaid = json!({"code_challenge_methods_supported": null});
    w.idp.state.lock().unwrap().says = unsaid;
    // The sign-in server refuses a request without the proof, or with another.
    assert_eq!(add(&w, None).map(|row| row.auth), Ok(Auth::Oauth));
}

#[test]
fn a_server_without_a_sign_in_says_so() {
    let by = Authority::new();
    let (idp, server) = (Idp::new(&by), Server::new(&by, None));
    let w = World::of("no-oauth", by, idp, server);
    assert_eq!(add(&w, None), Err(Failure::NoOauth));
    assert_eq!(w.app.probe(&w.server.url()).unwrap().sign_in, Auth::Token);
}

#[test]
fn a_client_id_is_asked_for_where_the_app_cannot_register_itself() {
    let w = World::new("client-id");
    let none = json!({"registration_endpoint": null});
    w.idp.state.lock().unwrap().says = none;
    assert!(w.app.probe(&w.server.url()).unwrap().client_id_needed);
    let oauth = SignIn::Oauth { client_id: None };
    let failed = w.app.add(&w.server.url(), "", &oauth, &no_one);
    assert_eq!(failed, Err(Failure::ClientIdNeeded));
    let row = add(&w, Some(" entered ")).unwrap();
    assert_eq!(row.client_id.as_deref(), Some("entered"));
    // One that has the address and refuses.
    let w = World::new("client-refused");
    let closed = json!({"registration_endpoint": w.idp.site.url() + "/closed"});
    w.idp.state.lock().unwrap().says = closed;
    let failed = w.app.add(&w.server.url(), "", &oauth, &no_one);
    assert_eq!(failed, Err(Failure::ClientIdNeeded));
}

#[test]
fn signing_in_again_stays_the_client_the_server_knows() {
    let w = World::new("again");
    let row = w.signed_in();
    w.idp.state.lock().unwrap().end();
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Expired);
    let oauth = SignIn::Oauth { client_id: None };
    let again = w.app.sign_in(&row.id, &oauth, &w.browser()).unwrap();
    assert_eq!(again.client_id, row.client_id);
    assert_eq!((again.signed_in, again.id), (SignedIn::Yes, row.id.clone()));
    assert!(get(&w.app, &row.id).is_ok());
    // It comes back to the same port, which some sign-in servers ask for. A program that
    // another test starts just then can hold the port a moment longer, so not each time.
    let back = || w.idp.state.lock().unwrap().asked["redirect_uri"].clone();
    let same = |_| {
        let before = back();
        w.app.sign_in(&row.id, &oauth, &w.browser()).unwrap();
        back() == before
    };
    assert!((0..10).any(same));
    assert_eq!(w.idp.state.lock().unwrap().clients.len(), 1);
    // Also when it was a token in between, of which there is no client to show.
    let between = w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    assert_eq!((between.auth, between.client_id), (Auth::Token, None));
    let again = w.app.sign_in(&row.id, &oauth, &w.browser()).unwrap();
    assert_eq!(again.client_id, row.client_id);
    assert_eq!(w.idp.state.lock().unwrap().clients.len(), 1);
}

#[test]
fn nothing_is_kept_of_a_sign_in_that_did_not_end_well() {
    let w = World::new("not-ended");
    // The user refuses.
    let oauth = SignIn::Oauth { client_id: None };
    let refuses = |page: &str| {
        let back = w.idp.signs_in(page);
        let back = back.replace("code=code-secret", "error=access_denied&x");
        thread::spawn(move || visit(&back));
        Ok(())
    };
    let failed = w.app.add(&w.server.url(), "", &oauth, &refuses);
    let error = "access_denied".to_owned();
    assert_eq!(failed, Err(Failure::SignInRefused { error }));
    // The code is another one's.
    let another = |page: &str| {
        let back = w.idp.signs_in(page).replace("code-secret", "other-code");
        thread::spawn(move || visit(&back));
        Ok(())
    };
    let failed = w.app.add(&w.server.url(), "", &oauth, &another);
    let error = "invalid_grant".to_owned();
    assert_eq!(failed, Err(Failure::SignInRefused { error }));
    // The user cancels, once the page is open.
    let cancels = |_: &str| {
        w.app.cancel();
        Ok(())
    };
    let failed = w.app.add(&w.server.url(), "", &oauth, &cancels);
    assert_eq!(failed, Err(Failure::Cancelled));
    let none = |_: &str| Err("none".to_owned());
    let failed = w.app.add(&w.server.url(), "", &oauth, &none);
    assert_eq!(kind(&failed.unwrap_err()), "no_browser");
    // The server does not take the token, which is then given back.
    let changed = |page: &str| {
        w.browser()(page)?;
        w.server
            .change(|does| does.instead = Some((401, "text/html", "")));
        Ok(())
    };
    let failed = w.app.add(&w.server.url(), "", &oauth, &changed);
    assert_eq!(failed, Err(Failure::TokenRefused));
    assert_eq!(w.idp.state.lock().unwrap().revoked, ["refresh-secret-1"]);

    assert_eq!(w.listed(), 0);
    assert_eq!(w.vault.all(), []);
}

#[test]
fn a_sign_in_the_list_cannot_name_is_not_kept() {
    // A folder where the list is, or where a new one is written first: the one cannot be
    // read, the other only not be written.
    for file in ["remotes.json", "remotes.json.tmp"] {
        let w = World::new("unlisted");
        // Once the page is open, so that the list was read by then.
        let file = w.home.list().with_file_name(file);
        let breaks = |page: &str| {
            w.browser()(page)?;
            fs::create_dir_all(file.join("in-the-way")).unwrap();
            Ok(())
        };
        let oauth = SignIn::Oauth { client_id: None };
        let failed = w.app.add(&w.server.url(), "", &oauth, &breaks);
        assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
        assert_eq!(w.vault.all(), []);
        assert_eq!(w.idp.state.lock().unwrap().revoked, ["refresh-secret-1"]);
    }
}

/// The browser's page after the sign-in is the app's own, and says nothing of the server.
#[test]
fn the_browser_is_told_to_go_back_to_the_app() {
    let w = World::new("page");
    let (tell, told) = std::sync::mpsc::channel();
    let browser = |page: &str| {
        let (back, tell) = (w.idp.signs_in(page), tell.clone());
        thread::spawn(move || tell.send(visit(&back)));
        Ok(())
    };
    let oauth = SignIn::Oauth { client_id: None };
    w.app.add(&w.server.url(), "", &oauth, &browser).unwrap();
    let page = told.recv().unwrap();
    assert!(page.starts_with("HTTP/1.1 200 "), "{page}");
    assert!(page.contains("CPersona+に戻ってください。"), "{page}");
    holds_no_secret(&page);
}
