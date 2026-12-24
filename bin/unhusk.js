#!/usr/bin/env node
// Asked before the rest is loaded. An older Node fails somewhere in it, and that looks like a mistake of unhusk.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`unhusk needs Node 22.13 or later, and this is ${process.versions.node}.`);
  process.exit(2);
}
// Whoever stops unhusk also stops the apps it started: see finallyDo in util.js.
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, (_name, n) => process.exit(128 + n));
const { main } = await import("../src/cli.js");
process.exitCode = await main(process.argv.slice(2));
