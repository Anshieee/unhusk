use rune::tok::{Family, TextStyle};
use rune::{Align, Color, Cursor, Cx, El, Tx, el, text};

use crate::{App, SITE, TABS};

/// Remembers which control has focus: the original styles it after a click too.
fn focusable(b: El, key: &'static str) -> El {
    b.focusable(true).no_focus_ring()
        .on_focus_change(move |s: &mut App, on, _| if on { s.focus = Some(key) } else if s.focus == Some(key) { s.focus = None })
}

const HELVETICA: Family = Family::Named("Helvetica Neue, Helvetica, Arial");
const LATO: Family = Family::Named("Lato");
const ICONS: Family = Family::Named("GLYPHICONS Halflings");

fn c(rgb: u32) -> Color { Color::srgb(rgb) }

/// Fill, border, hover fill, hover border.
type Button = [Color; 4];

struct Look {
    font: Family,
    bg: Color, ink: Color,
    bar: Color, bar_line: Option<Color>, brand: Color, bar_button: Color, bar_hover: Color,
    line: Color, tab: Color, tab_on: Color, tab_on_hover: Color, tab_hover: Color, tab_edge: Color,
    start: Button, pause: Button, reset: Button,
    base: f32, brand_size: f32, bar_w: f32,
    tab_h: f32, clock: f32, clock_weight: f32, clock_y: f32, clock_h: f32,
    btn_y: f32, btn: (f32, f32), btn_x: [f32; 2],
}

fn light() -> Look { Look {
    font: HELVETICA,
    bg: c(0xffffff), ink: c(0x333333),
    bar: c(0x222222), bar_line: Some(c(0x080808)), brand: c(0x9d9d9d), bar_button: c(0x333333), bar_hover: c(0x333333),
    line: c(0xdddddd), tab: c(0x000000), tab_on: c(0x555555), tab_on_hover: c(0x555555), tab_hover: c(0xeeeeee), tab_edge: c(0xeeeeee),
    start: [c(0x337ab7), c(0x2e6da4), c(0x286090), c(0x204d74)],
    pause: [c(0x5cb85c), c(0x4cae4c), c(0x449d44), c(0x398439)],
    reset: [c(0xd9534f), c(0xd43f3a), c(0xc9302c), c(0xac2925)],
    base: 14.0, brand_size: 18.0, bar_w: 32.0,
    tab_h: 32.0, clock: 70.0, clock_weight: 500.0, clock_y: 86.0, clock_h: 77.0,
    btn_y: 173.0, btn: (46.0, 42.57), btn_x: [102.05, 151.95],
} }

fn dark() -> Look { Look {
    font: LATO,
    bg: c(0x222222), ink: c(0xffffff),
    bar: c(0x00bc8c), bar_line: None, brand: c(0xffffff), bar_button: c(0x008966), bar_hover: c(0x008966),
    line: c(0x464545), tab: c(0xffffff), tab_on: c(0xffffff), tab_on_hover: c(0x00bc8c), tab_hover: c(0x303030), tab_edge: c(0x464545),
    start: [c(0x375a7f), c(0x375a7f), c(0x28415b), c(0x253c54)],
    pause: [c(0x00bc8c), c(0x00bc8c), c(0x008966), c(0x007f5e)],
    reset: [c(0xe74c3c), c(0xe74c3c), c(0xd62c1a), c(0xcd2a19)],
    base: 15.0, brand_size: 19.0, bar_w: 33.0,
    tab_h: 33.42, clock: 75.0, clock_weight: 400.0, clock_y: 88.42, clock_h: 82.5,
    btn_y: 181.42, btn: (54.0, 52.57), btn_x: [94.55, 151.45],
} }

fn style(family: Family, size: f32, weight: f32, line: f32) -> TextStyle {
    TextStyle { family, line_height: line, ..TextStyle::new(size, weight) }
}

/// Chromium's default focus outline, which Bootstrap also shows after a click.
fn outline(b: El, key: &'static str, w: f32, h: f32) -> El {
    b.child(el().absolute(0.0, 0.0).size(w, h).radius(4.0).focus_ring_for(key, 1.0, -2.0, c(0xffffff)).focus_ring_always())
        .child(el().absolute(0.0, 0.0).size(w, h).radius(4.0).focus_ring_for(key, 2.0, -4.0, c(0xe59700)).focus_ring_always())
}

fn icon(glyph: &'static str, size: f32) -> El {
    text(glyph).font(style(ICONS, size, 400.0, size)).color(c(0xffffff)).w(size).h(size).align(Align::Center)
}

fn bar_button(key: &'static str, name: &'static str, glyph: &'static str, x: f32, s: &App, k: &Look, f: fn(&mut App, &mut Tx)) -> El {
    let on = s.focus == Some(key);
    let b = el().key(key).role("button").label(name).help(name).cursor(Cursor::Pointer)
        .absolute(x, 4.0).size(k.bar_w, 28.0).radius(4.0).border(1.0, k.bar_button)
        .hover_fill(k.bar_hover).hover_border(if on { c(0xffffff) } else { k.bar_button })
        .on_press(f)
        .child(icon(glyph, k.base).absolute(9.0, 6.5));
    focusable(if on { b.fill(k.bar_hover) } else { b }, key)
}

fn bar(s: &App, k: &Look) -> El {
    let step = 47.0 + (k.bar_w - 32.0);
    let right = 285.0 - k.bar_w;
    let nav = el().key("bar").absolute(0.0, 0.0).size(300.0, if k.bar_line.is_some() { 36.0 } else { 35.0 }).fill(k.bar)
        .child(text("Pomolectron").key("brand").font(style(k.font, k.brand_size, 400.0, 33.0)).color(k.brand).absolute(15.0, 0.0).h(33.0))
        .child(bar_button("theme", "Toggle theme", "\u{e031}", right - 2.0 * step, s, k, |s, _| s.dark = !s.dark))
        .child(bar_button("about", "About", "\u{e086}", right - step, s, k, |_, tx| { tx.open_url(SITE).ok(); }))
        .child(bar_button("quit", "Close Pomolectron", "\u{e017}", right, s, k, |_, tx| tx.quit()));
    match k.bar_line {
        Some(line) => nav.border_sides([0.0, 0.0, 1.0, 0.0], line),
        None => nav,
    }
}

fn tab(i: usize, s: &App, k: &Look) -> El {
    let on = s.tab == i;
    let w = 99.99;
    let label = text(TABS[i].1).font(style(k.font, k.base, if on { 700.0 } else { 400.0 }, k.tab_h - 12.0))
        .color(if !on { k.tab } else if s.focus == Some(TABS[i].0) { k.tab_on_hover } else { k.tab_on }).group_color(if on { k.tab_on_hover } else { k.tab }).absolute(0.0, 6.0).w(w).h(k.tab_h - 12.0).align(Align::Center);
    let t = el().key(TABS[i].0).role("tab").label(TABS[i].1).a11y_selected(on).hover_group().cursor(Cursor::Pointer)
        .absolute(w * i as f32, 0.0).size(w, k.tab_h).corners([4.0, 4.0, 0.0, 0.0])
        .on_press(move |s: &mut App| s.show_tab(i));
    let t = if on { t.fill(k.bg).border_sides([1.0, 1.0, 0.0, 1.0], k.line).child(label) } else {
        t.border(1.0, k.bg.alpha(0.0)).hover_fill(k.tab_hover).hover_border(k.tab_edge).child(label)
            .child(el().absolute(0.0, k.tab_h - 1.0).size(w, 1.0).fill(k.line))
    };
    outline(focusable(t, TABS[i].0), TABS[i].0, w, k.tab_h)
}

fn action(key: &'static str, name: &'static str, glyph: &'static str, slot: usize, b: Button, k: &Look, f: fn(&mut App, &mut Tx)) -> El {
    let (w, h) = k.btn;
    let pad = (w - 20.0) / 2.0;
    let b = el().key(key).role("button").label(name).focusable(true).no_focus_ring().cursor(Cursor::Pointer)
        .absolute(k.btn_x[slot], k.btn_y).size(w, h).radius(4.0)
        .fill(b[0]).border(1.0, b[1]).hover_fill(b[2]).hover_border(b[3])
        .on_press(f)
        .child(icon(glyph, 20.0).absolute(pad, pad - 3.0 + if w > 50.0 { 1.0 } else { 0.0 }));
    outline(b, key, w, h)
}

pub fn view(s: &App, _: &mut Cx<App>) -> El {
    let k = &if s.dark { dark() } else { light() };
    let timer = &s.timers[s.tab];
    let toggle = if timer.pause_up {
        action("stop", "Pause", "\u{e073}", 0, k.pause, k, |s, tx| { s.timer().pause(); tx.blur(); })
    } else {
        action("start", "Start", "\u{e072}", 0, k.start, k, App::start)
    };
    let tabs = el().key("tabs").role("tablist").absolute(0.0, 34.0).size(300.0, k.tab_h).border_sides([0.0, 0.0, 1.0, 0.0], k.line)
        .children((0..3).map(|i| tab(i, s, k)));
    el().w_full().h_full().fill(k.bg)
        .child(tabs)
        .child(bar(s, k))
        .child(text(timer.text()).key("time").role("timer").font(style(k.font, k.clock, k.clock_weight, k.clock_h)).color(k.ink)
            .absolute(15.0, k.clock_y).w(270.0).h(k.clock_h).align(Align::Center))
        .child(toggle)
        .child(action("reset", "Reset", "\u{e030}", 1, k.reset, k, |s, _| s.timer().reset()))
}
