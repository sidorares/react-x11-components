# Remote debugging the example browser

The example browser (`examples/browser/`) speaks a part of the
[Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/)
— the part a test needs to drive a page: navigate, run script in it, press
and type, read it back as pixels, emulate the reader, and see and hold what
it fetches. It is the browser's, not `<Html>`'s: everything here is in
`examples/browser/remote/`, and `<Html>` grew three seams for it, each of
which any other host can use.

```bash
npm run examples:browser -- --remote-debugging-port=9222 https://example.com/
```

The browser prints `DevTools listening on ws://127.0.0.1:9222/devtools/browser/<id>`,
as Chrome does, and `BROWSER_REMOTE_DEBUGGING_PORT=9222` says the same. Only
the loopback interface is listened on, and a request whose `Host` is not an
address or `localhost` is refused: whoever reaches the port drives the
browser, reads what its pages read and runs what they run.

## Where it runs

Each tab's page is a process of its own (`<Frame>`), and the document,
its realm and its network are there, so the protocol is split the way the
browser is:

- **The browser's endpoint** (`remote/endpoint.ts`, in the browser's
  process): the HTTP list — `/json/version`, `/json/list`, `PUT /json/new`,
  `/json/activate/<id>`, `/json/close/<id>` — the browser's own socket with
  `Browser` and `Target` on it, and a socket a tab at
  `/devtools/page/<tab id>`. A tab is a `page` target whose id is the tab's.
- **Each tab's agent** (`remote/agent.ts`, in the page's process): a socket
  of its own on an ephemeral port, which the page tells the browser of. The
  endpoint carries a page's socket to it whole, and a session a client
  attached to on the browser's socket (`Target.attachToTarget` with
  `flatten: true`, which is what Puppeteer and Playwright do) as one
  connection a session, its replies and events tagged with the session's
  id on the way back. `Page.close` is the endpoint's, since closing a tab
  is the browser's.

With `BROWSER_INLINE=1` every tab runs in the browser's process, and each
still has an agent of its own; their `Network` events are then the process's,
every tab's.

## What is spoken

| Domain              | Commands                                                                                                                                                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Target`, `Browser` | `getTargets`, `createTarget`, `closeTarget`, `activateTarget`, `attachToTarget` (flat), `detachFromTarget`, `setDiscoverTargets` and its events, `getTargetInfo`; `Browser.getVersion`, `Browser.close`, `Browser.getWindowForTarget`, `Browser.getWindowBounds`, `Browser.setWindowBounds` (its size)                  |
| `Page`              | `enable`, `navigate`, `reload`, `getNavigationHistory`, `navigateToHistoryEntry`, `getFrameTree`, `captureScreenshot` (PNG, with `clip`), `getLayoutMetrics`, `addScriptToEvaluateOnNewDocument` and its removal, `bringToFront`, `close`; `frameNavigated`, `lifecycleEvent`, `domContentEventFired`, `loadEventFired` |
| `Runtime`           | `enable` (`executionContextCreated`), `evaluate` (`returnByValue`, `awaitPromise`), `callFunctionOn`, `getProperties`, `releaseObject`; `consoleAPICalled`                                                                                                                                                              |
| `Input`             | `dispatchMouseEvent` (move, press, release, wheel), `dispatchKeyEvent`, `insertText`, `setIgnoreInputEvents`                                                                                                                                                                                                            |
| `Emulation`         | `setDeviceMetricsOverride` (the page's size, at the window's scale), `clearDeviceMetricsOverride`, `setEmulatedMedia` (`prefers-color-scheme`, `prefers-reduced-motion`), `setScriptExecutionDisabled`, `setUserAgentOverride`                                                                                          |
| `Network`           | `enable` (`requestWillBeSent`, `responseReceived`, `loadingFinished`, `loadingFailed`), `setExtraHTTPHeaders`, `emulateNetworkConditions` (`offline`), `setUserAgentOverride`, `setCacheDisabled`, `clearBrowserCache`                                                                                                  |
| `Fetch`             | `enable` (URL patterns and resource types, request stage), `requestPaused`, `continueRequest`, `fulfillRequest`, `failRequest`, `disable`                                                                                                                                                                               |
| `Log`               | `enable`, `entryAdded`                                                                                                                                                                                                                                                                                                  |
| `Overlay`           | `setShowPaintRects`, `setShowScrollBottleneckRects`, `setShowLayoutShiftRegions`, `setShowDebugBorders` (the Rendering panel's probes, drawn over the page)                                                                                                                                                             |
| `LayerTree`         | `enable` (`layerTreeDidChange`: the document's layer and one per animation a presenter lifted; `layerPainted`: each frame's damage), `disable`                                                                                                                                                                          |
| `ReactX11`          | `setRenderProbes` (`renderFrame`: each frame's damage, its scroll blit's outcome and why, its animation frames), `getRenderFrames`                                                                                                                                                                                      |

A command that only switches on what the browser always has on — `DOM.enable`,
`Security.enable`, `Target.setAutoAttach` on a page — is answered with
nothing, so a client that enables more than it uses still starts. Anything
else is the protocol's `-32601`, "method not found", and something this
browser cannot do says so in words: a device scale factor other than the
window's, a mobile viewport, a window minimized or in full screen, a JPEG
screenshot, a media type other than `screen`.

## The decisions

**Script runs in the page's own realm, through `<Html>`.** `Runtime.evaluate`
and its kin go to `HtmlHandle.evaluateScript`, which runs the expression as
the console's `evaluate` does — the realm's indirect `eval`, at the global
scope — and hands back a `RemoteObject` as JSON. An object is kept in the
realm under an `objectId` until `releaseObject` lets it go, and a promise
awaited settles a turn later through a host op (`remoteSettled`), never by
the host reading a page's object. There are no isolated worlds: a page's
realm is one realm, so `Page.createIsolatedWorld` answers the main
context's id. A page whose scripts do not run — Develop › JavaScript off
for its site, or `Emulation.setScriptExecutionDisabled` — has no realm,
and `Runtime` says so.

**Scripts for a new document are `<Html scripts={{ preludes }}>`.** They run
in the realm as the runner makes it, before the parser meets the
document's first script, in the top-level document and not in its frames.

**A page's size is the browser's to set.** A tab's page is a pane of the
browser's window, so `Emulation.setDeviceMetricsOverride` is answered by the
endpoint, as `Page.close` is, and never reaches the agent: the pane takes the
size in CSS pixels from the page area's corner, whatever size the window is,
the rest of the area left empty, until `clearDeviceMetricsOverride`. It is
drawn at the window's scale, which a client cannot move: a
`deviceScaleFactor` of 0 or the window's is taken, and another refused.
`Browser.setWindowBounds` sets the window's size, so a page set larger than
the page area has the room; where the window is is the window manager's.
`Target.createTarget` answers once the new tab is listed, so a client can
attach to it at once.

**The HTTP cache can be turned off.** It is above the transport, so what it
answers is never seen there and never held by `Fetch`. With
`Network.setCacheDisabled`, what the tab's network keeps is forgotten
(`HtmlNetwork.clear`, a hard reload's) at once and at each navigation, so
each document and what it asks for goes out again; what a document asks for
twice is kept between. `Network.clearBrowserCache` forgets it once.

**Input is emitted on the window, not injected into a server.** CSS pixels
of the viewport are made device pixels of the window (the pane's place, the
display's scale and the tab's zoom), and the event is emitted on the ntk
window in the shape react-x11's event layer reads on every backend
(`remote/input.ts`) — so it reaches the page under X11, the native macOS
backend, Windows and Wayland alike, and in a `<Frame>` pane. What that
skips is the server's own part: a grab, or which window has the keyboard.
A key is its keysym (`key`, else `code`, else `text`), its modifiers the
window's mask; `insertText` and a `char` event are a composition committed,
which the focused field takes whole.

**A screenshot is read back from the window.** The viewport's rectangle,
through a 2D context of the window's own (`getImageData`, straight RGBA on
every backend), encoded as PNG — device pixels, as Chrome captures at the
display's scale. A `clip` is the document's CSS pixels, cut to what the
viewport shows: there is no capture beyond it.

**The reader is `<Html preferredColorScheme reducedMotion>`.**
`Emulation.setEmulatedMedia` sets both on the tab's documents, and a page's
`matchMedia` and its `@media` rules follow at once. The scripts' switch and
the user agent take on the next document, as the Develop menu's do.

**The network is held at its transport.** `HtmlNetwork` sends every request
through one `fetch` (`HtmlTransport`); the page process's is wrapped
(`remote/network.ts`), so `Network` sees each hop as it goes out, its kind
read off `Sec-Fetch-Dest`, and `Fetch` holds one a pattern matches until the
client continues it (elsewhere, with other headers), fulfils it with a body
of its own, or fails it — a document's as much as a script's or an image's.
What the HTTP cache answers never reaches the transport and is not seen,
and only the request stage is intercepted: a pattern for the response stage
is ignored.

**The rendering probes are the devtools' own.** `Overlay`'s switches
and `LayerTree` turn on the probe the Rendering panel shares
(`devtools/render-probe.ts`), so a client and the panel see one probe, and
a client switching one off switches it off for the panel too. They are
there so one client can ask Chrome and this browser the same thing: paint
rects on a screenshot, `LayerTree.layerPainted` for each frame's damage
(in the document's CSS pixels, on the layer `document`), the layers a
presenter lifted animations onto. What a scroll blit did has no Chrome
domain, so it is `ReactX11.renderFrame`, whose frame carries the blit's
outcome, the gate and, for a poisoned one, the claim's stack. With no
client and the panel's boxes clear, nothing of it is wrapped onto the
page's nodes (see [the devtools](prd-browser-devtools.md)).

## Flags for driving tests

Two of Chrome's flags, which a test harness starts a browser with:

- `--host-resolver-rules="MAP *.web-platform.test 127.0.0.1, MAP nowhere.test ~NOTFOUND"`:
  names resolved to other hosts than DNS says, the first rule a name
  matches deciding it; `EXCLUDE <pattern>` leaves a name to DNS. A pattern's
  `*` is any run of characters; ports in a rule are not read, and a rule
  this browser does not read stops it starting. The rules reach every tab's
  process as `BROWSER_HOST_RESOLVER_RULES`, and each network thread
  imports `host-rules.ts` before it resolves anything
  (`threadTransport`'s `setup`, `HtmlNetwork`'s `threadSetup`), since a
  thread has a resolver of its own.
- `--disable-popup-blocking`: a window a page opens with no press or key
  behind it is opened (`HtmlPopups.unblocked`), as wptrunner's browsers open
  them.
- `--use-fake-device-for-media-stream` and `--use-fake-ui-for-media-stream`:
  a page's cameras, microphones and screen are `fakeMediaDevices`' — a test
  pattern, a tone, a screen — in place of the machine's, and their
  permission prompts are answered yes with no bar.

A tab's page is told whether it is behind another tab, so its documents are
`hidden` there and hear `visibilitychange` as it comes to the front. A
permission a client sets with `Browser.setPermission`, or grants with
`Browser.grantPermissions`, goes on the page's session — the page's process
is where a document asks it — for the origin it names, else the page's, and
over what the profile keeps.

`scripts/conformance/cdp.ts` is such a harness: web-platform-tests through
the browser over this protocol, on whichever backend it runs on.

## Tests

`test/browser-remote.test.ts` drives a page and its agent over a real
WebSocket on the in-process X server — evaluate, call, press, type, a
screenshot at 1x and 2x, the emulated media, preludes and Fetch — and the
endpoint's targets and sessions against a stand-in agent.
