// Asks for a name in one window, and goes on in another.
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

app.whenReady().then(() => {
  const open = (page, query) => {
    const win = new BrowserWindow({ webPreferences: { preload: path.join(__dirname, "preload.js") } });
    win.loadFile(page, { query });
    return win;
  };
  const login = open("login.html");
  ipcMain.on("sign-in", (_event, name) => {
    open("home.html", { name });
    login.close();
  });
});
