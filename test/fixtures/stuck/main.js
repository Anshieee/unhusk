// Starts another program and then never lets go of its own process.
const { spawn } = require("node:child_process");
require("node:fs").writeFileSync(`${__dirname}/child`, String(spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "ignore" }).pid));
for (;;);
