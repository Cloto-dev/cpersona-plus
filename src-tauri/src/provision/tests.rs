//! What can be checked without running anything: the shipped lock, each uv call,
//! the launcher's contents, and the reading of uv's output.

use std::collections::{BTreeSet, HashMap};

use super::*;

/// The setup's start of a service and the process screen's have to agree on them.
#[test]
fn the_folder_settings_of_this_app_are_listed_once() {
    fn lists(dir: &Path) -> usize {
        let files = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path());
        let count = |path: PathBuf| match path.is_dir() {
            true => lists(&path),
            false => {
                let text = fs::read_to_string(path).unwrap_or_default();
                let list = concat!("\"CPERSONA_SERVICE_DIR\", ", "\"CPERSONA_DASHBOARD");
                text.matches(list).count()
            }
        };
        files.map(count).sum()
    }
    assert_eq!(lists(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src")), 1);
}

fn lock() -> toml::Table {
    LOCK.parse().expect("uv.lock is TOML")
}

fn packages(lock: &toml::Table) -> Vec<&toml::Table> {
    lock["package"]
        .as_array()
        .expect("uv.lock lists packages")
        .iter()
        .map(|p| p.as_table().expect("a package is a table"))
        .collect()
}

fn s<'a>(t: &'a toml::Table, key: &str) -> Option<&'a str> {
    t.get(key).and_then(toml::Value::as_str)
}

#[test]
fn the_lock_installs_the_cpersona_and_python_the_pyproject_names() {
    let wanted = Wanted::shipped();
    let lock = lock();
    assert_eq!(
        s(&lock, "requires-python"),
        Some(format!("=={}", wanted.python).as_str())
    );
    let cpersona: Vec<_> = packages(&lock)
        .into_iter()
        .filter(|p| s(p, "name") == Some("cpersona"))
        .collect();
    assert_eq!(cpersona.len(), 1, "one CPersona in the lock");
    assert_eq!(s(cpersona[0], "version"), Some(wanted.cpersona.as_str()));
    // `uv sync --frozen` does not compare the lock with the pyproject, so the
    // lock's record of what the pyproject asked for is compared here.
    let root = packages(&lock)
        .into_iter()
        .find(|p| p.get("source").and_then(|s| s.get("virtual")).is_some())
        .expect("the lock has the project itself");
    let asked = root["metadata"]["requires-dist"].as_array().unwrap();
    assert_eq!(asked.len(), 2);
    assert_eq!(asked[0]["name"].as_str(), Some("cpersona"));
    // Without the extra CPersona still installs, and no store is searched by meaning.
    assert_eq!(
        asked[0]["extras"].as_array().unwrap(),
        &["embedding".into()]
    );
    assert_eq!(
        asked[0]["specifier"].as_str(),
        Some(format!("=={}", wanted.cpersona).as_str())
    );
    // Without these a fresh Windows cannot load ONNX Runtime.
    assert_eq!(asked[1]["name"].as_str(), Some("msvc-runtime"));
    assert_eq!(asked[1]["marker"].as_str(), Some("sys_platform == 'win32'"));
}

#[test]
fn every_file_the_lock_names_comes_from_pypi_with_a_sha256() {
    let lock = lock();
    let mut files = 0;
    for package in packages(&lock) {
        let wheels = package.get("wheels").and_then(toml::Value::as_array);
        let sdist = package.get("sdist").into_iter();
        for file in wheels.into_iter().flatten().chain(sdist) {
            let url = file["url"].as_str().unwrap();
            let hash = file["hash"].as_str().unwrap();
            assert!(url.starts_with("https://files.pythonhosted.org/"), "{url}");
            let digest = hash.strip_prefix("sha256:").expect("a SHA-256");
            assert!(
                digest.len() == 64 && digest.chars().all(|c| c.is_ascii_hexdigit()),
                "{hash}"
            );
            files += 1;
        }
    }
    assert!(files > 40, "{files}");
}

/// A computer the app is built for, as Python's environment markers describe it.
struct Computer {
    name: &'static str,
    markers: HashMap<&'static str, &'static str>,
    platform: fn(&str) -> bool,
}

fn computers() -> Vec<Computer> {
    let common = [
        ("implementation_name", "cpython"),
        ("platform_python_implementation", "CPython"),
        ("python_version", "3.13"),
        ("python_full_version", "3.13.18"),
    ];
    let computer = |name, own: [(&'static str, &'static str); 4], platform| Computer {
        name,
        markers: common.iter().chain(own.iter()).copied().collect(),
        platform,
    };
    // Any OS version in a platform tag is accepted: this checks that a build for
    // the processor exists, not the oldest OS it supports.
    fn mac(tag: &str, arch: &str) -> bool {
        tag.starts_with("macosx_")
            && (tag.ends_with(&format!("_{arch}")) || tag.ends_with("_universal2"))
    }
    vec![
        computer(
            "macOS arm64",
            [
                ("sys_platform", "darwin"),
                ("platform_machine", "arm64"),
                ("platform_system", "Darwin"),
                ("os_name", "posix"),
            ],
            |t| mac(t, "arm64"),
        ),
        computer(
            "macOS x64",
            [
                ("sys_platform", "darwin"),
                ("platform_machine", "x86_64"),
                ("platform_system", "Darwin"),
                ("os_name", "posix"),
            ],
            |t| mac(t, "x86_64"),
        ),
        computer(
            "Windows x64",
            [
                ("sys_platform", "win32"),
                ("platform_machine", "AMD64"),
                ("platform_system", "Windows"),
                ("os_name", "nt"),
            ],
            |t| t == "win_amd64",
        ),
        computer(
            "Linux x64",
            [
                ("sys_platform", "linux"),
                ("platform_machine", "x86_64"),
                ("platform_system", "Linux"),
                ("os_name", "posix"),
            ],
            |t| t.starts_with("manylinux") && t.ends_with("_x86_64"),
        ),
    ]
}

/// Whether a wheel installs on CPython 3.13 on `computer`.
fn installs(wheel: &str, computer: &Computer) -> bool {
    let stem = wheel.strip_suffix(".whl").unwrap();
    let parts: Vec<&str> = stem.split('-').collect();
    let n = parts.len();
    let (pythons, abis, platforms) = (parts[n - 3], parts[n - 2], parts[n - 1]);
    let abi3 = abis.split('.').any(|a| a == "abi3");
    let python_ok = pythons.split('.').any(|p| {
        matches!(p, "py3" | "py313" | "cp313")
            || (abi3
                && p.strip_prefix("cp3")
                    .and_then(|m| m.parse::<u32>().ok())
                    .is_some_and(|m| m <= 13))
    });
    let abi_ok = abis
        .split('.')
        .any(|a| matches!(a, "none" | "abi3" | "cp313"));
    let platform_ok = platforms
        .split('.')
        .any(|p| p == "any" || (computer.platform)(p));
    python_ok && abi_ok && platform_ok
}

/// A PEP 508 marker, read just far enough for what uv writes in a lock:
/// comparisons joined by `and` and `or`, with parentheses.
fn marker(text: &str, env: &HashMap<&str, &str>) -> bool {
    let mut tokens = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            chars.next();
        } else if c == '(' || c == ')' {
            tokens.push(c.to_string());
            chars.next();
        } else if c == '\'' || c == '"' {
            chars.next();
            let quoted: String = chars.by_ref().take_while(|&x| x != c).collect();
            tokens.push(format!("'{quoted}"));
        } else if "=!<>~".contains(c) {
            let mut op = String::new();
            while let Some(&x) = chars.peek().filter(|x| "=!<>~".contains(**x)) {
                op.push(x);
                chars.next();
            }
            tokens.push(op);
        } else {
            let mut word = String::new();
            while let Some(&x) = chars
                .peek()
                .filter(|x| x.is_alphanumeric() || **x == '_' || **x == '.')
            {
                word.push(x);
                chars.next();
            }
            assert!(!word.is_empty(), "cannot read the marker {text}");
            tokens.push(word);
        }
    }
    let mut at = 0;
    let value = or(&tokens, &mut at, env);
    assert_eq!(at, tokens.len(), "cannot read the marker {text}");
    value
}

fn or(t: &[String], at: &mut usize, env: &HashMap<&str, &str>) -> bool {
    let mut value = and(t, at, env);
    while t.get(*at).map(String::as_str) == Some("or") {
        *at += 1;
        value |= and(t, at, env);
    }
    value
}

fn and(t: &[String], at: &mut usize, env: &HashMap<&str, &str>) -> bool {
    let mut value = comparison(t, at, env);
    while t.get(*at).map(String::as_str) == Some("and") {
        *at += 1;
        value &= comparison(t, at, env);
    }
    value
}

fn comparison(t: &[String], at: &mut usize, env: &HashMap<&str, &str>) -> bool {
    if t[*at] == "(" {
        *at += 1;
        let value = or(t, at, env);
        assert_eq!(t[*at], ")");
        *at += 1;
        return value;
    }
    let operand = |token: &str| -> String {
        match token.strip_prefix('\'') {
            Some(literal) => literal.to_string(),
            None => env
                .get(token)
                .unwrap_or_else(|| {
                    panic!("the marker names {token}, which this test does not know")
                })
                .to_string(),
        }
    };
    let (left, op, right) = (operand(&t[*at]), t[*at + 1].as_str(), operand(&t[*at + 2]));
    *at += 3;
    let version = |v: &str| -> Vec<u32> { v.split('.').map(|p| p.parse().unwrap()).collect() };
    let numeric = || version(&left).cmp(&version(&right));
    match op {
        "==" => left == right,
        "!=" => left != right,
        "<" => numeric().is_lt(),
        "<=" => numeric().is_le(),
        ">" => numeric().is_gt(),
        ">=" => numeric().is_ge(),
        _ => panic!("the operator {op} is not one this test reads"),
    }
}

#[test]
fn the_marker_reader_reads_what_the_lock_holds() {
    let computers = computers();
    let mac_x64 = &computers[1].markers;
    let win = &computers[2].markers;
    assert!(marker(
        "platform_machine == 'x86_64' and sys_platform != 'linux' and sys_platform != 'win32'",
        mac_x64
    ));
    assert!(!marker(
        "platform_machine != 'x86_64' or sys_platform == 'linux' or sys_platform == 'win32'",
        mac_x64
    ));
    assert!(marker("sys_platform == 'win32'", win));
    assert!(marker(
        "(sys_platform == 'darwin' or os_name == 'nt') and python_full_version >= '3.12'",
        win
    ));
    assert!(!marker("python_version < '3.13'", win));
}

/// Every package `computer` installs, walking the lock's dependencies from the
/// project with their markers and extras, as `(name, version)`.
fn installed_on<'l>(lock: &'l toml::Table, computer: &Computer) -> Vec<&'l toml::Table> {
    let all = packages(lock);
    let find = |name: &str, version: Option<&str>| -> &'l toml::Table {
        let found: Vec<_> = all
            .iter()
            .filter(|p| s(p, "name") == Some(name))
            .filter(|p| version.is_none() || s(p, "version") == version)
            .collect();
        assert_eq!(found.len(), 1, "{name} {version:?} in the lock");
        found[0]
    };
    let root = *all
        .iter()
        .find(|p| p.get("source").and_then(|s| s.get("virtual")).is_some())
        .unwrap();
    let mut seen: BTreeSet<(String, String, String)> = BTreeSet::new();
    let mut out: Vec<&toml::Table> = Vec::new();
    let mut queue: Vec<(&toml::Table, Vec<String>)> = vec![(root, Vec::new())];
    while let Some((package, extras)) = queue.pop() {
        let name = s(package, "name").unwrap().to_string();
        let version = s(package, "version").unwrap_or_default().to_string();
        let mut groups: Vec<&toml::Value> = package.get("dependencies").into_iter().collect();
        let mut fresh = seen.insert((name.clone(), version.clone(), String::new()));
        for extra in &extras {
            fresh |= seen.insert((name.clone(), version.clone(), extra.clone()));
            groups.extend(
                package
                    .get("optional-dependencies")
                    .and_then(|o| o.get(extra)),
            );
        }
        if !fresh {
            continue;
        }
        if !std::ptr::eq(package, root) && !out.iter().any(|p| std::ptr::eq(*p, package)) {
            out.push(package);
        }
        for dep in groups.iter().flat_map(|g| g.as_array().unwrap()) {
            let dep = dep.as_table().unwrap();
            if !s(dep, "marker").is_none_or(|m| marker(m, &computer.markers)) {
                continue;
            }
            let extras = dep
                .get("extra")
                .and_then(toml::Value::as_array)
                .map(|e| e.iter().map(|x| x.as_str().unwrap().to_string()).collect())
                .unwrap_or_default();
            queue.push((find(s(dep, "name").unwrap(), s(dep, "version")), extras));
        }
    }
    out
}

/// The names of a package's wheels.
fn wheels(package: &toml::Table) -> Vec<&str> {
    let wheels = package.get("wheels").and_then(toml::Value::as_array);
    let urls = wheels.into_iter().flatten().map(|w| w["url"].as_str());
    urls.map(|url| url.unwrap().rsplit('/').next().unwrap())
        .collect()
}

#[test]
fn every_computer_the_app_is_built_for_gets_a_wheel_for_every_package_it_installs() {
    let lock = lock();
    for computer in computers() {
        let installed = installed_on(&lock, &computer);
        assert!(
            installed.iter().any(|p| s(p, "name") == Some("cpersona")),
            "{}",
            computer.name
        );
        for package in installed {
            let wheels = wheels(package);
            assert!(
                wheels.iter().any(|w| installs(w, &computer)),
                "{} {} has no wheel for {} (the app builds nothing from source); it has {wheels:?}",
                s(package, "name").unwrap(),
                s(package, "version").unwrap(),
                computer.name,
            );
        }
    }
}

/// The oldest macOS a wheel installs on, as `(major, minor)`, by its tags for `mac`.
fn oldest_macos(wheel: &str, mac: &Computer) -> (u32, u32) {
    let platforms = wheel.strip_suffix(".whl").unwrap().rsplit('-').next();
    let version = |tag: &str| {
        let mut parts = tag.strip_prefix("macosx_")?.split('_');
        let mut number = || parts.next()?.parse().ok();
        Some((number()?, number()?))
    };
    let mut tags: Vec<_> = platforms.unwrap().split('.').collect();
    tags.retain(|tag| *tag == "any" || (mac.platform)(tag));
    let versions = tags.into_iter().map(|tag| version(tag).unwrap_or_default());
    versions.min().unwrap()
}

/// macOS refuses to open the app on a version older than the one it names. On such a Mac the
/// setup could not install CPersona.
#[test]
fn the_app_asks_for_the_oldest_macos_every_package_has_a_wheel_for() {
    let lock = lock();
    let mut macs = computers();
    macs.retain(|computer| computer.markers["sys_platform"] == "darwin");
    let needed = macs.iter().flat_map(|mac| {
        installed_on(&lock, mac).into_iter().map(move |package| {
            let mut fit = wheels(package);
            fit.retain(|wheel| installs(wheel, mac));
            let oldest = fit.into_iter().map(|wheel| oldest_macos(wheel, mac));
            oldest.min().unwrap()
        })
    });
    let (major, minor) = needed.max().unwrap();
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    assert_eq!(
        config["bundle"]["macOS"]["minimumSystemVersion"],
        format!("{major}.{minor}")
    );
}

/// The last cryptography with an Intel Mac wheel has published advisories, so Intel Macs
/// get none, and every other computer one that is past them.
#[test]
fn intel_macs_get_no_cryptography_and_the_others_a_fixed_one() {
    let lock = lock();
    for computer in computers() {
        let installed = installed_on(&lock, &computer);
        let version = installed
            .iter()
            .find(|p| s(p, "name") == Some("cryptography"))
            .map(|p| s(p, "version").unwrap());
        let major = version.map(|v| v.split('.').next().unwrap().parse::<u32>().unwrap());
        match computer.name {
            "macOS x64" => assert_eq!(version, None),
            name => assert!(major >= Some(50), "{name}: {version:?}"),
        }
    }
}

#[test]
fn the_wheel_reader_tells_a_wheel_for_another_computer_or_python() {
    let computers = computers();
    let (arm, intel, win, linux) = (&computers[0], &computers[1], &computers[2], &computers[3]);
    assert!(installs("x-1-py3-none-any.whl", linux));
    assert!(installs("x-1-cp39-abi3-macosx_10_9_universal2.whl", intel));
    assert!(installs("x-1-cp311-abi3-macosx_11_0_arm64.whl", arm));
    assert!(!installs("x-1-cp311-abi3-macosx_11_0_arm64.whl", intel));
    assert!(!installs("x-1-cp315-abi3.abi3t-win_amd64.whl", win));
    assert!(!installs("x-1-cp313-cp313t-win_amd64.whl", win));
    assert!(!installs("x-1-cp312-cp312-win_amd64.whl", win));
    assert!(!installs("x-1-cp313-cp313-musllinux_1_2_x86_64.whl", linux));
    assert!(installs(
        "x-1-cp313-cp313-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
        linux
    ));
}

/// `text` with `from` replaced, which must be in it.
fn replaced(text: &str, from: &str, to: &str) -> String {
    assert!(text.contains(from), "{from:?} is not in the text");
    text.replace(from, to)
}

#[test]
fn the_shipped_files_name_exact_versions_and_a_change_to_what_they_say_is_another_version() {
    let wanted = Wanted::shipped();
    assert!(wanted.cpersona.starts_with(char::is_numeric), "{wanted:?}");
    assert!(
        Version::parse(&wanted.cpersona).is_some(),
        "the version can be compared: {wanted:?}"
    );
    assert!(wanted.python.starts_with("3.13."), "{wanted:?}");
    assert_eq!(wanted.fingerprint.len(), 64);
    let relocked = Wanted::parse(PYPROJECT, &format!("{LOCK}\n")).unwrap();
    assert_eq!(relocked.cpersona, wanted.cpersona);
    assert_ne!(relocked.fingerprint, wanted.fingerprint);
    let moved = replaced(
        PYPROJECT,
        &format!("cpersona[embedding]=={}", wanted.cpersona),
        "cpersona[embedding]==9.9.9",
    );
    let moved = Wanted::parse(&moved, LOCK).unwrap();
    assert_eq!(moved.cpersona, "9.9.9");
    assert_ne!(moved.fingerprint, wanted.fingerprint);
    // A setting uv reads changes it too.
    let overridden = replaced(PYPROJECT, "\"cryptography; ", "\"cryptography<51; ");
    assert_ne!(
        Wanted::parse(&overridden, LOCK).unwrap().fingerprint,
        wanted.fingerprint
    );
    // Comments and spacing are not what is installed.
    let reworded = replaced(
        PYPROJECT,
        "# The CPersona version",
        "# Which CPersona version",
    );
    let reworded = replaced(&reworded, "\n[project]\n", "\n\n[project]  # the project\n");
    let reworded = replaced(&reworded, "package = false", "package   =   false");
    assert_eq!(
        Wanted::parse(&reworded, LOCK).unwrap().fingerprint,
        wanted.fingerprint
    );
}

/// Installed releases carry the fingerprint an earlier build of the app made, so
/// the same files must give the same one in every build. The expected value was
/// worked out apart from this code, from the form `canonical` describes. When this
/// fails, the form has changed, and every user's next setup would download
/// everything again: put the form back rather than change the value.
#[test]
fn the_same_files_have_the_same_fingerprint_in_every_build_of_the_app() {
    const FINGERPRINT: &str = "b0b804225b4501a14d674177afec74172b0fac5beada29ba4bcf5712ea08b9d2";
    let lock = "version = 1\n";
    let first = r#"
# Keys out of order, and each kind of value the form has.
[project]
version = "0"
name = "sample"
requires-python = "==3.13.1"
dependencies = ["cpersona==1.2.3"]

[tool.uv]
package = false
environments = [
  "sys_platform == 'win32'",
  "\"quoted\" \\ caf\u00E9\n",
]
constraint-dependencies = []
concurrent = { downloads = 4 }

[[tool.uv.index]]
url = "https://example.com"
"#;
    // The same contents, spelled another way.
    let second = r#"
[tool.uv]
index = [{ url = 'https://example.com' }]
concurrent.downloads = 0x4
constraint-dependencies = [ ]
environments = ["sys_platform == 'win32'", '''"quoted" \ café
''']
package = false
[project]
dependencies = [ 'cpersona==1.2.3', ]  # exactly this one
name = 'sample'
requires-python = '==3.13.1'
version = '0'
"#;
    for text in [first, second] {
        assert_eq!(Wanted::parse(text, lock).unwrap().fingerprint, FINGERPRINT);
    }
}

#[test]
fn the_form_the_fingerprint_is_made_from_tells_any_two_contents_apart() {
    let form = |text: &str| canonical(&toml::Value::Table(text.parse().unwrap()));
    assert_eq!(
        form("b = [1, true]\na = 'é'").unwrap(),
        "t2:k1:as2:ék1:ba2:i1:1b4:true"
    );
    let different = [
        "a = 1",
        "a = '1'",
        "a = true",
        "a = 'true'",
        "a = [1]",
        "a = ['1']",
        "a = [[1]]",
        "a = ['x', 'y']",
        "a = ['y', 'x']",
        "a = ['xy']",
        "a = ['xs1:y']",
        "a = { x = 1 }",
        "a = { y = 1 }",
        "a = {}",
        "a = []",
        "b = 1",
        "a = 1\nb = 1",
    ];
    let forms: BTreeSet<_> = different.iter().map(|text| form(text).unwrap()).collect();
    assert_eq!(forms.len(), different.len(), "{forms:?}");
    // A kind it has no form for is refused, not left out.
    for text in ["a = 1.5", "a = 2026-01-02", "a = [{ b = 1.5 }]"] {
        assert!(form(text).is_err(), "{text}");
    }
}

#[test]
fn versions_are_ordered_as_pep_440_orders_them() {
    let ascending = [
        "2.7.0.dev1",
        "2.7.0a1",
        "2.7.0a2.dev1",
        "2.7.0a2",
        "2.7.0b1",
        "2.7.0b2",
        "2.7.0rc1",
        "2.7.0",
        "2.7.0.post1",
        "2.7.1",
        "2.9.0",
        "2.10.0",
        "10.0.0",
    ];
    for (i, a) in ascending.iter().enumerate() {
        for (j, b) in ascending.iter().enumerate() {
            assert_eq!(newer(a, b), i > j, "{a} against {b}");
            assert_eq!(older(a, b), i < j, "{a} against {b}");
        }
    }
    assert!(!newer("2.7", "2.7.0") && !newer("2.7.0", "2.7"));
    // A version that cannot be read is not known to be older.
    for unread in ["1!2.0", "2.7.0+local", "2.7.0-beta", "2.7.0a", "2.7.", "v2"] {
        assert!(Version::parse(unread).is_none(), "{unread}");
        assert!(newer(unread, "2.7.0"), "{unread}");
        assert!(!older(unread, "9.0.0") && !older("1.0", unread), "{unread}");
    }
    assert!(!newer("2.7.0+local", "2.7.0+local"));
}

#[test]
fn a_pyproject_without_exact_pins_is_refused() {
    let read = |python: &str, cpersona: &str| {
        let text = format!(
            "[project]\nname = \"x\"\nversion = \"0\"\n\
             requires-python = \"{python}\"\ndependencies = [\"{cpersona}\"]\n"
        );
        Wanted::parse(&text, "").map(|wanted| (wanted.cpersona, wanted.python))
    };
    assert!(read(">=3.13", "cpersona==2.7.0").is_err());
    for loose in ["cpersona>=2.7", "cpersona[x]>=2.7", "cpersona-x==2.7.0"] {
        assert!(read("==3.13.18", loose).is_err(), "{loose}");
    }
    for exact in ["cpersona==2.7.0", "cpersona[x]==2.7.0"] {
        let named = Ok(("2.7.0".to_owned(), "3.13.18".to_owned()));
        assert_eq!(read("==3.13.18", exact), named, "{exact}");
    }
}

fn os(pairs: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    pairs.iter().map(|(k, v)| (k.into(), v.into())).collect()
}

/// Text as these tests spell it: a path with `/` between its parts on every
/// system, as none of the values here has a `\` of its own.
fn text(value: &OsStr) -> String {
    value.to_str().unwrap().replace('\\', "/")
}

fn value(env: &[(OsString, OsString)], name: &str) -> Option<String> {
    env.iter().find(|(k, _)| k == name).map(|(_, v)| text(v))
}

fn strings(args: &[OsString]) -> Vec<String> {
    args.iter().map(|a| text(a)).collect()
}

/// An environment with something of everything that has to go or stay.
fn inherited() -> Vec<(OsString, OsString)> {
    os(&[
        ("PATH", "/usr/bin"),
        ("HOME", "/home/someone"),
        ("HTTPS_PROXY", "http://proxy:8080"),
        ("SSL_CERT_FILE", "/etc/company.pem"),
        ("UV_INDEX", "https://elsewhere.example/simple"),
        (
            "UV_PYTHON_INSTALL_DIR",
            "/home/someone/.local/share/uv/python",
        ),
        ("PIP_INDEX_URL", "https://elsewhere.example/simple"),
        ("PYTHONHOME", "/opt/other"),
        ("PYTHONPATH", "/opt/other/lib"),
        ("VIRTUAL_ENV", "/home/someone/venv"),
        ("CONDA_PREFIX", "/opt/conda"),
        ("LD_LIBRARY_PATH", "/tmp/.mount_app/usr/lib"),
        ("CPERSONA_DB_PATH", "/home/someone/real.db"),
        ("CPERSONA_SERVICE_DIR", "/home/someone/.cpersona/services"),
        ("EMBEDDING_API_KEY", "fixture-key"),
    ])
}

fn fixture() -> (Layout, Release, Wanted) {
    let layout = Layout::new(PathBuf::from("/data/app"), Os::Unix);
    let release = layout.release("2.7.0b1-1");
    let wanted = Wanted {
        cpersona: "2.7.0b1".into(),
        python: "3.13.18".into(),
        fingerprint: "f".repeat(64),
    };
    (layout, release, wanted)
}

#[test]
fn uv_runs_in_an_environment_of_the_apps_own_with_the_users_proxy() {
    let (layout, release, wanted) = fixture();
    let uv = Path::new("/app/cpersona-plus-uv");
    for call in [
        python_install(uv, &inherited(), &layout, &release, &wanted),
        sync(uv, &inherited(), &layout, &release, &wanted, false),
        sync(uv, &inherited(), &layout, &release, &wanted, true),
    ] {
        let env = &call.env;
        assert_eq!(call.program, uv);
        assert_eq!(call.limit, None);
        for gone in [
            "PIP_INDEX_URL",
            "PYTHONHOME",
            "PYTHONPATH",
            "VIRTUAL_ENV",
            "CONDA_PREFIX",
            "LD_LIBRARY_PATH",
            "CPERSONA_DB_PATH",
            "EMBEDDING_API_KEY",
            "UV_INDEX",
        ] {
            assert_eq!(value(env, gone).as_deref(), None, "{gone}");
        }
        for (kept, v) in [
            ("PATH", "/usr/bin"),
            ("HOME", "/home/someone"),
            ("HTTPS_PROXY", "http://proxy:8080"),
            ("SSL_CERT_FILE", "/etc/company.pem"),
            ("UV_NO_CONFIG", "1"),
            ("UV_SYSTEM_CERTS", "1"),
            ("UV_CACHE_DIR", "/data/app/runtime/cache/uv"),
            ("UV_PYTHON_CACHE_DIR", "/data/app/runtime/cache/python"),
            // Both stages: the packages stage finds the release's Python only here.
            (
                "UV_PYTHON_INSTALL_DIR",
                "/data/app/runtime/2.7.0b1-1/python",
            ),
        ] {
            assert_eq!(value(env, kept).as_deref(), Some(v), "{kept}");
        }
        let names: Vec<_> = env.iter().map(|(k, _)| k).collect();
        let unique: BTreeSet<_> = names.iter().collect();
        assert_eq!(names.len(), unique.len(), "each variable once: {names:?}");
    }
}

#[cfg(unix)]
type Variables = std::collections::BTreeMap<OsString, OsString>;

/// `env` as the start of an AppImage leaves it, whose folder is `real` and which is told of it
/// as `told`: the runtime, then linuxdeploy-plugin-gtk.sh, which Tauri's bundler has, and last
/// AppRun.
#[cfg(unix)]
fn in_an_appimage(mut env: Variables, real: &Path, told: &Path) -> Variables {
    let (real, told) = (real.to_str().unwrap(), told.to_str().unwrap());
    for (name, value) in [
        ("APPIMAGE", "/home/someone/CPersona-plus.AppImage"),
        ("APPDIR", "TOLD"),
        ("ARGV0", "./CPersona-plus.AppImage"),
        ("OWD", "/home/someone"),
        ("GTK_DATA_PREFIX", "TOLD"),
        ("GTK_THEME", "Adwaita:light"),
        ("XDG_DATA_DIRS", "TOLD/usr/share:/usr/share:BEFORE"),
        ("GSETTINGS_SCHEMA_DIR", "TOLD//usr/share/glib-2.0/schemas"),
        ("GI_TYPELIB_PATH", "TOLD//usr/lib/girepository-1.0"),
        ("GIO_MODULE_DIR", "TOLD//usr/lib/gio/modules"),
        ("GTK_EXE_PREFIX", "TOLD//usr"),
        ("GTK_PATH", "TOLD//usr/lib/gtk-3.0"),
        (
            "GTK_IM_MODULE_FILE",
            "TOLD//usr/lib/gtk-3.0/3.0.0/immodules.cache",
        ),
        (
            "GDK_PIXBUF_MODULE_FILE",
            "TOLD//usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache",
        ),
        ("PATH", "REAL/usr/bin/:REAL/usr/sbin/:REAL/bin/:BEFORE"),
        ("LD_LIBRARY_PATH", "REAL/usr/lib/:REAL/lib64/:BEFORE"),
        ("XDG_DATA_DIRS", "REAL/usr/share/:BEFORE"),
        (
            "GSETTINGS_SCHEMA_DIR",
            "REAL/usr/share/glib-2.0/schemas/:BEFORE",
        ),
        ("QT_PLUGIN_PATH", "REAL/usr/lib/qt5/plugins/:BEFORE"),
        (
            "PERLLIB",
            "REAL/usr/share/perl5/:REAL/usr/lib/perl5/:BEFORE",
        ),
        ("PYTHONHOME", "REAL/usr/"),
        ("PYTHONPATH", "REAL/usr/share/pyshared/:BEFORE"),
        ("PYTHONDONTWRITEBYTECODE", "1"),
        ("GST_PLUGIN_SYSTEM_PATH", "REAL/usr/lib/gstreamer:BEFORE"),
        (
            "GST_PLUGIN_SYSTEM_PATH_1_0",
            "REAL/usr/lib/gstreamer-1.0:BEFORE",
        ),
    ] {
        let before = env.get(OsStr::new(name)).cloned().unwrap_or_default();
        let value = value.replace("REAL", real).replace("TOLD", told);
        let value = value.replace("BEFORE", before.to_str().unwrap());
        env.insert(name.into(), value.into());
    }
    env
}

#[cfg(unix)]
#[test]
fn a_program_gets_nothing_that_an_appimage_sets_for_the_app() {
    let there = std::env::temp_dir().join(format!("cpersona-plus-appimage-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&there);
    std::fs::create_dir_all(there.join("mounted/usr/bin")).unwrap();
    // As where the folder for temporary files is a link.
    std::os::unix::fs::symlink(there.join("mounted"), there.join("told")).unwrap();
    let real = std::fs::canonicalize(there.join("mounted")).unwrap();
    let app = real.join("usr/bin/cpersona-plus");
    let set = |set: &[(&str, &str)]| {
        let env = set.iter().map(|(n, v)| (n.into(), v.into()));
        env.collect::<Variables>()
    };
    let same = [
        ("HOME", "/home/someone"),
        ("HTTPS_PROXY", "http://proxy:8080"),
        ("PATH", "/home/someone/bin:/usr/bin"),
    ];
    let data = |dirs| [&same[..], &[("XDG_DATA_DIRS", dirs)]].concat();
    for users in [
        set(&same),
        set(&data("/usr/local/share:/usr/share")),
        set(&data("/usr/share")),
        set(&[&same[..], &[("LD_LIBRARY_PATH", "/opt/theirs")]].concat()),
    ] {
        // The version before is another AppImage, and still there when it starts the next.
        let old = |name| there.join(name);
        let updated = |name| in_an_appimage(users.clone(), &old(name), &old(name));
        for before in [
            users.clone(),
            updated(".mount_CPersoAAAAAA"),
            updated("appimage_extracted_0123456789abcdef"),
        ] {
            let env = in_an_appimage(before, &real, &there.join("told"));
            let given = outside_appimage(env.clone().into_iter().collect(), &app);
            assert_eq!(given.into_iter().collect::<Variables>(), users);
            // Started by another program that is in an AppImage, whose settings are not this
            // app's.
            let env: Vec<_> = env.into_iter().collect();
            let installed = Path::new("/usr/bin/cpersona-plus");
            assert_eq!(outside_appimage(env.clone(), installed), env);
        }
    }
    std::fs::remove_dir_all(&there).unwrap();
}

#[test]
fn a_command_of_cpersona_gets_the_users_home_and_proxy_and_no_other_settings() {
    let env = command_env(&inherited());
    let mut names: Vec<_> = env.iter().map(|(k, _)| k.to_str().unwrap()).collect();
    names.sort_unstable();
    assert_eq!(
        names,
        ["HOME", "HTTPS_PROXY", "PATH", "PYTHONUTF8", "SSL_CERT_FILE"]
    );
    assert_eq!(value(&env, "HOME").as_deref(), Some("/home/someone"));
}

#[test]
fn each_uv_call_installs_exactly_what_the_lock_names_into_the_release() {
    let (layout, release, wanted) = fixture();
    let uv = Path::new("/app/cpersona-plus-uv");
    let python = python_install(uv, &[], &layout, &release, &wanted);
    assert_eq!(
        strings(&python.args),
        [
            "python",
            "install",
            "3.13.18",
            "--install-dir",
            "/data/app/runtime/2.7.0b1-1/python",
            "--no-bin",
            "--no-registry",
            "--color",
            "never"
        ]
    );
    let common = [
        "sync",
        "--frozen",
        "--no-dev",
        "--no-build",
        "--managed-python",
        "--no-python-downloads",
        "--python",
        "3.13.18",
        "--project",
        "/data/app/runtime/2.7.0b1-1",
        "--color",
        "never",
    ];
    let packages = sync(uv, &[], &layout, &release, &wanted, false);
    assert_eq!(strings(&packages.args), common);
    let dry = sync(uv, &[], &layout, &release, &wanted, true);
    let mut expected = common.to_vec();
    expected.extend([
        "--dry-run",
        "--output-format",
        "json",
        "--preview-features",
        "json-output",
    ]);
    assert_eq!(strings(&dry.args), expected);
}

#[test]
fn the_checks_run_with_a_home_of_their_own_and_the_launcher_check_keeps_pythons_settings() {
    let (layout, release, _) = fixture();
    let home = Path::new("/tmp/check");
    let import = import_check(&release, &inherited(), home);
    assert_eq!(
        import.program,
        Path::new("/data/app/runtime/2.7.0b1-1/.venv/bin/python")
    );
    assert_eq!(strings(&import.args)[..2], ["-I", "-c"]);
    assert!(strings(&import.args)[2].contains("import importlib.metadata, cpersona.server"));
    assert!(import.limit.is_some());
    let launch = launcher_check(&layout.launcher(), &inherited(), home);
    assert_eq!(launch.program, Path::new("/data/app/bin/cpersona"));
    assert_eq!(strings(&launch.args), ["service", "list"]);
    for call in [&import, &launch] {
        assert_eq!(value(&call.env, "HOME").as_deref(), Some("/tmp/check"));
        assert_eq!(
            value(&call.env, "USERPROFILE").as_deref(),
            Some("/tmp/check")
        );
        assert_eq!(
            value(&call.env, "CPERSONA_SERVICE_DIR").as_deref(),
            Some("/tmp/check/services")
        );
        assert_eq!(value(&call.env, "CPERSONA_DB_PATH").as_deref(), None);
        assert_eq!(value(&call.env, "EMBEDDING_API_KEY").as_deref(), None);
        assert_eq!(
            value(&call.env, "HTTPS_PROXY").as_deref(),
            Some("http://proxy:8080")
        );
    }
    // The import check reads the release as it is; the launcher check starts it as
    // an AI app would, with whatever Python settings this computer has.
    assert_eq!(value(&import.env, "PYTHONHOME").as_deref(), None);
    assert_eq!(
        value(&launch.env, "PYTHONHOME").as_deref(),
        Some("/opt/other")
    );
    assert_eq!(
        value(&launch.env, "PYTHONPATH").as_deref(),
        Some("/opt/other/lib")
    );
}

#[test]
fn a_command_on_the_users_services_carries_no_store_settings_of_this_process() {
    let (layout, _, _) = fixture();
    let mut env = inherited();
    env.extend(os(&[
        ("CPERSONA_TRANSPORT", "streamable-http"),
        (
            "CPERSONA_DASHBOARD_STORES_PATH",
            "/home/someone/stores.json",
        ),
    ]));
    let limit = std::time::Duration::from_secs(7);
    let call = cpersona_call(
        &layout.launcher(),
        &env,
        &["service", "hold", "/a b.db"],
        limit,
    );
    assert_eq!(call.program, layout.launcher());
    assert_eq!(strings(&call.args), ["service", "hold", "/a b.db"]);
    assert_eq!(call.limit, Some(limit));
    // A service it started is the AI apps' too, and goes on where the command is stopped.
    assert!(!call.whole);
    for gone in [
        "CPERSONA_DB_PATH",
        "CPERSONA_TRANSPORT",
        "EMBEDDING_API_KEY",
        "LD_LIBRARY_PATH",
        "PYTHONHOME",
    ] {
        assert_eq!(value(&call.env, gone), None, "{gone}");
    }
    // The app looks for services and stores where these say, so the command does too.
    for (kept, said) in [
        ("CPERSONA_SERVICE_DIR", "/home/someone/.cpersona/services"),
        (
            "CPERSONA_DASHBOARD_STORES_PATH",
            "/home/someone/stores.json",
        ),
        ("HOME", "/home/someone"),
        ("HTTPS_PROXY", "http://proxy:8080"),
    ] {
        assert_eq!(value(&call.env, kept).as_deref(), Some(said), "{kept}");
    }
}

#[test]
fn windows_paths_use_the_environments_scripts_folder() {
    let layout = Layout::new(PathBuf::from("/data/app"), Os::Windows);
    let release = layout.release("2.7.0b1-1");
    assert_eq!(layout.launcher(), Path::new("/data/app/bin/cpersona.exe"));
    assert_eq!(
        release.python(),
        Path::new("/data/app/runtime/2.7.0b1-1/.venv/Scripts/python.exe")
    );
    assert_eq!(
        release.console_script(),
        Path::new("/data/app/runtime/2.7.0b1-1/.venv/Scripts/cpersona.exe")
    );
}

// The script is the launcher for macOS and Linux, whose paths it spells.
#[cfg(unix)]
#[test]
fn a_launcher_names_its_release_and_starts_its_python_on_cpersona() {
    let layout = Layout::new(PathBuf::from("/Users/a b/it's here"), Os::Unix);
    let release = layout.release("2.7.0b1-3");
    let script = String::from_utf8(release.launcher().unwrap()).unwrap();
    assert!(script.starts_with("#!/bin/sh\n"), "{script}");
    assert_eq!(marked_release(script.as_bytes()), Some("2.7.0b1-3"));
    assert!(script.contains("unset PYTHONHOME PYTHONPATH\n"), "{script}");
    assert!(
        script.ends_with(
            "exec '/Users/a b/it'\\''s here/runtime/2.7.0b1-3/.venv/bin/python' -P -m cpersona \"$@\"\n"
        ),
        "{script}"
    );
    assert_eq!(marked_release(b"#!/bin/sh\nexec cpersona\n"), None);
    assert_eq!(
        marked_release(b"# cpersona-plus release: ../elsewhere\n"),
        None
    );
}

#[test]
fn a_windows_launcher_names_the_release_whose_python_it_holds() {
    // As uv 0.14.0 writes one: its own program, the Python's path as it is, and
    // the script to run, whose first line holds the path again.
    let launcher = |python: &str| -> Vec<u8> {
        let mut out = b"MZ\x90\0\x03\xff\\\xfe/\0".to_vec();
        out.extend_from_slice(python.as_bytes());
        out.extend_from_slice(b"\0\0PK\x03\x04__main__.py#!");
        out.extend_from_slice(python.as_bytes());
        out.extend_from_slice(b"\nimport sys\n");
        out
    };
    for (python, named) in [
        (
            r"C:\Users\a b\AppData\Local\app\runtime\2.8.0-12\.venv\Scripts\python.exe",
            Some("2.8.0-12"),
        ),
        // Folders above it that look like a release.
        (
            r"D:\9.0.0-1\runtime\9.0.0-2\.venv\app\runtime\2.7.0b1-3\.venv\Scripts\python.exe",
            Some("2.7.0b1-3"),
        ),
        (
            r"C:\utilisateurs\Zoé\app/runtime/2.8.0-1/.venv/Scripts/python.exe",
            Some("2.8.0-1"),
        ),
        // Pythons of no release.
        (r"C:\work\cpersona\.venv\Scripts\python.exe", None),
        (r"C:\work\Zoé-1\.venv\Scripts\python.exe", None),
        (r"C:\app\runtime\2.8.0-1\.venv2\Scripts\python.exe", None),
        (r"C:\app\runtime\2.8.0-1\python\python.exe", None),
        (r"C:\Python313\python.exe", None),
    ] {
        assert_eq!(embedded_release(&launcher(python)), named, "{python}");
    }
    assert_eq!(embedded_release(b""), None);
    assert_eq!(embedded_release(br"2.8.0-1\"), None);
}

#[test]
fn release_names_are_numbered_per_version_and_never_reused_while_one_exists() {
    let root = std::env::temp_dir().join(format!("cpp-prov-names-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let layout = Layout::new(root.clone(), Os::Unix);
    assert_eq!(layout.next_release("2.7.0b1").name, "2.7.0b1-1");
    for name in [
        "2.7.0b1-1",
        "2.7.0b1-4",
        "2.7.0b2-1",
        "cache",
        "not-a-release-x",
    ] {
        fs::create_dir_all(layout.runtime().join(name)).unwrap();
    }
    assert_eq!(layout.next_release("2.7.0b1").name, "2.7.0b1-5");
    assert_eq!(layout.next_release("2.7.0b2").name, "2.7.0b2-2");
    let names: Vec<_> = layout.releases().into_iter().map(|r| r.name).collect();
    assert_eq!(names, ["2.7.0b1-1", "2.7.0b1-4", "2.7.0b2-1"]);
    assert_eq!(release_number("2.7.0b1-12"), Some(("2.7.0b1", 12)));
    assert_eq!(release_number("2.7.0b1"), None);
    assert_eq!(release_number("../x-1"), None);
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn ready_json_from_a_later_app_with_more_fields_is_still_read() {
    let ready: Ready = serde_json::from_str(
        r#"{"cpersona":"2.7.0","python":"3.13.18","fingerprint":"ab","finished_at":5,"later":{"x":1}}"#,
    )
    .unwrap();
    assert_eq!(ready.cpersona, "2.7.0");
    let old: Ready =
        serde_json::from_str(r#"{"cpersona":"2.7.0","python":"3.13.18","fingerprint":"ab"}"#)
            .unwrap();
    assert_eq!(old.finished_at, 0);
}

/// uv 0.14.0's lines for the Python stage, as it wrote them to a file.
const PYTHON_LINES: [&str; 4] = [
    "Downloading cpython-3.13.18-macos-aarch64-none (download) (21.9MiB)",
    " Downloaded cpython-3.13.18-macos-aarch64-none (download)",
    "Extracting cpython-3.13.18-macos-aarch64-none (extract) (21.9MiB)",
    " Extracted cpython-3.13.18-macos-aarch64-none (extract)",
];

#[test]
fn the_size_uv_announces_is_read_from_its_download_line() {
    assert_eq!(download_size(PYTHON_LINES[0]), Some(22_963_814));
    assert_eq!(download_size("Downloading numpy (5.0KiB)"), Some(5_120));
    assert_eq!(
        download_size(
            "\u{1b}[1m\u{1b}[36mDownloading\u{1b}[39m\u{1b}[0m x \u{1b}[2m(1.5GiB)\u{1b}[0m"
        ),
        Some(1_610_612_736)
    );
    assert_eq!(download_size(PYTHON_LINES[1]), None);
    assert_eq!(download_size(PYTHON_LINES[2]), None);
    assert_eq!(download_size("Downloading x (lots)"), None);
    assert!(unpacking(PYTHON_LINES[2]));
    assert!(!unpacking(PYTHON_LINES[0]));
}

#[test]
fn python_progress_grows_to_its_total_and_unpacking_has_no_amount() {
    let mut meter = PythonMeter::default();
    // Before uv names a size, there is no amount to give.
    assert_eq!(meter.tick(100), None);
    let total = download_size(PYTHON_LINES[0]).unwrap();
    let first = meter.line(PYTHON_LINES[0], 0).unwrap();
    assert_eq!(
        first,
        Progress {
            stage: Stage::Python,
            done: Some(0),
            total: Some(total),
            unit: Some(Unit::Bytes),
        }
    );
    let mut seen = vec![first];
    // A file that grows, shrinks (a temporary file renamed) and passes the
    // rounded total.
    for cached in [1_000, 9_000_000, 4_000, total + 10_000, 0] {
        seen.extend(meter.tick(cached));
    }
    let done: Vec<u64> = seen.iter().map(|p| p.done.unwrap()).collect();
    assert_eq!(done, [0, 1_000, 9_000_000, total]);
    assert_eq!(meter.line(PYTHON_LINES[1], total), None);
    assert_eq!(
        meter.line(PYTHON_LINES[2], total),
        Some(Progress::unknown(Stage::Python))
    );
    assert_eq!(meter.tick(total), None);
    assert_eq!(meter.line(PYTHON_LINES[3], total), None);

    // A download that ends between two ticks is measured at uv's next line.
    let mut meter = PythonMeter::default();
    meter.line(PYTHON_LINES[0], 0);
    meter.tick(10_000_000);
    let complete = meter.line(PYTHON_LINES[1], total).unwrap();
    assert_eq!(complete.done, Some(total));
}

/// The shape of `uv sync --dry-run --output-format json` in uv 0.14.0
/// (crates/uv-project-commands/src/sync.rs, crates/uv-install-operations/src/report.rs).
fn dry_run(schema: &str) -> Vec<u8> {
    serde_json::json!({
        "schema": {"version": schema},
        "target": "project",
        "sync": {
            "environment": {"path": "/x/.venv"},
            "action": "create",
            "changes": [
                {"name": "anyio", "version": "4.16.0", "action": "installed"},
                {"name": "numpy", "version": "2.4.0", "action": "installed"},
                {"name": "old", "version": "1.0", "action": "removed"},
            ],
        },
        "lock": null,
        "dry_run": true,
    })
    .to_string()
    .into_bytes()
}

#[test]
fn the_packages_to_install_are_read_from_uvs_dry_run_until_its_form_changes() {
    assert_eq!(
        planned(&dry_run("preview")),
        Some(vec!["anyio".into(), "numpy".into()])
    );
    assert_eq!(planned(&dry_run("v1")), None);
    assert_eq!(planned(b"Would install 2 packages"), None);
    assert_eq!(
        planned(br#"{"schema":{"version":"preview"},"sync":{}}"#),
        None
    );
}

#[test]
fn a_package_counts_as_fetched_once_its_cache_folder_has_an_http_file() {
    let cache = std::env::temp_dir().join(format!("cpp-prov-cache-{}", std::process::id()));
    let _ = fs::remove_dir_all(&cache);
    let pypi = cache.join("wheels-v8").join("pypi");
    let names: Vec<String> = ["anyio", "numpy", "idna"].map(String::from).to_vec();
    assert_eq!(fetched(&cache, &names), 0);
    fs::create_dir_all(pypi.join("anyio")).unwrap();
    fs::write(
        pypi.join("anyio").join("anyio-4.16.0-py3-none-any.http"),
        b"",
    )
    .unwrap();
    // Still coming in, or refused for its hash: only a lock.
    fs::create_dir_all(pypi.join("numpy")).unwrap();
    fs::write(pypi.join("numpy").join("numpy-2.4.0-cp313.lock"), b"").unwrap();
    // A package not planned does not count.
    fs::create_dir_all(pypi.join("other")).unwrap();
    fs::write(pypi.join("other").join("other-1.http"), b"").unwrap();
    assert_eq!(fetched(&cache, &names), 1);
    fs::write(pypi.join("numpy").join("numpy-2.4.0-cp313.http"), b"").unwrap();
    assert_eq!(fetched(&cache, &names), 2);
    fs::remove_dir_all(&cache).unwrap();
}

#[test]
fn a_meter_never_goes_back_or_past_its_total_and_has_no_amount_without_one() {
    let mut unknown = Meter::default();
    assert_eq!(unknown.measure(5), None);
    let mut meter = Meter {
        total: Some(10),
        done: 0,
    };
    let seen: Vec<_> = [3, 2, 12, 9].iter().map(|n| meter.measure(*n)).collect();
    assert_eq!(seen, [Some(3), Some(3), Some(10), Some(10)]);
}

/// uv 0.14.0's own words, captured from real runs.
const REFUSED: &str = "error: Failed to install cpython-3.13.17-macos-aarch64-none
  cause: Request failed after 3 retries in 11.2s
  cause: Failed to download `https://github.com/astral-sh/python-build-standalone/releases/download/20261021/cpython-3.13.17%2B20261021-aarch64-apple-darwin-install_only_stripped.tar.gz`
  cause: error sending request for url (https://github.com/astral-sh/python-build-standalone/releases/download/20261021/cpython-3.13.17%2B20261021-aarch64-apple-darwin-install_only_stripped.tar.gz)
  cause: client error (Connect)
  cause: tunnel error: failed to create underlying connection
  cause: tcp connect error
  cause: Connection refused (os error 61)";
const NO_DNS: &str = "error: Failed to fetch: https://pypi.org/simple/six/
  cause: error sending request for url (https://pypi.org/simple/six/)
  cause: client error (Connect)
  cause: tunnel error: failed to create underlying connection
  cause: dns error
  cause: error resolving DNS
  cause: failed to lookup address information: nodename nor servname provided, or not known";
const HASH: &str = "error: Failed to download `idna==3.10`
  cause: Hash mismatch for `idna==3.10`

         Expected:
           sha256:0000000000000000000000000000000000000000000000000000000000000000

         Computed:
           sha256:946d195a0d259cbba61165e88e65941f16e9b36ea6ddb97f00452bae8b1287d3";
const TRUNCATED: &str = "error: Failed to install cpython-3.13.18-macos-aarch64-none
  cause: Request failed after 3 retries in 8.4s
  cause: Failed to extract archive: cpython-3.13.18-20261215-aarch64-apple-darwin-install_only_stripped.tar.gz
  cause: Invalid tar file
  cause: at byte 2052830: failed to read tar data
  cause: failed to read tar data
  cause: unexpected end of file";

#[test]
fn uvs_failures_are_told_apart_by_its_own_words() {
    assert_eq!(reason_of(REFUSED), Reason::Network);
    assert_eq!(reason_of(NO_DNS), Reason::Network);
    assert_eq!(reason_of(HASH), Reason::HashMismatch);
    // An archive cut short in uv's cache: what arrived is not what was pinned.
    assert_eq!(reason_of(TRUNCATED), Reason::HashMismatch);
    assert_eq!(
        reason_of("error: failed to write to file `/x/y`: No space left on device (os error 28)"),
        Reason::DiskFull
    );
    assert_eq!(
        reason_of("error: There is not enough space on the disk. (os error 112)"),
        Reason::DiskFull
    );
    assert_eq!(
        reason_of("error: failed to create directory `/x`: Permission denied (os error 13)"),
        Reason::Permission
    );
    assert_eq!(
        reason_of("error: Access is denied. (os error 5)"),
        Reason::Permission
    );
    let odd = "error: something uv has never said";
    assert_eq!(reason_of(odd), Reason::Other);
    let failure = Failure::new(Stage::Packages, reason_of(odd), odd);
    assert_eq!(failure.detail, odd);
}

#[test]
fn a_password_in_an_address_never_reaches_a_failure() {
    let text =
        "cause: error sending request via http://alice:s3cret@proxy.example:8080/ (os error 61)";
    let failure = Failure::new(Stage::Python, Reason::Network, text);
    assert!(!failure.detail.contains("s3cret"), "{}", failure.detail);
    assert!(!failure.detail.contains("alice"), "{}", failure.detail);
    assert!(
        failure.detail.contains("http://***@proxy.example:8080/"),
        "{}",
        failure.detail
    );
    assert_eq!(
        redacted("https://pypi.org/simple/six/ and `https://x.example/a@b`"),
        "https://pypi.org/simple/six/ and `https://x.example/a@b`"
    );
}

#[test]
fn the_answers_the_screens_get_are_tagged_by_name() {
    let state = serde_json::to_value(State::Damaged {
        reason: Damage::LauncherFails,
    })
    .unwrap();
    assert_eq!(
        state,
        serde_json::json!({"state": "damaged", "reason": "launcher_fails"})
    );
    assert_eq!(
        serde_json::to_value(State::NotSetUp).unwrap(),
        serde_json::json!({"state": "not_set_up"})
    );
    assert_eq!(
        serde_json::to_value(State::OtherVersion {
            installed: "2.8.0".into(),
            wanted: "2.7.0b1".into(),
            newer: true
        })
        .unwrap(),
        serde_json::json!({"state": "other_version", "installed": "2.8.0", "wanted": "2.7.0b1", "newer": true})
    );
    assert_eq!(
        serde_json::to_value(Reason::NewerInstalled).unwrap(),
        serde_json::json!("newer_installed")
    );
    let failure =
        serde_json::to_value(Failure::new(Stage::Packages, Reason::HashMismatch, "x")).unwrap();
    assert_eq!(
        failure,
        serde_json::json!({"stage": "packages", "reason": "hash_mismatch", "detail": "x"})
    );
    let progress = serde_json::to_value(Progress::unknown(Stage::Launcher)).unwrap();
    assert_eq!(
        progress,
        serde_json::json!({"stage": "launcher", "done": null, "total": null, "unit": null})
    );
}

fn config(name: &str) -> serde_json::Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn only_the_bundle_config_carries_uv_and_its_license() {
    // A plain build, test or `tauri dev` needs no uv on disk: tauri-build copies
    // every `externalBin` at compile time and fails when one is missing.
    let main = config("tauri.conf.json");
    assert_eq!(main["bundle"].get("externalBin"), None);
    assert_eq!(main["bundle"]["active"], false);
    let bundle = config("tauri.bundle.conf.json");
    assert_eq!(bundle["bundle"]["active"], true);
    assert_eq!(
        bundle["bundle"]["externalBin"],
        serde_json::json!([format!("binaries/{SIDECAR}")])
    );
    let resources = bundle["bundle"]["resources"].as_object().unwrap();
    // What scripts/third-party.mjs makes for an installer is not kept in git, and is there only
    // after one was built.
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let ignored = fs::read_to_string(here.join("../.gitignore")).unwrap();
    for source in resources.keys() {
        let is_made = ignored
            .lines()
            .any(|line| line == format!("src-tauri/{source}"));
        let file = here.join(source);
        assert!(is_made || file.is_file(), "{}", file.display());
    }
    assert!(resources.keys().any(|k| k.contains("uv")), "{resources:?}");
}
