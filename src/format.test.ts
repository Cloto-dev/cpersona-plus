import { describe, expect, it } from "vitest";
import { fmt, parseStored, whenStored, ymdStored } from "./format";

describe("parseStored", () => {
  it("reads a time without an offset as UTC, as CPersona does", () => {
    expect(parseStored("2026-12-20 16:31:43")?.toISOString()).toBe(
      "2026-12-20T16:31:43.000Z",
    );
    expect(parseStored("2026-12-20T16:31:43")?.toISOString()).toBe(
      "2026-12-20T16:31:43.000Z",
    );
  });

  it("applies an offset in either spelling", () => {
    expect(parseStored("2026-12-21T01:31:43+09:00")?.toISOString()).toBe(
      "2026-12-20T16:31:43.000Z",
    );
    expect(parseStored("2026-12-20T11:31:43-0500")?.toISOString()).toBe(
      "2026-12-20T16:31:43.000Z",
    );
    expect(parseStored("2026-12-20T16:31:43Z")?.toISOString()).toBe(
      "2026-12-20T16:31:43.000Z",
    );
    expect(parseStored("2026-12-20T22:01:43+05:30")?.toISOString()).toBe(
      "2026-12-20T16:31:43.000Z",
    );
  });

  it("keeps milliseconds from any number of fraction digits", () => {
    expect(parseStored("2026-12-20T16:31:43.310049+00:00")?.toISOString()).toBe(
      "2026-12-20T16:31:43.310Z",
    );
    expect(parseStored("2026-12-20T16:31:43.5Z")?.toISOString()).toBe(
      "2026-12-20T16:31:43.500Z",
    );
  });

  it("reads a date alone as its UTC midnight", () => {
    expect(parseStored("2026-09-02")?.toISOString()).toBe(
      "2026-09-02T00:00:00.000Z",
    );
  });

  it("gives null for what is not such a time", () => {
    for (const t of ["", "yesterday", "2026/12/20 16:31", "20261220T163143"]) {
      expect(parseStored(t)).toBeNull();
    }
    expect(parseStored(null)).toBeNull();
  });
});

describe("shown times", () => {
  it("are local and fall back to the stored text", () => {
    // The tests run with TZ=Asia/Tokyo (vitest.config.ts): 16:31 UTC is 01:31 the next day.
    expect(whenStored("2026-12-20T16:31:43Z")).toBe("12-21 01:31");
    expect(ymdStored("2026-12-20 16:31:43")).toBe("2026-12-21");
    expect(whenStored("not a time")).toBe("not a time");
  });
});

describe("fmt", () => {
  it("groups thousands with commas", () => {
    expect(fmt(1284)).toBe("1,284");
    expect(fmt(9)).toBe("9");
  });
});
