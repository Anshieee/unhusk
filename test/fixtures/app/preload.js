const { contextBridge, ipcRenderer, shell } = require("electron");

let ticks = 0;
setInterval(() => ticks++, 1000);
document.addEventListener("DOMContentLoaded", () => document.querySelector("p").classList.add("prepared"));
contextBridge.exposeInMainWorld("api", {
  ask: (what) => ipcRenderer.invoke(what),
  tell: (what) => ipcRenderer.send(what),
  hear: (fn) => ipcRenderer.on("told", (_event, text) => fn(text)),
  reach: () => shell.openExternal("https://preload.invalid/"),
  time: () => `${new Date().toISOString().slice(11, 19)} ${ticks}`,
});
