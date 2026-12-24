# Notes

The smallest complete example: a list with a text field, saved to a file, a notification when everything is done and a help link. Both versions were written for this repository.

```sh
npm install                              # in the repository, for Electron
(cd examples/notes/port && cargo build)
node bin/unhusk.js check -C examples/notes
```

The recording is included, so `check` works without running Electron. Two lessons are in the port's source: Chromium draws Helvetica 1.5 pt lower than other engines, and a text field must be cleared, not replaced, or it loses focus.
