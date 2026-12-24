// A menu bar app written as ES modules: its window opens when its icon is clicked.
import { app, BrowserWindow, nativeImage, Tray } from "electron";

await app.whenReady();
const tray = new Tray(nativeImage.createEmpty());
tray.setToolTip("Tray app");
tray.on("click", (_event, bounds) => {
  const win = new BrowserWindow({ width: 200, height: 100, x: bounds.x, y: bounds.y, opacity: 0.9, fullscreen: true });
  win.show();
  // Asked of Electron itself, because the recorder tells the app that its window is there.
  const seen = process.platform !== "linux" && BrowserWindow.prototype.isVisible.call(win);
  win.loadFile("index.html", { query: { state: `${seen ? "on screen" : "kept hidden"} in ${Intl.DateTimeFormat().resolvedOptions().timeZone}` } });
});
