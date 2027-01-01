// The settings screen's row for the store: the one the user chose, and the way to choose
// another. Only the desktop app can look, so it is not shown in a browser.
import { useCallback, useEffect, useRef, useState } from "react";
import { ASKING, again, HelpButton } from "../Nothing";
import { shortPath } from "../process/data";
import { commands, type StoreInUse } from "../setup/commands";
import { W } from "../words";
import { Row } from "./Row";

export function StoreRow({ onChange }: { onChange: () => void }) {
  const [store, setStore] = useState<StoreInUse | "failed" | "again" | null>(
    null,
  );
  const live = useRef(true);
  const read = useCallback(() => {
    commands.store().then(
      (found) => live.current && setStore(found),
      () => live.current && setStore("failed"),
    );
  }, []);
  useEffect(() => {
    live.current = true;
    read();
    return () => {
      live.current = false;
    };
  }, [read]);
  const lost = store === "failed" || store === "again";
  const line = () => {
    if (store === "failed") return W.settings.store.lost;
    if (store === "again") return ASKING;
    return (
      store && (
        <span className="mono2">{shortPath(store.path, store.home)}</span>
      )
    );
  };
  // The choice is offered also where the store is not known.
  return (
    <Row name={W.settings.store.name} line={line()} warn={store === "failed"}>
      {lost && (
        <HelpButton
          help={again("b-store-again", () => {
            setStore("again");
            read();
          })}
          busy={store === "again"}
        />
      )}
      <button
        type="button"
        className="btn"
        id="b-store-change"
        onClick={onChange}
      >
        {W.settings.store.change}
      </button>
    </Row>
  );
}
