// What a `corner-shape` corner cuts off its box (CSS Borders 4, 3.9), as
// numbers alone: paint, hit testing and a motion path each ask it. A corner's
// shape `k` is its superellipse's: 1 round, 0 a bevel, below 0 curving in,
// and the infinities a square corner and a notch.
import type { CornerShapes } from './style.js';

/**
 * How much every radius is scaled by so that no two opposite corners reach
 * each other (CSS Borders 4, 3.9.3): corners that curve in, a scoop or a
 * notch, can, where two that are round or flatter never do. Each is taken
 * for the convex hull of what it cuts off: a corner curving in cuts that off
 * itself, and one curving out the triangle under its chord. Two such, at
 * opposite corners of the box, touch where the box's diagonal is as long as
 * both are deep, along some line between them.
 */
export function oppositeScale(
  { x, y }: { x: readonly number[]; y: readonly number[] },
  shape: CornerShapes,
  w: number,
  h: number,
): number {
  let least = 1;
  for (const i of [0, 1]) {
    const j = i + 2;
    if (shape[i] >= 0 && shape[j] >= 0) continue;
    if (!(x[i] && y[i] && x[j] && y[j])) continue;
    // how deep a corner's hull is from the corner along a direction: of a
    // superellipse of exponent p, the norm dual to it
    const depth = (at: number, nx: number, ny: number): number => {
      const k = shape[at];
      if (k === Infinity) return 0;
      const a = x[at] * nx;
      const b = y[at] * ny;
      if (k >= 0) return Math.max(a, b);
      if (k === -Infinity) return a + b;
      const p = 2 ** -k;
      const q = p / (p - 1);
      const most = Math.max(a, b);
      return most * ((a / most) ** q + (b / most) ** q) ** (1 / q);
    };
    const room = (turn: number): number => {
      const nx = Math.cos(turn);
      const ny = Math.sin(turn);
      return (w * nx + h * ny) / (depth(i, nx, ny) + depth(j, nx, ny));
    };
    // the direction there is most room in
    const steps = 32;
    let best = 0;
    for (let n = 1; n <= steps; n += 1) {
      if (
        room((n / steps) * (Math.PI / 2)) > room((best / steps) * (Math.PI / 2))
      ) {
        best = n;
      }
    }
    let from = (Math.max(0, best - 1) / steps) * (Math.PI / 2);
    let to = (Math.min(steps, best + 1) / steps) * (Math.PI / 2);
    for (let n = 0; n < 24; n += 1) {
      const a = from + (to - from) / 3;
      const b = to - (to - from) / 3;
      if (room(a) < room(b)) from = a;
      else to = b;
    }
    least = Math.min(least, room((from + to) / 2));
  }
  return least;
}

/** Whether a point is in what a corner of shape `k` cuts off, given how far
 *  it is from the corner across and down as shares of its radii. */
export function cutByCorner(k: number, u: number, v: number): boolean {
  if (u >= 1 || v >= 1 || k === Infinity) return false;
  if (k === -Infinity) return true;
  if (k < 0) return u ** (2 ** -k) + v ** (2 ** -k) < 1;
  return (1 - u) ** (2 ** k) + (1 - v) ** (2 ** k) > 1;
}

/**
 * A corner's curve of shape `k` as points, from one end to the other, each a
 * share of its radii from the corner across and down: from `(1, 0)`, on the
 * side across, to `(0, 1)`.
 */
export function cornerCurve(k: number): [number, number][] {
  if (k === Infinity)
    return [
      [0, 0],
      [0, 1],
    ];
  if (k === -Infinity)
    return [
      [1, 1],
      [0, 1],
    ];
  if (k === 0) return [[0, 1]];
  const steps = 32;
  const power = 2 / 2 ** Math.abs(k);
  const out: [number, number][] = [];
  for (let n = 1; n <= steps; n += 1) {
    const turn = (n / steps) * (Math.PI / 2);
    const c = n === steps ? 0 : Math.cos(turn) ** power;
    const d = n === steps ? 1 : Math.sin(turn) ** power;
    // one curving out is round the corner's inner point, one curving in
    // round the corner itself
    out.push(k > 0 ? [1 - d, 1 - c] : [c, d]);
  }
  return out;
}
