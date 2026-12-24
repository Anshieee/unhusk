// Electron's entry point while recording. It starts the app's own main process, hidden and on a
// fake clock, sends it real mouse and key input, and saves what it shows.
import { createRequire, syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { Session } from "node:inspector/promises";
import { pathToFileURL } from "node:url";
import { KEYS } from "../plan.js";
import { startReach } from "./reach.js";

const require = createRequire(import.meta.url);
const electron = require("electron");
const { app, shell, dialog } = electron;
const here = import.meta.dirname;
const job = JSON.parse(fs.readFileSync(process.env.UNHUSK_JOB, "utf8"));
delete process.env.UNHUSK_JOB;
const START = Date.parse(job.clock);
const clock = fs.readFileSync(path.join(here, "clock.js"), "utf8").replace("__START__", String(START));
const look = fs.readFileSync(path.join(here, "look.js"), "utf8");
const exit = app.exit.bind(app);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => process.stdout.write(`unhusk ${JSON.stringify(m)}\n`);
const quit = (code, m) => {
  say(m);
  exit(code);
};
process.on("uncaughtException", (e) => quit(1, { error: `the app's main process threw: ${e.stack}` }));

// Nothing the app does while recording leaves this process: links, dialogs and quitting are noted.
const effects = [];
const note = (kind, detail) => effects.push({ kind, ...detail });
shell.openExternal = async (url) => note("open-url", { url: String(url) });
shell.openPath = async (p) => (note("open-path", { path: String(p) }), "");
shell.showItemInFolder = (p) => note("show-in-folder", { path: String(p) });
shell.beep = () => note("beep", {});
shell.trashItem = async (p) => note("trash", { path: String(p) });
const { clipboard, ipcMain, autoUpdater } = electron;
const copied = {};
for (const [k, what] of Object.entries({ Text: "text", HTML: "html", RTF: "rtf", Bookmark: "bookmark", FindText: "find text", Image: "image" })) {
  if (!clipboard[`write${k}`]) continue;
  clipboard[`write${k}`] = (v) => ((copied[k] = v), note("copy", { message: k === "Image" ? "an image" : `${what}: ${String(v).slice(0, 200)}` }));
  const read = clipboard[`read${k}`]?.bind(clipboard);
  if (read) clipboard[`read${k}`] = (...a) => copied[k] ?? (k === "Image" ? read(...a) : "");
}
clipboard.write = (d) => (Object.assign(copied, { Text: d.text, HTML: d.html }), note("copy", { message: `text: ${String(d.text ?? "").slice(0, 200)}` }));
clipboard.clear = () => Object.keys(copied).forEach((k) => delete copied[k]);
for (const m of ["checkForUpdates", "quitAndInstall"]) autoUpdater[m] = () => note("update", {});
autoUpdater.setFeedURL = () => {};
app.relaunch = () => note("relaunch", {});
// How many questions from pages the main process is still answering.
let asked = 0;
for (const m of ["handle", "handleOnce"]) {
  const old = ipcMain[m].bind(ipcMain);
  ipcMain[m] = (channel, fn) => old(channel, async (...a) => {
    asked++;
    try {
      return await fn(...a);
    } finally {
      asked--;
    }
  });
}
const opts = (a) => a.find((x) => x && !(x instanceof electron.BrowserWindow)) ?? {};
dialog.showMessageBox = async (...a) => (note("message-box", { message: opts(a).message ?? "" }), { response: 0, checkboxChecked: false });
dialog.showMessageBoxSync = (...a) => (note("message-box", { message: opts(a).message ?? "" }), 0);
dialog.showErrorBox = (title, message) => note("error-box", { title, message });
dialog.showOpenDialog = async () => (note("open-dialog", {}), { canceled: true, filePaths: [] });
dialog.showOpenDialogSync = () => (note("open-dialog", {}), undefined);
dialog.showSaveDialog = async () => (note("save-dialog", {}), { canceled: true });
dialog.showSaveDialogSync = () => (note("save-dialog", {}), undefined);
electron.Notification.prototype.show = function () {
  note("notification", { title: this.title, body: this.body });
};
app.quit = () => note("quit", {});
app.exit = () => note("quit", {});
app.setLoginItemSettings = () => {};
app.setAsDefaultProtocolClient = () => true;
app.requestSingleInstanceLock = () => true;
electron.globalShortcut.register = () => true;

const trays = new Set();
const { Tray } = electron;
for (const m of ["setToolTip", "setContextMenu", "setImage", "setTitle"]) {
  const old = Tray.prototype[m];
  Tray.prototype[m] = function (...a) {
    trays.add(this);
    return old.apply(this, a);
  };
}
Tray.prototype.on = function (...a) {
  trays.add(this);
  return EventEmitter.prototype.on.apply(this, a);
};

app.dock?.hide();
app.setPath("userData", job.profile);
app.setPath("sessionData", job.profile);
electron.nativeTheme.themeSource = job.dark ? "dark" : "light";

const reach = [];
const thrown = [];
const ready = new WeakMap();
const loading = new WeakMap(); // Requests under way, per page.
const hosts = new Set();
const windows = [];
app.on("browser-window-created", (_e, win) => {
  windows.push(win);
  win.on("closed", () => windows.splice(windows.indexOf(win), 1));
  // On Linux there is no screen to show it on (see record.js), and a hidden window is never drawn.
  if (process.platform === "linux") win.showInactive();
  for (const m of ["show", "showInactive", "focus", "maximize", "setFullScreen", "moveTop", "restore"]) win[m] = () => {};
  if (process.platform !== "linux") {
    win.setOpacity?.(0);
    win.hide();
  } else win.hide = win.minimize = () => {};
  win.isVisible = () => true;
});
app.on("web-contents-created", (_e, wc) => {
  if (!["window", "browserView", "webview"].includes(wc.getType())) return;
  wc.setAudioMuted(true);
  wc.on("did-fail-load", (_e, code, why, url, main) => main && code !== -3 && quit(1, { error: `the window could not load ${url}: ${why}. If the app needs a development server or a build step, run that first` }));
  wc.on("render-process-gone", (_e, d) => d.reason !== "clean-exit" && quit(1, { error: `the page crashed: ${d.reason}` }));
  const load = wc.loadURL.bind(wc);
  const prepare = (async () => {
    await load("about:blank");
    wc.setBackgroundThrottling(false);
    const d = wc.debugger;
    d.attach("1.3");
    const open = new Set();
    loading.set(wc, open);
    d.on("message", (_e, m, p) => {
      if (m === "Network.requestWillBeSent") {
        open.add(p.requestId);
        if (/^(https?|wss?):/.test(p.request.url)) hosts.add(new URL(p.request.url).host);
      } else if (m === "Network.loadingFinished" || m === "Network.loadingFailed") open.delete(p.requestId);
    });
    await d.sendCommand("Page.enable");
    const heard = {};
    d.on("message", (_e, m, p) => heard[m]?.(p));
    heard["Runtime.exceptionThrown"] = (p) => thrown.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    await d.sendCommand("Runtime.enable");
    // The port is asked for reduced motion too, so both sides skip the same animations.
    await d.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    reach.push(await startReach((m, p) => d.sendCommand(m, p), (m, f) => (heard[m] = f)));
    await d.sendCommand("Network.enable");
    await d.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: clock });
    await d.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await d.sendCommand("Emulation.setLocaleOverride", { locale: job.locale }).catch(() => {});
    await d.sendCommand("Emulation.setTimezoneOverride", { timezoneId: job.timezone });
    await d.sendCommand("Emulation.setDeviceMetricsOverride", { width: job.width, height: job.height, deviceScaleFactor: job.scale, mobile: false });
  })();
  ready.set(wc, prepare);
  wc.loadURL = async (...a) => {
    await prepare;
    return load(...a);
  };
  wc.openDevTools = () => {};
  wc.setWindowOpenHandler(({ url }) => (note("open-url", { url }), { action: "deny" }));
});

const js = (wc, code) => wc.debugger.sendCommand("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true, userGesture: true }).then((r) => {
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
});
const cdp = (wc, m, p) => wc.debugger.sendCommand(m, p);

async function mainWindow() {
  for (let i = 0; i < 100; i++) {
    if (i === 20 && !windows.length) for (const t of trays) t.emit("click", {}, { x: 0, y: 0, width: 22, height: 22 }, { x: 0, y: 0 });
    const win = windows.find((w) => !w.webContents.isLoading() && !/^(about:blank)?$/.test(w.webContents.getURL()) && (!job.window || w.webContents.getURL().includes(job.window)));
    if (win) return win.webContents;
    await nap(100);
  }
  throw new Error(`no window opened within 10 s (${windows.length} created, ${trays.size} tray icons). Set "window" in unhusk.json if the app has several.`);
}

/** Files, fonts and replies from the main process arrive in real time, so this waits for them. */
async function settle(wc) {
  const open = loading.get(wc);
  for (let quiet = 0, i = 0; quiet < 3 && i < 200; i++) {
    await nap(20);
    await js(wc, "__unhusk.settle()");
    quiet = open.size || asked ? 0 : quiet + 1;
  }
  await js(wc, "document.fonts.ready.then(() => __unhusk.settle())");
  // A blinking caret runs on the real clock, so it is left out.
  await js(wc, "if (!window.__unhuskCaret) { const s = new CSSStyleSheet(); s.replaceSync('*{caret-color:transparent!important}'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; window.__unhuskCaret = true; }");
}

async function point(wc, selector, name) {
  const p = await js(wc, `(() => { const find = (root) => { const hit = root.querySelector(${JSON.stringify(selector)}); if (hit) return hit; for (const x of root.querySelectorAll("*")) if (x.shadowRoot) { const y = find(x.shadowRoot); if (y) return y; } return null; }; const e = find(document); if (!e) return null; e.scrollIntoView({ block: "nearest", inline: "nearest" }); const r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; let h = document.elementFromPoint(x, y); while (h?.shadowRoot && h !== e) { const i = h.shadowRoot.elementFromPoint(x, y); if (!i || i === h) break; h = i; } return { x, y, hit: !!h && (e.contains(h) || h.contains(e)), over: h && h.tagName.toLowerCase() + (h.id ? "#" + h.id : "") }; })()`);
  if (!p) throw new Error(`target "${name}": nothing matches ${selector}`);
  if (!p.hit) throw new Error(`target "${name}" (${selector}) is covered by ${p.over ?? "nothing (off screen)"}`);
  return p;
}

const TYPED = { Enter: "\r", Space: " " };
/** One key, down and up, as a keyboard sends it, so that handlers for keys run and not only for input. */
async function key(wc, name) {
  const text = TYPED[name] ?? (KEYS[name] ? undefined : name);
  const upper = name.toUpperCase();
  const e = {
    key: name === "Space" ? " " : name,
    code: KEYS[name] ? name : /^[A-Z]$/.test(upper) ? `Key${upper}` : /^\d$/.test(name) ? `Digit${name}` : name === " " ? "Space" : "",
    windowsVirtualKeyCode: KEYS[name] ?? (/^[A-Z0-9 ]$/.test(upper) ? upper.charCodeAt(0) : 0),
  };
  await cdp(wc, "Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...e });
  await cdp(wc, "Input.dispatchKeyEvent", { type: "keyUp", ...e });
}

async function act(wc, step) {
  const mouse = (type, x, y, o = {}) => cdp(wc, "Input.dispatchMouseEvent", { type, x, y, ...o });
  if (step.do === "click" || step.do === "double-click") {
    const { x, y } = await point(wc, step.selector, step.target);
    await mouse("mouseMoved", x, y);
    for (let n = 1; n <= (step.do === "click" ? 1 : 2); n++) {
      await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: n });
      await mouse("mouseReleased", x, y, { button: "left", clickCount: n });
    }
  } else if (step.do === "hover") {
    const { x, y } = await point(wc, step.selector, step.target);
    await mouse("mouseMoved", x, y);
  } else if (step.do === "type") {
    for (const c of step.text) await key(wc, c === "\n" ? "Enter" : c);
  } else if (step.do === "press") {
    await key(wc, step.key);
  }
  // An action takes a moment, as it does for a person. The port is given the same moment.
  await js(wc, `__unhusk.advance(${step.ms})`);
}

async function observe(wc, file) {
  await settle(wc);
  const seen = await js(wc, look);
  const { data } = await cdp(wc, "Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  if (file) fs.writeFileSync(file, Buffer.from(data, "base64"));
  const page = await js(wc, "({ effects: __unhusk.effects.splice(0), errors: __unhusk.errors.splice(0) })");
  return { ...seen, effects: [...effects.splice(0), ...page.effects], errors: [...thrown.splice(0), ...page.errors] };
}

async function run() {
  const wc = await mainWindow();
  await ready.get(wc);
  await settle(wc);
  const out = [await observe(wc, job.shots && path.join(job.shots, "0.png"))];
  if (job.list)
    return quit(0, {
      done: await js(wc, `[...document.querySelectorAll("a,button,input,textarea,select,summary,[role=button],[role=tab],[role=checkbox],[role=menuitem],[onclick],[tabindex]")].filter((e) => e.checkVisibility()).map((e) => ({ tag: e.tagName.toLowerCase(), id: e.id, label: (e.getAttribute("aria-label") || e.title || e.innerText || e.placeholder || e.name || "").replace(/[\\uE000-\\uF8FF]/g, "").replace(/\\s+/g, " ").trim(), path: (function p(e) { if (e.id) return "#" + CSS.escape(e.id); const q = e.parentElement; if (!q) return e.tagName.toLowerCase(); const n = [...q.children].filter((c) => c.tagName === e.tagName); return p(q) + " > " + e.tagName.toLowerCase() + (n.length > 1 ? ":nth-of-type(" + (n.indexOf(e) + 1) + ")" : ""); })(e) }))`),
      look: out[0], size: [wc.getOwnerBrowserWindow().getContentSize()],
    });
  for (const [i, step] of job.steps.entries()) {
    try {
      await act(wc, step);
      out.push(await observe(wc, path.join(job.shots, `${i + 1}.png`)));
    } catch (e) {
      throw new Error(`step ${i + 1} (${step.raw}): ${e.message}`);
    }
  }
  fs.writeFileSync(job.out, JSON.stringify(out));
  const root = fs.realpathSync(job.app).split(path.sep).join("/") + "/";
  const ran = {};
  for (const take of reach) for (const [k, v] of Object.entries(await take(root).catch(() => ({})))) ran[k] = ran[k] || v;
  quit(0, { done: true, reach: ran, hosts: [...hosts].sort(), versions: { electron: process.versions.electron, chrome: process.versions.chrome } });
}

setTimeout(() => quit(1, { error: `timed out after ${job.timeout / 1000} s` }), job.timeout);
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
  reach.push(await startReach((m, p) => session.post(m, p), (m, f) => session.on(m, (e) => f(e.params))));
  try {
    require(main);
  } catch (e) {
    if (e.code !== "ERR_REQUIRE_ESM" && e.code !== "ERR_REQUIRE_ASYNC_MODULE") throw e;
    // Electron is not ready until this file ends. An app that waits for "ready" while it loads
    // would hang here, so after half a second it finishes loading on its own.
    const loaded = import(pathToFileURL(main)).catch((e) => quit(1, { error: `the app's main process threw: ${e.stack}` }));
    await Promise.race([loaded, nap(500)]);
  }
}
app.whenReady().then(run).catch((e) => quit(1, { error: e.message }));
