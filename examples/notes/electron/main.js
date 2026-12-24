import { app, BrowserWindow, ipcMain, Notification, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

const file = () => path.join(app.getPath("userData"), "notes.json");
const read = async () => JSON.parse(await fs.readFile(file(), "utf8").catch(() => "[]"));

ipcMain.handle("notes:read", read);
ipcMain.handle("notes:write", async (_e, notes) => {
  await fs.writeFile(file(), JSON.stringify(notes));
  if (notes.length && notes.every((n) => n.done)) new Notification({ title: "Notes", body: "All done" }).show();
});
ipcMain.handle("notes:help", () => shell.openExternal("https://www.electronjs.org"));

app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 360, height: 420, useContentSize: true, webPreferences: { preload: path.join(import.meta.dirname, "preload.cjs") } });
  win.loadFile("index.html");
});
