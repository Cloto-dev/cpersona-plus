// What a row that lists a memory is: a button that opens the memory's page.
import type { ReactNode } from "react";
import { AgentMark } from "../agentMark";
import { whenStored } from "../format";
import { Chevron } from "../icons";
import type { OpenMemory } from "../memoryPage/useMemoryPages";
import "./rows.css";

export function OpenRow(props: {
  of: { id: number; agent_id: string; timestamp: string };
  /** The start of the memory. */
  text: string;
  /** What is said after the agent and the time. */
  children?: ReactNode;
  onOpen: OpenMemory;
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
      <span className="tx">{props.text}</span>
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
