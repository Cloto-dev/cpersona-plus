// The embedding model's state as the app's process knows it, and the two things the
// section can ask of it. Each answer is the whole state, whoever began what is running:
// this section, another screen, or this page before the system loaded it again. So while
// something runs it is asked again until nothing does; asking then starts no program.
// A download starts here only, by the answer to the question whether to download.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { inApp } from "../platform";
import {
  type EmbeddingProgress,
  type EmbeddingStatus,
  type Press,
  pressed,
} from "./embedding";

const ASK_AGAIN_MS = 2000;

export type Asked =
  | { state: "loading" }
  // Outside the desktop app there is no model to look at.
  | { state: "outside" }
  | { state: "failed"; detail: string }
  | { state: "ready"; status: EmbeddingStatus };

function detailOf(e: unknown): string {
  const detail = (e as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : String(e);
}

/** `stage`: another one when the setup, which can go on behind the section, came further. */
export function useEmbedding(shown: boolean, stage: string) {
  const [asked, setAsked] = useState<Asked>(
    inApp ? { state: "loading" } : { state: "outside" },
  );
  const [asking, setAsking] = useState(false);
  const ask = useCallback(
    (verify = false) =>
      invoke<EmbeddingStatus>("embedding_status", { verify }).then(
        (status) => setAsked({ state: "ready", status }),
        (e) => setAsked({ state: "failed", detail: detailOf(e) }),
      ),
    [],
  );
  const show = useCallback(
    (running: EmbeddingProgress) =>
      setAsked((a) =>
        a.state === "ready" ? { ...a, status: { ...a.status, running } } : a,
      ),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `stage` only has it ask again, as the setup changes what there is
  useEffect(() => {
    if (inApp && shown) ask();
  }, [shown, stage, ask]);

  const running = asked.state === "ready" && asked.status.running !== null;
  useEffect(() => {
    if (!shown || !running) return;
    const timer = setInterval(ask, ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [shown, running, ask]);

  useEffect(() => {
    if (!inApp) return;
    const listening = listen<EmbeddingProgress>("embedding-progress", (e) =>
      show(e.payload),
    );
    return () => {
      listening.then(
        (stop) => stop(),
        () => {},
      );
    };
  }, [show]);

  const verify = () => {
    show({ received: 0, total: null, stage: "verify" });
    ask(true);
  };
  /** `asking` is whether the question whether to download is open. */
  const press = (button: Press) => {
    const next = pressed(asking, button);
    setAsking(next.asking);
    if (!next.start) return;
    const offer = asked.state === "ready" ? asked.status.offer : null;
    show({ received: 0, total: offer?.total ?? null, stage: "download" });
    // Why it stopped is in the next answer.
    invoke("embedding_install")
      .catch(() => {})
      .then(() => ask());
  };
  return { asked, ask, verify, asking, press };
}
