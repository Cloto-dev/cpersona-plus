import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fetchTools, TOOLS } from "./fetch-appimage-tools.mjs";
import { sha256 } from "./fetch-uv.mjs";

const made = [];
async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), "appimage-tools-"));
  made.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    made.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

/** The tools with contents of the test's own, and what serves them. */
function standIns() {
  const contents = {};
  const tools = Object.fromEntries(
    Object.entries(TOOLS).map(([name, tool]) => {
      contents[tool.url] = Buffer.from(`the tool ${name}`);
      return [name, { ...tool, sha256: sha256(contents[tool.url]) }];
    }),
  );
  const asked = [];
  const download = async (url) => {
    asked.push(url);
    return contents[url];
  };
  return { contents, tools, asked, download };
}

describe("the pinned tools", () => {
  it("are where the bundler looks, each from a release that stays", () => {
    // The names in `prepare_tools` of the bundler, for x86_64, below the folder it uses.
    expect(Object.values(TOOLS).map((tool) => tool.file)).toEqual([
      ".tauri/AppRun-x86_64",
      ".tauri/linuxdeploy-07333c6-x86_64/linuxdeploy-07333c6-x86_64.AppImage",
      ".tauri/linuxdeploy-plugin-appimage-x86_64/linuxdeploy-plugin-appimage.AppImage",
      ".tauri/appimage-runtime-20251108-x86_64",
    ]);
    for (const { url, sha256: pin } of Object.values(TOOLS)) {
      expect(pin).toMatch(/^[0-9a-f]{64}$/);
      expect(url).toMatch(/^https:\/\/github\.com\/.*\/releases\/download\//);
      expect(url).not.toMatch(/continuous|latest/);
    }
  });
});

describe("fetching", () => {
  it("puts each in its place, ready to run, and names the runtime for the bundler", async () => {
    const targetDir = await folder();
    const { contents, tools, download } = standIns();
    const env = await fetchTools({ targetDir, download, tools });
    for (const { file, url } of Object.values(tools)) {
      const dest = path.join(targetDir, file);
      expect(await readFile(dest)).toEqual(contents[url]);
      if (process.platform !== "win32")
        expect((await stat(dest)).mode & 0o111).toBe(0o111);
    }
    expect(env).toEqual({
      LDAI_RUNTIME_FILE: path.join(targetDir, tools.runtime.file),
    });
  });

  it("refuses a tool that is not the pinned one, and leaves none in its place", async () => {
    const targetDir = await folder();
    const { contents, tools, download } = standIns();
    contents[tools.plugin.url] = Buffer.from("another build");
    const dest = path.join(targetDir, tools.plugin.file);
    // One the bundler downloaded by itself before.
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, "nobody checked this");
    await expect(fetchTools({ targetDir, download, tools })).rejects.toThrow(
      `plugin-appimage-x86_64.AppImage is ${sha256(contents[tools.plugin.url])}, not the pinned`,
    );
    await expect(readFile(dest)).rejects.toThrow(/ENOENT/);
  });

  it("asks again only for one that is not the pinned one", async () => {
    const targetDir = await folder();
    const { contents, tools, asked, download } = standIns();
    await fetchTools({ targetDir, download, tools });
    expect(asked).toHaveLength(4);
    const dest = path.join(targetDir, tools.linuxdeploy.file);
    await writeFile(dest, "changed since");
    await fetchTools({ targetDir, download, tools });
    expect(asked.slice(4)).toEqual([tools.linuxdeploy.url]);
    expect(await readFile(dest)).toEqual(contents[tools.linuxdeploy.url]);
  });
});
