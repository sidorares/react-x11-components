# CodeEditor

```jsx
import {
  CodeEditor,
  sql,
  sqlCompletionSource,
  keywordCompletionSource,
} from '@react-x11/components/code-editor';

<CodeEditor
  language={sql()}
  value={query}
  onChange={(ev) => setQuery(ev.value)}
  completionSources={[
    sqlCompletionSource({ users: ['id', 'name'] }),
    keywordCompletionSource(),
  ]}
  lineNumbers
  style={{ flexGrow: 1 }}
/>;
```

A multiline editor for code-shaped input — a SQL box, a shell one-liner, a
config field, a small IDE pane.

It **registers a host element**, `<codeeditor>` (`CODE_EDITOR_ELEMENT`), at
its own module scope. `CodeEditorNode` owns the text model and the pixels;
the React component owns registration, the wiring from input props to the
node's handlers, and the completion popup — which is plain composition over a
`<popup>`, not part of the element.

## Props

Every prop below is on `CodeEditorComponentProps`, which is the component's
own type; `CodeEditorProps` is the element's half of it, without the
completion and focus props.

### Text

| Prop                | Type                                  | Notes                                                                       |
| ------------------- | ------------------------------------- | --------------------------------------------------------------------------- |
| `value`             | `string`                              | Controlled text (with `onChange`).                                          |
| `defaultValue`      | `string`                              | Uncontrolled initial text.                                                  |
| `onChange`          | `(ev: CodeEditorEvent) => void`       |                                                                             |
| `onSubmit`          | `(ev: CodeEditorEvent) => void`       | Ctrl+Enter.                                                                 |
| `onSelectionChange` | `(ev: CodeEditorEvent) => void`       | Caret or selection moved — what completion UIs track.                       |
| `onScroll`          | `(ev: CodeEditorScrollEvent) => void` | The scroll offsets moved. See below.                                        |
| `name`              | `string`                              | Field name, echoed on every event.                                          |
| `placeholder`       | `string`                              |                                                                             |
| `readOnly`          | `boolean`                             | Still navigates and copies.                                                 |
| `disabled`          | `boolean`                             | Inert: no default action runs, and the component stops making it focusable. |

### Language and diagnostics

| Prop          | Type                    | Notes                                                                      |
| ------------- | ----------------------- | -------------------------------------------------------------------------- |
| `language`    | `Language \| null`      | The [language seam](code-language.md). Absent or `null` paints plain text. |
| `tokenStyles` | `TokenStyles`           | Token type → colour/weight/italic. Default `LIGHT_TOKEN_STYLES`.           |
| `diagnostics` | `readonly Diagnostic[]` | Ranges to underline, LSP-shaped. They follow the text; see below.          |

**Squiggles follow the code they flag.** A linter answers once typing
pauses, so for a moment its answer describes the text as it was before the
latest keystrokes. Until the next answer arrives, the editor moves each
diagnostic through every edit, the way the code it points at moved. Typing
before a flagged word carries the squiggle along, typing inside it stretches
it, and typing right after it does not. A line added above moves it down, and
undo moves it back. When an edit takes away all of a diagnostic's code, the
squiggle goes with it; a diagnostic that marks a point rather than a range
stays. A new `diagnostics` prop replaces the moved ones, but only a new
answer does: an array rebuilt on every render with the same contents keeps
the squiggles where the edits put them, rather than snapping them back to
the old text. `ref.current.diagnostics` reads them as they stand. A new
answer repaints the rows its squiggles are on; the lines are not laid out
again.

### Layout and chrome

| Prop            | Type      | Notes                                              |
| --------------- | --------- | -------------------------------------------------- |
| `rows`          | `number`  | Preferred height in text lines. Default 6.         |
| `tabSize`       | `number`  | Tab display width and indent size. Default 4.      |
| `insertSpaces`  | `boolean` | Indent with spaces (default) or a real tab.        |
| `lineNumbers`   | `boolean` | A gutter.                                          |
| `lineWrapping`  | `boolean` | Soft-wrap long lines into rows. See below.         |
| `activeLine`    | `boolean` | Tint the caret's line.                             |
| `matchBrackets` | `boolean` | Highlight the pair around the caret. Default true. |

The text's look is the `style`'s: `fontFamily`, `fontSize` (default 13) and
`lineHeight`, a multiple of the font's own line as a `<text>`'s is — default
1.4, a [code block](codeblock.md)'s, so an editor beside a `<Code>` has the
same rhythm. The rows, the caret, a click and a scroll all follow it, and the
leading is shared above and below the glyphs. The default `padding` and
`borderRadius` are a code block's too, 1em and 0.7em of `fontSize`; a style
that names either wins. A new font in the style repaints the editor at once,
whether or not its box moves for it.

The scroll thumbs are drawn at the padding's outer edge, 4px in from the
border, where CSS puts a scroll bar. So the padding is room between the text
and its thumbs, and a wider padding moves the text in, not the thumbs.

Colours: `selectionColor`, `caretColor`, `gutterColor`, `gutterBackground`,
`activeLineColor`, `matchingBracketColor`, `placeholderColor`. Each defaults
from the react-x11 theme.

The caret blinks as the desktop says, the way core's `<textinput>` does:
`<CodeEditor>` hands `useDesktopSettings()`'s `caretBlink` and `caretBlinkMs`
to the element, which takes them as props of the same names. A desktop that
asks for a still caret gets one drawn solid — that is an accessibility
setting, not a taste — and the blink stops while the window does not have the
keyboard, since core blurs the editor's default focus then.

### Completion, focus and the handle

| Prop                | Type                            | Notes                                                                                     |
| ------------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| `completionSources` | `readonly CompletionSource[]`   | **Absent turns completion off entirely.**                                                 |
| `autoComplete`      | `boolean`                       | Query sources while typing. Default true when sources are given; Ctrl+Space always works. |
| `focusable`         | `boolean`                       |                                                                                           |
| `autoFocus`         | `boolean`                       |                                                                                           |
| `ref`               | `Ref<CodeEditorHandle \| null>` | See below.                                                                                |
| `style`             | `Style \| Style[]`              |                                                                                           |

`onKeyDown`, `onMouseDown`, `onFocus` and `onBlur` pass through. **User
handlers run first**, exactly core's ordering, so calling `preventDefault()`
suppresses the editor's own action.

## Editing

The full expected set: selection by keyboard and mouse with word and line
variants, undo/redo with coalescing, X11 clipboard including PRIMARY and
middle-click paste, auto-indent, Tab/Shift+Tab indentation, Ctrl+/ comment
toggling, bracket matching, and diagnostics squiggles.

**Escape then Tab leaves the field**, so a multiline editor in a form is not
a keyboard trap. Ctrl+Space asks for completions. Ctrl+Enter submits.

**The chords are the backend's.** Where ⌘ is the app's primary modifier (the
Cocoa backend), undo, cut, copy, paste, select all and the comment toggle are
⌘ chords, ⌥ moves and deletes by words, ⌘←/⌘→ go to the line's ends (a
wrapped row's first, under [`lineWrapping`](#line-wrapping)) and
⌘↑/⌘↓ to the document's, as in every Mac text field; ⌘Enter submits as well
as Ctrl+Enter. Elsewhere Ctrl does all of it. **A chord is never typed**: a
key pressed with Ctrl or ⌘ (Super on X11) that the editor has no use for is
left to the app's shortcuts, so ⌘S saves without typing an `s`.

**Up and Down keep the column a run of them started at**, across a line too
short to reach it, and so do PageUp and PageDown. Any other move — a key, a
click, a selection through the handle, an edit — starts the next run from
where it leaves the caret.

**The history is a list of changes, not of copies.** A step holds the lines
it changed and the selection it found and left, so an undo is an edit like
any other: in a 50,000-line file it tokenizes and lays out the line it
restores rather than the file, and it puts the caret back where the change
was made. A replacement is narrowed to the lines it really changes — a
select-all and paste of a formatter's output touches only the lines the
formatter moved, and one that changes nothing is no step at all. The same
goes for a `value` set from outside, controlled or through the handle. The
text is joined into one string only for a reader: an `onChange` or
`onSelectionChange` handler, or a controlled `value`.

**A keystroke repaints its rows, not the editor.** An edit or a caret move
claims the rows it changed: the edited lines, the caret's line and its line
number before and after, the selection's and the bracket pair's before and
after, and the lines below an edit whose colours it changed. An opened
comment recolours what follows it, and a line added or taken away moves
everything below. A scrollbar thumb's strip is repainted only when what
sizes it changed, and only where no claimed row already covers it: core
merges overlapping claims into the box around them, and a strip the
editor's height beside a one-line claim adds up to the whole editor again.
Revealing the caret a line or a character away is a blit of the view — a
line down past the bottom, a character past the right edge, where the text
moves and the gutter does not — with the claimed rows pinned, so they are
repainted where they land after the copy. That is why scroll offsets are
whole device pixels. In a 50,000-line file a keystroke's frame went from
5.1 to 1.6 ms on macOS and from 3.5 to 1.7 ms on XQuartz; stepping the caret
down past the bottom of the view went from 5.4 to 3.9 ms and from 3.9 to
2.6 ms.

## Long lines

A minified file or a log line of a hundred thousand characters is laid out
in pieces of a few hundred characters placed end to end, cut after a
delimiter the text itself picks out, so that a character typed into one
piece leaves the cuts after it where they were. Every question the editor
asks of a line — where a column is, which column is under the pointer — is
asked of one piece, a keystroke shapes the pieces it changed rather than the
line, and only the pieces in view are drawn. Measured on a 100,000-character
line on macOS, putting the caret at its end took 4.3 s as one layout and
2 ms in pieces; typing at the end of a million-character line answers in
13 ms. On X11 a line wider than 32,767 pixels also stops throwing out of the
paint, since no piece reaches that far. The same goes for everything drawn
along the line — a selection band, a squiggle, a bracket's highlight, the
caret — each drawn only as far as the view reaches. Before that, selecting
across a minified line threw from the paint, and the window stopped
painting. What it gives up is shaping across a seam: a kerning pair or a
ligature that straddles one is set as two.

A piece is laid out only when something asks about it or about a piece
after it: a paint, a caret, a click. Opening a file whose one line is a
million characters long shaped every piece before the first paint, which
took 1.4 s on Linux, though the view showed one piece. Now it takes 0.12 s.
Everything left of what is asked about is laid out too, so text on screen
is exactly where one layout of the whole line would put it. Only the width
of the part nobody has looked at yet is guessed: one column for each
character, which in a monospace face is the pixel-exact width of ASCII. The
horizontal scroll extent grows as that part is laid out. The first jump to
the end of such a line pays for the layout that opening the file used to.

The next piece starts where the caret stands at the end of the one before
it, not at the edge of that piece's ink. A piece that ended on a space used
to lose it: the next piece started a column early, and every column after
it was off by one more.

Tokenizing stops 10,000 characters into a line (`TOKENIZE_LIMIT`, the same
cut CodeMirror makes with `maxHighlightLength`): a line is tokenized again
whole on every edit to it, and the rest of a longer one is drawn unstyled.
A construct that opens past the cut and closes on a later line is coloured
as if it had not.

## Line wrapping

```tsx
<CodeEditor
  language={markdown()}
  lineWrapping
  value={post}
  onChange={(ev) => setPost(ev.value)}
/>
```

With `lineWrapping` a line wider than the text area is drawn in rows at its
width, and there is nothing to scroll across. Off by default, as in every
code editor, since code reads by its columns; prose — a paragraph of an MDX
file is one line — reads by its rows. Turning it on or off, or a new width,
keeps what was at the top of the view at the top.

**Where a row breaks.** As CSS's `white-space: pre-wrap` breaks it: after
the last space, or hyphen between two letters, that fits; the spaces after
what fits hang off the row's end rather than starting the next one; and
only a word no row can hold — a URL, a hash, a line of ideographs — is cut
inside, at the width, never between the halves of a surrogate pair or
before a combining mark. An indented word too long for any row is cut at
the width rather than leaving its indentation a row of its own. A row holds
what its glyphs measure, read off the line's own layout, so a wide
character, a bold token or a fallback face breaks where it ends, not at a
count of columns. What it does not know is the rest of UAX #14, where a
browser may break after a slash or between two ideographs beside Latin
text; and a kerning pair or a ligature that straddles a break is set as
two, as across a long line's pieces.

**Each row is drawn from a layout of its own**, cut from the line's
coloured runs, so a paragraph of twelve rows draws each glyph once. The
breaks are read off the line laid out whole, which a new width does not lay
out again: a resize breaks the lines in view anew, lays out their rows, and
touches no line it does not show. Every row is a line height tall, on the
editor's grid of rows, and a row with an emoji in it keeps its glyphs on the
row's baseline as a line does.

**What follows the rows.** The caret, the selection, the active line, the
bracket pair and a diagnostic's squiggle are drawn row by row, and a press
lands on the row under it. The line number is on a line's first row, and
the active line tints all of its rows. Up and Down move a row at a time,
keeping the column; PageUp and PageDown a view of rows. Home and End go to
the row's start or end and, pressed there, to the line's — Home's
indentation stop still the first on a line's first row — which is
CodeMirror's `moveByLineBoundary`; ⌘← and ⌘→ on a Mac do the same without
the indentation stop, and ⌘⌫ deletes back to where ⌘← goes. A position
where a row breaks is both the end of one row and the start of the next:
End, a press past a row's end and Up or Down onto a row's end leave the
caret drawn at the end of the row, and everything else at the start of the
next.

**The scroll API stays in lines.** `firstVisibleLine` is the line a row at
the top belongs to, and stays that line while its rows go by;
`scrollToLine(n)` brings the line's first row to the top, and `'nearest'`
and `'center'` take all of the line's rows. A line taller than the view is
brought to the top whatever the alignment, where it starts. `onScroll`'s
`contentHeight` counts rows, and so do `scrollTop` and `scrollY`, so
`scrollY / (contentHeight - viewportHeight)` is still how far down the
document the view is — of the rows, which is what a scroll bar shows. A
preview that follows the editor a line at a time follows
`firstVisibleLine`; one that follows it smoothly maps
[`lineAt(scrollTop)`](#scrolling) and `lineTop()`, which count a line's
rows.

**A long file is counted, not laid out.** Rows are counted for every line,
since a line's place is the rows above it, but a line nobody has looked at
is counted from its length — 0.4 ms for fifty thousand, and nearly exact
in a monospace face — and broken at the width only as it comes into view,
its count corrected then. Where lines start is a prefix
sum over the counts (a Fenwick tree), so a line's top, the line at a row
and an edit's correction are logarithmic in the file. A count a guess had
wrong for a line above the view moves the scroll offset with it, so a
scroll up onto lines nobody has looked at keeps what is on screen where it
is and scrolls as far as it was asked to. What that leaves is the scroll
bar: until the file has been seen, `contentHeight` is a count of guesses,
which firms up as lines are laid out. An Enter, which splices the counts,
adds 0.3 ms. In a 50,000-line file, measured in the tests' in-process X
server, a keystroke's frame costs no more wrapped than not, and a step of a
resize drag 7 ms against 5.5, the rows of the lines in view laid out again
at each.

**A long line in pieces** ([above](#long-lines)) is broken only as far as
something asks about it — the rows in view, the caret, a press — and laid
out that far, as without wrapping; the rest of it is counted from its
length. Opening a minified file wrapped lays out the pieces its first rows
show. Coming at it from below, its last rows, lays it all out first, since
where those rows start depends on every break before them.

**Why rows and not the text engine's own wrapping.** Every engine wraps a
paragraph given a width, and the editor does not ask it to. A paragraph the
engine wraps is one layout whose rows sit where the engine's line spacing
puts them — a row with a fallback face in it is taller — where the
editor's rows are the grid every caret, band, line number and scroll offset
is placed on; and a line of a hundred thousand characters, laid out in
pieces, would show a short row at every seam.

**Why not `src/internal/`'s height index.** `<Tree>`, `<Table>` and a long
`<RichTextEditor>` stand on one that is keyed by a row's id and guesses
every unseen row at one height. A line has no id — every line after an
Enter is one further down — and its length is a better guess than any
mean. The counts are kept by position instead, spliced with the lines
(`src/code-editor/rows.ts`), over the same Fenwick tree.

## `CodeEditorHandle`

```ts
ref.current.value = 'select 1';
ref.current.replaceRange(from, to, text);
ref.current.undo();
ref.current.focus();
```

`value` is assignable, which is the DOM-input contract form libraries rely
on: setting it does **not** fire `onChange`. Setting it, or passing a
controlled `value` that differs from the text, changes only the lines that
differ and repaints only those rows. Read-only members: `name`, `selection`,
`lines`, `language`, `canUndo`, `canRedo`, `diagnostics` (the prop as it
stands in the current text — see above), `scrollTop`, `scrollLeft`,
`firstVisibleLine`, `scrollHeight` and `viewportHeight`. Methods:
`selectedText()`, `replaceRange()`, `insertText()`, `moveCaret()`,
`select()`, `selectAll()`, `undo()`, `redo()`, `indentSelection(dir)`,
`toggleLineComment()`, `copySelection(sel?)`, `pasteFrom(sel?)`,
`scrollBy(dx, dy)`, `scrollToLine(line, align?)`, `lineTop(line)`,
`lineAt(y)`, `caretRect()`,
`focus()`, `blur()`.

**On a controlled editor, an edit through the handle stands until a
different `value` arrives.** `replaceRange()`, `insertText()`, the `value`
setter and the other commands change the text at once, fire `onChange`
(all but the setter), and `ref.current.value` reads the new text straight
back, before the parent has rendered. A second edit made before it renders
builds on the first. The edit stays when the parent renders the same old
`value` again — another piece of its state changed — and goes only when a
`value` other than the one it was made over arrives, which is the text from
then on. That is the DOM's `input.value = x`. The user's own edits are the
other half of being controlled: typing, deleting, a paste or an undo from
the keyboard fires `onChange`, and a parent that does not take it into its
`value` has the text put back at the next read. A completion the popup
inserts is an edit through the handle.

Every length the handle takes or answers is in **logical pixels**, the unit
a style is written in: `caretRect()` is the caret in the editor's own
coordinates, which is exactly what a `<popup anchor={{ at }}>` takes, and
`scrollBy(dx, dy)` moves by the same unit a `<box>`'s `scrollBy` does —
and the wheel scrolls it the way it scrolls a `<box>` pane, 48 logical
pixels a notch and a touchpad by what it measured. So
are the node's `metrics()` and `measureText()`, for an app laying out its
own overlay against the text. On a 2x panel the editor shapes, hits and
paints its text on the device grid itself; nothing an app touches changes.

### Scrolling

```tsx
<CodeEditor
  value={source}
  onChange={(ev) => setSource(ev.value)}
  onScroll={(ev) => setPreviewLine(ev.firstVisibleLine)}
/>;

ref.current.scrollToLine(120, 'center');
```

`scrollTop` and `scrollLeft` are how far the text is scrolled, and
`firstVisibleLine` is the line at the top of the view — what a preview kept
beside the editor follows. It is the line the view's top row of device
pixels shows, so the sliver of a line above it, less than a pixel, does not
count. With [`lineWrapping`](#line-wrapping) every number here is still
about lines, and a line is its rows. `scrollToLine(line, align?)` brings a line to the `'top'` of the view
(the default; it is then `firstVisibleLine`), its `'center'`, or —
`'nearest'` — only as far as shows all of it, the way the caret is revealed;
it answers whether the view moved.

`onScroll` fires for every move of the offsets, whatever made it: the wheel,
a key, the caret revealed by an edit or a click, `scrollBy()` or
`scrollToLine()`. It fires once a move, as the move is made, and not for a
move that leaves the offsets where they were. Its event is core's
`<box onScroll>` payload, `scrollX`, `scrollY`, `contentWidth`,
`contentHeight`, `viewportWidth` and `viewportHeight` in logical pixels,
plus `firstVisibleLine` and `target`. The viewport is the text area beside
the gutter and the content is that plus the scroll range, so
`scrollY / (contentHeight - viewportHeight)` is how far down the document
the view is.

**Lines and pixels.** A preview scrolled along with the editor maps one to
the other, and `line × lineHeight` stops being true once lines wrap. So the
handle answers both ways, in the logical pixels `scrollTop` is in, down the
text from its first row:

```ts
const top = ref.current.lineAt(ref.current.scrollTop); // 12.25: a quarter into line 12
const y = ref.current.lineTop(12.25); // and back
```

`lineTop(line)` is where a line's first row starts. A fraction is that far
through all of the line's rows, so `lineTop(n + 1) - lineTop(n)` is line
`n`'s height, every row of it, and `lineTop(lines.length)` is
`scrollHeight`, the text's full height. `lineAt(y)` is the inverse, a line
and how far through its rows `y` is; both clamp to the text.
`viewportHeight` is the text area's height, inside the border and padding,
so `scrollHeight - viewportHeight` is the scroll range. They read the rows
as they are counted: under [`lineWrapping`](#line-wrapping) a line nobody
has laid out yet is as many rows as its length says until it is, the same
count the scroll range and the scroll bar use, so all of them agree at any
moment, and a line's height firms up as it comes into view.

The offsets are always whole device pixels, since a scroll that is not one
cannot be a copy of the view. On a fractional scale the logical numbers can
be fractions. A `scrollBy()` or a wheel delta smaller than a device pixel is
carried into the next one rather than lost, so a touchpad's slowest deltas
still add up, and the editor keeps the wheel while it has room to move that
way.

## Events

`CodeEditorEvent` is what `onChange`, `onSubmit` and `onSelectionChange`
receive; `CodeEditorScrollEvent` is `onScroll`'s (see
[Scrolling](#scrolling)).

```ts
interface CodeEditorEvent {
  type: 'change' | 'submit' | 'selectionchange';
  value: string;
  name: string | undefined;
  selection: Selection;
  target: CodeEditorHandle;
  currentTarget: CodeEditorHandle;
  nativeEvent: unknown;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
```

Shaped like a React change event on purpose — a form library that already
knows `ev.target.value` and `ev.target.name` needs no adapter.

## Languages

Three ways in, all through [`code-language`](code-language.md):

- **Built-in, zero dependencies** — `sql()`, `shell()`, `glsl()`,
  `javascript()` (`{ typescript: true }` for TS), `json()`, `css()`,
  `markdown()`. Hand-written stream tokenizers on a CodeMirror-5-style
  line-state engine, or write your own with `streamLanguage(…)` in about
  fifty lines.
- **The CodeMirror grammar world** — `lezerLanguage({ name, parser })` runs
  any `@lezer/<lang>` parser. Install the grammar you want; nothing lezer
  ships with this package.
- **The VS Code grammar world** — `textMateLanguage({ name, grammar })` runs
  an initialized TextMate grammar (via `vscode-textmate`, or shiki's core).
  Their tokenizer is line-state shaped too, so it drops straight in.

`language={markdown()}` highlights each fenced code block in its fence's
language, the way `<Code>` and `<Markdown>` render it. That is
[nesting](code-language.md#nesting-one-language-in-another), which a stream
language of your own takes up with `innerLanguage` and `NESTED` — an MDX
mode handing its fences, and its `{…}` expressions, to JavaScript. The
editor needs nothing for it: the inner language's state is carried in the
line state, so an edit inside a fence re-tokenizes from there, and opening,
closing or retagging a fence recolours the rows below it in the same frame,
as opening a block comment does.

## Completion sources

One async function each, deliberately the shape of an LSP
`textDocument/completion` call, so a language-server client is "just another
source":

```ts
type CompletionSource = (
  ctx: CompletionContext,
) => CompletionResult | null | Promise<CompletionResult | null>;
```

Built in: `keywordCompletionSource()`, `wordCompletionSource()`,
`sqlCompletionSource(schema)`. `rankCompletions` is exported so a source of
your own can rank the same way.

## Token themes

`LIGHT_TOKEN_STYLES`, `DARK_TOKEN_STYLES`, `TOKEN_FALLBACK`,
`tokenStyleFor()`, `autoTokenStyles()` and `isDarkBackground()` are all
exported. `autoTokenStyles(background)` is the one to reach for: it picks the
palette that will actually be legible on the background the editor sits on.

## Example

`npm run examples:code-editor` shows the three input-field use cases side by
side.
