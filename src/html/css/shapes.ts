// What a style sheet says of the shapes in a drawing.
//
// An inline `<svg>` is a replaced box: the box builder stops at it, and no
// computed style is made for what is inside. `fill`, `stroke` and their kin
// are properties all the same (SVG 2, 6.2 and 13.2), which a rule of the
// document's sets on a `<path>` as it would on a paragraph — a logo's
// `.dark .logo path { fill: #fff }` — and a drawing exported with a style
// sheet of its own, `.st0 { fill: #fff }` on `<path class="st0">`, has all
// its colours in one. So the cascade is run for them narrowly
// (`Cascade.shapeStyles`): over the rules that declare one of the
// properties here, and down to values `SvgView` reads from a `style`
// attribute, which is where the drawing's copy of an element carries them
// (`svg.ts`). A `ComputedStyle` per `<path>` would be a few hundred
// properties for the dozen a shape has, on a page of hundreds of icons.
import type { Element } from 'domhandler';
import { LIGHT_DARK, SYSTEM_COLOR, lightDark, systemColors } from './color.js';
import { familyList, withoutQuotedGenerics } from './parse.js';
import {
  inkColor,
  parseAlpha,
  parseColor,
  parseLength,
  splitValue,
  trimValue,
  splitCommas,
} from './values.js';
import { corsKeyed } from '../url.js';
import type { UnitContext } from './values.js';

/**
 * What a length in a drawing is of besides its own font size and its
 * viewport, in CSS pixels, which are its user units: the root element's
 * font size, a `rem`, and the sides of the document's viewport, a `vw` and
 * its kin (`Cascade.drawingUnits`). Unzoomed, since what zooms a drawing
 * is the scale it is drawn at (`paintSvg`): a `1vw` in a drawing under
 * `zoom: 4` is a hundredth of the viewport in user units, drawn four
 * device pixels to each.
 */
export interface DrawingUnits {
  rem: number;
  vw: number;
  vh: number;
}

/** What the rules give one element of a drawing: each property they set,
 *  as `SvgView` reads it — `inherit` for one they put back to what the
 *  element inherits, over its own attribute. */
export type ShapeStyle = Readonly<Record<string, string>>;

/** The name a `ShapeStyle` has a `::selection`'s `text-shadow` by, which is
 *  cast beside the text's own and not in place of it. */
export const SELECTION_SHADOW = '-rx-selection-text-shadow';

/** What the rules give the elements of one drawing, and all of it as a
 *  string: what a drawing's tree was last made with (`SvgDrawing`). */
export interface ShapeStyles {
  /** Each element's, where it stands. */
  readonly of: ReadonlyMap<Element, ShapeStyle>;
  /**
   * What they give the copy a `<use>` draws, by the `<use>`, then by each
   * element of the copy's original; null where they give none. A copy is
   * styled in a tree of its own, which its original is the top of (SVG 2,
   * 5.5.3, as Chrome has it): a rule finds no ancestor of that element's
   * and none of the `<use>`'s, and no sibling of it, and what the top
   * inherits is the `<use>`'s. So `symbol .line` reaches a sprite's line
   * where `.sprite .line` does not, and an element a `<use>` draws may be
   * styled otherwise than where it stands.
   */
  readonly used: ReadonlyMap<Element, ReadonlyMap<Element, ShapeStyle>> | null;
  readonly key: string;
}

/** The id a `<use>` names the element it draws by: a fragment of its
 *  `href`, percent-decoded. One in another document is none here, where
 *  nothing is fetched for a drawing. */
export function useHref(el: Element): string | null {
  const href = (el.attribs.href ?? el.attribs['xlink:href'] ?? '').trim();
  return href.length > 1 && href.startsWith('#')
    ? decodedId(href.slice(1))
    : null;
}

/** A URL's fragment as the id it names: percent-decoded, and as it is
 *  written where it is no encoding of anything. */
export function decodedId(id: string): string {
  if (!id.includes('%')) return id;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

/** What a drawing's element's basic-shape `clip-path` is handed to its
 *  copy as: `CLIP_PATH`, the fill rule, a space, and the path data in user
 *  units — or `none` where it cannot be laid down. */
export const CLIP_PATH = 'rx-clip ';

/** The properties that name another element of the document by a
 *  `url(#…)`: a paint server, a marker, a clip path, a mask, a filter. */
const REFERRING = [
  'fill',
  'stroke',
  'marker-start',
  'marker-mid',
  'marker-end',
  'clip-path',
  'mask',
  'filter',
];

/** A `url()` naming an element by its id, written as a property has it. */
const URL_ID = /url\(\s*['"]?\s*#([^'")\s]+)\s*['"]?\s*\)/g;

/**
 * Each id an element of a drawing names by a `url(#…)`: in a property
 * above, as an attribute, or anywhere in its `style`, the `marker`
 * shorthand among it — and the gradient or pattern one takes after
 * (`href`). `attribs` may be what the rules give the element
 * (`ShapeStyle`), which names no `style`. Such a reference is to the
 * document, not to the drawing it is made in (SVG 2, 16.1, "Linking"): a
 * flow editor draws each edge in an `<svg>` of its own, and the `<marker>`s
 * of its arrowheads in another.
 */
export function urlIds(
  name: string,
  attribs: Readonly<Record<string, string>>,
  each: (id: string) => void,
): void {
  const read = (value: string | undefined): void => {
    if (!value || !value.includes('url(')) return;
    for (const m of value.matchAll(URL_ID)) each(m[1]);
  };
  for (const prop of REFERRING) read(attribs[prop]);
  read(attribs.style);
  const local = name.slice(name.indexOf(':') + 1).toLowerCase();
  if (
    local === 'lineargradient' ||
    local === 'radialgradient' ||
    local === 'pattern'
  ) {
    const href = attribs.href ?? attribs['xlink:href'] ?? '';
    if (href.length > 1 && href.startsWith('#')) each(href.slice(1));
  }
}

/** A `url()` naming an element of another document by its fragment: the
 *  document's URL in the second group, the id in the third. */
const URL_DOCUMENT =
  /url\(\s*(['"]?)([^'")\s#](?:[^'")\s#]|(?<=url\(\s*['"][^'"]*)\))*)#([^'")\s]+)\1\s*\)/g;

/**
 * Each element of another document a drawing's element names by a `url()`
 * in a property that refers (`REFERRING`), as an attribute, in its `style`,
 * or as the rules give it: the document's URL as it is written, and the id
 * its fragment names (CSS Masking 1, 5.1; SVG 2, 13.3: a paint server, a
 * marker, a clip path, a mask or a filter may be in another document). A
 * `data:` URL is read where it stands, and names no document to fetch. The URL
 * is a store's key for a CORS request, which is how a browser asks for one:
 * another origin's is the document's to draw only where its response says so
 * to a request that asked.
 */
export function urlDocuments(
  attribs: Readonly<Record<string, string>>,
  each: (url: string, id: string) => void,
): void {
  const read = (value: string | undefined): void => {
    if (!value || !value.includes('url(')) return;
    for (const m of value.matchAll(URL_DOCUMENT)) {
      if (!/^data:/i.test(m[2])) each(corsKeyed(m[2], 'anonymous'), m[3]);
    }
  };
  for (const prop of REFERRING) read(attribs[prop]);
  read(attribs.style);
}

/** Whether an element is a `<use>`, with a prefix or not. */
export function isUse(el: Element): boolean {
  const name = el.name;
  if (name === 'use') return true;
  const i = name.indexOf(':');
  return i >= 0 && name.slice(i + 1).toLowerCase() === 'use';
}

/** Each property read, and whether it is inherited. */
const PROPS: Record<string, boolean> = {
  fill: true,
  stroke: true,
  'stroke-width': true,
  'stroke-linecap': true,
  'stroke-linejoin': true,
  'stroke-miterlimit': true,
  'stroke-dasharray': true,
  'stroke-dashoffset': true,
  'fill-rule': true,
  'fill-opacity': true,
  'stroke-opacity': true,
  'clip-rule': true,
  // what a shape draws first (SVG 2, 13.8), and the space a gradient's stops
  // are mixed in (14.2.4), which the copy draws them by
  'paint-order': true,
  'color-interpolation': true,
  // a text's shadows (CSS Text Decoration 3, 4), which the copy casts
  'text-shadow': true,
  // the markers a rule gives a shape (SVG 2, 11.6.2), which may be in
  // another document: a rule's were never drawn, nor asked for
  'marker-start': true,
  'marker-mid': true,
  'marker-end': true,
  // a shorthand for the three, which the cascade writes out
  marker: true,
  color: true,
  visibility: true,
  // what a `<text>` is set in: `text { font: 10px/1 Ahem }` sets it as a
  // paragraph's, and its `em`s are of it
  font: true,
  'font-family': true,
  'font-size': true,
  'font-style': true,
  'font-weight': true,
  // and where it is set and how: a chart's labels are centred on their ticks
  // by a class's `text-anchor: middle` (SVG 2, 11.10)
  'text-anchor': true,
  'dominant-baseline': true,
  'alignment-baseline': false,
  'baseline-shift': false,
  'letter-spacing': true,
  'word-spacing': true,
  'text-transform': true,
  'white-space': true,
  opacity: false,
  display: false,
  'clip-path': false,
  // what the drawing's copy draws through the document (`DrawingFilter`)
  filter: false,
  'stop-color': false,
  'stop-opacity': false,
  // what a filter primitive floods or lights with, which the copy writes
  // into the `<filter>` the element names (`styledFilter` in svg.ts)
  'flood-color': false,
  'flood-opacity': false,
  'lighting-color': false,
  // the geometry properties (SVG 2, 6.1), each of the elements
  // `GEOMETRY_OF` says, which the drawing's copy writes as the attribute
  // `SvgView` reads, a rule over the attribute that is its hint
  x: false,
  y: false,
  width: false,
  height: false,
  cx: false,
  cy: false,
  r: false,
  rx: false,
  ry: false,
  d: false,
  'path-length': false,
  // what a `<mask>` is composited by, where a mask layer's `mask-mode`
  // leaves it to the mask (CSS Masking 1, 7.3.1)
  'mask-type': false,
  // how an element meets what is drawn under it, and whether a group keeps
  // what blends in it to itself (CSS Compositing 1, 3.3), which the
  // drawing's copy draws through the document (`DrawingFilter`)
  'mix-blend-mode': false,
  isolation: false,
  // a stroke as wide on the screen as it says (SVG 2, 13.6), which the copy
  // works out for the matrix it is drawn through (`nonScalingStroke`)
  'vector-effect': false,
};

/** `mix-blend-mode`'s keywords (CSS Compositing 1, 3.2; 2, 3.1). */
const BLEND_MODES = new Set([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
  'plus-darker',
  'plus-lighter',
]);

/** The elements each geometry property applies to (SVG 2, 10 and 9.2–9.4;
 *  a `<foreignObject>`'s is the attribute, since its HTML is laid out from
 *  it). A nested `<svg>`'s `width` and `height` are its attributes alone
 *  (svgwg#1059, as every engine has them): a rule or a `style` that sizes
 *  one sizes nothing, and the outermost one's are its box's. */
export const GEOMETRY_OF: Readonly<Record<string, ReadonlySet<string>>> = {
  x: new Set(['rect', 'image', 'svg', 'use']),
  y: new Set(['rect', 'image', 'svg', 'use']),
  width: new Set(['rect', 'image', 'use']),
  height: new Set(['rect', 'image', 'use']),
  cx: new Set(['circle', 'ellipse']),
  cy: new Set(['circle', 'ellipse']),
  r: new Set(['circle']),
  rx: new Set(['rect', 'ellipse']),
  ry: new Set(['rect', 'ellipse']),
  d: new Set(['path']),
  // the attribute's `pathLength`, which the copy scales its dashes by
  'path-length': new Set([
    'path',
    'rect',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
  ]),
};

/** The elements a geometry property applies to, any of them: what a rule
 *  that sets nothing else of a drawing is asked of (`Cascade._geometry`). */
export const GEOMETRY_TAGS: ReadonlySet<string> = new Set(
  Object.values(GEOMETRY_OF).flatMap((tags) => [...tags]),
);

/** A geometry attribute's value as a keyframe starts from it: a plain
 *  number is user units there, as `SvgView` reads the attribute, and
 *  anything else is read as the property's (`shapeValue`). Null for a
 *  property no geometry. */
export function attributeGeometry(prop: string, value: string): string | null {
  if (!GEOMETRY_OF[prop]) return null;
  const v = value.trim();
  return NUMBER.test(v) ? String(Number(v)) : null;
}

/** Whether a rule with this declaration is one to keep for drawings. */
export function isShapeProp(prop: string): boolean {
  return PROPS[prop] !== undefined;
}

/** The properties the drawing's box has from its computed style already:
 *  its paint, which `paintSvg` hands the drawing, and what makes it a box,
 *  shown, see-through and cut as one. */
export const ROOT_BOX_PROPS: ReadonlySet<string> = new Set([
  'fill',
  'stroke',
  'color',
  'display',
  'visibility',
  'opacity',
  'clip-path',
  'filter',
  'mix-blend-mode',
  'isolation',
  // and where it is and how large, which its box is laid out by
  'x',
  'y',
  'width',
  'height',
  // and its font, which its text inherits (`SvgDrawing.draw`'s `font`)
  'font',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  // and how its text is spaced and written (`textInherited` in svg.ts)
  'letter-spacing',
  'word-spacing',
  'text-transform',
  'white-space',
  'text-shadow',
]);

/** Whether a value is a `text-shadow`: `none`, or shadows of two or three
 *  lengths and a colour at most. */
function isTextShadow(value: string): boolean {
  if (value.toLowerCase() === 'none') return true;
  const units = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };
  return splitCommas(value).every((part) => {
    let lengths = 0;
    let colours = 0;
    for (const word of splitValue(part.trim())) {
      if (typeof parseLength(word, units) === 'number') lengths += 1;
      else if (parseColor(word) !== null) colours += 1;
      else return false;
    }
    return lengths >= 2 && lengths <= 3 && colours <= 1;
  });
}

/** Each at its initial value (SVG 2, 13; CSS Color 4; CSS Display 3). */
const INITIAL: Record<string, string> = {
  fill: '#000000',
  stroke: 'none',
  'stroke-width': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4',
  'stroke-dasharray': 'none',
  'stroke-dashoffset': '0',
  'fill-rule': 'nonzero',
  'fill-opacity': '1',
  'stroke-opacity': '1',
  'clip-rule': 'nonzero',
  'paint-order': 'normal',
  'text-shadow': 'none',
  'color-interpolation': 'sRGB',
  visibility: 'visible',
  opacity: '1',
  display: 'inline',
  'clip-path': 'none',
  'path-length': 'none',
  'marker-start': 'none',
  'marker-mid': 'none',
  'marker-end': 'none',
  filter: 'none',
  'stop-color': '#000000',
  'stop-opacity': '1',
  'flood-color': '#000000',
  'flood-opacity': '1',
  'lighting-color': '#ffffff',
  x: '0',
  y: '0',
  width: 'auto',
  height: 'auto',
  cx: '0',
  cy: '0',
  r: '0',
  rx: 'auto',
  ry: 'auto',
  d: 'none',
  'mask-type': 'luminance',
  'vector-effect': 'none',
  'font-size': 'medium',
  'font-style': 'normal',
  'font-weight': '400',
  'text-anchor': 'start',
  'dominant-baseline': 'auto',
  'alignment-baseline': 'baseline',
  'baseline-shift': '0',
  'letter-spacing': '0',
  'word-spacing': '0',
  'text-transform': 'none',
  'white-space': 'normal',
};

/** Whether a shape's property is inherited. */
export function shapeInherits(prop: string): boolean {
  return PROPS[prop] === true;
}

/** A shape's property at its initial value, as `SvgView` reads it; null
 *  for one with none here. */
export function shapeInitial(prop: string): string | null {
  return INITIAL[prop] ?? null;
}

/** The elements a rule's subject can be, where it names one by its type,
 *  for the rule to reach into a drawing: the ones `SvgView` draws, or
 *  reads a paint from, one the document draws for it, and what a filter is
 *  made of. `a` is both languages'. */
export const SHAPE_TAGS: ReadonlySet<string> = new Set([
  'svg',
  'g',
  'a',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'use',
  'symbol',
  'switch',
  'image',
  'stop',
  'clippath',
  'mask',
  'defs',
  'textpath',
  'foreignobject',
  'lineargradient',
  'radialgradient',
  'pattern',
  'marker',
  'filter',
  'feblend',
  'fecolormatrix',
  'fecomponenttransfer',
  'fecomposite',
  'feconvolvematrix',
  'fediffuselighting',
  'fedisplacementmap',
  'fedropshadow',
  'feflood',
  'fegaussianblur',
  'feimage',
  'femerge',
  'femorphology',
  'feoffset',
  'fespecularlighting',
  'fetile',
  'feturbulence',
]);

/** What a shape's values are read against: the drawing's own `color` and
 *  colour scheme, and its font size for a length in `em`. */
export interface ShapeContext {
  color: string;
  scheme: 'light' | 'dark';
  units: UnitContext;
}

/** A `url()` at the start of a value naming an element by its fragment,
 *  in the drawing's document or another's: the URL in the second group. */
const URL_PAINT = /^url\(\s*(['"]?)([^'")\s#]*#[^'")\s]+)\1\s*\)/i;

/**
 * A `fill` or a `stroke` (SVG 2, 13.2): `none`, a colour, `context-fill`
 * or `context-stroke`, or a `url()` naming a gradient, in the drawing or
 * in another document (`urlDocuments`), with what follows it, its
 * fallback. Null for anything else. A
 * context's paint is the drawing's to resolve, against the shape a marker
 * is drawn on or the `<use>` it is in, and nothing outside either:
 * `marker path { fill: context-stroke }` is how a diagram's arrowheads
 * take their line's colour.
 */
export function svgPaint(value: string): string | null {
  const v = value.trim();
  const keyword = v.toLowerCase();
  if (keyword === 'none') return 'none';
  if (keyword === 'context-fill' || keyword === 'context-stroke') {
    return keyword;
  }
  const url = URL_PAINT.exec(v);
  if (url) {
    // and the colour it falls back to where it names no paint server
    // (SVG 2, 13.2), which makes the value an error where it is none
    const rest = v.slice(url[0].length).trim();
    if (!rest) return `url(${url[2]})`;
    const word = rest.toLowerCase();
    const fallback =
      word === 'none'
        ? 'none'
        : word === 'currentcolor'
          ? 'currentColor'
          : parseColor(rest);
    return fallback === null ? null : `url(${url[2]}) ${fallback}`;
  }
  return parseColor(v);
}

const NUMBER = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?$/i;

/** A word of a `display` that makes a box (CSS Display 3, 2). */
const DISPLAY =
  /^(?:block|inline|run-in|flow|flow-root|table|flex|grid|ruby|list-item|contents|inline-[a-z]+|table-[a-z-]+|ruby-[a-z-]+|-webkit-[a-z-]+)$/;

const LINE_JOINS: Record<string, string> = {
  miter: 'miter',
  round: 'round',
  bevel: 'bevel',
  // the two a canvas has no join for end in a miter, clipped or not
  'miter-clip': 'miter',
  arcs: 'miter',
};

/** What a `paint-order` has a shape draw, first to last (SVG 2, 13.8): the
 *  three in their usual order after those it names. Null for no value of
 *  its. */
export function paintOrderOf(value: string): string[] | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  const all = ['fill', 'stroke', 'markers'];
  if (words.length === 1 && words[0] === 'normal') return all;
  if (
    words.some((w) => !all.includes(w)) ||
    new Set(words).size !== words.length
  ) {
    return null;
  }
  return [...words, ...all.filter((w) => !words.includes(w))];
}

/** The properties of a shape that a colour is written in. */
const SHAPE_COLORS = new Set([
  'fill',
  'stroke',
  'color',
  'stop-color',
  'flood-color',
  'lighting-color',
]);

/**
 * One declaration's value as a drawing reads it, or null for a value the
 * property does not take, which leaves the declaration out of the cascade
 * as any invalid one is left. `inherit` for a CSS-wide keyword that puts an
 * inherited property back to what the element inherits.
 */
export function shapeValue(
  prop: string,
  raw: string,
  ctx: ShapeContext,
): string | null {
  let value = trimValue(raw);
  const wide = value.toLowerCase();
  if (wide === 'inherit') return PROPS[prop] ? 'inherit' : null;
  if (wide === 'initial') {
    if (prop === 'font-family') {
      return quotedFamilies(ctx.units.initial?.fontFamily ?? 'sans-serif');
    }
    return prop === 'color'
      ? (ctx.units.initial?.color ?? '#000000')
      : (INITIAL[prop] ?? null);
  }
  if (
    wide === 'unset' ||
    wide === 'revert' ||
    wide === 'revert-layer' ||
    wide === 'revert-rule'
  ) {
    return PROPS[prop] ? 'inherit' : (INITIAL[prop] ?? null);
  }
  if (SHAPE_COLORS.has(prop) && SYSTEM_COLOR.test(value)) {
    value = systemColors(value, ctx.units.systemColors);
  }
  if (LIGHT_DARK.test(value)) {
    const picked = lightDark(value, ctx.scheme);
    if (picked === null) return null;
    value = picked;
  }
  switch (prop) {
    case 'fill':
    case 'stroke': {
      const paint = svgPaint(value);
      // `currentColor` is the shape's own `color`, which the drawing knows
      if (paint === null || paint === 'currentColor') return paint;
      // a fallback is a colour, and a `url()` none
      if (paint.startsWith('url(')) {
        const space = paint.indexOf(' ');
        if (space < 0) return paint;
        const fallback = paint.slice(space + 1);
        return fallback === 'none' || fallback === 'currentColor'
          ? paint
          : `${paint.slice(0, space)} ${inkColor(fallback, ctx.color)}`;
      }
      return inkColor(paint, ctx.color);
    }
    case 'color':
    case 'stop-color':
    case 'flood-color':
    case 'lighting-color': {
      const color = parseColor(value);
      return color === null ? null : inkColor(color, ctx.color);
    }
    case 'stroke-width': {
      // a number is user units, as a length in pixels is; a percentage is
      // of the viewport's diagonal, which only the drawing has, and is left
      // for its copy to work out (`strokeLengths`)
      if (ofViewport(value)) return value;
      const px = NUMBER.test(value)
        ? Number(value)
        : lengthIn(value, ctx.units);
      return px !== null && px >= 0 ? String(px) : null;
    }
    case 'stroke-miterlimit': {
      const n = NUMBER.test(value) ? Number(value) : NaN;
      return n >= 1 ? String(n) : null;
    }
    case 'stroke-dasharray': {
      // `none`, or lengths split on commas and white space, each in user
      // units as `stroke-width` takes one; a negative one is an error
      // (SVG 2, 13.5.5), and so here is a percentage, of the viewport's
      // diagonal, which only the drawing has
      if (value.toLowerCase() === 'none') return 'none';
      // left as written where a part is of the viewport (`strokeLengths`)
      if (ofViewport(value)) return value;
      const parts = value.split(/[\s,]+/).filter(Boolean);
      if (!parts.length) return null;
      const out: number[] = [];
      for (const part of parts) {
        const px = NUMBER.test(part) ? Number(part) : lengthIn(part, ctx.units);
        if (px === null || !(px >= 0)) return null;
        out.push(px);
      }
      return out.join(' ');
    }
    case 'stroke-dashoffset': {
      if (ofViewport(value)) return value;
      const px = NUMBER.test(value)
        ? Number(value)
        : lengthIn(value, ctx.units);
      return px === null ? null : String(px);
    }
    case 'fill-opacity':
    case 'stroke-opacity':
    case 'stop-opacity':
    case 'flood-opacity':
    case 'opacity': {
      const a = parseAlpha(value);
      return a === null ? null : String(a);
    }
    case 'stroke-linecap': {
      const v = value.toLowerCase();
      return v === 'butt' || v === 'round' || v === 'square' ? v : null;
    }
    case 'stroke-linejoin':
      return LINE_JOINS[value.toLowerCase()] ?? null;
    case 'x':
    case 'y':
    case 'cx':
    case 'cy':
    case 'width':
    case 'height':
    case 'r':
    case 'rx':
    case 'ry': {
      // a length in user units, or a percentage, of the viewport, which only
      // the drawing has; `auto` where the property takes it
      const v = value.toLowerCase();
      if (v === 'auto') return INITIAL[prop] === 'auto' ? v : null;
      // a number is no length but 0 (CSS Values 4, 6.1), as Chrome has it:
      // an attribute's is read apart from this (`attributeGeometry`)
      if (v === '0') return v;
      const px = NUMBER.test(value) ? null : lengthIn(value, ctx.units);
      if (px !== null) {
        const sized =
          prop !== 'x' && prop !== 'y' && prop !== 'cx' && prop !== 'cy';
        return sized && px < 0 ? null : String(px);
      }
      return /%|^calc\(/i.test(v) && !/^[+-]?\d*\.?\d+$/.test(v) ? value : null;
    }
    case 'path-length': {
      if (/^none$/i.test(value)) return 'none';
      const px =
        value === '0'
          ? 0
          : NUMBER.test(value)
            ? null
            : lengthIn(value, ctx.units);
      return px === null ? null : px >= 0 ? String(px) : null;
    }
    case 'd': {
      // `none`, or a `path()` string, the attribute's data
      if (value.toLowerCase() === 'none') return 'none';
      const path = /^path\(\s*(["'])([^]*)\1\s*\)$/i.exec(value);
      return path ? `path(${path[1]}${path[2]}${path[1]})` : null;
    }
    case 'mask-type': {
      const v = value.toLowerCase();
      return v === 'alpha' || v === 'luminance' ? v : null;
    }
    case 'mix-blend-mode': {
      const v = value.toLowerCase();
      return BLEND_MODES.has(v) ? v : null;
    }
    case 'isolation': {
      const v = value.toLowerCase();
      return v === 'auto' || v === 'isolate' ? v : null;
    }
    case 'vector-effect': {
      const v = value.toLowerCase();
      return v === 'none' || v === 'non-scaling-stroke' ? v : null;
    }
    case 'fill-rule':
    case 'clip-rule': {
      const v = value.toLowerCase();
      return v === 'nonzero' || v === 'evenodd' ? v : null;
    }
    case 'paint-order': {
      const v = value.toLowerCase();
      return paintOrderOf(v) ? v : null;
    }
    case 'text-shadow':
      // as written, which the copy reads (`shadowsOf` in svg.ts)
      return isTextShadow(value) ? value : null;
    case 'color-interpolation': {
      const v = value.toLowerCase();
      return v === 'auto' || v === 'srgb' || v === 'linearrgb' ? v : null;
    }
    case 'marker-start':
    case 'marker-mid':
    case 'marker-end': {
      // `none`, or the `<marker>` a `url()` names
      if (value.toLowerCase() === 'none') return 'none';
      const url = URL_PAINT.exec(value);
      return url && url[0].length === value.length ? `url(${url[2]})` : null;
    }
    case 'filter':
      // a list as written, which the copy reads (`filterListOf`)
      return value.trim() || null;
    case 'clip-path': {
      // `none`, or the `<clipPath>` a `url()` names, in the drawing or in
      // another document
      if (value.toLowerCase() === 'none') return 'none';
      const url = URL_PAINT.exec(value);
      if (url && url[0].length === value.length) return `url(${url[2]})`;
      // a basic shape, which the drawing's cascade lays down in the
      // element's reference box as a `<clipPath>` of its own
      // (`Cascade.shapeStyles`, `clipCopies` in `svg.ts`)
      return CLIP_SHAPE.test(value.trim()) ? value.trim() : null;
    }
    case 'visibility': {
      const v = value.toLowerCase();
      if (v === 'visible') return v;
      return v === 'hidden' || v === 'collapse' ? 'hidden' : null;
    }
    case 'display': {
      // `none`, or some box: which one is nothing to a shape
      const v = value.toLowerCase();
      // and `contents`, which unboxes an SVG element (`unboxed`)
      if (v === 'none' || v === 'contents') return v;
      return v.split(/\s+/).every((word) => DISPLAY.test(word))
        ? 'inline'
        : null;
    }
    case 'font-size': {
      // a keyword, and a size of what the element inherits — an `em`, an
      // `ex`, a percentage — `SvgView` works out against the size it has
      // for the parent, as the drawing's own lengths in them are worked out
      // (`copyTree`); any other length is user units
      const v = value.toLowerCase();
      if (FONT_SIZE_WORDS.has(v) || INHERITED_SIZE.test(v)) return v;
      const px = lengthIn(value, ctx.units);
      return px !== null && px >= 0 ? String(px) : null;
    }
    case 'font-family': {
      const list = familyList(value);
      if (list === null) return null;
      // the families the document loads itself, as the text engine knows
      // them (`fonts.ts`): a page's `Ahem` is no name the engine has
      return quotedFamilies(
        ctx.units.families?.(list) ?? withoutQuotedGenerics(list),
      );
    }
    case 'font-weight': {
      const v = value.toLowerCase();
      if (/^(?:normal|bold|bolder|lighter)$/.test(v)) return v;
      const n = NUMBER.test(v) ? Number(v) : NaN;
      return n >= 1 && n <= 1000 ? String(n) : null;
    }
    case 'font-style': {
      const v = value.toLowerCase();
      if (v === 'normal' || v === 'italic') return v;
      return /^oblique\b/.test(v) ? 'oblique' : null;
    }
    case 'text-anchor':
    case 'dominant-baseline':
    case 'alignment-baseline':
    case 'text-transform':
    case 'white-space': {
      const v = value.toLowerCase();
      return TEXT_WORDS[prop].has(v) ? v : null;
    }
    case 'baseline-shift':
      // a length against its element's font and line, as it is placed
      // (`baselineRaises` in svg-geometry.ts)
      return value.toLowerCase();
    case 'letter-spacing':
    case 'word-spacing': {
      const v = value.toLowerCase();
      if (v === 'normal') return '0';
      // an `em`, an `ex` and a percentage are of the element's own size,
      // which `SvgView` has; any other length is user units
      if (INHERITED_SIZE.test(v)) {
        return v.endsWith('%') ? `${parseFloat(v) / 100}em` : v;
      }
      const px = lengthIn(value, ctx.units);
      return px === null ? null : String(px);
    }
    default:
      return null;
  }
}

/** The keywords each property of a drawing's text takes, as `SvgView` reads
 *  them (SVG 2, 11.10; CSS Inline 3, 4.2; CSS Text 3, 2.1 and 3). */
const TEXT_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  'text-anchor': new Set(['start', 'middle', 'end']),
  'dominant-baseline': new Set([
    'auto',
    'text-bottom',
    'text-after-edge',
    'alphabetic',
    'ideographic',
    'middle',
    'central',
    'mathematical',
    'hanging',
    'text-top',
    'text-before-edge',
  ]),
  'alignment-baseline': new Set([
    'auto',
    'baseline',
    'text-bottom',
    'text-after-edge',
    'before-edge',
    'after-edge',
    'alphabetic',
    'ideographic',
    'middle',
    'central',
    'mathematical',
    'hanging',
    'text-top',
    'text-before-edge',
  ]),
  'text-transform': new Set(['none', 'uppercase', 'lowercase', 'capitalize']),
  'white-space': new Set([
    'normal',
    'nowrap',
    'pre',
    'pre-wrap',
    'pre-line',
    'break-spaces',
  ]),
};

/** The `font-size` keywords, which `SvgView` reads as they are. */
const FONT_SIZE_WORDS = new Set([
  'xx-small',
  'x-small',
  'small',
  'medium',
  'large',
  'x-large',
  'xx-large',
  'xxx-large',
  'larger',
  'smaller',
]);

/** The absolute `font-size` keywords in CSS pixels, as `SvgView` has them. */
export const FONT_SIZES: Readonly<Record<string, number>> = {
  'xx-small': 9,
  'x-small': 10,
  small: 13,
  medium: 16,
  large: 18,
  'x-large': 24,
  'xx-large': 32,
  'xxx-large': 48,
};

/** A `font-size` as `shapeValue` writes one, or an attribute has it, in
 *  user units, given the size the element inherits. */
export function shapeFontSize(value: string, inherited: number): number {
  const v = value.trim().toLowerCase();
  if (v in FONT_SIZES) return FONT_SIZES[v];
  if (v === 'larger') return inherited * 1.2;
  if (v === 'smaller') return inherited / 1.2;
  const n = parseFloat(v);
  if (!(n >= 0)) return inherited;
  if (v.endsWith('%')) return (n / 100) * inherited;
  if (v.endsWith('rem')) return n * 16;
  if (v.endsWith('em')) return n * inherited;
  if (v.endsWith('ex')) return (n * inherited) / 2;
  return n;
}

/** A size in a unit of the font the element inherits, or a percentage of
 *  it. */
const INHERITED_SIZE = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?(?:em|ex|%)$/;

/**
 * The longhands a `font` shorthand gives a shape (CSS Fonts 4, 2.8), each
 * as `shapeValue` writes it: its style, its weight, its size and its
 * family, the first two back to their initial values where it names
 * neither. Null for a value that is no font — a size and a family are what
 * it must have — and for a system font, which nothing here has a table
 * for. Its line height and its variants are nothing a drawing reads.
 */
export function shapeFont(
  raw: string,
  ctx: ShapeContext,
): Record<string, string> | null {
  const value = trimValue(raw);
  const wide = value.toLowerCase();
  if (
    wide === 'inherit' ||
    wide === 'initial' ||
    wide === 'unset' ||
    wide === 'revert' ||
    wide === 'revert-layer' ||
    wide === 'revert-rule'
  ) {
    const out: Record<string, string> = {};
    for (const prop of FONT_LONGHANDS) {
      const one = shapeValue(prop, wide, ctx);
      if (one !== null) out[prop] = one;
    }
    return out;
  }
  const parts = splitValue(value);
  if (parts.length < 2) return null;
  let style = 'normal';
  let weight = '400';
  let i = 0;
  for (; i < parts.length; i += 1) {
    const v = parts[i].toLowerCase();
    if (v === 'normal' || v === 'small-caps' || FONT_WIDTHS.has(v)) continue;
    if (v === 'italic' || v === 'oblique') style = v;
    else if (/^(?:bold|bolder|lighter|\d+)$/.test(v)) {
      const w = shapeValue('font-weight', v, ctx);
      if (w === null) return null;
      weight = w;
    } else break;
  }
  // `12px/1.5`, or the same with space round the slash
  const slash = (parts[i] ?? '').indexOf('/');
  const sizeText = slash < 0 ? parts[i] : parts[i].slice(0, slash);
  let next = i + 1;
  if (slash < 0 && parts[next]?.startsWith('/')) {
    next += parts[next] === '/' ? 2 : 1;
  } else if (slash === parts[i]?.length - 1) next += 1;
  const size = sizeText ? shapeValue('font-size', sizeText, ctx) : null;
  const family = shapeValue('font-family', parts.slice(next).join(' '), ctx);
  if (size === null || size === 'inherit' || family === null) return null;
  return {
    'font-style': style,
    'font-weight': weight,
    'font-size': size,
    'font-family': family,
  };
}

const FONT_LONGHANDS = [
  'font-style',
  'font-weight',
  'font-size',
  'font-family',
];

/** A width by its keyword, which a `font` may name and a drawing does not
 *  read (CSS Fonts 4, 2.7's `<font-width-css3>`). */
const FONT_WIDTHS = new Set([
  'ultra-condensed',
  'extra-condensed',
  'condensed',
  'semi-condensed',
  'semi-expanded',
  'expanded',
  'extra-expanded',
  'ultra-expanded',
]);

/** The generic families, which a font list names without quotes. */
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
]);

/**
 * A style's family list as a `font` shorthand names it, for `SvgView` to
 * set its text in: each family quoted but the generic ones. The list a
 * style holds has its quotes taken off (`familyList`), and a name that is
 * not identifiers — `Font Awesome 6 Free` — makes a shorthand that a
 * context's parser drops whole, and the text is set in whatever font the
 * context had last.
 */
export function quotedFamilies(list: string): string {
  return list
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) =>
      GENERIC_FAMILIES.has(name.toLowerCase())
        ? name
        : `"${name.replace(/["\\]/g, '\\$&')}"`,
    )
    .join(', ');
}

/** A length in user units, which are CSS pixels; null for none, and for a
 *  percentage. */
/** Whether a stroke length, or a dash pattern, holds a percentage, which
 *  is of the viewport's diagonal (SVG 2, 13.5.6) and which only the drawing
 *  knows: what is left for its copy to work out. */
function ofViewport(value: string): boolean {
  return value.includes('%');
}

function lengthIn(value: string, units: UnitContext): number | null {
  const length = parseLength(value, units);
  return typeof length === 'number' ? length / units.scale : null;
}

/** A `clip-path` that is a basic shape, or a reference box with one. */
const CLIP_SHAPE =
  /^(?:(?:fill|stroke|view|border|padding|content|margin)-box\s+)?(?:circle|ellipse|inset|rect|xywh|polygon|path|shape)\(/i;
