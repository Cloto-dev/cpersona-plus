import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reload, type Language as Says } from "../lang";
import type { Part } from "../testPage";
import { Language } from "./Language";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true, onMac: true }));
vi.mock("../lang", async (real) => ({
  ...(await real<typeof import("../lang")>()),
  reload: vi.fn(),
}));
beforeEach(() => vi.mocked(reload).mockClear());
afterEach(() => vi.unstubAllGlobals());

const NAME = "言語(Language)";
const ALL = "システムの設定日本語English";

/** The row, where the app answers `read` and then what `set` gives for a choice. */
async function row(
  read: Says | null,
  set: (choice: string) => Promise<Says>,
  Shown = Language,
) {
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "language_set")
      return set((args as { choice: string }).choice);
    if (command === "language" && read) return read;
    throw "no answer";
  });
  const drawn = await drawRow(() => createElement(Shown));
  const list = () => {
    const part = drawn.at("s-lang") as Part & Record<string, never>;
    const key = Object.keys(part).find((k) => k.startsWith("__reactProps$"));
    return part[key as string] as {
      value: string;
      onChange: (e: object) => void;
    };
  };
  return {
    ...drawn,
    chosen: () => list().value,
    choose: (value: string) =>
      act(async () => list().onChange({ target: { value } })),
  };
}

it("offers the system's language and each there is, by its own name", async () => {
  const r = await row({ choice: "system", now: "ja" }, async () => {
    throw "not asked";
  });
  expect(r.text()).toBe(`表示${NAME}${ALL}`);
  expect(r.chosen()).toBe("system");
});

it("loads the window again only when the language is another one", async () => {
  const r = await row({ choice: "system", now: "ja" }, async (choice) => ({
    choice: choice as "ja" | "en",
    now: choice as "ja" | "en",
  }));
  await r.choose("ja");
  expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("language_set", {
    choice: "ja",
  });
  expect(r.chosen()).toBe("ja");
  expect(reload).not.toHaveBeenCalled();
  await r.choose("en");
  expect(reload).toHaveBeenCalledTimes(1);
});

it("stays where the system's language is the one it is in", async () => {
  const r = await row({ choice: "ja", now: "ja" }, async () => ({
    choice: "system",
    now: "ja",
  }));
  await r.choose("system");
  expect(r.chosen()).toBe("system");
  expect(reload).not.toHaveBeenCalled();
});

it("counts only the answer to the last of two choices", async () => {
  const answers: ((says: Says) => void)[] = [];
  const r = await row(
    { choice: "ja", now: "ja" },
    () => new Promise((resolve) => answers.push(resolve)),
  );
  await r.choose("en");
  await r.choose("ja");
  await act(async () => answers[0]({ choice: "en", now: "en" }));
  expect(r.chosen()).toBe("ja");
  expect(reload).not.toHaveBeenCalled();
  await act(async () => answers[1]({ choice: "ja", now: "ja" }));
  expect(r.chosen()).toBe("ja");
  expect(reload).not.toHaveBeenCalled();
});

it("says a choice that did not take hold, and shows what holds", async () => {
  let answer: () => Promise<Says> = async () => ({ choice: "ja", now: "ja" });
  const r = await row({ choice: "ja", now: "ja" }, () => answer());
  const failed = [{ said: "設定の変更に失敗しました", alert: true }];
  await r.choose("en");
  expect([r.chosen(), r.warned()]).toEqual(["ja", failed]);
  answer = () => Promise.reject("no");
  await r.choose("en");
  expect([r.chosen(), r.warned()]).toEqual(["ja", failed]);
  expect(reload).not.toHaveBeenCalled();
});

it("can still be used where the app did not say what was chosen", async () => {
  const r = await row(null, async () => ({ choice: "en", now: "en" }));
  expect(r.chosen()).toBe("ja");
  await r.choose("en");
  expect(reload).toHaveBeenCalledTimes(1);
});

it("has the keyboard again after it loaded the window, and only then", async () => {
  const holds: Says = { choice: "en", now: "en" };
  const set = async () => holds;
  expect((await row(holds, set)).focused()).toBeNull();
  vi.resetModules();
  vi.doMock("../lang", async (real) => ({
    ...(await real<typeof import("../lang")>()),
    reloaded: () => true,
  }));
  const again = (await import("./Language")).Language;
  expect((await row(holds, set, again)).focused()).toBe(ALL);
  // Back at the settings later on.
  expect((await row(holds, set, again)).focused()).toBeNull();
});
