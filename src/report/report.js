const { looks, first } = JSON.parse(document.getElementById("data").textContent);
const $ = (id) => document.getElementById(id);
const fig = $("fig"), buttons = [...document.querySelectorAll("nav button")], views = [...document.querySelectorAll(".views button")];
const WORD = { same: "Same.", accepted: "Different on purpose.", different: "Different." };

function show(i) {
  const l = looks[i];
  for (const b of buttons) b.toggleAttribute("aria-current", b.dataset.i === String(i));
  for (const [id, alt] of [["a", "Original"], ["b", "Port"], ["d", "Pixels that differ, in red"]]) {
    $(id).hidden = !l[id];
    if (l[id]) $(id).src = l[id];
    $(id).alt = `${alt}: ${l.flow}, ${l.step}`;
  }
  const lines = [];
  if (l.reason) lines.push(l.reason);
  if (l.size) lines.push(`The original has ${l.size[0].join(" × ")} pixels, and the port drew ${l.size[1].join(" × ")}.`);
  if (l.missing.length) lines.push(`Only the original shows: ${l.missing.join(" ")}`);
  if (l.extra.length) lines.push(`Only the port shows: ${l.extra.join(" ")}`);
  if (!l.size) lines.push(`${l.pixels}% of pixels differ, ${l.block}% in the worst square${l.line >= 1 ? `, longest wrong line ${l.line}\u00a0pt` : ""}${l.spot ? `, largest wrong spot ${l.spot}\u00a0pt` : ""}.`);
  $("about").replaceChildren(...lines.map((t, n) => {
    const p = document.createElement("p");
    if (!n) {
      const s = document.createElement("strong");
      s.className = l.state;
      s.textContent = WORD[l.state] + " ";
      p.append(s);
    }
    p.append(t);
    return p;
  }));
}
const go = () => {
  const i = looks.findIndex((l) => l.id === decodeURIComponent(location.hash.slice(1)));
  show(i < 0 ? first : i);
  if (i >= 0) fig.scrollIntoView({ block: "center" });
};
for (const b of buttons) b.onclick = () => (history.replaceState(null, "", "#" + looks[b.dataset.i].id), show(Number(b.dataset.i)));
for (const v of views) v.onclick = () => {
  fig.dataset.view = v.dataset.view;
  for (const o of views) o.setAttribute("aria-pressed", String(o === v));
};
$("cut").oninput = (e) => fig.style.setProperty("--cut", e.target.value + "%");
addEventListener("hashchange", go);
go();
