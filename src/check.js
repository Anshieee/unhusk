import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { comparePixels, compareText } from "./diff.js";
import { LENGTHS, LIMITS } from "./plan.js";
import { decode, encode } from "./png.js";
import { look } from "./port.js";
import { openRecording, openResults } from "./record.js";
import { Problem, pool, readJson, writeJson } from "./util.js";

const listFile = (plan) => `${plan.accepted}.json`;
export const loadAccepted = (plan) => (fs.existsSync(listFile(plan)) ? readJson(listFile(plan)) : null) ?? {};
const keep = (plan, id, side) => path.join(plan.accepted, `${id.replaceAll("/", "-")}.${side}.png`);

/** Lengths count from their limit on, percents above it. Nothing wrong is never too much. */
const wrong = (px, limits) => Object.keys(LIMITS).some((k) => (LENGTHS.includes(k) ? px[k] > 0 && px[k] >= limits[k] : px[k] > limits[k]));

/**
 * An acceptance keeps both pictures it was given for. It holds only while the original and the
 * port each still look like their picture, by the normal limits, so a new mistake is not covered.
 */
function holds(plan, l, original, port, carets) {
  const ok = loadAccepted(plan)[l.id];
  if (!ok) return null;
  const [a, b] = ["original", "port"].map((s) => keep(plan, l.id, s));
  if (!fs.existsSync(a) || !fs.existsSync(b)) return null;
  const was = { missing: ok.missing ?? [], extra: ok.extra ?? [] };
  if (JSON.stringify(was) !== JSON.stringify(l.text)) return null;
  const close = (x, y) => !wrong(comparePixels(x, decode(fs.readFileSync(y)), plan.window.scale, carets), LIMITS);
  return close(original, a) && close(port, b) ? ok.reason : null;
}

/** What the port is right now: its file, what it is started with and what its elements are called. Null when it is not there. */
function fingerprint(plan) {
  if (!plan.port?.check) throw new Problem('unhusk.json needs "port": { "check": "path/to/the/debug/build" }');
  if (!fs.existsSync(plan.port.check)) return null;
  if (!fs.statSync(plan.port.check).isFile()) throw new Problem(`${plan.port.check} is a folder. "check" in "port" has to name the program in it, such as port/target/debug/NAME`);
  const names = Object.entries(plan.targets).map(([n, t]) => [n, t.port]);
  return createHash("sha256").update(fs.readFileSync(plan.port.check)).update(JSON.stringify([plan.port.args, names])).digest("hex");
}

export async function check(plan) {
  // Until this check ends there is no result: one that fails, or never starts, must not leave an older green one.
  openResults(plan);
  for (const f of ["looks", "check.json", "report.html"]) fs.rmSync(path.join(plan.results, f), { recursive: true, force: true });
  const port = fingerprint(plan);
  const rec = openRecording(plan);
  const jobs = rec.flows.flatMap((flow) => flow.looks.map((seen, i) => ({ flow, seen, i })));
  const looks = await pool(jobs, 4, async ({ flow, seen, i }, _n, signal) => {
    const dir = path.join(plan.results, "looks", flow.slug);
    fs.mkdirSync(dir, { recursive: true });
    const port = await look(plan, flow, i, dir, signal);
    const a = decode(fs.readFileSync(path.join(flow.dir, `${i}.png`))), b = port.picture;
    const { map, ...px } = comparePixels(a, b, plan.window.scale, port.carets);
    if (map) fs.writeFileSync(path.join(dir, `${i}.diff.png`), encode(map));
    const text = compareText(seen.text, port.text);
    const failed = [];
    if (text.missing.length || text.extra.length) failed.push("text");
    if (px.size || wrong(px, plan.limits)) failed.push("pixels");
    const l = { id: `${flow.slug}/${i}`, flow: flow.name, step: i ? flow.steps[i - 1].raw : "open", ...px, text, failed, effects: seen.effects, errors: seen.errors };
    const reason = failed.length ? holds(plan, l, a, b, port.carets) : null;
    l.state = !failed.length ? "same" : reason ? "accepted" : "different";
    if (reason) l.reason = reason;
    return l;
  });
  // A build that finished in between would get the result of the one before it.
  if (!port || port !== fingerprint(plan)) throw new Problem("the port changed while it was checked. Run: npx unhusk check");
  const used = new Set(rec.flows.flatMap((f) => f.steps.map((s) => s.target)));
  const result = {
    version: 1, verdict: looks.some((l) => l.state === "different") ? "different" : "same", limits: plan.limits, loosened: [...Object.keys(LIMITS).filter((k) => plan.limits[k] > LIMITS[k]), ...(plan.window.scale < 2 ? ["scale"] : [])], window: plan.window,
    recorded: { ...rec.lock.versions, platform: rec.lock.platform }, missing: rec.there ? null : path.relative(plan.dir, plan.app), platform: `${process.platform}-${process.arch}`, made: { recording: rec.id, port }, looks,
    unused: Object.keys(plan.targets).filter((t) => !used.has(t)),
    hosts: rec.lock.hosts, functions: rec.lock.functions, unreached: rec.lock.unreached, minified: rec.lock.minified, elsewhere: rec.lock.elsewhere ?? [], errors: rec.lock.errors,
    effects: looks.flatMap((l) => l.effects.map((e) => ({ at: l.id, ...e }))),
  };
  writeJson(path.join(plan.results, "check.json"), result);
  return result;
}

/** The last check, if it still describes this recording, this port and what is allowed now. */
export function lastCheck(plan) {
  const file = path.join(plan.results, "check.json");
  if (!fs.existsSync(file)) throw new Problem("nothing was checked yet, or the last check did not finish. Run: npx unhusk check");
  const r = readJson(file);
  if (r.made.recording !== openRecording(plan).id) throw new Problem("the recording changed since the last check. Run: npx unhusk check");
  if (r.made.port !== fingerprint(plan)) throw new Problem("the port, or what unhusk.json says about it, changed since the last check. Run: npx unhusk check");
  if (JSON.stringify(r.limits) !== JSON.stringify(plan.limits)) throw new Problem("the limits changed since the last check. Run: npx unhusk check");
  const kept = loadAccepted(plan);
  const gone = r.looks.find((l) => l.state === "accepted" && (kept[l.id]?.reason !== l.reason || !["original", "port"].every((s) => fs.existsSync(keep(plan, l.id, s)))));
  if (gone) throw new Problem(`"${gone.id}" is no longer accepted. Run: npx unhusk check`);
  return r;
}

/** What to say when the port's picture does not have the size that it was asked for. */
export const misfit = ({ width, height, scale }, [original, port]) => `the port drew ${port.join("×")} pixels. With --size ${width}x${height} --scale ${scale} it has to draw ${original.join("×")}`;

export function accept(plan, id, reason) {
  if (!reason?.trim()) throw new Problem('say why the difference is right: npx unhusk accept ID --reason "..."');
  const { looks, window } = lastCheck(plan), l = looks.find((x) => x.id === id);
  if (!l) throw new Problem(`there is no look "${id}". The first column of what check prints has their names`);
  if (!l.failed.length) throw new Problem(`"${id}" is the same on both sides, there is nothing to accept`);
  if (l.size) throw new Problem(`"${id}" cannot be accepted: ${misfit(window, l.size)}`);
  const [slug, i] = id.split("/");
  fs.mkdirSync(plan.accepted, { recursive: true });
  fs.copyFileSync(path.join(plan.recording, slug, `${i}.png`), keep(plan, id, "original"));
  fs.copyFileSync(path.join(plan.results, "looks", slug, `${i}.png`), keep(plan, id, "port"));
  const { missing, extra } = l.text;
  writeJson(listFile(plan), { ...loadAccepted(plan), [id]: { reason: reason.trim(), ...(missing.length && { missing }), ...(extra.length && { extra }) } });
}
