// Whether this page's window is open. The app keeps running with its window closed, and
// a hidden window's page keeps running with it, so what a page does while it is looked
// at has to stop by itself.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { inApp } from "./platform";

/** `above` and `below` tell the icon's panel where it hangs from the icon. */
export type Shown = boolean | "above" | "below";

export function useShown(): Shown {
  // In a browser there is no one to close the page's window but the browser.
  const [shown, setShown] = useState<Shown>(!inApp);
  useEffect(() => {
    if (!inApp) return;
    const page = getCurrentWindow();
    let live = true;
    let told = false;
    const listening = page.listen<Shown>("shown", (e) => {
      told = true;
      if (live) setShown(e.payload);
    });
    // The page may load while its window is hidden, and then again if the system ends
    // a hidden page to free memory, or after the window has opened.
    const first = (now: boolean) => {
      if (live && !told) setShown(now);
    };
    listening.then(() => page.isVisible()).then(first, () => first(true));
    return () => {
      live = false;
      listening.then(
        (stop) => stop(),
        () => {},
      );
    };
  }, []);
  return shown;
}
