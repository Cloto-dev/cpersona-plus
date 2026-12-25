import { describe, expect, it } from "vitest";
import {
  dateTimeStored,
  dayName,
  fmt,
  parseStored,
  whenStored,
  ymdStored,
} from "./format";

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

describe("dayName", () => {
  const names = { today: "T", yesterday: "Y" };
  // Local times: the tests run nine hours ahead of UTC.
  const on = (d: string, now: string) =>
    dayName(new Date(d), new Date(now), names);

  it("changes at midnight, not after 24 hours", () => {
    expect(on("2026-12-25T00:00:00", "2026-12-25T00:00:01")).toBe("T");
    expect(on("2026-12-24T23:59:59", "2026-12-25T00:00:01")).toBe("Y");
    expect(on("2026-12-24T00:00:00", "2026-12-25T23:59:59")).toBe("Y");
    expect(on("2026-12-23T23:59:59", "2026-12-25T00:00:01")).toBe("12-23");
  });

  it("is of the local day, not of the day in UTC", () => {
    expect(on("2026-12-24T15:30:00Z", "2026-12-25T03:00:00Z")).toBe("T");
    expect(on("2026-12-24T14:30:00Z", "2026-12-25T03:00:00Z")).toBe("Y");
  });

  it("has the year only for another year than this", () => {
    expect(on("2026-01-01T12:00:00", "2026-12-25T12:00:00")).toBe("01-01");
    expect(on("2025-12-30T12:00:00", "2026-01-01T12:00:00")).toBe("2025-12-30");
    expect(on("2025-12-31T12:00:00", "2026-01-01T12:00:00")).toBe("Y");
  });
});

it("writes a stored time in full, in local time", () => {
  expect(dateTimeStored("2026-12-24T15:05:00Z")).toBe("2026-12-25 00:05");
  expect(dateTimeStored("sometime")).toBe("sometime");
});
