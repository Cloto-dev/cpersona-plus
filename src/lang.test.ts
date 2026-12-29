import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const place = vi.hoisted(() => ({ inApp: true }));
vi.mock("./platform", () => place);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;

/** Every text of the words, those of a function by the function itself. */
function texts(of: unknown, path = ""): [string, string][] {
  if (typeof of === "string") return [[path, of]];
  if (typeof of === "function") return [[path, String(of)]];
  if (typeof of !== "object" || !of) return [];
  return Object.entries(of).flatMap(([k, v]) => texts(v, `${path}.${k}`));
}

it("says all in English that it says in Japanese", async () => {
  const { en } = await import("./words/en");
  const { ja } = await import("./words/ja");
  const english = texts(en);
  expect(english.length).toBeGreaterThan(700);
  // A list, as of hints, has as many in each.
  expect(english.map(([path]) => path).sort()).toEqual(
    texts(ja)
      .map(([path]) => path)
      .sort(),
  );
  expect(english.filter(([, text]) => JAPANESE.test(text))).toEqual([]);
  // What comes before the folder's name is only said in Japanese.
  expect(english.filter(([, text]) => !text).map(([path]) => path)).toEqual([
    ".memory.overview.before",
  ]);
});

it("names each screen in one line of the side list, in the wide fonts of Linux too", async () => {
  const { en } = await import("./words/en");
  // There is room for 172 px. The bold of DejaVu Sans takes about 9 a letter at this size.
  const names = Object.values({ ...en.shell.screens, ...en.shell.sections });
  expect(names.filter((name) => name.length > 18)).toEqual([]);
});

it("has the screens' words in the language it was told before", async () => {
  const page = { documentElement: { lang: "" } };
  vi.stubGlobal("document", page);
  const { speak } = await import("./lang");
  speak("en");
  const { W } = await import("./words");
  expect(W.shell.views.set).toBe("Settings");
  expect(page.documentElement.lang).toBe("en");
});

it("begins in what the app says, and opens without its answer", async () => {
  vi.stubGlobal("navigator", { languages: ["ja-JP", "en-US"] });
  const { language, ofBrowser } = await import("./lang");
  const said = vi.mocked(invoke);
  said.mockResolvedValueOnce({ choice: "system", now: "en" });
  expect(await language()).toBe("en");
  said.mockRejectedValueOnce("no such command");
  expect(await language()).toBe("ja");
  said.mockResolvedValueOnce({ choice: "fr", now: "fr" });
  expect(await language()).toBe("ja");
  place.inApp = false;
  said.mockClear();
  expect(await language()).toBe("ja");
  expect(said).not.toHaveBeenCalled();
  expect(
    [["ja"], ["JA-jp"], ["en-US", "ja"], ["jav"], ["fr"], []].map(ofBrowser),
  ).toEqual(["ja", "ja", "en", "en", "en", "en"]);
});

it("comes back to the settings once, after the window was loaded again", async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
  const again = vi.fn();
  vi.stubGlobal("window", { location: { reload: again } });
  const { reload, reloaded } = await import("./lang");
  expect(reloaded()).toBe(false);
  reload();
  expect(again).toHaveBeenCalledTimes(1);
  // All of the window that comes then hears the same, and the one after it begins as ever.
  const loaded = async () => {
    vi.resetModules();
    return import("./lang");
  };
  const next = await loaded();
  expect([next.reloaded(), next.reloaded()]).toEqual([true, true]);
  expect((await loaded()).reloaded()).toBe(false);
});

it("opens, and loads the window again, where the page may keep nothing", async () => {
  const again = vi.fn();
  const denied = {
    get sessionStorage(): Storage {
      throw new Error("denied");
    },
  };
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get: () => denied.sessionStorage,
  });
  vi.stubGlobal("window", { location: { reload: again } });
  try {
    const { reload, reloaded } = await import("./lang");
    expect(reloaded()).toBe(false);
    reload();
    expect(again).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
