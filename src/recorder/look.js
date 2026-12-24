// Runs in the page. Returns what a person can see, plus the styles a port needs. `scale` is the
// number of pixels in a point of the window. The app may have zoomed its page, which makes them more.
(scale) => {
  const W = innerWidth, H = innerHeight, zoom = devicePixelRatio / scale;
  const clean = (s) => s.replace(/[\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
  const box = (r) => [r.x, r.y, r.width, r.height].map((n) => Math.round(n * zoom * 100) / 100);
  /** What is left of a box inside an area [left, top, right, bottom]. */
  const cut = (a, l, t, r, b) => [Math.max(a[0], l), Math.max(a[1], t), Math.min(a[2], r), Math.min(a[3], b)];
  /** Some of it can be seen. A label for screen readers is often one pixel large, and cannot. */
  const inside = (r, area) => {
    const [l, t, right, bottom] = cut(area, r.left, r.top, r.right, r.bottom);
    return right - l > 1 && bottom - t > 1;
  };
  /** An element without a box of its own, like a slot, still shows its children. */
  const drawnAtAll = (e, c) => c.display === "contents" || e.checkVisibility({ opacityProperty: true, checkOpacity: true });
  /** In such a font the word "home" or a plus sign is a picture. Its pixels are compared, not the word. */
  const icons = (c) => /icons?\b|symbols\b|awesome/i.test(c.fontFamily.split(",")[0]);
  /** Open dialogs and popovers are drawn above everything, and nothing around them cuts them. */
  const TOP = [":modal", ":popover-open"].filter((s) => CSS.supports(`selector(${s})`)).join();
  const language = (e) => {
    try {
      return new Intl.Locale(e.closest("[lang]")?.lang || "en").toString();
    } catch {
      return "en"; // As in lang="en_US", which is a mistake that browsers forgive.
    }
  };
  /** A text as `text-transform` shows it. `before` is the character in front of it. */
  const cased = (t, e, how, before = " ") => {
    if (how === "uppercase") return t.toLocaleUpperCase(language(e));
    if (how === "lowercase") return t.toLocaleLowerCase(language(e));
    if (how !== "capitalize") return t;
    // Chromium does this the same way in every language, so a Turkish i becomes I. A letter that would become two stays.
    const up = (s) => (s.toUpperCase().length === s.length ? s.toUpperCase() : s);
    return [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(before + t)].map(({ segment: [first, ...more] }) => up(first) + more.join("")).join("").slice(before.length);
  };
  const path = (e) => {
    if (e.id) return "#" + CSS.escape(e.id);
    const p = e.parentElement;
    if (!p || e === document.body) return e.tagName.toLowerCase();
    const n = [...p.children].filter((c) => c.tagName === e.tagName);
    return path(p) + " > " + e.tagName.toLowerCase() + (n.length > 1 ? `:nth-of-type(${n.indexOf(e) + 1})` : "");
  };
  /** Child nodes as they are drawn: through open shadow roots and slots. */
  const drawn = (e) => (e.shadowRoot ? e.shadowRoot.childNodes : e.tagName === "SLOT" && e.assignedNodes().length ? e.assignedNodes() : e.childNodes);
  /** Whether the pieces of a line begin at the right here. */
  const rtl = (c) => c.direction === "rtl" || undefined;
  /** Where something begins that is placed in this element. */
  const corner = (e, c, r = e.getClientRects()[0] ?? e.getBoundingClientRect()) => [r.x + parseFloat(c.borderLeftWidth) - e.scrollLeft, r.y + parseFloat(c.borderTopWidth) - e.scrollTop];
  /** The box of such a text when it is placed freely. No script can ask for it, but the browser says how it came about. */
  const placed = (c, [x, y]) => {
    const n = (...names) => names.reduce((sum, name) => sum + (parseFloat(c[name]) || 0), 0), m = new DOMMatrix(c.transform);
    const around = (a, b) => (c.boxSizing === "border-box" ? 0 : n(`padding${a}`, `padding${b}`, `border${a}Width`, `border${b}Width`));
    return { x: x + n("left", "marginLeft") + m.e, y: y + n("top", "marginTop") + m.f, width: n("width") + around("Left", "Right"), height: n("height") + around("Top", "Bottom") };
  };
  /** Text a stylesheet puts before or after an element. Counters are not read. `from` is where placed things begin. */
  const added = (e, where, from) => {
    const c = getComputedStyle(e, where);
    if (/^(none|normal)$/.test(c.content) || c.display === "none" || c.visibility !== "visible" || c.opacity === "0" || icons(c)) return;
    let said = "";
    for (const part of c.content.match(/"(?:[^"\\]|\\.)*"|[^"\s]+/g)) {
      if (part === "/") break; // What follows is for screen readers.
      if (part[0] !== '"') return;
      said += part.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    if (clean(said)) text.push({ text: cased(clean(said), e, c.textTransform), rect: box(from[c.position] ? placed(c, from[c.position]) : e.getBoundingClientRect()), rtl: rtl(c) });
  };
  /** Words a control shows that are not text in the page. */
  const label = (e) => {
    if (e.tagName === "SELECT") return e.multiple || e.size > 1 ? "" : (e.selectedOptions[0]?.label ?? "");
    if (/^(password|checkbox|radio|range|color|file|image|hidden|week)$/.test(e.type)) return "";
    if (/^(submit|reset)$/.test(e.type) && !e.hasAttribute("value")) return e.type === "submit" ? "Submit" : "Reset";
    const day = { year: "numeric", month: "2-digit", day: "2-digit" }, hour = { hour: "2-digit", minute: "2-digit", second: /:\d+:/.test(e.value) ? "2-digit" : undefined };
    const how = e.value && { date: day, time: hour, "datetime-local": { ...day, ...hour }, month: { year: "numeric", month: "long" } }[e.type];
    return how ? new Intl.DateTimeFormat(undefined, { ...how, timeZone: "UTC" }).format(e.valueAsDate ?? Date.parse(`${e.value}Z`)) : e.value;
  };
  const text = [];
  const elements = [];
  /** The character in front of the next text. In <b>3</b>items it tells that "items" is not a word of its own. */
  let before = " ";
  const all = [0, 0, W, H];
  /**
   * `area` is what may be seen of an element by where it is placed: in the flow, `absolute` or
   * `fixed`. Something placed freely leaves a scrolling box that is not its container, and begins
   * at the corner of that: `from`.
   */
  const walk = (e, area, from) => {
    const c = getComputedStyle(e);
    if (!drawnAtAll(e, c)) return;
    const apart = !/^(inline|contents)$/.test(c.display) || /^(br|img|svg|canvas|video|iframe)$/i.test(e.tagName);
    if (apart) before = " ";
    // Something hidden may hold something visible.
    const shown = c.visibility === "visible";
    const r = e.getBoundingClientRect();
    const mine = TOP && e.matches(TOP) ? all : (area[c.position] ?? area.flow);
    const here = shown && inside(r, mine);
    if (here) {
      const edges = ["Top", "Right", "Bottom", "Left"].map((s) => [parseFloat(c[`border${s}Width`]), c[`border${s}Color`]]);
      const bg = c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.backgroundImage !== "none";
      const icon = ["::before", "::after"].some((p) => !["none", "normal", '""'].includes(getComputedStyle(e, p).content));
      const paints = bg || edges.some((x) => x[0]) || icon || /^(img|svg|canvas|video|input|textarea|select|progress)$/i.test(e.tagName);
      if (/^(input|textarea|select)$/i.test(e.tagName) && clean(label(e))) text.push({ text: clean(label(e)), rect: box(r), rtl: rtl(c) });
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (paints || own || e.onclick || c.cursor === "pointer")
        elements.push({
          path: path(e), tag: e.tagName.toLowerCase(), rect: box(r), paints, color: c.color, background: c.backgroundColor,
          image: c.backgroundImage === "none" ? undefined : c.backgroundImage.slice(0, 200),
          font: `${c.fontWeight} ${c.fontSize}/${c.lineHeight} ${c.fontFamily}`, border: edges.some((x) => x[0]) ? edges : undefined,
          radius: c.borderRadius === "0px" ? undefined : c.borderRadius, shadow: c.boxShadow === "none" ? undefined : c.boxShadow,
          opacity: c.opacity === "1" ? undefined : c.opacity, icon: icon || undefined, placeholder: (!e.value && e.placeholder) || undefined,
        });
    }
    // The window itself scrolls what overflows the page, so the page's own box cuts nothing.
    const cuts = e !== document.body && c.display !== "contents" && c.display !== "inline" ? c : {};
    const [across, down] = ["overflowX", "overflowY"].map((o) => (cuts[o] ?? "visible") !== "visible");
    const flow = across || down ? cut(mine, across ? r.left : -Infinity, down ? r.top : -Infinity, across ? r.right : Infinity, down ? r.bottom : Infinity) : mine;
    const holds = ["transform", "translate", "rotate", "scale", "filter", "backdropFilter", "perspective"].some((k) => (c[k] ?? "none") !== "none") || /layout|paint|strict|content/.test(c.contain) || /transform|filter|perspective/.test(c.willChange);
    const next = { flow, absolute: holds || c.position !== "static" ? flow : area.absolute, fixed: holds ? flow : area.fixed };
    const start = { absolute: holds || c.position !== "static" ? corner(e, c) : from.absolute, fixed: holds ? corner(e, c) : from.fixed };
    if (here) added(e, "::before", start);
    // Text that is not in an element of its own has a place on the page even where it is not drawn.
    const shut = c.contentVisibility === "hidden" || (e.tagName === "DETAILS" && !e.open);
    for (const n of drawn(e)) {
      if (n.nodeType === 1) walk(n, next, start);
      if (n.nodeType !== 3 || !n.data) continue;
      const ahead = /^\s/.test(n.data) ? " " : before;
      before = n.data.at(-1);
      if (!shown || shut || !clean(n.data) || icons(c)) continue;
      const g = document.createRange();
      g.selectNodeContents(n);
      const q = g.getBoundingClientRect();
      if (inside(q, flow)) text.push({ text: cased(clean(n.data), n.parentElement ?? e, c.textTransform, ahead), rect: box(q), rtl: rtl(c) });
    }
    if (here) added(e, "::after", start);
    if (apart) before = " ";
  };
  walk(document.body, { flow: all, absolute: all, fixed: all }, { absolute: [-scrollX, -scrollY], fixed: [0, 0] });
  return { title: document.title, zoom: zoom === 1 ? undefined : zoom, text, elements };
}
