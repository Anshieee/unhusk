// The recorder's exam, with a real Electron and hidden windows.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { loadPlan } from "../src/plan.js";
import { record } from "../src/record.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
const dir = path.join(root, "app");
const seen = (flow, of = "app") => JSON.parse(fs.readFileSync(path.join(root, of, "recording", flow, "seen.json"), "utf8"));
const words = (look) => look.text.map((t) => t.text);
let lock;

/** Records one of the apps in fixtures/ in a folder of its own. */
async function recorded(name, plan) {
  const file = path.join(root, name, "unhusk.json");
  fs.cpSync(path.join(import.meta.dirname, "fixtures", name), path.join(root, name, "app"), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ app: "app", electron: createRequire(import.meta.url)("electron"), ...plan }));
  await record(loadPlan(file), () => {});
}

before(async () => {
  await recorded("tray", { window: { width: 200, height: 100 }, flows: { start: ["wait 1s"] } });
  await recorded("app", {
    window: { width: 300, height: 480 },
    targets: { field: "#field", ask: "#ask", reach: "#reach", throw: "#throw", inside: ".inside" },
    flows: { keys: ["click field", "type aB1", "press Escape"], shadow: ["click inside"], "slow answer": ["click ask"], reach: ["click reach"], throws: ["click throw"], long: ["wait 1h"] },
  });
  lock = JSON.parse(fs.readFileSync(path.join(dir, "recording/lock.json"), "utf8"));
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

test("a menu bar app opens its window, and no window shows", () => assert.deepEqual(words(seen("start", "tray")[0]), ["kept hidden"]));

test("typing sends real keys", () => {
  const looks = seen("keys");
  assert.ok(words(looks[2]).includes("KeyA KeyB Digit1"), words(looks[2]).join("|"));
  assert.ok(words(looks[3]).includes("KeyA KeyB Digit1 Escape"));
});

test("shadow roots and slots are read and clicked", () => {
  const [a, b] = seen("shadow").map(words);
  assert.ok(a.includes("In the shadow") && a.includes("Slotted"), a.join("|"));
  assert.ok(b.includes("Pressed"), b.join("|"));
});

test("text is read as a person sees it", () => {
  const t = words(seen("keys")[0]);
  for (const x of ["Without a box", "but not this", "İZİN"]) assert.ok(t.includes(x), `${x} is not in ${t.join("|")}`);
  for (const x of ["Hidden", "Clear"]) assert.ok(!t.includes(x), x);
});

test("words the browser adds are read", () => {
  const t = words(seen("keys")[0]);
  for (const x of ["Izmir", "Submit", "03/05/2024", "02:30 PM", "March 2024", "03/05/2024, 02:30 PM"]) assert.ok(t.includes(x), `${x} is not in ${t.join("|")}`);
  assert.ok(t.join(" ").includes("New row of two"), t.join("|"));
  for (const x of ["Ankara", "spoken"]) assert.ok(!t.join(" ").includes(x), x);
});

test("text scrolled or cut out of sight is not read", () => {
  const t = words(seen("keys")[0]);
  for (const x of ["In sight", "Also in sight", "On top"]) assert.ok(t.includes(x), `${x} is not in ${t.join("|")}`);
  // The last one is an icon: its font draws a house for the word.
  for (const x of ["Below the edge", "For screen readers", "home"]) assert.ok(!t.includes(x), x);
});

test("a slow answer from the main process is waited for", () => assert.ok(words(seen("slow-answer")[1]).includes("Answered")));

test("animations are asked to be still, as in the port", () => assert.ok(words(seen("keys")[0]).includes("Still")));

test("the recording touches nothing outside itself", () => {
  const kinds = seen("reach")[1].effects.map((e) => e.kind).sort();
  assert.deepEqual(kinds, ["copy", "relaunch", "trash"]);
  assert.ok(fs.existsSync(path.join(dir, "app/main.js")));
  assert.ok(!fs.existsSync(path.join(os.homedir(), "unhusk-recorder-exam.txt")));
});

test("a recording that fails leaves the old one alone", async () => {
  const file = path.join(dir, "unhusk.json"), before = fs.readFileSync(file, "utf8");
  const lockFile = path.join(dir, "recording/lock.json"), old = fs.readFileSync(lockFile, "utf8");
  const p = JSON.parse(before);
  p.targets.gone = "#gone";
  p.flows = { broken: ["click gone"] };
  fs.writeFileSync(file, JSON.stringify(p));
  await assert.rejects(record(loadPlan(file), () => {}), /flow "broken": step 1 \(click gone\): target "gone": nothing matches #gone/);
  assert.equal(fs.readFileSync(lockFile, "utf8"), old);
  assert.ok(!fs.existsSync(path.join(dir, "recording.new")));
  fs.writeFileSync(file, before);
});

test("errors of the app itself are kept", () => assert.ok(lock.errors.some((e) => /broken on purpose/.test(e)), JSON.stringify(lock.errors)));
