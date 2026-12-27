// `list-style` and `list-style-image` as a page's script is answered by
// them (CSS Lists 3, 3.1–3.4): what `el.style`'s setter, `setProperty`,
// `cssText` and `CSS.supports()` take, the longhands the shorthand sets,
// and the shorthand read back from them, in the form Chromium, Firefox and
// WebKit write it. The cascade reads both itself (`style.ts`) and is not
// asked, since it drops forms they take.
import { splitValue } from './values.js';

/** What `specifiedValue` answers: a value's canonical text, null where its
 *  property does not take it, undefined where it cannot say. */
type Specify = (prop: string, value: string) => string | null | undefined;
/** What `declarationTaken` answers. */
type Takes = (prop: string, value: string) => boolean | undefined;

// and `light-dark()` of two images (CSS Color 5, 7.2), which
// `background-image` judges as it judges the rest: WPT's css-color/light-dark-
// image had its `list-style-image` refused once #2434 read the property
const IMAGE =
  /^(?:url|(?:-webkit-|-moz-)?(?:repeating-)?(?:linear|radial|conic)-gradient|-webkit-gradient|image|image-set|-webkit-image-set|cross-fade|-webkit-cross-fade|element|paint|light-dark)\(/i;

/** One `<image>`, as `background-image` takes one, in its canonical text;
 *  null where it is none. */
function imageText(
  word: string,
  specify: Specify,
  takes: Takes,
): string | null {
  if (!IMAGE.test(word) || splitValue(word).length !== 1) return null;
  if (takes('background-image', word) === false) return null;
  return specify('background-image', word) ?? word;
}

/** `list-style-image`: `none` or one `<image>`. */
export function listStyleImageSpecified(
  word: string,
  specify: Specify,
  takes: Takes,
): string | null {
  if (word.toLowerCase() === 'none') return 'none';
  return imageText(word, specify, takes);
}

interface ListStyle {
  position: string;
  image: string;
  type: string;
}

/**
 * The longhands a `list-style` comes to: its position, its image and its
 * type, each at most once, in any order, and what it leaves out initial. A
 * `none` is the image's or the type's, whichever is not given otherwise,
 * and one alone is both; a word that could be a position is one where no
 * position is given yet, so `outside outside` is a position and a type.
 */
function partsOf(
  value: string,
  specify: Specify,
  takes: Takes,
): ListStyle | null {
  const words = splitValue(value);
  if (!words.length) return null;
  let position: string | null = null;
  let image: string | null = null;
  let type: string | null = null;
  let nones = 0;
  for (const word of words) {
    const lower = word.toLowerCase();
    if (lower === 'none') {
      nones += 1;
    } else if ((lower === 'inside' || lower === 'outside') && !position) {
      position = lower;
    } else if (IMAGE.test(word) && !image) {
      image = imageText(word, specify, takes);
      if (!image) return null;
    } else if (!type && !IMAGE.test(word)) {
      if (takes('list-style-type', word) === false) return null;
      type = specify('list-style-type', word) ?? word;
    } else {
      return null;
    }
  }
  const free = (image ? 0 : 1) + (type ? 0 : 1);
  if (nones > free) return null;
  if (nones > 0) {
    if (!image) image = 'none';
    if (!type) type = 'none';
  }
  return {
    position: position ?? 'outside',
    image: image ?? 'none',
    type: type ?? 'disc',
  };
}

/** A keyword every property takes. */
const WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;

const LONGHANDS = [
  'list-style-position',
  'list-style-image',
  'list-style-type',
] as const;

/** The shorthand read back: what is not initial, position, image and
 *  type, a `none` for both the image and the type written once, and
 *  `outside` where everything is initial; a position before a type that
 *  is named `inside` or `outside`, or it reads back as the position. */
export function listStyleText(parts: ListStyle): string {
  const out: string[] = [];
  // a type named as a position is one only after a position
  if (parts.position !== 'outside' || /^(?:in|out)side$/i.test(parts.type)) {
    out.push(parts.position);
  }
  if (parts.image !== 'none') out.push(parts.image);
  if (parts.type !== 'disc') out.push(parts.type);
  return out.length ? out.join(' ') : 'outside';
}

/** `list-style` in its canonical form; null where it takes no such value. */
export function listStyleSpecified(
  value: string,
  specify: Specify,
  takes: Takes,
): string | null {
  const parts = partsOf(value, specify, takes);
  return parts ? listStyleText(parts) : null;
}

/** The longhands `list-style` sets; null for another name. A value it
 *  does not take sets each to it, which is what a caller asking only for
 *  their names reads. */
export function listStyleLonghands(
  name: string,
  value: string,
  specify: Specify,
  takes: Takes,
): [string, string][] | null {
  if (name !== 'list-style') return null;
  // a keyword every property takes is each longhand's, and no counter
  // style's name
  const word = value.trim().toLowerCase();
  if (WIDE.test(word)) return LONGHANDS.map((longhand) => [longhand, word]);
  const parts = partsOf(value.trim(), specify, takes);
  return LONGHANDS.map((longhand, i) => [
    longhand,
    parts ? [parts.position, parts.image, parts.type][i] : value,
  ]);
}

/** `list-style` read back from its longhands, '' where one is missing;
 *  null for another name. */
export function listStyleShorthand(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  if (name !== 'list-style') return null;
  const [position, image, type] = LONGHANDS.map(longhand);
  if (position === null || image === null || type === null) return '';
  const wide = [position, image, type].filter((v) => WIDE.test(v));
  if (wide.length) {
    return wide.length === 3 && new Set(wide).size === 1 ? wide[0] : '';
  }
  return listStyleText({ position, image, type });
}
