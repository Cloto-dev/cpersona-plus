import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { UV_VERSION } from "./fetch-uv.mjs";
import { crates, fits, notices, npmPackages, write } from "./third-party.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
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

  it("takes neither a part's license nor a notice for the package's own", async () => {
    const files = [
      "vendor/x/LICENSE",
      "LICENSE-THIRD-PARTY",
      "NOTICE",
      "COPYRIGHT",
    ];
    for (const file of files) {
      const holds = { [file]: "What is not its own" };
      await expect(
        notices([await pack("bare", "ISC", holds)]),
        file,
      ).rejects.toThrow(/bare 1\.0\.0 comes without the text of ISC/);
      const text = await notices([await pack("bare", "MIT", holds)]);
      expect(text).toContain("For bare 1.0.0:\n\nWhat is not its own\n");
      expect(text).toContain("Copyright (c) the authors of bare");
    }
    for (const file of ["LICENCE.md", "license-isc", "COPYING", "UNLICENSE"]) {
      const text = await notices([
        await pack("whole", "ISC", { [file]: "Its own" }),
      ]);
      expect(text, file).toContain("For whole 1.0.0:\n\nIts own\n");
    }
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

describe("the files", () => {
  it("are made of the packages and the compiler, and go into the installer beside uv's license", async () => {
    const sysroot = (
      await pack("compiler", "MIT", {
        "share/doc/rust/COPYRIGHT-library.html": "<h1>Of the library</h1>",
      })
    ).dir;
    const { dir } = await pack("licenses", "MIT");
    const names = await write([await pack("one", "MIT")], sysroot, dir);
    const [list, library] = await Promise.all(
      names.map((name) => readFile(path.join(dir, name), "utf8")),
    );
    expect(list).toContain("one 1.0.0 (MIT)");
    expect(library).toBe("<h1>Of the library</h1>");

    const read = (file) => readFile(path.join(repo, file), "utf8");
    const { bundle } = JSON.parse(
      await read("src-tauri/tauri.bundle.conf.json"),
    );
    const inInstaller = [...names, "uv/LICENSE-MIT"].map(
      (n) => `licenses/${n}`,
    );
    expect(bundle.resources).toEqual(
      Object.fromEntries(inInstaller.map((file) => [file, file])),
    );
    // Those that are made are not kept, and the list says where the others are.
    const ignored = (await read(".gitignore")).split("\n");
    for (const name of names)
      expect(ignored).toContain(`src-tauri/licenses/${name}`);
    for (const name of [names[1], "uv/LICENSE-MIT"])
      expect(list).toContain(` ${name},`);
    expect(list).toContain(`uv ${UV_VERSION}`);
    expect(list).toMatch(/In the AppImage .*WebKitGTK, GTK and GLib/s);
  });

  it("are not made with a compiler that comes without the notices", async () => {
    const { dir } = await pack("compiler", "MIT");
    const folder = (await pack("licenses", "MIT")).dir;
    await expect(write([], dir, folder)).rejects.toThrow(
      /there is no .*COPYRIGHT-library\.html/,
    );
  });
});
