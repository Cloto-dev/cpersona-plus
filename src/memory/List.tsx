// The memory list: every memory, newest first, as the design prototype lists them.
import { AgentMark } from "../agentMark";
import type { MemoryRow } from "../api";
import { fmt, whenStored } from "../format";
import { Unavailable } from "./Unavailable";
import { usePaged } from "./usePaged";
import "./rows.css";

export function List() {
  const { shown, retry, last } = usePaged<MemoryRow>("memories");
  if (shown.state === "loading") return <main />;
  if (shown.state === "failed")
    return <Unavailable error={shown.error} onRetry={retry} />;
  const rows = shown.rows;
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
