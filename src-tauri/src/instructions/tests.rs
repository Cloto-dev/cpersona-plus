use super::*;
use crate::provision::Platform;

/// A temporary home, with nothing in it and no place outside it.
struct Home {
    root: PathBuf,
}

impl Home {
    fn new(name: &str) -> Home {
        let root =
            std::env::temp_dir().join(format!("cpp-instructions-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        // As the system spells it: macOS's temporary folder is behind a link.
        Home {
            root: fs::canonicalize(&root).unwrap(),
        }
    }

    fn places(&self) -> Places {
        Places {
            protected: vec![self.root.join("Documents")],
            ..Places::under(Platform::HERE, &self.root, self.root.clone())
        }
    }

    fn write(&self, rel: &str, body: impl AsRef<[u8]>) -> PathBuf {
        let path = self.root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, body).unwrap();
        path
    }

    /// What is known of `id`'s instructions in this home.
    fn found(&self, id: &str) -> Found {
        found_in(self.places(), id)
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn found_in(places: Places, id: &str) -> Found {
    let mut all = naming(places, tools());
    all.remove(all.iter().position(|i| i.id == id).unwrap())
        .found
}

/// Some of the names the short list leaves out, in CPersona's order.
fn tools() -> Vec<String> {
    [
        "recall",
        "recall_with_context",
        "list_memories",
        "lock_memory",
        "unlock_memory",
        "check_health",
    ]
    .map(str::to_owned)
    .into()
}

fn named(names: &[&str]) -> Found {
    Found::Named {
        names: names.iter().map(|n| (*n).to_owned()).collect(),
    }
}

/// The tools a file that holds `text` names.
fn in_text(text: &str) -> Vec<String> {
    names_in(&[text.to_owned()], &tools())
}

#[test]
fn a_home_without_instructions_has_no_file_for_any_app() {
    let h = Home::new("empty");
    let all = naming(h.places(), tools());
    assert_eq!(
        all.iter().map(|i| i.id).collect::<Vec<_>>(),
        ["code", "codex", "agy", "grok"]
    );
    assert!(all.iter().all(|i| i.found == Found::Absent), "{all:?}");
}

#[test]
fn each_apps_file_is_found_where_its_documentation_puts_it() {
    for (id, file) in [
        ("code", ".claude/CLAUDE.md"),
        ("codex", ".codex/AGENTS.md"),
        ("codex", ".codex/AGENTS.override.md"),
        ("agy", ".gemini/GEMINI.md"),
        ("agy", ".gemini/AGENTS.md"),
        ("agy", ".gemini/config/GEMINI.md"),
        ("agy", ".gemini/config/AGENTS.md"),
        ("grok", ".grok/AGENTS.md"),
        ("grok", ".grok/Agents.md"),
        ("grok", ".grok/AGENT.md"),
        ("grok", ".grok/CLAUDE.md"),
        ("grok", ".grok/Claude.md"),
        ("grok", ".grok/CLAUDE.local.md"),
    ] {
        let h = Home::new("places");
        h.write(file, "Call `check_health` first.");
        for i in naming(h.places(), tools()) {
            let expected = if i.id == id {
                named(&["check_health"])
            } else {
                Found::Absent
            };
            assert_eq!(i.found, expected, "{file} for {}", i.id);
        }
    }
}

#[test]
fn the_answer_is_states_and_the_lists_names_and_nothing_of_the_files() {
    let h = Home::new("private");
    h.write(
        ".claude/CLAUDE.md",
        "# My rules\nNever tell anyone about Project Heron. Use check_health, recall and my_own_tool.\n",
    );
    h.write(".codex/AGENTS.md", "Call me Ishmael.");
    h.write(".gemini/GEMINI.md/a-folder", "");
    assert_eq!(
        serde_json::to_value(naming(h.places(), tools())).unwrap(),
        serde_json::json!([
            {"id": "code", "state": "named", "names": ["recall", "check_health"]},
            {"id": "codex", "state": "nothing"},
            {"id": "agy", "state": "unreadable"},
            {"id": "grok", "state": "absent"},
        ])
    );
}

#[test]
fn only_whole_names_count() {
    for other in [
        "prerecall",
        "recalls",
        "recalled",
        "total_recall",
        "recall_first",
        "recall2",
        "RECALL",
        "Recall what was said.",
        "check_healthy",
        "precheck_health",
        "check-health",
        "check health",
    ] {
        assert_eq!(in_text(other), [""; 0], "{other}");
    }
    // A longer name is not also the shorter one inside it.
    assert_eq!(in_text("recall_with_context"), ["recall_with_context"]);
    assert_eq!(in_text("unlock_memory"), ["unlock_memory"]);
    // The same line can hold both.
    assert_eq!(
        in_text("recall_with_context, not recall"),
        ["recall", "recall_with_context"]
    );
}

#[test]
fn a_name_is_found_however_an_instruction_writes_it() {
    for text in [
        "check_health",
        "`check_health`",
        "Call check_health.",
        "check_health(agent_id=\"a\")",
        "- check_health: once a week",
        "cpersona.check_health",
        "cpersona:check_health",
        "**check_health**",
        "__check_health__",
        "_check_health_",
        // Right against Japanese.
        "最初にcheck_healthを呼び出す。",
        // As an editor that escapes Markdown saves it.
        "check\\_health",
    ] {
        assert_eq!(in_text(text), ["check_health"], "{text}");
    }
    // A word that is also a tool's name counts, whatever it means there.
    assert_eq!(in_text("Please recall my preferences."), ["recall"]);
}

#[test]
fn a_name_is_found_behind_the_prefix_an_app_gives_a_servers_tools() {
    for text in [
        "mcp__cpersona__recall",
        "mcp__plugin_cpersona_cpersona__recall",
        "mcp__my-memory__recall",
        "cpersona__recall",
        "mcp_cpersona_recall",
        "mcp_my-memory_recall",
    ] {
        assert_eq!(in_text(text), ["recall"], "{text}");
    }
    // Another server's tool whose name only ends the same.
    for text in ["mcp__films__total_recall", "films_recall", "xmcp_a_recall"] {
        assert_eq!(in_text(text), [""; 0], "{text}");
    }
    assert_eq!(in_text("mcp_cpersona_unlock_memory"), ["unlock_memory"]);
}

#[test]
fn a_name_given_to_a_gateway_as_its_operation_does_not_count() {
    for text in [
        "read_ops(op=\"check_health\")",
        "read_ops(op = 'check_health', args={})",
        "{\"op\": \"check_health\"}",
        "{\\\"op\\\": \\\"check_health\\\"}",
        "op: check_health",
    ] {
        assert_eq!(in_text(text), [""; 0], "{text}");
    }
    for text in [
        "read_ops: check_health",
        "stop: check_health",
        "tool=\"check_health\"",
        "read_ops(op=\"check_health\") is check_health",
    ] {
        assert_eq!(in_text(text), ["check_health"], "{text}");
    }
}

#[test]
fn codex_loads_the_first_of_its_two_files_that_is_not_empty() {
    let h = Home::new("codex");
    h.write(".codex/AGENTS.md", "recall");
    assert_eq!(h.found("codex"), named(&["recall"]));
    let over = h.write(".codex/AGENTS.override.md", " \n");
    assert_eq!(h.found("codex"), named(&["recall"]));
    fs::write(&over, "check_health").unwrap();
    assert_eq!(h.found("codex"), named(&["check_health"]));
    fs::write(&over, "No tools here.").unwrap();
    assert_eq!(h.found("codex"), Found::Nothing);
    // What an override says that cannot be read is not known, whatever is behind it.
    fs::write(&over, [0xff, 0xfe]).unwrap();
    assert_eq!(h.found("codex"), Found::Unreadable);
}

#[test]
fn an_app_is_looked_at_in_the_folder_it_was_moved_to() {
    let h = Home::new("moved-home");
    for file in [".codex/AGENTS.md", ".claude/CLAUDE.md", ".grok/AGENTS.md"] {
        h.write(file, "recall");
    }
    for file in ["codex/AGENTS.md", "claude/CLAUDE.md", "grok/AGENTS.md"] {
        h.write(&format!("elsewhere/{file}"), "check_health");
    }
    let moved = |id: &str| Some(h.root.join("elsewhere").join(id));
    for (id, dir) in [("codex", "codex"), ("code", "claude"), ("grok", "grok")] {
        let mut places = h.places();
        match id {
            "codex" => places.codex_home = moved(dir),
            "code" => places.claude_home = moved(dir),
            _ => places.grok_home = moved(dir),
        }
        assert_eq!(found_in(places, id), named(&["check_health"]), "{id}");
    }
}

#[test]
fn an_app_that_loads_several_files_is_told_by_all_of_them() {
    let h = Home::new("several");
    h.write(".gemini/GEMINI.md", "Be brief.");
    assert_eq!(h.found("agy"), Found::Nothing);
    // One that cannot be read may name a tool, so nothing found in the rest is not enough.
    let unread = h.write(".gemini/config/AGENTS.md", [0xff]);
    assert_eq!(h.found("agy"), Found::Unreadable);
    h.write(".gemini/AGENTS.md", "check_health");
    assert_eq!(h.found("agy"), named(&["check_health"]));
    // Each name once, in the list's order.
    fs::write(unread, "check_health, recall").unwrap();
    assert_eq!(h.found("agy"), named(&["recall", "check_health"]));
}

#[test]
fn a_file_is_read_up_to_the_limit_and_not_in_part_past_it() {
    let h = Home::new("size");
    let mut body = vec![b' '; MAX_BYTES as usize - 6];
    body.extend(b"recall");
    let file = h.write(".claude/CLAUDE.md", &body);
    assert_eq!(h.found("code"), named(&["recall"]));
    body.push(b'\n');
    fs::write(file, &body).unwrap();
    assert_eq!(h.found("code"), Found::Unreadable);
}

#[test]
fn a_long_file_without_a_space_is_gone_through_in_time() {
    let h = Home::new("unbroken");
    h.write(".claude/CLAUDE.md", "xrecall-".repeat(32 * 1024));
    // Not in time would be a file that could not be read.
    assert_eq!(h.found("code"), Found::Nothing);
}

#[test]
fn a_prefix_is_read_across_the_letters_before_it() {
    // What is looked at before the name begins inside a letter of more than one byte.
    for pad in ["", ".", ".."] {
        let text = format!("{}{pad} mcp__cpersona__recall", "記憶".repeat(60));
        assert_eq!(in_text(&text), ["recall"], "{pad:?}");
    }
}

#[test]
fn what_is_not_utf_8_text_could_not_be_read() {
    let h = Home::new("encoding");
    // UTF-16, with its mark and without, and Shift JIS.
    let wide: Vec<u8> = "recall".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let marked = [&[0xff, 0xfe][..], &wide].concat();
    for body in [marked, wide, b"\x8b\x4c\x89\xafrecall".to_vec()] {
        h.write(".claude/CLAUDE.md", &body);
        assert_eq!(h.found("code"), Found::Unreadable, "{body:?}");
    }
}

#[test]
fn a_file_an_instructions_file_imports_is_not_followed() {
    let h = Home::new("imports");
    h.write(".claude/CLAUDE.md", "@more.md");
    h.write(".claude/more.md", "recall");
    assert_eq!(h.found("code"), Found::Nothing);
}

#[test]
fn a_file_that_does_not_answer_in_time_could_not_be_read_and_holds_up_no_other() {
    let (_hold, never) = mpsc::channel::<()>();
    let never = std::sync::Mutex::new(never);
    let begun = Instant::now();
    let found = each_within(Duration::from_millis(300), [true, false], move |hangs| {
        if *hangs {
            let _ = never.lock().unwrap().recv();
        }
        Found::Nothing
    });
    assert_eq!(found, [Found::Unreadable, Found::Nothing]);
    assert!(begun.elapsed() < Duration::from_secs(5));
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};

    #[test]
    fn a_file_the_user_may_not_read_could_not_be_read() {
        let h = Home::new("mode");
        let file = h.write(".claude/CLAUDE.md", "recall");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();
        // The superuser reads it all the same.
        if fs::read(&file).is_err() {
            assert_eq!(h.found("code"), Found::Unreadable);
        }
    }

    #[test]
    fn a_pipe_is_refused_without_waiting_for_a_writer() {
        let h = Home::new("pipe");
        let pipe = h.write(".claude/x", "").with_file_name("CLAUDE.md");
        let made = std::process::Command::new("mkfifo").arg(&pipe).status();
        assert!(made.unwrap().success());
        let places = h.places();
        let (tell, told) = mpsc::channel();
        thread::spawn(move || tell.send(text(&pipe, &places)));
        // Before the time all files have, which would end the wait as well.
        assert_eq!(told.recv_timeout(READ_WITHIN / 3), Ok(Err(())));
    }

    #[test]
    fn a_link_is_followed_and_one_to_nothing_is_no_file() {
        let h = Home::new("link");
        h.write("dotfiles/ai.md", "recall");
        fs::create_dir_all(h.root.join(".claude")).unwrap();
        let link = h.root.join(".claude/CLAUDE.md");
        symlink("../dotfiles/ai.md", &link).unwrap();
        assert_eq!(h.found("code"), named(&["recall"]));
        fs::remove_file(h.root.join("dotfiles/ai.md")).unwrap();
        assert_eq!(h.found("code"), Found::Absent);
    }

    #[test]
    fn a_link_into_a_folder_macos_asks_about_is_not_opened() {
        let h = Home::new("protected");
        h.write("Documents/dotfiles/ai.md", "recall");
        // The folder is a link, not the file, so the file's own path does not tell.
        symlink("Documents/dotfiles", h.root.join(".claude")).unwrap();
        symlink("ai.md", h.root.join("Documents/dotfiles/CLAUDE.md")).unwrap();
        assert_eq!(h.found("code"), Found::Unreadable);
    }
}
