// The overview of one CPersona's memories, for the memory screens.
import { invoke } from "@tauri-apps/api/core";
import { asApiError, type Overview, type Target } from "../api";
import { inApp } from "../platform";
import { sourceNow } from "../source";
import { type Loaded, overviewLoader } from "./loading";
import { readerOf } from "./ofSource";
import { renewal } from "./renew";

/** Reads that of `of` when it is asked to. */
export function overviewOf(of: Target, tell: (loaded: Loaded) => void) {
  const read = () =>
    readerOf(of)<Overview>("overview").then(
      (data): Loaded => ({ state: "ready", data }),
      (e): Loaded => ({ state: "failed", error: asApiError(e) }),
    );
  // The service that may have to make way is this computer's.
  if (of.kind === "remote") return overviewLoader(read, tell);
  const ready = renewal(
    () => (inApp ? invoke("service_renew") : Promise.resolve(false)),
    () => {
      if (sourceNow().kind === "local") overview.load();
    },
  );
  const overview = overviewLoader(() => ready().then(read), tell);
  return overview;
}
