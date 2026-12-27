//! What the settings screen's report says of the computer: the system's name and version
//! and the processor's kind. Nothing else is asked, as the report is for a public page.

use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
pub struct Computer {
    /// macOS, Windows, or a Linux distribution's own name.
    pub system: String,
    /// As the system numbers itself; None when it could not be read.
    pub version: Option<String>,
    pub arch: String,
}

#[tauri::command]
pub async fn computer() -> Result<Computer, String> {
    // The system is asked with calls, files and a short program, off the main thread.
    tauri::async_runtime::spawn_blocking(this_computer)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
pub fn this_computer() -> Computer {
    let text = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
    let (system, version) = distribution(&text);
    Computer {
        system,
        version,
        arch: arch(std::env::consts::ARCH.into()),
    }
}

#[cfg(not(target_os = "linux"))]
pub fn this_computer() -> Computer {
    let info = os_info::get();
    Computer {
        system: if cfg!(windows) { "Windows" } else { "macOS" }.into(),
        version: version(info.version()),
        // As the system says it: on Windows the app can be built for another processor.
        arch: arch(info.architecture().unwrap_or(std::env::consts::ARCH).into()),
    }
}

/// One name for one kind of processor, as the systems spell it differently.
fn arch(name: String) -> String {
    match name.as_str() {
        "aarch64" => "arm64".into(),
        _ => name,
    }
}

/// `26.1`, as macOS writes it, and not `26.1.0`.
#[cfg(not(target_os = "linux"))]
fn version(version: &os_info::Version) -> Option<String> {
    match version {
        os_info::Version::Semantic(major, minor, 0) => Some(format!("{major}.{minor}")),
        os_info::Version::Semantic(..) => Some(version.to_string()),
        _ => None,
    }
}

/// A Linux distribution's name and version, from its `os-release` file. Read here, as the
/// library reads `24.04` as the number 24.4.
#[cfg(any(target_os = "linux", test))]
fn distribution(os_release: &str) -> (String, Option<String>) {
    let value = |key: &str| {
        os_release.lines().find_map(|line| {
            let value = line.strip_prefix(key)?.strip_prefix('=')?.trim();
            let bare = value.trim_matches(['"', '\'']);
            (!bare.is_empty()).then(|| bare.to_string())
        })
    };
    (
        value("NAME").unwrap_or_else(|| "Linux".into()),
        value("VERSION_ID"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_computers_version_is_a_number() {
        let here = this_computer();
        assert!(!here.system.is_empty() && !here.arch.is_empty());
        if cfg!(target_os = "macos") {
            assert_eq!(here.system, "macOS");
            let asked = std::process::Command::new("sw_vers")
                .arg("-productVersion")
                .output()
                .unwrap();
            let said = String::from_utf8(asked.stdout).unwrap();
            assert_eq!(here.version.as_deref(), Some(said.trim()));
        }
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn a_version_is_written_as_the_system_writes_it() {
        use os_info::Version::{Custom, Rolling, Semantic, Unknown};
        assert_eq!(version(&Semantic(26, 1, 0)).as_deref(), Some("26.1"));
        assert_eq!(version(&Semantic(26, 1, 2)).as_deref(), Some("26.1.2"));
        assert_eq!(
            version(&Semantic(10, 0, 26100)).as_deref(),
            Some("10.0.26100")
        );
        for other in [Unknown, Rolling(None), Custom("a name".into())] {
            assert_eq!(version(&other), None);
        }
    }

    #[test]
    fn one_kind_of_processor_has_one_name() {
        assert_eq!(arch("aarch64".into()), "arm64");
        assert_eq!(arch("x86_64".into()), "x86_64");
    }

    #[test]
    fn a_distribution_is_named_by_its_own_file() {
        let ubuntu = "PRETTY_NAME=\"Ubuntu 24.04.1 LTS\"\nNAME=\"Ubuntu\"\nVERSION_ID=\"24.04\"\n";
        assert_eq!(
            distribution(ubuntu),
            ("Ubuntu".into(), Some("24.04".into()))
        );
        let arch = "NAME='Arch Linux'\nID=arch\nBUILD_ID=rolling\n";
        assert_eq!(distribution(arch), ("Arch Linux".into(), None));
        let debian = "PRETTY_NAME=\"Debian GNU/Linux 12 (bookworm)\"\nNAME=\"Debian GNU/Linux\"\nVERSION_ID=\"12\"\n";
        assert_eq!(
            distribution(debian),
            ("Debian GNU/Linux".into(), Some("12".into()))
        );
        assert_eq!(distribution(""), ("Linux".into(), None));
    }
}
