//! The user's Credential Manager on Windows.

use std::io;
use std::ptr::null_mut;

use windows_sys::Win32::Foundation::ERROR_NOT_FOUND;
use windows_sys::Win32::Security::Credentials::{
    CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW,
    CredDeleteW, CredFree, CredReadW, CredWriteW,
};

use super::parts::InParts;
use super::{Closed, SERVICE, Vault};
use crate::remotes::secret::Secret;

pub struct System(InParts<Credentials>);

impl System {
    pub fn new() -> System {
        System(InParts {
            store: Credentials,
            most: CRED_MAX_CREDENTIAL_BLOB_SIZE as usize,
        })
    }
}

impl Vault for System {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        self.0.read(name)
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        self.0.write(name, secret)
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        self.0.delete(name)
    }
}

struct Credentials;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn target(name: &str) -> Vec<u16> {
    wide(&format!("{SERVICE}/{name}"))
}

/// Whether the call worked; None when there is no such credential.
fn told(done: i32) -> Result<Option<()>, Closed> {
    if done != 0 {
        return Ok(Some(()));
    }
    let error = io::Error::last_os_error();
    match error.raw_os_error() {
        Some(code) if code as u32 == ERROR_NOT_FOUND => Ok(None),
        _ => Err(closed(error)),
    }
}

fn closed(error: io::Error) -> Closed {
    Closed(format!("the Credential Manager: {error}"))
}

impl Vault for Credentials {
    fn read(&self, name: &str) -> Result<Option<Secret>, Closed> {
        let target = target(name);
        let mut found: *mut CREDENTIALW = null_mut();
        // SAFETY: the name ends with a zero and lives until the call returned.
        let done = unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) };
        if told(done)?.is_none() {
            return Ok(None);
        }
        // SAFETY: the call worked, so `found` is a credential with so many bytes, which is
        // freed once, after they were copied. One that is empty can have no address.
        let bytes = unsafe {
            let (at, length) = ((*found).CredentialBlob, (*found).CredentialBlobSize);
            let bytes = match at.is_null() {
                true => Vec::new(),
                false => std::slice::from_raw_parts(at, length as usize).to_vec(),
            };
            CredFree(found.cast());
            bytes
        };
        let text = String::from_utf8(bytes)
            .map_err(|_| Closed("the Credential Manager has something else there".into()))?;
        Ok(Some(Secret::new(text)))
    }

    fn write(&self, name: &str, secret: &Secret) -> Result<(), Closed> {
        let (mut target, mut user) = (target(name), wide(name));
        let mut bytes = secret.expose().as_bytes().to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            // For the user on this computer alone: it does not follow them to another one.
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: user.as_mut_ptr(),
            ..Default::default()
        };
        // SAFETY: what the credential points to lives until the call returned, and the call
        // does not write to it. A null pointer stands for what is not given.
        match unsafe { CredWriteW(&credential, 0) } {
            0 => Err(closed(io::Error::last_os_error())),
            _ => Ok(()),
        }
    }

    fn delete(&self, name: &str) -> Result<(), Closed> {
        let target = target(name);
        // SAFETY: the name ends with a zero and lives until the call returned.
        told(unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) }).map(|_| ())
    }
}
