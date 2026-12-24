// The first thing a person does with an app of their own, with a real Electron and hidden windows.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { init } from "../src/init.js";
import { loadPlan } from "../src/plan.js";
import { record } from "../src/record.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

/** One of the apps in fixtures/ in a folder of its own, with this unhusk.json. */
function project(name, app, old) {
  const dir = path.join(root, name), file = path.join(dir, "unhusk.json");
  fs.cpSync(path.join(import.meta.dirname, "fixtures", app), path.join(dir, "app"), { recursive: true });
  const write = (p) => fs.writeFileSync(file, JSON.stringify({ electron: createRequire(import.meta.url)("electron"), ...p }));
  write(old);
  const said = [];
  return { dir, file, write, read: () => JSON.parse(fs.readFileSync(file, "utf8")), init: async (force) => (await init(dir, path.join(dir, "app"), force, (s) => said.push(s)), said.join("\n")) };
}

describe("init", { concurrency: 3 }, () => {
test("the window's own size and what can be clicked at that size are written down", async () => {
  const p = project("first", "narrow");
  assert.match(await p.init(), /a window of 480×320 with 3 things.*"click search"/s);
  const { window, targets, app } = p.read();
  assert.deepEqual({ window, targets, app }, { window: { width: 480, height: 320, scale: 2 }, targets: { menu: "#menu", search: "#search", "ileri-çık": "html > body > button:nth-of-type(3)" }, app: "app" });
});

test("what a person wrote stays, and nothing is lost when the app does not open", async () => {
  const mine = { clock: "2030-01-01T00:00:00Z", window: { width: 900, height: 700, scale: 1 }, targets: { find: { electron: "#search", port: "search" } }, flows: { look: ["click find"] } };
  const p = project("again", "narrow", mine), before = fs.readFileSync(p.file, "utf8");
  await assert.rejects(p.init(), /already there\. With --force/);
  fs.renameSync(path.join(p.dir, "app/main.js"), path.join(p.dir, "app/kept.js"));
  await assert.rejects(p.init(true), /main is not there\. If the app has a build step/);
  fs.writeFileSync(path.join(p.dir, "app/main.js"), "throw new Error('no licence')");
  await assert.rejects(p.init(true), /^Error: the app did not open: .*no licence/s);
  assert.equal(fs.readFileSync(p.file, "utf8"), before);
  fs.renameSync(path.join(p.dir, "app/kept.js"), path.join(p.dir, "app/main.js"));
  assert.match(await p.init(true), /a window of 480×320, where it said 900×700 before, with 3 things/);
  const now = p.read();
  assert.deepEqual([now.clock, now.flows, now.window], [mine.clock, mine.flows, { width: 480, height: 320, scale: 1 }]);
  assert.deepEqual(Object.keys(now.targets), ["find", "menu", "ileri-çık"]);
});

test("a window with nothing in it may be the wrong one, and is named", async () => {
  const p = project("empty", "narrow");
  fs.writeFileSync(path.join(p.dir, "app/main.js"), 'const { app, BrowserWindow } = require("electron"); app.whenReady().then(() => new BrowserWindow().loadURL("data:text/html,<p>Starting</p>"));');
  assert.match(await p.init(), /Nothing in data:text\/html,<p>Starting<\/p> can be clicked.*"match"/s);
});

test("an app that changes while it is recorded is not recorded", async () => {
  const p = project("moving", "narrow", { app: "app", flows: { a: [], b: [] } }), at = (f) => path.join(p.dir, "app", f);
  // What the app writes itself is no such change, but it is said.
  const said = [];
  await record(loadPlan(p.file), (s) => (said.push(s), fs.writeFileSync(at("data.json"), "{}")));
  assert.ok(said.includes("a 1 look"));
  assert.match(said.join("\n"), /files in the app's folder changed while it was recorded: data\.json\./);
  fs.writeFileSync(at("logo.svg"), "<svg/>");
  for (const f of ["index.html", "logo.svg"]) await assert.rejects(record(loadPlan(p.file), () => fs.appendFileSync(at(f), " ")), new RegExp(`the app changed while it was recorded: ${f}\\.`));
});
});
