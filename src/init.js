import fs from "node:fs";
import path from "node:path";
import { asPlan, slug } from "./plan.js";
import { findElectron, ready, runApp } from "./record.js";
import { Problem, bold, plural, readJson, writeJson, yellow } from "./util.js";

const name = (e) => [...slug([e.id, e.label, e.tag].find((s) => /[\p{L}\p{N}]/u.test(s)))].slice(0, 32).join("");

/**
 * Opens the app once, hidden, and writes down its window's size and what can be clicked in it. What
 * a person wrote into unhusk.json stays: some apps open only once "electron", "page" or
 * "window.match" is set there.
 */
export async function init(dir, app, force, log) {
  const file = path.join(dir, "unhusk.json"), there = fs.existsSync(file), old = there ? readJson(file) : {};
  if (Object.values(old?.flows ?? {}).some((f) => f?.length) && !force) throw new Problem(`${file} is already there. With --force, unhusk looks at the app again. It keeps what you wrote, except the window's size.`);
  const rel = path.relative(dir, app).split(path.sep).join("/") || ".";
  const port = rel === "." ? "port/target" : "target";
  const plan = { app: rel, window: {}, port: { check: `${port}/debug/my-port`, release: `${port}/release/my-port` }, targets: {}, flows: { open: [] }, ...old };
  Object.assign(plan, { app: rel, window: { width: 800, height: 600, scale: 2, ...plan.window } });
  const whole = asPlan(plan, file);
  ready(whole);
  findElectron(whole);
  let seen;
  try {
    seen = await runApp(whole, { list: true });
  } catch (e) {
    if (!there) writeJson(file, plan);
    throw new Problem(`${there ? "" : "unhusk.json was written, but "}the app did not open: ${e.message}`);
  }
  const [w, h] = seen.size, { width, height } = old.window ?? {};
  if (w && h) Object.assign(plan.window, { width: w, height: h });
  let field, first;
  const known = new Map(Object.entries(plan.targets).map(([n, t]) => [t.electron ?? t, n]));
  for (const e of seen.done) {
    let n = known.get(e.path) ?? name(e);
    if (!known.has(e.path)) {
      for (let i = 2; plan.targets[n]; i++) n = `${name(e)}-${i}`;
      plan.targets[n] = e.path;
    }
    first ??= n;
    if (e.types) field ??= n;
  }
  writeJson(file, plan);
  const other = width && height && (width !== plan.window.width || height !== plan.window.height);
  log(`Wrote ${bold("unhusk.json")}: a window of ${plan.window.width}×${plan.window.height}${other ? `, where it said ${width}×${height} before,` : ""} with ${plural(seen.done.length, "thing")} to click or type in.`);
  if (!seen.done.length) log(yellow(`Nothing in ${seen.address} can be clicked. If that is not the main window, set "window": { "match": … } in unhusk.json to a part of the main window's address, and run init again.`));
  if (Object.values(plan.flows).some((f) => f.length)) return;
  const flow = field ? `"add an item": ["click ${field}", "type Buy milk", "press Enter", "wait 1s"]` : `"press a button": ["click ${first ?? "NAME"}", "wait 1s"]`;
  log(`Now write the flows that matter, for example:\n\n  ${flow}\n\nThen run: npx unhusk record`);
}
