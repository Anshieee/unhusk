// What a page may not do while it is recorded: notify, make a sound, touch the clipboard, open a
// panel of the system. It is noted instead. Runs right after clock.js, also in the preload.
() => {
  const { note, held } = globalThis.__unhusk;
  if (held) return;
  globalThis.__unhusk.held = true;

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
    HTMLMediaElement.prototype.play = async function () {
      note("sound", { src: String(this.currentSrc || this.src).split("/").pop() });
    };
  }
  if (globalThis.SpeechSynthesis) SpeechSynthesis.prototype.speak = (u) => note("speech", { message: String(u?.text ?? "") });
  globalThis.print = () => note("print");
  for (const [k, kind] of Object.entries({ showOpenFilePicker: "open-dialog", showDirectoryPicker: "open-dialog", showSaveFilePicker: "save-dialog" }))
    if (globalThis[k]) globalThis[k] = async () => {
      note(kind);
      throw new DOMException("The user aborted a request.", "AbortError");
    };

  // The page gets a clipboard of its own. The person's is neither read nor written.
  let kept = "";
  const copy = (text) => {
    kept = String(text);
    note("copy", { message: `text: ${kept.slice(0, 200)}` });
  };
  if (globalThis.Clipboard) {
    Object.assign(Clipboard.prototype, {
      writeText: async (text) => copy(text),
      readText: async () => kept,
      write: async (items) => {
        for (const i of items) i.types.includes("text/plain") ? copy(await (await i.getType("text/plain")).text()) : note("copy", { message: i.types.join(", ") });
      },
      read: async () => (kept ? [new ClipboardItem({ "text/plain": new Blob([kept], { type: "text/plain" }) })] : []),
    });
  }
  const { execCommand } = Document.prototype;
  Document.prototype.execCommand = function (name, ...a) {
    const what = String(name).toLowerCase(), at = this.activeElement ?? this.body;
    if (what === "paste") return execCommand.call(this, "insertText", false, kept);
    if (what !== "copy" && what !== "cut") return execCommand.call(this, name, ...a);
    const text = /^(input|textarea)$/i.test(at.tagName) ? at.value.slice(at.selectionStart, at.selectionEnd) : String(this.getSelection());
    const event = new ClipboardEvent(what, { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    // An app that stops the event has put something else on the clipboard.
    if (!at.dispatchEvent(event)) copy(event.clipboardData.getData("text/plain"));
    else if (text) {
      copy(text);
      if (what === "cut") execCommand.call(this, "delete");
    }
    return true;
  };
}
