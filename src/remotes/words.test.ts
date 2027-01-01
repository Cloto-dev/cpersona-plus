import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteError } from "./api";

const EVERY: {
  [Kind in RemoteError["kind"]]: Extract<RemoteError, { kind: Kind }>[];
} = {
  bad_address: (
    [
      "empty",
      "spaces",
      "not_https",
      "user",
      "query",
      "fragment",
      "unreadable",
    ] as const
  ).map((why) => ({ kind: "bad_address", why })),
  duplicate: [{ kind: "duplicate", id: "r_00000001" }],
  unknown_remote: [{ kind: "unknown_remote" }],
  not_cpersona: [{ kind: "not_cpersona" }],
  sends_on: [{ kind: "sends_on" }],
  server_fails: [{ kind: "server_fails", status: 503 }],
  offline: [{ kind: "offline", message: "why, in English" }],
  untrusted: [{ kind: "untrusted", message: "why, in English" }],
  bad_token: [{ kind: "bad_token" }],
  token_refused: [{ kind: "token_refused" }],
  no_oauth: [{ kind: "no_oauth" }],
  bad_sign_in_server: [
    { kind: "bad_sign_in_server", message: "why, in English" },
  ],
  client_id_needed: [{ kind: "client_id_needed" }],
  sign_in_refused: [
    { kind: "sign_in_refused", error: "access_denied" },
    { kind: "sign_in_refused", error: "invalid_scope" },
  ],
  timed_out: [{ kind: "timed_out" }],
  cancelled: [{ kind: "cancelled" }],
  no_browser: [{ kind: "no_browser", message: "why, in English" }],
  auth_expired: [{ kind: "auth_expired" }],
  keychain_unavailable: [
    { kind: "keychain_unavailable", message: "why, in English" },
  ],
  list_unusable: [{ kind: "list_unusable", message: "why, in English" }],
};

const language = vi.hoisted(() => ({ now: "ja" }));
vi.mock("../lang", () => ({ lang: () => language.now }));

/** One or two sentences, in each language. */
const SENTENCES = {
  ja: /^([^。]+。){1,2}$/,
  en: /^[A-Z]((?!\. ).)+\.( [A-Z]((?!\. ).)+\.)?$/,
};

describe.each(["ja", "en"] as const)("in the language %s", (lang) => {
  let words: typeof import("./words");
  beforeEach(async () => {
    language.now = lang;
    vi.resetModules();
    words = await import("./words");
  });

  it("says of each error something of its own, in two sentences at most and without the app's English", () => {
    const { errorDetails, errorText } = words;
    const all: RemoteError[] = Object.values(EVERY).flat();
    const said = all.map(errorText);
    expect(new Set(said).size).toBe(all.length);
    for (const text of said) {
      expect(text).toMatch(SENTENCES[lang]);
      expect(text).not.toContain("English");
    }
    for (const e of all)
      expect(errorDetails(e)).toBe("message" in e ? "why, in English" : null);
  });

  it("gives the number and the word that tell the errors of others apart", () => {
    const { errorText } = words;
    expect(errorText(EVERY.server_fails[0])).toContain("503");
    expect(errorText(EVERY.sign_in_refused[1])).toContain("invalid_scope");
  });
});
