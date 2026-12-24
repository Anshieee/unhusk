# Pomolectron

[Pomolectron](https://github.com/amitmerchant1990/pomolectron) by Amit Merchant (MIT) and a port of it. The original is in `electron/`, unchanged except that its screenshots are left out.

```sh
npm install                                    # in the repository, for Electron
(cd examples/pomolectron/port && cargo build)
node bin/unhusk.js check -C examples/pomolectron
```

Here `page` points at the window's HTML, so that the example needs none of the original's own packages. Its main process, which opens this window from the tray, does not run while recording. The tray code of the port was written by reading the original, and nothing here checks it.

Four screens differ on purpose, see `accepted.json`: three times a newer version of the Lato font, and once a bug of the original that the port does not copy.

For the small binary: `cargo build --release --no-default-features --features lean`.
