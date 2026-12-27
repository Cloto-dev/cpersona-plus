#!/usr/bin/env node
// Makes the texts that go into the installers beside uv's license. One lists what the app is
// built of that others wrote, the Rust crates compiled into it and the npm packages in its
// screens, each with its license. The other has the notices of Rust's standard library, as the
// compiler comes with them. They are not kept in git: they follow from the two lock files and
// the compiler.
//
//   node scripts/third-party.mjs                   # for this computer
//   node scripts/third-party.mjs --target <triple>
//   node scripts/third-party.mjs --check           # for every target, and writes nothing
//
// It stops at a package that names no license, one that is not known to fit the app's own, or
// one whose text it cannot give.

import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ARCHIVES, hostTarget, UV_VERSION } from "./fetch-uv.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LICENSES = path.join(REPO, "src-tauri", "licenses");
/** Where the texts go in that folder, from which src-tauri/tauri.bundle.conf.json takes them. */
const LIST = "third-party.txt";
const LIBRARY = "rust/COPYRIGHT-library.html";
/** Where uv's license is there. */
const UV = "uv/LICENSE-MIT";

/** What the list begins with. It says what it is not of, and where to look for that. */
const BEGINNING = `CPersona+ is built with the work of others. This names the Rust crates and the npm packages in
it, each with its license and where its source is, and then gives the texts of the licenses.

These are in it too, and are not named below:

- Rust's standard library, under the MIT or the Apache 2.0 license. Its notices, and those of
  what it is built of, are in ${LIBRARY}, beside this file.
- uv ${UV_VERSION}, a program of its own, under the MIT or the Apache 2.0 license. Its license is in
  ${UV}, and the crates it is built of are named in
  https://github.com/astral-sh/uv/blob/${UV_VERSION}/Cargo.lock
- In the AppImage for Linux, the program that starts it, whose licenses are named in
  https://github.com/AppImage/type2-runtime/blob/main/LICENSE, and libraries of the system it is
  built on, Ubuntu 24.04, among them WebKitGTK, GTK and GLib, under the LGPL and other licenses.
  The notices of each package are in usr/share/doc in the AppImage, and the licenses that they
  name in usr/share/common-licenses. Started with --appimage-extract, the AppImage takes out all
  that is in it. The source of the packages is at https://launchpad.net/ubuntu
`;

/** The licenses, by their SPDX names, of which the work can be part of a work under
 *  AGPL-3.0-only. For another one, find out first: https://www.gnu.org/licenses/license-list.html */
const FITTING = new Set([
  "0BSD",
  "Apache-2.0",
  "BSD-3-Clause",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
]);

/** The licenses whose standard text is in src-tauri/licenses/standard, for a package that names
 *  its license and comes without the text. */
const STANDARD = ["MIT", "BSD-3-Clause", "MPL-2.0"];

/** What a package brings along that neither its license nor its files tell of. */
const BROUGHT = {
  // Microsoft's library that finds WebView2, from its WebView2 SDK 1.0.3800.47.
  "webview2-com-sys": "webview2/LICENSE.txt",
};

/** A folder of a package that is not built into the app. */
const NOT_BUILT = {
  // The source of D-Bus. The crate uses the system's, but with a feature that is not on.
  "libdbus-sys": "vendor",
};

/** Whether a choice among `licenses` meets an SPDX expression; not where it cannot be read.
 *  Cargo's old `/` is an `OR`. */
export function fits(expression, licenses = FITTING) {
  const words =
    expression
      .replaceAll("/", " OR ")
      // An exception is part of a name, so a license with one is another license.
      .replace(/\s+WITH\s+/g, "+WITH+")
      .match(/[()]|[^\s()]+/g) ?? [];
  let at = 0;
  const one = () => {
    const word = words[at++];
    if (word !== "(") return licenses.has(word);
    const inside = any();
    return words[at++] === ")" && inside;
  };
  const all = () => {
    let met = one();
    while (words[at] === "AND" && ++at) met = one() && met;
    return met;
  };
  const any = () => {
    let met = all();
    while (words[at] === "OR" && ++at) met = all() || met;
    return met;
  };
  const met = any();
  return met && at === words.length;
}

/** The crates compiled into the app, from what `cargo metadata` tells of one target: neither
 *  what only tests or build scripts use, nor macros, which run in the compiler. */
export function crates({ packages, resolve }) {
  const byId = new Map(packages.map((p) => [p.id, p]));
  const nodes = new Map(resolve.nodes.map((n) => [n.id, n]));
  const isMacro = (id) =>
    byId.get(id).targets.some((t) => t.kind.includes("proc-macro"));
  const found = new Set([resolve.root]);
  for (const id of found) {
    for (const dep of nodes.get(id).deps) {
      const isBuiltIn = dep.dep_kinds.some((k) => k.kind === null);
      if (isBuiltIn && !isMacro(dep.pkg)) found.add(dep.pkg);
    }
  }
  found.delete(resolve.root);
  return [...found].map((id) => {
    const { name, version, license, authors, manifest_path } = byId.get(id);
    const page = `https://crates.io/crates/${name}/${version}`;
    const dir = path.dirname(manifest_path);
    return { name, version, license, authors, dir, page };
  });
}

/** The npm packages in the app's screens, from package-lock.json, as they are installed. */
export async function npmPackages(repo = REPO) {
  const read = async (...at) =>
    JSON.parse(await readFile(path.join(repo, ...at), "utf8"));
  const lock = await read("package-lock.json");
  const inScreens = Object.keys(lock.packages).filter(
    (at) => at && !lock.packages[at].dev,
  );
  return Promise.all(
    inScreens.map(async (at) => {
      const { name, version, license, author } = await read(at, "package.json");
      const page = `https://www.npmjs.com/package/${name}/v/${version}`;
      const authors = [author?.name ?? author].filter(Boolean);
      return {
        name,
        version,
        license,
        authors,
        dir: path.join(repo, at),
        page,
      };
    }),
  );
}

/** The texts of a package's licenses: those it comes with, of its parts too, the standard one of
 *  the license it names where its own is not among these, and that of what it brings along. */
async function textsOf(p) {
  const { name, dir } = p;
  const isLicense = (file) =>
    /^(licen[cs]e|copying|copyright|notice|unlicense|third[-_]party)/i.test(
      file,
    ) && !/\.(rs|spdx)$/.test(file);
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  const apart = NOT_BUILT[name] && path.join(dir, NOT_BUILT[name]);
  const paths = files
    .filter((f) => f.isFile() && isLicense(f.name))
    .map((f) => path.join(f.parentPath, f.name))
    .filter((file) => !apart || !file.startsWith(apart + path.sep))
    .sort();
  const read = (file) => readFile(file, "utf8");
  const texts = await Promise.all(paths.map(read));
  // A part's license is in the part's folder, or named for that. A notice alone is no license.
  const isOwn = (file) =>
    path.dirname(file) === dir &&
    /^(licen[cs]e|copying|unlicense)(?!.*third)/i.test(path.basename(file));
  if (!paths.some(isOwn)) texts.push(await standardText(p));
  if (BROUGHT[name]) texts.push(await read(path.join(LICENSES, BROUGHT[name])));
  return texts;
}

/** The standard text of the license a package names; undefined where there is none. */
async function standardText({ name, license, authors }) {
  const id = STANDARD.find((id) => fits(license, new Set([id])));
  if (!id) return undefined;
  const text = await readFile(
    path.join(LICENSES, "standard", `${id}.txt`),
    "utf8",
  );
  const holders = authors.join(", ") || `the authors of ${name}`;
  return text.replace(/<year> <[^>]+>/, () => holders);
}

/** One text with all of `packages`, or an error that names every one it cannot have. */
export async function notices(packages) {
  const problems = [];
  const byText = new Map();
  const listed = packages
    .map((p) => ({ ...p, title: `${p.name} ${p.version}` }))
    .sort((a, b) => (a.title < b.title ? -1 : 1));
  for (const p of listed) {
    if (typeof p.license !== "string" || !p.license) {
      problems.push(`${p.title} names no license`);
      continue;
    }
    if (!fits(p.license)) {
      problems.push(`${p.title} is under ${p.license}`);
      continue;
    }
    for (const text of await textsOf(p)) {
      if (!text?.trim()) {
        problems.push(`${p.title} comes without the text of ${p.license}`);
        continue;
      }
      // One text for all that share it, wherever its lines are broken.
      const key = text.replace(/\s+/g, " ").trim();
      if (!byText.has(key)) byText.set(key, { text, titles: new Set() });
      byText.get(key).titles.add(p.title);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `these cannot go into the app as it is licensed:\n  ${problems.join("\n  ")}`,
    );
  }
  const rule = "=".repeat(80);
  const blocks = [...byText.values()].map(
    ({ text, titles }) =>
      `${rule}\nFor ${[...titles].join(", ")}:\n\n${text.replaceAll("\r\n", "\n").trim()}\n`,
  );
  return [
    BEGINNING,
    ...listed.map((p) => `${p.title} (${p.license})\n    ${p.page}`),
    "",
    ...blocks,
  ].join("\n");
}

/** The packages in the app that is built for `target`. */
export async function packagesFor(target) {
  const manifest = path.join(REPO, "src-tauri", "Cargo.toml");
  const asked = ["metadata", "--format-version", "1", "--locked"];
  const about = execFileSync(
    "cargo",
    [...asked, "--filter-platform", target, "--manifest-path", manifest],
    {
      encoding: "utf8",
      maxBuffer: 2 ** 28,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  return [...crates(JSON.parse(about)), ...(await npmPackages())];
}

/** The notices of the standard library that the compiler in `sysroot` puts into the app. */
export async function libraryNotices(sysroot = usedSysroot()) {
  const file = path.join(sysroot, "share/doc/rust/COPYRIGHT-library.html");
  return readFile(file, "utf8").catch(() => {
    throw new Error(
      `there is no ${file}, which rustup installs with the compiler`,
    );
  });
}

/** The folder of the compiler that the app is built with. */
function usedSysroot() {
  const cwd = path.join(REPO, "src-tauri");
  const asked = ["--print", "sysroot"];
  return execFileSync("rustc", asked, { cwd, encoding: "utf8" }).trim();
}

/** Writes the texts for an app of `packages`, and gives their places in the folder. */
export async function write(packages, sysroot, folder = LICENSES) {
  const texts = {
    [LIST]: await notices(packages),
    [LIBRARY]: await libraryNotices(sysroot),
  };
  for (const [name, text] of Object.entries(texts)) {
    const file = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return Object.keys(texts);
}

/** Writes the texts for the app that is built for `target`. */
export async function writeNotices(target) {
  return write(await packagesFor(target));
}

async function main(args) {
  // Another word is refused, as the text would be made for another system than was meant.
  const { check, target = hostTarget() } = parseArgs({
    args,
    options: { check: { type: "boolean" }, target: { type: "string" } },
  }).values;
  if (check) {
    await libraryNotices();
    for (const target of Object.keys(ARCHIVES)) {
      const packages = await packagesFor(target);
      await notices(packages);
      console.log(`${target}: ${packages.length} packages, all fit`);
    }
    return;
  }
  if (!target) throw new Error("pass --target with a Rust target");
  for (const name of await writeNotices(target))
    console.log(path.relative(process.cwd(), path.join(LICENSES, name)));
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`third-party: ${error.message}`);
    process.exit(1);
  });
}
