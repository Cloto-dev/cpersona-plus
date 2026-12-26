// The entity screen when no agent has declared a name yet, as the design prototype
// shows it: the empty memory screen's ground and layout, with what an entity is and
// how to ask for one.
import { useEffect, useRef } from "react";
import { useDark } from "../agentMark";
import { mountFlutedGallery } from "../background/flutedGallery";
import { W } from "../words";

const WORDS = W.entities.empty;

export function EntitiesEmpty({ onConnect }: { onConnect: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const dark = useDark();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const background = mountFlutedGallery(el, {
      dark,
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      strength: 1,
    });
    el.firstElementChild?.setAttribute("data-nbg", "1");
    return () => background.destroy();
  }, [dark]);
  return (
    <main className="em" data-ent="" ref={ref}>
      <h1 className="vt">{WORDS.title}</h1>
      <div className="emc">
        <p>{WORDS.what}</p>
        <p className="en-ask">
          {WORDS.how}
          <br />
          {WORDS.example}
        </p>
        <button
          type="button"
          className="btn p lg"
          id="b-ent-go"
          onClick={onConnect}
        >
          {W.shell.openConnections}
        </button>
      </div>
    </main>
  );
}
