// Whether the screens run inside the desktop app (Tauri) or in a browser. The
// screens are web pages that read /api/v1; what only the desktop can do is
// offered only when this is true. Asked of `globalThis`, as the words are also read where
// there is no window, by the tests.
export const inApp = "__TAURI_INTERNALS__" in globalThis;

export const onMac = navigator.userAgent.includes("Mac");

// macOS draws its window buttons over the app's own title bar; elsewhere, and in
// a browser, there is no title bar to draw.
export const overlaidTitleBar = inApp && onMac;
