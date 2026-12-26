//! The language of the app. The screens ask for it before they are loaded (`src/lang.ts`);
//! the tray icon's menu and the page the browser ends a sign-in on ask here.
//!
//! What the user chose is kept with the settings (`general`), and the system is asked each
//! time, so nothing here can differ from either.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::words::{EN, JA, Words};
use crate::{general, tray};

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Lang {
    Ja,
    En,
}

impl Lang {
    pub fn words(self) -> &'static Words {
        match self {
            Lang::Ja => &JA,
            Lang::En => &EN,
        }
    }

    /// That of a system whose first preferred language is `first`, a tag of BCP 47 or the name
    /// of a locale. None when it does not say.
    fn of_system(first: Option<&str>) -> Lang {
        let language = first.and_then(|tag| tag.split(['-', '_', '.', '@']).next());
        match language {
            Some(language) if language.eq_ignore_ascii_case("ja") => Lang::Ja,
            _ => Lang::En,
        }
    }
}

/// What the user chose: a language, or that of the system.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    #[default]
    System,
    Ja,
    En,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Language {
    choice: Choice,
    /// The language that comes to now.
    now: Lang,
}

impl Language {
    fn of(choice: Choice, system: impl FnOnce() -> Option<String>) -> Language {
        let now = match choice {
            Choice::System => Lang::of_system(system().as_deref()),
            Choice::Ja => Lang::Ja,
            Choice::En => Lang::En,
        };
        Language { choice, now }
    }

    /// As it holds now. Without the settings' folder nothing can have been chosen.
    fn held(app: &AppHandle) -> Language {
        let file = general::settings_file(app);
        let choice = file.map_or(Choice::System, |file| general::language(&file));
        Language::of(choice, sys_locale::get_locale)
    }
}

/// The language the app is in now.
pub fn now(app: &AppHandle) -> Lang {
    Language::held(app).now
}

#[tauri::command]
pub async fn language(app: AppHandle) -> Result<Language, String> {
    tauri::async_runtime::spawn_blocking(move || Language::held(&app))
        .await
        .map_err(|e| e.to_string())
}

/// Choose a language, and answer what holds then.
#[tauri::command]
pub async fn language_set(app: AppHandle, choice: Choice) -> Result<Language, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let kept = general::settings_file(&app)
            .and_then(|file| general::keep_language(&file, choice).map_err(|e| e.to_string()));
        if let Err(e) = kept {
            eprintln!("the language could not be changed: {e}");
        }
        tray::look_again(&app);
        Language::held(&app)
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::{from_value, json, to_value};

    use super::*;

    #[test]
    fn the_systems_first_language_is_japanese_or_it_is_english() {
        for tag in [
            "ja",
            "JA",
            "ja-JP",
            "ja_JP",
            "ja_JP.UTF-8",
            "ja.UTF-8",
            "ja@x",
            "ja-Jpan-JP",
        ] {
            assert_eq!(Lang::of_system(Some(tag)), Lang::Ja, "{tag}");
        }
        for tag in [
            "en",
            "en-JP",
            "en_JP.UTF-8",
            "jav",
            "jam-JM",
            "fr-FR",
            "zh-Hans",
            "C",
            "POSIX",
            "",
            "-ja",
        ] {
            assert_eq!(Lang::of_system(Some(tag)), Lang::En, "{tag}");
        }
        assert_eq!(Lang::of_system(None), Lang::En);
    }

    #[test]
    fn a_chosen_language_holds_whatever_the_system_has() {
        for (choice, on_japanese, on_english) in [
            (Choice::System, Lang::Ja, Lang::En),
            (Choice::Ja, Lang::Ja, Lang::Ja),
            (Choice::En, Lang::En, Lang::En),
        ] {
            for (system, now) in [("ja-JP", on_japanese), ("en-US", on_english)] {
                let held = Language::of(choice, || Some(system.into()));
                assert_eq!(held, Language { choice, now }, "{system}");
            }
        }
    }

    #[test]
    fn the_screens_are_answered_in_their_own_words() {
        let held = |choice| to_value(Language::of(choice, || None)).unwrap();
        for (choice, answer) in [
            (Choice::System, json!({"choice": "system", "now": "en"})),
            (Choice::Ja, json!({"choice": "ja", "now": "ja"})),
            (Choice::En, json!({"choice": "en", "now": "en"})),
        ] {
            assert_eq!(held(choice), answer);
            let asked: Choice = from_value(answer["choice"].clone()).unwrap();
            assert_eq!(asked, choice);
        }
    }

    /// The commands cannot run in a test. The icon is looked at again once the choice is kept,
    /// and the answer is read after it.
    #[test]
    fn a_change_is_told_to_the_tray_and_read_again() {
        let source = include_str!("language.rs")
            .split("mod tests")
            .next()
            .unwrap();
        let set = source.split("pub async fn language_set").nth(1).unwrap();
        let set: String = set.split_whitespace().collect();
        let at = |step: &str| set.find(step).expect(step);
        let kept = at("general::keep_language(&file,choice)");
        assert!(kept < at("tray::look_again(&app);Language::held(&app)})"));
        let app = include_str!("lib.rs");
        for command in ["language::language,", "language::language_set,"] {
            assert_eq!(app.matches(command).count(), 1, "{command}");
        }
    }
}
