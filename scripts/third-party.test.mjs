import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crates, fits, notices, npmPackages } from "./third-party.mjs";

const made = [];
afterEach(async () => {
  await Promise.all(
    made.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

/** A package under `license`, with `files` in its folder. */
async function pack(name, license, files = {}, authors = []) {
  const dir = await mkdtemp(path.join(tmpdir(), "third-party-"));
  made.push(dir);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
  const page = `https://example.com/${name}`;
  return { name, version: "1.0.0", license, authors, dir, page };
}

describe("whether a license fits the app's", () => {
  it("takes a choice of which one fits, and a sum of which all do", () => {
    for (const expression of [
      "MIT",
      "MIT/Apache-2.0",
      "GPL-2.0-only OR MIT",
      "(MIT OR Apache-2.0) AND Unicode-3.0",
      "Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT",
      "MIT OR GPL-2.0-only AND SSPL-1.0",
    ])
      expect(fits(expression), expression).toBe(true);
    for (const expression of [
      "GPL-2.0-only",
      "SSPL-1.0",
      "MIT AND GPL-2.0-only",
      "GPL-2.0-only AND MIT",
      "(MIT OR Apache-2.0) AND CC-BY-NC-4.0",
      "MPL-2.0-no-copyleft-exception",
      "MIT Apache-2.0",
      "(MIT OR Apache-2.0",
    ])
      expect(fits(expression), expression).toBe(false);
  });
});

describe("the text", () => {
  it("names every package and has each license once", async () => {
    const mit = "MIT License\n\nCopyright (c) Someone\n";
    const text = await notices([
      await pack("beta", "MIT", { LICENSE: mit }),
      await pack("alpha", "MIT OR Apache-2.0", {
        "LICENSE-MIT": mit.replaceAll("\n", "\r\n"),
        "src/part/COPYING": "Another part's text",
        "src/copying.rs": "fn copying() {}",
      }),
    ]);
    expect(text).toContain("alpha 1.0.0 (MIT OR Apache-2.0)\n    https://");
    expect(text).toContain("beta 1.0.0 (MIT)\n    https://example.com/beta");
    expect(text).toContain(
      "For alpha 1.0.0, beta 1.0.0:\n\nMIT License\n\nCopyright (c) Someone\n",
    );
    expect(text.split("Copyright (c) Someone")).toHaveLength(2);
    expect(text).toContain("For alpha 1.0.0:\n\nAnother part's text\n");
    expect(text).not.toContain("fn copying");
    expect(text).not.toContain("\r");
  });

  it("stops at a package that names no license, and at one that does not fit", async () => {
    const LICENSE = "Some text";
    const made = notices([
      await pack("fine", "MIT", { LICENSE }),
      await pack("silent", null, { LICENSE }),
      await pack("closed", "SSPL-1.0", { LICENSE }),
    ]);
    await expect(made).rejects.toThrow(
      /licensed:\n {2}closed 1\.0\.0 is under SSPL-1\.0\n {2}silent 1\.0\.0 names no license$/,
    );
  });

  it("has the standard text for a package without one, and stops where there is none", async () => {
    const text = await notices([
      await pack("bare", "Zlib OR Apache-2.0 OR MIT", {}, ["A. Writer"]),
      await pack("nameless", "BSD-3-Clause"),
    ]);
    expect(text).toContain(
      "For bare 1.0.0:\n\nMIT License\n\nCopyright (c) A. Writer\n",
    );
    expect(text).toContain("Copyright (c) the authors of nameless");
    expect(text).not.toMatch(/<year>|<owner>|<copyright/);
    await expect(notices([await pack("bare", "ISC")])).rejects.toThrow(
      /bare 1\.0\.0 comes without the text of ISC/,
    );
    const empty = await pack("empty", "MIT", { LICENSE: "\n" });
    await expect(notices([empty])).rejects.toThrow(
      /empty 1\.0\.0 comes without/,
    );
  });

  it("has Microsoft's license with the crate that brings its library", async () => {
    // It comes without the text of its own.
    const text = await notices([await pack("webview2-com-sys", "MIT")]);
    expect(text).toContain("Copyright (c) the authors of webview2-com-sys");
    expect(text).toContain("Copyright (C) Microsoft Corporation");
  });
});

describe("the packages", () => {
  it("are the crates in the app, without those for tests, builds and the compiler", () => {
    const crate = (name, kind = "lib") => ({
      id: name,
      name,
      version: "1.0.0",
      license: "MIT",
      authors: [],
      manifest_path: `/crates/${name}/Cargo.toml`,
      targets: [{ kind: [kind] }],
    });
    const node = (id, ...deps) => ({
      id,
      deps: deps.map(([pkg, ...kinds]) => ({
        pkg,
        dep_kinds: kinds.map((kind) => ({ kind })),
      })),
    });
    const found = crates({
      packages: [
        ...["app", "used", "under", "both", "tests", "builds"].map((name) =>
          crate(name),
        ),
        crate("macro", "proc-macro"),
        crate("of-macro"),
      ],
      resolve: {
        root: "app",
        nodes: [
          node(
            "app",
            ["used", null],
            ["tests", "dev"],
            ["builds", "build"],
            ["both", "build", null],
          ),
          node("used", ["under", null], ["macro", null]),
          node("under", ["used", null]),
          node("macro", ["of-macro", null]),
          ...["both", "tests", "builds", "of-macro"].map((name) => node(name)),
        ],
      },
    });
    expect(found.map((c) => c.name).sort()).toEqual(["both", "under", "used"]);
    expect(found[0].dir).toBe("/crates/used");
    expect(found[0].page).toBe("https://crates.io/crates/used/1.0.0");
  });

  it("are the npm packages of the screens, and all of these fit", async () => {
    const packages = await npmPackages();
    expect(packages.map((p) => p.name).sort()).toEqual([
      "@tauri-apps/api",
      "react",
      "react-dom",
      "scheduler",
    ]);
    const text = await notices(packages);
    expect(text).toContain(
      "Copyright (c) Meta Platforms, Inc. and affiliates.",
    );
  });
});
