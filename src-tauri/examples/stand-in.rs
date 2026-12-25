//! A program in the place of CPersona's launcher, for the live test that connects the AI
//! apps' own commands (`connections::write::tests::live`). An AI app that starts it as the
//! entry says finds an MCP server with one tool. One that cuts its path, leaves the entry's
//! settings out or gives it other arguments finds none. For a hook it says what it was told.

use serde_json::{Value, json};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|word| word == "hook") {
        println!("{}", args.join(" "));
        return;
    }
    let store = std::env::var("CPERSONA_DB_PATH").unwrap_or_default();
    if !(args.is_empty() || args == ["stdio"]) || store.is_empty() {
        eprintln!("started with {args:?} and the store {store:?}");
        std::process::exit(1);
    }
    for line in std::io::stdin().lines().map_while(Result::ok) {
        let Ok(asked) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        // One without an id waits for no answer.
        let Some(id) = asked.get("id") else {
            continue;
        };
        let result = match asked["method"].as_str() {
            Some("initialize") => json!({
                "protocolVersion": asked["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "stand-in", "version": "0"},
            }),
            Some("tools/list") => json!({"tools": [
                {"name": "nothing", "inputSchema": {"type": "object"}},
            ]}),
            _ => json!({}),
        };
        println!("{}", json!({"jsonrpc": "2.0", "id": id, "result": result}));
    }
}
