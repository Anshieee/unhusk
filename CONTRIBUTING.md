# Contributing

Bug reports with an app that breaks unhusk are the most useful thing you can send.

```sh
git clone https://github.com/fatihuzuntas/unhusk && cd unhusk
npm install      # Electron, for the tests and the examples
npm test         # about a minute, no Rust needed, no window appears
```

To work on the examples' ports you also need Rust 1.99.1:

```sh
(cd examples/notes/port && cargo build)
node bin/unhusk.js check -C examples/notes
```

A few rules:

- **A check may miss something, but it must never say "same" when it did not look.** If you find a case where it does, that is the most serious kind of bug here.
- Every new way to catch a difference comes with a planted fault in `test/fixtures/port.js` that fails without it. For the recorder, the case goes into the small app in `test/fixtures/app`.
- No runtime dependencies.
- Loosening a limit needs a real port that was wrongly flagged, not a guess.
- Say in the pull request what you ran and on which system.
