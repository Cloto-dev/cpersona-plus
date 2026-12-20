import { describe, expect, it } from "vitest";
import type { EpisodeRow } from "../api";
import { episodeTime } from "./episode";

const episode = (times: Partial<EpisodeRow>): EpisodeRow => ({
  id: 1,
  agent_id: "claude-code",
  project_id: "",
  channel: "",
  start_time: null,
  end_time: null,
  created_at: "2026-12-20 18:00:00",
  resolved: false,
  keywords: "",
  snippet: "",
  ...times,
});

describe("episodeTime", () => {
  it("is when the conversation ended", () => {
    const e = episode({
      start_time: "2026-12-20T09:00:00Z",
      end_time: "2026-12-20T10:00:00Z",
    });
    expect(episodeTime(e)).toBe("2026-12-20T10:00:00Z");
  });

  it("is when it started if its end is not known", () => {
    expect(episodeTime(episode({ start_time: "2026-12-20T09:00:00Z" }))).toBe(
      "2026-12-20T09:00:00Z",
    );
  });

  it("is when it was stored if neither is known", () => {
    expect(episodeTime(episode({}))).toBe("2026-12-20 18:00:00");
  });
});
