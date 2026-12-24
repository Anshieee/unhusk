const $ = (id) => document.getElementById(id), say = (id, text) => ($(id).textContent = text);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
api.hear(say);
addEventListener("error", (e) => say("error", `Went wrong: ${e.message}`));

/** Asks, and a second after the answer asks again. */
async function again(id, ask) {
  for (let n = 1; ; n++) {
    await ask();
    say(id, `${id} ${n} times`);
    await sleep(1000);
  }
}
const base = new Promise((r) => {
  const q = indexedDB.open("x", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("s");
  q.onsuccess = () => r(q.result);
});
const save = async () => {
  const t = (await base).transaction("s", "readwrite");
  t.objectStore("s").put(new Date(2020, 1, 1), "k");
  await new Promise((r) => (t.oncomplete = r));
};
const step = async () => { await sleep(30); await null; };

// Vue 2 lets a listener hear only events that are younger than itself.
let clicks = 0;
const attach = (since) => ($("go").onclick = (e) => (e.timeStamp >= since && say("clicks", `${++clicks} clicks`), clicks === 1 && start()));
attach(performance.now());
setInterval(() => attach(performance.now()), 1000);

async function start() {
  const began = Date.now();
  api.send("search");
  api.send("focused");
  const worker = new Worker("worker.js");
  worker.onmessage = (e) => say("counted", e.data);
  worker.postMessage(0);
  $("toast").innerHTML = '<p>Your file was saved</p><div class="bar"></div><p class="copied">Copied!</p>';
  document.querySelector(".bar").onanimationend = () => ($("toast").innerHTML = "");
  $("item").classList.add("gone");
  $("item").ontransitionend = () => $("item").remove();
  let slides = 0;
  const slide = () => { say("slide", `Slide ${++slides}`); $("slide").className = ""; $("slide").offsetWidth; $("slide").className = "slide"; };
  $("slide").onanimationend = () => setTimeout(slide, 1000);
  slide();
  let frames = 0;
  (function draw() { if (Date.now() - began < 1000) frames++, requestAnimationFrame(draw); else say("drawn", `${frames} frames`); })();
  AbortSignal.timeout(2000).onabort = () => say("aborted", `aborted after ${Date.now() - began}`);
  scheduler.postTask(() => say("posted", `posted after ${Date.now() - began}`), { delay: 2000 });
  const odd = setInterval(() => (clearInterval(odd), say("whole", `whole ${Number.isInteger(Date.now())}`)), 1000 / 60);
  // The preload's timers and the page's fall between each other.
  let order = "";
  api.tick();
  for (let i = 0; i < 5; i++) setTimeout(() => (order += `a${api.order().length}`), 100 + i * 100);
  setTimeout(() => say("both", order), 600);
  again("invoked", api.ask);
  again("fetched", async () => (await fetch("data.json")).json());
  again("saved", save);
  for (let i = 0; i < 100; i++) await step();
  say("steps", `100 steps in ${Date.now() - began}`);
}
$("leave").onclick = () => setTimeout(() => (location.href = "home.html"), 2000);
$("busy").onclick = () => {
  for (const end = Date.now() + 50; Date.now() < end; );
  const done = Date.now();
  setTimeout(() => say("done", `Done for ${Date.now() - done}`), 500);
};
// A "debugger" that someone left in the code would hold the page for good.
$("fail").onclick = () => setTimeout(() => { debugger; throw new Error("in a timer"); }, 100);

document.addEventListener("paste", (e) => { e.preventDefault(); say("pasted", `pasted ${e.clipboardData.getData("text/plain")}`); });
$("reach").onclick = async () => {
  // Two seconds without a sound: 8000 samples a second, each a byte.
  const head = [0x46464952, 16036, 0x45564157, 0x20746d66, 16, 0x10001, 8000, 8000, 0x80001, 0x61746164, 16000];
  const music = new Audio(URL.createObjectURL(new Blob([new Uint32Array(head), new Uint8Array(16000).fill(128)], { type: "audio/wav" })));
  music.onplay = () => say("music", "Playing");
  music.onended = () => say("music", "Ended");
  music.play();
  $("day").showPicker();
  $("colour").click();
  navigator.mediaDevices.getUserMedia({ audio: true }).catch((e) => say("done", e.name));
  const a = Object.assign(document.createElement("a"), { href: "data:,x", download: "notes.txt" });
  a.click();
  api.write();
  document.execCommand("paste");
  say("same", structuredClone(new Date()) instanceof Date && (await api.ask()) instanceof Date && new Date().constructor === Date ? "dates are dates" : "a date is not a date");
  getSelection().selectAllChildren($("copied"));
  api.send("copy");
};
customElements.define("x-fade", class extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: "open" }).innerHTML = "<style>@keyframes in { from { opacity: 0 } } p { animation: in 1s; margin: 0 }</style><p>In the shadow</p>";
    this.shadowRoot.querySelector("p").onanimationend = (e) => (e.target.textContent = "Faded in");
  }
});
