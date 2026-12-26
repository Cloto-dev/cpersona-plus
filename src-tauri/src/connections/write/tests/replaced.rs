//! The entry that one for a server took the place of: it comes back with the app, and is not
//! lost where the new one could not be added.

use super::remote::{HOME, WORK, to, uses};
use super::*;

/// An entry of ours for the store at `store`, with a setting and a member of its own: one that
/// was switched from another install is so.
fn own(d: &Desk, id: &str, store: &str) -> Json {
    let mut entry = d.without_arguments();
    if id == "cursor" {
        entry["args"] = serde_json::json!(["stdio"]);
    }
    entry["env"] = serde_json::json!({DB_PATH: store, "EMBEDDING_MODE": "http"});
    entry["timeout"] = 30.into();
    entry
}

/// A desk where the app `id` has such an entry, under the name `memory`, and the store is
/// there and known; and that entry.
fn with_own(on: Platform, id: &str, name: &str) -> (Desk, Json) {
    let mut d = Desk::with_remotes(on, &format!("{name}-{on:?}-{id}"));
    let store = d.write("used.db", "").to_str().unwrap().to_owned();
    let entry = own(&d, id, &store);
    d.settings(id, serde_json::json!({"memory": entry}));
    d.noted = vec![note(&store, Some(true))];
    d.store = d.store_to_name();
    assert_eq!(d.store, store);
    (d, entry)
}

impl Desk {
    /// As the app does before each change: which store a new entry names is worked out anew.
    fn go(&mut self, id: &str, place: &Target) -> Result<Row, Reason> {
        self.store = self.store_to_name();
        self.connect_to(id, place)
    }

    fn row_now(&mut self, id: &str) -> Row {
        self.store = self.store_to_name();
        self.row(id)
    }
}

#[test]
fn coming_back_to_this_computer_puts_the_entry_of_before_back() {
    let each = |on| ALL.map(|id| (on, id));
    for (on, id) in SYSTEMS.into_iter().flat_map(each) {
        let (mut d, entry) = with_own(on, id, "back");
        // Over another server, and with a change of the user's beside it.
        for server in [HOME, WORK] {
            assert_eq!(d.go(id, &to(server)).unwrap().uses, uses(server));
        }
        assert!(!d.now(id).contains("EMBEDDING_MODE"), "{on:?} {id}");
        d.settings(
            id,
            serde_json::json!({"later": {"command": "y", "args": ["1"]}}),
        );
        let row = d.row_now(id);
        assert_eq!((row.new_store, row.local_blocked), (false, None), "{id}");
        let row = d.go(id, &Target::Local).unwrap();
        assert_eq!((row.uses, row.new_store), (Some(Uses::Local), false));
        let servers = d.servers(id);
        assert_eq!(servers["memory"], entry, "{on:?} {id}");
        assert_eq!(servers["later"]["args"], serde_json::json!(["1"]));
        let names: Vec<_> = servers.keys().map(String::as_str).collect();
        assert_eq!(names, ["files", "later", "memory"], "{on:?} {id}");
    }
}

#[test]
fn where_the_entry_of_before_does_not_come_back_the_row_says_that_a_new_store_does() {
    for id in ALL {
        // There is no copy any more.
        let (mut d, _) = with_own(Platform::HERE, id, "no-copy");
        assert!(!d.row_now(id).new_store, "{id}: the store is its own");
        d.go(id, &to(HOME)).unwrap();
        fs::remove_dir_all(d.copies()).unwrap();
        let row = d.row_now(id);
        assert_eq!((row.new_store, row.local_blocked), (true, None), "{id}");
        let row = d.go(id, &Target::Local).unwrap();
        assert!(!row.new_store, "{id}: it is there now");
        assert_eq!(d.servers(id)["memory"]["env"][DB_PATH], d.store, "{id}");
        assert!(d.store.ends_with("memory.db"), "{id}");
    }
}

#[test]
fn what_an_entry_holds_besides_its_settings_is_told_before_it_goes() {
    let d = Desk::with_remotes(Platform::HERE, "more");
    d.settings("cursor", serde_json::json!({"cpersona": d.ours()}));
    assert!(!d.row("cursor").drops_settings);
    for (name, value, told) in [
        ("envFile", serde_json::json!("/x/.env"), true),
        ("disabled", true.into(), true),
        ("enabled", false.into(), true),
        ("autoApprove", serde_json::json!(["store"]), true),
        ("disabled", false.into(), false),
        ("enabled", true.into(), false),
        ("type", "stdio".into(), false),
    ] {
        let mut entry = d.ours();
        entry[name] = value;
        d.settings("cursor", serde_json::json!({"cpersona": entry}));
        assert_eq!(d.row("cursor").drops_settings, told, "{entry}");
    }
}

/// By the rules a switch goes by: the entry of before is not put back to a store that is gone,
/// nor to one that another program opens with other settings now.
#[test]
fn an_entry_does_not_come_back_to_a_store_it_does_not_fit() {
    for id in ALL {
        for case in ["it fits", "gone", "differs", "newer"] {
            let (mut d, entry) = with_own(Platform::HERE, id, "unfit");
            let path = d.store.clone();
            // Not one that connecting passes over for its settings.
            d.noted = vec![];
            d.go(id, &to(HOME)).unwrap();
            let other = if id == "cursor" { "codex" } else { "cursor" };
            match case {
                "gone" => fs::remove_file(&path).unwrap(),
                "differs" => {
                    let mut other_entry = entry.clone();
                    other_entry["env"]["EMBEDDING_MODE"] = "none".into();
                    d.settings(other, serde_json::json!({"m": other_entry}));
                }
                "newer" => {
                    d.store = path.clone();
                    d.running = vec![switch::serving(&d, "99.0.0", &[])];
                }
                _ => {}
            }
            let row = d.row_now(id);
            let told = (row.new_store, row.local_blocked);
            let back = d.go(id, &Target::Local);
            let now = &d.servers(id)["memory"];
            // Another program names the store: a new entry would open that one too.
            let blocked = match case {
                "differs" => Some(Reason::StoreSettings),
                "newer" => Some(Reason::Newer),
                _ => None,
            };
            if let Some(reason) = blocked {
                assert_eq!(told, (false, Some(reason)), "{id}");
                assert_eq!(back, Err(reason), "{id}");
                assert_eq!(now["args"][0], "proxy", "{id}");
                continue;
            }
            let fits = case == "it fits";
            assert_eq!(told, (!fits, None), "{id}: {case}");
            assert_eq!(back.unwrap().uses, Some(Uses::Local), "{id}: {case}");
            assert_eq!(*now == entry, fits, "{id}: {case}: {now}");
        }
    }
}

/// The same where the user has chosen another store since, which nothing is in the way of.
#[test]
fn an_entry_does_not_come_back_to_a_store_that_a_newer_cpersona_opens() {
    for newer in [false, true] {
        let (mut d, mut entry) = with_own(Platform::HERE, "cursor", "newer-there");
        // With what the service that runs has too.
        entry["env"] = serde_json::json!({DB_PATH: d.store});
        d.settings("cursor", serde_json::json!({"memory": entry}));
        d.running = vec![switch::serving(
            &d,
            if newer { "99.0.0" } else { OURS },
            &[],
        )];
        d.go("cursor", &to(HOME)).unwrap();
        d.store = whole("/chosen.db");
        assert_eq!(d.row("cursor").local_blocked, None);
        d.connect_to("cursor", &Target::Local).unwrap();
        assert_eq!(d.servers("cursor")["memory"] == entry, !newer);
    }
}

/// The text the entry was worked into is not written over another.
#[test]
fn an_entry_is_not_put_back_into_settings_that_changed_meanwhile() {
    let (mut d, _) = with_own(Platform::HERE, "cursor", "changed");
    d.go("cursor", &to(HOME)).unwrap();
    let theirs = d.with(|c| {
        let all = apps(c.places);
        let app = named(&all, "cursor").unwrap();
        let back = c.comes_back(app, &all).unwrap();
        let theirs = d.now("cursor") + "\n";
        fs::write(d.file("cursor"), &theirs).unwrap();
        assert_eq!(c.put_back(app, back), Err(Reason::Changed));
        theirs
    });
    assert_eq!(d.now("cursor"), theirs);
}

#[test]
fn an_entry_that_could_not_be_replaced_is_still_there() {
    for id in WITH_COMMAND {
        for back in [false, true] {
            let (mut d, entry) = with_own(Platform::HERE, id, "refused");
            d.settings(id, serde_json::json!({"other": d.ours()}));
            // With two there the app has one for a server, and none comes back.
            if back {
                d.go(id, &to(HOME)).unwrap();
                fs::remove_dir_all(d.copies()).unwrap();
            }
            let to = if back { Target::Local } else { to(HOME) };
            let before = d.servers(id);
            d.fake.behaves.set(Behaves::AddsNothing);
            assert_eq!(d.go(id, &to), Err(Reason::Failed), "{id}");
            assert_eq!(d.servers(id), before, "{id}");
            assert!(back || before["memory"] == entry, "{id}");
        }
        // One copy is all a change needs, and it is of before the change.
        let (mut d, _) = with_own(Platform::HERE, id, "one-copy");
        let before = d.now(id);
        d.go(id, &to(HOME)).unwrap();
        let kept: Vec<_> = d.kept().into_iter().map(|(_, copy)| copy).collect();
        assert_eq!(kept, [before.into_bytes()], "{id}");
        let (mut d, _) = with_own(Platform::HERE, id, "no-room");
        d.fake.behaves.set(Behaves::LeavesNoRoom);
        assert_eq!(d.go(id, &to(HOME)).unwrap().uses, uses(HOME), "{id}");
    }
}

/// The user is told that it is gone, as the row shows an app that was never connected.
#[cfg(unix)]
#[test]
fn an_entry_that_is_lost_is_said_to_be() {
    use std::os::unix::fs::PermissionsExt;
    for id in WITH_COMMAND {
        let (mut d, entry) = with_own(Platform::HERE, id, "lost");
        let before = d.now(id);
        d.fake.behaves.set(Behaves::AddsNothingAndLocks);
        let lost = d.go(id, &to(HOME));
        let folder = d.file(id).parent().unwrap().to_owned();
        fs::set_permissions(folder, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(lost, Err(Reason::EntryLost), "{id}");
        assert!(d.servers(id).get("memory").is_none(), "{id}: {entry}");
        assert_eq!(d.kept().pop().unwrap().1, before.as_bytes(), "{id}");
    }
}

/// Its command would change another file than the one that was read.
#[test]
fn an_entry_is_not_replaced_where_a_terminal_has_the_app_read_elsewhere() {
    for (id, name) in WITH_COMMAND
        .into_iter()
        .zip(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME"])
    {
        for back in [false, true] {
            let (mut d, _) = with_own(Platform::HERE, id, "elsewhere");
            if back {
                d.go(id, &to(HOME)).unwrap();
            }
            let to = if back { Target::Local } else { to(HOME) };
            let moved = d.root.join("moved").to_str().unwrap().to_owned();
            *d.fake.folders.borrow_mut() = vec![(name, moved)];
            let (before, commands) = (d.now(id), d.commands().len());
            assert_eq!(d.go(id, &to), Err(Reason::Unsupported), "{id} {back}");
            assert_eq!((d.now(id), d.commands().len()), (before, commands), "{id}");
        }
    }
}

/// The copy that has it is not one of the many that go, for as long as it can come back.
#[test]
fn the_entry_comes_back_however_often_the_app_went_to_another_server() {
    for id in ALL {
        let (mut d, entry) = with_own(Platform::HERE, id, "many");
        let first = d.now(id).into_bytes();
        for n in 0..COPIES + 3 {
            d.go(id, &to(if n % 2 == 0 { HOME } else { WORK })).unwrap();
        }
        let kept = d.kept();
        assert_eq!(kept.len(), COPIES + 1, "{id}");
        assert_eq!(kept[0].1, first, "{id}");
        assert!(!d.row_now(id).new_store, "{id}");
        d.go(id, &Target::Local).unwrap();
        assert_eq!(d.servers(id)["memory"], entry, "{id}");
        assert_eq!(d.kept()[0].1, first, "{id}");
        d.go(id, &to(HOME)).unwrap();
        assert_eq!(d.kept().len(), COPIES, "{id}: it is one of them again");
    }
}

/// The user removed that one before.
#[test]
fn no_copy_is_kept_beside_the_newest_for_an_entry_that_does_not_come_back() {
    let mut d = Desk::with_remotes(Platform::HERE, "none-back");
    d.settings("cursor", serde_json::json!({NAME: d.ours()}));
    let first = d.now("cursor").into_bytes();
    d.disconnect("cursor").unwrap();
    for n in 0..COPIES + 3 {
        let to = to(if n % 2 == 0 { HOME } else { WORK });
        d.go("cursor", &to).unwrap();
        let is_there = d.kept().iter().any(|(_, copy)| *copy == first);
        assert_eq!(is_there, n + 2 <= COPIES, "{n}");
    }
    assert_eq!(d.kept().len(), COPIES);
}

/// A server that is turned off by a comment, for one.
#[test]
fn what_the_user_wrote_after_the_entry_stays_when_that_comes_back() {
    for id in ["codex", "grok"] {
        let (mut d, entry) = with_own(Platform::HERE, id, "comments");
        d.go(id, &to(HOME)).unwrap();
        let now = d.now(id);
        let at = now.find("[mcp_servers.memory]").unwrap() + 1;
        let end = now[at..].find("\n[").map_or(now.len(), |n| at + n + 1);
        let theirs = "# for later\n# [mcp_servers.db]\n\n# command = \"db\"\n";
        let with = format!("{}{theirs}{}", &now[..end], &now[end..]);
        fs::write(d.file(id), with).unwrap();
        d.go(id, &Target::Local).unwrap();
        assert!(d.now(id).contains(theirs), "{id}: {}", d.now(id));
        assert_eq!(d.servers(id)["memory"], entry, "{id}");
    }
}

/// Which the app would start nothing by: a new one says what CPersona does.
#[test]
fn an_entry_that_the_app_cuts_does_not_come_back() {
    let (mut d, entry) = with_own(Platform::HERE, "cursor", "cut");
    // It would come back but for that.
    let mut cut = entry;
    cut.as_object_mut().unwrap().remove("args");
    d.settings("cursor", serde_json::json!({"memory": cut}));
    d.go("cursor", &to(HOME)).unwrap();
    let row = d.row_now("cursor");
    assert_eq!((row.new_store, row.local_blocked), (true, None));
    assert_eq!(
        d.go("cursor", &Target::Local).unwrap().uses,
        Some(Uses::Local)
    );
    let args = &d.servers("cursor")["memory"]["args"];
    assert_eq!(args, &serde_json::json!(["stdio"]));
}

/// The settings then hold two of ours, of which one is what the app's command wrote.
#[test]
fn only_an_entry_that_is_gone_is_put_back() {
    for id in WITH_COMMAND {
        let (mut d, entry) = with_own(Platform::HERE, id, "one-of-two");
        d.settings(id, serde_json::json!({"other": entry}));
        d.fake.behaves.set(Behaves::KeepsOther);
        assert_eq!(d.go(id, &to(HOME)), Err(Reason::Failed), "{id}");
        let servers = d.servers(id);
        assert_eq!(servers["memory"]["args"][0], "proxy", "{id}");
        assert_eq!(servers["other"], entry, "{id}");
    }
}
