import { getCurrentWindow } from "@tauri-apps/api/window";

// Whether the screens run inside the desktop app (Tauri) or in a browser. The
// screens are web pages that read /api/v1; what only the desktop can do is
// offered only when this is true.
export const inApp = "__TAURI_INTERNALS__" in window;

// The app has two windows with this one page in them: its own, and the panel at its
// icon in the menu bar or the tray.
export const trayPanel = inApp && getCurrentWindow().label === "tray";

// macOS draws its window buttons over the app's own title bar; elsewhere, and in
// a browser, there is no title bar to draw.
export const overlaidTitleBar = inApp && navigator.userAgent.includes("Mac");
