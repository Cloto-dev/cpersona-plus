// The app's version: in which order versions come, and the files that state the app's own.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The parts of a version such as 1.0.0 or 1.0.0-beta.1, or an error. What follows a `+` is
 *  refused, though it can be part of a version: two that differ in it alone are the same to the
 *  updater, and it would be in the names of the files. */
function parts(version) {
  const number = "(?:0|[1-9]\\d*)";
  const word = `(?:${number}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`;
  const form = `^(${number})\\.(${number})\\.(${number})(?:-(${word}(?:\\.${word})*))?$`;
  const found = new RegExp(form).exec(version);
  if (!found)
    throw new Error(`"${version}" is no version such as 1.0.0 or 1.0.0-beta.1`);
  return { numbers: found.slice(1, 4).map(Number), pre: found[4]?.split(".") };
}

/** The version, or an error where it is none. */
export function version(text) {
  parts(text);
  return text;
}

export function isVersion(text) {
  try {
    parts(text);
    return true;
  } catch {
    return false;
  }
}

export function isPrerelease(version) {
  return parts(version).pre !== undefined;
}

/** Below zero where `a` comes before `b`, above it where it comes after: the order of Semantic
 *  Versioning (https://semver.org/#spec-item-11), which the app goes by too. */
export function compare(a, b) {
  const [one, other] = [parts(a), parts(b)];
  for (const [at, number] of one.numbers.entries())
    if (number !== other.numbers[at]) return number - other.numbers[at];
  if (!one.pre || !other.pre) return Number(!one.pre) - Number(!other.pre);
  for (const [at, word] of one.pre.entries()) {
    const against = other.pre[at];
    if (against === undefined) return 1;
    if (word === against) continue;
    const [isNumber, isOtherNumber] = [word, against].map((w) =>
      /^\d+$/.test(w),
    );
    if (isNumber && isOtherNumber) return Number(word) - Number(against);
    // A number comes before a word.
    if (isNumber !== isOtherNumber) return isNumber ? -1 : 1;
    return word < against ? -1 : 1;
  }
  return one.pre.length - other.pre.length;
}

/** What each file says that states the app's version. */
export async function stated(repo = REPO) {
  const read = (...at) => readFile(path.join(repo, ...at), "utf8");
  const lock = JSON.parse(await read("package-lock.json"));
  const inTable = (text, head) => {
    const table = text.slice(text.indexOf(head) + head.length).split("\n[")[0];
    return text.includes(head)
      ? /^version = "(.*)"$/m.exec(table)?.[1]
      : undefined;
  };
  return {
    "package.json": JSON.parse(await read("package.json")).version,
    "package-lock.json": lock.version,
    'packages[""] of package-lock.json': lock.packages[""].version,
    "src-tauri/Cargo.toml": inTable(
      await read("src-tauri", "Cargo.toml"),
      "[package]\n",
    ),
    "src-tauri/Cargo.lock": inTable(
      await read("src-tauri", "Cargo.lock"),
      '[[package]]\nname = "cpersona-plus"\n',
    ),
    "src-tauri/tauri.conf.json": JSON.parse(
      await read("src-tauri", "tauri.conf.json"),
    ).version,
  };
}

/** The app's version, or an error where the files that state it do not agree. */
export async function ownVersion(repo = REPO) {
  const all = Object.entries(await stated(repo));
  const [[, first]] = all;
  if (all.some(([, says]) => says !== first)) {
    const list = all.map(([file, says]) => `  ${file}: ${says}`).join("\n");
    throw new Error(`these files do not state one version:\n${list}`);
  }
  return version(first);
}
