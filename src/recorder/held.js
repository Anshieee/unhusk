// What an app may not do while it is recorded: show a window, open a link, touch the clipboard,
// restart. It is noted instead.
import Module, { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import * as esm from "./esm.js";

const electron = createRequire(import.meta.url)("electron");
const { app, autoUpdater, dialog, Menu } = electron;

const effects = [];
export const note = (kind, detail = {}) => void effects.push({ kind, ...detail });
/** What was noted since the last time. */
export const noted = () => effects.splice(0);
/** A link that a page goes to. Many apps open it themselves when they hear of it, which counts once. */
export const noteLink = (url) => queueMicrotask(() => effects.at(-1)?.url === url || note("open-url", { url }));

/** Tray icons that no one sees. A menu bar app opens its window when its icon is clicked. */
export const trays = new Set();
class Tray extends EventEmitter {
  constructor() {
    super();
    trays.add(this);
  }
  destroy() {
    trays.delete(this);
  }
  isDestroyed() {
    return !trays.has(this);
  }
  getBounds() {
    return { x: 0, y: 0, width: 22, height: 22 };
  }
}

/**
 * What every window is told, so that nothing takes the keyboard from the person. On Linux the only
 * screen is in memory (see record.js), and a window that is hidden or see-through is never drawn.
 */
export const UNSEEN = { ...(process.platform === "linux" ? { show: true, opacity: 1 } : { show: false, opacity: 0 }), fullscreen: false, kiosk: false, simpleFullscreen: false };
/** The windows that the app believes to be on screen. The last one has the focus. */
const front = new Set();
/** Every window that the app has shown and not closed, the first one first. */
export const shown = new Set();
/** Tells a window what it would hear. An app often begins to listen right after, so it hears of it a moment later. */
const tell = (win, ...events) => setImmediate(() => win.isDestroyed() || events.forEach((e) => win.emit(e)));
const hidden = (Window, check) => new Proxy(Window, {
  construct(target, [options], self) {
    check?.();
    const win = Reflect.construct(target, [{ ...options, ...UNSEEN }], self);
    options?.show === false ? [front, shown].forEach((s) => s.delete(win)) : tell(win, "show", "focus");
    return win;
  },
});

/** Keeps a window hidden, while the app believes that it is not. */
function holdWindow(win) {
  const show = (focus) => () => {
    const events = [front.has(win) ? "" : "show", focus && [...front].at(-1) !== win ? "focus" : ""].filter(Boolean);
    front.delete(win);
    front.add(win);
    shown.add(win);
    tell(win, ...events);
  };
  for (const s of [front, shown]) {
    s.add(win);
    win.on("closed", () => s.delete(win));
  }
  if (process.platform !== "linux") win.hide();
  Object.assign(win, {
    show: show(true), focus: show(true), restore: show(true), showInactive: show(false),
    hide: () => front.delete(win) && tell(win, "hide"),
    isVisible: () => front.has(win),
    isFocused: () => [...front].at(-1) === win,
  });
  for (const m of ["minimize", "maximize", "previewFile"]) win[m] = () => note("window", { message: m === "previewFile" ? "preview" : m });
  for (const m of ["setFullScreen", "setSimpleFullScreen", "setKiosk"]) win[m] = (on) => on && note("window", { message: "full screen" });
  for (const m of ["blur", "setOpacity", "moveTop", "moveAbove", "setParentWindow", "setVisibleOnAllWorkspaces", "flashFrame", "showAllTabs", "selectNextTab", "selectPreviousTab", "mergeAllWindows", "moveTabToNewWindow", "toggleTabBar", "addTabbedWindow"]) if (win[m]) win[m] = () => {};
  // The empty page that the recorder loads first is ready too, but the app's is not (see page.js).
  const { emit } = win;
  win.emit = function (name, ...a) {
    return name === "ready-to-show" && /^(about:blank)?$/.test(win.webContents.getURL()) ? false : emit.call(this, name, ...a);
  };
}

/** What Electron exports cannot be replaced, so the app gets a stand-in that differs where it has to. */
function standIn(quit) {
  for (const m of Object.getOwnPropertyNames(electron.Tray.prototype)) Tray.prototype[m] ??= () => {};
  const ours = {
    Tray,
    BrowserWindow: hidden(electron.BrowserWindow),
    BaseWindow: electron.BaseWindow && hidden(electron.BaseWindow, () => quit(1, { error: 'the app opens a BaseWindow, which unhusk cannot record yet. "page" in unhusk.json records an HTML file without the main process' })),
  };
  const stand = new Proxy(electron, { get: (real, k) => ours[k] ?? real[k] });
  const load = Module._load;
  Module._load = function (id, ...rest) {
    return /^electron(\/main|\/common)?$/.test(id) ? stand : load.call(this, id, ...rest);
  };
  const names = Object.keys(electron);
  if (Module.registerHooks) {
    esm.initialize(names);
    Module.registerHooks(esm);
  } else Module.register?.("./esm.js", { parentURL: import.meta.url, data: names });
}

/** The text on the clipboard that the whole app shares. The person's is neither read nor written. */
let text = "";
export const board = { get: () => text, set: (t) => void (text = String(t)) };

/** Links, files and the clipboard. Its text also goes into every preload, so it uses only what it is given. */
export function holdShell({ clipboard, nativeImage, shell }, note, board) {
  if (shell)
    Object.assign(shell, {
      openExternal: async (url) => note("open-url", { url: String(url) }),
      openPath: async (p) => (note("open-path", { path: String(p) }), ""),
      showItemInFolder: (p) => note("show-in-folder", { path: String(p) }),
      trashItem: async (p) => note("trash", { path: String(p) }),
      beep: () => note("beep"),
    });
  if (!clipboard) return;
  const kept = new Map(), none = { Bookmark: { title: "", url: "" }, Image: nativeImage.createEmpty() };
  for (const [k, what] of Object.entries({ HTML: "html", RTF: "rtf", Bookmark: "bookmark", FindText: "find text", Image: "image" })) {
    clipboard[`write${k}`] = (v) => (kept.set(k, v), note("copy", { message: k === "Image" ? "an image" : `${what}: ${String(v).slice(0, 200)}` }));
    clipboard[`read${k}`] = () => kept.get(k) ?? none[k] ?? "";
  }
  const writeText = (t) => (board.set(t), note("copy", { message: `text: ${String(t).slice(0, 200)}` }));
  Object.assign(clipboard, {
    writeText,
    readText: () => board.get(),
    write: (d) => (kept.set("HTML", d.html), writeText(d.text ?? "")),
    writeBuffer: (format) => note("copy", { message: format }),
    clear: () => (kept.clear(), board.set("")),
    read: () => "",
    readBuffer: () => Buffer.alloc(0),
    availableFormats: () => (board.get() ? ["text/plain"] : []),
    has: () => false,
  });
}

/** Lets a file that the app downloads end up in the temporary folder, wherever the app wants it. */
export function divert(item, file) {
  let wanted = "";
  item.setSavePath(file);
  Object.assign(item, { setSavePath: (p) => void (wanted = p), getSavePath: () => wanted, setSaveDialogOptions() {} });
  Object.defineProperty(item, "savePath", { get: () => wanted, set: (p) => (wanted = p) });
}

export function hold(quit) {
  standIn(quit);
  holdShell(electron, note, board);
  // A second lock on macOS: an app that may not be activated cannot come to the front.
  app.dock?.hide();
  app.setActivationPolicy?.("prohibited");
  if (app.dock) app.dock.show = async () => {};
  // Calls that would show something or change this computer, and whose answer no app waits for.
  for (const m of ["focus", "show", "hide", "setActivationPolicy", "showEmojiPanel", "setLoginItemSettings", "addRecentDocument", "clearRecentDocuments", "setUserActivity", "setJumpList", "setUserTasks"]) if (app[m]) app[m] = () => {};
  app.on("browser-window-created", (_e, win) => holdWindow(win));
  electron.BrowserWindow.getFocusedWindow = () => [...front].at(-1) ?? null;
  electron.webContents.getFocusedWebContents = () => [...front].at(-1)?.webContents ?? null;

  const opts = (a) => a.find((x) => x && !(x instanceof electron.BrowserWindow)) ?? {};
  dialog.showMessageBox = async (...a) => (note("message-box", { message: opts(a).message ?? "" }), { response: 0, checkboxChecked: false });
  dialog.showMessageBoxSync = (...a) => (note("message-box", { message: opts(a).message ?? "" }), 0);
  dialog.showErrorBox = (title, message) => note("error-box", { title, message });
  dialog.showOpenDialog = async () => (note("open-dialog"), { canceled: true, filePaths: [] });
  dialog.showOpenDialogSync = () => (note("open-dialog"), undefined);
  dialog.showSaveDialog = async () => (note("save-dialog"), { canceled: true });
  dialog.showSaveDialogSync = () => (note("save-dialog"), undefined);
  dialog.showCertificateTrustDialog = async () => note("message-box", { message: "trust a certificate" });
  electron.Notification.prototype.show = function () {
    note("notification", { title: this.title, body: this.body });
  };

  for (const m of ["checkForUpdates", "quitAndInstall"]) autoUpdater[m] = () => note("update");
  autoUpdater.setFeedURL = () => {};
  for (const m of ["quit", "exit"]) app[m] = () => note("quit");
  app.relaunch = () => note("relaunch");
  app.showAboutPanel = () => note("about-panel");
  app.moveToApplicationsFolder = () => false;
  Menu.prototype.popup = function () {
    note("menu", { message: this.items.map((i) => i.label).filter(Boolean).join(", ") });
  };
  Menu.sendActionToFirstResponder = () => {};
  if (electron.ShareMenu) electron.ShareMenu.prototype.popup = () => note("menu", { message: "Share" });
  for (const m of ["setAsDefaultProtocolClient", "removeAsDefaultProtocolClient", "requestSingleInstanceLock"]) app[m] = () => true;
  const { globalShortcut, systemPreferences } = electron, shortcuts = new Set();
  Object.assign(globalShortcut, {
    register: (k) => !!shortcuts.add(k), registerAll: (all) => all.forEach((k) => shortcuts.add(k)), isRegistered: (k) => shortcuts.has(k),
    unregister: (k) => void shortcuts.delete(k), unregisterAll: () => shortcuts.clear(),
  });
  // These ask the person for a permission or a finger.
  const refuse = (what, answer) => () => (note("permission", { message: what }), answer());
  Object.assign(systemPreferences, {
    askForMediaAccess: refuse("camera or microphone", async () => false),
    promptTouchID: refuse("Touch ID", () => Promise.reject(new Error("Authentication was canceled"))),
    isTrustedAccessibilityClient: () => false,
  });
  electron.desktopCapturer.getSources = refuse("screen recording", async () => []);
}
