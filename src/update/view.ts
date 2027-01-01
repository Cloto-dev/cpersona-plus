// What the settings show of the app's own update, worked out from how it stands.
import { hm, when, ymd } from "../format";
import { amountText, filled } from "../settings/embedding";
import { W } from "../words";
import type { After, Stage, UpdateState } from "./commands";

const SAYS = W.update;

/** For how many days the app's own looks fail before that is told: a computer is often without
 *  a network for one or two. */
const STALE_DAYS = 3;

/** What can be done, or how far it is. */
export type Control =
  | { is: "check"; busy: boolean }
  | { is: "press"; version: string }
  /** The app cannot put the version in its own place. */
  | { is: "page" }
  | { is: "bar"; share: number };

export interface RowView {
  line: string;
  /** The line is a problem; "failed": what the user asked for did not come about. */
  warn?: true | "failed";
  /** Null where there is nothing to do. */
  control: Control | null;
}

/** The version that is offered or on its way; null when there is none. */
export const versionOf = (stage: Stage): string | null =>
  "version" in stage ? stage.version : null;

function timeOf(seconds: number, now: Date): string {
  const at = new Date(seconds * 1000);
  return ymd(at) === ymd(now) ? SAYS.today(hm(at)) : when(at);
}

/** `after`: what became of the update before the app's last start. It holds beside what the
 *  app has found since by itself. */
export function rowView(
  state: UpdateState,
  after: After | null,
  now: Date,
): RowView {
  const view = stageView(state, now);
  const isTold = ["idle", "checking", "available"].includes(state.stage.kind);
  return after && !after.went_in && isTold
    ? { ...view, line: SAYS.notDone(after.to), warn: "failed" }
    : view;
}

function stageView(
  { place, stage, auto, checked_at, unfit, stale_days }: UpdateState,
  now: Date,
): RowView {
  if (place === "development") return { line: SAYS.development, control: null };
  const check: Control = { is: "check", busy: false };
  const offer = (version: string): Control =>
    place === "ok" ? { is: "press", version } : { is: "page" };
  switch (stage.kind) {
    case "idle": {
      const at = checked_at === null ? null : timeOf(checked_at, now);
      if (stale_days >= STALE_DAYS)
        return {
          line: SAYS.stale(stale_days, at),
          warn: true,
          control: check,
        };
      if (unfit !== null) return { line: SAYS.unfit(unfit), control: check };
      if (at !== null) return { line: SAYS.newest(at), control: check };
      return { line: auto ? SAYS.never : SAYS.off, control: check };
    }
    case "checking":
      return { line: SAYS.checking, control: { is: "check", busy: true } };
    case "available": {
      const { version, waits } = stage;
      const line =
        place === "ok"
          ? waits.length
            ? SAYS.blocked(waits)
            : SAYS.available
          : SAYS.readOnly(version);
      return { line, control: offer(version) };
    }
    case "downloading": {
      const { done, total } = stage;
      const share = filled({ received: done, total });
      return {
        line: SAYS.downloading(amountText(done, total)),
        control: share === null ? null : { is: "bar", share },
      };
    }
    case "waiting":
      return { line: SAYS.waiting(stage.waits), control: null };
    case "installing":
      return { line: SAYS.installing, control: null };
    case "failed": {
      const { version, reason } = stage;
      const line =
        reason === "other" && version === null
          ? SAYS.notChecked
          : SAYS.failed[reason];
      return {
        line,
        warn: "failed",
        control: version === null ? check : offer(version),
      };
    }
  }
}
