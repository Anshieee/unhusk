// One page of the app. This gets it ready before its first file loads, moves its clock, clicks and
// types in it, and says what it shows.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { KEYS } from "../plan.js";
import { holdShell, note, noteLink, noted } from "./held.js";
import { startReach } from "./reach.js";

const electron = createRequire(import.meta.url)("electron");
const { app, ipcMain } = electron;
const file = (name) => fs.readFileSync(path.join(import.meta.dirname, name), "utf8");
const [CLOCK, INSIDE, LOOK] = ["clock.js", "inside.js", "look.js"].map(file);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/** What an evaluation says when the page it was sent to is being replaced by another. */
const GONE = /navigated or closed|context was destroyed|Cannot find (default execution )?context|__unhusk is not defined/;

/** What was seen of all pages and of the main process. */
export const seen = { hosts: new Set(), thrown: [], reach: [] };
let now = 0; // Milliseconds the app has lived on the fake clock.
/** Questions from pages that the main process is still answering. */
const asking = new Set();
function count(ipc) {
  for (const m of ["handle", "handleOnce"]) {
    const old = ipc[m].bind(ipc);
    ipc[m] = (channel, fn) => old(channel, async (...a) => {
      const question = {};
      asking.add(question);
      try {
        return await fn(...a);
      } finally {
        asking.delete(question);
      }
    });
  }
}

/** Puts the clock into every preload, before the app's own. `job` is the recording's settings. */
export function prepareAll(job) {
  count(ipcMain);
  ipcMain.on("unhusk-note", (_e, kind, detail) => note(kind, detail));
  // A page that is left says when, so that the next one goes on from there.
  ipcMain.on("unhusk-time", (e, left = 0) => (e.returnValue = now = Math.max(now, left)));
  const preload = path.join(job.profile, "..", "preload.cjs");
  fs.writeFileSync(preload, `const electron = require("electron"), { ipcRenderer } = electron;
const note = (kind, detail) => ipcRenderer.send("unhusk-note", kind, detail);
(${CLOCK})(${Date.parse(job.clock)}, { note, time: ipcRenderer.sendSync("unhusk-time"), left: (time) => ipcRenderer.sendSync("unhusk-time", time) });
(${INSIDE})();
(${holdShell})(electron, note);
`);
  app.on("session-created", (s) => {
    s.registerPreloadScript ? s.registerPreloadScript({ type: "frame", filePath: preload }) : s.setPreloads([...s.getPreloads(), preload]);
    // Without a path, Electron asks the person for one.
    s.on("will-download", (_e, item) => {
      note("download", { path: item.getFilename() });
      item.setSavePath(path.join(job.profile, "..", "downloaded"));
    });
  });
}

export class Page {
  constructor(wc, job, quit) {
    Object.assign(this, { wc, job, open: new Set(), frames: new Set(), late: false });
    if (wc.ipc) count(wc.ipc);
    wc.setAudioMuted(true);
    wc.on("did-fail-load", (_e, code, why, url, main) => main && code !== -3 && quit(1, { error: `the window could not load ${url}: ${why}. If the app needs a development server or a build step, run that first` }));
    wc.on("render-process-gone", (_e, d) => d.reason !== "clean-exit" && quit(1, { error: `the page crashed: ${d.reason}` }));
    const load = wc.loadURL.bind(wc);
    this.ready = this.prepare(load);
    wc.loadURL = async (...a) => {
      await this.ready;
      return load(...a);
    };
    wc.openDevTools = () => {};
    wc.print = () => note("print");
    // mailto: and the like leave the app for another one.
    wc.on("will-navigate", (e, url) => {
      const scheme = new URL(url).protocol.slice(0, -1), { protocol } = wc.session;
      if (/^(https?|file|about|data|blob)$/.test(scheme) || (protocol.isProtocolHandled ?? protocol.isProtocolRegistered).call(protocol, scheme)) return;
      e.preventDefault();
      noteLink(url);
    });
    const answer = wc.setWindowOpenHandler.bind(wc);
    // A window that a page opens is made by Electron itself, so it is told here to stay hidden.
    wc.setWindowOpenHandler = (theirs) => answer((details) => {
      const said = theirs(details);
      if (said?.action !== "allow") return said;
      note("open-window", { url: details.url });
      return { ...said, overrideBrowserWindowOptions: { ...said.overrideBrowserWindowOptions, show: false, opacity: 0, fullscreen: false, kiosk: false } };
    });
    answer(({ url }) => (note("open-url", { url }), { action: "deny" }));
  }

  cdp(method, params) {
    return this.wc.debugger.sendCommand(method, params);
  }

  /** The clock can only be put into a page that exists, so an empty one is loaded first. The app
   *  must not notice: it hears nothing of that page, and its preload does not run there. */
  async blank(load) {
    const { wc } = this, { emit } = wc;
    const preloads = ["_getPreloadScript", "_getPreloadPaths"].filter((m) => wc[m]);
    for (const m of preloads) wc[m] = () => (m === "_getPreloadPaths" ? [] : null);
    await new Promise((done) => {
      wc.emit = function (name, ...a) {
        if (!/^(did-|dom-ready|page-title)/.test(name)) return emit.call(this, name, ...a);
        if (name === "did-stop-loading") done();
        return false;
      };
      load("about:blank").catch(() => {});
    });
    for (const m of ["emit", ...preloads]) delete wc[m];
    wc.once("did-navigate", () => wc.navigationHistory?.removeEntryAtIndex?.(0));
  }

  async prepare(load) {
    const { wc, job, open, frames } = this;
    await this.blank(load);
    wc.setBackgroundThrottling(false);
    wc.debugger.attach("1.3");
    const heard = {};
    wc.debugger.on("message", (_e, method, p) => heard[method]?.(p));
    let primed = false;
    heard["Runtime.exceptionThrown"] = (p) => primed && seen.thrown.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    // Frames inside the page have a clock of their own, which is moved along with the page's.
    heard["Runtime.executionContextCreated"] = ({ context: c }) => {
      if (!c.auxData?.isDefault || c.auxData.frameId === top) return;
      frames.add(c.id);
      this.js(`globalThis.__unhusk?.start(${now})`, c.id).catch(() => {});
    };
    heard["Runtime.executionContextDestroyed"] = (p) => frames.delete(p.executionContextId);
    heard["Runtime.executionContextsCleared"] = () => frames.clear();
    // A worker's own script has no loader, and its end is not reported here.
    heard["Network.requestWillBeSent"] = (p) => {
      if (p.loaderId) open.add(p.requestId);
      if (/^https?:/.test(p.request.url)) seen.hosts.add(new URL(p.request.url).host);
    };
    heard["Network.webSocketCreated"] = (p) => seen.hosts.add(new URL(p.url).host);
    heard["Network.loadingFinished"] = heard["Network.loadingFailed"] = (p) => open.delete(p.requestId);
    heard["Page.fileChooserOpened"] = () => note("open-dialog");
    await this.cdp("Page.enable");
    const top = (await this.cdp("Page.getFrameTree")).frameTree.frame.id;
    await this.cdp("Runtime.enable");
    // The port is asked for reduced motion too, so both sides skip the same animations.
    await this.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    seen.reach.push(await startReach((m, p) => this.cdp(m, p), (m, f) => (heard[m] = f)));
    await this.cdp("Network.enable");
    await this.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
    await this.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(${CLOCK})(${Date.parse(job.clock)});\n(${INSIDE})();` });
    await this.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await this.cdp("Emulation.setLocaleOverride", { locale: job.locale }).catch(() => {});
    await this.cdp("Emulation.setTimezoneOverride", { timezoneId: job.timezone });
    await this.cdp("Emulation.setDeviceMetricsOverride", { width: job.width, height: job.height, deviceScaleFactor: job.scale, mobile: false });
    primed = true;
  }

  /** Runs code in the page, or in one of its frames. */
  async js(code, contextId) {
    const r = await this.cdp("Runtime.evaluate", { expression: code, contextId, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  /** Asks the page's clock for something, and the clocks of its frames. False when the page went away. */
  async clock(call) {
    try {
      await this.js(`__unhusk.${call}`);
    } catch (e) {
      if (GONE.test(e.message)) return false;
      throw e;
    }
    for (const id of [...this.frames]) await this.js(`globalThis.__unhusk?.${call}`, id).catch(() => {});
    return true;
  }

  /**
   * Replies, files and a change of page arrive in real time. The fake clock stands still while this
   * waits for them. Says whether there was anything to wait for.
   */
  async arrive() {
    let any = false;
    for (let quiet = 0, i = 0; quiet < 3 && i < 300; i++) {
      await nap(10);
      const busy = this.open.size || asking.size || this.wc.isLoadingMainFrame();
      const there = await this.clock("flush()");
      quiet = there && !busy ? quiet + 1 : 0;
      any ||= !quiet;
      if (i < 299) continue;
      // Something that never ends, such as an event stream. It is not waited for again.
      this.late = true;
      this.open.clear();
      asking.clear();
    }
    return any;
  }

  async settle() {
    await this.arrive();
    // A fixed number of frames, however long the replies took, so that two recordings are the same.
    for (let i = 0; i < 20; i++) {
      const there = await this.clock("settle()");
      if (!(await this.arrive()) && there) break;
    }
    await this.js("document.fonts.ready.then(() => __unhusk.settle())");
    // A blinking caret runs on the real clock, so it is left out.
    await this.js("if (!window.__unhuskCaret) { const s = new CSSStyleSheet(); s.replaceSync('*{caret-color:transparent!important}'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; window.__unhuskCaret = true; }");
  }

  /** Lets time pass. A page that opens on the way goes on from where the one before it was left. */
  async pass(ms) {
    const end = now + ms;
    for (let there = false; now < end; ) {
      // With frames, everyone takes a small step in turn.
      const step = this.frames.size ? Math.min(end - now, Math.max(100, Math.ceil(ms / 500))) : end - now;
      there = (there || (await this.clock(`start(${now})`))) && (await this.clock(`advance(${step})`));
      if (there) now += step;
      else await this.arrive();
    }
  }

  async point(selector, name) {
    const p = await this.js(`(() => {
      const find = (root) => {
        const hit = root.querySelector(${JSON.stringify(selector)});
        if (hit) return hit;
        for (const x of root.querySelectorAll("*")) {
          const y = x.shadowRoot && find(x.shadowRoot);
          if (y) return y;
        }
        return null;
      };
      const e = find(document);
      if (!e) return null;
      e.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (!e.checkVisibility({ visibilityProperty: true })) return { hidden: true };
      // A link that goes over two lines is pointed at on its first.
      const r = e.getClientRects()[0] ?? e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      let h = document.elementFromPoint(x, y);
      while (h?.shadowRoot && h !== e) {
        const i = h.shadowRoot.elementFromPoint(x, y);
        if (!i || i === h) break;
        h = i;
      }
      const through = getComputedStyle(e).pointerEvents === "none" && h?.contains(e);
      return { x, y, panel: e.matches("select:not([multiple], [size]), input[type=color]") && e.localName, hit: !!h && (e.contains(h) || through), over: h && h.tagName.toLowerCase() + (h.id ? "#" + h.id : "") };
    })()`);
    if (!p) throw new Error(`target "${name}": nothing matches ${selector}`);
    if (p.hidden) throw new Error(`target "${name}" (${selector}) is hidden`);
    if (!p.hit) throw new Error(`target "${name}" (${selector}) is covered by ${p.over ?? "nothing (off screen)"}`);
    return p;
  }

  /** One key, down and up, as a keyboard sends it, so that handlers for keys run and not only for input. */
  async key(name) {
    const text = { Enter: "\r", Space: " " }[name] ?? (KEYS[name] ? undefined : name);
    const upper = name.toUpperCase();
    const e = {
      key: name === "Space" ? " " : name,
      code: KEYS[name] ? name : /^[A-Z]$/.test(upper) ? `Key${upper}` : /^\d$/.test(name) ? `Digit${name}` : name === " " ? "Space" : "",
      windowsVirtualKeyCode: KEYS[name] ?? (/^[A-Z0-9 ]$/.test(upper) ? upper.charCodeAt(0) : 0),
    };
    await this.cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...e });
    await this.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...e });
  }

  async act(step) {
    const mouse = (type, x, y, o = {}) => this.cdp("Input.dispatchMouseEvent", { type, x, y, ...o });
    if (step.target) {
      const { x, y, panel } = await this.point(step.selector, step.target);
      if (panel && step.do !== "hover") throw new Error(`target "${step.target}" opens a panel of the system, which unhusk cannot see.${panel === "select" ? ' Go to it with "press Tab" and type the first letters of the option' : ""}`);
      await mouse("mouseMoved", x, y);
      for (let n = 1; n <= { click: 1, "double-click": 2, hover: 0 }[step.do]; n++) {
        await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: n });
        await mouse("mouseReleased", x, y, { button: "left", clickCount: n });
      }
    } else if (step.do === "type") {
      for (const c of step.text) await this.key(c === "\n" ? "Enter" : c);
    } else if (step.do === "press") {
      await this.key(step.key);
    }
    // What the input set off comes first, however long it really takes. Then an action takes a
    // moment, as it does for a person. The port is given the same moment.
    await this.arrive();
    await this.pass(step.ms);
  }

  async observe(picture) {
    await this.settle();
    const shown = await this.js(LOOK);
    const { data } = await this.cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    if (picture) fs.writeFileSync(picture, Buffer.from(data, "base64"));
    const page = await this.js("({ effects: __unhusk.effects.splice(0), errors: __unhusk.errors.splice(0) })");
    const { late } = this;
    this.late = false;
    return { ...shown, effects: [...noted(), ...page.effects], errors: [...seen.thrown.splice(0), ...page.errors], late: late || undefined };
  }
}
