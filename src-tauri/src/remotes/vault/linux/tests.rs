//! The calls as the Secret Service's specification has them, to a stand-in for it at the
//! other end of a socket. The desktop's own, and the session bus, are not asked.

use std::os::unix::net::UnixStream;
use std::sync::{Arc, Mutex};

use zbus::interface;
use zbus::object_server::SignalEmitter;
use zbus::zvariant::ObjectPath;

use super::*;

const COLLECTIONS: [&str; 2] = [
    "/org/freedesktop/secrets/collection/login",
    "/org/freedesktop/secrets/collection/other",
];
const PROMPT: &str = "/org/freedesktop/secrets/prompt/1";
const SESSION: &str = "/org/freedesktop/secrets/session/1";

/// What an item is found by, and its secret.
type Held = (HashMap<String, String>, Vec<u8>);

/// The items the stand-in holds, one in each of its collections at most, and how it is.
#[derive(Default)]
struct State {
    items: [Option<Held>; 2],
    /// Which collection is the default one.
    default: usize,
    locked: bool,
    /// The user dismisses its question.
    dismisses: bool,
    /// How often the user was asked.
    asked: usize,
    no_keyring: bool,
}

type Shared = Arc<Mutex<State>>;

fn item(at: usize) -> String {
    format!("{}/1", COLLECTIONS[at])
}

fn path(text: &str) -> OwnedObjectPath {
    ObjectPath::try_from(text.to_owned()).unwrap().into()
}

struct Service(Shared);
struct Collection(Shared, usize);
struct Item(Shared, usize);
struct Prompt(Shared);

#[interface(name = "org.freedesktop.Secret.Service")]
impl Service {
    fn open_session(&self, algorithm: &str, _input: Value<'_>) -> (OwnedValue, OwnedObjectPath) {
        assert_eq!(algorithm, "plain");
        let none = OwnedValue::try_from(Value::from("")).unwrap();
        (none, path(SESSION))
    }

    fn read_alias(&self, name: &str) -> OwnedObjectPath {
        assert_eq!(name, "default");
        let state = self.0.lock().unwrap();
        path(match state.no_keyring {
            true => "/",
            false => COLLECTIONS[state.default],
        })
    }

    fn search_items(
        &self,
        wanted: HashMap<String, String>,
    ) -> (Vec<OwnedObjectPath>, Vec<OwnedObjectPath>) {
        let state = self.0.lock().unwrap();
        let is_it = |at: &usize| {
            state.items[*at]
                .as_ref()
                .is_some_and(|(has, _)| *has == wanted)
        };
        let found = [0, 1].into_iter().filter(is_it);
        let found: Vec<_> = found.map(|at| path(&item(at))).collect();
        match state.locked {
            true => (vec![], found),
            false => (found, vec![]),
        }
    }

    fn unlock(&self, objects: Vec<OwnedObjectPath>) -> (Vec<OwnedObjectPath>, OwnedObjectPath) {
        match self.0.lock().unwrap().locked {
            true => (vec![], path(PROMPT)),
            false => (objects, path("/")),
        }
    }
}

#[interface(name = "org.freedesktop.Secret.Prompt")]
impl Prompt {
    async fn prompt(&self, _window: &str, #[zbus(signal_emitter)] tell: SignalEmitter<'_>) {
        let dismissed = {
            let mut state = self.0.lock().unwrap();
            state.asked += 1;
            state.locked &= state.dismisses;
            state.dismisses
        };
        let none = Value::from("");
        Prompt::completed(&tell, dismissed, none).await.unwrap();
    }

    #[zbus(signal)]
    async fn completed(
        tell: &SignalEmitter<'_>,
        dismissed: bool,
        result: Value<'_>,
    ) -> zbus::Result<()>;
}

#[interface(name = "org.freedesktop.Secret.Collection")]
impl Collection {
    fn create_item(
        &self,
        properties: HashMap<String, OwnedValue>,
        secret: Sent,
        replace: bool,
    ) -> (OwnedObjectPath, OwnedObjectPath) {
        let mut state = self.0.lock().unwrap();
        assert!(replace && !state.locked);
        assert_eq!(secret.0, path(SESSION));
        assert!(properties.contains_key("org.freedesktop.Secret.Item.Label"));
        let attributes = &properties["org.freedesktop.Secret.Item.Attributes"];
        let attributes = attributes.try_clone().unwrap().try_into().unwrap();
        state.items[self.1] = Some((attributes, secret.2));
        (path(&item(self.1)), path("/"))
    }
}

#[interface(name = "org.freedesktop.Secret.Item")]
impl Item {
    // In parentheses twice: the one value this gives is a structure.
    fn get_secret(&self, session: OwnedObjectPath) -> (Sent,) {
        let state = self.0.lock().unwrap();
        assert!(!state.locked);
        let bytes = state.items[self.1].as_ref().unwrap().1.clone();
        ((session, vec![], bytes, "text/plain".to_owned()),)
    }

    fn set_secret(&self, secret: Sent) {
        let mut state = self.0.lock().unwrap();
        assert!(!state.locked);
        assert_eq!((secret.0, &*secret.3), (path(SESSION), "text/plain"));
        state.items[self.1].as_mut().unwrap().1 = secret.2;
    }

    fn delete(&self) -> OwnedObjectPath {
        self.0.lock().unwrap().items[self.1] = None;
        path("/")
    }
}

/// A session with a stand-in, and what that holds.
fn open() -> (Open, Shared, Connection) {
    let state = Shared::default();
    let (here, there) = UnixStream::pair().unwrap();
    let service = {
        let state = state.clone();
        thread::spawn(move || {
            let mut bus = Builder::async_io_unix_stream(there)
                .server(zbus::Guid::generate())
                .unwrap()
                .p2p()
                .serve_at(ROOT, Service(state.clone()))
                .unwrap();
            for (at, collection) in COLLECTIONS.into_iter().enumerate() {
                bus = bus
                    .serve_at(collection, Collection(state.clone(), at))
                    .unwrap()
                    .serve_at(item(at), Item(state.clone(), at))
                    .unwrap();
            }
            let bus = bus.serve_at(PROMPT, Prompt(state)).unwrap();
            bus.build().unwrap()
        })
    };
    let bus = Builder::async_io_unix_stream(here).p2p().build().unwrap();
    let service = service.join().unwrap();
    (Open::over(bus).unwrap(), state, service)
}

fn read(open: &Open, name: &str) -> Option<String> {
    let read = open.read(name).unwrap();
    read.map(|secret| secret.expose().to_owned())
}

#[test]
fn a_secret_is_kept_read_replaced_and_deleted() {
    let (open, state, _service) = open();
    assert_eq!(read(&open, "a"), None);
    for text in ["one", "二"] {
        open.write("a", &Secret::new(text)).unwrap();
        assert_eq!(read(&open, "a").as_deref(), Some(text));
        assert_eq!(read(&open, "b"), None);
    }
    open.delete("a").unwrap();
    assert!(state.lock().unwrap().items[0].is_none());
    assert_eq!(read(&open, "a"), None);
    assert_eq!(open.delete("a"), Ok(()), "there is none");
}

#[test]
fn a_store_that_is_locked_asks_the_user_and_is_closed_when_they_refuse() {
    let (open, state, _service) = open();
    state.lock().unwrap().locked = true;
    open.write("a", &Secret::new("one")).unwrap();
    assert_eq!(state.lock().unwrap().asked, 1);
    state.lock().unwrap().locked = true;
    assert_eq!(read(&open, "a").as_deref(), Some("one"));
    assert_eq!(state.lock().unwrap().asked, 2);

    let mut refuses = state.lock().unwrap();
    (refuses.locked, refuses.dismisses) = (true, true);
    drop(refuses);
    assert!(open.read("a").is_err(), "it is not said to be none");
    assert!(open.write("a", &Secret::new("two")).is_err());
    assert!(open.delete("a").is_err());
    assert!(state.lock().unwrap().items[0].is_some());
}

/// The items of all the collections are looked through, and a new one goes to the default.
#[test]
fn a_secret_is_written_where_it_is_when_the_default_keyring_is_another() {
    let (open, state, _service) = open();
    for text in ["one", "two"] {
        open.write("a", &Secret::new(text)).unwrap();
        assert_eq!(read(&open, "a").as_deref(), Some(text));
        state.lock().unwrap().default = 1;
    }
    assert!(state.lock().unwrap().items[1].is_none());
    // Two are there, as a program that did not look left them: neither is an old one.
    let mut has = state.lock().unwrap();
    has.items[1] = has.items[0].clone();
    drop(has);
    open.write("a", &Secret::new("three")).unwrap();
    let bytes = |at: usize| {
        state.lock().unwrap().items[at]
            .clone()
            .map(|(_, bytes)| bytes)
    };
    assert_eq!([0, 1].map(bytes), [0, 1].map(|_| Some(b"three".to_vec())));
    open.delete("a").unwrap();
    assert_eq!([0, 1].map(bytes), [None, None]);
}

#[test]
fn a_store_without_a_keyring_is_closed() {
    let (open, state, _service) = open();
    state.lock().unwrap().no_keyring = true;
    assert!(open.write("a", &Secret::new("one")).is_err());
}
