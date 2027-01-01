// Basic shapes (CSS Shapes 1, 3.1) as `border-shape` takes them: a circle,
// an ellipse, a polygon, a rectangle with its corners rounded or not, and an
// SVG path — each read as the cascade reads it, its lengths device pixels or
// percentages of the box it is measured in, and laid down for a box of a
// size as polygons (`shapePolygons`): curves are cut into chords no further
// than a tenth of a pixel from them, which is what every path a polygon
// is filled, clipped, stroked and hit-tested along here takes.

import {
  AUTO,
  isMathFunction,
  parseLength,
  resolve,
  splitCommas,
  splitValue,
} from './values.js';
import type { Len, UnitContext } from './values.js';
import {
  parseShapeFunction,
  pathAsShape,
  shapePathData,
} from './shape-function.js';
import type { ShapeFunction } from './shape-function.js';

/** A circle's or an ellipse's radius: a length, or a side it reaches. */
export type Radius =
  Len | 'closest-side' | 'farthest-side' | 'closest-corner' | 'farthest-corner';

export type BasicShape =
  | { kind: 'circle'; r: Radius; at: readonly [Len, Len] }
  | { kind: 'ellipse'; rx: Radius; ry: Radius; at: readonly [Len, Len] }
  | {
      kind: 'polygon';
      points: readonly Len[];
      rule: FillRule;
      /** How far each vertex is rounded (`polygonAt`), where it is. */
      round?: number;
    }
  | {
      kind: 'inset' | 'rect' | 'xywh';
      lengths: readonly [Len, Len, Len, Len];
      /** The corners' radii, across and down, as `border-radius` has them;
       *  null for square ones. */
      radii: readonly [Len, Len, Len, Len] | null;
      radiiY: readonly [Len, Len, Len, Len] | null;
    }
  | {
      kind: 'path';
      /** Its subpaths as polygons, in device pixels from the box's corner,
       *  its curves cut into chords as it is read. */
      polys: readonly (readonly number[])[];
      rule: FillRule;
      /** The path data as written, for its computed value. */
      d: string;
      /** The same path as a `shape()`, which a `shape()` interpolates it
       *  with (`pathAsShape`); null where it reads as none. */
      asShape: ShapeFunction | null;
    }
  | {
      kind: 'shape';
      /** `shape()` (CSS Shapes 2, 4.2), whose commands are laid down as
       *  path data for the box (`shapePathData`). */
      shape: ShapeFunction;
      /** Whether it is between two `path()`s, and reads as one. */
      path?: boolean;
    };

export type FillRule = 'nonzero' | 'evenodd';

/**
 * An `inset()`'s four edges, or those of the `inset()` a `rect()` or an
 * `xywh()` is (CSS Shapes 1, 3.1): how far in from the box's top, right,
 * bottom and left.
 */
export function insetEdges(
  shape: 'inset' | 'rect' | 'xywh',
  [l0, l1, l2, l3]: readonly [Len, Len, Len, Len],
): [Len, Len, Len, Len] {
  if (shape === 'inset') return [l0, l1, l2, l3];
  const pct = (v: Len) => (typeof v === 'object' ? v.pct : 0);
  const px = (v: Len) =>
    typeof v === 'number' ? v : typeof v === 'object' ? (v.px ?? 0) : 0;
  // what is left past two lengths from the near side
  const rest = (a: Len, b: Len): Len => {
    const p = px(a) + px(b);
    return { pct: 100 - pct(a) - pct(b), ...(p ? { px: -p } : {}) };
  };
  if (shape === 'xywh') return [l1, rest(l0, l2), rest(l1, l3), l0];
  const own: Len = { pct: 0 };
  const near = (v: Len): Len => (v === AUTO ? own : v);
  const far = (v: Len): Len => (v === AUTO ? own : rest(v, 0));
  return [near(l0), far(l1), far(l2), near(l3)];
}

/** How far a chord may stray from its curve, in device pixels: a tenth,
 *  where a quarter put two arcs of radii a twentieth of a pixel apart
 *  more pixels apart than WPT's shape tests allow. */
const TOLERANCE = 0.1;

/**
 * A basic shape, or null where `text` is none. `radiiOf` reads a `round`'s
 * radii as `border-radius` does.
 */
export function parseBasicShape(
  text: string,
  ctx: UnitContext,
  radiiOf: (
    value: string,
  ) => [[Len, Len, Len, Len], [Len, Len, Len, Len] | null] | null,
): BasicShape | null {
  const m = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(text.trim());
  if (!m) return null;
  const fn = m[1].toLowerCase();
  if (fn === 'shape') {
    const read = parseShapeFunction(text, ctx);
    return read && { kind: 'shape', shape: read.shape };
  }
  const inner = m[2].trim();
  const length = (part: string): Len | null => {
    const len = parseLength(part, ctx);
    return len === null || len === AUTO ? null : len;
  };
  switch (fn) {
    case 'circle':
    case 'ellipse': {
      const parts = splitValue(inner);
      const at = parts.findIndex((p) => p.toLowerCase() === 'at');
      const radii = at < 0 ? parts : parts.slice(0, at);
      const position = at < 0 ? ['center'] : parts.slice(at + 1);
      const want = fn === 'circle' ? 1 : 2;
      if (radii.length > want) return null;
      const read: Radius[] = [];
      for (const part of radii) {
        const word = part.toLowerCase();
        if (
          word === 'closest-side' ||
          word === 'farthest-side' ||
          word === 'closest-corner' ||
          word === 'farthest-corner'
        ) {
          read.push(word);
          continue;
        }
        const len = length(part);
        if (len === null) return null;
        if (typeof len === 'number' && len < 0) {
          // a calculation below nought is nought (CSS Values 4, 10.12)
          if (!isMathFunction(part)) return null;
          read.push(0);
          continue;
        }
        read.push(len);
      }
      const pos = positionOf(position, length);
      if (!pos) return null;
      if (fn === 'circle')
        return { kind: 'circle', r: read[0] ?? 'closest-side', at: pos };
      if (read.length === 1) return null;
      return {
        kind: 'ellipse',
        rx: read[0] ?? 'closest-side',
        ry: read[1] ?? 'closest-side',
        at: pos,
      };
    }
    case 'polygon': {
      const args = splitCommas(inner);
      const head = polygonHead(args, ctx);
      if (!head || !args.length) return null;
      const points: Len[] = [];
      for (const arg of args) {
        const pair = splitValue(arg.trim());
        if (pair.length !== 2) return null;
        for (const part of pair) {
          const len = length(part);
          if (len === null) return null;
          points.push(len);
        }
      }
      return { kind: 'polygon', points, ...head };
    }
    case 'inset':
    case 'rect':
    case 'xywh': {
      const parts = splitValue(inner);
      const round = parts.findIndex((p) => p.toLowerCase() === 'round');
      const sides = round < 0 ? parts : parts.slice(0, round);
      let radii: [Len, Len, Len, Len] | null = null;
      let radiiY: [Len, Len, Len, Len] | null = null;
      if (round >= 0) {
        const read = radiiOf(parts.slice(round + 1).join(' '));
        if (!read) return null;
        [radii, radiiY] = read;
      }
      if (
        fn === 'inset' ? !sides.length || sides.length > 4 : sides.length !== 4
      ) {
        return null;
      }
      const lens: Len[] = [];
      for (const side of sides) {
        // `rect()` takes `auto` for an edge the box's own
        if (fn === 'rect' && side.toLowerCase() === 'auto') {
          lens.push(AUTO);
          continue;
        }
        const len = length(side);
        if (len === null) return null;
        lens.push(len);
      }
      const [a, b = a, c = a, d = b] = lens;
      return {
        kind: fn,
        lengths: fn === 'inset' ? [a, b, c, d] : (lens as [Len, Len, Len, Len]),
        radii,
        radiiY,
      };
    }
    case 'path': {
      const args = splitCommas(inner);
      let rule: FillRule = 'nonzero';
      if (args.length === 2) {
        const r = args[0].trim().toLowerCase();
        if (r !== 'nonzero' && r !== 'evenodd') return null;
        rule = r;
        args.shift();
      }
      if (args.length !== 1) return null;
      const quoted = /^(["'])([\s\S]*)\1$/.exec(args[0].trim());
      if (!quoted) return null;
      const polys = pathPolygons(quoted[2], ctx.scale);
      return polys
        ? {
            kind: 'path',
            polys,
            rule,
            d: quoted[2],
            asShape: pathAsShape(quoted[2], ctx.scale, rule),
          }
        : null;
    }
  }
  return null;
}

/**
 * What a `polygon()` says ahead of its vertices (CSS Shapes 1, 3.1): a fill
 * rule, how far its corners are rounded, or both, taken off `args`; null
 * where it is neither. Corners rounded by nothing are square.
 */
export function polygonHead(
  args: string[],
  ctx: UnitContext,
): { rule: FillRule; round?: number } | null {
  const words = splitValue(args[0]?.trim() ?? '');
  const first = words[0]?.toLowerCase();
  let rule: FillRule = 'nonzero';
  if (first === 'nonzero' || first === 'evenodd') {
    rule = first;
    words.shift();
  } else if (first !== 'round') return { rule };
  args.shift();
  if (!words.length) return { rule };
  if (words.length !== 2 || words[0].toLowerCase() !== 'round') return null;
  const round = parseLength(words[1], ctx);
  if (typeof round !== 'number') return null;
  if (round < 0 && !isMathFunction(words[1])) return null;
  return round > 0 ? { rule, round } : { rule };
}

/**
 * A `polygon()`'s vertices in a box `w` by `h`, each flat as `x, y` from its
 * corner, and each rounded by `round` cut into chords: the arc that touches
 * both sides at it, no further along either than half way to the next
 * vertex, which is what its radius is held to (3.1).
 */
export function polygonAt(
  points: readonly Len[],
  round: number | undefined,
  w: number,
  h: number,
  tolerance = TOLERANCE,
): number[] {
  const at: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    at.push(resolve(points[i], w), resolve(points[i + 1], h));
  }
  const n = at.length;
  if (!round || n < 6) return at;
  const out: number[] = [];
  for (let i = 0; i < n; i += 2) {
    const [x, y] = [at[i], at[i + 1]];
    const ax = at[(i + n - 2) % n] - x;
    const ay = at[(i + n - 1) % n] - y;
    const bx = at[(i + 2) % n] - x;
    const by = at[(i + 3) % n] - y;
    const a = Math.hypot(ax, ay);
    const b = Math.hypot(bx, by);
    // half the angle between the sides: a straight line, or a side back
    // along itself, has no corner to round
    const half = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) / 2;
    const tan = Math.tan(half);
    if (!(a > 0 && b > 0) || tan < 1e-6 || tan > 1e6) {
      out.push(x, y);
      continue;
    }
    const r = Math.min(round, (tan * Math.min(a, b)) / 2);
    const along = r / tan;
    // the arc's centre, on the line half way between the sides
    const reach =
      r / Math.sin(half) / Math.hypot(ax / a + bx / b, ay / a + by / b);
    const cx = x + (ax / a + bx / b) * reach;
    const cy = y + (ay / a + by / b) * reach;
    const from = Math.atan2(
      y + (ay / a) * along - cy,
      x + (ax / a) * along - cx,
    );
    let sweep =
      Math.atan2(y + (by / b) * along - cy, x + (bx / b) * along - cx) - from;
    if (sweep > Math.PI) sweep -= 2 * Math.PI;
    if (sweep < -Math.PI) sweep += 2 * Math.PI;
    const steps = chords(r, Math.abs(sweep), tolerance);
    for (let k = 0; k <= steps; k += 1) {
      const t = from + (k / steps) * sweep;
      out.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
    }
  }
  return out;
}

/** A position — one keyword or length across, and down — as the two
 *  lengths from the box's top left; null for one that is none. */
function positionOf(
  parts: readonly string[],
  length: (part: string) => Len | null,
): [Len, Len] | null {
  const words = parts.map((p) => p.toLowerCase());
  // a keyword and an offset from its side, across and down in either order
  // (CSS Values 4, 9.1), the far sides' as a percentage less the offset
  if (parts.length === 4) {
    let [a, b, c, d] = [0, 1, 2, 3];
    if (words[0] === 'top' || words[0] === 'bottom')
      [a, b, c, d] = [2, 3, 0, 1];
    const h = words[a];
    const v = words[c];
    if ((h !== 'left' && h !== 'right') || (v !== 'top' && v !== 'bottom')) {
      return null;
    }
    const x = length(parts[b]);
    const y = length(parts[d]);
    if (x === null || y === null) return null;
    const from = (len: Len, far: boolean): Len => {
      if (!far) return len;
      if (typeof len === 'number')
        return len ? { pct: 100, px: -len } : { pct: 100 };
      return len === 'auto'
        ? len
        : { pct: 100 - len.pct, ...(len.px ? { px: -len.px } : {}) };
    };
    return [from(x, h === 'right'), from(y, v === 'bottom')];
  }
  if (!parts.length || parts.length > 2) return null;
  // a keyword is the percentage it stands for, `0%` as much as `100%`,
  // which a computed value writes as one (CSS Values 4, 9.1)
  const across = (word: string, part: string): Len | null =>
    word === 'left'
      ? { pct: 0 }
      : word === 'right'
        ? { pct: 100 }
        : word === 'center'
          ? { pct: 50 }
          : length(part);
  const down = (word: string, part: string): Len | null =>
    word === 'top'
      ? { pct: 0 }
      : word === 'bottom'
        ? { pct: 100 }
        : word === 'center'
          ? { pct: 50 }
          : length(part);
  if (parts.length === 1) {
    const w = words[0];
    if (w === 'top' || w === 'bottom') return [{ pct: 50 }, down(w, parts[0])!];
    const x = across(w, parts[0]);
    return x === null ? null : [x, { pct: 50 }];
  }
  // `top left` as well as `left top`
  let [first, second] = words;
  let [p0, p1] = parts;
  if (
    first === 'top' ||
    first === 'bottom' ||
    second === 'left' ||
    second === 'right'
  ) {
    [first, second] = [second, first];
    [p0, p1] = [p1, p0];
  }
  const x = across(first, p0);
  const y = down(second, p1);
  return x === null || y === null ? null : [x, y];
}

/** A `circle()`'s or an `ellipse()`'s centre and radii in a box `w` by
 *  `h`, from its corner; null for any other shape. */
export function shapeEllipse(
  shape: BasicShape,
  w: number,
  h: number,
): [number, number, number, number] | null {
  if (shape.kind !== 'circle' && shape.kind !== 'ellipse') return null;
  const cx = resolve(shape.at[0], w);
  const cy = resolve(shape.at[1], h);
  const side = (r: Radius, base: number, near: number, far: number) =>
    r === 'closest-side'
      ? near
      : r === 'farthest-side'
        ? far
        : r === 'closest-corner'
          ? nearCorner
          : r === 'farthest-corner'
            ? farCorner
            : resolve(r, base);
  const nearX = Math.min(Math.abs(cx), Math.abs(w - cx));
  const farX = Math.max(Math.abs(cx), Math.abs(w - cx));
  const nearY = Math.min(Math.abs(cy), Math.abs(h - cy));
  const farY = Math.max(Math.abs(cy), Math.abs(h - cy));
  // a corner's distance is the same for either radius of an ellipse (CSS
  // Shapes 1, 3.1.1): from the centre to the nearest or farthest corner of
  // the box
  const nearCorner = Math.hypot(nearX, nearY);
  const farCorner = Math.hypot(farX, farY);
  let rx: number;
  let ry: number;
  if (shape.kind === 'circle') {
    rx = ry = side(
      shape.r,
      Math.hypot(w, h) / Math.SQRT2,
      Math.min(nearX, nearY),
      Math.max(farX, farY),
    );
  } else {
    rx = side(shape.rx, w, nearX, farX);
    ry = side(shape.ry, h, nearY, farY);
  }
  return [cx, cy, rx, ry];
}

/**
 * A shape laid down in a box `w` by `h`, as its polygons — each a flat list
 * of `x, y` from the box's corner, in device pixels — and the rule they are
 * filled by. A percentage of a circle's radius is of the box's diagonal
 * over √2, and of an ellipse's of its own side; a rectangle's are as
 * `clip-path` measures them, its corners reduced together where they would
 * overlap.
 */
export function shapePolygons(
  shape: BasicShape,
  w: number,
  h: number,
  /** How far a chord may stray from its curve: a float's area is cut far
   *  finer than a clip, since a line beside it is placed by its extent. */
  tolerance = TOLERANCE,
): { polys: number[][]; rule: FillRule } {
  switch (shape.kind) {
    case 'circle':
    case 'ellipse': {
      const [cx, cy, rx, ry] = shapeEllipse(shape, w, h)!;
      return {
        polys: [ellipsePoints(cx, cy, rx, ry, tolerance)],
        rule: 'nonzero',
      };
    }
    case 'polygon': {
      const points = polygonAt(shape.points, shape.round, w, h, tolerance);
      return { polys: [points], rule: shape.rule };
    }
    case 'path':
      return { polys: shape.polys.map((p) => p.slice()), rule: shape.rule };
    case 'shape':
      // laid down in the box's own units, which are device pixels already
      return {
        polys: pathPolygons(shapePathData(shape.shape, w, h), 1) ?? [],
        rule: shape.shape.rule,
      };
    default: {
      const r = shapeRoundedRect(shape, w, h)!;
      return {
        polys: [roundedPoints(r, tolerance)],
        rule: 'nonzero',
      };
    }
  }
}

/** An `inset()`'s, a `rect()`'s or an `xywh()`'s rectangle in a box `w` by
 *  `h`, from its corner, with each corner's radii across and down, top
 *  left first, reduced together where two on a side would overlap; null
 *  for any other shape. */
export function shapeRoundedRect(
  shape: BasicShape,
  w: number,
  h: number,
): RoundedRect | null {
  if (shape.kind !== 'inset' && shape.kind !== 'rect' && shape.kind !== 'xywh')
    return null;
  const [a, b, c, d] = shape.lengths;
  let x0 = 0;
  let y0 = 0;
  let x1 = w;
  let y1 = h;
  if (shape.kind === 'inset') {
    x0 = resolve(d, w);
    y0 = resolve(a, h);
    x1 = w - resolve(b, w);
    y1 = h - resolve(c, h);
  } else if (shape.kind === 'rect') {
    y0 = a === AUTO ? 0 : resolve(a, h);
    x1 = b === AUTO ? w : resolve(b, w);
    y1 = c === AUTO ? h : resolve(c, h);
    x0 = d === AUTO ? 0 : resolve(d, w);
  } else {
    x0 = resolve(a, w);
    y0 = resolve(b, h);
    x1 = x0 + Math.max(0, resolve(c, w));
    y1 = y0 + Math.max(0, resolve(d, h));
  }
  x1 = Math.max(x0, x1);
  y1 = Math.max(y0, y1);
  const across = shape.radii;
  const down = shape.radiiY ?? shape.radii;
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (!across || !down) return { ...rect, rx: null, ry: null };
  const rx = across.map((r) => Math.max(0, resolve(r, w)));
  const ry = down.map((r) => Math.max(0, resolve(r, h)));
  let f = 1;
  const fit = (side: number, sum: number) => {
    if (sum > side) f = Math.min(f, side / sum);
  };
  fit(rect.w, rx[0] + rx[1]);
  fit(rect.h, ry[1] + ry[2]);
  fit(rect.w, rx[2] + rx[3]);
  fit(rect.h, ry[3] + ry[0]);
  for (let i = 0; i < 4; i += 1) {
    rx[i] *= f;
    ry[i] *= f;
  }
  return { ...rect, rx, ry };
}

/** A rectangle and its corners' radii, null where it has none. */
export interface RoundedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  rx: number[] | null;
  ry: number[] | null;
}

/** How many chords a curve that bends through `turn` radians at a radius
 *  of `r` takes, each within `TOLERANCE` of it. */
function chords(r: number, turn: number, tolerance = TOLERANCE): number {
  if (!(r > tolerance)) return 1;
  const step = 2 * Math.acos(1 - tolerance / r);
  const most = tolerance < TOLERANCE ? 4096 : 256;
  return Math.max(1, Math.min(most, Math.ceil(Math.abs(turn) / step)));
}

/** A closed line with each point that repeats the one before it left out, as
 *  a rounded box's do where two corners meet: an edge of no length has no
 *  normal to move it along. */
export function distinctPoints(line: readonly number[]): number[] {
  const out: number[] = [];
  const near = (x: number, y: number, at: number): boolean =>
    Math.abs(x - out[at]) < 1e-6 && Math.abs(y - out[at + 1]) < 1e-6;
  for (let i = 0; i + 1 < line.length; i += 2) {
    if (out.length && near(line[i], line[i + 1], out.length - 2)) continue;
    out.push(line[i], line[i + 1]);
  }
  while (out.length > 2 && near(out[out.length - 2], out[out.length - 1], 0)) {
    out.length -= 2;
  }
  return out;
}

/** How far a chord strays from an edge that is drawn, in device pixels: an
 *  antialiased edge shows a tenth of a pixel, which a clip's does not. */
export const DRAWN = 0.02;

/** A box's border edge moved in by `by`, its corners with it, as a polygon
 *  to draw; none where nothing is left of it. */
export function insetRoundedPoints(
  x: number,
  y: number,
  w: number,
  h: number,
  across: readonly number[],
  down: readonly number[],
  by: number,
): number[] {
  if (!(w - 2 * by > 0 && h - 2 * by > 0)) return [];
  const less = (r: number): number => Math.max(0, r - by);
  return roundedPoints(
    {
      x: x + by,
      y: y + by,
      w: w - 2 * by,
      h: h - 2 * by,
      rx: across.map(less),
      ry: down.map(less),
    },
    DRAWN,
  );
}

/**
 * The dashes or the dots of a rule `width` wide along a closed line, as
 * polygons that all wind one way. As Chromium has them: a dash twice the
 * width with a width between, three and two of them under three pixels, a
 * dot round and a width across with a width between, square at three pixels
 * and under; and the gaps stretched or shrunk so that a whole number of
 * them goes round. `near` says whether a piece about a point is wanted.
 */
export function dashPolygons(
  closed: readonly number[],
  width: number,
  style: 'dashed' | 'dotted',
  near: (x: number, y: number, reach: number) => boolean = () => true,
): number[][] {
  const line = distinctPoints(closed);
  const n = line.length / 2;
  // where each point of the line is along it
  const at = [0];
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    at.push(
      at[i] +
        Math.hypot(
          line[2 * j] - line[2 * i],
          line[2 * j + 1] - line[2 * i + 1],
        ),
    );
  }
  const total = at[n];
  if (!(total > 0) || !(width > 0)) return [];
  const round = style === 'dotted' && width > 3;
  const dash = style === 'dotted' ? width : width * (width >= 3 ? 2 : 3);
  const want = style === 'dotted' ? width : width * (width >= 3 ? 1 : 2);
  // the whole number of them that leaves the gaps nearest to that
  const few = Math.floor(total / (dash + want));
  const gapOf = (count: number): number =>
    count > 0 ? (total - count * dash) / count : Infinity;
  const [wide, tight] = [gapOf(few), gapOf(few + 1)];
  const count =
    tight <= 0 || Math.abs(wide - want) < Math.abs(tight - want)
      ? few
      : few + 1;
  if (count < 1) return strokeBands([line], width);
  const period = total / count;
  const out: number[][] = [];
  const half = width / 2;
  let edge = 0;
  const place = (d: number): [number, number] => {
    while (edge < n - 1 && at[edge + 1] < d) edge += 1;
    const len = at[edge + 1] - at[edge];
    const t = len > 0 ? (d - at[edge]) / len : 0;
    const j = (edge + 1) % n;
    return [
      line[2 * edge] + (line[2 * j] - line[2 * edge]) * t,
      line[2 * edge + 1] + (line[2 * j + 1] - line[2 * edge + 1]) * t,
    ];
  };
  for (let k = 0; k < count; k += 1) {
    const from = k * period;
    const [x, y] = place(from);
    if (!near(x, y, dash + width)) continue;
    if (round) {
      out.push(ellipsePoints(x, y, half, half, DRAWN));
      continue;
    }
    // the dash's piece of the line, and a band along it, each of its
    // points moved out both ways along the normal between its neighbours
    const piece = [x, y];
    for (let i = edge + 1; i < n && at[i] < from + dash - 1e-6; i += 1) {
      // the dash may start on a point of the line
      if (at[i] > from + 1e-6) piece.push(line[2 * i], line[2 * i + 1]);
    }
    piece.push(...place(Math.min(from + dash, total)));
    const m = piece.length / 2;
    const one: number[] = [];
    const other: number[] = [];
    for (let i = 0; i < m; i += 1) {
      const a = Math.max(0, i - 1);
      const b = Math.min(m - 1, i + 1);
      const unit = (p: number, q: number): [number, number] => {
        const dx = piece[2 * q] - piece[2 * p];
        const dy = piece[2 * q + 1] - piece[2 * p + 1];
        const len = Math.hypot(dx, dy);
        return len > 0 ? [-dy / len, dx / len] : [0, 0];
      };
      const [ux, uy] = i === 0 ? unit(0, b) : unit(a, i);
      const [vx, vy] = i === m - 1 ? [ux, uy] : unit(i, b);
      // the miter of the two, no further than a square corner's
      const dot = Math.max(0, ux * vx + uy * vy);
      const mx = (ux + vx) / (1 + dot);
      const my = (uy + vy) / (1 + dot);
      const [px, py] = [piece[2 * i], piece[2 * i + 1]];
      one.push(px + mx * half, py + my * half);
      other.unshift(px - mx * half, py - my * half);
    }
    out.push(clockwise([...one, ...other]));
  }
  return out;
}

function ellipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tolerance = TOLERANCE,
): number[] {
  const out: number[] = [];
  const n = Math.max(8, chords(Math.max(rx, ry), 2 * Math.PI, tolerance));
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * 2 * Math.PI;
    out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  return out;
}

/** A rounded rectangle as a polygon, each corner's quarter cut into
 *  chords. */
function roundedPoints(
  { x, y, w, h, rx, ry }: RoundedRect,
  tolerance = TOLERANCE,
): number[] {
  if (!rx || !ry) return [x, y, x + w, y, x + w, y + h, x, y + h];
  const out: number[] = [];
  // each corner's quarter, from where it leaves one side to the next
  const corner = (cx: number, cy: number, i: number, from: number) => {
    const n = chords(Math.max(rx[i], ry[i]), Math.PI / 2, tolerance);
    for (let k = 0; k <= n; k += 1) {
      const a = from + (k / n) * (Math.PI / 2);
      out.push(cx + rx[i] * Math.cos(a), cy + ry[i] * Math.sin(a));
    }
  };
  corner(x + rx[0], y + ry[0], 0, Math.PI);
  corner(x + w - rx[1], y + ry[1], 1, -Math.PI / 2);
  corner(x + w - rx[2], y + h - ry[2], 2, 0);
  corner(x + rx[3], y + h - ry[3], 3, Math.PI / 2);
  return out;
}

/**
 * SVG path data (SVG 2, 9.3) as polygons, its numbers CSS pixels scaled to
 * device ones: each subpath one, its curves and arcs cut into chords.
 * Null for data that is none.
 */
export function pathPolygons(d: string, scale: number): number[][] | null {
  const tokens = d.match(
    /[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g,
  );
  if (!tokens || !/^[Mm]$/.test(tokens[0])) return null;
  const out: number[][] = [];
  let poly: number[] = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  // the last control point, for a smooth curve's reflection
  let cx = 0;
  let cy = 0;
  let last = '';
  let i = 0;
  const num = (): number => {
    const t = tokens[i];
    if (t === undefined || /[A-Za-z]/.test(t)) throw new Error('number');
    i += 1;
    return Number(t);
  };
  const flags = (): number => num();
  const end = () => {
    if (poly.length >= 6) out.push(poly);
    poly = [];
  };
  const point = (px: number, py: number) => poly.push(px * scale, py * scale);
  const cubic = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    ex: number,
    ey: number,
  ) => {
    const reach =
      Math.hypot(x1 - x, y1 - y) +
      Math.hypot(x2 - x1, y2 - y1) +
      Math.hypot(ex - x2, ey - y2);
    const n = Math.max(4, Math.min(128, Math.ceil((reach * scale) / 4)));
    for (let k = 1; k <= n; k += 1) {
      const t = k / n;
      const u = 1 - t;
      point(
        u * u * u * x +
          3 * u * u * t * x1 +
          3 * u * t * t * x2 +
          t * t * t * ex,
        u * u * u * y +
          3 * u * u * t * y1 +
          3 * u * t * t * y2 +
          t * t * t * ey,
      );
    }
    [cx, cy, x, y] = [x2, y2, ex, ey];
  };
  try {
    let cmd = '';
    while (i < tokens.length) {
      const t = tokens[i];
      if (/[A-Za-z]/.test(t)) {
        cmd = t;
        i += 1;
      } else if (!cmd || cmd === 'Z' || cmd === 'z') {
        return null;
      } else if (cmd === 'M') cmd = 'L';
      else if (cmd === 'm') cmd = 'l';
      const rel = cmd === cmd.toLowerCase();
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      switch (cmd.toUpperCase()) {
        case 'M': {
          end();
          x = ox + num();
          y = oy + num();
          sx = x;
          sy = y;
          point(x, y);
          break;
        }
        case 'L':
          x = ox + num();
          y = oy + num();
          point(x, y);
          break;
        case 'H':
          x = ox + num();
          point(x, y);
          break;
        case 'V':
          y = oy + num();
          point(x, y);
          break;
        case 'C': {
          const x1 = ox + num();
          const y1 = oy + num();
          const x2 = ox + num();
          const y2 = oy + num();
          cubic(x1, y1, x2, y2, ox + num(), oy + num());
          break;
        }
        case 'S': {
          const smooth = /[CcSs]/.test(last);
          const x1 = smooth ? 2 * x - cx : x;
          const y1 = smooth ? 2 * y - cy : y;
          const x2 = ox + num();
          const y2 = oy + num();
          cubic(x1, y1, x2, y2, ox + num(), oy + num());
          break;
        }
        case 'Q':
        case 'T': {
          const smooth = cmd.toUpperCase() === 'T';
          const qx = smooth
            ? /[QqTt]/.test(last)
              ? 2 * x - cx
              : x
            : ox + num();
          const qy = smooth
            ? /[QqTt]/.test(last)
              ? 2 * y - cy
              : y
            : oy + num();
          const ex = ox + num();
          const ey = oy + num();
          cubic(
            x + (2 / 3) * (qx - x),
            y + (2 / 3) * (qy - y),
            ex + (2 / 3) * (qx - ex),
            ey + (2 / 3) * (qy - ey),
            ex,
            ey,
          );
          cx = qx;
          cy = qy;
          break;
        }
        case 'A': {
          const rx = Math.abs(num());
          const ry = Math.abs(num());
          const rotation = (num() * Math.PI) / 180;
          const large = flags() !== 0;
          const sweep = flags() !== 0;
          const ex = ox + num();
          const ey = oy + num();
          arc(x, y, rx, ry, rotation, large, sweep, ex, ey, point, scale);
          x = ex;
          y = ey;
          break;
        }
        case 'Z':
          x = sx;
          y = sy;
          end();
          poly = [];
          break;
      }
      last = cmd;
    }
  } catch {
    return null;
  }
  end();
  return out.length ? out : null;
}

/** An elliptical arc (SVG 2, B.2.4) from where the path is to (ex, ey), as
 *  chords, after the point it starts at. */
function arc(
  x: number,
  y: number,
  rx: number,
  ry: number,
  phi: number,
  large: boolean,
  sweep: boolean,
  ex: number,
  ey: number,
  point: (x: number, y: number) => void,
  scale: number,
): void {
  if (!rx || !ry || (x === ex && y === ey)) {
    point(ex, ey);
    return;
  }
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x - ex) / 2;
  const dy = (y - ey) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  // radii too small to reach are grown until they do
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (x + ex) / 2;
  const cy = sin * cx1 + cos * cy1 + (y + ey) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) =>
    Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const start = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let turn = angle(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry,
  );
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  const n = chords(Math.max(rx, ry) * scale, turn);
  for (let i = 1; i <= n; i += 1) {
    const a = start + (turn * i) / n;
    const px = rx * Math.cos(a);
    const py = ry * Math.sin(a);
    point(cos * px - sin * py + cx, sin * px + cos * py + cy);
  }
}

/**
 * A band `width` wide along each of `polys`' edges, closed, and mitred at
 * its corners as SVG's default stroke is — out to a miter four times half
 * the width, and bevelled past it (`stroke-miterlimit: 4`), which is what
 * a `border-shape`'s stroke and its shadow's spread are drawn as in
 * Chrome: as polygons that all wind one way, so that filled together
 * under the non-zero rule they are one shape — a context here fills, and
 * strokes nothing.
 */
export function strokeBands(
  polys: readonly (readonly number[])[],
  width: number,
  /** How far a miter reaches, in halves of the width, before it is a
   *  bevel. */
  limit = 4,
): number[][] {
  const half = width / 2;
  const out: number[][] = [];
  for (const p of polys) {
    const n = p.length / 2;
    // each edge's unit normal, none for an edge of no length
    const normals: ([number, number] | null)[] = [];
    for (let i = 0; i < n; i += 1) {
      const ax = p[2 * i];
      const ay = p[2 * i + 1];
      const bx = p[2 * ((i + 1) % n)];
      const by = p[2 * ((i + 1) % n) + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (!(len > 0)) {
        normals.push(null);
        continue;
      }
      const nx = -(by - ay) / len;
      const ny = (bx - ax) / len;
      normals.push([nx, ny]);
      out.push(
        clockwise([
          ax + nx * half,
          ay + ny * half,
          bx + nx * half,
          by + ny * half,
          bx - nx * half,
          by - ny * half,
          ax - nx * half,
          ay - ny * half,
        ]),
      );
    }
    // the join at each corner, between the edge into it and the one out
    for (let i = 0; i < n; i += 1) {
      let a = (i + n - 1) % n;
      while (!normals[a] && a !== i) a = (a + n - 1) % n;
      let b = i;
      while (!normals[b] && (b + 1) % n !== i) b = (b + 1) % n;
      const na = normals[a];
      const nb = normals[b];
      if (!na || !nb || a === b) continue;
      const vx = p[2 * i];
      const vy = p[2 * i + 1];
      const dot = na[0] * nb[0] + na[1] * nb[1];
      if (dot > 1 - 1e-9) continue;
      for (const side of [1, -1]) {
        const ax = vx + side * na[0] * half;
        const ay = vy + side * na[1] * half;
        const bx = vx + side * nb[0] * half;
        const by = vy + side * nb[1] * half;
        // the miter's tip, half / cos of half the turn from the corner
        const reach =
          1 + dot > 1e-9 ? half / Math.sqrt((1 + dot) / 2) : Infinity;
        if (reach <= limit * half) {
          const mx = na[0] + nb[0];
          const my = na[1] + nb[1];
          const ml = Math.hypot(mx, my);
          out.push(
            clockwise([
              vx,
              vy,
              ax,
              ay,
              vx + (side * mx * reach) / ml,
              vy + (side * my * reach) / ml,
              bx,
              by,
            ]),
          );
        } else out.push(clockwise([vx, vy, ax, ay, bx, by]));
      }
    }
  }
  return out;
}

/** A polygon wound the way a polygon with a positive area in a y-down
 *  space is: reversed where it is not. */
function clockwise(points: number[]): number[] {
  let area = 0;
  for (let i = 0; i < points.length; i += 2) {
    const j = (i + 2) % points.length;
    area += points[i] * points[j + 1] - points[j] * points[i + 1];
  }
  if (area >= 0) return points;
  const out: number[] = [];
  for (let i = points.length - 2; i >= 0; i -= 2)
    out.push(points[i], points[i + 1]);
  return out;
}
