// Shows one window while it starts, and closes it when the right one is there.
const { app, BrowserWindow } = require("electron");
const page = (name) => `data:text/html,<title>${name}</title><p>${name}</p>`;

app.whenReady().then(() => {
  const splash = new BrowserWindow();
  splash.loadURL(page("Starting"));
  splash.webContents.once("did-finish-load", () => setTimeout(() => {
    const win = new BrowserWindow({ show: false });
    win.once("ready-to-show", () => {
      win.show();
      splash.close();
    });
    win.loadURL(page("Main"));
  }, 1000));
});
