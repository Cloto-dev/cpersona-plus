import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import {
  APPS,
  type AppId,
  type Conn,
  type Filter,
  type Note,
  type Plan,
  type Way,
} from "./apps";
import { Connections } from "./Connections";
import type { Found } from "./status";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

let page: ReturnType<typeof blankPage>["page"];
let end = async () => {};
/** The ids of the parts brought into view. */
const viewed: string[] = [];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const blank = blankPage();
  page = blank.page;
  vi.stubGlobal("window", blank.window);
  vi.stubGlobal("document", page);
  viewed.splice(0);
  Object.assign(Part.prototype, {
    scrollIntoView(this: Part) {
      viewed.push(...buttons(this).map((b) => b.id));
    },
  });
});
afterEach(async () => {
  await end();
  Reflect.deleteProperty(Part.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

const every = (part: Part, is: (p: Part) => boolean): Part[] => [
  ...(is(part) ? [part] : []),
  ...part.children.flatMap((c) => every(c, is)),
];
const buttons = (part: Part) => every(part, (p) => p.nodeName === "BUTTON");
const classed = (part: Part, name: string) =>
  every(part, (p) => p.attributes.class?.split(" ")[0] === name);

const FREE: Note = { blocked: null };
const conns = (...on: AppId[]): Conn[] =>
  APPS.map(({ id }) => ({ state: on.includes(id) ? "on" : "off" }));
/** Every row free, but for what is noted of some. */
const noted = (rows: Partial<Record<AppId, Note>>) =>
  APPS.map(({ id }) => rows[id] ?? FREE);

const PLAN: Plan = {
  entry: "cpersona",
  starts: "uvx",
  from: "2.6.7",
  to: "2.7.0b1",
  store: "/s.db",
  keeps: ["timeout"],
  others: [],
};

interface Shown {
  conns: Conn[];
  filter?: Filter;
  notes?: Note[];
  damaged?: boolean;
  look?: () => Promise<void>;
}

/** The screen in these states, and what pressing its buttons asked for. */
async function screen(first: Shown) {
  const asked: [AppId, Way | "ask" | "cancel"][] = [];
  const opened: string[] = [];
  const root = new Part("DIV", page);
  const react = createRoot(root as never);
  const show = ({
    conns,
    filter = "all",
    notes,
    damaged = false,
    look,
  }: Shown) => {
    const found: Found = {
      state: "ready",
      conns,
      notes: notes ?? noted({}),
      set: (id, dir) => asked.push([id, dir]),
      look: look ?? (async () => {}),
      ask: (id) => asked.push([id, "ask"]),
      cancel: (id) => asked.push([id, "cancel"]),
    };
    return act(async () =>
      react.render(
        createElement(Connections, {
          found,
          filter,
          damaged,
          onStore: () => opened.push("store"),
          onSetup: () => opened.push("setup"),
        }),
      ),
    );
  };
  await show(first);
  end = async () => act(async () => react.unmount());
  const at = (id: string) => root.find((p) => p.id === id);
  const has = (id: string) => !!at(id);
  const press = (id: string) =>
    act(async () => {
      const target = at(id);
      if (!target) throw new Error(`no button ${id}`);
      for (const hear of root.listeners)
        hear({
          type: "click",
          target,
          button: 0,
          stopPropagation() {},
          preventDefault() {},
        });
    });
  return {
    asked,
    opened,
    show,
    at,
    has,
    press,
    /** The buttons' ids in order, with "-" for one that cannot be pressed. */
    ids: () =>
      buttons(root).map((b) => b.id + ("disabled" in b.attributes ? "-" : "")),
    title: () => every(root, (p) => p.nodeName === "H1")[0]?.textContent,
    /** Each row's name and line, with "!" where the line warns. */
    rows: () =>
      classed(root, "row").map((row) => {
        const [line] = classed(row, "d");
        const warns = line.attributes.class === "d w";
        const name = classed(row, "t").map((t) => `${t.textContent}: `);
        return `${name}${warns ? "!" : ""}${line.textContent}`;
      }),
    /** Each open panel: its name for a screen reader, its texts and its buttons. */
    panels: () =>
      every(root, (p) => p.attributes.role === "group").map((panel) => [
        panel.attributes["aria-label"],
        ...every(panel, (p) =>
          ["P", "SPAN", "BUTTON"].includes(p.nodeName),
        ).map((p) => p.textContent),
      ]),
    says: () => root.textContent,
  };
}

describe("Connections", () => {
  it("lists under its title the rows of the filter", async () => {
    const s = await screen({ conns: conns("code", "agy") });
    const on = ["Claude Code: 接続済み", "Antigravity: 接続済み"];
    const off = ["Codex", "Claude Desktop", "Cursor", "Grok Build"].map(
      (name) => `${name}: 未接続`,
    );
    expect(s.title()).toBe("AIアプリとの接続");
    expect(s.rows()).toEqual([on[0], off[0], off[1], off[2], on[1], off[3]]);
    await s.show({ conns: conns("code", "agy"), filter: "on" });
    expect(s.rows()).toEqual(on);
    await s.show({ conns: conns("code", "agy"), filter: "off" });
    expect(s.rows()).toEqual(off);
    await s.show({ conns: conns(), filter: "on" });
    expect(s.rows()).toEqual(["該当するAIアプリはありません"]);
  });

  it("draws a row's line and buttons as the row has them", async () => {
    const s = await screen({
      conns: conns("code", "agy"),
      notes: noted({
        codex: { blocked: null, plugin: "installed" },
        agy: { blocked: "unsupported" },
      }),
    });
    expect(s.rows().slice(3, 5)).toEqual([
      "Cursor: 未接続",
      "Antigravity: !AIアプリが読み込む設定ファイルを特定できないため接続できません",
    ]);
    // What cannot be pressed is drawn so, and a press of it does nothing.
    expect(s.ids()).toEqual([
      "b-dc-code",
      "b-cn-codex",
      "b-dc-codex-more",
      "b-cn-desktop",
      "b-cn-cursor",
      "b-dc-agy-",
      "b-cn-grok",
      "b-dcall",
    ]);
    await s.press("b-dc-agy");
    expect(s.asked).toEqual([]);
    const classes = ["b-dc-code", "b-cn-cursor"].map(
      (id) => s.at(id)?.attributes.class,
    );
    expect(classes).toEqual(["btn", "btn p"]);
    // A menu is told from the other rows' by the AI app's name.
    expect(s.at("b-dc-codex-more")?.attributes["aria-label"]).toBe(
      "Codexのその他の操作",
    );
  });

  it("changes the row a button is in, the way the button says", async () => {
    const s = await screen({ conns: conns("code", "agy") });
    expect(s.ids()).toEqual([
      "b-dc-code",
      "b-cn-codex",
      "b-cn-desktop",
      "b-cn-cursor",
      "b-dc-agy",
      "b-cn-grok",
      "b-dcall",
    ]);
    await s.press("b-dc-agy");
    await s.press("b-cn-cursor");
    // Neither takes away what cannot be had back, so both act at once.
    expect(s.asked).toEqual([
      ["agy", "off"],
      ["cursor", "on"],
    ]);
  });

  it("disconnects every row that may be, once the user agrees to すべての接続を解除", async () => {
    const notes = noted({ agy: { blocked: "unsupported" } });
    const s = await screen({ conns: conns("code", "desktop", "agy"), notes });
    await s.press("b-dcall");
    expect(s.asked).toEqual([]);
    expect(s.panels()).toEqual([
      [
        "解除する",
        "CPersona+が追加・切り替えた設定とプラグインを削除します。設定ファイルのバックアップは事前に作成され、保存済みの記憶は削除されません。",
        "解除する",
        "キャンセル",
      ],
    ]);
    // The panel is in the button's place.
    expect(s.has("b-dcall")).toBe(false);
    await s.press("b-dcall-no");
    expect([s.has("b-dcall"), s.has("b-dcall-ok")]).toEqual([true, false]);
    await s.press("b-dcall");
    await s.press("b-dcall-ok");
    expect(s.asked).toEqual([
      ["code", "off"],
      ["desktop", "off"],
    ]);
    expect(s.has("b-dcall-ok")).toBe(false);
  });

  it("takes すべての接続を解除 back when nothing is left to disconnect", async () => {
    const s = await screen({ conns: conns("code") });
    await s.press("b-dcall");
    await s.show({ conns: conns() });
    expect(s.has("b-dcall-ok")).toBe(false);
    // The button cannot be pressed then.
    expect(s.ids()).toContain("b-dcall-");
    await s.press("b-dcall");
    expect(s.has("b-dcall-ok")).toBe(false);
    // Nor with a connection that may not be changed.
    const notes = noted({ agy: { blocked: "unsupported" } });
    await s.show({ conns: conns("agy"), notes });
    await s.press("b-dcall");
    expect(s.has("b-dcall-ok")).toBe(false);
    // The panel does not come back by itself.
    await s.show({ conns: conns("code") });
    expect(s.has("b-dcall-ok")).toBe(false);
  });

  it("has another store chosen where the settings of the one there are in the way", async () => {
    for (const blocked of ["store_settings", "store_settings_last"] as const) {
      const s = await screen({
        conns: conns(),
        notes: noted({ cursor: { blocked } }),
      });
      await s.press("b-st-cursor");
      expect([s.opened, s.asked]).toEqual([["store"], []]);
      await end();
    }
  });

  it("opens the setup where that is what a row waits for, or its CPersona does not start", async () => {
    const s = await screen({
      conns: conns(),
      notes: noted({ cursor: { blocked: "not_set_up" } }),
    });
    await s.press("b-su-cursor");
    expect([s.opened, s.asked]).toEqual([["setup"], []]);
    expect([s.has("b-cn-agy"), s.has("b-su-agy")]).toEqual([true, false]);
    await s.show({ conns: conns(), damaged: true });
    expect([s.has("b-cn-agy"), s.has("b-su-agy")]).toEqual([false, true]);
  });

  it("asks before a switch, and makes it only when the user agrees", async () => {
    const row = (more: Partial<Note>) => ({
      conns: conns(),
      notes: noted({
        cursor: { blocked: "other_install", switchBlocked: null, ...more },
      }),
    });
    const s = await screen(row({}));
    expect(s.has("b-swok-cursor")).toBe(false);
    await s.press("b-sw-cursor");
    expect(s.asked.splice(0)).toEqual([["cursor", "ask"]]);

    await s.show(row({ plan: "asking" }));
    expect(s.has("b-swok-cursor")).toBe(false);
    await s.show(row({ plan: PLAN }));
    // The row says what it did, and its buttons are the panel's.
    expect(s.rows()[3]).toBe(
      "Cursor: 未接続、CPersona+以外でインストールしたCPersonaを使用中です",
    );
    expect(s.has("b-sw-cursor")).toBe(false);
    expect(viewed).toEqual(["b-swok-cursor", "b-swno-cursor"]);
    await s.press("b-swno-cursor");
    await s.press("b-swok-cursor");
    expect(s.asked.splice(0)).toEqual([
      ["cursor", "cancel"],
      ["cursor", "switch"],
    ]);
    // Who stays on another install is said where there is one, and always that there can
    // be one the app cannot see.
    const panel = (...others: string[]) => [
      [
        "切り替える",
        "設定名",
        "cpersona",
        "現在のCPersona",
        "2.6.7(uvxで起動)",
        "切り替え後のCPersona",
        "2.7.0b1(CPersona+付属)",
        "記録先",
        "/s.db",
        "変更されない設定",
        "timeout",
        "起動方法のみを変更し、現在のCPersonaと保存済みの記憶は削除しません。Cursorの再起動後に有効になります。",
        ...others,
        "CPersona+が検出できない接続が同じ記録先を異なる設定で使用中の場合、切り替え後に一方の接続が拒否される場合があります。",
        "切り替える",
        "キャンセル",
      ],
    ];
    expect(s.panels()).toEqual(panel());
    await s.show(row({ plan: { ...PLAN, others: ["codex"] } }));
    expect(s.panels()).toEqual(
      panel(
        "同じ記録先を使用するCodexも、あわせて切り替えることを推奨します。",
      ),
    );
    // So it is beside the MCP line.
    await s.show({
      ...row({ blocked: null, other: true, plan: PLAN }),
      conns: conns("cursor"),
    });
    expect(s.has("b-dc-cursor")).toBe(false);
    await s.press("b-swok-cursor");
    expect(s.asked).toEqual([["cursor", "switch"]]);
    // While it is made, there is nothing left to agree to.
    const busy = conns();
    busy[3] = { state: "busy", dir: "switch" };
    await s.show({ ...row({ plan: PLAN }), conns: busy });
    expect(s.has("b-swok-cursor")).toBe(false);
  });

  it("puts a switched entry back, or removes it, once the user agrees", async () => {
    const s = await screen({
      conns: conns("agy"),
      notes: noted({ agy: { blocked: null, undo: "ready" } }),
    });
    const presses = [
      {
        by: ["b-un-agy-more", "b-un-agy"],
        ok: "元に戻す",
        said: "切り替え前のCPersonaが古いバージョンの場合、記録先の読み取りに失敗する場合があります。",
        way: "undo",
      },
      {
        by: ["b-dc-agy"],
        ok: "解除する",
        said: "切り替えた設定を削除します。解除後は「元に戻す」を使用できません。",
        way: "off",
      },
    ];
    for (const { by, ok, said, way } of presses) {
      for (const id of by) {
        viewed.splice(0);
        await s.press(id);
      }
      expect(s.asked).toEqual([]);
      expect(s.panels()).toEqual([[ok, said, ok, "キャンセル"]]);
      // The row's own buttons are away meanwhile.
      expect([s.has("b-dc-agy"), s.has("b-un-agy-more")]).toEqual([
        false,
        false,
      ]);
      expect(viewed).toEqual(["b-ok-agy", "b-no-agy"]);
      await s.press("b-ok-agy");
      expect(s.asked.splice(0)).toEqual([["agy", way]]);
      expect(s.panels()).toEqual([]);
    }
  });

  it("has the keyboard go on in a panel, and from the row once it is gone", async () => {
    const state = (plan?: Plan) => ({
      conns: conns("code"),
      notes: noted({
        codex: { blocked: null, plugin: "other" },
        cursor: { blocked: "other_install", switchBlocked: null, plan },
      }),
    });
    const s = await screen(state());
    const body = new Part("BODY", page);
    const elsewhere = new Part("BUTTON", page);
    const focused = () => (page as { activeElement?: Part }).activeElement;
    const cases = [
      {
        open: () => s.press("b-cn-codex"),
        close: () => s.press("b-no-codex"),
        ok: "b-ok-codex",
        there: "b-cn-codex",
      },
      {
        open: () => s.show(state(PLAN)),
        close: () => s.show(state()),
        ok: "b-swok-cursor",
        there: "b-sw-cursor",
      },
      {
        open: () => s.press("b-dcall"),
        close: () => s.press("b-dcall-no"),
        ok: "b-dcall-ok",
        there: "b-dcall",
      },
    ];
    for (const { open, close, ok, there } of cases) {
      // A browser leaves the keyboard to the body when what had it goes.
      Object.assign(page, { body, activeElement: body });
      await open();
      const panel = focused();
      expect(panel?.attributes.role).toBe("group");
      expect(panel?.contains(s.at(ok) ?? null)).toBe(true);
      // Without this a browser gives it no focus.
      expect(panel?.attributes.tabindex).toBe("-1");
      Object.assign(page, { activeElement: body });
      await close();
      // What is asked for is where the button is that is back.
      let row = s.at(there) ?? null;
      expect(row).not.toBe(null);
      while (row && !row.attributes["data-k"]) row = row.parentNode;
      const back = row && `[data-k="${row.attributes["data-k"]}"] button`;
      expect(page.asked.splice(0)).toEqual([back ?? `#${there}`]);

      // The user's own place is left alone, while the panel is open and when it goes.
      await open();
      elsewhere.focus();
      await s.show(ok === "b-swok-cursor" ? state(PLAN) : state());
      expect(s.has(ok)).toBe(true);
      expect(focused()).toBe(elsewhere);
      await close();
      expect(page.asked).toEqual([]);
      expect(focused()).toBe(elsewhere);
    }
  });

  it("keeps one row's question at a time, and forgets one the user does not want", async () => {
    const other: Note = { blocked: null, plugin: "other" };
    const s = await screen({
      conns: conns("code"),
      notes: noted({ code: other, codex: other }),
    });
    await s.press("b-pl-code");
    await s.press("b-cn-codex");
    expect([s.has("b-ok-code"), s.has("b-ok-codex")]).toEqual([false, true]);
    await s.press("b-no-codex");
    expect([s.has("b-cn-codex"), s.has("b-ok-codex")]).toEqual([true, false]);
    expect(s.asked).toEqual([]);
    await s.press("b-cn-codex");
    await s.press("b-ok-codex");
    expect(s.asked).toEqual([["codex", "on"]]);
  });

  it("takes a question back when what it says no longer holds", async () => {
    const row = (note: Partial<Note>) => ({
      conns: conns("code"),
      notes: noted({
        code: { blocked: null, plugin: "other", undo: "ready", ...note },
      }),
    });
    const s = await screen(row({}));
    await s.press("b-pl-code");
    // Read again, and the same is there: all that the press comes to.
    await s.show(row({}));
    expect(s.panels()).toEqual([
      [
        "切り替える",
        "別の配布元のCPersonaプラグインを削除し、CPersona+のプラグインをインストールします。",
        "インストール後は「元に戻す」を使用できません。",
        "切り替える",
        "キャンセル",
      ],
    ]);
    // The button is still there, but its press comes to something else.
    await s.show(row({ undo: "changed" }));
    expect([s.has("b-pl-code"), s.has("b-ok-code")]).toEqual([true, false]);
    // What was asked before is not agreed to by the settings coming back.
    await s.show(row({}));
    expect(s.has("b-ok-code")).toBe(false);
    await s.press("b-pl-code");
    const busy = conns("code");
    busy[0] = { state: "busy", dir: "off" };
    await s.show({ ...row({}), conns: busy });
    expect(s.has("b-ok-code")).toBe(false);
  });

  it("shows and hides the approval steps without changing the row", async () => {
    const waiting = conns();
    waiting[1] = { state: "pending" };
    const s = await screen({ conns: waiting });
    const steps = () => [
      s.has("b-approve"),
      s.at("b-help")?.attributes["aria-expanded"],
    ];
    expect(steps()).toEqual([false, "false"]);
    await s.press("b-help");
    expect(steps()).toEqual([true, "true"]);
    await s.press("b-help");
    expect(steps()).toEqual([false, "false"]);
    expect(s.asked).toEqual([]);
    // A button that opens no such thing does not say so.
    expect(s.at("b-cn-code")?.attributes).not.toHaveProperty("aria-expanded");
    // Where the setup is wanted more, the steps are in the menu.
    const codex: Note = {
      blocked: null,
      other: true,
      switchBlocked: "not_set_up",
      failed: "not_set_up",
      asked: "switch",
    };
    await s.show({ conns: waiting, notes: noted({ codex }) });
    expect(s.has("b-su-codex")).toBe(true);
    await s.press("b-help-more");
    await s.press("b-help");
    expect(s.has("b-approve")).toBe(true);
  });

  it("reads the settings for the approval, and says when it is not there yet", async () => {
    const row = (state: "pending" | "on") => {
      const all = conns();
      all[1] = { state };
      return { conns: all, look };
    };
    const notYet = "CodexのCPersonaのフックが未承認です。";
    const looks: (() => void)[] = [];
    const look = () => new Promise<void>((done) => looks.push(done));
    const s = await screen(row("pending"));
    await s.press("b-help");
    await s.press("b-approve");
    expect(looks).toHaveLength(1);
    // It says nothing before the settings were read.
    expect(s.says()).not.toContain(notYet);
    await act(async () => looks[0]());
    expect(s.says()).toContain(notYet);
    // Once the row waits no more, neither the steps nor the note are there.
    await s.show(row("on"));
    expect(s.says()).not.toContain(notYet);
    await s.show(row("pending"));
    await s.press("b-help");
    expect(s.has("b-approve")).toBe(false);
  });

  it("says that the settings could not be read, and that a browser cannot read them", async () => {
    let again = 0;
    const said = async (found: Found) => {
      const root = new Part("DIV", page);
      const react = createRoot(root as never);
      await act(async () =>
        react.render(
          createElement(Connections, {
            found,
            filter: "all",
            damaged: false,
            onStore: () => {},
            onSetup: () => {},
          }),
        ),
      );
      const target = root.find((p) => p.id === "b-conn-again");
      if (target)
        for (const hear of root.listeners) hear({ type: "click", target });
      const text = root.textContent;
      await act(async () => react.unmount());
      return text;
    };
    expect(await said({ state: "failed", again: () => again++ })).toBe(
      "AIアプリとの接続AIアプリの設定の確認に失敗しました再読み込み",
    );
    expect(again).toBe(1);
    expect(await said({ state: "outside" })).toBe(
      "AIアプリとの接続この画面はCPersona+アプリでのみ使用できます",
    );
    expect(again).toBe(1);
  });
});
