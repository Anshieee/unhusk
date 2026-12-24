//! Notes, ported from ../electron. State lives in memory and is saved next to the app's data.
use std::path::PathBuf;

use rune::tok::{Family, TextStyle};
use rune::{AppSpec, Color, Cx, El, TextEdit, Tx, el, text, text_input};

struct Note { text: String, done: bool }

#[derive(Default)]
struct State { list: Vec<Note>, new: TextEdit }

fn file() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("HOME")?).join(".notes-rune.txt"))
}

impl State {
    fn load() -> Self {
        let raw = file().and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
        let list = raw.lines().filter_map(|l| l.split_at_checked(1)).map(|(d, t)| Note { done: d == "x", text: t.into() }).collect();
        Self { list, ..Self::default() }
    }
    fn save(&self) {
        if let Some(f) = file() {
            let raw: String = self.list.iter().map(|n| format!("{}{}\n", if n.done { "x" } else { "-" }, n.text)).collect();
            if let Err(e) = std::fs::write(f, raw) { eprintln!("notes: {e}"); }
            if !self.list.is_empty() && self.list.iter().all(|n| n.done) {
                rune_notify::post(&rune_notify::Notification::new("done", "Notes").body("All done"));
            }
        }
    }
    fn add(&mut self) {
        let text = self.new.text.trim().to_string();
        if text.is_empty() { return; }
        self.list.push(Note { text, done: false });
        self.new.clear();
        self.save();
    }
}

fn c(rgb: u32) -> Color { Color::srgb(rgb) }
fn font(size: f32, weight: f32, line: f32) -> TextStyle {
    TextStyle { family: Family::Named("Helvetica"), line_height: line, ..TextStyle::new(size, weight) }
}

/// Chromium on a Mac makes Helvetica's ascent 15% taller, so its text sits this much lower.
const DROP: f32 = 1.5;

fn view(s: &State, _: &mut Cx<State>) -> El {
    let body = font(15.0, 400.0, 20.0);
    let button = |key: &'static str, name: &'static str, x: f32, y: f32, w: f32, h: f32, fill: u32, ink: u32| {
        el().key(key).role("button").label(name).focusable(true).absolute(x, y).size(w, h).radius(8.0).fill(c(fill)).center().pt(2.0 * DROP)
            .child(text(if key == "help" { "?" } else { name }).font(body).color(c(ink)))
    };
    let mut page = el().w_full().h_full().fill(c(0xfafaf9))
        .child(text("Notes").font(font(22.0, 700.0, 32.0)).color(c(0x1c1917)).absolute(20.0, 20.0 + DROP))
        .child(button("help", "Help", 308.0, 20.0, 32.0, 32.0, 0xe7e5e4, 0x1c1917).on_press(|_: &mut State, tx: &mut Tx| { tx.open_url("https://www.electronjs.org").ok(); }))
        .child(text_input(&s.new, body).key("new").label("What is next?").placeholder("What is next?", c(0x757575)).color(c(0x1c1917))
            .absolute(20.0, 68.0).size(253.65, 40.0).px(13.0).pt(2.0 * DROP).radius(8.0).fill(c(0xffffff)).border(1.0, c(0xd6d3d1)).align_y(rune::Align::Center).no_focus_ring()
            .on_edit(|s: &mut State| &mut s.new).on_submit(|s: &mut State, _| s.add()))
        .child(button("add", "Add", 281.65, 68.0, 58.35, 40.0, 0x1c1917, 0xffffff).on_press(|s: &mut State, _: &mut Tx| s.add()));
    for (i, n) in s.list.iter().enumerate() {
        page = page.child(el().key(format!("note-{}", i + 1)).role("listitem").absolute(20.0, 124.0 + 52.0 * i as f32).size(320.0, 44.0).radius(8.0)
            .fill(c(if n.done { 0xf5f5f4 } else { 0xffffff })).border(1.0, c(0xe7e5e4))
            .on_press(move |s: &mut State| { s.list[i].done = !s.list[i].done; s.save(); })
            .child(text(n.text.as_str()).font(font(15.0, 400.0, 42.0)).color(c(if n.done { 0xa8a29e } else { 0x1c1917 })).absolute(13.0, 1.0 + DROP)));
    }
    let left = s.list.iter().filter(|n| !n.done).count();
    let line = if s.list.is_empty() { "Nothing yet".into() } else { format!("{left} of {} left", s.list.len()) };
    page.child(text(line).font(body).color(c(0x57534e)).absolute(20.0, 124.0 + DROP + 52.0 * s.list.len() as f32))
}

fn main() {
    let mut window = rune::WindowOptions::default();
    window.min_size = Some((360.0, 420.0));
    rune::App::new(AppSpec { min_size: Some((360.0, 420.0)), ..AppSpec::new("Notes", (360.0, 420.0), State::load, view) }).run();
}
