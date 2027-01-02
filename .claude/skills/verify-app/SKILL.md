---
name: verify-app
description: Verify a change in the real Video Studio app - build it, drive it with the simulated ride, and look at the screenshots. Use after every change that the user can see or that touches loading, matching, editing or export, and before opening a pull request for it.
---

# Verify the app

The UI tests start the built app with an empty user folder, so they never touch real projects. They take about 3 minutes.

1. **Test data.** If `testdata/truth.json` is missing: `npm run testdata`.
2. **Checks.** `npm test`. For a change in one area, run that file first: `npx vitest run test/core.test.ts`.
3. **Build.** `npm run build`. The UI tests use `out/`; without a new build they test the old code.
4. **Drive the app**, with a folder for the screenshots outside of the repository:
   - `node test/ui.mjs <dir>/ui`: from the files to the exported videos
   - `node test/ui-videos.mjs <dir>/videos`: creating and changing videos, menus, unfinished projects
   - `node test/ui-incyclist.mjs <dir>/incyclist`: installing and updating a route, with a folder that looks like that of Incyclist
   - `node test/ui-usage.mjs <dir>/usage`: the notice about usage data, the switch, and what is sent
   - `node test/ui-privacy.mjs <dir>/privacy`: blurring faces, with an add-on without real models
   - `node test/ui-epm.mjs <dir>/epm`: converting a route without positions
   - `node test/ui-gps.mjs <dir>/gps`: only with real GoPro files in `testdata/gopro`, otherwise it is skipped
   - On Linux without a display, put `xvfb-run -a` in front.
5. **Read the output.** Every line must start with `ok`. `FAIL` lines and a non-zero exit code are errors. If a test stops
   early, `error.png` shows the state of the app at that moment.
6. **Look at the screenshots** of the screens that you changed. The tests do not notice cut-off texts, overlaps or wrong
   colours. Compare with screenshots of `main` if the change should not be visible.
7. **Both languages.** The tests run in German. `14-english.png` shows English. Look at your texts in both.

When the change adds or moves something in the UI, extend the matching `test/ui*.mjs` with a `check(...)`.
In the report, say which of these steps you did and what you saw, including anything that was skipped.
