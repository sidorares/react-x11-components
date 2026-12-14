# Html

A static HTML + CSS document, rendered into a react-x11 window: selectable
text, real widgets for form controls, and seams for everything that would
otherwise reach the outside world.

```jsx
import { Html } from '@react-x11/components/html';

<box style={{ overflow: 'scroll', flexGrow: 1 }}>
  <Html
    source={html}
    partial={false}
    onLink={(href) => openInBrowser(href)}
    onResource={(r) => (r.kind === 'image' ? readImage(r.url) : null)}
  />
</box>;
```

It registers one host element, `<htmlview>`, which owns the whole pipeline —
parse, cascade, box tree, layout, paint — and draws the document itself. The
form controls are the exception: those are core widgets mounted beside it.

Nothing here fetches anything, and nothing executes unless `scripts` turns
a document's scripts on. See [The seams](#the-seams) and
[Scripts](#scripts).

## Props

| Prop                   | Type                                             | What it does                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`               | `string`                                         | The HTML. Required.                                                                                                                                                                                                                                                                                            |
| `document`             | `Document`                                       | A tree to draw in place of parsing `source`, which is then not read: one the host holds and changes, a frame's — see [Embedded content](#embedded-content).                                                                                                                                                    |
| `contentType`          | `string`                                         | What `source` was served as, a MIME type. Default `text/html`. An XML type reads it by XML's rules and not HTML's — see [XML documents](#xml-documents).                                                                                                                                                       |
| `partial`              | `boolean`                                        | Whether more source may still arrive. Default true. While true, a `source` that extends the last one is written to the open parser as a delta — see [Streaming](#streaming).                                                                                                                                   |
| `selectable`           | `boolean`                                        | Mouse selection, Ctrl+A / Ctrl+C, PRIMARY. Default true.                                                                                                                                                                                                                                                       |
| `animate`              | `boolean`                                        | Whether CSS animations and animated images run. Default true. False draws each animation as it stands once it has run — see [Animations](#what-renders) — and each animated GIF, WebP or PNG at its first frame.                                                                                               |
| `reducedMotion`        | `boolean`                                        | What `prefers-reduced-motion` is answered from: true takes a page's `reduce` branch. Default: the desktop's setting, followed live — see [Selectors](#what-renders).                                                                                                                                           |
| `defaultColorScheme`   | `'light' \| 'dark'`                              | The scheme a page that names none (`color-scheme: normal`) is drawn in. Default: the palette's. A host that shows the web names `'light'`, as every browser draws one — see [Colours](#what-renders).                                                                                                          |
| `preferredColorScheme` | `'light' \| 'dark'`                              | The scheme the reader prefers, which `prefers-color-scheme`, `matchMedia` and a `light dark` scheme are answered from. Default: the palette's. A host that emulates a reader sets it — the example browser's `Emulation.setEmulatedMedia`. A frame's document is told its element's scheme whatever this says. |
| `stylesheet`           | `string \| string[]`                             | Author stylesheets applied after the document's own, so a host can restyle a document it does not control. Compared by the sheets it holds: an array made again at each render with the same ones is no change.                                                                                                |
| `charset`              | `string`                                         | The encoding the host decoded `source` from, as a label (`'shift_jis'`). A stylesheet handed over as bytes that names no encoding of its own is in it, and so is what a page reads in `document.characterSet`, a form and a URL's query. Default UTF-8. See [Encodings](#encodings).                           |
| `baseUrl`              | `string \| null`                                 | The URL the document came from. With it, every URL reaches `onResource` and `onLink` absolute — see [Base URLs](#base-urls). Absent, URLs are handed over as written.                                                                                                                                          |
| `onResource`           | `(r: ResourceRequest) => ResourceResult \| null` | An `<img>`, a `<link rel=stylesheet>` or a sheet's `rel=preload`, an `@import` or an `@font-face` font wants loading, or a `<video>` or `<audio>` playing — see [Video](#video) and [Audio](#audio). May return a promise. **Absent, nothing loads.**                                                          |
| `scripts`              | `boolean \| HtmlScripts`                         | Run the document's scripts in this package's engine, loaded only then. Default off. `true` takes a default for every seam; an object overrides any — see [Scripts](#scripts).                                                                                                                                  |
| `headers`              | `[string, string][]`                             | The headers of the response the document came in, read whether or not its scripts run: a `Content-Security-Policy`'s `sandbox` — see [Sandboxes and framing](#sandboxes-and-framing).                                                                                                                          |
| `onScript`             | `(s: ScriptRequest) => void`                     | A `<script>` was found, handed over unparsed and unevaluated.                                                                                                                                                                                                                                                  |
| `scripting`            | `boolean`                                        | Whether the host runs the document's scripts — this runs none either way. True draws a `<noscript>` as nothing, asks for nothing in it and makes `@media (scripting: enabled)` hold — see [The seams](#the-seams). Default false.                                                                              |
| `onDomEvent`           | `(event: HtmlDomEvent) => boolean \| void`       | Something happened to the document, told before this does anything about it; `false` cancels it — see [Events before their defaults](#events-before-their-defaults).                                                                                                                                           |
| `onParsed`             | `() => void`                                     | The parse has ended and core has laid the element out. Once a document.                                                                                                                                                                                                                                        |
| `onLoaded`             | `() => void`                                     | Everything the document asked for has arrived or failed, counted from its first complete layout, but for a [lazy image](#lazy-images). Once a document.                                                                                                                                                        |
| `onLink`               | `(href, ev) => void`                             | A link was activated — clicked, or Enter on it — see [Focus and the keyboard](#focus-and-the-keyboard). Absent, nothing follows it: this never navigates by itself.                                                                                                                                            |
| `onDocument`           | `(document: Document) => void`                   | The parsed DOM, each time it is re-parsed.                                                                                                                                                                                                                                                                     |
| `onControlChange`      | `(element, value) => void`                       | A form control changed, or a `<button>` was pressed, with its `value`. The element is the one in the DOM.                                                                                                                                                                                                      |
| `onSubmit`             | `(submission: FormSubmission) => void`           | A form was submitted, handed over as the request it makes — see [Forms](#forms). Absent, submitting does nothing.                                                                                                                                                                                              |
| `onDownload`           | `(request: HtmlDownloadRequest) => void`         | A page asked to have something saved — see [Downloads](#downloads). Absent, such a link is a link like any other: nothing is written anywhere.                                                                                                                                                                 |
| `onPickFiles`          | `(request) => Promise<HtmlFile[] \| null>`       | Ask the user for files, for an `<input type=file>` — see [File inputs](#file-inputs). `useHtmlFilePicker()` is core's file dialog. Absent, a file input opens nothing.                                                                                                                                         |
| `onViewportOverflow`   | `(overflow: ViewportOverflow) => void`           | The `overflow` the root, or the `<body>`, gave the viewport, `{ x, y }` of `'auto' \| 'hidden' \| 'scroll'`, for the host's scroll pane — see [What renders](#what-renders).                                                                                                                                   |
| `onElementScroll`      | `(element: Element) => void`                     | A scroll container in the document scrolled, under the wheel or by `scrollElementTo`, told once it is drawn where it went: what a page hears as the element's `scroll`. See [Scroll containers](#scroll-containers).                                                                                           |
| `renderEmbedded`       | `(rect: EmbeddedRect) => ReactNode \| null`      | What to show in an `<iframe>`, a `<canvas>`, or an `<embed>` or an `<object>` that shows no image, mounted at its content box — see [Embedded content](#embedded-content). Absent, each is an empty box.                                                                                                       |
| `canvasImage`          | `(element: Element) => unknown \| null`          | What a `<canvas>` shows, drawn in its content box as an `<img>` is, in its place in the paint order: an image the context's `drawImage` takes, an ntk `Image` of the canvas's pixels, or null for nothing. The handle's `canvasChanged` says it changed. See [Embedded content](#embedded-content).            |
| `fontSize`             | `number`                                         | Base text size. Default: theme `fontSize`, or 14. Form controls stay at the theme's.                                                                                                                                                                                                                           |
| `fontFamily`           | `string`                                         | Default `'sans-serif'`. Form controls stay in the theme's.                                                                                                                                                                                                                                                     |
| `monoFamily`           | `string`                                         | Code font, and a `<textarea>`'s: the generic `monospace` where the UA sheet names it — see [Fonts](#fonts). Default `'monospace'` — there is no theme token for it.                                                                                                                                            |
| `selectionColor`       | `string`                                         | Selection band fill where no `::selection` rule reaches the text. Default: theme accent at 35% opacity.                                                                                                                                                                                                        |
| `style`                | `Style \| Style[]`                               | The root `<box>`'s style.                                                                                                                                                                                                                                                                                      |

## The handle

`useHtmlHandle()` returns a `ref` to pass to `<Html>` plus the document:

```jsx
const handle = useHtmlHandle();

<Html source={html} ref={handle.ref} />;

// later
const links =
  handle.document && DomUtils.getElementsByTagName('a', handle.document);
links[0].attribs.href = '#changed';
handle.refresh();
```

| Member                                                                                  | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document`                                                                              | The live DOM — [domhandler]'s tree, which [domutils] speaks natively.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `refresh(changes?)`                                                                     | The DOM changed — its nodes, attributes or text: restyle, re-lay-out, repaint, every element read as it is now. Told what changed, shaped as `MutationObserver` records (`HtmlChange`), it restyles only what a selector that tests the change reaches — see [Telling it what changed](#telling-it-what-changed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `elementAt(x, y)`                                                                       | The element under a point, in the window's logical coordinates — the ones a mouse event's `x`/`y` carry — in the document as it is now: one changed since the last paint is laid out first, as `elementRect` lays it out. In whichever tree it is: one in a shadow tree is that element, not its host. A point in the viewport past what the document lays out is the root element, which paints the canvas, as a browser has it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `hrefAt(x, y)`                                                                          | The link under a point, resolved as `onLink` is handed one — for a status bar, or a menu on a link.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `elementRect(element)`                                                                  | Where an element is, in logical pixels from the document's top left — the space a scrolling box's offset is in. A block's border box; an inline element's across its fragments, padding and border included, as `getBoundingClientRect` measures it, and as tall as its lines — and, where a block inside it broke it in pieces, across the lines of those blocks too, from where clearance moved a block down from, as a browser's is. An inline element with nothing in it is a rectangle of no width where it stands among what is on its lines, as tall as its font. A box fixed to the viewport, and what is in it, is where the scroll draws it. Null for an element with no box.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `indicatedPart()`                                                                       | Where `baseUrl`'s fragment points, laid out first, for the host to scroll there: `{ element, rect, block }` — the text its [text directives](#text-fragments) found, `element` null and `block` `'center'`, or the element it names, `block` `'start'` — with `rect` in `elementRect`'s coordinates. Null where it points at neither.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `offsetRect(element)`                                                                   | Where an element is as `offsetParent`, `offsetLeft`, `offsetTop`, `offsetWidth` and `offsetHeight` measure it, laid out first — `{ parent, x, y, width, height }`: its offset parent, which is the nearest positioned, transformed or contained element around it, or a `<td>`, a `<th>` or a `<table>` around one that is not positioned, or the `<body>`; and its border box from that one's padding edge, in logical pixels, where layout put it before a transform or a scroll moved it. As Chrome has them where it parts from CSSOM View's words: see [Offsets](#offsets). Null for an element with no box.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `accessibility(element)`                                                                | What an assistive technology is told of an element, laid out first — `{ role, name }`: its computed role, by the names WebDriver's Get Computed Role answers (`generic` for none, `image`, `none` for a presentational one), and its accessible name by accname 1.2 and HTML-AAM. What the document's focus stops and form widgets hand the platform's accessibility tree, and what WPT's `test_driver` reads: see [What an assistive technology is told](#what-an-assistive-technology-is-told). Null with no document.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `scrollState(element)`                                                                  | Where a scroll container is scrolled to, how far it can be and its scrollport, in CSS pixels — `{ x, y, width, height, clientWidth, clientHeight, clientTop, clientLeft }`, what `scrollLeft`, `scrollTop`, `scrollWidth`, `scrollHeight` and their kin answer — laid out first. Null for an element that is no scroll container.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `canvasChanged(element)`                                                                | A `<canvas>`'s picture (`canvasImage`) changed: repaint it where it is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `setMediaState(el, state)`                                                              | Tell a `<video>`'s or an `<audio>`'s player what a script asked of it — `{ paused, muted, volume, playbackRate, currentTime }`, each only where it was set, `currentTime` a seek — as a page's `play()`, `pause()` and setters do. Kept for the element, so a player mounted later is told it too; an `<audio>` is asked for the first time it is told it plays. See [Video](#video) and [Audio](#audio).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `setScriptAnimation(el, id, effect, play)`                                              | Draw an animation a script made (`Element.animate()`): its effect, as the JSON the scripts' realm describes it — the pseudo-element, the frames at their computed offsets with their easings and values, and the timing — and where its time is, `1,<time>,<rate>` running from that time and `0,<time>,<rate>` held there, by an id that is its composite order. Either null takes it off the element. Sampled on the clock CSS's animations run on; see [Scripts](#scripts).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `adoptSheets(sheets)`                                                                   | The sheets a page's script adopted on its document (`document.adoptedStyleSheets`), as text, applied after the document's own at once, so the task that adopted them reads what they style; they stand until the next render hands the view its `stylesheet`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `scriptAnimationValues(el, id, properties)`                                             | What `commitStyles()` writes: each of `properties` as the element's animations come to now, those made after `id` left out, as `getComputedStyle` serializes it — `prop\u0000value` pairs joined by `\u0001` — or null where the element is not rendered.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `scrollElementTo(element, { x?, y? }, relative?, target?)`                              | Scroll a scroll container to an offset in CSS pixels, an axis left out left where it is, kept within how far it can be, as a script sets `scrollTop`; `relative` for a `scrollBy()`, which a snap container snaps the way it went, and `target` for the element a scroll into view brings in, which it lines up. Answers where it came to, or null.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `title`                                                                                 | The document's `<title>`, if it had one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `base`                                                                                  | What the document's relative URLs resolve against — its `<base href>`, or `baseUrl` — or null.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `computedStyle(el, pseudo?)`                                                            | An element's style as `getComputedStyle` reads it, laid out first: the properties a script reads, lengths in CSS pixels, colours in the space their computed values keep (`rgb()`, `oklch()`, `color(srgb …)`, …), a `transform` as the `matrix()` or `matrix3d()` it comes to for the box, a `background-image` as its layers were written with each url a `url("…")`, each colour computed and each `image-set()` option's resolution in `dppx`, a `font-family` as the sheets wrote it and Chrome serializes it, never the names a document's faces go by here, each shorthand by its name, composed from its longhands as they resolve and `''` where they cannot be said in it, as in a browser, though `Object.keys()` and `JSON.stringify()` of the record see the longhands alone, a size that is a keyword as the keyword, a `min-width` or a `min-height` of `auto` as `0px` but on a flex or a grid item with a box, the flex and alignment properties as Chrome reads them whatever layout makes of them, and the size and edges of its box as laid out; every property a style has reads a string, `''` where nothing answers for it, as of an element in no document. `pseudo` is `'before'` or `'after'` — styled by its rules whether or not they give it a `content`, as a browser answers; `'marker'`, a list item's marker in its own style, `inline` inside and `block` outside, and an outside one the size of its box; a highlight's — `'selection'`, `'target-text'`, `'spelling-error'`, `'grammar-error'` or `'highlight(name)'` — as though that highlight were the one active; or for the root element one of a view transition's, `'view-transition-group(name)'`. |
| `customProperty(el, name, pseudo?)`                                                     | A custom property's computed value, as `getComputedStyle` reads it by its name — case and all, `--Tabs-x` and `--tabs-x` being two — with every `var()` in it replaced, and `''` where nothing sets it. Not in `computedStyle`'s record, which would carry every one a theme sets on the root to each element. Null as `computedStyle` is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `matchMedia(query)`                                                                     | Whether a media query holds, as `matchMedia` answers: from the same width, viewport height, scale, colour scheme, preference for motion and scripting the document's own `@media` rules are matched against, so a page's script and its sheets never disagree.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `scriptsUnblocked(script?)`                                                             | Settled once no style sheet holds back a script the parser met, as HTML's "style sheet that is blocking scripts" does: of the sheets the parse made, the ones before `script`, or all of them for a deferred script or a module, each while its `media` holds — a `<link>` until its `load` or `error` is told, a `<style>` until what it imports is in. A host runs the script then, so it reads the document as those sheets style it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `beforeUnload()`                                                                        | Ask the document whether it may be left, before the host goes to another — a typed address, Reload, a tab closed: with `scripts` on its `beforeunload` is told, and it stays only where it asks to be confirmed, the user has pressed or typed in it, and `scripts.promptToUnload` says to stay. True to leave it, and true with no scripts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `evaluate(code)`                                                                        | Run what a console typed in the document's realm, as the page's own code at its global scope, and answer `{ text, threw, value }`: what it came to, or what it threw, written out as the page's `console.log` writes a value — a string quoted, an element its tag. Only the string crosses, so nothing of the page's reaches the host; `value` describes an object, an array or a function by an id `inspectValue` reads a level of. Null where no scripts run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `namesThatStyle(el, attr)`                                                              | The classes, or the ids, that would bring one more of the document's rules onto an element were it to carry them: a name a rule's subject asks for, where the whole selector matches the element with it, under the media as they hold and with the pointer and the focus wherever the rule wants them. What a developer's tools complete a `class` or an `id` from. Nothing is changed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `styleSheets()`                                                                         | The sheets the document is styled by, in the cascade's order, an `@import`ed one and a shadow tree's among them, each `{ url, element, text }`: its own address, the `<style>` or `<link>` it is, and the text it was parsed from, which a rule's `source` counts in. `url` is null for one written in the page, and `element` for one an `@import` brought in. A sheet with neither is the host's or was made by a page's script. What a rule's `source.sheet` is, for as long as the sheets read the same.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `matchedRules(el)`                                                                      | The rules that match an element, as a developer's tools list them: its own `style` first, then its tree's rules in the order they win — the author's before the user agent's, a later layer first, the more specific first and of two alike the later — and HTML's presentational hints, each `{ selector, origin, specificity, media, declarations, source }` with its declarations as written. Which declaration wins is the reader's to work out from the order. A shadow tree's edge rules are not listed. `source` says where a rule was written, `{ sheet, offset, line, column }`, the offset and the line and column (each from 1) those of its own selector in `sheet.text`; it is null for the element's `style`, the hints and the user agent's rules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `inspectValue(id)`                                                                      | A level of an object `evaluate` came to, by its `value.id`: its own properties, each a `ConsoleValue` as a result is — a getter left unread, as an `accessor` — and its `[[Prototype]]`. The page's realm keeps the newest five hundred; null for one it no longer keeps.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `releaseValues()`                                                                       | Let go of every object the realm kept for `inspectValue`: a console cleared.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `evaluateScript(ask)`                                                                   | What a remote debugging client asks the realm — `{ kind: 'eval', expression }`, `{ kind: 'call', functionDeclaration, objectId, arguments }`, `{ kind: 'properties', objectId }` or `{ kind: 'release' }`, with `awaitPromise` and `returnByValue` — answered as JSON in the Chrome DevTools Protocol's shape: `{ result }`, a `RemoteObject`, or `{ exceptionDetails }`. An object comes back by value where asked, else by an `objectId` the realm keeps until released; an awaited promise is what it settles to. Null where no scripts run. The example browser's remote debugging stands on it (`examples/browser/remote/`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `generateTestReport(message)`                                                           | WebDriver's Generate Test Report (Reporting API 1, 9.1): a report of type `test`, its body `{ message }`, that the document's `ReportingObserver`s hear and that is sent to the `default` group of its `Reporting-Endpoints` where it names one. What WPT's `test_driver.generate_test_report` asks. False where no scripts run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `controlValue(el)`                                                                      | What a control holds: typed text, or its markup's value where nothing was typed; the option a `<select>` shows; whether a box or a radio is checked. Null for what is no control.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `setControlValue(el, v)`                                                                | Set it, as a script sets `value` or `checked`: no event, and a field's widget shows it in place, its focus and caret kept.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `controlSelection(el)`                                                                  | A text field's selection, as a script reads `selectionStart`, `selectionEnd` and `selectionDirection`: `{ start, end, direction }` in UTF-16 code units into what it holds — its widget's, the user's caret and what they selected, where core's field says, and else what was last set; a caret at the end of its text where nothing was. Null for what is no text field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `setControlSelection(el, start, end, direction?)`                                       | Select in it, as `setSelectionRange()` does: clamped to its text, no event, shown by its widget while it has the focus where core's field takes a selection, and kept for the widget mounted next.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `showPicker(el)`                                                                        | Drop a control's picker, as a page's `showPicker()` does once it is allowed to: a drop-down `<select>`'s menu, or a date or time input's calendar or columns, which `:open` matches while it is down. No focus moves. False where nothing drops: a list box, a disabled or read-only control, an `<input>` of another type, or an older core's select.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `focus(el)` / `blur()`                                                                  | Give an element the focus, as Tab would — a control, a link, a button, a `tabindex` — or take it off the document. `focus` answers false where the element takes none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `activeElement`                                                                         | The element whose widget or stop has the focus, or null.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `activate(el)`                                                                          | What a click on it does, with no click told of: a link followed through `onLink`, a button pressed, a `<details>` opened.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `submitForm(form, submitter?)` / `reportValidity(form, submitter?)` / `resetForm(form)` | A form sent as `form.submit()` sends it, validated as a submission validates it, or put back as `form.reset()` does after its event.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`refresh()` is explicit rather than observed, and that is a decision — see
[Manipulating the DOM](#manipulating-the-dom).

## The seams

**`onResource` is the only way anything loads.** This component has no
network client and no filesystem access. The request names the URL, what
kind of thing it is, and the element that asked:

```jsx
onResource={async (request) => {
  if (!allowed(request.url)) return null;
  if (request.kind === 'stylesheet') {
    return { kind: 'stylesheet', text: await readText(request.url) };
  }
  if (request.kind === 'font') {
    return { kind: 'font', bytes: await readBytes(request.url) };
  }
  return { kind: 'image', bytes: await readBytes(request.url) };
}}
```

Image bytes may be PNG, JPEG, WebP, GIF, BMP or SVG, and under Bun whatever
else `Bun.Image` reads; nothing names the type, so each is told apart by
its bytes. A BMP is read here, 1 to 32 bits a pixel with a palette or bit
fields and its rows either way up, and RLE is none (`src/html/bmp.ts`).
Everything but GIF, BMP and SVG is decoded by the
decoder core's `<image>` uses (react-x11's `decodeImageBytes`), so an
image shows in a document exactly where it would show in an `<image>`: a
WebP lands a moment after the first frame under Node, where its decoder is
loaded on the first one, and every format does under Bun, decoded off the
JavaScript thread. A PNG, a JPEG or a WebP of 8 KB or more is decoded on a
worker thread under Node too, and is laid out meanwhile at the size its
file's header says, as a browser lays out an image whose bytes are in:
what follows it is where it will be, and the picture is drawn when it has
been decoded. Bytes nothing decodes are drawn as a declined image is.
Return `{ kind: 'image', image, width, height }` instead to hand over an
image the host decoded itself. Either may say where the image came from
(`ImageOrigin`): `url`, where a redirect took it, `headers`, its response's,
and `type`, where something made the response — a service worker's answer —
`'basic'`, `'cors'` or `'opaque'`. That is what a canvas the image is drawn
on is tainted by (see "A canvas keeps `origin-clean`"), and an `<img>` with a
`crossorigin` attribute is asked for with `cors` and held to its `headers`.
`HtmlNetwork` says all of it. Return `{ kind: 'document' }` where what an
`<object>`'s `data` holds is a page or some other document rather than an
image: the object shows it as a frame does, a box `renderEmbedded` mounts
over, and not its fallback content. A declined or absent resource is an
ordinary state:
images draw as a frame at their attribute size, an `<object>` shows its
fallback content, linked stylesheets are skipped and text is set in the
fonts the system has.

An animated GIF, WebP or PNG plays, wherever the document draws it — an
`<img>`, a background, a border image, a list marker — as a browser plays
one: every place one URL is drawn shows the same frame, its clock started by
the first paint, each frame shown for its delay (10 ms or less is 100 ms, as
in Chrome and Firefox), and its loop count obeyed, resting on the last frame
once it has played. A frame is a repaint of the boxes that drew the one
before, and nothing else; an image no paint reaches — scrolled out of view —
asks for no frame until one does. `animate={false}` draws each at its first
frame. A WebP's frames are decoded by image-in-browser, the decoder core
reads a still WebP with under Node, loaded the first time an animated one
arrives, so an animation lands a moment after its bytes do. So are an
animated PNG's, each frame handed to image-in-browser's PNG decoder as a
still PNG of its own, and drawn as its `fcTL` says: blended or not, and its
rectangle left, cleared or put back once it has been shown. An APNG that
breaks its rules — sequence numbers out of order, a frame outside the
canvas, an `acTL` after the image data, fewer frames than it says — shows
its default image, as a browser shows it.
A PNG whose `cICP` chunk names Display P3, a still one or each frame of an
animated one, is drawn in sRGB from the space it names, each sample clipped
to sRGB; a `cICP` wins over an `iCCP`, which is not read.
Not yet: a `cICP` with another transfer, PQ or HLG, which needs a tone
mapping, or BT.2020's primaries, which is drawn as though it were sRGB.

An image drawn at another size than its own is smoothed, unless
`image-rendering` says `pixelated` or `crisp-edges`: then each of its pixels
is a block of one colour, on an `<img>`, a `<canvas>`, a background and a
border image's pieces alike. A context with a smoothing switch (react-x11's native one) is told so,
and on ntk's the image is scaled to the nearest pixel here, once a size, up to
four million pixels; a larger one is smoothed there. A
PNG whose data ends early is drawn as far as it goes, as a browser draws one
still arriving: the rows, or for an interlaced image the passes, it reached,
and the rest transparent. That is a fallback for a PNG core's decoder
refuses that has no `IEND`, and nothing else: one that is whole and
refused is a failed image, as in a browser.
A PNG is read as a browser reads one where core's decoder reads it otherwise:
a `tRNS` key below 16 bits a sample is compared at the image's bit depth, its
high bits ignored, and a chunk whose CRC is wrong is read all the same.

A resource may arrive whenever it arrives, with two things to know about
when:

- **A stylesheet the head links to holds the first rendering until it is
  in**, as a browser holds a page's first paint (HTML, "render-blocking"),
  and so do the sheets it imports: the element draws nothing — and
  measures nothing — until each one has arrived or been declined, at once
  or later, and then draws the document styled. Built before then, it was built, laid out and
  painted in the user agent's styles and built again as each sheet landed:
  a flash of unstyled content over a network, and the first frame's work
  twice. A sheet linked to from the body (where the parser has started one
  — after a fragment's first paragraph), one under a `media` that could
  leave it out, and one arriving after something is drawn hold nothing: a
  late sheet restyles the document. A host that never answers a head sheet
  leaves the document undrawn, as a browser that never hears back does; a
  host that cannot fetch one returns `null`.
- **Render-blocking holds animation frames**, as HTML's render-blocking
  element set has it. A page's animation frames, and the first
  `PerformancePaintTiming` entries (`first-paint`,
  `first-contentful-paint`), wait while the document's `<body>` is not
  there yet and while the set holds anything. An element goes into the set
  only while there is no body, which is the rule the rest of this follows:
  - **What goes in:** a `<link rel=expect>`, a `<script>`, a `<style>` or
    a stylesheet `<link>` with `blocking=render`, and a classic script the
    parser met with a `src` and neither `async` nor `defer`, which is
    render-blocking without saying so. A link's `media` must match, and an
    expect link must name a part of this document, its `href` resolved
    against the base: under `<base href="other.html">`, `#x` names nothing
    here and blocks nothing.
  - **What takes it out:** an expect link leaves when the element its
    `href` names is in the tree (by `id`, or an `<a name>`), or when the
    parse ends without it, and stays out if that element is renamed. A
    script, a sheet or a `<style>` leaves at its `load` or `error`. An inline
    module leaves once its imports have run. Any of them leaves when it is
    taken out of the document, or when a change to its `href`, `rel`,
    `media` or `blocking` makes it no longer blocking.
  - **What does nothing:** an element put in, or changed to block, once the
    body is there, as a browser has it. A head stylesheet the host is still
    fetching holds the frames as well, as `<Html>` already holds the first
    paint for it.
  - **The timeout:** nothing holds the frames for longer than 10 seconds
    from the first frame a page asked for, which is HTML's timeout and
    keeps a page whose element never settles from waiting for good.
  - **A `<style>` hears `load`** once the cascade has read it and what it
    imports has come in, and again for each new text, which is what a page
    waiting on a `<style>` it put in listens for.
- **A document has its navigation entry** (Navigation Timing 2):
  `performance.getEntriesByType("navigation")` is its one
  `PerformanceNavigationTiming`, and `performance.navigation` its legacy
  number. Its `type` is how the document came to be shown: `reload`,
  `back_forward` for a step through the history, and `navigate` for
  anything else. Its `domInteractive`, `domContentLoadedEvent…`,
  `domComplete` and `loadEvent…` are when its parse and its load got
  there.
  Its fetch's times and sizes are what the host timed the fetch that
  brought the document at (`HtmlScripts.navigationTiming`, which
  `HtmlNetwork`'s `document` and `html` answer as `timing`), read as a
  resource timing entry's are; its redirects are counted and timed only
  where every one was of the document's origin.
  A host that says nothing leaves them 0, and so does a frame's document,
  which no host fetch of the page's is.
  `performance.timing` is the one legacy `PerformanceTiming`, each time the
  entry's since the epoch, and `performance.toJSON()` holds it and
  `performance.navigation` by their own `toJSON`.
  A frame whose document has no realm of its own has a `performance` of its
  own, whose navigation entry is its document's and whose marks and
  measures are the page's.
- **What a document fetches over HTTP is a resource timing entry**
  (Resource Timing 2): a `PerformanceResourceTiming` for each `fetch`,
  `XMLHttpRequest`, beacon and `EventSource` of the page's — a synchronous
  request's there as `send()` returns — for a dedicated worker's own script,
  in the document that made it, for what a worker's `importScripts` fetched,
  in the worker's, for each
  image, stylesheet, font and script its host fetched for it, for each
  source a `<video>` or an `<audio>` loaded its metadata from, its initiator
  type the element's name, and for the document each `<iframe>`, `<frame>`,
  `<object>` and `<embed>` it holds was
  sent to by its own attribute, told once that document's body is in, in
  `performance.getEntriesByType("resource")` and to a `PerformanceObserver`
  of `resource`. The buffer is 250 entries until
  `setResourceTimingBufferSize` says other, and `resourcetimingbufferfull`
  fires at `performance` as it fills. A `data:` or a `blob:` URL makes none.
  - **The times are what the host stamped** (`ResourceRequest.timing`):
    `HtmlNetwork` stamps when each request on the way was sent and
    answered, and when the body ended. A host that stamps nothing makes an
    entry of when the fetch began and ended. The lookup and the connection
    are the runtime's, which keeps its connections and says nothing of
    them, so they read as one reused: `domainLookup…` and `connect…` are
    `fetchStart`, and `nextHopProtocol` is `http/1.1`, whatever undici
    spoke.
  - **Another origin shows what it lets the page see.** Its times, its
    `transferSize` and its `serverTiming` need its `Timing-Allow-Origin`, at
    every hop, and `null` is what it names once a redirect has left the
    page's origin. Its status, its type and its sizes need a response the
    page may read: an element's request of another origin, answered opaque,
    says 0 and nothing.
  - **The type is minimized** as Fetch has it: any JavaScript type is
    `text/javascript`, a JSON one `application/json`, an XML one
    `application/xml`, and one this does nothing with is empty.
  - **`renderBlockingStatus` is `blocking`** where the element was
    potentially render-blocking in the head as its fetch began — its
    `blocking=render`, or a classic script or a stylesheet the parser put
    there — whether or not the document still took elements into its
    render-blocking set, and for a `<style>` the parser made anywhere, as
    Chromium has it. What it imports is its fetch's, and a preload a
    blocking sheet or script took up is theirs.
  - **What a stylesheet of another origin asks for makes no entry** — its
    imports, its fonts and its images (`ResourceRequest.opaqueSheet`).
  - **Not yet:** a frame's document, and an `<object>`'s or an `<embed>`'s
    that holds one, make no entry.
- **An image moves the boxes only where its size lays something out.** An
  `<img>` built before its image arrived is the size its `width` and
  `height` attributes say, and takes its image's size where it lands, in
  place: where that moves no box — the size the attributes said, or a
  width and a height the box has whatever its image is, which the
  attributes give it unless a rule says otherwise — it is painted, and
  elsewhere the document is laid out again. An element whose box is another
  kind once its image is in — an `<object>`, an `<embed>`, a `<video>`'s
  poster, an image button — and a list's marker or generated content sized
  by one build the boxes again. One only painted — a background, a border
  image, a mask — is painted where it lands. A page's backgrounds arriving
  one at a time over a network had each built and laid out the whole
  document again, and so did a Wikipedia article's images, which it says
  the size of: eleven builds as they came in, some 180 ms each on a Mac,
  where they are painted now.

`@import` is asked for through the same seam, an import inside an import
too, each sheet's rules standing where its `@import` does; a sheet that
imports itself, or one of the sheets importing it, is read once. An
import's media queries — `@import url(wide.css) (min-width: 800px)` — are
conditions on the sheet it brings in, as though an `@media` block were
around all of it (CSS Cascade 4, 2): the sheet is asked for once, whatever
the width, and its rules hold where the queries do, a resize across one of
their breakpoints restyling as it does for `@media`. One that can hold
nowhere here, `print`, is not asked for. A `<link rel=stylesheet>`'s or a
`<style>`'s `media` attribute is the same (HTML 4.2.4, 4.2.6): `<link
media="(max-width: 600px)" href="mobile.css">` is asked for at any width
and styles the document where it is that narrow, and
`<style media="not all and (min-width: 640px)">` where it is narrower than
640px, each restyling as a resize crosses it. A `<style>` with a `print`
query alone is left out. A `<link>` with one is asked for all the same, as
Chrome asks for it, and is told its `load` while it styles nothing: pages
load their CSS late as `media="print"` with an `onload` that sets the media
it is for, and it styles the document from there. Its queries are read as
an `@media` block's are, below.
The first `<style>` or `<link rel=stylesheet>` with a title names the
document's preferred style sheet set (CSSOM 6.2), and one titled otherwise
styles nothing, as in every browser, though a `<link>` of it is asked for
and told its `load`.
A sheet with no title is in every set, and a titled `rel="alternate
stylesheet"` in none until a script enables it.

A stylesheet may be handed over as bytes instead, with the charset the
protocol named if it named one: `{ kind: 'stylesheet', bytes, charset }`.
It is then decoded the way CSS says (CSS 2.1 4.4, CSS Syntax 3 3.2). A byte
order mark decides first. Then comes the charset handed over, then an
`@charset` rule at the very start of the bytes, then what the referrer says,
then UTF-8. The referrer is a `<link charset>` and the `charset` prop for a
linked sheet, and the importing sheet's encoding for an `@import`. A host
that decodes its stylesheets itself hands over text and is not second-guessed.

**`onScript` runs nothing.** It is handed the `type`, the `src` —
resolved against the document's base where it has one, as every other URL
is (see [Base URLs](#base-urls)) — the element and its text verbatim, and
nothing in this package reads any of it —
there is no parser, no sandbox and no partial evaluation, because a renderer
that half-runs a script is one nobody can reason about. An application that
wants scripting turns on `scripts`, which runs them whole in an engine of
its own (see [Scripts](#scripts)), or brings its own engine and drives the
result through the DOM handle. Each script is handed over once, whole: in a streamed document, a
`<script>` that a chunk ended inside waits for its end tag, or for the end of
the parse, since what it holds before then is not the script.

Inline event attributes (`onclick="…"`) are likewise left in the DOM as
attributes, and invoked only by an engine — `scripts`'s compiles them as a
browser does.

**So `<noscript>` is drawn** — unless the host says it runs scripts, with
`scripting`. Then a noscript represents nothing, as it does where a browser
runs JavaScript: it is drawn as nothing whatever the page's sheets say, no
image or stylesheet in it is asked for, no `<script>` in it is handed over,
and `@media (scripting: enabled)` holds. The component still runs nothing;
the prop is the host's word that something does.

With scripting off a noscript represents its
children (HTML 4.12.2), so a page's fallback for a browser without
JavaScript — a link to the plain version, a notice that the site needs a
script — is what this draws, as Firefox and Chrome with JavaScript turned
off draw it: an inline element, like any the UA sheet has no rule for. A
noscript in the head keeps its `<link rel=stylesheet>` and `<style>`, and
they apply; one with no `<head>` around it is the implied head's, so those
stay hidden, and the rest of what it holds is drawn, where HTML's parser
would have taken it into the body. `@media (scripting: none)` matches, to
agree.

**A source that starts with a doctype is a document**, and gets the tree
HTML's parser builds for one: an `<html>`, a head and a body, each as
written or implied where the markup leaves it out (HTML 13.2.6.4.1 to
13.2.6.4.6). An empty document has all three. So a page that starts
`<!doctype html><title>` has a `document.head` for its scripts and the
body's UA margin, and its `:root` is the `<html>`. So is one that starts with
an `<html>` or a `<head>`, and so is every source where `scripts` is on,
whatever it starts with, as a frame's document, a written one and
`DOMParser`'s are: a page's first script finds `document.head`, and one with no
doctype, or an old one, is in quirks mode, where a `<table>` ends no `<p>`.
There the UA sheet adds what HTML's rendering rules add in quirks mode
(15.3.3, 15.3.7, 15.3.8, 15.3.10, 15.4.3): a form's bottom margin, a list
item's marker inside, a field's border box, a table's initial font and an
aligned image's 3px margin.
And a table that no rule but the UA sheet gives a colour takes its document
body's, wherever the body is, or the initial colour where there is none
(Quirks Mode 3.5).
Any other source with no doctype is a fragment and is left as written, with the
root box standing in for the body it would have had. That is how an
application's snippet of HTML is drawn. The initial containing block takes the root element's
`direction` (CSS 2.1 10.1), so an `<html>` narrower than the viewport in
`rtl` stands at its right.

A `<template>`'s content is inert, as in a browser (HTML 4.12.3): no box is
made in it, a `<style>` or `<link rel=stylesheet>` in it styles nothing, an
image or a sheet in it is not asked for through `onResource`, a `<script>`
in it is not handed to `onScript`, and its `<title>` and `<base>` are not the
document's. It stays in the DOM, for an application that stamps it out,
and to a page's scripts it is the template's `content` alone: the template
has no children, and `getElementById`, `getElementsByTagName`,
`getElementsByClassName` and the window's names find nothing in it. One
with a `shadowrootmode` is its parent's shadow tree instead — see
[Shadow DOM](#shadow-dom) — whose images and sheets are asked for, and whose
scripts are handed over, as the document's are.

### Base URLs

The component has no idea where a document came from — it is handed a
string — so by default the URL in a request is the one the document wrote,
and resolving it is the host's. Give it `baseUrl` and it resolves them
itself, as a browser does, and hands every URL over absolute:

- a URL in the markup — `<img src>`, `<link href>`, a `style` attribute's
  `url()` — against the document's first `<base href>`, itself resolved
  against `baseUrl`, or against `baseUrl` where it has none;
- a `url()`, an `@import` or an `@font-face` source in a **linked or
  imported stylesheet** against _that stylesheet's_ URL, as CSS says, which
  is the one thing the host could not have done: by the time a background
  is asked for, nothing says which sheet it was written in. A stylesheet
  result may carry `url`, where the host was redirected — `{ kind:
'stylesheet', text, url }` — and the sheet's URLs resolve against where
  it came from in the end;
- the `href` handed to `onLink`, and the one `handle.hrefAt` answers;
- a `<script src>` handed to `onScript`. An empty `src` is handed over
  empty, since it names no script, and resolved it would be the page.

An absolute `<base href>` in the document is a base without the prop. With
neither, nothing is resolved, and a host rendering mail or a help page sees
exactly what it saw before. Nothing is fetched because of a base: it says
where a URL points, and `onResource` still decides whether anything goes
there.

`baseUrl`'s fragment is the document's: the element whose id it is, or
failing one the `<a>` it is the name of — as written, then percent-decoded
— is `:target` (HTML's indicated part). The component does not navigate, so
a link to `#section` reaches `onLink` like any other, and a host that
follows it hands back the same URL with the new fragment, which resolves
nothing differently and restyles only where a rule tests `:target`. Where
to scroll is the host's, as the scroller is: `handle.indicatedPart()` says
where the fragment points, and `handle.elementRect` where any element is.
A document with no URL of its own can be given a fragment alone,
`baseUrl="#section"`, which names a target and resolves nothing.

### Text fragments

A fragment may end in a fragment directive, `:~:`, which names text rather
than an element (WICG Scroll To Text Fragment) — the links Google's results
and a browser's "copy link to highlight" hand out:

```jsx
<Html source={html} baseUrl="https://example.com/page#:~:text=an%20example" />
```

Each `text=` directive in it — `text=[prefix-,]start[,end][,-suffix]`,
several joined by `&`, each term percent-decoded — is sought in the
document, and the text it finds is drawn in `::target-text`: the UA sheet's
`Mark` under `MarkText`, yellow under black, and whatever a page's
`::target-text` rule says instead, its colour, background, decoration and
shadow drawn as a [custom highlight](#what-renders)'s are, over the custom
highlights and under the selection. The host scrolls to it:
`handle.indicatedPart()` answers the first directive's text, around all its
lines, with `block: 'center'`, where a browser puts it in the middle of the
viewport — and the element the fragment names before the directive, with
`block: 'start'`, where no directive found any text:

```js
const part = handle.indicatedPart();
if (part) {
  const y =
    part.block === 'center'
      ? part.rect.y + part.rect.height / 2 - viewportHeight / 2
      : part.rect.y;
  scroller.scrollTo({ y: Math.max(0, y) });
}
```

With scripts on, the page does it itself at the end of its parse: a navigation scrolls the first directive's text into view, centred, as `scrollIntoView({ block: 'center' })` would, over where a `scroll-initial-target` put the page, which then moves it no more.
It does so only where the spec lets it (URL Fragment Text Directives, 3.5.4):
in a document of HTML or text, in no frame, behind a user's activation, and
sent there by a document of its own origin or into a window with no opener.
The host's own navigation — its address bar, a bookmark — is the user's; a
document another one sent the window to goes by what that one had, which the
host hands over as `scripts.sentBy` for a tab it opens (the `source`
`navigate` was given), and a window a page opened by `popup.source`. A
document whose own navigation the `session` planned hands on the activation
it arrived with where it spent none of it, so a client-side redirect carries
a gesture on once.
`Document-Policy: force-load-at-top` keeps the document at its top as it
loads, at its element's fragment too.
A `baseUrl` that is the one the document was given with only its directive
taken out — the address a session keeps for it, which a host that follows its
session hands back — keeps the directive.

What is searched is the text the document draws, as Chrome's find buffer
reads it: white space collapsed, a `text-transform` applied, a line break a
space, and none of what generated content, `display: none` or
`visibility: hidden` holds. A term is matched case and accents aside (the
spec's primary level of UTS #10, `cafe` finding `Café`), within one block,
starting on a word boundary and ending on one unless a suffix follows it;
a prefix and a suffix are right beside it, with only white space between,
which may be a block's edge. A range runs from its start to the first end
after it, across blocks. The search runs once the parse has ended, and
again in each build whose text changed until every directive has found
something, so text a page's script writes in is found as it arrives; what
was found stays where it was found.

The directive is the host's and no part of the document's URL. `:target`
is the element the part before it names — `#sec:~:text=a` targets `#sec`,
`#:~:text=a` targets nothing — and with scripts on, `location.hash` and
`location.href` read the URL without it, `#:~:text=a` an empty fragment,
`#`, as a browser's do; `document.fragmentDirective` is there, for a page
that asks whether links to text are taken. A host that follows a link to a
fragment directive hands it back in `baseUrl` as it does any fragment, and
the new one is sought afresh.

### Responsive images

An `<img srcset>`, or an `<img>` in a `<picture>`, asks for the one image
it chooses, as HTML's "selecting an image source" chooses it:

- **the source:** the first `<source>` before the `<img>` in its
  `<picture>` whose `media` holds, whose `type` decodes here and whose
  `srcset` names a candidate; else the `<img>`'s own `srcset`, its `src`
  counted as `1x` where the set has no `1x` and no widths;
- **the candidate:** of that source's, the least dense at or above the
  display's scale, or the densest where none is — the choice Chrome,
  Firefox and Safari all make. A `w` candidate's density is its width over
  the size `sizes` gives: the first entry whose media condition holds, or
  `100vw`. Its `media` and its `vw`, like a `<source>`'s `media`, are read
  against the document's width, as an `@media` query is.

The density is the image's size, as in a browser: a `2x` candidate is
drawn at half its pixels across, and a `w` one as wide as `sizes` says,
whatever its file is. So Next.js's `srcset="…w=640 1x, …w=1920 2x"` asks
for the 640 at 1x and the 1920 at 2x, never its `src`, and a
`<picture>`'s WebP source is asked for ahead of the PNG in its `<img>`.

A `type` is a source this takes where its bytes decode here: PNG, JPEG,
WebP, GIF and SVG everywhere, BMP under Bun, and AVIF, HEIC and TIFF under
Bun on macOS, the parameters and the case of the type aside. A `<picture>`
whose AVIF this cannot decode goes on to its WebP or its JPEG, as a
browser without AVIF does, where taking it would have left the image
declined.

The choice is made again when what it turns on moves — the width, the
display's scale, the colour scheme a `prefers-color-scheme` source asks
about, the desktop's preference a `prefers-reduced-motion` source asks
about, which is how a page offers a still frame in place of an animated
image — as a browser makes it again when its window does, and the new
image is asked for then. The one shown stays until the new one arrives,
rather than a frame meanwhile. A narrower window keeps a denser image it
already has, at the density the new size gives it, rather than asking for
a lighter one: Chrome's choice, where Firefox asks for the lighter one and
Safari keeps the old density too. A chosen image that is declined is a
declined image, and its `src` is not asked for in its place.

**A chosen `<source>` with a `width` or a `height` sizes the `<img>`**,
in place of the `<img>`'s own: HTML's "dimension attribute source", which
Chrome 90, Safari 15 and Firefox 108 have, and which lets an art-directed
picture reserve another shape at each breakpoint. A resize that takes
another source restyles the image. The three browsers map the attributes
the same way, and so does this:

- a source with a `width` alone leaves the height to the image's ratio,
  and a `height` alone the width; the `<img>`'s attribute for the other
  side is not read;
- a source's attribute that is no length, `width="wide"`, leaves the
  `<img>`'s for that side. One that makes no ratio, such as a percentage,
  leaves the `<img>`'s ratio;
- a source that is not chosen sizes nothing, whatever it says.

**`sizes="auto"` is the image's laid-out width**, the width of its content
box in CSS pixels, in an `<img loading="lazy">` whose `sizes` is `auto` or
starts with `auto,`. WordPress 6.7 writes `sizes="auto, …"` on every lazy
image. A `<source>` with no `sizes` before such an image counts as `auto`
too. Such an image's source is chosen with the rest, and its candidate
once it is laid out, again whenever its width moves. Nothing is asked for
until then, neither the size the entries after `auto` give nor the
`src`.

HTML's UA sheet gives every image whose `sizes` starts with `auto`, lazy
or not, `contain: size !important` and `contain-intrinsic-size: 300px
150px`. It is laid out as though it had no image: at its attributes, its
style, or 300 by 150. So the candidate its
width picks cannot change that width, and no rule of the page can take the
containment back. A pick after layout that changes what the image draws
builds the boxes again for the size it now holds, which `object-fit:
none` draws. That second layout leaves every width as it was, so picking
stops there.

An image without `loading="lazy"` has no `auto`, and neither does a
`sizes` with a space before `auto` or with `auto` after another entry. In
those, `auto` is passed over for the entries after it. That is how Firefox
and WebKit read it, and how HTML says. Chrome 154 takes `auto` after a
space or after another entry, and `100vw` for the whole list in an image
that is not lazy. An image that is
`display: none` is not laid out, so `auto` is the width it last had, or is
passed over.

### Lazy images

An `<img loading="lazy">` in a document whose scripts run is asked for
through `onResource` once it comes near the viewport, as [HTML has
it](https://html.spec.whatwg.org/multipage/urls-and-fetching.html#lazy-loading-attributes),
and holds no `load`. Near is within 1,250 CSS pixels of what can be seen,
across and down, and of what each scroll container around it shows, which
is Chrome's figure on a fast connection, and within 4,000 until the
document's `load`, while where a box will end up is a guess. HTML leaves the
distance to the browser. Each case below was tried in Chrome, Firefox and
WebKit, and `<Html>` does what all three do unless the line says otherwise.

- **With scripts off, `loading` is ignored.** HTML says so: a server could
  otherwise read a reader's way down a page from what it was asked for and
  when. `<Html>` with no `scripts` and no `scripting` asks for every image
  as it always has.
- **A lazy image holds no `load`,** one in view included. `onLoaded` and the
  window's `load` can come before it. Asked for by an eager image as well, a
  URL holds `load` as any does.
- **A page reads what has come to nothing yet:** `complete` is false,
  `naturalWidth` is 0 and `currentSrc` is empty, as Chrome and Firefox have it
  (WebKit answers the URL), and `decode()` waits, as Chrome and WebKit have it
  (Firefox rejects). No read asks for the image, whatever it forces.
- **An image with no `width` and `height` has no size until it arrives,** so
  what is below it moves when it does. Off screen, or a pixel from the size
  it had, that waits for the reader to come near, for the scroll to end or
  for a read of the page's, which answers as though it had not waited.
- **`display: none` has no box, so it waits.** So does an image in no
  document at all, `new Image()` with `loading` set, and one clipped out of
  sight by a box that does not scroll, like `overflow: clip`. `visibility:
hidden` has a box, and is asked for.
- **`loading` set to anything but `lazy`** asks at once for what waited.
- **A URL the document has shows in a lazy image at any distance,** and the
  image hears its `load`. It is one request.
- **`loading` set after `src` in one task counts,** since an image is asked
  for at the end of the task that set its source.

`<iframe loading="lazy">` is not read: what a frame shows is the host's
(`renderEmbedded`).

### Image sets

A CSS `image-set()` (CSS Images 4, 2.4), or the `-webkit-image-set()` many
sites still write, is the one image it chooses wherever an image goes — a
background layer, a list marker, generated content, a border image, a
mask — and that one alone is asked for through `onResource`:

- **its options:** each a `url()`, a string that is one, or a gradient,
  with a resolution — `2x`, `2dppx`, `192dpi`, a calculation of them such
  as `calc(0.5x * 2)`, or `1x` where it has none — and a `type()`, in
  either order;
- **the type:** an option whose `type()` does not decode here is passed
  over, the types a `<source type>` takes — but the string as written, so
  one with a parameter, white space round it, or nothing in it is a type
  no browser has either;
- **the option:** of the rest, the least dense at or above the display's
  scale, else the densest, and of two at one density the first — the
  choice a [responsive image](#responsive-images) makes, and the one
  Chrome, Firefox and WebKit all make for an `image-set()`.

The resolution is the image's size: a `2x` image is half its pixels across
as a background at `background-size: auto`, as a list marker and as a
`content` image, and a border image's slices are its CSS pixels, twenty of
its pixels for a `10` at 2x, as all three engines slice one. A drawing is
the same, as Firefox and WebKit size one, where Chrome leaves an SVG at its
own size.

An `image-set()` with no option that decodes draws nothing, asks for
nothing and takes no room, and its declaration stands, and so does one
whose chosen option has no resolution at all, `0x` or a calculation that
comes to nothing or less; one that is no
`image-set()` at all — no options, a negative resolution or two of them,
one nested in another — drops the declaration, and what it would have
replaced stands, as in every browser. The choice is made as the style is
computed, at the element's scale, as a length is; and with a base its
strings resolve as its `url()`s do, against the sheet they are written in
([Base URLs](#base-urls)).

One part is not done: a gradient an `image-set()` chooses for a list
marker draws the `list-style-type`'s marker, as a gradient
`list-style-image` does, where a browser draws a small square of it.

### Request URL modifiers

A `url()` of a string takes request URL modifiers after it (CSS Values 5,
4.5.1.3) wherever an image goes — a background layer, an `image-set()`
option, a border image, a mask, a list marker:

- **`cross-origin(anonymous | use-credentials)`:** the image is asked for by
  CORS, as an `<img crossorigin>`'s is, and another origin's answer that
  does not let the document have it is no image;
- **`integrity(<string>)`:** the image's bytes are held to the metadata as
  a `<script integrity>`'s are (SRI), and one that is not what it says, or
  of another origin with no CORS, is no image;
- **`referrer-policy(<policy>)`:** the policy its `Referer` is made under,
  over its stylesheet's, its element's and its document's.

Each is said at most once, in any order, and they read back in that order.
An unquoted `url(` takes none, and a modifier that is none of these drops
the declaration.

Not yet: an `@import` and a `@font-face` `src` read no modifiers.

### Image orientation

A JPEG is drawn turned as its EXIF Orientation says, and is as large as it
is turned: `image-orientation: from-image`, the initial value. So is a PNG
whose `eXIf` chunk comes before its image data; one that comes after is
ignored, as a browser ignores it. Under
`image-orientation: none` (CSS Images 3, 5.3), which inherits, an image is
drawn as its file stores it and is as large as that, on its side for the
four orientations that turn it a quarter: an `<img>`, generated content, a
background, a list marker, a border image and a mask image.
An image of another origin that no CORS let through is the exception: it is
drawn turned whatever `image-orientation` says, as browsers draw it, since
how it is stored is no business of a page that may not read it.
Not yet: an
EXIF profile a PNG keeps as text, in a `zTXt` chunk, which is not read, so
such a PNG is as its pixels are either way; and on a backend whose images
hold no pixels this can read, macOS's among them, a PNG is not turned and
`none` draws a JPEG turned.

A JPEG whose EXIF gives a resolution in inches is as large as that
resolution makes it, where its PixelXDimension and PixelYDimension say the
same: at 144 dots an inch, a photograph is half its pixels across (HTML's
density-corrected natural size).
That is its `naturalWidth`, the size an `<img>`, generated content, a
background and a poster are laid out at, and what a `srcset` or
`image-set()` density divides.
Not yet: a canvas's `drawImage` still reads such an image's source
rectangle in its pixels, and a PNG's `eXIf` says no density.

### Encodings

`charset` says what the host decoded `source` from, and everything in a
document that turns on its encoding goes by it: `document.characterSet`, the
encoding of a form with no `accept-charset`, and the query of a URL a page's
script resolves, a link's among them, as URL's parser has it. A frame's
document is found the way a browser finds it, in its own bytes and then its
parent's encoding, and an external script with no charset of its own is in its
element's `charset` and then its document's.

A host that has a document's bytes finds its encoding with `sniffEncoding`,
which is HTML's sniffing algorithm: a byte order mark, then the label the
transport gave, then a `<meta>` in the first kilobyte, then the parent's
encoding, then what the bytes read best in, and windows-1252, as a browser
falls back.
A document that names nothing and has bytes past ASCII is decoded in every
legacy encoding a browser detects, and the text each comes to is scored for how
much it reads like a language that encoding is written in, as Firefox's
chardetng does: GBK, Big5, Shift_JIS, EUC-JP, EUC-KR, KOI8-U,
IBM866, ISO-8859-2, -5, -6, -7 and -8, windows-874 and windows-1250 to 1258.
windows-1252 wins every tie, so a page of English with a © in it stays there.
A page that names no encoding and is in UTF-8 is UTF-8 only where its first
byte past ASCII is past its first kilobyte, as every browser has it: one that
is not ASCII from the start is shown as windows-1252, which the standard asks
for, since a user agent should not detect UTF-8.
A local file is the exception, as in Chrome and Firefox: a `file:` document
that is valid UTF-8 is UTF-8 wherever its first byte past ASCII is, since a
page written by hand with no `<meta charset>` is nearly always UTF-8.
A host hands the document's URL to `sniffEncoding` or `sniffDocumentEncoding`
for this, as `HtmlNetwork.html` does.
A WPT test that writes a █ late in a page with no `<meta charset>` draws it.
The detection answers nothing where nothing reads better than windows-1252
does, so one stray character is never taken for Cyrillic.
Nor is ISO-2022-JP, which is ASCII to look at and which browsers no longer
detect.
`HtmlNetwork.html` does all of this and answers with the name it found.
The detection needs the codecs loaded, so a host that has a document's bytes
asks `sniffDocumentEncoding`, which loads them only for a page that names no
encoding and is not ASCII.
A host streaming a document asks it of its first kilobyte, and
`htmlTextDecoder` for a decoder that takes the rest a chunk at a time:

```tsx
const charset = await sniffDocumentEncoding(head, response.charset);
const decoder = await htmlTextDecoder(charset);
let source = decoder.decode(head, { stream: true });
```

**Every encoding of the WHATWG Encoding Standard is here, and they are not the
runtime's.** The decoders and encoders are the standard's, read off its own
indexes (`src/html/encoding-codecs.ts`, the tables in `encoding-tables.ts`,
written by `scripts/encoding-tables.mjs`). A runtime's would not do: no runtime
encodes anything but UTF-8, and Node's decoders are ICU's, whose `euc-kr` has no
UHC and whose `big5` has no HKSCS, so Korean and Hong Kong pages lost characters
through them. So bytes read the same on Node and on Bun. The tables are a
quarter of a megabyte and load only where a document is in a legacy encoding,
or with a page's scripts, whose `TextDecoder` is a `new TextDecoder('big5')`
away from them. An application that shows only UTF-8 and runs no scripts never
loads them.

A page's `TextDecoder` takes every label, with `fatal`, `ignoreBOM` and
`stream`, and refuses `replacement`, which is an encoding of documents alone. A
stylesheet's bytes are the exception to all this: `decodeStylesheet` still uses
the runtime's decoder, and falls to UTF-8 where it has no such encoding.

### Fonts

An `@font-face` is read, and its family is the document's to use:

```css
@font-face {
  font-family: Inter;
  src:
    url(inter.woff2) format('woff2'),
    url(inter.woff) format('woff');
  font-weight: 100 900;
  unicode-range: U+0000-00FF;
}
```

A source is asked for as `{ kind: 'font', url }`, and handed back as the
file's bytes, `{ kind: 'font', bytes }` — TrueType, OpenType, WOFF or WOFF2.
What decides whether one is asked for at all is the page, as it is in a
browser: a face loads when a computed style wants its family at its width,
weight and slant, the nearest face to them as CSS Fonts 4 matches one, and
when a character of the document falls in its `unicode-range`. A Google Fonts sheet
declares a family once per script and a self-hosted family often declares
every weight it has; a page that uses two weights of the Latin half asks for
two files. The sources are tried in order: one whose `format()` is not a
font a text engine reads (`embedded-opentype`, `svg`) is passed over, and so
is one the host declines, one whose bytes are not a font, and one the engine
reads and cannot set text in, below.

**A WOFF2 is a font on every backend.** It is what the web serves — most
pages name no other format — and not every text engine reads the container:
ntk does, and CoreText reads an sfnt and nothing else, so react-x11's
`loadFont` refuses a WOFF2 on macOS. A page's fonts were never
set there: nextjs.org was set in Arial, the family its fallback's `local()`
names, where a browser sets it in Geist. So a file is offered to the engine
as it was served, and a WOFF2 the engine turns down is offered again as the
font inside it — its tables out of their Brotli stream, and `glyf`, `loca`
and `hmtx` put back from the form the format stores them in (WOFF 2.0, 5) —
which every engine reads. Nothing asks which engine it is. What is rebuilt
is the font and not the file it was made from: the outlines are the same
points, packed again. A collection (`ttcf`) is not rebuilt, and neither is
anything on a runtime with no Brotli — node and Bun both have one — and
such a source is one that did not load.

Until a face has loaded its family is left out of the list, and the text is
set in the next family the author named, as `font-display: swap` has it.
When it arrives, the text that can be seen is set in it at the next frame,
and the rest a slice at a time, nearest first, once nothing is being scrolled
or typed, so a face never holds up what is under the pointer for text nobody
can see. A script that reads the layout finds all of it set.

**A family is no face for a character its `unicode-range` leaves out.** A
text engine knows a file and not its rule, and sets any character the file
has in the first family of the list that has it. So a run is handed to it in
pieces where its characters are in different families: `font-family: Swash,
Body` with `Swash` declared for `U+26` sets the ampersand of "This & That"
in it and the rest in `Body`, whatever else `Swash`'s file holds. A
combining mark, a joiner or another format character goes with the
character before it, and brings no family in by itself. A family is taken
out only for the characters its file has, so one served as subsets, each
file holding the characters of its own range, is laid out as it was. And a
list is measured by its first available font (CSS Fonts 4, 5.1), the first
family whose range holds the space: an `ex`, a `ch`, the strut and a
`normal` line height are that family's, and not an icon face's that leads
the list for a few characters. A `local()` face's range holds in the
lists its own family is named in: another list that names the system's
family itself is set in it whole.

A family left out of the list stays out for good where none of its faces
ever loads: a family the document declares is never looked up on
the system by the name the document gave it (CSS Fonts 4, 5.2), so
`font-family: Mine` with a declined `@font-face` is the document's default
and not whatever a text engine finds nearest to `Mine`.

**A `local()` is the system's family of that name.** It is a source like a
`url()`, tried in its place in `src`, and nothing is asked of the host for
it:

```css
@font-face {
  font-family: 'GeistSans Fallback'; /* next/font's stand-in for Geist */
  src: local('Arial');
  size-adjust: 106.28%;
}
h1 {
  font-family: GeistSans, 'GeistSans Fallback';
}
```

Until `GeistSans` arrives the list is `Arial`, and after it the private name
of the loaded face, then `Arial` — each `Arial` marked as the fallback's,
since its rule adjusts its size (below). CSS has `local()` name one face, by its
full name or its PostScript name; a font manager finds fonts by family, so
the name is matched as one, and counts as found only when the face that
comes back carries it — a guess at a name nobody has is not a match. The
usual spellings are a family's regular face, whose full name is the family's
(`local(Arial)`, `local("Times New Roman")`), and those are found. A face
named with its style (`local("Arial Bold")`, `local(Arial-BoldMT)`) mostly
is not, and the face falls to its next source, or its family out of the
list. What the list gets is the family, and the text engine picks the face
in it by the weight and slant of the text: bold text in the family above is
set in Arial Bold, where a browser emboldens the one face the rule named.

**A face is set at its rule's size and stands in lines of its rule's
height** (CSS Fonts 5, 4.11, 4.12). `size-adjust` scales the face's glyphs,
its advances and its metrics, so the text above is set at 106.28% of its
`font-size` while an `em` stays the font size; `ascent-override`,
`descent-override` and `line-gap-override` put a percentage of the size,
scaled by `size-adjust` too, in place of the face's own ascent, descent and
line gap, which is what a `line-height: normal` line is made of and what the
text stands on its line by. So a fallback tuned to take the room of the font
it stands in for takes that room, and a page does not move when the font
arrives. A face from a `url()` is registered under a name of its own, and
its text is known by it. A `local()` face is the system's family under the
system's name, which another list may name too, so the list carries the
face's private name after it — no engine has the name, and the layout takes
it out again — and `Arial, serif` written elsewhere is Arial as Arial is. A
line of text in faces of more than one rule's metrics, the face whose lines
are overridden beside another, stands on its line as the engine set it.

**A variable face is set at the weight its rule has for a style's.** The
weight a style asks for is a place on a variable font's `wght` axis, clamped
to the range the face's `@font-face` declares (CSS Fonts 4, 7.2):

```css
@font-face {
  font-family: Geist;
  src: url(geist.woff2);
  font-weight: 100 900; /* every weight the file has */
}
@font-face {
  font-family: Part;
  src: url(geist.woff2);
  font-weight: 400 500; /* text at 900 is set at 500, at 100 at 400 */
}
```

The rule is the document's, so the value is the component's to say, and it
hands it to the engine with each run whose list leads with such a face — a
run's `variations`, which both engines take. Left to itself an engine either
moves the axis to the style's weight, past a rule that declared less of it
(ntk), or does not move it at all: a face registered with CoreText is drawn
at its file's default, and every heading of a page set in a variable font
was the regular on macOS. A rule that declares one weight, or none, says
nothing about an axis, and its face is set as the engine sets it. A browser
also emboldens a face asked for a weight past its range — the 900 above —
and that is not done: the text is the 500. A form control's text is its
widget's, which is handed the family and the weight and no axis.

**And at the width.** `font-stretch` — a keyword or a percentage — is a
place on a variable font's `wdth` axis, clamped the same way to the range
the face's rule declares, and where it declares none (`auto`) to nothing but
the file's own range (CSS Fonts 4, 4.4):

```css
@font-face {
  font-family: Archivo;
  src: url(archivo.var.woff2);
  font-weight: 100 900;
  font-stretch: 62% 125%;
}
.display-x {
  font-family: Archivo;
  font-weight: 900;
  font-stretch: 62%; /* wght 900, wdth 62 */
}
```

No text engine knows a width, so this one is the component's whichever
engine draws: a run whose list leads with such a face carries it in its
`variations` beside the weight, wherever it is not the file's default — a
page whose variable fonts are only ever set at their normal width hands the
engine what it did before. bun.sh's headings, in Archivo at 62% and 75%,
were set at its normal width, half as wide again as a browser sets them,
and wrapped onto lines Chrome does not have. A `ch` is the advance of the
`0` at the text's width. The `font` shorthand takes a width as a keyword
(`condensed`), not a percentage, and sets it back to normal where it names
none.

**A family's faces of several widths are matched by the width first.** CSS
Fonts 4 (5.2) narrows a family's faces by width, then slant, then weight: at
or under normal width the nearest narrower face, then the nearest wider;
over it the other way round. A family that declares a condensed face beside
its regular sets text at 80% in the condensed one, whatever its weight, and
asks for that file only when there is such text. The font manager picks
among one name's faces by weight and slant alone, so the faces of each width
are registered under a name of their own, and each run is handed the list
with its width's name first. A family the system has is the engine's to
match, and neither engine matches by width: `font-family: "Helvetica Neue";
font-stretch: condensed` is set at the family's normal width.

Two `@font-face` values are read as the spec has them, as Firefox reads
them, where Chrome does not: a range with a keyword in it (`font-stretch:
condensed expanded`), which Chrome and Safari drop, and `font-stretch:
normal`, which Chrome reads as `auto`. `font-width`, the property's newer
name, is not read: of the three browsers only Safari does.

**A face the text engine cannot set costs its family, not the document.**
A variable font is drawn by cutting an instance out of it, and ntk, the
engine on X11 and Wayland, cuts one for the weight and the size a style asks
for with fontkit — which, as released, cuts none out of a WOFF or a WOFF2,
the containers a variable web font is served in. The throw came out of the
first text layout in the family at any weight but the file's default, and
the document was left blank: nextjs.org's blog, for the first bold word set
in Geist. So a face is asked for an instance once, before it is registered,
and one that refuses is turned down as one the engine cannot read is: a
WOFF2 is offered again as the font inside it, which is cut without trouble,
and anything else is a source that did not load — the next is tried, and
with none left the family stays out of the list, as a browser leaves out a
font it cannot use. That is said once a connection, in development, with the
engine's own reason. CoreText and DirectWrite move an axis themselves and
are not asked.

**A list that no face matches ends in the document's font.** A
`font-family` list an author wrote that does not end in a generic family
(`serif`, `monospace`, `system-ui` and the rest) has the document's own
family, the `fontFamily` prop, after it: where nothing the author named is
installed, the text is set in the user agent's default font (CSS Fonts 4,
5.1), as a browser sets it in its standard font — not in whatever the text
engine picks for a name it has never heard of, which under fontconfig is
its own default. A list that ends in a generic falls back through that, and
the UA sheet's own families, the palette's face a control is set in and
`monoFamily`, are the host's and stay as they are given.

**The generic `monospace` alone is set smaller, and the code face is that
generic.** A browser keeps two default sizes, its standard 16px and a
fixed-width 13px, and sets the generic `monospace` at the second where it is
the whole of a family list: why a `<pre>` is 13px, and why normalize.css
writes `monospace, monospace`, which is not the generic alone. A keyword size
is read from that family's row of the table (`large` is 16px, not 18), and a
size relative to a keyword's — an `em`, a percentage, `smaller` or `larger`
of one, all the way up to the root's `medium` — is scaled by 13/16 where the
family becomes the generic and back where it stops being it, whether the
element sets the size or inherits it: in a document left at `medium`, a
`<pre>` is 13px and a `<code>` in it in a family of its own 16px again. A
length is what it says in any family, and so is any size under one: a
`<pre>` in an article set at `font-size: 15px` or `1rem` is 15px or 16px,
and so is its code. That is Blink's rule, which WebKit shares; Gecko scales
only a size that comes of a keyword, and reads an `em` of one from the
keyword's row as well. Here `medium` is the `fontSize` prop, and the
fixed-width face is `monoFamily`: the UA sheet sets `<pre>`, `<code>`,
`<kbd>`, `<samp>`, `<tt>` and a `<textarea>` in it, and where the sheet
names it, it is the generic, as a browser's fixed-width font is, whatever
it is called — while an author's list is the generic only where it says
`monospace` and nothing more. A `<textarea>`'s size is the theme's, a
length, as Chrome's is a system font's. The sheet gives a `<pre>` nothing
more than HTML's rendering section does (15.3.3, 15.3.4): no padding, no
scroll and no size of its own, which no browser has either. With them, every
code block on joshwcomeau.com, which frames its own, was 20px taller than
Chrome's and its code a tenth smaller.

**A family is registered under a name nothing else has.** Fonts go to
react-x11's font manager, which is the application's, so the component
registers each family's faces under a private name (`loadFont`'s `family`)
and rewrites the document's `font-family` lists to it. A page's `Inter`
changes nothing that `Inter` means to the window around it, to another
document, or to a page that ships another file under that name — an icon
font called `Icons` on two sites is two sets of glyphs. Two documents that
declare a family the same way, the same files at the same weights, share one
registration, so the second is not asked for it at all. What is still the
application's is the font manager's fallback chain: a registered face can
supply a glyph that no other face has to text anywhere in the app, and
nothing is ever unregistered, which react-x11's `loadFont` documents.

**A page's `document.fonts` is these faces** (CSS Font Loading 3), where
`scripts` runs its scripts: each `@font-face` the document's sheets declare
is a face in the set, one object a face for as long as the sheets declare
it so, with its rule's descriptors and its status — `unloaded` until a style
or a script asks for it. `load(font, text)` matches a `font` shorthand
against them as a style is matched — the face nearest its weight, slant and
width in each of a family's unicode ranges, less those whose range holds
none of `text` — loads them as a style's wanting them would, and resolves
with them once they are in; `check()` says whether they are, and `ready`
waits for every face on its way. A loader such as FontFaceObserver polls
`load()` until it hands a face over, and gives up at its timeout:
facebook.com draws its login QR code only once Instagram Sans Condensed is
in, and an answer of no faces left the code blank.

**`new FontFace(family, source, descriptors)` goes through the same path.**
A `url()` source is asked for through `onResource`, a buffer is handed over,
and either is opened by the engine, WOFF2 rebuilt where it has to be, before
the face says it has loaded. `document.fonts.add` puts a face among the
document's, which styles the document again, as an `@font-face` in a sheet
would; `delete` and `clear` take it out, and only what a script put there. A
family or a descriptor that cannot be read is the `SyntaxError` `loaded`
rejects with, and a font the engine cannot read a `NetworkError`. A `style`,
a `weight` or a `stretch` set after a face is made is what it is matched by
from then on; any other descriptor set then reads back and changes nothing of
it.

## Scripts

```jsx
import { Html, useHtmlNetwork } from '@react-x11/components/html';

const net = useHtmlNetwork(url);
<box style={{ overflow: 'scroll', flexGrow: 1 }}>
  <Html
    source={source}
    baseUrl={url}
    onResource={net.onResource}
    scripts={{
      fetch: net.fetch,
      webSocket: net.webSocket,
      syncNetwork: net.syncNetwork,
      webTransport: net.webTransport,
    }}
  />
</box>;
```

`scripts` runs a document's scripts: classic scripts and modules, an import
map, `on…` attributes, timers, `fetch` and `XMLHttpRequest`, WHATWG
streams, WebSockets, WebTransport, the DOM, a canvas a script draws on — or
an `OffscreenCanvas`, in a worker as well — frames running in realms of
their own and dedicated workers on threads of their own, 64 at once a page,
the workers a worker starts among them. It is the engine the example
browser was built over — a `node:vm` context a document, a DOM inside it
over the tree drawn here, and only primitives crossing between the two —
and [the PRD](../prd-html-scripts.md) is its design. **Off unless it is
turned on**, and then nothing more than `true` is needed; every seam has a
default, and an object overrides any of them.

**What is fetched is still the application's.** `scripts` makes no request
of its own:

- a `<script src>`, and a module a script imports, is asked for through
  `onResource` as `kind: 'script'`, beside the document's images and sheets,
  answered with `{ kind: 'script', text }` or `{ kind: 'script', bytes,
charset }` — the `<script>` is the request's `element`, and the root
  element is a module's. A host that knows says where it came from: `url`,
  where a redirect took it, and `headers`, its response's. A module's request,
  a `crossorigin` script's and a `crossorigin` image's carry `cors`, the
  document's origin and whether it sends credentials, and `HtmlNetwork`
  answers those with an `Origin` of their own, kept apart in its cache, as
  `<Html>` keeps an `<img crossorigin>`'s image apart from an `<img>`'s of the
  same address.
  A module a module imports is asked for under its graph's fetch options: the
  root `<script>`'s `crossorigin`, `referrerpolicy` and nonce, or the
  `Referrer-Policy` a module's own response set, for what that module
  imports, and `referrer` names the importing module, whose URL, the base URL
  of an inline one, its `Referer` is made from.
  A classic script's `import()`, its `eval`'s and the functions it makes,
  resolves against the script's base URL and is fetched under its fetch
  options, its nonce among them, whenever it runs: an inline one's base is
  the document's as it was prepared, and one from a file is where its
  response landed, as a module is. An event handler's and a string
  timer's resolve against the document's base now, so a string timer's
  `import()` does not take the base or the nonce of the script that set it.
  A JSON or a text module — `import data from './a.json' with
{ type: 'json' }`, and `type: 'text'` (the Import Text proposal),
  statically or with `import()`, in a window or a worker — is asked for with
  `type: 'json'` or `'text'` as well, which `HtmlNetwork` asks for with the
  `Accept` a browser sends for one. A CSS module, `type: 'css'`, is the same,
  its value a constructed `CSSStyleSheet` of its rules, which a page adopts
  with `adoptedStyleSheets`; an `@import` in it is left out, as
  `replaceSync` leaves one out. A module is UTF-8 whatever its response
  names, a JSON module's response has to say it is JSON (`application/json`,
  `text/json`, or a type ending `+json`), a CSS module's `text/css`, where a
  text module's may say anything, and its default export is its value, made
  in the page's realm. A module two `<script>`s name is one module, run once,
  and what it threw is reported for each. A worker has no CSS modules: there
  `type: 'css'` is a `TypeError`, and nothing is asked for. A module worker
  hears what was posted to it, and a module shared worker its `connect`, once
  its graph has run, as a classic one hears them after its script: what sets
  `onconnect` is often a module the worker's script imports. A module
  worker's graph is fetched with the `credentials` its options name, its
  owner's cookies by default. A `SharedWorker` that names a shared worker
  already running with another `type`, `credentials`, `extendedLifetime` or
  `sameSiteCookies` connects to nothing and hears `error`, a task later.
  A dedicated or a shared worker starts workers of its own, each a thread
  of the page's process as the page's are, counted in the page's 64: what
  one posts and throws is told to the worker that started it, and it ends
  with that worker and stops with the page's document. A service worker
  has no `Worker`, as in browsers.
  Each is a module of its own beside the script at the same URL. Another
  type, `type: 'javascript'` among them, is a `TypeError`, and an attribute
  but `type` a `SyntaxError` in an `import` and a `TypeError` in an
  `import()`, as in a browser. **An import map** (`<script
type="importmap">`) names what a bare specifier, `react`, resolves to, by
  prefix and by scope, against the document's base URL. `import.meta.resolve`
  answers through it, and `HTMLScriptElement.supports('importmap')` is true.
  Its keys are URLs where they look like them, the later of two that come
  to one URL kept, and a key's prefix matches only a specifier that is a
  special URL, so `data:text/` names `data:text/` and nothing after it.
  A key mapped to nothing, or a prefix whose rest goes back above it, is a
  `TypeError`, and no scope gives way to the top-level imports past it.
  A second map, from the parser or a page's script, is merged into the first
  as HTML has it: a key the first has keeps the first's address, and a rule
  that would change what a module already resolved to is dropped. So an
  inline module's static imports count as resolved as it is prepared, ahead
  of a map after it. A map a script puts in applies at once, inline maps are
  held to `script-src` as any inline script is, one with a `src` is its
  element's `error`, and one that is not a JSON object is reported as a
  `SyntaxError` or a `TypeError`. A map's `integrity` is not read;
- **speculation rules** (`<script type="speculationrules">`, and the
  `Speculation-Rules` header of a top-level document) prefetch through
  `scripts.prefetch`, which `HtmlNetwork.prefetch` answers.
  `HTMLScriptElement.supports('speculationrules')` is true whether or not a
  host hands one in; with none, nothing is fetched.
  A list rule's URLs and the links a document rule matches (`href_matches`,
  `selector_matches`, `and`, `or`, `not`, through shadow trees) are each
  asked for once: at once where the rule's eagerness is `immediate`, and
  otherwise once the pointer is on a link to the URL, as Chromium has it.
  `eager` waits for the pointer to come over the link, `moderate` for it to
  rest there 200 ms, and `conservative` for a press; a press counts for
  each, whatever the page's `pointerdown` does with it.
  A rule that waits has the pointer's moves told to the page's realm, as a
  page that listens for them has.
  `prerender` rules are read and prerender nothing.
  Only an `https:` URL with no credentials in it is prefetched, a
  cross-site one only under a referrer policy that sends no more than an
  origin there, and none that `requires` an anonymous client IP across
  sites.
  The prefetch goes with `Sec-Purpose: prefetch` and
  `Sec-Speculation-Tags`, is kept whole for five minutes, and answers one
  navigation the document that asked starts: to its URL, or to one its
  response's `No-Vary-Search` makes the same, a navigation while it is on
  its way waiting for it where the rule's `expects_no_vary_search` says
  it will be.
  A response other than 2xx answers nothing.
  An external rule set is its element's `error`, and an inline one is held
  to `script-src`;
- a page's own requests — `fetch`, an asynchronous `XMLHttpRequest`, a frame's
  document, a worker's script — go through `scripts.fetch`, a request of any
  method and the response whatever its status, after the engine has held the
  page to what its origin and CORS let it read. **With none, they fail** as a
  request with no network does, a `TypeError` in the page. A body is
  handed over as `body`, text, where its bytes are UTF-8, and as `bytes`
  where they are not — an image a page uploads, a `Uint8Array` — with
  `body` empty, so a host sends `bytes ?? body`. A body that was a page's
  `ReadableStream` is marked `streamedBody`: it has no source to be sent
  again from (Fetch), so a host sends it once — a 421, which HTTP/2 retries
  on a new connection, is the page's answer, and a redirect but a 303 is a
  network error — and `HtmlNetwork` hands the runtime's `fetch` such a body
  as a stream, which Node's sends once where it sends bytes again. A page's
  `fetch` asks for its response as it arrives (`stream: true`), and a host
  that can answers with `chunks`, an async iterable of the body's bytes,
  and `body` empty: the page's promise then settles at the headers, and
  `res.body` reads each chunk as it comes — a model's reply, a stream of
  events. A host that answers whole is answered whole. The page aborting,
  or cancelling the body, calls the iterator's `return()`, and a body
  nothing will read — one CORS refuses, a `no-cors` answer on a page that
  is no secure context — is let go the same way; a secure page's `no-cors`
  answer is held for it a while, unread, since `caches` and a service
  worker can hand it on. `HtmlNetwork` answers so, and bounds only the
  wait for the headers, from when the request is sent: one that waits for
  a slot behind the six its host has on their way is not timed out while
  it waits. A page's request is asked for a hop at a time
  (`redirect: 'manual'`), since CORS, a preflight, its cookies and its
  `Origin` are all asked again at a redirect; a host that follows it all the
  same says `redirected`, and what it answers is held to where it landed, but
  the hops between have gone unasked.

**A page's `Request` and `Headers` are Fetch's, checked as it checks them.**
A `Headers` is a list of names and values in the order they were added,
each name as first given, so `getSetCookie()` hands back each `Set-Cookie`
and iteration is sorted, combined and live, as Web IDL iterates a pair
list. What a page hands one is converted as Web IDL converts a
`HeadersInit` (an object with an `@@iterator` is a sequence, any other a
record, asked for its keys once), and a value above U+00FF is a
`TypeError`. A request may not name `CONNECT`, `TRACE` or `TRACK`, neither
as its method nor in `X-HTTP-Method-Override` and its kin, which are left
out; `patch` stays `patch`, since only the six standard methods are
upper-cased. A `RequestInit` member out of its enumeration is a
`TypeError`, as is a `window` that is not null and `only-if-cached` outside
`same-origin`, and `fetch()` rejects with whatever the `Request` it makes
first would throw. A `Request`'s attributes are its prototype's and
read-only, its `referrer` reads `about:client` for the page, `''` for none
and the URL it was given where that is the page's origin. A request made
from another takes its body, and leaves it used, and a stream already read
or held by a reader is no body. A keepalive request's body counts against
64 KiB in flight, given back as its promise settles. On the wire a page's
`User-Agent` is its own, a GET or a HEAD of its own origin carries no
`Origin`, and a body of bytes goes with no `Content-Type` it did not set.

**A body is a byte stream, and `bodyUsed` is whether it has been read.**
A `Request`'s and a `Response`'s body is Fetch's: a stream, and the source
it was made of, where it was made of one. The stream is a readable byte
stream, so a BYOB reader can be had of any body, the network's included,
and it is made only when something asks for it, so `text()` of a response
pays for none. `bodyUsed` is true once the stream has been read from, piped
or cancelled, by a page or by a method, and a method rejects a body that
has been, or that a reader holds. A clone tees the stream, and the clone's
chunks are copies. A response to a `HEAD`, and one whose status has no body
(204, 205, 304), has a `body` of null. `textStream()` is the body decoded
as it arrives. A body is read without the page's globals, so a page that
puts `then` on `Object.prototype`, or a getter for `type` or `start`,
changes nothing a body does.

**A request says how it was made** (Fetch Metadata): `HtmlNetwork` sends
`Sec-Fetch-Site`, `Sec-Fetch-Mode`, `Sec-Fetch-Dest` and, for a navigation a
user's press or key is behind, `Sec-Fetch-User`, as a browser does, so a
server that refuses what its own pages would not have asked for answers this
as it answers one. They are worked out again at each hop of a redirect: a
request that left the site is `cross-site` from there on, and one redirected
to a URL that is not potentially trustworthy (an `http:` one, not this
machine) carries none. The site is a public suffix list's where the network's
jar has one, and the host's last two labels where not. A navigation says
who sent it through `navigate`'s `source` and `HtmlPopup.source`
(`HtmlNavigationSource`), and `HtmlNetwork.html(url, { source })` and
`document(url, …, { initiator, user })` take it: with none, it is the
browser's own, an address typed, `Sec-Fetch-Site: none`. A host whose own
`fetch` makes the requests is handed each one's `mode`, `destination` and
the URLs it came `through`, to send them itself. Through the runtime's
`fetch` under Node, `Sec-Fetch-Mode` is `cors` whatever the request is:
undici sets it from its own request's mode over the one it is handed
(nodejs/undici#1305), and a request handed `navigate` or `no-cors` as its
mode would change what undici does with it, not only what it says. A
transport handed in (`fetch`) sends what it is given. What is not sent: a
worklet's, a `<link rel=prefetch>`'s, a `<link rel=icon>`'s and a report's,
which are requests nothing here makes.

**A request's `Referer` is made under a referrer policy**, all eight of
them. A document's policy is the last `<meta name="referrer">` in its head
that says one, its old words (`never`, `always`, `default`,
`origin-when-crossorigin`) among them, and otherwise what its response said
in `Referrer-Policy` (`headers`); a frame's `about:blank` or `srcdoc`
document has its parent's, and is referred from its parent's address, a worker its script's response's, a blob URL's
worker its owner's, and a service worker its main script's. An `<img>`, a
`<script>`, a `<link>` and an `<iframe>` with `referrerpolicy` say their
own. A page's `fetch` takes the `referrer` and `referrerPolicy` it is
given, and its `Referer` is worked out again at each hop of a redirect,
from what the hop before came to, so one that went to another origin under
`origin-when-cross-origin` stays the origin when it comes home, and a
redirect's own `Referrer-Policy` holds from there on. A preflight carries
its request's. `onResource` is handed the policy as `referrerPolicy`, and
`HtmlNetwork` sends what it says. Where a document's scripts have moved its
address with `history.pushState` or `replaceState`, what it asks for after
is asked as of the address it has now (`client`), which the `Referer` is
made from, where the host was handed the one it was loaded at.
A worker's own script, a dedicated one's and a shared one's, is asked for
from its owner's address under its owner's policy, both as the owner had
them when it made the worker, and its `Referer` is worked out again at each
redirect the network follows (`FetchRequest.referrerPolicy`); a shared
worker's is the document's that made it, whatever connects to it after.
Not yet: a stylesheet's `url()`s are
asked for as the document's, where CSS has them the sheet's, a
top-level navigation carries a `Referer` only for a form's POST, under the
default policy, and what a worker's `importScripts` and a module worker's
graph import are asked for from the page's address under the default
policy, where HTML has them from the worker's and its importer's.

`useHtmlNetwork(url)` is all of them, from one line: `onResource`, a `fetch`,
a `webSocket` and a `webTransport` for the document at `url`, through `HtmlNetwork` — the runtime's `fetch`, an
HTTP cache, six requests a host at a time, `file:` only for a `file:` page, no
mixed content, and no cookies unless it is handed a jar — shared by every
document in the process (`defaultHtmlNetwork`), or one handed in. `new
HtmlNetwork(options)` takes its own User-Agent, cache size, a store for its
cache (`httpCache`), transport — a proxy, a test's answers — log and cookie
jar, and its `html(url)` fetches a document whole, decoded, for `source`.
Nothing about it is required: any `onResource` that answers `'script'` and
any `fetch` of the same shape will do. See [Cookies and
storage](#cookies-and-storage).

**HTTP/2 needs the optional peer `undici`** (`npm install undici`), before
Node 26, whose own `fetch` offers it. Node 24's and Bun's speak HTTP/1.1, so
a server that speaks HTTP/2 alone — WPT's `.h2.` tests, a gRPC-web endpoint
— answers nothing they can read, and a page cannot stream a request body to
one. With undici installed, `HtmlNetwork` sends each request over https
through undici's own `fetch` and an agent that offers `h2` as the connection
is made, which the server takes or not; plain http, and every request on
Bun, stay with the runtime's. `http2: false` turns it off, a host's own
`fetch` transport is never replaced, and nor is a `fetch` put on the global
after the network was loaded — an application's instrumentation, a test's
answers — which is asked as it always was. `threadTransport({ http2 })` does
the same on its thread, where it can load undici there. It takes undici
8.3.0 or later, and so Node 22.19 or later: before it undici's `fetch` over
HTTP/2 left a request with an empty body open, so an older undici is not
used, and the network stays on HTTP/1.1.

**`HtmlNetwork`'s cache is HTTP's** (RFC 9111, a private cache). A page's
images, stylesheets, fonts and scripts are used again while their server
says they are fresh — `max-age`, else `Expires`, else a tenth of the time
since `Last-Modified`, at most a week — and a stale one is asked about with
`If-None-Match` and `If-Modified-Since`, so a 304 costs no body. A
`no-store` response, one that varies by `*` or `Cookie`, and one with no
freshness and no validator are asked for each time. It is keyed by the site
of the document that asked, as browsers key theirs. It is the network's
memory, bounded by `cacheBytes`, and the store it is handed, which a later
network finds — `HtmlProfile`'s `httpCache` keeps it on disk, for every
process of a browser. `clear()` is a hard reload: nothing asked for before
it is used, and the next request for each goes with `Cache-Control:
no-cache`. A document is not kept, nor is a redirect a subresource
followed; where it led is, under its own URL. The `log` option says `cached`
for a response the cache answered and `revalidated` for a 304.

**A page's own `fetch` and `XMLHttpRequest` go through the same cache**, a
GET at a time, in the store the network was handed or, with none, a store
of its own in memory of `cacheBytes`. Any final status a server says is
fresh is kept, as RFC 9111 has it, and a 200, 204, 301, 404 or one of the
other heuristically cacheable statuses with a validator alone — any status
where the response says `public`. A redirect is kept as any response is, so
`only-if-cached` follows one it has. What a request with cookies was
answered is kept apart from what one without was. A `Pragma: no-cache` in a
response holds beside a `Cache-Control` that would keep it, but an
`immutable` one, as browsers read it. Its cache
mode is honoured as Fetch has it: `no-store` and `reload` ask past it and
send `Pragma` and `Cache-Control: no-cache`, `no-store` keeping nothing;
`no-cache` asks about what is kept with `Cache-Control: max-age=0`;
`force-cache` and `only-if-cached` take what is kept however stale, and
`only-if-cached` fails where nothing is. So does a request's own
`Cache-Control`: `no-cache`, `no-store`, `max-age`, `min-fresh`,
`max-stale`, and `only-if-cached`, a 504 where nothing is kept. A page that
sends `If-None-Match` or another conditional field itself is answered by
the server, untouched. A 304 to a request the cache made answers with what
was kept and the header fields the 304 brought, and a POST, a PUT, a DELETE
or any unsafe method that worked makes what was kept of its URL, and of the
URLs its `Location` and `Content-Location` name on its origin, stale.
Not read: partial content (a range is asked for each time),
`stale-while-revalidate` (a stale response is asked about before it is
used), `No-Vary-Search`, and a POST's answer as the content of the URL its
`Content-Location` names. One response is kept a URL, so a response that
varies takes the place of the variant kept before it.

**A body the network holds whole has a limit, `resourceBytes`** (256 MB by
default): a script, a stylesheet, an image, a font, or a page's request for
all of a response at once. Past it the request fails with
`ERR_FILE_TOO_BIG`, and no part of the body is handed on, so a `<script>`
hears `error` rather than parsing what came and throwing at its last line. A
body a page reads as it arrives is handed on as it comes and has no limit,
since a stream of events goes on for as long as the server sends it.

**`observe(listener)` tells of each request as it goes**, for a
developer's tools to draw a network log from (`HtmlNetworkActivity`): a
document, a resource a document asked for and a page's own fetch, each by an
`id` from `request` — what it is for, its method, header fields and body —
through `sent`, once the network's pacing let it go, `response`, with its
status and header fields and `cache: 'memory' | 'disk'` where a cache
answered it with nothing sent, each `data` chunk of its body as it arrives,
to `end` or `failed`. It answers what stops it. With no observer nothing is
told or kept, and a body is handed over as it arrives and kept by none of
this. The header fields are those known as it was asked for: what the
network adds on the wire, a cookie, is not among them. The example
browser's Network panel is the worked example
([developer tools](../prd-browser-devtools.md)).

**`threadTransport()` makes the requests on a thread of its own.** A
response's body comes off its socket on the thread that asked for it, a
read at a time, and in an application that is the thread a page lays itself
out, paints and runs its scripts on: under a page that keeps it busy, each
read waits for a turn and the server is held to the socket's buffer. Handed
to `new HtmlNetwork({ fetch: threadTransport() })`, the runtime's `fetch`
runs on a worker, as the network would make it on this thread — its
`connectTimeout`, a page's stream sent once, a redirect as it came where the
network follows them itself — and the head and then the body come back, the
thread reading at most 4 MB ahead of what has been read. A playground's
frame on joshwcomeau.com waits for Babel's 2.3 MB before it says it is
ready, which came in 2.5 s on the page's thread and 0.27 s on the worker's,
and the frame showed in 2.5 to 4.6 s where it had taken 11 to 15. It is not
the default: a thread is the process's, and a test that stands in for
`globalThis.fetch` does not reach one. The thread is made at the first
request and keeps the process alive only while one is on its way. The
example browser uses it.

**Where the page is shown is read from where it is.** Its viewport —
`innerWidth`, `scrollY`, `scrollTo`, its `scroll` events — is the scroll pane around the `<Html>`, the host's, and its zoom is core's
`scale` between the two, so an `<Html>` in a `<box scale={1.25}>` is a page
at 125%. Its scripts run once the document has first been laid out, since a
page measures what it reads. The pane resized is the page's: its window's
`resize` and its `visualViewport`'s, then a `change` at each
`MediaQueryList` a listener hears whose answer moved, then the animation
frame callbacks, in one frame, as HTML's "update the rendering" orders
them; a `scroll` told while a frame is coming is that frame's, after its
`resize` and before its `change`. A frame's document is the same with its
frame's box for a pane (see [Embedded content](#embedded-content)).

**What leaves the document is handed back**, and goes nowhere by default,
since this component navigates nowhere by itself:

| Seam             | Default                   | What it is                                                                                                                                                                          |
| ---------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch`          | none: every request fails | A page's requests, as above.                                                                                                                                                        |
| `load`           | through `onResource`      | A script's source by URL, and a JSON, a text or a CSS module's with its `type`, for a host that keeps scripts apart from its other resources.                                       |
| `navigate`       | nothing                   | An address of another document assigned to `location`, `location.replace` (`'replace'`), or a window with no opener (`'tab'`). See [Windows](#windows).                             |
| `popups`         | none                      | What a page's `window.open` reaches. See [Windows](#windows).                                                                                                                       |
| `headers`        | none                      | The headers of the response the document came in, for what it says of itself: its `sandbox`, its `Cross-Origin-Opener-Policy`.                                                      |
| `redirects`      | none                      | The responses that redirected it here, each `{ url, headers }`, whose policies count as much.                                                                                       |
| `sentBy`         | none                      | The document that sent the window to this one, as `navigate` was handed it: a text directive scrolls only behind its user's activation. See [Text fragments](#text-fragments).      |
| `popup`          | none                      | The window this document is shown in, where a page opened it.                                                                                                                       |
| `close`          | nothing                   | A page closed the tab it is in, with `window.close()`.                                                                                                                              |
| `reload`         | nothing                   | `location.reload()`.                                                                                                                                                                |
| `go`             | nothing                   | `history.go`, `back` and `forward` past the page's own entries; with a `session`, to another document's entry `delta` from the current one, which `session.go(delta)` names.        |
| `session`        | none                      | The `HtmlSessionHistory` the document is shown in: one history across the documents the host shows in one place. See below.                                                         |
| `promptToUnload` | leave                     | A page being left asked to be confirmed — its `beforeunload` canceled or given a `returnValue`, after the user pressed or typed in it: whether to leave it.                         |
| `title`          | nothing                   | `document.title` was set.                                                                                                                                                           |
| `log`            | nowhere                   | The page's console, and what the engine says went wrong: an uncaught error, a script that did not load.                                                                             |
| `timeout`        | 2000                      | Milliseconds a script's own code may run in a task — a script, a listener, a timer — the host's time in what it asks of the document not counted. See below.                        |
| `onTimeout`      | nothing                   | One was.                                                                                                                                                                            |
| `userAgent`      | `HTML_USER_AGENT`         | `navigator.userAgent`: what `HtmlNetwork` sends. `navigator.platform` is the one it names, in Chrome's words: `MacIntel`, `Win32`, or `Linux x86_64` where it names neither.        |
| `language`       | the runtime's locale      | `navigator.language`.                                                                                                                                                               |
| `canPlayType`    | none: `''` for every type | What a media element's `canPlayType` answers: whether what plays the page's `<video>` plays a MIME type. `canPlayMedia` answers for the platform's player.                          |
| `frames`         | true                      | Load a frame's document, draw it over its box and run it in a realm linked to the page's. Off, a frame is an empty box.                                                             |
| `workers`        | true                      | Dedicated and shared workers, each a thread; a `SharedWorker` is one for a script and a name, connected to by a port each. Off, both throw `NotSupportedError`.                     |
| `serviceWorkers` | false                     | `navigator.serviceWorker` on a secure page: an `HtmlServiceWorkers`, the one its `HtmlNetwork` was made with, or `true` for one of its own. A worker answers `fetch`. See below.    |
| `webSocket`      | none: every socket fails  | A page's `WebSocket`s: each one's opening handshake, its messages and how it closed (`HtmlWebSocket`). `HtmlNetwork.webSockets(page)` is one. See below.                            |
| `syncNetwork`    | none: asynchronous only   | What a page's synchronous `XMLHttpRequest`s are made through, on a thread of its own (`HtmlSyncNetwork`). `HtmlNetwork.syncNetwork()` is one. See below.                            |
| `webTransport`   | none: every session fails | A page's `WebTransport` sessions: each one's connection, its datagrams and its streams' bytes (`HtmlWebTransport`). `HtmlNetwork.webTransport` is one. See below.                   |
| `webRTC`         | none: no stack            | What a page's `RTCPeerConnection`s are carried over (`HtmlWebRTC`). `HtmlNetwork.webRTC` is one, over the optional peer `werift`. See below.                                        |
| `mediaDevices`   | none: no devices          | The cameras, microphones and screens a page's `navigator.mediaDevices` lists and opens (`HtmlMediaDevices`). `coreMediaDevices(app)` is one. See below.                             |
| `clipboard`      | none: reaches none        | The clipboard a page's `copy`, `cut`, `paste` and `navigator.clipboard` reach (`HtmlClipboard`). `useHtmlClipboard()` is the machine's. See below.                                  |
| `notifications`  | none: reaches none        | What a page's `Notification`s reach (`HtmlNotifications`). `useHtmlNotifications()` is the desktop's. See below.                                                                    |
| `wakeLock`       | none: refused             | What keeps the screen on while a page holds a `navigator.wakeLock` sentinel (`HtmlWakeLock`). `useHtmlWakeLock()` is core's `keepAwake`. See below.                                 |
| `devices`        | none: a machine with none | What a page's small navigator interfaces ask of the machine (`HtmlDevices`): a screen's posture, the battery, the keyboard's layout, a share target.                                |
| `permissions`    | none: nothing is granted  | What a page has been allowed (`HtmlPermissions`): what `navigator.permissions` and `Notification.permission` answer, and what guards a read of the clipboard. See below.            |
| `visibility`     | none: always shown        | Whether the page's window is hidden (`HtmlVisibility`): what `document.visibilityState` answers, and a view transition under way is skipped as it is hidden.                        |
| `webgl`          | none: draws nothing       | What a page's WebGL contexts draw through (`HtmlWebGL`). `await gpuWebGL()` is one, on the GPU through x11-dri. See below.                                                          |
| `webgpu`         | none: no `navigator.gpu`  | What a page's `navigator.gpu` runs on: an object shaped like WebGPU's `GPU` (`HtmlWebGPU`). `await dawnWebGPU()` is one, Dawn's own `webgpu` package. See below.                    |
| `preludes`       | none                      | Scripts run in each new document's realm before any of its own, at its global scope, in order — `Page.addScriptToEvaluateOnNewDocument`'s. A top-level document's, not its frames'. |
| `cookies`        | none: no cookies          | What `document.cookie`, `navigator.cookieEnabled` and `cookieStore` read and write (`HtmlDocumentCookies`): a `CookieJar`, the one the network sends with. See below.               |
| `storage`        | memory, per process       | Where `localStorage`, `sessionStorage`, IndexedDB and `caches` are kept (`HtmlStorage`). `HtmlProfile`'s keeps them on disk, shared by every process that opens it. See below.      |
| `viewport`       | the pane around `<Html>`  | Where the page is shown, in CSS pixels.                                                                                                                                             |
| `scrollTo`       | the pane around `<Html>`  | `window.scrollTo`, in CSS pixels.                                                                                                                                                   |
| `reserved`       | none                      | Whether a key is the host's own chord, which no listener of the page's may cancel.                                                                                                  |

**A script's time is its own code's.** `timeout` is how long a task — a
script, a listener, a timer, and the microtasks it queues — may run the
page's code. What `<Html>` does for it is not counted: the style a
`getComputedStyle` forces and the layout an `offsetWidth` asks for, which
on a heavy document take seconds of their own. A task past its time is
thrown a `TimeoutError` (a `DOMException`) by the next thing it asks of the
document, and by everything it asks after that; one that asks nothing is
stopped outright at five times its time, by the runtime's watchdog, which
counts everything. `onTimeout` is told once a task either way, and the
page's next task runs. Nothing is begun in the last stretch before that
ceiling, as long as `timeout`, so a forced layout is not cut half way
through, and one cut anyway has the document styled and laid out again from
nothing.

**A page's stacks are its own frames.** An error's `stack` says where the
page's scripts were, and nothing of `<Html>`'s or of the host's, as a browser
shows none of its own. A page may set `Error.prepareStackTrace`, by assignment
or with `Object.defineProperty`, as V8 lets a page in Chrome, and its formatter
is handed call sites for those frames alone: of the page's own realm, answering
what V8's do, with `getThis()` and `getFunction()` `undefined`, as V8 answers
for strict code. An `Error.captureStackTrace` is formatted by it too. Three
things differ from Chrome:

- reading `Error.prepareStackTrace` gives a function of `<Html>`'s, where the
  page set none, and a wrapper of the page's formatter where it did, since the
  runtime reads it as a page does and must never be handed the page's own.
  Assigned or defined, the wrapper is the formatter again, so a formatter read
  and put back is the one there was;
- `delete Error.prepareStackTrace` deletes nothing, and throws in strict code;
- a stack first read while another is being formatted — inside a page's
  formatter, or a getter on an error's `message` — is the runtime's own format,
  with the host's frames in it, as no formatter is asked for one then.

**`EventSource` is built on the page's own requests**, so a stream is held to
CORS and to the document's network as a `fetch` is, and it connects again after
`retry` with `Last-Event-ID`. What it sends of its own, `Cache-Control: no-cache`
and `Last-Event-ID`, asks no preflight, and one another origin's CORS turns down
is over, where a connection lost is made again. `CompressionStream` and `DecompressionStream` run
on the runtime's zlib, a chunk at a time, for `gzip`, `deflate`, `deflate-raw`
and `brotli`.

**`BroadcastChannel` and `navigator.locks` reach as far as a tab's process**: the
page, its frames and their workers, whose channels and locks the page process
holds, each keyed by its realm's origin, so an opaque origin's reach only
themselves.
Each tab is a process of its own, so a channel does not cross to another tab and
a lock excludes nothing there.
A worker that has called `close()` is no longer eligible for messaging: what its
channels post goes nowhere, and they hear nothing.

**`Math.sumPrecise` is the realm's where the runtime has none**, in a page, a
frame's realm and a worker, and a runtime's own is left alone: Node has none yet
and Bun has its own. It is the exact sum, rounded once, so a sum that overflows
on the way and comes back is still a number. What a page sets on `Math`, `Number`
or `BigInt` afterwards does not change its answer. pdf.js's worker adds up the
tables of each font it rebuilds with it.

**`Uint8Array`'s base64 and hex are the realm's where the runtime has none**
(`fromBase64`, `fromHex`, `toBase64`, `toHex`, `setFromBase64`, `setFromHex`),
in a page, a frame's realm and a worker, as `Math.sumPrecise` is: Node 24 has none
and Bun has its own.
Each step is the proposal's in its order, so a page's options object is read and
refused where a browser's is, and `setFromBase64` writes what it decoded before
the error it throws.

**`URLPattern` is the runtime's, asked across the bridge**, in a page, a frame's
realm and every kind of worker. Node and Bun both have one, and where the runtime
has none, a page has no `URLPattern` either. A pattern crosses as what it was made
of, and the host keeps the 256 it was last asked about. A page reads its parts,
`hasRegExpGroups`, `test()` and `exec()` from its own realm's objects, and the
`TypeError` a bad pattern throws is its own realm's too. The tentative
`URLPattern.compareComponent` and `generate()` are not there, since neither
runtime has them.

**A page's streams are the standard's** (WHATWG Streams): readable
streams of chunks and of bytes, a reader that brings its own buffer
(`getReader({ mode: 'byob' })`, `read(view, { min })`), the controllers'
`byobRequest`, `tee()` of either kind, `pipeTo()` with its signal and its
three `prevent…` options, writable streams that hold a writer back while
their queue is past its high-water mark (`writer.ready`,
`desiredSize`), transform streams with `cancel`, and the two queuing
strategies. Every algorithm is the standard's, run in the page's realm
(`src/html/scripts/streams.ts`), and WPT's `streams/` tests pass but the
tentative `owning` type's.

**`XMLHttpRequest`, `FormData` and `ProgressEvent` are shaped as Web IDL
has them**: their constants on the interface and its prototype, neither
writable; `readyState`, `status`, `withCredentials`, `upload` and the rest
accessors on the prototype that throw on what is no instance; every
operation enumerable, throwing on what it is called on where that is no
instance and on too few arguments; `FormData`'s `@@iterator` its `entries`.
A worker's has no `responseXML`. WPT's `xhr/idlharness` passes whole, in a
window and in both workers. `withCredentials` throws `InvalidStateError`
once `send()` has begun.

**An `XMLHttpRequest`'s `blob` is typed by its final MIME type** (XHR
3.6.8): what `overrideMimeType` was given, parsed and written out as MIME
Sniffing has it, or `application/octet-stream` where it parses as none; else
the response's `Content-Type`, the last of its values that parses; else
`text/xml`. The type keeps the case its parameters were written in, which a
`Blob` made by a page's script lowercases.

**A synchronous `XMLHttpRequest` is the one request `scripts.fetch` cannot
make.** A page shares its thread with its network, and a request needs that
thread back, which a page waiting in `send()` will not give it. So
`scripts.syncNetwork` is a network on a thread of its own, made again there from
what `HtmlNetwork.syncNetwork()` says of itself, and the page's thread sleeps on
a shared word until it answers. It is the same `HtmlNetwork.request` as any
other, and the same walk of a request's hops, so CORS, a preflight and what a
page's `Origin` says are asked at every redirect, as for any request. The jar
goes over with each hop and comes back with what became of it, so a `Set-Cookie`
on the way is the page's by the time `send()` returns. With no
`syncNetwork` a page has only asynchronous ones, and `open` with `async` false
throws `InvalidAccessError`, as it always did; `useHtmlNetwork` hands one. On
Node and on Bun alike.

- **Nothing runs while it waits**: no timer, no paint, no input, in this process.
  That is what a synchronous request has always meant, and so a server in the
  same process as the page cannot answer one until it fails.
- **It has a bound.** A task may last five times `scripts.timeout`, 10 seconds by
  default, whatever it is waiting on, and the wait stops short of that, at 7.5
  seconds of the task by default: a request that takes too long is a `TimeoutError`
  from `send()`, and the page goes on. The time asleep is not counted as the page's
  own.
- **A network with a `fetch` transport of the host's has none**, since a function
  cannot cross a thread. `syncNetwork()` answers null.
- **A service worker does not hear it.** Its registry is on the thread that is
  asleep, and its own requests come back to that thread, so a controlled page's
  synchronous request goes straight to the network.
- **It keeps nothing**: the thread's network has no HTTP cache, and hears nothing
  of what the page's has kept.

A web worker needs none of this and no seam: it is the thread that sleeps, and
the page's network, awake, answers it through `scripts.fetch` as it answers an
`importScripts`, service worker and cache and all. Its `timeout` holds, as a
window's is refused with `InvalidAccessError`, as is a `responseType`.

**A page's WebSockets are the host's to carry** (WHATWG WebSockets). The
page has the whole API — `WebSocket` with `url`, `readyState` and its four
constants, `bufferedAmount`, `protocol`, `extensions`, `binaryType`
(`'blob'` or `'arraybuffer'`), `send()` of a string, a `Blob`, an
`ArrayBuffer` or a view, `close(code, reason)` and the `open`, `message`,
`error` and `close` events; and `CloseEvent`, with `wasClean`, `code` and
`reason` — in a window and in its workers, secure or not. The constructor
checks what the standard has it check, each a `SyntaxError`: a URL that
does not parse against the document's base, a scheme but `ws:`, `wss:`,
`http:` and `https:` (the last two made `ws:` and `wss:`), a fragment, and
protocols that are no tokens or that repeat, whatever their case; an
option bag, `{ protocols }`, is taken as WPT has it, and its
`targetAddressSpace` (Local Network Access) is `loopback`, `local` or
`public`, anything else a `TypeError`, and `HtmlNetwork` fails the
connection where the host resolves into another space. `close()` takes 1000
or 3000 to 4999 (`InvalidAccessError` for anything else) and a reason of at
most 123 bytes (`SyntaxError`); `send()` before the socket is open throws
`InvalidStateError`, and once it is closing only counts what it was given
in `bufferedAmount`. `WebSocketStream` (the WebSocketStream explainer,
tentative) is a socket over the same seam whose `opened` gives a readable
of its messages — a string for text, a `Uint8Array` for bytes — and a
writable that sends a string or a `BufferSource` and is done when the
seam has let it go; `closed` gives the code and reason of a clean close
and rejects with a `WebSocketError` for any other, a write still unsent at
the close making it unclean. `close({ closeCode, reason })`, an abort of
the writable or a cancel of the readable with a `WebSocketError` close with
its code, and an `AbortSignal` in the options fails the handshake with its
reason. `WebSocketError` is a `DOMException` with a `closeCode` and a
`reason`, checked as `close()` checks them. What it does not do yet is
hold back what the server sends while nothing reads. What carries a socket is `scripts.webSocket`, an
`HtmlWebSocket`: handed the URL, the origin of the document or worker that
opened it and the protocols it offers, it tells the socket's `open`, each
message, a `closed` with the close frame's code and reason, or `failed`,
which the page hears as `error` and a `close` of 1006, as every failure
looks alike to a script. `bufferedAmount` comes down as the seam says its
bytes went (`bufferedAmount()`), a task after a send at the soonest. **With
none, every socket fails** as one a browser with no network opens. Before
the seam is asked, a socket is refused, and failed, where its port is one
a browser does not connect to, where it is a secure page's `ws:` endpoint
on another machine (Mixed Content, as WPT's `mixed-content.https.any.js`
has it; Chrome and Firefox throw a `SecurityError` from the constructor
instead), and where the document's `connect-src` does not allow it — the
same policy a WebTransport session is held to, below. A worker's sockets
go through the page's seam, across its thread, as its sessions do.

`HtmlNetwork.webSockets(page)` is a real one for the document at `page`,
over the runtime's own `WebSocket` — Node's from 22, Bun's — whose
constructor takes `{ protocols, headers }` in both: each opening handshake
carries the `Origin` of the document or worker that opened it, the
network's `User-Agent` and language, and the jar's cookies for the URL, as
a request whose site for cookies is `page`'s. Where the runtime says what
the handshake was answered with — Node's from 24, through undici's
`undici:websocket:open` diagnostics channel — its `Set-Cookie` is kept in
the jar before the page hears `open`; Bun's says nothing of it. Node 20 has
no `WebSocket`, and there every socket fails as with no network.
A URL's user name and password go as the handshake's Basic `Authorization`,
percent-decoded as a subresource's are, and the runtime is handed the URL
without them; nothing keeps them for a later socket.
**A `wss:` socket goes over HTTP/2 where the optional peer `undici` is
installed**, 8.11.2 or later, through its own `WebSocket`: an extended
CONNECT (RFC 8441) where the server says it takes one, and HTTP/1.1 where it
does not, so a server that speaks HTTP/2 alone — WPT's h2 port — is
reached, where the runtime's `WebSocket`, which offers HTTP/1.1 alone,
failed every socket to it.
Each socket has a connection of its own, as one over HTTP/1.1 has, and not
the page's, so what it sends shares no flow-control window with the page's
requests.
Node says once a process that this is experimental, an `ExperimentalWarning`
of undici's.
`http2: false` keeps sockets to the runtime's, and so does a `WebSocket` put
on the global in its place.
One opening handshake to a host and port goes at a time, as RFC 6455 has it,
each waiting for the one before to be answered or to fail, or for 30 seconds.
`webSocket: false` opens none. `test/fake-socket.ts` is a seam a test
answers by hand, and `test/ws-server.ts` a server of RFC 6455's to point
the real one at.

**A page has the Web Cryptography API, and its keys are out of its reach**
(`Crypto`, `SubtleCrypto`, `CryptoKey`). `crypto.subtle` is the runtime's own,
behind this realm's conversions and errors, so what a page can use is what its
runtime has: SHA-1 to SHA-512, HMAC, AES-CBC, CTR, GCM and KW, PBKDF2, HKDF,
ECDSA, ECDH, the RSA schemes, Ed25519 and X25519 everywhere, and where the
runtime has them SHA-3, AES-OCB, ChaCha20-Poly1305, KMAC, Argon2, Ed448, X448,
ML-DSA and ML-KEM, with `getPublicKey`, the encapsulation methods and
`SubtleCrypto.supports`. It needs no seam and no network, and a document with
scripts off has none of it.

`subtle`, `SubtleCrypto`, `CryptoKey` and `randomUUID` are a secure context's
alone, and absent elsewhere: `https:`, `file:` and this machine are secure, and
**a document with no `baseUrl`, which is `about:blank`, is not**, as in Chromium
and Firefox, so one that wants `crypto.subtle` names an address.

A `CryptoKey` crosses `postMessage`, `structuredClone`, `history.state` and
IndexedDB, into frames and every kind of worker. A key's bytes stay on the
host's side of the bridge: a page holds a sealed string it can neither read nor
change. An `HtmlProfile` keeps what opens them, so a key kept in IndexedDB works
after a restart. An `HtmlIndexedDB` of an application's own answers `keySecret()`
to do the same; with none, a key in it lasts as long as the process.
docs/prd-webcrypto.md has the design.

**A page's WebTransport is the host's to carry** (W3C WebTransport). The
page has the whole API — `WebTransport` with `ready`, `closed`, `draining`,
`close({ closeCode, reason })`, `protocol`, `reliability`,
`congestionControl`, `responseHeaders`, `getStats()`,
`exportKeyingMaterial()` and `createSendGroup()`; its
`datagrams`, readable as chunks or into a reader's own buffer
(`datagramsReadableType: 'bytes'`), each `createWritable()` a writer with
its `sendOrder` and `sendGroup`, the four age and buffer limits;
`createBidirectionalStream()`, `createUnidirectionalStream()` and the
incoming streams, each a `WebTransportSendStream` or a
`WebTransportReceiveStream` with `getStats()`, a send stream's
`getWriter()` a `WebTransportWriter`; and `WebTransportError` — in a
secure context, as Web IDL's `[SecureContext]` has it, in the window and
in its dedicated, shared and service workers. A worker's sessions go
through the page's seam too: its thread has no seam of its own, so what it
asks crosses to the page process as messages, as its `fetch` does, and
what becomes of each session and stream comes back the same way. What carries a session is
`scripts.webTransport`, an `HtmlWebTransport`: handed what the page asked
to open — the URL, the page's origin, its protocols, its headers, its
certificate hashes — and the events to tell what becomes of the session,
it answers a session whose streams are written to, read from, reset and
stopped with the page's application codes. **With none, every session
fails** as one a browser with no network opens: `ready` rejects with a
`WebTransportError`, a task later. A port a browser does not connect to
(Fetch's bad ports, `0` among them) is refused before the seam is asked.

`HtmlNetwork.webTransport` is a real one, over
[quico](https://github.com/colocohen/quico): QUIC, TLS 1.3, HTTP/3 and
WebTransport over HTTP/3 in JavaScript, on the runtime's own `node:dgram`
and `node:crypto`, so the same on Node and Bun. It is an **optional peer**,
not installed for anyone — an app that wants a page's sessions installs it
(`npm install quico`) — and loaded the first time a page opens one; without
it, a session fails as with no network. A server's certificate is verified
against the runtime's own roots and `NODE_EXTRA_CA_CERTS`, the ones its
`fetch` trusts, or the `ca` handed to `new HtmlNetwork({ webTransport: { ca
} })`, or pinned by the page's `serverCertificateHashes` (a certificate good
for 14 days at most, as the spec has it); `webTransport: false` opens none.
Each session is a connection of its own.

`responseHeaders` is null until `ready`, then the server's answer to the
CONNECT as an immutable `Headers`, whose `set`, `append` and `delete`
throw: without `wt-protocol`, which is negotiation and whose outcome is
`protocol`, and without `Set-Cookie` and `Set-Cookie2`, Fetch's forbidden
response header names. The host takes those out (`transports.ts`), so a
cookie never reaches the page's realm. The seam hands the headers over as
they came, in its `ready` information.

`exportKeyingMaterial(label, context, length)` is the session's own TLS
exporter, as WebTransport over HTTP/3 defines it: the label and the context
are `BufferSource`s of at most 255 bytes, the length 1 to 4096, all three
required and checked by Web IDL's and the spec's rules in the page's realm
before anything crosses. It may be called while the session is being
established, and waits for it; it rejects with an `InvalidStateError` once
the session is closed or failed, and so does a call still waiting when it
ends. The seam's session has an optional `exportKeyingMaterial`, which
quico answers. A seam without one, written before it, makes a page's call
reject with `NotSupportedError`.

**A session is held to the document's Content Security Policy**: its
`connect-src`, or its `default-src` where it names none (CSP 3), in every
policy a `<meta http-equiv="Content-Security-Policy">` brought — the
parser's in the head, and a script's as it goes into the head, kept once
it is met as a browser keeps it, and in those its response's headers carry
(`scripts.headers`). One the policy does not allow is refused before the
seam is asked, as a bad port is, and said so on the console. The rest of
what a policy says is in "Content Security Policy" below.

A host with a network of its own answers the seam itself — a QUIC stack of
its own, a proxy, a test's server — and `test/fake-transport.ts` is one
that opens no connection at all. `HtmlWebTransport`, the request, the
session, the stream and their events are exported for it.

**A page's WebRTC is the host's to carry** (WebRTC 1.0,
docs/prd-webrtc.md). The page has `RTCPeerConnection` with its
offer/answer state and its operations chain, `RTCSessionDescription`,
`RTCIceCandidate`, the transceivers, senders and receivers with their
parameters, the ICE and DTLS transports with their states, data channels
— their states and messages, strings, `ArrayBuffer`s and `Blob`s, sent up
to 16 MiB ahead, as Chrome queues them, and past that refused with an
`OperationError`; an empty message; a close that sends what was queued
before it, and a lost peer an `sctp-failure`; handed to a dedicated
worker in the task that made it (`postMessage(…, [channel])`), after
which it is the worker's and a `DataCloneError` elsewhere — the SCTP
transport with its state and
`maxChannels`, a connection's transport stats, `RTCError`, an audio
sender's `RTCDTMFSender` — its tones told as they start, at the times
WebRTC 1.0 gives them, once the connection is up and `telephone-event`
negotiated, and handed to the seam a tone at a time — an `RTCCertificate`
that clones to a frame with its origin, which another origin's connection
refuses, and an `RTCIceCandidate` whose fields are RFC 8839's grammar, all
null where any part is not, and
`MediaStream`,
`MediaStreamTrack` and `navigator.mediaDevices` over the devices the host
gives it, a stream played in a `<video>` or an `<audio>` (`srcObject`),
and `getDisplayMedia`. Media flows over a connection whose stack carries
it, as `HtmlNetwork.webRTC`'s does (below): a remote track is muted until
its first packet and again once none has come for two seconds, plays in a
`<video>` or an `<audio>` (`srcObject`), a video one's `getSettings()` has
the `width` and `height` of the last frame it put together, 0 by 0 before
the first, and its receiver's
`getSynchronizationSources` answers from the packets, an audio one's with
its level; `getStats` has a sender's outbound-rtp from the answer that
first negotiated it to send and a receiver's inbound-rtp from its first
packet, as WebRTC Statistics has them live, a closed connection's too.
A transceiver the page stops keeps both until the description that stops
it is applied, and a connection has no transport, certificate or candidate
stats before its first description. Audio a connection receives plays out
on one `media-playout`, which its inbound-rtp names. A video sender's
outbound-rtp has the quantizer and the PSNR libvpx measured as it
encoded (`qpSum`, `psnrSum`). What names the hardware that codes a
stream — `encoderImplementation`, `decoderImplementation`, the two
`powerEfficient` fields and the PSNR — is said only while the document
captures from a camera or a microphone (WebRTC Statistics, 14.1): a
canvas or a synth is no device, so a page made of them alone learns none
of it.
Two of the page's connections connect to each other, as WPT's tests make
them, and to another peer the host can reach.

- **`scripts.webRTC`, an `HtmlWebRTC`**, makes a connection the page's
  realm drives. The realm keeps WebRTC 1.0's semantics: the operations
  chain, the signalling state, every check and exception, the order
  events are told in, and the states it works out from what it has (a
  connection's ICE and connection states from its transports', whether
  negotiation is needed, a `track` event, `bufferedAmount`, a DTMF tone's
  timing). The seam answers what no page could compute: an offer or an
  answer, a description applied (each transceiver as the description left
  it), candidates, each transport's state told whole, a data channel's
  messages, and the media a receiver receives. **With none**, a
  connection still takes its configuration, its transceivers and its data
  channels, and every operation that needs a stack rejects with a
  `NotSupportedError` naming the seam; nothing is gathered or sent.
- **`scripts.mediaDevices`, an `HtmlMediaDevices`**, is the devices and
  their frames. A page's `getUserMedia` picks a device and the settings
  its constraints come to, and asks `request` before it opens one. The
  constraints are fitted as Media Capture's SelectSettings fits them
  (`src/html/scripts/constraints.ts`): every constrainable property, `min`,
  `max`, `exact`, `ideal` and `advanced`, a camera's native `modes` at
  `resizeMode: 'none'` and anything smaller or slower at
  `'crop-and-scale'`. What nothing can meet is an `OverconstrainedError`
  naming the constraint, and `applyConstraints` sets a track's source the
  same way. The page sees a device's id digested with its origin and a
  group id that is the document's own, and `enumerateDevices` shows a kind
  of device in full once the document has captured one of it, or the user
  has granted it that kind, as Chrome shows a grant it remembers: before
  that, one entry a kind with no id, no group and no label, and no
  speaker. Firefox and Safari wait for a capture whatever was granted, and
  Meet, given no ids, joins a call with no camera and no microphone.
  **With none**, a page lists no device, as on a machine with none. A
  secure context's only, as `[SecureContext]` has it.
  `coreMediaDevices(app)` is the machine's own, over react-x11's media
  capture (below); `fakeMediaDevices()` is a test pattern and a tone.
- **An encoded transform runs in a worker** (WebRTC Encoded Transform):
  `sender.transform` and `receiver.transform` take an
  `RTCRtpScriptTransform`, whose worker hears `rtctransform` with an
  `RTCRtpScriptTransformer`. Each frame the sender encodes, and each the
  receiver puts together from its packets, is an `RTCEncodedVideoFrame` or
  an `RTCEncodedAudioFrame` on the transformer's `readable`, and is sent or
  decoded only once it is written to its `writable`: a transform that
  writes nothing sends nothing, and one that changes a frame's bytes on the
  way out and back on the way in is still decoded. What is written goes on
  only where the specification's writeEncodedData lets it: a frame this
  transformer's own `readable` gave, newer than the last written, each
  once, its data detached as it goes. A clone, a copy constructed from it,
  a frame of another transformer's and one written out of order are
  dropped, and anything that is no frame errors the stream. A transform
  once put on a sender or a receiver is that one's for good, taken off it
  or not. `generateKeyFrame()` makes the sender's next frame a key frame and
  settles with its RTP timestamp, and `sendKeyFrameRequest()` sends the
  peer a PLI; each is a video transform's, of its side. A frame's metadata
  is the stack's: its SSRC, payload type, RTP timestamp, MIME type,
  contributing sources, a video frame's size, spatial and temporal index,
  and a sender's capture time or a receiver's receive time and an audio
  packet's sequence number and level. A video frame's `frameId` is its RTP
  timestamp counted past each wrap, and a delta frame depends on the frame
  before it, so both sides agree with no dependency descriptor extension.
  Where abs-capture-time is negotiated, a received frame also has its
  `captureTime` and `senderCaptureTimeOffset`, and has neither where it
  is not. A frame's times are the worker's `performance.now()`, whose
  origin is when the page made the worker.
  Frames clone, with `structuredClone` and across a thread, but not for
  storage. Chrome's `createEncodedStreams()` from before the
  specification is here too, since WPT's `tentative` tests still hold a
  browser to it: a sender's or a receiver's frames on a `readable` and a
  `writable` of the page's own, its window standing for the worker. It
  takes any frame of the page's, a received one written to a sender among
  them, leaves the buffer the page read from a frame as it was, and is an
  `OperationError` for a frame written twice; a second call is an
  `InvalidStateError`. A frame has Chrome's `setMetadata()` as well. Its streams
  cannot be handed to a worker, since a stream does not transfer here.
  Not here: SFrame.
- **A sender of several encodings sends simulcast**, a stream an
  encoding. Each is encoded on its own, scaled down by its
  `scaleResolutionDownBy`, or to fit its `scaleResolutionDownTo` either way
  round, held to its `maxFramerate`, and sent only while it is `active`,
  each with its own SSRC and its rid in its packets. werift's sender sends
  one stream, so the first goes through it and the rest straight onto the
  transport, with no RTCP of their own; each has an `outbound-rtp` of its
  own, with its `rid` and `encodingIndex`. A remote offer that receives
  simulcast gives a video sender of one encoding the offer's rids, once
  each and the first of each choice, which its rollback takes away; an
  answer narrows a sender to the rids the other side receives, a remote
  answer's or the remote offer a local answer answers, and to its first
  where it receives none, which keeps its rid. A rid with `~` is a stream
  all the same, and says nothing of `active`. `generateKeyFrame(rid)` asks
  that stream for a key frame, and `NotFoundError` names one the last
  negotiation took away. What arrives with no SSRC a description named and
  no rid is routed by its MID, as RFC 8843 has it, which is how WPT's
  `simulcast.js` receives each layer on an m-section of its own.
- **Header extensions are a transceiver's to negotiate** (WebRTC
  Extensions): `getHeaderExtensionsToNegotiate()` lists what a transceiver
  can offer, `setHeaderExtensionsToNegotiate()` stops or starts each (mid
  stays `sendrecv`), and `getNegotiatedHeaderExtensions()` says what the
  last answer took. A new transceiver copies the list of the first of its
  kind that is not stopping, and what a remote answer did not take is
  `stopped` until a page asks for it again. abs-capture-time starts
  `stopped`, as in Chrome, and is offered once a page asks for it, here
  or by adding its `a=extmap` line to an offer; it is answered wherever
  it is offered. Once negotiated, each frame's first packet carries its
  capture time, and a receiver's `getSynchronizationSources()` has
  `captureTimestamp`, on the capture system's NTP clock in milliseconds,
  and `senderCaptureTimeOffset`, which is 0, since the system that
  captured a frame is the one sending it. video-orientation is offered and
  answered, and written into no packet.
- **A track is transferable** (Media Capture Extensions): to a frame of
  the page's agent cluster, to a dedicated worker, or to itself with
  `structuredClone`, where the track made of it reaches its source back
  through a port to the realm that opened it, so the source stays that
  realm's. A shared worker, a service worker or a window of another site
  hears a `messageerror`.
- **`getDisplayMedia` wants a press** (Screen Capture 5.2): with no
  transient activation it rejects with an `InvalidStateError`, and a page
  may prefer but not require — `video: false`, `advanced`, a `min` or an
  `exact` are a `TypeError`, as an option no enum has is. The host is
  asked (`request`, `display: true`), then its picker (`display`), handed
  what the page prefers (`DisplayWants`: a surface, the pointer, whether
  it would have the sound); the picture is fitted to the constraints, a
  width or a height to the pixel with the shape kept and scaled down to a
  `max`, which nothing can meet under 1 (`OverconstrainedError`). Its
  settings say `displaySurface`, `logicalSurface` and `cursor`, and a
  sound's `suppressLocalAudioPlayback`. `CaptureController` is there, and
  steers nothing.
- **A track is a source** (`MediaSourceLike`), whoever makes its frames:
  a device, a screen, a canvas, a Web Audio stream destination, or a peer
  connection's receiver. Video is in the format its source delivers it in
  — I420, NV12 off a Mac's camera, BGRA off an X11 screen — and converted
  only where a reader needs I420 (`toI420`); audio is 10 ms of planar
  floats. The frames stay host-side, and a source makes them only while
  something reads them: one listener on it however many do.
- **A stream plays in a media element** (`srcObject`, Media Capture 6.2):
  loaded with no fetch and no `preload` — `loadstart`, then once its video
  track's size is known, or at once for sound alone, `durationchange` to
  `Infinity`, `resize`, `loadedmetadata`, `loadeddata`, `canplay` and
  `canplaythrough`, each once, with `HAVE_ENOUGH_DATA` and nothing
  buffered. Its clock runs from 0 at one second a second while it plays,
  cannot be sought and has one `played` range; its rates read 1 and are
  set back to what they were when it goes, and its `preload` reads
  `none`. It ends a task after its stream has no live track left, or an
  `<audio>`'s no live audio track, with its length where its clock got to.
  `<Html>` mounts a player over a `<video>` showing its first live video
  track: core's own `<video srcObject>` where the source shows itself
  (`MediaSourceLike.present`, a camera that goes onto a layer of its own
  on macOS with no frame crossing into JavaScript), and a `VideoFrames`
  sink of its frames otherwise, black where the page disabled the track.
  Its first live audio track is heard while it plays, through core's
  `<audio srcObject>` or an `AudioFrames` sink, on the output `setSinkId`
  chose.
  `setSinkId` of the output an element plays on already resolves at once,
  and a document the `speaker-selection` feature is not allowed in is
  refused at once with a `NotAllowedError` (Audio Output Devices API 2).
- **A stream's `<video>` the document draws through a filter is painted by
  the document.** A player is a sibling over the document, so a video under
  a `filter`, a mask, a clip path or a turn has none, and a file's shows its
  poster. A stream's frames are the page process's to read, so its picture
  is painted where the poster would be, from its source's newest frame,
  under all the document does to the box: webrtc.github.io's getUserMedia
  filter sample is a camera under `filter: blur(3px)`. It costs a copy of
  each frame into JavaScript and a repaint of the box, which only such a
  video pays.
- **A stream's `<video>` draws onto a canvas** (`drawImage`,
  `createImageBitmap`, a pattern): its newest frame, as RGBA, black where
  the page disabled the track. No source hands a frame over on demand, so
  the host holds a copy of the newest frame of each video source a
  `<video>` shows, from the first canvas the page has, an element's or an
  `OffscreenCanvas`, and only then: a page that previews its camera and
  draws nothing pays nothing for it. A `<video>` that plays a file is the
  platform player's, whose frames never reach JavaScript, and draws
  nothing.
- **A `<video>`'s frame callbacks** (`requestVideoFrameCallback`, WICG's
  video-rvfc) run in the rendering update that finds a frame presented
  since they last ran, in the task the animation frame callbacks run in,
  before them and at their time, so an animation frame a callback asks
  for runs in the same update.
  A stream's frames are those its video source hands out while it plays,
  and its first; any other video's are its first frame and then its clock
  moving, since no player says what it shows, so a playing video presents
  one at every update.
  The metadata has the required fields and none of the optional ones:
  a remote track's `rtpTimestamp` and `receiveTime` are the stack's, and
  never reach the page.
- **`drawImage` is a fill** (`raster.ts`'s `image`): the source rectangle,
  cut to the image, is painted into the destination rectangle through the
  transform as a shape like any other, so every compositing operator, the
  clip, `globalAlpha` and the shadow reach it, and an operator that reaches
  past it clears what it leaves (WPT's `2d.composite.uncovered`). It reads
  the image bilinearly, clamped to its edge, where `imageSmoothingEnabled`
  is on, and its nearest pixel where it is off; a canvas drawn onto itself
  is read as it was before the draw. An `<img>`'s pixels are the host's
  decoded raster, for an image of the document's origin or one CORS let
  through (see "A canvas keeps `origin-clean`"), and one still on its way
  draws nothing, as HTML has it.
  An SVG image is drawn from a raster of it at its natural size, made before
  its `load` in a document whose script has made a canvas or that holds one,
  and for an `<img>` in no document; elsewhere it draws nothing.
  Its `:target` is the fragment its request carried to where it landed, a
  redirect's own where its `Location` had one (Fetch 4.4).
  Drawn larger than its natural size it is that raster scaled, so a
  `createImageBitmap` with a `resizeWidth` past it comes out soft, where a
  browser draws the drawing again at that size.
- **A context's colours are CSS's** (`css/color.ts`, through the host's
  `color` and `canvasColor` ops): what the cascade refuses a context
  ignores, `currentColor` is the canvas's `color` as it is set and black
  where it is in no document, and one that is no legacy sRGB colour, a mix
  or a relative colour, reads back as CSS serializes it, `color(srgb …)`. A
  gradient with such a stop mixes in Oklab, as browsers mix one.
- **A stroke is traced under the transform** (`StrokeStyle.pen`): its path
  is taken back through the transform, widened by `lineWidth` and dashed
  there, and the outline drawn through it, so a scale that is not the same
  both ways or a skew reaches the pen too. A subpath of no length is
  pruned, caps and all, and an open end is cut square to the curve where it
  ends.
- **A canvas is a source on any page** (`captureStream(frameRequestRate)`,
  Media Capture from DOM Elements): a stream of one
  `CanvasCaptureMediaStreamTrack`, its frames the host's copy of the
  canvas's pixels made I420 at BT.601's video range — one each time the
  canvas changes, at most `frameRequestRate` a second where it is given,
  and only at `requestFrame()` where it is 0. It is what WPT's WebRTC
  tests make their video from on a page with no `getUserMedia`. A canvas
  here draws other canvases and a stream's video, never an image of
  another origin, so none is tainted and none is refused with a
  `SecurityError`.
- **`ImageCapture` grabs a video track's frame** (MediaStream Image Capture,
  in `src/html/scripts/dom.ts`), a secure context's.
  `grabFrame()` waits for the next frame the track's source hands out, as a
  `<video srcObject>` drawn on a canvas reads it, and answers an
  `ImageBitmap`; a track that is disabled, muted or ended is an
  `InvalidStateError`.
  `takePhoto()` is that frame as a PNG, since nothing here has a camera's
  photo mode, and `getPhotoCapabilities()` and `getPhotoSettings()` say the
  track's frame size alone, a task later, an `OperationError` where the
  track ended in between.
  Every frame it can read is the page's own, a camera's, a canvas's or a
  peer's, so it reaches nothing a page could not draw already.
  `getUserMedia` refuses a range of `pan`, `tilt` or `zoom` with a
  `TypeError`, as Image Capture has it.
- **Web Audio is the whole API, and silent** (`src/html/scripts/webaudio.ts`):
  an `AudioContext` and every node Web Audio 1 has a factory for, their
  `AudioParam`s with their automation, connections and their errors, a
  scheduled source's `start`, `stop` and `ended`, an `AudioBuffer`, a
  `PeriodicWave`, a biquad's and an IIR filter's frequency response, and
  `MediaStreamAudioDestinationNode`, whose track is a host source that
  renders the oscillators and constant sources reaching it through gains.
  An analyser hears what reaches it through gains from a
  `MediaStreamAudioSourceNode` — a microphone a meter shows — its newest
  samples the host keeps while it is asked, and its frequency data Web
  Audio's windowed transform, smoothed. Nothing else on a path is
  rendered, an `OfflineAudioContext` renders silence, its `length` frames
  of it a task after `startRendering`, with `complete`, stopping where
  `suspend(time)` asked it to until `resume()`,
  `decodeAudioData` reads WAV and gives anything else the `EncodingError` a
  browser gives what it cannot decode, and nothing is heard, since core has
  no audio output.
  A page that feature-detects `AudioContext` gets an API that never throws
  where a browser's would not, and silence where a browser with no
  speakers has silence; WPT's WebRTC tests make their audio from one.
  A frame's window has an `AudioContext` and an `OfflineAudioContext` of
  its own, whose contexts are its document's: once that document is not
  fully active (its frame taken out), the context is closed and what it is
  asked rejects with an `InvalidStateError`, and the constructors throw one.
- **A worklet's modules run where nothing of the page's is**
  (`src/html/scripts/worklets.ts`, the host's half `worklet-host.ts`):
  `Worklet`, a context's `audioWorklet` and `CSS.paintWorklet`, whose
  `addModule` fetches a module graph as the document's — its destination
  `audioworklet` or `paintworklet`, by CORS under its credentials mode, held
  to the document's policies (`script-src`) and upgraded where they upgrade
  insecure requests — and runs it in a global scope of its own, a context
  with `registerProcessor`, `AudioWorkletProcessor`, `sampleRate` and the
  clock, or `registerPaint`, and nothing else. Its `eval` is refused natively
  where an enforced policy refuses the page's, and its `import()` always is.
  The promise is settled a task after the graph has run: an `AbortError`
  where a module of it did not come, a `SyntaxError` where one did not
  compile, and resolved whatever its code threw. A module of a blob URL the
  page made is read from the page, where the blob's type is a script's.
  `registerProcessor` checks what Web Audio checks — a name not yet had, a
  constructor, and `parameterDescriptors` an iterable whose names are its
  own and whose defaults are in their ranges — and throws the
  `NotSupportedError`, `InvalidStateError` or `TypeError` it says.
  An `AudioWorkletNode` is made only for a name the worklet's modules
  registered, with a parameter for each descriptor, its value
  `parameterData`'s, and its `processorOptions` cloned as it is made, so
  shared memory is a `DataCloneError`.
  Its processor is made in the worklet's scope as the node is made, handed
  its options, with a port whose other end is the node's `port`, and the
  scope's own `port` is the other end of `audioWorklet.port`: messages cross
  as strings, of the values a scope makes (numbers, strings, objects,
  arrays, buffers and their views, maps, sets, dates, errors).
  A constructor that throws, or options the scope cannot make again (a
  `Blob`), is the node's `processorerror`, an `ErrorEvent` with where an
  Error was thrown; a thrown string has no place to tell.
  The node is silent.
  No processor's `process` runs, since nothing renders, and no `paint()` image is drawn,
  which the cascade reads none of; `CSS.layoutWorklet` and
  `CSS.animationWorklet` are not there, as no browser ships them.
- **A canvas's text is drawn in the document's fonts**: `fillText`,
  `strokeText` and `measureText`, with `textAlign`, `textBaseline`,
  `direction`, `fontStretch`, `letterSpacing`, `wordSpacing` and `maxWidth`,
  through every
  transform, clip and compositing operator a path goes through. A `font`
  names what the document's `@font-face` rules and `new FontFace` do, and a
  face not loaded yet is asked for and drawn in what the list has until it
  lands, as a browser draws it. `strokeText` is a band along the glyphs'
  edges, so its joins are round and it draws no dash, and a worker has no
  fonts, so an `OffscreenCanvas` there draws no text and measures it as a
  guess. The tentative parts of `TextMetrics`, `getSelectionRects` and its
  kin, are not there.
- **WebGPU runs where the host hands it an engine**, `scripts.webgpu`, an
  object shaped like WebGPU's `GPU` in the host's realm. With none a page has
  no `navigator.gpu` and `getContext('webgpu')` is null, as in Firefox on
  Linux, which a page that uses WebGPU tests for and survives. `await
dawnWebGPU()` is one, Dawn's own `webgpu` package (an optional peer, 137 MB
  with every platform's build), and null where it is not installed.
  The page has classes of its own that record what it does; the host replays
  that on the engine once a task, and what is asynchronous (`requestAdapter`,
  `mapAsync`, `popErrorScope`, `onSubmittedWorkDone`) is answered later.
  Validation is the engine's, so an error is reported through an error scope
  or `uncapturederror`, never thrown where the page called.
  A canvas's frame is read back a frame late: at the end of a task the
  current texture is copied out and mapped, and the canvas shows the last
  frame that landed.
  Not yet: workers and `OffscreenCanvas`, `importExternalTexture`, and a
  WebGPU canvas drawn into a 2d one or read with `toDataURL`.
  `docs/prd-webgpu.md` is the design.
- **WebGL draws where the host hands it a GL**, `scripts.webgl`, an
  `HtmlWebGL`. With none a context keeps the state a page sets and reads
  back and draws nothing, so a page written for a context still runs.
  `await gpuWebGL()` is one, x11-dri's GL with no window behind it, and null
  where x11-dri is not installed. Each context has a GL context of its own in
  the page's process, and what it drew is read into the canvas's pixels as
  the document paints the canvas, so it is drawn in its place in the paint
  order, under what is painted after it, and a canvas nobody can see costs
  no read. **It hands a page's shaders to the driver as they are written**:
  a browser's WebGL goes through ANGLE, which validates every call and
  rewrites every shader, and nothing here does, so hand it in for pages you
  would run a native program from. WebGL 2's GLSL ES 3.00 reaches a Mac as
  GLSL 4.10, which most of it is; uniform blocks, samplers and transform
  feedback are not forwarded, and a texture takes an `ImageData` or a canvas
  but not yet an `<img>`.
  **A context on an `OffscreenCanvas` draws too**, on the page's thread or in
  a worker, and shows in the `<canvas>` that gave it its control: with no
  element to read into, its frame is read out as the document paints and
  handed to the canvas (`glRead`, `deliver`), which routes it to its
  placeholder as a 2d one's pixels are. **A worker's context runs on the
  page's GPU**, each call asked of the page's process across the thread and
  slept on (`seams.webgl` in `worker-thread.ts`, `PageWorkers._gl`), since
  `getError` and `readPixels` answer at once; its contexts are disposed as
  its thread ends. A drawing buffer read back with `readPixels` is resolved
  first where it is multisampled, which GL refuses to read.
  **A worker has `FontFace` and `self.fonts`**, with the loading events and a
  `ready`: a face there is a status and the bytes it holds, since a worker has
  no document whose fonts draw anything. **Text drawn on an `OffscreenCanvas`
  in a worker is set by the page's text engine**, each ask made of the page
  across the thread and slept on (`pageText` in `worker-thread.ts`,
  `PageWorkers._text`), so it inks and measures as the page's own does. It
  resolves a family against the document's faces, so a face a worker made from
  bytes is not drawn in yet.
  **`transferToImageBitmap()` on a WebGL `OffscreenCanvas` hands over its
  drawing buffer**, read from the GL, as a page that draws on a stage no
  element shows and hands each frame to the canvases it appears in
  (`bitmaprenderer`) needs. A texture takes an `OffscreenCanvas` as well as a
  `<canvas>`, an `ImageData` and an `ImageBitmap`, through `texSubImage2D` as
  well as `texImage2D`, turned, premultiplied and kept to the channels of its
  format as `pixelStorei` and the format say. A core profile has no `ALPHA`,
  `LUMINANCE` or `LUMINANCE_ALPHA`, so they are uploaded as `RED` or `RG` and
  read through a texture swizzle (`LEGACY_FORMATS`): a glyph atlas is a
  canvas uploaded as `ALPHA`. **A canvas's picture is freed as the next
  replaces it** (`canvasImage` in `scripts/hook.ts`): an ntk `Image` is
  uploaded to the display as it is first drawn and freed by `destroy()`
  alone, so a canvas that changes at every frame, as a WebGL stage does, made
  one of its whole size each frame and kept every one.
- **WebCodecs' data is a page's and its dedicated worker's**
  (`src/html/scripts/webcodecs.ts`): `VideoFrame`, `AudioData`,
  `EncodedVideoChunk`, `EncodedAudioChunk` and `VideoColorSpace`.
  A frame is made of bytes in any of WebCodecs' pixel formats, of an image,
  a canvas, a bitmap, a video or another frame, and copies itself out as it
  is laid out or converted to RGBA, RGBX, BGRA or BGRX through its colour
  space's matrix.
  A canvas draws one, `createImageBitmap` takes one, and WebGL uploads one.
  An `AudioData` copies out in any sample format.
  A clone, a frame posted within the page and one transferred share the
  bytes, and one posted to a worker crosses as them; a shared or a service
  worker has none of them, and no store keeps one.
  A frame of a buffer is its visible rect, as Chromium crops it.
  A frame of an image of another origin that no CORS let through is a
  `SecurityError`, as `drawImage` taints for it.
  `AudioDecoder` decodes linear PCM and G.711 in the page, and Opus and
  FLAC on libav.js's thread where libav.js is installed; AAC, MP3 and
  Vorbis are unsupported, as `isConfigSupported` says.
  `VideoDecoder` decodes VP8 and VP9 profiles 0 and 1 at 8 bits on the
  same thread, to I420, I422 or I444 frames; H.264, HEVC and AV1 are
  unsupported.
  `VideoEncoder` encodes VP8 and VP9's profile 0 the same way, at the
  configured size from any frame, RGB converted in BT.601 at limited
  range, with temporal layers `L1T2` and `L1T3`; the `quantizer` bitrate
  mode, alpha and hardware acceleration are unsupported, since libvpx
  through libav.js sets no quantizer a frame at a time.
  `AudioEncoder` encodes Opus on the same thread, in packets of any
  multiple of 2.5 ms up to 120 (one Opus packet of several frames where
  libopus codes no packet that long), at any rate from 3 kHz, resampled
  to 48 kHz where it is not one of Opus's, and up to 255 channels; its
  first output's `decoderConfig` carries libopus's `OpusHead`.
  What libavcodec decodes comes out interleaved (`f32`), as Chromium's
  decoders hand it, and an encoder's `configure()` codes what it holds
  under the configuration before.
- **`navigator.mediaSession` keeps what a page says it plays, and shows it
  nowhere** (Media Session, in `src/html/scripts/dom.ts`), a window's
  alone.
  `MediaMetadata` and its `ChapterInformation` are the standard's, their
  artwork frozen and parsed against the realm's base URL in UTF-8.
  `playbackState`, `setPositionState()` and `setActionHandler()` take what
  their types take and refuse the rest as the specification has it, and
  `setMicrophoneActive()`, `setCameraActive()` and `setScreenshareActive()`
  resolve.
  No platform's now-playing panel is told, no artwork is fetched, and no
  action is ever asked of a handler.
- **Media Capabilities answers from what plays and codes here**
  (`src/html/scripts/media-capabilities.ts`), in a window and a worker:
  `decodingInfo()` of a file is what a media element's `canPlayType` says,
  of a media source what `MediaSource.isTypeSupported` says, and of a call
  the codecs a peer connection offers, which a worker makes none of.
  A configuration is checked first as the specification has it: one codec
  of its kind, a frame rate past nothing, HDR members for a file or a media
  source alone, and a VP9 string's colours fitting the colour gamut and
  transfer function asked about.
  `encodingInfo()` of a recording is unsupported, since nothing records,
  and so is anything with a key system configuration, which is a secure
  context's: `keySystemAccess` is null.
- **A media element's `remote` finds no device** (Remote Playback API, in
  `src/html/scripts/dom.ts`): nothing here plays anywhere but here.
  `watchAvailability()` resolves with an id and tells its callback, a task
  later, that no device is available; `prompt()` is refused without the
  user's gesture and finds no device with one; `state` stays
  `disconnected`.
  `disableRemotePlayback` refuses all three with an `InvalidStateError`.
  So a page that shows a cast button only where a device is available shows
  none, and nothing a page does here reaches a device or the network.
- **`MediaSource` streams fragmented MP4 of H.264 and AAC, and holds a clip
  of VP9** (`src/html/scripts/mse.ts`, `feeds.ts`, `clips.ts`): a media
  element opens one through its object URL. Where the host's player reads
  HLS and MP4 (`canPlayType`), `isTypeSupported` and `addSourceBuffer` take
  MP4 whose codecs are H.264 and AAC, what YouTube streams, and what is
  appended is played as it is appended, over a playlist the host serves
  ([Video](#video)). So YouTube's watch page plays, and hls.js streams
  through it as it does on Safari, where it set its playlist as the `src`.
  `addSourceBuffer` takes one thing more, VP9 in WebM, where the host's
  player plays VP9 (`canPlayType` of `video/mp4; codecs="vp09…"`), and
  `isTypeSupported` still says no to it: a page that does not ask and
  fetches a clip whole, as Apple's product pages do to scrub one with the
  scroll. When that stream ends the player is handed a file of it, so
  nothing shows until then. Every other type throws `NotSupportedError`, the
  path such a page has for a type it cannot decode, and on X11 and Wayland,
  with no player, every type does. A window's alone: a worker has none, and
  `canConstructInDedicatedWorker` is false.
- **Encrypted Media Extensions, for Clear Key alone**
  (`src/html/scripts/eme.ts`): `navigator.requestMediaKeySystemAccess`,
  `MediaKeySystemAccess`, `MediaKeys`, `MediaKeySession` and its
  `MediaKeyStatusMap`, the `message` and `keystatuseschange` events, and a
  media element's `mediaKeys`, `setMediaKeys`, `onencrypted` and
  `onwaitingforkey`.
  A session's request names the key IDs its `cenc`, `keyids` or `webm`
  initialization data holds, and it takes a JSON Web Key Set as its licence.
  Every other key system is a `NotSupportedError`, and so is a configuration
  that asks for persistent state or a distinctive identifier as `required`,
  or a `persistent-license` session: nothing is kept past the document.
  A configuration is supported only where a media element plays its
  container (`canPlayType`).
  **Clear Key content does not play yet**: no player here is handed a key,
  and no `encrypted` event is told, since nothing reads a stream's
  initialization data.
  A secure context's and a window's, but for `MediaEncryptedEvent` and the
  two handlers, which a window has in any context.

`HtmlNetwork.webRTC` is a real one, over
[werift](https://github.com/shinyoshiaki/werift-webrtc): ICE with STUN and
TURN, DTLS, SCTP and SRTP in TypeScript, on the runtime's own `node:dgram`
and `node:crypto`, so the same on Node 22 and later and on Bun. It is an
**optional peer**, not installed for anyone — an app that wants a page's
connections installs it (`npm install werift`) — and loaded the first time
a page makes one; without it, a connection is made and its operations are
refused. What a connection offers — Opus, G.711 and DTMF; VP8 and VP9;
the header extensions a browser offers — is answered by `getCapabilities`
before werift is loaded. Where werift differs from a browser it shows:
docs/prd-webrtc.md lists each difference and which side corrects it. A
page's host candidates name the machine's addresses, as no mDNS name
stands in for them yet. A TCP candidate is ignored, since the adapter runs
werift without ICE-TCP. A STUN or TURN server is told as an `icecandidateerror` where its
name does not resolve or its address can never be reached; one that
resolves and never answers is not, yet. A peer-reflexive remote candidate
the page was not told of shows no address, in the selected pair or in the
stats. `webRTC: false` makes none.

Its media goes through **libav.js's `webm-vp9` build**
(`@libav.js/variant-webm-vp9`), FFmpeg's libvpx and libopus compiled to
WebAssembly: another optional peer, which an app that sends media over a
page's connections installs (`npm install @libav.js/variant-webm-vp9`),
loaded the first time media must flow (`src/html/media-codecs.ts`). A
sender's track is encoded in the codec the answer negotiated — Opus, VP8 or
VP9, and G.711, which needs no library — packetized with werift's own
packetizers, and sent, each Opus packet with its level (RFC 6464); a
receiver's packets are decoded into the frames a `<video>` shows, only
while something reads them, a decoder that starts or lost a packet waiting
for a key frame and asking for one (`src/html/werift-media.ts`). Without
it a connection still connects and negotiates, and carries no Opus, VP8 or
VP9: a remote track stays muted. werift sends no RTCP BYE as a sender
stops, which is what Chrome mutes a remote track on, so silence is the
signal here, and a sender whose source gives no new frame — a canvas
nobody draws on — sends its last again each second. A sender sends what
its track gives, whatever else reads the track's source, a clone of the
track among them. While the page has the track disabled, that is a black
frame a second, as WebRTC 1.0 has it (5.2) and Firefox and WebKit send,
where Chrome sends one at the source's rate; and silence, which all three
send, where WebRTC 1.0 has no audio sent. Google Meet turns a camera and a
microphone off so. Once the track ended it is nothing, as Chrome has it:
WebRTC 1.0 has black frames sent, Firefox sends the last frame a second and
silence, and WebKit goes on sending the source while a clone keeps it
alive. RTCP's reports are werift's, so the remote-inbound-rtp and remote-outbound-rtp stats come
with them. The codecs run on a worker thread of their own, made with the
first codec and ended with the last, which holds no process open
(`src/html/media-codec-thread.ts`): a 640×480 canvas sending VP8 cost the
page's thread 6 to 10 ms a frame, the I420 its BGRA is made into and the
encode, and costs it a third of a millisecond, a copy and a post. Where
no worker can be made — a bundle that left that file behind — they run
on the page's thread.
H.264 is the platform's: core's `videoCodecs(app)`, which is VideoToolbox on a
Mac, coding on its own threads (`src/html/platform-codecs.ts`). A connection
offers each profile the platform has, Constrained Baseline, Baseline, Main
and High, at Chrome's payload types, each with an rtx, and werift's
packetizer sends it. A sender's capabilities are what the platform encodes
and a receiver's what it decodes.
Packetization mode 0 is not offered: it sends each NAL unit as one packet,
and VideoToolbox's hardware encoder makes slices of any size whatever its
`MaxH264SliceBytes` says, so nothing here can hold them under a packet.
X11, Wayland and the mock have no platform codecs, and offer no H.264.
A stream whose description names no SSRC and whose packets carry no rid
is not received, since werift routes RTP by nothing else.

A transceiver's codec preferences are held as a browser holds them, in an
offer, in an answer and in what a remote offer is answered with: a codec
only if a preference names it, and an rtx only if one names rtx and the
codec it carries is kept, so preferences that leave VP8 out take VP8 and
its rtx out of the answer, and the other side's `setParameters` may not
send it (`src/html/werift-codecs.ts`). A transceiver with none offers
every codec, each rtx paired in an `a=ssrc-group:FID`, as Chrome's offer
has them and Google Meet reads them. An offer after a negotiation lists
every codec again, those negotiated at the payload types they were
negotiated at (JSEP 5.2.2). An encoding's `codec` in `setParameters` is
the codec its sender sends while the negotiated codecs have it, and
`encodingOptions` asking for a key frame gets one on a video sender.
`getParameters` is one transaction for a task: called twice in it, with
microtasks or a `setParameters` between, it answers the same
`transactionId`, and a `setParameters` after the task is refused.
A preference for one H.264 format keeps that format and its rtx alone:
werift takes the first configured codec of a preferred MIME type, so the
adapter narrows the configured codecs itself (`keepPreferredCodecs`).
Nothing offers RED or ULPFEC, so the tests of them fail here.
Two of WebRTC Extensions' members are held and change nothing: a
connection's `targetLatency`, `lowest` unless the page made it `none` and
fixed for the connection's life, and an encoding's `adaptivePtime`, false
unless the page sets it, since Opus is sent at 20 ms whatever it says.
A third does something: a connection made with `alwaysNegotiateDataChannels`
offers an m-section for data whether or not it has a data channel, first of
the m-sections an offer adds, so a channel either side makes later needs no
new negotiation. Like the bundle policy, it cannot be changed once the
connection is made.

A description is checked as a browser checks it before werift reads it. A
remote one is refused where an ICE credential has a character ICE does not
allow, where it has no DTLS fingerprint, as an offer keyed only by SDES has
none, and where two of its m-sections carry one track or one SSRC; and an answer is
refused where its directions or its media types are not ones its offer
allows. One with no mids is taken, each m-section given the mid of its
place, or in an answer that of its offer's. A remote offer's m-section is
paired only with a transceiver `addTrack` made, and only where the
m-section receives (JSEP 5.10): one `addTransceiver` made waits for an offer
of its own connection, and a polite peer's glare keeps its own transceivers'
directions. A rollback keeps a transceiver `addTrack` gave a track, whatever
it sends by then, and takes the tracks it takes away out of their streams. A
rejected m-section is recycled for a new transceiver of any kind, and an
unknown kind's stays in every offer after, rejected. An ICE restart's
credentials are ice-chars, where werift's own have `-` and `_`, which Chrome
refuses. An ICE restart's local description gathers, its transport and
the connection `gathering` until the last candidate in the new credentials
and `complete` after it, where werift stays `complete` and gathers again as
the answer commits the restart; and `restartIce()` holds until an answer
leaves no old credentials, so a restart's offer rolled back leaves one to
make. A connected transport that hears nothing on its pair for seven
seconds is `disconnected`, and so is the connection, and it is connected
again as anything comes: werift never says `disconnected`, and checks
consent every four to six seconds, so an idle connection hears its peer
more often than that. It fails only as consent expires, 30 seconds on. A
checking transport whose every candidate pair failed is `disconnected` too,
while the peer has not said it has no more candidates, since `failed` waits
for that, and checks again as one comes; werift stays `checking`. A
transport's state and the connection's are both set before either's
event fires, as WebRTC 1.0 has them. A transceiver no
m-section has has no transport. `setLocalDescription()` with no description
sets the last offer or answer made while nothing has changed since (WebRTC
1.0, 4.4.1.5). Where the browsers part this goes one way: two m-sections of
one track are refused as Firefox refuses them, where Chrome takes them, and
an answer that names another unknown media type is refused, which no browser
does yet. A local description the page changed is taken where it has the
connection's credentials, as every browser takes one.

`fakeMediaDevices()` is a camera that draws colour bars with a band moving
down them and its frame's number along the bottom, natively at 640×480,
320×240, 1280×720 and 1920×1080, a microphone that plays a 440 Hz tone and
offers every echo cancellation mode and voice isolation, a speaker to list
and a 1280×720 screen, every one allowed until `setPermission` says
otherwise — what WPT's runner hands each test, as wptrunner runs a browser
with fake devices, and what an application can hand a page to show a call
working with no camera. A source makes frames only while something
listens, and its timer keeps no process alive.

`coreMediaDevices(app, { permission, request })` is the machine's cameras,
microphones, speakers and screen, through react-x11's media capture
(react-x11's `docs/media.md`): AVFoundation's cameras, CoreAudio's
microphones (echo cancelled) and ScreenCaptureKit's displays on macOS, and
on X11 the screen alone, since core has no camera or microphone there yet.
A device a page opens is one
core track at the settings its constraints came to, so a preview and a call
beside it share one capture session, and where a constraint leaves a
setting open it is Chrome's: 640×480 at 30 frames a second, 48 kHz with
echo cancellation, noise suppression and gain control on, each held to the
device. The host's own prompt is `request`, and core asks the system as a
device opens. In a `<Frame>` pane on macOS the pane's app asks its host,
which captures for it, so the example browser's tabs have the devices as
its window has them. `getDisplayMedia` shares the main display: a page
cannot ask for one window, since nothing here offers a picker of them yet.
macOS refuses a camera, without a prompt, to a process it does not take
for an app of its own that declares camera use, and the page hears
`NotAllowedError`: core's error says so, and a bundle launched with `open`
and `NSCameraUsageDescription` in its `Info.plist` is asked for
(react-x11's `docs/packaging.md`).

**A service worker answers what its pages ask for** (Service Workers 1),
where a secure page has `serviceWorkers`. A worker outlives the document that
registered it, so what keeps them does too: one `HtmlServiceWorkers`, handed to
every document a process shows and to the network that loads them, so that a
navigation is the worker's to answer before there is a document to ask.

```tsx
const workers = new HtmlServiceWorkers({ store: profile?.serviceWorkers });
const network = new HtmlNetwork({ serviceWorkers: workers });

<Html
  source={source}
  baseUrl={url}
  onResource={net.onResource}
  scripts={{ serviceWorkers: workers, fetch: net.fetch }}
/>;
```

`register()`, `update()` and `unregister()` are jobs, one at a time for a
scope, as the specification queues them; a script is fetched with its
`Service-Worker: script` header and held to a JavaScript type, a scope under its
directory or its `Service-Worker-Allowed`, and no redirect; one that changed by
a byte, or whose imports did, is a new worker. Each worker is a thread of its
own that hears `install` and `activate`, kept alive by `waitUntil`, and waits
for the pages of the one before it unless it calls `skipWaiting()`.

Once active it hears a `fetch` event for every navigation its scope holds, and
for what its clients ask for: a page's `fetch` and `XMLHttpRequest`, its
scripts and module imports, its stylesheets, fonts and images, a frame's
document, and what its dedicated and shared workers fetch. `respondWith` takes
any `Response`, a stream's as it comes, and one that calls nothing falls through
to the network; `navigationPreload`, `clients.get`, `matchAll`, `claim`,
`postMessage` and `WindowClient.navigate` are there, and `controller`,
`controllerchange` and `ready` go by the scope that holds the document. A
document answered by a worker is at the address that was asked for, whatever
URL its response came from, which is how an application's shell answers every
route of it. A hard reload asks past the worker (`network.document`'s
`serviceWorkers: 'bypass'`), and what it brings is uncontrolled. A worker's
requests go to the network the host gave it and no worker hears them.

**A worker's routes are asked before its `fetch` event** (Service Workers'
static routing). As a worker installs, `addRoutes()` on its `install` event adds
rules, each a condition and a source. A condition is a URL pattern (a
`URLPattern`, its init dictionary, or a string resolved against the worker's
script), a method, a mode, a destination, the worker's running status, or `or`
and `not` of other conditions. The source is `network`, `cache` (any cache, or
one by name), `fetch-event`, or `race-network-and-fetch-handler`, which takes
whichever answers first. The registry asks the first rule whose condition the
request meets. A route to the cache goes to the network where nothing is kept,
and a route to the network starts no worker. The rules are kept with the worker,
in the profile as well. A rule the realm turns down rejects `addRoutes()` with a
`TypeError`: an empty condition, `or` or `not` beside another condition, a
pattern with regular expression groups, a method that is no token or is
forbidden, a condition more than 10 deep, more than 1024 conditions in all, or a
`fetch-event` source on a worker with no `fetch` handler. Routing needs
`URLPattern`, so a worker on a runtime with none has its `urlPattern` conditions
refused.

**`caches` is every secure page's and every worker's**, whether or not it has
service workers, and is what a worker usually answers from: `CacheStorage` and
`Cache`, with `Vary`, `ignoreSearch`, `ignoreMethod` and `ignoreVary`, and an
opaque response's body kept and handed back with no script reading it. What it
keeps is `HtmlStorage.caches`: memory unless a host hands in a store, and the
profile's in the example browser, where it and the registrations are a file of
their own, `workers.sqlite`, and a page past 2 GB is told `QuotaExceededError`.
A `put` or an `addAll` hands each body to the store as it is read, so a worker
that caches a whole app at once — vscode.dev's caches 2,194 files, some 250 MB,
in one `addAll` — holds the bodies still arriving and not all of them.

**A worker's thread has a heap limit, and it is smaller than a browser's.**
Each worker, dedicated, shared or service, is a thread whose V8 heap Node holds
to 256 MB of old space and 64 MB of young, some 90 MB of which the engine uses
before the worker's script runs; Chrome gives a worker gigabytes. Past it Node
ends the thread, and a service worker's page logs
`A service worker threw: Worker terminated due to reaching memory limit`. Bun
does not enforce the limit.

**What keeps them decides how long they last.** In memory, a registration goes
with the process. With `HtmlProfile.serviceWorkers` a registration, its
worker's scripts and what it cached survive a restart, so the first navigation
of the next run starts the worker from what was kept and is answered with the
network off. A worker with nothing to do gives its thread up after `idleMs`, 30
seconds by default, and starts again for the next thing it hears, so a site
should keep nothing in its global, as the specification tells it not to.

**A worker's errors are told as HTML has them.** A worker's script that does
not come, or does not parse, or whose module graph does not come, parse or
link, is a plain `error` event at its `Worker` or `SharedWorker`, and nothing
at the worker's global. So is a classic worker's script served over HTTP(S)
with a type that is no JavaScript type, `text/plain` among them; an
`importScripts` of such a script throws a `NetworkError`. An exception nothing
catches is an `ErrorEvent` at the worker's global first. Where its `onerror`
returns true, or a listener cancels it, the `Worker` hears nothing. Otherwise
the `Worker` hears it, and so does the window that made it where the `Worker`
does not cancel it either. One thrown inside the global's `onerror` reaches the
`Worker` too. A shared worker's runtime errors are its own and reach no
`SharedWorker`. What a script another origin's `importScripts` brought threw,
or why it did not parse, is muted: `importScripts` throws a `NetworkError`
where it was called, located there. A same-origin import's `SyntaxError` is
located in the imported script, at its file and line, and both follow a
redirect to where the script came from.

**A worker's global has a worker's interfaces.** `location` is a
`WorkerLocation` and `navigator` a `WorkerNavigator`, each an interface of its
own. The worker is at the URL its script came from, after its redirects, with
the fragment it was asked for where that URL has none: its `location` says
so, and its relative `importScripts`, requests and imports resolve against it.
`self` is the global and stays so: an assignment to it changes
nothing, where a window's `self` is `[Replaceable]`. A secure worker has
`ServiceWorker`, `ServiceWorkerRegistration`, `ServiceWorkerContainer` and
`NavigationPreloadManager` among its interfaces, as Web IDL's
`[Exposed=(Window,Worker)]` has them; a dedicated or shared worker still has no
`navigator.serviceWorker`.

**A worker is a process's.** Each tab of the example browser is a process, so a
site open in two tabs runs its worker twice, over the one store: what either
keeps in `caches` and IndexedDB the other reads, a registration another tab
changed is read as the next request asks about the scope, and `clients` lists
the clients of the process and no others. A site that talks between tabs
through its worker's `matchAll` finds only its own.

**What is not here.** Push, Background Sync and Periodic Sync: `PushManager`,
`SyncManager` and `PeriodicSyncManager` are not on `window`, and a registration
has no `pushManager`, `sync` or `periodicSync`, which is what a site that
feature-detects them looks for, and the answer it has from a browser with none.
A `<video>`'s and an `<audio>`'s source is the player's to open, so a worker does
not hear it. A navigation's redirects are followed by the network, so a worker
hears the first request of one and not each hop. `clients.openWindow` and `focus`
need a notification's click behind them, a frame with no document of its own
(`about:blank`, `srcdoc`) is no client of its own, and a `Cache` a page holds
reads nothing once `caches.delete()` has taken its name, where a browser keeps it
until it is let go. A site whose scripts are switched off runs no worker either.

**A page keeps its own session history** (HTML 7.4). `pushState`,
`replaceState` and a navigation to a fragment are entries of the
document's, and `history.back`, `forward` and `go` traverse them as a task
that tells `popstate`, and `hashchange` where the fragment differs; only a
step past them is the host's `go`. `navigation` is the same entries through
the Navigation API: `navigate()`, `reload()`, `traverseTo()`, `back()` and
`forward()` fire `navigate`, which a listener may cancel, or `intercept()`
to keep the navigation in the document — its URL changes, its entry is
`currentEntry` and `currententrychange` is told, and the result's
`committed` settles as the entry changes and `finished` as the handlers
do, with `navigatesuccess` or `navigateerror`, so a navigation a
`currententrychange` listener starts aborts only the `finished`. An
intercepted reload keeps its entry, the same object with the same key and
id, and disposes nothing; an entry `pushState` or `replaceState` makes has
no Navigation API state, and a fragment `location` or a link goes to keeps
the one the entry it leaves had. A link followed and an address assigned to `location`
fire it first too, so the host's `navigate` and `onLink` hear only of a
navigation to another document that nothing kept. A form's submission is
planned as a task, as a browser plans it, and fires `navigate` there —
its submitter or the form the `sourceElement`, a POST's entries the
`formData`, a GET's URL the action with the entries for its query — and
the host submits it only where the page let it go.
A submission planned for a navigable takes the place of one planned for it
before, from any form, and so does its navigation to another document by
anything else: a `location` set after a `submit()` aimed at a frame is where
the frame goes, and one form aimed at three frames in turn navigates all
three, as in every engine.
Inside a click on a form's control, or its `requestSubmit()`, the last
submission made is the one that goes, as the click ends, so a `submit()` in a
submit button's click handler gives way to the button's own, whatever frame
each is aimed at; and a box a click listener made a submit button submits
its form as one.
An address assigned, or
a form submitted by a script, while the document is not completely loaded
— its `load` not yet told — replaces its entry, as HTML's navigate has it
with no user activation. `navigation.transition` is the
intercepted navigation's until `navigatesuccess` or `navigateerror` has been
told, and its promises are its own, settling after the method's: its
`finished` fulfils with nothing, and its `to` is the event's destination.
A `precommitHandler` given to `intercept()` runs before the navigation
commits, handed a `NavigationPrecommitController`: `redirect()` sends a
push or a replace elsewhere in the document — another URL, the other of
the two, a state, an `info` — and `addHandler()` adds a handler that runs
after the commit. Only once every precommit handler has fulfilled does the
URL change and `committed` settle; one that rejects aborts the navigation
with nothing of it done, and so do `window.stop()` and a new navigation in
the meantime. Only a cancelable navigate event takes one, and a traversal
is cancelable only where it stays in the document of a top-level window. A
traversal's handlers are called before its `popstate`.
Each entry keeps where the document was scrolled to as it left it, which a
traversal back restores where `history.scrollRestoration` is `auto`; an
intercepted navigation scrolls once its handlers are done — a traversal to
where its entry was, anything else to its fragment or the top — unless the
page asked for `scroll: 'manual'` and calls the event's `scroll()` itself.
A traversal asked for while another is applied, from that one's
`navigate`, starts once that one's tasks have run, its `hashchange` among
them, as HTML's traversal queue takes them one after another.
A frame keeps a history of its own over the frame's URL, and a link, a
form or `window.open()` aimed at a frame by its window's name is the
frame's navigation, which the frame's `navigation` hears and the page's
does not. The frame's first document keeps the window of its initial
`about:blank`, as HTML has it, so what the page set on that window before
the frame loaded — a handler on its `navigation` — is still there, and
the document it came to arrived by a replace. A frame's window has every
`on…` handler the page's has, `onhashchange` and `onpopstate` among them,
and its document has a base URL of its own, from its `<base>` and its
address, which its `navigation.navigate()` resolves against; an
`about:blank` or `about:srcdoc` document's is the page's.
Its own `WebSocket` and `EventSource` resolve their URLs against that base
too, where the page's resolve against the page's (whatwg/websockets#46).
What its own `MessageChannel` and `BroadcastChannel` make is its document's:
the ports and the channels post and hear nothing once that document is no
longer fully active, its frame taken out or sent to another document (HTML
9.4.4, 9.5.1).
A window opened
at an `about:blank` address with a query or a fragment is at it at once,
with no navigation. A document whose entries and events are disabled (HTML
7.2.6.1) — a frame's initial `about:blank`, a window's, a document of an
opaque origin, a sandbox's or a `data:` one's, and a
frame's taken out of the page — has no `currentEntry`, `activation` or
entries, hears no `navigate`, `currententrychange` or `dispose`, and
refuses `updateCurrentEntry()` with an `InvalidStateError` before it
serializes the state. Taking a frame out of the page aborts the navigation
it has under way as it goes, in the same breath as the removal — its
signal, `navigateerror`, both promises with an `AbortError`, the event
canceled where it is still being told — and rejects the traversals asked
for and not yet begun, which fire no `navigate`; a listener of that
`navigateerror` still reads the frame's entries, and after it a
destination's `key`, `id` and `index` say nothing. Only a frame whose
document has no realm of its own hears this yet. A `file:` page's origin
reads as opaque here too,
and keeps its history, as browsers keep it. A fragment a frame with a
realm of its own goes to loads nothing; the document is at it already.
A frame's history spans the documents it shows: a reload loads its
document again, whatever fragment it is at, and a step to an entry of
another of its documents loads that one, which comes to it at the entry,
with its state, as a `traverse`; what the document before left under way
goes with it, so the next navigation aborts nothing of it, and a reload or
a step that loads nothing — a 204, a download — moves no entry.
A frame of this realm's whose `src` or `srcdoc` the page sets, past its
initial `about:blank`, goes there as a navigation of its own window (HTML
4.8.5, "process the iframe attributes"): its `navigate` first, a push it
did not start, `about:srcdoc` for a `srcdoc`, and the frame loads only
where nothing cancelled it, and as a fragment of the document it shows
where that is all the address changes. A document that declares a refresh,
`<meta http-equiv="refresh">`, is sent where its first directive says once
its seconds are up after its `load` (HTML, "shared declarative refresh
steps"), the page's and a frame's of this realm's alike: a reload, which
`navigate` is told of, where that is its own address, and else a replace.
A `Refresh` header on the response the document came in is a refresh
directive as the `<meta>` is, and comes before it.
A frame's document of this realm's says in `referrer` what referred it, and
where its own refresh or link sends the frame on, that document is the next
one's referrer.
A page's navigation of a frame whose document runs in a realm of its own
— a frame of another origin's, or one with a script — is told to that
realm a task later, as one of its own window's from the page's origin: a
link, a form, `location` or `window.open()` that goes to a fragment of the
frame's document is the frame's `navigate`, a push the page did not
initiate, and one that goes to another document is told to the frame only
where the page is of its origin-domain (HTML 7.4.2.2, "navigate"); a POST
is loaded as it was. With no `session`, the host's own entries before and
after the page's are not in `navigation.entries()`.
**`document.domain` makes two documents of one site one origin-domain**
(HTML 7.5.2, 7.1.1). The setter takes the document's host, or a suffix of it
at a dot that is no public suffix (`tldts` where it is installed and has
loaded, else the last label, as a `CookieJar` has it); it throws a
`SecurityError` for anything else, in a sandbox, for an opaque origin and
for a document no window shows. Two documents are of one origin-domain where
both set the same domain and have one scheme, whatever their ports, or
where neither set one and they are of one origin. So a page and a frame of
its site that both set it reach each other's windows, documents and
elements as a same-origin frame does, and a page and a frame of its own
origin of which only one set it reach nothing of each other, where the
frame runs in a realm of its own. The host
decides this, of what it keeps, and links the realms again at each set: a
window reaches what it may from then on, and an object a page took while the
two were one stays the page's, as it does in a browser. An `about:blank` or
`about:srcdoc` document shares its creator's domain, as it shares its
origin. `document.open()` still asks for one origin, not one origin-domain
(whatwg/html#2282). Not here: `Origin-Agent-Cluster`, which would make the
setter do nothing; a frame with no script, whose document is the page
realm's, which the page reaches whatever either set; and a frame reaching
its sibling through a parent of another origin, which is a number to it.
A `javascript:` URL is no navigation `navigate` hears of (HTML 7.4.2.2,
"navigate"): `navigation.navigate()` refuses one with a
`NotSupportedError` before anything else, and a link, `location` or a
frame's `src` that goes to one runs its script a task later, in the window
of the document shown — the page's in its global scope, a frame without a
realm of its own with the frame's window and document for its globals, as
a script of the frame's runs — and loads nothing. Where the script comes
to a string, a frame's document is made of it as HTML, at the address of
the one it replaces and in that one's entry, under its key with a new id,
and its `load` is told; nothing asks the one it replaces first, so no
`beforeunload`. The page's own document, and a frame's that runs in a
realm of its own, are not replaced by one yet, since no host seam takes a
document of HTML in their place: the script runs and the string goes. It
runs only where the document shown is of one origin-domain with the one
that sent it, so a frame that set `document.domain` runs none of a page's
that did not. A frame's first `src`, as it goes into the document, still
shows `about:blank` and runs nothing.

**The page's history and its frames' are one** (HTML 7.4.1, a top-level
traversable's joint session history). Each entry of the page's and of each
frame's is at a step, the place in time the navigation that made it took: a
push anywhere — the page's, a frame's `pushState` or fragment, another
document loaded in a frame — takes the step after the current one and clears
every window's entries past it, the page's forward entries among them, each
told `dispose`, and a replace keeps its entry's step. `history.length` is how
many steps there are, read from the page or from any frame, and
`history.back()`, `forward()` and `go()` go that many steps from whichever
window asks. A step shows, in each window, the entry with the greatest step at
or before it, so it moves every window whose entry there is not the one it
shows: the page first, whose `navigate` is the only one a listener may
cancel, and canceling it cancels the whole step — what a frame that asked was
handed back rejects with an `AbortError`, and no frame hears `navigate` —
then each frame in tree order, one going to another of its documents loading
it, and the frames inside a document that goes going with it. A window's own
`back()`, `forward()` and `traverseTo()` go to the step nearest the current
one at which the window shows the entry, as browsers step them: a frame's
`back()` steps the frame alone where nothing else moved since, and as far
back as the step its entry was made at where the page moved in between.
Traversals are taken one at a time, so one a `navigate` listener asks for
waits for the `popstate` and `hashchange` of the step it heard. A document
shown again from the back-forward cache finds its frames' entries past the
step it was left at cleared, told `dispose` after its `pageshow`.

What is in it is what the page's realm runs: the page and the frames whose
documents it runs, those with no script, as WPT's `/common/blank.html` is. A
frame whose document runs in a realm of its own keeps a history of its own
still: its steps are not the page's, its `history.length` counts its own
entries, and a step of the page's does not move it. That history starts with
the entries of the frame's documents the page's realm ran before it, and the
page's realm keeps their steps and its first document's, so a sandboxed
frame's `back()`, `forward()` or `traverseTo()` to one of them that would
move the page, where its flags do not let it navigate the top, or another
frame, rejects with a `SecurityError` and tells nothing (HTML, "allowed by
sandboxing to navigate"). Of a frame of another
origin's, the page knows the documents it sent the frame to, each a step as
it asked, a push or a replace, and not those the frame went to by itself. A
frame that goes to another origin and comes back keeps its entries from before
the gap, and the entry of the document it went to: a step to one of them loads
that document again, and its `navigation` shows the entries of its origin
around the current one and none across the gap, so `activation.from` is null
for a step that came from the other side of it. A
document shown again from the host's entries, which no back-forward cache
kept, has its frames' histories start afresh; and the host's own Back and
Forward (`session.go(delta)`) step the page's entries, not the tree's.

**A tab's documents are one history where the host hands them one
session** (HTML 7.4.1). A host makes an `HtmlSessionHistory` for each place
it shows pages — a tab — and hands it to every document shown there as
`scripts.session`; each document it shows with it, in the same `<Html>` or
in one it mounts in its place, is the next of that history:

```tsx
import { Html, HtmlSessionHistory } from '@react-x11/components/html';

const session = useMemo(() => new HtmlSessionHistory(), []);
// each load a document of its own, a reload of the same address included
const [shown, setShown] = useState({ url: start, n: 0 });
const show = (url: string) => setShown(({ n }) => ({ url, n: n + 1 }));
<Html
  key={shown.n}
  source={sources[shown.url]}
  baseUrl={shown.url}
  scripts={{
    session,
    navigate: (to, how) => (how === 'tab' ? openTab(to) : show(to)),
    reload: () => show(shown.url),
    go: (delta) => {
      const to = session.go(delta);
      if (to) show(to.url);
    },
  }}
/>;
```

The host does what it did: load what `navigate`, `reload` and `go` ask for.
The engine keeps the rest. A document's own entries — `pushState`, a
fragment, an intercepted `navigate` — are written to the session as they
are made, with their keys, ids and states; a navigation the page starts to
another document is planned there before its seam is called, and the next
document shown takes the plan: a push drops the entries ahead and adds one,
a replace takes the current entry's place and keeps its key, a reload keeps
the entry, its key, its id and its states, and a traversal makes the entry
it goes to the current one, with its `history.state`. A document shown with
no plan is a push, an address the host went to itself. So `history.length`
counts every entry of the tab; `navigation.entries()` is the run of entries
around the current one whose documents are of its origin, each another
document's with `sameDocument` false; `back()`, `forward()`,
`traverseTo()`, `history.back()` and `history.go()` reach them; and a step
to another document's entry is that document shown at the entry, asked
first with `beforeunload` and then told as a `navigate` — a traversal,
neither cancelable nor one a handler can take, and none at all for an
entry of another origin — whose promises never settle, since the document
they are of goes. Past the ends is nowhere, as in a browser. An entry of
another document whose referrer policy was `no-referrer` or `origin` as it
was left — its response's `Referrer-Policy`, or a `<meta name="referrer">`
in it, one written after it loaded included — has a `url` of null, in
`navigation.entries()` and in `activation.from` (HTML 7.2.6.5), and has it
again once its document is shown; the policy is read each time the
document is left, in a tab's history and in a frame's alike.

The entries a document's own navigations make share a document number
(`HtmlSessionEntry.document`), so a document shown again at one of them, a
reload or a step back to it, has the others as its own: a step among them
is a `popstate`, not a document. The host's own Back and Forward are
`session.go(delta)`: it answers the entry whose `url` to show, which the
next document is at, or null where there is none, or where the entry is
one of the document shown now, which goes there itself, as `history.go`
would. `session.reload()` and `session.replace()` say the next document is
a reload of the current entry, or takes its place, and `session.push()`
that it is a new entry whatever the page planned and did not go through
with — an address typed. `entries`, `index` and `current` are the history
as a host draws it, a Back menu say.

**A host follows the history, and keeps the history of what runs no
scripts.** `session.onChange(listener)` tells the host each change a
microtask after it, once for the changes made in between — a document
shown, and what a document's own navigations write, `pushState` and a step
among its entries included — and answers the way to stop. What a host
draws from the history follows it from there: an address bar that moves
with a single-page app's routes, and a Back button that goes back one of
them rather than off the site. A document shown with no scripts running
in it — JavaScript off for its site — never reaches an engine, so the host
says it was shown: `session.show(url)` makes it the next of the history as
an engine would, by the navigation planned for it or as a push, and
answers its entry, and `session.show(url, () => policy)` reads its
referrer policy as it is left, which no engine is there to read; `session.fragment(url)` adds an entry of its own for a
fragment followed in it, as a fragment navigation does; and
`session.go()` to one of its entries moves there at once and answers null,
for the host to scroll. A host that keeps the history somewhere that
outlives what shows the documents — a browser whose tab's page runs in a
process that can end — makes the session again from what it kept:
`new HtmlSessionHistory({ entries, index })`, each entry its `url` and,
where kept, its `key`, `id` and `document`, entries of one `document`
being one document's again.

```ts
const session = new HtmlSessionHistory();
const stop = session.onChange(() =>
  setToolbar({
    address: session.current?.url ?? '',
    back: session.index > 0,
    forward: session.index < session.entries.length - 1,
  }),
);
// a page with JavaScript off, shown, and a fragment link followed in it
session.show('https://example.com/guide');
session.fragment('https://example.com/guide#install');
```

The example browser runs a tab this way (`examples/browser/page.tsx`): the
session lives in the tab's page process, every document the tab shows is
handed it or shown to it, and the browser's toolbar is drawn from what
`onChange` reports.

**A document shown hears how, and the one it replaces where it goes.**
`navigation.activation` is the navigation that showed it: its current
entry, its `navigationType`, and in `from` the entry it came from where
that one is of its origin — the entry among its entries, the current one
for a reload, and for a replace one standing for the entry it took the
place of. The document it replaces hears `pageswap` (HTML, "fire the
pageswap event") once its frames' documents have gone and before its own
`pagehide`: its `activation` is its current entry in `from`, the entry the
navigation goes to — the current one for a reload, the entry among its own
for a traversal, and for a push or a replace one of no list yet, `index`
-1, with the new entry's key and id — and the type, where the new document
is of its origin and the session is the host's, and null otherwise, as it
is with no session. And every document hears `pagereveal` once, at its
first frame after the scripts the parser met have run — before that
frame's `requestAnimationFrame` callbacks, as a browser's first "update the
rendering" tells it. `<Html>` lays a document out and draws it before any
of its scripts runs, so what a browser draws after the event this draws
before it. The `viewTransition` of both is null.

Where a document opts in with `@view-transition { navigation: auto }`
(including inside `@layer`, and inside `@media` or `@supports` only while
the condition holds; by layer order among competing rules — a later named
layer wins, unlayered over any — and the last rule winning whether or not
it says `navigation`), a same-origin navigation's `pageswap` and the next
document's `pagereveal` carry a `ViewTransition`, with the winning rule's
`types` on each side. `pageswap` runs before the old state is captured, so
a listener can still set `view-transition-name` or skip the transition.
The next document has one only where the one it left captured its old
state (CSS View Transitions 2, "inbound view transition params"): that one
opted in as it went, had been revealed, was not reloading, was not held in
`pageswap` past four seconds and was not skipped there, and the next is of
its origin — a sandbox's opaque one is not —, opts in itself, is revealed
within four seconds of the capture, and has a viewport of the size the old
one had. A navigation that overtakes another takes nothing of what the
other captured.
The old state's pictures are handed across with it, so the new document's
transition runs from them, its rendering showing the old document until
its new state is captured.
A frame's documents run one too, where the page sends the frame from one
of its origin's documents to another.
Also not yet: where a document was scrolled to restored when it is shown
again, and its `history.scrollRestoration`, which are its own; a traversal
the host starts with `session.go` told as a `navigate` in the document it
leaves, which `handle.beforeUnload()` asks the rest of; and a frame's
history in the tab's.

**A document a navigation leaves hears it go** (HTML 7.4.2.4). Shown, it
hears `pageshow` after its `load`, and a frame's after its frame's `load`
in the page too, as every browser tells the three. `readystatechange` is
told at the document at each change of `readyState`, to `onreadystatechange`
as to any listener. A `navigate()` that takes a document to another keeps
its promises as they are once that one is shown, never to settle. One still
under way as a frame running a realm of its own is taken out of the page is
aborted, its promises rejected. A navigation to another document that
the page starts — a link, a form, `location`, `navigation`, `history` past
its own entries, `reload()` — asks it first, after its `navigate`:
`beforeunload` at its window and at its frames', and the navigation stops
only where one canceled it or gave it a `returnValue`, the user has pressed
or typed in the page, and `promptToUnload` answers to stay, so a page
nobody has used is left whatever it asks. One the host starts is asked
through the handle's `beforeUnload()`. As it goes — its `<Html>` unmounted
or handed another document, a frame given another or taken out of the
page — its frames' documents and then it hear `pagehide`, with `persisted`
false, since nothing is kept to be shown again, `visibilitychange` to
`hidden`, and `unload`, each under the script timeout, with `beforeunload`
before them where nothing asked as its navigation started; what they
change is drawn nowhere. One its session keeps to show again is hidden
instead, and never unloads (below). While it unloads, and after, it goes nowhere: an
address assigned is dropped, and `navigation`'s methods are refused with an
`InvalidStateError`, after the URL and the state they are handed are
checked, as a detached frame's are. Its scripts stop with its engine, so a
timer it sets as it goes never fires. Not yet: `navigator.sendBeacon`,
whose request would have to outlive the document, and a page in a tab the
host puts behind another, which stays `visible`.

**A session with a back-forward cache keeps the documents a tab left, and
a step back shows one again as it was** (HTML 7.4.1, "bfcache"). Made with
`new HtmlSessionHistory(undefined, { backForwardCache: n })`, a session
keeps up to `n` of them — Chrome keeps six on the desktop — the one left
longest ago going first, and one no entry is of any more going as soon as
that is so: a push from an earlier entry drops the entries ahead, and the
documents they were of. A document is kept where its scripts run, it has
loaded, and it holds no WebSocket or peer connection open, its own or a
worker's, which its server or its peer would see held. A WebTransport
session does not keep it out, as its spec has it and as Chrome and Safari
Technology Preview do, where Firefox does not pass WPT's test of it: the
session ends as the document goes in, after `pagehide`, a worker's and a
frame's with it, and once the document is shown again its `closed` rejects
with a `WebTransportError` whose `source` is `"session"`, and `ready` with
it where the session was still opening. As it is left it hears `pageswap`,
then `pagehide` with `persisted` true and `visibilitychange` to `hidden`,
its frames' documents first, and no `unload`: a page that listens for one
is kept all the same and never hears it, as HTML has it and Chrome and
Safari do (Firefox keeps such a page out). Then nothing of its runs — no
task, no timer, no message, no script — and what its timers, its network
and its workers ask of it waits, a timer that fires again or a frame
waiting once. Its workers stop with it, as HTML has them, and go on from
where they stopped: a worker's timer, or a thread still starting, opens
nothing while the document is kept. A task already under way as it was
left runs to its end, and a WebSocket that asks for lets the document go,
nothing opened; a WebTransport session it asks for is not opened either,
and fails as the document is shown again. A step to one of its entries, by
the page's `history` or
`navigation` or the host's `session.go`, shows it again: it reads the
session as it is now — `navigation.entries()` with the entries the
documents shown meanwhile made, `navigation.activation` a `traverse` from
the entry it was left for, and its own entries that went disposed, in a
task after — hears `visibilitychange` to `visible` and `pageshow` with
`persisted` true, then what waited, in order, and `pagereveal` at its next
frame. Its DOM, what was typed into it and its scripts' state are as they
were: nothing is loaded or run again. One let go from the cache goes as
it is, told nothing more. A reload makes the document again, and a
document the host showed with no scripts (`show()`) is never kept.

The documents are the host's to keep mounted: the session holds a kept
document's scripts, and its `<Html>` holds its DOM and its layout. A host
gives each document an `<Html>` of its own, keeps those of the documents
in `session.kept` mounted and hidden, and shows the one the current entry
is of: `session.go()` answers null for a step to a kept document, which is
shown again once the code that asked is done, and the host hears of it
through `onChange` — the current entry's `document` is the kept one's. A
host learns each document's number as its scripts start, as the current
entry's once its `<Html>` is in; where it loads one under a number it
knows, a reload's or a step's to an entry no document is kept for, that is
the entry's `document`. And it unmounts a document neither shown, current
nor kept, once the one taking its place is in, so that it is told where it
goes, and kept, as it goes.

```tsx
const session = useMemo(
  () => new HtmlSessionHistory(undefined, { backForwardCache: 6 }),
  [],
);
// a document an <Html>: { n, url, number }, the number its session's
const [tab, setTab] = useState({ docs: [{ n: 0, url: start }], shown: 0 });
const seq = useRef(0);
const load = (url: string, number?: number) => {
  const n = ++seq.current;
  setTab(({ docs }) => ({ docs: [...docs, { n, url, number }], shown: n }));
};
const go = (delta: number) => {
  const to = session.go(delta);
  // null: the document is kept, and onChange shows it again
  if (to) load(to.url, to.document);
};
// as onChange reports: the number of the document that came in, the one
// the current entry is of shown, and those not kept unmounted
return tab.docs.map((d) => (
  <Html
    key={d.n}
    source={sources[d.url]}
    baseUrl={d.url}
    style={d.n === tab.shown ? { flexGrow: 1 } : { display: 'none' }}
    scripts={{ session, navigate: (to) => load(to), go }}
  />
));
```

The WPT runner keeps one so for each window a test runs in or opens
(`scripts/conformance/testharness.tsx`'s `Tab`, its `follow` the
`onChange` half), and the example browser for each tab
(`examples/browser/page.tsx`). The browser adds two things a host whose
navigations can overlap needs. A document on its way in that another
overtakes before it has come into the session is unmounted at once, as is
the one a reload makes again, or it would come into the session after the
document that overtook it. And a kept document's requests are held while it
is hidden: nothing new it asks for goes out, what `<Html>` had waiting for
the network is asked for again once it is shown, and what was already on
the wire finishes, its answer handed over once it is shown.

**A script's animations are drawn where the page's timing has them.**
`animate()` and `new Animation(new KeyframeEffect(…))` keep an animation's
timing, its `playState`, `currentTime`, `playbackRate` and `finished`, and
tell its `finish`, `cancel` and `remove` as a browser does, so a page that
hides a panel `onfinish`, or waits on `finished` to go on, goes on. Each time
its effect or where its time is changes — `play()`, `pause()`, a seek, a
rate, `finish()`, `cancel()`, new keyframes or timing — the page's realm
tells `<Html>` (the handle's `setScriptAnimation`), and `<Html>` samples its
frames on the clock it runs CSS's animations on, from the time it was told,
and applies them at the animation origin above every CSS animation, in the
order the animations were made (Web Animations 1, 5.4.2). So a panel that is
`opacity: 0` in its sheet and faded in with `fill: 'forwards'` ends drawn at
1, a slide is drawn moving, a paused one is held where `currentTime` set it,
and a cancelled one leaves the element its own style. The delay, the end
delay, the iterations and where they start, the direction, the effect's
easing and each frame's are Web Animations' (4.8 to 4.11), and a property a
frame leaves out at either end is the element's value under the CSS
animations. An effect or a keyframe whose `composite` is `add` or
`accumulate` puts its values on top of what is under them — the element's
own style, or the animations under it in their composite order — and a
track that leaves an end out takes that value there; `iterationComposite:
'accumulate'` adds the last frame's value again at each iteration (5.4.4,
4.4.9). Numbers, lengths and colours add part by part, a transform list
added goes after the one under it, and a value that cannot be added
replaces the one under it. `commitStyles()` writes what the effect comes to now, under the
animations made after it, into the `style` attribute
(`scriptAnimationValues`), of the document as the script left it and the
animation where a `finish()` or a seek in the same task put it, and throws as
a browser does for an element that is not rendered and for a pseudo-element.
Keyframes are read as Web Animations has it (5.2.2): a keyframe-like
object's `composite`, `easing` and `offset`, then its own animatable
properties in code-point order, a page's getter for any other name never
called — the animation and transition properties, `contain`, `direction`,
`text-combine-upright`, `text-orientation`, `unicode-bidi`, `will-change`,
`writing-mode`, a name the style has no property of and a dashed one. A
keyframe's `composite` is its enum, a TypeError where it is none, and a
property-indexed list of them is repeated over the frames as its easings
are; each easing is read as CSS reads it, escapes and all, once every frame
has been, so a bad one throws after a page's getters have all been called.
What a frame's property is given is kept as a string, whether or not the
property takes it, where a browser drops what it does not: nothing here
says whether a value is valid for any property, so one that is not is kept
and does nothing. A finished animation that fills is removed once later
ones on its element cover every property it sets (5.5), a shorthand
counted as its longhands, which tells `remove`, so a page that fades a
panel in and out with a new animation each time does not keep them all;
`persist()` keeps one. That is done after the call that made one
replaceable and at each frame, never during the call: `b.finish()` leaves
`a` active until the next microtask. Two that end at the same moment finish
by timers of their own here, where a browser finishes both in one update,
so one is replaced only once the other's timer has run. `getComputedStyle`
reads an element a script animates at that moment rather than at the last
frame, and one no effect targets any more at once. `getAnimations()` lists
the element's own, a pseudo-element's where `pseudoElement` names one —
CSS 2's single-colon four taken as theirs, and a SyntaxError for what names
none — and with `subtree` its pseudo-elements' and its descendants';
the pseudo-elements a script's animation is drawn on are `::before`,
`::after`, `::backdrop`, `::marker` and a view transition's;
one of infinite duration holds its first iteration for good;
`document.getAnimations()` and a shadow root's list those whose targets are
in them and no other tree; and `document.timeline` answers from the realm's
animations. Under `animate={false}` one that fills
forwards is drawn at its end and any other not at all, as a CSS animation
at rest is.

**A CSS animation is a `CSSAnimation` in `getAnimations()`** (CSS
Animations 2, 4.1), listed before a script's, in its element's tree order
and then its place in `animation-name`. Its state is the cascade's, which
draws it: each time a page lists it, it is read again — its
`animationName`, its effect's timing from the longhands, its play state,
where its time is, its `rangeStart` and `rangeEnd`, and its timeline, the
document's, a `ScrollTimeline` or a `ViewTimeline` as `animation-timeline`
names it, one object for one timeline — and it is the same object for as
long as its run lasts. What a page does to it — a seek, `startTime`,
`pause()`, `play()`, `finish()`, `cancel()`, and on a scroll's timeline
its playback rate, `reverse()` among them — is the cascade's run's as
well, so what is drawn, what `getComputedStyle` reads and the events it
tells follow it; one the page cancelled is listed no longer, and plays
again where the page plays it. It tells `animationstart`,
`animationiteration`, `animationend` and `animationcancel` as an
`AnimationEvent` on the clock's timeline and on a scroll's alike — on a
scroll's, its elapsed time is of a timeline a hundred seconds long, as in
Blink, and the end of its scroller's scroll is in the active phase of one
that ends there. What a style does to one the page holds is its own at once, where the
page asks it anything (CSS Animations 2, 4.2): new, it is play-pending
until the paint that first shows it, with no start time; an
`animation-play-state` that pauses it or plays it again makes it
pause-pending or play-pending, with a new `ready` promise, as `pause()`
and `play()` would; and a style that takes it away — `animation-name:
none`, `display: none` — cancels it, its `finished` rejected. A page's
`play()`, `pause()`, `reverse()` or start time stands over its
`animation-play-state` from then on, where a seek does not; and once a
page replaces its effect or its timeline it follows the page alone.
Its effect's `getTiming()` and `getComputedTiming()` read the cascade as
it stands, a style changed since included, with an easing of `linear`,
since `animation-timing-function` eases each keyframe; and what a page's
`updateTiming()` sets of its duration, delay, iteration count, direction
and fill stands over that longhand from then on, in what is drawn and what
`getComputedStyle` reads at once, as CSS Animations 2, 4.2 has it, while
the rest follow the style. Its `endDelay`, `iterationStart` and `easing`
read back as the page set them and change nothing drawn yet. Its
`rangeStart` and `rangeEnd`, which a page sets, stand over that end of its
`animation-range` from then on in the same way; and on a scroll's timeline
its `startTime` and `currentTime` read its range and its timing as the
cascade has them, a start time its range aligns moving with a style
changed since it was listed.
Its effect's `getKeyframes()` lists its `@keyframes`' frames,
those at one offset and of one easing merged, with a frame made of the
element's style under its animations at an end the rule leaves out.
`getComputedStyle` answers the `animation-*` longhands and
the `animation` shorthand, which is `''` where a timeline or a range is not
the initial one, and an `auto` duration as `0s` on the document's timeline
and `auto` where it may be a scroll's. `el.style.animation` is kept as its
longhands, the timeline and the range set back with them, and read back
from them; and each `animation-*` longhand, `animation-composition` and
`animation-range-start` and `-end` take only a list of what they take, as
the cascade reads them, a value that is none leaving the declaration as it
was. A `@keyframes` rule is a `CSSKeyframesRule`, dropped from its
sheet where its name is `none`, `default`, a CSS-wide keyword or no
identifier or string. Its `cssRules` are `CSSKeyframeRule`s, a keyframe
dropped where a selector is outside 0% to 100% and `keyText` read as `0%`
for `from` and `100%` for `to`, and a keyframe's `style` holds none of the
animation properties but `animation-timing-function` and
`animation-composition`, whatever a shorthand after them says; a frame's
`animation-composition` is how its values composite onto what is under
them (CSS Animations 2, 4.3). A page
renames it, edits a keyframe's selector or style, and adds, finds and
removes keyframes (`appendRule`, `findRule`, `deleteRule`), and the rule is
written again in its sheet, which what runs it animates by.

**An animation is the spec's model, procedure by procedure.** Its start
time, hold time, playback rate and pending playback rate, its pending play
and pause tasks and its `ready` and `finished` promises change as Web
Animations 1 and 2 have them: `play()` is pending, with a null start time,
until its task runs — a microtask later on the document's timeline — and
`ready` resolves then; `pause()` is pending the same way; `finish()` tells
at once; `updatePlaybackRate()`, `reverse()`, `effect.updateTiming()` and
setting `timeline` follow their steps, and an easing is checked and
serialized as CSS has it. `document.timeline.currentTime` is read once a
task, as a browser updates it once a frame, so a page that waits until it
moves waits for a frame. A frame runs the resize steps, the scroll steps
and the media queries' changes of each document the realm runs, updates the
scroll-driven animations and the finished state, dispatches the CSS
animations' and transitions' events each document owes, then runs
`requestAnimationFrame`'s callbacks in a task after that one's microtasks
and events — the page's, then each frame's in tree order. The scroll steps
tell each scroll container that scrolled since the last frame, in the order
they scrolled, and what a `scroll` listener scrolls is told at the frame
after, as browsers do; a transition's `transitionrun` comes at the first
frame after the change that made it, before its paint has started it.
A `CSSTransition` a page holds is pending, with no start time, until the
frame after the change that made it, its `ready` resolved there; a style
that takes its run away — a property no longer named, a new end, an element
no longer displayed — cancels it, its `ready` rejected where it was still
pending; and one the page cancelled runs again where the page plays it.

**A scroll timeline is how far its source is scrolled** (Scroll Animations
1): `ScrollTimeline` along its axis, and `ViewTimeline` as its subject
crosses the scroll container nearest it that scrolls along its axis
(the axis resolved against the nearest one), from `cover 0%` to
`cover 100%`,
with its insets — `auto`, as one not given is, the scroll container's
`scroll-padding` on that side — with the subject where layout placed it,
no transform on it or between it and its scroller moving it, and for a
subject in sticky boxes, each of its ranges from the scroll at which an
edge of it crosses an edge of the scrollport as the boxes actually move
it — held at their insets as far as their containing blocks let them, and
then on with the scroll.
A `ViewTimeline`'s `getCurrentTime(name)` is where its subject is in that
named range, `scroll` among them, as a percentage of it, and null for a name
that is none or an inactive timeline.
A frame measures each
again, and a page reads the time the last frame had until the next: a
script that scrolls, or that changes what the source holds, reads the
time it had, as an animation on it is drawn.
An effect's `delay` and `endDelay` may be such a percentage, of the span its
timeline runs it over, which an `auto` duration fills less those delays,
and a CSS animation's is drawn so too (Web Animations 2, 4.2); on the
document's timeline one counts for nothing.
A script's animation played or paused on one runs its pending task at the
next frame, once the timeline has taken up the scroll, so one played straight
after a scroll is ready at where that scroll put it.
Their times, and an
animation's on them, are
`CSSUnitValue` percentages — `CSS.percent()`, `CSSNumericValue.parse()` and
the rest of Typed OM's numbers are there, each with the type its units make,
added and multiplied as CSS Typed OM 1, 4.3.3 has them and a TypeError where
they do not go together, its sum value what `to()` and `toSum()` convert
through, and a `calc()` parsed as Chrome reifies one, a `CSSMathSum` even
where it comes to one term. The transform components are there as well,
`CSSTranslate` to `CSSMatrixComponent` in a `CSSTransformValue`, each
argument held to the type its function takes and each component its
matrix; and `CSSStyleValue.parse()` reifies a value for a property it
takes, a transform list its components. A value with a `var()` in it is a
`CSSUnparsedValue` of strings and `CSSVariableReferenceValue`s, an image a
`CSSImageValue` and a shorthand a `CSSStyleValue` as written. An element's
`attributeStyleMap` and a rule's `styleMap` are its `style` as a map, which
set a value only where the property takes it — a numeric value's type held
to the property's through a `calc()` of it, which is also what keeps one out
of the property's range — and append only to a list-valued property. What numbers a property takes as all of its value, and which of them its
range holds below nought, is a table of the properties Typed OM 1 knows
(`typed-om-numbers.ts`): a number of a kind a property does not take is a
TypeError, as a time on `backdrop-filter` is. A CSS-wide keyword reads as a
keyword whatever the property, a colour's name as a `CSSStyleValue` where
`currentcolor` is a keyword, and a family's names, a counter, a grid line or a
`vertical-align` as a `CSSStyleValue`, which Typed OM 1 has no class for. The colour classes are there as well, `CSSRGB` to `CSSOKLCH` and `CSSColor`,
each holding a channel to what its function takes — a bare number the fraction
a percentage is, or the number or the degrees it is, by the channel, and
anything else a SyntaxError — and `CSSColorValue.parse()` reads a function's
channels as written, a name or a hex colour as `rgb()` numbers, and a system
colour as a keyword. So is an
element's
`computedStyleMap()`, which reifies its computed values: a number, a
dimension or a percentage a `CSSUnitValue`, a name a `CSSKeywordValue`, and
anything else a `CSSStyleValue` that reads as written. They are computed
values where `getComputedStyle` has resolved ones, so an inset of `auto` on a
positioned box is `auto`, a margin of `10%` is `10%`, and an inset `anchor()`
the length its layout came to.
A custom property's value is a `CSSUnparsedValue` where it is not
registered, or is registered as `*`, and otherwise each item of what its
syntax matches is reified as that component's type is, a `<length>` a
`CSSUnitValue`, a `<custom-ident>` a keyword, an `<image>` a `CSSImageValue`,
whether `@property` or `CSS.registerProperty` registered it.
Nothing of it can be set — and an animation's timing is
normalized to its attachment range, which `rangeStart` and `rangeEnd` name
(`contain 10%`, `{ rangeName, offset }`, an absolute length). Its start
time aligns to the range at each frame until a page sets one, and it is
drawn held at its time, told again at each frame its scroll moves it.
`block` and `inline` are its source's axes, in the source's writing mode,
and the viewport's in the document's principal one, the `<body>`'s where
no containment keeps it to the body; and its time counts from the
source's scroll origin, at the right of an `rtl` or a `vertical-rl`
scroller, the bottom of a `sideways-lr` one and the far end of a reversed
flex box, where its offsets are negative.

What is not drawn: `composite: 'add'` and `'accumulate'` are drawn as
`replace`; a pseudo-element other than `::before` and `::after`; and on
macOS an element a script animates stays on the document's clock rather
than going on a layer of the render server's, since a layer's frames are
sampled ahead from a cycle that a page's script may seek, pause or cancel
at any time.

**A page's XML is read as XML.** `DOMParser` takes `text/xml`, `application/xml`,
`application/xhtml+xml` and `image/svg+xml`; what is not well-formed is a
document holding a `parsererror`. An element's attributes keep their case
outside HTML, `getElementsByTagName` matches as it is written, an internal
subset's entities and `<!ATTLIST>` defaults are read, and CDATA sections and
processing instructions are nodes. `XMLSerializer` writes a node back, declaring
what nothing around it declares. `document.evaluate`, `XPathEvaluator` and
`XPathResult` are XPath 1.0 over the tree, on the host (`src/html/scripts/xpath.ts`),
with the page's resolver asked for each prefix as the expression is compiled, not
as it runs. `innerHTML` reads and writes XML in an XML document, a `SyntaxError`
where what it is given is not well-formed, and XSLT is not here.
`setHTMLUnsafe` and `setHTML` read HTML in any document, as HTML's fragment
parsing algorithm is theirs whatever the document is.

**The page's selection is the reader's** (Selection API 2). What the
reader selects in the document — a press and a drag, a double click, Ctrl+A
— is what `getSelection()` answers the next time the page reads it, as a
range between the text nodes it covers; and a range the page selects
(`addRange`, `setBaseAndExtent`, `selectAllChildren`) is drawn and copied
as the reader's is. A caret the page puts somewhere is no selection of
the reader's, and leaves theirs none; and the reader's going away — at a
press, at a key — leaves the page's as it was, so an edit at a caret is
made where the page has it. In an editing host that has the focus, the
caret is drawn, as a browser draws it: a line as tall as the line it is
on, or at the start of the content of a block with no text, in the
element's `caret-color` (its text's colour for `auto`, nothing for
`transparent`, which is how CodeMirror hides it to draw its own),
blinking at the desktop's rate (`useDesktopSettings()`, solid where it
asks for a still caret), while the window has the keyboard. It is drawn
over the document after everything else, so a blink repaints its
rectangle and nothing more, and something the page draws over the host
does not cover it. A selection's direction is not the reader's to
tell: one read back is forward.
A selection from one tree into another — a shadow tree and the document, or two shadow trees — keeps its two points: `getComposedRanges()` answers them, each in a shadow tree not handed in taken to its host's tree, and the selection is drawn between them, while `getRangeAt(0)` is collapsed at the later one, as the Selection API has it.
`caretPositionFromPoint` and `caretRangeFromPoint` answer where a press at the point would put the caret, from what is hit there first (CSSOM View 6): in a text field its own text, an offset into what it shows where its widget is mounted, and 0 for `caretRangeFromPoint`, as Firefox has both; a media element's place in its parent; a canvas, and what an inline drawing draws but its text, at 0; and the text nearest the point otherwise.
A position in a shadow tree is its host's place in the host's parent, but where the tree holds one of the `shadowRoots` the page names, and a document with no window has no viewport to answer from, and answers null.
`elementFromPoint` and `elementsFromPoint` take a point of the asked document's viewport: a frame's document's is the frame's, hit-tested in the view that draws it, and a document no frame shows, or one with no root element, answers null and an empty list.
`modify()` moves or extends the focus by a
character or a word through the text the document draws, past white space
it collapses and on from one element's text into the next's, as an arrow
key moves a caret.
By a line it goes to the nearest line below or above, wherever its box is, into a table's caption or cell and out again, and onto a flex or grid item's, at the same place across.
A line in a vertical block is one across the page, the way the block stacks them.
By a paragraph it goes a line at a time until it is in another paragraph, past a `<br>` or out of its block, and by a line's boundary to where its line begins or ends: to the left is the end in a block that runs right to left.
A move never leaves the editing host the focus is in.
A sentence, and a paragraph's or the document's boundary, move nothing yet.
A text field's selection is its own widget's, as below.

**A view transition draws its tree of pseudo-elements** (CSS View
Transitions 1). `document.startViewTransition()` captures the old state
at the next frame and calls its update; once what the update returns
settles, it captures the new state, is ready, and `<Html>` draws its tree
until its animations are over, when it is finished.

- **What a state captures.** Each element with a `view-transition-name` and
  a box is captured by that name, the root element among them by the user
  agent's `root`. `auto` makes a name of the element's `id` — one every
  element of that `id` shares, and not the `id` itself, so no rule written
  as `::view-transition-group(the-id)` reaches it — where the rule that
  set it is of the element's own tree; through `::part()`, and for
  `match-element` and an `auto` with no `id`, the name is the element's.
  A name or classes a shadow tree's sheet sets are no document's, and
  capture nothing (CSS View Transitions 2, 3.1). The old state is the
  element's border box, where it is from the viewport's corner — its
  transform and those around it included — and a picture of it and all it
  holds, as laid out, with its opacity, filter, mask and clip, past its
  border box as far as it draws and the viewport reaches again, leaving out
  the elements in it captured on their own. A named element is a stacking
  context, as in a browser. An inline element's border box is the box
  around its fragments, and it is captured alone: its text is laid out and
  painted apart from the lines it is on, as an inline box an inset moves
  is, so the block around it is captured without it.
  A frame in it is captured as its document is drawn, its own transition
  included, and what the host mounted over it shows nothing until the
  transition is over, since the transition is drawn over everything; it
  still takes the input that reaches it, as a browser's frames do.
- **The tree.** `::view-transition`, in the top layer over everything, holds
  a group for each name, in the order the names were found: the old
  state's, the root's first, then the new state's, each state's in the
  order the document paints the elements it names (7.4), so a `z-index: 1`
  element's group is over those of the elements after it. Each group holds an
  image pair, which holds an old image and a new one where the transition
  has each. These are boxes styled by the user agent's sheet and the page's
  rules, a name or a class in a selector's argument counting as a type
  selector and `*` alone as none; `\*` is the name `*`, which a
  `view-transition-name: \*` element has, and as specific as any. Under
  them is what the transition gives each: a group is its element's size
  and is placed where it is, animated from where it was by a `@keyframes`
  of its own, and the images fade — across where it has both, out or in
  where it has one. The old image draws its picture; the new image draws its element
  as it is now, at every paint. Each is a replaced element whose natural
  size is its element's border box, so `object-fit`, `object-position` and
  `object-view-box` fit the picture to the image's box as they fit an
  `<img>`'s, what the element drew past its border box scaled with it; a
  picture that is scaled is drawn over whole pixels, its edges rounded, as
  a browser snaps a replaced element's content. Its own `overflow` is
  `visible`, so `object-fit: none` in a smaller box shows all of its
  element, and an `overflow` that clips cuts the picture at the image's
  padding box, or its overflow clip edge with `overflow-clip-margin`,
  rounded as its corners are.
  An element the tree draws is a hole where it is laid out, to the
  pointer as much as to the eye: `elementFromPoint` over it is what is
  behind it, or the pseudo-element over it, which is its originating
  element's, the root's or a scope's.
  The element itself is a hole where it is laid out, and with the root
  captured, the canvas is too. The old and new images are added to each
  other (`plus-lighter`), so at any point of their fade they come to the
  element; and the tree is styled again as the root element's attributes
  change, a class a page sets on it among them.
- **Timing.** The tree's animations run on a timeline of their own, and the
  transition is finished once they are all over, which one paused or
  without end never is. A page's own animation of a pseudo-element —
  `animate()` with a `pseudoElement` of `::view-transition-group(name)`,
  its argument trimmed and its parenthesis closed as CSS reads it — is
  drawn over the tree's, and keeps the transition going while it runs or
  is paused, asked at the end of a frame, after its callbacks.
- **`:active-view-transition`** matches the root element while a transition
  is active, and `:active-view-transition-type()` while it is of one of the
  types named, as its `types` change; a type named `none` or starting
  `-ua-` makes the selector none.
- **Rendering held while the update runs.** The old state is captured at
  the frame after `startViewTransition()`, once its animation frame
  callbacks have run and before what they changed is drawn. From there
  until the new state is captured, the document's rendering is suppressed:
  no animation frame callback runs, what `<Html>` draws is the whole
  document as the old state was captured, an animation made in the update
  does not start until then, and a press anywhere is the root element's.
- **Skipping.** `updateCallbackDone`, `ready` and `finished` settle in the
  specification's order. A transition is skipped by one started while it is
  active, by two elements sharing a name, by an update that throws or never
  settles (after four seconds), by `skipTransition()`, and by the window
  taking another size between the old state's capture and the new one's,
  or at any frame while it animates: a `resizeTo()` in the update is heard
  as the new state is captured, not as it is asked, so `finished` waits
  for the update as the specification has it. A window that has no size
  yet, a popup before its first frame, is captured at its first frame that
  has one. One started in a document no longer fully active — a removed
  frame's — is skipped as it is made, with `AbortError`, its types kept.
- **Lifetime.** `waitUntil(promise)` holds `finished`, and the tree, until
  every promise it was handed has settled, fulfilled or rejected (CSS View
  Transitions 2). A rejected `ready` or `updateCallbackDone` that the page
  reads nowhere is an `unhandledrejection`, and so is the `finished` that
  follows it, as Chromium tells them; one of a removed frame's is not, as
  its realm is gone. A callback made in a frame that has since been removed
  is still called, since the frame's globals are the page's here, where
  Chromium skips it with `AbortError`.
- **Elsewhere.** `types` is a set of strings, and
  `document.activeViewTransition` is the one running.
- **Script.** `getComputedStyle(root, '::view-transition-group(name)')`
  answers each part's style from its box while the tree is drawn — the
  transition's own styles and animations in it — and from the rules alone
  wherever it has no box — inside the update callback, before or after a
  transition, for a name it never had — with nothing a transition gives a
  part it generates, as Chromium does.
  The tree's CSS animations are `CSSAnimation`s in `getAnimations()`, with
  their pseudo-element. A frame's document's transition is its own and is
  drawn by the frame's view.
- **Scoped to an element** (CSS View Transitions 2).
  `element.startViewTransition()` runs a transition of what the element
  holds: its names are found inside it, its `::view-transition` hangs off
  the element and covers its padding box, a stacking context drawn over all
  the scope holds whatever their `z-index`, styled by `#scope::view-transition`,
  and its groups are placed from the padding box's corner. The element is
  the transition's `transitionRoot` and has it as its
  `activeViewTransition`; for its length it computes
  `view-transition-scope: all` and lays out with layout containment. Each
  element has a transition of its own, beside the document's and any
  other element's, and one started on the root element is the document's.
  One started on an element with no box that can hold the tree — none, an
  inline box, `display: contents` — is skipped with `InvalidStateError`.
  What it does not do yet: hold the element's rendering while its update
  runs, keep the element at the size it had while its children change,
  and hit-test through its captured parts.
- **Nested groups** (CSS View Transitions 2, 3.3). `view-transition-group`
  puts an element's group in the group of a named element around it:
  `contain` holds the groups of the named elements in it, `nearest` goes
  in the nearest named element's, a name in the group of the element
  around it of that name (and holds what is in it, as `contain` does), and
  `normal` in the nearest group that holds what is in it, or at the top.
  `none` is at the top, as Chromium takes it. Such a group holds
  `::view-transition-group-children(name)`, after its image pair, with a
  transparent border as wide and as round as its element's — animated from
  the old element's to the new's — and a group in it is placed from its
  padding box, so `overflow: clip` there clips what is nested as the
  element did. A group that only the old state had is placed against
  where its container was, as Chromium places it. The new state's
  nesting wins where the two differ.

**A list is live, as the DOM has it.** `childNodes`, `children`,
`getElementsByTagName`, `getElementsByClassName`, `getElementsByName`, a
form's `elements`, a select's `options` and `selectedOptions`, a table's
`rows` and the document's `forms`, `images`, `links`, `anchors` and `scripts`
hold what the tree holds when they are read, and an attribute hands out the
same list each time. `querySelectorAll` holds what it found. None of them is an array:
`Array.isArray` says no, `Array.prototype.slice.call` gives a plain array, and
a `NodeList` has `forEach`, `keys`, `values` and `entries` where an
`HTMLCollection` has only its iterator. A `<select>` itself has no indexed
properties yet, so `select[0]` reads nothing where `select.options[0]` does.

**A page's custom elements are its own** (HTML 4.13): `customElements`
defines them, upgrades the ones already in the document and runs their
callbacks as elements are put in, taken out, moved or given another
attribute value, as a browser runs them, before the DOM method that made the
change returns. GitHub's pages start their React apps from a `<react-app>`'s
`connectedCallback`, and draw their content clipped away until the app
reveals it.

A page can also make **scoped registries** (`new CustomElementRegistry()`,
HTML 4.13.4).

- **Where a registry applies.** An element, a shadow root or a document has
  its own registry. `createElement`, `createElementNS` and `importNode` take
  one in their options, and `attachShadow` takes one in its init.
  - A shadow root has its document's registry by default, whatever its
    host's.
  - A declarative one written with `shadowrootcustomelementregistry` has
    none until a page's `initialize()` gives it one. `initialize()` takes
    any node, and gives its registry to the document or shadow root it is
    and to every element in its tree that has none, leaving one that has a
    registry its own; the window's own registry is never a document's by
    it.
  - A clone of a host whose shadow root is clonable — `shadowrootclonable`,
    or `clonable` in `attachShadow`'s init — takes a root of its kind with
    a copy of the tree in it, a shallow clone too. An element's
    `ElementInternals` reach its shadow root closed or open.
  - An element keeps the registry it was made with wherever it moves. One
    that moves into another document trades its old document's own registry
    for the new one's.
- **Definitions.** A scoped registry's definitions upgrade only the elements
  whose registry it is, and only in the documents it is associated with:
  each one an element or a shadow root of its was connected in, or
  `initialize()` gave it to an element in. `define()` upgrades them
  document by document in the order each was first associated, not the
  order the documents stand in, and each document in tree order.
- **Frames.** A frame's window has a registry of its own, which defines,
  upgrades and constructs in the frame's document, `new` on a class that
  extends the frame's `HTMLElement` among them. A custom element's
  callbacks run in whatever document it is connected in. An element takes
  NewTarget's prototype as it is when the element is made, and keeps its
  interface's where that is no object.
- **The parser.** Past a script it waited at, and in what a script writes,
  it constructs a custom element the page defined as it meets the start
  tag, before what follows is parsed: the constructor sees no attributes,
  no children and none of the document after it, its attributes come
  after with their callbacks, and its `connectedCallback` runs before its
  children are put in. A constructor that writes into the document, opens
  it or closes it throws `InvalidStateError`. What a stream's later chunk
  and a frame's document hold is upgraded once it is in.
- **`innerHTML`.** It upgrades what it makes in a tree of a scoped registry
  at once, connected or not. Under the window's registry, an element is
  upgraded as it is connected, as Chrome has it.
- **Constructors.** A class with no definition but a scoped one constructs
  nothing, since its `super()` looks it up in the window's registry.
  `new HTMLElement()` throws a `TypeError`, and so does a class whose
  element interface is not its definition's: an autonomous one's has to
  be `HTMLElement`, a customized built-in's its local name's. A second
  `super()` in an upgrade throws a `TypeError` too, as HTML has it now.
- **Prefixes.** `createElementNS` makes a custom element under a prefix,
  giving it the prefix once its constructor has returned, and a copy keeps
  it.
- **Ranges.** `cloneContents` and `extractContents` construct the custom
  elements they copy, in tree order, as they return.
- **`customelementregistry`.** An element the parser makes with the
  attribute has no registry, and so does what it holds. That holds for the
  HTML parser, and for the XML parser.

`setHTMLUnsafe()` parses declarative shadow roots, as the document's
parser does, where `innerHTML` doesn't. An element of an HTML name no
interface has is an `HTMLUnknownElement`.

**A dialog `showModal()` opened is modal** (HTML 4.11.4): `:modal` matches
it, and it is in the document's top layer (CSS Position 4) — drawn over
every stacking context of the page, a box at the greatest `z-index`
among them, and reached by nothing the boxes around it do: no clip,
transform, opacity or filter of theirs, and the viewport its containing
block whatever is around it, so HTML's `dialog:modal` rule centres it
there, as tall and as wide as the viewport leaves room for and scrolling
the rest. Under it is its `::backdrop`, the viewport's size over all of
the page, dimmed a tenth by default and the page's to style — Primer's
search dialog sets its own — inheriting from the dialog. Nothing outside
the last one opened takes the focus, a press or a widget while it is
open: a press around the dialog is its backdrop's, which is the
dialog's, as in a browser, and a field of the page gets no widget,
since a widget is a node of its own over the document, which would be
drawn over the backdrop and the dialog where the document draws neither.
`showModal()` refuses a dialog shown as a popover, and hides every popover
the dialog is not inside, as HTML has it.

**An element `requestFullscreen()` was called on is shown fullscreen
inside the window** (Fullscreen 2): `:fullscreen` matches it, it goes in
the top layer as a modal dialog does, and the spec's UA rules make it all
of the viewport over a black `::backdrop`. `document.fullscreenElement`,
`exitFullscreen()` and the `fullscreenchange` and `fullscreenerror` events
are the spec's. The window itself does not go fullscreen: the host is not
asked. Like `showModal()`, a request hides the popovers the element is not
in, and refuses a showing popover or a modal dialog.
Escape, where the page lets the key be, is a close request at the
window's close watchers (below): it fires `cancel` at an open dialog and
closes it unless that is cancelled.
`close()` and `requestClose()` close one, `toggle` and `close` come in tasks
of their own, and the focus goes back to what had it.
Taking a modal dialog out of the document takes it out of the top layer.
A `::backdrop`'s animations and transitions run, a script's as much as its
rules'.

**A close request closes the last group of the window's close watchers**
(HTML 6.10).
A page's `CloseWatcher`, an open dialog and a showing `auto` or `hint`
popover each take a place on one stack as they open, and Escape processes
its last group, from its last watcher back: a dialog's `cancel`, then its
closing, a popover hidden, a watcher's `cancel` and `close`.
What a page opens with no press or key of the user's since the last joins
the last group, so one Escape closes all of it, and a `cancel` is cancelable
only where the user's activation made its group and has not been spent by a
`cancel` already cancelled, in any window of the page.
`requestClose()`, a script's, is always cancelable.

- `CloseWatcher` has `requestClose()`, `close()`, `destroy()`, `oncancel`,
  `onclose` and a `signal` that destroys it.
- A frame's window has a `CloseWatcher` of its own, on its own document's
  stack, refused once the frame is gone.
- The user's press or key in a frame gives the documents around it, and
  those of its origin in its frames, their activation, across realms.
- Escape a script dispatches, and a `keydown` it cancels, is no close request.
- A key typed while a script has given the focus to a frame is the frame's
  document's, and its Escape a close request at the frame's window.

**`closedby` says what closes a dialog** (HTML 4.11.4), and `closedBy`
reads it: `any` is closed by a press outside it, as well as by Escape;
`closerequest`, the default for a modal dialog, by Escape alone; `none`,
the default for a dialog `show()` opened, by neither.
A dialog Escape does not close is passed over in its group, which goes on
to the watchers before it.

**An `<img>` says what its image came to** (HTML 4.8.4.3). A page hears
`load` once its pixels are in and `error` where the image failed or the
host declined it, on an image in the document and on one in no document —
`new Image()`, a copy, what `innerHTML` made on an element of its own — so a
preload, and the test a page makes for a format, finish. Until then
`complete` is false; once it has come `naturalWidth` and `naturalHeight` are
its size at the density it was chosen at, and `decode()` resolves, or rejects
with an `EncodingError` where there is nothing to show.
`currentSrc` is the URL its `src`, its `srcset` or its `<picture>` selects,
from a microtask after the change that selected it, as HTML has it: a
microtask a page queues after setting a `src`, or after putting the `<img>`
in a `<picture>`, reads the new URL, while the image is on its way as well,
as in Firefox, where Chrome answers nothing until it has come.
An image the document has already, and no `src` at all, read at once. Which image is `onResource`'s to answer as ever: an
image out of the document is asked for like any other, with its `<img>` the
request's `element`, and the document's `load` waits for it, as HTML has
it. Setting a `src` to what it was loads it again, and of two set in one
task only the last is told. What is in a `<template>` asks for nothing, nor
does a document nothing draws.
An SVG `<image>` has the same `decode()`, waiting for what its `href` or
`xlink:href` names, as Blink and WebKit have it, and a new `href` takes
its request over as a new `src` takes an `<img>`'s.
A canvas draws one, makes a pattern of one and makes an `ImageBitmap` of one
as of an `<img>`, tainted by another origin's as an `<img>`'s taints.

**A media element is `:muted`** (Selectors 4, 12.3) where its `muted`
attribute says or a script set `muted`, which holds whatever the attribute
comes to after; `:volume-locked` matches nothing, since a page cannot lock
a volume. It is `:playing` or `:paused` (12.2) as its `paused` is: paused
from the first, but for one with `autoplay`, played by `play()` and paused
by `pause()` and `load()`. It is `:seeking` from a seek until it lands,
`:buffering` while it is playing with too little loaded to go on, and
`:stalled` where it is buffering and three seconds brought nothing — where
the page's requests reach a network, which a media element loads its source
through (see "What a page's script asks of a video" below), and never where
they do not.

**A text field's selection is its widget's** (HTML 4.10.5.2.10). A
script's `select()`, `setSelectionRange()`, `setRangeText()` and the
`selectionStart`, `selectionEnd` and `selectionDirection` setters select in
the `<textinput>` or `<textarea>` mounted for the field. The widget draws
the selection while it has the focus, Backspace deletes it and typing
replaces it, so `onfocus="this.select()"` on a copy-link box does what it
does in a browser. The getters read what the widget holds, which is where
the user left the caret or what they selected. A selection set while no
widget is mounted (a field under `display: none`, or one not laid out yet)
is kept, and the widget mounted next starts from it, as one going away
keeps its own for the next. A value set that changes the value moves the
caret to its end. A change a script makes is told as `select` a task
later, and text the user selects with a key or the pointer is told as
`select` too, as Chrome tells it: a caret moved is not. An input type with
no selection answers null and refuses one, and `select()` also selects in
an `email` or a `number` field. Offsets are UTF-16 code units, as the
DOM's are.

The widget's half is core's (`selectionStart`, `selectionEnd`,
`selectionDirection` and `setSelectionRange()` on its fields,
react-x11#1006), read at run time. On a core without it the widget shows
nothing a script selects, the getters read what a script last set, and
the user's selection is told as nothing.

**A drop-down `<select>`'s menu is its picker** (HTML 4.10.7). Whether it
is down is the document's: the widget drops it as the user presses or
types, or as a script's `showPicker()` asks, and while it is down the
select matches `:open` (and a shut one `:closed`), restyled in place where
that only changes ink, as a hover is. `showPicker()` is refused as HTML
refuses it: `InvalidStateError` for a disabled control, or a read-only one
whose type `readonly` applies to; `NotAllowedError` where no press or key
of the user's is behind it, which a browser calls transient activation and
which lasts five seconds and is spent by the call; and `NotSupportedError`
for a `<select>` that is not rendered. None of them spends the activation.
A date, a time, a month, a week and a `datetime-local` input drop theirs
too ([Date and time inputs](#date-and-time-inputs)). A list box, and an
`<input>` of any other type, whose pickers have no widget here, drop
nothing and are not refused. No focus moves, as none does in a browser.
`navigator.userActivation` says whether the page has been used and whether
the activation is live.

The widget's half is core's (`open` and `onOpenChange` on its `<Select>`),
which `<Html>` learns from the first select it mounts: a core without them
keeps its menu to itself, so `:open` never matches a select, and
`showPicker()` drops nothing.

**A popover is shown and hidden by the page** (HTML 6.12): an element with
a `popover` attribute, by `showPopover()`, `hidePopover()` and
`togglePopover()`, or by a button whose `popovertarget` names it, which
`popovertargetaction` makes show, hide or toggle it. A showing one is
`:popover-open`, and in the top layer as a modal dialog is, centred in the
viewport by HTML's `[popover]` rule, but it blocks nothing around it.
Showing an `auto` popover hides the other `auto` popovers, except those
it is nested in, in the tree or through the button that showed it; a
`hint` popover hides only other hints, and an `auto` popover nested in a
hint becomes one; a `manual` popover hides nothing and is hidden by
nothing but the page. A press and release outside the `auto` and `hint`
popovers hides those it is not in, and Escape hides the last group of
them with the dialogs and the page's `CloseWatcher`s in it.
`beforetoggle`, which can cancel a show, comes first, and one `toggle`
comes in a task of its own for any number of changes before it runs.
Taking a popover out of the document hides it.

**A button runs its `command` at what its `commandfor` names** (HTML
4.10.6, invoker commands): a `CommandEvent` named `command`, with the
`command` and the button as its `source`, is dispatched at the target and
may be cancelled; then a popover is shown, hidden or toggled, and a dialog
shown as a modal one, closed with the button's `value`, or asked to close.
`commandForElement` and `command` reflect the attributes, `command` reading
`""` for one HTML does not know and a custom `--` command as written, and a
`<button>` with either and no `type` reads `type` as `button`. **A `<form
method="dialog">`, or a submitter whose `formmethod` is `dialog`, closes the
dialog it is in** once its `submit` went on, the submitter's `value` its
`returnValue`; an image button's would be the point it was pressed at, which
only the host knows, so it leaves the return value as it was.
What is in the top layer computes to `overlay: auto`, and all else to
`none`, a page's own `overlay` read back where it is `auto` or `none` and
doing nothing (CSS Position 4, 3.2). A transition of `overlay` with
`allow-discrete` holds it at `auto` to its end, so a popover hidden under
one is still drawn in the top layer, in the place it had there, and as
Chrome keeps it: against what showed it, its implicit anchor until it
shows again, where a menu placed by `position-area` had faded out in the
corner, as wide as its own content. A modal dialog closed under one is
drawn so with its `::backdrop`, and is placed as a modal one to the end,
fixed and centred: `:modal` matches it no more as it closes, and Chrome
keeps HTML's `dialog:modal` placement on what is in the top layer. One
nothing holds there reads as what it is straight after its `close()`,
`position: absolute`. Its frames, and its backdrop's, are restyled in
place; the backdrop is beside its dialog in the top layer and in no box
around it, and a frame repaints its ink as well as the dialog's.

A link or a form whose `target` names one of the page's frames is loaded
there; every other one still reaches `onLink` and `onSubmit`, which with
scripts on are told a link or a form only once the page's own `click` and
`submit` listeners have let it go. `onDocument`, `onDomEvent`, `onScript`,
`onParsed`, `onLoaded`, `onElementScroll`, `canvasImage`, `stylesheet` and
`renderEmbedded` are still called or applied, beside the engine's own; a
`false` from either `onDomEvent` cancels. The sheets the page adopts
(`document.adoptedStyleSheets`) go after the application's `stylesheet`,
and the two reach the element as one array for as long as they read the
same: another array restyles the whole document, and each change a script
makes renders `<Html>` again.
A shadow root's (`root.adoptedStyleSheets`) are its tree's alone, after the
tree's own `<style>`s: a sheet may be shared by any number of roots, an edit
reaches each, and a change builds the host and what it holds and leaves the
rest of the document as it was.

Three decisions that look like gaps and are not:

- **It needs a runtime that keeps a page in.** A page's `import()` reaches
  the host's realm unless the runtime calls the context's own callback,
  which Node does only with `--experimental-vm-modules`, and Node 21 to 23
  not even then. So scripts run on Bun, and on Node 20, or 24 and later,
  started with the flag; elsewhere the document is drawn as a browser with
  JavaScript off draws it, and a warning says why. `await
preloadHtmlScripts()` answers which, and loads the engine before the
  first document asks for it.
- **The engine is a chunk of its own.** It is twelve thousand lines of DOM,
  a rasterizer and the rest, reached by a dynamic `import()` the first
  time a document turns it on, so an application whose documents run no
  scripts bundles none of it. What a document reports before it is in —
  its scripts, the end of its parse, its `load` — is kept and run in order.
- **It is not a sandbox against a hostile page.** Node says so of `vm`, and
  [the PRD's threat model](../prd-html-scripts.md) says what is: the
  process. A runaway loop is stopped; a page that sets out to exhaust
  memory or attack the machine is the process's to bound — the example
  browser runs each tab in a `<Frame>` pane with a heap of its own. Turn
  scripts on for documents the application would run the code of anyway.

Turning `scripts` on or off makes a new document, as a browser reloads a
page for its switch.

**`execCommand` is the W3C editing specification's**
([execCommand](https://w3c.github.io/editing/docs/execCommand/)): every
command it defines, `bold` to `insertHTML`, links, lists, `formatBlock`,
alignment, indentation and `styleWithCSS`, by the algorithms of its reference
implementation (`src/html/scripts/editing.ts`), whose outcomes are what WPT's
`editing/run` expects. `queryCommandState`, `queryCommandValue`,
`queryCommandIndeterm` and `queryCommandEnabled` answer as it says, a bold
the caret holds is carried to what is typed next, and each edit is told as an
`input` with Chromium's `inputType` and `data`, with no `beforeinput`, as
Input Events 2 has it. Where the engines differ the specification is kept,
and it is Firefox's: a new style goes outside what is there
(`<i><b>x</b></i>`, where Chromium nests it inside), and Enter at the end of
a host's first line wraps that line too (`<div>ab</div><div><br></div>`).
`selectAll` selects what the editing host holds, as Chromium does, and a
`plaintext-only` host takes text and its deletes and no formatting. Where the
specification predates what the browsers agree on, they are followed: a host
that cannot hold a paragraph, a `<span>` or a `<p>`, breaks its line at Enter;
`insertLineBreak` where white space keeps line feeds puts in a line feed and
no `<br>`; what a `<select>` holds is taken or left whole, and text typed at
one goes after it; a `contenteditable=false` element inside a selection goes
with it; a letter typed at the start or the end of a link goes before or after
it, where a deletion, a key or a script left the caret there, and into it where
it takes the place of what the link held or follows a letter typed there,
while `execCommand('insertText')` there stays in the link as the specification
has it; a delete that joins two blocks whose white space a style makes other
moves the second block's first line alone, up to its `<br>` or a line feed it
keeps, in a `<span>` with that white space, where an element of its own does
not already keep it, and leaves the rest where it was, while a `<pre>`'s
white space, its element's, joins as the specification has it; and a delete
never removes the `<body>`.
A run of white space an edit makes canonical, typed in a rich editing host or
made by `execCommand`, is the sequence Chromium makes and Gecko follows, where
the specification's differs: a no-break space first, alternating, and one
last where a line ends or the count is odd, so three spaces between letters
are `&nbsp; &nbsp;` where the specification makes a space, `&nbsp;` and a
space.
Under `white-space: nowrap` it is the specification's, as Chromium has it.
WPT's `editing/whitespaces/chrome-compat` holds the browsers' sequence, and
`editing/run` takes either.
An insertion at a caret, by a key or by `execCommand`, leaves a run of no-break
spaces around it as it is, where the specification rebalances the whole run
first.
A run with a space in it, which may collapse, is made canonical as the
specification has it.
Of the halves it leaves, a line break rebalances the line it starts, an image
or markup put in rebalances the text before it, ending it with a no-break
space, and a paragraph rebalances neither, as Chromium does and Gecko follows.
A selection that holds a line or a line break and
ends in a block inside the one it starts in is deleted with that block left
whole, the caret at its start, where the specification joins its first line
to the line before. A paragraph inserted where the editing host is
laid out inline is a line break, or a line feed where its white space keeps
them, and one inserted in a `<div>` or a `<p>` laid out inline wraps the line
it is on in a `<div>` and splits that, the element with it. `document.designMode` makes
the document's root element the editing host. In a focused
text field the commands are the field's own edits: `undo` and `redo` its own
history, which a value a script sets forgets, `insertHTML` the markup's
text, no line broken in a single-line one, and `cut` and `copy` disabled
with nothing selected, while the document's settings, `defaultParagraphSeparator`
and `styleWithCSS`, are set from a field only in an editing host, as
Chromium has it. `undo` and `redo` put back
and make again the edits the commands and the keys made, a step each (typing
one step until something else is done), keeping every node the page holds the
node it was; Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y do the same, Cmd on a Mac, told
as `historyUndo` and `historyRedo`. `copy` and `cut` are there where the
host handed a clipboard, under a user's press or key, and `paste` is not for a
page to ask for. A document other than the window's, `createHTMLDocument`'s
or a frame's with no realm of its own, edits nothing.

**`navigator.permissions` answers what asking would come to**: see
[Notifications and permissions](#notifications-and-permissions). A name it does
not know is a `TypeError`. `scheduler.postTask`, `scheduler.yield` and
`TaskController`
are the Prioritized Task Scheduling API: one task to a turn, the highest
priority first, a continuation ahead of a task of the same one.
**`innerText` is what the document draws as text** (HTML 3.2.7,
`src/html/inner-text.ts`): each text node's text with its white space
collapsed and its `text-transform` applied, as the boxes have it, a line feed
around a block, a blank line around a paragraph, a tab between a row's cells
and a line feed between its rows, and nothing of what is `display: none`,
hidden, inside a replaced element or in a closed `<details>`. An
`<option>`'s text in a `<select>` counts, though a widget draws it, and so
does a drawing's `<text>`. An element that is not rendered answers its text
content. What `::first-line` and `::first-letter` transform is not in
it. The `innerText` and `outerText` setters make a `<br>` of every line
break, and `outerText` joins the text either side of it.

**A media element's text tracks are state a page reads, and nothing draws a
cue** (`src/html/scripts/text-tracks.ts`). `textTracks`, `addTextTrack()`,
`TextTrack`, its cues and active cues, `VTTCue`, `VTTRegion` and
`TrackEvent` are the standard's, and a `<track>` loads its WebVTT file once
its track is wanted — its `mode` set, or a `default` track chosen a task
after it came — through the page's own `fetch`, so its CORS is the media
element's `crossorigin`. A media element waits at its metadata for the tracks
it wants, as HTML has it, so a page that reads the cues at `canplaythrough`
finds them. A cue's `enter` and `exit` and a track's `cuechange` follow the
element's clock as it plays, and nothing is active while it shows its poster
(HTML's "show poster flag"): until it is played or sought, and again after a
load. A cue added where the clock is is active as `addCue` returns, a seek
misses no cue on the way, and a cue that ends before it starts exits after
it enters. A `<track>` whose `src` changes while it loads, or goes, is told
`error`, as Chromium tells it. Captions are not rendered over the video,
`::cue` styles nothing, and in-band tracks are none.

**A document has its named properties** (HTML 3.1.5): `document.foo` is the
`<img>`, `<form>`, `<embed>`, `<object>` or `<iframe>` named `foo`, an
`<object>` by its `id` too and an `<img>` by its `id` where it has a `name`,
an `<iframe>` alone its window, and several of one name one live
`HTMLCollection` in tree order. They follow the tree, a shadow tree's
elements being none of them, and are in `Object.getOwnPropertyNames` and not
in `Object.keys`. None shadows a member of the document: `<img name=forms>`
leaves `document.forms` the forms, as WPT's tentative test and the browsers
have it, where HTML's `[LegacyOverrideBuiltIns]` would make it the image.
Whether an `<embed>` or `<object>` is "exposed" is not asked, as the browsers
do not.

**The window's members are its own, as a `[Global]`'s are** (Web IDL 3.7):
its operations enumerable data properties, its attributes accessors, with
`window`, `document`, `location` and `top` not configurable and the
`[Replaceable]` ones (`self`, `frames`, `parent`, `screen`, the bars,
`external`, `innerWidth` and the rest) taking what a page sets them to.
`moveTo` and `moveBy` move nothing. `addEventListener` and its kin are
`EventTarget.prototype`'s, enumerable there.

**ARIA's element references** (HTML 2.6.1): `ariaActiveDescendantElement`
and the seven `aria…Elements` read what a page set them to, where that is in
the element's tree or one a shadow host of it is in, or else the elements
the attribute's IDs name in the element's own tree; setting one writes the
empty string to the attribute, and the attribute set any other way takes
back what was set. A list is one frozen array while it holds the same
elements. Nothing reads them for an accessibility tree yet. A custom
element's `ElementInternals` has the same `role`, `aria*` and element
references, each null until a page sets one, with no attribute behind them.
Its `role` and its strings are the element's default semantics in what an
assistive technology is told, where the element has no attribute of its
own.

**Slots tell a page what they were assigned** (DOM 4.2.2): a slot whose
assigned nodes changed hears `slotchange`, bubbling, in the mutation
observer microtask after the observers, and so does one with nothing
assigned whose fallback changed. The assignment is watched once a page
listens for `slotchange` anywhere or its script attaches a shadow root, so a
constructor that makes a slot and listens after it hears what the slot was
assigned, and so does a slot the parser puts children past. A root attached
with `slotAssignment: 'manual'` assigns each slot what its `assign()` named,
in that order, and draws it in place of the fallback at once, and a copy of
such a root is manual too.

**What `dom/` asks of the core interfaces**: a `DOMTokenList` is the
attribute's tokens as an ordered set, indexed and iterable, its arguments
validated, and writes no attribute that was not there for an empty set.
Every interface's constants are on its prototype as well, neither writable
nor configurable, and two nodes in different trees are ordered the same way
whichever is asked of the other. `replaceChild`, `replaceChildren` and a
fragment's children moving each make the records a browser makes, one each.
A range's offset in a processing instruction counts its data.
`attachShadow` refuses an element in any namespace but HTML's. A document
`createDocument`, `createHTMLDocument` or `new Document()` makes is at
`about:blank`. A copy of a customized built-in is one, however the original
was made, and a form-associated custom element submits what `setFormValue`
set. A query whose selector ends in a pseudo-element matches nothing rather
than throwing.
A form-associated custom element hears `formAssociatedCallback` as its form
owner changes, after it hears it was connected or disconnected,
`formDisabledCallback` as it comes to be disabled or not, and
`formResetCallback` as its form is reset, at once from `reset()` and at a
microtask from a reset button.
Disabled, it takes no focus, its internals' `labels` are its labels, and the
parser's form pointer gives it no form.

**What the parser makes in a `<math>` is MathML's** (HTML 13.2.6.5): a
page reads a `<math>` and what it holds as `MathMLElement`s in MathML's
namespace, but where an HTML integration point holds HTML, an `<mtext>`'s
or an `<annotation-xml>` whose `encoding` is HTML's. A `MathMLElement` has
`style`, `dataset`, focus, `tabIndex` and the event handlers, as an SVG
element has them, and MathML's `<a>` is a `MathMLAnchorElement` with an
HTML `<a>`'s hyperlink members, followed when it is clicked. What a script
makes keeps the namespace it was made in. How MathML is laid out is under
"What renders".

**A drawing's geometry is worked out from its attributes.** No box stands for
what an inline `<svg>` holds, so `getBBox`, `getCTM`, `getScreenCTM`,
`getBoundingClientRect` and a shape's `getTotalLength` and `getPointAtLength`
are read from `transform`, `viewBox` and each shape's own attributes
(`src/html/scripts/svg-geometry.ts`), and a run of text is measured in the
element's font. Each element has its interface, `createSVGMatrix` and
`createSVGPoint` among what an `<svg>` makes. A CSS transform on a shape does
not count, since its matrices are read from the attribute.
A negative width, height or radius is `auto`, so a shape with one has a box of
nothing, an ellipse's `auto` radius is its other one, and an `<image>`'s `auto`
or negative size is its image's natural size, or of its other side through its
ratio.
`getScreenCTM`, and a shape's `getBoundingClientRect`, go from the outermost
`<svg>`'s content box through the CSS transforms of the boxes around it and
its own, as Chromium composes them; one a perspective draws goes from the
corner of the box around it, as before.
An `<svg>` a `<foreignObject>` holds is an outermost one, placed so through
the object's own screen CTM from the object's corner.
A shape in no document has a length and points too, of its attributes, and
a rectangle, a circle or an ellipse of no size has no path, so its
`getPointAtLength` throws `InvalidStateError` as a path's does with no
segment. `getTotalLength` is summed in single precision, as the engines
measure a path and as its IDL's `float` has it.
Its `getCTM` and `getScreenCTM` are its own `transform`, with no viewport
above it to place it in.
A path's `d` in a rule or its `style` is the outline it is measured by, over
its attribute, `none` an empty one, as the drawing draws it.
An `<svg>`'s `getIntersectionList`, `getEnclosureList`, `checkIntersection` and
`checkEnclosure` go by the boxes of what a pointer could hit, cut by the clip
paths around each, a `<use>`'s the box of what it draws; a shape's stroke and
outline are not read, so a path whose box a rectangle meets is listed.
Each outermost `<svg>`, an SVG document's root and one in a `<foreignObject>`
among them, hears its own `load` after the window's, as Chromium dispatches
it; an inner one hears none.
`isPointInFill` and `isPointInStroke` go by the same outlines, the fill rule,
the stroke's width, caps and dashes.
A stroke's join is a miter while `stroke-miterlimit` allows it and a bevel
past it, or round or a bevel as `stroke-linejoin` says; a dash ends as
`stroke-linecap` says; and a `vector-effect: non-scaling-stroke` width is
the screen's, as much narrower in user units as they are drawn larger. So does what
a point over an inline drawing is over (`svgElementAt`): `elementFromPoint`,
and every press, move and hover, find the shape drawn topmost there through
the transforms around it, its fill where `pointer-events` asks for a
painted or any fill and its stroke likewise, a text's run by the box it
takes up, an image's rectangle, and the `<svg>` itself where the point is
over none. What a rule of the document's says of `pointer-events`, `fill` or
`visibility` is not read there, only the attributes and `style`.
A text's characters are laid out as SVG 2's text
layout has them (`placedChars`), white space collapsed, each at the `x`
and `y` its element's lists give it or where the one before ended, moved by
`dx` and `dy`, turned by `rotate`, and each chunk anchored by `text-anchor`:
`getNumberOfChars()`, `getSubStringLength()`, `getStartPositionOfChar()`,
`getEndPositionOfChar()`, `getExtentOfChar()`, `getRotationOfChar()` and
`getCharNumAtPosition()` read them, down the line where `writing-mode` runs
it down. A `textPath` is laid out as a line, and `textLength` stretches
nothing.

**A path's `d` is segments to a script** (SVG Paths, `SVGPathData`,
`src/html/scripts/path-data.ts`). `getPathData()` reads the attribute as
`{ type, values }` segments, a repeated command spelled out as the one it
stands for and up to the first error, and `{ normalize: true }` makes them
absolute `M`, `L`, `C` and `Z`, a quadratic and an arc as cubics.
`setPathData()` writes a list back as far as its segments are segments, an
arc's flags made booleans, and takes `d` out for an empty one, and
`getPathSegmentAtLength()` answers the segment, as written, a length along
the path falls in. Each reads the attribute and not a CSS `d` or what an
animation sets, and hands out objects made for the call.

**An SVG element's attributes are SVG 2's objects.** `rect.x.baseVal`, a
`transform.baseVal` list with `consolidate()`, `viewBox.baseVal`,
`preserveAspectRatio`, the enumerations, a filter primitive's numbers and the
rest of SVG 2's and Filter Effects' `SVGAnimated…` attributes reflect their
attribute: a write through one sets it, and an attribute set any other way
shows in one a page holds. `SVGLength` converts between its units against the
element's font and the nearest `<svg>`'s size; `SVGPoint`, `SVGRect` and
`SVGMatrix` are interfaces of their own, as in every browser. An `animVal`
reads what SMIL animation sets, below, and is read only. Where the browsers
differ this follows two of them, Chromium where all three do.
`getComputedStyle` answers SVG's properties, `fill`, `stroke`, `stop-color`,
the markers, `cx` to `ry`, a path's `d` as `path("…")`, and the rest, for every
element, and `el.style` keeps each in its canonical form. The attributes of
CSS's own properties that SVG has as presentation attributes, `color`,
`opacity`, `display`, `visibility` and the font's among them, are
declarations of them on any SVG element (`presentationHints`).
So are `filter`, `mask`, `overflow`, `transform-origin`, `white-space`,
`text-overflow`, `font-size-adjust` and `baseline-shift`.
`transform` is one on every SVG element but a `<foreignObject>`, whose the
drawing turns its HTML by, spelled `gradientTransform` on a gradient and
`patternTransform` on a pattern, where the other spellings are nothing.
`width` and `height` are ones on a rectangle, an image, a `<foreignObject>`
and the outermost `<svg>` alone (svgwg#1057), and an animation element's
`fill` is SMIL's and no paint.
An inline `<svg>`'s `overflow="visible"` so shows what it draws past its
box, over the UA sheet's `hidden`.
What an SVG
property's value is while a CSS animation or transition runs on it is not
worked out: it reads the value at rest.

**SMIL runs for a page's scripts, and is drawn at rest.** `<animate>`,
`<set>`, `<animateTransform>` and `<animateMotion>` keep time on their
outermost `<svg>`'s clock, which starts at the document's `load` and which
`pauseAnimations()`, `unpauseAnimations()` and `setCurrentTime()` drive
(`src/html/scripts/smil.ts`). Their begin and end lists take offsets,
syncbases, events, `repeat(n)`, `accessKey()` and `indefinite`, with `dur`,
`repeatCount`, `repeatDur`, `min`, `max`, `restart` and `fill`. Values go by
`values`, `from`, `to` and `by`, every `calcMode` with `keyTimes` and
`keySplines`, `additive` and `accumulate`, over numbers, lengths in any unit,
colours, `currentColor` and `inherit`, lists, transforms, path data and a
motion path, an `<mpath>` to any basic shape among them. What they set is
what a page reads: an attribute's `animVal`, `getComputedStyle()`, inherited
by what is under the target, and the geometry `getBBox()` and `getCTM()`
answer, `<animateMotion>`'s matrix after the element's transform. The
`beginEvent`, `repeatEvent` and `endEvent` events, and the `onbegin`, `onend`
and `onrepeat` handlers, come at the update after what they tell of; a seek
tells only what began or ended across it, and nothing it passed over. Nothing
is kept but the instance times events and `beginElement()` add: each read
works the intervals out again from the attributes, once for a time and a
change to the tree, so an attribute a script changes is in the next read.
Two things are not done: what animation sets in a page's own drawing is not
drawn, so an inline drawing shows its attributes as written, and an animated
`color` does not reach a `fill` of `currentColor` under it, nor an animated
`class` the rules it selects.

**An SVG image's SMIL runs, and is drawn.** An `<img>`, a background or a
marker that is an SVG with `<animate>`, `<set>`, `<animateTransform>` or
`<animateMotion>` in it plays them on the image's own clock, which starts as
the image is first drawn, through the same engine (`src/html/svg-smil.ts`,
over `scripts/smil.ts`); the engine is loaded the first time such an image
is drawn.
What they set is written over the attributes and the image's own rules, and
`<animateMotion>`'s matrix goes before the element's `transform`.
An image runs no script, so its begin and end lists come to their offsets
alone, and an event names nothing that happens.
A frame repaints the boxes that drew the image, as an animated GIF's does,
and nothing ticks for an image no paint reaches; `animate={false}` draws it
as written.

### Windows

```js
const [windows, setWindows] = useState([]);

<Html
  source={source}
  baseUrl={url}
  scripts={{
    ...network,
    popups: {
      open(popup) {
        setWindows((all) => [...all, popup]);
        return true;
      },
    },
  }}
/>;
{
  windows.map((popup) => <Popup key={popup.id} popup={popup} />);
}
```

A page's `window.open` reaches `scripts.popups`. With none it answers null and
hands the address to `navigate` as `'tab'`, so nothing opens by construction.

**A window with an opener runs in its opener's process**, as a realm of its own
linked to it, whatever its origin. A same-origin page reads `popup.document` in
the call that opened it, which no process boundary could answer
([the design](../prd-popups.md)). Being in one process gives a page no more of
another origin: its realm is handed nothing of that window but a number, and the
host carries what crosses origins. So a host shows one by mounting `<Html>` in
that process, for each document it goes to, with `scripts.popup` set to what it
was handed:

```js
function Popup({ popup }) {
  const [doc, setDoc] = useState({ source: '', baseUrl: 'about:blank' });
  const load = (url) =>
    network.html(url).then((d) => setDoc({ source: d.source, baseUrl: d.url }));
  useEffect(() => {
    if (popup.url !== 'about:blank') void load(popup.url);
    return popup.onClose(() => removeWindow(popup));
  }, []);
  return (
    <Html
      key={doc.baseUrl}
      source={doc.source}
      baseUrl={doc.baseUrl}
      scripts={{ ...network, popup, navigate: load }}
    />
  );
}
```

The first `<Html>` is `source=""` at `about:blank`, which draws the document
`window.open` made as it was called: a page may write it or listen on it before
React has heard of the window. A `session` makes the window's documents one
history, as a tab's, and keeps its `opener` across them.

| `HtmlPopup`   | What it is                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------- |
| `id`          | A key to mount it by.                                                                         |
| `url`         | Where it goes, absolute, or `about:blank`. Read it as you load: a page may send it elsewhere. |
| `name`        | What a later `window.open` or a `target` finds it by.                                         |
| `features`    | `popup`, HTML's "is a popup window requested", and `width`, `height`, `left`, `top`.          |
| `referrer`    | The address of what opened it, or null with `noreferrer`.                                     |
| `post`        | The form to post, where a form's `target` opened it.                                          |
| `closed`      | Whether it has closed or is closing.                                                          |
| `close()`     | The user closed it: its document unloads, and the page's `closed` reads true.                 |
| `onClose(fn)` | The page closed it. Stop showing it.                                                          |
| `onFocus(fn)` | A script asked for it to come to the front.                                                   |

**What has no opener is a tab.** `noopener`, `noreferrer` and a plain
`target=_blank` go to `navigate(url, 'tab')` or `onLink`, and `window.open`
answers null. A `target` that is a name, or `_blank` with `rel=opener`, has an
opener, so `<a target=side>` opens a window as `window.open(url, 'side')` does,
and a form's `target` carries its POST there (`navigate`'s third argument).

**A name finds the window it names**: this window, `_parent`, `_top`, a frame of
the document, then any window of its group, by `window.name`. It never reaches
another tab. With `noopener` a name still finds its window and sends it there,
and `window.open` answers null, which is what WPT holds.

**A window needs a press or a key behind it**, read from the page's activation.
One press opens one window, and with none `window.open` answers null and
`popups.blocked(url)` is told. `popups.unblocked` lets everything through, as
wptrunner runs a browser.

**What a reference answers** is what HTML has it answer. Of the page's own origin
it is the window; of another, `postMessage`, `closed`, `close()`, `focus()`,
`location =`, `location.replace()` and a `SecurityError` for the rest, and it goes
from one to the other as the window navigates, so one object stands for a window
through a popup login. A `javascript:` URL sent to a window or a frame of another
origin ends there, as HTML has it, and a host hears of no navigation. `closed` is
true from the moment `close()` is called, and
the window goes in a task after it: `opener` reads null then, and a name no longer
finds it.

An opener that navigates keeps its popups, and they reach its next document, where
the host shows a tab's documents with one `session`. A popup that is the first of a
page's to be opened keeps a document out of the back-forward cache, as Chrome does,
for as long as its group has another window in it.

A window is a service worker's `auxiliary` client, and the worker of its opener's
origin hears what it asks for. Its `about:blank` is under its opener's worker, and
`clients.openWindow` is a tab with no opener, through `navigate`, whichever window
it is told through.

`window.close()` in a window no page opened goes to `scripts.close(alone)`, `alone`
where its history has one entry, which is what lets a page close a window no script
opened; a host knows the rest, and answers true where it closes, which `closed` then
reads. A tab a host opened under a name, the fourth argument of `navigate`, goes by it
through `scripts.windowName`.

**A document's `Cross-Origin-Opener-Policy` is enforced by the host**, as the
document comes in and before it has a realm (`src/html/scripts/coop.ts`, HTML 7.1.3).
Where it says so the window leaves its group: its opener reads `closed` as true, its
`opener` and `name` are empty, no name finds it and nothing crosses either way. A
window of `same-origin` keeps only windows of its origin and its policy, and one of
`same-origin-allow-popups` keeps a window that goes to a document with no policy,
which is what a popup login needs, and it behaves as it always did: another
origin, a redirect home, `opener.postMessage` and `close()`. The rules are HTML's,
header parsing and redirects among them, so hand in `scripts.redirects` beside
`scripts.headers`: `HtmlNetwork`'s `document` and `html` answer both, and each
response on the way counts. A host that hands in neither gets no policies. A frame
of another origin in a page of `same-origin` opens windows with no opener, which go
to `navigate(url, 'tab')`, and `window.open` answers it null. One with sandboxing
flags to hand on goes to `popups.open` instead, since a tab carries none, as does
every window with no opener a sandbox opens (see [Sandboxes and framing](#sandboxes-and-framing)).

To the host a window that left is the window it was: `HtmlPopup` goes on, and its
documents still have `scripts.popup`. It is not isolated, since it stays in this
process as every window with an opener does, so `crossOriginIsolated` is false, and
`Cross-Origin-Embedder-Policy` is read only to name the policy. Nothing is reported:
`Cross-Origin-Opener-Policy-Report-Only` does nothing. A window with sandboxing flags
turns down a document with a policy as a network error: nothing of it runs or is
drawn.

`resizeTo` / `resizeBy` resize a popup's content: `innerWidth` answers the
new size at once and `resize` is told at the next frame, as a browser tells
it, which is also where a view transition under way finds the window
resized and is skipped; the host hears them through `HtmlPopup.onResize`. Not done:
`moveTo` ([the design](../prd-popups.md#left-out)).

**A followed link pings what its `ping` names** (HTML 4.6.6, hyperlink
auditing), where the document's scripts run: each `http:` or `https:` URL in
it is sent a POST of `PING` as `text/ping`, with `Ping-To` saying where the
link went and `Ping-From` where it was (but to another origin from a secure
document), no `Referer`, and the document's cookies, through `scripts.fetch`
as the page's own requests go.
Nothing waits on one or hears how it went.

### Mixed Content

**A secure page's own requests to an insecure URL are refused** (Mixed
Content): a page's `fetch`, `XMLHttpRequest`, `navigator.sendBeacon` and
`EventSource`, at every hop, are a `TypeError` and never sent where the
document, or one it is framed in, came over HTTPS and the URL is `http:` to
another machine than this one. What `<Html>` asks `onResource` for is
`HtmlNetwork`'s to hold to it (`mixedContent`): an image, a video and an
audio upgraded to `https:`, and everything else refused. A WebSocket is the
socket's (`sockets.ts`).

### Content Security Policy

**A document's Content Security Policy is enforced and reported where its
scripts run** (CSP 3; `src/html/csp.ts` for the algorithms,
`src/html/scripts/csp-host.ts` for the document's half). Its policies are
those its response's `Content-Security-Policy` headers carry, enforced, and
its `Content-Security-Policy-Report-Only` ones, reported only — read from
`headers` or `scripts.headers` — and each `<meta
http-equiv="Content-Security-Policy">` the head holds, from where the parser
or a script put it on, kept once it is met. A meta's policy says nothing of
`report-uri`, `frame-ancestors` or `sandbox`. A frame's document that came in a
response of its own has that response's, and never the page's. A document of
no response of its own, `about:blank` or a `srcdoc` in a frame, has the
policies of the one it is in, and a worker whose script is a blob's or a `data:` URL's those of the
document that started it; another worker has its own script's response's.

What a policy holds, and where it is asked:

| directive                              | holds                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src`, `script-src-elem`        | a `<script src>` and a module it imports, before it is asked for and where redirects took it: by its URL, by a nonce, by integrity metadata whose every hash the list names, and under `'strict-dynamic'` by not being the parser's. An inline `<script>`, the parser's, a script's and one `document.write` wrote: by `'unsafe-inline'`, a nonce or a hash. A `javascript:` URL, as inline script whose text is the URL. |
| `script-src-attr`                      | an `on…` attribute, as its handler is compiled: by `'unsafe-inline'`, or a hash under `'unsafe-hashes'`.                                                                                                                                                                                                                                                                                                                  |
| `'unsafe-eval'`, `'wasm-unsafe-eval'`  | `eval`, `Function`, a string handed to a timer, and WebAssembly's compile, which throw an `EvalError` and a `CompileError` where an enforced policy refuses them.                                                                                                                                                                                                                                                         |
| `style-src`, `style-src-elem`, `-attr` | a `<link rel=stylesheet>` by its URL or its nonce, a `<style>`'s text as the cascade reads the document's sheets, and a `style` attribute as an element is styled. What CSSOM writes into `style` is no inline content and applies whatever the policy says.                                                                                                                                                              |
| `img-src`, `font-src`, `media-src`     | what `<Html>` asks `onResource` for: refused, it is never asked for, and its element hears `error`.                                                                                                                                                                                                                                                                                                                       |
| `connect-src`                          | a page's `fetch`, `XMLHttpRequest`, `navigator.sendBeacon` and `EventSource` at every hop, and its WebSockets and WebTransport sessions.                                                                                                                                                                                                                                                                                  |
| `worker-src`, `child-src`              | a `Worker` and a `SharedWorker`, which hear `error` and start no thread, and what a module worker's script imports statically, under the policies of the document that started it. What a worker's `import()` brings is a script, held to the worker's own `script-src`, as an `importScripts` is.                                                                                                                        |
| `frame-src`, `child-src`               | what a frame is sent to, before and after its redirects: refused, it shows `about:blank` and still hears its `load`.                                                                                                                                                                                                                                                                                                      |
| `form-action`                          | where a form is submitted, which falls back to no other directive.                                                                                                                                                                                                                                                                                                                                                        |
| `base-uri`                             | the first `<base href>`: refused, the document's base is its own address.                                                                                                                                                                                                                                                                                                                                                 |

Two sources WebAppSec has yet to settle are read as Chromium reads them, for a
script: `'url-sha256-…'`, the hash of the URL it was asked for, and with one in
a list no host or scheme in it lets a script through; and `'eval-sha256-…'`,
the hash of a string compiled. Under `'strict-dynamic'` an inline script a
script put in runs, as one with a `src` does, where the parser's needs its nonce
or its hash.

**A redirect a policy refuses is never followed.** What a document asks for
under a policy — a script, a module a worker imports, a worker's script, an
image, a sheet, a font — is held to the policy at each hop a redirect makes,
before that hop's request is sent (Fetch 4.1, "main fetch", step 7), through
`nextHop` on the request `onResource` and `scripts.fetch` are handed, which
`HtmlNetwork` asks. A host that follows redirects without asking is held to
where the resource landed, so the policy holds either way, but its server hears
of a request the policy refused.

**`upgrade-insecure-requests` sends a document's insecure requests securely**
(Upgrade Insecure Requests): where an enforced policy says it, an `http:` URL
is asked for as `https:`, and a `ws:` one as `wss:`, port 80 as 443 and any
other as it was — a page's `fetch` and `XMLHttpRequest`, a script, a module,
a worker's script and its imports, an image, a sheet, a font, a media source,
a WebSocket and a frame's document, at each hop a redirect makes, before
anything else is asked of the request. A frame's document and a worker keep
the policy of the document that made them, whatever their own response says,
and a report-only policy upgrades nothing.

**A nonce is hidden from its attribute where a response's header brought a
policy** (HTML 2.6.3): as an element goes into the document its `nonce` content
attribute is emptied, and its nonce kept where no selector reads it, which
`element.nonce` answers, a copy keeps, and the checks above read. A policy only
`<meta>`s brought hides nothing.

**Every violation is told twice, and asked of neither.** The page hears a
`securitypolicyviolation` event — a `SecurityPolicyViolationEvent`, bubbling
and composed — at the element it was about where that is in its document, at
the document otherwise, and at a worker's global in a worker, a task later.
What an image, a sheet, a font or a media element asked for is no element's
violation: it is told at the document, as CSP 3 makes a request's.
Its `blockedURI` is a URL as a report may carry one (no fragment, no
credentials, a local scheme's name alone), the one first asked for where a
redirect took it elsewhere, `inline` for inline content and `eval` or
`wasm-eval` for compiled strings; its `sample` is the first 40 characters
where the list says `'report-sample'`. And the host sends a report through
the document's network: to the endpoint a `report-to` group names in the
response's `Reporting-Endpoints` or `Report-To`, as the Reporting API's
`application/reports+json`, and otherwise to each `report-uri`, resolved
against the document's address and not its base, as CSP 2's
`application/csp-report`. A report is the browser's own request, credentialed
for the document's own origin alone, and held to no policy. A document refused where its
`frame-ancestors` names none of the origins it is framed in is reported by
its own policies, a report-only one too, though it is never shown and no
page hears of it.
Every violation is also a report a `ReportingObserver` hears (Reporting
API), whatever the policy says of where reports are sent: a `Report` of type
`csp-violation`, its `body` a plain object of CSPViolationReportBody's
members, null where no script was running to say a place, handed to each
observer of its type in a task with what else was queued for it, and kept,
the last 100 of them, for an observer made with `buffered: true`.

**A violation says where it was caused** (CSP 3, 5.3): where the page's code
is running, by its innermost frame of its own — its script's address, and the
line and column the runtime has for it, read off the host's stack under the
facade's frames — and otherwise, for a script, a style or a `style`
attribute the parser met, by the place in the document just after its start
tag's `>`. An `on…` attribute the markup set names no place, line 0, as
browsers report one. An inline script the parser met is
compiled at its place in the document, so its frames are numbered as the
document's lines are, in a violation and in an `error` event alike. A runtime
that hands no call sites over, Bun's, leaves a running script's place out.
The same violation at the same place is reported once a document, as browsers
send them; its event is fired each time.

**A guard on string compilation is put on only once a policy speaks of it.**
`eval` stays the realm's own until a policy has a `script-src` or a
`default-src` without `'unsafe-eval'`, so a direct `eval` reads the scope it
is called in on every page with no such policy. Once guarded, `eval` is a
function of the facade's, and every call through it is an indirect one: in a
document whose policy only reports `eval`, a direct `eval` reads the global
scope. The guard is asked by the page's realm, which a page can talk round
(`Object.getPrototypeOf(async function () {}).constructor` is not guarded), so
it holds the page's own code to its policy and is no boundary against it.

**Trusted Types are held to where a policy requires them**
(`src/html/scripts/trusted-types.ts`): `trustedTypes`, in a window and a
worker, makes policies whose callbacks make a `TrustedHTML`, a
`TrustedScript` or a `TrustedScriptURL`, each holding the string its
callback answered where no page can change it, and told apart by that alone
(`isHTML` and its kin); a `default` policy is made once, and
`getAttributeType` and `getPropertyType` answer the sinks the specification
names. A policy's name is held to the document's `trusted-types` directives,
`*`, `'allow-duplicates'` and all, and one they refuse is a `TypeError` and a
violation whose sample is the name. Where a policy, enforced or reported,
says `require-trusted-types-for 'script'`, a sink that takes HTML, script or
a script's URL takes a value of its type as the string it holds, and a
string as what the default policy makes of it, handed the type and the
sink's name; where that is nothing, the violation's sample is the sink's name
and the string, and an enforced policy makes it a `TypeError`. The sinks
held so are `innerHTML`, `outerHTML`, `insertAdjacentHTML` and
`setHTMLUnsafe`, `document.write`, `DOMParser.parseFromString`,
`Range.createContextualFragment`, a script's `text`, `textContent` and
`innerText`, and an attribute the specification types — an event handler's,
an `<iframe>`'s `srcdoc`, a script's `src` — however it is set. `eval` and `Function`
take a `TrustedScript` as its string and a string as the default policy's
answer, before `script-src` is asked. A string timer, a worker's URL and a
`javascript:` navigation are not held to them yet.

Not here yet: a top-level navigation upgraded by
`upgrade-insecure-requests`, a navigation's
redirects held to `form-action`, `navigate-to`, and a policy for an `<object>`
or an `<embed>`'s plug-in, which no document here has.

### Sandboxes and framing

**`<iframe sandbox>` is enforced by the host**, which keeps a document's flags
where no realm can reach them (`src/html/scripts/sandbox.ts`, HTML's "sandboxing
flag sets"). The flags are read as a document is loaded, so a change to the
attribute waits for the next load, and they add up: a frame's are its own and
those of the document it is in, and no token takes back what was inherited. A
response's own `Content-Security-Policy: sandbox` adds to them, a frame's as it
arrives and a top-level document's where the host hands in its headers,
`headers` or `scripts.headers`, which `HtmlNetwork`'s `document` and `html`
answer. `headers` is read with scripts off too: such a document submits no form,
follows no link to a new window, saves no file and focuses nothing by
`autofocus` where its policy says so, and what it loads is asked for as of no
origin.

| without                | the document                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `allow-same-origin`    | has an opaque origin, whatever its address, so the page has it by a number, as any other origin's frame, and it has the page so. `self.origin` is `null`, `location.origin` still its address's. `document.cookie`, `localStorage` and `navigator.locks` are a `SecurityError`, every permission is `denied` and no user is asked, a request says `Origin: null` and carries no `same-origin` cookies, and no service worker has it. |
| `allow-scripts`        | runs nothing, whoever puts a script in, shows its `<noscript>`, and focuses nothing by `autofocus`.                                                                                                                                                                                                                                                                                                                                  |
| `allow-forms`          | submits no form.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `allow-popups`         | opens no window or tab. With it a window it opens has its flags, unless `allow-popups-to-escape-sandbox` lets the window out, and is never a tab, which cannot carry them: one with no opener is a window of `popups.open` in a group of its own, and with no `popups`, or where it refuses, nothing opens.                                                                                                                          |
| `allow-top-navigation` | sends the top window nowhere. `allow-top-navigation-by-user-activation` lets a press do it.                                                                                                                                                                                                                                                                                                                                          |
| `allow-downloads`      | saves no file.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `allow-modals`         | is answered as any document is: `alert` draws nothing here, and `confirm` is no and `prompt` is null.                                                                                                                                                                                                                                                                                                                                |

A frame with both `allow-scripts` and `allow-same-origin`, of the page's own
origin, is handed the page's window as any such frame is, so its flags stop
what it does for itself and not what it does through the page. HTML warns of
that pair for the same reason: such a frame can take its own `sandbox` off.

**What a sandbox loads is asked for as of no origin.** An `<img>`, a sheet, a
font or a `<script src>` of a document with no `allow-same-origin` reaches
`onResource` with `opaqueOrigin`, and one of a frame with `client`, the frame's
address: `HtmlNetwork` sends it same-site with nothing, so with no cookie that
is only a site's own, and with the frame's `Referer`. A host with an
`onResource` of its own reads the two fields.

**A frame in a document with no script of its own loads**, where the page's
realm loads it: in a frame of the page's origin, or a sandbox, whose frames are
all of no origin. One in another origin's document with no script does not, since
its `about:blank` and its `srcdoc` would be of that origin, which nothing here
can give them.

Not read: `allow-pointer-lock`, `allow-orientation-lock` and
`allow-presentation`, which guard nothing here; and autoplay, the other
automatic feature, so a `<video autoplay>` in a sandbox with no `allow-scripts`
plays. A cross-origin frame's `autofocus` focuses as a same-origin one's does,
where HTML refuses it.

**A frame's document with no realm of its own is read from the view that
draws it.** The page's realm holds such a document, and the frame's own
`<Html>` draws it, so what the page asks of its layout — `offsetTop`, a
rectangle, a scroll container's `scrollTop` and where it scrolls to, a
computed style, its focus — is answered by that view (`DomHost._op`,
`NODE_READS`), where the page's own answered nothing. Its window's
`scrollX`, `scrollY`, `scrollTo` and `scrollBy` are its own view's pane, and
`scrollIntoView` and `focus()` of an element in it scroll that pane, where
they scrolled the page or nothing. Its scroll containers' `scroll` and
`scrollend` are the page realm's to tell. `:target` matches by
the frame's address, and the document's `location` is its frame's: a
fragment it is sent to, `location.hash = ''` among them, keeps the document
and moves its `:target`, as HTML's "navigate to a fragment" has it, where it
was the page's own `location`.

Such a document is scrolled to its fragment in a task after its frame's
`load`, where Chromium's fragment anchor scrolls it, rather than before, as
HTML's "the end" has it — WPT's `layout-follows-focused-targeted-block`
reads the frame unscrolled in its `onload` — and as `scrollIntoView` would
scroll it: lined up as its `scroll-snap-align` says, and its `scroll-margin` and
the root's `scroll-padding` taken off. A scroll of its viewport that the
page's script makes during core's pass — the frame's `load` is told as its
view is laid out — asks for the pass after it, or the frame stayed drawn
where it was. And its viewport shows no scroll bars where its root has
`scrollbar-width: none`, or is `overflow: hidden` both ways.

A document that runs its own scripts, a frame's or the page's, is scrolled
to its fragment as its parse ends, after `DOMContentLoaded`, so its
`onload` reads it there, as Chromium has it (WPT's
`fetch/redirect-navigate/preserve-fragment`): only where it was navigated
to the fragment and nothing has scrolled it, since a reload or a step
through the history puts back where it was. The fragment it lands at is
its redirects' (Fetch 4.4): a `Location` with one says where, and one with
none keeps the fragment the request had, which `HtmlNetwork` carries for a
navigation, its answer's URL with the fragment on, as a response's URL
never has for a page's `fetch`.

A link in such a document resolves against the document's own address and
`<base>`, not the page's, so a link to one of its fragments is a fragment
navigation of the frame's own session: it adds an entry the frame's
`history` steps back across, and the frame's window hears `hashchange` —
where it had been the page's session, at the page's address. An entry keeps
where the frame's viewport was scrolled as it was left, and a step back to it
restores that, as the page's own entries do. A viewport scroll goes no
farther than the document reaches rounded to a whole pixel, as Blink snaps
`scrollHeight`, where the pane would go the fraction of a pixel past it.

**A cross-origin frame sends the top window somewhere only behind a press**, as
Chromium has it, where it could not at all; a sandbox goes by its flags. A
`javascript:` address goes nowhere.

**A document that refuses to be framed is not loaded in that frame**
(`src/html/scripts/framing.ts`): `Content-Security-Policy: frame-ancestors`, of
every policy the response carries, or else `X-Frame-Options`, read from its
headers before anything of it is parsed, of every document around the frame and
not only the one it is in. So a site's `SAMEORIGIN` page in a frame of its own,
in a frame of another's, refuses. The frame shows that it did, in a document of
no origin, and hears `load`, as it would for any failure to show one. A
service worker's answer is held to the same.

**What a document may use is its Permissions Policy, worked out on the host**
(`src/html/permissions-policy.ts`, Permissions Policy 9.7): its frame's
`allow`, read with its allowlist, `'none'` and `'self'` and an origin as much
as `*`, and `allowfullscreen`, up through every frame to the top, and the
`Permissions-Policy` its response and each document around it came with.
A frame of the page's own origin is refused what its `allow` takes from it,
and one of another origin has what its `allow` names only for the origins the
allowlist holds.
A frame is held by what the frame around it may use, so a frame of the page's
origin inside another origin's frame has only what that frame hands it, and a
frame handed a feature hands it on by default to the frames of its own origin
it holds.
What `allow` says is read as the frame's navigation begins, so a page that
changes it after changes nothing of the document that navigation brought.
An opaque origin is held by `*` alone: `'src'` of a sandboxed frame is no
document's, where Chromium's holds the sandbox's first document.
`document.fullscreenEnabled` and `requestFullscreen()` ask it, beside every
permission a policy-controlled feature decides (`navigator.permissions`,
geolocation, the camera and microphone, wake locks, storage access) and a
synchronous `XMLHttpRequest`.

**A frame whose document is a network error shows an error page of no
origin** — a connection that failed, a response the runtime's HTTP parser
refuses — and hears `load`, as Chromium's does: its `contentDocument` is
null, where it was the `about:blank` it had before, the page's to reach into
(WPT's `fetch/h1-parsing`). A 404 is no network error: its page is shown.

**A `file:` page's `file:` frame is another origin**, as Chromium and Firefox
have it: the page has its window by a number and no `contentDocument`, and it
loads where the host's `fetch` answers it. `data:` frames are loaded from their
own URL, of an opaque origin, where they were left blank.

### The clipboard

```js
const clipboard = useHtmlClipboard();
const permissions = useMemo(() => myPermissionPrompts(), []);

<Html source={source} scripts={{ clipboard, permissions }} />;
```

**The user's own copy and paste need no seam.** Ctrl+C on a selection and
Ctrl+C, Ctrl+X and Ctrl+V in a text field are core's, on Cmd on a Mac, and work
in a bare `<Html scripts>`, where a page hears `copy`, `cut` and `paste` with
empty data and may cancel them. What `scripts.clipboard` adds is the page's
part: what a `copy` listener wrote goes on the clipboard, what is on the
clipboard is in a `paste`'s `clipboardData`, a paste no listener cancels is
made by the page's realm, as `insertFromPaste` with a `beforeinput` and an
`input`, into the field or at the selection of the editing host, and
`navigator.clipboard` is there, in a secure context. Without one a page reaches
no clipboard, and `'clipboard' in navigator` says so.

A chord is told after its `keydown`, if that was not cancelled, at the field or
the editing host that has the focus, else at what the selection starts in,
else at the body. A `paste` waits for the read, since an event is told at once
and a read of the clipboard is not, so it comes a turn after its key. Its
`clipboardData` is read-only and a `copy`'s is read/write, and each is
protected once its event is over: a page keeps no `DataTransfer` to read what
was pasted later. What is not text on the clipboard reaches a paste as a file,
so a picture is `clipboardData.files[0]`, `image.png`. A paste into a field or
a host is the text alone, and what `text/html` means for the page is a
listener's to decide.
The chord with Shift as well, Ctrl+Shift+V (Cmd+Shift+V, or Safari's
Cmd+Alt+Shift+V, on a Mac), is a paste as plain text: its `clipboardData`
holds `text/plain` alone, as Chromium and Gecko hand it.

`navigator.clipboard` has its gates here rather than in the seam. A write needs
a press or a key behind it that is recent, which the host saw and not only the
page's realm, or `clipboard-write` granted, and never one denied. A read needs `clipboard-read` granted, or, where it is
`prompt`, a press or a key and `scripts.permissions.request` saying so: a page
that reads the clipboard after any click reads what was copied in every other
application. With no `permissions` nothing can be granted, so a page cannot
read the clipboard at all, though a `paste` the user made still reaches it. A
frame of another origin has neither without an `allow` naming the feature. What
a read hands back of `text/html` has what would run, or load, taken out, and
`read({ unsanitized: ['text/html'] })` asks for it as it is. A write takes
`text/plain`, `text/html`, `text/uri-list`, `image/png`, `image/svg+xml` and
`web ` types, one `ClipboardItem` at a time, as Chrome does, and a refusal is
the page's own `NotAllowedError`, whatever the host threw.

`HtmlClipboard` is `read()` and `write(data)`, each a map of MIME type to text
or bytes. `useHtmlClipboard()` is core's `useClipboard()`, on every backend:
X11's selections, NSPasteboard and the Windows clipboard. It holds in a
`<Frame>` pane as well, since NSPasteboard asks nothing of the process's
NSApplication. `memoryClipboard()` is one that reaches no machine, for a test.

Not here: `clipboardchange`, a paste whose `text/html` keeps its structure
without a listener's help, and `navigator.clipboard` behaving as a detached
frame's own where the frame has no realm of its own.

### Drag and drop

A press on what can be dragged, moved past core's threshold, is a drag as HTML
has it: `dragstart`, `drag`, `dragenter`, `dragover`, `dragleave`, `drop` and
`dragend`, each a `DragEvent` with a `dataTransfer` of its own over one store.
What can be dragged is an element marked `draggable=true`, a link and an image.
The store is read/write at `dragstart`, read-only at `drop` and protected in
between, where a page sees its types and not its data. A target that takes a
drop cancels `dragover`; a field or an editing host takes text with nothing
said, as `insertFromDrop`. A press on a text field or a `<select>` starts no
drag of it or of what it is in, `draggable` or `readonly` or not, as in a
browser: it selects. A page that cancels `dragstart`, and a press on
anything else, leaves the gesture what it was: a selection, or a drag of the
page's own over pointer events. After `dragstart` the pointer is the drag's, so
a page hears `pointercancel`, and no `mouseup` or `click` comes of it.

Text and files from another application land where the host hands
`onDropFiles`, which is given the paths and answers with `HtmlFile`s:
`readHtmlFiles` is one. Without it nothing from outside lands on a document. A
page sees `Files` in `types` while the drag is over it, and the `File`s at the
`drop`, as `dataTransfer.files` and through `webkitGetAsEntry()`, a file's
entry: a folder dropped is no entry here.

**A `<Frame>` pane is no window of its own, so its host takes drops for it.**
A host puts `dropAccept` on the box around the `<Frame>`, and hands the page
what it hears through `HtmlHandle.dragOver`, `dragLeave` and `dropHere`, as the
example browser does; it accepts for the page, since no answer could come back
across the process in time. On a Mac a pane also has no drop session of core's,
so a drag inside the page is answered here, and **a page in a pane on a Mac
cannot be dragged out to another application**, or to another tab: that needs
`beginDrag` in the host. On X11 a pane's process drives XDND itself. `<Html>`
in a window of its own can do both on every backend.

Not here: a drag image (`setDragImage` is kept and nothing is drawn beside the
cursor), dragging selected text, and a folder dropped as a directory entry.

### Cookies and storage

```js
import {
  CookieJar,
  HtmlNetwork,
  HtmlProfile,
  publicSuffixList,
} from '@react-x11/components/html';

const profile = await HtmlProfile.open(dir, { tab: tabKey }); // null without SQLite
const cookies = new CookieJar({ store: profile?.cookies });
publicSuffixList().then((list) => list && (cookies.publicSuffix = list));
const network = new HtmlNetwork({
  cookies,
  httpCache: profile?.httpCache ?? undefined,
});

<Html
  scripts={{
    fetch: network.fetcher(url),
    cookies,
    storage: profile?.storage,
  }}
/>;
```

**Nothing is stored unless the application keeps it.** With no jar a
network sends no cookie and keeps none, and a document has no
`document.cookie`; with no `storage` an origin's `localStorage` and
`sessionStorage` are the process's memory and an IndexedDB database is the
document's, gone with it; with no `httpCache` the HTTP cache is the
network's memory, gone with the process. Each is a seam, and [the
PRD](../prd-browser-profile.md) has the design and why the profile is not
Chrome's format.

**`CookieJar` is RFC 6265bis**, pure: `Set-Cookie` parsed with every
attribute, a cookie for its host or its domain, never for a public suffix,
paths longest first, `Secure` set and sent over `https:` or a loopback host
alone, `HttpOnly` never shown to a script nor set by one, `SameSite` held to
in every context, the `__Secure-`, `__Host-`, `__Http-` and `__Host-Http-`
prefixes — a `__Host-` cookie says `Path=/` itself, and an `__Http-` one is
`HttpOnly` and `Secure`, so HTTP's alone — and Chrome's caps.
A cookie that names no `SameSite` is `None`'s, as Firefox and Safari have
it; `thirdParty: false` sends none on another site's request. The Public
Suffix List comes from the optional peer `tldts` through
`publicSuffixList()`; without it only a top-level domain is a suffix. Its
cookies live in an `HtmlCookieStore` — memory by default — which the jar
reads again whenever the store says another writer changed it.

**`HtmlNetwork({ cookies })` sends and stores through it.** A navigation is
top-level, same-site where the document that started it is
(`document(url, signal, post, { initiator })`, a form's `from`) or where
nothing did — an address typed. A subresource carries its cookies; a page's
`fetch` as its credentials mode says (`FetchRequest.credentials`, by default
`same-origin`); a preflight none. A network with a jar follows redirects
itself, because a login's session is set on the redirect it answers with:
each hop's `Set-Cookie` is stored and each hop's cookies sent, with Fetch's
method rules and limit.

**What a page may read of another origin is the host's to say**, wherever the
page asks from, since the facade runs where a page can replace what it calls.

- **A classic script of another origin runs, and tells the page nothing.** What
  it throws or fails to parse with is `Script error.` with no file, line or
  error (HTML 8.1.4.6), by where the script landed where the host says so. A
  `ReferenceError`'s message is the script's text, which is how a page reads
  another site's CSV by pointing a `<script>` at it, with that site's cookies.
  While such a script runs, the window's named properties answer nothing, and
  it does not run at all with a `Proxy` on what the window inherits, which would
  hear each name. `importScripts` is held to the same, by its address.
- **What says it is no script runs as none** (Fetch's MIME type check): `text/csv`,
  an image, a video, or anything else under `nosniff`, and a module that does
  not say it is JavaScript.
- **A module is the page's to read, so another origin's needs its leave**, as
  does a `crossorigin` script, which is then told in full. One that is refused
  fires `error` and runs nothing. A host that says nothing of the headers leaves
  a `crossorigin` script running muted, and a module of another origin refused.
- **Redirects are Fetch's.** `redirect: 'manual'` answers an `opaqueredirect`
  at the address asked for, and `'error'` fails, whether or not the redirect says
  where it goes. Where the redirect goes stays on the host, and a navigation a
  service worker answers with one, through its cache or a clone, follows it from
  where that redirect was. Each hop to another origin is held to CORS, and preflighted
  where the request needs one, so a `DELETE` one server lets through does not go
  on to wherever that server sends it. A request that passed through a third
  origin asks the next with `Origin: null`, and one that left the page's origin
  carries none of its cookies back to it. A CORS script's are held the same:
  `HtmlNetwork` checks each redirect as an answer and asks the next in nobody's
  name, and says the way it came in `redirects`, which the engine reads the end
  by, so a script that came home by another origin is muted.
- **A font of another origin needs its leave** (CSS Fonts 4, 4.8.2): `<Html>`
  asks for it with `cors`, and turns down one whose answer's `headers` do not let
  the document have it. A host that says nothing of the headers lets it through.
- **A promise a classic script of another origin rejects as it runs is not
  heard** as `unhandledrejection`. One it rejects later, from a timer or a
  promise the host settles, is, since nothing says whose a later task is.
- **A canvas keeps `origin-clean`.** `drawImage`, a pattern and a bitmap of
  another origin's image taint what they reach, and `getImageData`, `toDataURL`,
  `toBlob` and `convertToBlob` are a `SecurityError` until the canvas is sized
  again. What taints is the response the image came in, as HTML has it
  ("CORS-same-origin"), and not the address it was asked for: one a service
  worker answered with another origin's response that no CORS let through
  taints, out of Cache Storage as much as from the network, and one it
  answered with a response of its own does not, whatever address the image
  named; one a redirect took to another origin taints. An `<img>` with a
  `crossorigin` attribute is asked for by CORS, and one whose answer does not
  let the document have it is an `error`, and no image; where the host says
  nothing of the headers it had, it is drawn, and taints. An `<img>` that taints
  is drawn as nothing all the same: the page's realm runs the context, so a
  flag there keeps nothing from a page, and the host hands over the pixels of
  a CORS-same-origin image alone (the `image` op's `pixels`). Tainting is what
  a page is told.
- **Not held to any of this:** a stylesheet's own `crossorigin` (a `<link>`'s
  sheet has no rules a script can read, of any origin); a `<video>`'s, whose
  `crossorigin` is taken at its word; the origin a sandboxed document asks for
  an image by CORS in, which is its address's and not `null`; what timing says;
  and a `.catch()` that a script of another origin attaches, which HTML keeps
  from `rejectionhandled`.

**A document's cookies are the jar's** (`scripts.cookies`):
`document.cookie` reads the document's cookies but its `HttpOnly` ones and
writes one, a document not on the web or made by a page reads `''`, and the
address the host is told is held to the realm's origin whatever the page
claims. `cookieStore` (secure contexts) has `get`, `getAll`, `set` and
`delete`; its `change` is never told, since nothing tells a realm of a
cookie a response set.

**Storage** (`scripts.storage`, `HtmlStorage`) is an origin's areas and a
channel for the `storage` event. An origin keeps 5 MiB of keys and values,
and `setItem` past it throws `QuotaExceededError`. A change that changed
something is told, as a `StorageEvent`, to every other document of the
origin that shares the storage — a frame beside its page in memory, and
every tab in a profile — and never to the document that made it.

**`HtmlProfile.open(dir, { tab })`** is all of it on disk: one SQLite
database (`profile.sqlite`) that every process opening it shares, through
the runtime's `node:sqlite` (Node 22.13 and later, Bun) or `bun:sqlite`, and
null on a runtime with neither. `profile.cookies` is a jar's store,
`profile.storage` a document's storage: `localStorage` per origin,
`sessionStorage` kept by the tab's key, IndexedDB, and `storage` events
across processes. `profile.httpCache` is a network's HTTP cache, in a file
of its own beside the database (`cache.sqlite`), read straight from the file
so a response one process kept is there for the next request another makes:
it forgets the responses used longest ago past `cacheBytes` (an option of
`open`, 512 MB by default; 0 for none), and `clear()` forgets them all.
`endSession({ keepTabs, keepSessionCookies })` drops what
a session that ends takes with it, and `forgetTab(key)` a closed tab's
`sessionStorage`. `forTab(key)` names the tab after the profile was opened,
for a process started before it knew which tab it is for; say it before a
document takes its `sessionStorage`.

**IndexedDB's records are never in the page's heap.** The page's realm runs
the API — the transactions' order, their requests and events, key paths and the
schema — and asks the host for records a request at a time; the host keeps them
in a store of record, the document's memory with no `storage`, or the profile's
`indexeddb.sqlite`, a file of its own beside `profile.sqlite`. Keys are kept by
an encoding that sorts as IndexedDB orders them, so a range, a cursor's step and
a `getAll` are a query of an ordered table, and an index's entries are kept as
each record is written, not worked out from every record as it is read. A
transaction that writes keeps its writes on the host until it commits, and its
own reads see them; another transaction, document or tab sees none of them until
it commits, and then all of them at once, and an abort drops them. So a page
that keeps a gigabyte in a database holds what it reads, and a tab of a page
that writes all the time — unkernel.dev keeps its guest's disk in one — no
longer grows with it.
Transactions in two tabs are not held back for one another, as a browser holds
them: the later commit wins, record by record, and an upgrade in one tab is seen
by the next `open` in another.
A worker's IndexedDB is the worker's alone.
A `Blob` or `File` in a record is kept apart from it, in
`indexeddb-blobs.sqlite` in a profile, and read back a range at a time as the
page reads it: a database that holds gigabytes of files opens with none of them
read. A blob no record names any more is let go of as the next session starts
(`endSession`), and in memory as the document goes, since a page may still read
one from a record it deleted.
A profile from before this has its databases moved to `indexeddb.sqlite` as it
is first opened, once, and each index is made again from its records the first
time a document opens its database. A profile from before blobs were kept apart
has them taken out of their records first, which takes some 25 seconds a
gigabyte.

### `navigator.storage` and the origin private file system

`navigator.storage` is a secure context's `StorageManager`, in a window and in
every kind of worker: `estimate()`, `persisted()`, `persist()` in a window, and
`getDirectory()`, the root of the origin private file system (WHATWG File
System). Its handles are Chrome's: `FileSystemFileHandle` and
`FileSystemDirectoryHandle` with `getFileHandle`, `getDirectoryHandle`,
`removeEntry` with `recursive`, `resolve`, `isSameEntry`, the async iteration of
`entries`, `keys` and `values`, and Chrome's `remove()`, `move()` and
`getUniqueId()`. `createWritable()` is a `FileSystemWritableFileStream` whose
writes go to a copy of the file that its `close()` puts in place, all at once,
and a dedicated worker's `createSyncAccessHandle()` reads and writes the file
itself, synchronously.

**It is the process's memory, by origin, and nothing else.** Nothing reaches a
disk, so a file lasts as long as the process does, and `persisted()` and
`persist()` both answer false. A window and its workers, of whatever kind, share
one tree, since a worker's thread asks its page's process for every op: a file a
window writes is read by a worker's sync access handle and the other way round.
Two tabs of the example browser are two processes and two trees.

**A handle is a path from the root**, as Chrome's is: one made for an entry that
is then removed answers `NotFoundError`, and answers again if something is made
at the same path; `move()` changes the path of the handle it is called on and of
no other. A `File` from `getFile()` reads the file's bytes the first time
something asks, and is `NotReadableError` where the file changed after it was
made, and `NotFoundError` where it went. A handle crosses `postMessage` and
IndexedDB as its kind and its path.

**Locks are per file, by mode.** A writable is `siloed` by default, which any
number share, or `exclusive`; a sync access handle is `readwrite` by default and
alone, or `read-only` or `readwrite-unsafe`, which share with their own kind.
Nothing shares a file with another kind of lock, and an entry with a lock on it,
or a directory holding one, is not moved or removed:
`NoModificationAllowedError`. A worker that ends lets its locks go, and so does
a document that goes. `estimate()` counts the file system, the origin's
IndexedDB databases and the page's `caches` in `usageDetails`; its `quota` is a fixed 10 GB.

**An opaque origin has none of it**: a sandbox's `getDirectory()` is a
`SecurityError`, and `estimate()`, `persisted()` and `persist()` reject with a
`TypeError`.

**What is not here.** Storage buckets (`navigator.storageBuckets`),
`FileSystemObserver`, and a file system that survives the process, which a
profile does not keep yet.

## Forms

```jsx
<Html
  source={page}
  baseUrl={url}
  onSubmit={(s) =>
    s.method === 'get'
      ? navigate(s.url)
      : post(s.url, s.body, { 'content-type': s.contentType })
  }
/>
```

**A form is a link it writes itself, and `onSubmit` is `onLink` for it.**
Pressing a submit button — an `<input type=submit>`, a `<button>`, an
`<input type=image>` — or pressing Enter in a text field works out what a
browser would send and hands it over, sending nothing: whether a POST goes
anywhere is the host's to decide, as whether an image loads is. Without
`onSubmit` a form submits nothing, and is not checked either.

| Member        | What it is                                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `form`        | The `<form>` element.                                                                                                                                                                               |
| `submitter`   | The button that submitted it, or null for Enter in a form that has none.                                                                                                                            |
| `method`      | `'get'` or `'post'`.                                                                                                                                                                                |
| `url`         | The `action`, resolved as `onLink`'s `href` is — against the document's base, and an empty one is the document's own URL. A GET's has the entries as its query, so a GET is a link to exactly this. |
| `enctype`     | `application/x-www-form-urlencoded`, `multipart/form-data` or `text/plain`.                                                                                                                         |
| `entries`     | The `[name, value]` pairs, in tree order, unencoded.                                                                                                                                                |
| `body`        | A POST's body, encoded as `enctype` says: bytes where a file is in it; null for a GET.                                                                                                              |
| `contentType` | The `Content-Type` for the body — `multipart/form-data`'s names its boundary; null for a GET.                                                                                                       |
| `target`      | `formtarget`, `target` or `<base target>`: `'_blank'` asks for a new browsing context, empty for this one.                                                                                          |

What goes in `entries` is HTML's entry list (HTML 4.10.21.4): every control
the form owns — inside it, or anywhere with a `form` attribute naming it —
that is enabled (not `disabled`, and not in a disabled `<fieldset>` outside
its first `<legend>`) and has a `name`; checkboxes and radios only when
checked, with `on` where they have no `value`; a `<select>`'s selected
options, the first one where none is marked; the button that submitted it
and no other, and an image button as `name.x` and `name.y`, the point it
was pressed at; `_charset_` and `dirname` as HTML fills them in. What was
typed into a field is in them, sanitized as its type says — no line breaks
in a single-line field, no white space around an email, nothing in a number
field that is not a number. The button's `formaction`, `formmethod`,
`formenctype` and `formtarget` win over the form's own; `method="dialog"`
submits nothing, and closes no dialog yet.

Enter submits as a browser's does (HTML 4.10.21.2): by the form's first
submit button, and with none only when the form has at most one text field,
since Enter in one of several would be a guess. A reset button puts every
control the form owns back as its markup had it, typed text included, and
does it in place: no widget is mounted again, so the button pressed keeps
the focus, and a field in another form is left as it was. A
press on a `<label>` is one on its control: a box is toggled, a radio
checked, a button pressed and a field focused. The first control with
`autofocus` is focused once the document is up — where nothing else in the
window holds the focus, since a page never takes the keyboard from the
application around it. Where the document's scripts run, a top-level
document does what HTML 6.6.5 has it do: each element put in with
`autofocus`, by the parser or a script, is a candidate, and at a rendering
step the first that can take the focus, a button or a link as much as a
field, takes it. A disabled one is passed over. After that the document is
done with autofocus, and so it is where something had the focus first or
its address names an element. An intercepted navigation that resets the
focus gives it to the document's autofocus delegate as it stands then, the
first element with `autofocus` that can take the focus, before the body.

**A form that breaks its own constraints does not submit, and says why.**
`required`, `minlength`, `maxlength`, `pattern`, `min`, `max`, and an email
or a URL that is not one stop the submission at the first control that is
wrong: it takes the focus, and the reason — in a browser's words, "Please
fill out this field." — is shown under it for a few seconds, or until the
control changes. `novalidate` on the form, or `formnovalidate` on the
button, turns it off. A length is checked only once something has been
typed, as HTML checks it, and `maxlength` is also the most a field takes as
it is typed into.

**A box the page draws over a control hides its widget where it covers
it.** A widget is a node of its own over the document, so a menu opened
over a form, or a card laid over it, would be drawn under the form's
fields. Where a box the document paints after the control fills it with an
opaque background, the widget is cut: a box across it from one side takes
that band off it, and one that leaves no rectangle of it hides it, keeping
its focus, as `clip: rect(0, 0, 0, 0)` does. It is asked again as a box is
shown, hidden or faded in over it, and as a scroll moves a fixed or sticky
box over it. A translucent veil leaves the widget whole, drawn over it
rather than seen through it, and so does a box wholly inside the field — an
icon the page sets in it, which is drawn under the widget.

**Encoded as a browser encodes it.** A form goes in the first encoding its
`accept-charset` names, UTF-8 where it names none, and with no `accept-charset`
in its document's, the `charset` prop. So a Shift_JIS page's form sends
Shift_JIS, a `_charset_` field says which, and what the encoding cannot hold
goes as `&#NNN;`. See [Encodings](#encodings).

**A file field sends no file.** `<input type=file>` is a text field here,
and a submission carries it as a file with no name and no content, as a
browser does when none was chosen. Reading a file is a host's business,
through a dialog of its own; nothing here reaches the disk.

**A password field draws a bullet for each character**, as Chrome draws
one, through core's `<textinput mask>`, and its text never reaches the
clipboard or the primary selection (`sensitive`). A script that sets the
field's `type` to `text`, a page's "show password" button, shows what was
typed in the same widget.

**A control is drawn in its element's colour scheme.** In the palette's
scheme it is the palette's widget, so an unstyled form in a document looks
like the window's own. In the other scheme it is drawn in Chrome's colours
for that scheme, in the palette's shape. A text field gets a `Field`
background, `FieldText` text and the grey edge Blink's UA sheet gives a text
area. A button gets `ButtonFace`, `ButtonText` and `ButtonBorder`. A select,
a checkbox and a radio get the hover and pressed fills and the accent of
Blink's native theme. A native bezel takes that scheme's appearance. Hacker
News names no scheme, so Chrome draws its comment box and its submit button
light on a dark desktop. Under a dark palette, with `defaultColorScheme:
'light'`, they were the palette's dark widgets on the page's beige, and now
they are light. The UA sheet's own rules for controls use the same system
colours, so a field or a button the page styles builds on the colours its
scheme gives. A field's text is `FieldText`, not the page's text colour, unless
the page sets one, as Blink's sheet has it.

**A field's hint is drawn as its `::placeholder` says.** The `placeholder`
of an `<input>` or a `<textarea>` is drawn by the field's widget while the
field is empty, in the colour the page's `::placeholder` rules give it —
`::-webkit-input-placeholder` too, which Chrome and Safari still take for
it — faded by their `opacity`, on a field the palette draws and on one the
page drew alike. With no rule it is in the palette's muted ink, which is
what core draws a hint in anyway, so an unstyled form in a document is the
window's; in a document of the scheme the palette is not, it is Chrome's
grey, `#757575`. A rule that tests the focus or the pointer is followed:
`input:focus::placeholder { color: transparent }` takes the hint away while
the field is typed into. A text area's hint keeps its line breaks and a
field's loses them, as HTML has it. Only the colour and the opacity reach
the widget. The rest of what applies to a `::first-line`, and so to a
`::placeholder` — its font, size, weight, slant, spacing, decoration and
shadow — is not drawn: core's `<textinput>` lays the hint out in the style
it lays the value out in, and takes nothing else for it, so a rule that
sets them sets the hint in the field's own font.
A text area's `scrollWidth` and `scrollHeight` are what it holds: its
lines, or its hint's, wrapped at its width where they wrap, and a line
where it holds nothing, so one a page made a pixel tall still scrolls a
line, and a hint of ten lines in a box of two scrolls.
A hint its `::placeholder` keeps whole with `white-space: nowrap` reaches
past a text area's side, and a field's scrolls nothing.

**What was typed lives beside the DOM, not in it.** HTML's `value`
attribute is a field's _default_ — what a reset puts back — and a
`<textarea>`'s is its content, which is not an attribute at all, so the
typed text is kept by the component, per element, and a widget mounted
again (its element hidden and shown) comes back with it. The `value`
attribute stays what the markup wrote, so `[value=…]` matches the markup and
a script tells `value` from `defaultValue`; `handle.controlValue(el)` reads
what was typed, and `onControlChange` is handed it. A checkbox, a radio and a
`<select>` do keep what they hold in the DOM — `checked` and `selected` —
because `:checked` is a selector documents really use.

**A control's state is a selector's as much as a script's.** `:valid`,
`:invalid`, `:in-range`, `:out-of-range` and `:placeholder-shown` follow what
is typed, `:user-valid` and `:user-invalid` hold once the user left a field
they edited, picked something, or tried to send its form, until a reset, and
`:indeterminate`, `:default`, `:read-write` and `:read-only` answer as HTML
has them, a `<form>` and a `<fieldset>` for what they hold included. A rule
and a page's `matches()` get one answer, and it is the one `checkValidity()`
and `setCustomValidity()` work with. They were checked against Chromium, and
where Firefox and WebKit differ, this has Chromium's: an empty field with no
limits is `:in-range`, an image button is not validated, and no SVG element
is `:read-only`. Nothing here fills a form in, so `:autofill` matches nothing,
and a checkbox's `indeterminate` shows in a selector and not on its widget,
which has no dash to draw. A keystroke restyles only where it turned one of
these answers, so typing in a document with no such rule costs nothing.

**`:disabled` and `:enabled` are HTML's**, in a rule and in `matches()`. A
control in a disabled `<fieldset>` is disabled outside the fieldset's first
`<legend>`, and so is a fieldset in one. An `<option>` or an `<optgroup>` is
disabled by its own `disabled`, by its optgroup's, past a `<div>` it is
wrapped in but not past another optgroup, an `<hr>`, a `<datalist>` or an
option, and by a disabled `<select>` around it, or a fieldset that disables
the select. Chromium and WebKit have that last one, and Firefox does not. A
legend put first in a disabled fieldset, or taken out, turns the answer for
what each legend holds.

**A page reads a field's value as a number, and steps it.** `valueAsNumber`,
`valueAsDate`, `stepUp()` and `stepDown()` are HTML's for a date, a month, a
week, a time, a `datetime-local`, a number and a range: a date, a week's Monday
and a `datetime-local` are milliseconds since the epoch, a time milliseconds
since midnight and a month months since 1970-01. `valueAsDate` is `null` for a
`datetime-local`, whose value is no instant, and refuses to be set there. A
step keeps to `min` and `max` and counts from `min`, else from the `value`
attribute, else from the epoch, which for a week is 1970-W01's Monday. Where
HTML leaves the arithmetic open the answers are Chromium's: a date's, a month's
and a week's `step` is a whole number of them, and a time's a whole number of
milliseconds; a time is written as finely as its step reaches, and steps no
further than 23:59; a `datetime-local` is written as short as it can be. Three
are Chromium's where HTML says otherwise: a value off its steps goes to the
next one the way it is stepped and then on by the rest of `n`, where HTML stops
there; a negative `n` steps the other way, where HTML steps nowhere; and an
empty field steps from 0 and is kept to its limits, whichever way that moves
it. All four read and set the value through the `value` attribute's own
accessor, so an accessor a library put on the element, as React's value
tracking does, hears none of them.

**What a control shows under the pointer is what it computes to.** The
user-agent sheet gives a control its cursor as csswg-drafts#14251 settled it
for `appearance: auto`, with what Chromium adds:

| Under the pointer                                                                                                          | Cursor    |
| -------------------------------------------------------------------------------------------------------------------------- | --------- |
| A `<select>`, an `<option>`, a `<button>`, a `<label>`, a checkbox, a radio, a range, a color, a file input and its button | `default` |
| A date, a time, a month, a week and a `datetime-local` input, and an input button                                          | `default` |
| A text field of any other type, and a `<textarea>`, read-only ones included                                                | `text`    |
| A disabled text field or `<textarea>`                                                                                      | `default` |
| An enabled image button, and an `<area>` with an `href`                                                                    | `pointer` |

`cursor` inherits, so these keep a control from taking the page's.
`<button>` and `<label>` had `pointer` here, as `<summary>` did, which no
engine gives a cursor. A summary's text shows the I-beam. The resolution's
rules for `appearance: base` wait for it: `pointer` over a control clicked
as a whole, `grab` over a range, `not-allowed` over a disabled control and
the arrow over a read-only one. No engine ships `appearance: base`, and this
reads it as `auto`. Chromium's answers are the ones held to
(`test/html/cursors.ts`). Firefox leaves a disabled button, select, checkbox
or radio the page's cursor, and WebKit computes `auto` for most controls and
turns it into much the same arrow and I-beam as it hit-tests.

A widget is a node of core's that names its own cursor, so each widget is
handed its element's. A page's `cursor: not-allowed` on a field shows over
it, and a class or an attribute that changes the cursor changes what shows.
A file input's button shows its `::file-selector-button`'s (or
`::-webkit-file-upload-button`'s) cursor, and the rest of the input shows
the input's. Three widgets keep their own cursor until core takes one from
them: a radio, since core's `<Radio>` takes no style, and on macOS a native
`<Button>` and `<Select>`, which name `pointer` on a node inside the one
their style reaches. And a `:hover` on a control does not yet change it
over its widget, since the pointer over a widget hovers nothing in the
document.

### Notifications and permissions

```tsx
import { useHtmlNotifications } from '@react-x11/components/html';

const notifications = useHtmlNotifications();
<Html source={source} scripts={{ notifications }} />;
```

A page does not reach the desktop by itself. With no `scripts.notifications` it
finds `Notification` all the same, as it does in a browser whose user said no:
`Notification.permission` is `denied`, and one it makes fires `error`. A host
that hands one and no `permissions` has decided, and a page is `granted`; one
with a user to ask hands both.

`useHtmlNotifications()` is core's `useNotifier()`, so a banner lands on
whatever the machine has, and **what comes back depends on where it lands**:

| Where it lands                                | Shown | `click` and `close`         |
| --------------------------------------------- | ----- | --------------------------- |
| The desktop's daemon over D-Bus, on Linux     | Yes   | Yes                         |
| `notify-send`, on Linux with no bus transport | Yes   | No                          |
| The system's centre, in a signed app on a Mac | Yes   | Yes                         |
| `osascript`, on a Mac otherwise               | Yes   | No, and no `close()` either |

A page hears `show` on all of them. An unbundled `node` process, which the
example browser is, lands on `osascript`, in a `<Frame>` pane as much as out of
one, and that banner is posted as Script Editor's.

**The origin goes with the notification.** `HtmlNotification.origin` is the
host's and not the page's: a page writes the title and the body, so what says
who wrote them cannot be something else it writes. `useHtmlNotifications()`
shows it as the subtitle and the application's name. Its `body` is escaped where
the daemon reads markup, since a page's `<img>` there would be a request nobody
made. An `icon` is handed over as a URL and asked for by nothing.

`Notification.requestPermission()` asks `scripts.permissions` only with a press
or a key behind it. Without one a page hears what it had, as Firefox and Safari
have it, where Chrome asks with a smaller prompt: a page that can ask on load
asks every reader before they have done anything. A `tag` replaces the document's
last one of that tag, and a page's notifications go with it, as a closed tab's do
in Chrome. A `click` the page does not cancel calls `HtmlNotifications.focus`.
`ServiceWorkerRegistration.showNotification()` and `getNotifications()` are
there, with `actions`, and `notificationclick` and `notificationclose` reach a
service worker that showed its own. They last as long as the document's
registration, so a reload forgets them, and a click on one the window showed
calls `focus` rather than waking its worker. A worker's notifications go through
its page's seam.

**`navigator.permissions` answers what asking would come to**, in this order,
which is `DomHost._permissionState`:

1. Anything in a document that is not a secure context is `denied`.
2. A feature a frame's `allow` leaves out is `denied`, whatever a host says.
3. `camera` and `microphone` are `scripts.mediaDevices.permission`'s.
4. Anything else is what `scripts.permissions.state` says.
5. With no `permissions`, what a host handed a seam for has that seam's answer:
   `notifications` is `granted` beside a `notifications` seam, and
   `clipboard-write` is `prompt` beside a `clipboard`, since a press is all a
   write needs. Everything else is `denied`, since there is nobody to ask.

**`navigator.geolocation` has no position source**, and no seam hands one, so a
page hears the reason a browser's request would stop at first: `PERMISSION_DENIED`
outside a secure context, where the `geolocation` feature does not reach the
document, or where the permission is not `granted`; then `TIMEOUT` for a `timeout`
of 0, and `POSITION_UNAVAILABLE` for anything else, each in a task after the call,
as Chrome answers on a machine with no location service.
Nobody is asked for the permission, since nothing would come of a yes, and nothing
of where the machine is reaches a page.

A `PermissionStatus` with a listener hears `change` when a state moves, which a
host says through `HtmlPermissions.watch`, and a page's own `requestPermission()`
says for itself. A worker has a copy of its page's answers, kept up to date, since
a read is at once and an answer across a thread cannot be.

The example browser asks in a bar above the tab, in its own process, since a
pane draws the page and nothing around it. What is said is kept in the profile
(`HtmlProfile.permissions`), which every tab's process reads for itself, and
**Reset Site Permissions** in the page's menu lets an origin ask again. It can
ask for `notifications` and `clipboard-read`, and anything else it has no feature
behind is `denied`.

`memoryNotifications()` reaches nothing, for a test: what is showing is its
`shown`, each with its `click()` and `close()`.

### Keeping the screen on

```tsx
import { useHtmlWakeLock } from '@react-x11/components/html';

const wakeLock = useHtmlWakeLock();
<Html source={source} scripts={{ wakeLock }} />;
```

`navigator.wakeLock.request('screen')` keeps the screen on for as long as the
document holds a sentinel, through `scripts.wakeLock`: asked as the document takes
its first and let go as it lets its last go, so two sentinels are one ask.
`useHtmlWakeLock()` is core's `keepAwake()`: `SetThreadExecutionState` on
Windows, and on Linux the portal, the screensaver service or the X server's.
It has no rung on a Mac yet, where a page holds its sentinel and the screen
blanks as it would have, which is what core makes of a desktop that ignores the
ask.
With no seam a request is refused, as it is where a browser has no wake lock.
A request is refused, too, in a document hidden or not fully active, where the
policy feature is off, and where the `screen-wake-lock` permission is not
granted: a host with `permissions` says, with a press behind the request to ask
on, and one that hands a `wakeLock` and no `permissions` has decided, as it has
for its notifications.
A document hidden lets every lock it holds go, each told `release`, before it
hears `visibilitychange`, and so does one unloaded.
**The host asks every check again as a lock is taken**, whatever the page's realm
found, since a page can talk its realm round (`DomHost._wakeLockAllowed`), and
lets the screen go itself as the page is hidden, unloaded or kept in the
back-forward cache, whether or not the realm releases anything.
It is a window's, in a secure context, as the specification has it: a worker has
no `navigator.wakeLock`.

### The small navigator interfaces

```tsx
<Html source={source} scripts={{ devices: { posture: () => 'folded' } }} />
```

A page that finds an interface uses it, so each of these is there, and each
answers what a machine with nothing behind it answers, as its specification
has it (`navigator-apis.ts`), until a host's `scripts.devices` says more.

- `navigator.cpuPerformance` (CPU Performance, WICG): 0, the tier that says nothing is known of the processor.
- `navigator.vibrate()` (Vibration API): there is nothing to vibrate, so a valid pattern answers `true`.
- `navigator.getAutoplayPolicy()` (Autoplay Policy Detection): `allowed`, since a media element and an audio context start here with no gesture.
- `navigator.audioSession` (Audio Session, W3C draft): `auto` and `inactive`, a type the page sets kept.
- `navigator.virtualKeyboard` and `virtualKeyboardPolicy` (VirtualKeyboard API, tentative): no keyboard on the screen, so its rect is empty.
- `navigator.scheduling.isInputPending()` (WICG, tentative): `false`, since input reaches a page only between its tasks.
- `navigator.connection` (Network Information, WICG): `unknown`, with no estimate, so the fastest bucket and an unbounded `downlinkMax`.
- `navigator.userAgentData` (User-Agent Client Hints, WICG): its brands are the products the user agent string names, with GREASE, its platform the one it names, and `getHighEntropyValues()` says the machine's architecture and nothing it does not know.
- `navigator.keyboard` (Keyboard Lock and Keyboard Map, WICG): a lock is registered in the top-level document and holds nothing outside full screen; the layout is `devices.keyboardLayout`'s, else an empty map.
- `navigator.devicePosture` (Device Posture API): `devices.posture`, else `continuous`.
- `navigator.getBattery()` (Battery Status API): `devices.battery`, else the specification's default values, what a user agent answers that cannot tell.
- `navigator.share()` and `canShare()` (Web Share API): `devices.share`, handed the data and each file's bytes after a press of the user's; with none, a share passes every check and is aborted.
- `navigator.install()` (Web Install, tentative): every check, then aborted, since nothing here installs a web app.
- `window.viewport` (CSS Viewport 1): one segment, the viewport, and null in a frame.

The `device-posture` media feature answers `continuous` and the viewport segment features 1, whatever `devices.posture` says: a host's posture reaches the script interface and not the cascade yet, and nor does an emulated fold.
`battery`, `keyboard-map`, `web-share` and `web-app-installation` are Permissions Policy features, so a frame of another origin has none of them without an `allow`.

### Picture-in-Picture

```tsx
const pip = usePictureInPictureWindow();

<>
  <window>
    <Html
      source={source}
      scripts={{ pictureInPicture: pip.pictureInPicture }}
    />
  </window>
  {pip.window}
</>;
```

`video.requestPictureInPicture()` shows the video in a window of its own, which `scripts.pictureInPicture` opens (`HtmlPictureInPicture`): `open` is handed the video's size and resolves with the window's, `close` closes it, and `watch` tells the page the user resized or closed it.
`open` is also handed the video's picture (`HtmlPictureInPicturePicture`): core's `<video>`, with the source and the state the document's player had, which `render(size)` gives back to draw in the window, and `watch` says when to draw again.
The document's player moves into the window, sought to where it was, so the video plays on there; the document shows a black box saying where it went, and gets the player back, from where the window's had come to, as the window closes.
`usePictureInPictureWindow` is a host that does all of it: an always-on-top `<window>` of the video's aspect, `width` wide (400 by default), which the application renders at its root beside its own window, since a `<window>` inside another is a child window.
Closing it is the user leaving Picture-in-Picture, and a resize is told to the page.
The example browser runs its tabs in `<Frame>` panes and does not host it yet; `npm run examples:html-pip` does.
With none, `document.pictureInPictureEnabled` is false and every request is refused with `NotSupportedError`, as in a browser that has no such window.
A request is checked as Picture-in-Picture 4.1 has it before the host is asked: the `picture-in-picture` policy feature, the video's metadata and video track, `disablePictureInPicture`, and the user's gesture, which it spends.
The element is its document's `pictureInPictureElement`, retargeted for a shadow root, and `:picture-in-picture` matches it; one shown before is exited, `leavepictureinpicture` told, in the task the new one enters.
It exits as the page calls `exitPictureInPicture()`, as `disablePictureInPicture` is set, and as its document unloads, and it plays on when taken out of the document.

### Hardware there is none of

What a page asks of hardware this engine has none of answers that there is
none, after the checks its specification makes first (`peripheral-apis.ts`).

- **Presentation API**: a request's availability is `false`, and `start()` and `reconnect()` find no display (`NotFoundError`), after its URLs, mixed content, the user's gesture and the `allow-presentation` sandbox flag.
- **Web MIDI**: `requestMIDIAccess()` is the `midi` permission's and policy feature's, and resolves with maps of no ports.
- **Ink API** (tentative): a presenter checks the event and the style it is handed and draws no trail, which is a compositor's to draw ahead of the pointer.
- **Region Capture**: `CropTarget.fromElement()` makes a token for each element, which only a captured tab's track would crop to.
- **Capture Handle**: `setCaptureHandleConfig()` checks and keeps a configuration for a capturer nothing here is. It does not yet tell a frame's `mediaDevices` from the page's, so it throws for neither.

Periodic Background Sync is left out: a page that finds `registration.periodicSync` registers tags it waits on, and nothing here would fire one.

### Downloads

```jsx
const network = useHtmlNetwork(url);

<Html
  source={page}
  onDownload={async (request) => {
    const source = await network.download(request, signal, url);
    for await (const chunk of source.body) write(source.filename, chunk);
  }}
/>;
```

**Nothing is saved by construction.** An `<a download>` of the document's own
origin, or of a `blob:` or `data:` URL a page made, is handed to `onDownload`,
and with none it is a link like any other. That goes for one a script made and
clicked with no document around it, which is how a page saves what it has
built. Another origin's `download` says nothing, as in a browser: the link is
followed, and it is the response that decides.

`HtmlDownloadRequest` is the `url`, the `filename` the attribute said, and for
a `blob:` the `bytes` and `type`, which no network could reach.
`HtmlNetwork.download(request, signal, from)` answers with what to write:
`filename`, `type`, `size` where the server said, and `body`, which arrives a
chunk at a time and has none of a document's limit on it.

A navigation can come to the same thing. `HtmlNetwork.document` answers with
the response's `disposition`, `dispositionOf` reads it, and `size` and `whole`
are there to save it with; `downloadSource(response, '')` makes the source. What
to do about it is the host's: the example browser saves what says `attachment`
and what is of a type it cannot show, and the tab stays on what it was showing.
A frame's navigation answered with `attachment` is a download in the same way:
the frame goes on showing what it showed, hears no `load`, and the URL is handed
to `onDownload` with the name the response gave, unless the frame's sandbox
saves no file. A traversal to one, or to a 204 or a 205, moves no entry.

A source's `hold()` is for a host that will not read it yet, as one asking its
user where to save it will not: the clock on a stalled response runs from the
request, so without it a dialog left open for 30 seconds ends the download. The
clock starts again as the body is first read. `file:` responses are read as
they are asked for, so a large one is held to a document's limit only by what
holds it.

`downloadName` goes by the response's name, the attribute, the end of the URL
and the type's extension, in that order, and `safeFilename` leaves a name that
is safe to join to a directory: no path in it, no control characters, nothing
that hides the file or disguises it, whatever a server or a page said. A
right-to-left override and a slash that is only like one are taken out with the
rest. `dispositionOf` reads RFC 6266, `filename*` over `filename`.

The example browser asks where each file goes: a save dialog, shown by the
browser's process, opens on the user's Downloads folder, or
`BROWSER_DOWNLOADS_DIR`, starting on the cleaned name, numbered so that accepting
it replaces nothing. A server's name is only that suggestion, nothing of the
response is read until the dialog answers, and a dialog dismissed leaves no
trace. Four asks may wait at once, and a page asking for more is refused.

The tab's own process writes to the path chosen, with a `.part` file until all
of it has arrived, so a file the user chose to replace stands until there is all
of what replaces it. The browser draws a shelf along the bottom of its window
with each one's progress and a Cancel and a Show in Folder. A tab closed with a
download under way ends it, and the shelf says so. `showSaveFilePicker` is left
out, as `showOpenFilePicker` is, so a tool that saves through it falls back to
`<a download>`.

### Range inputs

```html
<input type="range" min="0" max="100" step="10" value="30" />
```

An `<input type=range>` is core's `<Slider>`, the platform's own on a Mac, in a
box 129 by 16 as Chrome's is, whatever its font. Its `min`, `max` and `step` are
HTML's, so it holds what a browser makes of them: half way along where its value
is no number, and always on a step, counted from `min`, or from its `value` where
it has no `min`. A `max` that takes something from it does not give it back.
What it holds is `FormState`'s, as a field's is, and it is what a form sends.

`input` is told as it moves and `change` as it is let go, only where it ended
somewhere other than where it was pressed. A key tells both at once. As in a
browser, a press on the thumb moves nothing until the pointer does, the element
takes a press on all of its box and a thumb that stands out of it, and a
`mousedown` or a `keydown` a page cancels moves nothing. Page Up and Page Down
go a tenth of the way, and `step=any` makes a hundredth of it an arrow's step. A
press focuses it with no ring, and Tab with the element's own `outline`.

**It runs as the writing mode runs.** In a vertical writing mode its box is 16 by
129 and its value grows down the page, or up it at `direction: rtl` and in
`sideways-lr`, and its keys are Chrome's in each, read from a range in each. Core's
slider only runs across, so one that runs down is drawn here from the same tokens,
and is never the platform's bezel. Neither is one at `direction: rtl`, since a
bezel has no such thing.

**What a page draws of one is what its rules for it say**, and these are Chromium's
answers, which do not follow from reading its sheet:

- `::-webkit-slider-thumb` is the page's only where a rule for it says
  `appearance: none`. `appearance: none` on the range leaves the widget's thumb,
  and a rule that keeps the thumb's `appearance` changes nothing.
- `::-webkit-slider-runnable-track` is the page's wherever a rule reaches it. At
  `appearance: none` on the range the widget draws no track at all.
- The box is as thick as the track says, and else, at `appearance: none`, as the
  thumb is with its margins.
- A thumb stands from the top of its track, so one taller than the track stands
  below it until the page's `margin-top` brings it back.
- A range at `appearance: auto` draws no `background` and no `border` of the
  page's, which still take room. At `appearance: none` it draws them, under the
  widget.

Each part is drawn in a flat colour, with a border, a radius, a shadow and an
opacity. A gradient or an image on one is not drawn, nor is what a rule says of a
part under `:hover` written after the pseudo-element. `accent-color` is not read,
`::-moz-range-thumb` is nothing, as it is in Chrome, and a `list`'s tick marks are
not drawn. A track at `appearance: auto` runs across the content box, where Chrome
paints it across the border box, which only a range with padding or a border shows.

### Date and time inputs

```html
<input type="date" value="2026-11-18" min="2026-11-01" />
<input type="datetime-local" step="900" />
```

A date, a time, a month, a week and a `datetime-local` input are what a
browser draws: a row of segments in the locale's order — `11/18/2026`,
`02:30 PM`, `November 2026`, `Week 47, 2026` — and an indicator at its end
that drops a picker. The picker is the grid an app's
[`<Calendar>`](calendar.md) is, on a `<popup>` under the field:

| Type             | Picker                                                                       |
| ---------------- | ---------------------------------------------------------------------------- |
| `date`           | The calendar. A day picked is the value, and takes the picker up.            |
| `week`           | The calendar from Monday, the week drawn from its Monday to its Sunday.      |
| `datetime-local` | The calendar beside a column each of hours, minutes and the half of the day. |
| `time`           | The columns alone.                                                           |
| `month`          | A year's twelve months, three across, under the year.                        |

Each segment is typed into with digits, a period and a month input's month by
the first letters of their names too, stepped with Up and Down (Page Up and
Page Down further: ten years, a week of days, a quarter of an hour), cleared with Backspace or
Delete, and left with Left, Right, Home, End, a separator, or Tab, which goes
through the segments before it leaves the field, as it does in Chrome and
Firefox. A segment takes the next once no digit more could make a value it
holds: a "2" in a month, two digits in a day, four in a year. Alt+Down and F4
drop the picker, as in Chrome, as does a press on the indicator or a page's
`showPicker()`; Escape, a press outside it or the field losing the focus
takes it up. While it is down the field keeps the keyboard and hands the grid
its keys: the arrows move the day, Page Up and Page Down the month (with
Shift, the year), Enter and Space pick. A time's columns take no keys, and
follow the segments the keys go on editing; Enter takes them up. The input
matches `:open` while its picker is down, and `:closed` while it is not.

**What the page reads is whole or empty.** The value is the empty string while
any segment says nothing, or the segments come to no value of the type — the
31st of a thirty-day month, week 53 of a year of 52 — and HTML's form of it
(`2026-11-18`, `14:30`, `2026-W47`, `2026-11-18T14:30`) once they do. What it
holds is `FormState`'s, as a field's is, and a script's `value` and a form's
reset are what the segments show from then on. Every change of it is an
`input` and a `change` at once, as Chrome tells a date field's, with no
`change` held for the field losing the focus. So a year typed a digit at a
time is told at each one that makes a whole value, `0002`, `0020`, `0202` and
`2026`, as in Chrome. It is no text field: `selectionStart` and its kin are
`null`, as HTML has them for these types.

Seconds show where the field's `step` is no whole number of minutes, or its
value has them, and milliseconds where the step or the value has a fraction
of a second. A step of whole minutes that go into an hour lists the minutes
that far apart in the columns. `min` and `max` block the days and the months
past them in the picker. A read-only input has no indicator, and its
`showPicker()` is refused; a disabled one takes no focus.

The segments are written in the runtime's locale, as Chrome writes them in the
browser's and not the page's `lang`, and a week as Chrome writes one in
English, since `Intl` has no form for it. The field is as wide as the wider of
what it shows empty and what it shows at its widest, and its indicator,
whatever its `size`, which applies to none of these types.

What a browser has that this does not: a week picker's column of week
numbers; a calendar that blocks the days off a `step`; a year of more than
four digits typed rather than stepped to; a `list` of suggestions; and the
`::-webkit-datetime-edit` pseudo-elements, which are not read. A page's
`valueAsNumber`, `valueAsDate`, `stepUp()` and `stepDown()` do not know these
types yet.

### File inputs

```jsx
const onPickFiles = useHtmlFilePicker();

<Html source={page} onPickFiles={onPickFiles} onSubmit={post} />;
```

An `<input type=file>` is a button and what it holds, as wide as Blink's, and a
press anywhere on it asks `onPickFiles`, so one a page makes transparent over
what it draws works as it does in a browser. So does a press on its `<label>`,
and a page's `click()` or `showPicker()` under a user's press or key, which is
how a page's own button opens one that is hidden: such an input needs no box.
Without `onPickFiles` it opens nothing: a component that shows a page does not
open a dialog for it.

`onPickFiles` is handed the element, `multiple` and what `accept` names, and
answers with files or, for a dialog dismissed, null. What comes back is told as
`input` and `change`; a dialog dismissed, or one that changed nothing, as
`cancel`. A page's `click` that it cancelled asks nothing.

| `HtmlFile`     |                               |
| -------------- | ----------------------------- |
| `name`         | Its name, with no path.       |
| `type`         | Its MIME type, or `''`.       |
| `lastModified` | Milliseconds since the epoch. |
| `bytes`        | What it holds.                |

`useHtmlFilePicker()` is core's file dialog, on the best rung the machine has,
with `accept` as its filters, and `readHtmlFiles(paths)` reads what it answers
with; `fileTypeOf(name)` is the type a file goes by, by its extension, since
nothing on a disk says. **A host whose documents are in a `<Frame>` pane shows
the dialog itself**: a pane has no NSApplication on a Mac to show a panel from.
It hands the pane the paths, `acceptFilters(accept)` being the dialog's filters,
and the pane calls `readHtmlFiles`, as the example browser does, so that nothing
of a file passes through the host.

A form with files in it posts them: `multipart/form-data` has each with its
name, its type and its bytes, and `body` is then a `Uint8Array`, which a host's
`post` hands on as it does text; the other two encodings send the file's name.
An input with nothing in it goes as HTML has it, one file with no name.
`required` is satisfied by a file, and a reset empties the input.

A page's `input.files` is a `FileList` of `File`s, the same list until what the
input holds changes, and a `File`'s bytes cross as the page reads them, so a
video chosen to be uploaded need never reach the page at all. `value` reads
`C:\\fakepath\\name`, and takes nothing but `''`. `files` takes another
input's list, or a `DataTransfer`'s, and tells no event. `new FormData(form)`
holds the files, and `URL.createObjectURL(file)` shows one in an `<img>` before
anything is uploaded. Not here: `webkitdirectory`, `capture`, and
`showOpenFilePicker`, which is left out rather than half there, since a page
that finds it goes on to `showSaveFilePicker` and handles it can write to.

## Video

```jsx
const plays = useSupports('mediaPlayback');
<Html
  source={page}
  baseUrl={url}
  onResource={(r) =>
    r.kind === 'video'
      ? plays && allowed(r.url)
        ? { kind: 'video', src: r.url }
        : null
      : load(r)
  }
/>;
```

**A `<video>` is core's `<video>`, mounted over the box layout gave it**
(react-x11 2.33.0, its `docs/architecture/video.md`, 8.2). A drawn video
would be a picture of a video, as a drawn control would be a picture of a
control, and core's element already does everything a player has to: it
plays a file or a URL with the platform's player where there is one —
AVFoundation on macOS — shows frames an application decodes on every
backend, goes on a layer of its own on macOS when nothing is over it, and
is drawn into the window when something is. So the document lays the
video's box out and paints what it always did, its background, its border
and its poster, and the player goes over the poster: transparent until it
has a frame, and the picture from then on.

**What it plays is the host's to answer**, through `onResource`, because
nothing is fetched here: each source is asked for as `kind: 'video'` — the
`src`, or else each `<source>` whose `media` holds, in turn, with the `type`
it gives — and the answer is one of

| answer                      | what plays                                                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ kind: 'video', src }`    | `src`, a path or a URL, opened by the platform's player itself. Ask `useSupports('mediaPlayback')` first: false on X11 and Wayland, where core refuses a `src` — and the document goes on to its next source, and then to its poster. |
| `{ kind: 'video', frames }` | A `VideoFrames` sink (core's `useVideoFrames`, `createVideoFrames`) the host decodes the video into, an `ffmpeg` pipe or a decoder of its own. Shows on every backend.                                                                |
| `null`                      | Nothing: the next `<source>` is asked for, and with none left the video is its poster.                                                                                                                                                |

A page that scripts its player asks first, with `canPlayType`, which is
the host's to answer too (`scripts.canPlayType`), and which says what
`MediaSource` takes: an HLS player whose types `MediaSource` turns down sets
the playlist as the `src` only where the answer for
`application/vnd.apple.mpegurl` is not `''`, as on Safari, and AVFoundation
plays a playlist from its URL. Where the answer for MP4 is not `''` either,
`MediaSource` takes H.264 and AAC, and hls.js streams them through it.
`canPlayMedia` answers for the platform's player, where
`useSupports('mediaPlayback')` says there is one; the example browser hands
it on.

**A source's codecs are the player's to judge.** A page lists a video's AV1
file before its H.264 one, and AVFoundation decodes AV1 only on a Mac with
an AV1 decoder, an M3 or later: handed the AV1 file, an M1's player shows
nothing and reports no error.
So `canPlayMedia(type, platform)` and `videoSource(url, type, page,
platform)`, and `HtmlNetwork.resources`' `canPlayType`, take what the player
says of a type with its `codecs` (core's `canPlayMediaType(app, type)`):
a source it cannot play is passed over for the next, and `canPlayType`
answers `''` for it and `'probably'` for a type it plays that names its
codecs.
Where the player cannot say, the container decides, as before.

**A remote file reaches the player through the network's relay**
(`HtmlNetwork.playerUrl`, `media-relay.ts`), which `resources` hands the
player in its place: a URL on the loopback server feeds are read from, which
answers in byte ranges whatever the origin does.
AVFoundation reads a progressive MP4 a range at a time and plays nothing
from a server that answers a range with the whole file and a `200`, with
"Operation Stopped": chrome.dev serves its videos so.
An origin that answers `206` is passed each range as the player asks it,
and one that sends the whole file is read once and kept as it arrives, each
range answered from it, up to 512 MB across every file and let go a minute
after its last read.
Each request is the page's, with its cookies, its referrer and
`Sec-Fetch-Dest: video`.

A `src` the player then fails on — a container it has no reader for, a URL
that does not answer — is the next source's turn too, as HTML's `<source>`
list goes. **Which sources those are is decided once**, for the document as
it is when the video is first shown, as HTML's resource selection runs
once: a window narrowed past a `<source media>` goes on playing what it
played, in Chrome as here, and only a change to the video's sources chooses
again. Handing over a `src` is the host letting the player make the
request: the player fetches it, not this component, and with whatever
policy the platform's player has.

`autoplay`, `loop` and `muted` are handed to the player as the markup has
them, until something asks otherwise. **What a page's script asks of a
video is its player's**: `play()`, `pause()`, `muted`, `volume`,
`playbackRate`, and a seek through `currentTime`, which [`scripts`](#scripts)
hands to the handle's `setMediaState` and the player is told as core's
`<video>` props — the same player, since none of them is in its key. Three
things about it are decisions:

- **It is kept for the element**, not the player: a video a page paused
  while it was hidden — a tab's, behind another — is mounted paused when it
  is shown. A player's `paused` is left to `autoplay` until something says,
  and is the player's to keep from then on.
- **The page is told what it asked, as HTML tells it** — `paused` at once,
  `play`, `playing`, `pause`, `volumechange` and the seek's events in tasks
  after, and `play()`'s promise kept, or turned down by a `pause()` that
  came before its task, as Chrome's is. **Nothing comes back from the
  player**, but for a `MediaSource`'s stream's (below): where there is no
  network, `currentTime` is where the page last sought, a video that ends is
  not paused, and a press on one with `controls` is not told to the page. An
  `autoplay` video reads as playing from the first.
- **Where the page's requests reach a network, the page loads the media
  itself, as far as its metadata** (HTML 4.8.11.5). Setting `src`,
  `load()`, `play()` or `pause()` on an element that has selected no
  source, a `<source>` put in one, and the media the parser makes select a
  source as HTML's resource selection algorithm does: `networkState` is
  `NETWORK_NO_SOURCE` at once, and at the next stable state it fetches its
  `src`, or else its `<source>`s in turn from the source pointer, each one
  without a `src`, whose `media` does not hold or whose `type` cannot play,
  or whose fetch fails, told `error` — but one a page took out or moved
  while it was fetched, which is let go without one, as browsers have it.
  With none left it waits, `NETWORK_NO_SOURCE`, for a node put in after the
  pointer; a `<source>` put in before the pointer is never tried. The
  document's `load` waits while one is choosing or fetching, until its
  first frame is in. `preload="none"` suspends before anything is fetched
  (`NETWORK_IDLE`, `suspend`), until it is played, and `loading="lazy"`
  holds the whole selection, and no `load`, until the element comes within
  1250px of the viewport, is played, or is made eager: one with no box, or
  in no document, never loads. A seek before the metadata, or a `#t=` in
  the URL (Media Fragments, in Normal Play Time), is where it starts:
  `currentTime` reads it at once, and it seeks there once its metadata is
  in. Taken out of the document, it pauses at the next stable state.
  `played` is the ranges its clock ran over, `seekable` all of a fetched
  source once its length is known, and `ended` is false while it loops.
  Where its frame's `allow` sets `media-playback-while-not-visible` to
  `'none'` (WICG's iframe media pausing, tentative), it pauses, and `play()`
  is turned down with `NotAllowedError`, while a frame around its document
  is `display: none`, `visibility: hidden` or of no size; scrolled out of
  view counts as shown. The source is fetched through
  `scripts.fetch`. The host reads the container's head, MP4,
  WebM, MP3, WAV or Ogg, for the duration and the video's size, and
  `64 KiB` past it, then lets the rest go: the player fetches what it
  plays. The page hears `loadstart`, `progress`, `loadedmetadata`,
  `loadeddata`, `canplay`, `canplaythrough` and `suspend`; `stalled` after
  three seconds with nothing; a source no container is read from is an
  `error`. **An HLS playlist is read as one** (`readPlaylist`, by its type
  or its `#EXTM3U` line): a media playlist's segments summed for the length,
  `Infinity` where it has no end, and a multivariant playlist's first
  variant, which a player starts on, for the size and, from its own
  playlist, the length — and no segment, which is the player's. Read as a
  container, every playlist was an `error`: YouTube's embed sets its
  playlist as the `src` wherever `canPlayType` takes HLS, and loaded it
  again and again, with the player under it mounted each time. Its `readyState`, `duration`, `videoWidth` and `currentTime`
  are this model's, and the clock runs while it plays, `timeupdate` four
  times a second, looping or ending at its duration. The bytes are read
  host-side and never reach the page's realm, since another origin's are
  not the page's to read. It is still not the player's state: a player
  that falls behind is not heard.
- **A clip a page appended goes to the same player, as a file.** AVFoundation
  does not open WebM, and it does play the same VP9 in an MP4, on the
  system's decoder. So what a page appends to a `MediaSource` is read as far
  as its packets (`scripts/webm.ts`) and written around them as an MP4
  (`scripts/mp4.ts`): nothing is decoded or encoded, a clip takes a
  millisecond or so, and the player seeks it to the frame in some 10 ms,
  which is what a scroll-scrubbed video asks of it. The file is in a private
  temporary directory, and goes with the `MediaSource`. On a display with no
  player — X11 and Wayland — `addSourceBuffer` refuses the type, and the page
  takes the path it has for one it cannot decode. The VP9 decoder is one
  macOS hands out only to a process that asks, which `@windowkit/appkit` does
  from 0.30.2; before that a `vp09` track opens and shows nothing.
- **A stream a page appends goes to the same player, as a playlist the host
  writes as it is appended** (`scripts/feeds.ts`, `fmp4.ts`,
  `loopback.ts`). AVFoundation opens a URL and reads no bytes it is handed,
  and it reads fragmented MP4 a segment at a time from an HLS playlist that
  may still be growing (`EXT-X-PLAYLIST-TYPE:EVENT`). So the host keeps what
  a page appends as MSE's track buffers — `buffered`, `remove()`, the
  timestamp offset, the append window, `abort()`, `changeType()` and the
  quota as MSE 3.5 has them — and cuts the frames into segments of two
  seconds of its own, served on 127.0.0.1 under a token of 128 random bits
  that only the player is handed. The page's bytes are not passed on as they
  came: YouTube appends a segment in pieces of ten kilobytes, and the player
  is handed a segment as its frames are whole, each sample's bytes as
  appended, from timestamps that start where the playlist does. A new init
  segment is a new `EXT-X-MAP`, which is how YouTube's 480p becomes 720p.
  What the player does is the page's: its clock follows the player's time
  from the first, waits where what is buffered ends, with `waiting`, and
  goes on, with `playing`, when the page appends more; the stream's end is
  the player's end. A seek inside what the player has is the player's; one
  past it, or near the end of what is listed, is a playlist of its own from
  the key frame before where the page went, handed to a new player that is
  sought there. What AVFoundation does with such a playlist decided the rest,
  each found by playing one to it: it will not start, seek or go on within
  three target durations of the end of a playlist that grows, and refuses a
  shorter `HOLD-BACK`, so segments are short, cut inside a GOP where one is
  longer, which it decodes across and seeks into correctly; it starts a few
  segments from the end of the first playlist it reads, whatever
  `EXT-X-START` says, so the first lists two; it waits a target duration for
  the next playlist unless the server can block (`CAN-BLOCK-RELOAD`), when
  it takes each segment as it is listed; and a blocked reload is held for as
  long as the page appends nothing, since answered with the playlist it had,
  a player at its end failed (`-15416`) or said it had ended. Audio that
  starts after the video's key frame, as YouTube's does after a seek, is
  `EXT-X-GAP` until it starts. Only the frames of what the player is half a
  minute past are let go, beyond what the page removes. On X11 and Wayland,
  with no player, `MediaSource` takes none of it.
- **A press on a video with `controls` is kept the same way**, so a script
  that pauses a video the press played changes what the player was told,
  and pauses it.

**The video takes its stream's size** once the player knows it, as
HTML has it: a box that sets neither side is the video's size, and one that
sets a side takes its ratio, where it was its poster's, or 300×150.

**A player is only mounted where one can stand for the video**, and the
rest keep their posters:

- **What the document paints after the video is painted over the player
  again.** A player is over the whole document, so a caption laid across a
  video, a play button in its corner or a gradient over a hero would be
  hidden under it. Up to four such boxes, with the boxes in them the
  document paints as layers of their own, 32 layers in all, are painted a
  second time, on a `<canvas>` mounted after the player, as the document
  paints them: through
  a box's own transform, at its own opacity, through its own filter, blur
  and all — diabrowser.com's hero plays under a dock whose arc a scroll
  scales and whose halo is blurred and faded. The test is the one a
  [lifted animation](#what-renders)'s layer is held to, and what it asks of
  a box is what it draws over the picture, not how far what it holds
  reaches: an empty box laid over a video, or a header whose hidden menu
  hangs over it, is over nothing. A video in a box's flow is under what is
  painted after that box, and under what its flow paints over it — a
  caption pulled up across it — which no box after the player can paint
  again, so that keeps its poster. So do a video and a box over it that a
  box around both fades, which the document fades as one group, a box over
  it that a box with round corners clips — but the box that clips the video
  too, whose corners the canvas is cut with: YouTube rounds its player, and
  its controls, spinner and gradients are in it with the video — more than
  four of them or more than 32 layers, and both under a scale. On macOS a
  player with a box over it is drawn into the
  window, as core draws one with anything over it, rather than on a layer
  of its own.
- **A box fixed to the viewport is asked about as the pane scrolls**, and
  at each paint, since a fade changes what it draws and lays nothing out. A
  solid band that comes over a playing video, a header, cuts the player
  where it reaches it. What lets the video show, or stands in its middle, is
  painted over the player with the boxes above, and counts among the four:
  YouTube's embed fixes its controls over the whole player and fades them
  in, translucent, over the video. One that cannot be painted there hides
  the player for as long as it is there, the poster showing in its place and
  the video playing on. Only one the document paints after the video is over
  it: a fixed box before it in the paint order is under it wherever the
  scroll has it. A frame has nothing painted over it, so it is hidden whole
  by what it cannot be cut around — joshwcomeau.com's floating like button,
  fixed beside its article and before its playgrounds in the tree, hid each
  playground's result.
- **A video in a box fixed to the viewport plays where the viewport is.**
  Its rect is where layout put it, at the document's top, with `atViewport`
  set, and the player goes in a box core keeps at the viewport, as a
  [frame](#embedded-content)'s mount does, so it stays with the fixed box as
  the pane scrolls and a scroll tells `onMedia` nothing. m.youtube.com keeps
  its player in a fixed box under its header. What the fixed box paints over
  the video — the controls a phone's YouTube lays over its player and fades
  in, one box the document paints as thirteen layers — and the boxes fixed
  over it after it are painted over the player again, as for any video, in
  the same terms: no scroll moves one against the other. What the document
  scrolls under it cannot be, and a video with such a box over it keeps its
  poster, as one with more over it than is painted again does.
- **What a rectangle cannot follow** — a transform that turns or scales the
  video or a box around it, a `clip-path` or a mask, or corners of its own,
  or of a box around it that cuts it, that are not all one circle — keeps
  the poster. A box that clips it cuts the
  player, a card with round corners rounding it, and corners of its own
  that are one circle round it.

The picture is fitted by the video's `object-fit` — `contain`, from HTML's
style sheet — and centred whatever `object-position` says. The opacity the
document fades it by fades the player.

**There are no `controls` drawn.** A press on a video with `controls` plays
and pauses it, as one in a browser does, and the pointer over it is the
arrow rather than the document's I-beam; a press on one without goes to the
document, so a drag across it selects the text around it. A transport bar
is an application's to draw, around the document. An `<audio>` is not a
video: see [Audio](#audio).

## Audio

```jsx
const plays = useSupports('mediaPlayback');
<Html
  source={page}
  baseUrl={url}
  scripts
  onResource={(r) =>
    r.kind === 'audio' || r.kind === 'video'
      ? plays && allowed(r.url)
        ? { kind: r.kind, src: r.url }
        : null
      : load(r)
  }
/>;
```

**An `<audio>` a page plays is core's `<audio>`** (react-x11's
`docs/elements.md#audio`): the platform's player with no picture —
AVFoundation on macOS, and a `<Frame>` pane's host for a pane. One is
mounted for each audio element a page's script plays, in the document or
made with `new Audio()` and never put in it, as a child of `<Html>` that
takes no room. HTML's `<audio>` without `controls` is `display: none`, and
there is no bar drawn for one with them.

**Nothing is asked for until it is played.** An `<audio>` is asked for as
`kind: 'audio'` the first time the handle's `setMediaState` is told it plays
— which is what a page's `play()`, or its `autoplay` once loaded, comes to
through [`scripts`](#scripts) — so a page that makes an element for each
blip asks for each only as it sounds. Its sources are asked for as a
video's are, its `src` or each `<source>` in turn, and the answer is
`{ kind: 'audio', src }`, which the player opens itself, or `null`, which
is the next source's turn and, with none left, nothing heard. Nothing else
plays one yet: there is no sink for decoded samples, as `frames` is for a
video, so where `useSupports('mediaPlayback')` is false — X11 and Wayland —
a host declines it, and the page plays on unheard, as it did before.
`HtmlNetwork.resources` and `useHtmlNetwork` answer it as they answer a
video, and decline WebM and Ogg, which AVFoundation does not read.

What a page's script asks — `pause()`, `muted`, `volume`, `playbackRate`, a
seek — goes to the playing player as core's props, as a video's does. Two
things are not as a video's:

- **The page's clock is the player's.** A video's player says nothing back
  to the page; an audio's says its length, how far it has got, its end and
  its failure, and the page's media element follows it: `duration` is the
  player's, `currentTime` is set to where it says it has got four times a
  second and runs on between, and `ended` is fired when the player ends,
  not when the page's clock reaches the length — a page that goes on to the
  next file at `ended`, as a read-aloud does, would otherwise cut its last
  word off. Where nothing loads the media for the page, the player's
  metadata is what readies it. News of a source the element no longer
  plays is a player's that is gone, and nobody hears it.
- **Its end lets the player go.** An `<audio>` played again after its end
  is played from its start, by a new player, as HTML plays an ended one;
  and a page's thousand blips hold no thousand players. A failure is the
  next source's turn.

There is no autoplay policy yet: a page plays when it asks, as it did when
nothing was heard, so a host that shows pages it does not trust should
mute them itself until the user has used them.

## Embedded content

```jsx
<Html
  source={page}
  baseUrl={url}
  renderEmbedded={(e) =>
    e.kind === 'iframe' ? <FramePage frame={e.element} /> : null
  }
/>
```

**A `<canvas>` the host has a picture of is drawn by the document.**
`canvasImage` answers it for each canvas — an ntk `Image` of its pixels,
which a host's script engine drew — and the document draws it in the
canvas's content box as it draws an `<img>`, with its `object-fit` and its
corners, in its place in the paint order: a header fixed over it, a box
positioned on it, a scroll container's clip and every transform around it
hold as they do for any image. `handle.canvasChanged(element)` repaints it
where it is. A canvas with no picture is the empty box it was, and is still
reported to `renderEmbedded`.

**An `<iframe>`, a `<canvas>`, or an `<embed>` or an `<object>` that shows
no image, shows what the host mounts over it.** The document lays each out
as a box of its size and draws nothing in it, since nothing is loaded or
run here, and an `<object>` is one only where the host answered its `data`
with `{ kind: 'document' }`. One that shows an image draws it, and is not
reported. `renderEmbedded` is
called with where the element's content box is, in this component's space,
and what it returns is mounted there, filling it, beside the document, as a
[video](#video)'s player is. The rect carries the `element`, its `kind`, the
content box, and, where they apply, the `clip` the boxes around it cut it
to, the `radius` of its corners, its `opacity` and `hidden`. They are cut,
rounded and faded by the boxes around it, and cut by a box fixed to the
viewport as the pane scrolls, as a player is. One they cut away entirely
has a `clip` of no size inside them: the box that scrolls the document
reaches as far as anything mounted beside it, so a canvas a scroll
container holds out of sight, mounted at its own place, made the page that
much taller. The boxes that take the focus for links are placed the same
way.

**What is mounted stays the same node while the element moves**: it is
keyed by the element, so a layout that moves an `<iframe>`, or a scroll
that cuts it, keeps the document in it and its scripts running. A new
`source` is a new document, its elements new, and is mounted again, as a
browser loads a page's frames again with the page.

The rules a player is held to hold here too, for the same reason — what is
mounted is over the whole document: an element the document paints
something after, over its box, is given nothing, and so is one a transform
turns, skews, flips or scales one way more than the other, or a
`clip-path` or a mask cuts. Answering null leaves the box the empty one the
document laid out.

**A scale the same both ways is a rectangle still, and the mount is drawn
at it.** Where every transform on the element and around it is a scale the
same across as down and a move — a slide deck's stage, `translate(-50%,
-50%) scale(0.6)`, fitting a 1920 by 1080 slide to the window — the rect is
where the element is drawn, its clips where theirs are, and its `zoom` is
the scale. What the host returned is mounted under core's `scale` prop at
that factor, in a box the element's own size before it, so an `<iframe>`'s
document is laid out at its CSS size, 1600 by 700, and drawn at 0.6, its
text shaped at the size it is drawn at, as a browser draws a frame on a
scaled slide; a press on it reaches the point of the document under it. A
[video](#video) under such a scale plays where it is drawn, the picture
fitted to that rect; one the document paints over keeps its poster there,
since what is painted over a player again is painted where it is laid out.

**An element in a box fixed to the viewport is mounted where the viewport
is.** Its rect is where layout put it, at the document's top, with
`atViewport` set, and what is mounted goes in a box core keeps at the
viewport, as a [widget](#forms)'s does in a fixed header: a slide deck
fixed over the window keeps its frame on the slide as the pane scrolls,
and a scroll asks `renderEmbedded` nothing. A box fixed beside it does not
cut it, since the scroll moves neither against the other; one fixed over
it and painted after it keeps it from being mounted. A video fixed to the
viewport is mounted the same way, and what is painted over it is painted
over its player again (see [Video](#video)).

**An element in a sticky box goes with the box.** Where the box is one the
viewport keeps, the rect is where the flow has the element, with `held` set,
and what is mounted is moved by as far as the box is held, in the frame the
pane scrolls, so a sticky sidebar's `<iframe>` or `<video>` stays in it and
a scroll asks `renderEmbedded` nothing. Under a scale it moves as far as
the document draws the box to. A mount is the same node whether
its box is sticky, fixed or neither, so a page that changes which at a
breakpoint keeps the document in the frame and the video where it was.

**What a mount stands for decides where the pointer goes.** The boxes a
mount is cut and placed by take no pointer of their own: a press lands on
what the host mounted, or goes through it, where that lets it, to the
element in the document — a canvas's picture does, so the page hears the
press on its `<canvas>`. A press that lands on what the host mounted is
that mount's, as a key typed in it is: where it is another `<Html>`, a
summary it draws opens once and a link or a form in it is its own to
follow or send, and the document around it is told of none of it — it had
been, and shut again every `<details>` a frame's summary opened. And
**only what draws something covers a mount**:
a box faded to nothing or hidden all through, as a menu's backdrop kept
fixed over the viewport often is, neither cuts one nor keeps one from
being mounted, and neither does the overflow of a box beside it that a
box which clips it cuts away, nor a box that draws nothing of its own over
it — no background, border, shadow, picture or text — however large: a
menu's overlay kept fixed over the viewport, transparent until the menu
opens, is a frame for the menu and no more over the mount than its empty
middle is (the same holds for a [video](#video)'s player).

**What a host mounts over a frame is usually another `<Html>`, handed the
frame's document rather than a source.** `document` draws a tree the host
holds and changes, in place of parsing `source`, which is then not read: a
frame's, which the page's scripts write into. It is complete as it is
handed over, and what changes in it is told through the handle's `refresh`,
as a script's changes are. `scripts` draws a page's frames so, each running
its scripts in a realm of its own (`src/html/scripts/frames.ts`): a host
that turns scripts on gets them with no `renderEmbedded` of its own, and
one that has one is asked first. An `<iframe srcdoc>` shows the markup its
attribute holds, ahead of any `src`, as a document at `about:srcdoc` of the
page's origin, with the page's base — `location.origin` reads `null` in one a
sandbox gives no origin, as its blob URLs say — and goes to it again when a script
sets the attribute, changes it or takes it away, to its `src` then, as
HTML's "process the iframe attributes" has it; a `src` set while it has a
`srcdoc` goes nowhere. A server-rendered `<iframe>` a React page hands its
`srcdoc` after hydrating had its first `about:blank` by then, and stayed
blank.

**A response of no content navigates nothing** (HTML 7.4.2.3.3): a frame sent
to a 204 or a 205 goes on showing what it showed and hears no `load`, and so do
the example browser's tab and the WPT harness's windows, a popup's initial
`about:blank` among them. A frame's `marginwidth` and `marginheight` are its
document's body's margins, under the body's own `marginwidth`, `leftmargin`,
`marginheight` and `topmargin`, each of which sets two sides; `rightmargin` and
`bottommargin` set nothing, as in Chrome and Firefox.

**An `<object>` and an `<embed>` hold a document as an `<iframe>` does**,
where `scripts` draws frames: one of HTML or XML is mounted over the box, at
300 by 150 where nothing sizes it, with a realm of its own where it has a
script. An `<embed>`'s is reached by `getSVGDocument()`, for a drawing alone,
as it has no `contentDocument`. One that could not be had is no document: an
`<object>` answered with an error status shows its fallback content and hears
`error`, and an `<embed>` of an image or of something only a plugin reads
holds none, and hears `load`. An `<embed>` loads only while it is rendered, so
not under `display: none`, and not in a `<video>`, an `<audio>` or an
`<object>` that shows something else, and one a script comes to show loads from
then on. What `content-visibility: hidden` holds is rendered. A `javascript:`
address does nothing, and tells nothing.

**A drawing in either is a picture until something can change it.** It keeps
the image's natural size and `object-fit` reaches it, and it is drawn in its
place in the paint order, as an `<img>` is. A drawing with a script in it, or
one a page's script has written into, is mounted over its box as a frame is,
at that same size, from then on: a picture cannot show what either did. The
difference shows in a drawing with no script that animates or has links,
which stays still and takes no press, and `object-fit` does not reach one
that is mounted. And no view lays a picture's document out, so what a page
reads of its layout, a `getBoundingClientRect` in it, comes to nothing.

**A frame's document has a viewport of its own: its frame's content box.**
Its window's `innerWidth` and `innerHeight`, `matchMedia`, `visualViewport`
and `getComputedStyle`'s media queries answer for it and not for the page,
whether the frame runs in a realm of its own or in the page's — a frame
with no script in it, its initial `about:blank`, one a script writes into.
Its `<style>` sheets are each under their `media`, and one of another type,
disabled or under `print` styles nothing, as a page that sets a sheet's
`media` reads at once.
A `<link>`ed sheet styles it as the view that draws the frame loaded it, and
one no view has loaded yet styles nothing.
Its `device-width` and `device-height` are the screen's, the page's, as its
`screen.width` is.
A page that lays the frame's box out again is the frame's `resize`, and a
`change` at each of its media query lists whose answer moved; a frame with
no realm of its own has animation frame callbacks of its own, which run
after the page's in tree order, as each document's do in a browser, and a
frame with no realm of its own tells its `scroll` at the page's scroll
steps, at its document, bubbling to its window, and its `scrollend` a frame
on; its CSS animations' and transitions' events come at the page's frames.
Not yet: a frame in a realm of its own runs its frames on its own clock,
apart from the page's. A frame whose
`scrolling` is `no`, `off` or `noscroll` shows no scroll bars, whatever its
document's `overflow` (HTML 15.4.4).
A frame's document no view draws, as one with no box or none laid out yet,
runs its CSS animations on a timeline of its own as `getComputedStyle`
reads it, each from where it is first styled, since no paint shows it.
Not yet: one a view draws is read with its animations at rest, a forwards
fill at its end, where the view's timeline has them.
Its container queries and container units read its containers as the view
that draws it laid them out, and one on an axis no container has is the
frame's viewport's.

## A page's canvas on the native context

On the Cocoa backend, with a react-x11 whose context has `readPixels`
(3.2), a page's 2d canvases are replayed
on CoreGraphics instead of rasterizing them in the page's realm,
and where react-x11 can, shows the result on a layer of its own with no
copy of the pixels. `REACT_X11_NATIVE_CANVAS=0` turns it off. On a page that redraws windows of canvas every frame
(wland) the page's own frame rate went from 1–3 to about 45 and the
document's repaints of the canvas stop. Edges are
CoreGraphics's, and a canvas that uses a shadow, a pattern or an operator
that clears what a draw misses goes on in the realm. See
[the design note](../prd-native-canvas.md).

## Popovers and dialogs from the markup

**A page's menus, drawers, toasts and dialogs open and close with no script
at all**, as they do in a browser with JavaScript off. HTML says how from
the markup alone, and a page written to need nothing else — Alloy CSS's,
say — has nothing else:

- **A button's `popovertarget` shows, hides or toggles the popover it
  names** (HTML 6.12), as its `popovertargetaction` says, and is the
  popover's implicit anchor, so `position-area` and `anchor()` place it
  against the button.
- **A button's `command` runs at the element its `commandfor` names**
  (HTML 4.10.6): `show-modal`, `close` and `request-close` at a
  `<dialog>`, `show-popover`, `hide-popover` and `toggle-popover` at a
  popover. A custom command, one starting `--`, is told as `command` and
  does nothing more. A `<button>` with a `command` or a `commandfor` and
  no `type` is no submit button, and in a form runs nothing at all.
- **A `<form method="dialog">` sent closes the dialog it is in**, its
  return value the submitter's `value`, and sends nothing (HTML
  4.10.21.3). It is validated first, as any form is: a `required` field
  left empty keeps the dialog open and is focused, and `formnovalidate`
  goes past it.
- **A modal dialog is focused as it opens** (HTML 4.11.4.2, the dialog
  focusing steps): what in it says `autofocus`, or else the first thing in
  it Tab reaches, or else the dialog. One a press opened lights no ring,
  as Chrome has it. What had the focus has it back as the dialog closes.
- **A press and a release outside the `auto` popovers hide them**, but for
  the one the press is in and the one a button it is on shows, and **a
  press on a modal dialog's backdrop closes it where its `closedby` is
  `any`** (HTML's light dismiss). The press's click is still the click of
  what was under it as it went down: a menu leaving under an exit
  transition does not take it from the button beside it.
- **Escape hides the last `auto` popover shown, or closes the last dialog
  opened**, whichever came last, after a `cancel` the host may cancel, where
  the dialog's `closedby` lets a close request close it.

The host hears each of these through `onDomEvent` (see [Events before their
defaults](#events-before-their-defaults)): `command`, `beforetoggle`,
`toggle`, `cancel` and `close`, any of the cancelable ones cancelled by a
`false`.

Where a script engine runs the document — `scripts`, or a host's own engine,
which says so with `scripting` — all of this is its DOM's to do, as the
engine under `scripts` does it (see [Scripts](#scripts)), and the markup
opens nothing by itself. Two things are simpler here than in a browser: a
`hint` popover is in the one list the `auto` popovers are in, so showing one
hides the `auto` popovers it is not in, where HTML keeps hints apart; and
the events are told as things happen, where HTML tells `toggle` and `close`
in a task of their own.

## Focus and the keyboard

**Tab goes through a document as it goes through a page in a browser**: its
links, its buttons, its summaries, its controls and whatever a `tabindex`
makes focusable, in the order the markup has them, into the document from
the window's control before it and out of it to the one after. Shift+Tab
goes back. A link that is a preview — an `<a>` round an `<img>` — is a stop
like any other.

What is focusable is HTML's (6.6.3), as Chrome reads it: an `<a>` with an
`href`, a `<button>`, an `<input>` that is not hidden, a `<select>` and a
`<textarea>` that are not disabled — in a disabled `<fieldset>` outside its
first `<legend>` they are — a `<details>`' summary, and any element with a
`tabindex`. Of those, the ones that are rendered: an element with no box —
`display: none`, or in a closed `<details>` — is passed, and so is one that
is `visibility: hidden` or `inert`, or inside one that is. A negative
`tabindex` keeps an element out of the order and leaves it focusable. A
positive one is read as zero, as it is on a control's widget: it would put
a page's element ahead of the application's own, and the order between a
document and the window around it is not the document's to set.
A scroll container whose `overflow` is `auto` or `scroll` on an axis is a scrollable region, which a script's `focus()` takes, as Chromium and Firefox have it, and which neither Tab nor a press reaches; the scroll keys then scroll it. One that is `hidden` or `clip` is none.

**`reading-flow`** (CSS Display 4) changes the order Tab reaches a
container's items in, where the markup's is not the order they are seen
in: `flex-visual`, a flex container's items as they are seen — down its
lines and along each from the start of the line, in a `row-reverse` row
right to left as drawn; `flex-flow`, along its flex flow, by `order`;
`grid-rows` and `grid-columns`, a grid's by the row and then the column
each is placed in, or the other way round; `grid-order`, a grid's by
`order`; and `source-order`, a flex, grid or block container's in the
markup's order — and under any of them, `reading-order` on an item puts it
before those of a higher one, its equals keeping that order. What an item
holds is reached in the markup's order inside where the item is reached,
and a container inside it orders its own items again; controls' widgets
are reached in the same order as links. A value that is not the container's
kind's — `grid-rows` on a flex container — is `normal`. It is worked out
from the layout, after every one, so a window that wraps a row's items
onto another line changes where Tab goes. Shift+Tab goes back the same
way.

**The focus is the document's to draw.** The element Tab reaches is
`:focus` and `:focus-visible`, and every element around it `:focus-within`,
so a page's focus styles show — the Zen Garden's `a:focus`, a 5px outline
with its corners rounded, and its previews' lift and glow. Where the page
says nothing, the UA sheet's `:focus-visible { outline: auto 1px
-webkit-focus-ring-color }`, Chrome's, draws the palette's ring round the
element's border box, or round each of a link's fragments. A press does not
focus a link or a button, which it does in a browser: the press focuses the
document, whose selection Ctrl+A and Ctrl+C belong to, and a click on a
link follows it. A press on what has the focus leaves it there, whether it
had it before or a page's `mousedown` just gave it, as a page that focuses a
button itself expects of the browsers that focus none on a click.
A press in a shadow host whose root delegates its focus, and a click on its
label, focus what in it has the focus already, else its focus delegate,
whatever the host's own `tabindex`, and `blur()` on such a host blurs what in
its shadow tree has the focus.
Tab after a press goes on from where it landed, as from a
link pressed or from text between links, which is HTML's sequential focus
navigation starting point (6.6.4).
So does Tab once a script takes the focus away, by `blur()`, by taking out
what had it, or what held that, or by disabling it: from where it stood, as
a live range keeps a place when what was at it goes.
A press inside what has the focus moves the point too: Tab goes on past
what of it comes before the press, and Shift+Tab back to the last of that,
never to the focused element itself.
So does a fragment navigation, to the element it scrolls to (HTML 7.4.6.4).
A focused element a script disables, hides or makes unfocusable keeps the
page's focus, as `activeElement`, until the rendering update after its
animation frame callbacks and resize observers, which blurs it (HTML
8.1.7.3, the focus fixup); one taken out loses it at once.
That update asks the element itself, as the change left it, so the first
frame after the change blurs it however late the document is redrawn.
A focus no widget or stop has taken yet is fixed up the same way, a host its
own `:focus` rule hides among them, and its `blur` reads the style it has
without the focus.
The element focused is scrolled into
view, by the box around the document that scrolls. An element a page's
script focuses is `:focus-visible` only where the user's last input in the
document was not a press, as Chrome, Firefox and WebKit decide it: a menu a
click opens, whose script focuses its first link, draws no ring round it,
where Tab and Enter, or no input yet, draw one. A modifier alone, and a
chord with Ctrl, Alt or Meta, is no input that changes the answer.
`focus({ focusVisible })` decides it where the page says, a field's as much
as a button's (HTML 6.6.3), and the handle's `focus(el, visible)` the same.

**A focus a script asks for is the keyboard's at once.** `focus()` is told
before it returns, and what takes it for a control or a link may be a render
or two away on a page still loading. A key typed until then reaches the page
at that element, and does what it does on a link or a button; only text typed
at a field whose widget is still to come is heard and not typed. A press
elsewhere takes such a focus back, as it takes any.
What is not being rendered takes none: a `hidden` button, what is under
`display: none`, and what a canvas holds where the canvas has no box. What
a rendered canvas holds does, as relevant canvas fallback content, and so
does an element of a drawing whose `<svg>` is rendered.

Tab goes by the document as it stands, so a Tab straight after a script put
something focusable in reaches it.

**Enter follows a link, with a click.** A browser activates a link from the
keyboard with a `click` (HTML 6.5.6), and so does this: `onLink` is handed
the link's `href` and a `MouseEvent` whose `detail` is 0, with the key's
modifiers — Ctrl+Enter is Ctrl+click — and its point the middle of the
link's first fragment, so a handler that asks what is under the click
(`handle.elementAt(ev.x, ev.y)`, for a `target="_blank"`) finds the link.
Space is the page's, as it is in a browser, and follows nothing. Enter or
Space presses a `<button>` — reported through `onControlChange` and then
doing what it does, as a press with the pointer does — and an image button,
at its corner. On a summary it opens or closes its details, as a press on
it does: the `open` attribute is the state, so `details[open]` styles it,
and what it shows takes its place in the order. Ctrl+A and Ctrl+C reach the
document's selection from whatever in it has the focus.

**What takes the focus for a drawn element is a box over it.** A form
control's widget takes the focus itself. A link, a `<button>` or a summary
is drawn, and a drawing takes no focus — so each is given a box with no
paint and no hit area, mounted over the element as a widget is, which core
focuses as it focuses any node: that is what keeps a document's stops in the
window's focus order rather than in an order of their own, what scrolls one
into view, and what an assistive technology hears: the role and the name
the handle's `accessibility()` answers for the element. A page of
links has thousands of them, and a box each would be a node core walks on
every hit test and every paint, so **only a few are mounted**: the
document's first and last stops, where Tab comes in from either side, and
the one focused with the ones either side of it. Tab goes from one to the
next itself, in the markup's order; one it goes to that is not mounted is
mounted and then focused. Where it runs off the end, the window's own order
takes it on out of the document. The cost is the accessibility tree's: an
assistive technology finds the stops that are mounted, not every link.

## What an assistive technology is told

**An element's role and name are worked out once, by one function, and
everything that tells the platform asks it** (`accessibility.ts`). The
focus stops and the form widgets hand core's accessibility tree the role and
the `aria-label` it answers, and the handle's `accessibility(element)` is the
same answer, so what a test reads is what a screen reader hears.

- The role is the first token of `role` that is a role — case aside, ASCII
  white space between, an abstract role or a misspelling skipped — and a
  `region` or a `form` only where an author named it; else the element's,
  by HTML-AAM, SVG-AAM and DPUB-AAM.
- `role=none` and `presentation` give way where the element can take the
  focus or has a global ARIA attribute, and the parts a presentational table
  or list requires are presentational with it.
- An `<li>` is a list's item only in a list, through anything generic and
  through `aria-owns`; an `<aside>` in sectioning content is complementary
  only with a name; a `<footer>` or a `<header>` in a section is that
  section's (`sectionfooter`, `sectionheader`).
- An element with nothing of its own but `autofocus`, `draggable` or
  `popover` is a `group` (HTML-AAM's minimum role).
- The name is accname 1.2's: `aria-labelledby`, an embedded control's value,
  `aria-label`, the element's own label by HTML-AAM — a control's `<label>`s,
  an input button's `value`, an image's `alt`, a fieldset's first shown
  legend, a table's first shown caption, a drawing's `<title>` — then its
  content where its role is named by it, then its `title`.
- A dialog or an article no author named is named by its first heading.
- Text is what the document draws: white space collapsed, `text-transform`
  applied, and a `::before` or an `::after` with its counters counted. A
  box of its own is set apart by spaces, and so is a part of a name that is
  no part of what an element holds: a reference's, an attribute's, a
  value's.
- What is hidden — not rendered, `visibility: hidden`, `aria-hidden` — is
  left out, but what `aria-labelledby` names hidden is read whole, and what
  `aria-owns` takes out of a hidden subtree is not in it. The element asked
  about is named whether or not it is rendered: a closed `<dialog>`, an
  `<audio>` with no controls, a map's `<area>`.

Where browsers differ, this is Chromium's: a cell's or a row's name is not
its content, a figure's is not its caption's, and an image with no source
and no name is still an image.

Not yet: the document itself is one node of core's tree, and of what is in
it only the mounted focus stops and the widgets are nodes, so an assistive
technology walking the tree finds the links and controls on screen and not
the headings around them; `content: … / "alt"`, CSS's alternative text, is
parsed, draws nothing and reads back after the content, as in Chrome, and is
in no name yet, nor a `::marker`'s; and `text-transform: full-size-kana` is in the
name as drawn, where browsers leave it out.

## Events before their defaults

**Something that happens to a document is told to the host before this does
anything about it**, through `onDomEvent` — one synchronous callback, handed
an `HtmlDomEvent` with its `type`, its `target` in the DOM and what the
event carries, and whose `false` cancels an event that can be, as
`preventDefault()` does. Nothing is dispatched to anything: a document has
no listeners, since nothing runs in it. A host that has some — a script
engine over the DOM, as the browser example's is, or an application wiring
behaviour onto a document with `domutils` — dispatches them, and answers.

**A press moves the focus after its `mousedown`**, as its default action,
which is the order all three engines have. The host hears the press with
`activeElement` where it was, then `focusout` and `focusin`, and a `false`
leaves the focus where it is. That is what lets a toolbar keep the caret in
a field, and what keeps Monaco's editor focused when it is pressed. A press
on what `user-select: none` keeps out of a selection starts none and still
moves the focus, since nothing cancelled it.

| `type`                                                    | When                                                                                                     | Cancelling it                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `mousedown`, `mouseup`                                    | A press and a release, on the element under them or a control's element                                  | a press neither focuses nor starts a selection   |
| `click`, `dblclick`                                       | The two of the main button, on the nearest element both were on; or Enter on a link                      | no link followed, no button pressed, no box kept |
| `auxclick`                                                | A press and a release of any other button, on the nearest element both were on                           | —                                                |
| `mouseover`                                               | What is under a pointer that did not move changed, or the pointer came onto a frame's element            | —                                                |
| `mouseleave`                                              | The pointer left the document                                                                            | —                                                |
| `mousemove`                                               | The pointer moved over the element, with the `buttons` held                                              | —                                                |
| `wheel`                                                   | The wheel turned over the element, its `deltaX` and `deltaY` in pixels                                   | the pane the document is in does not scroll      |
| `contextmenu`                                             | A secondary press, after its `mousedown`, as X11 and macOS ask on the press                              | the press starts nothing                         |
| `keydown`, `keyup`                                        | A key, at the control or the stop with the focus, or the `<body>`                                        | the key is not typed, nor does Tab move          |
| `compositionstart`, `compositionupdate`, `compositionend` | What a dead key, the Compose key or an input method is typing, as `data`                                 | the first: none of it is typed                   |
| `input`                                                   | A field typed into, a box ticked, an option chosen                                                       | —                                                |
| `select`                                                  | Text the user selected in a field, by a key, a press or a release in it                                  | —                                                |
| `change`                                                  | A field left, or submitted from, with another value; a box; an option                                    | —                                                |
| `submit`                                                  | A form validated and about to be sent, with its `submitter`                                              | nothing is sent                                  |
| `reset`                                                   | A reset button pressed                                                                                   | nothing is put back                              |
| `focusin`, `focusout`                                     | The focus moved, with the other element as `relatedTarget`                                               | —                                                |
| `beforetoggle`                                            | A popover or a dialog about to be shown or hidden, with `oldState` and `newState`                        | a popover or a dialog is not shown               |
| `toggle`                                                  | A `<details>` opened or closed; a popover or a dialog shown or hidden, with `oldState` and `newState`    | —                                                |
| `command`                                                 | A button's `command` at what its `commandfor` names, with `command` and `source`, the button             | the command does nothing                         |
| `cancel`                                                  | A dialog asked to close: Escape, a press outside one whose `closedby` is `any`, `request-close`          | the dialog stays open                            |
| `close`                                                   | A dialog closed, with its `returnValue` where it was given one                                           | —                                                |
| `load`, `error`                                           | A sheet's `<link>` applied, or its preload's sheet in; or not to be had; what an `<img>`'s image came to | —                                                |

The order is HTML's and UI Events', and three places in it are worth knowing:

- **A checkbox is ticked before its click is asked about**, and a cancelled
  click puts it back — the widget shown as it was — as a browser's does
  (HTML 4.10.5.1.15). A radio checks itself and unchecks its group the same
  way, and a cancelled click checks the one that was. Only a click that went
  on is an `input` and a `change`.
- **A form is validated, then its `submit` is asked about, and its entries
  are built after.** A handler that fills in a hidden field has it sent;
  built before, as they were, it went empty. A form that would not validate
  is told no `submit`.
- **A key is told before the widget types it.** The root hears it in the
  capture phase, before a field does, so a `keydown` cancelled is never
  typed, and a cancelled Tab moves nothing. A key a composition takes is the
  composition's, and is told nothing.
- **A `<link>`'s `load` is told after the restyle that applied its sheet**,
  and what the sheet imports, so a page that takes its old theme's
  `<link>` out on the new one's `load` never shows the document under
  neither; `error` where the host declined it, it failed, or an import of
  it did. Once an `href`: a link given another is told again, and one put
  in for a sheet the document already has is told once a restyle reads it,
  though nothing is asked for.
- **A sheet's `<link rel=preload as=style>` is told as its sheet comes
  in**, asked for through `onResource` as a `stylesheet` and kept for the
  sheet's link to find, its arrival restyling nothing. React commits a
  `precedence` sheet only once its preload has told one or the other, and
  loadCSS turns a preload into a sheet from its `onload`: a playground on
  joshwcomeau.com waited behind a preload that was never told, and every
  later update of the page with it. A preload of anything else is asked for
  nothing and told nothing, as nothing waits on one.
- **A `<link rel=preload as=fetch>` or `as=track` is the document's own
  request**, a potential-CORS one by its `crossorigin`, timed with the link
  for its initiator, and told by its `load` or its `error`.
  Its response waits for the first `fetch()` or `XMLHttpRequest` of the same
  URL, destination, mode and credentials mode, which takes it with no
  request and no resource timing entry of its own, as every browser does.
  A preload with no `crossorigin` is `no-cors`, so a default `fetch()`, which
  is CORS, does not take it.
- **A `<link rel=preload as=script>` or `as=font` is taken by what it
  preloads**, where scripts run: the script, or the face, of the same URL
  and mode is answered with what the preload fetched, and asks the host for
  nothing and makes no resource timing entry of its own.
  A preload's mode is its `crossorigin`, `no-cors` where it has none, and a
  font is `anonymous` CORS whatever asks for it, so a font preload with no
  `crossorigin` is taken by nothing, as in Firefox; Chrome's counts differ in
  WPT's preload-resource-match only because it asks for no font an empty
  element names.
  A request that names other integrity than the preload's makes its own.
  A preload whose body fails its `integrity`, or whose host answered nothing,
  is a network error to what takes it as well, which asks again for nothing.
  What the speculative parse asked for and came to nothing is no preload, and
  the element asks for its own.
- **A `Link` header's `rel=preload` is a `<link rel=preload>`**: the
  response's headers (`headers`, or `scripts.headers`) are read for them, a
  frame's included, and each is asked for as the element would be, before
  anything the markup names, its target resolved against the document's URL.
  What the markup names takes it.
  It is held to the policies its own response brings, by its `nonce`.
  An `imagesrcset` one, as a `<link>`'s, chooses its candidate once the
  document has a viewport to choose for.
- **A `<link rel=prefetch>` a script puts in is the document's own
  request**, sent as a `fetch` is, no-cors, and held to its policies at
  each hop, and told by its `load` or its `error`. WPT's security-features
  tests ask for a resource that way and wait for one or the other, so each
  waited out its time where it was told neither. One the parser met is not
  asked for.

A `mousemove` is told at every move the pointer makes over what the
document draws, a hit test each, which is why a host decides what crossing
it into a page costs: the example's script engine tells a page's moves only
once something in the page listens for what one makes, so a page that does
not asks nothing of the document at all, and an owed layout stays owed. What
a host is told of a move has the samples ntk folded into it (`samples`), for a
drawing tool.

**The mouse is a pointer to a page's scripts** (Pointer Events 3, UI Events),
in the order Chromium has it, which is what WPT holds a browser to:

- A press, a release and a move each go through the same steps. A capture
  asked for changes hands, with the pointer's boundary events to what took
  it, and `lostpointercapture` and `gotpointercapture`. The pointer's
  `out`, `leave`, `over` and `enter` go to what is under it now, and the
  mouse's after them. Then its own event, and the mouse's: `pointerdown` then
  `mousedown`, `pointermove` then `mousemove`. So a press whose listener takes
  its target out has its release told at what held it, after a `mouseover`
  there.
- An element taken out moves what the pointer is over to what held it, with
  nothing told, and the `over` the next event tells has no `enter`, since the
  pointer never left what was around it. That holds if it comes back in the
  same task. A slot taken out leaves what it held where it was.
- What comes under a pointer that did not move is told once the content has
  been still for a tenth of a second, as its boundary events and no move.
- A cancelled `pointerdown` keeps the mouse's press, moves and release back,
  and not its boundary events or its `click`. A disabled control has pointer
  events and no mouse's, and no `click`.
- A press on what the document draws holds the pointer until its release,
  so a stroke dragged off the window goes on being told, at the root element,
  and ends where it should.
- `getCoalescedEvents()` is `[SecureContext]`, and answers a `pointermove`
  with a sample for each motion event the frame folded, adding up to it.
  `getPredictedEvents()` answers nothing here: nothing predicts.
- `pointerType` is `mouse`, or `touch` where core says a press is a
  finger's (its `nativeEvent.pointerType`, which react-x11's Wayland seat
  sets on what it emulates of a touch point; X11 and macOS say nothing of
  one). `pressure` is 0.5 or 0. A pen has no seam yet.
- A finger is pointer 2, captured by what it pressed (10.6, "implicit
  pointer capture"). Its press and moves are the pointer's alone. A tap's
  release is its `pointerup`, its `pointerout` and `pointerleave`, then the
  mouse's events a tap is compatible with — a move, a press and a release
  — and the `click`. A finger that goes 15 logical pixels from where it
  pressed, where `touch-action` lets it pan that way, becomes a pan (see
  [Scroll containers](#scroll-containers)): the page hears `pointercancel`,
  then `pointerout` and `pointerleave`, and nothing more of it, no `click`
  among it.
- A finger is told as Touch Events too, each after the pointer's event it
  goes with, as Chromium orders them: `touchstart` after `pointerdown`,
  `touchmove` after `pointermove`, `touchend` after `pointerup` and before
  the mouse's events of a tap, and `touchcancel` after the `pointercancel`
  of a pan.
  They go to what the finger first pressed, with the one touch, numbered 0.
  A touch's `target` is retargeted where the event is heard, as the event's
  is, so a listener outside a shadow tree reads its host.
  A `touchstart` or a `touchmove` is cancelable only where a listener on its
  way is not passive, as DOM 2.7's default makes one on the window, the
  document, its root and its body.
  A cancelled `touchstart` or `touchend` keeps the tap's mouse events and its
  `click` back.
  The move that would make the finger a pan is told as a `touchmove` first,
  and a page that cancels it keeps the finger a press to its release, as
  Chromium tells a touch before it scrolls.
  Where Chromium goes on telling a panned touch's moves, uncancelable, and
  its `touchend`, this ends it with the `touchcancel`.
  `Touch`, `TouchList` and `TouchEvent` are there, and `ontouchstart` is not,
  as on Chrome on a desktop with no touch screen.
- No pointer lock is to be had: core has nothing that confines or hides a
  pointer. `requestPointerLock()` is told as a failure, with a
  `pointerlockerror` and a rejected promise, and `exitPointerLock()` does
  nothing.

An event's `target` and `relatedTarget` are retargeted across shadow trees
and the path goes through a slot, as DOM 2.9 has it, and a listener at a
target hears capturing listeners first. `window.event` is the event a
listener outside a shadow tree is in.
A mouse event's `offsetX` and `offsetY` are from the padding edge of its
target as it is retargeted where they are read, the host's outside a shadow
tree, and an inline target's are from its containing block's, as Chromium
and WebKit measure them.

A key in a field is told as a `keydown`, a `keypress` where it makes a
character and no chord does, a `beforeinput` the page can cancel and Chromium's
`textInput`, with the edit still to be made; the widget makes it, and its
`input` says what it did (`inputType`, `data`). `getTargetRanges()` answers
what an edit of an editing host will change for as long as its `beforeinput`
is on its way, which is what ProseMirror, Slate and Lexical read. In a field
it answers nothing, as all three browsers have it.

A click on a control's widget — a checkbox, a radio, a button — is the
widget's to tell, as it ticks or presses; a click on what the document draws
is the root's. A press on a `<label>` is a click on the label and then one on
its control, as HTML's activation behaviour is; Enter on a link is a click
whose `detail` is 0, and to a page a click of no pointer, whose `pointerId` is
-1 and whose `pointerType` is empty. `x` and `y` are in the document's coordinates in
logical pixels, as `elementRect` is, and `button` is the DOM's numbering.

A host that runs a page's scripts has what it needs from the handle as well:
`controlValue` and `setControlValue` for `value` and `checked`,
`controlSelection` and `setControlSelection` for a field's selection,
`showPicker` for a control's `showPicker()`, `focus`,
`blur` and `activeElement`, `activate` for a script's `el.click()` once its
own click went on, `submitForm`, `reportValidity` and `resetForm` for a
form's methods, `computedStyle` for `getComputedStyle` — `color-scheme`
read as Chrome reads it, the schemes as written, or `normal` — and
`customProperty` for its custom properties, `offsetRect` for the offset
attributes, `setMediaState` for what a media element is asked to do,
`setScriptAnimation` and `scriptAnimationValues` for its animations, and
`matchMedia` for `matchMedia`. `onParsed` is when the parse
has ended, and `onLoaded` is `load`'s moment.

#### Offsets

`offsetRect` answers what CSSOM View 7's offset attributes do, and where
Chrome answers otherwise than the spec's words, as Chrome does, since a page
is written against it. Its offset parent is the first element up the boxes
around it that is the containing block of an absolute box — positioned,
transformed, contained, or made one by a filter or `will-change` — or the
`<body>`, or, for an element that is not positioned, a `<td>`, a `<th>` or a
`<table>`. A fixed box's is the first that is the containing block of a
fixed one, past a positioned element between, and it has none where it is
fixed to the viewport. An element with no box has none, and no offsets,
and an element with no box of its own — `display: contents` — is passed
over. The offsets are where layout put the box: no transform turns, scales
or moves it, and no scroll moves it, so a tab's `offsetLeft` in a strip that
scrolls is where it is in the strip, which is what a page that slides a
pill under it computes with. Three places Chrome parts from the words:

- **The `<body>`.** One that is not positioned measures from the corner of
  the box it is in, the root's, and one that is measures from its border
  edge, not its padding edge. The `<body>` itself has none, and is at 0, 0.
- **An inline offset parent** measures from its first fragment's border
  edge.
- **A shadow tree.** An offset parent in a shadow tree the element is not
  in — a slot's box, say — is passed over whether the tree is open or
  closed, where the spec's words pass over a closed one alone, and the
  element is measured from it and it from its own, added up. A light child
  slotted inside a positioned box in a shadow tree has the `<body>` for its
  parent and the offsets the two steps come to.

**A script measures the document at the width it is drawn at.** A browser
lays a page out at its viewport's width before any script reads it, so an
inline script, `DOMContentLoaded` and `load` all see the page as it is
drawn. A document mounted with its source is parsed in the render that
mounts it, and core lays it out at the window's next frame, which on a
display's clock is a vertical blank later. So `onParsed` waits for that
first layout, and a host that runs scripts from it never reads a layout
made before the element had a width. One under `display: none`, which core
lays out none of, is told as its parse ends. A load that came first waits
for it, so `onLoaded` is always told after `onParsed`.

**A script waits for the style sheets before it.** A browser holds a script
it meets until the sheets the parser met before it are in, so a script
after a head's `<link>` reads `getComputedStyle` and layout as that sheet
has them. `scriptsUnblocked(script)` is when such a script may run. Until
then the document holds its first rendering for the sheet, and has no
style or layout to answer with. A `<link>` is in once its `load` or `error`
is told, so its `load` reaches the page first, and a `<style>` once what it
imports is in. A sheet under a `media` that does not hold blocks nothing,
and nor does one a script put in. A deferred script or a module asks with
no `script`, and waits for all of them, as a browser runs it after the
parse. An `async` script waits for none, and its host does not ask. A
script ahead of the sheet runs while the sheet is on its way, as a browser
runs it: a head's theme script sets its class on the root before the first
rendering, as it is written to. `getComputedStyle` answers nothing there
yet, where a browser answers from the sheets it has so far.
`DOMContentLoaded` is told after the last script.

**A script the parser meets runs where it is.** With `scripts` on, a
classic script — inline, or with a `src` that is neither `async` nor
`defer` — blocks the parser, as it does in a browser (HTML 13.2.6.4.8): the
parse stops after its end tag, the script runs once its source is here, the
sheets before it are in and the element has been laid out, and only then
does the parse go on. So it sees the document as far as the parser has read
it, and nothing after: in the head `document.body` is null,
`document.readyState` is `loading`, `document.currentScript` is the script,
and an element after it is not there yet. The document is laid out and
drawn as far as it goes while the parse waits, as a stream of it is.

What such a script writes with `document.write` and `writeln` goes into the
input stream straight after it, after what it wrote before, and is parsed
there and then: the markup is in the tree when `write` returns, and a tag it
leaves open is closed by the next write, or by the source after the script.
A script in what it wrote — the shape an ad, an analytics tag or an old
widget embed has, `document.write('<script src="…"></script>')` — runs
before the parse goes on, and what that script writes goes in ahead of what
the script that wrote it wrote after it, as HTML's insertion point has it.
An inline script in what it wrote runs inside the `write`, before it
returns, and what that one writes goes in just after it.
A page's mutation observers hear what the parser puts in the document once
its first script has run, a record a node, and its custom elements are
connected as the parser puts them in. A deferred script and a module run
once the parse has ended, in order, and an `async` one, and one a page's
script put in, as soon as its source is here; each of those holds the
window's `load` until it has run.

A script is started once, as HTML's "already started" has it, and one with
nothing to run is not started: an empty one, or one of a type that is no
script's, is prepared again when text is put in it, when it is given a `src`
it did not have, or when it is moved, once it is a script's. A `src` that is
empty is the element's `error`, a task later. A classic script with a `for`
and an `event` runs only where they say `window` and `onload`, and a script
moved to another document after it was prepared runs in neither and fires
nothing. What a script is comes from its type string, as HTML's step 8 has
it: its `type`, with ASCII white space taken off either end, or `text/` and
its `language` where it has no `type`, matched against the JavaScript types
exactly, so a type with parameters, `text/javascript;charset=utf-8`, is no
script's, and `language=" javascript"` is none either. `module` and
`importmap` are matched as they are written, in any case, with nothing
around them, as every browser has it. An SVG script reads no `language`.
The page's mutation observers hear of a script the parser made before it is
prepared, so a type one of them sets is the type it is prepared with.
`document.write` from any other — an `async` script, a
module, a timer — is ignored with a warning, as Chrome ignores one from an
`async` script.

**What the parse has yet to read is read ahead of it while it waits** (HTML
13.2.7), as a browser's preload scanner reads it.
The images, sheets and scripts it names are asked for of `onResource` then,
marked `speculative`, and the parse finds them in the store when it gets there.
It asks only for what the parse would, and as it would:

- an `<img>`, the candidate its `srcset` or its `<picture>` chooses, and not
  one that loads lazily;
- a `<video poster>` and an image `<input>`;
- a `<link rel=stylesheet>`, and a `<link rel=preload as=style>`, but not a
  sheet that styles nothing as it is, of `media=print` or an alternate one,
  which the parse asks for once it gets there;
- a sheet a `<style>` imports in the `@import`s it opens with, read as the
  cascade reads them, with the `<style>` the element that asks;
- a `<script src>` of a type that runs, and no `nomodule` one.

Each goes by the first `<base href>` before it, and the `<meta name=referrer>`
and the `<meta http-equiv=Content-Security-Policy>` in the head before it.
Nothing in a `<template>`'s inert content is asked for, nor in a `<noscript>`,
nor in raw text, nor after a `<plaintext>`, nor in a drawing or a formula but
a drawing's `<script>` and `<image>`, each by its `href` or `xlink:href`.
Nothing is read ahead where the document is under a Content Security Policy
of its own, from its response or a `<meta>` the parse has met, nor where it
says `Document-Policy: expect-no-linked-resources`; a `<meta>` policy the scan
meets itself holds what follows it, and tells nobody what it refused.
A script is asked for again by the engine as the parse gets to it, which a
cache answers: `HtmlNetwork`'s memory while it is on its way.

The parse yields only where `scripts` is on and the document has a script
that blocks it. A document without one is parsed whole at once, as one with
scripts off is, and so is the document a frame shows, which the page's realm
parsed before its scripts ran: a frame's classic scripts run after its parse,
in order, and what one writes goes in after it, parsed as a fragment, where
an inline script it writes runs once the script that wrote it has ended.

An `on…` attribute is a handler only where the element has that handler, so
`onreadystatechange` on a `<div>` is an attribute like any, and none is
compiled in a document with no window, one `createHTMLDocument` or
`DOMParser` made. A handler an attribute makes reads as the function its
source text says, `function onclick(event) {…}`. A `<body>`'s and a
`<frameset>`'s window handlers, `onload`, `onmessage` and their kin, are its
window's for one of the window's document, put in it or not, its attributes
as much as its properties, and nothing for one of a document with no window.
`onwebkitanimationend` and its three kin run for the legacy events,
`webkitAnimationEnd` and the rest.

A frame's document a page writes with `open`, `write` and `close` is parsed as
it is written, and the frame hears `load` a task after `close`.
What a write puts there is in the document as `write` returns, where a page
reads it back, but in a document whose first write has a script: that one
takes a realm of its own, and is filled as its writing ends. `open` ends
whatever the frame was loading, so a frame written straight after it goes in
tells `load` once, and one opened and never closed tells none and holds up no
`load` of the page's. `open` erases every listener and handler of the
document, of what it holds and its shadow trees, and of its window, as HTML
8.4.2 has it, so a dispatch under way calls none of them after it; a handler
an attribute set is null until it is set again. Such a document reads
`complete` by the time its frame hears `load`. `Document.parseHTMLUnsafe`
makes a document as `DOMParser` does, at `about:blank`. A frame sent to a `blob:` URL shows what the blob holds,
at its type, read from the realm that made it or one of its origin around it as
the address is set, so a page may revoke the URL straight after. One no realm
holds is a load that failed, and no network is asked.

A frame sent to a video or a sound shows a media document, as Chromium's: one
`<video controls autoplay>` with the file for its `<source>`, centred on black,
which plays where the host answers it with something a player opens. A frame
sent to an image shows the image, and to anything else that is no document, its
text.

An `<iframe>` whose document runs no script of its own hears `load` once that
document is loaded completely, its images and sheets in, as HTML has it, and
the page's own `load` waits for it. Its images are asked for by the view
mounted over the frame, so one the page lays out no box for asks for none, and
hears `load` as its document is in, as it did before: a browser asks for a
hidden frame's images, and here they are never fetched.

**What a script focuses has the focus from then on, whenever its widget
comes.** A control has no widget until the render after it is put in, or
after a page still loading is laid out, so `focus()` tells `focusin` and
`activeElement` answers for the element at once, as a browser's does, and
the first render that mounts a widget for it hands the focus over. A focus
sent elsewhere first, or a `blur()`, takes that back. A page goes by what it
was told: Monaco, told it had the focus, asks for nothing when it is pressed.
After a `blur()` the document keeps the keys, and a key is told at its body,
as a browser tells one once the focus is the viewport's.

**A checkbox, a `<select>` and a button's widget tell no `focusin`.** Core's
widgets take an `onFocus` that replaces their own rather than one beside it,
so the component cannot hear them take the focus: `activeElement` still
answers for them, from the window's focus, and a text field, a range, a link
and a drawn button tell theirs. A range gives up its thumb's lit border for it,
since the document draws its ring.

## What renders

The subset is aimed at documents an application is handed — mail, release
notes, help pages, exported reports, generated summaries — rather than at the
open web.
How much of CSS 2.1 that comes to, measured against the W3C's own test suite
on both backends, is in [`<Html>` against the CSS 2.1 test
suite](../html-conformance.md).

**Layout:**

- block flow with margin collapsing (a last child's bottom margin kept in a
  box whose `min-height` makes it taller or whose `max-height` cuts it short,
  as Chrome and Firefox keep it), inline formatting with bidi and full shaping
  — a word that runs across elements shaped as one, kerned and joined across
  them, but for an element with a margin, border or padding at a side, whose
  text is shaped on its own — `inline-block`, floats and `clear`, lists with
  their markers, tables (the auto algorithm and `table-layout: fixed`, with
  `colspan` and `rowspan`, and the anonymous table CSS builds around table
  parts that have none)
- `position: relative | absolute | fixed | sticky`
- `display: flex` (and the legacy `-webkit-box`, a flex box in its
  `-webkit-box-orient`'s direction, packed, aligned and flexed by the
  `-webkit-box-*` properties as Blink lays one out, or where it clamps its
  lines vertically a block of its own formatting context)
- `display: grid` as documents write it (below)
- `display: contents`, which makes no box and hands its children, its
  `::before` and its `::after` to its parent's, in its style, each an item of
  a flex box or a grid around it — a replaced element, a form control that is
  no button, a `<br>` and a `<wbr>` set so are `display: none` (Appendix B),
  an `<object>`'s and an `<audio>`'s fallback with them, and the root element
  set so is a block (CSS Display 3, 2.5), with the box the canvas takes its
  background from.

A `::before` or an `::after` that is `display: contents` itself hands on its
content the same way: what it says of a box, its decorations and its counters
do nothing, where its font and its line height are its text's and its quotes
count, and it is an item of a flex box or a grid even with no content, as in
Blink and WebKit.
An inline-block sits on its last line's baseline and an inline-table on its
first row's, each on its bottom margin edge where it clips what overflows it;
an inline flex box sits on its first item's, clipping or not, and a block that
clips has its first line's baseline all the same — only its last is its margin
edge (CSS Box Alignment 3, 9.2).
A scroll container holds whichever baseline it gives to its border box, at
either edge (9.1), as deep in a box as it is: an inline flex box that clips a
line taller than itself sits on its bottom edge, and one with
`overflow: clip`, which is no scroll container, on its line.
A `<button>` sits on its content's baseline whether it clips or not, and on
the bottom edge of its content box where its content has none, as it does in
Blink: a button of an icon is no taller on its line than it is.
A sticky box inside a scroll container keeps to it where it is scrolled to:
moved only as far as keeps it inside the container's scrollport less its
insets, and its own margin box inside its containing block — not a margin a
last child takes through its foot, as every engine has it — all the container
scrolls, where that is the container — placed again at every scroll (see
[Scroll containers](#scroll-containers)).
One kept to the viewport keeps to the pane around the element the same way,
placed again as the pane scrolls the document: a contents list at `top: 80px`
held under a page's header until its sidebar ends, a `bottom: 0` footer at the
foot of what is seen.
Where nothing scrolls the element it is placed at rest, where a browser starts
it, against the viewport's `top` and start side alone.
A float, an inline-block and an absolute box of `width: auto` shrink to fit
the room their margins leave, and an absolute box the room its offset or its
static position leaves: at `left: 50%` it has half the width.
None is narrower than its longest word.
An absolute box with both offsets down and `height: auto` has the height they
leave it as a definite one, so a percentage height in it is of that height, a
canvas or an image at `height: 100%` takes its ratio's width from it, and the
box shrinks to that.
A relatively positioned inline box moves its text, its background and borders
and any block inside it, and leaves its lines where they were, an empty one's
padding and borders too, which is how Tailwind's preflight and normalize.css
raise a `<sup>`; a paragraph with one is laid out a line at a time, as one
with an inline-block is.
A list's marker hangs outside its item, or with `list-style-position: inside`
is the first thing on its first line and takes its room there; a
`list-style-image` is the marker where it loads — asked for through
`onResource`, its bottom on the first line's baseline — and the
`list-style-type`'s is until then.
An image with no size of its own, an SVG with only a `viewBox`, is fitted into
a square half its face's ascent across, which is Blink's: CSS Lists 3 says
1em, and both engines find that too large
([w3c/csswg-drafts#4207](https://github.com/w3c/csswg-drafts/issues/4207)).
An image is 7px from the content, Blink's distance, where CSS 2.1 leaves it to
the user agent: between the image and the content's edge outside the item, and
after the image inside it, where the content's own space after it is kept, as
after any image.
Blink's 7 is unzoomed, and at a device scale of 2 Chrome's is 7 device pixels;
this one is 7 CSS pixels at any scale, so that a page at 2x is the page at 1x
doubled.
An outside marker that reaches higher above its baseline than the item's first
line does makes room as Blink does: the line grows where it is the item's own,
and where it is in a block inside the item — a paragraph, a link set
`display: block` — the block goes lower by the difference and keeps its
height.
An item none of whose content has a line — an empty one, or one holding only
empty blocks — has a line of its own for the marker, and the blocks it holds
are drawn in its flow as in any block's.
A `::marker` rule sets its colour, its font and its `text-transform` — which
is `none` unless it says so, as the user agent's sheet has it, so an item set
in capitals keeps its `i.` — and a `content` sets it as that, counters and
all, its white space kept: `counter(list-item) ".\a0"` is where the default
marker is.
A marker's digits are as wide as one another, the same sheet's
`font-variant-numeric: tabular-nums`, so the numbers down a list end in a
line, unless a `::marker` rule sets `font-variant-numeric`, `font-variant` or
`font`.
A `::marker` rule takes what applies to a marker alone (CSS Pseudo 4, 4.3):
the font, `color`, `content`, `white-space`, the animation and transition
properties, and the text properties Chromium adds to them, `letter-spacing`,
`text-shadow`, `text-emphasis` and their kin.
A `position`, a `float`, an `opacity` or a `list-style` in one, or in a
frame of its animation, is dropped, and reads its initial value on the
marker, as in Chromium; `-webkit-text-fill-color` is taken, as Gecko takes
it.
A marker's animations and transitions run, a script's as much as its rules',
over the user agent's `::marker` rule: an item whose marker animates is
built again at each frame of it, since a marker is drawn in its item's box.
A list item counts with the `list-item` counter, which `<ol>`, `<ul>` and
`<menu>` reset, and which `start`, `value`, `reversed` and `type` set as HTML
has them: an `<ol reversed>` counts down to 1.
A `list-style-type` is any counter style of CSS Counter Styles 3 — the numeric
ones of twenty-odd scripts, the kana, the Chinese, Japanese and Korean
longhands, `ethiopic-numeric` — one an `@counter-style` rule defines, over
them or extending them, or `symbols()`; the marker is the style's prefix,
number and suffix, set off by the suffix's space in its own face, or against
the text where the suffix has none, as `、` does, and its direction is its own.
A string `list-style-type` is the marker as it is written, and an outside
marker of a right-to-left item stands at its right, reading right to left.
A `<details>` shows its first `<summary>` and nothing more until it is `open`,
the summary with the ▸ or ▾ HTML gives it — a system font's, where the
document's has none — and has no margin of its own, as in a browser.
All it holds but that summary is in its `::details-content` (CSS Pseudo 4), a
box after the summary that a page's rules style — `display: block`, and while
it is shut `content-visibility: hidden`, which keeps the box and draws nothing
in it, from the UA sheet — so an accordion can transition its height open and
shut (see `interpolate-size` under Transitions).
Given `display: contents` it makes no box, and what it holds is in the flow
around it, shut as well as open, since the `content-visibility` that hides it
then has no box to apply to.
`:open` and `:closed` match a `<details>` or a `<dialog>` open and shut, and a
drop-down `<select>` whose menu is down or up (see [Scripts](#scripts)).
A `<dialog>` is not drawn until it is `open`, and is then HTML's framed box
out of the flow, centred across its containing block; one a page's scripts
opened with `showModal()`, or a button's `command="show-modal"` with scripts
or without, is in the top layer, centred in the viewport over all of the page
(see [Popovers and dialogs from the
markup](#popovers-and-dialogs-from-the-markup)).
A flex container is laid out by Yoga's algorithm — the engine react-x11 lays
itself out with where it wraps or runs the other way, and the same arithmetic
in JavaScript where it has one line, which is nearly always — and each item by
this one: an item of `width: auto` is as wide as its content, its max-content
width, before the row grows or shrinks it, its padding and border counted
once, and a width, height or basis of its own is its content box's unless
`box-sizing` says otherwise.
One that may not shrink stays that wide in a row too narrow for it —
`shrink-0` beside `shrink-0` runs out of the row on one line each rather than
wrapping — and items that may shrink give up the room the row lacks in
proportion to that width times their `flex-shrink`, however much wider than
the row it is: a paragraph beside "Pricing plans" in a row of 300px comes to
245px of it, as in Chrome.
And one a `min-width` of its own holds wider than the room it is offered, as
`min-w-max` in a narrow row or column does, or its longest word holds in a row
that wraps, is as tall as its content at that width.
A table among them is as wide as the flex layout makes it, as Chrome has it —
the size its line flexed it to along a row, and stretched across a column as
any item is — where in a block's flow it is as wide as its columns.
Across a column, an item that is not stretched — `items-start`,
`items-center`, an `align-self` of its own — is `fit-content` wide (CSS
Flexbox 9.4): as wide as its content in the room the column has, and no
narrower than its content at its narrowest, so a word or a box wider than the
column runs out past it, past both sides where it is centred, as in Chrome.
`min-width: 0` changes nothing there, an automatic minimum being the main
axis's alone.
An image is its natural width, and one with only a ratio, such as an SVG with
only a `viewBox`, the column's.
An item with something in it that takes a percentage of a height is fitted to
the column, though: it is measured before the flex layout makes that height
definite, where Chrome measures it at that height.
`flex-wrap: balance` (CSS Flexbox 2) breaks a row's lines as Chromium's line
breaker does: as many lines as `wrap` makes, each scored as the square of the
room it leaves, and the breaks that score least taken, so four items of 80 in
a row of 300 are two and two where `wrap` puts three and one.
`flex-line-count` asks for at least that many lines.
Yoga breaks lines greedily, and is handed a node as wide as the row between
two lines and as tall as the gap, which it puts on a line of its own.
Not done: a column, which breaks as `wrap` does, since Yoga breaks a column of
no height nowhere; and a row with room across that `align-content` shares out
among its lines, which would give such a node a share, and breaks greedily too.
In a column that wraps, each line is as wide as its widest item, every item
`fit-content` (9.4, steps 7 and 8), and is placed across the box by this
engine, Yoga laying out only what goes down it: `align-content` centres, ends
or spaces the lines out in what the box has past them, or stretches them to
it, its `start` and `end` the box's left and right sides, and a line wider
than the box runs past both its sides where it is centred, or past its start
where it is ended, starting at its right edge where the lines run right to
left.
Lines wider than the box that `space-around` or `space-evenly` would space out
are set at its own start, its left or its right where it runs right to left,
and run past its end (`safe center`, CSS Box Alignment 3, 4.3 and 5.1),
whichever way they wrap: in reverse they were set from their own start, past
the box's.
A stretched item is as wide as its line, within its limits, and as tall as its
content makes it at the width it had before it was stretched, as the
specification has it where a column wraps (9.8) and as Chrome does: an item
holding only a box of `width: 100%` and a ratio is none wide before it is
stretched, so none tall, and the box runs out of it.
An `auto` margin takes the room the line has past the item, and `align-self`
sets it in its line.
An item that is not stretched and whose width the room decides — an `auto`
one, `fit-content` or `stretch` — is fitted again into its line, less its
margins, where the line is wider than the box: a paragraph after an item 130
wide in a column of 100 is 130 wide, as tall as the column made it at 100 (CSS
Flexbox 9.4 step 11, as csswg-drafts#11784 has it, and as Chrome lays it out;
Firefox and Safari still fit it to the box).
Those aligned by baselines keep the left edge they share and run past the
line's end.
An image keeps its width, and so does an item whose width its ratio makes of
its height.
An item, and a grid's, is a formatting context of its own: the margins of what
it holds stay inside it, and the one under its last block makes it that much
taller.
An `auto` margin takes the free space on its side, so `margin-left: auto` puts
an item at the end of its row.
A row of flex items inside another item is as wide as its items side by side
and the gaps between them — an item with a `width` of its own counting as that
width, whatever the row would shrink it to (CSS Flexbox 9.9) — and a
percentage `max-width` on a box with a width takes nothing from what the box
gives the size of whatever holds it, being a percentage of the size that is
being worked out (CSS Sizing 3, 5.2.1): a row of buttons
`width: 98px; max-width: 100%` is as wide as its buttons.
A gap is a length, or a percentage of the container's size along it.
A percentage in an item's padding, its margins or its `min-width` and
`max-width` is of the container's content width, the item's containing
block's, whatever width the item was flexed to: a column set
`flex: 1 0 50%; max-width: 50%`, as a Bootstrap or an Infima grid has it, is
half its row.
The items are laid out in the container's content box, its height less the
padding and borders a `border-box` height holds, and a container with no
height of its own gives its `flex: 1` items what its `min-height` leaves them,
so a page `min-h-screen flex flex-col` puts its footer at the bottom of the
window.
An item is shrunk no smaller than its content comes to — its min-content width
in a row, its content's height in a column — unless its own minimum or an
`overflow` that scrolls lets it go, as Tailwind's `min-w-0` does; in a column
that is the lesser of a height of its own and its content's, and an item with
an `aspect-ratio` counts its width through the ratio as content, and along a
row a definite height through it, a height the line stretches it to in a row
of a definite height among them, its own or one a grid's row gives it.
Its content in that minimum has the percentages in its padding in it, and an
item `width: min-content` has a minimum as any has, which a flex basis under
it does not take it below.
An image stretched to less than its natural size has its minimum from what its
ratio makes of that.
A table is no smaller than it can be whatever its minimum or its size says:
its columns at their narrowest along a row, and its rows and captions, the
spacing round them in, down a column — the item after it starting where it
ends, as in Chrome.
An item its minimum stops is frozen at it, and the others on its line share
what is left (CSS Flexbox 9.7): of three `flex: 1` items, one holding a long
word is as wide as the word and the other two halve the rest, and a line too
short for any of its items has each at its least size, running out of the box
— its content's, a `min-width` of its own such as Tailwind's `min-w-max`, or
no more than its padding and borders.
On the lines of a box that wraps, a held item still takes its share of the
line's room on top of its minimum — Yoga's reading, not the specification's.
The one line of a box that does not wrap is shared out as CSS Flexbox 9.7 has
it wherever an item has a minimum or a maximum of its own, the flex factors
come to less than 1, or the line is short of room and its items' padding and
borders would weigh in what each gives up: each item from its flex base size,
going round until no limit stops one, a minimum over a maximum winning, and
factors under 1 sharing out only that part of the room.
So `flex: 1; min-width: 200px` beside a `flex: 1` in a row of 600 is 300 wide,
as in Chrome — grown from nothing, where Yoga grew it from its minimum to 400
— and `width: 100px` three times with minimums of 95, 45 and 0 in a row of 150
is 95, 45 and 10, where Yoga left all three 100 wide.
What a line is short of is shared out by each item's shrink factor times its
content box, where Yoga weighs its border box: two items 100 wide, one with 50
pixels of padding, are 100 and 50 in a row of 150, as in Chrome, where Yoga
made them 90 and 60.
A flex box's own narrowest width is its items' side by side and its gaps, or
the widest of them where its lines wrap or it is a column, each item its width
or its content at its narrowest, within its limits.
Along a line that does not wrap a `flex-basis` of a length caps an item that
may not grow and floors one that may not shrink, and `flex: none` gives an
item's narrowest and not its widest.
All of that is Chrome's: along a line that wraps no basis has a say, where CSS
Flexbox 9.9.1 caps and floors by it there too.
A flex box's widest width goes by the same rule with each item at its content
at its widest, and no narrower than its content at its narrowest where its
automatic minimum holds it: `flex: 0 1 40px` around 50 pixels of content that
can break gives 40, and `flex: 0 1 10px` around the same gives 30, the widest
word.
Its items are side by side there whether its lines wrap or not, a basis has
its say along a row that wraps as well, and such a row is no narrower than its
widest item on a line of its own.
No flex fraction comes into it, whatever 9.9.1 says: `flex: 2 1 40px` beside
`flex: 1 1 40px` is their contents side by side, as in Chrome.
A column that wraps at a height of its own is as wide as the widest item of
each of its lines, side by side, and the gaps between them.
A size of its content, `width: max-content` or `min-width: min-content` on an
item, is a width like any, an image's its natural one, and an item with a
ratio is what that makes of a height of its own or of its limits.
A percentage height, minimum, maximum or flex basis of an item down a column
of a definite height is of that height; down one of no definite height, a
percentage height is `auto` and a percentage flex basis is `content`, the
content's height whatever height the item has of its own.
Along a row of a definite height, what a stretched item holds takes its
percentages of that height before anything is measured (9.8), for the item's
flex base size and for its automatic minimum alike: an item around a canvas
`height: 100%` is as wide as the canvas comes to at the row's height, shrunk
no narrower.
An item with a ratio is as wide, down a column, as the height it was flexed to
makes it, and an image grown along a row is as tall.
A `flex-basis` holds down a column with no height of its own, where Yoga would
read the item's height in its place.
Down a column that wraps, an item stretched across its line is as tall as the
line made it, whatever its margins, as in Chrome: Yoga lays each such item out
again as it stretches the lines, at its height plus its left and right margins
less its top and bottom ones, so `margin: 0 5px` around a line of text came
out 10 pixels taller than Chrome's.
Such an item takes the height Yoga gave it before that pass.
An item stretched across its row, or flexed along a column of a height of its
own, has the height it was given — no taller for what it holds — for what it
holds to take a percentage of, so an `h-full` list in a sidebar fills the
sidebar.
An item that is a flex box or a grid itself lays its own items out in the
height it was given, which is a second layout of it where that is not its
content's: a card in a row of cards has its `margin-top: auto` button at its
bottom, its `flex: 1` takes what the others leave, and what it centres is
centred in the whole of it.
That holds along a column with no height of its own too —
`min-h-screen flex flex-col` around a `flex-1 flex items-center` — though
nothing takes a percentage of such a height, as in a browser.
In a row that wraps, each line is as tall as its tallest item at its content's
height, and an item stretched across it as tall as the line (CSS Flexbox 9.4,
steps 7 and 8): past the bottom of a row with a `height` its items outgrow, or
past its top where the lines run in reverse, as in Chrome, where Yoga, which
lays the box out, measured a stretched item at the row's height wherever the
row had room along it for every item, and squashed a taller one to it.
`align-content: center` and `flex-end` move such a line by its own height,
past both edges or the far one where it is taller than the row, and `start`
and `end` are the row's top and bottom, which a row that wraps in reverse has
at its lines' ends.
`space-between`, `space-around` and `space-evenly` put the room the lines
leave between them and around them, the latter two centring a row's one line,
and an item stretched across a line spaced out so is as tall as the line,
where Yoga made it taller by the room after the line too.
Lines taller than the row the latter two would space out are set at its top
and run past its bottom, `safe center` setting them at the box's own start,
where Yoga set them at the lines' start: in a row that wraps in reverse, at
the bottom, and they ran past the top.
Items go in `order`, and in the document's where two have the same, and are
painted so, each whole, among the lines of the flow around the box (CSS
Flexbox 5.4): over the background of a block after it that a negative margin
draws up under it, and under that block's text.
One with a `z-index` is a stacking context whether or not it is positioned, a
grid's item too.
Items aligned by their `baseline` line up their first lines at their line's
start, its bottom in a row that wraps in reverse, their line as tall as that
makes it — an item shorter than its first line, or whose padding puts the line
under it, on that line all the same, and only one that is a scroll container
on its border edge — and those aligned by their `last baseline` line up their
last lines at the line's end, in a horizontal writing mode (in a vertical one
they are set at the end, which is what it falls back to).
A flex box's first baseline is its first line's, the top one wherever
`wrap-reverse` puts it: the baseline of the items on it aligned by a baseline,
or where none is, of its startmost item, the leftmost in a row running left to
right whichever way `flex-direction` turns it, as Chromium takes it.
Its last baseline is its last line's, by its endmost item.
A column's are its first column's topmost item's first and its last column's
bottommost item's last.
A table's baselines are its first row's and its last row's, past a caption.
An inline-block whose last block is a flex box or a grid sits on that baseline
too, the one the box has on a line of its own, and a table in one gives it
none, as Blink and Gecko both have it.
Items meet where they meet, fractions of a pixel included, and the paint snaps
their edges.
A multicol container (CSS Multi-column 1) sets its content in columns:
`column-count`, `column-width`, the `columns` shorthand and `column-gap`,
whose `normal` is an em there, and the `-webkit-` names Chrome still reads for
them.
`columns` is a count and a width at most, either of them `auto`, and a third
value before any slash makes it no declaration.
There are as many columns as `column-count` says or as `column-width` fits,
the fewer of the two, each as wide as leaves the gaps between them, and the
container is a formatting context of its own.
A count computes to 65535 at most, and a column is used at a pixel wide at
least, as in Blink.
Its content is laid out once, a column wide, and broken where CSS
Fragmentation 3 has it break: between the lines of a block and between boxes,
never inside a line, an image, an inline table, a box that clips or one that
says `break-inside: avoid` (`page-break-inside` too) — but where such a box is
taller than a column whose height is known before the content is set, a
container's own or `column-height`'s, which it starts at the top of, and is
broken in as a last resort — with `orphans` and `widows` lines of a block kept
at either side of a break, two of each unless they say otherwise, and a margin
at a break dropped.
What overflows a box of `overflow: clip` stays in the column the box ends in,
clipped there, and a break in it makes no column; so does what is absolutely
positioned in it, cut into the columns only as far as it reaches.
A table breaks between its rows and inside its cells, as a grid does between
its rows and inside its items, a row's cells side by side down the strip and
an empty cell cut where a column ends.
Its first header group and its first footer group, where they say
`break-inside: avoid`, are drawn again at the head and the foot of each column
a break inside it reaches, the body taking the room that leaves, as Blink
repeats them (CSS Tables 3, 9.4); not where a box between the table and the
columns clips, since that box's height would not count the room.
A box with a height and nothing in it, a float among them, is cut wherever a
column ends and goes on at the head of the next.
A block that is a formatting context of its own, a `flow-root` say, breaks as
any block does; only one that scrolls or clips, a multicol container, a clamp
and an orthogonal flow go to a column whole, as does a box whose only content
is a float that cannot be cut.
A forced break before the first child of a box with layout containment is
none, since it would be the box's own.
A forced break after a grid or flex item is after its row, and comes before
the next row; after one in its box's last row it is the box's own, and goes
out to the row or the box around it.
A break `break-before` or `break-after` avoids (`avoid`, `avoid-column`), on a
box or on what is about it, a flex item's included, goes to the last break
before it in the column that is not avoided and has something with a height
before it, and falls where it would where there is none.
A box taller than its content, by a height of its own or one a column flex box
gave it, that a break falls inside uses up the rest of that column, as Blink
counts it: its height is not pushed on by what the break left at the column's
foot, down to the height its content needs, and what follows it starts that
much higher.
A row flex box's items are not taken so yet.
The columns balance, and CSS leaves how to the user agent; this does as Blink
does — the content's height shared out between the columns, no less than the
tallest thing that cannot break, then as much taller as lets the next line or
box into a column, until they hold it all — so a page breaks where Chrome
breaks it.
What is absolutely positioned in the columns, against a box in their flow, is
shared out with the content, but for a box no break may fall inside:
positioned boxes are laid out after the columns are set, so the container
keeps how far down they reached, and where that moves what it is balanced over
the document is laid out once more, and only once.
Each row of columns about a spanner is balanced over what is positioned in it,
a row at a time, though not rows `column-wrap` sets; what is positioned in a
row nothing balances is that row's, and makes none taller.
A container with a `height` or a `max-height` has columns no taller than it,
and what they do not hold goes on in columns past its edge; under
`column-fill: auto` its columns are that tall, each filled before the next is
started, and with no height to fill to the first holds everything.
A float that cannot be cut, an image, stays with the lines beside it, where a
browser takes it to the next column and sets those lines again without it.
A box that says `column-span: all` is set across all the columns of the
container it is in, as a child of it or further in, through blocks in the
container's flow that are no formatting context of their own: what comes
before it is balanced in columns of its own, whatever `column-fill` says, the
box under them as wide as the container, and what follows in columns under it;
its margins collapse only with those of a spanner next to it, and at the
container's edge are trimmed where its `margin-trim` says so, and the
container is no narrower than it where its content sets its width.
A block a spanner is in is broken about it, its top edges in the row before
and its bottom ones in the row after, and is one rectangle around its pieces
in both.
What is positioned in a spanner, and in nothing positioned in it, is
positioned in the container, its offset parent with it, and an anchor in it is
in none of the boxes it is laid out through.
A box a break falls inside has a piece in each column: its background and its
borders are drawn a piece at a time, with no edge at the break, and a
transform turns or scales each piece about its own `transform-origin`, with
what its column holds of the box.
A box whose content runs out of it is its own height across its pieces, the
room a break leaves at a column's foot taken out of that height, as Blink has
it, and not added to it.
Under `box-decoration-break: clone` each piece is a box of its own, with its
borders, padding, shadows and outline all round it, a piece a break ends
running on to the column's foot as Blink fills it, and the edges take room:
the column before a break keeps the end edges of every cloned box the break
falls inside at its foot, and the one after starts below their start edges, as
Blink sets them.
A float a break cuts steers clear of the edges cloned of the boxes it is in:
it stops above their end edges at a column's foot and goes on below their
start edges at the next column's head.
A box with nothing in it whose height is its border box's shares its cloned
edges out of that height, adding none.
What is out of the flow is cut as before, taking no room for cloned edges.
`elementRect` answers the rectangle that takes in all of them, as a browser's
bounding rect does, and a point between two of them is not over it.
Right to left, the first column is the one at the right.
A container as wide as its content is as wide as its columns side by side.
What a block is taller than its content — a height its content does not fill,
its padding and border at the end — is room a column break falls in, as in a
box with nothing in it, so a box that goes whole before it stays in the column
it fits in, and the room goes on into the next.
The first content of a box with a height of its own, or a least or greatest
one, that fits in what is left of the column stays there where it does not fit
and no break may fall inside it, hanging out of the column, and only what
follows goes on, as Gecko and Blink set it (w3c/csswg-drafts#6056, still
open): it is not taken on to the next column with the box left behind.
What is out of the flow is cut as before, so the same content in an absolutely
positioned box is still cut where the column ends.
A transform makes no box monolithic, so a containing block made by one is
broken as any block is, and an empty block with a height as well, though its
pieces are drawn through the matrix of the whole.
As an anchor such a box is the rectangle around its pieces each transformed
about its own origin, as a browser draws them.
An absolutely positioned box whose containing block is inside the columns — or
a fixed one whose containing block a transform makes there — is laid out as
though nothing were broken, against where the strip the columns were cut from
had its containing block, an inline box's among them, whose fragments are
taken where the strip had its lines before the columns moved them — its first
one at the end of a line, holding nothing, where it starts there with a box
out of the flow and all its text goes on to the next, as Blink keeps it, but
not after a forced break, which ends the line before with nothing of the box
on it — and is then cut into them as a float with a height is, with what it
holds.
Its static position is moved first by the relative offsets of the boxes
between it and its containing block, so a fixed box in a relative box in a
transformed one is cut where the offset puts it; its containing block's own
offset moves it after the cut, with all the containing block holds, as Blink
places both.
An anchor it refers to in the same columns it sees unbroken, where the strip
had it, and one outside them the rectangle around the anchor's pieces (CSS
Anchor Positioning 1, 2).
A multicol container in a vertical writing mode sets its columns in its frame,
along the inline axis down the page and as tall as its block size, and what is
positioned in them is cut where they are.
A box positioned in a block a spanner breaks is laid out against all of the
block, its rows one after another down the strip, and cut into the columns of
each row it reaches.
Its static position is where the row it is in has the block, so one after a
spanner starts under it.
Under size containment it is as wide as its `column-width`s and the gaps
between them.

`column-height` and `column-wrap` (CSS Multi-column 2) set the columns in
rows, a `row-gap` apart, each row as many columns as there are and as tall as
`column-height` says, or, where it says `auto` and `column-wrap: wrap` asks
for rows, as the container's own height.
`column-wrap: auto` wraps where `column-height` is a length, and `columns`
takes one after a slash (`columns: 2 / 100px`), as `column-height` alone makes
a box a multicol container.
The rows are filled one after another, and under `column-fill: balance` each
row's columns are then as short as still hold what the row holds, the row
keeping its full height; a spanner goes in what is left of its row where it
fits there, and at the next row's top where it does not, and a column of no
height still takes a pixel of what can be cut, as Blink sets them.
With no height to wrap at there is one row, but where forced breaks make more
columns than there are, rows of them, each as tall as its tallest.
Not wrapping, the columns are as tall as `column-height`, whatever the
container's height.
A multicol container in another's columns whose height is known before its
content is set — rows of `column-height`, or columns filled in turn to a
height of their own — has its rows cut where those columns end: a row starts
at each one it reaches, as tall as what is left of it, and where the
container's own rows are of a height, at the next one's top where one does not
fit in what is left, cut to the column where it is taller.
What stands first in a row it does not fit goes to the next row, where it is
taller, and so do lines `orphans` keeps together, but where they are the first
of a container that avoids a break before it.
Such a container is cut at the foot of each column as a box that holds nothing
is, and what it holds moved to the column it is in.
One with a height of its own that reaches past the foot of the column it starts
in is cut so too, whatever its content fills: its rows end where its height
does, columns past that go on in its last row beyond its edge, and a row with
the height going on under it has column boxes, and rules, as tall as the row,
however short its columns are balanced.
Where the column it starts in has no room for its first content, and its height
fits a column, it goes whole to the next one, as a break before its first
content is one before it.
It still goes whole as a float, an item or out of the flow, and in columns
that are balanced, which have no height until its content is set, and where it
holds a box that spans its columns.

A grid (CSS Grid 1) takes its tracks from `grid-template-columns` and
`grid-template-rows`, or the `grid-template` and `grid` shorthands — lengths,
percentages, `fr`s, `auto`, `minmax()`, `fit-content()`, and `repeat()` by a
count or by what fits, an `auto-fit` repetition that no item is in collapsing
with the gaps beside it — and those past the template from `grid-auto-columns`
and `grid-auto-rows`, with gaps of lengths or percentages of the grid's size
along them.
The names that start a `repeat()` by a count after one by what fits are on the
line after the repetitions, as a group written there is.
A `repeat()` by what fits, where the grid has no size of its own along it, is
counted to fit its `max-width` or `max-height`, or its least size where that is
more, and with neither to fill its least size (CSS Grid 1, 7.2.3.2); a
percentage `max-width` counts for nothing at the grid's narrowest or widest,
which is measured with no width to take it of.
A grid with no height of its own is as tall as its rows come to with their
percentages `auto`, and its percentage rows are then of that height, running
past the grid or leaving room in it, which stays that tall (CSS Grid 1,
7.2.1).
It places its items by line, span, line name or the area `grid-template-areas`
names, or in order into the first cells free, along the rows or down the
columns by `grid-auto-flow`, `dense` or not — in `order`, and in the
document's where two have the same, which is the order they are painted in
too, as flex items are (CSS Grid 1, 6.3 and 6.5).
A line before the explicit grid's first, a negative number past it or a name
counted back past it, makes implicit tracks there, sized by
`grid-auto-columns` and `grid-auto-rows` as those after it are, and the cells
free are looked for from the first of them (7.5); grid lanes make them along
their lanes the same way.
A line may be a calculation, which comes to the integer nearest it, a length
in it the element's, and a grid has no line past 10,000 either way (CSS Grid
2, 7.10, as Gecko and Blink clamp them): an area past it is the last track.
An item's grid area is its containing block, so a relatively positioned item's
percentage offsets are of its area, across as well as down (CSS Grid 1, 6.2).
A grid with no item in its flow and no explicit track on an axis has no track
on it, whatever its `grid-auto-columns` or `grid-auto-rows` say.
Such an axis still has its one line, at the start of its content box, which an
absolutely positioned box may be placed from.
It sizes its columns and its rows by the track sizing algorithm: an item
spanning several tracks grows the ones its content sizes, and the `fr` rows of
a grid with a height or a `min-height` fill it, which puts a page's footer at
the bottom.
`justify-content` and `align-content` place the tracks, and `place-content`
sets both — so `place-content: center` centres a page's one column.
A grid whose `direction` is `rtl` runs its columns from its right: the first
at its right edge, `start` and an `auto` start margin at the right of an area,
and `left` and `right` in `justify-*` the physical sides; an absolutely
positioned box's lines and `auto` edges are read the same way, and a gap's
rules are drawn there.
A subgrid whose `direction` is the other from its grid's takes the grid's
columns over its span the other way round (CSS Grid 2, 9), its lines and their
names with them.
`self-start` and `self-end` are the item's own start and end, by its direction
and its writing mode: an item whose `direction` is `rtl` in a grid whose is
`ltr` is at the right of its area at `justify-self: self-start` (CSS Box
Alignment 3, 4.1).
Grid lanes lay their lanes, or their stacking range, out from the right the
same way.
An item is stretched to its area or aligned in it by `justify-self`,
`align-self` and its `auto` margins, and one that is not stretched is as wide
as its content fits.
One larger than its area runs past both its sides where it is centred and past
its start where it is ended, as in every browser; `safe` before the position
keeps it at the area's start, as an `auto` margin does (CSS Box Alignment 3,
4.4).
`safe` is the same for a grid's tracks larger than the grid, for a flex box's
items larger than their line, and for a line or lines larger than the box:
`start` is the box's own, its top and its left where it runs left to right,
whichever way its lines run and wrap.
`normal`, which is what an unset `align-items` is, stretches an item but an
image, which keeps its own size, and a box with an `aspect-ratio`, which is as
wide as a height it has makes it, and as a block would be where it has none,
or as its row makes it where `justify-self` does not stretch it across;
`stretch`, the grid's or the item's own, stretches those too, and an item
stretched down its area is as wide as its ratio makes that height.
A checkbox, a radio button and a range are no images there: `normal` stretches
them across their area and down it, as Chromium and Firefox do, where a text
field keeps its own width.
In a flex box `normal` is `stretch`.
A table among the items is stretched across its area too, as Chrome stretches
one, where in a block's flow it is as wide as its columns.
An item's area is its containing block: a percentage in its margins, its
padding, its `min-width` or its `max-width` is of the area's width, whatever
width the item comes to in it, so `width: 50%; max-width: 80%` is half its
column.
While the columns are being sized there is no area yet, and a percentage in a
margin or a padding is of nothing — a column is as wide as what is in its
item, and the margins and the padding come out of that.
A percentage `width` or `max-width` is `auto` and `none` then, but an image's,
which is of nothing: an `auto`, `fr` or `min-content` column is at least as
wide as its item's content, and the item `width: 100%` is as wide as the
column that makes.
What an item gives a column is what it gives a flex box along a line that
wraps, and with the rows sized the columns are sized again where a height
reaches an item, once, and the rows after them: an item with a ratio stretched
down a row is as wide as that height makes it, or a flex box or a grid hands
its height on to one, as Chromium and WebKit have it, Firefox sizing them
once.
A grid stays as tall as the first rows made it, what the second ones add
running past it, in those two as well.
An item's own percentage height is `auto` when the rows are sized the second
time, as it was the first, and is of the rows only once they are placed.
And a grid with no limit on its width is no narrower than at its narrowest,
which is Chromium's alone: a ratio beside words makes the row taller where
they wrap, and wider for it.
An item's percentage height is of its area, and a stretched item's height is
one what is in it takes percentages of — and one an item that is a flex box or
a grid lays its own items out in, so a grid of cards, each a column ending in
a `margin-top: auto` button, has every button at the bottom of its row.
While rows its content sizes are being sized, a percentage height is `auto`,
a vertical item's among them, which is its inline size: it is no percentage of
the viewport's height, the room an orthogonal flow in a block falls back to.
A grid is as wide as its tracks, whatever runs past them.
An absolutely positioned box takes the grid area its lines name for its
containing block, one track along where it names one line twice, as a grid
item's placement drops an end line that is its start (CSS Grid 1, 8.3.1).
Only where the grid is that containing block: in a vertical grid nothing
positions, it is at its static position, though the frame the grid is laid
out in is what holds it.
A grid's or a flex box's child is where it would be as
the box's one item: in a grid, the sole item of an area whose edges are the
grid's content edges (CSS Grid 2, 10.1), aligned by its `justify-self` and
`align-self`, a baseline falling back to the start and a last baseline to the
end.
There, and in the area its lines name, `left` and `right` are the page's sides
in a grid of either direction, `self-start` and `self-end` the box's own by
its direction and its writing mode, and in a `vertical-lr` grid its margins
are on the sides they are written on.
A line a box's placement names that the grid has not, a name no line has among
them, is its `auto` padding edge once the two lines are in order, so `foo / 1`
runs from line 1 to the grid's far edge (CSS Grid 1, 9.1).
In a flex box it is set along the main axis by `justify-content` and across by
its `align-self` (CSS Flexbox 1, 4.1), as Chrome, Firefox and Safari set it:
`flex-start` and `flex-end` are the lines' sides, which `-reverse` and
`wrap-reverse` turn round, where `start`, `end` and a baseline are the writing
mode's, which they do not; `space-between` is `flex-start`, `space-around` and
`space-evenly` centre it; `left` and `right` are the page's sides across it,
the top and the bottom along a row that runs down, and the start along a
column that does; `flow-start` and `flow-end` are `flex-start` and `flex-end`;
`self-start` is the child's own start; and a `safe` alignment sets it at the
axis's start where it would overflow.
A flex box in a vertical writing mode is laid out in a frame of its own, as a
vertical grid is: the frame is the flex box, and its row runs down the page,
its items put back across in a `vertical-lr` flow as a block's are.
An image, a frame or an inline `<svg>` in a frame has its natural width down
the frame and its height across it, so its ratio sizes it as on the page.
A grid sits on the baseline of its first item in row-major order — the first
in its first row that holds one, by where it was placed — and an item with no
line of its own gives the bottom edge of its border box (CSS Grid 1, 10.6): a
grid of icons sits on the first icon's bottom edge, and a grid with no item
has no baseline.
Its last baseline is its last row's: of the items there aligned by a baseline,
or else of the last item in row-major order.
Items aligned by their `last baseline` line up their last lines at the end of
the row they end in, in a horizontal writing mode.
A subgrid (CSS Grid 2, 9) — a grid item with `subgrid` for its rows, its
columns or both — has its parent grid's tracks over the ones it spans, and its
items size them with the parent's own: a row of cards, each a subgrid down the
rows, has every card's heading, price and button on the same line, as GitHub's
pricing cards are written to.
The subgrid's margin, border and padding are more margin for its items at
those edges, and are kept in the track at an edge it leaves empty; a gap of
its own moves its items either side of one by half what it is more than its
parent's, and `normal` is the parent's.
Its last track ends at its far content edge, and starts there where that edge
is wider than the track, so its last line is the content edge.
Its lines take the parent's names, and the edges of the parent's named areas
over it, an area it only partly covers ending or starting at its edge, with
the names it lists after `subgrid` — `repeat(auto-fill, …)` among them — and
those its own areas give.
It has no tracks past the ones it spans: an item placed past its last line is
pulled back into the last track.
One whose area starts before its first line, as a span counted back past it to
a name does, is cut at the first line.
An absolutely positioned box in it placed at a line past its ends is at that
end, where in a grid such a line is `auto`.
Subgrids nest.
A subgrid of the rows is aligned by no baseline of its own, and its items, and
those of the subgrids in it, share the baselines of the parent's rows they are
in with the parent's items there, the subgrids' margins, borders and paddings
at their edges as more margin.
In a vertical grid they are still lined up within their subgrid alone.
An item of a subgrid of the columns whose width turns on its height, a
vertical item or one with a ratio, is measured again for the parent's columns
at the height the subgrid's rows gave it, those the subgrid sizes itself as
much as those it takes from its parent, once the subgrid has sized them (CSS
Grid 1, 12.1, steps 3 and 4).
Column lanes do the same once their items are laid out, and place the items
again where it moves a lane.
A box with layout or paint containment, and an item of a box that is no grid,
is no subgrid, and its template on that axis is `none`.
`getComputedStyle` reads a grid container's `grid-template-columns` and
`grid-template-rows` as its tracks laid out (CSS Grid 1, 7.2.6): every track,
implicit ones too, in pixels, an `auto-fit` one collapsed as `0px`, with the
names of the explicit grid's lines between them; grid lanes read their lanes
so, and their stacking axis as it computes.
Any other element reads the list as it computes, `repeat()` kept and its
lengths in pixels, and `subgrid` with its groups of names as written.
A subgrid's axis reads `subgrid` and a group of its own names for each line it
spans, an `auto-fill` of them repeated into the room the others leave, and a
grid container's `subgrid` on an axis it subgrids nothing on — no grid around
it, layout containment, or a size container — reads `none`.
Across writing modes, where no subgrid is laid out here, it reads as its
groups with a count's repetitions said out.
The `grid-template` shorthand reads, as Chromium has it, the two lists as they
read on their own with a slash between where neither template says a track, a
grid's tracks laid out, and otherwise the templates as they compute, the areas'
strings each with its row's size after it but for `auto`; `none` where all
three are, and `''` where the rows cannot be written beside the strings.
A grid with no template, no areas and nothing in it reads `none` for its track
lists, where its layout made one track.
`grid-template-areas` reads as a string a row, `grid-auto-rows` and
`grid-auto-columns` as their whole lists (layout takes the first), and the
placement longhands and `grid-lanes` as they compute.
A track list runs between two others of the same tracks in the same
`repeat()`s track by track (CSS Grid 1, 7.2): a pair of lengths, of `fr`s or
of `fit-content()`s between their ends, two `minmax()`s side by side, and any
other pair over at the half-way point on its own, the line names all at once;
lists of other shapes go over whole.
One added onto another adds the same way, and where a pair does not add, the
one on top stands.
A script's `el.style` takes each grid property only where its grammar does,
and keeps it canonical (CSSOM 6.7): a track list's keywords in lower case and
its empty groups of names dropped, a grid line's number before its name and
`span` first, `span 1` before a name as `span`, and
`grid-auto-flow: row dense` as `dense`.
The placement shorthands set their longhands and read back from them as short
as they can be said, `grid-area` leaving off each line that is the one it
would copy, and so do `grid-template` and `grid`: `grid` reads as a template
where its flow is `row` and its implicit tracks `auto`, as one axis's template
and the other `auto-flow` where that axis has none, and as nothing otherwise;
`grid-lanes` the same over its template, areas and direction.
A `style` attribute, a rule and `cssText` hold them the same way as CSSOM
reads them, a shorthand there its longhands, and write them back through the
shorthand of the most longhands they make, `grid`, then `grid-template` and
the rest: `grid: 30px 40px / 50px 60px; grid-auto-flow: column` is
`grid-template: 30px 40px / 50px 60px; grid-auto-rows: auto; grid-auto-columns: auto; grid-auto-flow: column`.
`@supports` answers a grid property by the same grammar, and the cascade reads
`grid-template`'s strings with it: a strings' form with no slash is taken, and
one with `none` or a `repeat()` for its columns, or a third group of names
between rows, is not.
Some properties are held and read back that nothing here lays out or paints by
yet (`passive-properties.ts`): `accent-color`, `resize`, `scroll-behavior`,
`hyphens`, the breaks, the `offset-` properties but `offset` itself,
`transform-box`, `transform-style`, the overscroll behaviours and the rest of
the table.
`el.style` takes each only as its grammar does, an inherited one passes to the
children, and `getComputedStyle` and Typed OM read each at what was set or its
initial value; what each would draw, a resize handle or a hyphen, is not
drawn.
`hyphens: none` is laid out by in one way: a soft hyphen in its text is no
place to break, handed to the engine as a word joiner, which draws nothing
either and keeps every offset; the document's text keeps the soft hyphen, so a
copy has it as a browser's does.
A line `manual` breaks at a soft hyphen ends in a hyphen it has room for: the
engine's pick where nothing names one, U+2010 where the font has it, and the
string `hyphenate-character` names where a sheet does, an empty one showing
nothing.
That needs ntk 8.30.0's engine; the native engines draw none yet.
A computed style answers them by name as it answers its shorthands, so they
are no items of its list, which a computed style made a dictionary would
otherwise cost every read of.
The alignment properties, the gaps and the flex properties are held to their
grammars the same way (`align-specified.ts`), and so is a `style` attribute or
a rule as CSSOM reads it, which leaves out what its property does not take.
`first baseline` reads as `baseline`, `legacy` before its side, and a unitless
zero as `0px`.
A place shorthand sets its justify value from its align value where it gives
none, and sets `start` where that is a baseline `justify-content` does not
take.
`flex` sets its three longhands and reads as all three, so `none` is
`0 0 auto` and a factor alone has a basis of `0%`.
`flex-flow` leaves out a `row` and a `nowrap`, and `flex-wrap: wrap balance`
reads as `balance`.
The gaps' old names, `grid-gap` and its kin, take what the gaps do.
A box's margins, paddings and insets are held the same way
(`box-specified.ts`): a margin and an inset take a length, a percentage and
`auto`, and a padding one not below nought and no `auto`.
`margin`, `padding` and `inset` set their four sides and read back as few as
say them, their block and inline forms set two the same way, and none of them
is said where a side holds a `var()`.
Items a row aligns by their first baselines — `align-self` or `align-items`
`baseline` — meet the lowest of their row's, an item spanning rows meeting its
first row's, and are not stretched; the row is sized with what that moves them
down (CSS Grid 1, 11.5), and a grid whose first row aligns some so sits on
their shared baseline (10.6).
An item with no baseline has its border box's bottom for one, and one with an
`auto` margin down the rows, or whose height is a percentage of a row its
content sizes, takes no part and aligns to the start.
Items a column aligns by their baselines — `justify-self` or
`justify-items` `baseline`, `first baseline` or `last baseline` — are moved
along it the same way, and the column is sized with what that moves them.
An item whose lines run down the column, in a writing mode orthogonal to the
grid's, has its first line's baseline across it, or its last line's for
`last baseline`; one whose lines run along it has none there, and has its
edge on the page's line-under side, its left across the page or its bottom
down it.
In a vertical grid, whose dominant baseline is the central one, it has its
middle instead.
Those whose lines stack the way the column runs share a group with those that
have an edge, and those whose lines stack the other way, `vertical-rl` items
in a left-to-right grid, have a group of their own, as Chromium groups them.
`last baseline` puts an item in the other of the two groups.
An item that spans columns is in the group of the column it starts in where
its group is at the start, and of the one it ends in where it is at the end.
A `baseline` an item takes no part in lays it out at the start, not stretched.
Grid lanes of columns align their items so across each lane, those placed in
it, and do not grow a lane for what that moves them.
A horizontal item of a `vertical-lr` grid has an edge for its baseline, since
it has no frame of its own (see "Not yet" under writing modes).
Grid lanes (CSS Grid 3), which is masonry by its standard name, are
`display: grid-lanes` and `inline-grid-lanes`, `inline grid-lanes` among them:
a grid in one axis, whose tracks are the lanes, and a flow down each lane in
the other.
The lanes are columns, or rows where `grid-lanes-direction` says `row` or, at
`normal`, where there is a row template and no column one, and the template,
`repeat()`, `auto-fit`, line names, areas and gaps read as a grid's.
Their tracks are sized as a grid's are, but an item with no line of its own
sizes every lane it could go in, at every start it could have, since where it
goes is known only once the items before it are laid out (3.4); and a
`repeat(auto-fill, …)` of tracks their content sizes,
`repeat(auto-fill, auto)`, repeats as many times as tracks as large as its
hypothetical ones fit (3.1.1).
Each item, in `order`, goes in the lane that leaves it highest: the start
whose spanned tracks end lowest, or among those within `fit-tolerance` of it —
`normal` is 1em, `infinite` fills strictly in order — the first at or after
where the item before it ended, and is laid out in its area there, as wide as
its lanes and as tall as its content.
An item of a row lane whose lines run down the page wraps to its lane's
height, and is as wide along the lane as its lines then come to; the
container's own width is from its items each on one line, so one that wraps in
a short lane runs past it.
A row lane its items size takes from such an item how long its lines are, at
their shortest and at their longest, as a grid's row does.
`grid-lanes-pack: dense` puts an item in a hole a spanning item left above,
where the lanes there come to the width it was laid out at.
`track-reverse` fills the lanes from the last, and `fill-reverse` stacks from
the far edge, the stacking range mirrored in itself and at that edge of the
container under `normal` alignment.
Along the lanes, `align-content` (`justify-content` for row lanes) places the
stacking range as a whole, and an item's own alignment moves it in the hole
after it, which for the last in a lane runs out to the container's far edge,
as the engines have it, where the specification stops at the stacking range's;
one `stretch` makes as long as that hole is laid out again at its new size,
and stays stretched across its lane.
Across the lanes, items align as a grid's do, and `flow-start` and `flow-end`
follow the order the lanes fill in.
An item's negative margin can take back the gap after it, as the engines have
it, where the specification floors its size at nought first; a lane's running
position never goes back.
A grid lanes container sits on the highest baseline of the items placed first
in its lanes (6.5), and one with no width of its own and row lanes is as wide
as its stacking range.
An absolutely positioned child's static position turns round with the lanes.
The `grid-lanes` shorthand sets the lanes' template, an area string and the
direction.
Beside an auto repetition every track has to be a fixed size, as CSS Grid 2's
grammar has it, in a grid as much as in grid lanes:
`max-content repeat(auto-fill, 100px)` is no track list.
A grid item of the lanes with `subgrid` on their axis takes the lanes it spans
for its tracks (3.2), and its items size them in its place: where it has a
line of its own, in the lanes it spans, with its margin, border and padding at
its edges, and where the lanes place it, each wherever it could go in any of
them (3.4.1), its lines then taking none of the lanes' names.
Once placed, it is laid out in the lanes it was placed in, sized, so an item
of it sized by its row is sized by the lane it went to and not the first.
The other way round, a grid lanes container that is an item of a grid, or of
grid lanes, with `subgrid` on its lanes' axis subgrids its parent there: its
lanes are the parent's tracks over its span, with their lines' names and the
parent's gap where its own is `normal`, sized by the parent, and its items
size them as a subgrid's do, one with no line of its own at every start it
could have.
It subgrids nothing on its stacking axis, and grid lanes of rows in lanes of
columns subgrid nothing at all.
Not read yet: a grid that subgrids the stacking axis of the lanes it is in,
which the specification turns into lanes of its own; the items' own baseline
alignment; and fragmentation.
A table's borders collapse where it asks: one border along each edge of its
grid, centred on it, chosen from the cells, rows, row groups, columns, column
groups and the table that meet there as CSS 2.1 17.6.2.1 chooses — `hidden`
first, then the widest, then the style, then the box.
A positioned row or cell, which is painted after the table's flow as a layer of its own, paints the collapsed borders around its cells over its background again, moved with its relative offset, as Blink does.
A caption is outside the table's border, above it or below it by
`caption-side`, and an auto table is at least as wide as its caption's longest
word.
A table with a width of its own is as wide as that or as its widest caption can be, whichever is wider, its columns sharing what the caption adds, and a caption's `min-width` counts, a percentage in it of nothing, as Chromium has it.
A header group's rows are drawn first and a footer group's last, wherever they
stand in the markup, and a cell's background fills its row whatever
`vertical-align` does with its content.
An absolute box with no offsets in the cell goes where that content went,
since its static position is where the flow would have put it and the flow is
what moved: a badge over an icon in a `middle` cell stays on the icon.
A height a cell sets is a least one for its row, beside what its content needs
once `vertical-align: baseline` has moved it down to the row's baseline, and
not more room under that move (CSS 2.1 17.5.3), as in Chrome.
That height is of the box the cell's `box-sizing` names, at least its padding
and border where that is the border box, and the cell's `min-height` and
`max-height` count for nothing in it, as in Chrome; the quirks-mode rule that
takes every cell's height as a border box is not followed, since `<Html>` has
no quirks mode.
A cell spanning rows asks its first row for its baseline and the rows for its
content and height alone, as Chrome does, so content the baseline moved down
can hang out of it.
A fixed table takes its columns' widths from its `<col>`s, then from its first
row's cells, border box and all (CSS 2.1 17.5.2.1), and shares its width out
as Blink does: the lengths first, then the percentages in what the lengths
leave, scaled down to it, then the columns set to neither.
Percentages that come to more than 100% are scaled until they come to that,
and a content-box cell's padding and borders go on its share, so two cells of
60% in a table of 300 are 147 each and the table stays 300 wide.
Where no column is set to neither, what is left goes to the lengths, or
failing those to the percentages.
Only the lengths, and a `<col>`'s `min-width`, widen the table.
Fixed layout applies to every `width` but `auto` and `max-content`: `min-content`, `fit-content`, `fit-content()` and any `calc-size()` too (CSS Tables 3, 3.9.3), and a fixed table's min-content and max-content are its columns' set widths and the spacing, which no content adds to, so each of those keywords comes to that.
A cell spanning columns gives each it spans with no length an even share of
its width less the spacing between them, and each with neither an even share
of its percentage.
With `width: auto` it is laid out by its content, as the section says, where a
column's `width` counts as its cells' do (17.5.2.2).
A column group's `width` is the default of each `<col>` in it that sets none,
and each takes the whole of it, not a share: the width specified for a column
is its own, or else its group's (CSS Tables 3, 3.8.3), as in Chrome, where CSS
2.1 17.5.2.2 spread the group's width over its columns.
A group with no `<col>` stands for each column it spans, and a fixed table
takes the group's width for those and for no `<col>`, as Blink does.
A column a `<col>` or a `<colgroup>` defines is one of the table's whether or not a cell starts in it (CSS Tables 3, dimensioning the grid), with the spacing beside it: two `<col style="width:50px">` over rows with no cells make a table 100px wide.
In an auto table a column no cell starts in is merged into the one before it, as the engines merge it: one a `<td colspan>` spans with nothing else in it, and one a `<col>` defines past every cell with no width; a `<col>` keeps one a cell reaches, or one past every cell it sets a width for. A fixed table merges none, and a table with no rows has no columns.
A percentage `width`, a cell's or a column's, is of the table's width less its
`border-spacing` in either layout — CSS Tables 3's assignable table width, the
spacing either side of every column out — as Blink takes it, so a `width: 50%`
cell in a table of 300 spaced 2 is 147.
Laid out by its content, a table keeps the percentage a percentage until its
width is known, and the percentages help decide it: an auto table is wide
enough that each column's content is no more than its percentage of the table,
and that the columns with none are what the percentages leave, as Blink widens
it (`ComputeGridInlineMinMax`) where CSS Tables 3 says only that a percentage
is a constraint to try to satisfy (3.9.2).
So a 20% column beside one set to 100px is a table of 125, where the room
allows it, and two 30% columns over 10px of content one of 33.33.
A table measured for what it asks of a table cell, a flex box or a grid around
it, or set `width: max-content`, asks for its content alone, and laid out in
that, shares it; one measured for a float or an inline block asks for its
percentages too, as in Chrome.
An auto table's percentages come to no more than 100%, the columns' in order,
the one that would take them past it having what is left; a spanning cell's
percentage goes to the columns it spans that have none, in proportion to their
content; and a `<col>` with a percentage takes its group's length beside it.
The table's width — its own, the room it has, or what its captions or its
`min-width` hold it to — is shared out over the columns as CSS Tables 3 shares
it (3.9.3): every column at its least, then the percentages grown towards
theirs, then the columns set to a length towards it, then the rest towards
their widest content; and what is left over goes to the columns set to
nothing, or else to those set to a length, or else to the percentages, by
them.
A percentage in a cell's padding is of the width of its row — the columns and
the spacing between them — as browsers take it, and of nothing while the
columns are sized, so a padded cell's column is as wide as its content asks.
A cell's `min-width` and `max-width` are weighed where the columns are sized,
and as lengths (CSS Tables 3, 3.8.2): a cell asks of its column its content
held up to its `min-width` and down to its `max-width` — its min-content too,
as Blink has it, so `td { max-width: 50px }` over a long word, or over a line
that does not wrap and ends in an ellipsis, makes a column 50 wide — and
neither sets the column's width, which only a `width` does.
A length `max-width` holds a length `width` and not a percentage one, in a
fixed table's first row too, where a `min-width` only raises it.
The cell is then laid out at the width of the columns it spans, whatever its
limits say (3.10.2).
A row group's own height is a least height its rows share as a table's is: to the rows nothing sets in proportion to their heights, a percentage row first, of the group's height, and to the empty rows where every other row is set, as Blink and Gecko share it.
A cell with a height of its own, or one its rows make taller than its content in a table with a height of its own, lays its content out again in the height it comes to, so a child `height: 100%` fills it, as Chrome and Safari have it; with no height anywhere, such a percentage is `auto`.
A replaced box in a cell takes its percentage of the height the cell sets, whatever its rows make of the cell.
In a table with a height of its own, a scroll container that takes a percentage of its cell's height is its least height while that height is not known, and adds nothing to its row.
A column's or a column group's `min-width` is the least it is, and its
`max-width` does nothing, as in Blink: a column's outer min-content width is
`max(min-width, width)` already.
A group's `min-width` raises the width it gives its `<col>`s and is not the
least of any of them, only of the columns it stands for.
A percentage `min-width` is ignored, and a percentage `max-width` holds a
percentage `width` and nothing else.
A column's or a column group's background is painted under the cells that
start in it, its image placed in the box those cells make, and a row's or a
row group's is placed in the row's own box; a gradient is placed so as much as
an image is, and is drawn level with the page in a table a vertical writing
mode turns.
A `<col>` and a `<colgroup>` measure as that box, as CSS Tables 3 assigns it: `offsetWidth`, `getBoundingClientRect()` and `getClientRects()` read its columns across the rows, where they read nothing.
A table's client box is its wrapper's, as Firefox reads it: `clientWidth` and `clientHeight` are its `offsetWidth` and `offsetHeight`, its captions and its grid's border in them, `clientTop` and `clientLeft` are 0, and its scroll size is no less.
`border-spacing` takes a length for the rows as well as the columns, and a
table's `width` includes its borders, as HTML's rendering rules give every
table `box-sizing: border-box`.
A calculation in `border-spacing` that comes to less than nothing is clamped to nothing, where a negative length drops the declaration.
Table cells in an inline box are an inline table, with the spaces either side
of them kept.
A table right to left — by `direction`, or HTML's `dir`, which is read as it —
has its first column at the right.
`empty-cells: hide` draws neither background nor borders for a cell with
nothing in it, where borders are separate.
A table taller than its rows gives them the rest as browsers do, which CSS 2.1
leaves open: first to the rows a percentage sets, up to it, then to the rows
with content that nothing sets, and, where every row with content is set, to
the empty ones.
That is so of a height of its own and of one a flex box or a grid gives it,
stretched down its line or its area or flexed down a column: the rows grow to
the height, less its captions, and a cell's `vertical-align` has the row to
move its content in.
A height a flex box gives it stands in for its own, which the flex layout
started from, so a table flexed down a column shorter than its `height` is as
short as that.
A table is never shorter than its rows, though, whatever height it is given or
its line or its area has, and whatever its `max-height` says.
A block in an inline element breaks it (CSS 2.1 9.2.1.1): the pieces of the
element before and after the block are on lines of their own, without an edge
where the block cut them, and the block stands between them as a block, so
`<font>` around paragraphs, or a link around a card, keeps its blocks stacked.
A block in a block's flow is aligned across it by its `justify-self`, or its
parent's `justify-items` through `auto` (CSS Box Alignment 3, 6.1): any value
but `normal`, `stretch` and `legacy` shrinks a block of `width: auto` to fit
and sets it at the start, the centre or the end of the room its margins leave,
an `auto` margin taking it over.
A block container's `align-content` other than `normal` makes it a formatting
context of its own, its first and last children's margins held in, and sets
what it holds down the height it has (5.1): `space-between` and `stretch` at
the start and `space-around` and `space-evenly` in the middle, and only an
`unsafe` alignment past the top where the content overflows.
Neither applies in a vertical writing mode yet, where the block fills its line
and its content starts at the top as before.
A block that makes a formatting context of its own — an `overflow` that
scrolls (any but `visible` and `clip`), a table, `display: flow-root`, a list
item written `flow-root list-item` (an inline one,
`inline flow-root list-item`, is not drawn yet, and is dropped) — holds its
floats and sits beside another block's rather than under them, its margins its
containing block's: a column with `overflow: hidden` and a 220px margin beside
a 200px sidebar starts 220px in, the margin overlapping the float, and one the
floats leave too little room for goes below them.
One too wide for its containing block where no float narrows its room stays
where it is and overflows it, as it would with no floats; below them it would
be as wide.
Where a left float lower down reaches past a right float beside it, the two
leave less than no room, and not even a box of no width stands between them:
it goes below the first of them to end.
A float in a paragraph goes on the line it is met on (CSS 2.1 9.5.1): at that
line's top where it fits beside what the line holds already, which moves over
for it, and at the next line's top where it does not — so an image floated
from the middle of a paragraph starts at its own line, and the lines above it
keep the paragraph's width.
Where the line cannot break at the float, as in `nowrap` text, what follows it
up to where the line can has to fit beside it too.
A word with too little room left on a line after an inline-block or a float
goes to the next line whole.
A line may break before and after every inline-block and image, beside
characters that keep letters together as well, but for those of UAX #14's GL,
WJ and ZWJ classes other than U+00A0 NO-BREAK SPACE — a narrow no-break space,
a figure space, a non-breaking hyphen, a word joiner, a zero-width no-break
space, a zero width joiner — which keep it beside the text they end or start
(CSS Text 3, 5.1): the two then run past the line's end together where they do
not fit, rather than the line breaking earlier.
A line's inline-blocks and images are painted in their turn among its text,
and one line before the next (CSS 2.1 Appendix E, 7.2.1), as browsers paint
them: an inline-block a negative margin draws the text after it over is under
that text, with its decorations and its shadow, and under the background of an
element that starts after it, on its line and on any line it hangs into, and
over the text before it.
On a right-to-left line Chrome and Safari paint them left to right instead,
and Firefox as here.
A block is painted in parts only where one of them covers what comes after it.
A line with an inline-block or a padded element on it is laid out a piece at a
time and put in visual order by the paragraph's own UAX #9 levels, resolved
once over its text with an object replacement character for each image, as CSS
Writing Modes has one taken.
A piece the engine would order as the paragraph does is kept whole; one whose
letters another piece's go between, or that an embedding or override opened
outside it reorders, is laid out again a run of one level at a time.
So an override that opens on one side of a padded element and closes on the
other reads across it, the space beside an image in a right-to-left paragraph
goes where the letters around it say, and the line is aligned whole: a centred
line is centred with its images, not text first and the image after it.
An element that reordering splits apart on a line is drawn as a box around
each of its parts, as CSS 2.1 9.10 has it.

**Gap decorations** (CSS Gap Decorations 1): rules drawn in a container's
gaps, `column-rule` down its column gaps and `row-rule` across its row gaps,
each a width, a border style and a colour as `outline` takes them, with its
`-width`, `-style` and `-color` longhands, and `rule` and its longhands
setting both.
Each takes a list (4.5): a comma between values for one gap after another,
`repeat(n, …)` that many times over, and one `repeat(auto, …)` that fills the
gaps the values before and after it leave; with no auto repeat the gaps take
the list in turn, over and over, and a flex container counts its gaps on
through every line.
The shorthand's list is of whole rules.
They are painted just above the container's border and under what it holds,
cut to its padding box where it clips its overflow and moved with its content
as it scrolls, each on its gap's middle as wide as it says whatever the gap's
width, and drawn as a border side of its style is — dashed, dotted and double
included, `groove` and `ridge` as two shaded bands, and `inset` and `outset`
as `ridge` and `groove`, as a multicol rule always was.

A gap's rule is broken as `column-rule-break`, `row-rule-break` or
`rule-break` says, and a grid's under `normal` only where an item spans its
gap: it runs on through a gap that crosses it, and along the bar of a T, whose
stem stops at it.
`intersection` breaks it at every gap it meets but one items span on both
sides of; `none` runs it behind the items.
A piece broken at a gap ends where that gap starts, and the next starts where
it ends.
Its ends are moved by the insets (3.3): `*-rule-inset-cap-start` and `-end` at
an end that meets nothing — the container's edge, a spanner, a gap the rule is
not drawn beside — and `*-rule-inset-junction-start` and `-end` at one that
meets a gap across that is; `-inset-cap`, `-inset-junction`, `-inset-start`,
`-inset-end` and `-inset` (a cap's pair, then after a slash a junction's,
which are the cap's where left out) set them together.
A percentage is of the size of the gap the end meets, none at the container's
edge, and `overlap-join` reaches through a junction to the middle of the rule
crossing it, half the gap and half that rule's width, and is nothing at a cap.
`*-rule-visibility-items` draws a grid's rule only beside the areas that hold
items: `around` beside one on either side, `between` beside one on both, `all`
and `normal` everywhere; an area it is not drawn beside breaks the rule, as
Chrome breaks it.

A multicol container has its column rules between the columns of each row of
them, broken at a box that spans its columns, `normal` being `intersection`
there and `none` running a gap's rule from the first row to the last; `normal`
visibility is `between` there, between columns that hold something, `around`
and `all` drawing beside one or none.
The columns a gap is between are the columns there are: as many as a balanced
container fills where it names no count, and all it asks for where it names
one or they are filled to a height, the most of any row through every row.
The last row's columns, a spanner's or not, reach the content box's foot, as
Blink's column boxes do, but for rows `column-wrap` sets, which are as tall as
they say.
A grid lanes container has its grid-axis rules down the gaps between lanes,
the length of its stacking track — the content box where its alignment
stretches it, the items' range where it is aligned — broken a stacking gap
before and after each item that spans the gap, and with the stacking gaps of
the lanes on either side as its junctions; its visibility goes by where the
items on each side are, a lane's stacking gaps counting as filled and the
space an item is aligned in not, `around` drawing a piece between two
junctions beside any of it whole.
Its stacking-axis rules are each lane's own, one in the stacking gap before
each item placed after another in the lane — and before a spanner in every
lane it spans, where any has an item before it — across the lane, each lane
taking its own list from its placement start, and `track-reverse` reverses the
order the grid-axis gaps take theirs in.
A flex container has them between the items of each line, as tall as the line
— as the container where it has one line — and between its lines, as long as
the container, broken at the gaps between items of either line only under
`intersection`: in a row the first are its column rules and the second its row
rules, and in a column the other way round.
`rule-overlap: column-over-row` draws the row rules under the column rules,
where they are over them.
A right-to-left container's horizontal rules start at their right.
The rows of columns `column-wrap` makes are a grid of columns for its rules: a
row rule is drawn in each row gap between them, across the columns, and a
column rule stops at a row gap under `normal`, which is `intersection` there
as at a spanner, its ends there junctions where the row rule is drawn.
In a right-to-left container the gaps a rule's lists go by are counted from
its right.
A vertical container's frame has its rows of columns, their gaps and their
rules, all of them logical, and a `vertical-lr` one's are put back across from
its left, as its rows are.
A row of columns balanced shorter than its row, before a spanner, has rules as
tall as its columns, and under `column-rule-break: none` a gap's rule runs on
through the spanner and every row.

A grid, a flex container or a multicol container that columns break has its
rules drawn in each piece, as the whole box has them, where its pieces stand;
a row gap a break falls in has no rule (3.6), and nor has one a piece starts
or ends with, since a break comes straight before or after it.
A piece that clones its edges has its part of the rules inside them, where
what the box holds stands in it.
Not here: a grid lanes container that columns break, a container in a vertical
writing mode, whose rules are drawn as a horizontal one's are.

**Boxes:**

- `width`/`height` with `min-`/`max-`
- `margin` (a negative one on an inline box takes its room back from the line)
- `padding`
- `border` (width, style, colour, radius; a width is whole device pixels,
  rounded down, and a hairline one)
- `box-sizing` (a `border-box` size or limit under the padding and borders
  leaves the content box none wide, so the box is as big as them, as in
  Chrome)
- `overflow`
- `clip`
- `opacity` — an element under 1 is a stacking context, painted whole, the
  positioned boxes in it with it, among the positioned boxes (see `z-index`),
  at 0 not at all and between faded as the group it is (CSS Color 4, 3.2): on
  X11 and Wayland, where two things it draws can overlap — a background under
  its text, a badge over a header — it is painted on a surface of its own and
  the surface faded, so neither shows through the other, and where it draws
  one thing, a background alone, that thing is faded.

Text is a group there too: ntk draws a text layout's glyphs in their runs'
colours whatever alpha the context holds, and a paragraph at `opacity: .5`
drew at full strength.
On macOS it is a group too where react-x11 says a surface drawn faded costs
about what it costs opaque (`fadesSurfacesCheaply`, over an @windowkit/appkit
that scales the surface's pixels by the alpha).
On Windows, and on macOS before that, each thing drawn is faded on its own, so
where two of its boxes overlap the lower shows through: CoreGraphics drew a
surface under an alpha at more cost than drawing again what was on it.
A box fixed to the viewport inside one fades each thing too.
An inline element under 1 fades what it holds: its text, with the decorations,
shadows and selection drawn with it, its background, borders and outline, the
inline-blocks and images on its lines, and a block inside it.
All but the block are drawn on its block's lines, where a paragraph's text is
one batch of glyphs that no context fades a part of, so each is faded on its
own, the text in the colours it is set in, and its background shows through
its text where a browser's group would not let it.
The floats and positioned boxes in it are faded as an element's are, and a
hover or an animation that changes its opacity sets its text again in the new
colours where it is, as a change of colour does — `filter` (and
`-webkit-filter`) — any list makes a box a stacking context, painted whole
among the positioned boxes as one under full opacity is, and the containing
block of the absolute and the fixed boxes in it, an inline box as well (Filter
Effects 1, 2).
Its colour functions are drawn: `grayscale()`, `sepia()`, `saturate()`,
`hue-rotate()`, `invert()`, `brightness()` and `contrast()` as the matrices
the spec gives them, run over the box and all it draws in the order written,
and `opacity()` as more of the box's opacity; and `blur()` as a Gaussian of
the standard deviation it names, which draws the box and all it holds past
where they are by three deviations, ink a repaint of the strip it falls in
reaches, as a shadow's is, and no overflow; and `drop-shadow()` as what the
functions before it made, its alpha moved by the offset, blurred by the third
length as a standard deviation — Chrome's reading, where a `box-shadow`'s blur
is twice the deviation — filled with the shadow's colour, `currentColor` the
box's, and drawn under it, with the functions after it run over the shadow
too; its ink is as far as the shadow reaches.
The box is painted unfiltered on a surface of its own as large as that ink,
kept for the element.
Where the context runs a filter itself — react-x11's native one on macOS and
Windows takes the colour functions as canvas's `filter` — the surface is drawn
through it in the paint, and drawn through again only as the box or the filter
changes.
Elsewhere — X11 and Wayland — the surface is read back and the matrices and
the blur run over what was read, the blur as `feGaussianBlur`'s three box
blurs, on the JavaScript thread; the read arrives a round trip after the paint
that asked for it, which draws the box from the read before, or — the first
time a box is drawn — not at all.
What lags then is the box's content and never the filter: a transition of the
filter, as a hover runs one, draws each frame at the amount it has then, from
what was read once.
A box that moves a fraction of a pixel at a time — under a transform, a hover
lifting a card — is drawn from what was read, moved with it and resampled, and
read again where it is once it has been still for a moment.
An inline box's filter is not drawn.
A `url()` to an SVG `<filter>` runs its primitives over the box in the order
the list has it, read back as the colour functions are, on every backend:
`feFlood`, `feOffset`, `feGaussianBlur`, `feDropShadow`, `feColorMatrix`,
`feComponentTransfer`, `feComposite`, `feBlend`, `feMerge`, `feTile`,
`feMorphology`, `feDisplacementMap`, `feConvolveMatrix`, `feTurbulence`,
the two lighting primitives, and `feImage` of an element in an inline
drawing; each in its `color-interpolation-filters` space, cut to its
subregion and the filter region, a tenth of the border box past it each way
where the filter says nothing.
A `url()` that names nothing has the whole list ignored, as a reference to a
filter that is not there has (Filter Effects 1, 4), and a filter with no
primitive, or a region of no area, draws nothing of the box.
An element of an inline `<svg>` is filtered the same way, its `filter`
attribute or its `style`, a `url()` or the functions: it is drawn alone,
read back, run through the list and drawn where it was, its transform, clip,
mask and opacity after the filter.
`feImage` of an image file draws nothing yet, and a turned or skewed user
space is taken by its scale.
Where react-x11's context runs a filter graph itself (`drawFilterGraph`, Metal
on macOS), an element of an inline drawing whose list is one `url()` is run on
the GPU instead, from the element painted on a surface and with nothing read
back, so nothing lags a frame; a graph with an `feImage`, or one the context
says it cannot run, is read back as before.
What the GPU made is kept while the element draws the same, wherever a scroll moves it and whatever else in the page changes; an element with an image or text in it is run again at any change to the page, since what it draws can arrive later.
A filtered element is never lifted onto a layer of its own on macOS, nor is
anything in it, and a `<video>` in one shows its poster, filtered, rather than
a player — `backdrop-filter` (and `-webkit-backdrop-filter`) — a list makes a
box a stacking context and the containing block of the absolute and the fixed
boxes in it, as `filter` does (Filter Effects 2, 2), and what is painted
behind the box is drawn through the list, cut to the box's border box and
rounded as it is, before the box paints its own background: the frosted glass
of a card over a page.
The backdrop is the document painted from its canvas up to the box, over the
box's border box, at a scale that keeps the blur's standard deviation two
pixels across — the blur takes everything finer away, and a 64-pixel blur at
2x paints a thirty-second of it — with its edges mirrored out as far as the
blur reaches, as Chrome reads one, so what the page has just outside the box
does not bleed in; then drawn through canvas's `filter`, `blur()` and the
colour functions, which react-x11's native context runs, onto a surface the
box's size, kept for the paint: a later box's backdrop draws an earlier one's
from it.
On X11 and Wayland, whose contexts run no filter, the backdrop is read back
and the colour functions and the blur are run over its pixels here, a round
trip late: it shows from the paint after the read lands.
A `drop-shadow()` in a backdrop list is not run there.
It is not drawn where the box's own background is opaque, which hides it, or
the box is drawn through a transform.
A box with a backdrop filter is never lifted onto a layer of its own —
`isolation` — `isolate` makes a box a stacking context, positioned or not,
painted whole among the positioned boxes as one under full opacity is, so a
box in it with a negative `z-index` goes over its background and under its
text (CSS Compositing 1, 3.2), and is painted as a group where a box in it
blends — `mix-blend-mode` — a mode other than `normal` makes a box a stacking
context (CSS Compositing 1, 3.2), painted whole among the positioned boxes,
and its group is blended with what is under it, inside the box that isolates
it, where the context the document is drawn with has the mode: `plus-lighter`
adds it on every backend, which is how a view transition's old and new images
come to the element at every point of their fade.
On macOS every mode is CoreGraphics' own, and on X11 RENDER's, wherever the
server has its 0.11 blend operators, as every X.Org server since 2009 does —
vercel.com's footer multiplies a gray pill over the word in each of its "New"
badges, and screens it in its dark theme.
A server on an older pixman can be wrong there in one way: Debian bookworm's,
0.42.2, draws `hue`, `saturation`, `color` and `luminosity` through a mask
with green masked twice and blue not at all, so such a box under an opacity, a
clip or a rounded edge comes out off in those two.
Where the context has no such mode — ntk's on a server below RENDER 0.11 — the
box is drawn as `normal`, and so is an inline box, whose text is drawn on its
block's lines, and a box larger than a surface can be.
`background-blend-mode` blends each of a box's background layers with the
layers under it and the background colour, by the same modes, in an isolated
group of its own (CSS Compositing 1, 6): the layers are painted on a surface
the size of the border box with nothing under them, which is drawn over the
page as it is, so no layer blends with what is behind the box.
Not yet: a background with a border shape, whose area reaches past the border
box, and one painted through its text, are drawn as `normal`.
A box that blends is never lifted onto a layer of its own — `will-change` — a
property named in it makes the box what a value of the property other than its
initial one would (CSS Will Change 1, 2): a stacking context for `opacity`, a
transform, a filter, a mask, a `clip-path`, `isolation`, `mix-blend-mode` and
`position`, and a `z-index` where one applies; the containing block of the
absolute boxes in it for `position`, and of the fixed ones as well for a
transform, `perspective`, `transform-style`, a filter and `contain` — a
transform and its kin, `isolation` and `contain` on the boxes they apply to,
so not on an inline box, where a filter does.
Nothing is drawn differently for it — `visibility` — a hidden element keeps
its room and draws nothing, its text included, and a visible element inside it
is drawn; a collapsed table row or column gives its room and its spacing back
— `z-index`: a positioned box with a negative `z-index` is painted under the
flow of its stacking context, the root element or a positioned box with a
`z-index` of its own, and over that context's background (CSS 2.1 Appendix E).
A box that is a stacking context without being positioned — under full
opacity, filtered, transformed, masked, cut by a `clip-path`, with layout or
paint containment or `isolation: isolate`, or naming one of those in
`will-change`; a float or a flex item as much as a block — is painted with the
positioned boxes whose `z-index` is 0, in the document's order among them
(Appendix E, step 8), as Chrome, Firefox and Safari paint it: over the text of
a block after it that a negative margin draws up under it, and over a relative
box before it.
An inline-block or an image is one as much as a block is, and so is one that
is positioned: painted with the positioned boxes, over the text after it on
its line and on the lines after that.
So is an inline box an inset moves or a `z-index` places, `position: relative`
or `sticky`, with all it holds: its text, its background and borders and what
is on its lines are drawn and hit in its turn among the positioned boxes, so
the text after it goes under it, and it goes over an absolute box before it,
as all three engines have it.
One with every inset and its `z-index` `auto` is in its paragraph's one layout
and stays on its line, so an absolute box before it, or a line a negative
margin draws up over it, goes over it where a browser draws that under it.
So does what is over one inside an inline box `opacity` fades, whose text has
the fade in its colours.
An absolute box with both offsets on an axis fills what they leave, or, with a
width, shares it between its `auto` margins, which is how `margin: auto`
centres one.
The height two offsets leave is definite, as one the box sets is (CSS Sizing
3, 2.1), and the box is laid out in it: a percentage height inside it is of
it, so `height: 100%` fills an `inset: 0` overlay, and a grid or a flex box
sizes and aligns its content in it, so
`inset: 4px; display: grid; place-content: center` centres its icon down as
well as across, as Chrome, Firefox and Safari do.
A form control fills it too, as it does in Chrome — it is an inline block to
CSS, whatever draws it — so the invisible `<select>` a page lays over a picker
it draws, `position: absolute; inset: 0`, covers all of it and takes the press
anywhere on it; an image keeps its own size (CSS 2.1 10.3.8), and a table is
as wide as its columns and as tall as its rows, which its `auto` margins
place, as Chrome has it.
An absolute box with no offsets that was inline-level before it was positioned
— a `<span>`, or a `<div>` the page made `display: inline` — and stands among
blocks is where it would have been on a line of its own: beside the floats
there, at the point `text-align` puts it, its right edge there in a
right-to-left block.
A box is painted with each edge on the pixel it falls nearest, as browsers
snap one, so a rule `1pt` wide is a pixel and boxes that meet at a fraction of
a pixel share the column between them.
A corner's radius is a length or a percentage — of the box's width across and
its height down, so `50%` is a circle on a square box and an ellipse on any
other — and a `/` gives the corners vertical radii of their own; radii too
large for their box are reduced together, so `calc(infinity * 1px)`, Tailwind
4's `rounded-full`, is a pill.
A rounded box's border is a ring rounded on both its edges, the inside by each
radius less the border across it, where every side that has one has a solid
rule: a card's, a button's, and an accent down one side, which curves into the
corners it meets.
Where its sides are of different colours each has its share of the ring, the
colour changing on the curve of a corner on the line from the corner of the
border box through the corner of the padding box, as Chrome changes it (CSS
Backgrounds 3, 4.4) — so the spinner, `border-radius: 50%` with one side of
another colour, is a ring with a quarter of it in that colour.
A side with no width gives the whole of its corners to the sides beside it,
and an opaque share is drawn over a little of the one next to it, so the page
does not show through where the two meet.
An `inset` or an `outset` side on a rounded box takes its share in its shade,
as a solid side takes it in its colour, so a field or a button the page gave
only a radius, its UA border `2px inset` or `outset`, is a ring of two shades
that change on the same line.
A dotted, dashed, double, groove or ridge side on a rounded box has its border
drawn straight.

A script's `el.style` takes the borders' properties only as their grammars
have them, as Chromium keeps them (`borders-specified.ts`): a width, a style
or a colour of each side, `thin`, `medium`, `thick`, `hairline` or a length
not below nought, `0` as `0px`; a colour in lower case, a hex, an `rgb()` or
an `hsl()` as the `rgb()` it is, its alpha to the eighth bit; a corner's
radius of one or two values, the second left out where it is the first.
`border`, a side's, `border-width`, `border-style`, `border-color` and
`border-radius` are set as their longhands — `border` sets `border-image`'s
back to their initial values as well — and read back from them as short as
they go, the initial ones left out, so `border: green double thin` reads
`thin double green`.
`border-image` is set as its five longhands too, the image as
`border-image-source` keeps it, the slices with `fill` last and a repeat of
one keyword twice as one; it reads back with its image, its slices, a width
after a slash and an outset after a second, and its repeat, what is initial
left out but the slices before a width or an outset, so
`none 1 / 1 / 1px stretch` reads `1 / / 1px`.
A value with a math function in it is kept as written, the cascade's to
judge.
`outline` is read the same way (CSS UI 4, 5): a width, a style but `hidden`,
or `auto`, and a colour, each once and in any order, set as its three
longhands and read back from them, so `outline: dashed` reads `dashed` and
leaves the width `medium`; `invert` is no colour of it, as no engine takes
it, and `outline-offset` is one length of either sign or `inset`, `-0` as
`0px`.
The longhands are kept as the shorthand sets them, set alone as much as
through it: `border-image-slice: fill 1 2% 3 4%` is `1 2% 3 4% fill`,
`border-image-repeat: space space` is `space`, and the four sides of a slice,
a width or an outset as few as say them.
`cssText`, and the `style` attribute a script's change writes, have the
shorthand where the block declares all its longhands, as CSSOM serializes a
declaration block, those of more longhands first: `border: 1px solid` with
`border-top-width` changed after it is
`border-width: 2px 1px 1px; border-style: solid; border-color: currentcolor; border-image: none`.
A property a block declares twice is the block's once, by its last
declaration, but that a normal one after an important one is dropped, as
Blink and Gecko parse a block: `color: green; color: var(--x)` is
`color: var(--x)`, and `color: red !important; color: blue` is
`color: red !important`.
`-webkit-border-radius` reads as `border-radius` does, in `el.style` and a
computed style alike, but for two circular corners, which it writes as
three: two values there are one ellipse, so `border-radius: 1px 2px` reads
`1px 2px 1px`, which sets the same corners again.
`background-color` is a colour as a border's is.

The background layers' properties are kept a layer at a time
(`backgrounds-specified.ts`), and a list with one layer that is none of the
property's is not kept at all: `background-attachment`, `background-origin`
and `background-clip`, whose `border-area` and `text` are written in that
order; `background-repeat` as short as it goes, `repeat no-repeat` as
`repeat-x`; `background-size` with its second value `auto` where it is left
out and `auto auto` as `auto`, neither below nought; `background-position`
across then down, a side before its offset and an axis it leaves out `center`,
so `top 17px right 18px` is `right 18px top 17px`; and `background-position-x`
and `-y` on their own axes, logical sides among them.
The layers keep a position a pair, as long as the longer axis, and
`getComputedStyle` reads each axis as long as it was written, so
`background-position-x: 7px` after three positions reads `7px`
(`positionCountsOf`).
`background-image` and the `background` shorthand are kept as written.
`box-shadow` is kept a shadow at a time in the order Chromium writes one, its
colour, its offsets, its blur and spread where said, then `inset`, `0` as
`0px`, so `inset 1px 2px red` is `red 1px 2px inset`; a percentage, inside a
math function as much as out of one, is no shadow's, and a shadow with a
`var()` is kept as written.

**`corner-shape`** (CSS Borders 4) draws a corner's radii in another curve:
`round`, `squircle`, `bevel`, `scoop`, `notch`, `square`, or `superellipse()`
of a number or an infinity — 1 for round, 2 for a squircle, 0 for a straight
bevel, -1 for a concave scoop, the infinities for the square corner and the
notch through the corner's inner point.
It takes one to four values as `border-radius` does, and there are the four
corners' longhands, the sides' — `corner-top-shape` and its kin, one or two
values — and the logical corners', `corner-start-end-shape` and its kin.
`getComputedStyle` reads each corner's as a `superellipse()`, and a side's as
one or two, `border-shape` leaving them as they were.
It draws nothing on a corner with no radius.
It is the border box's shape and not a clip, so everything drawn from the
box's edges follows it: the background in each of its boxes, the border — its
inside a shaped curve as far in across the corner as the border is wide along
the sides, so a bevel's band is as thick across as down — a border of two
colours, cut between them where a round one is, the shadows, out or in by
their spread, the outline, and what `overflow` clips.
A shape animates by where its curve crosses the corner's diagonal, as the
specification has it, so a corner runs from a bevel to round through the
curves between.
Not done: radii reduced where two opposite concave corners would meet, which
the specification asks for and a box of `scoop` corners near half its size
shows; a box with shaped corners is not lifted onto a layer, and a video, a
frame or an embed with shaped corners is not mounted — a video keeps its
poster — since a layer's clip and a mount's corners are circles; and a dotted,
dashed or double side on one is drawn straight, as on a rounded box.

**`border-shape`** (CSS Borders 4) draws the border as a shape instead of
along the box's edges: `circle()`, `ellipse()`, `polygon()`, `inset()`,
`rect()`, `xywh()` (with `round` and its radii) or `path()`, each followed by
the box it is laid down in — a `<geometry-box>`, or `half-border-box`, half
way through the border.
One shape is a stroke along it, centred on the half-border box unless another
box is named, as wide as the relevant side's border and in its colour: the
first of the block-start, inline-start, block-end and inline-end sides whose
style is not `none`, the inline sides following `direction`.
Two shapes are the area between them, filled in that colour, the first on the
border box and the second on the padding box unless named.
The background is cut to the outer shape, or to the inner one under
`background-clip: padding-box` or `content-box`, or to the border's own area
under `border-area`, the stroke's band or the area between the two shapes,
past the border box where they reach; outer shadows are cast from
the outer edge, grown by their spread and by half a stroke, or moved in by a
spread below nought, and drawn only outside the shape; inset shadows are cast
inside the inner shape — a single shape's stroke's inner edge — moved in by
their spread; and a box that clips its overflow clips it to the inner shape,
as its radii would have.
`border-radius` and `corner-shape` draw nothing while a shape is set, and
layout is as it was: the border still takes its widths.
A replaced element's picture is cut there too, an `<img>` with a shaped border
and `overflow: hidden` drawn inside its stroke.
A shape that reaches past the border box is ink there.
Curves are cut into chords within a quarter of a device pixel, and the stroke
has round joins.
Not done: `shape()`, which makes the value none; hit testing and the outline,
which are the border box's, as the
specification leaves them; a stroke's style, which is always solid; and a box
with a shaped border is not cut by a layer's clip, so what animates inside one
that clips is not lifted.

Two solid sides of different colours share their corner on its diagonal, from
its outer point to its inner one (CSS Backgrounds 3, 4.4), so each is a
trapezoid — and a triangle on a box with nothing inside its borders, which is
the CSS triangle: one coloured border between transparent ones, the caret of a
dropdown and the arrow of a tooltip, and the slanted edge of a section,
`border-left: 100vw solid transparent`.
Sides of one colour are rectangles, the top and the bottom full width, and so
are a dotted, a dashed and a double side next to any other, and a corner one
device pixel square.
A double side is two lines a third of its width each, along its outer and its
inner edge (CSS Backgrounds 3, 4.2), and where it meets a double side of its
colour the lines of the two join, so a double border of one colour is two
frames: the outer along the border edge and the inner along the padding edge,
as Chrome draws it.
`groove`, `ridge`, `inset` and `outset` are drawn in two shades of their
colour, lit from the top left and shaded as Chromium shades them — a groove in
black is black against a dark grey — each side a trapezoid meeting its
neighbours on the diagonal, which is what the UA sheet's `<iframe>` border,
`2px inset`, is drawn with.
An image is trimmed to the corners too — an `<img>` to the curve of its
content edge, so an avatar is a round photograph, and a background to its
box's — at the cost on X11 of a clip the size of the window, which only a
rounded box pays.
A box whose `overflow` is not `visible` clips what it holds to its padding
box, rounded where the box is — all of it but a positioned box whose
containing block is outside — and one whose `overflow` scrolls is a scroll
container (see [Scroll containers](#scroll-containers)).
`clip` clips as `hidden` does and makes no scroll container, so it makes no
formatting context and leaves a flex or grid item its automatic minimum;
beside a value that scrolls, a `visible` axis is `auto`.
A `clip` axis beside one that scrolls makes a single-axis scroll container
(CSS Overflow 4, 3.1), as Chrome has it: `getComputedStyle` reads `clip`
there, and nothing scrolls it on that axis — a script's `scrollTo` or
`scrollTop`, `scrollIntoView`, the wheel and the keys — though `scrollHeight`
still reaches its content.
A sticky box in one sticks to the scroller outside it on that axis, the
viewport where there is none, so a wide table's header in an `overflow-x:
auto; overflow-y: clip` wrapper holds to the top of the page.
An anonymous scroll or view timeline, and a snap area, take the scroller
outside it there too.
`clip` on one axis cuts only that one.
`overlay`, the legacy name, is `auto`.
`overflow-inline` and `overflow-block` are `overflow-x` and `overflow-y` by
the box's writing mode.
`overscroll-behavior-inline` and `-block` are `overscroll-behavior-x` and
`-y` the same way, `chain` is a value of each, and `overscroll-behavior` sets
both axes and reads back as one where they agree.
`overflow-clip-margin` moves the edge `clip` and paint containment cut at: out
from the box it names by its length, or in where the length is negative, the
rounded corners moving out as a browser's do.
What it shows there is under the pointer, where the box's own rectangle ended
it.
A border shape is laid down again in the edge the margin moves it to, its
inner shape where there are two, so a circle 20px out is 20px wider.
A box that scrolls cuts at its padding box, or nearer where the margin names
its content box or moves the edge in, and never past it: `border-box` and a
length out are nothing to it.
An inline `<svg>` that clips is cut at the same edge, its drawing shown past
its box as far as the margin reaches.
A table clips to its table box, with its captions outside the clip.
A box that clips is no stacking context, and is painted in the passes of the
flow around it as a block is (CSS 2.1 Appendix E), as Chrome, Firefox and
Safari paint it.
Its own background goes with the other blocks' backgrounds.
What it holds goes in the same passes under its clip: the backgrounds of the
blocks in it with the backgrounds, its floats with the floats, and its lines
and its outside marker with the lines.
So a block after it that a negative margin draws up over it covers its
background and the backgrounds in it, and a float after it covers a block in
it.
A table is painted the same way, whether it clips or not.
Its background, its parts', its cells' and their borders go with the blocks'
backgrounds, and its collapsed borders over them; what its cells hold goes in
the later passes, so a cell's text is drawn over a collapsed border.
A flex box or a grid that clips is painted likewise, its background with the
backgrounds and its items, each whole, with the lines under its clip.
`clip` shows the part of an absolutely positioned box it names, and of what
the box holds, and nothing it cuts away is under the pointer (CSS 2.1 11.1.2):
a label hidden for a screen reader alone with `clip: rect(0, 0, 0, 0)` takes
no hover and no press from the link it lies over.
One thing is let out of it, a `position: fixed` box in a clipped box that is
no stacking context — one with no `z-index`, not itself fixed — which is drawn
whole and found where it is drawn; a browser cuts that one too.
`clip-path` shows the part of any box its shape names, and of everything in
the box — one positioned from outside it too, which a box that clips its
overflow lets out — and nothing it cuts away is under the pointer (CSS Masking
1, 5.1).
An inline box's shape is measured in its first fragment and placed there, and
cuts every fragment where it is, as Blink has it: its text is painted apart
from its lines, as one an inset moves is, under the clip.
The shapes are the rectangles of CSS Shapes: `inset()`, `rect()` and `xywh()`,
with the corners `round` gives them, in the box the value names, the border
box unless it says; or that box alone, rounded as the element is.
Insets that meet or pass each other leave nothing, which is how Tailwind 4's
`.sr-only` hides a label with `inset(50%)`.
An edge is on the pixel it falls nearest, where a browser antialiases it.
And `polygon()`, its vertices lengths or percentages of the box's width and
height, inside by its fill rule — the way bun.sh cuts a corner off every
button — where they fall in the box, itself on the pixels its background is
drawn on, so a slanted edge is antialiased as a browser draws it and one along
the box's edge is not; one whose vertices are all on a line leaves nothing.
The `evenodd` rule is the X11 and Wayland contexts'; macOS and Windows clip by
`nonzero`, which only a polygon that crosses itself can tell apart.
`round`, which Chrome alone reads in a polygon, is not read, as Firefox and
Safari read none.
The element is a stacking context, painted whole among the positioned boxes as
one under full opacity is, and its scrollable overflow is what it was, as a
browser has it: a box hidden by a path alone still makes the page as long as
it reaches.
`circle()`, `ellipse()`, `path()` and `shape()` (CSS Shapes 2, 4.2) are laid
down as polygons in the box, curves cut into chords a tenth of a pixel from
them, a shape's subpaths filled together by its rule; and a `url()` naming an
SVG `<clipPath>` cuts to its paths, rectangles, circles, ellipses and
polygons, in CSS pixels from the box's corner or in fractions of the box under
`clipPathUnits="objectBoundingBox"`.
A `url()` naming nothing that is a `<clipPath>` cuts nothing, and an inline
box that is not atomic is not cut.
A `shape()` is written back as CSS Shapes 2 has it — through `el.style`, which
keeps it canonical and does not set one the property does not take, and
through `getComputedStyle`, its positions percentages — and two of the same
commands interpolate command by command, a `path()` read as the `shape()` it
is.
The other basic shapes are kept canonical through `el.style` too
(`shape-outside.ts`): a `<position>` across first, of two values or four, a
radius at its default left out, `inset()` as short as it goes, `nonzero`
dropped.
`shape-outside`, `shape-margin` and `shape-image-threshold` are read, written
back and animated, a shape as `clip-path` reads one and computed as Chromium
writes it, `rect()` and `xywh()` as the `inset()` they are, about the margin
box where it names none.
And a float's lines go around it (CSS Shapes 1, 6–7): its float area is the
shape — a circle, an ellipse, an `inset()` with its corners, a polygon, a
`path()`, or a box named alone, rounded by `border-radius` (the margin box's
corners spread as a shadow's are) — clipped to the margin box and grown by
`shape-margin`.
A box's corners are shaped as `corner-shape` shapes them, the inner boxes'
curves moved in along their normals as paint moves a padding edge's, and the
margin box's drawn at its radii grown as a round corner's are, as Chromium
lays the area out; a change of `corner-shape` lays out what goes round it.
A line is narrowed by how far the area reaches across over all of its band,
top to bottom, and not at all where the area has nothing there: a float whose
area is empty, as `inset(50%)` is, shortens no line.
An image is its pixels whose alpha is over `shape-image-threshold`, stretched
over the content box, once they are in — the document is laid out again as
they arrive — and an SVG image what it fills, where its fill's alpha is; a
linear or a radial gradient is worked out a pixel at a time from its line or
its rings.
Only lines go around it: another float and a box with a formatting context of
its own keep to the margin box.
Not yet: a float in a vertical writing mode, which keeps its margin box, and
an SVG's strokes and text, which are no part of its area.
Inline elements have all of it but the sizes: an inline box's padding, border
and margin take room on its line — the start side before its first fragment,
the end side after its last, on the sides its `direction` says (CSS 2.1 8.6) —
and its background, images and gradients included, its border and its shadows
are painted a fragment a line, over its face's height plus its vertical
padding, which is why they do not make the line taller.
A shadow is ink past the fragment and no overflow, as a block's is: a repaint
of the strip under a line reaches the shadow its links cast there.
Where it wraps it is sliced (`box-decoration-break: slice`, CSS's default): no
border and no rounded corner on a side it goes on from, and its images and
gradients placed as though its fragments were one box laid end to end in its
`direction`, each showing its slice — so an icon `no-repeat` at its start is
on its first line alone, and a gradient runs once across every line.
Its shadows are cast by that box and cut where each fragment is, so none falls
at an edge where it breaks (CSS Fragmentation 3, 5.4): a ring round a wrapped
span is open at the end of its first line and the start of its next, and the
line joshwcomeau.com's `box-shadow: 0 1.5px 0` draws under a link runs under
each line's fragment.
Chrome, Firefox and Safari agree on all of that; where a shadow is offset
along the line by more than the fragments after it reach, Chrome casts it from
the fragment run on past the break without end and Firefox and Safari from the
fragment alone, and this from the unbroken box, as the spec has it.
`box-decoration-break: clone` places images and gradients in each fragment's
own box instead, and casts its shadows all round each fragment; its fragments
still take their borders and padding at the box's two ends alone, where a
browser gives every fragment its own.
A padded `<a>` set as an email's button, a pill badge and a `<kbd>` keycap
render as a browser renders them.
Its edges are no place for a line to break (CSS Text 3, 5.1): a line breaks at
one only where it breaks the same text without it — after a space, after a
hyphen, between two ideographs — so a word that runs on into an element, or
that an element closes after, goes to the next line whole with the edges it
holds on to, and a line too narrow for it runs past its end.

As in a browser, `display: none` is all that hides `<head>`, `<title>`,
`<style>` and `<script>`: a stylesheet that shows them shows them.
What the markup leaves outside a `<head>`, at the top of the document, is in
the head a browser implies, and stays hidden — but for a `<noscript>`, which
is drawn (see `onScript` above).

**Replaced content:** an image is sized by its style and what it has of an
intrinsic width, height and ratio (CSS 2.1 10.3.2, 10.6.2), and a
`min-`/`max-` limit on one axis carries to the other through its ratio — an
`<img width="600" style="max-width: 100%">` in a narrow column is scaled, not
squashed (10.4).
`object-fit` fits the image to its box — stretched, the default, or at its own
ratio, within it, over the whole of it (`object-cover`, an avatar's), at its
own size, or the smaller of those, an SVG with only a `viewBox` sized from its
ratio — and `object-position` places it on the pixel grid, in the middle
unless it says otherwise, and by its lengths even when it is stretched; what
falls past the box is cut.
`object-view-box` (CSS Images 5, 6.6) takes a rectangle out of an image, a
canvas, a video's poster or a drawing in an `<object>` — `inset()`, `rect()`
or `xywh()`, its percentages of the natural size — and that is then the
natural size: layout sizes the element from it, `object-fit` and
`object-position` fit and place it, and the rest of the image is drawn around
it, cut by the content box and by nothing else, as browsers draw it.
A view box of no area, or of less than none, is none, and content with no
natural size, an SVG with neither a width nor a height, has none to take one
from; size containment's size is the element's size whatever its view box
says, and the view box still decides what is drawn in it.
It computes to the function as written, and runs between two of one kind.
Not here: `image-rendering`, so an image scaled up is smoothed where
`pixelated` asks for its pixels, and WPT's `object-view-box-zoom` sees the
blend at the edge of a canvas's quadrant; and an image in a vertical writing
mode, which is drawn in the frame's turned axes, with a view box or without
one (WPT's `object-view-box-writing-mode-*`, whose references fail the same
way).
An `<object>` whose `data` is an image shows it, one whose `data` the host
says is a document is a frame, and its fallback content shows until either is
in, or where nothing is (HTML 4.8.7) — Acid3 nests an object of a page in one
of a 404, and an object of a picture with the word FAIL in that, neither of
which shows; an `<embed>` whose `src` is an image shows it, and a `<video>`
its `poster`, contained in its box as HTML's style sheet has it, and core's
`<video>` over it where the host gives it something to play — see
[Video](#video).
`<iframe>`, and a `<video>` or an `<embed>` with no image, are boxes of their
`width` and `height` — 300×150 without them, as HTML sizes them — with nothing
in them, because nothing is loaded, and what a host mounts over them where it
gives one — see [Embedded content](#embedded-content).
Where `scripts` runs, that is the document a frame holds, and a drawing in an
`<object>` or an `<embed>` comes to be one where something can change it.

**`calc-size()`** (CSS Values 5): `width`, `height`, their `min-` and `max-`
limits, their logical names and `flex-basis` take a size worked out from the
one its basis gives the box: `calc-size(auto, size * 0.5)` is half of its
content's height, `calc-size(min-content, size + 20px)` its narrowest width
and 20px.
A basis is `auto`, which the limits' `max-` sizes do not have, a size keyword,
`any` for a calculation with no `size` in it, `content` on `flex-basis` alone,
a length, a percentage, or another `calc-size()`, and the calculation may hold
`size` in any math function: `calc-size(auto, min(size, 100px))` is the
content's height up to 100px.
As a limit, `auto` is nothing, so `min-width: calc-size(auto, size + 7px)` is
7px, but on a flex item it is the item's automatic minimum, which the sum is
worked out from.
A percentage of a height that is not there is none, where `height: 10%` is
`auto`; of a basis, which all of it waits for, it is `auto` as well.
Every kind of box is sized so, in a block's flow, as a float, out of the flow,
and as a flex or a grid item, and each is what a box holding it measures.

A page reads what it wrote, canonically and with its lengths resolved,
wherever the size reads as computed: `calc-size(fit-content, size + 10px)`
reads `calc-size(fit-content, 10px + size)`, and `size + size` stays two
terms, as it does in Blink, the one engine that has this.
So what Blink does goes, in `test/html/calc-sizes.ts`, written from Chromium:
a third argument is dropped, `calc-size(auto, size+1px)` is `size`, its `+1px`
a number where an operator would be, `calc-size(fit-content)` is refused, and
`flex` does not take it.
What is not as it is there: a calculation with `anchor-size()`, `infinity` or
`NaN` in it, a function of `size` no length comes of (`sqrt(size)`), a ratio
of lengths (`size * (1px / 1px)`) and `clamp(none, size, 10px)` are refused;
`size + 1em + 2px` reads `18px + size`, where Blink adds only what came before
`size` and reads `16px + 2px + size`; and one running in an animation reads
the sum it has come to, where Blink reads the two ends mixed, a calculation
with a function in it going over half way.

**Intrinsic sizes:**

- `width`
- `min-width` and `max-width` take `fit-content`
- `max-content` and `min-content` — Tailwind's `w-fit`
- `w-max` and `min-w-max` — as CSS Sizing 3 has them: a block as wide as its
  content where its room holds it, auto margins centring it; one as wide as
  its longest line, or as its longest word, whatever the room; a flex item of
  one not stretched across a column, and a row item not shrunk below it.
- `field-sizing: content` (CSS Basic UI 4, 5.1) on a text field, a text area
  and a drop-down: a field as wide as its value, its placeholder where it
  holds none and a caret where it shows nothing; a text area as wide as its
  longest line and as tall as its lines, wrapped at the width it is given; a
  drop-down as wide as the option it shows. Each within its limits, `size`,
  `cols` and `rows` saying nothing, and each following what is typed, what a
  script sets and the option chosen, as Chromium sizes them.
  A text area in a vertical writing mode, or in a frame of one, wraps its
  lines nowhere, and is as long as its longest.
  A placeholder is set in its `::placeholder`'s font, and a field showing
  one is as tall as a line of whichever of the two fonts is the larger.
  A list box shows every one of its rows, whatever its `size`.

A minimum of one wins over a smaller `max-width`, as a length does: a flex or
grid item `min-width: max-content; max-width: 20px` is as wide as its content.
And `fit-content()` of a length or a percentage, which fits the content in the
room its argument makes: no wider than the content at its widest, nor narrower
than its longest word.
The sizes are the content's, whatever `width` the box has beside them, with
the box's padding and border round them, a percentage of either of its
containing block's width.
A height of one is its content's, which is `auto`, and a `min-height` or a
`max-height` of one holds a box of another height to that.
`stretch` — and `-webkit-fill-available` and `-moz-available`, as pages still
write it — is what the box's margins leave of its containing block, in
`width`, `height` and their limits: a float, an inline-block or an absolute
box fills its room as a block does, an absolute one from its static position
where it has no offsets, and a block with a formatting context of its own, or
an image, the room the floats beside it leave.
Down a block, a margin that meets no border or padding of its parent counts
for nothing, as it would collapse through the parent's edge; where the
containing block's height is not known, `stretch` is `auto`, and as a least
height nothing.

**Transforms:**

- `transform` and the three properties that are one function of it each
- `translate`
- `rotate` and `scale` (CSS Transforms 1 and 2), about `transform-origin`, and
  the functions out of the plane of the page with them (see below).
- a motion path (CSS Motion Path 1): `offset-path`, `offset-distance`,
  `offset-rotate`, `offset-position` and `offset-anchor`, and the `offset`
  shorthand, which sets all five and reads back from them as Chromium writes
  it.

A transform is no part of layout: the box is laid out as though it had none,
moved by the translation its transform comes to — `translate(-50%, -50%)`,
Tailwind's `-translate-x-1/2` in either of the ways it is written, a
percentage being of the box's own size, so the absolute box it centres is
centred — and painted through the rest of it, a turn, a scale or a skew: the
triangle a menu button turns with `rotate(90deg)` to point down, an
accordion's chevron at `rotate(180deg)`, a card a hover grows with
`scale(1.05)`.
What the box holds is painted with it.
The pointer finds it where it is drawn, a selection is made and painted there,
and `elementRect` answers the rectangle around where it is drawn, as
`getBoundingClientRect` does; so is what it draws counted in the document's
scrollable overflow.
A transformed box is a containing block for the absolute and fixed boxes
inside it and a stacking context, painted with the positioned boxes in the
document's order, whatever `z-index` it has where it is not positioned, as in
a browser.
A box whose transform flattens it to nothing — `scale(0)` — is not drawn, is
not under the pointer, and mounts no form control.
A transform on an inline box that is not an atomic one does nothing, as CSS
has it.

What is drawn through a matrix is as good as the context is at it.
The native contexts on macOS and Windows draw everything through one, a text
layout's outlines among it, glyphs and all.
X11's draws paths through one; a glyph it draws as it was shaped, where the
matrix puts it, and an image through a transform the server keeps in fixed
point.
So there only a box that is paths and flat colour — an icon, a chevron, a
spinner's ring — is drawn through the matrix, and one that holds text, an
image, a gradient or a shadow is painted on a surface of its own, as it was
laid out, and the surface drawn through the matrix: exact at a quarter turn or
a reflection, and resampled — soft — where it is scaled up or turned by
another angle.
The surface is drawn at the box's opacity, so such a box is faded as the group
it is, and it is kept from one paint to the next while an animation turns or
fades the box, or while the surface is small (see Animations).
Such a box scaled so small that the server's fixed point cannot carry it — to
a thirtieth of its size far across a wide window, or flatter than can be seen
— is not drawn there.
On every backend a box's corner is snapped to the pixel it is drawn from
before its transform, as a browser snaps it, so a quarter turn of a box a
fraction of a pixel down the page stays on the grid.
A box drawn through its matrix casts its shadows through it too, and its text
its text shadows: turned, scaled and offset with the box, their blur scaled as
it is, as a browser casts them as part of the box.

Out of the plane: `rotateX()`, `rotateY()`, `rotate3d()`, `translateZ()`,
`translate3d()`, `scaleZ()`, `scale3d()`, `perspective()` and `matrix3d()` are
what they are in space, and so are the three properties where they leave the
plane — `translate`'s third length, a depth toward the viewer, `scale`'s third
factor, and `rotate` about `x`, `y` or an axis of three numbers, so
`rotate: y 40deg` turns a box as `rotateY(40deg)` does.
All of them are about `transform-origin` and its depth, and the properties
come before the list, `translate`, then `rotate`, then `scale`, as CSS
Transforms 2 puts them together: `scale: 1 1 2` deepens what a `rotateY()` in
the list turns out of the plane, and is nothing to the flat box that `rotate`
turns after it.
A box is seen in the `perspective` of the element it is a child of, from that
element's `perspective-origin`, wherever it is positioned: a grandchild is
seen flat in the plane of what is between, as Chrome, Firefox and Safari see
it, but through what is `display: contents` between them and what has no
transform of its own and a `transform-style` of `preserve-3d`.
So a panel turned about its upright in a perspective is drawn as a trapezoid,
its far side smaller, where the pointer finds it and `elementRect` measures
it: the Zen Garden's 219 tilts its sidebar's panel `rotateY(40deg)` in a
`perspective: 1000px`, and `elementRect` answers what `getBoundingClientRect`
does in Chrome.
A box moved toward the viewer — `translate: 0 0 100px` as much as
`translateZ(100px)` — is drawn larger about the perspective origin; with no
perspective a turn out of the plane squashes it; and what is behind the viewer
is not drawn, nor what a transform with no inverse flattens, in depth alone as
much as across.
No context draws through a perspective — a 2d context's matrix is one of the
plane — so such a box is painted on a surface as it was laid out, and the
surface drawn a tile of the window's pixels at a time, each through the matrix
nearest the perspective over it: resampled, as a browser draws a layer in
perspective — bilinearly, where the context can be asked to
(`imageSmoothingQuality`), which on macOS costs each tile its own pixels where
the context's own quality resampled the whole surface — and no line off by
more than a quarter of a pixel where it crosses from one tile to the next.
A context that does draw an image through a perspective — react-x11's Wayland
one, whose `drawImageProjected` is a single quad interpolated in perspective
on the GPU — is handed the surface once instead, over the pixels the tiles
would have covered, and the tiles are kept for one that declines it, where a
corner of the box is behind the viewer.
Zen Garden 219's sidebar, repainted at every frame by the marquees in it, was
some 260 tiles a frame there: 12 frames a second against 25 drawn whole, on a
VM's GPU.
X11 has no such call, since glamor draws RENDER's projective transform folded
along its diagonal.
On macOS such a box goes on a layer of its own instead, which the render
server draws through the whole matrix on the GPU, still or moving (see "On
macOS an animation a layer can carry runs in the render server").
`perspective` makes a box a containing block and a stacking context, as a
transform does.
Under `backface-visibility: hidden` a box its transform turns to face away is
not drawn, so a card that flips shows its front at rest.
`transform-style: preserve-3d` makes a 3D rendering context: its root paints
what is in it through each box's transform accumulated through the context,
the furthest first, and `backface-visibility` is asked of that accumulated
turn, so a card that flips by turning the box its two faces are in shows its
back.
Two planes that cross are drawn one over the other, where a browser splits
them.
`transform-box` does nothing.
A form control in a turned or scaled box is mounted where the box was laid
out, as it is: a widget is a node of its own, which no matrix of the
document's reaches.
`background-attachment: fixed` is `scroll` in a transformed box, or one whose
`will-change` says it may be.

**Scroll-driven timelines** drive an animation that names one in
`animation-timeline` (Scroll-driven Animations 1): `scroll()` is how far its
scroller — the nearest scroll container around the element, the root's pane,
or the element itself — is scrolled along its axis; `view()` how far the
element has crossed that scrollport, less its insets, from `cover 0%` to
`cover 100%`; a name, the timeline the element or its nearest ancestor
declares with `scroll-timeline-name` or `view-timeline-name`, a scroll's
before a view's on one element — or, where an ancestor's `timeline-scope`
takes the name first, the last element under that ancestor to declare it, and
none where none does — and otherwise the last element in the document to
declare it, as though the root took every name, and never one a page's script
has taken out of the document since the boxes were last built; an element
whose own `timeline-scope` takes a name keeps what it and its subtree declare
by it from outside; and `none`, no timeline and no effect.
A timeline's name is tree-scoped (CSS Scoping 1, 3.5): one a shadow tree's
rule declares, by `:host` or `::slotted()`, is seen by a reference written in
that tree or one inside it, and not by the document's, where the document's
names are seen from every tree.
What the document's scan of every style comes to for a name is kept while the
styles are as they were (`_stylesMoved` is told wherever they are replaced),
since a page whose elements all run on one named timeline asked it for each of
them at every frame of a scroll: 66,000 scans of 570 styles for twenty notches
of rida.dev's, some 40 ms a notch.
**Anything new that replaces or takes out `tree.styles` entries calls
`_stylesMoved`**, or a named timeline is found where it no longer is.
Its timing is a proportion of the timeline, an `auto` duration filling it and
one of `0s` an iteration of no length, and
at the end of its scroller's scroll its end is held, as Web Animations 2's
timeline boundary has it.
It is styled again when a scroll or a layout moves its timeline, and asks for
no frame of the clock's; between frames it is where the last frame's scroll
had it.
One a page lists between frames past the end of its timeline's range is held
at its end there, as a frame would hold it, where it read the scroll's time.
Its start time is where its range starts, or ends played backwards, and
`animation-play-state: paused` holds it where it is while the scroll moves on,
as a page's `pause()` does: played again, it is where the scroll has it.
A timeline a page's script sets on one (`animation.timeline`) stands over
its `animation-timeline` from then on, and `null` holds it where it was
(CSS Animations 2, 4.2).
A CSS animation a page holds reads as its `timeline` the one its style names
now, a name found or lost since `getAnimations()` listed it.
One whose `animation-timeline` comes to the document's keeps its progress
through its effect, as that much of its timing on the clock (Web Animations 2,
"setting the timeline of an animation"), where it started again from 0.
A view timeline's `auto` inset, as `view()` and `view-timeline-inset` have it
where none is given, is its scroll container's `scroll-padding` — the root's
for the pane — and for a subject sticky positioning moves, or one in a sticky
box, each edge of each range is the scroll at which that edge of the subject
crosses that edge of the scrollport as the sticky boxes move it with the
scroll, held at their insets and let go where their containing blocks run out
(WPT's `view-timelines/sticky`); a sticky box in a vertical writing mode's
frame still takes the most it could hold the subject back and carry it on.
`animation-range`, and its `-start` and `-end`, narrow the part of the
timeline it runs over: a percentage or a length into the whole timeline, or
into a named range of a view timeline (`cover`, `contain`, `entry`, `exit`,
`entry-crossing`, `exit-crossing`, and `scroll`, all of its scroller's
scroll).
A keyframe selector may be a timeline offset — a range's name and any
percentage of it, `cover 0%` — and so may a script's keyframe `offset`, as
`"contain 25%"` or a `TimelineRangeOffset`: on a view timeline the frame is
where that offset is in the animation's range, before 0 or past 1 where it is
outside it, and the frames around it are spaced as though it were not there;
on any other timeline it is placed nowhere and draws nothing, and
`getKeyframes()` reads it back as given with a `computedOffset` of null.
A CSS animation's `getKeyframes()` lists its timeline offsets after its other
frames, in order of where they are placed, a later one of an offset and an
easing merged into an earlier one where the later one is; on a scroll
timeline each is that percentage of the timeline, and in an attachment range
of no length it is NaN.
The frames at 0% and 100% the animation makes up hold only what no frame
sets there or beyond, and are left out where that is nothing; on a
progress-based timeline a timeline offset's frame counts, at its own
percentage where its place is unresolved.
A frame with no timing function of its own reads the animation's.
A timeline's `block` and `inline` are its scroller's, in the scroller's
writing mode, and the viewport's in the document's principal one; a
`scroll(nearest)` or a `view()` resolves its axis against the nearest scroll
container around the element in its containing block chain — not one an
absolutely positioned box is positioned against something outside of, which
scrolls none of it — and takes the first from there out that scrolls along it,
past one that clips it (`overflow: clip scroll`), or the viewport where none
does; its progress counts from the scroller's scroll origin, at the right of
an `rtl` or a `vertical-rl` one, and a view timeline's subject enters from the
far side of its scrollport there, its `auto` insets the `scroll-padding` at
that axis's start and end.
A `::before`'s or an `::after`'s own `scroll()` and `view()` are from its box,
in the element's, so one generated in a scroll container is that container's;
a named timeline a `::before` or an `::after` declares is found, its element
the source a page reads, though a pseudo-element is no scroll container here
and its timeline is inactive; and a view timeline has a place in a scroller
that scrolls nothing along its axis, where only a scroll timeline is inactive.
A view timeline's subject is where layout placed it: a transform on it, an
animated one included, or on a box between it and its scroller moves nothing
of its timeline; an inline box is the rectangle around its fragments, and a
sticky inline box around a block holds the block as a sticky block would.
`animation-timeline`, `scroll-timeline-name` and `-axis`,
`view-timeline-name`, `-axis` and `-inset`, the `scroll-timeline` and
`view-timeline` shorthands, and `timeline-scope` answer `getComputedStyle` as
Scroll-driven Animations 1 computes them.
A script's `el.style` takes each of them only as its grammar has it, keeps it
with its defaults left out, and keeps either shorthand as its longhands, which
it reads back as the shorthand where their lists are as long as each other.

**Animations:**

- `@keyframes`
- `@-webkit-keyframes`, which never takes the place of an `@keyframes` of the
  same name, as in Chrome
- `animation` and its eight longhands, under their `-webkit-` names too.

They run on the document's timeline.
A keyframe sets no animation's or transition's own property, and no
container's name or type, which are not animatable: an animation that set
`container-type` would change what its own queries ask.
An element's animation starts when its style first names it, and keeps its
time for as long as its style goes on naming it — through a hover, a
stylesheet arriving, a document built again — and one the style stops naming
is over, and named again starts again.
Its delay, iteration count, direction and fill are as Web Animations has them,
and a paused one holds its time until it plays again.
At each frame the values between the two frames around its progress are
interpolated as computed values: a number, a length — a percentage at one end
and pixels at the other mix — a colour, in premultiplied sRGB, a `visibility`,
visible all the way between a visible end and another, and `transform` lists,
function by function where their functions are alike, so `rotate(0)` to
`rotate(360deg)` turns once, and as matrices taken apart into a translation, a
turn, a scale and a skew where they are not.
A corner's radius past either end, as an easing that overshoots takes it, is
no less than nothing, a length beside a percentage held to nothing where it is
drawn.
`translate` and `scale` go by their values, a depth with them, and `rotate` by
its angle about the axis its two ends share, as a `rotate3d()` goes; `none` at
either end is a move by nothing, a scale by one, or a turn of none about the
other end's axis.
Two turns about axes of their own go as their matrices do, taken apart, the
turn as a quaternion — halfway from `rotate: x 90deg` to `rotate: y 90deg` is
a turn about the axis between them — and what that comes to is a turn still.
A `box-shadow` list goes shadow by shadow, its offsets, blur and spread as
lengths and its colour as a colour, the shorter list padded with shadows of
nothing in transparent (CSS Backgrounds 3, 7.2), so a card's small shadow
becomes a glow of three that keeps its hue as it fades in; a pair inset at one
end and not the other goes over whole.
What none of that reads goes over half-way, as CSS has a discrete value go; so
does a shorthand any of whose longhands does, a custom property — but for one
registered as a type that interpolates (below) — and a logical one.
A frame's `animation-timing-function` eases to the next frame, and the
animation's own where it gives none.
The values sit at the animation origin, over the author's normal declarations
and under their `!important` ones (CSS Cascade 5, 6.1).
And what an animation sets acts as though `will-change` named it, from the
start of its delay to its end, or for good where it fills forwards (Web
Animations 1, 5.6): a fade is a stacking context at every frame, the ones at
an opacity of 1 among them, and so is a box once it has faded in and holds the
frame it ended on, as in Chrome — a translucent element changed its place
among the boxes around it each time its opacity reached 1.
A `::before`'s and an `::after`'s animations run; a marker's, a first letter's
and a first line's are drawn at rest, as below.

A frame restyles the elements an animation is under way on, and what they hold
where it animates an inherited property — up to an eighth of the document, as
a viewport restyle already takes, past which the build of all of it costs
less. One whose ink is out of the pane and that hands nothing on waits until a
scroll brings it back.
A box of no area in the pane is in it, and where the page listens for CSS
events nothing waits, since what it tells comes of the frames.
A box turned out of the plane is offered as a layer cut to the pane, and to
below a sticky header painted over it, so the header can stay in the bitmap
and the card stay on its layer while it passes under the header. The cut
leaves a few device pixels, so the padded extents a layer is tested at do
not meet.
Where all it changes is what a hover may change in place — a colour, an
opacity, a visibility, a transform, a `z-index` — it repaints their ink and
nothing else, an element's box and a `::before`'s or an `::after`'s alike.
Anything else, a length that moves something, builds the boxes again around
every other element's kept style and lays the document out; where each element
that changed is positioned absolutely or fixed, or inside one that is, as a
marquee or a slideshow's panel is, nothing around it moved, and only what
those boxes drew before and draw now is repainted.
Nothing ticks while nothing changes: a frame is asked for while an animation
is under way, at the end of a delay, and not at all once each is over or
paused.

And a frame waits for a change anyone sees.
An animation under way asks for its next frame when what it draws next moves
by an eighth of a device pixel, or a colour or an opacity by a level of 255,
worked out from the values its frames run between, its duration and its easing
at its steepest — and no later than the span of its frames it is in, or the
animation, ends.
A fade or a turn of a second still has a frame at every one; a slow one has as
many as show.
Zen Garden 214's enso scales from 1 to 3 over ten hours, and had a frame forty
times a second that moved its edge a hundred-millionth of a pixel and
repainted the whole window; it has one every half second, which repaints the
enso, and the page at rest went from more than a core of a Mac to 4% of one.
A property this does not measure — a length, a shadow, a filter — and an
animation that steps or eases as steeply as a step still has a frame at every
frame.

`animate={false}` runs none, and a document is drawn as it stands once each of
its animations has run one iteration at no length.
One that fills forwards then holds the frame it ends on — its `to`, or its
`from` where it plays in reverse — and any other leaves the element's own
style.
So a page that fades its panels in and holds them shows them, and one that
cycles hidden panels through `visibility` shows none — what Chrome draws with
every animation set to no length, which is how the Zen Garden bench holds
Chrome, and how it runs `<Html>`.
The iteration count, the duration and the delay are not used there, so an
animation of two `alternate` iterations, or of half of one, is drawn as it
ends its first.
It is still the page that animates: `prefers-reduced-motion` is answered as it
is where the animations run, from the desktop's setting or `reducedMotion`,
and holding them still is not an answer of `reduce`.
A page's reduced branch is another page — joshwcomeau.com shows under it what
it hides under `no-preference` — and Chrome, held still, draws this one.
A capture that has to come out the same on every machine sets both: the Zen
Garden bench runs `<Html>` with `animate={false}` and `reducedMotion={false}`,
and pins Chrome's preference to `no-preference`.

**Scroll-triggered animations** (CSS Animation Triggers 1): an animation whose
`animation-trigger` names a trigger waits at its start — showing its first
frame where it fills backwards — until the trigger does something to it, and
then plays, pauses, plays backwards or goes back to its start as the actions
after the name say: `play`, `play-once`, `play-forwards`, `play-backwards`,
`pause`, `reset`, `replay` and `none`, the first on activation and the second,
where there is one, on deactivation.
While it waits for its trigger's first action a page reads it as paused, and
it tells no `animationstart` until that action plays it.
An action is what the animation's own method does: `play` resumes one a
page's `pause()` held and plays no finished one again, `replay` restarts one
wherever it is, and a page's object of it follows what an action did.
An entry hears one trigger, with one action or two (csswg-drafts#12399), and
the list repeats as the other animation lists do; the `animation` shorthand
sets it back to `none`.
A trigger is defined by `timeline-trigger` — a name, a source, an activation
range and after a `/` an active range — or its longhands
(`timeline-trigger-name`, `-source`, `-activation-range` and its `-start` and
`-end`, `-active-range` and its, and `timeline-trigger-range`).
A script's `el.style` takes each of them only as its grammar has it and keeps
it as Chromium writes it, and sets `timeline-trigger` and the two range
shorthands as their longhands, which it reads back as the shorthand where
their lists are as long as each other.
Its source is `view()`, the element's view progress timeline in the nearest
scroll container, or in the pane for the root, with an axis and insets;
`auto`, which is `view()`; or `scroll()`, a scroller's progress, `nearest`,
`root` or `self`.
A range is `normal`, a length or a percentage, or one of `cover`, `contain`,
`entry`, `exit`, `entry-crossing` and `exit-crossing` with a length or a
percentage into it.
A trigger activates when its timeline is inside its activation range and
deactivates when it leaves its active range, which is the activation range
where none is given, and either end of which may be `auto`, the activation
range's; a name of `none` in a list defines no trigger at its place.
`getComputedStyle` reads each of them back as Chromium writes them, lengths
resolved and a source in its canonical form.
It is asked after each layout and each scroll, an element's or the pane's.
An animation hears the trigger its own element defines, or the nearest
element around it in the flat tree, short of an element whose
`trigger-scope` names it.
Where none does, it hears the last element in the document's order to define
the name, but one defined inside an element whose `trigger-scope` names it,
or is `all`, is heard only inside that element.
That is Chrome's, read off Chrome 158: Animation Triggers 1 has every
definition of a name attach to one trigger, which any of them activates for
all that hear it, and Chrome lets each card of a page that defines `--t` and
animates on it play as it comes into view.
A script's `TimelineTrigger` is the same over a timeline it is handed, a
document's timeline being always inside its ranges: `addAnimation()` holds an
animation at its start until the trigger first acts, each action is what the
animation's own methods do, an animation hears one trigger, and `cancel()`
takes it off.
A triggered animation is not lifted onto a layer, since a trigger can turn it
back at any time.
Not done: a timeline named by `scroll-timeline-name` or `view-timeline-name`
(neither is read, so such a trigger never activates), `animation-timeline`
itself, event triggers, and a scroll that jumps over an activation range
between two frames, which does not activate it.

**Transitions:** `transition` and its five longhands, `-webkit-transition` and
its longhands too.
A style change — a hover, a focus, a width across a `@media` breakpoint — that
moves a property a transition names starts one from the value before the
change to the value after it (CSS Transitions 1, 3): it holds the value before
through its delay, is eased by its timing function, and is interpolated field
by field of the computed style, as an animation's frames are; `all` names
every property that interpolates.
A `font-size` and a `line-height` in transition are what the element's other
lengths measure while they run: an `em` the size drawn, an `lh` the line
height drawn.
A property whose values do not interpolate, a keyword, goes over at once, but
under `transition-behavior: allow-discrete`, which runs it and has it go over
half way (CSS Transitions 2) — `content-visibility` and `display` being the
end that is not `hidden` or `none` all the while it runs, so what an accordion
shuts is drawn as it shuts.
A custom property that runs from or to no value, its guaranteed-invalid value,
has none through that half of a discrete run, as one that is an `attr()` of a
type its attribute is no value of.
An element whose `display` goes to `none` starts no transition, but where
`display` itself runs with `allow-discrete`, which keeps its box, and what
runs beside it, to the end of the run: a popover or a menu faded out as it is
hidden.
Under `interpolate-size: allow-keywords` (CSS Values 5), inherited and so
usually set on `:root`, a `width` or a `height`, a minimum or a maximum, or a
logical size, runs between a length and a keyword — `height: 0` to `auto` —
through a `calc-size()` of the keyword, both ends written as one
(`calc-size(auto, size * 0)` to `calc-size(auto, size)`), and in `@keyframes`
as well; two keywords still go over at once, and so does a keyword a frame
adds onto, since nothing adds a length to one.
A page that seeks an animation of a size and reads it in the same task reads
where it went: the box is laid out again first.
One under way that is turned back the way it came runs back as far as it had
come, in that part of its duration; one given a new end runs on to it from
where it is; and one whose property the list no longer names is at its new
value at once.
Nothing transitions on a document's first style, nor where a stylesheet that
arrives restyles it — a browser waits for a stylesheet before it draws — nor
in a document that runs no animation (`animate={false}`), which takes each new
value at once.
An element the document did not draw before — on its first style, new to the
tree, or shown from `display: none` itself or under an element that was — has
no style before the change, and starts from its starting style (CSS
Transitions 2, 3.1): its style with the `@starting-style` rules that match it
cascaded among the rest, in their places, an element's own, its `::before`'s
and `::after`'s, and its `::backdrop`'s, which starts as its element goes into
the top layer, and none where no such rule matches it or it comes to
`display: none` there.
What else an `@starting-style` holds — an `@keyframes`, an `@font-face`, a
`@layer` — is the sheet's, as anywhere.
A child inherits for both its starting style and the end of its own
transitions from its parent's style after the change, not the parent's value
as drawn while its transition runs, so the two run as one.
A `<legend>` outside a `<fieldset>` is not blockified, so its starting style's
`display: inline` starts a transition of its `display` where Edge starts none.
A transition is an animation, so what it runs makes the stacking context an
animation of it would, from its delay to its end, an opacity at 1 still
waiting to fall among it.
A property an animation sets is the animation's: no transition starts on it,
however the animation changes it — the style before a change has the
animations brought up to the time of the change (CSS Transitions 1, 3) — nor
where an animation starts or stops setting it, as in Chrome; one already under
way on it runs on beneath the animation, whose value is over it (CSS
Transitions 2, 4.1).
On macOS a transition of the opacity or the transform runs in the render
server, as an animation of them does (below).

Every frame runs in JavaScript, on every backend.
Where a box is drawn on a surface of its own — on X11 one that turns and holds
text, an image, a gradient or a shadow, and on X11 and Wayland an element
faded as a group — and an animation turns, scales, skews or fades it, the
surface is kept while the animation runs: the box and what it holds are
painted on it once, and a frame draws it through the matrix and at the opacity
the frame has, so a fade paints nothing but that.
A surface no larger than a card's is kept while nothing animates it too, and a
repaint draws it as it was.
Whatever else changes what is on it paints it again: a hover inside it, a
colour animating in it or with its turn, a box in it that turns on its own, a
selection across its text, a translation that moves it by a fraction of a
pixel, a resize that lays out what it holds otherwise.
A resize that only moves it — a card of a fixed width in a column that narrows
— keeps it, since everything in it, line for line, is where it was relative to
its corner.
One kept for an animation is given up when the animation is over.
The native contexts on macOS and Windows draw a turned box through the matrix
every frame, as they draw any box.
A faded element's group, and a fade's kept one, are macOS's where its context
says a faded surface is cheap, and on Windows each thing it draws is faded
every frame.
What the platforms could run of the rest, Core Animation among them, is [a
design document](../prd-html-animations.md).

**On macOS an animation a layer can carry runs in the render server.**
react-x11's surface presenter asks a drawn element for the parts of its
drawing it may lift onto layers of their own (react-x11's `sprites()`,
sidorares/react-x11#819, with `@windowkit/appkit` 0.19), and the document
offers each element whose animation is one a browser would hand its
compositor:

- its animations and its transitions under way set only `opacity`,
  `transform`, `translate`, `rotate` and `scale`, no two of them the
  opacity or the transform, and each animation plays and is past its
  delay — a transition goes over in its delay as well, its layer holding
  where it starts, as the transition does — so a fade and a turn on one
  element go over as two animations on its layer, each with its own
  timing. An element and its pseudo-elements each go on a layer of their
  own, a `::before`'s or an `::after`'s inside its element's where both
  animate: a button that pulses with a spinner drawn by its `::before` is
  two layers;
- it is a box of its own — an element's, or its `::before`'s or
  `::after`'s, as a spinner drawn by one is, but not an inline split
  across lines — and is not masked, cut by a `clip-path` or drawn against
  the viewport, and holds nothing fixed to it unless it is fixed itself.
  One out of the plane — by its list, `translate`'s or `scale`'s depth, or
  `rotate` about an axis in the page — goes over with its whole 4×4 (see
  below);
- nothing it is inside fades, turns, masks, is cut by a `clip-path`, or
  runs an animation of its own — but for an element that goes on a layer
  itself: an element animating inside it goes on a layer inside that
  one's, fading, turning and cut with it, so a spinner in a card that
  pulses is two layers and no frame of the document's. Then only the boxes
  between the two are asked about, and the inner one is kept to everywhere
  the outer one's layer was asked about. A box that clips it — an
  `overflow` other than `visible`, a `clip` — cuts its layer to the same
  rectangle, so a carousel's slide or a marquee goes on a layer cut where
  the document cuts it; one with rounded corners cuts nothing so long as
  the element keeps clear of them while it runs, and where it does not,
  cuts the layer with its corners, as a shimmer in a card is: where they
  are one circle's, the same radius at all four, and no other box that
  clips cuts it again. An ellipse, corners of different sizes and two
  rounded boxes keep the element in the document;
- and nothing the document paints after it falls anywhere it can be while
  it runs: a box positioned after it or with a higher `z-index`, the
  outline of the stacking context it is in. What is painted before it is
  under its layer as it is under it. An element offered with it and
  painted after it is no such thing, since its layer stands over this
  one's: the rows of a list that slide in one after another, each into
  the row before it, all go on layers, listed in the order the document
  paints them, and the presenter takes a row off its layer in the frame it
  gives back a later one over it (react-x11 2.36.0).

So a toast over the page, fixed or not, a panel fading in over text, a block
that slides up over the paragraph after it, a spinner and a card turning pass,
and a badge painted over a card it does not belong to leaves the card to the
document.
What is painted after it is asked about only where the element shows, inside
what clips it.
The order is the one the document paints in: an element its animation makes a
stacking context is painted with the positioned boxes, after the flow it is in
(see `z-index`).
A box fixed to the viewport is asked about every frame, since a scroll moves
it over the document: while it is anywhere the element can be, the element is
drawn in the document, over it or under it as their order has it.
An element fixed to the viewport itself — a toast, a banner, a modal that
fades in — or inside one goes on a layer that stays where the viewport is
while the pane scrolls the document under it; what the document paints after
it is asked about over the whole document, where a scroll can take it, and
what is fixed after it where it is.
Where the element is not one of its stacking context's layers — one with a
negative `z-index`, or in an inline box that is a stacking context — no ink
but its own and its ancestors' may be within its reach, painted before it or
after.
The frames go over as the document runs them: the element's style is sampled
through a cycle of its animation — two iterations where it alternates, a
transition from its start to its end — at a display's rate, so every easing,
`steps()` among them, a frame made of the element's own value, a whole turn
and a mixed transform list come out as `<Html>` draws them, and the render
server plays straight lines between.
At rest the layer shows what the animation leaves: the frame it ends on where
it fills forwards, the element's own style where it does not, and a
transition's end.

A lifted element is a hole in the document's paint, and its animation is no
frame of the document's: a fading panel and a turning card cost no frame and
no paint between them where the clock painted each sixty times a second.
The presenter decides again every frame, and an element it gives back —
something now drawn over it, a scroll that takes it under a clip — is restyled
at once to where its animation has got to, drawn, and run on the document's
clock from there.
One the render server runs to its end is given back to be drawn as it ended.
A point is hit against a lifted element where its animation has it at that
moment: one that moves is restyled to then before the hit is worked out, which
repaints nothing, since its pixels are its layer's.
A hover that draws a lifted element otherwise — a colour, a border — paints
its layer again in the next frame, and one that turns a lifted transition back
hands its layer a new animation, from where the transition had come to.
Everywhere else — X11, Wayland, Windows, a macOS window drawn without layer
promotion — nothing asks, and every animation runs on the document's clock as
above.

A box turned out of the plane goes on a layer too, its matrix the whole 4×4 of
each frame seen in the perspective the document sees it in, as a `matrix3d()`
(react-x11 2.39.0): a card that flips, a panel that tilts back on a hover.
And one whose own animation is not under way goes on a layer still, where a
perspective shows it, as a part with no animation: the document draws such a
box a tile at a time through its perspective at every paint that reaches it,
and the render server draws the layer through the whole matrix on the GPU — as
a browser gives every box with a 3D transform a layer of its own.
One a scroll or a view drives goes on a layer the same way: the document
restyles it at each scroll, and the layer takes the matrix of that restyle,
its raster kept while all that changed is the transform or the opacity. One
whose animation sets what a layer cannot carry paints the layer again at each
frame, rather than tiling the projection.
Zen Garden 219 tilts its sidebar `rotateY(40deg)` in a `perspective: 1000px`,
and the marquees inside it repaint it at every frame.
Not where a corner of the box goes behind the viewer, at rest or on the way,
which only the document cuts where the plane meets the viewer's; not under
`backface-visibility: hidden` where a frame shows its back; not a box drawn
through a matrix of the plane — in no perspective, or turned in none — which
costs the document no more than any other; and not one inside another element
on a layer, whose plane it would be seen in, where it is drawn in that layer's
raster.
Nor a box that holds a 3D rendering context or is sorted in one: a layer is a
flat picture of the box, turned whole, which neither sorts what it holds by
depth nor hides a back its turn shows, and a card flipped on one showed its
front mirrored.
An element animating inside a still one goes in its layer, as in any other's.
What the document paints over a box out of the plane goes on a layer of its
own too, with no animation, so that both can — as a browser gives an
overlapping box a layer — where all of it can, up to four such boxes and none
larger than what shows the document: Zen Garden 219's preamble hangs over a
corner of its tilted sidebar.
A layer's raster is painted again only where what it holds changed: a frame of
an animation that builds the document again for a box laid out apart — 219's
marquees, moved by `text-indent` — paints again the layer that box is in, and
no other.

A box whose outer `box-shadow` is in transition, beside what no layer carries
— a colour, a border — puts its shadows alone on a layer, as a part that is
its shadows (react-x11's `Sprite.shadows`), while the box stays the
document's: the render server draws and blurs them on the GPU, their blur,
colour and offset sampled at every frame of the transition as a transform's
are, and they turn with the box's transform.
The document leaves the box's outer shadows out of its paint, and a frame of
the box repaints its border box rather than everywhere its shadows reach: a
card on the Zen Garden's all-designs page brings in a glow of 200, 100 and 6px
as it is hovered, and on macOS at 2x a frame of it took 22 ms of which most
was the glow, blurred a pixel at a time over everything under it, and takes 4
once its shadows are on a layer.
Only where that is all the box draws past its border box — it clips what it
holds, or holds nothing that reaches out, and has no outline — under which no
outer shadow is drawn and the layer shows the document; where its corners are
one circle each and its spreads do not change; where it does not fade; and
where nothing the document paints after it reaches its shadows.
The last is what keeps the first half of the card's hover the document's: its
`z-index` runs from 1 to 2 as a whole number, and until it is 2 the cards
after it are painted over its glow.

**Containment:**

- `contain` — `size`
- `inline-size`
- `layout`
- `paint`
- `style`
- `strict` and `content` for them — and `contain-intrinsic-size` (CSS
  Containment 2).

A box with size containment is laid out as though it held nothing, as large as
`contain-intrinsic-size` says or no larger than its padding and border, and an
image as though it had no size or ratio of its own; `inline-size` does that
across alone.
`contain-intrinsic-inline-size` and `-block-size` are the width and the height
by the box's writing mode, and a contained box in a vertical one is as wide as
its intrinsic width says, where its width is its block size.
Inline-size containment holds such a box down the page, where its lines run:
it is as tall as `contain-intrinsic-inline-size` says, or as its edges alone.
`auto` before a length or `none` is the box's last remembered size that way,
where it has one, while `content-visibility` skips the box's contents (CSS
Sizing 4, 5.4): the content box its element last came to with its contents laid
out, taken at the rendering update's resize step, as an inline and a block size,
each only where `auto` is said that way.
Under `contain: size` alone the length stands, and the size is still taken.
It is kept through a `display: none` and a change of display type, and is
forgotten at the next step once the element leaves its document or keeps a box
with no `auto`, and at once where a layout reads it for a box with none, as
Chromium has it.
A table caption takes every containment, a cell all but size containment, and
the rest of a table's inner parts none.
Layout and paint containment make the box a formatting context, a stacking
context and the containing block of every absolute and fixed box in it, and
layout containment keeps its baseline in, and what overflows it out of every
scrollable overflow around it; paint containment clips what the box holds to
its padding box, as `overflow: clip` does.
Style containment keeps what the box's subtree does to counters and quotes in
it: a counter made outside it is not counted on inside, and the quotes are as
deep after it as before it.
Any containment on `<html>` or `<body>` keeps the body's background and
`overflow` its own rather than the canvas's and the viewport's.
`content-visibility: auto` is layout, paint and style containment, and
`hidden` all four, with nothing made of what the box holds — nothing drawn or
laid out, no text to select, nothing to press or focus and no widget — where
size containment applies to it, as it does not to an inline box (CSS
Containment 2, 4.1).
`hidden="until-found"` is `content-visibility: hidden`, as HTML's rendering
section has it, and not `display: none`: a menu that keeps the panels it has
not opened so, under a `display: block` of its own, draws the box each has and
nothing in it.
An image's `width` and `height` attributes give it the ratio they make as
well, as HTML maps them.

**Ratios:** `aspect-ratio` makes an `auto` height of the width, of the box
`box-sizing` names — Tailwind's `aspect-video` and `aspect-square` — and that
height is one a percentage inside resolves against.
A box grows past it to hold its content, as CSS Sizing 4 has it, unless it
clips or has a `min-height` of its own — `min-content` and `fit-content` among
them, which under a ratio are the height it makes of the width and not the
content's; a replaced element takes it over its own ratio, or, written
`auto 16 / 9`, only where it has none — then of its content box, as its own
ratio is, and of the box `box-sizing` names otherwise.
The ratio runs the other way too: a box with a height and an `auto` width, or
one of its content's, is as wide as the height makes it, and a least or
greatest height is a least or greatest width through it.
A ratio a replaced element takes over its own makes its natural height of its
natural width, so a 40 by 10 canvas at `aspect-ratio: 1` is 40 by 40.

**SVG:** an inline `<svg>`, an SVG image and an SVG background are drawn by
ntk's `SvgView`, which core's own `<svg>` element draws with, so they draw its
subset: shapes and paths, groups, `<use>`, gradients, text with its
`<tspan>`s, masks and clip paths, with presentation attributes and `style`
attributes — not filters.
An element a `<filter>` reaches is drawn through it by the document, in an
inline drawing and in an SVG image alike, and a filter primitive's
`flood-color`, `flood-opacity` and `lighting-color` are what the drawing's
rules give it as well as its attributes: an image's sheet that tones its drop
shadow down with `.shadow { flood-opacity: 0.07 }` draws it so.
An inline drawing's `<image>`, which `SvgView` draws nothing of, is drawn by
the document: the picture its `href` or `xlink:href` names, asked for as an
`<img>`'s is, fitted by its `preserveAspectRatio`, with an `auto` width or
height the picture's own, and its `load` or `error` told at the element, in
the document or out of it.
An SVG image's own `<image>`s are drawn too, of a `data:` URL alone, as an
image's document loads nothing else in any engine: each asked of the host as
an image, decoded with the image, an SVG among them with its own `<image>`s
in turn, eight deep, and the image is in once they are.
An inline drawing's text is set in its box's font where it names none, as a
browser sets it, so a family it gives as `var(--font-sans)`, which only the
page could answer, is the page's.
A mask in a drawing is drawn on the surfaces the document's own masks are,
which is what lets it mask on macOS, where the context has no surface of ntk's
to make.
A drawing with text in it that a `transform` turns is drawn on a surface on
X11, as a box with text is, since ntk sets glyphs level.
Spans and masks are `SvgView`'s: an ntk from before them
([sidorares/ntk#523](https://github.com/sidorares/ntk/pull/523)) draws a
text's spans as one string and a masked element unmasked.
So are clip paths, and one from before them
([sidorares/ntk#529](https://github.com/sidorares/ntk/pull/529)) draws a
clipped element whole: an Illustrator drawing cuts its shapes to a `<use>` of
a circle, and CSS Zen Garden 215's arm reached out of its circle.

An inline `<svg>`'s `fill` and `stroke` are the document's: properties a style
sheet's rule sets on the element over its attributes, which inherit into it,
and from it to the shapes it draws.
So is an outermost `<svg>`'s `transform` attribute: the `transform` of its CSS
box, under every rule, read in SVG's grammar, and not applied again inside the
drawing.
That is how an icon set paints its icons, `.icon { fill: currentColor }`.
The rest of a stroke and a fill inherit into it from the document around it as
well — `stroke-width`, `stroke-dasharray` and `stroke-dashoffset`, worked out
to pixels where they hold math or a relative unit, `stroke-linecap`,
`stroke-linejoin`, `stroke-miterlimit`, the two opacities and `fill-rule` —
under the drawing's own attributes, which are its own.
A rule may name an element inside the drawing as well —
`.logo path { fill: #fff }`, `a:hover svg path { fill: red }` — and sets its
`fill`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`,
`stroke-miterlimit`, `stroke-dasharray`, `stroke-dashoffset`, `fill-rule`,
`fill-opacity`, `stroke-opacity`, `opacity`, `color`, `display`, `visibility`,
`clip-path` — a `url()` naming a `<clipPath>` — and `clip-rule`, a text's
`font`, `font-family`, `font-size`, `font-style` and `font-weight` —
`text { font: 10px/1 Ahem }` — and a gradient stop's `stop-color` and
`stop-opacity`: over the element's presentation attributes and under its
`style` attribute, as the cascade orders them, `!important` and `var()`
included.
A `<style>` inside the `<svg>` is one of the document's style sheets, which is
where a drawing exported from an editor keeps its colours —
`.st0 { fill: #fff }` for `<path class="st0">`.
A `<link>` or a `<base>` written there is neither a sheet nor the document's
base, and asks `onResource` for nothing, as neither an `<object>`, an
`<input type="image">` nor a `<video>`'s poster does, and a `<title>` there is
not the document's: HTML's parser makes an SVG element of each, and a MathML
one under `<math>`, which it stays wherever a script moves or copies it.
So a form owns no `<input>` there, and no window has an `<object>` there by
its `name`.
One in a `<foreignObject>`, in an SVG `<title>` or `<desc>`, or in MathML's
`<mi>` and its kin is HTML's, and one a script or an application makes with
`createElement` is what it would be anywhere, as in all three engines.
A `<style>` in a drawing is a sheet and a `<script>` runs, since SVG has both,
and in a `<math>` neither is.
An `<svg>` in a `<math>` is MathML's and all it holds with it, unless an
`<annotation-xml>` holds it, and a `<math>` in an `<svg>` is SVG's.
A tag of HTML's own in a drawing, a `<div>` or a `<p>`, ends the drawing
there, and it and what comes after it stand after the drawing.
Those properties are the ones read, on the `<svg>` itself too
(`.icon { stroke-width: 1.5 }`), with a rule's `transform`, `transform-origin`
and `transform-box` on an element inside it, and its CSS animations.
A `transform` attribute turns about the element's `transform-origin`, the
attribute's or a rule's, in its `transform-box`, and is read in SVG's own
grammar: one with a unit in it, or a `rotate()` of two numbers, moves nothing,
as in all three browsers.
A `clip-path` of a basic shape on such an element, from a rule, its `style` or
the attribute, cuts it to the shape laid down in its reference box: its stroke
box unless it names `fill-box` or `view-box`.
In the attribute a bare number is a length in user units, as in a presentation
attribute in all three browsers: `clip-path="inset(0 50 0 0)"` cuts 50 pixels,
and so does the attribute on an `<svg>` the document lays out, whose
`font-size`, `letter-spacing` and `word-spacing` attributes read the same way.
Its `translate`, `rotate` and `scale` go before its `transform`, a `view-box`
is the nearest `<svg>` it is in, and a `stroke-box` is its fill's box grown by
half its stroke's width.
Not yet: `vector-effect: non-scaling-stroke`, which no drawing here draws.
An animation in a drawing runs on a clock of the drawing's elements, from the
paint that first asks for it, and sets the shape properties above and the
transform: `.play .fx { animation: rise .5s forwards }` fades a group in and
holds it there, as a scroll-driven explainer builds a diagram up a group at a
time.
A number and a colour go between their frames, anything else from one to the
other half way, and a transform is interpolated as a list and drawn as one
matrix about its origin, `fill-box`'s from the element's own box.
`animate={false}` draws each at its start, as it does the document's.
Not yet: transitions on a drawing's elements, which change at once, and an
animation of a `<use>`'s copy, which is drawn as it starts.
A length in the drawing's geometry is worked out as CSS has it, where ntk's
`SvgView` would read it as the number before its unit: `x2="2.5em"` is of the
element's font size, `5rem` of the root element's, `1vw` of the viewport and
`1in` 96 user units, a math function of any of them too, and a `font-size` in
`rem` or `vw` likewise.
A dash pattern, from an attribute or a rule, is lengths in user units, and a
percentage of the viewport's diagonal is none.
What is in a drawing has no box, so the pointer is over the drawing and never
over a shape: `a:hover svg path` follows it, and `path:hover` matches nothing.

A presentation attribute of those properties is a declaration as well, and its
value is CSS: `fill="var(--color-primary)"` is the custom property it names,
as Chrome, Firefox and WebKit read it, whether or not any rule reaches the
drawing.
It is under every rule and the `style` attribute; a `var()` that names
nothing, with no fallback, or that comes to something the property does not
take, leaves the property as though `unset`, so a `fill` is inherited.
The custom properties are the drawing's, and those a `style` inside it sets on
the way down — `<g style="--c: red">` — but not those a rule sets on an
element inside it; what a `<use>` draws has the drawing's.
A decoration drawn in the page's own colours, a callout's corner in
`var(--color-page-background)` or a cloud in its palette's, is drawn in them,
and an SVG image's attributes are read the same way, with the custom
properties its own `style`s set.

An SVG _image_ — an `<img>`'s, a background's, a list marker's, a `content`
image's — is a document of its own, and its `<style>` elements are its style
sheets, and the only ones.
They give its elements those properties as the document's give an inline
drawing's, and its root its `fill`, `stroke` and `color` as well, since it has
no box to have them from; `:root` there is its `<svg>`.
No rule of the page's reaches into it, and neither does the page's `color`, so
its `currentColor` is its own — black, unless its sheets say otherwise.
A sheet in a CDATA section is read, one with a `media` query is under it, and
one whose `type` is not `text/css` is none, as a browser has them.
`prefers-color-scheme` inside an image answers the colour scheme of the
element that embeds it — its `color-scheme`, or else the palette's — as Chrome
answers it, and a width query or a `vw` in one is of the rectangle it is drawn
in.
The element its URL names by a fragment is its `:target`: `sprite.svg#check`
shows the icon a sheet hides the others of with
`g:not(:target) { display: none }`.

What a `<use>` draws is a copy in a tree of its own, as SVG 2 has it and
Chrome draws it.
A rule is matched against the element the `<use>` names with nothing above
that element and nothing beside it, so for an icon from a sprite
`symbol .line` and `#icon .line` reach its line, and `.sprite .line`,
`svg .line`, `use .line` and `a:hover .line` do not.
What the copy inherits is the `<use>`'s: its `fill` and `stroke`, the `color`
a `currentColor` is, its custom properties — and so what a hover changes of
it, `a:hover use { fill: red }` or a link's `color`.
A copy of one of the drawing's own elements is styled the same way, and so may
be drawn otherwise than the element where it stands.
A symbol a rule gives `display: none` is still found by a `<use>`, which draws
nothing of it, as Chrome has it.
A `<use>` in a `<clipPath>` cuts as the shape it names, from this drawing or
another on the page, and is drawn from no copy: a clipPath takes nothing from
a group, which is what a copy is.

`context-fill` and `context-stroke` are the paint of an element's context
element (SVG 2, 13.3), as an attribute, in a `style` or from a rule: a
marker's content paints with the fill and the stroke of the shape that draws
the marker, and what a `<use>` draws with the `<use>`'s.
A diagram's arrowhead in its line's colour is `<path fill="context-stroke"/>`
in the marker, or `marker path { fill: context-stroke }`.
A gradient handed on is the shape's, laid against its box and in its user
space however the marker turns and scales, so a marker's rect inside a shape
in a gradient is a part of that gradient.
A `currentColor` handed on is the colour of what paints with it, as Chrome and
Safari have it and Firefox does not.
A pattern is not handed on yet, and paints nothing.
With no marker or `<use>` to be drawn for, they paint nothing, and the rest of
the drawing is drawn.
A `<use>` the drawing is drawn from a copy of, a sprite's or a symbol's with a
`viewBox`, stays a `<use>` where what it draws paints so, since a group is no
context.
Reading them is `SvgView`'s: an ntk whose `SvgView` does not hands the keyword
to the context as a colour, which ntk's context throws on, and the drawing is
left undrawn, as one it cannot read is.

An SVG root's `width` and `height` are CSS lengths, a percentage one too; its
intrinsic size is what of them is absolute, and its ratio comes from them or
from its `viewBox`, which is fitted to its box as `preserveAspectRatio` says.
An SVG image with no `viewBox` is laid out at its own size and stretched to
its box, along each axis it has a size on, as a raster image is and as Chrome
draws one.
An ellipse's `rx` or `ry` that is `auto`, missing or negative is its other
radius, and so is a rectangle's (SVG 2, 10.3 and 10.4), and a geometry property
in an element's `style`, `style="rx: 40px"`, is drawn over its attribute and a
rule's.
A shape's `pathLength` scales its `stroke-dasharray` and
`stroke-dashoffset`, in an attribute or a rule, by its outline's length over
it, and a `pathLength` of 0 draws the stroke whole (SVG 2, 9.4.3).
A `fill` or a `stroke` whose `url()` names no paint server is its fallback,
`url(#x) green`, or `none` where it has none (SVG 2, 13.2), and a `url()`'s
fragment is percent-decoded before the element it names is looked up.
A percentage in its geometry is of its viewport, and so is one in a math
function there — `width="calc(100% - 1px)"`, `min()`, `max()` and `clamp()` of
a percentage and absolute lengths, as a geometry property's
`<length-percentage>` is read — and `currentColor` is the `color` the element
inherits.
A percentage in `stroke-width`, `stroke-dasharray` and `stroke-dashoffset`, in
an attribute or a rule, is of the viewport's normalized diagonal (SVG 2,
13.5.6), and is worked out again as a `viewBox` changes.
An inline drawing's `<use>` refers to an element anywhere in the document, so
an icon drawn from a sprite — a `<symbol>` in a hidden `<svg>` at the top of
the page — is drawn, in the colour of where it is used; a symbol's `viewBox`
is fitted to the viewport the `<use>` gives it, its `width` and `height`, or
all of the drawing, and what is in it inherits the symbol's own paint,
`<symbol fill="…">`.
A symbol's own `width` and `height` size its viewport where the `<use>` gives
none, which is 100% of the viewport the `<use>` is in where neither does, and
an `<svg>` a `<use>` draws takes the `<use>`'s `width` and `height` over its
own (SVG 2, 5.6.3).
A percentage in a symbol, an `<svg>` or a nested `<svg>` is of the viewport it
is drawn in, never of the outermost one.
The sprite may come after the icons, at the end of the body, and in a document
that is still arriving (`partial`) an icon is drawn again as more of its
symbol arrives, as a drawing is as more of itself does.
What the element itself refers to from outside its symbol, a gradient by
`url()`, is not followed.
A `<use>` of another document's element, `<use href="/icons.svg#arrow">`, is
drawn once that document is in: a paint asks for it through `onResource` as
an image, and its arrival draws the icon, what the symbol names by a `url()`
found in the sprite (SVG 2, 5.6).
Only a document of the page's origin, by every address its way went through,
or one CORS let through, is drawn from: another origin's sprite names
nothing, as an id the page does not have names nothing, and a redirect from
the page's origin to another counts as another origin's.
The document's rules do not reach what such a `<use>` copies.
A `fill`, a `stroke`, a `clip-path`, a `filter`, a `marker` and a `mask` that
name another document's element, `fill="url(/paints.svg#g)"`, are drawn the
same way, from an attribute, a `style` or a rule, and a rule's ask is
referred by its sheet (CSS Masking 1, 5.1).
Only a document of the page's origin, by every address its way went through,
or one CORS let through, is drawn from: another origin's names nothing, as an
id the page does not have names nothing, and a redirect from the page's
origin to another counts as another origin's.
A marker is read from an attribute or a `style` alone: no rule gives a
drawing's element a marker.
An image a rule masks a drawing's element by is asked for as the drawing is
painted, whatever the element draws.
Both are asked for by the paint, so a drawing nothing has painted yet, below
the fold, has asked for neither, where a browser fetches what a style names.
An SVG image's root `background-color`, in its `style`, covers the whole
image, as a browser paints it over the canvas.
An SVG image's fragment that is an `svgView()`, or the id of a `<view>`, puts
that view's `viewBox`, `preserveAspectRatio` and `transform()` in place of the
root's, and the image's natural ratio is the view's (SVG 2, 16.1.3); a
`viewBox` that is no view keeps the root's, and one of no width or height
draws nothing.
A spatial media fragment, `#xywh=x,y,w,h` in whole pixels or
`#xywh=percent:…`, cuts the image to that region of its natural size, or of
its `viewBox` or 300 by 150 where it has none, and the region is its natural
size; the last of several `&`-separated wins, one past the image's edge is
cut to it, and a fragment with an `svgView()` in it is neither (Media
Fragments URI 1.0, 4.2.2).
XHTML's `<svg:svg>`, under a prefix declared for the SVG namespace, is the
same element.
A drawing `SvgView` cannot read — a colour it does not know, such as a root's
own `color: currentColor`, or a `var()` in an attribute of a property not
among those above — is left undrawn, an empty box, and the rest of the
document is drawn.

The HTML a `<foreignObject>` in an inline `<svg>` holds is drawn, which is how
Mermaid sets the labels of its flowcharts and draw.io the text of its shapes.
It is laid out as a document of its own, the object its initial containing
block: as wide and as tall as the object's `width` and `height` — user units,
which are CSS pixels of what it holds, and 0 where they are missing or `auto`,
which draws nothing — at its `x` and `y`.
It is styled by the document's style sheets, a `<style>` inside the drawing
among them, and inherits through the drawing's elements around it, so
`.label { color: #333 }` on a group reaches a label's text.
It is painted where the drawing reaches the object in its order, over what the
drawing drew before it and under what it draws after, through the drawing's
`viewBox` and every `transform` around it, at the opacity of the groups around
it, and cut to the `clip-path` on it or on a group around it — one in
`objectBoundingBox` units is of the object's rectangle — and to the object
itself, as SVG's UA sheet has `overflow: hidden` on one: an `overflow` of
`visible`, in a rule or in its presentation attribute, lets what it holds
spill out of it, as far as the drawing's own box.
On X11, whose glyphs are set as they were shaped, an object the drawing
scales, turns or skews is drawn on a surface as it was laid out and the
surface through the matrix, as a box with a `transform` is: a `viewBox` that
enlarges a drawing enlarges a picture of its labels.
Under a `<switch>`, an object, or a group around it, that asks for SVG 1.1's
`Extensibility` in `requiredFeatures` is drawn, and the fallback after it is
not, as a browser draws draw.io's exports.

The drawing hands each object over through ntk's `SvgView`, whose hook for it
is new in [sidorares/ntk#549](https://github.com/sidorares/ntk/pull/549): an
ntk from before it draws nothing of an object, as before, and nothing is built
or laid out for one; a `<switch>` then draws its fallback, the `<text>`
draw.io writes after each object.

What an object holds draws, and does nothing else yet: it takes no press, no
focus and no part in the document's text — the pointer is over the drawing, a
link in it is not followed, a selection does not reach it and `textContent()`
leaves it out — and a form control in it gets no widget.
A change in it, or in the drawing it is in, builds the document's boxes again,
where most changes are taken in place.

**Backgrounds:**

- `background-color`
- `background-image` — through `onResource`, like an `<img>`, and an
  `image-set()` as the one option it chooses ([Image sets](#image-sets))
- `src("a.png")` and `image("a.png")` as the url they name, or an `image(red)`
  as the colour all over, and a `filter()` of a gradient through colour
  functions alone as that gradient with each stop's colour filtered, and a
  `filter()` of an image as its pixels put through the list — colour
  functions, blurs and drop shadows in the order written — at the size it is
  drawn, so a shadow's offset is the page's pixels and not the image's (a
  gradient with a blur or a shadow in it is not drawn, and the declaration
  goes; a border image or a `content` of one draws nothing); a string alone is
  no image — with `background-repeat`
- `space` and `round` among it and each axis its own
- `background-position`, placed in the box `background-origin` names — the
  padding box unless it says otherwise — and painted, and repeated, across the
  box `background-clip` names, the border box unless it says otherwise, with
  that box's rounded corners; or placed against the viewport with
  `background-attachment: fixed`.

An image with no size of its own, an SVG's, is sized in that area as CSS
Images says, and `background-size` sizes any image: `cover`, `contain`, or a
width and a height, either `auto` and taken from the image's ratio.
A tile's edges are snapped to the pixels they fall nearest from where it is
placed, as its box's are, so a tile placed at a fraction of a pixel, under
`zoom` say, ends where the box does.
A raster tile under a device pixel along an axis it repeats on is a pixel,
as browsers draw it, so `background-size: 0.2px` fills its box.
Not yet: an SVG's tile, which is drawn once where it would be too many tiles.
A background has any number of layers, each with its own image, repeat, size,
position, attachment, origin and clip, painted bottom first over the colour,
which is clipped with the bottom layer.
A padding or a content box's corner is the border's radius less what is
between (CSS Backgrounds 3, 5.2), which can be wider than the box where the
corner beside it has none, and a layer clipped to it is cut to the box and
inside the curve.
`background-clip: text` paints the background through the element's text
instead of behind its box — Tailwind's `bg-clip-text text-transparent`
headline, with `-webkit-text-fill-color` read as the glyphs' own fill — as the
text laid out again with no ink of its own and filled with the gradient, which
both text engines do natively; an elliptical gradient fills it as a picture of
itself, drawn once.
A background with an image among its layers fills it as a picture of all of
them, colour, images and gradients painted on a surface as the box's own
background would be, its blending included.
The `background` shorthand takes `text` as a clip too, beside `border-area`
or not, and the one box beside it is the origin alone; `getComputedStyle`
reads the first layer's as `text` or `border-area text`, and the rest of the
list after it.
Not yet: a layer whose own `background-clip` is `text` when another's is not,
which is painted through the text with the rest: only the first layer's
`text` is kept.
The text is the element's and its descendants' in flow and floating, a
heading's inside a `<div>`, an inline-block's or a flex item's, and not an
absolutely positioned descendant's, as CSS Backgrounds 4 has it.
`background-clip: border-area` (CSS Backgrounds 4) paints a layer where the
border paints: its widths and styles and not its colour, so a transparent
border shows the layer through a double border's two lines, a dotted one's
dots or a rounded one's ring, the shapes the border itself is drawn with.
With `text` it paints in both.
A `linear-gradient()` is drawn over the colour as an image the size of the
padding box, or the size `background-size` gives it, repeated like one: by
angle, side or corner, with its stops where they say or spread between their
neighbours, its colours mixed in the space its interpolation method names
(`in oklab`, as Tailwind 4 writes it, or `in hsl longer hue`), in oklab where
a stop is no legacy colour (CSS Color 4's own functions, a relative colour, a
component left `none`), and in sRGB otherwise (CSS Images 4, 3.5.2).
A transition mixed in another space, or eased by a hint between two stops, is
drawn as many straight runs between colours worked out in that space; one stop
fills the box with its colour.
A transition is mixed from its stops' colours as written, and each colour it
comes to is gamut mapped into sRGB, as a stop's own colour is (below).
A `radial-gradient()` is drawn the same way (CSS Images 3, 3.2): a circle or
an ellipse, to the nearest or the furthest side or corner of its box or of the
radii it names, centred where `at` puts it, its stops along the ray from the
centre to its edge and past it, and wherever a linear one is: a layer, a mask,
a border image.
A `conic-gradient()`, repeating or not, is drawn the same way (CSS Images 4,
3.3): its stops round the centre `at` puts, clockwise from the angle `from`
gives, worked out a pixel at a time.
Its `from` angle, a stop's angle and a linear gradient's angle may each be a
math function, `calc(45deg * 2)`, and one that comes to infinity is the
largest angle there is (CSS Values 4, 10.9).
A gradient reads back as Chromium writes one, in `el.style` and in
`getComputedStyle` alike: its colour interpolation method after its direction,
shape or centre, and left out where it is the stops' own, `to bottom`,
`ellipse`, `farthest-corner` and a centre `at center` left out, a position's
sides across then down, and a stop's colour before its positions.
`el.style` keeps a stop's colour in its canonical form, an `hwb()` and a hex
as an `rgb()`, and `getComputedStyle` has a centre as a percentage or a length
on each axis, every length in pixels and a conic stop's angle in degrees.
A math function there reads as what it computes to: a direction or a conic
stop's angle in degrees, and a sum of percentages alone a percentage, so
`calc(0%)` is `0%` and not `0px`.
A math function a stop is positioned by is of the stop's type, a length or a
percentage, or in a conic gradient an angle or a percentage, or the
declaration goes, as does a gradient whose one stop is no colour,
`linear-gradient(top)`.
One with no width or no height is its last colour, as Chrome draws it, and one
whose circle or centre is further off than a context carries is drawn as the
part of it the box sees.
**Radial gradients are drawn on X11, Wayland and macOS**, whose contexts have
them — macOS since react-x11's context fills one through @windowkit/appkit's
`ctxFillRadialGradient`; react-x11's Windows context paints one flat, in a
single colour, so there it is drawn as nothing, over the colour, and an older
core's macOS one does the same, found by its `createRadialGradient` taking no
circles.
A gradient's colours are interpolated premultiplied, as CSS has it, where a
context interpolates them straight, as canvas specifies and CoreGraphics does:
a stop with no alpha takes the colour of each stop beside it, and two partly
transparent stops of other alphas are cut into steps — a colour fading to
`transparent` fades out, not through grey.
`repeating-linear-gradient()` and `repeating-radial-gradient()` lay their
stops down again from the first to the last, both ways along a linear one's
line and out to the farthest corner of the box from a radial one's centre (CSS
Images 3, 3.4); one whose period is too fine to show across its box — more
than 512 periods — is drawn as its average colour, as CSS lets one be, and one
whose first and last stops meet, a repeating conic one among them, as its last
colour.
The prefixed spellings of all of them are drawn as nothing everywhere.
The root's background covers the whole canvas, as CSS 2.1 has it: `<html>`'s,
or `<body>`'s where `<html>` has none, over the body's margin and down the
whole element when an application grows it past the document — so an email's
`<body bgcolor>` colours the message rather than a box inside it.
Its image is sized by the root element and repeated over the rest, so a
gradient on a page shorter than the window repeats below it, in the stripes a
browser shows.

A large linear gradient that runs straight down or straight across is shaded
once a strip and copied: its colours do not change along the other axis, so a
strip 64 pixels wide is shaded on a surface and copied along it a whole pixel
at a time, where nothing is drawn through a transform.
A gradient is shaded a pixel at a time, some 3.6 ns a pixel on macOS at 2x,
and copied a tenth of that: a body's `linear-gradient(to bottom, …)` was 6 ms
of a frame that repainted most of a window, and is 1.7.
Where it is opaque the pixels are the ones it is shaded in; a translucent one
is held in a strip rounded to a level before it is laid over what is under it,
and may come out a level apart.
A small one, a tile of one and one at a slant are shaded where they are.

A large radial gradient whose colours change slowly — no two stops of other
colours fewer than 24 of its pixels apart, sampled every 4 to 16 — is drawn on
the native contexts from a raster of its tile made that much smaller and kept,
by its value and its tile's size and not where the tile is, so a layer an
animation moves draws the raster it has.
And a canvas whose every layer is such a gradient, over a colour, is painted
small on a surface of its own and drawn up once: an image drawn larger is some
2 ns a pixel on macOS, and melbcss.com's liquid glass, six orbs the size of
the window moved by an animation, was 65 ms of every frame of it at 2x shaded
and is 8.
A hard stop is drawn as it is.

**Shadows:** `box-shadow`, outer and inset, with offsets, blur, spread and any
number of them, under the box's background and over it: a card's, Tailwind's
`shadow-*`, and its `ring-*`, which is a shadow that only spreads and draws a
border without taking room.
A block of no width or no height still casts the outer shadow its spread
makes, as a rule drawn with one does.
A spread rounds a corner out by less than itself where the radius is small
beside it and the box is not already round, as browsers do, so a ring keeps a
card's corners nearly square and a circle's round.
An outer shadow is not drawn under its box, which a box's own opaque colour
usually sees to, and where it does not — a box with no opaque colour, or a
`<body>` whose background is the canvas's and no paint of its own — a hard one
with square corners is drawn as the bands of it beside the box and any other
is cut out of the box — on X11 a mask the size of the window, which a page
with a shadow under every link paid once a link.
A blurred shadow is the 2d context's own, cast by the box's rounded rect — an
inset one by a rect less that shape, filled evenodd — and react-x11's contexts
draw those from a tile they make once for the corners, the blur and the
colour, and stretch along the straight edges, on X11, macOS and Windows alike.
So thirty cards with one shadow blur it once, and a strip a scroll exposes
across a shadow a hundred pixels wide draws a strip of it, where a surface
kept for the part of the shadow a paint reached was made again for every
strip, which at 2x was most of each frame on a page with one in view.

**Border images:** `border-image` and its longhands, over an image, an SVG
drawing or a gradient: the image cut into nine by its slices and drawn over
the border, and past it by the outset, in place of the border's style — the
corners scaled into theirs, the edges along their sides stretched, repeated
from the middle, rounded to whole tiles or spaced, and the middle for `fill`.
A width or an outset may be a math function, a multiple or a length, and what
it comes to below nought is nought, where a value written below nought is
none; a width may be a length beside a percentage, held to nought where it is
drawn.
No outset is the number `0`, so a transition from it to a multiple runs and
`0px` reads as itself.
Where the image is not there yet, the border is drawn as its style says.
A piece is scaled from a copy of its own, so no colour of the image next to it
bleeds into its edge.
`getComputedStyle` reads `border-image-source` as `background-image` reads an
image, a gradient's colours as computed colours, from its text as written
beside the image (`BorderImage.sourceText`), which goes with the image when
it goes over in a transition.

**Masks:**

- `mask-image` and the longhands that place it — `mask-repeat`
- `mask-position`
- `mask-size`
- `mask-origin`
- `mask-clip` — and the `mask` shorthand, each under its `-webkit-` name too
  (CSS Masking 1).

The element and everything in it are drawn as a group on a surface of their
own and cut by the alpha of its mask layers, which are placed, sized and
repeated as a background's layers are, in its border box unless they say
otherwise, and each composited with the layers below it as its
`mask-composite` says — `add`, `subtract`, `intersect` or `exclude`, in the
shorthand or the longhand, or `-webkit-mask-composite`'s `source-over`,
`source-out`, `source-in` and `xor` for them; the group is then drawn in its
place, cut to the mask painting area.
`exclude` is how a page draws a ring: a layer in its content box over one in
its border box leaves the padding between.
That is how Wikipedia and every design system that draws its icons with CSS
writes an icon: a `background-color` masked by an SVG.
A layer whose image has not arrived is transparent, so an icon is not drawn at
all until its image is, rather than as a solid square.
A mask is an image's alpha: `mask-mode: luminance` is read and not honoured,
and a compositing operator the context has no blend for adds its layer, as all
of them used to.
A `url(#id)` naming an SVG `<mask>` element in the document draws the element
unmasked.
Where the backend has no offscreen surface, the element is drawn unmasked.
A `@supports` test of a mask property answers that it is supported, so the
background image a page keeps under `not` for an engine without masks is not
drawn under the mask, and so does a test of `subgrid` for `grid-template-rows`
or `grid-template-columns`, so the `auto` rows a page keeps under `not` for an
engine without subgrids do not undo its subgrid.
Any other declaration holds where `<Html>` takes it, value and all, and one of
a property no browser has does not; a test of a property a browser has and
`<Html>` draws nothing of is entered, under `not` as without it, since what
else the block holds may be drawn.
What is no condition — `and` beside `or`, a declaration in no brackets — holds
nowhere, and so does one that asks by a function nothing knows, as in a
browser.

**Outlines:** `outline` and its longhands, and `outline-offset`: a border of
the outline's width, style and colour round the border box grown by the
offset, taking no room and drawn over the box's content, with the box's
rounded corners grown along with it — a focus ring, an avatar's ring, and
Tailwind UI's `-outline-offset-1` hairline over an image's edge.
An inline box's is drawn round each of its fragments; `invert` is drawn in the
text's colour.
A negative offset brings the outline in no further than twice its width
across, in each dimension and for each fragment on its own: past that it is
that wide, centred on the box (CSS UI 4, 5.4), so an outline with any offset
is drawn.
`outline-offset` computes as a line width does, its sign kept
(csswg-drafts#12906): under a device pixel is one, and anything more is the
whole device pixels in it, as `outline-width` is.
`auto` is the platform's own ring (CSS UI 4, 5.3), which is the palette's
here: its `focusRing` colour where the outline's is the text's, its
`focusRingWidth` whatever width was given, and its `focusRingOffset` outside
the `outline-offset` — drawn solid, as the window's own widgets draw theirs.
`-webkit-focus-ring-color` is the palette's ring colour, so normalize.css's
`outline: 5px auto -webkit-focus-ring-color` is read rather than dropped.

**HTML's own attributes:**

- the presentational ones mail and generated documents are written in are read
  as the styles they stand for, below every author rule — `bgcolor`
- `background`
- `width` and `height`
- `cellpadding` and `cellspacing`
- `border`
- `valign`, a cell's `nowrap`, a `<br>`'s `clear`, a rule's `color` and `size`
- `<font>`'s
- `<body>`'s `text` and `link`
- `dir`
- `align`.

A table's `align` places the table (`center` gives it auto margins, `left` and
`right` float it); `<center>`, and `align` on a div, a cell, a row or a row
group, align the blocks in them as well as their text, as browsers do with
`text-align: -webkit-center`, which is read too — and a table they hold is
centred, its cells' text left at their start, as a browser resets that
alignment on a table: the body table of a mail stands in the middle of its
`<td align="center">` with its text where the mail wrote it.
A table with auto margins is centred once it has shrunk to its columns, so a
mail's button, a one-cell `<table align="center">`, stands in the middle.
A header cell is centred where its row's `text-align` is the initial value,
and takes its row's otherwise (HTML 15.3.8), so a table set `text-align: left`
has its header row at the left with the rows under it.

**Text:**

- `font` and its longhands (the generic `monospace`, as the whole of a family
  list, at the smaller size a browser sets it at: see [Fonts](#fonts)), the
  families a document brings with `@font-face` ([Fonts](#fonts)), the
  `font-variant` longhands
- `font-kerning` and `font-feature-settings` (the font's own OpenType
  features: small capitals where the font has them, none synthesized; a
  setting may be a math function, rounded to an integer and held at nought)
- `text-shadow` (any number, blurred or hard)
- `line-height`
- `font-variation-settings`, read back as an animation or a transition runs it
- `text-align` (with `justify`: a line but a paragraph's last, or one a forced
  break ends, is widened at its spaces to fill its box — by the text engine
  where it says it takes `justify` (`fonts.justifies`, ntk's and react-x11's
  macOS engine's), which spaces the lines after it breaks them, so a paragraph
  laid out at another width is not shaped again; elsewhere each space is
  spaced through letter spacing, and a paragraph beside a float is spaced a
  line at a time that way on every engine; a line that does not wrap is
  aligned in its box as well, and one too long for it starts at its start edge
  and overflows its end, the left of a right-to-left one, whether it holds
  text or inline-blocks)
- `text-indent` (with `hanging`, which indents every line but those that would
  be, and `each-line`, which indents a line after a forced break or a
  block-level box as the first; CSS Text 3, 7.1; an anonymous flex or grid
  item's first line is indented wherever it stands among the items, where the
  text after a block in a block's flow starts a line of none)
- `text-transform` (a case, `full-width` and `full-size-kana` together in any
  order, and `math-auto`, which sets a text of one letter in its mathematical
  italic; a case is the language's where the element is in Dutch, Turkish,
  Azeri, Lithuanian or Greek, so `ijsland` capitalized in Dutch is `IJsland`
  and Greek capitals lose their tonos)
- `word-space-transform` (a zero width space and a `<wbr>`, which is one, set
  as a space or an ideographic space after the white space collapses and
  before `text-transform`, but for one beside a line feed the text keeps;
  `auto-phrase` finds no phrases, and adds nothing)
- `text-autospace` and `text-autospace-size` (an eighth of an em, or what the
  size says, between an ideograph and a letter or a numeral of another script
  beside it, inside a text and across the inline boxes the two are in, put
  after the character before the boundary in its style, in the ems of its
  `::first-line` where it is on the first line; `normal` and `auto` space
  both, as Chrome does; an atomic between them parts them, and the
  `punctuation` class and `replace` are read and do nothing)
- `text-spacing-trim` (fullwidth punctuation beside another set at half its
  width with the face's `halt`, or `vhal` down a vertical line, as Chrome sets
  it: a closing one before a closing or a middle one, an opening one after an
  opening, a closing or a middle one, across inline boxes; a dot, a colon and
  a quote of the class its language's fonts put it in; nothing trimmed for a
  pair a line breaks between; `space-all` trims nothing, and the trim at a
  line's start and end, `trim-start`, `space-first`, `trim-both` and
  `trim-all`, is not yet laid out)
- `letter-spacing` and `word-spacing` (the first is the text engine's; the
  second is spacing added to each space and no-break space, so only text that
  asks for it is split into more runs), and a space that justification or
  `word-spacing` widens keeps the kerning it makes with the letters beside it,
  since spacing is in addition to kerning, while the text of an element with
  its own `letter-spacing` is shaped apart from its neighbours, as a browser
  shapes it (on ntk's engine; CoreText drops a spaced glyph's pairs)
- `white-space` (including collapsed white space with a line break in it,
  which is a space but where a zero width space is beside it, or the
  characters either side of it are both East Asian full-width, wide or
  half-width and not Hangul, as CSS Text 3, 4.1.2 has it, so a line break in
  the source between two Chinese or Japanese characters is no space between
  them — inside one text, since across two the other side is not known yet;
  `pre` and `pre-wrap`, on an element as well as on its block: a `nowrap`
  element's text stays together, at its hyphens as well as its spaces, and
  `pre`'s spaces take their room at a line's end, where other spaces hang;
  `pre-wrap`'s hang there, past the line and inside their element's
  background, and take room before a forced break where they fit;
  `break-spaces`'s take room at every line's end, and a line may break after
  each of them, inside a run of them and before a word whose space after it
  would not fit, so a right-aligned line comes in by its spaces — in a
  paragraph of text alone, which is laid out a line at a time for it, and as
  `pre-wrap`'s anywhere else, beside an image, an inline box with edges, a
  float, an indent, a clamp or justified text; and tabs go to their stops,
  every `tab-size` spaces; white space alone beside a block, between two or
  after the last, is a line of its own under `pre` and `pre-wrap`, and under
  `pre-line` where it holds a line break, as Chromium, Firefox and WebKit
  make it, and no item of a flex box whatever its `white-space`; a line
  break straight after `<pre>`'s start tag is dropped, as HTML's parser
  drops it) and CSS Text 4's halves of it
- `white-space-collapse` and `text-wrap-mode`
- `text-wrap` (Tailwind 4's `text-nowrap`, and `text-balance`: a heading of up
  to six lines broken at the narrowest width that keeps as many of them, and
  set in its whole width, as Chrome does it, under a clamp the lines the clamp
  keeps, with room for its ellipsis on the last; lines made a piece at a time,
  beside a float, after an indent or in fonts of more than one size, are
  balanced as Blink balances them, each line's room narrowed alike, a float
  keeping the line the unbalanced lines placed it on; and `text-pretty`, a
  paragraph's last word kept off a line of its own where Chrome keeps it off —
  see [the decisions](#the-decisions))
- `line-clamp` (CSS Overflow 4: a line-clamp container shows the first lines
  of its formatting context, counted through the blocks in it, and is as tall
  as they are; what comes after them is invisible and takes no room, and the
  last line ends in an ellipsis where more follows, placed after the words
  that fit beside it, or alone on the line it displaced where none do; the
  ellipsis is an item of its own, rounded up to a 64th of a pixel as the
  line's text is, and words and an ellipsis that fill the line exactly stay on
  it. Tailwind's `line-clamp-2` writes it as `-webkit-line-clamp` on a
  vertical `-webkit-box`, the one place that form clamps, as in a browser, and
  that form's ellipsis cuts inside a word where the line has no room for it,
  as `text-overflow`'s does — as Chrome, Firefox and WebKit cut it, where the
  newer property keeps whole words; `line-clamp: auto` shows as many lines as
  the box's `height` or `max-height` holds, a line counted where the box would
  end were it cut after it: a box around the line ends where its own height
  and limits say, so a line in a box taller than the room is past it, and one
  that overflows a box of no height, or of size containment, is not; a box of
  a formatting context of its own, a `flow-root`, that ends in the room after
  the last line that does is the clamp point, kept with its lines and no
  ellipsis, as any box with no lines that fits after the last line that does
  is, an empty block that clears a float keeping the float; and `max-lines`
  (a count, `auto` or both), `continue` (`normal` by default) and
  `block-ellipsis` (`no-ellipsis`, `ellipsis` or a string, inherited) are
  read, and a computed style reads them back, with `line-clamp` and
  `-webkit-line-clamp` composed from them, a string in `line-clamp` or
  `block-ellipsis` drawn in place of the `…`, on one line, which
  `text-overflow` cuts where it is wider than the line; a line of the string
  alone keeps none of it where the `…` leaves no room for a character;
  `continue: discard` on a multicol container of a height of its own keeps
  what fits in its columns and discards the rest, which makes no overflow
  column, where on any other block container it clamps as `collapse` does. A
  block laid out a line at a time, around an image, a float or an inline box
  with a border, ends in the ellipsis as one laid out at once does, at its
  left in a right-to-left block, where its lines end and are cut for
  `text-overflow` too, and where the lines after a float are one layout, the
  lines the clamp drops are cut from it rather than drawn with the line it
  keeps. A float the dropped lines reach is past the clamp point and hidden
  with them, and one on a line kept is cut at the container's content box
  foot, the clamp point, and nowhere else, a relative one painted as a layer
  among them. A line-clamp container with no clamp point in it does the same:
  it cuts its floats at its content box foot and is no taller for them. An
  absolutely positioned box in a block or a float past the clamp point is
  hidden only where what it is placed against is: one placed against the
  container, or a box around it, is drawn, and the box it is in is not, though
  its opacity still fades it: the hidden box is a group of what escapes it, as
  Chromium draws it. The clamp is no part of how wide the content is: a
  container's min-content and max-content widths are those of all its lines,
  with no ellipsis. An inline box all of whose text the clamp drops, or the
  ellipsis displaces, is past the clamp point, and what is positioned against
  it is hidden. Where the last line's first word is too wide to leave the
  ellipsis room, a line of text that wraps is displaced whole and shows the
  ellipsis alone, as the non-tentative WPT tests, Edge and Safari have it;
  Chrome's experimental builds remove characters instead, as
  `block-ellipsis-043.tentative` asks, which this does only where the text
  does not wrap. An element's empty block right after the last line, whose
  margins reach no further than the line's block's, puts the clamp point after
  itself, and the last line then has no ellipsis, as Chrome and Safari have
  it)
- `text-overflow` on a block that clips (`truncate`: each line that runs past
  the box's end — or a float's, beside it — cut there, inside a word if need
  be but never inside a grapheme cluster, with an ellipsis, as a browser cuts
  it, the ellipsis in the block's font and colour whatever text it ends, and
  drawn on every line it ends; a word too long for a line that wraps is cut
  the same way, and so are the lines a clamp leaves.
  `text-overflow: "<string>"` draws the string in the ellipsis's place, in the
  paragraph's direction, a run of forced breaks in it made one space, or
  nothing between two wide characters, and a line's first character stays,
  clipped, where the string leaves it no room. It is how the line is drawn,
  and no part of how wide it is: a table cell or a flex item holding the block
  is sized by the whole line, so a button whose label is a `truncate` span is
  cut only where something lets it shrink, as `min-w-0` does)
- `overflow-wrap` (a word too long for its line runs past the line's end, as
  in a browser, unless the paragraph says it may be cut:
  `overflow-wrap: break-word` or `anywhere`, `word-break: break-all` or
  `break-word`, or `line-break: anywhere`, all of which cut it where the line
  runs out — but where `break-all` or `anywhere` has already worked out where
  a line may break and no `overflow-wrap` says so, what is wider than the room
  between two of those places overflows, as `a‐` does, a hyphen keeping the
  letter before it; the text engine answers for a whole paragraph, so an
  element in it that asks has its every word cut, and text in a script written
  without spaces is cut regardless, as the engine finds no words in it —
  CoreText, on macOS, cuts a word too long whatever the style says)
- `direction`
- `unicode-bidi`
- `vertical-align`
- `text-box-trim`
- `text-box-edge` and `text-box` (CSS Inline 3, 5: a block container's first
  formatted line trimmed at its top, and its last at its bottom, to its root
  inline box's `text`, `cap` or `ex` over edge and its `text` or `alphabetic`
  under edge, the content moving up and the box and the blocks between it and
  the line coming out shorter; border or padding between the box and its line,
  a height of its own on a block between, or a flex box or a table on the way
  holds a side, and the innermost trim wins; a block in a vertical writing
  mode trims its lines across the page, at its block-start and block-end, as
  its frame trims them; an outside marker on a trimmed first line reaches as
  high as its face and not its half-leading, so a nested list trims as a list
  of one level; a `<br>` that clears floats after the last line is passed over
  for it, and the box ends no higher than the floats it cleared; a face that
  says no capital or x height has one of 0.7em or 0.5em; the ideographic edges
  are an em box centred on the text, as no face here says where its
  ideographic baselines are; trimming an inline box's content area, and a
  multicol container's columns, are not done)
- `text-decoration` in all five rule styles, with `text-decoration-thickness`
  and `text-underline-offset`.

Left at `auto`, an underline is a tenth of the font size thick and half of
that under the baseline, a pixel each at the least — the font size of the
element that set it, so one line runs through whatever is inside (CSS Text
Decoration 4, 2.4 and 2.9; neither text engine reports a face's own underline,
so `from-font` is `auto`).
A line through is as thick, by the same element's font size, and in the same
five styles; its middle is a third of the ascent above the baseline — the
ascent of the text it crosses, a font size at a time, so text of another size
inside it is crossed out through its own middle, where an underline is one
line (2.5 has a line through worked out again at each font size, from the
metrics of the fonts that size is set in, and 2.9 asks one position only of
underlines and overlines).
A dotted rule over three pixels thick is round dots spread from one end of it
to the other, and squares under that; a dashed one's dashes are three times
its thickness long and two apart, twice and one from three pixels thick, the
first at its start and the last at its end; and the two lines of a double one
are a pixel apart.
An overline is as thick as the underline, in the same five styles, under the
glyphs as the underline is.
Its bottom is the top of the ascent of the face of the element that set it,
and a thick one grows up from there, away from the letters, so one line runs
over whatever smaller or raised text is inside.
`text-decoration-skip-spaces` (CSS Text Decoration 4, 2.4) leaves spaces out
of an underline and a line through: by its initial `start end`, the spaces at
a line's start and end, one run of them whichever elements they are in; under
`all`, every one; under `none`, none.
A space is any of Unicode's, and a plain space, tab or line feed at the very
edge of a line whose white space collapses is the line breaker's, which hangs
it and draws no rule there already.
`text-decoration-inset` (CSS Text Decoration 4, 2.6) moves an underline's and
a line through's ends in from the start and the end of the element that set
them, or out where it is negative: at the line holding its first character and
the line holding its last, or at both ends of every line under
`box-decoration-break: clone`.
A block inside the element, or around a paragraph its rule reaches, ends one
paragraph and starts the next, and each part is inset at both of its ends, as
Chrome draws them.
A percentage is of the element's inline size in its paragraph — its text, and
an inline element's own padding and borders — and `auto` is half the rule's
thickness, between one pixel and two, which is what Chrome draws, and what it
computes to where it runs to or from a length in an animation or a transition,
so `auto` and `10px` meet half-way.
Two elements side by side whose rules are alike are two rules, each in from
its own ends.
Not here: an element inside one that sets the same line, whose line replaces
the outer one's over its text where browsers draw both.
`unicode-bidi` is carried out as the bidi controls it stands for, laid out
around the element's text and no part of the document's: a copy, a caret and a
selection skip them.
The controls open at a forced break are opened again after it, since UAX #9
ends them all at a line feed, so an override holds for every paragraph of a
`pre-wrap` block.
HTML's `dir` isolates its element, `dir="auto"` and `<bdi>` take their first
strong letter's direction, and `<bdo>` overrides.
A block of `unicode-bidi: plaintext` takes its paragraph's direction from its
first strong letter, a right-to-left or left-to-right mark among them, to
order and align its lines by, and so does each paragraph a forced break
starts, laid out under the one before it; a paragraph with anything but text
on its lines still takes the first's.
`vertical-align` raises and lowers text as well as images and inline blocks:
the UA sheet's `<sup>` and `<sub>`, a length, a percentage of the line height,
`text-top`, `text-bottom`, `middle`, and `top` and `bottom` against the line
box, whose height each raised box adds its own line height to.
So does an inline box whose own `line-height` is more than its paragraph gives
its text: a span of 60px lines in a paragraph of 20px ones makes a 60px line,
with its text in the middle.
A line height that is a length is its box's at `font-size: 0` too, half above
the baseline and half below, so a row of images in such a block under
`line-height: 20px` is 10px taller than the images, as in every engine; a
number or `normal` there comes to none.
A paragraph holding either is laid out a line at a time.
A box whose own line height is less keeps the paragraph's multiple of its
font's natural one, which in a font with taller lines than the paragraph's — a
`<code>` in Menlo beside Helvetica — is a little more than CSS gives it.
A line's half-leading is floored above its text, as Blink floors it, on every
line of a paragraph: one whose lines in other fonts would move by different
amounts is laid out a line at a time rather than keep the text engine's
baselines.
Under a `line-height` that is no `normal`, a line is as tall as its boxes'
fonts and line heights make it and no taller for the fonts its glyphs were set
in: a character the box's font has no glyph for, set in a fallback of a higher
ascent or a deeper descent, leaves the line and its baseline where they were,
and overflows it.
A `normal` line is as tall as the fonts on it: from the highest ascent among
them to the deepest descent, which in two fonts may be more than either font's
own line.
Underlines an element outside a raised text draws through it stay on the
line's baseline.
White space collapses across element boundaries as CSS 2.1 16.6.1 has it —
none at the start or the end of a line, one between two words whatever
elements they are in — and text at `font-size: 0` takes no room, which is how
a row of inline-blocks is set without gaps, but for the forced breaks and the
tabs a `white-space` keeps in it, which still break the line and go to the
next stop.
It is still text, where it is more than white space that collapses: the line
it is on is a line, so its block's margins do not collapse through it and an
inline-block holding nothing else has a baseline, at its top.
Nothing of it is drawn: a word joiner stands for it in the document's text,
where no line breaks and a selection across it takes a character that shows as
nothing.
On macOS, where CoreText reads a size of 0 as twelve points, it is handed to
the engine at a thousandth of a pixel.
The space that is left is the first of them, in the element it was written in:
a link whose text ends in a space, before more on its line, is that space
wider (`elementRect`, a selection's band) and is underlined under it, and a
space a line ends on is removed, from the link and from every box that ends
there with it.

**Ruby:**

- `<ruby>`
- `<rb>`
- `<rt>`
- `<rtc>` and `<rp>`, and the five ruby values of `display`, which
  `getComputedStyle` reads back (CSS Ruby 1).

The fix-up pairs what a ruby holds into columns (`fixUpRuby`): the n-th base
of a segment and the n-th annotation of each level after it, a level of one
annotation over several bases spanning them, and a `ruby-base-container` or a
`ruby-text-container` of several being its bases or its annotations.
A column is an atomic inline, so a line breaks between columns and never
inside one, as wide as the widest of what it holds, each part centred in it
but where `ruby-align: start` says otherwise.
An annotation is set against the edge of its base's font, above its ascent or
below its descent by `ruby-position`, and a line grows only by what an
annotation reaches past it: one the line's leading has room for grows nothing,
as in Blink.
Under `ruby-overhang: spaces` an annotation wider than its base hangs over a
space beside its ruby, a plain, no-break or ideographic one, as far as it
passes the base on that side and no further than the space is wide, so the
text beside it closes up.
White space between two bases or two segments is a space between their
columns, and any other is dropped.
An annotation outside a ruby is in an anonymous one over an empty base.
The UA sheet sets an annotation at half its base's size, on a line of
`line-height: normal`, with `rp` hidden.
Not here: `ruby-align`'s `space-between` and `space-around`, which centre;
`ruby-overhang: auto`, which overhangs nothing, so an annotation wider than
its base widens its column and pushes the text beside it apart; an overhang
over anything but a space, such as the punctuation a `text-spacing-trim`
halves; `inter-character` and the `alternate` of a second level, which go
over; an annotation's `::first-line` style; and tabs in a base, measured from
the column's start.
A column that pairs a base with an annotation after other bases holds the
annotation before them in the tree, so the tree's text is out of the
document's order there, which a selection across it shows.

**MathML** (MathML Core), each element laid out by its own algorithm:

- `<math>`, inline or `display="block"`, centred in its line when a block
- `<mrow>`, `<mstyle>`, `<merror>`, `<mphantom>`, `<semantics>`, `<maction>`,
  `<a>` and an unknown element, as a row
- `<mi>`, `<mn>`, `<mo>`, `<mtext>`, `<ms>` and the annotations
- `<mspace>`, `<mpadded>`
- `<mfrac>`, with `linethickness`
- `<msqrt>`, `<mroot>`
- `<msub>`, `<msup>`, `<msubsup>`, `<mmultiscripts>` with `<mprescripts>`
- `<munder>`, `<mover>`, `<munderover>`, with `accent`, `accentunder` and
  limits that move to scripts in compact style
- `<mtable>`, `<mtr>` and `<mtd>` as a CSS table, `columnspan` and `rowspan`
  among it, set on the math axis about its middle
- `display: math`, `inline math` and `block math`, `math-style`,
  `math-shift`, `math-depth` and `font-size: math`, which `getComputedStyle`
  reads back; `display: math` on an element that is no MathML element, and on
  a pseudo-element, is `inline` or `block`
- the attributes MathML Core maps to CSS: `dir`, `mathcolor`,
  `mathbackground`, `mathsize`, `displaystyle`, `scriptlevel` and `<mi
mathvariant="normal">`

The constants every algorithm is measured by are the first available font's
OpenType MATH table's (`src/html/math-table.ts`), read from the bytes of a
face ntk opened, a WOFF's inflated; where a face has none, MathML Core's
fallbacks stand for them (5.1), from its x-height, its underline and its
OS/2 table.
An operator's form is inferred from where it stands, and its spaces,
stretchiness, symmetry, size and limits are its form's entry in the
dictionary (`layout/math-operators.ts`, generated by
`scripts/mathml-operators.mjs` from MathML Core's Appendix B as WPT keeps it),
or its own attributes.
A stretchy operator is stretched to cover the ink of the row around it, or
across the widest of an under-over's children, from the variants and the
assembly its MATH table gives, and a large one is set at
`displayOperatorMinHeight` in display style; its glyphs are drawn from their
outlines by id, in place of its text.
A fraction's bar, a radical's overbar and its sign, stretched as an operator
is, are drawn after the text, in the element's colour, where it is visible.
A formula's elements are the box tree's blocks, so their backgrounds,
borders, padding and margins, the selection, hit testing and
`getBoundingClientRect` are a block's, each placed where its parent's
algorithm puts it.
A token's box is the ink of its glyphs about their baseline, as in Chromium:
`<mi>x</mi>` is an x-height tall.
The MathML user agent sheet is applied in code, to MathML elements alone
(`src/html/css/mathml.ts`), since nearly all its rules are of an element's
parent and its place among its siblings; text and elements of another
language in an element that lays out MathML children are not rendered, a
float in one is none, and `::first-line` and `::first-letter` do not reach
into one.
`font-family: math` is the text engine's generic family: the face an
application registers under `math` sets a formula, and the conformance
runners register STIX Two Math, as Chrome sets one on a Mac.

Where Chromium and MathML Core differ, this is Chromium's: a row leaves no
gap for a slanted child's italic correction, a token has none of its glyph's,
and a stretchy operator along the block axis is as wide as its widest form,
whatever it is stretched to, as is a radical's sign, its radicand set after
the form it is drawn in.
A glyph assembly's first and last parts are not held to the least connector
overlap at the ends that meet nothing, which every face sets to 0: held to the
letter, STIX Two Math's braces and arrows could not be built.
A script over or under a base that is neither a large operator nor stretchy
comes as near as the bar's gap from the base's ink, with no floor at the
base's baseline, so a brace drawn above its own baseline sits on its base.
Not here: `<mglyph>`, `<menclose>`, `<mfenced>` and the other elements MathML
Core leaves out; an operator's `rtlm` glyph, which a right-to-left formula
mirrors by Unicode's mirrored pairs instead; and the MATH table on a face that
is no ntk face — CoreText's on macOS, DirectWrite's on Windows — which
measures a formula by the fallbacks and stretches no operator, its glyphs
being no face's to draw by id.

**Emphasis marks:**

- `text-emphasis`
- `text-emphasis-style`
- `text-emphasis-color` and `text-emphasis-position`, and their `-webkit-`
  spellings (CSS Text Decoration 3, 3).

A mark is drawn over or under each character but a space, a separator, a
punctuation mark and a control or format character, centred on it and not on
the `letter-spacing` after it, and where a ruby annotation of the mark would
be: at half the text's size, on a line of `line-height: normal` against the
edge of the text's face (`placeMarks`).
A line makes room for its marks as for an annotation, so a paragraph with
marks is laid out a line at a time.
The five shapes filled and open, and a string's first character; a shape left
out is a circle across and a sesame down.
Set down, `right` is over the text and `left` under it.
`auto` is under the text where it is Chinese and set across, and over it on
the right everywhere else.
Not here: a mark set upright on a line that is set down, which is drawn turned
with the line; and a mark wider than its character, which a browser lets run
over its neighbours and a ruby reference widens its column for.

**Generated content:**

- `::before` and `::after`, and CSS 2's `:before` and `:after`, as boxes of
  their own `display` holding what `content` comes to: strings with their
  escapes, images
- `attr()`
- `counter()` and `counters()` in any counter style
- `open-quote`/`close-quote` over `quotes`, whose initial `auto` is the marks
  of the element's language, from its `lang` or the page's `content-language`,
  as CLDR has them and Chrome sets them: a `<q>` in a French page is «un
  ‹deux› trois» in Switzerland and «un «deux» trois» in France, and English's
  marks are for any language with none of its own.

An image is asked for through `onResource`, as a background image is, and is
an inline image in the pseudo-element's line, of its own size once it arrives
and of none before.
`counter-reset`, `counter-increment` and `counter-set` are scoped as CSS Lists
3 scopes them, `reversed()` included, so numbered headings and nested outline
numbers come out as they do in a browser: a counter reaches its element's
descendants and later siblings, nested in one of its name around it, but for a
list's own, which reaches what the list holds.
An element of `display: contents` changes no counter, as it has no box.
The generated text is drawn and laid out as the document's, and is no part of
a selection, as in every browser: see "A selection starts in what the press is
on".

**First letters:** `::first-letter` (and `:first-letter`) styles the first
letter of a block's first line, with the punctuation before and after it, as
an inline box of its own — or a float, for a drop cap.
It is found down through the block's inline content and its first child
blocks, generated content included, and there is none when something other
than a letter starts the line: a `<br>`, an image, an inline-block.
The box sits inside whatever the letter is in, so `<p><b>T</b>his` has a bold
first letter.
An opening quote in a text of its own before the letter — `<q>`'s — takes the
letter's style too.
A list item's marker is no part of it: the letter is the first after the
marker, an inside marker written as a string included.
In Dutch, by the language the text is in, `ij` and `IJ` are one letter.

**First lines:** `::first-line` (and `:first-line`) gives the first formatted
line of a block its colour and background.
Its background is all of one: its colour, its gradients and its images, each
asked for by the block's element.
Not yet: an inline box on the first line whose own background reads
`currentColor` reads its own colour and not the first line's.
A block whose first line is a child's, as a `<div>`'s is its first
paragraph's, hands the style down to it.
An element on the line with a colour of its own, a link, keeps it.
The line's font properties, spacing and `vertical-align` are not applied: each
would change where the line ends.

**Selection:** `::selection` sets the band under selected text and the colour
the text is drawn in (CSS Pseudo 4).
Both pass down the chain of highlights, not the elements, as Chrome has them:
a `<span>` in a `div::selection { background: red }` is selected in red, and a
`<p>` whose own rule sets only a colour keeps the red under it.
A rule that sets one of the two leaves the other at none, so
`::selection { color: blue }` draws no band, and text no rule reaches is drawn
in `selectionColor`.
Selected text keeps its own decorations and shadows.
A selection over glyphs taller than their line covers them, and one over a
tall line fills it.

**Custom highlights:** with scripts on, a page's `CSS.highlights` (CSS
Highlight API 1) holds `Highlight`s, sets of `Range`s and `StaticRange`s by
name, and `::highlight(name)` gives their text a band and a colour as
`::selection` does, inherited the same way.
Each highlight is drawn under the selection, a lower `priority` under a higher
one, over the text's content area rather than its line, as Chrome draws one.
Its bands are lit once where its own ranges overlap, and text several
highlights colour is set once, in the colour of the topmost that gives one.
A `StaticRange` that is no range — reversed, or past its node's end — lights
nothing.
A live range follows the tree as it changes; a highlight with no rule is not
drawn, since a custom highlight has no look of its own.
`::highlight(*)` styles every custom highlight beneath that highlight's own
rules, which win over it wherever they stand in the sheet, so a highlight no
rule names takes the universal one's look.
A highlight that holds a replaced element whole — an image, an `<svg>`, a
canvas — lays its background over the element's content box, as written, so an
opaque one hides the image and a translucent one tints it.
`highlightsFromPoint(x, y, { shadowRoots })` answers which are under a point
of the viewport and with which of their ranges, the highest priority first and
the one registered last first among equals, none where what is there is in a
shadow tree the call is not handed; its arguments are checked as Web IDL
converts them.
A frame's window has a `CSS.highlights` of its own, whose highlights are drawn
in the frame, and of each only its ranges in the frame's document.
`getComputedStyle(el, '::highlight(name)')` — and `'::selection'`,
`'::target-text'`, `'::spelling-error'`, `'::grammar-error'` — answers the
highlight's own style (CSS Pseudo 4, 7.3): its colour, background, decoration,
shadow, fill and stroke are its rules', and each they leave alone is its
parent element's highlight's, a background as much as a colour, up the flat
tree to the root, where a colour no rule sets is the element's own; every
other property, an `em`'s font size among them, is the element's.
A pseudo-element that does not parse answers an empty declaration.
A selector with a `::highlight()` in it is valid where the highlight is last
and outside any function, and an `insertRule` reads its name back as
`CSS.escape` writes it.
A highlight's `text-decoration` — its underline and its line through, with
their style, colour, thickness and `text-underline-offset` — and its
`text-shadow` are drawn from the text it lights as the element's own would be,
its lengths in the element's font and in its container's units: the shadow
under every glyph, the underline under the text and the line through over it.
Its style is worked out as it is painted, so a change that turns one of its
rules on or off paints the text again.
A highlight a page sets after a box was painted on a surface of its own — a
vertical line's frame, a faded or turned box — is painted on a new one, as a
selection is.

**Target text:** `::target-text` is the text `baseUrl`'s text directives
found, drawn as a custom highlight is, over the custom highlights and under
the selection, in `Mark` under `MarkText` where no rule says otherwise: see
[Text fragments](#text-fragments).

**Placeholders:** `::placeholder` (and `::-webkit-input-placeholder`) gives a
text field's hint its colour and its opacity, which its widget draws: see
[Forms](#forms).

**Lengths:**

- `px`
- `em`
- `rem`
- `ex`
- `cap`
- `ch`
- `ic`
- `lh`
- `rlh`, the root's `rex`
- `rcap`
- `rch` and `ric`
- `vw`
- `vh`
- `vi`
- `vb` (the element's own inline and block axes, so the height and the width
  in a vertical writing mode, the one it comes to whatever rule sets it)
- `vmin`
- `vmax` — and the small, large and dynamic viewports' `svh`
- `lvw`
- `dvmin` and the rest, which on a desktop are the one viewport — and the
  absolute units
- `calc()`
- `min()`
- `max()` and `clamp()` over them (CSS Values 4).

An `ex` is the font's x-height and a `ch` the advance of its "0", as the text
engine reports them, or half an em where it cannot say; a `cap` the height of
its capitals, or its ascent where the face states none; an `ic` the advance of
its "水", or an em, and an em down a vertical line, where an ideograph stands
upright; an `lh` is the element's line height, `normal` as its font's own — in
`line-height` itself its parent's, as an `em` in `font-size` is — and an `rlh`
the root's; `rex`, `rcap`, `rch` and `ric` are an `ex`, a `cap`, a `ch` and an
`ic` of the root element's font, whatever font the element is in.
A `rem` is the root element's font size, so `html { font-size: 62.5% }` makes
it ten pixels, and in the root's own `font-size` the initial size, as CSS has
both.
A source that writes no `<html>` has one all the same, as a browser's parser
gives it, so a rule on `html` still sizes every `rem`, and no element at the
top of a fragment does, nor a `<body>` written alone; a root's size or line
height that moves — a script's, or fluid type in `vw` at a new width — moves
every `rem` and `rlh` with it, wherever they are.
A root's face that moves — another family, weight, slant or width — moves
every `rex`, `rcap`, `rch` and `ric` with it the same way.
A math function comes down to pixels and a percentage, which layout resolves
as it does any percentage; `min(100%, 600px)`, a comparison with a percentage
in it, is resolved against each width it meets.
`getComputedStyle` writes such a comparison as it is kept, its lengths in
pixels: `text-indent: min(5em, 10%)` reads `min(50px, 10%)`.
A percentage that cannot resolve makes the whole value `auto` where a plain
percentage would be, so `calc(40px + 10%)` against a height nothing sets is no
height.
In a margin or a padding, which are never `auto` for it, the percentage alone
counts for nothing there and the length stands:
`padding-left: calc(0% + 50px)` is 50px of a box's intrinsic width.
The constants `pi`, `e`, `infinity` and `NaN` are read, and a calculation that
comes to no finite number is what a browser makes of it: NaN is nought, and an
infinity the largest length there is.
A calculation has the type CSS Values 4 gives it: `2px * 3px / 1px` is a
length, a length over a length a number, and a division by nought an infinity.
A length in the calculation of a number, an angle or a factor is in the
element's units, so `calc(sign(1em - 1px) * 2)` is a `scale`, a `zoom` or a
`z-index`, and `calc(90deg * sign(1em - 1px))` a `rotate`.
A percentage times anything but a number is no value yet, since it is a
different value at every width, and so is a length in a time.
A value that is one math function is read, as a page's `el.style` keeps it,
with every function of CSS Values 4 — the stepped value, trigonometric,
exponential and sign-related ones with `calc()` and the comparisons — type
checked against what the property takes, simplified as far as values that need
no layout go, and serialized as Chrome serializes it: `round(10px, 3px)` is
`calc(9px)`, `atan2(1, 1)` is `calc(45deg)` and `calc(1000ms)` is `calc(1s)`.
One whose syntax or types are wrong, `mod(1px)` or `calc(1px + 2)` in a width,
or a percentage where the property has nothing it is of, is refused, as a
browser refuses it.
So is one in an angle a value holds among other things: a linear gradient's,
a `hue-rotate()`'s, an `offset-rotate`'s and a colour's hue, where
`calc(sign(50%) * 1deg)` has nothing for its percentage to be a share of.
What this cannot judge — a function it does not know, an `anchor()`, a value
of more than the one function, a property whose type it does not know — is
kept as it was written.
But a property that takes one value takes nothing after the function, so
`calc(10px) bla` in a `letter-spacing` is refused, whatever the function reads,
where it had taken the place of the value before it.
A `tab-size` is a number of spaces or a length, and one a math function comes
to is held at nought; an `opacity`'s may be a percentage, `calc(90%)` 0.9.
A `clamp()`'s bound may be `none` (CSS Values 5): `clamp(none, A, B)` is
`min(A, B)` and `clamp(A, B, none)` is `max(A, B)`, in a colour's channel as
much as in a length.
`progress(A, B, C)` (CSS Values 5, 10.1) is a number, as specified and as
computed: how far A is from B to C, three values of one type with no more than
one dimension, held from 0 to 1 but where `no-clamp` before A says, and 0
where B is C, or with `no-clamp` an infinity the way A lies.
A zero below nought keeps its sign in any unit, `-0em` as much as `-0`, so
`sign(-0em)` is -0 and `1 / sign(-0em)` an infinity below nought.

**`zoom`** (CSS Viewport 1, 5) scales every length under the element, a number
or a percentage, and nested ones multiply.
It is kept as Blink keeps it: a style's lengths are at its effective zoom, the
zooms from the root down multiplied, so layout and paint read zoomed values
and know nothing of it.
A child sees its parent's lengths at its own zoom, so what it inherits, an
`inherit`, an `em` in its `font-size` and a `rem` are zoomed where it is; an
image's, an SVG's, a canvas's and a frame's natural size are zoomed with it.
An inline drawing is drawn at its zoom as a whole: its user unit is a CSS
pixel, so its geometry, its strokes and its text, in whatever unit they are,
are its zoom times the size they are unzoomed.
A frame's document is laid out at its CSS size and drawn zoomed, at the
product of the zooms where frames nest, and laid out again when a zoom around
it moves — a frame's script zooming the `<iframe>` it holds.
Its window's `innerWidth`, its root's `clientWidth` and its media queries
answer that CSS size too, the frame's content box as layout used it, whatever
a zoom or a transform draws the frame at.
`getComputedStyle` answers as an unzoomed element's, as Chrome does, while
`getBoundingClientRect` answers what is drawn; and a container query reads its
container in the container's CSS pixels.
An element's offsets, its client box and its scroll are its own CSS pixels,
its effective zoom taken off, as Chrome and Firefox read them: a scroller under
`zoom: 4` is as wide, and scrolls as far, as one with none, and a `scrollTo`
on it is in the same pixels.

**Logical properties:**

- `margin-inline`
- `padding-block`
- `inset-inline`
- `border-inline-start`
- `inline-size`
- `border-start-end-radius` and the rest of CSS Logical Properties 1's, with
  `scroll-margin-inline`
- `scroll-padding-block` and the rest of CSS Scroll Snap 1's, as the physical
  properties they are in the element's writing mode and direction.

In a horizontal writing mode the inline axis's start is the left of a
left-to-right element and the right of a right-to-left one, and the block axis
runs down; in a vertical one the inline axis runs down the page — up it in
`sideways-lr`, and up it too for a right-to-left element in the other three —
and the block axis starts at the right of `vertical-rl` and `sideways-rl` and
at the left of `vertical-lr` and `sideways-lr`, so `inline-size` is a vertical
element's height and `margin-block-start` its right or left margin.
Tailwind 4 writes its spacing in them — `px-4` is `padding-inline` and
`mx-auto` is `margin-inline: auto` — and its `inset-0` in the `inset`
shorthand, which is read too, as is a single corner's radius.
A logical and a physical declaration for the same side are one property:
whichever comes later in the cascade wins.
Where a document declares a writing mode anywhere, an element's writing mode
and direction are read ahead of its other declarations, so a logical property
maps by the element's own wherever it comes in cascade order, and so they are
on an element with a `dir`; in a document that declares none, the direction is
the element's as the cascade has it when the declaration is read — its
parent's, or its own from `dir` — so a `direction` declared later in cascade
order than a logical property on the same element does not move it.
The user agent's margins and paddings are logical too, as HTML's rendering
section has them (15.3.3, 15.3.7, 15.3.8): a paragraph's and a heading's
margins are along its block axis, on the left and right of a vertical one, and
the indent of a list and of a `<dd>`, and a `<blockquote>`'s padding and rule,
are before its lines start, on the right of an element whose `dir` is `rtl`.

**Writing modes:**

- `writing-mode` — `horizontal-tb`
- `vertical-rl`
- `vertical-lr`
- `sideways-rl` and `sideways-lr`, SVG 1.1's `tb-rl`
- `tb` and `lr-tb` with them, and its `-webkit-`
- `-ms-` and `-epub-` names — and `text-orientation` (`mixed`, `upright`,
  `sideways`, `sideways-right`), both inherited (CSS Writing Modes 4).

A block container whose writing mode is vertical in a parent whose writing
mode is horizontal is the root of an orthogonal flow (7.3): its lines run down
the page and stack right to left in `vertical-rl` and `sideways-rl` and left
to right in `vertical-lr`, and run up the page in `sideways-lr`, whose lines
start on a whole pixel down the page however long their text comes to, so that
they are across it where a line in any other vertical mode would be.
Its lines are as long as its containing block is tall where that is definite,
else as its containing block's definite `max-height` lets them be, raised to
its `min-height` where that is more and held to the viewport's height, else as
the nearest scroll container above it is tall where that is definite, held to
the viewport's height too, else as the viewport is tall (7.3.1), and no longer
than their content.
A frame is drawn through its turn at a whole translation, the fraction moved
into where what it holds is painted from, so what is in it is snapped to the
pixels the page would snap it to, its lines' edges included.
Along an axis its turn runs backwards, the origin is moved back a millionth of
a pixel, so an edge on half a pixel rounds the way the page rounds it.
An absolute box at its static position in `vertical-lr` starts at the left,
where the flow it would have been in starts: laid out after the flow, which is
laid out as `vertical-rl`'s and put back across, it is put back by its own
size once it has one, and what it holds is put back across it then.
One that was inline-level is on its line, where the pen stood after what came
before it, in any writing mode; in a right-to-left paragraph it ends there,
which is past the left end of what its line holds, or before what follows it
on the line, as the bidi algorithm places a neutral.
An image, a background image and a gradient in a vertical flow are drawn
upright, level with the page, as its lines are not: the frame turns all it
draws a quarter, and they are turned back about its origin, an image scaled on
a surface of its own first so that the turn copies it pixel for pixel.
A root that is a line-clamp container clamps the lines of its frame, and is as
wide as the lines it keeps; an `auto` clamp fills its block size, which is its
width.
An inline element in a writing mode its parent is not in is an inline-block
(3.1).
The root is laid out by its parent as any box is, in the page's axes.
Its width is its block size, which is its content's where it has none of its
own (7.3.2): a block, a float, an inline-block, a table cell and an absolute
box alike are as wide as their lines come to, with the margins of the blocks
in them and their own edges, within their `width`, `min-width` and
`max-width`, and a block's `auto` margins share out what is left of the line,
as Chromium and WebKit share it, where Firefox leaves the block at the start.
A flex or grid item stretched across is as wide as its container makes it.
The root element and its `<body>` fill the line instead, and their lines start
where a browser starts them, at the viewport's right in `vertical-rl` (see
"Not yet").
Its height is its own where it has one, and else as tall as its text runs, no
taller than its containing block's height where that is definite, or the
viewport's where it is not, and no shorter than its longest word.
So `th { writing-mode: vertical-rl }` makes a header a line wide and as tall
as its label, and with `transform: rotate(180deg)` beside it, as tables
usually write it, the label reads up the page.
It has no baseline across the line it is on, and an inline-block one sits on
its bottom margin edge.
On a vertical line an image, or any box with no baseline of its own, sits by
its middle on the line's central baseline, as all three engines set it, so a
50px image is a line 50 across; where the line sets its text sideways
(`text-orientation: sideways` and the `sideways-*` modes) the baseline is the
alphabetic one, and it sits on it by its edge.

Under `text-orientation: mixed` a vertical line sets Latin and the other
horizontal scripts on their sides, turned a quarter clockwise, and keeps Han,
kana, Hangul, the CJK punctuation and symbols, fullwidth forms and the
pictographs upright (Unicode's Vertical_Orientation, UAX #50); `upright` keeps
every character upright, and `sideways` — and both `sideways-*` modes — turns
them all.
An upright character takes an em down the line, whatever its width across, and
is drawn in the face's vertical forms (`vert`), so a full stop sits in the top
right of its cell.
What a vertical flow holds is drawn turned with it: on X11 it is drawn on a
surface of its own and the surface turned, as any box with text in it that
turns is, and its upright characters drawn over it level with the page, so
they stay sharp on every backend.
The pointer finds what is under it where it is drawn, `elementRect` measures
it there, and `getComputedStyle` reads its boxes by the page's sides.

A horizontal block inside such a flow is the root of a flow of its own, an
orthogonal flow inside an orthogonal flow (7.3), whose frame turns back what
the vertical one turned.
Its width is the room the page has across it, its containing block's height in
the vertical flow, less what an absolute box's insets take, fit to what it
holds; its lines run across the page; and a scroll container among such boxes
scrolls as the page has it and draws its bars at the page's right and bottom.
An anchor in it is followed and seen as any is.

A grid, or grid lanes, in a vertical writing mode in a horizontal parent is an
orthogonal flow's root too, and its frame is the grid: the root is a block
around it, and the grid is laid out in the frame's axes, its columns down the
page along its inline axis and its rows across it from where its lines start,
at the right in `vertical-rl` and the left in `vertical-lr` (CSS Grid 1, 7.1).
An absolutely positioned item's grid area and its alignment in it, and the gap
rules, follow the rows.
A horizontal grid in a vertical flow's frame turns back what the frame turned,
as a block does.
A subgrid has no frame of its own whatever its writing mode, since it is laid
out in its grid's axes (CSS Grid 2, 9), and what is in it is orthogonal, or
not, by its grid's writing mode: a vertical item of a vertical subgrid of a
horizontal grid draws its text down the page.

A table in a vertical writing mode in a horizontal parent is one too, and its
frame is the table, with all of the table's own style turned into the frame's
axes: its rows run across the page, from the right in `vertical-rl` and the
left in `vertical-lr`, its columns down it, its caption on its block-start
side, and its `border-spacing` across its columns first, in its own axes, as
all three engines have it.
The root is a bare block around it, an inline-block for an `inline-table`,
which keeps what places the table in the page's flow and draws nothing, so a
table's background is painted with its frame, among the layers after the flow,
where a browser paints it in the flow.
The root is the item of a flex box or a grid in the table's place, with the
table's `flex`, its `order`, its alignment and its grid lines, and the table
fills what the container makes of it: as wide as the height it is given and as
tall as its width, as a horizontal table that is an item is.
Not yet: a table flexed down a column, and one with a size of its own across
the line, which keeps that size in a root stretched as though it had none.

A `vertical-lr` flow is laid out as `vertical-rl`'s and put back across; a
block in it that runs right to left, a `vertical-rl` one, keeps its lines and
blocks in its own order, and is moved whole.

Not yet: `text-combine-upright` and its kin, a horizontal block, float or
absolutely positioned box inside a `vertical-lr` flow (laid out turned with
the flow, which is put back across after its layout; a `vertical-lr` grid's
items are laid out across the page, as a `vertical-rl` one's are), the root
element in a vertical writing mode scrolled from its block start, the
principal writing mode handed from the `<body>` or the root element to the
viewport (8) — so a vertical body is as wide as the line where a browser makes
it as wide as its lines and puts it at the right, and a block in it as tall as
its text where a browser makes it the viewport's height — a vertical table, a
subgrid's tracks across writing modes (its columns are its grid's columns,
where they are its grid's rows), images and form controls set in a vertical
line (a control is mounted where the flow's turn puts its box, and is drawn
level), backgrounds and gradients of the boxes inside a vertical flow (drawn
turned with them, where the root's own are drawn as written), `vertical-lr`'s
blocks with block-axis margins or borders that are not alike on both sides
(laid out as `vertical-rl`'s, put back in the other order), a list item's
marker where the item is itself the root of a vertical flow, and the vertical
axes of scroll-driven animations, anchor positioning and view transitions.

**Custom properties:** `--name` declarations and `var()`, with fallbacks (CSS
Custom Properties 1), which is how Tailwind and most design systems write
their colours and spacing.
A custom property is inherited, and a `var()` is replaced before the
declaration it is in is read, so it works in shorthands and inside `calc()`
and colour functions.
One that names nothing and has no fallback leaves its property `unset`, a
logical property and `all` among them, and a cycle has no value.
A `var()` or an `env()` that is no substitution at all, `env()` with no name,
makes its declaration none as it is parsed, in a sheet and in `el.style`
alike, so `setProperty('top', 'env()')` leaves the value before it, and
`CSS.supports()` refuses it.
An `all` whose `var()` comes to anything but a CSS-wide keyword is `unset`
too, as in Firefox and WebKit, where Chrome tries the value on each longhand:
with `--x: 4px`, `all: var(--x)` has margins of 4px there.
`:root` is the `<html>` element, the one a browser implies around a fragment
too, so a fragment's `:root { --brand: … }` reaches all of it.
A custom property's value reads back from `el.style` and a rule's `style`
exactly as it was written, where a property's has its numbers, strings and
`url()`s written as CSSOM writes them: `--u: url(a.png)` is `url(a.png)`, and
`--n: .5` is `.5`.
`@property` registers one (CSS Properties and Values 1): where nothing sets
it, it is its `initial-value`, which `initial` gives it too; one with
`inherits: false` starts again at its initial value on every element that sets
it to nothing of its own; and one a `var()` makes invalid where it is computed
is as though `unset`.
One under an `@media` block registers only where the block holds, and a
resize that turns the block over registers again.
A rule with no `syntax` or no `inherits`, or with no `initial-value` and a
syntax other than `*`, registers nothing.
An `initial-value` written with nothing, `initial-value: ;`, is the empty
value, which `*` takes (csswg-drafts#9078) and no other syntax does.
A page reads one as a `CSSPropertyRule` (4.2): its `name`, its `syntax` as
written or `*` where it has none or one that is no syntax, its `inherits` or
`true`, and its `initialValue` or null, which `cssText` writes in that order.
A rule whose name is no custom property's, or whose initial value does not
stand for itself under its syntax, is in no `cssRules`.
An identifier in a syntax may hold escapes, `I\ dent`.
One whose value is in a unit of the font, read by the font, is in a cycle with
it (2.5): `--x: 2em; font-size: var(--x)` leaves the font as it inherits and
`--x` at its initial value, an unregistered property on the way, as in
`--y: var(--x)`, the guaranteed-invalid value, and `lh` read by `line-height`
the same, the root's `rem` and `rlh` on the root.
A value is what it computes to by its `syntax` (2.4), against the element's own
font, line height, root and viewport, and that is what its children inherit and
what a `var()` of it substitutes:

- **a `<length>`** in pixels, `14em` on an element of 10px `140px` to every
  child whatever its own font, and a `0` `0px`, as `calc(1px + var(--x))` needs;
- **a `<length-percentage>`** a length, a percentage, or `calc(-2% + 190px)`;
- **a `<number>` or an `<integer>`** a calculation done, an integer rounded;
- **an `<angle>`, a `<time>` and a `<resolution>`** in `deg`, `s` and `dppx`;
  a length in a number's or an angle's calculation is the element's, so
  `calc(sign(20rem - 20px) * 180deg)` is `180deg`;
- **a `<color>`** `rgb()`, or the form a modern colour keeps;
- **a transform** each function's arguments so: `scale(calc(2 + 2))` is
  `scale(4)`;
- **a list** item by item; and the universal `*` keeps its tokens.

A `sibling-index()` or a `sibling-count()` in it is the element's that holds
the property, set in a keyframe as much as in its own declaration, so
`calc(2s * sibling-index())` is `6s` on a third child.
An initial value is computed against the root's font and the viewport.
Not yet: a `currentcolor` in a `<color>` stays `currentcolor`, a `<url>`'s
initial value is not made absolute, and a font-relative length a `font-size`
reads through a `var()` is not the cycle it is in a browser.
One registered as a `<number>`, an `<integer>`, a `<length>`, a
`<percentage>`, a `<length-percentage>`, an `<angle>`, a `<time>`, a
`<resolution>` or a `<color>`, or a list of one of them, is interpolated as
that type by an animation and added as it, a list item by item
(`registered-mix.ts`); any other syntax goes over half-way.
A transition of one is not run yet.
A page's `CSS.registerProperty` registers one as a rule does, ahead of any
rule's, and at once: it throws a `SyntaxError` for a name that is no custom
property's, a syntax that is none, or an initial value that is missing, not of
the syntax, or not computationally independent (an `em`, a `cqw`, a `var()`),
and an `InvalidModificationError` for a name it registered already.
A viewport unit is computationally independent, being every element's alike,
in `registerProperty` and `@property` both, and a `<number>` takes a math
function of a length, `sign(100vh - 10px)`.

**`attr()`** (CSS Values 5, 7.7) is replaced as a `var()` is, in any property,
a custom property's included, by the element's attribute.
With no type it is the attribute as a string; with a unit — `attr(data-w px)`,
`attr(data-p %)` — a number becomes that dimension, and with `number` a
number; with `type(<syntax>)` the attribute is read as a value, any `var()` in
it replaced, and held to the syntax, so `attr(data-c type(<color>))` is a
colour.
An attribute the element does not have, or one that is not of the type, is the
fallback; a typed one with none leaves its property as though `unset`, and an
untyped one is the empty string.
One that reads itself, through others or not, has no value.
A change to an attribute an `attr()` reads restyles the element, whether a
rule or its own `style` reads it.
A rule for a shape in a drawing reads the shape's own attribute, by its name
in the case an SVG element keeps it; what a `<use>` copies reads none yet.
Its name and its type may come from a `var()` — `attr(var(--field))`,
`attr(data-w var(--unit))` — and are read once they are substituted; one that
is no name and type then is its fallback.
A name in a namespace, `attr(svg|href)`, is the attribute in the namespace the
sheet's `@namespace` rule gives the prefix, as an XHTML document read as HTML
holds it (`svg:href` under an `xmlns:svg`); a prefix no rule declares names no
attribute, `|name` is one in no namespace, and `*|name` is no `attr()` at all.

What an `attr()` reads never reaches a URL (CSS Values 5, 8.7.2, "attr()
tainting"): a value it substitutes is tainted, and so is the whole of a custom
property, a `var()`, a fallback or an `if()` made with one, and a tainted
value as or in a `url()`, a `src()`, or the string an `image()` or an
`image-set()` takes as a URL leaves its property as though `unset`, so
`background-image: image-set(attr(data-token))` asks for nothing.
A tainted value anywhere else stands, beside a URL too:
`image("a.png", attr(data-c type(<color>)))` is that image, and that colour
where it does not load.
A custom property shows what it holds, tainted or not.

**`sibling-index()` and `sibling-count()`** (CSS Values 5, 9) are the
element's place among its parent's element children, from 1, and how many
those are, so `width: calc(sibling-index() * 10px)` widens each item of a list
by its place in it.
They are worked out where the declaration is applied: in a custom property
they stay as written, and the element that reads the property counts itself,
which is how a browser holds them there.
A style that counted is its element's alone, and a child put in or taken out
restyles its siblings, as for `:nth-child()`.
They count the DOM's children, as the specification has it, so an element in a
slot is counted among its host's children, and a `::before` counts as its
element.
In a value that is one math function, `el.style` reads each as a number of no
argument, held to the property's type and simplified around:
`calc(sibling-index() * 2rad * pi)` is `calc(360deg * sibling-index())` in a
`rotate`, and `sibling-index(1)` or `calc(1px * sibling-index())` in an angle
is refused.

**`ident()`** (CSS Values 5, 6.2) makes one name of its arguments, strings,
integers and names, `ident("--item-" sibling-index())`, wherever a property
takes a name.
It is made where the declaration is applied, so an integer may be math in the
element's units, `calc(2 * sign(1em - 16px))`, and a name that has to be
escaped is: `ident(1 x)` is `\31 x`.
An argument of another kind, math that comes to no number, and a name of
nothing leave the property as though `unset`.

**`random()`** (CSS Values 5, 8.2) is a value from its minimum to its maximum,
`random(1px, 300px)`, a multiple of a step from its minimum where it has one,
`random(0, 100, 5)`, and its minimum where its maximum is no more.
Its value is the same wherever its key is: by default its element, its
property and its place among the declaration's calls, so two elements, two
properties and two calls in one `margin` each have their own; and what its
sharing names, `random(--hue, 0, 360)` shared by every element and property
that names `--hue`, `element-scoped`, `property-scoped` and
`property-index-scoped` adding the element, the property or its place, and
`fixed 0.3` a base value of its own.
A key is its document's, so two documents come to two values.
It is worked out where the declaration is applied, as `ident()` is, into a
number or a dimension where its arguments are numbers or dimensions of one
unit, and into a calculation of them otherwise, which layout resolves a
percentage in.
A registered custom property computes it, keyed by its own name, and an
unregistered one keeps it as written, as it keeps a `sibling-index()`.
One whose sharing is not one, whose argument is no calculation, or whose
arguments are not of the property's type is no value, in a sheet and in
`el.style`; one in a typed `attr()` is keyed `ua-early-` and the property.
A `@property` rule whose initial value has one registers nothing.
`el.style` writes one's sharing out, `random(0px, 100px)` as
`random(element-scoped ua-width-1, 0px, 100px)`, simplifies its arguments as a
math function's, and writes a `fixed` one whose arguments are of one absolute
unit as the `calc()` it comes to; a custom property keeps one as written.
A percentage of one reads back as the value it came to, where a browser reads
`random(fixed …)`.

**`random-item()`** (CSS Values 5, 8.3) is one of its items,
`random-item(auto, red, green, blue)`, an item with a comma of its own wrapped
in braces, `{Times, serif}`.
It is substituted as a `var()` is, so `el.style` keeps it as written and only
its arguments are checked as it is parsed.
Its first argument is substituted and read as a `random()`'s sharing, and the
item is the one its base value picks out of them all: a `random()` of the same
key shares the base value, and one that names nothing is keyed by its own
place among the declaration's `random-item()`s, apart from the `random()`s'.
Only the item it picks is substituted, so another with a `var()` that has
nothing to stand for it is no matter, and an empty one is nothing.

**`if()`** (CSS Values 5): a value chosen by the first branch whose condition
holds,
`if(style(--size: big): 2rem; media(width < 40rem): 1rem; else: 1.5rem)`,
replaced when a `var()` is and with the same consequences — it works anywhere
in a value, a custom property's included, and one whose branches all fail
comes to nothing, which leaves its property `unset`.
A condition is `style()`, `media()` or `supports()`, with `not`, `and` and
`or` as `@media` has them.
`style()` asks the element's own custom properties: `--name: value`, which
compares the value as written but for white space at either end, so `1` is not
`1.0`; `--name`, set at all; `--name: initial`, set by nothing; and a range,
`--n > 2`, over numbers or dimensions in one unit.
`media()` is answered for the viewport, and a document that asks one is styled
again when the viewport moves, as one with a `vw` in it is; `supports()` as a
`@supports` block's condition is.
A branch that is no condition, or has no `:`, makes the declaration none as it
is parsed, and the one before it stands.

**`inherit()`** (CSS Values 5): the value the parent has, replaced when a
`var()` is.
`inherit(--depth, 0)` is the parent's custom property, or the fallback where
the parent has none, so `--depth: calc(inherit(--depth, 0) + 1)` counts how
deep an element is, and `--a: inherit(--b); --b: inherit(--a)` swaps two.
It also takes a property's name, and with no name at all the property it is
declared in, which is a step past the specification's custom properties:
`border-radius: calc(inherit() - 4px)` is the parent's radius less four
pixels, for a box nested in a rounded one.
What it finds is the parent's computed value as `getComputedStyle` writes it —
in CSS pixels, with a `width` its computed and not its used one, and a
shorthand of four sides or corners as one value where all four are one — so a
parent whose corners differ gives `calc()` four values, which make the
declaration nothing.
A property that has no such serialization (a `transform`, a `grid-template`)
finds nothing and falls back.
A name that is no property's makes the declaration none as it is parsed.

**Custom functions** (CSS Mixins 1): an `@function` rule declares one, and
`--name(…)` calls it anywhere a `var()` may be, replaced when a `var()` is and
with the same consequences — a call with no value leaves its property `unset`.

```css
@function --fade(--color, --to: transparent) {
  result: linear-gradient(to bottom, var(--color), var(--to));
}
.card {
  background: --fade(var(--brand));
}
```

A parameter may have a type, `--x <length>` or `--x type(<number> | auto)`,
and a default after a `:`; an argument that is missing, or not of its type, is
the default, and is no value where there is none.
An argument with a comma in it is wrapped in braces, `--first({a, b})`.
The body's descriptors are `result` and custom properties, which are the
function's locals, read in the order written with the last of each standing;
an `@media` block in the body holds more of them, and a `@supports` block is
read as the sheet's are.
In the body a `var()` finds a local, then a parameter, then what the caller
sees — the element's custom properties, or the locals of the function whose
body made the call — and a default reads the other parameters and what the
caller sees.
A `returns` type holds the result to it.
A call with more arguments than parameters, of a function nobody declared, of
itself however far round, or whose function has no `result`, has no value.
Where two `@function` rules have one name, the one in the stronger layer wins,
and the later of two in one; one under an `@media` block counts where its
query holds.
A function whose body, or whose rule, reads a media query makes a document
that calls it restyle when the viewport moves, as `media()` in an `if()` does.
Types are checked and not computed: an argument is handed on as written, so
`1em` is resolved where the result is used, against the element's own font.
A shadow tree's `@function` rules are not read: the document's are what a call
finds.

**CSS-wide keywords:**

- `inherit`
- `initial` and `unset` on any property
- `all`, which sets every property but `direction`
- `unicode-bidi` and the custom properties to one of them at its place in the
  cascade (CSS Cascade 4, 3.2).

`button { all: unset }`, the first line of many a reset, takes the UA sheet's
ground, border and control font off a button, as it does in a browser, and the
button is the page's to draw.
An author's `revert` takes the property back to what the UA sheet's rules give
that element, worked out the first time a declaration reverts (CSS Cascade 5,
7.3.3), and so does one in a `@position-try` rule:
`p { margin: 0 } p { margin-top: revert }` is the UA sheet's `1em`, and
`all: revert` takes every property `all` sets back so.
`revert` in the UA sheet is `unset`.
`revert-layer` takes it back to what the cascade layers under its own make of
it (7.3.6), worked out the same way: an earlier `@layer`'s declaration, or the
UA sheet's where none under it sets the property.
The `style` attribute and an animation's frames are layers of their own over
the author's, and an `!important` one drops what is between its layer's normal
and `!important` declarations with them.
What either goes back to is computed as the element's: its font for an `em`,
its custom properties for a `var()`.
Neither is worked out for an SVG shape's properties, nor for `zoom`.

**Colours:**

- the named colours, hex with three, four, six or eight digits, the system
  colours, and CSS Color 4's functions: `rgb()` and `hsl()` in either the
  comma or the space form
- `hwb()`
- `lab()`
- `lch()`
- `oklab()`
- `oklch()`
- `color()` in its predefined spaces.

They are read here and handed to the drawing context as `#rrggbb` or `rgba()`,
which every backend reads alike.
One outside sRGB is gamut mapped into it, as CSS Color 4, 13.2 has it, where
Chrome clips each channel: its chroma in OkLCh is brought down until clipping
what is left moves it by less than one just noticeable difference (0.02 in
deltaEOK), so its lightness and hue stand.
`color(display-p3 1 0 0)` is `#ff0b0c`, and `color(srgb 1.2 0.5 -0.1)`
`#ff9f6b` where clipping made it `#ff8000`; colorjs.io's CSS gamut mapping
comes to the same, to the level.
A canvas maps a colour into its own colour space, so a `display-p3` canvas
keeps what is in P3's gamut and maps the rest into it.
What a page reads back is not mapped: `getComputedStyle` reads the colour as
its computed value keeps it, and `rgb()`'s channels are clamped as they are
parsed, as is a sum of colours an animation adds past the gamut.
A `lab()`, `lch()`, `oklab()` or `oklch()` at either end of its lightness is
white or black whatever its chroma, and so is one within a millionth of the
range of an end.
`color-mix()` mixes in any of the spaces above, premultiplied, so a colour
mixed with `transparent` keeps its hue: Tailwind 4's `bg-blue-500/50` is
written that way; with no space named it mixes in `oklab`.
A percentage may be a math function that comes to one, clamped to 0% to 100%:
`calc(var(--focus) * 100%)`.
A component that is `none` on one side takes the other's, and on both stays
`none` (CSS Color 4, 12.2), as a grey's hue does.
`contrast-color()` (CSS Color 5) is white or black, whichever has the greater
WCAG 2.1 contrast against the colour it is given, as Chrome and Safari choose.
A relative colour (CSS Color 5) takes another colour into any of the functions
above and reads its channels by name, each one kept, swapped, set or worked
out with `calc()`: `oklch(from var(--brand) calc(l + 0.1) c h / 50%)`.
The names are numbers in the function's own range (`r` up to 255, `s` and `l`
up to 100, a hue in degrees), and an alpha left out is the origin's.
`alpha()` (CSS Color 5) is the colour after `from` with only its alpha set,
`alpha(from var(--brand) / 50%)`, in which `alpha` is the origin's:
`calc(alpha * 0.25)`.
As in Chrome, the slash and its alpha are not optional, an alpha is clamped to
0 and 1, and the colour keeps its own form, a `color(srgb …)` for a legacy
colour and an `oklch()`, a `lab()`, a `color()` space or a mix's for the rest.
A mix, a contrast or a relative colour with `currentColor` in it is worked out
where the colour is used, so it inherits as itself and an element with another
colour works it out again.
A channel of any colour function may be a math function — `calc()`, `min()`,
`max()`, `clamp()` — of numbers, of percentages or of angles, one of the three
throughout: `hsl(140 clamp(30%, 45%, 60%) 42%)`.

What `getComputedStyle` reads of a box is what layout used, for a `::before`
and an `::after` as for an element: `width: fit-content` and
`margin-left: 10%` read in pixels, a percentage worked out against what the
box was laid out in, a track of a grid or the block an absolute box is placed
in, and an `auto` margin of a block in the flow or of a flex item as the room
it came to: a flex item's its share of what its line leaves free along the
line, and what it leaves of its line across it, and none where there is none.
One with no box — `display: none` or `contents`, no `content`, under an
element that has none — reads as its rules compute it, and but for
`display: contents` its `transform` reads `none`.
An inline box has no rectangle of its own, so as in Chrome its percentage
margins, padding and offsets stay percentages.
The first frame `getKeyframes()` makes up reads margins and padding as Chrome
does, a length as written and a percentage off the box as an animation has
moved it, and takes everything else as computed, as though it had no box, and
a `::before` a dragged width set aside reads as its rules compute it, its box
being a width ago.
An absolute box placed against an inline box reads the insets it was placed
by, in the padding box around that box's fragments; one with nothing in it is
as high as a fragment and has no width where it is on a line, and is of no
size where it is on none.
One read is still not Chrome's: Chrome reads a length in sixty-fourths of a
pixel, so the third of a line it shares out reads `23.3281px` there and
`23.333px` here.

A few reads around a box are still not Chrome's.
What an `<svg>` draws, what `content-visibility: hidden` holds, a canvas's
fallback and a `::before` of `display: contents` have a box in Chrome and none
to read here, so their `transform` reads the list it computes to where Chrome
reads a matrix.
`transform-origin` and `perspective-origin` read nothing, and are left out of
the frame `getKeyframes()` makes up.
`commitStyles()` writes margins and padding as they compute, where Chrome
writes what `getKeyframes()` reads.
And a `::before`'s frame reads the style an animation has moved, so a length
under it reads the animated value, where an element's reads its own.

A computed style a page enumerates, `Array.from(getComputedStyle(el))` or by
index, lists the element's custom properties after its longhands, each that has
a value, its own, those it inherits and a registered one's initial value, in
order of their names; they are asked for only as a page enumerates it.
What `getComputedStyle` reads of a shorthand is its longhands as they resolve,
written as Chrome writes them, by `getPropertyValue('border-top')` and
`.borderTop` alike.
So `margin` reads the used margins where `margin-top` does, `15px 80px` or
`40px` for a `10%`, and the `10% auto 3px` it computes to under
`display: none`.
It reads `''` where its longhands cannot be said in it: `border` where the
four edges differ, `border-block` and `border-inline` where their two do,
`rule` where the column's and the row's differ, `font-variant` for
`font-variant-ligatures: none` beside anything else, and `font`, `animation`,
`animation-range`, `scroll-timeline` and `view-timeline` as each has always
read.
A shorthand is no item of the list, which is of longhands, since a page that
copies a style item by item, as html2canvas does, would set it over them.
Chrome lists `text-decoration` and `font-variant`, so those are items here
too.

Answered so: `margin`, `padding`, `inset`, `border-width`, `border-style`,
`border-color`, `border-radius`, `corner-shape` and its sides' and logical
sides' shorthands, `scroll-margin` and
`scroll-padding`, the `-block` and `-inline` pairs of each of those that a
flow has, `border` and its eight edges, `outline`, `overflow`, `gap`,
`grid-gap`, `border-spacing`, `flex`, `flex-flow`, `place-content`,
`place-items`, `place-self`, `grid-row`, `grid-column`, `grid-area`,
`list-style`, `background`, `columns`, `column-rule`, `row-rule`, `rule`,
`transition`, `animation`, `animation-range`, `scroll-timeline`,
`view-timeline`, `position-try`, `container`, `text-wrap`, `text-box`,
`text-decoration`, `font-variant` and `font`.
`animation` and `transition` take their lists in turn as far as their names
go, so `animation-name: a, b; animation-duration: 1s` reads `1s a, 1s b`.

Two limits.
`grid` and `grid-template` read as nothing, since a grid's tracks resolve to
what a layout came to and a box does not say.
So do `mask` and `border-image`, whose images a style keeps in no form a page
can read, and what a style holds nothing of: `offset`, `marker`, the `text-emphasis` shorthand and `font-synthesis`, the
`corner-*-shape` pairs, and the `-webkit-` spellings.

What `getComputedStyle` reads back for `color`, `background-color`, the
borders' colours and `outline-color` is the computed value CSS Color 4 (15)
and 5 say, which keeps the space a colour was written or mixed in: a legacy
sRGB colour — a name, hex, `rgb()`, `hsl()`, `hwb()`, a `contrast-color()` —
as `rgb()` or `rgba()`; `lab()`, `lch()`, `oklab()` and `oklch()` as
themselves, their calculations simplified, a lightness within its range and a
hue in a turn; `color()` with its channels unclamped; a mix in the space it
was mixed in — `color-mix(in srgb, red, blue)` is `color(srgb 0.5 0 0.5)`, a
mix in `hsl` or `hwb` `color(srgb …)` — and a relative `rgb()`, `hsl()` or
`hwb()` as `color(srgb …)`, the others in their own function; and `none` kept
wherever it is, in a legacy function's own form.
A colour an element inherits, and `currentColor`, read as the colour they are.
Drawing is as it was: what the context is handed is sRGB, and a style keeps
the colour as written beside it (`colorSource`) only where it is no legacy
colour, for this.
A colour an animation or a transition is part way through reads as `rgb()`.
A `contrast-color()` set through `el.style` is kept with its colour's
calculations simplified, `calc(1 + 1 / 1)` as `calc(2)`.

`getComputedStyle` reads the flex and alignment properties as Chrome does,
which is not always what they are laid out by.
`align-items: start` is laid out as `flex-start` and reads `start`;
`safe center` reads as it was written; a `-webkit-box` and its items read the
flex properties written on them, though `-webkit-box-orient` and
`-webkit-box-flex` lay them out; and a position option that flips a box reads
its `align-self` or `justify-self` turned over, `start` as `end`.
A number reads as Chrome prints one, to six figures and with an exponent past
them, so `flex-grow: 1000000` is `1e+06`, and `order`, an integer of 32 bits,
reads the same way, which makes the largest `2.14748e+09`.
Some longhands are still answered by nothing, or by something else: what a
style holds no more of than layout needs, such as `overflow-wrap: anywhere`,
`break-inside: avoid-column` and `aspect-ratio: 16 / 9`, and what takes a list
or a function to write out, such as the background's layers, `box-shadow`,
`filter` and the grid's templates.
`outline-offset` reads with the focus ring's gap added where `outline-style`
is `auto`, `object-position: left top` as `0px 0px`, and `unicode-bidi` on a
block as `normal`.

A system colour (CSS Color 4) is the palette's where the element's colour
scheme is the palette's — `Canvas` its ground, `CanvasText` its text,
`LinkText` and `AccentColor` its accent, `ButtonFace`, `ButtonText` and
`ButtonBorder` its controls', `GrayText` its muted text — since the palette is
this renderer's platform, and Chrome's in the other scheme, in an SVG image
and for the ones the palette has none of.
The deprecated ones are the colours they are the same as.
`light-dark()` takes its first colour where the element's colour scheme is
light and its second where it is dark (CSS Color 5), in any value a colour
stands in, a custom property's included.
The scheme is the element's `color-scheme` resolved against the react-x11
palette's in force, which stands for the reader's preference: `light dark`
follows the palette, `light` or `only dark` holds whatever it is, and `normal`
— the initial value — is the palette's own, since the palette is this
renderer's default look, unless the host names another with
`defaultColorScheme`.
A host that shows the web names `'light'`: every browser draws a page that
names no scheme light, on white, whatever the reader prefers, and Zen Garden
215, which names none and leaves its canvas bare under a panel of 90% white,
came out grey over a dark palette's ground.
The palette still answers `prefers-color-scheme` and the scheme `light dark`
takes there, since those are the reader's preference.
A page's `<meta name="color-scheme">` is its root element's `color-scheme`
where no rule sets one, as HTML has it.
Where the root element's scheme is the palette's, the document is drawn on the
window's own ground in the palette's colours, as an unstyled one always is.
Where it is the other — a page that is `color-scheme: light` under a dark
palette, as a Docusaurus site is until its script runs — its canvas is opaque,
in that scheme's `Canvas` colour, which is what CSS Color Adjust gives an
embedded document whose scheme is not its embedder's; and the text and the
links the page does not colour are a browser's for that scheme, black on white
with `#0000ee` links or white on `#121212` with `#9e9eff`.
So a page that sets dark text on no background is read on white, whatever the
window is.
Its form controls are a browser's in that scheme too (see [Forms](#forms)).
The rest of what the palette gives stays the palette's: the UA sheet's borders
and rules, and the shape of a control's widget.

**Selectors:**

- everything [css-select] supports — combinators, attribute operators
- `:nth-child(an+b)`
- `:not()` — plus `:hover`, which is answered from this renderer's own pointer
  state.

`:focus`, `:focus-visible` and `:focus-within` are answered from what holds
the focus: no element of the document takes it itself — a control's widget
does, beside it, and a text field's says so (see [Forms](#forms)), and a link,
a button or a summary has a box that takes it for it (see [Focus and the
keyboard](#focus-and-the-keyboard)) — so Wikipedia's skip link, hidden with
`:not(:focus)`, shows when Tab reaches it.
`:target` is the element the fragment of the document's URL names —
`baseUrl`'s, see [Base URLs](#base-urls) — and the one an SVG image's URL
names by its.
What a form control's state answers is in [Forms](#forms).
`:dir()` reads the nearest `dir`, a `dir="auto"` or a `<bdi>` by its first
strong letter, and `:state()` what a custom element's
`ElementInternals.states` holds.
`:blank` and `:local-link` are refused, and take their rule with them, as all
three browsers refuse them.
Specificity is Selectors 4's: `:where()` counts nothing, `:is()`, `:not()` and
`:has()` count the most specific selector in their list, and
`:nth-child(2n of .a)` a class and the most specific in its list, so a
library's `.prose :where(p)` is a class and gives way to a page's `.intro p`.
Escapes are read wherever they stand, so a Tailwind class such as `md:flex`,
written `.md\:flex`, matches, and a space an escape makes part of a name stays
part of it at the end of a selector: `#\ ` is the element whose id is a space.
A `class` is split at ASCII white space alone, as HTML splits it, so a name
with an em space or a no-break space in it is one class, and `.f\2003g`
matches it — css-select refuses a `~=` word with any of JavaScript's white
space in it, so such a class is asked another way.
`:empty` is an element with no children but comments, as every engine has it:
white space makes one other than empty, where css-select takes the Selectors 4
draft's reading, which none ships.
`:has()` is read as Selectors 4 has it, where css-select reads it otherwise:
what an entry starts at is inside the element, so `.a:has(.a .b)` wants an
`.a` in it, a selector in a function in it is the document's, and a `:scope`
in it is the query's.
A group with a selector in it that is not one — an unknown pseudo-class, a
name that starts with a digit — is dropped whole, as CSS 2.1 drops it.
Rules nest (CSS Nesting 1): a rule inside a rule's block is relative to it,
`&` standing for it and a selector without one a descendant, and an `@media`,
`@supports` or `@layer` inside one holds for the same element, which is how
Tailwind 4 writes its `hover:` and `md:` variants.
`@media` width, height, `prefers-color-scheme` and `prefers-reduced-motion`
queries are evaluated, widths and heights in Media Queries 4's ranges,
`(width >= 48rem)`, as well as `min-width` and `min-height`, a `calc()` in a
value too — the height is the viewport's, and a document that asks it is
styled again when it moves, as one with a `vh` is.
`device-width` and `device-height` are the viewport's too: they are the size
of the screen a page is shown on, which a browser may answer with its
viewport's, and a document drawn into an element has no screen of its own, so
a phone sheet under `(max-device-width: 700px)` applies where the element is
that narrow and not otherwise.
A frame's document the page's realm holds is answered with the page's, which
its `screen.width` reads, and not with the frame's: a frame's `device-width`
is the screen's, as the page's is, and its `device-aspect-ratio` the same.
A size in a viewport unit, `(width: calc(200vh + 5em))`, is measured as the
query is matched, the viewport it is matched at its `vw` and `vh` and the
initial font its `em`, and a size in the boolean context holds where it is
not nought, so `(height)` fails in a frame of no height.
A size in a container unit is measured the same way, as the small viewport's,
since a media query has no container (CSS Conditional 5, 3.4): `100cqw` is
`100vw` there, and `100cqh` `100vh`.
A media query list a page reads — `matchMedia(q).media`, a `MediaList`, a
`@media` rule's `conditionText` — is as CSSOM serializes it (`media-text.ts`):
a feature `(name: value)`, a ratio `1 / 3`, a range with a space either side
of each operator, `all and` before a condition left out, and a query Media
Queries 4's grammar does not take, `only (orientation)` or `not and`, as
`not all`.
The scheme is the react-x11 palette's in force, so a
`<ThemeProvider colorScheme>` above the element answers it and a desktop that
switches schemes re-cascades the document.
The orientation and the aspect ratio are the viewport's too, and follow it;
the resolution is the display's scale, so a page's high-DPI rules hold on a
retina panel and not at one dot to the pixel.
`prefers-reduced-motion` is the desktop's setting, as a browser follows it:
core's `useSystemAppearance().reducedMotion`, which reads macOS's Reduce
motion, GNOME's and GTK's animations switch and the desktop portal's — the
setting core's own animations stop under.
A desktop that has not asked for less motion gets a page's animations under
`(prefers-reduced-motion: no-preference)`; one that has gets its `reduce`
branch, and a switch in the accessibility settings restyles the document, as a
palette switch does, over the sheets it has already parsed.
`reducedMotion` overrides it — a preference the application keeps of its own,
or a capture that must not depend on the machine — and
`createRoot({ desktop: { appearance: false } })` stops the desktop being asked
at all, which answers `no-preference`.
`animate={false}` is not an answer of `reduce`: it holds the animations at
rest rather than asking for fewer (see Animations, above).
The rest are a desktop screen's with a mouse — `hover` and a `fine` pointer,
eight bits of colour, no contrast or colour preference forced, and no
scripting, since nothing here runs one.
A query is read by Media Queries 4's grammar: `or` joins features as a comma
joins queries, `(max-width: 600px) or (min-width: 900px)`, a `not` holds on
the other side of what it negates, so `not (max-width: 600px)` holds past
600px and Tailwind 3's `not all and (min-width: 640px)` short of 640px, and a
condition may sit in parentheses inside another.
All of them are answered live and restyle as the viewport crosses them.
A query that mixes `and` and `or` at one level, or puts a `not` before more
than one feature, is no query, and holds nowhere.
A feature nothing knows, or a value its feature does not take — a size that is
no length, `(min-width: 0\0)` — is neither true nor false, as Media Queries 4
has it: it holds nowhere under a `not` as well, and
`(unknown: 1) or (min-width: 600px)` holds where the width does.

**Container queries** (CSS Conditional 5): `container-type`, `container-name`
and the `container` shorthand, and `@container` rules, nested in a rule or
around one, as `@media` nests.
A rule under one holds where its query holds of the element's query container:
the nearest ancestor in the flat tree of the name the rule gives, if it gives
one, and that is a size container of the axes its features read — `width`,
`inline-size`, `height`, `block-size`, `aspect-ratio` and `orientation`, in
the plain, `min-` and `max-` forms and Media Queries 4's ranges — under `not`,
`and` and `or`.
A `::before` or an `::after` asks its own element first, and the element never
asks itself.
A container in a vertical flow is measured on the page, its height its inline
size in `vertical-rl`, though its frame lays it out across.
A query's lengths are measured against the container's content box, and its
`em` is the container's own; its `cqi` and the other container units are those
of the container's own nearest size container, since no container is its own,
so `(width < 40cqw)` is asked again when a layout moves the box around the
container; and its `rem` and `rlh` are the root's, which a change of the
root's font size or line height reaches wherever the element is.
`style()` asks a container's custom properties as `if()` does (see `if()`), of
any element, since every element is a style container.
Where none is the container a query asks for, the query holds nowhere.
A query is answered for the size the last layout gave its container, and the
document laid out again where an answer moved: four times, and on past that
while each layout's answers move only inside the containers the one before
moved, so fifty containers each sized by the query on the one around it come
out each a pixel narrower; past the four, a layout whose answers move for an
element moved before, or one around it, is the last.
A feature in parentheses that no query knows, `(foo: bar)`, and a function
that is none, `foo(bar)`, are a `<general-enclosed>`: the prelude is valid,
and a query with one in it selects no container, as Chrome has it, so it holds
nowhere even under an `or`, and a query after it in the list may hold.
A prelude the cascade refuses — `name screen`, a stray comma — is no rule in
`cssRules` either.
A `CSSContainerRule` has its `conditions`, each a name and a query, and
`containerName` and `containerQuery` where it has one condition; it writes a
size feature as a media feature is written, `(width = 100px)`, its name in
lower case.
In a container query a range's sides are any values of one type, their math,
`var()`, `attr()` and `env()` worked out: numbers, lengths in the container's
units — a zero with no unit is one — angles, times and resolutions, so
`1px <= 1em` and `3turn > 3deg` hold.
A property registered as a `<length>` or a `<color>` (`@property`) is compared
as one, so `--gap: 0.5em` holds of a `10px` gap in a `20px` font, and a colour
as the colour it computes to, however it is written — `white`, `#fff` and
`contrast-color(#000)` are one — a `light-dark()` by the container's scheme;
`initial` is a registered property's initial value, `inherit` the value the
container takes from its parent, and `unset` `inherit` — or `initial`, for a
property registered not to inherit.
A value's `!important` asks nothing more, a `var()` that comes to nothing
matches a property nothing set, and `revert`, `revert-layer` and `revert-rule`
match nothing.
What is no feature at all — a stray `;` or `!`, a function where a name should
be, a range pointing both ways — is unknown, so neither it nor its negation
holds.
`container-type: inline-size` applies inline-size containment and `size` size
containment, both with style containment, and makes the box a formatting
context of its own: it holds its floats and keeps its children's margins.
It is no containing block for what is positioned in it, as in Chrome.
A container whose box takes no size containment — an inline box, a table or a
cell, an element of no box, `display: contents` — is still the container a
query finds, and its size features are unknown, so `(width > 0) or style(--x:
1)` answers by its custom property and a query of the next container out is
not asked.
Whether the box takes it is read from its style first, so a container that
turns inline answers so for what is under it in the same restyle.
A name may be a dashed identifier (`--root`).
A `sibling-index()` or a `sibling-count()` in what a query compares, a size
feature's length or a `style()` value, is the container's place among its
siblings, not the element's that asks.
A script's change to a container's custom property is what its `style()`
queries read straight after.
`cqw`, `cqh`, `cqi`, `cqb`, `cqmin` and `cqmax` are hundredths of the nearest
size container's content box that has the axis, or the viewport's where none
has.
A container unit passes over a container whose box takes no size containment,
to the next one out.
`inline-size` and `block-size` in a query are the container's own axes, so in
a vertical writing mode `inline-size` is its height, and an `inline-size`
container there answers for its height alone: a query of its `width` goes to
the next container out.
`cqw` and `cqh` are a width and a height, from the nearest container that
answers for that axis, and `cqi` and `cqb` the element's own inline and block
axes, or the container's in a query's prelude.
A container's size is layout's, so a query is answered for the size the last
layout gave its container: the first layout of a document whose queries hold
is followed by a second, for the elements they answer for, and each level of
containers whose size a query moves adds one more, up to four.
A size container beside floats only moves forward through those: each lays it
out no higher than the one before put it, so a container the floats leave less
room lower down, whose queries make it shorter there, stays there and is not
placed back at the top, wide and tall again.
See [the decisions](#the-decisions).

**Scroll-state queries** (CSS Conditional 5): `container-type: scroll-state`,
alone or beside a size type, makes an element answer `scroll-state()`, which
takes no containment.
`stuck: top` — or `right`, `bottom`, `left`, or a logical edge — holds where
the container is a sticky box its sticky offsets move towards that edge of
what scrolls it; it holds neither at rest where the flow has it nor for a box
not sticky.
`scrollable` holds for an edge a scroll container can still be scrolled
towards — or `x` and `y` for either side — and for the root element, the pane
the document is in; `scrolled` for the way it was scrolled last, so a header
can hide as a page scrolls down and come back as it scrolls up.
Each in a boolean context holds for any, and `none` for none.
`snapped` is only ever `none`: nothing here snaps.
A scroll moves no layout, so after one the answers are asked again, and the
elements whose answers changed are styled again, as after a layout that moved
a size container; the pane's scroll is noticed at the paint that draws it, and
the restyle comes after that paint.
A fragment has no root element for the root's states to answer for.

**Anchor positioning** (CSS Anchor Positioning 1 and 2): `anchor-name` on any
box, and on an absolutely positioned one `position-anchor`, `anchor()` in an
inset — a name or the default anchor, a side (`top`, `right`, `bottom`,
`left`, `center`, `start`, `end`, `self-start`, `self-end`, `inside`,
`outside`) or a percentage across the anchor, and a fallback — and
`anchor-size()` as a `width` or a `height`, each alone or among the terms of a
`calc()`, a `min()`, a `max()` or a `clamp()`:
`top: calc(anchor(bottom) + 8px)`,
`left: calc((anchor(left) + anchor(right)) / 2)`.
A call with no anchor and no fallback makes the property `auto`.
A fallback is a length or a percentage, and a math function that comes to a
bare number, `calc(0)`, is neither; it may hold calls of its own,
`anchor(--a top, anchor(--b top))`, which find their anchors in turn.
What a box inherits of an anchored box's insets and sizes is the length its
anchor functions, or the position option it was placed by, came to, which
`getComputedStyle` reads too, and a box placed in a `position-area` has its
insets read against the area's cells.
An `anchor()` is no value of a custom property registered with a syntax, which
is as though `unset`.
An animation of an inset or a size with an `anchor()` or an `anchor-size()` at
either end runs between where each end puts the box, the two mixed as a math
function of their calls, `calc((1 - p) * (a) + p * (b))`, which layout
resolves; a length an animation runs takes the place of the element's own
`anchor()` while it runs.
A transition of an inset or a size runs between the lengths its `anchor()` or
`anchor-size()` comes to (3.2), so it starts when that length moves — the
anchor moved, a name moved to another element, the box's default anchor
changed — and as the box takes a position option or leaves one, which the
value as written says nothing of.
It runs on a timeline of its own, whose frames lay the document out, and
`getComputedStyle` reads the length it has come to; `getAnimations()` does not
list it.
`position-area` places the box in the cells of the 3×3 grid the anchor makes
of its containing block — its outer lines the containing block's edges, or the
anchor's where it reaches past them — physical, logical or `span-` keywords,
one or two of them.
The cells are the containing block its insets are against, every `auto` inset
and margin is nought, and `normal` alignment aligns it in what its insets
leave towards the anchor, or centres it on the anchor where an axis takes all
three tracks; one inset alone places it against that inset.
`justify-self` and `align-self` align it there instead, and `anchor-center`
centres it on its default anchor anywhere, its `auto` insets and margins
nought, as wide as its content in what its insets leave.
Outside a position area, the two align any absolutely positioned box between
two insets neither of which is `auto`, where neither margin is, sized to its
content there (CSS Position 3, 4.3): `start`, `end`, `center`, and
`anchor-center` with no default anchor; a baseline at the start and a last one
at the end, as it shares one with nothing; and `self-start` and `self-end` at
the box's own start and end.
In a `vertical-lr` containing block the block axis starts at the left.
`left` and `right` are the page's sides in any direction, and `flip-start`
takes them to the end of the block axis they come to, `self-start` or
`self-end` by the box's own writing mode.
A box too big for where it is aligned is held inside its containing block as
far as it goes, covering what its insets leave (CSS Box Alignment 3, 4.4.1.2),
and at its start where it is larger still: its right, where the inline axis
runs from the right.
For a box in a `position-area` that is its original containing block (CSS
Anchor Positioning 1, 4.1), the one before grid placement: a grid item takes
its cells of its grid area, and is held only within the grid, so one whose
anchor is past its grid area stays on the anchor's edge.
`justify-self` and `align-self` read `anchor-center` back from
`getComputedStyle`.

`position-try-fallbacks`, and the fallbacks of `position-try`, are tried where
the box's margin box overflows its inset-modified containing block, or its
insets go past each other and leave it no room: the tactics `flip-block`,
`flip-inline` and `flip-start`, and `flip-x` and `flip-y` across and down,
alone or combined, a `@position-try` rule by its name (its insets, margins,
sizes, self-alignment, `position-anchor` and `position-area`), and a
`position-area`.
A rule's declarations are a cascade origin of their own (4.2, the position
fallback origin): over the element's normal declarations, its `style`
attribute among them, and under its animations, its transitions and every
`!important` declaration, so an option's style is the element's cascaded again
with them in it.
An `!important` declaration in the rule is invalid and dropped, and so is a
rule whose prelude is not one dashed name.
Of the rules of a name, the latest in the highest cascade layer is the one it
names, a rule in no layer over every layer's.
The box keeps the option it was last placed by while that fits — its last
successful position option, kept by element across layouts and builds, and
forgotten where its `position`, its default anchor or its options change — and
tries each other where it does not, its own first, keeping the first that
fits, or the one it had where none does.
`container-type: anchored` makes the box answer
`@container anchored(fallback: …)` for what it holds: the option it took,
written as in its list and matched word for word, `none` where it took none,
and any option in a boolean context.
A `position-area` is matched by where its cells are on the page, each logical
keyword read against the writing modes the box was placed in, and `any`
matches what is on its axis — written, or left out beside a keyword of one
axis.
Such a container is style-contained, as a size container is, and
`getComputedStyle` reads its `container-type` in the order the grammar has; an
`@container` rule's `conditionText` writes an `anchored()` query as CSSOM
serializes one.
A computed style reads `translate`, `rotate` and `scale` as they compute.
That answer is layout's, so as for a size query, a layout that changes it
restyles what it holds and lays the document out again.
An anchor is the last box with the name that is not the positioned box or
inside it and is laid out before it (2.3): inside its containing block, and,
where the anchor's chain of containing blocks reaches the box's through an
absolutely positioned one, that one before the box in the tree; an inline one
by the rectangle around its fragments, and one in columns by the rectangle
around its pieces.
`anchor-scope` keeps a name to the boxes inside the element that scopes it,
and a box is placed against where its anchor's relative offset moved it, and
its transforms and those of the boxes around it up to the box's containing
block: the rectangle around where they draw it, seen in a `perspective` around
them, and a transform that changes in place, an animation's among them, places
the box again.
A box with `transform-style: preserve-3d` is drawn flat here, and so is an
anchor in one.

A scroll moves a box with its default anchor where it scrolls the anchor and
not the box (3.3), on each axis the box is placed against the anchor — an edge
of what it is placed in that is the anchor's, a `position-area` or
`anchor-center`: a scroll container's scroll, and the pane's, for a box fixed
to the viewport anchored in the document and for a box in the document
anchored to one fixed to the viewport, which lays nothing out.
A box anchored to such a box, or to something in it, follows it as a chain, on
the axes both follow on, from its first layout.
What is in such a box and positioned against something outside it — a fixed
box in a fixed box — is not moved with it, and follows its own anchor alone.
A page's own scroll that the pane cannot take yet, since it has not measured
how far the document reaches, is the scroll such a box is placed at, as a
browser has it at once.
A scroll in a container a transform scales or turns, and a sticky box's move
in one, moves the box as far as the transform carries it on the box's page.
A box with options is laid out again in the next frame wherever such a scroll
moved its anchor, fitting or not: its options are determined at each
rendering, which is an anchor recalculation point (3.3, 6.5), so its cells
come to what the anchor leaves where it is now and the options are tried
there.
A box held inside its containing block over an edge of its cell that moves
with the anchor — an area too small for it — still overflows wherever a scroll
takes the two, so `no-overflow` keeps it hidden through the refit at the paint
after the layout that placed it.
An element that stops being rendered forgets the option it was last placed by,
and one shown again is placed by its own style first (6.5.1.1).
What a box is placed by becomes its last successful option at a paint, and not
at one made while the parse waits at a script it met: a browser has rendered
nothing of the document by then, so the option a script's read placed the box
by is nobody's, and once the script has changed the page the box is placed
from its own style again.
An inline anchor broken around a block is all of it: the rectangle around each
of its pieces' fragments and the line the block is on, as wide as the
anonymous block around it is, as Chrome and Firefox take it (2).
`position-visibility` hides a box, with all it holds, where its default anchor
is cut away entirely by a box that clips between the two, or by the viewport
for a box fixed to it whose anchor the pane scrolls (`anchor-visible`, the
initial value) — on the axes it follows the anchor on, as Chromium has it —
and where it overflows its inset-modified containing block (`no-overflow`); a
scroll that changes either hides or shows it in the frame it scrolls.
Focusing what is in a fixed box scrolls the pane for none of it, and for a
fixed box anchored to something the pane scrolls only on the axes it follows
that anchor on.
A box with a default anchor whose containing block is a scroll container's is
placed in its scrollable containing block (CSS Position 4, 2.1): the padding
edge of all it scrolls, but for the relative offsets and the transforms of
what it holds and what is out of the flow.
One past what its containing block shows is held, as `normal` and `start` and
their kin hold it, no further than the scroll can reach (CSS Box Alignment 3,
4.4.1.2): without end on the side a scroll container's, or the document's,
scroll goes, and for a box fixed to the viewport anchored in the document,
over the initial containing block and the root's margin box.
`safe` and `unsafe` before `normal` are not taken, as Chrome takes neither.
`position-visibility` takes the names it has now, `anchor-visible` and
`anchor-valid`, and reads the plural ones it had first as them.
A page reads an `auto` inset that a `position-area` or `anchor-center` places
a box against its default anchor by as `0px`, as the box is placed (3.1, 4.2),
and a box cut into a multicol container's columns has its insets read where
the strip had it.
A CSS-wide keyword in a `@position-try` rule takes an inset back whole, the
`anchor()` in it with it, and `position-try-order` sorts the base style with
the options, the last successful one alone kept ahead of them.
`getComputedStyle` reads a `::backdrop`'s style, at that moment where a
transition or an animation of its element's runs, as it reads a `::before`'s,
and not at the last frame, and the option's where a position option placed it;
one of an element in no top layer, which has no box, reads the style it would
be made with, inheriting from its element, as Chrome answers for it, so an
`attr()` the element sets reaches it.
A box an option placed reads the option's insets where both sides of an axis
are lengths.
A `<style>`'s or a `<link>`'s sheet a script disables (`sheet.disabled`) is
out of the cascade until it is let be.
`anchor-valid` hides a box that refers to its default anchor — an `anchor()`
or an `anchor-size()` that names none, a `position-area`, `anchor-center` —
where it has none; one that names its anchors refers to those.
`no-overflow` hides a box that overflows its containing block whether or not
anything anchors it.
`position-anchor: match-parent` takes the default anchor of the parent
element, or of a pseudo-element's originating element, where that is
absolutely positioned and the anchor is acceptable for the box.
An `anchor-scope` on a `display: contents` element scopes what it holds, and
an anchor in a block inside an inline containing block is inside it, as its
element is.
A box follows a scroll on an axis only where its default anchor and the
anchors it is placed against share the nearest scroll container for that axis,
and a container whose `overflow` is `clip` on one axis beside a scroll on the
other is a scroll container on the other alone, as Chrome has it: what it is
scrolled across is no scroll a box follows.
A scroll container in a vertical writing mode is scrolled, and read, in the
page's axes, from its right in `vertical-rl` (`scrollLeft` negative), whatever
axes its frame lays it out in.
Not done: each anchor reference's own remembered scroll offset — a layout
takes every anchor where it is scrolled to then — and a root in a vertical
writing mode whose viewport a box is placed in (WPT's
`anchor-scroll-position-try-007` to `010`).

A script's `el.style` takes each of these properties only as its grammar has
it, in canonical form — `anchor()` and `anchor-size()` with the name first,
each only where it may be, a math function around them simplified as CSS
Values 4 serializes one (`calc((anchor(top) + anchor(bottom)) / 2)` is
`calc(0.5 * (anchor(top) + anchor(bottom)))`, `calc(anchor(left) + 10%)` is
`calc(10% + anchor(left))`), and a `position-area` with its horizontal or
block keyword first — keeps `position-try` as its two longhands, and
`getComputedStyle` reads all of them, a `position-area` of block and inline
keywords said with `start` and `end`.
A `@position-try` rule is a `CSSPositionTryRule`, its `name` as written and
its `style` a `CSSPositionTryDescriptors`: its declarations of the properties
the rule takes, in order, an attribute for each by its name and in camel case
and none for any other, which a page sets — with `setProperty`, by attribute
or by `cssText` — and the rule is written again in its sheet, which the
document is styled by.
The descriptors are a `CSSStyleDeclaration`, its members inherited, and
neither interface can be constructed by a page: each attribute is named,
enumerable and refuses what is not an instance, as Web IDL has it.

An `@page` rule is a `CSSPageRule`, though nothing here is printed.
Its prelude is a list of page selectors (CSS Paged Media 3, 4.1), each a name
written as it was and its pseudo-pages, `:first`, `:left`, `:right` and
`:blank`, lower-cased, joined by `, `.
One that is no such list — `@page :visited`, `@page -3`, `@page a,` — is no
rule in `cssRules`, `insertRule` refuses it, and `selectorText` keeps what it
was where it is set to one.
Its `style`, a `CSSPageDescriptors`, holds `size` and `page-orientation` by
their own grammars, `size` written with its page size first and a `portrait`
left out, and the properties of the page context — its margins, padding,
border, background and outline, the colour and font it is drawn in — as any
block holds them, a shorthand as its longhands.
`page-orientation` is a descriptor and no property: an element's style and a
style rule take no value of it but a keyword every property takes.
A page-margin rule, `@top-left` and its kin, is in no list of rules, in an
`@page` or anywhere else, and `insertRule` refuses one.

`@import` goes through the resource seam, its media queries kept as the
conditions of what it imports, and a `<link>`'s or a `<style>`'s `media`
attribute as the conditions of its sheet.
Cascade layers are read (CSS Cascade 5): `@layer a, b;` fixes their order, the
document's across all of its sheets, and a rule in a later layer wins over one
in an earlier layer whatever their specificity, a rule in no layer over both,
and the other way round for `!important`.
Tailwind 4 writes all of its CSS in four of them.

**Not implemented:** the parts of CSS grid above,
`transform-style: preserve-3d`, forced breaks, and a table in one broken
between its rows — it goes to the next column whole, and a box a break falls
inside casts no shadow — conic and repeating gradients, and the font
properties of `::first-line`.
A `<col>`'s or a `<colgroup>`'s borders are drawn only where the table's
collapse.
A percentage `height` resolves where the containing block's height is set, and
on an absolutely positioned box.
The initial containing block is the viewport: the box that scrolls the
element, where one does — a browser's page area, under its tabs and its
toolbar — and the window where nothing does, since the element sizes to its
content.
So `html, body { height: 100% }` is a viewport tall and `bottom: 0` with
nothing positioned around it is the viewport's bottom, as in a browser — and
in a page that writes a `<body>` and no `<html>`, as most begin
`<!DOCTYPE html><title>`, where the root element is the `<html>` HTML implies
around the body and its percentage height is of the viewport as a written
one's is.
The document is as tall as what overflows its root, so nothing longer than the
viewport is cut off — an inline element's padding and border below its line
among it, as a browser counts them, where nothing clips them.
The root's `overflow` is the viewport's, and so is the `<body>`'s where the
root's is `visible`, and the element it came from is `visible` itself (CSS
Overflow 3, 3.3): `html { height: 100%; overflow-y: scroll }` is a viewport
tall and holds nothing in, and `body { overflow: hidden }` cuts nothing off
and is no formatting context, so its first child's margin collapses through
it.
A body under a root that gave the viewport its own, or with containment on
either, keeps its `overflow` and clips.
What the viewport does with the value is the host's: the element is as tall as
its content whatever it says, and a `hidden` there does not stop the box
around it scrolling by itself.
The host hears it through `onViewportOverflow` — `{ x, y }`, as a viewport
uses them, `visible` coming as `auto` and `clip` as `hidden` — once the
document is first laid out and again when a build changes it.
The browser example hides the pane's scrollbar for a `hidden` down and keeps
the wheel and the keys from scrolling it, while a link to a fragment still
scrolls there; Acid2's `html { overflow: hidden }` is there to hide those
scrollbars.
A document that reads the viewport's height — a `vh`, a percentage height on
the root, a box placed against the initial containing block — follows it when
the window is resized, a frame behind the scroll box it is measured by; one
that reads none is not laid out again when only the height moved.
A `position: fixed` box and a `background-attachment: fixed` background stay
where that viewport is as the box scrolls the element: laid out against it at
the document's top, drawn where it is now, found there by the pointer, and
measured there by `elementRect`, so a page's `getBoundingClientRect` reads a
header fixed `top: 30px` at 30 however far it has scrolled, as Chrome does —
straight after its own `scrollTo` too, before the frame that draws it, as
`elementAt` reads the document where the scroll has it then — and the link in
it takes the focus where it is without scrolling the page back to its top.
A script's `scrollIntoView` scrolls nothing for such a box or what is in it
but a scroll container inside it — a fixed sidebar's list brings its item into
view, and the page stays where it is.
The element tells the scroll box what it draws that way (react-x11's
`viewportFixedRects`), so a scroll that copies the pixels it can repaints
those where they are rather than dragging a fixed header along with the text;
a fixed background, behind the whole viewport, makes every scroll a repaint.
A fixed box that draws nothing — faded to nothing, or hidden with nothing in
it shown — is left out, since the copy drags nothing of it: GitHub's page-load
bar, fixed across the top of every page at `opacity: 0`, made every scroll
under a contents list stuck at `top: 0` a repaint.
What of a pinned rect the viewport shows is what is told: ink a 3D transform
threw past the viewport is no part of what the copy drags.
A form control in a fixed box has its widget kept there too, by a position the
component registers with core (`registerPosition`), which moves it with the
box in the frame the pane scrolls, as core keeps a sticky header; the widget
is not mounted again as the pane scrolls.
One in a sticky box goes with the box the same way.
A fragment has no root element, and its blocks have the body's `auto` height
to resolve against.

## Scroll containers

A box whose `overflow` is other than `visible` and `clip` is a scroll
container (CSS Overflow 3, 3), and scrolls what it holds: under the wheel
where its `overflow` is `auto` or `scroll` on that axis, and through the
handle (`scrollElementTo`) on any, `hidden` included, as a script scrolls
one. A page that puts itself in a `main` a viewport tall that scrolls —
up.com.au does — scrolls in it, where everything below its first screen
was out of reach.

**A scroll moves the content and nothing else**, the way `position:
relative` does: after layout, the boxes and lines a scroll container holds
are moved by its offset (`layout/scroll.ts`), and its clip cuts them as it
cut them before. Everything that reads a box — paint and its culling, the
hit test, the selection, `elementRect`, the controls, frames and players
mounted beside the document — finds it where it is drawn, and none of them
knows there is a scroll. What a container moves is what it is the scroll
container of: its lines, its in-flow boxes and the out-of-flow boxes
positioned against it or inside it. A box positioned against something
outside it stays where it is, as it is not clipped by it either: a fixed
header in a scrolling `main` stays at the top. A script's `scrollIntoView`
scrolls only the containers that move the element, so a box absolute in a
`position: relative` wrapper around a scrolling list is brought into view
by the page, and the list stays where it is, as in Chrome.

**The offsets are the element's**, kept by the element through every
layout and build: a resize lays the content out again and moves it by
where its container is scrolled to, and a restyle that builds the boxes
again keeps it. A new document starts at none.

**A scroll starts at its scroll origin** (CSS Overflow 3, 2.3), which is
where the content starts: the left and the top, but the right for an `rtl`
box and a `vertical-rl` one, and the far end of a reversed flex box's main
axis — the right for `row-reverse`, the bottom for `column-reverse` — and
of its cross axis under `flex-wrap: wrap-reverse`, one line or many: the
bottom for a row, the right for a column, and the left for an `rtl` one. What
scrolls is what spills past the other side, and what spills past the
origin is out of reach, as in a browser; `scrollLeft` and `scrollTop`
count from the origin, so they go negative from one at the right or the
bottom, and a layout keeps the container at the same distance from its
origin as what spills grows. The viewport does too, for an `rtl` page: the
document is laid out where it always was, and then drawn as far in as what
spills past its left, which the pane around the element scrolls from 0;
the pane starts there, at the origin, and a layout keeps it the same
distance from it as the spill grows. `scrollX` and `scrollLeft` count from
the origin, negative into the spill, and `scrollTo` takes them so. The
pane learns how far the document reaches a render after the layout that
finds it, so the document holds its start at the origin for it until then:
a page reads the pane there from its first script, and what is anchored
across the scroll is placed there. A page's own `scrollTo` past what the
pane reaches yet is held too, and read where the pane is until the pane
takes it. A page whose root element is `vertical-rl` or `sideways-rl`
starts at the right the same way, and its fixed boxes, and its absolute
boxes nothing positions, are placed in the viewport, turned with the
root's frame. A fixed box there is drawn with the frame, which the pane
scrolls, so where the document has anchors it is placed against the
viewport as the pane has it at its layout, and a scroll of the pane lays
the document out again: an anchored one follows its anchor and takes the
position option that fits where the viewport is now. Such a page starts
at the bottom where its lines run upwards, under `direction: rtl` (or
`sideways-lr` without it): what spills past the top scrolls, and
`scrollY` and `scrollTop` count from the bottom, negative into the spill,
as `scrollX` does from the right. Not yet for such a page: a fixed box in
a document with no anchors, which scrolls with the frame.

**A document wider than its window scrolls the pane around it across**, as
far as the viewport's scrollable overflow reaches (CSS Overflow 3, 2.2):
the root's margin box and what it holds, as a scroll container's content is
measured, but for what is fixed to the viewport. The element stays its
window's width, which the initial containing block is; it mounts a box of
no size where the overflow ends, which is what the pane scrolls to, and
draws the document past its own box (core's `paintOverhang`). The root's
`scrollWidth` reads it. A grid that scrolls reaches as far as its tracks do,
whatever is in them, and its end padding past that. A page that scrolls across as it loads, before that
box is mounted, is moved there once it is, a frame later, where a browser
has it there at once: `scrollX` reads 0 until then.

**What a scrollport shows stays where it is when a change above it lays
the document out** (CSS Scroll Anchoring 1).
The viewport and each scroll container scrolled away from its start choose an anchor node before the change is laid out, and are scrolled by as far as the layout moved it, so a page that grows content above what is read reads `scrollTop` moved by as much straight after its change.
The anchor is the first box in tree order wholly in the scrollport less its `scroll-padding`, looked into where it is partly there: an element, an inline box, a line's text or an atomic inline, but never what `overflow-anchor: none` takes out, a fixed or sticky box, or an absolute box placed against something outside the scroller.
A change to the position, offsets, margins, padding, size or transform of the anchor or of a box around it up to its scroller, or a box beside one going in or out of the flow, moves it on purpose, and the scroll stays.
Only the block axis is anchored, and a scroller at its start is not.
In a vertical writing mode the block axis runs across the page: a scroll container of one is anchored across, and the viewport by the principal writing mode's, each at the anchor's block-start edge, its right one where the blocks run from the right.
A snap container keeps what it shows by snapping again instead.
A scroll container nested in the one anchored is looked into as any box is, and is adjusted first, so the outer one is not moved for what the inner one kept in place.
Not yet: a scroll container inside a vertical writing mode's frame, a vertical document's anchor kept through a change of the window's width, and the suppression an edit in a `contenteditable` or a text field asks for.

**A snap container comes to rest where an area lines up** (CSS Scroll
Snap 1, `layout/snap.ts`). `scroll-snap-type` makes a scroll container, or
the viewport by the root's, snap on an axis, and `scroll-snap-align` makes a
box in it an area, its border box outset by `scroll-margin` lined up at the
start, the end or the centre of the snapport, the scrollport inset by
`scroll-padding`. A script's scroll — `scrollTo`, `scrollTop` — comes to
rest at the place nearest where it asked, where `mandatory` says it must and
within a third of the snapport where `proximity` says it may, or anywhere
inside an area larger than the snapport, but where the snapport's start
would be inside another area, which intrudes there and has a place of its
own: a scroll across a small area inside a long one lines it up or rests
past it, and a container whose long area another grows over where it
rests snaps again; a place past what the container
can be scrolled to is as far as it can go that way. A scroll with a
direction — `scrollBy`, the scroll keys, the wheel once it has rested on the
container — rests only at a place ahead of where it began, the one nearest
where it would have gone: a step from one snap position goes on to the next,
however near the last.
A page's `scrollBy()` of the viewport goes from where the page has it, which a scroll it made earlier in the same task may not have moved the pane to yet.
A page — PageDown, PageUp, Space, Shift+Space — takes
a place within a snapport of where it began before any farther, so that it
skips no area, and goes farther only where none is that near; Home and End
go to the place nearest the end. None of them passes over a place of an area
whose `scroll-snap-stop` is `always`: such a scroll rests at the first it
reaches, however much nearer where it was going another is; resting inside
an area larger than the snapport, it stops short of where such an area out
of the snapport would come into it, unless that area's own place is nearer.
On a container that snaps on one axis, only an area the snapport shows
across it is a snap position, so one pushed out to the side is passed over;
an area of no width shows where it touches the snapport.
An area is the nearest scroll container's on each axis that container scrolls on: one inside a single-axis scroll container, `overflow: auto clip`, is that container's area across and the outer snap container's down, as Chromium has it.
On both axes a
scroll with no direction rests at the nearest pair of places, one on each,
at which the snapport shows both areas, which may be one area's place on
one axis and another's on the other. Where several areas
line up at that place, the one snapped to is the focused element or the one
that holds it, then the URL's target or the one that holds it, then the
innermost, then one that lines up on both axes, then the first in tree
order. A page's scroll is smooth where it asks `behavior: 'smooth'`, or asks
`auto` of a scroller whose `scroll-behavior` is `smooth` (CSSOM View 7):
`scrollTo`, `scrollBy`, `scroll`, `scrollIntoView` and `scrollLeft` and
`scrollTop` of an element, the window's, and a frame's window's, a step a
frame for a quarter to most of a second, eased, with one `scrollend` at its
end. A scroll of the same scroller ends it, but for one to where it is going
already, which goes on; nested scrollers line the element up where the
smooth scrolls inside them will leave it; and a scroller that snaps scrolls
at once. A scroll that brings an element into view — `scrollIntoView`, the
URL's fragment — lines the element up as its
`scroll-snap-align` says where it is an area, whatever `block` and `inline`
asked, in a container that snaps and in one that does not; A scroll container further out lines up the
element as the containers it has come through show it, clipped by their
scrollports, as Chromium does; and `nearest` aligns an element larger than
the scrollport by its far edge, as CSSOM View 7.1 has it. What `focus()` brings
into view of a `<textarea>` or a text `<input>` is its selection: the line
the selection ends on, from the line breaks before it and the field's
`line-height`, kept inside the field. `focus()` of an
element the containers around it already show scrolls nothing, and leaves
what each was snapped to; one they show in part is brought to its nearest
edge, and one out of sight is centred, as Chromium brings a focused
element into view.
A snap container a focus scrolls comes to rest at the snap position nearest where it brought the element, as Chromium and Firefox have it, and does not line the element up as `scrollIntoView` does.
A key typed in a field brings the field into view the
same way as little as shows it, inside each container's `scroll-padding`.
A container scrolls as far as its `scrollHeight` less its `clientHeight`,
each on the pixel grid, so content that ends a fraction of a pixel down
leaves `scrollTop` a whole pixel at the end. Whether or not a container snaps, what such
a scroll lines up is the element's border box outset by its
`scroll-margin`, in the scrollport inset by the container's
`scroll-padding`, the viewport's by the root's (CSS Scroll Snap 1, 6.1
and 6.2): a heading `scroll-margin-top: 12px` under a page's
`scroll-padding-top: 30px` comes to rest 42px below the top. A target in a
sticky box stuck in the container is lined up in the whole scrollport,
since no scroll takes it clear of the padding. The area each axis lined up is kept by its
element, and a layout that moves it scrolls the container with it, and so does a restyle that moves it with no layout, a `transform` — the
viewport as far as the document reaches after that layout; where the
snapport can no longer show the areas both axes lined up, the container
keeps the focused one, then the URL's target, then the block axis's, and
lines it up on both. Every area that lined up with the one a container
was snapped to is kept with it, and a re-snap chooses among those still
lined up as a snap does, where the focus has moved to one of them since:
two areas that share a row, and the second focused after the snap, keep
the second when a narrower container puts each on a row of its own. A `mandatory` container no script has scrolled is
snapped where it is after a layout, or after a restyle that changed what a
container snaps on — the viewport too — and a page that reads where the
viewport is scrolled reads it after that layout. Where the root snaps, the
element takes the wheel and the scroll keys for the viewport itself, and
snaps it as it snaps a container. An area is the nearest scroll container on
its containing blocks', so a box positioned past a scroll container inside
the snap container is the snap container's; an anonymous box takes its
parent's `scroll-snap-align` with the rest of its style, and is none.
`block` and `inline`, in `scroll-snap-type` and in the two values of
`scroll-snap-align`, are the snap container's axes, as its writing mode
puts them, and an area's `start` is the end the container's flow starts at:
the right in a right-to-left line, and in `vertical-rl`, where the block
axis runs across (CSS Scroll Snap 1, 6.2). The viewport's are the
document's principal writing mode's, the body's `writing-mode` and
`direction`, which a browser hands the viewport (CSS Writing Modes 4, 8),
with the root's `scroll-snap-type`. A multicol scroll container's
columns are snap areas where its `::column` has a `scroll-snap-align` (CSS
Overflow 5, 5.1): each column box its layout set, in any writing mode; the
only properties `::column` takes here are scroll snapping's, and a snap to a
column names no element to a snap event. An area in a vertical writing
mode is where the page draws it, through its frame's turn. A
container's `scrollend` is told a frame after its last `scroll`, at the
element, and the viewport's at the document, bubbling to the window, and not
before the user's scroll of it has come to rest: the wheel's snap, as
Chrome tells it after the snap has landed. Each container has a gesture of
its own, so a wheel on a second while the first rests leaves the first to
snap.

**A finger pans what it presses** (Pointer Events 3, 11). A press core says
is a finger's that goes 15 logical pixels, Chromium's touch slop, scrolls
the innermost scroll container under it that can move the way it first
went, or the pane around the document, the whole way from the press, and
holds it for the rest of the gesture; what it moves follows the finger.
`touch-action` on what was pressed and each element out to the nearest
scroll container decides the axes it may pan, `none` none, so a drawing
surface keeps its finger; its zooms are nothing here, so `manipulation` is
`auto`. Let go while it moves — its speed read across the last tenth of a
second, as a browser's velocity tracker reads it — it flings on in the
direction it went, the farther the faster, and a snap container comes to
rest at the place nearest where the fling would end, ahead of where the
pan began, all of it eased out a frame at a time; a finger that stopped
before it lifted flings nothing and snaps from where it is. A finger
pressed on a fling stops it, and its own gesture decides where it comes to
rest. `scrollsnapchanging` is told as a wheel or a finger moves for the
areas the container would rest at were it let go of then, and a fling's for
where it is going, chosen as it began. A finger selects no text, drags
nothing and follows no link.

**A snap container tells a page what it snaps to** (CSS Scroll Snap 2,
6.1). `scrollsnapchanging` is told as it scrolls, before its `scroll`,
where the areas it will come to rest at are other than those it last told,
and `scrollsnapchange` before its `scrollend`, where the areas it rests at
are: each a `SnapEvent` whose `snapTargetBlock` and `snapTargetInline` are
the elements lined up on its block and inline axes — a pseudo-element's
owning element, and a host for what is in a shadow tree the container is
not in — at the element, and the viewport's at the document, which alone
bubbles.
A snap from one of an element's pseudo-elements to another, its `::before` to its `::after`, is a change of area and is told, with the element as its target both times.
What a container snapped to as it was first laid out is what it
was last told, so a scroll that comes back to it tells nothing.
A layout or a restyle that snaps a container to other areas where it does not scroll it, or that leaves it no snap container or no areas, tells `scrollsnapchange` at the next rendering update, after the scroll steps, since no `scrollend` will (`takeSnapsLaidOut`).

**A scroll container starts at its initial target** (CSS Scroll Snap 2,
3.1): the first box in tree order with `scroll-initial-target: nearest` of
those whose nearest scroll container it is, and the viewport's where none
is around it. The container is scrolled to line it up as its
`scroll-snap-align` says, at the start of its flow on an axis where that is
`none`, with its `scroll-margin` and the container's `scroll-padding`, and a
snap container snaps from there. Each layout does it again, so a target
that moves, comes back from `display: none` or lines up otherwise takes the
container with it, until a script or the user scrolls the container: from
then on it stays where it was put. A fragment's scroll is a script's here.
An inline box has no rectangle of its own, and is no initial target. A
frame's document that runs no scripts has its root's `scrollTop`,
`scrollLeft`, `clientHeight` and their kin read and set as its frame's
viewport, as the page's root has the page's.

**A page reads scroll snapping's properties as a browser keeps them.**
`el.style` takes a value of `scroll-snap-type`, `scroll-snap-align`,
`scroll-snap-stop`, `scroll-padding`, `scroll-margin` and their sides, or
`scroll-initial-target`, only where its grammar does (CSS Scroll Snap 1, 6
and 7; Scroll Snap 2, 3.1), and keeps it in its shortest form: `0` is
`0px`, `inline proximity` is `inline` and four equal sides are one. A
`scroll-padding` below nought is no value, and a math function that comes
to less is nought; `scroll-margin` takes no percentage. The shorthands set
their longhands and are read back from them, and `getComputedStyle` reads
the flow-relative sides by the element's writing mode and direction, as it
reads `margin-block-start`. `scroll-snap-stop: before`, which no browser
takes, is no value.

**The wheel goes to the innermost scroll container under the pointer
that can move the way it turns**, and on out: one scrolled to its end
hands the wheel on to the next around it, and then to the box around the
document — core's chain, which the element answers (`canScroll`,
`scrollBy`). A notch is core's, 48px.

**How far one reaches is Chrome's `scrollHeight`**: its in-flow children's
margin boxes and its own lines, with its end padding past them, a negative
end margin taken off; the boxes and lines in those children as far as
they reach, with no padding past them; the out-of-flow boxes positioned
against it by their border boxes; an outside list marker, which hangs off
its item at its start, a right-to-left item's past the right; and nothing a
box inside it clips. So a
row with negative side margins in a padded container, Bootstrap's, scrolls
nowhere across, and a last child a negative margin draws up scrolls
nothing below it.
In a vertical writing mode its children's margin boxes are its own block and inline sides', so a block-end or an inline-end margin past its end scrolls.
An empty child whose margins collapse through it reaches where they, collapsed with those before it, end, as Chromium and Firefox count it: it sits past the margin before it, and its own margin box reached a margin past the end of the content (WebKit ends it where the flow does, so a negative margin after it takes it back).
A box that does not scroll, `overflow: visible` or `clip`, has no in-flow bounds: its `scrollWidth` and `scrollHeight` are of its children's border boxes and what they hold, with no margin, no end padding and no grid track past them, as Chromium and WebKit have it, where Firefox adds its end padding.
A child with no area counts by its margin box as one with an area does, as the three engines count it: an empty `overflow: hidden` block with margins scrolls its container as far as they reach.
What each child overflows with, its border box and all it holds, counts only where it reaches past the side of the scroll origin, on both axes, as Chromium and WebKit have it, where Firefox counts all of it: an absolute box wholly above the top of a container whose origin is at its top widens it no more than it deepens it.
A child moved by a relative offset or by its `translate` has its margin box where the flow has it, and its border box where it is drawn, cut so.
Its scrollport is its padding box: no
room is taken for a scroll bar, and none is drawn, as an overlay scroll bar
is not at rest. An RTL container scrolls as an LTR one does, from its left.

**A page reads the viewport where it asked it to go.** Core's pane holds
a scroll its extent cannot take yet for its next pass, which is where a
page that scrolls as it loads leaves it: such a scroll is read back from
the hold, across as well as down, so `scrollTo(0, 900)` reads `900` on
the next line, as in a browser, and not the top. So is the scroll a re-snap
makes, so a root given a `scroll-snap-type` reads the place it snapped to
straight after. And the viewport reaches
as far as a box positioned out of the flow that nothing clips reaches,
down and across, whatever box that clips what it holds is around it in the
tree: absolute boxes under a `body { overflow: scroll }` positioned against
the page made it no wider than the window.

**A scroll is a move and no layout**: the boxes are moved by the
difference, the ink bounds worked out again, the scrollport repainted and
what is mounted beside the document told where it went — 7 ms a step on a
page of 3,000 paragraphs in one container. `onElementScroll` is told after
each, once a move; the browser example fires the element's `scroll` from
it, once a frame.

**A sticky box keeps to the container it is in**, placed again at every
scroll of it and after every layout, as Chrome places one: a header at
`top: 0` held at the top of a list, a section's title until its section
leaves, a footer at `bottom: 0` at its foot. Where it is in the flow is
what the container's reach is measured by, not where it is stuck. One the
viewport keeps is placed again as the pane around the document scrolls it,
and measured there straight after a page's own `scrollTo`, before the frame
that draws it, as a fixed box is: a header held at `top: 0` reads 0, as in
Chrome. The pane is told where it is held (`viewportFixedRects`), as it is told
where a fixed box is, so its copy of a step does not drag the box with the
text. What a sticky box holds goes with it but for a box fixed to the
viewport, which stays where the viewport has it; a relative box's offset
moves one only along an axis it has no inset on, where it is at its static
position, as Chrome has both. A transform moves it from where it sticks, its own
and one around it alike, and takes nothing from where it sticks, as Chrome,
Firefox and WebKit have it: a stuck header `translateY(-100%)` hides is hidden. A step of the pane's scroll that moves one
works out the ink of that box and what it holds, and grows the boxes around
it only as far as it reaches past them, which its container, holding it,
never needs: the whole document's was worked out again at every step, and
a scroll of Wikipedia's article on the United States, with its contents list
held beside it, went from 9 ms a frame to 1.8 on X11.

A sticky inline box sticks as a block does, as Chrome and WebKit have it: it is
placed by the rectangle around its own fragments and moves as one, however
many lines it is on and with whatever blocks it was broken around, while the
lines stay where they are. What keeps it in is the block around it the markup
wrote, not an anonymous one around its line, and the margins above and below
it, which take no room on a line, count all the same. It is painted with the
positioned boxes, as a relative inline box with an inset is, so what scrolls
under it goes under it.

An inline box broken around blocks is one containing block for what is
positioned in it (CSS 2.1, 10.1): a box in a block it was broken around, or
in one of its later pieces, is placed against the rectangle from where its
first piece starts to where its last ends, in columns as much as on a page.
A piece that holds nothing before the block that broke it starts where that
block's content does, as Chrome has it. The block was the box's sibling in
the tree, and a fixed box in it, under a filter on the inline box, was placed
against the viewport.

**The scroll keys scroll a container** — the arrows a line of 40 CSS
pixels, Page Up, Page Down and Space seven eighths of the scrollport, Home
and End to its ends, as Chrome steps them — where the focus is on the
document or on one of its links: the innermost container around the link,
or else around the last press, that can move that way, and on out to the
pane around the document, which takes the key once none can, but where the
root gave the viewport `overflow: hidden`. A field's widget keeps its
arrows, and a key a page's script cancels scrolls nothing.
A key's scroll is eased out over some 150ms, a frame at a time, as browsers animate it, with one `scrollend` once it lands; a key pressed on the way steps on from where that scroll is going, so a held key's repeats add up.
At `animate={false}` it scrolls at once.

**A container draws core's bar**: a thumb 6 pixels thick, 2 in from its
edge, over the content as an overlay bar is, on each axis whose `overflow`
is `auto` or `scroll` and whose content overflows — the bar the pane
around the document draws, in its colour, lightened on a dark scheme.
`scrollbar-width: thin` draws it 4 thick and `none` hides it, and so does
a page's `::-webkit-scrollbar` at `display: none` — or the vertical one at
`width: 0`, the horizontal at `height: 0` — which is how carousels hide
theirs; `scrollbar-color`'s thumb colour is the thumb's. A drag of the
thumb scrolls, and a press on its track pages toward the press; neither is
a click, a link followed or an event of the page's. The bars are drawn at
their container's place in the paint order, as Chrome draws them, cut by the
boxes that clip it: over what it scrolls and the positioned boxes it holds,
and under what is painted after it, a box positioned over its edge among it.
A container in a positioned box that is no stacking context is painted with
that box, and its bars with it, over the box's flow.

**Scroll markers are built in phases: so far their boxes, where they go, and the buttons' boxes** (CSS
Overflow 5, 3). A scroll container whose `scroll-marker-group` says `before`
or `after` has a `::scroll-marker-group` box, its sibling before or after it,
styled by the rules for it, made whether or not one reaches it, and
blockified, and the containing block of its markers positioned out of the
flow, `fixed` ones as well; in it is the `::scroll-marker` of
each element the scroller holds, in the order of the tree, where a rule gives
the marker a `content`, an item of the group where the group is a flex box
or a grid. A marker draws its box and no text yet: `content: ""` is all
these read.
The group and the buttons are the scroller's, and outside it: a build of
what is in a scroller with a group widens to the scroller, which makes the
group again, and a tail of what holds the scroller starts after them. An element's `::scroll-button()`s are boxes too (4): one for
each direction a rule gives a `content`, `*` naming all four and `up`,
`left`, `right` and `down` the logical ones as a horizontal flow from left
to right has them, siblings after the element and its `::after` and before
a group placed after it, in the order block-start, inline-start,
inline-end, block-end, and items blockified where what holds them is a flex
box or a grid, each holding what its `content` says, text, counters and
images, as a `::before` does, and each with a button's look: the user
agent's rules for a `<button>` are a `::scroll-button()`'s too, the
palette's chrome where the page leaves its look alone, and the web's
outset frame where it styles it (`stylesControl`), as for a `<button>`.
Blink makes them whether or not the element scrolls, and so does this. A button is `:enabled` where its element is a scroll container
that can scroll its way from where it is, by its writing mode and direction,
and `:disabled` otherwise: the view works that out after each layout and
each scroll, and tells a change as one of `-rx-scroll-buttons`, an attribute
nothing has, which a rule naming the state reads. What a press on a button
does, `:target-current` on the `::scroll-marker` of what is scrolled to and a marker's press
scrolling to its element are later phases, as is text `content`, such as a
`counter()` or an `attr()`.

**A scroll marker group of links lights the one scrolled to** (CSS Overflow
5, 3.1.2 and 3.1.7):

- `scroll-target-group: none | auto`, which `@supports` answers
- the links in an element with `auto` whose `href` names an element of the
  document, each in the group nearest it, a group inside another holding its
  own
- `:target-current` on the link whose target is scrolled to, and
  `:target-before` and `:target-after` on the links before and after it in
  the group's order

Which is active is the spec's example algorithm, as Chrome has it: the
targets' nearest common scroll container, or the viewport where none holds
them all, a target in a scroll container of its own reached through that
container, each target's place the scroll that brings it to the scrollport's
start, the places no scroll reaches spread through the first and last
eighth of the scrollport, and the last at or before the scroll, or one whose
start is in the first half of the scrollport where the one before it is
more than half a scrollport behind.
The view works it out after each layout and each scroll, the pane's
included, and tells a change as one of `-rx-scroll-marker`, an attribute
nothing has (`noteScrollMarkers`), and only a document with a rule that
tests one of the three pays for it. The ids and the names a fragment finds
are indexed once a tree, each hash link keeps the element it named, and a
scroll that moved nothing the markers read leaves them as they were.
Not here: the scroller's current scroll target, so a link pressed is active
where its target ends up rather than at once, a smooth scroll's eventual
place, and the axes of a vertical writing mode, which are read as the page
has them.
Pressing a link scrolls to its target where the page's scripts run, which
scroll every container around it into view; where none run, that is the
host's, and the example browser scrolls the pane alone.

## Shadow DOM

A `<template shadowrootmode="open">` — or `"closed"` — is a declarative
shadow root, read as a browser's parser reads one (HTML 13.2.6.4.4, DOM
4.8): where it is the first such child of an element that can host one — a
`<div>`, a `<span>`, a `<p>`, `<body>`, the section elements, a custom
element such as `<my-card>` — what it holds is that element's **shadow
tree**, and the template is in neither tree. The host's `children` are its
own, the light children, and its shadow root is `shadowRootOf(host)`
(`htmlShadowRootOf` through the barrel). A second one, one under an element
that hosts none, one of another `shadowrootmode`, and one in markup read by
`parseFragment` — which reads as `innerHTML` does — are ordinary templates,
and inert.
So is one under a custom element the parser has made already whose
definition disables shadow (`disabledFeatures`).
An application builds a shadow root itself with
`attachShadow(host, { mode })`, fills it with `appendChild`, and calls
`refresh()`, or `refresh([{ type: 'shadowRoot', target: host }])`, which
styles and builds the host and all it holds and leaves the rest of the
document as it is.

**What is drawn is the flat tree** (CSS Scoping 1, 2.2): a host's shadow
tree in place of its children, and in each `<slot>` the light children
assigned to it — an element by its `slot` attribute, to the first slot of
that `name`, and an element with none and every text node, white space
included, to the first slot with no name — in the order they are in,
whichever slot comes first. A slot nothing is assigned to draws its own
children, its fallback; a light child no slot takes is drawn nowhere. A
page's script reads the same assignment: a node's `assignedSlot`, where
its slot's tree is open, and a slot's `assignedNodes()` and
`assignedElements()`, the fallback and nested slots' nodes in their place
with `{ flatten: true }`; and a popover in a slot is in the popover around
the slot, as HTML walks the flat tree for a popover's ancestors. A
slot is `display: contents` by the user-agent sheet, so it makes no box
until a sheet gives it one. Inheritance, counters, `:hover`,
`:focus-within`, the Tab order and a link around a slot go by the flat tree:
what is assigned to a slot inherits from the slot, and the top of a shadow
tree from its host.

**A shadow tree's sheets style it, and nothing else** (CSS Scoping 1, 3.2):
its `<style>`s and its `<link rel=stylesheet>`s, asked for through
`onResource` as the document's are, `@import`s and all. The document's rules
do not reach into it and its do not reach out, and an element is styled by
its own tree's rules wherever it is drawn: a light child in a slot is the
page's. The trees whose sheets read alike — a component's, stamped out on
every card of a page — share one set of rules, parsed and indexed once, and
the elements in them share their styles as a document's do. At a tree's
edges:

- **`:host`, `:host(<compound>)` and `:host-context(<compound>)`** style
  the host from inside, its `::before` and `::after` too, and, first in a
  selector, reach into the tree from it: `:host(.dark) .label`, `:host >
slot`. The host is featureless in its own tree, so `:host.dark` and `* >
.top` match nothing, as in a browser. Several in one compound all hold,
  `:host:host`, and one in the list of an `:is()`, a `:where()` or a
  `:not()` matches the host as the list has it: `:is(:host, aside) .label`,
  which is a selector for the tree's own elements as well, and
  `:not(:host(.dark))`, a host that is not dark.
- **`::slotted(<compound>)`** styles what is assigned to a slot, and its
  `::before` and `::after` — not what is inside it, and not a slot's
  fallback.
- **`::part(<name>…)`** styles, from outside, the elements of a shadow tree
  whose `part` has the names, followed by a pseudo-class of their state —
  `::part(label):hover` — or by `::before` or `::after`. A host's
  `exportparts` passes its tree's parts on to the tree it is in, renamed or
  as they are, and `:host::part()` is a tree's own host's parts, seen from
  inside — those passed on to it from a tree inside it among them, as the
  spec has it and Chrome does not.
- **`:has-slotted`** matches a slot something is assigned to.
- **`:defined`** matches every element but a custom element's to be — one
  of a custom element's name, or given an `is` — that no definition has
  upgraded. Only a page's scripts define one, so with none `<my-card>` stays
  undefined, as in a browser with JavaScript off, and a sheet's
  `my-card:not(:defined) { display: none }` hides it.

**Between trees, context decides before specificity** (CSS Cascade 5,
6.1): an outer tree's normal declaration over an inner one's — a page's
`my-card { color }` over the card's own `:host(#id.k) { color }`, and its
`::part()` rules over the part's own tree's rules and its `style` — and an
inner tree's `!important` one over an outer one's. A presentational
attribute of the host's, `align`, is under its `:host` rules, as it is in
Chrome.

**An `animation-name` is tree-scoped** (CSS Scoping 1, 3.5): it finds the
`@keyframes` of the tree whose rule named it, and where that tree has none
of the name, those of each tree around it out to the document's. A shadow
tree's `@keyframes` are its own; a `::part()` rule of the page's finds the
page's, whatever the part's tree has; and a component's `animation: spin`
finds the page's `spin` where it has none of its own — the spec's lookup,
and Safari's, where Chrome looks in the one tree. `@font-face` and
`@counter-style` rules in a shadow tree are not read: the document's are
what count, and no browser reads a shadow tree's `@font-face`.

A `mode` is kept and changes nothing: closed keeps a page's scripts out,
and nothing here runs one. `handle.document` is walked as a browser's
document is, its shadow trees reached from their hosts: `elementAt()` can
answer an element in one, and `elementRect()` takes one. Not yet: a rule
at a tree's edge for a pseudo-element but `::before` and `::after`,
`:host:has()`, and assigning slots by hand.

## The decisions

**It draws the document; it does not compose one.** Every other document
surface in this package — `<Markdown>`, `<Code>`, `<TerminalOutput>` — is a
tree of `<box>` and `<richtext>` elements. This one is a single element that
lays out and paints the whole document, for two reasons. A document of any
size is thousands of elements, and reconciling them through React and laying
them out through yoga per streamed chunk is the cost this exists to avoid.
More importantly, **CSS layout is not the host's layout**: react-x11 lays out
with yoga, which is flexbox, and block flow with margin collapsing, floats,
an inline formatting context and table column sizing are not expressible in
it. Composing would mean approximating the layout model.

What it reuses from `<richtext>` is everything that was not about the
element: the `TextRun` vocabulary ntk's text layout takes, the per-run rule
painter for `text-decoration`, and the bidi-correct selection bands. See
[richtext](richtext.md) — including its caveat about react-x11's Windows
text engine, which hands runs back without their spans: there,
`text-decoration` draws nothing. An inline element's background and border
do not need the span, and neither does hit testing: a run finds the `<a>` or
`<span>` it belongs to from where its text sits in the document, on every
engine, so those are painted and `hrefAtPoint` answers there too.

**Form controls are real widgets, not pictures of them.** A `<select>` in a
document drops the same menu as a `<Select>` in the window around it, because
it _is_ one; the same goes for checkboxes, radios, text fields and
`<input type=submit>`. They mount as absolutely positioned siblings of the
element, at the rectangles layout reserved for them — the escape hatch
[`<Flow>`](flow.md) opened for a node whose body is a form. A drawn control
would take no focus, say nothing to a screen reader, and have to reimplement
every keyboard convention the platform already has. A widget is keyed by
its element rather than by where it is, so a field that layout moves — a
stylesheet or an image arriving above it while someone types — is the same
widget, and keeps its focus, its caret and its undo. And it is placed and
sized with its box in the frame that laid the box out: where the rectangles
a render places it at are a layout behind, core moves its widget by as far
as the box has moved since, or the box that cuts it where it is cut, and
lays it out at the size the box came to, so a field in a centred dialog
keeps to the dialog, and to its width, at every step of a window's edge. A
widget the document cuts takes its size from the render, a frame late.

**A control's text is the theme's font, whatever the page's is.** Chrome
sets `<input>`, `<select>`, `<textarea>` and `<button>` in a system font,
`-webkit-small-control`: Arial on every platform, at the default size less
2pt, 13.33px, whatever the text around it is set in. Gecko's `-moz-field`
is a system font too. The system here is the palette, so a control is set in the theme's
`fontFamily` and at its `fontSize`, the face and the size core's widgets
draw their text in, and not in its parent's. A document's form is then the
window's around it, and the box a control is measured into is the size of
the widget mounted in it: the widget is handed that face and size, so a
`<ThemeProvider>` inside the window that names them reaches its caption as
well as the measurement. The `fontFamily` and `fontSize` props do not move
it, since a host sets those to the face it reads pages in and to the web's
16px `medium`. A `<textarea>` is `monospace` in Chrome, the generic a
`<pre>` is set in, and so is set in `monoFamily` here, at the theme's size.
A page that sets a control's font itself — `font: inherit`, which a CSS
reset gives every control, for one — has it, as it does in a browser, which
draws a control it leaves native in the page's font too: the box is
measured in that face and size, and the widget in it draws in them, framed
by the palette or bare in a box the page drew. A button or a select in the
page's font is core's drawn control on every backend, since a native bezel
sets its title at AppKit's size whatever it is handed. A `<meter>` and a
`<progress>` keep their parent's font, as they do in Chrome.

**A control sits on its line as Chrome's does.** A field, a select, a
button and a text area have no margin, a checkbox `3px 3px 3px 4px`, a
radio button `3px 3px 0 5px` and a range `2px`, and each is on its line's
baseline: a field, a select or an input button by the text it shows, its
face's line centred in its content box, so the label beside it reads on
one line with what is typed; a checkbox, a radio button and a range by
their border box's bottom, their bottom margin hanging under the line; a
text area, which scrolls, by its bottom edge; and a meter or a progress bar
a fifth of an em under it. A page that spaces its form itself sees the
spacing it wrote, and one that spaced nothing sees a browser's.

A widget is drawn at the opacity its element and every ancestor come to,
and at 0 not at all while it still takes a press, as the element does in a
browser: a CSS-only dropdown lays an invisible checkbox over its label, and
a press anywhere on the label opens it, since a checkbox's widget takes its
element's whole box. A `visibility: hidden` control is not mounted.

A widget is cut where the document cuts its element. The document does not
paint it, so what clips the element is handed over with its rectangle: its
own `clip`, and the boxes around it that clip their overflow or are cut to
a `clip` of their own, from its containing block up — an absolute control
is outside a box that clips where its containing block is, as its element
is (CSS 2.1 11.1.1 and 11.1.2). The document paints a positioned box the
same way, up its containing blocks: an absolute box in an absolute box
outside a box that clips is no more cut by it than the outer one is. So the field of a panel folded to
`height: 0; overflow: hidden` is not drawn over the page, and a control a
page hides for a screen reader alone — a pixel square under
`clip: rect(0, 0, 0, 0)`, as Radix lays a native `<select>` beside the
picker it draws — shows nothing and takes no press. It is still mounted:
it is hidden from the eye, and not from the keyboard or an assistive
technology. A checkbox, a radio, a select or a submit button the page gave
an `overflow` other than `visible` is cut at its own border box as well: a
browser paints no control past it, and a widget has a size of its own. A
text field cuts its own text and is left alone, and a widget nothing cuts
is not clipped at all, so its focus ring shows around it. A `clip-path`
cuts a widget as it cuts the element, its own and every one around it,
whatever the control is positioned from: one under Tailwind 4's `.sr-only`,
`clip-path: inset(50%)`, shows nothing. It is cut to the path's rectangle,
or to the one around a polygon; the corners a `round` gives it do not round
a widget, nor does a polygon slant one.

A `<select>` shows the option it has selected, its first where none is
marked, and nothing where it has no options — not the "Select…" core's
`<Select>` prompts an application's user with.

**A text field's focus is its element's.** An `<input>` or a `<textarea>`
whose widget takes the focus — from a press, Tab, its label or
`autofocus` — is `:focus` and `:focus-visible` (a text field always shows
its ring, in a browser as in core), and every element around it
`:focus-within`, until the focus goes. So a page's focus styles show:
github.com's login field takes Primer's accent border and inset shadow,
where it kept its grey border. The field's ring is its element's
`outline`, which the document draws round the border box — the UA sheet's
`:focus-visible { outline: auto 1px -webkit-focus-ring-color }`, Chrome's,
which is the palette's ring — and
the widget draws none of its own, so a page's `outline: none` takes it
away and a ring of the page's own takes its place. Core's ring, round a
widget that is only the content box of a field the page drew, stood inside
the page's border. A field the palette draws is rounded as its frame is, so
its ring is too. A caret in a field the page drew is the page's text
colour, as `caret-color: auto` is in a browser; `caret-color` itself is
not read.
Its `text-indent` starts its line that far in, at its start side, as that
much padding there would, which is how the engines draw it; a negative one,
a page hiding the text, is left as it is. The other controls are core's components, which keep their focus
to themselves and draw their own ring: a `<select>`, a checkbox, a radio or
an `<input type=submit>` is never `:focus`. Focus moving restyles what it reaches
where it is, as a hover does ([Performance](#performance)) — a click into a search field is no
restyle of the article around it.

A control with a negative `tabindex` takes the focus — from a press, from
its label, from `autofocus` — and is no Tab stop, as HTML has it (6.6.3).
One with `aria-hidden="true"` on it, or on an element around it, is left
out of the accessibility tree, and still takes the focus, as it does in a
browser. The two are how a page keeps a control for its form alone: the
native `<select aria-hidden="true" tabindex="-1">` Radix lays beside its
picker was a Tab stop nobody could see. A radio button's `tabindex` is not
read: core's `<Radio>` hands no props to the node that takes the focus, as
its other widgets do. Nor is a `tabindex` of zero or more, which asks for a
place in an order that is the application's: a page's control does not go
ahead of the window's own.

A `<button>` is the exception, because its content is the document's: an
icon, a label in spans, a pill of the page's own design — most of the
buttons on the web — which a widget's text label drew as "Button". It is
laid out and drawn like any box, in the palette's control look where the
page leaves it alone. So is an `<input type=submit>`, `reset` or `button`
the page styles, its label in its box on one line: one the page leaves
alone is the palette's button widget, and one it styles was that widget all
the same, the palette's look and size in place of the page's pill. A background or a border of the page's, a radius
among them, or an `appearance` of `none` where that is the value that
wins, takes that look off, as each takes a button's native look off in
Blink, and what is left are Chrome's UA edges:
1px above and below the label and 6px beside it, a 2px outset border,
square corners and a border box. That is what a page that styles its
buttons builds on — Codex sets the side padding of Wikipedia's search
button and a 32px minimum, and leaves the rest to the browser — where the
palette's padding stood the button taller than the field beside it. Its
content is laid out as HTML's rendering section has a button's (15.5.5): in
a formatting context of its own, whatever the button's `display`, and
centred down the button's content box where that is the taller — a height
or a least height of its own, or one a flex box, a grid or a pair of
offsets stretched it to — and at the top where the content is the taller.
A button set `display: flex` or `grid` is that instead, its content where
its own alignment puts it, and one told to be a table's part, `table-cell`
say, is an inline-block in no table, as in Chrome and Safari. A
press on it is reported through
`onControlChange`, with its `value`, as a widget's is, and then does what
the button does — submits its form, resets it, or nothing for
`type=button`. It takes the focus from the keyboard as a link does, and
Enter or Space presses it (see [Focus and the
keyboard](#focus-and-the-keyboard)). Its text, like every control's,
keeps none of the letter and word spacing, the line height, the case, the
indent or the shadow of the text around it, as HTML's rendering section has
it: a button in a body of `line-height: 1.5` is its own font's line tall.
Its `display` is what HTML's button layout makes of the one it was given:
a flex box or a grid is that, `inline` and `inline-table` are an
`inline-block` — a button is never an inline box, broken around the blocks
in it — and `list-item` and `table` are a block, with no marker and no
cells; a table's part is an `inline-block` as well. A `<fieldset>` is a block
container the same way, as HTML's rendering section has it: `inline` and
`inline-table` are an `inline-block`, and `list-item`, `table` and every
part of a table a block. Its baselines are its content's, past its
`<legend>`: aligned by its first baseline in a flex box or a grid, it
stands by the first line after the legend.

**A fieldset's legend is in its border** (HTML 15.3.13).
Its rendered legend is its first `<legend>` child that neither floats nor is
absolutely positioned, whatever comes before it.
It is as wide as it needs, placed across the fieldset's content box by its
margins and `justify-self` (`<legend align>`'s), and down the page with its
border box centred over the block-start border, or at the top where it is
taller.
The fieldset is a formatting context of its own, its block-start border
takes the legend's room where that is more, and what else it holds is laid
out after it: a percentage height in it is of the fieldset's height less the
legend's room past the border.
The border is drawn through the middle of a legend taller than it, its
background from there down, and none of the border behind the legend.
Not yet: a fieldset that is a flex box or a grid lays its legend out as an
item, one in a vertical writing mode or in columns lays it out in its flow,
and inline content before the legend and after it is two anonymous blocks,
where a browser wraps it as one.

And a button's `width: auto` is
`fit-content`, as the same layout has it: a button set `display: block`,
`flex` or `grid` is as wide as its content and not as its containing block,
within its `min-width` and `max-width` and the room its margins leave, and
`auto` margins share what is left, so `margin: 0 auto` centres it. A flex
box and a grid still stretch a button that is their item, and two offsets
an absolute one, as they do in Blink.
An `<input type=image>` is drawn the same way, as its image, and submits
the point it was pressed at; until its image arrives, or where it is
declined, it is a button saying its `alt`, so it can be pressed either way.

**What counts as a styled control is CSS UI 4's rule.** The page styles a
control when an author's declaration is left, once the cascade is done, for
one of the properties CSS UI 4 lists as appearance-disabling (7.2.1):
`background-color`, `-image`, `-attachment`, `-position`, `-clip`,
`-origin` and `-size`, every border side's colour, style and width, physical
or logical, the five `border-image` longhands, and the eight corners'
radii, through any shorthand or prefixed name that sets them. Or when
`appearance` comes to `none`, `all` among the ways it can. `background-repeat`
is not on the list, and neither are `border-spacing` and `border-collapse`.
What the page set them to does not count, only that it set them: a page that
writes back what `getComputedStyle` read of a control takes its native look
off, as each of WPT's 802 tests of the list does, and as Chrome, Firefox and
Safari all do. `revert` takes the author's value back, and the control keeps
its look; `revert-layer` takes back only its own layer's. An animation's
values are not the page's. `appearance: menulist-button` is a drop-down
`<select>`'s look without its native one, its arrow on a box the page draws,
whether or not the page set anything else; to any other control it is
`auto`, as `textfield` is.

That decides it for a button, an input button, a text field of any type, a
text area, a drop-down `<select>`, a `<meter>` and a `<progress>`, the
controls HTML lets devolve. A checkbox, a radio button and a range do not
(HTML 15.5): at `appearance: auto` a checkbox or a radio button takes none
of the page's padding or border, as Blink and WebKit reset both, and draws
none of its background, so it stays as large as its size says. At
`appearance: none` it has no look of its own at all, in every engine, and is
the page's box, 0 by 0 unless the page sizes it, its `::before` and
`::after` with it. It is a border box, as a select and a search field are,
as in Blink, so a page's `width` holds its edges. That is how Bootstrap's, Tailwind's and Pico's
checkboxes and switches are drawn. A press or Space ticks it, its click told
after it has ticked, and a stop takes the focus for it, named to an
assistive technology as a checkbox or a radio button with its state. A file
input and a colour well have no native look to give way: a file input's
edges are the page's and its widget is in its content box, and a colour
well is drawn by the document either way.

**A checkbox with a `switch` attribute is a switch** (HTML 4.10.5.1.15): a
track along its line, as thick as a checkbox and about twice as long, with
its thumb at the inline start where it is off and at the end where it is
on.
The start is its own writing mode's and direction's, so a switch in a
right-to-left line is off with its thumb at the right, and one in a
vertical writing mode runs down the page, as in Safari.
The track is the palette's border where it is off and its accent where it
is on, and a disabled switch is faded, so each of the eight states is a
look of its own.
It is drawn here and not by core's `<Switch>`, which runs across alone and
draws a disabled switch the same whether it is on or off.
At `appearance: none` it is the page's box, as a checkbox is.

**A page reads a control's border and ground as the web's.** A control the
palette draws has the palette's border and ground in its style, none and
transparent, which is how its box comes to the widget's size. Its
`getComputedStyle` reads the web's UA sheet's instead, for each property on
CSS UI 4's list: a text field's 2px inset border and its `Field` ground, a
button's 2px outset border and `ButtonFace`, square corners. A page that
copies a style writes back what a browser would hand it, which takes the
palette's look off as it takes a browser's native one, and the control is
drawn as the web's. Its padding, `width` and `height` read what its box has,
so a page that writes those back, as WPT's test of what is not on the list
does, keeps the control the size it is: beside the web's border they come to
more than its `offsetWidth`, which is the cost. The background's longhands,
the border image's and the logical corners are read by name as Chrome reads
them, and, like the shorthands, are not items of the list a page walks.

**A text field the page styled is the page's to draw.** Style an
`<input>`, a `<textarea>` or a drop-down `<select>`, as above, and the
document paints that box, as a browser drops a field's native look for the author's;
the widget is mounted bare inside its content box, with no frame or fill,
and writes in the element's own colour and font, which the author chose to
go on that background — its glyphs in its `-webkit-text-fill-color` where
it sets one, and its caret in its colour. A code editor that lays a
`<textarea>` over the `<pre>` it highlights, react-simple-code-editor's,
fills the field's text with `transparent`, so the `<pre>` shows the text
and the field its caret and selection — on the `<pre>`'s lines, since a
text area's widget is handed the multiple of its font's own line its
`line-height` comes to, which the document's text is set at too, and
spaces its lines by it. Its size is then its text's, a line as tall as its
`line-height` makes it — at `normal`, its font's own, as a browser's text
field is — and the border and padding around it are the author's, or the
web's where the author set only some of them. It is the page setting them
that counts, not what it set them to: `border: none; background:
transparent` is a page taking the frame off to draw the field in a box of
its own, as joshwcomeau.com's newsletter form does in a white pill, and read
as values it was a field left alone, the palette's frame mounted inside the
pill. The answer is the one that takes the palette's look off a button,
above. A
`<select>` keeps its arrow, in that colour, as a browser keeps one on a
select the page gave a border or a background, and loses it at
`appearance: none`, where the page draws its own — as a background image,
most often. It is as wide as its widest option set in its font, and its
arrow's room beside it, Blink's 1.6em or what core's trigger takes for its
chevron where that is more; read as a count of letters, a drop-down cut its
own label short. Its widget is core's `<Select>` restyled through its
`labelStyle` and `chevronStyle` slots, which also make it the drawn trigger
on every backend: under a native popup bezel the page's box would have
AppKit's drawn over it. Its list is the platform's own menu wherever the
backend has one, styled or not: on macOS an `NSMenu` dropped from the
select, the chosen option over it, at the select's font size — the menu
Safari and Chrome drop there, since a page's CSS restyles the box and not
the list (core's `nativeMenu`). Elsewhere it is the drawn menu.
`appearance: none` is how a design system writes
every field it has, often with neither a border nor a background. A field
the page set none of them on keeps the theme's frame, and so does every
`<input type=submit>`: core's `<Button>` draws its own label.

The web's edges are Chrome's, as a button's are: a text field's 2px inset
border round 1px of padding above and below and 2px beside, a text area's
1px solid border round 2px, and a select's 1px solid border, square, with
none, each on the palette's ground and in its border colour. A page that
sets one border property builds on the rest. The commonest focus style
there is, `input:focus { outline: none; border-color: … }` on a field
otherwise left alone, is a 2px inset border in that colour while the field
has the focus, as it is in Chrome, and a field given only a radius is that
border rounded. The checkables, a range, a file, an image and an input
button have none, as in Blink's sheet. A field the page left alone has
none either: its box is the palette's widget, frame and all, which the
widget draws.

**A list box is the document's.** A `<select>` with `multiple`, or a `size`
over 1, is a list box (HTML 15.5.17), drawn as Blink draws one: a box with a
1px border, its options the document's boxes, a row each, and as many rows
tall as its `size` says, four where it says none, unless the page sets its
height. It scrolls down what does not fit. A row is an option's line and a
pixel under it, and no less than `1.2em`. What is selected is grey, and the
selection's colour while the list box has the focus, as `option:checked`
rules in the UA sheet say, so a page restyles them as it restyles anything.
A press selects an option as the button goes down, and only it. In one that
takes many, Ctrl or Cmd adds it or takes it away, and Shift selects every
option from the one last pressed. Each change is told as `input` and
`change`. A single-select list box selects none of its options until one is
pressed, where a drop-down box shows its first. It has no widget, and the
palette has no look for it, so one the page leaves alone is the web's. The
keyboard does not move its selection, and an `<optgroup>` draws no label.

**A list box at `appearance: base-select` is a customizable select's**
(CSS UI 4), as Chrome 158 draws one.
Its look is Chromium's base values over the UA sheet's: a 1px border of its
colour, no fill, its font and colour its parent's, and `max(24px, 1lh)` a
row, its `size` rows tall or four.
Its options are flex rows at least 24px tall, `0.5em` padded and spaced,
showing the markup they hold rather than their label, unless they have a
`label`.
Each has a `::checkmark` first, `✓` by the UA sheet, hidden where the option
is not selected, which a page restyles as any pseudo-element.
A checked option takes no colour of its own, a hover a tenth of the text's
colour over it.
It is pushed in the cascade as the UA's where the author's winning
`appearance` is `base-select`, so a page's own rules for it win, and its
options' rules are under an internal `:-rx-base-select`.
**A drop-down at `appearance: base-select` is drawn by the document**, where
its `::picker(select)` is at `base-select` too, as Chrome asks of both: one
whose picker is not is the palette's widget, where Chrome drops its own menu
under the page's button.
It is an inline flex box of its button and its `::picker-icon`, a disclosure
triangle at the end of its row, with Chromium's base look: a border of its
colour with `0.5em` corners, padded `0.25em` and `0.5em`, a hover tinting it.
Its button is the page's own `<button>`, where its first child is one, which
the UA sheet makes `display: contents` and a press on which is a press on
the select, a `<selectedcontent>` in it showing a copy of the selected
option; or else the selected option's label.
A press opens its picker, and so do an arrow key, Enter and Space while it
has the focus: a box in the top layer anchored to it, below it and as wide
at least by `position-area` and its fallbacks, framed, holding its options
as the page styles them, each with its `::checkmark`.
A press on an option picks it as the button comes up and shuts the picker;
a press anywhere else, a second press on the select, Enter, Space and Escape
shut it, and its `:open` follows.
A closed picker has no boxes, so its options have none.
Not yet: arrow keys moving among the options of an open picker, typing to
find one, and a `<select multiple>` drop-down, which Chrome draws as a
popup of checkboxes.

**A meter and a progress bar are the size HTML gives them.** 5em and 10em
wide, 1em tall, border-box, as Blink and WebKit size them; they took no room
at all. One the page leaves alone is core's `<ProgressBar>`, half as thick
as its box and across its middle, as a browser's native bar is, sliding
through its track where a `<progress>` has no `value`, and a meter outside
its optimum is amber or red. One the page styles is drawn by the document
as Chrome draws one with no native look: a progress bar's bar grey and its
value green, a meter's in Blink's gradients by its region (HTML 4.10.14),
from the start of the line. A page's rules for the parts,
`::-webkit-progress-value`, `::-moz-progress-bar` and the meter's, are not
read yet, and neither the bar's nor the value's colour follows them.

**A colour input is a well.** Blink's 50px by 27px, border-box, with a 1px
border round a swatch of its value, inside the content box less 4px above and
below and 2px beside, styled or not. Its value is a colour in lower case, and
black where it holds none, as HTML sanitizes it. It opens no picker: a press
on it is told as a click, and nothing chooses another colour.

**A file input's widget is in its content box.** Its border, its padding and
its background are the page's in every engine, so the document draws them
and the widget, its button and what it holds, goes inside them, the text in
the element's colour. A page's `::file-selector-button` rules are not read:
the button is the palette's.

**The application scrolls it, and height does not frighten it.** The element
sizes to its content; put it in a `<box overflow="scroll">`, the same shape
`<Markdown>` uses. That keeps the mounted controls scrolling with the
document for free, and core's scroller already blits. Tall is fine — a
multi-hundred-thousand-pixel document renders correctly at any scroll
position, because everything the paint path submits is bounded by the
viewport: fills are clamped to the damage (X carries them as 16-bit numbers,
so an unclamped one is a protocol error, not a clipped rectangle), an image
drawn past those numbers is cut to the surface it is drawn on, long
hard-broken text is laid out in chunks so no single glyph batch spans more
than the Int16 envelope, and wide child lists and line arrays are searched,
not scanned. What phase 2 adds is cheaper _layout_ for such documents, not
the ability to show them.

**A fragment gets an implied body.** `<p>hi</p>` has no `<body>` element, so
the root box takes the style a `<body>` would have had: the user-agent
margin, the font, and any author `body { … }` rule, inheriting from an
implied `<html>` that author `html { … }` rules reach. Without it the same
markup renders differently inside and outside `<html><body>`, which reads as
a bug rather than as a missing element. The implied `<html>` has no box of
its own, so what it does not pass down is drawn only where it can be: its
background covers the canvas, placed against the whole document as the
`<html>`'s box would be, and the body keeps its own. The root box is as
tall as the body says where that is definite, as `html, body { height:
100% }` makes it a window tall. A `<body>` with no `<html>` around
it, which is how a lot of mail starts, is still the body: its background
covers the whole canvas, and the root box stands in for the `<html>`
implied around it. That is the root element, whose margins collapse with
nothing (CSS 2.1 8.3.1), so an `html { margin-top }` is set above the
body's own top margin, as with an `<html>` written in the markup. Either
way the root box is laid out inside the margins of the element it stands
in for, so a border on it, its background where it keeps its own, and a
background image the canvas places against it are drawn where that
element is, inset by its margins, and not at the window's edge. Its
`auto` height is what it holds within its `min-height` and `max-height`,
as that element's is: a percentage of either is of the viewport for the
implied `<html>`, and of the `<html>`'s height, where it has one, for a
fragment's body, so `html { min-height: 100% }` is a window tall however
little the page holds. A box
positioned against the initial containing block still takes the
viewport, from the document's top left. A fragment's root box is a body
in the `<html>` around it, and lays out as the same body does in an
`<html>` written in the markup: its top margin collapses with its first
block's, and its bottom margin with its last block's, only where no
border, padding or formatting context of its own parts them, and the
floats in it hang out of it into the document. A document that writes `<html>`
gets the head and the body elements HTML's parser would have made — a
`<head>` round the head content it starts with, empty where it starts with
none, and then the first thing in it that is not head content opens the body — and content before a written `<body>`, or after
it ends, goes in the body, as a browser puts it there. So `:first-child +
*` under `<html>` is the body, as it is in a browser, which Acid3 styles its
coloured boxes through. A `/>` closes an
element only where HTML's parser says it does, on a void element and in
SVG and MathML: a `<div/>` opens a div, as it does in a browser. XHTML that
means it closed is handed over as what it is, with
[`contentType`](#xml-documents).

**The user-agent stylesheet is themed.** `color`, the link colour and every
rule and border in it come from the react-x11 palette, so an unstyled
document dropped into a dark application arrives dark rather than as a white
rectangle. An author stylesheet still overrides all of it.

**`:hover` costs nothing unless the document uses it, and ink where it
changes ink.** A pointer move only restyles when some selector in the
document actually tests `:hover`, which is why the user-agent sheet
deliberately has no `a:hover` rule. And it restyles where it happened: only
an element whose hover state flipped, and that a compound testing `:hover`
could match, is styled again — with its subtree, and its later siblings
where `+` or `~` follows — so a move between two paragraphs under `a:hover`
does nothing at all. Where all a move changed is ink — a colour, an
underline, a background or a border's colour, as 77 of a Wikipedia
article's 79 such rules change — the boxes take their new style and each
paragraph's text is laid out again from the same runs with the new ink, at
the same shape, and nothing else is built or laid out: a hover over that
article went from 270 ms to under 15 ms on X11, and from about 800 ms to
17 ms on macOS. A card's hover goes the same way where what else it changes
moves nothing around the card: a `box-shadow` or an outline's size, which
reach further and take no room; a `z-index` that stays a stacking
context's, which reorders the card's layer; and a transform on a box that
had one, which moves, turns or scales the card and what is in it where it
is — so the card lifts or grows, its shadow widens and it rises over its
neighbour without the document being built or laid out again. The repaint is the ink that
changed, what the boxes drew before and what they draw after, not the
document. The boxes that go with an element go with it: the text in it,
the anonymous boxes made around what is in it — the text of a link laid out
as a flex row is in one — and its `::before` and `::after`, styled again by
their own rules, which may test the hover themselves.

**A `:hover` is found wherever a selector tests it.** Inside `:is()`,
`:where()` or `:not()` it names an element as it would outside: the one the
function is written on, where the entry is one compound, and an ancestor or
an earlier sibling of it where the entry has combinators. Tailwind 4 writes
every `group-hover:` as `:is(:where(.group):hover *)`, every `peer-hover:`
with a `~` in the same place, and its typography's links as `.prose
:where(a:hover):not(…)`; read as selectors no compound could be named in,
any one of them made every move of the pointer build the document again —
half a second a move on nextjs.org's blog at 2x on macOS, six moves
answered a second, where the frame that repaints a move is now a
millisecond. A `:has()` that tests the hover is
an anchor above it, in a function or out of one. A sibling combinator
reaches the later siblings of the compound it follows and of no other, so
one `.peer:hover ~ *` in a sheet does not make a hovered table row restyle
every row after it. Of the elements a move reaches, only those the rules
testing `:hover` answer differently for than before, or whose parent's
style changed, are styled again; the rest of a hovered card or row keep
the styles they have. Only a function that takes no plain selector list —
`:nth-child(… of :hover)` — is left as one that could reach anything.

**A compound that leads below reaches the subject, not all that is in its
element.** `:hover > .anchor-link`, Bootstrap's docs' way of showing a
heading's anchor, names every element the pointer crosses — `*` — and what
it changes is that element's children that are `.anchor-link`s. Read as
reaching all that is in each element, it reached the whole of a page of
7,800 elements and built it again at every move, 180 ms a move; now it
reaches the anchors. The same goes for a descendant, `.heading:hover
.anchor`, and through a pseudo-element, `p:hover > a.pilcrow::after`. A
subject with a function in it — `:not()`, `:is()` — may ask more of its
element than the matcher sees, and reaches all that is in the element as
before. A subject inside an inline `<svg>` brings the drawing, which is its
box.

**A shadow tree's edge costs only the hovers that reach it.** A rule at a
tree's edge — `::part(button):hover`, `:host(:hover)`, `::slotted(a:hover)`
— is matched outside the indexes a restyle in place asks, so a move that
flips the state of a host, of an element in a tree or of one a slot takes
builds the boxes again. Every other move is restyled in place: MDN's one
`.button::part(button):hover` made every move over its page restyle all of
it from the sheets, 140 ms a move. A `:host-context()` or a `:has()` that
tests the state at an edge, and one written before a `::part()`'s host,
can be answered by an element outside any tree, and still makes every
move build.

**An `opacity` that starts or stops a stacking context is restyled in
place.** `a:hover{opacity:.8}` makes the link a group and its layers one
list among its context's, and moves no box: the order its layers paint in
is worked out again from the styles, as a `z-index`'s is. It built BBC's
page again at every such link.

**What a hover cannot restyle in place, it builds again with the other
styles kept.** Text set bold on hover, a `display`, content a
hover gives a `::before`, a list marker the element colours, a translation
that would make a box the containing block of what is in it, a rule at a
shadow tree's edge: the boxes are
built and laid out again, as every hover's used to be. But the move reached
the same few elements, and every other element's style is what it was, so
the build takes those from the tree it replaces and matches selectors for
the ones it reached alone. Matching was most of such a build: on that blog
a frame of 550 ms came to 150, most of which is the layout. `:active` does not
move with the pointer, so a selector testing it changes nothing as the pointer moves.

**A hover waits for a scroll to stop.** Core asks again what is under a
pointer that has not moved after every frame that moved the content
(`hover follows content`, react-x11#793), and while a document scrolls that
is every frame. The document holds the question until the content has been
still for a tenth of a second — the interval WebKit waits before the mouse
move it sends itself after a scroll — and answers it once. What was hovered
stays hovered as it scrolls away, as it does in a browser, and a move of the
pointer itself is answered at once, scrolling or not. The cost this avoids
is every frame's: that blog scrolled at 3 to 5 frames a second under a
parked pointer and 52 with the pointer off the page, and scrolls at 52
under it now. It is a hold and not a throttle because the expensive case is the one
that matters: a hover that builds the boxes again once a rest is a pause
nobody sees, and once every tenth of a second of a scroll is the scroll.

**The pointer over a control's widget is over the control.** A field, a
select or a checkbox is a widget of core's mounted over its element's
box, and an `<iframe>` is what the host mounts there, so the
pointer on one has left what the document draws, and its moves are the
widget's. It is still over the element, and the document hovers the
element and everything around it, as a browser hovers an `<input>` and
the card it is in: `input:hover` restyles the field, and a `.card:hover`
holds as the pointer goes from the card onto its field. The hover goes
only when the pointer leaves the `<Html>`. A widget a scroll brings under
a still pointer is hovered once the scroll stops, as anything else is.

**The cursor is the document's.** Over a link it is the `pointer` the
user-agent sheet gives `a[href]`, wherever a page writes `cursor` it is
what the page wrote, and where nothing says, it is the text I-beam over
text a selection can start in and the arrow elsewhere, as Blink's
`ShouldShowIBeamForNode` has them: over `user-select: none` text and
generated content, the arrow. Core asks the
element for the point as the pointer moves (`cursorAt`, react-x11#757): a
document is one node with a cursor for each part of it. A `url()` cursor
is not loaded, and falls back on the keyword its list ends with, which CSS
UI 4 requires: a `cursor` with no keyword after its images, or one no list
names (`cursor: bogus`), is dropped, as a browser drops it, and the cursor
before it stands.
`getComputedStyle` writes each of its images as `background-image` writes
one, a `url()` as a string, `url()` itself as `url("")`.

**What is under the pointer is what was painted there last**, for the
cursor and the hover. `elementAt` and `hrefAt` lay out first a document
that changed since — a `refresh()`, a sheet that arrived — as `elementRect`
does, so a host that changed the DOM and asks what is under a point before
the next frame is answered from the change. All four share one hit test,
which reaches every place a box draws, including what overflows it, as
long as the box does not clip. So a page that sets `html, body { height: 100% }` and runs longer
than that still has links below the first screen. A clip hides only what
it holds, not a positioned box whose containing block is outside it, and
paint draws such a box past the edge. The hit test finds it there too:
the Zen Garden's archive links are absolute items in an `overflow: hidden`
list that has no height of its own. What a `clip` or a `clip-path` cuts
away of a box is not drawn, and is not under the pointer either, though the
point is inside the box. Where two boxes overlap, the answer
follows CSS paint order, `z-index` included. A box painted with the
positioned ones is ordered among those of its stacking context however
deep it is, as paint orders it: a `z-index` on a box in a relative box
with none is the page's, a stacking context that is not positioned is
found where it is drawn over the box after it, and what a stacking
context sets below its flow is over the context's own box. What the
lines paint — their text, their inline-blocks and images, and the flex
items of the flow — is ordered by the document as paint orders it: the
word drawn over an inline-block is under the pointer, and a flex item is
over the background of a block after it. An infobox
floated out of one section and hanging over the next keeps its links, and the next
section's box does not take them. A box that is not visible is not under
the pointer, and nor is one with `pointer-events: none`: the pointer
passes through it to what is, and a box inside it that sets either back
is still found. A closed menu laid over a page, hidden until it opens,
takes nothing from the page under it. A box fixed to the viewport is found
where the scroll draws it, wherever its parent was laid out.

**A selection starts in what the press is on.** Selecting asks the same
hit test, as every browser does (no spec says how a press picks the
boundary point). On text, the press lands on the letter under it. On a box,
it lands on the box's in-flow text nearest the point; failing that, on any
text inside the box; failing that, at the box's place in the document. So
a paragraph a page paints over a large faint word takes its own press and
drag, and so does the gap between two paragraphs over that word. Zen
Garden 220's preamble over its fixed "Est. 2003" is the case. Text with
`pointer-events: none` is not where a press starts: the press goes through
to what is under it. Nor is text nobody can see, which a press nearest it
passes over, as Blink's does, and which a selection across it neither
lights nor sets in its `::selection` colour. The caret and the bands of text fixed to
the viewport are where the scroll draws it.

**What `user-select: none` keeps out is no part of a selection.**
`user-select` (and `-webkit-user-select`) is CSS UI 4's: `none` leaves
an element's text out, and `auto` inside it is `none` too, so a toolbar's
labels are out however deep, while `text` takes a descendant back in. On a
`::before` or an `::after`, `auto` is `none`, so generated content — a
`<q>`'s quotes, a heading's counter, a link's arrow — is drawn and never
selected, as no browser selects or copies it; a rule that gives the
pseudo-element `user-select: text` takes it back in. Such text is left out
of what the element tells core it holds (`textContent()`), so a copy
leaves it out, and the highlight passes over it. A press on it starts no
selection and leaves the one there is, as Blink's does: a button a page
drew pressed with a paragraph selected does not take the selection away.
`all` and `contain` select as `text` does.

**`text-wrap: pretty` breaks lines where Chrome breaks them.** CSS Text 4
asks for better lines than the greedy ones and leaves how to the user agent,
so this follows Blink's score line breaker. Where a paragraph's lines end on
one short word — under a third of the line, with no place to break inside
it — its last four lines, and none before them, are broken again where
Minikin's scoring puts them: each line's slack squared, against a heavy
penalty for the word left alone. It keeps as many lines as there were, or
the lines stand. A paragraph is a block's text, or the part of it a `<br>`
ends, and most end on a longer line and cost one comparison a line. As in
Blink, a paragraph keeps its lines where one of them overflowed or had a
word cut to fit it, and a block does where it has a `::first-line` style or
an inline box with `box-decoration-break: clone` — the inline `<code>` many
a blog clones its padding onto, which Blink's line breaker turns the scoring
off for. The places a line may break are UAX #14's, from the `linebreak`
package ntk breaks every line with, less those Blink's own table for two
ASCII characters leaves out: `and/or` breaks at no slash. A break is asked
of the text engine by making the space a line ends on a line separator, as
long as the space, so every offset in the text holds. A place to break with
no space to make one of — after a hyphen, between two ideographs — cannot
be asked for, and a paragraph whose best breaks include one keeps its lines
where Chrome would break it there; so do lines beside a float or around an
image or an inline-block. An inline box in a font or a line height of its
own, or a `text-indent`, has its lines made a piece at a time, and they are
scored and made again with the breaks asked for.

**`text-fit` scales a line's text to fill it, as Chrome 158 does.**
CSS Text 5's `grow` and `shrink` set each line's text at its size times the
factor that makes the line as wide as its box.
The factor is the line's scalable text and the room left over, over its
scalable text: an atomic inline, an inline box's edges, a letter spacing of a
length and a `text-indent` are not scaled.

- `consistent`, the mode a fit names none of, scales every line by the least
  factor.
- `per-line` scales each line by its own, but for the last line and a line a
  forced break ends.
- `per-line-all` scales every line by its own.
- A percentage is the most `grow` scales by where it is 100% or more, and the
  least `shrink` does where it is 100% or less.

`grow` takes no factor under 1, and `shrink` none over.
The lines keep where they broke, a quarter of a pixel short of the line, and
the lines stand where the scaled ones would break anywhere else: a line that
broke where no space is, or where the scaled text would go past it.
An inline box's rect and background are as tall as its scaled text, at the
factor of the first line it is on.
Where every line is scaled alike, the block's own face is too, so a line
shrunk to fit is as tall as its smaller text, as in Chrome.
A block beside a float fits nothing, as the specification has it, and nor does
a vertical line or one measured for its width.
`getComputedStyle` reads `text-fit` without `consistent`, with nothing after
`none` and with a calculation as the percentage it comes to, and it inherits.

**`@supports named-feature()` is true for what this does of CSS Conditional
5's named features.**
`anchor-position-follows-transforms` is true: an anchor drawn through a
transform is placed against as it is drawn.
`single-axis-scroll-container` is true: a `clip` beside an axis that scrolls
scrolls nothing on that axis, as `overflow` says above.
`gamut-mapping` is true, where Chrome answers false: a colour outside the
gamut it is drawn in is mapped into it, as the colours above say.
A name is read in any case, as Chrome reads it, and anything that is not one
identifier is false.

**A table's rows go in the row group HTML's parser implies.** A `<tr>`
straight in a `<table>` opens a `<tbody>` round it, as does a cell, which
opens the row too; a cell in a section opens its row, and a `<col>` its
`<colgroup>` (HTML 13.2.6.4.9). htmlparser2 opens none of them, so a
table's rows were its children, and `tbody > tr`, `table.tBodies` and a
script's walk of the tree found another tree than a browser's. They go on
the parser's own stack, so its end tags close them — a `</tbody>` in a cell
ends the cell and the row, as Acid3's table has it.

**SVG and MathML are read as HTML's parser reads them.** A `</p>`, a `</br>`
and a `<font>` with a `color`, a `face` or a `size` end foreign content as a
`<div>` does. An integration point is one in its own language only: `<svg><mi>`
is SVG's and `<math><title>` MathML's, and an `<annotation-xml>` holds HTML only
where its `encoding` says so. A name means nothing else it means in HTML there,
so an `<input>` holds what comes after it, a `<td>` in a `<td>` nests and an
`<html>` is an element like any. An end tag closes as all three engines have
it: with an HTML element open in a `<foreignObject>` a `</svg>` is ignored, as a
`</div>` is whose `<div>` is outside the drawing, and a `</td>` is not, since a
table's scope stops at no integration point.

**Mis-nested HTML is read as a browser reads it.** The tree is built as HTML's
parser builds it (13.2.6), mode by mode, and every chain of up to five tags from
the formatting elements and blocks, a table's parts and a document's own tags,
some 2.6 million documents, comes out as all three engines read it where they
agree. An end tag goes by HTML's scopes, so a `</span>` over a `<div>` is
ignored and the `<div>`'s own end tag closes the `<div>`. A formatting element
closed from under what it holds is made again around what comes after it, as
the adoption agency has it: `<p><b>x<p>y` has a `<b>` in each paragraph, and a
`</b>` across a block leaves a `<b>` in front of it and one inside it. What is
out of place in a table is put in front of it, so `<table><div>x</div>` has its
`<div>` before the table and text in a table its text, while a hidden `<input>`,
a `<script>`, a `<style>` and a `<form>` are the table's own. A `<template>`'s
content goes on in the mode its first tag gives it, a `<frameset>` takes the
place of a body nothing has been put in, and a carriage return is a line feed.
Where `scripts` is on, a `<noscript>` holds its content as text, as in a browser
that runs scripts, and with it off, markup, as in one that does not.
A `</form>` leaves what the form holds open, a second `<form>` is turned away for
as long as the parser points at the first, and in a table a `<form>` closes as it
opens and owns the controls that come after it, which is why a page reads
`input.form` where `closest('form')` finds nothing.

What is still read otherwise than a browser reads it is the tokenizer's, which is
htmlparser2's: a `<script>` holding `<!--<script>` ends at its first `</script>`,
where a browser reads on to the second. SVG's and
MathML's attributes are lower-cased (`viewbox`), and a `<?…?>` is a comment, as
Firefox and Safari read it. A frame's scripts run once its document is parsed,
and a document `document.write` fills is parsed at `close`, running none of its
scripts.

**An `<html>` or a `<head>` inside the document is no element.** HTML's
parser ignores an `<html>` once the document has one, and a `<head>` once
the head is behind it, as it ignores a second `<body>`: the attributes of
an `<html>` or a `<body>` go on the ones there are, where those have none,
and a doctype past the document's start is left out (HTML 13.2.6.4.7).
WordPress saves a post through PHP's DOM, which writes a whole document
round it, so a blog's article can hold an `<html>` and a `<body>` of its
own; made elements, they parted the article's blocks from the column
whose `> *` rules space and centre them.

**Nesting is capped at 256 elements, as Blink's parser caps it at 512.**
Everything from the cascade to paint recurses on tree depth, so a
degenerately nested document — a few hundred unclosed `<div>`s, a runaway
template — would otherwise be a stack overflow far from its cause. The
parser puts what is opened deeper into the element at the cap, as Blink's
does, so what is lost is the nesting and not the content; and the box
builder still stops at 512 boxes, counting the anonymous boxes a table
builds round each level, and drops what is deeper: a `display:
table-cell` in another is four boxes a level, a table, a row group, a row
and the cell, so it stops 128 cells deep. Documents this deep are not
documents.

**Lengths are kept to what a browser holds.** A length is ±33,554,428
pixels at most, as a browser holds one and as `calc()` already made an
infinity, and a font size 10,000 pixels, as Chrome keeps it: a `1e308px`
height added up to an infinite document, and a text engine handed a face
millions of pixels high shapes and caches glyphs that size.

**A document that cannot be laid out or painted is left blank.** What
still throws — the limit of a text engine or a server that one more
document finds — does so from a paint, where a throw is the application's
end, for a document it did not write. It is caught, the document is left
blank, and the error is reported once through `console.error` outside
production; a change to the source, or the width, tries again.

**A character the text engine cannot shape is drawn as U+FFFD.** The engine
picks the face a character is drawn in, and it can pick one its shaper has
no glyphs in: a bitmap-only colour emoji font (`CBDT`) — what fontconfig on
most Linux desktops answers first for an emoji — has no outlines fontkit
can make a glyph from, and the shaper throws. That used to be the whole
document left blank, for an emoji in a heading. A layout that throws is now
tried again with each character that cannot be shaped in its run's face
drawn as U+FFFD (a character past the BMP as U+FFFD and U+FE0F, the same
length in UTF-16), found by laying each out alone and remembered per face.
The document's text is untouched — selection, copy and the accessors see
the page's own characters — and the first stand-in is reported once through
`console.warn` outside production.

## XML documents

`contentType` says what `source` was served as. An XML type —
`application/xhtml+xml`, `image/svg+xml`, `text/xml`, `application/xml`,
anything `+xml`, as `isXmlType` answers — has it read by XML's rules, where
any other reads it as HTML, what it reads for every document with no type:

```tsx
<Html source={text} contentType="application/xhtml+xml" baseUrl={url} />
```

What that changes:

- **Nothing is implied, moved or dropped.** No `<html>`, `<head>`, `<body>` or
  `<tbody>` the document did not write, a `<td>` outside a table stays where it
  is and is laid out as a table's anonymous boxes have it, and a `<meta>` in a
  drawing's `<metadata>` stays in the drawing. A `/>` closes any element.
- **What a `<style>` holds is XML's.** References are read, a CDATA section is
  text, and a comment is a comment: a sheet in `<!-- -->` is no sheet here,
  where HTML reads it as one.
- **Names have their case.** `DIV` as a selector is no `<div>`, an element
  written `<DIV>` is no HTML element, `[data-Up]` is that attribute, and a value
  has its case wherever HTML compares one without. Nothing is in quirks mode.
- **An element is what its namespace says.** `xmlns` and its prefixes put it in
  one, so `<h:div xmlns:h="http://www.w3.org/1999/xhtml">` is a `<div>`, and a
  `<div>` in no namespace is an inline box of no look, which only a sheet's
  rules for that name reach. A selector with no `@namespace` matches a local
  name in any namespace, as it does in a browser, and one with a prefix what
  [its sheet declares](#namespaces-in-selectors).
- **The root element is whatever it says.** `:root`, a `rem` and the canvas's
  background are of it, and it is blockified. A drawing at the top has nothing
  around it: an `<svg>` that says no size fills the window, and one that says a
  size is cut to it whatever its `overflow`.
- **A document that is not well-formed is the error and nothing of it**, as
  Firefox shows it, and runs none of its scripts. An undeclared name is such an
  error unless the doctype's public identifier is one of those HTML 13.4 lists,
  XHTML's and MathML's, under which HTML's named characters are defined:
  `&nbsp;` is well-formed under a Strict doctype and nowhere else. No DTD is
  fetched. An internal subset's `<!ENTITY>`s and `<!ATTLIST>` defaults are read.
- **`<?xml-stylesheet?>` in the prolog links a sheet**, of `type="text/css"` or
  none and no `alternate="yes"`, ahead of every sheet in the document, and holds
  the scripts after it as a `<link>` does.
  So does one a script puts before an HTML document's root, as Chromium and
  Firefox apply it, holding no script; one an HTML document's markup writes is
  a comment.

**Scripts run**, where `scripts` is on, as HTML 13.4 has an XML parser run
them: a `<script>` in XHTML's or SVG's namespace, in tree order, each where the
parser met it, seeing what came before it and no more, and `async`, `defer` and
`type="module"` mean what they mean in HTML. An SVG one's source is `href` or
`xlink:href`. One in no namespace, or MathML's, is not a script. The document
hears `DOMContentLoaded` and `load` as any does, and `document.contentType`
says the type. `document.write`, `writeln`, `open` and `close` throw an
`InvalidStateError`, `createElement` keeps its name's case and makes XHTML's
elements in `application/xhtml+xml` and elements of no namespace in any other
type, and `querySelector` matches as a sheet does.

An XML document is read once all of it is here, since what is wrong with one
decides what it is, and that may be its last byte. So `partial` defaults to
false for one, and a host that streams sees nothing until it says the stream
has ended, where HTML is drawn as it comes.

**A frame's document is XML by what it was served as**, in an `<iframe>`, an
`<object>` or an `<embed>`, and all of the above holds in it: a drawing's root
fills the frame where it says no size, a square `viewBox` centred in the
default 300 by 150, and is cut to a size it says. One with a script in it runs
in a realm of its own, as HTML's does, where `<Html scripts>` draws frames: a
drawing's `<script>` and a `src` run there, and what it declares is its
window's. With `frames: false` it stays as it was, the inline scripts of
XHTML's in the page's realm, each its own function, and none of a drawing's.
A frame's document is parsed whole before its scripts run, as an HTML frame's
is, so a script in one sees all of it, where one at the top sees what came
before it.

Not here: XSLT, which a `text/xsl` instruction asks for and nothing does.

### Namespaces in selectors

A sheet's `@namespace` rules say what its selectors' prefixes mean, in an HTML
document as much as in an XML one (CSS Namespaces 3; Selectors 4, 5.1 and 6.1).

| Selector               | Matches                                                                        |
| ---------------------- | ------------------------------------------------------------------------------ |
| `ns\|e`, `ns\|*`       | `e`, or any name, in the namespace `@namespace ns` declares                    |
| `*\|e`, `*\|*`         | in any namespace, and in none                                                  |
| `\|e`, `\|*`           | in no namespace                                                                |
| `e`, `*`, `.a`         | in the default namespace where the sheet declares one, and any where not       |
| `[ns\|a]`, `[ns\|a=v]` | an attribute in that namespace, with any of `=`, `~=`, `\|=`, `^=`, `$=`, `*=` |
| `[*\|a]`, `[\|a]`      | an attribute in any namespace, and in none                                     |

- **An `<svg>` in an HTML document is SVG's**, so a prefix for
  `http://www.w3.org/2000/svg` and `svg|rect` work there, a `<math>` is
  MathML's, an HTML element is XHTML's, and what a page's `createElementNS` or
  `createElement` makes is in what it was made in, wherever it is put.
- **A default namespace is every compound's**, a compound with no type among
  them: under `@namespace "http://www.w3.org/1999/xhtml"`, `.a` is no element of
  a drawing. It stops at the subject of each entry of an `:is()`, a `:where()`, a
  `:not()` and a `:has()`, unless that names a type or `*`, so `*|*:not(.a)` is
  of every namespace. No default namespace reaches an attribute.
- **A prefix nothing declares makes its selector none**, and the rule goes with
  every selector in its list and all that is nested in it. An `:is()` and a
  `:where()` forgive it, as they forgive any entry, and a `:not()` does not.
  A `@supports selector()` in a sheet holds only for a prefix declared above
  it; `CSS.supports()`, which has no sheet to declare one, takes any prefix.
- **A declaration is its sheet's**: no other sheet sees it, an imported one
  included. It stands after `@charset` and `@import` and ahead of everything
  else, anywhere else it is dropped, and the last one of a prefix is the one
  that counts. A URL is compared as the text it is, so
  `http://www.w3.org/1999/xhtml/`, with its slash, is another namespace.
- **In an HTML document an attribute is in a namespace only where the HTML
  parser puts it**: `xlink:`, `xml:` and `xmlns:` on an SVG or a MathML element.
  On an HTML element, and for any other prefix, the colon is a letter of the
  name. An XML document's prefixes mean what its `xmlns` declarations say, and
  what `setAttributeNS` sets is in the namespace it was told.
- **A page's own query declares no namespace**, so `querySelector('*|e')`,
  `|e` and `[*|a]` work, and `ns|e` throws a `SyntaxError` unless an `:is()`
  forgives it, as in a browser.

All three engines were asked some 1,600 of these, in an HTML document and an
XML one. Where they differ this is mostly with two of them, and in one place
with the specification against two: in a list, Chromium and WebKit let only the
last entry's subject stand clear of a default namespace, and Firefox and
Selectors 4 let every entry's, which is what this does.

Not here: a plain `[xlink\:href]` asks for the name an attribute is kept under,
so it finds SVG's `xlink:href` and `[xmlns]` finds a declaration, where in a
browser neither is an attribute of that name. And `:first-of-type` and its kin
in a page's own query of an XML document go by local name alone, where a sheet's
go by namespace as well.

## Streaming

`partial` works the way `<Markdown partial>` does, and rather better: the
parser is a real streaming one, so a `source` that extends the last one is
written as a **delta**. The nodes already parsed keep their object identity,
which means their computed styles, their boxes and their laid-out lines
survive; only the tail is new work. A `source` that is _not_ an extension
resets the parser, because a mid-document edit can change the tree
arbitrarily.

Set `partial={false}` when the stream ends.

**The delta is available only until then.** Ending the parse is final — an
ended parser cannot be extended — so once `partial` is false, every later
`source` re-parses, whether it extends the last one or not. That is the right
trade for a stream, which has nothing more to send. It is the wrong one for an
editor that hands over the whole document on every keystroke: leave `partial`
at its default there, so typing at the end stays an append and only a
mid-document edit costs a re-parse. The cost of leaving it true is that the
parser is never ended, so a document whose tail is an unfinished construct —
`<p>hi` mid-word — stays buffered until it closes.

## Manipulating the DOM

The document is [domhandler]'s tree — plain, mutable objects that
[domutils] operates on directly. This package re-exports the four splice
operations that are easy to get wrong (`appendChild`, `removeNode`,
`replaceNode`, and `createHtmlElement`/`createText`/`parseHtmlFragment` to
build nodes), because a domhandler node carries `parent`, `prev`, `next` and
`children` and a splice has to keep all four straight.
`parseHtmlFragment(html, false, element)` reads the markup as what `element`
holds, as its `innerHTML` does: in a drawing a `<path/>` closes itself and a
`clipPath` keeps its capital.

After mutating, call `handle.refresh()`. That is explicit on purpose:
observing a plain object graph would cost a proxy per node and tax the static
render this is built to make fast, in order to speed up the path it is not.
Mutation is supported; it is not where the performance budget went.

A refresh reads the document again whole, attributes included: what is
worked out once for an element and kept — the drawing of an inline `<svg>`,
the `var()`s in a shape's presentation attributes, what a `:has()` answered,
the language a `<meta http-equiv="content-language">` sets — is worked out
again. So a `viewBox`, a gradient's `id` or a `<meta>`'s `content` changed
anywhere in the tree is drawn as it is now.

### Telling it what changed

A refresh with no argument styles every element again, which is always
right and costs what a first rendering does: some 60 to 100 ms on a page of
600 cards on X11, whatever changed. A host that knows what it changed — a
script engine keeping `MutationObserver` records does — hands the records to
`refresh`, and pays for the change:

```ts
el.attribs.class = 'menu open';
handle.refresh([
  {
    type: 'attributes',
    target: el,
    attributeName: 'class',
    oldValue: 'menu',
  },
]);
```

`HtmlChange` is a `MutationRecord`'s shape, so the same list feeds both,
but for `shadowRoot`, which no `MutationObserver` reports:

| `type`          | What it says                                                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attributes`    | `target`'s attribute `attributeName` was set or removed. `oldValue` is what it was, `null` for none; left out, a `class` or an `id` change is taken for a change of every one a selector tests. |
| `childList`     | Nodes were added to `target` or taken from it, every one of them listed in `addedNodes` and `removedNodes` — which is how a `<style>` coming or going is found.                                 |
| `characterData` | A text's or a comment's data changed.                                                                                                                                                           |
| `shadowRoot`    | `target` took a shadow tree, or the sheets its tree adopted changed. No selector outside it can tell, so what can differ is the host and all it holds.                                          |

The list has to hold every change since the last refresh. From it the
component works out which elements' styles can have changed, from where each
selector tests what changed: in its subject, the element changed; before a
descendant or a child combinator, what is in it; before a sibling
combinator, its later siblings; in a `:has()`, the elements around it. Then:

- **Where all that changed is ink** — a colour, a background, an opacity, a
  transform — the boxes take their new styles where they are, as a hover
  does: a class that colours one paragraph of those 600 cards costs 3.5 ms
  where it cost 106.
- **Where it moved a box positioned out of the flow** — an inline `left`
  stepping a box across the page — the boxes are built again, keeping every
  other element's style, and what is repainted is where the box was and is.
- **Otherwise** the boxes are built again keeping every other element's
  style, and the document is laid out: a class that changes a card's font
  size went from 59 ms to 27, and a text changed from 66 to 21.

Some changes are refreshes of everything however they are told: a
stylesheet coming, going or reading otherwise, a `<meta>` or a `<base>`
changing, and a `:has()` that every element could be the element of and
that reaches past it — `:has(.x) span`, with nothing else in its
compound — or one inside `:nth-child(… of …)`, and a selector in a function
in a `:has()` that may read past its element, `:has(.a:is(.x .a))` above it
and `:has(+ .a:is(.x ~ .a))` before it. A `<link>` or a `<style>`
is a stylesheet only as far as the cascade reads it: a bundler's `data-`
mark on a sheet's `<link>`, an icon's `href`, a `<link rel="preload">`, or
a sheet's `<link>` put in before its sheet is in — which is a change when
the sheet comes — restyles what tests it, as any element's attribute
would. A `:has()` restyles from the elements whose answer to it changed,
found among those around the change — its ancestors, and where the
argument starts at a sibling, `:has(+ .x)`, their earlier siblings — by the
rest of the compound the `:has()` is in: `.card:has(.x) .title` restyles
the cards around the change and what is in them. An attribute selector is
a change only where it answers otherwise for the value the attribute had
than for the one it has: Primer's `[class*=PricingOptions__item]` is no
change of a heading's class, and made every class change on
github.com/features a refresh of everything. A rule at a shadow tree's
edge — `:host()`, `::slotted()`, `::part()` — reaches across it: what it
tests reaches the element it is tested of and everything below it, in its
shadow tree and its slots as well. A document with shadow trees whose
rules stay inside them is told what changed as any other is: Next.js
mounts one such tree on every page, its route announcer, and a page that
paid for a refresh of everything at each change for it laid itself out
again at every frame. A change under an element that is `display: none`, a comment, a
change to what is not in the document yet — a fragment a script fills
before it appends it — and an attribute nothing reads but a selector that
names none (a `data-` attribute no rule tests) restyle nothing at all. Nor
does an attribute that is as it was before the first of the list's changes
to it said it was — set to the value it had, or set and set back: DOM makes
a record for each, a `classList.remove` of a class the element does not
have, a `style.setProperty` of the value it holds, and a page that writes
them at every frame built the boxes at each, where a browser compares and
restyles nothing. The inside of an inline `<svg>` has no boxes: a change
there draws the drawing again.

## Performance

The pipeline is staged so that the two things that happen most often cost the
least:

| What changed               | What re-runs                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source`                   | parse (incrementally), style, box, layout, paint                                                                                                 |
| a stylesheet               | style, box, layout, paint                                                                                                                        |
| the DOM                    | style, box, layout, paint                                                                                                                        |
| the DOM, told what changed | style of what it reaches; box and layout only where that moved something; paint of only what changed where that was ink or a box out of the flow |
| the width                  | layout, paint                                                                                                                                    |
| a `@media` band            | style of what it reaches, box, layout, paint                                                                                                     |
| a container query's answer | style of what it answers for, box, layout, paint                                                                                                 |
| an expose / scroll         | paint, culled to the damage rect                                                                                                                 |

Nothing in a computed style depends on the width — percentages and `auto`
survive unresolved into layout — which is what makes a resize skip the
cascade. Every box carries the ink bounds of everything it and its
descendants draw, and past a size threshold a child list carries a sorted
viewport index, so an expose of a 40-pixel strip in a very tall document
finds the boxes that overlap it by binary search rather than by scanning
the document. The selection walks prune the same way — by each subtree's
document range, and by ink-bounds distance for hit testing — so a drag costs
the paragraphs it crosses. And a paragraph is one glyph batch: ntk's text
layout draws all of its lines in a single composite.

**A sheet is parsed once while the document keeps it.** A sheet a script
puts in, or one that arrives late, makes the cascade again, and the cascade
takes every sheet it had from the one before rather than parsing it again:
a sheet is the same parse where its text, its base URL and the media it is
under read as they did, and, where it names a cascade layer, where the
layers ranked before it are the ones its parse saw, since a layer's rank is
the order the document's sheets first name it in. Each is taken once a
cascade, so a sheet linked twice is two parses. GitHub's repository page
carries 3.7 MB of CSS, most of it in Primer's layers, and its scripts bring
three sheets as it loads: each made the cascade again in some 210 ms, and
in 85 now, and the load settles 140 ms sooner.

**Text layouts are kept from one pass to the next.** An edit re-parses the
document and lays it out again — any character of an HTML string can change
any box — and most of a layout pass was the text engine setting paragraphs
it had set the pass before. So each is kept under what went into it (the
runs' text and styles, the width, the alignment), and a pass asks the engine
only for what changed: an edit or an append to a 600 KB document went from
355 to 128 ms on macOS and from 202 to 93 ms on XQuartz. A run carries no
element for this to work — a layout made for one parse is shown for the
next — which is why hit testing goes through the document's text index
rather than through the run. The pass before's layouts are all that is
kept, so a document costs one pass of them and the ones an edit replaced.
A layout is filed under a number hashed from its width and the ends of its
text, and found by comparing what it was made from, the fields named one
by one: each run's, which `TextRun` has, the block's style, which is a
run's without the text, and the options. Spelling all of it into one
string key meant 3 MB of strings a pass at 600 KB, built, hashed and
compared, and a tenth of an edit went on finding the layouts; a summary
spelled as a string, and walking each object's own fields, were still a
fifth of a pass's layout. The natural line height a `line-height: 1.5` is
converted against is kept per style for the same reason, found by the
style object before its face: every paragraph asks, and on CoreText every
answer was a call to the native side.

**A resize lays the document out once a frame.** Core asks an element for
its height at the width it was last measured at, as well as at the one it
has now, to find out whether a relayout changed what the element needs.
The boxes hold one width, and the document answered the other by laying
itself out there, then at the new width again for the pass after: three
passes over all of its text a frame. The size a width came to is kept
instead, a few widths deep, and answers until anything a layout reads
changes: the source, a stylesheet, a resource, the hover, the viewport
height where the document reads it. A `vw` or a `vh` is a number once
computed, so the elements whose styles hold one are styled again when that
side of the viewport moves — and under them only those whose parent's style
came out other than it was, as a `font-size: 2vw` hands on — while every
other element keeps its style, and a document whose styles hold neither
skips the cascade on a resize — whatever its sheets mention: Wikipedia's
skin has a `75vw` under classes its pages are not served with. Python's
documentation holds a `vw` on one of its 19,680 elements, and every pixel
of a drag styled them all again: a frame of the drag went from 208 to 93
ms on X11. Only a container query's `vw`, which a rule's match turns on,
styles everything again. Only a size comes from it; paint and the selection read the boxes,
and those are only ever laid out for real. A frame of a window resize at
600 KB went from 573 to 196 ms on macOS and from 256 to 86 ms on XQuartz.

**A breakpoint restyles what it changes.** A resize across a `@media`
breakpoint styles again the elements the rules it turns on or off match,
and under them only the elements whose parent's style came out other than
it was — the rest keep the styles they had — and a breakpoint whose rules
match nothing in the document styles nothing. Wikipedia's 1120px
breakpoint turns 55 rules over that match 27 of the article's 4,386
elements, page grids at the top of every subtree; every element was
styled again there, and a crossing's build went from 130 ms to 53 ms at 2x
on macOS. A document with a `@keyframes` or a `@font-face` under a media
query, or a shadow tree, is styled again whole, as before. A query on the
viewport's height or its aspect ratio — `(orientation: portrait)`,
`(min-height: 600px)` — is a breakpoint of the same kind: its answer is
part of the band a viewport is in, so a drag restyles at the step where it
turns and at no other. Tailwind's docs have an orientation query, and it
had made every step of a drag style the page again.

**A container's query restyles what it answers for, after the layout
that sized it.** A container's size is layout's, and layout comes after
the styles, so the cascade answers a container query for the size the last
layout gave the container, and notes, for each element, which container
each of its queries and container units asked and what it came to. Each
layout then measures the containers asked, and the elements whose answers
it moved, and no others, are styled again, the boxes built around every
other element's kept style, and laid out again. A width that moves a
container across no query's answer restyles nothing, as a width across no
`@media` breakpoint does. An element a container rule could reach, or
whose style holds a container unit, computes its own style rather than
sharing one with the elements alike in every other way, since they can be
in containers of other sizes. A layout that only asks the document's least
width, core's content floors, asks no container: size containment leaves a
container's inline size its own whatever its queries make of what is in
it. A container a dragged width's layout set aside keeps the size it had
until the drag ends.

**A width that keeps moving lays out what can be seen.** A window edge
dragged moves the width a frame at a time, and a long page laid out whole
at each step cannot keep up: Wikipedia's article on the X Window System is
26,000 pixels of text and some 60 ms a layout at 2x on macOS. A width that
moves again within 200 ms of the last layout at another width is a drag's,
and its layouts stop a viewport past the bottom of the one the pane shows.
A block's children that start below that are set aside: not laid out, and
reached by nothing that reads the layout — the paint, the hit test, the
form controls and the videos mounted over the document — while the block is
as tall as they were when last laid out. A field with the focus keeps its
widget where it was, which is out of sight, since a widget unmounted takes
the focus and the caret with it. Where the pane that scrolls the document
can follow what it shows (react-x11 2.45.0), the block at the top of its
viewport stays where it is on screen at every width — the pane's offset
moves by as far as a layout moved the block, in the same pass — and the
blocks that ended above it are kept as they were, so a drag half way down
a long page lays out what can be seen and not everything above it. 150 ms
after the width rests the document is laid out whole, and where the window
says a drag of its edge is under way — a Mac's does, and a `<Frame>`'s pane
hears it from its host — only once the drag ends, since a hand that pauses
is still dragging. What can be seen is laid out as the whole
layout lays it out, so the one thing on screen that differs is the scroll
bar's thumb, sized to the guess. The first move of a drag is laid out
whole, so a width set once is exact at once, and so is everything else that
lays out; a tree no layout has laid out whole yet — but the one a `@media`
band crossed mid-drag builds, which a layout that stops measures from all
it holds, so a drag across a breakpoint lays out what can be seen too, in
some 64 ms where it took 200; a document of animations the window server
runs; a document less than two such stops tall; a multicol container, whose columns
balance all of what it holds; and a document with a fixed box, or an
absolute one placed against something laid out, inside what a layout would
set aside, since it would be missing from where it is drawn. On that
article the browser example's page lays itself out at each step of a drag
in some 10 ms, where it took 60, and keeps up with a 30 Hz drag.

**A drag the document cannot keep up with is drawn cheaper while it
moves.** Where the window says a drag of its edge is under way, the
element times its own work at each frame of the drag — the layout, a
build, a frame of its animations and the paint — and once two of the last
three ran past 12 ms, most of a frame at 60 Hz, the frames after are drawn
cheaper. A background image whose size moves with the drag — `cover`,
`contain`, a percentage — is drawn at the nearest of sizes 4% apart, over
where it covers and under where it fits, so the raster kept of it is
copied across a few per cent of the drag rather than resampled at every
step; one whose box keeps its size is drawn at its own. And the document's
clock makes no frame of its animations, a box one of them turns or scales
drawn from a surface kept for it: their time runs on, and they are drawn
where it has got to once the drag rests. A frame drawn cheaper says
nothing of what one drawn as at rest would cost, so it decides nothing:
the drag is drawn cheaper at every step until it ends, and from the first
step after a pause, rather than one way and the other at alternate
frames. A hand that holds still for 300 ms, or lets go, has the page drawn
as at rest, pixel for pixel. A window that says nothing of a drag — X11's
— is drawn as at rest. Zen Garden 214's photographs each cover their box,
and an animation its clock made a frame of forty times a second runs over
its header: in the browser example a size a drag asked for was on screen
in 26 ms at the median, where it took 37, and the pane fell behind its
window at none of 96 steps, where it did at 12.

**A page hears less of a drag that fell behind.** A page's script is a
second cycle at each width: its `resize`, or its `ResizeObserver`, asks for
an animation frame, the frame renders, and what that changes is styled,
built and painted over what the width's own layout has just drawn. From
the first frame of a drag that ran past its budget since the hand last held
still, a page whose scripts have had more than a tenth of the time since it
last heard waits to hear of its viewport: its
window's and its `visualViewport`'s `resize`, its media query lists'
`change` and its `ResizeObserver`s. What it reads stays what is there:
`innerWidth`, `matches` and a rectangle answer for the width on screen, and
nothing the page's sheets say waits. It hears where the drag has come to
when its scripts' part of the time comes round, when the hand holds still
for 300 ms, and when it lets go: one `resize` and one `change`, where the
answer moved, and each observer the size it has now, and nothing where the
window is back where the page last heard of it. And a page that waited in
one drag waits from the first slow frame of each drag after it, whatever
its scripts have taken since, since what a reaction costs is known only
once it has run: a webmail page that heard the first width of a drag
reacted for a quarter of a second in the middle of it. A task that runs for 300 ms
is no rest of the hand, or the page's own reaction would tell it again. A
page whose scripts take little hears every width, a drag the document keeps
up with tells every page every width, and so does a window that says
nothing of a drag — X11's — where a resize cannot be told from a drag. How
far a drag is behind is what the document costs: a small document whose
script takes long at each width is told at every step. An
`IntersectionObserver` is told what comes into view and what leaves it, an
observer told of a new target is told at once, and a page's timers and
animation frames run as they did. A frame's document that runs in the
page's realm goes with the page, and one in a realm of its own by its own
element, whose scripts and whose drag those are. A webmail page's `resize`
and its `ResizeObserver` each ask for the same render: in the browser
example its drag painted 10.4 widths a second, each 157 ms behind the hand,
where it painted 4.1, each 349 ms behind.

**A drag draws what it draws again from what it kept.** While the width
moves, a raster is made only of an image at a size the frame before drew
it at as well — each width of a drag is a size of its own for a photograph
that covers its box, and one the drag came back to was made into a raster
nobody copied. A gradient whose stops hold one colour over a run is filled
a run at a time, and only what runs between two colours is shaded: Zen
Garden 214's sidebar, a `linear-gradient` of two colours at 66%, is two
fills where it was shaded and copied down the window at every frame. And a
faded box drawn through a transform keeps the group it is drawn on while
its matrix holds, across a resize that moves it by a fraction of a pixel:
214's enso, an image scaled and faded by an animation, was set from its
paths at every frame. A frame of a resize of 214's wide layout went from
32 ms of paint to 20 on a Mac at 2x, with the page's own pixels, but for
the enso's edges a level or two of 255 apart, and the stop of a hard
gradient that CoreGraphics puts a column either side as it pleases.

**An opaque canvas fills nothing under it.** The element paints its canvas
over all of itself before anything else, so where the canvas is opaque — in
the `Canvas` colour of a scheme of the page's own, or in an opaque colour
its root or body sets — it answers core's `opaqueRect()` with its rect, and
core skips the window's background and the background of every box around
the element, which it filled whole at every repaint of the window. At 2x a
window is three or four megapixels: a frame of a resize of a Wikipedia
article filled it three and a half times, and fills it one and a half.

**A style is computed once per kind of element.** An edit builds the box
tree again, and building it matched every element against the stylesheets
and computed its style: 9,039 of them for a 600 KB report. A document is a
few kinds of element many times over, though, and a style depends only on
the parent's, the element's own tag and attributes, and its ancestors' —
unless a rule reads siblings, position or contents: `+`, `~`,
`:nth-child()`, `:first-child`, `:empty`, `:has()` and css-select's other
names for them. So an element that looks, from the root down, like one
already styled in the same build takes that style object without matching
anything. An element such a rule could reach is matched, and then shares by
what it matched, so the cells of a striped table come in two kinds rather
than needing a style each. The report computes 110 styles, and 112 with its tables striped.
An edit went from 111 to 76 ms on macOS and from 80 to 54 ms on XQuartz, an
append from 118 to 83 ms and from 88 to 59 ms.

**Most rules are answered without the matcher.** An element is asked of
the rules in its buckets — its tag's, its id's and each of its classes' —
and each of them went to css-select, where a class is a regular expression
over the `class` attribute and a rule that names an ancestor climbs to the
root before it says no. A rule that is nothing but its class or its id, as
all of a utility framework's are, is the element's whenever its bucket is
asked. The names that rules ask of an ancestor are kept for each element
as a build goes down the document, so a rule that names one no ancestor
has is passed over without the climb; one whose names are all there still
goes to the matcher. Under a stylesheet of 2,000 utility rules a restyle
of 1,000 elements went from 640 to 379 ms on X11, and on a Tailwind-shaped
page of 6,000 elements 24 deep, matching every element for a build went
from 185 to 51 ms.

**A rule's bucket is anything every element it matches has.** Its
subject's id, else a class, else its type — and where it has none of
those, the first attribute it tests, or `:root`, where the universal
bucket asked every element of every such rule. The subject of an `:is()`
or a `:where()` of one selector is the compound's too: `:is(.a .b)`
matches only what `.b` does. GitHub's repository page had 1,443 rules in
the universal bucket — Primer's `[data-color-mode=…][data-light-theme=…]`
themes, its `:root` tokens, `[hidden]`, `[popover]` — and 295 are left
there: its load went from 1.54 to 1.41 s of processor time, and with its
scripts, which restyle it a dozen times, from 5.9 to 5.5 s; a drag of its
window's edge from 14.2 s to 13.2 over eighty frames.

**A padded inline box leaves its paragraph one layout.** Its padding,
border and margin take room on its line, and one layout of the
paragraph's text has none to give them; set a line at a time instead, the
paragraph cost a layout per line and per box, five for a paragraph with
one inline `<code>` in it. Where nothing on its lines has to be placed a
piece at a time, with no image or inline-block, no float beside it, no
`text-indent` and nothing right to left, each edge goes into the one
layout as a no-break space letter-spaced to the edge's width. It goes to
the line its box's text goes to, and a caret, a point and a selection step
over it, so a selection of a code span's text leaves its padding out. A
frame of a resize at 600 KB went from 172 to 92 ms on macOS and from 124
to 59 ms on XQuartz, and the first paint from 581 to 521 ms and from 549
to 464 ms.

**A document's faces are asked for as soon as its boxes say which.** A face
the application had not set text in before was a synchronous `fc-match`
inside the layout that first reached it: the benchmark report's `th`, at
600, waited 38 ms before its first paint. The box build now keeps the
styles its text is set in, and every face among them the fonts have not
been asked for is warmed before layout starts (ntk's `FontManager#prewarm`),
in one child process for all of them, off the event loop. A layout that
reaches a face still on its way takes the answer rather than asking again.
The report's first paint went from 954 to 928 ms on X11, and an edit pays
about 0.15 ms for keeping the styles. Where the fonts have nothing to look
up, a native text engine or faces handed over in memory, the call does
nothing.

**An SVG image is set from its paths once a size.** A background, a list
marker or an `<img>` that is an SVG was set from its paths at every paint
that reached it, which is milliseconds for a drawing of a few tens of
kilobytes. The element keeps a raster of a drawing at a size the second
time it draws it there, and copies it after, wherever the copy is the
drawing pixel for pixel: in whole pixels, with no transform to draw
through. A page painted once keeps none, and those kept are held to eight
million pixels, the least recently drawn given up first. Zen Garden 219
draws its backgrounds and panels from SVG, and every frame of its
animations repaints some of them: on X11 a paint went from 9.4 to 1.9 ms
with them running, and its hovers from 22–31 frames a second to 44–55.

**An inline `<svg>` is set from its paths once.** ntk's `SvgView` parses
each path of a drawing whenever it draws it, so an icon that only moved was
parsed and filled again at every paint that reached it. The element keeps a
raster of an inline drawing the second time it draws it at a size, in the
same store as an SVG image's and on the same terms, and copies it after.
The raster is kept by what the drawing says, and by everything it is drawn
with: its colour, its `fill` and `stroke`, what the rules give its shapes,
its font size and what it inherits. So a change to any of them is a raster
of its own, a `refresh()` that leaves a drawing as it was keeps it, and the
same icon on every row of a list is one raster. A refresh [told what
changed](#telling-it-what-changed) reads no drawing its records do not reach,
in it or at its root, where one with no list reads each again to find its
raster: 0.8 ms of a 40 ms paint on a webmail page of sixty icons, and all of
what a drawing costs on a refresh where it is set from its paths. One that
names an element outside itself, a sprite's symbol or a gradient, is read
again at any refresh, since a change to that element need not mention it. A
change to a drawing left off the list is drawn as it was. A drawing that sets text,
holds a `<foreignObject>` or an `<image>`, names an element the document does not have, is
given a `url()` by a rule, or shows what is past its box (`overflow:
visible`) is set from its paths as before. On a webmail page of sixty icons,
a drag of the window's edge spent 8 ms a paint on them where it spends 3, and
a repaint of sixty icons alike on macOS went from 3.5 ms to 0.9.

**A photograph drawn small is resampled once a size.** CoreGraphics reads
all of an image for a draw that scales it, whatever part of it a paint
reaches, so an `<img>` drawn at another size than its own cost its whole
size at every paint that reached any of it. The element keeps a raster of
it at the size it is drawn the second time it draws it there, in the same
store as an SVG image's, and copies it after, wherever nothing is drawn
through a transform. The Zen Garden's all-designs page draws its 1022 by
1132 previews at a third of that, and a frame of a card's hover redraws
nine of them: 2.5 ms each on macOS at 2x, and 0.15 copied.

**An outer shadow is cut away from its box by rectangles.** What of a
shadow falls under the box that casts it is not drawn (CSS Backgrounds 3,
7.1.1). Cut away with the box's outline, a rounded box made a clip that
CoreGraphics draws through as a mask the size of the shadow's whole
reach, at four times what a rectangle costs: a card's 200px glow at 2x
took 16 ms. It is drawn in the bands round the box instead, each a
rectangle of whole pixels — an edge a fraction of a pixel in is a mask as
well — and over the box clipped by its outline, so the mask is the box's
size: 3 ms. With the previews kept, a frame of the hover that brings that
glow in on the all-designs page went from 51 ms to 27 on macOS.

**A turning box is painted once while it turns.** On X11 a turned box
with text in it is painted on a surface, and the surface drawn through
its matrix; every frame of an animation painted it again, a card and all
it holds sixty times a second for pixels that had not changed. A box whose
transform or opacity is animating keeps its surface while it animates —
eight million pixels of them at most, and none larger than a quarter of
that — and a frame draws it through the new matrix. On the in-process
server a frame of a turning card went from 17.3 to 10.1 ms, and of a
growing one from 13.9 to 6.2 ms. What is left of a turning card's frame is
the surface resampled through its turn, and the document repainted under
it, which [the design document](../prd-html-animations.md)'s retained
background is about.

**A faded element is a group, and a fade a composite.** On X11 and
Wayland an element under full opacity that draws two things that can
overlap is painted on a surface and the surface faded, and a fading one
keeps its surface, so a frame of a fade went from 8.0 to 3.8 ms on the
in-process server. A still surface no larger than a card's — 128 thousand
pixels — is kept as well, so a repaint of 24 turned cards went from 40.3
to 30.0 ms. Being a group costs what drawing the surface does: a repaint
of 24 faded cards went from 13.9 to 18.0 ms there, where it drew each
thing faded and showed each through the other. An element that draws one
thing is faded as it was, but for text on X11 and Wayland, which is faded
now where it was drawn at full strength, and a page that fades nothing
paints as it did.
The macOS context drew a faded card's group in twice the time it took to
draw the card again — 3.4 ms a frame of a fade, where it had been 1.7 —
because CoreGraphics draws an image under an alpha at some fifteen times
its cost at 1 (react-x11#810). Over a context that draws a surface's
pixels scaled by the alpha instead (`fadesSurfacesCheaply`), the group is
the cheap way as well as the right one: on macOS a repaint of 24 faded
cards went from 3.7–5.5 ms faded a thing at a time to 2.4–4.4 grouped, and
a frame of a fade from 0.65–1.2 ms to 0.39–0.73. A native context that
does not say so is not handed a group, and a page paints there as it did.

**On macOS an animation a layer carries costs no frame.** A page with a
CSS fade on a panel and a CSS turn on a card, over react-x11's sprites and
a bridge that takes a matrix: two seconds of both painted 113 window frames
and 113 paints of the document on the clock, and none of either lifted, the
render server's opacity and turn moving under them. Sampling a part's frames
is the cost instead, once: a style computed per frame of a cycle, sixty for
a second's animation, kept for as long as the element's style, the style it
inherits from and its animations are what they were. A box inside it that
changes — a spinner turning in a card that pulses — paints its layer again
and samples none of its frames. A card that fades and lifts over 700 ms under the
pointer painted 40 to 43 window frames and as many paints of the document
on the clock, each way; lifted, it takes 4 to 6 frames and 3 or 4 paints,
the change that starts it and the one that hands it back. A toast fixed to
the viewport and fading in a pane that scrolls the page painted 116 to 118
window frames in two seconds, still or scrolled; lifted, none. A spinner
turning in a card that pulses, the card lifted and the spinner not, painted
117 window frames in two seconds and uploaded the card's layer again at
each; with the spinner on a layer inside the card's, none of either. A
button that pulses with a spinner drawn by its `::before`, when an element
and its pseudo-element went on layers one at a time, kept both on the
clock: 107 window frames and paints in two seconds, and none once the
`::before` went in the button's layer.

## Types

`Document`, `Element`, `AnyNode`, `ChildNode` and `ParentNode` are
domhandler's, re-exported, and `ShadowRoot` is a domhandler `Document` with
its `host` and `mode`. Through the barrel they are qualified —
`HtmlDocument`, `HtmlElement`, `HtmlShadowRoot` — because an application
already has several things called `Element`.

## Example

```bash
npm run examples:html
```

Needs a display: an X server, or a desktop core draws natively on. It renders a document with headings, floats, tables,
a flex row and a working form, and drives both seams for real: a resource
loader that reads from a whitelist directory, and a script hook that reports
what it was handed without running it. Its stylesheet is light on its own and
re-tints under `@media (prefers-color-scheme: dark)`, so the same document
follows a dark desktop.

```bash
npm run examples:browser -- [url]
```

The other end of the seams: a tabbed web browser, and a network. `<Tabs>`
is its strip, and each tab a toolbar over a page that runs in a process of
its own — core's `<Frame>`, with `page.tsx` as the pane, started with a heap
bound of its own (`--max-old-space-size`) — so a page that throws or grows
without bound costs its own tab and nothing else. Tab goes from the toolbar
into the page, through its links and fields, and out to the tab strip.
In the pane an `<Html>` is given the page's URL as `baseUrl`, and
[`examples/browser/`](../../examples/browser/) is the host a document's
requests go to — the page streamed in as it arrives, then every stylesheet,
image and `@font-face` font through `onResource`, a few requests a host at a
time, and none of a secure page's stylesheets or fonts over an insecure
connection, which a browser blocks as mixed content (its images and videos
are asked for over a secure one instead). On macOS a page's `<video>` is
handed to AVFoundation by its URL, a WebM or an Ogg `<source>` passed over
for the next. A form's submission through `onSubmit` is a
navigation like a link's: a GET goes to the URL it wrote, and a POST sends
its body, with the `Origin` and `Referer` of the page it was on, and becomes
a step of the history that Reload sends again. A tab shows the page's
`<title>` and its icon; Ctrl+T (⌘T on macOS) opens one. It is where the
component's policy — nothing fetched, nothing
run — meets an application's: the browser fetches what a page asks for, and
runs a page's scripts only where its toolbar's **JS** switch is on for the
site, every site with `BROWSER_SCRIPTS=1` — `<Html scripts>`, with the
browser's own seams for each of [Scripts](#scripts)' defaults it fills in:
its network, its history, its title and its chords. Its network is
`HtmlNetwork`, made with the browser's User-Agent; a script that runs past
two seconds is stopped and the page goes on, and the bubble says so. A tab
keeps the last six pages it left whose scripts ran, frozen, and Back and
Forward show one again as it was left, what was typed into it included.

```bash
npm run examples:browser:app -- [url]
```

The same browser on a Mac as an app of its own, for a page that wants the
camera. macOS answers a camera request for the app that started the
process, and refuses it without a prompt where that app declares no camera
use: run from a terminal or an editor that does not, the page hears
`NotAllowedError`. So this builds `react-x11 browser.app` in
`~/Library/Caches/react-x11-browser/`, a copy of the node that runs it with
an Info.plist that declares the camera, the microphone and other
applications' sound, and starts the browser in it through `open`, which
asks about the camera for that app alone. Its tabs need nothing of their
own: a pane asks the browser to open a device for it. The bundle is built
again only when the node or the Info.plist changes, so an answer given once
holds.

[domhandler]: https://github.com/fb55/domhandler
[domutils]: https://github.com/fb55/domutils
[css-select]: https://github.com/fb55/css-select

## A worker's WebGL draws on the worker's thread

Where the page has a GPU (`gpuWebGL()`), each worker's thread opens one of its
own, so a glass panel's frames are drawn in parallel with the page and not as
requests the page's thread runs between its own tasks (a scroll over
rida.dev's glass spent about a fifth of the page's thread there, and the GPU
driver's calls a third more). A frame a worker shows in a canvas of the page's
is read on the worker's thread and its pixels moved to the page process, a
frame at a time, ahead of the message that names it (`gpuFrame`, `glShip`);
frame numbers carry a per-thread base so two threads' never meet. x11-dri is
not safe to call from two threads at once (two contexts clearing at once abort
the process in malloc), so every call into a context takes one lock the
threads share (`useGpuLock`), and a thread that is ended lets go of its
contexts first (`releaseGpu`). A thread with no GPU of its own uses the page's,
through the relay, as before. A canvas's old pictures on a Mac are freed a few
frames after they are replaced and not at once: the presenter may still hold
the last, and one freed under it drew nothing.
