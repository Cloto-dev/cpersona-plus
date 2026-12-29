//! The `cpersona` command in a terminal: which one a terminal opened now finds, and
//! putting the app's own there, or taking it away, when the user asks.
//!
//! - macOS and Linux: a link to the launcher, in the first folder of [`Terminal::folders`]
//!   that the user's `PATH` has and that can be written without administrator rights. The
//!   launcher's path never changes, so the link needs nothing done when the app is moved
//!   or CPersona is updated. A link, not a copy: should the app's data folder be deleted,
//!   shells pass over a link that leads nowhere and go on to the next folder.
//! - Windows: the launcher's folder, added at the end of the user's own `Path` in the
//!   registry, as links need administrator rights there.
//!
//! What can be there is much, and any of it can change behind the app's back. One rule
//! covers it: what the screen shows is what a terminal would find, looked up again after
//! every change, whatever came of it; and adding or removing only ever makes, or deletes,
//! the app's own link or `Path` entry.
//!
//! | A terminal finds | Adding | What the screen offers |
//! | --- | --- | --- |
//! | nothing | a place is free | to add it |
//! | nothing | no place | the line the user can add to the shell's file |
//! | another one | a place comes before it on `PATH` | to add it, saying it then comes first |
//! | another one | no place comes before it | nothing: the other has to be removed first |
//! | the app's | | to remove it, when the app's own link or entry is there |
//! | not known: the shell did not tell its `PATH` | | to look again |
//!
//! Another `cpersona` is never replaced, and none is put before one that the user was not
//! shown: adding is refused when a terminal no longer finds what the screen said.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tauri::Manager;

use super::{Call, Env, Host, Platform, System};

/// The folders the system's own programs are in, which every shell starts with.
pub const SYSTEM_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";
/// How long the user's shell may take to start.
pub const SHELL_LIMIT: Duration = Duration::from_secs(10);

/// What a program the app runs for the user is given of the app's environment: the user,
/// the language and where the system has its folders, with `home` and `path`, and nothing
/// else.
pub fn user_env(on: Platform, env: &Env, home: &Path, path: &OsStr) -> Vec<(OsString, OsString)> {
    const EVERYWHERE: [&str; 7] = [
        "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR",
    ];
    // A program that follows one would else write another file than the one read here, or
    // miss what it keeps there.
    const ON_LINUX: [&str; 5] = [
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_CACHE_HOME",
        "XDG_STATE_HOME",
        "XDG_RUNTIME_DIR",
    ];
    // What Windows gives every program. Node.js does not start without the first, and a
    // batch file finds no program without `PATHEXT`.
    const ON_WINDOWS: [&str; 18] = [
        "SystemRoot",
        "SystemDrive",
        "windir",
        "ComSpec",
        "PATHEXT",
        "TEMP",
        "TMP",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramData",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "HOMEDRIVE",
        "HOMEPATH",
        "USERNAME",
        "USERDOMAIN",
        "PROCESSOR_ARCHITECTURE",
    ];
    let more: &[&str] = match on {
        Platform::Mac => &[],
        Platform::Linux => &ON_LINUX,
        Platform::Windows => &ON_WINDOWS,
    };
    let is_kept = |name: &OsStr| {
        let mut kept = EVERYWHERE.iter().chain(more);
        kept.any(|k| same_name(on, name, k))
    };
    // Programs take the user's folder from there on Windows, a few from `HOME`.
    let of_windows = (on == Platform::Windows).then(|| ("USERPROFILE".into(), home.into()));
    let kept = env.iter().filter(|(name, _)| is_kept(name));
    kept.cloned()
        .chain([
            ("HOME".into(), home.into()),
            ("PATH".into(), path.to_owned()),
        ])
        .chain(of_windows)
        .collect()
}

/// Whether two names are one environment variable's: Windows tells them apart by their
/// letters alone, so `Path` is `PATH`.
pub fn same_name(on: Platform, name: impl AsRef<OsStr>, other: &str) -> bool {
    match on {
        Platform::Windows => name.as_ref().eq_ignore_ascii_case(other),
        _ => name.as_ref() == other,
    }
}

/// The program that the command `name` starts from the folder `dir`; None when it has none.
pub fn program_in(on: Platform, dir: &Path, name: &str) -> Option<PathBuf> {
    if on == Platform::Windows {
        // The endings of what Windows starts, in its order. A file with the bare name is no
        // program there: npm puts a script for other systems' shells beside each command.
        const ENDINGS: [&str; 4] = ["com", "exe", "bat", "cmd"];
        let ending = |x: &OsStr| ENDINGS.iter().any(|end| x.eq_ignore_ascii_case(end));
        let names = match Path::new(name).extension().is_some_and(ending) {
            true => vec![name.to_owned()],
            false => ENDINGS.map(|end| format!("{name}.{end}")).to_vec(),
        };
        let mut there = names.into_iter().map(|name| dir.join(name));
        return there.find(|program| program.is_file());
    }
    let program = dir.join(name);
    let meta = fs::metadata(&program).ok()?;
    #[cfg(unix)]
    let runs = {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    };
    #[cfg(not(unix))]
    let runs = true;
    (meta.is_file() && runs).then_some(program)
}

/// What a terminal opened now has, for the programs the user starts in it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Opened {
    /// The folders it looks for commands in.
    pub dirs: Vec<PathBuf>,
    /// Those of [`FOLDERS_OF_APPS`] that are set.
    pub vars: Vec<(&'static str, String)>,
}

/// The variables that say where an AI app keeps its own folder.
pub const FOLDERS_OF_APPS: [&str; 3] = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME"];

impl Opened {
    /// The value of a variable of [`FOLDERS_OF_APPS`]. An empty one is as none.
    pub fn var(&self, name: &str) -> Option<&str> {
        let mut vars = self.vars.iter();
        let (_, value) = vars.find(|(n, value)| *n == name && !value.is_empty())?;
        Some(value)
    }
}

/// What a terminal opened now has; None when that is not told.
pub fn opened_now(
    on: Platform,
    sys: &dyn System,
    shell: Option<&Path>,
    home: &Path,
    env: &Env,
) -> Option<Opened> {
    if on == Platform::Windows {
        return sys.kept(env);
    }
    // A terminal starts from the system's folders on macOS, whatever this app was started
    // from, and from the desktop session's PATH on Linux, as this app did.
    let start = match own_path(env) {
        Some(path) if on != Platform::Mac => path,
        _ => OsStr::new(SYSTEM_PATH),
    };
    told_by_shell(sys, shell?, user_env(on, env, home, start))
}

/// The `PATH` this app was started with.
pub fn own_path(env: &Env) -> Option<&OsStr> {
    let mut env = env.iter();
    env.find(|(name, _)| same_name(Platform::HERE, name, "PATH"))
        .map(|(_, path)| path.as_os_str())
}

/// What the user's shell ends up with in a terminal, asked of the shell itself. None when it
/// does not tell its `PATH`: it does not start, or takes too long.
fn told_by_shell(sys: &dyn System, shell: &Path, env: Vec<(OsString, OsString)>) -> Option<Opened> {
    const MARK: &str = "cpersona-plus-";
    // In words that every shell reads alike.
    let ask = |name| format!("/usr/bin/printenv {name} | /usr/bin/sed 's/^/{MARK}{name}=/'");
    let names = std::iter::once("PATH").chain(FOLDERS_OF_APPS);
    let ask = names.map(ask).collect::<Vec<_>>().join("; ");
    let call = Call {
        program: shell.to_path_buf(),
        // Interactive too: many set PATH in a file only such a shell reads.
        args: ["-l", "-i", "-c", &ask].map(OsString::from).to_vec(),
        env,
        limit: Some(SHELL_LIMIT),
        whole: false,
    };
    let out = sys.run(&call, &mut |_| {}, &mut || {}).ok()?;
    // The user's shell files can print lines of their own.
    let out = String::from_utf8(out.stdout).ok()?;
    let told = |name: &str| {
        let mut lines = out.lines().rev();
        lines.find_map(|line| {
            line.strip_prefix(MARK)?
                .strip_prefix(name)?
                .strip_prefix('=')
        })
    };
    let vars = FOLDERS_OF_APPS.into_iter();
    Some(Opened {
        dirs: std::env::split_paths(told("PATH")?).collect(),
        vars: vars
            .filter_map(|name| Some((name, told(name)?.to_owned())))
            .collect(),
    })
}

/// Whose `cpersona` a terminal finds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Finds {
    Nothing,
    Ours,
    Another,
    /// The shell did not tell its `PATH`.
    Unknown,
}

/// The line that puts the launcher's folder on `PATH`, for the user to add.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Line {
    pub text: String,
    /// The file the user's shell reads when a terminal opens.
    pub file: &'static str,
}

/// What a terminal opened now finds, and what the app can do about it. Paths are as the
/// screen shows them, with the home folder as `~`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Look {
    pub finds: Finds,
    /// The command it finds.
    pub at: Option<String>,
    /// What installed another one, where its place tells: `uv` or `pipx`.
    pub by: Option<&'static str>,
    /// The app's own link or `Path` entry is there, so it can be removed.
    pub added: bool,
    /// Where adding puts it: the folder it makes a link in, or `PATH` on Windows. None
    /// while adding is not offered.
    pub place: Option<String>,
    pub line: Option<Line>,
    /// CPersona is set up, so there is a command to add.
    pub set_up: bool,
}

/// What looking and changing need of this computer. Everything is passed in, so tests
/// point it at a temporary folder.
pub struct Terminal<'a> {
    #[cfg_attr(windows, allow(dead_code))]
    pub sys: &'a dyn System,
    pub home: &'a Path,
    /// The launcher, whether or not it is there.
    pub launcher: &'a Path,
    /// The launcher starts a setup that was finished.
    pub set_up: bool,
    /// The user's shell.
    #[cfg_attr(windows, allow(dead_code))]
    pub shell: &'a Path,
    /// This app's environment.
    pub env: &'a Env,
    /// Folders outside the home folder where commands are put, in the order to try.
    #[cfg_attr(windows, allow(dead_code))]
    pub shared: &'a [PathBuf],
    /// The registry key whose `Path` is the user's own.
    #[cfg(windows)]
    pub environment: &'a str,
}

/// Where a terminal looks, and what is there.
struct Seen {
    /// The folders of `PATH`, in order.
    #[cfg_attr(windows, allow(dead_code))]
    dirs: Vec<PathBuf>,
    /// The first folder with a `cpersona` that can run, by its place in `dirs`, and it.
    first: Option<(usize, PathBuf)>,
}

impl Terminal<'_> {
    /// What a terminal opened now finds, and what the app can do about it.
    pub fn look(&self) -> Look {
        self.told(&self.seen())
    }

    fn told(&self, seen: &Option<Seen>) -> Look {
        let mut look = Look {
            finds: Finds::Unknown,
            at: None,
            by: None,
            added: self.added(),
            place: None,
            line: None,
            set_up: self.set_up,
        };
        let Some(seen) = seen else {
            return look;
        };
        look.finds = match &seen.first {
            None => Finds::Nothing,
            Some((_, found)) if leads_to_launcher(found, self.launcher) => Finds::Ours,
            Some((_, found)) => {
                look.by = installer(found);
                Finds::Another
            }
        };
        look.at = seen.first.as_ref().map(|(_, found)| self.shown(found));
        if self.set_up && look.finds != Finds::Ours {
            look.place = self.place(seen).map(|dir| match cfg!(windows) {
                true => "PATH".to_owned(),
                false => self.shown(&dir),
            });
            if look.place.is_none() && look.finds == Finds::Nothing {
                look.line = self.line();
            }
        }
        look
    }

    /// Puts the app's command where a terminal finds it, if what a terminal finds now is
    /// still what the screen showed (`at`). Answers with what it finds then: as an error
    /// when that is not the app's.
    pub fn add(&self, at: Option<&str>) -> Result<Look, Look> {
        let seen = self.seen();
        let look = self.told(&seen);
        if look.finds == Finds::Ours {
            return Ok(look);
        }
        let place = seen.as_ref().and_then(|seen| self.place(seen));
        match place {
            Some(place) if self.set_up && look.at.as_deref() == at => {
                let _ = self.put(&place);
            }
            _ => return Err(look),
        }
        let look = self.look();
        match look.finds {
            Finds::Ours => Ok(look),
            _ => Err(look),
        }
    }

    /// Takes the app's own link or `Path` entry away, and answers with what a terminal
    /// finds then: as an error when it is still there.
    pub fn remove(&self) -> Result<Look, Look> {
        let _ = self.take_away();
        let look = self.look();
        if look.added { Err(look) } else { Ok(look) }
    }

    fn seen_in(&self, dirs: Vec<PathBuf>) -> Seen {
        let first = dirs
            .iter()
            .enumerate()
            // Any other is a place relative to the folder a terminal is in.
            .filter(|(_, dir)| dir.is_absolute())
            .find_map(|(i, dir)| Some((i, program_in(Platform::HERE, dir, "cpersona")?)));
        Seen { dirs, first }
    }

    /// A path as the screen shows it.
    fn shown(&self, path: &Path) -> String {
        match path.strip_prefix(self.home) {
            Ok(rest) => Path::new("~").join(rest).display().to_string(),
            Err(_) => path.display().to_string(),
        }
    }
}

/// Whether the command at `found` is the launcher, by itself or through a link.
pub fn leads_to_launcher(found: &Path, launcher: &Path) -> bool {
    match (fs::canonicalize(found), fs::canonicalize(launcher)) {
        (Ok(found), Ok(launcher)) => found == launcher,
        _ => false,
    }
}

/// What installed the command at `found`, where the program it leads to tells: uv and
/// pipx both keep each tool in a folder of its own, and link to it.
fn installer(found: &Path) -> Option<&'static str> {
    let real = fs::canonicalize(found).ok()?;
    let parts: Vec<&OsStr> = real.iter().collect();
    let within = |a: &str, b: &str| {
        parts
            .windows(3)
            .any(|w| w[0] == a && w[1] == b && w[2] == "cpersona")
    };
    if within("uv", "tools") {
        Some("uv")
    } else if within("pipx", "venvs") {
        Some("pipx")
    } else {
        None
    }
}

#[cfg(unix)]
impl Terminal<'_> {
    /// None when the shell did not tell its `PATH`.
    fn seen(&self) -> Option<Seen> {
        let shell = Some(self.shell);
        let opened = opened_now(Platform::HERE, self.sys, shell, self.home, self.env)?;
        Some(self.seen_in(opened.dirs))
    }

    /// The folders the app may make its link in, in the order to try: the user's own, then
    /// those commands installed for every user are in. No other folder of `PATH` is used,
    /// as it belongs to one tool, and goes when that tool does.
    fn folders(&self) -> impl Iterator<Item = PathBuf> {
        [".local/bin", "bin"]
            .map(|dir| self.home.join(dir))
            .into_iter()
            .chain(self.shared.iter().cloned())
    }

    /// The first of [`Terminal::folders`] where a link would be what a terminal finds.
    fn place(&self, seen: &Seen) -> Option<PathBuf> {
        self.folders().find(|dir| {
            let at = seen.dirs.iter().position(|d| d == dir);
            let first = seen.first.as_ref().map_or(usize::MAX, |(i, _)| *i);
            at.is_some_and(|at| at < first) && self.free(dir) && self.can_write(dir)
        })
    }

    /// Whether nothing is where the link would go, but for a link of the app's own that
    /// leads nowhere now.
    fn free(&self, dir: &Path) -> bool {
        let command = dir.join("cpersona");
        fs::symlink_metadata(&command).is_err() || self.is_own_link(&command)
    }

    /// Asked of the system, as what a folder's permissions say is not all that decides.
    /// For a folder that is not there yet, the one it would be made in is asked about.
    fn can_write(&self, dir: &Path) -> bool {
        let Some(there) = dir.ancestors().find(|dir| dir.exists()) else {
            return false;
        };
        let call = Call {
            program: "/bin/sh".into(),
            args: vec![
                "-c".into(),
                r#"test -d "$1" && test -w "$1""#.into(),
                "sh".into(),
                there.into(),
            ],
            env: user_env(Platform::HERE, self.env, self.home, OsStr::new(SYSTEM_PATH)),
            limit: Some(SHELL_LIMIT),
            whole: false,
        };
        let asked = self.sys.run(&call, &mut |_| {}, &mut || {});
        asked.is_ok_and(|out| out.success)
    }

    /// Whether `link` is one this app made: it leads to the launcher, or to one in a data
    /// folder of this app that was somewhere else (the home folder was renamed).
    fn is_own_link(&self, link: &Path) -> bool {
        let Ok(to) = fs::read_link(link) else {
            return false;
        };
        let within_data = |path: &Path| -> Vec<OsString> {
            let last = path.iter().rev().take(3);
            last.map(OsStr::to_owned).collect()
        };
        to.is_absolute() && within_data(&to) == within_data(self.launcher)
    }

    fn own_links(&self) -> impl Iterator<Item = PathBuf> {
        self.folders()
            .map(|dir| dir.join("cpersona"))
            .filter(|link| self.is_own_link(link))
    }

    fn added(&self) -> bool {
        self.own_links().next().is_some()
    }

    fn put(&self, dir: &Path) -> io::Result<()> {
        fs::create_dir_all(dir)?;
        let link = dir.join("cpersona");
        if self.is_own_link(&link) {
            fs::remove_file(&link)?;
        }
        // Fails when something came there meanwhile, which then stays.
        std::os::unix::fs::symlink(self.launcher, link)
    }

    fn take_away(&self) -> io::Result<()> {
        self.own_links().try_for_each(fs::remove_file)
    }

    fn line(&self) -> Option<Line> {
        let folder = self.launcher.parent()?;
        let quoted = |text: &str| -> String {
            let special = |c| matches!(c, '"' | '\\' | '$' | '`');
            text.chars()
                .flat_map(|c| special(c).then_some('\\').into_iter().chain([c]))
                .collect()
        };
        let folder = match folder.strip_prefix(self.home) {
            Ok(rest) => format!("$HOME/{}", quoted(rest.to_str()?)),
            Err(_) => quoted(folder.to_str()?),
        };
        // At the end of PATH, so it never comes before another cpersona.
        let export = format!("export PATH=\"$PATH:{folder}\"");
        let (text, file) = match self.shell.file_name()?.to_str()? {
            "fish" => (
                format!("fish_add_path --append \"{folder}\""),
                "~/.config/fish/config.fish",
            ),
            "zsh" => (export, "~/.zshrc"),
            "bash" if cfg!(target_os = "macos") => (export, "~/.bash_profile"),
            "bash" => (export, "~/.bashrc"),
            _ => (export, "~/.profile"),
        };
        Some(Line { text, file })
    }
}

/// `path`, a Windows `Path` value as it is written, without `folder` in any spelling, or
/// None when it is not there. The other entries stay as they are, `%NAME%` included.
#[cfg(any(windows, test))]
fn without_folder(path: &str, folder: &Path, env: &Env) -> Option<String> {
    let kept: Vec<&str> = path
        .split(';')
        .filter(|entry| !same_folder(entry, folder, env))
        .collect();
    let kept = kept.join(";");
    (kept != path).then_some(kept)
}

/// `path`, a Windows `Path` value as it is written, with `folder` at its end.
#[cfg(any(windows, test))]
fn with_folder(path: &str, folder: &str) -> String {
    match path.trim_end_matches(';') {
        "" => folder.to_owned(),
        path => format!("{path};{folder}"),
    }
}

#[cfg(any(windows, test))]
fn same_folder(entry: &str, folder: &Path, env: &Env) -> bool {
    let plain = |text: &str| {
        text.trim_matches('"')
            .trim_end_matches('\\')
            .to_lowercase()
            .replace('/', "\\")
    };
    plain(&expanded(entry, env)) == plain(&folder.to_string_lossy())
}

/// An entry of a Windows `Path` with each `%NAME%` replaced by the variable's value, as
/// Windows does when a program starts. One that is not set stays as written.
#[cfg(any(windows, test))]
fn expanded(entry: &str, env: &Env) -> String {
    let mut out = String::new();
    let mut rest = entry;
    while let Some(start) = rest.find('%') {
        let (before, from) = rest.split_at(start);
        out.push_str(before);
        let value = from[1..].find('%').and_then(|end| {
            let name = &from[1..=end];
            let set = |(n, _): &&(OsString, OsString)| n.eq_ignore_ascii_case(name);
            let (_, value) = env.iter().find(set)?;
            Some((value.to_string_lossy(), &from[end + 2..]))
        });
        match value {
            Some((value, after)) => {
                out.push_str(&value);
                rest = after;
            }
            None => {
                out.push('%');
                rest = &from[1..];
            }
        }
    }
    out + rest
}

#[cfg(windows)]
mod registry {
    //! The two `Path` values a new terminal's `PATH` is made from, and the other variables
    //! it gets from there.

    use std::io;

    use winreg::enums::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE, REG_EXPAND_SZ, REG_SZ, RegType,
    };
    use winreg::types::ToRegValue;
    use winreg::{RegKey, RegValue};

    const COMPUTERS: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment";

    /// A `Path` as it is written, and its type; None when there is none. One that is not
    /// text is an error: it is not rewritten.
    fn path_in(key: &RegKey) -> io::Result<Option<(String, RegType)>> {
        let value = match key.get_raw_value("Path") {
            Ok(value) => value,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        if !matches!(value.vtype, REG_SZ | REG_EXPAND_SZ) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Some((key.get_value("Path")?, value.vtype)))
    }

    pub fn users(key: &str) -> io::Result<Option<(String, RegType)>> {
        path_in(&RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(key, KEY_READ)?)
    }

    pub fn computers() -> io::Result<String> {
        let key = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(COMPUTERS, KEY_READ)?;
        Ok(path_in(&key)?.map(|(path, _)| path).unwrap_or_default())
    }

    /// The variable `name` as it is written: the user's own, whose variables `key` has, else
    /// the computer's.
    pub fn var(key: &str, name: &str) -> Option<String> {
        let own = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(key, KEY_READ);
        let all = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(COMPUTERS, KEY_READ);
        let mut keys = [own, all].into_iter().flatten();
        keys.find_map(|key| key.get_value(name).ok())
    }

    /// Writes the user's `Path`, in the type it had: one that expands `%NAME%` goes on
    /// doing so. Then tells the programs that are open, so the terminals they start have it.
    pub fn write(key: &str, path: &str, kind: Option<RegType>) -> io::Result<()> {
        let hkey =
            RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(key, KEY_READ | KEY_WRITE)?;
        let value = RegValue {
            vtype: kind.unwrap_or(REG_EXPAND_SZ),
            ..path.to_reg_value()
        };
        hkey.set_raw_value("Path", &value)?;
        tell();
        Ok(())
    }

    fn tell() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE,
        };
        let what: Vec<u16> = "Environment\0".encode_utf16().collect();
        // SAFETY: `what` ends with a zero and lives until the call returns, and a null
        // result pointer is allowed.
        unsafe {
            SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                0,
                what.as_ptr() as isize,
                SMTO_ABORTIFHUNG,
                1000,
                std::ptr::null_mut(),
            );
        }
    }
}

/// The registry key whose `Path` is the user's own.
#[cfg(windows)]
pub const USERS_ENVIRONMENT: &str = "Environment";

/// The folders of the computer's `Path` and then of the user's, which `key` has. None when
/// the registry could not be read. This app's own `PATH` is the one from when it was
/// started, so it does not tell what a new terminal has.
#[cfg(windows)]
fn kept_path(key: &str, env: &Env) -> Option<Vec<PathBuf>> {
    let users = registry::users(key).ok()?;
    let all = registry::computers().ok()? + ";" + &users.map(|(p, _)| p).unwrap_or_default();
    let dirs = all
        .split(';')
        .map(|entry| expanded(entry, env))
        .filter(|entry| !entry.is_empty())
        .map(|entry| PathBuf::from(entry.trim_matches('"')));
    Some(dirs.collect())
}

/// What a new terminal has, as [`kept_path`] tells its folders.
#[cfg(windows)]
pub fn kept(key: &str, env: &Env) -> Option<Opened> {
    let var = |name| Some((name, expanded(&registry::var(key, name)?, env)));
    Some(Opened {
        dirs: kept_path(key, env)?,
        vars: FOLDERS_OF_APPS.into_iter().filter_map(var).collect(),
    })
}

#[cfg(windows)]
impl Terminal<'_> {
    fn seen(&self) -> Option<Seen> {
        Some(self.seen_in(kept_path(self.environment, self.env)?))
    }

    fn folder(&self) -> Option<&Path> {
        self.launcher.parent()
    }

    /// The end of `Path` is behind every other cpersona, so there is a place only while a
    /// terminal finds none.
    fn place(&self, seen: &Seen) -> Option<PathBuf> {
        let folder = self.folder().filter(|_| seen.first.is_none())?;
        Some(folder.to_path_buf())
    }

    fn added(&self) -> bool {
        let users = registry::users(self.environment).ok().flatten();
        users.is_some_and(|(path, _)| {
            self.folder()
                .is_some_and(|folder| without_folder(&path, folder, self.env).is_some())
        })
    }

    fn put(&self, folder: &Path) -> io::Result<()> {
        let users = registry::users(self.environment)?;
        let (path, kind) = users.map_or((String::new(), None), |(p, kind)| (p, Some(kind)));
        let folder = folder.to_str().ok_or(io::ErrorKind::InvalidData)?;
        registry::write(self.environment, &with_folder(&path, folder), kind)
    }

    fn take_away(&self) -> io::Result<()> {
        let folder = self.folder().ok_or(io::ErrorKind::NotFound)?;
        if let Some((path, kind)) = registry::users(self.environment)?
            && let Some(path) = without_folder(&path, folder, self.env)
        {
            registry::write(self.environment, &path, Some(kind))?;
        }
        Ok(())
    }

    /// The user's own `Path` can always be written, so there is no line to add.
    fn line(&self) -> Option<Line> {
        None
    }
}

/// The user's login shell. Windows has none: a terminal's `PATH` is in the registry there.
pub fn login_shell() -> PathBuf {
    let usual = if cfg!(target_os = "macos") {
        "/bin/zsh"
    } else {
        "/bin/sh"
    };
    let shell = std::env::var_os("SHELL").filter(|s| !s.is_empty());
    shell.unwrap_or_else(|| usual.into()).into()
}

/// Runs `work` with this computer's own places.
async fn on_this_computer<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(&Terminal) -> T + Send + 'static,
) -> Option<T> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().ok()?;
        let (launcher, installed) = super::launcher(&app).ok()?;
        let env = super::inherited();
        Some(work(&Terminal {
            sys: &Host,
            home: &home,
            launcher: &launcher,
            set_up: installed.is_some(),
            shell: &login_shell(),
            env: &env,
            shared: &["/usr/local/bin".into(), "/opt/homebrew/bin".into()],
            #[cfg(windows)]
            environment: USERS_ENVIRONMENT,
        }))
    })
    .await
    .ok()?
}

/// Which `cpersona` a terminal opened now finds. Starts the user's shell to ask, so it can
/// take a second.
#[tauri::command]
pub async fn terminal_command(app: tauri::AppHandle) -> Result<Look, ()> {
    on_this_computer(app, |t| t.look()).await.ok_or(())
}

/// Puts the app's `cpersona` where a terminal finds it. `at` is the one the screen showed
/// that a terminal finds, null for none. An error is what a terminal finds instead.
#[tauri::command]
pub async fn terminal_command_add(
    app: tauri::AppHandle,
    at: Option<String>,
) -> Result<Look, Option<Look>> {
    let done = on_this_computer(app, move |t| t.add(at.as_deref())).await;
    done.ok_or(None)?.map_err(Some)
}

/// Takes away what [`terminal_command_add`] put there, and nothing else.
#[tauri::command]
pub async fn terminal_command_remove(app: tauri::AppHandle) -> Result<Look, Option<Look>> {
    let done = on_this_computer(app, |t| t.remove()).await;
    done.ok_or(None)?.map_err(Some)
}

#[cfg(test)]
mod tests;
