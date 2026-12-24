// Runs in the page. Returns what a person can see, plus the styles a port needs.
(() => {
  const W = innerWidth, H = innerHeight;
  const clean = (s) => s.replace(/[\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
  const box = (r) => [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100);
  const inside = (r) => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.x < W && r.y < H;
  /** An element without a box of its own, like a slot, still shows its children. */
  const drawnAtAll = (e, c) => c.display === "contents" || e.checkVisibility({ opacityProperty: true });
  const cased = (t, e, how) => {
    const lang = e.closest("[lang]")?.lang || "en";
    if (how === "uppercase") return t.toLocaleUpperCase(lang);
    if (how === "lowercase") return t.toLocaleLowerCase(lang);
    return how === "capitalize" ? t.replace(/(^|\s)(\S)/g, (_, a, b) => a + b.toLocaleUpperCase(lang)) : t;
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
  const text = [];
  const elements = [];
  const walk = (e) => {
    const c = getComputedStyle(e);
    if (!drawnAtAll(e, c)) return;
    // Something hidden may hold something visible.
    const shown = c.visibility === "visible";
    const r = e.getBoundingClientRect();
    if (shown && inside(r)) {
      const edges = ["Top", "Right", "Bottom", "Left"].map((s) => [parseFloat(c[`border${s}Width`]), c[`border${s}Color`]]);
      const bg = c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.backgroundImage !== "none";
      const icon = ["::before", "::after"].some((p) => !["none", "normal", '""'].includes(getComputedStyle(e, p).content));
      const paints = bg || edges.some((x) => x[0]) || icon || /^(img|svg|canvas|video|input|textarea|select|progress)$/i.test(e.tagName);
      const field = /^(input|textarea)$/i.test(e.tagName) && !/^(checkbox|radio|range|color|file)$/.test(e.type);
      if (field) {
        const v = clean(e.type === "password" ? "" : e.value || "");
        if (v) text.push({ text: v, rect: box(r) });
      }
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (paints || own || e.onclick || c.cursor === "pointer")
        elements.push({
          path: path(e), tag: e.tagName.toLowerCase(), rect: box(r), paints, color: c.color, background: c.backgroundColor,
          image: c.backgroundImage === "none" ? undefined : c.backgroundImage.slice(0, 200),
          font: `${c.fontWeight} ${c.fontSize}/${c.lineHeight} ${c.fontFamily}`, border: edges.some((x) => x[0]) ? edges : undefined,
          radius: c.borderRadius === "0px" ? undefined : c.borderRadius, shadow: c.boxShadow === "none" ? undefined : c.boxShadow,
          opacity: c.opacity === "1" ? undefined : c.opacity, icon: icon || undefined,
        });
    }
    for (const n of drawn(e)) {
      if (n.nodeType === 1) walk(n);
      else if (shown && n.nodeType === 3 && clean(n.textContent)) {
        const g = document.createRange();
        g.selectNodeContents(n);
        const q = g.getBoundingClientRect();
        if (!inside(q)) continue;
        text.push({ text: cased(clean(n.textContent), n.parentElement ?? e, c.textTransform), rect: box(q) });
      }
    }
  };
  walk(document.body);
  return { title: document.title, size: [W, H], text, elements };
})();
