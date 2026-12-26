/**
 * What of a 3D rendering context is painted over what (CSS Transforms 2,
 * 4.1.1, which has planes that cross split by Newell's algorithm): the boxes
 * a context sorts are flat, so of two that overlap where they are drawn one
 * is in front everywhere, or they cross along a line and each is in front on
 * its own side of it.
 *
 * Sorted by the depth of their centres, which is all most contexts need,
 * two that cross are drawn one over the other, and so is a pair whose
 * centres say the reverse of what is true where they meet. So the order is
 * checked first, a pair at a time over what the two share of the screen, and
 * where it holds nothing here costs more than that. Where it does not, the
 * planes are sorted by a binary space partition, as Chromium's compositor
 * sorts its layers, one that crosses another cut in two along the line.
 *
 * Pure: everything is where it is drawn, past any perspective, with the
 * viewer at the far end of z.
 */

/** A corner of a box through its accumulated transform, before the divide. */
export type Corner = readonly [x: number, y: number, z: number, w: number];

type Point = [x: number, y: number, z: number];

/** What a box of the context draws, in its plane. */
export interface Plane {
  /** The corners of what it draws, in order round it: what decides. */
  corners: readonly Corner[];
  /** The corners of everything it may draw, which a cut is made of. */
  reach: readonly Corner[];
}

/** A box, or a part of one, in the order it is painted. */
export interface Piece {
  /** Which, of the planes handed over. */
  index: number;
  /** The polygons on the screen it is cut to, or null for all of it. */
  parts: Point[][] | null;
}

/** How near in depth two planes are one, in pixels: Chromium's. */
const SAME_DEPTH = 0.1;
/** The least two have to share of the screen to be ordered by it. */
const LEAST_AREA = 0.5;
/** The most boxes checked against each other. */
const MOST = 64;
/** The nearest to the viewer's eye that anything is drawn. */
const NEAREST_W = 1e-3;

interface Face {
  index: number;
  points: Point[];
  reach: Point[];
  /** The plane, `z = p·x + q·y + r`. */
  p: number;
  q: number;
  r: number;
  /** How long its normal is, for a distance from it. */
  n: number;
  cut: boolean;
}

/**
 * The order to paint a context's planes in, the furthest first, or null
 * where `order` is right as it is. A plane that is null draws nothing there
 * is to sort, and is painted before the rest.
 */
export function paintOrder(
  planes: readonly (Plane | null)[],
  order: readonly number[],
): Piece[] | null {
  if (planes.length > MOST) return null;
  const faces: (Face | null)[] = planes.map((plane, i) =>
    plane ? faceOf(plane, i) : null,
  );
  if (holdsUp(faces, order)) return null;
  const pieces: Face[] = [];
  partition(
    faces.filter((face): face is Face => face !== null),
    pieces,
  );
  const out: Piece[] = order
    .filter((i) => !faces[i])
    .map((index) => ({ index, parts: null }));
  for (const run of joined(pieces)) {
    const all = pieces.filter((face) => face.index === run[0].index);
    out.push({
      index: run[0].index,
      // all of it in one place in the order is the box as it is
      parts: run.length === all.length ? null : run.map((face) => face.reach),
    });
  }
  return out;
}

/** Whether every two planes that overlap are the way round `order` has
 *  them. */
function holdsUp(
  faces: readonly (Face | null)[],
  order: readonly number[],
): boolean {
  for (let j = 1; j < order.length; j += 1) {
    const over = faces[order[j]];
    if (!over) continue;
    for (let i = 0; i < j; i += 1) {
      const under = faces[order[i]];
      if (!under) continue;
      const shared = overlap(under.points, over.points);
      if (!shared) continue;
      let least = Infinity;
      let most = -Infinity;
      for (const [x, y] of shared) {
        const d = depthAt(over, x, y) - depthAt(under, x, y);
        least = Math.min(least, d);
        most = Math.max(most, d);
      }
      // in one plane, in the order they are painted in it
      const flat = least >= -SAME_DEPTH && most <= SAME_DEPTH;
      if (flat ? over.index < under.index : least < -SAME_DEPTH) return false;
    }
  }
  return true;
}

function depthAt(face: Face, x: number, y: number): number {
  return face.p * x + face.q * y + face.r;
}

/** The furthest planes first: those behind one of them, those in it in the
 *  order they are painted, and those in front of it. */
function partition(faces: Face[], out: Face[]): void {
  if (faces.length < 2) {
    out.push(...faces);
    return;
  }
  // the plane that cuts the fewest of the rest
  let by = faces[0];
  let fewest = Infinity;
  for (const face of faces) {
    let cuts = 0;
    for (const other of faces) if (sideOf(face, other) === 'both') cuts += 1;
    if (cuts < fewest) {
      fewest = cuts;
      by = face;
    }
    if (!cuts) break;
  }
  const back: Face[] = [];
  const same: Face[] = [];
  const front: Face[] = [];
  for (const face of faces) {
    const side = face === by ? 'in' : sideOf(by, face);
    if (side === 'in') same.push(face);
    else if (side === 'back') back.push(face);
    else if (side === 'front') front.push(face);
    else {
      const far = (at: Point): number => away(by, at);
      const near = (at: Point): number => -away(by, at);
      // the piece painted first goes a pixel on under the other, or each
      // covers half of the pixels along the cut and what is behind shows
      // through as a line
      const under = Math.hypot(by.p - face.p, by.q - face.q) / by.n;
      back.push({
        ...face,
        points: cutTo(face.points, far),
        reach: cutTo(face.reach, (at) => far(at) + under),
        cut: true,
      });
      front.push({
        ...face,
        points: cutTo(face.points, near),
        reach: cutTo(face.reach, near),
        cut: true,
      });
    }
  }
  partition(back, out);
  out.push(...same.sort((a, b) => a.index - b.index));
  partition(front, out);
}

/** How far behind a plane a point is, square to it. */
function away(face: Face, [x, y, z]: Point): number {
  return (depthAt(face, x, y) - z) / face.n;
}

/** Which side of a plane another is on. */
function sideOf(by: Face, face: Face): 'in' | 'back' | 'front' | 'both' {
  let back = false;
  let front = false;
  for (const at of face.points) {
    const d = away(by, at);
    if (d > SAME_DEPTH) back = true;
    else if (d < -SAME_DEPTH) front = true;
  }
  return back ? (front ? 'both' : 'back') : front ? 'front' : 'in';
}

/**
 * The pieces of a plane put back together where nothing painted between
 * them is over or under both: a plane is cut by all of the plane that cuts
 * it, which reaches past the box in it, and two pieces painted apart meet in
 * a seam where each covers half a pixel.
 */
function joined(pieces: Face[]): Face[][] {
  const runs: Face[][] = pieces.map((face) => [face]);
  for (let i = 0; i < runs.length; i += 1) {
    if (!runs[i][0].cut) continue;
    for (let j = i + 1; j < runs.length; j += 1) {
      if (runs[j][0].index !== runs[i][0].index) continue;
      const between = runs.slice(i + 1, j);
      if (!between.some((run) => meet(run, runs[i]))) {
        // the first can wait for the second
        runs[j] = [...runs[i], ...runs[j]];
        runs.splice(i, 1);
        i -= 1;
      } else if (!between.some((run) => meet(run, runs[j]))) {
        // or the second go with the first
        runs[i].push(...runs[j]);
        runs.splice(j, 1);
        j -= 1;
        continue;
      }
      break;
    }
  }
  return runs;
}

function meet(a: Face[], b: Face[]): boolean {
  return a.some((one) => b.some((two) => overlap(one.reach, two.reach)));
}

/** A plane as it is drawn, or null for one edge on to the viewer or behind
 *  the eye. */
function faceOf(plane: Plane, index: number): Face | null {
  const points = drawn(plane.corners);
  const [nx, ny, nz] = normalOf(points);
  const n = Math.hypot(nx, ny, nz);
  // twice what it covers of the screen
  if (!(Math.abs(nz) > 2 * LEAST_AREA) || !Number.isFinite(n)) return null;
  const p = -nx / nz;
  const q = -ny / nz;
  let r = 0;
  for (const [x, y, z] of points) r += (z - p * x - q * y) / points.length;
  return {
    index,
    points,
    reach: drawn(plane.reach),
    p,
    q,
    r,
    n: Math.hypot(p, q, 1),
    cut: false,
  };
}

/** Corners past the perspective's divide, less what is behind the eye. */
function drawn(corners: readonly Corner[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < corners.length; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    if (a[3] >= NEAREST_W) out.push([a[0] / a[3], a[1] / a[3], a[2] / a[3]]);
    if (a[3] >= NEAREST_W !== b[3] >= NEAREST_W) {
      const t = (NEAREST_W - a[3]) / (b[3] - a[3]);
      const at = (k: number): number => (a[k] + (b[k] - a[k]) * t) / NEAREST_W;
      out.push([at(0), at(1), at(2)]);
    }
  }
  return out;
}

/** A polygon's normal, twice its area long. */
function normalOf(points: readonly Point[]): Point {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [x, y, z];
}

/** What of a convex polygon a linear function is 0 or more for. */
function cutTo(points: Point[], keep: (at: Point) => number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const da = keep(a);
    const db = keep(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
  }
  return out;
}

/** What two convex polygons share of the screen, or null for next to
 *  nothing. */
function overlap(a: Point[], b: Point[]): Point[] | null {
  if (a.length < 3 || b.length < 3) return null;
  const way = Math.sign(normalOf(b)[2]);
  let out = a;
  for (let i = 0; i < b.length; i += 1) {
    const [x0, y0] = b[i];
    const [x1, y1] = b[(i + 1) % b.length];
    out = cutTo(
      out,
      ([x, y]) => way * ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)),
    );
    if (out.length < 3) return null;
  }
  return Math.abs(normalOf(out)[2]) > 2 * LEAST_AREA ? out : null;
}
