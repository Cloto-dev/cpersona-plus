import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateRawSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  ARCHIVES,
  archiveUrl,
  extract,
  fetchUv,
  hostTarget,
  SIDECAR,
  sha256,
  sidecarName,
  untar,
  unzip,
} from "./fetch-uv.mjs";

/** A tar archive holding `files`, as uv's release archives do. */
function tar(files) {
  const blocks = [];
  for (const [name, body] of Object.entries(files)) {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write("0000755\0", 100);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("0", 156);
    header.write("ustar\0", 257);
    header.fill(" ", 148, 156);
    const sum = header.reduce((a, b) => a + b, 0);
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

/** A zip archive holding `files`, the first stored and the rest deflated. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  Object.entries(files).forEach(([name, body], i) => {
    const method = i === 0 ? 0 : 8;
    const data = method === 0 ? body : deflateRawSync(body);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(body.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  });
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const binary = Buffer.from("the uv binary\n".repeat(100));

const made = [];
async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), "fetch-uv-"));
  made.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    made.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

describe("the pinned archives", () => {
  it("pin every target the app is built for by a SHA-256", () => {
    expect(Object.keys(ARCHIVES).sort()).toEqual([
      "aarch64-apple-darwin",
      "x86_64-apple-darwin",
      "x86_64-pc-windows-msvc",
      "x86_64-unknown-linux-gnu",
    ]);
    for (const [target, pin] of Object.entries(ARCHIVES)) {
      expect(pin.sha256, target).toMatch(/^[0-9a-f]{64}$/);
      expect(pin.file, target).toBe(
        `uv-${target}.${target.includes("windows") ? "zip" : "tar.gz"}`,
      );
    }
    expect(archiveUrl("x86_64-unknown-linux-gnu")).toBe(
      "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-unknown-linux-gnu.tar.gz",
    );
  });

  it("are named for the computer this runs on", () => {
    expect(hostTarget("darwin", "arm64")).toBe("aarch64-apple-darwin");
    expect(hostTarget("win32", "x64")).toBe("x86_64-pc-windows-msvc");
    expect(hostTarget("linux", "x64")).toBe("x86_64-unknown-linux-gnu");
    expect(hostTarget("linux", "arm64")).toBeUndefined();
    expect(sidecarName("x86_64-pc-windows-msvc")).toBe(
      `${SIDECAR}-x86_64-pc-windows-msvc.exe`,
    );
    expect(sidecarName("aarch64-apple-darwin")).toBe(
      `${SIDECAR}-aarch64-apple-darwin`,
    );
  });
});

describe("unpacking", () => {
  it("takes uv out of a tar.gz and out of a zip", () => {
    const tarGz = gzipSync(
      tar({
        "uv-x86_64-unknown-linux-gnu/uvx": Buffer.from("uvx"),
        "uv-x86_64-unknown-linux-gnu/uv": binary,
      }),
    );
    expect(extract(tarGz, "x86_64-unknown-linux-gnu")).toEqual(binary);
    const packed = zip({ "uvx.exe": Buffer.from("uvx"), "uv.exe": binary });
    expect(extract(packed, "x86_64-pc-windows-msvc")).toEqual(binary);
    expect(unzip(zip({ "uv.exe": binary }), "uv.exe")).toEqual(binary);
  });

  it("refuses an archive without uv", () => {
    expect(() => untar(tar({ "a/uvx": Buffer.from("x") }), "uv")).toThrow(
      /no file named uv/,
    );
    expect(() => unzip(zip({ "uvx.exe": Buffer.from("x") }), "uv.exe")).toThrow(
      /no file named uv.exe/,
    );
  });
});

describe("fetching", () => {
  const target = "x86_64-unknown-linux-gnu";
  const archive = gzipSync(tar({ "uv-x86_64-unknown-linux-gnu/uv": binary }));
  const pinned = (sha) => ({
    [target]: { file: "uv-x86_64-unknown-linux-gnu.tar.gz", sha256: sha },
  });

  it("writes uv under the name the build looks for when the hash matches", async () => {
    const outDir = await folder();
    const asked = [];
    const dest = await fetchUv({
      target,
      outDir,
      archives: pinned(sha256(archive)),
      download: async (url) => {
        asked.push(url);
        return archive;
      },
    });
    expect(asked).toEqual([archiveUrl(target, undefined, pinned(""))]);
    expect(dest).toBe(path.join(outDir, `${SIDECAR}-${target}`));
    expect(await readFile(dest)).toEqual(binary);
    if (process.platform !== "win32")
      expect((await stat(dest)).mode & 0o111).toBe(0o111);
    expect(await readdir(outDir)).toEqual([`${SIDECAR}-${target}`]);
  });

  it("refuses a valid archive whose hash is not the pinned one, and writes nothing", async () => {
    const outDir = path.join(await folder(), "binaries");
    await expect(
      fetchUv({
        target,
        outDir,
        archives: pinned("0".repeat(64)),
        download: async () => archive,
      }),
    ).rejects.toThrow(/SHA-256 .* not the pinned 0{64}; nothing was written/);
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
  });

  it("refuses a target that has no pin", async () => {
    const outDir = await folder();
    await expect(
      fetchUv({
        target: "aarch64-unknown-linux-gnu",
        outDir,
        download: async () => archive,
      }),
    ).rejects.toThrow(/no uv archive is pinned/);
  });
});

describe("the scripts that take a target", () => {
  it("do nothing for this computer when another was meant", async () => {
    const run = (script, ...args) =>
      promisify(execFile)(process.execPath, [
        path.join(path.dirname(fileURLToPath(import.meta.url)), script),
        ...args,
      ]);
    await expect(run("fetch-uv.mjs", "--target=other")).rejects.toThrow(
      /pass --target with one of/,
    );
    for (const script of ["fetch-uv.mjs", "third-party.mjs"])
      await expect(run(script, "-t", "other"), script).rejects.toThrow(
        /Unknown option '-t'/,
      );
  });
});
