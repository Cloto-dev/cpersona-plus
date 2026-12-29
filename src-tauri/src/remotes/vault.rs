//! Where the sign-ins to remote servers are kept: the system's own store of secrets, which
//! is the keychain on macOS, the Credential Manager on Windows, and on Linux whatever
//! answers for the Secret Service on the session bus.
//!
//! Where that store cannot be used, as on a Linux desktop without one, a sign-in is held in
//! this process alone until the store takes it ([`Keeper::due`]), and is gone when the app
//! ends before that. It is never written to a file instead, and the screens are told
//! ([`Kept`]), as the helper the AI apps' relays run is another process and then has nothing
//! to give.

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
use std::sync::{Condvar, Mutex};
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
/// the user each time. It is twice as long with each time it does not, up to the second.
const AGAIN: Duration = Duration::from_secs(60);
const AGAIN_AT_MOST: Duration = Duration::from_secs(60 * 60);

/// A secret the system's store did not take.
struct Held {
    secret: Secret,
    wait: Duration,
    next: Instant,
    /// [`Keeper::end`] has named it.
    is_last: bool,
}

impl Held {
    /// Has it be tried again after twice the time.
    fn waits_longer(&mut self) {
        self.wait = (self.wait * 2).min(AGAIN_AT_MOST);
        self.next = Instant::now() + self.wait;
    }
}

/// All that is held, by its name.
#[derive(Default)]
struct Holding {
    all: HashMap<String, Held>,
    /// The process ends, and nothing is tried again but by [`Keeper::end`]'s caller.
    over: bool,
}

/// The system's store, and what is held in this process where that cannot be used.
pub struct Keeper {
    system: Box<dyn Vault>,
    /// None in the helper, which has nobody to hold anything for.
    held: Option<Mutex<Holding>>,
    /// Told of each name that something is held under from then on, and of the end.
    changed: Condvar,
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
            changed: Condvar::new(),
            again: AGAIN,
        }
    }

    /// Whether what the system's store does not take is held in this process.
    pub fn holds(&self) -> bool {
        self.held.is_some()
    }

    /// Waits until it is time to give the system's store something again that is held here, and
    /// names that. It is not named again for a while then. None once the process ends.
    pub fn due(&self) -> Option<Vec<String>> {
        let mut held = self.held.as_ref()?.lock().unwrap();
        while !held.over {
            let now = Instant::now();
            let mut due = Vec::new();
            for (name, one) in &mut held.all {
                if one.next <= now {
                    one.next = now + one.wait;
                    due.push(name.clone());
                }
            }
            if !due.is_empty() {
                return Some(due);
            }
            let next = held.all.values().map(|one| one.next).min();
            held = match next {
                Some(next) => self.changed.wait_timeout(held, next - now).unwrap().0,
                None => self.changed.wait(held).unwrap(),
            };
        }
        None
    }

    /// Before the process ends: has nothing be [`due`](Keeper::due) any more, and names all
    /// that is held here, each once however often this is called: a store that has refused it
    /// then can have asked the user, and would ask them the same again.
    pub fn end(&self) -> Vec<String> {
        let Some(held) = &self.held else {
            return Vec::new();
        };
        let mut held = held.lock().unwrap();
        held.over = true;
        self.changed.notify_all();
        let all = held.all.iter_mut();
        let left = all.filter_map(|(name, one)| {
            let was_named = std::mem::replace(&mut one.is_last, true);
            (!was_named).then(|| name.clone())
        });
        left.collect()
    }

    /// What is held here comes first, as the system's store failed when that came. The store can
    /// have a newer one since, which another process gave it.
    pub fn read(&self, name: &str) -> Result<Option<(Secret, Kept)>, Closed> {
        if let Some(secret) = self.held(name) {
            return Ok(Some((secret, Kept::Session)));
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
                let mut held = held.lock().unwrap();
                if let Some(one) = held.all.get_mut(name) {
                    one.secret = secret.clone();
                    one.waits_longer();
                } else {
                    let one = Held {
                        secret: secret.clone(),
                        wait: self.again,
                        next: Instant::now() + self.again,
                        is_last: false,
                    };
                    held.all.insert(name.to_owned(), one);
                    self.changed.notify_all();
                }
                Ok(Kept::Session)
            }
            (Err(closed), None) => Err(closed),
        }
    }

    /// Has what is held here under `name` be [`due`](Keeper::due) after twice the time, as after
    /// the system's store did not take it.
    pub fn waits_longer(&self, name: &str) {
        if let Some(held) = &self.held
            && let Some(one) = held.lock().unwrap().all.get_mut(name)
        {
            one.waits_longer();
        }
    }

    /// What is held here under `name`, whatever the system's store has.
    pub fn held(&self, name: &str) -> Option<Secret> {
        let held = self.held.as_ref()?.lock().unwrap();
        held.all.get(name).map(|held| held.secret.clone())
    }

    /// Holds nothing under `name` here any more; what the system's store has stays.
    pub fn let_go(&self, name: &str) {
        if let Some(held) = &self.held {
            held.lock().unwrap().all.remove(name);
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
        unread: AtomicBool,
        /// How many of the next writes fail, and how many of the next deletions.
        refuses: AtomicUsize,
        stays: AtomicUsize,
        /// Called before each write and each deletion.
        watches: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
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

        /// Has only what reads it fail, or work again.
        pub fn refuse_reads(&self, refuses: bool) {
            self.0.unread.store(refuses, Ordering::SeqCst);
        }

        pub fn refuse_writes(&self, next: usize) {
            self.0.refuses.store(next, Ordering::SeqCst);
        }

        pub fn refuse_deletes(&self, next: usize) {
            self.0.stays.store(next, Ordering::SeqCst);
        }

        /// Has it call `sees` before each write and each deletion.
        pub fn watch(&self, sees: impl Fn() + Send + Sync + 'static) {
            *self.0.watches.lock().unwrap() = Some(Arc::new(sees));
        }

        fn is_changed(&self) {
            // Each on its own, as with a store that has one ask the user meanwhile.
            let sees = self.0.watches.lock().unwrap().clone();
            if let Some(sees) = sees {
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
            if self.0.unread.load(Ordering::SeqCst) {
                return Err(Closed("it does not say".into()));
            }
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

    #[test]
    fn the_systems_store_is_left_alone_for_longer_each_time_and_for_an_hour_at_most() {
        let system = Fake::default();
        let keeper = Keeper::over(Box::new(system.clone()), true);
        let refused = |times: usize| -> Vec<_> {
            system.close(true);
            let waits = (0..times).map(|_| {
                assert_eq!(keeper.write("a", &Secret::new("one")), Ok(Kept::Session));
                let held = keeper.held.as_ref().unwrap().lock().unwrap();
                held.all["a"].wait.as_secs()
            });
            waits.collect()
        };
        assert_eq!(refused(8), [60, 120, 240, 480, 960, 1920, 3600, 3600]);
        // One that it took in between begins anew.
        system.close(false);
        let one = Secret::new("one");
        assert_eq!(keeper.write("a", &one), Ok(Kept::Keychain));
        assert_eq!(refused(1), [60]);
        assert_eq!(keeper.end(), ["a"]);
        assert_eq!(keeper.due(), None);
    }

    /// Who is to give it can find that another process has the lock of that sign-in.
    #[test]
    fn what_is_due_is_named_again_only_after_its_time() {
        let system = Fake::default();
        let mut keeper = Keeper::over(Box::new(system.clone()), true);
        keeper.again = Duration::from_millis(50);
        system.close(true);
        let _ = keeper.write("a", &Secret::new("one"));
        let named = [(); 3].map(|()| {
            assert_eq!(keeper.due(), Some(vec!["a".to_owned()]));
            Instant::now()
        });
        // Each time is counted from when it was named, a little before it is seen here.
        assert!(named[2] - named[0] >= Duration::from_millis(80));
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
