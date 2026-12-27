//! What the app's own process says to the user, in both languages: the tray icon and its
//! menu, and the page a sign-in in the browser ends on. The screens have theirs in
//! `src/words/`, and where both name the same thing they use the same words.

pub struct Words {
    /// The language, as a page names it.
    pub tag: &'static str,
    pub tray: Tray,
    pub sign_in: SignIn,
}

/// The tray icon's menu and tooltip.
pub struct Tray {
    pub states: States,
    /// The service's state, one of `states`.
    pub service: fn(&str) -> String,
    pub no_store: &'static str,
    /// The store of a path.
    pub store: fn(&str) -> String,
    pub pause_failed: &'static str,
    pub hold_failed: &'static str,
    pub start_failed: &'static str,
    pub open: &'static str,
    pub hold: &'static str,
    pub start: &'static str,
    /// Has the app updated to this version.
    pub update: fn(&str) -> String,
    pub quit: &'static str,
}

/// The states of a service ([`crate::processes::State`]).
pub struct States {
    pub running: &'static str,
    pub starting: &'static str,
    pub held: &'static str,
    pub paused: &'static str,
    pub unstarted: &'static str,
}

/// The page the browser comes back to after a sign-in.
pub struct SignIn {
    pub done: &'static str,
    pub not_done: &'static str,
    /// For anything but the answer waited for.
    pub no_page: &'static str,
}

pub static JA: Words = Words {
    tag: "ja",
    tray: Tray {
        states: States {
            running: "実行中",
            starting: "起動中",
            held: "停止中",
            paused: "待機中",
            unstarted: "未起動",
        },
        service: |state| format!("CPersonaサービス: {state}"),
        no_store: "表示する記録先なし",
        store: |path| format!("記録先: {path}"),
        pause_failed: "一時停止に失敗しました",
        hold_failed: "停止に失敗しました",
        start_failed: "起動に失敗しました",
        open: "管理画面を開く",
        hold: "停止",
        start: "起動",
        update: |version| format!("{version}にアップデート"),
        quit: "CPersona+を終了",
    },
    sign_in: SignIn {
        done: "ブラウザでの認証が完了しました。CPersona+に戻ってください。",
        not_done: "ログインが完了していません。CPersona+に戻ってください。",
        no_page: "無効なページです。",
    },
};

pub static EN: Words = Words {
    tag: "en",
    tray: Tray {
        states: States {
            running: "Running",
            starting: "Starting",
            held: "Stopped",
            paused: "Idle",
            unstarted: "Not started",
        },
        service: |state| format!("CPersona service: {state}"),
        no_store: "No store to show",
        store: |path| format!("Store: {path}"),
        pause_failed: "Could not pause",
        hold_failed: "Could not stop",
        start_failed: "Could not start",
        open: "Open CPersona+",
        hold: "Stop",
        start: "Start",
        update: |version| format!("Update to {version}"),
        quit: "Quit CPersona+",
    },
    sign_in: SignIn {
        done: "Sign-in in the browser is complete. Go back to CPersona+.",
        not_done: "Sign-in is not complete. Go back to CPersona+.",
        no_page: "This page is not valid.",
    },
};
