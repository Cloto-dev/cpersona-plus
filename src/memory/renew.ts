// Before the memory screens read, the app has a service of an older CPersona make way for the
// one it set up (`service_renew`): from the older one they would show less.

/** How long the screens wait for that. One in the middle of a long request does not make way
 *  before it is done, and is read from meanwhile. */
const PATIENCE_MS = 10_000;

/**
 * What to wait for before a read: `renew` tells whether another service runs now. One that was
 * waited for no longer has the screens read again (`again`) when it does.
 */
export function renewal(
  renew: () => Promise<boolean>,
  again: () => void,
  wait = (ms: number) => new Promise<void>((go) => setTimeout(go, ms)),
): () => Promise<void> {
  let going: Promise<void> | null = null;
  return () => {
    if (going) return going;
    let late = false;
    const done = renew()
      .catch(() => false)
      .then((another) => {
        going = null;
        if (another && late) again();
      });
    going = Promise.race([
      done,
      wait(PATIENCE_MS).then(() => {
        late = true;
      }),
    ]);
    return going;
  };
}
