// What the app writes to a store, as `writing.rs` offers it: a memory of the user's own, its
// lock, and taking back one that was just made.
import { invoke } from "@tauri-apps/api/core";

export type Made =
  | {
      is: "saved";
      id: number;
      /** How the memory is now, also where the lock that was asked for failed. */
      locked: boolean;
      /** The text was longer than the store keeps. */
      shortened: boolean;
    }
  /** The store has the text already, in the memory `id` where the service names it. */
  | { is: "same"; id: number | null };

/** Why the store was not changed. `message` is for a report, in English. */
export type Unwritten =
  /** The service that runs is from before this could be asked of it. */
  | { kind: "old" }
  | { kind: "refused"; message: string }
  | { kind: "unreachable"; message: string };

const KINDS = ["old", "refused", "unreachable"];

export function asUnwritten(error: unknown): Unwritten {
  const kind = (error as Unwritten | null)?.kind;
  return kind && KINDS.includes(kind)
    ? (error as Unwritten)
    : { kind: "unreachable", message: String(error) };
}

export const make = (
  store: string,
  agent: string,
  text: string,
  lock: boolean,
) => invoke<Made>("memory_make", { store, agent, text, lock });

export const takeBack = (store: string, agent: string, id: number) =>
  invoke<void>("memory_take_back", { store, agent, id });

export const setLock = (
  store: string,
  agent: string,
  id: number,
  locked: boolean,
) => invoke<void>("memory_lock", { store, agent, id, locked });
