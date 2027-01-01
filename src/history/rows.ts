// What the rows and the page of a write say, apart from how they are drawn.

import { dayName, fmt, hm, parseStored } from "../format";
import { checkName } from "../health/data";
import { W } from "../words";
import {
  EVERY_AGENT,
  type HistoryRow,
  type RecordText,
  type WriteRow,
} from "./data";

/** The writes to one record, which are told by the record's text. */
const ONE_RECORD = new Set([
  "store",
  "update_memory",
  "delete_memory",
  "lock_memory",
  "unlock_memory",
  "archive_episode",
  "delete_episode",
]);

/** An agent's name in a sentence. */
export const agentName = (id: string) =>
  id === EVERY_AGENT ? W.history.everyAgent : id;

/** The amounts above zero in words: 記憶12件、エピソード3件. A key without a word of its
 * own is left out. */
export function amounts(counts: Record<string, number> = {}): string {
  return W.history.list(
    Object.entries(W.history.counted)
      .filter(([k]) => counts[k] > 0)
      .map(([k, say]) => say(counts[k])),
  );
}

const VIA: Record<string, string> = W.history.via;

/** The repairs, some of which name no record and are only counted. */
const REPAIRS = new Set(["check_health", "deep_check"]);

/** How many records were filed or taken out of their folder. `n` counts the folders that
 * were made, renamed or deleted as well. */
const filed = (w: WriteRow) => w.refs.length + (unnamed(w) ?? 0);

/** What a write did, for one that is not told by a record's text. */
function done(w: WriteRow): string {
  const D = W.history.done;
  const d = w.detail;
  const touched = w.n > 0 ? W.history.count(w.n) : "";
  const what = amounts(d.counts) || touched;
  const agent = agentName(w.agent_id);
  switch (w.tool) {
    case "update_profile":
      return D.profile;
    case "declare_associations": {
      const { retracted = 0, ...declared } = d.associations ?? {};
      const added = amounts(declared);
      return !added && retracted ? D.retracted(retracted) : D.declared(added);
    }
    case "organize_folders":
      return filed(w) ? D.filed(filed(w)) : D.folders(amounts(d.ops));
    case "merge_memories": {
      const other = agentName(w.other_agent_id ?? "");
      // The one row a move leaves with the agent the records went from.
      if (d.moved_out) return D.moved(agent, other);
      return d.mode === "move" ? D.moved(other, agent) : D.copied(other, agent);
    }
    case "import_memories":
      return D.imported(what);
    case "export_memories":
      return D.exported(what);
    case "delete_agent_data":
      return w.agent_id === EVERY_AGENT ? D.erasedAll : D.erased(agent);
    case "check_health":
    case "deep_check":
      return D.repaired(w.n);
    case "batch":
      return D.batch(amounts(d.ops));
    default:
      return w.tool;
  }
}

/** A text of the history, and whether it stands for something that is not there. */
export interface Said {
  text: string;
  faint: boolean;
}

export const recordText = (r: RecordText | undefined, ref: string): Said =>
  r?.missing
    ? { text: W.history.deleted, faint: true }
    : { text: r?.text || ref, faint: false };

/** The one line that tells a row: the question, the record as it is now, or what was done. */
export function rowText(r: HistoryRow): Said {
  if (r.kind === "recall")
    return r.query.trim()
      ? { text: r.query, faint: false }
      : { text: W.history.noQuestion, faint: true };
  const ref = theRecord(r);
  return ref
    ? recordText(r.records[ref], ref)
    : { text: done(r), faint: false };
}

/** The start of a text, for a heading: a question can be pages long. */
export const cutTitle = (text: string) =>
  text.length > 72 ? `${text.slice(0, 71)}…` : text;

/** Whether a record in full says no more than the start of it did, whose line breaks the
 * service left out. */
export const sameText = (start: string, full: string) =>
  start.replace(/\s+/g, " ").trim() === full.replace(/\s+/g, " ").trim();

/** The record a write is told by; null when it is told by what was done. */
export const theRecord = (w: WriteRow): string | null =>
  ONE_RECORD.has(w.tool) && w.refs.length === 1 ? w.refs[0] : null;

/** What stands at the end of a write's row: its record, or how many it touched. */
export function writeEnd(w: WriteRow): string {
  const n = w.tool === "organize_folders" ? filed(w) : w.n;
  // A declaration counts what it declared, which its text says already.
  if (w.refs.length === 1 && (n <= 1 || w.tool === "declare_associations"))
    return w.refs[0];
  // An agent has one profile.
  return n > 0 && w.tool !== "update_profile" ? W.history.count(n) : "";
}

/** How long a recall took. */
export const took = (ms: number) => `${fmt(Math.round(ms))} ms`;

/** A row's time of day; the text itself when it is not a time. */
export const timeOf = (at: string) => {
  const d = parseStored(at);
  return d ? hm(d) : at;
};

/** The rows under the days they are of, in the order they came. */
export function byDay(
  rows: HistoryRow[],
  now: Date,
): { day: string; rows: HistoryRow[] }[] {
  const days: { day: string; rows: HistoryRow[] }[] = [];
  for (const row of rows) {
    const at = parseStored(row.at);
    const day = at ? dayName(at, now, W.history) : "";
    const last = days[days.length - 1];
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }
  return days;
}

export interface Fact {
  name: string;
  value: string;
  /** The name is an identifier of the service's, not a word. */
  id?: boolean;
}

/** What can be told of a write beside its record. */
export function facts(w: WriteRow): Fact[] {
  const F = W.history.facts;
  const d = w.detail;
  const list: Fact[] = [{ name: F.via, value: VIA[w.via] ?? w.via }];
  const add = (name: string, value: string | null | undefined | false) => {
    if (value) list.push({ name, value });
  };
  if (d.chars_after !== undefined)
    add(
      F.chars,
      d.chars_before === undefined
        ? fmt(d.chars_after)
        : `${fmt(d.chars_before)} → ${fmt(d.chars_after)}`,
    );
  const locked = (on: boolean) => (on ? W.history.locked : W.history.unlocked);
  // A store sends `was_locked` too when it locks. Only one that was answered by a memory
  // already there changed a lock; a new memory had none before.
  if (
    d.was_locked !== undefined &&
    (w.tool !== "store" || d.result === "skipped")
  )
    add(
      F.lock,
      `${locked(d.was_locked)} → ${locked(w.tool === "lock_memory" || !!d.lock)}`,
    );
  else add(F.lock, d.lock && W.history.lockedToo);
  add(F.folder, d.filed ? W.history.filed : null);
  // What the heading says already is left out of the next three. It does not say what was
  // retracted beside what was declared, nor what was done to the folders beside the records.
  add(
    F.declared,
    (w.tool !== "declare_associations" || !!d.associations?.retracted) &&
      amounts(d.associations),
  );
  add(
    F.counts,
    w.tool !== "import_memories" &&
      w.tool !== "export_memories" &&
      amounts(d.counts),
  );
  add(F.skipped, d.counts?.skipped ? W.history.count(d.counts.skipped) : null);
  if (w.tool === "organize_folders")
    add(F.folderOps, filed(w) > 0 && amounts(d.ops));
  else add(F.ops, w.tool !== "batch" && amounts(d.ops));
  for (const [check, n] of Object.entries(d.checks ?? {}))
    list.push({
      name: checkName(check) ?? check,
      value: W.history.count(n),
      id: checkName(check) === null,
    });
  return list;
}

/** What has to be said of a write so that it is not misread. */
export function notes(w: WriteRow): string[] {
  const list: string[] = [];
  if (w.detail.result === "skipped") list.push(W.history.sameExists);
  if (w.detail.truncated) list.push(W.history.truncated);
  if (w.tool === "update_memory") list.push(W.history.notKept);
  if (w.tool === "delete_memory" || w.tool === "delete_episode")
    list.push(W.history.gone);
  return list;
}

/** How many of the records it touched a write does not name: null when that is not known,
 * 0 when it names them all. */
export function unnamed(w: WriteRow): number | null {
  const dropped = w.detail.refs_dropped;
  if (dropped === true) return null;
  // Whatever a repair counts beyond its references is without one. The `n` of the other
  // writes counts things that are not records, too.
  return REPAIRS.has(w.tool) ? Math.max(0, w.n - w.refs.length) : dropped || 0;
}
