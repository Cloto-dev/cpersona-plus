# Releasing

This page is for the maintainer. It covers what is set up once, the way of a release from its commit to
the copies of the app that offer it, how an update is tried before anybody gets it, and what to do when
something goes wrong. How an installer is built is in [Development](development.md#building-installers).

Two workflows do the work, and a person starts both on GitHub, under **Actions**:

| Workflow | What it does |
| --- | --- |
| [Release](../.github/workflows/release.yml) | Builds, signs and checks the files for every system, and leaves a draft of the release. As a **trial**, which it is unless you say otherwise, it makes the same files without a secret and leaves them with the run for five days |
| [Update feed](../.github/workflows/update-feed.yml) | Tells the copies of the app of a published version, by replacing the `latest.json` they ask for |

Their steps are in [`scripts/release.mjs`](../scripts/release.mjs) and
[`scripts/publish-feed.mjs`](../scripts/publish-feed.mjs). Neither workflow publishes a release.

## Setting up, once

In this order. Until 3 is done, a release that is no trial stops at its first step, and until 4 is done
at the Mac's files, unless it [leaves the Mac out](#a-release-without-the-mac).

1. **The repository is public.** Otherwise nobody can download a release, and on GitHub's free plan the
   environment of the next step does nothing.
2. **The environment `release`**, under **Settings** → **Environments**: you as a required reviewer,
   `main` as the only branch, and no bypass for administrators. **Prevent self-review** stays off when
   you are the only maintainer. Its secrets are put in this environment alone, not in the repository:

   | Secret | What it is |
   | --- | --- |
   | `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The key that signs updates, and its password |
   | `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD` | A **Developer ID Application** certificate as a `.p12` file in base64, and its password |
   | `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_CONTENT` | For notarization: the issuer, the key's ID, and the text of its `.p8` file |

   [Tauri's guide](https://tauri.app/distribute/sign/macos/) tells how to get Apple's.
3. **The key for updates.** Every copy of the app goes by one key for good. When it is lost, no copy can
   be updated any more, and who has it can sign an update.

   ```sh
   npx tauri signer generate -w <a file outside the repository>
   ```

   - Keep the private key and its password in a password manager.
   - Put the public key (the `.pub` file) into `pubkey` in
     [`src-tauri/tauri.release.conf.json`](../src-tauri/tauri.release.conf.json) and into `FIRST_KEY` in
     `scripts/release.mjs`, in one commit. A test fails while they differ.
   - **Try the copy you kept**, before the first release: start a trial with the public key as its key,
     sign its files with the private key [as below](#trying-an-update), after taking that back from the
     password manager into a new file, and check them. The run has made sure that the apps have the public
     key, so this shows that the two fit.
   - Then set the two secrets, and delete the files.
4. **Apple's five secrets.**
5. **The release that has `latest.json`.** Publish one by hand with the tag `update-feed`, marked as a
   pre-release and with no file: no workflow makes it.
6. **The address the app asks**, `https://updates.cloto.dev/cpersona-plus/latest.json`. It is built into
   every copy, so the domain must never be given up. In Cloudflare:

   - Make a DNS record for `updates` that is **proxied**: of the type `AAAA`, with the address `100::`,
     which leads nowhere. Without it the name is not found, and no rule applies.
   - Make a redirect rule that sends the address on to
     `https://github.com/Cloto-dev/cpersona-plus/releases/download/update-feed/latest.json`, with the
     status 302, as a permanent one could be remembered.
   - Turn off Browser Integrity Check and bot protection for this host: the app says only
     `cpersona-plus` of itself.

   This has to show the status 302 and that `location`:

   ```sh
   curl -sI -A cpersona-plus https://updates.cloto.dev/cpersona-plus/latest.json
   ```
7. **Immutable releases**, under **Settings** → **General** → **Releases**, and only after 5. The setting
   keeps the files of a release as they were published, and holds for the releases that are published
   after it was turned on. Turned on first, it would hold for `update-feed` too, and `latest.json` could
   never be replaced.

## The way of a release

1. **The version.** Change it in `package.json`, `src-tauri/Cargo.toml` and
   `src-tauri/tauri.conf.json`, have `npm install --package-lock-only` and `cargo check` write it into
   the two lock files, and get that into `main`.
2. **Start Release on `main` with the trial turned off.** It asks for your approval twice: for packing
   the Mac app, which signs it for Apple, and for signing the updates. It stops for a version that is
   not higher than all before, for one that the five files do not agree on, and for Mac files that are
   not signed, notarized and stapled. A finished version has to be higher than the finished ones only:
   1.0.1 can still come when 1.1.0-beta.1 is out.
3. **Look at the draft.** It has eleven files, or five without the Mac, of which `SHA256SUMS.txt` has
   the sums of the others, and points at the commit that was built. Write what is new.
4. **[Try the update](#trying-an-update)** from the version before to the draft, on each system.
5. **Publish the draft.** GitHub makes the tag then. From here on its files cannot be changed.
6. **Start Update feed on `main`** with the version, and with **first** for the first of all. It
   downloads the files as anybody can, checks them with the key in the app that people have now, has the
   app's own code read the new `latest.json` for every system, and only then replaces the one that is
   out. At last it asks the address that the app asks, for up to ten minutes, as an older copy can be
   given for a while.

### A release without the Mac

For as long as there is no certificate of Apple's, start Release with **Leave the Mac out** turned on.
The Mac's app is compiled then and goes no further, and the draft has the files for Windows and Linux
alone. Nothing else is different, and the next version can be for the Mac too.

Once a version was for the Mac, every later one has to be: Update feed stops at one that is not, since
the app would tell the people on a Mac of an error.

### Prereleases

Prereleases such as 1.0.0-beta.1 are offered to everyone until a finished version from 1.0.0 on is
published, and none after that.

## Trying an update

The app has no way of its own to be pointed at another address. The computer it is tried on is told
instead that `updates.cloto.dev` is a server of yours.

**Two trials** try it before there is a release or a key. Make a key that is only for this, and start
Release twice as a trial with the `.pub` file's text as **key**: once as it is, and once with a higher
**version**, such as 0.1.1 beside 0.1.0. Nothing in the repository changes for that. Such a run cannot
sign the files, as it has only the public key, so download the `release` files of the second and sign them:

```sh
npx tauri signer generate -w trial.key -p ""
for file in release/*-setup.exe release/*.AppImage release/*.app.tar.gz; do
  npx tauri signer sign -f trial.key -p "" --app-version 0.1.1 "$file"
done
```

**A draft** is tried from the version before it that is out. For the first release that is a trial with a
lower version, such as 1.0.0-beta.0, and the release's own public key as **key**. The draft's files are
signed already.

Then, for both:

1. Make the `latest.json`, with an address on the same server for the files:

   ```sh
   node scripts/update-feed.mjs make release --version 0.1.1 --key "$(cat trial.key.pub)" \
     --url https://updates.cloto.dev/trial/ --first --output latest.json
   ```

2. Serve `latest.json` as `/cpersona-plus/latest.json` and the files under `/trial/` over HTTPS, with a
   certificate for `updates.cloto.dev` that the test computer trusts.
3. On that computer alone, name the server's address for `updates.cloto.dev` in the `hosts` file.
4. Install the older version, choose **Check now** in the settings, and update with the button. The app
   has to come back as the new version. Try it also with the app started at login, during a setup, with a
   memory that is begun, and with an AI app at work on a server elsewhere.
5. Take the line out of `hosts` and the certificate out of the trusted ones.

A trial's Mac app is not signed. After copying it to the Applications folder, run
`xattr -dr com.apple.quarantine "/Applications/CPersona+.app"`.

A trial without a key makes one for the run and signs with it. It shows that everything is built and
passes every check, and is no use for trying an update.

## When something goes wrong

| What | What to do |
| --- | --- |
| A release stops before the draft | Nothing is out. Put it right in `main` and start again |
| The step of the draft fails | Delete the draft, if there is one, and run the failed job again. If GitHub answers 404, `main` got a change of a workflow after the run began, which it lets no run release from before: [give the version up](#giving-a-version-up) |
| The draft is there, but the step after it fails | Delete the artifact `release` on the page of the run |
| Notarization is refused | The run shows the submission's ID. `xcrun notarytool log <id>` with Apple's key tells why |
| The draft does not work | [Give the version up](#giving-a-version-up) |
| A published version does not work | [Go back](#going-back) if it was offered, delete its release, and release a higher version with the fix. A copy that has the bad version is never taken back to a lower one |
| Update feed stops before `put` | Nothing was changed |
| `put` was cut off | Run the failed jobs again: it goes on from there |
| `put` is done, but the address does not give the new document | The step says what it gives. The one before for ten minutes: run the job again later. Another status: look at the DNS record, the redirect and the bot protection. Another document: somebody else changed it |
| The key for updates is lost | No copy can be updated. A new key means that everybody installs the app again by hand |
| The key for updates is in other hands | It is of use only to who can also change `latest.json` or the redirect, so make sure of the accounts first. Then move to a new key |

**Moving to a new key** takes one release that has the new public key in the app and is signed with the
old private one: copies before it take it, and take what the new key signs after it. The workflow refuses
that, on purpose, as it wants the key in the app and the one that signs to be one. Change its checks for
that one release, and never in passing.

### Giving a version up

Once the job `sign` of a release is done, its version is never used again, not even when nobody saw the
draft. Every copy of the app takes a file that is signed as a higher version than its own, published or
not. With two different files of one version, who has the one that was given up would never be offered the
other.

1. Delete the draft, if there is one.
2. Delete the artifact `release` on the page of the run, if it is there. The run does that itself after it
   has made the draft, as anybody who is signed in to GitHub can download it.
3. Put it right in `main`, and release it as a higher version.

### Going back

Start Update feed with the earlier version and **back**. The document that is replaced is always kept,
as `latest-<version>.json` in the release `update-feed`, and with the run for 90 days. The workflow checks
that version's files again and puts its document out as it was. Without **back** a lower version is refused.

By hand, the same is done by uploading the kept file to that release as `latest.json` in place of the one
there.

**Then delete the release of the bad version**, and keep its tag:

```sh
gh release delete v<version> --repo Cloto-dev/cpersona-plus
```

Going back alone does not stop the update. A copy that has found the bad version offers it until it looks
again, which can be a day later, and with automatic checks off only when its user chooses **Check now**.
It downloads the file without asking for `latest.json` first. With the release gone that download fails,
and the copy stays as it is. An immutable release can be deleted too. Its tag shows that the number is
used.
