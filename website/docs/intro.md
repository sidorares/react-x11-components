---
sidebar_position: 1
title: Introduction
---

# @react-x11/components

Components for [react-x11](https://github.com/sidorares/react-x11) that do not
belong in the core package.

Everything here is built on react-x11's public API — the built-in host
elements, or the `registerElement` seam in `react-x11/host`. Nothing here
needs a change to core to exist, and core does not grow to carry it.

:::note On npm

`npm install` takes the latest release, which release-please cuts from
`master` as changes land; a checkout of `master` is for something that has
landed since the last one.

:::

## What is here, and what is in core

react-x11 itself carries an element or component when **any** of these hold:

- the vast majority of UI apps use it;
- it depends on renderer internals — implementing it outside would mean
  exposing details that should not be public, or giving up performance;
- it needs enough standards compliance that the behaviour is hard to agree on
  or implement piecemeal.

This package carries it when **all** of these hold:

- a smaller fraction of apps need it;
- it can be built on the public react-x11 API;
- it is big enough that core would pay for it, in install closure or in
  maintenance.

So `<box>`, `<text>`, `<window>`, buttons, menus, dialogs and the rest of the
widget set are core. Heavier, more specialised things live here.

The line can also fall inside a single feature. `<glarea>` is core — a real
child surface on a GL visual, created in the commit phase, which is renderer
internals whichever backend is under it. A Three.js-shaped scene graph drawn
into it is not: that is composition over a public element, and it belongs
here.

## Four backends

react-x11 runs on X11, natively on macOS (Cocoa), natively on Windows
(Win32, Direct2D and DirectWrite), and on native Wayland. Almost everything
here is composition over core's host elements or an element that draws
through core's 2D context and text engine, and those are contracts every
backend answers — so a component renders on all four. The exceptions are the
three built on XEmbed, which only X11 has: `<Terminal>`'s embedded emulators,
`<MediaPlayer>`'s mpv and VLC, and `<TrayHost>`. Each finds out from the app
and degrades rather than throwing — the terminal falls to its own `vt`
backend, the player to ffmpeg, the tray to `status: 'unavailable'`. A page
says so in its first screenful when a component is not neutral about the
backend.

## What is in the box

| Component                                                           | What it is                                                     |
| ------------------------------------------------------------------- | -------------------------------------------------------------- |
| [Calendar / DatePicker](/docs/reference/components/calendar)        | A month grid: one date or a range, any day blockable.          |
| [Charts](/docs/reference/components/charts)                         | Cartesian charts; a million points is a normal input.          |
| [ColorPicker / ColorField](/docs/reference/components/color-picker) | A colour input: field, hue, alpha, swatches, eyedropper.       |
| [Code](/docs/reference/components/code)                             | A static code block: highlighted, selectable.                  |
| [CodeEditor](/docs/reference/components/code-editor)                | Multiline code editing: highlighting, completion.              |
| [Flow](/docs/reference/components/flow)                             | A directed-graph editor: nodes, edges, pan and zoom.           |
| [Formula](/docs/reference/components/formula)                       | TeX mathematics: KaTeX layout, native ink, selectable.         |
| [Html](/docs/reference/components/html)                             | A static HTML + CSS document, selectable, with seams.          |
| [Map3D](/docs/reference/components/map3d)                           | 3D Tiles (Google's photorealistic ones) under an orbit camera. |
| [Map](/docs/reference/components/maps)                              | A 2D vector-tile map: pan, zoom, markers, overlays.            |
| [Markdown](/docs/reference/components/markdown)                     | Streaming-friendly GFM with cross-block selection.             |
| [MediaPlayer](/docs/reference/components/media-player)              | mpv or VLC embedded, or ffmpeg into a `<video>`.               |
| [Mermaid](/docs/reference/components/mermaid)                       | Mermaid diagrams: ondine's layout, native ink.                 |
| [Pdf](/docs/reference/components/pdf)                               | A PDF, drawn: PDFium on a thread, zoom, selection.             |
| [QML](/docs/reference/components/qml)                               | Qt's QML language as an authoring layer. No Qt.                |
| [ReorderList](/docs/reference/components/reorder)                   | A drag-and-drop list, over core's own drag and drop.           |
| [RichTextEditor](/docs/reference/components/rich-text-editor)       | WYSIWYG editing over ProseMirror; markdown in and out.         |
| [Table](/docs/reference/components/table)                           | A data table: sortable, virtualized, any row height.           |
| [Tabs](/docs/reference/components/tabs)                             | One visible panel at a time, five strip styles.                |
| [Terminal](/docs/reference/components/terminal)                     | A real terminal: an embedded emulator, or its own.             |
| [TerminalOutput](/docs/reference/components/terminal-output)        | A captured session, rendered.                                  |
| [Three](/docs/reference/components/three)                           | A three-fiber-shaped 3D scene over `<glarea>`.                 |
| [Timeline](/docs/reference/components/timeline)                     | A run of events: a mark per step, a line between.              |
| [TrayHost](/docs/reference/components/tray-host)                    | The system tray: applications dock their icons in.             |
| [Tree](/docs/reference/components/tree)                             | A disclosure tree: seams throughout, and virtualized.          |

Five shared modules sit underneath and are importable on their own:
[ansi](/docs/reference/components/ansi),
[richtext](/docs/reference/components/richtext),
[codeblock](/docs/reference/components/codeblock),
[code-language](/docs/reference/components/code-language) and
[embed](/docs/reference/components/embed).

## Three properties worth knowing up front

**Use one component, pay for one component.** Each is its own module with its
own entry point, the package declares `"sideEffects": false`, and importing
the barrel for nothing at all bundles to nothing. That last property is a test
in the repo, not an aspiration.

**Nothing is a hard dependency.** Where a component needs a program (an
emulator, a media player) or a native module (a pty), "it is not installed" is
an ordinary state of a healthy machine: there is a `status`, there is a
`fallback`, and `onError` names what was looked for. Nothing throws out of
render.

**Selecting text is core's**, not this package's. A `<box selectable>` is a
surface, everything under it that answers for its own text is in the
selection, and the drag, the granularities, Ctrl+A, Ctrl+C and PRIMARY come
with it (react-x11#291). `<Markdown>` and `<Code>` set that prop and say which
parts are chrome; the elements underneath answer four accessors, which is all
an element of your own has to do to join a document.

## Next

[Getting started](/docs/getting-started) is install, peer dependencies and the
TypeScript setup. The [reference](/docs/reference) is one page per component.
