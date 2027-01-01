// How the app's own update stands, for the tests.
import type { Stage, UpdateState } from "./commands";

export const at = (
  stage: Stage,
  more: Partial<UpdateState> = {},
): UpdateState => ({
  own: "2.7.0",
  auto: true,
  checked_at: null,
  unfit: null,
  stale_days: 0,
  place: "ok",
  stage,
  ...more,
});
export const idle = (more: Partial<UpdateState> = {}) =>
  at({ kind: "idle" }, more);
export const offers = (more: Partial<UpdateState> = {}) =>
  at({ kind: "available", version: "2.7.1", waits: [] }, more);
