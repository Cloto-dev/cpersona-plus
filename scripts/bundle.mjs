#!/usr/bin/env node
// Builds the installers for one system: fetches what goes into them, runs Tauri's bundler, and
// names the files.
//
//   npm run bundle                          # for this computer
//   npm run bundle -- --target <triple>
//
// Everything after `--` goes to `tauri build`, whose options these are.

import { execFileSync } from "node:child_process";
import { readdir, readFile, rename } from "node:fs/promises";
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
function cargoTarget() {
  const manifest = path.join(REPO, "src-tauri", "Cargo.toml");
  const asked = ["metadata", "--format-version", "1", "--no-deps"];
  const about = execFileSync("cargo", [...asked, "--manifest-path", manifest], {
    encoding: "utf8",
    maxBuffer: 2 ** 28,
  });
  return JSON.parse(about).target_directory;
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

/** Makes the installers as `args` say, which are for `tauri build`, and gives where they are. */
export async function bundle(args, steps = STEPS) {
  // In every way that Tauri reads them. The rest is Tauri's own affair.
  const { target, debug } = parseArgs({
    args,
    strict: false,
    options: {
      target: { type: "string", short: "t" },
      debug: { type: "boolean", short: "d" },
    },
  }).values;
  const system = target ?? hostTarget();
  if (!ARCHIVES[system]) {
    const known = Object.keys(ARCHIVES).join(", ");
    throw new Error(`the app is built for ${known}`);
  }
  const targetDir = steps.cargoTarget();
  const profile = debug ? "debug" : "release";
  const bundles = path.join(targetDir, target ?? "", profile, "bundle");
  const isLinux = system.includes("linux");
  await steps.fetchUv({ target: system, outDir: BINARIES, download });
  await steps.writeNotices(system);
  const tools = isLinux ? await steps.fetchTools({ targetDir, download }) : {};
  const tauri = ["node_modules", "@tauri-apps", "cli", "tauri.js"];
  const config = path.join("src-tauri", "tauri.bundle.conf.json");
  steps.run(
    process.execPath,
    [path.join(REPO, ...tauri), "build", "--config", config, ...args],
    { cwd: REPO, env: { ...process.env, ...tools }, stdio: "inherit" },
  );
  if (isLinux) {
    const made = path.join(bundles, "appimage");
    await steps.checkTools({ targetDir, made });
  }
  const settings = path.join(REPO, "src-tauri", "tauri.conf.json");
  const { productName, version } = JSON.parse(await readFile(settings, "utf8"));
  return nameInstallers(bundles, { productName, version, target: system });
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
