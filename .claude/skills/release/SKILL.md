---
name: release
description: Prepare and check a release of Video Studio - choose the version, open the version pull request, follow the release workflow, check the installers of the draft and write the release notes. Use when the user wants a beta, a pre-release or a stable release, or asks whether a draft release is good. Tagging and publishing stay with the maintainer.
---

# Release

`docs/release.md` describes the process and the repository settings. This is the order to work in, and what to check.

**Beta:** no version pull request and no tag. Do step 1 (including: is everything that was merged really on `main`? A stacked pull
request can end up in its base branch), step 3 if needed, then ask the maintainer to run `npm run beta-release`. Never run it
yourself or start the workflow with `beta` in another way. Then continue with step 5. Steps 2 and 4 are for a stable release.

**Only the maintainer** merges, starts a beta, pushes a tag `v*`, runs the signing script and publishes. Prepare these steps, give the
exact command, and wait. Push a tag yourself only if the maintainer asks for it for this version.

## 1. Before the version

1. `main` is up to date and the last pull requests were green:
   `gh pr list --repo incyclist/video-studio --state merged --limit 10`
2. What is new: `git log --first-parent --oneline <last tag>..origin/main`. Nothing new: stop and say so.
3. Settings: `gh api repos/incyclist/video-studio/environments --jq '.environments[].name'` must show `windows-signing` for a
   stable release, and `mac-signing` if Mac is released. A missing environment is created by GitHub **without protection** when the
   workflow runs, so report it before the tag. A pre-release needs none of them.
4. `node scripts/check-models.mjs`: the models for blurring faces can still be loaded from their makers, and there is no newer version or known
   vulnerability of them or of ONNX Runtime. Dependabot does not see these. An address that is gone must be fixed before the release: turning the
   function on fails for every user. A newer version is a decision of the maintainer. A new model needs a new `ADDON_VERSION` and a test with real recordings.

## 2. Version

- Stable: the version of the last beta without suffix.
- New functions raise y, only fixes raise z. Saved projects or exports that stop working need the maintainer's decision.
- Branch `chore/release-<version>`, `npm version <version> --no-git-tag-version`, then open a draft pull request.
- For a stable release also check the README: installation, signing, supported systems.

## 3. Test the build on Linux before the tag

The tests of a pull request use the unpacked build. Test the real AppImage too:

```
npm ci && npm run testdata && npm run build
npx electron-builder --publish never --linux --x64
APP=$PWD/dist/<file>.AppImage node test/ui.mjs <dir for screenshots>
```

"Cannot mount AppImage" in a terminal of a snap (e.g. VS Code) comes from the snap. Use a normal terminal, or start the
command with `systemd-run --user --wait --pipe --working-directory=$PWD` and pass `PATH`, `DISPLAY`, `XAUTHORITY`,
`WAYLAND_DISPLAY` and `APP` with `--setenv`.

Then build on Windows without a release: `gh workflow run release.yml --repo incyclist/video-studio --ref <branch>`,
with `-f mac=true` also for Mac.
Do this when something changed that depends on the system: programs that are started, paths, packaging, the workflow.

## 4. Tag (maintainer)

After the merge, hand over: `git switch main && git pull && git tag v<version> && git push origin v<version>`

Then follow the workflow: `gh run list --repo incyclist/video-studio --workflow release.yml --limit 1` and `gh run watch <id>`.

- Beta: no runner for Mac. The draft with Windows and Linux is there, ask the maintainer to run `npm run beta-release -- mac`.
- It fails because of a runner or a download: `gh run rerun <id> --failed`.
- It fails because of the code: fix it in a pull request and use the **next** version. Never move or reuse a tag.

Stable release: the maintainer now runs the signing script, which adds the Windows installer to the draft.

## 5. Check the draft

Download into an empty folder outside of the repository: `gh release download v<version> --repo incyclist/video-studio --dir <dir>`

- **Complete:** `win-x64-setup.exe` and `linux-x86_64.AppImage`, a beta also `mac-arm64.dmg` and `mac-x64.dmg` (added later), all with the right version.
  None is much larger or smaller than in the last release.
- **Pre-release flag** is set for a version with suffix, and only then. The release is still a draft.
- **No ffmpeg:** `<file>.AppImage --appimage-extract` in an empty folder, then look for `ffmpeg`. `libffmpeg.so` is a part of
  Electron and belongs there, a program `ffmpeg` or a folder `ffmpeg-static` does not. The workflow checks every platform.
- **AppImage starts:** the UI test of step 3 with the downloaded file (`chmod +x`).
- **Windows signature** (stable): `osslsigncode verify <file>.exe` shows the certificate of the maintainer and a timestamp.
- **Mac signature** (when Mac is released again): the log of the Mac job shows `accepted` and `source=Notarized Developer ID`. A warning
  "No signing secrets" means that the app is unsigned.
- **Real computers:** only a person can do this. Ask for a start on Windows:
  install, set up ffmpeg, load a recording, export a short video and load it in Incyclist. Say what was not tested.

## 6. Release notes

Keep the table of files and the ffmpeg line of the draft. Replace the generated list of pull requests with notes for users:
what is new, what was fixed, known problems. Short sentences, no names of files or functions, no internal tickets. For an
unsigned build, explain how to open it. Save them with `gh release edit v<version> --draft --notes-file <file>`.

## 7. Hand over

Report per platform: built, signed, tested by whom. List open problems, give the link to the draft, and stop.
The maintainer publishes.
