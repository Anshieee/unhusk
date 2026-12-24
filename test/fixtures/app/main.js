// Touches everything the recorder must see, hold back or wait for.
const { app, BrowserWindow, clipboard, ipcMain, Menu, net, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const later = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(() => {
  ipcMain.handle("slow", async () => {
    await later(300);
    return "Answered";
  });
  ipcMain.handle("save", () => later(3));
  // Electron answers by itself when it has forgotten the question, which may be at any time.
  const kept = [];
  ipcMain.handle("never", (event) => new Promise(() => kept.push(event)));
  ipcMain.on("reach", () => {
    clipboard.writeText("copied by the app");
    shell.trashItem(path.join(__dirname, "main.js"));
    app.relaunch();
    Menu.buildFromTemplate([{ label: "Cut" }, { label: "Copy" }]).popup();
    for (const dir of [os.homedir(), app.getPath("home")]) fs.writeFileSync(path.join(dir, "unhusk-recorder-exam.txt"), "");
    // Nobody listens there. Asking is enough.
    http.get("http://127.0.0.1:48101").on("error", () => {});
    fetch("http://127.0.0.1:48102").catch(() => {});
    net.fetch("http://127.0.0.1:48103").catch(() => {});
  });
  ipcMain.on("nobody", () => app.quit());
  ipcMain.on("reject", () => Promise.reject(new Error("rejected on purpose")));
  ipcMain.on("throw", () => { throw new Error("thrown on purpose"); });
  const win = new BrowserWindow({ width: 300, height: 480, useContentSize: true, webPreferences: { preload: path.join(__dirname, "preload.js"), sandbox: false } });
  win.webContents.once("did-finish-load", () => win.webContents.send("told", "Told once"));
  win.once("ready-to-show", () => win.webContents.send("told", (win.webContents.navigationHistory?.canGoBack ? win.webContents.navigationHistory : win.webContents).canGoBack() ? "Not the first page" : "Ready"));
  win.webContents.setWindowOpenHandler(() => ({ action: "allow" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("mailto:")) return;
    event.preventDefault();
    shell.openExternal(url);
  });
  win.loadFile("index.html");
});
