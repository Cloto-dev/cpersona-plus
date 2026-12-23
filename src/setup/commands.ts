// What the first-run setup asks of the app's process: one typed function for each
// command and progress event. A command that this build does not have is told apart
// from one that failed (`isMissing`), so its step can say so and the others go on.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppId, AppStatus, Plugin } from "../connections/apps";
import type { Stores } from "../process/data";

/** Whether the app's own CPersona is set up (provision.rs, `State`). */
export type Runtime =
  | { state: "ready" }
  | { state: "not_set_up" }
  | { state: "damaged" }
  /** `newer`: than the one this app installs, or not known to be older. */
  | { state: "other_version"; installed: string; newer: boolean };

/** How far a running setup of CPersona is; the amounts are null while not known. */
export interface RuntimeProgress {
  stage: "python" | "packages" | "launcher";
  done: number | null;
  total: number | null;
  unit: "bytes" | "packages" | null;
}

/** What `provision_state` answers. */
export interface RuntimeAnswer {
  state: Runtime;
  /** The setup that runs now in this app, if one does. */
  running: RuntimeProgress | null;
  /** The versions a setup installs. */
  cpersona: string;
  python: string;
}

/** How far a download of the model is, in bytes. */
export interface ModelProgress {
  received: number;
  total: number | null;
  stage: "download" | "verify";
}

/** What CPersona's own command says of the embedding model. */
export interface ModelAnswer {
  /** absent, outdated, incomplete, damaged or ready, as the command has it;
   *  not_set_up before there is a CPersona to ask; anything else is a CPersona
   *  that has no such command. */
  state: string;
  model?: string | null;
  /** The folder the model is kept in. */
  dir?: string | null;
  /** What a download would fetch, for the user to agree to. `statement` is the
   *  command's own sentence, for when the host or the size is not read from it. */
  offer?: {
    host: string | null;
    total: number | null;
    statement?: string;
  } | null;
  running?: ModelProgress | null;
}

/** An AI app, with why it cannot be connected when the build tells that. `not_set_up` is
 *  told only of an app that nothing else is in the way of: the setup offers it. */
export type AppRow = AppStatus & { blocked?: string | null };

/** The store the app and its connections use. */
export interface StoreInUse {
  home: string;
  path: string;
  exists: boolean;
  last_used: string | null;
  /** How its records are found: also by meaning, which is what the embedding model is
   *  for, or by their words alone, as the settings the app gives it have it; or as it is
   *  set from elsewhere, which the app does not decide. */
  search: "vectors" | "words" | "others";
  /** Whether a store that is given the app's settings alone, as a new one is, is searched by
   *  meaning too. */
  embeds: boolean;
  /** The store that is there already; null when there is none, and nothing to choose
   *  between. `apart`: the AI apps whose settings name another store, which they go on
   *  using. */
  existing: { path: string; last_used: string | null; apart: AppId[] } | null;
  /** The path a new store gets, or has when it was chosen before; `made`: its file is there
   *  since. */
  new: { path: string; made: boolean; apart: AppId[] };
}

/** How the store's service stands after the setup asked for it: it runs, it starts when
 *  an AI app next uses memory, or no AI app is connected that would start it. */
export type ServiceStart = "running" | "starts_on_use" | "no_app" | "held";

export interface Commands {
  runtimeState(): Promise<RuntimeAnswer>;
  runtimeInstall(): Promise<unknown>;
  modelStatus(verify: boolean): Promise<ModelAnswer>;
  modelInstall(): Promise<unknown>;
  apps(): Promise<AppRow[]>;
  /** `plugin` is the one the user was shown there: another marketplace's is removed only
   *  then. */
  connect(id: AppId, plugin: Plugin): Promise<Partial<AppRow> | null>;
  store(): Promise<StoreInUse>;
  /** Keeps the choice of the store at `path`, one of those `store` told of. */
  chooseStore(path: string): Promise<StoreInUse>;
  startService(): Promise<ServiceStart>;
  /** The stores a service runs for, or an AI app's settings name. */
  stores(): Promise<Pick<Stores, "stores">>;
  onRuntime(tell: (p: RuntimeProgress) => void): void;
  onModel(tell: (p: ModelProgress) => void): void;
}

export const commands: Commands = {
  runtimeState: () => invoke("provision_state"),
  runtimeInstall: () => invoke("provision_run"),
  modelStatus: (verify) => invoke("embedding_status", { verify }),
  modelInstall: () => invoke("embedding_install"),
  apps: () => invoke("connections_status"),
  connect: (id, plugin) => invoke("connect_app", { id, plugin }),
  store: () => invoke("setup_store"),
  chooseStore: (path) => invoke("setup_choose_store", { path }),
  startService: () => invoke("setup_service"),
  stores: () => invoke("services"),
  onRuntime: (tell) => {
    listen<RuntimeProgress>("provision-progress", (e) => tell(e.payload));
  },
  onModel: (tell) => {
    listen<ModelProgress>("embedding-progress", (e) => tell(e.payload));
  },
};

/** Whether `error` says that this build has no such command. */
export function isMissing(error: unknown): boolean {
  return typeof error === "string" && /^Command \S+ not found$/.test(error);
}
