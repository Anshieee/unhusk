// Which of the app's own functions never ran. Works on both kinds of DevTools session:
// a page's and the main process's.
import fs from "node:fs";
import path from "node:path";
import { walk } from "../util.js";

const OTHERS = /(^|\/)node_modules\//;
let files;
/** The app's file with this code in it, for a page that the app serves from an address of its own, such as app://. */
function served(url, code, root) {
  files ??= [...walk(root)].map((f) => f.split(path.sep).join("/"));
  const name = path.posix.basename(decodeURIComponent(new URL(url).pathname)) || "index.html";
  return files.find((f) => path.posix.basename(f) === name && fs.readFileSync(f, "utf8").includes(code));
}

/** `send(method, params)` talks to the session; `on(method, listener)` hears it. */
export async function startReach(send, on) {
  const scripts = new Map();
  on("Debugger.scriptParsed", (p) => scripts.set(p.scriptId, p));
  await send("Debugger.enable");
  await send("Profiler.enable");
  await send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });

  /** Every function in the app's files as { "file:line name": ran }, and the scripts that nobody can read. */
  return async (roots) => {
    const { result } = await send("Profiler.takePreciseCoverage");
    const ran = {}, minified = [], elsewhere = [];
    for (const s of result) {
      const foreign = /^(?!file|node|devtools|chrome)[\w+.-]+:\/\//.test(s.url);
      let file = decodeURIComponent(s.url.replace(/^file:\/\//, "").replace(/^\/([A-Za-z]:)/, "$1")).split("\\").join("/");
      if (!foreign && !roots.some((r) => file.startsWith(r))) continue;
      const { scriptSource: src } = await send("Debugger.getScriptSource", { scriptId: s.scriptId });
      if (foreign) file = served(s.url, src, roots[0]);
      if (!file) {
        elsewhere.push(new URL(s.url).origin === "null" ? s.url.split("/", 3).join("/") : new URL(s.url).origin);
        continue;
      }
      const name = file.slice(roots.find((r) => file.startsWith(r)).length);
      if (OTHERS.test(name)) continue;
      if (/\.min\.[cm]?js$/.test(file) || src.split("\n", 5).some((l) => l.length > 1000)) {
        minified.push(name);
        continue;
      }
      const first = scripts.get(s.scriptId)?.startLine ?? 0;
      for (const f of s.functions) {
        const { startOffset: at, count } = f.ranges[0];
        if (at === 0 && !f.functionName) continue; // The file itself.
        const line = first + src.slice(0, at).split("\n").length;
        const key = `${name}:${line} ${f.functionName || src.slice(at, at + 60).split("\n")[0].trim()}`;
        ran[key] = ran[key] || count > 0;
      }
    }
    return { ran, minified, elsewhere };
  };
}
