// A canvas's shaped text (the enhanced canvas TextMetrics proposal, as
// Chromium has it): `shapeText()` answers a `ShapedText`, whose `GlyphRun`s —
// a cluster each, or a stretch of one direction — are measured, hit and drawn
// one by one, each where the whole string has it.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and is run
// the first time a page touches any of it: a realm starts with the names
// alone (`lateInterfaces` there).
//
// Where the clusters are is the host's to say (`CanvasText.shape`), in the
// string's own coordinates, from its left edge. What a page reads is from the
// anchor its context's `textAlign` and `textBaseline` gave it as it was
// shaped, which stands whatever the context is set to after.

/** A string as a context's state had it, with everything it is set from. */
export interface TextSpec {
  chars: string;
  align: string;
  baseline: string;
  direction: string;
}

/** What `installDom` hands this. */
export interface ShapedTextDeps {
  DOMException: unknown;
  DOMRectReadOnly: unknown;
  idlAttributes(Interface: unknown): void;
  idlOperations(Interface: unknown, required?: Record<string, number>): void;
  /** Its clusters, as `CanvasText.shape` has them, or null. */
  shape(spec: TextSpec): {
    width: number;
    clusters: [number, number, number, number, number][];
  } | null;
  /** How far left of its anchor a string of a width starts. */
  offset(width: number, align: string, direction: string): number;
  /** How far down from its baseline a string's anchor is. */
  down(spec: TextSpec): number;
  /** The `TextMetrics` of the ranges of a string, `across` how far right of
   *  the string's start they are measured from. */
  metrics(spec: TextSpec, only: string, width: number, across: number): unknown;
}

/** What `installDom` has of this. */
export interface ShapedTextInternals {
  classes: Record<string, unknown>;
  shaped(spec: TextSpec): unknown;
  /** What a run draws, or null for what is no `GlyphRun`. */
  runOf(value: unknown): { spec: TextSpec; range: string } | null;
  /** `TextMetrics.getTextClusters()`, the name `glyphClusters()` had while
   *  the proposal was `TextMetrics`' (Chromium's flag before `shapeText()`),
   *  each cluster with an anchor of its own. */
  clustersOf(spec: TextSpec, given: ArrayLike<unknown>): unknown[];
  /** What `fillTextCluster()` draws and from where, or null for what is no
   *  `TextCluster`. */
  clusterOf(
    value: unknown,
    options: unknown,
  ): { spec: TextSpec; range: string; x: number; y: number } | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function installShapedText(deps: ShapedTextDeps): ShapedTextInternals {
  'use strict';
  type Any = any;
  const { idlAttributes, idlOperations } = deps;
  const DOMException_ = deps.DOMException as Any;
  const Rect = deps.DOMRectReadOnly as Any;
  const KEY = {};
  const RUNS = new WeakMap<object, Any>();
  const TEXTS = new WeakMap<object, Any>();

  /** An `[EnforceRange] unsigned long` (Web IDL 3.2.4.9). */
  const position = (v: Any, where: string): number => {
    const n = Math.trunc(Number(v));
    if (!(n >= 0 && n <= 4294967295)) {
      throw new TypeError(
        `${where}: Value is outside the 'unsigned long' value range.`,
      );
    }
    return n === 0 ? 0 : n;
  };
  const beyond = (where: string, n: number, most: number): Any =>
    new DOMException_(
      `${where}: The index provided (${n}) is greater than the maximum bound (${most}).`,
      'IndexSizeError',
    );

  class GlyphRun {
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
    }
    get start(): number {
      return RUNS.get(this).start;
    }
    get end(): number {
      return RUNS.get(this).end;
    }
    get x(): number {
      return RUNS.get(this).x;
    }
    /** 0: a run is on its string's own baseline. */
    get y(): number {
      return 0;
    }
    get width(): number {
      return RUNS.get(this).width;
    }
    textMetrics(): unknown {
      const r = RUNS.get(this);
      return deps.metrics(r.spec, r.range, r.width, r.left);
    }
  }

  /** Some clusters side by side as one run. */
  const runOver = (t: Any, clusters: Any[]): GlyphRun => {
    const run = new GlyphRun(KEY);
    const start = clusters[0][0];
    const end = clusters[clusters.length - 1][1];
    let left = Infinity;
    let right = -Infinity;
    for (const [, , x, width] of clusters) {
      if (x < left) left = x;
      if (x + width > right) right = x + width;
    }
    RUNS.set(run, {
      spec: t.spec,
      range: `${start}-${end}`,
      start,
      end,
      left,
      x: left - t.offset,
      width: right - left,
    });
    return run;
  };

  /** Where a position in the string is across it, from its left edge. */
  const edgeAt = (t: Any, at: number): number => {
    const { clusters } = t;
    for (const [start, end, x, width, level] of clusters) {
      if (at >= end) continue;
      const part = (at - start) / (end - start);
      return level % 2 ? x + width * (1 - part) : x + width * part;
    }
    const last = clusters[clusters.length - 1];
    if (!last) return 0;
    return last[4] % 2 ? last[2] : last[2] + last[3];
  };

  class ShapedText {
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
    }
    get width(): number {
      return TEXTS.get(this).width;
    }
    /** Its stretches of one direction, from the left. */
    glyphRuns(): GlyphRun[] {
      const t = TEXTS.get(this);
      const groups: Any[][] = [];
      let level = -1;
      for (const cluster of t.clusters) {
        if (cluster[4] !== level) groups.push([]);
        level = cluster[4];
        groups[groups.length - 1].push(cluster);
      }
      return groups
        .map((group) => runOver(t, group))
        .sort((a, b) => RUNS.get(a).left - RUNS.get(b).left);
    }
    /** Its clusters, in the string's order: all, or those a range touches. */
    glyphClusters(start?: Any, end?: Any): GlyphRun[] {
      const t = TEXTS.get(this);
      let from = 0;
      let to = t.length;
      if (arguments.length) {
        const where = "Failed to execute 'glyphClusters' on 'ShapedText'";
        if (arguments.length < 2) {
          throw new TypeError(
            `${where}: 2 arguments required, but only 1 present.`,
          );
        }
        from = position(start, where);
        to = position(end, where);
        if (from >= t.length) throw beyond(where, from, t.length - 1);
        if (to > t.length) throw beyond(where, to, t.length);
      }
      return t.clusters
        .filter((c: Any) => c[0] < to && c[1] > from)
        .map((c: Any) => runOver(t, [c]));
    }
    /** What a selection of a range lights, a rectangle a stretch of one
     *  direction; one with nothing in it is a caret's. */
    selectionRects(start: Any, end: Any): unknown[] {
      const t = TEXTS.get(this);
      const where = "Failed to execute 'selectionRects' on 'ShapedText'";
      let from = position(start, where);
      let to = position(end, where);
      if (from > t.length) throw beyond(where, from, t.length);
      if (to > t.length) throw beyond(where, to, t.length);
      const m = (t.metrics ??= deps.metrics(t.spec, '', t.width, t.offset));
      const rect = (left: number, right: number): unknown =>
        new Rect(
          left - t.offset,
          -m.fontBoundingBoxAscent,
          right - left,
          m.fontBoundingBoxAscent + m.fontBoundingBoxDescent,
        );
      if (from >= to) {
        // a range that ends before it starts is empty, at its end
        from = to = Math.min(from, to);
        const at = edgeAt(t, to);
        return [rect(at, at)];
      }
      const bands: number[][] = [];
      let level = -1;
      for (const [s, e, x, width, l] of t.clusters) {
        if (e <= from || s >= to) continue;
        // of a cluster the range has some of, its share
        const a = (Math.max(from, s) - s) / (e - s);
        const b = (Math.min(to, e) - s) / (e - s);
        const left = l % 2 ? x + width * (1 - b) : x + width * a;
        const right = l % 2 ? x + width * (1 - a) : x + width * b;
        const last = bands[bands.length - 1];
        if (last && l === level) {
          last[0] = Math.min(last[0], left);
          last[1] = Math.max(last[1], right);
        } else bands.push([left, right]);
        level = l;
      }
      return bands
        .sort((a, b) => a[0] - b[0])
        .map(([left, right]) => rect(left, right));
    }
    /** What the ink of a range covers. */
    actualBoundingBox(start: Any, end: Any): unknown {
      const t = TEXTS.get(this);
      const where = "Failed to execute 'actualBoundingBox' on 'ShapedText'";
      const from = position(start, where);
      const to = position(end, where);
      if (from >= t.length) throw beyond(where, from, t.length - 1);
      if (to > t.length) throw beyond(where, to, t.length);
      if (from >= to) return new Rect(0, 0, 0, 0);
      const m: Any = deps.metrics(
        t.spec,
        from || to < t.length ? `${from}-${to}` : '',
        t.width,
        t.offset,
      );
      return new Rect(
        -m.actualBoundingBoxLeft,
        -m.actualBoundingBoxAscent,
        m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
        m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
      );
    }
    /** The position nearest a distance from the anchor. */
    advanceToPosition(advance: Any): number {
      const t = TEXTS.get(this);
      const n = Number(advance);
      if (!Number.isFinite(n)) {
        throw new TypeError(
          "Failed to execute 'advanceToPosition' on 'ShapedText': The provided double value is non-finite.",
        );
      }
      const at = n + t.offset;
      // the cluster it is over, or the one at the end it is past
      let over: Any = null;
      let away = Infinity;
      for (const c of t.clusters) {
        const d = Math.max(c[2] - at, at - c[2] - c[3], 0);
        if (d < away) {
          away = d;
          over = c;
        }
      }
      if (!over) return 0;
      const [start, end, x, width, level] = over;
      return at > x + width / 2 === (level % 2 === 0) ? end : start;
    }
    /** How far from the anchor a position is. */
    positionToAdvance(at: Any): number {
      const t = TEXTS.get(this);
      const where = "Failed to execute 'positionToAdvance' on 'ShapedText'";
      const n = position(at, where);
      if (n > t.length) throw beyond(where, n, t.length);
      return edgeAt(t, n) - t.offset;
    }
  }
  const CLUSTERS = new WeakMap<object, Any>();
  class TextCluster {
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
    }
    get x(): number {
      return CLUSTERS.get(this).x;
    }
    get y(): number {
      return CLUSTERS.get(this).y;
    }
    get start(): number {
      return CLUSTERS.get(this).start;
    }
    get end(): number {
      return CLUSTERS.get(this).end;
    }
    get align(): string {
      return CLUSTERS.get(this).align;
    }
    get baseline(): string {
      return CLUSTERS.get(this).baseline;
    }
  }
  /** A member of `TextClusterOptions`, one of an enum's, or what stands. */
  const chosen = (v: Any, among: string[], or: string): string => {
    if (v === undefined) return or;
    const word = `${v}`;
    if (among.includes(word)) return word;
    throw new TypeError(
      `The provided value '${word}' is not a valid enum value.`,
    );
  };
  const ALIGNS = ['start', 'end', 'left', 'right', 'center'];
  const BASELINES = [
    'top',
    'hanging',
    'middle',
    'alphabetic',
    'ideographic',
    'bottom',
  ];
  idlAttributes(TextCluster);
  idlAttributes(GlyphRun);
  idlOperations(GlyphRun);
  idlAttributes(ShapedText);
  idlOperations(ShapedText, {
    selectionRects: 2,
    actualBoundingBox: 2,
    advanceToPosition: 1,
    positionToAdvance: 1,
  });

  return {
    classes: { GlyphRun, ShapedText, TextCluster },
    shaped(spec) {
      const made = new ShapedText(KEY);
      const { width, clusters } = deps.shape(spec) ?? {
        width: 0,
        clusters: [],
      };
      TEXTS.set(made, {
        spec,
        width,
        clusters,
        length: spec.chars.length,
        offset: deps.offset(width, spec.align, spec.direction),
      });
      return made;
    },
    clustersOf(spec, given) {
      const ranged = given.length > 1 || typeof given[0] === 'number';
      const options = (ranged ? given[2] : given[0]) as Any;
      const text = this.shaped(spec) as ShapedText;
      const runs = ranged
        ? text.glyphClusters(given[0], given[1])
        : text.glyphClusters();
      const align = chosen(options?.align, ALIGNS, spec.align);
      const baseline = chosen(options?.baseline, BASELINES, spec.baseline);
      const y = deps.down(spec) - deps.down({ ...spec, baseline });
      return runs.map((run) => {
        const r = RUNS.get(run);
        const cluster = new TextCluster(KEY);
        CLUSTERS.set(cluster, {
          ...r,
          align,
          baseline,
          x: r.x + deps.offset(r.width, align, spec.direction),
          y,
        });
        return cluster;
      });
    },
    clusterOf(value, options: Any) {
      const c = CLUSTERS.get(value as object);
      if (!c) return null;
      const align = chosen(options?.align, ALIGNS, c.align);
      const baseline = chosen(options?.baseline, BASELINES, c.baseline);
      const x = options?.x === undefined ? c.x : Number(options.x);
      const y = options?.y === undefined ? c.y : Number(options.y);
      // the string is anchored by its left edge, which is where the cluster
      // is less how far along the string it is
      return {
        spec: { ...c.spec, align: 'left', baseline },
        range: c.range,
        x: x - deps.offset(c.width, align, c.spec.direction) - c.left,
        y,
      };
    },
    runOf(value) {
      return RUNS.get(value as object) ?? null;
    },
  };
}
