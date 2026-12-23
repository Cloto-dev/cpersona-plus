import { describe, expect, it, vi } from "vitest";
import type { ApiError } from "../api";
import { serviceRanker } from "./ranker";

// There is no window here to tell whether the screens run inside the app.
vi.mock("../platform", () => ({ inApp: false }));

const refused = (status: number): ApiError => ({
  kind: "http",
  status,
  message: `answered ${status}`,
});
const UNREACHABLE: ApiError = { kind: "unreachable", message: "no service" };
const RANKED = { total: 0, rows: [], vector: null };

/** A service in place of the real one: what it says of itself and of a search, each
 * an answer or the error it fails with. */
function service(says: { instance: object; search: object }) {
  const asked: { route: string; query: Record<string, string> }[] = [];
  const ranker = serviceRanker(
    async <T>(route: string, query: Record<string, string> = {}) => {
      asked.push({ route, query });
      const answer = route === "instance" ? says.instance : says.search;
      if ("kind" in answer) throw answer;
      return answer as T;
    },
  );
  const searches = () => asked.filter((a) => a.route === "search").length;
  return { ranker, asked, searches, says };
}
const running = (pid: number) => ({ key: "k", version: "2.7.0b1", pid });

describe("serviceRanker", () => {
  it("asks for recall's order, one page of it", async () => {
    const s = service({ instance: running(1), search: RANKED });
    await s.ranker.memories("a & b");
    await s.ranker.episodes("dates");
    expect(s.asked).toEqual([
      {
        route: "search",
        query: { sort: "relevance", kind: "memories", q: "a & b", limit: "50" },
      },
      {
        route: "search",
        query: { sort: "relevance", kind: "episodes", q: "dates", limit: "50" },
      },
    ]);
  });

  it("tells a service that knows the order from one that does not", async () => {
    const answers: [object, boolean][] = [
      [RANKED, true],
      [refused(400), false],
      [refused(404), false],
    ];
    for (const [search, ranks] of answers) {
      const s = service({ instance: running(1), search });
      expect(await s.ranker.ranks()).toBe(ranks);
      // The question runs no recall: it asks for no text.
      expect(s.asked[1].query).toMatchObject({ sort: "relevance", q: "" });
    }
  });

  it("asks one service once, and the next one again", async () => {
    const s = service({ instance: running(1), search: refused(400) });
    await Promise.all([s.ranker.ranks(), s.ranker.ranks()]);
    expect(await s.ranker.ranks()).toBe(false);
    expect(s.searches()).toBe(1);
    s.says.instance = running(2);
    s.says.search = RANKED;
    expect(await s.ranker.ranks()).toBe(true);
    expect(s.searches()).toBe(2);
  });

  it("does not learn from a service that is busy, stopping or away", async () => {
    for (const error of [refused(429), refused(503), UNREACHABLE]) {
      const s = service({ instance: running(1), search: error });
      expect(await s.ranker.ranks()).toBeNull();
      s.says.search = RANKED;
      expect(await s.ranker.ranks()).toBe(true);
    }
    const s = service({ instance: UNREACHABLE, search: RANKED });
    expect(await s.ranker.ranks()).toBeNull();
    expect(s.searches()).toBe(0);
  });

  it("asks each time a server that does not say which one it is", async () => {
    const s = service({ instance: refused(404), search: refused(400) });
    expect(await s.ranker.ranks()).toBe(false);
    s.says.search = RANKED;
    expect(await s.ranker.ranks()).toBe(true);
  });
});
