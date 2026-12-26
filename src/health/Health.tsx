// The store's state: first whether something is wrong with it, with every finding of the
// service's own check, the worst first, and then the facts of the store. Nothing is put
// right from here: records without a vector get one on the process screen.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AgentMark } from "../agentMark";
import type { ApiError } from "../api";
import { Unavailable } from "../memory/Unavailable";
import { again, HelpButton, Nothing } from "../Nothing";
import { inApp } from "../platform";
import { W } from "../words";
import type {
  Health as Checked,
  Facts as FactsKnown,
  HealthBoard,
  Known,
} from "./board";
import {
  type AgentValues,
  agentsOf,
  FIRST_AGENTS,
  findingsOf,
  type Group as GroupData,
  gateText,
  groupsOf,
  type State,
  thresholdText,
  verdictOf,
} from "./data";
import "./health.css";

export function Health({
  known: { health, facts },
  board,
  remote = false,
  onProcess,
}: {
  known: Known;
  board: HealthBoard;
  /** The store is on another computer, where nothing can be put right from here. */
  remote?: boolean;
  /** Opens the process screen. */
  onProcess: () => void;
}) {
  useEffect(() => {
    board.open();
  }, [board]);
  const failure = (error: ApiError, other: string) =>
    error.kind !== "unreachable"
      ? other
      : remote
        ? W.viewing.noAnswer
        : W.health.unreachable;
  // Of a server there is more to say than that both failed: what is to be done about it.
  if (remote && health.state === "failed" && facts.state === "failed")
    return <Unavailable error={facts.error} onRetry={board.open} />;
  // Both ask the same service: when it answers neither, that is one thing to say. What it
  // could not do of each is two.
  const nothing = unanswered(health) && unanswered(facts);
  const state = facts.state === "asking" ? facts.was : null;
  const shown = facts.state === "ready" ? facts.now : state;
  return (
    <main>
      <h1>{W.health.title}</h1>
      {health.state !== "hidden" && (
        <div className="box hl-check">
          {health.state === "failed" ? (
            <Nothing
              line={failure(health.error, W.health.checkFailed)}
              failed
              help={again("b-hl-check", nothing ? board.open : board.check)}
            />
          ) : (
            <Verdict health={health} onCheck={board.check} />
          )}
        </div>
      )}
      {!nothing && (
        <div className="box">
          {shown ? (
            <Facts state={shown} onProcess={remote ? null : onProcess} />
          ) : facts.state === "failed" ? (
            <Nothing
              line={failure(facts.error, W.health.factsFailed)}
              failed
              help={again("b-hl-facts", board.read)}
            />
          ) : (
            <Nothing line={W.health.reading} />
          )}
        </div>
      )}
    </main>
  );
}

const unanswered = (asked: Checked | FactsKnown) =>
  asked.state === "failed" && asked.error.kind === "unreachable";

function Verdict({
  health,
  onCheck,
}: {
  health: Exclude<Checked, { state: "hidden" | "failed" }>;
  onCheck: () => void;
}) {
  const findings = health.state === "ready" ? findingsOf(health.answer) : [];
  const said = (): { icon: Sign; text: string; line?: string } => {
    if (health.state === "checking")
      return { icon: "info", text: W.health.checking };
    if (health.state === "busy")
      return { icon: "info", text: W.health.busy, line: W.health.busyLine };
    const { warn, text } = verdictOf(findings);
    const line = W.health.lastChecked(health.at, new Date());
    return { icon: warn ? "warn" : "ok", text, line };
  };
  const { icon, text, line } = said();
  return (
    <>
      <div className="row hl-verdict">
        <Icon sign={icon} />
        <div className="f1" role="status">
          <div className="t">{text}</div>
          {line && <div className="d">{line}</div>}
        </div>
        <HelpButton
          help={{ id: "b-hl-check", label: W.health.recheck, onPress: onCheck }}
          busy={health.state === "checking"}
        />
      </div>
      {findings.map((f) => (
        <div
          className={`row hl-finding ${f.severity}`}
          key={`${f.severity} ${f.label}`}
        >
          <span className="hl-severity">{W.health.severity[f.severity]}</span>
          <span className="f1">{f.label}</span>
          {f.count !== null && (
            <span className="hl-count">{W.health.count(f.count)}</span>
          )}
        </div>
      ))}
    </>
  );
}

type Sign = "warn" | "ok" | "info";

const SIGNS: Record<Sign, ReactNode> = {
  warn: (
    <>
      <path d="M10 3.2 17.6 16.4H2.4z" />
      <path d="M10 8.4v3.6M10 14.1v.1" />
    </>
  ),
  ok: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="m6.9 10.2 2.2 2.2 4-4.4" />
    </>
  ),
  info: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9.2v4.2M10 6.6v.1" />
    </>
  ),
};

const Icon = ({ sign }: { sign: Sign }) => (
  <svg
    className={`hl-icon ${sign}`}
    aria-hidden="true"
    width="20"
    height="20"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {SIGNS[sign]}
  </svg>
);

function Facts({
  state,
  onProcess,
}: {
  state: State;
  /** Null where the process screen does not have the store. */
  onProcess: (() => void) | null;
}) {
  const agents = agentsOf(state);
  return (
    <>
      {groupsOf(state).map((g) => (
        <Group name={g.name} key={g.name}>
          {g.line ? (
            <div className={g.line.warn ? "d w" : "d"}>{g.line.text}</div>
          ) : (
            <Rows group={g} onProcess={onProcess} />
          )}
        </Group>
      ))}
      {agents.length > 0 && (
        <Group name={W.health.groups.agents}>
          <Agents agents={agents} />
        </Group>
      )}
    </>
  );
}

const Group = (props: { name: string; children: ReactNode }) => (
  <section className="hl-group">
    <h2>{props.name}</h2>
    <div>{props.children}</div>
  </section>
);

function Rows({
  group,
  onProcess,
}: {
  group: GroupData;
  onProcess: (() => void) | null;
}) {
  // One button for all that lack a vector: the process screen makes them all at once.
  // A browser's process screen has no such button.
  const first = inApp ? group.facts.find((f) => f.lacks) : undefined;
  return (
    <>
      {group.facts.map((f) => (
        <div className="hl-fact" key={f.name}>
          <span className="k2">{f.name}</span>
          <span className={f.lacks ? "f1 hl-lacks" : "f1"}>{f.value}</span>
          {f === first && onProcess && (
            <HelpButton
              help={{
                id: "b-hl-process",
                label: W.health.openProcess,
                onPress: onProcess,
              }}
            />
          )}
        </div>
      ))}
    </>
  );
}

function Agents({ agents }: { agents: AgentValues[] }) {
  const [all, setAll] = useState(false);
  // The button that showed the rest is gone, so the keyboard goes on from the first of them.
  const next = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (all) next.current?.focus({ preventScroll: true });
  }, [all]);
  const shown = all ? agents : agents.slice(0, FIRST_AGENTS);
  const rest = agents.length - shown.length;
  const cell = (n: number | null, text: (n: number) => string) =>
    n === null ? (
      <span className="d">{W.health.agents.inherited}</span>
    ) : (
      text(n)
    );
  return (
    <>
      <table className="hl-agents">
        <thead>
          <tr>
            <th>{W.health.agents.agent}</th>
            <th>{W.health.agents.threshold}</th>
            <th>{W.health.agents.gate}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((a, i) => (
            <tr
              key={a.agent}
              ref={i === FIRST_AGENTS ? next : undefined}
              tabIndex={i === FIRST_AGENTS ? -1 : undefined}
              style={i === FIRST_AGENTS ? { outline: "none" } : undefined}
            >
              <td>
                <span className="agn">
                  <AgentMark agent={a.agent} px={14} />
                  <span className="hl-agent">{a.agent}</span>
                </span>
              </td>
              <td>{cell(a.threshold, thresholdText)}</td>
              <td>{cell(a.fused_gate, gateText)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rest > 0 && (
        <HelpButton
          help={{
            id: "b-hl-agents",
            label: W.health.rest(rest),
            onPress: () => setAll(true),
          }}
        />
      )}
    </>
  );
}
