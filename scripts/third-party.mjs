#!/usr/bin/env node
// Makes the text that goes into the installers beside uv's license: what the app is built of
// that others wrote, the Rust crates compiled into it and the npm packages in its screens, each
// with its license. The text is not kept in git: it follows from the two lock files.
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
import { ARCHIVES, hostTarget } from "./fetch-uv.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LICENSES = path.join(REPO, "src-tauri", "licenses");
/** Where the text goes, and where src-tauri/tauri.bundle.conf.json takes it from. */
export const OUTPUT = path.join(LICENSES, "third-party.txt");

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

/** The texts of a package's licenses: those it comes with, of its parts too, or the standard
 *  one of the license it names, and that of what it brings along. */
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
  const own = await Promise.all(paths.map(read));
  if (own.length === 0) own.push(await standardText(p));
  if (BROUGHT[name]) own.push(await read(path.join(LICENSES, BROUGHT[name])));
  return own;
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
    "CPersona+ is built with the work of others. This names each part, its license and where its",
    "source is, and then gives the texts of the licenses.\n",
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

/** Writes the text for `target`, and gives how many packages are in it. */
export async function writeNotices(target, output = OUTPUT) {
  const packages = await packagesFor(target);
  const text = await notices(packages);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, text);
  return packages.length;
}

async function main(args) {
  if (args.includes("--check")) {
    for (const target of Object.keys(ARCHIVES)) {
      const packages = await packagesFor(target);
      await notices(packages);
      console.log(`${target}: ${packages.length} packages, all fit`);
    }
    return;
  }
  const at = args.indexOf("--target");
  const target = at === -1 ? hostTarget() : args[at + 1];
  if (!target) throw new Error("pass --target with a Rust target");
  const count = await writeNotices(target);
  console.log(`${count} packages: ${path.relative(process.cwd(), OUTPUT)}`);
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
