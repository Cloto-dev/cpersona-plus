// One read of the service for a page: asked for when the page opens, and again on request.
import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiError, apiGet, asApiError } from "./api";

export type Read<T> =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  | { state: "ready"; data: T };

/** What `ask` answers. It is asked again when it becomes another function, and an answer
 * to an earlier one is dropped. */
export function useAnswer<T>(ask: () => Promise<T>): {
  read: Read<T>;
  retry: () => void;
} {
  const [read, setRead] = useState<Read<T>>({ state: "loading" });
  const turn = useRef(0);
  const load = useCallback(() => {
    const t = ++turn.current;
    setRead({ state: "loading" });
    const tell = (r: Read<T>) => {
      if (t === turn.current) setRead(r);
    };
    ask().then(
      (data) => tell({ state: "ready", data }),
      (e) => tell({ state: "failed", error: asApiError(e) }),
    );
  }, [ask]);
  useEffect(() => {
    load();
    return () => {
      turn.current++;
    };
  }, [load]);
  return { read, retry: load };
}

export function useRead<T>(route: string, query: Record<string, string>) {
  const asked = JSON.stringify([route, query]);
  return useAnswer(
    useCallback(() => {
      const [to, what] = JSON.parse(asked);
      return apiGet<T>(to, what);
    }, [asked]),
  );
}
