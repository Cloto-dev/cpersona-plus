import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UPDATES } from "./bundle.mjs";
import { address, ask, make, mayFollow, put, serve } from "./publish-feed.mjs";
import { builtFiles, releaseFiles, seal, sign } from "./release.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repo, "node_modules/@tauri-apps/cli/tauri.js");
const PUBLIC = "https://github.com/o/r/releases/download";

let away;
const keys = {};
/** The files of a few releases, by their public addresses. */
const files = {};
const folder = () => mkdtemp(path.join(away, "x-"));

/** A tar archive with the one file that is looked for in the Mac app's. */
function archive(name, content) {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(content.length.toString(8).padStart(11, "0"), 124);
  header.write("0", 156);
  const rest = Buffer.alloc((512 - (content.length % 512)) % 512);
  return gzipSync(Buffer.concat([header, content, rest, Buffer.alloc(1024)]));
}

/** An AppImage: a program whose last part is a table of 3 entries of 64 bytes, and `content`. */
function image(content) {
  const program = Buffer.alloc(1000);
  program.writeBigUInt64LE(808n, 0x28);
  program.writeUInt16LE(64, 0x3a);
  program.writeUInt16LE(3, 0x3c);
  return Buffer.concat([program, content]);
}

/** What `unsquashfs` does with one of those. */
function unsquash(args) {
  const [, offset, , to, file, app] = args;
  expect(args).toEqual(["-offset", offset, "-dest", to, file, app]);
  mkdirSync(path.dirname(path.join(to, app)), { recursive: true });
  writeFileSync(path.join(to, app), readFileSync(file).subarray(offset));
}

/** Publishes `version`, signed with one key, and with one in its app. */
async function publish(
  version,
  signedWith = "ours",
  has = signedWith,
  isWithoutMac = false,
) {
  const at = await folder();
  for (const name of builtFiles(version, isWithoutMac)) {
    const program = Buffer.from(`the program ${keys[has]}`);
    const content = name.endsWith(".app.tar.gz")
      ? archive("CPersona+.app/Contents/MacOS/cpersona-plus", program)
      : name.endsWith(".AppImage")
        ? image(program)
        : `the content of ${name}`;
    await writeFile(path.join(at, name), content);
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("TAURI_")),
  );
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "";
  const of = { folder: at, version, isTrial: true, isWithoutMac };
  sign(of, { env, keyFile: path.join(away, signedWith) });
  await seal({ ...of, key: keys[signedWith], isSigned: true });
  for (const name of await readdir(at))
    files[`${PUBLIC}/v${version}/${name}`] = await readFile(
      path.join(at, name),
    );
}

beforeAll(async () => {
  away = await mkdtemp(path.join(tmpdir(), "publish-feed-"));
  for (const name of ["ours", "theirs"]) {
    const at = path.join(away, name);
    const args = ["signer", "generate", "--ci", "-p", "", "-w", at];
    execFileSync(process.execPath, [cli, ...args], { stdio: "ignore" });
    keys[name] = await readFile(`${at}.pub`, "utf8");
  }
  await publish("1.0.0-beta.1");
  await publish("1.0.0-beta.2");
  // Moves on to another key, and is signed with the one before.
  await publish("1.0.0-beta.3", "ours", "theirs");
  await publish("1.0.0-beta.4", "theirs");
  await publish("1.0.0-beta.5", "ours", "ours", true);
  await publish("1.0.0-beta.6");
});
afterAll(() => rm(away, { recursive: true, force: true }));

const get = async (at) =>
  files[at] ? new Response(files[at]) : new Response("", { status: 404 });

/** GitHub with the release of the document, whose files are `documents`. */
function github(documents, { versions = [], home = {}, breaks } = {}) {
  const assets = new Map(Object.entries(documents));
  // One without a content is what is left of an upload that failed there.
  const stateOf = (name) =>
    assets.get(name) === undefined ? "starter" : "uploaded";
  let ids = 1;
  const numbers = new Map([...assets.keys()].map((name) => [ids++, name]));
  const did = [];
  const run = (program, args) => {
    if (program === "unsquashfs") return unsquash(args);
    expect(program).toBe("gh");
    const step = args.join(" ");
    const isChange = args[0] === "release" || args.includes("-X");
    if (isChange) {
      did.push(step.replace(/ \S*\/(?=[^/]+ --repo)/, " "));
      if (breaks?.(step)) throw new Error("it was cut off");
    }
    if (args[0] === "release") {
      const file = args[3];
      expect(args.slice(0, 3)).toEqual(["release", "upload", "update-feed"]);
      expect(assets.has(path.basename(file)), file).toBe(false);
      assets.set(path.basename(file), readFileSync(file, "utf8"));
      numbers.set(ids++, path.basename(file));
      return "";
    }
    const id = Number(/assets\/(\d+)/.exec(step)?.[1]);
    const name = numbers.get(id);
    if (args.includes("DELETE")) {
      assets.delete(name);
      numbers.delete(id);
      return "";
    }
    if (args.includes("PATCH")) {
      const to = args.at(-1).replace("name=", "");
      expect(assets.has(to)).toBe(false);
      assets.set(to, assets.get(name));
      assets.delete(name);
      numbers.set(id, to);
      return "";
    }
    if (id && assets.get(name) === undefined) throw new Error("HTTP 404");
    if (id) return assets.get(name);
    return JSON.stringify(
      [
        versions.map((v) => ({
          tag_name: `v${v}`,
          prerelease: v.includes("-"),
        })),
        home && [
          {
            tag_name: "update-feed",
            prerelease: true,
            assets: [...numbers].map(([id, name]) => ({
              ...{ id, name, state: stateOf(name) },
            })),
            ...home,
          },
        ],
      ].filter(Boolean),
    );
  };
  return { run, did, assets };
}

const asked = {
  isFirst: false,
  isBack: false,
  ref: "refs/heads/main",
  repo: "o/r",
};
/** What is made for `version` where `documents` are out. */
const made = async (version, documents, more = {}, where = {}) =>
  make(
    { ...asked, version, ...more },
    { run: github(documents, where).run, get, folder: await folder() },
  );
const first = async (version = "1.0.0-beta.1") =>
  (await made(version, {}, { isFirst: true })).document;

describe("a version that is not for the Mac", () => {
  it("is offered to the others, and the next one to all", async () => {
    const { document, key } = await made("1.0.0-beta.5", {}, { isFirst: true });
    expect(key).toBe(keys.ours);
    const systems = Object.keys(JSON.parse(document).platforms);
    expect(systems.sort()).toEqual(["linux-x86_64", "windows-x86_64"]);
    const next = await made("1.0.0-beta.6", { "latest.json": document });
    expect(next.key).toBe(keys.ours);
    const all = Object.keys(JSON.parse(next.document).platforms);
    expect(all.sort()).toEqual(Object.keys(UPDATES).sort());
  });

  it("does not follow one that was", async () => {
    await expect(
      made("1.0.0-beta.5", { "latest.json": await first() }),
    ).rejects.toThrow(/has nothing for darwin-aarch64, darwin-x86_64/);
  });
});

describe("the document for a version", () => {
  it("is made of what everybody can download, for every system", async () => {
    const { document, before, key } = await made(
      "1.0.0-beta.1",
      {},
      { isFirst: true },
    );
    const { version, requires, platforms } = JSON.parse(document);
    expect([version, before, key]).toEqual([
      "1.0.0-beta.1",
      undefined,
      keys.ours,
    ]);
    expect(Object.keys(requires)).toHaveLength(3);
    expect(Object.keys(platforms).sort()).toEqual(Object.keys(UPDATES).sort());
    for (const [system, { url, signature }] of Object.entries(platforms)) {
      expect(url).toBe(`${PUBLIC}/v${version}/${UPDATES[system](version)}`);
      expect(signature).toBe(String(files[`${url}.sig`]));
    }
  });

  it("is checked with the key in the app that people have, not in the new one", async () => {
    const one = { "latest.json": await first() };
    const second = await made("1.0.0-beta.3", one);
    expect(second.key).toBe(keys.ours);
    expect(second.before).toBe(one["latest.json"]);
    const two = { "latest.json": second.document };
    expect((await made("1.0.0-beta.4", two)).key).toBe(keys.theirs);
    // Nobody could take this one.
    await expect(made("1.0.0-beta.4", one)).rejects.toThrow(
      /signed with another key/,
    );
  });

  it("is the first one only where that is said, and only once", async () => {
    const out = { "latest.json": await first() };
    await expect(made("1.0.0-beta.2", out, { isFirst: true })).rejects.toThrow(
      /not the first/,
    );
    await expect(made("1.0.0-beta.1", {})).rejects.toThrow(
      /has no latest\.json/,
    );
    const both = { isFirst: true, isBack: true };
    await expect(made("1.0.0-beta.1", {}, both)).rejects.toThrow(
      /cannot be an earlier one/,
    );
  });

  it("needs the release that a person made for it, which can be changed", async () => {
    for (const [home, why] of [
      [null, /no published release update-feed: a person makes it once/],
      [{ draft: true }, /no published release/],
      [{ immutable: true }, /cannot be changed any more/],
    ])
      await expect(
        made("1.0.0-beta.1", {}, { isFirst: true }, { home }),
      ).rejects.toThrow(why);
  });

  it("is not made from another branch, or for what is no version", async () => {
    const ref = "refs/heads/other";
    const one = { isFirst: true };
    await expect(made("1.0.0-beta.1", {}, { ...one, ref })).rejects.toThrow(
      /from main/,
    );
    // Before GitHub is asked for anything.
    for (const no of ["v1.0.0", "", "../x"])
      await expect(made(no, {}, one, { home: null })).rejects.toThrow(
        /is no version/,
      );
  });

  it("is not made while a file is missing or is not the one that was signed", async () => {
    await expect(made("1.0.0-beta.9", {}, { isFirst: true })).rejects.toThrow(
      /answered 404: is 1\.0\.0-beta\.9 published\?/,
    );
    for (const name of releaseFiles("1.0.0-beta.1")) {
      const at = `${PUBLIC}/v1.0.0-beta.1/${name}`;
      const whole = files[at];
      delete files[at];
      await expect(first(), name).rejects.toThrow(/answered 404/);
      files[at] = Buffer.from("another");
      await expect(first(), name).rejects.toThrow();
      files[at] = whole;
    }
  });

  it("is made again for the version that is out, and is the same", async () => {
    const document = await first();
    const again = await made("1.0.0-beta.1", { "latest.json": document });
    expect(again.document).toBe(document);
    const other = document.replace("14.0", "15.0");
    await expect(
      made("1.0.0-beta.1", { "latest.json": other }),
    ).rejects.toThrow(/another document is out/);
  });
});

describe("the version that is offered next", () => {
  const next = (version, out, finished = [], isBack = false) =>
    mayFollow(version, out, { isBack, finished });

  it("is no lower one, unless a person says to go back", () => {
    next("1.0.0-beta.10", "1.0.0-beta.9");
    next("1.0.0", undefined);
    expect(() => next("1.0.0-beta.9", "1.0.0-beta.10")).toThrow(
      /1\.0\.0-beta\.10 is out, which is higher/,
    );
    next("1.0.0-beta.9", "1.0.0-beta.10", [], true);
    for (const [version, out] of [
      ["1.0.0", "1.0.0"],
      ["1.0.1", "1.0.0"],
      ["1.0.0", undefined],
    ])
      expect(() => next(version, out, [], true)).toThrow(/nothing to go back/);
  });

  it("is no prerelease once 1.0.0 or a later one is out", () => {
    next("1.0.0-beta.2", "1.0.0-beta.1", ["0.9.0"]);
    for (const finished of ["1.0.0", "1.1.0"])
      expect(() =>
        next("1.2.0-beta.1", "1.0.0-beta.1", ["0.9.0", finished]),
      ).toThrow(`${finished} is out: only finished versions`);
    next("1.2.0", "1.0.0", ["1.0.0"]);
    // It was offered before, and is what is left to go back to.
    next("1.0.0-rc.1", "1.0.0", ["1.0.0"], true);
  });

  it("is judged by what is published on GitHub", async () => {
    const out = { "latest.json": await first() };
    const where = { versions: ["1.0.0-beta.1", "1.0.0"] };
    await expect(made("1.0.0-beta.2", out, {}, where)).rejects.toThrow(
      /1\.0\.0 is out: only finished/,
    );
    const before = { versions: ["1.0.0-beta.1", "1.0.0-beta.2"] };
    await made("1.0.0-beta.2", out, {}, before);
  });
});

describe("going back", () => {
  const isBack = { isBack: true };

  it("gives the document as it was, once its files were checked again", async () => {
    // What it asked of the systems then.
    const old = (await first()).replace("14.0", "13.0");
    const out = {
      "latest.json": (await made("1.0.0-beta.2", { "latest.json": old }))
        .document,
      "latest-1.0.0-beta.1.json": old,
    };
    const { document, before } = await made("1.0.0-beta.1", out, isBack);
    expect(document).toBe(old);
    expect(before).toBe(out["latest.json"]);
    await expect(made("1.0.0-beta.1", out)).rejects.toThrow(/say so/);
  });

  it("needs a document that was kept, of the files of that version", async () => {
    const old = await first();
    const second = (await made("1.0.0-beta.2", { "latest.json": old }))
      .document;
    const out = { "latest.json": second };
    await expect(made("1.0.0-beta.1", out, isBack)).rejects.toThrow(
      /has no latest-1\.0\.0-beta\.1\.json/,
    );
    for (const other of [
      second,
      old.replace("setup.exe", "other.exe"),
      old.replace('"version": "1.0.0-beta.1"', '"version": "1.0.0-beta.2"'),
    ])
      await expect(
        made(
          "1.0.0-beta.1",
          { ...out, "latest-1.0.0-beta.1.json": other },
          isBack,
        ),
      ).rejects.toThrow(/is not of the files of 1\.0\.0-beta\.1/);
  });
});

describe("putting the document out", () => {
  const one = '{"version":"1.0.0"}';
  const two = '{"version":"1.1.0"}';
  const after = { document: two, before: one };
  const asFirst = { document: one, before: undefined };
  const putting = async (run, what = after) =>
    put({ ...what, repo: "o/r", folder: await folder() }, run);

  it("keeps the one before, and takes it away last", async () => {
    const { run, did, assets } = github({ "latest.json": one });
    await putting(run);
    expect(Object.fromEntries(assets)).toEqual({
      "latest.json": two,
      "latest-1.0.0.json": one,
    });
    expect(did).toEqual([
      "release upload update-feed latest-1.0.0.json --repo o/r",
      "release upload update-feed next.json --repo o/r",
      "api -X DELETE repos/o/r/releases/assets/1",
      "api -X PATCH repos/o/r/releases/assets/3 -f name=latest.json",
    ]);
  });

  it("puts out the first, and does nothing where it is out", async () => {
    const { run, did, assets } = github({});
    await putting(run, asFirst);
    expect(Object.fromEntries(assets)).toEqual({ "latest.json": one });
    did.length = 0;
    await putting(run, asFirst);
    expect(did).toEqual([]);
  });

  it("goes on from wherever it was cut off", async () => {
    for (const at of ["latest-1.0.0.json", "next.json", "DELETE", "PATCH"]) {
      let isCut = false;
      const breaks = (step) => {
        const cuts = !isCut && step.includes(at);
        isCut ||= cuts;
        return cuts;
      };
      const { run, assets } = github({ "latest.json": one }, { breaks });
      await expect(putting(run), at).rejects.toThrow(/cut off/);
      expect(isCut).toBe(true);
      // Nothing is lost at any time.
      expect([...assets.values()], at).toContain(at === "PATCH" ? two : one);
      await putting(run);
      expect(Object.fromEntries(assets), at).toEqual({
        "latest.json": two,
        "latest-1.0.0.json": one,
      });
    }
  });

  it("goes on where an upload failed at GitHub and left an empty file", async () => {
    for (const name of ["latest-1.0.0.json", "next.json"]) {
      const out = { "latest.json": one, [name]: undefined };
      const { run, assets } = github(out);
      await putting(run);
      expect(Object.fromEntries(assets), name).toEqual({
        "latest.json": two,
        "latest-1.0.0.json": one,
      });
    }
  });

  it("replaces what is left of another try", async () => {
    const left = { "latest.json": one, "next.json": "{}" };
    const { run, assets } = github({ ...left, "latest-1.0.0.json": one });
    await putting(run);
    expect(assets.get("latest.json")).toBe(two);
    expect(assets.has("next.json")).toBe(false);
  });

  it("changes nothing where another one is out than it was made after", async () => {
    const other = '{"version":"1.2.0"}';
    for (const documents of [
      { "latest.json": other },
      {},
      { "next.json": other },
      { "latest.json": one, "latest-1.0.0.json": other },
    ]) {
      const { run, did } = github(documents);
      await expect(putting(run)).rejects.toThrow(
        /not the one that this was made after|there is another/,
      );
      expect(did).toEqual([]);
    }
    const { run } = github({ "latest.json": other });
    await expect(putting(run, asFirst)).rejects.toThrow(/anew/);
  });
});

describe("the address that the app asks", () => {
  it("is that of the settings of a release", async () => {
    expect(await address()).toBe(
      "https://updates.cloto.dev/cpersona-plus/latest.json",
    );
  });

  it("is asked as the app asks, wherever it sends on to, over https alone", async () => {
    const seen = [];
    const answers = {
      "https://a/x": "https://b/y",
      "https://b/y": "/z",
      "https://plain/": "http://b/z",
      "https://round/": "https://round/",
    };
    const get = async (at, how) => {
      seen.push([at.href, how]);
      const location = answers[at.href];
      return location
        ? new Response(null, { status: 302, headers: { location } })
        : new Response("there");
    };
    expect(await (await ask("https://a/x", get)).text()).toBe("there");
    expect(seen.map(([at]) => at)).toEqual([
      "https://a/x",
      "https://b/y",
      "https://b/z",
    ]);
    for (const [, how] of seen)
      expect(how).toMatchObject({
        headers: { "user-agent": "cpersona-plus" },
        redirect: "manual",
      });
    seen.length = 0;
    await expect(ask("https://plain/", get)).rejects.toThrow(/not https/);
    expect(seen).toHaveLength(1);
    await expect(ask("https://round/", get)).rejects.toThrow(/on and on/);
  });

  /** An answer that breaks off. */
  const broken = () =>
    new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode("ne"));
        stream.error(new Error("cut"));
      },
    });

  /** Serves with one answer after the other, the last of them again and again. Each takes
   *  `slow` seconds, and gives how often was waited. */
  const serving = async (answers, { before, slow = 0 } = { before: "old" }) => {
    let at = 0;
    let waited = 0;
    let time = 5_000_000;
    const get = async () => {
      time += slow * 1000;
      const answer = answers[Math.min(at, answers.length - 1)];
      at += 1;
      if (answer instanceof Error) throw answer;
      return typeof answer === "number"
        ? new Response("", { status: answer })
        : new Response(answer);
    };
    const wait = async () => {
      waited += 1;
      time += 15_000;
    };
    const now = () => time;
    const say = () => {};
    const of = { address: "https://a/", document: "new", before };
    await serve(of, { get, wait, now, say }).catch((error) => {
      throw Object.assign(error, { waited });
    });
    return waited;
  };

  it("is waited for while it gives the one before, or nothing", async () => {
    expect(await serving(["new"])).toBe(0);
    expect(await serving(["old", 404, new Error("no"), 502, "new"])).toBe(4);
    expect(await serving([404, "new"], {})).toBe(1);
    expect(await serving([broken(), "new"])).toBe(1);
  });

  it("is waited for ten minutes, however slow the answers are", async () => {
    const waits = async (slow) =>
      serving([404], { before: "old", slow }).catch(({ waited }) => waited);
    expect(await waits(0)).toBe(40);
    expect(await waits(30)).toBe(13);
  });

  it("is an error at once where it gives another", async () => {
    await expect(serving(["new\n", "new"])).rejects.toThrow(/neither/);
    await expect(serving(["old", "", "new"])).rejects.toThrow(/neither/);
    await expect(serving(["old"], {})).rejects.toThrow(/neither/);
  });

  it("is an error in the end, which says what it gave last", async () => {
    await expect(serving(["old"])).rejects.toThrow(
      /still gives the one before/,
    );
    await expect(serving(["old", 403])).rejects.toThrow(/answers 403/);
    await expect(serving([new Error("no way")])).rejects.toThrow(/no way/);
  });
});
