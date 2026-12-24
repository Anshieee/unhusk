// unhusk.json: what to run, what to click, how strict to be.
import fs from "node:fs";
import path from "node:path";
import { Problem, readJson } from "./util.js";

/**
 * Milliseconds each action takes on both sides: long enough for a fade to end, and not a divisor
 * of a second, so that timers and looks do not fall on the same moment.
 */
export const ACTION_MS = 630;

/** Keys that press understands, besides one character. The value is Chromium's key code. */
export const KEYS = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Space: 32 };

const UNITS = { ms: 1, s: 1000, m: 60000, h: 3600000 };
/**
 * Percent of all pixels and of the worst 12 pt square that may differ, points of the longest
 * straight wrong line, and points of the side of the largest solid wrong square.
 */
export const LIMITS = { pixels: 1, block: 12, line: 16, spot: 2 };
/** The limits that are lengths and not percents. */
export const LENGTHS = ["line", "spot"];
const NAMED = /^(click|double-click|hover) (\S+)$/;

export function parseStep(raw) {
  if (typeof raw !== "string") throw new Problem(`a step must be text, got ${JSON.stringify(raw)}`);
  let m;
  if ((m = NAMED.exec(raw))) return { raw, do: m[1], target: m[2], ms: ACTION_MS };
  if ((m = /^type (.+)$/s.exec(raw))) return { raw, do: "type", text: m[1], ms: ACTION_MS };
  if ((m = /^press (\S+)$/.exec(raw))) {
    if ([...m[1]].length > 1 && !(m[1] in KEYS)) throw new Problem(`"${raw}": press takes one character or ${Object.keys(KEYS).join(", ")}. Key combinations are not supported yet`);
    return { raw, do: "press", key: m[1], ms: ACTION_MS };
  }
  if ((m = /^wait (\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(raw))) return { raw, do: "wait", ms: Math.round(m[1] * UNITS[m[2]]) };
  throw new Problem(`cannot read step "${raw}". Steps are: click NAME, double-click NAME, hover NAME, type TEXT, press KEY, wait 5s`);
}

/** A name for a folder, in any script. A small İ is written with a dot that nobody can type, and no system takes a very long name. */
export const slug = (s) => [...s.normalize("NFC").toLowerCase().replaceAll("i\u0307", "i").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")].slice(0, 60).join("").replace(/^-|-$/g, "") || "flow";

const FIELDS = { app: "string", page: "string", electron: "string", window: "object", clock: "string", timezone: "string", locale: "string", dark: "boolean", port: "object", measure: "object", targets: "object", flows: "object", limits: "object" };
const INSIDE = { window: { width: "number", height: "number", scale: "number", match: "string" }, port: { check: "string", release: "string", args: "list" }, measure: { electron: "string", port: "list" }, limits: { pixels: "number", block: "number", line: "number", spot: "number" } };

const KINDS = { object: "an object", list: "a list of texts", boolean: "true or false" };
const is = (v, kind) => (kind === "object" ? v !== null && typeof v === "object" && !Array.isArray(v) : kind === "list" ? Array.isArray(v) && v.every((x) => typeof x === "string") : typeof v === kind);

/** A typo must never quietly switch something off, so unknown and mistyped fields are refused. */
function shape(value, fields, where) {
  if (!is(value, "object")) throw new Problem(`${where} must be an object`);
  for (const [k, v] of Object.entries(value)) {
    if (!(k in fields)) throw new Problem(`${where} has "${k}", which unhusk does not know. It knows: ${Object.keys(fields).join(", ")}`);
    if (!is(v, fields[k])) throw new Problem(`"${k}" in ${where} must be ${KINDS[fields[k]] ?? `a ${fields[k]}`}, got ${JSON.stringify(v)}`);
    if (INSIDE[k] && where === "unhusk.json") shape(v, INSIDE[k], `"${k}"`);
  }
}

export function loadPlan(file) {
  if (!fs.existsSync(file)) throw new Problem(`there is no ${file}. Run: npx unhusk init path/to/electron-app. If it is in another folder, name that with -C`);
  return asPlan(readJson(file), file);
}

/** What unhusk.json says, with every path made whole and everything left out filled in. */
export function asPlan(p, file) {
  shape(p, FIELDS, "unhusk.json");
  const dir = path.dirname(path.resolve(file));
  const at = (x) => (x == null ? null : path.resolve(dir, x));
  const targets = {};
  for (const [name, t] of Object.entries(p.targets ?? {})) {
    if (/\s/.test(name)) throw new Problem(`target name "${name}" has a space in it`);
    const v = typeof t === "string" ? { electron: t } : t;
    shape(v, { electron: "string", port: "string" }, `target "${name}"`);
    if (!v.electron) throw new Problem(`target "${name}" needs a CSS selector for the Electron app`);
    targets[name] = { electron: v.electron, port: v.port ?? name };
  }
  if (!p.app) throw new Problem(`${file} needs "app": the folder of the Electron app`);
  const flows = Object.entries(p.flows ?? {}).map(([name, steps]) => {
    if (!Array.isArray(steps)) throw new Problem(`flow "${name}" must be a list of steps`);
    const parsed = steps.map(parseStep);
    for (const s of parsed) if (s.target && !targets[s.target]) throw new Problem(`flow "${name}" uses "${s.target}", which is not in "targets"`);
    return { name, slug: slug(name), steps: parsed };
  });
  if (!flows.length) throw new Problem(`${file} has no "flows"`);
  flows.forEach((f, i) => {
    const twin = flows.slice(0, i).find((g) => g.slug === f.slug);
    if (twin) throw new Problem(`the flows "${twin.name}" and "${f.name}" would both be kept in the folder "${f.slug}". Rename one`);
  });
  const w = p.window ?? {};
  const limits = { ...LIMITS, ...p.limits };
  for (const [k, v] of Object.entries(limits)) if (!(v >= 0 && (LENGTHS.includes(k) || v <= 100))) throw new Problem(`limit "${k}" must be ${LENGTHS.includes(k) ? "0 or more points" : "between 0 and 100"}, got ${v}`);
  for (const [k, v] of [["width", w.width], ["height", w.height]]) if (v !== undefined && !(Number.isInteger(v) && v > 0)) throw new Problem(`window ${k} must be a whole number of points, got ${v}`);
  if (w.scale !== undefined && ![1, 2, 3].includes(w.scale)) throw new Problem(`window scale must be 1, 2 or 3, got ${w.scale}`);
  if (Number.isNaN(Date.parse(p.clock ?? "2026-01-01T12:00:00Z"))) throw new Problem(`clock must be a date, got ${p.clock}`);
  return {
    file: path.resolve(file), dir, app: at(p.app), page: at(p.page), electron: at(p.electron),
    window: { width: w.width ?? 800, height: w.height ?? 600, scale: w.scale ?? 2, match: w.match ?? null },
    clock: p.clock ?? "2026-01-01T12:00:00Z", timezone: p.timezone ?? "UTC", locale: p.locale ?? "en-US", dark: p.dark ?? false,
    port: p.port ? { check: at(p.port.check), release: at(p.port.release), args: p.port.args ?? [] } : null,
    measure: { electron: at(p.measure?.electron), port: p.measure?.port ?? [] },
    targets, flows, limits,
    recording: path.join(dir, "recording"), results: path.join(dir, "results"), accepted: path.join(dir, "accepted"),
  };
}

/** The part of the plan that shapes the recording. A change here means recording again. */
export const planKey = (p) => JSON.stringify([p.window, p.clock, p.timezone, p.locale, p.dark, p.page && path.relative(p.dir, p.page), Object.entries(p.targets).map(([n, t]) => [n, t.electron]), p.flows.map((f) => [f.name, f.steps.map((s) => s.raw)])]);
