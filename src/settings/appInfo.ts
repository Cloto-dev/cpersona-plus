// What the settings screen's "about" section states about the app. Each value is
// one the app's manifests declare, and appInfo.test.ts holds them to that.

/** The licence, as Cargo.toml and package.json declare it. */
export const LICENSE = "AGPL-3.0-only";

/** Where the source is, as Cargo.toml declares it. */
export const SOURCE_URL = "https://github.com/Cloto-dev/cpersona-plus";

/** Where problems are reported. The app's capability lets it open this address
 *  (src-tauri/tests/opener_scope.rs). */
export const ISSUES_URL = `${SOURCE_URL}/issues`;

/** Where the app is downloaded from by hand. The capability lets it open this too. */
export const DOWNLOAD_URL = "https://cpersona.cloto.dev/";

/** The source address as the section shows it: without the scheme. */
export const SOURCE_LABEL = SOURCE_URL.replace(/^https:\/\//, "");
