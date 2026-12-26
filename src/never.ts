/** Ends a choice between cases that are all told: one that is added and not told of does not
 *  compile, instead of showing a blank. */
export function never(left: never): never {
  throw new Error(`not told of: ${left}`);
}
