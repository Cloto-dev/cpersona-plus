//! A setup against a stand-in for uv and Python that writes the files the real
//! ones would, so a setup can be stopped at every step and run again.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::io::Write as _;
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};

use super::*;

/// How a stop at a step unwinds: like a crash, it runs no code of the setup's own
/// after that point. `resume_unwind` does not print a panic message.
struct Stopped;

/// How the app's end stops a program part way: the setup goes on, and is told that it failed.
struct Ended;

const PACKAGES: [&str; 5] = ["anyio", "cpersona", "httpx", "numpy", "pyjwt"];

/// What a stand-in uv does when asked to fail.
#[derive(Default)]
struct Fake {
    calls: RefCell<Vec<Call>>,
    steps: Cell<usize>,
    stop_at: Cell<Option<usize>>,
    /// The step at which the app ends: the program that runs then is stopped, and none is
    /// started after it.
    end_at: Cell<Option<usize>>,
    ended: Cell<bool>,
    in_program: Cell<bool>,
    /// The CPersona version the stand-in sync installs.
    installs: RefCell<String>,
    python_fails: RefCell<Option<String>>,
    sync_fails: RefCell<Option<String>>,
    launcher_fails: Cell<bool>,
    no_size_line: Cell<bool>,
    dry_run: RefCell<Option<Vec<u8>>>,
    in_use: RefCell<Vec<PathBuf>>,
    /// A file removed when the setup reaches the step of this name.
    remove_at: RefCell<Option<(&'static str, PathBuf)>>,
    /// Each check's home folder, and whether it was an empty folder when the
    /// check ran.
    homes: RefCell<Vec<(PathBuf, bool)>>,
    /// What the environment said of who manages it when its Python last started.
    managed_by: RefCell<Option<String>>,
}

fn env_of<'c>(call: &'c Call, name: &str) -> Option<&'c Path> {
    call.env
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| Path::new(v))
}

fn after<'c>(call: &'c Call, flag: &str) -> Option<&'c OsString> {
    let at = call.args.iter().position(|a| a == flag)?;
    call.args.get(at + 1)
}

fn ok(stdout: &str) -> io::Result<Output> {
    Ok(Output {
        success: true,
        stdout: stdout.as_bytes().to_vec(),
        stderr: String::new(),
    })
}

fn fails(stderr: &str) -> io::Result<Output> {
    Ok(Output {
        success: false,
        stdout: Vec::new(),
        stderr: stderr.to_string(),
    })
}

const TRUNCATED: &str = "error: Failed to install cpython-3.13.18-macos-aarch64-none
  cause: Failed to extract archive: cpython-3.13.18-install_only_stripped.tar.gz
  cause: unexpected end of file";

const ARCHIVE: usize = 4096;

impl Fake {
    fn new(installs: &str) -> Fake {
        let fake = Fake::default();
        *fake.installs.borrow_mut() = installs.to_string();
        fake
    }

    fn uv_calls(&self) -> usize {
        self.calls
            .borrow()
            .iter()
            .filter(|c| c.program.ends_with("uv"))
            .count()
    }

    fn python(
        &self,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        self.step("uv python");
        if let Some(stderr) = self.python_fails.borrow().clone() {
            return fails(&stderr);
        }
        let version = call.args[2].to_str().unwrap();
        let cache = env_of(call, "UV_PYTHON_CACHE_DIR").unwrap();
        let install = env_of(call, "UV_PYTHON_INSTALL_DIR").unwrap();
        let archive = cache.join("d48c41b0e-cpython.tar.gz");
        match fs::read(&archive) {
            // uv reuses an archive in its cache without checking it again.
            Ok(bytes) if bytes.len() != ARCHIVE => return fails(TRUNCATED),
            Ok(_) => {}
            Err(_) => {
                if !self.no_size_line.get() {
                    line("Downloading cpython-3.13.18-macos-aarch64-none (download) (4.0KiB)");
                }
                let temp = cache.join("tmp1").join("download");
                fs::create_dir_all(temp.parent().unwrap())?;
                for written in 1..=4 {
                    fs::write(&temp, vec![0u8; written * ARCHIVE / 4])?;
                    tick();
                }
                fs::rename(&temp, &archive)?;
                line(" Downloaded cpython-3.13.18-macos-aarch64-none (download)");
            }
        }
        line("Extracting cpython-3.13.18-macos-aarch64-none (extract) (4.0KiB)");
        tick();
        let bin = install.join(format!("cpython-{version}")).join("bin");
        fs::create_dir_all(&bin)?;
        fs::write(bin.join("python"), b"python")?;
        self.step("uv python unpacked");
        ok("")
    }

    fn sync(&self, call: &Call, tick: &mut dyn FnMut()) -> io::Result<Output> {
        let project = PathBuf::from(after(call, "--project").unwrap());
        let python = after(call, "--python")
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();
        if call.args.iter().any(|a| a == "--dry-run") {
            self.step("uv dry run");
            if let Some(json) = self.dry_run.borrow().clone() {
                return ok(&String::from_utf8(json).unwrap());
            }
            let changes: Vec<_> = PACKAGES
                .iter()
                .map(|n| serde_json::json!({"name": n, "version": "1", "action": "installed"}))
                .collect();
            let json =
                serde_json::json!({"schema": {"version": "preview"}, "sync": {"changes": changes}});
            return ok(&json.to_string());
        }
        self.step("uv sync");
        if let Some(stderr) = self.sync_fails.borrow().clone() {
            return fails(&stderr);
        }
        // uv finds the release's Python only where the setup says it is.
        let found = env_of(call, "UV_PYTHON_INSTALL_DIR")
            .is_some_and(|dir| dir.join(format!("cpython-{python}/bin/python")).is_file());
        if !found {
            return fails(
                "error: No interpreter found for Python 3.13.18 in managed installations",
            );
        }
        let pypi = env_of(call, "UV_CACHE_DIR").unwrap().join("wheels-v8/pypi");
        for (i, name) in PACKAGES.iter().enumerate() {
            let dir = pypi.join(name);
            fs::create_dir_all(&dir)?;
            fs::write(dir.join(format!("{name}.lock")), b"")?;
            tick();
            fs::write(dir.join(format!("{name}.http")), b"")?;
            // uv ends before the tick that would have seen the last package.
            if i + 1 < PACKAGES.len() {
                tick();
            }
            if i == 2 {
                self.step("uv sync halfway");
            }
        }
        let venv = project.join(".venv");
        let version = format!("version={}", self.installs.borrow());
        fs::create_dir_all(venv.join("lib/numpy"))?;
        fs::write(venv.join("lib/numpy/__init__.py"), b"")?;
        fs::create_dir_all(venv.join("bin"))?;
        fs::write(venv.join("bin/python"), &version)?;
        fs::create_dir_all(venv.join("Scripts"))?;
        fs::write(venv.join("Scripts/python.exe"), &version)?;
        // uv's launcher is a program that holds its Python's path as it is.
        let mut launcher = b"MZ\x90\0\xff".to_vec();
        launcher.extend_from_slice(b"launcher for <");
        launcher.extend_from_slice(
            venv.join("Scripts/python.exe")
                .as_os_str()
                .as_encoded_bytes(),
        );
        launcher.extend_from_slice(b">\0\xfe");
        fs::write(venv.join("Scripts/cpersona.exe"), launcher)?;
        ok("")
    }

    /// The environment's Python, asked for its CPersona version.
    fn import(&self, call: &Call) -> io::Result<Output> {
        self.step("import");
        let venv = call.program.parent().unwrap().parent().unwrap();
        // CPersona reads who manages it once, as it starts.
        self.managed_by
            .replace(fs::read_to_string(venv.join("cpersona-managed-by")).ok());
        let python = fs::read_to_string(&call.program).unwrap_or_default();
        match python.strip_prefix("version=") {
            Some(version) if venv.join("lib/numpy/__init__.py").is_file() => {
                ok(&format!("{version}\n"))
            }
            _ => fails("ModuleNotFoundError: No module named 'numpy'"),
        }
    }

    /// A launcher, started as an AI app starts it.
    fn launch(&self, call: &Call) -> io::Result<Output> {
        self.step("launch");
        if self.launcher_fails.get() {
            return fails("Fatal Python error: init_fs_encoding");
        }
        match started_by(&fs::read(&call.program)?) {
            Some(release) if venv_python(&release).is_some() => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let mode = fs::metadata(&call.program)?.permissions().mode();
                    if mode & 0o111 == 0 {
                        return Err(io::Error::from(io::ErrorKind::PermissionDenied));
                    }
                }
                ok("No local services recorded.\n")
            }
            _ => fails("cannot start"),
        }
    }

    fn program(
        &self,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        self.calls.borrow_mut().push(call.clone());
        let first = call.args.first().and_then(|a| a.to_str());
        if !call.program.ends_with("uv") {
            let home = env_of(call, "HOME").unwrap().to_path_buf();
            let fresh = fs::read_dir(&home).is_ok_and(|mut files| files.next().is_none());
            self.homes.borrow_mut().push((home, fresh));
        }
        if call.program.ends_with("uv") {
            match first {
                Some("python") => self.python(call, line, tick),
                Some("sync") => self.sync(call, tick),
                _ => panic!("an unexpected uv call: {call:?}"),
            }
        } else if first == Some("-I") {
            self.import(call)
        } else {
            self.launch(call)
        }
    }
}

impl System for Fake {
    fn run(
        &self,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        if self.ended.get() {
            return Err(io::Error::other("the app ends"));
        }
        self.in_program.set(true);
        let out = catch_unwind(AssertUnwindSafe(|| self.program(call, line, tick)));
        self.in_program.set(false);
        match out {
            Ok(out) => out,
            Err(payload) if payload.is::<Ended>() => fails(""),
            Err(payload) => resume_unwind(payload),
        }
    }

    fn in_use(&self, dir: &Path) -> bool {
        self.in_use.borrow().iter().any(|d| d == dir)
    }

    fn step(&self, at: &str) {
        if let Some((name, path)) = self.remove_at.borrow().as_ref()
            && *name == at
        {
            fs::remove_file(path).unwrap();
        }
        let n = self.steps.get() + 1;
        self.steps.set(n);
        if self.stop_at.get() == Some(n) {
            resume_unwind(Box::new(Stopped));
        }
        if self.end_at.get() == Some(n) {
            self.ended.set(true);
            if self.in_program.get() {
                resume_unwind(Box::new(Ended));
            }
        }
    }
}

/// The release folder a launcher starts, read from what it runs rather than from
/// its mark line: on macOS and Linux the quoted Python after `exec`, on Windows the
/// Python after the stand-in's own words.
fn started_by(launcher: &[u8]) -> Option<PathBuf> {
    let text = String::from_utf8_lossy(launcher);
    let python = match text.split("launcher for <").nth(1) {
        Some(rest) => rest.split('>').next()?,
        None => text.split("exec '").nth(1)?.split("' -P").next()?,
    };
    Some(
        Path::new(python)
            .parent()?
            .parent()?
            .parent()?
            .to_path_buf(),
    )
}

fn venv_python(release: &Path) -> Option<String> {
    fs::read_to_string(release.join(".venv/bin/python")).ok()
}

/// Tests that start real programs hold this alone; tests that take the setup lock
/// share it. A program started in another thread holds a copy of every open file
/// from the moment it is created until it starts running, the setup lock's among
/// them, and a lock is let go of only when its last copy closes. So a setup that
/// ends just as another thread starts a program keeps the lock for that moment,
/// and a test that runs the next setup at once would find it busy.
static PROGRAMS: std::sync::RwLock<()> = std::sync::RwLock::new(());

pub(crate) fn starts_programs() -> std::sync::RwLockWriteGuard<'static, ()> {
    PROGRAMS.write().unwrap_or_else(|e| e.into_inner())
}

struct Fixture {
    root: PathBuf,
    uv: PathBuf,
    layout: Layout,
    env: Vec<(OsString, OsString)>,
    _locks: Option<std::sync::RwLockReadGuard<'static, ()>>,
}

impl Fixture {
    fn new(name: &str, os: Os) -> Fixture {
        let locks = PROGRAMS.read().unwrap_or_else(|e| e.into_inner());
        let mut f = Fixture::bare(name, os);
        f._locks = Some(locks);
        f
    }

    /// A fixture for a test that starts programs and takes no setup lock.
    fn bare(name: &str, os: Os) -> Fixture {
        let root = std::env::temp_dir().join(format!("cpp-prov-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let uv = root.join("uv");
        fs::write(&uv, b"uv").unwrap();
        let layout = Layout::new(root.join("app"), os);
        let env = vec![
            ("PATH".into(), "/usr/bin".into()),
            ("HOME".into(), "/home/someone".into()),
        ];
        Fixture {
            root,
            uv,
            layout,
            env,
            _locks: None,
        }
    }

    fn setup<'a>(&'a self, sys: &'a dyn System, wanted: &'a Wanted) -> Setup<'a> {
        Setup {
            sys,
            layout: &self.layout,
            wanted,
            uv: &self.uv,
            env: &self.env,
        }
    }

    fn run(&self, fake: &Fake, wanted: &Wanted) -> Result<State, Failure> {
        self.setup(fake, wanted).run(false, &mut |_| {})
    }

    /// Runs a setup that stops at step `n`; true if it stopped there.
    fn stopped_at(&self, fake: &Fake, wanted: &Wanted, n: usize) -> bool {
        fake.steps.set(0);
        fake.stop_at.set(Some(n));
        let result = catch_unwind(AssertUnwindSafe(|| self.run(fake, wanted)));
        fake.stop_at.set(None);
        match result {
            Err(payload) => {
                assert!(payload.is::<Stopped>(), "a real panic");
                true
            }
            Ok(done) => {
                done.unwrap();
                false
            }
        }
    }

    fn state(&self, fake: &Fake, wanted: &Wanted) -> State {
        self.setup(fake, wanted).state()
    }

    fn finished(&self, fake: &Fake, wanted: &Wanted) -> bool {
        self.setup(fake, wanted).installed().is_some()
    }

    fn package(&self, fake: &Fake, wanted: &Wanted) -> Option<(PathBuf, String)> {
        self.setup(fake, wanted).package()
    }

    /// The release folders, by name.
    fn releases(&self) -> Vec<String> {
        self.layout.releases().into_iter().map(|r| r.name).collect()
    }

    fn release(&self, name: &str) -> PathBuf {
        self.layout.runtime().join(name)
    }

    /// The release the launcher starts, if it is a finished one.
    fn started(&self) -> Option<String> {
        let release = started_by(&fs::read(self.layout.launcher()).ok()?)?;
        if !release.join("ready.json").is_file() {
            return None;
        }
        Some(release.file_name()?.to_string_lossy().into_owned())
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn wanted(cpersona: &str, lock: &str) -> Wanted {
    Wanted {
        cpersona: cpersona.to_string(),
        python: "3.13.18".to_string(),
        fingerprint: format!("lock {lock}"),
    }
}

/// Every file under `dir` with its contents.
fn snapshot(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut queue = vec![dir.to_path_buf()];
    while let Some(d) = queue.pop() {
        for entry in fs::read_dir(&d).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                queue.push(path);
            } else {
                out.insert(path.clone(), fs::read(&path).unwrap());
            }
        }
    }
    out
}

fn ready(version: &str) -> State {
    State::Ready {
        version: version.to_string(),
        launcher_current: true,
    }
}

#[test]
fn a_first_setup_installs_checks_and_points_the_launcher_at_the_new_release() {
    let f = Fixture::new("first", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    assert_eq!(f.state(&fake, &w), State::NotSetUp);
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b1")));
    let named = fake.managed_by.borrow().clone();
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
    assert_eq!(
        named.as_deref().and_then(|text| text.strip_suffix('\n')),
        config["productName"].as_str(),
        "the name people know the app by is there before CPersona first starts"
    );
    assert_eq!(f.releases(), ["2.7.0b1-1"]);
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"));
    let written: Ready =
        serde_json::from_slice(&fs::read(f.release("2.7.0b1-1").join("ready.json")).unwrap())
            .unwrap();
    assert_eq!(
        (
            written.cpersona.as_str(),
            written.python.as_str(),
            written.fingerprint.as_str()
        ),
        ("2.7.0b1", "3.13.18", "lock a")
    );
    assert!(f.release("2.7.0b1-1").join("uv.lock").is_file());
    assert!(
        !f.layout.cache().exists(),
        "the downloads are removed once it works"
    );
    assert!(!f.layout.staged_launcher().exists());
    assert_eq!(f.state(&fake, &w), ready("2.7.0b1"));
    // A second run finds the release ready and downloads nothing.
    fake.calls.borrow_mut().clear();
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b1")));
    assert_eq!(fake.uv_calls(), 0);
    assert_eq!(f.releases(), ["2.7.0b1-1"]);
}

#[test]
fn the_installed_python_is_the_one_a_finished_setup_left_the_launcher_starting() {
    let f = Fixture::new("python", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    let python = |f: &Fixture| f.setup(&fake, &w).python();
    assert_eq!(python(&f), None);
    f.run(&fake, &w).unwrap();
    let release = f.release("2.7.0b1-1");
    assert_eq!(python(&f), Some(release.join(".venv/bin/python")));
    fs::remove_file(release.join("ready.json")).unwrap();
    assert_eq!(python(&f), None, "the release was never finished");
    fs::write(release.join("ready.json"), b"{}").unwrap();
    fs::remove_file(f.layout.launcher()).unwrap();
    assert_eq!(python(&f), None, "AI apps start nothing");
}

#[test]
fn each_stage_reports_real_amounts_and_says_so_when_it_has_none() {
    let f = Fixture::new("progress", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let mut seen = Vec::new();
    f.setup(&fake, &wanted("2.7.0b1", "a"))
        .run(false, &mut |p| seen.push(p.clone()))
        .unwrap();
    let of =
        |stage: Stage| -> Vec<&Progress> { seen.iter().filter(|p| p.stage == stage).collect() };
    let python = of(Stage::Python);
    assert_eq!(python.first(), Some(&&Progress::unknown(Stage::Python)));
    let bytes: Vec<u64> = python.iter().filter_map(|p| p.done).collect();
    assert!(bytes.len() >= 3, "{python:?}");
    assert!(bytes.windows(2).all(|w| w[0] <= w[1]), "{bytes:?}");
    assert_eq!(bytes.last(), Some(&(ARCHIVE as u64)));
    assert!(
        python
            .iter()
            .all(|p| p.total.is_none() || p.total == Some(ARCHIVE as u64))
    );
    // Unpacking has no amount.
    assert_eq!(python.last(), Some(&&Progress::unknown(Stage::Python)));
    let packages = of(Stage::Packages);
    let counts: Vec<u64> = packages.iter().map(|p| p.done.unwrap()).collect();
    assert_eq!(counts.first(), Some(&0));
    assert_eq!(counts.last(), Some(&(PACKAGES.len() as u64)));
    assert!(counts.windows(2).all(|w| w[0] < w[1]), "{counts:?}");
    assert!(
        packages
            .iter()
            .all(|p| p.total == Some(5) && p.unit == Some(Unit::Packages))
    );
    assert!(
        of(Stage::Launcher)
            .iter()
            .all(|p| p.done.is_none() && p.total.is_none())
    );
    let order: Vec<Stage> = seen.iter().map(|p| p.stage).collect();
    let first_packages = order.iter().position(|s| *s == Stage::Packages).unwrap();
    assert!(order[..first_packages].iter().all(|s| *s == Stage::Python));

    // Without uv's size line and without a dry run it can read: no amounts.
    drop(f);
    let f = Fixture::new("progress-unknown", Os::Unix);
    fake.no_size_line.set(true);
    *fake.dry_run.borrow_mut() = Some(b"{\"schema\":{\"version\":\"v2\"}}".to_vec());
    let mut seen = Vec::new();
    f.setup(&fake, &wanted("2.7.0b1", "a"))
        .run(false, &mut |p| seen.push(p.clone()))
        .unwrap();
    assert!(!seen.is_empty());
    assert!(
        seen.iter()
            .all(|p| p.done.is_none() && p.total.is_none() && p.unit.is_none()),
        "{seen:?}"
    );
}

/// Stops a setup at each of its steps in turn, checking `invariant` after each
/// stop, then runs it to the end; returns how many steps there were.
fn stop_everywhere(
    name: &str,
    os: Os,
    before: &dyn Fn(&Fixture, &Fake),
    w: &Wanted,
    invariant: &dyn Fn(&Fixture, &Fake, usize),
) -> usize {
    let mut n = 1;
    loop {
        let f = Fixture::new(&format!("{name}-{n}"), os);
        let fake = Fake::new(&w.cpersona);
        before(&f, &fake);
        if !f.stopped_at(&fake, w, n) {
            return n - 1;
        }
        invariant(&f, &fake, n);
        // Run again, as the next start of the app would.
        fake.calls.borrow_mut().clear();
        assert_eq!(
            f.run(&fake, w),
            Ok(ready(&w.cpersona)),
            "after a stop at step {n}"
        );
        assert_eq!(
            f.state(&fake, w),
            ready(&w.cpersona),
            "after a stop at step {n}"
        );
        n += 1;
    }
}

#[test]
fn a_first_setup_stopped_at_any_step_leaves_no_launcher_or_one_that_starts_a_finished_release() {
    for os in [Os::Unix, Os::Windows] {
        let w = wanted("2.7.0b1", "a");
        let steps = stop_everywhere("first-stop", os, &|_, _| {}, &w, &|f, fake, n| {
            let launcher = f.layout.launcher().exists();
            assert!(
                !launcher || f.started().is_some(),
                "{os:?}, step {n}: a launcher to an unfinished release"
            );
            match f.state(fake, &w) {
                State::NotSetUp | State::Ready { .. } => {}
                other => panic!("{os:?}, step {n}: {other:?}"),
            }
            // A stop after the release was finished needs no download to finish.
            if f.layout.releases().iter().any(|r| r.ready().is_some()) {
                fake.calls.borrow_mut().clear();
                f.run(fake, &w).unwrap();
                assert_eq!(fake.uv_calls(), 0, "{os:?}, step {n}");
            }
        });
        assert!(steps >= 8, "{os:?}: {steps} steps");
    }
}

#[test]
fn an_upgrade_stopped_at_any_step_leaves_the_old_release_whole_and_started() {
    for os in [Os::Unix, Os::Windows] {
        let old = wanted("2.7.0b1", "a");
        let new = wanted("2.7.0b2", "b");
        let install_old = |f: &Fixture, _: &Fake| {
            f.run(&Fake::new("2.7.0b1"), &old).unwrap();
        };
        let steps = stop_everywhere("upgrade-stop", os, &install_old, &new, &|f, fake, n| {
            let old_dir = f.release("2.7.0b1-1");
            let started = f.started();
            // Windows alone has a moment with no launcher, between moving the
            // running one aside and placing the new one.
            if os == Os::Unix || f.layout.launcher().exists() {
                assert!(
                    matches!(started.as_deref(), Some("2.7.0b1-1" | "2.7.0b2-1")),
                    "{os:?}, step {n}: {started:?}"
                );
            }
            // The old release is the one before, so it is kept whole either way.
            assert_eq!(
                venv_python(&old_dir).as_deref(),
                Some("version=2.7.0b1"),
                "{os:?}, step {n}"
            );
            assert!(old_dir.join("ready.json").is_file(), "{os:?}, step {n}");
            let _ = fake;
        });
        assert!(steps >= 8, "{os:?}: {steps} steps");
    }
}

#[test]
fn a_setup_the_apps_end_stops_at_any_step_is_put_right_by_the_next_start() {
    let (old, new) = (wanted("2.7.0b1", "a"), wanted("2.7.0b2", "b"));
    // What was set up before, what is there once the next start is done, and how many steps
    // there are to end at, at least.
    for (before, there, least) in [
        (None, &["2.7.0b2-1"][..], 14),
        (Some(&old), &["2.7.0b1-1", "2.7.0b2-1"], 14),
        // It checks the release that is there, and builds none when it is let.
        (Some(&new), &["2.7.0b2-1"], 3),
    ] {
        for os in [Os::Unix, Os::Windows] {
            let mut n = 1;
            loop {
                let f = Fixture::new(&format!("ended-{n}"), os);
                if let Some(before) = before {
                    f.run(&Fake::new(&before.cpersona), before).unwrap();
                }
                let fake = Fake::new("2.7.0b2");
                fake.end_at.set(Some(n));
                let done = f.run(&fake, &new);
                if !fake.ended.get() {
                    break;
                }
                let at = format!("{before:?}, {os:?}, step {n}: {done:?}");
                // AI apps start what they did, or the new release once it was checked.
                let started = f.started();
                assert_eq!(f.layout.launcher().exists(), started.is_some(), "{at}");
                assert!(started.is_some() || before.is_none(), "{at}");
                assert!(!f.layout.staged_launcher().exists(), "{at}");
                let homes = fs::read_dir(f.layout.checks()).map_or(0, Iterator::count);
                assert_eq!(homes, 0, "{at}");

                let next = Fake::new("2.7.0b2");
                let built = f.release("2.7.0b2-1").join("ready.json").exists();
                assert_eq!(f.run(&next, &new), Ok(ready("2.7.0b2")), "{at}");
                assert_eq!(f.state(&next, &new), ready("2.7.0b2"), "{at}");
                assert_eq!(next.uv_calls() == 0, built, "{at}");
                assert_eq!(f.releases(), there, "{at}");
                assert!(!f.layout.cache().exists(), "{at}");
                n += 1;
            }
            assert!(n > least, "{before:?}, {os:?}: {n} steps");
        }
    }
}

#[test]
fn an_upgrade_builds_beside_the_old_release_and_keeps_only_the_one_before() {
    let f = Fixture::new("upgrade", Os::Unix);
    f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap();
    let first = snapshot(&f.release("2.7.0b1-1"));
    f.run(&Fake::new("2.7.0b2"), &wanted("2.7.0b2", "b"))
        .unwrap();
    assert_eq!(f.releases(), ["2.7.0b1-1", "2.7.0b2-1"]);
    assert_eq!(
        snapshot(&f.release("2.7.0b1-1")),
        first,
        "the old release is not edited"
    );
    assert_eq!(f.started().as_deref(), Some("2.7.0b2-1"));
    let second = snapshot(&f.release("2.7.0b2-1"));
    // A lock that changes without CPersona's version is another release too.
    f.run(&Fake::new("2.7.0b2"), &wanted("2.7.0b2", "c"))
        .unwrap();
    assert_eq!(f.releases(), ["2.7.0b2-1", "2.7.0b2-2"]);
    assert_eq!(snapshot(&f.release("2.7.0b2-1")), second);
    assert_eq!(f.started().as_deref(), Some("2.7.0b2-2"));
}

#[test]
fn a_release_a_running_program_was_started_from_is_kept() {
    let f = Fixture::new("in-use", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    f.run(&fake, &wanted("2.7.0b1", "a")).unwrap();
    f.run(&fake, &wanted("2.7.0b1", "b")).unwrap();
    fake.in_use.borrow_mut().push(f.release("2.7.0b1-1"));
    f.run(&fake, &wanted("2.7.0b1", "c")).unwrap();
    assert_eq!(f.releases(), ["2.7.0b1-1", "2.7.0b1-2", "2.7.0b1-3"]);
    fake.in_use.borrow_mut().clear();
    f.run(&fake, &wanted("2.7.0b1", "d")).unwrap();
    assert_eq!(f.releases(), ["2.7.0b1-3", "2.7.0b1-4"]);
}

#[test]
fn a_damaged_release_is_replaced_by_a_new_one_not_repaired_in_place() {
    let f = Fixture::new("repair", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    f.run(&fake, &w).unwrap();
    let numpy = f.release("2.7.0b1-1").join(".venv/lib/numpy");
    fs::remove_dir_all(&numpy).unwrap();
    assert_eq!(
        f.state(&fake, &w),
        State::Damaged {
            reason: Damage::DoesNotStart
        }
    );
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b1")));
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-2"));
    assert!(!numpy.exists(), "the damaged release was not edited");
    assert_eq!(f.state(&fake, &w), ready("2.7.0b1"));
}

#[test]
fn a_setup_is_finished_only_while_the_launcher_names_a_finished_release() {
    let f = Fixture::new("finished", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    assert!(!f.finished(&fake, &w), "nothing is there");
    f.run(&fake, &w).unwrap();
    fake.calls.borrow_mut().clear();
    assert!(f.finished(&fake, &w));
    // Another version set up by another copy of the app is a finished setup too.
    let another = wanted("2.7.0b2", "b");
    assert!(f.finished(&fake, &another));
    let installed = f.setup(&fake, &another).installed();
    assert_eq!(installed.as_deref(), Some("2.7.0b1"));

    let ready_file = f.release("2.7.0b1-1").join("ready.json");
    let kept = fs::read(&ready_file).unwrap();
    fs::remove_file(&ready_file).unwrap();
    assert!(!f.finished(&fake, &w), "the release was not finished");
    fs::write(&ready_file, kept).unwrap();

    let launcher = f.layout.launcher();
    fs::write(&launcher, b"#!/bin/sh\nexec something-else\n").unwrap();
    assert!(!f.finished(&fake, &w), "the launcher starts something else");
    fs::remove_file(&launcher).unwrap();
    assert!(!f.finished(&fake, &w), "there is no launcher");
    assert!(fake.calls.borrow().is_empty(), "no program is run to tell");
}

#[test]
fn the_package_is_the_one_of_the_finished_release_the_launcher_starts() {
    for (os, lib) in [
        (Os::Unix, ".venv/lib/python3.13"),
        (Os::Windows, ".venv/Lib"),
    ] {
        let f = Fixture::new("package", os);
        let fake = Fake::new("2.7.0b1");
        let w = wanted("2.7.0b1", "a");
        assert_eq!(f.package(&fake, &w), None, "nothing is there");
        f.run(&fake, &w).unwrap();
        let of = |release: &str| f.release(release).join(lib).join("site-packages/cpersona");
        assert_eq!(f.package(&fake, &w), None, "the release has no package");
        fs::create_dir_all(of("2.7.0b1-1")).unwrap();
        // Another release's is not taken, nor one of the same that was never finished.
        fs::create_dir_all(of("2.7.0b1-2")).unwrap();
        let found = Some((of("2.7.0b1-1"), "2.7.0b1".to_owned()));
        assert_eq!(f.package(&fake, &w), found);
        fs::remove_file(f.release("2.7.0b1-1").join("ready.json")).unwrap();
        assert_eq!(f.package(&fake, &w), None, "the release was not finished");
    }
}

#[test]
fn the_state_tells_each_way_a_setup_can_be() {
    let f = Fixture::new("states", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    assert_eq!(f.state(&fake, &w), State::NotSetUp);
    f.run(&fake, &w).unwrap();
    let launcher = f.layout.launcher();
    let release = f.release("2.7.0b1-1");
    let good = fs::read(&launcher).unwrap();
    let damaged = |reason| State::Damaged { reason };

    // The same CPersona with another lock, and another CPersona.
    assert_eq!(
        f.state(&fake, &wanted("2.7.0b1", "other")),
        State::OtherVersion {
            installed: "2.7.0b1".into(),
            wanted: "2.7.0b1".into(),
            newer: false
        }
    );
    assert_eq!(
        f.state(&fake, &wanted("2.7.0b2", "b")),
        State::OtherVersion {
            installed: "2.7.0b1".into(),
            wanted: "2.7.0b2".into(),
            newer: false
        }
    );

    // A launcher an older app wrote, which still starts the release.
    let older = String::from_utf8(good.clone())
        .unwrap()
        .replace("# Starts", "# Runs");
    fs::write(&launcher, &older).unwrap();
    assert_eq!(
        f.state(&fake, &w),
        State::Ready {
            version: "2.7.0b1".into(),
            launcher_current: false
        }
    );
    fake.calls.borrow_mut().clear();
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b1")));
    assert_eq!(
        fake.uv_calls(),
        0,
        "rewriting the launcher downloads nothing"
    );
    assert_eq!(fs::read(&launcher).unwrap(), good);

    fs::write(&launcher, b"#!/bin/sh\nexec something-else\n").unwrap();
    assert_eq!(f.state(&fake, &w), damaged(Damage::UnknownLauncher));
    fs::write(
        &launcher,
        String::from_utf8(good.clone())
            .unwrap()
            .replace("2.7.0b1-1\n", "2.7.0b1-9\n"),
    )
    .unwrap();
    assert_eq!(f.state(&fake, &w), damaged(Damage::UnknownLauncher));
    fs::write(&launcher, &good).unwrap();

    fake.launcher_fails.set(true);
    assert_eq!(f.state(&fake, &w), damaged(Damage::LauncherFails));
    fake.launcher_fails.set(false);

    let python = release.join(".venv/bin/python");
    fs::write(&python, b"version=2.7.1").unwrap();
    assert_eq!(f.state(&fake, &w), damaged(Damage::Changed));
    fs::write(&python, b"version=2.7.0b1").unwrap();

    let ready_file = release.join("ready.json");
    let kept = fs::read(&ready_file).unwrap();
    fs::remove_file(&ready_file).unwrap();
    assert_eq!(f.state(&fake, &w), damaged(Damage::Incomplete));
    fs::write(&ready_file, kept).unwrap();

    assert_eq!(f.state(&fake, &w), ready("2.7.0b1"));
    fs::remove_file(&launcher).unwrap();
    assert_eq!(f.state(&fake, &w), State::NotSetUp);
}

#[test]
fn a_second_setup_while_one_holds_the_lock_is_refused() {
    let f = Fixture::new("busy", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    fs::create_dir_all(f.layout.runtime()).unwrap();
    let held = File::create(f.layout.lock_file()).unwrap();
    held.lock().unwrap();
    let before = std::time::Instant::now();
    let failure = f.run(&fake, &wanted("2.7.0b1", "a")).unwrap_err();
    assert_eq!(
        (failure.stage, failure.reason),
        (Stage::Python, Reason::Busy)
    );
    let waited = before.elapsed();
    assert!(waited < std::time::Duration::from_secs(10), "{waited:?}");
    assert!(f.releases().is_empty());
    assert!(fake.calls.borrow().is_empty());
    drop(held);
    assert_eq!(f.run(&fake, &wanted("2.7.0b1", "a")), Ok(ready("2.7.0b1")));
}

/// A program that is just being started has a copy of each open file until it runs, the lock of
/// a setup that ended meanwhile among them.
#[test]
fn a_setup_that_ended_does_not_keep_the_next_one_from_running() {
    let f = Fixture::new("not-busy", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    fs::create_dir_all(f.layout.runtime()).unwrap();
    let lock = File::create(f.layout.lock_file()).unwrap();
    lock.lock().unwrap();
    let copy = lock.try_clone().unwrap();
    drop(lock);
    let started = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(100));
        drop(copy);
    });
    assert_eq!(f.run(&fake, &wanted("2.7.0b1", "a")), Ok(ready("2.7.0b1")));
    started.join().unwrap();
}

#[test]
fn a_python_archive_damaged_in_the_cache_is_dropped_so_the_next_try_works() {
    let f = Fixture::new("bad-archive", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    fs::create_dir_all(f.layout.python_cache()).unwrap();
    fs::write(
        f.layout.python_cache().join("d48c41b0e-cpython.tar.gz"),
        b"cut short",
    )
    .unwrap();
    let failure = f.run(&fake, &w).unwrap_err();
    assert_eq!(
        (failure.stage, failure.reason),
        (Stage::Python, Reason::HashMismatch)
    );
    assert!(
        failure.detail.contains("unexpected end of file"),
        "{}",
        failure.detail
    );
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b1")));
}

#[test]
fn a_failure_names_its_stage_and_reason_and_leaves_the_launcher_as_it_was() {
    let f = Fixture::new("failures", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    f.run(&fake, &wanted("2.7.0b1", "a")).unwrap();
    let before = fs::read(f.layout.launcher()).unwrap();
    let w = wanted("2.7.0b2", "b");
    let failure = |fake: &Fake| f.run(fake, &w).unwrap_err();

    *fake.python_fails.borrow_mut() = Some(
        "error: x\n  cause: tcp connect error\n  cause: Connection refused (os error 61)".into(),
    );
    let python = failure(&fake);
    assert_eq!(
        (python.stage, python.reason),
        (Stage::Python, Reason::Network)
    );
    assert!(python.detail.contains("Connection refused"));
    *fake.python_fails.borrow_mut() = None;

    *fake.sync_fails.borrow_mut() = Some(
        "error: Failed to download `idna==3.10`\n  cause: Hash mismatch for `idna==3.10`".into(),
    );
    let packages = failure(&fake);
    assert_eq!(
        (packages.stage, packages.reason),
        (Stage::Packages, Reason::HashMismatch)
    );
    *fake.sync_fails.borrow_mut() = None;

    // It installed, but reports another version than the one asked for.
    *fake.installs.borrow_mut() = "2.7.0b1".into();
    let check = failure(&fake);
    assert_eq!(
        (check.stage, check.reason),
        (Stage::Launcher, Reason::DoesNotStart)
    );
    *fake.installs.borrow_mut() = "2.7.0b2".into();

    fake.launcher_fails.set(true);
    let launch = failure(&fake);
    assert_eq!(
        (launch.stage, launch.reason),
        (Stage::Launcher, Reason::DoesNotStart)
    );
    assert!(!f.layout.staged_launcher().exists());
    fake.launcher_fails.set(false);

    assert_eq!(
        fs::read(f.layout.launcher()).unwrap(),
        before,
        "the old launcher stays"
    );
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"));

    fs::remove_file(&f.uv).unwrap();
    let missing = failure(&fake);
    assert_eq!(
        (missing.stage, missing.reason),
        (Stage::Python, Reason::InstallerMissing)
    );
    fs::write(&f.uv, b"uv").unwrap();
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b2")));
}

#[test]
fn on_windows_the_old_launcher_is_moved_aside_and_removed_once_free() {
    let f = Fixture::new("windows", Os::Windows);
    f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap();
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"));
    f.run(&Fake::new("2.7.0b2"), &wanted("2.7.0b2", "b"))
        .unwrap();
    assert_eq!(f.started().as_deref(), Some("2.7.0b2-1"));
    let bin: Vec<String> = fs::read_dir(f.layout.bin())
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(bin, ["cpersona.exe"]);
    assert_eq!(
        f.state(&Fake::new("2.7.0b2"), &wanted("2.7.0b2", "b")),
        ready("2.7.0b2")
    );
}

#[test]
fn on_windows_a_switch_that_fails_puts_the_old_launcher_back() {
    let f = Fixture::new("windows-undo", Os::Windows);
    let old = wanted("2.7.0b1", "a");
    f.run(&Fake::new("2.7.0b1"), &old).unwrap();
    let fake = Fake::new("2.7.0b2");
    // The new launcher cannot be moved into place once the old one is aside.
    *fake.remove_at.borrow_mut() = Some(("moved aside", f.layout.staged_launcher()));
    let failure = f.run(&fake, &wanted("2.7.0b2", "b")).unwrap_err();
    assert_eq!(failure.stage, Stage::Launcher, "{failure:?}");
    let bin: Vec<String> = fs::read_dir(f.layout.bin())
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(bin, ["cpersona.exe"]);
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"));
    assert_eq!(f.state(&Fake::new("2.7.0b1"), &old), ready("2.7.0b1"));
}

#[test]
fn an_older_app_does_not_move_cpersona_back_unless_asked_to() {
    let f = Fixture::new("move-back", Os::Unix);
    let old = wanted("2.7.0b1", "a");
    let new = wanted("2.8.0", "b");
    f.run(&Fake::new("2.7.0b1"), &old).unwrap();
    f.run(&Fake::new("2.8.0"), &new).unwrap();
    // The older app, opened again, finds the newer CPersona.
    let fake = Fake::new("2.7.0b1");
    assert_eq!(
        f.state(&fake, &old),
        State::OtherVersion {
            installed: "2.8.0".into(),
            wanted: "2.7.0b1".into(),
            newer: true
        }
    );
    let app = f.root.join("app");
    let kept = snapshot(&app);
    fake.calls.borrow_mut().clear();
    let refused = f.setup(&fake, &old).run(false, &mut |_| {}).unwrap_err();
    assert_eq!(
        (refused.stage, refused.reason),
        (Stage::Python, Reason::NewerInstalled)
    );
    assert!(refused.detail.contains("2.8.0"), "{}", refused.detail);
    assert!(fake.calls.borrow().is_empty(), "nothing was run");
    assert_eq!(snapshot(&app), kept, "nothing was changed");
    assert_eq!(f.started().as_deref(), Some("2.8.0-1"));

    // Asked to, it moves back to the release kept as the one before.
    assert_eq!(
        f.setup(&fake, &old).run(true, &mut |_| {}),
        Ok(ready("2.7.0b1"))
    );
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"));
    assert_eq!(fake.uv_calls(), 0);

    // The newer app is not held back by an older CPersona.
    let fake = Fake::new("2.8.0");
    assert_eq!(
        f.state(&fake, &new),
        State::OtherVersion {
            installed: "2.7.0b1".into(),
            wanted: "2.8.0".into(),
            newer: false
        }
    );
    assert_eq!(f.run(&fake, &new), Ok(ready("2.8.0")));
    assert_eq!(f.started().as_deref(), Some("2.8.0-1"));
}

#[test]
fn an_older_app_does_not_move_cpersona_back_when_the_launcher_does_not_tell_its_version() {
    let old = wanted("2.7.0b1", "a");
    let new = wanted("2.8.0", "b");
    let unknown = State::Damaged {
        reason: Damage::UnknownLauncher,
    };
    type Damages = fn(&Fixture);
    let cases: [(&str, Os, State, Damages); 11] = [
        ("gone", Os::Unix, State::NotSetUp, |f| {
            fs::remove_file(f.layout.launcher()).unwrap();
        }),
        ("not-ours", Os::Unix, unknown.clone(), |f| {
            fs::write(f.layout.launcher(), b"#!/bin/sh\nexec something-else\n").unwrap();
        }),
        // On Windows the launcher is told by the release's own copy of it.
        ("no-copy", Os::Windows, unknown.clone(), |f| {
            fs::remove_file(f.release("2.8.0-1").join(".venv/Scripts/cpersona.exe")).unwrap();
        }),
        // The launcher is whole, but the release it names is gone, alone or with
        // every other one. (The lock file is made again by any setup.)
        ("no-folder", Os::Unix, unknown.clone(), |f| {
            fs::remove_dir_all(f.release("2.8.0-1")).unwrap();
        }),
        ("no-runtime", Os::Unix, unknown.clone(), |f| {
            fs::remove_dir_all(f.layout.runtime()).unwrap();
            fs::create_dir_all(f.layout.runtime()).unwrap();
            fs::write(f.layout.lock_file(), b"").unwrap();
        }),
        ("no-folder-windows", Os::Windows, unknown.clone(), |f| {
            fs::remove_dir_all(f.release("2.8.0-1")).unwrap();
        }),
        ("no-runtime-windows", Os::Windows, unknown.clone(), |f| {
            fs::remove_dir_all(f.layout.runtime()).unwrap();
            fs::create_dir_all(f.layout.runtime()).unwrap();
            fs::write(f.layout.lock_file(), b"").unwrap();
        }),
        // Neither the launcher nor the release's record can be read, as after a
        // power cut that left both empty. That there is a record is enough.
        ("gone-empty-record", Os::Unix, State::NotSetUp, |f| {
            fs::remove_file(f.layout.launcher()).unwrap();
            fs::write(f.release("2.8.0-1").join("ready.json"), b"").unwrap();
        }),
        ("both-empty", Os::Unix, unknown.clone(), |f| {
            fs::write(f.layout.launcher(), b"").unwrap();
            fs::write(f.release("2.8.0-1").join("ready.json"), b"").unwrap();
        }),
        ("no-copy-empty-record", Os::Windows, unknown, |f| {
            fs::remove_file(f.release("2.8.0-1").join(".venv/Scripts/cpersona.exe")).unwrap();
            fs::write(f.release("2.8.0-1").join("ready.json"), b"").unwrap();
        }),
        // The launcher names the release, but the release's record is cut short.
        (
            "no-record",
            Os::Unix,
            State::Damaged {
                reason: Damage::Incomplete,
            },
            |f| fs::write(f.release("2.8.0-1").join("ready.json"), b"{").unwrap(),
        ),
    ];
    for (name, os, state, damages) in cases {
        let f = Fixture::new(&format!("move-back-{name}"), os);
        f.run(&Fake::new("2.7.0b1"), &old).unwrap();
        f.run(&Fake::new("2.8.0"), &new).unwrap();
        damages(&f);
        let record = f.release("2.8.0-1").join("ready.json");
        let recorded = record.is_file();
        let fake = Fake::new("2.7.0b1");
        assert_eq!(f.state(&fake, &old), state, "{name}");
        let app = f.root.join("app");
        let kept = snapshot(&app);
        fake.calls.borrow_mut().clear();
        let refused = f.run(&fake, &old).expect_err(name);
        assert_eq!(
            (refused.stage, refused.reason),
            (Stage::Python, Reason::NewerInstalled),
            "{name}"
        );
        assert!(refused.detail.contains("2.8.0"), "{}", refused.detail);
        assert!(fake.calls.borrow().is_empty(), "{name}: nothing was run");
        assert_eq!(snapshot(&app), kept, "{name}: nothing was changed");

        // Asked to, it moves back; the launcher then tells its version again, so
        // the newer release beside it holds nothing back.
        assert_eq!(
            f.setup(&fake, &old).run(true, &mut |_| {}),
            Ok(ready("2.7.0b1")),
            "{name}"
        );
        assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"), "{name}");
        assert_eq!(
            record.is_file(),
            recorded,
            "{name}: it is kept if it was there"
        );
        assert_eq!(f.run(&fake, &old), Ok(ready("2.7.0b1")), "{name}");
        fs::write(f.release("2.7.0b1-1").join("ready.json"), b"{").unwrap();
        assert_eq!(f.run(&fake, &old), Ok(ready("2.7.0b1")), "{name}");
        assert_eq!(f.started().as_deref(), Some("2.7.0b1-2"), "{name}");
    }
}

#[test]
fn a_repair_that_fails_does_not_hide_the_newer_cpersona_from_an_older_app() {
    let f = Fixture::new("repair-fails", Os::Unix);
    let new = wanted("2.8.0", "b");
    f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap();
    let fake = Fake::new("2.8.0");
    f.run(&fake, &new).unwrap();
    fs::remove_file(f.layout.launcher()).unwrap();
    fs::write(f.release("2.8.0-1").join("ready.json"), b"").unwrap();
    // The newer app cannot use the release without its record, so it builds
    // another, and the download fails.
    *fake.sync_fails.borrow_mut() = Some("error: tcp connect error".into());
    f.run(&fake, &new).unwrap_err();
    // The first one is still what shows that AI apps ran 2.8.0.
    let refused = f
        .run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap_err();
    assert_eq!(refused.reason, Reason::NewerInstalled, "{refused:?}");
    assert!(!f.layout.launcher().exists());

    *fake.sync_fails.borrow_mut() = None;
    assert_eq!(f.run(&fake, &new), Ok(ready("2.8.0")));
}

#[test]
fn a_newer_cpersona_that_was_never_finished_does_not_stop_an_older_app() {
    let f = Fixture::new("newer-unfinished", Os::Unix);
    let fake = Fake::new("2.8.0");
    *fake.sync_fails.borrow_mut() = Some("error: tcp connect error".into());
    f.run(&fake, &wanted("2.8.0", "b")).unwrap_err();
    assert_eq!(f.releases(), ["2.8.0-1"]);
    // No AI app was ever given it: there has been no launcher.
    assert_eq!(
        f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a")),
        Ok(ready("2.7.0b1"))
    );
    assert_eq!(f.started().as_deref(), Some("2.7.0b1-1"));
}

#[test]
fn tries_that_fail_one_after_another_leave_at_most_one_unfinished_release() {
    let f = Fixture::new("failed-tries", Os::Unix);
    f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap();
    let fake = Fake::new("2.7.0b2");
    let w = wanted("2.7.0b2", "b");
    *fake.sync_fails.borrow_mut() =
        Some("error: Failed to install\n  cause: No space left on device (os error 28)".into());
    let unfinished = || -> Vec<String> {
        f.layout
            .releases()
            .into_iter()
            .filter(|r| r.ready().is_none())
            .map(|r| r.name)
            .collect()
    };
    for _ in 0..3 {
        let failure = f.run(&fake, &w).unwrap_err();
        assert_eq!(
            (failure.stage, failure.reason),
            (Stage::Packages, Reason::DiskFull)
        );
        assert_eq!(unfinished().len(), 1, "{:?}", f.releases());
    }
    // One a running program was started from stays.
    let held = f.release(&unfinished()[0]);
    fake.in_use.borrow_mut().push(held.clone());
    f.run(&fake, &w).unwrap_err();
    assert_eq!(unfinished().len(), 2, "{:?}", f.releases());
    assert!(held.is_dir());
    fake.in_use.borrow_mut().clear();

    *fake.sync_fails.borrow_mut() = None;
    assert_eq!(f.run(&fake, &w), Ok(ready("2.7.0b2")));
    assert!(unfinished().is_empty(), "{:?}", f.releases());
    assert_eq!(f.releases().len(), 2, "{:?}", f.releases());
    assert_eq!(f.started().as_deref(), Some(f.releases()[1].as_str()));
}

#[test]
fn an_unfinished_release_the_launcher_starts_is_not_swept_away() {
    let f = Fixture::new("unfinished-active", Os::Unix);
    let w = wanted("2.7.0b1", "a");
    f.run(&Fake::new("2.7.0b1"), &w).unwrap();
    fs::remove_file(f.release("2.7.0b1-1").join("ready.json")).unwrap();
    let fake = Fake::new("2.7.0b2");
    *fake.sync_fails.borrow_mut() = Some("error: tcp connect error".into());
    f.run(&fake, &wanted("2.7.0b2", "b")).unwrap_err();
    assert!(f.release("2.7.0b1-1").join(".venv").is_dir());
    assert_eq!(
        f.state(&fake, &w),
        State::Damaged {
            reason: Damage::Incomplete
        }
    );
}

/// Sets when `release` was finished, as its `ready.json` tells it.
fn finished_at(release: &Path, at: u64) {
    let file = release.join("ready.json");
    let mut ready: Ready = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    ready.finished_at = at;
    fs::write(&file, serde_json::to_vec(&ready).unwrap()).unwrap();
}

#[test]
fn the_release_kept_as_the_one_before_is_the_one_the_launcher_left() {
    let f = Fixture::new("one-before", Os::Unix);
    f.run(&Fake::new("2.9.0"), &wanted("2.9.0", "a")).unwrap();
    // A later release that was finished but whose launcher did not start, so the
    // launcher stayed where it was.
    let fake = Fake::new("2.9.5");
    fake.launcher_fails.set(true);
    f.run(&fake, &wanted("2.9.5", "b")).unwrap_err();
    assert_eq!(f.started().as_deref(), Some("2.9.0-1"));
    finished_at(&f.release("2.9.0-1"), 1_000);
    finished_at(&f.release("2.9.5-1"), 2_000);
    // By name, 2.9.5-1 also sorts after both others.
    f.run(&Fake::new("2.10.0"), &wanted("2.10.0", "c")).unwrap();
    assert_eq!(f.started().as_deref(), Some("2.10.0-1"));
    assert_eq!(f.releases(), ["2.10.0-1", "2.9.0-1"]);
}

#[test]
fn a_run_that_leaves_the_launcher_where_it_was_removes_no_finished_release() {
    let f = Fixture::new("no-move", Os::Unix);
    f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap();
    f.run(&Fake::new("2.7.0b2"), &wanted("2.7.0b2", "b"))
        .unwrap();
    let fake = Fake::new("2.7.0b3");
    fake.launcher_fails.set(true);
    f.run(&fake, &wanted("2.7.0b3", "c")).unwrap_err();
    let all = ["2.7.0b1-1", "2.7.0b2-1", "2.7.0b3-1"];
    assert_eq!(f.releases(), all);
    // The app that set 2.7.0b2 up runs again: the launcher stays, so the one it
    // left before (2.7.0b1-1) cannot be told from the others and all stay.
    assert_eq!(
        f.run(&Fake::new("2.7.0b2"), &wanted("2.7.0b2", "b")),
        Ok(ready("2.7.0b2"))
    );
    assert_eq!(f.releases(), all);
}

#[test]
fn each_check_runs_in_a_new_home_inside_the_apps_own_folder() {
    let f = Fixture::new("check-home", Os::Unix);
    let fake = Fake::new("2.7.0b1");
    let w = wanted("2.7.0b1", "a");
    f.run(&fake, &w).unwrap();
    assert_eq!(f.state(&fake, &w), ready("2.7.0b1"));
    let homes = fake.homes.borrow().clone();
    assert!(homes.len() >= 4, "{homes:?}");
    let checks = f.layout.checks();
    for (home, fresh) in &homes {
        assert!(home.starts_with(&checks), "{home:?}");
        assert!(fresh, "{home:?} was not a new, empty folder");
        assert!(!home.exists(), "{home:?} was left behind");
    }
    let distinct: BTreeMap<_, _> = homes.iter().cloned().collect();
    assert_eq!(distinct.len(), homes.len(), "a home was used twice");

    // A home that cannot be made stops the check before it runs.
    fs::remove_dir_all(&checks).unwrap();
    fs::write(&checks, b"").unwrap();
    fake.calls.borrow_mut().clear();
    assert_eq!(
        f.state(&fake, &w),
        State::Damaged {
            reason: Damage::DoesNotStart
        }
    );
    assert!(fake.calls.borrow().is_empty(), "a check ran without a home");
    fs::remove_file(&checks).unwrap();
    assert_eq!(f.state(&fake, &w), ready("2.7.0b1"));
}

#[cfg(unix)]
#[test]
fn the_launcher_starts_its_python_in_its_own_process_from_any_folder() {
    use std::os::unix::fs::PermissionsExt;
    let _programs = starts_programs();
    let f = Fixture::bare("script", Os::Unix);
    // A folder with a space and a quote in its name, as macOS's Application
    // Support has the one and a user's name can have the other.
    let layout = Layout::new(f.root.join("Application Support/it's mine"), Os::Unix);
    let release = layout.release("2.7.0b1-1");
    let python = release.python();
    fs::create_dir_all(python.parent().unwrap()).unwrap();
    fs::write(
        &python,
        "#!/bin/sh\necho \"pid=$$\"\necho \"home=${PYTHONHOME-unset} path=${PYTHONPATH-unset}\"\nfor a in \"$@\"; do echo \"arg=$a\"; done\nexit 7\n",
    )
    .unwrap();
    fs::set_permissions(&python, fs::Permissions::from_mode(0o755)).unwrap();
    let launcher = layout.launcher();
    fs::create_dir_all(launcher.parent().unwrap()).unwrap();
    fs::write(&launcher, release.launcher().unwrap()).unwrap();
    fs::set_permissions(&launcher, fs::Permissions::from_mode(0o755)).unwrap();
    let elsewhere = f.root.join("elsewhere");
    fs::create_dir_all(&elsewhere).unwrap();
    let child = Command::new(&launcher)
        .args(["service", "it's \"quoted\""])
        .current_dir(&elsewhere)
        .env("PYTHONHOME", "/nowhere")
        .env("PYTHONPATH", "/nowhere")
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let pid = child.id();
    let out = child.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(7));
    let text = String::from_utf8(out.stdout).unwrap();
    assert_eq!(
        text,
        format!(
            "pid={pid}\nhome=unset path=unset\narg=-P\narg=-m\narg=cpersona\narg=service\narg=it's \"quoted\"\n"
        )
    );
}

#[cfg(unix)]
#[test]
fn the_computer_runs_a_program_with_only_the_environment_it_is_given() {
    let _programs = starts_programs();
    let mut lines = Vec::new();
    let mut ticks = 0;
    let call = Call {
        program: "/bin/sh".into(),
        args: [
            "-c",
            "echo \"$FOO-${HOME-unset}\"; echo one >&2; sleep 0.6; echo two >&2; exit 3",
        ]
        .map(OsString::from)
        .to_vec(),
        env: vec![
            ("FOO".into(), "given".into()),
            ("PATH".into(), "/bin:/usr/bin".into()),
        ],
        limit: None,
        whole: false,
    };
    let out = Host
        .run(&call, &mut |l| lines.push(l.to_string()), &mut || {
            ticks += 1
        })
        .unwrap();
    assert!(!out.success);
    assert_eq!(out.stdout, b"given-unset\n");
    assert_eq!(out.stderr, "one\ntwo");
    assert_eq!(lines, ["one", "two"]);
    assert!(ticks >= 1, "{ticks}");

    let slow = Call {
        program: "/bin/sh".into(),
        args: ["-c", "sleep 30"].map(OsString::from).to_vec(),
        env: Vec::new(),
        limit: Some(Duration::from_millis(500)),
        whole: false,
    };
    let started = Instant::now();
    let out = Host.run(&slow, &mut |_| {}, &mut || {}).unwrap();
    assert!(!out.success);
    assert!(started.elapsed() < Duration::from_secs(10));
    assert!(out.stderr.contains("stopped after"), "{}", out.stderr);
}

/// Runs `script` with `sh` on this computer, and tells how long that took.
#[cfg(unix)]
fn sh(script: &str, limit: Duration) -> (Output, Duration) {
    let call = Call {
        program: "/bin/sh".into(),
        args: ["-c", script].map(OsString::from).to_vec(),
        env: vec![("PATH".into(), "/bin:/usr/bin".into())],
        limit: Some(limit),
        whole: false,
    };
    let started = Instant::now();
    let out = Host.run(&call, &mut |_| {}, &mut || {}).unwrap();
    (out, started.elapsed())
}

#[cfg(unix)]
#[test]
fn a_program_that_left_another_running_is_not_waited_for() {
    let _programs = starts_programs();
    // A shell's files can start a helper that holds the output, the error output or
    // both open, for as long as it runs.
    for held in ["2>/dev/null", ">/dev/null", ""] {
        let script = format!("sleep 30 {held} & echo $!; echo said >&2");
        let (out, took) = sh(&script, Duration::from_secs(20));
        let said = String::from_utf8(out.stdout).unwrap();
        // Only the program this test started.
        let left = Command::new("/bin/kill").arg(said.trim()).status().unwrap();
        assert!(left.success(), "{held:?}: it was still running: {said:?}");
        assert!(took < Duration::from_secs(10), "{held:?}: {took:?}");
        assert!(out.success, "{held:?}: {}", out.stderr);
        assert_eq!(out.stderr, "said", "{held:?}");
    }
}

#[cfg(unix)]
#[test]
fn the_limit_holds_whatever_a_program_does_with_its_output() {
    let _programs = starts_programs();
    let limit = Duration::from_millis(500);
    for (script, said) in [
        ("echo said; exec sleep 30", "said\n"),
        ("echo said; exec sleep 30 >/dev/null 2>&1", "said\n"),
        ("echo said; exec 2>/dev/null sleep 30", "said\n"),
        ("exec sleep 30", ""),
    ] {
        let (out, took) = sh(script, limit);
        assert!(took >= limit, "{script}: {took:?}");
        assert!(took < Duration::from_secs(10), "{script}: {took:?}");
        assert!(!out.success, "{script}");
        // What it said before it was stopped is kept.
        assert_eq!(String::from_utf8(out.stdout).unwrap(), said, "{script}");
        assert!(
            out.stderr.contains("stopped after"),
            "{script}: {}",
            out.stderr
        );
    }
}

/// A stand-in for uv that is a program of its own, and that installs one for Python. Each
/// notes what it is asked. In the phase that the file `hang` names it goes on for half a
/// minute, and uv then has another program write into the release, where its own work is.
#[cfg(unix)]
const UV: &str = r#"#!/bin/sh
here=${0%/*}
hangs() {
  echo "$1" >> "$here/asked"
  [ "$(cat "$here/hang")" = "$1" ] || return 0
  mkdir -p "$2"
  (n=0; while [ $n -lt 1000 ]; do n=$((n + 1)); echo x >> "$2/going"; sleep 0.02; done) &
  until [ -s "$2/going" ]; do sleep 0.02; done
  echo > "$here/at"
  wait
}
case "$*" in
"python install "*)
  hangs python "$UV_PYTHON_INSTALL_DIR" ;;
"sync "*" --dry-run "*)
  hangs plan "$UV_PYTHON_INSTALL_DIR" ;;
"sync "*)
  hangs packages "$UV_PYTHON_INSTALL_DIR"
  while [ "$1" != --project ]; do shift; done
  mkdir -p "$2/.venv/bin"
  sed "s|HERE|$here|g" "$here/python" > "$2/.venv/bin/python"
  chmod 755 "$2/.venv/bin/python" ;;
esac
"#;

/// What it installs for Python: it is the check of the version, or the launcher's.
#[cfg(unix)]
const PYTHON: &str = r#"#!/bin/sh
case "$1" in -I) phase=import ;; *) phase=launch ;; esac
echo $phase >> "HERE/asked"
[ "$(cat "HERE/hang")" != $phase ] || { echo > "HERE/at"; exec sleep 30; }
echo 2.7.0b1
"#;

/// A setup of this computer with the two stand-ins.
#[cfg(unix)]
struct Standins {
    f: Fixture,
    uv: PathBuf,
    env: Vec<(OsString, OsString)>,
}

#[cfg(unix)]
impl Standins {
    /// They hang in the phase `hang`.
    fn new(name: &str, hang: &str) -> Standins {
        use std::os::unix::fs::PermissionsExt;
        let f = Fixture::bare(name, Os::Unix);
        let uv = f.root.join(SIDECAR);
        fs::write(&uv, UV).unwrap();
        fs::set_permissions(&uv, fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(f.root.join("python"), PYTHON).unwrap();
        let env = vec![("PATH".into(), "/bin:/usr/bin".into())];
        let standins = Standins { f, uv, env };
        standins.hang(hang);
        standins
    }

    fn hang(&self, phase: &str) {
        let _ = fs::remove_file(self.f.root.join("at"));
        fs::write(self.f.root.join("hang"), phase).unwrap();
    }

    /// Waits until one of them hangs.
    fn hangs(&self) {
        let started = Instant::now();
        while !self.f.root.join("at").exists() {
            assert!(started.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn setup<'a>(&'a self, wanted: &'a Wanted) -> Setup<'a> {
        Setup {
            sys: &Host,
            layout: &self.f.layout,
            wanted,
            uv: &self.uv,
            env: &self.env,
        }
    }

    fn run(&self, running: &Running, wanted: &Wanted) -> Result<State, Failure> {
        running.run(&self.setup(wanted), false, &mut |_| {})
    }

    /// The phases they were asked for.
    fn asked(&self) -> Vec<String> {
        let asked = fs::read_to_string(self.f.root.join("asked")).unwrap();
        asked.lines().map(str::to_owned).collect()
    }

    /// How much what uv started has written into the release `name`.
    fn written(&self, name: &str) -> u64 {
        fs::metadata(self.f.release(name).join("python/going")).map_or(0, |m| m.len())
    }

    fn check_homes(&self) -> usize {
        fs::read_dir(self.f.layout.checks()).map_or(0, Iterator::count)
    }
}

/// The end of the time an app that ends now has.
fn in_ten_seconds() -> Instant {
    Instant::now() + Duration::from_secs(10)
}

#[cfg(unix)]
#[test]
fn the_apps_end_stops_a_setup_with_all_it_started_and_the_next_start_puts_it_right() {
    let _programs = starts_programs();
    for phase in ["python", "plan", "packages", "import", "launch"] {
        let s = Standins::new(&format!("end-{phase}"), phase);
        let w = wanted("2.7.0b1", "a");
        let written = || s.written("2.7.0b1-1");
        let last = || s.asked().pop();

        let running = Running::default();
        assert!(!running.runs());
        std::thread::scope(|scope| {
            let runs = scope.spawn(|| s.run(&running, &w));
            s.hangs();
            let second = s.run(&running, &w).unwrap_err();
            assert_eq!(second.reason, Reason::Busy, "{phase}");
            assert!(running.runs(), "{phase}");
            let ends = Instant::now();
            running.end(in_ten_seconds());
            assert!(ends.elapsed() < Duration::from_secs(5), "{phase}");
            // It is over, and not only told to be.
            assert!(!running.runs(), "{phase}");
            let done = runs.join().unwrap();
            assert!(done.is_err(), "{phase}: {done:?}");
        });
        let left = written();
        assert_eq!(left > 0, ["python", "plan", "packages"].contains(&phase));
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(written(), left, "{phase}: what uv started went on");
        assert_eq!(last().as_deref(), Some(phase), "nothing runs after it");
        // Again, with nothing left to stop; and none begins in the time until the app is gone.
        running.end(in_ten_seconds());
        s.hang("");
        assert!(s.run(&running, &w).is_err(), "{phase}");
        assert_eq!(last().as_deref(), Some(phase), "nothing begins after it");

        let next = s.run(&Running::default(), &w);
        assert_eq!(next, Ok(ready("2.7.0b1")), "{phase}");
        assert_eq!(s.f.releases(), ["2.7.0b1-1"], "{phase}");
        assert_eq!(s.f.started().as_deref(), Some("2.7.0b1-1"), "{phase}");
        assert_eq!(written(), 0, "{phase}: a part of the release before");
    }
}

/// As the app starts, a screen asks for the state, and the user can quit at once.
#[cfg(unix)]
#[test]
fn the_apps_end_stops_a_check_of_the_state_and_leaves_nothing_of_it() {
    let _programs = starts_programs();
    let s = Standins::new("end-state", "");
    let w = wanted("2.7.0b1", "a");
    assert_eq!(s.run(&Running::default(), &w), Ok(ready("2.7.0b1")));
    for phase in ["import", "launch"] {
        s.hang(phase);
        let before = s.asked().len();
        let running = Running::default();
        let state = || running.state(&s.setup(&w));
        std::thread::scope(|scope| {
            let first = scope.spawn(state);
            s.hangs();
            let asked = s.asked().len();
            assert!(asked > before, "{phase}");
            // Another screen asks too, and waits: one program is kept.
            let second = scope.spawn(state);
            std::thread::sleep(Duration::from_millis(300));
            assert_eq!(s.asked().len(), asked, "{phase}: two at once");
            assert_eq!(s.check_homes(), 1, "{phase}");
            // It can be made again, so nothing waits for it as for a setup.
            assert!(!running.runs(), "{phase}");
            let ends = Instant::now();
            running.end(in_ten_seconds());
            assert!(ends.elapsed() < Duration::from_secs(5), "{phase}");
            // Neither is told as a CPersona that does not start.
            assert!(first.join().unwrap().is_err(), "{phase}");
            assert!(second.join().unwrap().is_err(), "{phase}");
            assert_eq!(s.check_homes(), 0, "{phase}");
            assert_eq!(s.asked().len(), asked, "{phase}: another began");
        });
        s.hang("");
        assert_eq!(Running::default().state(&s.setup(&w)), Ok(ready("2.7.0b1")));
    }
}

#[test]
fn the_end_waits_until_the_home_of_a_check_is_gone() {
    let running = Running::default();
    let checks = running.checking.lock().unwrap();
    let started = Instant::now();
    running.end(started + Duration::from_millis(200));
    assert!(started.elapsed() >= Duration::from_millis(200));
    drop(checks);
    let started = Instant::now();
    running.end(in_ten_seconds());
    assert!(started.elapsed() < Duration::from_secs(5));
}

/// An app that crashed, or that a terminal's Ctrl+C ended, leaves its uv running.
#[cfg(unix)]
#[test]
fn a_release_that_a_uv_left_behind_still_works_in_is_kept() {
    let _programs = starts_programs();
    let w = wanted("2.7.0b1", "a");
    for phase in ["python", "plan", "packages"] {
        let s = Standins::new(&format!("left-{phase}"), phase);
        let release = s.f.layout.release("2.7.0b1-1");
        fs::create_dir_all(&release.dir).unwrap();
        let (uv, env, layout) = (&s.uv, &s.env, &s.f.layout);
        let call = match phase {
            "python" => python_install(uv, env, layout, &release, &w),
            _ => sync(uv, env, layout, &release, &w, phase == "plan"),
        };
        let earlier = Slot::default();
        std::thread::scope(|scope| {
            scope.spawn(|| Host.run_in(&earlier, &call, &mut |_| {}, &mut || {}));
            s.hangs();
            s.hang("");
            let done = s.run(&Running::default(), &w);
            let (releases, written) = (s.f.releases(), s.written("2.7.0b1-1"));
            std::thread::sleep(Duration::from_millis(200));
            let goes_on = s.written("2.7.0b1-1") > written;
            // Before anything is asserted, so that it does not go on after a failure.
            earlier.stop();
            assert_eq!(done, Ok(ready("2.7.0b1")), "{phase}");
            assert_eq!(releases, ["2.7.0b1-1", "2.7.0b1-2"], "{phase}");
            assert!(goes_on, "{phase}: its release is where it was");
        });
        // Once it is gone the next setup removes what it left.
        assert_eq!(s.run(&Running::default(), &w), Ok(ready("2.7.0b1")));
        assert_eq!(s.f.releases(), ["2.7.0b1-2"], "{phase}");
    }
}

/// As the relay an AI app started before two updates.
#[cfg(unix)]
#[test]
fn a_setup_of_this_app_keeps_a_release_a_running_program_was_started_from() {
    use std::os::unix::process::CommandExt;
    let _programs = starts_programs();
    let s = Standins::new("kept-in-use", "");
    let run = |lock: &str| {
        let done = s.run(&Running::default(), &wanted("2.7.0b1", lock));
        assert_eq!(done, Ok(ready("2.7.0b1")), "{lock}");
        s.f.releases()
    };
    run("a");
    let mut relay = Command::new("/bin/sleep")
        .arg0(s.f.release("2.7.0b1-1").join(".venv/bin/python"))
        .arg("30")
        .spawn()
        .unwrap();
    let all = catch_unwind(AssertUnwindSafe(|| (run("b"), run("c")).1));
    // Only the process this test started.
    relay.kill().unwrap();
    relay.wait().unwrap();
    assert_eq!(all.unwrap(), ["2.7.0b1-1", "2.7.0b1-2", "2.7.0b1-3"]);
    assert_eq!(run("d"), ["2.7.0b1-3", "2.7.0b1-4"]);
}

#[test]
fn a_setup_removes_the_homes_of_checks_whose_app_is_gone() {
    let f = Fixture::new("left-homes", Os::Unix);
    let checks = f.layout.checks();
    // No program has this number. This one runs, and can be checking the state now.
    let gone = checks.join(format!("{}-3", u32::MAX));
    let runs = checks.join(format!("{}-999999", std::process::id()));
    for home in [&gone, &runs] {
        fs::create_dir_all(home.join("services")).unwrap();
    }
    f.run(&Fake::new("2.7.0b1"), &wanted("2.7.0b1", "a"))
        .unwrap();
    assert!(!gone.exists());
    assert!(runs.exists());
}

#[cfg(unix)]
#[test]
fn a_program_that_starts_just_as_the_app_ends_does_not_stay() {
    let _programs = starts_programs();
    let call = Call {
        program: "/bin/sleep".into(),
        args: vec!["10".into()],
        env: Vec::new(),
        limit: None,
        whole: false,
    };
    for after in 0..40 {
        let slot = Slot::default();
        let started = Instant::now();
        std::thread::scope(|scope| {
            scope.spawn(|| Host.run_in(&slot, &call, &mut |_| {}, &mut || {}));
            std::thread::sleep(Duration::from_micros(after * 50));
            slot.end(in_ten_seconds());
        });
        let took = started.elapsed();
        assert!(took < Duration::from_secs(5), "{after}: {took:?}");
    }
}

#[test]
fn a_start_that_waits_for_another_as_the_app_ends_starts_nothing() {
    let slot = Slot::default();
    // Held as by a program that is stopped at its limit.
    let kept = slot.kept.lock().unwrap();
    std::thread::scope(|scope| {
        let starts = scope.spawn(|| slot.start(false, || panic!("it is started")));
        scope.spawn(|| slot.end(in_ten_seconds()));
        let started = Instant::now();
        while !slot.is_over() && started.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(5));
        }
        // Whichever of the two has the lock next.
        let over = slot.is_over();
        drop(kept);
        assert!(over, "it could start before the end is known");
        assert!(starts.join().unwrap().is_err());
    });
}

/// As where a virus scanner looks at the program first.
#[cfg(unix)]
#[test]
fn the_app_ends_in_time_while_a_program_is_only_being_started() {
    let _programs = starts_programs();
    let running = Running::default();
    let (starts, started) = mpsc::channel();
    let (goes_on, waits) = mpsc::channel::<()>();
    std::thread::scope(|scope| {
        let slot = &running.program;
        let start = scope.spawn(move || {
            slot.start(false, || {
                starts.send(()).unwrap();
                waits.recv().unwrap();
                let mut sleeps = Command::new("/bin/sleep");
                sleeps.arg("30").stdout(Stdio::piped());
                sleeps.stderr(Stdio::piped()).spawn()
            })
        });
        started.recv().unwrap();
        let ends = Instant::now();
        // The start goes on by itself, so that an end that waits for it is late, not stuck.
        scope.spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            let _ = goes_on.send(());
        });
        running.end(ends + Duration::from_millis(200));
        let took = ends.elapsed();
        start.join().unwrap().unwrap();
        // The app is still there, and what was started then does not stay.
        let mut program = slot.kept.lock().unwrap().program.take().unwrap();
        let status = program.wait().unwrap();
        assert!(took < Duration::from_secs(2), "{took:?}");
        assert!(ends.elapsed() < Duration::from_secs(20) && !status.success());
    });
}

#[test]
fn the_app_ends_also_where_the_setup_does_not() {
    let running = Running::default();
    let turn = running.begin().unwrap();
    let started = Instant::now();
    running.end(started + Duration::from_millis(200));
    let took = started.elapsed().as_millis();
    assert!((200..2000).contains(&took), "{took}");
    assert!(running.runs());
    drop(turn);
    assert!(!running.runs());
}

/// A command of CPersona's can have started a service, which AI apps go on using.
#[cfg(unix)]
#[test]
fn what_another_program_started_goes_on_when_that_is_stopped() {
    let _programs = starts_programs();
    let slot = Slot::default();
    let call = Call {
        program: "/bin/sh".into(),
        args: ["-c", "sleep 30 >/dev/null 2>&1 & echo $! >&2; wait"]
            .map(OsString::from)
            .to_vec(),
        env: vec![("PATH".into(), "/bin:/usr/bin".into())],
        limit: Some(Duration::from_secs(20)),
        whole: false,
    };
    let out = Host.run_in(&slot, &call, &mut |_| slot.stop(), &mut || {});
    let out = out.unwrap();
    assert!(!out.success);
    // Only the program this test started.
    let left = Command::new("/bin/kill").arg(&out.stderr).status().unwrap();
    assert!(left.success(), "it was stopped too: {:?}", out.stderr);
}

/// An AI app's command can be a script, and what that started would write its settings later.
#[cfg(unix)]
#[test]
fn what_an_ai_apps_command_started_is_stopped_with_it_at_its_limit() {
    let _programs = starts_programs();
    let call = Call {
        program: "/bin/sh".into(),
        args: ["-c", "sleep 30 >/dev/null 2>&1 & echo $!; wait"]
            .map(OsString::from)
            .to_vec(),
        env: vec![("PATH".into(), "/bin:/usr/bin".into())],
        limit: Some(Duration::from_millis(500)),
        whole: true,
    };
    let out = Host.run(&call, &mut |_| {}, &mut || {}).unwrap();
    assert!(!out.success && out.stderr.contains("stopped after"));
    let started = String::from_utf8(out.stdout).unwrap();
    // It is gone once the system has taken note of its end, as nobody here waits for it.
    let until = Instant::now() + Duration::from_secs(5);
    let is_there = || {
        let mut asks = Command::new("/bin/kill");
        let asked = asks.args(["-0", started.trim()]).stderr(Stdio::null());
        asked.status().unwrap().success()
    };
    while is_there() {
        assert!(Instant::now() < until, "it goes on: {started}");
        std::thread::sleep(CLOSED_CHECK);
    }
}

/// A copy of the system's `cmd` stands in for uv, as its name alone tells that it is that.
#[cfg(windows)]
#[test]
fn what_uv_started_is_stopped_with_it_as_the_app_ends() {
    let _programs = starts_programs();
    let f = Fixture::bare("end-uv", Os::Windows);
    let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
    let uv = f.root.join(Os::HERE.exe(SIDECAR));
    fs::copy(system.join("cmd.exe"), &uv).unwrap();
    // It writes a file three seconds after it was started, in a program of its own.
    let later = f.root.join("later.cmd");
    let lines = "@echo x>\"%~dp0began\"\r\n@ping -n 4 127.0.0.1 >nul\r\n@echo x>\"%~dp0done\"\r\n";
    fs::write(&later, lines).unwrap();
    let of_system = ["SystemRoot", "PATH", "PATHEXT", "ComSpec"];
    let env = of_system.map(|name| (name.into(), std::env::var_os(name).unwrap()));
    let mut args = ["/d", "/c", "cmd", "/d", "/c"].map(OsString::from).to_vec();
    args.push(later.into());
    let call = Call {
        program: uv.clone(),
        args,
        env: env.to_vec(),
        limit: Some(Duration::from_secs(60)),
        whole: false,
    };
    let slot = Slot::default();
    std::thread::scope(|scope| {
        let runs = scope.spawn(|| Host.run_in(&slot, &call, &mut |_| {}, &mut || {}));
        let started = Instant::now();
        while !f.root.join("began").exists() {
            assert!(started.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(20));
        }
        slot.end(in_ten_seconds());
        assert!(!runs.join().unwrap().unwrap().success);
    });
    // As an installer replaces it. What looks at a program that ran can hold it a moment more.
    let free = (0..100).any(|_| {
        std::thread::sleep(Duration::from_millis(20));
        fs::remove_file(&uv).is_ok()
    });
    assert!(free);
    std::thread::sleep(Duration::from_secs(6));
    assert!(!f.root.join("done").exists(), "it went on after uv");
}

#[test]
fn what_the_apps_end_cut_short_is_not_told_as_a_failure() {
    use std::future::Future;
    use std::pin::pin;
    use std::task::{Context, Poll, Waker};
    let told = |slot: &Slot, result: Result<u8, u8>| {
        let answer = pin!(slot.told(result));
        answer.poll(&mut Context::from_waker(Waker::noop()))
    };
    let slot = Slot::default();
    assert_eq!(told(&slot, Err(1)), Poll::Ready(Err(1)));
    // One that was only stopped, as at its limit.
    slot.stop();
    assert_eq!(told(&slot, Err(1)), Poll::Ready(Err(1)));
    slot.end(Instant::now());
    assert_eq!(told(&slot, Err(1)), Poll::Pending);
    assert_eq!(told(&slot, Ok(1)), Poll::Ready(Ok(1)));
}

/// The path of a store is among them, and a folder's name can have any of these characters.
#[cfg(windows)]
#[test]
fn a_batch_file_is_given_the_arguments_as_they_are() {
    let _programs = starts_programs();
    let f = Fixture::bare("batch-arguments", Os::Windows);
    let folder = f.root.join("a folder");
    fs::create_dir_all(&folder).unwrap();
    // As npm's passes them on.
    fs::write(folder.join("tool.cmd"), "@echo %*\r\n").unwrap();
    let set = r"CPERSONA_DB_PATH=C:\Users\A&B %OS% ^x! (1), y\memory.db";
    let of_system = ["SystemRoot", "PATH", "PATHEXT", "ComSpec", "OS"];
    let env = of_system.map(|name| (name.into(), std::env::var_os(name).unwrap()));
    let call = Call {
        program: folder.join("tool.cmd"),
        args: ["mcp", "add", set].map(OsString::from).to_vec(),
        env: env.to_vec(),
        limit: Some(Duration::from_secs(60)),
        whole: false,
    };
    let out = Host.run(&call, &mut |_| {}, &mut || {}).unwrap();
    let said = String::from_utf8(out.stdout).unwrap();
    assert_eq!(said.trim_end(), format!("mcp add \"{set}\""));
}

/// An AI app's command that npm installed is a batch file, which another program runs.
#[cfg(windows)]
#[test]
fn what_a_batch_file_started_is_stopped_with_it_at_its_limit() {
    let _programs = starts_programs();
    let f = Fixture::bare("batch", Os::Windows);
    let folder = f.root.join("a folder");
    fs::create_dir_all(&folder).unwrap();
    let write = |name: &str, lines: &str| fs::write(folder.join(name), lines).unwrap();
    // It writes a file three seconds after it was started, in a program of its own.
    write(
        "later.cmd",
        "@ping -n 4 127.0.0.1 >nul\r\n@echo x>\"%~dp0done\"\r\n",
    );
    write(
        "tool.cmd",
        "@echo said\r\n@cmd /c \"\"%~dp0later.cmd\"\"\r\n",
    );
    let done = folder.join("done");
    let run = |limit: u64| {
        let of_system = ["SystemRoot", "PATH", "PATHEXT", "ComSpec"];
        let env = of_system.map(|name| (name.into(), std::env::var_os(name).unwrap()));
        let call = Call {
            program: folder.join("tool.cmd"),
            args: Vec::new(),
            env: env.to_vec(),
            limit: Some(Duration::from_secs(limit)),
            whole: false,
        };
        Host.run(&call, &mut |_| {}, &mut || {}).unwrap()
    };
    let out = run(60);
    assert!(out.success && done.exists(), "{}", out.stderr);
    fs::remove_file(&done).unwrap();

    let out = run(1);
    assert!(!out.success && out.stderr.contains("stopped after"));
    assert!(String::from_utf8_lossy(&out.stdout).contains("said"));
    std::thread::sleep(Duration::from_secs(6));
    assert!(!done.exists(), "it went on after it was stopped");
}

#[cfg(unix)]
#[test]
fn the_computer_tells_a_folder_a_running_program_was_started_from() {
    let _programs = starts_programs();
    let f = Fixture::bare("ps", Os::Unix);
    let release = f.root.join("runtime/2.7.0b1-1");
    let other = f.root.join("runtime/2.7.0b1-2");
    let begins_alike = f.root.join("runtime/2.7.0b1");
    // A program whose command line holds a path inside the release, as the relay's
    // and the service's do (`<release>/.venv/bin/python -P -m cpersona`).
    let mut child = {
        use std::os::unix::process::CommandExt;
        Command::new("/bin/sleep")
            .arg0(release.join(".venv/bin/python"))
            .arg("30")
            .spawn()
            .unwrap()
    };
    let seen = (0..20).any(|_| {
        std::thread::sleep(Duration::from_millis(50));
        Host.in_use(&release)
    });
    let other_seen = Host.in_use(&other) || Host.in_use(&begins_alike);
    // Only the process this test started.
    child.kill().unwrap();
    child.wait().unwrap();
    assert!(seen);
    assert!(!other_seen);
}

/// One real setup with the bundled uv, in a temporary home: it downloads Python
/// and every package. Run it with
/// `cargo test --locked provision::runner::tests::live -- --ignored --nocapture`
/// after `node scripts/fetch-uv.mjs`.
#[test]
#[ignore = "downloads Python and CPersona"]
fn live() {
    let uv = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(Os::HERE.exe(&format!("{SIDECAR}-{}", env!("TAURI_ENV_TARGET_TRIPLE"))));
    assert!(
        uv.is_file(),
        "run `node scripts/fetch-uv.mjs` first: {}",
        uv.display()
    );
    let root = std::env::temp_dir().join(format!("cpp-prov-live-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let home = root.join("home");
    fs::create_dir_all(&home).unwrap();
    let layout = Layout::new(home.join("app"), Os::HERE);
    // The user's own folders are out of reach: every default uv or Python would
    // write to is under this home.
    let env: Vec<(OsString, OsString)> = std::env::vars_os()
        .filter(|(k, _)| {
            ![
                "HOME",
                "USERPROFILE",
                "XDG_CACHE_HOME",
                "XDG_DATA_HOME",
                "XDG_BIN_HOME",
                "APPDATA",
                "LOCALAPPDATA",
            ]
            .contains(&upper(k).as_str())
        })
        .chain([
            ("HOME".into(), home.clone().into()),
            ("USERPROFILE".into(), home.clone().into()),
            ("APPDATA".into(), home.join("AppData/Roaming").into()),
            ("LOCALAPPDATA".into(), home.join("AppData/Local").into()),
        ])
        .collect();
    let wanted = Wanted::shipped();
    struct Counting(Cell<usize>);
    impl System for Counting {
        fn run(
            &self,
            call: &Call,
            line: &mut dyn FnMut(&str),
            tick: &mut dyn FnMut(),
        ) -> io::Result<Output> {
            if call
                .args
                .first()
                .is_some_and(|a| a == "python" || a == "sync")
            {
                self.0.set(self.0.get() + 1);
            }
            Host.run(call, line, tick)
        }
        fn in_use(&self, dir: &Path) -> bool {
            Host.in_use(dir)
        }
    }
    let sys = Counting(Cell::new(0));
    let setup = Setup {
        sys: &sys,
        layout: &layout,
        wanted: &wanted,
        uv: &uv,
        env: &env,
    };
    assert_eq!(setup.state(), State::NotSetUp);
    let mut seen: Vec<Progress> = Vec::new();
    let result = setup.run(false, &mut |p| {
        println!("{p:?}");
        seen.push(p.clone());
    });
    assert_eq!(result, Ok(ready(&wanted.cpersona)), "{result:?}");
    let python_bytes: Vec<&Progress> = seen
        .iter()
        .filter(|p| p.stage == Stage::Python && p.total.is_some())
        .collect();
    assert!(!python_bytes.is_empty(), "uv named no size for Python");
    assert!(python_bytes.iter().all(|p| p.done <= p.total));
    let last_packages = seen.iter().rfind(|p| p.stage == Stage::Packages).unwrap();
    assert!(
        last_packages.total.is_some_and(|t| t > 30),
        "{last_packages:?}"
    );
    assert_eq!(
        last_packages.done, last_packages.total,
        "the cache count reached the total"
    );
    assert_eq!(setup.state(), ready(&wanted.cpersona));

    // The launcher works as an AI app would start it.
    let services = home.join("services-check");
    let out = Command::new(layout.launcher())
        .args(["service", "list"])
        .env_clear()
        .envs(env.iter().cloned())
        .env("CPERSONA_SERVICE_DIR", &services)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        "No local services recorded."
    );

    remembers(&layout.launcher(), &[], &env, &root.join("memory"));
    // As Cursor's entry starts it: that has to give it an argument.
    let more = root.join("memory of another");
    remembers(&layout.launcher(), &["stdio"], &env, &more);

    // Of the command that uv makes for the package, as of one a user installed, it is told
    // which CPersona it starts.
    let release = fs::read_dir(layout.runtime()).unwrap().flatten();
    let mut release = release.map(|e| layout.release(e.file_name().to_str().unwrap()));
    let release = release.find(|release| release.python().exists()).unwrap();
    let command = release.python().with_file_name(Os::HERE.exe("cpersona"));
    let told = crate::connections::write::tests::version_told(&command, &env);
    assert_eq!(told.as_ref(), Some(&wanted.cpersona), "{command:?}");

    // What runs the embedding model loads on this computer. The start check does not ask,
    // as CPersona works without it, by keyword. The variable is the one CPersona starts it
    // with: without it ONNX Runtime writes to the home folder and sends usage data.
    let out = Command::new(release.python())
        .args(["-I", "-c", "import cembedding.service, onnxruntime"])
        .env_clear()
        .envs(env.iter().cloned())
        .env("ORT_DISABLE_TELEMETRY", "1")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    // Ready: a second run asks nothing of uv.
    let calls = sys.0.get();
    assert_eq!(setup.run(false, &mut |_| {}), Ok(ready(&wanted.cpersona)));
    assert_eq!(sys.0.get(), calls);

    // A package removed from under it is found, and a run repairs it.
    let numpy = walk_for(&layout.runtime(), "numpy").expect("numpy is installed");
    fs::remove_dir_all(&numpy).unwrap();
    assert_eq!(
        setup.state(),
        State::Damaged {
            reason: Damage::DoesNotStart
        }
    );
    assert_eq!(setup.run(false, &mut |_| {}), Ok(ready(&wanted.cpersona)));
    assert_eq!(setup.state(), ready(&wanted.cpersona));

    // With every release gone, the launcher uv made (on Windows) or the script (on
    // macOS and Linux) still tells an older app which CPersona it started.
    fs::remove_dir_all(layout.runtime()).unwrap();
    let older = Wanted {
        cpersona: "1.0.0".into(),
        ..wanted.clone()
    };
    let refused = Setup {
        wanted: &older,
        ..setup
    }
    .run(false, &mut |_| {})
    .unwrap_err();
    assert_eq!(refused.reason, Reason::NewerInstalled, "{refused:?}");
    assert!(refused.detail.contains(&wanted.cpersona), "{refused:?}");

    // Nothing was written in the home folder outside the app's own folder.
    let mut top: Vec<String> = fs::read_dir(&home)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    top.sort();
    assert_eq!(top, ["app"]);
    let _ = fs::remove_dir_all(&root);
}

/// Uses memory as an AI app does, through the launcher, which it gives `args`: keeps a
/// record and finds it again, in a home folder of its own under `dir`, and asks about
/// updates. Then stops the service that was started for it.
fn remembers(launcher: &Path, args: &[&str], env: &Env, dir: &Path) {
    const LIMIT: Duration = Duration::from_secs(120);
    fs::create_dir_all(dir).unwrap();
    let start = |args: &[&str]| {
        let mut command = Command::new(launcher);
        command
            .args(args)
            .env_clear()
            .envs(env.iter().cloned())
            .env("HOME", dir)
            .env("USERPROFILE", dir)
            .env("CPERSONA_SERVICE_DIR", dir.join("services"))
            .env("CPERSONA_DB_PATH", dir.join("memory.db"));
        command
    };
    let mut relay = start(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut to = relay.stdin.take().unwrap();
    let from = BufReader::new(relay.stdout.take().unwrap());
    let (tell, told) = mpsc::channel();
    std::thread::spawn(move || {
        for line in from.lines().map_while(Result::ok) {
            let _ = tell.send(line);
        }
    });
    let mut send = |message: serde_json::Value| writeln!(to, "{message}").unwrap();
    let answer = |id: u64| -> serde_json::Value {
        loop {
            let line = told.recv_timeout(LIMIT).expect("CPersona answers");
            let message: serde_json::Value = serde_json::from_str(&line).unwrap();
            if message["id"] == id {
                return message["result"].clone();
            }
        }
    };
    let call = |id: u64, name: &str, arguments: serde_json::Value| {
        serde_json::json!({"jsonrpc": "2.0", "id": id, "method": "tools/call",
            "params": {"name": name, "arguments": arguments}})
    };
    send(
        serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "live-test", "version": "0"},
        }}),
    );
    answer(1);
    send(serde_json::json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
    let note = "The lighthouse keeper waters the fern on Tuesdays.";
    send(call(
        2,
        "store",
        serde_json::json!({"agent_id": "live", "content": note}),
    ));
    let stored = answer(2).to_string();
    assert!(stored.contains("stored"), "{stored}");
    send(call(
        3,
        "reconstruct",
        serde_json::json!({"agent_id": "live", "query": "lighthouse fern"}),
    ));
    let found = answer(3).to_string();
    assert!(found.contains(note), "{found}");
    // It leaves updates to the app, and asks no server for them.
    send(call(4, "check_update", serde_json::json!({})));
    let told = answer(4)["content"][0]["text"].as_str().unwrap().to_owned();
    let update: serde_json::Value = serde_json::from_str(&told).unwrap();
    assert_eq!(update["enabled"], false, "{update}");
    assert_eq!(update["install"]["method"], "managed", "{update}");
    drop(to);
    assert!(relay.wait().unwrap().success());

    let said = |args: &[&str]| {
        let out = start(args).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    };
    said(&["service", "stop"]);
    let asked = Instant::now();
    while said(&["service", "list"]) != "No local services recorded." {
        assert!(asked.elapsed() < LIMIT, "the service stops when asked");
        std::thread::sleep(Duration::from_millis(500));
    }
}

/// The first folder named `name` under a `site-packages` below `dir`.
fn walk_for(dir: &Path, name: &str) -> Option<PathBuf> {
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if !entry.file_type().ok()?.is_dir() {
            continue;
        }
        if path.file_name()? == name && path.parent()?.file_name()? == "site-packages" {
            return Some(path);
        }
        if let Some(found) = walk_for(&path, name) {
            return Some(found);
        }
    }
    None
}
