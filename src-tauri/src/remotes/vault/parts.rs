//! A secret longer than the store takes, in parts. Windows takes 2560 bytes, and the two
//! tokens of a sign-in can be longer than that together.
//!
//! The parts of a new secret are written beside the old one's, under names of their own, and
//! what is under the secret's own name is written last and says which they are. So another
//! process reads the old secret or the new one, and a write that is cut off leaves the old.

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
        (0..self.count).map(move |at| format!("{name}.{}.{at}", self.which))
    }
}

impl<V: Vault> InParts<V> {
    fn set(&self, name: &str) -> Result<Option<Set>, Closed> {
        let head = self.store.read(name)?;
        Ok(head.and_then(|head| Set::told_by(head.expose())))
    }

    fn clear(&self, name: &str, set: Option<Set>) {
        for part in set.into_iter().flat_map(|set| set.names(name)) {
            // One that stays is written over, or is there for nobody.
            let _ = self.store.delete(&part);
        }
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
            self.clear(name, old);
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
        let wrote = new
            .names(name)
            .zip(parts)
            .try_for_each(|(name, part)| self.store.write(&name, &Secret::new(part)))
            .and_then(|()| {
                let head = format!("{HEAD}{}:{}", new.which, new.count);
                self.store.write(name, &Secret::new(head))
            });
        self.clear(name, if wrote.is_ok() { old } else { Some(new) });
        wrote
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        let old = self.set(name)?;
        self.store.delete(name)?;
        self.clear(name, old);
        Ok(())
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
