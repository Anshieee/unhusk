// Shows one window while it starts, and closes it when the right one is there.
const { app, BrowserWindow } = require("electron");
const page = (name, script = "") => `data:text/html,<title>${name}</title><p>${name}</p><script>${script}</script>`;

app.whenReady().then(() => {
  const splash = new BrowserWindow();
  // Its page counts down, so it is gone at the same moment in every recording.
  splash.loadURL(page("Starting", "setTimeout(() => (document.title = 'Go on'), 1000)"));
  splash.webContents.on("page-title-updated", (_e, title) => {
    if (title !== "Go on") return;
    const win = new BrowserWindow({ show: false });
    win.once("ready-to-show", () => {
      win.show();
      splash.close();
    });
    win.loadURL(page("Main"));
  });
});
