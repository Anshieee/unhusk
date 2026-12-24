import fs from "node:fs";
import path from "node:path";
import { loadPlan, slug } from "./plan.js";
import { findElectron, runApp } from "./record.js";
import { Problem, bold, writeJson } from "./util.js";

const name = (e) => [...slug([e.id, e.label, e.tag].find((s) => /[\p{L}\p{N}]/u.test(s)))].slice(0, 32).join("");

/** Opens the app once, hidden, and writes down what can be clicked. */
export async function init(dir, app, force, log) {
  const file = path.join(dir, "unhusk.json");
  if (fs.existsSync(file) && !force) throw new Problem(`${file} is already there. Use --force to write it again.`);
  if (!fs.existsSync(path.join(app, "package.json"))) throw new Problem(`${app} has no package.json`);
  findElectron({ app, dir });
  const rel = path.relative(dir, app).split(path.sep).join("/") || ".";
  const port = rel === "." ? "port/target" : "target";
  const plan = { app: rel, window: { width: 800, height: 600, scale: 2 }, port: { check: `${port}/debug/my-port`, release: `${port}/release/my-port` }, targets: {}, flows: { open: [] } };
  writeJson(file, plan);
  let seen;
  try {
    seen = await runApp(loadPlan(file), { list: true });
  } catch (e) {
    throw new Problem(`unhusk.json was written, but the app did not open: ${e.message}\nIf its window cannot be reached this way, set "page" in unhusk.json to the window's HTML file. It is then recorded without the main process.`);
  }
  const [w, h] = seen.size[0];
  if (w && h) Object.assign(plan.window, { width: w, height: h });
  let field, first;
  for (const e of seen.done) {
    let n = name(e);
    for (let i = 2; plan.targets[n]; i++) n = `${name(e)}-${i}`;
    plan.targets[n] = e.path;
    first ??= n;
    if (e.types) field ??= n;
  }
  writeJson(file, plan);
  log(`Wrote ${bold("unhusk.json")}: a ${plan.window.width}×${plan.window.height} window with ${seen.done.length} things to click or type in.`);
  const flow = field ? `"add an item": ["click ${field}", "type Buy milk", "press Enter", "wait 1s"]` : `"press a button": ["click ${first ?? "NAME"}", "wait 1s"]`;
  log(`Now write the flows that matter, for example:\n\n  ${flow}\n\nThen run: unhusk record`);
}
