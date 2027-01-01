import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { bundle, nameInstallers, UPDATES } from "./bundle.mjs";
import {
  checkTools,
  fetchTools,
  TAURI_CLI,
  TOOLS,
} from "./fetch-appimage-tools.mjs";
import { hostTarget, sha256 } from "./fetch-uv.mjs";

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

describe("making the installers", () => {
  /** What the steps are taken with here: a target folder, tools of the test's own, and a bundler
   *  that does with these what Tauri's does (`prepare_tools` in its linuxdeploy.rs). */
  async function stands() {
    const targetDir = await folder();
    const others = await folder();
    const { bundle: linux } = await settings("linux.");
    const { productName, version } = await settings("");
    const contents = {};
    const tools = Object.fromEntries(
      Object.entries(TOOLS).map(([name, { over, ...tool }]) => {
        contents[tool.url] = Buffer.from(`the pinned ${name}, and more of it`);
        const pin = sha256(contents[tool.url]);
        // The digest has another place, as this runtime is a short one.
        return [name, { ...tool, sha256: pin, over: over && [8, over[1]] }];
      }),
    );
    for (const [name, { file }] of Object.entries(tools)) {
      await mkdir(path.dirname(path.join(others, file)), { recursive: true });
      await writeFile(path.join(others, file), `a ${name} that nobody checked`);
    }
    const taken = [];
    const appImage = (made, env) => {
      const cache = linux.useLocalToolsDir ? targetDir : others;
      mkdirSync(path.join(made, "tools"), { recursive: true });
      for (const { file, left } of Object.values(tools))
        if (left) copyFileSync(path.join(cache, file), path.join(made, left));
      const deploy = path.join(made, tools.linuxdeploy.left);
      const changed = readFileSync(deploy).fill(0, 8, 11);
      writeFileSync(deploy, changed);
      const runtime =
        env.LDAI_RUNTIME_FILE ?? path.join(others, tools.runtime.file);
      const start = readFileSync(runtime).fill("digest", 8, 24);
      writeFileSync(
        path.join(made, `${productName}_${version}_amd64.AppImage`),
        Buffer.concat([start, Buffer.from("the app")]),
      );
    };
    const steps = {
      cargoTarget: () => targetDir,
      fetchUv: async ({ target }) => taken.push(`uv for ${target}`),
      writeNotices: async (target) => taken.push(`notices for ${target}`),
      fetchTools: (asked) =>
        fetchTools({ ...asked, tools, download: async (url) => contents[url] }),
      checkTools: (asked) => checkTools({ ...asked, tools }),
      run: (program, args, { env } = {}) => {
        taken.push({ program, args });
        if (steps.builds) steps.builds(env);
      },
    };
    return { targetDir, version, steps, taken, appImage };
  }

  const LINUX = "x86_64-unknown-linux-gnu";
  const INTEL = "x86_64-apple-darwin";

  it("gives Tauri uv, the licenses and the pinned tools for an AppImage", async () => {
    const { targetDir, version, steps, taken, appImage } = await stands();
    const made = path.join(targetDir, LINUX, "release", "bundle", "appimage");
    steps.builds = (env) => appImage(made, env);
    expect(await bundle(["--target", LINUX], steps)).toEqual([
      path.join(made, `CPersona-plus_${version}_amd64.AppImage`),
    ]);
    const cli = path.join("node_modules", "@tauri-apps", "cli", "tauri.js");
    const config = path.join("src-tauri", "tauri.bundle.conf.json");
    const args = [path.join(repo, cli), "build", "--config", config];
    expect(taken).toEqual([
      `uv for ${LINUX}`,
      `notices for ${LINUX}`,
      { program: process.execPath, args: [...args, "--target", LINUX] },
    ]);
  });

  it("gives out no AppImage that was made with other tools", async () => {
    const { targetDir, steps, appImage } = await stands();
    const made = path.join(targetDir, LINUX, "release", "bundle", "appimage");
    steps.builds = () => appImage(made, {});
    await expect(bundle(["--target", LINUX], steps)).rejects.toThrow(
      /another runtime than the pinned/,
    );
  });

  it("reads the target and the kind of build in every way that Tauri does", async () => {
    for (const [args, target, ...built] of [
      [[`--target=${INTEL}`], INTEL, INTEL, "release"],
      [["-t", INTEL, "--debug"], INTEL, INTEL, "debug"],
      [["-vd", "--no-sign"], hostTarget(), "debug"],
      [["-c", "{}", "--", "--debug", "--target", "x"], hostTarget(), "release"],
    ]) {
      const { targetDir, steps, taken } = await stands();
      const dmg = path.join(targetDir, ...built, "bundle", "dmg");
      steps.builds = () => {
        mkdirSync(dmg, { recursive: true });
        writeFileSync(path.join(dmg, "CPersona+_1.dmg"), "");
      };
      // On Linux a build for that computer is an AppImage's.
      steps.checkTools = steps.fetchTools = async () => ({});
      expect(await bundle(args, steps), args).toEqual([
        path.join(dmg, "CPersona-plus_1.dmg"),
      ]);
      expect(taken.slice(0, 2)).toEqual([
        `uv for ${target}`,
        `notices for ${target}`,
      ]);
      expect(taken[2].args.slice(-args.length)).toEqual(args);
    }
  });

  it("is done in two parts for a release, which come to the same", async () => {
    const { targetDir, version, steps, taken, appImage } = await stands();
    const made = path.join(targetDir, LINUX, "release", "bundle", "appimage");
    const args = ["--target", LINUX];
    expect(await bundle(args, steps, "compile")).toEqual([]);
    steps.builds = (env) => appImage(made, env);
    expect(await bundle(args, steps, "pack")).toEqual([
      path.join(made, `CPersona-plus_${version}_amd64.AppImage`),
    ]);
    // Each can be on a computer of its own, and the second compiles nothing.
    const words = taken.map((step) => step.args?.slice(1, 3) ?? step);
    expect(words).toEqual([
      `uv for ${LINUX}`,
      `notices for ${LINUX}`,
      ["build", "--no-bundle"],
      `uv for ${LINUX}`,
      `notices for ${LINUX}`,
      ["bundle", "--config"],
    ]);
    expect(taken.at(-1).args.slice(-2)).toEqual(["--target", LINUX]);
  });

  it("packs the Mac app for updates too, and names it as the settings have the version", async () => {
    const { targetDir, steps, taken } = await stands();
    const bundles = path.join(targetDir, INTEL, "release", "bundle");
    const dir = path.join(bundles, "macos");
    steps.builds = () => {
      const contents = path.join(dir, "CPersona+.app", "Contents");
      mkdirSync(contents, { recursive: true });
      writeFileSync(path.join(contents, "Info.plist"), "");
      delete steps.builds;
    };
    const { run } = steps;
    steps.run = (program, args, how = {}) => {
      run(program, args, how);
      if (program === "/usr/bin/tar") writeFileSync(args[1], "packed");
    };
    const file = path.join(await folder(), "more.json");
    await writeFile(file, '{"version":"7.0.0"}');
    const settings = ["-c", file, "--config", '{"version":"7.7.7"}'];
    const args = ["--target", INTEL, ...settings];
    const archive = path.join(dir, UPDATES["darwin-x86_64"]("7.7.7"));
    expect(await bundle(args, steps)).toEqual([archive]);
    expect(await readFile(archive, "utf8")).toBe("packed");
    const { args: tar } = taken.at(-1);
    expect(tar).toEqual([
      "-czf",
      path.join(dir, "CPersona+.app.tar.gz"),
      "--no-mac-metadata",
      "--no-xattrs",
      "-C",
      dir,
      "CPersona+.app",
    ]);
  });

  it("gives Tauri no empty setting for Apple, and has a signed disk image looked at", async () => {
    const apple = {
      APPLE_CERTIFICATE: "c",
      APPLE_API_KEY: "id",
      APPLE_API_ISSUER: "i",
      APPLE_API_KEY_CONTENT: "secret",
    };
    const none = Object.fromEntries(Object.keys(apple).map((n) => [n, ""]));
    for (const env of [apple, none]) {
      const { targetDir, steps, taken } = await stands();
      const dmg = path.join(targetDir, INTEL, "release", "bundle", "dmg");
      let given;
      steps.builds = (env) => {
        given = env;
        if (env.APPLE_API_KEY_PATH)
          given = { ...env, key: readFileSync(env.APPLE_API_KEY_PATH, "utf8") };
        mkdirSync(dmg, { recursive: true });
        writeFileSync(path.join(dmg, "CPersona+_1.dmg"), "");
        delete steps.builds;
      };
      Object.assign(process.env, env);
      try {
        await bundle(["--target", INTEL], steps, "pack");
      } finally {
        for (const name of Object.keys(env)) delete process.env[name];
      }
      const has = Object.keys(given).filter((n) => n.startsWith("APPLE_"));
      const asked = taken.filter(({ program }) => program === "xcrun");
      if (env === none) {
        expect([has, asked]).toEqual([[], []]);
        continue;
      }
      expect(has.sort()).toEqual([
        "APPLE_API_ISSUER",
        "APPLE_API_KEY",
        "APPLE_API_KEY_PATH",
        "APPLE_CERTIFICATE",
      ]);
      expect(given.key).toBe("secret");
      expect(asked.map(({ args }) => args[0])).toEqual([
        "notarytool",
        "stapler",
      ]);
      expect(asked[0].args[2]).toBe(path.join(dmg, "CPersona-plus_1.dmg"));
      // The key does not stay on the disk.
      await expect(readFile(given.APPLE_API_KEY_PATH)).rejects.toThrow(
        /ENOENT/,
      );
    }
  });

  it("begins nothing for a system that the app is not built for", async () => {
    for (const args of [["--target", "x"], ["--target"], ["-t=x"]]) {
      const { steps, taken } = await stands();
      await expect(bundle(args, steps)).rejects.toThrow(/is built for/);
      expect(taken).toEqual([]);
    }
  });
});

describe("the bundler's settings", () => {
  it("make an installer only with uv and the licenses, never in a plain build", async () => {
    for (const system of ["", "windows.", "linux.", "macos."])
      expect((await settings(system)).bundle.active ?? false).toBe(false);
    const { bundle } = await settings("bundle.");
    expect(bundle.active).toBe(true);
    expect(bundle.externalBin).toEqual(["binaries/cpersona-plus-uv"]);
    expect(Object.keys(bundle.resources)).toContain("licenses/uv/LICENSE-MIT");
  });

  it("make for each system what the app can be updated with", async () => {
    const targets = async (system) => (await settings(system)).bundle.targets;
    expect(await targets("macos.")).toEqual(["app", "dmg"]);
    expect(await targets("linux.")).toEqual(["appimage"]);
    // Else the bundler takes tools that nobody checked, from a folder that all apps share.
    expect((await settings("linux.")).bundle.useLocalToolsDir).toBe(true);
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
  const address = "https://github.com/Cloto-dev/x?a=1&b=2";

  /** `env` as the start of an AppImage leaves it, which is mounted at `real` and told of as
   *  `told`: first what the runtime sets, then the GTK plugin, and AppRun last. */
  function started(env, real, told, cwd) {
    const inside = (name, ...dirs) =>
      [...dirs.map((dir) => `${real}${dir}`), env[name] ?? ""].join(":");
    const data = `${told}/usr/share:/usr/share:${env.XDG_DATA_DIRS ?? ""}`;
    return {
      ...env,
      APPIMAGE: "/home/someone/CPersona-plus.AppImage",
      APPDIR: told,
      ARGV0: "./CPersona-plus.AppImage",
      OWD: cwd,
      GTK_DATA_PREFIX: told,
      GTK_THEME: "Adwaita:light",
      GI_TYPELIB_PATH: `${told}//usr/lib/girepository-1.0`,
      GIO_MODULE_DIR: `${told}//usr/lib/gio/modules`,
      GTK_EXE_PREFIX: `${told}//usr`,
      GTK_PATH: `${told}//usr/lib/gtk-3.0`,
      GTK_IM_MODULE_FILE: `${told}//usr/lib/gtk-3.0/3.0.0/immodules.cache`,
      GDK_PIXBUF_MODULE_FILE: `${told}//usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache`,
      PATH: inside("PATH", "/usr/bin/", "/usr/sbin/", "/bin/"),
      LD_LIBRARY_PATH: inside("LD_LIBRARY_PATH", "/usr/lib/", "/lib64/"),
      XDG_DATA_DIRS: `${real}/usr/share/:${data}`,
      GSETTINGS_SCHEMA_DIR: `${real}/usr/share/glib-2.0/schemas/:${told}//usr/share/glib-2.0/schemas`,
      QT_PLUGIN_PATH: inside("QT_PLUGIN_PATH", "/usr/lib/qt5/plugins/"),
      PERLLIB: inside("PERLLIB", "/usr/share/perl5/"),
      PYTHONPATH: inside("PYTHONPATH", "/usr/share/pyshared/"),
      PYTHONHOME: `${real}/usr/`,
      PYTHONDONTWRITEBYTECODE: "1",
      GST_PLUGIN_SYSTEM_PATH: inside(
        "GST_PLUGIN_SYSTEM_PATH",
        "/usr/lib/gstreamer",
      ),
      GST_PLUGIN_SYSTEM_PATH_1_0: inside(
        "GST_PLUGIN_SYSTEM_PATH_1_0",
        "/usr/lib/gstreamer-1.0",
      ),
    };
  }

  /** The system's xdg-open, which tells what it was given, and what a user's programs have. */
  async function computer(more = {}) {
    const away = await realpath(await folder());
    const system = path.join(away, "bin");
    await mkdir(system);
    await writeFile(
      path.join(system, "xdg-open"),
      `#!/bin/sh
pwd
echo "$#:$1"
for n in 3 4 5 6 7 8 9; do (: <&$n) 2>/dev/null && printf "$n "; done
echo open
exec /usr/bin/env
`,
    );
    await chmod(path.join(system, "xdg-open"), 0o755);
    const users = {
      HOME: "/home/someone",
      HTTPS_PROXY: "http://proxy:8080",
      PATH: `${system}:/usr/bin:/bin`,
      ...more,
    };
    return { away, users };
  }

  /** Has the AppImage that is mounted at `real` open an address, and gives what the system's
   *  xdg-open was given. */
  async function open(real, env) {
    const bin = path.join(real, "usr", "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(path.join(bin, "xdg-open"), await readFile(ours));
    await chmod(path.join(bin, "xdg-open"), 0o755);
    // The runtime leaves its pipe open for every program that is started: with a low number,
    // and one more for each version that was started by the one before it.
    const { stdout } = await promisify(execFile)(
      "/bin/sh",
      [
        "-c",
        'exec 3<"$1" 4<"$1" 9<"$1"; shift; exec "$@"',
        "sh",
        real,
        path.join(bin, "xdg-open"),
        address,
      ],
      { env, cwd: path.join(real, "usr"), timeout: 10_000 },
    );
    const [cwd, args, left, ...given] = stdout.trim().split("\n");
    expect(args).toBe(`1:${address}`);
    expect(left).toBe("open");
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
    return { cwd, has };
  }

  it("starts the system's with what the user has, and nothing that is the AppImage's", async () => {
    const mount = await realpath(await folder());
    // The last folder has a name that a shell could take for a pattern.
    for (const more of [
      {},
      { XDG_DATA_DIRS: "/usr/local/share:/usr/share:/x/b*" },
      { XDG_DATA_DIRS: "/usr/share", LD_LIBRARY_PATH: "/opt/theirs/lib" },
    ]) {
      const { away, users } = await computer(more);
      const { cwd, has } = await open(
        mount,
        started(users, mount, mount, away),
      );
      expect(cwd).toBe(away);
      expect(has).toEqual(users);
    }
  });

  it("knows the AppImage's folder by its two names when a link leads to it", async () => {
    const real = await realpath(await folder());
    const link = path.join(await folder(), "mount");
    await symlink(real, link);
    const { away, users } = await computer();
    const { cwd, has } = await open(real, started(users, real, link, away));
    expect(cwd).toBe(away);
    expect(has).toEqual(users);
  });

  it("starts it without what is left of the version that the app was updated from", async () => {
    const { away, users } = await computer({
      XDG_DATA_DIRS: "/usr/local/share",
    });
    for (const before of [
      ".mount_CPersoAAAAAA",
      "appimage_extracted_0123456789abcdef",
    ]) {
      const old = path.join(await realpath(await folder()), before);
      // It is still mounted, and has an xdg-open too.
      await mkdir(path.join(old, "usr", "bin"), { recursive: true });
      await writeFile(
        path.join(old, "usr", "bin", "xdg-open"),
        "#!/bin/sh\necho the old one\n",
      );
      await chmod(path.join(old, "usr", "bin", "xdg-open"), 0o755);
      const mount = await realpath(await folder());
      const env = started(
        started(users, old, old, away),
        mount,
        mount,
        path.join(old, "usr"),
      );
      const { cwd, has } = await open(mount, env);
      expect(cwd).toBe("/");
      expect(has).toEqual(users);
    }
  });

  it("goes into the AppImage where programs are looked for first, ready to run", async () => {
    const { linux } = (await settings("linux.")).bundle;
    const { "/usr/bin/xdg-open": opener, ...licenses } = linux.appimage.files;
    expect(opener).toBe("installer/linux/xdg-open");
    // The others are licenses of the system's libraries, which stay where those name them.
    for (const [to, from] of Object.entries(licenses)) {
      expect(to).toBe(from);
      expect(to).toMatch(
        /^\/usr\/share\/(common-licenses|doc\/[^/]+\/copyright)$/,
      );
    }
    expect((await stat(ours)).mode & 0o111).toBe(0o111);
  });
});
