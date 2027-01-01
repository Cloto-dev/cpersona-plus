// The memory overview when the store holds no memory yet, as the design prototype
// shows it.
import { useEffect, useRef } from "react";
import { useDark } from "../agentMark";
import { mountFlutedGallery } from "../background/flutedGallery";
import { W } from "../words";

export function Empty({
  text = W.memory.empty.text,
  onConnect,
}: {
  text?: string;
  onConnect: () => void;
}) {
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
    <main className="em" ref={ref}>
      <h1 className="vt">{W.memory.empty.title}</h1>
      <div className="emc">
        <p>{text}</p>
        <button
          type="button"
          className="btn p lg"
          id="b-empty-go"
          onClick={onConnect}
        >
          {W.shell.openConnections}
        </button>
      </div>
    </main>
  );
}
