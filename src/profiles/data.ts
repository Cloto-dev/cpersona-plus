// The profile screen's data: each agent with how many memories it has kept and the
// date of its latest, from the overview's agents (as the design prototype counts
// them from the memories), and the choices of its mark's picker.
import { type AgentIcon, FIGS } from "../agentIcons";
import type { Overview } from "../api";
import { ymdStored } from "../format";
import { W } from "../words";

export interface ProfileRow {
  agent: string;
  count: number;
  /** The date of the agent's latest memory, in local time; null when the store
   * gave none (the row then leaves the date out, as the graph view's card does). */
  latest: string | null;
}

/** The rows in the overview's order: the most memories first. */
export function profileRows(agents: Overview["agents"]): ProfileRow[] {
  return agents.map((a) => {
    // The store's column cannot be null, but the answer is read as it comes.
    const last: string | null | undefined = a.last;
    return {
      agent: a.id,
      count: a.count,
      latest: last?.trim() ? ymdStored(last) : null,
    };
  });
}

export interface IconChoice {
  /** What the choice sets: "auto", "fig:<pattern>" or "img". */
  value: string;
  label: string;
  pressed: boolean;
  /** The mark the choice shows: a pattern, the picture in use, or none (the picture sign). */
  shows: AgentIcon | null;
}

/** The picker's choices, `cur` being the mark in use: automatic, the five patterns, a picture. */
export function iconChoices(cur: AgentIcon): IconChoice[] {
  return [
    {
      value: "auto",
      label: W.profiles.autoMeans,
      pressed: cur.kind === "auto",
      shows: null,
    },
    ...FIGS.map((fig) => ({
      value: `fig:${fig}`,
      label: W.profiles.figs[fig],
      pressed: cur.kind === "fig" && cur.fig === fig,
      shows: { kind: "fig", fig } as AgentIcon,
    })),
    {
      value: "img",
      label:
        cur.kind === "img"
          ? W.profiles.changePicture
          : W.profiles.choosePicture,
      pressed: cur.kind === "img",
      shows: cur.kind === "img" ? cur : null,
    },
  ];
}

/** What each agent's picker says (the error its last picture gave), by agent. */
export type Notes = ReadonlyMap<string, string>;

// Agent ids are free text, so the notes are a Map: a plain object would answer
// "__proto__" or "constructor" with what every object inherits.
export function noteOf(notes: Notes, agent: string): string {
  return notes.get(agent) ?? "";
}

export function withNote(notes: Notes, agent: string, msg: string): Notes {
  return new Map(notes).set(agent, msg);
}

/** What the picker says when a picture cannot be put in. */
export function pictureError(reason: string): string {
  const { refused } = W.profiles;
  if (reason === "type") return refused.type;
  if (reason === "size") return refused.size;
  return refused.unreadable;
}
