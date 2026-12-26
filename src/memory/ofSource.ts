// What the app knows of one CPersona's memories while its screens come and go: made anew for
// each source, so that nothing of the one looked at before is shown as the next one's.
import { useRef, useState } from "react";
import type { apiGet, Target } from "../api";
import { readShown, sourceKey, sourceNow } from "../source";

/** Reads of `of`, whichever source is shown by then: a read that takes several requests asks
 * one CPersona for all of them. */
export const readerOf =
  (of: Target): typeof apiGet =>
  (route, query, target = of) =>
    readShown(route, query, target);

/** What `make` makes, once for each source, and what that of `source` told last: `unasked`
 * until it does. What another one's tells later does not take its place. */
export function useOfSource<Made, Known>(
  source: Target,
  unasked: Known,
  make: (of: Target, tell: (known: Known) => void) => Made,
): { made: Made; known: Known } {
  const key = sourceKey(source);
  const [told, setTold] = useState({ key, known: unasked });
  const all = useRef(new Map<string, Made>());
  let made = all.current.get(key);
  if (made === undefined) {
    made = make(source, (known) => {
      const shown = sourceKey(sourceNow()) === key;
      setTold((now) => (shown || now.key === key ? { key, known } : now));
    });
    all.current.set(key, made);
  }
  return { made, known: told.key === key ? told.known : unasked };
}
