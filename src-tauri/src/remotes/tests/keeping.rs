//! What stays of a sign-in, in the store of secrets and at the sign-in server, whatever
//! comes between.

use super::*;

const AGAIN: SignIn = SignIn::Oauth {
    client_id: None,
    issuer: None,
};

/// Until when a turn is waited for that nobody has. A program that another test starts just
/// then can hold it a moment longer than who had it.
fn soon() -> Instant {
    Instant::now() + Duration::from_secs(5)
}

fn revoked(w: &World) -> Vec<String> {
    w.idp.state.lock().unwrap().revoked.clone()
}

#[test]
fn a_server_removed_while_the_user_signs_in_leaves_nothing_behind() {
    let w = World::new("removed-meanwhile");
    let row = w.signed_in();
    let removes = |page: &str| {
        w.app.remove(&row.id, true).unwrap();
        w.browser()(page)
    };
    let failed = w.app.sign_in(&row.id, &AGAIN, &removes);
    assert_eq!(failed, Err(Failure::Cancelled));
    assert_eq!((w.listed(), w.vault.all().len()), (0, 0));
    // Also when the user was done in the browser by then.
    let w = World::new("removed-late");
    let row = w.signed_in();
    let turn = std::sync::Mutex::new(None);
    let before = w.server.tokens().len();
    // A renewal holds the turn from when the browser opens.
    let opens = |page: &str| {
        let taken = w.app.credentials.turn(&row.id, soon());
        *turn.lock().unwrap() = Some(taken.unwrap());
        w.browser()(page)
    };
    let (signed, listed) = thread::scope(|scope| {
        let signs = scope.spawn(|| w.app.sign_in(&row.id, &AGAIN, &opens));
        // The server is looked at by two requests, and then the turn is waited for.
        while w.server.tokens().len() < before + 2 {
            thread::sleep(Duration::from_millis(5));
        }
        w.app.list.change(|all| all.clear()).unwrap();
        *turn.lock().unwrap() = None;
        (signs.join().unwrap(), w.listed())
    });
    assert_eq!((signed, listed), (Err(Failure::UnknownRemote), 0));
    let kept: Vec<_> = w
        .kept()
        .iter()
        .map(|k| k["refresh_token"].clone())
        .collect();
    assert_eq!(
        kept,
        ["refresh-secret-1"],
        "that one is not of this sign-in"
    );
    assert_eq!(revoked(&w), ["refresh-secret-2"]);
}

#[test]
fn signing_out_ends_a_sign_in_that_is_waited_for() {
    let w = World::new("out-meanwhile");
    let row = w.signed_in();
    let signs_out = |page: &str| {
        w.app.sign_out(&row.id).unwrap();
        w.browser()(page)
    };
    let failed = w.app.sign_in(&row.id, &AGAIN, &signs_out);
    assert_eq!(failed, Err(Failure::Cancelled));
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::SignedOut);
    assert_eq!(w.vault.all(), []);
}

/// The store of secrets works again, takes the sign-in, and is locked once more.
#[test]
fn a_sign_in_the_store_has_is_not_said_to_be_gone_while_it_is_locked() {
    for out in [false, true] {
        let w = World::new("locked-again");
        w.vault.close(true);
        let row = w.signed_in();
        assert_eq!(row.kept, Some(Kept::Session));
        w.vault.close(false);
        w.idp.state.lock().unwrap().good.clear();
        assert!(get(&w.app, &row.id).is_ok(), "it is renewed");
        assert_eq!(w.vault.all().len(), 1);
        let noted = w.app.list.find(&row.id).unwrap().unwrap();
        assert!(!noted.session_only);
        assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Keychain));
        w.vault.close(true);
        let failed = match out {
            true => w.app.sign_out(&row.id).map(|_| ()),
            false => w.app.remove(&row.id, true).map(|_| ()),
        };
        assert_eq!(kind(&failed.unwrap_err()), "keychain_unavailable", "{out}");
        assert_eq!(w.listed(), 1);
        w.vault.close(false);
        w.app.remove(&row.id, true).unwrap();
        assert_eq!((w.listed(), w.vault.all().len()), (0, 0));
        assert_eq!(revoked(&w), ["refresh-secret-2"]);
    }
}

/// The app has a newer refresh token than the store, which took the last one no more.
#[test]
fn a_helper_does_not_use_a_refresh_token_the_app_has_used() {
    let w = World::new("stale");
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.idp.renewals(), 1);
    // The helper finds the token of before, which the server does not take any more.
    w.end_what_is_kept();
    let _ = get(&w.helper(), &row.id);
    assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    assert!(get(&w.app, &row.id).is_ok());
}

#[test]
fn the_sign_in_of_before_is_given_back_when_the_user_signs_in_again() {
    let w = World::new("given-back");
    let row = w.signed_in();
    w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-1"]);
    w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-1", "refresh-secret-2"]);
    // Not one that is kept still, as the new one did not come about.
    let row = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    let failed = w
        .app
        .sign_in(&row.id, &AGAIN, &|_: &str| Err("none".into()));
    assert!(failed.is_err());
    assert_eq!(revoked(&w).len(), 2);
    assert!(get(&w.app, &row.id).is_ok());
}

#[test]
fn a_server_is_registered_once_however_often_it_is_added_at_one_time() {
    let w = World::new("at-once");
    let all: Vec<_> = thread::scope(|scope| {
        let add = || w.app.add(&w.server.url(), "", &token(TOKEN), &no_one);
        let adding: Vec<_> = (0..4).map(|_| scope.spawn(add)).collect();
        adding.into_iter().map(|one| one.join().unwrap()).collect()
    });
    let rows = w.app.rows().unwrap();
    assert_eq!((rows.len(), w.vault.all().len()), (1, 1));
    let id = rows[0].id.clone();
    let added = all.iter().filter(|one| one.is_ok()).count();
    assert_eq!(added, 1);
    let others = all.into_iter().filter_map(Result::err);
    for why in others {
        assert_eq!(why, Failure::Duplicate { id: id.clone() });
    }
    // One that was registered while the user signed in, whose own sign-in is given back.
    let w = World::new("in-between");
    let between = |page: &str| {
        w.with_token();
        w.browser()(page)
    };
    let failed = w.app.add(&w.server.url(), "", &AGAIN, &between);
    let id = w.app.rows().unwrap()[0].id.clone();
    assert_eq!(failed, Err(Failure::Duplicate { id }));
    assert_eq!((w.listed(), w.vault.all().len()), (1, 1));
    assert_eq!(revoked(&w), ["refresh-secret-1"]);
}

/// On a computer without a store of secrets the app holds each sign-in, and none was ever
/// anywhere else.
#[test]
fn a_server_goes_also_where_there_is_no_store_of_secrets() {
    let w = World::new("no-store");
    w.vault.close(true);
    let row = w.signed_in();
    w.app.sign_out(&row.id).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-1"]);
    w.app.remove(&row.id, true).unwrap();
    // And one that is signed in, of which nothing older is said to be anywhere.
    let row = w.signed_in();
    w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    let turn = w.app.credentials.turn(&row.id, soon()).unwrap();
    assert_eq!(turn.note(), Default::default());
    drop(turn);
    w.app.remove(&row.id, true).unwrap();
    assert_eq!(w.listed(), 0);
    assert_eq!(revoked(&w), ["refresh-secret-1", "refresh-secret-2"]);
    // Nor has a store that is locked anything of one the user signed out of before.
    w.vault.close(false);
    let row = w.signed_in();
    w.app.sign_out(&row.id).unwrap();
    w.vault.close(true);
    w.app.remove(&row.id, true).unwrap();
    assert_eq!(w.listed(), 0);
    // What was held for one that is in no list goes too, as when it could not be added.
    let credential = Credential {
        bound: w.server.url(),
        kind: Kind::Token(Secret::new(TOKEN)),
    };
    let credentials = &w.app.credentials;
    let turn = credentials.turn("r_00000001", soon()).unwrap();
    let kept = credentials.write("r_00000001", &credential, &turn);
    assert_eq!(kept, Ok(Kept::Session));
    credentials.delete("r_00000001", &turn).unwrap();
    assert!(credentials.read("r_00000001").is_err(), "nothing is held");
}

#[test]
fn what_the_store_has_is_noted_when_the_list_could_not_be_written() {
    let w = World::new("mark");
    let row = w.signed_in();
    w.write_list(|list| list["remotes"][0]["session_only"] = true.into());
    assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Keychain));
    w.vault.close(true);
    let failed = w.app.remove(&row.id, true).unwrap_err();
    assert_eq!(kind(&failed), "keychain_unavailable");
    assert_eq!(w.listed(), 1);
}

#[test]
fn the_store_is_given_what_it_did_not_take_when_that_is_read() {
    let mut w = World::new("again");
    w.vault.close(true);
    let row = w.signed_in();
    let kept = |w: &World| w.app.rows().unwrap()[0].kept;
    assert_eq!(kept(&w), Some(Kept::Session));
    w.vault.close(false);
    // It can ask the user each time, so not with each read.
    assert_eq!(kept(&w), Some(Kept::Session));
    assert_eq!(w.vault.all(), []);
    w.app.credentials.keeper.again = Duration::ZERO;
    assert_eq!(kept(&w), Some(Kept::Keychain));
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-1");
    assert!(get(&w.helper(), &row.id).is_ok());
    // Not while another process has the turn: that one writes too. It is tried as it is kept
    // and then for the row.
    w.vault.refuse_writes(2);
    w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    let turn = w.helper().credentials.turn(&row.id, soon());
    assert_eq!(kept(&w), Some(Kept::Session));
    drop(turn);
    let until = soon();
    while kept(&w) != Some(Kept::Keychain) {
        assert!(Instant::now() < until, "it was not tried again");
    }
}

/// The store takes nothing new and gives nothing away: what it has is used up.
#[test]
fn a_used_refresh_token_the_store_still_has_is_not_used() {
    let w = World::new("used-up");
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    w.vault.refuse_deletes(1);
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Session));
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-1");
    let error = get(&w.helper(), &row.id).unwrap_err();
    assert_eq!(kind(&error), "keychain_unavailable");
    assert!(get(&w.app, &row.id).is_ok());
    // It is not said to have none, so the server stays while it cannot be asked.
    w.vault.close(true);
    assert!(w.app.remove(&row.id, true).is_err());
    w.vault.close(false);
    // The app starts again, and what it held is gone.
    let keeper = Keeper::over(Box::new(w.vault.clone()), true);
    let app = Remotes::with(w.home.places(), PathBuf::new(), keeper, w.by.net());
    assert_eq!(kind(&get(&app, &row.id).unwrap_err()), "auth_expired");
    assert_eq!(app.rows().unwrap()[0].signed_in, SignedIn::Expired);
    assert_eq!(w.vault.all(), []);
    assert_eq!(
        (w.idp.renewals(), w.idp.state.lock().unwrap().reused),
        (1, 0)
    );
}

/// Those the user is told of before a server is removed are those the screens show.
#[test]
fn a_server_is_shown_with_every_ai_app_that_uses_it() {
    let w = World::new("apps");
    let row = w.with_token();
    assert_eq!(row.apps, [""; 0]);
    let relay = json!({"command": "cpersona", "args": ["proxy", "--remote", row.id]});
    let write = |file: &str, text: Json| {
        let file = w.home.0.join(file);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text.to_string()).unwrap();
    };
    write(
        ".cursor/mcp.json",
        json!({"mcpServers": {"cpersona": relay}}),
    );
    // In one folder only.
    let projects = json!({"projects": {"/work": {"mcpServers": {"m": relay}}}});
    write(".claude.json", projects);
    let rows = w.app.rows().unwrap();
    assert_eq!(rows[0].apps, ["code", "cursor"]);
    let asked = w.app.remove(&row.id, false).unwrap();
    assert_eq!((asked.removed, &asked.apps), (false, &rows[0].apps));
    assert_eq!(w.app.check(&row.id).unwrap().apps, rows[0].apps);
}
