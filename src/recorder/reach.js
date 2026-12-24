// Which of the app's own functions never ran. Works on both kinds of DevTools session:
// a page's and the main process's.
import fs from "node:fs";
import path from "node:path";
import { walk } from "../util.js";

const OTHERS = /(^|\/)node_modules\//;
/** An address that the app serves its pages from, such as app://, or one on the network. */
const SERVED = /^(?!file|node|devtools|chrome)[\w+.-]+:\/\//;
let files;
/** The app's file with this code in it, for a page that the app serves from an address of its own. */
function served(url, code, root) {
  files ??= [...walk(root)].map((f) => f.split(path.sep).join("/"));
  const name = path.posix.basename(decodeURIComponent(new URL(url).pathname)) || "index.html";
  return files.find((f) => path.posix.basename(f) === name && fs.readFileSync(f, "utf8").includes(code));
}
const local = (url) => {
  // The same page may be opened with another ?query. A path may have such signs in it.
  const file = (/^file:/.test(url) ? url.slice(7).replace(/[?#].*$/s, "") : url).replace(/^\/([A-Za-z]:)/, "$1").split("\\").join("/");
  try {
    return decodeURIComponent(file);
  } catch {
    return file; // Not an address but a path, and those may have a % in them.
  }
};
/** Says how many lines end before a place in this text. A large app asks that thousands of times. */
function lines(text) {
  const ends = [];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) ends.push(i);
  return (at) => {
    let from = 0, to = ends.length;
    while (from < to) {
      const middle = (from + to) >> 1;
      if (ends[middle] < at) from = middle + 1;
      else to = middle;
    }
    return from;
  };
}

/**
 * `send(method, params)` talks to the session and `on(method, listener)` hears it. `roots` are the
 * names of the app's folder. `take()` adds what ran since the last time to `ran`, which holds every
 * function in the app's files as { "file:line name": ran }. A page that is left takes along what ran
 * on it, so it is asked at every look and when another page is opened.
 */
export async function startReach(send, on, roots) {
  const scripts = new Map(), ran = {}, minified = new Set(), elsewhere = new Set();
  /** How to name the functions of a script, or nothing when it is not one of the app's own that people can read. */
  const naming = async ({ scriptId, url, startLine }) => {
    const { scriptSource: src } = await send("Debugger.getScriptSource", { scriptId });
    const file = SERVED.test(url) ? served(url, src, roots[0]) : local(url);
    if (!file) return void elsewhere.add(new URL(url).origin === "null" ? url.split("/", 3).join("/") : new URL(url).origin);
    const name = file.slice(roots.find((r) => file.startsWith(r)).length);
    if (OTHERS.test(name)) return;
    if (/\.min\.[cm]?js$/.test(file) || src.split("\n", 5).some((l) => l.length > 1000)) return void minified.add(name);
    const before = lines(src);
    return (f, at) => `${name}:${startLine + before(at) + 1} ${f.functionName || src.slice(at, at + 60).split("\n")[0].trim()}`;
  };
  on("Debugger.scriptParsed", (p) => {
    if (p.scriptLanguage === "WebAssembly" || (!SERVED.test(p.url) && !roots.some((r) => local(p.url).startsWith(r)))) return;
    scripts.set(p.scriptId, p);
  });
  await send("Debugger.enable");
  await send("Profiler.enable");
  await send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });

  const add = async () => {
    const { result } = await send("Profiler.takePreciseCoverage");
    // Not when it is parsed: Electron 30 often crashes when it is asked for a source that early.
    for (const s of scripts.values()) s.naming ??= naming(s).catch(() => {});
    // All of them, as V8 forgets a script whose functions are gone, and a minified one is to be listed.
    await Promise.all([...scripts.values()].map((s) => s.naming));
    for (const s of result) {
      const name = await scripts.get(s.scriptId)?.naming;
      if (!name) continue;
      for (const f of s.functions) {
        const { startOffset: at, count } = f.ranges[0];
        if (at === 0 && !f.functionName) continue; // The file itself.
        const key = name(f, at);
        ran[key] = ran[key] || count > 0;
      }
    }
  };
  let last = Promise.resolve();
  return { ran, minified, elsewhere, take: () => (last = last.then(add).catch(() => {})) };
}
