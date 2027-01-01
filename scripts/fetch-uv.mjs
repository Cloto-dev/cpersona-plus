#!/usr/bin/env node
// Fetches the uv binary that the app bundles and runs to install Python and
// CPersona (src-tauri/src/provision.rs). The binary is not kept in git: this
// script downloads uv's release archive from GitHub, refuses it unless its
// SHA-256 matches the one pinned here, and only then unpacks the one file the
// app needs to src-tauri/binaries/, under the name Tauri's `externalBin` looks
// for (src-tauri/tauri.bundle.conf.json).
//
//   node scripts/fetch-uv.mjs                  # for this computer
//   node scripts/fetch-uv.mjs --target <triple>
//
// To move to another uv version, change UV_VERSION and every hash below to the
// digests GitHub lists for that release's assets, then run the setup tests.

import { createHash } from "node:crypto";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync, inflateRawSync } from "node:zlib";

export const UV_VERSION = "0.14.0";

/** The name the app looks for next to its own executable, before Tauri's target suffix. */
export const SIDECAR = "cpersona-plus-uv";

/** The folder the build takes the binary from. */
export const BINARIES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src-tauri",
  "binaries",
);

/** uv's release archive for each target the app is built for, with its SHA-256. */
export const ARCHIVES = {
  "aarch64-apple-darwin": {
    file: "uv-aarch64-apple-darwin.tar.gz",
    sha256: "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1",
  },
  "x86_64-apple-darwin": {
    file: "uv-x86_64-apple-darwin.tar.gz",
    sha256: "07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45",
  },
  "x86_64-pc-windows-msvc": {
    file: "uv-x86_64-pc-windows-msvc.zip",
    sha256: "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
  },
  "x86_64-unknown-linux-gnu": {
    file: "uv-x86_64-unknown-linux-gnu.tar.gz",
    sha256: "5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9",
  },
};

/** The target triple of the computer this runs on, or undefined if the app is not built for it. */
export function hostTarget(platform = process.platform, arch = process.arch) {
  const triples = {
    "darwin arm64": "aarch64-apple-darwin",
    "darwin x64": "x86_64-apple-darwin",
    "win32 x64": "x86_64-pc-windows-msvc",
    "linux x64": "x86_64-unknown-linux-gnu",
  };
  return triples[`${platform} ${arch}`];
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The address of a target's archive on uv's GitHub release. */
export function archiveUrl(target, version = UV_VERSION, archives = ARCHIVES) {
  return `https://github.com/astral-sh/uv/releases/download/${version}/${archives[target].file}`;
}

/** The name the binary takes in src-tauri/binaries/ for a target. */
export function sidecarName(target) {
  return `${SIDECAR}-${target}${target.includes("windows") ? ".exe" : ""}`;
}

function text(bytes, start, length) {
  const field = bytes.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString("utf8");
}

/** The contents of the regular file in a tar archive whose last path part is `name`. */
export function untar(tar, name) {
  let at = 0;
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const prefix = text(header, 345, 155);
    const entry = prefix
      ? `${prefix}/${text(header, 0, 100)}`
      : text(header, 0, 100);
    const size = Number.parseInt(text(header, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(header[156]);
    const start = at + 512;
    if ((type === "0" || type === "\0") && entry.split("/").pop() === name) {
      return Buffer.from(tar.subarray(start, start + size));
    }
    at = start + Math.ceil(size / 512) * 512;
  }
  throw new Error(`the archive has no file named ${name}`);
}

/** The contents of the file `name` at the top of a zip archive. */
export function unzip(zip, name) {
  // The end of central directory record: the last 22 bytes, unless a comment follows.
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("the archive is not a zip file");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50)
      throw new Error("the zip directory is damaged");
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (entry === name) {
      if (zip.readUInt32LE(local) !== 0x04034b50)
        throw new Error("the zip entry is damaged");
      const start =
        local +
        30 +
        zip.readUInt16LE(local + 26) +
        zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + packed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(
        `${name} is packed in a way this script does not read (method ${method})`,
      );
    }
    at += 46 + nameLength + extra + comment;
  }
  throw new Error(`the archive has no file named ${name}`);
}

/** The uv binary inside a target's release archive. */
export function extract(archive, target, archives = ARCHIVES) {
  if (archives[target].file.endsWith(".zip")) return unzip(archive, "uv.exe");
  return untar(gunzipSync(archive), "uv");
}

/**
 * Downloads a target's archive with `download`, checks it against the pinned hash
 * before anything is unpacked or written, and writes the binary into `outDir`.
 * A file is written under a temporary name and renamed, so a stopped run never
 * leaves part of a binary under the name the build looks for.
 */
export async function fetchUv({
  target,
  outDir,
  download,
  archives = ARCHIVES,
}) {
  const pin = archives[target];
  if (!pin) throw new Error(`no uv archive is pinned for ${target}`);
  const archive = await download(archiveUrl(target, UV_VERSION, archives));
  const actual = sha256(archive);
  if (actual !== pin.sha256) {
    throw new Error(
      `the SHA-256 of ${pin.file} is ${actual}, not the pinned ${pin.sha256}; nothing was written`,
    );
  }
  const binary = extract(archive, target, archives);
  await mkdir(outDir, { recursive: true });
  const dest = path.join(outDir, sidecarName(target));
  const partial = `${dest}.partial`;
  try {
    await writeFile(partial, binary);
    await chmod(partial, 0o755);
    await rename(partial, dest);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  return dest;
}

/** The bytes at `url`, or an error when it does not answer with them. */
export async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main(args) {
  const options = { target: { type: "string" } };
  const { target = hostTarget() } = parseArgs({ args, options }).values;
  if (!ARCHIVES[target]) {
    const known = Object.keys(ARCHIVES).join(", ");
    throw new Error(`pass --target with one of: ${known}`);
  }
  const dest = await fetchUv({ target, outDir: BINARIES, download });
  console.log(
    `uv ${UV_VERSION} for ${target}: ${path.relative(process.cwd(), dest)}`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`fetch-uv: ${error.message}`);
    process.exit(1);
  });
}
