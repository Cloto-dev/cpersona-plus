import { afterEach, expect, it, vi } from "vitest";
import { copyText } from "./copy";

afterEach(() => vi.unstubAllGlobals());

const TEXT = "1\n\n  2";
/** A page that copies what is selected, or cannot. */
function page(copies: () => boolean) {
  const log: string[] = [];
  let selected = "";
  const button = { focus: () => log.push("focus") };
  const field = {
    value: "",
    className: "",
    select: () => {
      selected = field.value;
    },
    remove: () => log.push("removed"),
  };
  vi.stubGlobal("document", {
    activeElement: button,
    createElement: () => field,
    body: { append: () => log.push("added") },
    execCommand: (command: string) => {
      log.push(`${command} ${selected}`);
      return copies();
    },
  });
  return log;
}

it("copies the whole text", async () => {
  const written: string[] = [];
  vi.stubGlobal("navigator", {
    clipboard: { writeText: async (text: string) => written.push(text) },
  });
  const log = page(() => true);
  expect(await copyText(TEXT)).toBe(true);
  expect([written, log]).toEqual([[TEXT], []]);
});

it.each([
  ["has none", {}],
  ["refuses", { clipboard: { writeText: () => Promise.reject("no") } }],
])(
  "copies in the older way where the clipboard %s, and leaves nothing",
  async (_, navigator) => {
    vi.stubGlobal("navigator", navigator);
    const log = page(() => true);
    expect(await copyText(TEXT)).toBe(true);
    expect(log).toEqual(["added", `copy ${TEXT}`, "removed", "focus"]);
  },
);

it("tells that neither way worked", async () => {
  vi.stubGlobal("navigator", {});
  page(() => false);
  expect(await copyText(TEXT)).toBe(false);
  page(() => {
    throw new Error("no");
  });
  expect(await copyText(TEXT)).toBe(false);
});
