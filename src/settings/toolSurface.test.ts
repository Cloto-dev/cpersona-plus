import { describe, expect, it } from "vitest";
import {
  type Checked,
  canShorten,
  type Instructions,
  otherList,
  pickShort,
  readToolSurface,
  saidOf,
  storeDecides,
  type ToolSurface,
  toolLine,
} from "./toolSurface";

const answer = {
  ok: true,
  surface: "full",
  decided_by: "store_age",
  store_choice: null,
};

describe("the store's tool list", () => {
  it("is read as the service answers it", () => {
    expect(readToolSurface(answer)).toMatchObject(answer);
    expect(
      readToolSurface({ ...answer, store_choice: "default" })?.store_choice,
    ).toBe("default");
  });

  it("is not read from an answer in words this app does not know", () => {
    for (const other of [
      null,
      "full",
      {},
      { ...answer, surface: "tiny" },
      { ...answer, decided_by: "moon" },
      { ...answer, store_choice: "tiny" },
      { ...answer, store_choice: undefined },
    ])
      expect(readToolSurface(other)).toBeNull();
  });

  it("is the store's to choose only when nothing asked first decided", () => {
    const by = (["connection", "server", "store_choice", "store_age"] as const)
      .map((decided_by) => readToolSurface({ ...answer, decided_by }))
      .map((s) => s && storeDecides(s));
    expect(by).toEqual([false, false, true, true]);
  });

  it("is turned to the other one", () => {
    const from = (surface: "default" | "full") =>
      otherList({ surface, decided_by: "store_age", store_choice: null });
    expect([from("default"), from("full")]).toEqual(["full", "default"]);
  });
});

const apps = (...found: Instructions[]): Checked => ({ apps: found });
const named = (id: Instructions["id"], ...names: string[]): Instructions => ({
  id,
  state: "named",
  names,
});
const unreadable: Instructions = { id: "codex", state: "unreadable" };
const clean = apps(
  { id: "code", state: "nothing" },
  { id: "codex", state: "absent" },
);
const down: Checked = { failed: { kind: "unreachable", message: "gone" } };

describe("what the AI apps' instructions hold of the names the short list leaves out", () => {
  it("is nothing to say when every app was looked at and none was found", () => {
    expect(saidOf(clean)).toBeNull();
    expect(saidOf(apps({ id: "grok", state: "absent" }))).toBeNull();
  });

  it("is told by app, with the apps in which nothing was found left out", () => {
    const said = saidOf(
      apps(
        named("code", "recall", "check_health"),
        { id: "codex", state: "nothing" },
        { id: "agy", state: "absent" },
        named("grok", "traverse"),
      ),
    );
    expect(said?.apps).toEqual([
      { name: "Claude Code", names: ["recall", "check_health"] },
      { name: "Grok Build", names: ["traverse"] },
    ]);
    expect(said?.warn).toBe(false);
  });

  it("claims only that a word is there, as a tool's name can be a word of its own", () => {
    const { title } = saidOf(apps(named("code", "recall"))) ?? {};
    expect(title).toBe(
      "指示ファイルに、短い一覧にないツール名と同じ語が見つかりました",
    );
  });

  it("is a file that could not be read, never taken for nothing found", () => {
    const alone = saidOf(apps({ id: "code", state: "nothing" }, unreadable));
    expect(alone?.title).toBe("一部の指示ファイルの読み取りに失敗しました");
    expect(alone?.warn).toBe(true);
    expect(alone?.apps).toEqual([{ name: "Codex", names: null }]);
    // Beside a name that was found, both are told.
    const both = saidOf(apps(named("code", "recall"), unreadable));
    expect(both?.title).toMatch(/見つかりました$/);
    expect(both?.apps.map((app) => app.names)).toEqual([["recall"], null]);
  });

  it("says that projects' own files were not looked at", () => {
    expect(saidOf(apps(named("code", "recall"), unreadable))?.about).toBe(
      "プロジェクト別の指示ファイルは確認していません。",
    );
  });

  it("is a check that failed, with the reason and without a word on what was looked at", () => {
    const said = saidOf(down);
    expect(said).toMatchObject({ warn: true, apps: [], about: null });
    expect(said?.title).toBe("指示ファイルを確認できませんでした");
    expect(said?.reason).toBe("CPersonaサービスに接続できません。");
    expect(
      saidOf({ failed: { kind: "http", status: 503, message: "stopping" } })
        ?.reason,
    ).toBe("エラー内容: stopping");
  });
});

describe("the row's one line", () => {
  const short: ToolSurface = {
    surface: "default",
    decided_by: "store_choice",
    store_choice: "default",
  };
  const full: ToolSurface = { ...short, surface: "full", store_choice: "full" };
  const found = saidOf(apps(named("code", "recall"), unreadable));
  const NAMES = "AIアプリの指示ファイルに短い一覧にないツール名があります";

  it("says nothing where the switch says it all", () => {
    for (const s of [short, full])
      expect(toolLine(s, null, false)).toEqual({
        line: null,
        warn: false,
        details: false,
      });
  });

  it("says why the switch is off limits, and what a change waits for", () => {
    for (const decided_by of ["connection", "server"] as const)
      expect(toolLine({ ...full, decided_by }, null, false)).toEqual({
        line: "環境変数CPERSONA_TOOL_SURFACEで指定済みのため変更できません",
        warn: false,
        details: false,
      });
    expect(toolLine(full, null, true)).toEqual({
      line: "AIアプリの次のセッションから反映されます",
      warn: false,
      details: false,
    });
  });

  it("warns of names the short list leaves out, only while it is the one in use", () => {
    const warning = { line: NAMES, warn: true, details: true };
    expect(toolLine(short, found, false)).toEqual(warning);
    // Before what else there is to say, which is no problem.
    expect(toolLine(short, found, true)).toEqual(warning);
    expect(toolLine({ ...short, decided_by: "server" }, found, false)).toEqual(
      warning,
    );
    expect(toolLine(full, found, false).line).toBeNull();
  });

  it("says that a file could not be read or nothing was looked at, and claims no names", () => {
    for (const [checked, line] of [
      [apps(unreadable), "一部の指示ファイルの読み取りに失敗しました"],
      [down, "指示ファイルを確認できませんでした"],
    ] as const) {
      const said = saidOf(checked);
      const warning = { line, warn: true, details: true };
      expect(toolLine(short, said, true)).toEqual(warning);
      expect(toolLine(full, said, false).line).toBeNull();
    }
  });
});

describe("a change that can end on the short list", () => {
  it("is the short list or no choice, from the full list", () => {
    const from = (surface: "default" | "full") => {
      const s = { surface, decided_by: "store_choice", store_choice: surface };
      return (["default", "full", null] as const).map((choice) =>
        canShorten(s as Parameters<typeof canShorten>[0], choice),
      );
    };
    expect(from("full")).toEqual([true, false, true]);
    expect(from("default")).toEqual([false, false, false]);
  });

  /** A pick whose check is answered by hand, and what it did in order. */
  function picking() {
    const did: string[] = [];
    let answer: (checked: Checked) => void = () => {};
    const pick = pickShort({
      check: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      show: (checked) => did.push(saidOf(checked) ? "show" : "show nothing"),
      close: () => did.push("close"),
      send: () => did.push("send"),
    });
    const answered = async (checked: Checked) => {
      answer(checked);
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { did, pick, answered };
  }
  const found = apps(named("code", "recall"));

  it("is sent by itself when nothing was found", async () => {
    const { did, answered } = picking();
    expect(did).toEqual([]);
    await answered(clean);
    expect(did).toEqual(["show nothing", "close", "send"]);
  });

  it("waits for the user when there is something to say, whatever it is", async () => {
    for (const checked of [found, apps(unreadable), down]) {
      const { did, pick, answered } = picking();
      await answered(checked);
      expect(did).toEqual(["show"]);
      pick.goOn();
      // A second press, or the box closing, sends nothing more.
      pick.goOn();
      pick.goBack();
      expect(did).toEqual(["show", "close", "send"]);
    }
  });

  it("is not sent once the user went back, before or after the answer", async () => {
    const after = picking();
    await after.answered(found);
    after.pick.goBack();
    after.pick.goOn();
    expect(after.did).toEqual(["show", "close"]);

    for (const late of [clean, found]) {
      const before = picking();
      before.pick.goBack();
      await before.answered(late);
      expect(before.did).toEqual(["close"]);
    }
  });

  it("is sent without waiting for a slow check, once", async () => {
    for (const late of [clean, found]) {
      const { did, pick, answered } = picking();
      pick.goOn();
      expect(did).toEqual(["close", "send"]);
      await answered(late);
      expect(did).toEqual(["close", "send"]);
    }
  });

  it("leaves a pick made after it alone when its own answer comes late", async () => {
    const first = picking();
    first.pick.goBack();
    const second = picking();
    await first.answered(clean);
    expect(second.did).toEqual([]);
    await second.answered(clean);
    expect(second.did).toContain("send");
  });
});
