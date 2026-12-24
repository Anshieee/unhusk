// Electron's entry point while recording. It starts the app's own main process with nothing on
// screen, plays the steps in its window, and saves what that shows.
import { createRequire, syncBuiltinESMExports } from "node:module";
import { ChildProcess } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import { errorMonitor } from "node:events";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Session } from "node:inspector/promises";
import { pathToFileURL } from "node:url";
import { hold, shown, trays } from "./held.js";
import { ACTION_MS } from "../plan.js";
import { Page, prepareAll, seen } from "./page.js";
import { startReach } from "./reach.js";

const require = createRequire(import.meta.url);
const electron = require("electron");
const { app } = electron;
const job = JSON.parse(fs.readFileSync(process.env.UNHUSK_JOB, "utf8"));
delete process.env.UNHUSK_JOB;
// The main process names a file by its real path, a page by the path it was opened with.
job.roots = [fs.realpathSync(job.app), job.app].map((p) => p.split(path.sep).join("/") + "/");
const exit = app.exit.bind(app);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let doing = "the start";
let over = false;
let started; // The last program that the app started.
/** Says how it ended, once: what is interrupted by the end fails too. */
const quit = (code, m) => {
  if (over) return;
  over = true;
  // Another flow's program may have had what this one's needed.
  if (m.error && job.together && started) m = { alone: `starts ${started}` };
  // Into a file: of what is printed, only the first 64 KB get out before the app has ended.
  fs.writeFileSync(`${job.result}.part`, JSON.stringify(m));
  fs.renameSync(`${job.result}.part`, job.result);
  exit(code);
};
const threw = (e) => void seen.thrown.push(`main process: ${e?.stack ?? e}`);
// An app goes on after such an error, as it does without unhusk. Before it has a window it may never get one.
let opened = false;
process.on("uncaughtException", (e) => (opened || process.listenerCount("uncaughtException") > ours ? threw(e) : quit(1, { error: `the app's main process threw: ${e?.stack ?? e}` })));
const ours = process.listenerCount("uncaughtException");
process.on("unhandledRejection", threw);

hold(quit);
prepareAll(job);
app.setPath("userData", job.profile);
app.setPath("sessionData", job.profile);

// An app may ask for the system's theme. That is the one in unhusk.json, not the one of this computer.
const { nativeTheme } = electron, theme = Object.getOwnPropertyDescriptor(nativeTheme, "themeSource"), system = job.dark ? "dark" : "light";
let source = "system";
theme.set.call(nativeTheme, system);
Object.defineProperty(nativeTheme, "themeSource", { ...theme, get: () => source, set: (to) => (theme.set.call(nativeTheme, to === "system" ? system : to), (source = to)) });

// The main process goes online in its own ways: Node's http, fetch and Electron's net.
diagnostics.subscribe("http.client.request.start", ({ request: r }) => seen.hosts.add(r.getHeader("host") ?? r.host));
diagnostics.subscribe("undici:request:create", ({ request: r }) => seen.hosts.add(new URL(r.origin).host));
for (const m of ["request", "fetch"]) {
  const old = electron.net[m].bind(electron.net);
  electron.net[m] = (to, ...a) => {
    const url = String(to?.url ?? to);
    seen.hosts.add(URL.canParse(url) ? new URL(url).host : (to?.host ?? to?.hostname));
    return old(to, ...a);
  };
}

// Several flows are recorded at the same time, each in an app of its own. That goes wrong when all of
// them want the same port, or start a program that goes on running and may want one.
const alone = (why) => job.together && quit(0, { alone: why });
const { listen } = net.Server.prototype;
net.Server.prototype.listen = function (...a) {
  const place = a[0]?.path ?? a[0]?.port ?? a[0];
  if (/string|number/.test(typeof place) && Number(place) !== 0 && !String(place).startsWith(path.dirname(job.profile))) alone(`listens on ${Number(place) ? `port ${place}` : place}`);
  this.once(errorMonitor, (e) => e.code === "EADDRINUSE" && seen.thrown.push(`main process: ${e.message}. Another program has it`));
  return listen.apply(this, a);
};
const { spawn } = ChildProcess.prototype;
ChildProcess.prototype.spawn = function (...a) {
  const failed = spawn.apply(this, a);
  if (failed) return failed;
  const name = (started = path.basename(this.spawnfile));
  setTimeout(() => this.exitCode === null && this.signalCode === null && alone(`starts ${name}`), 1000).unref();
};

const windows = [];
const pages = new WeakMap();
app.on("browser-window-created", (_e, win) => {
  windows.push(win);
  win.on("closed", () => windows.splice(windows.indexOf(win), 1));
  // Which functions ran is forgotten with the page, so it is asked before that goes.
  const { close } = win;
  win.close = () => {
    const page = pages.get(win.webContents);
    if (page) page.took().finally(() => win.isDestroyed() || close.call(win));
  };
});
app.on("web-contents-created", (_e, wc) => {
  if (["window", "browserView", "webview"].includes(wc.getType())) pages.set(wc, new Page(wc, job, quit));
});

const address = (win) => win.webContents.getURL();
const loads = (win) => win.webContents.isLoading() || pages.get(win.webContents)?.preparing;
const empty = (win) => /^(about:blank)?$/.test(address(win));
/** The window to record: the first one that the app shows, once its page has loaded. `match` is a part of its address. */
async function findWindow(match) {
  let quiet = 0; // Tenths of a second in which nothing loads, while the app keeps its window hidden.
  let clicked = false;
  const fits = (w) => !match || address(w).includes(match), inSight = () => [...shown].filter((w) => w.isVisible() && fits(w));
  const open = () => windows.filter((w) => !empty(w)), right = () => open().filter(fits);
  for (let i = 0; i < job.patience * 10; i++) {
    // Another one may have its page sooner. Which of them does would be another one each time.
    const [first] = inSight();
    if (first && !empty(first) && !loads(first)) return first;
    // One that no one sees may only work for another, which opens in a moment.
    const loaded = right().filter((w) => !loads(w)), calm = !first && !windows.some(loads);
    quiet = calm && loaded.length ? quiet + 1 : 0;
    // A menu bar app shows its window when its icon is clicked, whether it has made that before or not.
    if (trays.size && !clicked && (quiet > 10 || (calm && i >= 20))) {
      [clicked, quiet] = [true, 0];
      for (const t of trays) t.emit("click", {}, t.getBounds(), { x: 0, y: 0 });
    }
    if (quiet > 10) return loaded[0];
    // Time passes for the others. A splash screen may count down before it lets the app open the rest.
    const others = windows.filter((w) => match && !loads(w) && !address(w).includes(match));
    await Promise.all([nap(100), ...others.map((w) => pages.get(w.webContents).follow("advance(__unhusk.time() + 100, 50)"))]);
  }
  // Something on its page never ends. One that no one sees is not taken in place of one that is empty.
  const visible = inSight(), last = visible.find((w) => !empty(w)) ?? (visible.length ? null : right()[0]);
  if (last) return last;
  const others = open().map(address);
  if (match && others.length) throw new Error(`no window's address contains "${match}", which is window.match in unhusk.json. The app opened: ${others.join(", ")}`);
  throw new Error(`${visible.length ? `the window that the app shows was still empty after ${job.patience} s` : `the app opened no window within ${job.patience} s`}${clicked ? ", also not after a click on its tray icon" : ""}. If it needs more than that, set "page" in unhusk.json to the window's HTML file. It is then recorded without the main process`);
}

async function run() {
  let win, page, name;
  const moves = [];
  const enter = async () => {
    const left = name;
    win = null;
    try {
      win = await findWindow(left ? "" : job.window);
    } catch (e) {
      throw left ? new Error(`the window ${left} closed, and the app shows no other one`) : e;
    }
    opened = true;
    [page, name] = [pages.get(win.webContents), address(win)];
    if (left) moves.push([left, name]);
    page.follows = false;
    await page.ready;
    // A page may show other things when it is wider, so it is listed at the size that the app gave its window.
    const [width, height] = win.getContentSize();
    if (job.list && width && height) await page.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: job.scale, mobile: false });
    // Many apps send their page something once it is there.
    await page.arrive(ACTION_MS);
  };
  /** Does something in the window. When that closes, as after signing in, `rest` is done in the next one. */
  const inWindow = async (work, rest = work) => {
    for (;;)
      try {
        if (!win || win.isDestroyed()) await enter();
        return await work();
      } catch (e) {
        if (!win?.isDestroyed()) throw e;
        work = rest;
      }
  };
  /** Pages that the app lays over its window's own, and its other windows. No picture has them. */
  const views = new Set(), others = new Set();
  const look = async (picture, frames) => {
    const looks = await page.observe(picture, frames);
    for (const v of win.contentView?.children ?? []) if (v.webContents && v.webContents !== win.webContents) views.add(v.webContents.getURL());
    for (const w of shown) if (w !== win && !empty(w)) others.add(address(w));
    return looks;
  };
  const out = [await inWindow(() => look(job.shots && path.join(job.shots, "0.png"), 8))];
  if (job.list)
    return quit(0, {
      done: await page.js(`[...document.querySelectorAll("a,button,input,textarea,select,summary,[role=button],[role=tab],[role=checkbox],[role=menuitem],[onclick],[tabindex]")].filter((e) => e.checkVisibility()).map((e) => ({ tag: e.tagName.toLowerCase(), types: e.matches("textarea, input:not([type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=image])"), id: e.id, label: (e.getAttribute("aria-label") || e.title || e.innerText || e.placeholder || e.name || "").replace(/[\\uE000-\\uF8FF]/g, "").replace(/\\s+/g, " ").trim(), path: (function p(e) { if (e.id) return "#" + CSS.escape(e.id); const q = e.parentElement; if (!q) return e.tagName.toLowerCase(); const n = [...q.children].filter((c) => c.tagName === e.tagName); return p(q) + " > " + e.tagName.toLowerCase() + (n.length > 1 ? ":nth-of-type(" + (n.indexOf(e) + 1) + ")" : ""); })(e) }))`),
      address: name, size: win.getContentSize(),
    });
  for (const [i, step] of job.steps.entries()) {
    doing = `step ${i + 1} (${step.raw})`;
    const picture = path.join(job.shots, `${i + 1}.png`);
    try {
      out.push(await inWindow(async () => (await page.act(step), look(picture)), async () => (await page.finish(), look(picture))));
      for (const r of seen.reach) r.take();
    } catch (e) {
      throw new Error(`${doing}: ${e.message}`);
    }
  }
  // Folders of this machine have no place in a recording that others read.
  const folders = [[job.app, "app"], [path.dirname(job.profile), "temporary"]].flatMap(([dir, name]) => [dir, fs.realpathSync(dir)].flatMap((d) => [[pathToFileURL(d).href, name], [d, name]]));
  const short = (_key, v) => (typeof v === "string" ? folders.reduce((s, [dir, name]) => s.replaceAll(dir, name), v) : v);
  fs.writeFileSync(job.out, JSON.stringify(out, short));
  const reach = {}, minified = new Set(), elsewhere = new Set();
  for (const r of seen.reach) {
    await r.take();
    for (const [k, v] of Object.entries(r.ran)) reach[k] = reach[k] || v;
    for (const f of r.minified) minified.add(f);
    for (const o of r.elsewhere) elsewhere.add(o);
  }
  quit(0, { done: true, reach, minified: [...minified], elsewhere: [...elsewhere], views: [...views].map((url) => short("", url)), others: [...others].map((url) => short("", url)), moves: moves.map((m) => m.map((url) => short("", url))), hosts: [...seen.hosts].filter(Boolean).sort(), versions: { electron: process.versions.electron, chrome: process.versions.chrome } });
}

setTimeout(() => quit(1, { error: `${doing} was not over after ${job.timeout / 1000} s` }), job.timeout);
app.on("window-all-closed", () => {});

if (job.page) {
  app.whenReady().then(() => {
    const win = new electron.BrowserWindow({ width: job.width, height: job.height, useContentSize: true, frame: false, show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
    win.loadFile(job.page);
  });
} else {
  const pkg = JSON.parse(fs.readFileSync(path.join(job.app, "package.json"), "utf8"));
  app.setAppPath(job.app);
  app.setName(pkg.productName ?? pkg.name ?? "app");
  if (pkg.version) app.setVersion?.(pkg.version);
  process.chdir(job.app);
  const main = require.resolve(path.join(job.app, pkg.main ?? "index.js"));
  process.argv = [process.argv[0], job.app];
  syncBuiltinESMExports();
  const session = new Session();
  session.connect();
  seen.reach.push(await startReach((m, p) => session.post(m, p), (m, f) => session.on(m, (e) => f(e.params)), job.roots));
  // Electron's own rule. In some versions require() takes such a file too, but does not wait for its end.
  if (!/\.mjs$/.test(main) && (pkg.type !== "module" || /\.cjs$/.test(main))) require(main);
  else {
    // Electron is not ready until this file ends, just as it waits for the app's own when nobody records.
    const stuck = setTimeout(() => quit(1, { error: `the app's main file had not loaded after ${job.patience} s, and Electron opens nothing before that. "await app.whenReady()" at its top level waits for ever, also without unhusk. Write app.whenReady().then(() => { … }) instead` }), job.patience * 1000);
    await import(pathToFileURL(main)).catch((e) => quit(1, { error: `the app's main process threw: ${e.stack}` }));
    clearTimeout(stuck);
  }
}
app.whenReady().then(run).catch((e) => quit(1, { error: e.message }));
