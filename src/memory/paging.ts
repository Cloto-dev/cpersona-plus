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
