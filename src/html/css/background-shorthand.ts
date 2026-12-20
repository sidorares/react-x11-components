// The `background` shorthand as `el.style` keeps it (CSS Backgrounds 3,
// 3.10; CSS Backgrounds 4's `border-area`): the longhands each layer sets,
// what it leaves out at its initial value, and the shorthand composed back
// from them as Chromium writes it — each layer's image, position and size,
// repeat, attachment and boxes, a component at its initial value left out,
// and the colour last.

import { backgroundSpecified } from './backgrounds-specified.js';
import { colorSpecified } from './borders-specified.js';
import { backgroundImageSpecified } from './image-text.js';
import { splitCommas, splitValue } from './values.js';

/** The longhands `background` sets, in the order `el.style` lists them. */
export const BACKGROUND_LONGHANDS = [
  'background-image',
  'background-position',
  'background-size',
  'background-repeat',
  'background-attachment',
  'background-origin',
  'background-clip',
  'background-color',
] as const;

const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;
const PENDING = /\b(?:var|env|attr|random-item|if|inherit)\(/i;
const IMAGE =
  /^(?:url|src|image|image-set|-webkit-image-set|cross-fade|-webkit-cross-fade|element|-moz-element|paint|(?:-webkit-)?(?:repeating-)?(?:linear|radial|conic)-gradient|-webkit-gradient|light-dark)\(/i;
const POSITION_KEYWORD = /^(?:left|right|top|bottom|center)$/i;
const LENGTH =
  /^(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?|(?:calc|min|max|clamp|round|mod|rem|abs|sign|progress)\(.*\))$/i;
const SIZE_KEYWORD = /^(?:auto|cover|contain)$/i;
const REPEAT = /^(?:repeat|space|round|no-repeat)$/i;
const REPEAT_AXIS = /^repeat-[xy]$/i;
const ATTACHMENT = /^(?:scroll|fixed|local)$/i;
const VISUAL_BOX = /^(?:border-box|padding-box|content-box)$/i;
const CLIP_ONLY = /^(?:border-area|text)$/i;

interface Layer {
  image: string;
  position: string;
  size: string;
  repeat: string;
  attachment: string;
  origin: string;
  clip: string;
}

const INITIAL: Layer = {
  image: 'none',
  position: '0% 0%',
  size: 'auto',
  repeat: 'repeat',
  attachment: 'scroll',
  origin: 'padding-box',
  clip: 'border-box',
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
    // a `/` inside a function is the function's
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

/** One layer of the shorthand, read; the colour read where `last`. Null for
 *  a layer the shorthand does not take. */
function readLayer(
  value: string,
  last: boolean,
): { layer: Layer; color: string | null } | null {
  const words = wordsOf(value.trim());
  if (!words.length) return null;
  const layer: Partial<Layer> = {};
  let color: string | null = null;
  const boxes: string[] = [];
  const clips: string[] = [];
  let boxesAt = -1;
  for (let i = 0; i < words.length;) {
    const w = words[i];
    const lower = w.toLowerCase();
    if (lower === 'none' || IMAGE.test(w)) {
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
    if (ATTACHMENT.test(w)) {
      if (layer.attachment !== undefined) return null;
      layer.attachment = lower;
      i += 1;
      continue;
    }
    if (VISUAL_BOX.test(w) || CLIP_ONLY.test(w)) {
      // the boxes are one component: what is between them is no part of it
      if (boxesAt >= 0 && boxesAt !== i) return null;
      if (VISUAL_BOX.test(w)) {
        if (boxes.length >= 2) return null;
        boxes.push(lower);
      } else {
        if (clips.includes(lower)) return null;
        clips.push(lower);
      }
      i += 1;
      boxesAt = i;
      continue;
    }
    if (!last || color !== null) return null;
    color = colorSpecified(w);
    if (color === null) return null;
    i += 1;
  }
  if (clips.length) {
    // `border-area` and `text` are clips alone, and the origin is the box
    // said beside them, or the border box (Backgrounds 4, 2.3)
    if (boxes.length > 1) return null;
    const clip = backgroundSpecified('background-clip', clips.join(' '));
    if (!clip) return null;
    layer.clip = clip;
    layer.origin = boxes[0] ?? 'border-box';
  } else if (boxes.length) {
    layer.origin = boxes[0];
    layer.clip = boxes[1] ?? boxes[0];
  }
  return { layer: { ...INITIAL, ...layer }, color };
}

/** Whether the shorthand takes `value`: true, false, or undefined for one
 *  it cannot say of yet (a CSS-wide keyword, a substitution). */
export function backgroundTakes(value: string): boolean | undefined {
  const v = value.trim();
  if (CSS_WIDE.test(v) || PENDING.test(v)) return undefined;
  return backgroundLonghands(v) !== null;
}

/** The longhands `background: value` sets, each layer's joined by commas;
 *  a CSS-wide keyword each longhand's; null for a value the shorthand does
 *  not take, or one that is no value yet. */
export function backgroundLonghands(value: string): [string, string][] | null {
  const v = value.trim();
  if (CSS_WIDE.test(v)) {
    return BACKGROUND_LONGHANDS.map((n) => [n, v.toLowerCase()]);
  }
  if (!v || PENDING.test(v)) return null;
  const parts = splitCommas(v);
  const layers: Layer[] = [];
  let color = 'transparent';
  for (let i = 0; i < parts.length; i += 1) {
    const read = readLayer(parts[i], i === parts.length - 1);
    if (!read) return null;
    layers.push(read.layer);
    if (read.color !== null) color = read.color;
  }
  const join = (key: keyof Layer): string =>
    layers.map((l) => l[key]).join(', ');
  return [
    ['background-image', join('image')],
    ['background-position', join('position')],
    ['background-size', join('size')],
    ['background-repeat', join('repeat')],
    ['background-attachment', join('attachment')],
    ['background-origin', join('origin')],
    ['background-clip', join('clip')],
    ['background-color', color],
  ];
}

/** The shorthand from its longhands, as Chromium writes it: '' where one is
 *  missing, waits for a substitution, or the lists are not as long as one
 *  another; a CSS-wide keyword where all say it. */
export function backgroundComposed(
  longhand: (name: string) => string | null,
): string {
  const values = BACKGROUND_LONGHANDS.map((n) => longhand(n));
  if (values.some((v) => v === null)) return '';
  const v = (values as string[]).map((x) => x.trim());
  if (v.some((x) => PENDING.test(x))) return '';
  if (v.some((x) => CSS_WIDE.test(x))) {
    return v.every((x) => x === v[0]) ? v[0] : '';
  }
  const lists = v.slice(0, 7).map((x) => splitCommas(x).map((y) => y.trim()));
  const count = lists[0].length;
  if (lists.some((l) => l.length !== count)) return '';
  const color = v[7];
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const [image, position, size, repeat, attachment, origin, clip] = lists.map(
      (l) => l[i],
    );
    const words: string[] = [];
    if (image !== 'none') words.push(image);
    if (size !== 'auto') words.push(`${position} / ${twoSizes(size)}`);
    else if (position !== '0% 0%') words.push(position);
    if (repeat !== 'repeat') words.push(repeat);
    if (attachment !== 'scroll') words.push(attachment);
    if (origin !== 'padding-box' || clip !== 'border-box') {
      if (origin === clip) words.push(origin);
      else if (origin === 'border-box' && /border-area|text/.test(clip)) {
        words.push(clip);
      } else words.push(origin, clip);
    }
    if (i === count - 1 && color !== 'transparent') words.push(color);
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

/** A block's declarations with the background longhands, where all are
 *  there with one priority and compose, written as the shorthand where the
 *  first of them stood, as `cssText` writes it (CSSOM 6.7.2). */
export function collapseBackgrounds<
  D extends { prop: string; value: string; important: boolean },
>(
  declarations: readonly D[],
): (D | { prop: string; value: string; important: boolean })[] {
  if (!declarations.some((d) => d.prop === 'background-color')) {
    return declarations as D[];
  }
  const names: readonly string[] = BACKGROUND_LONGHANDS;
  const last = new Map<string, D>();
  for (const d of declarations) if (names.includes(d.prop)) last.set(d.prop, d);
  if (last.size !== names.length) return declarations as D[];
  const important = last.get(names[0])!.important;
  if ([...last.values()].some((d) => d.important !== important)) {
    return declarations as D[];
  }
  const value = backgroundComposed((n) => last.get(n)?.value ?? null);
  if (!value) return declarations as D[];
  const out: (D | { prop: string; value: string; important: boolean })[] = [];
  let placed = false;
  for (const d of declarations) {
    if (!names.includes(d.prop)) {
      out.push(d);
      continue;
    }
    if (!placed) {
      out.push({ prop: 'background', value, important });
      placed = true;
    }
  }
  return out;
}
