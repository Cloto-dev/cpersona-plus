// How English counts: one memory, two memories.
import { fmt } from "../../format";

/** `n` of what `one` is; `many` where an "s" does not make its plural. */
export const count = (n: number, one: string, many = `${one}s`) =>
  `${fmt(n)} ${n === 1 ? one : many}`;
