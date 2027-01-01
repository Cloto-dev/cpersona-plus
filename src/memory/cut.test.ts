// The lists whose next page cannot be read.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ApiError, apiGet, type EpisodeRow, type MemoryRow } from "../api";
import { Entities } from "../entities/Entities";
import { useEntityDetail, useEntityList } from "../entities/useEntities";
import type { ListSearch } from "../search/useSearch";
import { blankPage, Part } from "../testPage";
import { Episodes } from "./Episodes";
import { List } from "./List";
import { usePaged } from "./usePaged";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
vi.mock("../platform", () => ({ inApp: false }));
vi.mock("../agentMark", () => ({ AgentMark: () => null }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));

const Memories = (props: { search?: ListSearch<MemoryRow> | null }) =>
  createElement(List, { ...props, onOpen() {} });
const Conversations = (props: { search?: ListSearch<EpisodeRow> | null }) =>
  createElement(Episodes, { ...props, onOpen() {} });

/** Has the last row of a list come into view. */
let seen: () => void;
let end = async () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(tell: (e: object[]) => void) {
        seen = () => tell([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  offsets = [];
  fails = true;
  held = null;
  vi.mocked(apiGet).mockImplementation(answer as typeof apiGet);
});
afterEach(async () => {
  await end();
  Reflect.deleteProperty(Part.prototype, "querySelector");
  vi.unstubAllGlobals();
});

let offsets: string[];
let fails: boolean;
/** What the pages wait for. */
let held: Promise<void> | null;
const refusal: ApiError = { kind: "http", status: 500, message: "" };
const endpoint = (id: number) => ({ kind: "entity", id, text: `E${id}` });
/** Two rows, a page each, of which the second fails while `fails`. */
async function answer(route: string, query: Record<string, string>) {
  const offset = query.offset ?? "0";
  if (route === "graph") return { nodes: [] };
  if (route === "entity" && !query.part)
    return {
      id: 1,
      name: "E1",
      agent_id: "a",
      aliases: [],
      created_at: "",
      mentions: [{ id: 1 }],
      mentions_total: 2,
      relations: [
        {
          id: 1,
          predicate: "knows",
          subject: endpoint(1),
          object: endpoint(9),
        },
      ],
      relations_total: 1,
    };
  offsets.push(offset);
  await held;
  if (offset !== "0" && fails) throw refusal;
  const row = {
    id: +offset + 1,
    kind: "mem",
    snippet: `row ${offset}`,
    name: `E${+offset + 1}`,
    aliases: [],
    mentions: 0,
    relations: 0,
    agent_id: "a",
    timestamp: "",
    created_at: "",
  };
  return { total: 2, rows: [row], mentions: [row], mentions_total: 2 };
}

async function drawn(what: Parameters<typeof createElement>[0]) {
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  await act(async () => root.render(createElement(what)));
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  return place;
}

it.each([
  ["memories", Memories],
  ["episodes", Conversations],
])(
  "says that the rest of the %s could not be read, and reads it at the press",
  async (_, screen) => {
    const place = await drawn(screen);
    const CUT = "続きの読み込みに失敗しました再読み込み";
    expect(place.textContent).not.toContain(CUT);
    await act(async () => seen());
    expect(place.textContent).toMatch(new RegExp(`row 0.*${CUT}$`));
    // It is asked for at the press alone.
    expect(offsets).toEqual(["0", "1"]);
    fails = false;
    const target = place.find((p) => p.id === "b-more");
    let come = () => {};
    held = new Promise((go) => {
      come = go;
    });
    target?.focus();
    await act(async () => {
      for (const hear of place.listeners) hear({ type: "click", target });
    });
    // While it is on its way it has not failed, and the keyboard stays.
    expect(place.textContent).toMatch(/row 0.*確認中…再読み込み$/);
    expect(place.textContent).not.toContain(CUT);
    const on = () =>
      (document as unknown as { activeElement: Part }).activeElement;
    expect([on().id, on().isConnected]).toEqual(["b-more", true]);
    await act(async () => come());
    expect(offsets).toEqual(["0", "1", "1"]);
    expect(place.textContent).toMatch(/row 0.*row 1/);
    expect(place.textContent).not.toContain("再読み込み");
    // It goes on from the first row that came.
    expect(on().attributes["data-k"]).toMatch(/-2$/);
  },
);

it.each([
  ["memories", Memories],
  ["episodes", Conversations],
])(
  "does not say of a search's results that the list of %s was cut",
  async (_, screen) => {
    const search = {
      query: "q",
      ranked: { query: "q", rows: [], vector: "used" },
      hit: null,
      clear() {},
      retry() {},
    };
    const place = new Part("DIV", document);
    const root = createRoot(place as never);
    const draw = (searches: boolean) =>
      act(async () =>
        root.render(
          createElement(screen as typeof Memories, {
            search: searches ? (search as never) : null,
          }),
        ),
      );
    end = () => act(async () => root.unmount());
    await draw(false);
    await act(async () => seen());
    expect(place.textContent).toContain("続きの読み込みに失敗しました");
    await draw(true);
    expect(place.textContent).toContain("想起結果: 0件");
    expect(place.textContent).not.toContain("続きの読み込みに失敗しました");
  },
);

it.each([
  ["memories", Memories],
  ["episodes", Conversations],
])(
  "shows the results of a search among the %s from the first one on",
  async (_, screen) => {
    const place = new Part("DIV", document);
    const root = createRoot(place as never);
    /** Draws the list under the search for `query`, which has the results of `answered`. */
    const draw = (query?: string, answered = query) =>
      act(async () =>
        root.render(
          createElement(screen as typeof Memories, {
            search:
              query === undefined
                ? null
                : ({
                    query,
                    ranked: answered ? { query: answered, rows: [] } : null,
                    hit: null,
                    clear() {},
                    retry() {},
                  } as never),
          }),
        ),
      );
    end = () => act(async () => root.unmount());
    await draw();
    const main = place.find((p) => p.nodeName === "MAIN") as Part & {
      scrollTop: number;
    };
    main.scrollTop = 340;
    await draw("a");
    expect(main.scrollTop).toBe(0);
    main.scrollTop = 340;
    // The results that are there stay as they are until the next ones come.
    await draw("b", "a");
    expect(main.scrollTop).toBe(340);
    await draw("b");
    expect(main.scrollTop).toBe(0);
    main.scrollTop = 340;
    // Drawn again, they are the same results.
    await draw("b");
    expect(main.scrollTop).toBe(340);
    await draw();
    expect(main.scrollTop).toBe(340);
  },
);

it("drops a page that fails only after the list was read anew", async () => {
  let list = {} as ReturnType<typeof usePaged>;
  await drawn(() => {
    list = usePaged("memories");
    return null;
  });
  let come = () => {};
  held = new Promise((go) => {
    come = go;
  });
  await act(async () => list.more());
  held = null;
  await act(async () => list.retry());
  await act(async () => come());
  expect(offsets).toEqual(["0", "1", "0"]);
  expect(list.shown).toMatchObject({ state: "ready", total: 2 });
  expect(list.shown).not.toHaveProperty("cut", true);
});

it("tells where the list of entities was cut, until its next page is asked for", async () => {
  let list = {} as ReturnType<typeof useEntityList>;
  await drawn(() => {
    list = useEntityList("");
    return null;
  });
  const cut = () => list.shown.state === "ready" && !!list.shown.cut;
  expect([cut(), list.more]).toEqual([false, true]);
  await act(async () => list.next());
  expect([cut(), list.settled]).toEqual([true, true]);
  expect(offsets).toEqual(["0", "1"]);
  fails = false;
  let come = () => {};
  held = new Promise((go) => {
    come = go;
  });
  await act(async () => list.next());
  expect(list.shown).toMatchObject({ cut: "again" });
  await act(async () => come());
  expect([cut(), list.more]).toEqual([false, false]);
});

let of: ReturnType<typeof useEntityDetail>;
function Card({ id }: { id: number }) {
  of = useEntityDetail(id);
  return null;
}

it("asks once for the page a relation's other name may be on, where that page fails", async () => {
  // No row is found by its selector, as the name is not on the first page.
  Object.assign(Part.prototype, { querySelector: () => null });
  const place = await drawn(() => createElement(Entities, { onConnect() {} }));
  const click = (is: (p: Part) => boolean) =>
    act(async () => {
      const target = place.find(is);
      if (!target) throw new Error("not there");
      for (const hear of place.listeners) hear({ type: "click", target });
    });
  await click((p) => p.attributes["data-en-tab"] === "relations");
  const relation = (p: Part) => p.attributes["data-en-rel"] === "9";
  await click(relation);
  expect(offsets).toEqual(["0", "1"]);
  expect(place.textContent).toContain("続きの読み込みに失敗しました");
  // Pressed again, it is asked for again.
  await click(relation);
  expect(offsets).toEqual(["0", "1", "1"]);
});

it("says that a part of an entity was cut only where that part is shown", async () => {
  Object.assign(Part.prototype, { querySelector: () => null });
  const place = await drawn(() => createElement(Entities, { onConnect() {} }));
  const open = (tab: string) =>
    act(async () => {
      const target = place.find((p) => p.attributes["data-en-tab"] === tab);
      for (const hear of place.listeners) hear({ type: "click", target });
    });
  const said = () => !!place.find((p) => p.id === "b-ent-part");
  // The last row to be watched is then the last mention.
  await open("relations");
  await open("mentions");
  await act(async () => seen());
  expect(said()).toBe(true);
  await open("relations");
  expect(said()).toBe(false);
  await open("mentions");
  expect(said()).toBe(true);
});

it("tells which part of an entity was cut, and forgets it with the entity", async () => {
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  const draw = (id: number) =>
    act(async () => root.render(createElement(Card, { id })));
  end = () => act(async () => root.unmount());
  await draw(1);
  expect(of.cut).toBe(null);
  await act(async () => of.next("mentions"));
  expect(of.cut).toEqual({ part: "mentions", at: true });
  await draw(2);
  expect(of.cut).toBe(null);
  await act(async () => of.next("mentions"));
  fails = false;
  let come = () => {};
  held = new Promise((go) => {
    come = go;
  });
  await act(async () => of.next("mentions"));
  expect(of.cut).toEqual({ part: "mentions", at: "again" });
  await act(async () => come());
  expect(of.cut).toBe(null);
  expect(of.shown.state === "ready" && of.shown.detail.mentions.length).toBe(2);
});
