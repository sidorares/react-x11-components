// MathML's styling (MathML Core, 2.1 and Appendix A): the user agent's rules
// for MathML elements, the attributes that are presentational hints, and the
// scale `font-size: math` puts on a script.
//
// The user agent's rules are written out here rather than as a sheet. They
// are of an element's parent, its place among its siblings and an attribute
// or two, nearly every one under no type selector — `mfrac > *`,
// `msub > :not(:first-child)` — so as a sheet they would be filed among the
// universal rules every element of every document is asked; as code, an
// element that is no MathML element is asked nothing (`isMathMLElement`).
// The declarations come in the order the sheet's specificity puts them in,
// the later winning, as one candidate of the user agent's, under every rule
// of the HTML sheet.
import type { Element } from 'domhandler';
import { attr, isMathMLElement, tagOf } from '../dom.js';
import type { Declaration } from './parse.js';

const KEPT = new Map<string, Declaration[]>();
const IDS = new WeakMap<Declaration[], number>();

/** A declaration list kept by what it says, since every element of a kind
 *  in the same place has the same one. */
function list(
  key: string,
  make: () => [string, string, boolean?][],
): Declaration[] {
  let kept = KEPT.get(key);
  if (!kept) {
    kept = make().map(([prop, value, important]) => ({
      prop,
      value,
      important: important === true,
    }));
    KEPT.set(key, kept);
    IDS.set(kept, KEPT.size);
  }
  return kept;
}

/** Which of the lists `mathmlUserAgent` answers with this is: what a style
 *  shared by the rules an element matches says of them, since they are no
 *  rule's (`Cascade._styleToShare`). Two `<mn>`s alike in every attribute
 *  are the base and the index of an `<mroot>`. */
export function mathmlListId(list: Declaration[]): number {
  return IDS.get(list) ?? 0;
}

const SCRIPTED = new Set([
  'msub',
  'msup',
  'msubsup',
  'mmultiscripts',
  'munder',
  'mover',
  'munderover',
]);

const isTrue = (value: string | undefined): boolean =>
  value !== undefined && value.toLowerCase() === 'true';

/** An element's MathML user agent declarations, or null for one that is no
 *  MathML element. */
export function mathmlUserAgent(el: Element): Declaration[] | null {
  if (!isMathMLElement(el)) return null;
  const tag = tagOf(el);
  const parent = el.parent;
  const up =
    parent && (parent.type === 'tag' || parent.type === 'script')
      ? (parent as Element)
      : null;
  const upTag = up && isMathMLElement(up) ? tagOf(up) : '';
  // its place among the elements beside it, from 1, and whether an
  // `<mprescripts>` is before it
  let index = 0;
  let prescripts = false;
  if (upTag) {
    for (const sibling of up!.children) {
      if (sibling.type !== 'tag' && sibling.type !== 'script') continue;
      index += 1;
      if (sibling === el) break;
      if (tagOf(sibling as Element) === 'mprescripts') prescripts = true;
    }
  }
  const display = tag === 'math' ? attr(el, 'display')?.toLowerCase() : '';
  const accent = isTrue(up ? attr(up, 'accent') : undefined);
  const accentunder = isTrue(up ? attr(up, 'accentunder') : undefined);
  const key = `${tag}|${display}|${upTag}|${index}|${prescripts}|${accent}|${accentunder}`;
  return list(key, () => {
    const out: [string, string, boolean?][] = [
      ['font-size', 'math'],
      ['display', 'block math'],
      ['writing-mode', 'horizontal-tb', true],
    ];
    switch (tag) {
      case 'math':
        out.push(
          ['direction', 'ltr'],
          ['text-indent', '0'],
          ['letter-spacing', 'normal'],
          ['line-height', 'normal'],
          ['word-spacing', 'normal'],
          ['font-family', 'math'],
          ['font-size', 'inherit'],
          ['font-style', 'normal'],
          ['font-weight', 'normal'],
          ['display', 'inline math'],
          ['math-shift', 'normal'],
          ['math-style', 'compact'],
          ['math-depth', '0'],
        );
        if (display === 'block') {
          out.push(['display', 'block math'], ['math-style', 'normal']);
        } else if (display === 'inline') {
          out.push(['display', 'inline math'], ['math-style', 'compact']);
        }
        break;
      case 'merror':
        out.push(
          ['border', '1px solid red'],
          ['background-color', 'lightyellow'],
        );
        break;
      case 'mphantom':
        out.push(['visibility', 'hidden']);
        break;
      case 'mi':
        out.push(['text-transform', 'math-auto']);
        break;
      case 'mtable':
        out.push(['display', 'inline-table'], ['math-style', 'compact']);
        break;
      case 'mtr':
        out.push(['display', 'table-row']);
        break;
      case 'mtd':
        out.push(
          ['display', 'table-cell'],
          ['text-align', 'center'],
          ['padding', '0.5ex 0.4em'],
        );
        break;
      case 'mfrac':
        out.push(['padding-inline', '1px']);
        break;
      case 'mroot':
      case 'msqrt':
        out.push(['math-shift', 'compact']);
        break;
    }
    if ((upTag === 'semantics' || upTag === 'maction') && index > 1) {
      out.push(['display', 'none']);
    }
    if (upTag === 'mfrac') {
      out.push(['math-depth', 'auto-add'], ['math-style', 'compact']);
      if (index === 2) out.push(['math-shift', 'compact']);
    }
    if (upTag === 'mroot' && index > 1) {
      out.push(['math-depth', 'add(2)'], ['math-style', 'compact']);
    }
    if (SCRIPTED.has(upTag) && index > 1) {
      out.push(['math-depth', 'add(1)'], ['math-style', 'compact']);
    }
    // an accent is the size of its base
    if (
      (index === 2 &&
        ((upTag === 'munder' && accentunder) ||
          (upTag === 'mover' && accent) ||
          (upTag === 'munderover' && accentunder))) ||
      (index === 3 && upTag === 'munderover' && accent)
    ) {
      out.push(['font-size', 'inherit']);
    }
    if (
      (index === 2 && (upTag === 'msub' || upTag === 'msubsup')) ||
      (upTag === 'mmultiscripts' && index % 2 === 0) ||
      (upTag === 'mmultiscripts' && prescripts && index % 2 === 1) ||
      (index === 1 && (upTag === 'mover' || upTag === 'munderover') && accent)
    ) {
      out.push(['math-shift', 'compact']);
    }
    if (upTag === 'mmultiscripts' && prescripts && index % 2 === 0) {
      out.push(['math-shift', 'inherit']);
    }
    return out;
  });
}

/** A `<length-percentage>`'s grammar, near enough to refuse what the legacy
 *  MathML values were — `big`, `veryverythickmathspace`, a unitless number
 *  but zero — which MathML Core reads as no value (2.1.3). */
/** A MathML attribute's `<length-percentage>`: a number with a unit or a
 *  percentage, or 0, and no math function, which MathML Core leaves out of
 *  its attributes (2.1.5). */
const LENGTH_PERCENTAGE =
  /^\s*(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)|[+-]?0*\.?0+)\s*$/i;

export function isLengthPercentage(value: string | undefined): value is string {
  return value !== undefined && LENGTH_PERCENTAGE.test(value);
}

const isPercentage = (value: string): boolean => /%\s*$/.test(value);

/**
 * A MathML element's attributes that are presentational hints (MathML Core,
 * 2.1.2 to 2.1.6, 3.2.5, 3.3.6): `dir`, `mathcolor`, `mathbackground`,
 * `mathsize`, `displaystyle` and `scriptlevel` on every one, `mathvariant`
 * on an `<mi>`, and the sizes of an `<mspace>` and an `<mpadded>`.
 */
export function mathmlHints(
  el: Element,
  push: (prop: string, value: string) => void,
): void {
  const tag = tagOf(el);
  const dir = attr(el, 'dir')?.toLowerCase();
  if (dir === 'rtl' || dir === 'ltr') push('direction', dir);
  const color = attr(el, 'mathcolor');
  if (color) push('color', color);
  const background = attr(el, 'mathbackground');
  if (background) push('background-color', background);
  const size = attr(el, 'mathsize');
  if (isLengthPercentage(size)) push('font-size', size);
  const displaystyle = attr(el, 'displaystyle')?.toLowerCase();
  if (displaystyle === 'true') push('math-style', 'normal');
  else if (displaystyle === 'false') push('math-style', 'compact');
  const scriptlevel = attr(el, 'scriptlevel')?.trim();
  if (scriptlevel !== undefined) {
    const signed = /^([+-])(\d+)$/.exec(scriptlevel);
    if (signed)
      push('math-depth', `add(${signed[1] === '-' ? '-' : ''}${signed[2]})`);
    else if (/^\d+$/.test(scriptlevel)) push('math-depth', scriptlevel);
  }
  if (tag === 'mi' && attr(el, 'mathvariant')?.toLowerCase() === 'normal') {
    push('text-transform', 'none');
  }
  // a length no property of CSS holds, for the layout to read as the
  // element's (`ComputedStyle.mathLengths`)
  const length = (name: string, percent: boolean): string | null => {
    const value = attr(el, name);
    if (!isLengthPercentage(value) || (!percent && isPercentage(value))) {
      return null;
    }
    push(`-rx-math-${name}`, value);
    return value;
  };
  if (tag === 'mspace') {
    const width = attr(el, 'width');
    if (isLengthPercentage(width) && !isPercentage(width)) push('width', width);
    const h = length('height', false);
    const d = length('depth', false);
    if (h && d) push('height', `calc(${h} + ${d})`);
    else if (h || d) push('height', (h ?? d)!);
  } else if (tag === 'mpadded') {
    const width = attr(el, 'width');
    if (isLengthPercentage(width) && !isPercentage(width)) push('width', width);
    for (const name of ['height', 'depth', 'lspace', 'voffset']) {
      length(name, false);
    }
  } else if (tag === 'mo') {
    for (const name of ['lspace', 'rspace', 'minsize', 'maxsize']) {
      length(name, true);
    }
  } else if (tag === 'mfrac') {
    length('linethickness', true);
  }
}

/**
 * The factor `font-size: math` scales the parent's size by, from the depth it
 * inherits to the one it computes to (MathML Core, 4.5): the first two
 * levels down by the parent's font's own `scriptPercentScaleDown` and
 * `scriptScriptPercentScaleDown`, where its MATH table has them, and each
 * level past those by 0.71; and the inverse up.
 */
export function mathFontScale(
  from: number,
  to: number,
  scales: { script: number; scriptScript: number } | null,
): number {
  let a = from;
  let b = to;
  if (a === b) return 1;
  let invert = false;
  if (b < a) {
    [a, b] = [b, a];
    invert = true;
  }
  let steps = b - a;
  let scale = 1;
  if (scales) {
    if (a <= 0 && b >= 2) {
      scale *= scales.scriptScript;
      steps -= 2;
    } else if (a === 1) {
      scale *= scales.scriptScript / scales.script;
      steps -= 1;
    } else if (b === 1) {
      scale *= scales.script;
      steps -= 1;
    }
  }
  scale *= 0.71 ** steps;
  return invert ? 1 / scale : scale;
}

export { isMathMLElement };
