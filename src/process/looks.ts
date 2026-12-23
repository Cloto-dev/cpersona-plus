// Looking at something again and again, one look at a time.

/**
 * Runs `look` now and then `every` ms after each one has ended, until stopped. The next
 * waits for the one before, so two never overlap and an older answer never comes last.
 */
export function looks(look: () => Promise<void>, every: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let live = true;
  let running: Promise<void> | null = null;
  let waiting: Promise<void> | null = null;

  const begin = (): Promise<void> => {
    clearTimeout(timer);
    if (!live) return Promise.resolve();
    running = look().then(() => {
      running = null;
      if (live) timer = setTimeout(begin, every);
    });
    return running;
  };
  begin();

  return {
    /** Looks without waiting for the time to come. Settles once a look that began after
     *  the call has ended: one under way may have looked too early. */
    now(): Promise<void> {
      if (!running) return begin();
      waiting ??= running.then(() => {
        waiting = null;
        return begin();
      });
      return waiting;
    },
    stop() {
      live = false;
      clearTimeout(timer);
    },
  };
}
