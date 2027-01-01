// The shorthands that set the corners of a side, or a corner's radius and its
// shape together (CSS Borders 4, 3.3 and 3.9): `border-top-radius`,
// `corner-top-left`, `corner-top` and `corner`, each side's logical names
// with them. Every one is its longhands, which the cascade applies one after
// another and a style block keeps, so nothing else here reads them.

import { cornerText, radiiIn } from './borders-specified.js';
import { cornerShapeOf, cornerShapeText } from './corner-shape.js';
import { splitValue } from './values.js';

/** The corners of each side, the first value's first (3.3). */
const SIDE_CORNERS: Record<string, readonly string[]> = {
  top: ['top-left', 'top-right'],
  right: ['top-right', 'bottom-right'],
  bottom: ['bottom-left', 'bottom-right'],
  left: ['top-left', 'bottom-left'],
  'block-start': ['start-start', 'start-end'],
  'block-end': ['end-start', 'end-end'],
  'inline-start': ['start-start', 'end-start'],
  'inline-end': ['start-end', 'end-end'],
};
const ALL_CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

interface CornerSides {
  /** The corners it sets, in the order its values go to them. */
  corners: readonly string[];
  /** Whether it sets their shapes too, as `corner-*` does. */
  shapes: boolean;
}

const CORNER_SIDES: Record<string, CornerSides> = Object.assign(
  Object.create(null) as object,
  { corner: { corners: ALL_CORNERS, shapes: true } },
  Object.fromEntries(
    Object.entries(SIDE_CORNERS).flatMap(([side, corners]) => [
      [`border-${side}-radius`, { corners, shapes: false }],
      [`corner-${side}`, { corners, shapes: true }],
    ]),
  ),
  Object.fromEntries(
    [...new Set(Object.values(SIDE_CORNERS).flat())].map((corner) => [
      `corner-${corner}`,
      { corners: [corner], shapes: true },
    ]),
  ),
);

/** Every one of them. */
export const CORNER_SIDE_NAMES: readonly string[] = Object.keys(CORNER_SIDES);

/** The longhands one sets, the radii and then the shapes; null for a name
 *  that is none of them. */
export function cornerSideNames(name: string): string[] | null {
  const of = CORNER_SIDES[name];
  if (!of) return null;
  const radii = of.corners.map((c) => `border-${c}-radius`);
  return of.shapes
    ? [...radii, ...of.corners.map((c) => `corner-${c}-shape`)]
    : radii;
}

/** One to four values over the corners they are for, as `border-radius`
 *  fills its radii in. */
function filled(values: readonly string[], corners: number): string[] {
  const [a, b = a, c = a, d = b] = values;
  return [a, b, c, d].slice(0, corners);
}

/** The values of `filled` with what it would fill in left out. */
function fewest(values: readonly string[]): string[] {
  const out = [...values];
  while (
    out.length > 1 &&
    filled(out.slice(0, -1), values.length).every((v, i) => v === values[i])
  ) {
    out.pop();
  }
  return out;
}

const WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/;

/** One's longhands for a value, each canonical: null where the name is none
 *  of them or the value is no value of its. A keyword every property takes
 *  is each longhand's. */
export function cornerSideLonghands(
  name: string,
  value: string,
): [string, string][] | null {
  const of = CORNER_SIDES[name];
  const names = cornerSideNames(name);
  if (!of || !names) return null;
  const wide = value.trim().toLowerCase();
  if (WIDE.test(wide)) return names.map((n) => [n, wide]);
  const words = splitValue(value.trim()).filter(Boolean);
  if (!words.length) return null;
  const count = of.corners.length;
  // the shapes are together, before the radii or after them
  const shaped = words.map((w) => of.shapes && cornerShapeOf(w) !== null);
  const first = shaped.indexOf(true);
  const last = shaped.lastIndexOf(true);
  const shapes = first < 0 ? [] : words.slice(first, last + 1);
  if (shapes.length > count) return null;
  if (shapes.some((w) => cornerShapeText(w) === null)) return null;
  if (first > 0 && last < words.length - 1) return null;
  const rest =
    first < 0 ? words : [...words.slice(0, first), ...words.slice(last + 1)];
  let radii: string[];
  if (!rest.length) {
    radii = of.corners.map(() => '0px');
  } else {
    // one corner's two are the radius across and the one down
    const text =
      count === 1 && rest.length === 2 && !rest.includes('/')
        ? rest.join(' / ')
        : rest.join(' ');
    const read = radiiIn(text, count);
    if (!read) return null;
    const across = filled(read[0], count);
    const down = filled(read[1], count);
    radii = across.map((h, i) => cornerText([h, down[i]]));
  }
  const kinds = filled(
    shapes.length ? shapes.map((w) => cornerShapeText(w)!) : ['round'],
    count,
  );
  return names.map((n, i) => [n, i < count ? radii[i] : kinds[i - count]]);
}

/** One read back from its longhands at its shortest: the shapes left out
 *  where every corner is round, and the radii where there are none and a
 *  shape is said. '' where the longhands make none of it, null for a name
 *  that is none of these. */
export function cornerSideComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  const of = CORNER_SIDES[name];
  const names = cornerSideNames(name);
  if (!of || !names) return null;
  const values = names.map(longhand);
  if (values.some((v) => v === null || v === '')) return '';
  const v = values as string[];
  if (v.some((x) => WIDE.test(x) || /\b(?:var|env|attr)\(/i.test(x))) {
    return WIDE.test(v[0]) && v.every((x) => x === v[0]) ? v[0] : '';
  }
  const count = of.corners.length;
  const pairs = v
    .slice(0, count)
    .map((r) => splitValue(r).filter(Boolean))
    .map(([h, d = h]) => [h, d]);
  const across = fewest(pairs.map((p) => p[0])).join(' ');
  const down = fewest(pairs.map((p) => p[1])).join(' ');
  const radii =
    across === down
      ? across
      : count === 1
        ? `${across} ${down}`
        : `${across} / ${down}`;
  const kinds = v.slice(count);
  // a round corner computes to the superellipse it is
  if (kinds.every((k) => k === 'round' || k === 'superellipse(1)'))
    return radii;
  const shapes = fewest(kinds).join(' ');
  return radii === '0px' ? shapes : `${shapes} ${radii}`;
}
