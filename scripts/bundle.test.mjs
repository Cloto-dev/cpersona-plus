import { execFile } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { nameInstallers, UPDATES } from "./bundle.mjs";
import { TAURI_CLI } from "./fetch-appimage-tools.mjs";
import { sha256 } from "./fetch-uv.mjs";
import { OUTPUT } from "./third-party.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauri = path.join(repo, "src-tauri");
const read = (...at) => readFile(path.join(repo, ...at), "utf8");
const settings = async (system) =>
  JSON.parse(await read("src-tauri", `tauri.${system}conf.json`));

const made = [];
async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), "bundle-"));
  made.push(dir);
  return dir;
}

/** Puts a file holding its own name at `at`. */
async function put(...at) {
  const file = path.join(...at);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, path.basename(file));
}

afterEach(async () => {
  await Promise.all(
    made.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

describe("the names of the installers", () => {
  const app = {
    productName: "CPersona+",
    version: "1.0.0-beta.1",
    target: "x86_64-unknown-linux-gnu",
  };

  it("have no plus sign, and a signature goes with its file", async () => {
    const bundles = await folder();
    await put(bundles, "nsis", "CPersona+_1.0.0-beta.1_x64-setup.exe");
    await put(bundles, "nsis", "CPersona+_1.0.0-beta.1_x64-setup.exe.sig");
    await put(bundles, "appimage", "CPersona+_1.0.0-beta.1_amd64.AppImage");
    await put(bundles, "appimage", "CPersona+.AppDir", "AppRun");
    await put(bundles, "dmg", "CPersona+_1.0.0-beta.1_x64.dmg");
    await put(bundles, "dmg", "bundle_dmg.sh");
    const named = await nameInstallers(bundles, app);
    const names = named.map((file) => path.basename(file));
    expect(names.sort()).toEqual([
      "CPersona-plus_1.0.0-beta.1_amd64.AppImage",
      "CPersona-plus_1.0.0-beta.1_x64-setup.exe",
      "CPersona-plus_1.0.0-beta.1_x64-setup.exe.sig",
      "CPersona-plus_1.0.0-beta.1_x64.dmg",
    ]);
    // The content is what was there before, and what is no installer stays.
    expect(await readFile(named[1], "utf8")).toMatch(/^CPersona\+_.*\.sig$/);
    expect((await readdir(path.join(bundles, "dmg"))).sort()).toEqual([
      "CPersona-plus_1.0.0-beta.1_x64.dmg",
      "bundle_dmg.sh",
    ]);
    expect((await readdir(path.join(bundles, "appimage"))).sort()).toEqual([
      "CPersona+.AppDir",
      "CPersona-plus_1.0.0-beta.1_amd64.AppImage",
    ]);
  });

  it("tell the two kinds of Mac apart, which Tauri's archives do not", async () => {
    for (const [target, system] of [
      ["aarch64-apple-darwin", "darwin-aarch64"],
      ["x86_64-apple-darwin", "darwin-x86_64"],
    ]) {
      const bundles = await folder();
      await put(bundles, "macos", "CPersona+.app.tar.gz");
      await put(bundles, "macos", "CPersona+.app.tar.gz.sig");
      await put(bundles, "macos", "CPersona+.app", "Contents", "Info.plist");
      await nameInstallers(bundles, { ...app, target });
      const archive = UPDATES[system](app.version);
      expect(archive).toContain("1.0.0-beta.1");
      expect((await readdir(path.join(bundles, "macos"))).sort()).toEqual(
        ["CPersona+.app", archive, `${archive}.sig`].sort(),
      );
    }
    expect(UPDATES["darwin-aarch64"]("1")).not.toBe(
      UPDATES["darwin-x86_64"]("1"),
    );
  });

  it("are not given where nothing was built", async () => {
    await expect(nameInstallers(await folder(), app)).rejects.toThrow(
      /no installer/,
    );
  });
});

describe("the bundler's settings", () => {
  it("make an installer only with uv and the licenses, never in a plain build", async () => {
    for (const system of ["", "windows.", "linux.", "macos."])
      expect((await settings(system)).bundle.active ?? false).toBe(false);
    const { bundle } = await settings("bundle.");
    expect(bundle.active).toBe(true);
    expect(bundle.externalBin).toEqual(["binaries/cpersona-plus-uv"]);
    expect(bundle.resources).toEqual({
      "licenses/third-party.txt": "licenses/third-party.txt",
      "licenses/uv/LICENSE-MIT": "licenses/uv/LICENSE-MIT",
    });
    expect(path.relative(tauri, OUTPUT)).toBe(
      path.join("licenses", "third-party.txt"),
    );
  });

  it("make for each system what the app can be updated with", async () => {
    const targets = async (system) => (await settings(system)).bundle.targets;
    expect(await targets("macos.")).toEqual(["app", "dmg"]);
    expect(await targets("linux.")).toEqual(["appimage"]);
    // No MSI: it needs an administrator, and takes no version like 1.0.0-beta.1.
    expect(await targets("windows.")).toEqual(["nsis"]);
  });

  it("have Windows install for the user alone, in English unless the system is Japanese", async () => {
    const { windows } = (await settings("windows.")).bundle;
    expect(windows.webviewInstallMode).toEqual({
      type: "downloadBootstrapper",
    });
    const { installMode, languages, ...rest } = windows.nsis;
    expect(installMode).toBe("currentUser");
    // A system in another language gets the first.
    expect(languages).toEqual(["English", "Japanese"]);
    // Neither a question for the language nor a page with the license.
    expect(rest).toEqual({
      customLanguageFiles: {
        English: "installer/windows/English.nsh",
        Japanese: "installer/windows/Japanese.nsh",
      },
    });
    for (const system of ["", "bundle.", "windows."])
      expect((await settings(system)).bundle.licenseFile).toBeUndefined();
  });
});

describe("what is taken from Tauri's bundler", () => {
  it("is from the version of it that is installed", async () => {
    const lock = JSON.parse(await read("package-lock.json"));
    const { version } = lock.packages["node_modules/@tauri-apps/cli"];
    expect(
      version,
      'see "Tauri\'s command line" in docs/development.md before changing TAURI_CLI',
    ).toBe(TAURI_CLI);
  });

  it("is every word of the Windows installer but those on the uninstaller's box", async () => {
    // The SHA-256 of Tauri's own files without the line of `deleteAppData`.
    const tauris = {
      English:
        "dcf2e8559782a780983fd15d46a9414175fd204b86c81b2de63002f3c48e2bb6",
      Japanese:
        "8c1e546345e6a0a657a9e64a173db11d1a60ba351e1bb69402104dbcd2767fb5",
    };
    const box = /^LangString deleteAppData \$\{LANG_(\w+)\} "(.*)"$/;
    for (const [language, hash] of Object.entries(tauris)) {
      const text = await read("src-tauri/installer/windows", `${language}.nsh`);
      const lines = text.split("\n").filter((line) => !line.startsWith(";"));
      const others = lines.filter((line) => !box.test(line));
      expect(lines.length - others.length, language).toBe(1);
      expect(sha256(others.join("\n")), language).toBe(hash);
      const [, of, words] = box.exec(lines.find((line) => box.test(line)));
      expect(of).toBe(language.toUpperCase());
      expect(words).toMatch(/CPersona[^+].*CPersona\+/);
      // Tauri puts them into a call between these, so one would end it early.
      expect(words).not.toMatch(/["'`$]/);
    }
  });
});

describe.skipIf(process.platform === "win32")("the AppImage's xdg-open", () => {
  const ours = path.join(tauri, "installer", "linux", "xdg-open");

  /** Starts it as an AppImage mounted at `real` does, which is told of as `told`. */
  async function open(real, told, more = {}) {
    const away = await folder();
    const bin = path.join(real, "usr", "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(path.join(bin, "xdg-open"), await readFile(ours));
    await chmod(path.join(bin, "xdg-open"), 0o755);
    // The system's, which tells what it was given.
    const system = path.join(away, "bin");
    await mkdir(system);
    await writeFile(
      path.join(system, "xdg-open"),
      '#!/bin/sh\npwd\necho "$#:$1"\nexec /usr/bin/env\n',
    );
    await chmod(path.join(system, "xdg-open"), 0o755);
    const inside = (...dirs) => dirs.map((dir) => `${real}${dir}`).join(":");
    const env = {
      HOME: "/home/someone",
      HTTPS_PROXY: "http://proxy:8080",
      // The runtime.
      APPIMAGE: "/home/someone/CPersona-plus.AppImage",
      APPDIR: told,
      ARGV0: "./CPersona-plus.AppImage",
      OWD: away,
      // The GTK plugin.
      GTK_DATA_PREFIX: told,
      GTK_THEME: "Adwaita:light",
      GI_TYPELIB_PATH: `${told}//usr/lib/girepository-1.0`,
      GIO_MODULE_DIR: `${told}//usr/lib/gio/modules`,
      GTK_EXE_PREFIX: `${told}//usr`,
      GTK_PATH: `${told}//usr/lib/gtk-3.0`,
      GTK_IM_MODULE_FILE: `${told}//usr/lib/gtk-3.0/3.0.0/immodules.cache`,
      GDK_PIXBUF_MODULE_FILE: `${told}//usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache`,
      // AppRun, before what was there. The last folder has a name that a shell could take
      // for a pattern.
      PATH: `${inside("/usr/bin/", "/usr/sbin/", "/bin/")}:${system}:/usr/bin:/bin`,
      LD_LIBRARY_PATH: `${inside("/usr/lib/", "/lib/x86_64-linux-gnu/")}:`,
      XDG_DATA_DIRS: `${inside("/usr/share/")}:${told}/usr/share:/usr/share:${away}/b*`,
      GSETTINGS_SCHEMA_DIR: `${inside("/usr/share/glib-2.0/schemas/")}:${told}//usr/share/glib-2.0/schemas`,
      QT_PLUGIN_PATH: `${inside("/usr/lib/qt5/plugins/")}:`,
      PERLLIB: `${inside("/usr/share/perl5/")}:`,
      PYTHONPATH: `${inside("/usr/share/pyshared/")}:`,
      PYTHONHOME: `${real}/usr/`,
      PYTHONDONTWRITEBYTECODE: "1",
      GST_PLUGIN_SYSTEM_PATH: `${inside("/usr/lib/gstreamer")}:`,
      GST_PLUGIN_SYSTEM_PATH_1_0: `${inside("/usr/lib/gstreamer-1.0")}:`,
      ...more,
    };
    const address = "https://github.com/Cloto-dev/x?a=1&b=2";
    const { stdout } = await promisify(execFile)(
      path.join(bin, "xdg-open"),
      [address],
      { env, cwd: path.join(real, "usr"), timeout: 10_000 },
    );
    const [cwd, args, ...given] = stdout.trim().split("\n");
    expect(args).toBe(`1:${address}`);
    const split = (line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ];
    const has = Object.fromEntries(given.map(split));
    // What a shell sets by itself.
    for (const own of [
      "PWD",
      "OLDPWD",
      "SHLVL",
      "_",
      "__CF_USER_TEXT_ENCODING",
    ])
      delete has[own];
    return { cwd, has, away, system };
  }

  it("starts the system's with nothing that is the AppImage's", async () => {
    const mount = await realpath(await folder());
    const { cwd, has, away, system } = await open(mount, mount);
    expect(await realpath(cwd)).toBe(await realpath(away));
    expect(has).toEqual({
      HOME: "/home/someone",
      HTTPS_PROXY: "http://proxy:8080",
      PATH: `${system}:/usr/bin:/bin`,
      XDG_DATA_DIRS: `/usr/share:${away}/b*`,
    });
  });

  it("knows the AppImage's folder by its two names when a link leads to it", async () => {
    const real = await realpath(await folder());
    const link = path.join(await folder(), "mount");
    await symlink(real, link);
    const { cwd, has, away } = await open(real, link);
    expect(await realpath(cwd)).toBe(await realpath(away));
    expect(Object.keys(has).sort()).toEqual([
      "HOME",
      "HTTPS_PROXY",
      "PATH",
      "XDG_DATA_DIRS",
    ]);
    expect(has.XDG_DATA_DIRS).toBe(`/usr/share:${away}/b*`);
  });

  it("leaves the user's own libraries", async () => {
    const mount = await realpath(await folder());
    const { has } = await open(mount, mount, {
      LD_LIBRARY_PATH: `${mount}/usr/lib/:/opt/theirs/lib`,
    });
    expect(has.LD_LIBRARY_PATH).toBe("/opt/theirs/lib");
  });

  it("goes into the AppImage where programs are looked for first, ready to run", async () => {
    const { linux } = (await settings("linux.")).bundle;
    expect(linux.appimage.files).toEqual({
      "/usr/bin/xdg-open": "installer/linux/xdg-open",
    });
    expect((await stat(ours)).mode & 0o111).toBe(0o111);
  });
});
