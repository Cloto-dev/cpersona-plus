#!/usr/bin/env node
// Builds the installers for one system: fetches what goes into them, runs Tauri's bundler, and
// names the files.
//
//   npm run bundle                          # for this computer
//   npm run bundle -- --target <triple>
//
// Everything after `--` goes to `tauri build`, whose options these are.

import { execFileSync } from "node:child_process";
import {
  access,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkTools, fetchTools } from "./fetch-appimage-tools.mjs";
import {
  ARCHIVES,
  BINARIES,
  download,
  fetchUv,
  hostTarget,
} from "./fetch-uv.mjs";
import { appleSettings, notarize } from "./mac-files.mjs";
import { writeNotices } from "./third-party.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** What every file begins with that people download. Tauri begins them with the app's name, and
 *  has no setting for that; the `+` in it is another character in some addresses. */
const FILES_NAME = "CPersona-plus";

/** The file an app is updated with, for each system as Tauri's updater names it. */
export const UPDATES = {
  "darwin-aarch64": (version) => `${FILES_NAME}_${version}_aarch64.app.tar.gz`,
  "darwin-x86_64": (version) => `${FILES_NAME}_${version}_x64.app.tar.gz`,
  "linux-x86_64": (version) => `${FILES_NAME}_${version}_amd64.AppImage`,
  "windows-x86_64": (version) => `${FILES_NAME}_${version}_x64-setup.exe`,
};

/** Every file that people install the app with, for each system. */
export const INSTALLERS = {
  "darwin-aarch64": (version) => `${FILES_NAME}_${version}_aarch64.dmg`,
  "darwin-x86_64": (version) => `${FILES_NAME}_${version}_x64.dmg`,
  "linux-x86_64": UPDATES["linux-x86_64"],
  "windows-x86_64": UPDATES["windows-x86_64"],
};

/** The name to give a file that Tauri made; undefined for one that is no installer. */
export function plainName(file, { productName, version, target }) {
  if (!file.startsWith(productName)) return undefined;
  const rest = file.slice(productName.length);
  // The Mac app's archive is named alike for every version and both kinds of Mac.
  const isArchive = rest.startsWith(".app.tar.gz");
  const arch = target.startsWith("aarch64") ? "aarch64" : "x64";
  return `${FILES_NAME}${isArchive ? `_${version}_${arch}` : ""}${rest}`;
}

/** Names the installers in `bundles`, the bundler's folder, and their signatures, and gives
 *  where they are. A signature covers what is in a file and not its name. */
export async function nameInstallers(bundles, app) {
  const named = [];
  for (const kind of ["nsis", "appimage", "dmg", "macos"]) {
    const dir = path.join(bundles, kind);
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    // The folders are the app itself and what the AppImage is made from.
    for (const { name } of entries.filter((entry) => entry.isFile())) {
      const to = plainName(name, app);
      if (!to) continue;
      await rename(path.join(dir, name), path.join(dir, to));
      named.push(path.join(dir, to));
    }
  }
  if (named.length === 0)
    throw new Error(`there is no installer in ${bundles}`);
  return named;
}

/** The folder Cargo builds into, wherever its settings put it. */
export function cargoTarget() {
  const manifest = path.join(REPO, "src-tauri", "Cargo.toml");
  const asked = ["metadata", "--format-version", "1", "--no-deps"];
  const about = execFileSync("cargo", [...asked, "--manifest-path", manifest], {
    encoding: "utf8",
    maxBuffer: 2 ** 28,
  });
  return JSON.parse(about).target_directory;
}

/** The folder the bundler leaves the installers in, of a build with `target` or without. */
export function bundlesOf(targetDir, target, isDebug) {
  const profile = isDebug ? "debug" : "release";
  return path.join(targetDir, target ?? "", profile, "bundle");
}

/** The app's name and version, as Tauri has them once `configs` are put over the settings. */
async function namesOf(configs) {
  const files = [path.join("src-tauri", "tauri.conf.json"), ...configs];
  const texts = await Promise.all(
    files.map((config) =>
      config.trim().startsWith("{")
        ? config
        : readFile(path.resolve(REPO, config), "utf8"),
    ),
  );
  const { productName, version } = Object.assign(
    {},
    ...texts.map((text) => JSON.parse(text)),
  );
  return { productName, version };
}

/** Packs the Mac app in `bundles` into the archive that an app there is updated with. Tauri makes
 *  the same, but only where it can sign it with the key for updates, which no build is to have. */
async function archiveApp(bundles, productName, run) {
  const app = `${productName}.app`;
  const dir = path.join(bundles, "macos");
  // The bundler takes it away again where only the disk image was asked for.
  if (await access(path.join(dir, app)).catch(() => true)) return;
  // Without what macOS notes of each file, which would go in as files of their own, and break the
  // app's signature.
  const plain = ["--no-mac-metadata", "--no-xattrs"];
  run("/usr/bin/tar", [
    ...["-czf", path.join(dir, `${app}.tar.gz`), ...plain],
    ...["-C", dir, app],
  ]);
}

/** What the steps are taken with. A test has its own, as these download and build. */
const STEPS = {
  cargoTarget,
  fetchUv,
  writeNotices,
  fetchTools,
  checkTools,
  run: execFileSync,
};

/** Makes the installers as `args` say, which are for `tauri build`, and gives where they are.
 *
 *  A release has the two parts of it made one after the other: `compile` builds the app, which
 *  runs code of every package that is in it, and `pack` makes the installers of that program.
 *  For a Mac each part has a computer of its own, as what signs the app is to be kept from all
 *  that code. So `pack` takes nothing but the program from the first. */
export async function bundle(args, steps = STEPS, part = undefined) {
  // In every way that Tauri reads them. The rest is Tauri's own affair.
  const { target, debug, config } = parseArgs({
    args,
    strict: false,
    options: {
      target: { type: "string", short: "t" },
      debug: { type: "boolean", short: "d" },
      config: { type: "string", short: "c", multiple: true, default: [] },
    },
  }).values;
  const system = target ?? hostTarget();
  if (!ARCHIVES[system]) {
    const known = Object.keys(ARCHIVES).join(", ");
    throw new Error(`the app is built for ${known}`);
  }
  const { productName, version } = await namesOf(config);
  const targetDir = steps.cargoTarget();
  const bundles = bundlesOf(targetDir, target, debug);
  const isLinux = system.includes("linux");
  await steps.fetchUv({ target: system, outDir: BINARIES, download });
  await steps.writeNotices(system);
  const how = { compile: ["build", "--no-bundle"], pack: ["bundle"] };
  const command = [
    path.join(REPO, "node_modules", "@tauri-apps", "cli", "tauri.js"),
    ...(how[part] ?? ["build"]),
    ...["--config", path.join("src-tauri", "tauri.bundle.conf.json")],
    ...args,
  ];
  const tauri = (env) =>
    steps.run(process.execPath, command, { cwd: REPO, env, stdio: "inherit" });
  if (part === "compile") {
    tauri(process.env);
    return [];
  }
  const away = await mkdtemp(path.join(tmpdir(), "cpersona-plus-bundle-"));
  try {
    const env = await appleSettings(process.env, away);
    if (isLinux)
      Object.assign(env, await steps.fetchTools({ targetDir, download }));
    tauri(env);
    if (isLinux) {
      const made = path.join(bundles, "appimage");
      await steps.checkTools({ targetDir, made });
    }
    if (system.includes("darwin"))
      await archiveApp(bundles, productName, steps.run);
    const app = { productName, version, target: system };
    const named = await nameInstallers(bundles, app);
    for (const file of named)
      if (file.endsWith(".dmg")) notarize(file, env, steps.run);
    return named;
  } finally {
    await rm(away, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  bundle(process.argv.slice(2))
    .then((files) => {
      const list = files.map((file) => `  ${file}`).join("\n");
      console.log(`The installers:\n${list}`);
    })
    .catch((error) => {
      console.error(`bundle: ${error.message}`);
      process.exit(1);
    });
}
