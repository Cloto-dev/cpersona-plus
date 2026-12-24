// The loading display under the last step's table: the ledger of leaves and one line
// that says what is done now.
import { useEffect, useRef } from "react";
import { useDark } from "../agentMark";
import { drawLedger, Ledger } from "./ledger";
import type { Run } from "./machine";
import { statusLine } from "./view";

/** Each run's ledger, kept while its screens are not drawn. */
const ledgers = new WeakMap<object, Ledger>();

function ledgerOf(run: Run): Ledger {
  let ledger = ledgers.get(run.mark);
  if (!ledger) {
    ledger = new Ledger();
    ledgers.set(run.mark, ledger);
  }
  return ledger;
}

/** The ledger's drawing, going on while the ledger moves. A ledger that changed is
 * drawn anew with the next `of`. */
export function Leaves({ ledger, of }: { ledger: Ledger; of?: Run }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = useDark();
  useEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let before: number | null = null;
    let frame = 0;
    const draw = (ms: number) => {
      const now = ms / 1000;
      ledger.move(before === null ? 0 : now - before, reduced);
      before = now;
      if (canvas.current)
        drawLedger(canvas.current, ledger, now, { dark, reduced });
      frame = ledger.still(now, reduced) ? 0 : requestAnimationFrame(draw);
    };
    if (of) ledger.feed(of, performance.now() / 1000);
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [ledger, of, dark]);
  return <canvas className="ls-lg" ref={canvas} />;
}

export function Loader({ run }: { run: Run }) {
  const { text, meta, violet } = statusLine(run);
  return (
    <div className="ldx" id="ldx">
      <div className="ls-root">
        <div className="ls-mid" aria-hidden="true">
          <Leaves ledger={ledgerOf(run)} of={run} />
        </div>
        <div className="ls-foot">
          <div className="ls-status">
            <span className="ls-stxt" role="status">
              {text}
            </span>
            {meta && (
              <span className={violet ? "ls-smeta on vi" : "ls-smeta on"}>
                {meta}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
