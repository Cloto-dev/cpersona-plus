import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { FAILURE, KEEPS, NAME, useRecallRecording } from "./RecallRecording";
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

/** What the service answers with; what is thrown is an error of the API. */
let recording: () => unknown;
/** The store the service answers for. */
let store: string;
/** What was sent to the app, and how it is answered. */
let sent: unknown[];
let choose: (choice: boolean | null) => Promise<unknown>;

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
      : { rows: [], next: null, recording: recording() }) as typeof apiGet);
  vi.mocked(invoke).mockImplementation((async (
    command: string,
    said: { choice: boolean | null },
  ) => {
    sent.push([command, said]);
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

it("cannot be changed where the service's environment decided", async () => {
  for (const recalls of [true, false]) {
    recording = () => ({ ...by(!recalls), recalls, decided_by: "server" });
    const row = await drawRow(useRecallRecording);
    expect(row.text()).toBe(
      `${NAME}環境変数CPERSONA_RECALL_LOGで指定済みのため変更できません`,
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

it("takes only a recording it knows the meaning of", () => {
  const known = { ...by(true), writes: true };
  expect(readRecording({ recording: known })).toEqual(known);
  for (const wrong of [
    { decided_by: undefined },
    { decided_by: "another" },
    { recalls: "yes" },
    { store_choice: "full" },
    { store_choice: undefined },
    { recalls_kept: undefined },
  ])
    expect(readRecording({ recording: { ...known, ...wrong } })).toBeNull();
  for (const answer of [null, {}, { recording: null }])
    expect(readRecording(answer)).toBeNull();
});
