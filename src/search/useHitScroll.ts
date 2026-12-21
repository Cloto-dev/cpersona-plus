import { useEffect, useRef } from "react";

/** Scrolls a list to the row picked from the search bar, to the middle of the view;
 * the ref goes on the list. `prefix` is the start of the rows' data-k. */
export function useHitScroll(
  prefix: string,
  hit: { id: number; n: number } | null | undefined,
) {
  const box = useRef<HTMLDivElement>(null);
  const id = hit?.id;
  const n = hit?.n;
  // biome-ignore lint/correctness/useExhaustiveDependencies: n counts the picks, so a row picked again is scrolled to again.
  useEffect(() => {
    if (id == null) return;
    const row = box.current?.querySelector(`[data-k="${prefix}-${id}"]`);
    row?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }, [prefix, id, n]);
  return box;
}
