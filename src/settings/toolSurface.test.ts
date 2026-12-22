import { describe, expect, it } from "vitest";
import {
  type Checked,
  canShorten,
  decidedText,
  type Instructions,
  otherList,
  pickShort,
  readToolSurface,
  saidOf,
  storeDecides,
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

  it("says what decided it, and that nothing can be changed here when that was not the store", () => {
    const fixed = /で指定されているため、ここでは変更できません。$/;
    expect(decidedText("connection")).toMatch(/^接続の設定/);
    expect(decidedText("connection")).toMatch(fixed);
    expect(decidedText("server")).toMatch(/^CPersonaサービスの設定/);
    expect(decidedText("server")).toMatch(fixed);
    // These follow the store's path.
    expect(decidedText("store_choice")).toMatch(/^の設定です。/);
    expect(decidedText("store_age")).toMatch(/^の初期設定です。/);
    for (const by of ["store_choice", "store_age"] as const)
      expect(decidedText(by)).toContain("AIアプリ側の設定");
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
    expect(title).toMatch(/ツールの名前と同じ語があります$/);
    expect(title).not.toMatch(/呼び出/);
  });

  it("is a file that could not be read, never taken for nothing found", () => {
    const alone = saidOf(apps({ id: "code", state: "nothing" }, unreadable));
    expect(alone?.title).toMatch(/確認できない/);
    expect(alone?.warn).toBe(true);
    expect(alone?.apps).toEqual([{ name: "Codex", names: null }]);
    // Beside a name that was found, both are told.
    const both = saidOf(apps(named("code", "recall"), unreadable));
    expect(both?.title).toMatch(/があります$/);
    expect(both?.apps.map((app) => app.names)).toEqual([["recall"], null]);
  });

  it("names the apps that were looked at and says that projects' own files were not", () => {
    const about = saidOf(apps(named("code", "recall"), unreadable))?.about;
    expect(about).toContain("Claude Code、Codexの、");
    expect(about).toMatch(
      /ほかのファイルに分けた指示と、プロジェクトごとの指示ファイルは対象外です。$/,
    );
  });

  it("is a check that failed, with the reason and without a word on what was looked at", () => {
    const said = saidOf(down);
    expect(said).toMatchObject({ warn: true, apps: [], about: null });
    expect(said?.title).toMatch(/確認できませんでした$/);
    expect(said?.reason).toBe("CPersonaサービスに接続できません。");
    expect(
      saidOf({ failed: { kind: "http", status: 503, message: "stopping" } })
        ?.reason,
    ).toBe("エラー内容: stopping");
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
