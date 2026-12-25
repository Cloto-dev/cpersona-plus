// One read of the service for a page: asked for when the page opens, and again on request.
import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiError, apiGet, asApiError } from "../api";

export type Read<T> =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  | { state: "ready"; data: T };

export function useRead<T>(
  route: string,
  query: Record<string, string>,
): { read: Read<T>; retry: () => void } {
  const [read, setRead] = useState<Read<T>>({ state: "loading" });
  const turn = useRef(0);
  const asked = JSON.stringify([route, query]);
  const load = useCallback(() => {
    const [to, what] = JSON.parse(asked);
    const t = ++turn.current;
    setRead({ state: "loading" });
    const tell = (r: Read<T>) => {
      if (t === turn.current) setRead(r);
    };
    apiGet<T>(to, what).then(
      (data) => tell({ state: "ready", data }),
      (e) => tell({ state: "failed", error: asApiError(e) }),
    );
  }, [asked]);
  useEffect(() => {
    load();
    return () => {
      turn.current++;
    };
  }, [load]);
  return { read, retry: load };
}
