// A declaration's value as `el.style` keeps it (CSSOM 6.7, "set a CSS
// declaration"): parsed against the property's grammar, and kept in its
// canonical form, or not kept at all where it is no value of the property.
// Only the properties this engine reads a grammar for answer; any other is
// kept as it was written, as it always was here, so a value a page sets and
// reads back is never lost to a grammar this has not got.

import { counterStyleName } from './counter-styles.js';
import { clampComposed, clampLonghands } from './line-clamp.js';
import { maskComposed, maskLonghands, maskTakes } from './mask-shorthand.js';
import {
  backgroundComposed,
  backgroundLonghands,
  positionComposed,
  positionLonghands,
  backgroundTakes,
} from './background-shorthand.js';
import { parseWhiteSpace, whiteSpaceText } from './white-space.js';
import {
  gapRuleComposed,
  gapRuleLonghands,
  gapRuleSpecified,
} from './gap-rule-specified.js';
import { colorLayersText, colorValid } from './color-syntax.js';
import {
  GRAMMARS,
  textDecorationParts,
  textDecorationText,
} from './grammars.js';
import {
  fontLonghands,
  fontShorthandComposed,
  fontSpecified,
} from './font-specified.js';
import {
  OVERSCROLL_KEYWORDS,
  PASSIVE,
  interestDelayComposed,
  interestDelayLonghands,
  PAGE_BREAKS,
  pageBreakLonghand,
  pageBreakText,
  offsetComposed,
  offsetLonghands,
} from './passive-properties.js';
import { lengthIn, parseTransform, webkitLengths } from './transform.js';
import { parseMathFactor } from './calc.js';
import { parseFilter } from './filter.js';
import {
  POINTER_EVENTS,
  borderImageTakes,
  cascadeTakes,
  containerNamesOf,
  containerTypeOf,
  maskShorthandTakes,
  standardName,
} from './style.js';
import {
  CORNER_SHAPE_SHORTHANDS,
  cornerShapeComposed,
  cornerShapeLonghands,
  cornerShapeText,
} from './corner-shape.js';
import {
  cornerSideComposed,
  cornerSideLonghands,
  cornerSideNames,
} from './corner-sides.js';
import {
  NO_TRANSITIONS,
  TRANSITION_LONGHANDS,
  easingSpecified,
  transitionItemText,
  transitionLonghand,
  transitionLonghandsOf,
} from './animation.js';
import {
  backgroundSpecified,
  filterSpecified,
  positionSpecified,
} from './backgrounds-specified.js';
import {
  borderComposed,
  borderLonghands,
  borderSpecified,
  colorPropertySpecified,
} from './borders-specified.js';
import { positionAreaText } from './anchor.js';
import { serializeMath } from './calc-tree.js';
import {
  backgroundImageSpecified,
  imageSetResolutionsOk,
} from './image-text.js';
import {
  crossFadeSyntax,
  gradientSyntax,
  lightDarkImage,
} from './gradient-syntax.js';
import {
  mathAngle,
  mathLengthPercentage,
  mathNumber,
  specifiedMath,
} from './math.js';
import { CALC_SIZE, calcSizeSpecified } from './calc-size.js';
import {
  ANIMATION_LONGHANDS,
  NO_ANIMATIONS,
  animationItemText,
  animationLonghand,
  animationLonghandsOf,
} from './animation.js';
import { parseAnimationRanges, parseEdges } from './triggers.js';
import {
  triggerComposed,
  triggerLonghands,
  triggerSpecified,
} from './triggers-specified.js';
import { parseShapeFunction } from './shape-function.js';
import {
  LIGHT_DARK,
  SYSTEM_COLOR,
  colorSchemeKeywords,
  specifiedColorText,
  usedColorScheme,
} from './color.js';
import { parseObjectViewBox } from './object-view-box.js';
import {
  basicShapeSpecified,
  shapeMarginSpecified,
  shapeOutsideSpecified,
  shapeThresholdSpecified,
} from './shape-outside.js';
import { parseDecorationInset } from './decoration-inset.js';
import { textIndentParts } from './text-indent.js';
import {
  parseTextTransform,
  parseWordSpaceTransform,
} from './text-transform.js';
import { parseTextAutospace } from './autospace.js';
import {
  parseTextBox,
  parseTextBoxEdge,
  parseTextBoxTrim,
  textBoxText,
} from './text-box.js';
import {
  isMathFunction,
  parseColor,
  parseLength,
  parseZoom,
  splitCommas,
  splitValue,
} from './values.js';
import {
  GRID_SPECIFIED,
  gridLonghands,
  gridShorthand,
  gridSpecified,
} from './grid-specified.js';
import {
  ALIGN_SPECIFIED,
  alignLonghands,
  alignShorthand,
  alignSpecified,
} from './align-specified.js';
import {
  BOX_SPECIFIED,
  boxLonghands,
  boxShorthand,
  boxSpecified,
} from './box-specified.js';
import {
  listStyleImageSpecified,
  listStyleLonghands,
  listStyleShorthand,
  listStyleSpecified,
} from './list-specified.js';
import {
  closingParen,
  hasIdentFunction,
  hasVar,
  validIdents,
  validVars,
} from './vars.js';
import {
  canonicalRandoms,
  hasRandom,
  representative,
  validRandoms,
} from './random.js';
import { contentSpecified, symbolsText } from './content-specified.js';
import { cursorSpecified } from './cursor.js';
import { MARKER_LONGHANDS, SVG_PROPERTIES } from './svg-properties.js';
import type { UnitContext } from './values.js';

/** What a value is read against where it is only checked: its lengths
 *  are any lengths. */
const CHECK: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };

/** What every property takes. */
const CSS_WIDE = /^(inherit|initial|unset|revert|revert-layer|revert-rule)$/;

/** The keywords of a list of containments, in the order its grammar writes
 *  them (CSS Containment 2, 2). */
const CONTAIN_ORDER = ['size', 'inline-size', 'layout', 'style', 'paint'];

const GEOMETRY_BOXES =
  /^(margin-box|border-box|half-border-box|padding-box|content-box|fill-box|stroke-box|view-box)$/i;

/**
 * `prop`'s value `value` as a declaration keeps it: its canonical text, or
 * null for a value the property does not take — which leaves the
 * declaration as it was — and undefined where this has no grammar for it.
 */
/** What an animation's name is written as a string for: what would
 *  otherwise read as `none` or a keyword every property takes. */
const NAME_AS_STRING =
  /^(?:none|initial|inherit|unset|revert|revert-layer|revert-rule|default)$/i;

/** Properties whose every value is one of a few keywords. */
/** What an axis of `overflow` takes (CSS Overflow 3, 3.1). */
const OVERFLOW_KEYWORDS = new Set([
  'visible',
  'hidden',
  'clip',
  'scroll',
  'auto',
]);

/** What an axis of `overscroll-behavior` takes (CSS Overscroll Behavior
 *  1, 3). */
const OVERSCROLL = new Set(OVERSCROLL_KEYWORDS);

const KEYWORD_ONLY: Record<string, ReadonlySet<string>> = {
  'overflow-x': OVERFLOW_KEYWORDS,
  'overflow-y': OVERFLOW_KEYWORDS,
  'overflow-block': OVERFLOW_KEYWORDS,
  'overflow-inline': OVERFLOW_KEYWORDS,
  'overscroll-behavior-block': OVERSCROLL,
  'overscroll-behavior-inline': OVERSCROLL,
  overlay: new Set(['none', 'auto']),
  'backface-visibility': new Set(['visible', 'hidden']),
  isolation: new Set(['auto', 'isolate']),
};

/** Each corner's own shape, physical and logical (CSS Borders 4, 3.9.1). */
const CORNER_LONGHANDS = new Set([
  'corner-top-left-shape',
  'corner-top-right-shape',
  'corner-bottom-right-shape',
  'corner-bottom-left-shape',
  'corner-start-start-shape',
  'corner-start-end-shape',
  'corner-end-start-shape',
  'corner-end-end-shape',
]);

const ANGLE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:deg|grad|rad|turn)$/i;
const NUMBER_TOKEN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/;

/**
 * `rotate` (CSS Transforms 2, 4.1): `none`, an angle, or an angle and an
 * axis — `x`, `y`, `z` or three numbers — either side of it; written as
 * Chromium writes it back, the axis first, `x` or `y` for one along it
 * (the angle turned back for one the other way), and none for `z`. Null
 * for none; a math function is the cascade's.
 */
function rotateSpecified(value: string): string | null | undefined {
  if (value.toLowerCase() === 'none') return 'none';
  if (value.includes('(')) return undefined;
  const words = splitValue(value);
  const at = words.findIndex((w) => ANGLE.test(w));
  if (at < 0 || (at !== 0 && at !== words.length - 1)) return null;
  const angle = words[at].toLowerCase();
  const axis = words.filter((_, i) => i !== at);
  if (!axis.length) return angle;
  let v: number[];
  if (axis.length === 1) {
    const k = axis[0].toLowerCase();
    if (k === 'x') v = [1, 0, 0];
    else if (k === 'y') v = [0, 1, 0];
    else if (k === 'z') v = [0, 0, 1];
    else return null;
  } else if (axis.length === 3 && axis.every((w) => NUMBER_TOKEN.test(w))) {
    v = axis.map(Number);
  } else {
    return null;
  }
  const turned = (sign: number): string =>
    sign < 0 ? (angle.startsWith('-') ? angle.slice(1) : `-${angle}`) : angle;
  const [x, y, z] = v;
  if (x && !y && !z) return `x ${turned(x)}`;
  if (!x && y && !z) return `y ${turned(y)}`;
  if (!x && !y && z) return turned(z);
  return `${v.map((n) => String(n + 0)).join(' ')} ${angle}`;
}

/**
 * `scale` (CSS Transforms 2, 4.2): `none`, or one to three numbers or
 * percentages, written as Chromium writes them back: each a number, a
 * depth of 1 left out, and a height the same as the width with it, and a
 * math function simplified, a number or a percentage as it was. Null for
 * none, and undefined where a function is none this can say.
 */
function scaleSpecified(value: string): string | null | undefined {
  if (value.toLowerCase() === 'none') return 'none';
  const words = splitValue(value);
  if (!words.length || words.length > 3) return null;
  if (value.includes('(')) {
    const out: string[] = [];
    for (const w of words) {
      const one = w.includes('(') ? specifiedMath('scale', w) : factorText(w);
      if (typeof one !== 'string') return one;
      out.push(one);
    }
    return out.join(' ');
  }
  const n: number[] = [];
  for (const w of words) {
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/i.exec(w);
    if (!m) return null;
    n.push(m[2] ? Number(m[1]) / 100 : Number(m[1]));
  }
  const text = (x: number): string => String(Math.round(x * 1e6) / 1e6 + 0);
  const [x, y = x, z = 1] = n;
  if (z !== 1) return `${text(x)} ${text(y)} ${text(z)}`;
  return y === x ? text(x) : `${text(x)} ${text(y)}`;
}

/** A factor of a `scale` as a number, and null for what is none. */
function factorText(word: string): string | null {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/i.exec(word);
  if (!m) return null;
  const n = m[2] ? Number(m[1]) / 100 : Number(m[1]);
  return String(Math.round(n * 1e6) / 1e6 + 0);
}

/** An argument of a `random()` as the property specifies a math function
 *  of it: `10 * 100px` is `1000px` and `1turn` in an angle `360deg`. One
 *  the property's math does not judge is as written. */
function simplifiedArg(prop: string, arg: string): string {
  const written = arg.trim();
  const math = specifiedMath(prop, `calc(${written})`);
  if (typeof math !== 'string') return written;
  const single = /^calc\(([^()\s,]+)\)$/.exec(math);
  return single ? single[1] : math;
}

/**
 * Whether a property takes a value, as a page's script is answered:
 * `el.style`'s setter, `cssText`, a rule's `style` and `CSS.supports()`.
 * A property whose grammar is read here answers by it; any other by what
 * the cascade makes of the value (`cascadeTakes`), where it can say.
 * Undefined where neither can, and the value is kept as written. A sheet's
 * `@supports` asks the same of what the cascade takes, and leaves open what
 * only a browser does (`supportsCondition`).
 */
export function declarationTaken(
  prop: string,
  value: string,
): boolean | undefined {
  // a `var()` or an `env()` that is no substitution, `env()` with no name,
  // makes its declaration invalid as it is parsed, so the one before it
  // stands, as a sheet's does (CSS Custom Properties 1, 3)
  if (hasVar(value) && !validVars(value)) return false;
  // an `ident()`'s arguments may be anything until they are substituted,
  // but nothing, a list or a `{}` block (CSS Values 5, 6.2)
  if (hasIdentFunction(value) && !prop.startsWith('--') && !validIdents(value))
    return false;
  // `all` takes a CSS-wide keyword and no other value (CSS Cascade 5, 3.2),
  // or one a substitution makes, which is known once it is made
  if (prop.toLowerCase() === 'all') {
    return (
      /^\s*(?:inherit|initial|unset|revert|revert-layer|revert-rule)\s*$/i.test(
        value,
      ) || /(?:var|attr|env|if|random-item)\(/i.test(value)
    );
  }
  // a `random()` is a math function of its arguments' type (CSS Values 5,
  // 8.2), checked as one where none of it is substituted: as a calculation
  // of the minimum's type, which its maximum and its step have to be of
  if (hasRandom(value) && !hasVar(value)) {
    if (!validRandoms(value)) return false;
    const like = representative(value);
    return like !== null && declarationTaken(prop, like) !== false;
  }
  const specified = specifiedValue(prop, value);
  if (specified !== undefined) return specified !== null;
  if (notAColour(prop.toLowerCase(), value)) return false;
  return cascadeTakes(prop, value);
}

/** The properties whose value is one colour: not `border-color`, which
 *  takes up to four. */
const PLAIN_COLOR =
  /^(?:-webkit-text-(?:fill|stroke)-|text-emphasis-|text-decoration-|outline-|column-rule-|caret-|accent-|background-|flood-|lighting-|stop-|border-(?:top|right|bottom|left|block-start|block-end|inline-start|inline-end)-)?color$/;

/**
 * A colour property's value that is one word and no colour: no named or
 * system colour, no keyword every property takes, `currentcolor`, nor the
 * `auto` of a caret's, an accent's or an outline's. Anything else — a function, an
 * escape, more than one word — is no business of this.
 */
function notAColour(prop: string, value: string): boolean {
  const word = value.trim();
  return (
    /^[a-z][a-z-]*$/i.test(word) &&
    PLAIN_COLOR.test(prop) &&
    !/^(?:inherit|initial|unset|revert|revert-layer|revert-rule|currentcolor)$/i.test(
      word,
    ) &&
    !(/^(?:caret|accent|outline)-color$/.test(prop) && /^auto$/i.test(word)) &&
    !SYSTEM_COLOR.test(word) &&
    parseColor(word) === null
  );
}

/** `overflow-clip-margin` as `el.style` keeps it (`specifiedValue`); null
 *  for a value it does not take. */
function clipMarginSpecified(value: string): string | null {
  let box: string | null = null;
  let length: string | null = null;
  for (const part of splitValue(value).filter(Boolean)) {
    const lower = part.toLowerCase();
    if (/^(?:content|padding|border)-box$/.test(lower)) {
      if (box !== null) return null;
      box = lower;
      continue;
    }
    if (length !== null) return null;
    if (/^[a-z-]+\(/i.test(part)) {
      const math = specifiedMath('overflow-clip-margin', part);
      if (!math) return null;
      length = math;
      continue;
    }
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([a-z]*)$/i.exec(
      part,
    );
    if (!m) return null;
    const n = Number(m[1]);
    if (!m[2]) {
      if (n !== 0) return null;
      length = '0px';
    } else length = `${Object.is(n, -0) ? 0 : n}${m[2].toLowerCase()}`;
  }
  if (box === null && length === null) return null;
  const nothing = length === null || /^[+-]?0+(?:\.0*)?[a-z]+$/.test(length);
  if (box === null || box === 'padding-box') return length ?? '0px';
  return nothing ? box : `${box} ${length}`;
}

/** `overflow`'s two axes, the second the first's where it is left out;
 *  null for a value it does not take. */
function overflowAxes(value: string): [string, string] | null {
  const words = splitValue(value.toLowerCase()).filter(Boolean);
  if (!words.length || words.length > 2) return null;
  if (!words.every((w) => OVERFLOW_KEYWORDS.has(w))) return null;
  return [words[0], words[1] ?? words[0]];
}

/** `overscroll-behavior`'s two axes, across then down, the one given for
 *  both where it is alone (CSS Overscroll Behavior 1, 3); null where it is
 *  none of the shorthand's. */
function overscrollAxes(value: string): [string, string] | null {
  const words = splitValue(value.toLowerCase()).filter(Boolean);
  if (!words.length || words.length > 2) return null;
  if (!words.every((w) => OVERSCROLL.has(w))) return null;
  return [words[0], words[1] ?? words[0]];
}

/** One half of `contain-intrinsic-size`, `auto`? then `none` or a length
 *  that is no negative one, plainly written. */
const INTRINSIC_HALF =
  /^(?:auto )?(?:none|0|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z]+)$/;

/** `contain-intrinsic-size`'s two halves as each would be written alone,
 *  where the value is two plain halves; null otherwise. */
function intrinsicHalves(value: string): [string, string] | null {
  const words = splitValue(value.toLowerCase());
  const halves: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const auto = words[i] === 'auto';
    if (auto) i += 1;
    if (i >= words.length) return null;
    const half = auto ? `auto ${words[i]}` : words[i];
    if (!INTRINSIC_HALF.test(half)) return null;
    halves.push(half);
  }
  return halves.length === 2 ? [halves[0], halves[1]] : null;
}

/** A `container` as `el.style` keeps it: its names, or `none`, and its
 *  type after a slash where it is no `normal`. Null where it is none. */
function containerSpecified(value: string): string | null {
  const slash = value.indexOf('/');
  const names = containerNamesOf(slash < 0 ? value : value.slice(0, slash));
  if (names === null) return null;
  const type =
    slash < 0
      ? 'normal'
      : value
          .slice(slash + 1)
          .trim()
          .toLowerCase();
  const read = containerTypeOf(type);
  if (read === null) return null;
  const words = type.split(/\s+/).join(' ');
  return (
    (names || 'none') +
    (read.type === 'normal' && !read.scroll && !read.anchored
      ? ''
      : ` / ${words}`)
  );
}

export function specifiedValue(
  prop: string,
  value: string,
): string | null | undefined {
  // generated content, whose `attr()` is an item of its own as much as a
  // substitution (`content-specified.ts`)
  if (
    prop.toLowerCase() === 'content' &&
    !/(?<![\w-])(?:var|env|ident|if|random-item|sibling-index|sibling-count)\(/i.test(
      value,
    ) &&
    !CSS_WIDE.test(value.trim().toLowerCase())
  ) {
    return contentSpecified(value.trim(), specifiedValue, declarationTaken);
  }
  const name = prop.toLowerCase();
  // a mask's border image is written as a border's
  const masked = /^mask-border-(source|slice|width|outset|repeat)$/.exec(name);
  if (masked) return specifiedValue(`border-image-${masked[1]}`, value);
  if (name === 'mask-border-mode') {
    const word = value.trim().toLowerCase();
    if (word === 'alpha' || word === 'luminance') return word;
    return CSS_WIDE.test(word) || /\b(?:var|env|attr|if)\(/.test(word)
      ? undefined
      : null;
  }
  // `page-orientation` is an `@page` descriptor and no property (CSS Paged
  // Media 3, 8.2): an element's style and a style rule take none of its
  // values, only a keyword every property takes (WPT's css-page/parsing/
  // page-orientation-invalid)
  if (name === 'page-orientation') {
    return CSS_WIDE.test(value.trim().toLowerCase()) ? undefined : null;
  }
  // a value that is only known once it is substituted, or a keyword
  // every property takes, is kept as written; and box alignment's and flex
  // layout's grammars read one that counts the element's siblings
  // (`align-specified.ts`), keeping such a function as written in its
  // place: `flex: sign(1em - 1px) sibling-index()` sets its three
  // longhands, the basis `0%` (WPT's `flex-shorthand-calc`)
  // a `random()` with nothing substituted in it is specified with its
  // sharing written out, keyed by the standard name of a `-webkit-` alias,
  // and its arguments simplified (`canonicalRandoms`), once its arguments
  // are of the property's type; a custom property's is a token sequence,
  // keyed by where a `var()` puts it
  if (
    hasRandom(value) &&
    !name.startsWith('--') &&
    !/(?<![\w-])(?:var|env|attr|ident|if|inherit|random-item)\(/i.test(value)
  ) {
    if (declarationTaken(name, value) === false) return null;
    return (
      canonicalRandoms(value.trim(), standardName(name), (arg) =>
        simplifiedArg(name, arg),
      ) ?? null
    );
  }
  if (
    /(?<![\w-])(?:var|env|attr|ident|if|inherit|random|random-item)\(/i.test(
      value,
    )
  ) {
    return undefined;
  }
  // one that counts the element's siblings is judged where it is one math
  // function, whose `sibling-index()` is a number (`math.ts`), and kept as
  // written elsewhere, but in a grid line, whose grammar reads one
  if (
    /(?<![\w-])(?:sibling-index|sibling-count)\(/i.test(value) &&
    !ALIGN_SPECIFIED.has(name) &&
    !PLAIN_COLOR.test(name) &&
    !/^grid-(?:row|column)(?:-start|-end)?$/.test(name)
  ) {
    if (name === 'background-image' && /^-webkit-image-set\(/i.test(value)) {
      return backgroundImageSpecified(value);
    }
    return specifiedMath(name, value);
  }
  // `cursor`, its images and its hot spots (`cursor.ts`)
  if (name === 'cursor' && !CSS_WIDE.test(value.trim().toLowerCase())) {
    return cursorSpecified(value.trim(), specifiedValue);
  }
  // a number of pixels with no unit, where WebKit took one
  // (`webkitLengths`)
  value = webkitLengths(name, value);
  // the trigger properties (`triggers-specified.ts`)
  const trigger = triggerSpecified(name, value);
  if (trigger !== undefined) return trigger;
  // `color-scheme` by its grammar, with `only` last and `light` and `dark`
  // lower-cased, as Chrome keeps it (WPT's color-scheme-valid): `only
  // light` is `light only`, and `light normal` no value
  if (name === 'color-scheme' && !CSS_WIDE.test(value.trim().toLowerCase())) {
    return usedColorScheme(value) ? colorSchemeKeywords(value) : null;
  }
  // `container` by its grammar, as its longhands come to and with its type
  // left out where it is `normal` (CSS Conditional 5, 3.3; WPT's
  // container-parsing): `foo / normal` is `foo`, `FOO/size` `FOO / size`
  if (name === 'container' && !CSS_WIDE.test(value.trim().toLowerCase())) {
    return containerSpecified(value);
  }
  // a value that is one math function, typed against what the property
  // takes and simplified (`math.ts`), where that can be said
  const math = specifiedMath(name, value);
  if (math !== undefined) return math;
  // a colour, by its grammar (`color-syntax.ts`); a gap rule's colour is
  // a list of them, a caret's is followed by `auto` or none, and an
  // accent's and an outline's may be `auto`
  if (name === 'caret-color') {
    const words = splitValue(value);
    if (words.length === 2) {
      const texts = words.map((word) => {
        if (/^auto$/i.test(word)) return 'auto';
        return colorValid(word) === false
          ? null
          : (colorLayersText(word) ?? word);
      });
      return texts[0] === 'auto' || texts.includes(null)
        ? null
        : texts.join(' ');
    }
  }
  if (
    PLAIN_COLOR.test(name) &&
    !name.includes('rule-') &&
    name !== 'caret-color'
  ) {
    const word = value.trim();
    const lower = word.toLowerCase();
    if (
      !/^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/.test(
        lower,
      ) &&
      !(lower === 'auto' && /^(?:caret|accent|outline)-color$/.test(name))
    ) {
      if (colorValid(word) === false) return null;
      const layers = colorLayersText(word);
      if (layers) return layers;
      // in its canonical form where it has one: a hex as the `rgb()` it
      // is, a keyword in lower case, a function's numbers as they come to
      // (`colorSpecified`), where `color` was kept as written
      const canonical = colorPropertySpecified(word);
      if (canonical !== undefined) return canonical;
    }
  }
  // the grid's, refused and kept as the cascade reads them
  // (`grid-specified.ts`)
  if (GRID_SPECIFIED.has(name)) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return gridSpecified(name, word);
  }
  // box alignment's, the gaps' and flex layout's (`align-specified.ts`)
  if (ALIGN_SPECIFIED.has(name) && !/(?<![\w-])calc-size\(/i.test(value)) {
    return alignSpecified(name, value, specifiedValue);
  }
  // a gap's rule, its lists and its shorthands (`gap-rule-specified.ts`)
  if (name.includes('rule')) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const rule = gapRuleSpecified(name, word);
    if (rule !== undefined) return rule;
  }
  // SVG's properties (`svg-properties.ts`), and `marker`, which is one
  // value for all three of its longhands
  const svg = SVG_PROPERTIES[name === 'marker' ? 'marker-start' : name];
  if (svg) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return svg.specified(word);
  }
  // the font properties and their shorthands (`font-specified.ts`)
  if (name.startsWith('font')) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const font = fontSpecified(name, word);
    if (font !== undefined) return font;
  }
  // CSS 2.1's page breaks, legacy shorthands of one longhand each
  if (PAGE_BREAKS[name]) {
    const word = value.trim().toLowerCase();
    if (CSS_WIDE.test(word)) return undefined;
    return pageBreakLonghand(name, word) && word;
  }
  // `interest-delay`, read as its two longhands and written back from them
  if (name === 'interest-delay') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const longhands = interestDelayLonghands(word);
    if (!longhands) return null;
    const of = new Map(longhands);
    return interestDelayComposed((part) => of.get(part) ?? null);
  }
  // `offset`, read as its five longhands and written back from them
  // (`offsetLonghands`, `offsetComposed`)
  if (name === 'offset') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const longhands = offsetLonghands(word);
    if (!longhands) return null;
    const of = new Map(longhands);
    return offsetComposed((part) => of.get(part) ?? null);
  }
  // what is held and read back and nothing here draws yet
  // (`passive-properties.ts`)
  const passive = PASSIVE[name];
  if (passive) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return passive.take(word);
  }
  // `symbols()` with its default type left out, and a counter style by the
  // name it is found by: lower-cased where it is predefined, and no alias
  if (name === 'list-style-type') {
    const word = value.trim();
    if (/^symbols\(/i.test(word)) {
      // no engine takes an image in one here (WPT's list-style-type-invalid)
      return symbolsText(word, () => false) ?? undefined;
    }
    const found = counterStyleName(word);
    if (found !== word) return found;
  }
  // a list item's marker (`list-specified.ts`)
  if (name === 'list-style' || name === 'list-style-image') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return name === 'list-style'
      ? listStyleSpecified(word, specifiedValue, declarationTaken)
      : listStyleImageSpecified(word, specifiedValue, declarationTaken);
  }
  // `overflow` is one keyword for both axes or one each, and two that say
  // the same are the one (CSS Overflow 3, 3.1), as `overscroll-behavior` is
  if (name === 'overflow' || name === 'overscroll-behavior') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const axes =
      name === 'overflow' ? overflowAxes(word) : overscrollAxes(word);
    if (!axes) return null;
    return axes[0] === axes[1] ? axes[0] : axes.join(' ');
  }
  // `size` is a width and a height, the height the width again where it
  // is not given, and two that say the same are the one (CSS Sizing 4,
  // 3.1): never one of `@page`'s page sizes, `a4` or `landscape`, which no
  // width is (WPT's `css-sizing/parsing/size-*`)
  if (SIZE_PAIRS.has(name)) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const sides = sizeSides(word, name);
    if (!sides) return null;
    return sides[0] === sides[1] ? sides[0] : sides.join(' ');
  }
  // `overflow-clip-margin` is its box first, left out where it is the
  // padding box, and its length, left out where it is nothing beside
  // another box (CSS Overflow 4, 3.2, as Chromium writes it)
  if (name === 'overflow-clip-margin') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return clipMarginSpecified(word);
  }
  // `border-spacing`'s lengths, each one's math in its canonical form
  if (name === 'border-spacing' && value.includes('(')) {
    const parts = splitValue(value).filter(Boolean);
    const math = parts.map((part) => specifiedMath(name, part));
    if (math.includes(null)) return null;
    if (parts.length <= 2 && math.some((text) => text !== undefined)) {
      return math.map((text, i) => text ?? parts[i]).join(' ');
    }
  }
  // `contain`'s keywords in its grammar's order (CSS Containment 2, 2;
  // CSSOM's canonical order), as `getComputedStyle` writes them: `layout
  // size` is `size layout`. A list that is none of its grammar goes on
  if (name === 'contain') {
    const words = value
      .trim()
      .toLowerCase()
      .split(/[ \t\n\r\f]+/);
    if (
      words.length > 1 &&
      new Set(words).size === words.length &&
      words.every((word) => CONTAIN_ORDER.includes(word)) &&
      !(words.includes('size') && words.includes('inline-size'))
    ) {
      return CONTAIN_ORDER.filter((word) => words.includes(word)).join(' ');
    }
  }
  // `contain-intrinsic-size` whose two halves say the same is the one
  // (CSS Sizing 4, 5.3: "5px 5px" is "5px"); anything else goes on
  if (name === 'contain-intrinsic-size') {
    const halves = intrinsicHalves(value.trim());
    if (halves && halves[0] === halves[1]) return halves[0];
  }
  // what the cascade reads otherwise, or not at all (`grammars.ts`)
  const grammar = GRAMMARS[name];
  if (grammar) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const read = grammar(word);
    if (read !== undefined) return read;
  }
  // one keyword (CSS UI 4, 6.1)
  // keywords a property takes and nothing else (CSS Position 4, 3.2; CSS
  // Compositing 1, 3.2)
  const words = KEYWORD_ONLY[name];
  if (words) {
    const word = value.trim().toLowerCase();
    if (CSS_WIDE.test(word)) return undefined;
    return words.has(word) ? word : null;
  }
  // a transition's longhands, each a comma list, and the shorthand (CSS
  // Transitions 1, 2): refused where the cascade would refuse them; a math
  // function is the cascade's to judge
  const transitionKey = TRANSITION_LONGHANDS[name.replace(/^-webkit-/, '')];
  const transitionShorthand =
    name === 'transition' || name === '-webkit-transition';
  if (transitionKey || transitionShorthand) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (
      transitionKey !== 'properties' &&
      transitionKey !== 'easings' &&
      MATH_IN.test(word)
    ) {
      return undefined;
    }
    if (!transitionKey) {
      const parts = transitionLonghandsOf(word);
      return parts ? composeTransition(parts.map(([, v]) => v)) : null;
    }
    const read = transitionLonghand(
      NO_TRANSITIONS,
      transitionKey,
      word,
      lengthIn(CHECK),
    );
    if (read === null) return null;
    // a timing function is written as its function, as Chromium writes it
    if (transitionKey === 'easings') {
      return splitCommas(word).map(easingSpecified).join(', ');
    }
    // a property in lower case, and a name of a page's own as it is written
    return transitionKey === 'properties'
      ? read.properties.join(', ') || 'none'
      : undefined;
  }
  // a 3D transform's viewer (CSS Transforms 2, 7.1, 7.2): `none` or a
  // length no less than nought, and where it stands, a `<position>`
  if (name === 'perspective' || name === '-webkit-perspective') {
    const word = value.trim();
    const lower = word.toLowerCase();
    if (CSS_WIDE.test(lower)) return undefined;
    if (lower === 'none') return 'none';
    // a bare number is WebKit's alone, and never one a math function comes
    // to (`webkitLengths`)
    if (/\(/.test(word)) return mathNumber(word) ? null : undefined;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z]*)$/i.exec(word);
    if (!m || Number(m[1]) < 0) return null;
    if (!m[2]) return Number(m[1]) === 0 ? '0px' : null;
    if (parseLength(`1${m[2]}`, CHECK) === null) return null;
    // WebKit's bare number is kept as the length it is
    return name === '-webkit-perspective' ? word : undefined;
  }
  if (name === 'perspective-origin') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (/\(/.test(word)) return undefined;
    return positionSpecified(splitValue(word));
  }
  // a transform list (CSS Transforms 1, 7), refused where the cascade
  // would refuse it; a math function is the cascade's to judge, since it
  // may read what no check here resolves
  if (name === 'transform' || name === '-webkit-transform') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (MATH_IN.test(word)) {
      return undefined;
    }
    if (parseTransform(word, CHECK) === undefined) return null;
    return transformText(word);
  }
  if (name === 'scale') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return scaleSpecified(word);
  }
  if (name === 'rotate') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return rotateSpecified(word);
  }
  // a filter list, or `none` (Filter Effects 1, 5), and a corner's shapes
  // (CSS Borders 4, 3.9): refused where the cascade would refuse them,
  // and a list with a math function in it kept as written
  if (name === 'filter' || name === 'backdrop-filter') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    // a math function is valid where its type is, and clamped at computed
    // value time (`calc(-10%)`), or reads a unit no check here resolves
    // (`cqw`): the cascade's to judge, but for a hue rotation's angle, in
    // which a percentage has nothing to be a share of (CSS Values 4, 10.7)
    if (MATH_IN.test(word)) {
      return argumentsOf(word, 'hue-rotate').some(
        (arg) => MATH_IN.test(arg) && mathAngle(arg) === null,
      )
        ? null
        : undefined;
    }
    return parseFilter(word, CHECK) === undefined
      ? null
      : filterSpecified(word);
  }
  // a side's corners, or a corner's radius and shape (`corner-sides.ts`)
  if (cornerSideNames(name)) {
    if (CSS_WIDE.test(value.trim().toLowerCase())) return undefined;
    const longhands = cornerSideLonghands(name, value);
    if (!longhands) return null;
    const of = new Map(longhands);
    return cornerSideComposed(name, (n) => of.get(n) ?? null);
  }
  // a corner's shape at its shortest, and a shorthand's as its longhands
  // compose back
  if (CORNER_LONGHANDS.has(name) || CORNER_SHAPE_SHORTHANDS[name]) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (CORNER_LONGHANDS.has(name)) return cornerShapeText(word);
    const longhands = cornerShapeLonghands(name, word);
    if (!longhands) return null;
    const of = new Map(longhands);
    return cornerShapeComposed(name, (n) => of.get(n) ?? null);
  }
  // where a transform turns about (CSS Transforms 1, 6) and how far one
  // moves a box (CSS Transforms 2, 4.3)
  if (name === 'transform-origin' || name === '-webkit-transform-origin') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return transformOriginSpecified(word);
  }
  if (name === 'translate') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return translateSpecified(word);
  }
  // the `border-image` shorthand (CSS Backgrounds 3, 6.7), refused where the cascade would
  // refuse it; a math function is the cascade's to judge
  if (name === 'border-image') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (MATH_IN.test(word)) {
      return undefined;
    }
    return borderImageTakes(word, CHECK) ? undefined : null;
  }
  // the `mask` shorthand (CSS Masking 1, 7.10), refused where the cascade would
  // refuse it; a math function is the cascade's to judge
  if (name === 'mask' || name === '-webkit-mask') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (MATH_IN.test(word)) {
      return undefined;
    }
    if (!maskShorthandTakes(word, CHECK)) return null;
    // kept as its longhands where the layers' grammar reads it
    // (`mask-shorthand.ts`), and as written where it does not
    return name === 'mask' && maskTakes(word) ? word : undefined;
  }
  // `clip` (CSS Masking 1, 6.1): `auto`, or `rect()` of four lengths or
  // `auto`, with commas between all of them or none
  if (name === 'clip') {
    const word = value.trim();
    const lower = word.toLowerCase();
    if (CSS_WIDE.test(lower)) return undefined;
    if (lower === 'auto') return 'auto';
    const m = /^rect\((.*)\)$/i.exec(word);
    if (!m) return null;
    const inner = m[1].trim();
    const commas = splitCommas(inner);
    const sides =
      commas.length > 1
        ? commas.map((side) => side.trim())
        : splitValue(inner).filter(Boolean);
    if (sides.length !== 4) return null;
    for (const side of sides) {
      if (side.toLowerCase() === 'auto' || /^[a-z-]+\(/i.test(side)) continue;
      if (/\s/.test(side) || /%$/.test(side)) return null;
      const n = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z]*)$/i.exec(
        side,
      );
      if (!n) return null;
      if (
        !n[2] ? Number(n[1]) !== 0 : parseLength(`1${n[2]}`, CHECK) === null
      ) {
        return null;
      }
    }
    return undefined;
  }
  if (name === 'pointer-events') {
    const word = value.trim().toLowerCase();
    if (CSS_WIDE.test(word)) return undefined;
    return word === 'none' || POINTER_EVENTS.has(word) ? word : null;
  }
  if (name === 'user-select' || name === '-webkit-user-select') {
    const word = value.trim().toLowerCase();
    if (CSS_WIDE.test(word)) return undefined;
    return /^(auto|text|none|contain|all)$/.test(word) ? word : null;
  }
  // a transition's name and its classes (CSS View Transitions 1, 3.1 and
  // 2, 3.2)
  if (name === 'view-transition-name' || name === 'view-transition-class') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const out =
      name === 'view-transition-name'
        ? viewTransitionName(word)
        : viewTransitionClass(word);
    return out;
  }
  if (name === 'view-transition-group') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return viewTransitionGroup(word);
  }
  if (name === 'view-transition-scope') {
    const word = value.trim().toLowerCase();
    if (CSS_WIDE.test(word)) return undefined;
    return word === 'none' || word === 'all' ? word : null;
  }
  // what anchor positioning names and takes (CSS Anchor Positioning 1)
  const anchor = ANCHOR_GRAMMARS[name];
  if (anchor) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return anchor(word);
  }
  // `calc-size()`, a whole value, on the sizes and their limits and
  // `flex-basis` alone
  if (/(?<![\w-])calc-size\(/i.test(value)) {
    return CALC_SIZE.test(value) &&
      (SIZE_PROPERTY.test(name) || name === 'flex-basis')
      ? calcSizeSpecified(value, name)
      : null;
  }
  // `anchor()` and `anchor-size()`, where each may be, their arguments
  // in canonical order
  if (/(?<![\w-])anchor(?:-size)?\(/i.test(value)) {
    return rewriteAnchors(value.trim(), name);
  }
  if (name === 'touch-action') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return touchActionSpecified(word);
  }
  // what scroll snapping takes (CSS Scroll Snap 1 and 2)
  const snap = SNAP_GRAMMARS[name];
  if (snap) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return snap(word);
  }
  // a box's margins, paddings and insets (`box-specified.ts`)
  if (BOX_SPECIFIED.has(name)) return boxSpecified(name, value, specifiedValue);
  // and a size of nought, which is a length and reads back as one (CSSOM
  // 6.7.2, "serialize a CSS value"): `width: 0` is `0px`, as the engines
  // write it (WPT's css-conditional/js/001)
  if (SIZE_PROPERTY.test(name) && /^[+-]?0*\.?0+$/.test(value.trim())) {
    return '0px';
  }
  // what scroll-driven animations name and take (Scroll Animations 1)
  const timeline = TIMELINE_GRAMMARS[name];
  if (timeline) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return timeline(word);
  }
  // an `animation-*` longhand, a list of what it takes (CSS Animations 1,
  // 3 and 2, 4), as the cascade reads it (`animationLonghand`)
  const animationKey = ANIMATION_LONGHANDS[name];
  if (animationKey) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const read = animationLonghand(
      NO_ANIMATIONS,
      animationKey,
      word,
      lengthIn(CHECK),
    );
    if (!read) return null;
    if (animationKey === 'easings') {
      return splitCommas(word).map(easingSpecified).join(', ');
    }
    if (animationKey !== 'names') return word;
    // a name as its identifier, or as a string where it would read as a
    // keyword (CSS Animations 1, 3.2), and none as an empty string
    if (read.names.some((n) => n === '')) return null;
    if (word.includes('(')) return word;
    return read.names
      .map((n) =>
        n === null
          ? 'none'
          : NAME_AS_STRING.test(n)
            ? `"${n.replace(/["\\]/g, '\\$&')}"`
            : serializeIdent(n),
      )
      .join(', ');
  }
  if (name === 'animation-composition') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return listOf(word, (item) =>
      /^(replace|add|accumulate)$/i.test(item) ? item.toLowerCase() : null,
    );
  }
  if (name === 'animation-range-start' || name === 'animation-range-end') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (!parseEdges(word, name === 'animation-range-end', CHECK)) return null;
    const edges = rangeListOf(word, false);
    return edges
      ? edges
          .map(([edge]) => rangeEdgeText(edge, name === 'animation-range-end'))
          .join(', ')
      : word;
  }
  // both ends of an animation's range (Scroll-driven Animations 1, 5.3)
  if (name === 'animation-range') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (!parseAnimationRanges(word, CHECK)) return null;
    const ranges = rangeListOf(word, true);
    return ranges ? ranges.map(([a, b]) => rangeText(a, b)).join(', ') : word;
  }
  // the `animation` shorthand, which takes no timeline and no range (CSS
  // Animations 2, 4)
  if (name === 'animation') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return animationLonghandsOf(word, lengthIn(CHECK)) ? word : null;
  }
  // a number or a percentage, neither below nought, or `normal` (CSS
  // Viewport 1, 5)
  if (name === 'zoom') {
    const word = value.trim().toLowerCase();
    if (CSS_WIDE.test(word)) return undefined;
    // a calculation by its type alone: a length in it is the element's, and
    // whether it comes to less than nought is the computed value's to say
    if (MATH_IN.test(word)) {
      return parseMathFactor(word, lengthIn(CHECK)) === null ? null : word;
    }
    return parseZoom(word) === null ? null : word;
  }
  // `contrast-color()` takes one colour and nothing else (CSS Color 5,
  // 6.1): a value holding one of anything else is none, in any property
  if (/contrast-color\(/i.test(value)) {
    if (!contrastColorsValid(value)) return null;
    // and its colour is kept as the colour would be, its calculations
    // simplified
    const canonical = contrastColorsText(value);
    if (canonical !== value) return canonical;
  }
  // the shorthand's gradients held to their grammar as `background-image`'s
  // are, where the cascade's probe reads no math function in one
  if (
    name === 'background' &&
    GRADIENT_NAMES.test(value) &&
    gradientsIn(value).some((g) => gradientSyntax(g) === false)
  ) {
    return null;
  }
  // the shorthand that the layers' grammar reads is kept as its longhands
  // (`background-shorthand.ts`); one it does not read is the cascade's to
  // judge, as before
  // and a layer is no value where its longhand refuses what it says of it,
  // an image a gradient whose angle is a percentage among them
  if (name === 'background' && backgroundTakes(value)) {
    const refused = backgroundLonghands(value)!.some(
      ([longhand, v]) => specifiedValue(longhand, v) === null,
    );
    return refused ? null : value.trim();
  }
  // a layer's `light-dark()` is one of two images, or in `background` of two
  // colours (CSS Color 5, 6.1 and 7)
  if (
    /^(?:background|(?:-webkit-)?mask(?:-image)?)$/.test(name) &&
    LIGHT_DARK.test(value) &&
    splitCommas(value).some((layer) =>
      splitValue(layer.trim()).some(
        (word) =>
          lightDarkImage(word) === false &&
          (name !== 'background' || colorValid(word) === false),
      ),
    )
  ) {
    return null;
  }
  // `background-image`'s gradients and `image-set()`s in their canonical
  // forms (`image-text.ts`), where the cascade takes it
  if (name === 'background-image' || name === 'border-image-source') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    // a gradient's grammar is read here too, where the cascade's probe
    // reads no math function in one (`unreadValue`)
    if (
      notAColour(name, word) ||
      cascadeTakes(name, word) === false ||
      splitCommas(word).some(
        (layer) =>
          gradientSyntax(layer.trim()) === false ||
          crossFadeSyntax(layer.trim()) === false ||
          lightDarkImage(layer) === false ||
          !imageSetResolutionsOk(layer.trim()),
      )
    ) {
      return null;
    }
    return backgroundImageSpecified(word);
  }
  // the background layers' properties, `box-shadow` and `text-shadow`
  // (`backgrounds-specified.ts`), a shadow held to what the cascade takes
  if (
    (name === 'box-shadow' || name === 'text-shadow') &&
    cascadeTakes(name, value) === false
  ) {
    return null;
  }
  const layer = backgroundSpecified(name, value);
  if (layer !== undefined) return layer;
  // the borders' properties, and `background-color` (`borders-specified.ts`)
  const border = borderSpecified(name, value);
  if (border !== undefined) return border;
  // `none` or a `<basic-shape-rect>` (CSS Images 5, 6.6), kept as written
  if (name === 'object-view-box') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const read = parseObjectViewBox(word, CHECK);
    if (read === undefined) return null;
    return read === null ? 'none' : word.replace(/\s+/g, ' ');
  }
  // CSS Shapes 1, 6 (`shape-outside.ts`)
  if (name === 'shape-outside') return shapeOutsideSpecified(value);
  if (name === 'shape-margin') return shapeMarginSpecified(value);
  if (name === 'shape-image-threshold') return shapeThresholdSpecified(value);
  // `auto`, or one or two lengths or percentages, one where both are the
  // same (CSS Text Decoration 4, 2.6)
  if (name === 'text-decoration-inset') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (parseDecorationInset(word, CHECK) === undefined) return null;
    if (word.toLowerCase() === 'auto') return 'auto';
    const parts = splitValue(word).map((part) => (part === '0' ? '0px' : part));
    return parts.length === 2 && parts[0] === parts[1]
      ? parts[0]
      : parts.join(' ');
  }
  // as written, once it is one (CSS Text 4, 2.2)
  if (name === 'word-space-transform') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return parseWordSpaceTransform(word) ?? null;
  }
  // its classes in the order CSS Text 4, 6.4 lists them, and a number
  if (name === 'text-autospace') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return parseTextAutospace(word) ?? null;
  }
  if (name === 'text-autospace-size') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(word) ? word : null;
  }
  // its three longhands' keywords, as it serializes (`white-space.ts`)
  if (name === 'white-space') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const parts = parseWhiteSpace(word);
    return parts ? whiteSpaceText(parts) : null;
  }
  // `distribute` is a parse-time alias of `inter-character` (CSS Text 3,
  // 7.4)
  if (name === 'text-justify' && value.trim().toLowerCase() === 'distribute') {
    return 'inter-character';
  }
  // a number of spaces or a length, never a percentage (CSS Text 3, 4.2)
  if (name === 'tab-size' && value.includes('%')) return null;
  // a bare zero is the length it stands for (CSS Text 3, 8.1 and 8.2)
  if (
    (name === 'letter-spacing' || name === 'word-spacing') &&
    value.trim() === '0'
  ) {
    return '0px';
  }
  // a length or a percentage with `hanging` and `each-line` after it, in
  // that order (CSS Text 3, 7.1); a lone length is a length's to read
  if (name === 'text-indent') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    const read = textIndentParts(word);
    if (!read) return null;
    if (!read.hanging && !read.eachLine) return undefined;
    if (!/^[+-]?(?:\d|\.\d)|^calc\(|^0$/i.test(read.length)) return null;
    return [
      read.length,
      read.hanging && 'hanging',
      read.eachLine && 'each-line',
    ]
      .filter(Boolean)
      .join(' ');
  }
  // its keywords each at most once, in the order CSS Text 3, 2.1 gives them
  if (name === 'text-transform') {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    return parseTextTransform(word) ?? null;
  }
  // a shorthand of `max-lines`, `block-ellipsis` and `continue`, as they
  // serialize it
  if (name === 'line-clamp' || name === '-webkit-line-clamp') {
    if (CSS_WIDE.test(value.trim().toLowerCase())) return undefined;
    const longhands = clampLonghands(name, value);
    return longhands
      ? clampComposed(name, (n) => {
          const found = longhands.find(([longhand]) => longhand === n);
          return found?.[1] ?? null;
        })
      : null;
  }
  // CSS Inline 3, 5: each as it computes, and the shorthand as its
  // longhands serialize it
  if (
    name === 'text-box-trim' ||
    name === 'text-box-edge' ||
    name === 'text-box'
  ) {
    const word = value.trim();
    if (CSS_WIDE.test(word.toLowerCase())) return undefined;
    if (name === 'text-box-trim') return parseTextBoxTrim(word) ?? null;
    if (name === 'text-box-edge') return parseTextBoxEdge(word) ?? null;
    const box = parseTextBox(word);
    return box ? textBoxText(box.trim, box.edge) : null;
  }
  if (name === 'clip-path' || name === '-webkit-clip-path') {
    // a basic shape other than `shape()`, its arguments in canonical form
    const basic = basicShapeSpecified(value);
    if (basic !== undefined) return basic;
    if (!/\bshape\(/i.test(value)) return undefined;
    // a shape, and a box beside it or none, in either order
    const parts = splitValue(value.trim());
    let shape: string | null = null;
    let box: string | null = null;
    for (const part of parts) {
      if (GEOMETRY_BOXES.test(part)) {
        if (box) return null;
        box = part.toLowerCase();
      } else {
        if (shape) return null;
        shape = parseShapeFunction(part, CHECK)?.text ?? null;
        if (!shape) return null;
      }
    }
    if (!shape) return null;
    return box ? `${shape} ${box}` : shape;
  }
  return undefined;
}

/** Whether every `contrast-color()` in a value holds one component that
 *  could be a colour: not none, not two, not a number, and not the `max`
 *  and `min` an earlier draft of it took. Whether it is a colour is the
 *  cascade's to say, which knows the system colours and the scheme. */
function contrastColorsValid(value: string): boolean {
  const re = /contrast-color\(/gi;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    const open = m.index + m[0].length;
    let depth = 1;
    let end = open;
    for (; end < value.length && depth > 0; end += 1) {
      if (value[end] === '(') depth += 1;
      else if (value[end] === ')') depth -= 1;
    }
    const inner = value.slice(open, depth === 0 ? end - 1 : end).trim();
    const parts = splitValue(inner);
    if (parts.length !== 1) return false;
    if (/^[+-]?[\d.]/.test(inner) || /^(?:max|min)$/i.test(inner)) return false;
  }
  return true;
}

/** A value with the colour function each `contrast-color()` holds as a
 *  declaration keeps it (`specifiedColorText`): `contrast-color(color(srgb
 *  calc(0.5) 0 0 / .5))` as `contrast-color(color(srgb calc(0.5) 0 0 /
 *  0.5))`. Any other colour in one, and the rest of the value, as written. */
function contrastColorsText(value: string): string {
  let out = '';
  let from = 0;
  const re = /contrast-color\(/gi;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    const open = m.index + m[0].length;
    const close = closingParen(value, open);
    if (close < 0) break;
    const inner = value.slice(open, close).trim();
    const canonical = specifiedColorText(inner);
    if (canonical !== null && canonical !== inner) {
      out += `${value.slice(from, open)}${canonical})`;
      from = close + 1;
      re.lastIndex = close + 1;
    }
  }
  return from === 0 ? value : out + value.slice(from);
}

/** A `<custom-ident>` (CSS Values 4, 4.2): an identifier that is none of
 *  the CSS-wide keywords nor `default`. */
const CUSTOM_IDENT =
  /^(?:--|-?(?:[_a-zA-Z\u0080-\uffff]|\\[0-9a-fA-F]{1,6}\s?|\\.))(?:[\w\u0080-\uffff-]|\\[0-9a-fA-F]{1,6}\s?|\\.)*$/;
function customIdent(word: string): boolean {
  return (
    CUSTOM_IDENT.test(word) &&
    !/^(?:inherit|initial|unset|revert|revert-layer|revert-rule|default)$/i.test(
      word,
    )
  );
}

/** `view-transition-name`: `none`, `match-element`, `auto`, or a name,
 *  canonical: a keyword lowercased, a name as written. Null for no value
 *  of it. */
export function viewTransitionName(value: string): string | null {
  const word = value.trim();
  if (/^(?:none|match-element|auto)$/i.test(word)) return word.toLowerCase();
  return customIdent(word) ? word : null;
}

/** `view-transition-group` (CSS View Transitions 2, 3.3): `normal`,
 *  `contain`, `nearest` lowercased, or a name as written. `none` is one
 *  too, as Chromium takes it: no ancestor's group holds it. Null for no
 *  value of it. */
export function viewTransitionGroup(value: string): string | null {
  const word = value.trim();
  if (/^(?:normal|contain|nearest|none)$/i.test(word)) {
    return word.toLowerCase();
  }
  return customIdent(word) ? word : null;
}

/** `view-transition-class`: `none`, or names, none of them `none`. */
export function viewTransitionClass(value: string): string | null {
  const words = value.trim().split(/\s+/);
  if (words.length === 1 && /^none$/i.test(words[0])) return 'none';
  for (const word of words) {
    if (!customIdent(word) || /^none$/i.test(word)) return null;
  }
  return words.join(' ');
}

/** A view transition's pseudo-element in a selector (CSS View
 *  Transitions 1, 3.2): the tree's root, or one of the four that take a
 *  name. */
const TRANSITION_PSEUDO =
  /::view-transition(?:-(group-children|group|image-pair|old|new))?(?![\w-])/gi;
const SELECTOR_IDENT =
  /^(?:--|-?(?:[_a-zA-Z\u0080-￿]|\\[^\n]))(?:[\w\u0080-￿-]|\\[^\n])*$/;

/**
 * Whether a selector list's view transition pseudo-elements are written as
 * selectors take them: last in their complex selector, outside any
 * function, the root one with nothing after it, and each of the others
 * with its argument — `*` or a name, and classes after it, `.a.b` — and
 * at most `:only-child` after it. Null where it has none, which leaves
 * the selector to whatever else reads it. No element is one of them: a
 * valid one matches nothing (`querySelector`), and an invalid one is a
 * syntax error.
 */
export function transitionSelectorValid(selector: string): boolean | null {
  if (!/::view-transition/i.test(selector)) return null;
  for (const complex of splitTopLevel(selector)) {
    TRANSITION_PSEUDO.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TRANSITION_PSEUDO.exec(complex))) {
      if (depthAt(complex, m.index) !== 0) return false;
      let rest = complex.slice(m.index + m[0].length);
      if (m[1]) {
        if (!rest.startsWith('(')) return false;
        const close = rest.indexOf(')');
        if (close < 0 || !transitionArgument(rest.slice(1, close))) {
          return false;
        }
        rest = rest.slice(close + 1).trim();
        if (rest && !/^:only-child$/i.test(rest)) return false;
      } else if (rest.trim()) return false;
    }
  }
  return true;
}

/** A named transition pseudo-element's argument: `*` or a name, and a
 *  class after a `.` for each, with no space anywhere in it. */
function transitionArgument(text: string): boolean {
  const arg = text.trim();
  if (!arg || /\s/.test(arg)) return false;
  const parts = arg.split(/(?<!\\)\./);
  const [first, ...classes] = parts;
  if (first !== '*' && !customIdentOrEscape(first)) return false;
  return classes.every((c) => SELECTOR_IDENT.test(c));
}

function customIdentOrEscape(word: string): boolean {
  return (
    SELECTOR_IDENT.test(word) &&
    !/^(?:inherit|initial|unset|revert|revert-layer|revert-rule|default)$/i.test(
      word,
    )
  );
}

/** A selector list's selectors, split at its commas outside brackets. */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

/** A custom highlight's pseudo-element in a selector (CSS Highlight API
 *  1, 4.1). */
const HIGHLIGHT_PSEUDO = /::highlight(?![\w-])/gi;
/** A CSS identifier, its escapes in it: a hex escape and the one white
 *  space that may end it, or any other character escaped. */
const IDENT_ESCAPED =
  /^(?:--|-?(?:[_a-zA-Z\u0080-\uffff]|\\[0-9a-fA-F]{1,6}[ \t\n\r\f]?|\\[^\n\r\f0-9a-fA-F]))(?:[-_a-zA-Z0-9\u0080-\uffff]|\\[0-9a-fA-F]{1,6}[ \t\n\r\f]?|\\[^\n\r\f0-9a-fA-F])*$/;
/** A legacy pseudo-element a selector may spell with one colon. */
const LEGACY_PSEUDO =
  /(?<!:):(?:before|after|first-line|first-letter)(?![\w-])/i;

/**
 * The `::highlight()`s of one complex selector, each with where its
 * argument is: or null where one is not written as a selector takes it —
 * outside any function, after no pseudo-element but a `::part()`, with an
 * identifier for its argument, and nothing after it (CSS Highlight API 1,
 * 4.1; Selectors 4, 3.6.1). An empty list where it has none.
 */
function highlightsIn(
  complex: string,
): { from: number; to: number; name: string; universal?: boolean }[] | null {
  const out: { from: number; to: number; name: string; universal?: boolean }[] =
    [];
  HIGHLIGHT_PSEUDO.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HIGHLIGHT_PSEUDO.exec(complex))) {
    if (depthAt(complex, m.index) !== 0) return null;
    // what comes before it in the selector: no other pseudo-element
    const before = complex.slice(0, m.index).replace(/::part\([^()]*\)/gi, '');
    if (/::/.test(before) || LEGACY_PSEUDO.test(before)) return null;
    const open = m.index + m[0].length;
    if (complex[open] !== '(') return null;
    let close = open + 1;
    while (close < complex.length && complex[close] !== ')') {
      close += complex[close] === '\\' ? 2 : 1;
    }
    if (close >= complex.length) return null;
    const arg = complex.slice(open + 1, close).trim();
    // the universal highlight, `::highlight(*)` (CSS Pseudo 4, 3.4)
    if (arg === '*') {
      if (complex.slice(close + 1).trim()) return null;
      out.push({ from: open + 1, to: close, name: '*', universal: true });
      continue;
    }
    if (!IDENT_ESCAPED.test(arg)) return null;
    if (complex.slice(close + 1).trim()) return null;
    out.push({ from: open + 1, to: close, name: unescapeIdent(arg) });
  }
  return out;
}

/**
 * Whether a selector list's `::highlight()`s are written as selectors take
 * them (`highlightsIn`); null where it has none, which leaves the selector
 * to whatever else reads it. No element is a highlight: a query a valid
 * one is in matches nothing by it (`withoutHighlights`), and an invalid one
 * is a syntax error.
 */
export function highlightSelectorValid(selector: string): boolean | null {
  if (!/::highlight/i.test(selector)) return null;
  for (const complex of splitTopLevel(selector)) {
    if (!highlightsIn(complex)) return false;
  }
  return true;
}

/** A selector list's complex selectors that name no highlight, which are
 *  what a query of it can match. */
export function withoutHighlights(selector: string): string[] {
  return splitTopLevel(selector)
    .map((complex) => complex.trim())
    .filter((complex) => complex && !highlightsIn(complex)?.length);
}

/** A pseudo-element at the end of a complex selector, and the
 *  pseudo-classes after it, which the sheet's parser has judged (a user
 *  action's, Selectors 4, 3.6.3, and a part's state, CSS Shadow Parts 1,
 *  4.2): the ones
 *  css-select refuses, which a query is valid with and matches nothing by,
 *  since what it names is no element. A function's argument may hold two
 *  levels of brackets, as `::slotted(:not(:nth-last-of-type(2)))` does. */
const TRAILING_PSEUDO_ELEMENT =
  /(?:::(?:-webkit-(?:[\w-]|\\.)+|before|after|first-line|first-letter|marker|placeholder|selection|backdrop|file-selector-button|target-text|spelling-error|grammar-error|cue|details-content|search-text|checkmark|picker-icon|(?:(?:(?:before|after)::)?column::)?scroll-marker|(?:(?:before|after)::)?column|scroll-marker-group|scroll-button\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|picker\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|part\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|slotted\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|cue\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))|:(?:before|after|first-line|first-letter))(?::[\w-]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?)*\s*$/i;

/** A selector list's complex selectors that end in no pseudo-element, or
 *  null where none is left, which matches nothing. */
export function withoutPseudoElements(selector: string): string | null {
  if (!/:(?::|before|after|first-l)/i.test(selector)) return selector;
  const kept: string[] = [];
  let dropped = false;
  for (const complex of splitTopLevel(selector)) {
    if (TRAILING_PSEUDO_ELEMENT.test(complex)) dropped = true;
    else kept.push(complex.trim());
  }
  if (!dropped) return selector;
  return kept.filter(Boolean).length ? kept.join(', ') : null;
}

/** A valid selector list with each `::highlight()`'s name written as CSSOM
 *  serializes an identifier (`CSS.escape`): `::highlight(\31\32\33)` is
 *  `::highlight(\31 23)`, as `selectorText` reads it. */
export function canonicalHighlights(selector: string): string {
  return splitTopLevel(selector)
    .map((complex) => {
      const found = highlightsIn(complex) ?? [];
      let out = complex;
      for (let i = found.length - 1; i >= 0; i -= 1) {
        const { from, to, name, universal } = found[i];
        out =
          out.slice(0, from) +
          (universal ? '*' : serializeIdent(name)) +
          out.slice(to);
      }
      return out.trim();
    })
    .join(', ');
}

/** An identifier's escapes made the characters they stand for (CSS
 *  Syntax 3, 4.3.7). */
export function unescapeIdent(ident: string): string {
  return ident.replace(
    /\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|([^\n\r\f]))/g,
    (_m, hex: string | undefined, ch: string | undefined) => {
      if (hex === undefined) return ch!;
      const code = parseInt(hex, 16);
      return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
        ? '�'
        : String.fromCodePoint(code);
    },
  );
}

/** An identifier as CSSOM serializes one (CSSOM 2.1, "serialize an
 *  identifier"), which `CSS.escape` is. */
export function serializeIdent(value: string): string {
  let out = '';
  const first = value.charCodeAt(0);
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c === 0) out += '�';
    else if (
      (c >= 1 && c <= 0x1f) ||
      c === 0x7f ||
      (i === 0 && c >= 0x30 && c <= 0x39) ||
      (i === 1 && c >= 0x30 && c <= 0x39 && first === 0x2d)
    ) {
      out += `\\${c.toString(16)} `;
    } else if (i === 0 && c === 0x2d && value.length === 1) {
      out += `\\${value[i]}`;
    } else if (
      c >= 0x80 ||
      c === 0x2d ||
      c === 0x5f ||
      (c >= 0x30 && c <= 0x39) ||
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a)
    ) {
      out += value[i];
    } else {
      out += `\\${value[i]}`;
    }
  }
  return out;
}

/** How many brackets are open at `at`. */
function depthAt(text: string, at: number): number {
  let depth = 0;
  for (let i = 0; i < at; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
  }
  return depth;
}

// --- scroll-driven animations (Scroll Animations 1) -------------------------

/** A `<dashed-ident>`, kept as written. */
const DASHED_IDENT = /^--(?:[\w\u0080-\uffff-]|\\.)+$/;
const SCROLL_AXIS = /^(?:block|inline|x|y)$/i;

/** A comma-separated list, each item read by `item`; null where one is
 *  empty or no value of it. */
function listOf(
  value: string,
  item: (part: string) => string | null,
): string | null {
  const out: string[] = [];
  for (const part of splitTopLevel(value)) {
    const text = part.trim();
    if (!text) return null;
    const read = item(text);
    if (read === null) return null;
    out.push(read);
  }
  return out.join(', ');
}

/** A timeline's name: `none` or a `<dashed-ident>`. */
function timelineName(word: string): string | null {
  if (/^none$/i.test(word)) return 'none';
  return DASHED_IDENT.test(word) ? word : null;
}

/** A `<length-percentage>` as far as a check of it goes. */
function lengthPercentage(word: string): boolean {
  if (/^(?:calc(?:-mix)?|min|max|clamp)\(/i.test(word)) return /\)$/.test(word);
  const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(%|[a-z]+)?$/i.exec(word);
  if (!m) return false;
  if (!m[1]) return /^[+-]?0*\.?0*$/.test(word);
  return m[1] === '%' || LENGTH_UNIT.test(m[1]);
}
const LENGTH_UNIT =
  /^(?:px|cm|mm|q|in|pt|pc|r?em|r?ex|r?ch|r?ic|r?lh|r?cap|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/i;

/** One or two of `auto` or a `<length-percentage>`, the second left out
 *  where it is the first (Scroll Animations 1, 3.4.3): a list of none, or
 *  the words. */
function insetWords(words: string[]): string[] | null {
  if (words.length < 1 || words.length > 2) return null;
  const read = words.map((w) =>
    /^auto$/i.test(w) ? 'auto' : lengthPercentage(w) ? w : null,
  );
  if (read.some((w) => w === null)) return null;
  if (read.length === 2 && read[0] === read[1]) read.pop();
  return read as string[];
}

/** `scroll(<scroller>? <axis>?)`, defaults left out: `nearest`, `block`. */
function scrollFunction(args: string): string | null {
  const words = splitValue(args.trim()).filter(Boolean);
  let scroller: string | null = null;
  let axis: string | null = null;
  for (const w of words) {
    const lower = w.toLowerCase();
    if (/^(?:root|nearest|self)$/.test(lower) && scroller === null) {
      scroller = lower;
    } else if (SCROLL_AXIS.test(lower) && axis === null) axis = lower;
    else return null;
  }
  const parts: string[] = [];
  if (scroller && scroller !== 'nearest') parts.push(scroller);
  if (axis && axis !== 'block') parts.push(axis);
  return `scroll(${parts.join(' ')})`;
}

/** `view(<axis>? <inset>?)`, either order, defaults left out. */
function viewFunction(args: string): string | null {
  const words = splitValue(args.trim()).filter(Boolean);
  let axis: string | null = null;
  if (words.length && SCROLL_AXIS.test(words[0])) {
    axis = words.shift()!.toLowerCase();
  } else if (words.length && SCROLL_AXIS.test(words[words.length - 1])) {
    axis = words.pop()!.toLowerCase();
  }
  let inset: string[] = [];
  if (words.length) {
    const read = insetWords(words);
    if (!read) return null;
    inset = read.length === 1 && read[0] === 'auto' ? [] : read;
  }
  const parts: string[] = [];
  if (axis && axis !== 'block') parts.push(axis);
  parts.push(...inset);
  return `view(${parts.join(' ')})`;
}

/** `scroll-timeline`'s or `view-timeline`'s item: a name, then an axis
 *  and, for a view timeline, an inset, in either order — each left out
 *  where it is its initial value. */
function timelineItem(text: string, view: boolean): string | null {
  const words = splitValue(text).filter(Boolean);
  const name = words.length ? timelineName(words.shift()!) : null;
  if (name === null) return null;
  let axis: string | null = null;
  if (words.length && SCROLL_AXIS.test(words[0])) {
    axis = words.shift()!.toLowerCase();
  } else if (words.length && SCROLL_AXIS.test(words[words.length - 1])) {
    axis = words.pop()!.toLowerCase();
  }
  let inset: string[] = [];
  if (words.length) {
    if (!view) return null;
    const read = insetWords(words);
    if (!read) return null;
    inset = read.length === 1 && read[0] === 'auto' ? [] : read;
  }
  return [name, axis && axis !== 'block' ? axis : '', ...inset]
    .filter(Boolean)
    .join(' ');
}

const TIMELINE_GRAMMARS: Record<string, (value: string) => string | null> = {
  'animation-timeline': (value) =>
    listOf(value, (item) => {
      const lower = item.toLowerCase();
      if (lower === 'auto' || lower === 'none') return lower;
      if (DASHED_IDENT.test(item)) return item;
      const fn = /^(scroll|view)\(([\s\S]*)\)$/i.exec(item);
      if (!fn) return null;
      return fn[1].toLowerCase() === 'scroll'
        ? scrollFunction(fn[2])
        : viewFunction(fn[2]);
    }),
  // a timeline trigger's source is one of what `animation-timeline` takes
  'timeline-trigger-source': (value) =>
    TIMELINE_GRAMMARS['animation-timeline'](value),
  'scroll-timeline-name': (value) => listOf(value, timelineName),
  'view-timeline-name': (value) => listOf(value, timelineName),
  'scroll-timeline-axis': (value) =>
    listOf(value, (item) =>
      SCROLL_AXIS.test(item) ? item.toLowerCase() : null,
    ),
  'view-timeline-axis': (value) =>
    listOf(value, (item) =>
      SCROLL_AXIS.test(item) ? item.toLowerCase() : null,
    ),
  'view-timeline-inset': (value) =>
    listOf(
      value,
      (item) => insetWords(splitValue(item).filter(Boolean))?.join(' ') ?? null,
    ),
  'timeline-scope': (value) => {
    const lower = value.toLowerCase();
    if (lower === 'none' || lower === 'all') return lower;
    return listOf(value, (item) => (DASHED_IDENT.test(item) ? item : null));
  },
  'scroll-timeline': (value) =>
    listOf(value, (item) => timelineItem(item, false)),
  'view-timeline': (value) => listOf(value, (item) => timelineItem(item, true)),
};

// --- scroll snapping (CSS Scroll Snap 1, 6 and 7; Scroll Snap 2) --------------

/** One `scroll-padding` value: `auto`, or a `<length-percentage>` not
 *  below nought, which a math function is clamped to as it computes and a
 *  literal is not (CSS Scroll Snap 1, 6.1); `0` is `0px`. One
 *  `scroll-margin` value is a `<length>`, which may be negative (6.2). */
function snapLength(word: string, padding: boolean): string | null {
  if (padding && /^auto$/i.test(word)) return 'auto';
  if (/^(?:calc(?:-mix)?|min|max|clamp)\(/i.test(word)) {
    // a math function of lengths and numbers, and percentages where the
    // property takes them: never a keyword
    if (!lengthPercentage(word)) return null;
    const inner = word.slice(word.indexOf('(') + 1, -1);
    if (/(?<![\w-])(?:auto|[a-z-]*content)(?![\w-])/i.test(inner)) return null;
    if (!padding && inner.includes('%')) return null;
    return serializeMath(word) ?? word;
  }
  if (!lengthPercentage(word)) return null;
  if (!padding && word.endsWith('%')) return null;
  if (padding && /^-/.test(word) && !/^-0*\.?0*(?:[a-z%]*)$/i.test(word)) {
    return null;
  }
  const zero = /^[+-]?0*\.?0*$/.test(word);
  return zero ? '0px' : word.toLowerCase();
}

/** One to `max` values of a box's sides, each `snapLength`'s, collapsed to
 *  the fewest that say them (CSSOM's shortest serialization). */
function snapSides(
  value: string,
  padding: boolean,
  max: number,
): string | null {
  const words = splitValue(value).filter(Boolean);
  if (!words.length || words.length > max) return null;
  const read = words.map((w) => snapLength(w, padding));
  if (read.some((w) => w === null)) return null;
  const v = read as string[];
  if (max === 2) return v.length === 2 && v[0] !== v[1] ? v.join(' ') : v[0];
  return shortestSides(fourOf(v)).join(' ');
}

/** Four sides, top first, from one to four values as a box's are given. */
function fourOf(v: readonly string[]): string[] {
  const [t, r = t, b = t, l = r] = v;
  return [t, r, b, l];
}

/** Four sides, top first, as few as say them. */
function shortestSides([t, r, b, l]: readonly string[]): string[] {
  if (l !== r) return [t, r, b, l];
  if (b !== t) return [t, r, b];
  if (r !== t) return [t, r];
  return [t];
}

const SNAP_LONGHANDS = (prefix: string) => ({
  four: ['top', 'right', 'bottom', 'left'].map((s) => `${prefix}-${s}`),
  block: [`${prefix}-block-start`, `${prefix}-block-end`],
  inline: [`${prefix}-inline-start`, `${prefix}-inline-end`],
});

/** `touch-action`'s words, one of a kind each, in the order they are written:
 *  across, down and then `pinch-zoom` (Pointer Events 3, 11). */
const TOUCH_WORDS = [
  /^pan-(?:x|left|right)$/,
  /^pan-(?:y|up|down)$/,
  /^pinch-zoom$/,
];

/** A `touch-action` as `el.style` keeps it, or null where it is none. */
function touchActionSpecified(value: string): string | null {
  const words = splitValue(value.toLowerCase()).filter(Boolean);
  if (words.length === 1 && /^(?:auto|none|manipulation)$/.test(words[0])) {
    return words[0];
  }
  const kinds = TOUCH_WORDS.map((kind) => words.filter((w) => kind.test(w)));
  if (!words.length || kinds.some((k) => k.length > 1)) return null;
  const known = kinds.flat();
  return known.length === words.length ? known.join(' ') : null;
}

const SNAP_GRAMMARS: Record<string, (value: string) => string | null> = {
  // `none`, or an axis and a strictness, `proximity` left out (6.1);
  // `pair` is Scroll Snap 2's
  'scroll-snap-type': (value) => {
    const words = splitValue(value.toLowerCase()).filter(Boolean);
    if (words.length === 1 && words[0] === 'none') return 'none';
    if (!words.length || words.length > 2) return null;
    if (!/^(?:x|y|block|inline|both|pair)$/.test(words[0])) return null;
    const strict = words[1] ?? 'proximity';
    if (strict !== 'mandatory' && strict !== 'proximity') return null;
    return strict === 'mandatory' ? `${words[0]} mandatory` : words[0];
  },
  // the block axis's alignment then the inline axis's, the second left
  // out where it is the first (6.2)
  'scroll-snap-align': (value) => {
    const words = splitValue(value.toLowerCase()).filter(Boolean);
    if (!words.length || words.length > 2) return null;
    if (!words.every((w) => /^(?:none|start|end|center)$/.test(w))) return null;
    return words.length === 2 && words[0] !== words[1]
      ? words.join(' ')
      : words[0];
  },
  'scroll-snap-stop': (value) => {
    const word = value.toLowerCase();
    return word === 'normal' || word === 'always' ? word : null;
  },
  // Scroll Snap 2, 3.1
  'scroll-initial-target': (value) => {
    const word = value.toLowerCase();
    return word === 'none' || word === 'nearest' ? word : null;
  },
  ...Object.fromEntries(
    (['scroll-padding', 'scroll-margin'] as const).flatMap((prefix) => {
      const padding = prefix === 'scroll-padding';
      const one = (value: string) => snapSides(value, padding, 1);
      const { four, block, inline } = SNAP_LONGHANDS(prefix);
      return [
        [prefix, (value: string) => snapSides(value, padding, 4)],
        [`${prefix}-block`, (value: string) => snapSides(value, padding, 2)],
        [`${prefix}-inline`, (value: string) => snapSides(value, padding, 2)],
        ...[...four, ...block, ...inline].map((n) => [n, one]),
      ];
    }),
  ),
};

/** A scroll snap shorthand's longhands from its canonical value, or null
 *  for a name that is none. */
function snapLonghands(name: string, value: string): [string, string][] | null {
  const m = /^(scroll-padding|scroll-margin)(?:-(block|inline))?$/.exec(name);
  if (!m) return null;
  const longhands = SNAP_LONGHANDS(m[1]);
  const words = splitValue(value).filter(Boolean);
  if (!m[2]) {
    return fourOf(words).map((v, i) => [longhands.four[i], v]);
  }
  const pair = m[2] === 'block' ? longhands.block : longhands.inline;
  return [
    [pair[0], words[0]],
    [pair[1], words[1] ?? words[0]],
  ];
}

/** A scroll snap shorthand read back from its longhands, '' where one is
 *  missing; null for a name that is none. */
function snapComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  const m = /^(scroll-padding|scroll-margin)(?:-(block|inline))?$/.exec(name);
  if (!m) return null;
  const longhands = SNAP_LONGHANDS(m[1]);
  const names = !m[2]
    ? longhands.four
    : m[2] === 'block'
      ? longhands.block
      : longhands.inline;
  const values = names.map(longhand);
  if (values.some((v) => v === null)) return '';
  const v = values as string[];
  if (v.length === 2) return v[0] === v[1] ? v[0] : v.join(' ');
  return shortestSides(v).join(' ');
}

/** The longhands `text-decoration` sets, in the order its parts are read
 *  (`textDecorationParts`). */
const TEXT_DECORATION_LONGHANDS = [
  'text-decoration-line',
  'text-decoration-thickness',
  'text-decoration-style',
  'text-decoration-color',
];

/** The longhands `columns` sets (CSS Multi-column 2, 3.3). */
const COLUMNS = [
  'column-width',
  'column-count',
  'column-height',
  'column-wrap',
];

/** The shorthands of a width and a height (CSS Sizing 4, 3.1). */
const SIZE_PAIRS = new Set(['size', 'min-size', 'max-size']);

/** What `el.style` keeps for a shorthand it expands (CSSOM 6.7, "set a
 *  CSS declaration" of a shorthand): each longhand and its value, from
 *  the shorthand's canonical value; null for one this does not expand. */
export function expandShorthand(
  prop: string,
  value: string,
): [string, string][] | null {
  const name = prop.toLowerCase();
  const snap = snapLonghands(name, value);
  if (snap) return snap;
  const font = fontLonghands(name, value);
  if (font) return font;
  const trigger = triggerLonghands(name, value);
  if (trigger) return trigger;
  const grid = gridLonghands(name, value);
  if (grid) return grid;
  const align = alignLonghands(name, value, specifiedValue);
  if (align) return align;
  const clamp = clampLonghands(name, value);
  if (clamp !== undefined) return clamp;
  if (name === 'columns') {
    const v = value.trim();
    const wide = CSS_WIDE.test(v.toLowerCase()) ? v.toLowerCase() : null;
    if (wide) return COLUMNS.map((n) => [n, wide]);
    // as `specifiedValue` has it: a width before a count, and a height after
    // a slash, whatever it leaves out `auto`
    const said = specifiedValue(name, v);
    if (!said) return COLUMNS.map((n) => [n, value]);
    const [head, height = 'auto'] = said.split(' / ');
    const words = splitValue(head);
    const count = words.find((w) => /^\d+$/.test(w)) ?? 'auto';
    const width = words.find((w) => w !== count) ?? 'auto';
    return [
      ['column-width', width],
      ['column-count', count],
      ['column-height', height],
      ['column-wrap', 'auto'],
    ];
  }
  if (SIZE_PAIRS.has(name)) {
    const v = value.trim();
    const of = name.slice(0, -4);
    const sides = CSS_WIDE.test(v.toLowerCase())
      ? ([v.toLowerCase(), v.toLowerCase()] as const)
      : (sizeSides(v, name) ?? [value, value]);
    return [
      [`${of}width`, sides[0]],
      [`${of}height`, sides[1]],
    ];
  }
  if (name === 'overflow' || name === 'overscroll-behavior') {
    const v = value.trim();
    const axes = CSS_WIDE.test(v.toLowerCase())
      ? ([v.toLowerCase(), v.toLowerCase()] as const)
      : ((name === 'overflow' ? overflowAxes(v) : overscrollAxes(v)) ?? [
          value,
          value,
        ]);
    return [
      [`${name}-x`, axes[0]],
      [`${name}-y`, axes[1]],
    ];
  }
  if (name === 'background') return backgroundLonghands(value);
  if (name === 'background-position') {
    // `none` is no position, and is asked here only for the longhands'
    // names, as `animation-range`'s is
    return positionLonghands(value === 'none' ? '0% 0%' : value);
  }
  if (name === 'mask') return maskLonghands(value);
  if (name === 'text-box') {
    // its trim and its edge as each computes (CSS Inline 3, 5.3)
    const v = value.trim();
    const wide = v.toLowerCase();
    const box = CSS_WIDE.test(wide)
      ? { trim: wide, edge: wide }
      : (parseTextBox(v) ?? { trim: value, edge: value });
    return [
      ['text-box-trim', box.trim],
      ['text-box-edge', box.edge],
    ];
  }
  if (name === 'text-decoration') {
    // its lines, thickness, style and colour, each as it is written back
    // (CSS Text Decoration 4, 2.6)
    const v = value.trim();
    const wide = v.toLowerCase();
    const parts = CSS_WIDE.test(wide)
      ? { line: wide, thickness: wide, style: wide, color: wide }
      : (textDecorationParts(v) ?? {
          line: value,
          thickness: value,
          style: value,
          color: value,
        });
    return TEXT_DECORATION_LONGHANDS.map((longhand, i) => [
      longhand,
      [parts.line, parts.thickness, parts.style, parts.color][i],
    ]);
  }
  const box = boxLonghands(name, value, specifiedValue);
  if (box) return box;
  const list = listStyleLonghands(
    name,
    value,
    specifiedValue,
    declarationTaken,
  );
  if (list) return list;
  const border = borderLonghands(name, value);
  if (border) return border;
  const corners = cornerShapeLonghands(name, value);
  if (corners) return corners;
  const sides = cornerSideLonghands(name, value);
  if (sides) return sides;
  const rule = gapRuleLonghands(name, value);
  if (rule) return rule;
  if (name === 'offset') return offsetLonghands(value);
  if (name === 'interest-delay') return interestDelayLonghands(value);
  if (PAGE_BREAKS[name]) {
    // a value it does not take is a keyword every property does, or asked
    // for the longhand's name alone
    return [
      pageBreakLonghand(name, value) ?? [PAGE_BREAKS[name].of, value.trim()],
    ];
  }
  if (name === 'animation') return animationLonghandsOf(value);
  if (name === 'animation-range') {
    // `none` is no range, and is asked here only for the longhands' names,
    // which a style takes out where the shorthand is set (`specifiedValue`
    // refuses it first)
    if (value === 'none') {
      return [
        ['animation-range-start', 'normal'],
        ['animation-range-end', 'normal'],
      ];
    }
    if (!parseAnimationRanges(value, CHECK)) return null;
    const ranges = rangeListOf(value, true);
    if (!ranges) return null;
    return [
      [
        'animation-range-start',
        ranges.map(([a]) => rangeEdgeText(a, false)).join(', '),
      ],
      [
        'animation-range-end',
        ranges
          .map(([a, b]) =>
            b
              ? rangeEdgeText(b, true)
              : RANGE_NAME.test(a[0])
                ? a[0]
                : 'normal',
          )
          .join(', '),
      ],
    ];
  }
  if (name === 'transition') return transitionLonghandsOf(value);
  if (name === 'marker') return MARKER_LONGHANDS.map((side) => [side, value]);
  if (name === 'position-try') {
    const order =
      /^(most-width|most-height|most-block-size|most-inline-size)\s+/.exec(
        value,
      );
    return [
      ['position-try-order', order ? order[1] : 'normal'],
      ['position-try-fallbacks', order ? value.slice(order[0].length) : value],
    ];
  }
  if (name !== 'scroll-timeline' && name !== 'view-timeline') return null;
  const view = name === 'view-timeline';
  const names: string[] = [];
  const axes: string[] = [];
  const insets: string[] = [];
  for (const part of splitTopLevel(value)) {
    const words = splitValue(part.trim()).filter(Boolean);
    names.push(words.shift() ?? 'none');
    let axis = 'block';
    if (words.length && SCROLL_AXIS.test(words[0])) {
      axis = words.shift()!.toLowerCase();
    }
    axes.push(axis);
    insets.push(words.length ? words.join(' ') : 'auto');
  }
  const out: [string, string][] = [
    [`${name}-name`, names.join(', ')],
    [`${name}-axis`, axes.join(', ')],
  ];
  if (view) out.push([`${name}-inset`, insets.join(', ')]);
  return out;
}

/** The longhands an `animation` is read back from, in the order its
 *  items are written. */
const TRANSITION_PARTS = [
  'transition-property',
  'transition-duration',
  'transition-timing-function',
  'transition-delay',
  'transition-behavior',
];

/** The `transition` shorthand from its longhands' values, in
 *  `TRANSITION_PARTS`' order: an item a property, the others taken with
 *  it, or '' where their lists are not one transition each. */
function composeTransition(values: readonly string[]): string {
  const lists = values.map((v) => splitTopLevel(v).map((x) => x.trim()));
  const count = lists[0].length;
  if (lists.some((l) => l.length !== count)) return '';
  return lists[0]
    .map((_, i) => transitionItemText(lists.map((l) => l[i])))
    .join(', ');
}

const ANIMATION_PARTS = [
  'animation-duration',
  'animation-timing-function',
  'animation-delay',
  'animation-iteration-count',
  'animation-direction',
  'animation-fill-mode',
  'animation-play-state',
  'animation-name',
];

/** A shorthand `el.style` expanded, read back from its longhands, or ''
 *  where they do not make one (CSSOM 6.7, "serialize a CSS value" of a
 *  shorthand): their lists the same length. */
export function composeShorthand(
  prop: string,
  longhand: (name: string) => string | null,
): string | null {
  const name = prop.toLowerCase();
  const snap = snapComposed(name, longhand);
  if (snap !== null) return snap;
  const font = fontShorthandComposed(name, longhand);
  if (font !== null) return font;
  const trigger = triggerComposed(name, longhand);
  if (trigger !== null) return trigger;
  const grid = gridShorthand(name, longhand);
  if (grid !== null) return grid;
  const align = alignShorthand(name, longhand);
  if (align !== null) return align;
  const clamp = clampComposed(name, longhand);
  if (clamp !== null) return clamp;
  const list = listStyleShorthand(name, longhand);
  if (list !== null) return list;
  if (name === 'columns') {
    const said = COLUMNS.map(longhand);
    if (said.some((v) => v === null || /var\(/i.test(v))) return '';
    if (said.some((v) => CSS_WIDE.test(v!))) {
      return said.every((v) => v === said[0]) ? said[0] : '';
    }
    const [width, count, height, wrap] = said;
    if (wrap !== 'auto') return '';
    const head = [width, count].filter((v) => v !== 'auto').join(' ') || 'auto';
    return height === 'auto' ? head : `${head} / ${height}`;
  }
  if (SIZE_PAIRS.has(name)) {
    const w = longhand(`${name.slice(0, -4)}width`);
    const h = longhand(`${name.slice(0, -4)}height`);
    if (w === null || h === null) return '';
    if (/var\(/i.test(w) || /var\(/i.test(h)) return '';
    if (CSS_WIDE.test(w) || CSS_WIDE.test(h)) return w === h ? w : '';
    return w === h ? w : `${w} ${h}`;
  }
  if (name === 'overflow' || name === 'overscroll-behavior') {
    const x = longhand(`${name}-x`);
    const y = longhand(`${name}-y`);
    if (x === null || y === null) return '';
    if (/var\(/i.test(x) || /var\(/i.test(y)) return '';
    if (CSS_WIDE.test(x) || CSS_WIDE.test(y)) return x === y ? x : '';
    return x === y ? x : `${x} ${y}`;
  }
  if (name === 'background') return backgroundComposed(longhand);
  if (name === 'background-position') return positionComposed(longhand);
  if (name === 'mask') return maskComposed(longhand);
  if (name === 'text-box') {
    const t = longhand('text-box-trim');
    const e = longhand('text-box-edge');
    if (t === null || e === null) return '';
    if (/var\(/i.test(t) || /var\(/i.test(e)) return '';
    if (CSS_WIDE.test(t) || CSS_WIDE.test(e)) return t === e ? t : '';
    const trim = parseTextBoxTrim(t);
    const edge = parseTextBoxEdge(e);
    return trim && edge ? textBoxText(trim, edge) : '';
  }
  if (name === 'text-decoration') {
    const values = TEXT_DECORATION_LONGHANDS.map(longhand);
    if (values.some((v) => v === null)) return '';
    const v = values as string[];
    if (v.some((x) => /var\(/i.test(x))) return '';
    if (v.some((x) => CSS_WIDE.test(x))) {
      return v.every((x) => x === v[0]) ? v[0] : '';
    }
    const [line, thickness, style, color] = v;
    return textDecorationText({ line, thickness, style, color });
  }
  const box = boxShorthand(name, longhand);
  if (box !== null) return box;
  const border = borderComposed(name, longhand);
  if (border !== null) return border;
  const corners = cornerShapeComposed(name, longhand);
  if (corners !== null) return corners;
  const cornerSides = cornerSideComposed(name, longhand);
  if (cornerSides !== null) return cornerSides;
  const rule = gapRuleComposed(name, longhand);
  if (rule !== null) return rule;
  if (name === 'marker') {
    const sides = MARKER_LONGHANDS.map(longhand);
    if (sides.some((v) => v === null)) return '';
    return sides.every((v) => v === sides[0]) ? sides[0] : '';
  }
  if (name === 'offset') return offsetComposed(longhand);
  if (name === 'interest-delay') return interestDelayComposed(longhand);
  if (PAGE_BREAKS[name]) {
    const v = longhand(PAGE_BREAKS[name].of);
    return v === null || CSS_WIDE.test(v) ? v : pageBreakText(name, v);
  }
  if (name === 'position-try') {
    const order = longhand('position-try-order');
    const fallbacks = longhand('position-try-fallbacks');
    if (order === null || fallbacks === null) return '';
    return order === 'normal' ? fallbacks : `${order} ${fallbacks}`;
  }
  if (name === 'animation-range') {
    const start = longhand('animation-range-start');
    const end = longhand('animation-range-end');
    if (start === null || end === null) return '';
    const a = splitTopLevel(start).map((x) => x.trim());
    const b = splitTopLevel(end).map((x) => x.trim());
    if (a.length !== b.length) return '';
    return a
      .map((x, i) => rangeText(splitValue(x), splitValue(b[i])))
      .join(', ');
  }
  if (name === 'transition') {
    const values: string[] = [];
    for (const part of TRANSITION_PARTS) {
      const v = longhand(part);
      if (v === null) return '';
      values.push(v);
    }
    return composeTransition(values);
  }
  if (name === 'animation') {
    if (
      longhand('animation-timeline') !== 'auto' ||
      longhand('animation-range-start') !== 'normal' ||
      longhand('animation-range-end') !== 'normal'
    ) {
      return '';
    }
    const lists: string[][] = [];
    for (const part of ANIMATION_PARTS) {
      const v = longhand(part);
      if (v === null) return '';
      lists.push(splitTopLevel(v).map((x) => x.trim()));
    }
    const count = lists[0].length;
    if (lists.some((l) => l.length !== count)) return '';
    return lists[0]
      .map((_, i) => animationItemText(lists.map((l) => l[i])))
      .join(', ');
  }
  if (name !== 'scroll-timeline' && name !== 'view-timeline') return null;
  const view = name === 'view-timeline';
  const names = longhand(`${name}-name`);
  const axes = longhand(`${name}-axis`);
  const insets = view ? longhand(`${name}-inset`) : 'auto';
  if (names === null || axes === null || insets === null) return '';
  const a = splitTopLevel(names).map((v) => v.trim());
  const b = splitTopLevel(axes).map((v) => v.trim());
  const c = splitTopLevel(insets).map((v) => v.trim());
  if (b.length !== a.length || (view && c.length !== a.length)) return '';
  return a
    .map((n, i) => {
      const inset = view ? c[i] : 'auto';
      return [n, b[i] === 'block' ? '' : b[i], inset === 'auto' ? '' : inset]
        .filter(Boolean)
        .join(' ');
    })
    .join(', ');
}

// --- anchor positioning (CSS Anchor Positioning 1) ---------------------------

const INSET_PROPERTY =
  /^(?:top|left|right|bottom|inset|inset-(?:block|inline)(?:-start|-end)?)$/;
const SIZE_PROPERTY = /^(?:min-|max-)?(?:width|height|inline-size|block-size)$/;
const MARGIN_PROPERTY =
  /^margin(?:-(?:top|left|right|bottom|block|inline)(?:-start|-end)?)?$/;
const ANCHOR_SIDE =
  /^(?:inside|outside|top|left|right|bottom|start|end|self-start|self-end|center)$/i;
const ANCHOR_SIZE = /^(?:width|height|block|inline|self-block|self-inline)$/i;
const MATH = /^(?:calc(?:-mix)?|min|max|clamp)\(/i;

/** A value with a math function anywhere in it, which the rules above
 *  leave to the cascade to read: CSS Values 4's and 5's, `progress()` and
 *  the tree-counting ones among them. */
/** A gradient function's name and its bracket. */
const GRADIENT_NAMES =
  /(?<![\w-])(?:-webkit-)?(?:repeating-)?(?:linear|radial|conic)-gradient\(/i;

/** Each gradient a value holds, its function whole. */
function gradientsIn(value: string): string[] {
  return functionsIn(value, GRADIENT_NAMES).map((f) => f.text);
}

/** The argument list of each function named `name` in a value. */
function argumentsOf(value: string, name: string): string[] {
  const named = new RegExp(`(?<![\\w-])${name}\\(`, 'i');
  return functionsIn(value, named).map((f) =>
    f.text.slice(f.text.indexOf('(') + 1, -1).trim(),
  );
}

/** Each function `named` finds in a value, from its name to its closing
 *  bracket, outside the others it finds. */
function functionsIn(value: string, named: RegExp): { text: string }[] {
  const out: { text: string }[] = [];
  const find = new RegExp(named.source, named.flags.replace('g', '') + 'g');
  for (let m = find.exec(value); m; m = find.exec(value)) {
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < value.length; end += 1) {
      if (value[end] === '(') depth += 1;
      else if (value[end] === ')' && (depth -= 1) === 0) break;
    }
    out.push({ text: value.slice(m.index, end + 1) });
    find.lastIndex = end + 1;
  }
  return out;
}

const MATH_IN =
  /(?:calc(?:-mix)?|min|max|clamp|sign|abs|round|mod|rem|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp|progress|random|sibling-index|sibling-count)\(/i;

/**
 * A value with `anchor()` or `anchor-size()` in it, each call's name put
 * before its side or size (CSS Anchor Positioning 1, 4.1 and 5.1) and a
 * zero fallback given its unit; null where one is no call of its grammar,
 * or where the property takes none — `anchor()` an inset alone, and
 * `anchor-size()` an inset, a size or a margin.
 */
function rewriteAnchors(value: string, prop: string): string | null {
  const re = /(?<![\w-])(anchor-size|anchor)\(/gi;
  let out = '';
  let from = 0;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m.index < from) continue;
    const open = m.index + m[0].length;
    let depth = 1;
    let end = open;
    for (; end < value.length && depth > 0; end += 1) {
      if (value[end] === '(') depth += 1;
      else if (value[end] === ')') depth -= 1;
    }
    if (depth !== 0) return null;
    const call = anchorCall(
      m[1].toLowerCase(),
      value.slice(open, end - 1),
      prop,
    );
    if (call === null) return null;
    out += value.slice(from, m.index) + call;
    from = end;
    re.lastIndex = end;
  }
  // and a math function around them simplified, as one serializes
  const whole = out + value.slice(from);
  return MATH.test(whole) ? (serializeMath(whole) ?? whole) : whole;
}

/** Whether a math function comes to a number, which no unit and no `%` in
 *  it says: `calc(0)` and `min(0, 0)` are no `<length-percentage>`, which a
 *  bare 0 is (CSS Values 4, 10.9). */
function numberMath(value: string): boolean {
  return !/[a-z%]/i.test(value.replace(/[a-z-]+\(/gi, '('));
}

function anchorCall(fn: string, inner: string, prop: string): string | null {
  const size = fn === 'anchor-size';
  if (
    size
      ? !INSET_PROPERTY.test(prop) &&
        !SIZE_PROPERTY.test(prop) &&
        !MARGIN_PROPERTY.test(prop)
      : !INSET_PROPERTY.test(prop)
  ) {
    return null;
  }
  const parts = splitTopLevel(inner);
  if (parts.length > 2) return null;
  const head = parts[0].trim();
  const given = parts.length === 2 ? parts[1].trim() : null;
  if (given === '' || (given !== null && !head)) return null;
  // `anchor-size()` with a fallback alone writes no comma
  if (
    size &&
    given === null &&
    head &&
    splitValue(head).filter(Boolean).length === 1 &&
    (lengthPercentage(head) || (MATH.test(head) && !numberMath(head)))
  ) {
    return `${fn}(${/^[+-]?0*\.?0*$/.test(head) ? '0px' : head})`;
  }
  let name: string | null = null;
  let word: string | null = null;
  for (const w of head ? splitValue(head).filter(Boolean) : []) {
    if (w.startsWith('--')) {
      if (name !== null || !DASHED_IDENT.test(w)) return null;
      name = w;
    } else if (
      word === null &&
      (size
        ? ANCHOR_SIZE.test(w)
        : ANCHOR_SIDE.test(w) || /^[+-]?[\d.]+%$/.test(w) || MATH.test(w))
    ) {
      word = MATH.test(w)
        ? (serializeMath(w) ?? w)
        : /%$/.test(w)
          ? w
          : w.toLowerCase();
    } else return null;
  }
  if (!size && word === null) return null;
  let fallback = '';
  if (given !== null) {
    const read = rewriteAnchors(given, prop);
    if (read === null || splitValue(read).length !== 1) return null;
    if (
      !lengthPercentage(read) &&
      !MATH.test(read) &&
      !/^anchor(?:-size)?\(/i.test(read)
    ) {
      return null;
    }
    if (MATH.test(read) && numberMath(read)) return null;
    fallback = `, ${/^[+-]?0*\.?0*$/.test(read) ? '0px' : read}`;
  }
  return `${fn}(${[name, word].filter(Boolean).join(' ')}${fallback})`;
}

const TRY_ORDER =
  /^(?:normal|most-width|most-height|most-block-size|most-inline-size)$/i;
const TRY_TACTIC = /^(?:flip-block|flip-inline|flip-start|flip-x|flip-y)$/i;

/** One `position-try-fallbacks` option: a `position-area`, or a name and
 *  tactics, the name first, none of them twice. */
function tryOption(item: string): string | null {
  const words = splitValue(item).filter(Boolean);
  if (!words.length) return null;
  const kinds = words
    .map((w) => (w.startsWith('--') ? 'n' : TRY_TACTIC.test(w) ? 't' : 'x'))
    .join('');
  if (!/[nt]/.test(kinds)) {
    const text = positionAreaText(item);
    return text === 'none' ? null : text;
  }
  // a name, and tactics run together before it or after it
  if (!/^(?:n?t*|t+n)$/.test(kinds)) return null;
  const name = words.find((w) => w.startsWith('--')) ?? null;
  if (name !== null && !DASHED_IDENT.test(name)) return null;
  const tactics = words
    .filter((w) => TRY_TACTIC.test(w))
    .map((w) => w.toLowerCase());
  if (new Set(tactics).size !== tactics.length) return null;
  return [name, ...tactics].filter(Boolean).join(' ');
}

function tryFallbacks(value: string): string | null {
  if (/^none$/i.test(value)) return 'none';
  return listOf(value, tryOption);
}

const ANCHOR_GRAMMARS: Record<string, (value: string) => string | null> = {
  'anchor-name': (value) =>
    /^none$/i.test(value)
      ? 'none'
      : listOf(value, (item) => (DASHED_IDENT.test(item) ? item : null)),
  'anchor-scope': (value) => {
    if (/^(?:none|all)$/i.test(value)) return value.toLowerCase();
    return listOf(value, (item) => (DASHED_IDENT.test(item) ? item : null));
  },
  'position-anchor': (value) =>
    /^(?:normal|none|auto|match-parent)$/i.test(value)
      ? value.toLowerCase()
      : DASHED_IDENT.test(value)
        ? value
        : null,
  'position-area': (value) => positionAreaText(value),
  // `normal`, or a size type, `scroll-state` and `anchored`, each once, in
  // that order (CSS Conditional 5, 3.1; CSS Anchor Positioning 2)
  'container-type': (value) => {
    const words = value.toLowerCase().split(/\s+/);
    if (words.length === 1 && words[0] === 'normal') return 'normal';
    const order = ['size', 'inline-size', 'scroll-state', 'anchored'];
    if (!words.every((w) => order.includes(w))) return null;
    if (new Set(words).size !== words.length) return null;
    if (words.includes('size') && words.includes('inline-size')) return null;
    return order.filter((w) => words.includes(w)).join(' ');
  },
  'position-try-order': (value) =>
    TRY_ORDER.test(value) ? value.toLowerCase() : null,
  'position-visibility': (value) => {
    const words = value.toLowerCase().split(/\s+/);
    if (words.length === 1 && words[0] === 'always') return 'always';
    // the plural names CSS Anchor Positioning 1 had first are read as
    // the singular ones it has now
    const named = words.map((w) =>
      w === 'anchors-valid'
        ? 'anchor-valid'
        : w === 'anchors-visible'
          ? 'anchor-visible'
          : w,
    );
    const order = ['anchor-valid', 'anchor-visible', 'no-overflow'];
    if (!named.every((w) => order.includes(w))) return null;
    if (new Set(named).size !== named.length) return null;
    return order.filter((w) => named.includes(w)).join(' ');
  },
  'position-try-fallbacks': tryFallbacks,
  'position-try': (value) => {
    const words = splitValue(value).filter(Boolean);
    let order = 'normal';
    if (words.length && TRY_ORDER.test(words[0])) {
      order = words[0].toLowerCase();
      value = value.trim().slice(words[0].length).trim();
      if (!value) return null;
    }
    const fallbacks = tryFallbacks(value);
    if (fallbacks === null) return null;
    return order === 'normal' ? fallbacks : `${order} ${fallbacks}`;
  },
};

/** A length or a percentage, `'%'` where it can only be a percentage's,
 *  `'len'` a length's, or null where it is neither. A math function is
 *  taken for either, or for a length where it names no percentage. */
function lengthKind(word: string): 'len' | '%' | 'either' | null {
  if (/^[a-z-]+\(/i.test(word)) {
    return /%/.test(word) ? 'either' : 'len';
  }
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i.exec(word);
  if (!m) return null;
  if (m[2] === '%') return '%';
  if (!m[2]) return Number(m[1]) === 0 ? 'len' : null;
  return parseLength(`1${m[2]}`, CHECK) === null ? null : 'len';
}

/** Whether a length is nought, whatever its unit, and no percentage. */
function zeroLength(word: string): boolean {
  const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?([a-z]*)$/i.exec(word);
  return !!m && parseFloat(word) === 0 && lengthKind(word) === 'len';
}

/**
 * `transform-origin`: a point across and down — one keyword or length,
 * or two as a position's first two are, keywords either way round — and a
 * depth, a length. Written across first, a lone value with `center` after
 * it, as Chromium writes it.
 */
export function transformOriginSpecified(word: string): string | null {
  const parts = splitValue(word).filter(Boolean);
  if (!parts.length || parts.length > 3) return null;
  const kind = (part: string): 'x' | 'y' | 'c' | 'l' | null => {
    const lower = part.toLowerCase();
    if (lower === 'left' || lower === 'right') return 'x';
    if (lower === 'top' || lower === 'bottom') return 'y';
    if (lower === 'center') return 'c';
    return lengthKind(part) ? 'l' : null;
  };
  const text = (part: string): string =>
    kind(part) === 'l' ? (part === '0' ? '0px' : part) : part.toLowerCase();
  const [a, b, z] = parts;
  const ka = kind(a);
  if (!ka) return null;
  if (parts.length === 1) {
    return ka === 'y' ? `center ${text(a)}` : `${text(a)} center`;
  }
  const kb = kind(b);
  if (!kb) return null;
  let pair: string;
  if (ka !== 'y' && kb !== 'x') pair = `${text(a)} ${text(b)}`;
  else if ((ka === 'y' || ka === 'c') && (kb === 'x' || kb === 'c')) {
    pair = `${text(b)} ${text(a)}`;
  } else return null;
  if (z === undefined) return pair;
  if (lengthKind(z) !== 'len') return null;
  return `${pair} ${z === '0' ? '0px' : z}`;
}

/**
 * `translate`: `none`, or a length or a percentage across, one down and a
 * length toward the viewer. Written without what moves it nowhere at its
 * end, as Chromium writes it: no depth of nought, and then no height of a
 * nought length.
 */
function translateSpecified(word: string): string | null {
  if (word.toLowerCase() === 'none') return 'none';
  const parts = splitValue(word).filter(Boolean);
  if (!parts.length || parts.length > 3) return null;
  for (let i = 0; i < parts.length; i += 1) {
    const kind = lengthKind(parts[i]);
    if (!kind || (i === 2 && kind !== 'len')) return null;
  }
  // a math function is simplified, as any length's is
  const out = parts.map((part) =>
    part === '0'
      ? '0px'
      : part.includes('(')
        ? (specifiedMath('left', part) ?? part)
        : part,
  );
  if (out.length === 3 && zeroLength(out[2])) out.pop();
  if (out.length === 2 && zeroLength(out[1])) out.pop();
  return out.join(' ');
}

/** Functions whose arguments are angles, which a bare nought is one of. */
const ANGLE_FUNCTIONS = new Set([
  'rotate',
  'rotatex',
  'rotatey',
  'rotatez',
  'skew',
  'skewx',
  'skewy',
]);

/** Functions whose arguments are factors, which a percentage is one of. */
const SCALE_FUNCTIONS = new Set([
  'scale',
  'scalex',
  'scaley',
  'scalez',
  'scale3d',
]);

/**
 * A transform list the cascade takes, written as the engines write it back
 * (CSS Transforms 1, 9): each function by its name as the specification has
 * it, `scaleX` and `matrix3d`, a scale's percentages as numbers and a bare
 * nought angle in degrees. WPT's parsing/transform-valid asks for `scalex`
 * and `skewx`, which no engine writes, and transform-interpolation-inline-
 * value for `scaleX`, which each does.
 */
function transformText(word: string): string {
  if (word.toLowerCase() === 'none') return 'none';
  const fns = /([a-z0-9-]+)\(([^()]*)\)/gi;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  let rest = word;
  while ((m = fns.exec(word))) {
    const lower = m[1].toLowerCase();
    // an axis is the last letter of `scaleX` and its kin, and of no `matrix`
    const name = lower.replace(
      /^(translate|scale|rotate|skew)([xyz])$/,
      (_, fn: string, axis: string) => fn + axis.toUpperCase(),
    );
    let args = m[2]
      .split(',')
      .map((a) => a.trim())
      .filter((a) => a !== '');
    if (SCALE_FUNCTIONS.has(lower)) {
      args = args.map((a) => {
        const p = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/i.exec(a);
        return p ? String(Math.round((Number(p[1]) / 100) * 1e6) / 1e6 + 0) : a;
      });
    } else if (ANGLE_FUNCTIONS.has(lower)) {
      args = args.map((a) => (/^[+-]?0*\.?0*$/.test(a) ? '0deg' : a));
    }
    out.push(`${name}(${args.join(', ')})`);
    rest = rest.replace(m[0], '');
  }
  // anything but functions and white space is no list this writes
  if (rest.trim()) return word;
  return out.join(' ');
}

const RANGE_NAME =
  /^(?:scroll|cover|contain|entry|exit|entry-crossing|exit-crossing)$/i;

/** One end of a range as its words: `normal`, an offset, or a range's
 *  name with its offset. */
type RangeWords = string[];

/** A list of ranges' ends, each item its start and, where `pairs`, the
 *  end written after it; null where the words do not split so. */
function rangeListOf(
  value: string,
  pairs: boolean,
): [RangeWords, RangeWords | null][] | null {
  const out: [RangeWords, RangeWords | null][] = [];
  for (const item of splitCommas(value)) {
    const words = splitValue(item.trim()).filter(Boolean);
    const take = (at: number): RangeWords | null => {
      const w = words[at];
      if (w === undefined) return null;
      if (RANGE_NAME.test(w)) {
        const next = words[at + 1];
        return next !== undefined &&
          next.toLowerCase() !== 'normal' &&
          !RANGE_NAME.test(next)
          ? [w.toLowerCase(), next]
          : [w.toLowerCase()];
      }
      return [w.toLowerCase() === 'normal' ? 'normal' : w];
    };
    const a = take(0);
    if (!a) return null;
    const b = pairs ? take(a.length) : null;
    if (a.length + (b?.length ?? 0) !== words.length) return null;
    out.push([a, b]);
  }
  return out;
}

/** One end of a range as Chromium writes it: a nought `0px`, and a name's
 *  offset left out where it is the one the name alone means. */
function rangeEdgeText(edge: RangeWords, end: boolean): string {
  const offset = (w: string) =>
    w === '0' ? '0px' : isMathFunction(w) ? (mathLengthPercentage(w) ?? w) : w;
  if (edge.length === 1) {
    return RANGE_NAME.test(edge[0]) ? edge[0] : offset(edge[0]);
  }
  const [name, at] = edge;
  return at === (end ? '100%' : '0%') ? name : `${name} ${offset(at)}`;
}

/** A range from its ends, the end left out where leaving it out means it:
 *  `normal` or all of the timeline after an offset, and the end of the
 *  start's range after a name. */
function rangeText(start: RangeWords, end: RangeWords | null): string {
  const a = rangeEdgeText(start, false);
  if (!end) return a;
  const b = rangeEdgeText(end, true);
  const named = RANGE_NAME.test(start[0]) ? start[0] : null;
  if (named ? b === named : b === 'normal' || b === '100%') return a;
  return `${a} ${b}`;
}

/** `size`'s width and height, each in the form its longhand keeps it, the
 *  height the width where it is not given; null where either is no value
 *  of its longhand's, or there are more than two. */
function sizeSides(value: string, name: string): [string, string] | null {
  const parts = splitValue(value);
  if (!parts.length || parts.length > 2) return null;
  const out = parts.map((part, i) => {
    const longhand = `${name.slice(0, -4)}${i === 0 ? 'width' : 'height'}`;
    const said = specifiedValue(longhand, part);
    if (said === null || CSS_WIDE.test(part.toLowerCase())) return null;
    if (said !== undefined) return said;
    return declarationTaken(longhand, part) === false ? null : part;
  });
  if (out.some((x) => x === null)) return null;
  const [w, h = w] = out as string[];
  return [w, h];
}
