//! Whether this copy of the app can be updated where it is. The plugin finds out only once it
//! has downloaded the new version.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Place {
    Ok,
    /// Another copy of the app cannot take the place of this one.
    ReadOnly,
    /// A build that names no address to ask and no key to check the answer by.
    Development,
}

impl Place {
    /// Of a build that names what to ask (`asks`) or not, where it `can_be_replaced` or not.
    pub fn of(asks: bool, can_be_replaced: bool) -> Place {
        match (asks, can_be_replaced) {
            (false, _) => Place::Development,
            (true, true) => Place::Ok,
            (true, false) => Place::ReadOnly,
        }
    }
}

/// Not on a disk image, nor where macOS shows an app that was not moved since its download,
/// which are volumes that nothing can be written to. A folder that only an administrator can
/// write to is no hindrance, as the plugin asks for one then.
#[cfg(target_os = "macos")]
pub fn can_be_replaced(_: &AppHandle) -> bool {
    let exe = tauri::utils::platform::current_exe();
    exe.is_ok_and(|exe| macos::bundle(&exe).is_some_and(macos::is_writable))
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::CString;
    use std::mem::MaybeUninit;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    /// The bundle that `exe` is the program of. Without one the plugin would put the new app in
    /// the place of the folder `exe` is in.
    pub fn bundle(exe: &Path) -> Option<&Path> {
        let folder = exe.parent().filter(|f| f.ends_with("Contents/MacOS"))?;
        let bundle = folder.parent()?.parent()?;
        bundle
            .extension()
            .is_some_and(|e| e == "app")
            .then_some(bundle)
    }

    /// Whether `path` is on a volume that can be written to.
    pub fn is_writable(path: &Path) -> bool {
        let Ok(path) = CString::new(path.as_os_str().as_bytes()) else {
            return false;
        };
        let mut volume = MaybeUninit::<libc::statfs>::uninit();
        // SAFETY: the path ends with a zero, and the answer is read only when it was given.
        let volume = unsafe {
            if libc::statfs(path.as_ptr(), volume.as_mut_ptr()) != 0 {
                return false;
            }
            volume.assume_init()
        };
        volume.f_flags & libc::MNT_RDONLY as u32 == 0
    }
}

/// Only an AppImage, which the plugin moves out of its folder and writes anew there. The
/// variable that names it is also handed on to a program that an AppImage starts, and is then
/// another app's.
#[cfg(target_os = "linux")]
pub fn can_be_replaced(app: &AppHandle) -> bool {
    use tauri::Manager;
    use tauri::utils::{config::BundleType, platform::bundle_type};
    let is_one = matches!(bundle_type(), Some(BundleType::AppImage));
    let image = app.env().appimage.filter(|_| is_one);
    image.is_some_and(|image| can_be_written_anew(image.as_ref()))
}

/// Whether files can be put in the folder of `file` and taken out of it.
#[cfg(any(target_os = "linux", all(unix, test)))]
fn can_be_written_anew(file: &std::path::Path) -> bool {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let folder = file.parent().filter(|_| file.is_file());
    let folder = folder.and_then(|folder| CString::new(folder.as_os_str().as_bytes()).ok());
    // SAFETY: the path ends with a zero.
    folder.is_some_and(|folder| unsafe { libc::access(folder.as_ptr(), libc::W_OK) } == 0)
}

/// What the installer put in place, which the next installer replaces.
#[cfg(windows)]
pub fn can_be_replaced(_: &AppHandle) -> bool {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    matches!(bundle_type(), Some(BundleType::Nsis))
}

#[cfg(test)]
mod tests {
    use super::Place;

    #[test]
    fn a_build_that_asks_can_be_updated_only_where_it_can_be_replaced() {
        assert_eq!(Place::of(true, true), Place::Ok);
        assert_eq!(Place::of(true, false), Place::ReadOnly);
        for can_be_replaced in [true, false] {
            assert_eq!(Place::of(false, can_be_replaced), Place::Development);
        }
    }
}

#[cfg(all(test, unix))]
mod unix_tests {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    use super::*;

    #[test]
    fn an_image_is_replaced_only_in_a_folder_that_can_be_written_to() {
        let name = format!("cpp-update-place-{}", std::process::id());
        let folder = std::env::temp_dir().join(name);
        fs::create_dir_all(&folder).unwrap();
        let image = folder.join("app.AppImage");
        assert!(!can_be_written_anew(&image), "there is none");
        fs::write(&image, b"").unwrap();
        let may = |path: &Path, mode| {
            fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
        };
        // Whether the file itself can be written to does not matter, as another takes its place.
        may(&image, 0o500);
        assert!(can_be_written_anew(&image));
        may(&image, 0o700);
        may(&folder, 0o500);
        let closed = can_be_written_anew(&image);
        may(&folder, 0o700);
        fs::remove_dir_all(&folder).unwrap();
        assert!(!closed);
        assert!(!can_be_written_anew(Path::new("/app.AppImage")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_mac_app_is_replaced_as_a_bundle_on_a_volume_that_can_be_written_to() {
        let of = |exe: &'static str| macos::bundle(Path::new(exe)).and_then(Path::to_str);
        assert_eq!(
            of("/Applications/CPersona+.app/Contents/MacOS/cpersona-plus"),
            Some("/Applications/CPersona+.app")
        );
        for exe in [
            "/target/release/cpersona-plus",
            "/target/Contents/MacOS/cpersona-plus",
            "/x.app/Contents/Helpers/cpersona-plus",
            "/cpersona-plus",
        ] {
            assert_eq!(of(exe), None, "{exe}");
        }
        assert!(macos::is_writable(&std::env::temp_dir()));
        // The system's own volume, which is mounted as a disk image to read from is.
        assert!(!macos::is_writable(Path::new("/System")));
        assert!(!macos::is_writable(Path::new("/not/there")));
    }
}
