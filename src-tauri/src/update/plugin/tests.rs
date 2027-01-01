//! The plugin itself, asked by an app without a window. The servers are on this computer, and
//! the key is made for each test and goes with it.

use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread;
use std::time::Instant;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use ring::rand::SystemRandom;
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::json;
use tauri::App;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
use ureq::ProxyProtocol;

use super::*;
use crate::remotes::net;
use crate::remotes::standin::{Authority, Reply, Site};

/// Larger than what one read takes, as a real one is: it comes in several pieces however
/// fast it is sent.
const FILE: &str = match std::str::from_utf8(&[b'a'; 300_000]) {
    Ok(text) => text,
    Err(_) => "",
};

/// A key as the plugin knows one. No other is ever used here.
struct Key(Ed25519KeyPair);

impl Key {
    fn new() -> Key {
        let made = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Key(Ed25519KeyPair::from_pkcs8(made.as_ref()).unwrap())
    }

    /// `bytes` as minisign has them in a line, by the key of this number.
    fn line(bytes: &[u8]) -> String {
        BASE64_STANDARD.encode([&b"Ed"[..], b"a number", bytes].concat())
    }

    fn public(&self) -> String {
        let key = Self::line(self.0.public_key().as_ref());
        BASE64_STANDARD.encode(format!("untrusted comment: a key\n{key}\n"))
    }

    /// The signature of `file`, which says `told` of it.
    fn sign(&self, file: &[u8], told: &str) -> String {
        let signature = self.0.sign(file);
        let signature = signature.as_ref();
        let all = self.0.sign(&[signature, told.as_bytes()].concat());
        let (signature, all) = (Self::line(signature), BASE64_STANDARD.encode(all));
        BASE64_STANDARD.encode(format!(
            "untrusted comment: a signature\n{signature}\ntrusted comment: {told}\n{all}\n"
        ))
    }
}

/// What the document says of a file for every system, with `more` of its own.
fn document(version: &str, url: &str, signature: &str, more: &Value) -> Value {
    let mut all = json!({"version": version, "url": url, "signature": signature});
    let all_of = all.as_object_mut().unwrap();
    all_of.extend(more.as_object().unwrap().clone());
    all
}

fn app_of(own: &str, updater: Value) -> App<MockRuntime> {
    let mut context = mock_context(noop_assets());
    context.package_info_mut().version = own.parse().unwrap();
    let plugins = &mut context.config_mut().plugins.0;
    plugins.insert("updater".into(), updater);
    let app = mock_builder().build(context).unwrap();
    assert!(add(app.handle()));
    app
}

/// An app of the version `own` that asks `site`, and takes what `key` signed.
fn app(own: &str, site: &Site, key: &Key) -> App<MockRuntime> {
    let at = format!("{}/latest.json", site.url());
    app_of(own, json!({"endpoints": [at], "pubkey": key.public()}))
}

/// Requests as the app makes them, which trust the servers of `by` alone.
fn trusting(
    by: &Authority,
    proxy: Option<Proxy>,
) -> impl Fn(ClientBuilder) -> ClientBuilder + Send + Sync + 'static {
    let by = reqwest::Certificate::from_der(by.der()).unwrap();
    let reaching = reaching(move || proxy.clone());
    move |client| reaching(client).tls_certs_only([by.clone()])
}

/// What `app` finds, and what that says to it.
fn look(
    app: &App<MockRuntime>,
    reaching: impl Fn(ClientBuilder) -> ClientBuilder + Send + Sync + 'static,
) -> Result<Option<Newer<Update>>, Reason> {
    let reader = Reader::new(app.handle(), reaching, || {})?;
    match reader.look()? {
        Some(document) => reader.read(&document),
        None => Ok(None),
    }
}

fn offer(newer: Option<Newer<Update>>) -> Option<Offer<Update>> {
    match newer {
        Some(Newer::Fit(offer)) => Some(offer),
        Some(Newer::Unfit(_)) | None => None,
    }
}

fn look_from(app: &App<MockRuntime>, by: &Authority) -> Result<Option<Offer<Update>>, Reason> {
    look(app, trusting(by, None)).map(offer)
}

/// A server that answers for the document with what `says` makes of its own address, and with
/// the file for all else.
fn site(by: &Authority, says: impl Fn(&str) -> Reply + Send + Sync + 'static) -> Site {
    by.site(move |seen| match seen.path() {
        "/latest.json" => says(&format!("https://{}", seen.headers["host"])),
        _ => Reply::text(200, "application/octet-stream", FILE),
    })
}

/// The version an app of the version `own` finds, where the document names `version` and `more`,
/// and whether it is for this system.
fn finds(own: &str, version: &str, more: Value) -> Result<Option<(String, bool)>, Reason> {
    let (by, key) = (Authority::new(), Key::new());
    let signature = key.sign(FILE.as_bytes(), &format!("version:{version}"));
    let version = version.to_owned();
    let site = site(&by, move |at| {
        Reply::json(
            200,
            document(&version, &format!("{at}/app"), &signature, &more),
        )
    });
    let found = look(&app(own, &site, &key), trusting(&by, None))?;
    Ok(found.map(|newer| match newer {
        Newer::Fit(offer) => (offer.version, true),
        Newer::Unfit(version) => (version, false),
    }))
}

/// What comes of the file, where the document names 1.0.1 and has the signature `sign` makes.
fn fetches(sign: impl FnOnce(&Key) -> String) -> Result<Vec<u8>, Reason> {
    let (by, key) = (Authority::new(), Key::new());
    let signature = sign(&key);
    let site = site(&by, move |at| {
        let url = format!("{at}/app");
        Reply::json(200, document("1.0.1", &url, &signature, &json!({})))
    });
    let offer = look_from(&app("1.0.0", &site, &key), &by).unwrap().unwrap();
    fetch(&offer.by, &mut |_, _| {})
}

#[test]
fn a_newer_version_is_found_fetched_and_checked_and_little_is_told_for_it() {
    let (by, key) = (Authority::new(), Key::new());
    let signature = key.sign(FILE.as_bytes(), "timestamp:1\tfile:app\tversion:1.0.1");
    // Both are at another server, as an address that stays sends on to where they are now.
    let files = site(&by, move |at| {
        let url = format!("{at}/sent-on");
        Reply::json(200, document("1.0.1", &url, &signature, &json!({})))
    });
    let to = files.url();
    let first = by.site(move |_| Reply::none_but_to(&format!("{to}/latest.json")));
    let app = app("1.0.0", &first, &key);
    let offer = look_from(&app, &by).unwrap().unwrap();
    assert_eq!(offer.version, "1.0.1");
    let mut told = Vec::new();
    let file = fetch(&offer.by, &mut |done, total| told.push((done, total)));
    assert_eq!(file.unwrap(), FILE.as_bytes());
    let all = FILE.len() as u64;
    assert!(told.len() > 1, "it came at once");
    assert!(told.is_sorted_by(|(before, _), (after, _)| before < after));
    assert_eq!(told.last(), Some(&(all, Some(all))));

    let seen = [first.seen(), files.seen()].concat();
    assert_eq!(seen.len(), 3);
    for seen in seen {
        let mut names: Vec<&str> = seen.headers.keys().map(String::as_str).collect();
        names.sort_unstable();
        assert_eq!(names, ["accept", "host", "user-agent"], "{seen:?}");
        assert_eq!(seen.headers["user-agent"], "cpersona-plus");
        assert!(["/latest.json", "/sent-on"].contains(&&*seen.target));
    }
}

#[test]
fn only_a_newer_version_is_found() {
    for (own, version, is_newer) in [
        ("1.0.0", "1.0.1", true),
        ("1.0.0-beta.2", "1.0.0-beta.10", true),
        ("1.0.0-beta.2", "1.0.0", true),
        ("1.9.4", "1.14.0", true),
        ("1.0.0", "1.0.0", false),
        ("1.0.1", "1.0.0", false),
        ("1.0.0", "1.0.0-beta.3", false),
        // The same, built another time.
        ("1.0.0+1", "1.0.0+2", false),
    ] {
        let found = finds(own, version, json!({}));
        let expected = is_newer.then(|| (version.to_owned(), true));
        assert_eq!(found, Ok(expected), "{own} {version}");
    }
}

/// The app was built with a configuration that lets the plugin take an older one, and one that
/// does not name its version.
#[test]
fn no_configuration_has_the_app_take_an_older_version_or_one_signed_without_its_version() {
    let (by, key) = (Authority::new(), Key::new());
    let signature = key.sign(FILE.as_bytes(), "timestamp:1\tfile:app");
    let of = |version: &'static str, signature: String| {
        let site = site(&by, move |at| {
            let url = format!("{at}/app");
            Reply::json(200, document(version, &url, &signature, &json!({})))
        });
        let at = format!("{}/latest.json", site.url());
        let lax = json!({
            "endpoints": [at], "pubkey": key.public(),
            "allowDowngrades": true, "requireSignedVersion": false,
        });
        let found = look_from(&app_of("1.0.0", lax), &by).unwrap();
        found.map(|offer| fetch(&offer.by, &mut |_, _| {}))
    };
    assert_eq!(of("0.9.0", signature.clone()), None);
    assert_eq!(of("1.0.1", signature), Some(Err(Reason::Signature)));
}

#[test]
fn a_file_is_taken_only_with_the_signature_of_that_file_and_version() {
    let file = FILE.as_bytes();
    let taken = fetches(|key| key.sign(file, "version:1.0.1"));
    assert_eq!(taken.unwrap(), file);
    let others: [fn(&Key) -> String; 5] = [
        // An older file, said to be new.
        |key| key.sign(FILE.as_bytes(), "version:1.0.0"),
        |key| key.sign(FILE.as_bytes(), "file:app"),
        |key| key.sign(b"another", "version:1.0.1"),
        |_| Key::new().sign(FILE.as_bytes(), "version:1.0.1"),
        |_| "none".into(),
    ];
    for (i, sign) in others.into_iter().enumerate() {
        assert_eq!(fetches(sign), Err(Reason::Signature), "{i}");
    }
}

/// An app made up in `folder`, with the file an update replaces, and what a newer one comes as.
#[cfg(target_os = "macos")]
fn made_up(folder: &std::path::Path) -> (std::path::PathBuf, Vec<u8>) {
    let exe = "X.app/Contents/MacOS/x";
    for (at, is) in [("here", "old"), ("there", "new")] {
        let exe = folder.join(at).join(exe);
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(exe, is).unwrap();
    }
    let archive = folder.join("new.tar.gz");
    let mut tar = std::process::Command::new("/usr/bin/tar");
    // Without what macOS notes of each file, which it would put in as files of their own.
    tar.env("COPYFILE_DISABLE", "1");
    tar.arg("-czf").arg(&archive).arg("-C");
    let made = tar.arg(folder.join("there")).arg("X.app").status();
    assert!(made.unwrap().success());
    (
        folder.join("here").join(exe),
        std::fs::read(archive).unwrap(),
    )
}

#[cfg(target_os = "linux")]
fn made_up(folder: &std::path::Path) -> (std::path::PathBuf, Vec<u8>) {
    let image = folder.join("X.AppImage");
    std::fs::write(&image, "old").unwrap();
    // It has to look like a program.
    (image, [&b"\x7fELF"[..], &[0; 60]].concat())
}

/// On Windows the plugin would start what it was given, and end the test.
#[cfg(any(target_os = "macos", target_os = "linux"))]
#[test]
fn only_what_was_signed_takes_the_place_of_an_app() {
    let name = format!("cpp-update-swap-{}", std::process::id());
    let folder = std::env::temp_dir().join(name);
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).unwrap();
    let (old, new) = made_up(&folder);
    let (by, key) = (Authority::new(), Key::new());
    let signature = key.sign(&new, "version:1.0.1");
    let site = site(&by, move |at| {
        let url = format!("{at}/app");
        Reply::json(200, document("1.0.1", &url, &signature, &json!({})))
    });
    let app = app("1.0.0", &site, &key);
    let updater = app.updater_builder().executable_path(&old);
    let updater = updater.configure_client(trusting(&by, None)).build();
    let update = tauri::async_runtime::block_on(updater.unwrap().check());
    let update = update.unwrap().unwrap();
    let is_there = || std::fs::read(&old).unwrap();
    assert_eq!(swap(&update, b"another"), Err(Reason::Signature));
    assert_eq!(is_there(), b"old");
    assert_eq!(swap(&update, &new), Ok(()));
    let expected = if cfg!(target_os = "macos") {
        b"new"
    } else {
        &*new
    };
    assert_eq!(is_there(), expected);
    std::fs::remove_dir_all(&folder).unwrap();
}

#[test]
fn an_answer_that_is_no_such_document_is_told_from_none() {
    let (by, key) = (Authority::new(), Key::new());
    let answers = |reply: fn() -> Reply| {
        let site = by.site(move |_| reply());
        look_from(&app("1.0.0", &site, &key), &by).err()
    };
    for reply in [
        || Reply::text(404, "text/plain", "no"),
        || Reply::text(500, "text/plain", "no"),
        || Reply::text(200, "text/html", "<p>Sign in to this network</p>"),
        || Reply::json(200, json!({"version": "newest"})),
        || Reply::json(200, json!([])),
    ] {
        assert_eq!(answers(reply), Some(Reason::Answer));
    }
    assert_eq!(answers(Reply::none), Some(Reason::Offline));
    // Nothing is there, and something the system does not trust.
    let gone = by.site(|_| Reply::none());
    let asks_gone = app("1.0.0", &gone, &key);
    drop(gone);
    assert_eq!(look_from(&asks_gone, &by).err(), Some(Reason::Offline));
    let other = Authority::new();
    let site = site(&other, |_| Reply::json(200, json!({})));
    let found = look_from(&app("1.0.0", &site, &key), &by);
    assert_eq!(found.err(), Some(Reason::Offline));
    assert_eq!(site.seen().len(), 0);
}

#[test]
fn a_file_that_is_not_there_or_stops_coming_is_not_waited_for() {
    let (by, key) = (Authority::new(), Key::new());
    let signature = key.sign(FILE.as_bytes(), "version:1.0.1");
    let site = by.site(move |seen| match seen.path() {
        "/latest.json" => {
            let url = format!("https://{}/app", seen.headers["host"]);
            Reply::json(200, document("1.0.1", &url, &signature, &json!({})))
        }
        _ => Reply::text(404, "text/plain", "no"),
    });
    let offer = look_from(&app("1.0.0", &site, &key), &by).unwrap().unwrap();
    let fetched = || fetch(&offer.by, &mut |_, _| {});
    assert_eq!(fetched(), Err(Reason::Answer));
    let silent = site.stops_at("/app");
    assert_eq!(
        silent.meanwhile(fetched_aside(&offer.by)),
        Err(Reason::Offline)
    );
}

/// Fetches beside the test, which waits for the request first.
fn fetched_aside(update: &Update) -> impl FnOnce() -> Result<Vec<u8>, Reason> + use<> {
    let update = update.clone();
    let (tell, told) = mpsc::channel();
    thread::spawn(move || tell.send(fetch(&update, &mut |_, _| {})));
    move || told.recv_timeout(SILENCE_LIMIT * 5).expect("it waits on")
}

/// Something comes all the while, and all of it would take far longer.
#[test]
fn a_look_has_an_end() {
    let (by, key) = (Authority::new(), Key::new());
    let site = by.site(|_| Reply::json(200, json!(vec![0; 40])).slowly(SILENCE_LIMIT / 8));
    let began = Instant::now();
    let found = look_from(&app("1.0.0", &site, &key), &by);
    assert_eq!(found.err(), Some(Reason::Offline));
    assert!(began.elapsed() < LOOK_LIMIT * 2);
}

#[test]
fn nothing_is_asked_for_without_https() {
    let plain = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    plain.set_nonblocking(true).unwrap();
    let to = format!("http://{}/latest.json", plain.local_addr().unwrap());
    let (by, key) = (Authority::new(), Key::new());
    let sends_on = to.clone();
    let site = by.site(move |_| Reply::none_but_to(&sends_on));
    let found = look_from(&app("1.0.0", &site, &key), &by);
    assert_eq!(found.err(), Some(Reason::Answer));
    // Nor is a version told of whose file has such an address, or is sent on to one.
    assert_eq!(
        finds("1.0.0", "1.0.1", json!({"url": to})),
        Err(Reason::Answer)
    );
    let signature = key.sign(FILE.as_bytes(), "version:1.0.1");
    let site = by.site(move |seen| match seen.path() {
        "/latest.json" => {
            let url = format!("https://{}/app", seen.headers["host"]);
            Reply::json(200, document("1.0.1", &url, &signature, &json!({})))
        }
        _ => Reply::none_but_to(&to),
    });
    let offer = look_from(&app("1.0.0", &site, &key), &by).unwrap().unwrap();
    assert_eq!(fetch(&offer.by, &mut |_, _| {}), Err(Reason::Answer));
    assert!(plain.accept().is_err(), "it was asked");
}

#[test]
fn a_version_for_other_systems_alone_is_told_as_one_that_does_not_fit() {
    let platforms = |name: &str| {
        let file = json!({"url": "https://127.0.0.1/app", "signature": "x"});
        json!({"platforms": {name: file, "beos-x86": file}, "more": {"a": [1]}})
    };
    let here = tauri_plugin_updater::target().unwrap();
    let new = |fits| Ok(Some(("1.0.1".to_owned(), fits)));
    assert_eq!(finds("1.0.0", "1.0.1", platforms(&here)), new(true));
    assert_eq!(finds("1.0.0", "1.0.1", platforms("beos-ppc")), new(false));
    // It is no newer one all the same.
    assert_eq!(finds("1.0.1", "1.0.1", platforms("beos-ppc")), Ok(None));
}

#[test]
fn a_version_this_system_is_too_old_for_is_told_as_one_that_does_not_fit() {
    // By the names that the documents have, of which this system is one.
    let names = ["macos", "windows", "linux_glibc"];
    let here = match () {
        () if cfg!(target_os = "macos") => 0,
        () if cfg!(windows) => 1,
        () => 2,
    };
    for (own, others) in [("0.1", "9999.0"), ("9999.0", "0.1")] {
        let mut requires = json!({"beos": "9999"});
        for (at, name) in names.into_iter().enumerate() {
            requires[name] = json!(if at == here { own } else { others });
        }
        let found = finds("1.0.0", "1.0.1", json!({"requires": requires}));
        assert_eq!(found, Ok(Some(("1.0.1".into(), own == "0.1"))), "{own}");
    }
}

/// As the settings keep it, for the next start of the app.
#[test]
fn a_document_of_an_earlier_look_is_read_without_asking() {
    let (by, key) = (Authority::new(), Key::new());
    let of = |told: &str, more: Value| {
        let signature = key.sign(FILE.as_bytes(), told);
        let site = site(&by, move |at| {
            Reply::json(
                200,
                document("1.0.1", &format!("{at}/app"), &signature, &more),
            )
        });
        let reader = Reader::new(
            app("1.0.0", &site, &key).handle(),
            trusting(&by, None),
            || {},
        );
        let kept = reader.unwrap().look().unwrap().unwrap();
        assert_eq!(site.touched(), 1);
        (
            site,
            serde_json::from_str::<Value>(&kept.to_string()).unwrap(),
        )
    };
    let read = |own: &str, site: &Site, kept: &Value| {
        let reader = Reader::new(app(own, site, &key).handle(), trusting(&by, None), || {});
        reader.unwrap().read(kept)
    };
    let (site, kept) = of("version:1.0.1", json!({"notes": "What is new"}));
    let new = offer(read("1.0.0", &site, &kept).unwrap()).unwrap();
    assert_eq!((new.version.as_str(), site.touched()), ("1.0.1", 1));
    // It is fetched from where it is, and checked.
    let fetched = fetch(&new.by, &mut |_, _| {});
    assert_eq!(fetched.unwrap(), FILE.as_bytes());
    assert!(read("1.0.1", &site, &kept).unwrap().is_none());
    let mut plain = kept.clone();
    plain["url"] = json!("http://127.0.0.1/app");
    for unread in [plain, json!({"version": "1.0.1"}), json!("1.0.1")] {
        assert_eq!(read("1.0.0", &site, &unread).err(), Some(Reason::Answer));
    }
    // One without a file for this system.
    let platforms = json!({"platforms": {"beos-x86": {"url": "https://a", "signature": "x"}}});
    let (site, kept) = of("version:1.0.1", platforms);
    let newer = read("1.0.0", &site, &kept).unwrap();
    assert!(matches!(newer, Some(Newer::Unfit(version)) if version == "1.0.1"));
}

/// Tells a process that it is the one that fetches.
const ALONE: &str = "CPP_TEST_UPDATE_ALONE";

/// As at the first press of a day. What a look makes ready stays ready in its process, so this is
/// done in one of its own.
#[test]
fn a_version_found_on_another_day_is_fetched_by_an_app_that_has_not_looked() {
    if std::env::var_os(ALONE).is_none() {
        let test = concat!(
            module_path!(),
            "::a_version_found_on_another_day_is_fetched_by_an_app_that_has_not_looked"
        );
        let test = test.split_once("::").unwrap().1;
        let mut fetches = std::process::Command::new(std::env::current_exe().unwrap());
        fetches.args(["--exact", test]).env(ALONE, "1");
        assert!(fetches.status().unwrap().success());
        return;
    }
    let nobody = "https://127.0.0.1:1";
    let at = format!("{nobody}/latest.json");
    let app = app_of("1.0.0", json!({"endpoints": [at], "pubkey": "k"}));
    let reader = Reader::new(app.handle(), reaching(|| None), || {}).unwrap();
    let kept = document("1.0.1", &format!("{nobody}/app"), "x", &json!({}));
    let found = offer(reader.read(&kept).unwrap()).unwrap();
    let fetched = fetch(&found.by, &mut |_, _| {});
    assert_eq!(fetched.err(), Some(Reason::Offline));
}

/// The app does not use any of this, but the plugin reads it.
#[test]
fn a_document_is_taken_only_where_all_that_the_plugin_knows_of_it_is_in_order() {
    let file = json!({"url": "https://127.0.0.1/app", "signature": "x"});
    let here = tauri_plugin_updater::target().unwrap();
    let with = |other: Value| json!({"platforms": {here.as_str(): file, "beos-x86": other}});
    let whole = json!({"notes": "", "pub_date": "2027-01-10T00:00:00Z"});
    for more in [whole, with(file.clone())] {
        assert!(finds("1.0.0", "1.0.1", more).unwrap().is_some());
    }
    for more in [
        json!({"pub_date": "2027-01-10"}),
        json!({"notes": ["new"]}),
        with(json!({"url": "https://127.0.0.1/app"})),
        with(json!({"url": "/app", "signature": "x"})),
    ] {
        let found = finds("1.0.0", "1.0.1", more.clone());
        assert_eq!(found, Err(Reason::Answer), "{more}");
    }
}

/// Every system that the app is built for, as the document names it.
const SYSTEMS: [&str; 4] = [
    "darwin-aarch64",
    "darwin-x86_64",
    "linux-x86_64",
    "windows-x86_64",
];

/// Why the copies of the app on some system would not take the update that `document` tells of.
/// They check it with `key`, and its files are in `folder`, by the names they are downloaded by.
fn refused(document: &Value, key: &str, folder: &std::path::Path) -> Option<String> {
    for system in SYSTEMS {
        let updater = json!({"endpoints": ["https://127.0.0.1/latest.json"], "pubkey": key});
        let app = app_of("0.0.0", updater);
        // As the app has it, but that the plugin looks for this system and not for its own.
        let reader = Reader {
            updater: app.updater_builder().target(system).build().unwrap(),
            newer: Arc::default(),
        };
        let offer = match reader.read(document) {
            Ok(Some(Newer::Fit(offer))) => offer,
            Ok(Some(Newer::Unfit(_))) => return Some(format!("{system}: it does not fit")),
            Ok(None) => return Some(format!("{system}: it is no newer version")),
            Err(e) => return Some(format!("{system}: {e:?}")),
        };
        let name = offer.by.download_url.path().rsplit('/').next().unwrap();
        let Ok(file) = std::fs::read(folder.join(name)) else {
            return Some(format!("{system}: there is no {name}"));
        };
        if let Err(e) = offer.by.verify(&file) {
            return Some(format!("{system}: {e}"));
        }
    }
    // It asks something of each kind of system, in a way that the app can read.
    let requires = document.get("requires");
    let is_enough = |kind, own: &str| is_met(requires, kind, || Some(own.to_owned()));
    let mut kinds = ["macos", "windows", "linux_glibc"].into_iter();
    let unread = kinds.find(|kind| is_enough(kind, "0") || !is_enough(kind, "9999"));
    unread.map(|kind| format!("what it asks of {kind} is not read"))
}

#[test]
fn a_document_is_refused_that_one_system_would_not_take() {
    let folder = std::env::temp_dir().join(format!("cpp-update-feed-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("app"), FILE).unwrap();
    let key = Key::new();
    let signature = key.sign(FILE.as_bytes(), "version:1.0.1");
    let file = json!({"url": "https://127.0.0.1/v1/app", "signature": signature});
    let mut whole = json!({
        "version": "1.0.1",
        "requires": {"macos": "0.1", "windows": "0.1", "linux_glibc": "0.1"},
        "platforms": {},
    });
    for system in SYSTEMS {
        whole["platforms"][system] = file.clone();
    }
    let by = key.public();
    assert_eq!(refused(&whole, &by, &folder), None);
    assert!(refused(&whole, &Key::new().public(), &folder).is_some());
    let older = key.sign(FILE.as_bytes(), "version:1.0.0");
    for (at, value) in [
        ("/version", json!("0.0.0")),
        ("/requires", json!(null)),
        ("/requires/macos", json!("14.x")),
        ("/requires/windows", json!(10)),
        ("/requires/linux_glibc", json!("")),
        ("/platforms/linux-x86_64/signature", json!(older)),
        (
            "/platforms/windows-x86_64/url",
            json!("http://127.0.0.1/v1/app"),
        ),
        (
            "/platforms/darwin-aarch64/url",
            json!("https://127.0.0.1/v1/other"),
        ),
    ] {
        let mut broken = whole.clone();
        *broken.pointer_mut(at).unwrap() = value;
        assert!(refused(&broken, &by, &folder).is_some(), "{at}");
    }
    for system in SYSTEMS {
        let mut broken = whole.clone();
        broken["platforms"].as_object_mut().unwrap().remove(system);
        let why = refused(&broken, &by, &folder).unwrap();
        assert!(why.starts_with(system), "{why}");
    }
    std::fs::remove_dir_all(&folder).unwrap();
}

/// `.github/workflows/update-feed.yml` runs this before a document goes out. One folder has the
/// document and the key of the copies that will ask for it, the other what they would download.
#[test]
#[ignore = "reads a document that is to go out"]
fn the_document_that_is_to_go_out_is_taken_on_every_system() {
    let folder = |name| std::path::PathBuf::from(std::env::var_os(name).expect(name));
    let feed = folder("CPERSONA_PLUS_FEED");
    let read = |name| std::fs::read_to_string(feed.join(name)).unwrap();
    let document = serde_json::from_str(&read("latest.json")).unwrap();
    let files = folder("CPERSONA_PLUS_FEED_FILES");
    assert_eq!(refused(&document, &read("key.pub"), &files), None);
}

#[test]
fn what_a_system_has_to_be_is_compared_by_its_numbers() {
    let is_met = |own: &str, requires: Value| {
        super::is_met(Some(&requires), "macos", || Some(own.to_owned()))
    };
    for (own, least, met) in [
        ("14.0", "14.0", true),
        ("14", "14.0", true),
        ("14.0", "14", true),
        ("26.1", "14.0", true),
        ("14.10", "14.9", true),
        ("14.9", "14.10", false),
        ("13.7.8", "14.0", false),
        ("10.0.19045", "10.0.22000", false),
        ("10.0.22631", "10.0.22000", true),
        ("2.39", "2.4", true),
        // Not to be read, on either side.
        ("26.1", "14.x", false),
        ("26.1", "", false),
        ("rolling", "14.0", false),
    ] {
        assert_eq!(is_met(own, json!({"macos": least})), met, "{own} {least}");
    }
    let more = json!({"windows": "10.0.22000", "macos": "14.0", "memory": {"gb": 8}});
    assert!(is_met("14.0", more));
    assert!(!is_met("14.0", json!({"macos": 14})));
    assert!(!is_met("14.0", json!(["macos"])));
    // Nothing is said of this one, and then it is not looked at either.
    let unasked = || -> Option<String> { panic!("looked at") };
    for says in [None, Some(json!(null)), Some(json!({"windows": "99"}))] {
        assert!(super::is_met(says.as_ref(), "macos", unasked));
    }
    assert!(!super::is_met(
        Some(&json!({"macos": "1"})),
        "macos",
        || None
    ));
}

#[test]
fn a_build_is_asked_with_only_where_it_names_an_address_and_a_key() {
    let configured = |updater: Option<Value>| {
        let mut config = mock_context::<MockRuntime, _>(noop_assets())
            .config()
            .clone();
        let updater = updater.map(|updater| ("updater".to_owned(), updater));
        config.plugins.0.extend(updater);
        is_configured(&config)
    };
    let at = ["https://updates.example/latest.json"];
    assert!(configured(Some(json!({"endpoints": at, "pubkey": "k"}))));
    for updater in [
        None,
        Some(json!({"endpoints": at})),
        Some(json!({"endpoints": at, "pubkey": ""})),
        Some(json!({"endpoints": [], "pubkey": "k"})),
        Some(json!({"pubkey": "k"})),
        Some(json!({"endpoints": ["latest.json"], "pubkey": "k"})),
        Some(json!(null)),
    ] {
        assert!(!configured(updater.clone()), "{updater:?}");
    }
    // One that is built from the source as it is names neither.
    let ours: Value = serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
    assert!(ours["plugins"].get("updater").is_none());
}

#[test]
fn a_disk_that_is_full_is_told_from_one_that_cannot_be_written_to() {
    use std::io::{Error as Io, ErrorKind::*};
    for (kind, expected) in [
        (StorageFull, Reason::Space),
        (QuotaExceeded, Reason::Space),
        (PermissionDenied, Reason::Write),
        (ReadOnlyFilesystem, Reason::Write),
    ] {
        assert_eq!(reason(Error::Io(Io::from(kind))), expected, "{kind:?}");
    }
    assert_eq!(reason(Error::TempDirNotOnSameMountPoint), Reason::Write);
}

/// What the first that connects to a port of this computer sends: as much as `begins` has.
fn listener(begins: usize) -> (std::net::SocketAddr, mpsc::Receiver<Vec<u8>>) {
    use std::io::Read;
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let at = listener.local_addr().unwrap();
    let (tell, told) = mpsc::channel();
    thread::spawn(move || {
        let (mut stream, _): (TcpStream, _) = listener.accept().unwrap();
        let mut first = vec![0; begins];
        let _ = stream.read_exact(&mut first);
        tell.send(first)
    });
    (at, told)
}

/// The kinds the app takes for its other requests (`remotes::net`). One that the plugin does not
/// know would be passed over, and the server asked from the user's own address.
#[test]
fn each_kind_of_proxy_is_gone_through() {
    let (by, key) = (Authority::new(), Key::new());
    let site = by.site(|_| Reply::none());
    let app = app("1.0.0", &site, &key);
    let connect = format!("CONNECT 127.0.0.1:{} ", site.port);
    for (kind, begins) in [
        ("http", connect.as_bytes()),
        ("socks", &[5, 1, 0]),
        ("socks4", &[4, 1]),
        ("socks4a", &[4, 1]),
        ("socks5", &[5, 1, 0]),
        ("socks5h", &[5, 1, 0]),
        // A name and a password are the way to sign in there that is offered.
        ("a:b%40@socks5h", &[5, 1, 2]),
    ] {
        let (at, first) = listener(begins.len());
        let address = match kind.split_once('@') {
            Some((user, kind)) => format!("{kind}://{user}@{at}"),
            None => format!("{kind}://{at}"),
        };
        let proxy = Proxy::new(&address).unwrap();
        let found = look(&app, trusting(&by, Some(proxy)));
        assert_eq!(found.err(), Some(Reason::Offline), "{address}");
        let first = first.recv_timeout(Duration::from_secs(5));
        let first = first.unwrap_or_else(|_| panic!("{address}: it was not asked"));
        assert_eq!(first, begins, "{address}");
    }
    assert_eq!(site.touched(), 0);
}

#[test]
fn a_host_that_goes_without_the_proxy_is_asked_without_it_and_no_other() {
    let (by, key) = (Authority::new(), Key::new());
    let site = by.site(|_| Reply::text(404, "text/plain", "no"));
    let app = app("1.0.0", &site, &key);
    let ask = |proxy| look(&app, trusting(&by, Some(proxy))).err();
    // Nothing answers at that port.
    let proxy = || {
        Proxy::builder(ProxyProtocol::Http)
            .host("127.0.0.1")
            .port(0)
    };
    let but_for = |host| proxy().no_proxy(host).build().unwrap();
    assert_eq!(ask(but_for("updates.example")), Some(Reason::Offline));
    assert_eq!(site.touched(), 0);
    assert_eq!(ask(but_for("127.0.0.1")), Some(Reason::Answer));
    assert_eq!(site.touched(), 1);
    // One whose address cannot be used is not left out.
    let unfit = Proxy::new("http://999.999.999.999:80").unwrap();
    assert_eq!(ask(unfit), Some(Reason::Offline));
    assert_eq!(site.touched(), 1);
}

/// Tells a process that it is the one that asks: for what.
const URL: &str = "CPP_TEST_UPDATE_URL";

/// The process that asks; nothing when the tests are run.
#[test]
fn one_that_asks_as_this_computer_does() {
    let Ok(at) = std::env::var(URL) else {
        return;
    };
    let app = app_of("1.0.0", json!({"endpoints": [at], "pubkey": "k"}));
    let found = look(&app, reaching(net::system_proxy));
    assert_eq!(found.err(), Some(Reason::Offline));
}

/// The plugin finds one by rules of its own, of which SOCKS is no part, unless it is given one.
#[test]
fn the_proxy_is_the_one_all_else_takes_and_not_one_the_plugin_finds() {
    let this = std::env::current_exe().unwrap();
    let test = concat!(module_path!(), "::one_that_asks_as_this_computer_does");
    let test = test.split_once("::").unwrap().1;
    // Of the two that are named, the app takes the first.
    let ((all, asked), (https, unasked)) = (listener(3), listener(1));
    let mut asks = std::process::Command::new(&this);
    asks.args(["--exact", test])
        .env(URL, "https://127.0.0.1:1/latest.json");
    for other in ["ALL_PROXY", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"] {
        asks.env_remove(other).env_remove(other.to_lowercase());
    }
    asks.env("ALL_PROXY", format!("socks5h://{all}"))
        .env("HTTPS_PROXY", format!("http://{https}"))
        .stdout(std::process::Stdio::null());
    assert!(asks.status().unwrap().success());
    let first = asked.recv_timeout(Duration::from_secs(5));
    assert_eq!(first.expect("it was not asked"), [5, 1, 0]);
    assert!(unasked.try_recv().is_err());
}
