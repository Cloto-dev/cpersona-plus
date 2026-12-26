// The profile screen's data: each agent with how many memories it has kept and the
// date of its latest, from the overview's agents (as the design prototype counts
// them from the memories), and the choices of its mark's picker.
import { type AgentIcon, FIG_NAMES, FIGS } from "../agentIcons";
import type { Overview } from "../api";
import { ymdStored } from "../format";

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
      label: "名前から自動設定",
      pressed: cur.kind === "auto",
      shows: null,
    },
    ...FIGS.map((fig) => ({
      value: `fig:${fig}`,
      label: FIG_NAMES[fig],
      pressed: cur.kind === "fig" && cur.fig === fig,
      shows: { kind: "fig", fig } as AgentIcon,
    })),
    {
      value: "img",
      label: cur.kind === "img" ? "画像を変更" : "画像を選択",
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
  if (reason === "type")
    return "この形式の画像は使用できません。PNG・JPEG・WebPの画像を選択してください。";
  if (reason === "size")
    return "画像が大きすぎます。10MB以下の画像を選択してください。";
  return "画像を読み込めませんでした。";
}
