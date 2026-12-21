// The settings screen's "about" section: the app's name, version, licence and
// source. The version is the app's own, so it shows only inside the app.
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import { inApp } from "../platform";
import { LICENSE, SOURCE_LABEL, SOURCE_URL } from "./appInfo";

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
  useEffect(() => {
    if (!inApp) return;
    let live = true;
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
            <span className="k2">バージョン</span>
            <span>{version}</span>
          </>
        )}
        <span className="k2">ライセンス</span>
        <span>{LICENSE}</span>
        <span className="k2">ソースコード</span>
        <a href={SOURCE_URL} target="_blank" rel="noopener">
          {SOURCE_LABEL}
        </a>
      </div>
    </div>
  );
}
