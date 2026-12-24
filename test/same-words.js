// After recording again on another machine: the words, effects and unreached code must be the committed ones.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const files = ["help/seen.json", "write-two-notes/seen.json"].map((f) => `examples/notes/recording/${f}`);
const essence = (raw) => JSON.parse(raw).map((l) => [l.text.map((t) => t.text), l.effects, l.errors]);
for (const f of files) {
  const before = execFileSync("git", ["show", `HEAD:${f}`], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 });
  assert.deepEqual(essence(fs.readFileSync(path.join(root, f), "utf8")), essence(before), f);
}
console.log("The new recording says the same as the committed one.");
