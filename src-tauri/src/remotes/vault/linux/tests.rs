//! The calls as the Secret Service's specification has them, to a stand-in for it at the
//! other end of a socket. The desktop's own, and the session bus, are not asked.

use std::os::unix::net::UnixStream;
use std::sync::{Arc, Mutex};

use zbus::interface;
use zbus::object_server::SignalEmitter;
use zbus::zvariant::ObjectPath;

use super::*;

const COLLECTION: &str = "/org/freedesktop/secrets/collection/login";
const ITEM: &str = "/org/freedesktop/secrets/collection/login/1";
const PROMPT: &str = "/org/freedesktop/secrets/prompt/1";
const SESSION: &str = "/org/freedesktop/secrets/session/1";

/// The one item the stand-in can hold, and how it is.
#[derive(Default)]
struct State {
    item: Option<(HashMap<String, String>, Vec<u8>)>,
    locked: bool,
    /// The user dismisses its question.
    dismisses: bool,
    /// How often the user was asked.
    asked: usize,
    no_keyring: bool,
}

type Shared = Arc<Mutex<State>>;

fn path(text: &str) -> OwnedObjectPath {
    ObjectPath::try_from(text.to_owned()).unwrap().into()
}

struct Service(Shared);
struct Collection(Shared);
struct Item(Shared);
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
        path(if self.0.lock().unwrap().no_keyring {
            "/"
        } else {
            COLLECTION
        })
    }

    fn search_items(
        &self,
        wanted: HashMap<String, String>,
    ) -> (Vec<OwnedObjectPath>, Vec<OwnedObjectPath>) {
        let state = self.0.lock().unwrap();
        let found = state.item.as_ref().filter(|(has, _)| *has == wanted);
        let found: Vec<_> = found.map(|_| path(ITEM)).into_iter().collect();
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
        state.item = Some((attributes, secret.2));
        (path(ITEM), path("/"))
    }
}

#[interface(name = "org.freedesktop.Secret.Item")]
impl Item {
    // In parentheses twice: the one value this gives is a structure.
    fn get_secret(&self, session: OwnedObjectPath) -> (Sent,) {
        let state = self.0.lock().unwrap();
        assert!(!state.locked);
        let bytes = state.item.as_ref().unwrap().1.clone();
        ((session, vec![], bytes, "text/plain".to_owned()),)
    }

    fn delete(&self) -> OwnedObjectPath {
        self.0.lock().unwrap().item = None;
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
            Builder::async_io_unix_stream(there)
                .server(zbus::Guid::generate())
                .unwrap()
                .p2p()
                .serve_at(ROOT, Service(state.clone()))
                .unwrap()
                .serve_at(COLLECTION, Collection(state.clone()))
                .unwrap()
                .serve_at(ITEM, Item(state.clone()))
                .unwrap()
                .serve_at(PROMPT, Prompt(state))
                .unwrap()
                .build()
                .unwrap()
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
    assert!(state.lock().unwrap().item.is_none());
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
    assert!(state.lock().unwrap().item.is_some());
}

#[test]
fn a_store_without_a_keyring_is_closed() {
    let (open, state, _service) = open();
    state.lock().unwrap().no_keyring = true;
    assert!(open.write("a", &Secret::new("one")).is_err());
}
