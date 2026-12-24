// Size, memory and launch time of both apps, measured the same way, one after the other.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { findElectron, openResults } from "./record.js";
import { Problem, bold, dim, finallyDo, readJson, sha256, table, writeJson, yellow } from "./util.js";

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    return e.stdout ?? "";
  }
};
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const MB = 1e6;

/** The size of files and folders, without what `skip(path)` names. */
export function size(paths, skip = () => false) {
  let bytes = 0, zipped = 0;
  const one = (p) => {
    const s = fs.lstatSync(p);
    if (s.isDirectory()) {
      for (const n of fs.readdirSync(p)) if (!skip(path.join(p, n))) one(path.join(p, n));
    } else if (s.isFile()) (bytes += s.size), (zipped += zlib.deflateRawSync(fs.readFileSync(p)).length);
  };
  paths.forEach(one);
  return { bytes, zipped };
}

/** The folders of the packages that ship with the app: those in "dependencies" and what they need, wherever npm put them. */
export function packages(app) {
  const found = new Set();
  const add = (dir) => {
    const file = path.join(dir, "package.json"), p = fs.existsSync(file) ? readJson(file) : {};
    for (const name of Object.keys({ ...p.dependencies, ...p.optionalDependencies })) {
      let from = dir;
      while (from !== path.dirname(from) && !fs.existsSync(path.join(from, "node_modules", name))) from = path.dirname(from);
      const at = path.join(from, "node_modules", name);
      if (name === "electron" || !fs.existsSync(at) || found.has(fs.realpathSync(at))) continue;
      found.add(fs.realpathSync(at));
      add(fs.realpathSync(at));
    }
  };
  add(app);
  return [...found];
}

/** Tells one release build from the next. A folder, as a .app is, goes by the size of all in it. */
export const stamp = (file) => (!fs.existsSync(file) ? null : fs.statSync(file).isFile() ? sha256(fs.readFileSync(file)) : String(size([file]).bytes));

const startable = (file) => {
  try {
    return fs.statSync(file).isFile() && (fs.accessSync(file, fs.constants.X_OK), true);
  } catch {
    return false;
  }
};

const children = (pid) => [pid, ...run("pgrep", ["-P", String(pid)]).split("\n").filter(Boolean).flatMap((p) => children(Number(p)))];

/** Memory that belongs to these processes, in bytes: what Activity Monitor shows, or PSS on Linux. */
function memory(pids) {
  let total = 0;
  for (const p of pids) {
    if (process.platform === "darwin") {
      const m = /phys_footprint: ([\d.]+) (KB|MB|GB)/.exec(run("footprint", ["-p", String(p)]));
      if (m) total += m[1] * { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 }[m[2]];
    } else {
      const m = /^Pss:\s+(\d+) kB/m.exec(fs.existsSync(`/proc/${p}/smaps_rollup`) ? fs.readFileSync(`/proc/${p}/smaps_rollup`, "utf8") : "");
      if (m) total += m[1] * 1024;
    }
  }
  return total;
}

function launcher(dir) {
  if (process.platform !== "darwin") return null;
  const bin = path.join(dir, "launch");
  try {
    execFileSync("cc", ["-O2", path.join(import.meta.dirname, "launch.c"), "-o", bin, "-framework", "ApplicationServices"], { stdio: "ignore" });
    return bin;
  } catch {
    return null;
  }
}

export async function measure(plan, { runs = 10, sizeOnly = false }, log) {
  if (!plan.port?.release) throw new Problem('unhusk.json needs "port": { "release": "path/to/the/release/build" }');
  if (!fs.existsSync(plan.port.release)) throw new Problem(`there is no release build at ${plan.port.release}`);
  if (!fs.statSync(plan.port.release).isFile() && !/\.app$/.test(plan.port.release)) throw new Problem(`${plan.port.release} is a folder. "release" in "port" has to name the program in it, such as port/target/release/NAME`);
  if (process.platform === "win32" && !sizeOnly) throw new Problem("only measure --size works on Windows yet");
  if (!Number.isInteger(runs) || runs < 1) throw new Problem("--runs must be 1 or more");
  const electron = findElectron(plan);
  openResults(plan);
  const bundle = /^(.*?\.app)\//.exec(electron)?.[1] ?? path.dirname(electron);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "unhusk-")), profile = path.join(tmp, "profile");
  const drop = finallyDo(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
  const left = [...[".git", "target"].map((d) => path.join(plan.app, d)), plan.recording, plan.results, plan.accepted];
  const sides = [
    { side: "electron", cmd: [electron, `--user-data-dir=${profile}`, plan.measure?.electron ?? plan.app], files: [bundle, plan.app, ...packages(plan.app)], skip: (p) => path.basename(p) === "node_modules" || left.includes(p) },
    { side: "port", cmd: [plan.port.release, ...plan.port.args, ...(plan.measure?.port ?? [])], files: [plan.port.release] },
  ];
  if (!sizeOnly) for (const { cmd: [program] } of sides) if (!startable(program)) throw new Problem(`${program} is not a program that can be started`);
  const launch = sizeOnly ? null : launcher(tmp);
  const stop = (pids, signal) => pids.forEach((p) => {
    try {
      process.kill(p, signal);
    } catch {}
  });
  const start = async (cmd) => {
    const p = launch ? spawn(launch, cmd, { cwd: plan.dir, stdio: ["ignore", "pipe", "inherit"] }) : spawn(cmd[0], cmd.slice(1), { cwd: plan.dir, stdio: "ignore" });
    let out = "";
    p.stdout?.on("data", (d) => (out += d));
    await once(p, launch ? "close" : "spawn");
    const [pid, ms] = launch ? out.trim().split(" ").map(Number) : [p.pid, -1];
    // A pid of 0 would mean unhusk itself and whoever started it.
    if (!(pid > 0)) throw new Problem(`could not start ${cmd[0]}`);
    return { pid, ms: ms < 0 ? null : ms };
  };
  if (!sizeOnly) log(yellow(`Windows will open and close ${runs * 2} times.`));
  const load = os.loadavg()[0];
  const out = { version: 1, machine: { os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0].model, cores: os.cpus().length, memory: os.totalmem(), loadBefore: load, date: new Date().toISOString() }, port: stamp(plan.port.release), runs: sizeOnly ? 0 : runs, sides: {} };
  for (const s of sides) out.sides[s.side] = { ...size(s.files, s.skip), launch: [], memory: [], processes: 0 };
  for (let i = 0; i < out.runs; i++)
    for (const s of i % 2 ? [...sides].reverse() : sides) {
      const { pid, ms } = await start(s.cmd);
      const end = finallyDo(() => stop(children(pid), "SIGKILL"));
      const r = out.sides[s.side];
      r.launch.push(ms);
      // Memory settles slowly, so three runs wait for it and the rest only time the launch.
      if (i < 3) {
        await nap(5000);
        const pids = children(pid);
        r.processes = pids.length;
        r.memory.push(memory(pids));
      } else await nap(300);
      const pids = children(pid);
      stop(pids, "SIGTERM");
      await nap(400);
      stop(pids, "SIGKILL"); // Some apps only hide when they are asked to quit.
      end();
    }
  drop();
  for (const r of Object.values(out.sides)) {
    const [first, ...warm] = r.launch;
    r.launchMedian = !r.launch.length || r.launch.includes(null) ? null : median(warm.length ? warm : [first]);
    r.memoryMedian = r.memory.length ? median(r.memory) : null;
  }
  writeJson(path.join(plan.results, "measure.json"), out);
  return out;
}

export const rows = (r) => {
  const { electron: e, port: p } = r.sides;
  const mb = (n) => `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
  const times = (a, b) => (a >= b ? `${(a / b).toFixed(1)}× less` : `${(b / a).toFixed(1)}× more`);
  const line = (label, a, b, f) => [label, a == null ? "not measured" : f(a), b == null ? "not measured" : f(b), a && b ? times(a, b) : ""];
  return [
    line("Size on disk", e.bytes, p.bytes, mb),
    line("Compressed", e.zipped, p.zipped, mb),
    ...(r.runs ? [line("Memory", e.memoryMedian, p.memoryMedian, mb), line("Launch", e.launchMedian, p.launchMedian, (n) => `${Math.round(n)} ms`), line("Processes", e.processes, p.processes, String)] : []),
  ];
};

export function printMeasure(r) {
  const spread = (v) => (v.includes(null) ? "" : `${Math.min(...v)} to ${Math.max(...v)} ms`);
  return [
    "", table([["", "Electron", "Port", ""].map(dim), ...rows(r).map(([a, b, c, d]) => [a, b, bold(c), d])]), "",
    !r.runs ? dim("Memory and launch time were not measured.") : dim(`${r.machine.cpu}, ${r.machine.os}. Launch: median of ${r.runs - 1 || 1} runs after the first; Electron ${spread(r.sides.electron.launch)}, port ${spread(r.sides.port.launch)}.`),
    ...(r.runs && r.machine.loadBefore > r.machine.cores / 2 ? [yellow(`The machine was busy (load ${r.machine.loadBefore.toFixed(1)}). Close other programs and measure again.`)] : []),
  ].join("\n");
}
