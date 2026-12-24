const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("notes", {
  read: () => ipcRenderer.invoke("notes:read"),
  write: (n) => ipcRenderer.invoke("notes:write", n),
  help: () => ipcRenderer.invoke("notes:help"),
});
