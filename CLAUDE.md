# Incyclist Video Studio

Desktop app (Electron, React, TypeScript) that creates Incyclist video routes (XML, MP4, GPX, preview image) from GoPro
footage and a GPX recording. `README.md` explains how it is used; read it before you change behaviour.
It is used at a desk with mouse and keyboard, like a video editor. It is not used while riding.

## Commands

| Command | Purpose |
|---|---|
| `npm run testdata` | Simulated ride with known truth in `testdata/`. Needed once before the tests |
| `npm run dev` | Start the app with hot reload |
| `npm run typecheck` | Type check. Run it after every change, the tests do not do it |
| `npm test` | Unit tests and a complete export that is loaded with the parser of `incyclist-services` |
| `npm run build` | Type check and build into `out/`. The UI tests drive this build |
| `node test/ui.mjs <dir>`, `ui-videos.mjs`, `ui-incyclist.mjs`, `ui-usage.mjs`, `ui-roads.mjs`, `ui-privacy.mjs`, `ui-epm.mjs` | Drive the real app and write screenshots to `<dir>` |

After a change that the user can see, use the `verify-app` skill.
For a beta or a release, use the `release` skill.

## Structure

- `src/core`: all calculations. No Electron, no DOM, no file access, so that everything can be tested directly.
- `src/main`: files, ffmpeg, export, autosave. Functions for the UI are in `handlers` in `src/main/index.ts`.
- `src/preload`: `StudioApi` in `api.ts` is the contract between UI and main process. A new function needs an entry in
  `api.ts`, in the list in `preload/index.ts` and in `handlers`.
- `src/renderer/src`: React UI. State and all actions are in `store.ts` (zustand), components only show and call them.
- `test`: `*.test.ts` run with vitest, `ui*.mjs` drive the app with Playwright.

## Rules

- **Two languages.** Every text in the UI is written as `t('Deutsch', 'English')`. Check that both fit.
- **Times are times of the ride.** Stops, cuts and corrections belong to the time of the ride, not to a position in a video.
  They must stay valid when the reference point changes.
- **The export must load in Incyclist.** `test/pipeline.test.ts` checks it. Do not change the format of the XML or GPX
  without that test, and keep the route id the same when a video is exported again.
- **Saved projects must keep loading.** New fields in the project are optional or get a default.
- **Never trust the content of a file.** Users edit project and settings files. Every field is checked when a file is read (`core/projectFile.ts`
  with the checks in `core/check.ts`): what is missing gets a default, a wrong entry is left out and the user is told. A new field in the project needs its check there.
- **Corrections of positions must not change the speed.** Incyclist takes the speed of the video from the distances between the points:
  move them along the road by the metres that were recorded, never each one to the nearest place.
- **Recordings never leave the computer.** The search for faces runs locally. Only map tiles and, if the user selects it, road and terrain tiles are loaded. Servers get
  the area, never the ride.
- **Usage data has no content of the user.** Events are logged in the main process (`usage.log`), or with `window.studio.log`. `src/core/usage.ts` lists every field that can be sent and cleans
  error messages. A new field needs an entry there, and must not hold names, places or texts. Runs from the source code and tests send nothing.
- **Never promise that nobody can be recognized.** Faces can be missed, and the texts say so.
- **Do not add ffmpeg to anything that is published.** ffmpeg is a separate program with its own license.
- **Never block the UI.** Long work runs in the main process, reports its progress and can be cancelled.
- Keep the renderer sandboxed. Files are only served to it after the user has opened them (`playable`).

## Design

Colours, sizes and spacing are variables at the top of `style.css`. Use them, do not add new values in between.

- **Orange (`--accent`) means "this needs you":** the main button, the current step or tab, an open task. At most one orange
  button is visible at a time. **Blue is a video** in the timeline and on the map. Green is done, red is an error or deleting.
- **The slope colours are those of Incyclist** (`GRADIENTS`). They only fill the area below the profile, never a button or a mark.
- **Step 3 only defines start and end of videos**, everything else is changed in step 4, in the open video (`isEditing`).
- The selected part of a switch uses `--bg-selected`, not orange.
- One main button per step, in the fixed foot of the panel (`Foot`). What it does is in the button text.
- Icons come from `Icon.tsx`. A button with only an icon needs a `title` and an `aria-label`.
- Hints on how to use something go into the status bar (`data-hint`), not onto the work area.
- Inside the window the rider stands for Incyclist, without the word next to it. The full name is for the title bar, the
  About window and the installer.
- The window must work from 1100 x 700, in both languages.

## Working here

- Branch from `main` as `feat/<name>` or `fix/<name>`, open a draft pull request, conventional commit messages.
- This repository is a fork: pass `--repo incyclist/video-studio` to `gh pr create`.
- This repository is public. Do not mention internal documents, hosts or tickets in code, commits or pull requests.
- License: see `LICENSE`. Only add dependencies with a permissive license.
