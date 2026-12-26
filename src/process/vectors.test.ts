import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Answer,
  ASK_AGAIN_MS,
  followVectors,
  JUST_STARTED_MS,
  PARKED_MS,
  PUT_OFF_MAX,
  type Said,
  vectorsRow,
} from "./vectors";

type Counts = Extract<Said, { kind: "counts" }>;

const counts = (more: Partial<Counts> = {}): Counts => ({
  kind: "counts",
  repairing: false,
  fill: "idle",
  server_ok: false,
  done: 0,
  total: 1234,
  remaining: 1234,
  failed: 0,
  ...more,
});
/** Every record has its embedding, and the embedding server works. */
const ALL = counts({ remaining: 0, server_ok: true });
const answer = (said: Said, more: Partial<Answer> = {}): Answer => ({
  said,
  known: true,
  model: "bge-m3-int8",
  press: null,
  ...more,
});
/** The row's line, whether it warns, and what its button does. */
const read = (said: Said, more: Partial<Answer> = {}) => {
  const row = vectorsRow(answer(said, more));
  return row && [row.line, row.warn, row.main];
};

const DONE = "埋め込み追加済み";
const REPAIRING = "修復・追加中、残り1,234件です";
const MISSING = "埋め込みのない記録が1,234件、自動追加は停止中です";
const PARKED = "埋め込みモデルが使用不可のため中断中、残り1,234件です";

describe("the row of the embeddings", () => {
  it("says that every record has one", () => {
    // A repair made the last ones while the fill waits for the embedding server, or while
    // there is none, and what the fill could not do earlier was done since.
    for (const fill of ["idle", "disabled", "paused_backend"] as const)
      expect(read({ ...ALL, failed: 3, fill })).toEqual([DONE, false, null]);
  });

  it("does not say that all is well while the embedding server cannot be used", () => {
    // As in a store that is new, where the server does not start.
    for (const fill of ["idle", "disabled", "paused_backend"] as const) {
      const said = { ...ALL, server_ok: false, total: 0, fill };
      expect(read(said)).toEqual([
        "埋め込みモデルが使用不可のため、検索はキーワード検索のみです",
        true,
        null,
      ]);
      expect(vectorsRow(answer(said))?.mark).toBe("stopped");
    }
  });

  it("is called by the model that makes them", () => {
    const name = (model: string | null) =>
      vectorsRow(answer(counts(), { model }))?.name;
    expect(name("bge-m3-int8")).toBe("bge-m3 (int8)");
    expect(name("text-embedding-3-small")).toBe("text-embedding-3-small");
    // None is set up, or a configured server did not say which it runs.
    expect(name(null)).toBe("埋め込みモデル");
  });

  it("offers to make the missing ones where nothing does", () => {
    for (const fill of ["idle", "disabled"] as const)
      expect(read(counts({ fill }))).toEqual([MISSING, false, "add"]);
  });

  it("says how far the fill is", () => {
    expect(
      read(
        counts({ fill: "running", done: 1000, total: 5000, remaining: 4000 }),
      ),
    ).toEqual(["追加中、5,000件中1,000件完了", false, null]);
    expect(read(counts({ fill: "queued" }))).toEqual([
      "追加待ち、残り1,234件です",
      false,
      null,
    ]);
    // Nothing runs while the fill waits for the embedding server.
    expect(read(counts({ fill: "paused_backend" }))).toEqual([
      PARKED,
      true,
      "add",
    ]);
  });

  it("does not say that a server which is starting cannot be used", () => {
    expect(read(counts({ fill: "paused_backend", server_ok: true }))).toEqual([
      "追加待ち、残り1,234件です",
      false,
      null,
    ]);
    // Where no fill waits for it, nothing else makes them.
    expect(read(counts({ server_ok: true }))?.[2]).toBe("add");
  });

  it("says that a repair runs, whatever the fill does", () => {
    for (const fill of ["idle", "queued", "paused_backend"] as const)
      expect(read(counts({ repairing: true, fill }))).toEqual([
        REPAIRING,
        false,
        null,
      ]);
    // The one the press asked for, also before the service says so.
    expect(read(counts(), { press: "doing" })).toEqual([
      REPAIRING,
      false,
      null,
    ]);
  });

  it("says that a store is searched without them", () => {
    expect(read({ kind: "off" })).toEqual([
      "この記録先の埋め込みは無効で、検索はキーワード検索のみです",
      false,
      null,
    ]);
  });

  it("says that a store has no model yet, and leads to where one is to be had", () => {
    expect(read({ kind: "not_set_up" })).toEqual([
      "埋め込みモデルが未ダウンロードで、検索はキーワード検索のみです",
      true,
      "model",
    ]);
  });

  it("leads to the connections from a service that has no embedding server", () => {
    // The model is there, so nothing sends the user to download it.
    expect(read({ kind: "no_server" })).toEqual([
      "別の方法でインストールしたCPersonaがCEmbeddingに非対応のため、検索はキーワード検索のみです",
      true,
      "connections",
    ]);
  });

  it("says that the user keeps the embedding server stopped, which is no problem", () => {
    const line = "CEmbeddingが停止中のため、検索はキーワード検索のみです";
    // Nothing can be added meanwhile, whatever came of the last press.
    for (const press of [null, "failed", "busy", "doing"] as const) {
      expect(read({ kind: "held" }, { press })).toEqual([line, false, null]);
      expect(vectorsRow(answer({ kind: "held" }))?.mark).toBe("paused");
    }
  });

  it("has a tag where another computer makes them, and only where that is said", () => {
    const tag = (remote?: boolean | null) =>
      vectorsRow(answer(counts(), { remote }))?.tag;
    expect(tag(true)).toEqual({
      label: "リモート",
      title: "埋め込みの計算は別のコンピューター上で行われます",
    });
    for (const no of [false, null, undefined]) expect(tag(no)).toBeUndefined();
    // It is of the model, whatever the row says of it.
    const stopped = answer({ kind: "stopped" }, { remote: true });
    expect(vectorsRow(stopped)?.tag?.label).toBe("リモート");
  });

  it("tells a service that does not run from one that could not be read", () => {
    expect(read({ kind: "stopped" })).toEqual([
      "サービスが実行中でないため埋め込みの状態を確認できません",
      false,
      null,
    ]);
    expect(read({ kind: "unreadable" })).toEqual([
      "埋め込みの状態の取得に失敗しました",
      true,
      null,
    ]);
  });

  it("is not there for a CPersona that is not known to tell of them", () => {
    expect(vectorsRow(null)).toBeNull();
    for (const kind of ["silent", "stopped", "unreadable"] as const)
      expect(vectorsRow(answer({ kind }, { known: false }))).toBeNull();
  });

  it("says how many records failed where nothing goes on, and else what does", () => {
    for (const fill of ["idle", "disabled"] as const)
      expect(read(counts({ fill, failed: 1000 }))).toEqual([
        "1,000件の追加に失敗、未追加は合計1,234件です",
        true,
        "add",
      ]);
    for (const said of [
      counts({ fill: "running" }),
      counts({ fill: "queued" }),
      counts({ fill: "paused_backend" }),
      counts({ repairing: true }),
    ])
      expect(read({ ...said, failed: 1000 })).toEqual(read(said));
  });

  it("says what came of a press while nothing makes the missing ones", () => {
    const lines = {
      failed: "追加が途中で失敗しましたが、追加済みの分は保存済みです",
      busy: "記録先の修復中のため埋め込みを追加できませんでした",
    };
    for (const press of ["failed", "busy"] as const) {
      // It can be tried again, and the mark is still that of the state.
      for (const [of, mark] of [
        [counts(), "paused"],
        [counts({ fill: "disabled" }), "paused"],
        [counts({ failed: 3 }), "paused"],
        [counts({ fill: "paused_backend" }), "stopped"],
      ] as const)
        expect(vectorsRow(answer(of, { press }))).toEqual({
          name: "bge-m3 (int8)",
          mark,
          line: lines[press],
          warn: true,
          main: "add",
        });
      // Else the state is what is to be known.
      for (const of of [
        counts({ fill: "running", done: 500, total: 1000, remaining: 500 }),
        counts({ fill: "queued" }),
        counts({ fill: "paused_backend", server_ok: true }),
        counts({ repairing: true }),
        ALL,
        { kind: "stopped" },
        { kind: "off" },
        { kind: "not_set_up" },
        { kind: "no_server" },
        { kind: "unreadable" },
      ] as Said[])
        expect(vectorsRow(answer(of, { press })), JSON.stringify(of)).toEqual(
          vectorsRow(answer(of)),
        );
    }
  });

  it("marks what is in order or at work apart from the rest", () => {
    const mark = (said: Said) => vectorsRow(answer(said))?.mark;
    expect(mark(ALL)).toBe("running");
    expect(mark(counts({ fill: "running" }))).toBe("running");
    expect(mark(counts({ repairing: true }))).toBe("running");
    expect(mark(counts({ fill: "queued" }))).toBe("stopped");
    expect(mark(counts({ fill: "paused_backend" }))).toBe("stopped");
    for (const said of [
      counts(),
      counts({ failed: 3 }),
      { kind: "off" },
      { kind: "not_set_up" },
      { kind: "no_server" },
      { kind: "stopped" },
      { kind: "unreadable" },
    ] as Said[])
      expect(mark(said)).toBe("paused");
  });
});

/** The embeddings followed with answers given by hand, and what was told last. */
function follow() {
  const asked: ((a: Answer) => void)[] = [];
  const pressed: { end: () => void; fail: () => void }[] = [];
  const ask = vi.fn(() => new Promise<Answer>((heard) => asked.push(heard)));
  const add = vi.fn(
    () => new Promise<void>((end, fail) => pressed.push({ end, fail })),
  );
  const tell = vi.fn<(a: Answer | null) => void>();
  const page = new EventTarget();
  const f = followVectors(ask, add, tell, page);
  const settled = () => vi.advanceTimersByTimeAsync(0);
  return {
    ...f,
    tell,
    pressed,
    settled,
    focus: () => page.dispatchEvent(new Event("focus")),
    asks: () => ask.mock.calls.length,
    adds: () => add.mock.calls.length,
    /** Answers the last question. */
    say: async (said: Said, more: Partial<Answer> = {}) => {
      asked[asked.length - 1](answer(said, more));
      await settled();
    },
    line: () => vectorsRow(tell.mock.lastCall?.[0] ?? null)?.line,
  };
}

const LONG = ASK_AGAIN_MS * 20;

describe("followVectors", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks once, and not again while nothing makes embeddings", async () => {
    for (const said of [
      counts(),
      ALL,
      // A repair made the last ones while the fill waited.
      counts({ fill: "paused_backend", remaining: 0 }),
      { kind: "off" },
      { kind: "not_set_up" },
      { kind: "no_server" },
      { kind: "silent" },
      { kind: "stopped" },
      { kind: "unreadable" },
    ] as Said[]) {
      const f = follow();
      f.service(100);
      await f.say(said);
      await vi.advanceTimersByTimeAsync(LONG);
      expect(f.asks(), JSON.stringify(said)).toBe(1);
      f.end();
    }
  });

  it("asks again while a fill or a repair runs, and no longer", async () => {
    for (const said of [
      counts({ fill: "running" }),
      counts({ fill: "queued" }),
      counts({ repairing: true }),
    ]) {
      const f = follow();
      f.service(100);
      await vi.advanceTimersByTimeAsync(LONG);
      expect(f.asks(), "waits for the answer").toBe(1);
      await f.say(said);
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS - 1);
      expect(f.asks()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.asks()).toBe(2);
      await f.say(ALL);
      await vi.advanceTimersByTimeAsync(LONG);
      expect(f.asks()).toBe(2);
      expect(f.line()).toBe(DONE);
      f.end();
    }
  });

  it("follows a fill that waited for the embedding server to its end", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts({ fill: "paused_backend" }));
    expect(f.line()).toBe(PARKED);
    await vi.advanceTimersByTimeAsync(PARKED_MS[0] - 1);
    expect(f.asks(), "no sooner than the fill looks").toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.asks()).toBe(2);
    await f.say(counts({ fill: "running", done: 1000, remaining: 234 }));
    expect(f.line()).toBe("追加中、1,234件中1,000件完了");
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    await f.say(ALL);
    expect(f.line()).toBe(DONE);
  });

  it("asks ever more rarely during an outage, and then no more", async () => {
    const f = follow();
    const out = counts({ fill: "paused_backend" });
    const outage = async () => {
      for (const wait of PARKED_MS) {
        const asks = f.asks();
        await f.say(out);
        await vi.advanceTimersByTimeAsync(wait - 1);
        expect(f.asks()).toBe(asks);
        await vi.advanceTimersByTimeAsync(1);
        expect(f.asks()).toBe(asks + 1);
      }
      const asks = f.asks();
      // Seen as it looks at the server, which is no sign that it can be used.
      await f.say({ ...out, fill: "running" });
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      await f.say(out);
      await vi.advanceTimersByTimeAsync(PARKED_MS[3] * 10);
      expect(f.asks()).toBe(asks + 1);
    };
    f.service(100);
    await outage();
    // Each of these is a reason to begin anew.
    f.focus();
    await outage();
    f.service(200);
    await outage();
    f.press();
    await f.say(out);
    f.pressed[0].end();
    await f.settled();
    await outage();
  });

  it("begins anew once the fill got on or the server is back", async () => {
    const f = follow();
    const out = counts({ fill: "paused_backend" });
    f.service(100);
    for (const said of [
      out,
      { ...out, remaining: 900 },
      { ...out, remaining: 800 },
      // The fill looks at the server again up to five minutes after it is back.
      { ...out, remaining: 800, server_ok: true },
    ]) {
      await f.say(said);
      await vi.advanceTimersByTimeAsync(PARKED_MS[0]);
      await f.say(said);
      await vi.advanceTimersByTimeAsync(PARKED_MS[1]);
    }
    expect(f.asks()).toBe(1 + 2 * 4);
  });

  it("asks when the service was started or stopped, and not at each look at it", async () => {
    const f = follow();
    f.service(null);
    await f.say({ kind: "stopped" });
    f.service(null);
    expect(f.asks()).toBe(1);
    f.service(100);
    expect(f.asks()).toBe(2);
    await f.say(counts());
    f.service(100);
    expect(f.asks()).toBe(2);
    // Stopped and started between two looks.
    f.service(200);
    expect(f.asks()).toBe(3);
    await f.say(counts());
    f.service(null);
    expect(f.asks()).toBe(4);
  });

  it("asks when the embedding server was held or started, and not at each look at it", async () => {
    const f = follow();
    f.service(100, false);
    await f.say(ALL);
    f.service(100, true);
    expect(f.asks()).toBe(2);
    await f.say({ kind: "held" });
    f.service(100, true);
    expect(f.asks()).toBe(2);
    f.service(100, false);
    expect(f.asks()).toBe(3);
  });

  it("asks soon again for a while once the embedding server was started", async () => {
    const f = follow();
    const waits = counts({ fill: "paused_backend", server_ok: true });
    f.service(100, true);
    await f.say({ kind: "held" });
    f.service(100, false);
    // CPersona itself has yet to notice, and may say either.
    const soon = JUST_STARTED_MS / ASK_AGAIN_MS;
    for (let i = 0; i < soon; i++) {
      expect(f.asks()).toBe(2 + i);
      await f.say(i ? waits : { kind: "held" });
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS - 1);
      expect(f.asks()).toBe(2 + i);
      await vi.advanceTimersByTimeAsync(1);
    }
    // A server that takes longer is waited for as after an outage, from its first wait on.
    for (const wait of PARKED_MS) {
      const asks = f.asks();
      await f.say(waits);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(f.asks()).toBe(asks);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.asks()).toBe(asks + 1);
    }
    await f.say(waits);
    await vi.advanceTimersByTimeAsync(PARKED_MS[3] * 10);
    expect(f.asks()).toBe(2 + soon + PARKED_MS.length);
  });

  it("does not ask soon again where the server was stopped again at once", async () => {
    const f = follow();
    f.service(100, true);
    await f.say({ kind: "held" });
    f.service(100, false);
    await f.say({ kind: "held" });
    f.service(100, true);
    await f.say({ kind: "held" });
    expect(f.asks()).toBe(3);
    await vi.advanceTimersByTimeAsync(PARKED_MS[0] - 1);
    expect(f.asks()).toBe(3);
  });

  it("asks a few times more while the server is said to be kept stopped", async () => {
    const f = follow();
    f.service(100, true);
    // As for an outage: the service can say so for a moment after the start.
    for (const wait of PARKED_MS) {
      const asks = f.asks();
      await f.say({ kind: "held" });
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(f.asks()).toBe(asks);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.asks()).toBe(asks + 1);
    }
    await f.say({ kind: "held" });
    await vi.advanceTimersByTimeAsync(PARKED_MS[3] * 10);
    expect(f.asks()).toBe(1 + PARKED_MS.length);
  });

  it("asks when the window gets the focus", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.focus();
    expect(f.asks()).toBe(2);
    await f.say(ALL);
    expect(f.line()).toBe(DONE);
  });

  it("keeps what it knows while the service puts the question off, but not for ever", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.focus();
    for (let i = 1; i < PUT_OFF_MAX; i++) {
      await f.say({ kind: "later" });
      expect(f.line()).toBe(MISSING);
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(f.asks()).toBe(2 + i);
    }
    await f.say({ kind: "later" });
    expect(f.line()).toBe("埋め込みの状態の取得に失敗しました");
    await vi.advanceTimersByTimeAsync(LONG);
    expect(f.asks()).toBe(1 + PUT_OFF_MAX);
    // One answer in between, and it counts anew.
    f.focus();
    await f.say(counts());
    f.focus();
    await f.say({ kind: "later" });
    expect(f.line()).toBe(MISSING);
  });

  it("shows nothing for a store that puts off its first question", async () => {
    const f = follow();
    f.service(100);
    for (let i = 1; i <= PUT_OFF_MAX; i++) {
      await f.say({ kind: "later" }, { known: false });
      expect(f.line()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    }
  });

  it("shows a press at once, follows it and says what came of it", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.press();
    expect(f.line()).toBe(REPAIRING);
    f.press();
    expect(f.adds(), "pressed twice").toBe(1);
    // The app had not heard of the press when it answered.
    expect(f.asks()).toBe(2);
    await f.say(counts());
    expect(f.line()).toBe(REPAIRING);
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    expect(f.asks()).toBe(3);
    await f.say(counts({ repairing: true }), { press: "doing" });
    f.pressed[0].end();
    await f.settled();
    expect(f.asks()).toBe(4);
    await f.say(counts({ remaining: 7 }), { press: "failed" });
    expect(f.line()).toBe(
      "追加が途中で失敗しましたが、追加済みの分は保存済みです",
    );
    expect(f.tell.mock.lastCall?.[0]?.press).toBe("failed");
    await vi.advanceTimersByTimeAsync(LONG);
    expect(f.asks()).toBe(4);
    f.press();
    expect(f.adds()).toBe(2);
    f.pressed[1].fail();
    await f.settled();
    await f.say(counts());
    f.press();
    expect(f.adds()).toBe(3);
  });

  it("says that a press is over while the service puts the question off", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.press();
    await f.say(counts({ repairing: true }), { press: "doing" });
    f.pressed[0].end();
    await f.settled();
    await f.say({ kind: "later" }, { press: "failed" });
    expect(f.tell.mock.lastCall?.[0]).toMatchObject({
      said: { kind: "counts" },
      press: "failed",
    });
  });

  it("follows a press that was made before the store was shown again", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts(), { press: "doing" });
    expect(f.line()).toBe(REPAIRING);
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    expect(f.asks()).toBe(2);
  });

  it("asks and tells nothing once another store is shown, also of a late answer", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts({ fill: "running" }));
    f.press();
    f.tell.mockClear();
    const asks = f.asks();
    f.end();
    await f.say(ALL);
    f.focus();
    f.pressed[0].end();
    await vi.advanceTimersByTimeAsync(LONG);
    expect(f.tell).not.toHaveBeenCalled();
    expect(f.asks()).toBe(asks);
  });
});
