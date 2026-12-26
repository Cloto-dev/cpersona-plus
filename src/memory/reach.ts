// Why no service answers, from what the app's process finds of the stores and of the AI
// apps' settings. Neither look is use of a service: one that runs is told by its proof.
import type { AppStatus } from "../connections/apps";
import {
  ordered,
  pressed,
  type Store,
  type Stores,
  serviceControls,
  serviceState,
} from "../process/data";

export interface Facts {
  stores: Stores;
  apps: AppStatus[];
}

export type Why =
  /** The user keeps the store's service stopped, or it is paused and can be started.
   *  `can`: the app can start it now. */
  | { is: "stopped"; store: Store; can: boolean }
  /** The CPersona the AI apps start is another install, and is not known to have a service. */
  | { is: "no-service" }
  /** The AI apps use a CPersona on a server, and none here. */
  | { is: "remote" }
  /** The app's CPersona is not set up, and no other is there. `connector`: Claude Code once
   *  used a claude.ai connector named so, which may be gone. */
  | { is: "unset"; connector: boolean }
  /** The app's CPersona was set up and does not start, and no other is there. */
  | { is: "damaged" }
  /** None of these is known to be so. */
  | { is: "unknown" };

/** The stores that tell why the memory screens have nothing to show: the one chosen in the
 *  setup alone, as they show no other. */
function shown(stores: Store[]): Store[] {
  const chosen = stores.filter((s) => s.chosen);
  return chosen.length ? chosen : stores;
}

/** The store to show, by the rule the menu bar's icon has for it: one the app is starting,
 *  then one kept stopped, then the last used that can be started. */
function stopped(found: Stores): Why | null {
  const stores = ordered(shown(found.stores));
  const can = (s: Store) =>
    serviceControls(s, found.verbs).some(
      (c) => c.verb === "start" && !c.disabled,
    );
  const store =
    stores.find((s) => serviceState(s) === "starting") ??
    stores.find((s) => s.held) ??
    stores.find(can);
  return store ? { is: "stopped", store, can: can(store) } : null;
}

/** Whether no CPersona the AI apps start here has a service, as far as that is known: all
 *  are of a version without one, or their store is there and no service was ever noted for
 *  it. A version that is not known is not taken for an old one. */
function withoutService({ stores: found, apps }: Facts): boolean {
  const stores = shown(found.stores);
  const here = apps.filter((a) => a.local);
  if (!here.length) return false;
  return (
    here.every((a) => a.local === "old") ||
    (stores.some((s) => s.holdable) && !stores.some((s) => s.startable))
  );
}

/** How the app's own CPersona stands: whether the setup has something to do for it, and
 *  whether that is because it does not start. */
export interface Own {
  needed: boolean;
  damaged: boolean;
}

export function whyOf(facts: Facts, { needed, damaged }: Own): Why {
  const { stores, apps } = facts;
  // One that runs now and gave no answer may give one the next time.
  if (shown(stores.stores).some((s) => s.running)) return { is: "unknown" };
  const off = stopped(stores);
  if (off) return off;
  if (apps.some((a) => a.unreadable)) return { is: "unknown" };
  // The app's own entry has a service started, once there is a CPersona it can start.
  if (!apps.some((a) => a.ours)) {
    if (withoutService(facts)) return { is: "no-service" };
    if (apps.some((a) => a.remote === "set") && apps.every((a) => !a.local))
      return { is: "remote" };
  }
  if (needed && !apps.some((a) => a.other))
    return damaged
      ? { is: "damaged" }
      : { is: "unset", connector: apps.some((a) => a.remote === "seen") };
  return { is: "unknown" };
}

/** How long until the second look. The CPersona the app set up is asked what it can do as
 *  the app starts, and takes up to a second to say. */
const SECOND_LOOK_MS = 2000;

/** Finds the facts, and tells them; null when they could not be had. It looks once, and once
 *  more only when a store could be started and the app's CPersona has not said whether it
 *  can. */
export function followReach(
  look: () => Promise<Facts>,
  start: (store: string) => Promise<unknown>,
  tell: (facts: Facts | null) => void,
  /** The service that was started runs. */
  runs: () => void,
) {
  let live = true;
  let known: Facts | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const read = async () => {
    const found = await look().catch(() => null);
    if (!live) return;
    known = found;
    tell(known);
  };

  read().then(() => {
    if (!live || !known) return;
    const { stores, verbs } = known.stores;
    const said = verbs.start || verbs.hold;
    if (!said && stores.some((s) => s.startable))
      timer = setTimeout(read, SECOND_LOOK_MS);
  });

  return {
    /** Has the store's service started, as the process screen does. */
    async start(path: string) {
      if (!known) return;
      clearTimeout(timer);
      const { stores } = known;
      const now = stores.stores.map((s) =>
        s.path === path ? pressed(s, "start") : s,
      );
      tell({ ...known, stores: { ...stores, stores: now } });
      await start(path).catch(() => {});
      await read();
      // Whether it was started is not taken from the command.
      if (
        live &&
        known?.stores.stores.some((s) => s.path === path && s.running)
      )
        runs();
    },
    end() {
      live = false;
      clearTimeout(timer);
    },
  };
}
