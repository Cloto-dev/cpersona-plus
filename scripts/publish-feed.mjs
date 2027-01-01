#!/usr/bin/env node
// The steps of .github/workflows/update-feed.yml, which docs/releasing.md describes: they put
// a published version into the `latest.json` that every copy of the app asks for. Each is
//
//   node scripts/publish-feed.mjs <step>
//
//   make    downloads the version as the app would, checks it, and writes the document
//   put     replaces the document that is out
//   serve   waits until the address that the app asks gives the new one
//
// The document is a file of the release with the tag `update-feed`, and so is each one that was
// replaced, as `latest-<version>.json`. The address that the app asks sends it on to there.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { UPDATES } from "./bundle.mjs";
import { sha256, untar } from "./fetch-uv.mjs";
import { filesOf, list, SUMS, sumsIn } from "./release.mjs";
import { feed, keyIn } from "./update-feed.mjs";
import {
  compare,
  isPrerelease,
  isVersion,
  version as versionOf,
} from "./versions.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The tag of the release that has the document. */
const TAG = "update-feed";
const DOCUMENT = "latest.json";
/** What the new document is named until the one that is out is gone. */
const NEXT = "next.json";
const kept = (version) => `latest-${version}.json`;

/** The folder with the documents, and that with the files of the version. */
const DOCUMENTS = "feed";
const FILES = "files";

/** What the app says of itself, and all it says (src-tauri/src/update/plugin.rs). A host on the
 *  way can turn away a name that it does not know. */
const HEADERS = { "user-agent": "cpersona-plus", accept: "application/json" };

/** What is at `address`, asked for as the app asks: without a login, and over https alone, also
 *  where it is sent on. */
export async function ask(address, get = fetch) {
  let at = new URL(address);
  for (let hops = 0; hops <= 10; hops += 1) {
    if (at.protocol !== "https:")
      throw new Error(`${address} leads to ${at.href}, which is not https`);
    const answer = await get(at, { headers: HEADERS, redirect: "manual" });
    const to = answer.headers.get("location");
    if (answer.status < 300 || answer.status > 399 || !to) return answer;
    at = new URL(to, at);
  }
  throw new Error(`${address} is sent on and on`);
}

/** The files of a published version, by their names, from their public addresses. */
async function downloadAll(repo, version, names, get) {
  const files = {};
  for (const name of names) {
    const at = `${addressOf(repo, version)}/${encodeURIComponent(name)}`;
    const answer = await ask(at, get);
    if (!answer.ok)
      throw new Error(
        `${at} answered ${answer.status}: is ${version} published?`,
      );
    files[name] = Buffer.from(await answer.arrayBuffer());
  }
  return files;
}

const addressOf = (repo, version) =>
  `https://github.com/${repo}/releases/download/v${version}`;

/** What files a published version has. */
async function filesOfVersion(repo, version, get) {
  const { [SUMS]: written } = await downloadAll(repo, version, [SUMS], get);
  return filesOf(written.toString(), version);
}

/** The public key in the app of a published version, which its copies check the next one with.
 *  It is read from the Mac's archive, as that can be read anywhere, and for a version without
 *  one from the AppImage. */
export async function keyOfVersion(repo, version, get, run = execFileSync) {
  const { isWithoutMac } = await filesOfVersion(repo, version, get);
  const system = isWithoutMac ? "linux-x86_64" : "darwin-aarch64";
  const name = UPDATES[system](version);
  const files = await downloadAll(repo, version, [name], get);
  return keyIn(
    isWithoutMac
      ? await appInImage(files[name], run)
      : untar(gunzipSync(files[name]), "cpersona-plus"),
  );
}

/** The app in an AppImage: a file system that follows the program which mounts it. */
async function appInImage(image, run) {
  // The last thing in that program, which is an ELF file, is the table of its sections: where it
  // is, how long an entry of it is, and how many there are.
  const [at, size, count] = [
    Number(image.readBigUInt64LE(0x28)),
    image.readUInt16LE(0x3a),
    image.readUInt16LE(0x3c),
  ];
  const away = await mkdtemp(path.join(tmpdir(), "cpersona-plus-image-"));
  try {
    const file = path.join(away, "image");
    const to = path.join(away, "opened");
    await writeFile(file, image);
    const offset = ["-offset", String(at + size * count)];
    const app = path.posix.join("usr", "bin", "cpersona-plus");
    run("unsquashfs", [...offset, "-dest", to, file, app], { stdio: "ignore" });
    return await readFile(path.join(to, app));
  } finally {
    await rm(away, { recursive: true, force: true });
  }
}

/** The release that has the document, or an error that says who makes it. */
function home(repo, run) {
  const found = list(`repos/${repo}/releases`, run).find(
    (release) => release.tag_name === TAG && !release.draft,
  );
  if (!found)
    throw new Error(
      `there is no published release ${TAG}: a person makes it once, as docs/releasing.md says`,
    );
  if (found.immutable)
    throw new Error(
      `the release ${TAG} cannot be changed any more, and so not the document either: see docs/releasing.md`,
    );
  return found;
}

/** The text of a file of that release; undefined where it is not there. */
function textOf(repo, release, name, run) {
  const asset = release.assets.find((asset) => asset.name === name);
  if (!asset) return undefined;
  const at = `repos/${repo}/releases/assets/${asset.id}`;
  const as = ["-H", "Accept: application/octet-stream"];
  return run("gh", ["api", ...as, at], { encoding: "utf8" });
}

/** Stops unless `version` may take the place of `out`, the version that is out now: a higher
 *  one, or the same again, or with `isBack` an earlier one. A prerelease is for the time before
 *  1.0.0, and not for people who have a finished version. */
export function mayFollow(version, out, { isBack, finished }) {
  if (isBack) {
    if (!out || compare(version, out) >= 0)
      throw new Error(
        `${version} is not earlier than ${out ?? "what is out, which is nothing"}, so there is nothing to go back to`,
      );
    return;
  }
  if (out && compare(version, out) < 0)
    throw new Error(
      `${out} is out, which is higher than ${version}: to go back, say so`,
    );
  const first = finished.find((other) => compare(other, "1.0.0") >= 0);
  if (isPrerelease(version) && first)
    throw new Error(
      `${version} is a prerelease, and ${first} is out: only finished versions are offered now`,
    );
}

const written = (document) => `${JSON.stringify(document, null, 2)}\n`;

/** Makes the document for `version` out of what people can download, and gives it with the one
 *  that is out and the key that the copies out there check it with. */
export async function make(
  { version, isFirst, isBack, ref, repo },
  { run = execFileSync, get = fetch, folder = FILES } = {},
) {
  versionOf(version);
  if (ref !== "refs/heads/main")
    throw new Error(`this is done from main, not from ${ref}`);
  if (isFirst && isBack)
    throw new Error("the first document cannot be an earlier one");
  const release = home(repo, run);
  const before = textOf(repo, release, DOCUMENT, run);
  if (isFirst && before !== undefined)
    throw new Error("a document is out already, so this is not the first");
  if (!isFirst && before === undefined)
    throw new Error(
      `the release ${TAG} has no ${DOCUMENT}: start the failed job of the run that was replacing it again, or say that this is the first`,
    );
  const previous = before === undefined ? null : JSON.parse(before);
  const finished = list(`repos/${repo}/releases`, run)
    .filter((other) => !other.draft && !other.prerelease)
    .map((other) => other.tag_name.replace(/^v/, ""))
    .filter((other) => isVersion(other) && !isPrerelease(other));
  mayFollow(version, previous?.version, { isBack, finished });

  const { files: names } = await filesOfVersion(repo, version, get);
  const files = await downloadAll(repo, version, names, get);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const [name, bytes] of Object.entries(files))
    await writeFile(path.join(folder, name), bytes);
  await sumsIn(folder, version);
  // An earlier document was for the copies that came before its version, whose key was that of
  // the version itself.
  const isOwnKey = !previous || isBack;
  const key = await keyOfVersion(
    repo,
    isOwnKey ? version : previous.version,
    get,
    run,
  );
  const url = addressOf(repo, version);
  const made = await feed({
    folder,
    version,
    key,
    url,
    previous,
  });
  if (!isBack) {
    const document = written(made);
    if (previous?.version === version && document !== before)
      throw new Error(
        `another document is out for ${version} already: files that were published are not to change`,
      );
    return { document, before, key };
  }
  const document = textOf(repo, release, kept(version), run);
  if (document === undefined)
    throw new Error(`the release ${TAG} has no ${kept(version)}`);
  // `requires` can be another by now, and is what it was.
  const { version: is, platforms } = JSON.parse(document);
  if (is !== version || written(platforms) !== written(made.platforms))
    throw new Error(`${kept(version)} is not of the files of ${version}`);
  return { document, before, key };
}

/** Puts `document` in the place of `before`, and keeps that. Taken up again after it was cut
 *  off, it goes on from there. */
export async function put(
  { document, before, repo, folder },
  run = execFileSync,
) {
  const out = () => {
    const release = home(repo, run);
    const text = (name) => textOf(repo, release, name, run);
    return { release, now: text(DOCUMENT), next: text(NEXT), text };
  };
  const upload = async (name, text) => {
    const file = path.join(folder, name);
    await writeFile(file, text);
    const at = ["release", "upload", TAG, file, "--repo", repo];
    run("gh", at, { stdio: "inherit" });
  };
  const change = (method, { assets }, name, ...more) => {
    const { id } = assets.find((asset) => asset.name === name);
    const at = `repos/${repo}/releases/assets/${id}`;
    run("gh", ["api", "-X", method, at, ...more], { stdio: "pipe" });
  };
  // An upload that fails at GitHub can leave a file there that has no content, and nothing else
  // gets its name before it is gone.
  const found = home(repo, run);
  for (const { name, state } of found.assets)
    if (state !== "uploaded") change("DELETE", found, name);
  let { release, now, next, text } = out();
  if (now === document) return "it was out already";
  // Without a document there, either there never was one, or an earlier try of this ended after
  // it had taken the old one away.
  if (now !== before && !(now === undefined && next === document))
    throw new Error(
      `the ${DOCUMENT} that is out is not the one that this was made after: start the workflow anew`,
    );
  if (before !== undefined) {
    const name = kept(JSON.parse(before).version);
    const there = text(name);
    if (there === undefined) await upload(name, before);
    else if (there !== before) throw new Error(`there is another ${name}`);
  }
  // It is all there before the old one goes, so that the app finds nothing for a moment only.
  if (next !== document) {
    if (next !== undefined) change("DELETE", release, NEXT);
    await upload(NEXT, document);
    ({ release, now, next } = out());
    if (next !== document) throw new Error("the document was not taken whole");
  }
  if (now !== undefined) change("DELETE", release, DOCUMENT);
  change("PATCH", release, NEXT, "-f", `name=${DOCUMENT}`);
  if (out().now !== document) throw new Error(`${DOCUMENT} is not the new one`);
  return "it is replaced";
}

/** Asks, and does not wait forever. */
const soon = (at, how) =>
  fetch(at, { ...how, signal: AbortSignal.timeout(30_000) });

/** Waits until the app is given `document` at `address`, for ten minutes. For a while it can still
 *  be `before`, as copies are kept on the way, or nothing. Anything else is an error at once. */
export async function serve(
  { address, document, before },
  {
    get = soon,
    wait = () => sleep(15_000),
    now = Date.now,
    say = console.log,
  } = {},
) {
  const end = now() + 10 * 60_000;
  const read = async () => {
    const answer = await ask(address, get);
    return { status: answer.status, text: answer.ok && (await answer.text()) };
  };
  for (;;) {
    // A slow line can also break off in the middle of an answer.
    const { status, text, error } = await read().catch((error) => ({ error }));
    let last = `answers ${status}`;
    if (error) last = `is not reached (${error.cause?.code ?? error.message})`;
    else if (text !== false) {
      if (text === document) return;
      if (before === undefined || text !== before)
        throw new Error(
          `${address} gives neither the new document nor the one before, but one with the SHA-256 ${sha256(text)}`,
        );
      last = "still gives the one before";
    }
    say(`${address} ${last}`);
    if (now() >= end)
      throw new Error(`the new document is in place, but ${address} ${last}`);
    await wait();
  }
}

/** Where the app asks for the document. */
export async function address() {
  const file = path.join(REPO, "src-tauri", "tauri.release.conf.json");
  const settings = JSON.parse(await readFile(file, "utf8"));
  return settings.plugins.updater.endpoints[0];
}

async function main([step]) {
  const { env } = process;
  const repo = env.GITHUB_REPOSITORY;
  const at = (name) => path.join(DOCUMENTS, name);
  const documents = async () => ({
    document: await readFile(at(DOCUMENT), "utf8"),
    before: await readFile(at("before.json"), "utf8").catch(() => undefined),
  });
  const steps = {
    async make() {
      const { document, before, key } = await make({
        version: env.VERSION,
        isFirst: env.FIRST === "true",
        isBack: env.BACK === "true",
        ref: env.GITHUB_REF,
        repo,
      });
      await mkdir(DOCUMENTS, { recursive: true });
      await writeFile(at(DOCUMENT), document);
      await writeFile(at("key.pub"), key);
      if (before !== undefined) await writeFile(at("before.json"), before);
      console.log(document);
    },
    async put() {
      const folder = "upload";
      await mkdir(folder, { recursive: true });
      console.log(await put({ ...(await documents()), repo, folder }));
    },
    serve: async () =>
      serve({ address: await address(), ...(await documents()) }),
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
    console.error(`publish-feed: ${error.message}`);
    process.exit(1);
  });
}
