#!/usr/bin/env node
// For a release: checks that the files the app is updated with are whole, and makes the
// `latest.json` that tells the app of them.
//
//   node scripts/update-feed.mjs check <folder> --version <version> --key <public key>
//   node scripts/update-feed.mjs make <folder> --version <version> --key <public key>
//     --url <address of the folder they are downloaded from> --output <file>
//     (--previous <the latest.json that is out> | --first)
//
// The folder has the files named as scripts/bundle.mjs names them, each with its signature
// beside it (`.sig`). The public key is the one in the app that people have, in the form of
// Tauri's settings (`plugins.updater.pubkey`): with a wrong one no copy of the app could be
// updated, and it shows nowhere else before somebody tries.

import { createHash, createPublicKey, verify } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { UPDATES } from "./bundle.mjs";

/** The oldest systems the app runs on. The app offers no update to an older one, which could
 *  not start it any more. */
export const REQUIRES = {
  // As in src-tauri/tauri.conf.json.
  macos: "14.0",
  // Windows 10 version 1709, the oldest that WebView2 runs on but for the long-term editions:
  // https://learn.microsoft.com/microsoft-edge/webview2/#supported-windows-versions
  windows: "10.0.16299",
  // That of Ubuntu 24.04, which the AppImage is built on.
  linux_glibc: "2.39",
};

/** The bytes that `text` is the base64 of; none where it is not wholly so, which the app
 *  refuses and Node.js reads past. */
function unpacked(text = "") {
  const bytes = Buffer.from(text, "base64");
  return bytes.toString("base64") === text ? bytes : Buffer.alloc(0);
}

/** What minisign wrote, which Tauri packs in base64 once more, as its lines. */
function lines(packed) {
  return unpacked(packed.trim()).toString("utf8").split(/\r?\n/);
}

/** A minisign key or signature: two letters for the kind, the key's id, and the rest. */
function parts(line, kind, length) {
  const bytes = unpacked(line);
  const isKind = bytes.subarray(0, 2).toString("latin1") === kind;
  if (!isKind || bytes.length !== 10 + length) return undefined;
  return { id: bytes.toString("hex", 2, 10), rest: bytes.subarray(10) };
}

/** The app's public key, from the form it has in Tauri's settings. */
export function readKey(packed) {
  const key = parts(lines(packed)[1], "Ed", 32);
  if (!key) throw new Error("this is not a public key of Tauri's updater");
  // What comes before the bytes of any Ed25519 key in the form Node.js reads.
  const before = Buffer.from("302a300506032b6570032100", "hex");
  const der = Buffer.concat([before, key.rest]);
  return {
    id: key.id,
    key: createPublicKey({ key: der, format: "der", type: "spki" }),
  };
}

/** Whether two public keys are one, in the form of Tauri's settings. */
export function isSameKey(a, b) {
  const [one, other] = [readKey(a), readKey(b)];
  return one.id === other.id && one.key.equals(other.key);
}

/** The public key that `program`, the bytes of the app's main program, checks updates with: the
 *  one that its copies go by, whatever the settings say that it was built from. */
export function keyIn(program) {
  // The app has it as it is in the settings: these words, the key's number, and the key.
  const begins = Buffer.from("untrusted comment: ")
    .toString("base64")
    .slice(0, 24);
  const found = new Set();
  let at = program.indexOf(begins);
  for (; at !== -1; at = program.indexOf(begins, at + 1)) {
    // Another text can follow without a break, so it is read as far as a key goes.
    const text = Buffer.from(
      program.toString("latin1", at, at + 400),
      "base64",
    );
    const key = /^[^\n]*\nRW[\w+/]{54}/.exec(text.toString("latin1"));
    if (key) found.add(Buffer.from(`${key[0]}\n`).toString("base64"));
  }
  if (found.size !== 1)
    throw new Error(
      `the app has ${found.size || "no"} ${found.size > 1 ? "keys" : "key"} for updates, and needs one`,
    );
  return [...found][0];
}

/** Why the app would refuse `file` with this signature, as its updater does; undefined when it
 *  takes it. */
export function refusal(file, packed, { id, key }, version) {
  const [, first, comment, second] = lines(packed);
  // `ED`: the file's BLAKE2b hash is signed, which is how Tauri signs.
  const signature = parts(first, "ED", 64);
  const about = /^trusted comment: (.*)$/.exec(comment ?? "")?.[1];
  if (!signature || about === undefined)
    return "has a signature that cannot be read";
  if (signature.id !== id) return "is signed with another key";
  const hash = createHash("blake2b512").update(file).digest();
  if (!verify(null, hash, key, signature.rest))
    return "is not the file that was signed";
  const global = Buffer.concat([signature.rest, Buffer.from(about)]);
  if (!verify(null, global, key, unpacked(second)))
    return "has a signature whose comment was changed";
  const signed = /(?:^|\t)version:([^\t]*)/.exec(about)?.[1];
  if (signed === undefined) return "is signed without a version";
  if (signed !== version) return `is signed as version ${signed}`;
  return undefined;
}

/** The signature of each system's file in `folder`, or an error that names all that is wrong. */
export async function check({ folder, version, key }) {
  const publicKey = readKey(key);
  const there = new Set(await readdir(folder));
  const isUpdate = /(-setup\.exe|\.AppImage|\.app\.tar\.gz)$/;
  const expected = new Map(
    Object.entries(UPDATES).map(([system, name]) => [name(version), system]),
  );
  const signatures = {};
  const problems = [];
  for (const name of [...there].sort()) {
    if (name.endsWith(".sig") && !there.has(name.slice(0, -".sig".length)))
      problems.push(`${name} is of a file that is missing`);
    if (!isUpdate.test(name)) continue;
    if (!expected.has(name)) {
      problems.push(`${name} is no name of version ${version}`);
      continue;
    }
    if (!there.has(`${name}.sig`)) {
      problems.push(`${name} has no signature`);
      continue;
    }
    const file = await readFile(path.join(folder, name));
    const signature = await readFile(path.join(folder, `${name}.sig`), "utf8");
    const why = refusal(file, signature, publicKey, version);
    if (why) problems.push(`${name} ${why}`);
    else signatures[expected.get(name)] = signature.trim();
  }
  if (problems.length === 0 && Object.keys(signatures).length === 0)
    problems.push("no file there is one the app is updated with");
  if (problems.length > 0) {
    throw new Error(
      `${folder} cannot be released:\n  ${problems.join("\n  ")}`,
    );
  }
  return signatures;
}

/** The `latest.json` for what is in `folder`, after `check`. `previous` is the one that is
 *  out, null for the first: a system it has must be there again, or the app would tell the
 *  people on it of an error instead of an update. */
export async function feed({ folder, version, key, url, previous }) {
  const base = new URL(url.endsWith("/") ? url : `${url}/`);
  if (base.protocol !== "https:")
    throw new Error(`${url} is not an https address`);
  const signatures = await check({ folder, version, key });
  if (previous !== null) {
    if (!previous?.platforms)
      throw new Error("the previous file has no platforms");
    const gone = Object.keys(previous.platforms).filter((s) => !signatures[s]);
    if (gone.length > 0) {
      throw new Error(
        `${folder} has nothing for ${gone.join(", ")}, which the previous version was for`,
      );
    }
  }
  const platforms = Object.fromEntries(
    Object.entries(signatures).map(([system, signature]) => {
      const name = encodeURIComponent(UPDATES[system](version));
      return [system, { url: new URL(name, base).href, signature }];
    }),
  );
  return { version, requires: REQUIRES, platforms };
}

async function main(args) {
  const text = { type: "string" };
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      version: text,
      key: text,
      url: text,
      output: text,
      previous: text,
      first: { type: "boolean" },
    },
  });
  const [command, folder] = positionals;
  const needed = { check: [], make: ["url", "output"] }[command];
  if (!needed || !folder) throw new Error("say check or make, and the folder");
  for (const name of ["version", "key", ...needed])
    if (!values[name]) throw new Error(`--${name} is missing`);
  const { version, key, url, output } = values;
  if (command === "check") {
    const systems = Object.keys(await check({ folder, version, key }));
    console.log(`version ${version} is whole for ${systems.join(", ")}`);
    return;
  }
  // Said and not guessed: a file that failed to download must not pass for the first release.
  if (!values.previous === !values.first)
    throw new Error(
      "name the latest.json that is out with --previous, or say --first",
    );
  const previous = values.first
    ? null
    : JSON.parse(await readFile(values.previous, "utf8"));
  const made = await feed({ folder, version, key, url, previous });
  await writeFile(output, `${JSON.stringify(made, null, 2)}\n`);
  console.log(
    `${output}: ${version} for ${Object.keys(made.platforms).join(", ")}`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`update-feed: ${error.message}`);
    process.exit(1);
  });
}
