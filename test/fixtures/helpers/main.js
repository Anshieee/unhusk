// The page has helpers: a window that no one sees, which is there first, a <webview>, and a view over it.
const { app, BrowserWindow, ipcMain, session, WebContentsView } = require("electron");
const path = require("node:path");

app.whenReady().then(async () => {
  const worker = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await worker.loadFile("worker.html");
  ipcMain.handle("sum", (_e, list) => new Promise((done) => {
    ipcMain.once("sum", (_e, sum) => done(sum));
    worker.webContents.send("sum", list);
  }));
  // The window to record takes its time: first until it is there, and then to load.
  await new Promise((done) => setTimeout(done, 700));
  session.defaultSession.webRequest.onBeforeRequest((d, go) => setTimeout(go, d.url.endsWith("/index.html") ? 1200 : 0, {}));
  const win = new BrowserWindow({ webPreferences: { preload: path.join(__dirname, "preload.js"), webviewTag: true } });
  ipcMain.on("state", (_e, text) => win.webContents.send("state", text));
  win.loadFile("index.html");
  const view = new WebContentsView();
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 180, width: 300, height: 20 });
  view.webContents.loadFile("inner.html");
});
