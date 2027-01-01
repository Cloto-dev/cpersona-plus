// What a row that lists a memory or an episode is: a button that opens its page.
import type { ReactNode } from "react";
import { AgentMark } from "../agentMark";
import { whenStored } from "../format";
import { Chevron } from "../icons";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import "./rows.css";

export function OpenRow(props: {
  of: { id: number; agent_id: string; timestamp: string };
  /** The start of its text. */
  text: string;
  /** The id of that text, for what else in the row is about it. */
  textId?: string;
  /** What is said after the agent and the time. */
  children?: ReactNode;
  onOpen: OpenRecord;
}) {
  const { id, agent_id, timestamp } = props.of;
  return (
    <button
      type="button"
      className="or"
      onClick={(e) => {
        // Not each browser gives a button the keyboard at a press, so the row is told.
        const row = e.currentTarget;
        props.onOpen(id, () => row);
      }}
    >
      <span className="tx" id={props.textId}>
        {props.text}
      </span>
      <span className="mt">
        <span className="agn">
          <AgentMark agent={agent_id} px={14} />
          {agent_id}
        </span>
        <span>{whenStored(timestamp)}</span>
        {props.children}
      </span>
      <Chevron to="right" />
    </button>
  );
}
