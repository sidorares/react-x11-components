// The display a document is shown on, where it is not a flat screen of one
// piece: a folding screen's posture, and the folds or hinges that cut the
// viewport into segments (Device Posture API; CSS Viewport Segments 1). A
// host hands it in as `<Html foldingScreen>`; what this module does is the
// arithmetic, pure, with no display.

/**
 * A fold or a hinge across the viewport, as WebDriver's display feature is
 * written (CSS Viewport Segments 1, 5.1): `vertical` runs top to bottom
 * and cuts the viewport into a left and a right segment, `horizontal` runs
 * across it. `offset` is how far it starts from the viewport's left or top
 * edge and `maskLength` how wide it is, in CSS pixels.
 */
export interface HtmlDisplayFeature {
  orientation: 'vertical' | 'horizontal';
  offset: number;
  maskLength: number;
}

/** What `<Html foldingScreen>` says of the screen the document is on. */
export interface HtmlDisplay {
  /** The screen's posture (Device Posture API, 2): `folded` where it is
   *  bent part way. Continuous where it is not given. */
  posture?: 'continuous' | 'folded';
  /** The folds or hinges across the viewport. None where it is not given,
   *  the viewport one segment. */
  features?: readonly HtmlDisplayFeature[];
}

/** A screen's orientation (Screen Orientation, 3): one of the four. */
export type HtmlOrientationType =
  | 'portrait-primary'
  | 'portrait-secondary'
  | 'landscape-primary'
  | 'landscape-secondary';

/** What `<Html screenOrientation>` says of the screen: the way it is turned,
 *  and which way it stands at an angle of 0, landscape where it is not given.
 *  WebDriver BiDi's `emulation.ScreenOrientation` has this shape. */
export interface HtmlScreenOrientation {
  type: HtmlOrientationType;
  natural?: 'landscape' | 'portrait';
}

const ORIENTATION_TYPES: readonly string[] = [
  'portrait-primary',
  'portrait-secondary',
  'landscape-primary',
  'landscape-secondary',
];

/** The angle a screen turned to `type` is at from its natural orientation
 *  (Screen Orientation, "screen orientation values lists"): the primary
 *  orientation of its natural kind at 0, the other kind's primary at 90, and
 *  the secondaries at 180 and 270. Null for what is no orientation. */
export function orientationAngle(
  orientation: HtmlScreenOrientation | null | undefined,
): number | null {
  if (!orientation || !ORIENTATION_TYPES.includes(orientation.type)) {
    return null;
  }
  const natural = orientation.natural === 'portrait' ? 'portrait' : 'landscape';
  const other = natural === 'portrait' ? 'landscape' : 'portrait';
  const order = [
    `${natural}-primary`,
    `${other}-primary`,
    `${natural}-secondary`,
    `${other}-secondary`,
  ];
  return order.indexOf(orientation.type) * 90;
}

/** A segment of the viewport, in CSS pixels from its corner. */
export interface ViewportSegment {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What the cascade and the page are told of a display: its posture, and the
 * viewport's segments, `columns` across and `rows` down, row by row from the
 * top left (CSS Viewport Segments 1, 4 and 6).
 */
export interface DisplayShape {
  posture: 'continuous' | 'folded';
  columns: number;
  rows: number;
  segments: ViewportSegment[];
}

/**
 * The shape of a display over a viewport of a size. A feature that does
 * not lie wholly inside the viewport cuts nothing, so the viewport is one
 * segment wherever no feature divides it, as Chromium reads a window that
 * spans no fold.
 */
export function displayShape(
  display: HtmlDisplay | null | undefined,
  width: number,
  height: number,
): DisplayShape {
  const posture = display?.posture === 'folded' ? 'folded' : 'continuous';
  // the cuts across (x) and down (y), each the start and end of a mask
  const across: [number, number][] = [];
  const down: [number, number][] = [];
  for (const f of display?.features ?? []) {
    const start = Number(f.offset);
    const end = start + Math.max(0, Number(f.maskLength) || 0);
    const edge = f.orientation === 'vertical' ? width : height;
    if (!Number.isFinite(start) || start <= 0 || end >= edge) continue;
    (f.orientation === 'vertical' ? across : down).push([start, end]);
  }
  const spans = (
    cuts: [number, number][],
    edge: number,
  ): [number, number][] => {
    cuts.sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    let at = 0;
    for (const [start, end] of cuts) {
      if (start <= at) {
        at = Math.max(at, end);
        continue;
      }
      out.push([at, start]);
      at = end;
    }
    out.push([at, edge]);
    return out;
  };
  const xs = spans(across, width);
  const ys = spans(down, height);
  const segments: ViewportSegment[] = [];
  for (const [top, bottom] of ys) {
    for (const [left, right] of xs) {
      segments.push({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      });
    }
  }
  return { posture, columns: xs.length, rows: ys.length, segments };
}

/** A key that moves whenever the shape does. */
export function displayKey(shape: DisplayShape | null): string {
  if (!shape) return '';
  return `${shape.posture} ${shape.segments
    .map((s) => `${s.x},${s.y},${s.width},${s.height}`)
    .join(' ')}`;
}

/**
 * An `env(viewport-segment-*)` of a shape (CSS Environment Variables 1,
 * 3.2), at `x` across and `y` down, as a length; undefined where the
 * viewport is one segment, which defines none of them, or the indices name
 * none.
 */
export function segmentEnvironment(
  shape: DisplayShape | null,
  name: string,
  indices: readonly number[],
): string | undefined {
  if (!shape || shape.segments.length < 2 || indices.length !== 2) return;
  const [x, y] = indices;
  if (!(x >= 0 && x < shape.columns && y >= 0 && y < shape.rows)) return;
  const s = shape.segments[y * shape.columns + x];
  const value =
    name === 'viewport-segment-top'
      ? s.y
      : name === 'viewport-segment-left'
        ? s.x
        : name === 'viewport-segment-bottom'
          ? s.y + s.height
          : name === 'viewport-segment-right'
            ? s.x + s.width
            : name === 'viewport-segment-width'
              ? s.width
              : name === 'viewport-segment-height'
                ? s.height
                : undefined;
  return value === undefined ? undefined : `${value}px`;
}
