// Which of the app's own functions never ran. Works on both kinds of DevTools session:
// a page's and the main process's.
const OTHERS = /(^|\/)node_modules\//;

/** `send(method, params)` talks to the session; `on(method, listener)` hears it. */
export async function startReach(send, on) {
  const scripts = new Map();
  on("Debugger.scriptParsed", (p) => scripts.set(p.scriptId, p));
  await send("Debugger.enable");
  await send("Profiler.enable");
  await send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });

  /** Every function in the app's files as { "file:line name": ran }, and the files that nobody can read. */
  return async (roots) => {
    const { result } = await send("Profiler.takePreciseCoverage");
    const ran = {}, minified = [];
    for (const s of result) {
      const file = decodeURIComponent(s.url.replace(/^file:\/\//, "").replace(/^\/([A-Za-z]:)/, "$1")).split("\\").join("/");
      const root = roots.find((r) => file.startsWith(r));
      if (!root || OTHERS.test(file.slice(root.length))) continue;
      const { scriptSource: src } = await send("Debugger.getScriptSource", { scriptId: s.scriptId });
      if (/\.min\.[cm]?js$/.test(file) || src.split("\n", 5).some((l) => l.length > 1000)) {
        minified.push(file.slice(root.length));
        continue;
      }
      const first = scripts.get(s.scriptId)?.startLine ?? 0;
      for (const f of s.functions) {
        const { startOffset: at, count } = f.ranges[0];
        if (at === 0 && !f.functionName) continue; // The file itself.
        const line = first + src.slice(0, at).split("\n").length;
        const key = `${file.slice(root.length)}:${line} ${f.functionName || src.slice(at, at + 60).split("\n")[0].trim()}`;
        ran[key] = ran[key] || count > 0;
      }
    }
    return { ran, minified };
  };
}
