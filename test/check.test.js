// The checker's own exam: every planted fault must be caught, and a faithful port must pass.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { accept, check, lastCheck } from "../src/check.js";
import { loadPlan } from "../src/plan.js";
import { report } from "../src/report.js";

const root = path.join(import.meta.dirname, "..");
const made = [];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
  made.push(dir);
  const from = path.join(root, "examples/notes");
  for (const f of ["electron", "recording", "unhusk.json"]) fs.cpSync(path.join(from, f), path.join(dir, f), { recursive: true });
  const file = path.join(dir, "unhusk.json");
  const edit = (f) => {
    const p = JSON.parse(fs.readFileSync(file, "utf8"));
    f(p);
    fs.writeFileSync(file, JSON.stringify(p));
  };
  edit((p) => (p.port.check = path.join(import.meta.dirname, "fixtures/port.js")));
  return { dir, edit, plan: () => loadPlan(file) };
}
const run = async (p, fault = "none") => {
  p.edit((x) => (x.port.args = ["--fault", fault]));
  return check(p.plan());
};

describe("check", { concurrency: 4 }, () => {
test("a faithful port passes, and the report says what was not checked", async () => {
  const p = project();
  const r = await run(p);
  assert.equal(r.verdict, "same");
  assert.equal(r.looks.length, 10);
  assert.ok(r.effects.some((e) => e.kind === "open-url"));
  const html = fs.readFileSync(report(p.plan()), "utf8");
  assert.match(html, /All 10 screens match the original/);
  assert.match(html, /The tray icon, menus, shortcuts/);
  assert.match(html, /https:\/\/www\.electronjs\.org/);
});

for (const fault of ["missing button", "wrong colour", "moved 4 pt", "missing title", "missing border", "wrong word", "swapped values", "hidden text only", "does not react"])
  test(`caught: ${fault}`, async () => {
    const r = await run(project(), fault);
    assert.equal(r.verdict, "different");
    if (fault !== "does not react") assert.equal(r.looks.filter((l) => l.state === "same").length, 0);
  });

test("a port that crashes is an error, not a pass", async () => {
  await assert.rejects(run(project(), "crash"), /did not draw/);
});

test("a port that draws and then fails is an error too", async () => {
  await assert.rejects(run(project(), "fails after drawing"), /exit code 1[^]*panicked at the end/);
});

test("every look is a first launch: what the port saves is gone", async () => {
  assert.equal((await run(project(), "remembers")).verdict, "same");
});

test("an old result is not reported once something changed or failed", async () => {
  const p = project();
  await run(p);
  lastCheck(p.plan());
  p.edit((x) => (x.port.args = ["--fault", "missing button"]));
  assert.throws(() => report(p.plan()), /the port changed/);
  await assert.rejects(run(p, "crash"));
  assert.throws(() => report(p.plan()), /did not finish/);
});

test("an acceptance does not cover another mistake in the same place", async () => {
  const p = project();
  await run(p, "wrong colour");
  accept(p.plan(), "help/0", "The new brand colour.");
  assert.equal((await run(p, "wrong colour again")).looks.find((x) => x.id === "help/0").state, "different");
});

test("the plan may live inside the app's own folder", async () => {
  const p = project();
  for (const f of fs.readdirSync(path.join(p.dir, "electron"))) fs.cpSync(path.join(p.dir, "electron", f), path.join(p.dir, f), { recursive: true });
  fs.rmSync(path.join(p.dir, "electron"), { recursive: true });
  p.edit((x) => (x.app = "."));
  assert.equal((await run(p)).verdict, "same");
  assert.equal((await run(p)).verdict, "same");
  fs.mkdirSync(path.join(p.dir, "out"));
  fs.writeFileSync(path.join(p.dir, "out/bundle.js"), "");
  await assert.rejects(run(p), /Electron app changed/);
});

test("an acceptance needs a reason and ends when the difference changes", async () => {
  const p = project();
  await run(p, "wrong colour");
  assert.throws(() => accept(p.plan(), "help/0", " "), /say why/);
  assert.throws(() => accept(p.plan(), "help/9", "x"), /there is no look/);
  accept(p.plan(), "help/0", "The new brand colour.");
  let l = (await run(p, "wrong colour")).looks.find((x) => x.id === "help/0");
  assert.equal(l.state, "accepted");
  assert.equal(l.reason, "The new brand colour.");
  l = (await run(p, "missing button")).looks.find((x) => x.id === "help/0");
  assert.equal(l.state, "different");
  l = (await run(p)).looks.find((x) => x.id === "help/0");
  assert.equal(l.state, "same");
  assert.throws(() => accept(p.plan(), "help/0", "x"), /nothing to accept/);
});

test("an edited recording, a changed plan and a changed app are refused", async () => {
  let p = project();
  fs.appendFileSync(path.join(p.dir, "recording/help/seen.json"), " ");
  await assert.rejects(run(p), /changed by hand: help\/seen\.json/);
  p = project();
  p.edit((x) => (x.flows.help = ["wait 1s"]));
  await assert.rejects(run(p), /unhusk\.json changed/);
  p = project();
  fs.appendFileSync(path.join(p.dir, "electron/index.html"), "<!-- -->");
  await assert.rejects(run(p), /Electron app changed/);
});

test("looser limits do not need a new recording", async () => {
  const p = project();
  p.edit((x) => (x.limits = { pixels: 100, block: 100, line: 1000, spot: 1000 }));
  const r = await run(p, "missing button");
  assert.equal(r.verdict, "same");
  assert.deepEqual(r.loosened, ["pixels", "block", "line", "spot"]);
  assert.match(fs.readFileSync(report(p.plan()), "utf8"), /limits were loosened/);
  assert.equal((await run(p, "wrong word")).verdict, "different");
});
});
