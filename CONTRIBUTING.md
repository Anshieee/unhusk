# Contributing

Bug reports with an app that breaks unhusk are the most useful thing you can send.

## Take an issue

The [open issues](https://github.com/fatihuzuntas/unhusk/issues) are there for you. Each one says what to do, where, and when it is done.

1. Pick one. If you are new here, start with a [good first issue](https://github.com/fatihuzuntas/unhusk/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
2. Comment on it, so that two people don't write the same change. You can start right away.
3. Fork, branch from `main`, and send one pull request per issue, with `Fixes #N` in it.

You can have a coding agent do it. Give it the issue and [AGENTS.md](AGENTS.md), which has the rules it needs.

Something unclear in an issue is a mistake in the issue. Ask there.

## Run the tests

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

## Rules

- **A check may miss something, but it must never say "same" when it did not look.** If you find a case where it does, that is the most serious kind of bug here.
- Every new way to catch a difference comes with a planted fault in `test/fixtures/port.js` that fails without it. For the recorder, the case goes into the small app in `test/fixtures/app`.
- No runtime dependencies.
- Loosening a limit needs a real port that was wrongly flagged, not a guess.
- Say in the pull request what you ran and on which system.
