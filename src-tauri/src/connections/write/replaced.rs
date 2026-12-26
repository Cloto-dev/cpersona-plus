//! The entry that another one took the place of, and putting one back as it was.
//!
//! The copies that are kept before each change ([`super`]) tell what was there, as they do
//! for undoing a switch. One entry is taken from a copy and put into the settings as they are
//! now: a command of the AI app would be given the values of its settings, API keys among
//! them, as arguments, which every program of the user can read.
//!
//! | The app comes back to this computer | What it gets |
//! | --- | --- |
//! | The entry for a server took the place of one of ours, whose store is there and can be opened with its settings by the rules for a switch | that entry, with all it held |
//! | No copy has it, its store is gone, another program opens that with other settings, or the file is written in a way it cannot be put into | a new one, as an app that is not connected |

use std::ops::Range;

use super::*;

/// The values of a settings file with this text, and what its servers are under; None when it
/// cannot be read as one.
fn values(file: &Path, text: &str) -> Option<(Json, &'static str)> {
    if switch::is_toml(file) {
        let table = text.parse::<toml::Table>().ok()?;
        return Some((serde_json::to_value(table).ok()?, "mcp_servers"));
    }
    let empty = text.trim().is_empty();
    let all = if empty { "{}" } else { text };
    Some((serde_json::from_str(all).ok()?, "mcpServers"))
}

/// The servers in the text of a JSON settings file, each as it is written there.
fn servers(text: &str) -> Option<Vec<(String, Node)>> {
    let Members(root) = serde_json::from_str(text).ok()?;
    let (_, servers) = root.into_iter().rfind(|(name, _)| name == "mcpServers")?;
    let Node::Kept(servers) = servers else {
        return None;
    };
    let Members(servers) = serde_json::from_str(servers.get()).ok()?;
    Some(servers)
}

/// Where the tables of the server `name` are in a TOML text: each from its header to the last
/// line of it or of its own that follow it. The empty lines and the comments after that are
/// taken for those of what comes next, or for the user's: a server can be kept in one.
fn tables(text: &str, name: &str) -> Vec<Range<usize>> {
    let own = ["mcp_servers", name];
    let mut found: Vec<Range<usize>> = Vec::new();
    let (mut at, mut within) = (0, false);
    for line in text.split_inclusive('\n') {
        if let Some(path) = header(line) {
            let was_within = within;
            within = path.iter().take(own.len()).eq(own);
            if within && !was_within {
                found.push(at..at);
            }
        }
        at += line.len();
        // One like that in a text of several lines has the end of the text after it.
        let says = !is_blank(line) && !line.trim_start().starts_with('#');
        if within
            && says
            && let Some(last) = found.last_mut()
        {
            last.end = at;
        }
    }
    found
}

fn is_blank(line: &str) -> bool {
    line.trim().is_empty()
}

/// The path a line names, when it is the header of a table.
fn header(line: &str) -> Option<Vec<String>> {
    if !line.trim_start().starts_with('[') {
        return None;
    }
    let mut table = line.parse::<toml::Table>().ok()?;
    let mut path = Vec::new();
    while let Some((name, value)) = table.into_iter().next() {
        path.push(name);
        table = match value {
            toml::Value::Table(table) => table,
            _ => break,
        };
    }
    Some(path)
}

/// `now`, a text of the settings file `file`, with its server `name` as the text `then` has
/// it, in its place or else after all others. Everything else stays the text it is. None
/// where that cannot be done, as the result would hold anything else than that: a TOML file
/// can give a server without a table of its own.
fn with_entry_of(file: &Path, now: &str, then: &str, name: &str) -> Option<String> {
    let text = if switch::is_toml(file) {
        let theirs = tables(then, name);
        // The empty line they had after them, if they had one.
        let after = theirs.last().map_or("", |last| &then[last.end..]);
        let gap = after.split_inclusive('\n').next().unwrap_or_default();
        let theirs: String = theirs.into_iter().map(|t| &then[t]).collect();
        let ours = tables(now, name);
        let mut text = now.to_owned();
        for table in ours.iter().rev() {
            text.replace_range(table.clone(), "");
        }
        let at = ours.first().map_or(text.len(), |first| first.start);
        let line = |text: &str| {
            if text.is_empty() || text.ends_with('\n') {
                ""
            } else {
                "\n"
            }
        };
        let next = text[at..].split_inclusive('\n').next();
        let gap = if is_blank(gap) && !next.is_some_and(is_blank) {
            gap
        } else {
            ""
        };
        let whole = format!("{}{theirs}{}{gap}", line(&text[..at]), line(&theirs));
        text.insert_str(at, &whole);
        text
    } else {
        let mut theirs = servers(then)?.into_iter();
        let (_, theirs) = theirs.rfind(|(n, _)| n == name)?;
        let put = |servers: &mut Vec<(String, Node)>| {
            match servers.iter().rposition(|(n, _)| n == name) {
                Some(at) => servers[at].1 = theirs,
                None => servers.push((name.to_owned(), theirs)),
            }
            Ok(())
        };
        edited(now, put).ok()?
    };
    let ((mut wanted, key), (then, _)) = (values(file, now)?, values(file, then)?);
    wanted[key][name] = then.get(key)?.get(name)?.clone();
    (values(file, &text)?.0 == wanted).then_some(text)
}

/// What a copy of an app's settings has.
pub(super) struct Before {
    pub entry: Option<Entry>,
    /// The copy's, and all of its text.
    pub number: u64,
    pub text: String,
}

/// An entry that comes back.
pub(super) struct Back {
    pub entry: Entry,
    /// The app's settings as they are now, and with it.
    now: String,
    with: String,
}

impl Connector<'_> {
    /// The newest copy of the settings file `file`, of those under `label`, in which the entry
    /// `name` is not one that `stays` so; the copies since then hold it as it is there now.
    pub(super) fn before(
        &self,
        file: &Path,
        label: &str,
        name: &str,
        stays: impl Fn(&Entry) -> bool,
    ) -> Option<Before> {
        let copies = self.copies_of(label).ok()?;
        let copies = copies.iter().rev().filter_map(|(number, copy)| {
            let text = fs::read_to_string(copy).ok()?;
            let mut there = switch::entries_in(file, &text)?.into_iter();
            Some(Before {
                entry: there.find(|e| e.name == name),
                number: *number,
                text,
            })
        });
        let mut before = copies.skip_while(|then| then.entry.as_ref().is_some_and(&stays));
        before.next()
    }

    /// What has the entry for this computer that the app's one for a server took the place of.
    /// None where there was none, or where the user removed it before.
    pub(super) fn replaced(&self, app: &App) -> Option<Before> {
        self.replaced_in(&app.file, app.id, app.own_entries()?)
    }

    /// The same for the settings file `file`, which holds `entries`.
    pub(super) fn replaced_in(
        &self,
        file: &Path,
        label: &str,
        entries: &[Entry],
    ) -> Option<Before> {
        let own: Vec<_> = entries.iter().filter(|e| self.is_ours(e)).collect();
        let [ours] = own[..] else {
            return None;
        };
        ours.remote()?;
        let to_a_server = |e: &Entry| self.is_ours(e) && e.remote().is_some();
        let before = self.before(file, label, &ours.name, to_a_server)?;
        let has_it = before.entry.as_ref().is_some_and(|e| self.is_ours(e));
        has_it.then_some(before)
    }

    /// What comes back with the app to this computer; None where it gets a new entry.
    pub(super) fn comes_back(&self, app: &App, all: &[App]) -> Option<Back> {
        let before = self.replaced(app)?;
        let entry = before.entry?;
        let store = store_of(&entry, self.launcher())?;
        let settings = entry.settings(&self.places.home);
        let fits = self.set_up
            && is_there(store)
            && !app.cuts(&entry)
            && !self.newer_opens(all, store)
            && self.store_differs(all, store, &settings).is_none();
        let now = fits.then(|| fs::read_to_string(&app.file).ok()).flatten()?;
        let with = with_entry_of(&app.file, &now, &before.text, &entry.name)?;
        Some(Back { entry, now, with })
    }

    pub(super) fn put_back(&self, app: &App, back: Back) -> Result<(), Reason> {
        self.rewrite(app, |text| match text == back.now {
            true => Ok(back.with),
            false => Err(Reason::Changed),
        })
    }

    /// After a change that did not come about: puts those of the entries `names` back that it
    /// took out, as they are in `before`, the text of the file before it. Tells whether all
    /// are there.
    pub(super) fn put_back_lost(&self, id: &str, before: &[u8], names: &[String]) -> bool {
        let put = || -> Option<()> {
            let all = apps(self.places);
            let app = named(&all, id).ok()?;
            let there = app.own_entries()?;
            let is_lost = |name: &&String| there.iter().all(|e| e.name != **name);
            let lost: Vec<_> = names.iter().filter(is_lost).collect();
            if lost.is_empty() {
                return Some(());
            }
            let before = std::str::from_utf8(before).ok()?;
            let now = fs::read_to_string(&app.file).ok()?;
            let with = lost.iter().try_fold(now.clone(), |text, name| {
                with_entry_of(&app.file, &text, before, name)
            })?;
            // Without a copy: the one of before the change has all that this puts back.
            replace(&app.file, Some(now.as_bytes()), with.as_bytes()).ok()
        };
        put().is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const THEN: &str = r#"model = "x"

# The user's own.
[mcp_servers.memory]
command = "/app/cpersona"
startup_timeout_sec = 30 # seconds

[mcp_servers.memory.env]
"A.B" = '''
[x
'''

[mcp_servers.files]
command = "npx"
"#;

    #[test]
    fn an_entry_is_put_back_into_toml_as_it_was_written() {
        let toml = |now: &str, then: &str, name: &str| {
            with_entry_of(Path::new("config.toml"), now, then, name)
        };
        let from = THEN.find("[mcp_servers.memory]").unwrap();
        let entry = &THEN[from..THEN.find("[mcp_servers.files]").unwrap()];
        for (now, wanted) in [
            // In the place of the one that is there.
            (
                "a = 1\n\n[mcp_servers.memory]\ncommand = 'c'\nargs = [\"proxy\"]\n\n[z]\nb = 2\n",
                format!("a = 1\n\n{entry}[z]\nb = 2\n"),
            ),
            // Written in two places, with another between them.
            (
                "[mcp_servers.memory]\ncommand = 'c'\n[z]\nb = 2\n[mcp_servers.memory.env]\nC = '1'\n",
                format!("{entry}[z]\nb = 2\n"),
            ),
            // At the end, where it is gone.
            ("a = 1", format!("a = 1\n{entry}")),
            ("", entry.to_owned()),
            // What follows it is not its own, up to the end of the file.
            (
                "[mcp_servers.memory]\ncommand = 'c'\n# one\n\n  # two\n[z]\nb = 2\n",
                format!("{entry}# one\n\n  # two\n[z]\nb = 2\n"),
            ),
            (
                "[mcp_servers.memory]\r\ncommand = 'c'\r\n\r\n# one",
                format!(
                    "{}\r\n# one",
                    entry.trim_end_matches('\n').to_owned() + "\n"
                ),
            ),
        ] {
            assert_eq!(toml(now, THEN, "memory"), Some(wanted), "{now}");
        }
        // One between its tables is its own, and one after them was another's then.
        let env = "[mcp_servers.memory.env]";
        let within = THEN.replace(env, &format!("# its own\n\n{env}"));
        let then = within.replace("[mcp_servers.files]", "# another's\n[mcp_servers.files]");
        let wanted = &within[from..within.find("[mcp_servers.files]").unwrap()];
        assert_eq!(toml("", &then, "memory").as_deref(), Some(wanted));
        // Also right behind its last line, where it would be taken for the empty one.
        let then = THEN.replace("\n[mcp_servers.files]", "# another's\n[mcp_servers.files]");
        assert!(then.contains("\n# another's") && !then.contains("\n\n# another's"));
        let bare = entry.trim_end_matches('\n').to_owned() + "\n";
        assert_eq!(
            toml("a = 1\n", &then, "memory"),
            Some(format!("a = 1\n{bare}"))
        );
        let with = format!("a = 1\n{wanted}# after\n");
        let wanted = format!("a = 1\n{entry}# after\n");
        assert_eq!(toml(&with, THEN, "memory"), Some(wanted));
        // One without a table of its own, and a text in one that looks like a header: what
        // would come of them is not what was there.
        let within = "[mcp_servers]\nmemory = { command = 'c' }\n";
        assert_eq!(toml(within, THEN, "memory"), None);
        assert_eq!(toml("a = 1", within, "memory"), None);
        let looks = THEN.replace("[x\n", "[mcp_servers.files]\n");
        assert_eq!(toml("a = 1", &looks, "memory"), None);
        assert_eq!(toml("a = 1", THEN, "gone"), None);
    }

    #[test]
    fn an_entry_is_put_back_into_json_as_it_was_written() {
        let json =
            |now: &str, then: &str| with_entry_of(Path::new("mcp.json"), now, then, "memory");
        let then = r#"{"mcpServers": {"memory": {"command":"c",  "disabled": true}}, "n": 1}"#;
        let now = "{\n  \"n\": [2,  3],\n  \"mcpServers\": {\n    \"memory\": {},\n    \
                   \"b\": {\"x\":1}\n  }\n}\n";
        let with = now.replace("{},", "{\"command\":\"c\",  \"disabled\": true},");
        assert_eq!(json(now, then), Some(with));
        let gone = json(r#"{"mcpServers": {"b": {"x":1}}}"#, then).unwrap();
        assert!(gone.contains(r#""memory": {"command":"c",  "disabled": true}"#));
        assert_eq!(json(now, "{}"), None);
        assert_eq!(json("{", then), None);
    }
}
