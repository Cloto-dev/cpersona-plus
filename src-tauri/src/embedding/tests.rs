//! The model's state and its download, against a stand-in for the installed CPersona's
//! Python that answers the command's words from files.

use super::*;

/// What `cpersona embedding install` says before it asks.
const SAYS: &str = "This fetches the embedding model bge-m3-int8 (BAAI/bge-m3 as int8 ONNX, MIT license), 563 MiB, from https://huggingface.co/Xenova/bge-m3 at revision 4de132583038, into /Users/a b/.cembedding/models/bge-m3-int8.";

#[test]
fn an_offer_names_the_host_and_the_size_the_command_says() {
    let offer = Offer::read(SAYS);
    assert_eq!(offer.host.as_deref(), Some("huggingface.co"));
    assert_eq!(offer.total, Some(563 * 1024 * 1024));
    assert_eq!(offer.statement, SAYS);
    // Worded another way, the sentence is all there is to agree to.
    for other in [
        "This fetches 0.6 GB from https://huggingface.co/Xenova/bge-m3.",
        "",
    ] {
        let offer = Offer::read(other);
        assert_eq!((offer.host, offer.total), (None, None), "{other}");
        assert_eq!(offer.statement, other);
    }
}

#[test]
fn a_stopped_download_says_why() {
    for (said, reason) in [
        // What the command says of its own (cpersona/embedding_model.py).
        (
            "The embedding model is not in place: fetching onnx/model_int8.onnx from huggingface.co failed: ConnectError: [Errno 61] Connection refused. What was fetched is kept and the next install continues from it.",
            Reason::Network,
        ),
        (
            "The embedding model is not in place: fetching onnx/model_int8.onnx from cdn.example failed: ConnectError: [Errno 13] Permission denied. What was fetched is kept",
            Reason::Network,
        ),
        (
            "The embedding model is not in place: huggingface.co answered HTTP 503 for tokenizer.json of Xenova/bge-m3 at 4de132583038",
            Reason::Network,
        ),
        // A refusal that comes again however good the connection is.
        (
            "The embedding model is not in place: huggingface.co answered HTTP 404 for tokenizer.json of Xenova/bge-m3 at 4de132583038",
            Reason::Other,
        ),
        (
            "The embedding model is not in place: huggingface.co answered HTTP 403 for tokenizer.json of Xenova/bge-m3 at 4de132583038",
            Reason::Other,
        ),
        (
            "The embedding model is not in place: model.onnx stopped at 12 MiB of 542 MiB; run install again to continue",
            Reason::Network,
        ),
        (
            "The embedding model is not in place: model.onnx did not match its SHA-256 (a206e10e995a…); it was deleted",
            Reason::HashMismatch,
        ),
        // What the system says.
        (
            "The embedding model is not in place: [Errno 28] No space left on device",
            Reason::DiskFull,
        ),
        (
            "The embedding model is not in place: [Errno 13] Permission denied: '/h/.cembedding'",
            Reason::Permission,
        ),
        ("Traceback (most recent call last):", Reason::Other),
    ] {
        assert_eq!(reason_of(said), reason, "{said}");
    }
    let failure = Failure::new(Reason::Network, "proxy http://me:secret@proxy:80 refused");
    assert!(!failure.detail.contains("secret"), "{}", failure.detail);
}

/// What the command answers of a model in `dir`, naming the `files` it finds wrong.
fn said(state: &str, dir: &Path, files: &[&str]) -> serde_json::Value {
    let mut said = serde_json::json!({"state": state, "model": "m", "dir": dir, "more": [1]});
    match state {
        "incomplete" => said["missing"] = files.into(),
        "damaged" => said["damaged"] = files.into(),
        _ => assert!(files.is_empty()),
    }
    said
}

/// A folder of its own for one test, removed when it ends.
struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Folder {
        let dir = std::env::temp_dir().join(format!("cpp-embed-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }

    fn write(&self, name: &str, bytes: &[u8]) {
        std::fs::write(self.0.join(name), bytes).unwrap();
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// What the command found, as it says it.
fn found(state: &str, dir: &Path, files: &[&str]) -> Found {
    serde_json::from_value(said(state, dir, files)).unwrap()
}

#[test]
fn a_file_being_fetched_counts_in_its_own_stead() {
    let f = Folder::new("held");
    let absent = found("absent", &f.0, &[]);
    let nowhere = Meter::new(&absent, &f.0.join("not there"), None);
    assert_eq!(nowhere.held(), 0);
    f.write("done", &[0; 100]);
    f.write("again", &[0; 1000]);
    f.write("again.part", &[0; 10]);
    f.write("first.part", &[0; 1]);
    assert_eq!(absent.received(), 111);

    let of = |total| Meter::new(&absent, &f.0, total).progress();
    let download = |received, total| Progress {
        received,
        total,
        stage: Stage::Download,
    };
    assert_eq!(of(Some(112)), download(111, Some(112)));
    assert_eq!(of(None), download(111, None));
    // The size the command says is rounded, so the files can pass it.
    let verify = Progress {
        received: 110,
        total: Some(110),
        stage: Stage::Verify,
    };
    assert_eq!(of(Some(110)), verify);
}

#[test]
fn a_file_that_is_replaced_counts_only_once_the_new_one_is_in_place() {
    let f = Folder::new("replaced");
    let long_ago = UNIX_EPOCH + Duration::from_secs(1);
    for (state, files, kept) in [
        ("incomplete", &["old", "never"][..], 100),
        ("damaged", &["old"], 100),
        // Which of these stay is not known, so none counts.
        ("outdated", &[], 0),
    ] {
        for (name, len) in [("good", 100), ("old", 1000)] {
            f.write(name, &vec![0; len]);
            let file = std::fs::File::options()
                .write(true)
                .open(f.0.join(name))
                .unwrap();
            file.set_modified(long_ago).unwrap();
        }
        let found = found(state, &f.0, files);
        assert_eq!(found.received(), kept, "{state}");
        let meter = Meter::new(&found, &f.0, Some(kept + 1000));
        let now = || {
            let now = meter.progress();
            (now.received, now.stage)
        };
        assert_eq!(now(), (kept, Stage::Download), "{state}");
        f.write("old.part", &[0; 10]);
        assert_eq!(now(), (kept + 10, Stage::Download), "{state}");
        // The new one is as long as the old one was.
        f.write("old.part", &[0; 1000]);
        std::fs::rename(f.0.join("old.part"), f.0.join("old")).unwrap();
        assert_eq!(now(), (kept + 1000, Stage::Verify), "{state}");
    }
}

#[test]
fn a_screen_is_answered_in_one_flat_object() {
    let answer = Answer {
        found: Found {
            missing: vec!["not shown".into()],
            damaged: vec!["not shown".into()],
            ..Found::none(State::NotSetUp)
        },
        received: 5,
        offer: None,
        verified_at: None,
        running: Some(Progress {
            received: 5,
            total: None,
            stage: Stage::Verify,
        }),
        failure: Some(Failure::new(Reason::DiskFull, "full")),
    };
    assert_eq!(
        serde_json::to_value(answer).unwrap(),
        serde_json::json!({
            "state": "not_set_up", "model": null, "dir": null, "received": 5, "offer": null,
            "verified_at": null,
            "running": {"received": 5, "total": null, "stage": "verify"},
            "failure": {"reason": "disk_full", "detail": "full"},
        })
    );
}

#[test]
fn a_check_of_the_whole_files_is_no_download() {
    let model = Model::default();
    assert!(!model.downloads());
    for (stage, total, downloads) in [
        (Stage::Download, Some(10), true),
        // The command did not say how much it is.
        (Stage::Download, None, true),
        // The command reads what it fetched, and has yet to put it in place.
        (Stage::Verify, Some(10), true),
        (Stage::Verify, None, false),
    ] {
        let progress = Progress {
            received: 10,
            total,
            stage,
        };
        let turn = model.begin(Run {
            found: Found::none(State::Absent),
            offer: None,
            progress,
        });
        assert!(turn.is_some());
        assert_eq!(model.downloads(), downloads, "{stage:?}, {total:?}");
        drop(turn);
        assert!(!model.downloads());
    }
}

#[test]
fn a_run_ends_when_its_turn_is_dropped_and_no_other_begins_before() {
    let model = Model::default();
    let run = || Run {
        found: Found::none(State::Absent),
        offer: None,
        progress: Progress {
            received: 0,
            total: None,
            stage: Stage::Download,
        },
    };
    let turn = model.begin(run());
    assert!(turn.is_some());
    assert!(model.begin(run()).is_none());
    assert!(model.in_progress().is_some());
    drop(turn);
    assert!(model.in_progress().is_none());
    assert!(model.begin(run()).is_some());
}

#[cfg(unix)]
mod with_programs {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::process::Command;
    use std::sync::{RwLockWriteGuard, atomic::AtomicBool, atomic::Ordering};
    use std::time::Instant;

    /// Notes each question it was asked, and answers it from the file named for it, once
    /// that is there (for ten seconds at most). Says 1 MiB before it asks, and runs `fetch`
    /// once agreed to.
    const PYTHON: &str = r#"#!/bin/sh
[ "$1 $2" = "-P -c" ] || exit 9
shift 3
echo "$*" >> "$HOME/asked"
answer() {
  n=0
  until [ -e "$HOME/$1" ]; do
    n=$((n + 1)); [ $n -lt 200 ] || exit 1; sleep 0.05
  done
  cat "$HOME/$1"
}
case "$*" in
"embedding status --json") answer quick ;;
"embedding status --verify --json") answer whole ;;
"embedding install")
  echo "This fetches the model m, 1 MiB, from https://models.example/a/b at revision 1, into there."
  echo "Nothing was fetched." >&2
  exit 2 ;;
"embedding install --yes") cd "$HOME/model" && . "$HOME/fetch" ;;
*) exit 9 ;;
esac
"#;

    struct Installed {
        home: Folder,
        cpersona: Cpersona,
        model: Model,
        _programs: RwLockWriteGuard<'static, ()>,
    }

    impl Installed {
        fn new(name: &str, quick: &str) -> Installed {
            let programs = provision::starts_programs();
            let home = Folder::new(name);
            std::fs::create_dir(home.0.join("model")).unwrap();
            home.write("python", PYTHON.as_bytes());
            let python = home.0.join("python");
            std::fs::set_permissions(&python, std::fs::Permissions::from_mode(0o755)).unwrap();
            let cpersona = Cpersona {
                python,
                env: vec![
                    ("HOME".into(), home.0.clone().into()),
                    ("PATH".into(), "/bin:/usr/bin".into()),
                ],
            };
            let installed = Installed {
                home,
                cpersona,
                model: Model::default(),
                _programs: programs,
            };
            installed.says("quick", quick);
            installed
        }

        fn says(&self, question: &str, state: &str) {
            self.says_of(question, state, &[]);
        }

        /// The same, naming the files it finds wrong. The answer is there all at once.
        fn says_of(&self, question: &str, state: &str, files: &[&str]) {
            let said = said(state, &self.home.0.join("model"), files);
            self.home.write("answer", said.to_string().as_bytes());
            std::fs::rename(self.home.0.join("answer"), self.home.0.join(question)).unwrap();
        }

        /// A file of `len` bytes in the model's folder.
        fn holds(&self, name: &str, len: usize) {
            self.home.write(&format!("model/{name}"), &vec![0; len]);
        }

        /// What the command does once agreed to, as shell lines run in the model's folder.
        fn fetches(&self, lines: &str) {
            self.home.write("fetch", lines.as_bytes());
        }

        fn status(&self, verify: bool) -> Answer {
            self.model.status(Some(&self.cpersona), verify).unwrap()
        }

        /// Fetches, and leaves a file `seen-<bytes>` in the home for each report.
        fn install(&self) -> (Result<Answer, Failure>, Vec<Progress>) {
            let mut told = Vec::new();
            let done = self.model.install(Some(&self.cpersona), &mut |p| {
                self.home.write(&format!("seen-{}", p.received), b"");
                told.push(p.clone());
            });
            (done, told)
        }

        /// Fetches two files of half the size each, `a` in two parts, and is ready then. Each
        /// amount stays until it was reported, for ten seconds at most.
        fn fetches_a_and_b(&self) {
            self.fetches(&format!(
                "add() {{ head -c $1 /dev/zero >> $2; }}
                 seen() {{
                   n=0
                   until [ -e \"$HOME/seen-$1\" ]; do
                     n=$((n + 1)); [ $n -lt 200 ] || exit 1; sleep 0.05
                   done
                 }}
                 seen 0
                 add 262144 a.part; seen 262144; add 262144 a.part; mv a.part a
                 add 100 b.part; seen 524388; add 524188 b.part; seen 1048576; mv b.part b
                 printf '%s' '{}' > \"$HOME/quick\"",
                said("ready", &self.home.0.join("model"), &[])
            ));
        }

        /// Runs a download that does not end by itself, and stops it once `look` has seen
        /// the answer that tells of `received` bytes.
        fn during(&self, received: u64, look: impl FnOnce(Answer)) {
            let stopped = AtomicBool::new(false);
            let started = Instant::now();
            std::thread::scope(|scope| {
                let running = scope.spawn(|| {
                    let done = self.install().0;
                    assert!(stopped.load(Ordering::SeqCst), "ended by itself: {done:?}");
                    done
                });
                let answer = loop {
                    assert!(started.elapsed() < Duration::from_secs(20), "never ran");
                    match self.model.in_progress() {
                        Some(answer) if answer.received == received => break answer,
                        _ => std::thread::sleep(Duration::from_millis(20)),
                    }
                };
                look(answer);
                stopped.store(true, Ordering::SeqCst);
                self.model.program.stop();
                assert!(running.join().unwrap().is_err());
            });
            assert!(started.elapsed() < Duration::from_secs(25));
        }

        /// The questions asked since the last time, in order.
        fn asked(&self) -> Vec<String> {
            let file = self.home.0.join("asked");
            let asked = std::fs::read_to_string(&file).unwrap_or_default();
            let _ = std::fs::remove_file(&file);
            asked.lines().map(str::to_string).collect()
        }
    }

    const QUICK: &str = "embedding status --json";
    const WHOLE: &str = "embedding status --verify --json";
    const SAY: &str = "embedding install";
    const FETCH: &str = "embedding install --yes";

    #[test]
    fn nothing_is_offered_where_there_is_no_command() {
        let i = Installed::new("none", "unavailable");
        i.home.write("quick", br#"{"state": "unavailable"}"#);
        let answer = i.status(true);
        assert_eq!(answer.found, Found::none(State::Unavailable));
        assert_eq!((answer.offer, answer.received), (None, 0));
        assert!(i.install().0.is_err());
        assert_eq!(i.asked(), [QUICK, QUICK]);

        let answer = i.model.status(None, true).unwrap();
        assert_eq!(answer.found, Found::none(State::NotSetUp));
        assert_eq!(answer.offer, None);
        assert!(i.model.install(None, &mut |_| {}).is_err());
        assert_eq!(i.asked(), [""; 0]);
    }

    #[test]
    fn asking_downloads_nothing_and_offers_a_model_that_is_not_ready() {
        let i = Installed::new("offer", "absent");
        std::fs::write(i.home.0.join("model/a.part"), [0; 7]).unwrap();
        for state in ["absent", "outdated", "incomplete"] {
            i.says("quick", state);
            // There is nothing whole to read, so nothing is.
            let answer = i.status(true);
            assert_eq!(answer.received, 7);
            let offer = answer.offer.unwrap();
            assert_eq!(offer.host.as_deref(), Some("models.example"));
            assert_eq!(offer.total, Some(1 << 20));
            assert_eq!(i.asked(), [QUICK, SAY], "{state}");
        }
        i.says("quick", "ready");
        let answer = i.status(false);
        assert_eq!((answer.offer, answer.verified_at), (None, None));
        assert_eq!(i.asked(), [QUICK]);
    }

    #[test]
    fn an_answer_that_is_not_one_is_an_error_with_what_was_said() {
        let i = Installed::new("odd", "melted");
        let failure = i.model.status(Some(&i.cpersona), false).unwrap_err();
        assert!(failure.detail.contains("melted"), "{failure:?}");
        i.home.write("quick", b"");
        std::fs::write(&i.cpersona.python, "#!/bin/sh\necho broken >&2\nexit 1\n").unwrap();
        let failure = i.model.status(Some(&i.cpersona), false).unwrap_err();
        assert_eq!(failure.detail, "broken");
    }

    #[test]
    fn damage_a_whole_check_found_stands_until_one_finds_none() {
        let i = Installed::new("damage", "ready");
        i.says("whole", "damaged");
        let answer = i.status(true);
        assert_eq!(answer.found.state, State::Damaged);
        assert!(answer.offer.is_some());
        assert_eq!(i.asked(), [QUICK, WHOLE, SAY]);
        // The sizes still match, which is all the quick answer reads.
        let answer = i.status(false);
        assert_eq!(answer.found.state, State::Damaged);
        assert_eq!(answer.verified_at, None);
        assert_eq!(i.asked(), [QUICK, SAY]);

        // A download that stops does not mend it, and says why it stopped.
        i.fetches("echo '[Errno 28] No space left on device' >&2; exit 1");
        assert!(i.install().0.is_err());
        let answer = i.status(false);
        assert_eq!(answer.found.state, State::Damaged);
        assert_eq!(answer.failure.unwrap().reason, Reason::DiskFull);

        i.says("whole", "ready");
        let before = now();
        let answer = i.status(true);
        assert_eq!(answer.found.state, State::Ready);
        assert!(answer.verified_at.unwrap() >= before);
        assert_eq!(answer.failure, None);
        assert_eq!(i.status(false).verified_at, answer.verified_at);
    }

    #[test]
    fn a_download_reports_real_bytes_and_ends_verified() {
        let i = Installed::new("fetch", "absent");
        i.fetches_a_and_b();
        let (done, told) = i.install();
        assert_eq!(i.asked(), [QUICK, SAY, FETCH, QUICK]);
        let answer = done.unwrap();
        assert_eq!(answer.found.state, State::Ready);
        assert!(answer.verified_at.is_some());
        assert_eq!((answer.running, answer.failure), (None, None));
        // A report can also fall in the middle of a write; none goes back.
        assert!(told.is_sorted_by_key(|p| p.received), "{told:?}");
        for p in &told {
            assert_eq!(p.total, Some(1 << 20));
            assert_eq!(p.stage == Stage::Verify, p.received == 1 << 20, "{p:?}");
        }
    }

    #[test]
    fn a_download_over_the_files_of_another_version_counts_only_what_is_new() {
        let i = Installed::new("renew", "outdated");
        i.holds("a", 1 << 19);
        i.holds("b", 1 << 19);
        i.fetches_a_and_b();
        let (done, told) = i.install();
        assert_eq!((told[0].received, told[0].stage), (0, Stage::Download));
        assert_eq!(done.unwrap().found.state, State::Ready);
        assert!(told.is_sorted_by_key(|p| p.received), "{told:?}");
        for p in &told {
            assert_eq!(p.stage == Stage::Verify, p.received == 1 << 20, "{p:?}");
        }
    }

    #[test]
    fn a_damaged_model_is_damaged_while_it_is_fetched_again() {
        let i = Installed::new("mend", "ready");
        i.holds("a", 100);
        i.holds("b", 100);
        i.says_of("whole", "damaged", &["b"]);
        let found = i.status(true).found;
        assert_eq!(found.state, State::Damaged);
        i.fetches("head -c 7 /dev/zero > b.part; exec sleep 30");
        i.during(107, |answer| {
            assert_eq!(answer.found, found);
            assert_eq!(answer.offer.unwrap().total, Some(1 << 20));
        });
        assert_eq!(i.status(false).found, found);

        // Once the app was started again, only the sizes are known to match, and what was
        // fetched of the new file is no part of the model.
        let later = Model::default().status(Some(&i.cpersona), false).unwrap();
        assert_eq!(later.found.state, State::Ready);
        assert_eq!((later.verified_at, later.received), (None, 200));
    }

    #[test]
    fn a_run_that_is_about_to_begin_is_waited_for() {
        for (verify, stage) in [(false, Stage::Download), (true, Stage::Verify)] {
            let i = Installed::new("gap", if verify { "ready" } else { "absent" });
            i.fetches("answer go");
            if verify {
                // Damage found before is what holds until this check has ended.
                i.says("whole", "damaged");
                i.status(true);
                std::fs::remove_file(i.home.0.join("whole")).unwrap();
                i.asked();
            }
            let quick = i.home.0.join("quick");
            let kept = i.home.0.join("kept");
            std::fs::rename(&quick, &kept).unwrap();
            let asked = || std::fs::read_to_string(i.home.0.join("asked")).unwrap_or_default();
            std::thread::scope(|scope| {
                let run = scope.spawn(|| match verify {
                    true => i.model.status(Some(&i.cpersona), true),
                    false => i.install().0,
                });
                // The run has asked the command for the state, and has no answer yet.
                let started = Instant::now();
                while asked().is_empty() {
                    assert!(started.elapsed() < Duration::from_secs(10), "never asked");
                    std::thread::sleep(Duration::from_millis(10));
                }
                let answer = scope.spawn(|| i.status(false));
                std::thread::sleep(Duration::from_millis(300));
                std::fs::rename(&kept, &quick).unwrap();
                let answer = answer.join().unwrap();
                assert_eq!(answer.running.map(|p| p.stage), Some(stage));
                assert_eq!(answer.found.state == State::Damaged, verify);
                assert!(answer.offer.is_some());
                i.says("whole", "ready");
                i.home.write("go", b"");
                run.join().unwrap().unwrap();
            });
        }
    }

    #[test]
    fn a_failure_is_told_until_a_download_succeeds() {
        let i = Installed::new("failure", "absent");
        i.fetches("echo 'm answered HTTP 503 for x' >&2; exit 1");
        let failure = i.install().0.unwrap_err();
        assert_eq!(failure.reason, Reason::Network);
        assert_eq!(i.status(false).failure, Some(failure));
        i.fetches("true");
        i.install().0.unwrap();
        assert_eq!(i.status(false).failure, None);
    }

    #[test]
    fn there_is_one_run_at_a_time_and_it_can_be_stopped() {
        let i = Installed::new("one", "absent");
        i.fetches("head -c 1000 /dev/zero > a.part; exec sleep 30");
        i.during(1000, |answer| {
            assert_eq!(i.asked(), [QUICK, SAY, FETCH]);
            assert!(i.model.downloads());
            assert_eq!(answer.running.as_ref().unwrap().stage, Stage::Download);
            assert_eq!(i.status(false), answer);
            assert_eq!(i.status(true), answer);
            assert_eq!(i.install().0.unwrap_err().reason, Reason::Busy);
            // None of the three asked the command anything.
            assert_eq!(i.asked(), [""; 0]);
        });
        // What was fetched stays, and another download can begin.
        assert_eq!(i.status(false).received, 1000);
        i.fetches("true");
        i.install().0.unwrap();
        // None can once the app ends, also where it was asked for before that.
        i.asked();
        i.model.program.end();
        assert!(i.install().0.is_err());
        assert_eq!(i.asked(), [QUICK, SAY]);
    }

    /// Needs a `python3`, as nothing else can tell what the guard does.
    #[test]
    fn a_cpersona_without_the_command_is_not_started() {
        let _programs = provision::starts_programs();
        let f = Folder::new("guard");
        std::fs::create_dir(f.0.join("cpersona")).unwrap();
        f.write("cpersona/__init__.py", b"");
        f.write(
            "cpersona/entry.py",
            b"import sys\ndef run(): print('started', *sys.argv[1:])\n",
        );
        let run = || {
            let out = Command::new("python3")
                .args(["-c", COMMAND, "embedding", "status"])
                .env("PYTHONPATH", &f.0)
                .env("PYTHONDONTWRITEBYTECODE", "1")
                .output()
                .expect("this test needs python3");
            String::from_utf8(out.stdout).unwrap()
        };
        let found: Found = serde_json::from_str(&run()).unwrap();
        assert_eq!(found, Found::none(State::Unavailable));
        f.write("cpersona/embedding_model.py", b"");
        assert_eq!(run(), "started embedding status\n");
    }

    /// Against a real CPersona that has the command, in a temporary home and with no way
    /// to the network. Run it by hand with that CPersona's Python:
    /// `CPP_CPERSONA_PYTHON=... cargo test embedding -- --ignored --nocapture`.
    #[test]
    #[ignore = "needs an installed CPersona with the embedding command"]
    fn live() {
        let _programs = provision::starts_programs();
        let python = std::env::var_os("CPP_CPERSONA_PYTHON").expect("CPP_CPERSONA_PYTHON");
        let home = Folder::new("live");
        let nowhere = "http://127.0.0.1:9";
        let inherited: Vec<(OsString, OsString)> = vec![
            ("HOME".into(), home.0.clone().into()),
            ("PATH".into(), "/bin:/usr/bin".into()),
            ("HTTPS_PROXY".into(), nowhere.into()),
            ("HTTP_PROXY".into(), nowhere.into()),
        ];
        let cpersona = Cpersona {
            python: python.into(),
            env: provision::command_env(&inherited),
        };
        let model = Model::default();
        let status = |verify| model.status(Some(&cpersona), verify).unwrap();
        let answer = status(false);
        println!("{}", serde_json::to_string_pretty(&answer).unwrap());
        assert_eq!(answer.found.state, State::Absent);
        let dir = answer.found.dir.unwrap();
        assert!(dir.starts_with(&home.0), "{dir:?}");
        let offer = answer.offer.unwrap();
        assert_eq!(offer.host.as_deref(), Some("huggingface.co"));
        assert!(offer.total.is_some_and(|total| total > 500 << 20));

        let failure = model.install(Some(&cpersona), &mut |_| {}).unwrap_err();
        println!("{failure:?}");
        assert_eq!(failure.reason, Reason::Network);
        assert_eq!(status(false).failure, Some(failure));

        // Files of the right size that hold nothing, with the record of an agreement.
        let made = Command::new(&cpersona.python)
            .args([
                "-P",
                "-c",
                "import json, os\nfrom cpersona import embedding_model as m\nos.makedirs(m.model_dir(), exist_ok=True)\nfor f in m.FILES:\n    open(os.path.join(m.model_dir(), f.name), 'wb').truncate(f.size)\njson.dump(m._agreement(), open(m.record_path(), 'w'))",
            ])
            .env("HOME", &home.0)
            .status()
            .unwrap();
        assert!(made.success());
        let answer = status(false);
        assert_eq!(answer.found.state, State::Ready);
        assert!(answer.received.abs_diff(offer.total.unwrap()) < 1 << 20);
        let answer = status(true);
        assert_eq!(answer.found.state, State::Damaged);
        assert_eq!(answer.found.damaged.len(), 3);
        assert!(answer.received < 1 << 20, "every file is fetched again");
        assert_eq!(status(false).found.state, State::Damaged);
    }
}
