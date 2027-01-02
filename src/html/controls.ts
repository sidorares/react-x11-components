// Form controls: where they go, and how big they are.
//
// A form control in a document is **not drawn here**. It is a real core
// widget — `<button>`, `<select>`, `<checkbox>`, `<radio>`, `<textinput>`,
// `<textarea>`, a `<Slider>` — mounted beside the element at the rectangle
// layout gave it.
//
// That is the same escape hatch `<Flow>` opened for a node whose body is a
// form, and it exists for the same reason: a drawn control is a picture of a
// control. It does not take focus in the window's focus order, it does not
// speak to an assistive technology, it does not blink a caret or open a menu
// or agree with the platform's keyboard conventions, and every one of those
// would have to be rebuilt inside the paint pass. Mounting the real widget
// gets all of it, and gets it *consistent with the rest of the application* —
// a `<select>` in a rendered document drops the same menu as a `<Select>` in
// the surrounding window, because it is the same widget.
//
// What it costs is the reason this file exists rather than the component
// doing it inline: the box in the flow has to be the size the widget will
// actually be, before the widget exists. So the sizes here are measured from
// the same font metrics the widget will use, and `<Html>` mounts into
// exactly the rectangle layout reserved.
import type { Element } from 'domhandler';

import { cornerCursor, cornerOf, resizesOf } from './resizer.js';
import { attr, blockedByModal, tagOf } from './dom.js';
import { inertTest } from './focus.js';
import { codeUnitOffsets } from '../internal/text.js';
import {
  controlValue,
  inputType,
  isDisabled,
  optionElements,
  optionShown,
  optionValue,
  rangeLine,
  selectedOptions,
  typedText,
} from './form.js';
import type { RangeLine } from './form.js';
import {
  fieldLayout,
  isDateFieldType,
  precisionOf,
  segmentText,
} from './date-fields.js';
import type {
  DateFieldType,
  FieldLayout,
  SegmentValues,
} from './date-fields.js';
import { browserSystemColor, fadeColor, rgbaOf } from './css/color.js';
import { cursorKeyword, inkColor, parseColor, resolve } from './css/values.js';
import { keepsOpaque } from './css/filter.js';
import { drawnShadows, CONTAIN_SIZE, verticalMode } from './css/style.js';
import type { ComputedStyle } from './css/style.js';
import type { WidgetPart } from './css/cascade.js';
import { invert, matrixOf } from './css/transform.js';
import { heldBack, heldShift, placedMatrix } from './layout/block.js';
import type { Box, BoxTree, ReplacedKind } from './layout/boxes.js';
import { layerMarks, pastClamp, transformText } from './layout/boxes.js';
import {
  lineHeightOf,
  naturalLineHeight,
  widgetLineHeight,
} from './layout/inline.js';
import {
  FRAME_ROOTS,
  framed,
  frameOf,
  offPage,
  onPage,
} from './layout/writing.js';
import type { FontsLike } from './layout/inline.js';
import {
  clipAround,
  clipperOf,
  drawnAtViewport,
  fixedToViewport,
  inlineFillsAfter,
  layersOver,
  opaqueWithin,
} from './paint.js';

/**
 * The position the widget of a control drawn where the viewport is goes in
 * (`ControlRect.atViewport`), registered with core by `registerHtmlView`: a
 * box of no size, beside the element, that core moves after every layout
 * pass — the pass a scroll runs included — to where the document draws
 * what is fixed to the viewport (`HtmlViewNode.viewportOrigin`).
 */
export const AT_VIEWPORT = 'react-x11-components-html-viewport';

/**
 * The position the widget of a control in a sticky box the viewport keeps
 * goes in (`ControlRect.held`), registered with core by `registerHtmlView`:
 * a box of no size, at the element's corner, that core moves after every
 * layout pass by as far as the sticky boxes hold the control
 * (`HtmlViewNode.heldShiftOf`). Named with the control's element.
 */
export const HELD_AT_VIEWPORT = 'react-x11-components-html-held';

/**
 * The position of the windows a frame's or a player's mount is cut by where
 * boxes fixed to the viewport, or sticky ones it holds, can pass over it
 * (`EmbeddedRect.cuts`), registered with core by `registerHtmlView`: core
 * moves them after every layout pass, the pass a scroll runs included, to
 * where those boxes leave the mount showing (`HtmlViewNode.cutShiftOf`).
 * The rect's `clip` says the same a render later, which a scroll showed as
 * the mount drawn over a fixed header for a frame.
 */
export const CUT_AT_VIEWPORT = 'react-x11-components-html-cut';

/**
 * The position of the canvas a box is painted on over a player: moved as far
 * as the pane's scroll moves the box against the player, in the pass the
 * scroll runs (`HtmlViewNode.coverShiftOf`).
 */
export const MOVES_COVER = 'react-x11-components-html-mover';

/**
 * The position a control's widget goes in, registered with core by
 * `registerHtmlView`: a box core moves after every layout pass by as far as
 * the box the widget follows was laid out from where it was when the rect
 * was taken (`ControlRect.follow`, `HtmlViewNode.followShiftOf`) — and,
 * for one in a box fixed to the viewport, to where the viewport is, as
 * `AT_VIEWPORT` moves a box, or for one a sticky box holds, by as far as it
 * holds it, as `HELD_AT_VIEWPORT` does.
 */
export const FOLLOWS_CONTROL = 'react-x11-components-html-follows';

/**
 * The layout the box around a control's widget lays it out with, registered
 * with core by `registerHtmlView`: at the rect's place, and at the size the
 * control's box has in the document's last layout, where that is all the
 * widget shows through (`HtmlViewNode.controlSizeOf`). Core places what
 * such a box holds after every pass that changes its width, which a
 * window's edge does, so a field a narrower dialog narrows is that wide in
 * the frame that laid the dialog out, where the rect is a render behind.
 */
export const SIZES_CONTROL = 'react-x11-components-html-sized';

/** The palette numbers a control's box has to reserve room for. */
export interface ControlChrome {
  controlPadY: number;
  controlBorder: number;
  controlRadius: number;
  surface: string;
  borderColor: string;
}

/** Where a control goes, in the element's own coordinate space. Inside the
 *  engine (`controlRectsOf`) these are device pixels like every box; what
 *  `onControls` reports is the same rect in logical pixels, because it
 *  becomes the style of a widget. */
/** A range of a text field's value a custom highlight draws in its widget
 *  (core's `FieldHighlight`): UTF-16 offsets, and the highlight's colours. */
export interface FieldHighlightLook {
  start: number;
  end: number;
  backgroundColor?: string;
  color?: string;
}

export interface ControlRect {
  element: Element;
  kind: ReplacedKind;
  /** Set where the pointer passes over the element (`passedOver`). */
  passedOver?: true;
  /** The custom highlights a page's `OpaqueRange`s over the field draw in
   *  its widget, the lowest priority first (`HtmlViewNode.fieldHighlights`).
   *  Absent where none does. */
  highlights?: readonly FieldHighlightLook[];
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * The element's computed face and size: what `measureControl` measured
   * its box in, and so what the widget sets its text in. The palette's,
   * from the UA sheet, unless the page set its own — `font: inherit`, which
   * a CSS reset gives every control, for one.
   */
  fontFamily: string;
  fontSize: number;
  /**
   * The element's used colour scheme (CSS Color Adjust 1, 2.2). A control
   * in the palette's scheme is the palette's widget; one in the other — a
   * page that says nothing of its scheme, which a browser draws light, in
   * a dark application — is drawn in a browser's colours for that scheme,
   * as the page around it is. Missing is the palette's.
   */
  colorScheme?: 'light' | 'dark';
  /**
   * The element's `accent-color`, as a colour a palette takes, where it is
   * not `auto` (CSS UI 4, 6.1): what a checkbox, a radio button, a range and
   * a progress bar draw their checked or filled part in. Missing is the
   * palette's accent.
   */
  accent?: string;
  /** A text field's caret, where its element's `caret-color` names a colour.
   *  Missing for `auto`. */
  caret?: string;
  /**
   * What the pointer shows over it: the element's computed `cursor`, as a
   * keyword (`shownCursor`). A widget is a node of core's that names its
   * own, and the deepest node's is what core shows, so a widget has to be
   * told, or what a control computes to and what it shows come apart: a
   * page's `cursor: not-allowed` on a field would show as its I-beam.
   * Missing, a widget shows its own.
   */
  cursor?: string;
  /** The corner the reader drags a text area larger by (`resize`): how far
   *  in it is from the widget's edges, how large, and which one. */
  corner?: {
    left: boolean;
    side: number;
    bottom: number;
    width: number;
    height: number;
    cursor: string;
    dark: boolean;
  };
  /**
   * A text field's or a text area's `text-align`, where it is not `start`:
   * which way its text is set in its box, which core's `<textinput>` and
   * `<textarea>` read as their own `textAlign`. A field the page aligned
   * right or centred had its text at the start.
   */
  textAlign?: 'left' | 'right' | 'center' | 'end' | 'justify';
  /** A text field's or a text area's `direction`, which its widget sets its
   *  text in and resolves `start` and `end` against, as the page's: inherited
   *  from the window it would be the application's. */
  direction?: 'ltr' | 'rtl';
  /**
   * A text field's or a text area's `text-overflow`, where it cuts a line in
   * a mark: core's
   * `textOverflow`, `ellipsis` or the mark's string in quotes, which the
   * widget draws at the end of a value or a placeholder wider than it while
   * it is not being edited, as a browser's field does.
   */
  textOverflow?: 'ellipsis' | `"${string}"`;
  /** A `<select>`'s `text-transform`, which its options' labels are shown
   *  and sized in (WPT's select-capitalize-sizing), where it is not
   *  `none`. */
  textTransform?: ComputedStyle['textTransform'];
  /** A text area's whose lines do not wrap: core's `textWrap: 'nowrap'`. */
  noWrap?: boolean;
  /** A text area's whose every space takes room and may end a line
   *  (`white-space: break-spaces`): core's `whiteSpaceCollapse`. */
  breakSpaces?: true;
  /** A text area's that keeps a word longer than its line whole
   *  (`overflow-wrap: normal`, where its sheet has `break-word`): core's
   *  `overflowWrap`. */
  keepsWords?: true;
  /** A text area's that draws less than both its scrollbars: the axis whose
   *  `overflow` lets it, where the other's is `hidden` or `clip`, or false
   *  for neither, as under `scrollbar-width: none`. Core's `<textarea>`
   *  draws a thumb wherever its text overflows. */
  scrollbar?: false | 'x' | 'y';
  /** A file input's: its `::file-selector-button`'s, over the button. */
  buttonCursor?: string;
  /** A file input's: what its `::file-selector-button` gives its button
   *  where the page styled it, a background or a border, which the button
   *  is drawn with in place of the palette's (CSS Pseudo 4, 5.3). Lengths
   *  in logical pixels. */
  buttonLook?: ButtonLook;
  /** A range's: what its widget is handed (`rangeLook`). */
  range?: RangeLook;
  /** A `<meter>`'s or a `<progress>`'s: how full it is (`gaugeOf`). */
  gauge?: Gauge;
  /**
   * A checkbox's with a `switch` attribute (HTML 4.10.5.1.15): the way its
   * thumb goes as it is checked, from the inline start of its own writing
   * mode and direction, as a gauge fills (`gaugeFlow`). A switch is drawn as
   * a track with a thumb at the start where it is off and at the end where
   * it is on.
   */
  switchFlow?: GaugeFlow;
  /**
   * Set on a text field or a `<select>` whose own box the author styled —
   * gave it a border or a background (`styledField`). The document draws
   * that box, and the widget goes bare inside its content box, here, with
   * no frame or fill of its own and its text in the element's colour and
   * font. And on every range, whose box a widget never draws.
   */
  bare?: BareField;
  /** On a number field with spin buttons (`spins`). */
  spins?: true;
  /**
   * How opaque the widget is drawn, where it is less than 1: the element's
   * own `opacity` times every ancestor's, since each fades what is in it as
   * a group. At 0 the widget is not seen and still takes a press, as the
   * element does in a browser — the checkbox a CSS-only dropdown lays,
   * invisible, over its label.
   */
  opacity?: number;
  /**
   * The part of the document the element shows through, where that is not
   * all of its box: what its own `clip` and `clip-path` leave of it, and
   * what the boxes that clip their overflow around it, and every
   * `clip-path` above it, do (`clipAround`). The widget is cut to it, as
   * the element's own drawing is. With no area, none of the element shows
   * — a control a page hides for a screen reader alone, 1px square under
   * `clip: rect(0, 0, 0, 0)` or `clip-path: inset(50%)`, beside the one it
   * draws itself — and the widget is not seen and takes no press, and
   * still takes the keyboard's focus, as the element does in a browser.
   */
  clip?: { x: number; y: number; width: number; height: number };
  /**
   * Set where boxes fixed to the viewport, or sticky ones it holds, can
   * pass over the control: what the document cuts it to whatever the pane
   * has scrolled to. The widget goes by that, and cuts itself by those
   * boxes in the pass a scroll runs (`CUT_AT_VIEWPORT`), where `clip`,
   * which says both, is told a frame later.
   */
  cuts?: { clip?: Rect };
  /**
   * A text field's: the colour its `placeholder` is drawn in, its
   * `::placeholder`'s colour faded by its opacity (`placeholderInk`). Set
   * where the field has a placeholder to draw.
   */
  placeholderColor?: string;
  /**
   * What a page's padding, on a field whose widget is the palette's, keeps
   * clear inside the frame the widget draws, a side each: its look takes no
   * padding away (CSS UI 4, 7.2), so its text starts that much further in,
   * as every engine sets it. Absent where there is none.
   */
  inset?: { top: number; right: number; bottom: number; left: number };
  /**
   * A drop-down `<select>`'s `color`, where its widget is the palette's:
   * the colour its caption is drawn in where the page set one other than
   * its field's text (`renderControl`), as a browser draws a select's text
   * in its `color`.
   */
  ink?: string;
  /**
   * Set on a control in a box fixed to the viewport, or in one that is
   * (`drawnAtViewport`): the document draws that box where the viewport of
   * the pane that scrolls it is, however far the pane has scrolled, and the
   * rect is where layout put it, at the document's top. The widget goes in
   * a box core keeps there (`AT_VIEWPORT`), as it keeps a sticky header,
   * so it stays with the box in the frame the pane scrolls.
   */
  atViewport?: true;
  /**
   * Set on a control in a sticky box the viewport keeps (`heldShift`),
   * however far the box is held now. The pane's scroll moves such a box
   * from the text it was laid out with, and lays nothing out, so the rect,
   * its `bare` and its `clip` are where the flow has the control, and the
   * widget goes in a box core moves from there by what the box is held by
   * (`HELD_AT_VIEWPORT`), so it stays with the box in the frame the pane
   * scrolls. A clip from outside the box does not move with it, and is
   * told again as it is painted.
   */
  held?: true;
  /**
   * What the widget follows from one report to the next: the control's
   * box, or where the control is cut, the box that cuts it — an element's,
   * and where layout had it as the rect was taken, in device pixels. A
   * report reaches React a render after the layout that moved the box, so
   * at a window's edge every frame of a drag drew a dialog's fields where
   * the last frame had them, the text a step behind the box around it.
   * Core moves the widget's box by how far the one it follows has moved
   * since (`FOLLOWS_CONTROL`), in the pass that laid it out — and lays it
   * out at the size its box has there (`SIZES_CONTROL`). Not on a control
   * turned by a vertical flow, whose box is across what it is drawn as, nor
   * on one a sticky box holds, which goes by `held` and is sized as this
   * one is: what is noted here of where its box is, a scroll moves, and a
   * scroll tells the widgets nothing.
   */
  follow?: { element: Element; x: number; y: number };
}

/** Where a styled field's widget goes, and how its text looks. */
export interface BareField {
  x: number;
  y: number;
  width: number;
  height: number;
  /** The element's `color`: a text field's caret (`caret-color: auto`), a
   *  `<select>`'s arrow, and its text where `fill` is missing. */
  color: string;
  /**
   * What the text's glyphs are filled with, where `-webkit-text-fill-color`
   * sets it apart from `color` — `transparent`, most often, on a code
   * editor's `<textarea>` over the highlighted `<pre>` it types into
   * (react-simple-code-editor's): its text is the `<pre>`'s to show, and
   * its caret and selection are its own. Missing is `color`.
   */
  fill?: string;
  /**
   * A `<textarea>`'s: the multiple of its font's natural line its
   * `line-height` comes to, as the document's own text is set at it
   * (`widgetLineHeight`), handed to the widget as its `lineHeight`.
   * A code editor lays its field over the `<pre>` it highlights, the two
   * in one `line-height`, and the field's caret and selection are on the
   * `<pre>`'s lines only where its lines are as far apart. Missing where
   * that is the font's own, as `normal` is where the document's lines are
   * not measured in whole pixels.
   */
  lineHeight?: number;
  /** @deprecated The rect's own `fontFamily`, which every rect carries. */
  fontFamily: string;
  /** @deprecated The rect's own `fontSize`, which every rect carries. */
  fontSize: number;
  /**
   * A `<select>`'s: whether it draws its arrow. It does unless the page set
   * `appearance: none`, which is how a page that draws its own arrow — as a
   * background image, most often — says so.
   */
  chevron?: boolean;
}

/**
 * An `<input type=range>`: what the widget shows of it, which is what a
 * script's change to it has to move (`key`), and how it runs. Its value is
 * `FormState`'s, as a field's is.
 */
export interface RangeLook {
  line: RangeLine;
  /** Its track runs down the page: a vertical writing mode's. */
  vertical: boolean;
  /** Its value grows up the page, or to the left: against the way a
   *  horizontal line reads, and a vertical one where its inline axis runs
   *  up. */
  flipped: boolean;
  /** The left arrow raises it: Chrome's, on a line that runs right to left
   *  and in `sideways-lr`, however its value runs. */
  leftRaises: boolean;
  /**
   * What its pseudo-elements draw, where the page has taken each from the
   * widget (`rangePart`), as Chrome has it, which is no reading of Blink's
   * sheet. The thumb is the page's where a rule for it says `appearance:
   * none`, and stays the widget's where only the range does. The track is
   * the page's where a rule reaches it, whatever the range's `appearance`,
   * and at `appearance: none` it is the page's with or without one, and
   * draws nothing without.
   */
  thumb?: RangePart;
  track?: RangePart;
  /** All of this as a string, for what is reported to compare, with the
   *  value it holds, which a script may change with no render. */
  key: string;
}

/** A part of a range the page draws, as core's slider's slots take it, in
 *  logical pixels. A length it does not say is its content's, so a thumb
 *  with none is not there, and a track with none is as thick as its thumb. */
export interface RangePart {
  width?: number;
  height?: number;
  /** How far down the track it stands, where it says: the `margin-top` a
   *  page gives a thumb taller than its track, to centre it. */
  marginTop?: number;
  backgroundColor?: string;
  borderWidth?: number;
  borderColor?: string;
  borderRadius?: number;
  boxShadow?: string;
  opacity?: number;
}

/**
 * Whether the pointer passes over an element to what is under it: one of
 * `pointer-events: none`, or an inert one (HTML 6.3). What is mounted for it,
 * a widget, a player or a frame's document, is a node of its own over the
 * document, so it has to be told, where the document's own hit test asks the
 * element.
 */
export function passedOver(box: Box, inert: (el: Element) => boolean): boolean {
  return box.style.pointerEvents === 'none' || (!!box.el && inert(box.el));
}

/** The rectangles every control in a laid-out document landed on. `scale`
 *  is the document's device pixels to a CSS one, `placeholderOf` a text
 *  field's `::placeholder` style (`Cascade.placeholderStyle`), and
 *  `fixedShift` how far the scroll of the pane around the document draws a
 *  box fixed to the viewport from where it was laid out, where one does.
 *  Where `near` is given, only a control within it is asked what is over
 *  it (`uncovered`), since what a scroll moves over one is in the
 *  viewport, and one outside it keeps what `covered` holds for it where it
 *  has not moved; `covered` is told each answer. */
export function controlRectsOf(
  tree: BoxTree,
  scale = 1,
  placeholderOf?: (el: Element, style: ComputedStyle) => ComputedStyle | null,
  fixedShift: { x: number; y: number } | null = null,
  near: Rect | null = null,
  covered: Map<Element, CoverAnswer> | null = null,
  /** What a field's line is measured in (`BareField.lineHeight`). */
  fonts: FontsLike | null = null,
  partOf?: PartStyles,
  /** Where a pane scrolls the document with boxes fixed or held over it
   *  (`ControlRect.cuts`), what a scroll can bring under one before the
   *  next report: null where nothing does. */
  moving: Rect | null = null,
): ControlRect[] {
  const out: ControlRect[] = [];
  framed.any = tree.vertical;
  const inert = inertTest();
  for (const box of tree.controls) {
    if (!box.el) continue;
    if (box.width <= 0 || box.height <= 0) continue;
    // set aside by a layout that stopped short of it, where it was a width
    // ago: drawn by nothing, and over what is drawn there now
    if (heldBack(tree, box)) continue;
    // past a clamp point, where it has no place (CSS Overflow 4, 5.3.1;
    // WPT's line-clamp-form-input-004)
    if (layerMarks.moved && pastClamp(box)) continue;
    // a hidden element draws nothing and takes no press (CSS 2.1 11.2)
    if (box.style.visibility !== 'visible') continue;
    // A modal dialog blocks what is not in it, which takes no focus and no
    // press (HTML 6.3) — and a widget is a node of its own over the
    // document, which would be drawn over the dialog's backdrop, and over
    // the dialog where the two meet, where the document draws neither
    // over it. So it is not mounted, and the box shows what the document
    // draws there, which is the field's frame where the page styled it.
    if (blockedByModal(box.el)) continue;
    const rect: ControlRect = {
      element: box.el,
      kind: box.replaced,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      fontFamily: box.style.fontFamily,
      fontSize: box.style.fontSize,
      colorScheme: box.style.colorScheme,
      ...(accentOf(box.style) && { accent: accentOf(box.style)! }),
      ...(box.style.caretColor !== null && {
        caret: inkColor(box.style.caretColor, box.style.color),
      }),
      cursor: shownCursor(box.style.cursor, box.replaced),
      ...(passedOver(box, inert) && { passedOver: true as const }),
      ...((box.replaced === 'input' || box.replaced === 'textarea') &&
        fieldAlign(box.style.textAlign, box.replaced) && {
          textAlign: fieldAlign(box.style.textAlign, box.replaced)!,
        }),
      // but a text area whose lines are each their own paragraph's
      // (`unicode-bidi: plaintext`, `dir=auto`'s), which the widget sets
      // a paragraph at a time: told one direction, a line of nothing but
      // punctuation was turned round with it
      ...((box.replaced === 'input' ||
        (box.replaced === 'textarea' &&
          box.style.unicodeBidi !== 'plaintext')) && {
        direction: box.style.direction,
      }),
      ...((box.replaced === 'input' || box.replaced === 'textarea') &&
        box.style.textOverflow === 'ellipsis' && {
          textOverflow:
            box.style.textOverflowMark === '\u2026'
              ? 'ellipsis'
              : (JSON.stringify(box.style.textOverflowMark) as `"${string}"`),
        }),
      ...(box.replaced === 'input' &&
        inputType(box.el) === 'number' &&
        spins(box.el, box.style, partOf) && { spins: true as const }),
      // a text area whose lines do not wrap (`white-space: pre` or
      // `nowrap`, as `wrap="off"` sets it), which the widget otherwise
      // wraps at its width
      ...(box.replaced === 'textarea' &&
        (box.style.whiteSpace === 'pre' ||
          box.style.whiteSpace === 'nowrap') && { noWrap: true }),
      ...(box.replaced === 'textarea' &&
        box.style.breakSpaces &&
        box.style.whiteSpace === 'pre-wrap' && {
          breakSpaces: true as const,
        }),
      ...(box.replaced === 'textarea' &&
        box.style.overflowWrap === 'normal' && { keepsWords: true as const }),
      ...(box.replaced === 'textarea' && shownBars(box.style)),
      ...(box.replaced === 'select' &&
        box.style.textTransform !== 'none' && {
          textTransform: box.style.textTransform,
        }),
      ...(box.replaced === 'file' &&
        fileButton(
          partOf?.(box.el, box.style, 'file-selector-button') ?? null,
          box.style,
          scale,
        )),
      ...(drawnAtViewport(box) && { atViewport: true as const }),
    };
    // one in a vertical flow is mounted where the flow's turn draws its box,
    // across what it is down the frame (`layout/writing.ts`)
    const turn = tree.vertical ? frameOf(box) : null;
    if (turn) {
      const { x, y, width, height } = box;
      Object.assign(rect, onPage(box, { x, y, width, height }));
    }
    let opacity = 1;
    // A box scaled to nothing draws nothing of what it holds (CSS
    // Transforms 1, 6), which is how a page keeps a menu it has not opened.
    // A widget in it is not mounted; one in a box turned or scaled to
    // anything else is mounted where the box was laid out, as it is — a
    // widget is a node of its own, which no matrix of the document's reaches.
    let flattened = false;
    // up to a box in the top layer, which nothing around it fades or moves
    for (let at: Box | null = box; at; at = at.topLayer ? null : at.parent) {
      opacity *= at.style.opacity;
      const matrix = placedMatrix(at);
      if (matrix && !invert(matrix)) flattened = true;
    }
    if (flattened) continue;
    if (opacity < 1) rect.opacity = Math.max(0, opacity);
    // cut by the clips around it where they do not leave it whole, and by
    // its own box where it clips itself
    const shown = pixelsOf(turn ? rect : box);
    const around = clipAround(box, scale);
    if (clipsItself(box)) {
      rect.clip = around ? between(around, shown) : shown;
    } else if (around && !covers(around, shown)) rect.clip = around;
    // and by what the document paints after it over it, which a widget
    // over the document would be drawn over
    const shows = rect.clip ? between(rect.clip, shown) : shown;
    // and, where the pane's scroll moves boxes over it, what stays cut
    // wherever that has come to
    let cut: Omit<ControlCut, 'port' | 'by'> | null = null;
    if (!rect.atViewport) {
      // core places each widget that cuts itself at every pass, so only
      // those a scroll can reach before they are asked again
      const soon = !!moving && meets(moving, shows);
      const found = near && !meets(near, shows) && covered?.get(box.el);
      const kept = found && sameRect(found.shows, shows) ? found : null;
      const left = kept ? kept.left : uncovered(box, shows, scale, fixedShift);
      // nothing over it at all is nothing over it wherever the pane is
      let still = kept ? kept.still : undefined;
      if (soon && still === undefined) {
        still =
          left &&
          uncovered(box, shows, scale, fixedShift, { tree, moved: false });
      }
      covered?.set(box.el, { shows, left, still });
      if (soon) {
        const clip = still ?? rect.clip;
        rect.cuts = clip ? { clip } : {};
        cut = { box, shows: still ?? shows, scale };
      }
      if (left) rect.clip = left;
    }
    // a range and a file input are always in their content box, the
    // document drawing the rest of them (`styledField`): a file input has
    // no look of its own to give way, its edges are the page's in every
    // engine
    if (box.replaced === 'range') rect.range = rangeLook(box, scale, partOf);
    if (box.replaced === 'checkbox' && isSwitch(box.el)) {
      rect.switchFlow = gaugeFlow(box.style.writingMode, box.style.direction);
    }
    if (box.replaced === 'gauge') {
      const flow = gaugeFlow(box.style.writingMode, box.style.direction);
      rect.gauge =
        flow === 'row' ? gaugeOf(box.el) : { ...gaugeOf(box.el), flow };
    }
    if (
      rect.range ||
      box.replaced === 'file' ||
      styledField(box.replaced, box.style)
    ) {
      const content = onPage(box, {
        x: box.contentX,
        y: box.contentY,
        width: box.contentWidth,
        height: box.contentHeight,
      });
      // a text field's `text-indent` starts its one line that far in, which
      // its widget, setting the line where it is mounted, has from a box
      // that starts there: what a field's padding at its start does, as the
      // engines draw the one as the other. A negative one is the page
      // hiding its text, which the widget's own clip does not reach, and is
      // left as it is.
      if (box.replaced === 'input' && !turn) {
        const indent = fieldIndent(box.style, content.width);
        if (indent > 0) {
          if (box.style.direction !== 'rtl') content.x += indent;
          content.width = Math.max(0, content.width - indent);
        }
      }
      if (fonts && !turn) {
        const over = fieldOverflow(box, fonts, scale);
        content.y -= over;
        content.height += 2 * over;
      }
      rect.bare = {
        ...content,
        color: box.style.color,
        ...(box.style.textFillColor !== null && {
          fill: inkColor(box.style.textFillColor, box.style.color),
        }),
        ...(box.replaced === 'textarea' &&
          fonts && { lineHeight: widgetLineHeight(fonts, box.style) }),
        fontFamily: box.style.fontFamily,
        fontSize: box.style.fontSize,
        ...(box.replaced === 'select' && {
          chevron: box.style.appearance !== 'none',
        }),
      };
    }
    if (box.replaced === 'select' && !rect.bare) rect.ink = box.style.color;
    if (
      !rect.bare &&
      (box.replaced === 'input' || box.replaced === 'textarea') &&
      (box.horizontalExtra || box.verticalExtra)
    ) {
      const { x, y, width, height } = onPage(box, {
        x: box.contentX,
        y: box.contentY,
        width: box.contentWidth,
        height: box.contentHeight,
      });
      rect.inset = {
        top: y - rect.y,
        right: rect.x + rect.width - x - width,
        bottom: rect.y + rect.height - y - height,
        left: x - rect.x,
      };
      // a text area scrolls, and its text runs on into the padding at its
      // end (WPT's textarea-padding-bend-overlaps-content)
      if (box.replaced === 'textarea') {
        const mode = box.style.writingMode;
        if (mode === 'horizontal-tb') rect.inset.bottom = 0;
        else if (mode === 'vertical-rl' || mode === 'sideways-rl') {
          rect.inset.left = 0;
        } else rect.inset.right = 0;
        // and where the lines have no room at all, what is in them runs past
        // their end into the padding there, which the widget would cut (WPT's
        // textarea-padding-iend-overlaps-content)
        const down = mode !== 'horizontal-tb';
        if ((down ? height : width) < 1) {
          const back =
            (box.style.direction === 'rtl') !== (mode === 'sideways-lr');
          rect.inset[
            down ? (back ? 'top' : 'bottom') : back ? 'left' : 'right'
          ] = 0;
        }
      }
    }
    if (
      placeholderOf &&
      (box.replaced === 'input' || box.replaced === 'textarea') &&
      attr(box.el, 'placeholder')
    ) {
      const placeholder = placeholderOf(box.el, box.style);
      if (placeholder) rect.placeholderColor = placeholderInk(placeholder);
    }
    // its corner, over the widget as the document's own is over what it
    // scrolls: from the padding's edge, which a widget in the content box
    // stops short of
    const how =
      box.replaced === 'textarea' && !turn && resizesOf(box, box.style);
    if (how && (how.x || how.y) && box.style.visibility === 'visible') {
      const { x, y, width, height } = cornerOf(box, how.left, scale);
      const from = rect.bare ?? rect;
      rect.corner = {
        left: how.left,
        side: how.left ? x - from.x : from.x + from.width - x - width,
        bottom: from.y + from.height - y - height,
        width,
        height,
        cursor: cornerCursor(how),
        dark: box.style.colorScheme === 'dark',
      };
    }
    // a sticky box's offset is across and down the page, which a flow's
    // turn is not: one in a vertical flow is told again as it is painted
    const held = turn ? null : heldShift(tree, box);
    if (!turn && !held) {
      const anchor = (rect.clip && !clipsItself(box) && clipperOf(box)) || box;
      const at = anchor.el && !anchor.pseudo ? anchor : box;
      rect.follow = { element: at.el!, x: at.x, y: at.y };
    }
    let told = rect;
    if (held) {
      told = heldAtRest(rect, held);
      if (told.bare) told.bare = shiftedBack(told.bare, held);
      if (told.cuts?.clip) {
        told.cuts = { clip: shiftedBack(told.cuts.clip, held) };
      }
    }
    if (cut) {
      // where the widget is put, with the pane where it is now
      const at = rect.bare ?? rect;
      const clip = rect.cuts!.clip;
      const port = clip
        ? between(clip, grown(at, RING_REACH * scale))
        : { x: at.x, y: at.y, width: at.width, height: at.height };
      CONTROL_CUTS.set(told, { ...cut, port, by: held });
    }
    out.push(told);
  }
  return out;
}

/**
 * Something's rect with how far the sticky boxes around it hold it taken
 * out, and its `clip` with it, for what is mounted to be told where the
 * flow has it (`ControlRect.held`).
 */
export function heldAtRest<R extends Rect & { clip?: Rect; held?: true }>(
  rect: R,
  by: { x: number; y: number },
): R {
  return {
    ...shiftedBack(rect, by),
    held: true,
    ...(rect.clip && { clip: shiftedBack(rect.clip, by) }),
  };
}

/** What the pointer shows over a control: its computed `cursor`, and where
 *  that is `auto` what a browser shows there, an I-beam over what takes text
 *  and the arrow over the rest. */
function shownCursor(cursor: string | null, kind: ReplacedKind): string {
  const keyword = cursorKeyword(cursor);
  if (keyword !== 'auto') return keyword;
  return kind === 'input' || kind === 'textarea' ? 'text' : 'default';
}

/** What a range's widget is told of it. */
/** What a file input's button takes from its `::file-selector-button`. */
export interface ButtonLook {
  backgroundColor?: string;
  color?: string;
  borderColor?: string;
  borderWidth?: number;
}

/** A file input's button's cursor and, where the page styled its
 *  `::file-selector-button` with a background or a border, its look. */
function fileButton(
  part: ComputedStyle | null,
  style: ComputedStyle,
  scale: number,
): Pick<ControlRect, 'buttonCursor' | 'buttonLook'> {
  const own = part ?? style;
  const out: Pick<ControlRect, 'buttonCursor' | 'buttonLook'> = {
    buttonCursor: shownCursor(own.cursor, 'file'),
  };
  if (!part) return out;
  const look: ButtonLook = {};
  if (part.backgroundColor) {
    look.backgroundColor = part.backgroundColor;
    look.color = part.color;
  }
  if (part.borderTopStyle !== 'none' && part.borderTopWidth > 0) {
    look.borderColor = part.borderTopColor;
    look.borderWidth = part.borderTopWidth / (scale || 1);
  }
  if (look.backgroundColor || look.borderColor) out.buttonLook = look;
  return out;
}

function rangeLook(box: Box, scale: number, partOf?: PartStyles): RangeLook {
  const el = box.el!;
  const { style } = box;
  const vertical = verticalMode(style.writingMode);
  const upward = style.writingMode === 'sideways-lr';
  const flipped = (style.direction === 'rtl') !== upward;
  const thumb = partOf?.(el, style, 'slider-thumb');
  const track = partOf?.(el, style, 'slider-track');
  const look = {
    line: rangeLine(el),
    vertical,
    flipped,
    leftRaises: vertical ? upward : flipped,
    ...(thumb?.appearance === 'none' && { thumb: rangePart(thumb, scale) }),
    ...(track
      ? { track: rangePart(track, scale) }
      : style.appearance === 'none' && { track: {} }),
  };
  return {
    ...look,
    key: JSON.stringify([look, controlValue(el, typedText)]),
  };
}

/** A range's thumb's or track's style, or a file input's button's
 *  (`Cascade.partStyle`). */
/** Whether a number field has spin buttons: one a user can change, which
 *  neither `appearance: textfield` or `none` on the field nor a rule for its
 *  `::-webkit-inner-spin-button` takes them from, as most design systems'
 *  sheets do. */
function spins(
  el: Element,
  style: ComputedStyle,
  partOf?: PartStyles,
): boolean {
  if (isDisabled(el) || attr(el, 'readonly') !== undefined) return false;
  if (style.appearance === 'none' || style.appearanceText === 'textfield') {
    return false;
  }
  const part = partOf?.(el, style, 'spin-button');
  return !(
    part &&
    (part.appearance === 'none' ||
      part.display === 'none' ||
      part.visibility !== 'visible' ||
      part.opacity === 0)
  );
}

type PartStyles = (
  el: Element,
  style: ComputedStyle,
  part: WidgetPart,
) => ComputedStyle | null;

/** What a range's thumb or track draws, as its rules leave it: a page sets
 *  each in a flat colour and a radius, nearly always. An image is not drawn,
 *  and a gradient is drawn as the one colour it comes to on average
 *  (`gradientInk`), since a slot takes a colour: a thumb the page gives a
 *  gradient on `:focus` is there, and not gone. */
function rangePart(style: ComputedStyle, scale: number): RangePart {
  if (style.display === 'none' || style.visibility !== 'visible') {
    return { width: 0, height: 0 };
  }
  const px = (length: ComputedStyle['width']): number | undefined =>
    typeof length === 'number' ? length / scale : undefined;
  const [radius] = style.borderRadius;
  const width = px(style.width);
  const height = px(style.height);
  // a share of the box, the round thumb's `50%`, which a slot has no word for
  const round = typeof radius === 'object' && radius.pct >= 50;
  const shadow = drawnShadows(style.boxShadow)?.find((s) => !s.inset);
  // a `transform: translateY()` moves a thumb after Blink has put it at the
  // track's top, as its `margin-top` does, which is how a page centres one
  // (`translateY(calc(-50% + track / 2))`): percentages are of its own box
  const shiftY =
    style.transform &&
    typeof style.width === 'number' &&
    typeof style.height === 'number'
      ? matrixOf(style, style.width, style.height)[5] / scale
      : 0;
  const marginTop = (px(style.marginTop) ?? 0) + shiftY;
  return {
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
    ...(marginTop !== 0 && { marginTop }),
    ...((style.backgroundColor !== null || gradientInk(style) !== null) && {
      backgroundColor:
        style.backgroundColor !== null &&
        style.backgroundColor !== 'transparent'
          ? inkColor(style.backgroundColor, style.color)
          : (gradientInk(style) ??
            inkColor(style.backgroundColor ?? 'transparent', style.color)),
    }),
    ...(style.borderTopStyle !== 'none' && {
      borderWidth: style.borderTopWidth / scale,
      borderColor: inkColor(style.borderTopColor, style.color),
    }),
    ...(round
      ? { borderRadius: Math.min(width ?? 0, height ?? 0) / 2 }
      : typeof radius === 'number' && { borderRadius: radius / scale }),
    ...(shadow && {
      boxShadow: `${shadow.x / scale}px ${shadow.y / scale}px ${
        shadow.blur / scale
      }px ${shadow.spread / scale}px ${inkColor(shadow.color, style.color)}`,
    }),
    ...(style.opacity < 1 && { opacity: style.opacity }),
  };
}

/** A rect `by` back. A place worked out so is on a grid, since a box held
 *  at each step of a scroll is at the sum of those steps: what is left of
 *  it differs in its last bits, and two reports that differ are a render
 *  of the document (`sameRects`). */
export function shiftedBack<R extends Rect>(
  rect: R,
  by: { x: number; y: number },
): R {
  return { ...rect, x: onGrid(rect.x - by.x), y: onGrid(rect.y - by.y) };
}

const onGrid = (n: number): number => Math.round(n * 1024) / 1024;

/** How far into a control a box may reach and not be over it: the control
 *  is on whole pixels, and what is beside it in the flow starts at a
 *  fraction of one. */
const OVERLAP = 0.5;

/**
 * What of a control's widget shows past the boxes the document paints
 * after the control over it (`layersOver`), where they fill it with an
 * opaque background (`opaqueWithin`): a menu opened over a form, a
 * dialog's card. The widget is a node of its own over the document, and
 * drawn whole it came out over the menu, where the document draws the menu
 * over the field. A box across it from one side takes that band off it,
 * as a fixed header does a player's (`cutByFixed`); one that leaves no
 * rectangle of it hides it, with a clip of no area, which leaves it the
 * focus it has. A box wholly inside it — an icon a page puts in a field —
 * is drawn under the widget, as before, rather than hide the field, and so
 * is anything translucent, which the field would show through. Null where
 * nothing is over it.
 */
function uncovered(
  box: Box,
  shows: Rect,
  scale: number,
  shift: { x: number; y: number } | null,
  /** Asked of only the boxes the pane's scroll moves over the control
   *  (`moved`), or of all but those: fixed to the viewport, or in a
   *  sticky box it holds. Of all of them where left out. */
  only: { tree: BoxTree; moved: boolean } | null = null,
): Rect | null {
  const reach = {
    x: shows.x + OVERLAP,
    y: shows.y + OVERLAP,
    width: shows.width - 2 * OVERLAP,
    height: shows.height - 2 * OVERLAP,
  };
  if (!(reach.width > 0 && reach.height > 0)) return null;
  // a box fixed to the viewport is asked where the scroll draws it
  const fixedReach = shift && {
    ...reach,
    x: reach.x - shift.x,
    y: reach.y - shift.y,
  };
  const filled: Rect[] = [];
  for (const fill of only?.moved ? [] : inlineFillsAfter(box)) {
    const r = between(reach, framed.any ? onPage(box, fill) : fill);
    if (r.width > 0 && r.height > 0) filled.push(r);
  }
  for (const layer of layersOver(box, reach, fixedReach) ?? []) {
    if (seenThrough(layer)) continue;
    if (
      only &&
      only.moved !==
        (drawnAtViewport(layer) || heldShift(only.tree, layer) !== null)
    ) {
      continue;
    }
    const fixed = !!fixedReach && fixedToViewport(layer);
    const around = clipAround(layer, scale);
    const within = fixed ? fixedReach : reach;
    for (let r of opaqueWithin(
      layer,
      framed.any ? offPage(layer, within) : within,
    )) {
      if (framed.any) r = onPage(layer, r);
      if (around) r = between(around, r);
      if (fixed) r = { ...r, x: r.x + shift!.x, y: r.y + shift!.y };
      if (r.width > 0 && r.height > 0) filled.push(r);
    }
  }
  if (!filled.length) return null;
  let x0 = shows.x;
  let y0 = shows.y;
  let x1 = shows.x + shows.width;
  let y1 = shows.y + shows.height;
  // each is cut to the reach, so one that reaches past a side of the
  // control ends at the reach's
  for (const r of filled) {
    const rx1 = r.x + r.width;
    const ry1 = r.y + r.height;
    if (rx1 <= x0 + OVERLAP || r.x >= x1 - OVERLAP) continue;
    if (ry1 <= y0 + OVERLAP || r.y >= y1 - OVERLAP) continue;
    const left = r.x <= x0 + OVERLAP;
    const right = rx1 >= x1 - OVERLAP;
    const top = r.y <= y0 + OVERLAP;
    const bottom = ry1 >= y1 - OVERLAP;
    if (left && right && top && bottom) {
      return { x: shows.x, y: shows.y, width: 0, height: 0 };
    }
    if (left && right && top) y0 = ry1;
    else if (left && right && bottom) y1 = r.y;
    else if (top && bottom && left) x0 = rx1;
    else if (top && bottom && right) x1 = r.x;
    else if (!left && !right && !top && !bottom) continue;
    else return { x: shows.x, y: shows.y, width: 0, height: 0 };
  }
  if (x1 <= x0 || y1 <= y0) {
    return { x: shows.x, y: shows.y, width: 0, height: 0 };
  }
  if (
    x0 === shows.x &&
    y0 === shows.y &&
    x1 === shows.x + shows.width &&
    y1 === shows.y + shows.height
  ) {
    return null;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** What was found over a control (`uncovered`), and what of it showed
 *  when it was asked. */
export interface CoverAnswer {
  shows: Rect;
  left: Rect | null;
  /** The same of the boxes no scroll of the pane moves over it, where it
   *  was asked. */
  still?: Rect | null;
}

/** What a widget's cut windows are placed by (`ControlRect.cuts`), in
 *  device pixels, with the pane where the report found it. */
export interface ControlCut {
  box: Box;
  /** What of the control shows before the scroll moves anything over it. */
  shows: Rect;
  /** Where the widget's clip box is: `shows`, with the room for its ring. */
  port: Rect;
  /** How far a sticky box held the control then. */
  by: { x: number; y: number } | null;
  scale: number;
  /** What was last found over it, and with the pane where: asked once a
   *  scroll step, for the boxes that cut one widget. */
  asked?: { at: string; left: Rect | null };
}

/** By the rect each was reported with. */
export const CONTROL_CUTS = new WeakMap<ControlRect, ControlCut>();

/**
 * What of `shows` the boxes the pane's scroll moves over a control leave,
 * with the pane where it is now, `shift` from the document's top; null
 * where none is over it.
 */
export function coveredAsScrolled(
  tree: BoxTree,
  cut: ControlCut,
  shows: Rect,
  shift: { x: number; y: number } | null,
): Rect | null {
  return uncovered(cut.box, shows, cut.scale, shift, { tree, moved: true });
}

/** How far past its box a control's widget draws its focus ring, in CSS
 *  pixels. */
export const RING_REACH = 8;

function grown(rect: Rect, by: number): Rect {
  return {
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + 2 * by,
    height: rect.height + 2 * by,
  };
}

function sameRect(a: Rect, b: Rect): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

function meets(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** Whether a layer is seen through what is around it: faded, or drawn
 *  through a matrix or a filter, up to a box in the top layer. */
function seenThrough(layer: Box): boolean {
  if (layer.topLayer) return false;
  for (let at = layer.parent; at; at = at.topLayer ? null : at.parent) {
    if (at.style.opacity < 1 || !keepsOpaque(at.style.filter)) return true;
    // but a vertical flow's turn, which its rects are taken through
    if (placedMatrix(at) && !FRAME_ROOTS.has(at)) return true;
  }
  return false;
}

/**
 * The colour a field's widget draws its placeholder in: its
 * `::placeholder`'s, faded by the pseudo-element's opacity, which fades
 * the hint and nothing else of the field — Chrome's own sheet is the
 * colour and Firefox's was `opacity: 0.54`, so a page that sets one sets
 * the other back (`opacity: 1`, Tailwind's preflight). Its face, size and
 * weight are the field's: core's `<textinput>` lays the hint out in the
 * style it lays the value out in, and takes nothing else for it.
 */
function placeholderInk(style: ComputedStyle): string {
  return fadeColor(style.color, style.opacity);
}

type Rect = { x: number; y: number; width: number; height: number };

/**
 * Whether a control is cut to its own box: one the page gave an `overflow`
 * other than `visible`, as an inline block's content is cut (CSS 2.1
 * 11.1.1). A browser paints no control past its border box whatever its
 * `overflow` says, scaling a checkbox into a box a pixel square; a widget
 * has a size of its own, and is cut where the page said its box cuts. At
 * the border box, which the widget's own frame is drawn in. A text field is
 * left out: it cuts its own text, and a sheet that gives every `<textarea>`
 * `overflow: auto`, as normalize.css does, asks for nothing here.
 */
function clipsItself(box: Box): boolean {
  if (box.replaced === 'input' || box.replaced === 'textarea') return false;
  return box.style.overflowX !== 'visible' || box.style.overflowY !== 'visible';
}

/** A box's border box on the pixels it is drawn on. */
function pixelsOf(box: Rect): Rect {
  const x = Math.round(box.x);
  const y = Math.round(box.y);
  return {
    x,
    y,
    width: Math.round(box.x + box.width) - x,
    height: Math.round(box.y + box.height) - y,
  };
}

/** What two rectangles share, of no area where they share nothing. */
export function between(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

/**
 * What of a rectangle a clip shows, kept inside the clip where it shows
 * none: the box that scrolls the document reaches as far as a box mounted
 * beside it does, whatever cuts it, so a mount of what a scroll container
 * holds out of sight, at its own place, made the page that far taller —
 * up.com.au's canvases and its last link, in a `main` a viewport tall,
 * gave the page nine thousand pixels of nothing below it.
 */
export function shownBy(clip: Rect, rect: Rect): Rect {
  const shown = between(clip, rect);
  if (shown.width > 0 && shown.height > 0) return shown;
  const inside = (v: number, from: number, size: number) =>
    Math.min(Math.max(v, from), from + size);
  return {
    x: inside(shown.x, clip.x, clip.width),
    y: inside(shown.y, clip.y, clip.height),
    width: 0,
    height: 0,
  };
}

/** Whether a clip leaves a rectangle whole. */
export function covers(clip: Rect, rect: Rect): boolean {
  return (
    clip.x <= rect.x &&
    clip.y <= rect.y &&
    clip.x + clip.width >= rect.x + rect.width &&
    clip.y + clip.height >= rect.y + rect.height
  );
}

/**
 * Whether a field's box is the author's to draw: one whose border or
 * background the page set, to anything, or set to `appearance: none`,
 * which says so outright (`ComputedStyle.styledControl`). A browser drops a
 * field's native look for the author's then (CSS UI 4 7.2.1), and so does
 * this: the widget's frame and fill would hide the author's, and what they
 * would draw is the theme's rather than the page's.
 *
 * Who set them, not what to. `border: none; background: transparent` is a
 * page taking the frame off to draw the field in a box of its own — the
 * pill of joshwcomeau.com's newsletter form, a search bar's — and read as
 * values it was a field left alone, the palette's frame drawn inside the
 * page's box. And `appearance: none` is how a design system writes every
 * field it has — meetup.com's search pill holds two with no background,
 * only one of them with a border.
 *
 * A `<select>` is one too. A browser keeps its arrow when the page gave it a
 * border or a background (Blink's `menulist-button`), and leaves that out
 * as well at `appearance: none` — `BareField.chevron`.
 */
export function styledField(kind: ReplacedKind, style: ComputedStyle): boolean {
  if (
    kind !== 'input' &&
    kind !== 'textarea' &&
    kind !== 'select' &&
    kind !== 'gauge'
  ) {
    return false;
  }
  return style.styledControl;
}

/**
 * How full a `<meter>` or a `<progress>` is: a share of its bar, or null for
 * a progress bar with no `value`, which is working with no idea how far
 * along. A meter's region says which of its colours it is in: its optimum,
 * a region next to it, or one further (HTML 4.10.14).
 */
export interface Gauge {
  share: number | null;
  region?: 'optimum' | 'suboptimum' | 'even-less-good';
  /**
   * The way its bar fills on the page, from its inline start: across from
   * the left (`row`) or the right (`row-reverse`), down (`column`) or up
   * (`column-reverse`). A gauge in a vertical writing mode of its own runs
   * down the page, as all three engines draw it, from the top but in
   * `sideways-lr`, whose lines run up, and the other way where its
   * `direction` is `rtl`. Missing is `row`.
   */
  flow?: GaugeFlow;
}

export type GaugeFlow = 'row' | 'row-reverse' | 'column' | 'column-reverse';

/** The way a gauge of this writing mode and direction fills on the page
 *  (`Gauge.flow`). */
export function gaugeFlow(
  writingMode: ComputedStyle['writingMode'],
  direction: 'ltr' | 'rtl',
): GaugeFlow {
  const reversed = direction === 'rtl';
  if (!verticalMode(writingMode)) return reversed ? 'row-reverse' : 'row';
  const upward = writingMode === 'sideways-lr';
  return reversed !== upward ? 'column-reverse' : 'column';
}

/** How long a switch's track is, in boxes of a checkbox: about Safari's. */
const SWITCH_LENGTH = 1.8;

/** Whether a checkbox is a switch: it has a `switch` attribute (HTML
 *  4.10.5.1.15). */
export function isSwitch(el: Element): boolean {
  return attr(el, 'switch') !== undefined;
}

export function gaugeOf(el: Element): Gauge {
  const number = (name: string): number | null => {
    const raw = attr(el, name);
    if (raw === undefined || raw.trim() === '') return null;
    const n = Number(raw.trim());
    return Number.isFinite(n) ? n : null;
  };
  const within = (n: number, low: number, high: number) =>
    Math.min(high, Math.max(low, n));
  if (tagOf(el) === 'progress') {
    const value = number('value');
    if (value === null) return { share: null };
    const most = number('max');
    const max = most !== null && most > 0 ? most : 1;
    return { share: within(value, 0, max) / max };
  }
  const min = number('min') ?? 0;
  const max = Math.max(min, number('max') ?? 1);
  const value = within(number('value') ?? 0, min, max);
  const low = within(number('low') ?? min, min, max);
  const high = within(number('high') ?? max, low, max);
  const optimum = within(number('optimum') ?? (min + max) / 2, min, max);
  let region: Gauge['region'];
  if (optimum < low) {
    region =
      value <= low
        ? 'optimum'
        : value <= high
          ? 'suboptimum'
          : 'even-less-good';
  } else if (optimum > high) {
    region =
      value >= high
        ? 'optimum'
        : value >= low
          ? 'suboptimum'
          : 'even-less-good';
  } else {
    region = value >= low && value <= high ? 'optimum' : 'suboptimum';
  }
  return { share: max === min ? 0 : (value - min) / (max - min), region };
}

/** How wide an `<input type=file>` is, in the width of a digit. */
const FILE_WIDTH_CHARS = 34;

/** How long and how thick an `<input type=range>` is: Blink's, which Safari
 *  shares but for a pixel of thickness. */
const RANGE_LENGTH = 129;
const RANGE_THICKNESS = 16;

/**
 * The room a text area's `cols` and `rows` leave for classic scrollbars, in
 * the axes of its lines, as every engine leaves it: for the one down them
 * wherever its lines may scroll, whether or not they do yet, so that a line
 * of `cols` characters fits beside it, and for the one along them only where
 * it always shows or a word is let run past the end of a line, as
 * `wrap=off` lets it: Blink goes by `overflow-wrap`, and a `white-space` a
 * page sets leaves the area the height it was (WPT's
 * textarea-scrollbar-sizing-001 and textarea-always-preserves-spaces-001).
 */
function textAreaBars(
  style: ComputedStyle,
  bars: { thickness: number; thin: number },
): { along: number; down: number } {
  if (style.scrollbarWidth === 'none') return { along: 0, down: 0 };
  const size = style.scrollbarWidth === 'thin' ? bars.thin : bars.thickness;
  const vertical = style.writingMode !== 'horizontal-tb';
  const inline = vertical ? style.overflowY : style.overflowX;
  const block = vertical ? style.overflowX : style.overflowY;
  // `visible` is `auto` of a text area, which always clips what it holds
  const may = (o: string): boolean => o === 'auto' || o === 'visible';
  const wraps = style.overflowWrap !== 'normal';
  return {
    along: inline === 'scroll' || (may(inline) && !wraps) ? size : 0,
    down: block === 'scroll' || may(block) ? size : 0,
  };
}

/**
 * The size a control's box takes in the flow.
 *
 * An explicit `width`/`height` in the cascade wins — layout applies it after
 * this — so what is computed here is the *intrinsic* size: what the widget
 * would ask for. Text fields size from `size`/`cols`/`rows` the way HTML says
 * and from the font's own metrics otherwise, because a field measured in
 * pixels is the wrong size in every theme but the one it was measured in.
 */
export function measureControl(
  el: Element,
  kind: ReplacedKind,
  style: ComputedStyle,
  fonts: FontsLike | null,
  look: ControlChrome,
  /** The document's device pixels to a CSS one. */
  scale = 1,
  partOf?: PartStyles,
  /** The content width a text area `field-sizing: content` sizes is laid
   *  out at, which its lines wrap in: none for its natural size, which
   *  wraps them nowhere (`HtmlViewNode._fieldsWrapped`). */
  at?: number,
  /** How thick classic scrollbars are, where the document has them. */
  bars: { thickness: number; thin: number } | null = null,
): { width: number; height: number } {
  const em = style.fontSize;
  const ch = charWidth(style, fonts);
  const lineHeight = Math.round(em * 1.35);
  const padding = Math.round(em * 0.5);
  // The widget's own vertical chrome, so the reserved box and the mounted
  // widget agree rather than the widget overflowing the hole left for it.
  const chrome = look.controlPadY * 2 + look.controlBorder * 2;
  // what a control `field-sizing: content` sizes holds, which it is as
  // large as (CSS Basic UI 4, 5.1)
  const byContent = sizedByContent(el, kind, style);

  switch (kind) {
    case 'checkbox':
    case 'radio': {
      const box = Math.round(em * 0.95);
      // a switch is a track along its line, its thumb as thick as a box
      // (`isSwitch`), which `Builder._replaced` turns where it runs down
      if (kind === 'checkbox' && isSwitch(el)) {
        return { width: Math.round(box * SWITCH_LENGTH), height: box };
      }
      return { width: box, height: box };
    }
    // Blink's, in CSS pixels whatever its font, and the same way round
    // whichever way it runs: `Builder._replaced` turns one that runs down
    // the page
    case 'range': {
      const unit = scale * style.effectiveZoom;
      return {
        width: RANGE_LENGTH * unit,
        height: ownThickness(el, style, partOf) ?? RANGE_THICKNESS * unit,
      };
    }
    // thirty-four of the digit zero, as Blink's is, whatever it holds
    case 'file':
      return {
        width: Math.round(ch * FILE_WIDTH_CHARS),
        height: lineHeight + chrome,
      };
    case 'select': {
      // under size containment, as though it had no options: its arrow, and
      // its line (CSS Containment 2, 3.2)
      const empty = (style.contain & CONTAIN_SIZE) !== 0;
      // sized by its content, it is as wide as the option it shows, as
      // Chromium's is, and not its widest
      // the page's draws its line at its `line-height`, where it sets one,
      // as Blink's does: a drop-down at its native look sets none
      // (`AdjustMenuListStyle`)
      const styledLine =
        style.lineHeight === 'normal'
          ? lineHeight
          : Math.round(fieldLine(style, fonts));
      if (byContent && !empty) {
        const [option] = selectedOptions(el);
        const label = option
          ? transformText(optionShown(option), style.textTransform)
          : '';
        const text = textWidth(label, style, fonts, ch);
        if (styledField(kind, style)) {
          const arrow = Math.max(em * 1.6, 16 * scale + Math.ceil(em * 0.72));
          return {
            width: Math.ceil(text + (style.appearance === 'none' ? 0 : arrow)),
            height: styledLine,
          };
        }
        return {
          width: Math.ceil(text + padding * 2 + em + chrome),
          height: lineHeight + chrome,
        };
      }
      const widest = optionWidths(empty ? [] : optionsOf(el));
      // a select the page styled is its widest option and its arrow, and
      // the room around them is the page's: the arrow's is Blink's, some
      // 1.6em, or where it is more, what core's trigger takes for it, its
      // chevron as tall as the capitals and a gap either side of the
      // spacer before it
      if (styledField(kind, style)) {
        const text = empty ? 0 : (widestText(el, style, fonts) ?? ch * widest);
        const arrow = Math.max(em * 1.6, 16 * scale + Math.ceil(em * 0.72));
        return {
          width: Math.ceil(text + (style.appearance === 'none' ? 0 : arrow)),
          height: styledLine,
        };
      }
      // The room for the chevron is the widget's, not the document's, but
      // the document has to reserve it or the last letter of the widest
      // option sits under it.
      return {
        width: Math.max(
          Math.round(ch * widest + padding * 2 + em + chrome),
          Math.round(em * 6),
        ),
        height: lineHeight + chrome,
      };
    }
    // a field the author drew the box of is its text and no more, as a
    // browser's is: the room around it is the author's border and padding,
    // and its lines are as tall as its `line-height` makes them
    case 'textarea': {
      if (byContent) {
        const held = textAreaLines(el, style, fonts, look, scale, partOf, at);
        return { width: held.inner + held.frame, height: held.height };
      }
      // HTML's defaults, where it says none or none that is a number above
      // 0 (4.10.11): 20 characters of 2 lines
      const cols = numberAttr(el, 'cols') ?? 20;
      const rows = numberAttr(el, 'rows') ?? 2;
      const bar = bars ? textAreaBars(style, bars) : { along: 0, down: 0 };
      if (styledField(kind, style)) {
        return {
          width: Math.round(ch * cols) + bar.down,
          height: Math.round(fieldLine(style, fonts) * rows) + bar.along,
        };
      }
      return {
        width: Math.round(ch * cols + padding * 2 + chrome) + bar.down,
        height: Math.round(lineHeight * rows + chrome) + bar.along,
      };
    }
    case 'input': {
      // a date or a time is as wide as what it shows and its indicator,
      // as a browser's is, whatever its `size` (which applies to none of
      // them)
      const type = attr(el, 'type')?.trim().toLowerCase() ?? '';
      if (isDateFieldType(type)) {
        const shown = dateFieldWidth(el, type, style, fonts, ch);
        const glyph = Math.max(10, Math.min(18, Math.round(em / scale)));
        const inner = Math.ceil(shown + (glyph + DATE_INDICATOR_GAP) * scale);
        return styledField(kind, style)
          ? { width: inner, height: Math.round(fieldLine(style, fonts)) }
          : {
              width: Math.round(inner + DATE_FIELD_PAD * 2 * scale + chrome),
              height: lineHeight + chrome,
            };
      }
      // as wide as what it shows, and a caret where it shows nothing: its
      // value, its placeholder where it holds none
      if (byContent) {
        const shown = contentShown(el);
        // its placeholder in its `::placeholder`'s font, where it shows it,
        // and as tall as that sets a line where it is the larger
        const set = hintShown(el) ? hintStyle(el, style, partOf) : style;
        const inner = shown
          ? Math.ceil(textWidth(shown, set, fonts, ch))
          : caretWidth(style, scale);
        if (styledField(kind, style)) {
          const line = Math.max(
            entryLine(style, fonts),
            set === style ? 0 : entryLine(set, fonts),
          );
          return { width: inner, height: Math.round(line) };
        }
        const line = Math.max(
          lineHeight,
          set === style ? 0 : Math.round(set.fontSize * 1.35),
        );
        return {
          width: Math.round(inner + padding * 2 + chrome),
          height: line + chrome,
        };
      }
      const size = numberAttr(el, 'size') ?? 20;
      if (styledField(kind, style)) {
        return {
          width: Math.round(ch * size),
          height: Math.round(entryLine(style, fonts)),
        };
      }
      return {
        width: Math.round(ch * size + padding * 2 + chrome),
        height: lineHeight + chrome,
      };
    }
    default:
      return { width: 0, height: 0 };
  }
}

/**
 * What a text area holds comes to, in device pixels: its text, or its
 * placeholder where it holds nothing, in the font that is set in, its lines
 * wrapped at `at` — its content width — where that wraps (none for no
 * width), and at least a line, where the caret is. `inner` is its widest
 * line, or a caret, and `frame` and `height` take in what the palette's
 * widget draws round it, which a text area the page styled has none of.
 */
function textAreaLines(
  el: Element,
  style: ComputedStyle,
  fonts: FontsLike | null,
  look: ControlChrome,
  scale: number,
  partOf: PartStyles | undefined,
  at: number | undefined,
): {
  inner: number;
  frame: number;
  room: number;
  wraps: boolean;
  height: number;
} {
  const em = style.fontSize;
  const ch = charWidth(style, fonts);
  const lineHeight = Math.round(em * 1.35);
  const padding = Math.round(em * 0.5);
  const chrome = look.controlPadY * 2 + look.controlBorder * 2;
  const styled = styledField('textarea', style);
  const frame = styled ? 0 : padding * 2 + chrome;
  const shown = contentShown(el);
  // its placeholder in its `::placeholder`'s font, where it shows it
  const set = hintShown(el) ? hintStyle(el, style, partOf) : style;
  const line = Math.max(
    styled ? fieldLine(style, fonts) : lineHeight,
    set === style
      ? 0
      : styled
        ? fieldLine(set, fonts)
        : Math.round(set.fontSize * 1.35),
  );
  const lines = shown.split('\n');
  // as wide as its longest line, and a caret where it shows nothing
  const widest = Math.max(
    ...lines.map((text) => textWidth(text, set, fonts, ch)),
  );
  const inner = shown ? Math.ceil(widest) : caretWidth(style, scale);
  // and as tall as its lines, wrapped where they are laid out, unless what
  // they are set in keeps them whole: a `::placeholder` of `white-space:
  // nowrap` reaches past a text area's side
  const wraps = set.whiteSpace !== 'nowrap' && set.whiteSpace !== 'pre';
  const room = at === undefined || !wraps ? Infinity : Math.max(0, at - frame);
  let count = 0;
  for (const text of lines) {
    count += wrappedLines(text, room, set, fonts, ch);
  }
  // rounded up: the widget sets its lines that far apart, in a box of whole
  // pixels, and scrolls by what one rounded down leaves out
  return {
    inner,
    frame,
    room,
    wraps,
    height: Math.ceil(line * count) + (styled ? 0 : chrome),
  };
}

/**
 * How far what a text area holds reaches from its content box's corner,
 * across and down, in device pixels: its scrolling area, less its padding
 * (CSSOM View 6, `scrollWidth` and `scrollHeight`), which its box, which
 * holds nothing the layout knows of, cannot say. Its lines wrapped at its
 * content width `at`, as the widget wraps them, and at least a line, so an
 * empty text area a page made a pixel tall still scrolls a line, as one is
 * in every engine; and no wider than that width where its lines wrap.
 */
export function textAreaContent(
  el: Element,
  style: ComputedStyle,
  fonts: FontsLike | null,
  look: ControlChrome,
  scale: number,
  partOf: PartStyles | undefined,
  at: number,
): { width: number; height: number } {
  const held = textAreaLines(el, style, fonts, look, scale, partOf, at);
  const inner = held.wraps ? Math.min(held.inner, held.room) : held.inner;
  return { width: inner + held.frame, height: held.height };
}

/**
 * Where a press at a point would put a text area's caret, as an offset in
 * UTF-16 units into what it holds: its lines laid out as its widget sets
 * them, wrapped at `at`, its content width, and spaced by its line. `x` and
 * `y` are device pixels from its content box's corner. A page's script asks
 * this of a text area it has just put in, before any widget is mounted over
 * it to answer (`caretPositionFromPoint`, WPT's
 * shadow-dom/Document-caretPositionFromPoint). Null where there are no fonts
 * to lay it out with.
 */
export function textAreaIndexAt(
  el: Element,
  style: ComputedStyle,
  fonts: FontsLike | null,
  look: ControlChrome,
  x: number,
  y: number,
  at: number,
): number | null {
  if (!fonts) return null;
  const em = style.fontSize;
  const styled = styledField('textarea', style);
  const padding = Math.round(em * 0.5);
  const chrome = look.controlPadY * 2 + look.controlBorder * 2;
  // the palette's widget sets its text inside its padding and its frame,
  // which a text area the page styled draws itself
  const insetX = styled ? 0 : padding + chrome / 2;
  const insetY = styled ? 0 : chrome / 2;
  const line = styled ? fieldLine(style, fonts) : Math.round(em * 1.35);
  const wraps = style.whiteSpace !== 'nowrap' && style.whiteSpace !== 'pre';
  const room = wraps ? Math.max(0, at - insetX * 2) : Infinity;
  const held = controlValue(el, typedText);
  const value = typeof held === 'string' ? held : '';
  const run = runOf(style);
  let row = Math.max(0, Math.floor((y - insetY) / Math.max(line, 1)));
  let base = 0;
  for (const text of value.split('\n')) {
    if (!text) {
      if (row === 0) return base;
      row--;
      base += 1;
      continue;
    }
    let layout;
    try {
      layout = fonts.layout(
        [{ text, ...run }],
        run,
        room === Infinity ? {} : { maxWidth: room, overflowWrap: 'break-word' },
      );
    } catch {
      return null;
    }
    const lines = layout.lines;
    if (row < lines.length) {
      const hit = lines[row];
      const point = layout.indexAt(x - insetX, hit.y + hit.height / 2);
      const offsets = codeUnitOffsets(text);
      return base + offsets[Math.max(0, Math.min(point, offsets.length - 1))];
    }
    row -= Math.max(1, lines.length);
    base += text.length + 1;
  }
  return value.length;
}

/**
 * How thick the page's rules make a range, in device pixels, or null where
 * they leave it the widget's. Blink's box holds its track and the track its
 * thumb, so it is as thick as the track says, and else, at `appearance: none`,
 * as the thumb and its margins are where a rule draws the thumb. These are
 * Chromium's answers, and at `appearance: auto` it reads only the track: a
 * thumb's size comes to nothing there but for its margins, which are left out.
 */
function ownThickness(
  el: Element,
  style: ComputedStyle,
  partOf?: PartStyles,
): number | null {
  if (!partOf) return null;
  const down = verticalMode(style.writingMode);
  const across = down ? 'width' : 'height';
  const trackStyle = partOf(el, style, 'slider-track');
  const track = trackStyle?.[across];
  // the box holds the track's margin box (Chromium: a 3px track with 12px
  // margins above and below makes a 27px range)
  if (typeof track === 'number') {
    const margins = down
      ? [trackStyle!.marginLeft, trackStyle!.marginRight]
      : [trackStyle!.marginTop, trackStyle!.marginBottom];
    return margins.reduce<number>(
      (sum, m) => sum + (typeof m === 'number' ? m : 0),
      track,
    );
  }
  if (style.appearance !== 'none') return null;
  const thumb = partOf(el, style, 'slider-thumb');
  if (thumb?.appearance !== 'none') return null;
  const sides = down
    ? [thumb.width, thumb.marginLeft, thumb.marginRight]
    : [thumb.height, thumb.marginTop, thumb.marginBottom];
  return sides.reduce<number>(
    (sum, length) => sum + (typeof length === 'number' ? length : 0),
    0,
  );
}

/**
 * The line a field the page draws sets its text on: its `line-height`, and
 * at `normal` its face's own, as a browser's text field is a line box of
 * its font (Blink's inner editor). The widget's frame is measured round a
 * line of its own, which the palette's field keeps.
 */
function fieldLine(style: ComputedStyle, fonts: FontsLike | null): number {
  if (fonts) return lineHeightOf(fonts, style);
  if (style.lineHeight === 'normal') return style.fontSize * 1.2;
  return style.lineHeightIsLength
    ? style.lineHeight
    : style.lineHeight * style.fontSize;
}

/**
 * A single-line text field's line: its `line-height`, but no less than
 * `normal` (HTML 15.5.x, the text entry widgets' rendering: a smaller
 * `line-height` is used as `normal`; WPT's input-line-height), as every
 * engine draws it.
 */
function entryLine(style: ComputedStyle, fonts: FontsLike | null): number {
  const own = fieldLine(style, fonts);
  if (style.lineHeight === 'normal') return own;
  const normal = fieldLine(
    { ...style, lineHeight: 'normal', lineHeightIsLength: false },
    fonts,
  );
  return Math.max(own, normal);
}

/** The line height a single-line text field is set at, where that is more
 *  than its own, and null where it is its own or the element is none. */
export function usedEntryLine(
  el: Element,
  style: ComputedStyle,
  fonts: FontsLike | null,
): number | null {
  if (tagOf(el) !== 'input') return null;
  const type = (attr(el, 'type') ?? 'text').trim().toLowerCase();
  if (NOT_TEXT_ENTRY.has(type)) return null;
  const line = entryLine(style, fonts);
  return line > fieldLine(style, fonts) ? line : null;
}
const NOT_TEXT_ENTRY = new Set([
  'hidden',
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
  'range',
  'color',
  'checkbox',
  'radio',
  'file',
  'submit',
  'image',
  'reset',
  'button',
]);

/** The text fields `field-sizing: content` sizes by what they hold: those
 *  a user types a line in (HTML 4.10.5.1), a date's and a time's being a
 *  row of segments of their own (`date-fields.ts`). */
const CONTENT_SIZED_TYPES = new Set([
  'text',
  'search',
  'tel',
  'url',
  'email',
  'password',
  'number',
]);

/** A text field's `text-indent` in device pixels, a percentage of its
 *  content width. */
function fieldIndent(style: ComputedStyle, width: number): number {
  const indent = style.textIndent;
  if (typeof indent === 'number') return indent;
  if (indent === 'auto') return 0;
  return resolve(indent, width);
}

/**
 * How far past its content box a one-line field's text is drawn, above and
 * below, in device pixels: where the box is shorter than its line, `height:
 * 30px; padding: 10px` around 16px text, the line runs into the padding on
 * both sides, as every engine draws it, up to the field's border. A widget
 * the content box tall cut the letters to what was left between the
 * paddings (WPT's input-scrollable-region-001). All of the smaller of them,
 * since core centres a line by its capitals and not by its height, and so
 * says how far it reaches either way; as far on both sides, and whole
 * logical pixels, which a widget is placed on, so that the line stays
 * centred where it was.
 */
export function fieldOverflow(
  box: Box,
  fonts: FontsLike,
  scale: number,
): number {
  if (box.replaced !== 'input') return 0;
  // a line a fraction of a pixel over its box has no ink there
  const over = naturalLineHeight(fonts, box.style) - box.contentHeight;
  if (over < scale) return 0;
  return Math.floor(Math.min(box.padTop, box.padBottom) / scale) * scale;
}

/**
 * Whether a control is as large as what it holds (CSS Basic UI 4, 5.1,
 * `field-sizing: content`): a text field, a text area or a drop-down box.
 * The rest are sized as they were: a button is its label's size already,
 * and a box, a range or a date's segments hold no text of the user's.
 */
export function sizedByContent(
  el: Element,
  kind: ReplacedKind,
  style: ComputedStyle,
): boolean {
  if (style.passive['field-sizing'] !== 'content') return false;
  if (kind === 'textarea' || kind === 'select') return true;
  return kind === 'input' && CONTENT_SIZED_TYPES.has(inputType(el));
}

/** What a text control sized by its content is as large as: what it holds,
 *  a password's as the bullets its widget draws, or its placeholder where
 *  it holds nothing, whose line breaks only a text area's keeps. */
function contentShown(el: Element): string {
  const value = controlValue(el, typedText);
  const area = tagOf(el) === 'textarea';
  if (!value) {
    const hint = attr(el, 'placeholder') ?? '';
    return area ? hint.replace(/\r\n?/g, '\n') : hint.replace(/[\r\n]/g, '');
  }
  return !area && inputType(el) === 'password'
    ? '\u2022'.repeat([...value].length)
    : value;
}

/** Whether a text control shows its placeholder: it holds nothing, and
 *  has one. */
function hintShown(el: Element): boolean {
  return !controlValue(el, typedText) && !!attr(el, 'placeholder');
}

/** How wide a one-line text field's text is, in device pixels, or null for
 *  any other control: what it scrolls in the inline axis of its content
 *  box, which it clips to there (CSSOM View 6, w3c/csswg-drafts#13502). A
 *  placeholder is none of it, as in Chromium. */
export function fieldTextWidth(
  el: Element,
  style: ComputedStyle,
  fonts: FontsLike | null,
): number | null {
  if (tagOf(el) !== 'input' || !CONTENT_SIZED_TYPES.has(inputType(el))) {
    return null;
  }
  const value = controlValue(el, typedText);
  if (!value) return 0;
  const text = contentShown(el);
  return textWidth(text, style, fonts, charWidth(style, fonts));
}

/** The style a control's placeholder is set in, its `::placeholder`'s, or
 *  the control's where no rule reaches it. */
function hintStyle(
  el: Element,
  style: ComputedStyle,
  partOf?: PartStyles,
): ComputedStyle {
  return partOf?.(el, style, 'placeholder') ?? style;
}

/** A caret's width, a CSS pixel, which is all an empty field sized by its
 *  content holds (Chromium's). */
function caretWidth(style: ComputedStyle, scale: number): number {
  return scale * style.effectiveZoom;
}

/** How wide a line of a field's text is set in its font, its spaces kept, as
 *  a field keeps them: an engine leaves out of a line's width the white
 *  space it ends on. */
function textWidth(
  text: string,
  style: ComputedStyle,
  fonts: FontsLike | null,
  ch: number,
): number {
  if (!text) return 0;
  const kept = text.replace(/ /g, '\u00a0');
  return widestOf([kept], style, fonts) ?? ch * [...text].length;
}

/** How many lines a line of a text area's text wraps to in `room`, as a
 *  text area breaks a word too long for its line (its `overflow-wrap`). */
function wrappedLines(
  text: string,
  room: number,
  style: ComputedStyle,
  fonts: FontsLike | null,
  ch: number,
): number {
  if (!text || textWidth(text, style, fonts, ch) <= room) return 1;
  if (!fonts) return Math.ceil((ch * [...text].length) / Math.max(room, ch));
  const run = runOf(style);
  // each space as wide as it is and a place to break after it, as the widget
  // lays `break-spaces` out: the spaces a line ends on hang otherwise
  const kept = style.breakSpaces ? text.replace(/ /g, '\u00a0\u200b') : text;
  try {
    const layout = fonts.layout([{ text: kept, ...run }], run, {
      maxWidth: room,
      overflowWrap: style.overflowWrap === 'normal' ? 'normal' : 'break-word',
    });
    return Math.max(1, layout.lines.length);
  } catch {
    return 1;
  }
}

/** The run a control's text is set in, in its font. */
function runOf(style: ComputedStyle) {
  return {
    family: style.fontFamily,
    size: style.fontSize,
    weight: style.fontWeight,
    style: style.fontStyle === 'normal' ? 'normal' : 'italic',
    stretch: style.fontStretch,
  } as const;
}

/** A `<select>`'s options, as the widget's item list. */
export function optionsOf(el: Element): { value: string; label: string }[] {
  return optionElements(el).map((option) => ({
    value: optionValue(option),
    label: optionShown(option),
  }));
}

/** Which option a `<select>` shows: the one it has selected, which is the
 *  first where none is marked (`selectedOptions`). */
export function selectedOption(el: Element): string | null {
  const [option] = selectedOptions(el);
  return option ? optionValue(option) : null;
}

function numberAttr(el: Element, name: string): number | null {
  const raw = attr(el, name);
  if (!raw) return null;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** How wide a `<select>`'s widest option is set in its font, or null
 *  where the engine sets no text. */
function widestText(
  el: Element,
  style: ComputedStyle,
  fonts: FontsLike | null,
): number | null {
  return widestOf(
    // a label's spaces take their room, one of spaces alone among them,
    // which an engine hangs at a line's end (WPT's option-label-whitespace-2)
    optionsOf(el).flatMap((option) =>
      option.label ? [option.label.replace(/ /g, '\u00a0')] : [],
    ),
    style,
    fonts,
  );
}

/** How wide the widest of `texts` is set in the element's font, or null
 *  with no fonts to set them in. */
function widestOf(
  texts: readonly string[],
  style: ComputedStyle,
  fonts: FontsLike | null,
): number | null {
  if (!fonts) return null;
  const run = runOf(style);
  // in the element's `text-transform`, as they are shown
  if (style.textTransform !== 'none') {
    texts = texts.map((text) => transformText(text, style.textTransform));
  }
  try {
    let widest = 0;
    for (const text of texts) {
      widest = Math.max(
        widest,
        fonts.layout([{ text, ...run }], run, {}).width,
      );
    }
    return widest;
  } catch {
    return null;
  }
}

/** Between a date field's segments and its indicator, and inside its frame
 *  either side: the widget's, in CSS pixels (`date-picker.ts`, and the
 *  palette field's padding in `widgets.ts`). */
const DATE_INDICATOR_GAP = 4;
const DATE_FIELD_PAD = 6;

/**
 * How wide a date field's segments are: the wider of what it shows empty
 * ("mm/dd/yyyy") and what it shows at its widest, in the runtime's locale.
 * Each segment and each piece between two is a text of its own in the
 * widget, rounded up as it is laid out, so they are measured so too: the
 * whole string set at once comes to a pixel or two less.
 */
function dateFieldWidth(
  el: Element,
  type: DateFieldType,
  style: ComputedStyle,
  fonts: FontsLike | null,
  ch: number,
): number {
  const { seconds, millis } = precisionOf(
    attr(el, 'step'),
    attr(el, 'value') ?? '',
  );
  const layout = fieldLayout(type, undefined, seconds, millis);
  const widest = widestValues(layout);
  let width = 0;
  for (const values of [{}, widest]) {
    let sum = 0;
    for (const part of layout.parts) {
      const text =
        'text' in part ? part.text : segmentText(part.segment, values, layout);
      sum += Math.ceil(widestOf([text], style, fonts) ?? ch * text.length);
    }
    width = Math.max(width, sum);
  }
  return width;
}

/** Segments as wide as they come: the longest month's name, the longer
 *  half of the day, and digits elsewhere. */
function widestValues(layout: FieldLayout): SegmentValues {
  const longest = (names: readonly string[]) =>
    names.reduce((at, name, i) => (name.length > names[at].length ? i : at), 0);
  return {
    year: 2000,
    month: layout.type === 'month' ? longest(layout.months) + 1 : 12,
    day: 28,
    week: 52,
    hour: layout.hour12 ? 12 : 23,
    minute: 59,
    second: 59,
    millisecond: 999,
    period: longest(layout.periods),
  };
}

function optionWidths(options: readonly { label: string }[]): number {
  let widest = 4;
  for (const option of options) widest = Math.max(widest, option.label.length);
  return widest;
}

/** The average advance of a digit in this style — the `ch` unit, measured
 *  rather than guessed, because `size="20"` in a proportional face is a very
 *  different width from 20 monospace cells. */
function charWidth(style: ComputedStyle, fonts: FontsLike | null): number {
  if (!fonts) return style.fontSize * 0.55;
  try {
    const font = fonts.match(style.fontFamily, {
      size: style.fontSize,
      weight: style.fontWeight,
      style: style.fontStyle,
    });
    // a face of one width is as wide a character as it is, where the
    // stand-in below is not near it (WPT's field-sizing-placeholder-stretch)
    const even = evenAdvance(style, fonts);
    if (even) return even;
    const metrics = font.metrics(style.fontSize);
    // No advance in the metrics slice, so the em box's height is the proxy
    // every UI toolkit uses for it.
    return (metrics.ascent + metrics.descent) * 0.5;
  } catch {
    return style.fontSize * 0.55;
  }
}

/** The advance of every character of a style's face, where they all have one,
 *  and 0 where they do not: kept by the fonts that set it, since a page asks
 *  it of each of its fields. */
function evenAdvance(style: ComputedStyle, fonts: FontsLike): number {
  let kept = EVEN_ADVANCES.get(fonts);
  if (!kept) EVEN_ADVANCES.set(fonts, (kept = new Map()));
  const key = `${style.fontFamily}|${style.fontSize}|${style.fontWeight}|${style.fontStyle}`;
  let even = kept.get(key);
  if (even === undefined) {
    const plain = { ...style, letterSpacing: 0, wordSpacing: 0 };
    const narrow = textWidth('iiii', plain, fonts, 0) / 4;
    const wide = textWidth('WWWW', plain, fonts, 0) / 4;
    even = Math.abs(wide - narrow) < 0.05 ? wide : 0;
    kept.set(key, even);
  }
  return even;
}

const EVEN_ADVANCES = new WeakMap<FontsLike, Map<string, number>>();

/** A field's `text-align` as its widget takes it: `start` is the widget's
 *  own, and so is a text field's `justify`, whose one line fills nothing. */
function fieldAlign(
  align: ComputedStyle['textAlign'],
  kind: ReplacedKind,
): ControlRect['textAlign'] {
  if (align === 'justify') return kind === 'textarea' ? align : undefined;
  return align === 'start' ? undefined : align;
}

/** Which of its scrollbars a text area's widget draws, where not both. */
function shownBars(style: ComputedStyle): Pick<ControlRect, 'scrollbar'> {
  const hides = (overflow: string): boolean =>
    overflow === 'hidden' || overflow === 'clip';
  if (style.scrollbarWidth === 'none') return { scrollbar: false };
  const x = !hides(style.overflowX);
  const y = !hides(style.overflowY);
  return x && y ? {} : { scrollbar: x ? 'x' : y ? 'y' : false };
}

/**
 * The colour a part's gradient comes to on average, over its stops, from the
 * bottom layer that is a gradient: the one the others are drawn over. Null
 * where the part has no gradient, or one with no stop this can read.
 */
function gradientInk(style: ComputedStyle): string | null {
  const layers = style.backgroundImages;
  if (!layers) return null;
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer || typeof layer === 'string' || !('stops' in layer)) continue;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    let n = 0;
    for (const stop of layer.stops) {
      const c = rgbaOf(inkColor(stop.color, style.color));
      if (!c) continue;
      r += c[0] * c[3];
      g += c[1] * c[3];
      b += c[2] * c[3];
      a += c[3];
      n += 1;
    }
    if (n === 0 || a === 0) continue;
    const to = (v: number) => Math.round((v / a) * 255);
    return `rgba(${to(r)}, ${to(g)}, ${to(b)}, ${(a / n).toFixed(3)})`;
  }
  return null;
}

/** An element's `accent-color` as an opaque `rgb()`, a colour core's
 *  palette reads, or undefined for `auto` and for what reads as none. */
export function accentOf(style: ComputedStyle): string | undefined {
  const written = style.passiveInherited['accent-color'];
  if (!written || written === 'auto') return undefined;
  const parsed = parseColor(written);
  if (!parsed) return undefined;
  const rgba = rgbaOf(inkColor(parsed, style.color));
  if (!rgba) return undefined;
  // a translucent one over the `Canvas` colour of the element's scheme, as
  // Chrome draws it whatever is behind the control (WPT's css-ui/
  // transparent-accent-color-001)
  const a = rgba[3];
  const ground = rgbaOf(browserSystemColor('canvas', style.colorScheme)) ?? [
    1, 1, 1, 1,
  ];
  const [r, g, b] = [0, 1, 2].map((i) =>
    Math.round((ground[i] * (1 - a) + rgba[i] * a) * 255),
  );
  return `rgb(${r}, ${g}, ${b})`;
}
