import { describe, expect, it } from "vitest";
import provision from "../../src-tauri/src/provision.rs?raw";
import type { AppStatus } from "../connections/apps";
import type { Store } from "../process/data";
import { type Facts, report, type Setup } from "./summary";

const HOME = "/Users/hanako";

const store = (path: string, more: Partial<Store> = {}): Store => ({
  path,
  chosen: false,
  old: false,
  version: null,
  memory: null,
  behind: false,
  running: false,
  started_at: null,
  last_used: null,
  held: false,
  holdable: false,
  startable: false,
  act: null,
  ...more,
});
const stores = (...paths: string[]) => ({
  home: HOME,
  stores: paths.map((p) => store(p)),
});
const app = (id: AppStatus["id"], more: Partial<AppStatus> = {}) => ({
  id,
  present: true,
  ours: false,
  other: false,
  unreadable: false,
  blocked: null,
  switch_blocked: null,
  undo: null,
  plugin: null,
  through: null,
  new_store: false,
  local: null,
  remote: null,
  uses: null,
  local_blocked: null,
  remote_blocked: null,
  drops_settings: false,
  ...more,
});
const FACTS: Facts = {
  app: "0.1.0",
  computer: { system: "macOS", version: "26.1", arch: "arm64" },
  setup: { state: "ready", version: "2.7.0b1" },
  stores: {
    home: HOME,
    stores: [
      store(`${HOME}/.cpersona/cpersona.db`, {
        running: true,
        version: "2.7.1",
      }),
    ],
  },
  apps: [
    app("code", { ours: true, plugin: "installed" }),
    app("codex", { ours: true, plugin: "unapproved" }),
  ],
};

/** The value of the summary's line called `name`. */
const line = (facts: Facts, name: string) =>
  report(facts)
    .split("\n")
    .find((l) => l.startsWith(`${name}: `))
    ?.slice(name.length + 2);
const shownPath = (path: string, home = HOME) =>
  line({ stores: { home, stores: [store(path)] } }, "記録先");

describe("the report", () => {
  it("is the prototype's lines, less those the app knows nothing of", () => {
    expect(report(FACTS)).toBe(
      [
        "CPersona+ 0.1.0 / CPersona 2.7.1 / macOS 26.1 (arm64)",
        "初回セットアップ: 完了",
        "サービス: 実行中(記録先1)",
        "AIアプリとの接続: Claude Code接続済み、Codex承認待ち(E-HOOK-TRUST)",
        "記録先: ~/.cpersona/cpersona.db",
      ].join("\n"),
    );
  });

  it("leaves out each line whose fact is missing, and guesses none", () => {
    expect(report({})).toBe("");
    expect(report({ app: "0.1.0" })).toBe("CPersona+ 0.1.0");
    const without = (fact: keyof Facts) =>
      report({ ...FACTS, [fact]: undefined }).split("\n");
    expect(without("app")[0]).toBe("CPersona 2.7.1 / macOS 26.1 (arm64)");
    expect(without("computer")[0]).toBe("CPersona+ 0.1.0 / CPersona 2.7.1");
    expect(without("setup").join()).not.toContain("初回セットアップ");
    expect(without("apps").join()).not.toContain("AIアプリ");
    expect(without("stores")).toEqual([
      "CPersona+ 0.1.0 / CPersona 2.7.0b1 / macOS 26.1 (arm64)",
      "初回セットアップ: 完了",
      "AIアプリとの接続: Claude Code接続済み、Codex承認待ち(E-HOOK-TRUST)",
    ]);
  });

  it("says of a fact that could not be had that it could not", () => {
    const without = (fact: keyof Facts) =>
      report({ ...FACTS, [fact]: undefined }, [fact]).split("\n");
    expect(without("app")[0]).toBe(
      "CPersona+ (取得失敗) / CPersona 2.7.1 / macOS 26.1 (arm64)",
    );
    expect(without("computer")[0]).toBe(
      "CPersona+ 0.1.0 / CPersona 2.7.1 / OS (取得失敗)",
    );
    expect(without("setup")[1]).toBe("初回セットアップ: 取得失敗");
    expect(without("apps")[3]).toBe("AIアプリとの接続: 取得失敗");
    expect([without("stores")[2], without("stores")[4]]).toEqual([
      "サービス: 取得失敗",
      "記録先: 取得失敗",
    ]);
  });

  it("does not give the app's version as CPersona's", () => {
    expect(report({ app: "0.1.0", setup: { state: "not_set_up" } })).toBe(
      "CPersona+ 0.1.0\n初回セットアップ: 未完了",
    );
  });

  it("carries nothing else of what the app's process answers", () => {
    // Everything a service's record, its answers and the settings hold, put where
    // the facts come from.
    const secrets = {
      token: "tok-5f3a9c",
      key: "key-77aa",
      pid: 48213,
      port: 52341,
      settings: { CPERSONA_EMBEDDING_API_KEY: "sk-secret" },
      memory: "the text of a memory",
      user: "hanako",
      hostname: "hanakos-mac",
      env: { OPENAI_API_KEY: "sk-other" },
    };
    const facts = {
      ...secrets,
      app: FACTS.app,
      computer: { ...FACTS.computer, ...secrets },
      setup: { ...FACTS.setup, ...secrets },
      stores: {
        ...secrets,
        home: HOME,
        stores: FACTS.stores?.stores.map((s) => ({
          ...s,
          started_at: 1797900000.5,
          last_used: "2026-12-20T10:00:00+00:00",
          ...secrets,
        })),
      },
      apps: FACTS.apps?.map((a) => ({ ...a, ...secrets })),
    } as unknown as Facts;
    expect(report(facts)).toBe(report(FACTS));
  });

  it("names no server an AI app uses", () => {
    const on = (uses: AppStatus["uses"]) =>
      report({ ...FACTS, apps: [app("code", { ours: true, uses })] });
    const other = (uses: AppStatus["uses"]) =>
      report({ ...FACTS, apps: [app("code", { other: true, uses })] });
    const origin = "https://memory.example";
    const said = [
      on({ kind: "remote", id: "r_7f3a9c2e" }),
      other({ kind: "other_remote", origin }),
    ];
    expect(said[0]).toBe(on({ kind: "local" }));
    expect(said.join()).not.toMatch(/memory\.example|r_7f3a9c2e/);
  });

  it("shows a version only where one is", () => {
    for (const text of [
      "tok-5f3a9c",
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b",
      "2.7.0 /Users/hanako",
      "2.7.0\nhanako",
      "",
    ]) {
      const running = store("/a.db", { running: true, version: text });
      expect(
        report({
          app: text,
          computer: { system: "macOS", version: text, arch: "arm64" },
          setup: { state: "ready", version: text },
          stores: { home: HOME, stores: [running] },
        }).split("\n")[0],
      ).toBe("macOS (arm64)");
    }
    for (const text of ["2.7.0b1", "2.7.0.dev3", "0.2.0-beta.1", "42"])
      expect(report({ app: text })).toBe(`CPersona+ ${text}`);
    const computer = { system: "/Users/hanako", version: "1.0", arch: "a/b" };
    expect(report({ computer })).toBe("");
  });

  it("takes the running service's CPersona before the one set up", () => {
    const setup: Setup = { state: "other_version", installed: "2.8.0" };
    expect(report({ setup })).toBe("CPersona 2.8.0\n初回セットアップ: 完了");
    expect(report({ ...FACTS, setup })).toContain("CPersona 2.7.1 /");
    // One that does not run answers nothing.
    const idle = { home: HOME, stores: [store("/a.db", { version: "2.6.0" })] };
    expect(report({ setup, stores: idle })).toContain("CPersona 2.8.0");
  });

  it("takes that of the store chosen in the setup before any other that runs", () => {
    const runs = store("/b.db", { running: true, version: "2.6.0" });
    const mine = store("/a.db", { chosen: true });
    const of = (chosen: Store) =>
      report({
        setup: { state: "ready", version: "2.7.0b1" },
        stores: { home: HOME, stores: [runs, chosen] },
      });
    expect(of({ ...mine, running: true, version: "2.7.1" })).toContain(
      "CPersona 2.7.1",
    );
    expect(of(mine)).toContain("CPersona 2.7.0b1");
  });

  it("does not give the version set up for a running service's", () => {
    const setup: Setup = { state: "ready", version: "2.7.0b1" };
    for (const version of [null, "2.6.0+local.1"]) {
      const running = store("/a.db", { running: true, version });
      expect(
        report({
          app: "0.1.0",
          setup,
          stores: { home: HOME, stores: [store("/b.db"), running] },
        }),
      ).toBe(
        [
          "CPersona+ 0.1.0",
          "初回セットアップ: 完了",
          "サービス: 実行中(記録先1)、待機中(記録先2)",
          "記録先: a.db、b.db",
        ].join("\n"),
      );
    }
  });

  it("names a system by its own name, a slash only in GNU/Linux", () => {
    const head = (system: string) =>
      report({ computer: { system, version: "12", arch: "x86_64" } });
    for (const system of ["Debian GNU/Linux", "Pop!_OS", "Red Hat Linux"])
      expect(head(system)).toBe(`${system} 12 (x86_64)`);
    for (const system of [
      "home/hanako",
      "Debian GNU/Linux/hanako",
      "/home/hanako GNU/Linux",
      "GNU/Linux of hanako",
    ])
      expect(head(system)).toBe("");
  });

  it("names a damaged setup's reason only by the app's own words", () => {
    const damaged = (reason: string) =>
      line({ setup: { state: "damaged", reason } }, "初回セットアップ");
    const names = provision
      .match(/pub enum Damage \{([^}]*)\}/)?.[1]
      .match(/^ {4}\w+/gm)
      ?.map((v) =>
        v
          .trim()
          .replace(/\B[A-Z]/g, "_$&")
          .toLowerCase(),
      );
    expect(names).toHaveLength(5);
    for (const name of names ?? [])
      expect(damaged(name)).toBe(`要修復(${name})`);
    expect(damaged("/Users/hanako/x")).toBe("要修復");
  });

  it("numbers the services as it lists the stores", () => {
    const both = {
      home: HOME,
      stores: [
        store(`${HOME}/b.db`),
        store("/srv/a.db", { running: true, version: "2.7.0b1" }),
      ],
    };
    expect(line({ stores: both }, "サービス")).toBe(
      "実行中(記録先1)、待機中(記録先2)",
    );
    expect(line({ stores: both }, "記録先")).toBe("a.db、~/b.db");
    const held = { home: HOME, stores: [store("/srv/a.db", { held: true })] };
    expect(line({ stores: held }, "サービス")).toBe("停止中(記録先1)");
    expect(report({ stores: stores() })).toBe("記録先: なし");
  });

  it("says no AI app is connected only when it knows that none is", () => {
    const apps = (...found: AppStatus[]) =>
      line({ apps: found }, "AIアプリとの接続");
    expect(apps(app("code"), app("cursor"))).toBe("なし");
    // Set up with a CPersona from another install.
    expect(apps(app("code"), app("cursor", { other: true }))).toBe(undefined);
    expect(apps(app("code"), app("cursor", { unreadable: true }))).toBe(
      undefined,
    );
    expect(
      apps(app("code", { unreadable: true }), app("cursor", { ours: true })),
    ).toBe("Cursor接続済み");
  });
});

describe("a store's path in the report", () => {
  it("starts at the home folder, or is the file's name alone outside it", () => {
    expect(shownPath(`${HOME}/work/m.db`)).toBe("~/work/m.db");
    expect(shownPath("/Volumes/Taro Backup/m.db")).toBe("m.db");
    // Another user's folder, whose name starts the same way.
    expect(shownPath(`${HOME}2/m.db`)).toBe("m.db");
    // Out of the home folder again, into another user's.
    expect(shownPath(`${HOME}/../jiro/m.db`)).toBe("m.db");
    expect(shownPath("jiro/m.db")).toBe("m.db");
    const windows = "C:\\Users\\hanako";
    expect(shownPath(`${windows}\\.cpersona\\m.db`, windows)).toBe(
      "~\\.cpersona\\m.db",
    );
    expect(shownPath("D:\\jiro\\m.db", windows)).toBe("m.db");
    expect(shownPath(`${windows}/.cpersona/m.db`, windows)).toBe(
      "~\\.cpersona\\m.db",
    );
    expect(shownPath("D:\\jiro/m.db", windows)).toBe("m.db");
  });

  it("never holds the user's name, in whatever form it is written", () => {
    expect(shownPath(`${HOME}/hanako-notes/m.db`)).toBe("m.db");
    expect(shownPath("/USERS/HANAKO/m.db")).toBe("m.db");
    expect(shownPath(`${HOME}/x/Hanako.db`)).toBe("***");
    expect(shownPath("/data/my-hanako.db")).toBe("***");
    // Composed in one place and not in the other, as macOS can give it.
    expect(shownPath("/d/Jos\u0065\u0301.db", "/Users/jos\u00e9")).toBe("***");
    expect(shownPath("/d/hana\u200bko.db")).toBe("***");
    // The user is not known.
    for (const home of ["", "/"])
      expect(shownPath("/Users/hanako/m.db", home)).toBe("***");
  });

  it("stays on its line", () => {
    expect(shownPath(`${HOME}/a\nトークン: b\u202e.db`)).toBe(
      "~/aトークン: b.db",
    );
  });
});
