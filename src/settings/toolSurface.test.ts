import { describe, expect, it } from "vitest";
import {
  decidedText,
  otherList,
  readToolSurface,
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
