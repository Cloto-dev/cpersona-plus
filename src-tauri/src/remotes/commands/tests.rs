use serde_json::json;

use super::super::Target;
use super::super::tests::World;
use super::*;

#[test]
fn a_server_ai_apps_use_is_removed_only_when_the_user_says_so() {
    let w = World::new("used");
    let row = w.with_token();
    let settings = w.home.0.join(".cursor/mcp.json");
    std::fs::create_dir_all(settings.parent().unwrap()).unwrap();
    let entry = serde_json::json!({"mcpServers": {"cpersona": {
        "command": "/apps/cpersona", "args": ["proxy", "--remote", row.id], "env": {},
    }}});
    std::fs::write(&settings, entry.to_string()).unwrap();
    let remove = |anyway| w.app.remove(&row.id, anyway);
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
    let removed = w.app.remove(&row.id, false);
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
            "server_version": "2.7.0", "signed_in": "yes", "kept": "keychain", "apps": [],
            "added_at": row.added_at, "checked_at": row.checked_at,
        })
    );
    w.write_list(|list| {
        let later = json!({"id": "r_0000000d", "auth": "passkey"});
        list["remotes"].as_array_mut().unwrap().push(later);
    });
    assert_eq!(
        serde_json::to_value(w.app.listed().unwrap()).unwrap(),
        json!({"servers": [said], "unread": ["r_0000000d"]})
    );
    w.app.remove(&row.id, true).unwrap();
    assert_eq!(
        serde_json::to_value(w.app.probe(&base).unwrap()).unwrap(),
        json!({
            "base_url": base, "host": host, "host_in_script": null, "sign_in": "oauth",
            "issuer": w.idp.issuer(), "client_id_needed": false,
            "may_register_again": false,
        })
    );
    let why = Failure::BadAddress {
        why: super::super::address::Wrong::NotHttps,
    };
    assert_eq!(
        serde_json::to_value(why).unwrap(),
        json!({"kind": "bad_address", "why": "not_https"})
    );
    let legacy = super::super::look::without_the_api(Some("2.6.19".into()));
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
        SignIn::Oauth {
            client_id: None,
            issuer: None,
            register_again: false
        }
    ));
    assert!(matches!(
        read(json!({
            "kind": "oauth", "client_id": "c", "issuer": "i", "register_again": true,
        })),
        SignIn::Oauth { client_id: Some(id), issuer: Some(by), register_again: true } if (&*id, &*by) == ("c", "i")
    ));
    let target = |sent: Json| serde_json::from_value::<Target>(sent).unwrap();
    assert_eq!(target(json!({"kind": "local"})), Target::Local);
    let id = row.id.clone();
    let sent = target(json!({"kind": "remote", "id": id}));
    assert_eq!(sent, Target::Remote { id });
}

/// Checks that each source does what is beside it, once.
fn each_does(all: &[(&str, &str)]) {
    for (source, does) in all {
        let lines = source.lines();
        let lines = lines.filter(|line| !line.trim_start().starts_with("//"));
        let code: String = lines.flat_map(str::split_whitespace).collect();
        assert_eq!(code.matches(does).count(), 1, "{does}");
    }
}

/// What a command does cannot be run in a test. Each of these is asked for whatever the
/// screens show, and what it does first is to look whose store that is.
#[test]
fn what_is_asked_of_a_store_looks_first_whose_it_is() {
    each_does(&[
        (
            include_str!("../../lib.rs"),
            "asyncfnapi_get(app:tauri::AppHandle,route:String,query:Vec<(String,String)>,\
             target:Option<Target>,)->Result<serde_json::Value,ApiError>{\
             tauri::async_runtime::spawn_blocking(move||{\
             ifletSome(Target::Remote{id})=target{\
             returnremotes::commands::get(&app,&id,&route,&query);}",
        ),
        (
            include_str!("../../controls.rs"),
            "asyncfnservice_act(app:AppHandle,verb:Verb,store:String)->Result<(),String>{\
             if!is_run_here(&store){returnErr(",
        ),
        (
            include_str!("../../vectors.rs"),
            "asyncfnvectors_add(app:AppHandle,store:String)->Result<(),ApiError>{\
             on_this_computer(&store)?;",
        ),
        // Nor does the list go on naming a copy of the app that went while this one runs.
        (
            include_str!("../commands.rs"),
            "app.listen_any(\"shown\",move|_|{letapp=opened.clone();\
             tauri::async_runtime::spawn_blocking(move||{\
             app.state::<Remotes>().name_the_helper();});});",
        ),
        (include_str!("../../tray.rs"), "constSHOWN:&str=\"shown\";"),
        (
            include_str!("../../tray.rs"),
            "app.emit_to(MAIN,SHOWN,true);",
        ),
    ]);
}

/// Neither can the app's end. It leaves no program of a setup or a download running, and waits
/// for a renewal that is underway.
#[test]
fn the_app_ends_what_it_does_by_itself() {
    let app = include_str!("../../lib.rs");
    each_does(&[
        (app, "iflettauri::RunEvent::Exit=_event{end(_app);}"),
        (
            app,
            "ENDED.call_once(||{letuntil=Instant::now()+LAST;thread::scope(|scope|{\
             scope.spawn(||remotes::commands::end(app));\
             scope.spawn(||embedding::stop(app,until));\
             scope.spawn(||update::end(app,until));\
             app.state::<provision::Running>().end(until);});});",
        ),
        (
            include_str!("../../embedding.rs"),
            "pubfnstop(app:&tauri::AppHandle,until:Instant){\
             app.state::<Model>().program.end(until);}",
        ),
        // The screens are not told that what it cut short failed.
        (
            include_str!("../../embedding.rs"),
            "status(cpersona.as_ref(),verify)}).await.unwrap_or_else(|e|Err(Failure::other(e)));\
             asked.state::<Model>().program.told(answer).await}",
        ),
        (
            include_str!("../../embedding.rs"),
            "emit(PROGRESS_EVENT,progress);})})\
             .await.unwrap_or_else(|e|Err(Failure::other(e)));\
             asked.state::<Model>().program.told(answer).await}",
        ),
        (
            include_str!("../../provision.rs"),
            "asked.state::<Running>().program.told(result).await}",
        ),
        (
            include_str!("../../provision.rs"),
            "letstate=running.state(&setup)?;",
        ),
        (
            include_str!("../../provision.rs"),
            "asked.state::<Running>().check.told(answer).await}",
        ),
    ]);
}

/// And what is under way is told of each kind of work by what knows of it.
#[test]
fn all_that_must_not_be_cut_off_is_told() {
    let app = include_str!("../../lib.rs");
    each_does(&[
        (
            app,
            "letat_work=app.state::<AtWork>();\
             letacts=app.state::<controls::Acts>().any();\
             letsets_up=app.state::<provision::Running>().runs();\
             letall=[\
             (Work::Setup,sets_up||at_work.has(Work::Setup)),\
             (Work::Model,app.state::<embedding::Model>().downloads()),\
             (Work::Embeddings,app.state::<vectors::Vectors>().any_press(),),\
             (Work::Settings,app.state::<connections::write::Changing>().any(),),\
             (Work::SignIn,remotes::commands::signs_in(app)),\
             (Work::Service,acts||at_work.has(Work::Service)),\
             (Work::Memory,at_work.has(Work::Memory)),\
             (Work::Draft,at_work.has(Work::Draft)),];",
        ),
        (
            include_str!("../../writing.rs"),
            "letat_work=app.state::<AtWork>();\
             let_writes=at_work.begin(Work::Memory);\
             Ok(work(&records))",
        ),
        (
            include_str!("../../provision/first_run.rs"),
            "letat_work=app.state::<AtWork>();\
             let_starts=at_work.begin(Work::Service);\
             let(here,launcher)=Here::look(&app)?;",
        ),
    ]);
}
