// What only a Mac's files need: the signature of an Apple developer, and Apple's word that it
// looked at them (notarization), without which macOS does not open an app from the internet.
// Tauri signs the app and the disk image and has the app notarized, where the settings for it are
// in the environment: https://tauri.app/distribute/sign/macos/

import { writeFile } from "node:fs/promises";
import path from "node:path";

/** The environment for Tauri: `env` without the settings that are empty, as GitHub gives a secret
 *  that is not there, and Tauri would take for a certificate. Tauri wants the key for notarization
 *  in a file, so what `APPLE_API_KEY_CONTENT` has is put into one in `folder`. */
export async function appleSettings(env, folder) {
  const { APPLE_API_KEY_CONTENT: key, ...given } = Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => !name.startsWith("APPLE_") || value,
    ),
  );
  if (!key) return given;
  const file = path.join(folder, "apple-api-key.p8");
  await writeFile(file, key, { mode: 0o600 });
  return { ...given, APPLE_API_KEY_PATH: file };
}

/** Has Apple look at a disk image, and puts its word into the file, where macOS finds it without
 *  asking. Tauri does so with the app alone. Nothing is done where the app was not notarized. */
export function notarize(diskImage, env, run) {
  const {
    APPLE_CERTIFICATE: certificate,
    APPLE_API_KEY: id,
    APPLE_API_KEY_PATH: key,
    APPLE_API_ISSUER: issuer,
  } = env;
  if (!certificate || !id || !key || !issuer) return;
  const as = ["--key", key, "--key-id", id, "--issuer", issuer];
  const how = { stdio: "inherit" };
  run("xcrun", ["notarytool", "submit", diskImage, "--wait", ...as], how);
  // It fails where Apple refused, which the first does not.
  run("xcrun", ["stapler", "staple", diskImage], how);
}

/** What macOS says against `file`, an app or a disk image: nothing where it is signed, notarized,
 *  and has Apple's word in it. */
export function objections(file, run) {
  const kind = file.endsWith(".dmg")
    ? ["--type", "open", "--context", "context:primary-signature"]
    : ["--type", "execute"];
  const asked = {
    "is not signed": ["codesign", "--verify", "--deep", "--strict", file],
    "is not notarized": ["spctl", "--assess", ...kind, file],
    // Tauri goes on where this did not come to be.
    "is not stapled": ["xcrun", "stapler", "validate", file],
  };
  return Object.entries(asked).flatMap(([objection, [program, ...args]]) => {
    try {
      run(program, args, { stdio: "pipe" });
      return [];
    } catch {
      return [`${path.basename(file)} ${objection}`];
    }
  });
}
