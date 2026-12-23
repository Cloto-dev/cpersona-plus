import { describe, expect, it } from "vitest";
import type { AgentIcon } from "../agentIcons";
import {
  iconChoices,
  noteOf,
  pictureError,
  profileRows,
  withNote,
} from "./data";

describe("profileRows", () => {
  // The tests run with TZ=Asia/Tokyo (vitest.config.ts): 15:30 UTC is 00:30 the next day.
  it("keeps the overview's order and gives the latest memory's local date", () => {
    const rows = profileRows([
      { id: "b", count: 12, last: "2026-12-20T15:30:00Z" },
      { id: "a", count: 3, last: "2026-12-20 14:59:59" },
    ]);
    expect(rows).toEqual([
      { agent: "b", count: 12, latest: "2026-12-21" },
      { agent: "a", count: 3, latest: "2026-12-20" },
    ]);
  });
  it("shows a time it cannot read as it is", () => {
    expect(profileRows([{ id: "a", count: 1, last: "yesterday" }])).toEqual([
      { agent: "a", count: 1, latest: "yesterday" },
    ]);
  });
  it("gives no date when the store gave none", () => {
    const missing = JSON.parse(
      '[{"id":"a","count":1,"last":null},{"id":"b","count":1,"last":""},{"id":"c","count":1}]',
    );
    expect(profileRows(missing).map((r) => r.latest)).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("iconChoices", () => {
  const values = (cur: AgentIcon) =>
    iconChoices(cur).map((c) => [c.value, c.label]);
  const pressed = (cur: AgentIcon) =>
    iconChoices(cur)
      .filter((c) => c.pressed)
      .map((c) => c.value);

  it("offers automatic, the five patterns and a picture, in the prototype's order", () => {
    expect(values({ kind: "auto" })).toEqual([
      ["auto", "名前から自動設定"],
      ["fig:stripes", "縞"],
      ["fig:crescent", "三日月"],
      ["fig:ring", "輪"],
      ["fig:diamond", "菱形"],
      ["fig:quarters", "四分割"],
      ["img", "画像を選択"],
    ]);
  });
  it("presses the mark in use, and only it", () => {
    expect(pressed({ kind: "auto" })).toEqual(["auto"]);
    expect(pressed({ kind: "fig", fig: "diamond" })).toEqual(["fig:diamond"]);
    expect(pressed({ kind: "img", src: "data:image/png;base64,AA" })).toEqual([
      "img",
    ]);
  });
  it("shows each pattern, and the picture in use once there is one", () => {
    const pic: AgentIcon = { kind: "img", src: "data:image/png;base64,AA" };
    const patterns = ["stripes", "crescent", "ring", "diamond", "quarters"];
    for (const cur of [
      { kind: "auto" },
      { kind: "fig", fig: "diamond" },
      pic,
    ] as AgentIcon[])
      expect(
        iconChoices(cur)
          .slice(1, 6)
          .map((c) => c.shows),
      ).toEqual(patterns.map((fig) => ({ kind: "fig", fig })));
    const none = iconChoices({ kind: "auto" });
    expect(none[0].shows).toBe(null);
    expect(none[6].shows).toBe(null);
    const withPic = iconChoices(pic);
    expect(withPic[6]).toMatchObject({ label: "画像を変更", shows: pic });
  });
});

describe("noteOf and withNote", () => {
  it("says nothing for an agent named like a property of every object", () => {
    const notes = withNote(new Map(), "a", "x");
    for (const agent of ["__proto__", "constructor", "toString", "b"])
      expect(noteOf(notes, agent)).toBe("");
    expect(noteOf(notes, "a")).toBe("x");
  });
  it("keeps a note for such an agent, and leaves the notes it was given as they were", () => {
    const before = new Map([["a", "x"]]);
    const after = withNote(before, "__proto__", "y");
    expect(noteOf(after, "__proto__")).toBe("y");
    expect(noteOf(after, "a")).toBe("x");
    expect(noteOf(before, "__proto__")).toBe("");
  });
});

describe("pictureError", () => {
  it("says why the picture was refused", () => {
    expect(pictureError("type")).toBe(
      "この形式の画像は使用できません。PNG・JPEG・WebPの画像を選択してください。",
    );
    expect(pictureError("size")).toBe(
      "画像が大きすぎます。10MB以下の画像を選択してください。",
    );
    expect(pictureError("read")).toBe("画像を読み込めませんでした。");
  });
});
