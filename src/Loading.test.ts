import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

import { Loading } from "./Loading";

it("names the screen, and tells what is being read", () => {
  const drawn = renderToStaticMarkup(
    createElement(Loading, { title: "記憶", what: "記憶を読み込み中…" }),
  );
  expect(drawn).toContain("<h1>記憶</h1>");
  expect(drawn).toMatch(/role="status">記憶を読み込み中…</);
  expect(drawn).toContain('aria-busy="true"');
});
