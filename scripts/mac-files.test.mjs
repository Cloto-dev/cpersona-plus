import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appleSettings, notarize, objections } from "./mac-files.mjs";

let away;
beforeAll(async () => {
  away = await mkdtemp(path.join(tmpdir(), "mac-files-"));
});
afterAll(() => rm(away, { recursive: true, force: true }));

describe("the settings for Apple's signature", () => {
  it("are none where a secret is not there, which comes as an empty text", async () => {
    const env = {
      APPLE_CERTIFICATE: "",
      APPLE_API_KEY_CONTENT: "",
      APPLE_API_KEY: "",
      OTHER: "",
    };
    expect(await appleSettings(env, away)).toEqual({ OTHER: "" });
  });

  it("have the key in a file that is for this user alone, and nowhere else", async () => {
    const env = { APPLE_CERTIFICATE: "c", APPLE_API_KEY_CONTENT: "secret\n" };
    const { APPLE_API_KEY_PATH: file, ...rest } = await appleSettings(
      env,
      away,
    );
    expect(rest).toEqual({ APPLE_CERTIFICATE: "c" });
    expect(path.dirname(file)).toBe(away);
    expect(await readFile(file, "utf8")).toBe("secret\n");
    if (process.platform !== "win32")
      expect((await stat(file)).mode & 0o777).toBe(0o600);
  });
});

describe("a disk image", () => {
  const env = {
    APPLE_CERTIFICATE: "c",
    APPLE_API_KEY: "id",
    APPLE_API_KEY_PATH: "k.p8",
    APPLE_API_ISSUER: "i",
  };

  it("is looked at by Apple, and gets its word", () => {
    const ran = [];
    notarize("a.dmg", env, (...asked) => ran.push(asked.slice(0, 2).flat()));
    expect(ran.map((words) => words.join(" "))).toEqual([
      "xcrun notarytool submit a.dmg --wait --key k.p8 --key-id id --issuer i",
      "xcrun stapler staple a.dmg",
    ]);
  });

  it("is left alone without any one of the settings, as the app then is", () => {
    for (const name of Object.keys(env)) {
      const { [name]: _, ...rest } = env;
      notarize("a.dmg", rest, () => expect.unreachable(name));
    }
  });
});

describe("what macOS says against a file", () => {
  it("is nothing for one that is signed, notarized and stapled", () => {
    const ran = [];
    const run = (program, args) => ran.push([program, ...args].join(" "));
    expect(objections("/x/A.app", run)).toEqual([]);
    expect(objections("/x/a.dmg", run)).toEqual([]);
    expect(ran).toEqual([
      "codesign --verify --deep --strict /x/A.app",
      "spctl --assess --type execute /x/A.app",
      "xcrun stapler validate /x/A.app",
      "codesign --verify --deep --strict /x/a.dmg",
      "spctl --assess --type open --context context:primary-signature /x/a.dmg",
      "xcrun stapler validate /x/a.dmg",
    ]);
  });

  it("names each thing that is not there", () => {
    for (const [program, objection] of [
      ["codesign", "A.app is not signed"],
      ["spctl", "A.app is not notarized"],
      ["xcrun", "A.app is not stapled"],
    ]) {
      const run = (asked) => {
        if (asked === program) throw new Error("no");
      };
      expect(objections("/x/A.app", run)).toEqual([objection]);
    }
  });
});
