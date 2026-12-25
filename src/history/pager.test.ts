import { expect, it, vi } from "vitest";
import {
  type HistoryPage,
  type HistoryRow,
  NO_FILTER,
  type RecallRow,
} from "./data";
import { type Listed, pager } from "./pager";

vi.mock("../platform", () => ({ inApp: true }));

const rows = (...ids: number[]) =>
  ids.map((id) => ({ kind: "recall", id }) as RecallRow as HistoryRow);
const page = (ids: number[], next: string | null = null): HistoryPage => ({
  rows: rows(...ids),
  next,
  recording: { recalls: true, writes: true },
  dropped: 0,
});

/** A pager whose requests are answered by hand. */
function started() {
  const asked: {
    query: Record<string, string>;
    answer: (page: Partial<HistoryPage>) => Promise<void>;
    fail: () => Promise<void>;
  }[] = [];
  const told: Listed[] = [];
  const list = pager(
    (query) =>
      new Promise((yes, no) => {
        const settled = () => new Promise<void>((go) => setTimeout(go));
        asked.push({
          query,
          answer: (p) => {
            yes(p);
            return settled();
          },
          fail: () => {
            no({ kind: "http", status: 500, message: "no" });
            return settled();
          },
        });
      }),
    (l) => told.push(l),
  );
  const now = () => told[told.length - 1];
  const ids = () => {
    const l = now();
    return l.state === "ready" ? l.rows.map((r) => r.id) : l.state;
  };
  return { list, asked, now, ids };
}

const about = (q: string) => ({ ...NO_FILTER, q });

it("follows the cursor to the end, one request at a time", async () => {
  const { list, asked, now, ids } = started();
  list.list(NO_FILTER);
  list.more();
  expect(asked).toHaveLength(1);
  await asked[0].answer(page([5, 4], "c1"));
  list.more();
  list.more();
  expect(asked.map((a) => a.query.before)).toEqual([undefined, "c1"]);
  await asked[1].answer(page([4, 3], null));
  expect(ids()).toEqual([5, 4, 3]);
  expect(now()).toMatchObject({ next: null, stuck: false });
  list.more();
  expect(asked).toHaveLength(2);
});

it("drops an answer for an earlier filter, whichever comes last", async () => {
  const { list, asked, ids } = started();
  list.list(about("a"));
  list.list(about("ab"));
  await asked[1].answer(page([2]));
  await asked[0].answer(page([1]));
  expect(ids()).toEqual([2]);
  // Nor does a page of the earlier list land in the next one.
  list.list(about("c"));
  await asked[2].answer(page([9], "c9"));
  list.more();
  list.list(about("d"));
  await asked[3].answer(page([8]));
  expect(ids()).toEqual([9]);
  await asked[4].answer(page([7]));
  expect(ids()).toEqual([7]);
});

it("keeps the rows of the last filter until the next one's come", async () => {
  const { list, asked, now, ids } = started();
  const first = about("a");
  list.list(first);
  expect(now()).toEqual({ state: "loading" });
  await asked[0].answer(page([1]));
  list.list(about("b"));
  expect(ids()).toEqual([1]);
  expect(now()).toMatchObject({ filter: first });
});

it("asks for the next page with the filter the rows answer", async () => {
  const { list, asked } = started();
  list.list(about("a"));
  await asked[0].answer(page([1], "c1"));
  list.more();
  expect(asked[1].query).toMatchObject({ q: "a", before: "c1" });
});

it("keeps the rows when a page fails, and reads it again on request", async () => {
  const { list, asked, now, ids } = started();
  list.list(NO_FILTER);
  await asked[0].answer(page([5], "c1"));
  list.more();
  await asked[1].fail();
  expect(ids()).toEqual([5]);
  expect(now()).toMatchObject({ next: "c1", stuck: true });
  list.more();
  expect(now()).toMatchObject({ stuck: false });
  await asked[2].answer(page([4]));
  expect(asked[2].query.before).toBe("c1");
  expect(ids()).toEqual([5, 4]);
  expect(now()).toMatchObject({ stuck: false });
});

it("numbers each answer, also when two lists end at one cursor", async () => {
  const { list, asked, now } = started();
  const answer = () => (now() as { answer?: number }).answer;
  list.list(about("a"));
  await asked[0].answer(page([5], "c1"));
  const seen = [answer()];
  list.list(about("b"));
  // The end came into view while the other list was read.
  list.more();
  expect(asked).toHaveLength(2);
  expect(answer()).toBe(seen[0]);
  await asked[1].answer(page([5], "c1"));
  seen.push(answer());
  list.more();
  await asked[2].answer(page([4], "c2"));
  seen.push(answer());
  expect(new Set(seen).size).toBe(3);
});

it("keeps saying that writes were lost, and says it when a later page does", async () => {
  const { list, asked, now } = started();
  list.list(NO_FILTER);
  await asked[0].answer({ ...page([5], "c1"), dropped: 2 });
  list.more();
  const { dropped: _, ...silent } = page([4], "c2");
  await asked[1].answer(silent);
  expect(now()).toMatchObject({ dropped: 2 });
  list.more();
  await asked[2].answer({ ...page([3], "c3"), dropped: 5 });
  expect(now()).toMatchObject({ dropped: 5 });
});

it("ends at a cursor that leads to itself", async () => {
  const { list, asked, now } = started();
  list.list(NO_FILTER);
  await asked[0].answer(page([5], "c1"));
  list.more();
  await asked[1].answer(page([], "c1"));
  expect(now()).toMatchObject({ next: null });
});

it("tells a failure and an older service", async () => {
  const { list, asked, now } = started();
  list.list(NO_FILTER);
  await asked[0].fail();
  expect(now()).toMatchObject({ state: "failed", error: { status: 500 } });
  list.list(NO_FILTER);
  expect(now()).toEqual({ state: "loading" });
  await asked[1].answer({ rows: rows(1) });
  expect(now()).toEqual({ state: "old" });
});

it("tells nothing once the screen is left", async () => {
  const { list, asked, now } = started();
  list.list(NO_FILTER);
  list.end();
  await asked[0].answer(page([1]));
  expect(now()).toEqual({ state: "loading" });
});

it("tells whether the user can have recalls recorded, which an older service does not offer", async () => {
  const { list, asked, now } = started();
  const recordings = [
    [{ decided_by: "default", store_choice: null, recalls_kept: 200 }, true],
    [{}, false],
  ] as const;
  for (const [more, choosable] of recordings) {
    list.list(NO_FILTER);
    const recording = { recalls: false, writes: true, ...more };
    await asked[asked.length - 1].answer({ ...page([1]), recording });
    expect(now()).toMatchObject({ recalls: false, choosable });
  }
});
