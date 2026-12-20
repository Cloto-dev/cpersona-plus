import { describe, expect, it } from "vitest";
import type { MemoryPage, MemoryRow } from "../api";
import { drawnMemories, type Network, readTexts } from "./data";

const row = (id: number, recall = 0): MemoryRow => ({
  id,
  agent_id: "a",
  project_id: "",
  channel: "",
  timestamp: "",
  snippet: `text ${id}`,
  recall_count: recall,
  locked: false,
});

/** A memory list of `ids`, newest first, that records which offsets were asked for. */
function list(ids: number[]) {
  const asked: number[] = [];
  const page = async (offset: number, limit: number): Promise<MemoryPage> => {
    asked.push(offset);
    return {
      total: ids.length,
      rows: ids.slice(offset, offset + limit).map((id) => row(id, id % 3)),
    };
  };
  return { page, asked };
}

describe("drawnMemories", () => {
  it("takes the memory points only", () => {
    const network: Network = {
      view: "folder",
      total: 3,
      shown: 2,
      links: [],
      nodes: [
        { id: "a:x", kind: "agent", agent: "x" },
        { id: "m:7", kind: "memory", mem: 7 },
        { id: "e:7", kind: "entity", entity: 7 },
        { id: "m:9", kind: "memory", mem: 9 },
      ],
    };
    expect([...drawnMemories(network)]).toEqual([7, 9]);
  });
});

describe("readTexts", () => {
  it("stops at the page that covers the drawn memories", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => 100 - i);
    const { page, asked } = list(ids);
    const texts = await readTexts(new Set(ids.slice(0, 5)), page, 3);
    expect(asked).toEqual([0, 3]);
    expect(
      Object.keys(texts)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([96, 97, 98, 99, 100]);
    expect(texts[97]).toEqual({ content: "text 97", recall_count: 1 });
  });

  it("stops when the list ends, even if a drawn memory was not in it", async () => {
    const { page, asked } = list([5, 4, 3, 2]);
    const texts = await readTexts(new Set([5, 1]), page, 2);
    expect(asked).toEqual([0, 2]);
    expect(Object.keys(texts)).toEqual(["5"]);
  });

  it("stops at a full last page when the total is reached", async () => {
    const { page, asked } = list([4, 3, 2, 1]);
    await readTexts(new Set([4, 3, 2, 1, 99]), page, 2);
    expect(asked).toEqual([0, 2]);
  });

  it("stops at a short page even when the total says there are more", async () => {
    // Memories deleted while reading: the total is stale, and the list ends early.
    const pages: Record<number, number[]> = { 0: [5, 4], 2: [3] };
    const asked: number[] = [];
    const page = async (offset: number): Promise<MemoryPage> => {
      asked.push(offset);
      if (asked.length > 5) throw new Error("kept asking");
      return { total: 10, rows: (pages[offset] ?? []).map((id) => row(id)) };
    };
    const texts = await readTexts(new Set([5, 4, 3, 99]), page, 2);
    expect(asked).toEqual([0, 2]);
    expect(Object.keys(texts).length).toBe(3);
  });

  it("asks for nothing when nothing is drawn", async () => {
    const { page, asked } = list([1]);
    expect(await readTexts(new Set(), page, 2)).toEqual({});
    expect(asked).toEqual([]);
  });

  it("keeps a row repeated across two pages once", async () => {
    // A memory stored after the first page pushes row 4 to the start of the second. Counted
    // twice, it would look as if every drawn memory had been found before row 1 was read.
    const pages: Record<number, number[]> = { 0: [5, 4], 2: [4, 3], 4: [2, 1] };
    const asked: number[] = [];
    const page = async (offset: number): Promise<MemoryPage> => {
      asked.push(offset);
      return { total: 6, rows: (pages[offset] ?? []).map((id) => row(id)) };
    };
    const texts = await readTexts(new Set([5, 4, 3, 1]), page, 2);
    expect(
      Object.keys(texts)
        .map(Number)
        .sort((x, y) => x - y),
    ).toEqual([1, 3, 4, 5]);
    expect(asked).toEqual([0, 2, 4]);
  });
});
