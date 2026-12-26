import { expect, it } from "vitest";
import { VIEWING } from "../remotes/viewingWords";
import { saidBy, serverVectors } from "./serverVectors";
import { vectorsRow } from "./vectors";

/** What a server says of its embeddings, as CPersona has it (`told` in vectors/tests.rs). */
const told = (mode: string, state: string, fill: string, remaining = 20) => ({
  mode,
  state,
  model: "bge-m3-int8",
  remote: true,
  repair_busy: false,
  backfill: {
    ...{ state: fill, scope: "null", done: 10, total: 30, remaining },
    ...{ cursor: null, failed: 2, last_error: "at /srv/x", updated_at: null },
  },
});
const counts = (fill: string, server_ok = true, remaining = 20) => ({
  kind: "counts",
  repairing: false,
  fill,
  server_ok,
  done: 10,
  total: 30,
  remaining,
  failed: 2,
});

it.each([
  ["http", "in_use", "idle", counts("idle")],
  ["http", "idle", "queued", counts("queued")],
  ["local", "starting", "running", counts("running")],
  ["http", "unknown", "disabled", counts("disabled")],
  ["http", "unknown", "paused_backend", counts("paused_backend", false)],
  ["http", "in_use", "paused_backend", counts("paused_backend")],
  ["http", "unreachable", "idle", counts("idle", false)],
  ["local", "held", "paused_backend", { kind: "held" }],
  ["none", "starting", "disabled", { kind: "later" }],
  ["none", "not_set_up", "disabled", { kind: "not_set_up" }],
  ["local", "not_set_up", "disabled", { kind: "not_set_up" }],
  ["none", "off", "disabled", { kind: "off" }],
  ["http", "off", "disabled", { kind: "off" }],
])("reads %s, %s, %s as the app's process does", (mode, state, fill, said) => {
  expect(saidBy({ vectors: told(mode, state, fill) })).toEqual(said);
});

it("tells a server that says nothing of them from one that cannot be read", () => {
  for (const state of [null, "no", {}, { memories: {} }])
    expect(saidBy(state)).toEqual({ kind: "silent" });
  expect(serverVectors({ memories: {} })).toBeNull();
  const vectors = told("http", "in_use", "idle");
  const { backfill } = vectors;
  for (const wrong of [
    null,
    { ...vectors, mode: 1 },
    { ...vectors, repair_busy: null },
    { ...vectors, backfill: null },
    { ...vectors, backfill: { ...backfill, state: "newer" } },
    { ...vectors, backfill: { ...backfill, remaining: "20" } },
  ])
    expect(saidBy({ vectors: wrong })).toEqual({ kind: "unreadable" });
});

it("shows them as those of a store here, with nothing to press and no tag", () => {
  const vectors = told("http", "in_use", "idle", 1200);
  const row = serverVectors({ vectors });
  const here = vectorsRow({
    said: saidBy({ vectors }),
    known: true,
    model: "bge-m3-int8",
    press: null,
  });
  expect(here?.main).toBe("add");
  expect(row).toEqual({ ...here, main: null });
  expect([row?.name, row?.tag]).toEqual(["bge-m3 (int8)", undefined]);
  expect(row?.line).toContain("1,200件");
});

it("says of a server only what it told", () => {
  const row = (mode: string, state: string) =>
    serverVectors({
      vectors: { ...told(mode, state, "disabled"), model: null },
    });
  // Whether the model or the embedding server is missing there is not known.
  expect(row("none", "not_set_up")).toMatchObject({
    line: VIEWING.noEmbeddings,
    warn: true,
    main: null,
  });
  // It is not asked again, so this is no failure.
  expect(row("none", "starting")).toMatchObject({
    mark: "starting",
    line: VIEWING.startingEmbeddings,
    warn: false,
  });
});
