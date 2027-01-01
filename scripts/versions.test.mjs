import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  compare,
  isPrerelease,
  isVersion,
  ownVersion,
  stated,
  version,
} from "./versions.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("a version", () => {
  it("is one in the form that every file and tool takes", () => {
    for (const good of ["0.1.0", "1.0.0-beta.1", "10.20.30-rc-1.x.0"])
      expect(version(good)).toBe(good);
    for (const bad of [
      "",
      "1.0",
      "v1.0.0",
      "1.0.0+1",
      "01.0.0",
      "1.0.0-01",
      "1.0.0-",
      "1.0.0-a..b",
      "1.0.0\n",
      "1.0.0 ",
      undefined,
    ]) {
      expect(isVersion(bad), bad).toBe(false);
      expect(() => version(bad), bad).toThrow(/is no version/);
    }
  });

  it("comes before another as Semantic Versioning has it", () => {
    // The example there, with more between its versions.
    const inOrder = [
      "0.9.4",
      "0.14.0",
      "1.0.0-2",
      "1.0.0-10",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-alpha.beta",
      "1.0.0-beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
      "1.0.1-beta.1",
      "1.0.1",
      "1.0.10",
      "1.2.0",
      "2.0.0-beta.1",
    ];
    for (const [i, a] of inOrder.entries())
      for (const [j, b] of inOrder.entries())
        expect(Math.sign(compare(a, b)), `${a} ${b}`).toBe(Math.sign(i - j));
  });

  it("is a prerelease by what follows its numbers", () => {
    expect(isPrerelease("1.0.0-beta.1")).toBe(true);
    expect(isPrerelease("1.0.0")).toBe(false);
  });
});

describe("the app's version", () => {
  const made = [];
  afterEach(async () => {
    for (const dir of made.splice(0)) await rm(dir, { recursive: true });
  });

  it("is the same in every file that states it, or none is given", async () => {
    const own = await ownVersion();
    const files = [
      "package.json",
      "package-lock.json",
      "src-tauri/Cargo.toml",
      "src-tauri/Cargo.lock",
      "src-tauri/tauri.conf.json",
    ];
    const away = await mkdtemp(path.join(tmpdir(), "versions-"));
    made.push(away);
    const fresh = () =>
      Promise.all(
        files.map((file) => cp(path.join(repo, file), path.join(away, file))),
      );
    await fresh();
    expect(await ownVersion(away)).toBe(own);
    expect(Object.keys(await stated(away))).toHaveLength(6);

    // Each place on its own, where it is the app's and not a package's.
    const places = [
      ["package.json", `"version": "${own}"`],
      ["package-lock.json", `"version": "${own}",\n  "lockfileVersion"`],
      ["package-lock.json", `"version": "${own}",\n      "license"`],
      ["src-tauri/Cargo.toml", `name = "cpersona-plus"\nversion = "${own}"`],
      ["src-tauri/Cargo.lock", `name = "cpersona-plus"\nversion = "${own}"`],
      ["src-tauri/tauri.conf.json", `"version": "${own}"`],
    ];
    for (const [file, place] of places) {
      await fresh();
      const text = await readFile(path.join(away, file), "utf8");
      expect(text.split(place), `${file}: ${place}`).toHaveLength(2);
      const other = place.replace(own, "7.7.7");
      await writeFile(path.join(away, file), text.replace(place, other));
      await expect(ownVersion(away), place).rejects.toThrow(
        /do not state one version:[\s\S]*: 7\.7\.7/,
      );
    }
  });
});
