import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UPDATES } from "./bundle.mjs";
import { sha256 } from "./fetch-uv.mjs";
import { neededGlibc, programsAmong } from "./linux-files.mjs";
import {
  build,
  builtFiles,
  cpersonaVersion,
  draft,
  FIRST_KEY,
  filesOf,
  frame,
  gather,
  holds,
  inspect,
  isNext,
  plan,
  releaseFiles,
  releaseUpdater,
  says,
  seal,
  sign,
  sumsIn,
} from "./release.mjs";
import { isSameKey, keyIn, REQUIRES } from "./update-feed.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repo, "node_modules/@tauri-apps/cli/tauri.js");
const VERSION = "1.0.0-beta.1";
const SETTINGS = "src-tauri/tauri.release.conf.json";
const ENDPOINT = "https://updates.cloto.dev/cpersona-plus/latest.json";

let away;
/** Two keys made for these tests alone. */
const keys = {};
const folder = () => mkdtemp(path.join(away, "x-"));

beforeAll(async () => {
  away = await mkdtemp(path.join(tmpdir(), "release-"));
  for (const name of ["ours", "theirs"]) {
    const at = path.join(away, name);
    const args = ["signer", "generate", "--ci", "-p", "", "-w", at];
    execFileSync(process.execPath, [cli, ...args], { stdio: "ignore" });
    keys[name] = await readFile(`${at}.pub`, "utf8");
  }
});
afterAll(() => rm(away, { recursive: true, force: true }));

const trialSettings = (version = VERSION, pubkey = keys.ours) =>
  JSON.stringify({ version, plugins: { updater: { pubkey } } });

describe("the files of a release", () => {
  it("are those of every system, with what each is updated with signed", () => {
    expect(builtFiles("1.0.0")).toEqual([
      "CPersona-plus_1.0.0_aarch64.app.tar.gz",
      "CPersona-plus_1.0.0_aarch64.dmg",
      "CPersona-plus_1.0.0_amd64.AppImage",
      "CPersona-plus_1.0.0_x64-setup.exe",
      "CPersona-plus_1.0.0_x64.app.tar.gz",
      "CPersona-plus_1.0.0_x64.dmg",
    ]);
    expect(releaseFiles("1.0.0")).toEqual(
      [
        ...builtFiles("1.0.0"),
        "CPersona-plus_1.0.0_aarch64.app.tar.gz.sig",
        "CPersona-plus_1.0.0_amd64.AppImage.sig",
        "CPersona-plus_1.0.0_x64-setup.exe.sig",
        "CPersona-plus_1.0.0_x64.app.tar.gz.sig",
        "SHA256SUMS.txt",
      ].sort(),
    );
  });
});

describe("the settings of a release", () => {
  const settings = async () =>
    JSON.parse(await readFile(path.join(repo, SETTINGS), "utf8"));

  it("name the address, have versions signed, and loosen nothing", async () => {
    const { updater } = (await settings()).plugins;
    const { pubkey, ...rest } = updater;
    expect(rest).toEqual({ endpoints: [ENDPOINT], requireSignedVersion: true });
    // Both are changed at once: this is the commit that puts the key in.
    expect(pubkey === "" ? "" : isSameKey(pubkey, FIRST_KEY)).toBe(
      FIRST_KEY === "" ? "" : true,
    );
  });

  it("are none without a key, and none with another than the first release had", async () => {
    const other = await folder();
    await mkdir(path.join(other, "src-tauri"));
    const having = async (pubkey) => {
      const all = await settings();
      all.plugins.updater.pubkey = pubkey;
      await writeFile(path.join(other, SETTINGS), JSON.stringify(all));
    };
    await having("");
    await expect(releaseUpdater(other, keys.ours)).rejects.toThrow(/no key/);
    await having(keys.ours);
    await expect(releaseUpdater(other, "")).rejects.toThrow(/no key/);
    await expect(releaseUpdater(other, keys.theirs)).rejects.toThrow(
      /not that of the first release/,
    );
    expect((await releaseUpdater(other, keys.ours)).pubkey).toBe(keys.ours);
  });
});

describe("whether a version can be the next", () => {
  const release = (tag_name, draft = false) => ({ tag_name, draft });
  const next = (version, releases, tags = []) =>
    isNext(version, { releases, tags: tags.map((name) => ({ name })) });

  it("is so for a higher one, whatever else has a tag", () => {
    next("0.1.0", []);
    const out = [release("v0.9.4"), release("update-feed")];
    next("0.14.0", out, ["v0.9.4", "update-feed", "v2", "x9.0.0"]);
    next("1.0.0", [release("v1.0.0-rc.1")]);
    // A fix for a finished version, with a prerelease of the one after it out.
    next(
      "1.0.1",
      [release("v1.0.0"), release("v1.1.0-beta.1")],
      ["v1.1.0-beta.1"],
    );
    // A draft of a later one is no release.
    next("1.0.0", [release("v1.1.0", true)]);
  });

  it("is not so for one that is there, also as a tag or a draft", () => {
    const why = "there is a release or a tag v1.0.0 already";
    expect(() => next("1.0.0", [release("v1.0.0")])).toThrow(why);
    expect(() => next("1.0.0", [release("v1.0.0", true)])).toThrow(why);
    expect(() => next("1.0.0", [], ["v1.0.0"])).toThrow(why);
  });

  it("is not so for a lower one than any that is out", () => {
    const releases = [release("v1.0.0"), release("v1.2.0"), release("v1.1.0")];
    expect(() => next("1.1.1", releases)).toThrow(/out: v1\.2\.0$/);
    expect(() => next("1.2.0-rc.1", releases)).toThrow(/out: v1\.2\.0$/);
    const beta = [release("v1.3.0-beta.10")];
    expect(() => next("1.3.0-beta.9", beta)).toThrow(/out: v1\.3\.0-beta/);
    expect(() => next("1.1.1", [], ["v1.2.0"])).toThrow(/out: v1\.2\.0$/);
  });
});

describe("the plan", () => {
  const steps = (more = {}) => ({
    own: async () => "0.1.0",
    updater: async () => ({ pubkey: keys.ours }),
    published: async () => ({ releases: [], tags: [] }),
    makeKey: async () => keys.theirs,
    ...more,
  });
  const main = "refs/heads/main";

  it("of a trial is the version it is told, with a key of its own or the one it is given", async () => {
    const no = async () => expect.unreachable("a trial needs none of it");
    const trial = (asked) =>
      plan(
        { isTrial: true, ref: "refs/heads/any", ...asked },
        steps({ updater: no, published: no }),
      );
    expect(await trial({})).toEqual({
      version: "0.1.0",
      settings: trialSettings("0.1.0", keys.theirs),
      isKeyMade: true,
    });
    const asked = { askedVersion: "0.1.1", askedKey: keys.ours };
    expect(await trial(asked)).toEqual({
      version: "0.1.1",
      settings: trialSettings("0.1.1", keys.ours),
      isKeyMade: false,
    });
    await expect(trial({ askedVersion: "0.1" })).rejects.toThrow(/no version/);
    await expect(trial({ askedKey: "x" })).rejects.toThrow(/not a public key/);
  });

  it("of a release is what the repository says, from main and with a key", async () => {
    const release = (asked, more) =>
      plan({ isTrial: false, ref: main, ...asked }, steps(more));
    expect(await release({})).toEqual({
      version: "0.1.0",
      settings: "",
      isKeyMade: false,
    });
    for (const asked of [
      { askedVersion: "0.1.1" },
      { askedVersion: "0.1.0" },
      { askedKey: keys.ours },
    ])
      await expect(release(asked)).rejects.toThrow(/only a trial takes/);
    for (const ref of ["refs/heads/other", "refs/tags/main", "main"])
      await expect(release({ ref })).rejects.toThrow(/made from main/);
    const updater = () => releaseUpdater(repo, "");
    await expect(release({}, { updater })).rejects.toThrow(/no key/);
    const published = async () => ({
      releases: [],
      tags: [{ name: "v0.1.0" }],
    });
    await expect(release({}, { published })).rejects.toThrow(/already/);
  });

  it("is made for nobody who does not say whether it is a trial", () => {
    expect(says("TRIAL", { TRIAL: "true" })).toBe(true);
    expect(says("TRIAL", { TRIAL: "false", WITHOUT_MAC: "true" })).toBe(false);
    for (const TRIAL of [undefined, "", "yes", "True", "0"])
      expect(() => says("TRIAL", { TRIAL })).toThrow(/TRIAL has to be true or/);
  });
});

describe("the build", () => {
  const target = "x86_64-apple-darwin";
  const made = (asked) => build("pack", { target, ...asked }, (...all) => all);

  it("has the settings of a release, and in a trial its own over them", async () => {
    const args = ["--target", target, "--config", path.normalize(SETTINGS)];
    expect(await made({ isTrial: false, settings: "" })).toEqual([
      args,
      undefined,
      "pack",
    ]);
    const settings = trialSettings();
    const [withMore] = await made({ isTrial: true, settings });
    expect(withMore).toEqual([...args, "--config", settings]);
  });

  it("is refused for a release with settings of its own, and a trial without", async () => {
    const release = { isTrial: false, settings: trialSettings() };
    await expect(made(release)).rejects.toThrow(/a release none/);
    await expect(made({ isTrial: true, settings: "" })).rejects.toThrow(
      /a trial has settings/,
    );
  });
});

describe("the key in a program", () => {
  const program = (...parts) => Buffer.from(parts.join(""), "latin1");

  it("is found between other texts, also where one follows it at once", () => {
    for (const after of ["", "\0", "AAAA", "https://x"])
      expect(
        isSameKey(keyIn(program("\x7fELF ", keys.ours, after)), keys.ours),
      ).toBe(true);
    // A program for two kinds of computer has it twice.
    const twice = program(keys.ours, "x", keys.ours);
    expect(isSameKey(keyIn(twice), keys.ours)).toBe(true);
  });

  it("is one, or it is not known what the app goes by", () => {
    expect(() => keyIn(program("nothing"))).toThrow(/has no key/);
    expect(() => keyIn(program(keys.ours.slice(0, 100)))).toThrow(/has no key/);
    expect(() => keyIn(program(keys.ours, " ", keys.theirs))).toThrow(
      /has 2 keys/,
    );
  });
});

/** What a build leaves for `target`, and programs that answer as those of the system do. */
async function built(target, { version = VERSION, ...is } = {}) {
  const targetDir = await folder();
  const out = path.join(targetDir, target, "release");
  const arch = target.startsWith("aarch64") ? "aarch64" : "x64";
  const put = async (...at) => {
    const file = path.join(out, ...at);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, path.basename(file));
  };
  const name = `CPersona-plus_${version}_`;
  const files = {
    darwin: [
      ["dmg", `${name}${arch}.dmg`],
      ["macos", `${name}${arch}.app.tar.gz`],
    ],
    linux: [["appimage", `${name}amd64.AppImage`]],
    windows: [["nsis", `${name}x64-setup.exe`]],
  };
  const os = Object.keys(files).find((os) => target.includes(os));
  for (const at of files[os]) await put("bundle", ...at);
  const program = is.program ?? `${keys.ours} ${ENDPOINT}`;
  await writeFile(path.join(out, "cpersona-plus.exe"), program);
  const asked = [];
  const run = (what, args, how) => {
    const words = [path.basename(what), ...args].join(" ");
    asked.push(words);
    if (is.fails?.(words)) throw new Error("no");
    if (what === "/usr/bin/tar") {
      const bin = path.join(args.at(-1), "CPersona+.app/Contents/MacOS");
      mkdirSync(bin, { recursive: true });
      writeFileSync(path.join(bin, "cpersona-plus"), program, {
        mode: is.mode ?? 0o755,
      });
      writeFileSync(path.join(bin, "cpersona-plus-uv"), "uv", { mode: 0o755 });
    }
    if (what === "plutil")
      return JSON.stringify({
        CFBundleExecutable: "cpersona-plus",
        CFBundleShortVersionString: version,
        LSMinimumSystemVersion: REQUIRES.macos,
        ...is.plist,
      });
    if (what === "lipo")
      return `${is.arch?.(args.at(-1)) ?? (arch === "x64" ? "x86_64" : "arm64")}\n`;
    if (args[0] === "--appimage-extract") {
      const bin = path.join(how.cwd, "squashfs-root/usr/bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        path.join(bin, "cpersona-plus"),
        `\x7fELF${program}`,
        "latin1",
      );
      is.more?.(path.join(how.cwd, "squashfs-root"));
    }
    if (what === "dpkg-query") {
      const told = is.packages?.[args[1]];
      if (!told) throw new Error("no path found matching pattern");
      return told;
    }
    if (what === "objdump") return `GLIBC_${is.glibc ?? "2.39"} `;
  };
  return { targetDir, run, asked };
}

describe("an address in a program", () => {
  const text = "https://updates.example/app/latest.json";
  /** A program as a compiler for Intel's processors leaves it: eight bytes of the text in each
   *  instruction, the last ones first, and the end of it in four. */
  const inPieces = (text, between = 6) => {
    const pieces = [text.slice(-4)];
    for (let at = 0; at + 8 <= text.length; at += 8)
      pieces.unshift(text.slice(at, at + 8));
    const code = Buffer.alloc(between, 0x48);
    return Buffer.concat([
      Buffer.from("https:// of another text"),
      Buffer.alloc(1000),
      ...pieces.flatMap((piece) => [code, Buffer.from(piece)]),
      Buffer.alloc(1000),
    ]);
  };

  it("is found in one piece and in several", () => {
    expect(holds(Buffer.from(`before ${text} after`), text)).toBe(true);
    expect(holds(inPieces(text), text)).toBe(true);
  });

  it("is not taken for another that has most of it", () => {
    for (const other of [
      text.replace("https", "http:"),
      text.replace("latest", "newest"),
      text.replace("json", "jsox"),
    ]) {
      expect(holds(inPieces(other), text)).toBe(false);
      expect(holds(Buffer.from(other), text)).toBe(false);
    }
  });

  it("is not put together from all over the program", () => {
    expect(holds(inPieces(text, 200), text)).toBe(false);
  });

  it("is found behind a place that has only its last piece", () => {
    const end = text.slice(24, 32);
    const before = Buffer.concat([Buffer.from(end), Buffer.alloc(1000)]);
    expect(holds(Buffer.concat([before, inPieces(text)]), text)).toBe(true);
  });
});

describe("the look at what was built", () => {
  const MAC = "aarch64-apple-darwin";
  const INTEL = "x86_64-apple-darwin";
  const LINUX = "x86_64-unknown-linux-gnu";
  const WINDOWS = "x86_64-pc-windows-msvc";

  async function look(target, { isTrial = true, to, ...is } = {}) {
    const { targetDir, run, asked } = await built(target, is);
    to ??= path.join(await folder(), "release");
    const warned = [];
    const settings = isTrial ? trialSettings() : "";
    const about = await inspect(
      { target, folder: to, isTrial, settings },
      {
        run,
        targetDir,
        own: async () => VERSION,
        updater: async () => ({ pubkey: keys.ours }),
        warn: (line) => warned.push(line),
      },
    );
    expect(isSameKey(about.key, keys.ours)).toBe(true);
    return { there: (await readdir(to)).sort(), about, warned, asked };
  }

  it("hands on the files of the system, and what the app in them is", async () => {
    for (const isTrial of [true, false])
      for (const [target, [system, ...ends]] of Object.entries(HANDED_ON)) {
        const { there, about, warned } = await look(target, { isTrial });
        expect(there).toEqual([
          ...ends.map((end) => `CPersona-plus_${VERSION}_${end}`),
          `about-${system}.json`,
        ]);
        expect(about).toMatchObject({ version: VERSION, isNotarized: true });
        expect(warned).toEqual([]);
      }
  });

  it("hands on nothing that was there before", async () => {
    const to = await folder();
    for (const target of [MAC, WINDOWS])
      await expect(look(target, { to })).rejects.toThrow(/EEXIST/);
  });

  it("stops at an app with another key, another address, or none", async () => {
    for (const target of [MAC, LINUX, WINDOWS]) {
      const theirs = { program: `${keys.theirs} ${ENDPOINT}` };
      await expect(look(target, theirs)).rejects.toThrow(/another key/);
      await expect(look(target, { program: keys.ours })).rejects.toThrow(
        /does not look for updates at https:\/\/updates\.cloto\.dev/,
      );
      await expect(look(target, { program: ENDPOINT })).rejects.toThrow(
        /has no key/,
      );
    }
  });

  it("stops where a file is not there, or is of another version", async () => {
    for (const target of [MAC, LINUX, WINDOWS])
      await expect(look(target, { version: "0.9.0" })).rejects.toThrow(
        /there is no CPersona-plus_1\.0\.0-beta\.1_/,
      );
  });

  it("stops at an app that needs a newer system than updates are offered to", async () => {
    await expect(look(LINUX, { glibc: "2.43" })).rejects.toThrow(
      /needs glibc 2\.43, and updates are for 2\.39/,
    );
    await look(LINUX, { glibc: "2.4" });
    const plist = (more) => look(MAC, { plist: more });
    await expect(plist({ LSMinimumSystemVersion: "15.0" })).rejects.toThrow(
      /from macOS 15\.0 on, and updates are for 14\.0/,
    );
    await expect(
      plist({ CFBundleShortVersionString: "0.1.0" }),
    ).rejects.toThrow(/the app is 0\.1\.0/);
  });

  it("stops at a Mac app that could not be opened", async () => {
    await expect(look(MAC, { mode: 0o644 })).rejects.toThrow(
      /released:\n {2}cpersona-plus is not marked as a program$/,
    );
  });

  it("stops at a program for the other kind of Mac", async () => {
    const arch = (file) => file.endsWith("-uv") && "x86_64";
    await expect(
      look(MAC, { arch: (file) => arch(file) || "arm64" }),
    ).rejects.toThrow(/cpersona-plus-uv is for x86_64, not arm64/);
    await expect(look(INTEL, { arch: () => "arm64" })).rejects.toThrow(
      /cpersona-plus is for arm64, not x86_64/,
    );
  });

  it("stops a release whose Mac files Apple does not vouch for, and warns in a trial", async () => {
    for (const [said, why] of [
      ["codesign", "is not signed"],
      ["spctl", "is not notarized"],
      ["stapler", "is not stapled"],
    ])
      for (const [end, name] of [
        [".app", "CPersona+.app"],
        [".dmg", `CPersona-plus_${VERSION}_aarch64.dmg`],
      ]) {
        const fails = (words) => words.includes(said) && words.endsWith(end);
        await expect(look(MAC, { isTrial: false, fails })).rejects.toThrow(
          `cannot be released:\n  ${name} ${why}`,
        );
        const { warned, about } = await look(MAC, { fails });
        expect(warned).toEqual([
          `::warning::${name} ${why}, which a release has to be`,
        ]);
        expect(about.isNotarized).toBe(false);
      }
  });

  it("finds the newest glibc among the programs, and asks of no other file", async () => {
    const dir = await folder();
    const files = ["a", "b", "text"].map((name) => path.join(dir, name));
    await writeFile(files[0], "\x7fELF1", "latin1");
    await writeFile(files[1], "\x7fELF2", "latin1");
    await writeFile(files[2], "GLIBC_9.9");
    const told = {
      a: "  0x00 02 GLIBC_2.9\n  0x00 03 GLIBC_2.34\n  0x00 04 GLIBC_ABI_DT_RELR",
      b: "  0x00 02 GLIBC_2.2.5\n  0x00 03 GLIBCXX_3.4.32",
    };
    const run = (_, [, file]) => told[path.basename(file)];
    const programs = await programsAmong(files);
    expect(programs).toEqual(files.slice(0, 2));
    expect(neededGlibc(programs, run)).toBe("2.34");
    expect(() => neededGlibc([], run)).toThrow(/no program/);
  });

  it("stops at an AppImage with a library whose license did not come along", async () => {
    // The system: a package for developers, whose link leads to the library in another package.
    const system = await realpath(await folder());
    const [link, real] = ["libx.so", "libx.so.0.1"].map((name) =>
      path.join(system, name),
    );
    writeFileSync(real, "");
    symlinkSync(real, link);
    const packages = {
      "*/liba.so.1": `other:amd64, liba1:i386: ${system}/liba.so.1\n`,
      "*/libx.so": `libx-dev:amd64: ${link}\n`,
      [real]: `libx0:amd64: ${real}\n`,
    };
    const having = (licensed, files) => (root) => {
      for (const name of licensed) {
        const doc = path.join(root, "usr/share/doc", name);
        mkdirSync(doc, { recursive: true });
        writeFileSync(path.join(doc, "copyright"), "its license");
      }
      mkdirSync(path.join(root, "usr/lib"), { recursive: true });
      for (const file of files)
        writeFileSync(path.join(root, file), "\x7fELF", "latin1");
    };
    const libraries = ["usr/lib/liba.so.1", "usr/lib/libx.so"];
    const ours = ["AppRun.wrapped", "usr/bin/cpersona-plus-uv"];
    const lookWith = (licensed, files) =>
      look(LINUX, { packages, more: having(licensed, files) });
    await lookWith(["liba1", "libx0"], [...ours, ...libraries]);
    await expect(lookWith(["liba1"], libraries)).rejects.toThrow(
      /released:\n {2}there is no license with usr\/lib\/libx\.so, of libx-dev or libx0$/,
    );
    await expect(lookWith(["libx0"], libraries)).rejects.toThrow(
      /released:\n {2}there is no license with usr\/lib\/liba\.so\.1, of other or liba1$/,
    );
    await expect(lookWith([], ["usr/lib/liby.so"])).rejects.toThrow(
      /usr\/lib\/liby\.so, of nobody$/,
    );
  });
});

/** What the build for each system hands on. */
const HANDED_ON = {
  "aarch64-apple-darwin": [
    "darwin-aarch64",
    "aarch64.app.tar.gz",
    "aarch64.dmg",
  ],
  "x86_64-apple-darwin": ["darwin-x86_64", "x64.app.tar.gz", "x64.dmg"],
  "x86_64-unknown-linux-gnu": ["linux-x86_64", "amd64.AppImage"],
  "x86_64-pc-windows-msvc": ["windows-x86_64", "x64-setup.exe"],
};

/** A folder with one for each build and what that hands on, changed by `change`. */
async function handedOn(change = () => {}) {
  const at = await folder();
  const abouts = {};
  for (const system of Object.keys(UPDATES))
    abouts[system] = { version: VERSION, key: keys.ours, isNotarized: true };
  change(abouts);
  for (const [target, [system, ...ends]] of Object.entries(HANDED_ON)) {
    const dir = path.join(at, `built-${target}`);
    await mkdir(dir);
    for (const name of ends.map((end) => `CPersona-plus_${VERSION}_${end}`))
      await writeFile(path.join(dir, name), `the content of ${name}`);
    const about = path.join(dir, `about-${system}.json`);
    await writeFile(about, JSON.stringify(abouts[system]));
  }
  return at;
}

describe("the files of all systems together", () => {
  const steps = {
    own: async () => VERSION,
    updater: async () => ({ pubkey: keys.ours }),
  };
  const gathered = (from, isTrial = false, more = {}) => {
    const of = { from, folder: path.join(from, "release") };
    return gather({ ...of, version: VERSION, isTrial }, { ...steps, ...more });
  };

  it("are taken when they are all there, and give the key in the apps", async () => {
    const at = await handedOn();
    expect(await gathered(at)).toBe(keys.ours);
    const release = path.join(at, "release");
    expect((await readdir(release)).sort()).toEqual(builtFiles(VERSION));
    for (const name of builtFiles(VERSION))
      expect(await readFile(path.join(release, name), "utf8")).toBe(
        `the content of ${name}`,
      );
  });

  it("are taken without the Mac's only where that is said", async () => {
    const at = await handedOn();
    for (const target of ["aarch64", "x86_64"])
      await rm(path.join(at, `built-${target}-apple-darwin`), {
        recursive: true,
      });
    await expect(gathered(at)).rejects.toThrow(/aarch64\.dmg is missing/);
    const of = { from: at, folder: path.join(at, "release"), version: VERSION };
    const steps = { own: async () => VERSION };
    const asked = { ...of, isTrial: true, isWithoutMac: true };
    expect(await gather(asked, steps)).toBe(keys.ours);
    expect((await readdir(of.folder)).sort()).toEqual([
      `CPersona-plus_${VERSION}_amd64.AppImage`,
      `CPersona-plus_${VERSION}_x64-setup.exe`,
    ]);
  });

  it("are not taken with one missing or one too many", async () => {
    for (const isTrial of [true, false]) {
      const all = await readdir(await handedOn(), { recursive: true });
      const files = all.filter((name) => name.includes(path.sep));
      expect(files).toHaveLength(10);
      for (const name of files) {
        const at = await handedOn();
        await rm(path.join(at, name));
        await expect(gathered(at, isTrial), name).rejects.toThrow(
          `${path.basename(name)} is missing`,
        );
      }
      const at = await handedOn();
      const more = "CPersona+_1.0.0-beta.1_x64.dmg";
      await writeFile(path.join(at, "built-x86_64-apple-darwin", more), "");
      await expect(gathered(at, isTrial)).rejects.toThrow(
        `${more} is no file for x86_64-apple-darwin of version ${VERSION}`,
      );
    }
  });

  it("are not taken from the build of another system", async () => {
    const windows = "built-x86_64-pc-windows-msvc";
    const mac = "built-aarch64-apple-darwin";
    const all = await readdir(path.join(await handedOn(), mac));
    expect(all).toHaveLength(3);
    for (const isTrial of [true, false])
      for (const name of all) {
        const beside = await handedOn();
        await writeFile(path.join(beside, windows, name), "false");
        const instead = await handedOn();
        await cp(
          path.join(instead, mac, name),
          path.join(instead, windows, name),
        );
        await rm(path.join(instead, mac, name));
        for (const at of [beside, instead])
          await expect(gathered(at, isTrial)).rejects.toThrow(
            `${name} is no file for x86_64-pc-windows-msvc`,
          );
        expect(await readdir(beside)).not.toContain("release");
      }
  });

  it("are not taken where one app is of another version or has another key", async () => {
    for (const isTrial of [true, false])
      for (const system of Object.keys(UPDATES)) {
        const version = await handedOn((all) => {
          all[system].version = "0.9.0";
        });
        await expect(gathered(version, isTrial)).rejects.toThrow(
          `about-${system}.json is of version 0.9.0`,
        );
        const key = await handedOn((all) => {
          all[system].key = keys.theirs;
        });
        await expect(gathered(key, isTrial)).rejects.toThrow(
          /another key than/,
        );
      }
  });

  it("are not taken for a release that is not as the repository says", async () => {
    const notarized = () =>
      handedOn((all) => {
        all["darwin-x86_64"].isNotarized = false;
      });
    await expect(gathered(await notarized())).rejects.toThrow(
      /about-darwin-x86_64\.json says that the app is not notarized/,
    );
    await gathered(await notarized(), true);
    const own = async () => "1.0.0";
    await expect(gathered(await handedOn(), false, { own })).rejects.toThrow(
      /the repository is of version 1\.0\.0/,
    );
    const updater = async () => ({ pubkey: keys.theirs });
    await expect(
      gathered(await handedOn(), false, { updater }),
    ).rejects.toThrow(/another key than the repository/);
    await gathered(await handedOn(), true, { own, updater });
  });
});

/** The settings of a release must not reach the tests. */
const clean = () => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("TAURI_")),
  ),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
});

/** A folder with all files of a release, signed and with their sums. */
async function sealed(isWithoutMac = false) {
  const at = await folder();
  for (const name of builtFiles(VERSION, isWithoutMac))
    await writeFile(path.join(at, name), `the content of ${name}`);
  const of = { folder: at, version: VERSION, isTrial: true, isWithoutMac };
  sign(of, { env: clean(), keyFile: path.join(away, "ours") });
  await seal({ ...of, key: keys.ours, isSigned: true });
  return at;
}

describe("the signatures and the sums", () => {
  let whole;
  beforeAll(async () => {
    whole = await sealed();
  });
  const copy = async () => {
    const at = await folder();
    await cp(whole, at, { recursive: true });
    return at;
  };

  it("are of every file, by the names they are downloaded by", async () => {
    expect((await readdir(whole)).sort()).toEqual(releaseFiles(VERSION));
    const sums = await readFile(path.join(whole, "SHA256SUMS.txt"), "utf8");
    const lines = sums.trimEnd().split("\n");
    expect(lines).toHaveLength(10);
    const name = `CPersona-plus_${VERSION}_x64.dmg`;
    expect(lines).toContain(`${sha256(`the content of ${name}`)}  ${name}`);
    const given = await sumsIn(whole, VERSION);
    expect(Object.keys(given)).toEqual(releaseFiles(VERSION));
    expect(given["SHA256SUMS.txt"]).toBe(sha256(sums));
  });

  it("say themselves whether the release is for the Mac", async () => {
    const without = await sealed(true);
    const names = Object.keys(await sumsIn(without, VERSION));
    expect(names).toEqual([
      `CPersona-plus_${VERSION}_amd64.AppImage`,
      `CPersona-plus_${VERSION}_amd64.AppImage.sig`,
      `CPersona-plus_${VERSION}_x64-setup.exe`,
      `CPersona-plus_${VERSION}_x64-setup.exe.sig`,
      "SHA256SUMS.txt",
    ]);
    const written = (at) => readFile(path.join(at, "SHA256SUMS.txt"), "utf8");
    const all = filesOf(await written(whole), VERSION);
    expect(all.isWithoutMac).toBe(false);
    const fewer = await written(without);
    expect(filesOf(fewer, VERSION)).toEqual({
      files: names,
      isWithoutMac: true,
    });
    // One kind of Mac alone is no release, and neither is one without Windows or of another version.
    const lines = (await written(whole)).split("\n");
    const less = (part) => lines.filter((l) => !l.includes(part)).join("\n");
    for (const part of ["aarch64", "setup.exe", ".sig"])
      expect(() => filesOf(less(part), VERSION), part).toThrow(/is not of the/);
    expect(() => filesOf(fewer, "1.0.0")).toThrow(/is not of the files/);
    // Files that got lost on the way do not make it one without the Mac.
    const lost = await copy();
    for (const name of await readdir(lost))
      if (/aarch64|x64\.(dmg|app)/.test(name)) await rm(path.join(lost, name));
    await expect(sumsIn(lost, VERSION)).rejects.toThrow(/has not the files/);
  });

  it("are made with the key of the release, which a release has to have", async () => {
    const ran = [];
    const run = (_, args, { env }) => ran.push({ args, env });
    const of = { folder: "x", version: VERSION, isTrial: false };
    const secrets = { TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "p" };
    for (const env of [secrets, { ...secrets, TAURI_SIGNING_PRIVATE_KEY: "" }])
      expect(() => sign(of, { env, run })).toThrow(/has no secret/);
    const env = { ...secrets, TAURI_SIGNING_PRIVATE_KEY: "k" };
    sign(of, { env, run });
    expect(ran).toHaveLength(4);
    for (const { args, env: given } of ran) {
      expect(given).toEqual(env);
      expect(args.slice(1, 5)).toEqual([
        "signer",
        "sign",
        "--app-version",
        VERSION,
      ]);
      expect(args.join(" ")).not.toMatch(/ k( |$)/);
    }
  });

  it("are refused where the app would refuse them, or one is missing", async () => {
    const again = (folder, key = keys.ours) =>
      seal({ folder, version: VERSION, key, isSigned: true });
    await expect(again(await copy(), keys.theirs)).rejects.toThrow(
      /signed with another key/,
    );
    const linux = UPDATES["linux-x86_64"](VERSION);
    const without = await copy();
    for (const end of ["", ".sig"]) await rm(path.join(without, linux + end));
    await expect(again(without)).rejects.toThrow("nothing is for linux-x86_64");
  });

  it("are left out in a trial that is signed elsewhere, but for the sums", async () => {
    const at = await folder();
    for (const name of builtFiles(VERSION))
      await writeFile(path.join(at, name), name);
    await seal({ folder: at, version: VERSION, isSigned: false });
    expect(await readdir(at)).toHaveLength(7);
  });

  it("show a file that was changed, one that is missing and one too many", async () => {
    const dmg = `CPersona-plus_${VERSION}_x64.dmg`;
    const changed = await copy();
    await writeFile(path.join(changed, dmg), "another");
    await expect(sumsIn(changed, VERSION)).rejects.toThrow(
      `${dmg} is not the file`,
    );
    const missing = await copy();
    await rm(path.join(missing, dmg));
    await expect(sumsIn(missing, VERSION)).rejects.toThrow(/has not the files/);
    const more = await copy();
    await writeFile(path.join(more, "x"), "");
    await expect(sumsIn(more, VERSION)).rejects.toThrow(/has not the files/);
  });
});

describe("the draft", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  let whole;
  let sums;
  beforeAll(async () => {
    whole = await sealed();
    sums = await sumsIn(whole, VERSION);
  });

  /** GitHub as the draft is made there, changed by `change`. */
  function github({ releases = [], tags = [], change = () => {} } = {}) {
    const ran = [];
    const run = (_, args) => {
      const value = (name) => args[args.indexOf(name) + 1];
      ran.push(args);
      if (args[0] === "api") {
        const all = args.at(-1).includes("/tags") ? tags : releases;
        // In two pages, the first of which is empty.
        return JSON.stringify([[], all]);
      }
      const files = args.filter((arg) => arg.startsWith(whole));
      const made = {
        tag_name: args[2],
        draft: args.includes("--draft"),
        prerelease: args.includes("--prerelease"),
        target_commitish: value("--target"),
        body: value("--notes"),
        html_url: "https://github.com/x",
        assets: files.map((file) => ({
          name: path.basename(file),
          digest: `sha256:${sums[path.basename(file)]}`,
        })),
      };
      change(made);
      releases.push(made);
    };
    return { run, ran, releases };
  }
  const make = (run) =>
    draft({ folder: whole, version: VERSION, sha: SHA, repo: "o/r" }, run);

  it("has every file, points at the commit that was built, and is not published", async () => {
    const { run, ran, releases } = github();
    expect(await make(run)).toBe("https://github.com/x");
    const [made] = releases;
    expect(made).toMatchObject({
      tag_name: `v${VERSION}`,
      draft: true,
      prerelease: true,
      target_commitish: SHA,
    });
    expect(made.assets.map((asset) => asset.name).sort()).toEqual(
      releaseFiles(VERSION),
    );
    const changing = ran.filter(([what]) => what !== "api");
    expect(changing.map((args) => args.slice(0, 2))).toEqual([
      ["release", "create"],
    ]);
    expect(changing[0]).toContain("o/r");
  });

  it("is not made beside another of the same version", async () => {
    const there = { tag_name: `v${VERSION}`, draft: true, assets: [] };
    const { run, ran } = github({ releases: [there] });
    await expect(make(run)).rejects.toThrow(/already/);
    expect(ran.every(([what]) => what === "api")).toBe(true);
  });

  it("is said to be wrong where GitHub has other than was built", async () => {
    for (const [change, why] of [
      [(made) => Object.assign(made, { draft: false }), /it is published/],
      [
        (made) => Object.assign(made, { target_commitish: "main" }),
        /it is of main, not of 0123/,
      ],
      [(made) => made.assets.pop(), /is not there as it was built/],
      [
        (made) => Object.assign(made.assets[0], { digest: "sha256:0" }),
        /aarch64\.app\.tar\.gz is not there as it was built/,
      ],
      [(made) => made.assets.push({ name: "more" }), /it has 12 files, not 11/],
    ])
      await expect(make(github({ change }).run)).rejects.toThrow(why);
  });

  it("begins with the files, and leaves what is new to a person", async () => {
    const cpersona = await cpersonaVersion();
    expect(cpersona).toMatch(/^\d+\.\d+\.\d+/);
    const text = frame("1.0.0", cpersona);
    for (const name of builtFiles("1.0.0").filter((f) => !f.endsWith(".gz")))
      expect(text).toContain(`\`${name}\``);
    expect(text).toContain(`installs CPersona ${cpersona}.`);
    expect(text).toMatch(/^<!-- Write here/);
    expect(text).not.toContain("for the Mac yet");

    const without = frame("1.0.0", cpersona, true);
    for (const name of builtFiles("1.0.0", true))
      expect(without).toContain(`\`${name}\``);
    expect(without).not.toMatch(/macOS|dmg/);
    expect(without).toContain("There is none for the Mac yet.");
  });
});
