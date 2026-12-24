const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("api", { slow: () => ipcRenderer.invoke("slow"), reach: () => ipcRenderer.send("reach") });
