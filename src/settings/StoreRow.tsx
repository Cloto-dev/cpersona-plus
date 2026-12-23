// The box of the settings screen's "general" section for the store: the one the user chose,
// and the way to choose another. Only the desktop app can look, so a browser is offered
// nothing.
import { useEffect, useState } from "react";
import { inApp } from "../platform";
import { shortPath } from "../process/data";
import { commands, type StoreInUse } from "../setup/commands";

export function StoreRow({ onChange }: { onChange: () => void }) {
  const [store, setStore] = useState<StoreInUse | null>(null);
  useEffect(() => {
    if (!inApp) return;
    let live = true;
    commands.store().then(
      (found) => live && setStore(found),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  if (!inApp) return null;
  // The choice is offered also where the store is not known.
  return (
    <div className="box">
      <div className="srow">
        <div className="f1">
          <div>記録先</div>
          <div className="d mono2">
            {store ? shortPath(store.path, store.home) : ""}
          </div>
        </div>
        <button
          type="button"
          className="btn"
          id="b-store-change"
          onClick={onChange}
        >
          変更
        </button>
      </div>
    </div>
  );
}
