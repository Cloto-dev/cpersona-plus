// The settings screen's "about" section: the app's name, version, licence and
// source, and the version of the CPersona it installed. Both versions are the app's to
// know, so they show only inside the app, and one that is not known has no row.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { inApp } from "../platform";
import { W } from "../words";
import { LICENSE, SOURCE_LABEL, SOURCE_URL } from "./appInfo";
import { installedVersion, type Setup } from "./summary";

let asked: Promise<string> | undefined;

/** The app's version, asked for once. */
function appVersion(): Promise<string> {
  asked ??= getVersion();
  return asked;
}

export function About() {
  // undefined while the version is being read; null when there is none to show.
  const [version, setVersion] = useState<string | null | undefined>(
    inApp ? undefined : null,
  );
  const [cpersona, setCPersona] = useState<string | null>(null);
  useEffect(() => {
    if (!inApp) return;
    let live = true;
    // Asked anew each time: a setup can install another one while the app runs.
    invoke<{ state: Setup }>("provision_state").then(
      ({ state }) => live && setCPersona(installedVersion(state)),
      () => {},
    );
    appVersion().then(
      (v) => live && setVersion(v),
      () => live && setVersion(null),
    );
    return () => {
      live = false;
    };
  }, []);

  // Links that open a new window are handed to the system's browser by the
  // app's opener plugin, within the addresses the app's capability allows.
  return (
    <div className="about">
      <div className="ab-name">CPersona+</div>
      <div className="kv3">
        {version !== null && (
          <>
            <span className="k2">{W.settings.about.version}</span>
            <span>{version}</span>
          </>
        )}
        {cpersona !== null && (
          <>
            <span className="k2">CPersona</span>
            <span>{cpersona}</span>
          </>
        )}
        <span className="k2">{W.settings.about.license}</span>
        <span>{LICENSE}</span>
        <span className="k2">{W.settings.about.source}</span>
        <a href={SOURCE_URL} target="_blank" rel="noopener">
          {SOURCE_LABEL}
        </a>
      </div>
    </div>
  );
}
