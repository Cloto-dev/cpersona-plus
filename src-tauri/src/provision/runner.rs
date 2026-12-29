//! Running a setup: the lock, the stages, the start check, the switch of the
//! launcher and the clean-up, and the state check. Programs are run through
//! [`System`], so tests put a stand-in for uv and Python in its place.

use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use super::*;
use crate::memory;

/// How a program ended.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Output {
    pub success: bool,
    pub stdout: Vec<u8>,
    /// The last lines it wrote to its error output.
    pub stderr: String,
}

/// What a setup asks of the computer.
pub trait System {
    /// Runs `call` to its end. `line` gets each line of its error output as it
    /// comes, and `tick` is called about every quarter of a second meanwhile.
    fn run(
        &self,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output>;

    /// Whether a running program was started from inside `dir`, or is a uv that
    /// works in it. When this cannot be told, the answer is yes, so a release in
    /// use is never deleted.
    fn in_use(&self, dir: &Path) -> bool;

    /// What a terminal opened now has, where the system itself keeps it, as Windows does;
    /// None elsewhere, where the user's shell makes it.
    fn kept(&self, _env: &Env) -> Option<terminal::Opened> {
        None
    }

    /// Called before each step that changes a file. Tests stop the setup here, to
    /// check that it can be run again after stopping at any point.
    fn step(&self, _at: &str) {}
}

const TICK: Duration = Duration::from_millis(250);
/// The lines of a program's error output kept for a failure's detail.
const TAIL: usize = 12;
/// How long a program's output is still read after its end, while something it started
/// holds the output open. What the program wrote itself is there by then.
const LEFT_OPEN: Duration = Duration::from_secs(1);
/// How often what is about to end is looked at: a program that closed its output, or the
/// setup that holds the lock.
const CLOSED_CHECK: Duration = Duration::from_millis(10);
/// How long a lock that is held is waited for before another setup is said to run. A program
/// another thread starts has a copy of each open file until it is running, so the lock of a
/// setup that has just ended can still be held then.
const LET_GO: Duration = Duration::from_secs(1);

/// A part of what a program said.
enum Said {
    Out(Vec<u8>),
    Line(String),
}

/// Where a program is kept while it runs, so another thread can stop it. Only what this
/// process started is ever in one.
#[derive(Default)]
pub(crate) struct Slot {
    kept: Mutex<Kept>,
    /// The app ends, and no program is started here any more. It is not under the lock, which
    /// is held over the start of a program, for as long as the system takes for that.
    over: AtomicBool,
}

#[derive(Default)]
struct Kept {
    program: Option<Child>,
    /// What it started is stopped with it ([`is_whole`]).
    whole: bool,
}

impl Kept {
    fn stop(&mut self) {
        if let Some(child) = &mut self.program {
            if self.whole {
                stop_what_it_started(child);
            }
            let _ = child.kill();
        }
    }
}

impl Slot {
    /// Stops the program, if one runs.
    pub(crate) fn stop(&self) {
        self.kept.lock().unwrap().stop();
    }

    /// Stops the program as the app ends, and has none start after it: what ran it can go on
    /// to its next one before the app is gone. One whose start is not over by `until` is
    /// stopped by [`Slot::start`], if the app is still there then.
    pub(crate) fn end(&self, until: Instant) {
        // First, for a start that waits for the lock now.
        self.over.store(true, Ordering::SeqCst);
        loop {
            if let Ok(mut kept) = self.kept.try_lock() {
                return kept.stop();
            }
            if Instant::now() >= until {
                return;
            }
            std::thread::sleep(CLOSED_CHECK);
        }
    }

    pub(super) fn is_over(&self) -> bool {
        self.over.load(Ordering::SeqCst)
    }

    /// Keeps the program that `spawn` starts, and gives its output and its error output. The
    /// lock is held over the start, so that no program is missed that starts as the app ends.
    fn start(
        &self,
        whole: bool,
        spawn: impl FnOnce() -> io::Result<Child>,
    ) -> io::Result<(ChildStdout, ChildStderr)> {
        let mut kept = self.kept.lock().unwrap();
        if self.is_over() {
            return Err(io::Error::other("the app ends"));
        }
        let mut child = spawn()?;
        let out = child.stdout.take().expect("stdout is piped");
        let err = child.stderr.take().expect("stderr is piped");
        (kept.program, kept.whole) = (Some(child), whole);
        // The end may have waited for this start for as long as it could.
        if self.is_over() {
            kept.stop();
        }
        Ok((out, err))
    }

    /// `result`, for a screen, of what runs its programs here. Once the app ends a failure is
    /// not told: the setup's screen keeps one until the user tries again, and the next start
    /// would wait for that instead of going on.
    pub(crate) async fn told<T, E>(&self, result: Result<T, E>) -> Result<T, E> {
        if result.is_err() && self.is_over() {
            std::future::pending::<()>().await;
        }
        result
    }
}

/// Whether what the program of `call` starts is a part of its work, and has to end with it.
/// That is so of an AI app's command, as the call says: one can be a script that has another
/// program do the work, which would go on and change the settings after its failure was told.
/// It is so of uv too, and on Windows of a batch file, which a program of its own runs
/// (`cmd`), the only one that would end. Of no other program: a `cpersona` command can have
/// started a service, which is never ended from here.
fn is_whole(call: &Call) -> bool {
    let batch = |x: &OsStr| ["cmd", "bat"].iter().any(|b| x.eq_ignore_ascii_case(b));
    call.whole
        || call.program.file_stem() == Some(OsStr::new(SIDECAR))
        || cfg!(windows) && call.program.extension().is_some_and(batch)
}

/// Ends what `child` started, which leads a group of processes of its own ([`Host::run_in`]).
/// While it was not waited for, no other group can have its number.
#[cfg(unix)]
fn stop_what_it_started(child: &mut Child) {
    if let (Ok(None), Ok(group)) = (child.try_wait(), i32::try_from(child.id())) {
        // SAFETY: it takes two numbers and only sends a signal.
        unsafe { libc::kill(-group, libc::SIGKILL) };
    }
}

/// How long the system's program for that may take. It ends in a moment, and the app must not
/// be kept from ending by one that hangs.
#[cfg(windows)]
const TASKKILL_LIMIT: Duration = Duration::from_secs(3);

/// Ends what `child` started. Windows tells it by who started whom, so `child` goes last.
#[cfg(windows)]
fn stop_what_it_started(child: &mut Child) {
    use std::os::windows::process::CommandExt;
    let Some(system) = std::env::var_os("SystemRoot").map(PathBuf::from) else {
        return;
    };
    let ends = Command::new(system.join("System32").join("taskkill.exe"))
        .args(["/T", "/F", "/PID", &child.id().to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    if let Ok(mut ends) = ends {
        let until = Instant::now() + TASKKILL_LIMIT;
        while matches!(ends.try_wait(), Ok(None)) {
            if Instant::now() >= until {
                let _ = ends.kill();
                break;
            }
            std::thread::sleep(CLOSED_CHECK);
        }
    }
}

/// No console window for a program started by a window app.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The computer itself.
pub struct Host;

impl Host {
    /// Runs `call` as [`System::run`] does, keeping its program in `slot` meanwhile.
    pub(crate) fn run_in(
        &self,
        slot: &Slot,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        let mut command = Command::new(&call.program);
        command
            .args(&call.args)
            .env_clear()
            .envs(call.env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        let whole = is_whole(call);
        #[cfg(unix)]
        if whole {
            use std::os::unix::process::CommandExt;
            // A terminal's Ctrl+C, which ends an app started there, does not reach a group of
            // its own. A uv that is left behind so, or by a crash, is one `in_use` sees.
            command.process_group(0);
        }
        let (mut out, err) = slot.start(whole, || command.spawn())?;
        // Each reader ends when its pipe closes, and lets go of `said` then.
        let (said, heard) = mpsc::channel();
        let to = said.clone();
        std::thread::spawn(move || {
            let mut buf = [0; 8192];
            while let Ok(n @ 1..) = out.read(&mut buf) {
                if to.send(Said::Out(buf[..n].to_vec())).is_err() {
                    break;
                }
            }
        });
        std::thread::spawn(move || {
            let mut reader = BufReader::new(err);
            let mut buf = Vec::new();
            while reader.read_until(b'\n', &mut buf).is_ok_and(|n| n > 0) {
                let text = String::from_utf8_lossy(&buf).trim_end().to_string();
                buf.clear();
                if said.send(Said::Line(text)).is_err() {
                    break;
                }
            }
        });
        // The run is over when the program has ended and both pipes are closed. A
        // program can leave one of its own running that holds the pipes open, or close
        // them and go on, so neither is waited for alone: a program that runs past its
        // limit is stopped, and once it ended or was stopped, what it said is waited
        // for no longer than `LEFT_OPEN`. The readers then end when the pipes do.
        let started = Instant::now();
        let mut ticked = Instant::now();
        let mut stdout = Vec::new();
        let mut tail = VecDeque::new();
        let mut open = true;
        let mut status = None;
        let mut stopped = None;
        let mut over: Option<Instant> = None;
        while open || status.is_none() {
            let next = if open {
                heard.recv_timeout(TICK)
            } else {
                std::thread::sleep(CLOSED_CHECK);
                Err(RecvTimeoutError::Timeout)
            };
            match next {
                Ok(Said::Out(bytes)) => stdout.extend(bytes),
                Ok(Said::Line(text)) => {
                    line(&text);
                    tail.push_back(text);
                    if tail.len() > TAIL {
                        tail.pop_front();
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => open = false,
            }
            if ticked.elapsed() >= TICK {
                tick();
                ticked = Instant::now();
            }
            if status.is_none() {
                let mut kept = slot.kept.lock().unwrap();
                let program = kept.program.as_mut();
                status = program.expect("kept until the end").try_wait()?;
            }
            if over.is_none() {
                if status.is_some() {
                    over = Some(Instant::now());
                } else if call.limit.is_some_and(|limit| started.elapsed() > limit) {
                    // A check and a `cpersona service` command have a limit, uv has none. A
                    // hold or a start that ends here has failed, whatever it did before.
                    slot.stop();
                    stopped = Some(started.elapsed());
                    over = Some(Instant::now());
                }
            }
            if over.is_some_and(|at| at.elapsed() >= LEFT_OPEN) {
                break;
            }
        }
        slot.kept.lock().unwrap().program = None;
        if let Some(after) = stopped {
            tail.push_back(format!("stopped after {} seconds", after.as_secs()));
        }
        Ok(Output {
            success: stopped.is_none() && status.is_some_and(|s| s.success()),
            stdout,
            stderr: Vec::from(tail).join("\n"),
        })
    }
}

impl System for Host {
    fn run(
        &self,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        self.run_in(&Slot::default(), call, line, tick)
    }

    fn in_use(&self, dir: &Path) -> bool {
        #[cfg(unix)]
        {
            // Every running program's command line; CPersona's relay and service
            // are started by the absolute path of the release's Python, and uv is
            // given a path in the release or the release itself.
            let listed = ["/bin/ps", "ps"].iter().find_map(|ps| {
                Command::new(ps)
                    .args(["-A", "-ww", "-o", "args="])
                    // An AppImage's own libraries, with which the system's program can fail.
                    .env_remove("LD_LIBRARY_PATH")
                    .stdin(Stdio::null())
                    .stderr(Stdio::null())
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
            });
            let Some(listed) = listed else {
                return true;
            };
            let dir = dir.as_os_str().as_encoded_bytes();
            listed.stdout.split(|&b| b == b'\n').any(|line| {
                let mut at = line.windows(dir.len()).enumerate();
                // Not another folder, whose name begins with this one's.
                at.any(|(at, found)| {
                    found == dir && matches!(line.get(at + dir.len()), None | Some(b'/' | b' '))
                })
            })
        }
        #[cfg(not(unix))]
        {
            // Windows refuses to rename a folder while a program runs from it,
            // and a release is renamed before it is deleted.
            let _ = dir;
            false
        }
    }

    #[cfg(windows)]
    fn kept(&self, env: &Env) -> Option<terminal::Opened> {
        terminal::kept(terminal::USERS_ENVIRONMENT, env)
    }
}

/// The computer, for a setup or a check of one: its programs are kept where the app's end
/// reaches them.
pub(super) struct Reached<'a>(pub(super) &'a Slot);

impl System for Reached<'_> {
    fn run(
        &self,
        call: &Call,
        line: &mut dyn FnMut(&str),
        tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        Host.run_in(self.0, call, line, tick)
    }

    fn in_use(&self, dir: &Path) -> bool {
        Host.in_use(dir)
    }
}

/// One setup, against one layout.
pub struct Setup<'a> {
    pub sys: &'a dyn System,
    pub layout: &'a Layout,
    pub wanted: &'a Wanted,
    /// The bundled uv.
    pub uv: &'a Path,
    /// This app's environment.
    pub env: &'a Env,
}

/// The release the launcher starts, as far as its contents tell.
enum Active {
    Missing,
    /// It starts no release this app can tell is there. `named` is the one it
    /// names: on its mark line, or on Windows in the path of the Python it holds.
    /// That release's folder may be gone, or on Windows hold another launcher.
    Unknown {
        named: Option<Release>,
    },
    Release {
        release: Release,
        current: bool,
    },
}

/// A home folder of its own for one check, removed when the check ends. It is
/// made in the app's own folder, not in the system's temporary folder: on Linux
/// that is `/tmp`, shared by every user, where another user could make a folder
/// of the same name first and so choose what the check finds.
struct CheckHome(PathBuf);

impl CheckHome {
    fn new(layout: &Layout) -> io::Result<CheckHome> {
        static N: AtomicU64 = AtomicU64::new(0);
        let checks = layout.checks();
        let dir = checks.join(format!(
            "{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&checks)?;
        // Only this user writes here, so a folder of this name is one that an
        // earlier process with the same number left when it was stopped.
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir(&dir)?;
        Ok(CheckHome(dir))
    }
}

impl Drop for CheckHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Writes `bytes` to `path` through a temporary file in the same folder, so the
/// file is either the old one or the whole new one.
fn write_whole(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut temp = path.as_os_str().to_os_string();
    temp.push(".tmp");
    let temp = PathBuf::from(temp);
    fs::write(&temp, bytes)?;
    fs::rename(&temp, path)
}

impl Setup<'_> {
    fn active(&self) -> Active {
        let launcher = self.layout.launcher();
        let bytes = match fs::read(&launcher) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Active::Missing,
            Err(_) => return Active::Unknown { named: None },
        };
        match self.layout.os {
            Os::Unix => match marked_release(&bytes).map(|name| self.layout.release(name)) {
                Some(release) if release.dir.is_dir() => {
                    let current = release.launcher().is_ok_and(|b| b == bytes);
                    Active::Release { release, current }
                }
                named => Active::Unknown { named },
            },
            // On Windows the launcher is a copy of a release's own launcher. When no
            // release has that one, the path of the Python it holds still names it.
            Os::Windows => {
                let mut releases = self.layout.releases().into_iter();
                match releases.find(|r| r.launcher().is_ok_and(|b| b == bytes)) {
                    Some(release) => Active::Release {
                        release,
                        current: true,
                    },
                    None => Active::Unknown {
                        named: embedded_release(&bytes).map(|name| self.layout.release(name)),
                    },
                }
            }
        }
    }

    /// The CPersona version the launcher starts, as its release's files tell; None when
    /// it starts no release that was finished.
    pub fn installed(&self) -> Option<String> {
        match self.active() {
            Active::Release { release, .. } => release.ready().map(|r| r.cpersona),
            Active::Missing | Active::Unknown { .. } => None,
        }
    }

    /// The Python of the release the launcher starts, if that release was finished.
    pub fn python(&self) -> Option<PathBuf> {
        match self.active() {
            Active::Release { release, .. } if release.finished() => Some(release.python()),
            _ => None,
        }
    }

    /// The package of the finished release the launcher starts, and its version.
    pub fn package(&self) -> Option<(PathBuf, String)> {
        match self.active() {
            Active::Release { release, .. } => {
                Some((release.package()?, release.ready()?.cpersona))
            }
            _ => None,
        }
    }

    /// The CPersona version the release's Python reports, after importing the
    /// server; the error output when it cannot.
    fn import(&self, release: &Release) -> Result<String, String> {
        let home = CheckHome::new(self.layout).map_err(|e| format!("the check's home: {e}"))?;
        let call = import_check(release, self.env, &home.0);
        match self.sys.run(&call, &mut |_| {}, &mut || {}) {
            Ok(out) if out.success => Ok(String::from_utf8_lossy(&out.stdout).trim().to_string()),
            Ok(out) => Err(out.stderr),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Whether `launcher` starts CPersona as an AI app would start it.
    fn launches(&self, launcher: &Path) -> Result<(), String> {
        let home = CheckHome::new(self.layout).map_err(|e| format!("the check's home: {e}"))?;
        let call = launcher_check(launcher, self.env, &home.0);
        match self.sys.run(&call, &mut |_| {}, &mut || {}) {
            Ok(out) if out.success => Ok(()),
            Ok(out) => Err(out.stderr),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Whether CPersona is set up, by starting what the launcher starts.
    pub fn state(&self) -> State {
        let (release, current) = match self.active() {
            Active::Missing => return State::NotSetUp,
            Active::Unknown { .. } => {
                return State::Damaged {
                    reason: Damage::UnknownLauncher,
                };
            }
            Active::Release { release, current } => (release, current),
        };
        let Some(ready) = release.ready() else {
            return State::Damaged {
                reason: Damage::Incomplete,
            };
        };
        match self.import(&release) {
            Err(_) => {
                return State::Damaged {
                    reason: Damage::DoesNotStart,
                };
            }
            Ok(version) if version != ready.cpersona => {
                return State::Damaged {
                    reason: Damage::Changed,
                };
            }
            Ok(_) => {}
        }
        if self.launches(&self.layout.launcher()).is_err() {
            return State::Damaged {
                reason: Damage::LauncherFails,
            };
        }
        if ready.fingerprint != self.wanted.fingerprint {
            return State::OtherVersion {
                newer: newer(&ready.cpersona, &self.wanted.cpersona),
                installed: ready.cpersona,
                wanted: self.wanted.cpersona.clone(),
            };
        }
        State::Ready {
            version: ready.cpersona,
            launcher_current: current,
        }
    }

    /// Installs what the app names, or repairs or replaces what is there, and
    /// leaves the launcher starting it. Reports each stage's progress to `report`.
    /// When a newer CPersona is installed, it changes nothing unless `move_back`
    /// is true.
    pub fn run(
        &self,
        move_back: bool,
        report: &mut dyn FnMut(&Progress),
    ) -> Result<State, Failure> {
        if !self.uv.is_file() {
            return Err(Failure::new(
                Stage::Python,
                Reason::InstallerMissing,
                format!("this build carries no uv at {}", self.uv.display()),
            ));
        }
        let runtime = self.layout.runtime();
        fs::create_dir_all(&runtime)
            .map_err(|e| Failure::io(Stage::Python, "the app's data folder", &e))?;
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(self.layout.lock_file())
            .map_err(|e| Failure::io(Stage::Python, "the setup lock", &e))?;
        // Held until `lock` is dropped, however this returns; the system lets go of
        // it when the process ends, however it ends.
        let until = Instant::now() + LET_GO;
        loop {
            match lock.try_lock() {
                Ok(()) => break,
                Err(fs::TryLockError::WouldBlock) if Instant::now() < until => {
                    std::thread::sleep(CLOSED_CHECK);
                }
                Err(fs::TryLockError::WouldBlock) => {
                    return Err(Failure::new(
                        Stage::Python,
                        Reason::Busy,
                        "another setup is running",
                    ));
                }
                Err(fs::TryLockError::Error(e)) => {
                    return Err(Failure::io(Stage::Python, "the setup lock", &e));
                }
            }
        }
        let before = self.active();
        if !move_back && let Some(installed) = self.newer_installed(&before) {
            return Err(Failure::new(
                Stage::Python,
                Reason::NewerInstalled,
                format!(
                    "CPersona {installed} is installed, newer than this app's {}",
                    self.wanted.cpersona
                ),
            ));
        }
        self.sweep(&before);
        let release = match self.reusable(&before) {
            Some(release) => release,
            None => self.build(report)?,
        };
        self.switch(&release, report)?;
        let left = match before {
            Active::Release { release: left, .. } if left.name != release.name => Some(left),
            _ => None,
        };
        self.clean(&release, left.as_ref());
        drop(lock);
        Ok(State::Ready {
            version: self.wanted.cpersona.clone(),
            launcher_current: true,
        })
    }

    /// The CPersona version a setup would move back from, if the installed one is
    /// newer than this app's. It is the one the launcher starts. When the launcher
    /// is gone (a virus scanner took it, for one) or starts no release that is
    /// there, AI apps may have been running any finished release, so each counts,
    /// and so does the one the launcher names although its folder is gone.
    fn newer_installed(&self, before: &Active) -> Option<String> {
        let finished = || {
            let releases = self.layout.releases().into_iter();
            releases.filter(Release::finished).collect::<Vec<_>>()
        };
        let installed = match before {
            Active::Release { release, .. } => vec![release.clone()],
            Active::Missing => finished(),
            Active::Unknown { named } => finished().into_iter().chain(named.clone()).collect(),
        };
        installed
            .iter()
            .filter_map(Release::version)
            .find(|version| newer(version, &self.wanted.cpersona))
    }

    /// A finished release made from the app's own files that still starts: the
    /// active one first, then the newest. Using it needs no download.
    fn reusable(&self, before: &Active) -> Option<Release> {
        let mut candidates = self.layout.releases();
        candidates.reverse();
        if let Active::Release { release, .. } = before {
            candidates.retain(|r| r != release);
            candidates.insert(0, release.clone());
        }
        candidates.into_iter().find(|r| {
            r.ready().is_some_and(|ready| {
                ready.fingerprint == self.wanted.fingerprint
                    && self.import(r).is_ok_and(|v| v == ready.cpersona)
            })
        })
    }

    /// Builds a new release folder and checks it. The folders of other releases
    /// are not touched.
    fn build(&self, report: &mut dyn FnMut(&Progress)) -> Result<Release, Failure> {
        let release = self.layout.next_release(&self.wanted.cpersona);
        self.sys.step("release folder");
        fs::create_dir_all(&release.dir)
            .and_then(|()| fs::write(release.dir.join("pyproject.toml"), PYPROJECT))
            .and_then(|()| fs::write(release.dir.join("uv.lock"), LOCK))
            .map_err(|e| Failure::io(Stage::Python, "the release folder", &e))?;

        self.sys.step("python");
        if let Err(failure) = self.install_python(&release, report) {
            // uv reuses an archive in its cache without checking it again, so one
            // that arrived damaged would fail every later try too.
            let _ = fs::remove_dir_all(self.layout.python_cache());
            return Err(failure);
        }
        self.sys.step("packages");
        self.install_packages(&release, report)?;
        // Before anything of the release is started: CPersona reads it as it starts.
        self.sys.step("managed by");
        fs::write(release.managed_by(), "CPersona+\n")
            .map_err(|e| Failure::io(Stage::Packages, "the note of who manages it", &e))?;

        report(&Progress::unknown(Stage::Launcher));
        let version = self
            .import(&release)
            .map_err(|detail| Failure::new(Stage::Launcher, Reason::DoesNotStart, detail))?;
        if version != self.wanted.cpersona {
            return Err(Failure::new(
                Stage::Launcher,
                Reason::DoesNotStart,
                format!(
                    "the release reports CPersona {version}, not {}",
                    self.wanted.cpersona
                ),
            ));
        }
        let ready = Ready {
            cpersona: version,
            python: self.wanted.python.clone(),
            fingerprint: self.wanted.fingerprint.clone(),
            finished_at: now(),
        };
        self.sys.step("ready");
        let json = serde_json::to_vec_pretty(&ready).expect("ready.json serializes");
        write_whole(&release.ready_file(), &json)
            .map_err(|e| Failure::io(Stage::Launcher, "ready.json", &e))?;
        Ok(release)
    }

    fn install_python(
        &self,
        release: &Release,
        report: &mut dyn FnMut(&Progress),
    ) -> Result<(), Failure> {
        report(&Progress::unknown(Stage::Python));
        let cache = self.layout.python_cache();
        let call = python_install(self.uv, self.env, self.layout, release, self.wanted);
        // The two callbacks share the meter and the report.
        let shared = std::cell::RefCell::new((PythonMeter::default(), report));
        let out = self.sys.run(
            &call,
            &mut |line| {
                let (meter, report) = &mut *shared.borrow_mut();
                if let Some(p) = meter.line(line, bytes_under(&cache)) {
                    report(&p);
                }
            },
            &mut || {
                let (meter, report) = &mut *shared.borrow_mut();
                if let Some(p) = meter.tick(bytes_under(&cache)) {
                    report(&p);
                }
            },
        );
        finished(Stage::Python, out)
    }

    fn install_packages(
        &self,
        release: &Release,
        report: &mut dyn FnMut(&Progress),
    ) -> Result<(), Failure> {
        let dry = sync(self.uv, self.env, self.layout, release, self.wanted, true);
        let names = match self.sys.run(&dry, &mut |_| {}, &mut || {}) {
            Ok(out) if out.success => planned(&out.stdout),
            _ => None,
        };
        let mut meter = Meter {
            total: names.as_ref().map(|n| n.len() as u64),
            done: 0,
        };
        let cache = self.layout.package_cache();
        let mut measure = || Progress {
            stage: Stage::Packages,
            done: meter.measure(names.as_deref().map_or(0, |n| fetched(&cache, n))),
            total: meter.total,
            unit: meter.total.map(|_| Unit::Packages),
        };
        let mut last = measure();
        report(&last);
        let call = sync(self.uv, self.env, self.layout, release, self.wanted, false);
        let mut tick = || {
            let p = measure();
            if p != last {
                report(&p);
                last = p;
            }
        };
        let out = self.sys.run(&call, &mut |_| {}, &mut tick);
        // What came in between the last tick and uv's end.
        tick();
        finished(Stage::Packages, out)
    }

    /// Points the launcher at `release`, after checking the new launcher from its
    /// final folder. On macOS and Linux the switch is one rename. On Windows a
    /// running `.exe` cannot be replaced, only moved, so the old one is moved
    /// aside first; between the two renames there is no launcher, and when the
    /// second fails the old one is moved back.
    fn switch(&self, release: &Release, report: &mut dyn FnMut(&Progress)) -> Result<(), Failure> {
        report(&Progress::unknown(Stage::Launcher));
        let failed = |what: &str, e: io::Error| Failure::io(Stage::Launcher, what, &e);
        let bytes = release
            .launcher()
            .map_err(|e| failed("the release's launcher", e))?;
        let launcher = self.layout.launcher();
        if fs::read(&launcher).is_ok_and(|b| b == bytes) {
            return self
                .launches(&launcher)
                .map_err(|detail| Failure::new(Stage::Launcher, Reason::DoesNotStart, detail));
        }
        let staged = self.layout.staged_launcher();
        self.sys.step("stage launcher");
        fs::create_dir_all(self.layout.bin()).map_err(|e| failed("the launcher's folder", e))?;
        fs::write(&staged, &bytes).map_err(|e| failed("the new launcher", e))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&staged, fs::Permissions::from_mode(0o755))
                .map_err(|e| failed("the new launcher", e))?;
        }
        if let Err(detail) = self.launches(&staged) {
            let _ = fs::remove_file(&staged);
            return Err(Failure::new(Stage::Launcher, Reason::DoesNotStart, detail));
        }
        self.sys.step("switch");
        if self.layout.os == Os::Windows && launcher.exists() {
            let aside = self
                .layout
                .bin()
                .join(format!("cpersona.old-{}.exe", now()));
            fs::rename(&launcher, &aside).map_err(|e| failed("the old launcher", e))?;
            self.sys.step("moved aside");
            return fs::rename(&staged, &launcher).map_err(|e| {
                // The old launcher goes back, so AI apps keep starting what they
                // did. Should that fail too, there is no launcher until the next
                // setup writes one.
                let _ = fs::rename(&aside, &launcher);
                failed("the launcher", e)
            });
        }
        fs::rename(&staged, &launcher).map_err(|e| failed("the launcher", e))
    }

    /// Removes what tries that stopped or failed left, before a setup builds
    /// anything: deletions cut short, the homes of checks, and releases never
    /// finished, so failing again and again does not fill the disk. The release
    /// the launcher starts and any a running program was started from stay.
    fn sweep(&self, before: &Active) {
        self.remove_trash();
        self.remove_check_homes();
        for release in self.layout.releases() {
            let started =
                matches!(before, Active::Release { release: r, .. } if r.name == release.name);
            if started || release.finished() || self.sys.in_use(&release.dir) {
                continue;
            }
            self.discard(&release);
        }
    }

    /// Removes what is no longer needed: releases other than `active` and `left`
    /// (the one the launcher was switched away from), unless a running program
    /// was started from one; the download cache; and the old launchers. When the
    /// launcher did not move off a release, `left` is None and every finished
    /// release stays, as which one AI apps were given before cannot be told.
    /// Nothing here is needed, so a failure is left for the next run.
    fn clean(&self, active: &Release, left: Option<&Release>) {
        self.remove_trash();
        for release in self.layout.releases() {
            let kept = release.name == active.name
                || left.is_some_and(|l| l.name == release.name)
                || (left.is_none() && release.finished());
            if kept || self.sys.in_use(&release.dir) {
                continue;
            }
            self.discard(&release);
        }
        self.sys.step("clean");
        let _ = fs::remove_dir_all(self.layout.cache());
        if let Ok(entries) = fs::read_dir(self.layout.bin()) {
            for entry in entries.flatten() {
                if entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("cpersona.old-")
                {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }

    /// Deletes a release folder. It is renamed first, so a deletion that stops
    /// part way never leaves a release name on half a release.
    fn discard(&self, release: &Release) {
        let trash = self
            .layout
            .runtime()
            .join(format!(".trash-{}", release.name));
        self.sys.step("clean");
        if fs::rename(&release.dir, &trash).is_ok() {
            let _ = fs::remove_dir_all(&trash);
        }
    }

    /// Finishes the deletions an earlier run began.
    fn remove_trash(&self) {
        let Ok(entries) = fs::read_dir(self.layout.runtime()) else {
            return;
        };
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(".trash-") {
                self.sys.step("clean");
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }

    /// Removes the homes of the checks that an app was running when it ended. A
    /// check can be running now, in this app or another copy of it.
    fn remove_check_homes(&self) {
        let Ok(entries) = fs::read_dir(self.layout.checks()) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let app = name.to_str().and_then(|name| name.split_once('-'));
            let app = app.and_then(|(pid, _)| pid.parse().ok());
            if app.is_some_and(|pid| memory::of(pid).is_none()) {
                self.sys.step("clean");
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

/// The failure a uv run ended in, if it did not succeed.
fn finished(stage: Stage, out: io::Result<Output>) -> Result<(), Failure> {
    match out {
        Ok(out) if out.success => Ok(()),
        Ok(out) => Err(Failure::new(stage, reason_of(&out.stderr), out.stderr)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Err(Failure::new(
            stage,
            Reason::InstallerMissing,
            format!("uv could not be started: {e}"),
        )),
        Err(e) => Err(Failure::io(stage, "uv could not be started", &e)),
    }
}

#[cfg(test)]
pub(super) mod tests;
