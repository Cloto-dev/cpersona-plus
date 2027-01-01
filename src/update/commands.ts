// The app's own update, as its process has it (`update.rs`): how that stands, and what the page
// can ask of it. Each answer is the whole state, and so is each event.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** What must not be cut off, and an update waits for. */
export type Work =
  | "setup"
  | "model"
  | "embeddings"
  | "settings"
  | "sign_in"
  | "service"
  | "memory"
  | "draft";

export type Reason =
  "offline" | "answer" | "signature" | "space" | "write" | "other";

export type Stage =
  /** Nothing newer is known. */
  | { kind: "idle" }
  | { kind: "checking" }
  /** `waits`: what kept it from beginning at the last press. */
  | { kind: "available"; version: string; waits: Work[] }
  | {
      kind: "downloading";
      version: string;
      done: number;
      total: number | null;
    }
  /** It is there, and goes in by itself once this is over. */
  | { kind: "waiting"; version: string; waits: Work[] }
  | { kind: "installing"; version: string }
  /** `version`: the one that can still be agreed to. */
  | { kind: "failed"; version: string | null; reason: Reason };

export interface UpdateState {
  /** The version that runs. */
  own: string;
  /** The app looks for a newer one by itself. */
  auto: boolean;
  /** When a look last succeeded, in seconds since 1970. */
  checked_at: number | null;
  /** A newer version that is not for this system, or needs a newer one. */
  unfit: string | null;
  /** For how many whole days the app's own looks have failed. */
  stale_days: number;
  place: "ok" | "read_only" | "development";
  stage: Stage;
}

/** What became of the update that the user last agreed to. */
export interface After {
  to: string;
  went_in: boolean;
}

export interface Commands {
  state(): Promise<UpdateState>;
  auto(on: boolean): Promise<UpdateState>;
  check(): Promise<UpdateState>;
  press(): Promise<UpdateState>;
  /** Told once. */
  after(): Promise<After | null>;
  onState(tell: (now: UpdateState) => void): Promise<unknown>;
  /** The line for the update was chosen in the icon's menu. */
  onMenu(tell: () => void): Promise<unknown>;
}

export const commands: Commands = {
  state: () => invoke("update_state"),
  auto: (on) => invoke("update_auto", { on }),
  check: () => invoke("update_check"),
  press: () => invoke("update_press"),
  after: () => invoke("update_after"),
  onState: (tell) => listen<UpdateState>("update", (e) => tell(e.payload)),
  onMenu: (tell) => listen("update-press", tell),
};

/** Says whether the user has begun a memory that is not saved, which an update would lose. */
export const tellDraft = (held: boolean) =>
  invoke("update_draft", { held }).catch(() => {});

/** The same of the setup: what was chosen at its steps, or a run of it. */
export const tellSetup = (held: boolean) =>
  invoke("update_setup", { held }).catch(() => {});
