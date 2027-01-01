import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Target } from "../api";
import type { Remote } from "../remotes/api";
import type { Known } from "../remotes/known";
import { VIEWING } from "../remotes/viewingWords";
import { SourceFrame } from "./Source";

const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);
beforeEach(() => {
  platform.inApp = true;
});

const LOCAL: Target = { kind: "local" };
const AT: Target = { kind: "remote", id: "r_00000001" };
const server = {
  id: "r_00000001",
  label: "home",
  host: "xn--r8jz45g.example",
  host_in_script: "例え.example",
  api: "v1",
  signed_in: "yes",
} as Remote;
const ready = (...list: Remote[]): Known => ({
  state: "ready",
  list,
  unread: [],
});
const drawn = (source: Target, servers: Known) =>
  renderToStaticMarkup(
    createElement(SourceFrame, {
      source,
      servers,
      store: "/s/one.db",
      read: true,
      onManage: () => {},
    }),
  );

it("is there once there is a choice, and only in the app", () => {
  expect(drawn(LOCAL, ready())).toBe("");
  expect(drawn(LOCAL, { state: "loading" })).toBe("");
  expect(drawn(LOCAL, ready(server))).toContain("/s/one.db");
  platform.inApp = false;
  expect(drawn(LOCAL, ready(server))).toBe("");
  expect(drawn(AT, ready(server))).toBe("");
});

it("shows a server's host in both its spellings, and never a path of its computer", () => {
  const html = drawn(AT, ready(server));
  expect(html).toContain("xn--r8jz45g.example 例え.example");
  expect(html).not.toContain("/s/one.db");
  // Before the list is known there is still a way back.
  const unknown = drawn(AT, { state: "loading" });
  expect(unknown).not.toContain("/s/one.db");
  expect(unknown).toContain(
    `<option value="r_00000001" selected="">${VIEWING.server}</option>`,
  );
  expect(unknown).toContain(
    `<option value="">${VIEWING.thisComputer}</option>`,
  );
});
