const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", { signIn: (name) => ipcRenderer.send("sign-in", name) });
