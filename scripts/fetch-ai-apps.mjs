#!/usr/bin/env node
// Fetches the commands of the AI apps that the app connects, for the live test that
// connects them for real (`connections::write::tests::live` in src-tauri). It makes one
// folder for each way they can be installed: with npm, and, but on macOS, as the programs
// their makers' own installers put in place. Each has a home folder with the commands where that way puts
// them, and a file `apps` that names the AI apps they are of. Their names have a space and a
// letter that is not ASCII, as a user's folder can.
//
//   node scripts/fetch-ai-apps.mjs <folder>
//   CPERSONA_PLUS_AI_APPS=<folder> cargo test --locked \
//     connections::write::tests::live -- --ignored --nocapture
//
// None of them needs an account to edit its settings, which is all the test has them do.
// A program is refused unless its SHA-256 matches the one pinned here. To move to another
// version, change it here, and take the hashes from where the maker or winget lists them:
//
// - Claude Code: https://downloads.claude.ai/claude-code-releases/<version>/manifest.json
// - Codex: the digests of the release's assets on GitHub
// - Antigravity: the manifest its installer reads, which has SHA-512
// - Grok Build: winget's manifest for Windows; for Linux it was taken from the file

import { spawnSync } from "node:child_process";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { sha256, untar, unzip } from "./fetch-uv.mjs";

/** The npm packages, with the AI app each is of. */
export const PACKAGES = [
  { id: "code", name: "@anthropic-ai/claude-code", version: "2.1.358" },
  { id: "codex", name: "@openai/codex", version: "0.180.0" },
  { id: "grok", name: "@xai-official/grok", version: "1.0.116" },
];

const CLAUDE = "https://downloads.claude.ai/claude-code-releases/2.1.358";
const CODEX =
  "https://github.com/openai/codex/releases/download/rust-v0.180.0/codex-x86_64";
const AGY =
  "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.4-4620199824064512";
const GROK = "https://x.ai/cli/grok-1.0.116";

/**
 * The programs for each system: the AI app, the file and its SHA-256, the program's name
 * where the file is an archive, and where it is put in the home folder.
 */
export const PROGRAMS = {
  "win32 x64": [
    {
      id: "code",
      url: `${CLAUDE}/win32-x64/claude.exe`,
      sha256:
        "3aa9da6362ba934b2fd096415918aab8281aa8c9d0fd03341477de9fbfaf5454",
      to: ".local/bin/claude.exe",
    },
    {
      id: "codex",
      url: `${CODEX}-pc-windows-msvc.exe.zip`,
      sha256:
        "d2255d6a79415c27b146af88255f6ea66844340f9d225bc1dda47be851fcf271",
      inside: "codex-x86_64-pc-windows-msvc.exe",
      to: "AppData/Local/Programs/OpenAI/Codex/bin/codex.exe",
    },
    {
      id: "agy",
      url: `${AGY}/windows-x64/cli_windows_x64.exe`,
      sha256:
        "a96005a611213c9136a0d54c3b842076c2ee93ee7fd40455e24bd84da1203018",
      to: "AppData/Local/agy/bin/agy.exe",
    },
    {
      id: "grok",
      url: `${GROK}-windows-x86_64.exe`,
      sha256:
        "e99f48bc783ee5e0e1f07bb8be2b2501b95f51a877d8b62f21669f4a05940310",
      to: ".grok/bin/grok.exe",
    },
  ],
  "linux x64": [
    {
      id: "code",
      url: `${CLAUDE}/linux-x64/claude`,
      sha256:
        "b4867406bbf4053e627d466a46dde08b509962e4f0cd240deefc08ed440617d5",
      to: ".local/bin/claude",
    },
    {
      id: "codex",
      url: `${CODEX}-unknown-linux-musl.tar.gz`,
      sha256:
        "5e71d014a798f154f0bf569f7b3b580b6506ddc3981fadbe8c7947c9bb8ea008",
      inside: "codex-x86_64-unknown-linux-musl",
      to: ".local/bin/codex",
    },
    {
      id: "agy",
      url: `${AGY}/linux-x64/cli_linux_x64.tar.gz`,
      sha256:
        "67034c90fbd89a50bf474a1031c2aef8a4af9233ee9bab085a103636cd417ff0",
      inside: "antigravity",
      to: ".local/bin/agy",
    },
    {
      id: "grok",
      url: `${GROK}-linux-x86_64`,
      sha256:
        "96b7d436d7405eb8b4da5ad5fd9f97c900b8d63175682aa41db119a5ec1c29c0",
      to: ".grok/bin/grok",
    },
  ],
};

/**
 * The programs to fetch for a system. For macOS none are pinned, and npm's are all there is.
 * For any other system without them this fails, as the test would then try less than it says.
 */
export function programsFor(platform, arch) {
  if (platform === "darwin") return [];
  const programs = PROGRAMS[`${platform} ${arch}`];
  if (!programs)
    throw new Error(`no programs are pinned for ${platform} ${arch}`);
  return programs;
}

/** The program in a downloaded file, which is not opened unless it is the pinned one. */
export function programIn(bytes, { url, sha256: pinned, inside }) {
  const actual = sha256(bytes);
  if (actual !== pinned)
    throw new Error(
      `the SHA-256 of ${url} is ${actual}, not the pinned ${pinned}`,
    );
  if (!inside) return bytes;
  return url.endsWith(".zip")
    ? unzip(bytes, inside)
    : untar(gunzipSync(bytes), inside);
}

/** Puts each program where its maker's installer puts it in the home folder in `folder`. */
export async function fetchPrograms({ folder, programs, download }) {
  for (const program of programs) {
    const bytes = programIn(await download(program.url), program);
    const to = path.join(folder, "home", program.to);
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, bytes);
    await chmod(to, 0o755);
  }
  await writeFile(path.join(folder, "apps"), ids(programs));
}

const ids = (all) => all.map(({ id }) => id).join(" ");

/**
 * Installs the packages for the user whose home folder is in `folder`, with `npm`, which is
 * given its arguments and that home. On Windows they go where npm puts them by itself;
 * elsewhere to a folder of the user's own, which the shell's file puts on `PATH`.
 */
export async function installPackages({ folder, platform, npm }) {
  const home = path.join(folder, "home");
  const prefix = path.join(
    home,
    platform === "win32" ? "AppData/Roaming/npm" : ".npm-global",
  );
  await mkdir(prefix, { recursive: true });
  const wanted = PACKAGES.map(({ name, version }) => `${name}@${version}`);
  npm(
    [
      "install",
      "--global",
      "--no-audit",
      "--no-fund",
      "--prefix",
      prefix,
    ].concat(wanted),
    home,
  );
  if (platform !== "win32") {
    // Node.js too, as a version manager puts it there: Codex's command is a script for it.
    const node = path.dirname(process.execPath);
    const line = `export PATH="$HOME/.npm-global/bin:${node}:$PATH"\n`;
    for (const file of [".profile", ".zprofile"])
      await writeFile(path.join(home, file), line);
  }
  await writeFile(path.join(folder, "apps"), ids(PACKAGES));
}

/** Runs npm. On Windows it is a batch file, which only a shell starts. */
function npm(args, home) {
  const windows = process.platform === "win32";
  const run = spawnSync("npm", windows ? args.map((arg) => `"${arg}"`) : args, {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    shell: windows,
    stdio: "inherit",
  });
  if (run.status !== 0)
    throw new Error(`npm ${args[0]} ended with ${run.status ?? run.error}`);
}

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main([to]) {
  if (!to) throw new Error("pass the folder to make");
  const { platform, arch } = process;
  const programs = programsFor(platform, arch);
  const folder = path.resolve(to);
  const way = async (name, make) => {
    const own = path.join(folder, name);
    await rm(own, { recursive: true, force: true });
    await mkdir(own, { recursive: true });
    await make(own);
    console.log(own);
  };
  await way("with npm ü", (own) =>
    installPackages({ folder: own, platform, npm }),
  );
  if (programs.length)
    await way("as programs ü", (own) =>
      fetchPrograms({ folder: own, programs, download }),
    );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`fetch-ai-apps: ${error.message}`);
    process.exit(1);
  });
}
