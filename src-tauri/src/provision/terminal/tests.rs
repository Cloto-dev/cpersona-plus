//! The command in a terminal, under a temporary home. What a shell says of its `PATH` is
//! set by each test; [`a_real_shell`] asks real ones.

use super::*;

/// An environment, as `(name, value)`.
fn env(set: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    set.iter().map(|(k, v)| (k.into(), v.into())).collect()
}

#[test]
fn a_windows_path_gets_the_folder_at_its_end_and_loses_only_that() {
    let folder = r"C:\Users\Name\AppData\Local\app\bin";
    let set = env(&[
        ("LocalAppData", r"C:\Users\Name\AppData\Local"),
        ("EMPTY", ""),
    ]);
    let without = |path: &str| without_folder(path, Path::new(folder), &set);
    for (before, after) in [
        ("", folder.to_owned()),
        (r"%USERPROFILE%\x", format!(r"%USERPROFILE%\x;{folder}")),
        (r"C:\a;", format!(r"C:\a;{folder}")),
    ] {
        assert_eq!(with_folder(before, folder), after);
        assert_eq!(
            without(&after).as_deref(),
            Some(before.trim_end_matches(';'))
        );
        assert_eq!(without(before), None, "{before}: it is not there");
    }
    // However the entry is written, and with the rest as it was written.
    for entry in [
        r"%LOCALAPPDATA%\app\bin",
        r"c:\users\name\appdata\local\APP\bin\",
        r#""C:\Users\Name\AppData\Local\app\bin""#,
        "C:/Users/Name/AppData/Local/app/bin",
    ] {
        let path = format!(r"%USERPROFILE%\x;{entry};;C:\b\");
        assert_eq!(
            without(&path).unwrap(),
            r"%USERPROFILE%\x;;C:\b\",
            "{entry}"
        );
    }
    for other in [
        r"C:\Users\Name\AppData\Local\app",
        r"C:\Users\Name\AppData\Local\app\bin\more",
        r"%NOT_SET%\app\bin",
    ] {
        assert_eq!(without(other), None, "{other}");
    }
}

#[test]
fn a_windows_path_entry_is_read_as_windows_expands_it() {
    let set = env(&[("SystemRoot", r"C:\Windows"), ("a", "1")]);
    for (entry, read) in [
        (r"%SYSTEMROOT%\system32", r"C:\Windows\system32"),
        ("%a%%A%-%b%-%a%", "11-%b%-1"),
        ("50%", "50%"),
        (r"C:\plain", r"C:\plain"),
        ("%%", "%%"),
    ] {
        assert_eq!(expanded(entry, &set), read);
    }
}

#[cfg(unix)]
mod unix {
    use std::cell::RefCell;
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;
    use crate::provision::Output;

    /// The computer itself, but for the user's shell, which says what a test set.
    struct Shell {
        /// The folders of PATH; None for a shell that fails.
        path: RefCell<Option<Vec<PathBuf>>>,
    }

    impl System for Shell {
        fn run(
            &self,
            call: &Call,
            line: &mut dyn FnMut(&str),
            tick: &mut dyn FnMut(),
        ) -> io::Result<Output> {
            if call.program != Path::new("/some/zsh") {
                return Host.run(call, line, tick);
            }
            let path = self.path.borrow();
            let Some(path) = path.as_ref() else {
                return Ok(Output::default());
            };
            let path = std::env::join_paths(path).unwrap();
            let said = format!("welcome\ncpersona-plus-PATH={}\nbye\n", path.display());
            Ok(Output {
                success: true,
                stdout: said.into_bytes(),
                ..Default::default()
            })
        }

        fn in_use(&self, _dir: &Path) -> bool {
            panic!("not asked");
        }
    }

    /// A temporary home where CPersona is set up.
    struct Desk {
        /// Whether a folder can be written is asked of a program.
        _programs: std::sync::RwLockWriteGuard<'static, ()>,
        root: PathBuf,
        home: PathBuf,
        launcher: PathBuf,
        sys: Shell,
        set_up: bool,
    }

    fn program(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "#!/bin/sh\necho \"$0\"\n").unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    impl Desk {
        fn new(name: &str) -> Desk {
            let root =
                std::env::temp_dir().join(format!("cpp-terminal-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            let home = root.join("a home");
            let launcher = home.join("Library/Application Support/the.app/bin/cpersona");
            program(&launcher);
            for shared in ["usr", "brew"] {
                fs::create_dir_all(root.join(shared)).unwrap();
            }
            let desk = Desk {
                _programs: crate::provision::starts_programs(),
                sys: Shell {
                    path: RefCell::new(None),
                },
                set_up: true,
                root,
                home,
                launcher,
            };
            desk.on_path(&["home/.local/bin", "usr", "brew"]);
            desk
        }

        fn dir(&self, name: &str) -> PathBuf {
            match name.strip_prefix("home/") {
                Some(rest) => self.home.join(rest),
                None => self.root.join(name),
            }
        }

        /// Sets the folders of the shell's PATH.
        fn on_path(&self, dirs: &[&str]) {
            let dirs = dirs.iter().map(|d| self.dir(d)).collect();
            *self.sys.path.borrow_mut() = Some(dirs);
        }

        fn with<T>(&self, work: impl FnOnce(&Terminal) -> T) -> T {
            work(&Terminal {
                sys: &self.sys,
                home: &self.home,
                launcher: &self.launcher,
                set_up: self.set_up,
                shell: Path::new("/some/zsh"),
                env: &[],
                shared: &[self.root.join("usr"), self.root.join("brew")],
            })
        }

        fn look(&self) -> Look {
            self.with(|t| t.look())
        }

        fn add(&self) -> Result<Look, Look> {
            let shown = self.look().at;
            self.with(|t| t.add(shown.as_deref()))
        }

        fn remove(&self) -> Result<Look, Look> {
            self.with(|t| t.remove())
        }

        /// Makes a folder one that cannot be written, while the test runs.
        fn lock(&self, name: &str) {
            fs::set_permissions(self.dir(name), fs::Permissions::from_mode(0o555)).unwrap();
        }

        /// The files under the folders commands are put in, by path, and what links lead to.
        fn commands(&self) -> Vec<(PathBuf, Option<PathBuf>)> {
            let mut all = Vec::new();
            for dir in ["home/.local/bin", "home/bin", "usr", "brew", "other"] {
                for file in fs::read_dir(self.dir(dir)).into_iter().flatten().flatten() {
                    all.push((file.path(), fs::read_link(file.path()).ok()));
                }
            }
            all
        }
    }

    impl Drop for Desk {
        fn drop(&mut self) {
            for dir in ["usr", "brew", "home/.local/bin"] {
                let _ = fs::set_permissions(self.dir(dir), fs::Permissions::from_mode(0o755));
            }
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn adding_makes_one_link_a_terminal_finds_and_removing_takes_only_that() {
        let d = Desk::new("round");
        program(&d.dir("home/.local/bin/uv"));
        let before = d.commands();
        let look = d.look();
        assert_eq!(look.finds, Finds::Nothing);
        assert_eq!(look.place.as_deref(), Some("~/.local/bin"));
        assert_eq!((look.at, look.added, look.line), (None, false, None));

        let look = d.add().unwrap();
        assert_eq!(look.finds, Finds::Ours);
        assert_eq!(look.at.as_deref(), Some("~/.local/bin/cpersona"));
        assert!(look.added);
        assert_eq!(look.place, None);
        assert_eq!(look, d.look());
        let link = d.dir("home/.local/bin/cpersona");
        assert_eq!(fs::read_link(&link).unwrap(), d.launcher);
        assert_eq!(d.commands().len(), before.len() + 1);

        // Once more changes nothing.
        let made = fs::symlink_metadata(&link).unwrap().modified().unwrap();
        assert_eq!(d.add().unwrap(), look);
        assert_eq!(
            fs::symlink_metadata(&link).unwrap().modified().unwrap(),
            made
        );

        let look = d.remove().unwrap();
        assert_eq!((look.finds, look.added), (Finds::Nothing, false));
        assert_eq!(d.commands(), before);
        assert_eq!(d.remove().unwrap(), look);
        assert!(d.launcher.exists());
    }

    #[test]
    fn the_link_goes_where_the_path_leads_and_the_user_can_write() {
        for (path, locked, place) in [
            // The user's own folders first, in whatever order PATH has them.
            (
                &["brew", "usr", "home/.local/bin"][..],
                &[][..],
                Some("home/.local/bin"),
            ),
            (&["usr", "home/bin"], &[], Some("home/bin")),
            (&["brew", "usr"], &[], Some("usr")),
            (&["brew", "usr"], &["usr"], Some("brew")),
            (&["brew", "usr"], &["usr", "brew"], None),
            // A folder of another tool's is not used.
            (&["home/.cargo/bin", "other"], &[], None),
            (&[], &[], None),
        ] {
            let d = Desk::new("place");
            fs::create_dir_all(d.dir("home/.cargo/bin")).unwrap();
            d.on_path(path);
            locked.iter().for_each(|name| d.lock(name));
            let place = place.map(|p| d.dir(p));
            let shown = d.look().place;
            assert_eq!(
                shown,
                place.as_ref().map(|p| d.with(|t| t.shown(p))),
                "{path:?}"
            );
            // The user is told what to add only where the app cannot.
            assert_eq!(d.look().line.is_some(), place.is_none(), "{path:?}");
            match place {
                Some(place) => {
                    assert_eq!(d.add().unwrap().finds, Finds::Ours, "{path:?}");
                    assert_eq!(
                        d.commands(),
                        [(place.join("cpersona"), Some(d.launcher.clone()))]
                    );
                }
                None => {
                    assert_eq!(d.add().unwrap_err(), d.look(), "{path:?}");
                    assert!(d.commands().is_empty(), "{path:?}");
                }
            }
        }
    }

    #[test]
    fn another_command_is_shown_with_what_installed_it() {
        for (real, by) in [
            (
                "home/.local/share/uv/tools/cpersona/bin/cpersona",
                Some("uv"),
            ),
            (
                "home/.local/share/pipx/venvs/cpersona/bin/cpersona",
                Some("pipx"),
            ),
            ("home/venv/bin/cpersona", None),
            // Another tool of uv's.
            ("home/.local/share/uv/tools/other/bin/cpersona", None),
        ] {
            let d = Desk::new("installer");
            program(&d.dir(real));
            fs::create_dir_all(d.dir("home/.local/bin")).unwrap();
            symlink(d.dir(real), d.dir("home/.local/bin/cpersona")).unwrap();
            let look = d.look();
            assert_eq!((look.finds, look.by), (Finds::Another, by), "{real}");
            assert_eq!(look.at.as_deref(), Some("~/.local/bin/cpersona"));
            assert!(!look.added, "{real}");
        }
    }

    #[test]
    fn another_command_is_never_replaced_and_none_is_added_behind_it() {
        // It is where the link would go, and before every other folder.
        let d = Desk::new("another");
        let theirs = d.dir("home/.local/bin/cpersona");
        program(&theirs);
        let before = fs::read(&theirs).unwrap();
        let look = d.look();
        assert_eq!((look.place.clone(), look.line.clone()), (None, None));
        assert_eq!(d.add().unwrap_err(), look);
        assert_eq!(d.remove().unwrap(), look);
        assert_eq!(fs::read(&theirs).unwrap(), before);
        assert_eq!(d.commands(), [(theirs, None)]);
    }

    #[test]
    fn the_command_comes_before_another_one_only_when_the_user_was_shown_it() {
        let d = Desk::new("before");
        d.on_path(&["home/.local/bin", "other"]);
        program(&d.dir("other/cpersona"));
        let look = d.look();
        assert_eq!(look.finds, Finds::Another);
        assert_eq!(look.place.as_deref(), Some("~/.local/bin"));
        // The screen showed none, or another one, when the user pressed.
        for shown in [None, Some("~/bin/cpersona")] {
            assert_eq!(d.with(|t| t.add(shown)).unwrap_err(), look, "{shown:?}");
            assert_eq!(d.commands().len(), 1, "{shown:?}");
        }
        assert_eq!(
            d.with(|t| t.add(look.at.as_deref())).unwrap().finds,
            Finds::Ours
        );
        // The other is there still, and found again once the app's is gone.
        assert_eq!(d.remove().unwrap(), look);
    }

    #[test]
    fn an_own_link_that_another_command_comes_before_can_be_removed() {
        let d = Desk::new("behind");
        d.add().unwrap();
        d.on_path(&["other", "home/.local/bin"]);
        program(&d.dir("other/cpersona"));
        let look = d.look();
        assert_eq!((look.finds, look.added), (Finds::Another, true));
        assert_eq!(look.place, None);
        assert!(!d.remove().unwrap().added);
    }

    #[test]
    fn a_link_that_cannot_be_removed_is_told_as_still_there() {
        let d = Desk::new("stays");
        let added = d.add().unwrap();
        d.lock("home/.local/bin");
        assert_eq!(d.remove().unwrap_err(), added);
        assert_eq!(d.look(), added);
    }

    #[test]
    fn a_link_whose_launcher_is_gone_is_the_apps_still_and_works_again_after_a_setup() {
        let mut d = Desk::new("gone");
        d.add().unwrap();
        fs::remove_file(&d.launcher).unwrap();
        d.set_up = false;
        let look = d.look();
        assert_eq!((look.finds, look.added), (Finds::Nothing, true));
        // There is nothing to add before a setup, by the app or by the user.
        assert_eq!((look.place, look.line), (None, None));
        assert!(d.add().is_err());
        assert_eq!(d.commands().len(), 1);

        program(&d.launcher);
        d.set_up = true;
        assert_eq!(d.look().finds, Finds::Ours);

        fs::remove_file(&d.launcher).unwrap();
        assert!(!d.remove().unwrap().added);
        assert!(d.commands().is_empty());
    }

    #[test]
    fn a_link_left_from_before_the_home_folder_was_renamed_is_put_right() {
        let d = Desk::new("renamed");
        let link = d.dir("home/.local/bin/cpersona");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        symlink("/old home/Library/the.app/bin/cpersona", &link).unwrap();
        assert!(d.look().added);
        assert_eq!(d.add().unwrap().finds, Finds::Ours);
        assert_eq!(fs::read_link(&link).unwrap(), d.launcher);

        // One that leads anywhere else is not the app's, whether or not it leads somewhere.
        for other in ["/old home/bin/cpersona", "/x/other.app/bin/cpersona"] {
            fs::remove_file(&link).unwrap();
            symlink(other, &link).unwrap();
            let look = d.look();
            assert!(!look.added, "{other}");
            assert_ne!(look.place.as_deref(), Some("~/.local/bin"), "{other}");
            d.remove().unwrap();
            assert_eq!(fs::read_link(&link).unwrap(), Path::new(other));
        }
    }

    #[test]
    fn a_shell_that_does_not_tell_its_path_leaves_what_a_terminal_finds_unknown() {
        let d = Desk::new("silent");
        d.add().unwrap();
        *d.sys.path.borrow_mut() = None;
        let look = d.look();
        assert_eq!((look.finds, look.added), (Finds::Unknown, true));
        assert_eq!((&look.at, &look.place, &look.line), (&None, &None, &None));
        assert_eq!(d.add().unwrap_err(), look);
        assert!(!d.remove().unwrap().added);
    }

    #[test]
    fn a_file_that_cannot_run_or_a_folder_relative_to_the_terminal_is_not_found() {
        let d = Desk::new("cannot-run");
        fs::write(d.dir("usr/cpersona"), "").unwrap();
        fs::create_dir_all(d.dir("brew/cpersona")).unwrap();
        // One that can run, reached from the folder this test runs in.
        program(&d.dir("other/cpersona"));
        let up = std::env::current_dir().unwrap();
        let up: PathBuf = up.iter().skip(1).map(|_| "..").collect();
        let relative = up.join(d.dir("other").strip_prefix("/").unwrap());
        assert!(relative.join("cpersona").is_file());
        let mut dirs = vec![relative, PathBuf::from("")];
        dirs.extend(d.sys.path.borrow().clone().unwrap());
        *d.sys.path.borrow_mut() = Some(dirs);
        assert_eq!(d.look().finds, Finds::Nothing);
    }

    #[test]
    fn the_line_names_the_file_each_shell_reads() {
        let d = Desk::new("line");
        let line = |shell: &str| {
            d.with(|t| {
                let t = Terminal {
                    shell: Path::new(shell),
                    ..*t
                };
                t.line().unwrap()
            })
        };
        let bin = "$HOME/Library/Application Support/the.app/bin";
        let export = format!("export PATH=\"$PATH:{bin}\"");
        assert_eq!(line("/bin/zsh").text, export);
        assert_eq!(line("/bin/zsh").file, "~/.zshrc");
        assert_eq!(line("/usr/bin/bash").text, export);
        assert_eq!(
            line("/opt/homebrew/bin/fish").text,
            format!("fish_add_path --append \"{bin}\"")
        );
        assert_eq!(line("/bin/ksh").file, "~/.profile");
    }

    /// Real shells, with start files of their own under a temporary home: what they say of
    /// their PATH is read, and the line the screen shows does what it says.
    #[test]
    fn a_real_shell() {
        for (shell, file) in [
            ("/bin/zsh", ".zshrc"),
            (
                "/bin/bash",
                if cfg!(target_os = "macos") {
                    ".bash_profile"
                } else {
                    ".bashrc"
                },
            ),
        ] {
            if !Path::new(shell).exists() {
                println!("{shell} is not on this computer");
                continue;
            }
            let mut d = Desk::new(&format!("real-{file}"));
            // Characters a shell reads something into.
            let odd = d.home.join("a $HOME `b` \"c\"/the.app/bin/cpersona");
            fs::create_dir_all(odd.parent().unwrap()).unwrap();
            fs::rename(&d.launcher, &odd).unwrap();
            d.launcher = odd;
            if file == ".bashrc" {
                // As a Linux account's own files do.
                fs::write(d.home.join(".profile"), ". \"$HOME/.bashrc\"\n").unwrap();
            }
            let look = |d: &Desk| {
                d.with(|t| {
                    Terminal {
                        sys: &Host,
                        shell: Path::new(shell),
                        ..*t
                    }
                    .look()
                })
            };
            // No folder the app may use is on this PATH.
            let start = "echo welcome\nexport PATH=/usr/bin:/bin\n";
            fs::write(d.home.join(file), start).unwrap();
            let before = look(&d);
            assert_eq!(
                (before.finds, &before.place),
                (Finds::Nothing, &None),
                "{shell}"
            );
            let line = before.line.unwrap();
            assert_eq!(line.file, format!("~/{file}"));
            fs::write(d.home.join(file), format!("{start}{}\n", line.text)).unwrap();
            let after = look(&d);
            assert_eq!(after.finds, Finds::Ours, "{shell}: {}", line.text);
            assert_eq!(after.at, Some(d.with(|t| t.shown(&d.launcher))));
            // It is the user's line, which the app does not take away.
            assert!(!after.added, "{shell}");
        }
    }

    /// A shell's file can move an AI app's folder, which this app was not started with.
    #[test]
    fn a_real_shell_tells_where_it_has_the_ai_apps_folders() {
        for (shell, file) in [
            ("/bin/zsh", ".zshrc"),
            ("/bin/bash", ".profile"),
            ("/bin/sh", ".profile"),
        ] {
            if !Path::new(shell).exists() {
                println!("{shell} is not on this computer");
                continue;
            }
            let d = Desk::new(&format!("folders-{}", shell.replace('/', "")));
            let lines = "export CODEX_HOME=\"$HOME/a = b 日本\"\nexport GROK_HOME=\n\
                         CLAUDE_CONFIG_DIR=/not/given/to/programs\n";
            fs::write(d.home.join(file), lines).unwrap();
            // What this app has itself is not what the shell sets.
            let own = env(&[("CLAUDE_CONFIG_DIR", "/of/this/app")]);
            let shell_path = Some(Path::new(shell));
            let told = opened_now(Platform::HERE, &Host, shell_path, &d.home, &own).unwrap();
            assert!(!told.dirs.is_empty(), "{shell}");
            let moved = d.home.join("a = b 日本");
            assert_eq!(told.var("CODEX_HOME"), moved.to_str(), "{shell}");
            assert_eq!(told.var("GROK_HOME"), None, "{shell}: it is empty");
            assert_eq!(told.var("CLAUDE_CONFIG_DIR"), None, "{shell}");
        }
    }
}

/// What the user set after this app was started is in the registry alone.
#[cfg(windows)]
#[test]
fn the_registry_tells_where_a_terminal_has_the_ai_apps_folders() {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let name = format!(
        r"Software\cpersona-plus-test-folders-{}",
        std::process::id()
    );
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = user.create_subkey(&name).unwrap();
    key.set_value("CODEX_HOME", &r"%HOME_OF_TEST%\a 日本")
        .unwrap();
    key.set_value("GROK_HOME", &"").unwrap();
    let env = env(&[("HOME_OF_TEST", r"C:\u"), ("CLAUDE_CONFIG_DIR", r"C:\own")]);
    let told = kept(&name, &env);
    user.delete_subkey_all(&name).unwrap();
    let told = told.unwrap();
    assert!(!told.dirs.is_empty());
    assert_eq!(told.var("CODEX_HOME"), Some(r"C:\u\a 日本"));
    assert_eq!(told.var("GROK_HOME"), None);
    assert_eq!(told.var("CLAUDE_CONFIG_DIR"), None);
}

/// The user's `Path`, in a registry key of the test's own.
#[cfg(windows)]
#[test]
fn a_registry_path_gets_the_folder_and_loses_it_again() {
    use winreg::enums::{HKEY_CURRENT_USER, REG_EXPAND_SZ};
    use winreg::types::ToRegValue;
    use winreg::{RegKey, RegValue};

    let root = std::env::temp_dir().join(format!("cpp-terminal-{}", std::process::id()));
    let bin = root.join("app").join("bin");
    fs::create_dir_all(&bin).unwrap();
    fs::write(bin.join("cpersona.exe"), "").unwrap();
    let name = format!(r"Software\cpersona-plus-test-{}", std::process::id());
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = user.create_subkey(&name).unwrap();
    let theirs = r"%USERPROFILE%\日本語;C:\b";
    let value = RegValue {
        vtype: REG_EXPAND_SZ,
        ..theirs.to_reg_value()
    };
    key.set_raw_value("Path", &value).unwrap();
    let env: Vec<_> = std::env::vars_os().collect();
    let launcher = bin.join("cpersona.exe");
    let terminal = Terminal {
        sys: &Host,
        home: &root,
        launcher: &launcher,
        set_up: true,
        shell: Path::new(""),
        env: &env,
        shared: &[],
        environment: &name,
    };
    let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let before = terminal.look();
        assert_eq!((before.finds, before.added), (Finds::Nothing, false));
        assert_eq!(before.place.as_deref(), Some("PATH"));
        let added = terminal.add(None).unwrap();
        assert_eq!((added.finds, added.added), (Finds::Ours, true));
        let path: String = key.get_value("Path").unwrap();
        assert_eq!(path, format!("{theirs};{}", bin.display()));
        assert_eq!(key.get_raw_value("Path").unwrap().vtype, REG_EXPAND_SZ);
        assert_eq!(terminal.remove().unwrap(), before);
        assert_eq!(key.get_value::<String, _>("Path").unwrap(), theirs);
    }));
    user.delete_subkey_all(&name).unwrap();
    let _ = fs::remove_dir_all(&root);
    done.unwrap();
}
