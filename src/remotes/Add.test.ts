import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Add } from "./Add";
import type { Probed, Remote } from "./api";
import { byHand, drawScreen, given, HOME, listed } from "./testScreen";
import { errorText, WORDS } from "./words";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

const FOUND: Probed = {
  base_url: "https://xn--bluv21g.example",
  host: "xn--bluv21g.example",
  host_in_script: "記憶.example",
  sign_in: "oauth",
  issuer: "https://signin.example",
  client_id_needed: false,
  may_register_again: false,
};
const TOKEN = "cpk-never-kept";

/** What each command answers; a promise is one that is settled by hand. */
let answers: Record<string, unknown> = {};
const asked = (command: string) =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([name]) => name === command)
    .map(([, args]) => args as Record<string, unknown>);

let leave = async () => {};
beforeEach(() => {
  answers = { remotes: listed(), remote_probe: FOUND, remote_add: HOME };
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

async function add() {
  const opened: string[] = [];
  const s = await drawScreen(() =>
    createElement(Add, {
      onOpen: (id) => opened.push(id),
      onLeave: () => opened.push("left"),
    }),
  );
  leave = async () => {
    await s.leave();
    leave = async () => {};
  };
  return { ...s, opened };
}

/** The screen once the server at the address was found. */
async function found() {
  const s = await add();
  await s.fill("rs-address", " https://記憶.example/mcp\n");
  await s.press("b-rs-look");
  return s;
}

it("shows which server it is and who the sign-in is with before the user signs in", async () => {
  const s = await add();
  await s.fill("rs-address", " https://記憶.example/mcp\n");
  expect(asked("remote_probe")).toEqual([]);
  await s.press("b-rs-look");
  expect(asked("remote_probe")).toEqual([{ url: "https://記憶.example/mcp" }]);
  for (const fact of [FOUND.host, FOUND.host_in_script, FOUND.issuer])
    expect(s.text()).toContain(fact);
  expect(asked("remote_add")).toEqual([]);
});

it("signs in in the browser at the address that was shown, and opens the server", async () => {
  const signedIn = byHand<Remote>();
  answers.remote_add = signedIn.promise;
  const s = await found();
  await s.fill("rs-label", "Home");
  await s.press("b-rs-go");
  expect(asked("remote_add")).toEqual([
    {
      url: FOUND.base_url,
      label: "Home",
      signIn: { kind: "oauth", issuer: FOUND.issuer },
    },
  ]);
  expect(s.text()).toContain(WORDS.signIn.waiting);
  expect(s.ids()).toEqual(["b-rs-cancel"]);
  answers.remotes = listed(HOME);
  signedIn.answer(HOME);
  await s.draw();
  // The list has it before its screen is asked for.
  expect(asked("remotes")).toHaveLength(1);
  expect(s.opened).toEqual([HOME.id]);
});

it("keeps no token once it is sent, whatever comes of it", async () => {
  const s = await found();
  await s.press("b-rs-by-token");
  for (const outcome of ["refused", "taken"] as const) {
    const signedIn = byHand<Remote>();
    answers.remote_add = signedIn.promise;
    await s.fill("rs-token", TOKEN);
    // It is looked for where it is while it is entered.
    expect(s.keeps(TOKEN)).toBe(true);
    expect(given(s.at("rs-token")).type).toBe("password");
    await s.press("b-rs-go");
    expect(asked("remote_add").pop()?.signIn).toEqual({
      kind: "token",
      token: TOKEN,
    });
    expect(s.keeps(TOKEN)).toBe(false);
    if (outcome === "refused") signedIn.refuse({ kind: "token_refused" });
    else signedIn.answer(HOME);
    await s.draw();
    expect(s.keeps(TOKEN), outcome).toBe(false);
  }
  expect(s.opened).toEqual([HOME.id]);
});

it("sends nothing twice while a token is looked at", async () => {
  answers.remote_add = byHand<Remote>().promise;
  const s = await found();
  await s.press("b-rs-by-token");
  await s.fill("rs-token", TOKEN);
  await s.press("b-rs-go");
  await s.press("b-rs-go");
  await s.press("b-rs-leave");
  expect(asked("remote_add")).toHaveLength(1);
  expect(s.opened).toEqual([]);
});

it("drops a token that was entered when the browser is chosen instead", async () => {
  const s = await found();
  await s.press("b-rs-by-token");
  await s.fill("rs-token", TOKEN);
  await s.press("b-rs-by-oauth");
  expect(s.keeps(TOKEN)).toBe(false);
  await s.press("b-rs-by-token");
  expect(s.value("rs-token")).toBe("");
});

it("goes back to the form as the user cancels, and stays there whatever comes after", async () => {
  for (const late of ["refused", "signed in"] as const) {
    vi.mocked(invoke).mockClear();
    const signedIn = byHand<Remote>();
    answers.remote_add = signedIn.promise;
    const s = await found();
    await s.press("b-rs-go");
    expect(asked("remote_cancel")).toEqual([]);
    await s.press("b-rs-cancel");
    expect(asked("remote_cancel")).toHaveLength(1);
    const form = s.text();
    expect(form).not.toContain(WORDS.signIn.waiting);
    if (late === "refused") signedIn.refuse({ kind: "cancelled" });
    else signedIn.answer(HOME);
    await s.draw();
    expect(s.text()).toBe(form);
    expect(s.opened).toEqual([]);
    // Signed in to just before, it is registered, and the side list has to have it.
    expect(asked("remotes")).toHaveLength(late === "refused" ? 0 : 1);
    await leave();
  }
});

it("opens nothing once the user left, and has the list anew", async () => {
  const signedIn = byHand<Remote>();
  answers.remote_add = signedIn.promise;
  const s = await found();
  await s.press("b-rs-go");
  await leave();
  signedIn.answer(HOME);
  await vi.waitFor(() => expect(asked("remotes")).toHaveLength(1));
  expect(s.opened).toEqual([]);
});

it("takes no answer for an address that was changed meanwhile", async () => {
  const probed = byHand<Probed>();
  answers.remote_probe = probed.promise;
  const s = await add();
  await s.fill("rs-address", "https://a.example");
  await s.press("b-rs-look");
  expect(s.ids()).toEqual(["b-rs-look*-", "b-rs-leave"]);
  await s.fill("rs-address", "https://b.example");
  probed.answer(FOUND);
  await s.draw();
  expect(s.value("rs-address")).toBe("https://b.example");
  expect(s.ids()).toEqual(["b-rs-look*", "b-rs-leave"]);
});

it("says what is wrong with an address, until it is changed", async () => {
  const wrong = { kind: "bad_address", why: "query" } as const;
  answers.remote_probe = wrong;
  const s = await add();
  await s.fill("rs-address", "https://a.example?k=1");
  await s.press("b-rs-look");
  expect(s.text()).toContain(errorText(wrong));
  expect(s.at("rs-address").attributes["aria-invalid"]).toBe("true");
  await s.fill("rs-address", "https://a.example");
  expect(s.text()).not.toContain(errorText(wrong));
});

it("opens the server that is registered already", async () => {
  const duplicate = { kind: "duplicate", id: HOME.id };
  answers.remote_probe = duplicate;
  const s = await add();
  await s.press("b-rs-look");
  await s.press("b-rs-open");
  expect(s.opened).toEqual([HOME.id]);
  // So where another window registered it while the user signed in.
  await leave();
  answers.remote_probe = FOUND;
  answers.remote_add = duplicate;
  const t = await found();
  await t.press("b-rs-go");
  await t.press("b-rs-open");
  expect(t.opened).toEqual([HOME.id]);
});

it("asks for a client id only where the sign-in server needs one, and sends it", async () => {
  const s = await found();
  expect(s.has("rs-client")).toBe(false);
  // Some tell that only as the sign-in begins.
  answers.remote_add = { kind: "client_id_needed" };
  await s.press("b-rs-go");
  await s.fill("rs-client", "client-9");
  await s.press("b-rs-go");
  expect(asked("remote_add").map(({ signIn }) => signIn)).toEqual([
    { kind: "oauth", issuer: FOUND.issuer },
    { kind: "oauth", client_id: "client-9", issuer: FOUND.issuer },
  ]);
  await leave();
  answers.remote_probe = { ...FOUND, client_id_needed: true };
  expect((await found()).has("rs-client")).toBe(true);
});

it("offers a token alone where the server takes no sign-in in the browser", async () => {
  answers.remote_probe = { ...FOUND, sign_in: "token", issuer: null };
  const s = await found();
  expect([s.has("rs-token"), s.has("b-rs-by-oauth")]).toEqual([true, false]);
  expect(s.text()).toContain(WORDS.signIn.noBrowser);
});

it("looks at another address when the user goes back, with the one of before to change", async () => {
  const s = await found();
  await s.press("b-rs-back");
  expect(s.value("rs-address")).toBe(" https://記憶.example/mcp\n");
  await s.press("b-rs-leave");
  expect(s.opened).toEqual(["left"]);
});
