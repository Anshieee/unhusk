// Touches everything the recorder must see, hold back or wait for.
const { app, BrowserWindow, clipboard, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

app.whenReady().then(() => {
  ipcMain.handle("slow", async () => {
    await new Promise((r) => setTimeout(r, 300));
    return "Answered";
  });
  ipcMain.on("reach", () => {
    clipboard.writeText("copied by the app");
    shell.trashItem(path.join(__dirname, "main.js"));
    app.relaunch();
    for (const dir of [os.homedir(), app.getPath("home")]) fs.writeFileSync(path.join(dir, "unhusk-recorder-exam.txt"), "");
  });
  const win = new BrowserWindow({ width: 300, height: 480, useContentSize: true, webPreferences: { preload: path.join(__dirname, "preload.js") } });
  win.loadFile("index.html");
});
