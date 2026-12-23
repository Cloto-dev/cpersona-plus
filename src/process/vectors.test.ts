import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Answer,
  ASK_AGAIN_MS,
  followVectors,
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
const answer = (said: Said, more: Partial<Answer> = {}): Answer => ({
  said,
  known: true,
  model: "bge-m3-int8",
  press: null,
  ...more,
});
/** The row's word, description and whether it has its button. */
const read = (said: Said, more: Partial<Answer> = {}) => {
  const row = vectorsRow(answer(said, more));
  return row && [row.word, row.description, row.canAdd];
};

describe("the row of the embeddings", () => {
  it("says that every record has one", () => {
    const all = [
      "完了",
      "すべての記憶とエピソードに埋め込みがあります。",
      false,
    ];
    // A repair made the last ones while the fill waits for the embedding server, or while
    // there is none, and what the fill could not do earlier was done since.
    for (const fill of ["idle", "disabled", "paused_backend"] as const)
      expect(read(counts({ remaining: 0, failed: 3, fill }))).toEqual(all);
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
      expect(read(counts({ fill }))).toEqual([
        "未追加",
        "埋め込みのない記録が1,234件あります。自動追加は停止しており、これらの記録はキーワード検索でのみ見つかります。",
        true,
      ]);
  });

  it("says how far the fill is", () => {
    expect(
      read(
        counts({ fill: "running", done: 1000, total: 5000, remaining: 4000 }),
      ),
    ).toEqual([
      "追加中",
      "埋め込みが自動で追加されています。5,000件のうち1,000件が完了しています。",
      false,
    ]);
    expect(read(counts({ fill: "queued" }))).toEqual([
      "追加待ち",
      "埋め込みの追加を待機しています。残り1,234件です。",
      false,
    ]);
    // Nothing runs while the fill waits for the embedding server.
    expect(read(counts({ fill: "paused_backend" }))).toEqual([
      "中断中",
      "埋め込みモデルを使用できないため、追加が中断されています。残り1,234件で、使用可能になると自動で再開されます。",
      true,
    ]);
  });

  it("does not say that a server which is starting cannot be used", () => {
    expect(read(counts({ fill: "paused_backend", server_ok: true }))).toEqual([
      "追加待ち",
      "埋め込みの追加を待機しています。残り1,234件です。",
      false,
    ]);
    // Where no fill waits for it, nothing else makes them.
    expect(read(counts({ server_ok: true }))?.[2]).toBe(true);
  });

  it("says that a repair runs, whatever the fill does", () => {
    const repairing = [
      "修復中",
      "記録先の修復が実行されています。進捗は不明で、残り1,234件です。",
      false,
    ];
    for (const fill of ["idle", "queued", "paused_backend"] as const)
      expect(read(counts({ repairing: true, fill }))).toEqual(repairing);
    // The one the press asked for, also before the service says so.
    expect(read(counts(), { press: "doing" })).toEqual(repairing);
  });

  it("says that a store is searched without them", () => {
    expect(read({ kind: "off" })).toEqual([
      "無効",
      "この記録先では埋め込みが無効に設定されており、キーワード検索のみが使用されます。",
      false,
    ]);
  });

  it("says that a store has no model yet, and where one is to be had", () => {
    expect(read({ kind: "not_set_up" })).toEqual([
      "未準備",
      "埋め込みの準備が未完了のため、現在はキーワード検索のみが使用されます。埋め込みモデルは設定の「埋め込みモデル」でダウンロードできます。",
      false,
    ]);
  });

  it("tells a service that does not run from one that could not be read", () => {
    expect(read({ kind: "stopped" })).toEqual([
      "不明",
      "CPersonaサービスが停止しているため、状態は不明です。",
      false,
    ]);
    expect(read({ kind: "unreadable" })).toEqual([
      "読み取り不可",
      "CPersonaサービスは実行中ですが、状態を読み取れませんでした。",
      false,
    ]);
  });

  it("is not there for a CPersona that is not known to tell of them", () => {
    expect(vectorsRow(null)).toBeNull();
    for (const kind of ["silent", "stopped", "unreadable"] as const)
      expect(vectorsRow(answer({ kind }, { known: false }))).toBeNull();
  });

  it("adds how many records failed, where some are missing", () => {
    const failed = "追加に失敗した記録が1,000件あります。";
    for (const said of [
      counts(),
      counts({ fill: "running" }),
      counts({ fill: "paused_backend" }),
    ]) {
      const without = vectorsRow(answer(said))?.description;
      const withThem = vectorsRow(answer({ ...said, failed: 1000 }));
      expect(withThem?.description).toBe(`${without}${failed}`);
    }
  });

  it("says what came of a press as a problem, also when the service stopped", () => {
    const said = (press: Answer["press"], of: Said = counts()) =>
      vectorsRow(answer(of, { press }))?.problem;
    const failed =
      "埋め込みの追加を完了できませんでした。追加済みの埋め込みは保存されています。";
    expect(said("failed")).toBe(failed);
    expect(said("failed", { kind: "stopped" })).toBe(failed);
    expect(said("busy")).toBe(
      "別の修復が実行中のため、追加を開始できませんでした。後ほど再試行してください。",
    );
    expect(said("doing")).toBeNull();
    expect(said(null)).toBeNull();
    // It can be tried again.
    expect(vectorsRow(answer(counts(), { press: "failed" }))?.canAdd).toBe(
      true,
    );
  });

  it("marks what is in order or at work apart from the rest", () => {
    const mark = (said: Said) => vectorsRow(answer(said))?.mark;
    expect(mark(counts({ remaining: 0 }))).toBe("running");
    expect(mark(counts({ fill: "running" }))).toBe("running");
    expect(mark(counts({ repairing: true }))).toBe("running");
    expect(mark(counts({ fill: "queued" }))).toBe("stopped");
    expect(mark(counts({ fill: "paused_backend" }))).toBe("stopped");
    for (const said of [
      counts(),
      { kind: "off" },
      { kind: "not_set_up" },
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
    word: () => vectorsRow(tell.mock.lastCall?.[0] ?? null)?.word,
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
      counts({ remaining: 0 }),
      // A repair made the last ones while the fill waited.
      counts({ fill: "paused_backend", remaining: 0 }),
      { kind: "off" },
      { kind: "not_set_up" },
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
      await f.say(counts({ remaining: 0 }));
      await vi.advanceTimersByTimeAsync(LONG);
      expect(f.asks()).toBe(2);
      expect(f.word()).toBe("完了");
      f.end();
    }
  });

  it("follows a fill that waited for the embedding server to its end", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts({ fill: "paused_backend" }));
    expect(f.word()).toBe("中断中");
    await vi.advanceTimersByTimeAsync(PARKED_MS[0] - 1);
    expect(f.asks(), "no sooner than the fill looks").toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.asks()).toBe(2);
    await f.say(counts({ fill: "running", done: 1000, remaining: 234 }));
    expect(f.word()).toBe("追加中");
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    await f.say(counts({ remaining: 0 }));
    expect(f.word()).toBe("完了");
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

  it("asks when the window gets the focus", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.focus();
    expect(f.asks()).toBe(2);
    await f.say(counts({ remaining: 0 }));
    expect(f.word()).toBe("完了");
  });

  it("keeps what it knows while the service puts the question off, but not for ever", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.focus();
    for (let i = 1; i < PUT_OFF_MAX; i++) {
      await f.say({ kind: "later" });
      expect(f.word()).toBe("未追加");
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(f.asks()).toBe(2 + i);
    }
    await f.say({ kind: "later" });
    expect(f.word()).toBe("読み取り不可");
    await vi.advanceTimersByTimeAsync(LONG);
    expect(f.asks()).toBe(1 + PUT_OFF_MAX);
    // One answer in between, and it counts anew.
    f.focus();
    await f.say(counts());
    f.focus();
    await f.say({ kind: "later" });
    expect(f.word()).toBe("未追加");
  });

  it("shows nothing for a store that puts off its first question", async () => {
    const f = follow();
    f.service(100);
    for (let i = 1; i <= PUT_OFF_MAX; i++) {
      await f.say({ kind: "later" }, { known: false });
      expect(f.word()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    }
  });

  it("shows a press at once, follows it and says what came of it", async () => {
    const f = follow();
    f.service(100);
    await f.say(counts());
    f.press();
    expect(f.word()).toBe("修復中");
    f.press();
    expect(f.adds(), "pressed twice").toBe(1);
    // The app had not heard of the press when it answered.
    expect(f.asks()).toBe(2);
    await f.say(counts());
    expect(f.word()).toBe("修復中");
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    expect(f.asks()).toBe(3);
    await f.say(counts({ repairing: true }), { press: "doing" });
    f.pressed[0].end();
    await f.settled();
    expect(f.asks()).toBe(4);
    await f.say(counts({ remaining: 7 }), { press: "failed" });
    expect(f.word()).toBe("未追加");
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
    expect(f.word()).toBe("修復中");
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
    await f.say(counts({ remaining: 0 }));
    f.focus();
    f.pressed[0].end();
    await vi.advanceTimersByTimeAsync(LONG);
    expect(f.tell).not.toHaveBeenCalled();
    expect(f.asks()).toBe(asks);
  });
});
