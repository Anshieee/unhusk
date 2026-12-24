const $ = (id) => document.getElementById(id);
let n = 0;
$("opened").textContent = `Opened at ${new Date().toISOString().slice(11, 19)}`;
setInterval(() => ($("seconds").textContent = `${++n} seconds`), 1000);
function neverCalled() {}
