//! Renewing a sign-in, by the app and by the helpers the AI apps' relays run.

use super::*;

/// The token the first renewal gives.
const SECOND: &str = "access-secret-2";

#[test]
fn requests_at_one_time_renew_a_sign_in_once() {
    let w = World::new("once");
    let row = w.signed_in();
    w.end_the_token();
    // Long enough for all of them to have found that it ended.
    w.idp.state.lock().unwrap().takes = Duration::from_millis(300);
    let helpers = [w.helper(), w.helper()];
    thread::scope(|scope| {
        let mut asked = vec![];
        for remotes in [&w.app, &w.app, &w.app, &helpers[0], &helpers[1]] {
            let id = &row.id;
            asked.push(scope.spawn(move || get(remotes, id)));
        }
        for asked in asked {
            let answer = asked.join().unwrap();
            assert_eq!(answer.unwrap()["counts"]["memories"], 3);
        }
    });
    assert_eq!(w.idp.renewals(), 1);
    assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    let tokens = w.server.tokens();
    assert_eq!(tokens[tokens.len() - 5..], [SECOND; 5]);
    let kept = &w.kept()[0];
    assert_eq!(kept["access_token"], SECOND);
    assert_eq!(kept["refresh_token"], "refresh-secret-2");
    assert!(kept["expires_at"].as_u64() > Some(now() + 3000));
}

#[test]
fn a_token_is_renewed_before_it_ends_and_not_while_it_is_good() {
    let w = World::new("before-end");
    let row = w.signed_in();
    let name = w.vault.all()[0].0.clone();
    for (left, renewals) in [(600, 0), (60, 0), (10, 1)] {
        let mut said = w.kept()[0].clone();
        said["expires_at"] = (now() + left).into();
        w.vault.put(&name, &said.to_string());
        get(&w.app, &row.id).unwrap();
        assert_eq!(w.idp.renewals(), renewals, "{left} s before it ends");
    }
}

#[test]
fn a_token_the_server_refuses_is_renewed_once_and_the_request_made_again() {
    let w = World::new("refused");
    let row = w.signed_in();
    // It ended there though its time is not over, as when who runs the server ended it.
    w.idp.state.lock().unwrap().good.clear();
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.idp.renewals(), 1);
    // The new one is refused too: it is not tried for ever.
    w.server
        .change(|does| does.instead = Some((401, "text/html", "")));
    let before = w.server.site.seen().len();
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!(w.server.site.seen().len(), before + 2);
    assert_eq!(w.idp.renewals(), 2);
}

#[test]
fn a_token_the_user_entered_is_not_sent_twice() {
    let w = World::new("entered");
    let row = w.with_token();
    w.server
        .change(|does| does.instead = Some((401, "text/html", "")));
    let before = w.server.site.seen().len();
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!(w.server.site.seen().len(), before + 1);
}

#[test]
fn a_sign_in_that_ended_is_told_from_a_server_that_does_not_answer() {
    let w = World::new("told-apart");
    let row = w.signed_in();
    w.end_the_token();
    let before = w.vault.all();
    let page = "<html>proxy</html>".to_owned();
    let error = |word: &str| format!(r#"{{"error": "{word}"}}"#);
    // None of these says that the sign-in is over.
    for fails in [
        (503, error("temporarily_unavailable")),
        (400, page.clone()),
        (400, error("invalid_request")),
        (403, page),
        (403, error("access_denied")),
        (429, error("slow_down")),
        (302, String::new()),
    ] {
        w.idp.state.lock().unwrap().fails = Some(fails.clone());
        let failed = get(&w.app, &row.id).unwrap_err();
        assert_eq!(kind(&failed), "unreachable", "{fails:?}");
        assert_eq!(w.vault.all(), before, "{fails:?}");
        assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
    }
    // It answers again.
    w.idp.state.lock().unwrap().fails = None;
    assert!(get(&w.app, &row.id).is_ok());
    for (status, word) in [
        (400, "invalid_grant"),
        (400, "invalid_client"),
        (400, "unauthorized_client"),
        (401, "invalid_client"),
        // Not by the rules, and what some answer all the same.
        (403, "invalid_grant"),
    ] {
        let w = World::new("ended");
        let row = w.signed_in();
        w.end_the_token();
        w.idp.state.lock().unwrap().fails = Some((status, error(word)));
        let failed = get(&w.app, &row.id).unwrap_err();
        assert_eq!(kind(&failed), "auth_expired", "{status} {word}");
        assert_eq!(w.vault.all(), [], "{status} {word}: it is not used again");
        assert!(get(&w.app, &row.id).is_err());
        assert_eq!(w.idp.renewals(), 1, "{status} {word}");
    }
}

#[test]
fn a_new_token_is_kept_before_it_is_used() {
    let w = World::new("kept-first");
    let row = w.signed_in();
    w.end_the_token();
    // The store fails once, and takes it the second time.
    w.vault.refuse_writes(1);
    let helper = w.helper();
    assert!(get(&helper, &row.id).is_ok());
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-2");
    // It takes nothing: the token would be the only one that works, and be gone with this
    // process.
    w.end_the_token();
    w.vault.refuse_writes(9);
    let before = w.server.site.seen().len();
    let error = get(&helper, &row.id).unwrap_err();
    assert_eq!(kind(&error), "keychain_unavailable");
    assert_eq!(w.server.site.seen().len(), before);
}

#[test]
fn a_refresh_token_stays_where_no_new_one_comes() {
    let w = World::new("stays");
    w.idp.state.lock().unwrap().rotates = false;
    let row = w.signed_in();
    for nth in 2..4 {
        w.end_the_token();
        assert!(get(&w.app, &row.id).is_ok());
        let kept = &w.kept()[0];
        assert_eq!(kept["access_token"], format!("access-secret-{nth}"));
        assert_eq!(kept["refresh_token"], "refresh-secret-1");
        assert_eq!(kept["number"], 1);
    }
}

#[test]
fn a_token_that_does_not_say_when_it_ends_is_used_until_it_is_refused() {
    let w = World::new("unsaid");
    w.idp.state.lock().unwrap().lasts = None;
    let row = w.signed_in();
    assert!(w.kept()[0]["expires_at"].is_null());
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.idp.renewals(), 0);
    w.idp.state.lock().unwrap().good.clear();
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.idp.renewals(), 1);
}

#[test]
fn a_renewal_goes_nowhere_but_where_the_sign_in_was_made() {
    let w = World::new("endpoint");
    let row = w.signed_in();
    w.end_the_token();
    // The list has no such address, and one written there is not looked at.
    let evil = w.by.site(|_| Reply::json(200, json!({})));
    w.write_list(|list| {
        let remote = &mut list["remotes"][0];
        remote["oauth"]["issuer"] = evil.url().into();
        remote["oauth"]["token_endpoint"] = evil.url().into();
    });
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!((evil.touched(), w.idp.renewals()), (0, 1));
}

#[test]
fn who_waits_too_long_for_another_renewal_says_so() {
    let w = World::new("waits");
    let row = w.signed_in();
    w.end_the_token();
    let long = Instant::now() + Duration::from_secs(9);
    let _turn = w.app.credentials.turn(&row.id, long).unwrap();
    let helper = w.helper();
    let address = Address::parse(&row.base_url).unwrap();
    let soon = Instant::now() + Duration::from_millis(200);
    let (net, credentials) = (&helper.net, &helper.credentials);
    let waited = credentials.token(net, &row.id, &address, Want::Good, soon);
    assert!(matches!(waited.err(), Some(Without::Offline(_))));
    let late = soon.elapsed();
    assert!(late < Duration::from_secs(3), "{late:?} after its time");
    assert_eq!(w.idp.renewals(), 0);
    // A sign-in to another server is not in the way.
    assert!(helper.credentials.turn("r_00000000", soon).is_ok());
}

#[test]
fn an_answer_that_gives_a_token_is_told() {
    let client = Client {
        token_endpoint: String::new(),
        revocation_endpoint: None,
        client_id: String::new(),
        resource: String::new(),
    };
    let read = |answer: Json| Tokens::in_answer(&answer, client.clone(), None);
    let good = json!({"access_token": "a", "token_type": "bearer", "expires_in": "60"});
    let tokens = read(good.clone()).unwrap();
    assert!(tokens.expires_at >= Some(now() + 59));
    assert!(tokens.refresh.is_none());
    for (name, value) in [
        ("access_token", json!(null)),
        ("access_token", json!("")),
        // One that would end the header, or make another.
        ("access_token", json!("a\r\nx: y")),
        ("token_type", json!("mac")),
        ("token_type", json!(null)),
    ] {
        let mut answer = good.clone();
        answer[name] = value;
        assert!(read(answer.clone()).is_none(), "{answer}");
    }
}

/// The app cannot tell a server that ended the token from one that cannot check it for now.
#[test]
fn a_sign_in_without_a_refresh_token_outlives_a_refusal() {
    let w = World::new("no-refresh");
    w.idp.state.lock().unwrap().stays = false;
    let row = w.signed_in();
    let refuses = |now: bool| {
        let answer = now.then_some((401, "text/html", ""));
        w.server.change(|does| does.instead = answer);
    };
    refuses(true);
    for remotes in [&w.app, &w.helper()] {
        let error = get(remotes, &row.id).unwrap_err();
        assert_eq!(kind(&error), "auth_expired");
        assert_eq!(w.vault.all().len(), 1);
    }
    refuses(false);
    assert!(get(&w.app, &row.id).is_ok());
    // It is used to its end, as there is no other to come, and goes with it.
    let left = |seconds: u64| {
        let (name, text) = w.vault.all().remove(0);
        let mut said: Json = serde_json::from_str(&text).unwrap();
        said["expires_at"] = (now() + seconds).into();
        w.vault.put(&name, &said.to_string());
    };
    left(20);
    assert!(get(&w.app, &row.id).is_ok());
    left(0);
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!(w.vault.all(), []);
    assert_eq!(w.idp.renewals(), 0);
}

/// The answer to a renewal was lost: whether the server took the refresh token is not known,
/// and using it again at once can end the sign-in.
#[test]
fn a_renewal_that_got_no_answer_is_not_made_again_at_once() {
    let w = World::new("no-answer");
    let row = w.signed_in();
    w.end_the_token();
    w.idp.state.lock().unwrap().breaks_off = true;
    for remotes in [&w.app, &w.helper(), &w.app] {
        let error = get(remotes, &row.id).unwrap_err();
        assert_eq!(kind(&error), "unreachable");
    }
    assert_eq!(w.idp.renewals(), 1);
    assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    assert_eq!(w.vault.all().len(), 1);
}

/// The sign-in server can have taken the refresh token before it failed, or before what stands
/// before it gave up, and where it says that it worked it did.
#[test]
fn a_renewal_is_not_made_again_at_once_where_the_answer_does_not_tell_what_came_of_it() {
    // It says nothing of the sign-in, whatever the words are.
    let error = r#"{"error": "invalid_grant"}"#;
    let page = "<html>proxy</html>";
    let of_another_type = r#"{"access_token": "x", "token_type": "mac"}"#;
    for (status, body, again) in [
        (500, page, false),
        (500, error, false),
        (502, error, false),
        (504, error, false),
        (599, page, false),
        (200, page, false),
        (200, "{}", false),
        (200, of_another_type, false),
        // Nothing was done.
        (503, error, true),
        (429, error, true),
    ] {
        let w = World::new("what-came");
        let row = w.signed_in();
        w.end_the_token();
        let before = w.vault.all();
        w.idp.state.lock().unwrap().fails = Some((status, body.to_owned()));
        let failed = get(&w.app, &row.id).unwrap_err();
        assert_eq!(kind(&failed), "unreachable", "{status} {body}");
        assert_eq!(w.vault.all(), before, "{status} {body}");
        assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
        w.idp.state.lock().unwrap().fails = None;
        for remotes in [&w.app, &w.helper()] {
            assert_eq!(get(remotes, &row.id).is_ok(), again, "{status} {body}");
        }
        let renewals = 1 + usize::from(again);
        assert_eq!(w.idp.renewals(), renewals, "{status} {body}");
    }
}

#[test]
fn a_clock_that_was_set_back_does_not_make_a_token_new() {
    let w = World::new("clock");
    let row = w.signed_in();
    let (name, text) = w.vault.all().remove(0);
    let mut kept: Json = serde_json::from_str(&text).unwrap();
    kept["renewed_at"] = (now() + 3600).into();
    w.vault.put(&name, &kept.to_string());
    let address = Address::parse(&row.base_url).unwrap();
    let until = Instant::now() + Duration::from_secs(20);
    let helper = w.helper();
    let credentials = &helper.credentials;
    let another = credentials.token(&helper.net, &row.id, &address, Want::Another, until);
    assert_eq!(another.unwrap().expose(), SECOND);
}

/// What was never sent can be sent at once, as when the computer wakes before its network.
#[test]
fn a_renewal_that_did_not_reach_the_server_is_made_again() {
    // Nothing listens at the first any more, and the second is no name there can be.
    let gone = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = gone.local_addr().unwrap().port();
    drop(gone);
    for host in [format!("127.0.0.1:{port}"), "a".repeat(64) + ".invalid"] {
        let w = World::new("not-reached");
        let row = w.signed_in();
        w.end_the_token();
        let (name, text) = w.vault.all().remove(0);
        let mut said: Json = serde_json::from_str(&text).unwrap();
        said["token_endpoint"] = format!("https://{host}/token").into();
        w.vault.put(&name, &said.to_string());
        let error = get(&w.app, &row.id).unwrap_err();
        assert_eq!(kind(&error), "unreachable");
        w.vault.put(&name, &text);
        assert!(get(&w.app, &row.id).is_ok(), "{host}");
    }
}

/// The process can be ended while it waits, and the next one is to know.
#[cfg(unix)]
#[test]
fn a_renewal_is_noted_before_it_is_sent_and_kept_before_the_app_ends() {
    // Also where the store of secrets does not take what comes at first.
    for refused in [0, 1] {
        let w = World::new("noted");
        let row = w.signed_in();
        w.end_the_token();
        w.vault.refuse_writes(refused);
        let lock = w.home.0.join(format!(".cpersona/remote-{}.lock", row.id));
        let note = || serde_json::from_str::<Json>(&fs::read_to_string(&lock).unwrap()).unwrap();
        let stopped = w.idp.site.stops_at("/token");
        thread::scope(|scope| {
            let gets = scope.spawn(|| get(&w.app, &row.id));
            let ends = stopped.meanwhile(|| {
                assert!(now().abs_diff(note()["asked"].as_u64().unwrap()) < 5);
                let ends = scope.spawn(|| {
                    w.app.end();
                    w.kept()[0]["refresh_token"].clone()
                });
                thread::sleep(Duration::from_millis(100));
                assert!(!ends.is_finished());
                ends
            });
            assert_eq!(ends.join().unwrap(), "refresh-secret-2");
            assert!(gets.join().unwrap().is_ok());
        });
        assert!(note()["asked"].is_null());
        holds_no_secret(&fs::read_to_string(&lock).unwrap());
        // None is begun once the app ends, and nothing is waited for then.
        w.end_the_token();
        assert_eq!(kind(&get(&w.app, &row.id).unwrap_err()), "unreachable");
        assert_eq!(w.idp.renewals(), 1);
        let before = Instant::now();
        w.app.end();
        assert!(before.elapsed() < Duration::from_secs(1));
    }
}
