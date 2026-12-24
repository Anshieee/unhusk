import fs from "node:fs";
import path from "node:path";
import { loadPlan } from "./plan.js";
import { runApp } from "./record.js";
import { Problem, bold, dim, writeJson } from "./util.js";

const name = (e) => (e.id || e.label || e.tag).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || e.tag;

/** Opens the app once, hidden, and writes down what can be clicked. */
export async function init(dir, app, force, log) {
  const file = path.join(dir, "unhusk.json");
  if (fs.existsSync(file) && !force) throw new Problem(`${file} is already there. Use --force to write it again.`);
  if (!fs.existsSync(path.join(app, "package.json"))) throw new Problem(`${app} has no package.json`);
  const rel = path.relative(dir, app).split(path.sep).join("/") || ".";
  const plan = { app: rel, window: { width: 800, height: 600, scale: 2 }, port: { check: "target/debug/my-port", release: "target/release/my-port" }, targets: {}, flows: { open: [] } };
  writeJson(file, plan);
  let seen;
  try {
    seen = await runApp(loadPlan(file), { list: true });
  } catch (e) {
    log(`Wrote ${bold("unhusk.json")}, but the app did not open: ${e.message}`);
    log(dim('Set "page" to an HTML file to record it without the main process, or see the docs.'));
    return;
  }
  const [w, h] = seen.size[0];
  if (w && h) Object.assign(plan.window, { width: w, height: h });
  for (const e of seen.done) {
    let n = name(e);
    for (let i = 2; plan.targets[n]; i++) n = `${name(e)}-${i}`;
    plan.targets[n] = e.path;
  }
  writeJson(file, plan);
  log(`Wrote ${bold("unhusk.json")}: a ${plan.window.width}×${plan.window.height} window with ${seen.done.length} things to click or type in.`);
  log(`Now write the flows that matter, for example:\n\n  "add an item": ["click ${Object.keys(plan.targets)[0] ?? "NAME"}", "type Buy milk", "press Enter", "wait 1s"]\n\nThen run: unhusk record`);
}
