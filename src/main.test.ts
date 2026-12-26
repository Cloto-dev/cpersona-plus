import { invoke } from "@tauri-apps/api/core";
import type { ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./platform", () => ({ inApp: true, onMac: true }));
const render = vi.hoisted(() => vi.fn());
vi.mock("react-dom/client", () => ({
  default: { createRoot: () => ({ render }) },
}));
// The whole app is not drawn here: only what it is told, and in which words.
vi.mock("./App", async () => {
  const { W } = await import("./words");
  return { default: Object.assign(() => null, { says: W.shell.views.set }) };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  render.mockReset();
});

/** Loads the page in the language the app says, with what the window before it `kept`. */
async function open(now: "en", kept: string | null) {
  vi.mocked(invoke).mockResolvedValue({ choice: "system", now });
  vi.stubGlobal("navigator", { languages: ["ja-JP"] });
  vi.stubGlobal("document", {
    documentElement: { lang: "" },
    getElementById: () => ({}),
  });
  vi.stubGlobal("sessionStorage", { getItem: () => kept, removeItem: vi.fn() });
  await import("./main");
  await vi.waitFor(() => expect(render).toHaveBeenCalled());
  const strict = render.mock.calls[0][0] as ReactElement<{
    children: ReactElement<{ first?: string }>;
  }>;
  const app = strict.props.children;
  const { says } = app.type as unknown as { says: string };
  return { says, first: app.props.first };
}

it("loads the screens in the language that was settled before them", async () => {
  expect(await open("en", null)).toEqual({
    says: "Settings",
    first: undefined,
  });
});

it("begins in the settings after a language was chosen there", async () => {
  expect((await open("en", "1")).first).toBe("set");
});
