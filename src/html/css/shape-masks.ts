// A drawing's element masked by CSS (CSS Masking 1, 7): its `mask-image`
// layers, placed, sized, repeated and clipped as an HTML element's are, in
// the boxes an SVG element has — its fill box, its stroke box, the
// viewport it is in — laid down as a `<mask>` of the drawing's copy, which
// `SvgView` composites as it does any. `SvgView` reads the `mask` property
// alone, and a layer of CSS's own drew nothing of the mask.
//
// What a layer can be here: a gradient, a `<mask>` in the document a
// `url(#id)` names, and a fetched image. An image is no element a `<mask>`
// can hold, and its size is the store's and not the cascade's, so its layer
// goes to the copy as its area, size, position and repetition, and the copy
// stands a `<foreignObject>` for it that the document draws the tiles of
// (`MaskImagePainter` in `svg.ts`); until the image is in, it is a
// transparent layer, as an image that cannot be had is (7.2).
//
// What a `<mask>` holds is added together, so layers `mask-composite`
// combines any other way are one object the document draws, each layer on a
// surface of its own (`ShapeMaskStack`). A `<mask>` among them is the one
// layer the document cannot draw so, and there they are added.

import type { Element } from 'domhandler';
import type { ShapeAnimations, ShapeBox } from './shape-animations.js';
import type { ShapeContext } from './shapes.js';
import {
  gradientOf,
  lineAngle,
  maskPropertyOf,
  NO_MASK,
  stopOffsets,
  urlOf,
} from './style.js';
import type {
  Gradient,
  MaskClip,
  MaskComposite,
  MaskLayers,
  RepeatMode,
} from './style.js';
import { rgbaOf } from './color.js';
import { inkColor, resolve } from './values.js';
import type { Len } from './values.js';

/** What a drawing's element's CSS mask is handed to its copy as:
 *  `MASK_LAYERS` and the layers as JSON (`ShapeMask`), which the copy
 *  makes a `<mask>` of (`maskCopied` in `svg.ts`). */
export const MASK_LAYERS = 'rx-mask ';

/** The properties of an element's CSS mask, which a drawing's element
 *  takes from its rules and its `style` (`Cascade.shapeStyles`). */
const MASK_PROPERTIES = new Set([
  'mask',
  '-webkit-mask',
  'mask-image',
  '-webkit-mask-image',
  'mask-mode',
  'mask-repeat',
  '-webkit-mask-repeat',
  'mask-size',
  '-webkit-mask-size',
  'mask-position',
  '-webkit-mask-position',
  'mask-origin',
  '-webkit-mask-origin',
  'mask-clip',
  '-webkit-mask-clip',
  'mask-composite',
  '-webkit-mask-composite',
]);

/** Whether a declaration is of an element's CSS mask. */
export function isShapeMask(prop: string): boolean {
  return MASK_PROPERTIES.has(prop);
}

/** A `style` attribute that masks by CSS: what `SvgView` does not read. */
export const INLINE_MASK = /(?:^|[;\s])(?:-webkit-)?mask(?:-image)?\s*:/i;

/** A rectangle in user units: x, y, width, height. */
export type Rect4 = [number, number, number, number];

/** One layer of a drawing's CSS mask, as its copy draws it. */
export interface ShapeMaskLayer {
  /** Where it may paint, or null for anywhere (`no-clip`). */
  clip: Rect4 | null;
  /** A `<mask>` it is, by its id, drawn over the element's fill box
   *  `fill`, composited by `type` where the layer's `mask-mode` says one
   *  and by the mask's own `mask-type` where it does not. */
  mask?: string;
  fill?: Rect4;
  type?: 'alpha' | 'luminance';
  /** Or its tiles, and the gradient each is filled with, from the tile's
   *  corner: its line's ends and its stops, an offset, a colour and an
   *  opacity each. */
  tiles?: Rect4[];
  line?: [number, number, number, number];
  stops?: [number, string, number][];
  /** Or a fetched image, by its url, laid down as a background's is in its
   *  positioning area `area` by its `size`, `position` and `repeat`, which
   *  the copy hands the document to draw (`MaskImagePainter`). */
  image?: string;
  area?: Rect4;
  size?: MaskLayers['sizes'][number];
  position?: readonly [Len, Len];
  repeat?: readonly [RepeatMode, RepeatMode];
  scale?: number;
  /** How it is combined with the layers under it (7.8), where it is not
   *  added to them. */
  composite?: Exclude<MaskComposite, 'add'>;
}

/** A drawing's element's CSS mask as its copy draws it: its layers, the
 *  bottom first. */
export interface ShapeMask {
  layers: ShapeMaskLayer[];
}

/** No more tiles than this a layer: past it, a layer is its painting area
 *  filled with one tile's average, which is what a pattern so fine shows. */
export const MAX_TILES = 1024;

/**
 * A drawing's element's CSS mask, from its mask declarations in cascade
 * order, as `MASK_LAYERS` and JSON for its copy (`ShapeMask`); `url(#id)`
 * where it is one `<mask>` the element is to be masked by as the `mask`
 * property would be, and `none` where it masks nothing.
 */
export function drawingMask(
  declared: readonly (readonly [string, string])[],
  el: Element,
  root: Element,
  own: Record<string, string> | null,
  ctx: ShapeContext,
  clock: ShapeAnimations | null,
): string {
  let layers: MaskLayers = NO_MASK;
  for (const [prop, value] of declared) {
    const name = prop.startsWith('-webkit-') ? prop.slice(8) : prop;
    layers = maskPropertyOf(layers, name, value, ctx.units) ?? layers;
  }
  if (!layers.images.some((image) => image !== null)) return 'none';
  const nth = <T>(list: readonly T[], i: number): T => list[i % list.length];
  const count = layers.images.length;
  // one `<mask>` and nothing else, by the mask's own type: the `mask`
  // property, which `SvgView` draws
  if (count === 1) {
    const url = urlOf(layers.images[0]);
    if (url?.[0] === '#' && layers.modes[0] === 'match-source') {
      return `url(${url})`;
    }
  }
  if (!clock) return 'none';
  const scale = ctx.units.scale || 1;
  const box = (which: MaskClip): ShapeBox =>
    clock.referenceBox(el, root, svgBox(which), own);
  const out: ShapeMaskLayer[] = [];
  let i = count - 1;
  // the operator of a layer is that of what is made of it and the layers
  // under it; the bottom one has none under it
  const add = (layer: ShapeMaskLayer): void => {
    const composite = nth(layers.composites, i);
    out.push(
      composite === 'add' || i === count - 1 ? layer : { ...layer, composite },
    );
  };
  // the bottom layer first, as the copy paints them
  for (; i >= 0; i -= 1) {
    const image = layers.images[i];
    if (image === null) {
      // `none` is a transparent layer all the same (7.1), which is what is
      // left under an intersection
      if (nth(layers.composites, i) !== 'add') add({ clip: null });
      continue;
    }
    const clipBox = nth(layers.clips, i);
    const clip: Rect4 | null =
      clipBox === 'no-clip' ? null : rect4(box(clipBox));
    const url = urlOf(image);
    if (url !== null) {
      // a `<mask>` in the document, over the element's fill box
      if (url[0] === '#') {
        const mode = nth(layers.modes, i);
        add({
          clip,
          mask: url.slice(1),
          fill: rect4(box('fill-box')),
          ...(mode === 'match-source' ? {} : { type: mode }),
        });
      } else if (nth(layers.modes, i) !== 'luminance') {
        // a fetched image, by its alpha: what the document draws of it
        // in the copy's `<mask>`, which is composited by alpha
        add({
          clip,
          image: url,
          area: rect4(box(nth(layers.origins, i))),
          size: nth(layers.sizes, i),
          position: nth(layers.positions, i),
          repeat: nth(layers.repeats, i),
          scale,
        });
      }
      continue;
    }
    const gradient = gradientOf(image);
    if (!gradient || gradient.kind !== 'linear' || gradient.repeating) continue;
    const area = box(nth(layers.origins, i));
    const [w, h] = tileSize(nth(layers.sizes, i), area, scale);
    if (!(w > 0 && h > 0)) continue;
    const [px, py] = nth(layers.positions, i);
    const x = area.x + lengthIn(px, area.width - w, scale);
    const y = area.y + lengthIn(py, area.height - h, scale);
    const [rx, ry] = nth(layers.repeats, i);
    const reach = clip ?? [-1e6, -1e6, 2e6, 2e6];
    const xs = tileStarts(rx, x, w, area.x, area.width, reach[0], reach[2]);
    const ys = tileStarts(ry, y, h, area.y, area.height, reach[1], reach[3]);
    if (!xs || !ys || xs.starts.length * ys.starts.length > MAX_TILES) continue;
    const tiles: Rect4[] = [];
    for (const ty of ys.starts) {
      for (const tx of xs.starts) tiles.push([tx, ty, xs.size, ys.size]);
    }
    const luminance = nth(layers.modes, i) === 'luminance';
    add({
      clip,
      tiles,
      ...linearLine(gradient, xs.size, ys.size, scale, ctx.color, luminance),
    });
  }
  return out.length
    ? `${MASK_LAYERS}${JSON.stringify({ layers: out } satisfies ShapeMask)}`
    : // every layer a transparent one: nothing of the element shows
      `${MASK_LAYERS}${JSON.stringify({ layers: [] } satisfies ShapeMask)}`;
}

/** The box of an SVG element a mask's box names (CSS Masking 1, 7.5):
 *  the CSS boxes are its fill box and its stroke box. */
function svgBox(which: MaskClip): string {
  if (which === 'content-box' || which === 'padding-box') return 'fill-box';
  if (which === 'border-box' || which === 'no-clip') return 'stroke-box';
  return which;
}

function rect4(box: ShapeBox): Rect4 {
  return [box.x, box.y, box.width, box.height];
}

/** A length in user units, or a percentage of `of`, which is in them:
 *  the context's lengths are device pixels. */
function lengthIn(len: Len, of: number, scale: number): number {
  return resolve(len, of * scale) / scale;
}

/** A layer's tile, in user units (CSS Backgrounds 3, 3.9): a gradient has
 *  no size of its own, so `auto`, `cover` and `contain` are its painting
 *  area's. */
function tileSize(
  size: MaskLayers['sizes'][number],
  area: ShapeBox,
  scale: number,
): [number, number] {
  if (typeof size === 'string') return [area.width, area.height];
  const w =
    size[0] === 'auto' ? area.width : lengthIn(size[0], area.width, scale);
  const h =
    size[1] === 'auto' ? area.height : lengthIn(size[1], area.height, scale);
  return [w, h];
}

/**
 * Where a layer's tiles start along an axis, and how long each is
 * (CSS Backgrounds 3, 3.4): one at `at` that does not repeat; for
 * `repeat`, every one from `at` either way that meets the painting area
 * `from`–`from + length`; for `round`, the tile stretched so a whole number
 * fill the positioning area; for `space`, as many as fit it, spread
 * evenly from its edges. Null where there are too many to lay down.
 */
export function tileStarts(
  mode: RepeatMode,
  at: number,
  size: number,
  areaFrom: number,
  areaLength: number,
  from: number,
  length: number,
): { starts: number[]; size: number } | null {
  if (mode === 'no-repeat') return { starts: [at], size };
  if (mode === 'space') {
    const n = Math.floor(areaLength / size);
    if (n < 1) return { starts: [at], size };
    if (n === 1) return { starts: [at], size };
    const gap = (areaLength - n * size) / (n - 1);
    const starts: number[] = [];
    for (let k = 0; k < n; k += 1) starts.push(areaFrom + k * (size + gap));
    return { starts, size };
  }
  if (mode === 'round') {
    const n = Math.max(1, Math.round(areaLength / size));
    size = areaLength / n;
    at = areaFrom;
  }
  const first = at - Math.ceil((at - from) / size) * size;
  const count = Math.ceil((from + length - first) / size);
  if (!(count > 0) || count > MAX_TILES) return null;
  const starts: number[] = [];
  for (let k = 0; k < count; k += 1) starts.push(first + k * size);
  return { starts, size };
}

/**
 * A linear gradient on a tile `w` by `h` as an SVG one in the tile's user
 * units, from its corner: its line through the tile's centre as CSS Images
 * 3, 3.1 has it, and its stops along that line. A luminance layer's stops
 * are white at their luminance times their alpha (CSS Masking 1, 7.3); the
 * mask is composited by alpha.
 */
function linearLine(
  gradient: Gradient & { kind: 'linear' },
  w: number,
  h: number,
  scale: number,
  current: string,
  luminance: boolean,
): {
  line: [number, number, number, number];
  stops: [number, string, number][];
} {
  const angle = lineAngle(gradient, w, h);
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const length = Math.abs(w * dx) + Math.abs(h * dy);
  const cx = w / 2;
  const cy = h / 2;
  const line: [number, number, number, number] = [
    cx - (dx * length) / 2,
    cy - (dy * length) / 2,
    cx + (dx * length) / 2,
    cy + (dy * length) / 2,
  ];
  // stops in device pixels along the line, as the context's lengths are
  const offsets = stopOffsets(gradient.stops, length * scale);
  const stops = gradient.stops.map((stop, k): [number, string, number] => {
    const rgba = rgbaOf(inkColor(stop.color, current)) ?? [0, 0, 0, 1];
    const [r, g, b, a] = rgba;
    if (luminance) {
      const l = 0.2125 * r + 0.7154 * g + 0.0721 * b;
      return [offsets[k], '#ffffff', l * a];
    }
    // as hex: a stop colour `SvgView` reads `rgb()` of draws no gradient
    const c = (v: number): string =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0');
    return [offsets[k], `#${c(r)}${c(g)}${c(b)}`, a];
  });
  return { line, stops };
}

/** The layers of a drawing's CSS mask that are combined otherwise than by
 *  adding them together, the bottom first, as the copy hands the document
 *  to draw (`MaskImagePainter` in `svg.ts`), and the rectangle all of them
 *  are in, in user units. */
export interface ShapeMaskStack {
  stack: readonly ShapeMaskLayer[];
  bounds: Rect4;
}

/** An image layer of a drawing's CSS mask, as the copy hands the document
 *  to draw (`MaskImagePainter` in `svg.ts`): its url, the scale its lengths are
 *  device pixels at, and what lays its tiles down. */
export type ShapeMaskImage = Required<
  Pick<ShapeMaskLayer, 'image' | 'area' | 'size' | 'position' | 'repeat'>
> & { clip: Rect4 | null; scale: number };

/**
 * Where an image layer's tiles are, in user units (CSS Backgrounds 3, 3.4,
 * 3.6, 3.9): its size from the image's own `width` and `height`, either
 * of which an SVG may lack, its ratio and the layer's `size`; its place
 * from `position` in the positioning area; and its repetition, out as far
 * as the layer may paint. Null where there are none to lay down.
 */
export function maskImageTiles(
  layer: ShapeMaskImage,
  own: { width?: number | null; height?: number | null; ratio?: number },
): Rect4[] | null {
  const { scale } = layer;
  const [ax, ay, aw, ah] = layer.area;
  const iw = own.width && own.width > 0 ? own.width : null;
  const ih = own.height && own.height > 0 ? own.height : null;
  const ratio =
    iw !== null && ih !== null
      ? iw / ih
      : own.ratio && own.ratio > 0
        ? own.ratio
        : null;
  let w: number;
  let h: number;
  const size = layer.size;
  if (size === 'cover' || size === 'contain') {
    if (ratio === null) {
      w = aw;
      h = ah;
    } else {
      const wide = aw / ah > ratio;
      const byWidth = size === 'cover' ? wide : !wide;
      w = byWidth ? aw : ah * ratio;
      h = byWidth ? aw / ratio : ah;
    }
  } else {
    const [sw, sh] = size === 'auto' ? (['auto', 'auto'] as const) : size;
    const gw = sw === 'auto' ? null : lengthIn(sw, aw, scale);
    const gh = sh === 'auto' ? null : lengthIn(sh, ah, scale);
    if (gw !== null && gh !== null) {
      w = gw;
      h = gh;
    } else if (gw !== null) {
      w = gw;
      h = ratio !== null ? gw / ratio : (ih ?? ah);
    } else if (gh !== null) {
      h = gh;
      w = ratio !== null ? gh * ratio : (iw ?? aw);
    } else {
      w = iw ?? (ih !== null && ratio !== null ? ih * ratio : aw);
      h = ih ?? (iw !== null && ratio !== null ? iw / ratio : ah);
    }
  }
  if (!(w > 0 && h > 0)) return null;
  const [rx, ry] = layer.repeat;
  // a `round` on one axis and `auto` on the other keeps the image's ratio
  // (3.9): the other axis is rounded first, and this one follows it
  if (rx === 'round' && w > 0) {
    const n = Math.max(1, Math.round(aw / w));
    const k = aw / n / w;
    w *= k;
    if (
      ry !== 'round' &&
      size !== 'auto' &&
      Array.isArray(size) &&
      size[1] === 'auto'
    )
      h *= k;
  }
  if (ry === 'round' && h > 0) {
    const n = Math.max(1, Math.round(ah / h));
    const k = ah / n / h;
    h *= k;
    if (rx !== 'round' && Array.isArray(size) && size[0] === 'auto') w *= k;
  }
  const [px, py] = layer.position;
  const x = ax + lengthIn(px, aw - w, scale);
  const y = ay + lengthIn(py, ah - h, scale);
  const reach = layer.clip ?? [-1e6, -1e6, 2e6, 2e6];
  const xs = tileStarts(
    rx === 'round' ? 'repeat' : rx,
    rx === 'round' ? ax : x,
    w,
    ax,
    aw,
    reach[0],
    reach[2],
  );
  const ys = tileStarts(
    ry === 'round' ? 'repeat' : ry,
    ry === 'round' ? ay : y,
    h,
    ay,
    ah,
    reach[1],
    reach[3],
  );
  if (!xs || !ys || xs.starts.length * ys.starts.length > MAX_TILES)
    return null;
  const tiles: Rect4[] = [];
  for (const ty of ys.starts) {
    for (const tx of xs.starts) tiles.push([tx, ty, xs.size, ys.size]);
  }
  return tiles;
}
