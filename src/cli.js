import path from "node:path";
import { parseArgs } from "node:util";
import { accept, check, misfit } from "./check.js";
import { LENGTHS, loadPlan } from "./plan.js";
import { record } from "./record.js";
import { Problem, bold, dim, green, plural, red, table, yellow } from "./util.js";

const HELP = `unhusk: record an Electron app, then check and measure its Rune port.

  unhusk scan [APP]              list the Electron APIs an app uses and what Rune has for each
  unhusk init APP                write unhusk.json for an app (--force: look again)
  unhusk record                  run the Electron app and record every flow
  unhusk check                   run the same flows on the port and compare
  unhusk accept ID --reason "…"  keep a difference on purpose
  unhusk measure                 compare size, memory and launch time (opens windows)
  unhusk measure --size          compare size only (opens none)
  unhusk report                  write results/report.html

  -C DIR     folder of unhusk.json (default: here)
  --json     print JSON
  --version

Exit codes: 0 fine, 1 something differs, 2 a mistake to fix.
Docs: https://github.com/fatihuzuntas/unhusk`;

const log = (s = "") => console.log(s);

export async function main(argv) {
  try {
    const { values: v, positionals: [cmd, ...rest] } = parseArgs({
      args: argv, allowPositionals: true,
      options: { C: { type: "string", short: "C", default: "." }, json: { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" }, reason: { type: "string" }, runs: { type: "string" }, size: { type: "boolean" }, force: { type: "boolean" } },
    });
    if (v.version) return log((await import("../package.json", { with: { type: "json" } })).default.version), 0;
    if (v.help || !cmd || cmd === "help") return log(HELP), 0;
    const plan = () => loadPlan(path.resolve(v.C, "unhusk.json"));
    switch (cmd) {
      case "scan": {
        const { scan, printScan } = await import("./scan.js");
        const r = scan(path.resolve(v.C, rest[0] ?? "."));
        v.json ? log(JSON.stringify(r, null, 1)) : log(printScan(r));
        return 0;
      }
      case "init": {
        if (!rest[0]) throw new Problem("which app? unhusk init path/to/electron-app");
        const { init } = await import("./init.js");
        return await init(path.resolve(v.C), path.resolve(v.C, rest[0]), v.force, log), 0;
      }
      case "record": {
        const p = plan();
        await record(p, log);
        log(`\nSaved to ${path.relative(process.cwd(), p.recording) || "."}`);
        return 0;
      }
      case "check": {
        const r = await check(plan());
        if (v.json) log(JSON.stringify(r, null, 1));
        else {
          const mark = { same: green("same"), accepted: yellow("accepted"), different: red("different") };
          log(table([["look", "after", "", "pixels", "worst block", "line", "spot", "text"].map((s) => dim(s)), ...r.looks.map((l) => [l.id, l.step, mark[l.state], `${l.pixels}%`, `${l.block}%`, l.line ? `${l.line} pt` : "", l.spot ? `${l.spot} pt` : "", [l.text.missing.length ? `missing: ${l.text.missing.join(" ")}` : "", l.text.extra.length ? `extra: ${l.text.extra.join(" ")}` : ""].filter(Boolean).join("; ") || "equal"])]));
          for (const [said, looks] of Map.groupBy(r.looks.filter((l) => l.size), (l) => misfit(r.window, l.size))) log(`\n${looks.length < r.looks.length ? looks.map((l) => l.id).join(", ") : "In every look"}: ${said}.`);
          const n = (s) => r.looks.filter((l) => l.state === s).length;
          log(`\n${bold(r.verdict === "same" ? "No unexpected difference" : `${n("different")} different`)}, ${n("same")} the same, ${n("accepted")} accepted.`);
          const loose = (k) => (k === "scale" ? "scale 1, at which a shift of a full point passes" : `${k} ${r.limits[k]}${LENGTHS.includes(k) ? " pt" : "%"}`);
          if (r.loosened.length) log(yellow(`Looser than usual: ${r.loosened.map(loose).join(", ")}. The report says so too.`));
          for (const l of r.looks.filter((x) => x.state === "accepted")) log(dim(`accepted ${l.id}: ${l.reason}`));
          if (r.missing) log(yellow(`There is no ${r.missing}, so unhusk cannot tell whether the Electron app changed since it was recorded.`));
          if (r.recorded.platform !== r.platform) log(yellow(`Recorded on ${r.recorded.platform}, checked on ${r.platform}. Fonts differ between systems, so record here if text is off.`));
          if (r.errors.length) log(yellow(`The original threw ${plural(r.errors.length, "error")} while it was recorded. See recording/lock.json.`));
          if (r.effects.length) log(yellow(`Not checked in the port: ${[...new Set(r.effects.map((e) => e.kind))].join(", ")}. Try these by hand.`));
          if (r.unused.length) log(yellow(`Never used in a flow: ${r.unused.join(", ")}`));
          const { NEVER } = await import("./report.js");
          log(dim(`Never checked by unhusk: ${NEVER.map((x) => x[0].toLowerCase() + x.slice(1)).join("; ")}.`));
        }
        return r.verdict === "same" ? 0 : 1;
      }
      case "accept":
        if (!rest[0]) throw new Problem('which look? unhusk accept count-down/3 --reason "..."');
        accept(plan(), rest[0], v.reason);
        log(`Accepted ${rest[0]}. Run unhusk check again.`);
        return 0;
      case "measure": {
        const { measure, printMeasure } = await import("./measure.js");
        const r = await measure(plan(), { runs: Number(v.runs ?? 10), sizeOnly: v.size }, v.json ? () => {} : log);
        v.json ? log(JSON.stringify(r, null, 1)) : log(printMeasure(r));
        return 0;
      }
      case "report": {
        const { report } = await import("./report.js");
        log(`Wrote ${path.relative(process.cwd(), report(plan()))}`);
        return 0;
      }
      default:
        throw new Problem(`there is no command "${cmd}". Run: unhusk --help`);
    }
  } catch (e) {
    if (e instanceof Problem || e.code?.startsWith?.("ERR_PARSE_ARGS")) return console.error(`${red("unhusk:")} ${e.message}`), 2;
    // A folder that nobody may write to, a full disk: nothing that unhusk could do about it.
    if (e.syscall) return console.error(`${red("unhusk:")} ${e.message}`), 2;
    // Not 1: that would say that the port differs.
    return console.error(`${red("unhusk stopped because of a mistake in unhusk itself.")} Please report it: https://github.com/fatihuzuntas/unhusk/issues\n${e?.stack ?? e}`), 2;
  }
}
