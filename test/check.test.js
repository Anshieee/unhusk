// The checker's own exam: every planted fault must be caught, and a faithful port must pass.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { accept, check, lastCheck } from "../src/check.js";
import { measure } from "../src/measure.js";
import { loadPlan, planKey } from "../src/plan.js";
import { look } from "../src/port.js";
import { openRecording, version } from "../src/record.js";
import { report } from "../src/report.js";
import { sha256 } from "../src/util.js";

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
  const plan = () => loadPlan(file), lock = path.join(dir, "recording/lock.json");
  const put = (f, what = "1") => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), what));
  /** Makes the recording fit the app as it is now, as if it was recorded again. */
  const keep = () => fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, "utf8")), app: version(plan()), plan: sha256(planKey(plan())) }));
  return { dir, edit, plan, put, keep };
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

for (const fault of ["missing button", "wrong colour", "moved 4 pt", "missing title", "missing border", "wrong word", "swapped values", "hidden text only", "does not react", "a caret as large as the window", "carets all over a button"])
  test(`caught: ${fault}`, async () => {
    const r = await run(project(), fault);
    assert.equal(r.verdict, "different");
    if (fault !== "does not react") assert.equal(r.looks.filter((l) => l.state === "same").length, 0);
  });

test("the port's blinking caret is left out", async () => assert.equal((await run(project(), "a caret")).verdict, "same"));

test("the command says by its exit code whether something differs, and names what it never looks at", async () => {
  const p = project();
  for (const [fault, code, says] of [["none", 0, /No unexpected difference, 10 the same/], ["wrong word", 1, /10 different, 0 the same/]]) {
    p.edit((x) => (x.port.args = ["--fault", fault]));
    const c = spawn(process.execPath, [path.join(root, "bin/unhusk.js"), "check", "-C", p.dir]), closed = once(c, "close");
    const said = (await c.stdout.toArray()).join("");
    assert.equal((await closed)[0], code);
    assert.match(said, says);
    assert.match(said, /\nNever checked by unhusk: the tray icon, .*; screens that no flow opened\.\n/);
  }
});

test("a port that crashes is an error, not a pass", async () => {
  await assert.rejects(run(project(), "crash"), /did not draw/);
});

test("a port that does not end is stopped", async () => {
  const p = project(), dir = path.join(p.dir, "write-two-notes");
  fs.mkdirSync(dir);
  p.edit((x) => (x.port.args = ["--fault", "hangs"]));
  await assert.rejects(look(p.plan(), p.plan().flows[0], 0, dir, undefined, 1500), /did not end within 1\.5 s at "write two notes" look 0/);
});

test("a port that draws and then fails is an error too", async () => {
  await assert.rejects(run(project(), "fails after drawing"), /exit code 1[^]*panicked at the end/);
});

test("what the port wrote and nobody can read is an error, and no difference", async () => {
  for (const fault of ["empty tree", "half a tree", "half a picture"]) await assert.rejects(run(project(), fault), /^Error: what the port wrote for ".*" look \d cannot be read/);
});

test("every look is a first launch: what the port saves is gone", async () => {
  assert.equal((await run(project(), "remembers")).verdict, "same");
});

test("an old result is not reported once something changed or failed", async () => {
  const p = project();
  await run(p);
  lastCheck(p.plan());
  p.edit((x) => (x.port.args = ["--fault", "missing button"]));
  assert.throws(() => report(p.plan()), /the port, or what unhusk\.json says about it, changed/);
  await assert.rejects(run(p, "crash"));
  assert.throws(() => report(p.plan()), /did not finish/);
  // Nor does the page stay behind when the check does not even start.
  await run(p);
  const page = report(p.plan());
  fs.appendFileSync(path.join(p.dir, "electron/index.html"), " ");
  await assert.rejects(run(p), /Electron app changed/);
  assert.ok(!fs.existsSync(page));
});

test("one other byte in the port, or another name in it, ends the result", async () => {
  const p = project(), port = path.join(p.dir, "port.mjs"), code = `#!/usr/bin/env node\nawait import(${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "fixtures/port.js")).href)}); //`;
  // Neither byte is text, so read as text they would be the same.
  const build = (byte) => fs.writeFileSync(port, Buffer.concat([Buffer.from(code), Buffer.from([byte])]), { mode: 0o755 });
  build(0x80);
  p.edit((x) => (x.port.check = port));
  await run(p);
  build(0x81);
  assert.throws(() => lastCheck(p.plan()), /changed since the last check/);
  build(0x80);
  lastCheck(p.plan());
  p.edit((x) => (x.targets.add = { electron: x.targets.add, port: "add button" }));
  assert.throws(() => lastCheck(p.plan()), /changed since the last check/);
});

test("a port that is built again while it is checked gives no result", async () => {
  const p = project(), port = path.join(p.dir, "port.mjs");
  // As a compiler does it: the new file takes the place of the old one, which may still be running.
  fs.writeFileSync(port, `#!/usr/bin/env node
import fs from "node:fs";
const old = import.meta.filename, fresh = old + process.pid;
fs.writeFileSync(fresh, fs.readFileSync(old, "utf8") + "//\\n", { mode: 0o755 });
fs.renameSync(fresh, old);
await import(${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "fixtures/port.js")).href)});
`, { mode: 0o755 });
  p.edit((x) => (x.port.check = port));
  await assert.rejects(run(p), /the port changed while it was checked/);
  assert.throws(() => report(p.plan()), /did not finish/);
});

test("a result ends with the limits, the acceptances and the port it was made with", async () => {
  const p = project();
  p.edit((x) => (x.limits = { pixels: 100, block: 100, line: 1000, spot: 1000 }));
  await run(p, "missing button");
  p.edit((x) => delete x.limits);
  assert.throws(() => report(p.plan()), /the limits changed/);
  await run(p, "wrong colour");
  // Each acceptance starts from the same check, so one must not end it for the next.
  for (const id of ["help/0", "help/1"]) accept(p.plan(), id, "The new brand colour.");
  await run(p, "wrong colour");
  report(p.plan());
  const file = path.join(p.dir, "accepted.json"), kept = JSON.parse(fs.readFileSync(file, "utf8"));
  delete kept["help/1"];
  fs.writeFileSync(file, JSON.stringify(kept));
  assert.throws(() => report(p.plan()), /"help\/1" is no longer accepted/);
  p.edit((x) => delete x.port);
  assert.throws(() => report(p.plan()), /needs "port"/);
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
  // Nor does a port that shares the folder change the app.
  for (const f of ["Cargo.toml", "Cargo.lock", "src/main.rs", ".DS_Store", "recording/Thumbs.db"]) fs.mkdirSync(path.dirname(path.join(p.dir, f)), { recursive: true }), fs.writeFileSync(path.join(p.dir, f), "");
  assert.equal((await run(p)).verdict, "same");
  fs.mkdirSync(path.join(p.dir, "out"));
  fs.writeFileSync(path.join(p.dir, "out/bundle.js"), "");
  await assert.rejects(run(p), /Electron app changed/);
});

test("an acceptance needs a reason and ends when the difference changes", async () => {
  const p = project();
  fs.writeFileSync(path.join(p.dir, "accepted.json"), "null");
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

test("a file next to the port's program is not the program", { skip: process.platform === "win32" }, async () => {
  // Cargo writes such a file for every program. With or without the right to run it, it is none.
  const p = project(), file = path.join(p.dir, "port.d");
  fs.writeFileSync(file, "port: src/main.rs");
  p.edit((x) => (x.port.check = "port.d"));
  for (const mode of [0o644, 0o755]) {
    fs.chmodSync(file, mode);
    if (mode === 0o644 || process.platform === "darwin") await assert.rejects(run(p), /port\.d is not a program that can be started here/);
  }
});

test("a port that does not draw at the scale it was asked for is told so", async () => {
  const p = project(), r = await run(p, "ignores --scale");
  assert.equal(r.verdict, "different");
  assert.ok(r.looks.every((l) => l.state === "different"));
  assert.throws(() => accept(p.plan(), "help/0", "x"), /"help\/0" cannot be accepted: the port drew 360×420 pixels\. With --size 360x420 --scale 2 it has to draw 720×840/);
  assert.match(fs.readFileSync(report(p.plan()), "utf8"), /"size":\[\[720,840\],\[360,420\]\]/);
});

test("an edited recording, a changed plan and a changed app are refused, and what another unhusk recorded", async () => {
  let p = project();
  fs.writeFileSync(path.join(p.dir, "recording/lock.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(p.dir, "recording/lock.json"), "utf8")), version: 1 }));
  await assert.rejects(run(p), /made by another version of unhusk\. Run: npx unhusk record/);
  p = project();
  fs.appendFileSync(path.join(p.dir, "recording/help/seen.json"), " ");
  await assert.rejects(run(p), /changed by hand: help\/seen\.json/);
  p = project();
  p.edit((x) => (x.flows.help = ["wait 1s"]));
  await assert.rejects(run(p), /unhusk\.json changed/);
  p = project();
  fs.appendFileSync(path.join(p.dir, "electron/index.html"), "<!-- -->");
  await assert.rejects(run(p), /Electron app changed/);
});

test("without the app nobody can tell whether it changed, and that is said", async () => {
  const p = project(), says = () => fs.readFileSync(report(p.plan()), "utf8");
  assert.equal((await run(p)).missing, null);
  assert.doesNotMatch(says(), /may have changed/);
  fs.rmSync(path.join(p.dir, "electron"), { recursive: true });
  assert.equal((await run(p)).missing, "electron");
  assert.match(says(), /The app was not in <code>electron<\/code> when this was checked, so it may have changed since/);
});

test("the port's project may lie around the app", () => {
  const p = project();
  fs.writeFileSync(path.join(p.dir, "Cargo.toml"), "");
  p.edit((x) => (x.port.check = "target/debug/port"));
  openRecording(p.plan());
  fs.appendFileSync(path.join(p.dir, "electron/index.html"), " ");
  assert.throws(() => openRecording(p.plan()), /Electron app changed/);
});

/** Which of these files are not the app's: a change in one goes unnoticed. */
const unnoticed = (p, files) => files.filter((f) => {
  p.keep();
  fs.appendFileSync(path.join(p.dir, f), "2");
  try {
    return openRecording(p.plan());
  } catch (e) {
    assert.match(e.message, /Electron app changed/);
  }
});

test("a change of the app is noticed wherever it keeps its files", { skip: process.platform === "win32" }, () => {
  const p = project();
  // A folder that is only called "target", links, and a page from elsewhere.
  for (const f of ["electron/target/a.js", "shared/b.js", "electron/native/Cargo.toml", "electron/native/target/built", "elsewhere.js", "dist/index.html", "dist/c.js"]) p.put(f);
  for (const [name, to] of [["shared", "../shared"], ["b.js", "../shared/b.js"], ["up", ".."], ["round", "."], ["nowhere", "../gone"]]) fs.symlinkSync(to, path.join(p.dir, "electron", name));
  p.edit((x) => (x.page = "dist/index.html"));
  // Neither what Cargo builds is the app's, nor all that lies around it because a link leads there.
  const others = ["electron/native/target/built", "elsewhere.js"];
  assert.deepEqual(unnoticed(p, ["electron/index.html", "electron/target/a.js", "shared/b.js", "dist/index.html", "dist/c.js", ...others]), others);
});

test("a page next to unhusk.json comes with what lies around it, except for the port and what unhusk writes", () => {
  const p = project(), others = ["port/src/main.rs", "port/assets/logo.svg", "accepted/a.png", "results/check.json"];
  for (const f of ["page.html", "page.css", "port/Cargo.toml", ...others]) p.put(f);
  p.edit((x) => ((x.page = "page.html"), (x.port.check = "port/target/debug/port")));
  assert.deepEqual(unnoticed(p, ["page.html", "page.css", ...others]), others);
  // The port may be the whole folder.
  p.put("Cargo.toml");
  p.put("src/main.rs");
  p.edit((x) => (x.port.check = "target/debug/port"));
  assert.deepEqual(unnoticed(p, ["page.css", "src/main.rs", "Cargo.lock"]), ["src/main.rs", "Cargo.lock"]);
});

test("the weight in the report is that of the port as it is now", async () => {
  const p = project(), build = (n) => fs.writeFileSync(path.join(p.dir, "release"), Buffer.alloc(n));
  fs.mkdirSync(path.join(p.dir, "runtime"));
  fs.writeFileSync(path.join(p.dir, "runtime/electron"), "");
  p.edit((x) => ((x.electron = "runtime/electron"), (x.port.release = "release")));
  build(3e6);
  await run(p);
  await measure(p.plan(), { sizeOnly: true }, () => {});
  assert.match(fs.readFileSync(report(p.plan()), "utf8"), /Size on disk<\/th><td>0\.0 MB<\/td><td>3\.0 MB<\/td><td>\d+\.\d× more<\/td>/);
  build(4e6);
  const html = fs.readFileSync(report(p.plan()), "utf8");
  assert.match(html, /built again after it was measured/);
  assert.doesNotMatch(html, /Size on disk/);
});

test("a recording at scale 1 lets more pass, and that is said", async () => {
  const p = project();
  p.edit((x) => (x.window.scale = 1));
  p.keep();
  assert.deepEqual((await run(p)).loosened, ["scale"]);
  const html = fs.readFileSync(report(p.plan()), "utf8");
  assert.match(html, /<strong>At scale 1 a shift of a full point passes\.<\/strong>/);
  assert.doesNotMatch(html, /limits were loosened/);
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
