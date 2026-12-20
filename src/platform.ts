// Whether the screens run inside the desktop app (Tauri) or in a browser. The
// screens are web pages that read /api/v1; what only the desktop can do is
// offered only when this is true.
export const inApp = "__TAURI_INTERNALS__" in window;

// macOS draws its window buttons over the app's own title bar; elsewhere, and in
// a browser, there is no title bar to draw.
export const overlaidTitleBar = inApp && navigator.userAgent.includes("Mac");
