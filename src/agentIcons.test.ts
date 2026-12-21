import { describe, expect, it } from "vitest";
import {
  type AgentIcon,
  autoFig,
  choiceIcon,
  iconFor,
  iconVersion,
  pictureProblem,
  readIcons,
  validIcon,
  withIcon,
  writeIcons,
} from "./agentIcons";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("validIcon", () => {
  it("takes the five patterns and PNG, JPEG or WebP pictures", () => {
    expect(validIcon({ kind: "fig", fig: "ring" })).toBe(true);
    expect(validIcon({ kind: "img", src: PNG })).toBe(true);
    expect(validIcon({ kind: "img", src: "data:image/webp;base64,AA" })).toBe(
      true,
    );
  });
  it("refuses an unknown pattern, an SVG picture and the automatic mark", () => {
    expect(validIcon({ kind: "fig", fig: "star" })).toBe(false);
    expect(
      validIcon({ kind: "img", src: "data:image/svg+xml;base64,AA" }),
    ).toBe(false);
    expect(validIcon({ kind: "img", src: `x${PNG}` })).toBe(false);
    expect(validIcon({ kind: "auto" })).toBe(false);
    expect(validIcon(null)).toBe(false);
  });
});

describe("readIcons", () => {
  it("keeps the marks it can draw and leaves the rest out", () => {
    const map = readIcons(
      JSON.stringify({
        a: { kind: "fig", fig: "ring" },
        b: { kind: "img", src: PNG },
        c: { kind: "fig", fig: "star" },
        d: "ring",
      }),
    );
    expect([...map.keys()]).toEqual(["a", "b"]);
    expect(iconFor(map, "c")).toEqual({ kind: "auto" });
  });
  it("reads the pattern once called dots as the diamond", () => {
    const map = readIcons(JSON.stringify({ a: { kind: "fig", fig: "dots" } }));
    expect(iconFor(map, "a")).toEqual({ kind: "fig", fig: "diamond" });
  });
  it("keeps nothing from text that is not an object of marks", () => {
    expect(readIcons(null).size).toBe(0);
    expect(readIcons("{not json").size).toBe(0);
    expect(readIcons("[1,2]").size).toBe(0);
    expect(readIcons("null").size).toBe(0);
  });
});

describe("withIcon and writeIcons", () => {
  it("stores a chosen mark and forgets the automatic one", () => {
    const ring: AgentIcon = { kind: "fig", fig: "ring" };
    const one = withIcon(new Map(), "a", ring);
    expect(iconFor(one, "a")).toEqual(ring);
    const none = withIcon(one, "a", { kind: "auto" });
    expect(none.has("a")).toBe(false);
    expect(one.has("a")).toBe(true);
  });
  it("reads back what it wrote, even for an agent named like a property of every object", () => {
    const ring: AgentIcon = { kind: "fig", fig: "ring" };
    const map = withIcon(withIcon(new Map(), "__proto__", ring), "b", {
      kind: "img",
      src: PNG,
    });
    const back = readIcons(writeIcons(map));
    expect(iconFor(back, "__proto__")).toEqual(ring);
    expect(iconFor(back, "b")).toEqual({ kind: "img", src: PNG });
    expect(iconFor(back, "constructor")).toEqual({ kind: "auto" });
  });
});

describe("choiceIcon", () => {
  const cur: AgentIcon = { kind: "img", src: PNG };
  it("names the automatic mark and the patterns", () => {
    expect(choiceIcon("auto", cur)).toEqual({ kind: "auto" });
    expect(choiceIcon("fig:quarters", cur)).toEqual({
      kind: "fig",
      fig: "quarters",
    });
  });
  it("keeps the current mark for anything else", () => {
    expect(choiceIcon("fig:star", cur)).toBe(cur);
    expect(choiceIcon("img", cur)).toBe(cur);
    expect(choiceIcon("", cur)).toBe(cur);
  });
});

describe("iconVersion", () => {
  it("changes with the pattern and with the picture", () => {
    const versions = new Set([
      iconVersion({ kind: "auto" }),
      iconVersion({ kind: "fig", fig: "ring" }),
      iconVersion({ kind: "fig", fig: "diamond" }),
      iconVersion({ kind: "img", src: PNG }),
      iconVersion({ kind: "img", src: `${PNG}AAAA` }),
    ]);
    expect(versions.size).toBe(5);
  });
  it("changes with a picture of the same length", () => {
    expect(iconVersion({ kind: "img", src: `${PNG}AAAA` })).not.toBe(
      iconVersion({ kind: "img", src: `${PNG}BBBB` }),
    );
  });
});

describe("pictureProblem", () => {
  it("refuses other types and pictures over 10 MB", () => {
    expect(pictureProblem({ type: "image/png", size: 10 * 1024 * 1024 })).toBe(
      null,
    );
    expect(pictureProblem({ type: "image/jpeg", size: 1 })).toBe(null);
    expect(pictureProblem({ type: "image/svg+xml", size: 1 })).toBe("type");
    expect(pictureProblem({ type: "image/gif", size: 1 })).toBe("type");
    expect(
      pictureProblem({ type: "image/webp", size: 10 * 1024 * 1024 + 1 }),
    ).toBe("size");
  });
});

describe("autoFig", () => {
  // The expected patterns are what the design prototype's own hash gives for these names.
  it("picks the pattern the design prototype picks for the name", () => {
    expect(autoFig("agent-c")).toBe("stripes");
    expect(autoFig("agent-d")).toBe("crescent");
    expect(autoFig("agent-k")).toBe("ring");
    expect(autoFig("agent-e")).toBe("diamond");
    expect(autoFig("agent-a")).toBe("quarters");
    expect(autoFig("x")).toBe("quarters");
    expect(autoFig("z")).toBe("stripes");
  });
});
