import React from "react";
import ReactDOM from "react-dom/client";
// The shared stylesheets come first, so a screen's own stylesheet, imported by the
// screen, follows them in the cascade.
import "./styles/prototype.css";
import "./styles/app.css";
import App from "./App";
import { trayPanel } from "./platform";
import { TrayPanel } from "./tray/TrayPanel";

// The panel's styles are for its window alone (src/tray/tray.css).
if (trayPanel) document.documentElement.dataset.window = "tray";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{trayPanel ? <TrayPanel /> : <App />}</React.StrictMode>,
);
