// The screens' one way to the store: GET /api/v1/<route>. In the app the request
// goes through the app's own process, which finds the store's service and proves
// it before sending the token, or reaches the server on another computer that is
// asked for; in a browser it is an ordinary fetch.
import { invoke } from "@tauri-apps/api/core";
import { inApp } from "./platform";

export type ApiError =
  | { kind: "unreachable"; message: string }
  | { kind: "http"; status: number; message: string }
  // Of a server on another computer alone:
  /** The user has to sign in to it again. */
  | { kind: "auth_expired"; message: string }
  /** The system does not trust its certificate, or that of its sign-in server: something
   * answers there, and it is not known to be that. */
  | { kind: "untrusted"; message: string }
  /** It is a CPersona of this version, whose memories can be read once who runs it turns that
   * on (`CPERSONA_DASHBOARD_REMOTE`). AI apps can use it. */
  | { kind: "not_open"; version: string; message: string }
  /** It is a CPersona from before its memories could be read here, of this version where it
   * says one. AI apps can use it. */
  | { kind: "legacy_server"; version: string | null; message: string }
  /** It keeps the records of each user apart, and they cannot be read here yet. AI apps can
   * use it. */
  | { kind: "per_subject"; message: string }
  /** What was asked for is done for a store on this computer alone. */
  | { kind: "local_only"; message: string }
  /** No server is registered by that id. */
  | { kind: "unknown_remote"; message: string }
  /** It is registered, and this version of the app cannot read how: a later one did that. */
  | { kind: "unread_remote"; message: string }
  /** The system's store of secrets, which has the sign-in, cannot be used. */
  | { kind: "keychain_unavailable"; message: string };

/** Which CPersona is meant: this computer's, or the registered server of this id
 * (`remotes/api.ts`). */
export type Target = { kind: "local" } | { kind: "remote"; id: string };

/** Reads a route, of this computer's CPersona unless `target` names another. A server on
 * another computer is only read: what changes a store fails for one with "local_only". */
export async function apiGet<T>(
  route: string,
  query: Record<string, string> = {},
  target?: Target,
): Promise<T> {
  if (inApp) {
    return invoke<T>("api_get", {
      route,
      query: Object.entries(query),
      ...(target && { target }),
    });
  }
  if (target?.kind === "remote")
    throw {
      kind: "unknown_remote",
      message: "a browser's page reads the one store it is of",
    } satisfies ApiError;
  const qs = new URLSearchParams(query).toString();
  let response: Response;
  try {
    response = await fetch(`/api/v1/${route}${qs ? `?${qs}` : ""}`, {
      headers: { accept: "application/json" },
    });
  } catch (e) {
    throw { kind: "unreachable", message: String(e) } satisfies ApiError;
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body.error === "string" ? body.error : response.statusText;
    throw { kind: "http", status: response.status, message } satisfies ApiError;
  }
  return body as T;
}

export function asApiError(e: unknown): ApiError {
  if (e && typeof e === "object" && "kind" in e) return e as ApiError;
  return { kind: "unreachable", message: String(e) };
}

/** A memory as the overview lists it. */
export interface OverviewRow {
  id: number;
  agent_id: string;
  timestamp: string;
  recall_count: number;
  snippet: string;
}

/** What /api/v1/overview answers. */
export interface Overview {
  db: string;
  counts: {
    memories: number;
    episodes: number;
    entities: number;
    profiles: number;
  };
  span: [string | null, string | null];
  agents: { id: string; count: number; last: string }[];
  recent: OverviewRow[];
  recalled: OverviewRow[];
}

/** A memory as the list shows it. */
export interface MemoryRow {
  id: number;
  agent_id: string;
  project_id: string;
  channel: string;
  timestamp: string;
  snippet: string;
  recall_count: number;
  locked: boolean;
}

/** What /api/v1/memory answers: one memory in full. */
export interface Memory {
  id: number;
  agent_id: string;
  project_id: string;
  channel: string;
  content: string;
  timestamp: string;
  recall_count: number;
  last_recalled_at: string | null;
  locked: boolean;
}

/** What /api/v1/memories answers: one page, newest first, and how many there are. */
export interface MemoryPage {
  total: number;
  rows: MemoryRow[];
}

/** An episode as the list shows it: the summary of one conversation. */
export interface EpisodeRow {
  id: number;
  agent_id: string;
  project_id: string;
  channel: string;
  start_time: string | null;
  end_time: string | null;
  created_at: string;
  resolved: boolean;
  keywords: string;
  snippet: string;
}

/** What /api/v1/episode answers: one episode in full. */
export interface Episode extends Omit<EpisodeRow, "snippet"> {
  summary: string;
}
