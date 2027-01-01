/**
 * `:visited`, as browsers keep it from the page (Selectors 4, 8.2, and the
 * privacy rules every engine follows).
 *
 * An element that is a visited link, or is inside one, has a second style.
 * The cascade works it out with `:visited` matching the visited links and
 * `:link` not matching them (`Cascade._withVisited`). Only its colours are
 * kept, and only paint reads them: the style a box is given is the
 * element's own with those colours over it (`VISITED_PAINT`, read by
 * `Box`'s `style`). Everything a page can read — `getComputedStyle`, a
 * selector query, geometry — reads the element's style, which is the
 * unvisited one. Which links are visited is the host's to say
 * (`HtmlProps.visitedLinks`), and with no answer none is: nothing is stored
 * by construction.
 *
 * Pure: no cascade, no box.
 */

import { rgbaOf } from './color.js';
import type { ComputedStyle } from './style.js';

/** The visited style of an element's style, for its children's visited
 *  styles to inherit from. Only a style a visited link is in has one. */
export const VISITED_STYLE = new WeakMap<ComputedStyle, ComputedStyle>();

/** The style paint draws an element in: its own with its visited style's
 *  colours over it, where any of them differ. */
export const VISITED_PAINT = new WeakMap<ComputedStyle, ComputedStyle>();

/** Whether any style was given one. A box's `style` setter asks the map
 *  only after this is set, so a document with none pays nothing. */
export const visitedSeen = { any: false };

/** The colour fields a visited style may change: Blink's visited-dependent
 *  properties that are fields here. Anything else of the visited style is
 *  left out, so `a:visited { width: 0 }` changes nothing a page can
 *  measure. */
const VISITED_FIELDS = [
  'color',
  'backgroundColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
  'textDecorationColor',
  'textFillColor',
  'textStrokeColor',
  'caretColor',
  'caretTextColor',
  // the lines a box's text is drawn with, each in the colour of the box
  // that set it, which a visited link's own lines and those it propagates
  // are in its visited colour
  'underline',
  'lineThrough',
  'overline',
] as const;

type ColorField = (typeof VISITED_FIELDS)[number];

const LINES = new Set<ColorField>(['underline', 'lineThrough', 'overline']);

/**
 * A colour as paint draws it under a visited link: the visited colour's
 * channels with the unvisited colour's alpha. Where the unvisited colour is
 * transparent, or no colour at all, it stays as it is (Blink's
 * `VisitedDependentColor`). So a visited rule can recolour nothing that an
 * unvisited one did not paint.
 */
export function visitedColor(
  unvisited: string | null,
  visited: string | null,
): string | null {
  if (unvisited === visited || unvisited === null || visited === null) {
    return unvisited;
  }
  const u = rgbaOf(unvisited);
  const v = rgbaOf(visited);
  if (!u || !v || u[3] === 0) return unvisited;
  const ch = (n: number) => Math.round(n * 255);
  if (u[3] === 1) return `rgb(${ch(v[0])}, ${ch(v[1])}, ${ch(v[2])})`;
  return `rgba(${ch(v[0])}, ${ch(v[1])}, ${ch(v[2])}, ${u[3]})`;
}

/** The style paint draws `unvisited` in, given its visited style. Null where
 *  none of its colours differ. */
export function visitedPaintStyle(
  unvisited: ComputedStyle,
  visited: ComputedStyle,
  copy: (style: ComputedStyle) => ComputedStyle,
): ComputedStyle | null {
  let out: ComputedStyle | null = null;
  for (const field of VISITED_FIELDS) {
    const was = unvisited[field] as string | null;
    let to = visited[field] as string | null;
    // a line is the unvisited style's, since only colours are visited, and
    // where the visited style has none it is drawn in the colour its
    // `text-decoration-color` would give one
    if (to === null && LINES.has(field)) {
      to = visited.textDecorationColor ?? visited.color;
    }
    const now = visitedColor(was, to);
    if (now === was) continue;
    out ??= copy(unvisited);
    (out as unknown as Record<ColorField, string | null>)[field] = now;
  }
  const ruleWas = unvisited.columnRule.color;
  // `currentColor` is the visited link's, and a list of colours is no colour
  // a visited rule may set, so its rule is in its initial one (WPT's
  // css-gaps/grid/grid-gap-decorations-025 and -027)
  const ruleTo = visited.columnRule;
  const rule =
    unvisited.columnRule.colors || ruleTo === unvisited.columnRule
      ? ruleWas
      : visitedColor(
          ruleWas,
          ruleTo.colors || /^currentcolor$/i.test(ruleTo.color ?? '')
            ? visited.color
            : ruleTo.color,
        );
  if (rule !== ruleWas && rule !== null) {
    out ??= copy(unvisited);
    out.columnRule = { ...out.columnRule, color: rule };
  }
  // a gradient written with `currentColor` in it, drawn with the visited
  // colour: the same declaration, read against another colour, and nothing
  // a visited rule could write in its place
  const text = unvisited.backgroundImageText;
  if (
    text !== null &&
    text === visited.backgroundImageText &&
    /currentcolor/i.test(text)
  ) {
    out ??= copy(unvisited);
    out.backgroundGradient = visited.backgroundGradient;
    out.backgroundImages = visited.backgroundImages;
  }
  return out;
}
