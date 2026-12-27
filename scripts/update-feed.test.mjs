import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UPDATES } from "./bundle.mjs";
import { check, feed, REQUIRES, readKey } from "./update-feed.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauri = path.join(repo, "node_modules/@tauri-apps/cli/tauri.js");
const script = path.join(repo, "scripts/update-feed.mjs");
const VERSION = "1.0.0-beta.1";
const WINDOWS = UPDATES["windows-x86_64"](VERSION);
const LINUX = UPDATES["linux-x86_64"](VERSION);
const MAC = UPDATES["darwin-aarch64"](VERSION);

let away;
/** Two keys made for these tests alone, by the program that signs releases. */
const keys = {};

function run(...args) {
  // The settings of a release must not reach the tests.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("TAURI_")),
  );
  return execFileSync(process.execPath, args, { env, stdio: "pipe" });
}

function sign(file, key, ...more) {
  run(
    tauri,
    "signer",
    "sign",
    "-f",
    path.join(away, key),
    "-p",
    "",
    ...more,
    file,
  );
}

/** A folder with a signed file for each of `names`. */
async function release(names, { key = "ours", version = VERSION } = {}) {
  const folder = await mkdtemp(path.join(away, "release-"));
  for (const name of names) {
    await writeFile(path.join(folder, name), `the content of ${name}`);
    sign(path.join(folder, name), key, "--app-version", version);
  }
  return folder;
}

beforeAll(async () => {
  away = await mkdtemp(path.join(tmpdir(), "update-feed-"));
  for (const name of ["ours", "theirs"]) {
    run(
      tauri,
      "signer",
      "generate",
      "--ci",
      "-p",
      "",
      "-w",
      path.join(away, name),
    );
    keys[name] = await readFile(path.join(away, `${name}.pub`), "utf8");
  }
});
afterAll(() => rm(away, { recursive: true, force: true }));

describe("the check of a release", () => {
  const whole = (folder, key = keys.ours, version = VERSION) =>
    check({ folder, version, key });

  it("gives each system's signature when all are whole", async () => {
    const folder = await release([WINDOWS, LINUX, MAC]);
    await writeFile(path.join(folder, "CPersona-plus.dmg"), "needs none");
    const signatures = await whole(folder);
    expect(Object.keys(signatures).sort()).toEqual([
      "darwin-aarch64",
      "linux-x86_64",
      "windows-x86_64",
    ]);
    expect(signatures["windows-x86_64"]).toBe(
      await readFile(path.join(folder, `${WINDOWS}.sig`), "utf8"),
    );
  });

  it("does not mind that a file was named anew after it was signed", async () => {
    const folder = await release(["CPersona+_setup.exe"]);
    for (const end of ["", ".sig"])
      await rename(
        path.join(folder, `CPersona+_setup.exe${end}`),
        path.join(folder, `${WINDOWS}${end}`),
      );
    expect(Object.keys(await whole(folder))).toEqual(["windows-x86_64"]);
  });

  it("refuses a file without a signature, and a signature without its file", async () => {
    const folder = await release([WINDOWS, LINUX]);
    await rm(path.join(folder, `${WINDOWS}.sig`));
    await rm(path.join(folder, LINUX));
    await expect(whole(folder)).rejects.toThrow(
      `cannot be released:\n  ${LINUX}.sig is of a file that is missing\n  ${WINDOWS} has no signature`,
    );
  });

  it("refuses the signature of another key", async () => {
    const folder = await release([LINUX]);
    await expect(whole(folder, keys.theirs)).rejects.toThrow(
      `${LINUX} is signed with another key`,
    );
    // Also where the signature says it is by the app's.
    const { id } = readKey(keys.theirs);
    const sig = path.join(folder, `${LINUX}.sig`);
    const text = Buffer.from(await readFile(sig, "utf8"), "base64").toString();
    const lines = text.split("\n");
    const bytes = Buffer.from(lines[1], "base64");
    bytes.write(id, 2, "hex");
    lines[1] = bytes.toString("base64");
    await writeFile(sig, Buffer.from(lines.join("\n")).toString("base64"));
    await expect(whole(folder, keys.theirs)).rejects.toThrow(
      `${LINUX} is not the file that was signed`,
    );
  });

  it("refuses a file that changed, and another file's signature", async () => {
    const folder = await release([LINUX, WINDOWS]);
    await copyFile(
      path.join(folder, `${LINUX}.sig`),
      path.join(folder, `${WINDOWS}.sig`),
    );
    await expect(whole(folder)).rejects.toThrow(
      new RegExp(`released:\\n {2}${WINDOWS} is not the file that was signed$`),
    );
  });

  it("refuses a signature for another version, for none, and with a changed comment", async () => {
    const older = await release([LINUX], { version: "0.9.0" });
    await expect(whole(older)).rejects.toThrow(
      `${LINUX} is signed as version 0.9.0`,
    );

    const sig = path.join(older, `${LINUX}.sig`);
    const text = Buffer.from(await readFile(sig, "utf8"), "base64").toString();
    const forged = text.replace("version:0.9.0", `version:${VERSION}`);
    expect(forged).not.toBe(text);
    await writeFile(sig, Buffer.from(forged).toString("base64"));
    await expect(whole(older)).rejects.toThrow(
      `${LINUX} has a signature whose comment was changed`,
    );

    sign(path.join(older, LINUX), "ours");
    await expect(whole(older)).rejects.toThrow(
      `${LINUX} is signed without a version`,
    );
  });

  it("refuses files of another version, a folder without any, and what is no signature", async () => {
    const folder = await release([LINUX]);
    await expect(whole(folder, keys.ours, "1.0.0")).rejects.toThrow(
      `${LINUX} is no name of version 1.0.0`,
    );
    await expect(whole(await release([]))).rejects.toThrow(
      /no file there is one the app is updated with/,
    );
    const sig = path.join(folder, `${LINUX}.sig`);
    // Node.js would read past the letter that does not belong, and the app would not.
    await writeFile(sig, `*${await readFile(sig, "utf8")}`);
    await expect(whole(folder)).rejects.toThrow(
      `${LINUX} has a signature that cannot be read`,
    );
    await expect(whole(folder, "not a key")).rejects.toThrow(
      /not a public key/,
    );
  });
});

describe("latest.json", () => {
  const url = `https://github.com/Cloto-dev/cpersona-plus/releases/download/v${VERSION}`;
  const make = (folder, previous, more = {}) =>
    feed({ folder, version: VERSION, key: keys.ours, url, previous, ...more });

  it("has the version, what it needs, and an address and a signature for each system", async () => {
    const folder = await release([WINDOWS, MAC]);
    const signature = (name) =>
      readFile(path.join(folder, `${name}.sig`), "utf8");
    expect(await make(folder, null)).toEqual({
      version: VERSION,
      requires: {
        macos: "14.0",
        windows: "10.0.16299",
        linux_glibc: "2.39",
      },
      platforms: {
        "darwin-aarch64": {
          url: `${url}/CPersona-plus_1.0.0-beta.1_aarch64.app.tar.gz`,
          signature: await signature(MAC),
        },
        "windows-x86_64": {
          url: `${url}/CPersona-plus_1.0.0-beta.1_x64-setup.exe`,
          signature: await signature(WINDOWS),
        },
      },
    });
  });

  it("asks for the macOS that the app itself asks for", async () => {
    const settings = path.join(repo, "src-tauri/tauri.conf.json");
    const { bundle } = JSON.parse(await readFile(settings, "utf8"));
    expect(REQUIRES.macos).toBe(bundle.macOS.minimumSystemVersion);
  });

  it("is not made without a system that the previous one had", async () => {
    const both = await make(await release([WINDOWS, LINUX]), null);
    const folder = await release([LINUX, MAC]);
    await expect(make(folder, both)).rejects.toThrow(
      /has nothing for windows-x86_64, which the previous version was for/,
    );
    await expect(make(folder, {})).rejects.toThrow(/has no platforms/);
    const more = await make(await release([LINUX, WINDOWS, MAC]), both);
    expect(Object.keys(more.platforms)).toHaveLength(3);
  });

  it("is not made from a folder that is not whole, or for an address without TLS", async () => {
    const folder = await release([LINUX], { version: "0.9.0" });
    await expect(make(folder, null)).rejects.toThrow(/signed as version 0.9.0/);
    const http = { url: url.replace("https", "http") };
    await expect(make(await release([LINUX]), null, http)).rejects.toThrow(
      /not an https address/,
    );
  });

  it("is written by the command, which has to be told of a first release", async () => {
    const folder = await release([LINUX]);
    const output = path.join(folder, "latest.json");
    const words = ["--version", VERSION, "--key", keys.ours];
    const making = [script, "make", folder, ...words, "--url", url];
    expect(() => run(...making, "--output", output)).toThrow(/say --first/);
    await expect(readFile(output)).rejects.toThrow(/ENOENT/);
    run(...making, "--output", output, "--first");
    const written = JSON.parse(await readFile(output, "utf8"));
    expect(written).toEqual(await make(folder, null));
    run(...making, "--output", output, "--previous", output);
    expect(String(run(script, "check", folder, ...words))).toContain(
      `version ${VERSION} is whole for linux-x86_64`,
    );
  });
});
