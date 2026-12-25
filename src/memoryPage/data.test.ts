import { expect, it, vi } from "vitest";
import type { apiGet } from "../api";
import type { GraphLink } from "../graph/data";
import { nearest, readSimilar } from "./data";

vi.mock("../platform", () => ({ inApp: true }));

const line = (s: string, t: string, w: number): GraphLink => ({
  s,
  t,
  kind: "similar",
  w,
});

it("takes the memories a line of likeness joins to this one, the nearest first", () => {
  const links: GraphLink[] = [
    { s: "a:x", t: "m:1", kind: "structure" },
    { s: "m:1", t: "m:9", kind: "declared", w: 1 },
    line("m:1", "m:12", 0.6),
    // Of two others, though one of their ids begins like this one's.
    line("m:12", "m:13", 0.99),
    line("m:3", "m:1", 0.9),
    line("m:1", "m:4", 0.7),
    line("m:1", "m:5", 0.8),
  ];
  expect(nearest(links, 1)).toEqual([3, 5, 4]);
  expect(nearest(links, 12)).toEqual([13, 1]);
  expect(nearest(links, 7)).toEqual([]);
});

/** A service with the memories of `texts`; an id without one is `missing`. */
const service = (texts: Record<string, string>, missing: object) => {
  const asked: unknown[] = [];
  const get = async (route: string, query: Record<string, string>) => {
    asked.push([route, query]);
    if (route === "graph")
      return {
        has_vector: true,
        links: [line("m:1", "m:2", 0.7), line("m:1", "m:3", 0.8)],
      };
    if (!(query.id in texts)) throw missing;
    return { id: +query.id, content: texts[query.id] };
  };
  return { asked, get: get as typeof apiGet };
};

it("reads each of them, and leaves out one that was deleted", async () => {
  const gone = { kind: "http", status: 404, message: "" };
  const { asked, get } = service({ 2: "two" }, gone);
  expect(await readSimilar(get, 1)).toEqual({
    hasVector: true,
    rows: [{ id: 2, content: "two" }],
  });
  expect(asked).toEqual([
    ["graph", { around: "1", hops: "1" }],
    ["memory", { id: "3" }],
    ["memory", { id: "2" }],
  ]);
});

it("fails where one of them could not be read, as there may be more", async () => {
  const broken = { kind: "http", status: 500, message: "" };
  const { get } = service({ 2: "two" }, broken);
  await expect(readSimilar(get, 1)).rejects.toBe(broken);
});
