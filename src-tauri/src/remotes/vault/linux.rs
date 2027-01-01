//! The Secret Service of a Linux desktop, over the session bus: GNOME Keyring, KDE's wallet
//! or KeePassXC, whichever answers for it.
//!
//! A secret goes over the bus as it is ("plain", which every one of them takes). The bus is
//! the user's own, and a program that can listen in on it can ask for the secret as well.
//!
//! Where nothing answers for the name, the bus says so at once and the store is [`Closed`].
//! One that is locked asks the user for its password, and that is waited for.

use std::collections::HashMap;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use zbus::blocking::connection::Builder;
use zbus::blocking::{Connection, Proxy};
use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

use super::{Closed, SERVICE, Vault};
use crate::remotes::secret::Secret;

const BUS_NAME: &str = "org.freedesktop.secrets";
const ROOT: &str = "/org/freedesktop/secrets";
/// How long the user has to answer the store's own question for its password.
const ASKED: Duration = Duration::from_secs(120);
/// How long the store itself has for an answer. It does not wait for the user in one.
const ANSWERED: Duration = Duration::from_secs(25);

pub struct System;

impl System {
    pub fn new() -> System {
        System
    }
}

impl From<zbus::Error> for Closed {
    fn from(error: zbus::Error) -> Closed {
        Closed(format!("the Secret Service: {error}"))
    }
}

/// A secret as it goes over the bus: the session, what it was encoded with, itself, and
/// what kind of text it is.
type Sent = (OwnedObjectPath, Vec<u8>, Vec<u8>, String);

/// A session with the store.
struct Open {
    bus: Connection,
    session: OwnedObjectPath,
}

impl Open {
    fn new() -> Result<Open, Closed> {
        let bus = Builder::session()?.method_timeout(ANSWERED).build()?;
        Open::over(bus)
    }

    fn over(bus: Connection) -> Result<Open, Closed> {
        let service = Proxy::new(&bus, BUS_NAME, ROOT, "org.freedesktop.Secret.Service")?;
        let (_, session): (OwnedValue, OwnedObjectPath) =
            service.call("OpenSession", &("plain", Value::from("")))?;
        Ok(Open { bus, session })
    }

    /// The object at `path`, by the interface `kind`.
    fn at(&self, path: &str, kind: &str) -> Result<Proxy<'static>, Closed> {
        let (path, kind) = (path.to_owned(), format!("org.freedesktop.Secret.{kind}"));
        Ok(Proxy::new(&self.bus, BUS_NAME, path, kind)?)
    }

    fn service(&self) -> Result<Proxy<'static>, Closed> {
        self.at(ROOT, "Service")
    }

    /// Waits for the user's answer where the store asks them; `/` says that it does not.
    fn asked(&self, prompt: &OwnedObjectPath) -> Result<(), Closed> {
        if prompt.as_str() == "/" {
            return Ok(());
        }
        let prompt = self.at(prompt.as_str(), "Prompt")?;
        let (tell, told) = mpsc::channel();
        thread::spawn(move || {
            let answer = || -> zbus::Result<bool> {
                let mut done = prompt.receive_signal("Completed")?;
                prompt.call_method("Prompt", &("",))?;
                let Some(done) = done.next() else {
                    return Ok(false);
                };
                let (dismissed, _): (bool, OwnedValue) = done.body().deserialize()?;
                Ok(!dismissed)
            };
            let _ = tell.send(answer());
        });
        match told.recv_timeout(ASKED) {
            Ok(Ok(true)) => Ok(()),
            Ok(Err(e)) => Err(e.into()),
            _ => Err(Closed("the Secret Service was not unlocked".into())),
        }
    }

    fn unlock(&self, path: &OwnedObjectPath) -> Result<(), Closed> {
        let (_, prompt): (Vec<OwnedObjectPath>, OwnedObjectPath) =
            self.service()?.call("Unlock", &(vec![path],))?;
        self.asked(&prompt)
    }

    /// The items under `name`, unlocked.
    fn items(&self, name: &str) -> Result<Vec<OwnedObjectPath>, Closed> {
        let (mut items, locked): (Vec<OwnedObjectPath>, Vec<OwnedObjectPath>) =
            self.service()?.call("SearchItems", &(attributes(name),))?;
        for item in locked {
            self.unlock(&item)?;
            items.push(item);
        }
        Ok(items)
    }

    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        let items = self.items(name)?;
        let Some(item) = items.first() else {
            return Ok(None);
        };
        let item = self.at(item.as_str(), "Item")?;
        let (_, _, bytes, _): Sent = item.call("GetSecret", &(&self.session,))?;
        let text = String::from_utf8(bytes)
            .map_err(|_| Closed("the Secret Service has something else there".into()))?;
        Ok(Some(Secret::new(text)))
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        let bytes = secret.expose().as_bytes();
        let sent = (&self.session, &[] as &[u8], bytes, "text/plain");
        let there = self.items(name)?;
        for item in &there {
            // Each, as any can be the one that is found first. The default collection can have
            // been another when it was made.
            let item = self.at(item.as_str(), "Item")?;
            let () = item.call("SetSecret", &(&sent,))?;
        }
        if !there.is_empty() {
            return Ok(());
        }
        let default: OwnedObjectPath = self.service()?.call("ReadAlias", &("default",))?;
        if default.as_str() == "/" {
            return Err(Closed("the Secret Service has no keyring".into()));
        }
        self.unlock(&default)?;
        let properties = HashMap::from([
            (
                "org.freedesktop.Secret.Item.Label",
                Value::from(format!("CPersona+ ({name})")),
            ),
            (
                "org.freedesktop.Secret.Item.Attributes",
                Value::from(attributes(name)),
            ),
        ]);
        // In the place of the one of the same attributes, if there is one by now.
        let (_, prompt): (OwnedObjectPath, OwnedObjectPath) = self
            .at(default.as_str(), "Collection")?
            .call("CreateItem", &(properties, sent, true))?;
        self.asked(&prompt)
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        for item in self.items(name)? {
            let item = self.at(item.as_str(), "Item")?;
            let prompt: OwnedObjectPath = item.call("Delete", &())?;
            self.asked(&prompt)?;
        }
        Ok(())
    }
}

/// What an item is found by.
fn attributes(name: &str) -> HashMap<&str, &str> {
    HashMap::from([("application", SERVICE), ("account", name)])
}

/// Connected anew each time: a store that was started or unlocked meanwhile is then found.
impl Vault for System {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        Open::new()?.read(name)
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        Open::new()?.write(name, secret)
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        Open::new()?.delete(name)
    }
}

#[cfg(test)]
#[path = "linux/tests.rs"]
mod tests;
