// What the panel at the app's icon says of the store the memory screens read, worked
// out from the answer the process screen reads too.
import { fmt } from "../format";
import {
  ordered,
  type ProcessState,
  type Store,
  type Stores,
  serviceState,
  shortPath,
} from "../process/data";

export interface Panel {
  /** The service's state; none when nothing is known of a store. */
  state: ProcessState | null;
  /** The store; empty until it is known, null when there is none. */
  path: string | null;
  /** Its memories, counted; empty until the count is known, null when it cannot be. */
  memories: string | null;
}

/** The panel before the first answer: its rows, still without what they say. */
export const UNREAD: Panel = { state: null, path: "", memories: "" };

/**
 * The store the panel is about: the one the memory screens read, and while no service
 * runs the one the process screen lists first, which was used last.
 */
export function selected(found: Stores): Store | null {
  return (
    found.stores.find((s) => s.path === found.reading) ??
    ordered(found.stores)[0] ??
    null
  );
}

/** What the panel says. `counted` tells whether the count has been asked for. */
export function panel(found: Stores, counted: boolean): Panel {
  const store = selected(found);
  if (!store) return { state: null, path: null, memories: null };
  return {
    state: serviceState(store),
    path: shortPath(store.path, found.home),
    memories: memories(found, store, counted),
  };
}

function memories(found: Stores, store: Store, counted: boolean) {
  // The count comes from the service. An old one would look like the count now.
  if (!store.running || store.path !== found.reading) return null;
  if (found.memories !== null) return `${fmt(found.memories)}件`;
  return counted ? null : "";
}
