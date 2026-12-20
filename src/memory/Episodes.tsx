// The episode list: the summaries of past conversations, the latest first, as
// the design prototype lists them. The prototype also showed how many memories
// each conversation left; the store does not link episodes to memories, so that
// goes.
import { AgentMark } from "../agentMark";
import type { EpisodeRow } from "../api";
import { fmt, whenStored } from "../format";
import { episodeTime } from "./episode";
import { Unavailable } from "./Unavailable";
import { usePaged } from "./usePaged";
import "./rows.css";

export function Episodes() {
  const { shown, retry, last } = usePaged<EpisodeRow>("episodes");
  if (shown.state === "loading") return <main />;
  if (shown.state === "failed")
    return <Unavailable error={shown.error} onRetry={retry} />;
  const rows = shown.rows;
  return (
    <main>
      <div>
        <h1>エピソード</h1>
        <p className="sub">{fmt(shown.total)}件</p>
      </div>
      <div className="box" id="el">
        {rows.length ? (
          rows.map((e, i) => (
            <div
              className="lr"
              data-k={`ep-${e.id}`}
              key={e.id}
              ref={i === rows.length - 1 ? last : undefined}
            >
              <div className="tx">{e.snippet}</div>
              <div className="mt">
                <span className="agn">
                  <AgentMark agent={e.agent_id} px={14} />
                  {e.agent_id}
                </span>
                <span>{whenStored(episodeTime(e))}</span>
              </div>
            </div>
          ))
        ) : (
          <div className="lr none">エピソードはまだありません。</div>
        )}
      </div>
    </main>
  );
}
