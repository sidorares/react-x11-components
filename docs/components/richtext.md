# richtext

```jsx
import {
  registerRichText,
  RICHTEXT_ELEMENT,
  useSelectionMenu,
} from '@react-x11/components/richtext';
```

Styled text that a document can select across: the `<richtext>` element —
wrapped runs, per-run decoration, and the four text accessors core's
selection asks for — plus the right-click menu a read-only surface offers.

[`<Markdown>`](markdown.md) and [`<Code>`](code.md) are compositions over
this. It has a subpath of its own because an app building its own text
surface needs the same parts.

**A shared module, not a component.** Importing this barrel registers
nothing: a component that renders `<richtext>` calls `registerRichText()` at
its own module scope, so an app that imports neither `<Markdown>` nor
`<Code>` registers nothing at all.

## The element

```ts
interface RichTextProps {
  runs: TextRun[];
  wrap?: boolean;
  linkCursor?: string; // the cursor over a run with an href — 'pointer'
  style?: Style | Style[];
}
```

`linkCursor` is the cursor the element names (core's `cursorAt`) over a run
whose `href` is a string. Unset, a link shows the element's own cursor,
which is right for a link a click does nothing with.

Give `runs` a **stable array identity** where you can — the streaming path
keys off it. A new array that says what the last one said is recognised by
its content and keeps its layout and its pixels, for one pass over the runs:
a component that builds its runs in render, as the rich text editor does,
is not laying its paragraphs out again on every render. `wrap: false` lays
the text out at its natural width, unwrapped, which is what a code line
wants. A tab goes to the next stop, every eight spaces from its line's
start, as CSS's `tab-size` has it — neither text engine sets one so, ntk
drawing a box for it and CoreText stopping every 28 points — and it is still
a tab in the text a selection copies.

```ts
interface TextRun {
  text: string;
  family?: string;
  size?: number;
  weight?: number | 'normal' | 'bold';
  style?: 'normal' | 'italic';
  color?: string;
  letterSpacing?: number; // px after every glyph — CSS's letter-spacing
  bg?: string; // fill painted behind the run — the inline-code chip
  bgFill?: 'chip' | 'line'; // how `bg` is painted; default 'chip'
  underline?: string; // rule under the baseline, in this colour — links
  underlineStyle?: 'single' | 'double' | 'curly' | 'dotted' | 'dashed';
  underlineOffset?: number; // its top below the baseline; default 2
  underlineThickness?: number; // default 1
  strike?: string; // rule through the x-height — ~~del~~
  strikeStyle?: 'single' | 'double' | 'curly' | 'dotted' | 'dashed';
  strikeThickness?: number; // default 1
  overline?: string; // rule over the ascent, in this colour
  overlineStyle?: 'single' | 'double' | 'curly' | 'dotted' | 'dashed';
  overlineThickness?: number; // default 1
  overlineAscent?: number; // its bottom above the baseline; default the face's ascent
  href?: string | null; // link target; null is a link still streaming in
  inline?: InlineDrawing; // drawn in place of the text — an icon
}

interface InlineDrawing {
  width: number; // logical pixels the run takes on its line
  draw(ctx: Context2D, box: InlineBox): void;
}
// device pixels: the run's place, the line's height, its baseline, the scale
interface InlineBox {
  x: number;
  y: number;
  width: number;
  height: number;
  baseline: number;
  scale: number;
}
```

A run with `inline` is an icon in a line. Its text is laid out as no-break
spaces spaced to the drawing's width — as many as the text has code units,
so every offset holds — and `draw` paints into that room after the ink and
the rules, with the context saved and restored around it. The run's `text`
is still what a selection copies, so one character, a space, is usual. Give
the same drawing for the same picture: runs are compared field by field by
identity, and a new object lays the paragraph out again.

`text`, `family`, `size`, `weight`, `style`, `color` and `letterSpacing`
are the text engine's span vocabulary and pass straight through to
`fonts.layout` — ntk and react-x11's Cocoa engine both take all of them. The
rest — `bg`, `bgFill`, `underline` and its three fields, `strike` and its
two, `overline` and its three, `href` — are this element's, painted by it.

`href: null` is deliberate and is what makes a streamed `[text](partial-url`
render as link-styled text that is not yet clickable.

**`bgFill` is the difference between a chip and a cell.** `'chip'` insets the
fill to the run's ink and pads it a little, which is what an inline-code
background wants. `'line'` fills the run's exact width and the line's full
height, so adjacent runs abut with no seam and no bleed — which is what a
captured terminal session needs, where a two-pixel overhang paints over the
neighbouring cell and a fill that stops at the descender leaves a gap between
rows. `<TerminalOutput>` is why the field exists. A chip is filled a stretch
at a time, not a run: runs that touch and fill the same colour — the words of
one code span, which a layout hands back apart — share one chip, padded at its
two ends and as tall as the tallest face in it, so a translucent fill has no
darker band at a space where two pads overlapped.

`underlineStyle` names SGR 4's sub-parameters, and `strikeStyle` takes the
same five. All five are drawn from 1px rectangles rather than a stroked path,
because the mock backend has no path API and a hairline on a text baseline
does not need one. The exception is a dotted rule a run made more than three
pixels thick (`underlineThickness`, `strikeThickness`): its dots are round
where the context has a path, as many as fit with the first at the rule's
start and the last at its end. A dashed rule's dashes are three times its
thickness long and two apart — twice and one from three pixels thick — and are
spread the same way, a dash at each end of the rule; the two lines of a double
rule are a pixel apart however thick they are. And a rule is drawn a stretch
at a time, not a run: runs that touch and ask for the same rule — the words of
one link, which a layout hands back apart — share one, so a pattern has no
seam at a space.

**An overline sits on the ascent and grows up.** Its bottom is the top of the
run's face's ascent, or `overlineAscent` where a run says, and a thick one
grows away from the glyphs; a double rule's second line is under its first.
It is drawn with the underline, under the glyphs, and gathered as a line
through is: runs of one size that touch and ask for the same rule share one.

**A line through is placed by the text it crosses.** A run that names a
`strikeThickness` is struck through the middle of its lowercase: the rule's
middle is a third of its face's ascent above the baseline, so a thick one
grows both ways from where a thin one is. Runs of one size that touch share
a rule as an underline's do, at one height — where a word is set in a
fallback face, whose ascent is another, the height is the two faces' by how
much of the stretch each sets, and the rule does not step. Where a struck
stretch changes size it does: to the new size's middle rather than running
on at the old one, over the top of smaller text or through the feet of
larger. A run that names no thickness is struck as it always was, by a pixel
whose top is 38% of the ascent up — the same place at a text size, to the
pixel or one off it.

**The decorations are read off what the engine hands back.** ntk returns
every laid-out run with the span it came from, markers and all, which is how
the painter finds the chips, the rules and the link targets. react-x11's
Cocoa text engine does the same since 2.22.8 (react-x11#710). An engine that
returns a run's geometry and nothing else — react-x11's Windows engine, and
the Cocoa one before 2.22.8 — still shapes, draws and selects text as usual,
but `bg`, `underline`, `strike` and `hrefAtPoint` have nothing to read there
and degrade to none rather than throwing; a development build says so once
on the console. This is a different gap from the terminal's glyph-run seams,
which the Cocoa engine grew in 2.4.0 and 2.5.0.

## Selection is core's

Since react-x11#291, selection lives in core: a `selectable` prop on a box
makes it a surface, everything under it that answers for its own text joins
the selection, and the anchor/focus, granularity, PRIMARY, Ctrl+A / Ctrl+C
and the one-visible-selection rule all come with it.

This module used to carry all of that — a `TextSelection` controller and a
`useSelectionGestures` hook. Both are gone, and so are the
`order`/`registry`/`joiner` props the element took to feed them: a copy's
separators now come from the layout.

What is left is the element answering core's four accessors —
`textContent`, `textIndexAt`, `textCaretRect`, `textRangeRects` — which is
all an element of your own has to do to join a document.

## `useSelectionMenu(enabled?)`

The read-only edit menu a surface offers on right-click. Spread the result
onto the **same box the `selectable` prop is on** — the menu's verbs are read
off that node, which is the surface:

```jsx
const menu = useSelectionMenu(selectable);

<box selectable {...menu}>
  …
</box>;
```

```ts
interface SelectionMenuHandlers {
  onContextMenu: (ev: X11MouseEvent<DrawnNode>) => void;
}
```

Core selects, copies and takes PRIMARY by itself, and opens the standard edit
menu by itself for `<textinput>` — but a `selectable` surface has no default
context menu, because which verbs a surface offers is the surface's to say. A
read-only document offers two: **Copy** and **Select all**. A verb left out
is a row that is not there rather than a greyed one, so this menu simply
never mentions Cut or Paste.

A press something before it cancelled opens no menu: an ancestor that
`preventDefault()`s in `onContextMenuCapture` puts its own in this one's
place, as the example browser does with a link's **Open Link in New Tab**.

Everything else about the menu — which rows are enabled, the arrow keys,
Escape, the pointer grab that dismisses it, handing the keyboard back
afterwards — is core's `openEditMenu` and shared with the field.

## `useLinkClicks(onLink?)`

Following a link. Spread the handlers onto the document root; they return
handlers that do nothing when `onLink` is absent, so a document with no
handler simply has inert link text and this module never navigates by itself.

```jsx
const links = useLinkClicks(onLink);

<box selectable {...links}>
  …
</box>;
```

The whole problem it solves is that **a press on a link is also the start of
a drag**, and the two are told apart only at the release: a pointer that
barely moved and left nothing selected was a click, anything else was a
selection that happened to begin on a link. The handlers never call
`preventDefault`, so core's own selection still runs after them.

It lived in `<Markdown>` until `<TerminalOutput>` needed it for OSC 8
hyperlinks, and moved here rather than being copied — there is no markdown in
it, only `TextRun.href` and `RichTextNode.hrefAtPoint`, both of which are this
module's.

## `useLinks({ onLink, kinds, cardStyle })`

`useLinkClicks` and hover cards, from a list of **link kinds** — what
`<Markdown links>` is made of, and what any surface over `<richtext>` can
use. It returns handlers for the document root, the open card, and whether a
click on a link does something (what `linkCursor` should say):

```jsx
const { handlers, card, follows } = useLinks({ onLink, kinds });

<box selectable {...handlers}>
  <richtext runs={runs} linkCursor={follows ? 'pointer' : undefined} />
  {card}
</box>;
```

A kind is `{ match, activate?, card?, cardDelay? }`, made with `linkKind` so
its reference type is inferred from `match` — see
[Markdown's "Links to things"](markdown.md#links-to-things) for what each
does. The card asks the node under the pointer for `linkAtPoint`, so a
surface whose nodes answer only `hrefAtPoint` (`<Html>`'s) gets clicks and
no cards. `cardClock` is the timer the card opens and closes on, exported for
tests to hold.

## Also exported

- `RichTextNode` — the node class, for a component that wants to subclass or
  to type a ref. `hrefAtPoint(x, y)` is what `useLinkClicks` reads; it takes
  the logical window point a mouse event carries, whatever the display
  scale, while the four selection accessors keep core's device-pixel
  contract. `linkAtPoint(x, y)` takes the same point and answers the whole
  link (`LinkAt`): its href, its label across every run with that href on
  either side, its extent in code units, and a rect a line in **logical
  pixels from the element's corner** — the unit a `<popup anchor>`'s `at`
  takes, which is how a card is hung off the piece of a wrapped link the
  pointer is on.
- `NtkApp`, `TextLayoutLike` — the structural types the node speaks. ntk is
  deliberately loose in react-x11's declarations, so an element says what it
  needs rather than importing a wide type.

`tint(color, amount)` — the shade helper these surfaces share — used to be
exported from here as well. It is **core's** now: import it from
`react-x11/style`, where `readableInk` and `interpolate` sit beside it.

## Registering

```ts
import { registerRichText } from '@react-x11/components/richtext';

registerRichText(); // at module scope, in the component's own index.ts
```

Idempotent on purpose: `registerElement` throws on a second registration
without `override`, which is the right default for two _packages_ fighting
over a name — but a lockfile skew that puts two copies of this package in one
app should not fail to boot over it.
