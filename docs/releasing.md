# Packaging and releases

## Try a package

```bash
node --run package
```

This makes an unsigned app for your own system in `dist/`. It uses the same
data directory as an installed copy of the app, so start it with a throwaway
one:

```bash
# macOS
"dist/mac-arm64/Zulip Electron.app/Contents/MacOS/Zulip Electron" --user-data-dir=/tmp/zulip-test
# Linux
dist/linux-unpacked/zulip-electron --user-data-dir=/tmp/zulip-test
```

`node --run test-package` makes the app and checks that it starts.

To make the installers for your system:

```bash
node --run build
pnpm exec electron-builder --publish=never
```

On Linux, this also makes a snap, which needs `snapcraft`. Name one kind to make
only that, such as `--linux deb`. On Ubuntu, this kind needs the package
`binutils`. The `origin` remote has to be a repository on GitHub, because the
installed app looks for updates there. The options are in `electron-builder.yml`.

After each change to the packaging, GitHub installs, starts and removes the app
with both installers for Windows, and installs and removes the package for
Debian. To do the latter on your computer, run `tools/check-debian-package` with
the `.deb`. It needs Docker.

## Make a release

1. In one commit, set `version` in `package.json` and add the notes to
   `changelog.md`, under a heading such as `### v6.0.1 --2027-01-31`.
   A beta version looks like `6.1.0-beta.1`. The workflow marks its release as
   a pre-release, so only people who asked for beta versions get it.
2. Push a tag with the same version, such as `v6.0.1`. The release workflow
   builds the installers, and adds them to a draft release.
3. Install the draft's files on each system and check them.
4. Publish the draft. For a beta version, leave the mark on. For a fix to an
   older version, turn off "Set as the latest release". Another workflow
   corrects both marks if they are wrong, but apps can see them until then.
   The app finds the release within six hours.

To stop offering a version, mark its release as a pre-release. Only people who
asked for beta versions get it then.

To test the workflow without a release, start it by hand on `main`. It builds
everything and uploads nothing.

## Releases without signing

The installers for macOS and Windows are not signed yet. This is what people
see:

| System  | First start                                                                                                                                | Updates                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| macOS   | macOS refuses to open the app. The user has to choose **Open Anyway** in **System Settings** > **Privacy & Security**.                     | Never work. People have to download each new version themselves. |
| Windows | SmartScreen warns about the installer. The user has to choose **More info** > **Run anyway**. Smart App Control blocks the app altogether. | Work, also to a signed version.                                  |
| Linux   | No difference.                                                                                                                             | No difference.                                                   |

People who have an unsigned app on macOS also have to download the first signed
version themselves.

To sign the installers for a system, set up its environment as described below.
Then set `MACOS_CONFIG` or `WINDOWS_CONFIG` in `.github/workflows/release.yml` to
`electron-builder.release.yml`. The workflow then fails if it cannot sign them.
Once both systems use that file, delete `electron-builder.unsigned.yml`.

## What signing needs

| Where                         | Name                                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Environment `release-macos`   | Secrets `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`; variable `APPLE_TEAM_ID` |
| Environment `release-windows` | Variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`                                                              |

`CSC_LINK` holds two certificates: Developer ID Application for the app, and
Developer ID Installer for the `.pkg`.

Both environments let a workflow sign code as Kandra Labs, and anyone who can
push a branch can change the workflow. Set these protection rules for each of
them in the repository's settings:

- **Deployment branches and tags**: only `main` and tags that match `v*`. Also
  restrict who can create such tags, with a tag ruleset.
- **Required reviewers**: the people who make releases.

## Updates

- The app looks for updates in the GitHub repository that built it.
- It has another name than zulip-desktop, and does not replace it. To change that,
  revert the commit "packaging: Install the app next to zulip-desktop."
- On macOS, an update has to be signed by the same company as the installed
  app. The app refuses it otherwise.
- On Windows, this is only true for the small installer. The app itself is in a
  `.7z` file next to it. The installed app only compares the checksum of that
  file with the one in the same release.
- The AppImage has no signature. The app only compares its checksum, too. So
  whoever can change a release can change the app on Windows and Linux.
- The AppImage, macOS and Windows apps update themselves. Other packages for
  Linux tell the user to download the new version.
