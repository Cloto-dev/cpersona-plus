// The entity screen's two reads: the list, a page at a time for the query typed, and
// the chosen entity, with its mentions and relations a page at a time.
import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiError, asApiError } from "../api";
import { appendPage } from "../memory/paging";
import { PAGE } from "../memory/usePaged";
import type { CutAt } from "../Nothing";
import { readShown } from "../source";
import {
  appendBy,
  type EntityDetail,
  type EntityPage,
  type EntityPart,
  type EntityRow,
  type Mentioning,
  mentionKey,
  relationKey,
} from "./data";

export type ListState =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  | {
      state: "ready";
      total: number;
      rows: EntityRow[];
      query: string;
      /** The page after these could not be read. */
      cut?: CutAt;
    };

const listQuery = (q: string, offset: number) => {
  const query: Record<string, string> = {
    limit: String(PAGE),
    offset: String(offset),
  };
  if (q.trim()) query.q = q.trim();
  return query;
};

/** The list for query `q`. The rows of the last query stay shown while the next one
 * is asked for, as the prototype's list follows the text typed without a blank. */
export function useEntityList(q: string) {
  const [shown, setShown] = useState<ListState>({ state: "loading" });
  // How many entities the store holds, for the count beside a query's matches.
  const [all, setAll] = useState<number | null>(null);
  // One request at a time; a page that comes back for an earlier query is dropped.
  const asking = useRef(false);
  const generation = useRef(0);

  const first = useCallback((query: string, blank: boolean) => {
    const g = ++generation.current;
    asking.current = true;
    if (blank) setShown({ state: "loading" });
    readShown<EntityPage>("entities", listQuery(query, 0)).then(
      (page) => {
        if (g !== generation.current) return;
        asking.current = false;
        if (!query.trim()) setAll(page.total);
        setShown({
          state: "ready",
          total: page.total,
          rows: page.rows,
          query,
        });
      },
      (e) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown({ state: "failed", error: asApiError(e) });
      },
    );
  }, []);

  const loaded = useRef(false);
  useEffect(() => {
    first(q, !loaded.current);
    loaded.current = true;
  }, [q, first]);

  // A query kept from an earlier visit: the store's count is asked for on its own.
  const known = all !== null;
  useEffect(() => {
    if (known || !q.trim()) return;
    readShown<EntityPage>("entities", { limit: "1", offset: "0" }).then(
      (page) => setAll(page.total),
      () => {},
    );
  }, [known, q]);

  const next = useCallback(() => {
    if (asking.current || shown.state !== "ready") return;
    if (shown.rows.length >= shown.total) return;
    const g = generation.current;
    asking.current = true;
    setShown((s) =>
      s.state === "ready" && s.cut ? { ...s, cut: "again" } : s,
    );
    readShown<EntityPage>("entities", listQuery(q, shown.rows.length)).then(
      (page) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown((s) =>
          s.state === "ready"
            ? {
                ...s,
                total: page.total,
                rows: appendPage(s.rows, page.rows),
                cut: false,
              }
            : s,
        );
      },
      () => {
        // The rows already shown stay; scrolling back to the end asks again.
        if (g !== generation.current) return;
        asking.current = false;
        setShown((s) => (s.state === "ready" ? { ...s, cut: true } : s));
      },
    );
  }, [q, shown]);

  const retry = useCallback(() => first(q, true), [first, q]);
  const more = shown.state === "ready" && shown.rows.length < shown.total;
  /** The rows answer the query typed, and no page is being asked for. */
  const settled =
    shown.state === "ready" && shown.query === q && !asking.current;
  return { shown, all, next, more, settled, retry };
}

export type DetailState =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  | { state: "ready"; detail: EntityDetail };

/** One entity in full, and the memories that mention it, for who wrote each and
 * when. The card is drawn as soon as the entity comes: the second read is slower
 * (the store places the memories it answers with) and only adds those, so it is
 * waited for on its own, and when it fails the card stays without them. */
export function useEntityDetail(id: number | null) {
  const [shown, setShown] = useState<DetailState>({ state: "loading" });
  const [mentioning, setMentioning] = useState<Mentioning | null>(null);
  // The part whose next page could not be read, and how that stands.
  const [cut, setCut] = useState<{
    part: "mentions" | "relations";
    at: CutAt;
  } | null>(null);
  const asking = useRef(false);
  const generation = useRef(0);

  const load = useCallback(() => {
    const g = ++generation.current;
    setShown({ state: "loading" });
    setMentioning(null);
    setCut(null);
    if (id === null) return;
    asking.current = false;
    readShown<EntityDetail>("entity", { id: String(id) }).then(
      (detail) => {
        if (g === generation.current) setShown({ state: "ready", detail });
      },
      (e) => {
        if (g === generation.current)
          setShown({ state: "failed", error: asApiError(e) });
      },
    );
    readShown<Mentioning>("graph", { entity: String(id) }).then(
      (m) => {
        if (g === generation.current) setMentioning(m);
      },
      () => {},
    );
  }, [id]);
  useEffect(load, [load]);

  const next = useCallback(
    (part: "mentions" | "relations") => {
      if (asking.current || shown.state !== "ready" || id === null) return;
      const d = shown.detail;
      const have = part === "mentions" ? d.mentions.length : d.relations.length;
      const total = part === "mentions" ? d.mentions_total : d.relations_total;
      if (have >= total) return;
      const g = generation.current;
      asking.current = true;
      setCut((c) => (c?.part === part ? { part, at: "again" } : null));
      readShown<EntityPart>("entity", {
        id: String(id),
        part,
        offset: String(have),
      }).then(
        (page) => {
          if (g !== generation.current) return;
          asking.current = false;
          setCut(null);
          setShown((s) => {
            if (s.state !== "ready") return s;
            const d = s.detail;
            const detail =
              "mentions" in page
                ? {
                    ...d,
                    mentions: appendBy(d.mentions, page.mentions, mentionKey),
                    mentions_total: page.mentions_total,
                  }
                : {
                    ...d,
                    relations: appendBy(
                      d.relations,
                      page.relations,
                      relationKey,
                    ),
                    relations_total: page.relations_total,
                  };
            return { ...s, detail };
          });
        },
        () => {
          if (g !== generation.current) return;
          asking.current = false;
          setCut({ part, at: true });
        },
      );
    },
    [id, shown],
  );

  return { shown, mentioning, cut, next, retry: load };
}
