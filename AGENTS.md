# For coding agents working on this repository

- Node 22.13 or later, ES modules, no dependencies, no build step. `npm test` is the gate.
- `src/recorder/` runs inside Electron: `main.mjs`, `page.js`, `held.js`, `reach.js` and `esm.js` in the main process, `clock.js`, `inside.js` and `look.js` in the page. It must not show a window or carry out what the app tries to do outside itself.
- `src/diff.js` decides what counts as different. Do not loosen `LEAST`, `MOST`, `BLOCK` or the limits in `src/plan.js` to make a port pass. Every way to be wrong that was ever missed gets a planted fault in `test/fixtures/port.js` or a recorder case in `test/fixtures/app`.
- Never edit files under a `recording/` folder. `unhusk record` writes them and `lock.json` guards them.
- `src/rune-map.json` states its source commit. Change an entry only together with what that commit's ELECTRON.md says.
- User-facing text: short, plain, says what to do next.
- One pull request per issue, with `Fixes #N` in it. Say what you ran and on which system.

To use unhusk on an app, read [skills/unhusk/SKILL.md](skills/unhusk/SKILL.md).
