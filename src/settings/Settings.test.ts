import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "./Settings";

vi.mock("../platform", () => ({ inApp: true, onMac: true }));

const drawn = (section: "general" | "report" | "about", shown: boolean) =>
  renderToStaticMarkup(
    createElement(Settings, { section, shown, unset: false }),
  );

describe("Settings", () => {
  // A section that stays while the window is closed shows, and lets the user copy,
  // what held before.
  it("has no section while the window is closed", () => {
    for (const [section, title] of [
      ["general", "一般"],
      ["report", "不具合報告"],
      ["about", "このアプリについて"],
    ] as const)
      expect(drawn(section, false)).toBe(`<main><h1>${title}</h1></main>`);
    expect(drawn("report", true)).toContain('id="b-copy"');
    expect(drawn("about", true)).toContain("AGPL-3.0-only");
  });
});
