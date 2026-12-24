---
name: unhusk
description: Port an Electron app to Rune and check it screen by screen. Use when asked to move an Electron app off Chromium, to make a native version of one with Rune, or to check such a port.
---

# Porting an Electron app with unhusk

The recording of the original decides what is right. You do not.

unhusk is not on npm yet. Until it is, run `npx github:fatihuzuntas/unhusk` where this says `npx unhusk`.

1. **Look first.** `npx unhusk scan path/to/app`. If it lists APIs that Rune does not have and the app depends on them, tell the person before writing any code. Say how large the job is. The list of messages between page and main process is the work behind the screens: each handler becomes a plain function.

   If you only have a packaged app or minified code, [REA](https://github.com/morluto/rea) can map it without running it: `rea analyze-javascript-application path/to/app --detail complete --json`. Only do this with an app the person may take apart. `rea setup` changes the settings of coding agents, so leave it to the person.
2. **Plan.** In a new folder: `npx unhusk init path/to/app`. It writes `unhusk.json` with the window size and the controls it found. Give the targets short names. If the app did not open, or another window than the main one, set what the message says in `unhusk.json` and run `npx unhusk init path/to/app --force`. It keeps what you wrote, except the window's size: that is the app's own again.
3. **Write flows** for what people do with the app: every tab, every button, an empty state, a full state, and a timer running long enough to matter. For dark mode, click the app's own switch. If it follows the system, make a second folder whose `unhusk.json` has `"dark": true`.
4. **Record.** `npx unhusk record`. Open some of the pictures in `recording/` and make sure they show the app and not an error. Read the errors it prints and the list of functions no flow ran, and add flows for the ones that matter. The app really runs: ask before you record one that deletes files or talks to a live account.
5. **Write the port.** Start a Rune app with the same window size. Take colours, sizes, fonts and positions from `recording/*/seen.json`, not from the pictures. Give every target the same `.key("name")` as in `unhusk.json`. Keep state and timers in plain functions, away from the view. Each look starts the port with an empty home folder, so it needs no special case for tests, and must not have one. The only exception: if it shows a date or the time of day, its clock starts from the environment variable `UNHUSK_CLOCK` when that is set.
6. **Check.** Build in debug, then `npx unhusk check`. For each different screen, look at the original, the port and the difference (`results/looks/*/N.diff.png`) before you change anything. Fix the largest cause first. It is often one font metric.
7. **Accept only what is right.** `npx unhusk accept ID --reason "…"` is for a bug you did not copy or a choice the person made. Never accept a screen because it is hard to match. Ask.
8. **Do the rest by hand.** The check prints what the original did outside its window, such as links and notifications, and what unhusk never looks at, such as the tray and menus. Try each in the port, or tell the person you did not. Also read placeholders, list boxes, list numbers and text in charts yourself: of those only the pixels are compared.
9. **Report.** `npx unhusk measure --size`, then `npx unhusk report`. Plain `measure` opens windows twenty times, so ask before you run it.

Do not:

- edit anything in `recording/`, or loosen `limits`, to get a green check
- say the port is complete because the check is green. Say which screens match and what nobody tried
- copy the original's code or pictures into the port without checking its licence

Exit codes: 0 fine, 1 something differs, 2 a mistake to fix. Every command takes `-C folder`; `check`, `scan` and `measure` take `--json`.
