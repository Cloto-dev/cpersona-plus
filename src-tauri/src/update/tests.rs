use std::cell::{Cell, RefCell};
use std::collections::VecDeque;

use serde_json::json;

use super::*;

const OWN: &str = "1.0.0";
const NEW: &str = "1.0.1";
/// When the tests begin, by the clock.
const START: u64 = 1_800_000_000;

/// How the plugin's swap ends.
#[derive(Clone, Copy, PartialEq)]
enum Swap {
    /// As on macOS and Linux.
    Done,
    Fails,
    /// As on Windows, where the installer could not be started.
    FailsAfterTheEnd,
}

type Meanwhile = Box<dyn Fn(&Fake)>;

/// An app that notes what it does, with nothing to ask and nothing to replace. What a version is
/// fetched by is its name.
struct Fake {
    folder: PathBuf,
    updates: Updates<String>,
    own: Cell<&'static str>,
    time: Cell<u64>,
    is_set_up: Cell<bool>,
    /// What is under way, and after each wait in turn. The last stays.
    work: RefCell<VecDeque<Vec<Work>>>,
    /// The version the next looks find, and what goes on beside them.
    finds: Cell<Result<Option<&'static str>, Reason>>,
    /// Whether what is found is for this system.
    fits: Cell<bool>,
    looks: RefCell<Option<Meanwhile>>,
    /// What goes on beside the next wait.
    waits: RefCell<Option<Meanwhile>>,
    /// How much of a file there is in turn, each after a pause.
    comes: RefCell<Vec<(u64, Duration)>>,
    fetches: Cell<Result<(), Reason>>,
    swaps: Cell<Swap>,
    did: RefCell<Vec<String>>,
    told: RefCell<Vec<State>>,
    /// What was begun beside the rest, which [`Fake::go_on`] does.
    begun: RefCell<VecDeque<fn(&Fake)>>,
}

impl Fake {
    fn at(name: &str, place: Place) -> Fake {
        let name = format!("cpp-update-{name}-{}", std::process::id());
        let folder = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&folder);
        Fake {
            folder,
            updates: Updates::new(place, None),
            own: Cell::new(OWN),
            time: Cell::new(START),
            is_set_up: Cell::new(true),
            work: RefCell::new([vec![]].into()),
            finds: Cell::new(Ok(None)),
            fits: Cell::new(true),
            looks: RefCell::default(),
            waits: RefCell::default(),
            comes: RefCell::new(vec![(3, Duration::ZERO)]),
            fetches: Cell::new(Ok(())),
            swaps: Cell::new(Swap::Done),
            did: RefCell::default(),
            told: RefCell::default(),
            begun: RefCell::default(),
        }
    }

    fn new(name: &str) -> Fake {
        Fake::at(name, Place::Ok)
    }

    /// One that has found `NEW`, and has forgotten how.
    fn offering(name: &str) -> Fake {
        let app = Fake::new(name);
        app.finds.set(Ok(Some(NEW)));
        look(&app, By::User);
        assert_eq!(app.stage(), available(NEW, &[]));
        app.did.take();
        app.told.take();
        app
    }

    /// The app is started again, as `own`, with what the one before has left on the disk.
    fn starts(&mut self, own: &'static str) -> Option<After> {
        self.own.set(own);
        self.did.take();
        self.updates = Updates::new(Place::Ok, None);
        recall(self);
        HandOver::take(&self.left(), own)
    }

    fn left(&self) -> PathBuf {
        HandOver::beside(&self.settings().unwrap())
    }

    fn stage(&self) -> Stage {
        state(self).stage
    }

    fn did(&self) -> Vec<String> {
        self.did.take()
    }

    fn told(&self) -> Vec<Stage> {
        self.told
            .take()
            .into_iter()
            .map(|told| told.stage)
            .collect()
    }

    fn works(&self, work: &[&[Work]]) {
        *self.work.borrow_mut() = work.iter().map(|work| work.to_vec()).collect();
    }

    fn go_on(&self) {
        loop {
            let begun = self.begun.borrow_mut().pop_front();
            match begun {
                Some(work) => work(self),
                None => return,
            }
        }
    }

    fn passes(&self, seconds: u64) {
        self.time.set(self.time.get() + seconds);
    }

    /// Whether the app looks by itself now.
    fn looks_by_itself(&self) -> bool {
        self.did.take();
        look_if_due(self);
        self.did() == ["look"]
    }

    fn note(&self, what: &str) {
        self.did.borrow_mut().push(what.to_owned());
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.folder);
    }
}

impl System for Fake {
    type Found = String;

    fn updates(&self) -> &Updates<String> {
        &self.updates
    }
    fn own(&self) -> String {
        self.own.get().into()
    }
    fn time(&self) -> u64 {
        self.time.get()
    }
    fn settings(&self) -> Result<PathBuf, String> {
        Ok(self.folder.join("data").join("settings.json"))
    }
    fn is_set_up(&self) -> bool {
        self.is_set_up.get()
    }
    fn under_way(&self) -> Vec<Work> {
        self.work.borrow()[0].clone()
    }
    fn look(&self) -> Result<Option<Value>, Reason> {
        self.note("look");
        if let Some(meanwhile) = self.looks.take() {
            meanwhile(self);
        }
        let found = self.finds.get()?;
        Ok(found.map(|version| json!({"version": version})))
    }
    fn read(&self, document: &Value) -> Result<Option<Newer<String>>, Reason> {
        let version = document["version"].as_str().ok_or(Reason::Answer)?;
        let [new, own] = [version, self.own.get()].map(|v| semver::Version::parse(v).unwrap());
        let version = version.to_owned();
        Ok((new > own).then(|| match self.fits.get() {
            true => Newer::Fit(Offer {
                by: format!("the file of {version}"),
                version,
            }),
            false => Newer::Unfit(version),
        }))
    }
    fn fetch(
        &self,
        found: &String,
        told: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<Vec<u8>, Reason> {
        self.note(&format!("fetch {found}"));
        for (done, after) in self.comes.borrow().iter() {
            thread::sleep(*after);
            told(*done, Some(9));
        }
        self.fetches.get().map(|()| found.clone().into_bytes())
    }
    fn swap(&self, found: &String, new: &[u8]) -> Result<(), Reason> {
        assert_eq!(found.as_bytes(), new);
        assert!(self.updates.swaps.load(Ordering::SeqCst));
        // The next start has to find it, however this one ends.
        let left = fs::read_to_string(self.left()).unwrap();
        self.note(&format!("swap {left}"));
        match self.swaps.get() {
            Swap::Done => Ok(()),
            Swap::Fails => Err(Reason::Space),
            Swap::FailsAfterTheEnd => {
                leave(self);
                Err(Reason::Other)
            }
        }
    }
    fn tell(&self, state: State) {
        self.told.borrow_mut().push(state);
    }
    fn offers_another(&self) {
        self.note("draw the menu");
    }
    fn aside(&self, work: fn(&Self)) {
        self.begun.borrow_mut().push_back(work);
    }
    fn wait(&self) {
        if let Some(meanwhile) = self.waits.take() {
            meanwhile(self);
        }
        let mut work = self.work.borrow_mut();
        if work.len() > 1 {
            work.pop_front();
        }
    }
    fn end(&self) {
        // The app's end waits for a swap, and here the swap waits for that.
        assert!(!self.updates.swaps.load(Ordering::SeqCst));
        self.note("end");
    }
    fn restart(&self) {
        self.note("restart");
    }
}

fn available(version: &str, waits: &[Work]) -> Stage {
    Stage::Available {
        version: version.into(),
        waits: waits.to_vec(),
    }
}

fn waiting(waits: &[Work]) -> Stage {
    Stage::Waiting {
        version: NEW.into(),
        waits: waits.to_vec(),
    }
}

fn downloading(done: u64, total: Option<u64>) -> Stage {
    Stage::Downloading {
        version: NEW.into(),
        done,
        total,
    }
}

fn failed(version: Option<&str>, reason: Reason) -> Stage {
    Stage::Failed {
        version: version.map(str::to_owned),
        reason,
    }
}

fn installing() -> Stage {
    Stage::Installing {
        version: NEW.into(),
    }
}

const SWAP: &str = r#"swap {"from":"1.0.0","to":"1.0.1"}"#;

#[test]
fn the_app_looks_by_itself_once_a_day_whenever_it_is_started() {
    let mut app = Fake::new("daily");
    assert!(app.looks_by_itself());
    assert!(!app.looks_by_itself());
    app.passes(DAY - 1);
    assert!(!app.looks_by_itself());
    app.starts(OWN);
    assert!(!app.looks_by_itself(), "it was only started again");
    app.passes(1);
    assert!(app.looks_by_itself());
    // One the user asked for counts as well.
    app.passes(DAY - 1);
    look(&app, By::User);
    app.passes(1);
    assert!(!app.looks_by_itself());
}

#[test]
fn the_app_looks_by_itself_only_where_that_is_on_and_cpersona_is_set_up() {
    let app = Fake::new("on");
    app.is_set_up.set(false);
    assert!(!app.looks_by_itself());
    app.is_set_up.set(true);
    turn(&app, false);
    assert!(!app.looks_by_itself());
    // The user can still ask.
    app.is_set_up.set(false);
    look(&app, By::User);
    assert_eq!(app.did(), ["look"]);
    app.passes(DAY);
    app.is_set_up.set(true);
    turn(&app, true);
    assert!(app.looks_by_itself());
    let told = app.told.take();
    let autos: Vec<bool> = told.iter().map(|told| told.auto).collect();
    assert_eq!(autos.first(), Some(&false));
    assert_eq!(autos.last(), Some(&true));
}

#[test]
fn a_look_that_failed_is_made_again_an_hour_later() {
    let app = Fake::new("again");
    app.finds.set(Err(Reason::Offline));
    // One the user asked for takes nothing from the app's own.
    look(&app, By::User);
    assert!(app.looks_by_itself());
    app.passes(HOUR - 1);
    assert!(!app.looks_by_itself());
    app.passes(1);
    assert!(app.looks_by_itself());
    app.passes(HOUR);
    app.finds.set(Ok(None));
    assert!(app.looks_by_itself());
    app.passes(HOUR);
    assert!(!app.looks_by_itself());
}

#[test]
fn a_clock_that_was_set_back_does_not_end_the_looks() {
    // After one that succeeded, and after one that failed.
    for finds in [Ok(None), Err(Reason::Offline)] {
        let app = Fake::new("clock");
        app.finds.set(finds);
        app.passes(1000 * DAY);
        assert!(app.looks_by_itself());
        app.time.set(START);
        assert!(app.looks_by_itself());
        assert_eq!(state(&app).stale_days, 0);
        // And from then on as ever.
        assert!(!app.looks_by_itself());
        app.passes(DAY);
        assert!(app.looks_by_itself());
        assert_eq!(state(&app).stale_days, u64::from(finds.is_err()));
    }
}

#[test]
fn where_the_settings_cannot_be_kept_the_app_does_not_ask_all_the_time() {
    let app = Fake::new("unkept");
    // A file where the settings' folder would be.
    fs::create_dir_all(&app.folder).unwrap();
    fs::write(app.folder.join("data"), b"").unwrap();
    assert!(app.looks_by_itself());
    app.passes(HOUR - 1);
    assert!(!app.looks_by_itself());
}

#[test]
fn the_page_is_told_since_how_many_days_the_app_asks_in_vain() {
    let app = Fake::new("stale");
    let days = || state(&app).stale_days;
    assert!(app.looks_by_itself());
    let checked_at = Some(START);
    app.finds.set(Err(Reason::Offline));
    // The user sees by themselves that this one failed.
    look(&app, By::User);
    app.passes(DAY);
    assert_eq!(days(), 0);
    assert!(app.looks_by_itself());
    for (passes, told) in [(DAY - 1, 0), (1, 1), (DAY - 1, 1), (2 * DAY, 3)] {
        app.passes(passes);
        assert_eq!(app.looks_by_itself(), passes >= HOUR);
        assert_eq!((days(), state(&app).checked_at), (told, checked_at));
    }
    // It does not try while it is turned off, and begins anew after that.
    turn(&app, false);
    assert_eq!(days(), 0);
    turn(&app, true);
    assert_eq!(days(), 0);
    app.passes(HOUR);
    assert!(app.looks_by_itself());
    app.passes(DAY);
    assert_eq!(days(), 1);
    // Nor when it was turned off while it tried.
    *app.looks.borrow_mut() = Some(Box::new(|app| turn(app, false)));
    assert!(app.looks_by_itself());
    app.passes(DAY);
    assert_eq!(days(), 0);
    // One that succeeds ends it, whoever asked.
    turn(&app, true);
    assert!(app.looks_by_itself());
    app.passes(DAY);
    assert_eq!(days(), 1);
    app.finds.set(Ok(None));
    look(&app, By::User);
    let now = state(&app);
    assert_eq!((now.stale_days, now.checked_at), (0, Some(app.time())));
}

#[test]
fn a_look_tells_what_it_found() {
    for (finds, told) in [
        (Ok(None), Stage::Idle),
        (Ok(Some(NEW)), available(NEW, &[])),
        (Err(Reason::Answer), failed(None, Reason::Answer)),
    ] {
        let app = Fake::new("found");
        app.finds.set(finds);
        look(&app, By::User);
        assert_eq!(app.told(), [Stage::Checking, told]);
        // The last that is told has the time of this look.
        look(&app, By::User);
        let time = finds.is_ok().then_some(START);
        assert_eq!(app.told.take().last().unwrap().checked_at, time);
    }
}

#[test]
fn what_a_look_found_is_offered_after_a_new_start_too_without_another_look() {
    let mut app = Fake::offering("left");
    app.starts(OWN);
    assert_eq!(app.told().last(), Some(&available(NEW, &[])));
    assert_eq!(app.did(), ["draw the menu"]);
    assert_eq!(state(&app).checked_at, Some(START));
    assert!(!app.looks_by_itself());
    press(&app);
    app.go_on();
    assert_eq!(app.did().last().unwrap(), "restart");
    // Once it has gone in, or a later one by hand, there is none.
    for own in [NEW, "1.0.2"] {
        app.starts(own);
        let now = state(&app);
        assert_eq!((now.stage, now.checked_at), (Stage::Idle, Some(START)));
    }
    // Nor once a look has found that there is none.
    app.starts(OWN);
    app.finds.set(Ok(None));
    look(&app, By::User);
    app.starts(OWN);
    assert_eq!(app.stage(), Stage::Idle);
}

/// It would else be told to be the newest for as long as the next look is not due.
#[test]
fn what_was_found_and_cannot_be_read_any_more_is_looked_for_again() {
    let mut app = Fake::new("unread");
    let file = app.settings().unwrap();
    let found = json!({"newest": NEW});
    general::check_succeeded(&file, START, Some(&found)).unwrap();
    app.starts(OWN);
    let now = state(&app);
    assert_eq!((now.stage, now.checked_at), (Stage::Idle, None));
    assert!(app.looks_by_itself());
}

#[test]
fn a_version_that_this_system_cannot_take_is_told_and_not_offered() {
    let mut app = Fake::offering("unfit");
    app.fits.set(false);
    app.finds.set(Ok(Some("1.1.0")));
    let told = |app: &Fake| {
        let now = state(app);
        (now.stage, now.unfit)
    };
    let unfit = (Stage::Idle, Some("1.1.0".to_owned()));
    look(&app, By::User);
    assert_eq!(told(&app), unfit);
    press(&app);
    assert_eq!(told(&app), unfit);
    app.starts(OWN);
    assert_eq!(told(&app), unfit);
    // The system was updated since.
    app.fits.set(true);
    app.starts(OWN);
    assert_eq!(told(&app), (available("1.1.0", &[]), None));
    app.fits.set(false);
    look(&app, By::User);
    app.finds.set(Ok(None));
    look(&app, By::User);
    assert_eq!(told(&app), (Stage::Idle, None));
}

/// It goes on failing for as long as the computer is not on a network.
#[test]
fn what_fails_unasked_is_told_only_by_how_long_it_goes_on() {
    let app = Fake::new("quiet");
    app.finds.set(Err(Reason::Offline));
    assert!(app.looks_by_itself());
    assert_eq!(app.told(), [Stage::Checking, Stage::Idle]);
    // Nor does it take away what the user was told of their own.
    look(&app, By::User);
    app.passes(HOUR);
    assert!(app.looks_by_itself());
    assert_eq!(app.stage(), failed(None, Reason::Offline));
}

#[test]
fn the_user_who_asks_while_the_app_does_is_told_what_came_of_it() {
    let app = Fake::new("joined");
    app.finds.set(Err(Reason::Offline));
    *app.looks.borrow_mut() = Some(Box::new(|app| look(app, By::User)));
    assert!(app.looks_by_itself(), "it is asked once");
    assert_eq!(app.told(), [Stage::Checking, failed(None, Reason::Offline)]);
    // It was one the app made by itself all the same.
    app.passes(DAY);
    assert_eq!(state(&app).stale_days, 1);
}

#[test]
fn an_offer_stands_while_the_app_looks_again() {
    let app = Fake::offering("stands");
    app.passes(DAY);
    // The user can agree to it all the while.
    *app.looks.borrow_mut() = Some(Box::new(|app| {
        assert_eq!(app.stage(), available(NEW, &[]));
    }));
    app.finds.set(Err(Reason::Offline));
    assert!(app.looks_by_itself());
    assert_eq!(app.stage(), available(NEW, &[]));
    look(&app, By::User);
    assert_eq!(app.stage(), failed(Some(NEW), Reason::Offline));
    app.finds.set(Ok(Some(NEW)));
    look(&app, By::User);
    assert_eq!(app.stage(), available(NEW, &[]));
    assert!(!app.told().contains(&Stage::Checking));
    // There is another one now, and then none, as it was withdrawn.
    app.finds.set(Ok(Some("1.0.2")));
    look(&app, By::User);
    assert_eq!(app.stage(), available("1.0.2", &[]));
    app.finds.set(Ok(None));
    look(&app, By::User);
    assert_eq!(app.stage(), Stage::Idle);
    press(&app);
    assert_eq!(app.stage(), Stage::Idle);
}

#[test]
fn the_menu_is_drawn_anew_only_for_another_offer() {
    let app = Fake::new("menu");
    let draws = |app: &Fake| {
        let did = app.did();
        did.iter().filter(|did| *did == "draw the menu").count()
    };
    look(&app, By::User);
    assert_eq!(draws(&app), 0);
    app.finds.set(Ok(Some(NEW)));
    look(&app, By::User);
    assert_eq!(draws(&app), 1);
    look(&app, By::User);
    assert_eq!(draws(&app), 0);
    // It is no offer any more once the user has agreed, and is one again when that failed.
    app.fetches.set(Err(Reason::Offline));
    press(&app);
    assert_eq!(draws(&app), 1);
    app.go_on();
    assert_eq!(draws(&app), 1);
}

#[test]
fn an_update_the_user_agreed_to_is_fetched_and_put_in_place() {
    let mut app = Fake::offering("goes");
    press(&app);
    assert_eq!(app.told(), [downloading(0, None)]);
    app.go_on();
    assert_eq!(app.told(), [downloading(3, Some(9)), installing()]);
    let did = app.did();
    assert_eq!(
        did,
        ["draw the menu", "fetch the file of 1.0.1", SWAP, "restart"]
    );
    assert!(!app.updates.swaps.load(Ordering::SeqCst));
    // The new one tells of it once.
    let went_in = After {
        to: NEW.into(),
        went_in: true,
    };
    assert_eq!(app.starts(NEW), Some(went_in));
    assert_eq!(app.starts(NEW), None);
}

#[test]
fn nothing_is_fetched_that_is_not_offered_or_cannot_go_in() {
    let app = Fake::new("none");
    press(&app);
    assert_eq!((app.stage(), app.told().len()), (Stage::Idle, 0));
    for place in [Place::ReadOnly, Place::Development] {
        let app = Fake::at("place", place);
        app.finds.set(Ok(Some(NEW)));
        look(&app, By::User);
        let stage = app.stage();
        // It is told of all the same, as the user can fetch it by hand.
        let is_offered = place == Place::ReadOnly;
        assert_eq!(stage == available(NEW, &[]), is_offered);
        app.did();
        press(&app);
        app.go_on();
        assert_eq!((app.stage(), app.did().len()), (stage, 0), "{place:?}");
    }
    // Nor twice.
    let app = Fake::offering("twice");
    press(&app);
    press(&app);
    app.go_on();
    press(&app);
    app.go_on();
    let did = app.did();
    assert_eq!(did.iter().filter(|did| did.starts_with("fetch")).count(), 1);
}

#[test]
fn a_build_with_nothing_to_ask_never_asks() {
    let app = Fake::at("development", Place::Development);
    look(&app, By::User);
    look(&app, By::App);
    assert_eq!((app.did().len(), app.told().len()), (0, 0));
}

#[test]
fn an_update_does_not_begin_while_something_is_under_way() {
    let app = Fake::offering("busy");
    let (both, draft) = ([Work::Setup, Work::Draft], [Work::Draft]);
    app.works(&[&both, &both, &draft, &[]]);
    press(&app);
    // A second time does no more than the first.
    press(&app);
    assert_eq!(app.begun.borrow().len(), 1);
    app.go_on();
    let told = app.told();
    let again = available(NEW, &both);
    assert_eq!(
        told,
        [
            again.clone(),
            again,
            available(NEW, &draft),
            available(NEW, &[])
        ]
    );
    assert_eq!(app.did().len(), 0, "it does not begin by itself");
    press(&app);
    app.go_on();
    assert_eq!(app.did().last().unwrap(), "restart");
}

#[test]
fn what_a_press_waits_for_is_followed_only_while_that_is_what_is_shown() {
    let app = Fake::offering("followed");
    app.works(&[&[Work::Model]]);
    press(&app);
    // The same is found again.
    look(&app, By::User);
    assert_eq!(app.stage(), available(NEW, &[Work::Model]));
    app.finds.set(Ok(None));
    look(&app, By::User);
    app.go_on();
    assert_eq!(app.stage(), Stage::Idle);
}

#[test]
fn an_update_that_is_there_waits_for_what_was_begun_meanwhile() {
    let app = Fake::offering("waits");
    press(&app);
    app.told();
    let (first, then) = ([Work::Memory, Work::Service], [Work::Service]);
    app.works(&[&first, &first, &then, &[]]);
    app.go_on();
    assert_eq!(
        app.told(),
        [
            downloading(3, Some(9)),
            waiting(&first),
            waiting(&then),
            installing()
        ]
    );
    // Fetched once, and put in place without being asked again.
    let did = app.did();
    assert_eq!(did[1..], ["fetch the file of 1.0.1", SWAP, "restart"]);
}

#[test]
fn a_look_does_not_disturb_an_update_that_goes_on() {
    // One that was begun before the user agreed finds another version.
    let app = Fake::offering("meanwhile");
    app.passes(DAY);
    app.finds.set(Ok(Some("1.0.2")));
    *app.looks.borrow_mut() = Some(Box::new(press));
    look(&app, By::App);
    assert_eq!(app.stage(), downloading(0, None));
    assert_eq!(state(&app).checked_at, Some(START + DAY));
    // And none is begun while it goes on.
    app.did();
    look(&app, By::User);
    look(&app, By::App);
    // Nor while it waits for other work, with the file there.
    app.passes(DAY);
    app.works(&[&[Work::Model], &[]]);
    *app.waits.borrow_mut() = Some(Box::new(|app| {
        look(app, By::User);
        look(app, By::App);
        assert_eq!(app.stage(), waiting(&[Work::Model]));
        press(app);
    }));
    app.go_on();
    assert_eq!(app.did(), ["fetch the file of 1.0.1", SWAP, "restart"]);
}

#[test]
fn an_update_that_was_not_fetched_can_be_tried_again() {
    let app = Fake::offering("refetched");
    for reason in [Reason::Offline, Reason::Signature] {
        app.fetches.set(Err(reason));
        press(&app);
        app.go_on();
        assert_eq!(app.stage(), failed(Some(NEW), reason));
        assert!(!app.left().exists());
        assert!(!app.did().iter().any(|did| did.starts_with("swap")));
    }
    app.fetches.set(Ok(()));
    press(&app);
    app.go_on();
    assert_eq!(app.did().last().unwrap(), "restart");
}

#[test]
fn an_update_that_did_not_go_in_leaves_the_app_as_it_was() {
    let mut app = Fake::offering("unchanged");
    app.swaps.set(Swap::Fails);
    press(&app);
    app.go_on();
    assert_eq!(app.stage(), failed(Some(NEW), Reason::Space));
    let did = app.did();
    assert!(!did.contains(&"restart".into()) && !did.contains(&"end".into()));
    assert!(!app.updates.swaps.load(Ordering::SeqCst));
    // The user was told of it, and is not once more.
    assert_eq!(app.starts(OWN), None);
}

/// It has neither a window nor an icon any more.
#[test]
fn an_app_that_ended_its_work_for_an_installer_that_did_not_start_starts_again() {
    let mut app = Fake::offering("windows");
    app.swaps.set(Swap::FailsAfterTheEnd);
    press(&app);
    app.go_on();
    assert_eq!(app.did()[2..], [SWAP, "end", "restart"]);
    let after = After {
        to: NEW.into(),
        went_in: false,
    };
    assert_eq!(app.starts(OWN), Some(after));
    assert_eq!(app.starts(OWN), None);
}

#[test]
fn an_update_the_next_start_could_not_tell_of_does_not_go_in() {
    let app = Fake::offering("untold");
    fs::remove_dir_all(app.folder.join("data")).unwrap();
    fs::write(app.folder.join("data"), b"").unwrap();
    press(&app);
    app.go_on();
    assert_eq!(app.stage(), failed(Some(NEW), Reason::Write));
    assert!(!app.did().iter().any(|did| did.starts_with("swap")));
}

#[test]
fn what_was_left_for_another_version_or_cannot_be_read_says_nothing() {
    let mut app = Fake::new("left");
    let left = app.left();
    fs::create_dir_all(left.parent().unwrap()).unwrap();
    let whole = r#"{"from": "1.0.0", "to": "1.0.1", "more": [1]}"#;
    for (text, own, went_in) in [
        (whole, NEW, Some(true)),
        (whole, OWN, Some(false)),
        // It was installed by hand since.
        (whole, "1.0.2", None),
        (r#"{"from": "1.0.0"}"#, OWN, None),
        ("", OWN, None),
    ] {
        fs::write(&left, text).unwrap();
        let after = app.starts(own);
        assert_eq!(after.map(|after| after.went_in), went_in, "{text} {own}");
        assert!(!left.exists());
    }
}

#[test]
fn the_end_of_the_app_waits_for_a_swap_but_not_for_good() {
    let updates = Updates::<()>::new(Place::Ok, None);
    let waits = |limit| {
        let began = Instant::now();
        end_swaps(&updates, began + limit);
        began.elapsed()
    };
    let long = Duration::from_secs(20);
    assert!(waits(long) < Duration::from_secs(5));
    updates.swaps.store(true, Ordering::SeqCst);
    let short = Duration::from_millis(60);
    assert!(waits(short) >= short);
    thread::scope(|scope| {
        scope.spawn(|| {
            thread::sleep(short);
            updates.swaps.store(false, Ordering::SeqCst);
        });
        assert!((short / 2..long).contains(&waits(long)));
    });
}

/// The end of the app ends what the update waits for, and can take a while after that.
#[test]
fn an_app_that_ends_is_not_replaced_any_more() {
    let app = Fake::offering("quits");
    press(&app);
    app.works(&[&[Work::Model], &[]]);
    *app.waits.borrow_mut() = Some(Box::new(|app| {
        assert_eq!(app.stage(), waiting(&[Work::Model]));
        end_swaps(&app.updates, Instant::now());
    }));
    app.go_on();
    assert_eq!(app.did()[1..], ["fetch the file of 1.0.1"]);
    // The end does not wait for it, and the next start is told of none.
    assert!(!app.updates.swaps.load(Ordering::SeqCst));
    assert!(!app.left().exists());
}

#[test]
fn the_page_is_told_of_a_download_some_ten_times_a_second_at_most() {
    let app = Fake::offering("often");
    let at_once = Duration::ZERO;
    let mut comes: Vec<_> = (1..=5).map(|done| (done, at_once)).collect();
    comes.extend([(6, TELL_EVERY), (7, at_once)]);
    *app.comes.borrow_mut() = comes;
    press(&app);
    app.told();
    app.go_on();
    let told = [1, 6].map(|done| downloading(done, Some(9)));
    assert_eq!(app.told(), [&told[..], &[installing()]].concat());
}

/// What the app itself does cannot be run in a test, as it would end the test or need the
/// computer's proxy.
#[test]
fn the_app_does_its_part_by_these_lines() {
    let of_it = [include_str!("../update.rs"), include_str!("plugin.rs")];
    let lines = of_it.iter().flat_map(|source| source.lines());
    let lines = lines.map(str::trim_start);
    let code: String = lines
        .filter(|line| !line.starts_with("//"))
        .flat_map(str::split_whitespace)
        .collect();
    for does in [
        // Through the proxy that all else takes.
        "letreaching=plugin::reaching(net::system_proxy);\
         plugin::Reader::new(app,reaching,move||leave(&ended))",
        "fnlook(&self)->Result<Option<Value>,Reason>{reader(self)?.look()}",
        "->Result<Option<Newer<Update>>,Reason>{reader(self)?.read(document)}",
        // What the user asks for is told them, also where it fails.
        "with(app,|app|look(app,By::User)).await",
        "letplace=Place::of(plugin::add(app),place::can_be_replaced(app));",
        // Only Windows' plugin does this, and only a server that is silent from the first on
        // has a connection take long.
        ".configure_client(reaching).on_before_exit(leave).build()",
        ".connect_timeout(CONNECT_LIMIT)",
        // Its own work first, and then what the plugin would else have done.
        "fnend(&self){crate::end(self);self.cleanup_before_exit();}",
        // `restart` alone would hold up the thread that asks, or leave the app's end out.
        "fnrestart(&self){ifself.updates().left.load(Ordering::SeqCst){\
         tauri::process::restart(&self.env());}self.request_restart();}",
        "fnunder_way(&self)->Vec<Work>{crate::under_way(self)}",
        // Never while the first setup is still to come.
        "provision::launcher(self).is_ok_and(|(launcher,_)|launcher.exists())",
        // What the one before has left opens the window, and is told once.
        "letafter=left.ok().flatten();letopens=after.is_some();\
         app.manage(Updates::<Update>::new(place,after));",
        "app.updates().after.lock().unwrap().take()",
        "app.state::<AtWork>().set(Work::Draft,held);",
        "app.state::<AtWork>().set(Work::Setup,held);",
        "let_=self.emit(EVENT,state);",
        "ifplace!=Place::Development{recall(app);letapp=app.clone();thread::spawn(move||{\
         loop{look_if_due(&app);thread::sleep(LOOK_EVERY);}});}",
    ] {
        assert_eq!(code.matches(does).count(), 1, "{does}");
    }
}

/// The names the page's types have.
#[test]
fn what_the_page_is_told_has_the_form_it_knows() {
    assert_eq!(EVENT, "update");
    let app = Fake::new("form");
    let told = serde_json::to_value(state(&app)).unwrap();
    assert_eq!(
        told,
        json!({
            "own": "1.0.0", "auto": true, "checked_at": null, "unfit": null, "stale_days": 0,
            "place": "ok", "stage": {"kind": "idle"},
        })
    );
    look(&app, By::User);
    let checked_at = serde_json::to_value(state(&app)).unwrap()["checked_at"].take();
    assert_eq!(checked_at, json!(START));
    let all = [
        Work::Setup,
        Work::Model,
        Work::Embeddings,
        Work::Settings,
        Work::SignIn,
        Work::Service,
        Work::Memory,
        Work::Draft,
    ];
    let names = json!([
        "setup",
        "model",
        "embeddings",
        "settings",
        "sign_in",
        "service",
        "memory",
        "draft"
    ]);
    for (stage, expected) in [
        (Stage::Checking, json!({"kind": "checking"})),
        (
            available(NEW, &all),
            json!({"kind": "available", "version": NEW, "waits": names}),
        ),
        (
            downloading(0, None),
            json!({"kind": "downloading", "version": NEW, "done": 0, "total": null}),
        ),
        (
            waiting(&[]),
            json!({"kind": "waiting", "version": NEW, "waits": []}),
        ),
        (installing(), json!({"kind": "installing", "version": NEW})),
        (
            failed(None, Reason::Offline),
            json!({"kind": "failed", "version": null, "reason": "offline"}),
        ),
    ] {
        assert_eq!(serde_json::to_value(stage).unwrap(), expected);
    }
    use Reason::*;
    let reasons = [Offline, Answer, Signature, Space, Write, Other];
    assert_eq!(
        serde_json::to_value(reasons).unwrap(),
        json!(["offline", "answer", "signature", "space", "write", "other"])
    );
    let places = [Place::Ok, Place::ReadOnly, Place::Development];
    assert_eq!(
        serde_json::to_value(places).unwrap(),
        json!(["ok", "read_only", "development"])
    );
    let after = After {
        to: NEW.into(),
        went_in: true,
    };
    assert_eq!(
        serde_json::to_value(after).unwrap(),
        json!({"to": "1.0.1", "went_in": true})
    );
}

#[test]
fn nothing_is_begun_that_the_new_start_would_cut_off() {
    // Any command, by its name alone.
    let does = |invoke: Invoke<tauri::test::MockRuntime>| {
        invoke.resolver.resolve(());
        true
    };
    let app = tauri::test::mock_builder()
        .manage(Updates::<Update>::new(Place::Ok, None))
        .invoke_handler(keeps_back(does))
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let page = tauri::WebviewWindowBuilder::new(&app, "main", Default::default());
    let page = page.build().unwrap();
    // What tells whether the command was done.
    let asks = |command: &str| {
        let request = tauri::webview::InvokeRequest {
            cmd: command.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: match cfg!(windows) {
                true => "http://tauri.localhost".parse().unwrap(),
                false => "tauri://localhost".parse().unwrap(),
            },
            body: tauri::ipc::InvokeBody::default(),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        };
        let (tell, told) = std::sync::mpsc::channel();
        let page: &tauri::Webview<_> = page.as_ref();
        page.clone()
            .on_message(request, Box::new(move |_, _, _, _, _| _ = tell.send(())));
        move |wait: u64| told.recv_timeout(Duration::from_millis(wait)).is_ok()
    };
    let is_at = |stage| app.state::<Updates<Update>>().now().stage = stage;
    is_at(waiting(&[Work::Setup]));
    assert!(asks("connect_app")(5000), "the update still waits for it");
    is_at(installing());
    let kept = [
        "connect_app",
        "disconnect_app",
        "switch_app",
        "undo_switch",
        "provision_run",
        "embedding_install",
    ];
    let kept = kept.map(|command| (command, asks(command)));
    assert!(asks("update_state")(5000), "it changes nothing");
    for (command, is_done) in &kept {
        assert!(!is_done(60), "{command}");
    }
    // The user has the app they had, and what they asked it for.
    is_at(failed(Some(NEW), Reason::Write));
    for (command, is_done) in &kept {
        assert!(is_done(5000), "{command}");
    }
}

#[test]
fn the_commands_that_are_kept_back_are_the_pages() {
    let source = include_str!("../lib.rs");
    let all = source.split_once("(update::keeps_back(tauri::generate_handler![");
    let (all, _) = all.unwrap().1.split_once(']').unwrap();
    let all: Vec<_> = all.split(',').map(str::trim).collect();
    for command in BEGIN {
        let is_it = |one: &&str| one.rsplit("::").next() == Some(command);
        assert!(all.iter().any(is_it), "{command}");
    }
}
