import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import cargo from "../../src-tauri/Cargo.toml?raw";
import capability from "../../src-tauri/capabilities/default.json";
import {
  DOWNLOAD_URL,
  ISSUES_URL,
  LICENSE,
  SOURCE_LABEL,
  SOURCE_URL,
} from "./appInfo";

/** A `key = "value"` line of Cargo.toml's [package] table. */
function cargoPackage(key: string): string | undefined {
  const table = cargo.split(/^\[/m).find((t) => t.startsWith("package]"));
  return table?.match(new RegExp(`^${key} = "([^"]*)"$`, "m"))?.[1];
}

describe("app info", () => {
  it("states the licence both manifests declare", () => {
    expect(LICENSE).toBe(pkg.license);
    expect(LICENSE).toBe(cargoPackage("license"));
  });

  it("links to the repository Cargo.toml declares", () => {
    expect(SOURCE_URL).toBe(cargoPackage("repository"));
  });

  it("reports problems on the app's own page", () => {
    expect(ISSUES_URL).toBe(
      "https://github.com/Cloto-dev/cpersona-plus/issues",
    );
  });

  // One that is not allowed does nothing when it is pressed.
  it("leads to a download page the app may open", () => {
    expect(JSON.stringify(capability)).toContain(`"${DOWNLOAD_URL}*"`);
  });

  it("shows the address without its scheme", () => {
    expect(SOURCE_LABEL).toBe("github.com/Cloto-dev/cpersona-plus");
  });
});
