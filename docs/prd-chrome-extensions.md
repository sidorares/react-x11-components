# Chrome extensions in the example browser

The architecture for running Manifest V3 extensions, unpacked and
unmodified, in `examples/browser/`: which processes hold what, how a content
script gets a world of its own, what `<Html>` has to grow, and in what order.

Status: draft, 2026-12-31. Nothing is built. The code it cites is as of
`fafb44351`.

[Plugins for the example browser](prd-browser-plugins.md) asked on
2026-10-26 whether extensions could run unchanged, answered "not as a general
capability", and proposed a plugin system instead. This page does not argue
with that answer's reasons: the API surface is large, and nothing here can
isolate an extension as Chrome does. It is the design to follow if we support
extensions anyway, to a list of targets rather than as a promise about any
extension.

## Goals and non-goals

Goals:

- Load an unpacked MV3 extension and run it with no change to its files.
- Name the extensions each phase has to run, and judge a phase by them.
- Cost nothing when no extension is installed, and little on a page none
  matches.
- Keep `<Html>` and `HtmlNetwork` ignorant of extensions. Each seam they grow
  is one another host could use.

Not goals:

- Manifest V2. Chrome 139 and later
  [do not run it](https://developer.chrome.com/docs/extensions/develop/migrate/mv2-deprecation-timeline),
  and the Web Store removed what was left in August 2026.
- Every `chrome.*` namespace. An extension that calls a missing one fails,
  and the loader says which before it is installed.
- A sandbox for hostile extensions. See [Trust](#trust).

## What has changed since October

The earlier page listed what was missing. Much of it has landed since.

| Gap on 2026-10-26               | Now                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| No request knew its destination | `FetchRequest.destination` is set (`scripts/host.ts`).                                                          |
| No `crypto.subtle`              | There is one (`scripts/webcrypto.ts`).                                                                          |
| No `BroadcastChannel`           | There is one, within a process.                                                                                 |
| A service worker lifecycle only | A registry with a store, an idle stop and events (`scripts/sw-registry.ts`).                                    |
| No hook before a page's scripts | `HtmlScripts.preludes`: main world, top-level documents only.                                                   |
| No automation protocol          | The example speaks part of the [DevTools protocol](browser-remote-debugging.md), request interception included. |
| No cookies or downloads         | A cookie jar, `cookieStore`, downloads, permissions and a profile.                                              |

Still missing: a request intercept in `HtmlNetwork`, a user style origin, a
second JavaScript world over one document, and any custom URL scheme with an
origin of its own.

## Processes

```
browser process                      extension process (one per extension)
┌──────────────────────┐             ┌─────────────────────────────┐
│ tabs, toolbar, menus │             │ background service worker   │
│ broker: identity,    │◀─ channel ─▶│ (a thread, stopped on idle) │
│   permissions, APIs, │             └─────────────────────────────┘
│   storage, DNR rules │
└──────────┬───────────┘             extension page pane (popup, options)
           │ channel                 ┌─────────────────────────────┐
           ├────────────────────────▶│ <Html scripts> at           │
           │                         │ chrome-extension://<id>/    │
           ▼                         └─────────────────────────────┘
tab pane (one per tab)
┌──────────────────────────────────────────┐
│ document                                 │
│   main world: the page, MAIN scripts     │
│   isolated world: extension A            │
│   isolated world: extension B            │
│ HtmlNetwork + the compiled DNR rules     │
└──────────────────────────────────────────┘
```

### The broker

The browser process decides everything privileged. A pane or an extension
process asks, and the broker checks the manifest and the user's grants before
it does anything.

The rule that makes this work: **the broker knows who is asking from the
channel the message came on, never from what the message says.** Each channel
is bound at the moment its process is forked. A pane is never given an
extension's channel by navigating: a tab that goes to a
`chrome-extension://` URL gets a new pane, forked as that extension's.

The broker also owns `chrome.storage`. With one writer, `onChanged` is exact,
and nothing has to poll the profile as `localStorage` events do.

### The extension process

One per extension, a plain Node child with no window, started when an event
is owed to it and ended when it has been idle. Chrome
[ends a worker after 30 seconds](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
with no event and no API call, or after five minutes on one of them, and
keeps it for an open port, WebSocket or native messaging connection. The
broker holds the same clock.

It runs `ServiceWorkerRegistry`, which already starts a worker with no
document and stops it on idle. Each tab process runs its own thread of a
page's service worker today, which is wrong for an extension: there is one
background, so only this process ever holds its registration.

A process per extension rather than one for all of them costs memory while
they run (not yet measured). It buys two things: the channel names the
extension, so no message can claim to be another's, and one extension's crash
or runaway loop is its own.

### Extension pages

A popup is a core `<popup>` under its toolbar button holding a `<Frame>` pane
that runs `<Html scripts>` on the extension's `popup.html`. It reports its
document's size back, held to Chrome's 25 to 800 by 600. The spare pane
(`spare-pane.ts`) matters here: a popup that takes a second to appear reads
as broken. An options page is a tab. A side panel can reuse the developer
tools' dock, later.

### The channel

`<Frame>` crosses props by structured clone and turns callbacks into
fire-and-forget stubs. Messaging needs a reply and a long-lived port, so the
example would have to build request and response over two one-way streams,
as it has by hand three times already (files, saves, permissions).

What is wanted is a message port on `<Frame>`, which core can carry over the
IPC channel its pane already has. **File that with core.** The prototype runs
over a sequence-numbered prop and one callback. A local socket per pane, as
the debugging agent uses, would work and would need its own authentication.

What crosses is a JSON string. Chrome
[serializes extension messages as JSON](https://developer.chrome.com/docs/extensions/develop/concepts/messaging),
up to 64 MiB, and only primitives cross the engine's bridge, so the two
agree.

## Content scripts

This is the part that decides whether extensions work, and the largest.

A content script runs in an
[isolated world](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts):
the page's nodes, with globals, prototypes and expandos of its own.
`"world": "MAIN"` scripts and CSS need no new world.

### A world is an engine, not a host

Today a document has one `DomHost` and one `ScriptEngine`, a `node:vm`
context with the whole DOM facade compiled into it. Two designs could put a
second realm on a document.

**A second `DomHost` over the same nodes** is what frames do for separate
documents. For one document it is wrong in ways that are not fixable by
degrees:

- `DomShared.runs`, `DomShared.drawn` and the style gate are one per
  document. The second host takes them over, and the page's CSP for styles
  with them.
- Mutation observers, live ranges and iterators are kept by the host, so one
  world would not see the other's changes.
- Insertion steps run in the host that mutates. A `<script>` a content script
  puts into the page would run in the content script's world, with whatever
  that world may do. In Chrome it runs in the page.

**One `DomHost`, one engine per world** is the design. The host, its node ids
and its document-level state stay single. Each world is another context with
its own facade, so wrappers, listeners and expandos are apart by
construction. Ids are shared, so a node needs no handing over.

The work is an audit of the calls from the host into a realm, 145 sites in
`scripts/host.ts`. Each is one of three:

| Goes to                     | What                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| The world that asked        | a timer, a `fetch`, an observer's records, a promise the host settles                            |
| The main world only         | the parser, inserted scripts, custom element reactions, default actions, inline `on…` attributes |
| Every world that is waiting | events, and mutations each world's observers watch                                               |

The ids a realm chooses for itself (timers, observers, channels) each start at
1 in every realm, so the bridge tags every op with its world.

What falls out:

- **Mutation observers** see every world's changes, since there is one list
  of observers. Each world is told in its own microtask.
- **`customElements` is null** in an isolated world, as in Chrome. An element
  a content script creates is upgraded in the main world.
- **CSP and Trusted Types** must not apply to a world's own code, and still
  apply to what it puts into the page. The host holds the policies, so it has
  to skip them for an isolated world's ops; one host does not give this for
  free.
- **`fetch` is the page's.** A content script's cross-origin request is
  [subject to the page's CORS](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests),
  whatever the manifest's `host_permissions` say. Nothing new is needed.

### Events

One dispatch must reach listeners of every world on a node, in the order they
were added, and `stopPropagation()` and `preventDefault()` in one must hold in
all. Dispatch runs inside the realm today: the host answers the path and the
realm walks it.

- **Until a second world exists, nothing changes.** Every listener already
  added is older than any of the new world's, so none has to be numbered.
- After that, a listener takes a number from the host as it is added.
- For a type that an isolated world listens for, the host walks the path. A
  node with one world's listeners is entered once. A node with several is
  entered for each run of one world's listeners, in order.
- The stop and cancel flags are the host's, read back between runs.
- Default actions and user activation run once, in the main world.
- A page's `dispatchEvent` goes through the host only where another world
  listens for that type.
- A `CustomEvent`'s `detail` that is an object of another world reads `null`.
  To be checked against Chrome.

The host's "does anyone listen" flags (pointer moves, CSS events, selection)
become the union over the worlds.

### Cost

One more realm with the whole facade, measured on an M1 Pro from compiled
output, twenty realms after the first:

| Runtime      | Time to make one, median | Heap    |
| ------------ | ------------------------ | ------- |
| Node 26.13.0 | about 125 ms             | 12.1 MB |
| Bun 1.5.0    | about 60 ms              | 13.8 MB |

Node 24.12.0's quickest was 131 ms; the machine was too loaded for its median
to mean anything. A CPU profile on Node 26, also taken under load, so read
only the proportions, put 40% in running the facade's install, 36% in
compiling it and 22% in collecting garbage.

So the obvious design is not affordable. Three extensions on a page with four
scripted frames would be fifteen worlds: about two seconds and 180 MB on Node.

- A world is made only where a content script matches, one for each extension
  and document.
- **A content-script facade** that leaves out, or installs on first use
  (`lateInterfaces`), what content scripts rarely touch. `scripts/dom.ts` is
  3 MB of source before some forty installers beside it.
- A code cache for the compile half. The engine turns V8's compilation cache
  off (`keepCompiledApart`), and turning it back on changed nothing in this
  measurement, so it would have to be `cachedData`.

A budget for a world, in time and heap, is set in phase 0 from what a smaller
facade reaches.

### When scripts run

- **`document_start`** promises that only the `<html>` element exists. Today
  the runner is made after the view has parsed up to the first blocking
  script, or the whole document. The parser needs a stop after the document
  element where a script matches, as it has one at a script.
- **`document_end`** goes before `DOMContentLoaded` (`ScriptRunner.parsed`).
- **`document_idle`**, the default, follows `load`, or a timeout after
  `DOMContentLoaded`.
- **A page whose JavaScript is off** has no runner at all today, and it is
  the example's default. Content scripts run there in Chrome. It needs a mode
  that runs no script of the page's: `noscript` shown, the parser not
  yielding, a main realm that only owns the default actions.
- **Frames.** `all_frames`, `match_about_blank` and
  `match_origin_as_fallback` need a world in frames that have no realm now (no
  script, or `about:blank`).
- **A frame's window seen from a world** should be that extension's world in
  the frame. First cut: it can be posted to and no more.

## The extension's origin

Extension pages and the background live at `chrome-extension://<id>/`. The
runtime's `URL` gives such a URL an opaque origin, so as things stand it has
no `localStorage`, shares no `BroadcastChannel`, is not a secure context (no
`crypto.subtle`), can register no service worker, and CSP's `'self'` matches
nothing in it.

The seam is a host registering a scheme whose URLs have a tuple origin and are
trustworthy. The work is that more than a dozen files in `src/html/` each work an
origin out for themselves; they need one shared function first.

An alias, `https://<id>.extension.invalid/`, would avoid all of that and is
rejected: libraries tell an extension context by
`location.protocol === 'chrome-extension:'`.

The rest of the scheme is ordinary host work: the unpacked directory answers
`onResource` and `fetch`, web pages get only `web_accessible_resources`, and
the manifest's CSP is applied, by default
[`script-src 'self'; object-src 'self'`](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy).

From its own origin an extension's `fetch` skips CORS for the hosts in its
`host_permissions`. That is one more seam: the host says which origins a
document is exempt for.

## The network

`declarativeNetRequest` is the only way a normal MV3 extension blocks
requests. The broker compiles the enabled rulesets, writes them to a file, and
each tab pane evaluates them synchronously.

`HtmlNetwork` has no intercept today. It needs one that is asked in
`document`, `load`, `request`, `webSockets().connect` and
`webTransport.connect`, again at each redirect hop, and **before every
cache**, since a verdict depends on who asked and a cache key does not hold
that. The matcher is told the URL, method, destination, the asking document
and the tab's top-level one.

Chrome
[guarantees 30,000 static rules](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)
and lends more from a shared pool, so the matcher is indexed by URL token
from the start, not a list walked per request.

`webRequest` in MV3 observes and does not block. Its events cost a message
each, so they are sent only while a listener is registered.

To check against Chrome: whether rules apply to what a page's own service
worker answers from its caches.

## Styles

A content script's CSS and `scripting.insertCSS` need sheets a host can add to
and take from one document, outside its CSP, and `origin: "USER"` needs the
user origin (`css/cascade.ts` has none). The seam is the earlier page's seam
2, with a handle to remove what was inserted.

## The APIs

A `chrome` object, also `browser`, is source text the example compiles into a
world, the way `preludes` are. It talks to the broker over a string channel
the seam gives it, so `<Html>` never learns a `chrome` name. What a call
answers synchronously (`runtime.id`, `getURL`, `getManifest`,
`i18n.getMessage`) is written into it as it is made.

A content script
[gets only](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
`runtime`'s messaging and identity, `storage`, `i18n` and `dom`. The broker
holds a tab pane's channel to that, whatever the pane asks.

| Tier  | Namespaces                                                                                             |
| ----- | ------------------------------------------------------------------------------------------------------ |
| 1     | `runtime`, `storage`, `i18n`, `declarativeNetRequest`, `action`                                        |
| 2     | `tabs`, `scripting`, `permissions`, `alarms`, `commands`, `contextMenus`, `notifications`              |
| 3     | `webNavigation`, `webRequest` (observing), `cookies`, `downloads`, `userScripts`, `windows`, `history` |
| Later | `sidePanel`, `offscreen`, `devtools`, `debugger`, `identity`, `nativeMessaging`                        |

`userScripts` also needs a per-extension switch of the user's, as
[in Chrome](https://developer.chrome.com/docs/extensions/reference/api/userScripts),
and its default world is one more isolated world.

The tiers are a guess until phase 0 counts what real extensions call.

## Trust

`node:vm` decides what a script can name. It is no boundary against code that
sets out to escape it ([the threat model](prd-html-scripts.md)). So:

- **Installing an extension trusts it as a program**, with the user's own
  privileges, whatever its manifest asks for. The install prompt has to say
  so. Permissions stop an honest extension from overreaching, not a hostile
  one. The browser is published to npm as `bradawl`, so this is a prompt other
  people will read.
- **A page that escapes its realm** in a tab pane holds that pane's channel.
  It gets what a content script gets: messaging and storage of the extensions
  with content scripts. It cannot be held to the extensions that match the
  page, because the broker cannot verify a pane's address: navigations happen
  in the pane.
- **Nothing privileged is ever answered to a tab pane**, so that escape
  reaches no `tabs`, cookies or host permissions.
- The extension process could be started with Node's `--permission`, which
  `<Frame execArgv>` and `fork` both allow. It would narrow the filesystem and
  child processes. It is not a reason to drop the first point.

Chrome enforces more than this, with a sandboxed renderer and a browser
process that knows each frame's origin. We have neither.

## Seams

What `src/html/` and core grow. None knows what an extension is.

1. **Worlds.** A host names, for a document, the worlds it wants: an id, the
   sources to run at each time, and a string channel.
2. **A document-element stop**, and a runner that runs no page script.
3. **A request intercept** on `HtmlNetwork`.
4. **A user style origin**, and sheets a host inserts and removes.
5. **A registered scheme** with a tuple origin that is trustworthy.
6. **A CORS exemption** for a document and its workers.
7. **A message port on `<Frame>`**, filed with core.

Everything else (the loader, the broker, the APIs, the toolbar) is
`examples/browser/extensions/`. It moves into `src/` if a second host wants
it, the path `HtmlNetwork` took.

## Phases

0. **Find out.**
   - Count the `chrome.*` calls of twenty or so widely used extensions, to
     set the tiers and name each phase's targets.
   - A spike of seam 1 far enough to time a smaller facade.
   - Ask core for the `<Frame>` port.
1. **No world and no process of an extension's own.** The loader,
   `declarativeNetRequest` rulesets (seam 3), manifest CSS (seam 4), and
   `"world": "MAIN"` content scripts (`preludes`, extended to frames and URL
   matching, with seam 2 for their timing).
   - Done when: uBlock Origin Lite's default rulesets block what they name.
2. **The extension's own side.** Seams 5 to 7, the broker, the extension
   process, popup and options pages, `runtime`, `storage`, `action`.
   - Done when: the popup and options page of a sample from
     [Chrome's samples](https://github.com/GoogleChrome/chrome-extensions-samples)
     work and keep what they save across a restart.
3. **Content scripts.** Worlds and events (seam 1), messaging with tabs, tier 2.
   - Done when: a dark-mode extension and a keyboard-navigation one work, and
     a page's script can find neither's globals.
4. **Breadth.** Tier 3, userscript managers, CRX files.

Phase 3 is the one most extensions need. It is third because it is the largest
and stands on the channel and the broker, and it is spiked in phase 0 because
it is the one that could sink the whole.

## Testing

- A page driven in both browsers: the same extension in Chromium under
  Playwright and here, comparing what the page sees.
- Web-platform-tests has a
  [`web-extensions/`](https://github.com/web-platform-tests/wpt/tree/master/web-extensions)
  directory for the
  [WebExtensions draft](https://w3c.github.io/webextensions/specification/).
  It is young, and how it is run has not been looked into.
- A case in `test/html/work-budgets.test.ts`: with no world, a dispatch and a
  mutation do what they do today.

## Open decisions

- **Is installing an extension allowed to mean trusting it?** The design
  assumes yes, and says so to the user. The alternative is an engine with a
  real boundary for extension code, which is another project.
- **Extensions, plugins, or both.** Seams 3 and 4 and most of 2 are the
  earlier page's too. Its plugin system is not needed for this, and whether it
  is still wanted is open.
- **Which extensions.** Phase 0 should start from the ones we want to use.
- **A process per extension** (recommended) or one extension host for all.
- **Installing from the Web Store.** Unpacked directories first. Fetching CRX
  files is a question for the store's terms, which this page does not settle.
