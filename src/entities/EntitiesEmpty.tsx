// The entity screen when no agent has declared a name yet, as the design prototype
// shows it: the empty memory screen's ground and layout, with what an entity is and
// how to ask for one.
import { useEffect, useRef } from "react";
import { useDark } from "../agentMark";
import { mountFlutedGallery } from "../background/flutedGallery";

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
      <h1 className="vt">エンティティなし</h1>
      <div className="emc">
        <p>
          エンティティは、エージェントが宣言する人・プロジェクト・場所などの名前です。同じ対象に関する記憶の関連付けに使用されます。
        </p>
        <p className="en-ask">
          接続したAIアプリで次のように指示すると、エンティティを追加できます。
          <br />
          「CarolineとMelanieは友達だと記憶してください」
        </p>
        <button
          type="button"
          className="btn p lg"
          id="b-ent-go"
          onClick={onConnect}
        >
          AIアプリとの接続を開く
        </button>
      </div>
    </main>
  );
}
