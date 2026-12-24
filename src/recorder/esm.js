// Gives an app written as ES modules the same stand-in for "electron" that require() gets.
// Older versions of Node run this file in a thread of its own, so it only knows the names.
let names = [];
export const initialize = (list) => void (names = list);
const OURS = "unhusk:electron";
export const resolve = (id, context, next) => (/^electron(\/main|\/common)?$/.test(id) ? { url: OURS, format: "module", shortCircuit: true } : next(id, context));
export const load = (url, context, next) =>
  url !== OURS ? next(url, context) : {
    format: "module", shortCircuit: true,
    source: `import { createRequire } from "node:module"; const e = createRequire(process.execPath)("electron"); export default e; ${names.map((n) => `export const ${n} = e.${n};`).join("")}`,
  };
