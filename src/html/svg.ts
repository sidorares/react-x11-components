// SVG, drawn.
//
// An inline `<svg>` and an SVG image are drawn by ntk's `SvgView`, over the
// same 2d context as the rest of the document — the drawing core's own
// `<svg>` element uses. It is reached through `react-x11/ntk`, which
// re-exports ntk whole: `SvgView` is a runtime export the subpath's
// declarations do not name, so it is read off the namespace and probed, the
// way `resources.ts` reaches `decodeImage`. Without it an SVG is a box of its
// size with nothing drawn in it, which is what it was before.
//
// What is here is the part CSS and SVG own between them: an SVG's intrinsic
// width, height and ratio, which size its box (CSS 2.1 10.3.2, SVG 2's
// intrinsic sizing), and its viewport — the `viewBox` scaled into the box
// as `preserveAspectRatio` says, and clipped to it.
import { parseDocument } from 'htmlparser2';
import { Element, Text, cloneNode } from 'domhandler';
import { textContent } from 'domutils';
import {
  ANIMATED,
  VIEW_ZOOMS,
  animatedGeneration,
  pathLines,
  totalLength,
} from './scripts/svg-geometry.js';
import type { PlacedChar } from './scripts/svg-geometry.js';
import { SmilImage, holdsAnimations } from './svg-smil.js';
import { corsKeyed, resolveUrl } from './url.js';
import type { AnyNode, ChildNode, ParentNode } from 'domhandler';
import * as ntk from 'react-x11/ntk';
import {
  SVG_NS,
  isSvgRoot,
  mutationGeneration,
  treeGeneration,
  rawTextOf,
  shadowRootOf,
  untoldGeneration,
  drawableCanvasOf,
} from './dom.js';
import type { HtmlChange } from './dom.js';
import { Cascade, drawingVars } from './css/cascade.js';
import { parseMediaQuery, parseStylesheet } from './css/parse.js';
import type { Stylesheet } from './css/parse.js';
import {
  SELECTION_SHADOW,
  CLIP_PATH,
  FONT_SIZES,
  GEOMETRY_OF,
  isUse,
  paintOrderOf,
  quotedFamilies,
  urlDocuments,
  urlIds,
  decodedId,
  useHref,
} from './css/shapes.js';
import type { DrawingUnits, ShapeStyle, ShapeStyles } from './css/shapes.js';
import { MASK_LAYERS } from './css/shape-masks.js';
import type {
  Rect4,
  ShapeMask,
  ShapeMaskImage,
  ShapeMaskStack,
} from './css/shape-masks.js';
import { SVG_INHERITED, drawnShadows, parseBoxShadow } from './css/style.js';
import type { BoxShadow, ComputedStyle, RootLook } from './css/style.js';
import type { FontFamilies } from './fonts.js';
import type { FilterFunction } from './css/filter.js';
import { parseFilter } from './css/filter.js';
import { parseMath } from './css/calc.js';
import { LIGHT_DARK, fadeColor, lightDark, rgbaOf } from './css/color.js';
import {
  AUTO,
  inkColor,
  isTransparent,
  parseAlpha,
  parseColor,
  parseLength,
  resolve,
} from './css/values.js';
import type { UnitContext } from './css/values.js';
import { mapRect, multiply } from './css/transform.js';
import { svgTransformMatrix } from './css/shape-animations.js';
import { withLinked } from './css/environment.js';
import { drawImageSized } from './draw-image.js';
import { pathDataPrefix } from './path-data.js';
import {
  holdsNonScaling,
  leastScale,
  nonScalingStroke,
} from './svg-strokes.js';
import type { Matrix } from './css/transform.js';

export { isSvgRoot, quotedFamilies };

/** What an image says about its own size, in CSS pixels: a width and a
 *  height — a raster image always has both, an SVG those that are absolute
 *  lengths — and its ratio, width over height, or 0 where it has none. */
export interface IntrinsicSize {
  width: number | null;
  height: number | null;
  ratio: number;
}

function svgAttr(el: Element, name: string): string | undefined {
  // an XML parse keeps SVG's camelCase, an HTML one lowercases it
  return el.attribs[name] ?? el.attribs[name.toLowerCase()];
}

/** CSS pixels per unit, for the absolute units. */
const ABSOLUTE: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
};

const LENGTH = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i;

/** An SVG `width` or `height` in CSS pixels, where it is an absolute length.
 *  A percentage, `auto` and anything unparseable are no length at all, and
 *  a negative one is an error, which is the same. */
function absoluteLength(
  value: string | undefined,
  fontSize: number | null,
): number | null {
  if (value === undefined) return null;
  const m = LENGTH.exec(value);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  let px: number;
  if (unit in ABSOLUTE) px = n * ABSOLUTE[unit];
  else if (fontSize === null) return null;
  else if (unit === 'em') px = n * fontSize;
  else if (unit === 'ex') px = (n * fontSize) / 2;
  else return null;
  return px >= 0 ? px : null;
}

function viewBoxParts(el: Element): [number, number, number, number] | null {
  const parts = (svgAttr(el, 'viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
  return [parts[0], parts[1], parts[2], parts[3]];
}

function viewBoxOf(el: Element): [number, number, number, number] | null {
  const parts = viewBoxParts(el);
  // a zero or negative extent: as though there were none (see `drawsNothing`)
  return parts && parts[2] > 0 && parts[3] > 0 ? parts : null;
}

/** Whether a `viewBox` with a zero width or height disables the drawing,
 *  as SVG has it: a negative one is an error and as though there were no
 *  `viewBox`, but a zero one is a drawing of nothing. */
function drawsNothing(el: Element): boolean {
  const parts = viewBoxParts(el);
  return (
    parts !== null &&
    parts[2] >= 0 &&
    parts[3] >= 0 &&
    (parts[2] === 0 || parts[3] === 0)
  );
}

/**
 * An SVG root's intrinsic size and ratio (SVG 2, "Intrinsic sizing
 * properties of the viewport of SVG images"): its `width` and `height` where
 * they are absolute, and a ratio from those two, or else from its `viewBox`.
 * `fontSize` is what an `em` in them is, in CSS pixels, and null for a
 * drawing in a document, whose lengths in its font are presentation hints
 * and no natural size (csswg-drafts#14117; WPT's svg-intrinsic-size-012).
 */
export function svgIntrinsics(
  el: Element,
  fontSize: number | null = 16,
): IntrinsicSize {
  const width = absoluteLength(svgAttr(el, 'width'), fontSize);
  let height = absoluteLength(svgAttr(el, 'height'), fontSize);
  let ratio = 0;
  if (width !== null && height !== null && width > 0 && height > 0) {
    ratio = width / height;
  } else {
    const box = viewBoxOf(el);
    if (box) ratio = box[2] / box[3];
  }
  // A height of 0 beside a width, whose ratio the `viewBox` gives where
  // the two give none, is no natural height: the height is the width's
  // through the ratio, as Chromium, Gecko and WebKit size a drawing
  // `width="100" height="0" viewBox="0 0 1 1"`, inline or as an image (WPT's
  // svg-intrinsic-size-007 and -zero-img-and-object). A width of 0 stays
  // one, and so does a height of 0 with no `viewBox`, in all three.
  if (height === 0 && width !== null && width > 0 && ratio > 0) height = null;
  return { width: laidOut(width), height: laidOut(height), ratio };
}

/** What a root's `width` or `height` that is a percentage comes to in a
 *  rectangle `of` long that way; null for any other, and for one below 0,
 *  which is none. */
function percentageSize(
  root: Element,
  name: 'width' | 'height',
  of: number,
): number | null {
  const m = /^\s*\+?(\d*\.?\d+(?:e[-+]?\d+)?)%\s*$/i.exec(
    svgAttr(root, name) ?? '',
  );
  return m ? (of * Number(m[1])) / 100 : null;
}

/** A size as an engine lays one out, to a sixty-fourth of a pixel: an image
 *  99.99999 wide is 100 of them (WPT's
 *  image-embedding-svg-with-near-integral-width). */
const laidOut = (size: number | null): number | null =>
  size === null ? null : Math.round(size * 64) / 64;

/**
 * An image's natural size at a pixel density: its pixels over the density,
 * so that a `2x` source is half its pixels across (CSS Images 4, 2.4; HTML's
 * "normalize the source densities"), and a drawing's own size the same. Its
 * ratio is its ratio at any density; a density of 0 leaves it as it is.
 */
export function atDensity(size: IntrinsicSize, density: number): IntrinsicSize {
  if (density === 1 || !(density > 0)) return size;
  return {
    width: size.width === null ? null : size.width / density,
    height: size.height === null ? null : size.height / density,
    ratio: size.ratio,
  };
}

/**
 * An image's size, in device pixels, where nothing sets it: CSS Images 3's
 * default sizing algorithm (5.3.3), against a default object size of
 * `width` by `height` device pixels — a background's positioning area, a
 * list marker's square. Its own size where it has one; the dimension it
 * lacks from its ratio, or else from the default; and one with a ratio
 * alone as large as fits in the default. An SVG may be any of these, and a
 * raster image is the first. `scale` is device pixels per CSS pixel, which
 * the image's own size is in.
 */
export function concreteSize(
  size: IntrinsicSize,
  width: number,
  height: number,
  scale: number,
): [number, number] {
  const { ratio } = size;
  const w = size.width === null ? null : size.width * scale;
  const h = size.height === null ? null : size.height * scale;
  if (w !== null && h !== null) return [w, h];
  if (w !== null) return [w, ratio > 0 ? w / ratio : height];
  if (h !== null) return [ratio > 0 ? h * ratio : width, h];
  if (ratio > 0) {
    return width / height > ratio
      ? [height * ratio, height]
      : [width, width / ratio];
  }
  return [width, height];
}

/** What makes an offscreen surface for a masked element in a drawing, or
 *  null where there is none (`PaintOptions.surface`). */
export type SurfaceMaker = (width: number, height: number) => unknown;

/** The font an inline drawing's text inherits from the box it is drawn
 *  in, the size in CSS pixels: what `SvgView` reads as `opts.font`. */
export interface DrawingFont {
  family: string;
  size: number;
  weight: number;
  style: string;
}

/** The slice of ntk's `SvgView` this draws with. */
interface SvgViewLike {
  naturalWidth: number;
  naturalHeight: number;
  setSvgDom(element: Element): unknown;
  draw(
    ctx: unknown,
    x: number,
    y: number,
    w: number,
    h: number,
    opts?: ViewOptions,
  ): void;
}

/**
 * What SMIL sets on `el` now (`ANIMATED`), written into its copy's
 * `attribs`: an attribute as the value, over the attribute and over a
 * property its `style` sets, which an animation is over (SVG Animations 2,
 * 3.3), and `<animateMotion>`'s matrix before its `transform`, which is
 * where the motion goes (SVG Animations 2, 3.6.2).
 */
function animatedAttribs(attribs: Record<string, string>, el: Element): void {
  const set = ANIMATED.get(el);
  if (!set) return;
  for (const [name, value] of set) {
    if (name === MOTION) {
      const own = attribs.transform?.trim();
      attribs.transform = own ? `${value} ${own}` : value;
      continue;
    }
    attribs[name] = value;
    const style = attribs.style;
    if (style && new RegExp(`(?:^|;)\\s*${name}\\s*:`, 'i').test(style)) {
      attribs.style = `${style};${name}:${value}`;
    }
  }
}

/** `<animateMotion>`'s matrix, by the name `ANIMATED` keeps it under. */
const MOTION = '\u0000motion';

/** The properties of a filter primitive a rule may give it, which the
 *  filter is compiled from (`compileFilter`). */
const PRIMITIVE_PROPERTIES = [
  'flood-color',
  'flood-opacity',
  'lighting-color',
] as const;

/** Each `<filter>` written with what the rules gave its primitives, by
 *  what they were given. */
const STYLED_FILTERS = new WeakMap<
  Element,
  { styles: ReadonlyMap<Element, ShapeStyle>; made: Element }
>();

/**
 * A `<filter>` as the drawing's rules leave it: where they give a primitive
 * a `flood-color`, a `flood-opacity` or a `lighting-color`, a copy of it
 * with each primitive's `style` saying so after its own, which a rule
 * loses to and a presentation attribute is under. `.shadow { flood-opacity:
 * 0.07 }` on an `feDropShadow` is how a drawing's sheet tones its shadow
 * down, and read from the attributes alone it was an opaque black one.
 */
function styledFilter(
  filter: Element,
  styles: ReadonlyMap<Element, ShapeStyle> | null,
): Element {
  if (!styles) return filter;
  const kept = STYLED_FILTERS.get(filter);
  if (kept?.styles === styles) return kept.made;
  let any = false;
  const children = filter.children.map((child) => {
    if (child.type !== 'tag') return child;
    const own = styles.get(child as Element);
    let more = '';
    for (const name of PRIMITIVE_PROPERTIES) {
      const v = own?.[name];
      if (v !== undefined) more += `;${name}:${v}`;
    }
    if (!more) return child;
    any = true;
    const el = child as Element;
    const style = el.attribs.style;
    return new Element(
      el.name,
      { ...el.attribs, style: style ? `${style}${more}` : more.slice(1) },
      el.children,
    );
  });
  if (!any) return filter;
  const made = new Element(filter.name, filter.attribs, children);
  // what is read up from a primitive made here, the filter's own
  // attributes and what it inherits, is read as from the filter; the
  // primitives kept are the original's still, whose filter reads alike
  for (const child of children) {
    if (!filter.children.includes(child)) child.parent = made;
  }
  made.parent = filter.parent;
  STYLED_FILTERS.set(filter, { styles, made });
  return made;
}

/** What `SvgView.draw` is handed besides the rectangle (`SvgDrawing.draw`). */
interface ViewOptions {
  color?: string;
  surface?: SurfaceMaker;
  font?: DrawingFont;
  /** What draws what a `<foreignObject>` holds (`ForeignPainter`), which
   *  an `SvgView` from before sidorares/ntk#549 does not call. */
  foreignObject?: (element: Element, ctx: ClipContext, box: ForeignBox) => void;
}

type SvgViewConstructor = new (window: null) => SvgViewLike;

/** Where a `<foreignObject>` is in the user space it is drawn in, in user
 *  units: its `x`, `y`, `width` and `height`. */
export interface ForeignRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What `SvgView` hands `opts.foreignObject` of an object: its rectangle
 *  in its user space, and what the opacities down to it come to. */
export interface ForeignBox extends ForeignRect {
  opacity: number;
}

/**
 * What paints the HTML a `<foreignObject>` holds, where the drawing reaches
 * it in its paint order (`SvgView`'s `opts.foreignObject`, sidorares/ntk#549):
 * `el` is the document's element, `ctx` the context the drawing draws it
 * on — its matrix the object's user space, clipped to whatever clips the
 * object in the drawing, and lent as the drawing's is (`lend`) — and `box`
 * where the object is in that user space, with its opacity. `apart` where
 * `ctx` is a surface of the drawing's own, which it masks or clips what is
 * in it through: its pixels are no window's, whose damage says nothing of
 * them.
 */
export type ForeignPainter = (
  el: Element,
  ctx: ClipContext,
  box: ForeignBox,
  apart: boolean,
) => void;

function svgViewClass(): SvgViewConstructor | null {
  const ctor = (ntk as unknown as Record<string, unknown>).SvgView;
  return typeof ctor === 'function' ? (ctor as SvgViewConstructor) : null;
}

/** The copies `copyTree` made of the document's `<foreignObject>`s, by the
 *  copy: what `SvgView` hands over is the copy, and what paints it is
 *  found by the element. */
const FOREIGN_COPIES = new WeakMap<Element, Element>();

/**
 * An element of a drawing a `filter="url(#…)"` names a `<filter>` for: what
 * `SvgView` draws nothing of, since it runs no filter. The copy stands an
 * object in its place (`FILTER_JOBS`), in a group that carries what comes
 * after the filter — the element's transform, its clip, its mask and its
 * opacity (CSS Masking 1, 1.1) — and the document draws the filtered pixels
 * into it when `SvgView` hands it over (`FilterPainter`). The source is the
 * element alone, drawn from `solo`: a tree of the copy's ids, undrawn in a
 * `<defs>`, and the element in groups that hand on what it inherits.
 */
/** Whether a basic shape, a path or an image is of no geometry, which
 *  disables its rendering (SVG 2, 9.1–9.7, 10.4): a filter it names draws
 *  nothing either (css/filter-effects/svg-empty-element-with-filter-001). */
function rendersNothing(
  name: string,
  attribs: Record<string, string>,
): boolean {
  const zero = (key: string, absent = true): boolean => {
    const v = attribs[key];
    if (v === undefined) return absent;
    const n = parseFloat(v);
    return !(n > 0);
  };
  // geometry a `style` gives it is read elsewhere: no claim about it here
  if (/\b(?:width|height|r|rx|ry|d|points)\s*:/.test(attribs.style ?? '')) {
    return false;
  }
  switch (name) {
    case 'rect':
      return zero('width') || zero('height');
    case 'image':
      // an absent size, or `auto`, is the image's own
      return (
        (!autoLength(attribs.width) && zero('width')) ||
        (!autoLength(attribs.height) && zero('height'))
      );
    case 'circle':
      return zero('r');
    case 'ellipse':
      return (
        (zero('rx', false) && zero('ry', false)) ||
        (attribs.rx !== undefined && zero('rx')) ||
        (attribs.ry !== undefined && zero('ry'))
      );
    case 'path': {
      const d = (attribs.d ?? '').trim();
      return d === '' || d === 'none';
    }
    case 'polygon':
    case 'polyline':
      return !(attribs.points ?? '').trim();
    default:
      return false;
  }
}

export interface DrawingFilter {
  /** The element, as the document has it. */
  element: Element;
  /** Its `filter` list, its lengths in user units. */
  list: FilterFunction[];
  /** The `<filter>` each `url()` in it names, by the url. */
  filters: Map<string, Element>;
  /** What draws the element alone, made at the end of the copy. */
  solo: Element | null;
  /** The view `solo` is drawn by, made the first time it is. */
  view?: SvgViewLike;
  /** The viewport a percentage is of, in user units. */
  viewport: [number, number];
  /** The ids its `feImage`s name in the drawing, each drawn alone from a
   *  tree of its own (`images`), in the order of `imageIds`. */
  imageIds: string[];
  images: Map<string, Element>;
  imageViews?: Map<string, SvgViewLike>;
  /** What an `feImage` of a `data:image/svg+xml` URL shows, by the URL,
   *  with the `feImage`'s `preserveAspectRatio` its root's: drawn into its
   *  subregion, and read with the source as an element's is. */
  dataImages: Map<string, SvgDrawing | null>;
  /** Its `mix-blend-mode` where it is not `normal`: what it is drawn alone
   *  and filtered as is drawn over what is under it with the mode
   *  (CSS Compositing 1, 3.3). */
  blend: string | null;
  /** Whether it is a group that keeps what blends in it to itself, which
   *  is drawn alone, on nothing, and over what is under it as it comes. */
  isolate: boolean;
  /** Whether it is in a `<mask>` that masks by luminance, where `SvgView`
   *  draws each mark as the luminance it makes, erasing what is under it by
   *  its alpha first: what the filter made is drawn the same way. */
  luminance: boolean;
  /** Which of a text's shadows it is, where it is one: each is drawn from a
   *  read of its own. */
  shadow?: number;
}

/** The drawing a `data:image/svg+xml` URL holds, its root fitted by
 *  `fit`; null for one that does not read. */
export function dataDrawing(
  url: string,
  fit: string | undefined,
): SvgDrawing | null {
  const m = /^data:image\/svg\+xml([^,]*),(.*)$/is.exec(url);
  if (!m) return null;
  let text = m[2];
  try {
    text = /;base64/i.test(m[1]) ? fromBase64(text) : decodeURIComponent(text);
  } catch {
    // as written
  }
  try {
    const doc = parseDocument(text, { xmlMode: true });
    const root = findRoot(doc.children);
    if (!root) return null;
    if (fit) root.attribs.preserveAspectRatio = fit;
    return new SvgDrawing(root, svgIntrinsics(root), true);
  } catch {
    return null;
  }
}

/** The elements of each `data:image/svg+xml` document a drawing names
 *  into, by their ids, by the document's URL: parsed once, a few kept. */
const DATA_DOCUMENTS = new Map<string, Map<string, Element> | null>();

/**
 * The element a `url()` of a `data:image/svg+xml` document names by its
 * fragment (CSS Masking 1, 5.1; Filter Effects 1, 4: a reference may be
 * into another document, and one written out in the URL needs no fetch).
 * Null where it names nothing, or the URL is no such document.
 */
export function dataElement(url: string): Element | null {
  const hash = url.lastIndexOf('#');
  if (hash < 0) return null;
  const doc = url.slice(0, hash);
  let ids = DATA_DOCUMENTS.get(doc);
  if (ids === undefined) {
    ids = null;
    const m = /^data:image\/svg\+xml([^,]*),(.*)$/is.exec(doc);
    if (m) {
      let text = m[2];
      try {
        text = /;base64/i.test(m[1])
          ? fromBase64(text)
          : decodeURIComponent(text);
      } catch {
        // as written
      }
      try {
        const root = findRoot(parseDocument(text, { xmlMode: true }).children);
        if (root) ids = idsUnder(root);
      } catch {
        ids = null;
      }
    }
    if (DATA_DOCUMENTS.size >= 16) DATA_DOCUMENTS.clear();
    DATA_DOCUMENTS.set(doc, ids);
  }
  return ids?.get(url.slice(hash + 1)) ?? null;
}

/** A `url()` of a `data:image/svg+xml` document, its URL in the second
 *  group. */
const DATA_URL_REF = /url\(\s*(['"]?)(data:image\/svg\+xml[^'")]*)\1\s*\)/gi;

/** A `url()` of an element of another document: its URL in the second
 *  group, the id its fragment names in the third (`urlDocuments`). A quoted
 *  one may have a parenthesis in it. */
const EXTERNAL_URL_REF =
  /url\(\s*(['"]?)([^'")\s#](?:[^'")\s#]|(?<=url\(\s*['"][^'"]*)\))*)#([^'")\s]+)\1\s*\)/g;

/** The properties a `url()` of another document's element is read in. */
const EXTERNAL_REFERRING = [
  'fill',
  'stroke',
  'marker-start',
  'marker-mid',
  'marker-end',
  'clip-path',
  'mask',
  'filter',
];

/**
 * The SVG documents a drawing's `<use>` names an element of by a URL of its
 * own — an icon sprite, `<use href="/icons.svg#arrow">` — as the document
 * has them: by the document the drawing is in, then by the URL before the
 * fragment as the `href` writes it, which the document's resource store
 * resolves and asks for as an image (SVG 2, 5.6: a `<use>` may reference
 * an element of another document). An entry is the image the store decoded,
 * whose ids the element is found by. Set as a paint finds the image in
 * (`noteExternalDocument`), which is what tells the drawings it was not.
 */
const EXTERNAL = new WeakMap<
  AnyNode,
  Map<string, { drawing: SvgDrawing; readable: boolean }>
>();
/** Moves as a document comes to hold an external document it did not:
 *  each drawing is read again, as one that `<use>`s it may draw it now. */
let externalGeneration = 0;

/** Whether a `<use>` names an element by a percent-encoded id. */
const encodedHref = (use: Element): boolean =>
  (use.attribs.href ?? use.attribs['xlink:href'] ?? '').includes('%');

/**
 * Where a `<use>` names an element of another document: its `href` as the
 * URL of the document and the id its fragment names, empty where it has no
 * fragment and names the document's root (SVG 2, 5.6; `SvgDrawing.ids`).
 * Null for one into its own document, `#id`, or with an empty fragment.
 */
export function externalHref(use: Element): { url: string; id: string } | null {
  const href = (use.attribs.href ?? use.attribs['xlink:href'] ?? '').trim();
  if (!href || href.startsWith('#')) return null;
  // what a `data:` URL holds is read where it stands (`dataElement`)
  if (/^data:/i.test(href)) return null;
  const hash = href.indexOf('#');
  if (hash < 0) return { url: href, id: '' };
  if (hash <= 0 || hash === href.length - 1) return null;
  return { url: href.slice(0, hash), id: decodedId(href.slice(hash + 1)) };
}

/** A URL written in another document, as the document that has that one at
 *  `base` would write it. */
export function urlFrom(base: string, url: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(base)) {
    const scheme = base.startsWith('//') ? 'https:' : '';
    return resolveUrl(url, scheme + base).slice(scheme.length);
  }
  if (url.startsWith('/')) return url;
  return base.replace(/[?].*$/s, '').replace(/[^/]*$/, '') + url;
}

/**
 * The document a `url()` names, as `root`'s document has it, where it is the
 * document's to read (`ResourceStore.readable`): of its origin by every
 * address it went through, or let through by CORS, as browsers load a paint
 * server, a clip, a mask, a filter or a marker of another document. Null
 * for one that is in and is not, which names nothing for good, and
 * undefined for one not in yet.
 */
function readableDocument(
  root: Element,
  url: string,
): SvgDrawing | null | undefined {
  const kept = EXTERNAL.get(documentOf(root))?.get(url);
  if (!kept) return undefined;
  return kept.readable ? kept.drawing : null;
}

/** The ids of the document at `url`, where `node`'s document has it in and
 *  may read it (`readableDocument`); null where it does not. */
export function externalIds(
  node: Element,
  url: string,
): Map<string, Element> | null {
  return readableDocument(node, url)?.ids() ?? null;
}

/** The documents what the rules give a drawing's elements names an
 *  element of by a `url()` (`urlDocuments`), as they write them: what its
 *  paint asks for beside its own (`SvgDrawing.externalDocuments`). */
export function shapeDocuments(shapes: ShapeStyles | null): string[] {
  if (!shapes?.key.includes('url(')) return [];
  const found = new Set<string>();
  for (const style of shapes.of.values()) {
    urlDocuments(style, (url) => void found.add(url));
  }
  return [...found];
}

/** The images what the rules give a drawing's elements mask by
 *  (`MASK_LAYERS`): asked for as the drawing is painted, whatever its
 *  elements come to draw, as a browser fetches an image a style names. One
 *  whose element draws nothing — a `fill` naming no paint server — was
 *  asked for by nothing. */
export function shapeMaskImages(shapes: ShapeStyles | null): string[] {
  if (!shapes?.key.includes(MASK_LAYERS)) return [];
  const found = new Set<string>();
  for (const style of shapes.of.values()) {
    const value = style.mask;
    if (!value?.startsWith(MASK_LAYERS)) continue;
    try {
      const spec = JSON.parse(value.slice(MASK_LAYERS.length)) as ShapeMask;
      for (const layer of spec.layers) {
        if (layer.image) found.add(layer.image);
      }
    } catch {
      // a mask that does not read masks with nothing to ask for
    }
  }
  return [...found];
}

/** Note that `root`'s document holds `drawing` at `url`, as a `<use>`
 *  writes it, and whether it is the document's to read (`readableDocument`):
 *  true where it is news, which reads every drawing again. */
export function noteExternalDocument(
  root: Element,
  url: string,
  drawing: SvgDrawing,
  readable: boolean,
): boolean {
  const doc = documentOf(root);
  let docs = EXTERNAL.get(doc);
  if (!docs) EXTERNAL.set(doc, (docs = new Map()));
  const kept = docs.get(url);
  if (kept?.drawing === drawing && kept.readable === readable) return false;
  docs.set(url, { drawing, readable });
  externalGeneration += 1;
  return true;
}

/** Base64 as Latin-1 text, which a drawing's ASCII is. */
function fromBase64(b64: string): string {
  const digits =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let bits = 0;
  let n = 0;
  let out = '';
  for (const ch of b64.replace(/[^A-Za-z0-9+/]/g, '')) {
    bits = (bits << 6) | digits.indexOf(ch);
    n += 6;
    if (n >= 8) {
      n -= 8;
      out += String.fromCharCode((bits >> n) & 0xff);
    }
  }
  return out;
}

/** What draws a filtered element of a drawing into its place: handed the
 *  element, the context with the element's user space on it, and what
 *  draws the element unfiltered on a context with a user space on it. */
export type FilterPainter = (
  job: DrawingFilter,
  ctx: ClipContext,
  source: (on: unknown) => void,
  /** What draws the element an `feImage` names, by its id, as `source`. */
  image: (id: string, on: unknown) => void,
) => void;

/**
 * What sets a drawing's text where `SvgView` would set it otherwise: on a
 * path, to a `textLength`, turned a character at a time, down a line, or in
 * the order the bidi algorithm has it (`placedChars`). The copy draws such a
 * `<text>` as a group of its characters (`lettered`).
 */
export interface TextPlacer {
  /** What its answers go by besides the drawing: the faces that are in. */
  readonly key: string;
  /** A `<text>`'s characters, and whether all of it is drawn turned; null
   *  for one `SvgView` sets as they would be, but where it is asked for
   *  `anyway`, to be stroked. `outlines` is whether the context sets glyphs
   *  level whatever its matrix, as ntk's does. */
  place(
    text: Element,
    outlines: boolean,
    anyway?: boolean,
  ): { chars: readonly PlacedChar[]; turned: boolean } | null;
  /** A character of an element's text as the outlines of its glyphs, each a
   *  flat list of points in user units from its origin, down positive; null
   *  where its face hands none over. */
  outline(owner: Element, text: string): readonly ArrayLike<number>[] | null;
}

/** A `writing-mode` whose lines run down, as an element says it. */
const DOWN = /\b(?:vertical|sideways|tb)/;

/** What places an element's text and is none of a group's. */
const PLACING = [
  'x',
  'y',
  'dx',
  'dy',
  'rotate',
  'textLength',
  'textlength',
  'lengthAdjust',
  'lengthadjust',
  'path',
  'href',
  'xlink:href',
];

/**
 * A `<text>` as its characters were placed (`TextPlacer`), a group of runs:
 * each run of them that nothing parts a `<text>` of its own, and one that is
 * turned or stretched under its own matrix, or as its glyphs' outlines on a
 * context that would set them level. Each is in groups that stand for the
 * elements around it, so that it is painted as they say.
 */
function lettered(
  own: Record<string, string>,
  root: Element,
  chars: readonly PlacedChar[],
  /** The copy of each element in it, whose attributes the rules are in. */
  copies: ReadonlyMap<Element, Element>,
  outline: TextPlacer['outline'] | null,
  turned: boolean,
): Element {
  const n = (v: number): string => String(+v.toFixed(4));
  const group = (attribs: Record<string, string>, held: boolean): Element => {
    const kept = { ...attribs };
    for (const name of PLACING) delete kept[name];
    // no element in a `<text>` is transformed (SVG 2, 11.2)
    if (held) delete kept.transform;
    return new Element('g', kept, []);
  };
  const all = group(own, false);
  let owner: Element | null = null;
  let into = all.children;
  let baseline: string | undefined;
  /** The outlines being gathered, as path data. */
  let data = '';
  const flush = (): void => {
    if (!data) return;
    into.push(
      new Element(
        'path',
        { d: data, style: 'fill-rule:nonzero;marker:none' },
        [],
      ),
    );
    data = '';
  };
  /** The run being gathered, and its last character. */
  let run: Element | null = null;
  let last: PlacedChar | null = null;
  for (const c of chars) {
    if (c.hidden || !c.text) continue;
    if (c.owner !== owner) {
      flush();
      run = null;
      owner = c.owner;
      into = all.children;
      baseline = undefined;
      const chain: Element[] = [];
      for (let at = owner; at !== root; at = at.parent as Element) {
        chain.push(at);
      }
      for (const el of chain.reverse()) {
        const attribs = copies.get(el)?.attribs ?? el.attribs;
        const inner = group(attribs, true);
        baseline = attribs['alignment-baseline'];
        into.push(inner);
        into = inner.children;
      }
    }
    const plain = c.rotate === 0 && c.stretch[0] === 1 && c.stretch[1] === 1;
    const [ox, oy] = c.origin;
    const rad = (c.rotate * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // the matrix its glyph is drawn through
    const a = cos * c.stretch[0];
    const b = sin * c.stretch[0];
    const cc = -sin * c.stretch[1];
    const d = cos * c.stretch[1];
    if (outline && (turned || !plain)) {
      const glyphs = outline(c.owner, c.text);
      if (glyphs) {
        run = null;
        for (const points of glyphs) {
          for (let i = 0; i + 1 < points.length; i += 2) {
            const x = ox + points[i];
            const y = oy + c.shift + points[i + 1];
            data += `${i ? 'L' : 'M'}${n(c.x + a * x + cc * y)} ${n(c.y + b * x + d * y)}`;
          }
          if (points.length) data += 'Z';
        }
        continue;
      }
    }
    flush();
    if (run && last && plain && c.y === last.y && c.heading === 0) {
      const text = run.children[0] as Text;
      if (Math.abs(last.x + last.advance - c.x) < 1e-3) {
        text.data += c.text;
        last = c;
        continue;
      }
      // letters of a script that reads from right to left are shaped, and
      // ordered, as one run
      if (
        Math.abs(c.x + c.advance - last.x) < 1e-3 &&
        RIGHT_TO_LEFT.test(c.text) &&
        RIGHT_TO_LEFT.test(last.text)
      ) {
        text.data += c.text;
        run.attribs.x = n(c.x + ox);
        last = c;
        continue;
      }
    }
    const attribs: Record<string, string> = {
      x: n(plain ? c.x + ox : ox),
      y: n(plain ? c.y + oy : oy),
      // placed already, and written as it is to be read
      style:
        'text-anchor:start;letter-spacing:0;word-spacing:0;white-space:pre;text-transform:none' +
        (c.size === undefined ? '' : `;font-size:${n(c.size)}px`) +
        (c.central ? ';dominant-baseline:auto' : ''),
    };
    if (!plain) {
      attribs.transform = `matrix(${[a, b, cc, d].map((v) => +v.toFixed(8)).join(' ')} ${n(c.x)} ${n(c.y)})`;
    }
    if (baseline && !c.central) attribs['alignment-baseline'] = baseline;
    const text = new Text(c.text);
    const made = new Element('text', attribs, [text]);
    into.push(made);
    run = plain && c.heading === 0 ? made : null;
    last = c;
  }
  flush();
  return all;
}

/** A letter of a script that reads from right to left. */
const RIGHT_TO_LEFT = /^[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/**
 * What draws an image layer of a drawing's element's CSS mask
 * (`ShapeMaskImage`), on the context the copy's `<mask>` is drawn on, its
 * matrix the element's user space: the image's tiles, cut to where the
 * layer may paint. Or all of its layers, where they are combined otherwise
 * than by adding them together (`ShapeMaskStack`). The copy stands a `<foreignObject>` for the layer in the
 * `<mask>`, which `SvgView` hands over as it reaches it (`MASK_IMAGES`).
 */
export interface MaskImagePainter {
  (layer: ShapeMaskImage | ShapeMaskStack, ctx: ClipContext): void;
  /** Whether an image came to nothing, where it is known: such a layer is
   *  left out of the copy's `<mask>`, and a mask of such a layer alone is
   *  none (CSS Masking 1, 7.1, as every engine has it). */
  failed?(url: string): boolean;
}

/** The objects `copyTree` stood in for a mask's image layers, by the
 *  object. */
const MASK_IMAGES = new WeakMap<Element, ShapeMaskImage | ShapeMaskStack>();

/** Whether the rules give an element of a drawing a CSS mask with an image
 *  layer in it, which only the document can draw (`MaskImagePainter`). */
const SHAPES_MASK_IMAGE = new WeakMap<ShapeStyles, readonly string[]>();

export function shapesMaskImage(shapes: ShapeStyles | null): boolean {
  return maskImageUrls(shapes) !== NO_URLS;
}

/** The images of a drawing with no mask the document draws. */
const NO_URLS: readonly string[] = [];

/** The images the image layers of a drawing's elements' CSS masks are of
 *  (`shapesMaskImage`), `NO_URLS` where nothing can draw them, or where no
 *  mask has a layer the document draws: one of an image, or combined
 *  otherwise than by being added (`ShapeMaskStack`). */
function maskImageUrls(shapes: ShapeStyles | null): readonly string[] {
  if (!shapes) return NO_URLS;
  let known = SHAPES_MASK_IMAGE.get(shapes);
  if (known === undefined) {
    const urls = new Set<string>();
    let drawn = false;
    const images = (of: ReadonlyMap<Element, ShapeStyle>) => {
      for (const style of of.values()) {
        const m = style.mask;
        if (!m?.startsWith(MASK_LAYERS)) continue;
        if (!m.includes('"image":') && !m.includes('"composite":')) continue;
        drawn = true;
        try {
          const spec = JSON.parse(m.slice(MASK_LAYERS.length)) as ShapeMask;
          for (const layer of spec.layers) {
            if (layer.image) urls.add(layer.image);
          }
        } catch {
          // a mask the copy makes none of
        }
      }
    };
    images(shapes.of);
    for (const of of shapes.used?.values() ?? []) images(of);
    known = drawn && drawsForeignObjects() ? [...urls] : NO_URLS;
    SHAPES_MASK_IMAGE.set(shapes, known);
  }
  return known;
}

/**
 * An SVG `<image>` of a drawing (SVG 2, 12.3), which `SvgView` draws nothing
 * of: the copy stands a `<foreignObject>` for it with its place, its
 * transform and what clips and fades it (`IMAGE_STANDS`), and the document
 * draws the image into that when `SvgView` hands it over (`PicturePainter`).
 */
export interface DrawingImage {
  /** The element, as the document has it: what its image is asked for by. */
  element: Element;
  /** Its `preserveAspectRatio`, as written: how the image is fitted into
   *  its viewport. */
  fit: string;
  /** Whether its width or its height is `auto`, which is the image's own
   *  (SVG 2, 12.3.1): the stand's is a placeholder there. */
  autoWidth: boolean;
  autoHeight: boolean;
  /** The URL of the document it is in, where a `<use>` draws it from
   *  another: what its source is relative to. */
  from?: string;
}

/** What draws a drawing's `<image>` (`DrawingImage`) on the context its
 *  stand is drawn on, its matrix the image's user space, into `box`, the
 *  stand's rectangle there, with its opacity. */
export type PicturePainter = (
  image: DrawingImage,
  ctx: ClipContext,
  box: ForeignBox,
) => void;

/** A picture an SVG image's `<image>` shows (`SvgDrawing.nested`): a
 *  raster, or a drawing of its own, and its natural size. */
export interface NestedImage {
  image: unknown;
  size: IntrinsicSize;
}

/** The `data:` URL an SVG image's `<image>` names, which is all an image's
 *  document may load (HTML 2.5's secure animated mode, as every engine
 *  draws an SVG image), or null for one that names another kind. */
export function nestedImageUrl(el: Element): string | null {
  const href = (svgAttr(el, 'href') ?? el.attribs['xlink:href'] ?? '').trim();
  return /^data:/i.test(href) ? href : null;
}

/** The `data:` URLs an SVG image's `<image>`s name, each once, in its
 *  order: what its store asks for before it is in. */
export function nestedImageUrls(root: Element): string[] {
  const out = new Set<string>();
  const walk = (el: Element): void => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const c = child as Element;
      if (localName(c.name) === 'image') {
        const url = nestedImageUrl(c);
        if (url) out.add(url);
      }
      walk(c);
    }
  };
  walk(root);
  return [...out];
}

/** The objects `copyTree` stood in for `<image>`s, by the object. */
const IMAGE_STANDS = new WeakMap<Element, DrawingImage>();

/** Whether a drawing holds an `<image>` with something to show, which only
 *  the document can draw (`PicturePainter`). */
function holdsImages(root: Element): boolean {
  const walk = (el: Element): boolean => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const c = child as Element;
      if (
        localName(c.name) === 'image' &&
        (c.attribs.href ?? c.attribs['xlink:href'] ?? '').trim()
      ) {
        return true;
      }
      if (walk(c)) return true;
    }
    return false;
  };
  return walk(root);
}

/** A length of an `<image>` that is its image's own: none, `auto`, or what
 *  is no length at all (SVG 2, 12.3.1). */
function autoLength(value: string | undefined): boolean {
  if (value === undefined) return true;
  const v = value.trim().toLowerCase();
  return v === '' || v === 'auto' || !/^[+-]?(?:\d|\.\d)/.test(v);
}

/**
 * Where an SVG `<image>`'s picture is drawn in its user space: its viewport
 * the object's rectangle, an `auto` length taken from the image as CSS's
 * default sizing has it (SVG 2, 12.3.1), and the picture fitted into that
 * as its `preserveAspectRatio` says (12.3.2), stretched where it is `none`
 * or the image has no ratio. `[x, y, w, h, clip, vw, vh]`, `clip` where a
 * `slice` overflows the viewport, which an image is cut to; null where it
 * comes to no area.
 */
export function svgImagePlace(
  picture: { fit: string; autoWidth: boolean; autoHeight: boolean },
  object: { x: number; y: number; width: number; height: number },
  size: IntrinsicSize,
): [number, number, number, number, boolean, number, number] | null {
  const ratio =
    size.ratio > 0
      ? size.ratio
      : size.width && size.height
        ? size.width / size.height
        : 0;
  let vw = object.width;
  let vh = object.height;
  if (picture.autoWidth && picture.autoHeight) {
    vw = size.width ?? (size.height && ratio ? size.height * ratio : 300);
    vh = size.height ?? (ratio ? vw / ratio : 150);
  } else if (picture.autoWidth) {
    vw = ratio ? vh * ratio : (size.width ?? 300);
  } else if (picture.autoHeight) {
    vh = ratio ? vw / ratio : (size.height ?? 150);
  }
  if (!(vw > 0 && vh > 0)) return null;
  const words = picture.fit.trim().split(/\s+/);
  if (words[0] === 'defer') words.shift();
  const align = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(words[0] ?? '');
  if (words[0] === 'none' || !ratio) {
    return [object.x, object.y, vw, vh, false, vw, vh];
  }
  const slice = words[1] === 'slice';
  const scale = slice ? Math.max(vw / ratio, vh) : Math.min(vw / ratio, vh);
  const dw = scale * ratio;
  const dh = scale;
  const at = { Min: 0, Mid: 0.5, Max: 1 } as const;
  const ax = at[(align?.[1] ?? 'Mid') as keyof typeof at];
  const ay = at[(align?.[2] ?? 'Mid') as keyof typeof at];
  return [
    object.x + (vw - dw) * ax,
    object.y + (vh - dh) * ay,
    dw,
    dh,
    slice,
    vw,
    vh,
  ];
}

/**
 * The object a drawing's copy stands for an `<image>` (`DrawingImage`), from
 * the attributes the copy gives it: its place, its transform, and what
 * clips, masks and fades it, its source and its fit kept aside. An `auto`
 * length is its image's (SVG 2, 12.3.1), which only the paint knows, so the
 * object is one user unit there, to be drawn at all. Null for an image that
 * shows nothing: no source, a length of zero or less (SVG 2, 12.3.1), or a
 * drawing that hands no object over.
 */
function imageStand(
  el: Element,
  attribs: Record<string, string>,
  /** The URL of the document it is in, where that is another. */
  from: string,
): Element | null {
  if (!drawsForeignObjects()) return null;
  if (!(attribs.href ?? attribs['xlink:href'] ?? '').trim()) return null;
  const autoWidth = autoLength(attribs.width);
  const autoHeight = autoLength(attribs.height);
  if (
    (!autoWidth && !(parseFloat(attribs.width) > 0)) ||
    (!autoHeight && !(parseFloat(attribs.height) > 0))
  ) {
    return null;
  }
  const own: Record<string, string> = {};
  for (const name in attribs) {
    const lower = name.toLowerCase();
    if (
      lower === 'href' ||
      lower === 'xlink:href' ||
      lower === 'preserveaspectratio' ||
      lower === 'crossorigin'
    ) {
      continue;
    }
    own[name] = attribs[name];
  }
  if (autoWidth) own.width = '1';
  if (autoHeight) own.height = '1';
  const stand = new Element('foreignObject', own, []);
  IMAGE_STANDS.set(stand, {
    element: el,
    fit: svgAttr(el, 'preserveAspectRatio') ?? '',
    autoWidth,
    autoHeight,
    ...(from && { from }),
  });
  return stand;
}

/** The objects `copyTree` stood in for filtered elements, by the object. */
const FILTER_JOBS = new WeakMap<Element, DrawingFilter>();

/** Whether a `<mask>` masks by its alpha, by its `mask-type` as the copy
 *  has it: its `style` over its attribute. */
function masksByAlpha(attribs: Record<string, string>): boolean {
  const said = /(?:^|;)\s*mask-type\s*:\s*([\w-]+)/i.exec(attribs.style ?? '');
  return /^alpha$/i.test((said?.[1] ?? attribs['mask-type'] ?? '').trim());
}

/** The filtered elements of a copied tree, by the tree. */
const TREE_JOBS = new WeakMap<Element, DrawingFilter[]>();

/** An element's `filter`, as an attribute or in its `style`, read as a
 *  list in user units; null for none, or what is no list. */
function filterListOf(
  attribs: Record<string, string>,
  em: number,
  viewport: [number, number] | null,
): FilterFunction[] | null {
  let value: string | undefined;
  const style = attribs.style;
  if (style && style.includes('filter')) {
    const m = /(?:^|;)\s*filter\s*:\s*([^;]*)/i.exec(style);
    if (m) value = m[1].replace(/!\s*important\s*$/i, '');
  }
  value ??= attribs.filter;
  if (!value || !value.trim()) return null;
  const list = parseFilter(value, {
    em,
    rem: 16,
    vw: viewport ? viewport[0] / 100 : 3,
    vh: viewport ? viewport[1] / 100 : 1.5,
    scale: 1,
    effectiveZoom: 1,
  } as Parameters<typeof parseFilter>[1]);
  return list && list.length ? list : null;
}

/** Whether the rules give an element of a drawing a `filter`, or a
 *  `mix-blend-mode`: either is drawn through the document. */
const SHAPES_FILTER = new WeakMap<ShapeStyles, boolean>();

function shapesFilter(shapes: ShapeStyles | null): boolean {
  if (!shapes) return false;
  let known = SHAPES_FILTER.get(shapes);
  if (known === undefined) {
    known = anyShapeFilter(shapes);
    SHAPES_FILTER.set(shapes, known);
  }
  return known;
}

function anyShapeFilter(shapes: ShapeStyles): boolean {
  const filters = (of: ReadonlyMap<Element, ShapeStyle>) => {
    for (const style of of.values()) {
      const f = style.filter;
      if (f && f.trim() !== 'none') return true;
      const blend = style['mix-blend-mode'];
      if (blend && blend !== 'normal') return true;
      // a text's shadow is blurred as a filter blurs it
      for (const prop of ['text-shadow', SELECTION_SHADOW]) {
        if (style[prop] && style[prop] !== 'none') return true;
      }
    }
    return false;
  };
  if (filters(shapes.of)) return true;
  for (const of of shapes.used?.values() ?? []) if (filters(of)) return true;
  return false;
}

/** Whether a drawing has a `filter` on one of its elements, or a
 *  `mix-blend-mode`. */
function holdsFilters(root: Element): boolean {
  const stack: AnyNode[] = [...root.children];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (at.type !== 'tag') continue;
    const el = at as Element;
    if (el.attribs.filter && el.attribs.filter.trim() !== 'none') return true;
    if (el.attribs.style && /filter\s*:|text-shadow/i.test(el.attribs.style)) {
      return true;
    }
    if (blendDeclared(el.attribs)) return true;
    stack.push(...el.children);
  }
  return false;
}

/** A declaration of an element's `style`, the last of its name, in lower
 *  case; undefined where it has none. `mix-blend-mode` and `isolation` are
 *  no presentation attributes (CSS Compositing 1, 3.3), and a rule's is
 *  written there (`restyle`). */
function declared(
  attribs: Record<string, string>,
  prop: string,
): string | undefined {
  const style = attribs.style;
  if (!style || !style.includes(prop)) return undefined;
  let value: string | undefined;
  for (const d of style.split(';')) {
    const colon = d.indexOf(':');
    if (colon < 0 || d.slice(0, colon).trim().toLowerCase() !== prop) continue;
    value = d
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, '')
      .trim()
      .toLowerCase();
  }
  return value;
}

/** An element's `mix-blend-mode`, where it is not `normal`. */
function blendDeclared(attribs: Record<string, string>): string | null {
  const mode = declared(attribs, 'mix-blend-mode');
  return mode && mode !== 'normal' ? mode : null;
}

/** What `will-change` makes a group of a drawing's element, as though the
 *  property had a value other than its initial one (CSS Will Change 1, 3). */
const GROUPING = new Set([
  'opacity',
  'filter',
  'mask',
  'mix-blend-mode',
  'isolation',
]);

/** Whether a drawing's element keeps what blends in it to itself: by
 *  `isolation: isolate`, or a `will-change` that names a property that
 *  would make it a group (CSS Compositing 1, 3.2). */
function isolates(attribs: Record<string, string>): boolean {
  if (declared(attribs, 'isolation') === 'isolate') return true;
  const will = declared(attribs, 'will-change');
  if (!will) return false;
  return will
    .toLowerCase()
    .split(',')
    .some((name) => GROUPING.has(name.trim()));
}

/** The attribute each paint server's transform is written in. */
const SERVER_TRANSFORM: Record<string, string> = {
  lineargradient: 'gradientTransform',
  radialgradient: 'gradientTransform',
  pattern: 'patternTransform',
};

/**
 * A paint server's transform as `SvgView` is to read it (SVG 2, 14.2,
 * 14.3): its `transform` property, which a `style` sets over the
 * attribute, written as the attribute; and the attribute taken away where
 * it is empty or no transform list, which leaves the property at `none`
 * and unspecified, so the template its `href` names gives it. `SvgView`
 * reads the attribute alone, and takes any value of it, an empty one
 * among them, for the server's own.
 */
function serverTransform(
  el: Element,
  attribs: Record<string, string>,
  /** What the rules and its `style` come to (`ShapeStyles`), a matrix. */
  ruled: string | undefined,
): void {
  const name = SERVER_TRANSFORM[localName(el.name)];
  if (ruled) {
    attribs[name] = ruled;
    return;
  }
  const css = declared(attribs, 'transform');
  const fromCss = css === undefined ? null : cssToSvgTransform(css);
  if (fromCss !== null) {
    attribs[name] = fromCss;
    return;
  }
  const own = attribs[name] ?? attribs[name.toLowerCase()];
  if (own !== undefined && svgTransformMatrix(own) === null) {
    delete attribs[name];
    delete attribs[name.toLowerCase()];
  }
}

/**
 * A CSS `transform` of the functions SVG's attribute has, in the
 * attribute's syntax: its pixels and degrees as plain numbers. Null for
 * `none`, and for what holds anything else, which is left to the attribute.
 */
function cssToSvgTransform(value: string): string | null {
  const text = value.trim();
  if (!text || text.toLowerCase() === 'none') return null;
  const out: string[] = [];
  const FN = /([a-zA-Z]+)\(([^)]*)\)\s*/y;
  FN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (FN.lastIndex < text.length && (m = FN.exec(text))) {
    const name = m[1].toLowerCase();
    const args = m[2].split(/\s*,\s*|\s+/).filter(Boolean);
    const nums: number[] = [];
    for (const a of args) {
      const n = /^([-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?)(px|deg)?$/i.exec(a);
      if (!n) return null;
      nums.push(+n[1]);
    }
    switch (name) {
      case 'matrix':
        if (nums.length !== 6) return null;
        out.push(`matrix(${nums.join(' ')})`);
        break;
      case 'translate':
        if (nums.length < 1 || nums.length > 2) return null;
        out.push(`translate(${nums[0]} ${nums[1] ?? 0})`);
        break;
      case 'translatex':
        out.push(`translate(${nums[0]} 0)`);
        break;
      case 'translatey':
        out.push(`translate(0 ${nums[0]})`);
        break;
      case 'scale':
        if (nums.length < 1 || nums.length > 2) return null;
        out.push(`scale(${nums[0]} ${nums[1] ?? nums[0]})`);
        break;
      case 'scalex':
        out.push(`scale(${nums[0]} 1)`);
        break;
      case 'scaley':
        out.push(`scale(1 ${nums[0]})`);
        break;
      case 'rotate':
        if (nums.length !== 1) return null;
        out.push(`rotate(${nums[0]})`);
        break;
      case 'skewx':
        out.push(`skewX(${nums[0]})`);
        break;
      case 'skewy':
        out.push(`skewY(${nums[0]})`);
        break;
      default:
        return null;
    }
  }
  return FN.lastIndex === text.length && out.length ? out.join(' ') : null;
}

/**
 * A `fill` or a `stroke` through a paint server that paints nothing, as its
 * fallback, or `none` where it has none: one whose transform can be undone by
 * none (SVG 2, 14.2: a non-invertible `gradientTransform` disables it), or a
 * pattern with no tile (`emptyPattern`). The server's transform is its own
 * where it has one, and its templates' where not.
 */
function throughSingular(
  attribs: Record<string, string>,
  find: (id: string) => Element | null | undefined,
): void {
  const swap = (value: string): string | null => {
    const m = /^\s*url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$/i.exec(value);
    if (!m) return null;
    const server = find(m[1]);
    if (
      !server ||
      !(singularServer(server, find) || emptyPattern(server, find))
    ) {
      return null;
    }
    return m[2].trim() || 'none';
  };
  for (const name of ['fill', 'stroke']) {
    const v = attribs[name];
    if (v === undefined) continue;
    const out = swap(v);
    if (out !== null) attribs[name] = out;
  }
  const style = attribs.style;
  if (style && /url\(/i.test(style)) {
    attribs.style = style
      .split(';')
      .map((d) => {
        const colon = d.indexOf(':');
        if (colon < 0) return d;
        const prop = d.slice(0, colon).trim().toLowerCase();
        if (prop !== 'fill' && prop !== 'stroke') return d;
        const out = swap(d.slice(colon + 1));
        return out === null ? d : `${d.slice(0, colon)}:${out}`;
      })
      .join(';');
  }
}

/** Whether a paint server's transform, its own or its templates', can be
 *  undone by no transform. */
function singularServer(
  server: Element,
  find: (id: string) => Element | null | undefined,
): boolean {
  const seen = new Set<Element>();
  for (let at: Element | null | undefined = server; at && !seen.has(at);) {
    seen.add(at);
    const local = localName(at.name);
    const name = SERVER_TRANSFORM[local];
    if (!name) return false;
    const css = declared(at.attribs, 'transform');
    const text =
      (css !== undefined ? cssToSvgTransform(css) : null) ??
      at.attribs[name] ??
      at.attribs[name.toLowerCase()];
    const m = text === undefined ? null : svgTransformMatrix(text);
    if (m) return !(Math.abs(m[0] * m[3] - m[1] * m[2]) > 0);
    const href = (at.attribs.href ?? at.attribs['xlink:href'] ?? '').trim();
    at = href.startsWith('#') ? find(href.slice(1)) : null;
  }
  return false;
}

/** A paint server and the templates its `href`s name, of its own kind, which
 *  each thing it does not say itself is taken from in turn (SVG 2, 14.1). */
function serverChain(
  server: Element,
  find: (id: string) => Element | null | undefined,
): Element[] {
  const pattern = localName(server.name) === 'pattern';
  const chain: Element[] = [];
  for (let at: Element | null | undefined = server; at;) {
    if (chain.includes(at)) break;
    const local = localName(at.name);
    if (!SERVER_TRANSFORM[local] || pattern !== (local === 'pattern')) break;
    chain.push(at);
    const href = (at.attribs.href ?? at.attribs['xlink:href'] ?? '').trim();
    at = href.startsWith('#') ? find(href.slice(1)) : null;
  }
  return chain;
}

/** Whether a paint server is a pattern that has no tile (SVG 2, 14.3): a
 *  `width` or a `height` of none or 0, a `viewBox` of no area, or nothing in
 *  it, its own or its templates'. */
function emptyPattern(
  server: Element,
  find: (id: string) => Element | null | undefined,
): boolean {
  if (localName(server.name) !== 'pattern') return false;
  const chain = serverChain(server, find);
  const own = (name: string): string | undefined => {
    for (const from of chain) {
      const value =
        ANIMATED.get(from)?.get(name) ??
        from.attribs[name] ??
        from.attribs[name.toLowerCase()];
      if (value !== undefined) return value;
    }
    return undefined;
  };
  for (const name of ['width', 'height']) {
    const value = own(name)?.trim();
    // what is no number is a function, which the copy works out
    if (!value || /^[-+]?0*\.?0*(?:e[-+]?\d+)?(?:%|[a-z]+)?$/i.test(value)) {
      return true;
    }
  }
  const box = own('viewBox')?.trim();
  if (box) {
    const n = box.split(/[\s,]+/).map(Number);
    if (n.length === 4 && n.every(Number.isFinite) && !(n[2] && n[3])) {
      return true;
    }
  }
  return !chain.some((from) => from.children.some((c) => c.type === 'tag'));
}

/** An sRGB channel, 0 to 1, as light, and back (CSS Color 4, 10.2). */
const toLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const fromLinear = (c: number): number =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;

/** How many straight runs a gradient mixed in linear RGB is drawn in from
 *  one stop to the next. */
const LINEAR_STEPS = 16;

/** Whether a gradient says something `SvgView` reads otherwise
 *  (`settleGradient`). */
function gradientToSettle(el: Element): boolean {
  if (el.attribs.fr !== undefined) return true;
  if (
    /linearrgb/i.test(
      `${el.attribs['color-interpolation'] ?? ''} ${el.attribs.style ?? ''}`,
    )
  ) {
    return true;
  }
  for (const name of GRADIENT_LENGTHS) {
    const v = el.attribs[name];
    if (v !== undefined && !/^\s*[-+.\deE]+\s*$/.test(v)) return true;
  }
  // an end it leaves out is a percentage, of the viewport in user space, which
  // a template may say it is in
  const units = el.attribs.gradientUnits ?? el.attribs.gradientunits;
  if (
    units?.trim() === 'userSpaceOnUse' ||
    (units === undefined && (el.attribs.href ?? el.attribs['xlink:href']))
  ) {
    for (const [name] of GRADIENT_DEFAULTS[localName(el.name)] ?? []) {
      if (el.attribs[name] === undefined) return true;
    }
  }
  return el.children.some(
    (c) =>
      c.type === 'tag' &&
      /currentcolor/i.test(
        `${(c as Element).attribs['stop-color'] ?? ''} ${(c as Element).attribs.style ?? ''}`,
      ),
  );
}

/** What a gradient's ends are where nothing says, but for those that are 0
 *  (SVG 2, 14.2.2 and 14.2.3). */
const GRADIENT_DEFAULTS: Record<string, readonly [string, string][]> = {
  lineargradient: [['x2', '100%']],
  radialgradient: [
    ['cx', '50%'],
    ['cy', '50%'],
    ['r', '50%'],
  ],
};

/** A gradient's lengths, and what a percentage of each is of. */
const GRADIENT_LENGTHS = [
  'x1',
  'x2',
  'cx',
  'fx',
  'y1',
  'y2',
  'cy',
  'fy',
  'r',
  'fr',
];

/** Whether something under an element blends, by its `style` or by what
 *  the rules give it. */
export function blendsUnder(
  el: Element,
  styles: ReadonlyMap<Element, ShapeStyle> | null,
): boolean {
  const stack: AnyNode[] = [...el.children];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (at.type !== 'tag') continue;
    const child = at as Element;
    const ruled = styles?.get(child)?.['mix-blend-mode'];
    if ((ruled && ruled !== 'normal') || blendDeclared(child.attribs)) {
      return true;
    }
    stack.push(...child.children);
  }
  return false;
}

/** Attributes that come after the filter, or place the element, and go on
 *  the group around its object rather than on its source. */
const AFTER_FILTER = ['transform', 'opacity', 'clip-path', 'mask', 'filter'];

/** What an ancestor hands on to an element drawn alone: its attributes
 *  but those that place it, cut or fade it, or name it. */
function handedOn(attribs: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name in attribs) {
    if (
      AFTER_FILTER.includes(name) ||
      name === 'id' ||
      name === 'x' ||
      name === 'y' ||
      name === 'width' ||
      name === 'height' ||
      name === 'viewBox' ||
      name === 'viewbox' ||
      name === 'preserveAspectRatio' ||
      name === 'style'
    ) {
      continue;
    }
    out[name] = attribs[name];
  }
  const style = attribs.style;
  if (style) {
    const kept = style
      .split(';')
      .filter((d) => {
        const name = d.slice(0, d.indexOf(':')).trim().toLowerCase();
        return name && !AFTER_FILTER.includes(name);
      })
      .join(';');
    if (kept) out.style = kept;
  }
  return out;
}

/** An element's attributes with what comes after its filter taken out,
 *  and that, to go on the group around its object. */
function splitAfterFilter(
  attribs: Record<string, string>,
): [Record<string, string>, Record<string, string>] {
  const own: Record<string, string> = {};
  const after: Record<string, string> = {};
  for (const name in attribs) {
    if (name === 'style') continue;
    if (AFTER_FILTER.includes(name)) {
      if (name !== 'filter') after[name] = attribs[name];
    } else own[name] = attribs[name];
  }
  const style = attribs.style;
  if (style) {
    const kept: string[] = [];
    const moved: string[] = [];
    for (const d of style.split(';')) {
      const name = d.slice(0, d.indexOf(':')).trim().toLowerCase();
      if (!name) continue;
      if (name === 'filter') continue;
      (AFTER_FILTER.includes(name) ? moved : kept).push(d);
    }
    if (kept.length) own.style = kept.join(';');
    if (moved.length) after.style = moved.join(';');
  }
  return [own, after];
}

/** Whether `SvgView` hands an object over, by the `draw` it was asked of:
 *  a test's stand-in for the hook wraps it. */
const HANDS_OVER = new WeakMap<object, boolean>();

/** A context that draws nothing, for `drawsForeignObjects`. */
const NOWHERE = {
  globalAlpha: 1,
  save() {},
  restore() {},
  translate() {},
  scale() {},
  transform() {},
};

/**
 * Whether `SvgView` hands a `<foreignObject>` to `opts.foreignObject` to
 * draw (sidorares/ntk#549): asked of the view itself, by drawing an object
 * on a context that draws nothing and seeing whether it was handed over.
 * Where it is not, no object's HTML is built or drawn, as an engine with no
 * seam for it draws none — and a `<switch>` draws what is after it.
 */
export function drawsForeignObjects(): boolean {
  const View = svgViewClass();
  if (!View) return false;
  const draw = View.prototype.draw as object;
  let known = HANDS_OVER.get(draw);
  if (known === undefined) {
    known = false;
    try {
      const view = new View(null);
      const object = new Element('foreignObject', { width: '1', height: '1' });
      view.setSvgDom(new Element('svg', { width: '1', height: '1' }, [object]));
      view.draw(NOWHERE, 0, 0, 1, 1, {
        foreignObject: () => {
          known = true;
        },
      });
    } catch {
      known = false;
    }
    HANDS_OVER.set(draw, known);
  }
  return known;
}

/** A `<foreignObject>`'s `x`, `y`, `width` or `height` in user units: a
 *  number, a length in an absolute unit, or a percentage of the viewport's
 *  side `of` — and `fallback` for none, `auto` or what does not parse. */
function userLength(
  value: string | undefined,
  of: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  const v = value.trim();
  const viewport = viewportLength(v, of);
  if (viewport !== null) return viewport;
  const m = LENGTH.exec(v);
  if (!m) return fallback;
  const unit = USER_UNITS[m[2].toLowerCase()] ?? (m[2] ? null : 1);
  return unit === null ? fallback : parseFloat(m[1]) * unit;
}

/**
 * Where a `<foreignObject>` is in its user space (SVG 2, 23.2): its `x`
 * and `y`, 0 where it has none, and its `width` and `height`, which are 0
 * where it has none or they are `auto` — a drawing of nothing — and
 * percentages of the viewport, `[width, height]` in user units. A negative
 * size is an error, and as none.
 */
export function foreignRect(
  el: Element,
  viewport: readonly [number, number],
): ForeignRect {
  const [vw, vh] = viewport;
  const width = userLength(svgAttr(el, 'width'), vw, 0);
  const height = userLength(svgAttr(el, 'height'), vh, 0);
  return {
    x: userLength(svgAttr(el, 'x'), vw, 0),
    y: userLength(svgAttr(el, 'y'), vh, 0),
    width: width > 0 ? width : 0,
    height: height > 0 ? height : 0,
  };
}

/**
 * The viewport of an inline `<svg>` drawn in a content box `width` by
 * `height` CSS pixels, in its user units: its `viewBox`'s size, or the
 * box's where it has none — what a percentage of the viewport in it is of.
 */
export function drawingViewport(
  root: Element,
  width: number,
  height: number,
): [number, number] {
  const box = viewBoxOf(root);
  return box ? [box[2], box[3]] : [width, height];
}

/**
 * The `<foreignObject>`s of a drawing, in its order: each in the drawing's
 * tree and none in what another holds, whose HTML is the other's (an
 * `<svg>` in it is a drawing of its own). Kept until more of the drawing
 * has arrived (`End`), and made again with the drawing at a `refresh()`
 * (`inlineDrawing`).
 */
export function foreignObjectsUnder(root: Element): Element[] {
  const found: Element[] = [];
  // the parser keeps a document to 256 elements deep (`dom.ts`)
  const walk = (el: Element): void => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const tag = child as Element;
      if (localName(tag.name) === 'foreignobject') found.push(tag);
      else walk(tag);
    }
  };
  walk(root);
  return found;
}

/** The context slice an SVG needs besides what `SvgView` itself calls. */
export interface ClipContext {
  save(): void;
  restore(): void;
  beginPath?(): void;
  rect?(x: number, y: number, w: number, h: number): void;
  clip?(): void;
  fill?: unknown;
  fillStyle?: unknown;
  fillRect?(x: number, y: number, w: number, h: number): void;
  /** Whether glyphs are drawn through its matrix, as a native one's are. */
  scalesText?: boolean;
}

/** A context as a drawing it is lent to sees it (`lend`). */
interface Lent {
  readonly ctx: ClipContext;
  /** The saves the drawing has made on it and not restored. */
  open: number;
  /** The context's alpha as it was lent, which every alpha the drawing
   *  sets is a fraction of. */
  alpha: number;
}

const LENT = new WeakMap<object, Lent>();

/** A context's alpha, where it has one to read. */
function alphaOf(ctx: ClipContext): number {
  const alpha = (ctx as { globalAlpha?: unknown }).globalAlpha;
  return typeof alpha === 'number' && alpha >= 0 && alpha <= 1 ? alpha : 1;
}

/**
 * The context a drawing is lent: the same context, keeping count of the
 * saves the drawing makes on it, so that whatever it leaves saved can be
 * restored after it, and making none of the restores it makes past them.
 *
 * `SvgView` saves the context as it starts to draw, and around an element
 * with a `transform`, and restores in no `finally`: an element it throws
 * on — a colour it cannot read, `fill="var(--c)"` — leaves those saves
 * open. The restore after the drawing then took the last of them for its
 * own save, and the clip to the drawing's box was left on the window's
 * context: everything a later paint drew, in that frame and every frame
 * after, was cut to a sixteen-pixel icon. nextjs.org's blog drew its
 * heading, the icon beside it, and nothing more.
 *
 * And keeping the alpha it was lent at. `SvgView` sets `globalAlpha` to
 * each mark's own, from 1 at its root, so a drawing in an element that
 * fades a thing at a time — a native context, where no group goes on a
 * surface — came out whole: reactmelbourne.com's grain, a full-window
 * `<rect>` at `opacity: .025`, drew the window black on macOS. What the
 * drawing sets is a fraction of the alpha it was lent at, and what it
 * reads is what it set.
 */
function lend(ctx: ClipContext): Lent {
  const known = LENT.get(ctx);
  if (known) return known;
  const bound = new WeakMap<object, unknown>();
  const save = () => {
    ctx.save();
    lent.open += 1;
  };
  const restore = () => {
    if (lent.open === 0) return;
    lent.open -= 1;
    ctx.restore();
  };
  const lent: Lent = {
    open: 0,
    alpha: 1,
    ctx: new Proxy(ctx, {
      get(target, key) {
        if (key === 'save') return save;
        if (key === 'restore') return restore;
        if (key === 'globalAlpha') {
          const now = Reflect.get(target, key) as number;
          return lent.alpha > 0 ? now / lent.alpha : now;
        }
        // on the context itself: an accessor, a method and a private field
        // all see the context they belong to
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        let method = bound.get(value);
        if (!method) {
          method = value.bind(target);
          bound.set(value, method);
        }
        return method;
      },
      set: (target, key, value) =>
        Reflect.set(
          target,
          key,
          key === 'globalAlpha' ? Number(value) * lent.alpha : value,
        ),
    }),
  };
  LENT.set(ctx, lent);
  return lent;
}

/** The axes a drawing is cut to its rectangle on (`SvgDrawing.draw`). */
export interface DrawingCut {
  readonly x: boolean;
  readonly y: boolean;
}

const CUT_BOTH: DrawingCut = { x: true, y: true };

const ALIGN = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/;
const AT: Record<string, number> = { Min: 0, Mid: 0.5, Max: 1 };

/**
 * One SVG drawing: an inline `<svg>` element, or an SVG image's document.
 * The `SvgView` is made at the first draw, so a document whose drawings are
 * never scrolled to never pays for them.
 */
/** How many elements' parameters one image keeps a drawing for. */
const PARAMETERS_KEPT = 32;

export class SvgDrawing {
  readonly intrinsics: IntrinsicSize;
  private readonly _root: Element;
  private _view: SvgViewLike | null = null;
  /** What the view was last handed the tree for: the root's child count,
   *  and where the root and each element outside it a `<use>` drew ended —
   *  a streamed document grows an inline drawing after its first paint,
   *  and a sprite's symbol after the first icon drawn from it — and, for a
   *  drawing with lengths to work out, what they were worked out against
   *  (`Lengths`). */
  private _seen = -1;
  private _seenEnds: End[] = [];
  private _seenViewport = '';
  /** The `fill` and `stroke` the view's tree was last given its root's,
   *  and what the document's rules gave the elements in it. */
  private _seenPaint = '';
  /** Whether a length in the tree is one `SvgView` reads otherwise than
   *  CSS, which the tree it is handed has worked out (`lengthsToWorkOut`):
   *  a percentage of the viewport, a math function, a length in a unit;
   *  null until the tree is first read. */
  private _lengths: boolean | null = null;
  /** Whether a `<use>` in the tree is one `SvgView` cannot draw as it
   *  stands (`needsExpanding`). */
  private _uses = false;
  /** Whether the tree names an element outside it by a `url(#…)`
   *  (`refersOutside`), which its copy brings, or names one with white
   *  space round its URL (`spacedUnder`). */
  private _outside = false;
  /** Whether it sets a colour only the cascade reads (`coloursToWorkOut`),
   *  and the scheme it was last drawn in, which that may turn on. */
  private _colours = false;
  /** Whether something in it says an order it is painted in, and whether a
   *  colour in it waits for an element's own (`readsInk`). */
  private _orders = false;
  private _nestedAuto = false;
  private _shadows = false;
  private _textStrokes = false;
  private _inks = false;
  /** Whether a `<foreignObject>` in it is hidden (`hiddenObjects`). */
  private _hiddenObjects = false;
  /** Whether it is the document's and holds an animation of a page's
   *  SMIL, whose values it is drawn with (`ANIMATED`). */
  private _pageSmil = false;
  /** The same, as `keptAs` is to ask it, before a first draw has read the
   *  tree. */
  private _animates = false;
  /** Whether a paint server in it has a transform `SvgView` would read
   *  otherwise than the copy says (`serversToRead`). */
  private _servers = false;
  /** Whether a path in it has an error in its data (`pathsToCut`). */
  private _badPaths = false;
  /** Whether an element in it is `display: contents` (`unboxed`). */
  private _contents = false;
  /** Whether an element in it names the extensions the document draws in a
   *  `<foreignObject>` (`extensionsHeld`), which the copy says hold. */
  private _extensions = false;
  /** Whether it names a `<filter>` for one of its elements (`holdsFilters`),
   *  which the copy draws through the document (`DrawingFilter`). Null until
   *  asked: a paint asks before the first draw works it out, and a drawing
   *  made again after a page's change was drawn as one with none. */
  private _filters: boolean | null = null;
  /** Whether a stroke in it does not scale (`nonScalingStroke`), which the
   *  copy works out for the size it is drawn at; null until asked. */
  private _nonScaling: boolean | null = null;
  /** Whether it holds a `<text>`. */
  private _texts = false;
  /** Whether it holds an `<image>` (`holdsImages`), which the copy stands an
   *  object for that the document draws the image into (`DrawingImage`). */
  private _images = false;
  /** The `preserveAspectRatio` it is drawn with in place of its root's: an
   *  `<image>`'s, which an SVG image it shows is fitted by (SVG 2, 12.3.2);
   *  null for its root's own. */
  private _fit: string | null = null;
  private _laid: readonly [number, number] | null = null;
  private _scheme: 'light' | 'dark' = 'light';
  /** The document's last node when a `<use>` was last looked up and its
   *  element not found: a streamed document may bring it yet, and has
   *  when its last node is another. Undefined where none was missing. */
  private _missingAt: ChildNode | null | undefined = undefined;
  private _failed = false;
  /** An SVG image's own document, rather than an element of this one. */
  private readonly _standalone: boolean;
  /** The background an image's root gives its canvas; undefined until it
   *  is first read. */
  private _canvas: string | null | undefined = undefined;
  /** The background its own sheets give its root while it is drawn as an
   *  image that has any (`_drawOwn`), undefined where it has none and its
   *  root's `style` says (`_canvas`). */
  private _ground: string | null | undefined = undefined;
  /** An SVG image's own style sheets, its `<style>` elements': read at its
   *  first draw, and none for most images. */
  private _sheets: Stylesheet[] | null = null;
  /** Whether an image with none has a `var()` to read all the same
   *  (`drawingVars`); null until it is first drawn. */
  private _vars: boolean | null = null;
  /** Whether the root's `style` names a filter, which an image with no
   *  sheets of its own is styled for (`_ownPaint`). */
  private _rootFiltered: boolean | null = null;
  /** A cascade over them for each colour scheme and scale the image is
   *  drawn at, and what each gave it: by the viewport it was asked at where
   *  a sheet reads the viewport, and under one key where none does. */
  private _cascades = new Map<
    string,
    { cascade: Cascade; own: Map<string, ImagePaint | null> }
  >();

  /** Whether the drawing has a `<text>` in it, and where the drawing
   *  ended when that was asked (`hasText`). */
  private _text: boolean | null = null;
  /** Whether it is paths alone (`pathsAlone`), an image's, which no more
   *  arrives of. */
  private _paths: boolean | null = null;
  private _textEnd: End | null = null;

  /** Its `<foreignObject>`s, and where the drawing ended when they were
   *  looked for (`foreignObjects`). */
  private _foreign: Element[] | null = null;
  private _foreignEnd: End | null = null;

  /** Where it last worked out what it paints reaches (`reach`): for what,
   *  and where the drawing ended then. */
  private _reached: {
    key: string;
    end: End;
    edges: Edges | null;
    outside: boolean;
  } | null = null;

  /** What it is drawn from (`drawnFrom`), and where that ended; undefined
   *  until it is first asked for (`keptAs`). */
  private _from: DrawnFrom | undefined = undefined;

  /** Where `mutationGeneration` was when it was last asked for
   *  (`inlineDrawing`). */
  askedAt = -1;

  /** The element an SVG image's URL names by its fragment, its own
   *  `:target`: a sprite sheet shows the icon `image.svg#icon` names. */
  private readonly _target: Element | null;

  constructor(
    root: Element,
    intrinsics: IntrinsicSize,
    standalone = false,
    target: Element | null = null,
  ) {
    this._root = root;
    this.intrinsics = intrinsics;
    this._standalone = standalone;
    this._target = target;
  }

  /** What the document's rules give a drawing made of its elements, which
   *  it is drawn with where it has no rules of its own (`maskDrawing`). */
  given: ShapeStyles | null = null;

  private _maskNamed:
    { mask: Element; ids: Map<string, Element> } | null | undefined = undefined;

  private _ids: Map<string, Element> | null = null;

  /** Its document's elements by their ids, the first of an id taking it:
   *  what a `<use>` in another document finds by a fragment of this one's
   *  URL. An image is never changed once it is read, so this is read once. */
  ids(): Map<string, Element> {
    if (!this._ids) {
      this._ids = idsUnder(this._root);
      // and the root, which a `<use>` with no fragment names
      this._ids.set('', this._root);
    }
    return this._ids;
  }

  private _stylesAt = new Map<
    string,
    ReadonlyMap<Element, ShapeStyle> | null
  >();

  /** What its document's own sheets give its elements where a `<use>` of
   *  another document names the one of this id, which is the document's
   *  `:target` (SVG 2, 5.6.3: the sheets of the document the element is in
   *  style the copy). Null with no sheets. */
  stylesAt(id: string): ReadonlyMap<Element, ShapeStyle> | null {
    let found = this._stylesAt.get(id);
    if (found !== undefined) return found;
    found = null;
    const root = this._root;
    const sheets = (this._sheets ??= ownSheets(root));
    if (sheets.length) {
      try {
        const cascade = new Cascade(
          sheets,
          imageLook('light', 1),
          300,
          150,
          1,
          null,
          null,
          null,
          this._families,
          root,
          this.ids().get(id) ?? null,
        );
        const style = cascade.styleFor(root, cascade.initial, false);
        found = cascade.shapeStyles(root, style)?.of ?? null;
      } catch {
        // a sheet this cannot read leaves it as its attributes draw it
      }
    }
    this._stylesAt.set(id, found);
    return found;
  }

  private _external: string[] | null = null;
  private _externalEnd: End | null = null;
  private _externalAt = 0;

  /** The URLs of the documents its `<use>`s name an element of
   *  (`externalHref`), and its elements by a `url()` (`urlDocuments`), as
   *  they write them: what its paint asks for. */
  externalDocuments(): readonly string[] {
    if (
      this._external &&
      this._externalAt === externalGeneration &&
      this._externalEnd &&
      !moved(this._externalEnd)
    ) {
      return this._external;
    }
    const found = new Set<string>();
    const add = (url: string): void => void found.add(url);
    // and those an element one of its `<use>`s draws names from there, once
    // that document is in
    const seen = new Set<Element>();
    const within = (url: string, id: string): void => {
      const target = readableDocument(this._root, url)?.ids().get(id);
      if (!target || seen.has(target)) return;
      seen.add(target);
      const stack: Element[] = [target];
      for (let el = stack.pop(); el; el = stack.pop()) {
        const ext = isUse(el) ? externalHref(el) : null;
        if (ext) {
          const from = urlFrom(url, ext.url);
          found.add(from);
          within(from, ext.id);
        }
        for (const child of el.children) {
          if (child.type === 'tag') stack.push(child as Element);
        }
      }
    };
    urlDocuments(this._root.attribs, add);
    const stack: Element[] = [this._root];
    for (let el = stack.pop(); el; el = stack.pop()) {
      for (const child of el.children) {
        if (child.type !== 'tag') continue;
        const tag = child as Element;
        if (isUse(tag)) {
          const ext = externalHref(tag);
          if (ext) {
            found.add(ext.url);
            within(ext.url, ext.id);
          }
        }
        urlDocuments(tag.attribs, add);
        stack.push(tag);
      }
    }
    this._externalEnd = endOf(this._root);
    this._externalAt = externalGeneration;
    return (this._external = [...found]);
  }

  /**
   * The `<mask>` an SVG image's URL names by its fragment, with its
   * document's elements by their ids, which what it names is found in:
   * such a mask layer is that mask and not the image (CSS Masking 1, 7.1).
   * Null where the fragment names no `<mask>`. An image is never changed
   * once it is read, so this is worked out once.
   */
  maskNamed(): { mask: Element; ids: Map<string, Element> } | null {
    if (this._maskNamed !== undefined) return this._maskNamed;
    const target = this._target;
    if (!target || localName(target.name) !== 'mask') {
      return (this._maskNamed = null);
    }
    const ids = new Map<string, Element>();
    // in document order, the first of an id taking it
    const stack: ChildNode[] = [...documentOf(this._root).children].reverse();
    for (let at = stack.pop(); at; at = stack.pop()) {
      if (at.type !== 'tag') continue;
      const el = at as Element;
      const id = el.attribs.id;
      if (id && !ids.has(id)) ids.set(id, el);
      for (let i = el.children.length - 1; i >= 0; i -= 1) {
        stack.push(el.children[i]);
      }
    }
    return (this._maskNamed = { mask: target, ids });
  }

  /** Whether an image's document has an `env()` or a `currentcolor` in it,
   *  which is all a parameter can change. */
  readsParameters = false;

  /** The parameters it is shown with (`withParameters`). */
  private _linked: ReadonlyMap<string, string> | null = null;
  private _withParameters: Map<string, SvgDrawing> | null = null;

  /**
   * An SVG image as an element shows it with the parameters it hands it
   * (CSS Linked Parameters 1): a drawing of its own over the one document,
   * so that two elements with one image and other parameters each draw
   * theirs, and a raster kept of one is never the other's.
   */
  withParameters(parameters: ReadonlyMap<string, string> | null): SvgDrawing {
    if (!parameters || !this._standalone || !this.readsParameters) return this;
    const key = JSON.stringify([...parameters]);
    const made = (this._withParameters ??= new Map());
    let drawing = made.get(key);
    // the one shown last is the last to go
    if (drawing) made.delete(key);
    else {
      drawing = new SvgDrawing(this._root, this.intrinsics, true, this._target);
      drawing._linked = parameters;
      drawing.shownAt = this.shownAt;
      drawing.markup = this.markup;
      drawing.objects = this.objects;
      drawing._families = this._families;
      for (const [url, nested] of this.nested) drawing.nested.set(url, nested);
      if (made.size >= PARAMETERS_KEPT) {
        made.delete(made.keys().next().value!);
      }
    }
    made.set(key, drawing);
    return drawing;
  }

  private _luminance: SvgDrawing | null = null;

  /**
   * The image as a luminance mask layer takes it (CSS Masking 1, 7.3):
   * white, at the luminance times the alpha of what it draws. A drawing of
   * its own, whose root holds what this one's does in a `<mask>`, which
   * `SvgView` composites as a luminance mask, over a white rectangle the
   * size of its viewport. Itself for a drawing in the document, or one
   * shown through a fragment's view.
   */
  luminance(): SvgDrawing {
    if (!this._standalone || this._target) return this;
    if (this._luminance) return this._luminance;
    const root = this._root;
    const box = viewBoxOf(root);
    const region: Record<string, string> = box
      ? {
          x: String(box[0]),
          y: String(box[1]),
          width: String(box[2]),
          height: String(box[3]),
        }
      : { x: '0', y: '0', width: '100%', height: '100%' };
    // an id the image is unlikely to have: a space, as a copy's has
    // (`CLIP_COPY`), would end the `url()` that names it
    const id = '-rx-luminance';
    const mask = new Element('mask', {
      id,
      maskUnits: 'userSpaceOnUse',
      ...region,
    });
    for (const child of root.children) {
      const copy = cloneNode(child, true);
      copy.parent = mask;
      mask.children.push(copy);
    }
    const ground = new Element('rect', {
      ...region,
      fill: 'white',
      mask: `url(#${id})`,
    });
    const top = new Element(root.name, { ...root.attribs }, [mask, ground]);
    mask.parent = top;
    ground.parent = top;
    mask.prev = null;
    mask.next = ground;
    ground.prev = mask;
    for (let i = 0; i < mask.children.length; i += 1) {
      mask.children[i].prev = mask.children[i - 1] ?? null;
      mask.children[i].next = mask.children[i + 1] ?? null;
    }
    this._luminance = new SvgDrawing(top, this.intrinsics, true, null);
    this._luminance._linked = this._linked;
    return this._luminance;
  }

  /**
   * Draw into a rectangle — the box's content box, in device pixels —
   * clipped to it. The `viewBox`, where there is one, is fitted to it as
   * `preserveAspectRatio` says; without one a user unit is a CSS pixel,
   * which is `scale` device pixels. `color` is `currentColor`, and `fill`
   * and `stroke` the root's own where the document's styles set them (SVG
   * 2, 13.2): they are properties, which a style sheet's rule sets over
   * the presentation attribute, and what is in the drawing inherits them
   * from its root. `shapes` is what the rules give the elements inside it,
   * the same way, where they give any.
   *
   * `surface` makes what a masked element in it is drawn on, as the
   * document's own masks are (`PaintOptions.surface`): a context that is
   * not ntk's, react-x11's on macOS, has no other way to one. And `font`
   * is what its text inherits — the box's, for an inline drawing, as a
   * browser has it; an image's text starts from its own initial font.
   */
  draw(
    ctx: ClipContext,
    x: number,
    y: number,
    w: number,
    h: number,
    scale: number,
    color?: string,
    fill: string | null = null,
    stroke: string | null = null,
    shapes: ShapeStyles | null = null,
    surface: SurfaceMaker | null = null,
    font: DrawingFont | null = null,
    /** What else its root inherits from the document around it, as
     *  declarations: `stroke-width: 6px;` and the like. */
    inherited = '',
    /** What paints the HTML of its `<foreignObject>`s, where it has any
     *  the document laid out (`ForeignPainter`); none draws nothing of
     *  them. */
    foreign: ForeignPainter | null = null,
    /** What a `rem` and a `vw` in its geometry are of, the document's
     *  (`DrawingUnits`); an image's are its initial font size and the
     *  rectangle it is drawn in. */
    units: DrawingUnits | null = null,
    /** The axes it is cut to the rectangle on: an inline drawing's whose
     *  `overflow` is not `visible` there, which is every one the page says
     *  nothing of (`svg:not(:root) { overflow: hidden }`, SVG 2, 6.14). */
    cut: DrawingCut = CUT_BOTH,
    /** The colour scheme a `light-dark()` in it picks by: the box's, for an
     *  inline drawing, and for an image that of what embeds it. */
    scheme: 'light' | 'dark' = 'light',
    /** What draws its filtered elements (`FilterPainter`); none draws
     *  nothing of them. */
    filtered: FilterPainter | null = null,
    /** What draws the image layers of its elements' CSS masks
     *  (`MaskImagePainter`); none leaves them transparent. */
    images: MaskImagePainter | null = null,
    /** What draws its `<image>`s (`PicturePainter`); none draws nothing of
     *  them, as `SvgView` draws none. */
    pictures: PicturePainter | null = null,
    /** What sets its text where `SvgView` would set it otherwise
     *  (`TextPlacer`); none leaves it to that. */
    texts: TextPlacer | null = null,
  ): void {
    if (this._failed || !(w > 0 && h > 0)) return;
    // the mock backend has no path API, and SvgView draws paths
    if (!ctx.beginPath || !ctx.rect || !ctx.clip || !ctx.fill) return;
    const root = this._root;
    if (drawsNothing(root)) return;
    if (this._standalone) {
      // the root's background is the canvas's, and an image's canvas is
      // all of the rectangle, wherever its viewport and `viewBox` put the
      // drawing (CSS 2.1 14.2): an inline one's is its box's, painted by
      // the document
      const ground =
        this._ground !== undefined
          ? this._ground
          : (this._canvas ??= canvasBackground(root));
      if (ground && ctx.fillRect) {
        ctx.save();
        ctx.fillStyle = inkColor(ground, color ?? '#000000');
        ctx.fillRect(x, y, w, h);
        ctx.restore();
      }
      // An image's root fills the rectangle it is drawn into, whatever its
      // own `width` and `height` say: they are what its intrinsic size was
      // read from (`svgIntrinsics`), and the rectangle is the concrete size
      // the image was then given — a background's tile, an `<img>`'s box.
      // Blink sizes an SVG embedded as an image to its container the same
      // way. Drawn as two fifths of it, `width="40%"` left the rest of a
      // `background-size: contain` empty. An inline root's percentages are
      // its box's, already (`svgSizeHint`).
    }
    const box = viewBoxOf(root);
    // the viewport in user units, which a percentage is of
    let vw = w / scale;
    let vh = h / scale;
    // An image with no `viewBox` is laid out at its own size, along an
    // axis it has one on, and stretched to the rectangle along it, as a
    // raster image is: Blink gives it a `viewBox` of its own size that
    // `preserveAspectRatio: none` fits. Drawn at its own size, an icon of
    // `width="24" height="24"` shown 48 wide was a quarter of its box.
    // Not where a size of its own is 0, which makes no ratio: its viewport
    // is the rectangle, which a percentage is of — stretched from its 20px
    // height, a circle of `r="50%"` in one `width="0"` was a bar down its
    // box (WPT's grid-item-no-aspect-ratio-stretch-4 and 5)
    let kx = 1;
    let ky = 1;
    // a percentage is of the rectangle, and one of nothing is a size of 0
    const own = this.intrinsics;
    const width = own.width ?? percentageSize(root, 'width', vw);
    const height = own.height ?? percentageSize(root, 'height', vh);
    if (!box && this._standalone && width !== 0 && height !== 0) {
      if (width !== null && width > 0) {
        kx = vw / width;
        vw = width;
      }
      if (height !== null && height > 0) {
        ky = vh / height;
        vh = height;
      }
    }
    this._scheme = scheme;
    const paint =
      (fill === null ? '' : `fill:${fill};`) +
      (stroke === null ? '' : `stroke:${stroke};`);
    // what a length in a unit of its font, of the root's or of the
    // viewport's comes to: user units, which are CSS pixels
    const lengths: Lengths = {
      em: font && font.size >= 0 ? font.size : 16,
      rem: units?.rem ?? 16,
      vw: units?.vw ?? w / scale,
      vh: units?.vh ?? h / scale,
    };
    const view = this._viewFor(
      box ? box[2] : vw,
      box ? box[3] : vh,
      paint,
      shapes,
      inherited,
      lengths,
      images,
      box ? this._hostScale(box, w / scale, h / scale) : [kx, 0, 0, ky, 0, 0],
      texts,
      font ? `${font.family}|${font.size}|${font.weight}|${font.style}` : '',
      ctx.scalesText !== true,
      color ?? '#000000',
    );
    if (!view) return;
    ctx.save();
    // the view draws on the context lent, which counts its saves and keeps
    // its alpha
    const lent = lend(ctx);
    const outer = lent.open;
    const outerAlpha = lent.alpha;
    lent.open = 0;
    lent.alpha = alphaOf(ctx);
    try {
      if (cut.x && cut.y) {
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
      } else if (cut.x || cut.y) {
        // cut on one axis, and as far as it reaches on the other
        const r = this.reach(x, y, w, h, scale, shapes, lengths.em);
        const x1 = cut.x || !r ? x : Math.min(x, Math.floor(r.x) - 1);
        const y1 = cut.y || !r ? y : Math.min(y, Math.floor(r.y) - 1);
        const x2 = cut.x || !r ? x + w : Math.max(x + w, r.x + r.width + 1);
        const y2 = cut.y || !r ? y + h : Math.max(y + h, r.y + r.height + 1);
        ctx.beginPath();
        ctx.rect(x1, y1, x2 - x1, y2 - y1);
        ctx.clip();
      }
      // what a page zoomed it by and moved it (`currentScale`)
      const [zoom, tx, ty] = VIEW_ZOOMS.get(root) ?? [1, 0, 0];
      const zx = tx * scale;
      const zy = ty * scale;
      const opts: ViewOptions = {};
      if (color) opts.color = color;
      if (surface) opts.surface = surface;
      if (font) opts.font = font;
      const maskImages = images && shapesMaskImage(shapes) ? images : null;
      if (foreign || this.filteredWith(shapes) || maskImages || pictures) {
        // what is handed over is the tree's: a copy, where it was copied;
        // and an object that stands for a filtered element draws it
        const handed = (
          node: Element,
          on: ClipContext,
          object: ForeignBox,
        ): void => {
          const image = MASK_IMAGES.get(node);
          if (image) {
            maskImages?.(image, on);
            return;
          }
          const picture = IMAGE_STANDS.get(node);
          if (picture) {
            pictures?.(picture, on, object);
            return;
          }
          const job = FILTER_JOBS.get(node);
          if (job) {
            if (filtered && job.solo) {
              filtered(
                job,
                on,
                (to) => this._drawSolo(job, to, opts),
                (id, to) => this._drawSolo(job, to, opts, id),
              );
            } else if (!job.list.length) {
              // one that only blends, where nothing composites it: an SVG
              // image's, which is a group of its own over nothing
              this._drawSolo(job, on, opts);
            }
            return;
          }
          foreign?.(
            FOREIGN_COPIES.get(node) ?? node,
            on,
            object,
            on !== lent.ctx,
          );
        };
        opts.foreignObject = handed;
      }
      if (!box) {
        // the viewport it has here and not the one its attributes say, of
        // 300 by 150 where they say nothing: what a clip or a mask draws
        // through is cut to it, and a drawing that fills its window had
        // everything so cut stop 150 down
        view.naturalWidth = vw;
        view.naturalHeight = vh;
        view.draw(
          lent.ctx,
          x + zx,
          y + zy,
          vw * scale * kx * zoom,
          vh * scale * ky * zoom,
          opts,
        );
      } else {
        const [lw, lh] = this._laid ?? [w, h];
        const fit = (this._fit ?? svgAttr(root, 'preserveAspectRatio') ?? '')
          .trim()
          .split(/\s+/);
        if (fit[0] === 'defer') fit.shift();
        if (fit[0] === 'none') {
          view.draw(lent.ctx, x + zx, y + zy, w * zoom, h * zoom, opts);
        } else {
          const align = ALIGN.exec(fit[0] ?? '') ?? ['xMidYMid', 'Mid', 'Mid'];
          const sx = lw / box[2];
          const sy = lh / box[3];
          const s = fit[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
          const dw = (box[2] * s * w) / lw;
          const dh = (box[3] * s * h) / lh;
          view.draw(
            lent.ctx,
            x + zx + (w - dw) * AT[align[1]] * zoom,
            y + zy + (h - dh) * AT[align[2]] * zoom,
            dw * zoom,
            dh * zoom,
            opts,
          );
        }
      }
    } catch {
      // a drawing ntk cannot read is left undrawn, once, rather than thrown
      // out of paint on every frame, where nothing could catch it
      this._failed = true;
    } finally {
      // what the drawing saved and did not restore, before this one's own
      // save — which the restore after it would otherwise have taken, and
      // this one's clip been left on the window's context (`lend`)
      for (; lent.open > 0; lent.open -= 1) ctx.restore();
      lent.open = outer;
      lent.alpha = outerAlpha;
      ctx.restore();
    }
  }

  /** Whether a stroke in it, drawn with `shapes`, does not scale. */
  private _unscaled(shapes: ShapeStyles | null): boolean {
    this._nonScaling ??= strokesUnscaled(this._root);
    return this._nonScaling || !!shapes?.key.includes('non-scaling-stroke');
  }

  /** What a user unit of the root comes to in the host coordinate space,
   *  fitted by its `viewBox` into a viewport `w` by `h` CSS pixels. */
  private _hostScale(
    box: [number, number, number, number],
    w: number,
    h: number,
  ): Matrix {
    return (
      svgTransform(
        fitTransform(
          box,
          0,
          0,
          w,
          h,
          this._fit ?? svgAttr(this._root, 'preserveAspectRatio'),
        ),
      ) ?? [1, 0, 0, 1, 0, 0]
    );
  }

  /** The stretch of an SVG image's animations its URL's `t=` names. */
  shownAt: readonly [number, number] | null = null;
  private _smil: SmilImage | null | undefined;

  /** An SVG image's animations (`SmilImage`), which its own clock runs as
   *  it is drawn: null for an image with none, and for a drawing in the
   *  document, whose SMIL is the page's scripts' and drawn at rest. */
  get animation(): SmilImage | null {
    if (this._smil === undefined) {
      this._smil =
        this._standalone && holdsAnimations(this._root)
          ? new SmilImage(this._root, this.shownAt)
          : null;
    }
    return this._smil;
  }

  /** Whether it names a `<filter>` for one of its elements, which is drawn
   *  from pixels read back: no raster can be kept of it. */
  get hasFilters(): boolean {
    return (this._filters ??=
      holdsFilters(this._root) && drawsForeignObjects());
  }

  /** Whether it is filtered drawn with `shapes`, whose rules may give an
   *  element a `filter` no attribute of the drawing's names. */
  filteredWith(shapes: ShapeStyles | null): boolean {
    return this.hasFilters || (shapesFilter(shapes) && drawsForeignObjects());
  }

  /**
   * Whether it draws something where its root is hidden: an element that is
   * `visible` again, which `visibility` lets be, or one with a filter,
   * whose result is drawn whether its source is or not.
   */
  drawsHidden(shapes: ShapeStyles | null): boolean {
    if (this.filteredWith(shapes)) return true;
    if (shapes) {
      for (const own of shapes.of.values()) {
        if (own.visibility === 'visible') return true;
      }
    }
    const generation = treeGeneration();
    if (this._shownAt !== generation) {
      this._shownAt = generation;
      this._shown = holdsVisible(this._root);
    }
    return this._shown;
  }
  private _shownAt = -1;
  private _shown = false;

  /** A filtered element drawn alone, unfiltered, on `ctx` in the user space
   *  its object is drawn in, which the caller has set on it. */
  private _drawSolo(
    job: DrawingFilter,
    ctx: unknown,
    opts: ViewOptions,
    /** The id of what an `feImage` names, to draw that instead. */
    image?: string,
  ): void {
    const View = svgViewClass();
    if (!View || !job.solo) return;
    let view: SvgViewLike | undefined;
    if (image === undefined) {
      if (!job.view) {
        job.view = new View(null);
        job.view.setSvgDom(job.solo);
      }
      view = job.view;
    } else {
      const tree = job.images.get(image);
      if (!tree) return;
      job.imageViews ??= new Map();
      view = job.imageViews.get(image);
      if (!view) {
        view = new View(null);
        view.setSvgDom(tree);
        job.imageViews.set(image, view);
      }
    }
    const [vw, vh] = job.viewport;
    view.naturalWidth = vw;
    view.naturalHeight = vh;
    try {
      view.draw(ctx, 0, 0, vw, vh, opts);
    } catch {
      // what ntk cannot draw of it is nothing
    }
  }

  /**
   * The rectangle around what the drawing paints, drawn into `x`, `y`, `w`
   * and `h` as `draw` draws it, or null where it paints nothing
   * (`drawingReach`): past the rectangle where its shapes reach outside its
   * viewport, which an inline drawing whose `overflow` is `visible` shows.
   * A flow editor draws each edge in an `<svg>` of the default size, 300 by
   * 150, at the corner of its graph, and the edge wherever it goes. `em` is
   * its root's font size, in user units. Worked out again once more of a
   * streamed drawing has arrived, or for another viewport or other rules.
   */
  reach(
    x: number,
    y: number,
    w: number,
    h: number,
    scale: number,
    shapes: ShapeStyles | null,
    em: number,
  ): { x: number; y: number; width: number; height: number } | null {
    if (this._failed || !(w > 0 && h > 0)) return null;
    const root = this._root;
    if (drawsNothing(root)) return null;
    const box = viewBoxOf(root);
    const vw = box ? box[2] : w / scale;
    const vh = box ? box[3] : h / scale;
    // a stroke that does not scale reaches as far as its size on the screen
    // takes it, so by the size the drawing is drawn at
    const host =
      box && this._unscaled(shapes)
        ? this._hostScale(box, w / scale, h / scale)
        : null;
    const key = `${vw}x${vh}|${em}|${host?.join(' ') ?? ''}|${shapes?.key ?? ''}|${foreignInks}`;
    let kept = this._reached;
    if (!kept || kept.key !== key || moved(kept.end)) {
      const lengths: Lengths = { em, rem: 16, vw: w / scale, vh: h / scale };
      const named: Named = new Map();
      const edges = drawingReach(
        root,
        [vw, vh],
        lengths,
        shapes?.of ?? null,
        named,
        host,
      );
      noteNamed(root, named);
      kept = { key, end: endOf(root), edges, outside: named.size > 0 };
      this._reached = kept;
    }
    const e = kept.edges;
    if (!e) return null;
    // where a user unit is drawn, as `draw` fits the drawing in
    const fit = box
      ? svgTransform(
          fitTransform(box, x, y, w, h, svgAttr(root, 'preserveAspectRatio')),
        )
      : null;
    return mapRect(
      fit ?? [scale, 0, 0, scale, x, y],
      e.x1,
      e.y1,
      e.x2 - e.x1,
      e.y2 - e.y1,
    );
  }

  /**
   * What a raster of the drawing `w` by `h` device pixels is kept by
   * (`PaintOptions.drawingKept`), from the arguments `draw` is handed: all it
   * is set from, as text, or null where no raster can stand for it. By what
   * the drawing says and not by the drawing, since a `refresh()` that changes
   * one makes it again (`inlineDrawing`), and one that says nothing makes
   * them all; and so the same icon on every row of a list is one raster.
   * **Anything new `draw` reads joins this key.** No text
   * is set in a drawing that has a key (`drawnFrom`), which leaves of its
   * font only the size an `em` in it is of.
   */
  keptAs(
    w: number,
    h: number,
    scale: number,
    color: string,
    fill: string | null,
    stroke: string | null,
    shapes: ShapeStyles | null,
    em: number,
    inherited: string,
    units: DrawingUnits | null,
    scheme: 'light' | 'dark' = 'light',
  ): string | null {
    if (this._failed || !(w > 0 && h > 0)) return null;
    if (!this._from || this._from.ends.some(moved)) {
      this._from = drawnFrom(this._root);
      this._animates =
        !this._standalone &&
        (holdsAnimations(this._root) || usesAnimated(this._root));
    }
    const from = this._from;
    // a rule may name what is outside the drawing, which no key here holds
    if (!from.source || shapes?.key.includes('url(')) return null;
    // and what the page's SMIL set is in none of what it says: asked of the
    // tree and not of the last draw, since a drawing told of a change is made
    // again, and one drawn by nobody yet found the raster of another moment
    // of its animations, which it showed for good (WPT's
    // animateMotion-animated-line); nor how far a page zoomed it
    if (this._animates || VIEW_ZOOMS.has(this._root)) return null;
    let key =
      `inline|${from.source}|${w}x${h}|${scale}|${color}|${fill}|${stroke}` +
      `|${em}|${inherited}|${scheme}|${shapes?.key ?? ''}`;
    if (from.units) key += `|${units?.rem}|${units?.vw}|${units?.vh}`;
    return key;
  }

  /**
   * Whether anything it holds was read from outside its root, or is what
   * could not be read: what it names by an id, or looked for and did not
   * find, which a change to anything in the document can change and no
   * record of it says (`inlineDrawing`). One that failed may have failed
   * before it found out, and what it failed on may be out there.
   */
  get readsOutside(): boolean {
    return (
      this._failed ||
      this._seenEnds.length > 1 ||
      this._missingAt !== undefined ||
      (this._from !== undefined && this._from.ends.length > 1) ||
      this._reached?.outside === true
    );
  }

  /**
   * Whether the drawing sets text: glyphs, which a context that does not
   * scale text with its transform — ntk's — sets level whatever turns the
   * box the drawing is in. Asked again once more of a streamed drawing has
   * arrived.
   */
  hasText(): boolean {
    if (this._text === null || !this._textEnd || moved(this._textEnd)) {
      this._text = holdsText(this._root);
      this._textEnd = endOf(this._root);
    }
    return this._text;
  }

  /** Whether it is paths and gradients alone, which a context draws through
   *  any matrix from what they are: no text, no picture, and nothing drawn on
   *  a surface of its own first. */
  pathsAlone(): boolean {
    return (this._paths ??=
      !holdsAny(this._root, NOT_PATHS) &&
      !this.hasFilters &&
      !/filter|mask/i.test(styleText(this._root)));
  }

  /**
   * Its `<foreignObject>`s, in its order (`foreignObjectsUnder`): what the
   * box tree builds the HTML of. Looked for again once more of a streamed
   * drawing has arrived; for most drawings, none.
   */
  foreignObjects(): readonly Element[] {
    if (!this._foreign || !this._foreignEnd || moved(this._foreignEnd)) {
      this._foreign = foreignObjectsUnder(this._root);
      this._foreignEnd = endOf(this._root);
    }
    return this._foreign;
  }

  /**
   * Draw an SVG image — an `<img>`'s, a background's, a list marker's — as
   * `draw` does, painted as its own style sheets say. An image is a
   * document of its own: no rule of the page's reaches into it, and its
   * `color` is not the page's. What its `<style>` elements say is given
   * its elements as the page's rules are given a drawing inline, and its
   * root its `color`, `fill` and `stroke`, which an inline root has from
   * its box. `scheme` is the colour scheme of the element that embeds it:
   * what `prefers-color-scheme` answers inside it, as Chrome has it.
   */
  drawImage(
    ctx: ClipContext,
    x: number,
    y: number,
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark' = 'light',
    surface: SurfaceMaker | null = null,
    /** The `preserveAspectRatio` it is fitted by in place of its root's:
     *  an SVG `<image>`'s (SVG 2, 12.3.2). */
    fit: string | null = null,
    /** What draws its filtered elements (`FilterPainter`), as an inline
     *  drawing's are drawn; none draws nothing of them. */
    filtered: FilterPainter | null = null,
    /** The size it is laid out at, where `w` by `h` is that on the pixel
     *  grid: its `viewBox` is fitted into the first and stretched to the
     *  second. Fitted into the second, a sheet of 800 by 20 shown 804 by
     *  20.1 was 804 by 20 and stood 2 pixels in from its edge (WPT's
     *  sprite-sheet-fractional-size). */
    laid: readonly [number, number] | null = null,
  ): void {
    if (this._failed || !(w > 0 && h > 0)) return;
    const own = this._ownPaint(w, h, scale, scheme);
    this._fit = fit;
    this._ground = own ? own.background : undefined;
    this._laid = laid && laid[0] > 0 && laid[1] > 0 ? laid : null;
    try {
      this._drawOwn(ctx, x, y, w, h, scale, scheme, surface, own, filtered);
    } finally {
      this._fit = null;
      this._ground = undefined;
      this._laid = null;
    }
  }

  /** Whether, drawn as an image `w` by `h` at `scale` in `scheme`, it has
   *  an element a `filter` reaches, its attributes' or its own sheets'.
   *  Such an image is drawn through a `FilterPainter`, which lands what it
   *  filters a paint later, so no raster of it can be kept. */
  /** Whether what it draws as an image blends inside it: an image is
   *  composited as one isolated group (CSS Compositing 1, 3.2), so what
   *  blends in it meets the image and not the page behind it. */
  blendsAsImage(
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark',
  ): boolean {
    const own = this._ownPaint(w, h, scale, scheme);
    return blendsUnder(this._root, this.given?.of ?? own?.shapes?.of ?? null);
  }

  filteredAsImage(
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark',
  ): boolean {
    if (this.hasFilters) return true;
    const own = this._ownPaint(w, h, scale, scheme);
    return this.filteredWith(this.given ?? own?.shapes ?? null);
  }

  private _drawOwn(
    ctx: ClipContext,
    x: number,
    y: number,
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark',
    surface: SurfaceMaker | null,
    own: ImagePaint | null,
    filtered: FilterPainter | null = null,
  ): void {
    this.draw(
      ctx,
      x,
      y,
      w,
      h,
      scale,
      own?.color,
      own?.fill ?? null,
      own?.stroke ?? null,
      // a drawing made of the document's elements has no sheets of its own,
      // and what the document's rules give them is what it is drawn with
      this.given ?? own?.shapes ?? null,
      surface,
      own?.font ?? null,
      own?.inherited ?? '',
      this.objects?.() ?? null,
      null,
      CUT_BOTH,
      scheme,
      filtered,
      null,
      this.nested.size ? this._nestedPainter : null,
    );
  }

  /**
   * The pictures of an SVG image's own `<image>`s, by their `data:` URL,
   * which the image's store decoded before the image was in (`nestedImages`
   * in resources.ts): an image's document loads nothing else, and nothing
   * it loads comes later, so it is drawn whole or not at all.
   */
  readonly nested = new Map<string, NestedImage>();

  /**
   * An image's markup where it holds HTML in a `<foreignObject>`, or text
   * and an `@font-face` to set it in (`setFamilies`), and what
   * draws that HTML into it: a view of the image as the document it is
   * (`HtmlViewNode._imageDocument`), made as the image comes in, which only
   * the document that asked for it can make. None draws nothing of it.
   */
  markup: string | null = null;
  objects: (() => ForeignPainter | null) | null = null;

  /** The `data:` URLs its `<image>`s name (`nestedImageUrls`). */
  nestedUrls(): string[] {
    return nestedImageUrls(this._root);
  }

  /** What draws an SVG image's `<image>`s (`PicturePainter`): the picture
   *  its `href` names, fitted into its stand as its `preserveAspectRatio`
   *  says, as the document draws an inline drawing's (`drawingImagePainter`
   *  in paint.ts). One whose picture is not among `nested` draws nothing. */
  private readonly _nestedPainter: PicturePainter = (picture, on, object) => {
    const nested = this.nested.get(nestedImageUrl(picture.element) ?? '');
    if (!nested) return;
    const placed = svgImagePlace(picture, object, nested.size);
    if (!placed) return;
    const [dx, dy, dw, dh, clip] = placed;
    const ctx = on as ClipContext & {
      save?(): void;
      restore?(): void;
      beginPath?(): void;
      rect?(x: number, y: number, w: number, h: number): void;
      clip?(): void;
      drawImage?: unknown;
    };
    ctx.save?.();
    try {
      if (clip && ctx.beginPath && ctx.rect && ctx.clip) {
        ctx.beginPath();
        ctx.rect(object.x, object.y, placed[5], placed[6]);
        ctx.clip();
      }
      if (nested.image instanceof SvgDrawing) {
        nested.image.drawImage(ctx, dx, dy, dw, dh, 1, 'light', null, 'none');
      } else if (ctx.drawImage) {
        drawImageSized(ctx as never, nested.image, dx, dy, dw, dh);
      }
    } finally {
      ctx.restore?.();
    }
  };

  /**
   * The `filter` an image's root has (Filter Effects 1, 5: it applies to
   * an SVG image's root as to any element), drawn `w` by `h` device
   * pixels: what it is drawn through (`drawSvg`). Null for none.
   */
  rootFilter(
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark' = 'light',
  ): FilterFunction[] | null {
    if (this._failed || !(w > 0 && h > 0)) return null;
    return this._ownPaint(w, h, scale, scheme)?.filter ?? null;
  }

  /** The families an image's own `@font-face`s name (`setFamilies`). */
  private _families: FontFamilies | null = null;

  /** Has an image's text set in the families its own sheets load, as they
   *  are now, `w` by `h` device pixels at `scale`: styled again, which wants
   *  the faces its text is in, in either colour scheme. */
  setFamilies(
    families: FontFamilies,
    w: number,
    h: number,
    scale: number,
  ): void {
    this._families = families;
    this._cascades.clear();
    this._withParameters = null;
    this._ownPaint(w, h, scale, 'light');
    this._ownPaint(w, h, scale, 'dark');
  }

  /** The text an image holds, which a face's range is asked by. */
  get text(): string {
    return textContent(this._root);
  }

  /** What an image's own style sheets give it, drawn `w` by `h` device
   *  pixels, or null where it has none. */
  private _ownPaint(
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark',
  ): ImagePaint | null {
    if (!this._linked) return this._ownPaintNow(w, h, scale, scheme);
    return withLinked(this._linked, () =>
      this._ownPaintNow(w, h, scale, scheme),
    );
  }

  private _ownPaintNow(
    w: number,
    h: number,
    scale: number,
    scheme: 'light' | 'dark',
  ): ImagePaint | null {
    const sheets = (this._sheets ??= ownSheets(this._root));
    // with no sheets of its own, a `var()` in its attributes can only be
    // one a `style` in it sets, or has a fallback, and is still read here
    if (!sheets.length) {
      const root = this._root;
      this._vars ??= drawingVars(root, (id) =>
        elementById(documentOf(root), id),
      );
      // nor where its root's own style names no filter
      this._rootFiltered ??= /filter/i.test(root.attribs.style ?? '');
      if (!this._vars && !this._rootFiltered && !this._linked?.has('color'))
        return null;
    }
    const made = `${scheme}|${scale}`;
    let entry = this._cascades.get(made);
    if (!entry) {
      const cascade = new Cascade(
        sheets,
        imageLook(scheme, scale, this._linked?.get('color')),
        w,
        h,
        scale,
        null,
        null,
        null,
        this._families,
        this._root,
        this._target,
      );
      entry = { cascade, own: new Map() };
      this._cascades.set(made, entry);
    }
    const { cascade, own } = entry;
    // An image's viewport is the rectangle it is drawn in, which is what a
    // `@media (min-width)` in it, or a `vw`, is of: the answer is kept by
    // that size only where a sheet asks.
    const sized =
      cascade.breakpoints.length > 0 ||
      cascade.readsViewportWidth ||
      cascade.readsViewportHeight;
    const key = sized ? `${w}x${h}` : '';
    const kept = own.get(key);
    if (kept !== undefined) return kept;
    cascade.viewportWidth = w;
    cascade.viewportHeight = h;
    let paint: ImagePaint | null = null;
    try {
      const root = this._root;
      const style = cascade.styleFor(root, cascade.initial, false);
      const ink = (value: string | null): string | null =>
        value === null || value === 'currentColor' || value === 'none'
          ? value
          : inkColor(value, style.color);
      paint = {
        color: style.color,
        background:
          style.backgroundColor && !isTransparent(style.backgroundColor)
            ? style.backgroundColor
            : null,
        fill: ink(style.fill),
        stroke: ink(style.stroke),
        shapes: cascade.shapeStyles(root, style),
        filter: style.filter,
        font: fontOfRoot(style, cascade.initial, scale),
        inherited: svgInherited(style),
      };
    } catch {
      // a sheet this cannot read leaves the image as its attributes draw it
    }
    // a background drawn at many sizes keeps a few of them
    if (own.size >= 8) own.clear();
    own.set(key, paint);
    return paint;
  }

  private _viewFor(
    width: number,
    height: number,
    /** The root's `fill` and `stroke` as declarations, or none. */
    paint = '',
    shapes: ShapeStyles | null = null,
    /** What else the root inherits, as declarations (`draw`). */
    inherited = '',
    lengths: Lengths = DEFAULT_LENGTHS,
    /** What says which of its masks' images came to nothing. */
    images: MaskImagePainter | null = null,
    /** The matrix from the root's user space to the host's (`copyTree`). */
    host: Matrix | null = null,
    /** What sets its text (`draw`), the font it inherits, and whether the
     *  context sets glyphs level whatever its matrix. */
    texts: TextPlacer | null = null,
    font = '',
    outlines = false,
    /** What `currentcolor` is at the root. */
    ink = '#000000',
  ): SvgViewLike | null {
    const root = this._root;
    const isFailed = images?.failed;
    const failed = isFailed
      ? maskImageUrls(shapes).filter((url) => isFailed(url))
      : [];
    const count = root.children.length;
    // more of the document has arrived since a `<use>` found nothing, or
    // more of what the tree was read from: the drawing, a group in it, or
    // a symbol outside it that a chunk ended halfway through
    const arrived =
      (this._missingAt !== undefined &&
        lastNode(documentOf(root)) !== this._missingAt) ||
      this._seenEnds.some(moved);
    const grown = count !== this._seen || arrived;
    if (grown || this._lengths === null) {
      this._lengths = lengthsToWorkOut(root);
      this._uses = needsExpanding(root);
      this._outside = refersOutside(root) || spacedUnder(root);
      this._colours = coloursToWorkOut(root);
      this._badPaths = pathsToCut(root);
      this._contents = holdsContents(root);
      this._extensions = extensionsHeld(root) && drawsForeignObjects();
      this._hiddenObjects = hiddenObjects(root);
      this._pageSmil =
        !this._standalone &&
        (holdsAnimations(root) || (this._uses && usesAnimated(root)));
      this._servers = serversToRead(root);
      this._filters = holdsFilters(root) && drawsForeignObjects();
      this._images = holdsImages(root) && drawsForeignObjects();
      this._nonScaling = strokesUnscaled(root);
      this._texts = holdsText(root);
      this._orders = ordersPaint(root);
      this._nestedAuto = scrollsNested(root);
      this._shadows = this._texts && castsShadows(root);
      this._textStrokes = this._texts && strokesText(root, false);
      this._inks = readsInk(root);
    }
    const setter = this._texts ? texts : null;
    const unscaled = this._unscaled(shapes) ? host : null;
    // a filter's percentages in user space are of the viewport too
    const sized =
      this._lengths ||
      this._uses ||
      this._servers ||
      placesByPercent(shapes) ||
      !!unscaled ||
      this.filteredWith(shapes);
    // and, for a drawing with lengths to work out, what they are of
    const viewport =
      (!sized
        ? ''
        : this._lengths || this._servers
          ? `${width}x${height}|${lengths.em}|${lengths.rem}|${lengths.vw}x${lengths.vh}`
          : `${width}x${height}`) + (unscaled ? `|${unscaled.join(' ')}` : '');
    const scheme = this._colours ? this._scheme : null;
    const inked = this._inks || !!shapes?.key.includes('color-interpolation');
    const orders = this._orders || !!shapes?.key.includes('paint-order');
    const shadows =
      this._shadows ||
      (!!this._texts &&
        (!!shapes?.key.includes('text-shadow') ||
          inherited.includes('text-shadow')));
    const strokes =
      this._textStrokes ||
      (!!this._texts &&
        (!!shapes?.key.includes('stroke') || paint.includes('stroke')));
    // what its animations set now, where an image's run (`SmilImage`)
    const smil = this._smil ?? null;
    // or, in the document, what the page's SMIL set (`ANIMATED`)
    const pageSmil = this._pageSmil ? animatedGeneration : null;
    const painted = `${paint}|${inherited}|${scheme}|${shapes?.key ?? ''}|${failed.join(' ')}|${smil?.version ?? ''}|${pageSmil ?? ''}|${inked || shadows ? ink : ''}${setter ? `|${setter.key}|${font}|${outlines}` : ''}`;
    if (
      this._view &&
      !grown &&
      viewport === this._seenViewport &&
      painted === this._seenPaint
    ) {
      return this._view;
    }
    const View = svgViewClass();
    if (!View) {
      this._failed = true;
      return null;
    }
    try {
      const view = this._view ?? new View(null);
      const named: Named = new Map();
      const placed = setter && placedTexts(root, setter, outlines, strokes);
      const tree =
        sized ||
        shapes ||
        this._outside ||
        this._colours ||
        this._badPaths ||
        this._contents ||
        this._extensions ||
        this._hiddenObjects ||
        this._servers ||
        this._images ||
        this.filteredWith(shapes) ||
        smil ||
        pageSmil !== null ||
        placed ||
        inked ||
        orders ||
        this._nestedAuto ||
        shadows ||
        root.name.includes(':')
          ? copyTree(
              root,
              sized ? [width, height] : null,
              named,
              shapes,
              lengths,
              scheme,
              failed.length ? new Set(failed) : null,
              !!smil || pageSmil !== null,
              unscaled,
              placed,
              ink,
              orders,
              shadows,
              paint + inherited,
            )
          : root;
      noteNamed(root, named);
      const handed =
        paint || inherited ? withPaint(tree, paint, inherited) : tree;
      // an inline root's `transform` is its box's (`presentationHints`),
      // which the document draws it through: drawn again here, it was
      // twice over
      view.setSvgDom(
        this._standalone || handed.attribs.transform === undefined
          ? handed
          : withoutTransform(handed),
      );
      for (const job of TREE_JOBS.get(tree) ?? []) {
        if (job.solo && (paint || inherited)) {
          job.solo = withPaint(job.solo, paint, inherited);
        }
        job.view = undefined;
        job.imageViews = undefined;
      }
      const ends = [endOf(root)];
      let missing = false;
      for (const el of named.values()) {
        if (el) ends.push(endOf(el));
        else missing = true;
      }
      this._missingAt = missing ? lastNode(documentOf(root)) : undefined;
      this._view = view;
      this._seen = count;
      this._seenEnds = ends;
      this._seenViewport = viewport;
      this._seenPaint = painted;
      return view;
    } catch {
      this._failed = true;
      return null;
    }
  }
}

/** How a drawing's texts are set, each asked of once a copy, and what it is
 *  asked of (`TextPlacer`). */
interface PlacedTexts {
  of(text: Element): ReturnType<TextPlacer['place']>;
  /** Null for a context that turns glyphs with its matrix. */
  outline: TextPlacer['outline'] | null;
  /** One's characters and the outlines they are stroked by, which
   *  `SvgView` strokes none of. */
  stroked(text: Element): readonly PlacedChar[];
  glyphs: TextPlacer['outline'];
}

/** A drawing's texts as they are placed, or null where it holds none that
 *  `SvgView` would set otherwise. */
function placedTexts(
  root: Element,
  texts: TextPlacer,
  outlines: boolean,
  /** Whether a text in it may be stroked. */
  strokes: boolean,
): PlacedTexts | null {
  const kept = new Map<Element, ReturnType<TextPlacer['place']>>();
  const of = (text: Element): ReturnType<TextPlacer['place']> => {
    let found = kept.get(text);
    if (found === undefined)
      kept.set(text, (found = texts.place(text, outlines)));
    return found;
  };
  let any = false;
  const walk = (el: Element): void => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const c = child as Element;
      if (localName(c.name) === 'text') any = !!of(c) || any;
      // and what a `<use>` names, wherever that is
      else if (localName(c.name) === 'use') any = true;
      else walk(c);
    }
  };
  walk(root);
  return any || strokes
    ? {
        of,
        stroked: (text) =>
          (of(text) ?? texts.place(text, outlines, true))?.chars ?? [],
        glyphs: (el, text) => texts.outline(el, text),
        outline: outlines ? (el, text) => texts.outline(el, text) : null,
      }
    : null;
}

/** What `keptAs` keeps a drawing's raster by, of what it says itself. */
interface DrawnFrom {
  /** The number of its text (`sourceNumber`), the same for two drawings
   *  that say the same; 0 where no raster can stand for it. */
  source: number;
  /** Whether a `rem` or a `vw` may be in what it is drawn from. */
  units: boolean;
  /** Where each part of it ended: more of a stream, and it is read again. */
  ends: End[];
}

/** Every text drawings were drawn from, by a number for it, the same while
 *  the text is here: what a key is built from at each paint of each
 *  drawing, where the text itself would be hashed again each time. */
const SOURCES = new Map<string, number>();
let sourceChars = 0;
let sources = 0;

/** How much text `SOURCES` holds before it is forgotten wholesale: a
 *  drawing read after that has a new number, and its raster is made again. */
const SOURCES_KEPT = 8 * 1024 * 1024;

function sourceNumber(text: string): number {
  let n = SOURCES.get(text);
  if (n === undefined) {
    sourceChars += text.length;
    if (sourceChars > SOURCES_KEPT) {
      SOURCES.clear();
      sourceChars = text.length;
    }
    n = ++sources;
    SOURCES.set(text, n);
  }
  return n;
}

/**
 * What a drawing says, for a raster of it (`keptAs`): its elements, their
 * attributes and how they nest, and those of each element outside it that
 * it names — by a `<use>`, an icon sprite's, or by a `url(#…)` (`copyTree`)
 * — and of what those name. Two drawings that come to one text draw the
 * same. No raster stands for a drawing that sets text, which a face arriving
 * would set anew, or has a `<foreignObject>`, whose HTML no text here holds,
 * or names what the document does not have: a stream may bring it, and it
 * is read again when the document moves on.
 */
function drawnFrom(root: Element): DrawnFrom {
  const ends = [endOf(root)];
  const pending = [root];
  const seen = new Set(pending);
  const named: Named = new Map();
  let ids: Map<string, Element> | null = null;
  let text = '';
  let refused = false;
  const name = (id: string): void => {
    ids ??= idsUnder(root);
    if (ids.has(id) || root.attribs.id === id) return;
    const top = documentOf(root);
    const target = elementById(top, id);
    named.set(id, target);
    if (!target) {
      refused = true;
      ends.push(endOf(top));
    } else if (!seen.has(target)) {
      seen.add(target);
      pending.push(target);
      ends.push(endOf(target));
    }
  };
  /** An element of another document, what it names found among `ids`. */
  const readIn = (
    el: Element,
    ids: Map<string, Element>,
    /** The URL of its document. */
    from: string,
  ): void => {
    const local = localName(el.name);
    if (local === 'text' || local === 'foreignobject' || local === 'image') {
      refused = true;
      return;
    }
    text += `<${el.name}`;
    for (const attr in el.attribs) text += `\0${attr}\0${el.attribs[attr]}`;
    urlIds(el.name, el.attribs, (id) => {
      const target = ids.get(id);
      if (target && !seen.has(target)) {
        seen.add(target);
        readIn(target, ids, from);
      }
    });
    const used = isUse(el) ? useHref(el) : null;
    const target = used !== null ? ids.get(used) : undefined;
    if (target && !seen.has(target)) {
      seen.add(target);
      readIn(target, ids, from);
    }
    const ext = used === null && isUse(el) ? externalHref(el) : null;
    if (ext) outside(urlFrom(from, ext.url), ext.id);
    for (const child of el.children) {
      if (child.type === 'tag') readIn(child as Element, ids, from);
    }
    text += '>';
  };
  /** What a `<use>` into another document draws: what that document has,
   *  which is never changed once read, and nothing until it is in, so no
   *  raster stands for one not in, and what lands reads every drawing
   *  again. */
  const outside = (url: string, id: string): void => {
    // one the document may not read draws nothing, and never will
    const doc = readableDocument(root, url);
    const target = doc?.ids().get(id);
    if (doc === undefined) refused = true;
    else if (!doc) text += `\0${url}`;
    else if (target && !seen.has(target)) {
      seen.add(target);
      text += `\0${url}`;
      // what it names by a `url(#…)` is of its own document
      readIn(target, doc.ids(), url);
    }
  };
  const read = (el: Element): void => {
    const local = localName(el.name);
    // an `<image>` is drawn from what arrives after the paint that asked
    // for it, which a raster kept would show as it was not
    if (local === 'text' || local === 'foreignobject' || local === 'image') {
      refused = true;
      return;
    }
    text += `<${el.name}`;
    for (const attr in el.attribs) text += `\0${attr}\0${el.attribs[attr]}`;
    urlIds(el.name, el.attribs, name);
    // what it names of another document by a `url()`, as a `<use>` below:
    // nothing until that document is in, and no raster stands for that
    urlDocuments(el.attribs, (url, id) => {
      const doc = readableDocument(root, url);
      if (doc === undefined) {
        refused = true;
        return;
      }
      text += `\0${url}`;
      // one the document may not read names nothing, and never will
      if (!doc) return;
      const target = doc.ids().get(decodedId(id));
      if (target && !seen.has(target)) {
        seen.add(target);
        readIn(target, doc.ids(), url);
      }
    });
    const used = isUse(el) ? useHref(el) : null;
    if (used !== null) name(used);
    else if (isUse(el)) {
      const ext = externalHref(el);
      if (ext) outside(ext.url, ext.id);
    }
    for (const child of el.children) {
      if (child.type === 'tag') read(child as Element);
    }
    // where it ends: what is in a group is painted as the group says
    text += '>';
  };
  // on past what refuses a raster: all it names is what a change reaches it by
  for (let at = 0; at < pending.length; at += 1) read(pending[at]);
  noteNamed(root, named);
  if (refused) return { source: 0, units: false, ends };
  return {
    source: sourceNumber(text),
    units: pending.length > 1 || lengthsToWorkOut(root),
    ends,
  };
}

/** A drawing's root with no `transform` of its own: a copy of the root,
 *  its children the same ones. */
function withoutTransform(root: Element): Element {
  const attribs: Record<string, string> = { ...root.attribs };
  delete attribs.transform;
  return new Element(root.name, attribs, root.children);
}

/** How an inline `<svg>`'s text is spaced and written where nothing in it
 *  says: as its box's is, which inherits it from the page. In the
 *  declarations its root starts from, a length in user units. */
export function textInherited(style: ComputedStyle, scale: number): string {
  let out = '';
  if (style.letterSpacing) {
    out += `letter-spacing:${style.letterSpacing / scale};`;
  }
  if (style.wordSpacing) out += `word-spacing:${style.wordSpacing / scale};`;
  if (style.textTransform !== 'none') {
    out += `text-transform:${style.textTransform};`;
  }
  if (style.whiteSpace !== 'normal') out += `white-space:${style.whiteSpace};`;
  const shadows = drawnShadows(style.textShadow);
  if (shadows) {
    const said = shadows.map(
      ({ x, y, blur, color }) =>
        `${x / scale}px ${y / scale}px ${blur / scale}px ${color}`,
    );
    out += `text-shadow:${said.join(',')};`;
  }
  return out;
}

/** The font an image's rules give its root, where it is not the initial
 *  one: what its text is set in where nothing in it says. */
function fontOfRoot(
  style: ComputedStyle,
  initial: ComputedStyle,
  scale: number,
): DrawingFont | null {
  if (
    style.fontFamily === initial.fontFamily &&
    style.fontSize === initial.fontSize &&
    style.fontWeight === initial.fontWeight &&
    style.fontStyle === initial.fontStyle
  ) {
    return null;
  }
  return {
    family: quotedFamilies(style.fontFamily),
    size: style.fontSize / scale,
    weight: style.fontWeight,
    style: style.fontStyle,
  };
}

/**
 * A drawing's root with its `fill` and `stroke` the document's: a copy of
 * the root, its children the same ones, with the declarations at the end of
 * its `style` — where `SvgView` reads a root's paint, over its presentation
 * attributes, for what is under it to inherit.
 */
function withPaint(root: Element, paint: string, inherited = ''): Element {
  const style = root.attribs.style;
  const attribs: Record<string, string> = { ...root.attribs };
  if (paint) attribs.style = style ? `${style};${paint}` : paint;
  // what it inherits is under what it says itself: an attribute of its
  // own, and its style and the rules that reach it, which beat attributes
  for (const declaration of inherited.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon);
    // a box's own, which its rules have settled
    if (name === 'visibility') {
      attribs.style = `${attribs.style ? `${attribs.style};` : ''}${declaration}`;
      continue;
    }
    if (attribs[name] === undefined)
      attribs[name] = declaration.slice(colon + 1);
  }
  return new Element(root.name, attribs, root.children);
}

/**
 * The colour the root of an SVG image with no style sheet of its own sets as
 * its background, in its `style` attribute, since `background-color` is no
 * presentation attribute, or null for none. One with a sheet has it from its
 * cascade (`ImagePaint.background`).
 */
function canvasBackground(root: Element): string | null {
  const style = root.attribs.style;
  if (!style) return null;
  let found: string | null = null;
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    if (name !== 'background-color' && name !== 'background') continue;
    // a `background` shorthand that is a colour alone, as an image's is
    const color = parseColor(declaration.slice(colon + 1));
    found = color && !isTransparent(color) ? color : null;
  }
  return found;
}

/** What an inline `<svg>`'s drawing inherits from its box besides its
 *  paint — `stroke-width` set on a `<div>` around it, say — as the
 *  declarations its root starts from (SVG 2, 13.5). */
export function svgInherited(style: ComputedStyle): string {
  let out = '';
  for (const name in SVG_INHERITED) {
    const value = style[SVG_INHERITED[name]];
    if (value !== null) out += `${name}:${value};`;
  }
  return out;
}

/** What an SVG image's own style sheets give it (`SvgDrawing.drawImage`):
 *  its root's `color`, background, `fill` and `stroke`, and what they give
 *  the elements in it. */
interface ImagePaint {
  color: string;
  /** The root's background, which covers the image's canvas: null for
   *  none. */
  background: string | null;
  fill: string | null;
  stroke: string | null;
  shapes: ShapeStyles | null;
  /** The root's `filter`, which the image is drawn through
   *  (`SvgDrawing.rootFilter`). */
  filter: FilterFunction[] | null;
  /** The font a rule gives the root, which its text is set in, null for the
   *  initial one; and what else the root hands down (`svgInherited`). */
  font: DrawingFont | null;
  inherited: string;
}

/**
 * The style sheets an SVG image's `<style>` elements hold, in order. One
 * that names a type other than CSS's holds none (SVG 2, 6.3), and one with
 * a `media` query holds its rules under it. Its text is its text and CDATA
 * sections, as an XML parse leaves them, and not its comments.
 */
function ownSheets(root: Element): Stylesheet[] {
  const sheets: Stylesheet[] = [];
  const layers = new Map<string, number>();
  let order = 0;
  const stack: Element[] = [root];
  for (let el = stack.pop(); el; el = stack.pop()) {
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      const child = el.children[i];
      // an XML parse gives a `<style>` a type of its own, as HTML's does
      if (child.type === 'tag' || child.type === 'style') {
        stack.push(child as Element);
      }
    }
    if (el === root || localName(el.name) !== 'style') continue;
    const type = (el.attribs.type ?? '').trim().toLowerCase();
    if (type && type !== 'text/css') continue;
    const media = el.attribs.media?.trim();
    const sheet = parseStylesheet(
      rawTextOf(el),
      order,
      layers,
      null,
      media ? [parseMediaQuery(media)] : null,
    );
    order += sheet.rules.length + 1;
    sheets.push(sheet);
  }
  return sheets;
}

/**
 * The look an SVG image's own document starts from: CSS's initial values,
 * black at `medium`, since nothing of the page's is inherited into an
 * image — only the colour scheme, which its `prefers-color-scheme` answers.
 * Its `prefers-reduced-motion` is answered `no-preference` whatever the
 * desktop says (the cascade's default): nothing in an image moves here.
 */
function imageLook(
  scheme: 'light' | 'dark',
  scale: number,
  /** Its root's own, where what shows it says (CSS Linked Parameters 1:
   *  `:root { color: env(color, CanvasText) }`). */
  color = '#000000',
): RootLook {
  return {
    color,
    fontFamily: 'sans-serif',
    fontSize: 16 * scale,
    monoFamily: 'monospace',
    linkColor: '#0000ee',
    borderColor: '#000000',
    mutedColor: '#808080',
    background: 'transparent',
    colorScheme: scheme,
    surface: '#ffffff',
    controlPadY: 0,
    controlBorder: 0,
    controlRadius: 0,
  };
}

/** Drawings of inline `<svg>` elements, per element: the element is the
 *  document's, and outlives the box trees built over it. */
let INLINE = new WeakMap<Element, SvgDrawing>();
let inlineAt = -1;
/** `externalGeneration` when the drawings were last made new. */
let externalAt = -1;

/** What an inline drawing last looked for outside its root, wherever it did
 *  (`noteNamed`). By the element and not the `SvgDrawing`, which a refresh
 *  told of anything makes again where it reads outside itself: what is
 *  shown of it, and kept of it on a surface around it, is what was read for
 *  it before that, and goes on being until something draws it. */
let NAMED = new WeakMap<Element, Named>();

/**
 * What a read of a drawing looked for outside its root: each id, and the
 * element it found or null for none, as far as what those name in turn. A
 * drawing is read for what it draws (`copyTree`), for what a raster of it is
 * kept by (`drawnFrom`), where the raster is all a paint of it asks, and for
 * how far it reaches (`drawingReach`), where what it reaches is all that is
 * asked of one nothing paints. **Anything new that looks an id up for a
 * drawing notes it here**, or a change to what it found repaints nothing.
 */
type Named = Map<string, Element | null>;

/** A read's names, added to what the same drawing's other reads found:
 *  a read of it finds what the last found, while what it reads holds still
 *  (`drawingsNaming`, `forgetDrawings`). */
function noteNamed(root: Element, named: Named): void {
  if (!named.size) return;
  const kept = NAMED.get(root);
  if (!kept) NAMED.set(root, named);
  else for (const [id, el] of named) kept.set(id, el);
}

/**
 * The drawing of an inline `<svg>`. Kept until an application may have
 * changed what it was read from, and made again then, at its next paint. A
 * drawing hands `SvgView` its tree again only where a stream's chunk added
 * to it (`_viewFor`), and `SvgView` reads what it is handed as it is handed
 * it — the root's `viewBox` and size, the ids a `url(#…)` names, the paints
 * it scans — where a shape's own attributes it reads at each draw: a
 * `viewBox` an application changed, and a `refresh()`, was fitted to the box
 * as the new one and drawn through as the old, and a gradient given an id
 * was no paint server, for good.
 *
 * So a `refresh()` that does not say what changed makes every drawing again
 * (`untoldGeneration`), which is the same order of work as the restyle, the
 * build and the layout it is. One told what changed takes the drawings its
 * records reach (`forgetDrawings`), and those that read outside their roots
 * (`readsOutside`) at any refresh: taking a sprite's `<svg>` out is a change
 * to `<body>`, which names no drawing. Every other drawing stands, its view
 * with it: a webmail page refreshed at most of its frames, for one class on
 * one `<div>`, and each paint read sixty icons again to find their rasters.
 */
export function inlineDrawing(el: Element): SvgDrawing {
  const whole = untoldGeneration();
  if (whole !== inlineAt || externalGeneration !== externalAt) {
    INLINE = new WeakMap();
    NAMED = new WeakMap();
    inlineAt = whole;
    externalAt = externalGeneration;
  }
  const at = mutationGeneration();
  let drawing = INLINE.get(el);
  if (!drawing || (drawing.askedAt !== at && drawing.readsOutside)) {
    drawing = new SvgDrawing(el, svgIntrinsics(el));
    INLINE.set(el, drawing);
  }
  drawing.askedAt = at;
  return drawing;
}

/**
 * What a refresh told of `changes` takes from the drawings kept: those its
 * records are in or at, where one of them says what a drawing reads of
 * itself — the root's own attributes among it, its `viewBox`. And every
 * drawing in what was put in, whatever else was told of it: a change to a
 * node in no document is told to nobody, and is told with all the node holds
 * by the change that puts it in (`DomHost._tell`), so a drawing taken out,
 * given another `viewBox` and put back says no more than that it came back.
 *
 * What it noted goes with a change in it, which is drawn again, and the read
 * that pays for it notes what it reads now. A change to an attribute of its
 * root may draw nothing, an icon's `class` off screen among them, and with
 * nothing read after it what it names would reach it by nothing. Kept, a name
 * it no longer has reaches it once more, and is read away.
 */
export function forgetDrawings(changes: readonly HtmlChange[]): void {
  for (const change of changes) {
    for (let at: AnyNode | null = change.target; at; at = at.parent) {
      INLINE.delete(at as Element);
      if (at !== change.target || change.type !== 'attributes') {
        NAMED.delete(at as Element);
      }
    }
    if (change.type !== 'childList') continue;
    for (const node of change.addedNodes) forgetUnder(node);
  }
}

/**
 * Which of `drawings` a refresh told of `changes` reaches by a name, put in
 * `reached`. A drawing that names something draws it, and
 * what changed in it is told of whatever it is in: a `fill` on a shape in a
 * sprite is a change to the sprite's `<svg>`, and took the icons that `<use>`
 * it none of what a drawing a change is in takes.
 *
 * So it asks what each drawing last looked for outside itself (`Named`). A
 * name found reaches it where a change was at what it found or in it, and
 * where what it found went and is out of the document or back under another
 * id; and any name, found or not, where something has come to go by it,
 * which may be found ahead of what was. A document with nothing named pays a
 * lookup a drawing, a page of icons a few an icon, and only the icons that
 * name what changed are repainted.
 *
 * A drawing reached has what it read taken from it: it is drawn again, and
 * what that reads is what it reads now. Kept, what went would reach it at
 * every change after it, while nothing draws it again.
 */
export function drawingsNaming(
  changes: readonly HtmlChange[],
  drawings: readonly Element[],
  reached: Set<Element>,
): void {
  let asked: AskedNames | null = null;
  for (const root of drawings) {
    const named = NAMED.get(root);
    if (!named) continue;
    asked ??= askedNames(changes);
    if (!reachedByName(root, named, asked)) continue;
    NAMED.delete(root);
    reached.add(root);
  }
}

/**
 * What `drawings` last found outside themselves (`Named`): what a rule has to
 * be asked of as a `<use>` copies it too, in a tree where a selector sees
 * nothing above it and nothing beside it (`Cascade.addedReach`).
 */
export function namedBy(drawings: readonly Element[]): Set<Element> {
  const found = new Set<Element>();
  for (const root of drawings) {
    const named = NAMED.get(root);
    if (!named) continue;
    for (const el of named.values()) if (el) found.add(el);
  }
  return found;
}

/**
 * Which of `drawings` draw from `elements`, put in `reached`: those that name
 * one of them or what holds one. What a rule a sheet added gives a shape in a
 * sprite is given to the icons that `<use>` it, and a build that follows
 * reaches none of them unless it happens to be built around them
 * (`HtmlViewNode._update`).
 *
 * A drawing reached keeps what it noted, as one `drawingsNaming` reaches does
 * not: it is asked here, not owed a paint, and most answers come to what they
 * were. Given up, what it names would reach it by nothing after that.
 */
export function namersOf(
  elements: ReadonlySet<Element>,
  drawings: readonly Element[],
  reached: Set<Element>,
): void {
  if (!elements.size) return;
  let within: Set<AnyNode> | null = null;
  for (const root of drawings) {
    const named = NAMED.get(root);
    if (!named) continue;
    if (!within) {
      within = new Set();
      for (const el of elements) holders(el, within);
    }
    for (const el of named.values()) {
      if (el && within.has(el)) {
        reached.add(root);
        break;
      }
    }
  }
}

/**
 * Which of `drawings` draw from something inside `drawing`, put in `reached`:
 * what a selector reaches there from a change beside it or around it — a
 * gradient's stop, after an element whose class changed — is drawn by
 * whichever names it, which no name in the change says (`drawingsNaming`).
 * They keep what they noted, as `namersOf`'s do.
 */
export function namersInto(
  drawing: Element,
  drawings: readonly Element[],
  reached: Set<Element>,
): void {
  const inside = (node: AnyNode): boolean => {
    for (let at: AnyNode | null = node; at; at = at.parent) {
      if (at === drawing) return true;
    }
    return false;
  };
  for (const root of drawings) {
    const named = reached.has(root) ? undefined : NAMED.get(root);
    if (!named) continue;
    for (const el of named.values()) {
      if (el && inside(el)) {
        reached.add(root);
        break;
      }
    }
  }
}

/** A node and all that holds it, into `within`, which stops at what is in
 *  there already. */
function holders(node: AnyNode, within: Set<AnyNode>): void {
  for (let at: AnyNode | null = node; at; at = at.parent) {
    if (within.has(at)) break;
    within.add(at);
  }
}

/** What a list of changes can do to a name (`drawingsNaming`). */
interface AskedNames {
  /** What each change was at, and all that holds it. */
  within: Set<AnyNode>;
  /** The ids something has come to go by. */
  given: Set<string>;
  /** Whether something went, which may be what was found or hold it. */
  gone: boolean;
}

function askedNames(changes: readonly HtmlChange[]): AskedNames {
  const within = new Set<AnyNode>();
  const given = new Set<string>();
  let gone = false;
  for (const change of changes) {
    holders(change.target, within);
    if (change.type === 'attributes') {
      if (change.attributeName !== 'id') continue;
      const id = change.target.attribs.id;
      if (id !== undefined) given.add(id);
    } else if (change.type === 'childList') {
      gone ||= change.removedNodes.length > 0;
      for (const node of change.addedNodes) idsAt(node, given);
    }
  }
  return { within, given, gone };
}

/** The ids at and under a node, which goes no further than the tree it is in:
 *  a name is looked for in its own (`documentOf`). */
function idsAt(node: AnyNode, into: Set<string>): void {
  const stack = [node];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (at.type !== 'tag') continue;
    const el = at as Element;
    if (el.attribs.id !== undefined) into.add(el.attribs.id);
    for (const child of el.children) stack.push(child);
  }
}

function reachedByName(
  root: Element,
  named: Named,
  { within, given, gone }: AskedNames,
): boolean {
  for (const [id, el] of named) {
    if (given.has(id)) return true;
    if (!el) continue;
    if (within.has(el)) return true;
    // what is done to a node out of the document is told to nobody, so what
    // went says what became of it itself, wherever it is now
    if (gone) {
      if (documentOf(el) !== documentOf(root)) return true;
      if (el.attribs.id !== id) return true;
    }
  }
  return false;
}

/** The drawings at and under a node, in the shadow trees it holds too. */
function forgetUnder(node: AnyNode): void {
  const stack = [node];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (at.type !== 'tag') continue;
    const el = at as Element;
    INLINE.delete(el);
    for (const child of el.children) stack.push(child);
    const tree = shadowRootOf(el);
    if (tree) for (const child of tree.children) stack.push(child);
  }
}

/** The geometry a percentage of the viewport can give, and of which of its
 *  dimensions: its width, its height, or its normalized diagonal (SVG 2,
 *  8.9, "Units"). */
const PERCENT_OF: Record<string, 'x' | 'y' | 'd'> = {
  x: 'x',
  width: 'x',
  cx: 'x',
  rx: 'x',
  x1: 'x',
  x2: 'x',
  y: 'y',
  height: 'y',
  cy: 'y',
  ry: 'y',
  y1: 'y',
  y2: 'y',
  r: 'd',
  'stroke-width': 'd',
};

/** A stroke's lengths a percentage of the viewport's normalized diagonal
 *  can give (SVG 2, 13.5.6), in a list for `stroke-dasharray`. */
const STROKE_LENGTHS = new Set([
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
]);

/** Those of `STROKE_LENGTHS` `PERCENT_OF` does not work out. */
const DASHES = ['stroke-dasharray', 'stroke-dashoffset'] as const;

/** Whether a stroke length, or a list of them, holds what `SvgView` reads
 *  otherwise than CSS: a percentage, a math function or a unit. */
function strokeLengthToWorkOut(value: string): boolean {
  return /%|\(|\d[a-z]/i.test(value);
}

/** Whether a `style` declares a stroke length to work out. */
function strokeStyleToWorkOut(style: string): boolean {
  return /stroke-(?:width|dash(?:array|offset))\s*:[^;]*(?:%|\(|\d[a-z])/i.test(
    style,
  );
}

/** A stroke length, or a dash pattern of them, in user units: each a
 *  percentage of `of`, a length in a unit or a math function of those
 *  (`geometryLength`), split at commas and white space outside a function.
 *  Null where nothing in it changes. */
function strokeLengths(
  value: string,
  of: number,
  em: number,
  lengths: Lengths,
): string | null {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  const v = value.trim();
  for (let i = 0; i <= v.length; i += 1) {
    const c = v[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (i === v.length || (depth === 0 && /[\s,]/.test(c))) {
      const part = v.slice(start, i);
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  let changed = false;
  const out = parts.map((part) => {
    const length = geometryLength(part, of, em, lengths);
    if (length === null) return part;
    changed = true;
    return String(length);
  });
  return changed ? out.join(' ') : null;
}

/** A `style`'s stroke lengths worked out as `strokeLengths` works them. */
function strokeStyle(
  style: string,
  of: number,
  em: number,
  lengths: Lengths,
): string {
  return style
    .split(';')
    .map((declaration) => {
      const colon = declaration.indexOf(':');
      if (colon < 0) return declaration;
      const name = declaration.slice(0, colon).trim().toLowerCase();
      if (!STROKE_LENGTHS.has(name)) return declaration;
      const raw = declaration.slice(colon + 1);
      const important = /!\s*important\s*$/i.test(raw);
      const value = raw.replace(/!\s*important\s*$/i, '');
      const worked = strokeLengths(value, of, em, lengths);
      if (worked === null) return declaration;
      return `${name}:${worked}${important ? ' !important' : ''}`;
    })
    .join(';');
}

/** A math function, which a geometry property takes as its value (SVG 2,
 *  "Geometry Properties": a `<length-percentage>`) and `SvgView` reads as
 *  no number at all: `width="calc(100% - 1px)"` drew nothing. */
const MATH_FUNCTION = /^(?:calc(?:-mix)?|min|max|clamp)\(/i;

/** What one of an absolute length's units is in user units, a CSS pixel
 *  each (CSS Values 4, 6.2). */
const USER_UNITS: Record<string, number> = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
};

/**
 * A geometry attribute's value in user units where it is a percentage of
 * the viewport (`of`) or a math function of one: `calc(100% - 1px)`, the
 * percentage of `of` and the lengths in its absolute units. Null where it
 * is neither, or is one this cannot read — a relative unit, a sum that does
 * not add up — which is left as written.
 */
function viewportLength(value: string, of: number): number | null {
  if (MATH_FUNCTION.test(value)) {
    const len = parseMath(value, (token) => {
      const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z]+)$/i.exec(
        token,
      );
      const unit = m ? USER_UNITS[m[2].toLowerCase()] : undefined;
      return m && unit !== undefined ? Number(m[1]) * unit : null;
    });
    return len === null || len === 'auto' ? null : resolve(len, of);
  }
  if (!value.endsWith('%')) return null;
  const pct = parseFloat(value);
  return Number.isFinite(pct) ? (pct / 100) * of : null;
}

/** What the lengths in a drawing are worked out against, in its user
 *  units: the font size its root inherits, which an `em` at the root is
 *  of, the root element's, and the viewport's sides (`DrawingUnits`). */
interface Lengths {
  em: number;
  rem: number;
  vw: number;
  vh: number;
}

const DEFAULT_LENGTHS: Lengths = { em: 16, rem: 16, vw: 0, vh: 0 };

/** A length with a unit `SvgView` reads as the number before it — every
 *  unit but `px`: it takes `x2="2.5em"` for 2.5 user units, `1in` for
 *  one, and a `rem` as 16 pixels whatever the root's font size is. */
const UNIT_LENGTH = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?!px$)[a-z]+$/i;

/** A `font-size` `SvgView` reads otherwise than CSS: of the root's font
 *  size, of the viewport, of a font's "0", or a math function. */
const FOREIGN_SIZE = /(?:\d(?:rem|v(?:w|h|min|max)|[sld]v[wh]|ch|r?lh)\b|\()/i;

/**
 * A geometry attribute's value in user units, where `SvgView` would read it
 * otherwise (`viewportLength`, `UNIT_LENGTH`): a percentage of `of`, the
 * viewport's side or its normalized diagonal; a length in a unit, absolute
 * or of the element's font (`em`), the root element's (`rem`) or the
 * viewport (`vw`); or a math function of those. Null where it is a number,
 * which `SvgView` reads as it is, or none this can read — a list, `auto`, a
 * sum that does not add up — which is left as written.
 */
function geometryLength(
  value: string,
  of: number,
  em: number,
  lengths: Lengths,
): number | null {
  if (!value.endsWith('%') && !MATH_FUNCTION.test(value)) {
    if (!UNIT_LENGTH.test(value)) return null;
  }
  const len = parseLength(value, unitsOf(em, lengths));
  if (len === null || len === AUTO) return null;
  return resolve(len, of);
}

/** A unit context in user units, a CSS pixel each, for an element whose
 *  font size is `em`. */
function unitsOf(em: number, lengths: Lengths): UnitContext {
  return { em, rem: lengths.rem, vw: lengths.vw, vh: lengths.vh, scale: 1 };
}

/**
 * An element's font size in user units, given the one it inherits, as
 * `SvgView` reads it — its `font-size` attribute, and the last such
 * declaration in its `style` over that — except that a `rem`, a `vw` and a
 * math function are worked out as CSS has them, where `SvgView` reads them
 * otherwise; `rewrite` is told the size where it does.
 */
function fontSizeOf(
  attribs: Record<string, string>,
  inherited: number,
  lengths: Lengths,
  rewrite: (size: number) => void,
): number {
  let raw = attribs['font-size'];
  const style = attribs.style;
  if (style && style.includes('font-size')) {
    for (const declaration of style.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      if (declaration.slice(0, colon).trim().toLowerCase() !== 'font-size') {
        continue;
      }
      raw = declaration.slice(colon + 1);
    }
  }
  if (raw === undefined) return inherited;
  const v = raw
    .trim()
    .replace(/\s*!important$/i, '')
    .toLowerCase();
  if (v === '' || v === 'inherit') return inherited;
  if (v in FONT_SIZES) return FONT_SIZES[v];
  if (v === 'larger') return inherited * 1.2;
  if (v === 'smaller') return inherited / 1.2;
  const len = parseLength(v, unitsOf(inherited, lengths), true);
  if (len === null || len === AUTO) return inherited;
  const size = resolve(len, inherited);
  if (!(size >= 0)) return inherited;
  if (FOREIGN_SIZE.test(v)) rewrite(size);
  return size;
}

/** What a percentage on it means is not the viewport's: a gradient's are
 *  of the box it paints, and `SvgView` reads those itself. One in a
 *  pattern's tile is the viewport's. */
const OWN_UNITS = new Set(['lineargradient', 'radialgradient', 'pattern']);

function localName(name: string): string {
  const i = name.indexOf(':');
  return (i < 0 ? name : name.slice(i + 1)).toLowerCase();
}

/** Whether a length under the root is one `SvgView` would read otherwise
 *  than CSS: a percentage, which it resolves against no viewport, so
 *  `width="100%"` was a hundred user units; a math function, which it
 *  reads as none; a length in a unit, which it reads as the number before
 *  it (`UNIT_LENGTH`); and a font size it reads otherwise
 *  (`FOREIGN_SIZE`). */
/** Whether a rule gives an element of the drawing a geometry property
 *  that is a percentage of its viewport, or a math function, which the
 *  copy works out as it does an attribute's (`lengthsToWorkOut`). */
function placesByPercent(shapes: ShapeStyles | null): boolean {
  if (!shapes) return false;
  for (const own of shapes.of.values()) {
    for (const prop in own) {
      const value = own[prop];
      if (STROKE_LENGTHS.has(prop)) {
        if (strokeLengthToWorkOut(value)) return true;
        continue;
      }
      if (!GEOMETRY_OF[prop] || prop === 'd') continue;
      if (value.endsWith('%') || MATH_FUNCTION.test(value)) return true;
    }
  }
  return false;
}

/** Whether a stroke a drawing draws is one that does not scale, its own or
 *  that of what a `<use>` in it draws from outside it. */
function strokesUnscaled(root: Element): boolean {
  if (holdsNonScaling(root)) return true;
  const walk = (el: Element): boolean =>
    el.children.some((child) => {
      if (child.type !== 'tag') return false;
      const tag = child as Element;
      if (isUse(tag)) {
        const id = useHref(tag);
        const target = id === null ? null : elementById(documentOf(root), id);
        if (target && holdsNonScaling(target)) return true;
      }
      return walk(tag);
    });
  return walk(root);
}

/** A shape's outline's length in user units, from its attributes as the
 *  copy has worked them out, or null where one is no number. */
function outlineLength(
  attribs: Record<string, string>,
  local: string,
): number | null {
  const n = (name: string): number => Number(attribs[name] ?? 0);
  let length: number;
  switch (local) {
    case 'path':
      length = totalLength(pathLines(attribs.d ?? '', 64));
      break;
    case 'line':
      length = Math.hypot(n('x2') - n('x1'), n('y2') - n('y1'));
      break;
    case 'circle':
      length = 2 * Math.PI * n('r');
      break;
    case 'ellipse':
      length = ellipseLength(n('rx'), n('ry'));
      break;
    case 'rect': {
      const w = n('width');
      const h = n('height');
      const rx = Math.min(Number(attribs.rx ?? attribs.ry ?? 0), w / 2);
      const ry = Math.min(Number(attribs.ry ?? attribs.rx ?? 0), h / 2);
      length = 2 * (w - 2 * rx) + 2 * (h - 2 * ry) + ellipseLength(rx, ry);
      break;
    }
    case 'polyline':
    case 'polygon': {
      const p = (attribs.points ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (local === 'polygon' && p.length >= 2) p.push(p[0], p[1]);
      length = totalLength([p.length % 2 ? p.slice(0, -1) : p]);
      break;
    }
    default:
      return null;
  }
  return Number.isFinite(length) && length >= 0 ? length : null;
}

/** The perimeter of an ellipse, by Ramanujan's second approximation. */
function ellipseLength(rx: number, ry: number): number {
  if (!(rx > 0) || !(ry > 0)) return 0;
  const h = ((rx - ry) / (rx + ry)) ** 2;
  return Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

/**
 * A shape's dash pattern and its offset, in an attribute or a `style`,
 * scaled by its outline's length over its `pathLength` (SVG 2, 9.4.3), which
 * `SvgView` reads nothing of. A `pathLength` of 0 is a factor of infinity,
 * whose first dash is the whole outline; a negative one is an error.
 */
function scaleDashes(attribs: Record<string, string>, local: string): void {
  const given = Number(attribs.pathLength ?? attribs.pathlength);
  if (!Number.isFinite(given) || given < 0) return;
  const length = outlineLength(attribs, local);
  if (length === null) return;
  const scaled = (value: string, list: boolean): string | null => {
    const v = value.trim();
    if (list && v.toLowerCase() === 'none') return null;
    const parts = v
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (!parts.length || !parts.every(Number.isFinite)) return null;
    if (given === 0) return list ? 'none' : '0';
    return parts.map((p) => (p * length) / given).join(' ');
  };
  for (const [name, list] of [
    ['stroke-dasharray', true],
    ['stroke-dashoffset', false],
  ] as const) {
    const value = attribs[name];
    if (value === undefined) continue;
    const worked = scaled(value, list);
    if (worked !== null) attribs[name] = worked;
  }
  if (attribs.style && /stroke-dash/i.test(attribs.style)) {
    attribs.style = attribs.style
      .split(';')
      .map((declaration) => {
        const colon = declaration.indexOf(':');
        const name = declaration.slice(0, colon).trim().toLowerCase();
        if (name !== 'stroke-dasharray' && name !== 'stroke-dashoffset') {
          return declaration;
        }
        const worked = scaled(
          declaration.slice(colon + 1).replace(/!\s*important\s*$/i, ''),
          name === 'stroke-dasharray',
        );
        return worked === null ? declaration : `${name}:${worked}`;
      })
      .join(';');
  }
}

/** A `style` that may declare a geometry property (`GEOMETRY_OF`). */
const GEOMETRY_IN_STYLE =
  /(?:^|;)\s*(?:x|y|width|height|cx|cy|r|rx|ry|d|path-length)\s*:/i;

/** A `path-length` as the attribute that presents it, over one there is. */
function presentPathLength(
  attribs: Record<string, string>,
  value: string,
): void {
  delete attribs.pathlength;
  if (value === 'none') delete attribs.pathLength;
  else if (Number.isFinite(Number(value))) attribs.pathLength = value;
}

/** The geometry properties a `style` declares, as the attributes `SvgView`
 *  reads, over a rule's (`placeBy`): `auto` takes the attribute away, and a
 *  `path()` is its path data. Only those of the element's own geometry. */
function styleGeometry(attribs: Record<string, string>, tag: string): void {
  for (const declaration of attribs.style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const prop = declaration.slice(0, colon).trim().toLowerCase();
    if (!GEOMETRY_OF[prop]?.has(tag)) continue;
    const value = declaration
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, '')
      .trim();
    if (!value || value === 'inherit') continue;
    if (prop === 'path-length') {
      // in user units already, a rule's of it or a length of pixels
      presentPathLength(attribs, value.replace(/px$/i, ''));
      continue;
    }
    if (value === 'auto' || value === 'none') delete attribs[prop];
    else if (prop === 'd') {
      const m = /^path\(\s*(['"])(.*)\1\s*\)$/s.exec(value);
      if (m) attribs.d = m[2];
    } else attribs[prop] = value;
  }
}

/** A radius `SvgView` draws as written: a length that is no less than 0. A
 *  percentage, a math function or a unit the copy works out is one too. */
function drawnRadius(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim();
  return v !== '' && v.toLowerCase() !== 'auto' && !v.startsWith('-');
}

/** Whether an ellipse or a rectangle has a radius that is its other one,
 *  which `SvgView` does not work out: an ellipse's that is `auto`, none or
 *  negative, a rectangle's that is `auto` or negative. */
function radiiToWorkOut(el: Element, local: string): boolean {
  if (local === 'ellipse') {
    return !drawnRadius(el.attribs.rx) || !drawnRadius(el.attribs.ry);
  }
  if (local !== 'rect') return false;
  const { rx, ry } = el.attribs;
  return (
    (rx !== undefined && !drawnRadius(rx)) ||
    (ry !== undefined && !drawnRadius(ry))
  );
}

/**
 * An ellipse's or a rectangle's radii as `SvgView` draws them (SVG 2, 10.3
 * and 10.4): one that is `auto`, none or negative — an error, so its
 * initial `auto` — is the other one, and where both are, an ellipse draws
 * nothing and a rectangle has square corners.
 */
function autoRadii(attribs: Record<string, string>): void {
  const rx = drawnRadius(attribs.rx) ? attribs.rx : null;
  const ry = drawnRadius(attribs.ry) ? attribs.ry : null;
  if (rx === null && ry === null) {
    delete attribs.rx;
    delete attribs.ry;
    return;
  }
  if (rx === null) attribs.rx = ry!;
  if (ry === null) attribs.ry = rx!;
}

function lengthsToWorkOut(root: Element): boolean {
  const walk = (el: Element): boolean => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const tag = child as Element;
      const local = localName(tag.name);
      if (OWN_UNITS.has(local)) {
        // its own are its units', and what a pattern's tile holds is not
        if (local === 'pattern' && walk(tag)) return true;
        continue;
      }
      // a dash pattern a `pathLength` scales (`scaleDashes`)
      if (
        tag.attribs.pathLength !== undefined ||
        tag.attribs.pathlength !== undefined
      ) {
        return true;
      }
      if (radiiToWorkOut(tag, local)) return true;
      const style = tag.attribs.style;
      if (style && GEOMETRY_IN_STYLE.test(style)) return true;
      for (const name in tag.attribs) {
        const value = tag.attribs[name].trim();
        if (name === 'style' && strokeStyleToWorkOut(value)) return true;
        if (name === 'font-size' || name === 'style') {
          const sized = name === 'font-size' || value.includes('font-size');
          if (sized && FOREIGN_SIZE.test(value)) return true;
          continue;
        }
        if (STROKE_LENGTHS.has(name)) {
          if (strokeLengthToWorkOut(value)) return true;
          continue;
        }
        if (!PERCENT_OF[name]) continue;
        if (
          value.endsWith('%') ||
          MATH_FUNCTION.test(value) ||
          UNIT_LENGTH.test(value)
        ) {
          return true;
        }
      }
      // what a `<foreignObject>` holds is HTML, and not the drawing's
      if (local !== 'foreignobject' && walk(tag)) return true;
    }
    return false;
  };
  return walk(root);
}

/** What sets a colour on an element of a drawing. */
const COLOUR_PROPERTIES = new Set([
  'color',
  'fill',
  'flood-color',
  'lighting-color',
  'stop-color',
  'stroke',
]);

/** A colour no drawing context reads: `SvgView` hands a paint to the context
 *  as it is written, and a context takes what `rgb()`, `hsl()` and a hex
 *  say. */
const WORKED_COLOUR =
  /(?:^|[^\w-])(?:color|color-mix|contrast-color|device-cmyk|hwb|lab|lch|light-dark|oklab|oklch)\(|\bfrom\s/i;

/**
 * Whether an element under a root sets a colour only the cascade can read
 * (`WORKED_COLOUR`), so that the drawing is drawn from a copy that says what
 * it comes to (`workOutColours`). Figma writes a colour in P3 after the same
 * colour in sRGB, `style="fill:#2E2E2E;fill:color(display-p3 …)"`, and the
 * later one, unread, painted nothing: tldraw's logo is a mask of such a
 * drawing, and draw.io's grid a `light-dark()`.
 */
/** Whether a `<foreignObject>` in the drawing is hidden by a `visibility`
 *  its own or an element's around it says, which the copy hands over all
 *  the same (`copyTree`): what is in it may be `visible`. */
function hiddenObjects(root: Element): boolean {
  const walk = (el: Element, hidden: boolean): boolean => {
    const v = (declared(el.attribs, 'visibility') ?? el.attribs.visibility)
      ?.trim()
      .toLowerCase();
    if (v === 'hidden' || v === 'collapse') hidden = true;
    else if (v === 'visible') hidden = false;
    if (localName(el.name) === 'foreignobject') return hidden;
    for (const child of el.children) {
      if (child.type === 'tag' && walk(child as Element, hidden)) return true;
    }
    return false;
  };
  return walk(root, false);
}

/** Whether an element in the drawing says it is `visible`. */
function holdsVisible(root: Element): boolean {
  for (const child of root.children) {
    if (child.type !== 'tag') continue;
    const el = child as Element;
    const v = declared(el.attribs, 'visibility') ?? el.attribs.visibility;
    if (v?.trim().toLowerCase() === 'visible' || holdsVisible(el)) return true;
  }
  return false;
}

/** Whether a `<use>` in a drawing names an element of the document that
 *  holds an animation of a page's SMIL: a sprite's symbol in an `<svg>`
 *  of its own, which the copy draws with what it sets (`_pageSmil`). */
function usesAnimated(root: Element): boolean {
  const doc = documentOf(root);
  const stack: Element[] = [root];
  for (let el = stack.pop(); el; el = stack.pop()) {
    if (isUse(el)) {
      const id = useHref(el);
      const target = id === null ? null : elementById(doc, id);
      if (target && !holds(root, target) && holdsAnimations(target))
        return true;
    }
    for (const child of el.children) {
      if (child.type === 'tag') stack.push(child as Element);
    }
  }
  return false;
}

/** Whether `outer` is `el` or holds it. */
function holds(outer: Element, el: Element): boolean {
  for (let at: Element | null = el; at; at = at.parent as Element | null) {
    if (at === outer) return true;
  }
  return false;
}

/** Whether a paint server in the drawing has a transform that the copy
 *  writes otherwise (`serverTransform`, `throughSingular`): a CSS
 *  `transform`, an attribute that is empty or no transform list, or one
 *  that can be undone by none; or says anything else `SvgView` reads
 *  otherwise (`gradientToSettle`), or is a pattern that may have no tile. */
function serversToRead(root: Element): boolean {
  const walk = (el: Element): boolean => {
    const name = SERVER_TRANSFORM[localName(el.name)];
    if (name) {
      if (declared(el.attribs, 'transform') !== undefined) return true;
      const own = el.attribs[name] ?? el.attribs[name.toLowerCase()];
      if (own !== undefined) {
        const m = svgTransformMatrix(own);
        if (!m || !(Math.abs(m[0] * m[3] - m[1] * m[2]) > 0)) return true;
      }
      if (localName(el.name) !== 'pattern') {
        if (gradientToSettle(el)) return true;
      } else if (emptyPattern(el, () => null)) return true;
    }
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const local = localName((child as Element).name);
      if (local !== 'foreignobject' && walk(child as Element)) return true;
    }
    return false;
  };
  return walk(root);
}

/** Whether an element is a nested `<svg>` whose `overflow` is `auto`, which
 *  cuts it as `hidden` does (svgwg#1072) and `SvgView` takes for `visible`. */
function scrollsOver(el: Element): boolean {
  return (
    localName(el.name) === 'svg' &&
    (declared(el.attribs, 'overflow') ?? el.attribs.overflow?.trim()) === 'auto'
  );
}

/** Whether a drawing holds one. */
function scrollsNested(root: Element): boolean {
  return root.children.some(
    (c) =>
      c.type === 'tag' &&
      (scrollsOver(c as Element) || scrollsNested(c as Element)),
  );
}

/** Whether something in a drawing says an order it is painted in. */
function ordersPaint(root: Element): boolean {
  const said = (el: Element): boolean =>
    el.attribs['paint-order'] !== undefined ||
    !!el.attribs.style?.includes('paint-order') ||
    el.children.some((c) => c.type === 'tag' && said(c as Element));
  return said(root);
}

/** Whether a drawing holds a colour that only the element's own colour
 *  finishes and `SvgView` cannot read: a gradient's stop of `currentcolor`,
 *  or a function of it. */
function readsInk(root: Element): boolean {
  const said = (el: Element): boolean => {
    for (const name in el.attribs) {
      const v = el.attribs[name];
      if (
        /currentcolor/i.test(v) &&
        (name === 'stop-color' ||
          (name === 'style' && /stop-color/i.test(v)) ||
          WORKED_COLOUR.test(v))
      ) {
        return true;
      }
    }
    return el.children.some((c) => c.type === 'tag' && said(c as Element));
  };
  return said(root);
}

/** The namespaces whose content the document draws in a `<foreignObject>`,
 *  which as a `requiredExtensions` say the extension holds. */
const DRAWN_EXTENSIONS = new Set([
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1998/Math/MathML',
]);
/** The name `requiredExtensions` is kept under, by the XML parser and by
 *  HTML's, which lower-cases it. */
const EXTENSIONS_NAMES = ['requiredExtensions', 'requiredextensions'];
/** Whether a `requiredExtensions` names only what the document draws: an
 *  empty one names nothing, and holds no more than one naming another. */
function extensionsDrawn(value: string): boolean {
  const named = value.split(/[\t\n\f\r ]+/).filter(Boolean);
  return named.length > 0 && named.every((x) => DRAWN_EXTENSIONS.has(x));
}
/** Whether an element of the drawing has a `requiredExtensions` that names
 *  only what the document draws (`extensionsDrawn`). */
function extensionsHeld(root: Element): boolean {
  const walk = (el: Element): boolean => {
    for (const name of EXTENSIONS_NAMES) {
      const value = el.attribs[name];
      if (value !== undefined && extensionsDrawn(value)) return true;
    }
    // a `<foreignObject>`'s own attributes are the drawing's, and what it
    // holds is not
    if (localName(el.name) === 'foreignobject') return false;
    for (const child of el.children) {
      if (child.type === 'tag' && walk(child as Element)) return true;
    }
    return false;
  };
  return walk(root);
}

/** Whether an element of the drawing says `display: contents` in its
 *  `style` or its attribute, which the copy unboxes (`unboxed`). */
function holdsContents(root: Element): boolean {
  const walk = (el: Element): boolean => {
    if (el !== root && displayOf(el, null) === 'contents') return true;
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const local = localName((child as Element).name);
      if (local !== 'foreignobject' && walk(child as Element)) return true;
    }
    return false;
  };
  return walk(root);
}

/** What `display` an element of a drawing has, lower-cased: the rules',
 *  its `style`'s or its attribute's. */
function displayOf(
  el: Element,
  styles: ReadonlyMap<Element, ShapeStyle> | null,
): string | undefined {
  return propertyOf(el, 'display', styles)?.trim().toLowerCase();
}

/** The SVG elements `display: contents` unboxes, leaving what they hold
 *  in their place (CSS Display 3, 2.7): any other is not rendered. */
const UNBOXES = new Set(['svg', 'g', 'use', 'tspan', 'textpath', 'a']);

/** What an unboxed element's copy keeps: nothing that draws it as a box of
 *  its own — its place, its viewport, its group's effects — and what it
 *  hands on by inheritance. */
const UNBOXED_DROPS = new Set([
  'display',
  'opacity',
  'transform',
  'filter',
  'mask',
  'clip-path',
  'mix-blend-mode',
  'isolation',
  'x',
  'y',
  'dx',
  'dy',
  'rotate',
  'width',
  'height',
  'viewbox',
  'preserveaspectratio',
  'overflow',
]);

/** An unboxed element's copy (`UNBOXES`): a group of what it holds, in
 *  what it hands on, or within text the `tspan` it is, with neither its
 *  place nor its group's effects; a `<use>` the copy left one, which draws
 *  what it names. */
function unboxed(copied: Element): Element {
  const attribs: Record<string, string> = {};
  for (const [name, value] of Object.entries(copied.attribs)) {
    if (UNBOXED_DROPS.has(name.toLowerCase())) continue;
    if (name === 'style') {
      const kept = value
        .split(';')
        .filter((d) => {
          const colon = d.indexOf(':');
          return (
            colon >= 0 &&
            !UNBOXED_DROPS.has(d.slice(0, colon).trim().toLowerCase())
          );
        })
        .join(';');
      if (kept) attribs.style = kept;
      continue;
    }
    attribs[name] = value;
  }
  // a `<use>` not drawn as a group of its copy stays one, which draws what
  // it names in its place
  const local = localName(copied.name);
  const name =
    local === 'tspan' || local === 'textpath'
      ? 'tspan'
      : local === 'use'
        ? copied.name
        : 'g';
  return new Element(name, attribs, copied.children);
}

/** Whether a path in the drawing has an error in its data, which the copy
 *  cuts it at (`pathDataPrefix`): ntk's parser never sees what is past it. */
function pathsToCut(root: Element): boolean {
  const walk = (el: Element): boolean => {
    if (localName(el.name) === 'path') {
      const d = el.attribs.d;
      if (d !== undefined && pathDataPrefix(d) !== d) return true;
    }
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const local = localName((child as Element).name);
      if (local !== 'foreignobject' && walk(child as Element)) return true;
    }
    return false;
  };
  return walk(root);
}

function coloursToWorkOut(root: Element): boolean {
  const walk = (el: Element): boolean => {
    const attribs = el.attribs;
    for (const name in attribs) {
      if (name !== 'style' && !COLOUR_PROPERTIES.has(name)) continue;
      if (WORKED_COLOUR.test(attribs[name])) return true;
    }
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const local = localName((child as Element).name);
      // what a `<foreignObject>` holds is HTML, and not the drawing's
      if (local !== 'foreignobject' && walk(child as Element)) return true;
    }
    return false;
  };
  return walk(root);
}

/** A colour as a drawing context reads it, or null for no colour. */
function workedColour(
  value: string,
  scheme: 'light' | 'dark',
  /** What `currentcolor` in it is. */
  ink: string,
): string | null {
  const text = value.trim().replace(/\s*!important$/i, '');
  const picked = LIGHT_DARK.test(text) ? lightDark(text, scheme) : text;
  const color = picked === null ? null : parseColor(picked);
  return color === null || color === 'currentColor'
    ? color
    : inkColor(color, ink);
}

/**
 * An element's attributes with what `coloursToWorkOut` finds worked out, and
 * what comes to no colour dropped, as CSS drops an invalid declaration: an
 * earlier `fill` in the same `style` then stands, as it does in a browser.
 */
function workOutColours(
  attribs: Record<string, string>,
  scheme: 'light' | 'dark',
  ink: string,
): void {
  for (const name in attribs) {
    if (!COLOUR_PROPERTIES.has(name) || !WORKED_COLOUR.test(attribs[name])) {
      continue;
    }
    const colour = workedColour(attribs[name], scheme, ink);
    if (colour !== null) attribs[name] = colour;
    else if (!attribs[name].includes('url(')) delete attribs[name];
  }
  const style = attribs.style;
  if (!style || !WORKED_COLOUR.test(style)) return;
  const kept: string[] = [];
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    const name = declaration.slice(0, colon).trim().toLowerCase();
    if (
      colon <= 0 ||
      !COLOUR_PROPERTIES.has(name) ||
      !WORKED_COLOUR.test(declaration)
    ) {
      kept.push(declaration);
      continue;
    }
    const value = declaration.slice(colon + 1);
    const colour = workedColour(value, scheme, ink);
    if (colour !== null) kept.push(`${name}:${colour}`);
    else if (value.includes('url(')) kept.push(declaration);
  }
  attribs.style = kept.join(';');
}

/** What a drawing's own sheets say, one after another. */
function styleText(root: Element): string {
  let text = '';
  const stack: Element[] = [root];
  for (let el = stack.pop(); el; el = stack.pop()) {
    const sheet = localName(el.name) === 'style';
    for (const child of el.children) {
      if (child instanceof Element) stack.push(child);
      else if (sheet && 'data' in child) text += `${child.data}\n`;
    }
  }
  return text;
}

/** Whether an element under a root is a `<text>`. */
function holdsText(root: Element): boolean {
  return holdsAny(root, TEXT);
}

const TEXT: ReadonlySet<string> = new Set(['text']);
/** What of a drawing is no path a context draws through its matrix. */
const NOT_PATHS: ReadonlySet<string> = new Set([
  'text',
  'image',
  'foreignobject',
  'mask',
  'pattern',
  'filter',
]);

/** Whether an element of one of these names is under a root. */
function holdsAny(root: Element, names: ReadonlySet<string>): boolean {
  const stack: Element[] = [root];
  for (let el = stack.pop(); el; el = stack.pop()) {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      if (names.has(localName((child as Element).name))) return true;
      stack.push(child as Element);
    }
  }
  return false;
}

/** The elements under a root by their ids, the first of each. */
function idsUnder(root: Element): Map<string, Element> {
  const ids = new Map<string, Element>();
  const walk = (el: Element): void => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const tag = child as Element;
      const id = tag.attribs.id;
      if (id && !ids.has(id)) ids.set(id, tag);
      walk(tag);
    }
  };
  walk(root);
  return ids;
}

/**
 * Whether a `<use>` under the root is one `SvgView` cannot draw as it
 * stands: it looks a reference up among the root's own elements, and draws
 * a `<symbol>` as its children where they are, with the `<use>`'s paint.
 * So one to an element outside the root — an icon sprite's, a hidden
 * `<svg>` of symbols at the top of the page — one to a symbol with a
 * `viewBox`, a size or a paint of its own, and one that sizes the viewport
 * of a symbol or an `<svg>` are drawn from a copy (`copyTree`).
 */
function needsExpanding(root: Element): boolean {
  let ids: Map<string, Element> | null = null;
  const walk = (el: Element): boolean => {
    for (const child of el.children) {
      if (child.type !== 'tag') continue;
      const tag = child as Element;
      if (localName(tag.name) === 'use') {
        // one into another document draws what is in no tree `SvgView` has
        if (externalHref(tag)) return true;
        const id = useHref(tag);
        if (id !== null) {
          // an encoded id is no id `SvgView` finds
          if (encodedHref(tag)) return true;
          ids ??= idsUnder(root);
          const target = ids.get(id);
          if (!target) return true;
          const kind = localName(target.name);
          if (
            kind === 'symbol' &&
            (viewBoxOf(target) ||
              symbolOwn(target) ||
              sizeGiven(target.attribs.width) ||
              sizeGiven(target.attribs.height))
          ) {
            return true;
          }
          // a viewport the `<use>` sizes
          if (
            (kind === 'symbol' || kind === 'svg') &&
            (sizeGiven(tag.attribs.width) || sizeGiven(tag.attribs.height))
          ) {
            return true;
          }
        }
      }
      if (walk(tag)) return true;
    }
    return false;
  };
  return walk(root);
}

/**
 * Whether an element under a root names one outside it by a `url(#…)`
 * (`urlIds`): `SvgView` looks a reference up among the root's own
 * elements, so the drawing is drawn from a copy that has it (`copyTree`).
 */
/** A `url()` the copy reads again (`readReferences`): one with a
 *  percent-encoded id, or one a fallback follows. */
const URL_TO_READ =
  /url\([^)]*(?:%[0-9a-f]{2}[^)]*\)|\)\s*\S)|url\(\s*(?:['"]\s+#|['"]#[^'")]*\s['"])/i;

/** Whether an element's reference to another has white space round it, which
 *  a URL is read without (URL Standard, 4.4) and `SvgView` reads with it. */
function spacedReference(attribs: Record<string, string>): boolean {
  const href = attribs.href ?? attribs['xlink:href'];
  if (href && href !== href.trim() && href.trimStart()[0] === '#') return true;
  for (const name of ['fill', 'stroke', 'style', ...REFERRING_ATTRS]) {
    const value = attribs[name];
    if (value && SPACED_URL.test(value)) return true;
  }
  return false;
}

const SPACED_URL = /url\(\s*(?:['"]\s+#|['"]#[^'")]*\s['"])/i;

/** Whether an element under a root has one. */
function spacedUnder(root: Element): boolean {
  return (
    spacedReference(root.attribs) ||
    root.children.some((c) => c.type === 'tag' && spacedUnder(c as Element))
  );
}

/** The attributes besides a paint's that name an element by a `url()`. */
const REFERRING_ATTRS = [
  'clip-path',
  'mask',
  'filter',
  'marker-start',
  'marker-mid',
  'marker-end',
];

/** A `url(#…)` and what follows it in a property's value. */
const URL_REF = /^\s*url\(\s*(['"]?)\s*#([^'")]*?)\s*\1\s*\)\s*(.*)$/is;

/** Any other `url()`, and what follows it. */
const FAR_URL_REF = /^\s*url\(\s*(?:"[^"]*"|'[^']*'|[^'")]*)\s*\)\s*(.*)$/is;

/**
 * A paint `SvgView` draws (SVG 2, 13.2): a `url()` to a paint server stays,
 * by the id it decodes to, and one that names none is its fallback, or
 * `none` where it has none. `SvgView` reads neither the fallback nor a
 * percent-encoded id, and drew nothing for either. One of another document
 * is read by now into the copy's own (`dataRefs`), so one still written so
 * names nothing: it is not in, or is another origin's, or has no such
 * element (WPT's url-processing-fetch-properties-002). Null where it is no
 * `url()`.
 */
function readPaint(
  value: string,
  find: (id: string) => Element | null,
): string | null {
  const m = URL_REF.exec(value);
  if (!m) {
    const far = FAR_URL_REF.exec(value);
    return far && (far[1].trim() || 'none');
  }
  const id = decodedId(m[2]);
  const fallback = m[3].trim();
  const found = find(id);
  const name = found ? localName(found.name) : '';
  if (
    name === 'lineargradient' ||
    name === 'radialgradient' ||
    name === 'pattern'
  ) {
    return fallback ? `url(#${id}) ${fallback}` : `url(#${id})`;
  }
  return fallback || 'none';
}

/** An element's `url()`s, in its attributes and its `style`, read as a
 *  browser reads them: by the id they decode to, a paint by `readPaint`. */
function readReferences(
  attribs: Record<string, string>,
  find: (id: string) => Element | null,
): void {
  const read = (name: string, value: string): string => {
    if (name === 'fill' || name === 'stroke') {
      return readPaint(value, find) ?? value;
    }
    const m = URL_REF.exec(value);
    return m ? `url(#${decodedId(m[2])})${m[3] ? ` ${m[3]}` : ''}` : value;
  };
  for (const name of ['fill', 'stroke', ...REFERRING_ATTRS]) {
    const value = attribs[name];
    if (value !== undefined && value.includes('url(')) {
      attribs[name] = read(name, value);
    }
  }
  if (attribs.style?.includes('url(')) {
    attribs.style = attribs.style
      .split(';')
      .map((declaration) => {
        const colon = declaration.indexOf(':');
        if (colon < 0) return declaration;
        const name = declaration.slice(0, colon).trim().toLowerCase();
        if (
          name !== 'fill' &&
          name !== 'stroke' &&
          !REFERRING_ATTRS.includes(name)
        ) {
          return declaration;
        }
        const value = declaration.slice(colon + 1);
        return value.includes('url(')
          ? `${name}:${read(name, value)}`
          : declaration;
      })
      .join(';');
  }
}

function refersOutside(root: Element): boolean {
  let ids: Map<string, Element> | null = null;
  let outside = false;
  const name = (id: string): void => {
    if (outside) return;
    ids ??= idsUnder(root);
    if (!ids.has(id) && root.attribs.id !== id) outside = true;
  };
  const stack: Element[] = [root];
  for (let el = stack.pop(); el && !outside; el = stack.pop()) {
    urlIds(el.name, el.attribs, name);
    // and a `url()` into a `data:` document, or into one of a URL of its
    // own, which the copy brings in (`dataRefs`)
    for (const key in el.attribs) {
      const value = el.attribs[key];
      if (value.includes('url(') && value.includes('data:image/svg+xml')) {
        outside = true;
      }
    }
    urlDocuments(el.attribs, () => void (outside = true));
    // what a `<foreignObject>` holds is HTML, and not the drawing's
    if (localName(el.name) === 'foreignobject') continue;
    for (const child of el.children) {
      if (child.type === 'tag') stack.push(child as Element);
    }
  }
  return outside;
}

function documentOf(el: Element): ParentNode {
  let top: ParentNode = el;
  while (top.parent) top = top.parent;
  return top;
}

/** The last node of a document, in its order: what a document that is
 *  still arriving has another of once more of it has. */
function lastNode(top: ParentNode): ChildNode | null {
  let last: ChildNode | null = top.lastChild;
  while (last && 'lastChild' in last && last.lastChild) last = last.lastChild;
  return last;
}

/** Where a part of a document ends: its last node, and the length of that
 *  node's text where it is text, since a chunk's text goes on the end of
 *  the text before it (domhandler's `ontext`) and leaves the node as it
 *  was. What a document that is still arriving appends to the part moves
 *  it, and what it appends after the part does not. */
interface End {
  top: ParentNode;
  last: ChildNode | null;
  text: number;
}

function endOf(top: ParentNode): End {
  const last = lastNode(top);
  return { top, last, text: last?.type === 'text' ? last.data.length : -1 };
}

/** Whether more of a part has arrived since its `End` was taken. */
function moved(end: End): boolean {
  const last = lastNode(end.top);
  if (last !== end.last) return true;
  return last?.type === 'text' && last.data.length !== end.text;
}

/** Where what a drawing names by an id is looked for: its document, or the
 *  canvas a script may draw it into, whose picture finds nothing outside: a
 *  gradient there may be in a colour the page may not read. A `<use>` is
 *  another thing: what it copies is drawn as its own, and is found wherever
 *  it is. */
function namesIn(root: Element): ParentNode {
  return drawableCanvasOf(root) ?? documentOf(root);
}

/** The first element of a document with an id, in its order. */
function elementById(top: ParentNode, id: string): Element | null {
  const stack: ChildNode[] = [...top.children].reverse();
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (node.type !== 'tag') continue;
    const el = node as Element;
    if (el.attribs.id === id) return el;
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      stack.push(el.children[i]);
    }
  }
  return null;
}

/** How deep a `<use>` may be of a `<use>`: one that reaches itself stops. */
const USE_DEPTH = 8;

/** Whether a `<use>`'s or a symbol's `width` or `height` sizes its
 *  viewport: anything but none, `auto` or what is no length (SVG 2, 5.6.3). */
function sizeGiven(value: string | undefined): boolean {
  return sizeOf(value) !== null;
}

/** The viewport a nested `<svg>` makes in one of `[width, height]` user
 *  units, which what it holds is of: its `viewBox`'s size where it has one,
 *  else its `width` and `height`, a percentage of the viewport around it
 *  and all of it where unset, as `SvgView`'s `_renderViewport` has it. */
function nestedViewport(
  el: Element,
  attribs: Record<string, string>,
  [pw, ph]: [number, number],
): [number, number] {
  const box = viewBoxOf(el);
  if (box) return [box[2], box[3]];
  const along = (value: string | undefined, of: number): number => {
    const v = (value ?? '').trim();
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return of;
    return v.endsWith('%') ? (n / 100) * of : n;
  };
  return [along(attribs.width, pw), along(attribs.height, ph)];
}

/** What is drawn in a user space of its own, whose matrix to the drawing's
 *  is where it is used. */
const OWN_SPACES = new Set(['marker', 'pattern', 'mask', 'clippath', 'symbol']);

/** A matrix after `m`, of what is drawn in the space `m` is from. */
function under(m: Matrix, inner: Matrix | null): Matrix {
  return inner ? multiply(m, inner) : m;
}

/** The matrix a nested viewport of `[pw, ph]` puts what is in it through:
 *  its place, and its `viewBox` fitted to its size. */
function viewportMatrix(
  el: Element,
  attribs: Record<string, string>,
  [pw, ph]: [number, number],
): Matrix {
  const along = (value: string | undefined, of: number, or: number) => {
    const v = (value ?? '').trim();
    const length = parseFloat(v);
    if (!Number.isFinite(length)) return or;
    return v.endsWith('%') ? (length / 100) * of : length;
  };
  const x = along(attribs.x, pw, 0);
  const y = along(attribs.y, ph, 0);
  const box = viewBoxOf(el);
  if (!box) return [1, 0, 0, 1, x, y];
  return (
    svgTransform(
      fitTransform(
        box,
        x,
        y,
        along(attribs.width, pw, pw),
        along(attribs.height, ph, ph),
        svgAttr(el, 'preserveAspectRatio'),
      ),
    ) ?? [1, 0, 0, 1, x, y]
  );
}

/** A `width` or a `height` that sizes a viewport, as written, or null. */
function sizeOf(value: string | undefined): string | null {
  if (value === undefined) return null;
  const v = value.trim();
  if (!v || v.toLowerCase() === 'auto' || !/^[+]?(?:\d|\.\d)/.test(v)) {
    return null;
  }
  return v;
}

/** The transform that fits a `viewBox` into a viewport at `x`, `y`, as
 *  `preserveAspectRatio` says (SVG 2, 8.2). */
function fitTransform(
  box: [number, number, number, number],
  x: number,
  y: number,
  width: number,
  height: number,
  preserve: string | undefined,
): string {
  const fit = (preserve ?? '').trim().split(/\s+/);
  if (fit[0] === 'defer') fit.shift();
  let sx = width / box[2];
  let sy = height / box[3];
  if (fit[0] !== 'none') {
    const align = ALIGN.exec(fit[0] ?? '') ?? ['xMidYMid', 'Mid', 'Mid'];
    const scale = fit[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    x += (width - box[2] * scale) * AT[align[1]];
    y += (height - box[3] * scale) * AT[align[2]];
    sx = scale;
    sy = scale;
  }
  return `translate(${x - box[0] * sx},${y - box[1] * sy}) scale(${sx},${sy})`;
}

/** A paint that is the element's a marker or a `<use>` is drawn for, which
 *  `SvgView` resolves against the `<use>` it draws a copy through. */
const CONTEXT_PAINT = /\bcontext-(?:fill|stroke)\b/i;

/**
 * Whether what a `<use>` is copied as paints with its context's paint
 * (`CONTEXT_PAINT`), which a group the copy is put in has none of: such a
 * copy is drawn through a `<use>` of its own (`copyTree`).
 */
function paintsWithContext(nodes: readonly ChildNode[]): boolean {
  const stack = [...nodes];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (node.type !== 'tag') continue;
    const { attribs, children } = node as Element;
    if (
      (attribs.fill && CONTEXT_PAINT.test(attribs.fill)) ||
      (attribs.stroke && CONTEXT_PAINT.test(attribs.stroke)) ||
      (attribs.style && CONTEXT_PAINT.test(attribs.style))
    ) {
      return true;
    }
    stack.push(...children);
  }
  return false;
}

/** The ids of the copies `paintsWithContext` puts in a `<defs>`: with a
 *  space in them, which no id a document can name by a `url()` has. */
const CONTEXT_COPY = 'rx-context copy ';

/** The id of a `<clipPath>` made of a basic shape (`clipCopies`). */
const CLIP_COPY = 'rx-clip-copy-\u2063';

/** The ids of what a drawing's element's CSS mask is made into
 *  (`maskCopied`): its `<mask>`, its gradients, and a `<mask>` a layer
 *  names copied with the type the layer's mode gives it. */
const MASK_COPY_ID = 'rx-mask-copy-\u2063';

/** What a `<use>` says of where its element goes, and not of how it looks:
 *  the rest is the group's the element is drawn in. */
const USE_PLACEMENT = new Set([
  'href',
  'xlink:href',
  'x',
  'y',
  'width',
  'height',
]);

/** A `<symbol>`'s attributes that paint what is in it: its presentation
 *  attributes and its `style` (SVG 2, 6.3). Not where it goes, the viewport
 *  it makes or a name, which a symbol's copy is no group to have. */
const SYMBOL_PAINTS = new Set([
  'style',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'color',
  'opacity',
  'visibility',
  'display',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'text-anchor',
]);

/** A `<symbol>`'s own attributes that paint what is in it, or null where
 *  it has none: Chrome draws a sprite's `<symbol fill="…">` in that fill,
 *  where `SvgView` draws a symbol's children alone. */
function symbolOwn(symbol: Element): Record<string, string> | null {
  let kept: Record<string, string> | null = null;
  for (const name in symbol.attribs) {
    if (SYMBOL_PAINTS.has(name)) (kept ??= {})[name] = symbol.attribs[name];
  }
  return kept;
}

/**
 * The tree `SvgView` reads, where the document's own will not do: with
 * local names — `SvgView` knows `rect`, not `svg:rect`, and a prefix is
 * dropped only where it is bound to SVG — and with its percentages resolved
 * against a viewport of `[width, height]` user units, where one is given;
 * and with each `<use>` that `SvgView` cannot draw (`needsExpanding`) as a
 * group of what it refers to (SVG 2, 5.5): the element, from wherever in
 * the document it is, or a symbol's children, its `viewBox` fitted to the
 * viewport the `<use>` gives it — its `width` and `height`, and all of the
 * drawing's where it has none. `named` is told what each id it looks for
 * outside the root comes to.
 *
 * And with what the document's rules give each element (`shapes`), where
 * `SvgView` reads an element's own: at the end of its `style`, over its
 * presentation attributes and over what that attribute says, which the
 * cascade that made them has weighed already. An element a rule gives
 * `display: none` is left out, with what is in it, and a shape one hides
 * — `visibility` is inherited, and a shape in a hidden group may be shown
 * again — is left out alone. What a `<use>` draws has what the rules give
 * its copy (`ShapeStyles.used`), which may not be what they give the
 * element where it stands, so where they give anything, every `<use>` is
 * drawn from a copy here.
 */
function copyTree(
  root: Element,
  viewport: [number, number] | null,
  named: Named,
  shapes: ShapeStyles | null = null,
  lengths: Lengths = DEFAULT_LENGTHS,
  /** The scheme its colours are worked out in, where any has to be
   *  (`coloursToWorkOut`). */
  scheme: 'light' | 'dark' | null = null,
  /** The images of its masks' layers that came to nothing
   *  (`MaskImagePainter.failed`), which `maskCopied` leaves out. */
  failedImages: ReadonlySet<string> | null = null,
  /** Whether what SMIL sets on its elements is drawn (`ANIMATED`): an SVG
   *  image's, whose animations its own clock runs (`SmilImage`), or an
   *  inline drawing's, whose the page's scripts run. */
  animated = false,
  /** The matrix from the root's user space to the host coordinate space, a
   *  CSS pixel a unit, where a stroke in it does not scale
   *  (`nonScalingStroke`); null where none is asked for. */
  host: Matrix | null = null,
  /** How its texts are set, where `SvgView` would set one otherwise. */
  texts: PlacedTexts | null = null,
  /** What `currentcolor` is at the root. */
  rootInk = '#000000',
  /** Whether something in it says what it paints first (`paint-order`). */
  orders = false,
  /** Whether a text in it casts a shadow (`text-shadow`). */
  shadows = false,
  /** What the root is given once it is copied, as declarations
   *  (`withPaint`), which what is in it inherits. */
  rootStyle = '',
): Element {
  const colon = root.name.indexOf(':');
  const prefix = colon < 0 ? null : `${root.name.slice(0, colon)}:`;
  const strip = (name: string): string =>
    prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
  /** The diagonal of the viewport a percentage of a radius is of. */
  const diagonal = (): number =>
    viewport ? Math.sqrt((viewport[0] ** 2 + viewport[1] ** 2) / 2) : 0;
  let ids: Map<string, Element> | null = null;
  /** Where what is being copied is of another document, a `<use>`'s into
   *  an icon sprite: that document's elements by their ids, which what it
   *  names is found among first, and the element the `<use>` drew, what
   *  is copied with it. */
  let foreign: Map<string, Element> | null = null;
  let foreignTop: Element | null = null;
  /** And its URL, which a `<use>` in it is relative to. */
  let foreignUrl = '';
  /** And what that document's own sheets give its elements. */
  let foreignStyles: ReadonlyMap<Element, ShapeStyle> | null = null;
  /** Whether `el` is `foreignTop` or in it: copied with it already. */
  const inForeignTop = (el: Element): boolean => {
    for (let at: Element | null = el; at; at = at.parent as Element | null) {
      if (at === foreignTop) return true;
      if (at.type !== 'tag') return false;
    }
    return false;
  };
  /** The matrix from the user space of what is being copied to the host's,
   *  or null in what is drawn in a space of its own: a marker, a pattern. */
  let matrix = host;
  /** The copy of each element in a `<text>` whose characters are placed one
   *  by one, while it is copied (`lettered`). */
  let inText: Map<Element, Element> | null = null;
  /** What `currentcolor` is where the copy has come to, and the order a
   *  shape is painted in there, both inherited. */
  let ink = rootInk;
  let order: string[] | null = null;
  /** The shadows a text casts there, inherited as well. */
  let shadow: BoxShadow[] | null = null;
  /** Those of them a `::selection` cast (`SELECTION_SHADOW`). */
  const selected = new Set<BoxShadow>();
  if (shadows) {
    // what the root's box casts, its rules' among them (`textInherited`)
    const said = declared({ style: rootStyle }, 'text-shadow');
    const list =
      said && parseBoxShadow(said, unitsOf(lengths.em, lengths), true);
    if (list) shadow = drawnShadows(list);
  }
  /** What an element of its attributes fills or strokes with, in the
   *  ancestors the copy is in: `none` where it does not. */
  const paintIn = (
    attribs: Record<string, string>,
    what: 'fill' | 'stroke',
  ): string => {
    const said = (of: Record<string, string>): string | undefined => {
      const value = declared(of, what) ?? of[what]?.trim();
      return value === 'inherit' ? undefined : value;
    };
    let value = said(attribs);
    for (let i = ancestry.length - 1; value === undefined && i >= 0; i -= 1) {
      value =
        (i === 0 ? said({ style: rootStyle }) : undefined) ?? said(ancestry[i]);
    }
    return value ?? (what === 'fill' ? '#000000' : 'none');
  };
  /**
   * A `<text>` with its shadows under it, and its fill and its stroke in the
   * order `paint-order` says (SVG 2, 11.10 and 13.8), where `SvgView` fills
   * it and no more: once for each, in a group that does what is done to all
   * of it. Only what is painted first casts a shadow, as in
   * Chrome, or a stroke's would be over the fill. Null where `SvgView` draws
   * it right.
   */
  const paintedText = (
    el: Element,
    attribs: Record<string, string>,
    shadow: readonly BoxShadow[] | null,
    order: readonly string[] | null,
    ink: string,
    /** Whether any of it is stroked. */
    strokes: boolean,
    shape: (own: Record<string, string>, outlined?: boolean) => Element,
  ): Element | null => {
    const paints = (order ?? ['fill', 'stroke']).filter(
      (what): what is 'fill' | 'stroke' =>
        what !== 'markers' &&
        (what === 'stroke' ? strokes : paintIn(attribs, 'fill') !== 'none'),
    );
    if (!paints.length || !(shadow || strokes)) return null;
    const [own, after] = splitAfterFilter(attribs);
    // a stroke is drawn along the outlines of its glyphs, and a fill as text
    const drawn = (what: 'fill' | 'stroke', colour?: string): Element =>
      onlyPaint(shape(own, what === 'stroke'), what, colour);
    const layers: Element[] = [];
    for (const [i, cast] of [...(shadow ?? []).entries()].reverse()) {
      // as opaque as what casts it
      const colour = fadeColor(
        inkColor(cast.color, ink),
        paintAlpha(paintIn(attribs, paints[0])),
      );
      let made = drawn(paints[0], colour);
      if (cast.blur > 0 && (filtering ??= drawsForeignObjects())) {
        made = stood(
          {
            element: el,
            // a shadow's blur is twice its deviation (CSS Backgrounds 3, 6.2)
            list: [{ fn: 'blur', radius: cast.blur / 2 }],
            filters: new Map(),
            solo: null,
            viewport: viewport ?? [300, 150],
            imageIds: [],
            images: new Map(),
            dataImages: new Map(),
            blend: null,
            isolate: false,
            luminance: inLuminance,
            shadow: i,
          },
          made,
        );
      }
      layers.push(
        new Element('g', { transform: `translate(${cast.x} ${cast.y})` }, [
          made,
        ]),
      );
    }
    for (const what of paints) layers.push(drawn(what));
    return new Element('g', after, layers);
  };
  /** An object that stands for what a job draws, which is `made`. */
  const stood = (job: DrawingFilter, made: Element): Element => {
    jobs.push({ job, made, chain: ancestry.slice() });
    const stand = new Element(
      'foreignObject',
      {
        x: '-1e6',
        y: '-1e6',
        width: '2e6',
        height: '2e6',
        // handed over however hidden its element is, which only the
        // element's own drawing is: a filter's result is drawn
        visibility: 'visible',
      },
      [],
    );
    FILTER_JOBS.set(stand, job);
    return stand;
  };
  /** An element of the document by its id, in the root first. */
  const byId = (id: string): Element | null => {
    ids ??= idsUnder(root);
    return ids.get(id) ?? elementById(namesIn(root), id);
  };
  /**
   * A gradient's attributes as `SvgView` is to read them, and its stops where
   * they are not to be the ones in it, null where they are. A length in a
   * unit is the number of user units it is (WPT's
   * gradient-objectBoundingBox-absolute-units), and in the user space a
   * percentage is of the viewport; a focal radius (SVG 2, 14.2.3), which
   * `SvgView` knows nothing of, moves each stop out by as much; a mix in
   * linear RGB is cut into runs it is straight along; and a stop of
   * `currentcolor` has its own.
   */
  const settleGradient = (
    el: Element,
    attribs: Record<string, string>,
    size: number,
    styles: ReadonlyMap<Element, ShapeStyle> | null,
  ): Element[] | null => {
    const chain = serverChain(el, byId);
    const own = (name: string): string | undefined => {
      const mine = attribs[name] ?? attribs[name.toLowerCase()];
      if (mine !== undefined) return mine;
      for (const from of chain.slice(1)) {
        const v = from.attribs[name] ?? from.attribs[name.toLowerCase()];
        if (v !== undefined) return v;
      }
      return undefined;
    };
    const inUser = own('gradientUnits')?.trim() === 'userSpaceOnUse';
    const [vw, vh] = viewport ?? [300, 150];
    const settled = (name: string, value: string): string => {
      const v = value.trim();
      if (v.endsWith('%') && !inUser) return v;
      const of = /^(?:x[12]|[cf]x)$/.test(name)
        ? vw
        : /^r$|^fr$/.test(name)
          ? Math.sqrt((vw * vw + vh * vh) / 2)
          : vh;
      const n = geometryLength(v, inUser ? of : 1, size, lengths);
      return n === null ? v : String(n);
    };
    for (const name of GRADIENT_LENGTHS) {
      if (attribs[name] !== undefined) {
        attribs[name] = settled(name, attribs[name]);
      }
    }
    // and those it does not say itself: a template's, which may be written for
    // its shape's box, or the default, which `SvgView` takes for a fraction of
    // a user unit — `x2`, 100%, was one, and all of the shape past it the last
    // stop's colour (WPT's svg-gradientTransform-combination-001)
    if (inUser) {
      const ends = new Map(GRADIENT_DEFAULTS[localName(el.name)]);
      for (const name of GRADIENT_LENGTHS) {
        if (attribs[name] !== undefined) continue;
        const value = own(name) ?? ends.get(name);
        if (value !== undefined && !Number.isFinite(Number(value))) {
          attribs[name] = settled(name, value);
        }
      }
    }
    const holder = chain.find((from) =>
      from.children.some(
        (c) => c.type === 'tag' && localName((c as Element).name) === 'stop',
      ),
    );
    if (!holder) return null;
    const radius = (name: string, fallback: number): number => {
      const v = own(name);
      if (v === undefined) return fallback;
      const text = settled(name, v);
      const n = parseFloat(text);
      return Number.isFinite(n) ? (text.endsWith('%') ? n / 100 : n) : fallback;
    };
    const radial = localName(el.name) === 'radialgradient';
    const r = radial ? radius('r', inUser ? 0 : 0.5) : 0;
    const from = radial && r > 0 ? Math.min(1, radius('fr', 0) / r) : 0;
    let linear: string | undefined;
    for (
      let at: AnyNode | null = el;
      at?.type === 'tag' && linear === undefined;
      at = at.parent as AnyNode | null
    ) {
      const e = at as Element;
      linear =
        styles?.get(e)?.['color-interpolation'] ??
        declared(e.attribs, 'color-interpolation') ??
        e.attribs['color-interpolation'];
    }
    const mixed = linear?.trim().toLowerCase() === 'linearrgb';
    /** What a stop's `currentcolor` is: its own colour. */
    const inkAt = (stop: Element): string => {
      for (
        let at: AnyNode | null = stop;
        at?.type === 'tag';
        at = at.parent as AnyNode | null
      ) {
        const e = at as Element;
        const said =
          styles?.get(e)?.color ??
          declared(e.attribs, 'color') ??
          e.attribs.color;
        const color = said ? parseColor(said) : null;
        if (color !== null && color !== 'currentColor') return color;
        if (e === root) break;
      }
      return rootInk;
    };
    const stops: { offset: number; color: string; opacity: number }[] = [];
    let waits = false;
    let last = 0;
    for (const child of holder.children) {
      if (child.type !== 'tag') continue;
      const stop = child as Element;
      if (localName(stop.name) !== 'stop') continue;
      const read = (name: string): string | undefined =>
        ANIMATED.get(stop)?.get(name) ??
        styles?.get(stop)?.[name] ??
        declared(stop.attribs, name) ??
        stop.attribs[name];
      const said = read('stop-color') ?? '#000000';
      const color = parseColor(said) ?? '#000000';
      if (/currentcolor/i.test(said)) waits = true;
      const text = (
        (animated ? ANIMATED.get(stop)?.get('offset') : undefined) ??
        stop.attribs.offset ??
        '0'
      ).trim();
      const n = parseFloat(text);
      const offset = Number.isFinite(n)
        ? text.endsWith('%')
          ? n / 100
          : n
        : 0;
      // each no earlier than the one before it (SVG 2, 14.2.4)
      last = Math.max(last, Math.min(1, Math.max(0, offset)));
      const alpha = parseAlpha(read('stop-opacity') ?? '1');
      stops.push({
        offset: last,
        color: inkColor(color, inkAt(stop)),
        opacity: alpha ?? 1,
      });
    }
    if (!(from > 0) && !mixed && !waits) return null;
    const out: Element[] = [];
    const put = (offset: number, color: string, opacity: number): void => {
      out.push(
        new Element(
          'stop',
          {
            offset: String(+(from + offset * (1 - from)).toFixed(6)),
            'stop-color': color,
            ...(opacity < 1 && { 'stop-opacity': String(opacity) }),
          },
          [],
        ),
      );
    };
    stops.forEach((stop, i) => {
      const before = stops[i - 1];
      if (mixed && before && stop.offset > before.offset) {
        const a = rgbaOf(before.color);
        const b = rgbaOf(stop.color);
        for (let k = 1; a && b && k < LINEAR_STEPS; k += 1) {
          const t = k / LINEAR_STEPS;
          const at = (x: number, y: number): number => {
            const v = toLinear(x) + (toLinear(y) - toLinear(x)) * t;
            return Math.round(fromLinear(v) * 255);
          };
          put(
            before.offset + (stop.offset - before.offset) * t,
            `rgba(${at(a[0], b[0])}, ${at(a[1], b[1])}, ${at(a[2], b[2])}, ${+(a[3] + (b[3] - a[3]) * t).toFixed(4)})`,
            before.opacity + (stop.opacity - before.opacity) * t,
          );
        }
      }
      put(stop.offset, stop.color, stop.opacity);
    });
    return out;
  };
  /** Whether the element being copied is in a `<symbol>`, whose viewport
   *  is the one each `<use>` of it is in, which the copy does not know. */
  let inSymbol = false;
  // whether what is copied is in a `<mask>` that masks by luminance
  let inLuminance = false;
  /** The `<svg>` a `<use>` copies at its own size, and that size. */
  let resizing: {
    el: Element;
    width: string | null;
    height: string | null;
  } | null = null;
  /** Whether an element holds a percentage `SvgView` would read as the
   *  number before it, by the element. */
  const percents = new Map<Element, boolean>();
  const holdsPercent = (el: Element): boolean => {
    let found = percents.get(el);
    if (found === undefined) {
      found = false;
      for (const child of el.children) {
        if (child.type !== 'tag') continue;
        const tag = child as Element;
        const local = localName(tag.name);
        if (OWN_UNITS.has(local)) {
          if (local !== 'pattern' || !holdsPercent(tag)) continue;
          found = true;
          break;
        }
        for (const name in tag.attribs) {
          if (PERCENT_OF[name] && tag.attribs[name].includes('%')) {
            found = true;
            break;
          }
        }
        if (found || holdsPercent(tag)) {
          found = true;
          break;
        }
      }
      percents.set(el, found);
    }
    return found;
  };
  /** What each element copied so far hands on, root first: what a
   *  filtered element is drawn alone in. */
  const ancestry: Record<string, string>[] = [];
  const jobs: {
    job: DrawingFilter;
    made: Element;
    chain: Record<string, string>[];
  }[] = [];
  // asked of the view only where an element has a filter: the probe draws
  let filtering: boolean | undefined;
  const expand = (
    use: Element,
    resolve: boolean,
    depth: number,
    hidden: boolean,
    /** What the rules give the `<use>`. */
    own: ShapeStyle | undefined,
    /** The `<use>`'s font size, which the copy inherits. */
    size: number,
  ): Element | null => {
    if (depth >= USE_DEPTH) return null;
    const id = useHref(use);
    const ext = id === null ? externalHref(use) : null;
    if (id === null && !ext) return null;
    if (ext && foreign) ext.url = urlFrom(foreignUrl, ext.url);
    ids ??= idsUnder(root);
    let inside: Element | undefined;
    let target: Element | null;
    /** The ids of the document the target is in, where it is another. */
    let from: Map<string, Element> | null = null;
    const wasStyles = foreignStyles;
    if (ext) {
      // an icon sprite's, which draws nothing until it is in, nor ever where
      // the document may not read it
      const drawing = readableDocument(root, ext.url);
      from = drawing?.ids() ?? null;
      target = from?.get(ext.id) ?? null;
    } else if (foreign?.has(id!)) {
      // one in another document into its own
      from = foreign;
      target = foreign.get(id!)!;
    } else {
      inside = ids.get(id!);
      target = inside ?? elementById(documentOf(root), id!);
      if (!inside) named.set(id!, target);
    }
    if (!target) return null;
    const wasForeign = foreign;
    const wasTop = foreignTop;
    const wasUrl = foreignUrl;
    if (from) {
      foreign = from;
      foreignTop = target;
      if (ext) {
        foreignUrl = ext.url;
        foreignStyles =
          readableDocument(root, ext.url)?.stylesAt(ext.id) ?? null;
      }
    }
    try {
      return expandTo(use, target, inside, resolve, depth, hidden, own, size);
    } finally {
      foreign = wasForeign;
      foreignTop = wasTop;
      foreignUrl = wasUrl;
      foreignStyles = wasStyles;
    }
  };
  const expandTo = (
    use: Element,
    target: Element,
    inside: Element | undefined,
    resolve: boolean,
    depth: number,
    hidden: boolean,
    own: ShapeStyle | undefined,
    size: number,
  ): Element | null => {
    const symbol = localName(target.name) === 'symbol';
    const box = symbol ? viewBoxOf(target) : null;
    const kept = symbol ? symbolOwn(target) : null;
    // a viewport the `<use>` sizes, or the symbol does (SVG 2, 5.6.3): a
    // symbol's of its `width` and `height`, or the `<use>`'s where it has
    // them, and an `<svg>`'s of the `<use>`'s over its own
    const sized = sizeGiven(use.attribs.width) || sizeGiven(use.attribs.height);
    const viewported =
      symbol &&
      (box !== null ||
        sized ||
        sizeGiven(target.attribs.width) ||
        sizeGiven(target.attribs.height));
    const resized = sized && localName(target.name) === 'svg';
    // a percentage in a symbol or an `<svg>` is of the viewport the `<use>`
    // is in, and `SvgView` reads one in a shape as the number before it
    const placesHere =
      resolve &&
      viewport !== null &&
      (symbol || localName(target.name) === 'svg') &&
      holdsPercent(target);
    // one of the root's own that `SvgView` draws as it is: with no
    // viewport to make, no paint of a symbol's own, no rule's styles and no
    // percentage to work out where it is used
    // and nothing in it that blends, which `SvgView` draws as `normal`
    // where it draws the `<use>` itself (`DrawingFilter`'s `blend`)
    if (
      inside &&
      !viewported &&
      !resized &&
      !kept &&
      !shapes &&
      !placesHere &&
      !encodedHref(use) &&
      !blendDeclared(target.attribs) &&
      !blendsUnder(target, null) &&
      // nor a stroke that is worked out where the copy is
      !(host && holdsNonScaling(target)) &&
      // nor an order to paint in, which the shapes in it inherit from it
      !(orders && (order !== null || ordersPaint(target)))
    ) {
      return null;
    }
    // what the rules give the copy, element by element
    const styles = foreign ? foreignStyles : (shapes?.used?.get(use) ?? null);
    const attribs: Record<string, string> = {};
    for (const name in use.attribs) {
      if (!USE_PLACEMENT.has(name)) attribs[name] = use.attribs[name];
    }
    if (own) restyle(attribs, own);
    const x = parseFloat(use.attribs.x ?? '') || 0;
    const y = parseFloat(use.attribs.y ?? '') || 0;
    const placed = x || y ? `translate(${x},${y})` : '';
    const transform = `${attribs.transform ?? ''} ${placed}`.trim();
    if (transform) attribs.transform = transform;
    // a length in a viewport the copy makes is of that
    const within = resolve;
    const children: ChildNode[] = [];
    const outer = viewport;
    const outerMatrix = matrix;
    if (matrix) matrix = under(matrix, svgTransform(transform));
    ancestry.push(handedOn(attribs));
    if (symbol) {
      // The symbol is the top of the copy, and paints what is in it: its
      // attributes, and what the rules give it there. `SvgView` draws a
      // symbol's children alone, so they go in a group that is it. Where
      // it stands a symbol is drawn by nobody, so `display: none` takes
      // nothing from it there (`UNDRAWN`); at the top of a copy it takes
      // the copy, as Chrome has it.
      const mine = styles?.get(target);
      const inner = hiddenIn(mine, hidden);
      // a nested `<svg>`, which `SvgView` fits a `viewBox` into and cuts
      // to (SVG 2, 5.6.3, as a symbol's UA `overflow: hidden` has it); a
      // CSS `width` on either is none of this (w3c/svgwg#1059)
      const port: Record<string, string> | null = viewported
        ? {
            width:
              sizeOf(use.attribs.width) ??
              sizeOf(target.attribs.width) ??
              '100%',
            height:
              sizeOf(use.attribs.height) ??
              sizeOf(target.attribs.height) ??
              '100%',
            overflow: svgAttr(target, 'overflow') ?? 'hidden',
          }
        : null;
      // what is in it is of that viewport
      if (port && viewport) {
        matrix &&= under(matrix, viewportMatrix(target, port, viewport));
        viewport = nestedViewport(target, port, viewport);
      }
      if (mine?.display !== 'none') {
        copyInto(children, target, within, depth + 1, inner, styles, size);
      }
      viewport = outer;
      if (kept || mine) {
        const paints = { ...kept };
        if (mine) restyle(paints, mine);
        const group = new Element('g', paints, children.splice(0));
        children.push(group);
      }
      if (port) {
        const vb = svgAttr(target, 'viewBox');
        if (vb !== undefined) port.viewBox = vb;
        const fit = svgAttr(target, 'preserveAspectRatio');
        if (fit !== undefined) port.preserveAspectRatio = fit;
        children.push(new Element('svg', port, children.splice(0)));
      }
    } else if (shown(target, hidden, styles)) {
      // an `<svg>`'s viewport is the `<use>`'s size where it has one
      if (resized) {
        resizing = {
          el: target,
          width: sizeOf(use.attribs.width),
          height: sizeOf(use.attribs.height),
        };
      }
      children.push(copy(target, within, depth + 1, hidden, styles, size));
      resizing = null;
      // its parts are not what another `<use>` names, which `SvgView` finds
      // by the last of an id: it drew the stroke of this one alone
      if (orders) withoutIds(children);
    }
    matrix = outerMatrix;
    ancestry.pop();
    if (paintsWithContext(children)) {
      // the `<use>` is what a `context-fill` in it paints: it stays one, of
      // a copy at the end of the tree, which is drawn as the group would be
      const id = `${CONTEXT_COPY}${contextCopies.length}`;
      contextCopies.push(new Element('g', { id }, children));
      return new Element('use', { ...attribs, href: `#${id}` }, []);
    }
    return new Element('g', attribs, children);
  };
  /** The copies of what a `<use>` draws that are drawn through one. */
  const contextCopies: Element[] = [];
  /** The `<clipPath>`s made of a basic shape an element is clipped to,
   *  which the cascade laid down as a path (`CLIP_PATH`): `SvgView` clips
   *  to a `<clipPath>` alone. Under an id no document can name, as a
   *  context copy's is. */
  const clipCopies: Element[] = [];
  const clipCopied = (own: ShapeStyle): ShapeStyle => {
    const clip = own['clip-path'];
    if (!clip?.startsWith(CLIP_PATH)) return own;
    const rest = clip.slice(CLIP_PATH.length);
    const space = rest.indexOf(' ');
    const id = `${CLIP_COPY}${clipCopies.length}`;
    clipCopies.push(
      new Element('clipPath', { id, clipPathUnits: 'userSpaceOnUse' }, [
        new Element(
          'path',
          { d: rest.slice(space + 1), 'clip-rule': rest.slice(0, space) },
          [],
        ),
      ]),
    );
    return { ...own, 'clip-path': `url(#${id})` };
  };
  /** The `<mask>`s a drawing's element's CSS mask is made into, and what
   *  they hold, which the cascade laid down as layers (`MASK_LAYERS`):
   *  `SvgView` masks by a `<mask>` alone. Under ids no document can name. */
  const maskCopies: Element[] = [];
  let maskIds = 0;
  const maskCopied = (
    own: ShapeStyle,
    resolve: boolean,
    depth: number,
    size: number,
    styles: ReadonlyMap<Element, ShapeStyle> | null,
  ): ShapeStyle => {
    const value = own.mask;
    if (!value?.startsWith(MASK_LAYERS)) return own;
    let spec: ShapeMask;
    try {
      spec = JSON.parse(value.slice(MASK_LAYERS.length)) as ShapeMask;
    } catch {
      return { ...own, mask: 'none' };
    }
    // a layer whose image came to nothing is transparent black, and a mask
    // of that one layer alone is none: every engine draws the element
    // whole, and an element of two such layers not at all (WPT
    // bad-mask-image-svg, bad-mask-image-svg-2)
    const stacked =
      spec.layers.some((layer) => layer.composite) &&
      !spec.layers.some((layer) => layer.mask) &&
      drawsForeignObjects();
    if (failedImages && !stacked) {
      const layers = spec.layers.filter(
        (layer) => !layer.image || !failedImages.has(layer.image),
      );
      if (!layers.length && spec.layers.length === 1) {
        return { ...own, mask: 'none' };
      }
      spec = { ...spec, layers };
    }
    const id = (): string => `${MASK_COPY_ID}${maskIds++}`;
    const n = (v: number): string => String(+v.toFixed(4));
    const content: Element[] = [];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const reach = (x: number, y: number, w: number, h: number): void => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + w);
      y1 = Math.max(y1, y + h);
    };
    if (stacked) {
      // every layer on one object, which the document composites
      // (`MaskImagePainter`): what a `<mask>` holds is only ever added
      for (const layer of spec.layers) {
        const at = layer.clip ?? layer.area;
        if (at && at[2] > 0 && at[3] > 0) reach(...at);
        for (const tile of layer.clip ? [] : (layer.tiles ?? [])) {
          reach(...tile);
        }
      }
      if (x1 > x0 && y1 > y0) {
        const bounds: Rect4 = [x0, y0, x1 - x0, y1 - y0];
        const object = new Element(
          'foreignObject',
          { x: n(x0), y: n(y0), width: n(x1 - x0), height: n(y1 - y0) },
          [],
        );
        MASK_IMAGES.set(object, { stack: spec.layers, bounds });
        content.push(object);
      }
    }
    for (const layer of stacked ? [] : spec.layers) {
      if (layer.mask && layer.fill) {
        // the `<mask>` over the element's fill box, as the `mask` property
        // would draw it; a copy of it where the layer says its type
        let ref = layer.mask;
        if (layer.type) {
          ids ??= idsUnder(root);
          const target =
            ids.get(ref) ?? elementById(namesIn(root), ref) ?? null;
          if (!target || localName(target.name) !== 'mask') continue;
          const typed = copy(target, resolve, depth + 1, false, styles, size);
          ref = id();
          typed.attribs.id = ref;
          typed.attribs['mask-type'] = layer.type;
          if (typed.attribs.style) {
            typed.attribs.style += `;mask-type:${layer.type}`;
          }
          maskCopies.push(typed);
        } else {
          urlIds('rect', { mask: `url(#${ref})` }, (named) =>
            bring(named, resolve, depth, size, styles),
          );
        }
        const [x, y, w, h] = layer.fill;
        reach(x, y, w, h);
        content.push(
          new Element(
            'rect',
            {
              x: n(x),
              y: n(y),
              width: n(w),
              height: n(h),
              fill: 'white',
              mask: `url(#${ref})`,
            },
            [],
          ),
        );
        continue;
      }
      if (layer.image && layer.area && layer.size && layer.position) {
        // a fetched image: an object over where the layer may paint, which
        // the document draws the tiles of (`MaskImagePainter`)
        const [x, y, w, h] = layer.clip ?? layer.area;
        if (!(w > 0 && h > 0)) continue;
        reach(x, y, w, h);
        const object = new Element(
          'foreignObject',
          { x: n(x), y: n(y), width: n(w), height: n(h) },
          [],
        );
        MASK_IMAGES.set(object, {
          image: layer.image,
          area: layer.area,
          size: layer.size,
          position: layer.position,
          repeat: layer.repeat ?? ['repeat', 'repeat'],
          clip: layer.clip,
          scale: layer.scale ?? 1,
        });
        content.push(object);
        continue;
      }
      if (!layer.tiles || !layer.line || !layer.stops) continue;
      const gradient = id();
      const [gx1, gy1, gx2, gy2] = layer.line;
      maskCopies.push(
        new Element(
          'linearGradient',
          {
            id: gradient,
            gradientUnits: 'userSpaceOnUse',
            x1: n(gx1),
            y1: n(gy1),
            x2: n(gx2),
            y2: n(gy2),
          },
          layer.stops.map(
            ([offset, color, opacity]) =>
              new Element(
                'stop',
                {
                  offset: n(offset),
                  'stop-color': color,
                  'stop-opacity': n(opacity),
                },
                [],
              ),
          ),
        ),
      );
      const clip = layer.clip;
      for (const [tx, ty, tw, th] of layer.tiles) {
        // the tile cut to where the layer may paint, its gradient from the
        // tile's corner all the same
        let ax = tx;
        let ay = ty;
        let bx = tx + tw;
        let by = ty + th;
        if (clip) {
          ax = Math.max(ax, clip[0]);
          ay = Math.max(ay, clip[1]);
          bx = Math.min(bx, clip[0] + clip[2]);
          by = Math.min(by, clip[1] + clip[3]);
        }
        if (!(bx > ax && by > ay)) continue;
        reach(ax, ay, bx - ax, by - ay);
        const rect = new Element(
          'rect',
          {
            x: n(ax - tx),
            y: n(ay - ty),
            width: n(bx - ax),
            height: n(by - ay),
            fill: `url(#${gradient})`,
          },
          [],
        );
        content.push(
          new Element('g', { transform: `translate(${n(tx)} ${n(ty)})` }, [
            rect,
          ]),
        );
      }
    }
    const mask = id();
    const region =
      x1 > x0 && y1 > y0
        ? { x: n(x0), y: n(y0), width: n(x1 - x0), height: n(y1 - y0) }
        : { x: '0', y: '0', width: '0', height: '0' };
    const made = new Element(
      'mask',
      {
        id: mask,
        maskUnits: 'userSpaceOnUse',
        maskContentUnits: 'userSpaceOnUse',
        'mask-type': 'alpha',
        ...region,
      },
      content,
    );
    content.forEach((child, i) => {
      child.parent = made;
      child.prev = content[i - 1] ?? null;
      child.next = content[i + 1] ?? null;
    });
    maskCopies.push(made);
    return { ...own, mask: `url(#${mask})` };
  };
  /** What the drawing names outside the root, copied, by its id: an
   *  element a `<use>` in a `<clipPath>` names, and one a `url(#…)` names
   *  (`urlIds`) — a marker, a gradient, a clip path. `SvgView` looks a
   *  reference up in the tree it is given, so they go in it, in a `<defs>`
   *  at its end. One a `url(#…)` names is styled as the rules have it
   *  where it stands (`ShapeStyles.of`); a `<use>`'s, as it is written. */
  const brought = new Map<string, Element | null>();
  /** What a `url()` of a `data:image/svg+xml` document names, by the id
   *  the copy names it by instead (`dataRefs`), and that id by the element,
   *  so that two references to one element are one copy of it. */
  const fromData = new Map<string, Element>();
  const dataIds = new Map<Element, string>();
  /** `attribs` with each `url()` into a `data:image/svg+xml` document that
   *  names an element written as one of the copy's own, which `bring`
   *  brings in under that id: `SvgView` looks a reference up in the tree it
   *  is given alone (WPT's clip-path-url-reference-data-uri-svg-element,
   *  svg-data-uri-filter-resource). */
  const dataRefs = (attribs: Record<string, string>): void => {
    const named = (target: Element | null | undefined, whole: string) => {
      if (!target) return whole;
      let id = dataIds.get(target);
      if (!id) {
        id = `-rx-data-${dataIds.size}`;
        dataIds.set(target, id);
        fromData.set(id, target);
      }
      return `url(#${id})`;
    };
    for (const name in attribs) {
      const value = attribs[name];
      if (!value.includes('url(')) continue;
      if (value.includes('data:image/svg+xml')) {
        attribs[name] = value.replace(DATA_URL_REF, (whole, _q, url: string) =>
          named(dataElement(url), whole),
        );
      }
    }
    // and what a `url()` names of a document of a URL of its own, once it is
    // in (`noteExternalDocument`), as a `<use>` of one draws it (WPT's
    // referrer-policy/css-integration/svg asks for each such document)
    let refers = false;
    urlDocuments(attribs, () => void (refers = true));
    if (!refers) return;
    for (const name of [...EXTERNAL_REFERRING, 'style']) {
      const value = attribs[name];
      if (!value || !value.includes('url(')) continue;
      attribs[name] = value.replace(
        EXTERNAL_URL_REF,
        (whole, _q, url: string, id: string) =>
          named(
            /^data:/i.test(url)
              ? null
              : readableDocument(root, corsKeyed(url, 'anonymous'))
                  ?.ids()
                  .get(decodedId(id)),
            whole,
          ),
      );
    }
  };
  const bring = (
    id: string | null,
    resolve: boolean,
    depth: number,
    size: number,
    styles: ReadonlyMap<Element, ShapeStyle> | null,
  ): void => {
    if (id === null || brought.has(id) || depth >= USE_DEPTH) return;
    ids ??= idsUnder(root);
    const there = foreign?.get(id);
    // what a sprite's symbol holds is copied with it
    if (there && inForeignTop(there)) return;
    if (!there && (ids.has(id) || root.attribs.id === id)) return;
    brought.set(id, null);
    const data = fromData.get(id);
    const target = data ?? there ?? elementById(namesIn(root), id);
    if (!data && !there) named.set(id, target);
    if (!target) return;
    // a marker's lengths are of the viewport it makes, not the root's
    const own = resolve && localName(target.name) !== 'marker';
    const made = copy(
      target,
      own,
      depth + 1,
      false,
      data ? null : styles,
      size,
    );
    if (data) made.attribs = { ...made.attribs, id };
    brought.set(id, made);
  };
  /** Whether an element is drawn at all, in a group that is hidden or
   *  not: one no rule gives `display: none`, and no shape a rule hides. */
  const shown = (
    el: Element,
    hidden: boolean,
    styles: ReadonlyMap<Element, ShapeStyle> | null,
  ): boolean => {
    if (!styles) return true;
    const own = styles.get(el);
    const name = localName(el.name);
    if (own?.display === 'none' && !UNDRAWN.has(name)) return false;
    return !(hiddenIn(own, hidden) && HIDEABLE.has(name));
  };
  const copyInto = (
    children: ChildNode[],
    el: Element,
    resolve: boolean,
    depth: number,
    hidden: boolean,
    styles: ReadonlyMap<Element, ShapeStyle> | null,
    /** The font size `el` has, which its children inherit. */
    size: number,
  ): void => {
    for (const child of el.children) {
      if (child.type === 'tag') {
        if (shown(child as Element, hidden, styles)) {
          const made = copy(
            child as Element,
            resolve,
            depth,
            hidden,
            styles,
            size,
          );
          // `display: contents` unboxes what it holds, and is no box of any
          // other SVG element (CSS Display 3, 2.7; WPT's css-display/
          // display-contents-svg-elements)
          if (displayOf(child as Element, styles) === 'contents') {
            if (UNBOXES.has(localName((child as Element).name))) {
              children.push(unboxed(made));
            }
            continue;
          }
          children.push(made);
        }
      } else if (child.type === 'text') children.push(new Text(child.data));
    }
  };
  const copy = (
    el: Element,
    resolve: boolean,
    depth = 0,
    /** Whether the element inherits a `visibility` of `hidden`. */
    hidden = false,
    /** What the rules give the elements of the tree it is in: the
     *  drawing's, or a `<use>`'s copy's. */
    styles: ReadonlyMap<Element, ShapeStyle> | null = shapes?.of ?? null,
    /** The font size the element inherits, in user units. */
    inherited: number = lengths.em,
  ): Element => {
    const own = styles?.get(el);
    hidden = hiddenIn(own, hidden);
    const attribs = { ...el.attribs };
    for (const name of ['href', 'xlink:href']) {
      const href = attribs[name];
      if (href && href.trimStart()[0] === '#') attribs[name] = href.trim();
    }
    dataRefs(attribs);
    const outerInk = ink;
    const outerOrder = order;
    const outerShadow = shadow;
    const colour = own?.color ?? declared(attribs, 'color') ?? attribs.color;
    if (colour && colour !== 'inherit') {
      const color = parseColor(colour);
      if (color !== null) ink = inkColor(color, ink);
    }
    if (orders) {
      const said =
        own?.['paint-order'] ??
        declared(attribs, 'paint-order') ??
        attribs['paint-order'];
      if (said && said !== 'inherit') order = paintOrderOf(said) ?? order;
    }
    if (scheme) workOutColours(attribs, scheme, ink);
    if (own) {
      restyle(
        attribs,
        maskCopied(clipCopied(own), resolve, depth, inherited, styles),
      );
      placeBy(attribs, own, localName(el.name), el === root);
      // and what the rules name of another document by a `url()`
      dataRefs(attribs);
    }
    // what its animations set now, over its attributes and its rules
    if (animated) animatedAttribs(attribs, el);
    // a geometry property in its `style`, which beats a rule's and which
    // `SvgView` reads only as an attribute
    if (el !== root && attribs.style && GEOMETRY_IN_STYLE.test(attribs.style)) {
      styleGeometry(attribs, localName(el.name));
    }
    if (el !== root && scrollsOver(el)) {
      attribs.style = `${attribs.style ? `${attribs.style};` : ''}overflow:hidden`;
    }
    if (resizing?.el === el) {
      if (resizing.width !== null) attribs.width = resizing.width;
      if (resizing.height !== null) attribs.height = resizing.height;
      // and it is no longer the element its id names, which `SvgView`
      // would find in place of the original for another `<use>`
      delete attribs.id;
      resizing = null;
    }
    const painted = order;
    // its own font size, which an `em` in its lengths is of, written out
    // where `SvgView` would read it otherwise
    // a paint server's transform as `SvgView` is to read it, and a paint
    // through one that is none as its fallback (`serverTransform`)
    if (SERVER_TRANSFORM[localName(el.name)]) {
      serverTransform(el, attribs, own?.transform);
    }
    if (
      attribs.fill !== undefined ||
      attribs.stroke !== undefined ||
      attribs.style
    ) {
      throughSingular(attribs, (id) => {
        ids ??= idsUnder(root);
        return ids.get(id) ?? elementById(namesIn(root), id);
      });
    }
    const size = fontSizeOf(attribs, inherited, lengths, (px) => {
      attribs.style = `${attribs.style ? `${attribs.style};` : ''}font-size:${px}`;
    });
    if (shadows) {
      const said = own?.['text-shadow'] ?? declared(attribs, 'text-shadow');
      if (said && said !== 'inherit') {
        const list = parseBoxShadow(said, unitsOf(size, lengths), true);
        if (list !== undefined) shadow = drawnShadows(list);
      }
      // what a `::selection` casts is under the text's own; an element in a
      // selected one is selected too, and says it again
      const lit = own?.[SELECTION_SHADOW];
      if (lit) {
        const cast = parseBoxShadow(lit, unitsOf(size, lengths), true);
        const mine = (shadow ?? []).filter((s) => !selected.has(s));
        const added = (cast && drawnShadows(cast)) || [];
        for (const s of added) selected.add(s);
        shadow = mine.length || added.length ? [...mine, ...added] : null;
      }
    }
    const cast = shadow;
    const inked = ink;
    if (localName(el.name) === 'use') {
      // One in a `<clipPath>` clips as the shape or the text it names, and
      // a group clips as nothing (CSS Masking 1, 6.3): it stays a use.
      const parent = el.parent;
      if (parent?.type === 'tag' && localName(parent.name) === 'clippath') {
        bring(useHref(el), resolve, depth, size, null);
      } else {
        const group = expand(el, resolve, depth, hidden, own, size);
        if (group) {
          ink = outerInk;
          order = outerOrder;
          shadow = outerShadow;
          return group;
        }
      }
    }
    // what its `url()`s name, by the id they decode to, and a paint's
    // fallback where it names no paint server
    if (
      URL_TO_READ.test(attribs.fill ?? '') ||
      URL_TO_READ.test(attribs.stroke ?? '') ||
      (attribs.style && URL_TO_READ.test(attribs.style)) ||
      REFERRING_ATTRS.some((name) => URL_TO_READ.test(attribs[name] ?? ''))
    ) {
      readReferences(attribs, (id) => {
        ids ??= idsUnder(root);
        // what the copy brings in under an id of its own (`dataRefs`) too
        return (
          fromData.get(id) ??
          foreign?.get(id) ??
          ids.get(id) ??
          elementById(namesIn(root), id)
        );
      });
    }
    // what it names outside the root, which comes with it
    urlIds(el.name, attribs, (id) =>
      bring(id, resolve, depth, size, shapes?.of ?? null),
    );
    const here = resolve && !OWN_UNITS.has(localName(el.name));
    if (here && viewport && el !== root) {
      for (const name in attribs) {
        const axis = PERCENT_OF[name];
        if (!axis) continue;
        // `SvgView` works a percentage in a symbol out where it is used
        if (inSymbol && attribs[name].includes('%')) continue;
        const of =
          axis === 'x' ? viewport[0] : axis === 'y' ? viewport[1] : diagonal();
        const length = geometryLength(attribs[name].trim(), of, size, lengths);
        if (length !== null) attribs[name] = String(length);
      }
      // a stroke's dashes and its width in a rule's are of the diagonal
      // too, and `SvgView` reads a percentage in neither
      for (const name of DASHES) {
        const value = attribs[name];
        if (value === undefined) continue;
        const worked = strokeLengths(value, diagonal(), size, lengths);
        if (worked !== null) attribs[name] = worked;
      }
      if (attribs.style && strokeStyleToWorkOut(attribs.style)) {
        attribs.style = strokeStyle(attribs.style, diagonal(), size, lengths);
      }
    }
    // an ellipse's radius that is `auto`, none or negative is its other one,
    // and so is a rectangle's corner's (SVG 2, 10.3 and 10.4)
    const local = localName(el.name);
    if (local === 'ellipse' || local === 'rect') autoRadii(attribs);
    // a path is drawn up to its data's first error, and ntk's parser is
    // handed nothing past it (`pathDataPrefix`)
    if (local === 'path' && attribs.d !== undefined) {
      attribs.d = pathDataPrefix(attribs.d);
    }
    // an extension a `<foreignObject>` is drawn in is one that holds
    // (SVG 1.1, 5.8.4): the document draws HTML and MathML there, which
    // ntk's SvgView, supporting no extension, takes for none
    // (HTML's parser keeps the name in lower case, as ntk reads it)
    for (const name of EXTENSIONS_NAMES) {
      if (
        attribs[name] !== undefined &&
        drawsForeignObjects() &&
        extensionsDrawn(attribs[name])
      ) {
        delete attribs[name];
      }
    }
    const children: ChildNode[] = [];
    // what a `<foreignObject>` holds is HTML, which the document draws
    // into it (`ForeignPainter`) from the element: the copy holds none of
    // it, and is mapped to the element
    const object = localName(el.name) === 'foreignobject';
    // and it is handed over however hidden it is: it draws nothing of its
    // own, and what in it the document draws takes its `visibility` from
    // it, where `visible` in it overrides it (SVG 2, 13.5.2), but
    // `SvgView` draws nothing hidden and hands no hidden object over
    if (object) {
      attribs.visibility = 'visible';
      if (attribs.style && /visibility/i.test(attribs.style)) {
        attribs.style = attribs.style
          .split(';')
          .filter((d) => !/^\s*visibility\s*:/i.test(d))
          .join(';');
      }
    }
    // a `<filter>` the element names: it is drawn as an object in a group
    // that does what comes after the filter (`DrawingFilter`)
    let list = el !== root ? filterListOf(attribs, size, viewport) : null;
    if (list && !(filtering ??= drawsForeignObjects())) list = null;
    // a shape of no geometry is not rendered, and nor is its filter's
    // result (SVG 2, 9.1: a rect's zero width disables rendering)
    if (list && rendersNothing(localName(el.name), attribs)) list = null;
    // and one that blends, or a group that keeps what blends in it to
    // itself, the same way, its mode the group's draw (CSS Compositing 1,
    // 3.3): `SvgView` composites each thing as it draws it, over everything
    let blend = el !== root ? blendDeclared(attribs) : null;
    let isolate =
      el !== root && !blend && isolates(attribs) && blendsUnder(el, styles);
    if ((blend || isolate) && !(filtering ??= drawsForeignObjects())) {
      blend = null;
      isolate = false;
    }
    if (blend && rendersNothing(localName(el.name), attribs)) blend = null;
    const filters = new Map<string, Element>();
    for (const f of list ?? []) {
      if (f.fn !== 'url') continue;
      // a `url()` that names no `<filter>` has the whole list ignored
      // (Filter Effects 1, 4)
      const hash = f.url.indexOf('#');
      const id = hash < 0 ? null : f.url.slice(hash + 1);
      ids ??= idsUnder(root);
      const found =
        id === null
          ? null
          : (ids.get(id) ?? fromData.get(id) ?? elementById(namesIn(root), id));
      if (!found || localName(found.name) !== 'filter') {
        list = null;
        break;
      }
      filters.set(f.url, styledFilter(found, styles));
    }
    // a dash pattern of a shape with a `pathLength` is of that length
    if (attribs.pathLength !== undefined || attribs.pathlength !== undefined) {
      scaleDashes(attribs, localName(el.name));
    }
    ancestry.push(handedOn(attribs));
    // a nested `<svg>` is a viewport of its own, which what it holds is a
    // percentage of, as `SvgView` has it: its `viewBox`'s size, or its own
    const outer = viewport;
    const outerMatrix = matrix;
    if (matrix) {
      matrix = OWN_SPACES.has(local)
        ? null
        : el === root
          ? matrix
          : under(matrix, svgTransform(attribs.transform));
    }
    // the shape as its stroke is drawn: one that does not scale, by the
    // matrix it is in
    const drawnBy = matrix;
    const wasInSymbol = inSymbol;
    const wasInLuminance = inLuminance;
    if (here && viewport && el !== root && localName(el.name) === 'svg') {
      matrix &&= under(matrix, viewportMatrix(el, attribs, viewport));
      viewport = nestedViewport(el, attribs, viewport);
    }
    if (el !== root && localName(el.name) === 'symbol') inSymbol = true;
    // a `<clipPath>`'s text clips as a text and no group (CSS Masking 1,
    // 6.3)
    const isText =
      local === 'text' &&
      !(
        el.parent?.type === 'tag' &&
        localName((el.parent as Element).name) === 'clippath'
      );
    const placed = texts && isText ? texts.of(el) : null;
    const strokes =
      !!texts &&
      isText &&
      (paintIn(attribs, 'stroke') !== 'none' || strokesIn(el, styles));
    const outerText = inText;
    if (placed || strokes) inText = new Map();
    if (localName(el.name) === 'mask') inLuminance = !masksByAlpha(attribs);
    const gradient = SERVER_TRANSFORM[local] && local !== 'pattern';
    const stops = gradient ? settleGradient(el, attribs, size, styles) : null;
    if (stops) children.push(...stops);
    else if (!object) {
      // a pattern's own lengths are in its units, and a percentage in its
      // tile is of the viewport, as any is
      const inner = local === 'pattern' ? resolve : here;
      copyInto(children, el, inner, depth, hidden, styles, size);
    }
    viewport = outer;
    matrix = outerMatrix;
    inSymbol = wasInSymbol;
    inLuminance = wasInLuminance;
    ancestry.pop();
    const letters = inText;
    inText = outerText;
    if (
      local === 'textpath' &&
      !(ids ??= idsUnder(root)).has(useHref(el) ?? '')
    ) {
      // the path it is on, where that is outside the root
      const id = useHref(el);
      if (id) named.set(id, elementById(namesIn(root), id));
    }
    ink = outerInk;
    order = outerOrder;
    shadow = outerShadow;
    /** A text's attributes with its stroke as wide as `drawnBy` is to make
     *  it, where it does not scale. */
    const unscaledText = (
      own: Record<string, string>,
    ): Record<string, string> => {
      const made =
        drawnBy &&
        nonScalingStroke(
          'path',
          'path',
          own,
          [],
          drawnBy,
          ancestry,
          splitAfterFilter,
        );
      return made?.name === 'path' ? made.attribs : own;
    };
    const plain = (own: Record<string, string>, outlined = false): Element =>
      (outlined && letters
        ? lettered(
            unscaledText(own),
            el,
            texts!.stroked(el),
            letters,
            texts!.glyphs,
            true,
          )
        : null) ??
      (placed &&
        letters &&
        lettered(
          own,
          el,
          placed.chars,
          letters,
          texts!.outline,
          placed.turned,
        )) ??
      (drawnBy &&
        nonScalingStroke(
          strip(el.name),
          local,
          own,
          children,
          drawnBy,
          ancestry,
          splitAfterFilter,
        )) ??
      (painted && inOrder(strip(el.name), local, own, painted)) ??
      new Element(strip(el.name), own, children);
    const shape = (own: Record<string, string>): Element =>
      (isText && (cast || strokes)
        ? paintedText(el, own, cast, painted, inked, strokes, plain)
        : null) ?? plain(own);
    // an `<image>` is an object the document draws the image into
    const picture =
      localName(el.name) === 'image'
        ? imageStand(el, attribs, foreign ? foreignUrl : '')
        : null;
    if (list || blend || isolate) {
      const [own, after] = splitAfterFilter(attribs);
      const made =
        (picture && imageStand(el, own, foreign ? foreignUrl : '')) ??
        shape(own);
      if (object) FOREIGN_COPIES.set(made, el);
      const imageIds: string[] = [];
      const dataImages = new Map<string, SvgDrawing | null>();
      for (const prim of [...filters.values()].flatMap((f) => f.children)) {
        if (prim.type !== 'tag') continue;
        const pe = prim as Element;
        if (localName(pe.name) !== 'feimage') continue;
        const href = (pe.attribs.href ?? pe.attribs['xlink:href'] ?? '').trim();
        if (/^data:image\/svg\+xml/i.test(href)) {
          if (!imageIds.includes(href)) {
            imageIds.push(href);
            dataImages.set(
              href,
              dataDrawing(
                href,
                pe.attribs.preserveAspectRatio ??
                  pe.attribs.preserveaspectratio,
              ),
            );
          }
          continue;
        }
        if (!href.startsWith('#')) continue;
        const id = href.slice(1);
        if (!imageIds.includes(id)) imageIds.push(id);
        bring(id, resolve, depth, size, shapes?.of ?? null);
      }
      const job: DrawingFilter = {
        element: el,
        list: list ?? [],
        filters,
        solo: null,
        viewport: viewport ?? [300, 150],
        imageIds,
        images: new Map(),
        dataImages,
        blend,
        isolate,
        luminance: inLuminance,
      };
      return new Element('g', after, [stood(job, made)]);
    }
    if (picture) return picture;
    const made = shape(attribs);
    if (object) FOREIGN_COPIES.set(made, el);
    inText?.set(el, made);
    return made;
  };
  const tree = copy(root, true);
  const defs: Element[] = [];
  for (const el of brought.values()) if (el) defs.push(el);
  defs.push(...contextCopies, ...clipCopies, ...maskCopies);
  if (defs.length) tree.children.push(new Element('defs', {}, defs));
  if (jobs.length) {
    // each filtered element alone: the tree's ids undrawn in a `<defs>`,
    // and the element in what it inherits from
    for (const { job, made, chain } of jobs) {
      let inner: Element = made;
      for (let i = chain.length - 1; i >= 1; i -= 1) {
        inner = new Element('g', chain[i], [inner]);
      }
      job.solo = new Element('svg', chain[0] ?? {}, [
        new Element('defs', {}, tree.children.slice()),
        inner,
      ]);
      for (const id of job.imageIds) {
        // what an `feImage` names is drawn as a `<use>` of it would be
        job.images.set(
          id,
          new Element('svg', {}, [
            new Element('defs', {}, tree.children.slice()),
            new Element('use', { href: `#${id}` }, []),
          ]),
        );
      }
    }
    TREE_JOBS.set(
      tree,
      jobs.map((j) => j.job),
    );
  }
  return tree;
}

/** Everything a shape paints but what each of a `paint-order`'s words
 *  names. */
const ALL_BUT: Record<string, string> = {
  fill: 'stroke:none;marker:none',
  stroke: 'fill:none;marker:none',
  markers: 'fill:none;stroke:none',
};

/** A shape painted in an order that is not the usual one (SVG 2, 13.8), which
 *  is `SvgView`'s: the shape once for each thing it paints, in a group that
 *  does what is done to all of it. Null for the usual order, and for what is
 *  no shape. */
function inOrder(
  name: string,
  local: string,
  attribs: Record<string, string>,
  order: string[],
): Element | null {
  if (!PAINTED_IN_ORDER.has(local) || order.join() === 'fill,stroke,markers') {
    return null;
  }
  const [own, after] = splitAfterFilter(attribs);
  return new Element(
    'g',
    after,
    order.map(
      (what) =>
        new Element(
          name,
          {
            ...own,
            style: `${own.style ? `${own.style};` : ''}${ALL_BUT[what]}`,
          },
          [],
        ),
    ),
  );
}

/** How opaque a paint is: a colour's alpha, and 1 for any other. */
function paintAlpha(paint: string): number {
  const color = parseColor(paint);
  return (color ? rgbaOf(color)?.[3] : null) ?? 1;
}

/** A copy of a text, and of all in it, that paints one of the two things it
 *  paints alone, in `colour` where one is given: a shadow's. */
function onlyPaint(
  el: Element,
  what: 'fill' | 'stroke',
  colour: string | null = null,
  top = true,
): Element {
  const attribs = { ...el.attribs };
  delete attribs.id;
  const other = what === 'fill' ? 'stroke' : 'fill';
  const says = (name: string): string | undefined =>
    declared(attribs, name) ?? attribs[name]?.trim();
  let added = '';
  if (top || says(other) !== undefined) added += `${other}:none;`;
  const own = says(what);
  if (colour !== null && own !== 'none' && (top || own !== undefined)) {
    added += `${what}:${colour};`;
  }
  if (added) {
    attribs.style = `${attribs.style ? `${attribs.style};` : ''}${added}`;
  }
  return new Element(
    el.name,
    attribs,
    el.children.map((c) =>
      c.type === 'tag'
        ? onlyPaint(c as Element, what, colour, false)
        : cloneNode(c, true),
    ),
  );
}

/** Whether anything in a text is given a stroke of its own. */
function strokesIn(
  el: Element,
  styles: ReadonlyMap<Element, ShapeStyle> | null,
): boolean {
  return el.children.some((c) => {
    if (c.type !== 'tag') return false;
    const said =
      styles?.get(c as Element)?.stroke ??
      declared((c as Element).attribs, 'stroke') ??
      (c as Element).attribs.stroke;
    return (
      (!!said && said !== 'none' && said !== 'inherit') ||
      strokesIn(c as Element, styles)
    );
  });
}

/** Whether a text in a drawing, or anything in one, is stroked as its
 *  attributes have it; `stroked` is what it inherits. */
function strokesText(el: Element, stroked: boolean, text = false): boolean {
  const said = declared(el.attribs, 'stroke') ?? el.attribs.stroke?.trim();
  if (said && said !== 'inherit') stroked = said !== 'none';
  const local = localName(el.name);
  // what a `<use>` names may be a text, which it strokes
  text ||= local === 'text' || local === 'use';
  if (text && stroked) return true;
  return el.children.some(
    (c) => c.type === 'tag' && strokesText(c as Element, stroked, text),
  );
}

/** Whether something in a drawing says it casts a `text-shadow`. */
function castsShadows(root: Element): boolean {
  return (
    !!root.attribs.style?.includes('text-shadow') ||
    root.children.some((c) => c.type === 'tag' && castsShadows(c as Element))
  );
}

/** The shapes in a copy, and its groups, by no id. */
function withoutIds(nodes: readonly ChildNode[]): void {
  for (const node of nodes) {
    if (node.type !== 'tag') continue;
    const el = node as Element;
    const local = localName(el.name);
    if (local === 'g' || PAINTED_IN_ORDER.has(local)) delete el.attribs.id;
    withoutIds(el.children);
  }
}

/** The shapes, each of which paints a fill, a stroke and its markers. */
const PAINTED_IN_ORDER = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
]);

/** What `display: none` takes nothing from: `SvgView` draws none of them
 *  where they stand, and what refers to one still finds it (SVG 2, 5.3). */
const UNDRAWN = new Set([
  'defs',
  'symbol',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'pattern',
  'marker',
  'style',
]);

/** What `visibility: hidden` leaves undrawn: the elements with something
 *  of their own to draw, and a `<use>`, since what it draws inherits the
 *  property from it. */
const HIDEABLE = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'image',
  'use',
]);

/** Whether an element is hidden, given whether what it is in is. */
function hiddenIn(own: ShapeStyle | undefined, hidden: boolean): boolean {
  const visibility = own?.visibility;
  return visibility === undefined || visibility === 'inherit'
    ? hidden
    : visibility === 'hidden';
}

/**
 * An element's attributes with what the rules give it: each property at
 * the end of its `style`, where `SvgView` reads it over the attribute of
 * its name — but `opacity`, which it reads from the attribute alone. One
 * the rules put back to what the element inherits is taken out of both.
 */
function restyle(attribs: Record<string, string>, own: ShapeStyle): void {
  let style = attribs.style ?? '';
  let added = '';
  for (const prop in own) {
    const value = own[prop];
    if (prop === 'display') continue;
    // hidden, it is left out of the copy; and visible, it is where what it
    // is in is not, or its attribute says it is hidden
    if (prop === 'visibility') {
      if (value === 'visible') added += 'visibility:visible;';
      continue;
    }
    // where it is and how large are its attributes (`placeBy`)
    if (GEOMETRY_OF[prop]) continue;
    if (value === 'inherit') {
      delete attribs[prop];
      if (style) {
        style = style
          .split(';')
          .filter((d) => d.slice(0, d.indexOf(':')).trim() !== prop)
          .join(';');
      }
    } else if (prop === 'opacity') attribs.opacity = value;
    else if (prop === 'transform') {
      // a CSS transform takes the attribute's place (CSS Transforms 1, 7),
      // and `SvgView` reads the attribute alone
      if (value === 'none') delete attribs.transform;
      else attribs.transform = value;
    } else added += `${prop}:${value};`;
  }
  style = style && added ? `${style};${added}` : style || added;
  if (style) attribs.style = style;
  else delete attribs.style;
}

/**
 * The geometry properties a rule gives an element (SVG 2, 6.1), written as
 * the attributes `SvgView` reads, over the ones the markup has, which are
 * their presentation hints: each only where it applies (`GEOMETRY_OF`),
 * and `auto` and `none` as no attribute. A percentage is left to the copy's
 * lengths to work out, as an attribute's is (`geometryLength`). The root's
 * place and size are its box's.
 */
function placeBy(
  attribs: Record<string, string>,
  own: ShapeStyle,
  tag: string,
  isRoot: boolean,
): void {
  for (const prop in own) {
    const value = own[prop];
    if (!GEOMETRY_OF[prop]?.has(tag) || value === 'inherit') continue;
    if (isRoot && tag === 'svg') continue;
    if (prop === 'path-length') {
      presentPathLength(attribs, value);
      continue;
    }
    if (value === 'auto' || value === 'none') delete attribs[prop];
    else if (prop === 'd') attribs.d = value.slice(6, -2);
    else attribs[prop] = value;
  }
}

/** What the document's rules give an element and what it holds, given to a
 *  copy of it (`SvgDrawing.given`). */
function styleCopy(
  from: ChildNode,
  to: ChildNode,
  shapes: ShapeStyles,
  of: Map<Element, ShapeStyle>,
): void {
  if (from.type !== 'tag' || to.type !== 'tag') return;
  const own = shapes.of.get(from as Element);
  if (own) of.set(to as Element, own);
  const a = (from as Element).children;
  const b = (to as Element).children;
  for (let i = 0; i < a.length && i < b.length; i += 1) {
    styleCopy(a[i], b[i], shapes, of);
  }
}

/**
 * An element of the document as an `feImage` in a box's filter shows it
 * (Filter Effects 1, 9.15): a drawing `width` by `height` CSS pixels, from
 * the corner of the element's user space, of the element as a `<use>` of it
 * draws it. What it names by an id outside it is copied in with it.
 */
export function elementDrawing(
  el: Element,
  ids: ReadonlyMap<string, Element>,
  width: number,
  height: number,
  shapes: ShapeStyles | null,
): SvgDrawing {
  // the element itself, and by a `<use>` only a `<symbol>`, which nothing
  // else draws: a `<use>`'s copy is styled in a tree of its own
  const symbol = localName(el.name) === 'symbol';
  const from = [...namedOutside(el, ids), el];
  const copies = from.map((each) => cloneNode(each, true));
  const defs = new Element('defs', {});
  adopt(defs, symbol ? copies : copies.slice(0, -1));
  const root = new Element('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    width: String(width),
    height: String(height),
  });
  adopt(root, [
    defs,
    symbol
      ? new Element('use', { href: `#${el.attribs.id}` })
      : copies[copies.length - 1],
  ]);
  const drawing = new SvgDrawing(root, svgIntrinsics(root), true, null);
  if (shapes) {
    const of = new Map<Element, ShapeStyle>();
    from.forEach((each, i) => styleCopy(each, copies[i], shapes, of));
    if (of.size) drawing.given = { of, used: null, key: shapes.key };
  }
  return drawing;
}

/** The id a `<mask>`'s copy goes by in `maskDrawing`'s drawing: one the
 *  elements it names are unlikely to have, since a space, as a copy's has
 *  (`CLIP_COPY`), would end the `url()` that names it. */
const MASK_COPY = '-rx-mask';

/**
 * A `<mask>` in the document as a mask layer's image (CSS Masking 1, 7.1):
 * a drawing `width` by `height` CSS pixels, the box it masks, of a white
 * rectangle over it drawn through a copy of the mask, which `SvgView`
 * composites as it does any `<mask>` — by its `mask-type`, or by `type`
 * where the layer's `mask-mode` says one — so the drawing's alpha is the
 * mask's. The box is the rectangle's, which is what the mask's
 * `objectBoundingBox` units are of, and its user space starts at the box's
 * corner. What the mask's content names by an id outside it — a gradient,
 * a `<clipPath>`, a `<use>`'s element — is copied in with it.
 */
export function maskDrawing(
  mask: Element,
  ids: ReadonlyMap<string, Element>,
  width: number,
  height: number,
  type: 'alpha' | 'luminance' | null,
  /** What the document's rules give the mask and what it holds, where
   *  they give anything: its drawing is drawn with it, by each copy, as the
   *  drawing the mask stands in would be (`SvgDrawing.given`). */
  shapes: ShapeStyles | null = null,
  /** Where the drawing's corner is in the mask's user space: up and left
   *  of the border box where it is drawn over a box's ink. */
  x = 0,
  y = 0,
): SvgDrawing {
  const attribs: Record<string, string> = { ...mask.attribs, id: MASK_COPY };
  // its region in the box's bounding box, where `maskUnits` says so, which
  // it does by default: a percentage there is the fraction it stands for,
  // which `SvgView` reads as a number of the box (WPT's css-masking/
  // mask-image-3d, `x="10%"` beside `width="0.8"`, drew nothing)
  if ((attribs.maskUnits ?? attribs.maskunits) !== 'userSpaceOnUse') {
    for (const name of ['x', 'y', 'width', 'height']) {
      const v = attribs[name]?.trim();
      if (v && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%$/i.test(v)) {
        attribs[name] = String(parseFloat(v) / 100);
      }
    }
  }
  if (type) {
    attribs['mask-type'] = type;
    if (attribs.style) attribs.style += `;mask-type:${type}`;
  }
  const copy = new Element('mask', attribs);
  adopt(
    copy,
    mask.children.map((child) => cloneNode(child, true)),
  );
  const brought = namedOutside(mask, ids);
  const defs = new Element('defs', {});
  adopt(
    defs,
    brought.map((el) => cloneNode(el, true)),
  );
  const ground = new Element('rect', {
    ...(x || y ? { x: String(x), y: String(y) } : {}),
    width: String(width),
    height: String(height),
    fill: 'white',
    mask: `url(#${MASK_COPY})`,
  });
  const root = new Element('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    width: String(width),
    height: String(height),
    ...(x || y ? { viewBox: `${x} ${y} ${width} ${height}` } : {}),
  });
  adopt(root, [defs, copy, ground]);
  const drawing = new SvgDrawing(root, svgIntrinsics(root), true, null);
  if (shapes) {
    // each copy styled as what it is a copy of: a basic shape it is clipped
    // to (`clipCopies`), a fill from a class. Drawn raw, a mask's
    // `clip-path: circle()` cut nothing (WPT mask-image-3f to 3h)
    const of = new Map<Element, ShapeStyle>();
    const a = mask.children;
    for (let i = 0; i < a.length && i < copy.children.length; i += 1) {
      styleCopy(a[i], copy.children[i], shapes, of);
    }
    brought.forEach((el, i) => styleCopy(el, defs.children[i], shapes, of));
    // a layer's `mask-mode` over the `mask-type` a rule gives the mask: it
    // is set on the copy, and what the rules give it is laid over that
    // (WPT's mask-mode-to-mask-type)
    const own = shapes.of.get(mask);
    if (own) {
      of.set(
        copy,
        type && own['mask-type'] !== undefined
          ? { ...own, 'mask-type': type }
          : own,
      );
    }
    if (of.size) drawing.given = { of, used: null, key: shapes.key };
  }
  return drawing;
}

/** What an element, and what it holds, names by an id outside it — a
 *  gradient, a `<clipPath>`, a `<use>`'s element — and what that names in
 *  turn. */
function namedOutside(
  el: Element,
  ids: ReadonlyMap<string, Element>,
  /** What the rules give them, which may name more than they do. */
  shapes: ShapeStyles | null = null,
): Element[] {
  const brought: Element[] = [];
  const seen = new Set<Element>([el]);
  const named = (at: Element): void => {
    const each = (id: string): void => {
      const to = ids.get(id);
      if (!to || seen.has(to)) return;
      seen.add(to);
      brought.push(to);
      named(to);
    };
    urlIds(at.name, at.attribs, each);
    const own = shapes?.of.get(at);
    if (own) urlIds('', own, each);
    const href = at.attribs.href ?? at.attribs['xlink:href'];
    if (href && href[0] === '#') each(href.slice(1));
    for (const child of at.children) {
      if ((child as Element).attribs) named(child as Element);
    }
  };
  named(el);
  return brought;
}

/** The id a `<clipPath>`'s copy goes by in `clipDrawing`'s drawing. */
const CLIP_DRAWN = '-rx-clip-path';

/**
 * A `<clipPath>` in a document as the mask it is of a box (CSS Masking 1,
 * 6): a drawing `width` by `height` CSS pixels of a black rectangle over it
 * cut by a copy of the clip path, which `SvgView` cuts by as it does any —
 * text in it, a `<use>`, a clip path of its own and of what it holds — so
 * the drawing's alpha is what shows of the box. The rectangle is what
 * `objectBoundingBox` units are of, and its user space starts `x` and `y`
 * in from the drawing's corner, as `maskDrawing`'s does.
 */
export function clipDrawing(
  clip: Element,
  ids: ReadonlyMap<string, Element>,
  width: number,
  height: number,
  shapes: ShapeStyles | null = null,
  x = 0,
  y = 0,
): SvgDrawing {
  const copy = new Element('clipPath', { ...clip.attribs, id: CLIP_DRAWN });
  adopt(
    copy,
    clip.children.map((child) => cloneNode(child, true)),
  );
  const brought = namedOutside(clip, ids, shapes);
  const defs = new Element('defs', {});
  adopt(
    defs,
    brought.map((el) => cloneNode(el, true)),
  );
  const ground = new Element('rect', {
    ...(x || y ? { x: String(x), y: String(y) } : {}),
    width: String(width),
    height: String(height),
    fill: 'black',
    'clip-path': `url(#${CLIP_DRAWN})`,
  });
  const root = new Element('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    width: String(width),
    height: String(height),
    ...(x || y ? { viewBox: `${x} ${y} ${width} ${height}` } : {}),
  });
  adopt(root, [defs, copy, ground]);
  const drawing = new SvgDrawing(root, svgIntrinsics(root), true, null);
  if (shapes) {
    const of = new Map<Element, ShapeStyle>();
    styleCopy(clip, copy, shapes, of);
    brought.forEach((el, i) => styleCopy(el, defs.children[i], shapes, of));
    if (of.size) drawing.given = { of, used: null, key: shapes.key };
  }
  return drawing;
}

/** `children` made `parent`'s, in order. */
function adopt(parent: Element, children: ChildNode[]): void {
  parent.children = children;
  children.forEach((child, i) => {
    child.parent = parent;
    child.prev = children[i - 1] ?? null;
    child.next = children[i + 1] ?? null;
  });
}

/**
 * An SVG image's bytes as a drawing, or null for bytes that are not SVG —
 * which is how a PNG or a JPEG goes on to the image decoder. Nothing names
 * the type, so it is sniffed: markup, with an `<svg>` root.
 */
export function svgFromBytes(
  bytes: Uint8Array,
  fragment = '',
  /** Whether it is asked for as the document a `<use>` names an element of
   *  (`ResourceRequest.markup`), whose root may be of no drawing at all: a
   *  `<symbol>` in it is found all the same (SVG 2, 5.6). */
  markup = false,
): SvgDrawing | null {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (
    bytes[i] === 0x20 ||
    bytes[i] === 0x09 ||
    bytes[i] === 0x0a ||
    bytes[i] === 0x0d
  ) {
    i += 1;
  }
  if (bytes[i] !== 0x3c) return null;
  const text = textOf(bytes);
  const holdsSvg = /<(?:[a-z0-9_-]+:)?svg[\s>/]/i.test(text);
  if (!holdsSvg && !(markup && text.includes(SVG_NS))) return null;
  try {
    const doc = parseDocument(text, { xmlMode: true });
    const root =
      findRoot(doc.children) ??
      (markup
        ? doc.children.find((at): at is Element => at.type === 'tag')
        : undefined);
    if (!root) return null;
    const view = svgViewSpec(fragment);
    const target = fragment && !view ? elementById(doc, fragment) : null;
    // the view a fragment names is the root's, which its natural size is of
    // (SVG 2, 16.1.3): a `<view>` element's, or an `svgView()`'s
    const shown =
      view ??
      (target && localName(target.name) === 'view'
        ? viewOfElement(target)
        : null);
    if (shown) showView(root, shown);
    else {
      const region = !target && mediaFragment(fragment);
      if (region) showRegion(root, region);
    }
    const drawing = new SvgDrawing(root, svgIntrinsics(root), true, target);
    drawing.readsParameters = /\benv\(|currentcolor/i.test(text);
    drawing.shownAt = timeFragment(fragment);
    if (
      /<(?:[\w.-]+:)?foreignobject[\s/>]/i.test(text) &&
      drawsForeignObjects() &&
      drawing
        .foreignObjects()
        .some((el) => el.children.some((child) => child.type === 'tag'))
    ) {
      drawing.markup = text;
    } else if (
      /@font-face/i.test(text) &&
      /<(?:[\w.-]+:)?text[\s/>]/i.test(text)
    ) {
      // or text, and faces of its own to set it in
      drawing.markup = text;
    }
    return drawing;
  } catch {
    return null;
  }
}

/**
 * The stretch of time a media fragment names, in ms (Media Fragments URI 1.0,
 * 4.2.1; SVG 2, 16.1.3): `t=` and a start, an end or both, as seconds or as
 * `hh:mm:ss`, which an `npt:` may say, after an `svgView()` as well. Null for
 * none, and for an end at or before its start.
 */
function timeFragment(fragment: string): [number, number] | null {
  const m = /(?:^|&)t=(?:npt:)?([\d:.]*)(?:,([\d:.]+))?(?:&|$)/.exec(fragment);
  if (!m || !(m[1] || m[2])) return null;
  const at = (text: string): number =>
    /^(?:(?:\d+:)?\d\d:)?\d+(?:\.\d*)?$/.test(text)
      ? text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000
      : NaN;
  const from = m[1] ? at(m[1]) : 0;
  const to = m[2] ? at(m[2]) : Infinity;
  return from < to ? [from, to] : null;
}

/** The region a spatial media fragment names (`mediaFragment`). */
interface MediaRegion {
  percent: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The region an SVG image's spatial media fragment names (Media Fragments
 * URI 1.0, 4.2.2; SVG 2, 16.1.3): `xywh=` and four numbers, whole pixels
 * where it says `pixel:` or nothing, and percentages of the image where it
 * says `percent:`, the last valid one where `&` separates several. A size of
 * nothing, a negative number or a fraction of a pixel is no region, and
 * null; so is a fragment with anything in it but `name=value` pairs.
 */
function mediaFragment(fragment: string): MediaRegion | null {
  let found: MediaRegion | null = null;
  const parts = fragment.split('&');
  // a media fragment is `name=value` pairs, and one that holds anything
  // else, an `svgView()` among them, is no fragment of either kind
  if (!parts.every((part) => /^[^=()]+=/.test(part.trim()))) return null;
  for (const part of parts) {
    const m = /^xywh=(?:(pixel|percent):)?(.*)$/.exec(part);
    if (!m) continue;
    const percent = m[1] === 'percent';
    const parts = m[2].split(',');
    const number = percent ? /^\d+(?:\.\d+)?$/ : /^\d+$/;
    if (parts.length !== 4 || !parts.every((n) => number.test(n))) {
      continue;
    }
    const [x, y, w, h] = parts.map(Number);
    if (!(w > 0 && h > 0)) continue;
    // and a percentage past the image is none (Media Fragments URI, 5.2.3)
    if (percent && (x + w > 100 || y + h > 100)) continue;
    found = { percent, x, y, w, h };
  }
  return found;
}

/**
 * An SVG image cut to the region a media fragment names: the region its
 * `viewBox`, and nothing else of its root's moved (SVG 2, 16.1.3), its
 * natural size and its `preserveAspectRatio` among it. The region is of
 * the image's natural size, or of its `viewBox` where it has none, or of
 * 300 by 150, as a drawing that says nothing is drawn; a region past the
 * image's edge is cut to it, and one that starts past it shows the whole.
 */
function showRegion(root: Element, region: MediaRegion): void {
  const natural = svgIntrinsics(root);
  const box = viewBoxOf(root);
  let width = natural.width;
  let height = natural.height;
  if (width !== null && height === null && natural.ratio > 0) {
    height = width / natural.ratio;
  } else if (height !== null && width === null && natural.ratio > 0) {
    width = height * natural.ratio;
  }
  const sized = width !== null && height !== null && width > 0 && height > 0;
  const refW = sized ? width! : box ? box[2] : 300;
  const refH = sized ? height! : box ? box[3] : 150;
  if (!(refW > 0 && refH > 0)) return;
  let { x, y, w, h } = region;
  if (region.percent) {
    x = (x / 100) * refW;
    y = (y / 100) * refH;
    w = (w / 100) * refW;
    h = (h / 100) * refH;
  }
  if (x >= refW || y >= refH) return;
  w = Math.min(w, refW - x);
  h = Math.min(h, refH - y);
  // into the root's user units, which its `viewBox` maps the image onto
  const sx = box ? box[2] / refW : 1;
  const sy = box ? box[3] / refH : 1;
  const ox = box ? box[0] : 0;
  const oy = box ? box[1] : 0;
  showView(root, {
    viewBox: `${ox + x * sx} ${oy + y * sy} ${w * sx} ${h * sy}`,
  });
}

/** What a view of an SVG image puts in place of its root's own: a
 *  `viewBox` and a `preserveAspectRatio`, and a transform of what the root
 *  holds (SVG 2, 16.1.3). */
interface FragmentView {
  viewBox?: string;
  preserveAspectRatio?: string;
  transform?: string;
}

/**
 * The view an `svgView(…)` fragment specifies (SVG 2, 16.1.3): its
 * `viewBox()`, `preserveAspectRatio()` and `transform()`, separated by `;`
 * in any order, and a time segment after it, `&t=…`, which changes nothing
 * here. Null for a fragment that is no `svgView()`. A `viewBox()` that is no
 * four numbers is none, and the root keeps its own.
 */
function svgViewSpec(fragment: string): FragmentView | null {
  // what may follow is a time segment alone (SVG 2, 16.1.3), and a
  // fragment with anything else after it is no view of any kind
  // nor is one with a space outside its attributes' own parentheses
  const m = /^svgView\((.*)\)(?:&t=[^&]*)?$/.exec(fragment.trim());
  if (!m) return null;
  const view: FragmentView = {};
  let depth = 0;
  let start = 0;
  const body = m[1];
  let spaced = false;
  const take = (part: string): void => {
    // white space is an attribute's own, between its numbers, and nowhere
    // else (16.1.3): a specification with any is none
    if (/^\s|\s$/.test(part)) spaced = true;
    const call = /^([A-Za-z]+)\((.*)\)$/.exec(part);
    if (!call) return;
    const [, name, args] = call;
    if (name === 'viewBox') {
      const box = viewBoxText(args);
      if (box) view.viewBox = box;
    } else if (name === 'preserveAspectRatio') {
      view.preserveAspectRatio = args.trim();
    } else if (name === 'transform') view.transform = args.trim();
  };
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === ';' && depth === 0) {
      take(body.slice(start, i));
      start = i + 1;
    }
  }
  take(body.slice(start));
  return spaced ? null : view;
}

/** A `viewBox` as four numbers, or null where it is not: a negative width
 *  or height is an error, as though there were none, and a zero one is a
 *  view of nothing. */
function viewBoxText(text: string): string | null {
  const parts = text
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
  if (parts[2] < 0 || parts[3] < 0) return null;
  return parts.join(' ');
}

/** The view a `<view>` element is (SVG 2, 16.1.3): its `viewBox` where it
 *  is one, and its `preserveAspectRatio`. */
function viewOfElement(el: Element): FragmentView {
  const view: FragmentView = {};
  const box = svgAttr(el, 'viewBox');
  const valid = box === undefined ? null : viewBoxText(box);
  if (valid) view.viewBox = valid;
  const fit = svgAttr(el, 'preserveAspectRatio');
  if (fit !== undefined) view.preserveAspectRatio = fit;
  return view;
}

/** What a root holds that draws nothing where it stands. */
const UNDRAWN_AT_ROOT = new Set([
  'style',
  'defs',
  'title',
  'desc',
  'metadata',
  'script',
  'view',
]);

/** A view put on an image's own root, which is the image's own parse. */
function showView(root: Element, view: FragmentView): void {
  if (view.viewBox !== undefined) {
    delete root.attribs.viewbox;
    root.attribs.viewBox = view.viewBox;
  }
  if (view.preserveAspectRatio !== undefined) {
    delete root.attribs.preserveaspectratio;
    root.attribs.preserveAspectRatio = view.preserveAspectRatio;
  }
  if (view.transform) {
    const prefix = root.name.includes(':')
      ? root.name.slice(0, root.name.indexOf(':') + 1)
      : '';
    // what draws goes in a group the transform is on, and what is read
    // from the root — its sheets, its definitions — stays where it is
    const kept: ChildNode[] = [];
    const drawn: ChildNode[] = [];
    for (const child of root.children) {
      const name =
        child.type === 'tag' ? localName((child as Element).name) : '';
      (UNDRAWN_AT_ROOT.has(name) ? kept : drawn).push(child);
    }
    const group = new Element(`${prefix}g`, { transform: view.transform }, []);
    adopt(group, drawn);
    adopt(root, [...kept, group]);
  }
}

function findRoot(nodes: ChildNode[]): Element | null {
  for (const node of nodes) {
    if (node.type !== 'tag') continue;
    const el = node as Element;
    if (isSvgRoot(el)) return el;
    const inner = findRoot(el.children);
    if (inner) return inner;
  }
  return null;
}

type DecoderConstructor = new (label: string) => {
  decode(input: Uint8Array): string;
};

function textOf(bytes: Uint8Array): string {
  const Decoder = (globalThis as { TextDecoder?: DecoderConstructor })
    .TextDecoder;
  if (Decoder) return new Decoder('utf-8').decode(bytes);
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

/** A rectangle by its edges, in a drawing's user space. */
interface Edges {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** What a reach is worked out against: the viewport its percentages are
 *  of, the lengths its units are, and what the rules give its elements. */
interface ReachContext {
  viewport: [number, number];
  lengths: Lengths;
  styles: ReadonlyMap<Element, ShapeStyle> | null;
  find: (id: string) => Element | null;
  /** What is being walked now: a `<use>` naming what it is in finds it. */
  walking: Set<Element>;
}

/** What a shape inherits that its reach is of: how wide its stroke is,
 *  the markers on its vertices, and its font size. */
interface ReachInherited {
  stroke: number;
  markers: readonly Element[];
  size: number;
  /** The least a length of its user space comes to in the host's. */
  scale: number;
}

/** The properties that put a marker on a shape's vertices, each inherited
 *  (SVG 2, 11.6.1); `marker` is the shorthand of them. */
const MARKER_PROPERTIES = ['marker-start', 'marker-mid', 'marker-end'];

/** The elements that draw nothing where they stand. */
const DRAWS_NOTHING = new Set([
  'defs',
  'symbol',
  'marker',
  'pattern',
  'lineargradient',
  'radialgradient',
  'clippath',
  'mask',
  'filter',
  'style',
  'script',
  'title',
  'desc',
  'metadata',
]);

/** What `parseSvgPath` makes of a path's data: its commands, absolute,
 *  arcs as cubics. */
interface PathCommand {
  type: string;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

type ParseSvgPath = (d: string) => PathCommand[];

function parseSvgPath(): ParseSvgPath | null {
  const parse = (ntk as unknown as Record<string, unknown>).parseSvgPath;
  return typeof parse === 'function' ? (parse as ParseSvgPath) : null;
}

/** An SVG `transform` attribute as a matrix (SVG 2's own syntax: numbers
 *  with no units), or null for none, and the identity for one this cannot
 *  read, which `SvgView` draws as none. */
function svgTransform(value: string | undefined): Matrix | null {
  if (!value || !value.trim()) return null;
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, fn, args] of value.matchAll(
    /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi,
  )) {
    const n = args
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (!n.every(Number.isFinite)) return [1, 0, 0, 1, 0, 0];
    const rad = ((n[0] ?? 0) * Math.PI) / 180;
    let t: Matrix;
    switch (fn.toLowerCase()) {
      case 'matrix':
        if (n.length < 6) return [1, 0, 0, 1, 0, 0];
        t = [n[0], n[1], n[2], n[3], n[4], n[5]];
        break;
      case 'translate':
        t = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
        break;
      case 'scale':
        t = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const cx = n[1] ?? 0;
        const cy = n[2] ?? 0;
        t = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
        break;
      }
      case 'skewx':
        t = [1, 0, Math.tan(rad), 1, 0, 0];
        break;
      default:
        t = [1, Math.tan(rad), 0, 1, 0, 0];
    }
    m = multiply(m, t);
  }
  return m;
}

/** One of an element's properties as it draws it: what the rules give it,
 *  else its `style`'s last declaration of it, else its attribute. */
function propertyOf(
  el: Element,
  name: string,
  styles: ReadonlyMap<Element, ShapeStyle> | null,
): string | undefined {
  const ruled = styles?.get(el)?.[name];
  if (ruled !== undefined) return ruled;
  const style = el.attribs.style;
  let found: string | undefined;
  if (style && style.includes(name)) {
    for (const declaration of style.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      if (declaration.slice(0, colon).trim().toLowerCase() === name) {
        found = declaration.slice(colon + 1).trim();
      }
    }
  }
  return found ?? svgAttr(el, name);
}

/** A length of a drawing's geometry in user units: a number, or what
 *  `geometryLength` works out; `fallback` for one it cannot read. */
function reachLength(
  value: string | undefined,
  of: number,
  size: number,
  ctx: ReachContext,
  fallback = 0,
): number {
  if (value === undefined) return fallback;
  const v = value.trim();
  const n = Number(v);
  if (v !== '' && Number.isFinite(n)) return n;
  const worked = geometryLength(v, of, size, ctx.lengths);
  if (worked !== null) return worked;
  const lead = parseFloat(v);
  return Number.isFinite(lead) ? lead : fallback;
}

function grow(into: Edges | null, by: Edges | null): Edges | null {
  if (!by) return into;
  if (!into) return { ...by };
  into.x1 = Math.min(into.x1, by.x1);
  into.y1 = Math.min(into.y1, by.y1);
  into.x2 = Math.max(into.x2, by.x2);
  into.y2 = Math.max(into.y2, by.y2);
  return into;
}

function padded(edges: Edges | null, by: number): Edges | null {
  if (!edges || !(by > 0)) return edges;
  return {
    x1: edges.x1 - by,
    y1: edges.y1 - by,
    x2: edges.x2 + by,
    y2: edges.y2 + by,
  };
}

function through(m: Matrix | null, edges: Edges | null): Edges | null {
  if (!edges || !m) return edges;
  const r = mapRect(
    m,
    edges.x1,
    edges.y1,
    edges.x2 - edges.x1,
    edges.y2 - edges.y1,
  );
  return { x1: r.x, y1: r.y, x2: r.x + r.width, y2: r.y + r.height };
}

/** The rectangle around a list of points. */
function around(points: number[]): Edges | null {
  let out: Edges | null = null;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i];
    const y = points[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out = grow(out, { x1: x, y1: y, x2: x, y2: y });
  }
  return out;
}

/** The markers an element may put on its vertices: those it inherits and
 *  those it names itself. One it names over one it inherits leaves both
 *  here, which is more than it draws, and as far as a reach needs. */
function markersOf(
  el: Element,
  up: readonly Element[],
  ctx: ReachContext,
): readonly Element[] {
  const shorthand = propertyOf(el, 'marker', ctx.styles);
  let out: Element[] | null = null;
  for (const name of MARKER_PROPERTIES) {
    const value = propertyOf(el, name, ctx.styles) ?? shorthand;
    const m = value && /url\(\s*['"]?#([^'")\s]+)/.exec(value);
    const marker = m ? ctx.find(m[1]) : null;
    if (!marker || localName(marker.name) !== 'marker') continue;
    (out ??= [...up]).push(marker);
  }
  return out ?? up;
}

/** How far past its vertices a shape's markers reach, at most: each
 *  marker's viewport, wherever its reference point is in it and however it
 *  is turned, a stroke width a unit unless it says otherwise. */
function markerReach(
  markers: readonly Element[],
  stroke: number,
  ctx: ReachContext,
): number {
  let reach = 0;
  for (const marker of markers) {
    const w = reachLength(svgAttr(marker, 'markerWidth'), 0, 16, ctx, 3);
    const h = reachLength(svgAttr(marker, 'markerHeight'), 0, 16, ctx, 3);
    const units =
      (svgAttr(marker, 'markerUnits') ?? '').trim() === 'userSpaceOnUse'
        ? 1
        : stroke;
    // twice the diagonal: the reference point may be at a corner
    reach = Math.max(reach, 2 * Math.hypot(w, h) * units);
  }
  return reach;
}

/**
 * The rectangle around what an element of a drawing paints, in its
 * parent's user space, or null where it paints nothing: its geometry, its
 * stroke past it, its markers, its text as far as its letters could reach,
 * what a `<use>` draws and what a `<filter>`'s region takes in. Generous
 * where it cannot be exact — a stroke reaches as far as its miters could,
 * a letter is as wide as it is tall — since what is outside it is not
 * painted where a repaint does not reach the box (`SvgDrawing.reach`).
 */
function reachOf(
  el: Element,
  ctx: ReachContext,
  up: ReachInherited,
  depth: number,
): Edges | null {
  const name = localName(el.name);
  if (DRAWS_NOTHING.has(name) || depth > 64) return null;
  if (propertyOf(el, 'display', ctx.styles)?.trim() === 'none') return null;
  const [vw, vh] = ctx.viewport;
  const diagonal = Math.sqrt((vw * vw + vh * vh) / 2);
  let size = up.size;
  const ownSize = propertyOf(el, 'font-size', ctx.styles);
  if (ownSize !== undefined) {
    size = fontSizeOf({ 'font-size': ownSize }, up.size, ctx.lengths, () => {});
  }
  const strokeWidth = propertyOf(el, 'stroke-width', ctx.styles);
  const stroke =
    strokeWidth === undefined || strokeWidth === 'inherit'
      ? up.stroke
      : Math.abs(reachLength(strokeWidth, diagonal, size, ctx, up.stroke));
  const markers = markersOf(el, up.markers, ctx);
  const placed = svgTransform(el.attribs.transform);
  const scale = placed ? up.scale * leastScale(placed) : up.scale;
  const inherited: ReachInherited = { stroke, markers, size, scale };
  // how far a stroke that does not scale reaches in user units, where the
  // element is drawn smaller than it is
  const unscaled =
    scale > 0 &&
    scale < 1 &&
    propertyOf(el, 'vector-effect', ctx.styles)?.trim() ===
      'non-scaling-stroke';
  // a length a rule or a `style` gives over its attribute, as it is drawn
  const len = (attr: string, of: number): number =>
    reachLength(
      (GEOMETRY_OF[attr]?.has(name)
        ? propertyOf(el, attr, ctx.styles)
        : undefined) ?? svgAttr(el, attr),
      of,
      size,
      ctx,
    );
  // a stroke past the geometry, as far as a miter at the default limit
  // takes it; and the markers on its vertices
  const shape = (edges: Edges | null): Edges | null => {
    const wide = unscaled ? stroke / scale : stroke;
    const pad = 2 * wide + markerReach(markers, wide, ctx);
    return padded(edges, pad);
  };
  let edges: Edges | null = null;
  switch (name) {
    case 'rect':
    case 'image':
    case 'foreignobject': {
      const x = len('x', vw);
      const y = len('y', vh);
      edges = {
        x1: x,
        y1: y,
        x2: x + len('width', vw),
        y2: y + len('height', vh),
      };
      if (name === 'rect') edges = shape(edges);
      else {
        // and as far past it as what it holds is drawn, where it shows it
        const ink = FOREIGN_INK.get(el);
        if (ink) {
          edges = {
            x1: Math.min(edges.x1, x + ink.x1),
            y1: Math.min(edges.y1, y + ink.y1),
            x2: Math.max(edges.x2, x + ink.x2),
            y2: Math.max(edges.y2, y + ink.y2),
          };
        }
      }
      break;
    }
    case 'circle':
    case 'ellipse': {
      const cx = len('cx', vw);
      const cy = len('cy', vh);
      const rx = name === 'circle' ? len('r', diagonal) : len('rx', vw);
      const ry = name === 'circle' ? rx : len('ry', vh);
      edges = shape({ x1: cx - rx, y1: cy - ry, x2: cx + rx, y2: cy + ry });
      break;
    }
    case 'line':
      edges = shape(
        around([len('x1', vw), len('y1', vh), len('x2', vw), len('y2', vh)]),
      );
      break;
    case 'polyline':
    case 'polygon':
      edges = shape(
        around(
          (el.attribs.points ?? '')
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(Number),
        ),
      );
      break;
    case 'path': {
      const parse = parseSvgPath();
      const d = pathDataPrefix(el.attribs.d ?? '');
      if (!parse || !d) break;
      const points: number[] = [];
      try {
        for (const c of parse(d)) {
          if (c.x !== undefined && c.y !== undefined) points.push(c.x, c.y);
          if (c.x1 !== undefined && c.y1 !== undefined) points.push(c.x1, c.y1);
          if (c.x2 !== undefined && c.y2 !== undefined) points.push(c.x2, c.y2);
        }
      } catch {
        break;
      }
      edges = shape(around(points));
      break;
    }
    case 'text': {
      // every position its text is set from, and as far either way of them
      // as its letters could reach, at an em each
      const points: number[] = [];
      let letters = 0;
      let longest: string | undefined;
      const read = (at: Element): void => {
        longest = svgAttr(at, 'textLength') ?? longest;
        const xs = (svgAttr(at, 'x') ?? '').split(/[\s,]+/).filter(Boolean);
        const ys = (svgAttr(at, 'y') ?? '').split(/[\s,]+/).filter(Boolean);
        for (let i = 0; i < Math.max(xs.length, ys.length, 1); i += 1) {
          points.push(
            reachLength(xs[i] ?? xs[0], vw, size, ctx),
            reachLength(ys[i] ?? ys[0], vh, size, ctx),
          );
        }
        for (const child of at.children) {
          if (child.type === 'text') letters += child.data.length;
          else if (child.type === 'tag') {
            const inner = child as Element;
            if (localName(inner.name) === 'textpath') {
              const id = useHref(inner);
              const path = id === null ? null : ctx.find(id);
              const own = svgAttr(inner, 'path');
              if (own) {
                const line = pathLines(own).flat();
                for (const v of line) points.push(v);
              } else if (path) {
                edges = grow(edges, reachOf(path, ctx, inherited, depth + 1));
              }
            }
            read(inner);
          }
        }
      };
      read(el);
      // or as far as it is told to go, whichever way its lines run
      const reach =
        Math.max(1, letters) * size +
        reachLength(longest, vw, size, ctx) +
        2 * stroke;
      const down = DOWN.test(
        `${svgAttr(el, 'writing-mode') ?? ''} ${el.attribs.style ?? ''}`,
      )
        ? reach
        : 2 * size + 2 * stroke;
      const at = around(points);
      if (at) {
        edges = grow(edges, {
          x1: at.x1 - reach,
          y1: at.y1 - down,
          x2: at.x2 + reach,
          y2: at.y2 + down,
        });
      }
      edges = padded(edges, 2 * size);
      break;
    }
    case 'use': {
      const id = useHref(el);
      const target = id === null ? null : ctx.find(id);
      if (!target || ctx.walking.has(target)) break;
      const x = len('x', vw);
      const y = len('y', vh);
      ctx.walking.add(target);
      try {
        if (localName(target.name) !== 'symbol') {
          // moved by the use's `x` and `y`, as `copyTree` moves it
          edges = through(
            [1, 0, 0, 1, x, y],
            reachOf(target, ctx, inherited, depth + 1),
          );
          break;
        }
        // a symbol is a viewport, of the use's size or its own, its
        // `viewBox` fitted in; and what it draws past it, which its
        // `overflow` may show
        const w = reachLength(
          el.attribs.width ?? svgAttr(target, 'width'),
          vw,
          size,
          ctx,
          vw,
        );
        const h = reachLength(
          el.attribs.height ?? svgAttr(target, 'height'),
          vh,
          size,
          ctx,
          vh,
        );
        const box = viewBoxOf(target);
        const fit = box
          ? svgTransform(
              fitTransform(
                box,
                x,
                y,
                w,
                h,
                svgAttr(target, 'preserveAspectRatio'),
              ),
            )
          : ([1, 0, 0, 1, x, y] as const);
        const inner: ReachContext = box
          ? { ...ctx, viewport: [box[2], box[3]] }
          : ctx;
        edges = grow(
          { x1: x, y1: y, x2: x + w, y2: y + h },
          through(
            fit,
            childrenReach(target, inner, within(inherited, fit), depth + 1),
          ),
        );
      } finally {
        ctx.walking.delete(target);
      }
      break;
    }
    case 'svg': {
      // a viewport in it: cut to its rectangle unless it shows what
      // overflows it, as `SvgView` cuts it
      const x = len('x', vw);
      const y = len('y', vh);
      const w = reachLength(svgAttr(el, 'width'), vw, size, ctx, vw);
      const h = reachLength(svgAttr(el, 'height'), vh, size, ctx, vh);
      const overflow = propertyOf(el, 'overflow', ctx.styles)?.trim();
      if (overflow !== 'visible') {
        edges = { x1: x, y1: y, x2: x + w, y2: y + h };
        break;
      }
      const box = viewBoxOf(el);
      const inner: ReachContext = {
        ...ctx,
        viewport: box ? [box[2], box[3]] : [w, h],
      };
      const fit = box
        ? svgTransform(
            fitTransform(box, x, y, w, h, svgAttr(el, 'preserveAspectRatio')),
          )
        : ([1, 0, 0, 1, x, y] as const);
      edges = grow(
        { x1: x, y1: y, x2: x + w, y2: y + h },
        through(
          fit,
          childrenReach(el, inner, within(inherited, fit), depth + 1),
        ),
      );
      break;
    }
    default:
      edges = childrenReach(el, ctx, inherited, depth + 1);
  }
  // a filter draws as far as its region (Filter Effects 1, 5.1): by
  // default a tenth of the bounding box either way, and anywhere a
  // `filterUnits` of the user space puts it
  const filter = propertyOf(el, 'filter', ctx.styles);
  if (edges && filter && filter.trim() !== 'none') {
    const m = /url\(\s*['"]?#([^'")\s]+)/.exec(filter);
    const region = m ? ctx.find(m[1]) : null;
    const w = edges.x2 - edges.x1;
    const h = edges.y2 - edges.y1;
    if (region && localName(region.name) === 'filter') {
      const user =
        (svgAttr(region, 'filterUnits') ?? '').trim() === 'userSpaceOnUse';
      const of = (
        attr: string,
        base: number,
        span: number,
        initial: number,
      ) => {
        const v = svgAttr(region, attr)?.trim();
        if (v === undefined || v === '') return base + span * initial;
        if (user)
          return reachLength(
            v,
            attr === 'x' || attr === 'width' ? vw : vh,
            size,
            ctx,
          );
        const f = v.endsWith('%') ? parseFloat(v) / 100 : Number(v);
        return base + span * (Number.isFinite(f) ? f : initial);
      };
      const x = user ? of('x', 0, vw, -0.1) : of('x', edges.x1, w, -0.1);
      const y = user ? of('y', 0, vh, -0.1) : of('y', edges.y1, h, -0.1);
      const fw = user ? of('width', 0, vw, 1.2) : of('width', 0, w, 1.2);
      const fh = user ? of('height', 0, vh, 1.2) : of('height', 0, h, 1.2);
      edges = grow(edges, { x1: x, y1: y, x2: x + fw, y2: y + fh });
    } else {
      // a CSS filter function, a blur or a shadow: as far again as the box
      edges = padded(edges, Math.max(w, h));
    }
  }
  return through(svgTransform(el.attribs.transform), edges);
}

/** What an element hands on to what is in the viewport it fits by `fit`. */
function within(up: ReachInherited, fit: Matrix | null): ReachInherited {
  return fit ? { ...up, scale: up.scale * leastScale(fit) } : up;
}

function childrenReach(
  el: Element,
  ctx: ReachContext,
  up: ReachInherited,
  depth: number,
): Edges | null {
  let out: Edges | null = null;
  for (const child of el.children) {
    if (child.type !== 'tag') continue;
    out = grow(out, reachOf(child as Element, ctx, up, depth));
  }
  return out;
}

/** How far what a `<foreignObject>` holds is drawn from its corner, in user
 *  units, where nothing cuts it to its rectangle; and how many times any was
 *  found to reach otherwise, which what a drawing reaches is kept by. */
const FOREIGN_INK = new WeakMap<
  Element,
  { x1: number; y1: number; x2: number; y2: number }
>();
let foreignInks = 0;

/** Told by the layout of each object (`layoutForeign`). */
export function setForeignInk(
  el: Element,
  ink: { x1: number; y1: number; x2: number; y2: number } | null,
): void {
  const was = FOREIGN_INK.get(el);
  if (!ink && !was) return;
  if (ink) FOREIGN_INK.set(el, ink);
  else FOREIGN_INK.delete(el);
  foreignInks += 1;
}

/** The rectangle around what a drawing paints, in its root's user space
 *  (`reachOf`), or null where it paints nothing. */
function drawingReach(
  root: Element,
  viewport: [number, number],
  lengths: Lengths,
  styles: ReadonlyMap<Element, ShapeStyle> | null,
  /** What it looks for outside the root. */
  named: Named,
  /** The matrix from its user space to the host's; none is the identity. */
  host: Matrix | null = null,
): Edges | null {
  let ids: Map<string, Element> | null = null;
  const ctx: ReachContext = {
    viewport,
    lengths,
    styles,
    find: (id) => {
      const inside = (ids ??= idsUnder(root)).get(id);
      if (inside) return inside;
      const found = elementById(namesIn(root), id);
      named.set(id, found);
      return found;
    },
    walking: new Set([root]),
  };
  const stroke = propertyOf(root, 'stroke-width', styles);
  const up: ReachInherited = {
    stroke: stroke === undefined ? 1 : Math.abs(parseFloat(stroke)) || 1,
    markers: [],
    size: lengths.em,
    scale: host ? leastScale(host) : 1,
  };
  up.markers = markersOf(root, [], ctx);
  return childrenReach(root, ctx, up, 0);
}
