//! Pomolectron (MIT, Amit Merchant) on Rune: a pomodoro timer in the menu bar.
#![forbid(unsafe_code)]

mod timer;
mod view;

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rune::{AppSpec, MessageDialog, Tray, TrayEvent, TrayIcon, TrayItem, TraySpec, Tx, WindowOptions};
use timer::Timer;

pub const SITE: &str = "https://github.com/amitmerchant1990/pomolectron";
pub const TABS: [(&str, &str); 3] = [("pomodoro", "Pomodoro"), ("short", "Short break"), ("long", "Long break")];
const SIZE: (f32, f32) = (300.0, 250.0);
const FONTS: &[&[u8]] = &[
    include_bytes!("../assets/Lato-Regular.ttf"),
    include_bytes!("../assets/Lato-Bold.ttf"),
    include_bytes!("../assets/icons.ttf"),
];

pub struct App {
    pub dark: bool,
    pub tab: usize,
    pub focus: Option<&'static str>,
    pub timers: [Timer; 3],
    pub notes: u32,
}

impl App {
    fn new() -> Self {
        Self { dark: false, tab: 0, focus: None, timers: [Timer::new(25), Timer::new(5), Timer::new(10)], notes: 0 }
    }
    fn timer(&mut self) -> &mut Timer { &mut self.timers[self.tab] }
    fn start(&mut self, tx: &mut Tx) {
        let now = tx.clock();
        self.timer().start(now);
        // The button that was pressed goes away, and the browser drops focus with it.
        tx.blur();
        tx.wake_at(now + 1.0);
    }
    fn show_tab(&mut self, i: usize) {
        if self.tab != i {
            self.tab = i;
            self.timers[i].tab_shown();
        }
    }
}

fn poll(s: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut moved = false;
    for t in &mut s.timers {
        let (m, done) = t.advance(now);
        moved |= m;
        if done {
            s.notes += 1;
            rune_notify::post(&rune_notify::Notification::new("time-up", "Buzzz!! Time's up").body("Hey there! You've been notified!"));
        }
    }
    if let Some(due) = s.timers.iter().filter_map(|t| t.due).reduce(f64::min) {
        tx.wake_at(due);
    }
    moved
}

fn app() -> rune::App<App> {
    let mut window = WindowOptions::default();
    window.borderless = true;
    window.resizable = false;
    rune::App::new(AppSpec::<App> {
        fonts: FONTS,
        min_size: Some(SIZE),
        families: ("Helvetica Neue, Helvetica, Arial", "ui-monospace"),
        poll: Some(poll),
        scenes: &[
            ("pomodoro-light", |_| {}),
            ("pomodoro-running", |s| { s.timers[0].start(0.0); s.timers[0].advance(5.0); s.timers[0].due = None; }),
            ("pomodoro-paused", |s| { s.timers[0].start(0.0); s.timers[0].advance(65.0); s.timers[0].pause(); }),
            ("short-light", |s| s.show_tab(1)),
            ("long-light", |s| s.show_tab(2)),
            ("pomodoro-dark", |s| s.dark = true),
            ("short-dark-running", |s| { s.dark = true; s.show_tab(1); s.timers[1].start(0.0); s.timers[1].advance(61.0); s.timers[1].due = None; }),
        ],
        ..AppSpec::new("Pomolectron", SIZE, App::new, view::view)
    })
    .window_options(window)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let headless = args.iter().any(|a| matches!(a.as_str(), "--snap" | "--tree" | "--script" | "--list-scenes"));
    let mut app = app().accessory().keep_running();
    if !args.iter().any(|a| a == "--open") && !headless {
        app = app.windowless();
    }
    let slot: Arc<Mutex<Option<Tray>>> = Arc::default();
    let blurred = Arc::new(Mutex::new(None::<Instant>));
    if !headless && !args.iter().any(|a| a == "--open") {
        let (handle, blurred) = (app.handle(), blurred.clone());
        app = app.on_window_focus(move |event| if !event.focused() {
            if let Ok(mut at) = blurred.lock() { *at = Some(Instant::now()); }
            handle.hide();
        });
    }
    if !headless {
        let (handle, tray_slot) = (app.handle(), slot.clone());
        let icon = TrayIcon::rgba(TOMATO_SIZE, TOMATO_SIZE, include_bytes!("../assets/tomato.rgba").to_vec());
        let menu = vec![TrayItem::action("about", "About"), TrayItem::action("site", "Website"), TrayItem::Separator, TrayItem::action("quit", "Quit")];
        let spec = TraySpec::new("pomolectron", "Pomolectron", icon).tooltip("Pomolectron").menu(menu);
        let tray = Tray::new(spec, move |event| match event {
            TrayEvent::Activate { .. } if handle.is_visible() => handle.hide(),
            // The click that took focus away already hid the window.
            TrayEvent::Activate { .. } if blurred.lock().is_ok_and(|at| at.is_some_and(|at| at.elapsed() < Duration::from_millis(250))) => {}
            TrayEvent::Activate { .. } => {
                let rect = tray_slot.lock().ok().and_then(|t| t.as_ref().and_then(Tray::rect));
                if let Some([x, y, w, h]) = rect {
                    let scale = f64::from(h) / 24.0;
                    let width = (f64::from(SIZE.0) * scale.max(1.0).round()) as i32;
                    handle.set_position((x + (w - width) / 2, y + h));
                }
                handle.open();
            }
            TrayEvent::Menu(id) => match id.as_str() {
                "about" => {
                    MessageDialog::info("A pomodoro app in your menubar/tray.\nMIT Copyright (c) 2017 Amit Merchant").title("Pomolectron").button("Close").show();
                }
                "site" => handle.update(|_, tx| { tx.open_url(SITE).ok(); }),
                "quit" => handle.quit(),
                _ => {}
            },
            _ => {}
        });
        match tray {
            Ok(tray) => if let Ok(mut s) = slot.lock() { *s = Some(tray); },
            Err(err) => eprintln!("pomolectron: no tray: {err}"),
        }
    }
    app.run();
}

const TOMATO_SIZE: u32 = TOMATO;
include!("../assets/size.rs");
