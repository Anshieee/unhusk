// Drives a Rune app through its own --script, --snap and --tree flags. The app needs no test code.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Problem, homeAt, readJson } from "./util.js";

/** The port draws an action a frame or two after it arrives, so it is looked at a little later. */
const LAG = 0.04;
const KEYS = { Space: " " };

export function script(steps, targets) {
  const events = [], looks = [LAG];
  let t = 0;
  for (const s of steps) {
    const at = Math.round(t * 1000) / 1000;
    const key = s.target && targets[s.target].port;
    if (s.do === "click") events.push({ t: at, type: "click", key, hold: 0.02 });
    else if (s.do === "double-click") events.push({ t: at, type: "double-click", key, hold: 0.02, gap: 0.05 });
    else if (s.do === "hover") events.push({ t: at, type: "move", key });
    else if (s.do === "type") events.push({ t: at, type: "type", text: s.text, every: 0 });
    else if (s.do === "press") events.push(s.key.length === 1 ? { t: at, type: "type", text: s.key } : s.key === "Space" ? { t: at, type: "type", text: KEYS.Space } : { t: at, type: "key", name: s.key });
    t += s.ms / 1000;
    looks.push(Math.round((t + LAG) * 1000) / 1000);
  }
  return { events, looks };
}

export function visible(tree) {
  const [W, H] = tree.viewport;
  const text = [];
  for (const e of tree.elements) {
    const [x, y, w, h] = e.rect;
    if (e.opacity === 0 || e.layerOpacity === 0 || w <= 0 || h <= 0 || x + w <= 0 || y + h <= 0 || x >= W || y >= H) continue;
    const t = String(e.text ?? e.value ?? "").replace(/[\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
    if (t) text.push({ text: t, rect: e.rect });
  }
  return text;
}

export function look(plan, flow, i, dir) {
  const { events, looks } = script(flow.steps.slice(0, i), plan.targets);
  const base = path.join(dir, String(i));
  fs.writeFileSync(`${base}.script.json`, JSON.stringify(events));
  const args = [...plan.port.args, "--script", `${base}.script.json`, "--at", String(looks[i]), "--snap", `${base}.png`, "--tree", `${base}.tree.json`, "--size", `${plan.window.width}x${plan.window.height}`, "--scale", String(plan.window.scale),
    "--theme", plan.dark ? "dark" : "light", "--prefer", "reduce-motion", "--font-smoothing", "windfoil-chromium"];
  for (const f of [`${base}.png`, `${base}.tree.json`]) fs.rmSync(f, { force: true });
  // Every look is a first launch: the port gets an empty home, and what it saves is thrown away.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-home-"));
  const env = { ...process.env, ...homeAt(home) };
  return new Promise((resolve, reject) => {
    execFile(plan.port.check, args, { timeout: 120000, maxBuffer: 1 << 24, cwd: plan.dir, env }, (err, out, log) => {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
      if (err?.code === "ENOENT") return reject(new Problem(`the port was not found at ${plan.port.check}. Build it first (a debug build).`));
      if (!fs.existsSync(`${base}.png`) || !fs.existsSync(`${base}.tree.json`))
        return reject(new Problem(`the port did not draw "${flow.name}" look ${i}. ${/tooling|headless/.test(log) || !log ? "A release build needs Rune's \"tooling\" feature; a debug build has it. " : ""}\n${(log || String(err ?? "")).trim().split("\n").slice(-5).join("\n")}`));
      // Pictures from a port that then crashed are not evidence of anything.
      if (err) return reject(new Problem(`the port drew "${flow.name}" look ${i} and then ${err.killed ? "did not end within 2 minutes" : `failed (${err.signal ?? `exit code ${err.code}`})`}.\n${log.trim().split("\n").slice(-5).join("\n")}`));
      const tree = readJson(`${base}.tree.json`);
      fs.rmSync(`${base}.tree.json`);
      fs.rmSync(`${base}.script.json`);
      resolve({ png: `${base}.png`, text: visible(tree), carets: tree.elements.filter((e) => e.focused && e.caret).map((e) => e.caret) });
    });
  });
}
