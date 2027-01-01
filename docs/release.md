# Release

Versions follow semantic versioning. A version with a suffix, such as `0.4.0-beta.1`, is a pre-release for testers.

## Beta

`npm run beta-release` shows what is new on `main` and the number of the next beta, and starts the **Release** workflow after you
have confirmed it. The workflow builds unsigned installers from `main`:

1. Windows and Linux. Then it sets the tag and creates a **draft** with these files.
2. Mac. When it has been built, its files and two lines in the notes are added to the release, also if you have published it already.

GitHub often has no runner for Mac and gives up after 15 minutes. The draft is not affected. `npm run beta-release -- mac` builds
only Mac for the last beta, from its tag, and adds it. Continue with step 4 below.

- Only the maintainer can start it: in a terminal, with `gh` signed in as the maintainer. The workflow checks the account too.
- There is no pull request for the version. The one in `package.json` stays as it is, the workflow sets it for the build.
- `npm run beta-release -- 0.5.0` starts the betas of another version.

## Stable release

1. In a pull request, set the version: `npm version <version> --no-git-tag-version`. Merge it.
   To try the build on all systems first, start the **Release** workflow by hand on `main` or on the branch. It creates no release.
   Mac is only built there, with the option `mac`, or `mac_only`.
2. Tag the merge commit on `main` and push the tag: `git tag v<version> && git push origin v<version>`.
   The **Release** workflow checks the tag, builds and tests on Windows and Linux, and creates a **draft** release.
3. The maintainer runs the release script on the signing host. It starts **Windows x64 Build**,
   signs the app, the uninstaller and the installer, and attaches the installer to the draft.
4. Install the files of the draft on each platform, set up ffmpeg, and export a short video.
5. Edit the release notes for users, then publish the draft. GitHub shows the SHA-256 checksum of every file.

| | Beta | Stable |
|---|---|---|
| Mac | unsigned | not released for now. Later: must be signed and notarized |
| Windows | unsigned | signed, added by the release script |
| Linux | AppImage | AppImage |

No installer may contain ffmpeg. The workflow stops if it finds one.

## Repository settings

Signing secrets are only stored in environments, so that pull requests can never read them.

- Environment `mac-signing`, limited to tags `v*`: `CERT_MAC` (Developer ID Application certificate, p12 as base64),
  `CERTIFICATE_PASSWORD_MAC`, `APPLE_DEVELOPER`, `APPLE_TEAM_ID`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific password)
- Environment `windows-signing`, limited to the branch `main`: `SIGNER_HOST` (set by the release script), `SIGNER_PORT`,
  `SIGNER_USER`, `SIGNER_SSH_KEY`, `SIGNER_KNOWN_HOSTS`
- Only the maintainer may create tags `v*`. The Release workflow stops if somebody else starts a release
