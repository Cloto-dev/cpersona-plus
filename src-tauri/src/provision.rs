//! Setting CPersona up on a computer that has nothing installed.
//!
//! The app carries uv ([`SIDECAR`], next to its own executable) and two files: a
//! `pyproject.toml` that names the exact CPersona and Python versions, and the
//! `uv.lock` that pins every package with its hash. On first run uv installs that
//! Python and those packages into the app's own data folder, and the app then
//! writes a launcher at a path that does not change, which AI apps' settings will
//! point to. Nothing here writes an AI app's settings.
//!
//! Under the app's local data folder:
//!
//! - `bin/cpersona` (`cpersona.exe` on Windows): the launcher, the one file meant
//!   to stay in `bin`. [`terminal`] puts it on the user's `PATH` when they ask.
//! - `runtime/setup.lock`: held while a setup runs, in this process or another.
//! - `runtime/cache/`: uv's downloads, removed once a setup succeeds.
//! - `runtime/checks/`: a home folder for each start check, removed when the
//!   check ends, or by the next setup when the app was gone before that.
//! - `runtime/<version>-<n>/`: a release, holding its own Python, the environment
//!   CPersona runs in, and `ready.json`, written once the release has passed the
//!   start check.
//!
//! Three rules make a setup safe to run again after it stops at any point:
//!
//! - A setup that has to install builds a new release folder; it never edits one
//!   that exists. The unfinished folders of earlier tries are deleted first.
//! - The launcher is switched only to a release that has just passed the start
//!   check, and the switch is the last step.
//! - Everything else may be deleted. The active release and the one the launcher
//!   last left are kept, as an AI app left open may still run the one before, and
//!   so is any release a running program was started from.
//!
//! A setup does not replace a newer CPersona than the one this app names (another
//! copy of the app, newer, set it up) unless it is asked to move CPersona back:
//! the newer version may already have changed the store in a way the older one
//! does not read. When the launcher is gone or unknown, any finished release
//! counts as the installed one.
//!
//! This file holds what can be decided without running anything: the wanted
//! versions, the folder layout, each uv call as data, the launcher's contents and
//! the reading of uv's output. [`runner`] runs them.

pub mod first_run;
mod runner;
pub mod terminal;

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, TryLockError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};

use crate::connections::write::switch::pinned;
pub use runner::Output;
pub(crate) use runner::{Host, Slot, System};
use runner::{Reached, Setup};

/// The CPersona version and Python this app installs, and the lock that pins the
/// rest. Both are compiled in, so a checkout needs no resource path to find them.
pub const PYPROJECT: &str = include_str!("../runtime/pyproject.toml");
pub const LOCK: &str = include_str!("../runtime/uv.lock");

/// uv's name next to the app's executable, as Tauri's `externalBin` places it
/// (tauri.bundle.conf.json; scripts/fetch-uv.mjs fetches it). Not plain `uv`:
/// Linux packages put sidecars in `/usr/bin`, beside the user's own uv.
pub const SIDECAR: &str = "cpersona-plus-uv";

/// The line of the launcher (macOS and Linux) that names the release it starts.
/// Later versions of the app keep this line, so any of them can tell which release
/// a launcher written by another starts.
const MARK: &str = "# cpersona-plus release: ";

/// The event a running setup reports its progress on.
pub const PROGRESS_EVENT: &str = "provision-progress";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Unix,
    Windows,
}

impl Os {
    pub const HERE: Os = if cfg!(windows) { Os::Windows } else { Os::Unix };

    fn exe(self, name: &str) -> String {
        match self {
            Os::Unix => name.to_string(),
            Os::Windows => format!("{name}.exe"),
        }
    }
}

/// The system, for what differs between macOS and Linux too: where the AI apps are and keep
/// their settings, and what a terminal starts from. A setup differs by [`Os`] alone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    Mac,
    Linux,
    Windows,
}

impl Platform {
    pub const HERE: Platform = if cfg!(windows) {
        Platform::Windows
    } else if cfg!(target_os = "macos") {
        Platform::Mac
    } else {
        Platform::Linux
    };
}

/// What this app installs.
#[derive(Clone, Debug, PartialEq)]
pub struct Wanted {
    pub cpersona: String,
    pub python: String,
    /// SHA-256 of what the shipped `pyproject.toml` says (see [`canonical`], so a
    /// comment is not part of it) and of `uv.lock`. A release made from other
    /// files is another version, even with the same CPersona (a dependency's fix
    /// changes only the lock).
    pub fingerprint: String,
}

impl Wanted {
    /// What this build of the app installs.
    pub fn shipped() -> Wanted {
        Wanted::parse(PYPROJECT, LOCK)
            .expect("the shipped pyproject.toml names CPersona and Python")
    }

    /// The versions `pyproject` names exactly: `cpersona==X`, with or without extras, and
    /// `requires-python = "==Y"`.
    pub fn parse(pyproject: &str, lock: &str) -> Result<Wanted, String> {
        let said = pyproject
            .parse::<toml::Table>()
            .map(toml::Value::Table)
            .map_err(|e| format!("pyproject.toml is not TOML: {e}"))?;
        let project = said
            .get("project")
            .and_then(toml::Value::as_table)
            .ok_or("pyproject.toml has no [project] table")?;
        let cpersona = project
            .get("dependencies")
            .and_then(toml::Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(toml::Value::as_str)
            .find_map(pinned)
            .ok_or("pyproject.toml does not pin cpersona with ==")?;
        let python = project
            .get("requires-python")
            .and_then(toml::Value::as_str)
            .and_then(|r| r.trim().strip_prefix("=="))
            .ok_or("pyproject.toml does not pin Python with ==")?;
        Ok(Wanted {
            cpersona,
            python: python.trim().to_string(),
            fingerprint: fingerprint(&canonical(&said)?, lock),
        })
    }
}

/// Whether `lock` installs `package`. That another package names it, for an extra that is not
/// installed, is not enough.
fn locks(lock: &str, package: &str) -> bool {
    let lock = lock.parse::<toml::Table>().unwrap_or_default();
    let packages = lock.get("package").and_then(toml::Value::as_array);
    let mut names = packages.into_iter().flatten().map(|p| p.get("name"));
    names.any(|name| name.and_then(toml::Value::as_str) == Some(package))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// What a TOML value says, in a form of this app's own: a letter for its kind,
/// then either its length in bytes and its text, or the number of its parts and
/// the parts, a table's sorted by key. How the file spells it (comments, spacing,
/// quotes, the order of keys) is not part of it.
///
/// The fingerprint is made from it, so writing the same contents in another form
/// would make every user's next setup download everything again. That is why it
/// does not use the TOML library's writer or order of keys, which can change with
/// the library's version and with the features other packages turn on. Floats and
/// dates, which the file does not hold, are refused.
fn canonical(value: &toml::Value) -> Result<String, String> {
    let text = |kind: char, text: &str| format!("{kind}{}:{text}", text.len());
    Ok(match value {
        toml::Value::String(s) => text('s', s),
        toml::Value::Integer(n) => text('i', &n.to_string()),
        toml::Value::Boolean(b) => text('b', &b.to_string()),
        toml::Value::Array(items) => {
            let parts: String = items.iter().map(canonical).collect::<Result<_, _>>()?;
            format!("a{}:{parts}", items.len())
        }
        toml::Value::Table(table) => {
            let mut entries: Vec<_> = table.iter().collect();
            entries.sort_by_key(|(key, _)| *key);
            let parts: String = entries
                .into_iter()
                .map(|(key, value)| Ok(text('k', key) + &canonical(value)?))
                .collect::<Result<_, String>>()?;
            format!("t{}:{parts}", table.len())
        }
        toml::Value::Float(_) | toml::Value::Datetime(_) => {
            return Err(format!(
                "pyproject.toml holds a {}, which the fingerprint has no form for",
                value.type_str()
            ));
        }
    })
}

fn fingerprint(pyproject: &str, lock: &str) -> String {
    let mut hash = Sha256::new();
    for part in [pyproject, lock] {
        hash.update((part.len() as u64).to_be_bytes());
        hash.update(part.as_bytes());
    }
    hex(&hash.finalize())
}

/// A CPersona version, ordered as PEP 440 orders it, for the forms CPersona's
/// versions take: release numbers, then an optional pre-release (`aN`, `bN`,
/// `rcN`), post-release (`.postN`) and development release (`.devN`). Other forms
/// (an epoch, a local part, spellings PyPI writes in another way) are not read.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Version {
    /// Without trailing zeros, as `2.7` and `2.7.0` are the same version.
    release: Vec<u64>,
    pre: Pre,
    /// None sorts first: a post-release comes after its release.
    post: Option<u64>,
    dev: Dev,
}

/// The pre-release part, in PEP 440's order.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Pre {
    /// A development release of a final release (`2.7.0.dev1`), which comes before
    /// its pre-releases.
    DevOfFinal,
    /// `a` = 0, `b` = 1, `rc` = 2, then the number.
    Tagged(u8, u64),
    Absent,
}

/// The development part: a development release comes before what it leads to.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Dev {
    Tagged(u64),
    Absent,
}

/// Whether `text` is a CPersona version that can be compared with another.
pub fn is_version(text: &str) -> bool {
    Version::parse(text).is_some()
}

/// The digits at the start of `text`, and what follows them.
fn leading_number(text: &str) -> Option<(u64, &str)> {
    let end = text
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(text.len());
    if end == 0 {
        return None;
    }
    Some((text[..end].parse().ok()?, &text[end..]))
}

/// The number after `tag` at the start of `rest`, moving `rest` past both; None
/// when `rest` does not start with `tag`, Err when no number follows it.
fn tagged(rest: &mut &str, tag: &str) -> Result<Option<u64>, ()> {
    let Some(after) = rest.strip_prefix(tag) else {
        return Ok(None);
    };
    let (n, tail) = leading_number(after).ok_or(())?;
    *rest = tail;
    Ok(Some(n))
}

impl Version {
    fn parse(text: &str) -> Option<Version> {
        let (first, mut rest) = leading_number(text)?;
        let mut release = vec![first];
        while let Some((n, tail)) = rest.strip_prefix('.').and_then(leading_number) {
            release.push(n);
            rest = tail;
        }
        while release.len() > 1 && release.last() == Some(&0) {
            release.pop();
        }
        let mut pre = None;
        for (tag, phase) in [("a", 0), ("b", 1), ("rc", 2)] {
            if let Some(n) = tagged(&mut rest, tag).ok()? {
                pre = Some((phase, n));
                break;
            }
        }
        let post = tagged(&mut rest, ".post").ok()?;
        let dev = tagged(&mut rest, ".dev").ok()?;
        if !rest.is_empty() {
            return None;
        }
        let pre = match (pre, post, dev) {
            (Some((phase, n)), _, _) => Pre::Tagged(phase, n),
            (None, None, Some(_)) => Pre::DevOfFinal,
            (None, _, _) => Pre::Absent,
        };
        Some(Version {
            release,
            pre,
            post,
            dev: dev.map_or(Dev::Absent, Dev::Tagged),
        })
    }
}

/// Whether CPersona `installed` is newer than `wanted`. A version that cannot be
/// read counts as newer unless it is the same text: whether a setup would move
/// CPersona back is then not known, and moving back is the change a store may not
/// survive.
pub fn newer(installed: &str, wanted: &str) -> bool {
    match (Version::parse(installed), Version::parse(wanted)) {
        (Some(installed), Some(wanted)) => installed > wanted,
        _ => installed != wanted,
    }
}

/// Whether CPersona `version` is known to be older than `than`: a version that cannot be
/// read is not, as one CPersona cannot read is not replaced either.
pub fn older(version: &str, than: &str) -> bool {
    match (Version::parse(version), Version::parse(than)) {
        (Some(version), Some(than)) => version < than,
        _ => false,
    }
}

/// Where everything lives, under one folder of the app's own.
#[derive(Clone, Debug)]
pub struct Layout {
    root: PathBuf,
    os: Os,
}

impl Layout {
    pub fn new(root: PathBuf, os: Os) -> Layout {
        Layout { root, os }
    }

    fn bin(&self) -> PathBuf {
        self.root.join("bin")
    }

    /// The launcher AI apps' settings start; its path never changes.
    pub fn launcher(&self) -> PathBuf {
        self.bin().join(self.os.exe("cpersona"))
    }

    /// Where a new launcher is written and checked before it replaces the old one.
    fn staged_launcher(&self) -> PathBuf {
        match self.os {
            Os::Unix => self.bin().join(".cpersona.new"),
            Os::Windows => self.bin().join("cpersona.new.exe"),
        }
    }

    fn runtime(&self) -> PathBuf {
        self.root.join("runtime")
    }

    fn lock_file(&self) -> PathBuf {
        self.runtime().join("setup.lock")
    }

    fn cache(&self) -> PathBuf {
        self.runtime().join("cache")
    }

    /// Where each start check gets a home folder of its own.
    fn checks(&self) -> PathBuf {
        self.runtime().join("checks")
    }

    /// uv keeps the Python archive here (`UV_PYTHON_CACHE_DIR`), and writes the
    /// download here while it comes in.
    fn python_cache(&self) -> PathBuf {
        self.cache().join("python")
    }

    /// uv's cache of packages (`UV_CACHE_DIR`).
    fn package_cache(&self) -> PathBuf {
        self.cache().join("uv")
    }

    fn release(&self, name: &str) -> Release {
        Release {
            name: name.to_string(),
            dir: self.runtime().join(name),
            os: self.os,
        }
    }

    /// The release folders, by name.
    fn releases(&self) -> Vec<Release> {
        let Ok(entries) = fs::read_dir(self.runtime()) else {
            return Vec::new();
        };
        let mut found: Vec<Release> = entries
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| release_number(name).is_some())
            .map(|name| self.release(&name))
            .collect();
        found.sort_by(|a, b| a.name.cmp(&b.name));
        found
    }

    /// A name no release folder has had yet for `version`: one past the highest.
    fn next_release(&self, version: &str) -> Release {
        let n = self
            .releases()
            .iter()
            .filter_map(|r| {
                let (v, n) = release_number(&r.name)?;
                (v == version).then_some(n)
            })
            .max()
            .unwrap_or(0);
        self.release(&format!("{version}-{}", n + 1))
    }
}

/// A release folder's name split into its CPersona version and its number.
fn release_number(name: &str) -> Option<(&str, u32)> {
    let (version, n) = name.rsplit_once('-')?;
    let version_ok = !version.is_empty()
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '_'));
    if !version_ok || !n.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((version, n.parse().ok()?))
}

/// One release folder.
#[derive(Clone, Debug, PartialEq)]
pub struct Release {
    pub name: String,
    pub dir: PathBuf,
    os: Os,
}

impl Release {
    /// `UV_PYTHON_INSTALL_DIR` for this release: its own Python.
    fn python_dir(&self) -> PathBuf {
        self.dir.join("python")
    }

    fn venv(&self) -> PathBuf {
        self.dir.join(".venv")
    }

    /// The Python of the environment CPersona is installed in.
    fn python(&self) -> PathBuf {
        match self.os {
            Os::Unix => self.venv().join("bin").join("python"),
            Os::Windows => self.venv().join("Scripts").join("python.exe"),
        }
    }

    /// uv's own `cpersona.exe` for this environment, which holds the absolute path
    /// of the environment's Python, so a copy of it starts this release from
    /// anywhere.
    fn console_script(&self) -> PathBuf {
        self.venv().join("Scripts").join("cpersona.exe")
    }

    /// The file that tells CPersona a program manages the environment it is in. Its first
    /// line is that program's name. A CPersona that knows the file leaves updating to the
    /// program: it asks no server for updates and offers no command to install one. Older
    /// ones do not look for it.
    fn managed_by(&self) -> PathBuf {
        self.venv().join("cpersona-managed-by")
    }

    fn ready_file(&self) -> PathBuf {
        self.dir.join("ready.json")
    }

    /// Whether the release was ever finished. `ready.json` is put in place only
    /// after the start check, so one that is there proves it even when it cannot be
    /// read (a power cut can leave it empty).
    fn finished(&self) -> bool {
        self.ready_file().exists()
    }

    /// What `ready.json` says, if the release was finished and it can be read.
    fn ready(&self) -> Option<Ready> {
        serde_json::from_slice(&fs::read(self.ready_file()).ok()?).ok()
    }

    /// The release's CPersona version: the one `ready.json` records, or the one in
    /// the folder's name when that cannot be read.
    fn version(&self) -> Option<String> {
        self.ready()
            .map(|ready| ready.cpersona)
            .or_else(|| release_number(&self.name).map(|(version, _)| version.to_string()))
    }

    /// The folder CPersona's package is in, with the parts of the agent plugin it carries.
    fn package(&self) -> Option<PathBuf> {
        let lib = match self.os {
            Os::Unix => self.venv().join("lib"),
            Os::Windows => self.venv().join("Lib"),
        };
        let python = |e: fs::DirEntry| {
            let name = e.file_name();
            (name.to_string_lossy().starts_with("python3")).then(|| e.path())
        };
        let packages = match self.os {
            Os::Unix => fs::read_dir(lib).ok()?.flatten().find_map(python)?,
            Os::Windows => lib,
        };
        let package = packages.join("site-packages").join("cpersona");
        package.is_dir().then_some(package)
    }

    /// The launcher that starts this release.
    fn launcher(&self) -> std::io::Result<Vec<u8>> {
        match self.os {
            Os::Unix => Ok(launcher_script(&self.name, &self.python())),
            Os::Windows => fs::read(self.console_script()),
        }
    }
}

/// Written into a release once it has passed the start check. Read loosely: a
/// later app may add fields.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ready {
    pub cpersona: String,
    pub python: String,
    pub fingerprint: String,
    /// Seconds since 1970, for a person looking into the folder. Which release is
    /// kept as the one before does not depend on it.
    #[serde(default)]
    pub finished_at: u64,
}

/// A path quoted for `sh`, whatever characters it holds.
pub fn sh_quoted(path: &Path) -> Vec<u8> {
    let mut out = vec![b'\''];
    for &b in path.as_os_str().as_encoded_bytes() {
        if b == b'\'' {
            out.extend_from_slice(b"'\\''");
        } else {
            out.push(b);
        }
    }
    out.push(b'\'');
    out
}

/// The launcher for macOS and Linux: a script that starts the release's Python on
/// CPersona with the arguments it was given, in its own process (`exec`), so an AI
/// app sees CPersona's own exit code and process id. It drops the two settings
/// that would make that Python load another Python's library, and `-P` keeps the
/// folder the AI app starts it in off the import path, as CPersona does when it
/// starts its own service.
fn launcher_script(name: &str, python: &Path) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"#!/bin/sh\n");
    out.extend_from_slice(format!("{MARK}{name}\n").as_bytes());
    out.extend_from_slice(
        b"# Starts the CPersona that CPersona+ installed. CPersona+ replaces this\n\
          # file when it installs another version.\n\
          unset PYTHONHOME PYTHONPATH\n\
          exec ",
    );
    out.extend_from_slice(&sh_quoted(python));
    out.extend_from_slice(b" -P -m cpersona \"$@\"\n");
    out
}

/// The release a launcher (macOS and Linux) names on its mark line.
fn marked_release(launcher: &[u8]) -> Option<&str> {
    launcher
        .split(|&b| b == b'\n')
        .find_map(|line| line.strip_prefix(MARK.as_bytes()))
        .and_then(|name| std::str::from_utf8(name).ok())
        .filter(|name| release_number(name).is_some())
}

/// The release a launcher (Windows) holds the Python of. uv writes that path into
/// it as plain UTF-8, `...\<release>\.venv\Scripts\python.exe`; the live test
/// checks that on a real one, as another uv may write it another way. Only the
/// folder that holds `.venv` is read, so it does not matter how the ones above it
/// are spelled.
fn embedded_release(launcher: &[u8]) -> Option<&str> {
    let parts: Vec<&[u8]> = launcher.split(|b| b"\\/".contains(b)).collect();
    parts
        .windows(2)
        .rev()
        .filter(|pair| pair[1] == b".venv")
        .filter_map(|pair| std::str::from_utf8(pair[0]).ok())
        .find(|name| release_number(name).is_some())
}

/// One program to run, with everything it is given. The environment is complete:
/// the program gets nothing else from this process.
#[derive(Clone, Debug, PartialEq)]
pub struct Call {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub env: Vec<(OsString, OsString)>,
    /// How long it may run before it is stopped; None for uv, whose downloads take
    /// as long as the connection needs.
    pub limit: Option<std::time::Duration>,
    /// What it starts is a part of its work and is stopped with it. That is so of some
    /// programs whatever this says ([`runner::is_whole`]).
    pub whole: bool,
}

/// The inherited environment, as `(name, value)`.
pub type Env = [(OsString, OsString)];

fn upper(name: &OsStr) -> String {
    name.to_string_lossy().to_ascii_uppercase()
}

/// The environment this app was started with, for the programs it runs.
pub(crate) fn inherited() -> Vec<(OsString, OsString)> {
    let env = std::env::vars_os().collect();
    match std::env::current_exe() {
        Ok(app) => outside_appimage(env, &app),
        Err(_) => env,
    }
}

/// `env` without what the AppImage that `app` runs from sets for the app alone. Those are
/// places inside it: another program would load its libraries and modules from there, and they
/// are gone when the app ends. The AppImage's runtime, its AppRun and Tauri's GTK plugin set
/// them, before what was there. After an update that has the places of the version before,
/// which started this one. A browser is started by the opener plugin and gets the app's own
/// environment, so `installer/linux/xdg-open` does the same for it.
fn outside_appimage(env: Vec<(OsString, OsString)>, app: &Path) -> Vec<(OsString, OsString)> {
    // What they set that is no place inside: where the AppImage is and was started, how the
    // app looks, and one for Python.
    const OTHERS: [&str; 5] = [
        "APPIMAGE",
        "ARGV0",
        "OWD",
        "GTK_THEME",
        "PYTHONDONTWRITEBYTECODE",
    ];
    let told = env.iter().find(|(name, _)| name == "APPDIR");
    let told = told.map(|(_, folder)| PathBuf::from(folder));
    // AppRun goes by the folder's real path, and the others by the one they are told.
    let folders = told.and_then(|told| Some([std::fs::canonicalize(&told).ok()?, told]));
    let folders = folders.filter(|[real, _]| app.starts_with(real.join("usr/bin")));
    let Some(folders) = folders else {
        return env;
    };
    // The runtime gives the folder of each AppImage such a name.
    let is_mount = |part: std::path::Component| {
        let name = part.as_os_str().as_encoded_bytes();
        name.starts_with(b".mount_") || name.starts_with(b"appimage_extracted_")
    };
    let inside = |dir: &PathBuf| {
        folders.iter().any(|folder| dir.starts_with(folder)) || dir.components().any(is_mount)
    };
    env.into_iter()
        .filter(|(name, _)| !OTHERS.iter().any(|other| name == other))
        .filter_map(|(name, value)| {
            let dirs: Vec<_> = std::env::split_paths(&value).collect();
            if !dirs.iter().any(inside) {
                return Some((name, value));
            }
            // The GTK plugin puts `/usr/share` into `XDG_DATA_DIRS` too, right after its own,
            // and there it is not the user's.
            let mut is_after_own = false;
            let is_kept = |dir: &PathBuf| {
                let is_own = inside(dir);
                let is_plugins = is_after_own && dir == Path::new("/usr/share");
                is_after_own = is_own;
                !is_own && !is_plugins && !dir.as_os_str().is_empty()
            };
            let kept = std::env::join_paths(dirs.into_iter().filter(is_kept)).ok()?;
            (!kept.is_empty()).then_some((name, kept))
        })
        .collect()
}

/// Whether a variable is dropped before uv or the start check runs: settings for
/// uv, pip and Python themselves, another environment's, CPersona's and its
/// embedding client's (so the check sees CPersona's defaults), and the library
/// path a Linux AppImage sets for its own libraries. Proxy and certificate
/// settings stay, as a company network needs them.
fn dropped(name: &OsStr) -> bool {
    let name = upper(name);
    ["UV_", "PIP_", "PYTHON", "CPERSONA_", "EMBEDDING_"]
        .iter()
        .any(|p| name.starts_with(p))
        || ["VIRTUAL_ENV", "CONDA_PREFIX", "LD_LIBRARY_PATH"].contains(&name.as_str())
}

fn with(mut env: Vec<(OsString, OsString)>, set: &[(&str, &OsStr)]) -> Vec<(OsString, OsString)> {
    for (name, value) in set {
        env.retain(|(n, _)| upper(n) != *name);
        env.push((OsString::from(name), value.to_os_string()));
    }
    env
}

/// The environment uv runs in. `UV_NO_CONFIG` keeps the user's own uv settings
/// (another package index, for one) out; it also drops the project's `[tool.uv]`
/// settings, which is why `--no-build` is given on the command line. The Python
/// folder is set for both stages: without it, the packages stage looks for Python
/// in uv's folder in the user's home, not in the release.
fn uv_env(inherited: &Env, layout: &Layout, release: &Release) -> Vec<(OsString, OsString)> {
    let kept = inherited
        .iter()
        .filter(|(n, _)| !dropped(n))
        .cloned()
        .collect();
    with(
        kept,
        &[
            ("UV_NO_CONFIG", OsStr::new("1")),
            // The system's certificates, so a company network that inspects
            // connections works for uv when it works for the browser.
            ("UV_SYSTEM_CERTS", OsStr::new("1")),
            ("UV_CACHE_DIR", layout.package_cache().as_os_str()),
            ("UV_PYTHON_CACHE_DIR", layout.python_cache().as_os_str()),
            ("UV_PYTHON_INSTALL_DIR", release.python_dir().as_os_str()),
        ],
    )
}

fn args(list: &[&OsStr]) -> Vec<OsString> {
    list.iter().map(|a| a.to_os_string()).collect()
}

/// The Python stage: the release's own Python, with no command added to the
/// user's PATH and nothing written to the Windows registry.
fn python_install(
    uv: &Path,
    inherited: &Env,
    layout: &Layout,
    release: &Release,
    wanted: &Wanted,
) -> Call {
    Call {
        program: uv.to_path_buf(),
        args: args(&[
            "python".as_ref(),
            "install".as_ref(),
            wanted.python.as_ref(),
            // As in the environment. On the command line it also tells a later setup that
            // this uv works in the release, if the app is gone ([`System::in_use`]).
            "--install-dir".as_ref(),
            release.python_dir().as_ref(),
            "--no-bin".as_ref(),
            "--no-registry".as_ref(),
            "--color".as_ref(),
            "never".as_ref(),
        ]),
        env: uv_env(inherited, layout, release),
        limit: None,
        whole: false,
    }
}

/// The packages stage: exactly what the lock names (`--frozen`), no package built
/// from source, into the release's environment, with the release's Python only.
/// With `dry_run`, uv only reports what it would install, as JSON.
fn sync(
    uv: &Path,
    inherited: &Env,
    layout: &Layout,
    release: &Release,
    wanted: &Wanted,
    dry_run: bool,
) -> Call {
    let mut list: Vec<&OsStr> = vec![
        "sync".as_ref(),
        "--frozen".as_ref(),
        "--no-dev".as_ref(),
        "--no-build".as_ref(),
        "--managed-python".as_ref(),
        "--no-python-downloads".as_ref(),
        "--python".as_ref(),
        wanted.python.as_ref(),
        "--project".as_ref(),
        release.dir.as_os_str(),
        "--color".as_ref(),
        "never".as_ref(),
    ];
    if dry_run {
        list.extend::<[&OsStr; 5]>([
            "--dry-run".as_ref(),
            "--output-format".as_ref(),
            "json".as_ref(),
            // The JSON output is marked experimental; this keeps uv's notice about
            // that out of the error output read for failures.
            "--preview-features".as_ref(),
            "json-output".as_ref(),
        ]);
    }
    Call {
        program: uv.to_path_buf(),
        args: args(&list),
        env: uv_env(inherited, layout, release),
        limit: None,
        whole: false,
    }
}

/// The checks run with a home folder of their own, so nothing CPersona does on
/// start (it reads its settings from `~/.cpersona`) touches the user's.
fn check_home(env: Vec<(OsString, OsString)>, home: &Path) -> Vec<(OsString, OsString)> {
    let services = home.join("services");
    with(
        env,
        &[
            ("HOME", home.as_os_str()),
            ("USERPROFILE", home.as_os_str()),
            ("CPERSONA_SERVICE_DIR", services.as_os_str()),
        ],
    )
}

const CHECK_LIMIT: std::time::Duration = std::time::Duration::from_secs(120);

/// Asks the release's own Python for the CPersona version it has, after importing
/// the server and everything it uses, so a package file that is gone shows. `-I`
/// keeps Python's own settings and the working folder out.
fn import_check(release: &Release, inherited: &Env, home: &Path) -> Call {
    let kept = inherited
        .iter()
        .filter(|(n, _)| !dropped(n))
        .cloned()
        .collect();
    Call {
        program: release.python(),
        args: args(&[
            "-I".as_ref(),
            "-c".as_ref(),
            "import importlib.metadata, cpersona.server; print(importlib.metadata.version('cpersona'))"
                .as_ref(),
        ]),
        env: check_home(kept, home),
        limit: Some(CHECK_LIMIT),
        whole: false,
    }
}

/// Starts a launcher the way an AI app does, with this app's environment as it is
/// (Python's own settings included), on a command that only lists services. Only
/// CPersona's settings are left out, and its home and services folder are the
/// check's own.
fn launcher_check(launcher: &Path, inherited: &Env, home: &Path) -> Call {
    let kept = inherited
        .iter()
        .filter(|(n, _)| {
            let n = upper(n);
            !n.starts_with("CPERSONA_") && !n.starts_with("EMBEDDING_")
        })
        .cloned()
        .collect();
    Call {
        program: launcher.to_path_buf(),
        args: args(&["service".as_ref(), "list".as_ref()]),
        env: check_home(kept, home),
        limit: Some(CHECK_LIMIT),
        whole: false,
    }
}

/// The two folder settings the app itself follows to find the services and the stores, so
/// that CPersona looks in the same place when the environment moves them.
const FOLDER_SETTINGS: [&str; 2] = ["CPERSONA_SERVICE_DIR", "CPERSONA_DASHBOARD_STORES_PATH"];

/// `launcher` with `words`, for a command that acts on the user's services. A service it
/// starts goes on without the app, so what describes this app's process is left out: the
/// settings of a store (CPersona notes each store's own), and what a package of this app
/// or a developer's shell set for other programs.
fn cpersona_call(
    launcher: &Path,
    inherited: &Env,
    words: &[&str],
    limit: std::time::Duration,
) -> Call {
    let kept = inherited
        .iter()
        .filter(|(n, _)| !dropped(n) || FOLDER_SETTINGS.contains(&upper(n).as_str()))
        .cloned()
        .collect();
    Call {
        program: launcher.to_path_buf(),
        args: words.iter().map(OsString::from).collect(),
        env: kept,
        limit: Some(limit),
        whole: false,
    }
}

/// Run the CPersona this app set up, through its `launcher`, to its end.
pub fn run_cpersona(
    launcher: &Path,
    words: &[&str],
    limit: std::time::Duration,
) -> std::io::Result<Output> {
    let env = inherited();
    let call = cpersona_call(launcher, &env, words, limit);
    Host.run(&call, &mut |_| {}, &mut || {})
}

/// The stages a setup reports.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Python,
    Packages,
    /// The start check and the switch of the launcher.
    Launcher,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Unit {
    Bytes,
    Packages,
}

/// How far a stage is. `done` and `total` are both None while the amount is not
/// known (the stage's start, unpacking Python, the start check); no percentage is
/// made up for them.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Progress {
    pub stage: Stage,
    pub done: Option<u64>,
    pub total: Option<u64>,
    pub unit: Option<Unit>,
}

impl Progress {
    fn unknown(stage: Stage) -> Progress {
        Progress {
            stage,
            done: None,
            total: None,
            unit: None,
        }
    }
}

/// A count that never goes down and never passes its total.
#[derive(Default)]
struct Meter {
    total: Option<u64>,
    done: u64,
}

impl Meter {
    fn measure(&mut self, now: u64) -> Option<u64> {
        let total = self.total?;
        self.done = self.done.max(now.min(total));
        Some(self.done)
    }
}

/// The Python stage's progress. The total is the size uv announces for the
/// archive; what is done is the size of what uv has written to its cache so far,
/// where it downloads the archive. Unpacking has no amount to report.
#[derive(Default)]
struct PythonMeter {
    meter: Meter,
    unpacking: bool,
    last: Option<Progress>,
}

impl PythonMeter {
    /// What a line of uv's error output changes; `cached` is the cache's size now.
    fn line(&mut self, line: &str, cached: u64) -> Option<Progress> {
        if unpacking(line) {
            self.unpacking = true;
            return self.changed(Progress::unknown(Stage::Python));
        }
        if self.unpacking {
            return None;
        }
        if let Some(size) = download_size(line) {
            self.meter.total = Some(size);
        }
        // Any line is a moment to measure: uv's line when the download is
        // complete comes after the last tick can have seen it.
        self.tick(cached)
    }

    /// The progress now, if it changed.
    fn tick(&mut self, cached: u64) -> Option<Progress> {
        if self.unpacking || self.meter.total.is_none() {
            return None;
        }
        let p = Progress {
            stage: Stage::Python,
            done: self.meter.measure(cached),
            total: self.meter.total,
            unit: Some(Unit::Bytes),
        };
        self.changed(p)
    }

    fn changed(&mut self, p: Progress) -> Option<Progress> {
        if self.last.as_ref() == Some(&p) {
            return None;
        }
        self.last = Some(p.clone());
        Some(p)
    }
}

fn without_colors(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The size uv announces for a download, from its line
/// `Downloading <name> (21.9MiB)`. uv writes the line only for a download over
/// 1 MiB, and rounds it to a tenth.
fn download_size(line: &str) -> Option<u64> {
    let line = without_colors(line);
    let rest = line.trim().strip_prefix("Downloading ")?;
    let size = rest.strip_suffix(')')?.rsplit_once('(')?.1.trim();
    let split = size.find(|c: char| !(c.is_ascii_digit() || c == '.'))?;
    let (number, unit) = size.split_at(split);
    let scale: u64 = match unit.trim() {
        "B" => 1,
        "KiB" => 1 << 10,
        "MiB" => 1 << 20,
        "GiB" => 1 << 30,
        _ => return None,
    };
    let number: f64 = number.parse().ok()?;
    Some((number * scale as f64).round() as u64)
}

/// uv's line when it starts unpacking an archive, which has no amount to report.
fn unpacking(line: &str) -> bool {
    without_colors(line).trim_start().starts_with("Extracting ")
}

/// The packages `uv sync --dry-run --output-format json` would install. None when
/// the answer is not in the (experimental) form this was written against, so a
/// changed form shows as an unknown amount rather than a wrong one.
fn planned(json: &[u8]) -> Option<Vec<String>> {
    let value: serde_json::Value = serde_json::from_slice(json).ok()?;
    if value.pointer("/schema/version")?.as_str()? != "preview" {
        return None;
    }
    value
        .pointer("/sync/changes")?
        .as_array()?
        .iter()
        .filter(|c| c.get("action").and_then(|a| a.as_str()) != Some("removed"))
        .map(|c| c.get("name")?.as_str().map(str::to_string))
        .collect()
}

/// How many of `names` uv has finished downloading: a package's folder in uv's
/// cache gets an `.http` file (its cache policy) once a download is complete,
/// while one that is still coming in or failed its hash has only a `.lock`.
fn fetched(cache: &Path, names: &[String]) -> u64 {
    let Ok(buckets) = fs::read_dir(cache) else {
        return 0;
    };
    let buckets: Vec<PathBuf> = buckets
        .flatten()
        .filter(|b| b.file_name().to_string_lossy().starts_with("wheels-v"))
        .map(|b| b.path().join("pypi"))
        .collect();
    names
        .iter()
        .filter(|name| {
            buckets.iter().any(|b| {
                fs::read_dir(b.join(name.as_str())).is_ok_and(|files| {
                    files
                        .flatten()
                        .any(|f| f.path().extension().is_some_and(|x| x == "http"))
                })
            })
        })
        .count() as u64
}

/// The size of every file under `dir`.
fn bytes_under(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => bytes_under(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// Why a setup stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    /// This build carries no uv (a development build without the sidecar).
    InstallerMissing,
    /// Another setup is running, in this app or another copy of it.
    Busy,
    /// A download could not connect or was cut off.
    Network,
    /// What arrived is not what was pinned: its hash differs, or the archive
    /// cannot be unpacked.
    HashMismatch,
    DiskFull,
    Permission,
    /// Everything installed, but CPersona or its launcher does not start.
    DoesNotStart,
    /// A newer CPersona than this app installs is there, and the setup was not
    /// asked to move CPersona back.
    NewerInstalled,
    Other,
}

/// A setup that stopped: at which stage, why, and the last lines of what the
/// program said. A failure before any stage began names the first.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Failure {
    pub stage: Stage,
    pub reason: Reason,
    pub detail: String,
}

impl Failure {
    fn new(stage: Stage, reason: Reason, detail: impl Into<String>) -> Failure {
        Failure {
            stage,
            reason,
            detail: redacted(&detail.into()),
        }
    }

    fn io(stage: Stage, what: &str, e: &std::io::Error) -> Failure {
        let reason = match e.kind() {
            std::io::ErrorKind::PermissionDenied => Reason::Permission,
            std::io::ErrorKind::StorageFull => Reason::DiskFull,
            _ => reason_of(&e.to_string()),
        };
        Failure::new(stage, reason, format!("{what}: {e}"))
    }
}

/// The reason a failed uv run gives, from its error output. The words are uv's
/// and the system's (Rust's `std::io::Error` text on each OS).
pub(crate) fn reason_of(text: &str) -> Reason {
    let text = text.to_ascii_lowercase();
    let any = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if any(&[
        "no space left on device",
        "not enough space on the disk",
        "os error 28",
        "os error 112",
    ]) {
        Reason::DiskFull
    } else if any(&[
        "permission denied",
        "access is denied",
        "os error 13",
        "os error 5)",
    ]) {
        Reason::Permission
    } else if any(&["hash mismatch", "failed to extract archive"]) {
        Reason::HashMismatch
    } else if any(&[
        "error sending request",
        "failed to fetch",
        "failed to download",
        "tcp connect error",
        "dns error",
        "connection refused",
        "connection reset",
        "timed out",
        "unexpected end of file",
    ]) {
        Reason::Network
    } else {
        Reason::Other
    }
}

/// `text` with any password in an address (`scheme://user:password@host`, as a
/// proxy setting can hold) replaced, so a failure shown on screen carries none.
pub(crate) fn redacted(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (head, tail) = rest.split_at(at + 3);
        out.push_str(head);
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, '/' | ')' | '`' | '\'' | '"'))
            .unwrap_or(tail.len());
        match tail[..end].rfind('@') {
            Some(user_end) => {
                out.push_str("***");
                out.push_str(&tail[user_end..end]);
            }
            None => out.push_str(&tail[..end]),
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

/// Whether CPersona is set up, as the launcher an AI app would start finds it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum State {
    /// The launcher starts the version this app installs. `launcher_current` is
    /// false when an older app wrote the launcher; a setup rewrites it without
    /// downloading.
    Ready {
        version: String,
        launcher_current: bool,
    },
    /// There is no launcher.
    NotSetUp,
    /// There is a launcher, but what it starts is unknown, unfinished, or does not
    /// start.
    Damaged { reason: Damage },
    /// It works, but it is not what this app installs: another CPersona version,
    /// or the same one with another lock. `newer` is true when the installed
    /// CPersona is newer than this app's, or its version cannot be compared; a
    /// setup then replaces it only when asked to move CPersona back.
    OtherVersion {
        installed: String,
        wanted: String,
        newer: bool,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Damage {
    /// The launcher is not one this app wrote for a release that exists.
    UnknownLauncher,
    /// The release it starts was never finished, or its record cannot be read.
    Incomplete,
    /// The release's Python cannot import CPersona's server.
    DoesNotStart,
    /// The release runs another CPersona version than it was made with: something
    /// installed into it afterwards.
    Changed,
    /// The release works, but the launcher does not start it.
    LauncherFails,
}

/// The setup running in this process, and the check of what one left.
#[derive(Default)]
pub struct Running {
    /// What it last reported; None while none runs.
    progress: Mutex<Option<Progress>>,
    /// The program it runs, uv or a start check.
    program: Slot,
    /// Held while CPersona's state is looked at, as `check` keeps one program.
    checking: Mutex<()>,
    /// The program that does.
    check: Slot,
}

/// The one setup there may be, until this is dropped.
struct Turn<'a>(&'a Running);

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        *self.0.progress.lock().unwrap() = None;
    }
}

/// How often it is looked whether the setup and the check have ended.
const ENDED_CHECK: Duration = Duration::from_millis(10);

impl Running {
    /// Whether a setup or a repair is at work. One that failed is not, whatever the screens
    /// show of it.
    pub fn runs(&self) -> bool {
        self.progress.lock().unwrap().is_some()
    }

    /// Takes the one setup; None while another has it.
    fn begin(&self) -> Option<Turn<'_>> {
        let mut progress = self.progress.lock().unwrap();
        if progress.is_some() {
            return None;
        }
        *progress = Some(Progress::unknown(Stage::Python));
        Some(Turn(self))
    }

    /// Runs `setup` on this computer, unless one runs already, with each program it starts kept
    /// where [`Running::end`] reaches it.
    fn run(
        &self,
        setup: &Setup,
        move_back: bool,
        report: &mut dyn FnMut(&Progress),
    ) -> Result<State, Failure> {
        let Some(_turn) = self.begin() else {
            return Err(Failure::new(
                Stage::Python,
                Reason::Busy,
                "a setup is already running",
            ));
        };
        let setup = Setup {
            sys: &Reached(&self.program),
            ..*setup
        };
        setup.run(move_back, &mut |progress| {
            *self.progress.lock().unwrap() = Some(progress.clone());
            report(progress);
        })
    }

    /// The state `setup` tells, by starting what the launcher starts where [`Running::end`]
    /// reaches it. Another that is asked for meanwhile waits for it.
    fn state(&self, setup: &Setup) -> Result<State, String> {
        let _checks = self.checking.lock().unwrap();
        let setup = Setup {
            sys: &Reached(&self.check),
            ..*setup
        };
        let state = setup.state();
        // A check that was cut short says nothing of CPersona.
        match self.check.is_over() {
            true => Err("the app ends".to_string()),
            false => Ok(state),
        }
    }

    /// Whether the state is looked at now.
    fn checks(&self) -> bool {
        matches!(self.checking.try_lock(), Err(TryLockError::WouldBlock))
    }

    /// Before the app ends: stops the setup and the check for good, and waits up to `until`
    /// for them to be over. uv would go on writing into a release that the next start takes for
    /// an unfinished one and deletes, and Windows lets no installer replace uv's file while it
    /// runs. A check removes its home folder when it is over.
    pub fn end(&self, until: Instant) {
        self.program.end(until);
        self.check.end(until);
        while (self.runs() || self.checks()) && Instant::now() < until {
            std::thread::sleep(ENDED_CHECK);
        }
    }
}

/// The state, and the progress of a setup in flight in this app, so a screen that
/// loads in the middle of one can catch up.
#[derive(Serialize)]
pub struct StateAnswer {
    pub state: State,
    pub running: Option<Progress>,
    /// The versions a setup installs, for a screen to name them before it runs.
    pub cpersona: String,
    pub python: String,
}

/// Where this app keeps CPersona, and where its uv is: next to its executable.
fn this_app(app: &tauri::AppHandle) -> Result<(Layout, PathBuf), String> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "the app's data folder could not be found".to_string())?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let uv = exe
        .parent()
        .map(|dir| dir.join(Os::HERE.exe(SIDECAR)))
        .ok_or("the app's folder could not be found")?;
    Ok((Layout::new(root, Os::HERE), uv))
}

/// What the setup's files tell. No program is run, so a screen can ask this each time it
/// is shown; whether that CPersona still starts is [`provision_state`]'s to tell.
fn told<T>(app: &tauri::AppHandle, tell: impl FnOnce(&Setup) -> T) -> Result<T, String> {
    let (layout, uv) = this_app(app)?;
    Ok(tell(&Setup {
        sys: &Host,
        layout: &layout,
        wanted: &Wanted::shipped(),
        uv: &uv,
        env: &[],
    }))
}

/// The launcher AI apps' settings start, and the CPersona version it starts; None while no
/// setup was finished.
pub fn launcher(app: &tauri::AppHandle) -> Result<(PathBuf, Option<String>), String> {
    told(app, |setup| (setup.layout.launcher(), setup.installed()))
}

/// The version of the newest CPersona the app has: the one it comes with, or a newer one the
/// launcher starts.
pub fn newest(app: &tauri::AppHandle) -> String {
    let shipped = Wanted::shipped().cpersona;
    let installed = launcher(app).ok().and_then(|(_, version)| version);
    installed
        .filter(|installed| older(&shipped, installed))
        .unwrap_or(shipped)
}

/// The Python of the CPersona a finished setup left the launcher starting, for the
/// commands of it this app runs itself; None before one finished.
pub(crate) fn installed_python(app: &tauri::AppHandle) -> Result<Option<PathBuf>, String> {
    told(app, |setup| setup.python())
}

/// The environment a command of the installed CPersona runs in: `inherited`, less what
/// uv is not given either, and with Python's text in UTF-8, as on Windows a path the
/// console's own encoding cannot write would end the command.
pub(crate) fn command_env(inherited: &Env) -> Vec<(OsString, OsString)> {
    let kept = inherited.iter().filter(|(n, _)| !dropped(n));
    with(kept.cloned().collect(), &[("PYTHONUTF8", OsStr::new("1"))])
}

/// The package of the CPersona the launcher starts, and its version; None when no setup
/// was finished.
pub fn package(app: &tauri::AppHandle) -> Option<(PathBuf, String)> {
    told(app, |setup| setup.package()).ok()?
}

/// Whether CPersona is set up. Runs the start check, so it takes about a second.
#[tauri::command]
pub async fn provision_state(app: tauri::AppHandle) -> Result<StateAnswer, String> {
    let asked = app.clone();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let (layout, uv) = this_app(&app)?;
        let env = inherited();
        let wanted = Wanted::shipped();
        let setup = Setup {
            sys: &Host,
            layout: &layout,
            wanted: &wanted,
            uv: &uv,
            env: &env,
        };
        let running = app.state::<Running>();
        let state = running.state(&setup)?;
        let running = running.progress.lock().unwrap().clone();
        Ok(StateAnswer {
            state,
            running,
            cpersona: wanted.cpersona,
            python: wanted.python,
        })
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    asked.state::<Running>().check.told(answer).await
}

/// Installs what this app names, or repairs or replaces what is there, and
/// reports each stage on [`PROGRESS_EVENT`]. Safe to call again after any failure.
/// It replaces a newer CPersona with this app's only when `move_back` is true.
#[tauri::command]
pub async fn provision_run(
    app: tauri::AppHandle,
    move_back: Option<bool>,
) -> Result<State, Failure> {
    let asked = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let (layout, uv) =
            this_app(&app).map_err(|e| Failure::new(Stage::Python, Reason::Other, e))?;
        let env = inherited();
        let wanted = Wanted::shipped();
        let setup = Setup {
            sys: &Host,
            layout: &layout,
            wanted: &wanted,
            uv: &uv,
            env: &env,
        };
        let running = app.state::<Running>();
        running.run(&setup, move_back.unwrap_or(false), &mut |progress| {
            let _ = app.emit(PROGRESS_EVENT, progress);
        })
    })
    .await
    .unwrap_or_else(|e| Err(Failure::new(Stage::Python, Reason::Other, e.to_string())));
    asked.state::<Running>().program.told(result).await
}

#[cfg(all(test, unix))]
pub(crate) use runner::tests::starts_programs;

#[cfg(test)]
mod tests;
