// Everything the screens say, by the part of the app that says it, in the language they are in.
// To add a language: a folder like `en`, its name in `src/lang.ts`, and a line here.
import { type Lang, lang } from "../lang";
import { en } from "./en";
import { ja } from "./ja";

/** What every language has to say. */
export type Words = typeof ja;

const ALL: Record<Lang, Words> = { ja, en };

export const W = ALL[lang()];
