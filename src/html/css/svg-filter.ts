// An SVG `<filter>` (Filter Effects 1, 9), run over pixels: what
// `filter: url(#f)` and `filter="url(#f)"` come to where no context runs a
// filter graph itself, and none does — ntk's has no filters at all, and the
// native ones take canvas's `filter`, which names no `<filter>` of a page's.
//
// So it is two halves. `compileFilter` reads the `<filter>` element and its
// primitives once, for the element it filters: the filter region and each
// primitive's subregion in device pixels, from the filter's and the
// primitives' units, the element's bounding box and the matrix its user
// space is drawn through; its inputs by name; and each primitive's
// attributes as numbers. `runFilter` runs that over the pixels of the
// element as drawn unfiltered — the filter region's, read back — and hands
// back the result, also the region's. It is pure, and asserted with no
// display.
//
// Inside, an image is a plane of premultiplied RGBA, each channel 0 to 1,
// the size of the filter region, tagged with the colour space it is in:
// each primitive works in its `color-interpolation-filters` space, linearRGB
// unless it says sRGB, and its inputs are converted to it as they are read.
// A result is nothing outside its subregion.
//
// What is left out: a transform through which the user space is turned or
// skewed is taken by its scale along each axis, and `feImage` of an element
// draws only what `FilterHooks.image` hands over.

import type { Element } from 'domhandler';
import { rgbaOf } from './color.js';
import {
  linkParamText,
  parseLinkParams,
  withLinkParams,
} from './link-params.js';
import { parseDeclarations } from './parse.js';
import { blurPass, blurReach } from './filter.js';
import { parseLength, resolve } from './values.js';

/** A rectangle, in whatever units the caller says. */
export interface FRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where an element's filter is worked out: its user space as it is drawn
 *  and what its units are of. */
export interface FilterSpace {
  /** User units to device pixels: a, b, c, d, e, f. */
  matrix: readonly number[];
  /** The element's bounding box in user units, null where it has none. */
  bbox: FRect | null;
  /** The viewport a percentage in user space is of, in user units. */
  viewport: readonly [number, number];
  /** The element's `color`, which `currentColor` is. */
  color: string;
  /** What the element's `font-size` is, for an `em` in a length. */
  em?: number;
}

/** What a run asks the caller for. */
export interface FilterHooks {
  /** What an `feImage` shows, drawn into its subregion: straight RGBA the
   *  filter region's size, or null for nothing. */
  image?(prim: CompiledPrimitive, region: DeviceRect): StraightPixels | null;
}

/** An integer rectangle of device pixels. */
export interface DeviceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Straight RGBA bytes, as `getImageData` hands them over. */
export interface StraightPixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

type Space = 'srgb' | 'linear';

/** A primitive, read: its kind, its inputs, where it is drawn, and its
 *  attributes as it uses them. */
export interface CompiledPrimitive {
  kind: string;
  element: Element;
  /** Its inputs: a standard input's name, a result's index among the
   *  primitives before it, or null for the one before (or SourceGraphic
   *  for the first). */
  inputs: (string | number | null)[];
  /** Its subregion, in device pixels, inside the filter region. */
  sub: DeviceRect;
  /** An `feImage`'s subregion as it is given, in the filter region or out
   *  of it: what its image is fitted into. */
  whole?: DeviceRect;
  /** The space it works in. */
  space: Space;
  /** Whether what it makes depends on something no page may read: what it
   *  takes from the element, or a colour of `currentColor`. */
  taintsItself: boolean;
  /** Its own numbers, by name. */
  params: Record<string, unknown>;
}

/** A filter, read for one element. */
export interface CompiledFilter {
  /** The filter region, in device pixels. */
  region: DeviceRect;
  primitives: CompiledPrimitive[];
  /** The scale along each axis user units are drawn at. */
  sx: number;
  sy: number;
  /** User units to device pixels, as `FilterSpace.matrix`. */
  matrix: readonly number[];
  /** Units of the primitives: what a length of theirs is a share of. */
  primitiveBox: FRect | null;
  /** Device pixels a primitive's length across and down comes to:
   *  the scale, times the box's side under `objectBoundingBox`. */
  ux: number;
  uy: number;
  /** A key for what it comes to, for a cache. */
  key: string;
  /** Where what each `feImage` of an element shows is read below the
   *  source, a region's height apart, in this order (`runGraph`): the ids
   *  they name. */
  stacked?: string[];
  /** The row the first of them is read from, where it is not the one under
   *  the region. */
  stackTop?: number;
  /** What each `feImage` that names an image shows, by its `href`: the
   *  image fitted into its subregion, the filter region's size
   *  (`feImagePixels`). */
  images?: ReadonlyMap<string, StraightPixels>;
}

const STANDARD = new Set([
  'SourceGraphic',
  'SourceAlpha',
  'BackgroundImage',
  'BackgroundAlpha',
  'FillPaint',
  'StrokePaint',
]);

/** The primitives this runs, and how many inputs each takes. */
const PRIMITIVES: Record<string, number> = {
  feblend: 2,
  fecolormatrix: 1,
  fecomponenttransfer: 1,
  fecomposite: 2,
  feconvolvematrix: 1,
  fediffuselighting: 1,
  fedisplacementmap: 2,
  fedropshadow: 1,
  feflood: 0,
  fegaussianblur: 1,
  feimage: 0,
  femerge: -1,
  femorphology: 1,
  feoffset: 1,
  fespecularlighting: 1,
  fetile: 1,
  feturbulence: 0,
};

function attr(el: Element, name: string): string | undefined {
  // an XML parse keeps SVG's camelCase, an HTML one lowercases it
  return el.attribs[name] ?? el.attribs[name.toLowerCase()];
}

function tagOf(el: Element): string {
  const name = el.name;
  const colon = name.indexOf(':');
  return (colon >= 0 ? name.slice(colon + 1) : name).toLowerCase();
}

function elementChildren(el: Element): Element[] {
  const out: Element[] = [];
  for (const c of el.children) {
    if ((c as Element).type === 'tag' || (c as Element).type === 'script') {
      out.push(c as Element);
    }
  }
  return out;
}

/** A property an element sets in its `style` attribute, or as a
 *  presentation attribute: the first wins. */
export function propertyOf(el: Element, name: string): string | undefined {
  const style = el.attribs.style;
  if (style && style.includes(name)) {
    const re = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]*)`, 'i');
    const m = re.exec(style);
    if (m) {
      const v = m[1].replace(/!\s*important\s*$/i, '').trim();
      if (v) return v;
    }
  }
  const v = attr(el, name);
  return v === undefined ? undefined : v.trim();
}

/** `color-interpolation-filters` as it inherits down to `el`. */
function spaceOf(el: Element): Space {
  for (let at: Element | null = el; at; at = at.parent as Element | null) {
    if (!at.attribs) break;
    const v = propertyOf(at, 'color-interpolation-filters')?.toLowerCase();
    if (v === 'srgb') return 'srgb';
    if (v === 'linearrgb' || v === 'auto') return 'linear';
  }
  return 'linear';
}

/** A `stdDeviation` on one axis: a negative one is none, which blurs
 *  nothing along that axis and leaves the other's, as Chrome, Firefox and
 *  WebKit draw it (css/filter-effects/feGaussianBlur-negative-deviation.svg,
 *  feDropShadow-negative-deviation.svg). */
function deviation(value: number): number {
  return value > 0 ? value : 0;
}

function numbers(value: string | undefined): number[] {
  if (value === undefined) return [];
  const out: number[] = [];
  for (const part of value.trim().split(/[\s,]+/)) {
    if (!part) continue;
    const n = Number(part);
    if (!Number.isFinite(n)) return [];
    out.push(n);
  }
  return out;
}

function number(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value.trim());
  return Number.isFinite(n) && value.trim() !== '' ? n : fallback;
}

/** A length of a filter's or a primitive's rectangle: a number, or a
 *  length in a unit, a percentage or a math function, as a share of `of` where `byBox` and
 *  of the viewport's `along` otherwise. Undefined for none, or one that
 *  does not read. */
function regionLength(
  value: string | undefined,
  byBox: boolean,
  along: number,
  em: number,
): number | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  const m =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|px|em|ex|pt|pc|in|cm|mm)?$/i.exec(
      v,
    );
  if (!m) {
    if (!/^[a-z-]+\(/i.test(v)) return undefined;
    // a math function's (CSS Values 4, 10), a percentage in it a share of
    // the same, under no viewport a filter is handed
    const len = parseLength(v, { em, rem: 16, vw: 0, vh: 0, scale: 1 });
    return len === null || len === 'auto'
      ? undefined
      : resolve(len, byBox ? 1 : along);
  }
  const n = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === '%') return byBox ? n / 100 : (n / 100) * along;
  // a length in a unit under `objectBoundingBox` is that many of the box,
  // as Chrome and Firefox read it
  switch (unit) {
    case '':
    case 'px':
      return n;
    case 'em':
      return n * em;
    case 'ex':
      return n * em * 0.5;
    case 'pt':
      return (n * 4) / 3;
    case 'pc':
      return n * 16;
    case 'in':
      return n * 96;
    case 'cm':
      return (n * 96) / 2.54;
    case 'mm':
      return (n * 96) / 25.4;
  }
  return undefined;
}

/**
 * What a `<filter>` compiles from, as text: itself, every element it holds
 * — it takes none from a filter it names by an `href` it has no more (WPT's
 * href-filter-element) — and what a primitive names by `#id`, each with its attributes and text. Two filters with one signature compile
 * alike for one box, which a cache of what a filter made keys on, rather
 * than on the document's whole tree: a page that changes anything at all at
 * every frame had every filtered box run its graph again at every paint.
 */
export function filterSignature(
  filter: Element,
  lookup: (id: string) => Element | null,
): string {
  const parts: string[] = [];
  const seen = new Set<Element>();
  const write = (el: Element): void => {
    if (seen.has(el)) return;
    seen.add(el);
    parts.push('<', el.name);
    for (const name in el.attribs) parts.push(' ', name, '=', el.attribs[name]);
    parts.push('>');
    for (const c of el.children) {
      const node = c as Element & { data?: string };
      if (node.type === 'tag' || node.type === 'script') write(node);
      else if (typeof node.data === 'string') parts.push(node.data);
    }
    parts.push('/');
    const href = el.attribs.href ?? el.attribs['xlink:href'];
    if (href && href.trim().startsWith('#') && tagOf(el) !== 'filter') {
      const at = lookup(href.trim().slice(1));
      if (at) write(at);
    }
  };
  write(filter);
  return parts.join('');
}

/** A colour as straight sRGB 0 to 1, `currentColor` as `color`. */
function colour(
  value: string | undefined,
  fallback: string,
  current: string,
): { rgba: [number, number, number, number]; current: boolean } {
  const v = (value ?? fallback).trim();
  const usesCurrent = /currentcolor/i.test(v);
  const resolved = usesCurrent ? v.replace(/currentcolor/gi, current) : v;
  return {
    rgba: rgbaOf(resolved) ?? rgbaOf(fallback) ?? [0, 0, 0, 1],
    current: usesCurrent,
  };
}

function scaleOf(m: readonly number[]): [number, number] {
  return [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];
}

/**
 * An offset of a primitive's (`feOffset`, `feDropShadow`) in device
 * pixels: through the matrix's turn and skew as well as its scale, so a
 * shadow drawn in a user space turned half round falls up and to the left
 * (Filter Effects 1, 15.7, "in the coordinate system established by the
 * primitiveUnits"). Read through the scale alone, it fell as though the
 * space were not turned.
 */
function offsetOf(c: CompiledFilter, dx: number, dy: number): [number, number] {
  const m = c.matrix;
  const u = dx * (c.primitiveBox ? c.primitiveBox.width : 1);
  const v = dy * (c.primitiveBox ? c.primitiveBox.height : 1);
  return [Math.round(m[0] * u + m[2] * v), Math.round(m[1] * u + m[3] * v)];
}

/** A user rectangle's device box, rounded out to whole pixels. */
function deviceBox(m: readonly number[], r: FRect): DeviceRect {
  const xs = [
    m[0] * r.x + m[2] * r.y + m[4],
    m[0] * (r.x + r.width) + m[2] * r.y + m[4],
    m[0] * r.x + m[2] * (r.y + r.height) + m[4],
    m[0] * (r.x + r.width) + m[2] * (r.y + r.height) + m[4],
  ];
  const ys = [
    m[1] * r.x + m[3] * r.y + m[5],
    m[1] * (r.x + r.width) + m[3] * r.y + m[5],
    m[1] * r.x + m[3] * (r.y + r.height) + m[5],
    m[1] * (r.x + r.width) + m[3] * (r.y + r.height) + m[5],
  ];
  // a hair inside, so an edge on a pixel's boundary in floating point does
  // not take the pixel beyond it
  const x0 = Math.floor(Math.min(...xs) + 1e-6);
  const y0 = Math.floor(Math.min(...ys) + 1e-6);
  const x1 = Math.ceil(Math.max(...xs) - 1e-6);
  const y1 = Math.ceil(Math.max(...ys) - 1e-6);
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

function intersect(a: DeviceRect, b: DeviceRect): DeviceRect {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

function union(a: DeviceRect, b: DeviceRect): DeviceRect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The most pixels a filter region may hold, past which it is cut. */
const MOST_PIXELS = 4096 * 4096;

/**
 * The filter `filter` comes to for an element drawn in `space` (Filter
 * Effects 1, 9.4–9.6): `'none'` where it leaves the element undrawn — a
 * region of no area, a filter with no primitive, a primitive this does not
 * know — and null where it is no filter at all, which draws the element as
 * it is.
 */
export function compileFilter(
  filter: Element,
  space: FilterSpace,
  lookup: (id: string) => Element | null,
): CompiledFilter | 'none' | null {
  if (tagOf(filter) !== 'filter') return null;
  const own = Number.parseFloat(attr(filter, 'font-size') ?? '');
  const em = Number.isFinite(own) && own > 0 ? own : (space.em ?? 16);
  const [vw, vh] = space.viewport;
  const m = space.matrix;
  const [sx, sy] = scaleOf(m);
  const filterByBox =
    (attr(filter, 'filterUnits') ?? '').trim() !== 'userSpaceOnUse';
  const primByBox =
    (attr(filter, 'primitiveUnits') ?? '').trim() === 'objectBoundingBox';
  const bbox = space.bbox;
  if (
    (filterByBox || primByBox) &&
    (!bbox || !(bbox.width > 0 && bbox.height > 0))
  ) {
    // nothing for the units to be a share of: the element is not drawn
    return 'none';
  }
  const read = (name: string, fallback: number, along: number): number =>
    regionLength(attr(filter, name), filterByBox, along, em) ?? fallback;
  let fx = read('x', filterByBox ? -0.1 : -0.1 * vw, vw);
  let fy = read('y', filterByBox ? -0.1 : -0.1 * vh, vh);
  let fw = read('width', filterByBox ? 1.2 : 1.2 * vw, vw);
  let fh = read('height', filterByBox ? 1.2 : 1.2 * vh, vh);
  if (!(fw > 0 && fh > 0)) return 'none';
  if (filterByBox) {
    fx = bbox!.x + fx * bbox!.width;
    fy = bbox!.y + fy * bbox!.height;
    fw *= bbox!.width;
    fh *= bbox!.height;
  }
  const userRegion: FRect = { x: fx, y: fy, width: fw, height: fh };
  let region = deviceBox(m, userRegion);
  if (region.width * region.height > MOST_PIXELS) {
    const k = Math.sqrt(MOST_PIXELS / (region.width * region.height));
    region = {
      x: region.x,
      y: region.y,
      width: Math.floor(region.width * k),
      height: Math.floor(region.height * k),
    };
  }
  if (!(region.width > 0 && region.height > 0)) return 'none';
  const prims: CompiledPrimitive[] = [];
  const named = new Map<string, number>();
  const primUnits = primByBox ? bbox : null;
  for (const el of elementChildren(filter)) {
    const kind = tagOf(el);
    if (!kind.startsWith('fe')) continue;
    const arity = PRIMITIVES[kind];
    if (arity === undefined) {
      // a primitive this does not know draws nothing of the element, as
      // one in error does (Filter Effects 1, 9.3)
      if (/^fe(func|distantlight|pointlight|spotlight|mergenode)/.test(kind)) {
        continue;
      }
      return 'none';
    }
    const ref = (name: string): string | number | null => {
      const v = attr(el, name)?.trim();
      if (!v) return null;
      if (STANDARD.has(v)) return v;
      const at = named.get(v);
      // a name no result before it has is the one before (Chrome's and
      // Firefox's reading of Filter Effects 1, 9.3: "a reference to a
      // non-existent result … the previous result")
      return at === undefined ? null : at;
    };
    let inputs: (string | number | null)[] = [];
    if (kind === 'femerge') {
      for (const node of elementChildren(el)) {
        if (tagOf(node) !== 'femergenode') continue;
        const v = attr(node, 'in')?.trim();
        if (!v) inputs.push(null);
        else if (STANDARD.has(v)) inputs.push(v);
        else inputs.push(named.get(v) ?? null);
      }
    } else if (arity >= 1) {
      inputs = arity === 2 ? [ref('in'), ref('in2')] : [ref('in')];
    }
    // resolve "the one before" now, so a run need not
    const index = prims.length;
    inputs = inputs.map((input) =>
      input === null ? (index === 0 ? 'SourceGraphic' : index - 1) : input,
    );
    // the default subregion: the inputs' union, or the region where an
    // input is standard, there is none, or it is a tile (9.7)
    let sub: DeviceRect;
    if (
      !inputs.length ||
      kind === 'fetile' ||
      inputs.some((input) => typeof input === 'string')
    ) {
      sub = region;
    } else {
      sub = prims[inputs[0] as number].sub;
      for (const input of inputs.slice(1)) {
        sub = union(sub, prims[input as number].sub);
      }
    }
    sub = subregionOf(el, sub, region, userRegion, primUnits, m, em, vw, vh);
    const params = paramsOf(el, kind, space);
    if (params === null) return 'none';
    prims.push({
      kind,
      element: el,
      inputs,
      sub: intersect(sub, region),
      ...(kind === 'feimage' && { whole: sub }),
      space: kind === 'feimage' ? 'srgb' : spaceOf(el),
      taintsItself: params.tainted === true,
      params,
    });
    const result = attr(el, 'result')?.trim();
    if (result) named.set(result, index);
  }
  if (!prims.length) return 'none';
  return {
    region,
    primitives: prims,
    sx,
    sy,
    matrix: m,
    primitiveBox: primUnits,
    ux: sx * (primUnits ? primUnits.width : 1),
    uy: sy * (primUnits ? primUnits.height : 1),
    key: `${region.x},${region.y},${region.width},${region.height}|${m.join(',')}|${bbox ? `${bbox.x},${bbox.y},${bbox.width},${bbox.height}` : ''}`,
  };
}

/** A primitive's `x`, `y`, `width` and `height`, as a device rectangle:
 *  each the default's where it says nothing (Filter Effects 1, 9.7). */
function subregionOf(
  el: Element,
  fallback: DeviceRect,
  region: DeviceRect,
  userRegion: FRect,
  byBox: FRect | null,
  m: readonly number[],
  em: number,
  vw: number,
  vh: number,
): DeviceRect {
  const names = ['x', 'y', 'width', 'height'] as const;
  const given = names.map((name, i) => {
    const raw = attr(el, name);
    if (raw === undefined) return undefined;
    // a percentage of a primitive's is of the filter region (9.7)
    const along = i % 2 === 0 ? vw : vh;
    const v = regionLength(raw, byBox !== null, along, em);
    if (v === undefined) return undefined;
    if (byBox) {
      return i === 0
        ? byBox.x + v * byBox.width
        : i === 1
          ? byBox.y + v * byBox.height
          : v * (i === 2 ? byBox.width : byBox.height);
    }
    return v;
  });
  if (given.every((v) => v === undefined)) return fallback;
  // what is not given is the default's, in user units
  const inv = invert(m);
  const corner = inv
    ? apply(inv, fallback.x, fallback.y)
    : [userRegion.x, userRegion.y];
  const far = inv
    ? apply(inv, fallback.x + fallback.width, fallback.y + fallback.height)
    : [userRegion.x + userRegion.width, userRegion.y + userRegion.height];
  const x = given[0] ?? Math.min(corner[0], far[0]);
  const y = given[1] ?? Math.min(corner[1], far[1]);
  const w = given[2] ?? Math.abs(far[0] - corner[0]);
  const h = given[3] ?? Math.abs(far[1] - corner[1]);
  if (!(w > 0 && h > 0))
    return { x: region.x, y: region.y, width: 0, height: 0 };
  return deviceBox(m, { x, y, width: w, height: h });
}

function invert(m: readonly number[]): number[] | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

function apply(m: readonly number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** A light source's numbers, from the first light element in a lighting
 *  primitive. */
interface Light {
  kind: 'distant' | 'point' | 'spot' | 'none';
  azimuth: number;
  elevation: number;
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  exponent: number;
  cone: number | null;
}

function paramsOf(
  el: Element,
  kind: string,
  space: FilterSpace,
): Record<string, unknown> | null {
  const p: Record<string, unknown> = {};
  const current = space.color;
  switch (kind) {
    case 'feflood':
    case 'fedropshadow': {
      const c = colour(propertyOf(el, 'flood-color'), 'black', current);
      const opacity = floodOpacity(propertyOf(el, 'flood-opacity'));
      p.rgba = [c.rgba[0], c.rgba[1], c.rgba[2], c.rgba[3] * opacity];
      p.tainted = c.current;
      if (kind === 'fedropshadow') {
        p.dx = number(attr(el, 'dx'), 2);
        p.dy = number(attr(el, 'dy'), 2);
        const sd = numbers(attr(el, 'stdDeviation'));
        p.sdx = deviation(sd.length ? sd[0] : 2);
        p.sdy = deviation(sd.length > 1 ? sd[1] : sd.length ? sd[0] : 2);
      }
      break;
    }
    case 'feoffset':
      p.dx = number(attr(el, 'dx'), 0);
      p.dy = number(attr(el, 'dy'), 0);
      break;
    case 'fegaussianblur': {
      const sd = numbers(attr(el, 'stdDeviation'));
      p.sdx = deviation(sd.length ? sd[0] : 0);
      p.sdy = deviation(sd.length > 1 ? sd[1] : sd.length ? sd[0] : 0);
      p.edge = (attr(el, 'edgeMode') ?? 'none').trim();
      break;
    }
    case 'fecolormatrix': {
      const type = (attr(el, 'type') ?? 'matrix').trim();
      const values = numbers(attr(el, 'values'));
      p.matrix = colourMatrix(type, values, attr(el, 'values') !== undefined);
      break;
    }
    case 'fecomponenttransfer': {
      const funcs: (TransferFunction | null)[] = [null, null, null, null];
      const specs: (TransferSpec | null)[] = [null, null, null, null];
      for (const node of elementChildren(el)) {
        const t = tagOf(node);
        const at = ['fefuncr', 'fefuncg', 'fefuncb', 'fefunca'].indexOf(t);
        if (at < 0) continue;
        funcs[at] = transferOf(node);
        specs[at] = funcs[at] ? transferSpecOf(node) : null;
      }
      p.funcs = funcs;
      // the same functions as numbers, for a graph handed to a context
      // (`filterGraphOf`)
      p.funcSpecs = specs;
      break;
    }
    case 'fecomposite': {
      p.op = (attr(el, 'operator') ?? 'over').trim();
      p.k = ['k1', 'k2', 'k3', 'k4'].map((k) => number(attr(el, k), 0));
      break;
    }
    case 'feblend':
      p.mode = (attr(el, 'mode') ?? 'normal').trim().toLowerCase();
      break;
    case 'femorphology': {
      p.op = (attr(el, 'operator') ?? 'erode').trim();
      const r = numbers(attr(el, 'radius'));
      p.rx = r.length ? r[0] : 0;
      p.ry = r.length > 1 ? r[1] : r.length ? r[0] : 0;
      break;
    }
    case 'fedisplacementmap':
      p.scale = number(attr(el, 'scale'), 0);
      p.xc = channel(attr(el, 'xChannelSelector'));
      p.yc = channel(attr(el, 'yChannelSelector'));
      break;
    case 'feconvolvematrix': {
      const order = numbers(attr(el, 'order'));
      const ox = order.length ? order[0] : 3;
      const oy = order.length > 1 ? order[1] : ox;
      if (!(Number.isInteger(ox) && Number.isInteger(oy) && ox > 0 && oy > 0)) {
        return null;
      }
      const kernel = numbers(attr(el, 'kernelMatrix'));
      if (kernel.length !== ox * oy) return null;
      let divisor = number(attr(el, 'divisor'), 0);
      if (divisor === 0) {
        divisor = kernel.reduce((a, b) => a + b, 0) || 1;
      }
      const tx = number(attr(el, 'targetX'), Math.floor(ox / 2));
      const ty = number(attr(el, 'targetY'), Math.floor(oy / 2));
      if (tx < 0 || tx >= ox || ty < 0 || ty >= oy) return null;
      p.ox = ox;
      p.oy = oy;
      p.kernel = kernel;
      p.divisor = divisor;
      p.bias = number(attr(el, 'bias'), 0);
      p.tx = tx;
      p.ty = ty;
      p.edge = (attr(el, 'edgeMode') ?? 'duplicate').trim();
      p.preserveAlpha =
        (attr(el, 'preserveAlpha') ?? 'false').trim() === 'true';
      break;
    }
    case 'fediffuselighting':
    case 'fespecularlighting': {
      const c = colour(propertyOf(el, 'lighting-color'), 'white', current);
      p.rgba = c.rgba;
      p.tainted = c.current;
      p.surfaceScale = number(attr(el, 'surfaceScale'), 1);
      p.kd = number(attr(el, 'diffuseConstant'), 1);
      p.ks = number(attr(el, 'specularConstant'), 1);
      p.exp = number(attr(el, 'specularExponent'), 1);
      p.light = lightOf(el);
      break;
    }
    case 'fetile':
      break;
    case 'feturbulence': {
      const freq = numbers(attr(el, 'baseFrequency'));
      const bx = freq.length ? freq[0] : 0;
      const by = freq.length > 1 ? freq[1] : bx;
      const octaves = number(attr(el, 'numOctaves'), 1);
      // a negative frequency is an error, which Chrome and Firefox read
      // as none at all (9.21)
      const invalid = bx < 0 || by < 0;
      p.bx = invalid ? 0 : bx;
      p.by = invalid ? 0 : by;
      p.octaves = octaves;
      p.seed = number(attr(el, 'seed'), 0);
      p.stitch = (attr(el, 'stitchTiles') ?? 'noStitch').trim() === 'stitch';
      p.fractal = (attr(el, 'type') ?? 'turbulence').trim() === 'fractalNoise';
      break;
    }
    case 'feimage':
      p.href = (attr(el, 'href') ?? attr(el, 'xlink:href') ?? '').trim();
      // what it hands an image it names goes with the image's URL, which is
      // all that reaches what draws it
      if (!/^(?:#|data:|$)/i.test(String(p.href))) {
        p.href = withLinkParams(String(p.href), styledLinkParams(el), true);
      }
      p.fit = (attr(el, 'preserveAspectRatio') ?? 'xMidYMid meet').trim();
      // what an element shows is the element's
      p.tainted = String(p.href).startsWith('#');
      break;
    case 'femerge':
      break;
  }
  return p;
}

/** The `param()`s of the `link-parameters` in an element's `style`. */
function styledLinkParams(el: Element): string[] {
  const style = el.attribs.style;
  if (!style || !/link-parameters/i.test(style)) return [];
  const said = parseDeclarations(style).filter(
    (d) => d.prop === 'link-parameters',
  );
  const won = said.filter((d) => d.important).pop() ?? said.pop();
  return (won && parseLinkParams(won.value)?.map(linkParamText)) ?? [];
}

function floodOpacity(value: string | undefined): number {
  if (value === undefined) return 1;
  const v = value.trim();
  const n = v.endsWith('%') ? Number(v.slice(0, -1)) / 100 : Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

function channel(value: string | undefined): number {
  return Math.max(0, 'RGBA'.indexOf((value ?? 'A').trim()));
}

/** A 4 by 5 matrix, row by row, over straight RGBA 0 to 1. */
function colourMatrix(type: string, v: number[], given: boolean): number[] {
  const identity = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  switch (type) {
    case 'saturate': {
      const s = given ? (v.length === 1 ? v[0] : NaN) : 1;
      if (!Number.isFinite(s)) return identity;
      return [
        0.213 + 0.787 * s,
        0.715 - 0.715 * s,
        0.072 - 0.072 * s,
        0,
        0,
        0.213 - 0.213 * s,
        0.715 + 0.285 * s,
        0.072 - 0.072 * s,
        0,
        0,
        0.213 - 0.213 * s,
        0.715 - 0.715 * s,
        0.072 + 0.928 * s,
        0,
        0,
        0,
        0,
        0,
        1,
        0,
      ];
    }
    case 'hueRotate': {
      const deg = given ? (v.length === 1 ? v[0] : NaN) : 0;
      if (!Number.isFinite(deg)) return identity;
      const a = (deg * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      return [
        0.213 + c * 0.787 - s * 0.213,
        0.715 - c * 0.715 - s * 0.715,
        0.072 - c * 0.072 + s * 0.928,
        0,
        0,
        0.213 - c * 0.213 + s * 0.143,
        0.715 + c * 0.285 + s * 0.14,
        0.072 - c * 0.072 - s * 0.283,
        0,
        0,
        0.213 - c * 0.213 - s * 0.787,
        0.715 - c * 0.715 + s * 0.715,
        0.072 + c * 0.928 + s * 0.072,
        0,
        0,
        0,
        0,
        0,
        1,
        0,
      ];
    }
    case 'luminanceToAlpha':
      return [
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2125, 0.7154, 0.0721, 0,
        0,
      ];
    default:
      return v.length === 20 ? v : identity;
  }
}

type TransferFunction = (c: number) => number;

function transferOf(node: Element): TransferFunction | null {
  const type = (attr(node, 'type') ?? '').trim();
  switch (type) {
    case 'table': {
      const t = numbers(attr(node, 'tableValues'));
      if (!t.length) return null;
      const n = t.length - 1;
      if (n === 0) return () => t[0];
      return (c) => {
        const k = Math.min(n - 1, Math.floor(c * n));
        return t[k] + (c * n - k) * (t[k + 1] - t[k]);
      };
    }
    case 'discrete': {
      const t = numbers(attr(node, 'tableValues'));
      if (!t.length) return null;
      const n = t.length;
      return (c) => t[Math.min(n - 1, Math.floor(c * n))];
    }
    case 'linear': {
      const slope = number(attr(node, 'slope'), 1);
      const intercept = number(attr(node, 'intercept'), 0);
      return (c) => slope * c + intercept;
    }
    case 'gamma': {
      const amplitude = number(attr(node, 'amplitude'), 1);
      const exponent = number(attr(node, 'exponent'), 1);
      const offset = number(attr(node, 'offset'), 0);
      return (c) => amplitude * Math.pow(c, exponent) + offset;
    }
  }
  return null;
}

/** A transfer function as numbers: what `transferOf` makes a function
 *  of, for a context that runs the graph itself. */
type TransferSpec =
  | { type: 'table' | 'discrete'; tableValues: number[] }
  | { type: 'linear'; slope: number; intercept: number }
  | { type: 'gamma'; amplitude: number; exponent: number; offset: number };

function transferSpecOf(node: Element): TransferSpec | null {
  const type = (attr(node, 'type') ?? '').trim();
  switch (type) {
    case 'table':
    case 'discrete': {
      const t = numbers(attr(node, 'tableValues'));
      return t.length ? { type, tableValues: t } : null;
    }
    case 'linear':
      return {
        type,
        slope: number(attr(node, 'slope'), 1),
        intercept: number(attr(node, 'intercept'), 0),
      };
    case 'gamma':
      return {
        type,
        amplitude: number(attr(node, 'amplitude'), 1),
        exponent: number(attr(node, 'exponent'), 1),
        offset: number(attr(node, 'offset'), 0),
      };
  }
  return null;
}

function lightOf(el: Element): Light {
  const light: Light = {
    kind: 'none',
    azimuth: 0,
    elevation: 0,
    x: 0,
    y: 0,
    z: 0,
    px: 0,
    py: 0,
    pz: 0,
    exponent: 1,
    cone: null,
  };
  for (const node of elementChildren(el)) {
    const t = tagOf(node);
    if (t === 'fedistantlight') {
      light.kind = 'distant';
      light.azimuth = number(attr(node, 'azimuth'), 0);
      light.elevation = number(attr(node, 'elevation'), 0);
    } else if (t === 'fepointlight' || t === 'fespotlight') {
      light.kind = t === 'fepointlight' ? 'point' : 'spot';
      light.x = number(attr(node, 'x'), 0);
      light.y = number(attr(node, 'y'), 0);
      light.z = number(attr(node, 'z'), 0);
      light.px = number(attr(node, 'pointsAtX'), 0);
      light.py = number(attr(node, 'pointsAtY'), 0);
      light.pz = number(attr(node, 'pointsAtZ'), 0);
      light.exponent = number(attr(node, 'specularExponent'), 1);
      const cone = attr(node, 'limitingConeAngle');
      light.cone = cone === undefined ? null : number(cone, 90);
    } else continue;
    break;
  }
  return light;
}

// ---------------------------------------------------------------------------
// Running

/** An image the region's size: premultiplied RGBA, 0 to 1. */
interface Plane {
  data: Float32Array;
  space: Space;
  tainted: boolean;
}

const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function toSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** `plane` in `space`, a copy where it was in the other. */
/** `inSpace` over the plane's own array, which nothing else reads. */
function inSpaceInPlace(plane: Plane, space: Space): Plane {
  const conv = space === 'linear' ? toLinear : toSrgb;
  const d = plane.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (!(a > 0)) {
      d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0;
      continue;
    }
    d[i] = conv(d[i] / a) * a;
    d[i + 1] = conv(d[i + 1] / a) * a;
    d[i + 2] = conv(d[i + 2] / a) * a;
  }
  return { data: d, space, tainted: plane.tainted };
}

function inSpace(plane: Plane, space: Space): Plane {
  if (plane.space === space) return plane;
  const conv = space === 'linear' ? toLinear : toSrgb;
  const src = plane.data;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (!(a > 0)) continue;
    out[i] = conv(src[i] / a) * a;
    out[i + 1] = conv(src[i + 1] / a) * a;
    out[i + 2] = conv(src[i + 2] / a) * a;
    out[i + 3] = a;
  }
  return { data: out, space, tainted: plane.tainted };
}

/** The rows and columns of the region a subregion keeps (`clipTo`), from
 *  the first to past the last. Null where the subregion is not on whole
 *  pixels, which only `clipTo` cuts. */
interface Span {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function spanOf(
  sub: DeviceRect,
  region: DeviceRect,
  W: number,
  H: number,
): Span | null {
  const x = sub.x - region.x;
  const y = sub.y - region.y;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(sub.width) ||
    !Number.isInteger(sub.height)
  ) {
    return null;
  }
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(W, x + sub.width);
  const y1 = Math.min(H, y + sub.height);
  return { x0, y0, x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

/**
 * The primitives worked out within their subregion alone, where the rest is
 * nothing (`spanOf`): each pixel of what they make is of that pixel of their
 * inputs, or of the subregion alone, as `gaussian` reads it. Worked out over
 * all of the region and cut to the subregion after, as every primitive was,
 * a progressive blur in two bands of a sidebar — glisse's scroll edges, a
 * band 100px tall at the top and one 64px at the foot, four blurs and a
 * dozen composites each — ran each composite over the sidebar's whole height,
 * some 400 ms of a paint at 2x, at every hover inside it.
 */
const WITHIN_SPAN = new Set([
  'feflood',
  'fegaussianblur',
  'fecolormatrix',
  'fecomponenttransfer',
  'fecomposite',
  'femerge',
  'feimage',
]);

/** The primitives `bandFor` knows how far each reads, down the region:
 *  those that read a pixel of their inputs at that pixel or a set way off
 *  it. */
const BANDED = new Set([...WITHIN_SPAN, 'feoffset']);

/** Rows of a region, from the first to past the last: none where `a` is
 *  not before `b`. */
type Rows = [number, number];

const NO_ROWS: Rows = [0, 0];

function unionRows(x: Rows, y: Rows): Rows {
  if (x[0] >= x[1]) return y;
  if (y[0] >= y[1]) return x;
  return [Math.min(x[0], y[0]), Math.max(x[1], y[1])];
}

function meetRows(x: Rows, y: Rows): Rows {
  const a = Math.max(x[0], y[0]);
  const b = Math.min(x[1], y[1]);
  return a < b ? [a, b] : NO_ROWS;
}

/**
 * Where a change of rows `o0` to `o1` of what `compiled` runs over reaches,
 * and what it has to be run over again for that: `rows`, the rows of what it
 * makes that can come out otherwise, and `band`, the rows each primitive is
 * run over for those to come out as a run over all of the region makes
 * them. Both are rows of the region. Each primitive reaches as far as what
 * it reads, and its own reach past that (`blurReach`, an offset's), and
 * makes nothing outside its subregion. A blur down a column is a running sum
 * from the top of its subregion, whose rounding carries every row it ran
 * over: a change anywhere in it may move any row of it, and the rows it
 * makes come out as before only where all it reads, over all of it, does.
 * Null where a primitive reads further than it can say: a tile, a
 * displacement map, lighting, turbulence and the rest.
 */
export function bandFor(
  compiled: CompiledFilter,
  o0: number,
  o1: number,
): { rows: Rows; band: Rows } | null {
  const { region, primitives } = compiled;
  const H = region.height;
  const clampRows = (x: Rows): Rows =>
    meetRows([Math.max(0, x[0]), Math.min(H, x[1])], [0, H]);
  const grow = (x: Rows, by: number): Rows =>
    x[0] >= x[1] ? NO_ROWS : clampRows([x[0] - by, x[1] + by]);
  const own: number[] = [];
  const subs: Rows[] = [];
  const columns: boolean[] = [];
  for (const prim of primitives) {
    if (!BANDED.has(prim.kind)) return null;
    const p = prim.params;
    own.push(
      prim.kind === 'feoffset'
        ? Math.abs(Math.round((p.dy as number) * compiled.uy))
        : prim.kind === 'fegaussianblur'
          ? blurReach((p.sdy as number) * compiled.uy)
          : 0,
    );
    const s0 = prim.sub.y - region.y;
    subs.push(clampRows([Math.floor(s0), Math.ceil(s0 + prim.sub.height)]));
    columns.push(
      prim.kind === 'fegaussianblur' && (p.sdy as number) * compiled.uy > 0,
    );
  }
  /** The index of what a reference names, -1 for the source, and null for
   *  what has no rows of the source in it. */
  const named = (ref: string | number | null, at: number): number | null =>
    typeof ref === 'number'
      ? ref
      : ref === null
        ? at - 1
        : ref === 'SourceGraphic' || ref === 'SourceAlpha'
          ? -1
          : null;
  // forward: what each primitive makes that the change can move
  const source: Rows = clampRows([o0, o1]);
  const moved: Rows[] = [];
  for (let i = 0; i < primitives.length; i += 1) {
    let from = NO_ROWS;
    for (const ref of primitives[i].inputs) {
      const at = named(ref, i);
      if (at === null) continue;
      from = unionRows(from, at < 0 ? source : moved[at]);
    }
    let rows = meetRows(grow(from, own[i]), subs[i]);
    if (columns[i] && rows[0] < rows[1]) rows = subs[i];
    moved.push(rows);
  }
  const rows = moved[moved.length - 1] ?? NO_ROWS;
  // backward: what each primitive has to be right over for those
  const need: Rows[] = primitives.map(() => NO_ROWS);
  let sourceNeed = NO_ROWS;
  if (primitives.length) need[primitives.length - 1] = rows;
  let band = rows;
  for (let i = primitives.length - 1; i >= 0; i -= 1) {
    let rowsOf = meetRows(need[i], subs[i]);
    if (rowsOf[0] >= rowsOf[1]) continue;
    if (columns[i]) rowsOf = subs[i];
    band = unionRows(band, rowsOf);
    const read = grow(rowsOf, own[i]);
    for (const ref of primitives[i].inputs) {
      const at = named(ref, i);
      if (at === null) continue;
      if (at < 0) sourceNeed = unionRows(sourceNeed, read);
      else need[at] = unionRows(need[at], read);
    }
  }
  band = unionRows(band, sourceNeed);
  return { rows, band };
}

/** Everything outside `sub` set to nothing, in place. */
function clipTo(
  data: Float32Array,
  W: number,
  H: number,
  sub: DeviceRect,
  region: DeviceRect,
): void {
  const x0 = sub.x - region.x;
  const y0 = sub.y - region.y;
  const x1 = x0 + sub.width;
  const y1 = y0 + sub.height;
  for (let y = 0; y < H; y += 1) {
    const inside = y >= y0 && y < y1;
    for (let x = 0; x < W; x += 1) {
      if (inside && x >= x0 && x < x1) continue;
      const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
    }
  }
}

/**
 * `compiled` run over `source`, the element drawn unfiltered over the
 * filter region (straight RGBA, as read back): the region's pixels
 * filtered, straight RGBA again.
 */
export function runFilter(
  compiled: CompiledFilter,
  source: StraightPixels,
  hooks: FilterHooks = {},
  /** Whether a primitive is worked out within its subregion alone where it
   *  can be (`WITHIN_SPAN`): false works every one out over all of the
   *  region, as a test holds the two to each other. */
  spans = true,
): StraightPixels {
  const { region } = compiled;
  const W = region.width;
  const H = region.height;
  const n = W * H * 4;
  const src = new Float32Array(n);
  const s = source.data;
  if (source.width === W && source.height === H) {
    for (let i = 0; i < n; i += 4) {
      const a = s[i + 3] / 255;
      if (!(a > 0)) continue;
      src[i] = (s[i] / 255) * a;
      src[i + 1] = (s[i + 1] / 255) * a;
      src[i + 2] = (s[i + 2] / 255) * a;
      src[i + 3] = a;
    }
  }
  let sourceGraphic: Plane | null = { data: src, space: 'srgb', tainted: true };
  let sourceAlpha: Plane | null = null;
  const empty = (): Plane => ({
    data: new Float32Array(n),
    space: 'srgb',
    tainted: false,
  });
  // how many reads each plane has left — a result's by its index, the source
  // graphic's (and the source alpha's, made from it) as `-1` — so that a
  // plane read for the last time is let go, and converted where it is
  // rather than copied: at a display's scale of 2 a plane of a region a
  // window wide is some 160 MB, and a run held five of them at once
  const SOURCE = -1;
  const keyOf = (ref: string | number | null): number | null =>
    typeof ref === 'number'
      ? ref
      : ref === 'SourceGraphic' || ref === null || ref === 'SourceAlpha'
        ? SOURCE
        : null;
  const left = new Map<number, number>();
  const read = (key: number | null) => {
    if (key !== null) left.set(key, (left.get(key) ?? 0) + 1);
  };
  for (const prim of compiled.primitives)
    prim.inputs.forEach((r) => read(keyOf(r)));
  read(compiled.primitives.length - 1);
  // the arrays more than one plane holds, which are never converted in place
  const shared = new Set<Float32Array>();
  let handed: Float32Array[] = [];
  const results: (Plane | null)[] = [];
  const input = (ref: string | number | null, space: Space | null): Plane => {
    const key = keyOf(ref);
    const last =
      key !== null && (left.set(key, left.get(key)! - 1), left.get(key) === 0);
    let plane: Plane;
    if (typeof ref === 'number') {
      plane = results[ref]!;
      if (last) results[ref] = null;
    } else if (ref === 'SourceGraphic' || ref === null) {
      plane = sourceGraphic!;
      if (last) sourceGraphic = null;
    } else if (ref === 'SourceAlpha') {
      if (!sourceAlpha) {
        const a = new Float32Array(n);
        for (let i = 3; i < n; i += 4) a[i] = src[i];
        sourceAlpha = { data: a, space: 'srgb', tainted: true };
      }
      plane = sourceAlpha;
      if (last) sourceGraphic = null;
      handed.push(plane.data);
      // alpha alone is the same in either space
      return { ...plane, space: space ?? plane.space };
    } else {
      // BackgroundImage and the paints: nothing (9.3), and tainted
      plane = { ...empty(), tainted: true };
      return { ...plane, space: space ?? plane.space };
    }
    const made =
      space === null || plane.space === space
        ? plane
        : last &&
            !shared.has(plane.data) &&
            // nor one this primitive was handed already, as its other input
            !handed.includes(plane.data) &&
            plane.data !== sourceAlpha?.data
          ? inSpaceInPlace(plane, space)
          : inSpace(plane, space);
    handed.push(made.data);
    return made;
  };
  for (const prim of compiled.primitives) {
    const span = spans ? spanOf(prim.sub, region, W, H) : null;
    handed = [];
    const out = run(prim, compiled, input, W, H, hooks, span);
    // a result that is one of its inputs is held by two planes
    if (handed.includes(out.data)) shared.add(out.data);
    // a primitive worked out within its subregion alone is nothing outside
    // it already
    if (!span || !WITHIN_SPAN.has(prim.kind)) {
      clipTo(out.data, W, H, prim.sub, region);
    }
    results.push(out);
  }
  const last = input(compiled.primitives.length - 1, 'srgb');
  const data = new Uint8ClampedArray(n);
  const f = last.data;
  for (let i = 0; i < n; i += 4) {
    const a = f[i + 3];
    if (!(a > 0)) continue;
    const k = 255 / a;
    data[i] = f[i] * k;
    data[i + 1] = f[i + 1] * k;
    data[i + 2] = f[i + 2] * k;
    data[i + 3] = a * 255;
  }
  return { width: W, height: H, data };
}

/** A plane an input names, in `space`, or in its own where that is null. */
type Input = (ref: string | number | null, space: Space | null) => Plane;

function run(
  prim: CompiledPrimitive,
  c: CompiledFilter,
  input: Input,
  W: number,
  H: number,
  hooks: FilterHooks,
  span: Span | null = null,
): Plane {
  // the rows and columns its subregion has, where the primitive is one that
  // works a pixel out of the same pixel of its inputs, or a blur, which
  // reads only inside the subregion: all of the region where it is not
  const within = span && WITHIN_SPAN.has(prim.kind) ? span : null;
  const ys = within ? within.y0 : 0;
  const ye = within ? within.y1 : H;
  const xs = within ? within.x0 : 0;
  const xe = within ? within.x1 : W;
  const p = prim.params;
  const space = prim.space;
  const n = W * H * 4;
  // `in` of a displacement map is used as it is, in its own space; only
  // `in2` is read in the primitive's (9.13)
  const inputs =
    prim.kind === 'fedisplacementmap'
      ? [input(prim.inputs[0], null), input(prim.inputs[1], space)]
      : prim.inputs.map((ref) => input(ref, space));
  const tainted = prim.taintsItself || inputs.some((plane) => plane.tainted);
  const made = (data: Float32Array, at: Space = space): Plane => ({
    data,
    space: at,
    tainted,
  });
  switch (prim.kind) {
    case 'feflood': {
      const rgba = p.rgba as number[];
      const out = new Float32Array(n);
      const a = rgba[3];
      const conv = space === 'linear' ? toLinear : (v: number) => v;
      const r = conv(rgba[0]) * a;
      const g = conv(rgba[1]) * a;
      const b = conv(rgba[2]) * a;
      for (let y = ys; y < ye; y += 1) {
        for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
          out[i] = r;
          out[i + 1] = g;
          out[i + 2] = b;
          out[i + 3] = a;
        }
      }
      return made(out);
    }
    case 'feoffset': {
      const [dx, dy] = offsetOf(c, p.dx as number, p.dy as number);
      return made(shift(inputs[0].data, W, H, dx, dy));
    }
    case 'fegaussianblur': {
      // a subregion that keeps nothing of the region — the band a run over
      // some rows is (`runGraphRows`) — makes nothing to blur
      if (within && (ys >= ye || xs >= xe)) return made(new Float32Array(n));
      // what is read is inside the subregion alone (`gaussian`)
      const from = inputs[0].data;
      let out: Float32Array;
      if (within) {
        out = new Float32Array(n);
        for (let y = ys; y < ye; y += 1) {
          out.set(
            from.subarray((y * W + xs) * 4, (y * W + xe) * 4),
            (y * W + xs) * 4,
          );
        }
      } else out = from.slice();
      gaussian(
        out,
        W,
        H,
        (p.sdx as number) * c.ux,
        (p.sdy as number) * c.uy,
        prim,
        c,
      );
      return made(out);
    }
    case 'fedropshadow': {
      const src = inputs[0].data;
      const shadow = new Float32Array(n);
      const rgba = p.rgba as number[];
      const conv = space === 'linear' ? toLinear : (v: number) => v;
      const r = conv(rgba[0]);
      const g = conv(rgba[1]);
      const b = conv(rgba[2]);
      for (let i = 0; i < n; i += 4) {
        const a = src[i + 3] * rgba[3];
        shadow[i] = r * a;
        shadow[i + 1] = g * a;
        shadow[i + 2] = b * a;
        shadow[i + 3] = a;
      }
      gaussian(
        shadow,
        W,
        H,
        (p.sdx as number) * c.ux,
        (p.sdy as number) * c.uy,
        prim,
        c,
      );
      const [ox, oy] = offsetOf(c, p.dx as number, p.dy as number);
      const moved = shift(shadow, W, H, ox, oy);
      // the input over its shadow
      for (let i = 0; i < n; i += 4) {
        const k = 1 - src[i + 3];
        moved[i] = src[i] + moved[i] * k;
        moved[i + 1] = src[i + 1] + moved[i + 1] * k;
        moved[i + 2] = src[i + 2] + moved[i + 2] * k;
        moved[i + 3] = src[i + 3] + moved[i + 3] * k;
      }
      return made(moved);
    }
    case 'fecolormatrix': {
      const m = p.matrix as number[];
      const src = inputs[0].data;
      const out = new Float32Array(n);
      for (let y = ys; y < ye; y += 1)
        for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
          const a = src[i + 3];
          const r = a > 0 ? src[i] / a : 0;
          const g = a > 0 ? src[i + 1] / a : 0;
          const b = a > 0 ? src[i + 2] / a : 0;
          const r1 = clamp(m[0] * r + m[1] * g + m[2] * b + m[3] * a + m[4]);
          const g1 = clamp(m[5] * r + m[6] * g + m[7] * b + m[8] * a + m[9]);
          const b1 = clamp(
            m[10] * r + m[11] * g + m[12] * b + m[13] * a + m[14],
          );
          const a1 = clamp(
            m[15] * r + m[16] * g + m[17] * b + m[18] * a + m[19],
          );
          out[i] = r1 * a1;
          out[i + 1] = g1 * a1;
          out[i + 2] = b1 * a1;
          out[i + 3] = a1;
        }
      return made(out);
    }
    case 'fecomponenttransfer': {
      const funcs = p.funcs as (TransferFunction | null)[];
      const src = inputs[0].data;
      const out = new Float32Array(n);
      for (let y = ys; y < ye; y += 1)
        for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
          const a = src[i + 3];
          let r = a > 0 ? src[i] / a : 0;
          let g = a > 0 ? src[i + 1] / a : 0;
          let b = a > 0 ? src[i + 2] / a : 0;
          let a1 = a;
          if (funcs[0]) r = clamp(funcs[0](r));
          if (funcs[1]) g = clamp(funcs[1](g));
          if (funcs[2]) b = clamp(funcs[2](b));
          if (funcs[3]) a1 = clamp(funcs[3](a));
          out[i] = r * a1;
          out[i + 1] = g * a1;
          out[i + 2] = b * a1;
          out[i + 3] = a1;
        }
      return made(out);
    }
    case 'fecomposite':
      return made(
        composite(
          inputs[0].data,
          inputs[1].data,
          p.op as string,
          p.k as number[],
          W,
          ys,
          ye,
          xs,
          xe,
        ),
      );
    case 'feblend':
      return made(blend(inputs[0].data, inputs[1].data, p.mode as string));
    case 'femerge': {
      const out = new Float32Array(n);
      for (const plane of inputs) {
        const d = plane.data;
        for (let y = ys; y < ye; y += 1)
          for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
            const k = 1 - d[i + 3];
            out[i] = d[i] + out[i] * k;
            out[i + 1] = d[i + 1] + out[i + 1] * k;
            out[i + 2] = d[i + 2] + out[i + 2] * k;
            out[i + 3] = d[i + 3] + out[i + 3] * k;
          }
      }
      return made(out);
    }
    case 'fetile': {
      const ref = prim.inputs[0];
      const from = typeof ref === 'number' ? c.primitives[ref].sub : c.region;
      return made(tile(inputs[0].data, W, H, from, prim.sub, c.region));
    }
    case 'femorphology':
      return made(
        morphology(
          inputs[0].data,
          W,
          H,
          p.op as string,
          (p.rx as number) * c.ux,
          (p.ry as number) * c.uy,
        ),
      );
    case 'fedisplacementmap': {
      const pic = inputs[0];
      const raw = pic;
      const map = inputs[1];
      // a tainted map moves nothing (9.13, the restrictions)
      if (map.tainted || !(p.scale as number)) {
        return {
          data: raw.data.slice(),
          space: raw.space,
          tainted: raw.tainted,
        };
      }
      return {
        data: displace(
          raw.data,
          map.data,
          W,
          H,
          (p.scale as number) * c.ux,
          (p.scale as number) * c.uy,
          p.xc as number,
          p.yc as number,
        ),
        space: raw.space,
        tainted: pic.tainted,
      };
    }
    case 'feconvolvematrix':
      return made(convolve(inputs[0].data, W, H, p, prim, c));
    case 'fediffuselighting':
    case 'fespecularlighting':
      return made(lighting(inputs[0].data, W, H, p, prim, c));
    case 'feturbulence':
      return made(
        p.invalid ? new Float32Array(n) : keptTurbulence(W, H, p, c, span),
      );
    case 'feimage': {
      const pic = hooks.image?.(prim, c.region);
      const out = new Float32Array(n);
      if (pic && pic.width === W && pic.height === H) {
        const d = pic.data;
        for (let y = ys; y < ye; y += 1)
          for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
            const a = d[i + 3] / 255;
            out[i] = (d[i] / 255) * a;
            out[i + 1] = (d[i + 1] / 255) * a;
            out[i + 2] = (d[i + 2] / 255) * a;
            out[i + 3] = a;
          }
      }
      return { data: out, space: 'srgb', tainted };
    }
  }
  return made(new Float32Array(n));
}

function clamp(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function shift(
  src: Float32Array,
  W: number,
  H: number,
  dx: number,
  dy: number,
): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < H; y += 1) {
    const sy = y - dy;
    if (sy < 0 || sy >= H) continue;
    for (let x = 0; x < W; x += 1) {
      const sx = x - dx;
      if (sx < 0 || sx >= W) continue;
      const i = (y * W + x) * 4;
      const j = (sy * W + sx) * 4;
      out[i] = src[j];
      out[i + 1] = src[j + 1];
      out[i + 2] = src[j + 2];
      out[i + 3] = src[j + 3];
    }
  }
  return out;
}

/** A Gaussian over premultiplied RGBA in place, of a deviation across and
 *  one down, within the primitive's subregion. */
function gaussian(
  data: Float32Array,
  W: number,
  H: number,
  sdx: number,
  sdy: number,
  prim: CompiledPrimitive,
  c: CompiledFilter,
): void {
  if (!(sdx > 0) && !(sdy > 0)) return;
  const x0 = prim.sub.x - c.region.x;
  const y0 = prim.sub.y - c.region.y;
  const w = prim.sub.width;
  const h = prim.sub.height;
  if (!(w > 0 && h > 0)) return;
  const long = Math.max(w, h);
  const line = new Float64Array(long);
  const spare = new Float64Array(long);
  if (sdx > 0) {
    const pass = blurPass(sdx);
    for (let ch = 0; ch < 4; ch += 1) {
      for (let y = y0; y < y0 + h; y += 1) {
        for (let x = 0; x < w; x += 1)
          line[x] = data[(y * W + x0 + x) * 4 + ch];
        const out = pass(line, spare, w);
        for (let x = 0; x < w; x += 1) data[(y * W + x0 + x) * 4 + ch] = out[x];
      }
    }
  }
  if (sdy > 0) {
    const pass = blurPass(sdy);
    for (let ch = 0; ch < 4; ch += 1) {
      for (let x = x0; x < x0 + w; x += 1) {
        for (let y = 0; y < h; y += 1)
          line[y] = data[((y0 + y) * W + x) * 4 + ch];
        const out = pass(line, spare, h);
        for (let y = 0; y < h; y += 1)
          data[((y0 + y) * W + x) * 4 + ch] = out[y];
      }
    }
  }
}

function composite(
  a: Float32Array,
  b: Float32Array,
  op: string,
  k: number[],
  W: number,
  ys: number,
  ye: number,
  xs: number,
  xe: number,
): Float32Array {
  const out = new Float32Array(a.length);
  // a loop for each operator, chosen once: a switch at every pixel was most
  // of a composite's cost
  if (op === 'arithmetic') {
    const [k1, k2, k3, k4] = k;
    for (let y = ys; y < ye; y += 1) {
      for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
        for (let ch = 0; ch < 4; ch += 1) {
          out[i + ch] = clamp(
            k1 * a[i + ch] * b[i + ch] + k2 * a[i + ch] + k3 * b[i + ch] + k4,
          );
        }
        // premultiplied: no colour past its alpha
        for (let ch = 0; ch < 3; ch += 1) {
          if (out[i + ch] > out[i + 3]) out[i + ch] = out[i + 3];
        }
      }
    }
    return out;
  }
  // how much of each input the operator keeps (Compositing and Blending 1,
  // 9): `a`'s is `fa0 + faB × b's alpha`, `b`'s `fb0 + fbA × a's alpha`
  const [fa0, faB, fb0, fbA] =
    op === 'in'
      ? [0, 1, 0, 0]
      : op === 'out'
        ? [1, -1, 0, 0]
        : op === 'atop'
          ? [0, 1, 1, -1]
          : op === 'xor'
            ? [1, -1, 1, -1]
            : op === 'lighter'
              ? [1, 0, 1, 0]
              : [1, 0, 1, -1];
  for (let y = ys; y < ye; y += 1) {
    for (let i = (y * W + xs) * 4, e = (y * W + xe) * 4; i < e; i += 4) {
      const fa = fa0 + faB * b[i + 3];
      const fb = fb0 + fbA * a[i + 3];
      for (let ch = 0; ch < 4; ch += 1) {
        out[i + ch] = Math.min(1, a[i + ch] * fa + b[i + ch] * fb);
      }
    }
  }
  return out;
}

function blend(a: Float32Array, b: Float32Array, mode: string): Float32Array {
  // `in` is the source over `in2`, the backdrop (9.10)
  const n = a.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 4) {
    const as = a[i + 3];
    const ab = b[i + 3];
    const ao = as + ab - as * ab;
    out[i + 3] = ao;
    const cs = [
      as > 0 ? a[i] / as : 0,
      as > 0 ? a[i + 1] / as : 0,
      as > 0 ? a[i + 2] / as : 0,
    ];
    const cb = [
      ab > 0 ? b[i] / ab : 0,
      ab > 0 ? b[i + 1] / ab : 0,
      ab > 0 ? b[i + 2] / ab : 0,
    ];
    const mixed = blendColour(mode, cs, cb);
    for (let ch = 0; ch < 3; ch += 1) {
      const blended = (1 - ab) * cs[ch] + ab * mixed[ch];
      // the source over the backdrop, its colour the blend
      out[i + ch] = as * blended + ab * cb[ch] * (1 - as);
    }
  }
  return out;
}

function lum(c: number[]): number {
  return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
}

function clipColour(c: number[]): number[] {
  const l = lum(c);
  const lo = Math.min(...c);
  const hi = Math.max(...c);
  let out = c;
  if (lo < 0) out = out.map((v) => l + ((v - l) * l) / (l - lo));
  if (hi > 1) out = out.map((v) => l + ((v - l) * (1 - l)) / (hi - l));
  return out;
}

function setLum(c: number[], l: number): number[] {
  const d = l - lum(c);
  return clipColour(c.map((v) => v + d));
}

function sat(c: number[]): number {
  return Math.max(...c) - Math.min(...c);
}

function setSat(c: number[], s: number): number[] {
  const out = [0, 0, 0];
  const order = [0, 1, 2].sort((x, y) => c[x] - c[y]);
  const [lo, mid, hi] = order;
  if (c[hi] > c[lo]) {
    out[mid] = ((c[mid] - c[lo]) * s) / (c[hi] - c[lo]);
    out[hi] = s;
  }
  out[lo] = 0;
  return out;
}

function blendColour(mode: string, s: number[], b: number[]): number[] {
  const each = (f: (cs: number, cb: number) => number) =>
    [0, 1, 2].map((k) => f(s[k], b[k]));
  switch (mode) {
    case 'multiply':
      return each((cs, cb) => cs * cb);
    case 'screen':
      return each((cs, cb) => cs + cb - cs * cb);
    case 'overlay':
      return each((cs, cb) => hardLight(cb, cs));
    case 'darken':
      return each(Math.min);
    case 'lighten':
      return each(Math.max);
    case 'color-dodge':
      return each((cs, cb) =>
        cb === 0 ? 0 : cs === 1 ? 1 : Math.min(1, cb / (1 - cs)),
      );
    case 'color-burn':
      return each((cs, cb) =>
        cb === 1 ? 1 : cs === 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs),
      );
    case 'hard-light':
      return each(hardLight);
    case 'soft-light':
      return each((cs, cb) => {
        if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb);
        const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb);
        return cb + (2 * cs - 1) * (d - cb);
      });
    case 'difference':
      return each((cs, cb) => Math.abs(cs - cb));
    case 'exclusion':
      return each((cs, cb) => cs + cb - 2 * cs * cb);
    case 'hue':
      return setLum(setSat(s, sat(b)), lum(b));
    case 'saturation':
      return setLum(setSat(b, sat(s)), lum(b));
    case 'color':
      return setLum(s, lum(b));
    case 'luminosity':
      return setLum(b, lum(s));
    default:
      return s;
  }
}

function hardLight(cs: number, cb: number): number {
  return cs <= 0.5 ? cb * 2 * cs : cb + (2 * cs - 1) - cb * (2 * cs - 1);
}

function tile(
  src: Float32Array,
  W: number,
  H: number,
  from: DeviceRect,
  to: DeviceRect,
  region: DeviceRect,
): Float32Array {
  const out = new Float32Array(src.length);
  if (!(from.width > 0 && from.height > 0)) return out;
  const fx = from.x - region.x;
  const fy = from.y - region.y;
  for (let y = to.y - region.y; y < to.y - region.y + to.height; y += 1) {
    if (y < 0 || y >= H) continue;
    const ty = fy + ((((y - fy) % from.height) + from.height) % from.height);
    for (let x = to.x - region.x; x < to.x - region.x + to.width; x += 1) {
      if (x < 0 || x >= W) continue;
      const tx = fx + ((((x - fx) % from.width) + from.width) % from.width);
      if (tx < 0 || tx >= W || ty < 0 || ty >= H) continue;
      const i = (y * W + x) * 4;
      const j = (ty * W + tx) * 4;
      out[i] = src[j];
      out[i + 1] = src[j + 1];
      out[i + 2] = src[j + 2];
      out[i + 3] = src[j + 3];
    }
  }
  return out;
}

function morphology(
  src: Float32Array,
  W: number,
  H: number,
  op: string,
  rx: number,
  ry: number,
): Float32Array {
  // a negative radius is an error, and one of nothing leaves it as it is
  // (9.17) — Chrome reads a radius of nothing as no change and a negative
  // one as transparent
  if (rx < 0 || ry < 0) return new Float32Array(src.length);
  if (rx === 0 && ry === 0) return src.slice();
  const kx = Math.round(rx);
  const ky = Math.round(ry);
  const dilate = op === 'dilate';
  const pass = (
    from: Float32Array,
    horizontal: boolean,
    r: number,
  ): Float32Array => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        for (let ch = 0; ch < 4; ch += 1) {
          let best = dilate ? 0 : 1;
          for (let k = -r; k <= r; k += 1) {
            const xx = horizontal ? x + k : x;
            const yy = horizontal ? y : y + k;
            const v =
              xx < 0 || xx >= W || yy < 0 || yy >= H
                ? 0
                : from[(yy * W + xx) * 4 + ch];
            best = dilate ? Math.max(best, v) : Math.min(best, v);
          }
          out[i + ch] = best;
        }
      }
    }
    return out;
  };
  return pass(pass(src, true, kx), false, ky);
}

function displace(
  src: Float32Array,
  map: Float32Array,
  W: number,
  H: number,
  scaleX: number,
  scaleY: number,
  xc: number,
  yc: number,
): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const a = map[i + 3];
      // the map's colour unpremultiplied, its alpha as it is
      const get = (ch: number) => (ch === 3 ? a : a > 0 ? map[i + ch] / a : 0);
      const dx = scaleX * (get(xc) - 0.5);
      const dy = scaleY * (get(yc) - 0.5);
      const sx = Math.floor(x + dx + 0.5);
      const sy = Math.floor(y + dy + 0.5);
      if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;
      const j = (sy * W + sx) * 4;
      out[i] = src[j];
      out[i + 1] = src[j + 1];
      out[i + 2] = src[j + 2];
      out[i + 3] = src[j + 3];
    }
  }
  return out;
}

function convolve(
  src: Float32Array,
  W: number,
  H: number,
  p: Record<string, unknown>,
  prim: CompiledPrimitive,
  c: CompiledFilter,
): Float32Array {
  const out = new Float32Array(src.length);
  const ox = p.ox as number;
  const oy = p.oy as number;
  const kernel = p.kernel as number[];
  const divisor = p.divisor as number;
  const bias = p.bias as number;
  const tx = p.tx as number;
  const ty = p.ty as number;
  const edge = p.edge as string;
  const preserve = p.preserveAlpha as boolean;
  // the edge is the subregion's (9.12)
  const x0 = prim.sub.x - c.region.x;
  const y0 = prim.sub.y - c.region.y;
  const x1 = x0 + prim.sub.width;
  const y1 = y0 + prim.sub.height;
  const at = (x: number, y: number, ch: number): number => {
    if (x < x0 || x >= x1 || y < y0 || y >= y1) {
      if (edge === 'none') return 0;
      if (edge === 'wrap') {
        const w = x1 - x0;
        const h = y1 - y0;
        x = x0 + ((((x - x0) % w) + w) % w);
        y = y0 + ((((y - y0) % h) + h) % h);
      } else {
        x = Math.min(x1 - 1, Math.max(x0, x));
        y = Math.min(y1 - 1, Math.max(y0, y));
      }
    }
    if (x < 0 || x >= W || y < 0 || y >= H) return 0;
    return src[(y * W + x) * 4 + ch];
  };
  for (let y = Math.max(0, y0); y < Math.min(H, y1); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(W, x1); x += 1) {
      const i = (y * W + x) * 4;
      const alpha = src[i + 3];
      const sums = [0, 0, 0, 0];
      for (let j = 0; j < oy; j += 1) {
        for (let k = 0; k < ox; k += 1) {
          const weight = kernel[(oy - 1 - j) * ox + (ox - 1 - k)];
          const xx = x - tx + k;
          const yy = y - ty + j;
          if (preserve) {
            const a = at(xx, yy, 3);
            for (let ch = 0; ch < 3; ch += 1) {
              sums[ch] += (a > 0 ? at(xx, yy, ch) / a : 0) * weight;
            }
          } else {
            for (let ch = 0; ch < 4; ch += 1)
              sums[ch] += at(xx, yy, ch) * weight;
          }
        }
      }
      if (preserve) {
        for (let ch = 0; ch < 3; ch += 1) {
          out[i + ch] = clamp(sums[ch] / divisor + bias) * alpha;
        }
        out[i + 3] = alpha;
      } else {
        const a = clamp(sums[3] / divisor + bias);
        out[i + 3] = a;
        for (let ch = 0; ch < 3; ch += 1) {
          // the bias is added to premultiplied colour as it is, as
          // Chrome has it, and no channel is past its alpha
          out[i + ch] = Math.min(a, clamp(sums[ch] / divisor + bias));
        }
      }
    }
  }
  return out;
}

function lighting(
  src: Float32Array,
  W: number,
  H: number,
  p: Record<string, unknown>,
  prim: CompiledPrimitive,
  c: CompiledFilter,
): Float32Array {
  const out = new Float32Array(src.length);
  const light = p.light as Light;
  const rgba = p.rgba as number[];
  const conv = prim.space === 'linear' ? toLinear : (v: number) => v;
  const colour = [conv(rgba[0]), conv(rgba[1]), conv(rgba[2])];
  const specular = prim.kind === 'fespecularlighting';
  // with no light, nothing is lit: transparent black for a specular, and
  // black for a diffuse (Chrome's)
  if (light.kind === 'none') {
    if (!specular) for (let i = 3; i < out.length; i += 4) out[i] = 1;
    return out;
  }
  const ss = p.surfaceScale as number;
  const m = c.matrix;
  const toDevice = (x: number, y: number) => apply(m, x, y);
  const alphaAt = (x: number, y: number) => {
    x = Math.min(W - 1, Math.max(0, x));
    y = Math.min(H - 1, Math.max(0, y));
    return src[(y * W + x) * 4 + 3];
  };
  const zScale = (c.sx + c.sy) / 2;
  let lx = 0;
  let ly = 0;
  let lz = 0;
  let sdir = [0, 0, 0];
  if (light.kind === 'distant') {
    const az = (light.azimuth * Math.PI) / 180;
    const el = (light.elevation * Math.PI) / 180;
    lx = Math.cos(az) * Math.cos(el);
    ly = Math.sin(az) * Math.cos(el);
    lz = Math.sin(el);
  }
  const [px, py] = toDevice(light.x, light.y);
  const pz = light.z * zScale;
  if (light.kind === 'spot') {
    const [tx, ty] = toDevice(light.px, light.py);
    const d = [tx - px, ty - py, light.pz * zScale - pz];
    const len = Math.hypot(d[0], d[1], d[2]) || 1;
    sdir = [d[0] / len, d[1] / len, d[2] / len];
  }
  const cosCone =
    light.cone === null
      ? -2
      : Math.cos((Math.min(90, Math.abs(light.cone)) * Math.PI) / 180);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      // Sobel, as 9.14's table has it at the edges (clamped neighbours)
      const nx =
        -ss *
        0.25 *
        (alphaAt(x + 1, y - 1) +
          2 * alphaAt(x + 1, y) +
          alphaAt(x + 1, y + 1) -
          alphaAt(x - 1, y - 1) -
          2 * alphaAt(x - 1, y) -
          alphaAt(x - 1, y + 1));
      const ny =
        -ss *
        0.25 *
        (alphaAt(x - 1, y + 1) +
          2 * alphaAt(x, y + 1) +
          alphaAt(x + 1, y + 1) -
          alphaAt(x - 1, y - 1) -
          2 * alphaAt(x, y - 1) -
          alphaAt(x + 1, y - 1));
      const nlen = Math.hypot(nx, ny, 1);
      const N = [nx / nlen, ny / nlen, 1 / nlen];
      const z = ss * alphaAt(x, y);
      let L = [lx, ly, lz];
      let lc = colour;
      if (light.kind !== 'distant') {
        const gx = x + c.region.x + 0.5;
        const gy = y + c.region.y + 0.5;
        const v = [px - gx, py - gy, pz - z];
        const len = Math.hypot(v[0], v[1], v[2]) || 1;
        L = [v[0] / len, v[1] / len, v[2] / len];
        if (light.kind === 'spot') {
          const minus = -(L[0] * sdir[0] + L[1] * sdir[1] + L[2] * sdir[2]);
          if (minus < cosCone || minus <= 0) {
            lc = [0, 0, 0];
          } else {
            const k = Math.pow(minus, light.exponent);
            lc = colour.map((v) => v * k);
          }
        }
      }
      const i = (y * W + x) * 4;
      if (specular) {
        const Hv = [L[0], L[1], L[2] + 1];
        const hl = Math.hypot(Hv[0], Hv[1], Hv[2]) || 1;
        const nh = (N[0] * Hv[0] + N[1] * Hv[1] + N[2] * Hv[2]) / hl;
        const k = (p.ks as number) * Math.pow(Math.max(0, nh), p.exp as number);
        const r = clamp(k * lc[0]);
        const g = clamp(k * lc[1]);
        const b = clamp(k * lc[2]);
        const a = Math.max(r, g, b);
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        out[i + 3] = a;
      } else {
        const nl = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
        const k = (p.kd as number) * Math.max(0, nl);
        out[i] = clamp(k * lc[0]);
        out[i + 1] = clamp(k * lc[1]);
        out[i + 2] = clamp(k * lc[2]);
        out[i + 3] = 1;
      }
    }
  }
  return out;
}

// feTurbulence, as Filter Effects 1, 9.21's reference code has it.
const BSize = 0x100;
const BM = 0xff;
const PerlinN = 0x1000;
const RAND_m = 2147483647;
const RAND_a = 16807;
const RAND_q = 127773;
const RAND_r = 2836;

function setupSeed(seed: number): number {
  if (seed <= 0) seed = -(seed % (RAND_m - 1)) + 1;
  if (seed > RAND_m - 1) seed = RAND_m - 1;
  return seed;
}

function random(seed: number): number {
  seed = RAND_a * (seed % RAND_q) - RAND_r * Math.floor(seed / RAND_q);
  if (seed <= 0) seed += RAND_m;
  return seed;
}

interface Lattice {
  latticeSelector: Int32Array;
  gradient: Float64Array[][];
}

function initLattice(lSeed: number): Lattice {
  const latticeSelector = new Int32Array(BSize + BSize + 2);
  const gradient: Float64Array[][] = [0, 1, 2, 3].map(() =>
    Array.from({ length: BSize + BSize + 2 }, () => new Float64Array(2)),
  );
  lSeed = setupSeed(lSeed);
  for (let k = 0; k < 4; k += 1) {
    for (let i = 0; i < BSize; i += 1) {
      latticeSelector[i] = i;
      for (let j = 0; j < 2; j += 1) {
        lSeed = random(lSeed);
        gradient[k][i][j] = ((lSeed % (BSize + BSize)) - BSize) / BSize;
      }
      const g = gradient[k][i];
      const s = Math.sqrt(g[0] * g[0] + g[1] * g[1]);
      g[0] /= s;
      g[1] /= s;
    }
  }
  for (let i = BSize - 1; i > 0; i -= 1) {
    const k = latticeSelector[i];
    lSeed = random(lSeed);
    const j = lSeed % BSize;
    latticeSelector[i] = latticeSelector[j];
    latticeSelector[j] = k;
  }
  for (let i = 0; i < BSize + 2; i += 1) {
    latticeSelector[BSize + i] = latticeSelector[i];
    for (let k = 0; k < 4; k += 1) {
      gradient[k][BSize + i][0] = gradient[k][i][0];
      gradient[k][BSize + i][1] = gradient[k][i][1];
    }
  }
  return { latticeSelector, gradient };
}

/** The turbulence planes made, newest last, by everything they are made
 *  from. Read-only once made: each run is handed a copy, since what it
 *  hands on is cut to its subregion in place (`clipTo`). */
const TURBULENCE_KEPT = new Map<string, Float32Array>();
const TURBULENCE_KEPT_BYTES = 96 << 20;
let turbulenceKeptBytes = 0;

/** The lattices by seed: `initLattice` is a few thousand random draws. */
const LATTICES = new Map<number, { sel: Int32Array; grad: Float64Array }>();

/**
 * `turbulence`, kept. Its noise is a function of its parameters and of where
 * each pixel is in user space, and of nothing it is handed: a filter run
 * again over another picture of the same element, at the same place, makes
 * the same plane. A page's hand-drawn strokes are a group under
 * `feTurbulence` whose paths a script moves at every frame of a scroll, and
 * each frame made a plane of 2.6 megapixels again, two thirds of what the
 * scroll cost.
 */
function keptTurbulence(
  W: number,
  H: number,
  p: Record<string, unknown>,
  c: CompiledFilter,
  span: Span | null,
): Float32Array {
  const bytes = W * H * 16;
  if (bytes * 2 > TURBULENCE_KEPT_BYTES) return turbulence(W, H, p, c, span);
  const r = c.region;
  const s = span ? `${span.x0},${span.y0},${span.x1},${span.y1}` : 'all';
  const key =
    `${W}x${H} ${r.x},${r.y} ${s} ${c.matrix.join(',')} ` +
    `${p.seed} ${p.octaves} ${p.fractal} ${p.bx} ${p.by}`;
  let plane = TURBULENCE_KEPT.get(key);
  if (plane) {
    TURBULENCE_KEPT.delete(key);
  } else {
    plane = turbulence(W, H, p, c, span);
    turbulenceKeptBytes += bytes;
    for (const [k, v] of TURBULENCE_KEPT) {
      if (turbulenceKeptBytes <= TURBULENCE_KEPT_BYTES) break;
      TURBULENCE_KEPT.delete(k);
      turbulenceKeptBytes -= v.length * 4;
    }
  }
  TURBULENCE_KEPT.set(key, plane);
  return plane.slice();
}

/** A lattice's gradients in one array: channel `ch`'s for `b` at
 *  `(ch * GRADIENTS + b) * 2`. */
const GRADIENTS = BSize + BSize + 2;

function flatLattice(seed: number): { sel: Int32Array; grad: Float64Array } {
  let kept = LATTICES.get(seed);
  if (!kept) {
    if (LATTICES.size > 64) LATTICES.clear();
    const lat = initLattice(seed);
    const grad = new Float64Array(4 * GRADIENTS * 2);
    for (let ch = 0; ch < 4; ch += 1) {
      for (let b = 0; b < GRADIENTS; b += 1) {
        grad[(ch * GRADIENTS + b) * 2] = lat.gradient[ch][b][0];
        grad[(ch * GRADIENTS + b) * 2 + 1] = lat.gradient[ch][b][1];
      }
    }
    kept = { sel: lat.latticeSelector, grad };
    LATTICES.set(seed, kept);
  }
  return kept;
}

/**
 * Filter Effects 1, 9.21's reference code, worked out a pixel at a time for
 * its four channels at once: where each octave falls on the lattice and how
 * far along it is are the same for every channel, and only the gradients
 * differ, so the lookups and the curves are made once and not four times.
 * Every sum is made in the reference code's order, so the plane is the same
 * to the bit (`test/html/filter.test.ts` holds it to that code). Only its
 * subregion is worked out (`span`): the rest is nothing.
 */
export function turbulence(
  W: number,
  H: number,
  p: Record<string, unknown>,
  c: CompiledFilter,
  span: Span | null = null,
): Float32Array {
  const out = new Float32Array(W * H * 4);
  const { sel, grad } = flatLattice(Math.round(p.seed as number));
  const octaves = Math.floor(p.octaves as number);
  const fractal = p.fractal as boolean;
  const bx = p.bx as number;
  const by = p.by as number;
  const inv = invert(c.matrix);
  if (!inv) return out;
  const [m0, m1, m2, m3, m4, m5] = inv;
  const region = c.region;
  const G1 = GRADIENTS * 2;
  const G2 = G1 * 2;
  const G3 = G1 * 3;
  const ys = span ? span.y0 : 0;
  const ye = span ? span.y1 : H;
  const xs = span ? span.x0 : 0;
  const xe = span ? span.x1 : W;
  for (let y = ys; y < ye; y += 1) {
    const py = region.y + y + 0.5;
    for (let x = xs; x < xe; x += 1) {
      const px = region.x + x + 0.5;
      const ux = m0 * px + m2 * py + m4;
      const uy = m1 * px + m3 * py + m5;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      let fx = bx;
      let fy = by;
      let ratio = 1;
      for (let o = 0; o < octaves; o += 1) {
        let t = ux * fx + PerlinN;
        let w = Math.trunc(t);
        const bx0 = w & BM;
        const bx1 = (bx0 + 1) & BM;
        const rx0 = t - w;
        const rx1 = rx0 - 1;
        t = uy * fy + PerlinN;
        w = Math.trunc(t);
        const by0 = w & BM;
        const by1 = (by0 + 1) & BM;
        const ry0 = t - w;
        const ry1 = ry0 - 1;
        const i = sel[bx0];
        const j = sel[bx1];
        const q00 = sel[i + by0] * 2;
        const q10 = sel[j + by0] * 2;
        const q01 = sel[i + by1] * 2;
        const q11 = sel[j + by1] * 2;
        const sx = rx0 * rx0 * (3 - 2 * rx0);
        const sy = ry0 * ry0 * (3 - 2 * ry0);
        let u = rx0 * grad[q00] + ry0 * grad[q00 + 1];
        let v = rx1 * grad[q10] + ry0 * grad[q10 + 1];
        let a = u + sx * (v - u);
        u = rx0 * grad[q01] + ry1 * grad[q01 + 1];
        v = rx1 * grad[q11] + ry1 * grad[q11 + 1];
        let b = u + sx * (v - u);
        let n = a + sy * (b - a);
        s0 += (fractal ? n : Math.abs(n)) / ratio;
        u = rx0 * grad[G1 + q00] + ry0 * grad[G1 + q00 + 1];
        v = rx1 * grad[G1 + q10] + ry0 * grad[G1 + q10 + 1];
        a = u + sx * (v - u);
        u = rx0 * grad[G1 + q01] + ry1 * grad[G1 + q01 + 1];
        v = rx1 * grad[G1 + q11] + ry1 * grad[G1 + q11 + 1];
        b = u + sx * (v - u);
        n = a + sy * (b - a);
        s1 += (fractal ? n : Math.abs(n)) / ratio;
        u = rx0 * grad[G2 + q00] + ry0 * grad[G2 + q00 + 1];
        v = rx1 * grad[G2 + q10] + ry0 * grad[G2 + q10 + 1];
        a = u + sx * (v - u);
        u = rx0 * grad[G2 + q01] + ry1 * grad[G2 + q01 + 1];
        v = rx1 * grad[G2 + q11] + ry1 * grad[G2 + q11 + 1];
        b = u + sx * (v - u);
        n = a + sy * (b - a);
        s2 += (fractal ? n : Math.abs(n)) / ratio;
        u = rx0 * grad[G3 + q00] + ry0 * grad[G3 + q00 + 1];
        v = rx1 * grad[G3 + q10] + ry0 * grad[G3 + q10 + 1];
        a = u + sx * (v - u);
        u = rx0 * grad[G3 + q01] + ry1 * grad[G3 + q01 + 1];
        v = rx1 * grad[G3 + q11] + ry1 * grad[G3 + q11 + 1];
        b = u + sx * (v - u);
        n = a + sy * (b - a);
        s3 += (fractal ? n : Math.abs(n)) / ratio;
        fx *= 2;
        fy *= 2;
        ratio *= 2;
      }
      const k = (y * W + x) * 4;
      out[k] = clamp(fractal ? (s0 + 1) / 2 : s0);
      out[k + 1] = clamp(fractal ? (s1 + 1) / 2 : s1);
      out[k + 2] = clamp(fractal ? (s2 + 1) / 2 : s2);
      out[k + 3] = clamp(fractal ? (s3 + 1) / 2 : s3);
      // what it makes is straight colour; a plane is premultiplied
      const al = out[k + 3];
      out[k] *= al;
      out[k + 1] *= al;
      out[k + 2] *= al;
    }
  }
  return out;
}

/** `compiled` moved by (`dx`, `dy`) device pixels: what it is for pixels
 *  whose corner is not the device's. */
export function shiftedFilter(
  compiled: CompiledFilter,
  dx: number,
  dy: number,
): CompiledFilter {
  const move = (r: DeviceRect): DeviceRect => ({
    ...r,
    x: r.x + dx,
    y: r.y + dy,
  });
  const m = compiled.matrix;
  return {
    ...compiled,
    region: move(compiled.region),
    primitives: compiled.primitives.map((p) => ({
      ...p,
      sub: move(p.sub),
      ...(p.whole && { whole: move(p.whole) }),
    })),
    matrix: [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy],
  };
}

// ---------------------------------------------------------------------------
// Handing a graph to a context that runs it

/** A primitive of a graph handed to a context (`FilterGraph`). */
export interface FilterGraphNode {
  /** Its element name, in lower case. */
  kind: string;
  /** A result's index among the primitives before it, or a source. */
  inputs: (number | 'SourceGraphic' | 'SourceAlpha')[];
  /** Its subregion, `[x, y, width, height]` in region pixels. */
  sub: [number, number, number, number];
  space: Space;
  /** Its numbers: colours premultiplied sRGB 0 to 1, lengths in region
   *  pixels (`docs/prd-svg-filters-gpu.md`, @windowkit/appkit's README). */
  params: Record<string, unknown>;
}

/**
 * A filter as data, for a context that runs it on the GPU and draws what
 * it makes (`drawFilterGraph`, `docs/prd-svg-filters-gpu.md`): the region's
 * size, user units to region pixels, and the primitives with no DOM in
 * them.
 */
export interface FilterGraph {
  width: number;
  height: number;
  matrix: [number, number, number, number, number, number];
  primitives: FilterGraphNode[];
  /** `'float'` asks for 32-bit planes where half floats would lose a
   *  colour `runFilter` keeps. */
  precision?: 'half' | 'float';
}

/** Whether a graph's primitives come out the same under these numbers as
 *  `runFilter` makes of them: every kind but `feImage`, whose pictures the
 *  graph would have to be handed beside the source. */
const GRAPH_KINDS = new Set(
  Object.keys(PRIMITIVES).filter((k) => k !== 'feimage'),
);

/**
 * `compiled` as a `FilterGraph`, worked out as `runFilter` works it:
 * lengths in region pixels as `run` scales them, colours premultiplied,
 * and a displacement whose map is made from what no page may read moving
 * nothing (9.13, `scale: 0`), which the context cannot tell. Null where it
 * holds what no graph says — an `feImage`, an input that is no result nor
 * source — so the caller runs it itself.
 */
export function filterGraphOf(compiled: CompiledFilter): FilterGraph | null {
  const { region, ux, uy } = compiled;
  const m = compiled.matrix;
  const matrix: FilterGraph['matrix'] = [
    m[0],
    m[1],
    m[2],
    m[3],
    m[4] - region.x,
    m[5] - region.y,
  ];
  const premultiplied = (rgba: number[]): number[] => [
    rgba[0] * rgba[3],
    rgba[1] * rgba[3],
    rgba[2] * rgba[3],
    rgba[3],
  ];
  const zScale = (compiled.sx + compiled.sy) / 2;
  // whether each result is made from what no page may read, as `run`
  // works it out: the source is, and what is made from it
  const tainted: boolean[] = [];
  const taintOf = (ref: string | number | null): boolean =>
    typeof ref === 'number' ? tainted[ref] : true;
  let lit = false;
  const primitives: FilterGraphNode[] = [];
  for (const prim of compiled.primitives) {
    if (!GRAPH_KINDS.has(prim.kind)) return null;
    const inputs: FilterGraphNode['inputs'] = [];
    for (const ref of prim.inputs) {
      if (
        typeof ref === 'number' ||
        ref === 'SourceGraphic' ||
        ref === 'SourceAlpha'
      ) {
        inputs.push(ref);
      } else return null;
    }
    const p = prim.params;
    if (p.invalid) return null;
    let params: Record<string, unknown>;
    switch (prim.kind) {
      case 'feflood':
        params = { rgba: premultiplied(p.rgba as number[]) };
        break;
      case 'feoffset':
        params = {
          dx: offsetOf(compiled, p.dx as number, p.dy as number)[0],
          dy: offsetOf(compiled, p.dx as number, p.dy as number)[1],
        };
        break;
      case 'fegaussianblur':
        params = { sdx: (p.sdx as number) * ux, sdy: (p.sdy as number) * uy };
        break;
      case 'fedropshadow':
        params = {
          rgba: premultiplied(p.rgba as number[]),
          dx: offsetOf(compiled, p.dx as number, p.dy as number)[0],
          dy: offsetOf(compiled, p.dx as number, p.dy as number)[1],
          sdx: (p.sdx as number) * ux,
          sdy: (p.sdy as number) * uy,
        };
        break;
      case 'fecolormatrix':
        params = { matrix: p.matrix };
        break;
      case 'fecomponenttransfer':
        params = { funcs: p.funcSpecs };
        break;
      case 'fecomposite':
        params = { op: p.op, k: p.k };
        break;
      case 'feblend':
        params = { mode: p.mode };
        break;
      case 'femorphology':
        params = {
          op: p.op,
          rx: (p.rx as number) * ux,
          ry: (p.ry as number) * uy,
        };
        break;
      case 'fedisplacementmap': {
        // a map made from what no page may read moves nothing
        const still = taintOf(prim.inputs[1]) || !(p.scale as number);
        params = {
          scaleX: still ? 0 : (p.scale as number) * ux,
          scaleY: still ? 0 : (p.scale as number) * uy,
          xc: p.xc,
          yc: p.yc,
        };
        break;
      }
      case 'feconvolvematrix':
        params = {
          ox: p.ox,
          oy: p.oy,
          kernel: p.kernel,
          divisor: p.divisor,
          bias: p.bias,
          tx: p.tx,
          ty: p.ty,
          edge: p.edge,
          preserveAlpha: p.preserveAlpha,
        };
        break;
      case 'fediffuselighting':
      case 'fespecularlighting': {
        lit = true;
        const light = p.light as Light;
        const [x, y] = apply(matrix, light.x, light.y);
        const [px, py] = apply(matrix, light.px, light.py);
        params = {
          rgba: premultiplied(p.rgba as number[]),
          surfaceScale: p.surfaceScale,
          kd: p.kd,
          ks: p.ks,
          exp: p.exp,
          light: {
            kind: light.kind,
            azimuth: light.azimuth,
            elevation: light.elevation,
            x,
            y,
            z: light.z * zScale,
            px,
            py,
            pz: light.pz * zScale,
            exponent: light.exponent,
            ...(light.cone === null ? {} : { cone: light.cone }),
          },
        };
        break;
      }
      case 'feturbulence':
        params = {
          bx: p.bx,
          by: p.by,
          octaves: p.octaves,
          fractal: p.fractal,
          seed: p.seed,
        };
        break;
      default:
        // femerge, fetile: nothing but their inputs
        params = {};
    }
    tainted.push(
      prim.kind === 'fedisplacementmap'
        ? taintOf(prim.inputs[0]) || prim.taintsItself
        : prim.taintsItself || prim.inputs.some(taintOf),
    );
    primitives.push({
      kind: prim.kind,
      inputs,
      sub: [
        prim.sub.x - region.x,
        prim.sub.y - region.y,
        prim.sub.width,
        prim.sub.height,
      ],
      space: prim.space,
      params,
    });
  }
  return {
    width: region.width,
    height: region.height,
    matrix,
    primitives,
    // half floats lose the colour of a pixel all but transparent that a
    // later primitive makes opaque, which lighting makes (appkit#143)
    ...(lit ? { precision: 'float' as const } : {}),
  };
}

/**
 * An image an `feImage` names, drawn into its subregion as its
 * `preserveAspectRatio` places it (Filter Effects 1, 9.15; SVG 2, 8.6): a
 * plane the filter region's size, straight RGBA, transparent outside the
 * subregion and outside the image. Sampled at each pixel's centre between
 * the four pixels nearest it.
 */
export function feImagePixels(
  prim: CompiledPrimitive,
  region: DeviceRect,
  image: StraightPixels,
): StraightPixels {
  const W = region.width;
  const H = region.height;
  const data = new Uint8ClampedArray(W * H * 4);
  const out = { width: W, height: H, data };
  const iw = image.width;
  const ih = image.height;
  // fitted into the subregion it is given, which the region may cut
  const sub = prim.whole ?? prim.sub;
  if (!(iw > 0 && ih > 0 && sub.width > 0 && sub.height > 0)) return out;
  // where the image's corner and its scale along each axis put it
  const words = String(prim.params.fit ?? 'xMidYMid meet')
    .trim()
    .split(/\s+/)
    .filter((w) => w !== 'defer');
  const align = words[0] ?? 'xMidYMid';
  let sx = sub.width / iw;
  let sy = sub.height / ih;
  let ox = sub.x;
  let oy = sub.y;
  if (align !== 'none') {
    const s = words[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = sy = s;
    const spareX = sub.width - iw * s;
    const spareY = sub.height - ih * s;
    ox += align.includes('xMid')
      ? spareX / 2
      : align.includes('xMax')
        ? spareX
        : 0;
    oy += align.includes('YMid')
      ? spareY / 2
      : align.includes('YMax')
        ? spareY
        : 0;
  }
  const from = image.data;
  const x0 = Math.max(sub.x, region.x);
  const x1 = Math.min(sub.x + sub.width, region.x + W);
  const y0 = Math.max(sub.y, region.y);
  const y1 = Math.min(sub.y + sub.height, region.y + H);
  for (let y = y0; y < y1; y += 1) {
    const v = (y + 0.5 - oy) / sy;
    if (v < 0 || v >= ih) continue;
    const fy = Math.max(0, Math.min(ih - 1, v - 0.5));
    const ya = Math.floor(fy);
    const yb = Math.min(ih - 1, ya + 1);
    const ty = fy - ya;
    for (let x = x0; x < x1; x += 1) {
      const u = (x + 0.5 - ox) / sx;
      if (u < 0 || u >= iw) continue;
      const fx = Math.max(0, Math.min(iw - 1, u - 0.5));
      const xa = Math.floor(fx);
      const xb = Math.min(iw - 1, xa + 1);
      const tx = fx - xa;
      // the four pixels' weights, and their colours premultiplied between
      // them, as an image is resampled
      const ia = (ya * iw + xa) * 4;
      const ib = (ya * iw + xb) * 4;
      const ic = (yb * iw + xa) * 4;
      const id = (yb * iw + xb) * 4;
      const wa = (1 - tx) * (1 - ty) * from[ia + 3];
      const wb = tx * (1 - ty) * from[ib + 3];
      const wc = (1 - tx) * ty * from[ic + 3];
      const wd = tx * ty * from[id + 3];
      const a = wa + wb + wc + wd;
      const o = ((y - region.y) * W + (x - region.x)) * 4;
      data[o + 3] = Math.round(a);
      if (a <= 0) continue;
      for (let ch = 0; ch < 3; ch += 1) {
        data[o + ch] = Math.round(
          (from[ia + ch] * wa +
            from[ib + ch] * wb +
            from[ic + ch] * wc +
            from[id + ch] * wd) /
            a,
        );
      }
    }
  }
  return out;
}
