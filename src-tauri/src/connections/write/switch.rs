//! Having an AI app start CPersona+'s CPersona in place of one installed another way.
//!
//! A switch changes what one entry starts, its command and its arguments, and nothing
//! else. The entry keeps its name, its place, its store and every setting, and so does
//! the rest of the file, byte for byte. The other CPersona stays installed and is not
//! stopped: a service of it that runs is replaced by CPersona's own rule when the AI app
//! next starts CPersona.
//!
//! So a switch is offered when the entry itself tells all that has to stay the same, and
//! when the store can take CPersona+'s CPersona with the settings the entry gives:
//!
//! | The entry, or its store | What comes of it |
//! | --- | --- |
//! | It is for a server reached over a network, or CPersona's relay to one | [`Reason::Remote`] |
//! | It says that it is turned off, so that the AI app would not start CPersona+'s either | [`Reason::TurnedOff`] |
//! | It does not tell the store, how CPersona is started, or all the settings (ssh, docker, a script, a path relative to a folder, a file of settings) | [`Reason::NotTold`] |
//! | Another entry of the store does not tell the last two, or an AI app's own settings file that names a store cannot be read | [`Reason::NotTold`] |
//! | Another entry of the store names a newer version, or the store's service is newer | [`Reason::Newer`] |
//! | Another entry of the store gives other settings, or its service that runs has others | [`Reason::StoreSettings`] |
//! | None does so now, and its last service had others | [`Reason::StoreSettingsLast`] |
//! | CPersona+ is not set up yet | [`Reason::NotSetUp`] |
//! | The version it starts is newer than CPersona+'s | [`Reason::Newer`] |
//! | The version it starts cannot be told | [`Reason::Unversioned`] |
//! | No other client is known to use the store, or all known give the same settings | offered; the plan names the AI apps that stay on another install |
//! | Only a folder's own settings hold it | [`Reason::FolderOnly`] |
//! | The settings file cannot be read | [`Reason::Unreadable`], as for connecting |
//!
//! CPersona refuses the clients of one store whose settings differ. As the entry keeps
//! its settings and the others are left alone, they are alike after a switch exactly when
//! they are before it, which is what is checked. It is checked of the entries read here
//! that give the store's whole path. They count whatever starts them, so one of them that
//! may have settings not told here is never taken for alike.
//!
//! Not every client is such an entry. One can give the path with a `~` or a variable, or
//! leave it to a script. It can be in a project's `.mcp.json` that cannot be read, or that is
//! not read because macOS would ask the user first. It is then known only by the store's
//! service and by what CPersona noted of the last one, so not when it never ran a CPersona
//! that has a service. As the app cannot tell when there is one, the confirmation says at
//! every switch that there can be.
//!
//! The settings file itself is edited, also where the AI app has a command: such a
//! command only writes a whole entry, so it would be given the values of the settings,
//! API keys among them, as arguments, which every program of the user can read, and it
//! would drop the rest of the entry.
//!
//! The user is shown a [`Plan`] and agrees to it. The switch is worked out again then,
//! and is not made when it became another one, unless only fewer AI apps are left behind.
//! The plan names the settings it keeps and holds no value of them.

use std::cmp::Reverse;
use std::collections::HashMap;
use std::ops::Range;

use toml::Spanned;

use super::*;
use crate::provision::is_version;
use crate::provision::terminal::{leads_to_launcher, program_in, same_name};

/// What an entry holds when environment variables are taken from elsewhere: by Cursor from
/// a file, by Codex from its own environment, and by uv from files.
const FROM_ELSEWHERE: [&str; 3] = ["envFile", "env_vars", "UV_ENV_FILE"];

/// Has a Python say the version of its CPersona, or of the checkout whose folder follows
/// and nothing else. The folder Python is started in is not looked in. A package from
/// before it named its version is told by its installation; such a checkout is not.
const SAY_VERSION: &str = r#"import sys
from importlib.metadata import version
checkout = sys.argv[1:]
sys.path[:] = checkout or sys.path[1:]
try:
    from cpersona import __version__ as said
except ImportError:
    said = "" if checkout else version("cpersona")
print(said)"#;

/// How an entry starts the CPersona it does, for the screen to put in words.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Start {
    Uvx,
    Pipx,
    /// In a project's environment, by uv.
    Uv,
    /// The `cpersona` command pip, pipx or uv installed.
    Command,
    Python,
    /// From a source checkout's own files.
    Checkout,
}

/// What a switch does, for the user to agree to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Plan {
    /// The entry's name, which stays.
    pub entry: String,
    pub starts: Start,
    /// The CPersona version it starts now.
    pub from: String,
    /// The one it starts after the switch.
    pub to: String,
    /// The store it opens, which stays.
    pub store: String,
    /// The names of everything else it holds, which stays.
    pub keeps: Vec<String>,
    /// The AI apps, by their ids, in whose settings another entry has another install open
    /// that store, and goes on doing so. The two versions can read the store differently.
    pub others: Vec<String>,
}

/// Whether an entry that was switched can be put back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Undo {
    Ready,
    /// The settings file was changed after the switch. The copy is of the whole file, so
    /// putting it back would undo that change too. Or CPersona+'s plugin was added since, or
    /// the settings that would tell cannot be read.
    Changed,
}

/// What is asked for the version of an install.
#[derive(Debug, PartialEq)]
enum Ask {
    /// A program, with these arguments.
    Program(String, Vec<String>),
    /// The Python of the environment uv keeps in this folder, with these arguments.
    Environment(PathBuf, Vec<String>),
    /// The Python that this script starts with.
    Script(String),
}

/// What an entry's command line tells of the CPersona it starts.
#[derive(Debug, PartialEq)]
pub(super) struct Install {
    starts: Start,
    /// The version it names itself.
    pinned: Option<String>,
    /// None when no way is known.
    ask: Option<Ask>,
}

/// Where the first word of `args` is that is neither an option nor the value of one. An
/// option that takes a value and is not listed here gets that value taken for the word,
/// which is then nothing that starts CPersona.
fn first_word(args: &[&str]) -> Option<usize> {
    const TAKE_A_VALUE: [&str; 15] = [
        "--from",
        "--spec",
        "--with",
        "--python",
        "--index",
        "--default-index",
        "--index-url",
        "--prerelease",
        "--directory",
        "--project",
        "-i",
        "-p",
        "-w",
        "-W",
        "-X",
    ];
    let mut rest = args.iter().enumerate();
    while let Some((i, arg)) = rest.next() {
        if TAKE_A_VALUE.contains(arg) {
            rest.next();
        } else if !arg.starts_with('-') {
            return Some(i);
        }
    }
    None
}

/// The value one of `options` has in `args`.
fn option<'a>(args: &[&'a str], options: &[&str]) -> Option<&'a str> {
    args.iter().enumerate().find_map(|(i, arg)| {
        let (name, value) = match arg.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (*arg, args.get(i + 1).copied()),
        };
        value.filter(|_| options.contains(&name))
    })
}

fn is_the_package(requirement: &str) -> bool {
    package_name(requirement).eq_ignore_ascii_case("cpersona")
}

/// The version a requirement names exactly (`cpersona@2.7.0`, `cpersona[x]==2.7.0`).
pub(crate) fn pinned(requirement: &str) -> Option<String> {
    let rest = &requirement[package_name(requirement).len()..];
    let extras = rest.strip_prefix('[').and_then(|r| r.split_once(']'));
    let rest = extras.map_or(rest, |(_, rest)| rest).trim_start();
    let version = rest.strip_prefix("==").or(rest.strip_prefix('@'))?.trim();
    (is_the_package(requirement) && is_version(version)).then(|| version.to_owned())
}

/// The arguments with which a Python, after `options`, says the version of its CPersona,
/// or of the one in the folder `checkout`.
fn asking(options: &[&str], checkout: Option<&str>) -> Vec<String> {
    let said = ["-B", "-c", SAY_VERSION];
    let args = options.iter().chain(&said).copied().chain(checkout);
    args.map(str::to_owned).collect()
}

/// What the command line of an entry tells; None when it is no form of starting CPersona
/// here alone, with nothing said that CPersona+'s launcher would not be told.
fn install(e: &Entry) -> Option<Install> {
    let args: Vec<&str> = e.args.iter().map(String::as_str).collect();
    install_of(e.command.as_deref()?, &args)
}

/// The version of CPersona an entry names itself.
pub(super) fn pinned_by(e: &Entry) -> Option<String> {
    install(e)?.pinned
}

fn install_of(command: &str, args: &[&str]) -> Option<Install> {
    // A file of settings is read by no launcher.
    if args.iter().any(|arg| arg.starts_with("--env-file")) {
        return None;
    }
    let name = file_name(command).to_lowercase();
    match (name.strip_suffix(".exe").unwrap_or(&name), args) {
        ("cpersona", [] | ["stdio"]) => Some(Install {
            starts: Start::Command,
            pinned: None,
            ask: Some(Ask::Script(command.to_owned())),
        }),
        ("uvx", rest) => tool(command, &[], rest),
        ("uv", args) => {
            let (before, words) = args.split_at(first_word(args)?);
            match words {
                ["tool", "run", rest @ ..] => {
                    tool(command, &[before, &["tool", "run"]].concat(), rest)
                }
                ["run", rest @ ..] => project(before, rest),
                _ => None,
            }
        }
        ("pipx", ["run", rest @ ..]) => {
            let requirement = requirement(rest, "--spec")?;
            Some(Install {
                starts: Start::Pipx,
                pinned: pinned(requirement),
                ask: None,
            })
        }
        (_, args) if is_python(command) => {
            let (options, checkout) = started_by_python(args, None)?;
            let args = asking(options, checkout.as_deref());
            Some(Install {
                starts: checkout.map_or(Start::Python, |_| Start::Checkout),
                pinned: None,
                ask: Some(Ask::Program(command.to_owned(), args)),
            })
        }
        _ => None,
    }
}

/// What a package runner's arguments say to install, when they run CPersona and nothing
/// else; `from` is the option that gives it apart from the command to run.
fn requirement<'a>(args: &[&'a str], from: &str) -> Option<&'a str> {
    let at = first_word(args)?;
    let word = args[at];
    let alone = at + 1 == args.len() && is_the_package(word);
    alone.then(|| option(&args[..at], &[from]).unwrap_or(word))
}

/// `uvx`. It is asked without the network, so for the CPersona it already has.
fn tool(command: &str, before: &[&str], args: &[&str]) -> Option<Install> {
    const OFFLINE: &str = "--offline";
    let requirement = requirement(args, "--from")?;
    let options = &args[..args.len() - 1];
    // `cpersona@latest` is a form of the command to run alone.
    let from = requirement.split('@').next().unwrap_or(requirement);
    let from = match option(options, &["--from"]) {
        Some(_) => vec![],
        None => vec!["--from", from],
    };
    // uvx refuses that option when it is given twice.
    let options: Vec<&str> = options.iter().copied().filter(|o| *o != OFFLINE).collect();
    let ask = [before, &[OFFLINE], &options, &from, &["python"]].concat();
    Some(Install {
        starts: Start::Uvx,
        pinned: pinned(requirement),
        ask: Some(Ask::Program(command.to_owned(), asking(&ask, None))),
    })
}

/// `uv run` in a project's folder, with uv's options `before` that word and its arguments
/// after it. The project's Python is asked, not uv, which would make an environment where
/// there is none.
fn project(before: &[&str], args: &[&str]) -> Option<Install> {
    let (options, run) = args.split_at(first_word(args)?);
    let options = [before, options].concat();
    // uv changes to this folder first, so the other one and a script are relative to it.
    let from = option(&options, &["--directory"]);
    let checkout = match run {
        ["cpersona"] => None,
        [server] => Some(checkout_of(server, from)?),
        [python, args @ ..] if is_python(python) => started_by_python(args, from)?.1,
        _ => return None,
    };
    let folder = match option(&options, &["--project"]) {
        Some(project) => Some(Path::new(from.unwrap_or_default()).join(project)),
        None => from.map(PathBuf::from),
    };
    Some(Install {
        starts: Start::Uv,
        pinned: None,
        ask: folder
            .map(|folder| Ask::Environment(folder.join(".venv"), asking(&[], checkout.as_deref()))),
    })
}

fn is_python(command: &str) -> bool {
    let name = file_name(command).to_lowercase();
    name.starts_with("python") || ["py", "py.exe"].contains(&name.as_str())
}

/// The folder of the source checkout whose `server.py` this is, when it is run in the
/// folder `from`. One named relative to a folder the settings do not tell is not known.
fn checkout_of(server: &str, from: Option<&str>) -> Option<String> {
    let whole = Path::new(from.unwrap_or_default()).join(server);
    let whole = absolute(whole.to_str()?, Path::new(""))?;
    let folder = Path::new(&whole).parent()?.to_str()?;
    is_checkout_server(&whole).then(|| folder.to_owned())
}

/// The options Python is given when it runs `-m cpersona` or a checkout's `server.py`
/// alone, in the folder `from`, and that checkout's folder.
fn started_by_python<'a>(
    args: &'a [&'a str],
    from: Option<&str>,
) -> Option<(&'a [&'a str], Option<String>)> {
    let (options, checkout) = match args {
        [options @ .., "-m", "cpersona"] => (options, None),
        [options @ .., server] => (options, Some(checkout_of(server, from)?)),
        [] => return None,
    };
    // Another word is a program that is given the rest.
    first_word(options).is_none().then_some((options, checkout))
}

/// Whether an entry holds every setting CPersona is started with, in a form that means
/// the same wherever it is started. What an AI app makes of a value that is not text, or
/// that has a variable in it (`${KEY}`), is not known: CPersona compares what comes of it.
fn tells_its_settings(e: &Entry, home: &Path) -> bool {
    let ours = |name: &str| name.starts_with("CPERSONA_") || name.starts_with("EMBEDDING_");
    let elsewhere = |name: &str| FROM_ELSEWHERE.contains(&name);
    let mut set = e.env.iter().filter(|(_, value)| !value.is_empty());
    !e.more.iter().any(|name| ours(name) || elsewhere(name))
        && set.all(|(name, value)| match ours(name) {
            true if value.contains("${") => false,
            true if names_a_path(name) => absolute(value, home).is_some(),
            _ => !elsewhere(name),
        })
}

/// Whether `app`'s settings file names a store and cannot be read, so that an entry that
/// is not known may open it.
fn hides_a_store(app: &App) -> bool {
    let text = || fs::read_to_string(&app.file);
    app.own_entries().is_none() && !text().is_ok_and(|text| !text.contains(DB_PATH))
}

/// The entries of a settings file with this text; None when it cannot be read as one.
fn entries_in(file: &Path, text: &str) -> Option<Vec<Entry>> {
    if is_toml(file) {
        return entries_of_toml(text);
    }
    let all: Json = serde_json::from_str(text).ok()?;
    Some(entries_of_json(all.get("mcpServers")))
}

fn is_toml(file: &Path) -> bool {
    file.extension().is_some_and(|x| x == "toml")
}

/// Where the text of a server's command is in a settings file, and of its arguments.
type Found = (Range<usize>, Option<Range<usize>>);

fn found_in_toml(text: &str, name: &str) -> Option<Found> {
    #[derive(Deserialize)]
    struct File {
        mcp_servers: HashMap<String, Server>,
    }
    #[derive(Deserialize)]
    struct Server {
        command: Option<Spanned<toml::Value>>,
        args: Option<Spanned<toml::Value>>,
    }
    let mut file: File = toml::from_str(text).ok()?;
    let server = file.mcp_servers.remove(name)?;
    Some((server.command?.span(), server.args.map(|args| args.span())))
}

fn found_in_json(text: &str, name: &str) -> Option<Found> {
    // Of a name given twice, JSON readers take the last, and so does this.
    fn members(text: &str) -> Option<HashMap<String, &RawValue>> {
        serde_json::from_str(text).ok()
    }
    let servers = members(text)?.get("mcpServers")?.get();
    let server = members(members(servers)?.get(name)?.get())?;
    // What is borrowed is a part of `text`.
    let place = |value: &&RawValue| {
        let start = value.get().as_ptr() as usize - text.as_ptr() as usize;
        start..start + value.get().len()
    };
    Some((place(server.get("command")?), server.get("args").map(place)))
}

/// The Python that a program of Windows named like a script starts: pip and uv both make
/// one for each command, and write the whole path of the environment's Python into it, as
/// UTF-8. It is the last such path in it. None when there is none, as of a program that is
/// not such a one.
pub(super) fn python_named_in(program: &[u8]) -> Option<String> {
    const END: &[u8] = b".exe";
    let ends = program.windows(END.len()).enumerate().rev();
    let mut ends = ends.filter(|(_, part)| part.eq_ignore_ascii_case(END));
    ends.find_map(|(at, _)| {
        let before = &program[..at + END.len()];
        // No path has one of these, and what is before the path ends with one, or with
        // anything at all: the drive tells where it begins.
        let apart = |b: &u8| *b < b' ' || b"\"<>|".contains(b);
        let run = &before[before.iter().rposition(apart).map_or(0, |i| i + 1)..];
        let drive = |w: &[u8]| w[0].is_ascii_alphabetic() && w[1] == b':' && w[2] == b'\\';
        let path = &run[run.windows(3).rposition(drive)?..];
        let path = std::str::from_utf8(path).ok()?;
        is_python(path).then(|| path.to_owned())
    })
}

/// `text`, the settings file `file`, with its server `name` started by `launcher`, which is
/// given `args`: the text of the command and of the arguments is replaced, and every other
/// byte stays. An entry without arguments gets some only where they are needed.
fn switched(
    file: &Path,
    text: &str,
    name: &str,
    launcher: &Path,
    args: &[&str],
) -> Result<String, Reason> {
    let launcher = launcher.to_str().ok_or(Reason::Failed)?;
    let (found, launcher) = match is_toml(file) {
        true => (
            found_in_toml(text, name),
            toml::Value::from(launcher).to_string(),
        ),
        false => (found_in_json(text, name), Json::from(launcher).to_string()),
    };
    let (command, now) = found.ok_or(Reason::Unreadable)?;
    // Only an app whose settings are JSON is given any.
    let given = Json::from(args).to_string();
    let mut parts = match now {
        Some(now) => vec![(command, launcher), (now, given)],
        None if args.is_empty() => vec![(command, launcher)],
        None => vec![(command, format!("{launcher}, \"args\": {given}"))],
    };
    // From the end, so that a part's place still holds when its turn comes.
    parts.sort_by_key(|(place, _)| Reverse(place.start));
    let mut out = text.to_owned();
    for (place, new) in parts {
        out.replace_range(place, &new);
    }
    Ok(out)
}

impl Connector<'_> {
    /// [`Self::switchable`], where an entry of another install keeps CPersona+'s from being
    /// added or is there beside it; None where a switch is not what the app's row is about.
    pub(super) fn switching<'e>(
        &self,
        app: &'e App,
        all: &[App],
    ) -> Option<Result<(&'e Entry, Install), Reason>> {
        let there = match self.blocked(app, all) {
            Some(reason) => reason == Reason::OtherInstall,
            None => app.status(self.launcher()).other,
        };
        there.then(|| self.switchable(app, all))
    }

    /// The entry of another install in the app's own settings that can be switched, the
    /// first where there are more; else why the first cannot.
    fn switchable<'e>(&self, app: &'e App, all: &[App]) -> Result<(&'e Entry, Install), Reason> {
        let entries = app.own_entries().ok_or(Reason::Unreadable)?;
        let mut why = None;
        for e in entries {
            if classify(e, self.launcher()) == Some(Kind::Other) {
                match self.may_switch(e, all) {
                    Ok(install) => return Ok((e, install)),
                    Err(reason) => _ = why.get_or_insert(reason),
                }
            }
        }
        // It is in the settings of a folder, or of an app whose servers this one takes.
        let elsewhere = match app.status(self.launcher()).other {
            true => Reason::FolderOnly,
            false => Reason::OtherInstall,
        };
        Err(why.unwrap_or(elsewhere))
    }

    /// What the settings and the services tell of switching `e`, without running a
    /// program.
    fn may_switch(&self, e: &Entry, all: &[App]) -> Result<Install, Reason> {
        let remote = e.var(REMOTE_URL).is_some_and(|url| !url.is_empty());
        if e.command.is_none() || starts_relay(e) || remote {
            return Err(Reason::Remote);
        }
        if e.off {
            return Err(Reason::TurnedOff);
        }
        let home = &self.places.home;
        let told = store_of(e, self.launcher()).zip(install(e));
        let (store, found) = told.ok_or(Reason::NotTold)?;
        // Every client's settings are compared below, so all have to tell theirs.
        let tells = |client| {
            let ours = classify(client, self.launcher()) == Some(Kind::Ours);
            (ours || install(client).is_some()) && tells_its_settings(client, home)
        };
        if all.iter().any(hides_a_store) || !entries_of(store, all).all(tells) {
            return Err(Reason::NotTold);
        }
        if self.newer_opens(all, store) {
            Err(Reason::Newer)
        } else if let Some(reason) = self.store_differs(all, store, &e.settings(home)) {
            Err(reason)
        } else if !self.set_up {
            // Last, as for connecting: what the setup does not change is told before it.
            Err(Reason::NotSetUp)
        } else {
            Ok(found)
        }
    }

    /// What the app's row offers to switch, else why it offers nothing.
    fn offered<'e>(&self, app: &'e App, all: &[App]) -> Result<(&'e Entry, Install), Reason> {
        self.switching(app, all).unwrap_or_else(|| {
            // Without a reason, no other install is there any more.
            Err(self.blocked(app, all).unwrap_or(Reason::Changed))
        })
    }

    /// The apps in whose settings an entry besides `e` has another install open the store.
    fn others_on(&self, store: &str, e: &Entry, all: &[App]) -> Vec<String> {
        let stays = |other: &Entry| {
            let ours = classify(other, self.launcher()) == Some(Kind::Ours);
            !std::ptr::eq(other, e) && !other.off && !ours
        };
        let one = |app: &&App| entries_of(store, std::slice::from_ref(*app)).any(stays);
        all.iter()
            .filter(one)
            .map(|app| app.id.to_owned())
            .collect()
    }

    /// What switching the app's entry does. Changes nothing, and asks the other install
    /// for its version, which can take seconds.
    pub fn plan(&self, id: &str) -> Result<Plan, Failure> {
        Ok(self.planned(id)?.0)
    }

    /// The plan, and the entry it is of as the settings hold it.
    fn planned(&self, id: &str) -> Result<(Plan, Entry), Reason> {
        let (entry, install) = {
            let all = apps(self.places);
            let (entry, install) = self.offered(named(&all, id)?, &all)?;
            (entry.clone(), install)
        };
        let from = self
            .version_of(&entry, install)
            .ok_or(Reason::Unversioned)?;
        if newer(&from, self.version) {
            return Err(Reason::Newer);
        }
        // Checked again after the seconds it took to ask.
        let all = apps(self.places);
        let (now, install) = self.offered(named(&all, id)?, &all)?;
        if *now != entry {
            return Err(Reason::Changed);
        }
        let names = entry.env.iter().map(|(name, _)| name);
        let names = names.filter(|name| *name != DB_PATH).chain(&entry.more);
        let store = entry.var(DB_PATH).unwrap_or_default();
        let plan = Plan {
            entry: entry.name.clone(),
            starts: install.starts,
            from,
            to: self.version.to_owned(),
            others: self.others_on(store, now, &all),
            store: store.to_owned(),
            keeps: names.cloned().collect(),
        };
        Ok((plan, entry))
    }

    /// The version of CPersona an entry starts: the one it names, or CPersona+'s own where
    /// its command is a link to the launcher, else what the install's own Python says. That
    /// Python opens no store.
    fn version_of(&self, e: &Entry, install: Install) -> Option<String> {
        if install.pinned.is_some() {
            return install.pinned;
        }
        let ask = install.ask?;
        let on = self.places.on;
        let path = match e.var_on(on, "PATH") {
            Some(path) => path.into(),
            None => self.search_path(self.terminal().as_ref()),
        };
        // A path that is not absolute is relative to where the AI app runs, which is not
        // known.
        let find = |program: &str| -> Option<PathBuf> {
            if file_name(program) != program {
                let whole = Some(PathBuf::from(program)).filter(|p| p.is_absolute())?;
                // It can be written without its ending on Windows.
                return self.places.program(&whole).or(Some(whole));
            }
            let mut dirs = std::env::split_paths(&path).filter(|dir| dir.is_absolute());
            dirs.find_map(|dir| program_in(on, &dir, program))
        };
        let (program, args) = match ask {
            Ask::Program(program, args) => (find(&program)?, args),
            Ask::Environment(folder, args) => {
                let python = match on {
                    Platform::Windows => "Scripts/python.exe",
                    _ => "bin/python",
                };
                (find(folder.join(python).to_str()?)?, args)
            }
            Ask::Script(script) => {
                let script = find(&script)?;
                // Its version is known, and a shell starts it, not a Python.
                if leads_to_launcher(&script, self.launcher()?) {
                    return Some(self.version.to_owned());
                }
                let text = fs::read(script).ok()?;
                let python = if on == Platform::Windows {
                    python_named_in(&text)?
                } else {
                    let first = text.split(|b| *b == b'\n').next()?;
                    let python = std::str::from_utf8(first).ok()?.strip_prefix("#!")?.trim();
                    // A script of the user's own can start with any program.
                    let known = is_python(python) && Path::new(python).is_absolute();
                    known.then(|| python.to_owned())?
                };
                (python.into(), asking(&[], None))
            }
        };
        // What tells uv and Python where to look is given as the AI app gives it.
        let own = e.env.iter();
        let own = own.filter(|(name, _)| {
            let starts = |with: &str| {
                name.get(..with.len())
                    .is_some_and(|n| same_name(on, n, with))
            };
            starts("UV_") || starts("PYTHON")
        });
        let mut env = self.env_for_programs(&path);
        env.extend(own.map(|(n, v)| (n.into(), v.into())));
        let call = Call {
            program,
            args: args.into_iter().map(OsString::from).collect(),
            env,
            limit: Some(SHELL_LIMIT),
        };
        let out = self.sys.run(&call, &mut |_| {}, &mut || {}).ok()?;
        let said = String::from_utf8(out.stdout).ok()?;
        let said = said.trim();
        (out.success && is_version(said)).then(|| said.to_owned())
    }

    /// Has the app's entry start CPersona+'s CPersona, as the user agreed to.
    pub fn switch(&self, id: &str, agreed: &Plan) -> Result<Row, Failure> {
        {
            let all = apps(self.places);
            self.offered(named(&all, id)?, &all)?;
        }
        // Asked before all is checked, as the user's shell can take seconds to start, and
        // what was checked should be what is changed.
        if self.is_elsewhere(id, || self.terminal()) {
            return Err(Reason::Unsupported.into());
        }
        let (mut plan, entry) = self.planned(id)?;
        // One that was switched too since the plan was shown no longer stays on another
        // install: the user agreed to more than what is left.
        if plan.others.iter().all(|app| agreed.others.contains(app)) {
            plan.others.clone_from(&agreed.others);
        }
        if plan != *agreed {
            return Err(Reason::Changed.into());
        }
        let launcher = self.launcher().ok_or(Reason::NotSetUp)?;
        let all = apps(self.places);
        self.start_ours(named(&all, id)?, &entry, launcher)?;
        self.starts_ours(id, entry, launcher)
    }

    /// The app's row, if its settings now hold `entry` with the launcher for what it
    /// starts, and all else as it was.
    pub(super) fn starts_ours(
        &self,
        id: &str,
        entry: Entry,
        launcher: &Path,
    ) -> Result<Row, Failure> {
        let wanted = Entry {
            command: launcher.to_str().map(str::to_owned),
            args: given(id).iter().map(|arg| arg.to_string()).collect(),
            ..entry
        };
        self.settled(id, |app| {
            app.own_entries().is_some_and(|all| all.contains(&wanted))
        })
    }

    /// Has `entry` start the launcher, if the settings still hold it as it was checked.
    pub(super) fn start_ours(
        &self,
        app: &App,
        entry: &Entry,
        launcher: &Path,
    ) -> Result<(), Reason> {
        self.rewrite(app, |text| {
            let there = entries_in(&app.file, text).ok_or(Reason::Unreadable)?;
            match there.contains(entry) {
                true => switched(&app.file, text, &entry.name, launcher, given(app.id)),
                false => Err(Reason::Changed),
            }
        })
    }

    /// The app's settings file as it was before an entry of ours was switched, and as the
    /// switch left it; None when no entry of ours is known to have been switched. The
    /// copies tell: in the newest that does not hold the entry as ours, it is of another
    /// install, and switching that one gives the entry that is there now. One that differs
    /// was added since, as after the settings file was deleted. Of several, it is the switch
    /// that left the file as it is now, if one did.
    fn switched_from(&self, app: &App) -> Option<(String, String)> {
        let launcher = self.launcher()?;
        let is = |e: &Entry, kind| classify(e, Some(launcher)) == Some(kind);
        let own = app.own_entries()?.iter();
        let own = own.filter(|e| is(e, Kind::Ours));
        let switch = |ours: &Entry| {
            let copies = self.copies_of(app.id).ok()?;
            let texts = copies.iter().rev().filter_map(|(_, copy)| {
                let text = fs::read_to_string(copy).ok()?;
                let mut there = entries_in(&app.file, &text)?.into_iter();
                Some((there.find(|e| e.name == ours.name), text))
            });
            let mut before =
                texts.skip_while(|(then, _)| then.as_ref().is_some_and(|e| is(e, Kind::Ours)));
            let (then, text) = before.next()?;
            if !is(&then?, Kind::Other) {
                return None;
            }
            let after = switched(&app.file, &text, &ours.name, launcher, given(app.id)).ok()?;
            let left = entries_in(&app.file, &after)?;
            left.contains(ours).then_some((text, after))
        };
        let mut switches: Vec<_> = own.filter_map(switch).collect();
        let now = fs::read_to_string(&app.file).ok();
        let left = |(_, after): &(String, String)| Some(after) == now.as_ref();
        let last = switches.iter().position(left).unwrap_or_default();
        (last < switches.len()).then(|| switches.swap_remove(last))
    }

    /// Whether an entry of ours was switched, and can be put back. It cannot once our plugin
    /// is there, or may be: its hooks would go on without the entry they belong to.
    pub(super) fn undoable(&self, app: &App) -> Option<Undo> {
        let (_, after) = self.switched_from(app)?;
        match fs::read_to_string(&app.file) {
            Ok(now) if now == after && !self.may_have_our_plugin(app) => Some(Undo::Ready),
            _ => Some(Undo::Changed),
        }
    }

    /// Puts the app's settings file back as it was before its entry was switched, when
    /// nothing in it changed since.
    pub fn undo(&self, id: &str) -> Result<Row, Failure> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        if let Some(reason) = app.unplaced {
            return Err(reason.into());
        }
        app.own_entries().ok_or(Reason::Unreadable)?;
        if self.may_have_our_plugin(app) {
            return Err(Reason::Changed.into());
        }
        let (before, after) = self.switched_from(app).ok_or(Reason::Changed)?;
        let wanted = entries_in(&app.file, &before);
        self.rewrite(app, |text| match text == after {
            true => Ok(before),
            false => Err(Reason::Changed),
        })?;
        self.settled(id, |app| app.own_entries() == wanted.as_deref())
    }
}

/// What switching the app's entry of another install to CPersona+'s CPersona does.
#[tauri::command]
pub async fn plan_switch(app: tauri::AppHandle, id: String) -> Result<Plan, Failure> {
    let failed = || Err(Reason::Failed.into());
    tauri::async_runtime::spawn_blocking(move || {
        on_this_computer(&app, |c| c.plan(&id)).unwrap_or_else(|_| failed())
    })
    .await
    .unwrap_or_else(|_| failed())
}

/// Makes the switch the user agreed to, and answers with the app's row as the settings
/// then read.
#[tauri::command]
pub async fn switch_app(app: tauri::AppHandle, id: String, plan: Plan) -> Result<Row, Failure> {
    change(app, id, move |c, id| c.switch(id, &plan)).await
}

/// Undoes the switch of the app's entry, and answers with its row as the settings then
/// read.
#[tauri::command]
pub async fn undo_switch(app: tauri::AppHandle, id: String) -> Result<Row, Failure> {
    change(app, id, |c, id| c.undo(id)).await
}
