// The retained node behind `<codeeditor>`: the text model (lines, caret,
// selection, undo), scrolling, and all painting (gutter, tokens, selection,
// caret, bracket match, diagnostics). `./index.ts` registers it and wires
// input to it.
//
// **How input reaches this node.** Through the default-action seam
// react-x11#266 made public: `defaultKeyDown`, `defaultMouseDown`,
// `defaultMouseDrag`, `defaultMouseUp`, `defaultFocus` and `defaultBlur`
// are methods the EventManager calls on the focused or pressed node, after
// the application's own `onKeyDown`/`onMouseDown` handlers and not at all
// if one of them called `preventDefault()`. So a bare `<codeeditor>` in
// JSX edits, selects and blinks the way `<textinput>` does, with no
// wrapping component required — and an app still vetoes or extends any of
// it without knowing how the element is built.
//
// `<CodeEditor>` is now only the completion popup: it is an ordinary
// `onKeyDown` handler that consumes the keys the popup owns (arrows,
// Return, Tab-accept, Escape-close) and, by consuming them, keeps this
// node's default action from also acting on them.
//
// **Units.** Everything this node measures is a device-pixel quantity:
// `this.style` and `this.abs` arrive already multiplied by the display
// scale (react-x11's docs/scale.md), so the layouts `app.fonts` shapes at
// that `fontSize`, the line height and column width read off them, the
// scroll offsets and everything painted are all on the panel's grid. The
// pointer is the exception — a synthetic event's `x`/`y` are logical — so
// it is converted on the way in (`_devicePoint`), and the geometry the
// handle answers is converted on the way out (`caretRect`, `metrics`,
// `measureText`, `scrollBy`), because a `<popup anchor>` and a style length
// are logical. The paint constants below never pass through a style, so
// each use multiplies by `_scale`. At 1x every conversion is the identity,
// which is how a press that handed `ev.x` to a hit test measured in glyph
// metrics passed every test and then landed at half the pointer's distance
// the day a native backend reported a retina panel.
import { CARET_BLINK_MS, Node } from 'react-x11/node';
import type {
  Context2D,
  MeasureConstraints,
  MeasuredSize,
} from 'react-x11/node';
import type { ScrollEvent } from 'react-x11';
import type { Style } from 'react-x11/style';
import {
  ctrlChordLetter,
  primaryModifier,
  XK_BACKSPACE,
  XK_DELETE,
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_KP_ENTER,
  XK_LEFT,
  XK_PAGE_DOWN,
  XK_PAGE_UP,
  XK_RETURN,
  XK_RIGHT,
  XK_TAB,
  XK_UP,
} from 'react-x11/keysyms';

import { startTimeout, stopTimeout } from '../code-language/timers.js';
import { spliceAll } from '../internal/splice.js';
import { lineHeightOf } from '../internal/line-height.js';
import type { TimerId } from '../code-language/timers.js';
import {
  clampPos,
  comparePos,
  maxPos,
  minPos,
  movePos,
  posEqual,
  tabMap,
  wordBoundary,
  wordRangeAt,
} from './doc.js';
import type { TabMap } from './doc.js';
import { guessRows, LineRows, rowEnd } from './rows.js';
import {
  DARK_TOKEN_STYLES,
  isDarkBackground,
  LIGHT_TOKEN_STYLES,
  tokenStyleFor,
} from '../code-language/theme.js';
import type {
  Diagnostic,
  Language,
  Position,
  Selection,
  Token,
  TokenStyles,
  Tokenizer,
} from '../code-language/types.js';

/**
 * The element name — registration key, `kind`, and JSX tag, one string.
 * react-x11 rejects a node whose `kind` is not the name it was registered
 * under, because `kind` is what paint order, the test queries and the DEV
 * assertion all match on. One constant, used in all three places.
 */
export const ELEMENT = 'codeeditor';

const UNDO_LIMIT = 200;
const DEFAULT_ROWS = 6;
// Logical pixels, like every length an app writes. None of these pass
// through a style, so each use multiplies by `_scale` — the way core's own
// caret width does (see "Units" above).
const PREFERRED_WIDTH = 360;
const GUTTER_PAD = 8; // each side of the line numbers
const CARET_MARGIN = 24; // keep this many px visible beside the caret
// what a wrapped row leaves at the text area's right: the caret at the end of
// a full row, and the vertical thumb's strip beside it
const WRAP_RESERVE = 6;
const MATCH_SCAN_LIMIT = 20000; // chars examined looking for a bracket match

/**
 * The caret's blink: a timer, armed again at each step. A test holds it
 * (`holdClock` in test/held-clock.ts) and takes a step when it says. On the
 * real clock a runner slow enough to spend a blink between two reads of the
 * screen finds the caret turned in between, and a test that compares the
 * two sees two carets. Exported from this module and not from `./index.ts`:
 * this is for the tests.
 */
export const blinkClock = {
  arm(step: () => void, ms: number): TimerId {
    return startTimeout(step, ms);
  },
  disarm(handle: TimerId): void {
    stopTimeout(handle);
  },
};

/**
 * The editor's imperative surface — what `ev.target` and the component's
 * `ref` are typed as. An interface rather than the node class on purpose:
 * the class has private state, which makes its type nominal, and a nominal
 * type inside the exported props would stop `src/` and `dist/` declarations
 * (both live in this repo's typecheck program) merging their JSX
 * augmentations. The full retained node is underneath — cast to
 * {@link CodeEditorNode} for `abs`, `style` and the rest of the `Node`
 * surface.
 */
export interface CodeEditorHandle {
  /** Read the text; assign to set it *without* an `onChange`, the
   * DOM-input contract form libraries rely on. On a controlled editor an
   * edit through the handle — this setter, `replaceRange`, `insertText`,
   * `undo` and the other commands — stands, and reads back at once, until
   * a `value` prop *different* from the one it was made over arrives. */
  value: string;
  readonly name: string | undefined;
  readonly selection: Selection;
  readonly lines: readonly string[];
  readonly language: Language | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** The `diagnostics` prop as it stands in the text now: moved with every
   * edit since the prop was set, the way the code they point at moved, and
   * without the ones whose code an edit took away. */
  readonly diagnostics: readonly Diagnostic[];
  selectedText(): string;
  replaceRange(from: Position, to: Position, text: string): void;
  insertText(text: string): void;
  moveCaret(pos: Position, extend: boolean): void;
  select(anchor: Position, head: Position): void;
  selectAll(): void;
  undo(): void;
  redo(): void;
  indentSelection(dir: 1 | -1): void;
  toggleLineComment(): void;
  copySelection(selection?: string): void;
  pasteFrom(selection?: string): void;
  /** How far the text is scrolled, down and across, in logical pixels.
   * Always a whole number of device pixels, so at a fractional scale the
   * logical value can be a fraction. */
  readonly scrollTop: number;
  readonly scrollLeft: number;
  /** The line at the top of the view — what a preview kept beside the
   * editor follows. */
  readonly firstVisibleLine: number;
  /** Logical pixels, like a style length; true when the offset moved. A
   * delta smaller than a device pixel is carried to the next call rather
   * than dropped, since the offsets stay on the device grid. */
  scrollBy(dx: number, dy: number): boolean;
  /** Scroll `line` (zero-based, clamped) to the top of the view, its
   * middle, or (`'nearest'`) only as far as shows all of it. True when the
   * offset moved. */
  scrollToLine(line: number, align?: 'top' | 'center' | 'nearest'): boolean;
  /** Where `line` starts down the text, in the logical pixels `scrollTop`
   * is in: the top of its first row. A fraction is that far through all of
   * the line's rows, so `lineTop(n + 1) - lineTop(n)` is line n's height,
   * wrapped or not, and `lineTop(lines.length)` is `scrollHeight`. Clamped
   * to the text. */
  lineTop(line: number): number;
  /** `lineTop`'s inverse: the line `y` is in, and how far through its rows,
   * as a fraction — `lineAt(scrollTop)` is the line at the top of the view
   * and how much of it is scrolled away. Clamped to `[0, lines.length]`. */
  lineAt(y: number): number;
  /** The text's full height, logical pixels: every row of it. */
  readonly scrollHeight: number;
  /** The height of the text area that scrolls, logical pixels: the content
   * box, inside the border and padding. */
  readonly viewportHeight: number;
  /** The caret in the editor's own coordinates, logical pixels — what a
   * `<popup anchor={{ at }}>` takes. */
  caretRect(): { x: number; y: number; height: number };
  focus(): void;
  blur(): void;
}

/** The value/submit/selection event the component's callbacks receive —
 * the same shape core's `<textinput>` events have, minus dispatch. */
export interface CodeEditorEvent {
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

/** What `onScroll` receives: core's `<box onScroll>` payload, in logical
 * pixels — the content is the text's full extent and the viewport the
 * text area beside the gutter, so `scrollY / (contentHeight -
 * viewportHeight)` is how far down the document the view is — plus the
 * first line in view. */
export interface CodeEditorScrollEvent extends ScrollEvent {
  type: 'scroll';
  firstVisibleLine: number;
  target: CodeEditorHandle;
}

/** The props `<codeeditor>` takes. The component re-exports this. */
export interface CodeEditorProps {
  /** Controlled text (with `onChange`). */
  value?: string;
  /** Uncontrolled initial text. */
  defaultValue?: string;
  onChange?: (ev: CodeEditorEvent) => void;
  /** Ctrl+Enter. */
  onSubmit?: (ev: CodeEditorEvent) => void;
  /** Caret or selection moved — what completion UIs track. */
  onSelectionChange?: (ev: CodeEditorEvent) => void;
  /** The scroll offsets moved, by the wheel, a key, the caret being
   * revealed, `scrollBy` or `scrollToLine` — once per move, at the move. */
  onScroll?: (ev: CodeEditorScrollEvent) => void;
  /** Field name, echoed on events. */
  name?: string;
  /** The language seam. `null`/absent paints plain text. */
  language?: Language | null;
  /** Token type → colour/weight/italic. Default {@link LIGHT_TOKEN_STYLES}. */
  tokenStyles?: TokenStyles;
  /** Ranges to underline (LSP-shaped). */
  diagnostics?: readonly Diagnostic[];
  readOnly?: boolean;
  /** Inert: no default action runs, and the component also stops making it
   * focusable. `readOnly` still navigates and copies; this does neither. */
  disabled?: boolean;
  placeholder?: string;
  placeholderColor?: string;
  /** Preferred height in text lines (default 6). */
  rows?: number;
  /** Tab display width and indent size (default 4). */
  tabSize?: number;
  /** Indent with spaces (default) or a real tab. */
  insertSpaces?: boolean;
  lineNumbers?: boolean;
  /** Soft-wrap a line wider than the text area into rows at its width,
   * after a space or a hyphen where the row has one, anywhere in a word
   * where it does not; no horizontal scrolling. The text, the positions and
   * the scroll API stay in lines: `firstVisibleLine`, `scrollToLine` and
   * `onScroll`'s `firstVisibleLine` name the line a row belongs to. Default
   * false. */
  lineWrapping?: boolean;
  /** Tint the caret's line. */
  activeLine?: boolean;
  /** Highlight the bracket pair around the caret (default true). */
  matchBrackets?: boolean;
  selectionColor?: string;
  caretColor?: string;
  gutterColor?: string;
  gutterBackground?: string;
  activeLineColor?: string;
  matchingBracketColor?: string;
  /** Whether the caret blinks, and how long it stays in each state:
   *  `<CodeEditor>` hands down the desktop's (`useDesktopSettings()`), and
   *  false — the desktop asking for a still caret — draws it solid. */
  caretBlink?: boolean;
  caretBlinkMs?: number;
  style?: Style | Style[];
}

// --- structural types for runtime surfaces that have no public declarations
//
// Same policy as `desktop-calendar/ical.ts`: describe what is used, locally,
// rather than reaching into another package's internal type graph.

/** The slice of ntk's TextLayout the editor reads. */
interface LayoutLike {
  width: number;
  height: number;
  draw(ctx: unknown, x: number, y: number): void;
  caretPosition(cp: number): { x: number; y: number; height: number };
  indexAt(x: number, y: number): number;
}

interface FontsLike {
  layout(
    content: string | Array<Record<string, unknown>>,
    style: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): LayoutLike;
}

/** ntk's clipboard, reached through the public `app` — write/read are what
 * core's own fields call. Absent on older ntk; every use is optional. */
interface ClipboardLike {
  write(text: string, options?: { selection?: string }): Promise<unknown>;
  read(options?: { selection?: string }): Promise<unknown>;
}

/**
 * One undoable change: the lines `[from, from + before.length)` of the text
 * before it became `after`, the selection it found, which an undo restores,
 * and the one it left, which a redo does. A change and not a copy of the
 * text: a history of copies held two hundred of them, which for a 2.5 MB
 * file is half a gigabyte, and put every undo through a full reset.
 */
interface HistoryStep {
  from: number;
  before: readonly string[];
  after: readonly string[];
  caretBefore: Position;
  anchorBefore: Position;
  caret: Position;
  anchor: Position;
}

const BRACKETS: Record<string, { match: string; dir: 1 | -1 }> = {
  '(': { match: ')', dir: 1 },
  '[': { match: ']', dir: 1 },
  '{': { match: '}', dir: 1 },
  ')': { match: '(', dir: -1 },
  ']': { match: '[', dir: -1 },
  '}': { match: '{', dir: -1 },
};

/** Token types the bracket matcher must not look inside. */
const OPAQUE_TOKENS = new Set(['string', 'string2', 'comment', 'docComment']);

const SEVERITY_COLORS: Record<string, string> = {
  error: '#e5484d',
  warning: '#d5a021',
  information: '#3b82f6',
  hint: '#8b8f98',
};

/** Two token style maps that colour alike — the same object, or an
 *  inline one written again with the same entries, which a render hands
 *  over every time and which laid every line out again. */
function sameTokenStyles(
  a: TokenStyles | undefined,
  b: TokenStyles | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    const x = (a as Record<string, Record<string, unknown> | undefined>)[k];
    const y = (b as Record<string, Record<string, unknown> | undefined>)[k];
    if (x === y) continue;
    if (!x || !y) return false;
    const fx = Object.keys(x);
    if (fx.length !== Object.keys(y).length) return false;
    for (const f of fx) if (x[f] !== y[f]) return false;
  }
  return true;
}

/** Two diagnostics lists that say the same thing, in the same order. */
function sameDiagnostics(
  a: readonly Diagnostic[] | undefined,
  b: readonly Diagnostic[] | undefined,
): boolean {
  if (a === b) return true;
  if ((a?.length ?? 0) !== (b?.length ?? 0)) return false;
  if (!a || !b) return true; // both empty
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      !posEqual(x.from, y.from) ||
      !posEqual(x.to, y.to) ||
      x.severity !== y.severity ||
      x.message !== y.message ||
      x.source !== y.source
    ) {
      return false;
    }
  }
  return true;
}

function cpToUtf16(text: string, cp: number): number {
  let i = 0;
  for (let n = 0; n < cp && i < text.length; n++) {
    const code = text.codePointAt(i)!;
    i += code > 0xffff ? 2 : 1;
  }
  return i;
}

function utf16ToCp(text: string, index: number): number {
  let cp = 0;
  for (let i = 0; i < index && i < text.length;) {
    const code = text.codePointAt(i)!;
    i += code > 0xffff ? 2 : 1;
    cp++;
  }
  return cp;
}

/** What the component's handlers pass in — the public synthetic event
 * surface (docs/events.md), structurally. */
export interface EditorKeyEvent {
  keysym?: number;
  codepoint?: number;
  key?: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey?: boolean;
  /** ⌘ on the Cocoa backend, Super elsewhere. */
  metaKey?: boolean;
  nativeEvent?: unknown;
  defaultPrevented?: boolean;
  /** Consumes the key: what it suppresses is the default action *after*
   * this one, which for Tab is the focus cycle. */
  preventDefault?(): void;
}

export interface EditorMouseEvent {
  /** Window-relative, in logical pixels — what a synthetic event carries. */
  x: number;
  y: number;
  button?: number;
  detail?: number;
  shiftKey: boolean;
  /** The X event underneath, when there is one. Its `x`/`y` are the device
   * pixels `abs` is in, and the editor reads those when present — core's
   * own idiom for its fields. A caller synthesizing an event leaves it out,
   * and the logical `x`/`y` are multiplied by the display scale instead. */
  nativeEvent?: unknown;
  capturePointer?(): void;
  releasePointer?(): void;
  preventDefault?(): void;
}

type Rect = { x: number; y: number; width: number; height: number };

/** What `_repaintSince` compares a change against: the rows, offsets,
 *  gutter and thumbs the view had before it. */
interface ViewBefore {
  caretLine: number;
  selection: [number, number] | null;
  brackets: [number, number] | null;
  scrollX: number;
  scrollY: number;
  gutter: number;
  empty: boolean;
  /** What the thumbs are sized by: `_maxScrollX()` and `_maxScrollY()`. */
  maxX: number;
  maxY: number;
}

interface LineCacheEntry {
  /** The line it was built from — the same string until the line is
   *  edited, so a lookup that finds it needs nothing else recomputed. */
  raw: string;
  tabSize: number;
  display: string;
  tokens: readonly Token[];
  styleKey: string;
  layout: LayoutLike | null;
  map: TabMap;
  /** The coloured runs the layout was made from, kept for cutting a
   *  wrapped line into rows; null with no text engine. */
  spans: Array<Record<string, unknown>> | null;
  /** Where each span starts in `display`, made the first time a row is cut
   *  from a line with many of them. */
  spanStarts: number[] | null;
  /** The line's rows at the width it was last wrapped at (`_wrapOf`). */
  wrap: LineWrap | null;
}

/**
 * A line broken into rows (`lineWrapping`): where each row starts in the
 * line's display text, and each row's own layout. A row is drawn from a
 * layout of its own, cut from the line's runs, so a paragraph of twelve
 * rows draws each glyph once rather than the whole line once a row; the
 * breaks themselves are read off the line's layout laid out whole
 * (`rowEnd`), so a new width breaks the lines again without shaping them.
 */
interface LineWrap {
  /** The width it was broken at, device pixels. */
  width: number;
  /** The display offset (UTF-16) each row starts at; `starts[0]` is 0. */
  starts: number[];
  /** Every row found. A long line (`ChunkedLayout`) is broken as far as
   *  something asks about, as its pieces are laid out: the rest of it is a
   *  guess from its length until then. */
  done: boolean;
  /** Each row's layout, made the first time it is drawn or asked about. */
  layouts: Array<LayoutLike | null>;
}

/** The row of `starts` that display offset `at` is on. */
function rowIndexOf(starts: readonly number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Spans cut to `[from, to)` of the text they make, `at` being where each
 *  starts. */
function sliceSpans(
  spans: ReadonlyArray<Record<string, unknown>>,
  at: readonly number[],
  from: number,
  to: number,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let i = Math.max(0, rowIndexOf(at, from));
  for (; i < spans.length && at[i] < to; i++) {
    const text = spans[i].text as string;
    const a = Math.max(0, from - at[i]);
    const b = Math.min(text.length, to - at[i]);
    if (b > a)
      out.push(
        a === 0 && b === text.length
          ? spans[i]
          : { ...spans[i], text: text.slice(a, b) },
      );
  }
  return out.length > 0 ? out : [{ text: '' }];
}

/** A line's tokens with no language. One array, so that a cached line
 *  entry, which is checked against its tokens by identity, is found again —
 *  a fresh `[]` per lookup made every paint of a plain-text editor lay out
 *  every line in view. */
const NO_TOKENS: readonly Token[] = Object.freeze([]);

/** Line entries past which the ones farthest from the view are let go. An
 *  entry holds a text layout, native memory on every backend, and a file
 *  scrolled end to end had one for every line in it. */
const LINE_CACHE_MAX = 2048;

/** Display code units past which a line is laid out in pieces
 *  (`ChunkedLayout`). */
const CHUNKED_PAST = 2048;
/** A piece is at least this long, and is cut here at the latest. */
const CHUNK_MIN = 256;
const CHUNK_MAX = 2048;

/**
 * A line too long to lay out whole, laid out in pieces placed end to end.
 *
 * A minified file or a log line of a hundred thousand characters is one
 * text layout otherwise, and everything the editor asks of a layout is
 * linear in its length or worse: putting the caret at the end of a
 * 100,000-character line took 4.3 s in CoreText's caret lookup, every
 * keystroke shaped the whole line again, and on X11 a line past 32,767
 * device pixels threw out of the paint. A piece answers in a layout of its own size, only the
 * pieces a keystroke changed are shaped again (`_chunkLayouts`, keyed by
 * what a piece holds — which is why the cuts are made by content,
 * `chunkBreaks`), and only the pieces in view are drawn (`drawSpan`).
 *
 * What it gives up is shaping across the seams: a kerning pair or a
 * ligature that straddles one is set as two. Code is set in a monospace
 * face, and a seam is one place in a few hundred characters.
 */
/** A layout's first baseline, from its top — where its text sits, whatever
 *  fallback face in it is taller than the base. Both engines give their
 *  lines one (ntk's `lines[].baseline`, the CoreText bridge's too); null
 *  for one that does not. */
function baselineOf(layout: LayoutLike): number | null {
  const lines = (layout as { lines?: ReadonlyArray<{ baseline?: unknown }> })
    .lines;
  const b = lines?.[0]?.baseline;
  return typeof b === 'number' && Number.isFinite(b) ? b : null;
}

/** One piece of a `ChunkedLayout`: where it starts in the line's display
 *  text, in code points and in UTF-16 units, where it starts across, its
 *  text, its layout, and the runs its spans styled it in — length, colour,
 *  weight and style, four entries a run — which is what a rebuild compares
 *  to keep it (`_chunkedLayout`).
 *
 *  `layout` is null until something asks about the piece or one past it,
 *  when it is made from `spans`. `advance` is how far the next piece
 *  starts after this one: a guess until then, and after it the caret's
 *  place at the piece's end (`advanceOf`). */
interface Chunk {
  cp: number;
  u16: number;
  x: number;
  text: string;
  layout: LayoutLike | null;
  spans: Array<Record<string, unknown>> | null;
  advance: number;
  runs: readonly unknown[];
}

/**
 * How far a laid-out piece takes the line across: where the caret stands at
 * its end. Not its layout's width, which leaves out the white space a piece
 * ends on, as a layout's width does. A piece cut after a space set the next
 * one a column to its left, so the space vanished from the screen and every
 * caret after it was a column out: seven columns by the end of a line of
 * 78,000 characters, from the eight pieces that ended on one. The larger of
 * the two, since the caret after a right-to-left piece is at its left.
 */
function advanceOf(layout: LayoutLike, text: string): number {
  const end = layout.caretPosition(utf16ToCp(text, text.length)).x;
  return Math.max(layout.width, end);
}

class ChunkedLayout implements LayoutLike {
  /**
   * The pieces before this one are laid out, and every piece up to it sits
   * where it is drawn. Past it, a piece sits where the guesses before it
   * put it.
   *
   * Laying out a line of a million characters shaped every piece of it
   * before the first paint: 1.4 s to open a minified file, of which the
   * view needed one piece. So a piece is laid out when anything asks about
   * it or a piece after it: a draw, a caret, a click. Everything left of
   * what is asked about is laid out too, so whatever is drawn is where one
   * layout of the whole line would put it. Only the width of the part
   * nobody has looked at is a guess, and the editor's scroll extent follows
   * it as it firms up (`grew`).
   */
  private _laid = 0;

  constructor(
    /** The pieces, in order, and never empty. */
    readonly chunks: readonly Chunk[],
    /** A piece's layout, from its spans. */
    private readonly _layOut: (
      spans: Array<Record<string, unknown>>,
    ) => LayoutLike,
    /** Told the line's width when laying out more of it changed it. */
    private readonly _grew: (width: number) => void = () => {},
  ) {
    while (this._laid < chunks.length && chunks[this._laid].layout) {
      this._laid += 1;
    }
    // the first piece at once: the line's height, and its baseline
    this._layOutThrough(0);
  }

  get width(): number {
    // the last piece's ink, as one layout of the whole line measures it
    const last = this.chunks[this.chunks.length - 1];
    return last.x + (last.layout?.width ?? last.advance);
  }

  get height(): number {
    let height = 0;
    for (let k = 0; k < this._laid; k++) {
      height = Math.max(height, this.chunks[k].layout!.height);
    }
    return height;
  }

  /** Lay out the pieces through `k`, and move every piece after them to
   *  where the laid-out ones now end. */
  private _layOutThrough(k: number): void {
    const chunks = this.chunks;
    const from = this._laid;
    const through = Math.min(k, chunks.length - 1);
    if (through < from) return;
    const before = this.width;
    for (let j = from; j <= through; j++) {
      const piece = chunks[j];
      if (!piece.layout) {
        piece.layout = this._layOut(piece.spans!);
        piece.spans = null;
        piece.advance = advanceOf(piece.layout, piece.text);
      }
    }
    this._laid = through + 1;
    // the first piece that was not laid out sits where the ones before it
    // end, and every piece after it where the one before it does
    let x = chunks[from].x;
    for (let j = from; j < chunks.length; j++) {
      const piece = chunks[j];
      piece.x = x;
      x += piece.advance;
    }
    const width = this.width;
    if (width !== before) this._grew(width);
  }

  /** The last piece whose `key` is at or before `at`, laid out. */
  private _pieceAt(at: number, key: 'cp' | 'u16' | 'x') {
    const chunks = this.chunks;
    if (key === 'x') {
      // a piece's place across is known only as far as the pieces are laid
      // out: lay them out until the one `at` falls in is among them
      while (this._laid < chunks.length && chunks[this._laid].x <= at) {
        this._layOutThrough(this._laid);
      }
    }
    let lo = 0;
    let hi = chunks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (chunks[mid][key] <= at) lo = mid;
      else hi = mid - 1;
    }
    this._layOutThrough(lo);
    return chunks[lo] as Chunk & { layout: LayoutLike };
  }

  caretPosition(cp: number): { x: number; y: number; height: number } {
    const piece = this._pieceAt(cp, 'cp');
    const at = piece.layout.caretPosition(cp - piece.cp);
    return { x: piece.x + at.x, y: at.y, height: at.height };
  }

  indexAt(x: number, y: number): number {
    const piece = this._pieceAt(x, 'x');
    return piece.cp + piece.layout.indexAt(x - piece.x, y);
  }

  /** `caretPosition`'s x for a UTF-16 offset into the display text, with
   *  the code point counted inside the one piece rather than the line. */
  caretXAt(u16: number): number {
    const piece = this._pieceAt(u16, 'u16');
    const cp = utf16ToCp(piece.text, u16 - piece.u16);
    return piece.x + piece.layout.caretPosition(cp).x;
  }

  /** `indexAt`, answered as a UTF-16 offset into the display text. */
  indexAtUtf16(x: number, y: number): number {
    const piece = this._pieceAt(x, 'x');
    const cp = piece.layout.indexAt(x - piece.x, y);
    return piece.u16 + cpToUtf16(piece.text, cp);
  }

  draw(ctx: unknown, x: number, y: number): void {
    this.drawSpan(ctx, x, y, -Infinity, Infinity);
  }

  /**
   * The pieces that reach into `[from, to)` across the line, each with its
   * first baseline at `baseline` — a piece holding an emoji is laid out
   * taller than the rest, and set by its top it sat on a baseline of its
   * own. `y` places a piece whose engine gives no baseline. The pieces up to
   * `to` are laid out on the way, so each is drawn where it belongs.
   */
  drawSpan(
    ctx: unknown,
    x: number,
    y: number,
    from: number,
    to: number,
    baseline: number | null = null,
  ) {
    const chunks = this.chunks;
    for (let k = 0; k < chunks.length; k++) {
      // where an unlaid piece sits is exact here: the ones before it are
      // laid out by now
      if (chunks[k].x >= to) break;
      this._layOutThrough(k);
      const piece = chunks[k] as Chunk & { layout: LayoutLike };
      if (piece.x + piece.layout.width <= from) continue;
      const b = baseline == null ? null : baselineOf(piece.layout);
      piece.layout.draw(ctx, x + piece.x, b == null ? y : baseline! - b);
    }
  }
}

/** Where a long line is cut into pieces: after a delimiter that the few
 *  characters before it pick out, between `CHUNK_MIN` and `CHUNK_MAX` apart.
 *  Chosen by what the text says there rather than by how far the line has
 *  come, so a character typed into a piece moves the cuts near it and none
 *  of the rest — the pieces after it are the same text as before, and their
 *  layouts are found again rather than shaped again. */
function chunkBreaks(display: string, from = 0): number[] {
  const breaks = [from];
  let last = from;
  for (let i = from + 1; i < display.length; i++) {
    const since = i - last;
    if (since < CHUNK_MIN) continue;
    const code = display.charCodeAt(i - 1);
    // never between the halves of a surrogate pair
    if (code >= 0xd800 && code <= 0xdbff) continue;
    const delimiter =
      code === 32 || code === 44 || code === 59 || code === 123 || code === 125;
    const picked =
      delimiter &&
      ((display.charCodeAt(i - 2) * 31 + display.charCodeAt(i - 3) * 7) &
        15) ===
        0;
    if (picked || since >= CHUNK_MAX) {
      breaks.push(i);
      last = i;
    }
  }
  return breaks;
}

/** A line's spans cut at `breaks`. */
function chunkSpans(
  spans: Array<Record<string, unknown>>,
  breaks: readonly number[],
): Array<Array<Record<string, unknown>>> {
  const pieces: Array<Array<Record<string, unknown>>> = [];
  let piece: Array<Record<string, unknown>> = [];
  let at = 0;
  let next = 1;
  for (const span of spans) {
    let text = span.text as string;
    while (text.length > 0) {
      const cut = next < breaks.length ? breaks[next] : Infinity;
      const take = Math.min(text.length, cut - at);
      piece.push({ ...span, text: text.slice(0, take) });
      text = text.slice(take);
      at += take;
      if (at === cut) {
        pieces.push(piece);
        piece = [];
        next += 1;
      }
    }
  }
  if (piece.length > 0) pieces.push(piece);
  return pieces;
}

export class CodeEditorNode extends Node implements CodeEditorHandle {
  private _lines: string[];
  /** What `_lines` was last built from — how a controlled `value` that the
   * parent refused to update snaps back on the next read (see `_syncProps`).
   * Null where no `value` prop reads it: the text is joined only for a
   * reader. */
  private _synced: string | null;
  /** The last `value` prop the model was reconciled against, and the text
   * a controlled editor holds over it: the prop itself, or what an edit
   * through the handle made of it since (see `_controlled`). Both null on
   * an uncontrolled editor. */
  private _propSeen: string | null = null;
  private _standing: string | null = null;
  /** Inside a default action — the user's own keys, pointer and paste.
   * What an edit there leaves is the user's, which a controlled `value`
   * takes back unless the parent accepts it; any other edit is the app's,
   * through the handle, and stands. */
  private _userInput = 0;
  private _caret: Position = { line: 0, ch: 0 };
  private _anchor: Position = { line: 0, ch: 0 };
  /** Whole device pixels, always — a shift that is not one is no copy
   * (`_blitScroll`). */
  private _scrollX = 0;
  private _scrollY = 0;
  /** What a relative scroll left below a whole device pixel, per axis:
   * carried into the next one, so a touchpad's slow deltas add up instead
   * of each rounding to nothing. Any other move of the offsets drops it. */
  private _scrollRest = { x: 0, y: 0 };
  /** The offsets `onScroll` last reported — a move is reported once. */
  private _scrollReported = { x: 0, y: 0 };
  private _focused = false;
  private _caretOn = false;
  private _blinkTimer: TimerId = null;
  /** Whether the last paint drew a horizontal thumb — see `paint`. */
  private _thumbAcross = false;
  private _goalX: number | null = null;
  private _drag: 'char' | 'word' | 'line' | null = null;
  private _dragOrigin: Position = { line: 0, ch: 0 };
  /** Escape was the last key, so the next Tab leaves instead of indenting —
   * the editor's way of not being a keyboard trap (see `defaultKeyDown`). */
  private _tabEscapes = false;
  /** The steps, oldest first; `_historyIndex` of them are applied. */
  private _history: HistoryStep[] = [];
  private _historyIndex = 0;
  private _undoRun: string | null = null;
  /** The lines the last change replaced, in the text it left: what
   *  `_repaintSince` claims of an edit. */
  /** The `diagnostics` prop, moved through the edits since it was set —
   *  see `_mapDiagnostics` — and the prop array it was taken from. */
  private _diagnostics: Diagnostic[] = [];
  private _diagnosticsFrom: readonly Diagnostic[] | undefined = undefined;
  private _lastEdit: {
    fromLine: number;
    removed: number;
    inserted: number;
    /** The rows the replaced lines took, where lines wrap. */
    rowsBefore?: number;
  } | null = null;
  private _pendingValue: string | null = null;
  private _keyNative: unknown = null;
  private _tok: Tokenizer | null = null;
  private _tokLanguage: Language | null | undefined;
  private _lineCache = new Map<number, LineCacheEntry>();
  private _metricsKey = '';
  private _lineH = 0;
  private _charW = 0;
  /** The base face's first baseline and the bottom of its glyphs, from the
   *  top of a row: every row's text sits on the one, and a squiggle hugs
   *  the other, whatever a fallback face in the row would make of its own
   *  layout. Null baseline: an engine that does not say (see `paint`). */
  private _baseline: number | null = null;
  private _textBottom = 0;
  private _widest = 0;
  /** How many rows each line takes where lines wrap (`lineWrapping`), and
   *  what they were counted at — see `_index`. Null where lines do not
   *  wrap. */
  private _rows: LineRows | null = null;
  private _rowsKey = '';
  private _rowsWidth = 0;
  private _rowsLineH = 0;
  /** Display columns a row holds at that width: what a line nobody has laid
   *  out is guessed at. */
  private _rowsColumns = 0;
  /** What `_index` last found its key unchanged for, so the paint's many
   *  questions do not work the width out again for each. */
  private _rowsSeen: unknown[] = [];
  /** Moves each time a line's count of rows does (`_setLineRows`). */
  private _rowsEpoch = 0;
  /** Where a caret at a wrap point is drawn: -1 at the end of the row that
   *  breaks there, where End and a press past a row's end leave it; 1 at the
   *  start of the next, where everything else does. */
  private _caretSide: -1 | 1 = 1;
  /** A line above the view was found to take another number of rows than
   *  it was counted at, and the offset moved with it so the view held still
   *  — to the nearest device pixel. Until the next paint a scroll repaints
   *  rather than copying what is on screen. */
  private _anchorShift = false;
  /** What those moves left below a whole device pixel, carried into the
   *  next: rounded one at a time, the lines above a jump broken in turn as
   *  a scroll comes up to them drifted the view a pixel every few. */
  private _anchorRest = 0;

  constructor(props: Record<string, unknown>, app: unknown) {
    super(ELEMENT, props, app as ConstructorParameters<typeof Node>[2]);
    const initial =
      props.value != null
        ? String(props.value)
        : props.defaultValue != null
          ? String(props.defaultValue)
          : '';
    this._lines = initial.split('\n');
    this._synced = initial;
    // Without this nothing focuses the editor and no key ever reaches it —
    // an app's `focusable`/`tabIndex` prop still overrides either way, which
    // is how `<CodeEditor disabled>` stays out of the tab order.
    this.focusableByDefault = true;
    this.defaultCursor = 'text';
    // The editor's selection is its own (react-x11#291). A `selectable`
    // document around it — a `<Markdown>` with a live editor in it, a form
    // on a selectable pane — skips this subtree whole rather than lighting
    // up half the text somebody is typing in, and a press here never
    // reaches the surface above. That is the same rule `<textinput>` keeps,
    // and the reason the `default*` handlers below can own the gesture
    // without calling `super`.
    this.hasOwnSelection = true;
  }

  /**
   * The editor's own size: a comfortable width, never wider than what is on
   * offer, and `rows` text lines tall. An unbounded axis arrives as
   * `Infinity`, so the `Math.min` is the whole rule. The height comes from a
   * prop rather than from the style, which is what makes the
   * `invalidateMeasure` in `applyProps` necessary.
   */
  override measureContent({ width }: MeasureConstraints): MeasuredSize {
    const rows = Math.max(1, Number(this.props.rows ?? DEFAULT_ROWS));
    // Device pixels, like the constraints: the line height already is, and
    // the preferred width is a constant that never passed through a style.
    return {
      width: Math.min(PREFERRED_WIDTH * this._scale, width),
      height: Math.ceil(this._lineHeight() * rows),
    };
  }

  // --- value & props sync --------------------------------------------------

  get value(): string {
    if (this._pendingValue !== null) return this._pendingValue;
    return this._controlled() ?? this._lines.join('\n');
  }

  /** Programmatic set, no `onChange` — the DOM-input contract form libraries
   * rely on. On a controlled editor it stands until a different `value`
   * prop arrives, like every edit through the handle (`_controlled`). */
  set value(next: string) {
    const text = next == null ? '' : String(next);
    if (this._controlled() !== null) this._standing = text;
    if (text === this._lines.join('\n')) {
      if (this._standing !== null) this._synced = text;
      return;
    }
    const view = this._viewBefore();
    this._setText(text);
    this._repaintSince(view, this._lastEdit);
    this._lastEdit = null;
  }

  get name(): string | undefined {
    return this.props.name as string | undefined;
  }

  get selection(): Selection {
    return { anchor: { ...this._anchor }, head: { ...this._caret } };
  }

  get lines(): readonly string[] {
    this._syncProps();
    return this._lines;
  }

  get language(): Language | null {
    return (this.props.language as Language | null | undefined) ?? null;
  }

  /**
   * The text a controlled editor holds, or null on an uncontrolled one.
   *
   * A `value` prop different from the last one seen is the text. An edit
   * through the handle then stands over it (`_afterEdit`, the `value`
   * setter) until a prop different from *that* one arrives — the DOM-input
   * contract: `input.value = x` stands until the page renders another
   * value. Without it an app that edits through the handle and reads the
   * text straight back, or makes a second edit before its parent has
   * rendered the first, found the first taken back by the prop it had not
   * replaced yet. A parent rendering the same prop again — another child's
   * state changed — takes nothing back either.
   *
   * The user's own edits (`_userInput`) leave the text standing as it was,
   * so a parent that ignores their `onChange` has them taken back at the
   * next read: that is what a controlled editor is for.
   */
  private _controlled(): string | null {
    const v = this.props.value;
    if (v == null) {
      this._propSeen = this._standing = null;
      return null;
    }
    const prop = String(v);
    if (prop !== this._propSeen) this._propSeen = this._standing = prop;
    return this._standing;
  }

  /**
   * Pull a controlled `value` into the model. Called at the top of every
   * command and paint: a parent that ignored an `onChange` never re-renders,
   * so there is no `applyProps` moment to catch the divergence — the next
   * read is that moment.
   */
  private _syncProps(): void {
    const text = this._controlled();
    if (text !== null && text !== this._synced) this._setText(text);
  }

  /** `fn` as the user's input: see `_userInput`. */
  private _asUser<T>(fn: () => T): T {
    this._userInput++;
    try {
      return fn();
    } finally {
      this._userInput--;
    }
  }

  /**
   * A text from outside — a controlled `value`, the `value` setter — as an
   * undoable step of its own, and as the edit it really is: the lines it
   * shares with the text before it at either end are neither tokenized nor
   * laid out again. A formatter's output, or a parent echoing a value back
   * with one line changed, used to reset the whole editor.
   */
  private _setText(text: string): void {
    const next = text.split('\n');
    const caret = clampPos(next, this._caret);
    const anchor = clampPos(next, this._anchor);
    this._synced = text;
    this._edit(0, this._lines.length, next, null, caret, anchor);
    this._caret = caret;
    this._anchor = anchor;
    // the widest line may have gone: what is known of the lines left
    let widest = 0;
    for (const entry of this._lineCache.values()) {
      widest = Math.max(widest, entry.layout?.width ?? 0);
    }
    this._widest = widest;
  }

  // --- tokenizer -----------------------------------------------------------

  private _tokenizer(): Tokenizer | null {
    const lang = this.language;
    if (lang !== this._tokLanguage) {
      this._tok?.dispose?.();
      this._tokLanguage = lang;
      this._tok = lang
        ? lang.createTokenizer({
            invalidate: (fromLine) => {
              for (const key of this._lineCache.keys()) {
                if (key >= fromLine) this._dropLine(key);
              }
              this._repaint();
            },
          })
        : null;
      this._tok?.setLines(this._lines);
      this._lineCache.clear();
      this._chunkedStash = null;
    }
    return this._tok;
  }

  // --- metrics & style -----------------------------------------------------

  /**
   * Device pixels per logical pixel — the display scale this editor's
   * window resolved to (react-x11's docs/scale.md): `1` on an ordinary
   * display, `2` on a retina panel, fractional on a desktop set to 1.5.
   * Resolved once by `createRoot` and constant for the node's life; `1`
   * when the node reports nothing usable, the guard the terminal keeps.
   */
  private get _scale(): number {
    return this.scale > 0 ? this.scale : 1;
  }

  /**
   * A pointer event's position in device pixels — the unit `abs`, the
   * content rect and every glyph metric here are in. The X event underneath
   * carries it already; a caller that synthesized the event without one
   * wrote logical coordinates, which multiply.
   */
  private _devicePoint(ev: EditorMouseEvent): { x: number; y: number } {
    const native = ev.nativeEvent as
      { x?: unknown; y?: unknown } | null | undefined;
    const s = this._scale;
    return {
      x: typeof native?.x === 'number' ? native.x : ev.x * s,
      y: typeof native?.y === 'number' ? native.y : ev.y * s,
    };
  }

  private _textStyle(): Record<string, unknown> {
    const s = this.style as Record<string, unknown>;
    return {
      family: (s.fontFamily as string) ?? 'monospace',
      size: (s.fontSize as number) ?? 13,
      weight: (s.fontWeight as number) ?? 400,
      style: (s.fontStyle as string) ?? 'normal',
      // theme text before hardcoded ink: on a dark desktop the palette's
      // `text` is light, and a near-black fallback would vanish — the
      // component's default style also asks for `color: '$text'`, so this
      // branch is for a bare <codeeditor> under a themeless tree
      color: (s.color as string) ?? this._themeColor('text') ?? '#24292f',
    };
  }

  private _themeColor(token: string): string | undefined {
    const theme = this.theme as Record<string, unknown> | null;
    const v = theme?.[token];
    return typeof v === 'string' ? v : undefined;
  }

  private _fonts(): FontsLike | null {
    return (
      (this.app as { fonts?: FontsLike } | null | undefined)?.fonts ?? null
    );
  }

  /** What a row is measured from: the face, its size and weight, and the
   *  style's `lineHeight`, a multiple of the face's own line. */
  private _metricsKeyNow(): string {
    const s = this._textStyle();
    return `${s.family}|${s.size}|${s.weight}|${this._lineMultiple()}`;
  }

  /** The style's `lineHeight`, or 1 — the face's own line. */
  private _lineMultiple(): number {
    const m = lineHeightOf(this.style.lineHeight);
    return m != null && m > 0 ? m : 1;
  }

  private _metrics(): void {
    const s = this._textStyle();
    const key = this._metricsKeyNow();
    if (key === this._metricsKey && this._lineH > 0) return;
    const fonts = this._fonts();
    this._metricsKey = key;
    const multiple = this._lineMultiple();
    if (!fonts) {
      this._lineH = Number(s.size) * 1.4 * multiple;
      this._charW = Number(s.size) * 0.6;
      return;
    }
    const probe = fonts.layout('Mg', s);
    const own = probe.height || Number(s.size) * 1.4;
    this._lineH = own * multiple;
    this._charW = fonts.layout('0', s).width || Number(s.size) * 0.6;
    // the leading a taller row adds is shared above and below the glyphs,
    // as a <text>'s is, so the text stays in the middle of its row
    const lead = (this._lineH - own) / 2;
    const baseline = baselineOf(probe);
    this._baseline = baseline == null ? null : baseline + lead;
    const line = (probe as { lines?: ReadonlyArray<{ descent?: unknown }> })
      .lines?.[0];
    this._textBottom =
      this._baseline != null && typeof line?.descent === 'number'
        ? this._baseline + line.descent
        : this._lineH;
  }

  private _lineHeight(): number {
    this._metrics();
    return this._lineH;
  }

  /**
   * The content box: `abs` inset by border and padding, computed from the
   * flattened style — device pixels, since both of those are. [react-x11
   * gap] built-in fields read an internal `contentBox()`; a public
   * equivalent would remove this arithmetic — filed as react-x11#254.
   */
  private _contentRect(): {
    x: number;
    y: number;
    width: number;
    height: number;
  } {
    const s = this.style as Record<string, unknown>;
    const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
    const border = num(s.borderWidth);
    const pad = num(s.padding);
    const top = num(s.borderTopWidth ?? border) + num(s.paddingTop ?? pad);
    const right =
      num(s.borderRightWidth ?? border) + num(s.paddingRight ?? pad);
    const bottom =
      num(s.borderBottomWidth ?? border) + num(s.paddingBottom ?? pad);
    const left = num(s.borderLeftWidth ?? border) + num(s.paddingLeft ?? pad);
    const { x, y, width, height } = this.abs;
    return {
      x: x + left,
      y: y + top,
      width: Math.max(0, width - left - right),
      height: Math.max(0, height - top - bottom),
    };
  }

  private _gutterWidth(): number {
    if (!this.props.lineNumbers) return 0;
    this._metrics();
    const digits = Math.max(2, String(this._lines.length).length);
    return Math.ceil(digits * this._charW) + GUTTER_PAD * this._scale * 2;
  }

  private _tabSize(): number {
    const n = Number(this.props.tabSize ?? 4);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 4;
  }

  // --- per-line layout -----------------------------------------------------

  private _resolveColor(color: string | undefined): string | undefined {
    if (!color) return color;
    if (color.startsWith('$')) return this._themeColor(color.slice(1));
    return color;
  }

  /**
   * The token palette in force: the prop when given, else whichever
   * built-in set reads on this editor's background — the resolved
   * `backgroundColor` when it is a judgeable colour, the theme's
   * `background` otherwise. This is what makes one `<CodeEditor>` legible
   * on a light *and* a dark desktop with no props at all.
   */
  private _tokenStyles(): TokenStyles {
    const explicit = this.props.tokenStyles as TokenStyles | undefined;
    if (explicit) return explicit;
    const s = this.style as Record<string, unknown>;
    const own = isDarkBackground(s.backgroundColor as string | undefined);
    const dark = own ?? isDarkBackground(this._themeColor('background'));
    return dark ? DARK_TOKEN_STYLES : LIGHT_TOKEN_STYLES;
  }

  /** Shared by the paint defaults that need a light/dark answer. */
  private _onDark(): boolean {
    const s = this.style as Record<string, unknown>;
    return (
      (isDarkBackground(s.backgroundColor as string | undefined) ??
        isDarkBackground(this._themeColor('background'))) === true
    );
  }

  private _lineEntry(line: number): LineCacheEntry {
    const raw = this._lines[line];
    const tabSize = this._tabSize();
    const tokens = this._tokenizer()?.lineTokens(line) ?? NO_TOKENS;
    const styleKey = this._metricsKey;
    const cached = this._lineCache.get(line);
    // the line's own string, not its display: building the tab map is
    // linear in the line, and a long one is asked for many times a frame
    if (
      cached &&
      cached.raw === raw &&
      cached.tabSize === tabSize &&
      cached.tokens === tokens &&
      cached.styleKey === styleKey
    ) {
      return cached;
    }
    const map = tabMap(raw, tabSize);
    const fonts = this._fonts();
    const base = this._textStyle();
    let layout: LayoutLike | null = null;
    let spans: Array<Record<string, unknown>> | null = null;
    if (fonts) {
      const styles = this._tokenStyles();
      spans = [];
      let cursor = 0;
      for (const t of tokens) {
        const from = map.toDisplay(t.from);
        const to = map.toDisplay(t.to);
        if (from > cursor) {
          spans.push({ text: map.display.slice(cursor, from) });
        }
        if (to > from) {
          const st = tokenStyleFor(styles, t.type);
          const span: Record<string, unknown> = {
            text: map.display.slice(from, to),
          };
          if (st) {
            const color = this._resolveColor(st.color);
            if (color) span.color = color;
            if (st.weight) span.weight = st.weight;
            if (st.fontStyle) span.style = st.fontStyle;
          }
          spans.push(span);
        }
        cursor = Math.max(cursor, to);
      }
      if (cursor < map.display.length) {
        spans.push({ text: map.display.slice(cursor) });
      }
      if (map.display.length > CHUNKED_PAST) {
        const stash = this._chunkedStash;
        const previous =
          cached?.layout instanceof ChunkedLayout &&
          cached.styleKey === styleKey
            ? cached.layout
            : stash?.styleKey === styleKey
              ? stash.layout
              : null;
        layout = this._chunkedLayout(
          fonts,
          base,
          styleKey,
          map.display,
          spans,
          previous,
        );
      } else {
        layout = fonts.layout(spans.length > 0 ? spans : [{ text: '' }], base);
      }
    }
    const entry: LineCacheEntry = {
      raw,
      tabSize,
      display: map.display,
      tokens,
      styleKey,
      layout,
      map,
      spans,
      spanStarts: null,
      wrap: null,
    };
    this._lineCache.set(line, entry);
    if (layout && layout.width > this._widest) this._widest = layout.width;
    return entry;
  }

  /**
   * A long line in pieces (`ChunkedLayout`), each piece's layout kept by
   * what it holds, so an edit shapes only the pieces whose text or colours
   * it changed. Bounded like the line cache it serves.
   */
  private _chunkLayouts = new Map<string, LayoutLike>();

  /** The last long line an edit took out of the line cache, which the next
   *  long line laid out starts from (`_chunkedLayout`). Checked piece by
   *  piece against what it is asked for, so one from another line, or from
   *  before an edit that changed everything, is simply not used. */
  private _chunkedStash: { styleKey: string; layout: ChunkedLayout } | null =
    null;

  /** Take a line's entry out of the cache, keeping a long one's pieces for
   *  the rebuild the edit that dropped it is about to ask for. */
  private _dropLine(line: number): void {
    const entry = this._lineCache.get(line);
    if (entry?.layout instanceof ChunkedLayout) {
      this._chunkedStash = { styleKey: entry.styleKey, layout: entry.layout };
    }
    this._lineCache.delete(line);
  }

  private _chunkedLayout(
    fonts: FontsLike,
    base: Record<string, unknown>,
    styleKey: string,
    display: string,
    spans: Array<Record<string, unknown>>,
    previous: ChunkedLayout | null,
  ): LayoutLike {
    const chunks: Chunk[] = [];
    // The pieces an edit left alone, from the start of the line: the same
    // text at the same place, in the same runs. Their layouts, and where
    // they sit, are what they were, and the break after each is a break of
    // the new line too, since a break depends on the text before it alone —
    // all but the old line's last piece, which ended where the old line did.
    // A keystroke at the end of a line of a million characters built a key
    // from every piece's text and looked each one up: most of its 30 ms.
    let from = 0;
    let si = 0;
    let spanStart = 0;
    if (previous) {
      const old = previous.chunks;
      for (let k = 0; k < old.length - 1; k++) {
        const chunk = old[k];
        // a piece nobody laid out is no saving to keep, and its place across
        // was a guess
        if (!chunk.layout) break;
        if (chunk.u16 !== from || !display.startsWith(chunk.text, from)) break;
        const end = from + chunk.text.length;
        let i = si;
        let start = spanStart;
        let at = from;
        let r = 0;
        let same = true;
        while (at < end) {
          const span = spans[i];
          const spanEnd = start + (span.text as string).length;
          const take = Math.min(spanEnd, end) - at;
          const runs = chunk.runs;
          if (
            runs[r] !== take ||
            runs[r + 1] !== (span.color ?? '') ||
            runs[r + 2] !== (span.weight ?? '') ||
            runs[r + 3] !== (span.style ?? '')
          ) {
            same = false;
            break;
          }
          r += 4;
          at += take;
          if (at === spanEnd) {
            start = spanEnd;
            i += 1;
          }
        }
        if (!same || r !== chunk.runs.length) break;
        chunks.push(chunk);
        from = end;
        si = i;
        spanStart = start;
      }
    }
    const last = chunks[chunks.length - 1];
    let cp = last ? last.cp + utf16ToCp(last.text, last.text.length) : 0;
    let x = last ? last.x + last.advance : 0;
    // the spans from where the kept pieces end, the first one cut there
    const rest = spans.slice(si);
    if (rest.length > 0 && from > spanStart) {
      rest[0] = {
        ...rest[0],
        text: (rest[0].text as string).slice(from - spanStart),
      };
    }
    // The rest are laid out when something asks about them (ChunkedLayout),
    // and guessed across until then: a column a code point, which is what
    // a monospace face makes of ASCII to the pixel.
    this._metrics();
    const column = this._charW;
    const breaks = chunkBreaks(display, from).map((b) => b - from);
    let u16 = from;
    for (const piece of chunkSpans(rest, breaks)) {
      const text = piece.map((sp) => sp.text as string).join('');
      const runs: unknown[] = [];
      for (const sp of piece) {
        runs.push(
          (sp.text as string).length,
          sp.color ?? '',
          sp.weight ?? '',
          sp.style ?? '',
        );
      }
      const points = utf16ToCp(text, text.length);
      const guess = points * column;
      chunks.push({
        cp,
        u16,
        x,
        text,
        layout: null,
        spans: piece,
        advance: guess,
        runs,
      });
      cp += points;
      u16 += text.length;
      x += guess;
    }
    if (chunks.length === 0) {
      // an empty display is never chunked; kept here all the same so the
      // layout is never empty
      const layout = fonts.layout([{ text: '' }], base);
      chunks.push({
        cp: 0,
        u16: 0,
        x: 0,
        text: '',
        layout,
        spans: null,
        advance: layout.width,
        runs: [],
      });
    }
    return new ChunkedLayout(
      chunks,
      (piece) => this._pieceLayout(fonts, base, styleKey, piece),
      (width) => {
        if (width > this._widest) this._widest = width;
      },
    );
  }

  /** A long line's piece, laid out — or found, where the same text in the
   *  same colours was laid out before (`_chunkLayouts`). */
  private _pieceLayout(
    fonts: FontsLike,
    base: Record<string, unknown>,
    styleKey: string,
    piece: Array<Record<string, unknown>>,
  ): LayoutLike {
    const key =
      styleKey +
      '|' +
      piece
        .map(
          (sp) =>
            `${sp.color ?? ''},${sp.weight ?? ''},${sp.style ?? ''},${sp.text}`,
        )
        .join('\u0000');
    let layout = this._chunkLayouts.get(key);
    if (!layout) {
      if (this._chunkLayouts.size > 4096) this._chunkLayouts.clear();
      layout = fonts.layout(piece, base);
      this._chunkLayouts.set(key, layout);
    }
    return layout;
  }

  /** Caret x (device pixels from the text origin) for a position. */
  private _caretX(pos: Position): number {
    const entry = this._lineEntry(pos.line);
    if (!entry.layout) return 0;
    const disp = entry.map.toDisplay(pos.ch);
    if (entry.layout instanceof ChunkedLayout) {
      return entry.layout.caretXAt(disp);
    }
    return entry.layout.caretPosition(utf16ToCp(entry.display, disp)).x;
  }

  /** Window coordinates, device pixels → document position, and which row
   *  a wrap point it lands on is drawn at (see `_caretSide`). */
  private _hitAt(x: number, y: number): { pos: Position; side: -1 | 1 } {
    this._metrics();
    const content = this._contentRect();
    const textX = content.x + this._gutterWidth();
    const g = Math.max(
      0,
      Math.min(
        this._totalRows() - 1,
        Math.floor((y - content.y + this._scrollY) / this._lineH),
      ),
    );
    const line = this._lineAtRow(g);
    const hit = this._rowHit(
      line,
      g - this._firstRow(line),
      x - textX + this._scrollX,
    );
    return { pos: clampPos(this._lines, hit.pos), side: hit.side };
  }

  // --- rows ----------------------------------------------------------------
  //
  // With `lineWrapping` a line is one row or more, every row a line height
  // tall. Everything vertical goes through these: which row a line starts on
  // (`_firstRow`, and `_lineTop` in pixels), how many it takes
  // (`_lineRows`), which line a row is in (`_lineAtRow`), where a position
  // is drawn (`_visual`) and what is at a point of a row (`_rowHit`). With
  // wrapping off a line is one row, and each answers what the arithmetic
  // always did — `line * lineHeight`.
  //
  // The counts are guesses from each line's length until the line is laid
  // out and broken at the width (`_wrapOf`), which is what the paint does
  // for the lines in view, and what a scroll does for the lines it brings
  // into view before it decides where it stops. A line above the view that
  // turns out to take another number of rows than its guess moves the
  // offset with it (`_setLineRows`), so the view holds still while what is
  // above it is put right.

  private _wrapping(): boolean {
    return Boolean(this.props.lineWrapping);
  }

  /**
   * The rows each line takes, counted at the width the text area has now —
   * or null where lines do not wrap. A new width, face or tab size counts
   * every line again from its length, a few milliseconds for fifty thousand,
   * and keeps the line at the top of the view at the top, as far into it as
   * it was; a resize drag breaks no line it does not show.
   */
  private _index(): LineRows | null {
    if (!this._wrapping()) return null;
    const current = this._rows;
    // what the width is worked out from, compared before it is worked out:
    // the paint asks this a few times a row
    const seen = this._rowsSeen;
    const digits = String(this._lines.length).length;
    if (
      current &&
      current.length === this._lines.length &&
      seen[0] === this.style &&
      seen[1] === this.abs.width &&
      seen[2] === this.props.lineNumbers &&
      seen[3] === digits &&
      seen[4] === this.props.tabSize &&
      seen[5] === this._scale
    ) {
      return current;
    }
    const now = [
      this.style,
      this.abs.width,
      this.props.lineNumbers,
      digits,
      this.props.tabSize,
      this._scale,
    ];
    this._metrics();
    const content = this._contentRect();
    const width = Math.max(
      this._charW,
      content.width - this._gutterWidth() - WRAP_RESERVE * this._scale,
    );
    const key = `${width}|${this._metricsKey}|${this._tabSize()}`;
    if (
      current &&
      key === this._rowsKey &&
      current.length === this._lines.length
    ) {
      this._rowsSeen = now;
      return current;
    }
    const lineH = this._lineH;
    const top = this._topRow();
    const columns = width / (this._charW || 1);
    const counts = new Array<number>(this._lines.length);
    for (let i = 0; i < counts.length; i++) {
      counts[i] = guessRows(this._lines[i].length, columns);
    }
    const rows = current ?? new LineRows();
    rows.reset(counts);
    this._rows = rows;
    this._rowsKey = key;
    this._rowsSeen = now;
    this._rowsWidth = width;
    this._rowsLineH = lineH;
    this._rowsColumns = columns;
    this._rowsEpoch++;
    this._anchorShift = true;
    this._scrollX = 0;
    this._scrollRest.x = 0;
    if (top && content.width > this._gutterWidth()) this._toTopRow(top);
    return rows;
  }

  /**
   * What is at the top of the view: the line, the column its row there
   * starts at, and how far the view's top is from that row's — as
   * `firstVisibleLine` reads it, the row whose middle the top pixel row of
   * the view shows. What a new width or wrapping turned on or off keeps at
   * the top (`_toTopRow`). Null at the top of the text.
   */
  private _topRow(): { line: number; column: number; offset: number } | null {
    const lineH = this._lineH;
    if (!(lineH > 0) || this._scrollY <= 0 || this._lines.length === 0) {
      return null;
    }
    const rows = this._rows;
    // the line height the offset was reached at: rows counted at another
    // face are another height
    const then = rows && this._rowsLineH > 0 ? this._rowsLineH : lineH;
    const g = Math.floor((this._scrollY + 0.5) / then);
    const offset = (this._scrollY - g * then) * (lineH / then);
    if (!rows || rows.length !== this._lines.length) {
      const line = Math.min(this._lines.length - 1, g);
      return { line, column: 0, offset };
    }
    const line = rows.lineAt(g);
    const k = g - rows.rowOf(line);
    // where that row starts, where the line was broken at the old width
    const wrap = this._lineCache.get(line)?.wrap;
    const display = wrap && k < wrap.starts.length ? wrap.starts[k] : null;
    const entry = this._lineCache.get(line);
    const column =
      display != null && entry
        ? entry.map.toRaw(display)
        : Math.floor(
            (this._lines[line].length * k) / Math.max(1, rows.rowsOf(line)),
          );
    return { line, column, offset };
  }

  /** Put the row that holds `column` of `line` back at the top of the view,
   *  `offset` from it — on the device grid, but never so far either way
   *  that another row's middle is the view's top. */
  private _toTopRow(top: {
    line: number;
    column: number;
    offset: number;
  }): void {
    const lineH = this._lineHeight();
    const line = Math.min(top.line, this._lines.length - 1);
    const { row } = this._visual({ line, ch: top.column }, 1);
    const rowTop = (this._firstRow(line) + row) * lineH;
    let y = Math.round(rowTop + Math.min(top.offset, lineH - 1));
    y = Math.max(y, Math.ceil(rowTop - 0.5));
    y = Math.min(y, Math.ceil(rowTop + lineH - 0.5) - 1);
    this._scrollY = Math.max(0, Math.min(y, this._maxScrollY()));
    this._scrollRest.y = 0;
    this._anchorRest = 0;
  }

  /** A line's count of rows, which a line above the view moves the offset
   *  by — the lines on screen keep their place while one above them is
   *  found to be taller or shorter than it was counted. */
  private _setLineRows(line: number, rows: number): void {
    const index = this._rows;
    if (!index || index.rowsOf(line) === rows) return;
    const lineH = this._lineH;
    const topRow =
      lineH > 0 && this._scrollY > 0
        ? Math.floor((this._scrollY + 0.5) / lineH)
        : 0;
    const top = topRow > 0 ? index.lineAt(topRow) : 0;
    const delta = index.set(line, rows);
    if (delta === 0) return;
    this._rowsEpoch++;
    if (line < top) {
      // The row at the top moves down by `delta` rows. A row is not a
      // whole number of pixels, so the offset is rounded, and rounding
      // alone can leave a sliver of the row above over half a pixel —
      // which makes that row the top one. Held to the row instead.
      const exact = this._scrollY + this._anchorRest + delta * lineH;
      const row = topRow + delta;
      let y = Math.round(exact);
      y = Math.max(y, Math.ceil(row * lineH - 0.5));
      y = Math.min(y, Math.ceil((row + 1) * lineH - 0.5) - 1);
      this._scrollY = Math.max(0, y);
      this._anchorRest = this._scrollY > 0 ? exact - this._scrollY : 0;
      this._anchorShift = true;
    }
  }

  /**
   * A line's rows at the current width: broken from its layout the first
   * time anything asks (`rowEnd`), and its count in the index set to what
   * that found. A long line in pieces (`ChunkedLayout`) is broken only as
   * far as `throughRow` and `throughDisp` ask — the row with that index, the
   * row holding that display offset — since breaking it to its end lays out
   * every piece of it; the rest is counted from its length until something
   * asks. Null where lines do not wrap.
   */
  private _wrapOf(
    line: number,
    throughRow = Infinity,
    throughDisp = -1,
  ): LineWrap | null {
    const index = this._index();
    if (!index) return null;
    const entry = this._lineEntry(line);
    const width = this._rowsWidth;
    let wrap = entry.wrap;
    if (!wrap || wrap.width !== width) {
      wrap = entry.wrap = {
        width,
        starts: [0],
        done: entry.display.length === 0,
        layouts: [],
      };
    }
    const starts = wrap.starts;
    if (!wrap.done) {
      const display = entry.display;
      const lazy = entry.layout instanceof ChunkedLayout;
      const xAt = this._lineXAt(entry);
      while (
        !wrap.done &&
        (!lazy ||
          starts.length < throughRow + 2 ||
          starts[starts.length - 1] <= throughDisp)
      ) {
        const end = rowEnd(
          display,
          starts[starts.length - 1],
          width,
          xAt,
          this._charW,
        );
        if (end >= display.length) wrap.done = true;
        else starts.push(end);
      }
    }
    const rows = wrap.done
      ? starts.length
      : starts.length -
        1 +
        guessRows(
          entry.display.length - starts[starts.length - 1],
          this._rowsColumns,
        );
    this._setLineRows(line, rows);
    return wrap;
  }

  /** The caret's x at a display offset of a line laid out whole — what its
   *  rows are broken by. With no text engine, a column a code unit. */
  private _lineXAt(entry: LineCacheEntry): (u16: number) => number {
    const layout = entry.layout;
    const column = this._charW;
    if (!layout) return (u16) => u16 * column;
    if (layout instanceof ChunkedLayout) return (u16) => layout.caretXAt(u16);
    const display = entry.display;
    if (!/[\uD800-\uDFFF]/.test(display)) {
      return (u16) => layout.caretPosition(u16).x;
    }
    return (u16) => layout.caretPosition(utf16ToCp(display, u16)).x;
  }

  /** A row's display range: where it starts, and where the next one does or
   *  the line ends. */
  private _rowSpanOf(
    entry: LineCacheEntry,
    wrap: LineWrap,
    row: number,
  ): [number, number] {
    const starts = wrap.starts;
    return [
      starts[row],
      row + 1 < starts.length ? starts[row + 1] : entry.display.length,
    ];
  }

  /** Whether `row` is the last of its line's. */
  private _lastRow(wrap: LineWrap | null, row: number): boolean {
    return !wrap || (wrap.done && row >= wrap.starts.length - 1);
  }

  /** A row's own layout: the line's, where the line is one row; else cut
   *  from the line's runs and found again by what it holds
   *  (`_pieceLayout`). Null with no text engine. */
  private _rowLayout(
    entry: LineCacheEntry,
    wrap: LineWrap,
    row: number,
  ): LayoutLike | null {
    const layout = entry.layout;
    if (!layout) return null;
    if (
      wrap.done &&
      wrap.starts.length === 1 &&
      !(layout instanceof ChunkedLayout)
    ) {
      return layout;
    }
    const kept = wrap.layouts[row];
    if (kept) return kept;
    const fonts = this._fonts();
    if (!fonts || !entry.spans) return null;
    let at = entry.spanStarts;
    if (!at) {
      at = [];
      let n = 0;
      for (const span of entry.spans) {
        at.push(n);
        n += (span.text as string).length;
      }
      entry.spanStarts = at;
    }
    const [from, to] = this._rowSpanOf(entry, wrap, row);
    const made = this._pieceLayout(
      fonts,
      this._textStyle(),
      entry.styleKey,
      sliceSpans(entry.spans, at, from, to),
    );
    wrap.layouts[row] = made;
    return made;
  }

  /** Where display offset `disp` is across a row, from the row's start —
   *  clamped into the row. `wrap` null: the line is its one row. */
  private _xInRow(
    entry: LineCacheEntry,
    wrap: LineWrap | null,
    row: number,
    disp: number,
  ): number {
    if (!wrap) {
      const layout = entry.layout;
      if (!layout) return 0;
      if (layout instanceof ChunkedLayout) return layout.caretXAt(disp);
      return layout.caretPosition(utf16ToCp(entry.display, disp)).x;
    }
    const [from, to] = this._rowSpanOf(entry, wrap, row);
    const at = Math.max(from, Math.min(to, disp));
    const layout = this._rowLayout(entry, wrap, row);
    if (!layout) return (at - from) * this._charW;
    if (layout === entry.layout) {
      return layout.caretPosition(utf16ToCp(entry.display, at)).x;
    }
    return layout.caretPosition(
      utf16ToCp(entry.display.slice(from, to), at - from),
    ).x;
  }

  /** The display offset at `x` across a row, from the row's start. */
  private _indexInRow(
    entry: LineCacheEntry,
    wrap: LineWrap | null,
    row: number,
    x: number,
  ): number {
    if (!wrap) {
      const layout = entry.layout;
      if (!layout) return 0;
      if (layout instanceof ChunkedLayout) return layout.indexAtUtf16(x, 0);
      return cpToUtf16(entry.display, layout.indexAt(x, 0));
    }
    const [from, to] = this._rowSpanOf(entry, wrap, row);
    const layout = this._rowLayout(entry, wrap, row);
    if (!layout) {
      return Math.max(
        from,
        Math.min(to, from + Math.round(x / (this._charW || 1))),
      );
    }
    if (layout === entry.layout) {
      return cpToUtf16(entry.display, layout.indexAt(x, 0));
    }
    const text = entry.display.slice(from, to);
    return from + cpToUtf16(text, layout.indexAt(x, 0));
  }

  /** The row of line `line` the first row counts from: every row above it.
   *  Past the last line, a row a line further. */
  private _firstRow(line: number): number {
    const index = this._index();
    if (!index) return line;
    const n = index.length;
    if (line <= n) return index.rowOf(line);
    return index.total() + line - n;
  }

  /** Where line `line` starts down the text, device pixels. */
  private _lineTop(line: number): number {
    return this._firstRow(line) * this._lineHeight();
  }

  /** How many rows line `line` takes: what it was broken into, or a guess
   *  from its length until it is. */
  private _lineRows(line: number): number {
    const index = this._index();
    return index ? index.rowsOf(line) : 1;
  }

  /** Every row of the text. */
  private _totalRows(): number {
    const index = this._index();
    return index ? index.total() : this._lines.length;
  }

  /** The line row `g` is in. Past the last row, a line a row past the last
   *  line — where a line an edit took away was drawn. */
  private _lineAtRow(g: number): number {
    const index = this._index();
    if (!index) return g;
    const total = index.total();
    if (g < total) return index.lineAt(Math.max(0, g));
    return index.length + (g - total);
  }

  /** Where a position is drawn: which row of its line, and how far across
   *  it from the row's start. A position where a row breaks is drawn at the
   *  start of the next row, or with `side` -1 at the end of the one it
   *  ends. */
  private _visual(pos: Position, side: -1 | 1 = 1): { row: number; x: number } {
    if (!this._wrapping()) return { row: 0, x: this._caretX(pos) };
    const entry = this._lineEntry(pos.line);
    const disp = entry.map.toDisplay(pos.ch);
    const wrap = this._wrapOf(pos.line, 0, disp)!;
    let row = rowIndexOf(wrap.starts, disp);
    if (side < 0 && row > 0 && wrap.starts[row] === disp) row--;
    return { row, x: this._xInRow(entry, wrap, row, disp) };
  }

  /** The position at `x` across row `row` of line `line`; past the end of
   *  a row that breaks, the wrap point, drawn at the end of the row. */
  private _rowHit(
    line: number,
    row: number,
    x: number,
  ): { pos: Position; side: -1 | 1 } {
    const entry = this._lineEntry(line);
    if (!this._wrapping()) {
      if (!entry.layout) return { pos: { line, ch: 0 }, side: 1 };
      const disp = this._indexInRow(entry, null, 0, x);
      return { pos: { line, ch: entry.map.toRaw(disp) }, side: 1 };
    }
    const wrap = this._wrapOf(line, row)!;
    const r = Math.max(0, Math.min(row, wrap.starts.length - 1));
    const [, to] = this._rowSpanOf(entry, wrap, r);
    const disp = Math.min(to, this._indexInRow(entry, wrap, r, x));
    const side = !this._lastRow(wrap, r) && disp >= to ? -1 : 1;
    return { pos: { line, ch: entry.map.toRaw(disp) }, side };
  }

  /** Break into rows every line `[y0, y1)` of the text shows. */
  private _measureSpan(y0: number, y1: number): void {
    const index = this._index();
    const lineH = this._lineH;
    if (!index || !(lineH > 0)) return;
    const n = this._lines.length;
    for (
      let line = index.lineAt(Math.floor(Math.max(0, y0) / lineH));
      line < n;
      line++
    ) {
      const top = this._lineTop(line);
      if (top >= y1) break;
      this._wrapOf(line, Math.max(0, Math.floor((y1 - top) / lineH)));
    }
  }

  /** Break into rows the lines above the view that a scroll up by
   *  `distance` device pixels brings into it. Each that a guess had wrong
   *  moves the offset with it (`_setLineRows`), so what is on screen stays
   *  where it is and the scroll is still `distance`. */
  private _measureAbove(distance: number): void {
    const index = this._index();
    const lineH = this._lineH;
    if (!index || !(lineH > 0) || distance <= 0) return;
    for (
      let line = index.lineAt(Math.floor((this._scrollY + 0.5) / lineH)) - 1;
      line >= 0;
      line--
    ) {
      if (this._lineTop(line + 1) <= this._scrollY - distance) break;
      this._wrapOf(line);
    }
  }

  /**
   * Break into rows every line the view shows, as the paint and a press
   * read them, and keep the offset inside what that makes of the text. True
   * where that changed anything: a count a guess had wrong, or the offset.
   */
  private _settleView(): boolean {
    const index = this._index();
    const lineH = this._lineH;
    if (!index || !(lineH > 0)) return false;
    const view = this._contentRect().height;
    const epoch = this._rowsEpoch;
    const scrollY = this._scrollY;
    for (let pass = 0; pass < 4; pass++) {
      const before = this._rowsEpoch;
      this._measureSpan(this._scrollY, this._scrollY + view);
      const max = this._maxScrollY();
      if (this._scrollY > max) this._scrollY = max;
      else if (before === this._rowsEpoch) break;
    }
    return epoch !== this._rowsEpoch || scrollY !== this._scrollY;
  }

  /**
   * Home and End, and ⌘← and ⌘→ on a Mac: to the start or the end of the
   * row the caret is on, and from there, of its line — CodeMirror's
   * `moveByLineBoundary` under `lineWrapping`. Unwrapped, a line is its one
   * row, so this is the line's start or end. `smart`: Home's first stop on a
   * line is where its indentation ends, as it always was.
   */
  private _boundary(
    dir: -1 | 1,
    smart: boolean,
  ): { pos: Position; side: -1 | 1 } {
    const caret = this._caret;
    const line = caret.line;
    const text = this._lines[line];
    let pos: Position = { line, ch: dir > 0 ? text.length : 0 };
    let side: -1 | 1 = 1;
    if (this._wrapping()) {
      const { row } = this._visual(caret, this._caretSide);
      const entry = this._lineEntry(line);
      const wrap = this._wrapOf(line, row)!;
      const [from, to] = this._rowSpanOf(entry, wrap, row);
      if (dir > 0) {
        const end = entry.map.toRaw(to);
        if (
          !this._lastRow(wrap, row) &&
          !(caret.ch === end && this._caretSide < 0)
        ) {
          pos = { line, ch: end };
          side = -1;
        }
      } else {
        const start = entry.map.toRaw(from);
        if (row > 0 && caret.ch !== start) pos = { line, ch: start };
      }
    }
    if (dir < 0 && smart && pos.ch === 0) {
      const first = text.length - text.trimStart().length;
      if (first > 0 && caret.ch !== first) pos = { line, ch: first };
    }
    return { pos, side };
  }

  /** Font facts the completion popup sizes itself with — logical pixels,
   * because they become style lengths (`height`, `fontSize`) on its rows.
   * The face was shaped at the device size, so a 2x panel divides. */
  metrics(): {
    lineHeight: number;
    charWidth: number;
    family: string;
    size: number;
  } {
    this._metrics();
    const s = this._textStyle();
    const scale = this._scale;
    return {
      lineHeight: this._lineH / scale,
      charWidth: this._charW / scale,
      family: String(s.family),
      size: Number(s.size) / scale,
    };
  }

  /** Text width in this editor's font, in logical pixels. The built-in
   * completion popup no longer needs it — a `<popup anchor>` measures its
   * own rows — but an app laying out its own overlay against the text still
   * does, and an overlay is laid out in style lengths. */
  measureText(text: string): number {
    const fonts = this._fonts();
    const width = fonts
      ? fonts.layout(text, this._textStyle()).width
      : text.length * this._charW;
    return width / this._scale;
  }

  /** Caret geometry relative to this node's origin — node coordinates, in
   * logical pixels, which is exactly what a `<popup anchor={{at}}>` takes,
   * so the completion popup hands this straight through and nothing here
   * has to know where the editor sits on screen, or on what panel. */
  caretRect(): { x: number; y: number; height: number } {
    this._syncProps();
    this._metrics();
    const content = this._contentRect();
    const textX = content.x + this._gutterWidth() - this.abs.x;
    const { row, x } = this._visual(this._caret, this._caretSide);
    const g = this._firstRow(this._caret.line) + row;
    // everything above is device; the anchor is logical, so divide once
    const s = this._scale;
    return {
      x: (textX + this._caretDrawX(x) - this._scrollX) / s,
      y: (content.y - this.abs.y + g * this._lineH - this._scrollY) / s,
      height: this._lineH / s,
    };
  }

  // --- scrolling -----------------------------------------------------------

  // Both limits, and every offset a caret is revealed at, are whole device
  // pixels: a line is a measured height, and a shift that is not whole is
  // not a copy (`_blitScroll`).
  private _maxScrollY(): number {
    const content = this._contentRect();
    return Math.max(
      0,
      Math.ceil(this._totalRows() * this._lineHeight() - content.height),
    );
  }

  /** Where lines wrap there is nothing to the side: 0. */
  private _maxScrollX(): number {
    if (this._wrapping()) return 0;
    const content = this._contentRect();
    const textW = content.width - this._gutterWidth();
    return Math.max(
      0,
      Math.ceil(this._widest + CARET_MARGIN * this._scale - textW),
    );
  }

  /** The wheel, in the unit core hands every scroller: logical pixels, not
   * notches — a notch is 48 of them (react-x11's `WHEEL_NOTCH_PX`) and a
   * touchpad reports what it measured — so a notch moves the text as far
   * as it moves a `<box>` pane beside the editor. */
  handleWheel(ev: { deltaX: number; deltaY: number }): boolean {
    const dx = Number(ev.deltaX) || 0;
    const dy = Number(ev.deltaY) || 0;
    if (this.scrollBy(dx, dy)) return true;
    // A delta under a device pixel moves nothing yet (`_scrollRest`) and is
    // still the editor's while it has room that way: let through, it would
    // scroll whatever is behind the editor by the deltas it is adding up.
    return (
      (dx < 0 && this._scrollX > 0) ||
      (dx > 0 && this._scrollX < this._maxScrollX()) ||
      (dy < 0 && this._scrollY > 0) ||
      (dy > 0 && this._scrollY < this._maxScrollY())
    );
  }

  /** Logical pixels, like core's own `scrollBy`: application code writes
   * the unit it writes its styles in. Returns true when the offset moved
   * (the component consumes the wheel event exactly then, so an
   * unscrollable editor lets the page scroll). */
  scrollBy(dx: number, dy: number): boolean {
    const s = this._scale;
    return this._scrollByDevice(dx * s, dy * s);
  }

  /** How far the text is scrolled down, in logical pixels. */
  get scrollTop(): number {
    return this._scrollY / this._scale;
  }

  /** How far the text is scrolled across, in logical pixels. */
  get scrollLeft(): number {
    return this._scrollX / this._scale;
  }

  /** The line at the top of the view: the one its top row of device
   *  pixels shows the middle of. A line is a measured height, so a line
   *  scrolled to the top can sit a fraction of a pixel off the grid, and
   *  the sliver of its neighbour that leaves is no line in view. */
  get firstVisibleLine(): number {
    this._metrics();
    if (!(this._lineH > 0)) return 0;
    return Math.max(
      0,
      Math.min(
        this._lines.length - 1,
        this._lineAtRow(Math.floor((this._scrollY + 0.5) / this._lineH)),
      ),
    );
  }

  /**
   * Bring `line` to the top of the view, its middle, or — `'nearest'` —
   * only as far as shows the whole of it, the way the caret is revealed.
   * Lands on the device pixel nearest, clamped to the scroll range: a line
   * brought to the top is `firstVisibleLine` after. A wrapped line is all
   * its rows: a line taller than the view is brought to the top whatever
   * `align` says, where its start can be read.
   */
  scrollToLine(
    line: number,
    align: 'top' | 'center' | 'nearest' = 'top',
  ): boolean {
    this._syncProps();
    this._metrics();
    const lineH = this._lineH;
    if (!(lineH > 0)) return false;
    const n = Math.max(
      0,
      Math.min(this._lines.length - 1, Math.trunc(Number(line) || 0)),
    );
    const view = this._contentRect().height;
    const wrapping = this._wrapping();
    let y = 0;
    // A wrapped line is laid out and broken first, and then so is what the
    // view at the place found shows, which can move the line itself where
    // it is shown below lines a guess had counted wrong: the place is found
    // again from what that made, twice at most.
    for (let pass = 0; pass < (wrapping ? 3 : 1); pass++) {
      if (wrapping) this._wrapOf(n, Math.ceil(view / lineH));
      const top = this._lineTop(n);
      const height = this._lineRows(n) * lineH;
      if (align === 'center') {
        y = Math.round(height > view ? top : top - (view - height) / 2);
      } else if (align === 'nearest') {
        if (top < this._scrollY) y = Math.floor(top);
        else if (top + height > this._scrollY + view) {
          y = height > view ? Math.floor(top) : Math.ceil(top + height - view);
        } else return false;
      } else y = Math.round(top);
      if (!wrapping) break;
      const epoch = this._rowsEpoch;
      this._measureSpan(y, y + view);
      if (epoch === this._rowsEpoch) break;
    }
    this._scrollRest.y = 0;
    return this._scrollToDevice(
      this._scrollX,
      Math.max(0, Math.min(y, this._maxScrollY())),
    );
  }

  /** See `CodeEditorHandle.lineTop`. A pure read: a line where lines wrap
   *  that nobody has laid out is the rows its length says it will be, as
   *  `scrollHeight` and the scroll bar count it, until it is laid out. */
  lineTop(line: number): number {
    this._syncProps();
    this._metrics();
    const n = this._lines.length;
    const at = Math.max(0, Math.min(n, Number(line) || 0));
    const whole = Math.floor(at);
    const rows =
      whole < n
        ? this._firstRow(whole) + (at - whole) * this._lineRows(whole)
        : this._totalRows();
    return (rows * this._lineH) / this._scale;
  }

  /** See `CodeEditorHandle.lineAt`. */
  lineAt(y: number): number {
    this._syncProps();
    this._metrics();
    const lineH = this._lineH;
    if (!(lineH > 0)) return 0;
    const total = this._totalRows();
    const g = Math.max(
      0,
      Math.min(total, ((Number(y) || 0) * this._scale) / lineH),
    );
    if (g >= total) return this._lines.length;
    const line = this._lineAtRow(Math.floor(g));
    return line + (g - this._firstRow(line)) / this._lineRows(line);
  }

  /** Every row of the text, logical pixels — what the scroll range is the
   *  text area's height short of. */
  get scrollHeight(): number {
    this._syncProps();
    return (this._totalRows() * this._lineHeight()) / this._scale;
  }

  /** The text area's height, logical pixels: what `scrollTop` shows of
   *  `scrollHeight`. */
  get viewportHeight(): number {
    return this._contentRect().height / this._scale;
  }

  private _scrollByDevice(dx: number, dy: number): boolean {
    // Whole device pixels: the fraction a delta leaves is carried, where no
    // edge stopped the offset, into the next relative scroll.
    const rest = this._scrollRest;
    if (dy !== 0 && this._wrapping()) {
      // what the scroll brings into view, broken into rows before it is
      // decided where the scroll stops — the lines above first, which keep
      // what is on screen where it is (`_measureAbove`)
      const d = rest.y + dy;
      if (d < 0) this._measureAbove(-d);
      const y0 = Math.max(0, this._scrollY + d);
      this._measureSpan(y0, y0 + this._contentRect().height);
    }
    const maxX = this._maxScrollX();
    const maxY = this._maxScrollY();
    const wantX = Math.max(0, Math.min(this._scrollX + rest.x + dx, maxX));
    const wantY = Math.max(0, Math.min(this._scrollY + rest.y + dy, maxY));
    const nx = Math.round(wantX);
    const ny = Math.round(wantY);
    if (dx !== 0) rest.x = wantX - nx;
    if (dy !== 0) rest.y = wantY - ny;
    return this._scrollToDevice(nx, ny);
  }

  /** Move the offsets to `x`, `y` — whole device pixels, in range — with
   *  the copy or repaint that takes, and report it. */
  private _scrollToDevice(x: number, y: number): boolean {
    if (x === this._scrollX && y === this._scrollY) return false;
    const shiftX = this._scrollX - x;
    const shiftY = this._scrollY - y;
    this._scrollX = x;
    this._scrollY = y;
    if (!this._blitScroll(shiftX, shiftY)) {
      this.root?.invalidate(false, this.abs, 'scroll');
    }
    this._noteScroll();
    return true;
  }

  /** `onScroll`, where the offsets moved since it last reported them. */
  private _noteScroll(): void {
    const at = this._scrollReported;
    if (at.x === this._scrollX && at.y === this._scrollY) return;
    at.x = this._scrollX;
    at.y = this._scrollY;
    const handler = this.props.onScroll as
      ((ev: CodeEditorScrollEvent) => void) | undefined;
    if (typeof handler !== 'function') return;
    const userInput = this._userInput;
    this._userInput = 0;
    try {
      handler(this._scrollEvent());
    } finally {
      this._userInput = userInput;
    }
  }

  /** `onScroll`'s payload, logical like core's: the content is the text
   *  area plus its scroll range, so `scrollY` runs from 0 to
   *  `contentHeight - viewportHeight`. */
  private _scrollEvent(): CodeEditorScrollEvent {
    const s = this._scale;
    const content = this._contentRect();
    const textW = Math.max(0, content.width - this._gutterWidth());
    return {
      type: 'scroll',
      scrollX: this._scrollX / s,
      scrollY: this._scrollY / s,
      contentWidth: (textW + this._maxScrollX()) / s,
      contentHeight: (content.height + this._maxScrollY()) / s,
      viewportWidth: textW / s,
      viewportHeight: content.height / s,
      firstVisibleLine: this.firstVisibleLine,
      target: this,
    };
  }

  /**
   * Where the scroll thumbs are drawn (`paint` draws a 3px bar in each): a
   * column 4px wide at the padding box's right edge, as tall as the text,
   * and a row as tall at its bottom edge, as wide as the text. That is where
   * a scroll bar is in CSS, between the border and the padding, so the
   * padding is room between the text and its thumbs. Drawn at the content
   * box's edge, the thumbs had all of it on their far side, a padding's
   * width in from the editor's edge. With no padding the two are one place.
   * Device pixels.
   */
  private _thumbStrips(): { down: Rect; across: Rect } {
    const st = this.style as Record<string, unknown>;
    const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
    const border = num(st.borderWidth);
    const bar = 4 * this._scale;
    const box = this._contentRect();
    const { x, y, width, height } = this.abs;
    const right = x + width - num(st.borderRightWidth ?? border);
    const bottom = y + height - num(st.borderBottomWidth ?? border);
    return {
      down: { x: right - bar, y: box.y, width: bar, height: box.height },
      across: { x: box.x, y: bottom - bar, width: box.width, height: bar },
    };
  }

  /**
   * The rect a scroll of the view shifts (core's `scrollContents`): the
   * content box less what of it the scroll thumbs' strips cover, which stay
   * put while the text moves under them — none where the padding holds them
   * — and sideways, less the gutter as well, which stays put while the text
   * moves beside it.
   */
  private _scrollRegion(sideways: boolean): Rect {
    const box = this._contentRect();
    const { down, across } = this._thumbStrips();
    const right = Math.max(0, box.x + box.width - down.x);
    const under =
      this._maxScrollX() > 0 ? Math.max(0, box.y + box.height - across.y) : 0;
    const gutter = sideways ? this._gutterWidth() : 0;
    return {
      x: box.x + gutter,
      y: box.y,
      width: box.width - gutter - right,
      height: box.height - under,
    };
  }

  /**
   * A scroll along one axis as a blit: inside `_scrollRegion` the new frame
   * is the old one shifted. The thumbs' strips are carved out of the region
   * and claimed beside it, edge to edge, which leaves the frame a blit; the
   * band the shift exposes is all `paint` draws (`paintDamage()`).
   * `pinned` are rows that change as well as move — an edit's, the
   * caret's, when revealing it scrolled — which the frame repaints after
   * the copy instead of refusing it, so the caller claims inside them.
   *
   * False where the promise would not hold: both ways at once, since the
   * gutter moves with the text down and not across; off the device grid,
   * where a shift is not a copy; and under a background image, which does
   * not translate. Core checks the rest — the border ring, a rounded
   * corner, anything drawn over the box — and repaints the region itself
   * when one of them fails.
   */
  private _blitScroll(
    shiftX: number,
    shiftY: number,
    pinned: Rect[] | null = null,
  ): boolean {
    if ((shiftX !== 0) === (shiftY !== 0)) return false;
    if (!Number.isInteger(shiftX) || !Number.isInteger(shiftY)) return false;
    // what is on screen is a fraction of a pixel from where this offset puts
    // it (`_anchorShift`): a copy would keep it there
    if (this._anchorShift) return false;
    if ((this.style as Record<string, unknown>).backgroundImage) return false;
    const box = this._contentRect();
    const { down, across } = this._thumbStrips();
    const rect = this._scrollRegion(shiftX !== 0);
    const whole = [rect.x, rect.y, rect.width, rect.height, down.x, across.y];
    if (!whole.every(Number.isInteger)) return false;
    if (rect.width <= 0 || rect.height <= 0) return false;
    if (Math.abs(shiftX) >= rect.width || Math.abs(shiftY) >= rect.height) {
      return false;
    }
    this.scrollContents(rect, shiftX, shiftY, null, pinned);
    // the thumbs moved, in strips the copy leaves out; the two claims meet
    // and do not overlap, which core would take as the box around both
    this.invalidate(false, down, 'scroll');
    const top =
      this._maxScrollX() > 0
        ? Math.min(rect.y + rect.height, across.y)
        : rect.y + rect.height;
    const end =
      this._maxScrollX() > 0 ? across.y + across.height : box.y + box.height;
    if (end > top) {
      this.invalidate(
        false,
        {
          x: box.x,
          y: top,
          width: Math.min(box.x + box.width, down.x) - box.x,
          height: end - top,
        },
        'scroll',
      );
    }
    return true;
  }

  private _ensureCaretVisible(): void {
    this._metrics();
    const content = this._contentRect();
    const fromX = this._scrollX;
    const fromY = this._scrollY;
    const wrapping = this._wrapping();
    const reveal = (): void => {
      // the caret's row: its line's, where lines do not wrap
      const { row, x } = this._visual(this._caret, this._caretSide);
      const rowTop = (this._firstRow(this._caret.line) + row) * this._lineH;
      if (rowTop < this._scrollY) this._scrollY = Math.floor(rowTop);
      const rowBottom = rowTop + this._lineH;
      if (rowBottom > this._scrollY + content.height) {
        this._scrollY = Math.ceil(rowBottom - content.height);
      }
      if (!wrapping) {
        const textW = content.width - this._gutterWidth();
        const margin = CARET_MARGIN * this._scale;
        if (x < this._scrollX + margin) {
          this._scrollX = Math.max(0, Math.floor(x - margin));
        }
        if (x > this._scrollX + textW - margin) {
          this._scrollX = Math.ceil(x - textW + margin);
        }
      } else this._scrollX = 0;
      this._scrollY = Math.max(0, Math.min(this._scrollY, this._maxScrollY()));
      this._scrollX = Math.max(0, this._scrollX);
    };
    reveal();
    // the lines the view now shows above the caret, broken into rows, can
    // move its row down: revealed again from what they make
    for (let pass = 0; wrapping && pass < 3; pass++) {
      const epoch = this._rowsEpoch;
      this._measureSpan(this._scrollY, this._scrollY + content.height);
      if (epoch === this._rowsEpoch) break;
      reveal();
    }
    if (this._scrollX !== fromX) this._scrollRest.x = 0;
    if (this._scrollY !== fromY) this._scrollRest.y = 0;
  }

  /** Where the caret is drawn across: at its x, but where it ends a wrapped
   *  row behind the spaces that hang off it, at the text area's edge. */
  private _caretDrawX(x: number): number {
    return this._wrapping() ? Math.min(x, this._rowsWidth) : x;
  }

  // --- events out ----------------------------------------------------------

  private _makeEvent(type: CodeEditorEvent['type']): CodeEditorEvent {
    const self = this;
    const ev: CodeEditorEvent = {
      type,
      value: this.value,
      name: this.name,
      selection: this.selection,
      target: self,
      currentTarget: self,
      nativeEvent: this._keyNative ?? null,
      defaultPrevented: false,
      preventDefault() {
        ev.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    return ev;
  }

  /** `value` is a thunk where joining the text is the caller's cost: the
   *  text is joined for a handler that is there to read it, and only then. */
  private _fire(
    prop: 'onChange' | 'onSubmit' | 'onSelectionChange',
    value: string | (() => string),
  ): void {
    const handler = this.props[prop] as
      ((ev: CodeEditorEvent) => void) | undefined;
    if (!handler) return;
    const previous = this._pendingValue;
    const userInput = this._userInput;
    this._pendingValue = typeof value === 'function' ? value() : value;
    // what the handler does through the handle is the app's, not the user's
    this._userInput = 0;
    try {
      handler(
        this._makeEvent(
          prop === 'onSubmit'
            ? 'submit'
            : prop === 'onSelectionChange'
              ? 'selectionchange'
              : 'change',
        ),
      );
    } finally {
      this._pendingValue = previous;
      this._userInput = userInput;
    }
  }

  private _repaint(): void {
    this._caretOn = true;
    this.root?.invalidate(false, this.abs, 'text');
  }

  /** What an edit or a caret move can change on screen, read before it. */
  private _viewBefore(): ViewBefore {
    const selection = this._hasSelection() ? this._selectionRange() : null;
    const brackets =
      this._focused && this.props.matchBrackets !== false
        ? this._findBracketMatch()
        : null;
    return {
      caretLine: this._caret.line,
      selection: selection && [selection[0].line, selection[1].line],
      brackets: brackets && [brackets[0].line, brackets[1].line],
      scrollX: this._scrollX,
      scrollY: this._scrollY,
      gutter: this._gutterWidth(),
      empty: this._lines.length === 1 && this._lines[0].length === 0,
      maxX: this._maxScrollX(),
      maxY: this._maxScrollY(),
    };
  }

  /**
   * Rows (inclusive ranges, any order) as the device-pixel bands they are
   * drawn in, `[top, bottom)`, merged where they touch and cut to the
   * content box. Glyphs ink a little past their row — a descender's
   * anti-aliasing below it, an accent above — into pixels the next row's
   * claim covers and this row's does not: a line edited left its old
   * descenders in the row under it. So a band reaches that far into its
   * neighbours, which the paint draws for it (`paint` culls a row either
   * side).
   */
  private _rowBands(rows: Array<[number, number]>): Array<[number, number]> {
    const content = this._contentRect();
    const spill = 2 * this._scale;
    const bands: Array<[number, number]> = [];
    // a line's rows, all of them, where lines wrap
    const band = (from: number, to: number): void => {
      const top = Math.max(
        content.y,
        Math.floor(content.y + this._lineTop(from) - this._scrollY - spill),
      );
      const bottom = Math.min(
        content.y + content.height,
        Math.ceil(content.y + this._lineTop(to + 1) - this._scrollY + spill),
      );
      if (bottom > top) bands.push([top, bottom]);
    };
    const sorted = rows.slice().sort((a, b) => a[0] - b[0]);
    let open: [number, number] | null = null;
    for (const [a, b] of sorted) {
      if (open && a <= open[1] + 1) open[1] = Math.max(open[1], b);
      else {
        if (open) band(open[0], open[1]);
        open = [a, b];
      }
    }
    if (open) band(open[0], open[1]);
    return bands;
  }

  /** Claim the rows the squiggles of both lists are on: a linter's answer
   *  arriving is a few rows, not the editor, and the layouts stay. */
  private _repaintDiagnostics(
    before: readonly Diagnostic[],
    after: readonly Diagnostic[],
  ): void {
    const content = this._contentRect();
    const lineH = this._lineH;
    if (!this.root || content.width <= 0 || !(lineH > 0)) return;
    const first = this._lineAtRow(Math.floor(this._scrollY / lineH));
    const bottom = this._lineAtRow(
      Math.ceil((this._scrollY + content.height) / lineH),
    );
    const rows: Array<[number, number]> = [];
    const last = this._lines.length - 1;
    for (const d of [...before, ...after]) {
      // where the paint puts it: clamped to the text
      const a = Math.max(
        first,
        Math.min(last, Math.min(d.from.line, d.to.line)),
      );
      const b = Math.min(
        bottom,
        Math.min(last, Math.max(d.from.line, d.to.line)),
      );
      if (a <= b) rows.push([a, b]);
    }
    for (const [top, end] of this._rowBands(rows)) {
      this.invalidate(
        false,
        { x: content.x, y: top, width: content.width, height: end - top },
        'text',
      );
    }
  }

  /**
   * Claim what a change since `before` moved: the rows it touched rather
   * than the editor, so a keystroke paints its line, not the forty in view.
   *
   * A row is the caret's, the active line's and its gutter number's, before
   * and after; every row of the selection and the bracket pair, before and
   * after; the rows an edit replaced, and every row below them when it
   * added or took lines away; and a row below the edit whose tokens it
   * moved — an opened comment or string recolours what follows (the test
   * `_lineEntry` makes: the line's tokens are no longer the ones it was laid
   * out with). A thumb's strip goes with a change to what sizes it — the
   * line count, the widest line — and of the right one, only what no row
   * already repaints: a strip that overlapped a row would reach core as the
   * box around both, which is the editor again. A scroll to the caret along
   * one axis is a blit (`_blitScroll`) with those rows pinned — repainted
   * after the copy, where they now are. Whatever else moves the whole view
   * — a scroll both ways, a gutter that grew a digit, the placeholder — is
   * the editor.
   */
  private _repaintSince(
    before: ViewBefore,
    edit: {
      fromLine: number;
      removed: number;
      inserted: number;
      rowsBefore?: number;
    } | null,
  ): void {
    this._caretOn = true;
    const root = this.root;
    if (!root) return;
    const content = this._contentRect();
    const lineH = this._lineH;
    const empty = this._lines.length === 1 && this._lines[0].length === 0;
    // how far the pixels move: the other way from the offsets
    const shiftX = before.scrollX - this._scrollX;
    const shiftY = before.scrollY - this._scrollY;
    if (
      content.width <= 0 ||
      content.height <= 0 ||
      !(lineH > 0) ||
      before.gutter !== this._gutterWidth() ||
      (before.empty !== empty && this.props.placeholder != null)
    ) {
      this._repaint();
      return;
    }
    // Lines in view, text or not: a row past the last line is still where a
    // line was drawn before an edit took it away. Where lines wrap, the
    // edited lines in view are broken into rows first — what is below them
    // moves where their count of rows did — and the lines in view found
    // again after.
    const inView = (): [number, number, number] => {
      const top = Math.max(
        0,
        this._lineAtRow(Math.floor(this._scrollY / lineH)),
      );
      const end = this._lineAtRow(
        Math.ceil((this._scrollY + content.height) / lineH),
      );
      return [top, end, Math.min(this._lines.length - 1, end)];
    };
    let [first, bottom, last] = inView();
    const index = this._index();
    let rowsMoved = false;
    if (edit && index) {
      const to = Math.min(last, edit.fromLine + edit.inserted - 1);
      for (let i = Math.max(first, edit.fromLine); i <= to; i++) {
        this._wrapOf(i, Math.ceil(content.height / lineH));
      }
      rowsMoved =
        edit.rowsBefore !== undefined &&
        index.rowOf(edit.fromLine + edit.inserted) -
          index.rowOf(edit.fromLine) !==
          edit.rowsBefore;
      [first, bottom, last] = inView();
    }
    // rows as inclusive ranges, merged below
    const rows: Array<[number, number]> = [];
    const add = (from: number, to: number): void => {
      const a = Math.max(first, Math.min(from, to));
      const b = Math.min(bottom, Math.max(from, to));
      if (a <= b) rows.push([a, b]);
    };
    add(before.caretLine, before.caretLine);
    add(this._caret.line, this._caret.line);
    if (before.selection) add(before.selection[0], before.selection[1]);
    if (this._hasSelection()) {
      const [a, b] = this._selectionRange();
      add(a.line, b.line);
    }
    if (before.brackets) {
      add(before.brackets[0], before.brackets[0]);
      add(before.brackets[1], before.brackets[1]);
    }
    if (this._focused && this.props.matchBrackets !== false) {
      const now = this._findBracketMatch();
      if (now) {
        add(now[0].line, now[0].line);
        add(now[1].line, now[1].line);
      }
    }
    if (edit) {
      // laid out now rather than in the paint, so the widest line — what
      // the horizontal thumb is sized by — is known before it is claimed
      const to = Math.min(last, edit.fromLine + edit.inserted - 1);
      for (let i = Math.max(first, edit.fromLine); i <= to; i++) {
        this._lineEntry(i);
      }
      if (edit.inserted !== edit.removed || rowsMoved) {
        add(edit.fromLine, bottom);
      } else {
        add(edit.fromLine, edit.fromLine + edit.inserted - 1);
        // the rows after it that its tokens re-coloured
        const tok = this._tokenizer();
        for (
          let i = Math.max(first, edit.fromLine + edit.inserted);
          tok && i <= last;
          i++
        ) {
          const cached = this._lineCache.get(i);
          if (
            !cached ||
            cached.raw !== this._lines[i] ||
            cached.tokens !== (tok.lineTokens(i) ?? NO_TOKENS)
          ) {
            add(i, i);
          }
        }
      }
    }
    const bands = this._rowBands(rows);
    if (shiftX !== 0 || shiftY !== 0) {
      // the rows inside the region are pinned: core repaints them after the
      // copy, changed or not, so what is left to claim is what of them lies
      // beside it — the gutter, sideways; the thumbs' strips go with the blit
      const region = this._scrollRegion(shiftX !== 0);
      const pinned = bands.map(([top, bottom]) => ({
        x: region.x,
        y: top,
        width: region.width,
        height: bottom - top,
      }));
      if (!this._blitScroll(shiftX, shiftY, pinned)) {
        this._repaint();
        return;
      }
      if (region.x > content.x) {
        // stopping where the region does: past it is the horizontal
        // thumb's strip, claimed whole — and two claims that overlap reach
        // core as the box around both, which here would take in the region
        // and refuse the blit
        const end = region.y + region.height;
        for (const [top, bottom] of bands) {
          if (Math.min(bottom, end) <= top) continue;
          this.invalidate(
            false,
            {
              x: content.x,
              y: top,
              width: region.x - content.x,
              height: Math.min(bottom, end) - top,
            },
            'text',
          );
        }
      }
      return;
    }
    for (const [top, bottom] of bands) {
      this.invalidate(
        false,
        { x: content.x, y: top, width: content.width, height: bottom - top },
        'text',
      );
    }
    const { down, across } = this._thumbStrips();
    const maxY = this._maxScrollY();
    if (maxY !== before.maxY && (maxY > 0 || before.maxY > 0)) {
      if (down.x >= content.x + content.width) {
        // in the padding, beside every row: claimed whole
        this.invalidate(false, down, 'text');
      } else {
        // over the text: the rows between the bands, in the thumb's column
        let y = content.y;
        for (const [top, bottom] of [
          ...bands,
          [content.y + content.height, content.y + content.height],
        ]) {
          if (top > y) {
            this.invalidate(
              false,
              { x: down.x, y, width: down.width, height: top - y },
              'text',
            );
          }
          y = Math.max(y, bottom);
        }
      }
    }
    const maxX = this._maxScrollX();
    if (maxX !== before.maxX && (maxX > 0 || before.maxX > 0)) {
      this.invalidate(false, across, 'text');
    }
  }

  // --- history -------------------------------------------------------------

  /**
   * Record a change about to be made — `removed` lines at `from` becoming
   * `lines` — and the selection it will leave. Called before the lines
   * change, because merging needs the text the step before it left.
   *
   * `run` names a coalescable kind of edit: a change of the same run as
   * the last one, on lines that one touched or beside them, joins its step
   * rather than starting one — a word typed is one undo.
   */
  private _record(
    from: number,
    removed: number,
    lines: readonly string[],
    run: string | null,
    caret: Position,
    anchor: Position,
  ): void {
    const top = this._history[this._historyIndex - 1];
    const text = this._lines;
    if (
      top &&
      run !== null &&
      run === this._undoRun &&
      this._historyIndex === this._history.length &&
      from <= top.from + top.after.length &&
      from + removed >= top.from
    ) {
      // One step from the text before `top` to the text after this: the
      // union of the two ranges, in the text between them, read on either
      // side of what each changed.
      const lo = Math.min(top.from, from);
      const hi = Math.max(top.from + top.after.length, from + removed);
      top.before = [
        ...text.slice(lo, top.from),
        ...top.before,
        ...text.slice(top.from + top.after.length, hi),
      ];
      top.after = [
        ...text.slice(lo, from),
        ...lines,
        ...text.slice(from + removed, hi),
      ];
      top.from = lo;
      top.caret = caret;
      top.anchor = anchor;
      return;
    }
    this._history.length = this._historyIndex;
    this._history.push({
      from,
      before: text.slice(from, from + removed),
      after: lines,
      caretBefore: this._caret,
      anchorBefore: this._anchor,
      caret,
      anchor,
    });
    if (this._history.length > UNDO_LIMIT) {
      this._history.splice(0, this._history.length - UNDO_LIMIT);
    }
    this._historyIndex = this._history.length;
  }

  breakUndoRun(): void {
    this._undoRun = null;
  }

  get canUndo(): boolean {
    return this._historyIndex > 0;
  }

  get diagnostics(): readonly Diagnostic[] {
    return this._currentDiagnostics();
  }

  private _currentDiagnostics(): Diagnostic[] {
    const prop = (this.props as unknown as CodeEditorProps).diagnostics;
    if (prop !== this._diagnosticsFrom) {
      // A render hands the same answer over as a new array — a list mapped
      // from the linter's result inline — and that is not a new answer: the
      // squiggles stay where the edits since the last one moved them,
      // rather than going back to where the old text had them.
      if (!sameDiagnostics(prop, this._diagnosticsFrom)) {
        this._diagnostics = prop ? prop.slice() : [];
      }
      this._diagnosticsFrom = prop;
    }
    return this._diagnostics;
  }

  /**
   * Move the diagnostics through `removed` lines at `from` becoming `lines`,
   * before the text changes. A squiggle is where a linter looked, and the
   * linter is asked again only once the text settles: meanwhile, typing a
   * line above one left it under the line that had been there. The change
   * is narrowed to the characters it really touched — the text the old and
   * new lines share at either end — and a position in that text keeps its
   * character. One inside the change goes to its edge: a diagnostic's start
   * to the far side of what was inserted there, so typing before a flagged
   * word moves the flag along with it, and its end to the near side, so
   * typing after the word does not stretch the flag over the new text. A
   * diagnostic whose whole range the edit took away goes with it; one that
   * points at a place rather than a range stays.
   */
  private _mapDiagnostics(
    from: number,
    removed: number,
    lines: readonly string[],
  ): void {
    const list = this._currentDiagnostics();
    if (list.length === 0) return;
    const before = this._lines.slice(from, from + removed).join('\n');
    const after = lines.join('\n');
    let head = 0;
    const most = Math.min(before.length, after.length);
    while (head < most && before.charCodeAt(head) === after.charCodeAt(head)) {
      head++;
    }
    let tail = 0;
    while (
      tail < most - head &&
      before.charCodeAt(before.length - 1 - tail) ===
        after.charCodeAt(after.length - 1 - tail)
    ) {
      tail++;
    }
    const shift = lines.length - removed;
    const grow = after.length - before.length;
    // where each old line starts inside `before`
    const starts: number[] = [];
    for (let i = 0, at = 0; i < removed; i++) {
      starts.push(at);
      at += this._lines[from + i].length + 1;
    }
    const move = (p: Position, far: boolean): Position => {
      if (p.line < from) return p;
      if (p.line >= from + removed) return { line: p.line + shift, ch: p.ch };
      const text = this._lines[p.line];
      const o = starts[p.line - from] + Math.min(p.ch, text.length);
      let n: number;
      if (o < head) n = o;
      else if (o > before.length - tail) n = o + grow;
      else n = far ? after.length - tail : head;
      // back to a line and column of the new lines
      let line = 0;
      let at = 0;
      while (line < lines.length - 1 && n > at + lines[line].length) {
        at += lines[line].length + 1;
        line++;
      }
      return { line: from + line, ch: n - at };
    };
    const kept: Diagnostic[] = [];
    for (const d of list) {
      const a = minPos(d.from, d.to);
      const b = maxPos(d.from, d.to);
      const point = posEqual(a, b);
      const start = move(a, !point);
      const end = move(b, false);
      if (comparePos(end, start) < 0 || (!point && posEqual(start, end))) {
        if (!point) continue; // what it pointed at is gone
      }
      kept.push({
        ...d,
        from: start,
        to: comparePos(end, start) < 0 ? start : end,
      });
    }
    this._diagnostics = kept;
  }

  get canRedo(): boolean {
    return this._historyIndex < this._history.length;
  }

  undo(): void {
    this._syncProps();
    if (!this.canUndo) return;
    // the selection the change found, so an undo lands where the change
    // was made — not where the one before it left the caret, which for the
    // first change of a session was the top of the file
    const step = this._history[--this._historyIndex];
    this._applyStep(step.from, step.after.length, step.before, {
      caret: step.caretBefore,
      anchor: step.anchorBefore,
    });
  }

  redo(): void {
    this._syncProps();
    if (!this.canRedo) return;
    const step = this._history[this._historyIndex++];
    this._applyStep(step.from, step.before.length, step.after, step);
  }

  private _applyStep(
    from: number,
    removed: number,
    lines: readonly string[],
    selection: { caret: Position; anchor: Position },
  ): void {
    const view = this._viewBefore();
    this._undoRun = null;
    this._goalX = null;
    this._caretSide = 1;
    this._replaceLines(from, removed, lines);
    this._caret = clampPos(this._lines, selection.caret);
    this._anchor = clampPos(this._lines, selection.anchor);
    this._afterEdit(view);
  }

  // --- editing core --------------------------------------------------------

  private _selectionRange(): [Position, Position] {
    return [
      minPos(this._anchor, this._caret),
      maxPos(this._anchor, this._caret),
    ];
  }

  private _hasSelection(): boolean {
    return !posEqual(this._anchor, this._caret);
  }

  override selectedText(): string {
    this._syncProps();
    const [a, b] = this._selectionRange();
    if (posEqual(a, b)) return '';
    if (a.line === b.line) return this._lines[a.line].slice(a.ch, b.ch);
    const parts = [this._lines[a.line].slice(a.ch)];
    for (let i = a.line + 1; i < b.line; i++) parts.push(this._lines[i]);
    parts.push(this._lines[b.line].slice(0, b.ch));
    return parts.join('\n');
  }

  /**
   * The one place text changes. Replaces `[from, to)` with `text`, moves the
   * caret to the end of the insertion, fires `onChange`, and manages undo —
   * `run` names a coalescable edit kind (`'type'`, `'delete-back'`,
   * `'delete-forward'`); anything else is its own undo step.
   */
  replaceRange(
    from: Position,
    to: Position,
    text: string,
    run: string | null = null,
  ): void {
    this._syncProps();
    if (this.props.readOnly) return;
    const view = this._viewBefore();
    const a = clampPos(this._lines, minPos(from, to));
    const b = clampPos(this._lines, maxPos(from, to));
    const insert = String(text).replace(/\r\n?/g, '\n');
    const before = this._lines[a.line].slice(0, a.ch);
    const after = this._lines[b.line].slice(b.ch);
    const inserted = insert.split('\n');
    inserted[0] = before + inserted[0];
    const caretCh = inserted[inserted.length - 1].length;
    inserted[inserted.length - 1] += after;
    const caret = { line: a.line + inserted.length - 1, ch: caretCh };
    this._edit(a.line, b.line - a.line + 1, inserted, run, caret, { ...caret });
    this._caret = caret;
    this._anchor = { ...caret };
    this._goalX = null;
    this._caretSide = 1;
    this._afterEdit(view);
  }

  /**
   * The one way the lines change: `removed` lines at `from` become `lines`,
   * recorded for undo under `run` with the selection the change leaves.
   * Narrowed first to the lines it really changes — a replacement that
   * leaves lines at either end as they were, a select-all and paste of the
   * same file or a formatter's output, touches only the ones between — and
   * a change that changes nothing is not one.
   */
  private _edit(
    from: number,
    removed: number,
    lines: readonly string[],
    run: string | null,
    caret: Position,
    anchor: Position,
  ): void {
    const text = this._lines;
    let head = 0;
    while (
      head < removed &&
      head < lines.length &&
      text[from + head] === lines[head]
    ) {
      head++;
    }
    let tail = 0;
    while (
      tail < removed - head &&
      tail < lines.length - head &&
      text[from + removed - 1 - tail] === lines[lines.length - 1 - tail]
    ) {
      tail++;
    }
    const gone = removed - head - tail;
    const added = lines.slice(head, lines.length - tail);
    if (gone > 0 || added.length > 0) {
      this._record(from + head, gone, added, run, caret, anchor);
      this._replaceLines(from + head, gone, added);
    }
    this._undoRun = run;
  }

  /**
   * `removed` lines at `from` become `lines`, in the live array. A
   * tokenizer keeps the array `setLines` handed it (that is the contract in
   * `Tokenizer`) and is told about changes through `edit()` alone, so an
   * edit has to *mutate* it — swapping in a fresh one would leave every
   * engine tokenizing the pre-edit text at the new line numbers, painting a
   * split line with its neighbour's colours.
   */
  private _replaceLines(
    from: number,
    removed: number,
    lines: readonly string[],
  ): void {
    this._mapDiagnostics(from, removed, lines);
    // the widest line known going: what it was is the widest of the lines
    // still laid out — the one edited is laid out again before it is drawn
    let widestGoes = false;
    for (let i = from; i < from + removed && !widestGoes; i++) {
      const width = this._lineCache.get(i)?.layout?.width ?? 0;
      widestGoes = width > 0 && width >= this._widest;
    }
    // the rows the lines took, and a guess at the new ones' until they are
    // laid out (`_repaintSince` breaks the ones in view) — spliced as the
    // lines are, and moving nothing: an edit moves what is after it
    const rows =
      this._rows && this._rows.length === this._lines.length
        ? this._rows
        : null;
    const rowsBefore = rows
      ? rows.rowOf(from + removed) - rows.rowOf(from)
      : undefined;
    spliceAll(this._lines, from, removed, lines);
    if (rows) {
      rows.splice(
        from,
        removed,
        lines.map((text) => guessRows(text.length, this._rowsColumns)),
      );
      this._rowsEpoch++;
    }
    const edit = { fromLine: from, removed, inserted: lines.length };
    this._tokenizer()?.edit(edit);
    this._moveLineCache(edit);
    this._lastEdit = { ...edit, rowsBefore };
    if (widestGoes) {
      let widest = 0;
      for (const entry of this._lineCache.values()) {
        widest = Math.max(widest, entry.layout?.width ?? 0);
      }
      this._widest = widest;
    }
  }

  /** Let go of the line entries farther than a quarter of the cache from
   *  the lines in view — see `LINE_CACHE_MAX`. */
  private _trimLineCache(first: number, last: number): void {
    const reach = LINE_CACHE_MAX / 4;
    for (const line of this._lineCache.keys()) {
      if (line < first - reach || line > last + reach) {
        this._lineCache.delete(line);
      }
    }
  }

  /**
   * The line cache across an edit: the edited lines' entries go, and the
   * ones after them move by the lines it added or took away. Every other
   * entry stays. An entry is checked against its line's text and tokens
   * whenever it is asked for (`_lineEntry`), so a line an edit re-coloured
   * — an opened comment, a closed string — is laid out again then, and a
   * line it left alone is not: typing on the first line of a file used to
   * lay out every line in view again on every keystroke.
   */
  private _moveLineCache(edit: {
    fromLine: number;
    removed: number;
    inserted: number;
  }): void {
    const end = edit.fromLine + edit.removed;
    const shift = edit.inserted - edit.removed;
    if (shift === 0) {
      for (let line = edit.fromLine; line < end; line++) {
        this._dropLine(line);
      }
      return;
    }
    const moved = new Map<number, LineCacheEntry>();
    for (const [line, entry] of this._lineCache) {
      if (line < edit.fromLine) moved.set(line, entry);
      else if (line >= end) moved.set(line + shift, entry);
      else if (entry.layout instanceof ChunkedLayout) {
        this._chunkedStash = { styleKey: entry.styleKey, layout: entry.layout };
      }
    }
    this._lineCache = moved;
  }

  private _afterEdit(before: ViewBefore): void {
    // The whole text as one string is what `onChange`, `onSelectionChange`
    // and a controlled `value` speak, and joining fifty thousand lines is a
    // millisecond or two a keystroke — joined when one of them reads it.
    let joined: string | null = null;
    const value = (): string => (joined ??= this._lines.join('\n'));
    this._synced = this.props.value != null ? value() : null;
    // an edit through the handle stands over the prop (`_controlled`)
    if (this._standing !== null && this._userInput === 0) {
      this._standing = this._synced;
    }
    this._ensureCaretVisible();
    this._repaintSince(before, this._lastEdit);
    this._lastEdit = null;
    this._noteScroll();
    this._fire('onChange', value);
    this._fire('onSelectionChange', value);
  }

  insertText(text: string, run: string | null = null): void {
    const [a, b] = this._selectionRange();
    this.replaceRange(a, b, text, this._hasSelection() ? null : run);
  }

  moveCaret(pos: Position, extend: boolean): void {
    this._moveCaret(pos, extend, 1);
  }

  /** `moveCaret`, with which row a wrap point is drawn on (`_caretSide`).
   *  A move forgets the column a run of Up and Down keeps
   *  (`_verticalMove`), which puts it back. */
  private _moveCaret(pos: Position, extend: boolean, side: -1 | 1): void {
    this._syncProps();
    this.breakUndoRun();
    const view = this._viewBefore();
    this._caret = clampPos(this._lines, pos);
    this._caretSide = side;
    this._goalX = null;
    if (!extend) this._anchor = { ...this._caret };
    this._ensureCaretVisible();
    this._repaintSince(view, null);
    this._noteScroll();
    this._fire('onSelectionChange', () => this.value);
  }

  select(anchor: Position, head: Position): void {
    this._syncProps();
    this.breakUndoRun();
    const view = this._viewBefore();
    this._anchor = clampPos(this._lines, anchor);
    this._caret = clampPos(this._lines, head);
    this._caretSide = 1;
    this._goalX = null;
    this._ensureCaretVisible();
    this._repaintSince(view, null);
    this._noteScroll();
    this._fire('onSelectionChange', () => this.value);
  }

  // `: this`, matching the base declaration core grew in #294 — a subclass
  // narrowing it to void stops being structurally a DrawnNode.
  override selectAll(): this {
    const last = this._lines.length - 1;
    this.select(
      { line: 0, ch: 0 },
      { line: last, ch: this._lines[last].length },
    );
    this._ownPrimary();
    return this;
  }

  // --- clipboard -----------------------------------------------------------

  private _clipboard(): ClipboardLike | null {
    const app = this.app as { clipboard?: ClipboardLike } | null | undefined;
    return app?.clipboard ?? null;
  }

  copySelection(selection = 'CLIPBOARD'): void {
    const text = this.selectedText();
    if (!text) return;
    this._clipboard()
      ?.write(text, { selection })
      .catch(() => {});
  }

  private _ownPrimary(): void {
    if (this._hasSelection()) this.copySelection('PRIMARY');
  }

  pasteFrom(selection = 'CLIPBOARD'): void {
    // the clipboard answers later, outside the key or the press that asked:
    // whose edit it is is decided now
    const user = this._userInput > 0;
    this._clipboard()
      ?.read({ selection })
      .then((text) => {
        if (!this.destroyed && typeof text === 'string' && text) {
          if (user) this._asUser(() => this.insertText(text));
          else this.insertText(text);
        }
      })
      .catch(() => {});
  }

  // --- indentation & comments ---------------------------------------------

  private _indentUnit(): string {
    return this.props.insertSpaces === false
      ? '\t'
      : ' '.repeat(this._tabSize());
  }

  /** Tab with a multi-line selection (or dir < 0): shift the lines. */
  indentSelection(dir: 1 | -1): void {
    this._syncProps();
    if (this.props.readOnly) return;
    const [a, b] = this._selectionRange();
    const endLine = b.line > a.line && b.ch === 0 ? b.line - 1 : b.line;
    const unit = this._indentUnit();
    const size = this._tabSize();
    const newLines = this._lines.slice();
    for (let i = a.line; i <= endLine; i++) {
      const line = newLines[i];
      if (dir > 0) {
        if (line.length > 0) newLines[i] = unit + line;
      } else {
        if (line.startsWith('\t')) newLines[i] = line.slice(1);
        else {
          let strip = 0;
          while (strip < size && line.charAt(strip) === ' ') strip++;
          newLines[i] = line.slice(strip);
        }
      }
    }
    this._replaceAllPreservingSelection(newLines, a.line, endLine);
  }

  toggleLineComment(): void {
    this._syncProps();
    if (this.props.readOnly) return;
    const marker = this.language?.data?.lineComment;
    if (!marker) return;
    const [a, b] = this._selectionRange();
    const endLine = b.line > a.line && b.ch === 0 ? b.line - 1 : b.line;
    const targets: number[] = [];
    for (let i = a.line; i <= endLine; i++) {
      if (this._lines[i].trim().length > 0) targets.push(i);
    }
    if (targets.length === 0) return;
    const allCommented = targets.every((i) =>
      this._lines[i].trimStart().startsWith(marker),
    );
    const newLines = this._lines.slice();
    for (const i of targets) {
      const line = newLines[i];
      const indent = line.length - line.trimStart().length;
      if (allCommented) {
        const rest = line.slice(indent + marker.length);
        newLines[i] =
          line.slice(0, indent) + (rest.startsWith(' ') ? rest.slice(1) : rest);
      } else {
        newLines[i] = line.slice(0, indent) + marker + ' ' + line.slice(indent);
      }
    }
    this._replaceAllPreservingSelection(newLines, a.line, endLine);
  }

  /** Line-rewriting commands share this: one undo step, selection kept on
   * the same lines (clamped to their new lengths). */
  private _replaceAllPreservingSelection(
    newLines: string[],
    fromLine: number,
    toLine: number,
  ): void {
    const view = this._viewBefore();
    const caret = clampPos(newLines, this._caret);
    const anchor = clampPos(newLines, this._anchor);
    this._edit(
      fromLine,
      toLine - fromLine + 1,
      newLines.slice(fromLine, toLine + 1),
      null,
      caret,
      anchor,
    );
    this._caret = caret;
    this._anchor = anchor;
    this._afterEdit(view);
  }

  // --- input: keyboard -----------------------------------------------------

  /**
   * The editor's own key behaviour, run by the EventManager after the app's
   * `onKeyDown` handlers and not at all if one of them called
   * `preventDefault()` — so `<CodeEditor>`'s completion popup vetoes this
   * simply by consuming the key first, and so does an application handler.
   *
   * Tab is an ordinary key here, ahead of focus traversal, which is what
   * lets a bare `<codeeditor>` indent with it. Owning Tab means owning the
   * keyboard user's way out, hence the convention `docs/extending.md` asks
   * elements to converge on: **Escape arms one pass-through Tab**. Escape on
   * its own does nothing visible, the next Tab leaves, and the one after
   * that indents again.
   */
  override defaultKeyDown(ev: EditorKeyEvent): void {
    if (this.props.disabled) return;
    const k = ev.keysym;
    if (k === XK_ESCAPE) {
      this._tabEscapes = true;
      return;
    }
    if (k === XK_TAB && this._tabEscapes) {
      this._tabEscapes = false;
      return; // this one belongs to the focus cycle
    }
    this._tabEscapes = false;
    if (this.handleKeyDown(ev)) ev.preventDefault?.();
  }

  /**
   * The editor's key behaviour as a predicate — true when the key was
   * consumed. Kept apart from {@link defaultKeyDown} because the editing
   * model is also driven directly in tests and by an app that wires the raw
   * element itself; the default action is this plus the Tab/Escape bargain.
   */
  handleKeyDown(ev: EditorKeyEvent): boolean {
    this._syncProps();
    const previousNative = this._keyNative;
    this._keyNative = ev.nativeEvent ?? null;
    try {
      return this._asUser(() => this._editKey(ev));
    } finally {
      this._keyNative = previousNative;
    }
  }

  private _editKey(ev: EditorKeyEvent): boolean {
    const k = ev.keysym;
    const readOnly = Boolean(this.props.readOnly);
    const [a, b] = this._selectionRange();
    const hasSelection = this._hasSelection();
    const wordChars = this.language?.data?.wordChars ?? '';
    // A Mac's keys where the backend says it is one (⌘ is the app's
    // primary modifier): ⌘ for the chords, ⌥ moves by words and ⌘ by
    // lines, as every Mac text field. Ctrl does all three elsewhere.
    const mac = primaryModifier(this.app as never) === 'Super';
    const primary = mac ? Boolean(ev.metaKey) : ev.ctrlKey;
    const word = mac ? Boolean(ev.altKey) : ev.ctrlKey;
    const line = mac && Boolean(ev.metaKey);

    if (k === XK_RETURN || k === XK_KP_ENTER) {
      if (ev.ctrlKey || primary) {
        this._fire('onSubmit', this.value);
        return true;
      }
      if (readOnly) return false;
      const lineText = this._lines[a.line];
      const indentMatch = /^[\t ]*/.exec(lineText)?.[0] ?? '';
      const indent = indentMatch.slice(0, Math.min(indentMatch.length, a.ch));
      const before = lineText.slice(0, a.ch);
      const rule = this.language?.data?.indentAfter;
      const deeper = rule ? rule.test(before) : false;
      const after = this._lines[b.line].slice(b.ch);
      if (deeper && /^[)\]}]/.test(after)) {
        // the caret sits between a fresh pair — `{|}` — so Enter opens it
        // the way every editor does: an indented line for the caret, the
        // closer on its own line at the old depth
        const unit = this._indentUnit();
        this.replaceRange(a, b, '\n' + indent + unit + '\n' + indent);
        this.moveCaret(
          { line: a.line + 1, ch: indent.length + unit.length },
          false,
        );
        return true;
      }
      this.insertText('\n' + indent + (deeper ? this._indentUnit() : ''));
      return true;
    }
    if (k === XK_BACKSPACE) {
      if (readOnly) return true;
      if (hasSelection) this.replaceRange(a, b, '');
      else if (line) {
        // to where ⌘← goes: the row's start, or the line's from there
        this.replaceRange(this._boundary(-1, false).pos, a, '');
      } else if (word) {
        this.replaceRange(wordBoundary(this._lines, a, -1, wordChars), a, '');
      } else {
        const from = movePos(this._lines, a, -1);
        if (!posEqual(from, a)) this.replaceRange(from, a, '', 'delete-back');
      }
      return true;
    }
    if (k === XK_DELETE) {
      if (readOnly) return true;
      if (hasSelection) this.replaceRange(a, b, '');
      else if (word) {
        this.replaceRange(a, wordBoundary(this._lines, a, 1, wordChars), '');
      } else {
        const to = movePos(this._lines, a, 1);
        if (!posEqual(to, a)) this.replaceRange(a, to, '', 'delete-forward');
      }
      return true;
    }
    if (k === XK_LEFT || k === XK_RIGHT) {
      const dir = k === XK_LEFT ? -1 : 1;
      let target: Position;
      if (line) {
        // the row's start or end, and the line's from there, as Home and
        // End without the indentation stop
        const to = this._boundary(dir, false);
        this._moveCaret(to.pos, ev.shiftKey, to.side);
        if (ev.shiftKey) this._ownPrimary();
        return true;
      } else if (word) {
        target = wordBoundary(this._lines, this._caret, dir, wordChars);
      } else if (!ev.shiftKey && hasSelection) {
        target = dir < 0 ? a : b;
      } else {
        target = movePos(this._lines, this._caret, dir);
      }
      this.moveCaret(target, ev.shiftKey);
      if (ev.shiftKey) this._ownPrimary();
      return true;
    }
    if (k === XK_UP || k === XK_DOWN) {
      if (line) {
        const last = this._lines.length - 1;
        this.moveCaret(
          k === XK_UP
            ? { line: 0, ch: 0 }
            : { line: last, ch: this._lines[last].length },
          ev.shiftKey,
        );
        return true;
      }
      this._verticalMove(k === XK_UP ? -1 : 1, ev.shiftKey);
      return true;
    }
    if (k === XK_PAGE_UP || k === XK_PAGE_DOWN) {
      // a view's worth of rows, less one
      const content = this._contentRect();
      const page = Math.max(
        1,
        Math.floor(content.height / this._lineHeight()) - 1,
      );
      this._verticalMove((k === XK_PAGE_UP ? -1 : 1) * page, ev.shiftKey);
      return true;
    }
    if (k === XK_HOME) {
      if (ev.ctrlKey) {
        this.moveCaret({ line: 0, ch: 0 }, ev.shiftKey);
        return true;
      }
      // the row's start, then the line's indentation, then the line's start
      const to = this._boundary(-1, true);
      this._moveCaret(to.pos, ev.shiftKey, to.side);
      return true;
    }
    if (k === XK_END) {
      if (ev.ctrlKey) {
        const last = this._lines.length - 1;
        this.moveCaret(
          { line: last, ch: this._lines[last].length },
          ev.shiftKey,
        );
        return true;
      }
      const to = this._boundary(1, false);
      this._moveCaret(to.pos, ev.shiftKey, to.side);
      return true;
    }
    if (k === XK_TAB) {
      if (readOnly) return false;
      if (ev.shiftKey) {
        this.indentSelection(-1);
        return true;
      }
      if (a.line !== b.line) {
        this.indentSelection(1);
        return true;
      }
      if (this.props.insertSpaces === false) {
        this.insertText('\t', 'type');
        return true;
      }
      // spaces to the next tab stop, measured in display columns
      const map = tabMap(this._lines[a.line].slice(0, a.ch), this._tabSize());
      const col = map.display.length;
      const size = this._tabSize();
      this.insertText(' '.repeat(size - (col % size)), 'type');
      return true;
    }
    if (k === XK_ESCAPE) {
      return false; // the component owns Escape (completion, then Tab-out)
    }

    if (primary) {
      const letter = ctrlChordLetter(ev);
      if (letter === 0x61 /* a */) {
        this.selectAll();
        return true;
      }
      if (letter === 0x63 /* c */) {
        this.copySelection();
        return true;
      }
      if (letter === 0x78 /* x */) {
        this.copySelection();
        if (!readOnly && hasSelection) this.replaceRange(a, b, '');
        return true;
      }
      if (letter === 0x76 /* v */) {
        if (!readOnly) this.pasteFrom();
        return true;
      }
      if (letter === 0x7a /* z */) {
        if (!readOnly) {
          if (ev.shiftKey) this.redo();
          else this.undo();
        }
        return true;
      }
      if (letter === 0x79 /* y */) {
        if (!readOnly) this.redo();
        return true;
      }
      if (letter === 0x2f /* / */) {
        this.toggleLineComment();
        return true;
      }
      return false;
    }

    // a chord is never text: ⌘S is the app's Save, whether or not anything
    // here answered it, and typing its `s` as well is what a key the editor
    // does not know must not do
    if (
      !readOnly &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      ev.codepoint != null &&
      ev.codepoint >= 0x20 &&
      ev.codepoint !== 0x7f
    ) {
      const ch = String.fromCodePoint(ev.codepoint);
      this.insertText(ch, 'type');
      if (/\s/.test(ch)) this.breakUndoRun();
      return true;
    }
    return false;
  }

  /**
   * Up and Down, PageUp and PageDown: `deltaRows` rows, keeping the column
   * the run of them started at (`_goalX`, across the row). A row is a line
   * where lines do not wrap, and one of a wrapped line's rows where they do.
   */
  private _verticalMove(deltaRows: number, extend: boolean): void {
    const at = this._visual(this._caret, this._caretSide);
    if (this._goalX == null) this._goalX = at.x;
    const wrapping = this._wrapping();
    // whether line `l` has a row `r`, broken as far as that
    const has = (l: number, r: number): boolean =>
      wrapping ? r < this._wrapOf(l, r)!.starts.length : r === 0;
    const lastRowOf = (l: number): number =>
      wrapping ? this._wrapOf(l)!.starts.length - 1 : 0;
    let line = this._caret.line;
    let row = at.row;
    let moved = 0;
    for (let i = 0; i < Math.abs(deltaRows); i++) {
      if (deltaRows > 0) {
        if (has(line, row + 1)) row++;
        else if (line + 1 < this._lines.length) {
          line++;
          row = 0;
        } else break;
      } else if (row > 0) row--;
      else if (line > 0) {
        line--;
        row = lastRowOf(line);
      } else break;
      moved++;
    }
    if (moved === 0) {
      // pressing against the document's edge: land on its corner, the way
      // every editor does
      const ch = deltaRows < 0 ? 0 : this._lines[line].length;
      this._moveCaret({ line, ch }, extend, 1);
      if (extend) this._ownPrimary();
      return;
    }
    const goal = this._goalX; // a move forgets it; this one keeps it
    const hit = this._rowHit(line, row, goal);
    this._moveCaret(hit.pos, extend, hit.side);
    this._goalX = goal;
    if (extend) this._ownPrimary();
  }

  // --- input: mouse --------------------------------------------------------

  /**
   * A press: place the caret, start a drag-selection, or paste PRIMARY on
   * the middle button. The drag and release below are the continuation of
   * *this* press — core vetoes a gesture once, at its press, so an editor
   * whose `defaultMouseDown` never ran hears neither, and needs no
   * `dragging` flag to discover that.
   */
  override defaultMouseDown(ev: EditorMouseEvent): void {
    if (this.props.disabled) return;
    this.focus();
    if (this.handleMouseDown(ev)) ev.preventDefault?.();
  }

  override defaultMouseDrag(ev: EditorMouseEvent): void {
    if (this.handleMouseMove(ev)) ev.preventDefault?.();
  }

  override defaultMouseUp(): void {
    this.handleMouseUp();
  }

  handleMouseDown(ev: EditorMouseEvent): boolean {
    return this._asUser(() => this._press(ev));
  }

  private _press(ev: EditorMouseEvent): boolean {
    this._syncProps();
    this.breakUndoRun();
    const at = this._devicePoint(ev);
    const { pos, side } = this._hitAt(at.x, at.y);
    if (ev.button === 3) {
      const [a, b] = this._selectionRange();
      if (comparePos(pos, a) < 0 || comparePos(pos, b) > 0) {
        this.moveCaret(pos, false);
      }
      return true;
    }
    if (ev.button === 2) {
      this.moveCaret(pos, false);
      if (!this.props.readOnly) this.pasteFrom('PRIMARY');
      return true;
    }
    const detail = ev.detail ?? 1;
    if (detail >= 3) {
      this._drag = 'line';
      this._dragOrigin = pos;
      this._selectLineRange(pos, pos);
    } else if (detail === 2) {
      this._drag = 'word';
      this._dragOrigin = pos;
      this._selectWordRange(pos, pos);
    } else {
      this._drag = 'char';
      this._dragOrigin = pos;
      this._moveCaret(pos, ev.shiftKey, side);
    }
    ev.capturePointer?.();
    return true;
  }

  handleMouseMove(ev: EditorMouseEvent): boolean {
    if (!this._drag) return false;
    const at = this._devicePoint(ev);
    const { pos, side } = this._hitAt(at.x, at.y);
    if (this._drag === 'char') this._moveCaret(pos, true, side);
    else if (this._drag === 'word')
      this._selectWordRange(this._dragOrigin, pos);
    else this._selectLineRange(this._dragOrigin, pos);
    return true;
  }

  handleMouseUp(): boolean {
    if (!this._drag) return false;
    this._drag = null;
    this._ownPrimary();
    return true;
  }

  private _selectWordRange(origin: Position, to: Position): void {
    const extra = this.language?.data?.wordChars ?? '';
    const w1 = wordRangeAt(this._lines[origin.line], origin.ch, extra);
    const w2 = wordRangeAt(this._lines[to.line], to.ch, extra);
    const start = { line: origin.line, ch: w1.from };
    const end = { line: to.line, ch: w2.to };
    if (comparePos(to, origin) < 0) {
      this.select(
        { line: origin.line, ch: w1.to },
        { line: to.line, ch: w2.from },
      );
    } else {
      this.select(start, end);
    }
  }

  private _selectLineRange(origin: Position, to: Position): void {
    const [first, last] =
      to.line < origin.line ? [to.line, origin.line] : [origin.line, to.line];
    if (last + 1 < this._lines.length) {
      this.select({ line: first, ch: 0 }, { line: last + 1, ch: 0 });
    } else {
      this.select(
        { line: first, ch: 0 },
        { line: last, ch: this._lines[last].length },
      );
    }
  }

  // --- focus ---------------------------------------------------------------

  // `focus()`/`blur()` come from `Node` — declared as well as implemented
  // since react-x11#267, so the forwarding shims this file used to carry are
  // gone. `CodeEditorHandle` keeps promising `void`: the base returns `this`,
  // and widening the handle to the node type would drag the class's nominal
  // type into the exported props (see the note on `CodeEditorHandle`).

  /** Focus is a state, not an event: `onFocus` is where the app hears about
   * it, and this is where the caret starts blinking. The timer is also
   * released in `destroySubtree`, because a node that unmounts while focused
   * is forgotten rather than blurred and this would never run. */
  override defaultFocus(): void {
    this.handleFocus();
  }

  override defaultBlur(): void {
    this.handleBlur();
  }

  handleFocus(): void {
    this._focused = true;
    this._caretOn = true;
    if (this._blinkTimer == null) this._armBlink();
    this._repaint();
  }

  /**
   * The caret's blink, at the desktop's rate — or none, drawn solid, where
   * the desktop asks for a still caret, which is an accessibility setting
   * and not a taste (`caretBlink`). `<CodeEditor>` hands both down from
   * `useDesktopSettings()`, as core's `<textinput>` reads them.
   */
  private _armBlink(): void {
    blinkClock.disarm(this._blinkTimer);
    this._blinkTimer = null;
    const props = this.props as unknown as CodeEditorProps;
    if (!this._focused || props.caretBlink === false) {
      this._caretOn = true;
      return;
    }
    const rate = props.caretBlinkMs;
    const ms = typeof rate === 'number' && rate > 0 ? rate : CARET_BLINK_MS;
    const blink = (): void => {
      this._blinkTimer = blinkClock.arm(blink, ms);
      this._caretOn = !this._caretOn;
      this._claimCaretRow();
    };
    this._blinkTimer = blinkClock.arm(blink, ms);
  }

  /** A blink changes the caret and nothing else: claim the text row it
   *  is on rather than the editor, and `paint` draws that one line. The
   *  whole row, so a caret x worked out a pixel off still falls inside. */
  private _claimCaretRow(): void {
    const content = this._contentRect();
    const gutterW = this._gutterWidth();
    const { row } = this._visual(this._caret, this._caretSide);
    const top =
      content.y +
      (this._firstRow(this._caret.line) + row) * this._lineH -
      this._scrollY;
    const y = Math.max(content.y, Math.floor(top));
    const bottom = Math.min(
      content.y + content.height,
      Math.ceil(top + this._lineH),
    );
    if (bottom <= y) return; // scrolled out of view
    this.invalidate(
      false,
      {
        x: content.x + gutterW,
        y,
        width: Math.max(0, content.width - gutterW),
        height: bottom - y,
      },
      'text',
    );
  }

  handleBlur(): void {
    this._focused = false;
    this.breakUndoRun();
    blinkClock.disarm(this._blinkTimer);
    this._blinkTimer = null;
    this._repaint();
  }

  // --- lifecycle -----------------------------------------------------------

  override applyProps(
    nextProps: Record<string, unknown>,
    prevProps: Record<string, unknown>,
  ): void {
    const before = prevProps ?? this.props;
    // the squiggles on screen, before the prop they came from is replaced
    const shown = this._diagnostics;
    super.applyProps(nextProps, prevProps);
    const held = this._controlled();
    if (held !== null && held !== this._synced) {
      // the rows the new value changed, as an edit claims them
      const view = this._viewBefore();
      this._setText(held);
      this._repaintSince(view, this._lastEdit);
      this._lastEdit = null;
    }
    if (nextProps.language !== before.language) {
      this._tokenizer(); // re-resolves against the new props
      this._repaint();
    }
    if (nextProps.rows !== before.rows) this.invalidateMeasure('props');
    if (Boolean(nextProps.lineWrapping) !== Boolean(before.lineWrapping)) {
      this._wrapToggled();
    }
    // A new face, size, weight or line height in the style is every row
    // set again, and
    // the box may not move for it — a fixed height — so nothing in core
    // claims it: the editor does, as it does for new token colours.
    if (this._metricsKey !== '') {
      if (this._metricsKeyNow() !== this._metricsKey) {
        this._metrics();
        this._lineCache.clear();
        this._chunkedStash = null;
        this.invalidateMeasure('props');
        this._repaint();
      }
    }
    if (
      nextProps.caretBlink !== before.caretBlink ||
      nextProps.caretBlinkMs !== before.caretBlinkMs
    ) {
      // a caret held solid is drawn at once, and the row it is on with it
      const wasOn = this._caretOn;
      this._armBlink();
      if (this._caretOn !== wasOn) this._claimCaretRow();
    }
    if (
      !sameTokenStyles(
        nextProps.tokenStyles as TokenStyles | undefined,
        before.tokenStyles as TokenStyles | undefined,
      ) ||
      nextProps.tabSize !== before.tabSize
    ) {
      this._lineCache.clear();
      this._chunkedStash = null;
      this._repaint();
    } else if (nextProps.lineNumbers !== before.lineNumbers) {
      this._repaint(); // every column moves with the gutter; no layout does
    } else if (
      !sameDiagnostics(
        nextProps.diagnostics as readonly Diagnostic[] | undefined,
        before.diagnostics as readonly Diagnostic[] | undefined,
      )
    ) {
      this._repaintDiagnostics(
        shown,
        (nextProps.diagnostics as readonly Diagnostic[] | undefined) ?? [],
      );
    }
  }

  /**
   * `lineWrapping` turned on or off: the line at the top of the view stays
   * at the top. Turning it on, `_index` does that as it first counts the
   * rows; turning it off, it is done here, while the rows are still known.
   */
  private _wrapToggled(): void {
    if (!this._wrapping() && this._rows) {
      // the row at the top, read off the rows before they go
      const top = this._topRow();
      this._rows = null;
      this._rowsKey = '';
      this._rowsSeen = [];
      this._rowsLineH = 0;
      if (top) this._toTopRow(top);
    }
    this._caretSide = 1;
    this._goalX = null;
    this._scrollRest = { x: 0, y: 0 };
    this._anchorShift = true;
    this._repaint();
  }

  override destroySubtree(): void {
    blinkClock.disarm(this._blinkTimer);
    this._blinkTimer = null;
    this._tok?.dispose?.();
    this._tok = null;
    super.destroySubtree();
  }

  // --- painting ------------------------------------------------------------

  override paint(ctx: Context2D): void {
    super.paint(ctx);
    this._syncProps();
    this._metrics();
    const c = ctx as {
      fillStyle?: unknown;
      fillRect?(x: number, y: number, w: number, h: number): void;
      save?(): void;
      restore?(): void;
      beginPath?(): void;
      rect?(x: number, y: number, w: number, h: number): void;
      clip?(): void;
      moveTo?(x: number, y: number): void;
      lineTo?(x: number, y: number): void;
      stroke?(): void;
      strokeStyle?: unknown;
      lineWidth?: number;
      lineJoin?: string;
    };
    if (typeof c.fillRect !== 'function') return; // mock backend: geometry only
    const content = this._contentRect();
    if (content.width <= 0 || content.height <= 0) return;
    // Where lines wrap, every line in view broken into rows at this width
    // before anything is placed by them. Done already by whatever moved the
    // view — a scroll, an edit, a caret — but for what nothing did: a resize,
    // the first frame, a line a new token colour laid out again.
    const settled = this._settleView();
    const lineH = this._lineH;
    const gutterW = this._gutterWidth();
    const textX = content.x + gutterW - this._scrollX;
    const scrollY = this._scrollY;
    // the context draws in device pixels, like everything measured above;
    // the hairlines, insets and minimums below are logical constants
    const s = this._scale;
    const props = this.props as unknown as CodeEditorProps;
    const styles = this._textStyle();
    const baseColor = styles.color as string;
    const wrapping = this._wrapping();

    const canClip =
      typeof c.save === 'function' &&
      typeof c.beginPath === 'function' &&
      typeof c.rect === 'function' &&
      typeof c.clip === 'function';
    const clipTo = (x: number, y: number, w: number, h: number): boolean => {
      if (!canClip) return false;
      c.save!();
      c.beginPath!();
      c.rect!(x, y, w, h);
      c.clip!();
      return true;
    };
    const dark = this._onDark();
    // What of a line this pass can show, in the line's own x: a band, a
    // squiggle or a caret is drawn over that and no further. A selection
    // across a minified line was one rectangle as wide as the line, and past
    // 32,767 device pixels an X11 coordinate does not fit its 16 bits — the
    // paint threw, and the window stopped painting.
    const reachFrom = this._scrollX - 8 * s;
    const reachTo = this._scrollX + content.width - gutterW + 8 * s;
    const within = (x0: number, x1: number): [number, number] | null => {
      const a = Math.max(x0, reachFrom);
      const b = Math.min(x1, reachTo);
      return b > a ? [a, b] : null;
    };

    // The rows in view, counted from the text's first — a line a row where
    // lines do not wrap.
    const total = this._totalRows();
    let firstRow = Math.max(0, Math.floor(scrollY / lineH));
    let lastRow = Math.min(
      total - 1,
      Math.ceil((scrollY + content.height) / lineH),
    );
    const viewFirst = this._lineAtRow(firstRow);
    const viewLast = Math.min(this._lines.length - 1, this._lineAtRow(lastRow));
    if (this._lineCache.size > LINE_CACHE_MAX) {
      this._trimLineCache(viewFirst, viewLast);
    }
    // Only the rows this pass repaints, and one either side for ink that
    // overhangs its row: a scroll blit hands over the band it exposed, and
    // a blink the caret's row. The clip would throw the rest away after
    // they were laid out and drawn.
    const damage = this.paintDamage();
    if (damage) {
      const from = damage.y - content.y + scrollY;
      firstRow = Math.max(firstRow, Math.floor(from / lineH) - 1);
      lastRow = Math.min(
        lastRow,
        Math.ceil((from + damage.height) / lineH) + 1,
      );
    }
    // each row this pass draws: its line, which of the line's rows it is,
    // and its row counted from the first
    const rows: Array<{ line: number; row: number; g: number }> = [];
    if (firstRow <= lastRow) {
      let line = this._lineAtRow(firstRow);
      let row = firstRow - this._firstRow(line);
      for (let g = firstRow; g <= lastRow && line < this._lines.length; g++) {
        rows.push({ line, row, g });
        if (++row >= this._lineRows(line)) {
          line++;
          row = 0;
        }
      }
    }
    const first = rows.length > 0 ? rows[0].line : 0;
    const last = rows.length > 0 ? rows[rows.length - 1].line : -1;
    // A row's top, on the device grid the pass is drawn in.
    const rowY = (g: number): number => content.y + g * lineH - scrollY;
    // A fill as tall as rows `[g0, g1)`, on whole device pixels. A line is
    // as tall as its face says, a fraction of a pixel, and a backend rounds
    // a fill's fractional edges its own way: X11 cut a band's top and its
    // height separately, which left a row of background between two
    // selected lines every seventh or eighth line — at a row that moved with
    // the scroll, so a blit copied a seam a repaint did not draw. Edges
    // rounded from the same arithmetic meet whichever row they are shared
    // by.
    const fillRows = (g0: number, g1: number, x0: number, x1: number): void => {
      const left = Math.round(x0);
      const top = Math.round(rowY(g0));
      const bottom = Math.round(rowY(g1));
      c.fillRect!(left, top, Math.round(x1) - left, bottom - top);
    };
    // A row of a line: its wrap, the layout it is drawn from, and what of
    // the line's columns it holds.
    const rowOf = (
      line: number,
      row: number,
    ): {
      entry: LineCacheEntry;
      wrap: LineWrap | null;
      layout: LayoutLike | null;
      from: number;
      to: number;
      last: boolean;
    } => {
      const entry = this._lineEntry(line);
      const wrap = wrapping ? this._wrapOf(line, row) : null;
      const [a, b] = wrap
        ? this._rowSpanOf(entry, wrap, row)
        : [0, entry.display.length];
      return {
        entry,
        wrap,
        layout: wrap ? this._rowLayout(entry, wrap, row) : entry.layout,
        from: entry.map.toRaw(a),
        to: entry.map.toRaw(b),
        last: this._lastRow(wrap, row),
      };
    };
    // What of columns `[f, t]` of `line` row `row` holds, as x from the
    // row's start, or null. A range that starts where a row breaks starts on
    // the next row, and one that ends there ends on this one.
    const cut = (
      line: number,
      row: number,
      f: number,
      t: number,
    ): {
      x0: number;
      x1: number;
      toEnd: boolean;
      last: boolean;
      width: number;
    } | null => {
      const r = rowOf(line, row);
      if (t < r.from || f > r.to) return null;
      if (!r.last && f >= r.to) return null;
      if (row > 0 && t <= r.from && f < t) return null;
      const x = (ch: number): number =>
        this._xInRow(r.entry, r.wrap, row, r.entry.map.toDisplay(ch));
      return {
        x0: f <= r.from ? 0 : x(f),
        x1: x(Math.min(t, r.to)),
        toEnd: t >= r.to,
        last: r.last,
        width: r.layout?.width ?? (r.wrap ? (r.to - r.from) * this._charW : 0),
      };
    };

    // Everything the editor draws — gutter included — stays inside the
    // content box. The first and last visible rows are partial when
    // scrolled, and without this their overhang (up to a line each way)
    // walks into the padding and past it.
    const outerClip = clipTo(
      content.x,
      content.y,
      content.width,
      content.height,
    );

    // gutter background
    if (gutterW > 0 && props.gutterBackground) {
      c.fillStyle = this._resolveColor(props.gutterBackground) ?? '#00000008';
      c.fillRect(content.x, content.y, gutterW, content.height);
    }

    // the text region clips one step narrower, so a horizontally scrolled
    // line cannot run underneath the line numbers
    const textClip = clipTo(
      content.x + gutterW,
      content.y,
      content.width - gutterW,
      content.height,
    );

    // active line: every row of it in this pass
    if (
      props.activeLine &&
      this._focused &&
      !this._hasSelection() &&
      this._caret.line >= first &&
      this._caret.line <= last
    ) {
      c.fillStyle =
        this._resolveColor(props.activeLineColor) ??
        (dark ? 'rgba(255,255,255,0.06)' : 'rgba(120,140,180,0.10)');
      const g0 = this._firstRow(this._caret.line);
      fillRows(
        Math.max(g0, firstRow),
        Math.min(g0 + this._lineRows(this._caret.line), lastRow + 1),
        content.x + gutterW,
        content.x + content.width,
      );
    }

    // selection bands
    if (this._hasSelection()) {
      const [a, b] = this._selectionRange();
      c.fillStyle =
        this._resolveColor(props.selectionColor) ??
        (dark ? 'rgba(82,139,255,0.35)' : 'rgba(80,140,255,0.28)');
      for (const { line: i, row, g } of rows) {
        if (i < a.line || i > b.line) continue;
        const piece = cut(
          i,
          row,
          i === a.line ? a.ch : 0,
          i === b.line ? b.ch : this._lines[i].length,
        );
        if (!piece) continue;
        // a line selected through its end takes its newline: half a column
        // past what it draws
        const endX =
          piece.toEnd && piece.last && i < b.line
            ? piece.width + this._charW * 0.5
            : piece.x1;
        const band = within(
          piece.x0,
          piece.x0 + Math.max(2 * s, endX - piece.x0),
        );
        if (band) fillRows(g, g + 1, textX + band[0], textX + band[1]);
      }
    }

    // matching brackets
    if (props.matchBrackets !== false && this._focused) {
      const match = this._findBracketMatch();
      if (match) {
        c.fillStyle =
          this._resolveColor(props.matchingBracketColor) ??
          (dark ? 'rgba(90,190,130,0.35)' : 'rgba(80,180,120,0.30)');
        for (const pos of match) {
          if (pos.line < first || pos.line > last) continue;
          const { row, x: x0 } = this._visual(pos, 1);
          const g = this._firstRow(pos.line) + row;
          if (g < firstRow || g > lastRow) continue;
          const r = rowOf(pos.line, row);
          const x1 = this._xInRow(
            r.entry,
            r.wrap,
            row,
            r.entry.map.toDisplay(pos.ch + 1),
          );
          const box = within(x0, x0 + Math.max(s, x1 - x0));
          if (box) fillRows(g, g + 1, textX + box[0], textX + box[1]);
        }
      }
    }

    // text
    const empty =
      this._lines.length === 1 &&
      this._lines[0].length === 0 &&
      props.placeholder;
    if (empty) {
      const fonts = this._fonts();
      if (fonts) {
        const layout = fonts.layout(
          [
            {
              text: String(props.placeholder),
              color:
                this._resolveColor(props.placeholderColor) ??
                this._themeColor('dim') ??
                '#9aa0a6',
            },
          ],
          styles,
          // a placeholder wraps where the text would
          wrapping ? { maxWidth: this._rowsWidth } : undefined,
        );
        layout.draw(ctx, textX, rowY(0) + (lineH - layout.height) / 2);
      }
    } else {
      // across, what the text region shows of a line, in its own x — and
      // of that, what this pass repaints, give or take a character of ink
      // past a glyph's advance: a thumb's strip is a column at the right
      // edge that most lines never reach
      let shownFrom = this._scrollX;
      let shownTo = this._scrollX + content.width - gutterW;
      if (damage) {
        shownFrom = Math.max(shownFrom, damage.x - textX - this._charW);
        shownTo = Math.min(
          shownTo,
          damage.x + damage.width - textX + this._charW,
        );
      }
      for (const { line: i, row, g } of rows) {
        if (!(shownFrom < shownTo)) break;
        const layout = rowOf(i, row).layout;
        if (!layout) continue;
        // a long line's width past what is laid out is a guess, and one
        // short of the truth would skip text that is there: its pieces are
        // placed by laying out the ones before them (`drawSpan`)
        if (!(layout instanceof ChunkedLayout) && layout.width < shownFrom) {
          continue;
        }
        // Every row's text on the base face's baseline. Centred by its own
        // height, a line with an emoji in it — laid out taller, in a
        // fallback face — sat a pixel off every other line.
        const top = rowY(g);
        const base = this._baseline;
        const own = base == null ? null : baselineOf(layout);
        const y =
          own == null
            ? top + (lineH - (layout.height || lineH)) / 2
            : top + base! - own;
        // …and a row laid out taller than the base keeps its ink in its
        // own row: past it, the next row's pixels are ones an edit to this
        // row does not repaint, and an old descender stayed there
        const tall =
          layout.height > lineH + 0.5 &&
          clipTo(content.x + gutterW, top, content.width - gutterW, lineH);
        if (layout instanceof ChunkedLayout) {
          layout.drawSpan(
            ctx,
            textX,
            y,
            shownFrom,
            shownTo,
            base == null ? null : top + base,
          );
        } else {
          layout.draw(ctx, textX, y);
        }
        if (tall) c.restore!();
      }
    }

    // diagnostics
    const diagnostics = this._currentDiagnostics();
    for (const d of diagnostics) {
      const color = SEVERITY_COLORS[d.severity ?? 'error'] ?? '#e5484d';
      const from = clampPos(this._lines, d.from);
      const to = clampPos(this._lines, maxPos(d.from, d.to));
      for (const { line: i, row, g } of rows) {
        if (i < from.line || i > to.line) continue;
        const piece = cut(
          i,
          row,
          i === from.line ? from.ch : 0,
          i === to.line ? to.ch : this._lines[i].length,
        );
        if (!piece) continue;
        const { x0, x1 } = piece;
        // hug the glyphs, not the line box: the text is centred in its
        // band, so a squiggle at the band's bottom floats visibly below
        // short text — measure where the drawn layout actually ends
        const layout = rowOf(i, row).layout;
        const glyphBottom =
          this._baseline != null
            ? rowY(g) + this._textBottom
            : rowY(g) +
              (lineH - (layout?.height || lineH)) / 2 +
              (layout?.height || lineH);
        // …and inside its own row: the zigzag is 2px tall and stroked 1px
        // wide, so it inks half a stroke past its path either way. Ink past
        // the row's bottom is in the next row's pixels, which an edit to
        // this row does not repaint — the old squiggle left a speck there.
        const y = Math.min(rowY(g) + lineH - 2.5 * s, glyphBottom - s);
        const width = Math.max(this._charW * 0.6, x1 - x0);
        if (
          typeof c.beginPath === 'function' &&
          typeof c.moveTo === 'function' &&
          typeof c.lineTo === 'function' &&
          typeof c.stroke === 'function'
        ) {
          // a hairline zig-zag, 4px a step and 2px tall, on the panel's grid
          // — the steps in reach, each where it would be if all were drawn
          const step = 4 * s;
          const from = Math.max(0, Math.floor((reachFrom - x0) / step));
          const to = Math.min(
            Math.floor(width / step),
            Math.ceil((reachTo - x0) / step),
          );
          if (to > from) {
            c.beginPath();
            for (let k = from; k <= to; k++) {
              const px = textX + x0 + k * step;
              const py = y + (k % 2 === 0 ? 0 : 2 * s);
              if (k === from) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.strokeStyle = color;
            c.lineWidth = s;
            // mitred, the zig-zag's corners reach half a pixel past the
            // stroke — into the next row, at the bottom ones
            c.lineJoin = 'round';
            c.stroke();
          }
        } else {
          const line = within(x0, x0 + width);
          if (line) {
            c.fillStyle = color;
            c.fillRect(textX + line[0], y + s, line[1] - line[0], s);
          }
        }
      }
    }

    // caret — 2 logical px, in the (theme-resolved) text colour; on its row,
    // where it is in view (a caret off the view is laid out for nothing)
    if (
      this._focused &&
      this._caretOn &&
      this._caret.line >= viewFirst &&
      this._caret.line <= viewLast
    ) {
      const { row, x: at } = this._visual(this._caret, this._caretSide);
      const x = this._caretDrawX(at);
      if (within(x, x + 2 * s)) {
        c.fillStyle = this._resolveColor(props.caretColor) ?? baseColor;
        c.fillRect(
          Math.round(textX + x),
          rowY(this._firstRow(this._caret.line) + row) + s,
          2 * s,
          lineH - 2 * s,
        );
      }
    }

    if (textClip) c.restore!();

    // gutter numbers: inside the content clip, outside the text clip — and
    // not for a pass that lies to the right of them. A wrapped line's number
    // is on its first row.
    if (gutterW > 0 && !(damage && damage.x >= content.x + gutterW)) {
      const fonts = this._fonts();
      if (fonts) {
        const dim =
          this._resolveColor(props.gutterColor) ??
          this._themeColor('dim') ??
          '#9aa0a6';
        for (const { line: i, row, g } of rows) {
          if (row !== 0) continue;
          const active = i === this._caret.line;
          const layout = fonts.layout(
            [
              {
                text: String(i + 1),
                color: active ? baseColor : dim,
              },
            ],
            styles,
          );
          layout.draw(
            ctx,
            content.x + gutterW - GUTTER_PAD * s - layout.width,
            rowY(g) + (lineH - layout.height) / 2,
          );
        }
      }
    }

    if (outerClip) c.restore!();

    // scroll thumbs — minimal, panel-style: a 3px bar in a 4px strip at the
    // padding box's edge (`_thumbStrips`), never shorter than 24px, every one
    // of those logical. Past the clip to the content box, since the padding
    // is where they are.
    const strips = this._thumbStrips();
    const maxY = this._maxScrollY();
    if (maxY > 0) {
      const trackH = content.height;
      const thumbH = Math.max(24 * s, (trackH * trackH) / (total * lineH));
      const yOff = (scrollY / maxY) * (trackH - thumbH);
      c.fillStyle = 'rgba(128,128,128,0.35)';
      c.fillRect(strips.down.x, content.y + yOff, 3 * s, thumbH);
    }
    const maxX = this._maxScrollX();
    if (maxX > 0) {
      const textW = content.width - gutterW;
      const trackW = textW;
      const thumbW = Math.max(
        24 * s,
        (trackW * trackW) / (this._widest + CARET_MARGIN * s),
      );
      const xOff = (this._scrollX / maxX) * (trackW - thumbW);
      c.fillStyle = 'rgba(128,128,128,0.35)';
      c.fillRect(content.x + gutterW + xOff, strips.across.y, thumbW, 3 * s);
    }
    // A line this pass laid out wider than the view gives the text a
    // horizontal thumb, where there was none when the scroll decided what
    // to blit: the frame repaints the band it exposed and not the strip
    // the thumb is drawn in, so the strip is claimed for the next one.
    if (maxX > 0 !== this._thumbAcross) {
      this._thumbAcross = maxX > 0;
      if (damage) this.invalidate(false, strips.across, 'scroll');
    }
    // the frame is drawn from the offset it was drawn at: a copy of it is a
    // copy again
    this._anchorShift = false;
    // Breaking the lines in view into rows moved what this pass was not
    // asked to repaint — a line taller or shorter than its guess, below it
    // all of the view — so the next frame repaints the editor.
    if (settled && damage) this.root?.invalidate(false, this.abs, 'text');
  }

  /** The bracket pair to highlight: the caret sits beside one of them. */
  private _findBracketMatch(): [Position, Position] | null {
    const pos = this._caret;
    const line = this._lines[pos.line];
    const before = pos.ch > 0 ? line.charAt(pos.ch - 1) : '';
    const after = pos.ch < line.length ? line.charAt(pos.ch) : '';
    let at: Position;
    let ch: string;
    if (after in BRACKETS) {
      at = { line: pos.line, ch: pos.ch };
      ch = after;
    } else if (before in BRACKETS) {
      at = { line: pos.line, ch: pos.ch - 1 };
      ch = before;
    } else {
      return null;
    }
    if (this._isOpaqueAt(at)) return null;
    const { match, dir } = BRACKETS[ch];
    let depth = 0;
    let scanned = 0;
    let l = at.line;
    let i = at.ch;
    while (l >= 0 && l < this._lines.length && scanned < MATCH_SCAN_LIMIT) {
      const text = this._lines[l];
      while (dir > 0 ? i < text.length : i >= 0) {
        const cur = text.charAt(i);
        if (
          (cur === ch || cur === match) &&
          !this._isOpaqueAt({ line: l, ch: i })
        ) {
          if (cur === ch) depth++;
          else {
            depth--;
            if (depth === 0) return [at, { line: l, ch: i }];
          }
        }
        i += dir;
        scanned++;
      }
      l += dir;
      if (l >= 0 && l < this._lines.length) {
        i = dir > 0 ? 0 : this._lines[l].length - 1;
      }
    }
    return null;
  }

  private _isOpaqueAt(pos: Position): boolean {
    const tokens = this._tokenizer()?.lineTokens(pos.line);
    if (!tokens) return false;
    for (const t of tokens) {
      if (t.from <= pos.ch && pos.ch < t.to) return OPAQUE_TOKENS.has(t.type);
      if (t.from > pos.ch) break;
    }
    return false;
  }
}
