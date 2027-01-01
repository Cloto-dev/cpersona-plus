// The summary the settings screen's "report" section offers for a public page. It
// is put together from the facts named here and nothing else: each is a word of the
// app's own, a version that reads as one, or a store's path without the user's name.
// What the app's process answers besides (ports, times, settings) is never copied,
// and a fact the app does not have leaves its line out. One that was asked for and could
// not be had says so instead, as who reads the report would else take it for not asked.
import { APPS, type AppStatus, connsOf } from "../connections/apps";
import {
  evenPath,
  ordered,
  type Stores,
  serviceWord,
  shortPath,
} from "../process/data";
import { W } from "../words";

const SAYS = W.settings.report;

/** What the `computer` command answers. */
export interface Computer {
  system: string;
  version: string | null;
  arch: string;
}

/** What the `provision_state` command answers of whether CPersona is set up. */
export type Setup =
  | { state: "ready"; version: string }
  | { state: "not_set_up" }
  | { state: "damaged"; reason: string }
  | { state: "other_version"; installed: string };

/** Each is missing until the app has it, and when it could not be had. */
export interface Facts {
  /** The app's own version. */
  app?: string;
  computer?: Computer;
  setup?: Setup;
  stores?: Pick<Stores, "home" | "stores">;
  apps?: AppStatus[];
}

/** Stands for a name that cannot be shown. */
const HIDDEN = "***";

/** Why a setup counts as damaged, by the names src-tauri/src/provision.rs gives. */
const DAMAGE = [
  "unknown_launcher",
  "incomplete",
  "does_not_start",
  "changed",
  "launcher_fails",
];

/** `text` if it is a version: numbers, then at most a pre-release or the like. */
function version(text: string | null | undefined): string | null {
  const form =
    /^\d{1,8}(\.\d{1,8}){0,3}(-?(a|b|rc|alpha|beta|\.post|\.dev)\.?\d{1,4}){0,3}$/;
  return text && form.test(text) ? text : null;
}

/** `text` if it can be the name of a system or a kind of processor. A slash is in the
 *  names that end in "GNU/Linux", as Debian's does, and else in none. */
function systemName(text: string): string | null {
  return /^[A-Za-z][\w .+!-]{0,39}( GNU\/Linux)?$/.test(text) ? text : null;
}

/**
 * A store's path from the home folder on, or its file's name alone when it is
 * outside that folder. The user's name can also be a part of what is left, such as
 * a file named after its owner; the shorter form is then taken, or none.
 */
function storeName(file: string, home: string): string {
  // Characters that are not seen could break the line, or hide a name in it.
  const path = evenPath(file.replace(/\p{C}/gu, ""));
  const parts = (p: string) => p.split(/[/\\]/).filter(Boolean);
  const plain = (s: string) => s.normalize("NFKC").toLowerCase();
  const user = parts(home).pop();
  if (!user) return HIDDEN;
  const short = shortPath(path, home);
  const inHome = short !== path && !parts(path).includes("..");
  const name = [inHome ? short : "", parts(path).pop() ?? ""].find(
    (s) => s && !plain(s).includes(plain(user)),
  );
  return name ?? HIDDEN;
}

function setupLine(setup: Setup): string | null {
  switch (setup.state) {
    // Another version than this app's is set up all the same, and is named as
    // CPersona's version.
    case "ready":
    case "other_version":
      return SAYS.setUp;
    case "not_set_up":
      return SAYS.notSetUp;
    case "damaged":
      return DAMAGE.includes(setup.reason)
        ? SAYS.damagedBy(setup.reason)
        : SAYS.damaged;
    default:
      return null;
  }
}

/** The version of the CPersona the app set up; null where none is, or it is not told. */
export function installedVersion(setup: Setup | undefined): string | null {
  if (setup?.state === "ready") return version(setup.version);
  return setup?.state === "other_version" ? version(setup.installed) : null;
}

/** The connected AI apps. With none, null unless each app could be read and none has a
 *  CPersona from another install: such an app does use memory, and the report has no
 *  word for that. */
function appsLine(found: AppStatus[]): string | null {
  const connected = connsOf(found)
    .map((c, i) => {
      if (c.state === "on") return SAYS.connected(APPS[i].name);
      if (c.state === "pending") return SAYS.waits(APPS[i].name);
      return null;
    })
    .filter((s) => s !== null);
  if (connected.length) return SAYS.list(connected);
  return found.some((a) => a.unreadable || a.other) ? null : SAYS.none;
}

/** The summary's text, a line for each thing the app knows, and for each of `lost`, those it
 *  asked for and could not have. */
export function report(
  { app, computer, setup, stores, apps }: Facts,
  lost: (keyof Facts)[] = [],
): string {
  const listed = stores && ordered(stores.stores);
  // The CPersona whose memories the screens show, else the one the app set up. A
  // running one whose version is not known can be from another install, so the version
  // set up is not given for it.
  const shown = listed?.find((s) => s.chosen) ?? listed?.find((s) => s.running);
  const running = shown?.running ? shown : undefined;
  const cpersona = running ? version(running.version) : installedVersion(setup);
  const system = computer && systemName(computer.system);
  const arch = computer && systemName(computer.arch);
  const head = [
    lost.includes("app")
      ? SAYS.lostOf("CPersona+")
      : version(app) && `CPersona+ ${version(app)}`,
    cpersona && `CPersona ${cpersona}`,
    lost.includes("computer")
      ? SAYS.lostOf("OS")
      : system &&
        [system, version(computer.version), arch && `(${arch})`]
          .filter(Boolean)
          .join(" "),
  ];
  const line = (
    of: keyof Facts,
    name: string,
    value: string | null | undefined,
  ) => {
    const said = lost.includes(of) ? SAYS.lost : value;
    return said ? SAYS.line(name, said) : null;
  };
  return [
    head.filter(Boolean).join(" / "),
    line("setup", SAYS.names.setup, setup && setupLine(setup)),
    line(
      "stores",
      SAYS.names.services,
      listed &&
        SAYS.list(listed.map((s, i) => SAYS.service(serviceWord(s), i + 1))),
    ),
    line("apps", SAYS.names.apps, apps && appsLine(apps)),
    line(
      "stores",
      SAYS.names.stores,
      listed &&
        (SAYS.list(listed.map((s) => storeName(s.path, stores.home))) ||
          SAYS.none),
    ),
  ]
    .filter(Boolean)
    .join("\n");
}
