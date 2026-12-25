// A screen whose data is still being read: its title, and what is being read, over the
// ledger the setup shows. How far it is is not known, so no amount is given.
import { createContext, useContext, useEffect, useState } from "react";
import { usePassedFocus } from "./passFocus";
import { Leaves } from "./setup/Loader";
import { Ledger } from "./setup/ledger";

/** Whether the app's screens are seen: not while the setup is over them, nor while the
 * window is closed. A wait is not drawn then. */
export const Seen = createContext(true);

/** Milliseconds a read may take before it is told of: most are over by then. */
const MOMENT = 400;
/** The leaves shown where the user has motion reduced. */
const STILL = 24;

/** One wait, which may go through several reads: what the app needs first, then what
 * the screen does. */
interface Wait {
  began: number;
  ledger: Ledger;
  screens: number;
}
let current: Wait | null = null;

/** The wait that goes on now, or a new one. */
function waiting(): Wait {
  if (current?.screens) return current;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  current = {
    began: performance.now(),
    ledger: Ledger.waiting(still ? STILL : 0),
    screens: 0,
  };
  return current;
}

export function Loading({ title, what }: { title: string; what: string }) {
  const seen = useContext(Seen);
  const [wait] = useState(waiting);
  const left = wait.began + MOMENT - performance.now();
  // The next screen of a wait goes on where the one before it was.
  const [goesOn] = useState(left <= 0);
  const [told, setTold] = useState(goesOn);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is left is counted once
  useEffect(() => {
    wait.screens++;
    const timer = told ? undefined : setTimeout(() => setTold(true), left);
    return () => {
      clearTimeout(timer);
      wait.screens--;
    };
  }, [wait]);
  // It can stand where the button was that asked for the read.
  const main = usePassedFocus<HTMLElement>();
  if (!told || !seen) return <main ref={main} />;
  return (
    <main className={goesOn ? undefined : "in"} ref={main}>
      <h1>{title}</h1>
      <div aria-hidden="true">
        <Leaves ledger={wait.ledger} />
      </div>
      <p className="sub" role="status">
        {what}
      </p>
    </main>
  );
}
