import { describe, expect, it, vi } from "vitest";
import type { ApiError, EpisodeRow, MemoryRow } from "../api";
import { asker, type Held, NOTHING } from "./asker";
import type { Ranking } from "./rank";
import type { Kind } from "./search";

// There is no window here to tell whether the screens run inside the app.
vi.mock("../platform", () => ({ inApp: false }));

const refused = (status: number): ApiError => ({
  kind: "http",
  status,
  message: `answered ${status}`,
});
const UNREACHABLE: ApiError = { kind: "unreachable", message: "no service" };

/** The rows an answer holds stand for it by their ids alone. */
const ranking = <T>(...ids: number[]) => ({
  rows: ids.map((id) => ({ id }) as T),
});

/** An asker whose searches are answered by hand, in any order. `ranks` is what the
 * service says when it is asked whether it ranks searches. */
function searching(ranks: boolean | null = true) {
  const sent: { kind: Kind; query: string }[] = [];
  const answers: {
    give: (...ids: number[]) => void;
    fail: (e: ApiError) => void;
  }[] = [];
  const seen = { held: NOTHING, lost: 0, asked: 0 };
  const send =
    <T>(kind: Kind) =>
    (query: string) => {
      sent.push({ kind, query });
      return new Promise<Ranking<T>>((resolve, reject) => {
        answers.push({
          give: (...ids) => resolve(ranking<T>(...ids)),
          fail: reject,
        });
      });
    };
  const { want } = asker(
    {
      ranks: async () => {
        seen.asked++;
        return ranks;
      },
      memories: send<MemoryRow>("memories"),
      episodes: send<EpisodeRow>("episodes"),
    },
    (held) => {
      seen.held = held;
    },
    () => {
      seen.lost++;
    },
  );
  const settle = () => new Promise((done) => setTimeout(done));
  return {
    want,
    sent,
    seen,
    give: async (search: number, ...ids: number[]) => {
      answers[search].give(...ids);
      await settle();
    },
    fail: async (search: number, e: ApiError) => {
      answers[search].fail(e);
      await settle();
    },
  };
}

/** What is held of a kind: its query, and its rows' ids or its error. */
const of = (held: Held, kind: Kind) => {
  const ranked = held[kind]?.ranked;
  if (!ranked) return null;
  return "error" in ranked
    ? { query: ranked.query, error: ranked.error }
    : { query: ranked.query, ids: ranked.rows.map((r) => r.id) };
};

describe("asker", () => {
  it("sends nothing for an empty query", async () => {
    const s = searching();
    s.want("", "memories");
    s.want("", "episodes");
    expect(s.sent).toEqual([]);
    expect(s.seen.asked).toBe(0);
    expect(s.seen.held).toEqual(NOTHING);
  });

  it("sends a query once, while it is on its way and after it is answered", async () => {
    const s = searching();
    s.want("login", "memories");
    s.want("login", "memories");
    await s.give(0, 3, 1);
    s.want("login", "memories");
    expect(s.sent).toEqual([{ kind: "memories", query: "login" }]);
    expect(of(s.seen.held, "memories")).toEqual({
      query: "login",
      ids: [3, 1],
    });
  });

  it("keeps the last results until the next come, and drops late ones", async () => {
    const s = searching();
    s.want("log", "memories");
    await s.give(0, 1);
    s.want("logi", "memories");
    s.want("login", "memories");
    expect(of(s.seen.held, "memories")).toEqual({ query: "log", ids: [1] });
    await s.give(2, 9);
    await s.give(1, 5);
    expect(of(s.seen.held, "memories")).toEqual({ query: "login", ids: [9] });
  });

  it("drops an answer that comes after its query was given up", async () => {
    const s = searching();
    s.want("log", "memories");
    await s.give(0, 1);
    s.want("login", "memories");
    s.want("log", "memories");
    await s.give(1, 9);
    expect(s.sent).toHaveLength(2);
    expect(of(s.seen.held, "memories")).toEqual({ query: "log", ids: [1] });

    s.want("login", "memories");
    s.want("", "memories");
    await s.give(2, 9);
    expect(s.seen.held).toEqual(NOTHING);
  });

  it("holds both kinds for one query, and neither for the next", async () => {
    const s = searching();
    s.want("login", "memories");
    await s.give(0, 1);
    s.want("login", "episodes");
    await s.give(1, 7);
    s.want("login", "memories");
    expect(s.sent).toHaveLength(2);
    expect(of(s.seen.held, "memories")?.ids).toEqual([1]);
    expect(of(s.seen.held, "episodes")?.ids).toEqual([7]);
    s.want("signin", "episodes");
    expect(s.seen.held.memories).toBeNull();
    expect(of(s.seen.held, "episodes")?.query).toBe("login");
  });

  it("lets an answer come for the screen that was left", async () => {
    const s = searching();
    s.want("login", "memories");
    await s.give(0, 1);
    s.want("login", "episodes");
    s.want("login", "memories");
    await s.give(1, 7);
    expect(of(s.seen.held, "episodes")?.ids).toEqual([7]);
  });

  it("asks for the other kind while one is on its way, and drops that one", async () => {
    const s = searching();
    s.want("login", "memories");
    s.want("login", "episodes");
    expect(s.sent.map((q) => q.kind)).toEqual(["memories", "episodes"]);
    await s.fail(0, refused(409));
    await s.give(1, 7);
    expect(s.sent).toHaveLength(2);
    expect(s.seen.held.memories).toBeNull();
    expect(of(s.seen.held, "episodes")?.ids).toEqual([7]);
  });

  it("asks again once when a search still wanted was replaced", async () => {
    const s = searching();
    s.want("login", "memories");
    await s.fail(0, refused(409));
    expect(s.sent).toHaveLength(2);
    expect(s.seen.held.memories).toBeNull();
    await s.give(1, 4);
    expect(of(s.seen.held, "memories")?.ids).toEqual([4]);
  });

  it("tells a second refusal in a row, and does not ask for ever", async () => {
    const s = searching();
    s.want("login", "memories");
    await s.fail(0, refused(409));
    await s.fail(1, refused(409));
    expect(s.sent).toHaveLength(2);
    expect(of(s.seen.held, "memories")?.error).toEqual(refused(409));
  });

  it("makes nothing of a replaced search no longer wanted", async () => {
    const s = searching();
    s.want("log", "memories");
    s.want("login", "memories");
    await s.fail(0, refused(409));
    expect(s.sent).toHaveLength(2);
    expect(s.seen.held.memories).toBeNull();
    await s.give(1, 4);
    expect(of(s.seen.held, "memories")).toEqual({ query: "login", ids: [4] });
  });

  it("tells a busy or an unreachable service, and asks again when wanted again", async () => {
    for (const error of [refused(429), UNREACHABLE]) {
      const s = searching();
      s.want("login", "memories");
      await s.fail(0, error);
      expect(s.sent).toHaveLength(1);
      expect(of(s.seen.held, "memories")).toEqual({ query: "login", error });
      s.want("login", "memories");
      expect(s.sent).toHaveLength(2);
      expect(s.seen.held.memories).toBeNull();
      await s.give(1, 4);
      expect(of(s.seen.held, "memories")?.ids).toEqual([4]);
      expect(s.seen).toMatchObject({ lost: 0, asked: 0 });
    }
  });

  it("gives the search up when the service does not rank searches", async () => {
    const s = searching(false);
    s.want("login", "memories");
    await s.fail(0, refused(400));
    expect(s.seen.lost).toBe(1);
    expect(s.sent).toHaveLength(1);
    expect(s.seen.held.memories).toBeNull();
  });

  it("tells a query the service refuses though it ranks searches", async () => {
    for (const ranks of [true, null]) {
      const s = searching(ranks);
      s.want("login", "memories");
      await s.fail(0, refused(400));
      expect(s.seen.lost).toBe(0);
      expect(of(s.seen.held, "memories")?.error).toEqual(refused(400));
    }
  });
});
