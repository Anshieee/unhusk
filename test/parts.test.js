import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { packages, size } from "../src/measure.js";
import { comparePixels, compareText } from "../src/diff.js";
import { LIMITS, loadPlan, parseStep, slug } from "../src/plan.js";
import { decode, encode } from "../src/png.js";
import { script, visible } from "../src/port.js";
import { printScan, scan } from "../src/scan.js";
import { pool } from "../src/util.js";

const canvas = (w, h, rgb = [255, 255, 255]) => {
  const data = Buffer.alloc(w * h * 4, 255);
  for (let i = 0; i < data.length; i += 4) data.set(rgb, i);
  return { width: w, height: h, data };
};
/** Pixels for which `inside(x, y)` says yes. */
const draw = (img, inside, rgb) => {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (inside(x, y)) img.data.set(rgb, (y * img.width + x) * 4);
  return img;
};
const fails = (px) => px.pixels > LIMITS.pixels || px.block > LIMITS.block || px.line >= LIMITS.line || px.spot >= LIMITS.spot;
const rect = (img, x, y, w, h, rgb) => {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) img.data.set(rgb, (j * img.width + i) * 4);
  return img;
};

test("steps", () => {
  assert.deepEqual(parseStep("click start"), { raw: "click start", do: "click", target: "start", ms: 630 });
  assert.equal(parseStep("type two  words ").text, "two  words ");
  assert.equal(parseStep("wait 1.5m").ms, 90000);
  assert.equal(parseStep("press Enter").key, "Enter");
  for (const bad of ["clik start", "click", "wait 5", "wait soon", "press", 4]) assert.throws(() => parseStep(bad), /step/);
  for (const bad of ["press Ctrl+S", "press F5"]) assert.throws(() => parseStep(bad), /not supported yet/);
  assert.equal(slug("Resume at 24:05!"), "resume-at-24-05");
  assert.deepEqual(["Ürün ekle", "データを 追加", "!?", "İLERİ"].map(slug), ["ürün-ekle", "データを-追加", "flow", "ileri"]);
  // No system takes a name of more than 255 bytes, and a letter can need four.
  assert.equal(slug("ü".repeat(300)), "ü".repeat(60));
});

test("a plan with a mistake says which", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
  const file = path.join(dir, "unhusk.json");
  const load = (p) => (fs.writeFileSync(file, typeof p === "string" ? p : JSON.stringify(p)), loadPlan(file));
  assert.throws(() => load("{"), /not valid JSON/);
  assert.throws(() => load({ flows: { a: [] } }), /needs "app"/);
  assert.throws(() => load({ app: "." }), /no "flows"/);
  assert.throws(() => loadPlan(path.join(dir, "gone/unhusk.json")), /there is no .*gone.unhusk\.json\. Run: npx unhusk init/);
  assert.throws(() => load({ app: ".", flows: { a: ["click x"] } }), /"x", which is not in "targets"/);
  assert.throws(() => load({ app: ".", flows: { "a b": [], "a-b": [] } }), /"a b" and "a-b" would both be kept in the folder "a-b"/);
  const ok = { app: ".", flows: { a: [] } };
  assert.throws(() => load({ ...ok, limit: {} }), /"limit", which unhusk does not know/);
  assert.throws(() => load({ ...ok, limits: { pixels: "1" } }), /must be a number/);
  assert.throws(() => load({ ...ok, limits: { block: 101 } }), /between 0 and 100/);
  assert.throws(() => load({ ...ok, flows: [["click x"]] }), /"flows" in unhusk.json must be an object/);
  assert.throws(() => load({ ...ok, targets: { x: { electron: ".x", key: "y" } } }), /target "x" has "key", which unhusk does not know/);
  assert.throws(() => load({ ...ok, targets: { x: { port: "y" } } }), /needs a CSS selector/);
  for (const args of ["--dark", [1]]) assert.throws(() => load({ ...ok, port: { args } }), /must be a list of texts/);
  assert.throws(() => load({ ...ok, window: { scale: 1.5 } }), /scale must be 1, 2 or 3/);
  const p = load({ app: "app", targets: { go: "#go", x: { electron: ".x", port: "y" } }, flows: { a: ["click go"] } });
  assert.equal(p.targets.go.port, "go");
  assert.equal(p.targets.x.port, "y");
  assert.equal(p.app, path.join(dir, "app"));
  fs.rmSync(dir, { recursive: true });
});

test("png there and back", () => {
  const a = rect(canvas(37, 21, [10, 200, 30]), 3, 4, 9, 8, [255, 0, 128]);
  const b = decode(encode(a));
  assert.deepEqual([b.width, b.height], [37, 21]);
  assert.ok(Buffer.from(b.data).equals(a.data));
  assert.throws(() => decode(Buffer.from("not a png")));
});

test("pixels", () => {
  const page = () => rect(canvas(200, 200), 40, 40, 60, 24, [20, 20, 20]);
  assert.equal(comparePixels(page(), page(), 2).pixels, 0);
  // Half a point off is another engine's rounding. Three points off is a mistake.
  assert.equal(comparePixels(page(), rect(canvas(200, 200), 41, 40, 60, 24, [20, 20, 20]), 2).pixels, 0);
  assert.ok(comparePixels(page(), rect(canvas(200, 200), 46, 40, 60, 24, [20, 20, 20]), 2).block > 15);
  // A small thing missing from a large, empty and otherwise equal screen.
  const big = comparePixels(rect(canvas(1000, 1000), 500, 500, 20, 20, [200, 0, 0]), canvas(1000, 1000), 2);
  assert.ok(big.pixels < 0.1 && big.block > 30);
  assert.deepEqual(comparePixels(canvas(4, 4), canvas(4, 5), 1).size, [[4, 4], [4, 5]]);
});

test("a pattern of other colours is not the same pattern", () => {
  const board = (a, b) => {
    const img = canvas(60, 60, a);
    for (let y = 0; y < 60; y++) for (let x = y % 2; x < 60; x += 2) rect(img, x, y, 1, 1, b);
    return img;
  };
  assert.ok(comparePixels(board([0, 0, 0], [255, 255, 255]), board([255, 0, 0], [0, 255, 255]), 2).pixels > 50);
});

test("thin and faint things count", () => {
  const line = comparePixels(rect(canvas(400, 200), 40, 100, 200, 2, [229, 229, 229]), canvas(400, 200), 2);
  assert.ok(line.block < 15 + 5 && line.line === 100, JSON.stringify(line.line));
  // A disabled look, 24 steps lighter.
  assert.ok(comparePixels(rect(canvas(200, 200), 40, 40, 60, 40, [100, 100, 100]), rect(canvas(200, 200), 40, 40, 60, 40, [124, 124, 124]), 2).block > 90);
});

test("a flat colour may be 8 steps off, whatever the colour", () => {
  for (const rgb of [[128, 128, 128], [37, 99, 235], [220, 38, 38], [22, 163, 74], [34, 34, 60]])
    for (const c of [0, 1, 2]) {
      const off = (n) => rgb.map((v, i) => (i === c ? v + (v > 200 ? -n : n) : v));
      assert.equal(comparePixels(canvas(40, 40, rgb), canvas(40, 40, off(8)), 2).pixels, 0, `${rgb} ${c}`);
      assert.ok(comparePixels(canvas(40, 40, rgb), canvas(40, 40, off(9)), 2).pixels > 50, `${rgb} ${c}`);
    }
});

test("small marks count: a chevron, a dot, a lost round corner", () => {
  const page = () => canvas(200, 200), ink = [60, 60, 60];
  // Two strokes, a point and a half thick, 12 pt wide together.
  const to = (x, y, [x1, y1, x2, y2]) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
    return Math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1));
  };
  const chevron = draw(page(), (x, y) => Math.min(to(x + 0.5, y + 0.5, [84, 92, 96, 104]), to(x + 0.5, y + 0.5, [96, 104, 108, 92])) <= 1.5, ink);
  assert.ok(fails(comparePixels(chevron, page(), 2)));
  assert.ok(fails(comparePixels(draw(page(), (x, y) => Math.hypot(x - 90, y - 90) <= 5, [220, 30, 30]), page(), 2)));
  const box = (r) => draw(page(), (x, y) => x >= 40 && x < 160 && y >= 40 && y < 100 && Math.hypot(Math.max(40 + r - x - 0.5, x + 0.5 - 160 + r, 0), Math.max(40 + r - y - 0.5, y + 0.5 - 100 + r, 0)) <= Math.max(r, 0.8), ink);
  assert.ok(fails(comparePixels(box(16), box(0), 2)));
  assert.ok(!fails(comparePixels(box(16), box(15), 2)));
});

test("a missing check box is caught wherever it stands", () => {
  // Thin lines around nothing: too short to count as a line, too thin for a spot.
  for (let size = 10; size < 16; size++)
    for (let x = 6; x < 18; x++)
      for (let y = 6; y < 18; y++) {
        const box = rect(rect(canvas(54, 54), x, y, size * 2, size * 2, [60, 60, 60]), x + 2, y + 2, size * 2 - 4, size * 2 - 4, [255, 255, 255]);
        const px = comparePixels(box, canvas(54, 54), 2);
        assert.ok(px.block > LIMITS.block, `${size} pt at ${x / 2}, ${y / 2}: ${px.block}%`);
      }
});

test("the worst squares are named by where they are, none over another", () => {
  const px = comparePixels(rect(rect(canvas(400, 200), 31, 41, 24, 24, [0, 0, 0]), 301, 101, 24, 12, [0, 0, 0]), canvas(400, 200), 2);
  assert.deepEqual(px.blocks[0], { x: 15.5, y: 20.5, share: 100 });
  assert.equal(px.blocks.find((b) => b.x > 100).share, 50);
  for (const [i, a] of px.blocks.entries()) for (const b of px.blocks.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= 12 || Math.abs(a.y - b.y) >= 12);
  // A window smaller than a square is looked at too.
  assert.equal(comparePixels(rect(canvas(20, 20), 0, 0, 20, 20, [0, 0, 0]), canvas(20, 20), 2).block, 69.44);
});

test("size counts every file once and leaves out what is skipped", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
  fs.mkdirSync(path.join(dir, "a/b"), { recursive: true });
  for (const [f, n] of [["one", 1000], ["a/two", 200], ["a/b/three", 30]]) fs.writeFileSync(path.join(dir, f), Buffer.alloc(n));
  assert.equal(size([dir]).bytes, 1230);
  assert.equal(size([path.join(dir, "one")]).bytes, 1000);
  assert.equal(size([dir], (p) => p === path.join(dir, "a/b")).bytes, 1200);
  fs.rmSync(dir, { recursive: true });
});

test("only the packages that ship are weighed, wherever npm put them", { skip: process.platform === "win32" }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"))), at = (...p) => path.join(dir, "node_modules", ...p);
  const put = (folder, p) => (fs.mkdirSync(folder, { recursive: true }), fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify(p)));
  put(dir, { dependencies: { a: "1", electron: "45", gone: "1" }, devDependencies: { vite: "8" } });
  put(at("a"), { dependencies: { b: "1", c: "1" } });
  put(at("a/node_modules/b"), { dependencies: { a: "1" } });
  for (const p of ["b", "vite", "electron"]) put(at(p), {});
  // pnpm keeps a package elsewhere and links to it.
  put(at(".pnpm/c/node_modules/c"), { optionalDependencies: { d: "1" } });
  put(at(".pnpm/c/node_modules/d"), {});
  fs.symlinkSync(".pnpm/c/node_modules/c", at("c"));
  assert.deepEqual(packages(dir).sort(), [at(".pnpm/c/node_modules/c"), at(".pnpm/c/node_modules/d"), at("a"), at("a/node_modules/b")]);
  fs.rmSync(dir, { recursive: true });
});

test("words have to be in the same place and order", () => {
  const same = { missing: [], extra: [] }, t = (text, ...rect) => ({ text, rect });
  // The rows touch, and the port's boxes are wider and taller than the letters in them.
  const list = (a, b) => [t("Apples", 0, 0, 80, 20), t(a, 80, 0, 40, 20), t("Pears", 0, 20, 80, 20), t(b, 80, 20, 40, 20)];
  const drawn = [t("Apples", 0, 2, 40, 17), t("3", 92, 2, 8, 17), t("Pears", 0, 22, 40, 17), t("5", 92, 22, 8, 17)];
  assert.deepEqual(compareText(drawn, list("3", "5")), same);
  assert.deepEqual(compareText(drawn, list("5", "3")), { missing: ["3", "5"], extra: ["5", "3"] });
  assert.deepEqual(compareText([t("3 of 5", 0, 0, 40, 17)], [t("5 of 3", 0, 0, 90, 20)]), { missing: ["3 of 5"], extra: ["5 of 3"] });
  // React writes "{done} of {all}" as three texts.
  const three = [t("3", 0, 0, 8, 17), t("of", 10, 0, 15, 17), t("5", 28, 0, 8, 17)];
  assert.deepEqual(compareText(three, [t("3 of 5", 0, 0, 90, 20)]), same);
  assert.deepEqual(compareText(three, [t("5 of 3", 0, 0, 90, 20)]), { missing: ["3 of 5"], extra: ["5 of 3"] });
  const clock = [t("24", 0, 0, 20, 17), t(":", 20, 0, 5, 17), t("59", 25, 0, 20, 17)];
  assert.deepEqual(compareText(clock, [t("24:59", 0, 0, 90, 20)]), same);
  assert.deepEqual(compareText([t("24:59", 0, 0, 90, 20)], clock), same);
  assert.deepEqual(compareText(clock, [t("59:24", 0, 0, 90, 20)]).extra, ["59:24"]);
  assert.deepEqual(compareText([t("Buy milk", 0, 0, 64, 17), t("1 left", 80, 0, 48, 17)], [t("Buy", 0, 0, 24, 17), t("milk", 32, 0, 32, 17), t("1", 80, 0, 8, 17), t("left", 96, 0, 32, 17)]), same);
  assert.deepEqual(compareText([t("a", 0, 0, 8, 17), t("a", 0, 20, 8, 17)], [t("a", 0, 0, 8, 17), t("b", 0, 20, 8, 17)]), { missing: ["a"], extra: ["b"] });
  // One paragraph, or one text per line of it.
  assert.deepEqual(compareText([t("one two three four", 0, 0, 80, 34)], [t("one two", 0, 0, 80, 17), t("three four", 0, 17, 80, 17)]), same);
});

/** One line of text in pieces, each with its box. A letter is 8 points wide. */
const line = (y, ...pieces) => {
  let x = 0;
  return pieces.map((p) => {
    const text = p.trim(), rect = [x + p.indexOf(text) * 8, y, text.length * 8, 17];
    x += p.length * 8;
    return { text, rect };
  });
};
const reads = (a, b, same = true) => [[a, b], [b, a]].forEach(([p, q]) => {
  const { missing, extra } = compareText(p, structuredClone(q));
  assert.equal(!missing.length && !extra.length, same, JSON.stringify({ p: p.map((t) => t.text), q: q.map((t) => t.text), missing, extra }));
});

test("a line reads the same however each side cuts it into pieces", () => {
  // Words that come twice, a full stop of its own, and cuts at different places, also inside a word.
  for (const [a, b] of [
    [["Press ", "Enter", " to save or ", "Esc", " to go back to the list."], ["Press Enter to save or Esc to go back to the list."]],
    [["Your trial ends in ", "3 days", ". After 3 days you pay."], ["Your trial ends in 3 days. After 3 days you pay."]],
    [["3 /", " 5"], ["3", " / 5"]],
    [["12:", "12 12:12"], ["12:12 1", "2:12"]],
  ]) for (const [p, q] of [[a, b], [a, a], [b, b]]) reads(line(0, ...p), line(0, ...q));
  // The box of a text that goes on in the next line begins at the left, like the line below it.
  const wrapped = [...line(0, "Press ", "Enter", " to save or "), { text: "Esc", rect: [0, 17, 24, 17] }, { text: "to go back to the list, or to the first one", rect: [0, 17, 200, 34] }];
  reads(wrapped, wrapped);
  reads(wrapped, [{ text: "Press Enter to save or Esc to go back to the list, or to the first one", rect: [0, 0, 200, 51] }]);
  // The same letters in another order are another text.
  reads(line(0, "+1 555 0100"), line(0, "+1 0", "1", "00 5", "55"), false);
  reads(line(0, "3", " of ", "5"), line(0, "5", " of ", "3"), false);
});

test("a space that is missing or in another place is a difference", () => {
  for (const [p, q] of [["12 5", "1 25"], ["10 000", "100 00"], ["Now here", "Nowhere"], ["5 items left", "5items left"]]) reads(line(0, p), line(0, q), false);
  // Where a text ends there may be one, which nobody can tell from its letters.
  reads(line(0, "5", " items left"), line(0, "5 items left"));
  reads(line(0, "5", "items left"), line(0, "5items ", "left"));
});

test("where a line runs from right to left, its pieces may stand so", () => {
  const pieces = (more) => ["3", "/", "5"].map((text, i) => ({ text, rect: [32 - i * 16, 0, 8, 17], ...more })), word = { text: "נבחרו", rect: [0, 40, 40, 17] };
  reads(pieces({ rtl: true }), line(0, "3 / 5"));
  reads([...pieces(), { text: "נבחרו", rect: [40, 0, 40, 17] }], line(0, "3 / 5 נבחרו"));
  reads(pieces(), line(0, "3 / 5"), false);
  // One such word elsewhere on the screen, as in a list of languages, says nothing about this line.
  reads([...pieces(), word], [...line(0, "3 / 5"), word], false);
  reads([...pieces(), word], [{ text: "3 / 5", rect: [0, 0, 90, 20] }, word], false);
});

test("characters that take no room do not count", () => {
  for (const [a, b] of [["foo/\u200Bbar", "foo/bar"], ["Kranken\u00ADhaus", "Krankenhaus"], ["\u2068Ada\u2069 left", "Ada left"], ["\u2714\uFE0E Done", "\u2714 Done"]]) reads(line(0, a), line(0, b));
});

test("the port gets the same moments as the original", () => {
  const steps = ["click go", "wait 5s", "type hi", "press Enter", "hover go", "press x"].map(parseStep);
  const { events, looks } = script(steps, { go: { port: "run" } });
  assert.deepEqual(events.map((e) => [e.t, e.type]), [[0, "click"], [5.63, "type"], [6.26, "key"], [6.89, "move"], [7.52, "type"]]);
  assert.equal(events[0].key, "run");
  assert.deepEqual(looks, [0.04, 0.67, 5.67, 6.3, 6.93, 7.56, 8.19]);
});

test("only what is on screen counts as text", () => {
  const e = (text, rect, more) => ({ text, rect, ...more });
  const seen = visible({ viewport: [100, 100], elements: [e("in", [0, 0, 9, 9]), e("off", [200, 0, 9, 9]), e("clear", [0, 0, 9, 9], { opacity: 0 }), e("flat", [0, 0, 9, 0]), e("\uE073", [0, 0, 9, 9]), { value: "typed", rect: [0, 0, 9, 9] }] });
  assert.deepEqual(seen.map((x) => x.text), ["in", "typed"]);
  // A list cuts its rows. One that only starts with the same name is not inside it.
  const row = (text, y, path = `#0/list/${text}`) => ({ path, text, rect: [0, y, 50, 20] });
  const cut = visible({ viewport: [100, 100], elements: [{ path: "#0/list", clips: true, rect: [0, 0, 50, 30] }, row("a", 0), row("b", 20), row("c", 40), row("d", 40, "#0/listed")] });
  assert.deepEqual(cut.map((x) => x.text), ["a", "b", "d"]);
});

test("one failed job stops the others, which are waited for", { timeout: 5000 }, async () => {
  const log = [];
  await assert.rejects(pool([1, 2, 3], 2, async (n, _i, signal) => {
    log.push(`${n} starts`);
    if (n === 1) throw new Error("the first");
    await new Promise((r) => signal.addEventListener("abort", () => setTimeout(r, 20)));
    log.push(`${n} is over`);
    throw new Error("the second");
  }), /the first/);
  assert.deepEqual(log, ["1 starts", "2 starts", "2 is over"]);
});

test("scan finds what an app uses", () => {
  const r = scan(path.join(import.meta.dirname, "../examples/notes/electron"));
  const names = JSON.stringify(r);
  for (const n of ["BrowserWindow", "Notification", "shell"]) assert.ok(names.includes(n), n);
  assert.deepEqual(r.channels.map((c) => [c.name, c.main.length, c.page.length]), [["notes:help", 1, 1], ["notes:read", 1, 1], ["notes:write", 1, 1]]);
  assert.doesNotMatch(printScan(r), /\*/);
});

test("scan finds messages that go by another name than ipcMain and ipcRenderer", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
  for (const [f, code] of Object.entries({
    "package.json": "{}",
    "main.js": 'const { ipcMain: ipc } = require("electron");\nipc.on("quit", stop);\nipc.handle("read", read);\nipc.handle("idle", wait);',
    "bridge.js": 'const ipc = require("electron").ipcRenderer;\nipc.on("told", show);',
    "page.js": '// ipc.send("idle")\nipc.send("quit");\nbus.send("elsewhere");',
    "view.ts": 'const text = await window.api.invoke<string>("read");',
  })) fs.writeFileSync(path.join(dir, f), code);
  const r = scan(dir), at = (list) => list.map((c) => `${c.how} ${c.at}`).join();
  assert.deepEqual(r.channels.map((c) => [c.name, at(c.main), at(c.page)]), [["idle", "handle main.js:4", ""], ["quit", "on main.js:2", "send page.js:2"], ["read", "handle main.js:3", "invoke view.ts:1"], ["told", "", "on bridge.js:2"]]);
  assert.match(printScan(r), /idle .*no call found that names it\n[^]*told .*no handler found/);
  fs.rmSync(dir, { recursive: true });
});

test("scan reads built files when an app has no others, and else says which it left out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-")), put = (f, code) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), code));
  // As in a folder that is made for the installer: the app is in there built, next to a script or two.
  put("package.json", '{ "main": "dist/main/main.js" }');
  put("notarize.js", "exit()");
  put("dist/main/main.js", `const { Tray } = require("electron");\nipcMain.handle("open", () => new Tray());${" ".repeat(3e6)}`);
  put("coverage/lcov.js", "ipcMain.handle('no')");
  let r = scan(dir);
  assert.deepEqual([r.items.map((i) => i.name), r.channels.map((c) => c.name), r.files, r.unread], [["Tray"], ["open"], 2, []]);
  assert.doesNotMatch(printScan(r), /Not read/);
  put("src/main.ts", 'import { shell } from "electron";\nshell.beep();');
  put("packages/ui/build/index.js", "draw()");
  r = scan(dir);
  assert.deepEqual([r.items.map((i) => i.name), r.channels, r.files, r.unread], [["shell"], [], 2, ["dist", "packages/ui/build"]]);
  assert.match(printScan(r), /\nNot read, because built files usually lie there: dist\/, packages\/ui\/build\/\n/);
  fs.rmSync(dir, { recursive: true });
});

test("scan tells the answers in Rune's own table from those of unhusk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-test-"));
  fs.writeFileSync(path.join(dir, "package.json"), "{}");
  fs.writeFileSync(path.join(dir, "main.js"), 'const { shell, webUtils } = require("electron");\nipcMain.handle("open", () => shell.beep(webUtils));');
  const r = scan(dir), said = printScan(r);
  assert.deepEqual(r.items.map((i) => [i.name, i.ours]), [["shell", undefined], ["webUtils", true]]);
  // Rune's table has a row for printing from it, and none that says what becomes of the rest.
  fs.writeFileSync(path.join(dir, "main.js"), 'const { webContents } = require("electron");\nwebContents.getAllWebContents();');
  assert.match(printScan(scan(dir)), /webContents\*  /);
  assert.match(said, /shell  .*\n  webUtils\*  [^]*\n1 message between page and main process[^]*except those marked \*/);
  fs.rmSync(dir, { recursive: true });
});
