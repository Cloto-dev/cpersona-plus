// The language the screens are in. It is settled once, before any of them is loaded
// (`main.tsx`): what a screen says can then be a constant, and a change of the language
// loads the window again.
import { invoke } from "@tauri-apps/api/core";
import { inApp } from "./platform";

export type Lang = "ja" | "en";

/** The languages there are, each by its own name. */
export const LANGS: Record<Lang, string> = { ja: "日本語", en: "English" };

/** What the user chose: a language, or that of the system. */
export type Choice = Lang | "system";

/** What the `language` commands answer. */
export interface Language {
  choice: Choice;
  /** The language that comes to now. */
  now: Lang;
}

// The tests that say nothing of it read the Japanese.
let now: Lang = "ja";

export const lang = () => now;

/** Has all that is loaded from here on be in `of`. */
export function speak(of: Lang) {
  now = of;
  document.documentElement.lang = of;
}

/** The language of a browser, by the ones it asks pages for. */
export const ofBrowser = (asked: readonly string[]): Lang =>
  /^ja\b/i.test(asked[0] ?? "") ? "ja" : "en";

/** The language to begin in. Without an answer the window still opens. */
export async function language(): Promise<Lang> {
  const browser = ofBrowser(navigator.languages);
  if (!inApp) return browser;
  return invoke<Language>("language").then(
    (answer) => (answer.now in LANGS ? answer.now : browser),
    () => browser,
  );
}

const AGAIN = "cpp-again";

/** Loads the window again, for the language that was chosen in the settings. */
export function reload() {
  sessionStorage.setItem(AGAIN, "1");
  window.location.reload();
}

/** Whether the window was loaded by `reload`, and so begins in the settings. */
export function reloaded(): boolean {
  const it = sessionStorage.getItem(AGAIN) !== null;
  sessionStorage.removeItem(AGAIN);
  return it;
}
