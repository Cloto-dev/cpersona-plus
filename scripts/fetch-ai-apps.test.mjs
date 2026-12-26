import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fetchPrograms,
  installPackages,
  PACKAGES,
  PROGRAMS,
  programIn,
  programsFor,
} from "./fetch-ai-apps.mjs";
import { sha256 } from "./fetch-uv.mjs";

const made = [];
async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), "cpp-ai-apps "));
  made.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true });
});

describe("the pinned AI apps", () => {
  it("have one version each, whichever way they are installed", () => {
    for (const { version } of PACKAGES)
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    for (const programs of Object.values(PROGRAMS)) {
      expect(programs.map(({ id }) => id)).toEqual([
        "code",
        "codex",
        "agy",
        "grok",
      ]);
      for (const { id, url, sha256: pinned } of programs) {
        expect(url).toMatch(/^https:/);
        expect(pinned).toMatch(/^[0-9a-f]{64}$/);
        const npms = PACKAGES.find((p) => p.id === id);
        if (npms) expect(url).toContain(npms.version);
      }
    }
  });

  it("are not left out without a word on a system that has none", () => {
    expect(programsFor("win32", "x64")).toBe(PROGRAMS["win32 x64"]);
    expect(programsFor("linux", "x64")).toBe(PROGRAMS["linux x64"]);
    // npm's are the only ones there, which the test knows.
    expect(programsFor("darwin", "x64")).toEqual([]);
    for (const platform of ["linux", "win32"])
      expect(() => programsFor(platform, "arm64")).toThrow(
        `no programs are pinned for ${platform} arm64`,
      );
  });

  it("are written nowhere when a file is not the pinned one", async () => {
    const dir = await folder();
    const program = {
      id: "code",
      url: "https://example.com/tool",
      sha256: sha256(Buffer.from("the program")),
      to: ".local/bin/tool",
    };
    const fetchWith = (body) =>
      fetchPrograms({
        folder: dir,
        programs: [program],
        download: async () => Buffer.from(body),
      });
    await expect(fetchWith("another program")).rejects.toThrow(
      "not the pinned",
    );
    expect(await readdir(dir)).toEqual([]);

    await fetchWith("the program");
    const file = path.join(dir, "home/.local/bin/tool");
    expect(await readFile(file, "utf8")).toBe("the program");
    if (process.platform !== "win32")
      expect((await stat(file)).mode & 0o111).toBe(0o111);
    expect(await readFile(path.join(dir, "apps"), "utf8")).toBe("code");
  });

  it("are not looked for in an archive that is not the pinned one", () => {
    const pin = { url: "x.zip", sha256: "0".repeat(64), inside: "tool" };
    expect(() => programIn(Buffer.from("no zip"), pin)).toThrow(
      "not the pinned",
    );
  });

  it("are installed with npm for the user of that home alone", async () => {
    for (const [platform, prefix] of [
      ["win32", "home/AppData/Roaming/npm"],
      ["linux", "home/.npm-global"],
    ]) {
      const dir = await folder();
      const ran = [];
      await installPackages({
        folder: dir,
        platform,
        npm: (args, home) => ran.push({ args, home }),
      });
      expect(ran).toHaveLength(1);
      const { args, home } = ran[0];
      expect(home).toBe(path.join(dir, "home"));
      expect(args[args.indexOf("--prefix") + 1]).toBe(path.join(dir, prefix));
      expect(args.slice(-3)).toEqual(
        PACKAGES.map(({ name, version }) => `${name}@${version}`),
      );
      const shells = platform === "win32" ? [] : [".profile", ".zprofile"];
      const files = (await readdir(home)).filter((f) => f.includes("profile"));
      expect(files.sort()).toEqual(shells);
      for (const file of files)
        expect(await readFile(path.join(home, file), "utf8")).toContain(
          'PATH="$HOME/.npm-global/bin:',
        );
      expect(await readFile(path.join(dir, "apps"), "utf8")).toBe(
        "code codex grok",
      );
    }
  });
});
