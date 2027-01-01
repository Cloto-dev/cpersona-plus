#!/usr/bin/env node
// The steps of .github/workflows/release.yml, which docs/releasing.md describes. Each is
//
//   node scripts/release.mjs <step>
//
// and takes what it needs from the environment. A trial makes every file of a release, with a key
// that nothing else goes by, and can be told another version. Only a trial can: a release is what
// the files of the repository say.

import { execFileSync } from "node:child_process";
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  bundle,
  bundlesOf,
  cargoTarget,
  INSTALLERS,
  UPDATES,
} from "./bundle.mjs";
import { sha256 } from "./fetch-uv.mjs";
import { neededGlibc, programsAmong, withoutLicense } from "./linux-files.mjs";
import { objections } from "./mac-files.mjs";
import { check, isSameKey, keyIn, REQUIRES, readKey } from "./update-feed.mjs";
import {
  compare,
  isPrerelease,
  isVersion,
  ownVersion,
  version as versionOf,
} from "./versions.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The public key that the first release went out with; empty before that. Every copy of the app
 *  takes only updates signed with its other half, so a release with another key would leave its
 *  users without any further update. docs/releasing.md says when this may change. */
export const FIRST_KEY = "";

/** The settings that a release is built with and a build from the source is not: where the app
 *  looks for updates, and the key it checks them with. */
const RELEASE_SETTINGS = path.join("src-tauri", "tauri.release.conf.json");

/** The targets a release is built for, as the updater names them. */
const SYSTEMS = {
  "aarch64-apple-darwin": "darwin-aarch64",
  "x86_64-apple-darwin": "darwin-x86_64",
  "x86_64-unknown-linux-gnu": "linux-x86_64",
  "x86_64-pc-windows-msvc": "windows-x86_64",
};

export const SUMS = "SHA256SUMS.txt";
/** The folder with the key of a trial, and the key in it. */
const TRIAL_KEY = path.join("trial-key", "key");

const isMac = (system) => system.startsWith("darwin-");

/** The systems of a release, by the updater's names. One without the Mac is for the time in
 *  which there is no certificate of Apple's yet. */
const systemsOf = (isWithoutMac = false) =>
  Object.values(SYSTEMS).filter((system) => !(isWithoutMac && isMac(system)));

/** Every file of a release that is built, without the signatures and the sums. */
export function builtFiles(version, isWithoutMac) {
  const names = systemsOf(isWithoutMac).flatMap((system) =>
    [INSTALLERS, UPDATES].map((kind) => kind[system](version)),
  );
  return [...new Set(names)].sort();
}

/** Every file that people and the app download from a release. */
export function releaseFiles(version, isWithoutMac) {
  const signatures = systemsOf(isWithoutMac).map(
    (system) => `${UPDATES[system](version)}.sig`,
  );
  return [...builtFiles(version, isWithoutMac), ...signatures, SUMS].sort();
}

/** The files of the release of `version` whose sums are `written`. Those have to be all files of
 *  a release, for every system or for every one but the Mac. */
export function filesOf(written, version) {
  const names = [...written.matchAll(/^[0-9a-f]{64} {2}(.+)$/gm)];
  const there = [...names.map(([, name]) => name), SUMS].sort();
  for (const isWithoutMac of [false, true]) {
    const files = releaseFiles(version, isWithoutMac);
    if (files.join() === there.join()) return { files, isWithoutMac };
  }
  throw new Error(
    `${SUMS} is not of the files of version ${version}, but of:${text(there)}`,
  );
}

const text = (list) => `\n  ${list.join("\n  ")}`;

/** The updater's settings for a release, or an error where one with them could not be updated. */
export async function releaseUpdater(repo = REPO, first = FIRST_KEY) {
  const settings = await readFile(path.join(repo, RELEASE_SETTINGS), "utf8");
  const { updater } = JSON.parse(settings).plugins;
  if (!updater.pubkey || !first)
    throw new Error(
      "there is no key for updates yet, and an app that is released without one can never be updated: see docs/releasing.md",
    );
  if (!isSameKey(updater.pubkey, first))
    throw new Error(
      `the key in ${RELEASE_SETTINGS} is not that of the first release, and no copy of the app would take this one`,
    );
  return updater;
}

/** Stops unless `version` can be the next: there is no release or tag of it, not even a draft,
 *  and none of a later one. A finished version has only the finished ones before it, so that one
 *  with a fix can still come while the next is out for a trial. */
export function isNext(version, { releases, tags }) {
  const all = [...releases.map((r) => r.tag_name), ...tags.map((t) => t.name)];
  if (all.includes(`v${version}`))
    throw new Error(`there is a release or a tag v${version} already`);
  const out = releases.filter((r) => !r.draft).map((r) => r.tag_name);
  const later = [...out, ...tags.map((t) => t.name)]
    .filter((name) => name.startsWith("v") && isVersion(name.slice(1)))
    .filter((name) => compare(name.slice(1), version) > 0)
    .filter((name) => isPrerelease(version) || !isPrerelease(name.slice(1)));
  if (later.length > 0)
    throw new Error(
      `${version} is not higher than what is out: ${[...new Set(later)].join(", ")}`,
    );
}

/** What is to be built: the version, and for a trial the settings that go over the
 *  repository's. `isKeyMade` tells whether the run itself has the key of the trial. */
export async function plan(
  { isTrial, askedVersion = "", askedKey = "", ref },
  { own = ownVersion, updater = releaseUpdater, published, makeKey },
) {
  const version = await own();
  if (!isTrial) {
    if (askedVersion || askedKey)
      throw new Error(
        "a release is built as the repository says: only a trial takes a version or a key",
      );
    if (ref !== "refs/heads/main")
      throw new Error(`a release is made from main, not from ${ref}`);
    await updater();
    isNext(version, await published());
    return { version, settings: "", isKeyMade: false };
  }
  const as = askedVersion ? versionOf(askedVersion) : version;
  if (askedKey) readKey(askedKey);
  const pubkey = askedKey || (await makeKey());
  const settings = { version: as, plugins: { updater: { pubkey } } };
  return {
    version: as,
    settings: JSON.stringify(settings),
    isKeyMade: !askedKey,
  };
}

/** The settings of a trial, or an error where a release has any or a trial has none. */
function trialSettings({ isTrial, settings }) {
  if (isTrial !== Boolean(settings))
    throw new Error("a trial has settings of its own, and a release none");
  return settings ? JSON.parse(settings) : undefined;
}

/** Takes the `part` of building the app that is named, `compile` or `pack`. */
export async function build(part, asked, make = bundle) {
  trialSettings(asked);
  const { target, settings } = asked;
  const more = settings ? ["--config", settings] : [];
  const args = ["--target", target, "--config", RELEASE_SETTINGS, ...more];
  return make(args, undefined, part);
}

/** Every file in `dir`, also in the folders there. */
async function walk(dir) {
  const all = await readdir(dir, { recursive: true, withFileTypes: true });
  return all
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** The app that was packed for a system: the bytes of its program, and what is wrong with it. */
const LOOKS = {
  async darwin({ update, target, version, away, run }) {
    run("/usr/bin/tar", ["-xzf", update, "-C", away]);
    const [name] = await readdir(away);
    const app = path.join(away, name);
    const contents = path.join(app, "Contents");
    const plist = ["-convert", "json", "-o", "-"];
    const about = JSON.parse(
      run("plutil", [...plist, path.join(contents, "Info.plist")], {
        encoding: "utf8",
      }),
    );
    const program = path.join(contents, "MacOS", about.CFBundleExecutable);
    const problems = [];
    const least = about.LSMinimumSystemVersion;
    if (least !== REQUIRES.macos)
      problems.push(
        `the app opens from macOS ${least} on, and updates are for ${REQUIRES.macos}`,
      );
    if (about.CFBundleShortVersionString !== version)
      problems.push(`the app is ${about.CFBundleShortVersionString}`);
    // Both kinds of Mac have theirs built on one.
    const kind = target.startsWith("aarch64") ? "arm64" : "x86_64";
    for (const file of await walk(path.dirname(program))) {
      if (((await stat(file)).mode & 0o111) === 0)
        problems.push(`${path.basename(file)} is not marked as a program`);
      const is = run("lipo", ["-archs", file], { encoding: "utf8" }).trim();
      if (is !== kind)
        problems.push(`${path.basename(file)} is for ${is}, not ${kind}`);
    }
    return { program: await readFile(program), problems, app };
  },

  async linux({ update, away, run }) {
    run(update, ["--appimage-extract"], { cwd: away, stdio: "pipe" });
    const root = path.join(away, "squashfs-root");
    const there = await walk(root);
    const programs = await programsAmong(there);
    const needed = neededGlibc(programs, run);
    const least = REQUIRES.linux_glibc;
    const bare = await withoutLicense(root, programs, there, run);
    const problems = bare.map((file) => `there is no license with ${file}`);
    if (needed.localeCompare(least, "en", { numeric: true }) > 0)
      problems.push(
        `the app needs glibc ${needed}, and updates are for ${least}`,
      );
    const program = path.join(root, "usr", "bin", "cpersona-plus");
    return { program: await readFile(program), problems };
  },

  // The installer is packed in a way that nothing here reads. This is the file that it is made of.
  async windows({ built }) {
    const program = path.join(built, "cpersona-plus.exe");
    return { program: await readFile(program), problems: [] };
  },
};

/** How far apart the pieces of one text are at most, in bytes of a program. */
const NEAR = 256;

/** Whether `program` holds `text`: as it is, or in the pieces a compiler for Intel's processors makes
 *  of a short one. It leaves eight bytes at a time in the instructions that put the text together,
 *  in any order, and the last of it in four. */
export function holds(program, text) {
  const bytes = Buffer.from(text);
  const pieces = [bytes.subarray(-4)];
  for (let at = 0; at + 8 <= bytes.length; at += 8)
    pieces.push(bytes.subarray(at, at + 8));
  const last = pieces.at(-1);
  for (
    let at = program.indexOf(last);
    at !== -1;
    at = program.indexOf(last, at + 1)
  ) {
    const around = program.subarray(Math.max(0, at - NEAR), at + NEAR);
    if (pieces.every((piece) => around.includes(piece))) return true;
  }
  return false;
}

/** Looks at what was built for `target`, copies its files to `folder`, and leaves there what the
 *  signing job has to know of the app. An error names all that is wrong. */
export async function inspect(
  { target, folder, ...asked },
  {
    run = execFileSync,
    targetDir = cargoTarget(),
    own = ownVersion,
    updater = releaseUpdater,
    warn = console.log,
  } = {},
) {
  const trial = trialSettings(asked);
  const version = trial?.version ?? (await own());
  const system = SYSTEMS[target];
  const [os] = system.split("-");
  const expected = trial?.plugins.updater ?? (await updater());
  const bundles = bundlesOf(targetDir, target);
  const there = await walk(bundles);
  const find = (name) => {
    const file = there.find((file) => path.basename(file) === name);
    if (!file) throw new Error(`there is no ${name} in ${bundles}`);
    return file;
  };
  const update = find(UPDATES[system](version));
  const installer = find(INSTALLERS[system](version));
  const away = await mkdtemp(path.join(tmpdir(), "cpersona-plus-look-"));
  try {
    const built = path.dirname(bundles);
    const looked = { update, target, version, away, built, run };
    const { program, problems, app } = await LOOKS[os](looked);
    const key = keyIn(program);
    if (!isSameKey(key, expected.pubkey))
      problems.push("the app has another key for updates than it was given");
    const release = await readFile(path.join(REPO, RELEASE_SETTINGS), "utf8");
    for (const at of JSON.parse(release).plugins.updater.endpoints)
      if (!holds(program, at))
        problems.push(`the app does not look for updates at ${at}`);
    const missing = app
      ? [app, installer].flatMap((file) => objections(file, run))
      : [];
    if (asked.isTrial)
      for (const objection of missing)
        warn(`::warning::${objection}, which a release has to be`);
    else problems.push(...missing);
    if (problems.length > 0)
      throw new Error(
        `what was built for ${system} cannot be released:${text(problems)}`,
      );
    // All that is in it is handed on, so it is not to be there before.
    await mkdir(folder);
    for (const file of new Set([update, installer]))
      await copyFile(file, path.join(folder, path.basename(file)));
    const about = { version, key, isNotarized: missing.length === 0 };
    const file = path.join(folder, `about-${system}.json`);
    await writeFile(file, `${JSON.stringify(about)}\n`);
    return about;
  } finally {
    await rm(away, { recursive: true, force: true });
  }
}

/** Puts the files of every system into `folder`, out of what `inspect` left, which is in a folder
 *  in `from` for each build. Stops unless each build has the files of its own system and no
 *  other, all of one version and with one key in the apps, and gives that key. */
export async function gather(
  { from, folder, version, isTrial, isWithoutMac },
  { own = ownVersion, updater = releaseUpdater } = {},
) {
  const abouts = [];
  const files = [];
  const problems = [];
  const systems = systemsOf(isWithoutMac);
  for (const [target, system] of Object.entries(SYSTEMS)) {
    if (!systems.includes(system)) continue;
    const dir = path.join(from, `built-${target}`);
    const there = await readdir(dir).catch(() => []);
    const about = `about-${system}.json`;
    const its = [UPDATES, INSTALLERS].map((kind) => kind[system](version));
    const expected = [...new Set(its), about];
    for (const name of expected.filter((name) => !there.includes(name)))
      problems.push(`${name} is missing`);
    // It could be another system's, whose build is not the one that made it.
    for (const name of there.filter((name) => !expected.includes(name)))
      problems.push(`${name} is no file for ${target} of version ${version}`);
    abouts.push(path.join(dir, about));
    files.push(...expected.slice(0, -1).map((name) => path.join(dir, name)));
  }
  const stop = () => {
    if (problems.length > 0)
      throw new Error(`this is no whole release:${text(problems)}`);
  };
  stop();
  const read = async (file) => JSON.parse(await readFile(file, "utf8"));
  const said = await Promise.all(abouts.map(read));
  const [{ key }] = said;
  for (const [i, about] of said.entries()) {
    const name = path.basename(abouts[i]);
    if (about.version !== version)
      problems.push(`${name} is of version ${about.version}`);
    if (!isSameKey(about.key, key))
      problems.push(`${name} has another key than ${path.basename(abouts[0])}`);
    if (!isTrial && !about.isNotarized)
      problems.push(`${name} says that the app is not notarized`);
  }
  if (!isTrial) {
    if (version !== (await own()))
      problems.push(`the repository is of version ${await own()}`);
    if (!isSameKey(key, (await updater()).pubkey))
      problems.push("the apps have another key than the repository");
  }
  stop();
  await mkdir(folder);
  for (const file of files)
    await rename(file, path.join(folder, path.basename(file)));
  return key;
}

/** Signs what the app is updated with. The key is in the environment, or for a trial in a file,
 *  and only Tauri reads it. */
export function sign(
  { folder, version, isTrial, isWithoutMac },
  { env = process.env, keyFile = TRIAL_KEY, run = execFileSync } = {},
) {
  const { TAURI_SIGNING_PRIVATE_KEY: key, ...given } = env;
  // Tauri takes one or the other.
  if (isTrial) given.TAURI_SIGNING_PRIVATE_KEY_PATH = path.resolve(keyFile);
  else if (key) given.TAURI_SIGNING_PRIVATE_KEY = key;
  else
    throw new Error(
      "the environment `release` has no secret TAURI_SIGNING_PRIVATE_KEY: see docs/releasing.md",
    );
  for (const system of systemsOf(isWithoutMac)) {
    const file = path.resolve(folder, UPDATES[system](version));
    const args = tauri("signer", "sign", "--app-version", version, file);
    // What it says is the signature, which is in a file too.
    run(process.execPath, args, {
      env: given,
      stdio: ["ignore", "ignore", "inherit"],
    });
  }
}

function tauri(...args) {
  const cli = path.join("node_modules", "@tauri-apps", "cli", "tauri.js");
  return [path.join(REPO, cli), ...args];
}

/** Checks the signatures as the app with this `key` will, and writes the sums. A trial that was
 *  given its key has nothing signed. */
export async function seal({ folder, version, key, isSigned, isWithoutMac }) {
  if (isSigned) {
    const systems = Object.keys(await check({ folder, version, key }));
    const gone = systemsOf(isWithoutMac).filter((s) => !systems.includes(s));
    if (gone.length > 0) throw new Error(`nothing is for ${gone.join(", ")}`);
  }
  const names = (await readdir(folder)).filter((name) => name !== SUMS).sort();
  const sum = async (name) =>
    `${sha256(await readFile(path.join(folder, name)))}  ${name}\n`;
  const sums = await Promise.all(names.map(sum));
  await writeFile(path.join(folder, SUMS), sums.join(""));
}

/** The sums in `folder` by the names of the files, after a look that they are right and that no
 *  file of version `version` is missing. */
export async function sumsIn(folder, version) {
  const there = (await readdir(folder)).sort();
  const written = there.includes(SUMS)
    ? await readFile(path.join(folder, SUMS), "utf8")
    : "";
  const { files } = filesOf(written, version);
  if (there.join() !== files.join())
    throw new Error(
      `${folder} has not the files of a release, but:${text(there)}`,
    );
  const sums = {};
  for (const name of there) {
    sums[name] = sha256(await readFile(path.join(folder, name)));
    if (name !== SUMS && !written.includes(`${sums[name]}  ${name}\n`))
      throw new Error(`${name} is not the file that ${SUMS} is of`);
  }
  return sums;
}

/** The text that the draft begins with. A person writes the rest before it is published. */
export function frame(version, cpersona, isWithoutMac) {
  const mac = [
    [
      `macOS ${parseInt(REQUIRES.macos, 10)} or later, Apple silicon`,
      INSTALLERS["darwin-aarch64"],
    ],
    [
      `macOS ${parseInt(REQUIRES.macos, 10)} or later, Intel`,
      INSTALLERS["darwin-x86_64"],
    ],
  ];
  const rows = [
    ["Windows 10 or 11, x64", INSTALLERS["windows-x86_64"]],
    ...(isWithoutMac ? [] : mac),
    [
      `Linux, x64, with glibc ${REQUIRES.linux_glibc} or later`,
      INSTALLERS["linux-x86_64"],
    ],
  ];
  return `<!-- Write here what is new for the people who use the app. -->

## Files

| For | File |
| --- | --- |
${rows.map(([system, name]) => `| ${system} | \`${name(version)}\` |`).join("\n")}

${isWithoutMac ? "There is none for the Mac yet.\n\n" : ""}The app updates itself with the other files. \`${SUMS}\` has the SHA-256 of each.

This version installs CPersona ${cpersona}.
`;
}

/** The version of CPersona that the app installs. */
export async function cpersonaVersion() {
  const project = path.join(REPO, "src-tauri", "runtime", "pyproject.toml");
  const found = /"cpersona\[embedding\]==([^"]+)"/.exec(
    await readFile(project, "utf8"),
  );
  if (!found) throw new Error(`${project} names no version of CPersona`);
  return found[1];
}

/** Makes the draft of the release, at the commit that was built, and gives its address. Nothing
 *  here publishes it: a person does, and GitHub makes the tag then. */
export async function draft(
  { folder, version, sha, repo },
  run = execFileSync,
) {
  const sums = await sumsIn(folder, version);
  const isWithoutMac = !Object.hasOwn(
    sums,
    INSTALLERS["darwin-aarch64"](version),
  );
  // Here the drafts are seen too, which the plan could not.
  isNext(version, published(repo, run));
  const tag = `v${version}`;
  const files = Object.keys(sums).map((name) => path.join(folder, name));
  const about = [
    ...["--draft", "--target", sha, "--title", `CPersona+ ${version}`],
    ...(isPrerelease(version) ? ["--prerelease"] : []),
    ...["--notes", frame(version, await cpersonaVersion(), isWithoutMac)],
  ];
  const how = { stdio: "inherit" };
  run(
    "gh",
    ["release", "create", tag, "--repo", repo, ...about, ...files],
    how,
  );
  const made = list(`repos/${repo}/releases`, run).filter(
    (release) => release.tag_name === tag,
  );
  if (made.length !== 1) throw new Error(`there are ${made.length} of ${tag}`);
  const [release] = made;
  const problems = release.draft ? [] : ["it is published"];
  if (release.target_commitish !== sha)
    problems.push(`it is of ${release.target_commitish}, not of ${sha}`);
  const digests = new Map(release.assets.map((a) => [a.name, a.digest]));
  for (const [name, sum] of Object.entries(sums))
    if (digests.get(name) !== `sha256:${sum}`)
      problems.push(`${name} is not there as it was built`);
  if (digests.size !== files.length)
    problems.push(`it has ${digests.size} files, not ${files.length}`);
  if (problems.length > 0)
    throw new Error(`delete the draft of ${tag}:${text(problems)}`);
  return release.html_url;
}

/** All of what GitHub lists at `at`. */
export function list(at, run = execFileSync) {
  const args = ["api", "--paginate", "--slurp", `${at}?per_page=100`];
  const told = run("gh", args, { encoding: "utf8", maxBuffer: 2 ** 28 });
  return JSON.parse(told).flat();
}

/** The releases and tags of `repo`; the drafts only for who can write there. */
export function published(repo, run = execFileSync) {
  return {
    releases: list(`repos/${repo}/releases`, run),
    tags: list(`repos/${repo}/tags`, run),
  };
}

/** Makes a key for one trial, leaves it for the job that signs, and gives its public half. */
async function makeTrialKey() {
  await mkdir(path.dirname(TRIAL_KEY), { recursive: true });
  const args = tauri("signer", "generate", "--ci", "-p", "", "-w", TRIAL_KEY);
  execFileSync(process.execPath, args, { stdio: "ignore" });
  return readFile(`${TRIAL_KEY}.pub`, "utf8");
}

/** Whether the workflow says `name`. Nothing is taken for an answer that is none. */
export function says(name, env) {
  const said = env[name];
  if (said !== "true" && said !== "false")
    throw new Error(`${name} has to be true or false`);
  return said === "true";
}

/** Tells the next steps and jobs of the workflow. */
async function tell(outputs) {
  const lines = Object.entries(outputs).map(
    ([name, says]) => `${name}=${says}`,
  );
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

async function main([step]) {
  const { env } = process;
  const trial = says("TRIAL", env);
  const isWithoutMac = says("WITHOUT_MAC", env);
  const folder = "release";
  const of = { folder, version: env.VERSION, isTrial: trial, isWithoutMac };
  const toBuild = {
    isTrial: trial,
    settings: env.SETTINGS,
    target: env.TARGET,
  };
  const steps = {
    async plan() {
      const asked = {
        isTrial: trial,
        askedVersion: env.ASKED_VERSION,
        askedKey: env.ASKED_KEY,
        ref: env.GITHUB_REF,
      };
      const planned = await plan(asked, {
        published: () => published(env.GITHUB_REPOSITORY),
        makeKey: makeTrialKey,
      });
      const { version, settings, isKeyMade } = planned;
      await tell({ version, settings, is_key_made: isKeyMade });
    },
    compile: () => build("compile", toBuild),
    pack: () => build("pack", toBuild),
    inspect: () => inspect({ ...toBuild, folder }),
    gather: async () => tell({ key: await gather({ ...of, from: "built" }) }),
    sign: () => sign(of),
    seal: () =>
      seal({
        ...of,
        key: env.KEY,
        isSigned: !trial || env.IS_KEY_MADE === "true",
      }),
    async draft() {
      if (trial) throw new Error("a trial makes no release");
      const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repo } = env;
      console.log(`The draft: ${await draft({ ...of, sha, repo })}`);
    },
  };
  if (!steps[step])
    throw new Error(`name one of ${Object.keys(steps).join(", ")}`);
  await steps[step]();
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`release: ${error.message}`);
    process.exit(1);
  });
}
