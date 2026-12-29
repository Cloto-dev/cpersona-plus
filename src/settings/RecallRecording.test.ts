import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { W } from "../words";
import { useRecallRecording } from "./RecallRecording";
import { type Recording, readRecording } from "./recording";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);
const page = vi.hoisted(() => ({ shown: true }));
vi.mock("../useShown", () => ({ useShown: () => page.shown }));

const {
  name: NAME,
  keeps: KEEPS,
  lost: FAILURE,
  clear: CLEAR,
  clearAsks: ASKS,
  clearMeans: FINAL,
  clearAgree: AGREE,
  cleared: CLEARED,
  notCleared: NOT_CLEARED,
} = W.settings.recalls;

const FAILED = { said: "設定の変更に失敗しました", alert: true };
const NO_SERVICE = "CPersonaサービスに接続できません";
const gone = { kind: "unreachable", message: "gone" };

/** The recording as the store's choice has it. */
const by = (store_choice: boolean | null): Recording => ({
  recalls: store_choice === true,
  decided_by: store_choice === null ? "default" : "store_choice",
  store_choice,
  recalls_kept: 200,
});

/** What the service answers with, at once or later; what is thrown is an error of the API. */
let recording: () => unknown;
/** The store the service answers for. */
let store: string;
/** What was sent to the app, and how it is answered. */
let sent: unknown[];
let choose: (choice: boolean | null) => Promise<unknown>;
let clear: () => Promise<unknown>;

beforeEach(() => {
  let now = by(null);
  recording = () => now;
  store = "/s.db";
  sent = [];
  page.shown = true;
  platform.inApp = true;
  choose = async (choice) => {
    now = by(choice);
    return { ok: true, recording: now };
  };
  vi.mocked(apiGet).mockReset();
  vi.mocked(apiGet).mockImplementation((async (route: string) =>
    route === "instance"
      ? { store }
      : {
          rows: [],
          next: null,
          recording: await recording(),
        }) as typeof apiGet);
  vi.mocked(invoke).mockImplementation((async (
    command: string,
    said: { choice: boolean | null },
  ) => {
    sent.push([command, said]);
    if (command === "store_clear_recalls") return clear();
    return choose(said.choice);
  }) as typeof invoke);
});
afterEach(() => vi.unstubAllGlobals());

/** What is sent for a choice of this store's. */
const chosen = (choice: boolean | null, of = "/s.db") => [
  "store_choose",
  { store: of, route: "recalls", choice },
];

it("reads the recording with one row, and says before it is on what would be kept", async () => {
  const row = await drawRow(useRecallRecording);
  expect(vi.mocked(apiGet).mock.calls).toEqual([
    ["recalls", { kind: "all", limit: "1" }],
    ["instance"],
  ]);
  expect([row.text(), row.ids(), row.on("sw-recalls")]).toEqual([
    `${NAME}${KEEPS(200)}`,
    ["sw-recalls"],
    false,
  ]);
});

it("is turned on and off, and says either way what is kept and how much", async () => {
  const row = await drawRow(useRecallRecording);
  await row.press("sw-recalls");
  expect(sent).toEqual([chosen(true)]);
  expect(row.text()).toBe(`${NAME}${KEEPS(200)}…`);
  expect(KEEPS(1200)).toContain("1,200件");
  expect(row.on("sw-recalls")).toBe(true);
  await row.press("sw-recalls");
  expect(sent).toEqual([chosen(true), chosen(false)]);
  // Off, but by the store's own choice, which can be taken back.
  expect([row.text(), row.ids(), row.on("sw-recalls")]).toEqual([
    `${NAME}${KEEPS(200)}…`,
    ["b-recalls-reset-more", "sw-recalls"],
    false,
  ]);
  await row.press("b-recalls-reset-more", true);
  await row.press("b-recalls-reset", true);
  expect(sent[2]).toEqual(chosen(null));
  expect([row.text(), row.ids()]).toEqual([
    `${NAME}${KEEPS(200)}`,
    ["sw-recalls"],
  ]);
  // The menu went with its last item, and the keyboard is still in the row, where it was.
  expect(row.focused()).toBe("");
});

it("sends a choice once, and keeps the keyboard on the switch", async () => {
  let answer: (now: unknown) => void = () => {};
  choose = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const row = await drawRow(useRecallRecording);
  await row.press("sw-recalls", true);
  await row.press("sw-recalls");
  expect(sent).toHaveLength(1);
  // The switch has no text of its own; null is no element at all.
  expect([row.ids(), row.focused()]).toEqual([["sw-recalls-"], ""]);
  // The answer of the store is what is shown, not what was asked for.
  await act(async () => answer({ recording: by(false) }));
  expect(row.on("sw-recalls")).toBe(false);
  expect(row.focused()).toBe("");
});

it("cannot be changed where the service's environment decided, and says what that keeps", async () => {
  for (const recalls of [true, false]) {
    recording = () => ({ ...by(!recalls), recalls, decided_by: "server" });
    const row = await drawRow(useRecallRecording);
    expect(row.text()).toBe(
      `${NAME}${recalls ? KEEPS(200) : ""}環境変数CPERSONA_RECALL_LOGで指定済みのため変更できません`,
    );
    expect([row.ids(), row.on("sw-recalls")]).toEqual([
      ["sw-recalls-"],
      recalls,
    ]);
  }
});

it("says that a change failed, and not where it did take hold", async () => {
  const row = await drawRow(useRecallRecording);
  choose = () => Promise.reject(gone);
  await row.press("sw-recalls");
  expect([row.warned(), row.on("sw-recalls")]).toEqual([[FAILED], false]);
  // The service took it and stopped before it had answered.
  choose = () => {
    recording = () => by(true);
    return Promise.reject(gone);
  };
  await row.press("sw-recalls");
  expect([row.warned(), row.text()]).toEqual([[], `${NAME}${KEEPS(200)}…`]);
  // What is read then can be another store's, whose choice says nothing of this one's.
  choose = () => {
    recording = () => by(false);
    store = "/other.db";
    return Promise.reject(gone);
  };
  await row.press("sw-recalls");
  expect(row.warned()).toEqual([FAILED]);
  // From there on the row is of the store it shows.
  choose = async () => ({ recording: by(true) });
  await row.press("sw-recalls");
  expect(sent[sent.length - 1]).toEqual(chosen(true, "/other.db"));
});

it("keeps the row where a change failed and nothing answers after it", async () => {
  for (const why of [gone, { kind: "http", status: 500, message: "" }]) {
    recording = () => by(true);
    const row = await drawRow(useRecallRecording);
    choose = () => Promise.reject(gone);
    recording = () => {
      throw why;
    };
    await row.press("sw-recalls");
    expect(sent.pop()).toEqual(chosen(false));
    expect(row.warned()).toEqual([FAILED]);
    expect([row.ids(), row.on("sw-recalls")]).toEqual([
      ["b-recalls-reset-more", "sw-recalls"],
      true,
    ]);
    // It can be tried again, and is of the same store.
    await row.press("sw-recalls");
    expect(sent.pop()).toEqual(chosen(false));
    await row.leave();
  }
});

it("says that it could not be read, and reads it again at the press", async () => {
  const reads = [
    [{ kind: "http", status: 500, message: "" }, FAILURE, true],
    [gone, NO_SERVICE, false],
  ] as const;
  const works = recording;
  for (const [why, said, warns] of reads) {
    recording = () => {
      throw why;
    };
    const row = await drawRow(useRecallRecording);
    expect([row.text(), row.ids()]).toEqual([
      `${NAME}${said}再読み込み`,
      ["b-recalls-again"],
    ]);
    expect(row.warned()).toEqual(warns ? [{ said, alert: false }] : []);
    recording = works;
    await row.press("b-recalls-again", true);
    expect([row.text(), row.ids()]).toEqual([
      `${NAME}${KEEPS(200)}`,
      ["sw-recalls"],
    ]);
    await row.leave();
    // Before the first setup there need not be a service.
    recording = () => {
      throw why;
    };
    const unset = await drawRow(() => useRecallRecording(true));
    expect(unset.text()).toBe("");
    await unset.leave();
  }
});

it("reads it again when the window opens again", async () => {
  const row = await drawRow(useRecallRecording);
  page.shown = false;
  await row.draw();
  recording = () => by(true);
  await row.draw();
  // A window that is closed asks nothing.
  expect(vi.mocked(apiGet)).toHaveBeenCalledTimes(2);
  expect(row.on("sw-recalls")).toBe(false);
  page.shown = true;
  await row.draw();
  expect(row.on("sw-recalls")).toBe(true);
});

it("has no row for an older service, nor in a browser", async () => {
  recording = () => ({ recalls: true, writes: true });
  expect((await drawRow(useRecallRecording)).text()).toBe("");
  recording = () => {
    throw { kind: "http", status: 404, message: "not found" };
  };
  expect((await drawRow(useRecallRecording)).text()).toBe("");
  recording = () => by(true);
  platform.inApp = false;
  expect((await drawRow(useRecallRecording)).text()).toBe("");
});

const DECIDED = "環境変数CPERSONA_RECALL_LOGで指定済みのため変更できません";
const MENU = "b-recalls-clear-more";
const ASKED = (n: number) => `${ASKS(n)}${FINAL}キャンセル${AGREE}`;
const CLEARING = ["store_clear_recalls", { store: "/s.db" }];

/** The recording with `n` recalls kept, off and by no choice where `over` has no other. */
const holding = (n: number | undefined, over: Partial<Recording> = {}) => ({
  ...by(null),
  recalls_held: n,
  ...over,
});

/** Opens the question from the menu, as from the keyboard. */
async function askToClear(row: Awaited<ReturnType<typeof drawRow>>) {
  await row.press(MENU, true);
  await row.press("b-recalls-clear", true);
}

it("offers to delete what is kept only while there is some, whatever decides", async () => {
  const offers = async (now: Recording) => {
    recording = () => now;
    const row = await drawRow(useRecallRecording);
    const ids = row.ids();
    await row.leave();
    return ids;
  };
  expect(await offers(holding(1))).toEqual([MENU, "sw-recalls"]);
  expect(await offers(holding(1, { decided_by: "server" }))).toEqual([
    MENU,
    "sw-recalls-",
  ]);
  expect(await offers(holding(0))).toEqual(["sw-recalls"]);
  expect(await offers(holding(undefined))).toEqual(["sw-recalls"]);
  // Beside the choice's own item, which stays the first.
  recording = () => ({ ...by(true), recalls_held: 2 });
  const row = await drawRow(useRecallRecording);
  await row.press("b-recalls-reset-more");
  expect(row.ids()).toEqual([
    "b-recalls-reset-more",
    "b-recalls-reset",
    "b-recalls-clear",
    "sw-recalls",
  ]);
  expect(row.text()).toContain(CLEAR);
});

it("asks with the number before it deletes, and does nothing when that is taken back", async () => {
  recording = () => holding(1234);
  const row = await drawRow(useRecallRecording);
  await askToClear(row);
  expect(row.text()).toBe(`${NAME}${KEEPS(200)}…${ASKED(1234)}`);
  expect(ASKS(1234)).toContain("1,234件");
  expect(row.focused()).toBe(ASKED(1234));
  // Nothing else of the row can be changed beside the question.
  expect(row.ids()).toEqual([
    MENU,
    "sw-recalls-",
    "b-recalls-back",
    "b-recalls-clear-on",
  ]);
  await row.press("b-recalls-back", true);
  expect([sent, row.text(), row.ids()]).toEqual([
    [],
    `${NAME}${KEEPS(200)}…`,
    [MENU, "sw-recalls"],
  ]);
  // Back to the menu's button, from which it was opened.
  expect(row.focused()).toBe("…");
});

/** Has the service answer later: each read waits until the test answers it. */
function readsWait() {
  const waiting: ((now: Recording) => void)[] = [];
  recording = () => new Promise((resolve) => waiting.push(resolve));
  return {
    count: () => waiting.length,
    answer: (at: number, now: Recording) => act(async () => waiting[at](now)),
  };
}

it("asks with the number there is by then, not the one the page opened with", async () => {
  recording = () => holding(1);
  const row = await drawRow(useRecallRecording);
  await row.press(MENU, true);
  recording = () => holding(150);
  await row.press("b-recalls-clear", true);
  expect(row.text()).toBe(`${NAME}${KEEPS(200)}…${ASKED(150)}`);
  expect(sent).toEqual([]);
});

it("offers in its open menu what was recorded since the page opened", async () => {
  const none = { ...by(true), recalls_held: 0 };
  recording = () => none;
  const row = await drawRow(useRecallRecording);
  const reads = readsWait();
  await row.press("b-recalls-reset-more");
  const opened = ["b-recalls-reset-more", "b-recalls-reset", "sw-recalls"];
  expect([row.ids(), reads.count()]).toEqual([opened, 1]);
  await reads.answer(0, { ...none, recalls_held: 40 });
  // Under the other item, which stays where it was.
  expect(row.ids()).toEqual([
    "b-recalls-reset-more",
    "b-recalls-reset",
    "b-recalls-clear",
    "sw-recalls",
  ]);
  // That it closes asks for nothing.
  await row.press("b-recalls-reset-more");
  expect(reads.count()).toBe(1);
  // What cannot be read then is no failure of anything the user did.
  recording = () => {
    throw gone;
  };
  await row.press("b-recalls-reset-more");
  expect([row.warned(), row.ids()]).toEqual([
    [],
    [
      "b-recalls-reset-more",
      "b-recalls-reset",
      "b-recalls-clear",
      "sw-recalls",
    ],
  ]);
});

it("does not ask to delete what it could not count, or what is gone", async () => {
  recording = () => holding(5);
  const row = await drawRow(useRecallRecording);
  await row.press(MENU, true);
  recording = () => {
    throw gone;
  };
  await row.press("b-recalls-clear", true);
  expect(row.warned()).toEqual([{ said: NOT_CLEARED, alert: true }]);
  expect([row.ids(), row.focused()]).toEqual([[MENU, "sw-recalls"], "…"]);
  recording = () => holding(5);
  await row.press(MENU, true);
  recording = () => holding(0);
  await row.press("b-recalls-clear", true);
  const text = `${NAME}${KEEPS(200)}`;
  expect([row.text(), row.ids()]).toEqual([text, ["sw-recalls"]]);
  // The menu went with its item, and the keyboard is still in the row, where it was.
  expect([row.focused(), sent]).toEqual(["", []]);
});

it("keeps to the newest it read, whichever answer comes last", async () => {
  recording = () => holding(1);
  const row = await drawRow(useRecallRecording);
  const reads = readsWait();
  await askToClear(row);
  // One for the menu, one for the question.
  expect(reads.count()).toBe(2);
  await reads.answer(1, holding(150));
  await reads.answer(0, holding(149));
  expect(row.text()).toContain(ASKED(150));
  await row.press("b-recalls-back");

  // Read before the choice was made, and answered after it.
  await row.press(MENU);
  await row.press("sw-recalls");
  expect(row.on("sw-recalls")).toBe(true);
  await reads.answer(2, holding(150));
  expect(row.on("sw-recalls")).toBe(true);
});

it("does not go back to what the window opened with, where that is answered late", async () => {
  recording = () => holding(1);
  const row = await drawRow(useRecallRecording);
  page.shown = false;
  await row.draw();
  const reads = readsWait();
  page.shown = true;
  await row.draw();
  await askToClear(row);
  await reads.answer(2, holding(150));
  await reads.answer(0, holding(149));
  expect(row.text()).toContain(ASKED(150));
});

it("does not ask any more once the window closed while it counted", async () => {
  recording = () => holding(2);
  const row = await drawRow(useRecallRecording);
  const reads = readsWait();
  await askToClear(row);
  page.shown = false;
  await row.draw();
  await reads.answer(1, holding(3));
  recording = () => holding(4);
  page.shown = true;
  await row.draw();
  expect([row.text(), row.warned()]).toEqual([`${NAME}${KEEPS(200)}…`, []]);
});

it("locks the row's menu while a choice is on its way", async () => {
  recording = () => ({ ...by(true), recalls_held: 3 });
  choose = () => new Promise(() => {});
  const row = await drawRow(useRecallRecording);
  const reads = readsWait();
  await row.press("sw-recalls");
  await row.press("b-recalls-reset-more");
  expect([row.ids(), reads.count()]).toEqual([
    [
      "b-recalls-reset-more",
      "b-recalls-reset-",
      "b-recalls-clear-",
      "sw-recalls-",
    ],
    0,
  ]);
});

it("locks the row's menu from the press on until the deletion is answered", async () => {
  const reset = "b-recalls-reset-more";
  recording = () => ({ ...by(true), recalls_held: 3 });
  let answer: (now: unknown) => void = () => {};
  clear = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const row = await drawRow(useRecallRecording);
  const reads = readsWait();
  const locked = [reset, "b-recalls-reset-", "b-recalls-clear-", "sw-recalls-"];
  await row.press(reset, true);
  await row.press("b-recalls-clear", true);
  // While it counts, while it asks, and while it deletes.
  await row.press(reset);
  expect(row.ids()).toEqual(locked);
  await reads.answer(1, { ...by(true), recalls_held: 3 });
  expect(row.ids()).toEqual([
    ...locked,
    "b-recalls-back",
    "b-recalls-clear-on",
  ]);
  await row.press("b-recalls-clear-on");
  expect(row.ids()).toEqual([
    ...locked,
    "b-recalls-back-",
    "b-recalls-clear-on-",
  ]);
  // Opened again, it leaves the number that the user agrees to.
  await row.press(reset);
  await row.press(reset);
  expect([row.ids().slice(0, 4), reads.count()]).toEqual([locked, 2]);
  await act(async () =>
    answer({ recording: { ...by(true), recalls_held: 0 } }),
  );
  expect(row.ids()).toEqual([reset, "sw-recalls"]);
  expect([row.text(), sent]).toEqual([`${NAME}${CLEARED}…`, [CLEARING]]);
});

it("deletes once, says so until something else is changed, and offers it no more", async () => {
  recording = () => holding(3);
  let answer: (now: unknown) => void = () => {};
  clear = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const row = await drawRow(useRecallRecording);
  await askToClear(row);
  await row.press("b-recalls-clear-on", true);
  await row.press("b-recalls-clear-on", true);
  await row.press("b-recalls-back");
  expect(sent).toEqual([CLEARING]);
  // Until the answer the question stays, and the keyboard on its button.
  expect(row.ids()).toEqual([
    MENU,
    "sw-recalls-",
    "b-recalls-back-",
    "b-recalls-clear-on-",
  ]);
  expect(row.text()).not.toContain(CLEARED);
  expect(row.focused()).toBe(AGREE);
  await act(async () =>
    answer({ ok: true, cleared: 3, recording: holding(0) }),
  );
  expect([row.text(), row.ids(), row.warned()]).toEqual([
    `${NAME}${CLEARED}`,
    ["sw-recalls"],
    [],
  ]);
  // The menu is gone with its item, so the keyboard is at the row itself.
  expect(row.focused()).toBe(`${NAME}${CLEARED}`);
  await row.press("sw-recalls");
  expect(row.text()).toBe(`${NAME}${KEEPS(200)}…`);
});

it("says that it deleted where the environment decided too, until the window closes", async () => {
  recording = () => holding(2, { decided_by: "server" });
  clear = async () => {
    recording = () => holding(0, { decided_by: "server" });
    return { ok: true, cleared: 2, recording: recording() };
  };
  const row = await drawRow(useRecallRecording);
  expect(row.text()).toBe(`${NAME}${DECIDED}…`);
  await askToClear(row);
  await row.press("b-recalls-clear-on", true);
  expect(row.text()).toBe(`${NAME}${CLEARED}`);
  page.shown = false;
  await row.draw();
  page.shown = true;
  await row.draw();
  expect(row.text()).toBe(`${NAME}${DECIDED}`);
});

it("goes back to its own row, not on to the next one, once its menu is gone", async () => {
  recording = () => holding(2);
  clear = async () => ({ recording: holding(0) });
  const next = createElement("div", { key: "next" }, "next");
  const row = await drawRow(() => [useRecallRecording(), next]);
  await askToClear(row);
  await row.press("b-recalls-clear-on", true);
  expect(row.text()).toBe(`${NAME}${CLEARED}next`);
  expect(row.focused()).toBe(`${NAME}${CLEARED}`);
});

it("does not say that it deleted where the answer is not one it knows", async () => {
  recording = () => holding(2);
  clear = async () => ({ ok: true });
  const row = await drawRow(useRecallRecording);
  await askToClear(row);
  await row.press("b-recalls-clear-on", true);
  expect(row.text()).toBe(`${NAME}${FAILURE}再読み込み`);
  await row.press("b-recalls-again");
  expect(row.text()).toBe(`${NAME}${KEEPS(200)}…`);
});

it("takes the question back when the window closes", async () => {
  recording = () => holding(2);
  const row = await drawRow(useRecallRecording);
  await askToClear(row);
  page.shown = false;
  await row.draw();
  page.shown = true;
  await row.draw();
  expect([sent, row.text()]).toEqual([[], `${NAME}${KEEPS(200)}…`]);
});

it("says that it could not delete, with what is kept then read again", async () => {
  recording = () => holding(5);
  clear = () => {
    recording = () => holding(7);
    return Promise.reject({ kind: "http", status: 500, message: "" });
  };
  const row = await drawRow(useRecallRecording);
  await askToClear(row);
  await row.press("b-recalls-clear-on", true);
  expect(row.warned()).toEqual([{ said: NOT_CLEARED, alert: true }]);
  expect(row.text()).toBe(`${NAME}${NOT_CLEARED}…`);
  expect(row.focused()).toBe("…");
  // The next question has the number that was read, and not the failure beside it.
  await askToClear(row);
  expect(row.text()).toBe(`${NAME}${KEEPS(200)}…${ASKED(7)}`);

  // Nothing answers any more: what was shown stays.
  clear = () => {
    recording = () => {
      throw gone;
    };
    return Promise.reject(gone);
  };
  await row.press("b-recalls-clear-on", true);
  expect([row.text(), row.ids()]).toEqual([
    `${NAME}${NOT_CLEARED}…`,
    [MENU, "sw-recalls"],
  ]);
  // A change of the setting that fails has its own words.
  choose = () => Promise.reject(gone);
  await row.press("sw-recalls");
  expect(row.warned()).toEqual([FAILED]);
});

it("does not say it failed where the store it was asked of has none left", async () => {
  const ends = async (of: string) => {
    store = "/s.db";
    recording = () => holding(5);
    clear = () => {
      recording = () => holding(0);
      store = of;
      return Promise.reject(gone);
    };
    const row = await drawRow(useRecallRecording);
    await askToClear(row);
    await row.press("b-recalls-clear-on", true);
    const text = row.text();
    await row.leave();
    return text;
  };
  expect(await ends("/s.db")).toBe(`${NAME}${CLEARED}`);
  // That another store has none says nothing of this one.
  expect(await ends("/other.db")).toBe(`${NAME}${NOT_CLEARED}`);
});

it("takes only a recording it knows the meaning of", () => {
  const known = { ...by(true), writes: true };
  expect(readRecording({ recording: known })).toEqual(known);
  const held = { ...known, recalls_held: 3 };
  expect(readRecording({ recording: held })).toEqual(held);
  for (const wrong of [
    { decided_by: undefined },
    { decided_by: "another" },
    { recalls: "yes" },
    { store_choice: "full" },
    { store_choice: undefined },
    { recalls_kept: undefined },
    { recalls_held: "3" },
    { recalls_held: null },
  ])
    expect(readRecording({ recording: { ...known, ...wrong } })).toBeNull();
  for (const answer of [null, {}, { recording: null }])
    expect(readRecording(answer)).toBeNull();
});
