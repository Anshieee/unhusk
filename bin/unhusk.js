#!/usr/bin/env node
import { main } from "../src/cli.js";
// Whoever stops unhusk also stops the apps it started: see finallyDo in util.js.
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, (_name, n) => process.exit(128 + n));
process.exitCode = await main(process.argv.slice(2));
