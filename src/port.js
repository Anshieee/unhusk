// Drives a Rune app through its own --script, --snap and --tree flags. The app needs no test code.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decode } from "./png.js";
import { Problem, finallyDo, homeAt, readJson } from "./util.js";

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

/** The words a person can see, by the same rules as `recorder/look.js`: partly visible counts as whole. */
export function visible(tree) {
  const text = [], clips = new Map(tree.elements.filter((e) => e.clips).map((e) => [e.path, e.rect]));
  /** Whether more than a pixel of it is left inside the window and every box around it that cuts. */
  const seen = (e) => {
    const around = [[0, 0, ...tree.viewport]];
    for (let p = String(e.path ?? ""), i; (i = p.lastIndexOf("/")) > 0; ) if (clips.has((p = p.slice(0, i)))) around.push(clips.get(p));
    return [0, 1].every((k) => Math.min(e.rect[k] + e.rect[k + 2], ...around.map((r) => r[k] + r[k + 2])) - Math.max(e.rect[k], ...around.map((r) => r[k])) > 1);
  };
  for (const e of tree.elements) {
    if (e.opacity === 0 || e.layerOpacity === 0 || !seen(e)) continue;
    const t = String(e.text ?? e.value ?? "").replace(/[\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
    if (t) text.push({ text: t, rect: e.rect });
  }
  return text;
}

/** The place of the blinking caret, which is not compared. A larger one could hide a mistake, so it is not left out. */
const carets = (tree) => tree.elements.filter((e) => e.focused && e.caret?.[2] <= 4 && e.caret[3] <= 64).slice(0, 1).map((e) => e.caret);

/** One look at the port: what it draws after the first `i` steps. It gets `patience` milliseconds to end. */
export function look(plan, flow, i, dir, signal, patience = 120000) {
  const { events, looks } = script(flow.steps.slice(0, i), plan.targets);
  const base = path.join(dir, String(i));
  fs.writeFileSync(`${base}.script.json`, JSON.stringify(events));
  const args = [...plan.port.args, "--script", `${base}.script.json`, "--at", String(looks[i]), "--snap", `${base}.png`, "--tree", `${base}.tree.json`, "--size", `${plan.window.width}x${plan.window.height}`, "--scale", String(plan.window.scale),
    "--theme", plan.dark ? "dark" : "light", "--prefer", "reduce-motion", "--font-smoothing", "windfoil-chromium"];
  for (const f of [`${base}.png`, `${base}.tree.json`]) fs.rmSync(f, { force: true });
  // Every look is a first launch: the port gets an empty home, and what it saves is thrown away.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-home-"));
  // Rune has no flag for the time of day, so a port that shows it can start from this one.
  const env = { ...process.env, ...homeAt(home), TZ: plan.timezone, UNHUSK_CLOCK: plan.clock };
  let p;
  const clean = finallyDo(() => {
    p?.kill("SIGKILL");
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });
  return new Promise((resolve, reject) => {
    p = execFile(plan.port.check, args, { timeout: patience, killSignal: "SIGKILL", maxBuffer: 1 << 24, cwd: plan.dir, env, signal }, (err, out, log) => {
      clean();
      if (err?.syscall) return reject(err);
      if (err?.killed) return reject(new Problem(`the port did not end within ${patience / 1000} s at "${flow.name}" look ${i}`));
      if (!fs.existsSync(`${base}.png`) || !fs.existsSync(`${base}.tree.json`))
        return reject(new Problem(`the port did not draw "${flow.name}" look ${i}. ${/tooling|headless/.test(log) || !log ? "A release build needs Rune's \"tooling\" feature; a debug build has it. " : ""}\n${(log || String(err ?? "")).trim().split("\n").slice(-5).join("\n")}`));
      // Pictures from a port that then crashed are not evidence of anything.
      if (err) return reject(new Problem(`the port drew "${flow.name}" look ${i} and then failed (${err.signal ?? `exit code ${err.code}`}).\n${log.trim().split("\n").slice(-5).join("\n")}`));
      try {
        const tree = readJson(`${base}.tree.json`), picture = decode(fs.readFileSync(`${base}.png`));
        resolve({ picture, text: visible(tree), carets: carets(tree) });
      } catch (e) {
        return reject(new Problem(`what the port wrote for "${flow.name}" look ${i} cannot be read: ${e.message}. unhusk was tried with the Rune commit named in docs/how-it-works.md`));
      }
      fs.rmSync(`${base}.tree.json`);
      fs.rmSync(`${base}.script.json`);
    });
  }).catch((e) => {
    clean();
    // It did not start. Node throws some of these errors and hands over others.
    if (e.syscall && e.code === "ENOENT") throw new Problem(`the port was not found at ${plan.port.check}. Build it first (a debug build).`);
    if (e.syscall && !/^(EAGAIN|EMFILE|ENFILE|ENOMEM)$/.test(e.code)) throw new Problem(`${plan.port.check} is not a program that can be started here. "check" in "port" has to name one, such as port/target/debug/NAME`);
    throw e;
  });
}
