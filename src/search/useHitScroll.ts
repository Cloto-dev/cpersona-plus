import { useEffect, useState } from "react";

/** Scrolls a list to the row picked from the search bar, to the middle of the view;
 * the ref goes on the list. `prefix` is the start of the rows' data-k. */
export function useHitScroll(
  prefix: string,
  hit: { id: number; n: number } | null | undefined,
) {
  // The list may be drawn after the pick: its screen opens for it, and loads first.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const id = hit?.id;
  const n = hit?.n;
  // biome-ignore lint/correctness/useExhaustiveDependencies: n counts the picks, so a row picked again is scrolled to again.
  useEffect(() => {
    if (id == null || !box) return;
    const row = box.querySelector(`[data-k="${prefix}-${id}"]`);
    row?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }, [box, prefix, id, n]);
  return setBox;
}
