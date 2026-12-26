use serde_json::json;

use super::super::Target;
use super::super::tests::World;
use super::*;
use crate::connections::Places;

/// The places of a user's AI apps, in a folder for the test.
fn places(w: &World) -> Places {
    let root = &w.home.0;
    Places::under(crate::provision::Platform::HERE, root, root.join("home"))
}

#[test]
fn a_server_ai_apps_use_is_removed_only_when_the_user_says_so() {
    let w = World::new("used");
    let row = w.with_token();
    let places = places(&w);
    let settings = places.home.join(".cursor/mcp.json");
    std::fs::create_dir_all(settings.parent().unwrap()).unwrap();
    let entry = serde_json::json!({"mcpServers": {"cpersona": {
        "command": "/apps/cpersona", "args": ["proxy", "--remote", row.id], "env": {},
    }}});
    std::fs::write(&settings, entry.to_string()).unwrap();
    let remove = |anyway| remove(&w.app, &places, &row.id, anyway);
    let answer = |removed| Removed {
        removed,
        apps: vec!["cursor"],
    };
    assert_eq!(remove(false), Ok(answer(false)));
    assert_eq!((w.listed(), w.vault.all().len()), (1, 1));
    assert_eq!(remove(true), Ok(answer(true)));
    assert_eq!((w.listed(), w.vault.all().len()), (0, 0));
    assert_eq!(remove(true), Err(Failure::UnknownRemote));
    // The AI app's settings are the user's to change.
    assert_eq!(
        std::fs::read_to_string(&settings).unwrap(),
        entry.to_string()
    );
}

#[test]
fn a_server_no_ai_app_uses_is_removed_at_once() {
    let w = World::new("unused");
    let row = w.with_token();
    let removed = remove(&w.app, &places(&w), &row.id, false);
    assert_eq!(removed.map(|r| (r.removed, r.apps)), Ok((true, vec![])));
    assert_eq!((w.listed(), w.vault.all().len()), (0, 0));
}

/// The names the screens' types have (`src/remotes/api.ts` and `src/api.ts`).
#[test]
fn what_the_screens_send_and_get_has_the_form_they_know() {
    let w = World::new("form");
    let row = w.signed_in();
    let base = w.server.url();
    let host = base.strip_prefix("https://").unwrap();
    let said = serde_json::to_value(&row).unwrap();
    assert_eq!(
        said,
        json!({
            "id": row.id, "label": "Home", "base_url": base, "mcp_url": format!("{base}/mcp"),
            "host": host, "host_in_script": null, "auth": "oauth",
            "issuer": w.idp.issuer(), "client_id": "client-0", "api": "v1",
            "server_version": "2.7.0", "signed_in": "yes", "kept": "keychain",
            "added_at": row.added_at, "checked_at": row.checked_at,
        })
    );
    w.app.remove(&row.id).unwrap();
    assert_eq!(
        serde_json::to_value(w.app.probe(&base).unwrap()).unwrap(),
        json!({
            "base_url": base, "host": host, "host_in_script": null, "sign_in": "oauth",
            "issuer": w.idp.issuer(), "client_id_needed": false,
        })
    );
    let why = Failure::BadAddress {
        why: super::super::address::Wrong::NotHttps,
    };
    assert_eq!(
        serde_json::to_value(why).unwrap(),
        json!({"kind": "bad_address", "why": "not_https"})
    );
    let legacy = super::super::look::legacy(Some("2.6.19".into()));
    let legacy = serde_json::to_value(legacy).unwrap();
    assert_eq!(
        (&legacy["kind"], &legacy["version"]),
        (&json!("legacy_server"), &json!("2.6.19"))
    );
    assert!(legacy["message"].is_string());

    let read = |sent: Json| serde_json::from_value::<SignIn>(sent).unwrap();
    assert!(matches!(
        read(json!({"kind": "token", "token": "t"})),
        SignIn::Token { token } if token.expose() == "t"
    ));
    assert!(matches!(
        read(json!({"kind": "oauth"})),
        SignIn::Oauth { client_id: None }
    ));
    assert!(matches!(
        read(json!({"kind": "oauth", "client_id": "c"})),
        SignIn::Oauth { client_id: Some(id) } if id == "c"
    ));
    let target = |sent: Json| serde_json::from_value::<Target>(sent).unwrap();
    assert_eq!(target(json!({"kind": "local"})), Target::Local);
    let id = row.id.clone();
    let sent = target(json!({"kind": "remote", "id": id}));
    assert_eq!(sent, Target::Remote { id });
}
