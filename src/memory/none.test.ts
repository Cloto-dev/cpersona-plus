// The places of the memory screens that have nothing to list.
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet, type Overview as Data } from "../api";
import { Entities } from "../entities/Entities";
import { Profiles } from "../profiles/Profiles";
import { drawRow } from "../settings/testRow";
import { Part } from "../testPage";
import { Overview } from "./Overview";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
vi.mock("../platform", () => ({ inApp: false }));
vi.mock("../agentMark", () => ({
  AgentMark: () => null,
  useDark: () => false,
}));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Object.assign(Part.prototype, { querySelectorAll: () => [] });
});
afterEach(() => {
  Reflect.deleteProperty(Part.prototype, "querySelectorAll");
  vi.unstubAllGlobals();
});

const memory = {
  id: 1,
  agent_id: "a",
  timestamp: "",
  snippet: "a memory",
  recall_count: 0,
};
const data = (recent: Data["recent"]): Data => ({
  db: "",
  counts: { memories: 1, episodes: 0, entities: 0, profiles: 0 },
  span: [null, null],
  agents: [],
  recent,
  recalled: [],
});

it("says in the overview that there is no recent memory, only where there is none", async () => {
  const NONE = "最近の記憶はありません。";
  const drawn = async (recent: Data["recent"]) => {
    const row = await drawRow(() =>
      createElement(Overview, { data: data(recent), onOpen() {} }),
    );
    const text = row.text();
    await row.leave();
    return text;
  };
  expect(await drawn([])).toContain(NONE);
  const some = await drawn([memory]);
  expect(some).toContain("a memory");
  expect(some).not.toContain(NONE);
});

it("says that there is no agent, only where there is none", async () => {
  const NONE = "エージェントはありません";
  const drawn = async (agents: Data["agents"]) => {
    const row = await drawRow(() =>
      createElement(Profiles, { agents, focus: null, onFocusTaken() {} }),
    );
    const text = row.text();
    await row.leave();
    return text;
  };
  expect(await drawn([])).toContain(NONE);
  expect(await drawn([{ id: "a", count: 1, last: "" }])).not.toContain(NONE);
});

it("says that no entity is chosen where none is listed", async () => {
  vi.mocked(apiGet).mockResolvedValue({ total: 1, rows: [] });
  const row = await drawRow(() => createElement(Entities, { onConnect() {} }));
  expect(row.text()).toContain("選択中のエンティティはありません");
  await row.leave();
});
