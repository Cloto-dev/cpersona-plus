//! The renewal of one sign-in by programs that run at the same time, and one that cannot write.
//! The tests start themselves again, once for each, and share a store of secrets in a file.

use std::path::Path;
use std::process::{Command, Stdio};

use super::*;
use crate::remotes::vault::Vault;

/// Tells a process that it is one of them: the home folder, and the server's id.
const HOME: &str = "CPP_TEST_REMOTES_HOME";
const ID: &str = "CPP_TEST_REMOTES_ID";

/// A store of secrets in a folder, for the tests alone.
struct Folder(PathBuf);

impl Folder {
    fn file(&self, name: &str) -> PathBuf {
        self.0.join(name.replace(':', "-"))
    }
}

impl Vault for Folder {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        Ok(fs::read_to_string(self.file(name)).ok().map(Secret::new))
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        let file = self.file(name);
        let new = file.with_extension(std::process::id().to_string());
        fs::write(&new, secret.expose()).unwrap();
        fs::rename(&new, &file).unwrap();
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        let _ = fs::remove_file(self.file(name));
        Ok(())
    }
}

fn authority_file(home: &Path) -> PathBuf {
    home.join("authority.der")
}

/// What one of the processes was told, and what it uses; None when the tests are run.
fn told() -> Option<(PathBuf, String, Remotes)> {
    let (home, id) = (std::env::var_os(HOME)?, std::env::var(ID).ok()?);
    let home = PathBuf::from(home);
    let net = Net::for_tests(Some(&fs::read(authority_file(&home)).unwrap()));
    let keeper = Keeper::over(Box::new(Folder(home.clone())), false);
    let places = Home(home.clone());
    let remotes = Remotes::with(places.places(), PathBuf::new(), keeper, net);
    // Its folder is the other process's to take away.
    std::mem::forget(places);
    Some((home, id, remotes))
}

/// Has `command`, which runs this program, be the process that the test `name` here is.
fn is_process<'a>(command: &'a mut Command, name: &str, w: &World, row: &Row) -> &'a mut Command {
    let test = format!("{}::{name}", module_path!());
    command
        .args(["--exact", test.split_once("::").unwrap().1])
        .env(HOME, &w.home.0)
        .env(ID, &row.id)
        .stdout(Stdio::null())
}

/// One of the processes; nothing when the tests are run.
#[test]
fn one_of_the_processes() {
    let Some((home, id, remotes)) = told() else {
        return;
    };
    let done = match get(&remotes, &id) {
        Ok(_) => "it worked".to_owned(),
        Err(error) => format!("{error:?}"),
    };
    fs::write(home.join(format!("{}.done", std::process::id())), done).unwrap();
}

#[test]
fn processes_at_one_time_renew_a_sign_in_once() {
    let w = World::new("processes");
    let row = w.signed_in();
    w.end_the_token();
    let home = &w.home.0;
    let [(name, text)] = &w.vault.all()[..] else {
        panic!("there is one sign-in");
    };
    let folder = Folder(home.clone());
    folder.write(name, &Secret::new(text.clone())).unwrap();
    fs::write(authority_file(home), w.by.der()).unwrap();
    // Long enough for all of them to have begun before the first is done.
    w.idp.state.lock().unwrap().takes = Duration::from_millis(700);

    let this = std::env::current_exe().unwrap();
    let started: Vec<_> = (0..4)
        .map(|_| {
            is_process(&mut Command::new(&this), "one_of_the_processes", &w, &row)
                .spawn()
                .unwrap()
        })
        .collect();
    let ids: Vec<u32> = started.iter().map(|child| child.id()).collect();
    for mut child in started {
        assert!(child.wait().unwrap().success());
    }
    for id in ids {
        let done = fs::read_to_string(home.join(format!("{id}.done"))).unwrap();
        assert_eq!(done, "it worked");
    }
    assert_eq!(w.idp.renewals(), 1);
    assert_eq!(w.idp.state.lock().unwrap().reused, 0);
    let kept = folder.read(name).unwrap().unwrap();
    assert!(kept.expose().contains("refresh-secret-2"));
}

/// The process that cannot write; nothing when the tests are run.
#[cfg(unix)]
#[test]
fn one_that_cannot_write() {
    let Some((home, id, remotes)) = told() else {
        return;
    };
    assert!(fs::write(home.join("any"), "x").is_err(), "it can write");
    let turn = remotes.credentials.turn(&id, soon()).unwrap();
    let mut note = turn.note();
    note.number += 1;
    turn.leave(&note);
}

/// By the one of before a refresh token that is used up could be taken for the newest. A limit
/// on how long a file may get stands in for a full disk. It holds for a whole process, so for
/// one of its own. (None is known for Windows, nor another way there to refuse a write
/// alone to who has the file open.)
#[cfg(unix)]
#[test]
fn a_note_that_cannot_be_written_leaves_none() {
    let w = World::new("unwritable");
    let row = w.signed_in();
    fs::write(authority_file(&w.home.0), w.by.der()).unwrap();
    let folder = &w.app.credentials.folder;
    let lock = folder.join(format!("remote-{}.lock", row.id));
    assert_ne!(fs::read_to_string(&lock).unwrap(), "");
    let mut sh = Command::new("/bin/sh");
    // Without the signal, which would end it, the write fails.
    sh.args(["-c", "trap '' XFSZ; ulimit -f 0; exec \"$0\" \"$@\""]);
    sh.arg(std::env::current_exe().unwrap());
    let process = is_process(&mut sh, "one_that_cannot_write", &w, &row);
    let ended = process.stdout(Stdio::piped()).output().unwrap();
    let said = String::from_utf8_lossy(&ended.stdout);
    assert!(said.contains(" 1 passed"), "{said}");
    assert_eq!(fs::read_to_string(&lock).unwrap(), "");
}
