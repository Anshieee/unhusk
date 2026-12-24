// The clock that is put into every page, here in a page that is made up. Its real time is made up
// too, so a computer that takes seconds to draw costs none.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const CLOCK = fs.readFileSync(new URL("../src/recorder/clock.js", import.meta.url), "utf8");

/** A page with one animation, which lasts a second. `takes(n)` says in how many real milliseconds its nth frame comes. */
function open(takes, top = true) {
  let real = 0, frames = 0, told = false;
  const tasks = [], heard = [], timeline = {};
  const later = (fn, ms = 0) => void (ms < Infinity && tasks.push({ at: real + ms, fn }));
  const bar = {
    timeline, playbackRate: 1, currentTime: 0,
    effect: { getComputedTiming: () => ({ endTime: 1000, activeDuration: 1000, delay: 0 }) },
    get playState() { return this.currentTime < 1000 ? "running" : "finished"; },
  };
  const page = vm.createContext({
    document: Object.assign(new EventTarget(), { timeline, getAnimations: () => [bar], querySelectorAll: () => [], createElementNS: () => ({}) }),
    performance: { now: () => real }, setTimeout: later,
    // As in a browser, a page hears that an animation is over at the start of a frame.
    requestAnimationFrame: (fn) => later(() => {
      if (bar.playState === "finished" && !told) told = !!heard.push(page.__unhusk.time());
      fn();
    }, takes(frames++)),
    MessageChannel: class {
      port1 = {};
      port2 = { postMessage: () => later(() => this.port1.onmessage()) };
    },
    CustomEvent, AbortSignal: {}, Event: class {}, Element: class { attachShadow() {} }, SVGSVGElement: class {}, XMLHttpRequest: class { send() {} },
  });
  page.top = top ? vm.runInContext("globalThis", page) : {};
  vm.runInContext(CLOCK, page)(Date.parse("2026-01-05T12:00:00Z"));
  /** Asks the clock for something and says how much real time that took. */
  const run = async (ask) => {
    let over = false;
    const from = real;
    ask(page.__unhusk).then(() => (over = true));
    for (;;) {
      await new Promise(setImmediate);
      if (over) return real - from;
      const next = tasks.sort((a, b) => a.at - b.at).shift();
      if (next) real = Math.max(real, next.at), next.fn();
    }
  };
  return { heard, run };
}

test("the end of an animation is heard in its time, however long the computer takes to draw", { timeout: 5000 }, async () => {
  for (const [i, takes] of [() => 16, () => 4000, (n) => (n % 2 ? 1500 : 16)].entries()) {
    const { heard, run } = open(takes);
    await run((clock) => clock.advance(3000, 100));
    assert.deepEqual(heard, [1100], `case ${i}`);
  }
});

test("a look waits for real frames, which tell the page how large things are and where", { timeout: 5000 }, async () => {
  const { run } = open(() => 300);
  assert.ok(await run((clock) => clock.settle(3)) >= 900);
});

test("a page that is never drawn is not waited for long", { timeout: 5000 }, async () => {
  const hidden = open(() => Infinity, false);
  assert.ok(await hidden.run((clock) => clock.settle(8)) < 100);
  assert.ok(await hidden.run((clock) => clock.advance(3000, 100)) < 1500);
  // This one was drawn until something hid it.
  const gone = open((n) => (n < 3 ? 16 : Infinity));
  assert.ok(await gone.run((clock) => clock.settle(8)) < 6000);
  assert.ok(await gone.run((clock) => clock.settle(8)) < 100);
});
