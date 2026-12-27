#!/usr/bin/env node
// Fetches the programs that Tauri's bundler makes an AppImage with. The bundler downloads them
// by itself and checks none, and one of them becomes the start of the AppImage. This puts each
// where the bundler looks for it first, and refuses any whose SHA-256 is not the one pinned here.
//
//   node scripts/fetch-appimage-tools.mjs <the target folder of Cargo>
//
// src-tauri/tauri.linux.conf.json has the bundler look in that folder (`useLocalToolsDir`), so
// the tools other apps are built with on this computer stay as they are.
//
// The names and versions are those in the bundler of the Tauri CLI named here
// (crates/tauri-bundler/src/bundle/linux/appimage/linuxdeploy.rs). A test fails when another
// CLI is installed: compare them, and then change the version. docs/development.md says what
// else comes from that CLI.

import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { download, sha256 } from "./fetch-uv.mjs";

export const TAURI_CLI = "2.13.1";

const GITHUB = "https://github.com";

/** Each tool: where the bundler looks for it, in the target folder, and where it is from. */
export const TOOLS = {
  // Starts the app inside the AppImage. The release has this one build and no version.
  appRun: {
    file: ".tauri/AppRun-x86_64",
    url: `${GITHUB}/tauri-apps/binary-releases/releases/download/apprun-old/AppRun-x86_64`,
    sha256: "f30140a43a0a59e46db21bdefdf749b9e9f2c6946e92afabbacf98b8ae73fb4f",
  },
  linuxdeploy: {
    file: ".tauri/linuxdeploy-07333c6-x86_64/linuxdeploy-07333c6-x86_64.AppImage",
    url: `${GITHUB}/tauri-apps/binary-releases/releases/download/linuxdeploy-07333c6/linuxdeploy-x86_64.AppImage`,
    sha256: "36a2d7e274d12e1050d0e9ecfe11d339ed54720b2bec464c286d53f8b07f5c62",
  },
  // The bundler takes this from the release "continuous", which is built again every month.
  // This is the newest release that stays. Its own code is the same as there.
  plugin: {
    file: ".tauri/linuxdeploy-plugin-appimage-x86_64/linuxdeploy-plugin-appimage.AppImage",
    url: `${GITHUB}/linuxdeploy/linuxdeploy-plugin-appimage/releases/download/1-alpha-20250213-1/linuxdeploy-plugin-appimage-x86_64.AppImage`,
    sha256: "992d502a248e14ab185448ddf6f6e7d25558cb84d4623c354c3af350c25fccb3",
  },
  // The first part of the AppImage itself, which mounts the rest. The plugin downloads it from
  // a "continuous" release too, unless `LDAI_RUNTIME_FILE` names a file.
  runtime: {
    file: ".tauri/appimage-runtime-20251108-x86_64",
    url: `${GITHUB}/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64`,
    sha256: "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
  },
};

/** Whether `file` is there with the content that is pinned. */
async function isThere(file, pin) {
  const found = await readFile(file).catch(() => undefined);
  return found !== undefined && sha256(found) === pin;
}

/**
 * Puts every tool in `targetDir`, with `download` for those that are not there or are not the
 * pinned ones, and gives what the bundler's environment needs besides. A tool that is refused
 * leaves nothing where the bundler looks, not even an older one that nobody checked.
 */
export async function fetchTools({ targetDir, download, tools = TOOLS }) {
  for (const { file, url, sha256: pin } of Object.values(tools)) {
    const dest = path.join(targetDir, file);
    if (await isThere(dest, pin)) continue;
    await rm(dest, { force: true });
    const tool = await download(url);
    const actual = sha256(tool);
    if (actual !== pin) {
      throw new Error(
        `the SHA-256 of ${url} is ${actual}, not the pinned ${pin}`,
      );
    }
    await mkdir(path.dirname(dest), { recursive: true });
    const partial = `${dest}.partial`;
    await writeFile(partial, tool);
    await chmod(partial, 0o755);
    await rename(partial, dest);
  }
  return { LDAI_RUNTIME_FILE: path.resolve(targetDir, tools.runtime.file) };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const targetDir = process.argv[2];
  Promise.resolve()
    .then(() => {
      if (!targetDir) throw new Error("name the target folder of Cargo");
      return fetchTools({ targetDir, download });
    })
    .then((env) => {
      for (const [name, value] of Object.entries(env))
        console.log(`${name}=${value}`);
    })
    .catch((error) => {
      console.error(`fetch-appimage-tools: ${error.message}`);
      process.exit(1);
    });
}
