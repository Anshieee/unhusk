// Serves its page from an address of its own, and answers, sends and asks in every way that apps do.
const { app, BrowserWindow, clipboard, ipcMain, protocol, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

process.on("uncaughtException", (e) => console.error("handled:", e.message));
setTimeout(() => { throw new Error("handled by the app"); }, 300);
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const type = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };

app.whenReady().then(() => {
  protocol.handle("app", (r) => {
    const file = path.join(__dirname, new URL(r.url).pathname);
    return new Response(fs.readFileSync(file), { headers: { "content-type": type[path.extname(file)] } });
  });
  session.defaultSession.on("will-download", (_e, item) => item.setSavePath(path.join(__dirname, "downloaded.txt")));
  ipcMain.handle("ask", () => new Promise((r) => setTimeout(r, 5, new Date(2021, 1, 1))));
  ipcMain.on("search", (e) => setTimeout(() => e.reply("told", "found", "5 results"), 200));
  ipcMain.on("focused", () => BrowserWindow.getFocusedWindow().webContents.send("told", "focused", "has the focus"));
  ipcMain.on("copy", (e) => e.sender.copy());
  ipcMain.on("write", (e) => (clipboard.writeText("from the main process"), (e.returnValue = 0)));
  const win = new BrowserWindow({ width: 400, height: 600, show: false, webPreferences: { preload: path.join(__dirname, "preload.js") } });
  win.webContents.once("did-finish-load", () => setTimeout(() => win.webContents.send("told", "notes", "3 notes"), 150));
  win.on("show", () => win.webContents.send("told", "shown", "shown"));
  win.once("ready-to-show", () => win.show());
  win.loadURL("app://clock/index.html");
});
