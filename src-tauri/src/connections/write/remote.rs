//! Having an AI app use a CPersona server on another computer, and this computer's again.
//!
//! An entry for one of the servers registered here (`crate::remotes`) starts the same launcher
//! as any other of CPersona+'s, and has it relay to that server (`proxy --remote <id>`). It
//! names the server by its id alone: the relay asks this app for the address and a token, so
//! no secret and no address is in the AI app's settings.
//!
//! An app has one entry of CPersona+'s, so connecting it to another place puts a new entry in
//! the place of the one that is there. The rules are those of every change here
//! ([`super`]): a copy first, only that entry, and what the settings hold afterwards decides.
//! Such an entry opens no store of this computer, so what is in the way of one that does
//! (another AI app's settings of the store, for one) is not in its way, and is again when the
//! app comes back.

use url::Url;

use super::*;
use crate::provision::older;
use crate::remotes::Target;

/// The first CPersona version that relays to a registered server, and all before its
/// pre-releases. An earlier one takes the words for none of its own: 2.7.0b2 then ends at
/// once, and one before it opens the store of this computer in the server's place.
const WITH_RELAY: &str = "2.7.0b3.dev0";

/// The CPersona an AI app uses, as its settings tell.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Uses {
    /// This computer's, by CPersona+'s entry.
    Local,
    /// The registered server of this id, by CPersona+'s entry. It can have been removed since.
    Remote { id: String },
    /// Another install on this computer.
    OtherLocal,
    /// A server, by an entry that is not CPersona+'s. Only the scheme, the host and the port
    /// of its address are told, as the rest can hold a token; None when it names none.
    OtherRemote { origin: Option<String> },
}

/// The part of a server's address that is told of an entry that is not CPersona+'s.
fn origin(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    let origin = url.origin();
    let of_the_web = matches!(url.scheme(), "http" | "https");
    of_the_web.then(|| origin.ascii_serialization())
}

impl Connector<'_> {
    /// The CPersona the app uses. CPersona+'s entry comes before another, and the user's own
    /// settings before those of a folder.
    pub(super) fn uses(&self, app: &App) -> Option<Uses> {
        let entries = app.reads.iter().flat_map(|read| match read {
            Read::Entries(entries) => entries.as_slice(),
            Read::Absent | Read::Unreadable => &[],
        });
        let mut ours = entries.filter(|e| self.is_ours(e) && !app.cuts(e));
        if let Some(e) = ours.next() {
            return Some(match e.remote() {
                Some(id) => Uses::Remote { id: id.to_owned() },
                None => Uses::Local,
            });
        }
        let e = app.others(self.launcher()).next()?;
        let here = e.command.is_some() && !starts_relay(e);
        Some(match here {
            true => Uses::OtherLocal,
            false => Uses::OtherRemote {
                origin: e.server().and_then(origin),
            },
        })
    }

    pub(super) fn is_ours(&self, e: &Entry) -> bool {
        classify(e, self.launcher()) == Some(Kind::Ours)
    }

    /// The entries of CPersona+'s that a change replaces: those of the user's own settings.
    pub(super) fn own<'a>(&self, app: &'a App) -> Vec<&'a Entry> {
        let entries = app.own_entries().into_iter().flatten();
        entries.filter(|e| self.is_ours(e)).collect()
    }

    /// Whether the app has entries of CPersona+'s and each is for `remote`, None being this
    /// computer. Where the user's own settings have none, those of folders tell.
    fn is_on(&self, app: &App, remote: Option<&str>) -> bool {
        let own = self.own(app);
        let of_folders = app.reads.iter().skip(1).flat_map(|read| match read {
            Read::Entries(entries) => entries.as_slice(),
            Read::Absent | Read::Unreadable => &[],
        });
        let of_folders = of_folders.filter(|e| self.is_ours(e));
        let all: Vec<_> = match own.is_empty() {
            true => of_folders.collect(),
            false => own,
        };
        !all.is_empty() && all.iter().all(|e| e.remote() == remote)
    }

    /// Why the app's entry may not be one for a registered server, if it may not.
    pub(super) fn remote_blocked(&self, app: &App, all: &[App]) -> Option<Reason> {
        if let Some(reason) = self.untouchable(app, all) {
            Some(reason)
        } else if app.own_entries().is_none() {
            // An entry of ours that a folder has can be there beside such a file.
            Some(Reason::Unreadable)
        } else if older(self.version, WITH_RELAY) {
            Some(Reason::NoRelay)
        } else {
            (!self.set_up).then_some(Reason::NotSetUp)
        }
    }

    /// Whether the app has an entry of CPersona+'s that is for a server, and gets a new one
    /// for this computer: the one of before does not come back.
    pub(super) fn gets_another(&self, app: &App, all: &[App]) -> bool {
        let elsewhere = app.holds_ours(self.launcher()) && !self.is_on(app, None);
        elsewhere && self.comes_back(app, all).is_none()
    }

    /// Why the app's entry may not be one for the store on this computer, if it may not: what
    /// is in the way of adding one, also in the place of one for a server.
    pub(super) fn local_blocked(&self, app: &App, all: &[App]) -> Option<Reason> {
        let adds = || self.gets_another(app, all).then(|| self.store_blocked(all));
        self.blocked(app, all).or_else(|| adds().flatten())
    }

    /// Whether an entry for a server in the place of the one that is there would leave out
    /// anything that one holds besides its store's path. One that was switched from another
    /// install can have more, and so can one the user added to.
    pub(super) fn drops_settings(&self, app: &App) -> bool {
        let more = |e: &&Entry| {
            // That it is on says no more than nothing would.
            let is_on = |name: &str| !e.off && ["enabled", "disabled"].contains(&name);
            let mut members = e.more.iter().map(String::as_str);
            members.any(|name| !is_on(name)) || e.env.iter().any(|(name, _)| name != DB_PATH)
        };
        self.own(app).iter().any(more)
    }

    /// Has the app use `to`. Where it does already, its settings are left as they are.
    pub(super) fn connect_entry_to(
        &self,
        id: &str,
        command: &Result<Option<Command>, Reason>,
        to: &Target,
    ) -> Result<Row, Failure> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        let blocked = match to {
            Target::Local => self.local_blocked(app, &all),
            Target::Remote { id } if !self.remotes.contains(id) => Some(Reason::UnknownRemote),
            Target::Remote { .. } => self.remote_blocked(app, &all),
        };
        if let Some(reason) = blocked {
            return Err(reason.into());
        }
        let own = self.own(app);
        let remote = match to {
            Target::Local => None,
            Target::Remote { id } => Some(id.as_str()),
        };
        let there = self.is_on(app, remote);
        if remote.is_none() && (there || !app.holds_ours(self.launcher())) {
            return self.connect_entry(id, command);
        }
        if there {
            return Ok(self.row(app, &all));
        }
        if matches!(command, Ok(Some(command)) if command.elsewhere) {
            return Err(Reason::Unsupported.into());
        }

        let back = remote.is_none().then(|| self.comes_back(app, &all));
        if let Some(back) = back.flatten() {
            // Without the command it is not known whether the app reads this file.
            command.as_ref().map_err(|reason| *reason)?;
            let entry = back.entry.clone();
            self.put_back(app, back)?;
            return self.settled(id, |app| {
                let own = app.own_entries();
                own.is_some_and(|own| own.contains(&entry))
            });
        }

        let launcher = self.launcher().ok_or(Reason::NotSetUp)?;
        let relay = remote.map(|id| [TO_REMOTE[0], TO_REMOTE[1], id]);
        let args = relay.as_ref().map_or(given(id), |words| words.as_slice());
        let settings = match remote {
            Some(_) => Vec::new(),
            None => settings(self.store),
        };
        let names: Vec<_> = own.iter().map(|e| e.name.clone()).collect();
        let mut before = None;
        match command.as_ref().map_err(|reason| *reason)? {
            Some(command) => {
                if names.iter().any(|name| name.starts_with('-')) {
                    // It would be read as a flag, so the entry would stay beside the new one.
                    return Err(Reason::Failed.into());
                }
                let name = names.first().map_or(NAME, String::as_str);
                // One change, so one copy: of the file as the user had it.
                before = self.keep_copy(&app.file, app.id)?;
                for name in &names {
                    self.start(command, &removing(id, name));
                }
                self.start(command, &adding(id, name, &settings, launcher, args));
            }
            None => {
                let new = entry(launcher, args, settings.clone())?;
                self.edit(app, |servers| self.put(servers, new, !own.is_empty()))?;
            }
        }
        let done = self.settled(id, |app| {
            let own = self.own(app);
            let holds = |e: &&Entry| {
                let env = settings.iter().map(|(name, value)| (*name, value.as_str()));
                let has = e.env.iter().map(|(name, value)| (name.as_str(), &**value));
                e.remote() == remote && has.eq(env)
            };
            !own.is_empty() && own.iter().all(holds)
        });
        match before {
            Some(before) if done.is_err() && !self.put_back_lost(id, &before, &names) => {
                Err(Reason::EntryLost.into())
            }
            _ => done,
        }
    }

    /// Puts `new` in the place of CPersona+'s first entry among `servers`, under its name, and
    /// takes any other of its entries away. `there` is whether one was there when that was
    /// checked: the settings can have changed since.
    fn put(&self, servers: &mut Vec<(String, Node)>, new: Node, there: bool) -> Result<(), Reason> {
        let kinds: Vec<_> = servers.iter().map(|server| self.kind(server)).collect();
        let first = kinds.iter().position(|kind| *kind == Some(Kind::Ours));
        match first {
            Some(at) if there => {
                servers[at].1 = new;
                let mut kinds = kinds.into_iter().enumerate();
                servers.retain(|_| {
                    let (i, kind) = kinds.next().expect("each server has its kind");
                    i == at || kind != Some(Kind::Ours)
                });
                Ok(())
            }
            None if !there && kinds.iter().all(Option::is_none) => {
                servers.push((NAME.to_owned(), new));
                Ok(())
            }
            _ => Err(Reason::Changed),
        }
    }
}
