//! A token, or anything else that would let another program in as the user.

use serde::Deserialize;

/// Text that is shown to nobody. It can be neither printed nor made into an answer to the
/// screens, as it has neither `Debug`, `Display` nor `Serialize`, and so has nothing that
/// holds one: [`Secret::expose`] is the one way to it, and is there to be looked for.
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn new(text: impl Into<String>) -> Secret {
        Secret(text.into())
    }

    /// The text itself, for what sends it or stores it.
    pub fn expose(&self) -> &str {
        &self.0
    }

    /// A token as the user entered it, without the spaces around it; None when it has a
    /// character that no `Authorization` header can carry, or none at all.
    pub fn entered(&self) -> Option<Secret> {
        let text = self.0.trim();
        let whole = !text.is_empty() && text.bytes().all(|b| b.is_ascii_graphic());
        whole.then(|| Secret::new(text))
    }
}

/// Whether a type can be printed, for the tests that hold types with a secret to it.
#[cfg(test)]
pub mod printed {
    use std::fmt::Debug;
    use std::marker::PhantomData;

    pub struct Of<T>(PhantomData<T>);

    pub trait Not {
        const PRINTED: bool = false;
    }

    impl<T> Not for Of<T> {}

    impl<T: Debug> Of<T> {
        // Taken before the trait's where it is there.
        pub const PRINTED: bool = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_cannot_be_printed() {
        use printed::{Not, Of};
        const { assert!(Of::<String>::PRINTED, "the test tells the two apart") };
        const { assert!(!Of::<Secret>::PRINTED) };
    }

    #[test]
    fn an_entered_token_is_one_a_header_can_carry() {
        let entered = |text: &str| Secret::new(text).entered().map(|s| s.expose().to_owned());
        assert_eq!(entered(" abc-~!123\n").as_deref(), Some("abc-~!123"));
        for wrong in ["", "  ", "a b", "a\nb", "a\r\nX: y", "トークン", "a\u{7f}"] {
            assert_eq!(entered(wrong), None, "{wrong:?}");
        }
    }
}
