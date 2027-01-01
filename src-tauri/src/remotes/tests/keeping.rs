//! What stays of a sign-in, in the store of secrets and at the sign-in server, whatever
//! comes between.

use super::*;
use crate::remotes::credential::Note;

const AGAIN: SignIn = SignIn::Oauth {
    client_id: None,
    issuer: None,
    register_again: false,
};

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
        w.vault
            .watch(|| panic!("it was kept for a server that is gone"));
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
fn the_sign_in_of_before_is_given_back_when_the_user_signs_in_as_another_client() {
    let w = World::new("given-back");
    w.idp.knows("entered");
    let row = w.signed_in();
    let entered = in_browser(Some("entered"));
    w.app.sign_in(&row.id, &entered, &w.browser()).unwrap();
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

/// The note of a server where nothing is to be told but that this number was given last.
fn noted(number: u64) -> Note {
    let mut note = Note::default();
    note.number = number;
    note
}

/// A process can be ended at any time, and what is noted then has to be the old or the new. (On
/// Windows nobody reads the file while another has the turn.)
#[cfg(unix)]
#[test]
fn there_is_a_note_at_any_time() {
    let w = World::new("noted-over");
    let row = w.signed_in();
    let lock = w
        .app
        .credentials
        .folder
        .join(format!("remote-{}.lock", row.id));
    let turn = w.app.credentials.turn(&row.id, soon()).unwrap();
    turn.leave(&noted(0));
    thread::scope(|scope| {
        let reads = scope.spawn(|| {
            for nth in 0..1000 {
                assert_ne!(fs::read_to_string(&lock).unwrap(), "", "{nth}");
            }
        });
        let mut number = 0;
        while !reads.is_finished() {
            number += 1;
            turn.leave(&noted(number));
        }
    });
    // Each is as long as the others, so that one write is all there is to it.
    let lengths = [0, 7, u64::MAX].map(|number| {
        turn.leave(&noted(number));
        fs::metadata(&lock).unwrap().len()
    });
    assert_eq!(lengths, [lengths[0]; 3]);
    // Nothing is left of what was there before, however long that was.
    for before in ["x".repeat(5000), String::new()] {
        fs::write(&lock, &before).unwrap();
        turn.leave(&noted(7));
        assert_eq!(turn.note(), noted(7), "{}", before.len());
    }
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
    assert_eq!(turn.note(), noted(2));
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
        number: 0,
        kind: Kind::Token(Secret::new(TOKEN)),
        more: Default::default(),
    };
    let credentials = &w.app.credentials;
    let turn = credentials.turn("r_00000001", soon()).unwrap();
    let kept = credentials.write("r_00000001", &credential, None, &turn);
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

/// Waits until the store of secrets has `count` sign-ins.
fn until_it_has(w: &World, count: usize) {
    let until = soon();
    while w.vault.all().len() != count {
        assert!(Instant::now() < until, "it was not tried again");
        thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn the_store_is_given_what_it_did_not_take_without_being_asked_for_it() {
    let kept = |w: &World| w.app.rows().unwrap()[0].kept;
    let mut w = World::new("again");
    w.gives_again_after(Duration::from_millis(30));
    w.vault.close(true);
    let row = w.signed_in();
    w.vault.close(false);
    until_it_has(&w, 1);
    assert_eq!(kept(&w), Some(Kept::Keychain));
    assert!(!w.app.list.find(&row.id).unwrap().unwrap().session_only);
    assert!(get(&w.helper(), &row.id).is_ok());
    // Not while another process has the turn: that one writes too.
    w.vault.refuse_writes(usize::MAX);
    w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    let turn = w.helper().credentials.turn(&row.id, soon()).unwrap();
    w.vault.refuse_writes(0);
    thread::sleep(Duration::from_millis(300));
    assert_eq!(kept(&w), Some(Kept::Session));
    assert_eq!(w.vault.all(), []);
    drop(turn);
    until_it_has(&w, 1);
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-2");
    w.app.end();
    // It can ask the user each time, so not with each read.
    let w = World::new("not-each-read");
    w.vault.close(true);
    w.signed_in();
    w.vault.close(false);
    assert_eq!(
        (kept(&w), kept(&w)),
        (Some(Kept::Session), Some(Kept::Session))
    );
    assert_eq!(w.vault.all(), []);
}

/// A store that asks the user can take minutes for its answer.
#[test]
fn what_is_held_is_read_at_once_while_the_store_is_given_it() {
    let mut w = World::new("slow-store");
    w.gives_again_after(Duration::from_millis(30));
    w.vault.close(true);
    let row = w.signed_in();
    w.vault.close(false);
    let (tell, asked) = std::sync::mpsc::channel();
    w.vault.watch(move || {
        let _ = tell.send(());
        thread::sleep(Duration::from_secs(3));
    });
    let is_asked = asked.recv_timeout(Duration::from_secs(5));
    let before = Instant::now();
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
    let took = before.elapsed();
    assert!(took < Duration::from_secs(2), "{took:?}");
    assert_eq!(is_asked, Ok(()));
    // It is in the store or not, and nothing is written after the user signed out.
    w.app.sign_out(&row.id).unwrap();
    assert_eq!(w.vault.all(), []);
    thread::sleep(Duration::from_millis(100));
    assert_eq!(w.vault.all(), []);
    w.app.end();
}

/// Each time can be a question to the user.
#[test]
fn a_store_that_goes_on_refusing_is_asked_less_and_less() {
    let mut w = World::new("less-and-less");
    let first = Duration::from_millis(20);
    w.gives_again_after(first);
    w.vault.close(true);
    let (tell, asked) = std::sync::mpsc::channel();
    w.vault.watch(move || _ = tell.send(Instant::now()));
    w.signed_in();
    let asked: Vec<_> = (0..6)
        .map(|_| asked.recv_timeout(Duration::from_secs(5)).unwrap())
        .collect();
    let mut least = first;
    for two in asked.windows(2) {
        let waited = two[1] - two[0];
        assert!(waited >= least, "{waited:?} {least:?}");
        least *= 2;
    }
    w.app.end();
}

/// Also where nothing is given in the end: the store does not say what it has, or what is held
/// was used by a helper that lost what came of it.
#[test]
fn a_store_is_asked_less_and_less_for_what_cannot_be_given() {
    for is_lost in [false, true] {
        let (mut w, row) = renewed_by_a_helper("asked-less");
        if is_lost {
            w.end_the_token();
            w.vault.refuse_writes(2);
            assert!(get(&w.helper(), &row.id).is_err());
        } else {
            w.vault.refuse_reads(true);
        }
        let name = format!("remote:{}", row.id);
        let credentials = Arc::get_mut(&mut w.app.credentials).unwrap();
        let mut least = Duration::from_millis(20);
        let held = credentials.keeper.held(&name).unwrap();
        credentials.keeper.let_go(&name);
        credentials.keeper.again = least;
        w.vault.refuse_writes(1);
        let mut before = Instant::now();
        assert_eq!(credentials.keeper.write(&name, &held), Ok(Kept::Session));
        for _ in 0..5 {
            assert_eq!(credentials.keeper.due(), Some(vec![name.clone()]));
            let waited = before.elapsed();
            assert!(waited >= least, "{is_lost}: {waited:?} {least:?}");
            least *= 2;
            before = Instant::now();
            credentials.give(&name, soon());
        }
        assert!(credentials.keeper.held(&name).is_some());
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
    // Nor after it refused the newer one again, whatever the times say of the two.
    w.has_it_renewed_at(u32::MAX);
    w.vault.refuse_writes(1);
    w.vault.refuse_deletes(1);
    w.gives(&row);
    assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Session));
    let error = get(&w.helper(), &row.id).unwrap_err();
    assert_eq!(kind(&error), "keychain_unavailable");
    // It is not said to have none, so the server stays while it cannot be asked.
    w.vault.close(true);
    assert!(w.app.remove(&row.id, true).is_err());
    w.vault.close(false);
    // The app starts again, and what it held is gone.
    let app = restarted(&w);
    assert_eq!(kind(&get(&app, &row.id).unwrap_err()), "auth_expired");
    assert_eq!(app.rows().unwrap()[0].signed_in, SignedIn::Expired);
    assert_eq!(w.vault.all(), []);
    assert_eq!(
        (w.idp.renewals(), w.idp.state.lock().unwrap().reused),
        (1, 0)
    );
}

/// They come in no order, so that it is done several times.
#[test]
fn one_sign_in_whose_turn_another_process_has_does_not_keep_the_app_from_giving_the_others() {
    let given = |nth: usize| {
        let w = World::new(&format!("others-{nth}"));
        w.vault.close(true);
        let row = w.signed_in();
        let servers = [(); 2].map(|()| Server::new(&w.by, Some(&w.idp)));
        for server in &servers {
            let added = w
                .app
                .add(&server.url(), "", &in_browser(None), &w.browser());
            added.unwrap();
        }
        w.vault.close(false);
        let _turn = w.helper().credentials.turn(&row.id, soon()).unwrap();
        w.app
            .credentials
            .end(Instant::now() + Duration::from_secs(1));
        // The app is gone by then.
        w.vault.all().len()
    };
    thread::scope(|scope| {
        let given = [0, 1, 2, 3, 4, 5].map(|nth| scope.spawn(move || given(nth)));
        assert_eq!(given.map(|one| one.join().unwrap()), [2; 6]);
    });
}

/// Which can take all the time there is.
#[test]
fn a_renewal_that_is_waited_for_does_not_keep_the_app_from_giving_the_others() {
    let w = World::new("slow-renewal");
    let row = w.signed_in();
    let idp = Idp::new(&w.by);
    let server = Server::new(&w.by, Some(&idp));
    let browser = |page: &str| {
        let back = idp.signs_in(page);
        thread::spawn(move || visit(&back));
        Ok(())
    };
    w.vault.refuse_writes(1);
    let added = w.app.add(&server.url(), "", &in_browser(None), &browser);
    assert_eq!(added.unwrap().kept, Some(Kept::Session));
    w.end_the_token();
    let stopped = w.idp.site.stops_at("/token");
    thread::scope(|scope| {
        scope.spawn(|| get(&w.app, &row.id));
        stopped.meanwhile(|| {
            let before = Instant::now();
            w.app.end();
            // The app is gone by then.
            assert_eq!(w.vault.all().len(), 2);
            let took = before.elapsed().as_secs();
            assert!((4..8).contains(&took), "{took}");
        });
    });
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

/// The relays of the AI apps that are open ask for a token again as soon as it is written.
#[test]
fn the_list_is_written_only_for_what_is_new() {
    let w = World::new("unwritten");
    let row = w.signed_in();
    let file = w.home.list();
    // At the end of the file, where the app writes nothing.
    let mark = || fs::write(&file, fs::read_to_string(&file).unwrap() + "\n").unwrap();
    let is_written = || !fs::read_to_string(&file).unwrap().ends_with('\n');
    w.write_list(|list| list["remotes"][0]["checked_at"] = 5.into());
    mark();
    // The time alone is no news to them, and the user sees it all the same.
    let checked = w.app.check(&row.id).unwrap().checked_at;
    assert!(checked > 5);
    assert_eq!(w.app.rows().unwrap()[0].checked_at, checked);
    w.end_the_token();
    assert!(get(&w.app, &row.id).is_ok(), "it is renewed");
    assert!(!is_written());
    // Another sign-in is, though the list says the same of it: it can be another user's.
    w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert!(is_written());
    // The time goes with what else is written.
    w.write_list(|list| list["remotes"][0]["server_version"] = "0.1".into());
    mark();
    w.app.check(&row.id).unwrap();
    assert!(is_written());
    let noted = w.app.list.find(&row.id).unwrap().unwrap();
    assert!(noted.checked_at >= checked && noted.server_version != Some("0.1".into()));
    w.app.sign_out(&row.id).unwrap();
    mark();
    w.app.sign_out(&row.id).unwrap();
    assert!(!is_written(), "it was signed out of already");
}

/// Who sees that the list was written looks for the sign-in then, and not again later.
#[test]
fn the_list_is_written_after_the_store_of_secrets() {
    let w = World::new("order");
    let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let (file, sees) = (w.home.list(), seen.clone());
    w.vault.watch(move || {
        let text = fs::read_to_string(&file).unwrap_or("{}".into());
        let list: Json = serde_json::from_str(&text).unwrap();
        let signed_out = list["remotes"][0]["signed_out"].clone();
        sees.lock().unwrap().push(signed_out);
    });
    let listed = || std::mem::take(&mut *seen.lock().unwrap());
    let row = w.signed_in();
    assert_eq!(listed(), [Json::Null], "it is not in the list yet");
    w.app.sign_out(&row.id).unwrap();
    assert_eq!(listed(), [json!(false)]);
    w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    assert_eq!(listed(), [json!(true)]);
    w.app.remove(&row.id, true).unwrap();
    assert_eq!(listed(), [json!(false)], "it is in the list still");
}

/// What the next sign-in goes by is as it was too.
#[test]
fn a_sign_in_that_is_not_to_stay_leaves_what_there_was() {
    for signed_out in [false, true] {
        let w = World::new("as-before");
        let row = w.signed_in();
        if signed_out {
            w.app.sign_out(&row.id).unwrap();
        }
        let mut gone = noted(1);
        gone.client_gone = true;
        let turn = || w.app.credentials.turn(&row.id, soon()).unwrap();
        turn().leave(&gone);
        let mut before = w.kept();
        let in_the_way = w.home.list().with_file_name("remotes.json.tmp/in-the-way");
        fs::create_dir_all(&in_the_way).unwrap();
        let failed = w.app.sign_in(&row.id, &AGAIN, &w.browser());
        assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
        // All of it, under the number after the one that was taken back.
        gone.number = 3;
        before.iter_mut().for_each(|one| one["number"] = 3.into());
        assert_eq!(w.kept(), before, "{signed_out}");
        assert_eq!(turn().note(), gone, "{signed_out}");
        assert_eq!(revoked(&w).last().unwrap(), "refresh-secret-2");
    }
}

/// The copy of the app that the list names as the helper can be older than the one that is used.
#[test]
fn what_a_later_version_keeps_with_a_sign_in_is_kept_with_it() {
    let extra = json!({"scopes": ["memory", 1.5], "n": 7, "none": null});
    let adds = |w: &World| {
        let (name, _) = w.vault.all().remove(0);
        let mut said = w.kept().remove(0);
        let said_too = extra.as_object().unwrap().clone();
        said.as_object_mut().unwrap().extend(said_too);
        w.vault.put(&name, &said.to_string());
        said
    };
    let w = World::new("kept-more");
    let row = w.signed_in();
    adds(&w);
    w.end_the_token();
    let mut said = w.kept().remove(0);
    assert!(get(&w.helper(), &row.id).is_ok());
    let kept = w.kept().remove(0);
    assert_eq!(kept["access_token"], "access-secret-2");
    for renewed in [
        "access_token",
        "refresh_token",
        "expires_at",
        "renewed_at",
        "number",
    ] {
        said[renewed] = kept[renewed].clone();
    }
    assert_eq!(kept, said);
    // It is of that sign-in, and not of the next.
    w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(w.kept()[0].get("scopes"), None);
    // An entered token comes back with it when another one does not come about.
    let w = World::new("kept-more-token");
    let row = w.with_token();
    let mut said = adds(&w);
    let in_the_way = w.home.list().with_file_name("remotes.json.tmp/in-the-way");
    fs::create_dir_all(in_the_way).unwrap();
    let failed = w.app.sign_in(&row.id, &token(TOKEN), &no_one);
    assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
    said["number"] = 3.into();
    assert_eq!(w.kept(), [said]);
}

/// Has the list be one that cannot be written once the user is done in the browser.
fn unwritable(w: &World) -> impl Fn(&str) -> Result<(), String> {
    |page| {
        w.browser()(page)?;
        let in_the_way = w.home.list().with_file_name("remotes.json.tmp/in-the-way");
        fs::create_dir_all(in_the_way).unwrap();
        Ok(())
    }
}

/// A server signed in to at a sign-in server where one revocation ends all of a client's.
fn at_one_that_ends_all(name: &str) -> (World, Row) {
    let w = World::new(name);
    w.idp.state.lock().unwrap().ends_all = true;
    w.idp.knows("entered");
    let row = w.signed_in();
    (w, row)
}

/// The sign-in that is kept is good at the server, and can be renewed.
fn works(w: &World, row: &Row) -> bool {
    let is_good = || get(&w.app, &row.id).is_ok();
    is_good() && {
        w.end_the_token();
        is_good()
    }
}

#[test]
fn a_new_sign_in_is_not_ended_with_the_one_of_before() {
    let (w, row) = at_one_that_ends_all("ends-new");
    let again = w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
    assert_eq!(again.client_id, row.client_id);
    assert!(works(&w, &row));
    assert_eq!(revoked(&w), [""; 0]);
    // One of another client is over for good, and the server can be told.
    let entered = in_browser(Some("entered"));
    w.app.sign_in(&row.id, &entered, &w.browser()).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-3"]);
    assert!(works(&w, &row));
    // As is one that a token takes the place of.
    w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-3", "refresh-secret-5"]);
    // What another sign-in server gave is another client's, whatever that is called.
    let w = World::new("ends-other-issuer");
    w.idp.knows("entered");
    let row = w.app.add(&w.server.url(), "", &entered, &w.browser());
    let row = row.unwrap();
    w.idp.state.lock().unwrap().path = "/tenant";
    w.app.sign_in(&row.id, &entered, &w.browser()).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-1"]);
}

#[test]
fn a_sign_in_that_stays_is_not_ended_with_a_new_one() {
    let elsewhere = || Some(json!("https://mail.example"));
    for (entered, ended) in [(None, vec![]), (Some("entered"), vec!["refresh-secret-2"])] {
        let sign_in = in_browser(entered);
        // The list cannot be written.
        let (w, row) = at_one_that_ends_all("ends-old");
        let failed = w.app.sign_in(&row.id, &sign_in, &unwritable(&w));
        assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
        assert!(works(&w, &row), "{entered:?}");
        assert_eq!(revoked(&w), ended);
        // The new token is for another server.
        for locked in [false, true] {
            let (w, row) = at_one_that_ends_all("ends-old-other");
            w.idp.state.lock().unwrap().audience = elsewhere();
            w.vault.close(locked);
            let failed = w.app.sign_in(&row.id, &sign_in, &w.browser());
            assert_eq!(kind(&failed.unwrap_err()), "bad_sign_in_server");
            w.vault.close(false);
            w.idp.state.lock().unwrap().audience = None;
            assert!(works(&w, &row), "{entered:?} {locked}");
            assert_eq!(revoked(&w), ended, "{locked}");
        }
    }
    // Nor where the list cannot be read, which would tell whose the one that stays is.
    let (w, row) = at_one_that_ends_all("ends-unread");
    let list = fs::read_to_string(w.home.list()).unwrap();
    let breaks = |page: &str| {
        w.browser()(page)?;
        fs::write(w.home.list(), "{").unwrap();
        Ok(())
    };
    let failed = w.app.sign_in(&row.id, &AGAIN, &breaks);
    assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
    fs::write(w.home.list(), list).unwrap();
    assert!(works(&w, &row));
    // None stays where the user had signed out, also not when the new one cannot be deleted.
    for refuses in [0, 1] {
        let (w, row) = at_one_that_ends_all("ends-none");
        w.app.sign_out(&row.id).unwrap();
        w.vault.refuse_deletes(refuses);
        let failed = w.app.sign_in(&row.id, &AGAIN, &unwritable(&w));
        assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
        assert_eq!(w.vault.all().len(), refuses);
        assert_eq!(revoked(&w), ["refresh-secret-1", "refresh-secret-2"]);
    }
    // Nor where a token is kept, which is no client's.
    let (w, row) = at_one_that_ends_all("ends-token");
    w.app.sign_in(&row.id, &token(TOKEN), &no_one).unwrap();
    w.app.sign_in(&row.id, &AGAIN, &unwritable(&w)).unwrap_err();
    assert_eq!(revoked(&w), ["refresh-secret-1", "refresh-secret-2"]);
}

/// The app as it starts again, with what the store of secrets has.
fn restarted(w: &World) -> Remotes {
    let keeper = Keeper::over(Box::new(w.vault.clone()), true);
    Remotes::with(w.home.places(), PathBuf::new(), keeper, w.by.net())
}

/// Many sign-in servers give no new one with a renewal. The app can end at any time, and the
/// one in the store is then all that is left of the sign-in.
#[test]
fn a_refresh_token_that_still_works_is_not_taken_out_of_the_store() {
    // Also where the store does not say what it has.
    for (rotates, closed) in [(false, false), (false, true), (true, false)] {
        let w = World::new("still-works");
        w.idp.state.lock().unwrap().rotates = rotates;
        let row = w.signed_in();
        w.end_the_token();
        w.vault.refuse_writes(1);
        if closed {
            let vault = w.vault.clone();
            w.vault.watch(move || vault.close(true));
        }
        assert!(get(&w.app, &row.id).is_ok());
        w.vault.watch(|| {});
        w.vault.close(false);
        assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Session));
        assert_eq!(w.vault.all().len(), usize::from(!rotates));
        let noted = w.app.list.find(&row.id).unwrap().unwrap();
        assert_eq!(noted.session_only, rotates);
        // Nor when the store refuses it once more.
        w.vault.refuse_writes(1);
        w.gives(&row);
        assert_eq!(w.vault.all().len(), usize::from(!rotates));
        assert_eq!(get(&restarted(&w), &row.id).is_ok(), !rotates);
        assert_eq!(get(&w.helper(), &row.id).is_ok(), !rotates);
        assert!(get(&w.app, &row.id).is_ok());
        assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    }
}

/// The app holds a sign-in with the first refresh token, which a helper has used since: the
/// store has the third.
fn renewed_by_a_helper(name: &str) -> (World, Row) {
    let w = World::new(name);
    w.idp.state.lock().unwrap().rotates = false;
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    assert!(get(&w.app, &row.id).is_ok());
    w.idp.state.lock().unwrap().rotates = true;
    assert!(get(&w.helper(), &row.id).is_ok());
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-3");
    (w, row)
}

/// A helper can renew the one in the store meanwhile, and be given a new refresh token.
#[test]
fn what_a_helper_renewed_is_not_written_over_by_what_the_app_holds() {
    for is_given in [false, true] {
        let (w, row) = renewed_by_a_helper("renewed-there");
        if is_given {
            w.gives(&row);
            assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Keychain));
        } else {
            w.idp.state.lock().unwrap().good.remove("access-secret-2");
            assert!(get(&w.app, &row.id).is_ok());
        }
        assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-3");
        w.end_the_token();
        assert!(get(&w.app, &row.id).is_ok());
        assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-4");
        assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    }
}

#[test]
fn the_newest_sign_in_is_what_the_user_signs_out_of_and_what_comes_back() {
    let (w, row) = renewed_by_a_helper("newest-out");
    w.app.sign_out(&row.id).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-3"]);
    assert_eq!(w.vault.all(), []);
    // What is known of is ended where the store does not say what it has.
    let (w, row) = renewed_by_a_helper("newest-unknown");
    w.vault.refuse_reads(true);
    w.app.sign_out(&row.id).unwrap();
    assert_eq!(revoked(&w), ["refresh-secret-1"]);
    assert_eq!(w.vault.all(), []);
    let (w, row) = renewed_by_a_helper("newest-back");
    let failed = w.app.sign_in(&row.id, &AGAIN, &unwritable(&w));
    assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
    fs::remove_dir_all(w.home.list().with_file_name("remotes.json.tmp")).unwrap();
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-3");
    assert!(works(&w, &row));
    assert_eq!(w.idp.state.lock().unwrap().reused, 0);
}

/// What the store does not say can be that a helper renewed the one there.
#[test]
fn what_the_app_holds_is_neither_renewed_nor_given_while_the_store_may_have_a_newer_one() {
    let (w, row) = renewed_by_a_helper("not-told");
    let renewals = w.idp.renewals();
    w.vault.refuse_reads(true);
    w.gives(&row);
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-3");
    // The token at hand is as good as before.
    assert!(get(&w.app, &row.id).is_ok());
    w.idp.state.lock().unwrap().good.remove("access-secret-2");
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "keychain_unavailable");
    assert_eq!(w.idp.renewals(), renewals);
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-3");
    w.vault.refuse_reads(false);
    assert!(get(&w.app, &row.id).is_ok());
    w.end_the_token();
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-4");
    assert_eq!(w.idp.state.lock().unwrap().reused, 0);
}

/// The process can end at any time: here between what it does with one sign-in and the next.
#[test]
fn a_refresh_token_is_known_to_be_used_wherever_the_process_ends() {
    // Once the store has the newest one, which it had refused before.
    let w = World::new("ends-after");
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    w.vault.refuse_deletes(1);
    assert!(get(&w.app, &row.id).is_ok());
    let keeper = &w.app.credentials.keeper;
    let name = format!("remote:{}", row.id);
    let (held, _) = keeper.read(&name).unwrap().unwrap();
    keeper.write(&name, &held).unwrap();
    for remotes in [restarted(&w), w.helper()] {
        w.end_the_token();
        assert!(get(&remotes, &row.id).is_ok());
    }
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-4");
    // Before it has what a renewal brought: that is lost, and what it has was used for it.
    for in_a_helper in [false, true] {
        let w = World::new("ends-before");
        let row = w.signed_in();
        w.end_the_token();
        w.vault.watch(|| panic!("the process ends here"));
        thread::scope(|scope| {
            let remotes = if in_a_helper {
                w.helper()
            } else {
                restarted(&w)
            };
            let id = &row.id;
            let gets = scope.spawn(move || get(&remotes, id));
            assert!(gets.join().is_err(), "it ended");
        });
        w.vault.watch(|| {});
        assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-1");
        let error = get(&w.helper(), &row.id).unwrap_err();
        assert_eq!(kind(&error), "keychain_unavailable");
        let error = get(&restarted(&w), &row.id).unwrap_err();
        assert_eq!(kind(&error), "auth_expired");
        assert_eq!((w.idp.renewals(), w.vault.all().len()), (1, 0));
        assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    }
}

/// A helper has nobody to hold what the store does not take.
#[test]
fn what_the_app_holds_is_not_given_for_the_newest_where_a_helper_lost_that() {
    let w = World::new("lost-there");
    w.idp.state.lock().unwrap().rotates = false;
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    assert!(get(&w.app, &row.id).is_ok());
    w.idp.state.lock().unwrap().rotates = true;
    w.vault.refuse_writes(2);
    let error = get(&w.helper(), &row.id).unwrap_err();
    assert_eq!(kind(&error), "keychain_unavailable");
    assert_eq!(w.vault.all(), [], "it was used");
    w.gives(&row);
    assert_eq!(w.vault.all(), []);
    assert!(
        get(&w.app, &row.id).is_ok(),
        "its access token is good still"
    );
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
    let renewals = w.idp.renewals();
    w.idp.state.lock().unwrap().good.remove("access-secret-2");
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Expired);
    assert_eq!(w.idp.renewals(), renewals);
}

/// The note says that it is, so that a store that does not say what it has is not waited for.
#[test]
fn what_the_app_holds_is_renewed_and_given_where_nothing_came_after_it() {
    for is_gone in [false, true] {
        let w = World::new("nothing-after");
        w.idp.state.lock().unwrap().rotates = is_gone;
        let row = w.signed_in();
        w.end_the_token();
        w.vault.refuse_writes(1);
        assert!(get(&w.app, &row.id).is_ok());
        w.vault.refuse_reads(true);
        // Without the note it is known where the store has none.
        if is_gone {
            assert!(w.app.list.find(&row.id).unwrap().unwrap().session_only);
            w.forgets_the_note(&row);
        }
        w.idp.state.lock().unwrap().good.clear();
        assert!(get(&w.app, &row.id).is_ok());
        assert_eq!(w.idp.renewals(), 2);
        assert_eq!(w.app.rows().unwrap()[0].kept, None, "it is in the store");
        w.vault.refuse_reads(false);
        assert_eq!(w.kept()[0]["access_token"], "access-secret-3");
    }
}

#[test]
fn each_sign_in_has_a_higher_number_than_those_before() {
    let w = World::new("numbers");
    let row = w.signed_in();
    let is = |number: u64| {
        let turn = w.app.credentials.turn(&row.id, soon()).unwrap();
        assert_eq!(turn.note(), noted(number));
        assert_eq!(w.kept()[0]["number"], number);
    };
    is(1);
    let signs_in = |how: &SignIn| {
        w.app.sign_in(&row.id, how, &w.browser()).unwrap();
    };
    signs_in(&AGAIN);
    is(2);
    w.end_the_token();
    assert!(get(&w.helper(), &row.id).is_ok());
    is(3);
    // Signed out of, there is none to tell.
    w.app.sign_out(&row.id).unwrap();
    signs_in(&token(TOKEN));
    is(4);
    // Nor a note, but the sign-in.
    w.forgets_the_note(&row);
    signs_in(&AGAIN);
    is(5);
    w.forgets_the_note(&row);
    w.end_the_token();
    assert!(get(&w.app, &row.id).is_ok());
    is(6);
}

/// The store has the sign-in of before, which can be another user's and be good for long.
#[test]
fn a_sign_in_that_another_took_the_place_of_gives_no_token() {
    for by_token in [false, true] {
        let w = World::new("place-taken");
        let row = if by_token {
            w.with_token()
        } else {
            w.signed_in()
        };
        w.vault.close(true);
        w.app.sign_in(&row.id, &AGAIN, &w.browser()).unwrap();
        w.vault.close(false);
        assert_eq!(w.vault.all().len(), 1);
        let before = w.server.tokens().len();
        let error = get(&w.helper(), &row.id).unwrap_err();
        assert_eq!(kind(&error), "keychain_unavailable", "{by_token}");
        assert_eq!(w.server.tokens().len(), before, "{by_token}");
        // The app has the new one, until it ends without having given it to the store.
        assert!(get(&w.app, &row.id).is_ok());
        assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
        let app = restarted(&w);
        assert_eq!(app.rows().unwrap()[0].signed_in, SignedIn::Expired);
        let before = w.server.tokens().len();
        let error = get(&app, &row.id).unwrap_err();
        assert_eq!(kind(&error), "auth_expired", "{by_token}");
        assert_eq!(w.server.tokens().len(), before, "{by_token}");
        assert_eq!(w.vault.all(), []);
        assert_eq!(w.idp.renewals(), 0);
    }
}

/// The number of the newest is noted before the store has it.
#[test]
fn a_sign_in_is_not_shown_to_have_ended_while_the_store_is_given_the_next_one() {
    let w = World::new("shown-meanwhile");
    let row = w.signed_in();
    w.end_the_token();
    let (before, _) = w.app.credentials.read(&row.id).unwrap().unwrap();
    let (tell, told) = std::sync::mpsc::channel();
    let (goes_on, waits) = std::sync::mpsc::channel::<()>();
    let waits = std::sync::Mutex::new(waits);
    w.vault.watch(move || {
        let _ = tell.send(());
        let _ = waits.lock().unwrap().recv();
    });
    thread::scope(|scope| {
        let gets = scope.spawn(|| get(&w.app, &row.id));
        told.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-1");
        assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
        drop(goes_on);
        assert!(gets.join().unwrap().is_ok());
    });
    assert_eq!(w.app.rows().unwrap()[0].signed_in, SignedIn::Yes);
    // Nor just after it was, by one who read the one of before.
    assert!(!w.app.credentials.is_out_of_use(&row.id, &before));
}

/// On Windows it cannot be read for as long as a process has the turn, which can be noting that
/// another sign-in took the place of the one there is.
#[test]
fn a_note_that_cannot_be_read_is_waited_for() {
    let w = World::new("not-readable");
    let row = w.signed_in();
    let lock = w
        .app
        .credentials
        .folder
        .join(format!("remote-{}.lock", row.id));
    fs::write(&lock, "{").unwrap();
    assert!(get(&w.helper(), &row.id).is_ok());
    let stored = Secret::new(&*w.vault.all().remove(0).1);
    let turn = w.app.credentials.turn(&row.id, soon()).unwrap();
    thread::scope(|scope| {
        let gets = scope.spawn(|| get(&w.helper(), &row.id));
        thread::sleep(Duration::from_millis(300));
        assert!(!gets.is_finished());
        // Not by the app for what it holds, which is what the user signed in with there.
        w.vault.close(true);
        let held = w
            .app
            .credentials
            .keeper
            .write(&format!("remote:{}", row.id), &stored);
        assert_eq!(held, Ok(Kept::Session));
        w.vault.close(false);
        let before = Instant::now();
        assert!(get(&w.app, &row.id).is_ok());
        assert!(before.elapsed() < Duration::from_secs(5));
        turn.leave(&noted(2));
        drop(turn);
        assert_eq!(
            kind(&gets.join().unwrap().unwrap_err()),
            "keychain_unavailable"
        );
    });
}

/// Nor one that was used when another one was tried.
#[test]
fn a_sign_in_that_was_taken_back_is_not_renewed() {
    let w = World::new("taken-back");
    let row = w.signed_in();
    w.app.sign_out(&row.id).unwrap();
    w.vault.refuse_deletes(1);
    let failed = w.app.sign_in(&row.id, &AGAIN, &unwritable(&w));
    assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-2");
    w.end_the_token();
    assert!(get(&w.helper(), &row.id).is_err());
    let error = get(&w.app, &row.id).unwrap_err();
    assert_eq!(kind(&error), "auth_expired");
    assert_eq!((w.idp.renewals(), w.vault.all().len()), (0, 0));
    let w = World::new("used-before");
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    w.vault.refuse_deletes(1);
    assert!(get(&w.app, &row.id).is_ok());
    let app = restarted(&w);
    let failed = app.sign_in(&row.id, &AGAIN, &unwritable(&w));
    assert_eq!(kind(&failed.unwrap_err()), "list_unusable");
    assert_eq!(w.vault.all(), []);
    assert_eq!(app.rows().unwrap()[0].signed_in, SignedIn::Expired);
}

/// Else the refresh token would be sent again at once by whoever finds it in the store.
#[test]
fn a_renewal_that_got_no_answer_is_noted_still_once_the_store_is_given_the_sign_in() {
    let w = World::new("asked-still");
    w.idp.state.lock().unwrap().rotates = false;
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    assert!(get(&w.app, &row.id).is_ok());
    w.idp.state.lock().unwrap().good.clear();
    w.idp.state.lock().unwrap().breaks_off = true;
    assert_eq!(kind(&get(&w.app, &row.id).unwrap_err()), "unreachable");
    w.idp.state.lock().unwrap().breaks_off = false;
    w.idp.state.lock().unwrap().good.clear();
    let renewals = w.idp.renewals();
    w.gives(&row);
    assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Keychain));
    for remotes in [&w.helper(), &w.app] {
        let error = get(remotes, &row.id).unwrap_err();
        assert_eq!(kind(&error), "unreachable");
    }
    assert_eq!(w.idp.renewals(), renewals);
}

/// The older one can have the same refresh token, or one that was used without that being
/// noted, as when the folder cannot be written to.
#[test]
fn an_older_sign_in_in_the_store_is_written_over() {
    for rotates in [false, true] {
        let w = World::new("older");
        w.idp.state.lock().unwrap().rotates = rotates;
        let row = w.signed_in();
        w.end_the_token();
        w.vault.refuse_writes(1);
        w.vault.refuse_deletes(1);
        assert!(get(&w.app, &row.id).is_ok());
        assert_eq!(w.kept()[0]["access_token"], "access-secret-1");
        w.has_it_renewed_at(5);
        w.forgets_the_note(&row);
        w.gives(&row);
        assert_eq!(w.kept()[0]["access_token"], "access-secret-2");
        assert_eq!(w.app.rows().unwrap()[0].kept, Some(Kept::Keychain));
    }
}

#[test]
fn what_the_app_holds_is_given_to_the_store_as_it_ends() {
    let w = World::new("given-last");
    let row = w.signed_in();
    w.end_the_token();
    w.vault.refuse_writes(1);
    assert!(get(&w.app, &row.id).is_ok());
    assert_eq!(w.vault.all(), []);
    // Also when another process has the turn just then.
    let turn = w.helper().credentials.turn(&row.id, soon()).unwrap();
    let ends = thread::spawn(move || {
        thread::sleep(Duration::from_millis(300));
        drop(turn);
    });
    w.app.end();
    ends.join().unwrap();
    // Again, with nothing left to give.
    w.app.end();
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-2");
    assert!(get(&restarted(&w), &row.id).is_ok());
    // One that asks the user is not waited for longer than a renewal is.
    let w = World::new("given-slowly");
    w.vault.close(true);
    w.signed_in();
    w.vault.close(false);
    w.vault.watch(|| thread::sleep(Duration::from_secs(20)));
    let before = Instant::now();
    w.app.end();
    let took = before.elapsed().as_secs();
    assert!((4..8).contains(&took), "{took}");
}

/// Each time can be a window that asks the user, and the app is about to be gone.
#[test]
fn a_store_that_refuses_as_the_app_ends_is_asked_once() {
    let w = World::new("asked-last");
    w.vault.close(true);
    w.signed_in();
    let (tell, asked) = std::sync::mpsc::channel();
    w.vault.watch(move || _ = tell.send(()));
    w.app.end();
    assert_eq!(asked.try_iter().count(), 1);
}

/// A later version of the app wrote the entry, and goes on using the sign-in when it is opened
/// again.
#[test]
fn a_server_that_cannot_be_read_keeps_its_sign_in() {
    let w = World::new("later");
    let row = w.signed_in();
    let later = || w.write_list(|list| list["remotes"][0]["api"] = "v2".into());
    let known = || {
        w.write_list(|list| list["remotes"][0]["api"] = "v1".into());
        w.app.rows().unwrap()[0].signed_in
    };
    let (kept, lock) = (w.kept(), format!("remote-{}.lock", row.id));
    let noted = || fs::read_to_string(w.app.credentials.folder.join(&lock)).unwrap();
    let note = noted();
    later();
    assert_eq!(w.listed(), 0);
    assert_eq!(kind(&get(&w.app, &row.id).unwrap_err()), "unread_remote");
    let told = |failed: Failure| assert_eq!(kind(&failed), "list_unusable");
    told(w.app.remove(&row.id, true).unwrap_err());
    told(w.app.sign_out(&row.id).unwrap_err());
    told(w.app.sign_in(&row.id, &AGAIN, &no_one).unwrap_err());
    // Another one comes and goes beside it.
    let other = w.with_token();
    assert_ne!(other.id, row.id);
    assert!(w.app.remove(&other.id, true).unwrap().removed);
    assert_eq!((w.kept(), noted()), (kept.clone(), note.clone()));
    assert_eq!(known(), SignedIn::Yes);
    // It was written while the user signed in, which the new sign-in then does not get through.
    let opens = |page: &str| {
        later();
        w.browser()(page)
    };
    told(w.app.sign_in(&row.id, &AGAIN, &opens).unwrap_err());
    assert_eq!((w.kept(), noted()), (kept, note));
    assert_eq!(revoked(&w), [""; 0]);
    assert_eq!(known(), SignedIn::Yes);
}
