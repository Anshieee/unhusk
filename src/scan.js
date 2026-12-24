// Lists what an Electron app uses and what Rune has for it. Reads files, runs nothing.
import fs from "node:fs";
import path from "node:path";
import { Problem, bold, dim, green, plural, readJson, red, table, walk, yellow } from "./util.js";

const map = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "rune-map.json"), "utf8"));
const CODE = /\.(c|m)?[jt]sx?$|\.vue$|\.svelte$|\.html?$/;
const SKIP = /(^|\/)(coverage|__tests__)\/|\.min\.js$|\.(test|spec)\.|\.d\.ts$/;
/** Where built files and other people's usually lie. They are read when the app has no others. */
const BUILT = /^(?:.*?\/)?(?:dist|build|out|release|vendor)(?=\/)/;
/** Blanks comments but keeps every line where it was. Leaves strings (and the // in URLs) alone. */
const bare = (s) => s.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[\s\S]*?-->/g, (m, str) => str ?? m.replace(/[^\n]/g, " "));
const FROM = String.raw`["'](?:node:)?(?:electron|electron\/(?:main|renderer|common)|@electron\/remote)["']`;

/** Calls that send or hear a message between the page and the main process, by a name written out in the code. */
const calls = (who, how) => new RegExp(String.raw`(?:${who})\s*\.\s*(${how})(?:<[^()]*>)?\(\s*["'\`]([^"'\`$]+)["'\`]`, "g");
const SENDS = "invoke|send|sendSync", HEARS = "on|once";

/** Names taken from "electron" in one file, with the local name each one got. */
function imported(code) {
  const names = new Map(), whole = new Set();
  const list = (s, sep) => s.split(",").forEach((x) => {
    const [name, as] = x.replace(/^\s*type\s+/, "").split(sep).map((y) => y.trim());
    if (/^\w+$/.test(name)) names.set(as || name, name);
  });
  for (const m of code.matchAll(new RegExp(String.raw`import\s+(?!type\b)(?:(\w+)|\*\s+as\s+(\w+))?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*${FROM}`, "g"))) {
    if (m[1] ?? m[2]) whole.add(m[1] ?? m[2]);
    if (m[3]) list(m[3], /\s+as\s+/);
  }
  for (const m of code.matchAll(new RegExp(String.raw`(?:const|let|var)\s+(?:(\w+)|\{([^}]*)\})\s*=\s*(?:window\.)?require\(\s*${FROM}\s*\)(?!\s*\.)`, "g"))) m[1] ? whole.add(m[1]) : list(m[2], /\s*:\s*/);
  for (const m of code.matchAll(new RegExp(String.raw`(?:(?:const|let|var)\s+(\w+)\s*=\s*)?require\(\s*${FROM}\s*\)\s*\.\s*(\w+)`, "g"))) names.set(m[1] ?? m[2], m[2]);
  for (const w of whole) {
    for (const m of code.matchAll(new RegExp(String.raw`(?:const|let|var)\s+\{([^}]*)\}\s*=\s*${w}\b(?!\s*\.)`, "g"))) list(m[1], /\s*:\s*/);
    for (const m of code.matchAll(new RegExp(String.raw`\b${w}\s*\.\s*([A-Za-z]\w*)`, "g"))) if (map.apis[m[1]]) names.set(`${w}.${m[1]}`, m[1]);
  }
  return names;
}

export function scan(app) {
  if (!fs.existsSync(path.join(app, "package.json"))) throw new Problem(`${app} has no package.json. Which app? npx unhusk scan path/to/electron-app`);
  const pkg = readJson(path.join(app, "package.json"));
  const found = new Map();
  const add = (kind, name, [status, rune, by], where) => {
    const k = `${kind} ${name}`;
    if (!found.has(k)) found.set(k, { kind, name, status, rune, ours: by === "unhusk" || undefined, where: [] });
    if (where) found.get(k).where.push(where);
  };
  const channels = new Map(), pages = [];
  const call = (side, code, re, at, known) => {
    for (const [i, how, name] of [...code.matchAll(re)].map((m) => [m.index, m[1], m[2]])) {
      const c = channels.get(name) ?? { name, main: [], page: [] };
      if ((known && !c.main.length) || c[side].some((x) => x.at === at(i))) continue;
      channels.set(name, c);
      c[side].push({ how, at: at(i) });
    }
  };
  let files = 0, lines = 0;
  const read = (rel) => {
    const raw = fs.readFileSync(path.join(app, rel), "utf8"), code = bare(raw);
    files++;
    lines += raw.split("\n").length;
    const at = (i) => `${rel}:${code.slice(0, i).split("\n").length}`;
    const names = imported(code), as = (name) => [name, ...[...names].filter(([, n]) => n === name).map(([local]) => local)].map((n) => String.raw`(?<![\w$])${n.replaceAll("$", String.raw`\$`)}`).join("|");
    call("main", code, calls(as("ipcMain"), `handle|handleOnce|${HEARS}`), at);
    call("main", code, calls(String.raw`\b(?:webContents|sender)`, "send"), at);
    call("page", code, calls(as("ipcRenderer"), `${SENDS}|${HEARS}`), at);
    if (!/\b(ipcMain|BrowserWindow|webContents)\b/.test(code)) pages.push([code, at]);
    for (const [local, name] of names) {
      const use = new RegExp(String.raw`(?<![\w$.])${local.replace(".", String.raw`\s*\.\s*`)}\b`, "g");
      const hit = [...code.matchAll(use)].at(0);
      add("api", name, map.apis[name] ?? ["unknown", "not in Rune's table"], at(hit?.index ?? 0));
    }
    for (const [call, info] of Object.entries(map.calls)) {
      const i = code.indexOf(call);
      if (i >= 0) add("api", call.replace(/^[.<]|\($/g, ""), info, at(i));
    }
  };
  const all = [...walk(app, (name) => /^(node_modules|\.git|target)$/.test(name))].map((f) => path.relative(app, f).split(path.sep).join("/")).filter((f) => CODE.test(f) && !SKIP.test(f));
  const built = all.filter((f) => BUILT.test(f));
  all.filter((f) => !BUILT.test(f)).forEach(read);
  const unread = found.size ? [...new Set(built.map((f) => BUILT.exec(f)[0]))] : [];
  if (!unread.length) built.forEach(read);
  // A page often reaches ipcRenderer by a name that another file gave it. A message with a handler is known by its own.
  for (const [code, at] of pages) call("page", code, calls("", SENDS), at, true);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const d of Object.keys(deps)) if (map.packages[d]) add("package", d, map.packages[d]);
  const order = ["hard", "unknown", "partial", "rust", "exists", "gone"];
  const items = [...found.values()].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name));
  const ui = ["react", "vue", "svelte", "preact", "solid-js", "@angular/core", "jquery", "lit"].filter((d) => deps[d]);
  return { app: pkg.productName ?? pkg.name, version: pkg.version, electron: deps.electron ?? null, ui, files, lines, unread, rune: { commit: map.commit, date: map.date, source: map.source }, items, channels: [...channels.values()].sort((a, b) => (a.name < b.name ? -1 : 1)) };
}

const LABEL = { hard: [red, "hard"], unknown: [red, "unknown"], partial: [yellow, "partial"], rust: [green, "Rust crate"], exists: [green, "exists"], gone: [dim, "not needed"] };

export function printScan(r) {
  const n = (s) => r.items.filter((i) => i.status === s).length;
  return [
    `${bold(r.app)} ${r.version ?? ""}  ${dim([r.electron && `Electron ${r.electron}`, r.ui.join(" + "), `${r.files} files, ${r.lines} lines`].filter(Boolean).join(", "))}\n`,
    r.items.length ? table(r.items.map((i) => [`  ${i.name}${i.ours ? "*" : ""}`, LABEL[i.status][0](LABEL[i.status][1]), i.rune, dim(i.where.slice(0, 2).join(" ") + (i.where.length > 2 ? ` +${i.where.length - 2}` : ""))])) : "  No Electron API was found.",
    ...(r.channels.length ? [`\n${plural(r.channels.length, "message")} between page and main process. In a port each handler is a plain function:`, table(r.channels.slice(0, 40).map((c) => [`  ${c.name}`, c.main[0]?.how ?? dim("no handler found"), dim(c.main[0]?.at ?? ""), dim(c.page.length ? `used in ${c.page[0].at}` : "no call found that names it")])), ...(r.channels.length > 40 ? [`  and ${r.channels.length - 40} more, see --json`] : [])] : []),
    ...(r.unread.length ? [dim(`\nNot read, because built files usually lie there: ${r.unread.map((d) => `${d}/`).join(", ")}`)] : []),
    `\n${n("exists") + n("rust")} have an answer, ${n("partial")} partial, ${n("unknown") + n("hard")} to look into, ${n("gone")} not needed.`,
    dim(`Electron's APIs by Rune's own table of ${r.rune.date}${r.items.some((i) => i.ours) ? ", except those marked *" : ""}, npm packages by unhusk's. What is reached through a variable or another package is not seen.`),
  ].join("\n");
}
