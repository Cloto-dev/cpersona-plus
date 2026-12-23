// Keeps the report's facts those of now for as long as its section is open: the
// summary is copied as the state the app is in, not the one it was opened in.
import { latest } from "../search/search";
import type { Facts } from "./summary";

/** How each fact is asked for. */
export type Asks = {
  [Name in keyof Facts]-?: () => Promise<Facts[Name]>;
};

/** How often the services are looked at again, as on the process screen. They stop by
 *  themselves. The other facts change by what the user does in other windows, and
 *  asking for some of them starts a program. */
export const SERVICES_MS = 5000;

/**
 * Asks for every fact now and each time `page`, the window, gets the focus, and tells
 * what is known after each answer. Each fact is asked for by itself: one that is slow
 * or cannot be had holds up no other. What cannot be had now is forgotten, and an
 * answer to an older question is dropped. Returns what ends it.
 */
export function followFacts(
  asks: Asks,
  tell: (facts: Facts) => void,
  page: EventTarget,
): () => void {
  let facts: Facts = {};
  const followed = (Object.keys(asks) as (keyof Facts)[]).map((name) => {
    const questions = latest();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      const question = questions.next();
      const take = (fact?: Facts[keyof Facts]) => {
        if (!questions.isLatest(question)) return;
        facts = { ...facts, [name]: fact };
        tell(facts);
        if (name === "stores") timer = setTimeout(look, SERVICES_MS);
      };
      (asks[name]() as Promise<Facts[keyof Facts]>).then(take, () => take());
    };
    const end = () => {
      questions.next();
      clearTimeout(timer);
    };
    return { look, end };
  });
  const lookAtAll = () => {
    for (const { look } of followed) look();
  };
  lookAtAll();
  page.addEventListener("focus", lookAtAll);
  return () => {
    page.removeEventListener("focus", lookAtAll);
    for (const { end } of followed) end();
  };
}
