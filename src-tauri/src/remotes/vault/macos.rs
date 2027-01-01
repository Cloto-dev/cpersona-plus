//! The user's keychain on macOS. An item opens without asking to the program that made it,
//! which macOS tells by its signature: the app and the helper are one program, so the
//! helper reads what the app wrote.

use security_framework::base::Error;
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};

use super::{Closed, SERVICE, Vault};
use crate::remotes::secret::Secret;

/// `errSecItemNotFound`.
const NOT_FOUND: i32 = -25300;

pub struct System;

impl System {
    pub fn new() -> System {
        System
    }
}

fn closed(error: Error) -> Closed {
    Closed(format!("the keychain: {error}"))
}

/// None when there is no such item.
fn told<T>(done: Result<T, Error>) -> Result<Option<T>, Closed> {
    match done {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.code() == NOT_FOUND => Ok(None),
        Err(e) => Err(closed(e)),
    }
}

impl Vault for System {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        let Some(bytes) = told(get_generic_password(SERVICE, name))? else {
            return Ok(None);
        };
        let text = String::from_utf8(bytes);
        let text = text.map_err(|_| Closed("the keychain has something else there".into()))?;
        Ok(Some(Secret::new(text)))
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        let text = secret.expose().as_bytes();
        set_generic_password(SERVICE, name, text).map_err(closed)
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        told(delete_generic_password(SERVICE, name)).map(|_| ())
    }
}
