import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { given } from "../remotes/testScreen";
import { drawRow } from "../settings/testRow";
import type { Part } from "../testPage";
import { W } from "../words";
import type { UpdateState } from "./commands";
import { at, idle, offers } from "./testState";
import { UpdateSection } from "./Update";
import { type Update, UpdateOf } from "./useUpdate";

/** What a screen reader is told of, once that changes. */
function told(s: { at: (id: string) => Part | undefined }): Part {
  let page = s.at("sw-auto") as Part;
  while (page.parentNode) page = page.parentNode;
  return page.find((p) => p.attributes.role === "status") as Part;
}

vi.mock("../platform", () => ({ inApp: true, onMac: true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const SAYS = W.update;
async function drawn(first: UpdateState | null, more: Partial<Update> = {}) {
  const does = {
    look: vi.fn(),
    again: vi.fn(),
    check: vi.fn(),
    press: vi.fn(),
    auto: vi.fn(async () => true),
  };
  let update = { now: first, lost: false, after: null, ...does, ...more };
  const row = await drawRow(() =>
    createElement(
      UpdateOf,
      { value: update as Update },
      createElement(UpdateSection),
    ),
  );
  return {
    ...row,
    does,
    becomes: (now: UpdateState | null, other: Partial<Update> = {}) => {
      update = { ...update, now, ...other };
      return row.draw();
    },
  };
}

it("has the switch, the version with how it stands, and what CPersona's update does", async () => {
  const s = await drawn(idle());
  expect(s.text()).toBe(
    `${SAYS.auto}${SAYS.autoMeans}CPersona+ 2.7.0${SAYS.never}${SAYS.check}${SAYS.inner}${SAYS.never}`,
  );
  expect([s.ids(), s.on("sw-auto")]).toEqual([
    ["sw-auto", "b-upd-check"],
    true,
  ]);
  // For how long the looks fail is only told when it is asked for.
  expect(s.does.look).toHaveBeenCalledTimes(1);
  // The app's own files are replaced where they are, so this is said of CPersona alone.
  expect(SAYS.inner).toMatch(/内蔵CPersonaは別の場所で/);
});

it("turns the switch, and says where that did not take hold", async () => {
  const s = await drawn(idle({ auto: false }));
  expect(s.on("sw-auto")).toBe(false);
  await s.press("sw-auto");
  expect(s.does.auto).toHaveBeenLastCalledWith(true);
  expect(s.warned()).toEqual([]);
  s.does.auto.mockResolvedValueOnce(false);
  await s.press("sw-auto");
  expect(s.warned()).toEqual([{ said: W.settings.notChanged, alert: true }]);
  await s.press("sw-auto");
  expect(s.warned()).toEqual([]);
});

it("goes from the check to the update with the keyboard, and shows how far that is", async () => {
  const s = await drawn(idle());
  await s.press("b-upd-check", true);
  expect(s.does.check).toHaveBeenCalledTimes(1);
  await s.becomes(at({ kind: "checking" }));
  // It keeps the keyboard, and does nothing more.
  expect(s.ids()).toEqual(["sw-auto", "b-upd-check-"]);
  expect(s.focused()).toBe(SAYS.check);
  await s.press("b-upd-check");
  expect(s.does.check).toHaveBeenCalledTimes(1);
  await s.becomes(offers());
  expect(s.ids()).toEqual(["sw-auto", "b-upd-set"]);
  expect(s.focused()).not.toBeNull();
  await s.press("b-upd-set", true);
  expect(s.does.press).toHaveBeenCalledTimes(1);
  await s.becomes(
    at({ kind: "downloading", version: "2.7.1", done: 5e6, total: 20e6 }),
  );
  expect(s.ids()).toEqual(["sw-auto"]);
  expect(s.text()).toContain("ダウンロード中(5 / 20 MB)");
  expect(s.focused()).not.toBeNull();
});

it("does not begin an update by the second press of a double click on the check", async () => {
  const s = await drawn(offers());
  const click = given(s.at("b-upd-set") as Part).onClick as (e: object) => void;
  await act(async () => click({ detail: 2 }));
  expect(s.does.press).not.toHaveBeenCalled();
  await act(async () => click({ detail: 1 }));
  expect(s.does.press).toHaveBeenCalledTimes(1);
});

it("announces a failure, and only warns of looks that fail by themselves", async () => {
  const s = await drawn(
    at({ kind: "failed", version: null, reason: "offline" }),
  );
  expect(s.warned()).toEqual([{ said: SAYS.failed.offline, alert: true }]);
  expect(s.ids()).toEqual(["sw-auto", "b-upd-check"]);
  await s.becomes(idle({ stale_days: 3 }));
  expect(s.warned()).toEqual([{ said: SAYS.stale(3, null), alert: false }]);
});

it("has a screen reader told how it goes on, but not how far a download is", async () => {
  const version = "2.7.1";
  const s = await drawn(offers());
  // What tells of a change has to be there before it, and only once.
  const place = told(s);
  const says = async (stage: UpdateState["stage"]) => {
    await s.becomes(at(stage));
    expect(told(s)).toBe(place);
    return place.textContent;
  };
  const loads = (done: number) =>
    says({ kind: "downloading", version, done, total: 20e6 });
  expect(await loads(5e6)).toBe("ダウンロード中…");
  expect(await loads(9e6)).toBe("ダウンロード中…");
  expect(s.text()).toContain("ダウンロード中(9 / 20 MB)");
  expect(await says({ kind: "waiting", version, waits: ["model"] })).toBe(
    SAYS.waiting(["model"]),
  );
  expect(await says({ kind: "installing", version })).toBe(SAYS.installing);
  // A failure is announced where it is said.
  expect(await says({ kind: "failed", version, reason: "write" })).toBe("");
  expect(s.warned()).toEqual([{ said: SAYS.failed.write, alert: true }]);
});

it("opens the download page where the app cannot replace itself", async () => {
  const s = await drawn(offers({ place: "read_only" }));
  expect(s.ids()).toEqual(["sw-auto"]);
  expect(s.at("b-upd-page")?.attributes).toMatchObject({
    href: "https://cpersona.cloto.dev/",
    target: "_blank",
    rel: "noopener",
  });
});

it("offers a development build nothing", async () => {
  const s = await drawn(idle({ place: "development" }));
  expect(s.ids()).toEqual(["sw-auto-"]);
  expect(s.text()).toContain(SAYS.development);
});

it("says that it waits for an answer, or got none, and asks again", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const s = await drawn(null);
  expect(s.text()).toBe("");
  await act(async () => vi.advanceTimersByTime(500));
  expect([s.text(), s.ids()]).toEqual([W.shell.asking, []]);
  await s.becomes(null, { lost: true });
  expect(s.warned()).toEqual([{ said: SAYS.lost, alert: true }]);
  await s.press("b-upd-again");
  expect(s.does.again).toHaveBeenCalledTimes(1);
  await s.becomes(null, { lost: "asking" });
  expect([s.warned(), s.ids()]).toEqual([[], ["b-upd-again-"]]);
});
