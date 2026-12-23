// The store the screens read from, as its service names it, and how a path is shown.
import { homeDir } from "@tauri-apps/api/path";
import { apiGet } from "../api";
import { inApp } from "../platform";

/** The home folder paths are shortened against; "" where there is none to ask for. */
export async function askHome(): Promise<string> {
  return inApp ? homeDir().catch(() => "") : "";
}

/** The path of the store's file; null when its service does not say. */
export async function askStore(): Promise<string | null> {
  const instance = await apiGet<{ store?: unknown }>("instance").catch(
    () => null,
  );
  return typeof instance?.store === "string" ? instance.store : null;
}
