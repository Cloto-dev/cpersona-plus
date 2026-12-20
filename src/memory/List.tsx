// 記憶 → 一覧: every memory, newest first, as the design prototype lists them. The
// store answers a page at a time; the next page is asked for when the last row
// comes into view.
import { useCallback, useEffect, useRef, useState } from "react";
import { AgentMark } from "../agentMark";
import {
  type ApiError,
  apiGet,
  asApiError,
  type MemoryPage,
  type MemoryRow,
} from "../api";
import { fmt, whenStored } from "../format";
import { appendPage } from "./paging";
import { Unavailable } from "./Unavailable";
import "./rows.css";

/** How many memories one request asks for. */
export const PAGE = 50;

type Shown =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  | { state: "ready"; total: number; rows: MemoryRow[] };

export function List() {
  const [shown, setShown] = useState<Shown>({ state: "loading" });
  // One request at a time; a page that comes back for an earlier load is dropped.
  const asking = useRef(false);
  const generation = useRef(0);

  const first = useCallback(() => {
    const g = ++generation.current;
    asking.current = true;
    setShown({ state: "loading" });
    apiGet<MemoryPage>("memories", { limit: String(PAGE), offset: "0" }).then(
      (page) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown({ state: "ready", total: page.total, rows: page.rows });
      },
      (e) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown({ state: "failed", error: asApiError(e) });
      },
    );
  }, []);
  useEffect(first, [first]);

  const next = useCallback((from: number) => {
    if (asking.current) return;
    const g = generation.current;
    asking.current = true;
    apiGet<MemoryPage>("memories", {
      limit: String(PAGE),
      offset: String(from),
    }).then(
      (page) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown((s) =>
          s.state === "ready"
            ? {
                state: "ready",
                total: page.total,
                rows: appendPage(s.rows, page.rows),
              }
            : s,
        );
      },
      () => {
        // The rows already shown stay; scrolling back to the end asks again.
        if (g === generation.current) asking.current = false;
      },
    );
  }, []);

  const rows = shown.state === "ready" ? shown.rows : [];
  const more = shown.state === "ready" && rows.length < shown.total;
  const observer = useRef<IntersectionObserver | null>(null);
  const last = useCallback(
    (el: HTMLDivElement | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!el || !more) return;
      const from = rows.length;
      observer.current = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) next(from);
      });
      observer.current.observe(el);
    },
    [more, rows.length, next],
  );
  useEffect(() => () => observer.current?.disconnect(), []);

  if (shown.state === "loading") return <main />;
  if (shown.state === "failed")
    return <Unavailable error={shown.error} onRetry={first} />;
  return (
    <main>
      <div>
        <h1>記憶</h1>
        <p className="sub">
          <span data-b="n">{fmt(shown.total)}</span>件
        </p>
      </div>
      <div className="box" id="ml">
        {rows.length ? (
          rows.map((r, i) => (
            <div
              className="lr"
              data-k={`rl-${r.id}`}
              key={r.id}
              ref={i === rows.length - 1 ? last : undefined}
            >
              <div className="tx">{r.snippet}</div>
              <div className="mt">
                <span className="agn">
                  <AgentMark agent={r.agent_id} px={14} />
                  {r.agent_id}
                </span>
                <span>{whenStored(r.timestamp)}</span>
                <span>想起回数: {r.recall_count}</span>
              </div>
            </div>
          ))
        ) : (
          <div className="lr none">記憶はまだありません。</div>
        )}
      </div>
    </main>
  );
}
