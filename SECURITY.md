# Security

Report a problem through [GitHub's private form](https://github.com/fatihuzuntas/unhusk/security/advisories/new), not a public issue.

What to know before you run it:

- `unhusk record` **runs the Electron app you point it at**, with your user's rights: it loads the `main` file from the app's `package.json`. Only record apps you trust. unhusk is not a sandbox.
- While recording, the app gets an empty profile and an empty home folder, both thrown away afterwards. Links, dialogs, notifications, sounds, the clipboard, the trash, updates, restarting and quitting are noted and not carried out, and permissions such as the camera are refused. Everything else the app does is real: it can read and write files by their full path, start programs and use the network. The recording lists the servers that the app reached, from its pages and from its main process.
- A recording holds pictures and text of the app. Look through it before you commit one from an app that shows private data.
- unhusk itself sends nothing anywhere and has no dependencies.
