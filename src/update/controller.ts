// What the page knows of the app's own update, for as long as it is loaded.
import type { After, Commands, UpdateState } from "./commands";

export interface Known {
  /** Null until the app's process has answered. */
  now: UpdateState | null;
  /** It could not be read, or is being read again after that. */
  lost: boolean | "asking";
  /** The last press led to a new start of the app. One that did not go in is forgotten once
   *  something else is told of the update. */
  after: After | null;
}

export const NOTHING: Known = { now: null, lost: false, after: null };

export function controller(c: Commands) {
  let known = NOTHING;
  let events = 0;
  let started = false;
  const listeners = new Set<() => void>();

  function set(change: Partial<Known>) {
    known = { ...known, ...change };
    for (const listener of listeners) listener();
  }

  function take(now: UpdateState) {
    const isOver = known.after?.went_in === false && now.stage.kind !== "idle";
    set({ now, lost: false, ...(isOver && { after: null }) });
  }

  /** An answer can come after an event that is newer, which then holds. */
  async function ask(question: () => Promise<UpdateState>) {
    const before = events;
    try {
      const answer = await question();
      if (events === before) take(answer);
      return answer;
    } catch {
      if (!known.now) set({ lost: true });
      return null;
    }
  }
  const look = () => ask(c.state);

  return {
    get: () => known,
    on(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** `menu` is called when the update is asked for in the icon's menu. */
    start(menu: () => void) {
      if (started) return;
      started = true;
      // Before the first question, as nothing else tells of a change after its answer.
      const hears = c.onState((now) => {
        events++;
        take(now);
      });
      hears.then(look, look);
      c.onMenu(menu).catch(() => {});
      c.after().then(
        (after) => set({ after }),
        () => {},
      );
    },
    look,
    again() {
      set({ lost: "asking" });
      look();
    },
    check: () => ask(c.check),
    /** Agrees to the version that is offered. Where there is none, or it cannot go in, nothing
     *  comes of it. */
    press: () => ask(c.press),
    /** Gives whether it is so now. */
    auto: async (on: boolean) => (await ask(() => c.auto(on)))?.auto === on,
  };
}
