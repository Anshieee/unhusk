// What a page may not do while it is recorded: notify, make a sound, touch the clipboard, open a
// panel of the system. It is noted instead. Runs right after clock.js, also in the preload.
() => {
  if (!globalThis.__unhusk || globalThis.__unhusk.heldBack) return;
  const { note, board } = globalThis.__unhusk;
  globalThis.__unhusk.heldBack = true;

  if (globalThis.Notification) {
    globalThis.Notification = class extends EventTarget {
      constructor(title, o = {}) {
        super();
        note("notification", { title: String(title), body: String(o.body ?? "") });
      }
      close() {}
      static permission = "granted";
      static requestPermission = async () => "granted";
    };
  }
  if (globalThis.HTMLMediaElement) {
    // Nothing is heard, but the app is told that it plays, and that it has ended when its time is up.
    const { prototype } = HTMLMediaElement, playing = new Map();
    const say = (media, ...events) => events.forEach((e) => media.dispatchEvent(new Event(e)));
    const start = (media) => (playing.set(media), note("sound", { src: String(media.currentSrc || media.src).split("/").pop() }));
    const stop = (media, ...events) => {
      if (!playing.has(media)) return;
      clearTimeout(playing.get(media));
      playing.delete(media);
      say(media, "pause", ...events);
    };
    Object.defineProperty(prototype, "paused", { configurable: true, get() { return !playing.has(this); } });
    prototype.play = async function () {
      if (playing.has(this)) return;
      start(this);
      const time = () => playing.has(this) && !this.loop && Number.isFinite(this.duration) && playing.set(this, setTimeout(() => stop(this, "ended"), (this.duration - this.currentTime) * 1000));
      this.readyState ? time() : this.addEventListener("loadedmetadata", time, { once: true });
      say(this, "play", "playing");
    };
    prototype.pause = function () {
      stop(this);
    };
    // With the attribute "autoplay" the browser starts it.
    addEventListener("play", (e) => e.isTrusted && !playing.has(e.target) && start(e.target), true);
    let last;
    for (const C of [globalThis.AudioScheduledSourceNode, globalThis.AudioBufferSourceNode]) {
      const old = C && Object.hasOwn(C.prototype, "start") && C.prototype.start;
      if (old) C.prototype.start = function (...a) {
        if (last !== (last = performance.now())) note("sound", { src: "Web Audio" });
        return old.apply(this, a);
      };
    }
  }
  if (globalThis.SpeechSynthesis) SpeechSynthesis.prototype.speak = (u) => note("speech", { message: String(u?.text ?? "") });
  globalThis.print = () => note("print");
  for (const [k, kind] of Object.entries({ showOpenFilePicker: "open-dialog", showDirectoryPicker: "open-dialog", showSaveFilePicker: "save-dialog" }))
    if (globalThis[k]) globalThis[k] = async () => {
      note(kind);
      throw new DOMException("The user aborted a request.", "AbortError");
    };

  // Calendars, colours and the list of a <select> are windows of the system.
  for (const C of [globalThis.HTMLInputElement, globalThis.HTMLSelectElement]) {
    const old = C?.prototype.showPicker;
    if (old) C.prototype.showPicker = function () {
      this.type === "file" ? old.call(this) : note("picker", { message: this.type });
    };
  }
  addEventListener("click", (e) => {
    if (!e.composedPath()[0].matches?.("input[type=color]") || e.defaultPrevented) return;
    e.preventDefault();
    note("picker", { message: "color" });
  }, true);
  // These ask the person for a permission.
  const refuse = (what) => {
    note("permission", { message: what });
    return new DOMException("Permission denied", "NotAllowedError");
  };
  if (globalThis.MediaDevices) for (const m of ["getUserMedia", "getDisplayMedia"]) MediaDevices.prototype[m] = async () => {
    throw refuse(m === "getUserMedia" ? "camera or microphone" : "screen recording");
  };
  if (globalThis.Geolocation) for (const m of ["getCurrentPosition", "watchPosition"]) Geolocation.prototype[m] = (_found, failed) => {
    failed?.({ code: 1, message: refuse("location").message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  };

  // The app gets a clipboard of its own. The person's is neither read nor written.
  const copy = (text) => {
    board.set(String(text));
    note("copy", { message: `text: ${String(text).slice(0, 200)}` });
  };
  if (globalThis.Clipboard) {
    Object.assign(Clipboard.prototype, {
      writeText: async (text) => copy(text),
      readText: async () => board.get(),
      write: async (items) => {
        for (const i of items) i.types.includes("text/plain") ? copy(await (await i.getType("text/plain")).text()) : note("copy", { message: i.types.join(", ") });
      },
      read: async () => (board.get() ? [new ClipboardItem({ "text/plain": new Blob([board.get()], { type: "text/plain" }) })] : []),
    });
  }
  const { execCommand } = Document.prototype;
  Document.prototype.execCommand = function (name, ...a) {
    const what = String(name).toLowerCase(), at = this.activeElement ?? this.body;
    if (!/^(copy|cut|paste)$/.test(what)) return execCommand.call(this, name, ...a);
    const event = new ClipboardEvent(what, { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    if (what === "paste") {
      event.clipboardData.setData("text/plain", board.get());
      return !at.dispatchEvent(event) || execCommand.call(this, "insertText", false, board.get());
    }
    const text = /^(input|textarea)$/i.test(at.tagName) ? at.value.slice(at.selectionStart, at.selectionEnd) : String(this.getSelection());
    // An app that stops the event has put something else on the clipboard.
    if (!at.dispatchEvent(event)) copy(event.clipboardData.getData("text/plain"));
    else if (text) {
      copy(text);
      if (what === "cut") execCommand.call(this, "delete");
    }
    return true;
  };
}
