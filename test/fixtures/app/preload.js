const { contextBridge, ipcRenderer, shell } = require("electron");

let ticks = 0;
// An app that often looks at the clock does not make it run.
setInterval(() => { if (++ticks < 9) for (let i = 0; i < 3e4; i++) Date.now(); }, 1000);
document.addEventListener("DOMContentLoaded", () => document.querySelector("p").classList.add("prepared"));
contextBridge.exposeInMainWorld("api", {
  ask: (what) => ipcRenderer.invoke(what),
  tell: (what) => ipcRenderer.send(what),
  hear: (fn) => ipcRenderer.on("told", (_event, text) => fn(text)),
  reach: () => shell.openExternal("https://preload.invalid/"),
  time: () => `${new Date().toISOString().slice(11, 19)} ${ticks}`,
});
