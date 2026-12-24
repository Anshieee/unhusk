// results/report.html: one file with everything a person needs to judge a port.
import fs from "node:fs";
import path from "node:path";
import { lastCheck } from "./check.js";
import { rows, stamp } from "./measure.js";
import { openRecording } from "./record.js";
import { plural, readJson } from "./util.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** What no run of unhusk looks at. Printed in every report, whatever the result. */
export const NEVER = [
  "The tray icon, menus, shortcuts and window focus",
  "Sound, and whether a notification really appears",
  "Animations while they move",
  "Screen readers and keyboard-only use",
  "Other systems than the one it ran on",
  "Screens that no flow opened",
];

const WORD = { same: "Same", accepted: "Kept", different: "Different" };

function verdict(looks) {
  const n = (s) => looks.filter((l) => l.state === s).length;
  const [diff, kept] = [n("different"), n("accepted")];
  if (diff) return [`${diff} of ${plural(looks.length, "screen")} ${diff === 1 ? "differs" : "differ"} from the original`, "different"];
  return [kept ? `Matches the original, except where it means to` : `All ${plural(looks.length, "screen")} match the original`, "same"];
}

export function html(plan, check, measure, picture) {
  const name = readName(plan);
  const [headline, tone] = verdict(check.looks);
  const flows = [...new Set(check.looks.map((l) => l.flow))];
  const n = (s) => check.looks.filter((l) => l.state === s).length;
  const kept = check.looks.filter((l) => l.state === "accepted");
  const reasons = [...new Set(kept.map((l) => l.reason))];
  const effects = [...new Map(check.effects.map((e) => [`${e.kind} ${e.url ?? e.title ?? e.message ?? ""}`, e])).values()];
  const looks = check.looks.map((l) => ({
    id: l.id, flow: l.flow, step: l.step, state: l.state, reason: l.reason, pixels: l.pixels, block: l.block, line: l.line, spot: l.spot, missing: l.text.missing, extra: l.text.extra, size: l.size,
    a: picture(l, "original"), b: picture(l, "port"), d: picture(l, "difference"),
  }));
  const first = Math.max(0, looks.findIndex((l) => l.state === "different") < 0 ? looks.findIndex((l) => l.state === "accepted") : looks.findIndex((l) => l.state === "different"));
  const list = flows.map((f) => `<section><h3>${esc(f)}</h3><ol>${looks.map((l, i) => (l.flow === f ? `<li><button type="button" data-i="${i}" class="${l.state}"><span>${esc(l.step === "open" ? "Open the app" : l.step)}</span><small>${WORD[l.state]}</small></button></li>` : "")).join("")}</ol></section>`).join("");
  const item = (label, body) => `<div><dt>${label}</dt><dd>${body}</dd></div>`;
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(name)}: unhusk report</title>
<style>${CSS}</style>
<header class="${tone}">
  <p class="mark">${MARK}<span>unhusk</span></p>
  <h1>${esc(headline)}</h1>
  <p>${esc(name)}, original and port, after ${plural(flows.length, "flow")} and ${plural(check.looks.length, "screen")}: ${n("same")} the same, ${kept.length} kept different on purpose, ${n("different")} different.</p>
</header>
<main>
<section class="compare" aria-label="Compare the two apps">
  <nav aria-label="Screens">${list}</nav>
  <div class="stage">
    <div class="views" role="group" aria-label="How to compare">
      <button type="button" data-view="pair" aria-pressed="true">Side by side</button><button type="button" data-view="wipe" aria-pressed="false">Wipe</button><button type="button" data-view="diff" aria-pressed="false">Difference</button>
    </div>
    <figure id="fig" data-view="pair" style="--w:${check.window.width}px;--r:${check.window.width}/${check.window.height}">
      <div class="pane"><img id="a" alt=""><img id="b" alt=""><img id="d" alt=""><i></i><input id="cut" type="range" min="0" max="100" value="50" step="0.5" aria-label="Move between the original and the port"></div>
      <figcaption><span>Original</span><span>Port</span></figcaption>
    </figure>
    <div id="about" aria-live="polite"></div>
  </div>
</section>
${kept.length ? `<section class="kept"><h2>Different on purpose</h2><ul>${reasons.map((r) => `<li><p>${esc(r)}</p><p class="where">${kept.filter((l) => l.reason === r).map((l) => `<a href="#${esc(l.id)}">${esc(l.id)}</a>`).join(" ")}</p></li>`).join("")}</ul></section>` : ""}
${measure?.old ? `<section><h2>Weight</h2><p>The port was built again after it was measured, so its size is left out. Run <code>npx unhusk measure</code> and make this report again.</p></section>` : measure ? `<section><h2>Weight</h2><div class="scroll"><table><thead><tr><th scope="col"><span class="off">What</span></th><th scope="col">Electron</th><th scope="col">Port</th><th scope="col"><span class="off">Ratio</span></th></tr></thead><tbody>${rows(measure).map(([a, b, c, d]) => `<tr><th scope="row">${a}</th><td>${b}</td><td>${c}</td><td>${d}</td></tr>`).join("")}</tbody></table></div><p class="fine">${esc(measure.machine.cpu)}, ${esc(measure.machine.os)}, ${measure.machine.date.slice(0, 10)}.${measure.runs ? ` Launch is the median of ${measure.runs - 1 || 1} runs after the first, from start to first window. Every run is in measure.json.` : " Memory and launch time were not measured."}${measure.runs && measure.machine.loadBefore > measure.machine.cores / 2 ? ` The machine was busy (load ${measure.machine.loadBefore.toFixed(1)}), so read the launch times with care.` : ""}</p></section>` : ""}
<section class="open"><h2>Not checked</h2>
<p>A match here means the screens and words above match. It says nothing about the rest:</p>
<dl>
${effects.length ? item("Left the window", effects.map((e) => `${esc(e.kind.replaceAll("-", " "))}${e.url || e.title || e.message ? ` <q>${esc(e.url ?? e.title ?? e.message)}</q>` : ""}`).join("<br>") + `<br><small>The original did this while it was recorded. Try it in the port by hand.</small>`) : ""}
${check.unreached.length || check.minified.length || check.elsewhere.length ? item("Code no flow ran", `<ul class="code">${check.unreached.map((f) => `<li>${esc(f)}</li>`).join("")}</ul><small>${check.unreached.length} of the ${check.functions} functions in the files that were loaded.${check.minified.length ? ` Not looked into, because they are minified: ${check.minified.map(esc).join(", ")}.` : ""}${check.elsewhere.length ? ` Nor the scripts from ${check.elsewhere.map(esc).join(", ")}, which are not files of the app.` : ""}</small>`) : ""}
${check.unused.length ? item("Targets no flow used", check.unused.map(esc).join(", ")) : ""}
${item("Never checked by unhusk", `<ul>${NEVER.map((x) => `<li>${x}</li>`).join("")}</ul>`)}
</dl></section>
<section><h2>How this was made</h2>
<dl>
${item("Original", `Electron ${esc(check.recorded.electron)}, Chromium ${esc(check.recorded.chrome)}, recorded on ${esc(check.recorded.platform)}${check.recorded.platform === check.platform ? "" : `, checked on ${esc(check.platform)}`}${check.missing ? `. The app was not in <code>${esc(check.missing)}</code> when this was checked, so it may have changed since` : ""}`)}
${check.errors.length ? item("The original threw", check.errors.map(esc).join("<br>")) : ""}
${item("Window", `${check.window.width} × ${check.window.height} at ${check.window.scale}×, on a fake clock`)}
${check.hosts?.length ? item("Went online", check.hosts.map(esc).join(", ")) : ""}
${item("A screen differs when", `its words differ, more than ${check.limits.pixels}% of its pixels differ, or more than ${check.limits.block}% of any 12 pt square does, or a straight line of ${check.limits.line} pt or a solid spot of ${check.limits.spot} × ${check.limits.spot} pt does${check.loosened.some((k) => k !== "scale") ? ". <strong>These limits were loosened for this port.</strong>" : ""}${check.loosened.includes("scale") ? ". <strong>At scale 1 a shift of a full point passes.</strong>" : ""}`)}
</dl></section>
</main>
<script type="application/json" id="data">${JSON.stringify({ looks, first }).replaceAll("<", "\\u003c")}</script>
<script>${JS}</script>
</html>
`;
}

function readName(plan) {
  for (const dir of [plan.app, path.dirname(plan.app)])
    try {
      const p = readJson(path.join(dir, "package.json"));
      if (p.productName ?? p.name) return p.productName ?? p.name;
    } catch {}
  return path.basename(plan.dir);
}

export function report(plan) {
  const check = lastCheck(plan);
  const flows = new Map(openRecording(plan).flows.map((f) => [f.name, f]));
  const m = path.join(plan.results, "measure.json");
  const picture = (l, side) => {
    const i = l.id.split("/").at(-1), slug = flows.get(l.flow)?.slug ?? "";
    const p = side === "original" ? path.join(plan.recording, slug, `${i}.png`) : path.join(plan.results, "looks", slug, side === "port" ? `${i}.png` : `${i}.diff.png`);
    return fs.existsSync(p) ? `data:image/png;base64,${fs.readFileSync(p).toString("base64")}` : null;
  };
  const out = path.join(plan.results, "report.html"), measured = fs.existsSync(m) ? readJson(m) : null;
  const old = measured && measured.port !== stamp(plan.port.release ?? "");
  fs.writeFileSync(out, html(plan, check, measured && { ...measured, old }, picture));
  return out;
}

const here = import.meta.dirname;
const CSS = fs.readFileSync(path.join(here, "report/report.css"), "utf8");
const JS = fs.readFileSync(path.join(here, "report/report.js"), "utf8");
const MARK = fs.readFileSync(path.join(here, "report/mark.svg"), "utf8").trim();
