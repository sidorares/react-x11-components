// The `mask` shorthand as `el.style` keeps it (CSS Masking 1, 7.13): the
// longhands each layer sets, `mask-border` set back to its initial values,
// and the shorthand composed back from them as Chromium writes it — each
// layer's image, position and size, repeat, boxes, compositing operator
// and mode, a component at its initial value left out. The layers' grammar
// is `background`'s, with SVG's boxes, `no-clip`, an operator and a mode
// where `background` has an attachment and a colour.

import { lightDarkImage } from './gradient-syntax.js';
import { backgroundSpecified } from './backgrounds-specified.js';
import { backgroundImageSpecified } from './image-text.js';
import { splitCommas, splitValue } from './values.js';

/** The longhands `mask` sets, in the order `el.style` lists them. */
export const MASK_LONGHANDS = [
  'mask-image',
  'mask-position',
  'mask-size',
  'mask-repeat',
  'mask-origin',
  'mask-clip',
  'mask-composite',
  'mask-mode',
  'mask-border-source',
  'mask-border-slice',
  'mask-border-width',
  'mask-border-outset',
  'mask-border-repeat',
] as const;

/** `mask-border`'s longhands at their initial values, which `mask` sets. */
const BORDER_INITIAL: readonly (readonly [string, string])[] = [
  ['mask-border-source', 'none'],
  ['mask-border-slice', '0'],
  ['mask-border-width', 'auto'],
  ['mask-border-outset', '0'],
  ['mask-border-repeat', 'stretch'],
];

const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;
const PENDING = /\b(?:var|env|attr|random-item|if|inherit)\(/i;
const IMAGE =
  /^(?:url|src|image|image-set|-webkit-image-set|cross-fade|-webkit-cross-fade|element|-moz-element|paint|(?:-webkit-)?(?:repeating-)?(?:linear|radial|conic)-gradient|-webkit-gradient|light-dark)\(/i;
const POSITION_KEYWORD = /^(?:left|right|top|bottom|center)$/i;
const LENGTH =
  /^(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?|(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign|progress)\(.*\))$/i;
const SIZE_KEYWORD = /^(?:auto|cover|contain)$/i;
const REPEAT = /^(?:repeat|space|round|no-repeat)$/i;
const REPEAT_AXIS = /^repeat-[xy]$/i;
const GEOMETRY_BOX =
  /^(?:border-box|padding-box|content-box|fill-box|stroke-box|view-box)$/i;
const OPERATOR = /^(?:add|subtract|intersect|exclude)$/i;
const MODE = /^(?:alpha|luminance|match-source)$/i;

interface Layer {
  image: string;
  position: string;
  size: string;
  repeat: string;
  origin: string;
  clip: string;
  composite: string;
  mode: string;
}

const INITIAL: Layer = {
  image: 'none',
  position: '0% 0%',
  size: 'auto',
  repeat: 'repeat',
  origin: 'border-box',
  clip: 'border-box',
  composite: 'add',
  mode: 'match-source',
};

/** A layer's words, a top-level `/` a word of its own. */
function wordsOf(value: string): string[] {
  const out: string[] = [];
  const slash = (text: string): void => {
    text.split('/').forEach((part, i) => {
      if (i) out.push('/');
      if (part) out.push(part);
    });
  };
  for (const word of splitValue(value)) {
    const close = word.lastIndexOf(')');
    if (close < 0) {
      slash(word);
      continue;
    }
    const head = word.slice(0, word.indexOf('('));
    if (head.includes('/')) {
      slash(head.slice(0, head.lastIndexOf('/') + 1));
      out.push(word.slice(head.lastIndexOf('/') + 1, close + 1));
    } else out.push(word.slice(0, close + 1));
    if (close + 1 < word.length) slash(word.slice(close + 1));
  }
  return out;
}

/** One layer of the shorthand, read; null for one it does not take. */
function readLayer(value: string): Layer | null {
  const words = wordsOf(value.trim());
  if (!words.length) return null;
  const layer: Partial<Layer> = {};
  const boxes: string[] = [];
  let noClip = false;
  for (let i = 0; i < words.length;) {
    const w = words[i];
    const lower = w.toLowerCase();
    if (lower === 'none' || (IMAGE.test(w) && lightDarkImage(w) !== false)) {
      if (layer.image !== undefined) return null;
      layer.image = lower === 'none' ? 'none' : backgroundImageSpecified(w);
      i += 1;
      continue;
    }
    if (POSITION_KEYWORD.test(w) || LENGTH.test(w)) {
      if (layer.position !== undefined) return null;
      let end = i;
      while (
        end < words.length &&
        end - i < 4 &&
        (POSITION_KEYWORD.test(words[end]) || LENGTH.test(words[end]))
      ) {
        end += 1;
      }
      const position = backgroundSpecified(
        'background-position',
        words.slice(i, end).join(' '),
      );
      if (!position) return null;
      layer.position = position;
      i = end;
      if (words[i] === '/') {
        let stop = i + 1;
        while (
          stop < words.length &&
          stop - i - 1 < 2 &&
          (SIZE_KEYWORD.test(words[stop]) ||
            (LENGTH.test(words[stop]) && !POSITION_KEYWORD.test(words[stop])))
        ) {
          stop += 1;
        }
        const size =
          stop > i + 1
            ? backgroundSpecified(
                'background-size',
                words.slice(i + 1, stop).join(' '),
              )
            : null;
        if (!size) return null;
        layer.size = size;
        i = stop;
      }
      continue;
    }
    if (REPEAT_AXIS.test(w) || REPEAT.test(w)) {
      if (layer.repeat !== undefined) return null;
      let end = i + 1;
      if (REPEAT.test(w) && end < words.length && REPEAT.test(words[end])) {
        end += 1;
      }
      const repeat = backgroundSpecified(
        'background-repeat',
        words.slice(i, end).join(' '),
      );
      if (!repeat) return null;
      layer.repeat = repeat;
      i = end;
      continue;
    }
    if (GEOMETRY_BOX.test(w)) {
      if (boxes.length >= 2 || (noClip && boxes.length >= 1)) return null;
      boxes.push(lower);
      i += 1;
      continue;
    }
    if (lower === 'no-clip') {
      if (noClip || boxes.length >= 2) return null;
      noClip = true;
      i += 1;
      continue;
    }
    if (OPERATOR.test(w)) {
      if (layer.composite !== undefined) return null;
      layer.composite = lower;
      i += 1;
      continue;
    }
    if (MODE.test(w)) {
      if (layer.mode !== undefined) return null;
      layer.mode = lower;
      i += 1;
      continue;
    }
    return null;
  }
  // the first box is the origin, and the clip the second, or `no-clip`, or
  // the first again (CSS Masking 1, 7.13)
  if (boxes.length) {
    layer.origin = boxes[0];
    layer.clip = noClip ? 'no-clip' : (boxes[1] ?? boxes[0]);
  } else if (noClip) layer.clip = 'no-clip';
  return { ...INITIAL, ...layer };
}

/** Whether the shorthand takes `value`: true, false, or undefined for one
 *  it cannot say of yet (a CSS-wide keyword, a substitution). */
export function maskTakes(value: string): boolean | undefined {
  const v = value.trim();
  if (CSS_WIDE.test(v) || PENDING.test(v)) return undefined;
  return maskLonghands(v) !== null;
}

/** The longhands `mask: value` sets, each layer's joined by commas, and
 *  `mask-border`'s at their initial values; a CSS-wide keyword each
 *  longhand's; null for a value the shorthand does not take, or one that
 *  is no value yet. */
export function maskLonghands(value: string): [string, string][] | null {
  const v = value.trim();
  if (CSS_WIDE.test(v)) return MASK_LONGHANDS.map((n) => [n, v.toLowerCase()]);
  if (!v || PENDING.test(v)) return null;
  const layers: Layer[] = [];
  for (const part of splitCommas(v)) {
    const layer = readLayer(part);
    if (!layer) return null;
    layers.push(layer);
  }
  const join = (key: keyof Layer): string =>
    layers.map((l) => l[key]).join(', ');
  return [
    ['mask-image', join('image')],
    ['mask-position', join('position')],
    ['mask-size', join('size')],
    ['mask-repeat', join('repeat')],
    ['mask-origin', join('origin')],
    ['mask-clip', join('clip')],
    ['mask-composite', join('composite')],
    ['mask-mode', join('mode')],
    ...BORDER_INITIAL.map(([n, x]): [string, string] => [n, x]),
  ];
}

/** The shorthand from its longhands, as Chromium writes it: '' where one is
 *  missing, waits for a substitution, `mask-border` is not at its initial
 *  values, or the lists are not as long as one another; a CSS-wide keyword
 *  where all say it. */
export function maskComposed(
  longhand: (name: string) => string | null,
): string {
  const values = MASK_LONGHANDS.map((n) => longhand(n));
  if (values.some((v) => v === null)) return '';
  const v = (values as string[]).map((x) => x.trim());
  if (v.some((x) => PENDING.test(x))) return '';
  if (v.some((x) => CSS_WIDE.test(x))) {
    return v.every((x) => x === v[0]) ? v[0] : '';
  }
  for (const [i, [, initial]] of BORDER_INITIAL.entries()) {
    if (v[8 + i] !== initial) return '';
  }
  const lists = v.slice(0, 8).map((x) => splitCommas(x).map((y) => y.trim()));
  const count = lists[0].length;
  if (lists.some((l) => l.length !== count)) return '';
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const [image, position, size, repeat, origin, clip, composite, mode] =
      lists.map((l) => l[i]);
    const words: string[] = [];
    if (image !== 'none') words.push(image);
    if (size !== 'auto' && size !== 'auto auto') {
      words.push(`${position} / ${twoSizes(size)}`);
    } else if (position !== '0% 0%') words.push(position);
    if (repeat !== 'repeat') words.push(repeat);
    if (origin !== 'border-box' || clip !== 'border-box') {
      if (origin === clip) words.push(origin);
      else if (origin === 'border-box' && clip === 'no-clip') words.push(clip);
      else words.push(origin, clip);
    }
    if (composite !== 'add') words.push(composite);
    if (mode !== 'match-source') words.push(mode);
    out.push(words.length ? words.join(' ') : 'none');
  }
  return out.join(', ');
}

/** A size as the shorthand writes it, two values where it is not a keyword
 *  (w3c/csswg-drafts#7802). */
function twoSizes(size: string): string {
  return splitValue(size).length === 1 && !/^(?:cover|contain)$/i.test(size)
    ? `${size} auto`
    : size;
}

/** A block's declarations with the mask longhands, where all are there with
 *  one priority and compose, written as the shorthand where the first of
 *  them stood, as `cssText` writes it (CSSOM 6.7.2). */
export function collapseMasks<
  D extends { prop: string; value: string; important: boolean },
>(
  declarations: readonly D[],
): (D | { prop: string; value: string; important: boolean })[] {
  if (!declarations.some((d) => d.prop === 'mask-border-repeat')) {
    return declarations as D[];
  }
  const names: readonly string[] = MASK_LONGHANDS;
  const last = new Map<string, D>();
  for (const d of declarations) if (names.includes(d.prop)) last.set(d.prop, d);
  if (last.size !== names.length) return declarations as D[];
  const important = last.get(names[0])!.important;
  if ([...last.values()].some((d) => d.important !== important)) {
    return declarations as D[];
  }
  const value = maskComposed((n) => last.get(n)?.value ?? null);
  if (!value) return declarations as D[];
  const out: (D | { prop: string; value: string; important: boolean })[] = [];
  let placed = false;
  for (const d of declarations) {
    if (!names.includes(d.prop)) {
      out.push(d);
      continue;
    }
    if (!placed) {
      out.push({ prop: 'mask', value, important });
      placed = true;
    }
  }
  return out;
}
