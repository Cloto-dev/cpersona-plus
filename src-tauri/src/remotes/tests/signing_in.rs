//! Signing in with the browser.

use std::sync::atomic::{AtomicBool, Ordering};

use super::*;

/// Signs in with the browser to a server that is not registered; `client_id` is one the user
/// entered.
fn add(w: &World, client_id: Option<&str>) -> Result<Row, Failure> {
    let oauth = in_browser(client_id);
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
fn a_sign_in_is_under_way_until_it_is_kept_or_ends() {
    let w = World::new("under-way");
    assert!(!w.app.signs_in());
    let opens = |page: &str| {
        assert!(w.app.signs_in());
        w.browser()(page)
    };
    let oauth = in_browser(None);
    let row = w.app.add(&w.server.url(), "Home", &oauth, &opens).unwrap();
    assert!(!w.app.signs_in());
    let fails = |_: &str| Err("no browser".to_owned());
    assert!(w.app.sign_in(&row.id, &oauth, &fails).is_err());
    assert!(!w.app.signs_in());
    // The user gives up, and the app has yet to notice.
    let gives_up = |_: &str| {
        w.app.cancel();
        assert!(!w.app.signs_in());
        Ok(())
    };
    let ended = w.app.sign_in(&row.id, &oauth, &gives_up);
    assert_eq!(ended, Err(Failure::Cancelled));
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
    let oauth = in_browser(None);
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
    let oauth = in_browser(None);
    let failed = w.app.add(&w.server.url(), "", &oauth, &no_one);
    assert_eq!(failed, Err(Failure::ClientIdNeeded));
    // Who runs the sign-in server registered it there.
    w.idp.knows("entered");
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
    let oauth = in_browser(None);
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
    let oauth = in_browser(None);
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
        let oauth = in_browser(None);
        let failed = w.app.add(&w.server.url(), "", &oauth, &breaks);
        assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
        assert_eq!(w.vault.all(), []);
        assert_eq!(w.idp.state.lock().unwrap().revoked, ["refresh-secret-1"]);
    }
}

/// What is kept then is the sign-in of before, which stays as good as it was.
#[test]
fn a_new_sign_in_the_list_cannot_note_is_given_back() {
    let w = World::new("unnoted");
    w.idp.knows("entered");
    let row = w.signed_in();
    let file = w.home.list().with_file_name("remotes.json.tmp");
    let breaks = |page: &str| {
        w.browser()(page)?;
        fs::create_dir_all(file.join("in-the-way")).unwrap();
        Ok(())
    };
    let entered = in_browser(Some("entered"));
    let failed = w.app.sign_in(&row.id, &entered, &breaks);
    assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-1");
    assert_eq!(w.idp.state.lock().unwrap().revoked, ["refresh-secret-2"]);
    assert!(get(&w.app, &row.id).is_ok());
    // A server that could not be taken out has no sign-in any more, here or there.
    assert!(w.app.remove(&row.id, true).is_err());
    assert_eq!((w.listed(), w.vault.all().len()), (1, 0));
    let revoked = w.idp.state.lock().unwrap().revoked.clone();
    assert_eq!(revoked, ["refresh-secret-2", "refresh-secret-1"]);
}

/// The browser's page after the sign-in is the app's own, and says nothing of the server.
#[test]
fn the_browser_is_told_to_go_back_to_the_app() {
    for (lang, says) in [
        (Lang::Ja, "CPersona+に戻ってください。"),
        (Lang::En, "Go back to CPersona+."),
    ] {
        let mut w = World::new("page");
        w.app.lang = Box::new(move || lang);
        let (tell, told) = std::sync::mpsc::channel();
        let browser = |page: &str| {
            let (back, tell) = (w.idp.signs_in(page), tell.clone());
            thread::spawn(move || tell.send(visit(&back)));
            Ok(())
        };
        let oauth = in_browser(None);
        w.app.add(&w.server.url(), "", &oauth, &browser).unwrap();
        let page = told.recv().unwrap();
        assert!(page.starts_with("HTTP/1.1 200 "), "{page}");
        assert!(page.contains(says), "{page}");
        holds_no_secret(&page);
    }
}

/// Whatever the sign-in is at when the user cancels it.
#[test]
fn a_sign_in_that_is_cancelled_goes_no_further() {
    const ISSUER: &str = "/.well-known/oauth-authorization-server";
    // Where it is then, and whether the browser was opened and a token given by then.
    for (at_idp, path, opened, given) in [
        (false, "/mcp", false, false),
        (true, ISSUER, false, false),
        (true, "/register", false, false),
        (true, "/token", true, true),
        (false, "/api/v1/overview", true, true),
    ] {
        for again in [false, true] {
            let w = World::new("cancelled");
            let row = again.then(|| w.signed_in());
            // Else the client is one that is there already.
            w.idp.state.lock().unwrap().path = "/tenant";
            let path = match path {
                ISSUER => "/.well-known/oauth-authorization-server/tenant",
                path => path,
            };
            let site = if at_idp { &w.idp.site } else { &w.server.site };
            let (before, sent) = (w.idp.state.lock().unwrap().registered, w.server.tokens());
            let was_opened = AtomicBool::new(false);
            let browser = |page: &str| {
                was_opened.store(true, Ordering::Relaxed);
                w.browser()(page)
            };
            let stopped = site.stops_at(path);
            let failed = thread::scope(|scope| {
                let signs = scope.spawn(|| match &row {
                    Some(row) => w.app.sign_in(&row.id, &in_browser(None), &browser),
                    None => w.app.add(&w.server.url(), "", &in_browser(None), &browser),
                });
                stopped.meanwhile(|| w.app.cancel());
                signs.join().unwrap()
            });
            assert_eq!(failed, Err(Failure::Cancelled), "{path} {again}");
            assert_eq!(was_opened.load(Ordering::Relaxed), opened, "{path}");
            let state = w.idp.state.lock().unwrap();
            let registers = opened || path == "/register";
            assert_eq!(state.registered - before, usize::from(registers), "{path}");
            // What was given is given back, and was not used.
            let nth = 1 + usize::from(again);
            let revoked: Vec<_> = given
                .then(|| format!("refresh-secret-{nth}"))
                .into_iter()
                .collect();
            assert_eq!(state.revoked, revoked, "{path} {again}");
            if path == "/token" {
                assert_eq!(w.server.tokens(), sent, "{again}");
            }
            drop(state);
            assert_eq!(w.vault.all().len(), usize::from(again), "{path}");
            let kept = again.then(|| w.kept()[0]["refresh_token"].clone());
            assert!(kept.is_none_or(|kept| kept == "refresh-secret-1"), "{path}");
        }
    }
    // Also where it would have failed: it is not what the user is to be told then.
    let w = World::new("cancelled-failed");
    let closed = json!({"registration_endpoint": w.idp.site.url() + "/closed"});
    w.idp.state.lock().unwrap().says = closed;
    let stopped = w.idp.site.stops_at("/closed");
    let oauth = in_browser(None);
    let failed = thread::scope(|scope| {
        let adds = scope.spawn(|| w.app.add(&w.server.url(), "", &oauth, &no_one));
        stopped.meanwhile(|| w.app.cancel());
        adds.join().unwrap()
    });
    assert_eq!(failed, Err(Failure::Cancelled));
    // One by a token is ended too.
    let w = World::new("cancelled-token");
    let stopped = w.server.site.stops_at("/api/v1/overview");
    let failed = thread::scope(|scope| {
        let adds = scope.spawn(|| w.app.add(&w.server.url(), "", &token(TOKEN), &no_one));
        stopped.meanwhile(|| w.app.cancel());
        adds.join().unwrap()
    });
    assert_eq!((failed, w.listed()), (Err(Failure::Cancelled), 0));
}

/// The one the user was shown is the one they trust with their password.
#[test]
fn a_sign_in_is_made_with_the_sign_in_server_that_was_shown_alone() {
    let w = World::new("shown");
    let shown = |issuer: Option<String>| SignIn::Oauth {
        client_id: None,
        issuer,
        register_again: false,
    };
    let issuer = w.app.probe(&w.server.url()).unwrap().issuer;
    let sees = shown(issuer.clone());
    // The server names another one by the time the user goes on.
    w.idp.state.lock().unwrap().path = "/tenant";
    let failed = w.app.add(&w.server.url(), "", &sees, &no_one);
    assert_eq!(kind(&failed.unwrap_err()), "bad_sign_in_server");
    assert_eq!(w.idp.state.lock().unwrap().registered, 0);
    w.idp.state.lock().unwrap().path = "";
    let row = w.app.add(&w.server.url(), "", &sees, &w.browser()).unwrap();
    assert_eq!(row.issuer, issuer);

    // The same for one that is registered, which is looked at by its id.
    let failed = w.app.probe(&w.server.url()).unwrap_err();
    let id = row.id.clone();
    assert_eq!(failed, Failure::Duplicate { id });
    assert_eq!(w.app.probe_again(&row.id).unwrap().issuer, issuer);
    let unknown = w.app.probe_again("r_00000000");
    assert_eq!(unknown, Err(Failure::UnknownRemote));
    w.idp.state.lock().unwrap().path = "/tenant";
    let failed = w.app.sign_in(&row.id, &sees, &no_one);
    assert_eq!(kind(&failed.unwrap_err()), "bad_sign_in_server");
    let probed = w.app.probe_again(&row.id).unwrap();
    assert_eq!(probed.issuer, Some(w.idp.issuer()));
    assert_ne!(probed.issuer, issuer);
    let again = w
        .app
        .sign_in(&row.id, &shown(probed.issuer.clone()), &w.browser());
    assert_eq!(again.unwrap().issuer, probed.issuer);
}

/// The app has a client at the sign-in server of before, and none at another.
#[test]
fn a_client_id_is_asked_for_again_only_where_there_is_none() {
    let w = World::new("needed-again");
    let row = w.signed_in();
    w.idp.state.lock().unwrap().says = json!({"registration_endpoint": null});
    assert!(!w.app.probe_again(&row.id).unwrap().client_id_needed);
    w.idp.state.lock().unwrap().path = "/tenant";
    assert!(w.app.probe_again(&row.id).unwrap().client_id_needed);
}
