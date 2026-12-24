// Says whose it is, on a port that is the same in every start of this app. The test wrote it down.
const port = Number(require("node:fs").readFileSync(require("node:path").join(__dirname, "port"), "utf8"));
require("node:http").createServer((_request, reply) => reply.end(process.env.HOME)).listen(port, "127.0.0.1").on("error", () => {});
