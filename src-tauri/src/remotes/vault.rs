//! Where the sign-ins to remote servers are kept: the system's own store of secrets, which
//! is the keychain on macOS, the Credential Manager on Windows, and on Linux whatever
//! answers for the Secret Service on the session bus.
//!
//! Where that store cannot be used, as on a Linux desktop without one, a sign-in is held in
//! this process alone and is gone when the app ends. It is never written to a file instead,
//! and the screens are told ([`Kept`]), as the helper the AI apps' relays run is another
//! process and then has nothing to give.

#[cfg(target_os = "linux")]
#[path = "vault/linux.rs"]
mod system;
#[cfg(target_os = "macos")]
#[path = "vault/macos.rs"]
mod system;
#[cfg(windows)]
#[path = "vault/windows.rs"]
mod system;

#[cfg(any(windows, test))]
mod parts;

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::secret::Secret;

/// The name the app has in the system's store: that of its bundle.
const SERVICE: &str = "dev.cloto.cpersona-plus";

/// The store of secrets cannot be used now: there is none, it is locked, or the user or the
/// system refused. Says why, without the secret.
#[derive(Debug, PartialEq)]
pub struct Closed(pub String);

/// A store of secrets, each under a name.
pub trait Vault: Send + Sync {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed>;
    /// Whole or not at all: a write that fails leaves what was there.
    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed>;
    /// Also where there is none.
    fn delete(&self, name: &str) -> Result<(), Closed>;
}

/// Where a sign-in is kept.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kept {
    /// In the system's store.
    Keychain,
    /// In this process, until the app ends.
    Session,
}

/// How long the system's store is left alone after it did not take a secret, as it can ask
/// the user each time.
const AGAIN: Duration = Duration::from_secs(60);

/// A secret the system's store did not take.
struct Held {
    secret: Secret,
    tried: Instant,
}

/// The system's store, and what is held in this process where that cannot be used.
pub struct Keeper {
    system: Box<dyn Vault>,
    /// None in the helper, which has nobody to hold anything for.
    held: Option<Mutex<HashMap<String, Held>>>,
    /// [`AGAIN`], but in tests.
    pub(super) again: Duration,
}

impl Keeper {
    /// The app's own.
    pub fn of_the_app() -> Keeper {
        Keeper::over(Box::new(system::System::new()), true)
    }

    /// The helper's: what the system's store does not take is not kept.
    pub fn of_the_helper() -> Keeper {
        Keeper::over(Box::new(system::System::new()), false)
    }

    pub(super) fn over(system: Box<dyn Vault>, holds: bool) -> Keeper {
        Keeper {
            system,
            held: holds.then(Mutex::default),
            again: AGAIN,
        }
    }

    /// Whether what the system's store does not take is held in this process.
    pub fn holds(&self) -> bool {
        self.held.is_some()
    }

    /// Whether `name` is held here and it is time to give it to the system's store again. It
    /// is not for a while after this said so.
    pub fn tries_again(&self, name: &str) -> bool {
        let Some(held) = &self.held else {
            return false;
        };
        match held.lock().unwrap().get_mut(name) {
            Some(held) if held.tried.elapsed() >= self.again => {
                held.tried = Instant::now();
                true
            }
            _ => false,
        }
    }

    /// What is held here comes first: it is there only since the system's store failed, and
    /// what that still has is older.
    pub fn read(&self, name: &str) -> Result<Option<(Secret, Kept)>, Closed> {
        if let Some(held) = &self.held
            && let Some(held) = held.lock().unwrap().get(name)
        {
            return Ok(Some((held.secret.clone(), Kept::Session)));
        }
        let secret = self.system.read(name)?;
        Ok(secret.map(|secret| (secret, Kept::Keychain)))
    }

    pub fn write(&self, name: &str, secret: &Secret) -> Result<Kept, Closed> {
        let mut wrote = self.system.write(name, secret);
        if wrote.is_err() && !self.holds() {
            // Once more: it may be the only refresh token that still works, and would be gone.
            wrote = self.system.write(name, secret);
        }
        match (wrote, &self.held) {
            (Ok(()), _) => {
                self.let_go(name);
                Ok(Kept::Keychain)
            }
            (Err(_), Some(held)) => {
                let one = Held {
                    secret: secret.clone(),
                    tried: Instant::now(),
                };
                held.lock().unwrap().insert(name.to_owned(), one);
                Ok(Kept::Session)
            }
            (Err(closed), None) => Err(closed),
        }
    }

    /// The names of all that is held here.
    pub fn held(&self) -> Vec<String> {
        let held = self.held.iter();
        held.flat_map(|held| held.lock().unwrap().keys().cloned().collect::<Vec<_>>())
            .collect()
    }

    /// Holds nothing under `name` here any more; what the system's store has stays.
    pub fn let_go(&self, name: &str) {
        if let Some(held) = &self.held {
            held.lock().unwrap().remove(name);
        }
    }

    /// What the system's store has under `name`, whatever is held here.
    pub fn stored(&self, name: &str) -> Result<Option<Secret>, Closed> {
        self.system.read(name)
    }

    /// Takes what the system's store has under `name` out of it; what is held here stays.
    pub fn clear(&self, name: &str) -> Result<(), Closed> {
        self.system.delete(name)
    }

    /// `only_here` says that the system's store never had it, so that a store that cannot be
    /// used is no reason to keep it.
    pub fn delete(&self, name: &str, only_here: bool) -> Result<(), Closed> {
        let done = self.system.delete(name);
        if done.is_ok() || only_here {
            self.let_go(name);
            return Ok(());
        }
        done
    }
}

/// A store in memory, which can be told to fail, for the tests of what uses one.
#[cfg(test)]
pub mod fake {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use super::*;

    #[derive(Clone, Default)]
    pub struct Fake(Arc<State>);

    #[derive(Default)]
    struct State {
        kept: Mutex<HashMap<String, Secret>>,
        closed: AtomicBool,
        /// How many of the next writes fail, and how many of the next deletions.
        refuses: AtomicUsize,
        stays: AtomicUsize,
        /// Called before each write and each deletion.
        watches: Mutex<Option<Box<dyn Fn() + Send>>>,
    }

    /// Whether this one is to fail, which is one less then.
    fn is_one_of(left: &AtomicUsize) -> bool {
        let one = |left: usize| left.checked_sub(1);
        let update = left.fetch_update(Ordering::SeqCst, Ordering::SeqCst, one);
        update.is_ok()
    }

    impl Fake {
        /// Has it fail, or work again.
        pub fn close(&self, closed: bool) {
            self.0.closed.store(closed, Ordering::SeqCst);
        }

        pub fn refuse_writes(&self, next: usize) {
            self.0.refuses.store(next, Ordering::SeqCst);
        }

        pub fn refuse_deletes(&self, next: usize) {
            self.0.stays.store(next, Ordering::SeqCst);
        }

        /// Has it call `sees` before each write and each deletion.
        pub fn watch(&self, sees: impl Fn() + Send + 'static) {
            *self.0.watches.lock().unwrap() = Some(Box::new(sees));
        }

        fn is_changed(&self) {
            if let Some(sees) = &*self.0.watches.lock().unwrap() {
                sees();
            }
        }

        /// Has it hold `text`, as if it had been kept before.
        pub fn put(&self, name: &str, text: &str) {
            let mut kept = self.0.kept.lock().unwrap();
            kept.insert(name.to_owned(), Secret::new(text));
        }

        /// What it holds under each name, in their order.
        pub fn all(&self) -> Vec<(String, String)> {
            let kept = self.0.kept.lock().unwrap();
            let mut all: Vec<_> = kept
                .iter()
                .map(|(name, secret)| (name.clone(), secret.expose().to_owned()))
                .collect();
            all.sort();
            all
        }

        fn open(&self) -> Result<(), Closed> {
            match self.0.closed.load(Ordering::SeqCst) {
                true => Err(Closed("it is locked".into())),
                false => Ok(()),
            }
        }
    }

    impl Vault for Fake {
        fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
            self.open()?;
            Ok(self.0.kept.lock().unwrap().get(name).cloned())
        }

        fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
            self.is_changed();
            self.open()?;
            if is_one_of(&self.0.refuses) {
                return Err(Closed("it refused".into()));
            }
            let mut kept = self.0.kept.lock().unwrap();
            kept.insert(name.to_owned(), secret.clone());
            Ok(())
        }

        fn delete(&self, name: &str) -> Result<(), Closed> {
            self.is_changed();
            self.open()?;
            if is_one_of(&self.0.stays) {
                return Err(Closed("it refused".into()));
            }
            self.0.kept.lock().unwrap().remove(name);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::Fake;
    use super::*;

    /// The system's own store, by a name no sign-in has. It is the one of whoever runs the
    /// tests, so this runs only where it is asked for by name.
    #[test]
    #[ignore = "it writes to the user's own store of secrets"]
    fn live() {
        // Taken away also when a check fails.
        struct Gone<'a>(&'a system::System, String);
        impl Drop for Gone<'_> {
            fn drop(&mut self) {
                let _ = self.0.delete(&self.1);
            }
        }
        let vault = system::System::new();
        let gone = Gone(&vault, format!("test:{}", std::process::id()));
        let name = &*gone.1;
        let read = || {
            let read = vault.read(name).unwrap();
            read.map(|secret| secret.expose().to_owned())
        };
        assert_eq!(read(), None);
        // Longer than Windows takes at once, and shorter again.
        let long = "秘密 and more ".repeat(500);
        for text in ["one", &long, &long[..6000], "two"] {
            vault.write(name, &Secret::new(text)).unwrap();
            assert_eq!(read().as_deref(), Some(text));
        }
        vault.delete(name).unwrap();
        assert_eq!(read(), None);
        assert_eq!(vault.delete(name), Ok(()), "there is none");
    }

    fn text(read: Result<Option<(Secret, Kept)>, Closed>) -> Option<(String, Kept)> {
        let read = read.ok().flatten();
        read.map(|(secret, kept)| (secret.expose().to_owned(), kept))
    }

    #[test]
    fn a_secret_is_held_in_the_app_alone_only_while_the_systems_store_fails() {
        let system = Fake::default();
        let keeper = Keeper::over(Box::new(system.clone()), true);
        let one = Secret::new("one");
        assert_eq!(keeper.write("a", &one), Ok(Kept::Keychain));
        assert_eq!(text(keeper.read("a")), Some(("one".into(), Kept::Keychain)));
        system.close(true);
        assert!(keeper.read("a").is_err(), "it is not said to be none");
        let two = Secret::new("two");
        assert_eq!(keeper.write("a", &two), Ok(Kept::Session));
        assert_eq!(text(keeper.read("a")), Some(("two".into(), Kept::Session)));
        // The older one the system's store still has does not come back.
        system.close(false);
        assert_eq!(text(keeper.read("a")), Some(("two".into(), Kept::Session)));
        let three = Secret::new("three");
        assert_eq!(keeper.write("a", &three), Ok(Kept::Keychain));
        assert_eq!(
            text(keeper.read("a")),
            Some(("three".into(), Kept::Keychain))
        );
    }

    #[test]
    fn the_helper_holds_nothing_for_itself() {
        let system = Fake::default();
        let keeper = Keeper::over(Box::new(system.clone()), false);
        system.close(true);
        assert!(keeper.write("a", &Secret::new("one")).is_err());
        system.close(false);
        assert_eq!(text(keeper.read("a")), None);
    }

    #[test]
    fn what_could_not_be_deleted_is_not_said_to_be_gone() {
        let system = Fake::default();
        let keeper = Keeper::over(Box::new(system.clone()), true);
        keeper.write("a", &Secret::new("one")).unwrap();
        system.close(true);
        assert!(keeper.delete("a", false).is_err());
        keeper.write("b", &Secret::new("two")).unwrap();
        assert!(keeper.delete("b", false).is_err());
        assert!(text(keeper.read("b")).is_some());
        assert_eq!(keeper.delete("b", true), Ok(()));
        system.close(false);
        assert_eq!(text(keeper.read("b")), None);
        assert_eq!(keeper.delete("a", false), Ok(()));
        assert_eq!(system.all(), []);
    }
}
