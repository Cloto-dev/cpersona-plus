//! The renewal of one sign-in by programs that run at the same time. The test starts itself
//! again, once for each, and they share a store of secrets in a file.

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

/// One of the processes; nothing when the tests are run.
#[test]
fn one_of_the_processes() {
    let (Some(home), Ok(id)) = (std::env::var_os(HOME), std::env::var(ID)) else {
        return;
    };
    let home = PathBuf::from(home);
    let net = Net::for_tests(Some(&fs::read(authority_file(&home)).unwrap()));
    let keeper = Keeper::over(Box::new(Folder(home.clone())), false);
    let places = Home(home.clone());
    let remotes = Remotes::with(places.places(), PathBuf::new(), keeper, net);
    // Its folder is the other process's to take away.
    std::mem::forget(places);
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
    let test = concat!(module_path!(), "::one_of_the_processes");
    let test = test.split_once("::").unwrap().1;
    let started: Vec<_> = (0..4)
        .map(|_| {
            Command::new(&this)
                .args(["--exact", test])
                .env(HOME, home)
                .env(ID, &row.id)
                .stdout(Stdio::null())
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
