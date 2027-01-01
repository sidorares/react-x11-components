// A 2d canvas's paths, filled and stroked into the bitmap the page's realm
// holds: `Path2D`, the context's own path, gradients, patterns, clips and
// the compositing operators, rasterized in JavaScript.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing, and `installDom` is handed it and calls it.
//
// Why here and not the host's context. The bitmap is the page's, so that
// `getImageData` reads back what was drawn at once, and a host context
// reads its pixels back a round trip later (`CanvasState` in `dom.ts`); a
// path drawn on the host's would be a picture the page could not read. So a
// path is flattened to polygons, and a polygon filled a pixel row at a time
// from its edges' crossings of five lines through the row, each span's ends
// covered by the part of a pixel they reach, which is the anti-aliasing. A
// stroke is the polygons its segments, joins and caps make, filled as one
// shape. Text is still drawn as nothing: it needs a font's outlines, which
// are the host's.

/** The page context's `DOMException`, by name: this runs there
 *  (`dom.ts`), and `src/` declares no runtime's globals. */
declare const DOMException: new (message: string, name: string) => Error;

/** A path's commands, in the coordinates they were added in. */
export interface PathData {
  readonly cmds: number[];
  moveTo(x: number, y: number, m: Matrix): void;
  lineTo(x: number, y: number, m: Matrix): void;
  quadTo(cx: number, cy: number, x: number, y: number, m: Matrix): void;
  cubicTo(
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x: number,
    y: number,
    m: Matrix,
  ): void;
  close(): void;
  rect(x: number, y: number, w: number, h: number, m: Matrix): void;
  roundRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radii: unknown,
    m: Matrix,
  ): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    ccw: boolean,
    m: Matrix,
  ): void;
  arcTo(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    r: number,
    m: Matrix,
  ): void;
  addPath(other: PathData, m: Matrix): void;
}

/** An affine matrix as canvas has it: a, b, c, d, e, f. */
export type Matrix = number[];

/** What a fill or a stroke is painted with. */
export interface Paint {
  /** Premultiplied RGBA, 0 to 1, at a pixel's centre in the canvas. */
  at(x: number, y: number, out: Float64Array): void;
  /** One colour wherever it is: `at` need be asked once. */
  solid: boolean;
}

/** A canvas's bitmap: straight RGBA bytes. */
export interface Bitmap {
  /** Straight RGBA bytes, or a `float16` canvas's floats in the units of a
   *  byte, which nothing rounds or clamps. */
  data: Uint8ClampedArray | Float32Array;
  width: number;
  height: number;
  /** Native canvas spike: where a draw is recorded instead of rasterized. */
  rec?: {
    fill(
      cmds: number[],
      m: number[],
      rule: string,
      sid: number | undefined,
    ): void;
    stroke(
      cmds: number[],
      m: number[],
      st: unknown[],
      sid: number | undefined,
    ): void;
  } | null;
}

/** How a fill or a stroke is drawn: its paint, the alpha over it, the
 *  operator it is composited with and the clip it is cut to. */
export interface Draw {
  paint: Paint;
  alpha: number;
  op: string;
  clip: Float32Array | null;
  /** The context's shadow, where one is drawn (HTML 4.12.5.1.18). */
  shadow?: Shadow | null;
  /** Native canvas spike: the paint as data, the transform and the clips. */
  sid?: number;
  matrix?: Matrix;
  nclip?: number[];
}

/** A shadow: its colour as straight RGBA bytes, its blur, and its offset in
 *  the bitmap's pixels, which no transform moves. */
export interface Shadow {
  rgba: number[];
  blur: number;
  x: number;
  y: number;
}

export interface StrokeStyle {
  width: number;
  cap: string;
  join: string;
  miterLimit: number;
  dash: number[];
  dashOffset: number;
  /** The transform the stroke is traced under, from the space the width
   *  and the dashes are in to the bitmap's; none for the bitmap's own. */
  pen?: Matrix | null;
}

export interface RasterInstall {
  classes: Record<string, unknown>;
  newPath(): PathData;
  /** A `Path2D`'s commands, or null for what is no `Path2D`. */
  pathOf(path: unknown): PathData | null;
  /** Fill a path, its commands mapped by `m`, into a bitmap: answers the
   *  rectangle of pixels it changed, or null. */
  fill(
    target: Bitmap,
    path: PathData,
    m: Matrix,
    rule: string,
    draw: Draw,
  ): number[] | null;
  stroke(
    target: Bitmap,
    path: PathData,
    m: Matrix,
    style: StrokeStyle,
    draw: Draw,
  ): number[] | null;
  /** A raster of coverage, a byte a pixel, painted through `m`: a string
   *  of text, which the host sets (`canvasRaster`). `ink` is the part of it
   *  anything covers. */
  mask(
    target: Bitmap,
    mask: Uint8Array,
    width: number,
    ink: number[],
    m: Matrix,
    draw: Draw,
  ): number[] | null;
  /** The coverage of a path over a whole bitmap, times the clip there was:
   *  what `clip()` leaves. */
  clipMask(
    width: number,
    height: number,
    path: PathData,
    m: Matrix,
    rule: string,
    was: Float32Array | null,
  ): Float32Array;
  contains(
    path: PathData,
    m: Matrix,
    x: number,
    y: number,
    rule: string,
  ): boolean;
  strokeContains(
    path: PathData,
    m: Matrix,
    style: StrokeStyle,
    x: number,
    y: number,
  ): boolean;
  /** An image's source rectangle drawn into a destination rectangle through
   *  `m` (HTML 4.12.5.1.14, `drawImage`): a shape like any other, so the
   *  operator, the clip and the shadow are a fill's. `src` and `dst` are
   *  `[x, y, w, h]`, each made positive; `smooth` reads it bilinearly,
   *  clamped to the image's edge, where it would take the nearest pixel. */
  image(
    target: Bitmap,
    source: Bitmap,
    src: number[],
    dst: number[],
    m: Matrix,
    smooth: boolean,
    draw: Omit<Draw, 'paint'>,
  ): number[] | null;
  /** A solid paint of straight RGBA bytes. */
  solid(rgba: number[]): Paint;
  /** A gradient's or a pattern's paint, under the matrix it is drawn
   *  through; null for what is neither. */
  /** A gradient's or a pattern's paint under a transform, in the colour
   *  space of the canvas it is for; `exact` for a `float16` one. */
  paintOf(
    style: unknown,
    m: Matrix,
    space?: string,
    exact?: boolean,
  ): Paint | null;
  /** Native canvas spike: a gradient as data, or null. */
  describe(style: unknown): unknown;
  makeLinear(x0: number, y0: number, x1: number, y1: number): unknown;
  makeRadial(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): unknown;
  makeConic(angle: number, x: number, y: number): unknown;
  makePattern(source: Bitmap, repetition: string): unknown;
}

export function installRaster(
  colourOf: (text: string) => number[] | null,
  /** A colour as sRGB in the units of a byte, neither rounded nor clipped,
   *  and such a colour, 0 to 1, made another space's in place: a gradient's
   *  on a canvas that is not of sRGB bytes. */
  exactColourOf: (text: string) => number[] | null,
  toSpace: (rgb: number[], space: string) => void,
  /** A gradient's stops mixed in a colour space by a hue method, at so many
   *  steps and the two past them (`placeOf`): straight, 0 to 1, in the
   *  space of a canvas, in its gamut unless `exact`, and alpha. */
  mixOf: (
    stops: [number, string][],
    space: string,
    hue: string,
    steps: number,
    into: string,
    exact: boolean,
  ) => number[] | null,
): RasterInstall {
  'use strict';
  type Any = any;

  const M = 0;
  const L = 1;
  const Q = 2;
  const C = 3;
  const Z = 4;
  const TAU = Math.PI * 2;
  const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

  const ap = (m: Matrix, x: number, y: number): [number, number] => [
    m[0] * x + m[2] * y + m[4],
    m[1] * x + m[3] * y + m[5],
  ];
  const invert = (m: Matrix): Matrix | null => {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!det || !Number.isFinite(det)) return null;
    return [
      m[3] / det,
      -m[1] / det,
      -m[2] / det,
      m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det,
      (m[1] * m[4] - m[0] * m[5]) / det,
    ];
  };
  const finite = (...v: number[]) => v.every(Number.isFinite);

  // --- paths ------------------------------------------------------------------

  class Path implements PathData {
    cmds: number[] = [];
    /** The current point and the subpath's start, as added, and whether
     *  there is a current point. */
    cx = 0;
    cy = 0;
    sx = 0;
    sy = 0;
    has = false;
    moveTo(x: number, y: number, m: Matrix): void {
      if (!finite(x, y)) return;
      [x, y] = ap(m, x, y);
      this.cmds.push(M, x, y);
      this.cx = this.sx = x;
      this.cy = this.sy = y;
      this.has = true;
    }
    lineTo(x: number, y: number, m: Matrix): void {
      if (!finite(x, y)) return;
      if (!this.has) return this.moveTo(x, y, m);
      [x, y] = ap(m, x, y);
      this.cmds.push(L, x, y);
      this.cx = x;
      this.cy = y;
    }
    quadTo(cx: number, cy: number, x: number, y: number, m: Matrix): void {
      if (!finite(cx, cy, x, y)) return;
      if (!this.has) this.moveTo(cx, cy, m);
      const [a, b] = ap(m, cx, cy);
      [x, y] = ap(m, x, y);
      this.cmds.push(Q, a, b, x, y);
      this.cx = x;
      this.cy = y;
    }
    cubicTo(
      c1x: number,
      c1y: number,
      c2x: number,
      c2y: number,
      x: number,
      y: number,
      m: Matrix,
    ): void {
      if (!finite(c1x, c1y, c2x, c2y, x, y)) return;
      if (!this.has) this.moveTo(c1x, c1y, m);
      const [a, b] = ap(m, c1x, c1y);
      const [c, d] = ap(m, c2x, c2y);
      [x, y] = ap(m, x, y);
      this.cmds.push(C, a, b, c, d, x, y);
      this.cx = x;
      this.cy = y;
    }
    close(): void {
      if (!this.has) return;
      this.cmds.push(Z);
      this.cx = this.sx;
      this.cy = this.sy;
    }
    rect(x: number, y: number, w: number, h: number, m: Matrix): void {
      if (!finite(x, y, w, h)) return;
      this.moveTo(x, y, m);
      this.lineTo(x + w, y, m);
      this.lineTo(x + w, y + h, m);
      this.lineTo(x, y + h, m);
      this.close();
      this.moveTo(x, y, m);
    }
    roundRect(
      x: number,
      y: number,
      w: number,
      h: number,
      radii: unknown,
      m: Matrix,
    ): void {
      if (!finite(x, y, w, h)) return;
      // `(unrestricted double or DOMPointInit or sequence<…>)`: an iterable
      // object is a list, any other object one point, the rest a number
      // (Web IDL 3.2.24); a BigInt is no `double`, and `+` says so
      const num = (v: unknown): number => +(v as number);
      const point = (v: Any): [number, number] => {
        // a dictionary's members in their order: w, x, y, z
        num(v.w ?? 0);
        const px = num(v.x ?? 0);
        const py = num(v.y ?? 0);
        num(v.z ?? 0);
        return [px, py];
      };
      const item = (v: Any): [number, number] =>
        v !== null && (typeof v === 'object' || typeof v === 'function')
          ? point(v)
          : [num(v), num(v)];
      const list: [number, number][] =
        radii === undefined
          ? [[0, 0]]
          : radii !== null &&
              typeof radii === 'object' &&
              typeof (radii as Any)[Symbol.iterator] === 'function'
            ? Array.from(radii as Iterable<Any>, item)
            : [item(radii)];
      if (list.length < 1 || list.length > 4) {
        throw new RangeError(
          `Failed to execute 'roundRect': ${list.length} radii provided. Between one and four radii are necessary.`,
        );
      }
      // a radius of no finite size draws nothing, and a negative one throws
      for (const [rx, ry] of list) {
        if (!finite(rx, ry)) return;
        if (rx < 0 || ry < 0) {
          throw new RangeError(
            "Failed to execute 'roundRect': The radius provided is negative.",
          );
        }
      }
      const r = list;
      let [tl, tr, br, bl] =
        r.length === 1
          ? [r[0], r[0], r[0], r[0]]
          : r.length === 2
            ? [r[0], r[1], r[0], r[1]]
            : r.length === 3
              ? [r[0], r[1], r[2], r[1]]
              : r;
      // a box drawn from another corner is the same box, its corners named
      // from where it starts, and wound the other way where one side runs
      // back (HTML 4.12.5.1.8)
      const x0 = x;
      const y0 = y;
      const reversed = w < 0 !== h < 0;
      if (w < 0) {
        x += w;
        w = -w;
        [tl, tr] = [tr, tl];
        [bl, br] = [br, bl];
      }
      if (h < 0) {
        y += h;
        h = -h;
        [tl, bl] = [bl, tl];
        [tr, br] = [br, tr];
      }
      // radii too large for the box are scaled down together; a side whose
      // two radii are none limits nothing
      const room = (side: number, a: number, b: number) =>
        a + b > 0 ? side / (a + b) : Infinity;
      const f = Math.min(
        1,
        room(w, tl[0], tr[0]),
        room(w, bl[0], br[0]),
        room(h, tl[1], bl[1]),
        room(h, tr[1], br[1]),
      );
      const k = 0.5522847498;
      const [a, b, c, d] = [tl, tr, br, bl].map(
        ([rx, ry]) => [rx * f, ry * f] as [number, number],
      );
      // the outline clockwise, as segments: each a line and then a corner,
      // `[x, y]` to end at and the two controls before it
      type Seg = number[];
      const segs: Seg[] = [
        [x + w - b[0], y],
        [
          x + w - b[0] + b[0] * k,
          y,
          x + w,
          y + b[1] - b[1] * k,
          x + w,
          y + b[1],
        ],
        [x + w, y + h - c[1]],
        [
          x + w,
          y + h - c[1] + c[1] * k,
          x + w - c[0] + c[0] * k,
          y + h,
          x + w - c[0],
          y + h,
        ],
        [x + d[0], y + h],
        [
          x + d[0] - d[0] * k,
          y + h,
          x,
          y + h - d[1] + d[1] * k,
          x,
          y + h - d[1],
        ],
        [x, y + a[1]],
        [x, y + a[1] - a[1] * k, x + a[0] - a[0] * k, y, x + a[0], y],
      ];
      const start: [number, number] = [x + a[0], y];
      if (!reversed) {
        this.moveTo(start[0], start[1], m);
        for (const g of segs) {
          if (g.length === 2) this.lineTo(g[0], g[1], m);
          else this.cubicTo(g[0], g[1], g[2], g[3], g[4], g[5], m);
        }
      } else {
        // the same outline the other way round: each segment from its end
        // back to where the one before it ended
        const ends: [number, number][] = [start];
        for (const g of segs) ends.push([g[g.length - 2], g[g.length - 1]]);
        this.moveTo(start[0], start[1], m);
        for (let i = segs.length - 1; i >= 0; i -= 1) {
          const g = segs[i];
          const to = ends[i];
          if (g.length === 2) this.lineTo(to[0], to[1], m);
          else this.cubicTo(g[2], g[3], g[0], g[1], to[0], to[1], m);
        }
      }
      this.close();
      this.moveTo(x0, y0, m);
    }
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rotation: number,
      start: number,
      end: number,
      ccw: boolean,
      m: Matrix,
    ): void {
      if (!finite(x, y, rx, ry, rotation, start, end)) return;
      if (rx < 0 || ry < 0) {
        throw new DOMException(
          `The ${rx < 0 ? 'major' : 'minor'}-axis radius provided (${rx < 0 ? rx : ry}) is negative.`,
          'IndexSizeError',
        );
      }
      // the sweep, as canvas has it (HTML 4.12.5.1.8): a whole turn or
      // more is a whole turn, and less goes the way it is asked to
      // which, where the end is the start's way round, is what is left of
      // a whole turn: `arc(x, y, r, 0, 2π, true)` is a circle, as browsers
      // draw it (Chromium's `adjustEndAngle`)
      let sweep: number;
      if (!ccw && end - start >= TAU) sweep = TAU;
      else if (ccw && start - end >= TAU) sweep = -TAU;
      else if (!ccw && start > end) sweep = TAU - ((start - end) % TAU);
      else if (ccw && start < end) sweep = -(TAU - ((end - start) % TAU));
      else sweep = end - start;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      // the point at an angle and the tangent there, written out rather
      // than made as closures per arc: a chart draws an arc a point
      let c = Math.cos(start);
      let n = Math.sin(start);
      let px = rx * c;
      let py = ry * n;
      let x0 = x + px * cos - py * sin;
      let y0 = y + px * sin + py * cos;
      if (this.has) this.lineTo(x0, y0, m);
      else this.moveTo(x0, y0, m);
      const parts = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
      const step = sweep / parts;
      const k = (4 / 3) * Math.tan(step / 4);
      let t = start;
      for (let i = 0; i < parts; i += 1) {
        const t1 = t + step;
        px = -rx * n;
        py = ry * c;
        const dx0 = px * cos - py * sin;
        const dy0 = px * sin + py * cos;
        c = Math.cos(t1);
        n = Math.sin(t1);
        px = rx * c;
        py = ry * n;
        const x1 = x + px * cos - py * sin;
        const y1 = y + px * sin + py * cos;
        px = -rx * n;
        py = ry * c;
        const dx1 = px * cos - py * sin;
        const dy1 = px * sin + py * cos;
        this.cubicTo(
          x0 + dx0 * k,
          y0 + dy0 * k,
          x1 - dx1 * k,
          y1 - dy1 * k,
          x1,
          y1,
          m,
        );
        x0 = x1;
        y0 = y1;
        t = t1;
      }
    }
    arcTo(
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      r: number,
      m: Matrix,
    ): void {
      if (!finite(x1, y1, x2, y2, r)) return;
      if (r < 0) {
        throw new DOMException(
          `The radius provided (${r}) is negative.`,
          'IndexSizeError',
        );
      }
      if (!this.has) this.moveTo(x1, y1, m);
      // the current point, taken back into the space the arc is in
      const back = invert(m);
      if (!back) return;
      const [x0, y0] = ap(back, this.cx, this.cy);
      const ax = x0 - x1;
      const ay = y0 - y1;
      const bx = x2 - x1;
      const by = y2 - y1;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      const cross = ax * by - ay * bx;
      if (!la || !lb || !r || Math.abs(cross) < 1e-9) {
        this.lineTo(x1, y1, m);
        return;
      }
      const cosA = (ax * bx + ay * by) / (la * lb);
      const half = Math.acos(Math.max(-1, Math.min(1, cosA))) / 2;
      const dist = r / Math.tan(half);
      const t0x = x1 + (ax / la) * dist;
      const t0y = y1 + (ay / la) * dist;
      const t1x = x1 + (bx / lb) * dist;
      const t1y = y1 + (by / lb) * dist;
      // the centre, off the first tangent point toward the inside
      const nx = cross > 0 ? ay / la : -ay / la;
      const ny = cross > 0 ? -ax / la : ax / la;
      const cx = t0x - nx * r;
      const cy = t0y - ny * r;
      const a0 = Math.atan2(t0y - cy, t0x - cx);
      const a1 = Math.atan2(t1y - cy, t1x - cx);
      this.lineTo(t0x, t0y, m);
      this.ellipse(cx, cy, r, r, 0, a0, a1, cross > 0, m);
    }
    addPath(other: PathData, m: Matrix): void {
      const c = other.cmds;
      for (let i = 0; i < c.length;) {
        const op = c[i];
        if (op === M) {
          this.moveTo(c[i + 1], c[i + 2], m);
          i += 3;
        } else if (op === L) {
          this.lineTo(c[i + 1], c[i + 2], m);
          i += 3;
        } else if (op === Q) {
          this.quadTo(c[i + 1], c[i + 2], c[i + 3], c[i + 4], m);
          i += 5;
        } else if (op === C) {
          this.cubicTo(
            c[i + 1],
            c[i + 2],
            c[i + 3],
            c[i + 4],
            c[i + 5],
            c[i + 6],
            m,
          );
          i += 7;
        } else {
          this.close();
          i += 1;
        }
      }
    }
  }

  /** An SVG path's data (SVG 2, 9.3), into a path: what `new
   *  Path2D(text)` takes. Parsing stops at the first error, keeping what
   *  came before it. */
  const parseSvgPath = (text: string, path: Path): void => {
    // read as it goes, so a character that is no path data ends it (a `#`
    // was passed over, and what came after it drawn), and a flag is one
    // character, as `a5 5 0 102 2` writes two flags and a number together;
    // and `23.` is no number (`../path-data.ts`)
    const NUMBER = /[-+]?(?:\d*\.\d+|\d+(?![\d.]))(?:[eE][-+]?\d+)?/y;
    let i = 0;
    const space = (): void => {
      while (i < text.length && /[\s,]/.test(text[i])) i += 1;
    };
    let cmd = '';
    let x = 0;
    let y = 0;
    let sx = 0;
    let sy = 0;
    // the last control point, for a smooth curve's reflection
    let qx = 0;
    let qy = 0;
    let last = '';
    const num = (): number => {
      space();
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(text);
      if (!m) throw new Error('end');
      i += m[0].length;
      return Number(m[0]);
    };
    const flag = (): boolean => {
      space();
      const c = text[i];
      if (c !== '0' && c !== '1') throw new Error('end');
      i += 1;
      return c === '1';
    };
    try {
      for (;;) {
        space();
        if (i >= text.length) break;
        if (/[a-zA-Z]/.test(text[i])) cmd = text[i++];
        // a close takes no numbers: one after it is an error, where
        // reading it as another close would never move on
        else if (!cmd || cmd === 'z' || cmd === 'Z') break;
        const rel = cmd === cmd.toLowerCase();
        const ox = rel ? x : 0;
        const oy = rel ? y : 0;
        switch (cmd.toUpperCase()) {
          case 'M': {
            x = ox + num();
            y = oy + num();
            path.moveTo(x, y, IDENTITY);
            sx = x;
            sy = y;
            // further pairs are lines
            cmd = rel ? 'l' : 'L';
            last = 'M';
            continue;
          }
          case 'L':
            x = ox + num();
            y = oy + num();
            path.lineTo(x, y, IDENTITY);
            break;
          case 'H':
            x = ox + num();
            path.lineTo(x, y, IDENTITY);
            break;
          case 'V':
            y = oy + num();
            path.lineTo(x, y, IDENTITY);
            break;
          case 'C': {
            const c1x = ox + num();
            const c1y = oy + num();
            const c2x = ox + num();
            const c2y = oy + num();
            x = ox + num();
            y = oy + num();
            path.cubicTo(c1x, c1y, c2x, c2y, x, y, IDENTITY);
            qx = c2x;
            qy = c2y;
            last = 'C';
            continue;
          }
          case 'S': {
            const c1x = last === 'C' ? 2 * x - qx : x;
            const c1y = last === 'C' ? 2 * y - qy : y;
            const c2x = ox + num();
            const c2y = oy + num();
            x = ox + num();
            y = oy + num();
            path.cubicTo(c1x, c1y, c2x, c2y, x, y, IDENTITY);
            qx = c2x;
            qy = c2y;
            last = 'C';
            continue;
          }
          case 'Q': {
            qx = ox + num();
            qy = oy + num();
            x = ox + num();
            y = oy + num();
            path.quadTo(qx, qy, x, y, IDENTITY);
            last = 'Q';
            continue;
          }
          case 'T': {
            qx = last === 'Q' ? 2 * x - qx : x;
            qy = last === 'Q' ? 2 * y - qy : y;
            x = ox + num();
            y = oy + num();
            path.quadTo(qx, qy, x, y, IDENTITY);
            last = 'Q';
            continue;
          }
          case 'A': {
            const rx = Math.abs(num());
            const ry = Math.abs(num());
            const rot = (num() * Math.PI) / 180;
            const large = flag();
            const sweep = flag();
            const x2 = ox + num();
            const y2 = oy + num();
            endpointArc(path, x, y, rx, ry, rot, large, sweep, x2, y2);
            x = x2;
            y = y2;
            break;
          }
          case 'Z':
            path.close();
            x = sx;
            y = sy;
            break;
          default:
            throw new Error('end');
        }
        last = cmd.toUpperCase();
      }
    } catch {
      // what came before the error stands
    }
  };

  /** An SVG arc from its end points (SVG 2, B.2.4), as an ellipse. */
  const endpointArc = (
    path: Path,
    x1: number,
    y1: number,
    rx: number,
    ry: number,
    rot: number,
    large: boolean,
    sweep: boolean,
    x2: number,
    y2: number,
  ): void => {
    if (x1 === x2 && y1 === y2) return;
    if (!rx || !ry) {
      path.lineTo(x2, y2, IDENTITY);
      return;
    }
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const dx = (x1 - x2) / 2;
    const dy = (y1 - y2) / 2;
    const x1p = cos * dx + sin * dy;
    const y1p = -sin * dx + cos * dy;
    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      rx *= Math.sqrt(lambda);
      ry *= Math.sqrt(lambda);
    }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let k = Math.sqrt(Math.max(0, num / den));
    if (large === sweep) k = -k;
    const cxp = (k * rx * y1p) / ry;
    const cyp = (-k * ry * x1p) / rx;
    const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
    const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    const angle = (ux: number, uy: number, vx: number, vy: number) => {
      const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      return a;
    };
    const t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = angle(
      (x1p - cxp) / rx,
      (y1p - cyp) / ry,
      (-x1p - cxp) / rx,
      (-y1p - cyp) / ry,
    );
    if (!sweep && dt > 0) dt -= TAU;
    if (sweep && dt < 0) dt += TAU;
    path.ellipse(cx, cy, rx, ry, rot, t1, t1 + dt, !sweep, IDENTITY);
  };

  const PATHS = new WeakMap<object, Path>();
  class Path2D {
    constructor(from?: Any) {
      const path = new Path();
      PATHS.set(this, path);
      if (from instanceof Path2D) path.addPath(PATHS.get(from)!, IDENTITY);
      else if (from !== undefined) parseSvgPath(String(from), path);
    }
    addPath(other: Any, transform?: Any): void {
      const from = other instanceof Path2D ? PATHS.get(other) : null;
      if (!from) {
        throw new TypeError(
          "Failed to execute 'addPath' on 'Path2D': parameter 1 is not of type 'Path2D'.",
        );
      }
      const t = transform ?? {};
      // the two names of one member agree (Geometry Interfaces 1, 6.1,
      // "validate and fixup (2D)")
      for (const [short, long] of [
        ['a', 'm11'],
        ['b', 'm12'],
        ['c', 'm21'],
        ['d', 'm22'],
        ['e', 'm41'],
        ['f', 'm42'],
      ]) {
        const x = t[short];
        const y = t[long];
        if (x === undefined || y === undefined) continue;
        if (+x !== +y && !(+x !== +x && +y !== +y)) {
          throw new TypeError(
            `Failed to execute 'addPath' on 'Path2D': The '${short}' property should equal the '${long}' property.`,
          );
        }
      }
      const m = [
        t.a ?? t.m11 ?? 1,
        t.b ?? t.m12 ?? 0,
        t.c ?? t.m21 ?? 0,
        t.d ?? t.m22 ?? 1,
        t.e ?? t.m41 ?? 0,
        t.f ?? t.m42 ?? 0,
      ].map(Number);
      if (!m.every(Number.isFinite)) return;
      own(this).addPath(from, m);
    }
    closePath(): void {
      own(this).close();
    }
    moveTo(x: Any, y: Any): void {
      own(this).moveTo(Number(x), Number(y), IDENTITY);
    }
    lineTo(x: Any, y: Any): void {
      own(this).lineTo(Number(x), Number(y), IDENTITY);
    }
    quadraticCurveTo(cx: Any, cy: Any, x: Any, y: Any): void {
      own(this).quadTo(Number(cx), Number(cy), Number(x), Number(y), IDENTITY);
    }
    bezierCurveTo(
      c1x: Any,
      c1y: Any,
      c2x: Any,
      c2y: Any,
      x: Any,
      y: Any,
    ): void {
      own(this).cubicTo(
        Number(c1x),
        Number(c1y),
        Number(c2x),
        Number(c2y),
        Number(x),
        Number(y),
        IDENTITY,
      );
    }
    arc(x: Any, y: Any, r: Any, a0: Any, a1: Any, ccw?: Any): void {
      own(this).ellipse(
        Number(x),
        Number(y),
        Number(r),
        Number(r),
        0,
        Number(a0),
        Number(a1),
        !!ccw,
        IDENTITY,
      );
    }
    arcTo(x1: Any, y1: Any, x2: Any, y2: Any, r: Any): void {
      own(this).arcTo(
        Number(x1),
        Number(y1),
        Number(x2),
        Number(y2),
        Number(r),
        IDENTITY,
      );
    }
    ellipse(
      x: Any,
      y: Any,
      rx: Any,
      ry: Any,
      rot: Any,
      a0: Any,
      a1: Any,
      ccw?: Any,
    ): void {
      own(this).ellipse(
        Number(x),
        Number(y),
        Number(rx),
        Number(ry),
        Number(rot),
        Number(a0),
        Number(a1),
        !!ccw,
        IDENTITY,
      );
    }
    rect(x: Any, y: Any, w: Any, h: Any): void {
      own(this).rect(Number(x), Number(y), Number(w), Number(h), IDENTITY);
    }
    roundRect(x: Any, y: Any, w: Any, h: Any, radii?: Any): void {
      own(this).roundRect(
        Number(x),
        Number(y),
        Number(w),
        Number(h),
        radii,
        IDENTITY,
      );
    }
  }
  const own = (p: object): Path => {
    const path = PATHS.get(p);
    if (!path) throw new TypeError('Illegal invocation');
    return path;
  };

  // --- flattening ---------------------------------------------------------

  /** A path as polylines, mapped by `m`, curves cut within a fortieth of
   *  a pixel: each a flat list of points, and whether it was closed. */
  interface Polyline {
    pts: number[];
    closed: boolean;
    /** Which way the path goes at its first point and at its last, where a
     *  curve starts or ends it: a stroke's ends are cut square to these and
     *  not to the chord flattening made, which a wide pen shows. */
    head?: number[];
    tail?: number[];
  }
  /** The first of some directions that has a length, or null. */
  const heading = (...d: number[]): number[] | null => {
    for (let k = 0; k < d.length; k += 2) {
      if (d[k] || d[k + 1]) return [d[k], d[k + 1]];
    }
    return null;
  };
  /** How far a chord may be from its curve, in the bitmap's pixels. A
   *  quarter of one drew a filled circle as a polygon anyone could see, up to
   *  67 levels off round its edge, and off the same circle stroked (WPT's
   *  2d.strokeStyle.gradient.arc). */
  const TOLERANCE = 0.025;
  /** How far the edge of a wide pen may be from its curve, which how far a
   *  chord turns decides. */
  const PEN_TOLERANCE = 0.25;
  /** How far a curve's control polygon turns, in radians: no less than
   *  the curve itself does. */
  const turnOf = (...p: number[]): number => {
    let turn = 0;
    let px = 0;
    let py = 0;
    let has = false;
    for (let k = 2; k < p.length; k += 2) {
      const dx = p[k] - p[k - 2];
      const dy = p[k + 1] - p[k - 1];
      if (!dx && !dy) continue;
      if (has)
        turn += Math.abs(Math.atan2(px * dy - py * dx, px * dx + py * dy));
      px = dx;
      py = dy;
      has = true;
    }
    return turn;
  };
  /** A path's polylines. `maxTurn` bounds how far one segment of a curve
   *  turns, which a stroke asks for: a wide pen offsets each chord by its
   *  half width, and a chord that turns as far as the tolerance alone
   *  allows puts the offset a few pixels out. */
  const flatten = (
    path: PathData,
    m: Matrix,
    maxTurn = Infinity,
  ): Polyline[] => {
    const out: Polyline[] = [];
    let cur: Polyline | null = null;
    const c = path.cmds;
    let x = 0;
    let y = 0;
    const push = (px: number, py: number) => {
      cur!.pts.push(px, py);
      x = px;
      y = py;
    };
    for (let i = 0; i < c.length;) {
      const op = c[i];
      if (op === M) {
        const [px, py] = ap(m, c[i + 1], c[i + 2]);
        cur = { pts: [], closed: false };
        out.push(cur);
        push(px, py);
        i += 3;
      } else if (op === L) {
        const [px, py] = ap(m, c[i + 1], c[i + 2]);
        if (px !== x || py !== y) cur!.tail = undefined;
        push(px, py);
        i += 3;
      } else if (op === Q) {
        const [ax, ay] = ap(m, c[i + 1], c[i + 2]);
        const [bx, by] = ap(m, c[i + 3], c[i + 4]);
        if (cur!.pts.length === 2) {
          cur!.head = heading(ax - x, ay - y, bx - x, by - y) ?? undefined;
        }
        cur!.tail = heading(bx - ax, by - ay, bx - x, by - y) ?? undefined;
        const dd = Math.hypot(x - 2 * ax + bx, y - 2 * ay + by);
        const n = Math.min(
          1000,
          Math.max(
            1,
            Math.ceil(Math.sqrt((0.25 * dd) / TOLERANCE)),
            Math.ceil(turnOf(x, y, ax, ay, bx, by) / maxTurn),
          ),
        );
        const x0 = x;
        const y0 = y;
        for (let k = 1; k <= n; k += 1) {
          const t = k / n;
          const u = 1 - t;
          push(
            u * u * x0 + 2 * u * t * ax + t * t * bx,
            u * u * y0 + 2 * u * t * ay + t * t * by,
          );
        }
        i += 5;
      } else if (op === C) {
        const [ax, ay] = ap(m, c[i + 1], c[i + 2]);
        const [bx, by] = ap(m, c[i + 3], c[i + 4]);
        const [ex, ey] = ap(m, c[i + 5], c[i + 6]);
        if (cur!.pts.length === 2) {
          cur!.head =
            heading(ax - x, ay - y, bx - x, by - y, ex - x, ey - y) ??
            undefined;
        }
        cur!.tail =
          heading(ex - bx, ey - by, ex - ax, ey - ay, ex - x, ey - y) ??
          undefined;
        const dd = Math.max(
          Math.hypot(x - 2 * ax + bx, y - 2 * ay + by),
          Math.hypot(ax - 2 * bx + ex, ay - 2 * by + ey),
        );
        const n = Math.min(
          1000,
          Math.max(
            1,
            Math.ceil(Math.sqrt((0.75 * dd) / TOLERANCE)),
            Math.ceil(turnOf(x, y, ax, ay, bx, by, ex, ey) / maxTurn),
          ),
        );
        const x0 = x;
        const y0 = y;
        for (let k = 1; k <= n; k += 1) {
          const t = k / n;
          const u = 1 - t;
          const a = u * u * u;
          const b = 3 * u * u * t;
          const d = 3 * u * t * t;
          const e = t * t * t;
          push(
            a * x0 + b * ax + d * bx + e * ex,
            a * y0 + b * ay + d * by + e * ey,
          );
        }
        i += 7;
      } else {
        if (cur) {
          cur.closed = true;
          // a command after a close starts at the subpath's start
          const [px, py] = [cur.pts[0], cur.pts[1]];
          cur = { pts: [], closed: false };
          out.push(cur);
          push(px, py);
        }
        i += 1;
      }
    }
    return out.filter((p) => p.pts.length >= 2);
  };

  // --- coverage ------------------------------------------------------------

  /** How many lines through each pixel row its edges' crossings are taken
   *  on: the vertical anti-aliasing's levels. */
  const SUB = 5;

  /** A shape's coverage of the pixels it reaches, 0 to 1, over the
   *  rectangle `[x0, x1) × [y0, y1)` of a bitmap `width` by `height`. */
  interface Coverage {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    cov: Float32Array;
    /** Where each row's coverage is, as local columns from `lo` up to and
     *  including `hi`, and none where `hi < lo`: the rest is 0. */
    lo?: Int32Array;
    hi?: Int32Array;
    /** Where each row's coverage is, as runs of local columns that are all
     *  whole or all partial, worked out the first time a draw asks
     *  (`segmentsOf`). */
    segs?: Segments;
  }

  /** The rectangle a polygon is, where it is four corners on whole pixels
   *  and its edges run along them. */
  const pixelRect = (polys: number[][]): number[] | null => {
    if (polys.length !== 1) return null;
    const p = polys[0];
    let n = p.length / 2;
    if (n === 5 && p[0] === p[8] && p[1] === p[9]) n = 4;
    if (n !== 4) return null;
    for (let i = 0; i < 8; i += 1) if (!Number.isInteger(p[i])) return null;
    const flat =
      (p[0] === p[2] && p[3] === p[5] && p[4] === p[6] && p[7] === p[1]) ||
      (p[1] === p[3] && p[2] === p[4] && p[5] === p[7] && p[6] === p[0]);
    if (!flat) return null;
    const x0 = Math.min(p[0], p[2], p[4], p[6]);
    const x1 = Math.max(p[0], p[2], p[4], p[6]);
    const y0 = Math.min(p[1], p[3], p[5], p[7]);
    const y1 = Math.max(p[1], p[3], p[5], p[7]);
    return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
  };

  interface Segments {
    /** Where each row's runs start in `a`, and one past the last row's. */
    off: Int32Array;
    a: Int32Array;
    b: Int32Array;
    /** 1 where the run's coverage is 1 throughout, 0 where it is more than
     *  0 and less than 1 somewhere. */
    whole: Uint8Array;
  }

  const cover = (
    polys: number[][],
    evenodd: boolean,
    width: number,
    height: number,
    left = 0,
    top = 0,
  ): Coverage | null => {
    const box = pixelRect(polys);
    if (box) {
      // a rectangle on whole pixels is 1 inside and 0 outside, by either
      // rule, which is what the scan below would make of it
      const x0 = Math.max(left, box[0]);
      const x1 = Math.min(width, box[2] + 1);
      const y0 = Math.max(top, box[1]);
      const y1 = Math.min(height, box[3]);
      if (x1 <= x0 || y1 <= y0) return null;
      const w = x1 - x0;
      const cov = new Float32Array(w * (y1 - y0));
      const fx1 = Math.min(box[2], width);
      if (fx1 > x0) {
        for (let y = 0; y < y1 - y0; y += 1) {
          cov.fill(1, y * w, y * w + (fx1 - x0));
        }
      }
      const rowLo = new Int32Array(y1 - y0);
      const rowHi = new Int32Array(y1 - y0).fill(
        Math.floor(Math.min(box[2] - x0, w)),
      );
      return {
        x0,
        y0,
        x1,
        y1,
        cov,
        lo: rowLo,
        hi: rowHi,
      };
    }
    // the edges, top to bottom, with which way each goes
    const ex0: number[] = [];
    const ey0: number[] = [];
    const ex1: number[] = [];
    const ey1: number[] = [];
    const dir: number[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of polys) {
      const n = p.length / 2;
      if (n < 2) continue;
      for (let k = 0; k < n; k += 1) {
        const ax = p[2 * k];
        const ay = p[2 * k + 1];
        const j = (k + 1) % n;
        const bx = p[2 * j];
        const by = p[2 * j + 1];
        if (!finite(ax, ay, bx, by)) continue;
        minX = Math.min(minX, ax);
        maxX = Math.max(maxX, ax);
        minY = Math.min(minY, ay);
        maxY = Math.max(maxY, ay);
        if (ay === by) continue;
        if (ay < by) {
          ex0.push(ax);
          ey0.push(ay);
          ex1.push(bx);
          ey1.push(by);
          dir.push(1);
        } else {
          ex0.push(bx);
          ey0.push(by);
          ex1.push(ax);
          ey1.push(ay);
          dir.push(-1);
        }
      }
    }
    if (!ex0.length) return null;
    const x0 = Math.max(left, Math.floor(minX));
    const x1 = Math.min(width, Math.ceil(maxX) + 1);
    const y0 = Math.max(top, Math.floor(minY));
    const y1 = Math.min(height, Math.ceil(maxY));
    if (x1 <= x0 || y1 <= y0) return null;
    const w = x1 - x0;
    const cov = new Float32Array(w * (y1 - y0));
    const order = ex0.map((_, i) => i).sort((a, b) => ey0[a] - ey0[b]);
    const active: number[] = [];
    let next = 0;
    const xs: number[] = [];
    const ds: number[] = [];
    const frac = new Float32Array(w + 1);
    const diff = new Float32Array(w + 2);
    const rowLo = new Int32Array(y1 - y0);
    const rowHi = new Int32Array(y1 - y0);
    let lo = 0;
    let hi = -1;
    const span = (a: number, b: number) => {
      // local, cut to the rectangle
      a = Math.max(a - x0, 0);
      b = Math.min(b - x0, w);
      if (b <= a) return;
      const fa = Math.floor(a);
      const fb = Math.floor(b);
      if (fa < lo) lo = fa;
      if (fb > hi) hi = fb;
      if (fa === fb) {
        frac[fa] += b - a;
        return;
      }
      frac[fa] += fa + 1 - a;
      diff[fa + 1] += 1;
      diff[fb] -= 1;
      if (fb < w) frac[fb] += b - fb;
    };
    for (let py = y0; py < y1; py += 1) {
      lo = w;
      hi = -1;
      for (let s = 0; s < SUB; s += 1) {
        const sy = py + (s + 0.5) / SUB;
        while (next < order.length && ey0[order[next]] <= sy) {
          active.push(order[next]);
          next += 1;
        }
        xs.length = 0;
        ds.length = 0;
        for (let k = active.length - 1; k >= 0; k -= 1) {
          const e = active[k];
          if (ey1[e] <= sy) {
            active[k] = active[active.length - 1];
            active.pop();
            continue;
          }
          if (ey0[e] > sy) continue;
          const t = (sy - ey0[e]) / (ey1[e] - ey0[e]);
          const x = ex0[e] + (ex1[e] - ex0[e]) * t;
          // insertion, keeping the crossings in order
          let at = xs.length;
          xs.push(x);
          ds.push(dir[e]);
          while (at > 0 && xs[at - 1] > x) {
            xs[at] = xs[at - 1];
            ds[at] = ds[at - 1];
            at -= 1;
          }
          xs[at] = x;
          ds[at] = dir[e];
        }
        let wind = 0;
        let from = 0;
        for (let k = 0; k < xs.length; k += 1) {
          const was = evenodd ? wind & 1 : wind;
          wind += evenodd ? 1 : ds[k];
          const now = evenodd ? wind & 1 : wind;
          if (!was && now) from = xs[k];
          else if (was && !now) span(from, xs[k]);
        }
      }
      const row = (py - y0) * w;
      rowLo[py - y0] = lo;
      rowHi[py - y0] = hi;
      if (hi < lo) continue;
      // only the columns a span reached have anything in them, and the
      // run the differences make is 0 again past the last
      const end = Math.min(w - 1, hi);
      let run = 0;
      for (let x = lo; x <= end; x += 1) {
        run += diff[x];
        const c = (run + frac[x]) / SUB;
        cov[row + x] = c > 1 ? 1 : c;
      }
      frac.fill(0, lo, Math.min(frac.length, hi + 1));
      diff.fill(0, lo, Math.min(diff.length, hi + 2));
    }
    return { x0, y0, x1, y1, cov, lo: rowLo, hi: rowHi };
  };

  /** The polygons a path's fill is: its polylines, each closed. */
  const fillPolys = (path: PathData, m: Matrix): number[][] =>
    flatten(path, m).map((p) => p.pts);

  // --- strokes ---------------------------------------------------------------

  /** The polygons a stroke is: a quad for each segment, a polygon for each
   *  join and each cap, all wound the same way, so that filled as one
   *  shape by the non-zero rule they are their union. */
  const strokePolys = (
    path: PathData,
    m: Matrix,
    style: StrokeStyle,
  ): number[][] => {
    // a pen's stroke is in the space its transform maps from (HTML
    // 4.12.5.1.5, "trace a path"): the path, flattened where it is drawn,
    // is taken back through the transform, widened there, and the outline
    // mapped out again, so a scale that is not the same both ways, or a
    // skew, draws the pen as it draws everything else
    const pen = style.pen ?? null;
    let back: Matrix | null = null;
    let tol = TOLERANCE;
    let scale = 1;
    if (pen) {
      back = invert(pen);
      if (!back) return [];
      const [a, b, c, d] = pen;
      const sq = a * a + b * b + c * c + d * d;
      const det = a * d - b * c;
      const most = Math.sqrt(
        (sq + Math.sqrt(Math.max(0, sq * sq - 4 * det * det))) / 2,
      );
      tol = TOLERANCE / (most || 1);
    } else {
      // no pen: the width where the matrix puts it, a skew taken as its
      // area's scale
      scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    }
    const hw = (style.width * scale) / 2;
    if (!(hw > 0) || !Number.isFinite(hw)) return [];
    // the half width where the curve is flattened: the bitmap's pixels
    const hwDrawn = pen ? (hw * TOLERANCE) / tol : hw;
    let lines = flatten(path, m, (2 * PEN_TOLERANCE) / Math.max(hwDrawn, 1));
    if (back) {
      for (const line of lines) {
        const q = line.pts;
        for (let k = 0; k < q.length; k += 2) {
          const [ux, uy] = ap(back, q[k], q[k + 1]);
          q[k] = ux;
          q[k + 1] = uy;
        }
        // a direction takes the transform's linear part alone
        for (const d of [line.head, line.tail]) {
          if (!d) continue;
          const [dx, dy] = d;
          d[0] = back[0] * dx + back[2] * dy;
          d[1] = back[1] * dx + back[3] * dy;
        }
      }
    }
    const dash = style.dash.map((d) => d * scale);
    if (dash.length && dash.some((d) => d > 0)) {
      lines = dashed(lines, dash, style.dashOffset * scale);
    }
    const out: number[][] = [];
    const add = (raw: number[]) => {
      let poly = raw;
      if (pen) {
        poly = new Array(raw.length);
        for (let k = 0; k < raw.length; k += 2) {
          const [dx, dy] = ap(pen, raw[k], raw[k + 1]);
          poly[k] = dx;
          poly[k + 1] = dy;
        }
      }
      // wound one way: positive area
      let area = 0;
      const n = poly.length / 2;
      for (let k = 0; k < n; k += 1) {
        const j = (k + 1) % n;
        area += poly[2 * k] * poly[2 * j + 1] - poly[2 * j] * poly[2 * k + 1];
      }
      if (area < 0) {
        const r: number[] = [];
        for (let k = n - 1; k >= 0; k -= 1)
          r.push(poly[2 * k], poly[2 * k + 1]);
        out.push(r);
      } else if (area > 0) out.push(poly);
    };
    const circle = (cx: number, cy: number) => {
      const n = Math.max(
        8,
        Math.min(256, Math.ceil(TAU / Math.acos(Math.max(-1, 1 - tol / hw)))),
      );
      const poly: number[] = [];
      for (let k = 0; k < n; k += 1) {
        const a = (k / n) * TAU;
        poly.push(cx + hw * Math.cos(a), cy + hw * Math.sin(a));
      }
      add(poly);
    };
    for (const line of lines) {
      // the points, each one once
      const p: number[] = [];
      for (let k = 0; k < line.pts.length; k += 2) {
        const x = line.pts[k];
        const y = line.pts[k + 1];
        const n = p.length;
        if (n && Math.abs(p[n - 2] - x) < 1e-9 && Math.abs(p[n - 1] - y) < 1e-9)
          continue;
        p.push(x, y);
      }
      let closed = line.closed;
      if (closed && p.length >= 4) {
        const n = p.length;
        if (
          Math.abs(p[n - 2] - p[0]) < 1e-9 &&
          Math.abs(p[n - 1] - p[1]) < 1e-9
        ) {
          p.length = n - 2;
        }
      }
      const n = p.length / 2;
      // a subpath of no length is pruned, caps and all (HTML 4.12.5.1.5,
      // "zero-length line segments must be pruned before stroking")
      if (n === 1) continue;
      // a closed subpath of two points goes there and back, a join at each
      // end where an open one has caps
      const segs = closed ? n : n - 1;
      // an open line's ends go the way the curve does there
      const unit = (d: number[] | undefined) => {
        const len = d ? Math.hypot(d[0], d[1]) : 0;
        return d && len ? [d[0] / len, d[1] / len] : null;
      };
      const head = closed ? null : unit(line.head);
      const tail = closed ? null : unit(line.tail);
      const dirs: number[] = [];
      for (let k = 0; k < segs; k += 1) {
        const j = (k + 1) % n;
        const dx = p[2 * j] - p[2 * k];
        const dy = p[2 * j + 1] - p[2 * k + 1];
        const len = Math.hypot(dx, dy);
        dirs.push(dx / len, dy / len);
        let nx = (-dy / len) * hw;
        let ny = (dx / len) * hw;
        let mx = nx;
        let my = ny;
        if (k === 0 && head) {
          nx = -head[1] * hw;
          ny = head[0] * hw;
        }
        if (k === segs - 1 && tail) {
          mx = -tail[1] * hw;
          my = tail[0] * hw;
        }
        add([
          p[2 * k] + nx,
          p[2 * k + 1] + ny,
          p[2 * j] + mx,
          p[2 * j + 1] + my,
          p[2 * j] - mx,
          p[2 * j + 1] - my,
          p[2 * k] - nx,
          p[2 * k + 1] - ny,
        ]);
      }
      // the joins: at every point between two segments
      const joinAt = (v: number, a: number, b: number) => {
        const vx = p[2 * v];
        const vy = p[2 * v + 1];
        const d1x = dirs[2 * a];
        const d1y = dirs[2 * a + 1];
        const d2x = dirs[2 * b];
        const d2y = dirs[2 * b + 1];
        const cross = d1x * d2y - d1y * d2x;
        const dot = d1x * d2x + d1y * d2y;
        if (Math.abs(cross) < 1e-9 && dot > 0) return;
        if (style.join === 'round') {
          circle(vx, vy);
          return;
        }
        // the outer side's offsets
        const s = cross > 0 ? -1 : 1;
        const o1x = -d1y * s;
        const o1y = d1x * s;
        const o2x = -d2y * s;
        const o2y = d2x * s;
        const a1x = vx + o1x * hw;
        const a1y = vy + o1y * hw;
        const a2x = vx + o2x * hw;
        const a2y = vy + o2y * hw;
        const cosT = o1x * o2x + o1y * o2y;
        if (style.join === 'miter' && 1 + cosT > 1e-9) {
          const ratio = Math.sqrt(2 / (1 + cosT));
          if (ratio <= style.miterLimit) {
            const f = hw / (1 + cosT);
            add([
              vx,
              vy,
              a1x,
              a1y,
              vx + (o1x + o2x) * f,
              vy + (o1y + o2y) * f,
              a2x,
              a2y,
            ]);
            return;
          }
        }
        add([vx, vy, a1x, a1y, a2x, a2y]);
      };
      for (let k = 1; k < (closed ? n : n - 1); k += 1) joinAt(k, k - 1, k);
      if (closed) joinAt(0, segs - 1, 0);
      else {
        // the caps, at either end
        const cap = (x: number, y: number, dx: number, dy: number) => {
          if (style.cap === 'round') circle(x, y);
          else if (style.cap === 'square') {
            const nx = -dy * hw;
            const ny = dx * hw;
            add([
              x + nx,
              y + ny,
              x + nx + dx * hw,
              y + ny + dy * hw,
              x - nx + dx * hw,
              y - ny + dy * hw,
              x - nx,
              y - ny,
            ]);
          }
        };
        const [hx, hy] = head ?? [dirs[0], dirs[1]];
        const [tx, ty] = tail ?? [dirs[2 * segs - 2], dirs[2 * segs - 1]];
        cap(p[0], p[1], -hx, -hy);
        cap(p[2 * n - 2], p[2 * n - 1], tx, ty);
      }
    }
    return out;
  };

  /** Polylines cut into a dash pattern's dashes, open each. */
  const dashed = (
    lines: Polyline[],
    dash: number[],
    offset: number,
  ): Polyline[] => {
    const pattern = dash.length % 2 ? dash.concat(dash) : dash;
    const total = pattern.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return lines;
    const out: Polyline[] = [];
    for (const line of lines) {
      const pts = line.pts.slice();
      if (line.closed) pts.push(pts[0], pts[1]);
      // where in the pattern the line starts
      let phase = ((offset % total) + total) % total;
      let index = 0;
      while (phase >= pattern[index]) {
        phase -= pattern[index];
        index = (index + 1) % pattern.length;
      }
      let left = pattern[index] - phase;
      let on = index % 2 === 0;
      let cur: number[] | null = on ? [pts[0], pts[1]] : null;
      for (let k = 2; k < pts.length; k += 2) {
        let ax = pts[k - 2];
        let ay = pts[k - 1];
        const bx = pts[k];
        const by = pts[k + 1];
        let len = Math.hypot(bx - ax, by - ay);
        while (len > 0) {
          if (left >= len) {
            left -= len;
            if (cur) cur.push(bx, by);
            len = 0;
            break;
          }
          const t = left / len;
          const mx = ax + (bx - ax) * t;
          const my = ay + (by - ay) * t;
          if (cur) {
            cur.push(mx, my);
            out.push({ pts: cur, closed: false });
            cur = null;
          } else cur = [mx, my];
          len -= left;
          ax = mx;
          ay = my;
          index = (index + 1) % pattern.length;
          left = pattern[index];
          on = index % 2 === 0;
          if (!on && cur) {
            out.push({ pts: cur, closed: false });
            cur = null;
          }
          if (on && !cur) cur = [ax, ay];
        }
      }
      if (cur && cur.length >= 4) out.push({ pts: cur, closed: false });
    }
    return out;
  };

  // --- paint -------------------------------------------------------------------

  const solid = (rgba: number[]): Paint => {
    const a = rgba[3] / 255;
    const r = (rgba[0] / 255) * a;
    const g = (rgba[1] / 255) * a;
    const b = (rgba[2] / 255) * a;
    return {
      solid: true,
      at(_x: number, _y: number, out: Float64Array) {
        out[0] = r;
        out[1] = g;
        out[2] = b;
        out[3] = a;
      },
    };
  };

  const GRADIENTS = new WeakMap<object, Any>();
  const MIX_SPACES = new Set(
    'srgb srgb-linear display-p3 display-p3-linear a98-rgb prophoto-rgb rec2020 lab oklab xyz xyz-d50 xyz-d65 hsl hwb lch oklch'.split(
      ' ',
    ),
  );
  const HUE_METHODS = new Set([
    'shorter',
    'longer',
    'increasing',
    'decreasing',
  ]);
  const methodsOf = (gradient: object): Any => {
    const g = GRADIENTS.get(gradient);
    if (!g) throw new TypeError('Illegal invocation');
    return g;
  };
  class CanvasGradient {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    addColorStop(offset: Any, color: Any): void {
      const g = GRADIENTS.get(this);
      if (!g) throw new TypeError('Illegal invocation');
      // both are required, which Web IDL refuses before either is read
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to execute 'addColorStop' on 'CanvasGradient': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const o = Number(offset);
      // a `double`: what is no finite number is Web IDL's to refuse
      if (!Number.isFinite(o)) {
        throw new TypeError(
          "Failed to execute 'addColorStop' on 'CanvasGradient': The provided double value is non-finite.",
        );
      }
      if (!(o >= 0 && o <= 1)) {
        throw new DOMException(
          `The provided value (${String(offset)}) is outside the range (0.0, 1.0).`,
          'IndexSizeError',
        );
      }
      // a stop's `currentColor` is black (HTML 4.12.5.1.10)
      const rgba = colourOf(String(color).replace(/currentcolor/gi, '#000'));
      if (!rgba) {
        throw new DOMException(
          `The value provided ('${String(color)}') could not be parsed as a color.`,
          'SyntaxError',
        );
      }
      // a legacy sRGB colour, which a gradient of nothing else mixes in
      // sRGB; one stop of any other kind mixes all of it in Oklab (CSS
      // Color 4, 12.1), as browsers mix a canvas's
      const text = String(color)
        .replace(/currentcolor/gi, '#000')
        .trim();
      const legacy =
        !/\bnone\b/i.test(text) &&
        // a `light-dark()`'s by its first colour
        /^(?:light-dark\(\s*)*(?:#|[a-z]+(?:$|\s*,)|(?:rgba?|hsla?|hwb)\((?![^)]*\bfrom\b))/i.test(
          text,
        );
      g.stops.push({ offset: o, rgba, legacy, text });
      g.stops.sort((a: Any, b: Any) => a.offset - b.offset);
      g.lut = null;
    }
    /** The colour space its stops are mixed in and, in a polar one, which
     *  way round the hue goes (whatwg/html#10986, Chromium's): what is no
     *  value of either leaves it as it was, as Web IDL has an enumeration.
     *  Until a page sets one the stops decide, legacy colours alone mixing
     *  in sRGB and any other in Oklab. */
    get colorInterpolationMethod(): string {
      return methodsOf(this).space ?? 'srgb';
    }
    set colorInterpolationMethod(value: Any) {
      const g = methodsOf(this);
      const space = String(value);
      if (!MIX_SPACES.has(space)) return;
      g.space = space;
      g.lut = null;
    }
    get hueInterpolationMethod(): string {
      return methodsOf(this).hue ?? 'shorter';
    }
    set hueInterpolationMethod(value: Any) {
      const g = methodsOf(this);
      const hue = String(value);
      if (!HUE_METHODS.has(hue)) return;
      g.hue = hue;
      g.lut = null;
    }
  }
  const gradient = (data: Any): object => {
    const g = Object.create(CanvasGradient.prototype);
    GRADIENTS.set(g, { ...data, stops: [], lut: null });
    return g;
  };
  /** A gradient's colours at 1,024 steps, premultiplied, interpolated
   *  unpremultiplied between its stops, as canvas has it. */
  /** sRGB, 0 to 1, to Oklab and back (Björn Ottosson's matrices). */
  const toLinear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const toGamma = (c: number) =>
    c <= 0.0031308 ? 12.92 * c : 1.055 * Math.cbrt(c) ** (3 / 2.4) - 0.055;
  const oklabOf = (r: number, g: number, b: number): number[] => {
    r = toLinear(r);
    g = toLinear(g);
    b = toLinear(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const srgbOf = (L: number, a: number, b: number): number[] => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((c) => (c < 0 ? -toGamma(-c) : toGamma(c)));
  };
  /** The place along a gradient a step of its table is of: its middle, and
   *  for the two past the last, before the first stop and after the last. */
  const placeOf = (i: number, N: number): number =>
    i < N ? (i + 0.5) / N : i === N ? -1 : 2;
  /** A gradient's table mixed in Oklab, its alpha premultiplied there. */
  const oklabLut = (
    stops: Any[],
    lut: Float64Array,
    N: number,
    exact: boolean,
  ): void => {
    const lab = stops.map((st: Any) => {
      const [L, a, b] = oklabOf(
        st.rgba[0] / 255,
        st.rgba[1] / 255,
        st.rgba[2] / 255,
      );
      const alpha = st.rgba[3] / 255;
      return [L * alpha, a * alpha, b * alpha, alpha];
    });
    for (let i = 0; i < N + 2; i += 1) {
      const t = placeOf(i, N);
      let k = 0;
      while (k < stops.length && stops[k].offset <= t) k += 1;
      const ia = Math.max(0, k - 1);
      const ib = Math.min(stops.length - 1, k);
      const span = stops[ib].offset - stops[ia].offset;
      const f = span > 0 ? (t - stops[ia].offset) / span : 0;
      const mix = (n: number) => lab[ia][n] + (lab[ib][n] - lab[ia][n]) * f;
      const alpha = mix(3);
      if (!(alpha > 0)) {
        lut[4 * i] = lut[4 * i + 1] = lut[4 * i + 2] = lut[4 * i + 3] = 0;
        continue;
      }
      const [r, g, b] = srgbOf(
        mix(0) / alpha,
        mix(1) / alpha,
        mix(2) / alpha,
      ).map((c) => (exact ? c : Math.min(1, Math.max(0, c))));
      lut[4 * i] = r * alpha;
      lut[4 * i + 1] = g * alpha;
      lut[4 * i + 2] = b * alpha;
      lut[4 * i + 3] = alpha;
    }
  };
  /** A gradient's table, mixed in sRGB or in Oklab, in the space of the
   *  canvas it is painted on, and `exact` for a `float16` one: of colours
   *  nothing rounded or clipped. */
  const lutOf = (
    g: Any,
    space: string,
    exact: boolean,
  ): Float64Array | null => {
    if (!g.stops.length) return null;
    const key = `${space}${exact}`;
    if (g.lut && g.lutOf === key) return g.lut;
    const plain = space === 'srgb' && !exact;
    // a conic one's table is a tenth of a degree a step, as the document's
    // is (`conicTable` in `paint.ts`), so that the two draw alike. And a mix
    // of its own is finer, as it can leave none of a channel steeply
    const N = g.kind === 'conic' ? 3600 : g.space ? 4096 : 1024;
    const own = g.space
      ? mixOf(
          g.stops.map((st: Any) => [st.offset, st.text]),
          g.space,
          g.hue ?? 'shorter',
          N,
          space,
          exact,
        )
      : null;
    let lut: Float64Array;
    if (own) {
      lut = Float64Array.from(own);
      for (let o = 0; o < lut.length; o += 4) {
        for (let k = 0; k < 3; k += 1) lut[o + k] *= lut[o + 3];
      }
    } else {
      lut = mixedLut(
        plain
          ? g.stops
          : g.stops.map((st: Any) => ({
              ...st,
              rgba: exactColourOf(st.text) ?? st.rgba,
            })),
        !plain,
        N,
      );
    }
    if (!plain && !own) {
      const rgb = [0, 0, 0];
      for (let o = 0; o < lut.length; o += 4) {
        const a = lut[o + 3];
        if (!(a > 0)) continue;
        for (let k = 0; k < 3; k += 1) rgb[k] = lut[o + k] / a;
        if (space !== 'srgb') toSpace(rgb, space);
        for (let k = 0; k < 3; k += 1) {
          lut[o + k] = (exact ? rgb[k] : Math.min(1, Math.max(0, rgb[k]))) * a;
        }
      }
    }
    g.lut = lut;
    g.lutOf = key;
    return lut;
  };
  const mixedLut = (stops: Any[], exact: boolean, N: number): Float64Array => {
    const lut = new Float64Array((N + 2) * 4);
    if (!stops.every((st: Any) => st.legacy)) {
      oklabLut(stops, lut, N, exact);
      return lut;
    }
    for (let i = 0; i < N + 2; i += 1) {
      const t = placeOf(i, N);
      let k = 0;
      while (k < stops.length && stops[k].offset <= t) k += 1;
      const a = stops[Math.max(0, k - 1)];
      const b = stops[Math.min(stops.length - 1, k)];
      const span = b.offset - a.offset;
      const f = span > 0 ? (t - a.offset) / span : 0;
      const ch = (n: number) => a.rgba[n] + (b.rgba[n] - a.rgba[n]) * f;
      const alpha = ch(3) / 255;
      lut[4 * i] = (ch(0) / 255) * alpha;
      lut[4 * i + 1] = (ch(1) / 255) * alpha;
      lut[4 * i + 2] = (ch(2) / 255) * alpha;
      lut[4 * i + 3] = alpha;
    }
    return lut;
  };

  const PATTERNS = new WeakMap<object, Any>();
  class CanvasPattern {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    setTransform(t?: Any): void {
      const p = PATTERNS.get(this);
      if (!p) throw new TypeError('Illegal invocation');
      const x = t ?? {};
      // a `DOMMatrix2DInit`: each of `a` to `f` and its `m` name, which
      // must agree where both are given (Geometry 1, "validate and fixup")
      const pairs: [string, string, number][] = [
        ['a', 'm11', 1],
        ['b', 'm12', 0],
        ['c', 'm21', 0],
        ['d', 'm22', 1],
        ['e', 'm41', 0],
        ['f', 'm42', 0],
      ];
      const m = pairs.map(([short, long, fallback]) => {
        const s = x[short] === undefined ? undefined : +x[short];
        const l = x[long] === undefined ? undefined : +x[long];
        if (
          s !== undefined &&
          l !== undefined &&
          !(s === l || (s !== s && l !== l))
        ) {
          throw new TypeError(
            `Failed to execute 'setTransform' on 'CanvasPattern': The '${short}' property should equal the '${long}' property.`,
          );
        }
        return s ?? l ?? fallback;
      });
      if (m.every(Number.isFinite)) p.matrix = m;
    }
  }

  const NOTHING = new Float64Array(4);
  const paintOf = (
    style: unknown,
    m: Matrix,
    space = 'srgb',
    exact = false,
  ): Paint | null => {
    const back = invert(m);
    const g = style && typeof style === 'object' ? GRADIENTS.get(style) : null;
    if (g) {
      const lut = lutOf(g, space, exact);
      if (!lut || !back) return null;
      const steps = lut.length / 4 - 2;
      const pick = (t: number, out: Float64Array) => {
        if (!Number.isFinite(t)) {
          out.set(NOTHING);
          return;
        }
        // the step a place is in, each mixed at its middle
        const i =
          (t < 0 ? steps : t >= 1 ? steps + 1 : Math.floor(t * steps)) * 4;
        out[0] = lut[i];
        out[1] = lut[i + 1];
        out[2] = lut[i + 2];
        out[3] = lut[i + 3];
      };
      if (g.kind === 'linear') {
        const dx = g.x1 - g.x0;
        const dy = g.y1 - g.y0;
        const len = dx * dx + dy * dy;
        return {
          solid: false,
          at(px, py, out) {
            if (!len) return out.set(NOTHING);
            const [ux, uy] = ap(back, px, py);
            pick(((ux - g.x0) * dx + (uy - g.y0) * dy) / len, out);
          },
        };
      }
      if (g.kind === 'conic') {
        return {
          solid: false,
          at(px, py, out) {
            const [ux, uy] = ap(back, px, py);
            let a = Math.atan2(uy - g.y, ux - g.x) - g.angle;
            a = ((a % TAU) + TAU) % TAU;
            pick(a / TAU, out);
          },
        };
      }
      // radial: the largest ω whose circle holds the point, its radius not
      // negative (HTML 4.12.5.1.10)
      const cdx = g.x1 - g.x0;
      const cdy = g.y1 - g.y0;
      const dr = g.r1 - g.r0;
      const a = cdx * cdx + cdy * cdy - dr * dr;
      return {
        solid: false,
        at(px, py, out) {
          const [ux, uy] = ap(back, px, py);
          const pdx = ux - g.x0;
          const pdy = uy - g.y0;
          const b = pdx * cdx + pdy * cdy + g.r0 * dr;
          const c = pdx * pdx + pdy * pdy - g.r0 * g.r0;
          let w: number;
          if (Math.abs(a) < 1e-12) {
            if (!b) return out.set(NOTHING);
            w = c / (2 * b);
            if (g.r0 + w * dr < 0) return out.set(NOTHING);
          } else {
            const disc = b * b - a * c;
            if (disc < 0) return out.set(NOTHING);
            const root = Math.sqrt(disc);
            const w1 = (b + root) / a;
            const w2 = (b - root) / a;
            const hi = Math.max(w1, w2);
            const lo = Math.min(w1, w2);
            if (g.r0 + hi * dr >= 0) w = hi;
            else if (g.r0 + lo * dr >= 0) w = lo;
            else return out.set(NOTHING);
          }
          pick(w, out);
        },
      };
    }
    const p = style && typeof style === 'object' ? PATTERNS.get(style) : null;
    if (p && back) {
      const pm = invert(p.matrix ?? IDENTITY) ?? IDENTITY;
      const src: Bitmap = p.source;
      const rx = p.repetition === 'repeat' || p.repetition === 'repeat-x';
      const ry = p.repetition === 'repeat' || p.repetition === 'repeat-y';
      return {
        solid: false,
        at(px, py, out) {
          const [ux, uy] = ap(back, px, py);
          const [sx, sy] = ap(pm, ux, uy);
          let ix = Math.floor(sx);
          let iy = Math.floor(sy);
          if (rx) ix = ((ix % src.width) + src.width) % src.width;
          if (ry) iy = ((iy % src.height) + src.height) % src.height;
          if (ix < 0 || iy < 0 || ix >= src.width || iy >= src.height) {
            return out.set(NOTHING);
          }
          const o = (iy * src.width + ix) * 4;
          const alpha = src.data[o + 3] / 255;
          out[0] = (src.data[o] / 255) * alpha;
          out[1] = (src.data[o + 1] / 255) * alpha;
          out[2] = (src.data[o + 2] / 255) * alpha;
          out[3] = alpha;
        },
      };
    }
    return null;
  };

  // --- compositing ---------------------------------------------------------

  /** The operators whose result outside the shape is not what was there:
   *  composited over the whole clip, not over the shape alone. */
  const UNBOUNDED = new Set([
    'copy',
    'source-in',
    'source-out',
    'destination-in',
    'destination-atop',
  ]);
  /** A separable blend mode's function of two straight colours, 0 to 1
   *  (Compositing 1, 5.3). */
  const BLENDS: Partial<Record<string, (s: number, d: number) => number>> = {
    multiply: (s, d) => s * d,
    screen: (s, d) => s + d - s * d,
    overlay: (s, d) => (d <= 0.5 ? 2 * s * d : 1 - 2 * (1 - s) * (1 - d)),
    darken: (s, d) => Math.min(s, d),
    lighten: (s, d) => Math.max(s, d),
    'color-dodge': (s, d) =>
      d === 0 ? 0 : s >= 1 ? 1 : Math.min(1, d / (1 - s)),
    'color-burn': (s, d) =>
      d >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - d) / s),
    'hard-light': (s, d) => (s <= 0.5 ? 2 * s * d : 1 - 2 * (1 - s) * (1 - d)),
    'soft-light': (s, d) => {
      if (s <= 0.5) return d - (1 - 2 * s) * d * (1 - d);
      const g = d <= 0.25 ? ((16 * d - 12) * d + 4) * d : Math.sqrt(d);
      return d + (2 * s - 1) * (g - d);
    },
    difference: (s, d) => Math.abs(s - d),
    exclusion: (s, d) => s + d - 2 * s * d,
  };

  // the non-separable modes, of a colour whole (Compositing 1, 5.9): each
  // writes its straight colour, 0 to 1, into `MIXED`, which saves making an
  // array a pixel. They fell to source-over, and WPT's grids of every
  // operator drew their last four cells as that
  const MIXED = new Float64Array(3);
  const lum = (r: number, g: number, b: number): number =>
    0.3 * r + 0.59 * g + 0.11 * b;
  /** `ClipColor(SetLum(C, l))`, into `MIXED`. */
  const setLum = (r: number, g: number, b: number, l: number): void => {
    const d = l - lum(r, g, b);
    r += d;
    g += d;
    b += d;
    const L = lum(r, g, b);
    const n = Math.min(r, g, b);
    const x = Math.max(r, g, b);
    if (n < 0) {
      r = L + ((r - L) * L) / (L - n);
      g = L + ((g - L) * L) / (L - n);
      b = L + ((b - L) * L) / (L - n);
    }
    if (x > 1) {
      r = L + ((r - L) * (1 - L)) / (x - L);
      g = L + ((g - L) * (1 - L)) / (x - L);
      b = L + ((b - L) * (1 - L)) / (x - L);
    }
    MIXED[0] = r;
    MIXED[1] = g;
    MIXED[2] = b;
  };
  const satOf = (r: number, g: number, b: number): number =>
    Math.max(r, g, b) - Math.min(r, g, b);
  /** `SetLum(SetSat(C, s), l)`, into `MIXED`. */
  const setSatLum = (
    r: number,
    g: number,
    b: number,
    s: number,
    l: number,
  ): void => {
    const n = Math.min(r, g, b);
    const span = Math.max(r, g, b) - n;
    const k = span > 0 ? s / span : 0;
    setLum((r - n) * k, (g - n) * k, (b - n) * k, l);
  };
  const WHOLE_BLENDS: Record<
    string,
    (
      sr: number,
      sg: number,
      sb: number,
      dr: number,
      dg: number,
      db: number,
    ) => void
  > = {
    hue: (sr, sg, sb, dr, dg, db) =>
      setSatLum(sr, sg, sb, satOf(dr, dg, db), lum(dr, dg, db)),
    saturation: (sr, sg, sb, dr, dg, db) =>
      setSatLum(dr, dg, db, satOf(sr, sg, sb), lum(dr, dg, db)),
    color: (sr, sg, sb, dr, dg, db) => setLum(sr, sg, sb, lum(dr, dg, db)),
    luminosity: (sr, sg, sb, dr, dg, db) => setLum(dr, dg, db, lum(sr, sg, sb)),
  };

  /** Composite a source colour, premultiplied, at the coverage `c` it has
   *  there, onto a straight RGBA pixel. */
  /** `blend` for source-over where nothing cuts the draw: the source as
   *  its premultiplied colour and alpha already scaled by the coverage, and
   *  the same bytes as `blend` would make of it. */
  const srcOver = (
    data: Bitmap['data'],
    o: number,
    s0: number,
    s1: number,
    s2: number,
    sa: number,
  ): void => {
    const da = data[o + 3] / 255;
    const fd = 1 - sa;
    let ra = sa + da * fd;
    const rr = s0 + (data[o] / 255) * da * fd;
    const rg = s1 + (data[o + 1] / 255) * da * fd;
    const rb = s2 + (data[o + 2] / 255) * da * fd;
    if (ra > 1) ra = 1;
    if (ra <= 0) {
      data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0;
      return;
    }
    data[o] = (rr / ra) * 255;
    data[o + 1] = (rg / ra) * 255;
    data[o + 2] = (rb / ra) * 255;
    data[o + 3] = ra * 255;
  };
  const blend = (
    data: Bitmap['data'],
    o: number,
    src: Float64Array,
    c: number,
    op: string,
    clip: number,
  ): void => {
    const sa = src[3] * c;
    const da = data[o + 3] / 255;
    const dr = (data[o] / 255) * da;
    const dg = (data[o + 1] / 255) * da;
    const db = (data[o + 2] / 255) * da;
    const s0 = src[0] * c;
    const s1 = src[1] * c;
    const s2 = src[2] * c;
    let fs: number;
    let fd: number;
    switch (op) {
      case 'copy':
        fs = 1;
        fd = 0;
        break;
      case 'destination-over':
        fs = 1 - da;
        fd = 1;
        break;
      case 'source-in':
        fs = da;
        fd = 0;
        break;
      case 'source-out':
        fs = 1 - da;
        fd = 0;
        break;
      case 'source-atop':
        fs = da;
        fd = 1 - sa;
        break;
      case 'destination-in':
        fs = 0;
        fd = sa;
        break;
      case 'destination-out':
        fs = 0;
        fd = 1 - sa;
        break;
      case 'destination-atop':
        fs = 1 - da;
        fd = sa;
        break;
      case 'xor':
        fs = 1 - da;
        fd = 1 - sa;
        break;
      case 'lighter':
        fs = 1;
        fd = 1;
        break;
      case 'clear':
        fs = 0;
        fd = 0;
        break;
      default:
        fs = 1;
        fd = 1 - sa;
    }
    let ra = sa * fs + da * fd;
    let rr = s0 * fs + dr * fd;
    let rg = s1 * fs + dg * fd;
    let rb = s2 * fs + db * fd;
    const mode = BLENDS[op];
    const whole = mode ? undefined : WHOLE_BLENDS[op];
    if (mode && sa > 0 && da > 0) {
      // the colours where both are, mixed by the mode
      const both = sa * da;
      const mix = (s: number, d: number) =>
        mode(Math.min(1, s / sa), Math.min(1, d / da));
      rr = s0 * (1 - da) + dr * (1 - sa) + both * mix(s0, dr);
      rg = s1 * (1 - da) + dg * (1 - sa) + both * mix(s1, dg);
      rb = s2 * (1 - da) + db * (1 - sa) + both * mix(s2, db);
      ra = sa + da - both;
    } else if (whole && sa > 0 && da > 0) {
      const both = sa * da;
      whole(
        Math.min(1, s0 / sa),
        Math.min(1, s1 / sa),
        Math.min(1, s2 / sa),
        Math.min(1, dr / da),
        Math.min(1, dg / da),
        Math.min(1, db / da),
      );
      rr = s0 * (1 - da) + dr * (1 - sa) + both * MIXED[0];
      rg = s1 * (1 - da) + dg * (1 - sa) + both * MIXED[1];
      rb = s2 * (1 - da) + db * (1 - sa) + both * MIXED[2];
      ra = sa + da - both;
    }
    if (clip < 1) {
      ra = da + (ra - da) * clip;
      rr = dr + (rr - dr) * clip;
      rg = dg + (rg - dg) * clip;
      rb = db + (rb - db) * clip;
    }
    if (ra > 1) ra = 1;
    if (ra <= 0) {
      data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0;
      return;
    }
    // a `Uint8ClampedArray` rounds what it is given: half a level more
    // first rounds a value that is a level exactly one up
    data[o] = (rr / ra) * 255;
    data[o + 1] = (rg / ra) * 255;
    data[o + 2] = (rb / ra) * 255;
    data[o + 3] = ra * 255;
  };

  /** How many points a side of each pixel a mask is read at: a mask set
   *  four times as fine as it is drawn is read a raster pixel a point. */
  const MASK_POINTS = 4;

  /** A mask's coverage of the pixels it reaches, through a matrix from its
   *  pixels to a bitmap's. Read at points rather than filtered, so that any
   *  matrix is one path and a fraction of a pixel lands where it should. */
  const coverMask = (
    mask: Uint8Array,
    maskWidth: number,
    ink: number[],
    m: Matrix,
    width: number,
    height: number,
    left = 0,
    top = 0,
  ): Coverage | null => {
    const [a, b, c, d, e, f] = m;
    const det = a * d - b * c;
    if (!det) return null;
    const [u0, v0, u1, v1] = ink;
    const xs = [
      a * u0 + c * v0,
      a * u1 + c * v0,
      a * u0 + c * v1,
      a * u1 + c * v1,
    ];
    const ys = [
      b * u0 + d * v0,
      b * u1 + d * v0,
      b * u0 + d * v1,
      b * u1 + d * v1,
    ];
    const x0 = Math.max(left, Math.floor(Math.min(...xs) + e));
    const y0 = Math.max(top, Math.floor(Math.min(...ys) + f));
    const x1 = Math.min(width, Math.ceil(Math.max(...xs) + e));
    const y1 = Math.min(height, Math.ceil(Math.max(...ys) + f));
    if (x1 <= x0 || y1 <= y0) return null;
    const ia = d / det;
    const ib = -b / det;
    const ic = -c / det;
    const id = a / det;
    const ie = -(ia * e + ic * f);
    const iF = -(ib * e + id * f);
    const w = x1 - x0;
    const cov = new Float32Array(w * (y1 - y0));
    const points = MASK_POINTS * MASK_POINTS * 255;
    for (let y = y0, i = 0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1, i += 1) {
        let sum = 0;
        for (let q = 0; q < MASK_POINTS; q += 1) {
          const py = y + (q + 0.5) / MASK_POINTS;
          for (let p = 0; p < MASK_POINTS; p += 1) {
            const px = x + (p + 0.5) / MASK_POINTS;
            const u = Math.floor(ia * px + ic * py + ie);
            const v = Math.floor(ib * px + id * py + iF);
            if (u >= u0 && u < u1 && v >= v0 && v < v1) {
              sum += mask[v * maskWidth + u];
            }
          }
        }
        cov[i] = sum / points;
      }
    }
    return { x0, y0, x1, y1, cov };
  };

  /** A box blur's widths that three passes of make a Gaussian of `sigma`
   *  (Wells, "Efficient synthesis of Gaussian filters"). */
  const boxWidths = (sigma: number): number[] => {
    const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
    let low = Math.floor(ideal);
    if (low % 2 === 0) low -= 1;
    const high = low + 2;
    const m = Math.round(
      (12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4),
    );
    return [0, 1, 2].map((i) => (i < m ? low : high));
  };
  /** One pass of a box blur across or down a grid. */
  const boxPass = (
    from: Float32Array,
    to: Float32Array,
    w: number,
    h: number,
    r: number,
    across: boolean,
  ): void => {
    const lines = across ? h : w;
    const length = across ? w : h;
    const step = across ? 1 : w;
    const scale = 1 / (2 * r + 1);
    for (let line = 0; line < lines; line += 1) {
      const start = across ? line * w : line;
      let sum = 0;
      for (let k = -r; k <= r; k += 1) {
        if (k >= 0 && k < length) sum += from[start + k * step];
      }
      for (let k = 0; k < length; k += 1) {
        to[start + k * step] = sum * scale;
        const out = k - r;
        const into = k + r + 1;
        if (out >= 0) sum -= from[start + out * step];
        if (into < length) sum += from[start + into * step];
      }
    }
  };
  /** Where a shape's shadow falls, and how much of it there is at each
   *  pixel: the shape's alpha — its coverage times its paint's — moved by
   *  the offset and blurred by a Gaussian of half the blur (HTML
   *  4.12.5.1.18). Null where there is no shadow to draw. */
  const shadowOf = (
    target: Bitmap,
    shape: Coverage,
    draw: Draw,
  ): Coverage | null => {
    const sh = draw.shadow;
    if (!sh || sh.rgba[3] <= 0) return null;
    if (sh.blur <= 0 && sh.x === 0 && sh.y === 0) return null;
    const sigma = sh.blur / 2;
    const pad = sigma > 0 ? Math.ceil(sigma * 3) : 0;
    const w = shape.x1 - shape.x0;
    const h = shape.y1 - shape.y0;
    const W = w + 2 * pad;
    const H = h + 2 * pad;
    if (W * H > 16777216) return null;
    const a = new Float32Array(W * H);
    const src = new Float64Array(4);
    if (draw.paint.solid) draw.paint.at(0, 0, src);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const c = shape.cov[y * w + x];
        if (c <= 0) continue;
        if (!draw.paint.solid) {
          draw.paint.at(shape.x0 + x + 0.5, shape.y0 + y + 0.5, src);
        }
        a[(y + pad) * W + x + pad] = c * src[3];
      }
    }
    if (sigma > 0) {
      const b = new Float32Array(W * H);
      for (const width of boxWidths(sigma)) {
        const r = (width - 1) / 2;
        boxPass(a, b, W, H, r, true);
        boxPass(b, a, W, H, r, false);
      }
    }
    const ox = Math.round(sh.x);
    const oy = Math.round(sh.y);
    const x0 = Math.max(0, shape.x0 - pad + ox);
    const y0 = Math.max(0, shape.y0 - pad + oy);
    const x1 = Math.min(target.width, shape.x1 + pad + ox);
    const y1 = Math.min(target.height, shape.y1 + pad + oy);
    if (x1 <= x0 || y1 <= y0) return null;
    const cw = x1 - x0;
    const cov = new Float32Array(cw * (y1 - y0));
    for (let y = y0; y < y1; y += 1) {
      const sy = y - (shape.y0 - pad + oy);
      for (let x = x0; x < x1; x += 1) {
        const sx = x - (shape.x0 - pad + ox);
        cov[(y - y0) * cw + x - x0] = a[sy * W + sx];
      }
    }
    return { x0, y0, x1, y1, cov };
  };

  /** The rectangle of pixels a shape's coverage is wanted over, `[x0, y0,
   *  x1, y1]`: the bitmap's, and where the context casts a shadow, as far
   *  past it as the shadow reaches from, so that a shape drawn off the
   *  bitmap still casts one onto it (HTML 4.12.5.1.18). */
  const regionOf = (target: Bitmap, draw: Pick<Draw, 'shadow'>): number[] => {
    const sh = draw.shadow;
    const r = [0, 0, target.width, target.height];
    if (!sh || sh.rgba[3] <= 0) return r;
    if (sh.blur <= 0 && sh.x === 0 && sh.y === 0) return r;
    const pad = sh.blur > 0 ? Math.ceil((sh.blur / 2) * 3) : 0;
    const ox = Math.round(sh.x);
    const oy = Math.round(sh.y);
    // far enough for a gigabyte of coverage, and no further
    const most = 8192;
    r[0] = Math.max(-most, Math.min(0, -ox - pad));
    r[1] = Math.max(-most, Math.min(0, -oy - pad));
    r[2] = Math.min(
      target.width + most,
      Math.max(target.width, target.width - ox + pad),
    );
    r[3] = Math.min(
      target.height + most,
      Math.max(target.height, target.height - oy + pad),
    );
    return r;
  };

  /** The pixels of a shadow that the shape drawn over it will cover with its
   *  own colour, whole, taken out of the shadow's coverage: they are written
   *  over as `paintShape` does a colour nothing shows through, so the shadow
   *  under them is never seen, and a window's shadow, which is mostly the
   *  window, is painted only where it shows. */
  const holeOut = (
    target: Bitmap,
    shape: Coverage,
    shadow: Coverage,
    draw: Draw,
  ): void => {
    const src = new Float64Array(4);
    draw.paint.at(0, 0, src);
    if (src[3] * Math.min(1, Math.max(0, draw.alpha)) < 1) return;
    const clip = draw.clip;
    const sw = shape.x1 - shape.x0;
    const cw = shadow.x1 - shadow.x0;
    const x0 = Math.max(0, shape.x0, shadow.x0);
    const x1 = Math.min(target.width, shape.x1, shadow.x1);
    const y0 = Math.max(0, shape.y0, shadow.y0);
    const y1 = Math.min(target.height, shape.y1, shadow.y1);
    for (let y = y0; y < y1; y += 1) {
      let si = (y - shape.y0) * sw + x0 - shape.x0;
      let di = (y - shadow.y0) * cw + x0 - shadow.x0;
      const cut = y * target.width;
      for (let x = x0; x < x1; x += 1, si += 1, di += 1) {
        if (shape.cov[si] >= 1 && (!clip || clip[cut + x] >= 1)) {
          shadow.cov[di] = 0;
        }
      }
    }
  };

  /** A shape's coverage painted into a bitmap, its shadow first where the
   *  context draws one: answers the rectangle it changed. */
  const paintCoverage = (
    target: Bitmap,
    shape: Coverage | null,
    draw: Draw,
  ): number[] | null => {
    const shadow = shape && draw.shadow ? shadowOf(target, shape, draw) : null;
    if (!shadow) return paintShape(target, shape, draw);
    if (draw.op === 'source-over' && draw.paint.solid) {
      holeOut(target, shape!, shadow, draw);
    }
    const [r, g, b, a] = draw.shadow!.rgba;
    const alpha = a / 255;
    const colour = {
      solid: true,
      at(_x: number, _y: number, out: Float64Array) {
        out[0] = (r / 255) * alpha;
        out[1] = (g / 255) * alpha;
        out[2] = (b / 255) * alpha;
        out[3] = alpha;
      },
    };
    const under = paintShape(target, shadow, { ...draw, paint: colour });
    const over = paintShape(target, shape, draw);
    if (!under) return over;
    if (!over) return under;
    return [
      Math.min(under[0], over[0]),
      Math.min(under[1], over[1]),
      Math.max(under[2], over[2]),
      Math.max(under[3], over[3]),
    ];
  };

  /** A shape's coverage painted into a bitmap: answers the rectangle it
   *  changed. */
  const paintShape = (
    target: Bitmap,
    shape: Coverage | null,
    draw: Draw,
  ): number[] | null => {
    const { width, height, data } = target;
    const unbounded = UNBOUNDED.has(draw.op);
    if (!shape && !unbounded) return null;
    const alpha = Math.min(1, Math.max(0, draw.alpha));
    // the shape may reach past the bitmap, where it was covered for its
    // shadow's sake
    const x0 = unbounded ? 0 : Math.max(0, shape!.x0);
    const y0 = unbounded ? 0 : Math.max(0, shape!.y0);
    const x1 = unbounded ? width : Math.min(width, shape!.x1);
    const y1 = unbounded ? height : Math.min(height, shape!.y1);
    if (!unbounded && (x1 <= x0 || y1 <= y0)) return null;
    const src = new Float64Array(4);
    if (draw.paint.solid) draw.paint.at(0, 0, src);
    const clip = draw.clip;
    // a solid colour over what is there, the commonest draw: the shape's
    // rectangle is inside the bitmap's, so no pixel asks whether it is, and
    // one the colour covers whole and nothing cuts is the colour, which is
    // every byte `blend` would make of it (its factors are 1 and 0 there)
    if (!unbounded) {
      const sw = shape!.x1 - shape!.x0;
      const solid = draw.paint.solid;
      const segs = segmentsOf(shape!);
      // a solid colour over what is there, the commonest draw: the shape's
      // rectangle is inside the bitmap's, so no pixel asks whether it is, and
      // one the colour covers whole and nothing cuts is the colour, which is
      // every byte `blend` would make of it (its factors are 1 and 0 there)
      const over = solid && draw.op === 'source-over';
      const full = src[3] * alpha;
      const r255 = src[0] * alpha * 255;
      const g255 = src[1] * alpha * 255;
      const b255 = src[2] * alpha * 255;
      // the colour as the bytes a store makes of it, as one word
      const one = new Uint8ClampedArray(4);
      one[0] = r255;
      one[1] = g255;
      one[2] = b255;
      one[3] = 255;
      const packed = words(one)?.[0] ?? 0;
      const t32 = words(one) ? words(data) : null;
      // where the clip is whole, a row at a time
      const cutRuns =
        over && t32 && full >= 1 && clip ? maskRuns(clip, width) : null;
      const pixels = (py: number, a: number, b: number): void => {
        let ci = (py - shape!.y0) * sw + a - shape!.x0;
        let o = (py * width + a) * 4;
        const cut = py * width;
        for (let px = a; px < b; px += 1, ci += 1, o += 4) {
          const c = shape!.cov[ci];
          if (c <= 0) continue;
          const k = clip ? clip[cut + px] : 1;
          if (k <= 0) continue;
          if (over && k >= 1 && c >= 1 && full >= 1) {
            if (t32) {
              t32[o >> 2] = packed;
              continue;
            }
            data[o] = r255;
            data[o + 1] = g255;
            data[o + 2] = b255;
            data[o + 3] = 255;
            continue;
          }
          if (!solid) draw.paint.at(px + 0.5, py + 0.5, src);
          if (k >= 1 && draw.op === 'source-over') {
            const cc = c * alpha;
            srcOver(
              data,
              o,
              src[0] * cc,
              src[1] * cc,
              src[2] * cc,
              src[3] * cc,
            );
          } else blend(data, o, src, c * alpha, draw.op, k);
        }
      };
      for (let py = y0; py < y1; py += 1) {
        const r = py - shape!.y0;
        for (let i = segs.off[r]; i < segs.off[r + 1]; i += 1) {
          const a = Math.max(x0, shape!.x0 + segs.a[i]);
          const b = Math.min(x1, shape!.x0 + segs.b[i]);
          if (b <= a) continue;
          if (cutRuns && segs.whole[i] && b - a >= 16) {
            const wa = Math.max(a, cutRuns[2 * py]);
            const wb = Math.min(b, cutRuns[2 * py + 1]);
            if (wb - wa >= 16) {
              pixels(py, a, wa);
              t32!.fill(packed, py * width + wa, py * width + wb);
              pixels(py, wb, b);
              continue;
            }
          } else if (over && !clip && t32 && full >= 1 && segs.whole[i]) {
            t32.fill(packed, py * width + a, py * width + b);
            continue;
          }
          pixels(py, a, b);
        }
      }
      return [x0, y0, x1, y1];
    }
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        const k = clip ? clip[py * width + px] : 1;
        if (k <= 0) continue;
        let c = 0;
        if (
          shape &&
          px >= shape.x0 &&
          px < shape.x1 &&
          py >= shape.y0 &&
          py < shape.y1
        ) {
          c =
            shape.cov[(py - shape.y0) * (shape.x1 - shape.x0) + px - shape.x0];
        }
        if (c <= 0 && !unbounded) continue;
        if (!draw.paint.solid) draw.paint.at(px + 0.5, py + 0.5, src);
        blend(data, (py * width + px) * 4, src, c * alpha, draw.op, k);
      }
    }
    return [x0, y0, x1, y1];
  };

  /** Whether a word is its pixel's bytes in order, alpha last: where the
   *  platform is little-endian. */
  const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  /** A bitmap's bytes as words, where they can be. */
  const words = (data: Bitmap['data']): Uint32Array | null =>
    LITTLE &&
    data instanceof Uint8ClampedArray &&
    data.byteOffset % 4 === 0 &&
    data.length % 4 === 0
      ? new Uint32Array(data.buffer, data.byteOffset, data.length >> 2)
      : null;

  /** A place in an image a rounding error off a pixel, as a turn by a half
   *  or a quarter leaves it, as that pixel's: read between two, a colour
   *  half way between two levels went to the other. */
  const onPixel = (v: number): number => {
    const near = Math.round(v);
    return Math.abs(v - near) < 1e-9 ? near : v;
  };
  /** An image's rectangle composited over a bitmap's at a whole pixel and
   *  its own size, source-over: `image`'s commonest case, as `blend` would
   *  have it, pixel for pixel. */
  const blit = (
    target: Bitmap,
    source: Bitmap,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    alpha: number,
    clip?: Float32Array | null,
  ): number[] | null => {
    const a = Math.min(1, Math.max(0, alpha));
    const x0 = Math.max(0, dx);
    const y0 = Math.max(0, dy);
    const x1 = Math.min(target.width, dx + sw);
    const y1 = Math.min(target.height, dy + sh);
    if (x1 <= x0 || y1 <= y0 || !(a > 0)) return null;
    const out = target.data;
    const src = source.data;
    const px = new Float64Array(4);
    // a pixel as one word where the bytes are aligned, so that the commonest
    // pixel, one nothing shows through, is a word read and a word written
    const o32 = words(out);
    const s32 = words(src);
    const opaque = a === 1;
    // pixels of a row from `xa` to `xb`, as the general case has them
    const row = (y: number, xa: number, xb: number): void => {
      let i = ((y - dy + sy) * source.width + (xa - dx + sx)) * 4;
      let o = (y * target.width + xa) * 4;
      let ci = y * target.width + xa;
      for (let x = xa; x < xb; x += 1, i += 4, o += 4, ci += 1) {
        const sa = s32 ? s32[i >> 2] >>> 24 : src[i + 3];
        if (!sa) continue;
        const kc = clip ? clip[ci] : 1;
        if (kc <= 0) continue;
        if (sa === 255 && opaque && kc >= 1) {
          if (s32 && o32) o32[o >> 2] = s32[i >> 2];
          else {
            out[o] = src[i];
            out[o + 1] = src[i + 1];
            out[o + 2] = src[i + 2];
            out[o + 3] = 255;
          }
          continue;
        }
        const k = sa / 255;
        px[0] = (src[i] / 255) * k;
        px[1] = (src[i + 1] / 255) * k;
        px[2] = (src[i + 2] / 255) * k;
        px[3] = k;
        if (kc >= 1) srcOver(out, o, px[0] * a, px[1] * a, px[2] * a, k * a);
        else blend(out, o, px, a, 'source-over', kc);
      }
    };
    // where nothing cuts the row, and the image is drawn whole: a word
    // read and a word written for each pixel nothing shows through
    const whole = (y: number, xa: number, xb: number): void => {
      let i = (y - dy + sy) * source.width + (xa - dx + sx);
      let o = y * target.width + xa;
      for (let x = xa; x < xb; x += 1, i += 1, o += 1) {
        const w = s32![i];
        const sa = w >>> 24;
        if (sa === 255) o32![o] = w;
        else if (sa) {
          const k = sa / 255;
          px[0] = (src[i * 4] / 255) * k;
          px[1] = (src[i * 4 + 1] / 255) * k;
          px[2] = (src[i * 4 + 2] / 255) * k;
          srcOver(out, o * 4, px[0] * a, px[1] * a, px[2] * a, k * a);
        }
      }
    };
    const fast = opaque && s32 !== null && o32 !== null;
    const cutRuns = fast && clip ? maskRuns(clip, target.width) : null;
    for (let y = y0; y < y1; y += 1) {
      if (fast && !clip) {
        whole(y, x0, x1);
      } else if (cutRuns) {
        const wa = Math.max(x0, cutRuns[2 * y]);
        const wb = Math.min(x1, cutRuns[2 * y + 1]);
        if (wb - wa >= 16) {
          row(y, x0, wa);
          whole(y, wa, wb);
          row(y, wb, x1);
        } else row(y, x0, x1);
      } else row(y, x0, x1);
    }
    return [x0, y0, x1, y1];
  };

  /** Whether a point is inside polygons by a rule. */
  /** As far as a path's point is held for a test of what it holds. */
  const HUGE = 1e150;
  const inside = (
    polys: number[][],
    x: number,
    y: number,
    evenodd: boolean,
  ): boolean => {
    if (!finite(x, y)) return false;
    // a point on the outline is inside, as browsers have it
    for (const p of polys) {
      const n = p.length / 2;
      for (let k = 0; k < n; k += 1) {
        const j = (k + 1) % n;
        const ax = p[2 * k];
        const ay = p[2 * k + 1];
        const bx = p[2 * j];
        const by = p[2 * j + 1];
        const dx = bx - ax;
        const dy = by - ay;
        const len = dx * dx + dy * dy;
        if (!len) continue;
        const t = ((x - ax) * dx + (y - ay) * dy) / len;
        if (t < 0 || t > 1) continue;
        const cx = ax + t * dx - x;
        const cy = ay + t * dy - y;
        if (cx * cx + cy * cy < 1e-12) return true;
      }
    }
    let wind = 0;
    for (const p of polys) {
      const n = p.length / 2;
      for (let k = 0; k < n; k += 1) {
        const j = (k + 1) % n;
        const ax = p[2 * k];
        const ay = p[2 * k + 1];
        const bx = p[2 * j];
        const by = p[2 * j + 1];
        if (ay <= y === by <= y) continue;
        const cx = ax + ((y - ay) / (by - ay)) * (bx - ax);
        if (cx > x) wind += by > ay ? 1 : -1;
      }
    }
    return evenodd ? (wind & 1) === 1 : wind !== 0;
  };

  /** A mask's rows' longest runs of whole coverage, as `[from, to)` pairs
   *  of columns of the bitmap, kept by the mask. */
  const MASK_RUNS = new WeakMap<Float32Array, Int32Array>();
  const maskRuns = (mask: Float32Array, width: number): Int32Array => {
    let runs = MASK_RUNS.get(mask);
    if (runs) return runs;
    const height = mask.length / width;
    runs = new Int32Array(height * 2);
    for (let y = 0; y < height; y += 1) {
      let best = 0;
      let from = 0;
      let at = 0;
      const row = y * width;
      for (let x = 0; x <= width; x += 1) {
        if (x < width && mask[row + x] >= 1) continue;
        if (x - at > best) {
          best = x - at;
          from = at;
        }
        at = x + 1;
      }
      runs[2 * y] = from;
      runs[2 * y + 1] = from + best;
    }
    MASK_RUNS.set(mask, runs);
    return runs;
  };
  /** A coverage's runs, row by row (`Coverage.segs`): a draw reads and
   *  writes only the pixels it covers, and a run that is whole is a row of
   *  words where the colour is opaque. Made once for a shape, which a page
   *  that draws the same windows each frame draws again. */
  const segmentsOf = (shape: Coverage): Segments => {
    if (shape.segs) return shape.segs;
    const w = shape.x1 - shape.x0;
    const h = shape.y1 - shape.y0;
    const off = new Int32Array(h + 1);
    const a: number[] = [];
    const b: number[] = [];
    const whole: number[] = [];
    for (let y = 0; y < h; y += 1) {
      off[y] = a.length;
      const lo = shape.lo ? shape.lo[y] : 0;
      const hi = shape.hi ? Math.min(w - 1, shape.hi[y]) : w - 1;
      const row = y * w;
      let start = lo;
      let kind = 0;
      for (let x = lo; x <= hi + 1; x += 1) {
        const c = x <= hi ? shape.cov[row + x] : 0;
        const now = c >= 1 ? 2 : c > 0 ? 1 : 0;
        if (now === kind) continue;
        if (kind) {
          a.push(start);
          b.push(x);
          whole.push(kind === 2 ? 1 : 0);
        }
        start = x;
        kind = now;
      }
    }
    off[h] = a.length;
    return (shape.segs = {
      off,
      a: Int32Array.from(a),
      b: Int32Array.from(b),
      whole: Uint8Array.from(whole),
    });
  };
  const makeClipMask = (
    width: number,
    height: number,
    path: PathData,
    m: Matrix,
    rule: string,
    was: Float32Array | null,
  ): Float32Array => {
    const mask = new Float32Array(width * height);
    const shape = cover(fillPolys(path, m), rule === 'evenodd', width, height);
    if (!shape) return mask;
    const w = shape.x1 - shape.x0;
    for (let y = shape.y0; y < shape.y1; y += 1) {
      const r = y - shape.y0;
      let from = shape.x0;
      let to = shape.x1;
      if (shape.lo && shape.hi) {
        if (shape.hi[r] < shape.lo[r]) continue;
        from = shape.x0 + shape.lo[r];
        to = Math.min(to, shape.x0 + shape.hi[r] + 1);
      }
      for (let x = from; x < to; x += 1) {
        const c = shape.cov[(y - shape.y0) * w + x - shape.x0];
        mask[y * width + x] = was ? c * was[y * width + x] : c;
      }
    }
    return mask;
  };
  /** A number for each mask, so that one cut from another is kept by it. */
  const maskIds = new WeakMap<object, number>();
  let maskCount = 0;
  const maskId = (mask: Float32Array): number => {
    let id = maskIds.get(mask);
    if (!id) maskIds.set(mask, (id = maskCount += 1));
    return id;
  };

  /** What a shape covers, and the masks a clip makes, kept by the shape
   *  and where it is drawn: a page that repaints its whole scene each frame
   *  draws the same windows, borders and clips again, and the coverage is
   *  most of what each costs. Read-only once made, newest last, and held to
   *  a few tens of megabytes. */
  const MEMO_BYTES = 48 << 20;
  const MEMO_FROM = 4096;
  const memo = new Map<string, { v: unknown; bytes: number }>();
  let memoBytes = 0;
  const memoized = <T>(
    key: string,
    size: (v: T) => number,
    make: () => T,
    cmds: number,
  ): T => {
    // a long path costs as much to key as it does to cover
    if (cmds > 2000) return make();
    const hit = memo.get(key);
    if (hit) {
      memo.delete(key);
      memo.set(key, hit);
      return hit.v as T;
    }
    const v = make();
    const bytes = size(v);
    // a small shape costs less to make than to keep
    if (bytes < MEMO_FROM * 4 || bytes > MEMO_BYTES / 4) return v;
    memo.set(key, { v, bytes });
    memoBytes += bytes;
    while (memoBytes > MEMO_BYTES) {
      const [oldest, entry] = memo.entries().next().value as [
        string,
        { bytes: number },
      ];
      memo.delete(oldest);
      memoBytes -= entry.bytes;
    }
    return v;
  };
  const coverBytes = (c: Coverage | null): number => (c ? c.cov.byteLength : 0);

  return {
    classes: { Path2D, CanvasGradient, CanvasPattern },
    newPath: () => new Path(),
    pathOf: (p) => (p && typeof p === 'object' ? (PATHS.get(p) ?? null) : null),
    fill(target, path, m, rule, draw) {
      if (target.rec) {
        target.rec.fill(path.cmds, m, rule, draw.sid);
        return null;
      }
      const [l, t, r, b] = regionOf(target, draw);
      const shape = memoized(
        `f|${rule}|${l},${t},${r},${b}|${m.join(',')}|${path.cmds.join(',')}`,
        coverBytes,
        () => cover(fillPolys(path, m), rule === 'evenodd', r, b, l, t),
        path.cmds.length,
      );
      return paintCoverage(target, shape, draw);
    },
    stroke(target, path, m, style, draw) {
      if (target.rec) {
        target.rec.stroke(
          path.cmds,
          m,
          [
            style.width,
            style.cap,
            style.join,
            style.miterLimit,
            style.dash,
            style.dashOffset,
          ],
          draw.sid,
        );
        return null;
      }
      const [l, t, r, b] = regionOf(target, draw);
      const shape = memoized(
        `s|${l},${t},${r},${b}|${m.join(',')}|${JSON.stringify(style)}|${path.cmds.join(',')}`,
        coverBytes,
        () => cover(strokePolys(path, m, style), false, r, b, l, t),
        path.cmds.length,
      );
      return paintCoverage(target, shape, draw);
    },
    mask(target, mask, width, ink, m, draw) {
      const [l, t, r, b] = regionOf(target, draw);
      const shape = coverMask(mask, width, ink, m, r, b, l, t);
      return paintCoverage(target, shape, draw);
    },
    clipMask(width, height, path, m, rule, was) {
      // the mask a clip makes is the shape's, times the one it is cut from:
      // kept by the shape, and by that mask's own number
      return memoized(
        `c|${width}x${height}|${rule}|${m.join(',')}|${path.cmds.join(',')}|${was ? maskId(was) : 0}`,
        (v: Float32Array) => v.byteLength,
        () => makeClipMask(width, height, path, m, rule, was),
        path.cmds.length,
      );
    },
    contains(path, m, x, y, rule) {
      // a path made under a scale near the largest number reaches infinity,
      // which any matrix makes NaN (0 * Infinity): held at a length no
      // product of two of them overflows, it still holds what it held
      // (WPT's 2d.path.isPointInPath.basic, under scale(Number.MAX_VALUE)).
      // A command's code is small, and is held at itself
      const held = path.cmds.some((v) => !(v <= HUGE && v >= -HUGE))
        ? {
            ...path,
            cmds: path.cmds.map((v) =>
              v > HUGE ? HUGE : v < -HUGE ? -HUGE : v,
            ),
          }
        : path;
      return inside(fillPolys(held, m), x, y, rule === 'evenodd');
    },
    strokeContains(path, m, style, x, y) {
      return inside(strokePolys(path, m, style), x, y, false);
    },
    image(target, source, src, dst, m, smooth, draw) {
      // the source rectangle cut to the image, and the destination with it
      // (HTML 4.12.5.1.14, step 4): what is past the image draws nothing
      let [sx, sy, sw, sh] = src;
      let [dx, dy, dw, dh] = dst;
      const kx = dw / sw;
      const ky = dh / sh;
      if (sx < 0) {
        dx -= sx * kx;
        dw += sx * kx;
        sw += sx;
        sx = 0;
      }
      if (sy < 0) {
        dy -= sy * ky;
        dh += sy * ky;
        sh += sy;
        sy = 0;
      }
      if (sx + sw > source.width) {
        dw -= (sx + sw - source.width) * kx;
        sw = source.width - sx;
      }
      if (sy + sh > source.height) {
        dh -= (sy + sh - source.height) * ky;
        sh = source.height - sy;
      }
      // a sprite: drawn at its size, at a whole pixel, over what is there,
      // with nothing to cut it or cast from it, is a copy a row at a time,
      // which is every pixel the general path would make. The size is the
      // bitmap's pixels, so a page drawing at a device scale (a transform
      // of 2, a destination of half the source) is the same copy
      const scale = m[0];
      if (
        draw.op === 'source-over' &&
        !(draw.shadow && draw.shadow.rgba[3] > 0) &&
        m[1] === 0 &&
        m[2] === 0 &&
        m[3] === scale &&
        scale > 0 &&
        sw === dw * scale &&
        sh === dh * scale &&
        Number.isInteger(dx * scale + m[4]) &&
        Number.isInteger(dy * scale + m[5]) &&
        Number.isInteger(sx) &&
        Number.isInteger(sy) &&
        Number.isInteger(sw) &&
        Number.isInteger(sh)
      ) {
        return blit(
          target,
          source,
          sx,
          sy,
          sw,
          sh,
          dx * scale + m[4],
          dy * scale + m[5],
          draw.alpha,
          draw.clip,
        );
      }
      const path = new Path();
      // nothing of the image is left: the shape is none, which an
      // operator that reaches past it still clears with
      if (sw > 0 && sh > 0 && dw > 0 && dh > 0) path.rect(dx, dy, dw, dh, m);
      const back = invert(m);
      const data = source.data;
      const W = source.width;
      const H = source.height;
      const ux = sw / dw;
      const uy = sh / dh;
      const read = (ix: number, iy: number, w: number, out: Float64Array) => {
        const o = (iy * W + ix) * 4;
        const a = (data[o + 3] / 255) * w;
        out[0] += (data[o] / 255) * a;
        out[1] += (data[o + 1] / 255) * a;
        out[2] += (data[o + 2] / 255) * a;
        out[3] += a;
      };
      const paint: Paint = {
        solid: false,
        at(px, py, out) {
          out[0] = out[1] = out[2] = out[3] = 0;
          if (!back) return;
          const qx = back[0] * px + back[2] * py + back[4];
          const qy = back[1] * px + back[3] * py + back[5];
          const u = sx + (qx - dx) * ux;
          const v = sy + (qy - dy) * uy;
          if (!Number.isFinite(u) || !Number.isFinite(v)) return;
          if (!smooth) {
            const ix = Math.min(W - 1, Math.max(0, Math.floor(u)));
            const iy = Math.min(H - 1, Math.max(0, Math.floor(v)));
            read(ix, iy, 1, out);
            return;
          }
          // clamp-to-edge: a point past the image reads its edge
          const fu = onPixel(Math.min(W - 0.5, Math.max(0.5, u)) - 0.5);
          const fv = onPixel(Math.min(H - 0.5, Math.max(0.5, v)) - 0.5);
          const x0 = Math.floor(fu);
          const y0 = Math.floor(fv);
          const tx = fu - x0;
          const ty = fv - y0;
          const x1 = Math.min(W - 1, x0 + 1);
          const y1 = Math.min(H - 1, y0 + 1);
          read(x0, y0, (1 - tx) * (1 - ty), out);
          if (tx) read(x1, y0, tx * (1 - ty), out);
          if (ty) read(x0, y1, (1 - tx) * ty, out);
          if (tx && ty) read(x1, y1, tx * ty, out);
        },
      };
      const [l, t, r, b] = regionOf(target, draw);
      const shape = cover(fillPolys(path, IDENTITY), false, r, b, l, t);
      return paintCoverage(target, shape, { ...draw, paint });
    },
    solid,
    paintOf,
    describe(style) {
      const g = GRADIENTS.get(style as object);
      if (!g) return null;
      const stops = g.stops.map((o: Any) => [o.offset, ...o.rgba]);
      const mixed = g.stops.some((o: Any) => !o.legacy);
      if (g.kind === 'linear') {
        return { k: 'l', x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, stops, mixed };
      }
      if (g.kind === 'radial') {
        return {
          k: 'r',
          x0: g.x0,
          y0: g.y0,
          r0: g.r0,
          x1: g.x1,
          y1: g.y1,
          r1: g.r1,
          stops,
          mixed,
        };
      }
      return null;
    },
    makeLinear: (x0, y0, x1, y1) =>
      gradient({ kind: 'linear', x0, y0, x1, y1 }),
    makeRadial: (x0, y0, r0, x1, y1, r1) => {
      if (r0 < 0 || r1 < 0) {
        throw new DOMException(
          `The ${r0 < 0 ? 'r0' : 'r1'} provided is less than 0.`,
          'IndexSizeError',
        );
      }
      return gradient({ kind: 'radial', x0, y0, r0, x1, y1, r1 });
    },
    makeConic: (angle, x, y) => gradient({ kind: 'conic', angle, x, y }),
    makePattern: (source, repetition) => {
      const p = Object.create(CanvasPattern.prototype);
      PATTERNS.set(p, { source, repetition, matrix: null });
      return p;
    },
  };
}
