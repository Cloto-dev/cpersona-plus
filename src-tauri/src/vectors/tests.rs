use std::net::TcpListener;
use std::path::PathBuf;
use std::thread;

use serde_json::json;

use super::*;
use crate::service::standin::{LATE, Standin, Stops};
use crate::service::tests::{record_of, serve_once};

const STORE: &str = "/a.db";
/// How long the answer to a press is waited for here.
const WAIT: Duration = Duration::from_secs(10);

/// What a service answers, `vectors` being what it says of the embeddings.
fn state(vectors: serde_json::Value) -> serde_json::Value {
    json!({"memories": {"total": 30, "without_embedding": 20}, "vectors": vectors})
}

fn told(mode: &str, state: &str, fill: &str) -> serde_json::Value {
    json!({
        "mode": mode, "state": state, "model": "bge-m3-int8", "reason": "/Users/me/x", "repair_busy": false,
        "backfill": {
            "state": fill, "scope": "null", "done": 10, "total": 30, "remaining": 20,
            "cursor": null, "failed": 2, "last_error": "http://me:key@host/embed failed",
            "updated_at": null,
        },
    })
}

fn counts(fill: Fill, remaining: u64) -> Said {
    Said::Counts {
        model: Some("bge-m3-int8".into()),
        remote: None,
        repairing: false,
        fill,
        server_ok: true,
        done: 10,
        total: 30,
        remaining,
        failed: 2,
    }
}

/// A record whose service has ended.
fn ended(store: &str) -> Record {
    let gone = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    record_of(gone.local_addr().unwrap().port(), "t", store)
}

#[test]
fn each_state_of_the_fill_is_read_with_its_numbers() {
    for (word, fill) in [
        ("disabled", Fill::Disabled),
        ("running", Fill::Running),
        ("queued", Fill::Queued),
        ("paused_backend", Fill::PausedBackend),
        ("idle", Fill::Idle),
    ] {
        let said = read(&state(told("http", "in_use", word)));
        assert_eq!(said, counts(fill, 20), "{word}");
        // The screen has CPersona's own words for them.
        assert_eq!(serde_json::to_value(&said).unwrap()["fill"], word);
    }
    let mut repairing = told("local", "idle", "queued");
    repairing["repair_busy"] = json!(true);
    assert!(matches!(
        read(&state(repairing)),
        Said::Counts {
            repairing: true,
            ..
        }
    ));
}

#[test]
fn a_store_without_embeddings_is_told_from_one_that_has_them_all() {
    // With nothing to embed with, CPersona counts no record as one that lacks its embedding.
    assert_eq!(read(&state(told("none", "off", "disabled"))), Said::Off);
    assert_eq!(read(&state(told("http", "off", "disabled"))), Said::Off);
    for mode in ["none", "local"] {
        let not_set_up = told(mode, "not_set_up", "disabled");
        assert_eq!(read(&state(not_set_up)), Said::NotSetUp, "{mode}");
    }
    // Nor for the moment until it takes up a model that was just installed.
    let taking_up = told("none", "starting", "disabled");
    assert_eq!(read(&state(taking_up)), Said::Later);
    let starting = told("local", "starting", "queued");
    assert_eq!(read(&state(starting)), counts(Fill::Queued, 20));
}

#[test]
fn a_service_without_an_embedding_server_is_told_from_a_model_that_is_missing() {
    let not_set_up = || read(&state(told("none", "not_set_up", "disabled")));
    assert_eq!(told_apart(not_set_up(), || false), Said::NotSetUp);
    let without = told_apart(not_set_up(), || true);
    assert_eq!(without, Said::NoServer);
    assert_eq!(
        serde_json::to_value(Vectors::default().hear(STORE, without)).unwrap(),
        json!({
            "said": {"kind": "no_server"},
            "known": true, "model": null, "remote": null, "press": null,
        })
    );
    // Looking for the model starts a program, so nothing else has it looked for.
    for said in [Said::Off, Said::Stopped, counts(Fill::Idle, 0)] {
        told_apart(said, || panic!("the model was looked for"));
    }
}

#[test]
fn a_store_whose_embedding_server_the_user_stopped_is_told_from_any_other() {
    let vectors = Vectors::default();
    let held = read(&state(told("local", "held", "paused_backend")));
    let model = Some("bge-m3-int8".to_owned());
    assert_eq!(held, Said::Held { model });
    // It is no problem to tell of, and the model keeps its name.
    assert_eq!(
        serde_json::to_value(vectors.hear(STORE, held)).unwrap(),
        json!({
            "said": {"kind": "held"},
            "known": true, "model": "bge-m3-int8", "remote": null, "press": null,
        })
    );
}

#[test]
fn whether_another_computer_makes_them_is_passed_on_as_it_was_said() {
    let vectors = Vectors::default();
    let heard = |said| vectors.hear(STORE, said).remote;
    let mut says = told("http", "in_use", "idle");
    // An earlier CPersona does not say, and one without embeddings says null.
    assert_eq!(heard(read(&state(says.clone()))), None);
    for remote in [Some(true), Some(false), None] {
        says["remote"] = json!(remote);
        assert_eq!(heard(read(&state(says.clone()))), remote);
    }
    // It goes with the model's name, also while the service cannot be asked.
    says["remote"] = json!(true);
    let named = || read(&state(says.clone()));
    assert_eq!(heard(named()), Some(true));
    assert_eq!(heard(Said::Stopped), Some(true));
    let held = || read(&state(told("local", "held", "idle")));
    for without in [
        Said::Off,
        Said::NotSetUp,
        Said::NoServer,
        Said::Silent,
        held(),
    ] {
        assert_eq!(heard(named()), Some(true));
        assert_eq!(heard(without), None);
    }
}

#[test]
fn a_server_that_cannot_be_used_is_told_from_one_that_is_starting_or_waits() {
    for (state_of_it, ok) in [
        ("in_use", true),
        ("starting", true),
        // CPersona has yet to notice that the user started it, or it went without use.
        ("idle", true),
        ("failed", false),
        ("unknown", false),
    ] {
        let said = read(&state(told("local", state_of_it, "paused_backend")));
        let Said::Counts { server_ok, .. } = said else {
            panic!("{said:?}");
        };
        assert_eq!(server_ok, ok, "{state_of_it}");
    }
    // Nothing was wrong yet with one that was not asked, where no fill waits for it.
    for (state_of_it, ok) in [("unknown", true), ("failed", false)] {
        let said = read(&state(told("http", state_of_it, "idle")));
        assert!(
            matches!(said, Said::Counts { server_ok, .. } if server_ok == ok),
            "{state_of_it}"
        );
    }
}

#[test]
fn a_cpersona_that_does_not_tell_is_not_one_that_cannot_be_read() {
    assert_eq!(read(&json!({"memories": {"total": 3}})), Said::Silent);
    let mut unknown = told("http", "in_use", "asleep");
    assert_eq!(read(&state(unknown.clone())), Said::Unreadable);
    unknown["backfill"] = json!(null);
    assert_eq!(read(&state(unknown)), Said::Unreadable);
}

#[test]
fn why_something_failed_does_not_leave_this_process() {
    let answer = Vectors::default().hear(STORE, read(&state(told("http", "failed", "idle"))));
    assert_eq!(
        serde_json::to_value(answer).unwrap(),
        json!({
            "said": {
                "kind": "counts", "repairing": false, "fill": "idle", "server_ok": false,
                "done": 10, "total": 30, "remaining": 20, "failed": 2,
            },
            "known": true, "model": "bge-m3-int8", "remote": null,
            "press": null,
        })
    );
}

#[test]
fn the_service_of_the_store_that_was_named_is_asked() {
    const THEIRS: &str = r#"{"vectors":{"mode":"none","state":"off","repair_busy":false,"backfill":{"state":"disabled","done":0,"total":0,"remaining":0,"failed":0}}}"#;
    let (port, served) = serve_once("t", 200, THEIRS);
    let records = [record_of(1, "t", "/b.db"), record_of(port, "t", STORE)];
    assert_eq!(ask(&records, STORE), Said::Off);
    assert!(
        served
            .join()
            .unwrap()
            .starts_with("GET /api/v1/state HTTP/1.1")
    );
    assert_eq!(ask(&records, "/c.db"), Said::Stopped);
}

#[cfg(unix)]
#[test]
fn a_store_is_asked_in_whichever_spelling_it_is_listed() {
    let dir = std::env::temp_dir().join(format!("cpp-vectors-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let (store, link) = (dir.join("m.db"), dir.join("link.db"));
    std::fs::write(&store, "").unwrap();
    std::os::unix::fs::symlink(&store, &link).unwrap();
    // The service records the file, and an AI app's settings name the link.
    let (port, served) = serve_once("t", 200, "{}");
    let records = [record_of(port, "t", &store.to_string_lossy())];
    assert_eq!(ask(&records, &link.to_string_lossy()), Said::Silent);
    served.join().unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_service_that_cannot_be_read_is_told_from_one_that_does_not_run() {
    assert_eq!(ask(&[ended(STORE)], STORE), Said::Stopped);
    // It has too much to do to read its vectors as well.
    let (port, _) = serve_once("t", 429, r#"{"error":"Ask again."}"#);
    assert_eq!(ask(&[record_of(port, "t", STORE)], STORE), Said::Later);
    let (port, _) = serve_once("t", 500, r#"{"error":"/Users/me/a.db is locked"}"#);
    assert_eq!(ask(&[record_of(port, "t", STORE)], STORE), Said::Unreadable);
    let dir = std::env::temp_dir().join(format!("cpp-vectors-silent-{}", std::process::id()));
    let silent = Standin::new(&dir, STORE, "{}", Stops::Silent);
    assert_eq!(
        ask(std::slice::from_ref(&silent.record), STORE),
        Said::Unreadable
    );
    drop(silent);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_press_asks_for_the_two_repairs_and_no_other() {
    let (port, served) = serve_once("t", 200, r#"{"ok":true,"issues":[]}"#);
    assert_eq!(add(&[record_of(port, "t", STORE)], STORE, WAIT), Ok(()));
    let request = served.join().unwrap();
    assert!(
        request.starts_with("POST /api/v1/repair HTTP/1.1"),
        "{request}"
    );
    let body = request.split_once("\r\n\r\n").unwrap().1;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(body).unwrap(),
        json!({
            "checks": ["null_embedding", "null_episode_embedding"],
            "dry_run": false,
            "continue_backfill": true,
        })
    );
}

#[test]
fn a_repair_is_waited_for_as_long_as_it_may_take() {
    let dir = std::env::temp_dir().join(format!("cpp-vectors-slow-{}", std::process::id()));
    let slow = |wait| {
        let service = Standin::new(&dir, STORE, r#"{"ok":true,"issues":[]}"#, Stops::Late);
        add(std::slice::from_ref(&service.record), STORE, wait)
    };
    assert_eq!(slow(LATE * 20), Ok(()));
    assert_eq!(slow(LATE / 10), Err(Stage::Failed));
    std::fs::remove_dir_all(&dir).unwrap();
    // Enough for a second a record, of which one run embeds up to 10,000.
    assert!(REPAIR_LIMIT >= Duration::from_secs(10_000));
}

#[test]
fn what_a_press_did_not_do_is_told_from_what_it_could_not_begin() {
    const LEFT: &str = r#"{"ok":true,"issues":[{"check":"null_embedding","re_embedded":5000,"remaining":7}],"backfill_queued":false}"#;
    const GOES_ON: &str = r#"{"ok":true,"issues":[{"check":"null_embedding","re_embedded":5000,"remaining":7}],"backfill_queued":true}"#;
    const ALL: &str = r#"{"ok":true,"issues":[{"check":"null_embedding","re_embedded":9,"remaining":0}],"backfill_queued":false}"#;
    const NO: &str = r#"{"ok":false,"error":"no"}"#;
    for (status, says, came) in [
        (200, ALL, Ok(())),
        (200, GOES_ON, Ok(())),
        (200, LEFT, Err(Stage::Failed)),
        (429, NO, Err(Stage::Busy)),
        (502, NO, Err(Stage::Failed)),
        // The answer was lost.
        (200, "", Err(Stage::Failed)),
    ] {
        let (port, _) = serve_once("t", status, says);
        let done = add(&[record_of(port, "t", STORE)], STORE, WAIT);
        assert_eq!(done, came, "{status} {says}");
    }
    assert_eq!(add(&[ended(STORE)], STORE, WAIT), Err(Stage::Failed));
}

#[test]
fn a_store_is_known_to_tell_once_it_told_and_until_its_cpersona_does_not() {
    let vectors = Vectors::default();
    let known = |said| vectors.hear(STORE, said).known;
    assert!(!known(Said::Stopped));
    assert!(!known(Said::Unreadable));
    assert!(known(Said::Off));
    assert!(known(Said::NotSetUp));
    for unsaid in [Said::Stopped, Said::Later, Said::Unreadable] {
        assert!(known(unsaid));
    }
    assert!(!vectors.hear("/b.db", Said::Stopped).known, "another store");
    // An earlier CPersona was put back.
    assert!(!known(Said::Silent));
    assert!(!known(Said::Stopped));
}

#[test]
fn a_store_keeps_the_name_of_its_model_while_it_cannot_be_asked() {
    let vectors = Vectors::default();
    let heard = |said| vectors.hear(STORE, said).model;
    let named = || read(&state(told("http", "in_use", "idle")));
    let bge = Some("bge-m3-int8".to_owned());
    assert_eq!(heard(Said::Stopped), None);
    assert_eq!(heard(named()), bge);
    for unsaid in [Said::Stopped, Said::Later, Said::Unreadable] {
        assert_eq!(heard(unsaid), bge);
    }
    assert_eq!(vectors.hear("/b.db", Said::Stopped).model, None, "another");
    // A configured server that did not say which one it runs.
    let mut unnamed = told("http", "unknown", "idle");
    unnamed["model"] = json!(null);
    assert_eq!(heard(read(&state(unnamed))), None);
    for without in [Said::Off, Said::NotSetUp, Said::Silent] {
        assert_eq!(heard(named()), bge);
        assert_eq!(heard(without), None);
    }
}

#[test]
fn one_press_runs_at_a_time_for_a_store_and_shows_until_it_is_over() {
    let vectors = Vectors::default();
    let shown = |remaining| vectors.hear(STORE, counts(Fill::Idle, remaining)).press;
    vectors.press(STORE, || {
        // Also when every record has its embedding: it is not over.
        assert_eq!(shown(0), Some(Stage::Doing));
        vectors.press(STORE, || panic!("a second press ran beside the first"));
        assert_eq!(shown(20), Some(Stage::Doing), "after a second press");
        vectors.press("/b.db", || Err(Stage::Busy));
        assert!(vectors.any_press());
        Err(Stage::Failed)
    });
    assert_eq!(shown(20), Some(Stage::Failed));
    assert!(
        !vectors.any_press(),
        "both are over, although they are shown"
    );
    let theirs = vectors.hear("/b.db", counts(Fill::Idle, 20));
    assert_eq!(theirs.press, Some(Stage::Busy));
    // The next try takes its place.
    vectors.press(STORE, || {
        assert_eq!(shown(20), Some(Stage::Doing));
        Ok(())
    });
    assert_eq!(shown(20), None);
}

#[test]
fn what_a_press_did_not_do_is_forgotten_once_it_was_done_after_all() {
    let vectors = Vectors::default();
    vectors.press(STORE, || Err(Stage::Failed));
    let shown = |said| vectors.hear(STORE, said).press;
    assert_eq!(shown(Said::Stopped), Some(Stage::Failed));
    assert_eq!(shown(counts(Fill::Idle, 0)), None);
    assert_eq!(shown(counts(Fill::Idle, 1)), None);
}

/// Reads, and has made, the embeddings of a real store through a CPersona given by hand, one
/// whose service tells of them, with a stand-in for its embedding server. HOME names a new
/// folder, as for `live_controls`: `cargo test --lib --no-run`, then
/// `HOME=<a new folder> CPP_LIVE_CPERSONA=<cpersona> <the test program> --ignored --nocapture vectors::tests::live`.
/// Takes over a minute, as the repair is to answer later than any other request may.
#[test]
#[ignore = "needs a CPersona that tells of its embeddings, and a home folder of its own"]
fn live_vectors() {
    use std::io::{Read, Write};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Instant;

    use crate::service::standin::body_length;

    const RECORDS: usize = 200;
    const FAILS: u64 = u64::MAX;

    let home = PathBuf::from(std::env::var_os("HOME").unwrap());
    let launcher = PathBuf::from(std::env::var_os("CPP_LIVE_CPERSONA").unwrap());
    assert_eq!(std::fs::read_dir(&home).unwrap().count(), 0, "a new folder");

    // How many seconds it takes to answer, or that it fails.
    let takes = Arc::new(AtomicU64::new(FAILS));
    let server = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = format!(
        "http://me:a-key@127.0.0.1:{}/embed",
        server.local_addr().unwrap().port()
    );
    let taking = takes.clone();
    thread::spawn(move || {
        for mut client in server.incoming().flatten() {
            let taking = taking.clone();
            thread::spawn(move || {
                loop {
                    let mut head = Vec::new();
                    let mut byte = [0u8; 1];
                    while !head.ends_with(b"\r\n\r\n") {
                        if !matches!(client.read(&mut byte), Ok(1)) {
                            return;
                        }
                        head.push(byte[0]);
                    }
                    let mut body = vec![0u8; body_length(&head)];
                    client.read_exact(&mut body).unwrap();
                    let asked: serde_json::Value =
                        serde_json::from_slice(&body).unwrap_or_default();
                    let texts = asked["texts"].as_array().map_or(0, Vec::len);
                    let seconds = taking.load(Ordering::Relaxed);
                    let status = if seconds == FAILS { 500 } else { 200 };
                    if seconds != FAILS {
                        thread::sleep(Duration::from_secs(seconds));
                    }
                    let said = json!({"embeddings": vec![[1.0, 0.0]; texts]}).to_string();
                    let length = said.len();
                    let _ = write!(
                        client,
                        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {length}\r\n\r\n{said}"
                    );
                }
            });
        }
    });

    let start = |name: &str, settings: &[(&str, &str)]| {
        let store = home.join(name).to_string_lossy().into_owned();
        let started = std::process::Command::new(&launcher)
            .args(["service", "start", &store])
            .env("CPERSONA_DB_PATH", &store)
            .env("CPERSONA_UPDATE_CHECK", "false")
            .envs(settings.iter().copied())
            .status()
            .unwrap();
        assert!(started.success());
        store
    };
    let dir = service::service_dir(&home);
    let said = |store: &str| {
        let said = ask(&service::records(&dir), store);
        println!("{said:?}");
        said
    };

    let without = start("without.db", &[]);
    assert_eq!(said(&without), Said::NotSetUp);

    let store = start(
        "with.db",
        &[
            ("CPERSONA_EMBEDDING_MODE", "http"),
            ("CPERSONA_EMBEDDING_URL", &address),
        ],
    );
    let records = service::records(&dir);
    let ops: Vec<_> = (0..RECORDS)
        .map(|n| json!({"op": "add", "id": format!("n{n}"), "content": format!("note {n} of the test")}))
        .collect();
    for ops in ops.chunks(100) {
        let batch = json!({"agent_id": "test", "ops": ops});
        of_store(&records, &store, |r| service::post(r, "batch", &batch)).unwrap();
    }
    let fill = |said| match said {
        Said::Counts {
            repairing,
            fill,
            remaining,
            ..
        } => (repairing, fill, remaining as usize),
        other => panic!("{other:?}"),
    };
    assert_eq!(fill(said(&store)), (false, Fill::PausedBackend, RECORDS));
    // The fill goes on with it once the server answers, which the row says.
    let added = add(&records, &store, REPAIR_LIMIT);
    println!("a press while the embedding server fails: {added:?}");
    assert_eq!(fill(said(&store)), (false, Fill::PausedBackend, RECORDS));

    takes.store(10, Ordering::Relaxed);
    let began = Instant::now();
    thread::scope(|scope| {
        let first = scope.spawn(|| add(&records, &store, REPAIR_LIMIT));
        thread::sleep(Duration::from_secs(5));
        assert!(fill(said(&store)).0, "the repair runs");
        assert_eq!(add(&records, &store, REPAIR_LIMIT), Err(Stage::Busy));
        assert_eq!(first.join().unwrap(), Ok(()));
    });
    println!("the repair took {:?}", began.elapsed());
    assert!(began.elapsed() > Duration::from_secs(60));
    assert_eq!(fill(said(&store)).2, 0);

    for store in [&without, &store] {
        let mut services = service::records(&dir);
        services.retain(|r| r.serves(store));
        assert!(service::stop(&dir, &services, service::STOP_WAIT));
        assert_eq!(said(store), Said::Stopped);
    }
}
