// The memory overview when the store holds no memory yet, as the design prototype
// shows it.
import { useEffect, useRef } from "react";
import { useDark } from "../agentMark";
import { mountFlutedGallery } from "../background/flutedGallery";

export function Empty({
  text = "AIアプリで会話すると、決定事項や理由がここに保存されます。未接続の場合は、先にAIアプリを接続してください。",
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
      <h1 className="vt">記憶なし</h1>
      <div className="emc">
        <p>{text}</p>
        <button
          type="button"
          className="btn p lg"
          id="b-empty-go"
          onClick={onConnect}
        >
          AIアプリとの接続を開く
        </button>
      </div>
    </main>
  );
}
