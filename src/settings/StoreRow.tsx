// The settings screen's row for the store: the one the user chose, and the way to choose
// another. Only the desktop app can look, so it is not shown in a browser.
import { useEffect, useState } from "react";
import { shortPath } from "../process/data";
import { commands, type StoreInUse } from "../setup/commands";
import { Row } from "./Row";

export function StoreRow({ onChange }: { onChange: () => void }) {
  const [store, setStore] = useState<StoreInUse | null>(null);
  useEffect(() => {
    let live = true;
    commands.store().then(
      (found) => live && setStore(found),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  // The choice is offered also where the store is not known.
  return (
    <Row
      name="記録先"
      line={
        store && (
          <span className="mono2">{shortPath(store.path, store.home)}</span>
        )
      }
    >
      <button
        type="button"
        className="btn"
        id="b-store-change"
        onClick={onChange}
      >
        変更
      </button>
    </Row>
  );
}
