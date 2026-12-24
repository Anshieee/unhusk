// The page has two helpers: a window that no one sees, which is there first, and a <webview>.
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

app.whenReady().then(async () => {
  const worker = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await worker.loadFile("worker.html");
  ipcMain.handle("sum", (_e, list) => new Promise((done) => {
    ipcMain.once("sum", (_e, sum) => done(sum));
    worker.webContents.send("sum", list);
  }));
  const win = new BrowserWindow({ webPreferences: { preload: path.join(__dirname, "preload.js"), webviewTag: true } });
  ipcMain.on("state", (_e, text) => win.webContents.send("state", text));
  win.loadFile("index.html");
});
