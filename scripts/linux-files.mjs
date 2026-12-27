// What only the AppImage needs: it brings along libraries of the system it is made on, so it runs
// where the C library is at least as new as there, and it has to have the licenses of them all.

import { open, realpath } from "node:fs/promises";
import path from "node:path";

/** Those of `files` that are programs or libraries. */
export async function programsAmong(files) {
  const found = [];
  for (const file of files) {
    const opened = await open(file);
    const { buffer } = await opened.read(Buffer.alloc(4), 0, 4, 0);
    await opened.close();
    if (buffer.toString("latin1") === "\x7fELF") found.push(file);
  }
  return found;
}

/** The newest glibc that one of `programs` asks for, as `objdump` tells it. */
export function neededGlibc(programs, run) {
  const needed = [];
  for (const file of programs) {
    const told = run("objdump", ["-p", file], { encoding: "utf8" });
    for (const [, version] of told.matchAll(/\bGLIBC_(\d+(?:\.\d+)+)/g))
      needed.push(version);
  }
  if (needed.length === 0) throw new Error("no program there asks for a glibc");
  const isNewer = (a, b) => a.localeCompare(b, "en", { numeric: true });
  return needed.sort(isNewer).at(-1);
}

/** What is of no package of the system. scripts/third-party.mjs tells of these. */
const OURS = [
  "AppRun.wrapped",
  "usr/bin/cpersona-plus",
  "usr/bin/cpersona-plus-uv",
];

/** What of `programs`, which are in the unpacked AppImage `root`, came without the license of the
 *  package it is from. This is asked on the system that the AppImage was made on. */
export async function withoutLicense(root, programs, there, run) {
  /** The packages with a file like `pattern`, by where it is. */
  const owners = (pattern) => {
    let told = "";
    try {
      told = run("dpkg-query", ["-S", pattern], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      // It fails where no package has one.
    }
    // Such as `libc6:amd64, libc6:i386: /usr/share/doc/libc6`.
    return [...told.matchAll(/^(.+): (\/.+)$/gm)].map(([, names, file]) => ({
      packages: names.split(", ").map((name) => name.split(":")[0]),
      file,
    }));
  };
  const bare = [];
  for (const program of programs) {
    const at = path.relative(root, program);
    if (OURS.includes(at)) continue;
    const found = owners(`*/${path.basename(program)}`);
    // `libx.so` is a link in the package for developers, to the library in another.
    for (const { file } of [...found]) {
      const real = await realpath(file).catch(() => file);
      if (real !== file) found.push(...owners(real));
    }
    const names = found.flatMap(({ packages }) => packages);
    const has = (name) =>
      there.includes(path.join(root, "usr/share/doc", name, "copyright"));
    if (!names.some(has))
      bare.push(`${at}, of ${[...new Set(names)].join(" or ") || "nobody"}`);
  }
  return bare;
}
