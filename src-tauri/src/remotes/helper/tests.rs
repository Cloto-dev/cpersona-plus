//! What the relay of an AI app gets.

use serde_json::Value as Json;

use super::super::credential::now;
use super::super::standin::cpersona::TOKEN;
use super::super::tests::{Home, World};
use super::*;

fn args(text: &str) -> Option<Asked> {
    asked(text.split_whitespace().map(str::to_owned))
}

/// The answer to `text`, as the relay reads it, and the exit code.
fn say(remotes: &Remotes, text: &str) -> (Json, i32) {
    let asked = args(text).unwrap();
    let (line, code) = line(&answer(remotes, &asked, Instant::now()));
    assert_eq!(line.matches('\n').count(), 1);
    assert!(line.ends_with('\n'), "{line}");
    (serde_json::from_str(&line).unwrap(), code)
}

fn error(said: (Json, i32)) -> String {
    let (said, code) = said;
    assert_eq!(code, 1, "{said}");
    let message = said["message"].as_str().unwrap();
    assert!(message.is_ascii() && message.ends_with('.'), "{message}");
    assert!(!message.contains("-secret"), "{message}");
    assert_eq!(said.as_object().unwrap().len(), 2, "{said}");
    said["error"].as_str().unwrap().to_owned()
}

#[test]
fn only_the_relays_word_makes_the_app_the_helper() {
    for app in [
        "",
        "--at-login",
        "--credential-for=r_7f3a9c2e",
        "r_7f3a9c2e",
    ] {
        assert_eq!(args(app), None, "{app}");
    }
    let of = |id: Option<&str>, another| {
        let id = id.map(str::to_owned);
        Some(Asked { id, another })
    };
    let id = Some("r_7f3a9c2e");
    assert_eq!(args("--credential-for r_7f3a9c2e"), of(id, false));
    assert_eq!(args("--credential-for r_7f3a9c2e --refresh"), of(id, true));
    // A mistake opens no window either.
    for wrong in [
        "--credential-for",
        "--credential-for --refresh",
        "--credential-for ../x",
        "--credential-for r_7f3a9c2e r_00000000",
        "--credential-for r_7f3a9c2e --at-login",
    ] {
        assert_eq!(args(wrong).map(|asked| asked.id), Some(None), "{wrong}");
    }
}

#[test]
fn the_relay_gets_the_address_and_the_token() {
    let w = World::new("helper-token");
    let row = w.with_token();
    let ask = format!("--credential-for {}", row.id);
    let given = serde_json::json!({"url": row.base_url + "/mcp", "token": TOKEN});
    assert_eq!(say(&w.helper(), &ask), (given.clone(), 0));
    // There is no other one than the user entered, and the relay asks again once at most.
    assert_eq!(say(&w.helper(), &format!("{ask} --refresh")), (given, 0));
}

#[test]
fn a_sign_in_that_was_just_renewed_is_not_renewed_again_for_the_same_refusal() {
    let w = World::new("helper-refresh");
    let row = w.signed_in();
    let ask = format!("--credential-for {}", row.id);
    let refresh = format!("{ask} --refresh");
    let token = |said: (Json, i32)| said.0["token"].as_str().unwrap().to_owned();
    assert_eq!(token(say(&w.helper(), &ask)), "access-secret-1");
    // As if the user signed in an hour ago.
    let (name, text) = w.vault.all().remove(0);
    let mut kept: Json = serde_json::from_str(&text).unwrap();
    kept["renewed_at"] = (now() - 3600).into();
    w.vault.put(&name, &kept.to_string());
    // Two relays were refused with the first one.
    assert_eq!(token(say(&w.helper(), &refresh)), "access-secret-2");
    assert_eq!(token(say(&w.helper(), &refresh)), "access-secret-2");
    assert_eq!(w.idp.renewals(), 1);
    assert_eq!(token(say(&w.helper(), &ask)), "access-secret-2");
}

#[test]
fn each_failure_has_its_word() {
    let w = World::new("helper-errors");
    let row = w.signed_in();
    let ask = format!("--credential-for {}", row.id);
    let helper = w.helper();
    let told = |text: &str| error(say(&helper, text));
    assert_eq!(told("--credential-for r_00000000"), "unknown_remote");
    assert_eq!(told("--credential-for"), "unknown_remote");

    w.end_the_token();
    w.idp.state.lock().unwrap().fails = Some((503, String::new()));
    assert_eq!(told(&ask), "offline");
    w.vault.close(true);
    assert_eq!(told(&ask), "keychain_unavailable");
    w.vault.close(false);
    // The list was changed: the sign-in is not for that address.
    let base = row.base_url.clone();
    w.write_list(|list| list["remotes"][0]["base_url"] = "https://evil.example".into());
    assert_eq!(told(&ask), "auth_expired");
    w.write_list(|list| list["remotes"][0]["base_url"] = base.into());
    w.idp.state.lock().unwrap().fails = Some((400, r#"{"error": "invalid_grant"}"#.into()));
    assert_eq!(told(&ask), "auth_expired");
    assert_eq!(told(&ask), "auth_expired", "there is none any more");
    // It is there, for a later version of the app.
    w.write_list(|list| list["remotes"][0]["auth"] = "passkey".into());
    assert_eq!(told(&ask), "list_unreadable");
    assert_eq!(told("--credential-for r_00000000"), "unknown_remote");
    std::fs::write(w.home.list(), "{").unwrap();
    assert_eq!(told(&ask), "list_unreadable");
}

#[test]
fn without_a_list_there_is_no_server_and_nothing_is_made() {
    let w = World::new("helper-none");
    let said = say(&w.helper(), "--credential-for r_7f3a9c2e");
    assert_eq!(error(said), "unknown_remote");
    let Home(home) = &w.home;
    assert!(!home.join(".cpersona").exists());
}

#[test]
fn the_relay_is_answered_before_it_stops_waiting() {
    assert!(LAST < Duration::from_secs(20) && LIMIT < LAST);
    // The store of secrets waits for the user.
    let w = World::new("helper-late");
    let before = Instant::now();
    let begun = before - (Duration::from_secs(18) - Duration::from_millis(100));
    let answer = in_time(begun, w.helper(), |_| {
        thread::sleep(Duration::from_secs(5));
        not(Error::Offline, "Late.")
    });
    assert!(before.elapsed() < Duration::from_secs(3));
    let (line, code) = line(&answer);
    assert_eq!(code, 1);
    assert!(line.contains("keychain_unavailable"), "{line}");
}

/// The new refresh token would be gone with the program.
#[test]
fn a_renewal_that_was_sent_is_kept_before_the_program_ends() {
    let w = World::new("helper-underway");
    let row = w.signed_in();
    w.end_the_token();
    w.idp.state.lock().unwrap().takes = Duration::from_millis(1000);
    let ask = args(&format!("--credential-for {}", row.id)).unwrap();
    let begun = Instant::now();
    let late = begun - (LAST - Duration::from_millis(500));
    let (_, code) = line(&in_time(late, w.helper(), move |remotes| {
        answer(remotes, &ask, begun)
    }));
    assert_eq!((code, w.idp.renewals()), (1, 1));
    assert_eq!(w.kept()[0]["refresh_token"], "refresh-secret-2");
    // Nor is one begun that would not be waited for.
    w.end_the_token();
    let begun = Instant::now();
    let remotes = Arc::new(w.helper());
    remotes.credentials.renewals.end(Duration::from_secs(9));
    let ask = args(&format!("--credential-for {}", row.id)).unwrap();
    assert_eq!(line(&answer(&remotes, &ask, begun)).1, 1);
    assert!(begun.elapsed() < Duration::from_secs(5));
    assert_eq!(w.idp.renewals(), 1);
}

/// The relay stops waiting for one that is begun too late to be answered and kept.
#[test]
fn a_renewal_is_begun_only_with_time_for_its_answer() {
    let w = World::new("helper-no-time");
    let row = w.signed_in();
    w.end_the_token();
    let ask = args(&format!("--credential-for {}", row.id)).unwrap();
    // Ten seconds for the answer and three to keep it, of fifteen.
    let told = |gone: u64| {
        let begun = Instant::now() - Duration::from_secs(gone);
        line(&answer(&w.helper(), &ask, begun)).1
    };
    assert_eq!((told(3), w.idp.renewals()), (1, 0));
    assert_eq!((told(1), w.idp.renewals()), (0, 1));
}

/// What starts the app cannot run in a test. After any other of these lines a relay that asks
/// for a token would open a window, or have the app that runs open one.
#[test]
fn the_relay_is_answered_before_anything_of_the_app_starts() {
    let source = include_str!("../../lib.rs").lines();
    let source = source.filter(|line| !line.trim_start().starts_with("//"));
    let source: String = source.flat_map(str::split_whitespace).collect();
    let first = "pubfnrun(){ifletSome(code)=remotes::helper::run(){std::process::exit(code);}\
                 tauri::Builder::default()";
    assert_eq!(source.matches(first).count(), 1);
}
