//! The updater plugin's part of an update: it asks for the document that names the newest
//! version, downloads that version, checks who signed it and puts it in the app's place.
//!
//! - Of the document the app uses the version, and the address and the signature of the file for
//!   this system. It can also say what the system has to be at least (`requires`), and is then
//!   no offer to an older one. What the plugin does not know is passed over. The rest it knows is
//!   not used, and yet no system takes the document unless all of it is in order: `notes` a text,
//!   `pub_date` with its time (RFC 3339), and each entry of `platforms` with an address and a
//!   signature, those for other systems too.
//! - What is asked is the same for everyone: neither the app's version nor the system is told.
//! - The document is not signed, the file is, with the version it is of. So an answer that was
//!   made up can keep an update from the user, and cannot bring them another file, or an older.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use reqwest::{ClientBuilder, Url};
use serde_json::{Value, json};
use tauri::utils::config::Config;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Error, Update, Updater, UpdaterExt};
use ureq::Proxy;

use super::{Newer, Offer, Reason};
use crate::remotes::net;

/// How long the document may take in all. The tests do not wait as long as the app.
const LOOK_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 4 } else { 30 });
/// How long a connection may take to be made, and how long nothing may come over it. The file
/// has no limit for the whole, which a slow line would run into.
const CONNECT_LIMIT: Duration = Duration::from_secs(10);
const SILENCE_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 30 });

/// Adds the plugin to the app, but for a build that names nothing to ask, where this is false.
pub fn add<R: Runtime>(app: &AppHandle<R>) -> bool {
    if !is_configured(app.config()) {
        return false;
    }
    // The plugin makes this ready as it looks for a version, and not as it fetches one: an app
    // that is started with a version found on another day would end itself at the download. None
    // is there before, and where one is, that serves as well.
    let _ = net::cryptography().install_default();
    let added = app.plugin(tauri_plugin_updater::Builder::new().build());
    if let Err(e) = &added {
        eprintln!("the app cannot be updated: {e}");
    }
    added.is_ok()
}

/// Whether this build names an address to ask and the key what comes from there is checked by.
fn is_configured(config: &Config) -> bool {
    let Some(updater) = config.plugins.0.get("updater") else {
        return false;
    };
    // As the plugin reads it.
    match serde_json::from_value::<tauri_plugin_updater::Config>(updater.clone()) {
        Ok(updater) => !updater.endpoints.is_empty() && !updater.pubkey.is_empty(),
        Err(e) => {
            eprintln!("the app cannot be updated: {e}");
            false
        }
    }
}

/// How the app asks: over https alone, also where it is sent on to, by a name without a version,
/// without telling where it comes from, and through the `proxy` that all else of the app takes.
pub fn reaching(
    proxy: impl Fn() -> Option<Proxy> + Send + Sync + 'static,
) -> impl Fn(ClientBuilder) -> ClientBuilder + Send + Sync + 'static {
    move |client| {
        let client = client
            .user_agent("cpersona-plus")
            .referer(false)
            .https_only(true)
            .connect_timeout(CONNECT_LIMIT)
            .read_timeout(SILENCE_LIMIT)
            // None that it would find by rules of its own.
            .no_proxy();
        // Looked up for each request, as a download can be of another day than the look.
        match proxy() {
            Some(proxy) => client.proxy(through(proxy)),
            None => client,
        }
    }
}

/// The same proxy for the plugin's requests, but for the hosts that go without it.
fn through(proxy: Proxy) -> reqwest::Proxy {
    let kind = proxy.protocol().to_string().to_lowercase();
    let at = proxy.uri().authority().map(|at| format!("{kind}://{at}"));
    let at = at.and_then(|at| Url::parse(&at).ok());
    // Nothing answers there. An address that cannot be used is no leave to go without the proxy,
    // as the client would.
    let at = at.unwrap_or_else(|| Url::parse("http://127.0.0.1:0").expect("an address"));
    reqwest::Proxy::custom(move |to| {
        let goes_without = to.as_str().parse().is_ok_and(|to| proxy.is_no_proxy(&to));
        (!goes_without).then(|| at.clone())
    })
}

/// Asks for the document, and reads it.
pub struct Reader {
    updater: Updater,
    /// The newer version that the last document named. The plugin gives a document away only
    /// where it has a file for this system.
    newer: Arc<Mutex<String>>,
}

impl Reader {
    /// `reaching` readies each request, and `leave` is what the plugin does before it ends the
    /// process for Windows' installer.
    pub fn new<R: Runtime>(
        app: &AppHandle<R>,
        reaching: impl Fn(ClientBuilder) -> ClientBuilder + Send + Sync + 'static,
        leave: impl Fn() + Send + Sync + 'static,
    ) -> Result<Reader, Reason> {
        let newer = Arc::<Mutex<String>>::default();
        let named = newer.clone();
        let updater = app.updater_builder();
        let updater = updater
            // In place of the plugin's own, which can be configured to take an older one, and
            // takes the same one built again for a newer.
            .version_comparator(move |own, newest| {
                *named.lock().unwrap() = newest.version.to_string();
                newest.version.cmp_precedence(&own).is_gt()
            })
            .timeout(LOOK_LIMIT)
            .configure_client(reaching)
            .on_before_exit(leave)
            .build()
            .map_err(reason)?;
        Ok(Reader { updater, newer })
    }

    /// The document there is now, None where it names no newer version.
    pub fn look(&self) -> Result<Option<Value>, Reason> {
        match tauri::async_runtime::block_on(self.updater.check()) {
            Ok(found) => Ok(found.map(|found| found.raw_json)),
            // One that says the same.
            Err(Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => {
                let version = self.newer.lock().unwrap();
                Ok(Some(json!({"version": *version, "platforms": {}})))
            }
            Err(e) => Err(reason(e)),
        }
    }

    /// What `document` says to this app, also one of an earlier look. Whatever the configuration
    /// says, the signature of a version that is read here has to name that version.
    pub fn read(&self, document: &Value) -> Result<Option<Newer<Update>>, Reason> {
        let update = match self.updater.restore_update(document.clone()) {
            Ok(Some(update)) => update,
            Ok(None) => return Ok(None),
            Err(Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => {
                return Ok(Some(Newer::Unfit(self.newer.lock().unwrap().clone())));
            }
            Err(e) => return Err(reason(e)),
        };
        if update.download_url.scheme() != "https" {
            return Err(Reason::Answer);
        }
        let version = update.version.clone();
        let is_met = is_met(document.get("requires"), SYSTEM, system_version);
        Ok(Some(match is_met {
            true => Newer::Fit(Offer {
                version,
                by: update,
            }),
            false => Newer::Unfit(version),
        }))
    }
}

pub fn fetch(update: &Update, told: &mut dyn FnMut(u64, Option<u64>)) -> Result<Vec<u8>, Reason> {
    let mut done = 0;
    let more = |more: usize, total| {
        done += more as u64;
        told(done, total);
    };
    tauri::async_runtime::block_on(update.download(more, || {})).map_err(reason)
}

pub fn swap(update: &Update, new: &[u8]) -> Result<(), Reason> {
    update.install(new).map_err(reason)
}

fn reason(error: Error) -> Reason {
    eprintln!("the app's update failed: {error}");
    match error {
        Error::Reqwest(e) => {
            use std::error::Error as _;
            // One that is cut off looks the same but for this.
            let is_unread = e.source().is_some_and(|e| e.is::<serde_json::Error>());
            match () {
                () if is_unread || e.is_redirect() => Reason::Answer,
                // It was not sent.
                () if e.is_builder() => Reason::Other,
                () => Reason::Offline,
            }
        }
        // A status that says no, for the document and for the file, and what is no such document.
        Error::ReleaseNotFound | Error::Network(_) | Error::Serialization(_) => Reason::Answer,
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => Reason::Signature,
        Error::Io(e) => Reason::of_writing(&e),
        Error::TempDirNotOnSameMountPoint
        | Error::TempDirNotFound
        | Error::PreviousAppNotRestored(_) => Reason::Write,
        _ => Reason::Other,
    }
}

/// This system, as `requires` names it.
const SYSTEM: &str = if cfg!(windows) {
    "windows"
} else if cfg!(target_os = "macos") {
    "macos"
} else {
    // What an AppImage asks of a distribution, whatever that numbers itself by.
    "linux_glibc"
};

#[cfg(not(target_os = "linux"))]
fn system_version() -> Option<String> {
    crate::computer::this_computer().version
}

#[cfg(target_os = "linux")]
fn system_version() -> Option<String> {
    // SAFETY: a text of the library's own, which stays.
    let version = unsafe { std::ffi::CStr::from_ptr(libc::gnu_get_libc_version()) };
    version.to_str().ok().map(str::to_owned)
}

/// Whether a `system` of the version `own` is enough for what `requires` says. What is said of
/// it and cannot be read is not met: an app that then does not start could not be updated to one
/// that does, while the document can be put right.
fn is_met(requires: Option<&Value>, system: &str, own: impl FnOnce() -> Option<String>) -> bool {
    let least = match requires {
        None | Some(Value::Null) => return true,
        Some(Value::Object(systems)) => match systems.get(system) {
            None => return true,
            Some(least) => least.as_str().and_then(numbers),
        },
        Some(_) => None,
    };
    let own = own().as_deref().and_then(numbers);
    least.zip(own).is_some_and(|(least, own)| own >= least)
}

/// The numbers of a version, without the zeros it ends with: 14.0 is no more than 14.
fn numbers(version: &str) -> Option<Vec<u64>> {
    let numbers = version.split('.').map(|n| n.parse().ok());
    let mut numbers: Vec<u64> = numbers.collect::<Option<_>>()?;
    while numbers.last() == Some(&0) {
        numbers.pop();
    }
    Some(numbers)
}

#[cfg(test)]
mod tests;
