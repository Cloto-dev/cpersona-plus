import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { reloaded } from "./lang";

export function draw() {
  const first = reloaded() ? "set" : undefined;
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App first={first} />
    </React.StrictMode>,
  );
}
