import type { MemoryRow } from "../api";

/** The rows shown so far with the next page after them, each memory once. A
 * memory stored after the first page pushes older ones down the store's order,
 * so the next page can begin with rows already shown; the earlier copy stays. */
export function appendPage(shown: MemoryRow[], page: MemoryRow[]): MemoryRow[] {
  const seen = new Set(shown.map((r) => r.id));
  return [...shown, ...page.filter((r) => !seen.has(r.id))];
}
