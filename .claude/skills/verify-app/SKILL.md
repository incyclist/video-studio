---
name: verify-app
description: Verify a change of Video Studio with as few tests as possible - type check, the unit tests of the changed code and, only if the user can see the change, the one UI test that covers it. Use once before the first push of a change.
---

# Verify a change

Only test what the change can break. The CI runs all unit tests and the UI tests on every pull request that changes code; do not repeat that locally.

1. **Type check.** `npm run typecheck`.
2. **Unit tests of the changed code.** `npx vitest run test/<file>.test.ts`, not the complete `npm test`. If `testdata/truth.json` is missing: `npm run testdata`.
3. **UI test, if at all.** Skip it if the user cannot see the change and no flow in the UI has changed. Otherwise run the **one** that covers it:

   | Test | Covers |
   |---|---|
   | `ui.mjs` | from the files to the exported videos |
   | `ui-videos.mjs` | creating and changing videos, menus, unfinished projects |
   | `ui-incyclist.mjs` | installing and updating a route in Incyclist |
   | `ui-roads.mjs` | matching the ride to roads |
   | `ui-privacy.mjs` | blurring faces |
   | `ui-epm.mjs` | converting a route without positions |
   | `ui-gps.mjs` | GPS of the camera. Not in the CI, needs real GoPro files in `testdata/gopro` |

   `npm run build` first, the UI tests use `out/`. Then `node test/<test> <dir>` with a folder for the screenshots outside of the repository. Run it in the background and go on working.
   On Linux the app runs on an invisible screen (needs `xvfb`), no window opens. `SHOW=1` shows it: only if the user asks for it. On Windows and Mac the windows are visible: ask before you start a UI test there.
   The app starts with an empty user folder, real projects are never touched.

**Once per change.** Do not test again after the commit, the push or a rebase. After conflicts in a rebase: the type check, and the unit tests of a file whose logic was merged.
Repeat a UI test only after a failure was fixed. Then read the result of the CI, and only run locally what has failed there.

## Reading a UI test

- Every line must start with `ok`. If a test stops early, `error.png` shows the state of the app at that moment.
- Look at the screenshots of the screens that you changed: the tests do not notice cut-off texts, overlaps or wrong colours.
- The tests run in German. If you changed texts, look at them in English as well.
- When the change adds or moves something in the UI, extend the matching test with a `check(...)`. While writing it, run only the new part.

In the report, say in one line what was run and what was left to the CI.
