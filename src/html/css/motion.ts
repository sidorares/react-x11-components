// A motion path (CSS Motion Path 1): `offset-path`, `offset-distance`,
// `offset-position`, `offset-anchor` and `offset-rotate`, read down to the
// offset transform a box is placed by — a translation that puts its anchor
// point on the path, and a turn by the path's direction there (section 4,
// "Calculating the offset transform").
//
// The transform is one of a box's transforms, after `translate`, `rotate`
// and `scale` and before the `transform` list, about the same origin (CSS
// Transforms 2, 6), so it is carried as a matrix of the plane in the
// coordinates centred on the box's `transform-origin` (`offsetMatrix`), the
// form `matrixOf` multiplies the rest in. What it is turns on where the box
// is in its containing block, which only layout knows, so layout works it
// out for each box as it moves the box by its transforms
// (`applyRelativeOffsets`) and keeps it by the box (`setOffsetMatrix`).
//
// Every path here is in the box's own coordinates, its border box's corner
// at the origin, in device pixels: a `path()` is laid down from there, as
// all three engines lay it down, and the reference box of everything else
// (`<coord-box>`, the containing block's border box by default) is moved
// into them. Each path is lines and cubic curves, an arc cut into quarters
// at most (`Segment`), which is what a distance along it and its direction
// there are read from.

import type { Len } from './values.js';
import { resolve } from './values.js';
import { cornerCurve, oppositeScale } from './corner-shape.js';
import type { CornerShapes } from './style.js';
import type { BasicShape } from './basic-shape.js';
import { polygonAt, shapeEllipse, shapeRoundedRect } from './basic-shape.js';
import { shapePathData } from './shape-function.js';
import type { Matrix } from './transform.js';
import type { AnyNode, Document, Element } from 'domhandler';

/** Which of a box's boxes a path is laid down in (`<coord-box>`), the CSS
 *  boxes `fill-box`, `stroke-box` and `view-box` stand for in CSS. */
export type CoordBox =
  'content-box' | 'padding-box' | 'border-box' | 'margin-box';

/** A ray's length, from where it starts to where 100% of it is. */
export type RaySize =
  | 'closest-side'
  | 'closest-corner'
  | 'farthest-side'
  | 'farthest-corner'
  | 'sides';

export type MotionPath =
  | {
      kind: 'ray';
      /** A bearing in degrees, 0 up and clockwise. */
      angle: number;
      size: RaySize;
      contain: boolean;
      at: readonly [Len, Len] | null;
    }
  /** `path()`, in device pixels from the box's corner. */
  | { kind: 'path'; segments: Subpath[] }
  /** A basic shape laid down in the reference box; `at` says whether it
   *  named its centre, which an offset starting position stands in for
   *  where it did not. */
  | { kind: 'shape'; shape: BasicShape; at: boolean }
  /** `<coord-box>` alone: the reference box with the containing block's
   *  corners. */
  | { kind: 'box' }
  /** `url()`, to an SVG shape element, laid down in the reference box;
   *  where nothing reads it, `path("m 0 0")`. */
  | { kind: 'url'; id: string };

/** What the offset properties of a box come to, its lengths device pixels
 *  or percentages; null where `offset-path` is `none`. */
export interface Motion {
  path: MotionPath;
  box: CoordBox;
  distance: Len;
  /** `offset-position`: none (`normal`), the box's own corner (`auto`), or
   *  a place in its reference box. */
  position: 'normal' | 'auto' | readonly [Len, Len];
  anchor: 'auto' | readonly [Len, Len];
  /** The turn, in degrees, added to the path's direction where `auto` (and
   *  180 more for `reverse`) or taken on its own. */
  rotate: { auto: boolean; angle: number };
}

/** A piece of a path: a line from (x0, y0) to (x1, y1), or a cubic curve
 *  through four points. */
export type Segment =
  | { line: true; p: readonly [number, number, number, number] }
  | { line: false; p: readonly number[] };

/** A subpath: its pieces, where it starts, and whether it closes. */
export interface Subpath {
  start: [number, number];
  segments: Segment[];
  closed: boolean;
}

// ---------------------------------------------------------------------------
// Path data

/**
 * SVG path data as subpaths of lines and cubic curves, its numbers scaled
 * by `scale` and moved by (dx, dy); null for data that is none. A path is a
 * closed loop only where its last command closes it (5.3, "Calculating the
 * computed distance along a path"), which is the last subpath's `closed`.
 */
export function pathSubpaths(
  d: string,
  scale: number,
  dx = 0,
  dy = 0,
): Subpath[] | null {
  const tokens = d.match(
    /[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g,
  );
  if (!tokens || !/^[Mm]$/.test(tokens[0])) return null;
  const out: Subpath[] = [];
  let sub: Subpath | null = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cx = 0;
  let cy = 0;
  let last = '';
  let i = 0;
  const X = (v: number) => v * scale + dx;
  const Y = (v: number) => v * scale + dy;
  const num = (): number => {
    const t = tokens[i];
    if (t === undefined || /[A-Za-z]/.test(t)) throw new Error('number');
    i += 1;
    return Number(t);
  };
  const open = () => {
    if (!sub) {
      sub = { start: [X(x), Y(y)], segments: [], closed: false };
      out.push(sub);
    }
    return sub;
  };
  const line = (ex: number, ey: number) => {
    open().segments.push({ line: true, p: [X(x), Y(y), X(ex), Y(ey)] });
    x = ex;
    y = ey;
  };
  const cubic = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    ex: number,
    ey: number,
  ) => {
    open().segments.push({
      line: false,
      p: [X(x), Y(y), X(x1), Y(y1), X(x2), Y(y2), X(ex), Y(ey)],
    });
    [cx, cy, x, y] = [x2, y2, ex, ey];
  };
  try {
    let cmd = '';
    while (i < tokens.length) {
      const t = tokens[i];
      if (/[A-Za-z]/.test(t)) {
        cmd = t;
        i += 1;
      } else if (!cmd || cmd === 'Z' || cmd === 'z') return null;
      else if (cmd === 'M') cmd = 'L';
      else if (cmd === 'm') cmd = 'l';
      const rel = cmd === cmd.toLowerCase();
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      switch (cmd.toUpperCase()) {
        case 'M':
          x = ox + num();
          y = oy + num();
          sx = x;
          sy = y;
          sub = null;
          open();
          break;
        case 'L': {
          const ex = ox + num();
          line(ex, oy + num());
          break;
        }
        case 'H':
          line(ox + num(), y);
          break;
        case 'V':
          line(x, oy + num());
          break;
        case 'C': {
          const x1 = ox + num();
          const y1 = oy + num();
          const x2 = ox + num();
          const y2 = oy + num();
          const ex = ox + num();
          cubic(x1, y1, x2, y2, ex, oy + num());
          break;
        }
        case 'S': {
          const smooth = /[CcSs]/.test(last);
          const x1 = smooth ? 2 * x - cx : x;
          const y1 = smooth ? 2 * y - cy : y;
          const x2 = ox + num();
          const y2 = oy + num();
          const ex = ox + num();
          cubic(x1, y1, x2, y2, ex, oy + num());
          break;
        }
        case 'Q':
        case 'T': {
          const smooth = cmd.toUpperCase() === 'T';
          const reflect = /[QqTt]/.test(last);
          const qx = smooth ? (reflect ? 2 * x - cx : x) : ox + num();
          const qy = smooth ? (reflect ? 2 * y - cy : y) : oy + num();
          const ex = ox + num();
          const ey = oy + num();
          const [x0, y0] = [x, y];
          cubic(
            x0 + (2 / 3) * (qx - x0),
            y0 + (2 / 3) * (qy - y0),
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
          const phi = (num() * Math.PI) / 180;
          const large = num() !== 0;
          const sweep = num() !== 0;
          const ex = ox + num();
          const ey = oy + num();
          const pieces = arcCubics(x, y, rx, ry, phi, large, sweep, ex, ey);
          if (!pieces) line(ex, ey);
          else
            for (const c of pieces) cubic(c[2], c[3], c[4], c[5], c[6], c[7]);
          x = ex;
          y = ey;
          break;
        }
        case 'Z':
          if (x !== sx || y !== sy) line(sx, sy);
          open().closed = true;
          x = sx;
          y = sy;
          sub = null;
          break;
      }
      last = cmd;
    }
  } catch {
    return null;
  }
  return out.length ? out : null;
}

/** An elliptical arc (SVG 2, B.2.4) from (x, y) to (ex, ey) as cubic
 *  curves of a quarter turn at most, each as eight numbers; null where it
 *  is a line. */
function arcCubics(
  x: number,
  y: number,
  rx: number,
  ry: number,
  phi: number,
  large: boolean,
  sweep: boolean,
  ex: number,
  ey: number,
): number[][] | null {
  if (!rx || !ry || (x === ex && y === ey)) return null;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x - ex) / 2;
  const dy = (y - ey) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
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
  return ellipseCubics(cx, cy, rx, ry, phi, start, turn);
}

/** Cubic curves along an ellipse turned by `phi`, from the angle `start`
 *  through `turn`, a quarter turn at most each. */
function ellipseCubics(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  phi: number,
  start: number,
  turn: number,
): number[][] {
  const n = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const at = (a: number, ox: number, oy: number): [number, number] => {
    const px = rx * Math.cos(a) + ox;
    const py = ry * Math.sin(a) + oy;
    return [cos * px - sin * py + cx, sin * px + cos * py + cy];
  };
  const out: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const a0 = start + step * i;
    const a1 = a0 + step;
    const p0 = at(a0, 0, 0);
    const p3 = at(a1, 0, 0);
    // the control points along the tangents at each end
    const t0x = -rx * Math.sin(a0) * k;
    const t0y = ry * Math.cos(a0) * k;
    const t1x = -rx * Math.sin(a1) * k;
    const t1y = ry * Math.cos(a1) * k;
    const p1: [number, number] = [
      p0[0] + cos * t0x - sin * t0y,
      p0[1] + sin * t0x + cos * t0y,
    ];
    const p2: [number, number] = [
      p3[0] - (cos * t1x - sin * t1y),
      p3[1] - (sin * t1x + cos * t1y),
    ];
    out.push([...p0, ...p1, ...p2, ...p3]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Basic shapes as paths (section 6, "Equivalent paths")

/** A rectangle in the box's coordinates. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A basic shape's equivalent path, laid down in `ref`. `scale` is what a
 *  `path()` in it is scaled by. */
export function shapeSubpaths(
  shape: BasicShape,
  ref: Rect,
  scale: number,
): Subpath[] | null {
  const { x, y, w, h } = ref;
  switch (shape.kind) {
    case 'circle':
    case 'ellipse': {
      // from its rightmost point, clockwise
      const [cx, cy, rx, ry] = shapeEllipse(shape, w, h)!;
      const pieces = ellipseCubics(x + cx, y + cy, rx, ry, 0, 0, 2 * Math.PI);
      return [closedOf(pieces)];
    }
    case 'polygon': {
      const pts = polygonAt(shape.points, shape.round, w, h, 0.001).map(
        (v, i) => v + (i % 2 ? y : x),
      );
      if (pts.length < 2) return null;
      const sub: Subpath = {
        start: [pts[0], pts[1]],
        segments: [],
        closed: true,
      };
      for (let i = 2; i <= pts.length; i += 2) {
        const j = i % pts.length;
        sub.segments.push({
          line: true,
          p: [pts[i - 2], pts[i - 1], pts[j], pts[j + 1]],
        });
      }
      return [sub];
    }
    case 'path':
      return shape.d ? pathSubpaths(shape.d, scale, x, y) : null;
    case 'shape':
      return pathSubpaths(shapePathData(shape.shape, w, h), 1, x, y);
    default: {
      const r = shapeRoundedRect(shape, w, h)!;
      return [
        roundedSubpath({ x: x + r.x, y: y + r.y, w: r.w, h: r.h }, r.rx, r.ry),
      ];
    }
  }
}

function closedOf(pieces: number[][]): Subpath {
  return {
    start: [pieces[0][0], pieces[0][1]],
    segments: pieces.map((p) => ({ line: false as const, p })),
    closed: true,
  };
}

/** A rectangle's outline with its corners' radii, from the left end of its
 *  top edge past the top left corner, clockwise. */
export function roundedSubpath(
  r: Rect,
  rx: readonly number[] | null,
  ry: readonly number[] | null,
  shape?: CornerShapes,
): Subpath {
  const { x, y, w, h } = r;
  // a square corner has no curve, and starts where the sides meet
  const curved = (radii: readonly number[] | null) =>
    [0, 1, 2, 3].map((i) =>
      shape && shape[i] === Infinity ? 0 : (radii?.[i] ?? 0),
    );
  const ax = curved(rx);
  const ay = curved(ry);
  const segments: Segment[] = [];
  let at: [number, number] = [x + ax[0], y];
  const start: [number, number] = [...at];
  const to = (ex: number, ey: number) => {
    segments.push({ line: true, p: [at[0], at[1], ex, ey] });
    at = [ex, ey];
  };
  const corner = (cx: number, cy: number, i: number, from: number) => {
    if (!(ax[i] > 0 && ay[i] > 0)) return;
    if (shape && shape[i] !== 1) {
      // from the side it is reached along, a top or a bottom one into the
      // right top corner and the left bottom one
      const ox = i === 0 || i === 3 ? x : x + w;
      const oy = i < 2 ? y : y + h;
      for (const [u, v] of cornerCurve(shape[i])) {
        const [across, down] = i % 2 ? [u, v] : [v, u];
        to(
          ox + Math.sign(cx - ox) * across * ax[i],
          oy + Math.sign(cy - oy) * down * ay[i],
        );
      }
      return;
    }
    for (const p of ellipseCubics(cx, cy, ax[i], ay[i], 0, from, Math.PI / 2)) {
      segments.push({ line: false, p });
      at = [p[6], p[7]];
    }
  };
  to(x + w - ax[1], y);
  corner(x + w - ax[1], y + ay[1], 1, -Math.PI / 2);
  to(x + w, y + h - ay[2]);
  corner(x + w - ax[2], y + h - ay[2], 2, 0);
  to(x + ax[3], y + h);
  corner(x + ax[3], y + h - ay[3], 3, Math.PI / 2);
  to(x, y + ay[0]);
  corner(x + ax[0], y + ay[0], 0, Math.PI);
  // a side of no length is no piece of the path
  return {
    start,
    segments: segments.filter(
      (s) => !s.line || s.p[0] !== s.p[2] || s.p[1] !== s.p[3],
    ),
    closed: true,
  };
}

// ---------------------------------------------------------------------------
// Distance and direction

/** How many straight steps a cubic curve's length is measured in. */
const STEPS = 64;

interface Measured {
  segment: Segment;
  /** The length at each of the curve's steps, from its start; for a line,
   *  its end alone. */
  lengths: number[];
  length: number;
}

const MEASURED = new WeakMap<Segment, Measured>();

function cubicPoint(p: readonly number[], t: number): [number, number] {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [
    a * p[0] + b * p[2] + c * p[4] + d * p[6],
    a * p[1] + b * p[3] + c * p[5] + d * p[7],
  ];
}

/** A cubic's direction at `t`: its derivative, or toward the next control
 *  point that is not where it is where that is none. */
function cubicDirection(p: readonly number[], t: number): [number, number] {
  const u = 1 - t;
  let dx =
    3 * u * u * (p[2] - p[0]) +
    6 * u * t * (p[4] - p[2]) +
    3 * t * t * (p[6] - p[4]);
  let dy =
    3 * u * u * (p[3] - p[1]) +
    6 * u * t * (p[5] - p[3]) +
    3 * t * t * (p[7] - p[5]);
  if (Math.hypot(dx, dy) < 1e-9) {
    // a control point on its end: the way to the next one that is not
    const pts = t < 0.5 ? [0, 2, 4, 6] : [6, 4, 2, 0];
    const [o, ...rest] = pts;
    for (const q of rest) {
      const ex = p[q] - p[o];
      const ey = p[q + 1] - p[o + 1];
      if (Math.hypot(ex, ey) > 1e-9) {
        return t < 0.5 ? [ex, ey] : [-ex, -ey];
      }
    }
  }
  return [dx, dy];
}

function measure(segment: Segment): Measured {
  let m = MEASURED.get(segment);
  if (m) return m;
  const p = segment.p;
  if (segment.line) {
    const length = Math.hypot(p[2] - p[0], p[3] - p[1]);
    m = { segment, lengths: [length], length };
  } else {
    const lengths: number[] = [0];
    let [px, py] = [p[0], p[1]];
    let total = 0;
    for (let i = 1; i <= STEPS; i += 1) {
      const [qx, qy] = cubicPoint(p, i / STEPS);
      total += Math.hypot(qx - px, qy - py);
      lengths.push(total);
      [px, py] = [qx, qy];
    }
    m = { segment, lengths, length: total };
  }
  MEASURED.set(segment, m);
  return m;
}

/** The length of every subpath of a path, the moves between them none of
 *  it. */
export function pathLength(path: readonly Subpath[]): number {
  let total = 0;
  for (const sub of path) {
    for (const s of sub.segments) total += measure(s).length;
  }
  return total;
}

/** Where a path is `distance` along it, and its direction there in
 *  degrees from the positive x axis (SVG 2, 9.5.1, "the direction of a
 *  path"): at its start where it has no length. */
export function pointAlong(
  path: readonly Subpath[],
  distance: number,
): { x: number; y: number; angle: number } {
  let left = distance;
  let lastAt: { x: number; y: number; angle: number } | null = null;
  let lastAngle = 0;
  for (const sub of path) {
    for (const s of sub.segments) {
      const m = measure(s);
      const p = s.p;
      if (left <= m.length && m.length > 0) {
        if (s.line) {
          const t = left / m.length;
          return {
            x: p[0] + (p[2] - p[0]) * t,
            y: p[1] + (p[3] - p[1]) * t,
            angle: degrees(p[2] - p[0], p[3] - p[1]),
          };
        }
        // the step the distance falls in, and how far into it
        const ls = m.lengths;
        let i = 1;
        while (i < ls.length - 1 && ls[i] < left) i += 1;
        const span = ls[i] - ls[i - 1];
        const t = (i - 1 + (span > 0 ? (left - ls[i - 1]) / span : 0)) / STEPS;
        const [x, y] = cubicPoint(p, t);
        const [dx, dy] = cubicDirection(p, t);
        return { x, y, angle: degrees(dx, dy) };
      }
      left -= m.length;
      if (s.line) {
        lastAt = {
          x: p[2],
          y: p[3],
          angle: m.length > 0 ? degrees(p[2] - p[0], p[3] - p[1]) : lastAngle,
        };
      } else {
        const [dx, dy] = cubicDirection(p, 1);
        lastAt = { x: p[6], y: p[7], angle: degrees(dx, dy) };
      }
      lastAngle = lastAt.angle;
    }
    if (!sub.segments.length && !lastAt) {
      lastAt = { x: sub.start[0], y: sub.start[1], angle: 0 };
    }
  }
  if (lastAt) return lastAt;
  const first = path[0]?.start ?? [0, 0];
  return { x: first[0], y: first[1], angle: 0 };
}

function degrees(dx: number, dy: number): number {
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

// ---------------------------------------------------------------------------
// The transform

/** What layout knows of a box for its motion path: its size and its
 *  `transform-origin`, from its corner, and its reference box and the
 *  containing block's corners there, in its own coordinates. */
export interface MotionFrame {
  width: number;
  height: number;
  origin: readonly [number, number];
  ref: Rect;
  /** The containing block's corners' radii across and down, top left
   *  first, as `border-radius` has them: resolved against the reference
   *  box for `<coord-box>` alone. */
  radii: readonly [Len, Len, Len, Len];
  radiiY: readonly [Len, Len, Len, Len] | null;
  /** And their shapes (`corner-shape`), where they are not all round. */
  shape?: CornerShapes;
  /** The path of a `url()`, in the reference box; null for none. */
  url?: (id: string) => Subpath[] | null;
  /** Device pixels per CSS pixel, for a path's own numbers. */
  scale: number;
}

/**
 * The offset transform of a box (section 4), as a matrix of the plane in
 * the coordinates centred on its `transform-origin`: a point `y` from the
 * origin goes to `R y + (P − O − R (A − O))`, which puts the anchor point
 * `A` on the path's point `P` and turns about it by `R`, `O` being the
 * origin, all from the box's corner.
 */
export function offsetMatrix(motion: Motion, frame: MotionFrame): Matrix {
  const { width, height, ref } = frame;
  const [ox, oy] = frame.origin;
  const anchor: [number, number] =
    motion.anchor === 'auto'
      ? [ox, oy]
      : [resolve(motion.anchor[0], width), resolve(motion.anchor[1], height)];
  // the offset starting position, in the box's coordinates
  const start: [number, number] | null =
    motion.position === 'normal'
      ? null
      : motion.position === 'auto'
        ? [0, 0]
        : [
            ref.x + resolve(motion.position[0], ref.w),
            ref.y + resolve(motion.position[1], ref.h),
          ];
  let point: { x: number; y: number; angle: number };
  const path = motion.path;
  if (path.kind === 'ray') {
    const from: [number, number] = path.at
      ? [ref.x + resolve(path.at[0], ref.w), ref.y + resolve(path.at[1], ref.h)]
      : (start ?? [ref.x + ref.w / 2, ref.y + ref.h / 2]);
    const rad = (path.angle * Math.PI) / 180;
    const ux = Math.sin(rad);
    const uy = -Math.cos(rad);
    let length = rayLength(path.size, from, ux, uy, ref);
    // `contain` takes half the box's larger side off, and leaves no less
    // than none (WPT's offset-path-ray-contain-005)
    if (path.contain)
      length = Math.max(0, length - Math.max(width, height) / 2);
    const d = resolve(motion.distance, length);
    point = {
      x: from[0] + ux * d,
      y: from[1] + uy * d,
      angle: path.angle - 90,
    };
  } else {
    let subpaths: Subpath[] | null;
    if (path.kind === 'path') subpaths = path.segments;
    else if (path.kind === 'url') subpaths = frame.url?.(path.id) ?? null;
    else if (path.kind === 'box') {
      const rx = frame.radii.map((r) => Math.max(0, resolve(r, ref.w)));
      const ry = (frame.radiiY ?? frame.radii).map((r) =>
        Math.max(0, resolve(r, ref.h)),
      );
      const [x, y] = fitRadii(ref, rx, ry);
      const { shape } = frame;
      const f = shape ? oppositeScale({ x, y }, shape, ref.w, ref.h) : 1;
      const scaled = (r: number[]) => (f < 1 ? r.map((v) => v * f) : r);
      subpaths = [roundedSubpath(ref, scaled(x), scaled(y), shape)];
    } else {
      let shape = path.shape;
      if (
        !path.at &&
        start &&
        (shape.kind === 'circle' || shape.kind === 'ellipse')
      ) {
        shape = { ...shape, at: [start[0] - ref.x, start[1] - ref.y] };
      }
      subpaths = shapeSubpaths(shape, ref, frame.scale);
    }
    if (!subpaths) subpaths = [{ start: [0, 0], segments: [], closed: false }];
    const total = pathLength(subpaths);
    const closed = subpaths[subpaths.length - 1].closed;
    let d = resolve(motion.distance, total);
    if (closed) d = total > 0 ? ((d % total) + total) % total : 0;
    else d = Math.min(Math.max(d, 0), total);
    point = pointAlong(subpaths, d);
  }
  const turn = (motion.rotate.auto ? point.angle : 0) + motion.rotate.angle;
  const rad = (turn * Math.PI) / 180;
  const c = round(Math.cos(rad));
  const s = round(Math.sin(rad));
  const ax = anchor[0] - ox;
  const ay = anchor[1] - oy;
  return [
    c,
    s,
    -s,
    c,
    near(point.x) - ox - (c * ax - s * ay),
    near(point.y) - oy - (s * ax + c * ay),
  ];
}

/** A place on a path a hair from a whole pixel as that pixel: a circle's
 *  quarters land 90.00000000000004 along, which a box should not be
 *  drawn a fraction of a pixel from. */
function near(v: number): number {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-9 ? r : v;
}

/** A cosine or a sine where a quarter turn makes it, near enough, a whole
 *  number: what puts a box turned by one on whole pixels. */
function round(v: number): number {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-12 ? r : v;
}

/** A rounded rectangle's radii reduced together where two on a side would
 *  overlap (CSS Backgrounds 3, 5.5). */
function fitRadii(r: Rect, rx: number[], ry: number[]): [number[], number[]] {
  let f = 1;
  const fit = (side: number, sum: number) => {
    if (sum > side) f = Math.min(f, side / sum);
  };
  fit(r.w, rx[0] + rx[1]);
  fit(r.h, ry[1] + ry[2]);
  fit(r.w, rx[2] + rx[3]);
  fit(r.h, ry[3] + ry[0]);
  return [rx.map((v) => v * f), ry.map((v) => v * f)];
}

/** A ray's length from `from` along (ux, uy), by its size keyword, to the
 *  reference box's sides or corners (2.1.1). */
function rayLength(
  size: RaySize,
  from: readonly [number, number],
  ux: number,
  uy: number,
  ref: Rect,
): number {
  const [x, y] = from;
  const left = x - ref.x;
  const right = ref.x + ref.w - x;
  const top = y - ref.y;
  const bottom = ref.y + ref.h - y;
  switch (size) {
    case 'closest-side':
      return Math.min(
        Math.abs(left),
        Math.abs(right),
        Math.abs(top),
        Math.abs(bottom),
      );
    case 'farthest-side':
      return Math.max(
        Math.abs(left),
        Math.abs(right),
        Math.abs(top),
        Math.abs(bottom),
      );
    case 'closest-corner':
    case 'farthest-corner': {
      const corners = [
        Math.hypot(left, top),
        Math.hypot(right, top),
        Math.hypot(left, bottom),
        Math.hypot(right, bottom),
      ];
      return size === 'closest-corner'
        ? Math.min(...corners)
        : Math.max(...corners);
    }
    case 'sides': {
      // where the ray leaves the box, none from a point outside it; from a
      // point on its edge, as far as it goes across the box (WPT's
      // offset-path-ray-019, where the text has none)
      if (!(left >= 0 && right >= 0 && top >= 0 && bottom >= 0)) return 0;
      let t = Infinity;
      if (ux > 1e-12) t = Math.min(t, right / ux);
      if (ux < -1e-12) t = Math.min(t, -left / ux);
      if (uy > 1e-12) t = Math.min(t, bottom / uy);
      if (uy < -1e-12) t = Math.min(t, -top / uy);
      return Number.isFinite(t) ? t : 0;
    }
  }
}

// ---------------------------------------------------------------------------
// What layout keeps

const OFFSETS = new WeakMap<object, Matrix>();

/** Keep a box's offset transform, which its transforms are read with from
 *  then on (`offsetMatrixOf`); null to drop it. */
export function setOffsetMatrix(box: object, m: Matrix | null): void {
  if (m) OFFSETS.set(box, m);
  else OFFSETS.delete(box);
}

/** A box's offset transform as layout last worked it out, or null. */
export function offsetMatrixOf(box: object): Matrix | null {
  return OFFSETS.get(box) ?? null;
}

// ---------------------------------------------------------------------------
// `url()`

/** One of an SVG shape element's lengths in user units, a percentage of
 *  the viewport's side (`base`) as SVG has it. */
function userLength(value: string | undefined, base: number): number {
  if (value === undefined) return 0;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|%)?\s*$/i.exec(
    value,
  );
  if (!m) return 0;
  const n = Number(m[1]);
  return m[2] === '%' ? (n / 100) * base : n;
}

/**
 * An SVG shape element's equivalent path (SVG 2, 10.1–10.7), in the
 * reference box `ref`, which is its viewport and its user coordinate
 * system, a user unit a CSS pixel (`scale` device pixels): null for an
 * element that is no shape (CSS Motion Path 1, 2.1, `<url>`).
 */
export function svgShapeSubpaths(
  el: { name: string; attribs: Record<string, string> },
  ref: Rect,
  scale: number,
): Subpath[] | null {
  const a = el.attribs;
  const tag = el.name.replace(/^svg:/i, '').toLowerCase();
  const across = (n: string) => userLength(a[n], ref.w / scale);
  const down = (n: string) => userLength(a[n], ref.h / scale);
  const X = (v: number) => ref.x + v * scale;
  const Y = (v: number) => ref.y + v * scale;
  const points = (): number[] =>
    (a.points ?? '')
      .match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)
      ?.map(Number) ?? [];
  const lines = (pts: number[], closed: boolean): Subpath[] | null => {
    if (pts.length < 2) return null;
    const sub: Subpath = {
      start: [X(pts[0]), Y(pts[1])],
      segments: [],
      closed,
    };
    const end = closed ? pts.length + 2 : pts.length;
    for (let i = 2; i + 1 < end; i += 2) {
      const j = i % pts.length;
      sub.segments.push({
        line: true,
        p: [X(pts[i - 2]), Y(pts[i - 1]), X(pts[j]), Y(pts[j + 1])],
      });
    }
    return [sub];
  };
  switch (tag) {
    case 'path':
      return pathSubpaths(a.d ?? '', scale, ref.x, ref.y);
    case 'line':
      return lines([across('x1'), down('y1'), across('x2'), down('y2')], false);
    case 'polyline':
      return lines(points(), false);
    case 'polygon':
      return lines(points(), true);
    case 'rect': {
      const x = across('x');
      const y = down('y');
      const w = across('width');
      const h = down('height');
      let rx = a.rx === undefined ? undefined : across('rx');
      let ry = a.ry === undefined ? undefined : down('ry');
      rx ??= ry ?? 0;
      ry ??= rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      const r = { x: X(x), y: Y(y), w: w * scale, h: h * scale };
      const radii =
        rx > 0 && ry > 0 ? [rx, rx, rx, rx].map((v) => v * scale) : null;
      const radiiY = radii && [ry, ry, ry, ry].map((v) => v * scale);
      return [roundedSubpath(r, radii, radiiY)];
    }
    case 'circle':
    case 'ellipse': {
      const cx = across('cx');
      const cy = down('cy');
      let rx: number;
      let ry: number;
      if (tag === 'circle') {
        rx = ry = userLength(
          a.r,
          Math.hypot(ref.w / scale, ref.h / scale) / Math.SQRT2,
        );
      } else {
        rx = across('rx');
        ry = down('ry');
      }
      if (!(rx > 0 && ry > 0)) return null;
      return [
        closedOf(
          ellipseCubics(
            X(cx),
            Y(cy),
            rx * scale,
            ry * scale,
            0,
            0,
            2 * Math.PI,
          ),
        ),
      ];
    }
    default:
      return null;
  }
}

/** The element of an id in the document `from` is in, for a `url()`. */
export function elementById(from: Element, id: string): Element | null {
  let root: Element | Document | null = from;
  while (root.parent) root = root.parent as Element;
  const stack: AnyNode[] = [...(root as Element).children];
  while (stack.length) {
    const node = stack.pop()!;
    if (
      node.type !== 'tag' &&
      node.type !== 'script' &&
      node.type !== 'style'
    ) {
      continue;
    }
    const el = node as Element;
    if (el.attribs.id === id) return el;
    for (let i = el.children.length - 1; i >= 0; i -= 1)
      stack.push(el.children[i]);
  }
  return null;
}

/** Whether an `offset-path` has named an element by a `url()`, whose
 *  geometry is then where a box or a shape goes, so that a change of it is
 *  a change of theirs (`changesMotionPath`). */
let namesPath = false;
export function notePathUrl(): void {
  namesPath = true;
}

const PATH_TAGS =
  /^(?:svg:)?(?:path|line|polyline|polygon|rect|circle|ellipse)$/i;

/** Whether a change is of a shape a motion path may name: of its geometry,
 *  or of the id it is named by. */
export function changesMotionPath(
  changes: readonly { type: string; target: unknown }[],
): boolean {
  return (
    namesPath &&
    changes.some(
      (c) =>
        c.type === 'attributes' &&
        PATH_TAGS.test((c.target as Element).name ?? ''),
    )
  );
}
