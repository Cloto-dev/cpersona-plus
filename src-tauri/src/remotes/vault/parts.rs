//! A secret longer than the store takes, in parts. Windows takes 2560 bytes, and the two
//! tokens of a sign-in can be longer than that together.
//!
//! The parts of a new secret are written beside the old one's, under names of their own, and
//! what is under the secret's own name is written last and says which they are. So another
//! process reads the old secret or the new one, and a write that is cut off leaves the old.
//!
//! The parts it wrote by then have a part of the new secret and nothing names them. So the
//! parts of both sets are looked for, and not only those that are named, whenever the secret
//! is written or deleted.

use super::{Closed, Vault};
use crate::remotes::secret::Secret;

/// What the text under the secret's own name begins with when the secret is in parts:
/// followed by which of the two sets they are, and how many. No secret begins so, as each
/// is a JSON object.
const HEAD: &str = "parts:";

pub struct InParts<V> {
    pub store: V,
    /// The most bytes the store takes under one name.
    pub most: usize,
}

/// The set of parts a text under a secret's own name tells of.
#[derive(Clone, Copy)]
struct Set {
    which: u8,
    count: usize,
}

impl Set {
    fn told_by(text: &str) -> Option<Set> {
        let (which, count) = text.strip_prefix(HEAD)?.split_once(':')?;
        Some(Set {
            which: which.parse().ok()?,
            count: count.parse().ok()?,
        })
    }

    fn names(self, name: &str) -> impl Iterator<Item = String> {
        (0..self.count).map(move |at| part(name, self.which, at))
    }
}

/// What a part is kept under.
fn part(name: &str, which: u8, at: usize) -> String {
    format!("{name}.{which}.{at}")
}

impl<V: Vault> InParts<V> {
    fn set(&self, name: &str) -> Result<Option<Set>, Closed> {
        let head = self.store.read(name)?;
        Ok(head.and_then(|head| Set::told_by(head.expose())))
    }

    /// Takes the parts of a set away, whoever left them. They are written from the first on
    /// and taken away from the last on, so those that are there never have a gap.
    fn clear(&self, name: &str, which: u8) -> Result<(), Closed> {
        let mut count = 0;
        while self.store.read(&part(name, which, count))?.is_some() {
            count += 1;
        }
        let mut last_first = (0..count).rev();
        last_first.try_for_each(|at| self.store.delete(&part(name, which, at)))
    }
}

impl<V: Vault> Vault for InParts<V> {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        // Again when a part is gone: another process has written a new secret meanwhile.
        for _ in 0..3 {
            let Some(head) = self.store.read(name)? else {
                return Ok(None);
            };
            let Some(set) = Set::told_by(head.expose()) else {
                return Ok(Some(head));
            };
            let mut whole = String::new();
            let mut names = set.names(name);
            let all = loop {
                let Some(part) = names.next() else {
                    break true;
                };
                match self.store.read(&part)? {
                    Some(part) => whole.push_str(part.expose()),
                    None => break false,
                }
            };
            if all {
                return Ok(Some(Secret::new(whole)));
            }
        }
        Err(Closed("a part of what is kept is missing".into()))
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        let old = self.set(name)?;
        let text = secret.expose();
        if text.len() <= self.most {
            self.store.write(name, secret)?;
            // Parts that stay are looked for again the next time.
            let _ = [0, 1].map(|which| self.clear(name, which));
            return Ok(());
        }
        let mut parts = Vec::new();
        let mut rest = text;
        while !rest.is_empty() {
            let (part, after) = rest.split_at(rest.floor_char_boundary(self.most));
            parts.push(part);
            rest = after;
        }
        let new = Set {
            which: old.map_or(0, |old| 1 - old.which.min(1)),
            count: parts.len(),
        };
        self.clear(name, new.which)?;
        let wrote = new
            .names(name)
            .zip(parts)
            .try_for_each(|(name, part)| self.store.write(&name, &Secret::new(part)))
            .and_then(|()| {
                let head = format!("{HEAD}{}:{}", new.which, new.count);
                self.store.write(name, &Secret::new(head))
            });
        let over = if wrote.is_ok() {
            1 - new.which
        } else {
            new.which
        };
        let _ = self.clear(name, over);
        wrote
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        self.store.delete(name)?;
        self.clear(name, 0)?;
        self.clear(name, 1)
    }
}

#[cfg(test)]
mod tests {
    use super::super::fake::Fake;
    use super::*;

    fn both() -> (Fake, InParts<Fake>) {
        let store = Fake::default();
        let most = 10;
        (store.clone(), InParts { store, most })
    }

    fn read(vault: &InParts<Fake>) -> Option<String> {
        let read = vault.read("a").unwrap();
        read.map(|secret| secret.expose().to_owned())
    }

    #[test]
    fn a_secret_of_any_length_is_read_back_and_leaves_nothing_behind() {
        let (store, vault) = both();
        // One that fits exactly, one byte more, and a character that lies across the end.
        for text in [
            "0123456789",
            "0123456789a",
            "012345678あいうえお",
            "{}",
            &"x".repeat(95),
            &"y".repeat(31),
        ] {
            vault.write("a", &Secret::new(text)).unwrap();
            assert_eq!(read(&vault).as_deref(), Some(text));
            let all = store.all();
            assert!(all.iter().all(|(_, part)| part.len() <= 10), "{all:?}");
            let parts = text.len().div_ceil(8) + 1;
            assert!(all.len() <= parts, "what was there before is gone: {all:?}");
        }
        vault.delete("a").unwrap();
        assert_eq!(store.all(), []);
        assert_eq!(read(&vault), None);
    }

    #[test]
    fn a_write_that_fails_part_way_leaves_the_old_secret() {
        for old in ["short", "a longer one than fits in one"] {
            // It fails at the first part, and at each one after it up to the head.
            for works in 0..4 {
                let (store, vault) = both();
                vault.write("a", &Secret::new(old)).unwrap();
                let before = store.all();
                let failing = InParts {
                    store: FailsAfter(store.clone(), works.into()),
                    most: 10,
                };
                let new = Secret::new("another one that is long");
                assert!(failing.write("a", &new).is_err(), "{old} {works}");
                assert_eq!(read(&vault).as_deref(), Some(old), "{works}");
                assert_eq!(store.all(), before, "{works}");
            }
        }
    }

    /// Takes so many writes and no more.
    struct FailsAfter(Fake, std::sync::atomic::AtomicUsize);

    impl Vault for FailsAfter {
        fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
            self.0.read(name)
        }

        fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
            use std::sync::atomic::Ordering::SeqCst;
            let left = self.1.fetch_update(SeqCst, SeqCst, |n| n.checked_sub(1));
            left.map_err(|_| Closed("it is full".into()))?;
            self.0.write(name, secret)
        }

        fn delete(&self, name: &str) -> Result<(), Closed> {
            self.0.delete(name)
        }
    }

    /// The store of a process that is ended after so many more writes: nothing it would do then
    /// is done.
    struct Ends(FailsAfter);

    impl Vault for Ends {
        fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
            self.0.read(name)
        }

        fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
            self.0.write(name, secret)
        }

        fn delete(&self, name: &str) -> Result<(), Closed> {
            use std::sync::atomic::Ordering::SeqCst;
            match self.0.1.load(SeqCst) {
                0 => Err(Closed("it was ended".into())),
                _ => self.0.delete(name),
            }
        }
    }

    #[test]
    fn what_a_write_that_was_cut_off_left_goes_with_the_secret_or_the_next_one() {
        let (short, long) = ("short", "a longer one than fits in one");
        for old in [short, long] {
            // Up to all of its four parts, without what names them.
            for works in 1..5 {
                for next in [None, Some(short), Some(long)] {
                    let (store, vault) = both();
                    vault.write("a", &Secret::new(old)).unwrap();
                    let before = store.all().len();
                    let ends = InParts {
                        store: Ends(FailsAfter(store.clone(), works.into())),
                        most: 10,
                    };
                    let new = Secret::new("one that is written in more parts");
                    assert!(ends.write("a", &new).is_err());
                    assert_eq!(store.all().len(), before + works, "{old} {works}");
                    assert_eq!(read(&vault).as_deref(), Some(old));
                    let left = match next {
                        Some(next) => {
                            vault.write("a", &Secret::new(next)).unwrap();
                            assert_eq!(read(&vault).as_deref(), Some(next));
                            if next == short { 1 } else { 4 }
                        }
                        None => {
                            vault.delete("a").unwrap();
                            0
                        }
                    };
                    assert_eq!(store.all().len(), left, "{old} {works} {next:?}");
                }
            }
        }
    }

    #[test]
    fn a_part_that_could_not_be_deleted_is_told_and_goes_the_next_time() {
        let (store, vault) = both();
        let long = Secret::new("one that is in more parts");
        vault.write("a", &long).unwrap();
        // The head goes, and then not all of the parts.
        for goes in [1, 2] {
            store.refuse_deletes(0);
            let one = InParts {
                store: DeletesFew(store.clone(), goes.into()),
                most: 10,
            };
            assert!(one.delete("a").is_err(), "{goes}");
        }
        assert_eq!(read(&vault), None);
        assert!(!store.all().is_empty());
        vault.delete("a").unwrap();
        assert_eq!(store.all(), []);
    }

    struct DeletesFew(Fake, std::sync::atomic::AtomicUsize);

    impl Vault for DeletesFew {
        fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
            self.0.read(name)
        }

        fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
            self.0.write(name, secret)
        }

        fn delete(&self, name: &str) -> Result<(), Closed> {
            use std::sync::atomic::Ordering::SeqCst;
            let left = self.1.fetch_update(SeqCst, SeqCst, |n| n.checked_sub(1));
            left.map_err(|_| Closed("it is busy".into()))?;
            self.0.delete(name)
        }
    }

    #[test]
    fn a_secret_whose_part_is_gone_is_not_read_as_a_whole_one() {
        let (store, vault) = both();
        vault
            .write("a", &Secret::new("one that is in more parts"))
            .unwrap();
        store.delete("a.0.1").unwrap();
        assert!(vault.read("a").is_err());
    }
}
