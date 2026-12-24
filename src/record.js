import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { planKey } from "./plan.js";
import { Problem, bold, dim, finallyDo, homeAt, inside, plural, pool, readJson, sha256, walk, writeJson, yellow } from "./util.js";

/** Electron's major version, from the file that comes with it. Infinity when there is none. */
function major(electron) {
  for (let i = 0, d = path.dirname(electron); i < 4; i++, d = path.dirname(d)) {
    const file = path.join(d, "version");
    if (fs.existsSync(file)) return Number.parseInt(fs.readFileSync(file, "utf8").replace(/^v/, ""), 10) || Infinity;
  }
  return Infinity;
}

/**
 * The command that starts Electron. On Linux a hidden window is never drawn, so Electron gets a
 * screen that exists only in memory. It has to be given a size: without one it is a single pixel
 * wide, and so is every window. Electron 42 and older hang on it and get theirs from xvfb.
 */
function command(electron, scale) {
  const [w, h] = [1920 * scale, 1080 * scale];
  if (process.platform !== "linux") return [electron];
  if (major(electron) > 42) return [electron, "--ozone-platform=headless", `--ozone-override-screen-size=${w},${h}`, "--disable-gpu"];
  // Flows start at the same moment, and each looks for a free display from a number of its own.
  return ["xvfb-run", "-a", "-n", String(100 + Math.floor(Math.random() * 9000)), "-s", `-screen 0 ${w}x${h}x24`, electron, "--ozone-platform=x11", "--disable-gpu"];
}

export function findElectron(plan) {
  if (plan.electron) return plan.electron;
  for (const dir of [plan.app, plan.dir, process.cwd()]) {
    try {
      const bin = createRequire(path.join(dir, "x.js"))("electron");
      if (typeof bin === "string" && fs.existsSync(bin)) return bin;
    } catch {}
  }
  throw new Problem(`Electron was not found. Run npm install in ${plan.app}, or set "electron" in unhusk.json to the Electron program.`);
}

/** What to do about the reasons Electron most often gives for not starting on Linux. */
const ADVICE = [
  [/Running as root without/, "Electron does not run as root. Run unhusk as a normal user."],
  [/SUID sandbox helper|No usable sandbox/, "This system does not let Electron build its sandbox. On Ubuntu: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0. In Docker: --security-opt seccomp=unconfined."],
  [/loading shared libraries/, "Electron needs a system library that is not installed. Its name is below."],
];
const advise = (said) => ADVICE.filter(([re]) => re.test(said)).map(([, what]) => what).join("\n");

/** Starts the app under the recorder once. Every run gets an empty profile, so nothing carries over. */
export function runApp(plan, extra, signal) {
  const electron = findElectron(plan);
  if (major(electron) < 30) throw new Problem(`unhusk needs Electron 30 or newer, and this is ${major(electron)}. Most apps also run in a newer one: set "electron" in unhusk.json to it`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-"));
  /** `patience` is in seconds: how long the app may take to open its window. */
  const job = {
    app: plan.app, page: plan.page, profile: path.join(tmp, "profile"), result: path.join(tmp, "result.json"), clock: plan.clock, timezone: plan.timezone, locale: plan.locale, dark: plan.dark,
    width: plan.window.width, height: plan.window.height, scale: plan.window.scale, window: plan.window.match,
    patience: 10, timeout: 60000 + 15000 * (extra.steps?.length ?? 0), steps: [], ...extra,
  };
  fs.mkdirSync(job.profile);
  const home = path.join(tmp, "home");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(tmp, "job.json"), JSON.stringify(job));
  const flags = [`--force-device-scale-factor=${plan.window.scale}`, "--force-color-profile=srgb", "--disable-renderer-backgrounding", "--disable-smooth-scrolling", `--lang=${plan.locale}`, "--use-mock-keychain", "--password-store=basic"];
  // The page is told its language by DevTools. The main process asks the system, each by its own means.
  const language = plan.locale.replaceAll("-", "_"), spoken = process.platform === "darwin" ? ["-AppleLanguages", `(${plan.locale})`, "-AppleLocale", language] : [];
  const [program, ...args] = command(electron, plan.window.scale);
  return new Promise((resolve, reject) => {
    // In a group of its own, so that what the app started can be stopped along with it.
    const group = process.platform !== "win32";
    const p = spawn(program, [...args, ...flags, path.join(import.meta.dirname, "recorder/main.mjs"), ...spoken], {
      detached: group, env: { ...process.env, ...homeAt(home), TZ: plan.timezone, LC_ALL: `${language}.UTF-8`, LANGUAGE: undefined, UNHUSK_JOB: path.join(tmp, "job.json"), ELECTRON_RUN_AS_NODE: undefined, NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"],
    });
    const kill = () => {
      try {
        group ? process.kill(-p.pid, "SIGKILL") : p.kill();
      } catch {}
    };
    const clean = finallyDo(() => {
      kill();
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    });
    signal?.addEventListener("abort", kill);
    let out = "", err = "", broken, stuck = false;
    // The recorder ends by itself when it takes too long. This is for an app that does not let it.
    const longest = job.timeout * 1.1, limit = setTimeout(() => ((stuck = true), kill()), longest);
    p.stdout.on("data", (d) => (out = (out + d).slice(-4000)));
    p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    p.on("error", (e) => (broken = e));
    p.on("exit", kill);
    p.on("close", (code, by) => {
      clearTimeout(limit);
      signal?.removeEventListener("abort", kill);
      const said = fs.existsSync(job.result) && readJson(job.result);
      clean();
      if (said?.done || said?.alone) return resolve(said);
      if (said?.error) return reject(new Problem(said.error));
      if (broken) return reject(new Problem(program === "xvfb-run" ? `Electron ${major(electron)} needs xvfb to run unseen on Linux. Install it (on Ubuntu: sudo apt install xvfb), or use Electron 43 or newer` : `could not start ${electron}: ${broken.message}`));
      // xvfb-run puts the errors of the program into its output.
      const last = err.trim() || out.trim();
      reject(new Problem(`${advise(last) || (stuck ? `the app hung and was stopped after ${Math.round(longest / 1000)} s` : `the app stopped (${by ?? `code ${code}`}) before the recording ended`)}\n${last.split("\n").slice(-6).join("\n")}`));
    });
  });
}

/** The Rust project of the port, when it sits inside this folder. */
function crate(plan, home) {
  if (!plan.port?.check) return null;
  for (let d = path.dirname(plan.port.check); d !== home && inside(d, home); d = path.dirname(d)) if (fs.existsSync(path.join(d, "Cargo.toml"))) return d;
  return null;
}

/** Folders of an app that it does not run anything from. Only Cargo's "target" is one, and any other may have that name too. */
export const idle = (name, dir) => /^(node_modules|\.git)$/.test(name) || (name === "target" && ["CACHEDIR.TAG", "../Cargo.toml"].some((f) => fs.existsSync(path.join(dir, f))));

/** Files that systems leave in every folder they show. */
const LITTER = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/;

/** Tells what is not the app's in its folders: what unhusk wrote, the port, and what systems leave there. */
export function foreign(plan, homes = [plan.app]) {
  const ours = [plan.recording, `${plan.recording}.new`, plan.results, plan.accepted, `${plan.accepted}.json`, plan.file, ...homes.map((d) => crate(plan, d))].filter(Boolean);
  const shared = homes.filter((d) => fs.existsSync(path.join(d, "Cargo.toml"))); // The port lies in the same folder.
  return (f) => ours.some((o) => inside(f, o)) || (/(\.rs|[\\/]Cargo\.(toml|lock))$/.test(f) && shared.some((d) => inside(f, d))) || LITTER.test(path.basename(f));
}

/** Every file the app may run, built files included, with its hash. */
function sources(plan) {
  const app = fs.realpathSync(plan.app), been = new Set();
  // A page from elsewhere comes with what lies around it.
  const homes = [plan.app, ...(plan.page && !inside(plan.page, plan.app) ? [path.dirname(plan.page)] : [])], other = foreign(plan, homes);
  // A link may lead to all programs of the system. A folder counts when it lies next to the app or in it, once.
  const follow = (link) => {
    const to = fs.existsSync(link) && fs.realpathSync(link);
    return to && (!fs.statSync(to).isDirectory() || (inside(to, path.dirname(app)) && !inside(app, to) && !been.has(to) && Boolean(been.add(to))));
  };
  const files = new Set(homes.flatMap((d) => [...walk(d, idle, follow)]));
  return [...files].filter((f) => !other(f)).map((f) => `${path.relative(plan.app, f).split(path.sep).join("/")} ${sha256(fs.readFileSync(f))}`);
}
const whole = (files) => sha256(files.join("\n"));
/** Tells one version of the app from the next. */
export const version = (plan) => whole(sources(plan));

/** What a recording is made of, besides its lock.json. */
const listed = (dir) => [...walk(dir, () => false)].map((f) => path.relative(dir, f).split(path.sep).join("/")).filter((f) => f !== "lock.json" && !LITTER.test(path.posix.basename(f)));
const hashes = (dir) => Object.fromEntries(listed(dir).map((f) => [f, sha256(fs.readFileSync(path.join(dir, f)))]));

const MARK = "# Written by unhusk, which keeps its results in this folder and replaces them.\n*\n";
/**
 * Makes the folder for the results. The name is common, so one with other files in it is left
 * alone. What marks it as unhusk's also keeps it out of git.
 */
export function openResults(plan) {
  const mark = path.join(plan.results, ".gitignore");
  if (!fs.existsSync(mark) || fs.readFileSync(mark, "utf8") !== MARK) {
    const theirs = fs.existsSync(plan.results) ? fs.readdirSync(plan.results).filter((f) => !LITTER.test(f)) : [];
    if (theirs.length) throw new Problem(`${plan.results} holds files that unhusk did not write: ${theirs.slice(0, 3).join(", ")}. unhusk keeps its own results there, so move them away first`);
    fs.mkdirSync(plan.results, { recursive: true });
    fs.writeFileSync(mark, MARK);
  }
}

/** Refuses to remove files that recording did not write. */
function spare(folder) {
  if (!fs.existsSync(folder)) return;
  let known;
  try {
    known = JSON.parse(fs.readFileSync(path.join(folder, "lock.json"), "utf8")).files;
  } catch {}
  const all = fs.statSync(folder).isDirectory() ? fs.readdirSync(folder).filter((f) => !LITTER.test(f)) : ["it is a file"];
  const theirs = known ? listed(folder).filter((f) => !Object.hasOwn(known, f)) : all;
  if (theirs.length) throw new Problem(`${folder} holds files that are not a recording, and recording would remove them: ${theirs.slice(0, 3).join(", ")}. Move them away first`);
}
const running = (pid) => {
  try {
    return pid > 0 && process.kill(pid, 0);
  } catch (e) {
    return e.code === "EPERM";
  }
};

/** Says what is missing. Electron would only say that it did not find a module. */
export function ready({ app, page }) {
  if (page) {
    if (!fs.existsSync(page)) throw new Problem(`there is no ${page}, which is "page" in unhusk.json`);
    return;
  }
  const file = path.join(app, "package.json");
  if (!fs.existsSync(file)) throw new Problem(`there is no app at ${app}: it has no package.json`);
  const main = path.join(app, readJson(file).main ?? "index.js");
  try {
    createRequire(file).resolve(main);
  } catch {
    throw new Problem(`${main} is not there. If the app has a build step, run that first`);
  }
}

/** Records next to the old recording and takes its place only when every flow worked. */
export async function record(plan, log) {
  ready(plan);
  findElectron(plan);
  const fresh = `${plan.recording}.new`, owner = path.join(fresh, "pid");
  spare(plan.recording);
  const by = fs.existsSync(owner) && Number(fs.readFileSync(owner, "utf8"));
  if (by === false) spare(fresh);
  // The system may have given the number of one that was killed to another program.
  else if (running(by)) throw new Problem(`this app is being recorded already, by process ${by}. Wait until that is done, or delete ${path.relative(plan.dir, fresh)} if that process is not unhusk`);
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.mkdirSync(fresh);
  const drop = finallyDo(() => fs.rmSync(fresh, { recursive: true, force: true }));
  try {
    fs.writeFileSync(owner, String(process.pid));
    await recordInto(fresh, plan, log);
    fs.rmSync(plan.recording, { recursive: true, force: true });
    fs.renameSync(fresh, plan.recording);
  } finally {
    drop();
  }
}

/** A file that an app runs or shows. An app may write others into its own folder while it runs. */
const PART = /\.([cm]?js|html?|css|wasm|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf) \w+$/i;
const nameOf = (line) => line.slice(0, line.lastIndexOf(" "));

/** Of what a recording says and how. It goes up when `check` could not read an older one rightly. */
const VERSION = 2;

/** What an app says that cannot run twice at the same time. */
class Alone extends Error {}

async function recordInto(folder, plan, log) {
  const before = sources(plan);
  const recordFlow = (together) => async (flow, _i, signal) => {
    const dir = path.join(folder, flow.slug), file = path.join(dir, "seen.json");
    fs.mkdirSync(dir, { recursive: true });
    const steps = flow.steps.map((s) => ({ ...s, selector: s.target && plan.targets[s.target].electron }));
    try {
      const done = await runApp(plan, { steps, shots: dir, out: file, together }, signal);
      if (done.alone) throw new Alone(done.alone);
      const looks = readJson(file);
      if (looks.length !== steps.length + 1 || looks.some((_, i) => !fs.existsSync(path.join(dir, `${i}.png`)))) throw new Problem(`not all of its pictures are in ${dir}. Is something else writing there?`);
      // Pretty-printed so that a change in the recording can be read in a diff.
      writeJson(file, looks);
      log(`${bold(flow.name)} ${dim(plural(looks.length, "look"))}`);
      return { flow, looks, ...done };
    } catch (e) {
      throw e instanceof Problem ? new Problem(`flow "${flow.name}": ${e.message}`) : e;
    }
  };
  const all = await pool(plan.flows, 3, recordFlow(plan.flows.length > 1)).catch((e) => {
    if (!(e instanceof Alone)) throw e;
    log(dim(`The app ${e.message}, so its flows are recorded one at a time.`));
    return pool(plan.flows, 1, recordFlow(false));
  });
  const { versions } = all[0], ran = {}, errors = [], empty = [], late = [], moves = new Set();
  const [hosts, minified, elsewhere, views, others] = ["hosts", "minified", "elsewhere", "views", "others"].map((k) => new Set(all.flatMap((done) => done[k])));
  for (const { flow, looks, ...done } of all) {
    errors.push(...looks.flatMap((l, i) => l.errors.map((e) => `${flow.slug}/${i}: ${e.split("\n")[0]}`)));
    if (!looks[0].text.length && looks[0].elements.length < 2) empty.push(flow.name);
    looks.forEach((l, i) => l.late && late.push(`${flow.slug}/${i}`));
    for (const [k, v] of Object.entries(done.reach)) ran[k] = ran[k] || v;
    for (const [from, to] of done.moves) moves.add(`${from} closed during "${flow.name}", and the recording went on in ${to}`);
  }
  const now = sources(plan), was = new Set(before), is = new Set(now), changed = before.filter((l) => PART.test(l) && !is.has(l)).map(nameOf);
  if (changed.length) throw new Problem(`the app changed while it was recorded: ${changed.slice(0, 3).join(", ")}. Run: npx unhusk record`);
  const wrote = [...new Set([...was.symmetricDifference(is)].map(nameOf))];
  fs.rmSync(path.join(folder, "pid"));
  const unreached = Object.keys(ran).filter((k) => !ran[k]).sort(new Intl.Collator("en", { numeric: true }).compare);
  writeJson(path.join(folder, "lock.json"), { version: VERSION, plan: sha256(planKey(plan)), app: whole(now), versions, hosts: [...hosts].sort(), errors: [...new Set(errors)].sort(), functions: Object.keys(ran).length, unreached, minified: [...minified].sort(), elsewhere: [...elsewhere].sort(), views: [...views].sort(), others: [...others].sort(), platform: `${process.platform}-${process.arch}`, files: hashes(folder) });
  if (unreached.length) log(`${dim("No flow ran these functions of the app:")}\n${unreached.slice(0, 12).map((k) => `  ${k}`).join("\n")}${unreached.length > 12 ? `\n  and ${unreached.length - 12} more` : ""}`);
  if (minified.size) log(dim(`Not looked into, because they are minified: ${[...minified].sort().join(", ")}`));
  if (elsewhere.size) log(dim(`Not looked into, because they are not files of the app: the scripts from ${[...elsewhere].sort().join(", ")}`));
  if (empty.length) log(yellow(`The first screen of "${empty.join('", "')}" is empty. Look at its picture before you trust this recording.`));
  if (moves.size) log(yellow(`A window closed:\n${[...moves].sort().map((m) => `  ${m}`).join("\n")}\nIf the first one is not to be recorded, set "window": { "match": … } in unhusk.json to a part of the other one's address.`));
  if (others.size) log(yellow(`The app shows other windows too, which are in no picture: ${[...others].sort().join(", ")}. To record one of them, set "window": { "match": … } in unhusk.json to a part of its address.`));
  if (views.size) log(yellow(`The app lays other pages over its window (WebContentsView or BrowserView), and no picture shows them: ${[...views].sort().join(", ")}. To record one, set "page" in unhusk.json to its HTML file.`));
  if (late.length) log(yellow(`The app was still loading something or waiting for an answer after 3 seconds, so these pictures were taken without it: ${late.sort().join(", ")}`));
  const threw = [...new Set(errors)];
  if (threw.length) log(yellow(`The app itself threw errors while it was recorded:\n${threw.slice(0, 8).map((e) => `  ${e}`).join("\n")}${threw.length > 8 ? `\n  and ${threw.length - 8} more, in recording/lock.json` : ""}`));
  if (wrote.length) log(yellow(`These files in the app's folder changed while it was recorded: ${wrote.slice(0, 3).join(", ")}${wrote.length > 3 ? ` and ${wrote.length - 3} more` : ""}. If the app wrote them, one flow may show what another one left there.`));
  if (hosts.size) log(`${dim("The app went online while recording:")} ${[...hosts].sort().join(", ")}`);
}

/** Refuses a recording that was edited, or that no longer belongs to this plan or app. */
export function openRecording(plan) {
  const file = path.join(plan.recording, "lock.json");
  const lock = fs.existsSync(file) ? readJson(file) : null;
  if (!lock?.files) throw new Problem("there is no recording yet. Run: npx unhusk record");
  if (lock.version !== VERSION) throw new Problem("the recording was made by another version of unhusk. Run: npx unhusk record");
  const now = hashes(plan.recording);
  const changed = [...new Set([...Object.keys(now), ...Object.keys(lock.files)])].filter((f) => now[f] !== lock.files[f]);
  if (changed.length) throw new Problem(`the recording was changed by hand: ${changed.slice(0, 5).join(", ")}. Run: npx unhusk record`);
  if (lock.plan !== sha256(planKey(plan))) throw new Problem("unhusk.json changed since the recording. Run: npx unhusk record");
  // The original may be kept elsewhere. Then nobody can tell whether it changed, which `check` and the report say.
  const there = fs.existsSync(plan.app);
  if (there && lock.app !== version(plan)) throw new Problem("the Electron app changed since the recording. Run: npx unhusk record");
  return { lock, there, id: sha256(fs.readFileSync(file)), flows: plan.flows.map((f) => ({ ...f, dir: path.join(plan.recording, f.slug), looks: readJson(path.join(plan.recording, f.slug, "seen.json")) })) };
}
