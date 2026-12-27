import { beforeEach, expect, it, vi } from "vitest";
import type { ConnectionPlace, SideEntries } from "../screens";
import type { Remote } from "./api";
import type { Known } from "./known";
import { isFilter, shownPlace } from "./Remotes";
import { connectionEntries } from "./side";
import { isWrong, standing } from "./standing";
import { HOME, WORK } from "./testScreen";
import { WORDS } from "./words";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);

beforeEach(() => {
  platform.inApp = true;
});

const ready = (...list: Remote[]): Known => ({
  state: "ready",
  list,
  unread: [],
});
const drawn = (entries: SideEntries<ConnectionPlace>) =>
  entries.map((e) =>
    "heading" in e ? `# ${e.heading}` : `${e.id} ${e.label}`,
  );
const FILTERS = [
  `# ${WORDS.side.apps}`,
  ...["all すべて", "on 接続済み", "off 未接続"],
];

it("lists the servers under the filters, and the way to add one also without any", () => {
  expect(drawn(connectionEntries(ready()))).toEqual([
    ...FILTERS,
    `# ${WORDS.side.servers}`,
    `add ${WORDS.side.add}`,
  ]);
  expect(drawn(connectionEntries(ready(HOME, WORK)))).toEqual([
    ...FILTERS,
    `# ${WORDS.side.servers}`,
    `${HOME.id} Home`,
    `${WORK.id} Work`,
    `add ${WORDS.side.add}`,
  ]);
  const lost: Known = {
    state: "failed",
    error: { kind: "list_unusable", message: "" },
  };
  expect(drawn(connectionEntries(lost))).toContain(
    `# ${WORDS.side.serversLost}`,
  );
});

it("tells two servers of one name apart by their addresses", () => {
  const here = { ...HOME, label: WORDS.apps.here };
  expect(drawn(connectionEntries(ready(here)))[5]).toBe(
    `${HOME.id} ${WORDS.apps.here}(home.example)`,
  );
  const twin = { ...WORK, label: HOME.label };
  expect(drawn(connectionEntries(ready(HOME, twin))).slice(5, 7)).toEqual([
    `${HOME.id} Home(home.example)`,
    `${twin.id} Home(work.example)`,
  ]);
});

it("has the filters alone in a browser", () => {
  platform.inApp = false;
  expect(drawn(connectionEntries(ready(HOME)))).toEqual(FILTERS);
});

it("goes on with the AI apps from a server that is registered no more", () => {
  const at: ConnectionPlace = "r_00000001";
  expect(shownPlace(at, ready(HOME))).toBe(at);
  expect(shownPlace(at, ready(WORK))).toBe("all");
  // It is not known to be gone.
  expect(shownPlace(at, { state: "loading" })).toBe(at);
  expect(shownPlace("add", ready())).toBe("add");
  expect(shownPlace("off", ready())).toBe("off");
  expect([isFilter(at), isFilter("add"), isFilter("off")]).toEqual([
    false,
    false,
    true,
  ]);
});

it("marks as wrong what keeps the user from the memories, and not that they signed out", () => {
  const of = (more: Partial<Remote>) => {
    const s = standing({ ...HOME, ...more });
    return `${s} ${isWrong(s)}`;
  };
  expect([
    of({}),
    of({ kept: "session" }),
    of({ api: "legacy", kept: "session" }),
    of({ api: "per_subject" }),
    of({ api: "legacy", signed_in: "signed_out" }),
    of({ api: "legacy", signed_in: "expired" }),
    of({ signed_in: "keychain_unavailable" }),
  ]).toEqual([
    "good false",
    "session true",
    "legacy true",
    "per_subject true",
    "signed_out false",
    "expired true",
    "unknown true",
  ]);
});
