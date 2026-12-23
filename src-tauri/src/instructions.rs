//! Which AI apps' own instructions name a tool that CPersona's short tool list leaves out.
//!
//! An AI app builds the tools its model may call from the list it is shown, so an
//! instruction to call a tool by a name the list leaves out stops working without a word.
//! The instructions are the user's own writing. They are read here and nothing of them
//! leaves: the answer is a state for each app and names that came from CPersona's list,
//! never a line, a length or a path.
//!
//! Only files that apply to every project are read, and only themselves: not a file one of
//! them imports, not a folder of further rules, not a project's own instructions. The
//! screen says so.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::connections::Places;

/// Longer than any instructions: Claude Code warns from 40,000 characters on. A longer
/// file is not read in part, which could miss a name.
const MAX_BYTES: u64 = 1024 * 1024;
/// How long all the files may take: one can be on a disk that does not answer.
const READ_WITHIN: Duration = Duration::from_secs(3);
/// How much before a name is looked at. No app's prefix comes near it, and a long file
/// without a space would otherwise be gone through again for each name in it.
const MAX_PREFIX: usize = 256;

/// One AI app and what its instructions name.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Instructions {
    /// The app's id on the connections screen.
    pub id: &'static str,
    #[serde(flatten)]
    pub found: Found,
}

/// What is known of one app's instructions. With several files, a name found in one says
/// more than another that could not be read, and that more than one that names nothing.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Found {
    /// There is no such file.
    Absent,
    /// A file is there and what it names is not known.
    Unreadable,
    /// The files hold none of the names.
    Nothing,
    Named {
        names: Vec<String>,
    },
}

/// Where an app keeps the instructions it loads in every project.
struct Source {
    id: &'static str,
    files: Vec<PathBuf>,
    /// The app loads only the first of them that is not empty.
    first: bool,
}

/// The places the apps' documentation gives:
/// - Claude Code: <https://code.claude.com/docs/en/memory>
/// - Codex: <https://learn.chatgpt.com/docs/agent-configuration/agents-md>
/// - Antigravity: <https://antigravity.google/docs/rules>
/// - Grok Build: <https://docs.grok.com/build/features/project-rules>. It also loads
///   Claude Code's file, which is looked at as Claude Code's.
///
/// Cursor and Claude Desktop keep theirs in their own settings, not in a documented file,
/// so nothing is said about them.
fn sources(p: &Places) -> [Source; 4] {
    let all = |id, folder: PathBuf, names: &[&str]| Source {
        id,
        files: names.iter().map(|name| folder.join(name)).collect(),
        first: false,
    };
    [
        all("code", p.home.join(".claude"), &["CLAUDE.md"]),
        Source {
            first: true,
            ..all("codex", p.codex_dir(), &["AGENTS.override.md", "AGENTS.md"])
        },
        all(
            "agy",
            p.home.join(".gemini"),
            &[
                "GEMINI.md",
                "AGENTS.md",
                "config/GEMINI.md",
                "config/AGENTS.md",
            ],
        ),
        all(
            "grok",
            p.home.join(".grok"),
            &[
                "AGENTS.md",
                "Agents.md",
                "AGENT.md",
                "CLAUDE.md",
                "Claude.md",
                "CLAUDE.local.md",
            ],
        ),
    ]
}

/// What each app's instructions name of `tools`, in the order of the connections screen.
pub fn naming(p: Places, tools: Vec<String>) -> Vec<Instructions> {
    let sources = sources(&p);
    let ids = sources.each_ref().map(|s| s.id);
    let found = each_within(READ_WITHIN, sources, move |source| look(source, &p, &tools));
    ids.into_iter()
        .zip(found)
        .map(|(id, found)| Instructions { id, found })
        .collect()
}

/// Looks at every source at once, and calls the ones that have not answered after `limit`
/// unreadable. Reading a file cannot be taken back, so such a look is left to end by itself.
fn each_within<S: Send + 'static>(
    limit: Duration,
    sources: impl IntoIterator<Item = S>,
    look: impl Fn(&S) -> Found + Send + Sync + 'static,
) -> Vec<Found> {
    let until = Instant::now() + limit;
    let look = Arc::new(look);
    let begun: Vec<mpsc::Receiver<Found>> = sources
        .into_iter()
        .map(|source| {
            let (tell, told) = mpsc::channel();
            let look = Arc::clone(&look);
            thread::spawn(move || tell.send(look(&source)));
            told
        })
        .collect();
    begun
        .into_iter()
        .map(|told| {
            told.recv_timeout(until.saturating_duration_since(Instant::now()))
                .unwrap_or(Found::Unreadable)
        })
        .collect()
}

fn look(source: &Source, p: &Places, tools: &[String]) -> Found {
    let mut texts = Vec::new();
    let mut unreadable = false;
    for file in &source.files {
        let loaded = match text(file, p) {
            Ok(None) => false,
            Ok(Some(text)) => {
                let loaded = !text.trim().is_empty();
                texts.push(text);
                loaded
            }
            Err(()) => {
                unreadable = true;
                true
            }
        };
        if source.first && loaded {
            break;
        }
    }
    let names = names_in(&texts, tools);
    if !names.is_empty() {
        Found::Named { names }
    } else if unreadable {
        Found::Unreadable
    } else if texts.is_empty() {
        Found::Absent
    } else {
        Found::Nothing
    }
}

/// The `tools` any of `texts` names, in the order of `tools`.
fn names_in(texts: &[String], tools: &[String]) -> Vec<String> {
    // Some editors escape a name's underscores for Markdown.
    let texts: Vec<String> = texts.iter().map(|t| t.replace("\\_", "_")).collect();
    tools
        .iter()
        .filter(|tool| texts.iter().any(|text| names(text, tool)))
        .cloned()
        .collect()
}

/// The text of the file at `path`, behind a link too; None when there is none. An error
/// when it is something else than a file, too long, not UTF-8 text, or behind a link into a
/// folder whose files macOS opens only after it asked the user.
fn text(path: &Path, p: &Places) -> Result<Option<String>, ()> {
    let real = match fs::canonicalize(path) {
        Ok(real) => real,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    if !p.readable_project(&real) {
        return Err(());
    }
    // Asked before it is opened: opening a pipe waits for someone to write to it.
    if !fs::metadata(&real).map_err(|_| ())?.is_file() {
        return Err(());
    }
    let mut read = Vec::new();
    fs::File::open(&real)
        .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut read))
        .map_err(|_| ())?;
    if read.len() as u64 > MAX_BYTES {
        return Err(());
    }
    // Text with a NUL is another encoding's, in which no name would be found.
    String::from_utf8(read)
        .ok()
        .filter(|text| !text.contains('\0'))
        .map(Some)
        .ok_or(())
}

/// Whether `c` can be part of a tool's name. Letters outside ASCII cannot: Japanese is
/// written right against the name.
fn in_name(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Whether `text` holds `tool` as a whole name, as an instruction to call it would write
/// it: alone, or behind the prefix an AI app gives an MCP server's tools
/// (`mcp__<server>__`, `<server>__` or `mcp_<server>_`). A name given to a gateway as its
/// operation (`op="recall"`) does not count, as such a call works with the short list.
///
/// A name that is also a word, as `recall` is, counts wherever it stands in lower case:
/// nothing in the text tells the two apart for certain, so the screen says that the word is
/// there, not that the tool is called.
fn names(text: &str, tool: &str) -> bool {
    text.match_indices(tool).any(|(at, _)| {
        let from = (at.saturating_sub(MAX_PREFIX)..=at).find(|i| text.is_char_boundary(*i));
        let before = &text[from.unwrap_or(at)..at];
        let after = &text[at + tool.len()..];
        // An underscore alone beside the name is Markdown's emphasis.
        let ends = !after
            .trim_start_matches('_')
            .starts_with(|c: char| c.is_ascii_alphanumeric());
        ends && begins(before) && !is_operation(before)
    })
}

/// Whether a name can begin after `before`.
fn begins(before: &str) -> bool {
    let joined = |part: fn(char) -> bool| &before[before.trim_end_matches(part).len()..];
    let prefix = joined(in_name);
    // A server's name can hold hyphens.
    let whole = joined(|c| in_name(c) || c == '-');
    prefix.trim_matches('_').is_empty()
        || prefix.ends_with("__")
        || (whole.starts_with("mcp_") && !whole.starts_with("mcp__") && prefix.ends_with('_'))
}

/// Whether what follows `before` is the value of `op`: `op="`, `op='` or `"op": "`.
fn is_operation(before: &str) -> bool {
    let bare = |s: &str| s.trim_end_matches(['"', '\'', '`', '\\', ' ']).len();
    let value = &before[..bare(before)];
    value
        .strip_suffix(['=', ':'])
        .and_then(|key| key[..bare(key)].strip_suffix("op"))
        .is_some_and(|rest| !rest.ends_with(in_name))
}

#[cfg(test)]
mod tests;
