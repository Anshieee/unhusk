// Runs in every page before the app's own scripts. Time stands still until __unhusk.advance().
(() => {
  if (globalThis.__unhusk) return;
  const START = __START__;
  const real = { setTimeout: globalThis.setTimeout.bind(globalThis), Date: globalThis.Date };
  let now = 0;
  let seq = 0;
  const timers = new Map();
  let frames = new Map();
  const effects = [];
  const errors = [];

  const call = (fn, args) => {
    try {
      typeof fn === "function" ? fn(...args) : (0, eval)(String(fn));
    } catch (e) {
      errors.push(String((e && e.stack) || e));
    }
  };
  const add = (every) => (fn, ms, ...args) => {
    const delay = Math.max(every ? 1 : 0, Number(ms) || 0);
    timers.set(++seq, { fn, args, at: now + delay, every: every ? delay : 0, order: seq });
    return seq;
  };
  const clear = (id) => void timers.delete(Number(id));
  globalThis.setTimeout = add(false);
  globalThis.setInterval = add(true);
  globalThis.clearTimeout = clear;
  globalThis.clearInterval = clear;
  globalThis.requestAnimationFrame = (fn) => (frames.set(++seq, fn), seq);
  globalThis.cancelAnimationFrame = (id) => void frames.delete(id);
  globalThis.requestIdleCallback = (fn) => add(false)(() => fn({ didTimeout: false, timeRemaining: () => 10 }), 0);
  globalThis.cancelIdleCallback = clear;
  performance.now = () => now;

  class FakeDate extends real.Date {
    constructor(...a) {
      a.length ? super(...a) : super(START + now);
    }
    static now() {
      return START + now;
    }
  }
  globalThis.Date = new Proxy(FakeDate, { apply: () => new FakeDate().toString() });

  if (globalThis.Notification) {
    globalThis.Notification = class extends EventTarget {
      constructor(title, o = {}) {
        super();
        effects.push({ kind: "notification", title: String(title), body: String(o.body ?? "") });
      }
      close() {}
      static permission = "granted";
      static requestPermission = async () => "granted";
    };
  }
  if (globalThis.HTMLMediaElement) {
    HTMLMediaElement.prototype.play = async function () {
      effects.push({ kind: "sound", src: String(this.currentSrc || this.src).split("/").pop() });
    };
  }

  const paint = () => {
    const due = frames;
    frames = new Map();
    for (const fn of due.values()) call(fn, [now]);
  };
  const breathe = () => new Promise((r) => real.setTimeout(r, 0));
  // Long waits take thousands of turns. A message is quicker than a timer, which browsers slow down.
  const { port1, port2 } = new MessageChannel();
  let woken = null;
  port1.onmessage = () => woken?.();
  let turn = 0;
  const hop = () => (++turn % 50 ? new Promise((r) => ((woken = r), port2.postMessage(0))) : breathe());
  const until = async (end) => {
    for (;;) {
      let next = null;
      for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at || (t.at === next[1].at && t.order < next[1].order))) next = [id, t];
      if (!next) break;
      const [id, t] = next;
      now = Math.max(now, t.at);
      if (t.every) t.at += t.every;
      else timers.delete(id);
      call(t.fn, t.args);
      await Promise.resolve();
    }
    now = end;
  };
  globalThis.__unhusk = {
    effects,
    errors,
    now: () => now,
    async advance(ms) {
      const end = now + ms;
      // A frame every 100 ms is enough for apps that draw from requestAnimationFrame.
      while (now < end) {
        await until(Math.min(end, now + 100));
        paint();
        await hop();
      }
    },
    // Lets promises, zero timers and queued frames finish without moving the clock.
    async settle() {
      for (let i = 0; i < 8; i++) {
        await until(now);
        paint();
        await breathe();
      }
      for (const a of document.getAnimations()) {
        try {
          a.finish();
        } catch {
          a.pause();
          a.currentTime = 0;
        }
      }
      await breathe();
    },
  };
})();
