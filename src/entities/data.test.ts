import { describe, expect, it } from "vitest";
import {
  aliasParts,
  appendBy,
  countText,
  type EntityRow,
  type Mention,
  markParts,
  matchesQuery,
  memoryAuthors,
  mentionKey,
  type Relation,
  relationView,
} from "./data";

const mention = (id: number, text: string | null, kind = "mem"): Mention => ({
  kind,
  id,
  text,
  missing: text === null,
  declared_by: "agent",
  created_at: "2026-12-20T10:00:00Z",
});

const entity = (name: string, aliases: string[] = []): EntityRow => ({
  id: 1,
  name,
  agent_id: "agent-a",
  project_id: "",
  channel: "",
  declared_by: "agent",
  created_at: "2026-12-20T10:00:00Z",
  mentions: 0,
  relations: 0,
  aliases,
});

const end = (kind: string, id: number, text: string | null) => ({
  kind,
  id,
  text,
  missing: text === null,
});
const relation = (
  subject: Relation["subject"],
  object: Relation["object"],
): Relation => ({
  id: 7,
  predicate: "uses",
  subject,
  object,
  declared_by: "agent",
  declared_at: "2026-12-20T10:00:00Z",
});

describe("markParts", () => {
  it("leaves a text whole when there is no query", () => {
    expect(markParts("API", "  ")).toEqual([{ text: "API", hit: false }]);
  });

  it("marks every place the query is, letter case aside", () => {
    expect(markParts("Api and API", "api")).toEqual([
      { text: "Api", hit: true },
      { text: " and ", hit: false },
      { text: "API", hit: true },
    ]);
  });

  it("keeps the text as written in the marked part", () => {
    expect(markParts("docs/Release.md", "release")).toEqual([
      { text: "docs/", hit: false },
      { text: "Release", hit: true },
      { text: ".md", hit: false },
    ]);
  });

  it("marks a full-width query after NFKC folding", () => {
    expect(markParts("API key", "ＡＰＩ")).toEqual([
      { text: "API", hit: true },
      { text: " key", hit: false },
    ]);
  });

  it("marks nothing when the query is not in the text", () => {
    expect(markParts("URL", "header")).toEqual([{ text: "URL", hit: false }]);
  });
});

describe("aliasParts", () => {
  it("sets the label and the unmarked aliases as one text", () => {
    expect(aliasParts(["staging", "stg"], "")).toEqual([
      { text: "別名: staging, stg", hit: false },
    ]);
  });

  it("marks each alias on its own, not across the comma", () => {
    expect(aliasParts(["ab", "cd"], "b, c")).toEqual([
      { text: "別名: ab, cd", hit: false },
    ]);
    expect(aliasParts(["ab", "bc"], "b")).toEqual([
      { text: "別名: a", hit: false },
      { text: "b", hit: true },
      { text: ", ", hit: false },
      { text: "b", hit: true },
      { text: "c", hit: false },
    ]);
  });
});

describe("matchesQuery", () => {
  it("matches the name or an alias, letter case aside", () => {
    expect(matchesQuery(entity("Preview", ["staging"]), "STAG")).toBe(true);
    expect(matchesQuery(entity("Live", ["production"]), "Li")).toBe(true);
  });

  it("folds the letter case of the name and the aliases, not only the query's", () => {
    expect(matchesQuery(entity("Release"), "release")).toBe(true);
    expect(matchesQuery(entity("Live", ["Production DB"]), "db")).toBe(true);
  });

  it("does not match a name that holds neither", () => {
    expect(matchesQuery(entity("Live", ["production"]), "staging")).toBe(false);
  });

  it("matches everything for a blank query", () => {
    expect(matchesQuery(entity("x"), "   ")).toBe(true);
  });
});

describe("countText", () => {
  it("shows the matches of all while a query is typed", () => {
    expect(countText("api", 3, 1041)).toBe("3 / 1,041 件");
  });

  it("shows the answer's total for a blank query", () => {
    expect(countText(" ", 41, null)).toBe("41 件");
  });

  it("says nothing for a query while the store's count is unknown", () => {
    expect(countText("api", 3, null)).toBe("");
  });
});

describe("memoryAuthors", () => {
  it("reads who wrote each memory and when, and nothing else", () => {
    const authors = memoryAuthors({
      nodes: [
        { id: "a:agent-b", kind: "agent", agent: "agent-b" },
        {
          id: "m:5",
          kind: "memory",
          mem: 5,
          agent: "agent-b",
          timestamp: "2026-12-01T00:00:00Z",
        },
        { id: "e:3", kind: "entity", entity: 3 },
        // Another kind of node that carries a memory's id is not that memory.
        {
          id: "e:6",
          kind: "entity",
          mem: 6,
          agent: "agent-c",
          timestamp: "2026-12-02T00:00:00Z",
        },
      ],
    });
    expect([...authors]).toEqual([
      [5, { agent: "agent-b", timestamp: "2026-12-01T00:00:00Z" }],
    ]);
  });

  it("is empty when the memories could not be read", () => {
    expect(memoryAuthors(null).size).toBe(0);
  });
});

describe("relationView", () => {
  it("points at the object when the entity is the subject", () => {
    const v = relationView(
      relation(end("entity", 1, "Login"), end("entity", 2, "Password")),
      1,
    );
    expect(v).toEqual({
      subjectSelf: true,
      objectSelf: false,
      target: 2,
      label: "Login uses Password。一覧でPasswordの位置を示す",
    });
  });

  it("points at the subject when the entity is the object", () => {
    const v = relationView(
      relation(end("entity", 1, "Login"), end("entity", 2, "Password")),
      2,
    );
    expect([v.subjectSelf, v.objectSelf, v.target]).toEqual([false, true, 1]);
  });

  it("does not take a memory with the entity's id for the entity", () => {
    const v = relationView(
      relation(end("mem", 1, "A memory"), end("entity", 1, "Login")),
      1,
    );
    expect([v.subjectSelf, v.objectSelf]).toEqual([false, true]);
    expect(v.target).toBeNull();
    expect(v.label).toBe("A memory uses Login");
  });
});

describe("relationView of an end the store no longer shows", () => {
  it("tells a gone entity by its reference and does not point at it", () => {
    const v = relationView(
      relation(end("entity", 1, "Login"), end("entity", 12, null)),
      1,
    );
    expect(v.target).toBeNull();
    expect(v.label).toBe("Login uses entity:12");
  });
});

describe("appendBy", () => {
  it("adds the next page, each record once by its key", () => {
    const shown = [mention(3, "c"), mention(2, "b")];
    const page = [mention(2, "again"), mention(2, "ep", "ep"), mention(1, "a")];
    const rows = appendBy(shown, page, mentionKey);
    expect(rows.map((m) => [m.kind, m.id])).toEqual([
      ["mem", 3],
      ["mem", 2],
      ["ep", 2],
      ["mem", 1],
    ]);
    expect(rows[1].text).toBe("b");
  });
});
