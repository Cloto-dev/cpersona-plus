// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ModelAnswer, StoreInUse } from "./commands";
import { advance, begun, initial, offered, reduce } from "./machine";
import { Buttons, Setup, StoreStep } from "./Setup";

// The AI apps' marks look at the system's appearance as they load.
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
const onRemote = () => {};

describe("the setup's button to go on", () => {
  // The next step's button takes the place of the one pressed.
  it("goes one step for a double click, not two", () => {
    let state = reduce(initial(null), {
      type: "store",
      found: "failed",
    });
    const press = (detail: number) => {
      const { children } = Buttons({
        state,
        model: { state: "absent" } as unknown as Parameters<
          typeof Buttons
        >[0]["model"],
        send: (event) => {
          state = reduce(state, event);
        },
      }).props as {
        children: ReactElement<{ onClick: (e: object) => void }>[];
      };
      children[1].props.onClick({ detail });
      return state.step;
    };
    expect([press(1), press(2)]).toEqual([2, 2]);
    // The keyboard presses it without a count.
    expect(press(0)).toBe(3);
  });
});

describe("the setup's button to go on while the choice of a store is kept", () => {
  it("is not disabled, which would take the focus from it", () => {
    const drawn = (keeping: string | null, step: 1 | 2 = 2) => {
      const state = {
        ...initial(null),
        step,
        store: "failed" as const,
        keeping,
      };
      const model = { state: "asking" as const };
      const html = renderToStaticMarkup(
        createElement(Buttons, { state, model, send: () => {} }),
      );
      return html.match(/<button[^>]*id="next"[^>]*>/)?.[0];
    };
    expect(drawn("/new.db")).toContain('aria-disabled="true"');
    expect(drawn("/new.db")).not.toContain('disabled=""');
    expect(drawn(null)).toContain('disabled=""');
    // Back at the first step, it goes on again.
    expect(drawn("/new.db", 1)).not.toContain("disabled");
  });
});

describe("the setup's button to the app's screens", () => {
  it("puts the setup off before a run, and leaves the run to go on after", () => {
    let state = reduce(initial(null), {
      type: "looked",
      missing: true,
      damaged: false,
      outdated: false,
      elsewhere: false,
    });
    const send = (event: Parameters<typeof reduce>[1]) => {
      state = reduce(state, event);
    };
    const said = () => {
      const html = renderToStaticMarkup(
        createElement(Setup, { state, send, onRemote }),
      );
      return html.match(/id="b-setup-leave"[^>]*>([^<]*)</)?.[1];
    };
    expect(said()).toBe("後でセットアップ");
    // The app's screens then show the way back.
    send({ type: "leave" });
    expect([state.open, offered(state)]).toEqual([false, true]);
    send({ type: "enter" });
    send({ type: "store", found: "failed" });
    for (let i = 0; i < 3; i++) send({ type: "next", agreed: false });
    expect([state.step, said()]).toEqual([4, "管理画面を開く"]);
    // Also at the first step, once a run that failed was left for the choices.
    const problem = { reason: "network", detail: "" };
    send({ type: "begin", job: "runtime" });
    send({ type: "failed", job: "runtime", row: "python", problem });
    expect(said()).toBe("管理画面を開く");
    for (let i = 0; i < 3; i++) send({ type: "back" });
    expect([state.step, said()]).toEqual([1, "管理画面を開く"]);
    // Nor is there anything to put off where CPersona works.
    state = { ...initial(null), open: true, works: true };
    expect(said()).toBe("管理画面を開く");
  });
});

describe("an update", () => {
  it("shows only what it does, under its own name", () => {
    let run = begun({ apps: [], agreed: false, update: true });
    const drawn = () =>
      renderToStaticMarkup(
        createElement(Setup, {
          state: { ...initial(null), open: true, step: 4 as const, run },
          send: () => {},
          onRemote,
        }),
      );
    const going = drawn();
    expect(going).toContain('<h1 class="vt">アップデート</h1>');
    expect(going).toContain("<h2>アップデート中</h2>");
    expect(going).not.toMatch(/ステップ|埋め込みモデル|セットアップ/);
    const problem = { reason: "network", detail: "" };
    const done = run;
    run = advance(run, {
      type: "failed",
      job: "runtime",
      row: "python",
      problem,
    });
    expect(drawn()).toContain("<h2>アップデート失敗</h2>");
    expect(drawn()).not.toContain("セットアップ");
    run = (["runtime", "service"] as const).reduce(
      (r, job) => advance(r, { type: "done", job }),
      done,
    );
    expect(drawn()).toContain("<h2>アップデート完了</h2>");
    expect(drawn()).toContain("新しいバージョンのCPersonaが使用されます");
    expect(drawn()).not.toContain("セットアップ");
  });
});

const OFFER: ModelAnswer = { state: "absent", offer: { host: "h", total: 1 } };

describe("the step for the model", () => {
  const step = (more: Partial<StoreInUse>, model: ModelAnswer) => {
    const store = {
      home: "/h",
      path: "/h/s.db",
      exists: false,
      last_used: null,
      search: "vectors",
      embeds: true,
      existing: null,
      new: { path: "/h/s.db", made: false, apart: [] },
      ...more,
    } as StoreInUse;
    const state = { ...initial(null), step: 2 as const, store, model };
    return renderToStaticMarkup(
      createElement(Setup, { state, send: () => {}, onRemote }),
    );
  };

  it("offers the model before and after there is a CPersona to say what it fetches", () => {
    const before = step({}, { state: "not_set_up" });
    expect(before).toContain("bge-m3 (int8)");
    expect(before).toContain("許可するまでダウンロードしません");
    const offer = { host: "huggingface.co", total: 590348288 };
    const after = step({}, { state: "absent", offer });
    for (const said of ["bge-m3 (int8)", "約590MB", "huggingface.co"])
      expect(after).toContain(said);
    expect(after).toContain("ダウンロードして次へ");
    for (const html of [before, after])
      expect(html).not.toMatch(/キーワード|対象外|非対応/);
  });

  it("says in one line what it is for, or that it is there", () => {
    const lead = (model: ModelAnswer) =>
      step({}, model).match(/<p class="lead">([^<]*)</)?.[1];
    const whatFor = "検索語と表現が異なる記憶の検索に使用するモデルです";
    expect(lead({ state: "not_set_up" })).toBe(whatFor);
    expect(lead(OFFER)).toBe(whatFor);
    expect(lead({ state: "ready" })).toBe(
      "埋め込みモデルはダウンロード済みです",
    );
  });

  it("lets the user go on without the download, now and later", () => {
    const after = step({}, { state: "absent", offer: { host: "h", total: 1 } });
    expect(after).toContain('id="b-setup-skip"');
    expect(after).toContain("ダウンロードせずに続行");
    // Where the button to go on downloads nothing, there is nothing to go on without.
    expect(step({}, { state: "not_set_up" })).not.toContain("b-setup-skip");
    const run = { ...begun({ apps: [], agreed: false }) };
    const asked = ["runtime" as const].reduce(
      (r, job) => advance(r, { type: "done", job }),
      run,
    );
    const offered = advance(asked, { type: "offer", offer: OFFER });
    const drawn = (now: typeof run) =>
      renderToStaticMarkup(
        createElement(Setup, {
          state: { ...initial(null), step: 4 as const, run: now },
          send: () => {},
          onRemote,
        }),
      );
    expect(drawn(offered)).toMatch(
      /id="b-setup-decline"[^>]*>ダウンロードせずに続行<.*id="b-setup-agree"/,
    );
    const declined = drawn(advance(offered, { type: "decline" }));
    expect(declined).toContain("未ダウンロード");
    expect(declined).toContain(
      "検索はキーワード検索のみで、設定画面からダウンロードできます",
    );
    expect(declined).not.toMatch(/b-setup-(decline|agree)/);
    // Only the checksum's row says so: the step for the model does not.
    expect(declined.split("対象外")).toHaveLength(2);
  });

  it("takes a press of the button to go on without it once, as no agreement", () => {
    const sent: object[] = [];
    const drawn = Buttons({
      state: { ...initial(null), step: 2 },
      model: { state: "offer", rows: [], dir: "", said: "" },
      send: (event) => sent.push(event),
    }).props as { children: ReactElement<{ children: ReactNode[] }>[] };
    const skip = drawn.children[0].props.children.find(
      (b) => isValidElement<{ id: string }>(b) && b.props.id === "b-setup-skip",
    ) as ReactElement<{ onClick: (e: object) => void }>;
    skip.props.onClick({ detail: 1 });
    skip.props.onClick({ detail: 2 });
    expect(sent).toEqual([{ type: "next", agreed: false, declined: true }]);
  });

  it("says that the setup leaves it out where nothing would use it", () => {
    const html = step({ search: "words", embeds: false }, { state: "absent" });
    expect(html).toContain("対象外");
    expect(html).toContain("キーワード検索のみ");
    // It is CPersona that has no use for it, which is said of nothing else.
    expect(html).toContain("使用するCPersonaが非対応");
    expect(html.split("非対応")).toHaveLength(2);
    expect(html).not.toContain("ダウンロードして次へ");
  });
});

describe("the step for the store", () => {
  const found: StoreInUse = {
    home: "/Users/someone",
    path: "/Users/someone/.claude/cpersona.db",
    exists: true,
    last_used: "2026-12-20T20:00:00+00:00",
    search: "words",
    embeds: false,
    existing: {
      path: "/Users/someone/.claude/cpersona.db",
      last_used: "2026-12-20T20:00:00+00:00",
      apart: [],
    },
    new: {
      path: "/Users/someone/.cpersona/memory.db",
      made: false,
      apart: ["cursor"],
    },
  };
  const showing = (store: StoreInUse) => ({ ...initial(null), store });
  const drawn = (state: ReturnType<typeof showing>) =>
    renderToStaticMarkup(createElement(StoreStep, { state, send: () => {} }));

  /** The radios of the step, whose components hold no state. */
  function radios(node: ReactNode): ReactElement<{
    id: string;
    name: string;
    onChange: () => void;
  }>[] {
    if (Array.isArray(node)) return node.flatMap(radios);
    if (!isValidElement<{ children?: ReactNode }>(node)) return [];
    if (typeof node.type === "function")
      return radios((node.type as (p: unknown) => ReactNode)(node.props));
    return node.type === "input"
      ? [node as never]
      : radios(node.props.children);
  }

  it("offers no choice where no store is there", () => {
    const none = {
      ...found,
      path: found.new.path,
      exists: false,
      existing: null,
    };
    const html = drawn(showing(none));
    expect(html).toContain("<h2>記録先</h2>");
    expect(html).toContain("空の記録先を作成します");
    expect(html).toContain("~/.cpersona/memory.db");
    expect(html).not.toMatch(/<input|<label|class="opt on"|引き続き/);
  });

  it("offers the store that is there, chosen, and a new one", () => {
    const html = drawn(showing(found));
    expect(html).toContain("<h2>記録先の選択</h2>");
    const [, there, made] = html.split("<label");
    expect(there).toMatch(/class="opt on" data-id="existing".*checked=""/);
    expect(there).toContain(
      '<b>既存の記録先を使用</b><span class="d">最終使用日は2026-12-21です</span>',
    );
    expect(there).toContain("~/.claude/cpersona.db");
    expect(made).toMatch(/class="opt" data-id="new"/);
    expect(made).not.toContain("checked");
    expect(made).toContain("~/.cpersona/memory.db");
    expect(html).not.toContain("引き続き");
  });

  it("leaves out the day where it is not known", () => {
    const { existing } = found;
    const unknown = existing && { ...existing, last_used: null };
    const html = drawn(showing({ ...found, existing: unknown }));
    expect(html).toContain('<b>既存の記録先を使用</b><span class="mono">');
  });

  it("says that the choice could not be kept, until it is made again", () => {
    const said = '<p class="d w">記録先の選択の保存に失敗しました</p>';
    const kept = showing(found);
    const unkept = reduce(kept, { type: "unkept" });
    expect(drawn(kept)).not.toContain(said);
    expect(drawn(unkept as typeof kept)).toContain(said);
    const again = reduce(unkept, { type: "pick-store", store: "new" });
    expect(drawn(again as typeof kept)).not.toContain(said);
  });

  it("still offers both when the new one was made by a run that failed", () => {
    const made = { path: found.new.path, made: true, apart: [] };
    const html = drawn(showing({ ...found, path: made.path, new: made }));
    const [, there, again] = html.split("<label");
    expect(there).toContain("~/.claude/cpersona.db");
    expect(there).not.toContain("checked");
    expect(again).toMatch(/class="opt on" data-id="new".*checked=""/);
    expect(again).toContain("~/.cpersona/memory.db");
    // It can hold memories by now.
    expect(again).toContain("前回のセットアップで作成済みの記録先です");
    expect(html).not.toContain("空の記録先");
  });

  it("is one group of radios, and warns under a new store that is picked", () => {
    let state: ReturnType<typeof initial> = showing(found);
    const step = () =>
      radios(
        StoreStep({
          state,
          send: (event) => {
            state = reduce(state, event);
          },
        }),
      );
    // The system's own radios of one name: the arrow keys move between them.
    expect(step().map((r) => [r.props.name, r.props.id])).toEqual([
      ["store", "st-existing"],
      ["store", "st-new"],
    ]);
    step()[1].props.onChange();
    const html = drawn(state as ReturnType<typeof showing>);
    const [, there, made] = html.split("<label");
    expect(there).not.toContain("checked");
    expect(made).toMatch(/class="opt on" data-id="new".*checked=""/);
    expect(made).toContain(
      "別の記録先を使用中のAIアプリ(Cursor)とは記憶を共有しません",
    );
    step()[0].props.onChange();
    expect(state.pickedStore).toBe("existing");
  });

  it("keeps the size of a radio beside the warning", () => {
    // The tests lay nothing out, so the rule itself is looked for.
    const css = readFileSync("src/setup/setup.css", "utf8");
    expect(css).toMatch(/\.opt input,\n\.app input \{\n {2}flex: none;/);
  });

  it("names the AI apps on another store than the one that is there", () => {
    // A run that failed had connected Cursor to the new one.
    const { existing } = found;
    const apart = existing && { ...existing, apart: ["cursor" as const] };
    const html = drawn(showing({ ...found, existing: apart }));
    const [, there, made] = html.split("<label");
    expect(there).toContain(
      "別の記録先を使用中のAIアプリ(Cursor)とは記憶を共有しません",
    );
    expect(made).not.toContain("引き続き");
  });
});

describe("the setup's way to a CPersona on another computer", () => {
  it("is on the first step alone, where the store on this computer is told of", () => {
    const offers = ([1, 2, 3] as const).map((step) =>
      renderToStaticMarkup(
        createElement(Setup, {
          state: { ...initial(null), step },
          send: () => {},
          onRemote,
        }),
      ).includes('id="b-setup-remote"'),
    );
    expect(offers).toEqual([true, false, false]);
  });
});
