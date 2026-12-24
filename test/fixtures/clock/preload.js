const { clipboard, contextBridge, ipcRenderer } = require("electron");

let order = "";
contextBridge.exposeInMainWorld("api", {
  ask: () => ipcRenderer.invoke("ask"),
  send: (what) => ipcRenderer.send(what),
  hear: (fn) => ipcRenderer.on("told", (_event, where, text) => fn(where, text)),
  // Half past every tenth of a second, five times.
  tick: () => { for (let i = 0; i < 5; i++) setTimeout(() => (order += "b"), 50 + i * 100); },
  order: () => order,
});
