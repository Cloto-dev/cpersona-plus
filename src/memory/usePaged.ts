// A list the store answers a page at a time (/api/v1/<route> with limit and
// offset, answering {total, rows}), newest first. The first page is asked for
// when the list opens, and the next one when its last row comes into view.
import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiError, asApiError } from "../api";
import type { CutAt } from "../Nothing";
import { readShown } from "../source";
import { appendPage, renewRows } from "./paging";

/** How many rows one request asks for. */
export const PAGE = 50;

export type Paged<T> =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  | {
      state: "ready";
      total: number;
      rows: T[];
      /** The page after these could not be read. */
      cut?: CutAt;
    };

interface Page<T> {
  total: number;
  rows: T[];
}

export function usePaged<T extends { id: number }>(route: string) {
  const [shown, setShown] = useState<Paged<T>>({ state: "loading" });
  const [renewing, setRenewing] = useState(false);
  // One request at a time; a page that comes back for an earlier load is dropped.
  const asking = useRef(false);
  const generation = useRef(0);

  const first = useCallback(() => {
    const g = ++generation.current;
    asking.current = true;
    setRenewing(false);
    setShown({ state: "loading" });
    readShown<Page<T>>(route, { limit: String(PAGE), offset: "0" }).then(
      (page) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown({ state: "ready", total: page.total, rows: page.rows });
      },
      (e) => {
        if (g !== generation.current) return;
        asking.current = false;
        setShown({ state: "failed", error: asApiError(e) });
      },
    );
  }, [route]);
  useEffect(first, [first]);

  /** Reads the first page again and keeps what is shown meanwhile, also where that fails. */
  const renew = useCallback(() => {
    const g = ++generation.current;
    asking.current = true;
    setRenewing(true);
    const done = (change: (s: Paged<T>) => Paged<T>) => {
      if (g !== generation.current) return;
      asking.current = false;
      setRenewing(false);
      setShown(change);
    };
    readShown<Page<T>>(route, { limit: String(PAGE), offset: "0" }).then(
      ({ total, rows }) =>
        done((s) => ({
          state: "ready",
          total,
          rows: s.state === "ready" ? renewRows(s.rows, rows) : rows,
        })),
      (e) =>
        done((s) =>
          s.state === "loading" ? { state: "failed", error: asApiError(e) } : s,
        ),
    );
  }, [route]);

  const next = useCallback(
    (from: number) => {
      if (asking.current) return;
      const g = generation.current;
      asking.current = true;
      setShown((s) =>
        s.state === "ready" && s.cut ? { ...s, cut: "again" } : s,
      );
      readShown<Page<T>>(route, {
        limit: String(PAGE),
        offset: String(from),
      }).then(
        (page) => {
          if (g !== generation.current) return;
          asking.current = false;
          setShown((s) =>
            s.state === "ready"
              ? {
                  state: "ready",
                  total: page.total,
                  rows: appendPage(s.rows, page.rows),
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
    },
    [route],
  );

  const count = shown.state === "ready" ? shown.rows.length : 0;
  const more = shown.state === "ready" && count < shown.total;
  const observer = useRef<IntersectionObserver | null>(null);
  /** The ref for the last row: asks for the next page when it comes into view. */
  const last = useCallback(
    (el: HTMLDivElement | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!el || !more) return;
      observer.current = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) next(count);
      });
      observer.current.observe(el);
    },
    [more, count, next],
  );
  useEffect(() => () => observer.current?.disconnect(), []);

  return {
    shown,
    retry: first,
    last,
    more: () => next(count),
    renew,
    renewing,
  };
}
