// A window that is narrower than the one unhusk starts from, and a page that looks different in it.
const { app, BrowserWindow } = require("electron");
app.whenReady().then(() => new BrowserWindow({ width: 480, height: 320, useContentSize: true }).loadFile("index.html"));
