# bradawl

A web browser that draws every page itself, with no Chromium and no WebKit,
built on [react-x11](https://github.com/sidorares/react-x11).

```bash
npx bradawl
npx bradawl https://example.com
```

**It is an experiment, not a browser to trust.** A page's scripts are off
until you turn them on. Turned on, they run in Node's `vm` module, which is
not a security boundary, inside an ordinary process with your account's full
rights. Run scripts only on sites you trust, and do not sign in to anything
you care about.

## What it needs

- **Node 24 or later.** Started by `bunx`, it runs on Bun instead: see
  [Node or Bun](#node-or-bun).
- **A display.** macOS and Windows use their own windows. Linux needs an X
  server, or XWayland.
- Nothing else to show pages. A media file opened on its own on Linux plays
  through `mpv`, VLC or `ffmpeg`, where one is installed.

## Using it

Tabs, history, zoom, downloads, permissions and developer tools are there.
The shortcut modifier is Cmd on macOS and Ctrl elsewhere.

| Keys                    | Does                      |
| ----------------------- | ------------------------- |
| T, W                    | new tab, close tab        |
| L or F6                 | the address bar           |
| R, Shift+R              | reload, reload past cache |
| `[`, `]`, Alt+←, Alt+→  | back, forward             |
| 1–9, Ctrl+Tab           | go to a tab               |
| `+`, `−`, `0`           | zoom                      |
| Alt+Cmd+I, Ctrl+Shift+I | developer tools           |

Turn scripts on for a site, or for all sites, in the **Develop** menu.

| Option or variable            | Does                                          |
| ----------------------------- | --------------------------------------------- |
| `--temp-profile`              | a fresh profile, deleted on exit              |
| `--disable-popup-blocking`    | let pages open windows unprompted             |
| `--remote-debugging-port=<n>` | Chrome DevTools Protocol on 127.0.0.1         |
| `BROWSER_PROFILE=<dir>`       | keep the profile somewhere else               |
| `BROWSER_RESTORE=0`           | do not reopen the last session's tabs         |
| `BROWSER_SCRIPTS=1`           | run page scripts, on every site, for this run |
| `BROWSER_SEARCH=<url>`        | search engine, `%s` standing for the query    |
| `BROWSER_DOWNLOADS_DIR=<dir>` | where downloads go                            |
| `BROWSER_DEBUG=1`             | log requests and page console output          |
| `BRADAWL_RUNTIME=node`        | stay on Node where `bunx` started it          |

The profile, with cookies, storage, history and cache, is in
`~/Library/Application Support/bradawl` on macOS,
`%LOCALAPPDATA%\bradawl` on Windows and
`~/.local/share/bradawl` on Linux.

## Node or Bun

`npx bradawl` runs on Node, and `bunx bradawl` on Bun, every tab included.
Pages with much script are faster on Bun: on an M5 Pro, Speedometer 3.1 came
to 6.6 there and to 5.0 on Node.

Node holds a tab's script to 1 GB of memory. Bun has no such limit, so there a
tab is ended only once its whole process is past some 3.5 GB, and one that
allocates in a tight loop can take several more before it is.

Bun 1.4 or later takes over, and not on Windows. An older one, a Bun on
Windows and a `bradawl` installed globally and started by name run on Node.

## Optional features

PDF, HTTP/2 and the Public Suffix List come installed, and WebGL does where
`x11-dri` builds, on Linux and macOS. The rest are packages too large or too
narrow to install for everyone:

| For pages that use     | Add                                       | Size installed |
| ---------------------- | ----------------------------------------- | -------------- |
| WebRTC connections     | `werift`                                  | about 30 MB    |
| WebRTC audio and video | `werift` and `@libav.js/variant-webm-vp9` | about 50 MB    |
| AV1 in WebCodecs       | `@libav.js/variant-av1-opus`              | about 30 MB    |
| WebGPU                 | `webgpu`                                  | about 140 MB   |
| WebNN                  | `onnxruntime-node`                        | about 300 MB   |
| WebTransport           | `quico`                                   | about 10 MB    |
| JPEG XL images         | `jxl-oxide-wasm`                          | about 2 MB     |
| `hyphens: auto`        | `hyphen`                                  | about 10 MB    |

**Install them beside bradawl, in the same command.** A package installed
globally on its own is not found by `npx`.

For one run, name both with `-p`, then the command:

```bash
npx -p bradawl -p "webgpu@>=0.6.2 <0.7.0" bradawl
```

WebRTC with audio and video:

```bash
npx -p bradawl -p "werift@>=0.29.1 <0.30.0" -p "@libav.js/variant-webm-vp9@>=6.10.9 <7.0.0" bradawl
```

To keep them, install globally and start `bradawl`:

```bash
npm install -g bradawl "werift@>=0.29.1 <0.30.0" "quico@>=0.8.0 <0.11.0"
bradawl
```

The quotes and version ranges matter: npm refuses a version bradawl was not
built against. What each feature does, and what happens without it, is in
[optional features](https://github.com/sidorares/react-x11-components/blob/master/docs/optional-features.md).
`BROWSER_WEBGPU=0` and `BROWSER_WEBNN=0` keep those from pages.

## Not in this package

No app icon or Dock identity, and on macOS **no camera or microphone**: macOS
gives them only to an application bundle. From a clone of the repository,
`npm run examples:browser:app` builds one.

## Source

The browser is
[`examples/browser`](https://github.com/sidorares/react-x11-components/tree/master/examples/browser)
in `@react-x11/components`, released at the same version. Problems go to
[its issues](https://github.com/sidorares/react-x11-components/issues).
