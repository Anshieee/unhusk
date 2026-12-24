// Time in a page stands still until __unhusk.advance(). This runs before the app's own scripts, in
// every page and frame and also in the preload. A preload has its own Date and its own timers, but
// the same document, so the page leads and the two talk through events.
(START, preload) => {
  if (globalThis.__unhusk) return void (preload && globalThis.__unhusk.join(preload));
  // Where no script may run, as in <iframe sandbox>, no timer ever ends, and nobody asks for the time.
  if (!preload && globalThis.matchMedia?.("(scripting: none)").matches) return;
  const real = { setTimeout: globalThis.setTimeout.bind(globalThis), frame: globalThis.requestAnimationFrame.bind(globalThis), now: performance.now.bind(performance) };
  let now = 0; // Milliseconds since START.
  let seq = 0;
  let fired = 0; // Timers that ran since the clock last moved.
  let reads = 0; // Times the clock was read in this task.
  let running = null;
  let leading = false;
  let leaving = false; // Another page was asked for, so this one may be gone in a moment.
  let acted = true; // The app did something, so it may have asked for a file.
  const timers = new Map();
  let frames = new Map(), drawing = new Map();
  const effects = [];
  let note = (kind, detail = {}) => void effects.push({ kind, ...detail });
  const tell = (what, detail) => document.dispatchEvent(new CustomEvent(`unhusk-${what}`, { detail }));
  const hear = (what, fn) => document.addEventListener(`unhusk-${what}`, (e) => fn(e.detail));
  // The page asks its preload for what only the main process knows: the text on the clipboard that the
  // whole app shares, and whether a file is on its way. `stop` says that it has waited long enough.
  // `draws` asks that drawings may move.
  let text = "", loading = false;
  const board = { get: () => (tell("paste"), text), set: (t) => ((text = t), tell("copy", t)), loads: (stop) => ((loading = false), tell("loads", stop), loading), draws: () => tell("draws") };

  /** An app that waits by reading the clock over and over gets further in the end. */
  const read = () => (++reads > 1e5 ? ++now : now);
  const call = (fn, args) => {
    acted = true;
    try {
      typeof fn === "function" ? fn(...args) : (0, eval)(String(fn));
    } catch (e) {
      reportError(e);
    }
  };
  const add = (every) => (fn, ms, ...args) => {
    // A timer that keeps starting itself anew takes 4 ms from the sixth time on, as in every browser.
    // One that does so in a roundabout way is stopped by the count. Else the clock would never move.
    const depth = running ? running.depth + 1 : 0;
    const delay = Math.max(every || depth > 5 || fired > 100 ? 4 : 0, ms | 0);
    timers.set(++seq, { id: seq, fn, args, at: now + delay, every: every ? delay : 0, order: seq, depth });
    return seq;
  };
  const clear = (id) => void timers.delete(Number(id));
  globalThis.setTimeout = add(false);
  globalThis.setInterval = add(true);
  globalThis.clearTimeout = clear;
  globalThis.clearInterval = clear;
  globalThis.requestAnimationFrame = (fn) => (frames.set(++seq, fn), seq);
  globalThis.cancelAnimationFrame = (id) => void (frames.delete(id), drawing.delete(id));
  globalThis.requestIdleCallback = (fn) => add(false)(() => fn({ didTimeout: false, timeRemaining: () => 10 }), 0);
  globalThis.cancelIdleCallback = clear;
  AbortSignal.timeout = (ms) => {
    const c = new AbortController();
    add(false)(() => c.abort(new DOMException("signal timed out", "TimeoutError")), ms);
    return c.signal;
  };
  if (globalThis.scheduler?.postTask) {
    const post = scheduler.postTask.bind(scheduler);
    scheduler.postTask = (fn, { delay, ...how } = {}) => (delay > 0 ? new Promise((r) => add(false)(r, delay)).then(() => post(fn, how)) : post(fn, how));
  }

  performance.now = read;
  Object.defineProperty(performance, "timeOrigin", { value: START, configurable: true });
  const stamps = new WeakMap();
  Object.defineProperty(Event.prototype, "timeStamp", {
    configurable: true, enumerable: true,
    get() {
      if (!stamps.has(this)) stamps.set(this, now);
      return stamps.get(this);
    },
  });
  // The dates that the browser makes itself, as in a structured clone, are of the same class.
  const { Date } = globalThis, today = () => START + read();
  Date.now = today;
  globalThis.Date = new Proxy(Date, { construct: (D, a, self) => Reflect.construct(D, a.length ? a : [today()], self), apply: () => new Date(today()).toString() });
  Date.prototype.constructor = globalThis.Date;
  // These take the moment they are called when they are given no other.
  const dates = Intl.DateTimeFormat.prototype;
  const { get } = Object.getOwnPropertyDescriptor(dates, "format");
  Object.defineProperty(dates, "format", {
    configurable: true,
    get() {
      const format = get.call(this);
      return (d = today()) => format(d);
    },
  });
  const { formatToParts } = dates;
  dates.formatToParts = function (d = today()) {
    return formatToParts.call(this, d);
  };
  if (globalThis.Temporal) {
    const T = Temporal.Now, instant = () => Temporal.Instant.fromEpochMilliseconds(today()), zoned = (zone = T.timeZoneId()) => instant().toZonedDateTimeISO(zone);
    Object.assign(T, { instant, zonedDateTimeISO: zoned, plainDateTimeISO: (z) => zoned(z).toPlainDateTime(), plainDateISO: (z) => zoned(z).toPlainDate(), plainTimeISO: (z) => zoned(z).toPlainTime() });
  }

  const nap = (ms) => new Promise((r) => real.setTimeout(r, ms));
  // Long waits take thousands of turns. A message is quicker than a timer, which browsers slow down.
  // Either is a new task, so whatever the last one promised is done by then.
  const { port1, port2 } = new MessageChannel();
  const waiting = [];
  port1.onmessage = () => waiting.shift()?.();
  let turn = 0;
  const hop = async () => {
    await (++turn % 50 ? new Promise((r) => (waiting.push(r), port2.postMessage(0))) : nap(0));
    reads = 0;
  };

  // What the app asks the main process, a server or a database is answered in real time. The page
  // and its preload both know what is still open, because the clock stands still until it is not.
  const asked = new Map();
  hear("asked", (id) => asked.set(id, real.now()));
  hear("answered", (id) => asked.delete(id));
  const ask = () => {
    const id = `${preload ? "preload" : "page"} ${++seq}`;
    tell("asked", id);
    return () => tell("answered", id);
  };
  const during = (promise) => promise.finally(ask());
  const wrap = (owner, names, how) => {
    for (const m of names) {
      const old = owner?.[m];
      if (old) owner[m] = function (...a) {
        return how(old.apply(this, a));
      };
    }
  };
  const ends = (...events) => (target) => {
    const done = ask();
    for (const e of events) target.addEventListener(e, done, { once: true });
    return target;
  };
  wrap(globalThis, ["fetch"], during);
  wrap(globalThis.Response?.prototype, ["json", "text", "arrayBuffer", "blob", "formData", "bytes"], during);
  wrap(globalThis.IDBFactory?.prototype, ["open", "deleteDatabase"], ends("success", "error"));
  wrap(globalThis.IDBDatabase?.prototype, ["transaction"], ends("complete", "abort"));
  const { send } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.send = function (...a) {
    const done = ask();
    this.addEventListener("loadend", done, { once: true });
    try {
      return send.apply(this, a);
    } catch (e) {
      done();
      throw e;
    }
  };
  let late = false;
  /** Real milliseconds left to wait for answers before the next look. One answer gets three seconds. */
  let patience = 10000;
  const answers = async () => {
    for (let at = real.now(); asked.size; ) {
      await hop();
      patience += at - (at = real.now());
      for (const [id, since] of asked) if (patience < 0 || at - since > 3000) (late = true), asked.delete(id);
    }
  };
  /**
   * A picture, a script or an `import()` also comes in real time. Waits for it, and says whether there was one.
   * What happens then takes a moment, and the app may ask for the next one.
   */
  const files = async () => {
    if (!acted) return false;
    acted = false;
    for (const from = real.now(); ; await nap(2)) {
      const long = real.now() - from > 3000;
      if (!board.loads(long)) {
        late ||= long;
        break;
      }
      acted = true;
    }
    if (acted) await nap(5);
    return acted;
  };
  globalThis.navigation?.addEventListener("navigate", (e) => {
    if (leaving || e.destination.sameDocument || e.downloadRequest != null) return;
    leaving = true;
    // Which functions ran is forgotten with the page, so the recorder asks now: see page.js.
    if (!preload) debugger;
  });

  // Shadow roots keep their animations to themselves.
  const roots = new Set([new WeakRef(document)]);
  wrap(Element.prototype, ["attachShadow"], (root) => (roots.add(new WeakRef(root)), root));
  const everywhere = (what) => [...roots].flatMap((r) => {
    const root = r.deref();
    return root ? [...what(root)] : (roots.delete(r), []);
  });
  const animations = () => everywhere((r) => r.getAnimations()).filter((a) => a.timeline === document.timeline && a.effect && a.playState === "running" && a.playbackRate);
  /** Drawings whose parts move by themselves. Each has a clock of its own. */
  const PARTS = "animate, animateMotion, animateTransform, set", ENDLESS = "[repeatCount=indefinite], [repeatDur=indefinite]";
  const drawings = () => new Set(everywhere((r) => r.querySelectorAll(`svg :is(${PARTS})`)).map((e) => {
    while (e.ownerSVGElement) e = e.ownerSVGElement;
    return e;
  }).filter((svg) => svg.isConnected));
  /**
   * No picture may move, or a GIF would be caught at another moment each time: see page.js. Then no
   * drawing starts either. So with the first one the page asks that they may. Those that are there by
   * then start when they are put in their place once more. A GIF that is there goes on standing still.
   */
  let started = false;
  const probe = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  /** Those that the app has stopped. Until they may move, the browser does not listen to that. */
  const stopped = new WeakSet(), { pauseAnimations, unpauseAnimations } = SVGSVGElement.prototype;
  SVGSVGElement.prototype.pauseAnimations = function () { stopped.add(this), pauseAnimations.call(this); };
  SVGSVGElement.prototype.unpauseAnimations = function () { stopped.delete(this), unpauseAnimations.call(this); };
  const begin = async () => {
    const there = drawings();
    if (started || !there.size) return there;
    if (probe.animationsPaused()) board.draws();
    for (let i = 0; i < 100 && probe.animationsPaused(); i++) await nap(10);
    started = true;
    for (const svg of drawings()) {
      const around = svg.parentNode;
      if (around !== document) (around.moveBefore ?? around.insertBefore).call(around, svg, svg.nextSibling);
      if (stopped.has(svg)) pauseAnimations.call(svg);
    }
    return drawings();
  };
  /** When each was last moved, or a drawing began. The browser's own clock for them has been stopped: see page.js. */
  const moved = new WeakMap();
  const animate = (svgs) => {
    let ended = false;
    for (const svg of svgs) {
      if (!moved.has(svg) || stopped.has(svg)) moved.set(svg, now - svg.getCurrentTime() * 1000);
      svg.setCurrentTime((now - moved.get(svg)) / 1000);
    }
    for (const a of animations()) {
      const past = (now - (moved.get(a) ?? now)) * a.playbackRate, end = past < 0 ? 0 : a.effect.getComputedTiming().endTime;
      moved.set(a, now);
      if (!past) continue;
      a.currentTime = past < 0 ? Math.max(end, a.currentTime + past) : Math.min(end, a.currentTime + past);
      ended ||= a.currentTime === end;
    }
    return ended;
  };
  /**
   * For a look, a movement of up to two seconds that is under way is shown at its end, and one that
   * never ends at its beginning. Longer ones, like the bar of a message that goes away, stay as they are.
   */
  const posed = new Map();
  /** The second at which a part of a drawing stops, if it is under way and takes two seconds at most. */
  const stops = (part, at) => {
    try {
      const from = part.getStartTime(), long = part.getSimpleDuration() * (parseFloat(part.getAttribute("repeatCount")) || 1);
      return from <= at && long <= 2 ? from + long - 1e-3 : 0;
    } catch {
      return 0; // It has not begun, or is over, or has no end.
    }
  };
  const pose = () => {
    for (const a of animations()) {
      const { endTime, activeDuration, delay } = a.effect.getComputedTiming(), at = a.currentTime;
      const to = endTime === Infinity ? 0 : activeDuration <= 2000 && at >= delay ? endTime - 0.01 : at;
      if (to === at) continue;
      posed.set(a, at);
      a.currentTime = to;
    }
    for (const svg of drawings()) {
      const at = svg.getCurrentTime(), to = svg.querySelector(ENDLESS) ? 0 : Math.max(at, ...[...svg.querySelectorAll(PARTS)].map((part) => stops(part, at)));
      if (to === at || stopped.has(svg)) continue;
      posed.set(svg, at);
      svg.setCurrentTime(to);
    }
  };
  const unpose = () => {
    for (const [a, at] of posed) {
      if (a.setCurrentTime) a.setCurrentTime(at);
      else if (a.playState === "running") a.currentTime = at;
    }
    posed.clear();
  };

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
  /** When the preload's next timer is due. */
  let theirs = Infinity;
  const next = (end) => ((theirs = Infinity), tell("next", end), theirs);
  /**
   * Runs what is due, one timer after the other, the preload's and the page's. `early(at)` says how
   * many real milliseconds it is still too early for a moment. Stops when the page is being left.
   */
  const until = async (end, early = () => 0) => {
    for (;;) {
      await answers();
      if (leaving) return;
      const t = due(end), other = next(end), at = Math.min(t?.at ?? end, other);
      if (at > now && (await files())) continue;
      if (at > now && early(at) > 0) {
        await nap(Math.min(early(at), 10));
        continue;
      }
      if (!t && other === Infinity) return move(end);
      if (t?.at < other) fire(t);
      else move(other), (acted = true), tell("fire", other);
      await hop();
      running = null;
    }
  };
  const draw = async (pause) => {
    drawing = frames;
    frames = new Map();
    for (const [id, fn] of drawing) {
      if (!drawing.has(id)) continue;
      call(fn, [now]);
      await pause?.();
    }
  };
  /**
   * Whether the browser draws this page. A busy computer can take seconds for one frame, and a page
   * that is out of sight inside another may never get any. So the first is waited for much longer.
   */
  let drawn = globalThis.top === globalThis;
  real.frame(() => (drawn = true));
  const frame = async () => {
    let came = false;
    const next = new Promise((r) => real.frame(() => r((came = drawn = true))));
    await Promise.race([next, nap(drawn ? 5000 : 1000)]);
    drawn = came;
  };
  const paint = async () => {
    // What waits for the end of an animation hears of it with a real frame.
    if (animate(await begin())) await frame();
    tell("frame");
    await draw(hop);
    await hop();
  };
  const lead = (work) => async (...a) => {
    leading = acted = true;
    leaving = false;
    unpose();
    try {
      await work(...a);
      return now;
    } finally {
      leading = false;
    }
  };

  // Each of these returns the time it got to.
  globalThis.__unhusk = {
    effects, board, during,
    note: (...a) => note(...a),
    /** Whether something was not waited for any longer since this was last asked. */
    late: () => ((patience = 10000), [late, (late = false)][0]),
    time: () => now,
    /** Whether the clock stands still because an answer is still to come. */
    waits: () => asked.size > 0,
    /** Sets the time without letting it pass. It never goes back. */
    start(time) {
      for (const t of timers.values()) t.at += Math.max(0, time - now);
      return (now = Math.max(now, time));
    },
    /** A preload can talk to the main process: it knows the time a page before this one was left at. */
    join(side) {
      note = side.note;
      Object.assign(board, side.board);
      globalThis.__unhusk.start(side.time);
      hear("paste", () => tell("text", board.get()));
      hear("copy", (t) => board.set(t));
      hear("loads", (stop) => tell("loading", board.loads(stop)));
      hear("draws", () => side.board.draws());
      addEventListener("pagehide", () => side.left(now));
    },
    /**
     * Lets time pass until `end`, with a frame every `every` ms. `pace` is how many real milliseconds
     * one takes at least. It stops early when the page is being left.
     */
    advance: lead(async (end, every, pace = 0) => {
      const from = real.now(), start = now;
      for (let n = 1; now < end && !leaving; n++) {
        await until(Math.min(end, start + Math.round(n * every)), (at) => (at - start) * pace - (real.now() - from));
        if (!leaving) await paint();
      }
    }),
    /** Lets promises and timers that are due finish without moving the clock. */
    flush: lead(async () => {
      await until(now);
      await nap(0);
    }),
    /** The same, draws a few frames, and holds still what moves. */
    settle: lead(async (rounds) => {
      for (let i = 0; i < rounds; i++) {
        // So does what watches how large something is, or whether it is in sight.
        if (drawn) await frame();
        await until(now);
        await paint();
        await nap(0);
      }
      pose();
      await nap(0);
    }),
  };

  // The preload does as the page says.
  hear("next", (end) => {
    if (leading) return;
    running = null;
    const t = due(end);
    if (t) tell("due", t.at);
  });
  hear("due", (at) => (theirs = at));
  hear("fire", (time) => {
    reads = 0;
    const t = leading ? null : due(time);
    if (t) fire(t);
  });
  hear("time", (time) => leading || move(time));
  hear("frame", () => {
    reads = 0;
    if (!leading) draw();
  });
  hear("text", (t) => (text = t));
  hear("loading", (is) => (loading = is));
  // Whichever of the two is there first, the page learns the time before its own scripts run.
  if (preload) {
    globalThis.__unhusk.join(preload);
    hear("ask", () => tell("start", now));
    tell("start", now);
  } else {
    hear("start", (time) => globalThis.__unhusk.start(time));
    tell("ask");
    try {
      if (parent !== globalThis) globalThis.__unhusk.start(parent.__unhusk.time());
    } catch {} // The page around this frame is from another site.
  }
}
