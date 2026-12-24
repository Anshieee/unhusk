// Says whose it is, on a port that is always the same.
require("node:http").createServer((_request, reply) => reply.end(process.env.HOME)).listen(48104, "127.0.0.1").on("error", () => {});
