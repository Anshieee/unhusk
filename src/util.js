import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** A mistake the user can fix. Printed without a stack, exit code 2. */
export class Problem extends Error {}

const on = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (n) => (s) => (on ? `\x1b[${n}m${s}\x1b[0m` : String(s));
export const bold = paint(1), dim = paint(2), red = paint(31), green = paint(32), yellow = paint(33);

export const readJson = (file) => {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    throw new Problem(`cannot read ${file}`);
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Problem(`${file} is not valid JSON: ${e.message}`);
  }
};
export const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1) + "\n");
};
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Whether a file or folder is this folder, or somewhere in it. */
export const inside = (file, dir) => (file + path.sep).startsWith(dir + path.sep);

/** Files under a folder, in a fixed order. `skip` matches folder names. */
export function* walk(dir, skip = /^(node_modules|\.git)$/) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isSymbolicLink()) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip.test(e.name)) yield* walk(p, skip);
    } else if (e.isFile()) yield p;
  }
}

/** Runs jobs a few at a time and keeps their order. When one fails, the others are stopped and waited for. */
export async function pool(items, limit, fn) {
  const out = new Array(items.length), stop = new AbortController();
  let next = 0, failed;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i, stop.signal);
      } catch (e) {
        failed ??= { e };
        stop.abort();
      }
    }
  }));
  if (failed) throw failed.e;
  return out;
}

const leftovers = new Set();
process.on("exit", () => leftovers.forEach((clean) => clean()));
/** Cleans up when what comes back is called, or when unhusk ends before that. */
export function finallyDo(clean) {
  const once = () => {
    if (!leftovers.delete(once)) return;
    try {
      clean();
    } catch {}
  };
  leftovers.add(once);
  return once;
}

export const table = (rows) => {
  const plain = (s) => String(s).replace(/\x1b\[\d+m/g, "");
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => plain(r[i] ?? "").length)));
  return rows.map((r) => r.map((c, i) => String(c ?? "") + " ".repeat(w[i] - plain(c ?? "").length)).join("  ").trimEnd()).join("\n");
};

/** Points every usual place for a person's files at `home`, on each system. */
export const homeAt = (home) => ({
  HOME: home, CFFIXED_USER_HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
  XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${home}/.local/share`, XDG_STATE_HOME: `${home}/.local/state`, XDG_CACHE_HOME: `${home}/.cache`,
});
