//! Who the app is at a sign-in server, and whose tokens it takes.

use std::net::TcpListener;

use super::*;

const AGAIN: SignIn = SignIn::Oauth {
    client_id: None,
    issuer: None,
    register_again: false,
};

const ANEW: SignIn = SignIn::Oauth {
    client_id: None,
    issuer: None,
    register_again: true,
};

/// Signs in again as `how` says, which the sign-in server sends back with `error`.
fn is_refused(w: &World, row: &Row, how: &SignIn, error: &str) {
    let opens = |page: &str| {
        let with = format!("error={error}&was=");
        let back = w.idp.signs_in(page).replace("code=", &with);
        thread::spawn(move || visit(&back));
        Ok(())
    };
    let refused = w.app.sign_in(&row.id, how, &opens);
    let error = error.to_owned();
    assert_eq!(refused, Err(Failure::SignInRefused { error }));
}

fn port_of(w: &World, row: &Row) -> u16 {
    let remote = w.app.list.find(&row.id).unwrap().unwrap();
    remote.oauth.unwrap().port
}

/// Has another program listen at the port the last sign-in came back to. A program that
/// another test starts just then can hold it a moment longer than the app.
fn take(port: u16) -> TcpListener {
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        match TcpListener::bind(("127.0.0.1", port)) {
            Ok(taken) => return taken,
            Err(e) if Instant::now() > until => panic!("{port}: {e}"),
            Err(_) => thread::sleep(Duration::from_millis(5)),
        }
    }
}

/// A sign-in server that lost what was registered there has the app register again, and the
/// server stays the one the AI apps' settings name.
#[test]
fn a_client_the_sign_in_server_forgot_is_registered_again() {
    for word in ["invalid_client", "unauthorized_client"] {
        let w = World::new("forgot");
        let row = w.signed_in();
        // Each time it happens, also when the user entered what the screen showed as the
        // client, which is still the app's own.
        for (nth, enters) in [(1, false), (2, true), (3, false)] {
            if enters {
                let shown = w.app.rows().unwrap()[0].client_id.clone();
                let entered = in_browser(shown.as_deref());
                w.app.sign_in(&row.id, &entered, &w.browser()).unwrap();
            }
            w.end_the_token();
            let answer = json!({"error": word}).to_string();
            w.idp.state.lock().unwrap().fails = Some((401, answer));
            let error = get(&w.app, &row.id).unwrap_err();
            assert_eq!(kind(&error), "auth_expired", "{word}");
            w.idp.state.lock().unwrap().fails = None;
            w.idp.state.lock().unwrap().clients.clear();
            // From then on it is the new one.
            for _ in 0..2 {
                let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
                let new = format!("client-{nth}");
                assert_eq!(again.client_id, Some(new), "{word}");
                assert!(get(&w.app, &row.id).is_ok(), "{word}");
            }
        }
    }
}

/// The page of a sign-in server that knows the client no more goes nowhere, and tells it to the
/// user alone. Without a refresh token the app has no other way to learn of it.
#[test]
fn a_client_whose_page_led_nowhere_is_registered_again_when_the_user_says_so() {
    for ended in ["signed out", "no refresh token", "refused"] {
        let w = World::new("led-nowhere");
        w.idp.state.lock().unwrap().stays = ended != "no refresh token";
        let row = w.signed_in();
        match ended {
            "signed out" => _ = w.app.sign_out(&row.id).unwrap(),
            "refused" => {
                w.idp.state.lock().unwrap().end();
                assert!(get(&w.app, &row.id).is_err());
            }
            _ => {
                w.end_the_token();
                assert!(get(&w.app, &row.id).is_err());
            }
        }
        let may = || w.app.probe_again(&row.id).unwrap().may_register_again;
        assert!(!may(), "{ended}");
        w.idp.state.lock().unwrap().clients.clear();
        // Not by itself: the user can have closed the page, and who runs the server may have
        // let in that client alone.
        for _ in 0..2 {
            let failed = w.app.sign_in(&row.id, &AGAIN, &w.browser());
            assert_eq!(failed, Err(Failure::Cancelled), "{ended}");
            assert_eq!(w.idp.state.lock().unwrap().asked["client_id"], "client-0");
            assert!(may(), "{ended}");
        }
        assert_eq!(w.idp.state.lock().unwrap().registered, 1, "{ended}");
        // It stays so where the page of the new one led nowhere either.
        let closes = |_: &str| {
            w.app.cancel();
            Ok(())
        };
        assert!(w.app.sign_in(&row.id, &ANEW, &closes).is_err());
        assert!(may(), "{ended}");
        let again = w.app.sign_in(&row.id, &ANEW, &w.browser()).unwrap();
        assert_eq!(again.client_id.as_deref(), Some("client-2"), "{ended}");
        assert!(get(&w.app, &row.id).is_ok() && !may(), "{ended}");
        let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
        assert_eq!(again.client_id.as_deref(), Some("client-2"), "{ended}");
    }
}

/// Where it is not known that the client is good, or there is no other to be had.
#[test]
fn registering_again_is_offered_only_where_it_can_help() {
    let closes_that_of = |w: &World, row: &Row, how: &SignIn| {
        let closes = |_: &str| {
            w.app.cancel();
            Ok(())
        };
        assert!(w.app.sign_in(&row.id, how, &closes).is_err());
        w.app.probe_again(&row.id).unwrap().may_register_again
    };
    let closes = |w: &World, row: &Row| closes_that_of(w, row, &AGAIN);
    let may = |w: &World, row: &Row| w.app.probe_again(&row.id).unwrap().may_register_again;
    // The page was that of another client, and says nothing of the app's own.
    let w = World::new("came-back");
    let row = w.signed_in();
    assert!(!closes_that_of(&w, &row, &in_browser(Some("another"))));
    // The user came back once more, though without a sign-in: the server knows the client.
    assert!(closes(&w, &row));
    is_refused(&w, &row, &AGAIN, "access_denied");
    assert!(!may(&w, &row));
    // It was renewed since.
    assert!(closes(&w, &row));
    w.end_the_token();
    assert!(get(&w.app, &row.id).is_ok());
    assert!(!may(&w, &row));
    // So was one that the server had said it does not let sign in.
    is_refused(&w, &row, &AGAIN, "unauthorized_client");
    w.end_the_token();
    assert!(get(&w.app, &row.id).is_ok());
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(again.client_id.as_deref(), Some("client-0"));
    // The server registers no app any more, or another one signs users in now.
    assert!(closes(&w, &row));
    w.idp.state.lock().unwrap().says = json!({"registration_endpoint": null});
    assert!(!may(&w, &row));
    let failed = w.app.sign_in(&row.id, &ANEW, &no_one);
    assert_eq!(failed, Err(Failure::ClientIdNeeded));
    w.idp.state.lock().unwrap().says = json!({});
    assert!(may(&w, &row));
    w.idp.state.lock().unwrap().path = "/tenant";
    assert!(!may(&w, &row));
    w.idp.state.lock().unwrap().path = "";
    assert!(may(&w, &row));
    // The app knows by now that the client is gone, and registers without being told to.
    w.end_the_token();
    let answer = json!({"error": "invalid_client"}).to_string();
    w.idp.state.lock().unwrap().fails = Some((401, answer));
    assert!(get(&w.app, &row.id).is_err());
    assert!(!may(&w, &row));
    // The client is one the user entered, which no other takes the place of.
    let w = World::new("entered-only");
    w.idp.knows("entered");
    let entered = in_browser(Some("entered"));
    let added = w.app.add(&w.server.url(), "", &entered, &w.browser());
    let row = added.unwrap();
    assert!(!closes(&w, &row));
    let again = w.app.sign_in(&row.id, &ANEW, &w.browser()).unwrap();
    assert_eq!(again.client_id.as_deref(), Some("entered"));
    assert_eq!(w.idp.state.lock().unwrap().registered, 0);
    // Nothing is noted of a server that is removed meanwhile.
    let removes = |_: &str| {
        w.app.remove(&row.id, true).unwrap();
        Ok(())
    };
    assert!(w.app.sign_in(&row.id, &AGAIN, &removes).is_err());
    assert_eq!(fs::read_dir(w.home.0.join(".cpersona")).unwrap().count(), 1);
}

/// Who runs the server can have let in the one of before alone, and that one is good then.
#[test]
fn the_client_of_before_stays_where_the_one_that_was_registered_anew_is_refused() {
    for error in ["unauthorized_client", "invalid_client"] {
        for for_the_port in [false, true] {
            let w = World::new("new-one-refused");
            let row = w.signed_in();
            let taken = for_the_port.then(|| take(port_of(&w, &row)));
            let how = if for_the_port { &AGAIN } else { &ANEW };
            is_refused(&w, &row, how, error);
            drop(taken);
            assert_eq!(w.idp.state.lock().unwrap().asked["client_id"], "client-1");
            let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
            assert_eq!(again.client_id, row.client_id, "{error}");
            assert_eq!(w.idp.state.lock().unwrap().registered, 2, "{error}");
            // It is replaced where it is the one that is refused, also when the user entered
            // it as the screen shows it.
            is_refused(&w, &row, &in_browser(Some("client-0")), error);
            let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
            assert_eq!(again.client_id.as_deref(), Some("client-2"), "{error}");
        }
    }
}

/// It took the place of another sign-in to that server, which noted that nobody came back when
/// this one had begun.
#[test]
fn a_page_the_user_came_back_from_counts_after_one_that_ended_meanwhile() {
    let w = World::new("two-at-once");
    let row = w.signed_in();
    let refuses = |page: &str| {
        let turn = w.app.credentials.turn(&row.id, soon()).unwrap();
        let mut note = turn.note();
        note.not_back = true;
        turn.leave(&note);
        drop(turn);
        let back = w.idp.signs_in(page);
        let back = back.replace("code=", "error=access_denied&was=");
        thread::spawn(move || visit(&back));
        Ok(())
    };
    assert!(w.app.sign_in(&row.id, &AGAIN, &refuses).is_err());
    assert!(!w.app.probe_again(&row.id).unwrap().may_register_again);
}

/// One it learns of only when the code is exchanged.
#[test]
fn a_client_that_is_forgotten_while_the_user_signs_in_is_registered_the_next_time() {
    let w = World::new("forgot-late");
    let row = w.signed_in();
    let forgets = |page: &str| {
        let back = w.idp.signs_in(page);
        w.idp.state.lock().unwrap().clients.clear();
        thread::spawn(move || visit(&back));
        Ok(())
    };
    let failed = w.app.sign_in(&row.id, &AGAIN, &forgets);
    let error = "invalid_client".to_owned();
    assert_eq!(failed, Err(Failure::SignInRefused { error }));
    // The sign-in of before is still there.
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(again.client_id.as_deref(), Some("client-1"));
}

/// Many sign-in servers send a client back only to the very address it was registered with.
#[test]
fn a_client_is_registered_again_when_its_port_is_taken() {
    let w = World::new("port-taken");
    let row = w.signed_in();
    let taken = take(port_of(&w, &row));
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    drop(taken);
    assert_eq!(again.client_id.as_deref(), Some("client-1"));
    // Where it registers no more, the one there is may still do.
    let port = port_of(&w, &row);
    w.idp.knows("client-1");
    w.idp.state.lock().unwrap().says = json!({"registration_endpoint": null});
    let taken = take(port);
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    drop(taken);
    assert_eq!(again.client_id.as_deref(), Some("client-1"));
}

/// Which can be the only one that who runs the server let in.
#[test]
fn a_client_is_not_forgotten_for_another_one_the_user_entered() {
    let w = World::new("mistyped");
    let row = w.signed_in();
    let refuses = |page: &str| {
        w.idp.knows("mistyped");
        let back = w.idp.signs_in(page);
        w.idp.state.lock().unwrap().clients.remove("mistyped");
        thread::spawn(move || visit(&back));
        Ok(())
    };
    let failed = w
        .app
        .sign_in(&row.id, &in_browser(Some("mistyped")), &refuses);
    let error = "invalid_client".to_owned();
    assert_eq!(failed, Err(Failure::SignInRefused { error }));
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(again.client_id, row.client_id);
}

/// Who runs the server let that one in, and no other.
#[test]
fn a_client_id_the_user_entered_is_not_replaced() {
    let w = World::new("entered-stays");
    w.idp.knows("entered");
    let entered = in_browser(Some("entered"));
    let added = w.app.add(&w.server.url(), "", &entered, &w.browser());
    let row = added.unwrap();
    w.end_the_token();
    w.idp.state.lock().unwrap().clients.clear();
    assert!(get(&w.app, &row.id).is_err());
    let failed = w.app.sign_in(&row.id, &AGAIN, &w.browser());
    assert_eq!(failed, Err(Failure::Cancelled), "the server shows an error");
    assert_eq!(w.idp.state.lock().unwrap().registered, 0);
    // It is let in again, and another port is no reason either.
    w.idp.knows("entered");
    let taken = take(port_of(&w, &row));
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    drop(taken);
    assert_eq!(again.client_id.as_deref(), Some("entered"));
    assert_eq!(w.idp.state.lock().unwrap().registered, 0);
}

#[test]
fn a_client_is_not_taken_to_another_sign_in_server() {
    let w = World::new("other-issuer");
    let row = w.signed_in();
    // The server takes its tokens from another one now.
    w.idp.state.lock().unwrap().path = "/tenant";
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(again.issuer, Some(w.idp.issuer()));
    assert_ne!(again.issuer, row.issuer);
    assert_eq!(again.client_id.as_deref(), Some("client-1"));
}

/// A sign-in server that says it names itself in its answers has to: one that does not come
/// from it is another one's.
#[test]
fn an_answer_of_a_sign_in_server_that_names_itself_has_to_name_it() {
    let w = World::new("names-itself");
    w.idp.state.lock().unwrap().names_itself = true;
    let row = w.signed_in();
    assert_eq!(row.signed_in, SignedIn::Yes);
    for iss in [None, Some("https://evil.example")] {
        let w = World::new("names-another");
        w.idp.state.lock().unwrap().names_itself = true;
        let strange = |page: &str| {
            let mut back = url::Url::parse(&w.idp.signs_in(page)).unwrap();
            let pairs = back.query_pairs().into_owned().collect::<Vec<_>>();
            let pairs = pairs.into_iter().filter(|(name, _)| name != "iss");
            let own = iss.map(|iss| ("iss".to_owned(), iss.to_owned()));
            let pairs: Vec<_> = pairs.chain(own).collect();
            back.query_pairs_mut().clear().extend_pairs(pairs);
            let page = visit(back.as_str());
            assert!(page.starts_with("HTTP/1.1 400 "), "{iss:?}: {page}");
            w.app.cancel();
        };
        // The browser waits for its page, and the sign-in for the browser.
        let failed = thread::scope(|scope| {
            let (tell, told) = std::sync::mpsc::channel();
            let opens = |page: &str| {
                tell.send(page.to_owned()).unwrap();
                Ok(())
            };
            scope.spawn(move || strange(&told.recv().unwrap()));
            w.app.add(&w.server.url(), "", &AGAIN, &opens)
        });
        assert_eq!(failed, Err(Failure::Cancelled), "{iss:?}");
        assert_eq!(w.server.tokens(), [""; 0]);
    }
}

/// A sign-in server that knows nothing of `resource` gives a token for whatever the scopes
/// the server named are for, which that server is not to have.
#[test]
fn a_token_that_is_for_another_server_is_not_sent() {
    let elsewhere = json!("https://mail.example");
    for audience in [elsewhere.clone(), json!([elsewhere]), json!([]), Json::Null] {
        let w = World::new("audience");
        w.idp.state.lock().unwrap().audience = Some(audience.clone());
        let failed = w.app.add(&w.server.url(), "", &AGAIN, &w.browser());
        assert_eq!(kind(&failed.unwrap_err()), "bad_sign_in_server");
        assert_eq!(w.server.tokens(), [""; 0], "{audience}");
        assert_eq!(w.idp.state.lock().unwrap().revoked, ["refresh-secret-1"]);
        assert_eq!((w.listed(), w.vault.all().len()), (0, 0));
    }
    for several in [false, true] {
        let w = World::new("audience-own");
        let own = json!(format!("{}/mcp", w.server.url()));
        let audience = match several {
            true => json!(["https://mail.example", own]),
            false => own,
        };
        w.idp.state.lock().unwrap().audience = Some(audience);
        assert_eq!(w.signed_in().signed_in, SignedIn::Yes);
    }
}

/// What a later version of the app noted of a client is as good after another sign-in as it,
/// and tells nothing of another client.
#[test]
fn what_is_noted_of_a_client_stays_with_it() {
    let w = World::new("noted-client");
    let row = w.signed_in();
    w.write_list(|list| {
        list["remotes"][0]["oauth"]["asked_for"] = json!(["memory"]);
        list["remotes"][0]["color"] = "blue".into();
    });
    let held = || {
        let text = fs::read_to_string(w.home.list()).unwrap();
        let list: Json = serde_json::from_str(&text).unwrap();
        let server = list["remotes"][0].clone();
        assert_eq!(server["color"], "blue");
        server["oauth"]["asked_for"].clone()
    };
    w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(held(), json!(["memory"]));
    // With a token the client of before is kept, and this with it.
    w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    assert_eq!(held(), json!(["memory"]));
    w.app.sign_in(&row.id, &ANEW, &w.browser()).unwrap();
    assert_eq!(held(), Json::Null);
}
