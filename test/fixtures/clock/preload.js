const { clipboard, contextBridge, ipcRenderer } = require("electron");

let order = "";
contextBridge.exposeInMainWorld("api", {
  ask: () => ipcRenderer.invoke("ask"),
  send: (what) => ipcRenderer.send(what),
  write: () => ipcRenderer.sendSync("write"),
  hear: (fn) => ipcRenderer.on("told", (_event, where, text) => fn(where, text)),
  read: () => clipboard?.readText(),
  // Half past every tenth of a second, five times.
  tick: () => { for (let i = 0; i < 5; i++) setTimeout(() => (order += "b"), 50 + i * 100); },
  order: () => order,
});
