const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  sum: (list) => ipcRenderer.invoke("sum", list),
  hear: (fn) => ipcRenderer.on("state", (_event, text) => fn(text)),
});
