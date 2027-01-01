// Where an inline drawing's elements are, for a page's script.
//
// No box stands for what a drawing holds, so `getBBox`, `getCTM` and
// `getBoundingClientRect` have no layout to read: mermaid measures every
// label it places with `getBBox`, and svg-pan-zoom moves a drawing with
// `getCTM`. All of it is worked out here from the attributes (SVG 2, 8.10,
// and 4.6.8 for the box), and the host answers it as an op. What is asked of
// `<Html>` is `SvgMeasure`: the size of a run of text, and where the outermost
// `<svg>` was laid out.
import { Element, Text } from 'domhandler';
import type { AnyNode } from 'domhandler';

import { parseMath } from '../css/calc.js';
import { CLIP_PATH, GEOMETRY_OF } from '../css/shapes.js';
import { invert, mapPoint, multiply } from '../css/transform.js';
import type { Matrix } from '../css/transform.js';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SvgMeasure {
  text(
    el: Element,
    text: string,
  ): { width: number; ascent: number; descent: number };
  fontSize(el: Element): number;
  /** A path's `d` where a rule or its `style` declares one, which is over
   *  its attribute (SVG 2, 9.3.2): its path data, `''` for `none`; null
   *  where none does, and the attribute is the path. */
  pathData?(el: Element): string | null;
  /** What the rules, a `style` and CSS animations give a drawing's element
   *  now, as its drawing is drawn with it (`ShapeStyles.of`): a geometry
   *  property, or its whole transform. Null where they give it nothing. */
  shape?(el: Element): Readonly<Record<string, string>> | null;
  /** Where an outermost `<svg>` was laid out, in CSS pixels. */
  box(svg: Element): Box | null;
  /** Where an outermost `<svg>`'s content box, which its drawing is in, is
   *  drawn: its size as laid out, in CSS pixels, and the matrix from its
   *  corner to the document's coordinates through the CSS transforms of the
   *  boxes around it and its own, as `getScreenCTM` reads it. Null where
   *  none is laid out or a perspective draws it, which no matrix of the
   *  plane says, and `box` answers. */
  place?(svg: Element): SvgPlace | null;
  /** `place` for an outermost `<svg>` a `<foreignObject>` holds, in the
   *  object's user units from its corner; null for one in no object. */
  foreignPlace?(svg: Element): SvgPlace | null;
  /** Whether a style hides an element, and all it holds, from the drawing. */
  hidden(el: Element): boolean;
  /** An element's computed `pointer-events` and whether its `visibility` is
   *  `visible`: from its rules, its `style` and its attributes, inherited
   *  as each is. Absent, they are its attributes' and its `style`'s. */
  pointed?(el: Element): { events: string; visible: boolean } | null;
  /** What one of a relative unit comes to in an element's style, or the
   *  initial style's for none, in CSS pixels; null where there is none. */
  unit(el: Element | null, unit: string): number | null;
  /** The way an element's text runs where it is not across, by its
   *  `writing-mode`; null where it is. */
  flow?(el: Element): TextFlow | null;
  /** What `font-size-adjust` multiplies the size an element's text is set
   *  at by (CSS Fonts 5, 2.5), and nothing else its font size decides: 1
   *  where it does nothing. */
  adjust?(el: Element): number;
  /** What `letter-spacing` and `word-spacing` put after a character. */
  spacing?(el: Element, ch: string): number;
  /** The order a text's characters are drawn in from its line's start, an
   *  index each, by the bidi algorithm in the element's `direction`; null
   *  where it is the order they are written in. */
  order?(el: Element, text: string): number[] | null;
  /** The controls an element's `unicode-bidi` and `direction` put around
   *  its text (CSS Writing Modes 4, 2.4.2), null for `normal`. */
  controls?(el: Element): readonly [string, string] | null;
  /** An `<image>`'s natural size in CSS pixels, its sides null where it
   *  has none, or null where its image is not in. */
  imageSize?(el: Element): {
    width: number | null;
    height: number | null;
    ratio: number;
  } | null;
}

/** A line of text that does not run across (`SvgMeasure.flow`). */
export interface TextFlow {
  /** How far its line is turned from one that does, in degrees: 90 for one
   *  that runs down, -90 for `sideways-lr`'s, which runs up. */
  turn: number;
  /** Whether its text is set about its line's middle: `vertical-*`. */
  central: boolean;
  /** Whether a character stands upright in it. */
  upright(ch: string): boolean;
}

/** Where an outermost `<svg>`'s drawing is (`SvgMeasure.place`). */
export interface SvgPlace {
  matrix: Matrix;
  width: number;
  height: number;
}

/** The `<use>`s whose boxes are being worked out, which one that reaches
 *  itself finds itself among. */
const MEASURING_USES = new Set<Element>();

/** What a drawing holds and does not draw: it is drawn by what names it. */
const NEVER_DRAWN =
  /^(defs|symbol|clippath|mask|marker|pattern|lineargradient|radialgradient|filter|desc|title|metadata|style|script|view)$/;
/** The languages the reader reads, which `SvgView` matches a
 *  `systemLanguage` against: the runtime's, each and its language alone. */
let reads: string[] | null = null;
function languages(): readonly string[] {
  if (reads) return reads;
  const nav = (globalThis as { navigator?: { languages?: readonly string[] } })
    .navigator?.languages;
  const tags = nav?.length
    ? nav
    : [new Intl.DateTimeFormat().resolvedOptions().locale];
  const out = new Set<string>();
  for (const tag of tags) {
    out.add(tag.toLowerCase());
    out.add(tag.split('-')[0].toLowerCase());
  }
  return (reads = [...out]);
}
/** Whether an element's `systemLanguage` holds (SVG 2, 5.8.5), as
 *  `SvgView` reads it: one of its tags is a language the reader reads, or
 *  is that narrowed by a subtag, or the other way round. */
function languageHolds(el: Element): boolean {
  const value = attr(el, 'systemLanguage');
  if (value === undefined) return true;
  return value.split(',').some((t) => {
    const tag = t.trim().toLowerCase();
    return (
      !!tag &&
      languages().some(
        (l) => l === tag || tag.startsWith(`${l}-`) || l.startsWith(`${tag}-`),
      )
    );
  });
}
/** Whether what an element says of when it is drawn keeps it from being: its
 *  `systemLanguage`, or a `<switch>` around it that draws an earlier child
 *  (SVG 2, 5.8). */
function passedOver(el: Element): boolean {
  if (!languageHolds(el)) return true;
  const parent = el.parent;
  if (!(parent instanceof Element) || tag(parent) !== 'switch') return false;
  for (const child of parent.children) {
    if (child === el) return false;
    if (
      child instanceof Element &&
      languageHolds(child) &&
      attr(child, 'requiredExtensions') === undefined
    ) {
      return true;
    }
  }
  return false;
}

/** Whether an element is one nothing renders (SVG 2, w3c/svgwg#1018), which
 *  has a box of nothing, and is no focusable area. */
export function unrendered(el: Element, measure: SvgMeasure): boolean {
  for (let at: Element | null = el; at; at = at.parent as Element | null) {
    if (!(at instanceof Element) || isSvg(at)) return measure.hidden(el);
    if (passedOver(at)) return true;
    // what a `<use>` draws is drawn wherever it is kept
    if (NEVER_DRAWN.test(tag(at)) && !MEASURING_USES.size) return true;
  }
  return measure.hidden(el);
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const tag = (el: Element): string => el.name.toLowerCase();
/** What a page's SMIL animations set on an element now (`smil.ts`), by the
 *  attribute's name: what the attributes are read as here. `\u0000motion`
 *  is `<animateMotion>`'s matrix, applied after the element's transform. */
export const ANIMATED = new WeakMap<Element, Map<string, string>>();
/** A number that moves whenever a page's SMIL sets something new in
 *  `ANIMATED`: what an inline drawing's copy is made again for. */
export let animatedGeneration = 0;
/** How far a page zoomed and panned an outermost `<svg>` (SVG 2, 5.15.1,
 *  `currentScale` and `currentTranslate`): the scale, and the move in CSS
 *  pixels, over what its `viewBox` comes to. */
export const VIEW_ZOOMS = new WeakMap<
  Element,
  readonly [scale: number, x: number, y: number]
>();
/** `ANIMATED` was written to by a page's SMIL (`smil` op). */
export function animatedMoved(): void {
  animatedGeneration += 1;
}
const attr = (el: Element, name: string): string | undefined =>
  ANIMATED.get(el)?.get(name) ??
  el.attribs[name] ??
  el.attribs[name.toLowerCase()];
/** A geometry property of an element as it is drawn (SVG 2, 6.1): what SMIL
 *  sets on it, else what the rules and its `style` give it, over its
 *  attribute. `auto` where a style says so. */
function geometry(
  el: Element,
  name: string,
  measure: SvgMeasure,
): string | undefined {
  if (!GEOMETRY_OF[name]?.has(tag(el)) || ANIMATED.get(el)?.has(name)) {
    return attr(el, name);
  }
  const ruled = measure.shape?.(el);
  if (ruled) return ruled[name] ?? attr(el, name);
  const style = el.attribs.style;
  if (style?.includes(name)) {
    const said = ownProperty(el, name);
    if (said !== undefined) return said;
  }
  return attr(el, name);
}
const NUMBER = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
const numbers = (text: string | undefined): number[] =>
  (text?.match(NUMBER) ?? []).map(Number);
/** A length attribute, in user units: `em` of the font, a percentage of
 *  `percent`, and every other unit a pixel but those of absolute size. */
const UNITS: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
};
function length(
  raw: string | undefined,
  fontSize: number,
  percent: number,
  /** What one of a unit relative to something else comes to — `vh`,
   *  `vw`, `ch` and their kin — in user units, null where nothing says. */
  relative?: (unit: string) => number | null,
): number {
  if (raw === undefined) return 0;
  if (raw.includes('(')) {
    // a math function, which a style takes and an attribute (SVG 2, 6.1)
    const sum = parseMath(raw.trim(), (token) =>
      /[a-z]$/i.test(token) ? length(token, fontSize, percent, relative) : null,
    );
    if (sum === null || sum === 'auto') return 0;
    if (typeof sum === 'number') return sum;
    return (sum.pct / 100) * percent + (sum.px ?? 0);
  }
  const m =
    /^\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)([a-z%]*)\s*$/i.exec(raw);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === '%') return (n / 100) * percent;
  if (unit === 'em') return n * fontSize;
  if (unit === 'ex') return n * fontSize * 0.5;
  if (unit === 'rem') return n * (relative?.('rem') ?? 16);
  if (unit in UNITS) return n * UNITS[unit];
  return n * (relative?.(unit) ?? 1);
}

/** What `length` asks of an element's style for a relative unit: the
 *  nearest style up from the element, since a shape has none of its own,
 *  or the initial style's. */
const relativeTo =
  (el: Element, measure: SvgMeasure) =>
  (unit: string): number | null => {
    for (let at: Element | null = el; at;) {
      const px = measure.unit(at, unit);
      if (px !== null) return px;
      at = at.parent instanceof Element ? at.parent : null;
    }
    return measure.unit(null, unit);
  };

/** A `transform` in a `style` attribute: its value, up to the next
 *  declaration. */
const STYLE_TRANSFORM = /(?:^|;)\s*transform\s*:\s*([^;]*)/i;

/** An element's transform as it is drawn: the one a style or an animation
 *  gives it over its attribute (CSS Transforms 1, 12), as one list about
 *  the drawing's origin, or the attribute's (SVG 2's transform list). */
export function ownTransform(el: Element, measure?: SvgMeasure): Matrix {
  const ruled = ANIMATED.get(el)?.has('transform')
    ? undefined
    : measure?.shape?.(el)?.transform;
  // where no cascade says, the `transform` property its `style` sets, about
  // the origin a drawing's element starts with
  const inline =
    ruled ?? STYLE_TRANSFORM.exec(el.attribs.style ?? '')?.[1]?.trim();
  const text =
    inline !== undefined
      ? /^none$/i.test(inline)
        ? undefined
        : inline
      : attr(el, 'transform');
  const motion = ANIMATED.get(el)?.get('\u0000motion');
  if (!text && !motion) return IDENTITY;
  let out = IDENTITY;
  if (motion) {
    const n = numbers(motion);
    if (n.length === 6) out = [n[0], n[1], n[2], n[3], n[4], n[5]];
  }
  if (!text) return out;
  for (const [, name, args] of text.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const n = numbers(args);
    const rad = ((n[0] ?? 0) * Math.PI) / 180;
    let m: Matrix = IDENTITY;
    if (name === 'matrix' && n.length >= 6) {
      m = [n[0], n[1], n[2], n[3], n[4], n[5]];
    } else if (name === 'translate') m = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
    else if (name === 'scale') m = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
    else if (name === 'rotate') {
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      m = [c, s, -s, c, 0, 0];
      if (n.length >= 3) {
        const about: Matrix = [1, 0, 0, 1, n[1], n[2]];
        m = multiply(multiply(about, m), [1, 0, 0, 1, -n[1], -n[2]]);
      }
    } else if (name === 'skewX') m = [1, 0, Math.tan(rad), 1, 0, 0];
    else if (name === 'skewY') m = [1, Math.tan(rad), 0, 1, 0, 0];
    out = multiply(out, m);
  }
  return out;
}

/** The elements of `el`, in order. */
const kids = (el: Element): Element[] =>
  el.children.filter((k): k is Element => k instanceof Element);
const isSvg = (el: Element): boolean => tag(el) === 'svg';
/** The nearest `<svg>` above an element, or null. */
function viewportOf(el: Element): Element | null {
  for (let at = el.parent; at; at = at.parent) {
    if (!(at instanceof Element)) continue;
    if (isSvg(at)) return at;
    // what a `<foreignObject>` holds is HTML, and an `<svg>` in it is an
    // outermost one (SVG 2, 5.1.2), whose viewport is its own box
    if (tag(at) === 'foreignobject') return null;
  }
  return null;
}

/** The `<foreignObject>` an outermost `<svg>` is in, or null. */
function objectAround(svg: Element): Element | null {
  for (let at = svg.parent; at; at = at.parent) {
    if (!(at instanceof Element)) continue;
    if (tag(at) === 'foreignobject') return at;
    if (isSvg(at)) return null;
  }
  return null;
}

/** Where an outermost `<svg>`'s drawing is (`SvgMeasure.place`): one a
 *  `<foreignObject>` holds through the object's own screen CTM, from the
 *  object's corner. */
function placeOf(svg: Element, measure: SvgMeasure): SvgPlace | null {
  const object = objectAround(svg);
  if (!object) return measure.place?.(svg) ?? null;
  const inner = measure.foreignPlace?.(svg);
  const outer = inner && screenCtmOf(object, measure);
  const at = inner && bboxOf(object, measure);
  if (!inner || !outer || !at) return null;
  return {
    matrix: multiply(multiply(outer, [1, 0, 0, 1, at.x, at.y]), inner.matrix),
    width: inner.width,
    height: inner.height,
  };
}
/** Where a viewBox goes in a viewport (SVG 2, 8.9), and how it is fitted. */
function viewBoxFit(svg: Element, width: number, height: number): Matrix {
  const box = numbers(attr(svg, 'viewBox'));
  if (box.length < 4 || !(box[2] > 0) || !(box[3] > 0)) return IDENTITY;
  const [minX, minY, vw, vh] = box;
  const par = (attr(svg, 'preserveAspectRatio') ?? 'xMidYMid meet').trim();
  const [align, slice] = par.split(/\s+/);
  let sx = width / vw;
  let sy = height / vh;
  if (align !== 'none') {
    sx = sy = slice === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
  }
  const place = (key: string, room: number): number => {
    if (align === 'none' || align.includes(`${key}Min`)) return 0;
    return align.includes(`${key}Max`) ? room : room / 2;
  };
  const tx = place('x', width - vw * sx) - minX * sx;
  const ty = place('Y', height - vh * sy) - minY * sy;
  return [sx, 0, 0, sy, tx, ty];
}
/** What an `<svg>` adds to the coordinates of what it holds: where it is
 *  placed, nested in another, and its viewBox. */
function viewportMatrix(svg: Element, measure: SvgMeasure): Matrix {
  const outer = viewportOf(svg);
  const em = measure.fontSize(svg);
  if (!outer) {
    const box = placeOf(svg, measure) ?? measure.box(svg);
    const fit = viewBoxFit(svg, box?.width ?? 0, box?.height ?? 0);
    const zoom = VIEW_ZOOMS.get(svg);
    return zoom
      ? multiply([zoom[0], 0, 0, zoom[0], zoom[1], zoom[2]], fit)
      : fit;
  }
  const [pw, ph] = viewportSize(outer, measure);
  const rel = relativeTo(svg, measure);
  const width = length(attr(svg, 'width') ?? '100%', em, pw, rel);
  const height = length(attr(svg, 'height') ?? '100%', em, ph, rel);
  const x = length(geometry(svg, 'x', measure), em, pw, rel);
  const y = length(geometry(svg, 'y', measure), em, ph, rel);
  return multiply([1, 0, 0, 1, x, y], viewBoxFit(svg, width, height));
}
/** An `<svg>`'s size in the units of what it holds. */
function viewportSize(svg: Element, measure: SvgMeasure): [number, number] {
  const box = numbers(attr(svg, 'viewBox'));
  if (box.length >= 4) return [box[2], box[3]];
  const outer = viewportOf(svg);
  if (!outer) {
    const laid = placeOf(svg, measure) ?? measure.box(svg);
    return [laid?.width ?? 0, laid?.height ?? 0];
  }
  const [pw, ph] = viewportSize(outer, measure);
  const em = measure.fontSize(svg);
  const rel = relativeTo(svg, measure);
  return [
    length(attr(svg, 'width') ?? '100%', em, pw, rel),
    length(attr(svg, 'height') ?? '100%', em, ph, rel),
  ];
}

/** `getCTM`: from an element's user units to its viewport's. */
export function ctmOf(el: Element, measure: SvgMeasure): Matrix {
  if (isSvg(el)) return viewportMatrix(el, measure);
  let out = ownTransform(el, measure);
  for (let at = el.parent; at; at = at.parent) {
    if (!(at instanceof Element)) break;
    if (isSvg(at)) return multiply(viewportMatrix(at, measure), out);
    out = multiply(ownTransform(at, measure), out);
  }
  return out;
}
/** `getScreenCTM`: from an element's user units to the document's, which
 *  the facade makes the viewport's. Null where it is in no drawing laid out. */
export function screenCtmOf(el: Element, measure: SvgMeasure): Matrix | null {
  let out = ctmOf(el, measure);
  let svg = isSvg(el) ? el : viewportOf(el);
  while (svg) {
    const outer = viewportOf(svg);
    if (!outer) break;
    let up = IDENTITY;
    for (let at = svg.parent; at && at !== outer; at = at.parent) {
      if (at instanceof Element) up = multiply(ownTransform(at, measure), up);
    }
    out = multiply(multiply(viewportMatrix(outer, measure), up), out);
    svg = outer;
  }
  if (!svg) return null;
  const place = placeOf(svg, measure);
  if (place) return multiply(place.matrix, out);
  const box = measure.box(svg);
  return box ? multiply([1, 0, 0, 1, box.x, box.y], out) : null;
}

/** A number of path data's, which `23.` is not (`../path-data.ts`). */
const PATH_NUMBER = /[-+]?(?:\d*\.\d+|\d+(?![\d.]))(?:[eE][-+]?\d+)?/y;
/** Where a path of moves alone is, whose outline has no line of points. */
function firstMove(d: string): [number, number] | null {
  const at = /^[ \t\n\r\f]*[Mm][ \t\n\r\f]*/.exec(d);
  if (!at) return null;
  PATH_NUMBER.lastIndex = at[0].length;
  const x = PATH_NUMBER.exec(d);
  if (!x) return null;
  const comma = /[ \t\n\r\f]*,?[ \t\n\r\f]*/y;
  comma.lastIndex = x.index + x[0].length;
  comma.exec(d);
  PATH_NUMBER.lastIndex = comma.lastIndex;
  const y = PATH_NUMBER.exec(d);
  return y && [Number(x[0]), Number(y[0])];
}
/** A path's lines, each a flat list of points: curves cut fine enough for
 *  a box, and arcs each 15° (SVG 2, 9.3.8 and B.2.4); arcs `fine` times
 *  finer, and curves up to four. A length a dash pattern is laid along
 *  needs the finer: a circle's arcs cut at 15° come 0.3% short of its
 *  `<circle>`'s, and a `pathLength`'s dashes drift round it. */
/** The lines that are closed, whose ends are joined rather than capped: an
 *  open subpath whose ends meet has two caps there (SVG 2, 13.5.3). */
const CLOSED = new WeakSet<number[]>();

/** Whether a line of a shape's outline is closed (`CLOSED`). */
const closes = (el: Element, line: number[]): boolean =>
  tag(el) === 'path' ? CLOSED.has(line) : !/^(line|polyline)$/.test(tag(el));

/** Where a path's last subpath starts, which is all of one that draws
 *  nothing: its bounding box (SVG 2, 8.10). */
function lastMove(d: string): [number, number] | null {
  let at: [number, number] | null = null;
  pathLines(d, 1, (x, y) => (at = [x, y]));
  return at;
}

export function pathLines(
  d: string,
  fine = 1,
  moved?: (x: number, y: number) => void,
): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  let i = 0;
  const space = (): void => {
    while (i < d.length && /[\s,]/.test(d[i])) i += 1;
  };
  const number = (): number | null => {
    space();
    PATH_NUMBER.lastIndex = i;
    const m = PATH_NUMBER.exec(d);
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const flag = (): number | null => {
    space();
    const c = d[i];
    if (c !== '0' && c !== '1') return null;
    i += 1;
    return Number(c);
  };
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let controlX = 0;
  let controlY = 0;
  let previous = '';
  const to = (px: number, py: number): void => {
    line.push(px, py);
    x = px;
    y = py;
  };
  const cubic = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    ex: number,
    ey: number,
  ): void => {
    const [x0, y0] = [x, y];
    // one whose points are all one place is that place, to the last digit
    if (x1 === x0 && x2 === x0 && ex === x0 && y1 === y0) {
      if (y2 === y0 && ey === y0) return to(ex, ey);
    }
    const cuts = 24 * Math.min(fine, 4);
    for (let s = 1; s <= cuts; s += 1) {
      const t = s / cuts;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const e = t * t * t;
      to(a * x0 + b * x1 + c * x2 + e * ex, a * y0 + b * y1 + c * y2 + e * ey);
    }
  };
  const quadratic = (qx: number, qy: number, ex: number, ey: number): void => {
    const [x0, y0] = [x, y];
    const cuts = 16 * Math.min(fine, 4);
    for (let s = 1; s <= cuts; s += 1) {
      const t = s / cuts;
      const u = 1 - t;
      to(
        u * u * x0 + 2 * u * t * qx + t * t * ex,
        u * u * y0 + 2 * u * t * qy + t * t * ey,
      );
    }
  };
  const arc = (
    rx: number,
    ry: number,
    angle: number,
    large: number,
    sweep: number,
    ex: number,
    ey: number,
  ): void => {
    let a = Math.abs(rx);
    let b = Math.abs(ry);
    if (!a || !b) {
      to(ex, ey);
      return;
    }
    const phi = (angle * Math.PI) / 180;
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const dx = (x - ex) / 2;
    const dy = (y - ey) / 2;
    const px = cos * dx + sin * dy;
    const py = -sin * dx + cos * dy;
    const over = (px * px) / (a * a) + (py * py) / (b * b);
    if (over > 1) {
      a *= Math.sqrt(over);
      b *= Math.sqrt(over);
    }
    // one scaled up past what a float holds is as good as straight, which is
    // what every engine draws of it
    if (!(Math.max(a, b) < 1e19)) {
      to(ex, ey);
      return;
    }
    const top = a * a * b * b - a * a * py * py - b * b * px * px;
    const under = a * a * py * py + b * b * px * px;
    // scaled up to reach, it is half of an ellipse about the middle
    const root =
      over >= 1
        ? 0
        : (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top / under));
    const cx0 = (root * a * py) / b;
    const cy0 = (-root * b * px) / a;
    const cx = cos * cx0 - sin * cy0 + (x + ex) / 2;
    const cy = sin * cx0 + cos * cy0 + (y + ey) / 2;
    const from = Math.atan2((py - cy0) / b, (px - cx0) / a);
    let turn = Math.atan2((-py - cy0) / b, (-px - cx0) / a) - from;
    if (sweep && turn < 0) turn += Math.PI * 2;
    if (!sweep && turn > 0) turn -= Math.PI * 2;
    const steps = Math.max(
      1,
      Math.ceil(Math.abs(turn) / (Math.PI / 12 / fine)),
    );
    for (let s = 1; s <= steps; s += 1) {
      const t = from + (turn * s) / steps;
      const ux = a * Math.cos(t);
      const uy = b * Math.sin(t);
      to(cos * ux - sin * uy + cx, sin * ux + cos * uy + cy);
    }
    x = ex;
    y = ey;
  };
  // drawn up to its first error, the line under way included (SVG 2, 9.5.4)
  const finish = (): number[][] => {
    if (line.length > 2) lines.push(line);
    return lines;
  };
  let command = '';
  for (;;) {
    space();
    if (i >= d.length) break;
    if (/[a-zA-Z]/.test(d[i])) {
      command = d[i];
      i += 1;
    } else if (!command || command === 'z' || command === 'Z') break;
    const rel = command === command.toLowerCase();
    const X = rel ? x : 0;
    const Y = rel ? y : 0;
    switch (command.toLowerCase()) {
      case 'z':
        line.push(startX, startY);
        x = startX;
        y = startY;
        CLOSED.add(line);
        lines.push(line);
        line = [x, y];
        break;
      case 'm': {
        const a = number();
        const b = number();
        if (a === null || b === null) return finish();
        if (line.length > 2) lines.push(line);
        x = a + X;
        y = b + Y;
        startX = x;
        startY = y;
        moved?.(x, y);
        line = [x, y];
        command = rel ? 'l' : 'L';
        break;
      }
      case 'l': {
        const a = number();
        const b = number();
        if (a === null || b === null) return finish();
        to(a + X, b + Y);
        break;
      }
      case 'h': {
        const a = number();
        if (a === null) return finish();
        to(a + X, y);
        break;
      }
      case 'v': {
        const a = number();
        if (a === null) return finish();
        to(x, a + Y);
        break;
      }
      case 'c':
      case 's': {
        const smooth = command.toLowerCase() === 's';
        const a = smooth ? null : number();
        const b = smooth ? null : number();
        const c = number();
        const e = number();
        const f = number();
        const g = number();
        if (c === null || e === null || f === null || g === null)
          return finish();
        const cont = /[cs]/i.test(previous);
        const x1 = smooth ? (cont ? 2 * x - controlX : x) : a! + X;
        const y1 = smooth ? (cont ? 2 * y - controlY : y) : b! + Y;
        controlX = c + X;
        controlY = e + Y;
        cubic(x1, y1, controlX, controlY, f + X, g + Y);
        break;
      }
      case 'q':
      case 't': {
        const smooth = command.toLowerCase() === 't';
        const a = smooth ? null : number();
        const b = smooth ? null : number();
        const c = number();
        const e = number();
        if (c === null || e === null) return finish();
        const cont = /[qt]/i.test(previous);
        controlX = smooth ? (cont ? 2 * x - controlX : x) : a! + X;
        controlY = smooth ? (cont ? 2 * y - controlY : y) : b! + Y;
        quadratic(controlX, controlY, c + X, e + Y);
        break;
      }
      case 'a': {
        const rx = number();
        const ry = number();
        const angle = number();
        const large = flag();
        const sweep = flag();
        const ex = number();
        const ey = number();
        if (
          rx === null ||
          ry === null ||
          angle === null ||
          large === null ||
          sweep === null ||
          ex === null ||
          ey === null
        ) {
          return finish();
        }
        arc(rx, ry, angle, large, sweep, ex + X, ey + Y);
        break;
      }
      default:
        return finish();
    }
    previous = command;
  }
  return finish();
}

/** A shape's outline, as lines of points in its user units. */
export function shapeLines(
  el: Element,
  measure: SvgMeasure,
  /** How much finer than a box needs a path's curves are cut. */
  fine = 1,
): number[][] {
  const em = measure.fontSize(el);
  const svg = viewportOf(el);
  const [pw, ph] = svg ? viewportSize(svg, measure) : [0, 0];
  const rel = relativeTo(el, measure);
  const across = (name: string): number =>
    length(geometry(el, name, measure), em, pw, rel);
  const down = (name: string): number =>
    length(geometry(el, name, measure), em, ph, rel);
  /** How many lines a quarter of an ellipse is cut into, as `pathLines`
   *  cuts an arc from `fine` 4 up. */
  const quarter = Math.ceil(6 * Math.max(4, fine));
  const ring = (cx: number, cy: number, rx: number, ry: number): number[] => {
    const out: number[] = [];
    for (let s = 0; s <= 4 * quarter; s += 1) {
      const t = (s / quarter) * (Math.PI / 2);
      out.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t));
    }
    return out;
  };
  const given = (name: string): boolean => {
    const v = (geometry(el, name, measure) ?? '').trim();
    return v !== '' && v.toLowerCase() !== 'auto' && !v.startsWith('-');
  };
  switch (tag(el)) {
    case 'path':
      return pathLines(measure.pathData?.(el) ?? attr(el, 'd') ?? '', fine);
    case 'rect': {
      // a negative size is an error, so `auto`, which for a rectangle is 0
      // (SVG 2, 10.2): a rectangle not drawn
      const [x, y, w, h] = [
        across('x'),
        down('y'),
        Math.max(0, across('width')),
        Math.max(0, down('height')),
      ];
      // a radius that is `auto`, none or negative is the other one, and each
      // no more than half its side (SVG 2, 10.2)
      const radius = given('rx') ? across('rx') : given('ry') ? down('ry') : 0;
      const other = given('ry') ? down('ry') : given('rx') ? across('rx') : 0;
      const rx = Math.min(radius, w / 2);
      const ry = Math.min(other, h / 2);
      if (!(rx > 0 && ry > 0)) {
        return [[x, y, x + w, y, x + w, y + h, x, y + h, x, y]];
      }
      // from the end of its first corner on round, each corner a quarter of
      // an ellipse
      const out = [x + rx, y];
      [
        [x + w - rx, y + ry, -1],
        [x + w - rx, y + h - ry, 0],
        [x + rx, y + h - ry, 1],
        [x + rx, y + ry, 2],
      ].forEach(([cx, cy, from]) => {
        for (let s = 0; s <= quarter; s += 1) {
          const t = (from + s / quarter) * (Math.PI / 2);
          out.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t));
        }
      });
      return [out];
    }
    case 'circle': {
      const r = Math.max(
        0,
        length(
          geometry(el, 'r', measure),
          em,
          Math.hypot(pw, ph) / Math.SQRT2,
          rel,
        ),
      );
      return [ring(across('cx'), down('cy'), r, r)];
    }
    case 'ellipse': {
      // a radius that is `auto`, none or negative is the other one (SVG 2,
      // 10.4)
      const rx = given('rx') ? across('rx') : given('ry') ? down('ry') : 0;
      const ry = given('ry') ? down('ry') : given('rx') ? across('rx') : 0;
      const [a, b] = [Math.max(0, rx), Math.max(0, ry)];
      return [ring(across('cx'), down('cy'), a, b)];
    }
    case 'line':
      return [[across('x1'), down('y1'), across('x2'), down('y2')]];
    case 'polyline':
    case 'polygon': {
      const text = attr(el, 'points') ?? '';
      // one in error before its first number is of no points
      const points = /^\s*[-+.\d]/.test(text) ? numbers(text) : [];
      if (points.length < 2) return [];
      // an odd number at its end is left out (SVG 2, 10.7)
      if (points.length % 2) points.pop();
      if (tag(el) === 'polygon') points.push(points[0], points[1]);
      return [points];
    }
    default:
      return [];
  }
}

/** The size a `<rect>`, an `<image>` or a `<foreignObject>` is drawn at, in
 *  its user units: one that is `auto` or in error is a rectangle's 0. */
export function shapeSize(el: Element, measure: SvgMeasure): [number, number] {
  if (tag(el) !== 'rect') {
    const box = bboxOf(el, measure);
    if (box) return [box.width, box.height];
  }
  const svg = viewportOf(el);
  const [pw, ph] = svg ? viewportSize(svg, measure) : [0, 0];
  const em = measure.fontSize(el);
  const rel = relativeTo(el, measure);
  const side = (name: string, of: number): number =>
    Math.max(0, length(geometry(el, name, measure), em, of, rel));
  return [side('width', pw), side('height', ph)];
}

/** The length of a shape's outline. */
export function totalLength(lines: number[][]): number {
  let total = 0;
  for (const line of lines) {
    for (let i = 2; i + 1 < line.length; i += 2) {
      total += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    }
  }
  return total;
}
/** The point `distance` along a shape's outline, its ends where it is past
 *  them. */
export function pointAt(lines: number[][], distance: number): [number, number] {
  let left = Math.max(0, distance);
  let last: [number, number] = [0, 0];
  for (const line of lines) {
    if (line.length >= 2) last = [line[0], line[1]];
    for (let i = 2; i + 1 < line.length; i += 2) {
      const dx = line[i] - line[i - 2];
      const dy = line[i + 1] - line[i - 1];
      const step = Math.hypot(dx, dy);
      if (left <= step && step > 0) {
        const t = left / step;
        return [line[i - 2] + dx * t, line[i - 1] + dy * t];
      }
      left -= step;
      last = [line[i], line[i + 1]];
    }
  }
  return last;
}

/** A property a drawing's element holds or inherits, from its own
 *  attribute or `style` up to the `<svg>`: what a hit test reads. */
/** What the rules give each element of a drawing (`ShapeStyles.of`). */
export type ShapeStylesOf = (
  el: Element,
) => Readonly<Record<string, string>> | null | undefined;

/** `inheritedProperty`, with what the rules give each element between its
 *  `style` and its attribute, as the cascade has them (SVG 2, 6.2). */
function styledProperty(
  el: Element,
  name: string,
  styles: ShapeStylesOf | undefined,
): string | undefined {
  if (!styles) return inheritedProperty(el, name);
  for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
    const style = attr(at, 'style');
    if (style) {
      const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;!]+)`, 'i').exec(
        style,
      );
      if (m) return m[1].trim();
    }
    const ruled = styles(at)?.[name];
    if (ruled !== undefined && ruled !== 'inherit') return ruled;
    const own = attr(at, name);
    if (own !== undefined) return own.trim();
    if (isSvg(at)) break;
  }
  return undefined;
}

function inheritedProperty(el: Element, name: string): string | undefined {
  for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
    const style = attr(at, 'style');
    if (style) {
      const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;!]+)`, 'i').exec(
        style,
      );
      if (m) return m[1].trim();
    }
    const own = attr(at, name);
    if (own !== undefined) return own.trim();
    if (isSvg(at)) break;
  }
  return undefined;
}

/** Whether a point in an element's user units is in its fill (SVG 2,
 *  4.6.4, `isPointInFill`), by its `fill-rule`, an edge counted in. */
export function pointInFill(
  el: Element,
  measure: SvgMeasure,
  x: number,
  y: number,
  /** The property that says its rule: a clip path's shapes' is another. */
  ruled: 'fill-rule' | 'clip-rule' = 'fill-rule',
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const evenodd =
    styledProperty(el, ruled, (at) => measure.shape?.(at)) === 'evenodd';
  return inLines(shapeLines(el, measure), evenodd, x, y);
}

/** Whether a point is in an outline filled by a rule, an edge counted in. */
function inLines(
  lines: number[][],
  evenodd: boolean,
  x: number,
  y: number,
): boolean {
  let winding = 0;
  let crossings = 0;
  for (const line of lines) {
    if (line.length < 4) continue;
    const n = line.length;
    for (let i = 0; i < n; i += 2) {
      const x0 = line[i];
      const y0 = line[i + 1];
      // each subpath is closed for its fill
      const x1 = line[(i + 2) % n];
      const y1 = line[(i + 3) % n];
      if (nearSegment(x, y, x0, y0, x1, y1) < 1e-6) return true;
      if (y0 <= y !== y1 <= y) {
        const at = x0 + ((y - y0) * (x1 - x0)) / (y1 - y0);
        if (at > x) {
          winding += y1 > y0 ? 1 : -1;
          crossings += 1;
        }
      }
    }
  }
  return evenodd ? crossings % 2 === 1 : winding !== 0;
}
/** How far a point is from a segment. */
function nearSegment(
  x: number,
  y: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const t =
    dx || dy ? ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy) : 0;
  const k = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x0 + dx * k), y - (y0 + dy * k));
}

/** Whether a point in an element's user units is in its stroke (SVG 2,
 *  4.6.4, `isPointInStroke`): within half its width of the outline where a
 *  dash is, its ends capped as `stroke-linecap` says and its joins round. */
export function pointInStroke(
  el: Element,
  measure: SvgMeasure,
  x: number,
  y: number,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const em = measure.fontSize(el);
  const styles: ShapeStylesOf = (at) => measure.shape?.(at);
  const property = (name: string) => styledProperty(el, name, styles);
  const own = (name: string) => styles(el)?.[name] ?? ownProperty(el, name);
  let width = length(property('stroke-width') ?? '1', em, 0);
  // a stroke that does not scale is as wide on the screen as it says, so
  // in user units as much narrower as they are drawn larger (SVG 2, 13.6)
  if (own('vector-effect') === 'non-scaling-stroke') {
    const m = screenCtmOf(el, measure) ?? ctmOf(el, measure);
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    if (scale > 0) width /= scale;
  }
  if (!(width > 0)) return false;
  const half = width / 2;
  const cap = property('stroke-linecap') ?? 'butt';
  const join = property('stroke-linejoin') ?? 'miter';
  const limit = Math.max(1, Number(property('stroke-miterlimit') ?? 4) || 4);
  const lines = shapeLines(el, measure);
  const dashes = numbers(property('stroke-dasharray')).map((d) => Math.abs(d));
  if (dashes.length % 2) dashes.push(...dashes);
  const period = dashes.reduce((a, b) => a + b, 0);
  // a dash is a length along the path as `pathLength` measures it
  const declared = declaredLength(el, measure);
  const scale = declared > 0 ? totalLength(lines) / declared : 1;
  const offset = length(property('stroke-dashoffset') ?? '0', em, 0) * scale;
  const dashed = (at: number): boolean => {
    if (!(period > 0)) return true;
    const p = period * scale;
    let t = (((at + offset) % p) + p) % p;
    for (let i = 0; i < dashes.length; i += 1) {
      const d = dashes[i] * scale;
      if (t <= d) return i % 2 === 0;
      t -= d;
    }
    return false;
  };
  // whether a dash covers any of `from` to `to` along a line `total` long:
  // what a square or a round cap at a dash's end reaches past it, which a
  // line's own ends bound unless it is closed
  const dashedWithin = (
    from: number,
    to: number,
    total: number,
    closed: boolean,
  ): boolean => {
    if (!(period > 0)) return true;
    if (!closed) {
      from = Math.max(0, from);
      to = Math.min(total, to);
    }
    if (dashed(from) || dashed(to)) return true;
    const p = period * scale;
    // a dash starts within: each start of one in the pattern
    let start = 0;
    for (let i = 0; i < dashes.length; i += 1) {
      if (i % 2 === 0 && dashes[i] > 0) {
        const at = start * scale - offset;
        const k = Math.ceil((from - at) / p);
        if (at + k * p <= to) return true;
      }
      start += dashes[i];
    }
    return false;
  };
  // a point in the triangle a, b, c, its edges counted in
  const inTriangle = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
  ): boolean => {
    const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
    const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
    const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
    const neg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
    const pos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
    return !(neg && pos);
  };
  // what a point's numbers are out by once they are through the matrices: a
  // point where a line starts was a hair before it, in the gap its dashes
  // end in (WPT's stroke-dashes-hit-at-high-scale)
  const hair = 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  for (const line of lines) {
    const n = line.length;
    if (n < 4) continue;
    // an ellipse's last point is its first but for the floating point of a
    // whole turn, and it is joined there as anywhere
    const closed =
      n >= 6 &&
      closes(el, line) &&
      Math.abs(line[0] - line[n - 2]) < 1e-9 &&
      Math.abs(line[1] - line[n - 1]) < 1e-9;
    // the line's steps, those of no length left out, each with where it
    // starts along it
    const steps: {
      x0: number;
      y0: number;
      ux: number;
      uy: number;
      len: number;
      at: number;
    }[] = [];
    let total = 0;
    for (let i = 2; i + 1 < n; i += 2) {
      const dx = line[i] - line[i - 2];
      const dy = line[i + 1] - line[i - 1];
      const len = Math.hypot(dx, dy);
      if (!(len > 0)) continue;
      steps.push({
        x0: line[i - 2],
        y0: line[i - 1],
        ux: dx / len,
        uy: dy / len,
        len,
        at: total,
      });
      total += len;
    }
    if (!steps.length) {
      // a line of no length draws a dot where its cap is round or square
      if (cap === 'butt' || !dashed(0)) continue;
      const dx = x - line[0];
      const dy = y - line[1];
      if (
        cap === 'round'
          ? Math.hypot(dx, dy) <= half
          : Math.max(Math.abs(dx), Math.abs(dy)) <= half
      ) {
        return true;
      }
      continue;
    }
    for (const s of steps) {
      const along = (x - s.x0) * s.ux + (y - s.y0) * s.uy;
      const across = Math.abs(-(x - s.x0) * s.uy + (y - s.y0) * s.ux);
      if (across > half) continue;
      if (along >= -hair && along <= s.len + hair) {
        const at = s.at + Math.min(s.len, Math.max(0, along));
        // what a dash's cap reaches past its end, along the line
        const reach =
          cap === 'square'
            ? half
            : cap === 'round'
              ? Math.sqrt(half * half - across * across)
              : 0;
        if (
          reach > 0
            ? dashedWithin(at - reach, at + reach, total, closed)
            : dashed(at)
        ) {
          return true;
        }
      }
    }
    // a line's ends, where it is open: its caps
    if (!closed && cap !== 'butt') {
      const first = steps[0];
      const last = steps[steps.length - 1];
      for (const [px, py, ux, uy, at] of [
        [first.x0, first.y0, -first.ux, -first.uy, 0],
        [
          last.x0 + last.ux * last.len,
          last.y0 + last.uy * last.len,
          last.ux,
          last.uy,
          total,
        ],
      ] as const) {
        if (!dashed(at)) continue;
        const along = (x - px) * ux + (y - py) * uy;
        const across = Math.abs(-(x - px) * uy + (y - py) * ux);
        if (along < 0) continue;
        if (
          cap === 'round'
            ? Math.hypot(x - px, y - py) <= half
            : along <= half && across <= half
        ) {
          return true;
        }
      }
    }
    // and where it turns, its joins, by `stroke-linejoin` and
    // `stroke-miterlimit` (SVG 2, 13.5.4): a round one a circle, a bevel
    // the triangle between the outer corners, a miter out to where the
    // outer edges meet while that is no further than the limit allows
    const turns = closed ? steps.length : steps.length - 1;
    for (let i = 0; i < turns; i += 1) {
      const a = steps[i];
      const b = steps[(i + 1) % steps.length];
      const jx = b.x0;
      const jy = b.y0;
      const at = i + 1 < steps.length ? b.at : total;
      if (!dashed(at)) continue;
      if (join === 'round') {
        if (Math.hypot(x - jx, y - jy) <= half) return true;
        continue;
      }
      const cross = a.ux * b.uy - a.uy * b.ux;
      if (Math.abs(cross) < 1e-12 && a.ux * b.ux + a.uy * b.uy > 0) continue;
      const side = cross > 0 ? 1 : -1;
      // the outer side's normals of the two steps
      const n1x = a.uy * side;
      const n1y = -a.ux * side;
      const n2x = b.uy * side;
      const n2y = -b.ux * side;
      const ax = jx + n1x * half;
      const ay = jy + n1y * half;
      const bx = jx + n2x * half;
      const by = jy + n2y * half;
      if (inTriangle(jx, jy, ax, ay, bx, by)) return true;
      if (join === 'bevel') continue;
      const cosHalf = Math.sqrt(Math.max(0, (1 + n1x * n2x + n1y * n2y) / 2));
      if (!(cosHalf > 0) || 1 / cosHalf > limit) continue;
      const mx = (n1x + n2x) / 2 / (cosHalf * cosHalf);
      const my = (n1y + n2y) / 2 / (cosHalf * cosHalf);
      const tx = jx + mx * half;
      const ty = jy + my * half;
      if (inTriangle(ax, ay, tx, ty, bx, by)) return true;
    }
  }
  return false;
}

/** A union of boxes, those of nothing left out. */
function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
const through = (m: Matrix, box: Box): Box => {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ]) {
    xs.push(m[0] * x + m[2] * y + m[4]);
    ys.push(m[1] * x + m[3] * y + m[5]);
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

/** The first of a text's list of places along an axis, 0 across and 1 down,
 *  in its user units: a percentage is of the viewport. */
function firstLength(
  el: Element,
  list: string,
  em: number,
  axis: 0 | 1,
  measure: SvgMeasure,
): number {
  const first = list.includes('(') ? list : list.trim().split(/[\s,]+/)[0];
  if (!/[a-z%]/i.test(first)) return numbers(list)[0] ?? 0;
  const svg = viewportOf(el);
  const of = svg ? viewportSize(svg, measure)[axis] : 0;
  return length(first, em, of, relativeTo(el, measure));
}

/** The pen a `<text>` writes with: where it is, moved by each `<tspan>`. */
interface Pen {
  x: number;
  y: number;
  box: Box | null;
}
/** What a text element and the `<tspan>`s in it take up. Each line, a `x`
 *  or a `y` starts a new one, is anchored by itself. */
function textBox(el: Element, measure: SvgMeasure): Box | null {
  const root = textRootOf(el);
  if (root && placesText(root, measure)) {
    let box: Box | null = null;
    for (const c of placedChars(el, measure)) {
      if (!c.hidden) box = union(box, charBox(c));
    }
    return box;
  }
  // a `<tspan>`'s is where its text writes it, after what comes before it:
  // laid out alone, it started at the text's corner (WPT's css/cssom-view/
  // cssom-getBoundingClientRect-003)
  if (root && root !== el) {
    let box: Box | null = null;
    for (const run of textRuns(root, measure)) {
      let at: AnyNode | null = run.el;
      while (at && at !== el) at = at.parent;
      if (at) box = union(box, run.box);
    }
    return box;
  }
  const pen: Pen = { x: 0, y: 0, box: null };
  const styles = measure.shape && ((at: Element) => measure.shape?.(at));
  const anchorOf = (at: Element): string =>
    styledProperty(at, 'text-anchor', styles) ?? 'start';
  const place = (at: Element): void => {
    const em = measure.fontSize(at);
    const x = attr(at, 'x');
    const y = attr(at, 'y');
    if (x !== undefined) pen.x = firstLength(at, x, em, 0, measure);
    if (y !== undefined) pen.y = firstLength(at, y, em, 1, measure);
    pen.x += length(attr(at, 'dx')?.split(/[\s,]+/)[0], em, 0);
    pen.y += length(attr(at, 'dy')?.split(/[\s,]+/)[0], em, 0);
    for (const kid of at.children) {
      if (kid instanceof Text) {
        const data = kid.data.replace(/\s+/g, ' ');
        if (!data.trim()) continue;
        const run = measure.text(at, data.trim());
        const anchor = anchorOf(at);
        const start =
          anchor === 'middle'
            ? pen.x - run.width / 2
            : anchor === 'end'
              ? pen.x - run.width
              : pen.x;
        pen.box = union(pen.box, {
          x: start,
          y: pen.y - run.ascent,
          width: run.width,
          height: run.ascent + run.descent,
        });
        pen.x += run.width;
      } else if (kid instanceof Element) place(kid);
    }
  };
  place(el);
  return pen.box;
}

/** The runs of a text element's text, each with the element that holds it
 *  and the box it takes up, in the text's user units, as `textBox` places
 *  them: what a point over the text is over. */
function textRuns(
  el: Element,
  measure: SvgMeasure,
): Array<{ el: Element; box: Box }> {
  const out: Array<{ el: Element; box: Box }> = [];
  const pen = { x: 0, y: 0 };
  const styles = measure.shape && ((at: Element) => measure.shape?.(at));
  const anchorOf = (at: Element): string =>
    styledProperty(at, 'text-anchor', styles) ?? 'start';
  const place = (at: Element): void => {
    const em = measure.fontSize(at);
    const x = attr(at, 'x');
    const y = attr(at, 'y');
    if (x !== undefined) pen.x = firstLength(at, x, em, 0, measure);
    if (y !== undefined) pen.y = firstLength(at, y, em, 1, measure);
    pen.x += length(attr(at, 'dx')?.split(/[\s,]+/)[0], em, 0);
    pen.y += length(attr(at, 'dy')?.split(/[\s,]+/)[0], em, 0);
    for (const kid of at.children) {
      if (kid instanceof Text) {
        const data = kid.data.replace(/\s+/g, ' ');
        if (!data.trim()) continue;
        const run = measure.text(at, data.trim());
        const anchor = anchorOf(at);
        const start =
          anchor === 'middle'
            ? pen.x - run.width / 2
            : anchor === 'end'
              ? pen.x - run.width
              : pen.x;
        out.push({
          el: at,
          box: {
            x: start,
            y: pen.y - run.ascent,
            width: run.width,
            height: run.ascent + run.descent,
          },
        });
        pen.x += run.width;
      } else if (kid instanceof Element && !measure.hidden(kid)) place(kid);
    }
  };
  place(el);
  return out;
}

/** Whether a point is in a box, its edges counted in. */
const within = (b: Box, x: number, y: number): boolean =>
  x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;

/** Whether an element of text places or turns its characters one by one, by
 *  a list, a `rotate`, a length or a path, itself or in what it holds. */
function placesChars(el: Element): boolean {
  if (tag(el) === 'textpath') return true;
  for (const name of ['x', 'y', 'dx', 'dy']) {
    if (/[^\s,][\s,]+[^\s,]/.test(attr(el, name)?.trim() ?? '')) return true;
  }
  if (attr(el, 'rotate') !== undefined) return true;
  if (attr(el, 'textLength') !== undefined) return true;
  return kids(el).some(placesChars);
}

/** Whether a `<text>`'s characters are placed one by one (`placedChars`):
 *  `placesChars`, a line that does not run across, a `baseline-shift`, or
 *  one the bidi algorithm orders. */
const placesText = (text: Element, measure: SvgMeasure): boolean =>
  placesChars(text) ||
  !!measure.flow?.(text) ||
  shiftsBaselines(text, measure) ||
  turnsAbout(text, measure);

/** What the bidi algorithm may order: a letter of a right-to-left script,
 *  or one of its controls. */
const BIDI =
  /[\u0590-\u08ff\u200e\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufefc]|[\ud802\ud803\ud83a\ud83b]/;

/** A control of the bidi algorithm's, which draws nothing. */
const CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** Whether a `<text>` holds a bidi control, runs from right to left, or has
 *  a letter that does and text in more elements than one: `SvgView` sets an
 *  element's text a run at a time, each ordered by itself, where the line
 *  is ordered whole (WPT's tspan-opacity-mixed-direction). */
function turnsAbout(text: Element, measure: SvgMeasure): boolean {
  if (!measure.order) return false;
  if (
    styledProperty(text, 'direction', (at) => measure.shape?.(at)) === 'rtl'
  ) {
    return true;
  }
  const all = textOf(text);
  if (CONTROLS.test(all)) return true;
  return (
    BIDI.test(all) && (kids(text).length > 0 || !!measure.controls?.(text))
  );
}

/** The element of a `<text>` whose text a point in the text's user units is
 *  over, the last drawn there of those `takes` says may be hit. */
function textAt(
  text: Element,
  measure: SvgMeasure,
  x: number,
  y: number,
  takes: (el: Element) => boolean,
): Element | null {
  let over: Element | null = null;
  if (!placesText(text, measure)) {
    for (const run of textRuns(text, measure)) {
      if (within(run.box, x, y) && takes(run.el)) over = run.el;
    }
    return over;
  }
  for (const c of placedChars(text, measure)) {
    if (c.hidden) continue;
    const [cos, sin] = turned(c.turn);
    const dx = x - c.x;
    const dy = y - c.y;
    const along = dx * cos + dy * sin;
    const across = dy * cos - dx * sin;
    const inside =
      along >= 0 &&
      along <= c.advance &&
      across >= -c.ascent &&
      across <= c.descent;
    if (inside && takes(c.owner)) over = c.owner;
  }
  return over;
}

/** An element's `clip-path` as its drawing has it, or null for none. */
function clipOf(el: Element, measure: SvgMeasure): string | null {
  const value =
    measure.shape?.(el)?.['clip-path'] ?? ownProperty(el, 'clip-path');
  return value && value !== 'none' && value !== 'inherit' ? value : null;
}

/** How deep a clip path clipped by another is followed. */
const CLIP_DEPTH = 16;

/**
 * Whether a point in an element's user units is in what its `clip-path`
 * shows of it (CSS Masking 1, 5 and 6.3): a basic shape, as the cascade laid
 * it down (`CLIP_PATH`), or the union of what a `<clipPath>` holds, each by
 * its geometry and its own clip path, in the clip path's units. One that
 * names no `<clipPath>` clips nothing.
 */
export function inClipPath(
  el: Element,
  measure: SvgMeasure,
  x: number,
  y: number,
  depth = 0,
): boolean {
  const value = clipOf(el, measure);
  if (!value) return true;
  if (value.startsWith(CLIP_PATH)) {
    const rest = value.slice(CLIP_PATH.length);
    const space = rest.indexOf(' ');
    return inLines(
      pathLines(rest.slice(space + 1), 4),
      rest.slice(0, space) === 'evenodd',
      x,
      y,
    );
  }
  const id = /url\(\s*['"]?#([^'")\s]+)/i.exec(value);
  const path = id && elementByIdIn(el, id[1]);
  if (!path || tag(path) !== 'clippath') return true;
  return inClipElement(path, measure, x, y, () => bboxOf(el, measure), depth);
}

/**
 * Whether a point is in what a `<clipPath>` shows of what it clips (CSS
 * Masking 1, 6): a point in the user space of that, whose `box` its
 * `objectBoundingBox` units are of — and those of the clip path's own
 * `clip-path`, which cuts it in the same space, outside its `transform` and
 * its units, as Blink and ntk's `SvgView` have it.
 */
export function inClipElement(
  path: Element,
  measure: SvgMeasure,
  x: number,
  y: number,
  box: () => Box | null,
  depth = 0,
): boolean {
  if (depth > CLIP_DEPTH) return false;
  const own = clipOf(path, measure);
  if (own) {
    const id = /url\(\s*['"]?#([^'")\s]+)/i.exec(own);
    const outer = id && elementByIdIn(path, id[1]);
    if (
      outer &&
      tag(outer) === 'clippath' &&
      !inClipElement(outer, measure, x, y, box, depth + 1)
    ) {
      return false;
    }
  }
  const into = (
    at: Element,
    px: number,
    py: number,
  ): [number, number] | null => {
    const inv = invert(ownTransform(at, measure));
    return inv && mapPoint(inv, px, py);
  };
  let inner = into(path, x, y);
  if (!inner) return false;
  if ((attr(path, 'clipPathUnits') ?? '').trim() === 'objectBoundingBox') {
    const of = box();
    if (!of || !(of.width > 0 && of.height > 0)) return false;
    inner = [(inner[0] - of.x) / of.width, (inner[1] - of.y) / of.height];
  }
  const styles: ShapeStylesOf = (at) => measure.shape?.(at);
  const holds = (
    kid: Element,
    px: number,
    py: number,
    deep: number,
  ): boolean => {
    if (deep > CLIP_DEPTH) return false;
    // a child not drawn is no part of it, and one of the clip path's own
    // is, however what the clip path stands in is shown (6.3)
    if (
      (styles(kid)?.display ?? ownProperty(kid, 'display')) === 'none' ||
      (styledProperty(kid, 'visibility', styles) ?? 'visible') !== 'visible'
    ) {
      return false;
    }
    const at = into(kid, px, py);
    if (!at || !inClipPath(kid, measure, at[0], at[1], deep + 1)) return false;
    const name = tag(kid);
    if (SHAPES.test(name)) {
      return pointInFill(kid, measure, at[0], at[1], 'clip-rule');
    }
    if (name === 'text') {
      return !!textAt(kid, measure, at[0], at[1], () => true);
    }
    if (name !== 'use') return false;
    const href = (attr(kid, 'href') ?? attr(kid, 'xlink:href') ?? '').trim();
    const target = href.startsWith('#')
      ? elementByIdIn(kid, href.slice(1))
      : null;
    const em = measure.fontSize(kid);
    return (
      !!target &&
      holds(
        target,
        at[0] - length(geometry(kid, 'x', measure), em, 0),
        at[1] - length(geometry(kid, 'y', measure), em, 0),
        deep + 1,
      )
    );
  };
  const [ix, iy] = inner;
  return kids(path).some((kid) => holds(kid, ix, iy, depth + 1));
}

/** The shapes a point can be over, by `pointer-events` (SVG 2, 15.6): what
 *  a value asks of a painted fill and stroke, and of `visibility`. */
const POINTER: Record<
  string,
  { fill: 0 | 1 | 2; stroke: 0 | 1 | 2; visible: boolean }
> = {
  // 2 is where it is painted, 1 whatever it is painted with
  visiblepainted: { fill: 2, stroke: 2, visible: true },
  auto: { fill: 2, stroke: 2, visible: true },
  visiblefill: { fill: 1, stroke: 0, visible: true },
  visiblestroke: { fill: 0, stroke: 1, visible: true },
  visible: { fill: 1, stroke: 1, visible: true },
  painted: { fill: 2, stroke: 2, visible: false },
  fill: { fill: 1, stroke: 0, visible: false },
  stroke: { fill: 0, stroke: 1, visible: false },
  all: { fill: 1, stroke: 1, visible: false },
};
const SHAPES = /^(rect|circle|ellipse|line|polyline|polygon|path)$/;
/** The shapes of a size, which one of no size has none of (SVG 2, 10.2). */
const FLAT = /^(rect|circle|ellipse)$/;

/**
 * The element of an inline `<svg>` drawn topmost at a point, CSS pixels
 * from the corner of its content box, by its geometry and its
 * `pointer-events` (SVG 2, 15.6): a shape's fill by its rule and its stroke
 * by its width, a text's runs, an image's rectangle. Null where the point is
 * over no element of it.
 */
export function svgElementAt(
  svg: Element,
  x: number,
  y: number,
  measure: SvgMeasure,
  /** The size of its content box, in the same units: its rectangle's where
   *  this is absent. */
  size?: { width: number; height: number },
  /** Every element the point is over, in the order they are painted, where
   *  a page asks for all of them (`elementsFromPoint`). */
  every?: Element[],
): Element | null {
  const outer = size ?? measure.box(svg);
  // matrices to the drawing's own corner rather than the document's
  const own: SvgMeasure = {
    ...measure,
    place: undefined,
    box: (at) =>
      at === svg && outer
        ? { x: 0, y: 0, width: outer.width, height: outer.height }
        : measure.box(at),
  };
  let hit: Element | null = null;
  const take = (at: Element): void => {
    hit = at;
    if (!every) return;
    // a text's own text may be on both sides of what a `<tspan>` of it has
    // there: it is listed once, where it is topmost
    const was = every.indexOf(at);
    if (was >= 0) every.splice(was, 1);
    every.push(at);
  };
  const styles: ShapeStylesOf = (at) => measure.shape?.(at);
  const pointed = (at: Element): { events: string; visible: boolean } => {
    const said = measure.pointed?.(at);
    if (said) return said;
    const word = (name: string, or: string): string =>
      (inheritedProperty(at, name) ?? or).toLowerCase();
    return {
      events: word('pointer-events', 'auto'),
      visible: word('visibility', 'visible') === 'visible',
    };
  };
  const paintOf = (at: Element, prop: string, or: string): string =>
    (styledProperty(at, prop, styles) ?? or).toLowerCase();
  /** The point in an element's user units; null where none is it. */
  const pointIn = (at: Element): [number, number] | null => {
    const m = screenCtmOf(at, own);
    const inv = m && invert(m);
    return inv ? mapPoint(inv, x, y) : null;
  };
  const visit = (el: Element): void => {
    for (const kid of el.children) {
      if (!(kid instanceof Element)) continue;
      const name = tag(kid);
      if (NEVER_DRAWN.test(name)) continue;
      if (attr(kid, 'display') === 'none' || measure.hidden(kid)) continue;
      // what its clip path cuts away is no part of it, nor of what it holds
      // (CSS Masking 1, 5)
      if (clipOf(kid, measure)) {
        const at = pointIn(kid);
        if (!at || !inClipPath(kid, measure, at[0], at[1])) continue;
      }
      const { events: pe, visible } = pointed(kid);
      if (name === 'g' || name === 'a' || name === 'svg' || name === 'switch') {
        // a container is hit by its box alone (SVG 2, 15.6)
        if (pe === 'bounding-box' && inBox(kid)) take(kid);
        visit(kid);
        continue;
      }
      if (pe === 'none') continue;
      if (pe === 'bounding-box' && name !== 'text') {
        if (inBox(kid)) take(kid);
        continue;
      }
      const rule = POINTER[pe] ?? POINTER.visiblepainted;
      const at = pointIn(kid);
      if (!at) continue;
      const [px, py] = at;
      if (SHAPES.test(name)) {
        if (rule.visible && !visible) continue;
        // one with no area is not drawn, its stroke included, so nothing is
        // over it (SVG 2, 10.2; WPT's disabled-shapes-not-hit)
        if (FLAT.test(name) && !bboxOf(kid, measure)) continue;
        const fills =
          rule.fill === 1 ||
          (rule.fill === 2 && paintOf(kid, 'fill', 'black') !== 'none');
        const strokes =
          rule.stroke === 1 ||
          (rule.stroke === 2 && paintOf(kid, 'stroke', 'none') !== 'none');
        if (
          (fills && pointInFill(kid, measure, px, py)) ||
          (strokes && pointInStroke(kid, measure, px, py))
        ) {
          take(kid);
        }
      } else if (name === 'text') {
        if (pe === 'bounding-box' && inBox(kid)) take(kid);
        // a character cell is hit by its element's own value, whichever of
        // the two is painted
        textAt(kid, measure, px, py, (run) => {
          const its = pointed(run);
          if (its.events === 'none') return false;
          const by = POINTER[its.events] ?? POINTER.visiblepainted;
          const over =
            (its.visible || !by.visible) &&
            (by.fill === 1 ||
              by.stroke === 1 ||
              paintOf(run, 'fill', 'black') !== 'none' ||
              paintOf(run, 'stroke', 'none') !== 'none');
          if (over) take(run);
          return over;
        });
      } else if (
        name === 'image' ||
        name === 'foreignobject' ||
        name === 'use'
      ) {
        if (rule.visible && !visible) continue;
        if (inBox(kid)) take(kid);
      }
    }
  };
  const inBox = (at: Element): boolean => {
    const point = pointIn(at);
    const box = point && bboxOf(at, measure);
    return !!box && within(box, point[0], point[1]);
  };
  visit(svg);
  return hit;
}

/** A character of a text element as it is laid out (SVG 2, 11.8), in the
 *  text's user units: a cell on its line, whose line runs from its start,
 *  turned with it. */
export interface PlacedChar {
  /** The deepest element whose text it is. */
  owner: Element;
  /** What is drawn there: the character with the marks that combine with
   *  it, or nothing for one of those marks. */
  text: string;
  /** Where its cell starts, on its line. */
  x: number;
  y: number;
  /** How far its cell goes along its line, its glyph's stretch in it. */
  advance: number;
  /** The `letter-spacing` and `word-spacing` after it, and whether it reads
   *  from right to left, from its right end. */
  after: number;
  rtl: boolean;
  /** How far its cell reaches above its line and below it. */
  ascent: number;
  descent: number;
  /** The way its line runs there, in degrees. */
  heading: number;
  /** How far its cell is turned: with its line, and by its `rotate`. */
  turn: number;
  /** How far its glyph is turned: 90 less, where it stands upright in a
   *  line that runs down. */
  rotate: number;
  /** Where its glyph's origin is from the cell's start in the glyph's own
   *  axes, before it is stretched, and how far it is stretched along each
   *  (`lengthAdjust`). */
  origin: [number, number];
  stretch: [number, number];
  /** Whether it is on a path and past its end, or on none there is, where
   *  it is drawn nowhere. */
  hidden: boolean;
  /** How far its `dominant-baseline` puts its glyph's baseline below its
   *  line, along the glyph's own axis: none in a line that runs down, whose
   *  text is about its middle (`origin`). */
  shift: number;
  /** Whether it is in such a line. */
  central: boolean;
  /** The `Text` it is of, and where it starts there and how long it is, in
   *  UTF-16 code units. */
  node: Text;
  at: number;
  units: number;
  /** The size it is set at in user units, where that is not its element's
   *  font size (`SvgMeasure.adjust`). */
  size?: number;
}
/** The text element an element of text is in. */
function textRootOf(el: Element): Element | null {
  for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
    if (tag(at) === 'text') return at;
    if (isSvg(at)) break;
  }
  return null;
}

/** An angle's cosine and sine, those of a quarter turn to the bit. */
function turned(degrees: number): [number, number] {
  const quarters = degrees / 90;
  if (Number.isInteger(quarters)) {
    const at = ((quarters % 4) + 4) % 4;
    return [at === 0 ? 1 : at === 2 ? -1 : 0, at === 1 ? 1 : at === 3 ? -1 : 0];
  }
  const rad = (degrees * Math.PI) / 180;
  return [Math.cos(rad), Math.sin(rad)];
}

/** What a character's cell takes up, in the text's user units. */
export function charBox(c: PlacedChar): Box {
  const [cos, sin] = turned(c.turn);
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const along of [0, c.advance]) {
    for (const across of [-c.ascent, c.descent]) {
      const x = c.x + along * cos - across * sin;
      const y = c.y + along * sin + across * cos;
      x1 = Math.min(x1, x);
      y1 = Math.min(y1, y);
      x2 = Math.max(x2, x);
      y2 = Math.max(y2, y);
    }
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** A shape's `path-length`, its `pathLength` where nothing says the property,
 *  in user units; NaN for none. */
function declaredLength(shape: Element, measure: SvgMeasure): number {
  const said = styledProperty(shape, 'path-length', (at) =>
    measure.shape?.(at),
  );
  const declared = (
    /^\s*[\d.]+(?:px)?\s*$/i.exec(said ?? '')?.[0] ?? attr(shape, 'pathLength')
  )
    ?.replace(/px\s*$/i, '')
    .trim();
  return declared ? Number(declared) : NaN;
}

/** The path a `<textPath>` is on (SVG 2, 11.8.1): its `path`'s, as far as
 *  that is path data, or else the shape its `href` names, through the
 *  shape's own transform; from its other end where its `side` is right.
 *  `scale` is what a length along it is multiplied by, by the shape's
 *  `pathLength` (9.6.1). Null where there is none to be on. */
interface TextLine {
  lines: number[][];
  length: number;
  scale: number;
}
function lineOfPath(el: Element, measure: SvgMeasure): TextLine | null {
  let lines: number[][] | null = null;
  let scale = 1;
  const own = attr(el, 'path');
  if (own !== undefined) {
    const cut = pathLines(own, 16).filter((line) => line.length >= 4);
    const move = cut.length ? null : firstMove(own);
    if (cut.length) lines = cut;
    else if (move) lines = [move];
  }
  if (!lines) {
    const href = (attr(el, 'href') ?? attr(el, 'xlink:href') ?? '').trim();
    const shape = href.startsWith('#')
      ? elementByIdIn(el, href.slice(1))
      : null;
    if (!shape || !SHAPES.test(tag(shape))) return null;
    const matrix = ownTransform(shape, measure);
    // a letter turns with the line it is on, so a curve is cut finer here
    // than for its length
    const drawn = shapeLines(shape, measure, 16);
    lines = drawn.map((line) => {
      const out: number[] = [];
      for (let i = 0; i + 1 < line.length; i += 2) {
        out.push(
          matrix[0] * line[i] + matrix[2] * line[i + 1] + matrix[4],
          matrix[1] * line[i] + matrix[3] * line[i + 1] + matrix[5],
        );
      }
      return out;
    });
    if (!lines.some((line) => line.length)) return null;
    // its `path-length`, which is the property of the attribute (svgwg
    // 9.6.1), in user units
    const said = declaredLength(shape, measure);
    // in the shape's own units, which its transform may stretch
    if (said >= 0) scale = totalLength(drawn) / said;
  }
  if (attr(el, 'side')?.trim() === 'right') {
    lines = lines
      .map((line) => {
        const out: number[] = [];
        for (let i = line.length - 2; i >= 0; i -= 2) {
          out.push(line[i], line[i + 1]);
        }
        return out;
      })
      .reverse();
  }
  return { lines, length: totalLength(lines), scale };
}

/** The point `distance` along an outline and the way it goes there, in
 *  degrees; past an end, that end's. */
function headingAt(
  lines: number[][],
  distance: number,
): { x: number; y: number; angle: number } {
  let left = Math.max(0, distance);
  let last = { x: 0, y: 0, angle: 0 };
  for (const line of lines) {
    if (line.length >= 2) last = { x: line[0], y: line[1], angle: last.angle };
    for (let i = 2; i + 1 < line.length; i += 2) {
      const dx = line[i] - line[i - 2];
      const dy = line[i + 1] - line[i - 1];
      const step = Math.hypot(dx, dy);
      if (!(step > 0)) continue;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (left <= step) {
        const t = left / step;
        return { x: line[i - 2] + dx * t, y: line[i - 1] + dy * t, angle };
      }
      left -= step;
      last = { x: line[i], y: line[i + 1], angle };
    }
  }
  return last;
}

/** A character that is drawn with the one before it: a combining mark, a
 *  variation selector or a joiner. */
const COMBINES = /^[\p{M}\u200d\ufe00-\ufe0f]$/u;

/** A script whose letters are shaped by those beside them, whose advances
 *  are read off the run they are in. */
const SHAPED = /[\u0600-\u07bf\u0840-\u08ff\u0900-\u0dff\u0e00-\u109f]/;

/** A letter of a script that reads from right to left. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** How far below its line the alphabetic baseline of a font goes, for the
 *  baseline that is on the line (CSS Inline 3, 4), as ntk's `SvgView` sets
 *  a run (`baselineShift`). */
function baselineShift(
  baseline: string | undefined,
  ascent: number,
  descent: number,
  em: number,
): number {
  switch (baseline) {
    case 'central':
      return (ascent - descent) / 2;
    case 'middle':
      return 0.25 * em;
    case 'hanging':
      return 0.8 * ascent;
    case 'mathematical':
      return ascent / 2;
    case 'text-before-edge':
    case 'before-edge':
    case 'text-top':
      return ascent;
    case 'text-after-edge':
    case 'after-edge':
    case 'text-bottom':
    case 'ideographic':
      return -descent;
    default:
      return 0;
  }
}

/** Whether an element's text keeps its white space, by `white-space` or
 *  the `xml:space` it is said by in SVG 1.1 (SVG 2, 11.7.1). */
function keepsSpace(el: Element, styles: ShapeStylesOf): boolean {
  const said = styledProperty(el, 'white-space', styles);
  if (said) return /^(pre|pre-wrap|break-spaces)\b/.test(said);
  for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
    const own = at.attribs['xml:space'];
    if (own !== undefined) return own === 'preserve';
  }
  return false;
}

/**
 * A text element's characters as SVG 2 lays them out (11.8, "SVG text layout
 * algorithm"): its white space collapsed, each character where the bidi
 * algorithm has it on one line, moved by `dx` and `dy`, stretched or spread
 * to a `textLength`, put where the `x` and `y` lists say, each chunk that
 * starts at such a place anchored by `text-anchor`, and what a `<textPath>`
 * holds put on its path. Each character is a code point, a mark that
 * combines with one drawn with it.
 *
 * What is along the line and what is across it are apart (`along`,
 * `across`) until the end, so that a line that runs down is laid out as one
 * that runs across is.
 */
export function placedChars(el: Element, measure: SvgMeasure): PlacedChar[] {
  const root = textRootOf(el);
  if (!root) return [];
  const styles: ShapeStylesOf = (at) => measure.shape?.(at);
  // the characters, each with the elements around it
  const chars: Array<{
    ch: string;
    chain: Element[];
    path: Element | null;
    node: Text;
    at: number;
    units: number;
  }> = [];
  let space = true;
  const collect = (
    at: Element,
    chain: Element[],
    path: Element | null,
  ): void => {
    const keep = keepsSpace(at, styles);
    for (const kid of at.children) {
      if (kid instanceof Text) {
        let at = 0;
        for (const c of kid.data) {
          const start = at;
          at += c.length;
          // a line break is a space, as a tab is, whether or not its space
          // collapses (SVG 2, 11.7.1: `xml:space` is `white-space`'s)
          const ch = c === '\t' || c === '\n' || c === '\r' ? ' ' : c;
          if (ch === ' ' && space && !keep) continue;
          space = ch === ' ';
          chars.push({
            ch,
            chain,
            path,
            node: kid,
            at: start,
            units: c.length,
          });
        }
      } else if (
        kid instanceof Element &&
        !measure.hidden(kid) &&
        !NEVER_DRAWN.test(tag(kid))
      ) {
        const on = tag(kid) === 'textpath' ? kid : path;
        collect(kid, [...chain, kid], on);
      }
    }
  };
  collect(root, [root], null);
  while (chars.length) {
    const { ch, chain } = chars[chars.length - 1];
    if (ch !== ' ' || keepsSpace(chain[chain.length - 1], styles)) break;
    chars.pop();
  }
  const n = chars.length;
  // each element's first character, which its lists count from, and last
  const firsts = new Map<Element, number>();
  const lasts = new Map<Element, number>();
  chars.forEach((c, i) => {
    for (const e of c.chain) {
      if (!firsts.has(e)) firsts.set(e, i);
      lasts.set(e, i);
    }
  });
  const flow = measure.flow?.(root) ?? null;
  // the axis a line runs along, and whether it runs up it
  const down = flow !== null;
  const back = flow?.turn === -90 ? -1 : 1;
  const svg = viewportOf(root);
  const [vw, vh] = svg ? viewportSize(svg, measure) : [0, 0];
  /** An element's list of lengths, `x` or `dx`, read once a layout. */
  const lists = new Map<Element, Map<string, number[]>>();
  const list = (e: Element, name: string): number[] => {
    let own = lists.get(e);
    if (!own) lists.set(e, (own = new Map()));
    let v = own.get(name);
    if (!v) {
      const em = measure.fontSize(e);
      const of = name.endsWith('x') ? vw : vh;
      const rel = relativeTo(e, measure);
      v = (attr(e, name) ?? '')
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((t) => length(t, em, of, rel));
      own.set(name, v);
    }
    return v;
  };
  /** A list's value for a character from the nearest element that has one. */
  const valueFor = (i: number, name: string): number | undefined => {
    const { chain } = chars[i];
    for (let k = chain.length - 1; k >= 0; k -= 1) {
      const e = chain[k];
      const v = list(e, name);
      const at = i - firsts.get(e)!;
      if (at < v.length) return v[at];
    }
    return undefined;
  };
  /** `rotate`: an element's last value holds for the rest of its text. */
  const rotateFor = (i: number): number => {
    const { chain } = chars[i];
    for (let k = chain.length - 1; k >= 0; k -= 1) {
      const raw = attr(chain[k], 'rotate');
      if (raw === undefined) continue;
      const v = numbers(raw);
      if (!v.length) continue;
      const at = i - firsts.get(chain[k])!;
      return v[Math.min(at, v.length - 1)];
    }
    return 0;
  };
  /** A property as the nearest element around a character has it. */
  const said = new Map<string, string | undefined>();
  const ids = new Map<Element, number>();
  const property = (e: Element, name: string): string | undefined => {
    let id = ids.get(e);
    if (id === undefined) ids.set(e, (id = ids.size));
    const key = `${id} ${name}`;
    if (!said.has(key)) said.set(key, styledProperty(e, name, styles));
    return said.get(key);
  };

  // each character with the marks that combine with it, and what it takes
  // up: a mark takes nothing
  const measured = new Map<string, ReturnType<SvgMeasure['text']>>();
  const sized = (e: Element, text: string): ReturnType<SvgMeasure['text']> => {
    property(e, 'direction');
    const key = `${ids.get(e)} ${text}`;
    let m = measured.get(key);
    // a space at its end is a line's end to a text engine, and of no width
    // there: it is as wide as a space that ends no line
    if (!m) {
      m = measure.text(e, text.replace(/ $/, '\u00a0'));
      measured.set(key, m);
    }
    return m;
  };
  const texts: string[] = [];
  const middle: boolean[] = [];
  for (let i = 0; i < n; i += 1) {
    const before = i > 0 ? chars[i - 1].ch : '';
    const joins =
      i > 0 &&
      chars[i].ch !== ' ' &&
      before !== ' ' &&
      (COMBINES.test(chars[i].ch) || before === '\u200d');
    middle.push(joins);
    const { ch, chain } = chars[i];
    // what `text-transform` makes of it, a word's first letter being one
    // after a space
    const how = property(chain[chain.length - 1], 'text-transform');
    const shown =
      how === 'uppercase' || (how === 'capitalize' && /^\s?$/.test(before))
        ? ch.toUpperCase()
        : how === 'lowercase'
          ? ch.toLowerCase()
          : ch;
    // and a control that orders the others is nothing to see
    texts.push(joins || CONTROLS.test(ch) ? '' : shown);
    if (joins) {
      let base = i - 1;
      while (base > 0 && middle[base]) base -= 1;
      texts[base] += chars[i].ch;
    }
  }
  const upright: boolean[] = [];
  const advances: number[] = [];
  const after: number[] = [];
  /** Where the run of shaped letters a character is in starts. */
  let run = 0;
  for (let i = 0; i < n; i += 1) {
    const { ch, chain } = chars[i];
    const owner = chain[chain.length - 1];
    const stands = flow?.upright(ch) ?? false;
    upright.push(stands);
    const shaped = SHAPED.test(ch);
    const goesOn =
      shaped &&
      i > 0 &&
      i - run < 64 &&
      SHAPED.test(chars[i - 1].ch) &&
      chars[i - 1].chain === chain;
    if (!goesOn) run = i;
    let advance = 0;
    if (texts[i]) {
      if (stands) advance = measure.fontSize(owner);
      else if (goesOn) {
        // as far as the run of it comes to with it, less without
        const text = texts.slice(run, i + 1).join('');
        const so = texts.slice(run, i).join('');
        advance = sized(owner, text).width - sized(owner, so).width;
        // one that joins the letter before it may make that narrower than
        // this is wide: a `beh` before an `alef` is half the one alone
        if (advance < 0) {
          let prior = i - 1;
          while (prior > run && !texts[prior]) prior -= 1;
          advances[prior] = Math.max(0, advances[prior] + advance);
          advance = 0;
        }
      } else advance = sized(owner, texts[i]).width;
    }
    advances.push(advance);
    after.push(texts[i] ? (measure.spacing?.(owner, ch) ?? 0) : 0);
  }

  // where the bidi algorithm has each on one line
  const along = new Array<number>(n).fill(0);
  const across = new Array<number>(n).fill(0);
  // of its text, with the controls each element in it puts around its own,
  // by the character each code unit is of, -1 for a control
  const units: number[] = [];
  let order: number[] | null = null;
  if (
    chars.some((c) => BIDI.test(c.ch)) ||
    (measure.order && turnsAbout(root, measure))
  ) {
    let all = '';
    const add = (text: string, i: number): void => {
      all += text;
      for (let u = 0; u < text.length; u += 1) units.push(i);
    };
    chars.forEach((c, i) => {
      for (const e of c.chain) {
        if (firsts.get(e) === i) add(measure.controls?.(e)?.[0] ?? '', -1);
      }
      add(c.ch, i);
      for (let k = c.chain.length - 1; k >= 0; k -= 1) {
        const e = c.chain[k];
        if (lasts.get(e) === i) add(measure.controls?.(e)?.[1] ?? '', -1);
      }
    });
    order = measure.order?.(root, all) ?? null;
  }
  const inLine = order
    ? [...new Set(order.map((unit) => units[unit]))].filter((i) => i >= 0)
    : chars.map((_, i) => i);
  // a font may draw two that stand together nearer than each is wide, or
  // further apart: what they come to as one text says, where they are of one
  // run, which bidi has not parted
  const seen: number[] = [];
  for (let i = 0; i < n; i += 1)
    seen.push((seen[i - 1] ?? 0) + (texts[i] ? 1 : 0));
  let left = -1;
  for (const i of inLine) {
    if (!texts[i]) continue;
    const { ch, chain } = chars[i];
    if (
      left >= 0 &&
      Math.abs(seen[i] - seen[left]) === 1 &&
      chars[left].chain === chain &&
      !upright[i] &&
      !upright[left] &&
      !(SHAPED.test(ch) && SHAPED.test(chars[left].ch))
    ) {
      const owner = chain[chain.length - 1];
      // letters read from right to left are ordered by the engine again
      const [a, b] = i < left && RIGHT_TO_LEFT.test(ch) ? [i, left] : [left, i];
      advances[left] +=
        sized(owner, texts[a] + texts[b]).width -
        sized(owner, texts[a]).width -
        sized(owner, texts[b]).width;
    }
    left = i;
  }
  let pen = 0;
  for (const i of inLine) {
    along[i] = pen;
    pen += advances[i] + after[i];
  }

  // `dx` and `dy`, which add up until a list says a place
  const [nameAlong, nameAcross] = down ? ['y', 'x'] : ['x', 'y'];
  const placeAlong: Array<number | undefined> = [];
  const placeAcross: Array<number | undefined> = [];
  const byAlong: number[] = [];
  const byAcross: number[] = [];
  let da = 0;
  let dc = 0;
  for (let i = 0; i < n; i += 1) {
    const a = middle[i] ? undefined : valueFor(i, nameAlong);
    const c = middle[i] ? undefined : valueFor(i, nameAcross);
    placeAlong.push(a === undefined ? undefined : a * back);
    placeAcross.push(c);
    if (a !== undefined) da = 0;
    if (c !== undefined) dc = 0;
    if (!middle[i]) {
      da += (valueFor(i, `d${nameAlong}`) ?? 0) * back;
      dc += valueFor(i, `d${nameAcross}`) ?? 0;
    }
    byAlong.push(da);
    byAcross.push(dc);
  }

  // `textLength`, an element's after those of what it holds
  const stretch = new Array<number>(n).fill(1);
  /** The outermost element so far whose `textLength` a character is in. */
  const fitted = new Array<Element | null>(n).fill(null);
  const fit = (node: Element): void => {
    for (const kid of kids(node)) if (firsts.has(kid)) fit(kid);
    const raw = attr(node, 'textLength')?.trim();
    const from = firsts.get(node);
    const to = lasts.get(node);
    if (!raw || from === undefined || to === undefined) return;
    const want = length(
      raw,
      measure.fontSize(node),
      down ? vh : vw,
      relativeTo(node, measure),
    );
    if (!(want >= 0) || !/^[+.\d]/.test(raw)) return;
    let a = Infinity;
    let b = -Infinity;
    for (let k = from; k <= to; k += 1) {
      const at = along[k] + byAlong[k];
      a = Math.min(a, at);
      b = Math.max(b, at + advances[k]);
    }
    let room = want - (b - a);
    if (attr(node, 'lengthAdjust')?.trim() === 'spacingAndGlyphs') {
      if (!(b > a)) return;
      const by = want / (b - a);
      for (let k = from; k <= to; k += 1) {
        along[k] = a + (along[k] + byAlong[k] - a) * by - byAlong[k];
        advances[k] *= by;
        stretch[k] *= by;
      }
    } else {
      // room between each two of its characters, what an element in it with
      // a `textLength` of its own holds being one of them; from its line's
      // start, whichever way it reads
      const units: number[] = [];
      for (let k = from; k <= to; k += 1) {
        const inner = fitted[k];
        if (middle[k] || (inner && k > from && fitted[k - 1] === inner)) {
          continue;
        }
        units.push(k);
      }
      if (units.length > 1) {
        const visual = units.slice().sort((p, q) => along[p] - along[q]);
        const by = room / (units.length - 1);
        const shifts = new Map(visual.map((k, at) => [k, by * at]));
        let shift = 0;
        for (let k = from; k <= to; k += 1) {
          shift = shifts.get(k) ?? shift;
          along[k] += shift;
        }
      } else room = 0;
    }
    // and what is after it goes on from where it ends now, as every engine
    // has it
    for (let k = to + 1; k < n; k += 1) along[k] += room;
    for (let k = from; k <= to; k += 1) fitted[k] = node;
  };
  fit(root);

  // `x` and `y`: a place each, and each a chunk's start. What a
  // `<textPath>` holds starts at its path's, and what is after one where
  // its path ends
  const paths = new Map<Element, TextLine | null>();
  const pathOf = (e: Element): TextLine | null => {
    let line = paths.get(e);
    if (line === undefined) paths.set(e, (line = lineOfPath(e, measure)));
    return line;
  };
  const chunks: number[] = [];
  let sa = 0;
  let sc = 0;
  for (let i = 0; i < n; i += 1) {
    let a = placeAlong[i];
    let c = placeAcross[i];
    const { path } = chars[i];
    const was = i > 0 ? chars[i - 1].path : null;
    if (path) {
      // no place across a path's line is anywhere on it
      c = undefined;
      if (path !== was) {
        a ??= 0;
        c = 0;
      }
    } else if (was && !middle[i]) {
      const line = pathOf(was);
      const end = line && headingAt(line.lines, line.length);
      if (end) {
        a ??= (down ? end.y : end.x) * back;
        c ??= down ? end.x : end.y;
      }
    } else if (i === 0) {
      a ??= 0;
      c ??= 0;
    }
    if (a !== undefined || c !== undefined) chunks.push(i);
    if (a !== undefined) sa = a - along[i];
    if (c !== undefined) sc = c;
    along[i] += sa + byAlong[i];
    across[i] = sc + byAcross[i];
  }

  // each chunk anchored as its first character's element says, by the end
  // its text starts at
  const rtl = property(root, 'direction') === 'rtl';
  chunks.forEach((start, k) => {
    const end = k + 1 < chunks.length ? chunks[k + 1] : n;
    const { chain } = chars[start];
    const anchor = property(chain[chain.length - 1], 'text-anchor') ?? 'start';
    let a = Infinity;
    let b = -Infinity;
    for (let i = start; i < end; i += 1) {
      a = Math.min(a, along[i]);
      b = Math.max(b, along[i] + advances[i]);
    }
    const at = along[start];
    const shift =
      anchor === 'middle'
        ? at - (a + b) / 2
        : (anchor === 'end') === rtl
          ? at - a
          : at - b;
    if (shift) for (let i = start; i < end; i += 1) along[i] += shift;
  });

  // and raised or lowered by its `baseline-shift`, or by that of what it is
  // in, a `<text>` being a block, which none applies to
  if (shiftsBaselines(root, measure)) {
    const raises = baselineRaises(
      chars.map(({ chain }, i) => {
        const owner = chain[chain.length - 1];
        return { chain, metrics: sized(owner, texts[i] || ' ') };
      }),
      chunks,
      root,
      measure,
    );
    // over the line is to the right of one that runs down
    for (let i = 0; i < n; i += 1) across[i] += down ? raises[i] : -raises[i];
  }

  // and each where that is, or that far along its path
  const offsets = new Map<Element, number>();
  const offsetOf = (e: Element, line: TextLine): number => {
    let offset = offsets.get(e);
    if (offset === undefined) {
      const raw = attr(e, 'startOffset')?.trim() ?? '0';
      const em = measure.fontSize(e);
      offset = length(raw, em, line.length, relativeTo(e, measure));
      // a `pathLength` of 0 puts any but 0 past its end (SVG 2, 9.6.1)
      if (offset && !raw.endsWith('%')) offset *= line.scale;
      offsets.set(e, offset);
    }
    return offset;
  };
  const out: PlacedChar[] = [];
  for (let i = 0; i < n; i += 1) {
    const { chain, path } = chars[i];
    const owner = chain[chain.length - 1];
    const em = measure.fontSize(owner);
    const m = sized(owner, texts[i] || ' ');
    const rotate = rotateFor(i);
    const advance = advances[i];
    let heading = flow?.turn ?? 0;
    let x = down ? across[i] : along[i];
    let y = down ? along[i] * back : across[i];
    let hidden = false;
    if (path) {
      const line = pathOf(path);
      if (!line) hidden = true;
      else {
        const mid = along[i] + advance / 2 + offsetOf(path, line);
        // no font sets a character finer than this
        hidden = !(mid >= -1e-6 && mid <= line.length + 1e-6);
        const at = headingAt(line.lines, mid === mid ? mid : 0);
        if (flow) heading += at.angle - 90;
        else heading = at.angle;
        const [cos, sin] = turned(heading);
        const off = across[i];
        x = at.x - (advance / 2) * cos + (down ? off * sin : -off * sin);
        y = at.y - (advance / 2) * sin + (down ? -off * cos : off * cos);
      }
    }
    // a glyph on its line's baseline, or about the middle of its line
    const central = flow?.central ?? false;
    const baseline =
      ownStyled(owner, 'alignment-baseline', measure) ??
      property(owner, 'dominant-baseline');
    const shift = central
      ? (m.ascent - m.descent) / 2
      : baselineShift(baseline, m.ascent, m.descent, em);
    const adjust = measure.adjust?.(owner) ?? 1;
    out.push({
      owner,
      ...(adjust !== 1 && { size: em * adjust }),
      text: texts[i],
      x,
      y,
      advance,
      after: after[i],
      rtl: RIGHT_TO_LEFT.test(chars[i].ch),
      ascent: m.ascent - shift,
      descent: m.descent + shift,
      heading,
      turn: heading + rotate,
      rotate: heading + rotate - (upright[i] ? 90 : 0),
      origin: upright[i]
        ? [-m.width / 2, (em - m.ascent - m.descent) / 2 + m.ascent]
        : [0, central ? shift : 0],
      stretch: upright[i] ? [1, stretch[i]] : [stretch[i], 1],
      hidden,
      shift: central ? 0 : shift,
      central,
      node: chars[i].node,
      at: chars[i].at,
      units: chars[i].units,
    });
  }
  if (root === el) return out;
  // an element's own: the characters it holds, those of what is in it too
  return out.filter((_, i) => chars[i].chain.includes(el));
}

/** Whether a `<text>` is drawn turned, or stretched one way more than the
 *  other, by the transforms and the viewports around it. */
function turnedText(text: Element, measure: SvgMeasure): boolean {
  const [a, b, c, d] = ctmOf(text, measure);
  const near = 1e-3 * Math.max(Math.abs(a), Math.abs(d), 1e-6);
  return Math.abs(b) > near || Math.abs(c) > near || Math.abs(a - d) > near;
}

/**
 * A `<text>`'s characters where `SvgView` would set them otherwise: placed
 * one by one, or, for a context that sets glyphs level however it is turned
 * (`outlines`), in a drawing that turns them. Null for one it sets as this
 * would, but where it is asked for `anyway`.
 */
export function placedText(
  text: Element,
  measure: SvgMeasure,
  outlines: boolean,
  anyway = false,
): { chars: PlacedChar[]; turned: boolean } | null {
  const turned = outlines && turnedText(text, measure);
  return anyway || turned || needsPlacing(text, measure)
    ? { chars: placedChars(text, measure), turned }
    : null;
}

/** A length of a glyph of the font it is in, which `SvgView` takes for a
 *  share of its size. */
const GLYPH_UNITS = /\d(?:ch|ic|cap)\b/i;
const GLYPH_SPACING = /(?:letter|word)-spacing\s*:[^;]*\d(?:ch|ic|cap)\b/i;

/** Whether an element says its text is spaced by such a length. */
function glyphSpaced(el: Element): boolean {
  return (
    GLYPH_SPACING.test(attr(el, 'style') ?? '') ||
    GLYPH_UNITS.test(attr(el, 'letter-spacing') ?? '') ||
    GLYPH_UNITS.test(attr(el, 'word-spacing') ?? '')
  );
}

/** Whether `SvgView`, which has a list of places and no more, sets a
 *  `<text>` otherwise than `placedChars`. */
function needsPlacing(text: Element, measure: SvgMeasure): boolean {
  if (measure.flow?.(text) || turnsAbout(text, measure)) return true;
  const said = (el: Element): boolean =>
    tag(el) === 'textpath' ||
    attr(el, 'rotate') !== undefined ||
    attr(el, 'textLength') !== undefined ||
    glyphSpaced(el) ||
    (el !== text && shiftOf(el, measure) !== null) ||
    (measure.adjust?.(el) ?? 1) !== 1 ||
    kids(el).some(said);
  if (said(text)) return true;
  // which it inherits
  for (let at = text.parent; at instanceof Element; at = at.parent) {
    if (glyphSpaced(at)) return true;
    if (tag(at) === 'svg') break;
  }
  // and a list would part a mark from what it combines with, which is drawn
  // as the one glyph a face has of the two, with a list or none
  const all = textOf(text);
  return (
    (placesChars(text) && /\p{M}/u.test(all)) || all.normalize('NFC') !== all
  );
}

/**
 * Where the parts of an SVG text's `Text`s a range holds are drawn, in the
 * document's CSS pixels: a rectangle a run of characters on one line, each
 * its em cell, through the text's matrices (CSSOM View 6.2). Null for a
 * `Text` in no SVG text, or none of whose characters are laid out.
 */
export function svgTextRects(
  parts: readonly { node: Text; from: number; to: number }[],
  measure: SvgMeasure,
): Box[] {
  const placed = new Map<Element, PlacedChar[]>();
  const out: Box[] = [];
  for (const { node, from, to } of parts) {
    const parent = node.parent;
    const root = parent instanceof Element ? textRootOf(parent) : null;
    if (!root) continue;
    let chars = placed.get(root);
    if (!chars) placed.set(root, (chars = placedChars(root, measure)));
    const m = screenCtmOf(root, measure);
    if (!m) continue;
    let run: Box | null = null;
    let last: PlacedChar | null = null;
    for (const c of chars) {
      if (c.node !== node || c.at + c.units <= from || c.at >= to) continue;
      // past its path's end it is drawn nowhere, and a mark is in the cell
      // of what it combines with
      if (c.hidden || !(c.advance > 0)) continue;
      const cell = charBox(c);
      const [cos, sin] = turned(last?.heading ?? 0);
      const follows: boolean =
        !!last &&
        last.turn === c.turn &&
        Math.abs(last.x + last.advance * cos - c.x) < 0.01 &&
        Math.abs(last.y + last.advance * sin - c.y) < 0.01;
      if (run && !follows) {
        out.push(through(m, run));
        run = null;
      }
      run = union(run, cell);
      last = c;
    }
    if (run) out.push(through(m, run));
  }
  return out;
}

/** `getBBox` (SVG 2, 8.10): what an element takes up in its own user units,
 *  a child's through its transform, and no stroke. */
export function bboxOf(el: Element, measure: SvgMeasure): Box | null {
  const name = tag(el);
  const em = measure.fontSize(el);
  switch (name) {
    case 'text':
    case 'tspan':
    case 'textpath':
      return textBox(el, measure);
    case 'path':
    case 'rect':
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'polyline':
    case 'polygon': {
      let box: Box | null = null;
      for (const line of shapeLines(el, measure)) {
        for (let i = 0; i + 1 < line.length; i += 2) {
          box = union(box, { x: line[i], y: line[i + 1], width: 0, height: 0 });
        }
      }
      // a shape with no area is a shape not drawn, and not one at its corner
      return FLAT.test(name) && box && !(box.width > 0 && box.height > 0)
        ? null
        : box;
    }
    case 'use': {
      // what it draws, in its own user units, moved by its `x` and `y`
      // (SVG 2, 5.6.2): a symbol's content as it stands, anything else
      // through its own transform
      const href = (attr(el, 'href') ?? attr(el, 'xlink:href') ?? '').trim();
      const target = href.startsWith('#')
        ? elementByIdIn(el, href.slice(1))
        : null;
      // a `<use>` that reaches itself, through what it names, draws nothing
      if (!target || MEASURING_USES.has(el)) return null;
      MEASURING_USES.add(el);
      let box: Box | null = null;
      try {
        if (tag(target) === 'symbol') {
          for (const kid of kids(target)) {
            const inner = bboxOf(kid, measure);
            if (inner)
              box = union(box, through(ownTransform(kid, measure), inner));
          }
        } else {
          const inner = bboxOf(target, measure);
          if (inner) box = through(ownTransform(target, measure), inner);
        }
      } finally {
        MEASURING_USES.delete(el);
      }
      if (!box) return null;
      const svg = viewportOf(el);
      const [pw, ph] = svg ? viewportSize(svg, measure) : [0, 0];
      const rel = relativeTo(el, measure);
      return through(
        [
          1,
          0,
          0,
          1,
          length(geometry(el, 'x', measure), em, pw, rel),
          length(geometry(el, 'y', measure), em, ph, rel),
        ],
        box,
      );
    }
    case 'image':
    case 'foreignobject': {
      const svg = viewportOf(el);
      const [pw, ph] = svg ? viewportSize(svg, measure) : [0, 0];
      const rel = relativeTo(el, measure);
      // a size that is `auto`, none or negative — an error, so `auto` — is
      // an image's natural size, or of its other side through its ratio,
      // and a foreignObject's 0 (SVG 2, 12.3.3 and 23.2); one rendered as
      // nothing has no box (svgwg#1018)
      const given = (name: string): boolean => {
        const v = (geometry(el, name, measure) ?? '').trim();
        return v !== '' && v.toLowerCase() !== 'auto' && !v.startsWith('-');
      };
      let width = given('width')
        ? length(geometry(el, 'width', measure), em, pw, rel)
        : null;
      let height = given('height')
        ? length(geometry(el, 'height', measure), em, ph, rel)
        : null;
      const natural = name === 'image' ? measure.imageSize?.(el) : null;
      if (natural && (width === null || height === null)) {
        const ratio = natural.ratio;
        // and the default object size where it has none (CSS Images 3, 5.2)
        if (width === null && height === null) {
          width =
            natural.width ??
            (natural.height && ratio ? natural.height * ratio : 300);
          height = natural.height ?? (ratio ? width / ratio : 150);
        } else if (width === null) {
          width = ratio ? height! * ratio : (natural.width ?? 300);
        } else {
          height = ratio ? width / ratio : (natural.height ?? 150);
        }
      }
      if (name === 'foreignobject') {
        // what it holds is laid out whatever its size, from its corner, as
        // mermaid and d3 size one from its label, so its box stays for that
        // (`drawnWithin`), and `getBBox` reads one of no area as none
        // (`svgAnswer`)
        width = width !== null && width > 0 ? width : 0;
        height = height !== null && height > 0 ? height : 0;
      } else if (
        width === null ||
        height === null ||
        !(width > 0) ||
        !(height > 0)
      ) {
        return null;
      }
      return {
        x: length(geometry(el, 'x', measure), em, pw, rel),
        y: length(geometry(el, 'y', measure), em, ph, rel),
        width,
        height,
      };
    }
    default: {
      let box: Box | null = null;
      for (const kid of kids(el)) {
        if (/^(title|desc|metadata|style|script)$/i.test(kid.name)) continue;
        if (unrendered(kid, measure)) continue;
        const inner = bboxOf(kid, measure);
        // one of no area draws nothing, though it keeps a box for what it
        // holds, so it is none of its group's (svgwg#1018)
        if (
          inner &&
          tag(kid) === 'foreignobject' &&
          !(inner.width && inner.height)
        )
          continue;
        if (inner) box = union(box, through(ownTransform(kid, measure), inner));
      }
      return box;
    }
  }
}
/**
 * An element's stroke bounding box (SVG 2, 8.10) in its own user units: a
 * shape's fill box grown by half its stroke's width all round where it is
 * stroked, and a container's the union of what it holds, each through its
 * transform. What a `stroke-box` is of: a group's took no stroke of what
 * is in it, and a circle cut to it was the fill box's (WPT's
 * clip-path-strokeBox-1c).
 */
export function strokeBoxOf(
  el: Element,
  measure: SvgMeasure,
  /** What the rules give an element of the drawing, where its cascade is
   *  at hand: a `stroke-width` a rule gives a `<g>`'s child is its stroke
   *  as much as one its attribute or its `style` says. */
  styles: ShapeStylesOf = (at) => measure.shape?.(at),
): Box | null {
  const name = tag(el);
  switch (name) {
    case 'path':
    case 'rect':
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'polyline':
    case 'polygon': {
      const box = bboxOf(el, measure);
      if (!box) return null;
      const stroke = styledProperty(el, 'stroke', styles);
      if (!stroke || stroke.toLowerCase() === 'none') return box;
      const em = measure.fontSize(el);
      const width = length(
        styledProperty(el, 'stroke-width', styles) ?? '1',
        em,
        0,
      );
      const half = width > 0 ? width / 2 : 0;
      return {
        x: box.x - half,
        y: box.y - half,
        width: box.width + 2 * half,
        height: box.height + 2 * half,
      };
    }
    case 'g':
    case 'a':
    case 'switch':
    case 'svg': {
      let box: Box | null = null;
      for (const kid of kids(el)) {
        if (/^(title|desc|metadata|style|script)$/i.test(kid.name)) continue;
        if (unrendered(kid, measure)) continue;
        const inner = strokeBoxOf(kid, measure, styles);
        if (inner) box = union(box, through(ownTransform(kid, measure), inner));
      }
      return box;
    }
    default:
      return bboxOf(el, measure);
  }
}

/** Where an element is drawn, in the document's CSS pixels. */
export function drawnBox(el: Element, measure: SvgMeasure): Box | null {
  const box = bboxOf(el, measure);
  const ctm = screenCtmOf(el, measure);
  return box && ctm ? through(ctm, box) : null;
}

/** The element of a tree with an `id`, the first in its order: what a
 *  `url(#id)` in a drawing names. */
function elementByIdIn(from: Element, id: string): Element | null {
  let top: AnyNode = from;
  while (top.parent) top = top.parent;
  const walk = (node: AnyNode): Element | null => {
    if (!('children' in node)) return null;
    for (const kid of node.children) {
      if (!(kid instanceof Element)) continue;
      if (kid.attribs.id === id) return kid;
      const found = walk(kid);
      if (found) return found;
    }
    return null;
  };
  return walk(top);
}

/** The box two boxes share, null where they share none. */
function overlap(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : null;
}

/** The pointer-events values that hit only what is visible. */
const VISIBLE_HITS =
  /^(?:visiblepainted|visiblefill|visiblestroke|visible|auto)$/;

/**
 * Where an element is drawn as `getIntersectionList`, `getEnclosureList`,
 * `checkIntersection` and `checkEnclosure` see it (SVG 2, 5.11.2): its box
 * in the document's CSS pixels, cut by the clip paths it and the elements
 * around it name, each `<clipPath>`'s region the box of what it holds in
 * the user space of what it clips. Null where a pointer could not hit it:
 * not rendered, `pointer-events: none`, or hidden where its pointer events
 * are only of what is visible.
 */
export function hitBox(el: Element, measure: SvgMeasure): Box | null {
  if (unrendered(el, measure)) return null;
  for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
    if (attr(at, 'display') === 'none') return null;
    if (isSvg(at) && !viewportOf(at)) break;
  }
  const events = (
    inheritedProperty(el, 'pointer-events') ?? 'visiblepainted'
  ).toLowerCase();
  if (events === 'none') return null;
  const visibility = (
    inheritedProperty(el, 'visibility') ?? 'visible'
  ).toLowerCase();
  if (VISIBLE_HITS.test(events) && visibility !== 'visible') return null;
  let box = drawnBox(el, measure);
  for (
    let at: AnyNode | null = el;
    box && at instanceof Element;
    at = at.parent
  ) {
    const clip = /url\(\s*['"]?#([^'")\s]+)/i.exec(
      ownProperty(at, 'clip-path') ?? '',
    );
    const path = clip ? elementByIdIn(at, clip[1]) : null;
    if (path && tag(path) === 'clippath') {
      let region: Box | null = null;
      for (const kid of kids(path)) {
        const inner = bboxOf(kid, measure);
        if (inner)
          region = union(region, through(ownTransform(kid, measure), inner));
      }
      const ctm = screenCtmOf(at, measure);
      box = region && ctm ? overlap(box, through(ctm, region)) : null;
    }
    if (isSvg(at) && !viewportOf(at)) break;
  }
  return box;
}

/** The outline a shape is hit by where it has no fill to be: each piece of
 *  it, in the document's CSS pixels, `x1, y1, x2, y2`, one after another,
 *  behind how far its stroke reaches from it. None for a shape that is filled, or hit inside all the same. */
function hitLines(el: Element, measure: SvgMeasure): number[] {
  if (!SHAPES.test(tag(el))) return [];
  const events = (
    inheritedProperty(el, 'pointer-events') ?? 'visiblepainted'
  ).toLowerCase();
  if (!/^(?:visible)?(?:painted|stroke)$|^auto$/.test(events)) return [];
  const styles = measure.shape && ((at: Element) => measure.shape!(at));
  const fill = styledProperty(el, 'fill', styles)?.trim();
  if (!/stroke$/.test(events) && fill !== 'none') return [];
  const ctm = screenCtmOf(el, measure);
  if (!ctm) return [];
  // half of how wide it is, which reaches that far either side
  const width = parseFloat(styledProperty(el, 'stroke-width', styles) ?? '1');
  const out: number[] = [
    ((width >= 0 ? width : 1) / 2) *
      Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])),
  ];
  for (const line of shapeLines(el, measure)) {
    for (let i = 2; i + 1 < line.length; i += 2) {
      for (const k of [i - 2, i]) {
        out.push(
          ctm[0] * line[k] + ctm[2] * line[k + 1] + ctm[4],
          ctm[1] * line[k] + ctm[3] * line[k + 1] + ctm[5],
        );
      }
    }
  }
  return out;
}

/** A property an element sets itself, in its `style` or as an attribute,
 *  and does not inherit: a `clip-path`. */
function ownProperty(el: Element, name: string): string | undefined {
  const style = attr(el, 'style');
  if (style) {
    const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;!]+)`, 'i').exec(
      style,
    );
    if (m) return m[1].trim();
  }
  return attr(el, name)?.trim();
}

/** What an element says of a property that does not inherit: by its `style`,
 *  a rule or its attribute. */
function ownStyled(
  el: Element,
  name: string,
  measure: SvgMeasure,
): string | undefined {
  const style = attr(el, 'style');
  if (style && new RegExp(`(?:^|;)\\s*${name}\\s*:`, 'i').test(style)) {
    return ownProperty(el, name);
  }
  return measure.shape?.(el)?.[name] ?? attr(el, name)?.trim();
}

/** An element's `baseline-shift`, or null for none. */
function shiftOf(el: Element, measure: SvgMeasure): string | null {
  const shift = ownStyled(el, 'baseline-shift', measure)?.toLowerCase();
  return !shift || shift === 'baseline' || parseFloat(shift) === 0
    ? null
    : shift;
}

function shiftsBaselines(el: Element, measure: SvgMeasure): boolean {
  return kids(el).some(
    (kid) => shiftOf(kid, measure) !== null || shiftsBaselines(kid, measure),
  );
}

/** An element's line height by the `style`s and attributes around it, in
 *  user units, or null where it is its font's own. */
function lineHeightOf(el: Element, measure: SvgMeasure): number | null {
  const own = measure.fontSize(el);
  for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
    const style = attr(at, 'style') ?? '';
    const said =
      /(?:^|;)\s*line-height\s*:\s*([^;!]+)/i.exec(style) ??
      /(?:^|;)\s*font\s*:[^;!/]*\/\s*([^\s;!]+)/i.exec(style);
    if (said) {
      const value = said[1].trim().toLowerCase();
      if (value === 'normal') return null;
      if (/^[+.\d]+$/.test(value)) return parseFloat(value) * own;
      const em = measure.fontSize(at);
      return length(value, em, em, relativeTo(at, measure));
    }
    if (isSvg(at)) break;
  }
  return null;
}

/**
 * How far each character is raised by the `baseline-shift`s of the elements
 * it is in (CSS Inline 3, 4.2.2): a length, a percentage of the element's
 * line height, or a part of its parent's size for the two keywords. One set
 * against the edges or the middle of its line box goes there with all it
 * holds, the line box of a chunk being as tall as what is on it is before
 * any goes, since SVG has it stand on the line's own baseline.
 */
function baselineRaises(
  chars: readonly {
    chain: readonly Element[];
    metrics: { ascent: number; descent: number };
  }[],
  chunks: readonly number[],
  root: Element,
  measure: SvgMeasure,
): number[] {
  const own = new Map<Element, { raise: number; edge: string | null }>();
  const shiftIn = (el: Element) => {
    let known = own.get(el);
    if (known) return known;
    known = { raise: 0, edge: null };
    const shift = shiftOf(el, measure);
    if (shift === 'top' || shift === 'center' || shift === 'bottom') {
      known.edge = shift;
    } else if (shift === 'sub' || shift === 'super') {
      const size = measure.fontSize(el.parent as Element);
      known.raise =
        shift === 'sub' ? -(size / 5 + size / 16) : size / 3 + size / 16;
    } else if (shift !== null) {
      const em = measure.fontSize(el);
      const by = shift.includes('%')
        ? (lineHeightOf(el, measure) ??
          measure.text(el, ' ').ascent + measure.text(el, ' ').descent)
        : 0;
      known.raise = length(shift, em, by, relativeTo(el, measure)) || 0;
    }
    own.set(el, known);
    return known;
  };
  const raises: number[] = [];
  // the outermost box each is in that goes to an edge
  const edges: (Element | null)[] = [];
  const rooms: { over: number; under: number }[] = [];
  for (const { chain, metrics } of chars) {
    let raise = 0;
    let edge: Element | null = null;
    for (const el of chain) {
      if (el === root) continue;
      const shift = shiftIn(el);
      raise += shift.raise;
      if (shift.edge) edge ??= el;
    }
    raises.push(raise);
    edges.push(edge);
    const { ascent, descent } = metrics;
    const height =
      lineHeightOf(chain[chain.length - 1], measure) ?? ascent + descent;
    const lead = (height - ascent - descent) / 2;
    rooms.push({ over: raise + ascent + lead, under: descent + lead - raise });
  }
  chunks.forEach((start, k) => {
    const end = k + 1 < chunks.length ? chunks[k + 1] : chars.length;
    const line = { over: -Infinity, under: -Infinity };
    const held = new Map<Element, { over: number; under: number }>();
    for (let i = start; i < end; i += 1) {
      const into = [line];
      const edge = edges[i];
      if (edge) {
        let room = held.get(edge);
        if (!room) {
          held.set(edge, (room = { over: -Infinity, under: -Infinity }));
        }
        into.push(room);
      }
      for (const room of into) {
        room.over = Math.max(room.over, rooms[i].over);
        room.under = Math.max(room.under, rooms[i].under);
      }
    }
    for (let i = start; i < end; i += 1) {
      const edge = edges[i];
      if (!edge) continue;
      const room = held.get(edge)!;
      const to = shiftIn(edge).edge;
      const up = line.over - room.over;
      const by = room.under - line.under;
      raises[i] += to === 'top' ? up : to === 'bottom' ? by : (up + by) / 2;
    }
  });
  return raises;
}

/** Where a rectangle in an element, from its corner in its user units, is
 *  drawn: what a `<foreignObject>` holds, in the document's CSS pixels. */
export function drawnWithin(
  el: Element,
  rect: Box,
  measure: SvgMeasure,
): Box | null {
  const box = bboxOf(el, measure);
  const ctm = screenCtmOf(el, measure);
  if (!box || !ctm) return null;
  return through(ctm, { ...rect, x: box.x + rect.x, y: box.y + rect.y });
}

/** What one of a unit comes to for an element's length attribute, in user
 *  units (SVG 2, 4.6.2): a percentage of its viewport along an axis — the
 *  nearest `<svg>`'s, or what holds an outermost one —, an `em` its font,
 *  and every other unit its style's. A length of no element is a
 *  percentage of 100. */
export function unitSize(
  el: Element | null,
  unit: string,
  axis: string,
  measure: SvgMeasure,
): number | null {
  if (unit === 'em' && el) return measure.fontSize(el);
  if (unit !== '%') return measure.unit(el, unit);
  if (!el) return 1;
  const svg = viewportOf(el);
  let size: [number, number] | null = null;
  if (svg) size = viewportSize(svg, measure);
  else if (el.parent instanceof Element) {
    const box = measure.box(el.parent);
    if (box) size = [box.width, box.height];
  }
  if (!size) return null;
  const [w, h] = size;
  const base =
    axis === 'x' ? w : axis === 'y' ? h : Math.sqrt((w * w + h * h) / 2);
  return base / 100;
}

/** The length of an outline as the engines measure a path, in single
 *  precision, each coordinate and each step a `float`: what
 *  getTotalLength answers, whose IDL is a `float` too. Summed in double, a
 *  path of 50, 100 and two sides of 150 and 200 came to 500.0000162, and
 *  a page that compares it with 500 finds it is not. */
function floatLength(lines: number[][]): number {
  const f = Math.fround;
  let total = 0;
  for (const line of lines) {
    for (let i = 2; i + 1 < line.length; i += 2) {
      const dx = f(f(line[i]) - f(line[i - 2]));
      const dy = f(f(line[i + 1]) - f(line[i - 1]));
      total = f(total + f(Math.sqrt(f(f(dx * dx) + f(dy * dy)))));
    }
  }
  return total;
}

/** The shapes whose path is none where they have no size. */
const EMPTY_UNSIZED = /^(rect|circle|ellipse)$/;

/** Whether an element of text, or one in it, has letters or words spaced. */
function spaces(el: Element, measure: SvgMeasure): boolean {
  return (
    !!measure.spacing?.(el, ' ') || kids(el).some((kid) => spaces(kid, measure))
  );
}

/** Whether an element has a box of nothing for being no part of the
 *  rendering. What is around it does not count: a shape in a `<defs>` or under
 *  `display: none` has the box it would have if it were rendered (SVG 2,
 *  8.10), and a `<symbol>` itself, or a shape that is `display: none`, has
 *  none in any engine. */
function unboxed(el: Element, measure: SvgMeasure): boolean {
  if (isSvg(el)) return unrendered(el, measure);
  if (passedOver(el) || NEVER_DRAWN.test(tag(el))) return true;
  const said =
    /(?:^|;)\s*display\s*:\s*([^;!]+)/i.exec(attr(el, 'style') ?? '')?.[1] ??
    measure.shape?.(el)?.display ??
    attr(el, 'display');
  return said?.trim().toLowerCase() === 'none';
}

/** An element's box as `getBBox()` is asked for it: of its fill, of its
 *  stroke, or of both (SVG 2, 4.6.3). */
function askedBox(el: Element, measure: SvgMeasure, of: number): Box | null {
  const fill = of & 1 ? bboxOf(el, measure) : null;
  // a path that only moves is a box of no size where it came to
  const moved =
    of & 3 && tag(el) === 'path' && !bboxOf(el, measure)
      ? lastMove(measure.pathData?.(el) ?? attr(el, 'd') ?? '')
      : null;
  if (moved) return { x: moved[0], y: moved[1], width: 0, height: 0 };
  return of & 2 ? union(fill, strokedBox(el, measure)) : fill;
}

/** The box around an element's stroke as it is drawn, its caps and joins
 *  counted, or null where nothing of it is stroked. */
function strokedBox(el: Element, measure: SvgMeasure): Box | null {
  if (!STROKED.test(tag(el))) {
    if (!/^(g|a|switch|svg)$/.test(tag(el))) return null;
    let box: Box | null = null;
    for (const kid of kids(el)) {
      if (unrendered(kid, measure)) continue;
      const inner = strokedBox(kid, measure);
      if (inner) box = union(box, through(ownTransform(kid, measure), inner));
    }
    return box;
  }
  const property = (name: string): string | undefined =>
    styledProperty(el, name, (at) => measure.shape?.(at));
  const stroke = property('stroke');
  if (!stroke || stroke.toLowerCase() === 'none') return null;
  const fill = bboxOf(el, measure);
  const half =
    length(property('stroke-width') ?? '1', measure.fontSize(el), 0) / 2;
  if (!fill || !(half > 0)) return null;
  const cap = property('stroke-linecap') ?? 'butt';
  const join = property('stroke-linejoin') ?? 'miter';
  const limit = Math.max(1, Number(property('stroke-miterlimit') ?? 4) || 4);
  let box: Box | null = null;
  const at = (x: number, y: number, r = 0): void => {
    box = union(box, { x: x - r, y: y - r, width: 2 * r, height: 2 * r });
  };
  for (const line of shapeLines(el, measure)) {
    const steps: [x0: number, y0: number, ux: number, uy: number][] = [];
    const n = line.length;
    for (let i = 2; i + 1 < n; i += 2) {
      const dx = line[i] - line[i - 2];
      const dy = line[i + 1] - line[i - 1];
      const len = Math.hypot(dx, dy);
      if (!(len > 0)) continue;
      const [ux, uy] = [dx / len, dy / len];
      steps.push([line[i - 2], line[i - 1], ux, uy]);
      for (const side of [half, -half]) {
        at(line[i - 2] - uy * side, line[i - 1] + ux * side);
        at(line[i] - uy * side, line[i + 1] + ux * side);
      }
    }
    if (!steps.length) {
      // a line of no length is a dot where its cap is round or square
      if (n >= 4 && cap !== 'butt') at(line[0], line[1], half);
      continue;
    }
    const joined = closes(el, line);
    if (!joined && cap !== 'butt') {
      const last = steps[steps.length - 1];
      for (const [x, y, ux, uy] of [
        [steps[0][0], steps[0][1], -steps[0][2], -steps[0][3]],
        [line[n - 2], line[n - 1], last[2], last[3]],
      ]) {
        if (cap === 'round') at(x, y, half);
        else {
          for (const side of [half, -half])
            at(x + ux * half - uy * side, y + uy * half + ux * side);
        }
      }
    }
    for (let i = 0; i < steps.length - (joined ? 0 : 1); i += 1) {
      const [, , aux, auy] = steps[i];
      const [x, y, bux, buy] = steps[(i + 1) % steps.length];
      if (join === 'round') {
        at(x, y, half);
        continue;
      }
      if (join === 'bevel') continue;
      const cross = aux * buy - auy * bux;
      const cosHalf = Math.sqrt(Math.max(0, (1 + aux * bux + auy * buy) / 2));
      if (!cross || !(cosHalf > 0) || 1 / cosHalf > limit) continue;
      const out = (cross > 0 ? half : -half) / 2 / (cosHalf * cosHalf);
      at(x + (auy + buy) * out, y - (aux + bux) * out);
    }
  }
  return box;
}
const STROKED = /^(path|rect|circle|ellipse|line|polyline|polygon)$/;

/** What the facade asks of a drawing, as the numbers it reads back. */
export function svgAnswer(
  question: string,
  el: Element,
  measure: SvgMeasure,
  distance: number,
  second = 0,
): readonly number[] | null {
  const box = (b: Box | null): number[] | null =>
    b && [b.x, b.y, b.width, b.height];
  switch (question) {
    case 'bbox': {
      // `distance` is what the page asked the box of: 1 the fill, 2 the
      // stroke (`SVGBoundingBoxOptions`)
      if (unboxed(el, measure)) return null;
      const b = askedBox(el, measure, distance);
      // a foreignObject of no area is rendered as nothing, whose box is
      // nothing (svgwg#1018)
      const none =
        b !== null &&
        tag(el) === 'foreignobject' &&
        !(b.width > 0 && b.height > 0);
      return box(none ? null : b);
    }
    // an element nothing renders has no layout box, so no client rect (CSSOM
    // View, `getClientRects`)
    case 'drawn':
      return unrendered(el, measure) ? null : box(drawnBox(el, measure));
    case 'hit': {
      const hit = hitBox(el, measure);
      return (
        hit && [hit.x, hit.y, hit.width, hit.height, ...hitLines(el, measure)]
      );
    }
    case 'ctm':
      return ctmOf(el, measure);
    case 'screenCtm':
      return screenCtmOf(el, measure);
    case 'length':
      return [floatLength(shapeLines(el, measure))];
    case 'point': {
      // a path with no segment has no point to answer (SVG 2, 4.6.4), nor
      // has a rectangle, a circle or an ellipse of no size, whose path is
      // none as every engine makes it
      const lines = shapeLines(el, measure);
      if (
        lines.some((line) => line.length >= 2) &&
        !(EMPTY_UNSIZED.test(tag(el)) && totalLength(lines) === 0)
      ) {
        return pointAt(lines, distance);
      }
      // a move alone is a point, as every engine answers it
      const move =
        tag(el) === 'path'
          ? firstMove(measure.pathData?.(el) ?? attr(el, 'd') ?? '')
          : null;
      return move ?? [NaN];
    }
    case 'inFill':
    case 'inStroke': {
      const [x, y] = [distance, second];
      return [
        (question === 'inFill' ? pointInFill : pointInStroke)(el, measure, x, y)
          ? 1
          : 0,
      ];
    }
    case 'textLength': {
      // what its characters advance by, a stretch of their glyphs in it and
      // room `textLength` puts between them not (SVG 2, 11.13.1)
      if (unrendered(el, measure)) return [0];
      const root = textRootOf(el);
      if (root && (placesText(root, measure) || spaces(el, measure))) {
        let sum = 0;
        for (const c of placedChars(el, measure)) sum += c.advance + c.after;
        return [sum];
      }
      return [measure.text(el, el.children.map(textOf).join('')).width];
    }
    // an element of text's characters as they are laid out, `CHAR_NUMBERS` a
    // character: where it starts, how far it goes, where it ends, its box
    // and how far its glyph is turned (`placedChars`); then how long it is
    // with the space after it, its cell — its left end, its heading, how far
    // it reaches over and under its baseline — and the text node it is in,
    // by its place among the element's, with where in it
    case 'chars': {
      // text that is not rendered has no characters (SVG 2, 11.9)
      if (unrendered(el, measure)) return null;
      const out: number[] = [];
      const nodes = new Map<AnyNode, number>();
      const number = (at: Element): void => {
        for (const kid of at.children) {
          if (kid instanceof Text) nodes.set(kid, nodes.size);
          else if (kid instanceof Element) number(kid);
        }
      };
      number(el);
      let base: PlacedChar | null = null;
      for (const own of placedChars(el, measure)) {
        // a mark is where what it combines with is, and as large: the two
        // are one typographic character (SVG 2, 11.9)
        if (own.text || !base) base = own;
        const c = own.text ? own : base;
        // it ends along its own way, which its `rotate` turns (SVG 2, 11.9)
        const [cos, sin] = turned(c.turn);
        const box = charBox(c);
        const ends = [c.x, c.y, c.x + c.advance * cos, c.y + c.advance * sin];
        // one that reads from right to left starts at its right
        const [sx, sy, ex, ey] = c.rtl
          ? [ends[2], ends[3], ends[0], ends[1]]
          : ends;
        out.push(
          sx,
          sy,
          own.advance,
          ex,
          ey,
          box.x,
          box.y,
          box.width,
          box.height,
          c.rotate,
          own.advance + own.after,
          c.x,
          c.y,
          c.turn,
          // and no cell for one past its path's end, drawn nowhere
          c.hidden ? 0 : c.ascent,
          c.hidden ? 0 : c.descent,
          nodes.get(own.node) ?? -1,
          own.at,
          own.units,
        );
      }
      return out;
    }
    default:
      return null;
  }
}
/** All the text under a node. */
function textOf(node: AnyNode): string {
  if (node instanceof Text) return node.data;
  return node instanceof Element ? node.children.map(textOf).join('') : '';
}
