// The entity screen's data: the names agents declared, as /api/v1/entities lists them
// and /api/v1/entity details one, and the rules the design prototype draws them by.
import type { GraphNode } from "../graph/data";

/** An entity as the list shows it. */
export interface EntityRow {
  id: number;
  name: string;
  agent_id: string;
  project_id: string;
  channel: string;
  declared_by: string;
  created_at: string;
  /** How many records are declared to mention it. */
  mentions: number;
  /** How many relations it is an end of. */
  relations: number;
  aliases: string[];
}

/** What /api/v1/entities answers: one page, the most mentioned first. */
export interface EntityPage {
  total: number;
  rows: EntityRow[];
}

/** What a mention or an end of a relation points at: an entity's name, or the start
 * of a memory or an episode; null text when the record is gone. */
export interface Endpoint {
  kind: string;
  id: number;
  text: string | null;
  missing: boolean;
}

export interface Mention extends Endpoint {
  declared_by: string;
  created_at: string;
}

export interface Relation {
  id: number;
  predicate: string;
  subject: Endpoint;
  object: Endpoint;
  declared_by: string;
  declared_at: string;
}

/** What /api/v1/entity answers: the entity with the newest page of each list. */
export interface EntityDetail
  extends Omit<EntityRow, "mentions" | "relations"> {
  mentions: Mention[];
  mentions_total: number;
  relations: Relation[];
  relations_total: number;
}

/** What /api/v1/entity answers with part=mentions or part=relations. */
export type EntityPart =
  | { mentions: Mention[]; mentions_total: number; offset: number }
  | { relations: Relation[]; relations_total: number; offset: number };

/** What /api/v1/graph?entity= answers, as far as this screen reads it. */
export interface Mentioning {
  nodes: GraphNode[];
}

const count = (n: number) => n.toLocaleString("en-US");
const norm = (s: string) => s.normalize("NFKC").toLowerCase();

/** A text cut into the parts a query marks and those it does not: matched as
 * typed, or after NFKC and case folding, as the prototype marks a name. */
export function markParts(
  text: string,
  query: string,
): { text: string; hit: boolean }[] {
  const t = query.trim();
  if (!t) return [{ text, hit: false }];
  const low = text.toLowerCase();
  let needle = t.toLowerCase();
  let i = low.indexOf(needle);
  if (i < 0) {
    needle = norm(t);
    i = needle ? low.indexOf(needle) : -1;
  }
  if (i < 0) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let pos = 0;
  while (i >= 0) {
    if (i > pos) out.push({ text: text.slice(pos, i), hit: false });
    out.push({ text: text.slice(i, i + needle.length), hit: true });
    pos = i + needle.length;
    i = low.indexOf(needle, pos);
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out;
}

/** A row's aliases after their label, each marked on its own, as one run of parts:
 * neighbouring unmarked text is one part, so it is set as one piece of text. */
export function aliasParts(aliases: string[], query: string) {
  const out: { text: string; hit: boolean }[] = [];
  const push = (p: { text: string; hit: boolean }) => {
    const last = out[out.length - 1];
    if (last && !last.hit && !p.hit) last.text += p.text;
    else out.push({ ...p });
  };
  push({ text: "別名: ", hit: false });
  aliases.forEach((a, i) => {
    if (i) push({ text: ", ", hit: false });
    for (const p of markParts(a, query)) push(p);
  });
  return out;
}

/** Whether an entity answers a query as the store matches one: the query in its
 * name or an alias, letter case aside. */
export function matchesQuery(e: EntityRow, query: string) {
  const t = query.trim().toLowerCase();
  return !t || [e.name, ...e.aliases].some((x) => x.toLowerCase().includes(t));
}

/** A name that reads as a path is set in the monospaced face. */
export const isPath = (name: string) => name.includes("/");

/** The count inside the search field: the matches of all, or all. For a query,
 * `all` is null while the store's own count is unknown: nothing is said then, rather
 * than the matches given for all. */
export function countText(query: string, matched: number, all: number | null) {
  if (!query.trim()) return `${count(matched)} 件`;
  return all === null ? "" : `${count(matched)} / ${count(all)} 件`;
}

/** Who wrote each memory and when, read from the memories that mention an entity. */
export function memoryAuthors(
  mentioning: Mentioning | null,
): Map<number, { agent: string; timestamp: string }> {
  const out = new Map<number, { agent: string; timestamp: string }>();
  for (const n of mentioning?.nodes ?? [])
    if (n.kind === "memory" && n.mem != null)
      out.set(n.mem, { agent: n.agent ?? "", timestamp: n.timestamp ?? "" });
  return out;
}

/** What an end of a relation or a mention is called: its text, or its reference
 * when the record is gone. */
export const endName = (e: Endpoint) => e.text ?? `${e.kind}:${e.id}`;

const isEntity = (e: Endpoint, id: number) =>
  e.kind === "entity" && e.id === id;

/** A relation as the card of entity `self` shows it: which ends are the entity
 * itself, the other end, and what the row says to a screen reader. */
export function relationView(r: Relation, self: number) {
  const subjectSelf = isEntity(r.subject, self);
  const objectSelf = isEntity(r.object, self);
  const other = subjectSelf ? r.object : r.subject;
  /** The other end's id when it is an entity the store still shows: the list can
   * show where it is. A gone or hidden one is told like a memory, not followed. */
  const target = other.kind === "entity" && !other.missing ? other.id : null;
  const said = `${endName(r.subject)} ${r.predicate} ${endName(r.object)}`;
  return {
    subjectSelf,
    objectSelf,
    target,
    label:
      target === null ? said : `${said}。一覧で${endName(other)}の位置を示す`,
  };
}

/** The records shown so far with the next page after them, each once by `key`: a
 * record declared between two pages pushes the rest down, so a page can repeat one. */
export function appendBy<T>(shown: T[], page: T[], key: (r: T) => string) {
  const seen = new Set(shown.map(key));
  return [...shown, ...page.filter((r) => !seen.has(key(r)))];
}

export const mentionKey = (m: Mention) => `${m.kind}:${m.id}`;
export const relationKey = (r: Relation) => String(r.id);
