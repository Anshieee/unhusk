// Talks to a server that runs right here, or in a program of its own when there is no file "here".
const { app, BrowserWindow, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

if (fs.existsSync(path.join(__dirname, "here"))) require("./server.js");
else spawn(process.execPath, [path.join(__dirname, "server.js")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "ignore" });

app.whenReady().then(async () => {
  const port = fs.readFileSync(path.join(__dirname, "port"), "utf8");
  let whose;
  while (!whose) whose = await fetch(`http://127.0.0.1:${port}`).then((r) => r.text(), () => new Promise((r) => setTimeout(r, 50)));
  if (whose !== process.env.HOME) setImmediate(() => { throw new Error("this is the server of another one"); });
  new BrowserWindow().loadURL("data:text/html,<p>My own server");
});
