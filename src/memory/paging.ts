/** The rows shown so far with the next page after them, each record once. A
 * record stored after the first page pushes older ones down the store's order,
 * so the next page can begin with rows already shown; the earlier copy stays. */
export function appendPage<T extends { id: number }>(
  shown: T[],
  page: T[],
): T[] {
  const seen = new Set(shown.map((r) => r.id));
  return [...shown, ...page.filter((r) => !seen.has(r.id))];
}

/** The rows shown so far after the store was changed and its first `page` read again. What
 * is not in the page any more, and stood before its last row, is gone from the store. Where
 * none of the page was shown before, the rows between are not known and it begins anew. */
export function renewRows<T extends { id: number }>(
  shown: T[],
  page: T[],
): T[] {
  const last = page[page.length - 1];
  const at = last ? shown.findIndex((r) => r.id === last.id) : -1;
  return at < 0 ? page : appendPage(page, shown.slice(at + 1));
}
