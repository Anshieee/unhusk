// Time in a page stands still until __unhusk.advance(). This runs before the app's own scripts, in
// every page and frame and also in the preload. A preload has its own Date and its own timers, but
// the same document, so the page leads and tells the preload the time through events.
(START, preload) => {
  if (globalThis.__unhusk) return void (preload && globalThis.__unhusk.join(preload));
  const real = { setTimeout: globalThis.setTimeout.bind(globalThis), Date: globalThis.Date };
  let now = 0; // Milliseconds since START.
  let seq = 0;
  let fired = 0; // Timers that ran since the clock last moved.
  let running = null;
  let leading = false;
  const timers = new Map();
  let frames = new Map();
  const effects = [];
  const errors = [];
  let note = (kind, detail = {}) => void effects.push({ kind, ...detail });
  const tell = (what, detail) => document.dispatchEvent(new CustomEvent(`unhusk-${what}`, { detail }));
  const hear = (what, fn) => document.addEventListener(`unhusk-${what}`, (e) => fn(e.detail));

  const call = (fn, args) => {
    try {
      typeof fn === "function" ? fn(...args) : (0, eval)(String(fn));
    } catch (e) {
      errors.push(String((e && e.stack) || e));
    }
  };
  const add = (every) => (fn, ms, ...args) => {
    // A timer that keeps starting itself anew takes 4 ms from the sixth time on, as in every browser.
    // One that does so in a roundabout way is stopped by the count. Else the clock would never move.
    const depth = running ? running.depth + 1 : 0;
    const delay = Math.max(every || depth > 5 || fired > 100 ? 4 : 0, Number(ms) || 0);
    timers.set(++seq, { id: seq, fn, args, at: now + delay, every: every ? delay : 0, order: seq, depth });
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
  Object.defineProperty(performance, "timeOrigin", { value: START, configurable: true });

  class FakeDate extends real.Date {
    constructor(...a) {
      a.length ? super(...a) : super(START + now);
    }
    static now() {
      return START + now;
    }
  }
  globalThis.Date = new Proxy(FakeDate, { apply: () => new FakeDate().toString() });
  // These take the moment they are called when they are given no other.
  const dates = Intl.DateTimeFormat.prototype;
  const { get } = Object.getOwnPropertyDescriptor(dates, "format");
  Object.defineProperty(dates, "format", {
    configurable: true,
    get() {
      const format = get.call(this);
      return (d = START + now) => format(d);
    },
  });
  const { formatToParts } = dates;
  dates.formatToParts = function (d = START + now) {
    return formatToParts.call(this, d);
  };
  if (globalThis.Temporal) {
    const T = Temporal.Now, instant = () => Temporal.Instant.fromEpochMilliseconds(START + now), zoned = (zone = T.timeZoneId()) => instant().toZonedDateTimeISO(zone);
    Object.assign(T, { instant, zonedDateTimeISO: zoned, plainDateTimeISO: (z) => zoned(z).toPlainDateTime(), plainDateISO: (z) => zoned(z).toPlainDate(), plainTimeISO: (z) => zoned(z).toPlainTime() });
  }

  const move = (time) => {
    if (time > now) [now, fired] = [time, 0];
    if (leading) tell("time", now);
  };
  const due = (end) => {
    let next = null;
    for (const t of timers.values()) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.order < next.order))) next = t;
    return next;
  };
  const fire = (t) => {
    move(t.at);
    fired++;
    running = t;
    if (t.every) Object.assign(t, { at: t.at + t.every, order: ++seq });
    else timers.delete(t.id);
    call(t.fn, t.args);
  };
  const paint = () => {
    if (leading) tell("frame");
    const drawn = frames;
    frames = new Map();
    for (const fn of drawn.values()) call(fn, [now]);
  };
  const until = async (end) => {
    for (let t; (t = due(end)); await null) fire(t);
    running = null;
    move(end);
  };
  const breathe = () => new Promise((r) => real.setTimeout(r, 0));
  // Long waits take thousands of turns. A message is quicker than a timer, which browsers slow down.
  const { port1, port2 } = new MessageChannel();
  let woken = null;
  port1.onmessage = () => woken?.();
  let turn = 0;
  const hop = () => (++turn % 50 ? new Promise((r) => ((woken = r), port2.postMessage(0))) : breathe());
  const lead = (work) => async (...a) => {
    leading = true;
    try {
      await work(...a);
    } finally {
      leading = false;
    }
  };

  globalThis.__unhusk = {
    effects,
    errors,
    now: () => now,
    note: (...a) => note(...a),
    /** Sets the time without letting it pass. */
    start(time) {
      for (const t of timers.values()) t.at += time - now;
      now = time;
    },
    /** A preload can talk to the main process: it knows the time a page before this one was left at. */
    join(side) {
      note = side.note;
      globalThis.__unhusk.start(side.time);
      addEventListener("pagehide", () => side.left(now));
    },
    advance: lead(async (ms) => {
      const end = now + ms;
      // A frame every 100 ms is enough for apps that draw from requestAnimationFrame.
      while (now < end) {
        await until(Math.min(end, now + 100));
        paint();
        await hop();
      }
    }),
    // Lets promises and timers that are due finish without moving the clock.
    flush: lead(async () => {
      await until(now);
      await breathe();
    }),
    // The same, and draws what is waiting to be drawn.
    settle: lead(async () => {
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
    }),
  };

  hear("time", (time) => {
    if (leading) return;
    for (let t; (t = due(time)); ) fire(t);
    running = null;
    move(time);
  });
  hear("frame", () => leading || paint());
  // Whichever of the two is there first, the page learns the time before its own scripts run.
  if (preload) {
    globalThis.__unhusk.join(preload);
    hear("ask", () => tell("start", now));
    tell("start", now);
  } else {
    hear("start", (time) => globalThis.__unhusk.start(time));
    tell("ask");
  }
}
