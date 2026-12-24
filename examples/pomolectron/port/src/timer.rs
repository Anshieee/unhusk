//! One countdown. Mirrors the original `Timer` class, one call per second.

#[derive(Clone, Debug)]
pub struct Timer {
    start: u32,
    total: i64,
    left: i64,
    pub shown: u32,
    pub running: bool,
    /// The pause button is up. The original keeps it when a tab switch stops the timer.
    pub pause_up: bool,
    pub due: Option<f64>,
}

impl Timer {
    pub const fn new(minutes: u32) -> Self {
        let s = minutes * 60;
        Self { start: s, total: s as i64, left: s as i64, shown: s, running: false, pause_up: false, due: None }
    }
    /// The original joins text here ("24" * 60 + "05"), so resuming at 24:05 jumps to 2400:04.
    /// This port resumes from the time on screen.
    pub fn start(&mut self, now: f64) {
        self.total = i64::from(self.shown);
        self.left = self.total;
        self.running = true;
        self.pause_up = true;
        self.due = Some(now + 1.0);
    }
    pub fn pause(&mut self) {
        self.halt();
        self.pause_up = false;
    }
    pub fn reset(&mut self) {
        self.pause();
        self.shown = self.start;
    }
    pub fn tab_shown(&mut self) {
        self.halt();
        self.shown = self.start;
    }
    fn halt(&mut self) {
        self.running = false;
        self.due = None;
    }
    /// Runs every second that has passed. Returns whether the timer reached zero.
    pub fn advance(&mut self, now: f64) -> (bool, bool) {
        let (mut moved, mut done) = (false, false);
        while let Some(due) = self.due.filter(|d| *d <= now + 1e-6) {
            self.left -= 1;
            if self.left < 0 {
                self.left = self.total;
            }
            self.shown = self.left as u32;
            self.due = Some(due + 1.0);
            moved = true;
            if self.shown == 0 {
                self.halt();
                done = true;
            }
        }
        (moved, done)
    }
    pub fn text(&self) -> String {
        format!("{:02}:{:02}", self.shown / 60, self.shown % 60)
    }
}
