import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pickSource, sourceNow } from "../source";
import { Part } from "../testPage";
import { W } from "../words";
import type { Probed, Remote } from "./api";
import { Server } from "./Server";
import { byHand, drawScreen, HOME, listed, WORK } from "./testScreen";
import { errorText, WORDS } from "./words";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

const SAYS = WORDS.server;
const REMOTE = { kind: "remote", id: HOME.id } as const;
const LOCAL = { kind: "local" } as const;

let answers: Record<string, unknown> = {};
const asked = () =>
  vi
    .mocked(invoke)
    .mock.calls.map(([name, args]) => (args ? [name, args] : [name]));

let leave = async () => {};
beforeEach(() => {
  pickSource(LOCAL);
  answers = { remotes: listed(HOME) };
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation((async (command: string) => {
    const answer = await answers[command];
    if (answer && typeof answer === "object" && "kind" in answer) throw answer;
    return answer;
  }) as typeof invoke);
});
afterEach(async () => {
  await leave();
  vi.unstubAllGlobals();
});

async function screen(more: Partial<Remote> = {}) {
  let opened = 0;
  let server = { ...HOME, ...more };
  const s = await drawScreen(() =>
    createElement(Server, {
      server,
      name: server.label,
      onMemory: () => opened++,
    }),
  );
  leave = async () => {
    await s.leave();
    leave = async () => {};
  };
  return {
    ...s,
    opened: () => opened,
    now: (next: Partial<Remote>) => {
      server = { ...server, ...next };
      return s.draw();
    },
  };
}

it.each<[string, Partial<Remote>, string[]]>([
  ["good", {}, ["open*", "check", "sign_out", "remove"]],
  [
    "kept until the app ends",
    { kept: "session" },
    ["open*", "check", "sign_out", "remove"],
  ],
  ["without the API", { api: "legacy" }, ["check*", "sign_out", "remove"]],
  ["not set to", { api: "not_open" }, ["check*", "sign_out", "remove"]],
  [
    "with records apart",
    { api: "per_subject" },
    ["check*", "sign_out", "remove"],
  ],
  ["expired", { signed_in: "expired", kept: null }, ["sign_in*", "remove"]],
  [
    "signed out",
    { signed_in: "signed_out", kept: null },
    ["sign_in*", "remove"],
  ],
  [
    "of an unread store of secrets",
    { signed_in: "keychain_unavailable", kept: null },
    ["check*", "sign_in", "remove"],
  ],
  // What it cannot show is no matter before the user is signed in.
  [
    "old and expired",
    { api: "legacy", signed_in: "expired" },
    ["sign_in*", "remove"],
  ],
])(
  "offers what helps a server that is %s, and asks nothing by itself",
  async (_, more, ops) => {
    const s = await screen(more);
    expect(s.ids().filter((id) => id !== "b-rs-copy")).toEqual(
      ops.map((op) => `b-rs-${op}`),
    );
    expect(asked()).toEqual([]);
    await s.now({ checked_at: HOME.checked_at + 60 });
    expect(asked()).toEqual([]);
  },
);

it("tells what the server is", async () => {
  const s = await screen({ apps: ["cursor", "codex"] });
  for (const fact of [
    HOME.base_url,
    HOME.mcp_url,
    HOME.issuer,
    HOME.client_id,
    HOME.server_version,
    SAYS.checkedAt("2026-12-23 13:26"),
    SAYS.canRead.v1,
    "Codex、Cursor",
  ])
    expect(s.text()).toContain(fact);
  await s.now({ api: "legacy", server_version: null });
  expect(s.text()).toContain(SAYS.canRead.legacy);
  expect(s.text()).toContain(SAYS.noVersion);
  expect(s.text()).not.toContain(SAYS.noApps);
  await s.now({ apps: [], api: "not_open" });
  expect(s.text()).toContain(SAYS.noApps);
  expect(s.text()).toContain(SAYS.canRead.not_open);
});

it("says that a sign-in kept in the app ends with it and is not for AI apps", async () => {
  const s = await screen({ kept: "session" });
  expect(s.text()).toContain(SAYS.notes.session);
  // Not beside a note that says that AI apps can use it.
  await s.now({ api: "legacy" });
  expect(s.text()).toContain(SAYS.notes.legacy);
  expect(s.text()).toContain(SAYS.notes.session);
  expect(s.text()).not.toContain(SAYS.forApps);
  await s.now({ kept: "keychain" });
  expect(s.text()).toContain(SAYS.forApps);
  expect(s.text()).not.toContain(SAYS.notes.session);
});

it("shows the server's memories on the memory screens", async () => {
  const s = await screen();
  await s.press("b-rs-open");
  expect(sourceNow()).toEqual(REMOTE);
  expect(s.opened()).toBe(1);
});

it("looks at the server at a press, once at a time, and says what came of it", async () => {
  const checked = byHand<Remote>();
  answers.remote_check = checked.promise;
  const s = await screen();
  await s.press("b-rs-check");
  await s.press("b-rs-check");
  await s.press("b-rs-sign_out");
  expect(asked()).toEqual([["remote_check", { id: HOME.id }]]);
  expect(s.text()).toContain(SAYS.doing.check);
  checked.answer(HOME);
  await s.draw();
  expect(asked().pop()).toEqual(["remotes"]);
  expect(s.text()).toContain(SAYS.checked);

  const offline = { kind: "offline", message: "dns error" } as const;
  answers.remote_check = offline;
  await s.press("b-rs-check");
  expect(s.text()).not.toContain(SAYS.checked);
  expect(s.text()).toContain(errorText(offline));
  // The app's own words are there to unfold, and not in the sentence.
  const details = s.all((p) => p.nodeName === "DETAILS");
  expect(details.map((p) => p.textContent)).toEqual([
    `${WORDS.details}dns error`,
  ]);
  // That it failed can have shown that the sign-in ended, which the list has.
  expect(asked().pop()).toEqual(["remotes"]);
});

it("brings what came of a press into view", async () => {
  const viewed: string[] = [];
  Object.assign(Part.prototype, {
    scrollIntoView(this: Part) {
      viewed.push(this.textContent);
    },
  });
  answers.remote_check = HOME;
  const s = await screen();
  expect(viewed).toEqual([]);
  await s.press("b-rs-check");
  expect(viewed).toEqual([SAYS.checked]);
  Reflect.deleteProperty(Part.prototype, "scrollIntoView");
});

it("signs out", async () => {
  answers.remote_sign_out = HOME;
  const s = await screen();
  await s.press("b-rs-sign_out");
  expect(asked()).toEqual([["remote_sign_out", { id: HOME.id }], ["remotes"]]);
});

it("removes a server that no AI app uses at once, and shows this computer's memories", async () => {
  answers.remote_remove = { removed: true, apps: [] };
  pickSource(REMOTE);
  const s = await screen();
  await s.press("b-rs-remove");
  expect(asked()).toEqual([
    ["remote_remove", { id: HOME.id, anyway: false }],
    ["remotes"],
  ]);
  expect(sourceNow()).toEqual(LOCAL);
});

it("names the AI apps that use a server, and removes it only once the user agrees", async () => {
  answers.remote_remove = { removed: false, apps: ["agy", "codex"] };
  pickSource(REMOTE);
  const s = await screen();
  await s.press("b-rs-remove");
  expect(s.text()).toContain(SAYS.removeAsks("Codex、Antigravity"));
  expect(sourceNow()).toEqual(REMOTE);
  await s.press("b-rs-remove-no");
  expect(s.has("b-rs-remove-ok")).toBe(false);
  const removals = () =>
    asked().flatMap(([name, args]) => (name === "remote_remove" ? [args] : []));
  expect(removals()).toEqual([{ id: HOME.id, anyway: false }]);

  await s.press("b-rs-remove");
  answers.remote_remove = { removed: true, apps: ["agy", "codex"] };
  await s.press("b-rs-remove-ok");
  expect(removals()).toEqual([
    { id: HOME.id, anyway: false },
    { id: HOME.id, anyway: false },
    { id: HOME.id, anyway: true },
  ]);
  expect(sourceNow()).toEqual(LOCAL);
});

it("forgets how the graph of a server was laid out once it is removed", async () => {
  const key = (id: string) => `cpp.layout:${id}:/its/store`;
  // As in a browser: what is kept are its own properties.
  const storage: Record<string, string> = Object.create({
    getItem: (key: string) => storage[key] ?? null,
    setItem: (key: string, value: string) => {
      storage[key] = value;
    },
    removeItem: (key: string) => delete storage[key],
  });
  const others = [key(WORK.id), "cpp.layout:/a/store", "cpp-gcap"];
  for (const kept of [key(HOME.id), `${key(HOME.id)}2`, ...others])
    storage[kept] = "{}";
  vi.stubGlobal("localStorage", storage);
  answers.remote_remove = { removed: false, apps: ["codex"] };
  const s = await screen();
  await s.press("b-rs-remove");
  expect(storage[key(HOME.id)]).toBe("{}");
  answers.remote_remove = { removed: true, apps: ["codex"] };
  await s.press("b-rs-remove-ok");
  expect(Object.keys(storage)).toEqual(others);
});

it("leaves the memories of another server shown", async () => {
  answers.remote_remove = { removed: true, apps: [] };
  const other = { kind: "remote", id: WORK.id } as const;
  pickSource(other);
  const s = await screen();
  await s.press("b-rs-remove");
  expect(sourceNow()).toEqual(other);
});

const FOUND: Probed = {
  base_url: HOME.base_url,
  host: HOME.host,
  host_in_script: null,
  sign_in: "oauth",
  issuer: "https://signin-of-now.example",
  client_id_needed: false,
  may_register_again: false,
};

it("signs in again the way it was, with whom the server names now, and says so", async () => {
  const signedIn = byHand<Remote>();
  const found = byHand<Probed>();
  answers.remote_sign_in = signedIn.promise;
  answers.remote_probe = found.promise;
  const s = await screen({ signed_in: "expired" });
  await s.press("b-rs-sign_in");
  expect(asked()).toEqual([["remote_probe", { id: HOME.id }]]);
  expect(s.text()).toContain(SAYS.doing.sign_in);
  found.answer(FOUND);
  await s.draw();
  // Which server, and who the sign-in is with, is there before it begins.
  expect(s.text()).toContain(HOME.host);
  expect(s.text()).toContain(FOUND.issuer);
  expect(s.text()).not.toContain(HOME.issuer);
  await s.press("b-rs-go");
  // No other is then opened in the browser.
  expect(asked().pop()).toEqual([
    "remote_sign_in",
    { id: HOME.id, signIn: { kind: "oauth", issuer: FOUND.issuer } },
  ]);
  signedIn.answer(HOME);
  await s.now({ signed_in: "yes" });
  expect(s.text()).toContain(SAYS.signedIn);
  expect(s.has("b-rs-open")).toBe(true);
  await leave();
  answers.remote_probe = FOUND;
  const t = await screen({ auth: "token", signed_in: "signed_out" });
  await t.press("b-rs-sign_in");
  expect(t.has("rs-token") && t.has("b-rs-by-oauth")).toBe(true);
  await t.press("b-rs-leave");
  expect(t.has("b-rs-sign_in")).toBe(true);
});

it("has the user register the app anew where they did not come back, and never by itself", async () => {
  const first = byHand<Remote>();
  answers.remote_sign_in = first.promise;
  answers.remote_probe = FOUND;
  const s = await screen({ signed_in: "expired" });
  await s.press("b-rs-sign_in");
  expect(s.has("b-rs-again")).toBe(false);
  await s.press("b-rs-go");
  // The browser shows an error, and the user cancels.
  answers.remote_probe = { ...FOUND, may_register_again: true };
  await s.press("b-rs-cancel");
  expect(s.has("b-rs-again")).toBe(false);
  first.refuse({ kind: "cancelled" });
  await s.draw();
  expect(s.has("b-rs-again")).toBe(true);
  expect(s.text()).toContain(W.remotes.signIn.registerAgainHint);
  answers.remote_sign_in = byHand<Remote>().promise;
  const last = () => asked().pop();
  await s.press("b-rs-go");
  const plain = { kind: "oauth", issuer: FOUND.issuer };
  expect(last()).toEqual(["remote_sign_in", { id: HOME.id, signIn: plain }]);
  await s.press("b-rs-cancel");
  await s.press("b-rs-again");
  expect(last()).toEqual([
    "remote_sign_in",
    { id: HOME.id, signIn: { ...plain, register_again: true } },
  ]);
  await s.press("b-rs-cancel");
  // It is about the sign-in in the browser alone.
  await s.press("b-rs-by-token");
  expect(s.has("b-rs-again")).toBe(false);
});

it("stays with what it showed where the server does not answer after that", async () => {
  answers.remote_sign_in = { kind: "cancelled" };
  answers.remote_probe = { ...FOUND, may_register_again: true };
  const s = await screen({ signed_in: "expired" });
  await s.press("b-rs-sign_in");
  answers.remote_probe = { kind: "offline", message: "" };
  await s.press("b-rs-go");
  await s.draw();
  expect(s.has("b-rs-go") && s.has("b-rs-again")).toBe(true);
});

it("does not go back to the sign-in for that answer once the user left it", async () => {
  const signedIn = byHand<Remote>();
  answers.remote_sign_in = signedIn.promise;
  answers.remote_probe = FOUND;
  const s = await screen({ signed_in: "expired" });
  await s.press("b-rs-sign_in");
  await s.press("b-rs-go");
  await s.press("b-rs-cancel");
  await s.press("b-rs-leave");
  signedIn.refuse({ kind: "cancelled" });
  await s.draw();
  expect(asked().pop()).toEqual(["remote_probe", { id: HOME.id }]);
  expect(s.has("b-rs-go")).toBe(false);
  expect(s.has("b-rs-sign_in")).toBe(true);
});

it("offers for a new sign-in only what the server takes now", async () => {
  answers.remote_probe = { ...FOUND, sign_in: "token", issuer: null };
  const s = await screen({ signed_in: "expired" });
  await s.press("b-rs-sign_in");
  expect(s.has("rs-token")).toBe(true);
  expect(s.has("b-rs-by-oauth")).toBe(false);
  await leave();
  answers.remote_probe = { ...FOUND, client_id_needed: true };
  const t = await screen({ signed_in: "expired" });
  await t.press("b-rs-sign_in");
  expect(t.has("rs-client")).toBe(true);
});

it("says why a server cannot be signed in to now, and stays", async () => {
  const untrusted = { kind: "untrusted", message: "" } as const;
  answers.remote_probe = untrusted;
  const s = await screen({ signed_in: "expired" });
  await s.press("b-rs-sign_in");
  expect(s.text()).toContain(errorText(untrusted));
  expect(s.has("b-rs-go")).toBe(false);
  expect(s.has("b-rs-sign_in")).toBe(true);
});
