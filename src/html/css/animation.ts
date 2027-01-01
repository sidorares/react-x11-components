// `animation` and its longhands (CSS Animations 1, 4), read into the lists
// an element's animations are; how far through its frames an animation is
// at a time (Web Animations 1, 4); and what an animation leaves on a style
// where none runs.
//
// An animation runs on the document's timeline (`css/timeline.ts`), which
// the cascade asks for each animated element's progress through each of
// its animations as it styles it, and interpolates between the frames
// around it (`Cascade._computeStyle`, `css/interpolate.ts`). An
// application can have none run (`<Html animate={false}>`): a document is
// then drawn as it stands once each animation has run one iteration at no
// length. One that fills forwards holds the frame it ended on, and any
// other leaves the style it started from. That is the moment the Zen
// Garden bench holds Chrome at (`scripts/zengarden/chrome.ts`), and the one
// a page that fades its panels in and holds them is meant to be seen at:
// drawn as it starts, a panel that animates in from nothing is never
// there. So the cascade asks `restingFrames` for the declarations of each
// such frame and applies them above the author's own, as the animation
// origin is (CSS Cascade 5, 6.1).

import {
  TIME_LARGEST,
  mathNumberRaw,
  parseMath,
  parseMathFactor,
  parseMathNumberWith,
} from './calc.js';
import { mathNumber, mathPercentage } from './math.js';
import { BROWSER_PROPERTIES } from './property-names.js';
import type { Declaration, Keyframe, KeyframesRule } from './parse.js';
import {
  isMathFunction,
  parseNumber,
  splitCommas,
  splitValue,
} from './values.js';
import { parseAnimationTrigger } from './triggers.js';
import type { AnimationTrigger } from './triggers.js';

/**
 * An easing function (CSS Easing 2), as an animation's timing function or
 * a keyframe's: the identity, a cubic Bézier, steps, or the points of a
 * `linear()` with every input placed.
 */
export type Easing =
  | { type: 'linear' }
  | { type: 'cubic'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'steps'; count: number; position: StepPosition }
  | { type: 'points'; points: readonly { input: number; output: number }[] };

/** `start` is `jump-start`, kept apart since each reads back as written. */
export type StepPosition =
  'start' | 'jump-start' | 'jump-end' | 'jump-none' | 'jump-both';

/** How a length in a calculation that comes to a time or a number is read,
 *  the element's units: `calc(10s + 5s * sign(2cqw - 10px))`. */
export type Lengths = (token: string) => number | null;

export type AnimationDirection =
  'normal' | 'reverse' | 'alternate' | 'alternate-reverse';

export type FillMode = 'none' | 'forwards' | 'backwards' | 'both';

export type PlayState = 'running' | 'paused';

/** An `animation-duration`: milliseconds, or `auto`. */
export type AnimationDuration = number | 'auto';

/**
 * An element's animations: each longhand's list as computed. There are as
 * many animations as `names` has entries; a shorter list of another
 * longhand repeats, and a longer one is cut (CSS Animations 1, 4).
 */
export interface Animations {
  /** `animation-name`: the `@keyframes` each runs, null for `none`. */
  readonly names: readonly (string | null)[];
  /** `animation-duration`, in milliseconds, or `auto`: none on the
   *  clock's timeline, and all of its range on a scroll's (CSS Animations 2,
   *  3.2). `timingAt` reads it as a number. */
  readonly durations: readonly AnimationDuration[];
  /** `animation-timing-function`. */
  readonly easings: readonly Easing[];
  /** `animation-delay`, in milliseconds, before the first iteration. */
  readonly delays: readonly number[];
  /** `animation-iteration-count`: `infinite` is `Infinity`. */
  readonly iterations: readonly number[];
  readonly directions: readonly AnimationDirection[];
  readonly fillModes: readonly FillMode[];
  readonly playStates: readonly PlayState[];
  /** `animation-trigger` (CSS Animation Triggers 1): the triggers each
   *  waits for and what each does to it, null for one that runs as it is
   *  styled. The `animation` shorthand sets it back to that. */
  readonly triggers: readonly (readonly AnimationTrigger[] | null)[];
}

const LINEAR: Easing = { type: 'linear' };
const EASE: Easing = { type: 'cubic', x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 };

/** The easing keywords (CSS Easing 2, 2.2 and 3.1). */
const EASINGS: Record<string, Easing> = {
  linear: LINEAR,
  ease: EASE,
  'ease-in': { type: 'cubic', x1: 0.42, y1: 0, x2: 1, y2: 1 },
  'ease-out': { type: 'cubic', x1: 0, y1: 0, x2: 0.58, y2: 1 },
  'ease-in-out': { type: 'cubic', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
  'step-start': { type: 'steps', count: 1, position: 'start' },
  'step-end': { type: 'steps', count: 1, position: 'jump-end' },
};

/** The initial value of every longhand: one animation, of nothing. Every
 *  element without one shares it, which is how the cascade tells. */
export const NO_ANIMATIONS: Animations = {
  names: [null],
  durations: ['auto'],
  easings: [EASE],
  delays: [0],
  iterations: [1],
  directions: ['normal'],
  fillModes: ['none'],
  playStates: ['running'],
  triggers: [null],
};

/** The longhands, by property name, and the list each is. */
export const ANIMATION_LONGHANDS: Record<string, keyof Animations> = {
  'animation-name': 'names',
  'animation-duration': 'durations',
  'animation-timing-function': 'easings',
  'animation-delay': 'delays',
  'animation-iteration-count': 'iterations',
  'animation-direction': 'directions',
  'animation-fill-mode': 'fillModes',
  'animation-play-state': 'playStates',
  'animation-trigger': 'triggers',
};

const DIRECTIONS = new Set<string>([
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
]);
const FILL_MODES = new Set<string>(['none', 'forwards', 'backwards', 'both']);
const PLAY_STATES = new Set<string>(['running', 'paused']);

/** One value of each longhand's list; undefined where it is none, and so
 *  is null but for a name, where it is `none`. */
const ONE: {
  [K in keyof Animations]: (
    value: string,
    lengths?: Lengths,
  ) => Animations[K][number] | null | undefined;
} = {
  names: animationName,
  durations: (v, lengths) =>
    v.toLowerCase() === 'auto' ? 'auto' : duration(v, lengths),
  easings: parseEasing,
  delays: parseTime,
  iterations: iterationCount,
  directions: (v) => keyword(v, DIRECTIONS) as AnimationDirection | null,
  fillModes: (v) => keyword(v, FILL_MODES) as FillMode | null,
  playStates: (v) => keyword(v, PLAY_STATES) as PlayState | null,
  triggers: (v) => parseAnimationTrigger(v),
};

/**
 * `animations` with one longhand's list set from a declaration's value, or
 * null where the value is not a list of that longhand's values and the
 * declaration is dropped.
 */
export function animationLonghand(
  animations: Animations,
  key: keyof Animations,
  value: string,
  lengths?: Lengths,
): Animations | null {
  const read = ONE[key] as (value: string, lengths?: Lengths) => unknown;
  const list: unknown[] = [];
  for (const item of splitCommas(value)) {
    const one = read(item.trim(), lengths);
    if (
      one === undefined ||
      (one === null && key !== 'names' && key !== 'triggers')
    ) {
      return null;
    }
    list.push(one);
  }
  return { ...animations, [key]: list };
}

/**
 * The `animation` shorthand: a comma list of animations, each its
 * longhands' values in any order and the rest at their initial values — or
 * null where an item is not one. The first time is the duration and the
 * second the delay; a keyword goes to the first longhand it is a value of
 * that the item has not set, and only then is it the name, so that
 * `animation: none` is a fill mode and `animation: 1s forwards slide` names
 * `slide` (CSS Animations 1, 4.9).
 */
export function parseAnimation(
  value: string,
  lengths?: Lengths,
): Animations | null {
  const names: (string | null)[] = [];
  const durations: AnimationDuration[] = [];
  const easings: Easing[] = [];
  const delays: number[] = [];
  const iterations: number[] = [];
  const directions: AnimationDirection[] = [];
  const fillModes: FillMode[] = [];
  const playStates: PlayState[] = [];
  for (const item of splitCommas(value)) {
    const tokens = splitValue(item.trim());
    if (!tokens.length) return null;
    let name: string | null | undefined;
    let time = 0;
    let dur: AnimationDuration | undefined;
    let del: number | undefined;
    let easing: Easing | undefined;
    let count: number | undefined;
    let direction: AnimationDirection | undefined;
    let fill: FillMode | undefined;
    let play: PlayState | undefined;
    for (const token of tokens) {
      const lower = token.toLowerCase();
      // `auto` is the duration, the first of the two times
      if (lower === 'auto' && time === 0) {
        dur = 'auto';
        time = 1;
        continue;
      }
      const t = parseTime(token, lengths);
      if (t !== null) {
        if (time === 0) {
          if (t < 0 && !isMathFunction(token)) return null;
          dur = Math.max(0, t);
        } else if (time === 1) {
          del = t;
        } else {
          return null;
        }
        time += 1;
        continue;
      }
      if (easing === undefined) {
        const e = parseEasing(token, lengths);
        if (e !== null) {
          easing = e;
          continue;
        }
      }
      if (count === undefined) {
        const n = iterationCount(token, lengths);
        if (n !== null) {
          count = n;
          continue;
        }
      }
      if (direction === undefined && DIRECTIONS.has(lower)) {
        direction = lower as AnimationDirection;
      } else if (fill === undefined && FILL_MODES.has(lower)) {
        fill = lower as FillMode;
      } else if (play === undefined && PLAY_STATES.has(lower)) {
        play = lower as PlayState;
      } else if (name === undefined) {
        const n = animationName(token);
        if (n === undefined) return null;
        name = n;
      } else {
        return null;
      }
    }
    names.push(name ?? null);
    durations.push(dur ?? 'auto');
    easings.push(easing ?? EASE);
    delays.push(del ?? 0);
    iterations.push(count ?? 1);
    directions.push(direction ?? 'normal');
    fillModes.push(fill ?? 'none');
    playStates.push(play ?? 'running');
  }
  return {
    names,
    durations,
    easings,
    delays,
    iterations,
    directions,
    fillModes,
    playStates,
    triggers: [null],
  };
}

/** `transition-behavior` (CSS Transitions 2, 2.1): whether a property whose
 *  values go over discretely transitions at all. */
export type TransitionBehavior = 'normal' | 'allow-discrete';

/**
 * `transition` and its longhands (CSS Transitions 1, 2), a list each, as an
 * animation's are, and the list a property's transition takes its
 * duration, timing function, delay and behavior from at the index its name
 * is at in `properties` (`transitionFields`, `css/timeline.ts`).
 */
export interface Transitions {
  /** `transition-property`: the property each is of — its name, or `all`
   *  for every one — and none at all for `none`. */
  readonly properties: readonly string[];
  /** `transition-duration`, in milliseconds. */
  readonly durations: readonly number[];
  /** `transition-timing-function`. */
  readonly easings: readonly Easing[];
  /** `transition-delay`, in milliseconds: one that is negative starts that
   *  far in. */
  readonly delays: readonly number[];
  readonly behaviors: readonly TransitionBehavior[];
}

/** The initial value of every longhand: every property, in no time — which
 *  is no transition at all. */
export const NO_TRANSITIONS: Transitions = {
  properties: ['all'],
  durations: [0],
  easings: [EASE],
  delays: [0],
  behaviors: ['normal'],
};

/** The longhands, by property name, and the list each is. */
export const TRANSITION_LONGHANDS: Record<string, keyof Transitions> = {
  'transition-property': 'properties',
  'transition-duration': 'durations',
  'transition-timing-function': 'easings',
  'transition-delay': 'delays',
  'transition-behavior': 'behaviors',
};

const BEHAVIORS = new Set<string>(['normal', 'allow-discrete']);

let propertyNames: ReadonlySet<string> | null = null;

/** A `transition-property` entry: `all` or a property's name, lowercased, and
 *  a custom property's, or a name of none there is, in the case it is written
 *  in; undefined for what is neither — `none`, a CSS-wide keyword, or no
 *  identifier. */
function transitionProperty(value: string): string | undefined {
  const v = value.trim();
  const lower = v.toLowerCase();
  if (lower === 'none' || !IDENT.test(v) || RESERVED.has(lower)) {
    return undefined;
  }
  propertyNames ??= new Set(BROWSER_PROPERTIES);
  return lower === 'all' || propertyNames.has(lower) ? lower : v;
}

/** One value of each longhand's list; null where it is none. */
const ONE_TRANSITION: {
  [K in keyof Transitions]: (
    value: string,
    lengths?: Lengths,
  ) => Transitions[K][number] | null;
} = {
  properties: (v) => transitionProperty(v) ?? null,
  durations: duration,
  easings: parseEasing,
  delays: parseTime,
  behaviors: (v) => keyword(v, BEHAVIORS) as TransitionBehavior | null,
};

/**
 * `transitions` with one longhand's list set from a declaration's value, or
 * null where the value is not a list of that longhand's values and the
 * declaration is dropped. `transition-property: none` is no property at
 * all, and `none` among others is no value.
 */
export function transitionLonghand(
  transitions: Transitions,
  key: keyof Transitions,
  value: string,
  lengths?: Lengths,
): Transitions | null {
  if (key === 'properties' && value.trim().toLowerCase() === 'none') {
    return { ...transitions, properties: [] };
  }
  const read = ONE_TRANSITION[key] as (
    value: string,
    lengths?: Lengths,
  ) => unknown;
  const list: unknown[] = [];
  for (const item of splitCommas(value)) {
    const one = read(item.trim(), lengths);
    if (one === null) return null;
    list.push(one);
  }
  return { ...transitions, [key]: list };
}

/**
 * The `transition` shorthand: a comma list of transitions, each a property
 * or `none`, a duration, a timing function, a delay and a behavior in any
 * order and the rest at their initial values, the first time the duration
 * and the second the delay — or null where an item is not one, or where
 * `none` is one of several (CSS Transitions 1, 2.5; 2, 2.1).
 */
export function parseTransition(
  value: string,
  lengths?: Lengths,
): Transitions | null {
  // what a calculation comes to may be the element's own
  if (lengths && MATH_WITHIN.test(value)) return readTransition(value, lengths);
  // one object for one value: a reset gives every element the same, and
  // what a list runs on is kept by the list (`transitionFields`)
  let parsed = PARSED_TRANSITIONS.get(value);
  if (parsed === undefined) {
    if (PARSED_TRANSITIONS.size >= 256) PARSED_TRANSITIONS.clear();
    parsed = readTransition(value);
    PARSED_TRANSITIONS.set(value, parsed);
  }
  return parsed;
}

/** A math function anywhere in a value. */
const MATH_WITHIN =
  /(?<![\w-])(?:-webkit-)?(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|a?sin|a?cos|a?tan2?|pow|sqrt|hypot|log|exp|abs|sign|progress)\(/i;

const PARSED_TRANSITIONS = new Map<string, Transitions | null>();

function readTransition(value: string, lengths?: Lengths): Transitions | null {
  const properties: string[] = [];
  const durations: number[] = [];
  const easings: Easing[] = [];
  const delays: number[] = [];
  const behaviors: TransitionBehavior[] = [];
  const items = splitCommas(value);
  for (const item of items) {
    const tokens = splitValue(item.trim());
    if (!tokens.length) return null;
    // null for `none`
    let property: string | null | undefined;
    let time = 0;
    let dur: number | undefined;
    let del: number | undefined;
    let easing: Easing | undefined;
    let behavior: TransitionBehavior | undefined;
    for (const token of tokens) {
      const t = parseTime(token, lengths);
      if (t !== null) {
        if (time === 0) {
          if (t < 0 && !isMathFunction(token)) return null;
          dur = Math.max(0, t);
        } else if (time === 1) {
          del = t;
        } else {
          return null;
        }
        time += 1;
        continue;
      }
      if (easing === undefined) {
        const e = parseEasing(token, lengths);
        if (e !== null) {
          easing = e;
          continue;
        }
      }
      const lower = token.toLowerCase();
      if (behavior === undefined && BEHAVIORS.has(lower)) {
        behavior = lower as TransitionBehavior;
        continue;
      }
      if (property !== undefined) return null;
      if (lower === 'none') {
        property = null;
        continue;
      }
      const name = transitionProperty(token);
      if (name === undefined) return null;
      property = name;
    }
    if (property === null) {
      if (items.length > 1) return null;
    } else {
      properties.push(property ?? 'all');
    }
    durations.push(dur ?? 0);
    easings.push(easing ?? EASE);
    delays.push(del ?? 0);
    behaviors.push(behavior ?? 'normal');
  }
  return { properties, durations, easings, delays, behaviors };
}

/** An `animation-name` entry: the name, null for `none`, and undefined for
 *  what is neither — a CSS-wide keyword, `default`, or no identifier. */
function animationName(value: string): string | null | undefined {
  const v = value.trim();
  if (v[0] === '"' || v[0] === "'") {
    const q = v[0];
    // an empty string is no name (CSS Animations 1, 3)
    return v.length > 2 && v[v.length - 1] === q
      ? unescapeString(v.slice(1, -1))
      : undefined;
  }
  const lower = v.toLowerCase();
  if (lower === 'none') return null;
  if (!IDENT.test(v) || RESERVED.has(lower)) return undefined;
  // an identifier's escapes are its characters (`multi\ word`)
  return v.includes('\\') ? unescapeString(v) : v;
}

/** A string's content with its escapes read (CSS Syntax 3, 4.3.7): a code
 *  point by its hex, or the character itself; an escaped line break is
 *  none. */
function unescapeString(text: string): string {
  return text.replace(
    /\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|(\r\n|[\n\r\f])|([^]))/g,
    (
      _m,
      hex: string | undefined,
      nl: string | undefined,
      ch: string | undefined,
    ) => {
      if (nl !== undefined) return '';
      if (hex === undefined) return ch ?? '';
      const code = parseInt(hex, 16);
      return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
        ? '\ufffd'
        : String.fromCodePoint(code);
    },
  );
}

const IDENT =
  /^-?(?:[_a-zA-Z\u0080-￿]|--|\\[^\n\r\f])(?:[\w\u0080-￿-]|\\[^\n\r\f])*$/;

const RESERVED = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'revert-rule',
  'default',
]);

/** A `<time>` in milliseconds: `2s`, `150ms`, a `calc()` of them; null
 *  for anything else. */
export function parseTime(value: string, lengths?: Lengths): number | null {
  const v = value.trim().toLowerCase();
  const m = TIME.exec(v);
  if (m) return Number(m[1]) * (m[2] === 's' ? 1000 : 1);
  if (!v.includes('(')) return null;
  const sum = parseMath(
    v,
    (token) => {
      const unit = TIME.exec(token);
      return unit ? Number(unit[1]) * (unit[2] === 's' ? 1000 : 1) : null;
    },
    null,
    lengths,
    TIME_LARGEST,
  );
  return typeof sum === 'number' ? sum : null;
}

const TIME = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(s|ms)$/;

/** A duration: a time that is not negative, which a calculation is held
 *  to (CSS Values 4, 10.12). */
function duration(value: string, lengths?: Lengths): number | null {
  const t = parseTime(value, lengths);
  if (t !== null && isMathFunction(value)) return Math.max(0, t);
  return t !== null && t >= 0 ? t : null;
}

/** `infinite`, or a number that is not negative. */
function iterationCount(value: string, lengths?: Lengths): number | null {
  const v = value.trim().toLowerCase();
  if (v === 'infinite') return Infinity;
  const n = numberOf(v, lengths);
  if (n !== null && isMathFunction(v)) return Math.max(0, n);
  return n !== null && n >= 0 ? n : null;
}

/** A number, or a calculation that comes to one, a length in it read by
 *  `lengths`. */
function numberOf(value: string, lengths?: Lengths): number | null {
  return lengths && isMathFunction(value)
    ? parseMathNumberWith(value, lengths)
    : parseNumber(value);
}

function keyword(value: string, set: ReadonlySet<string>): string | null {
  const v = value.trim().toLowerCase();
  return set.has(v) ? v : null;
}

/**
 * An easing function (CSS Easing 2): a keyword, `cubic-bezier()`,
 * `steps()` or `linear()`; null for anything else.
 */
export function parseEasing(value: string, lengths?: Lengths): Easing | null {
  const v = value.trim().toLowerCase();
  const named = EASINGS[v];
  if (named) return named;
  const m = /^(cubic-bezier|steps|linear)\((.*)\)$/s.exec(v);
  if (!m) return null;
  const args = splitCommas(m[2]).map((a) => a.trim());
  if (m[1] === 'cubic-bezier') {
    if (args.length !== 4) return null;
    const at = args.map((arg, i) => {
      const n = numberOf(arg, lengths);
      // the x of each control point is a time, inside the interval, which a
      // calculation is held to
      if (n === null || i % 2) return n;
      if (isMathFunction(arg)) return Math.max(0, Math.min(1, n));
      return n < 0 || n > 1 ? null : n;
    });
    const [x1, y1, x2, y2] = at;
    if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
    return { type: 'cubic', x1, y1, x2, y2 };
  }
  if (m[1] === 'steps') {
    if (args.length < 1 || args.length > 2) return null;
    const position = stepPosition(args[1]);
    if (!position) return null;
    const least = position === 'jump-none' ? 2 : 1;
    // an <integer>: a number token written as one, not `1e1`, or a
    // calculation, rounded half up and held to the least there may be (CSS
    // Values 4, 10.9 and 10.12; WPT's calc-rounds-to-integer), but for one
    // that is no number at all, which the engines refuse
    if (/^[+-]?\d+$/.test(args[0])) {
      const count = Number(args[0]);
      return count < least ? null : { type: 'steps', count, position };
    }
    if (!isMathFunction(args[0]) || Number.isNaN(mathNumberRaw(args[0]))) {
      return null;
    }
    const read = numberOf(args[0], lengths);
    if (read === null || !Number.isFinite(read)) return null;
    const count = Math.max(least, Math.floor(read + 0.5));
    return { type: 'steps', count, position };
  }
  return linearPoints(args, lengths);
}

/** A `linear()`'s stop as its output and its inputs, as written: a number
 *  with up to two percentages, together and on either side of it. */
function linearStop(arg: string): { output: string; inputs: string[] } | null {
  const parts = splitValue(arg);
  const isInput = parts.map(
    (p) => p.endsWith('%') || typeof mathPercentage(p) === 'string',
  );
  const at = isInput.indexOf(false);
  if (at < 0 || isInput.lastIndexOf(false) !== at || parts.length > 3) {
    return null;
  }
  if (at !== 0 && at !== parts.length - 1) return null;
  return { output: parts[at], inputs: parts.filter((_, i) => i !== at) };
}

function stepPosition(value: string | undefined): StepPosition | null {
  const v = value?.trim() ?? 'jump-end';
  if (v === 'end') return 'jump-end';
  return v === 'start' ||
    v === 'jump-start' ||
    v === 'jump-end' ||
    v === 'jump-none' ||
    v === 'jump-both'
    ? v
    : null;
}

/**
 * `linear()`'s stops as points (CSS Easing 2, 2.1.1): each an output with
 * up to two input percentages, two making two points. The first point
 * with no input is at 0 and the last at 1, an input less than one before
 * it is that one, and the points between two that have one are spread
 * evenly between them.
 */
function linearPoints(args: string[], lengths?: Lengths): Easing | null {
  if (args.length < 2) return null;
  const points: { input: number | null; output: number }[] = [];
  for (const arg of args) {
    const stop = linearStop(arg);
    if (!stop) return null;
    const output = numberOf(stop.output, lengths);
    if (output === null) return null;
    if (!stop.inputs.length) points.push({ input: null, output });
    for (const part of stop.inputs) {
      const input = isMathFunction(part)
        ? parseMathFactor(part, lengths)
        : parseNumber(part.slice(0, -1));
      if (input === null) return null;
      points.push({
        input: isMathFunction(part) ? input : input / 100,
        output,
      });
    }
  }
  if (points.length < 2) return null;
  if (points[0].input === null) points[0].input = 0;
  const last = points[points.length - 1];
  if (last.input === null) last.input = Math.max(1, highest(points));
  let largest = -Infinity;
  for (const point of points) {
    if (point.input === null) continue;
    if (point.input < largest) point.input = largest;
    largest = point.input;
  }
  for (let i = 1; i < points.length;) {
    if (points[i].input !== null) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (points[j].input === null) j += 1;
    const from = points[i - 1].input!;
    const to = points[j].input!;
    for (let k = i; k < j; k += 1) {
      points[k].input = from + ((to - from) * (k - i + 1)) / (j - i + 1);
    }
    i = j + 1;
  }
  return {
    type: 'points',
    points: points as { input: number; output: number }[],
  };
}

/** The largest input placed so far. */
function highest(points: { input: number | null }[]): number {
  let out = -Infinity;
  for (const point of points) {
    if (point.input !== null && point.input > out) out = point.input;
  }
  return out;
}

/**
 * The declarations an element's animations leave on its style once each
 * has run one iteration at no length, one list an animation, in the order
 * they are named — a later one over an earlier where both set a property
 * (CSS Animations 1, 4.2). An animation leaves the frame it ends on where
 * it fills forwards: the `to` frame, or the `from` frame where it plays in
 * reverse, merged where several frames are at that offset, a later one's
 * declaration over an earlier one's. A property the frame does not set is
 * the element's own, which there is nothing to say about. Null where no
 * animation leaves anything.
 */
export function restingFrames(
  animations: Animations,
  keyframesOf: (name: string) => KeyframesRule | null,
): Declaration[][] | null {
  let out: Declaration[][] | null = null;
  const { names, directions, fillModes } = animations;
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    if (name === null) continue;
    const fill = fillModes[i % fillModes.length];
    if (fill !== 'forwards' && fill !== 'both') continue;
    const rule = keyframesOf(name);
    if (!rule) continue;
    const direction = directions[i % directions.length];
    const reversed =
      direction === 'reverse' || direction === 'alternate-reverse';
    const frame = endFrame(rule, reversed ? 0 : 1);
    if (frame.length) (out ??= []).push(frame);
  }
  return out;
}

/** The declarations at one offset of a `@keyframes`, in the order written:
 *  one array per rule and offset, so the cascade sees the same one each
 *  time it asks. */
function endFrame(rule: KeyframesRule, offset: 0 | 1): Declaration[] {
  let ends = END_FRAMES.get(rule);
  if (!ends) {
    ends = [null, null];
    END_FRAMES.set(rule, ends);
  }
  let frame = ends[offset];
  if (!frame) {
    frame = [];
    for (const f of rule.frames) {
      if (f.offsets.includes(offset)) frame.push(...f.declarations);
    }
    ends[offset] = frame;
  }
  return frame;
}

const END_FRAMES = new WeakMap<
  KeyframesRule,
  [Declaration[] | null, Declaration[] | null]
>();

// --- time ---------------------------------------------------------------------

/** Where an easing function takes an input progress, 0 to 1 (CSS Easing
 *  2): the same for the identity, a cubic Bézier's curve, the step it is
 *  on, or a `linear()`'s line between the points around it. `before` is
 *  the "before flag", set where the animation is outside its active phase
 *  on the side it plays from: a step's jump at `t` has not been made yet
 *  there (2.3.1). */
export function ease(easing: Easing, t: number, before = false): number {
  switch (easing.type) {
    case 'linear':
      return t;
    case 'cubic':
      return bezier(easing, t);
    case 'steps':
      return steps(easing.count, easing.position, t, before);
    case 'points':
      return pointsAt(easing.points, t);
  }
}

/**
 * The most an easing's output moves for its input, anywhere between 0 and
 * 1: what bounds how soon an animation it eases changes by some amount
 * (`Cascade._animatedDeclarations`). Infinity for steps, which jump, and for
 * a curve as steep as one.
 */
export function steepest(easing: Easing): number {
  switch (easing.type) {
    case 'linear':
      return 1;
    case 'steps':
      return Infinity;
    case 'points': {
      let most = 0;
      const points = easing.points;
      for (let i = 1; i < points.length; i += 1) {
        const dx = points[i].input - points[i - 1].input;
        const dy = Math.abs(points[i].output - points[i - 1].output);
        if (dy === 0) continue;
        if (!(dx > 0)) return Infinity;
        most = Math.max(most, dy / dx);
      }
      return most;
    }
    case 'cubic': {
      let most = STEEPEST.get(easing);
      if (most !== undefined) return most;
      // dy/dx along the curve's parameter, which is where it is steepest
      const { x1, y1, x2, y2 } = easing;
      const d = (p1: number, p2: number, s: number) =>
        3 * (1 - s) * (1 - s) * p1 +
        6 * (1 - s) * s * (p2 - p1) +
        3 * s * s * (1 - p2);
      most = 0;
      for (let i = 0; i <= 64; i += 1) {
        const s = i / 64;
        const dx = d(x1, x2, s);
        const dy = Math.abs(d(y1, y2, s));
        if (dy < 1e-9) continue;
        most = dx < 1e-3 ? Infinity : Math.max(most, dy / dx);
        if (most === Infinity) break;
      }
      // as steep as a step is a step
      if (most > 64) most = Infinity;
      STEEPEST.set(easing, most);
      return most;
    }
  }
}

const STEEPEST = new WeakMap<Easing, number>();

/** A cubic Bézier from (0, 0) to (1, 1): the y where its x is `t`, the
 *  curve's parameter found by Newton's method, and by halving where that
 *  does not settle. Before 0 and past 1 it goes on along its tangent at the
 *  nearer end (CSS Easing 1, cubic Bézier easing functions), which an
 *  iteration's progress past an end of its keyframes is eased by. */
function bezier(
  { x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number },
  t: number,
): number {
  if (t <= 0) {
    if (t === 0) return 0;
    // the line through the start and the first control point with an x
    // past it; where both are at the start, the curve is the line from it
    // to the end; and level where it rises with no x to rise over, as
    // Blink and Gecko have it
    if (x1 > 0) return (y1 / x1) * t;
    if (y1 === 0 && x2 > 0) return (y2 / x2) * t;
    if (y1 === 0 && y2 === 0) return t;
    return 0;
  }
  if (t >= 1) {
    if (t === 1) return 1;
    if (x2 < 1) return 1 + ((y2 - 1) / (x2 - 1)) * (t - 1);
    if (y2 === 1 && x1 < 1) return 1 + ((y1 - 1) / (x1 - 1)) * (t - 1);
    if (y2 === 1 && y1 === 1) return t;
    return 1;
  }
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const xAt = (s: number) => ((ax * s + bx) * s + cx) * s;
  const yAt = (s: number) => ((ay * s + by) * s + cy) * s;
  let s = t;
  for (let i = 0; i < 8; i += 1) {
    const x = xAt(s) - t;
    if (Math.abs(x) < 1e-7) return yAt(s);
    const slope = (3 * ax * s + 2 * bx) * s + cx;
    if (Math.abs(slope) < 1e-6) break;
    s -= x / slope;
  }
  let lo = 0;
  let hi = 1;
  s = t;
  for (let i = 0; i < 40; i += 1) {
    const x = xAt(s);
    if (Math.abs(x - t) < 1e-7) break;
    if (t > x) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  return yAt(s);
}

/** The step `t` is on, as a fraction of the way (CSS Easing 2, 3.1). */
function steps(
  count: number,
  position: StepPosition,
  t: number,
  before: boolean,
): number {
  let step = Math.floor(t * count);
  if (
    position === 'start' ||
    position === 'jump-start' ||
    position === 'jump-both'
  ) {
    step += 1;
  }
  if (before && Number.isInteger(t * count)) step -= 1;
  const jumps =
    position === 'jump-both'
      ? count + 1
      : position === 'jump-none'
        ? count - 1
        : count;
  if (t >= 0 && step < 0) step = 0;
  if (t <= 1 && step > jumps) step = jumps;
  return step / jumps;
}

/** A `linear()`'s output at `t`: on the line between the points around it,
 *  the last of several at one input from that input on. */
function pointsAt(
  points: readonly { input: number; output: number }[],
  t: number,
): number {
  if (t <= points[0].input) return points[0].output;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const a = points[i];
    if (a.input > t) continue;
    const b = points[i + 1];
    if (!b) return a.output;
    if (b.input === a.input) return b.output;
    return (
      a.output + ((b.output - a.output) * (t - a.input)) / (b.input - a.input)
    );
  }
  return points[points.length - 1].output;
}

/** An easing as CSS serializes it. */
export function easingText(e: Easing): string {
  switch (e.type) {
    case 'linear':
      return 'linear';
    case 'cubic': {
      const k = `${e.x1},${e.y1},${e.x2},${e.y2}`;
      const named: Record<string, string> = {
        '0.25,0.1,0.25,1': 'ease',
        '0.42,0,1,1': 'ease-in',
        '0,0,0.58,1': 'ease-out',
        '0.42,0,0.58,1': 'ease-in-out',
      };
      return named[k] ?? `cubic-bezier(${e.x1}, ${e.y1}, ${e.x2}, ${e.y2})`;
    }
    case 'steps':
      return e.position === 'jump-end'
        ? `steps(${e.count})`
        : `steps(${e.count}, ${e.position})`;
    case 'points':
      return `linear(${e.points.map((p) => `${p.output} ${Number((p.input * 100).toFixed(6))}%`).join(', ')})`;
  }
}

/**
 * An easing function as `el.style` keeps it (CSS Easing 2, 2.4): `step-end`
 * and `step-start` as the `steps()` they are, an `end` left out, a stop's
 * output ahead of its inputs and each calculation simplified. The value is
 * one `parseEasing` takes.
 */
export function easingSpecified(value: string): string {
  const v = value.trim().toLowerCase();
  if (v === 'step-start') return 'steps(1, start)';
  if (v === 'step-end') return 'steps(1)';
  const m = /^(cubic-bezier|steps|linear)\((.*)\)$/s.exec(v);
  if (!m) return v;
  const number = (arg: string): string =>
    isMathFunction(arg)
      ? (mathNumber(arg) ?? arg)
      : String(parseNumber(arg) ?? arg);
  const args = splitCommas(m[2]).map((a) => a.trim());
  if (m[1] === 'cubic-bezier') {
    return `cubic-bezier(${args.map(number).join(', ')})`;
  }
  if (m[1] === 'steps') {
    const position = stepPosition(args[1]);
    return position === 'jump-end'
      ? `steps(${number(args[0])})`
      : `steps(${number(args[0])}, ${position})`;
  }
  const stops = args.map((arg) => {
    const stop = linearStop(arg);
    if (!stop) return arg;
    const inputs = stop.inputs.map((p) =>
      isMathFunction(p)
        ? (mathPercentage(p) ?? p)
        : `${parseNumber(p.slice(0, -1))}%`,
    );
    return [number(stop.output), ...inputs].join(' ');
  });
  return `linear(${stops.join(', ')})`;
}

/**
 * One animation of the `animation` shorthand from its longhands' values —
 * duration, easing, delay, iteration count, direction, fill mode, play
 * state and name — each left out where it is the initial one, but the
 * duration where a delay follows it, and `none` where all of them are. The
 * initial duration is `auto`: `0s` is written, since on a scroll's timeline
 * it is none of it, where `auto` is all. One
 * whose keyword the name is stays, since a keyword is what it can be before
 * it is a name: `none forwards` is an animation called `forwards`, and
 * `forwards` alone is none (CSS Animations 1, 4.2).
 */
export function animationItemText(parts: readonly string[]): string {
  const [duration, easing, delay, count, direction, fill, play, name] = parts;
  const delayed = delay !== '0s';
  const word = name.toLowerCase();
  const named = word !== 'none';
  const out: string[] = [];
  if (duration !== 'auto' || delayed || word === 'auto') out.push(duration);
  if (easing !== 'ease' || (named && parseEasing(word))) out.push(easing);
  if (delayed) out.push(delay);
  if (count !== '1' || word === 'infinite') out.push(count);
  if (direction !== 'normal' || (named && DIRECTIONS.has(word))) {
    out.push(direction);
  }
  if (fill !== 'none' || (named && FILL_MODES.has(word))) out.push(fill);
  if (play !== 'running' || (named && PLAY_STATES.has(word))) out.push(play);
  if (name !== 'none') out.push(name);
  return out.length ? out.join(' ') : 'none';
}

/** One item of a `transition` from its longhands' values: property,
 *  duration, easing, delay and behaviour, each left out at its initial
 *  value but for a duration before a delay, and `all` where that leaves
 *  nothing, as Chrome reads it. */
export function transitionItemText(parts: readonly string[]): string {
  const [property, duration, easing, delay, behavior] = parts;
  const delayed = delay !== '0s';
  const out: string[] = [];
  if (property !== 'all') out.push(property);
  if (duration !== '0s' || delayed) out.push(duration);
  if (easing !== 'ease') out.push(easing);
  if (delayed) out.push(delay);
  if (behavior !== 'normal') out.push(behavior);
  return out.length ? out.join(' ') : 'all';
}

/**
 * The `transition` shorthand as `el.style` keeps it: each of its five
 * longhands with its value (CSS Transitions 1, 2.5), or null for a value
 * that is none.
 */
export function transitionLonghandsOf(
  value: string,
): [string, string][] | null {
  const t = parseTransition(value);
  if (!t) return null;
  return [
    ['transition-property', t.properties.join(', ') || 'none'],
    ['transition-duration', t.durations.map(secondsText).join(', ')],
    ['transition-timing-function', t.easings.map(easingText).join(', ')],
    ['transition-delay', t.delays.map(secondsText).join(', ')],
    ['transition-behavior', t.behaviors.join(', ')],
  ];
}

/** A time as CSSOM writes it, in seconds. */
export function secondsText(ms: number): string {
  const r = Number((ms / 1000).toFixed(6));
  return `${Object.is(r, -0) ? 0 : r}s`;
}

/**
 * The `animation` shorthand as `el.style` keeps it: each longhand it sets,
 * with its value — the eight it is written with, and the timeline and the
 * range it sets back (CSS Animations 2, 4) — or null for a value that is
 * none.
 */
export function animationLonghandsOf(
  value: string,
  lengths?: Lengths,
): [string, string][] | null {
  const a = parseAnimation(value, lengths);
  if (!a) return null;
  return [
    [
      'animation-duration',
      a.durations
        .map((d) => (d === 'auto' ? 'auto' : secondsText(d)))
        .join(', '),
    ],
    ['animation-timing-function', a.easings.map(easingText).join(', ')],
    ['animation-delay', a.delays.map(secondsText).join(', ')],
    [
      'animation-iteration-count',
      a.iterations
        .map((n) => (n === Infinity ? 'infinite' : String(n)))
        .join(', '),
    ],
    ['animation-direction', a.directions.join(', ')],
    ['animation-fill-mode', a.fillModes.join(', ')],
    ['animation-play-state', a.playStates.join(', ')],
    ['animation-name', a.names.map((n) => n ?? 'none').join(', ')],
    ['animation-timeline', 'auto'],
    ['animation-range-start', 'normal'],
    ['animation-range-end', 'normal'],
  ];
}

/** One animation's timing, from its longhands. */
export interface Timing {
  /** Milliseconds an iteration takes. */
  duration: number;
  /** Whether that was `auto`, which on a scroll's timeline is all of its
   *  range. */
  auto?: boolean;
  /** Milliseconds before the first starts; less than none starts it part
   *  of the way through. */
  delay: number;
  /** Milliseconds after the last ends before it is over; a page's
   *  `updateTiming()` sets it, which no longhand does. */
  endDelay?: number;
  /** A delay a page set as a percentage, of the span a scroll's timeline
   *  runs it over (Web Animations 2, 4.2), where `delay` is then 0. */
  delayPercent?: number;
  endDelayPercent?: number;
  /** How many iterations: `Infinity` for ever, and a fraction ends part of
   *  the way through one. */
  iterations: number;
  direction: AnimationDirection;
  fill: FillMode;
}

/** The timing of the animation at `index` in an element's lists, a shorter
 *  list repeating as it does (CSS Animations 1, 4). */
export function timingAt(animations: Animations, index: number): Timing {
  const at = <T>(list: readonly T[]): T => list[index % list.length];
  const duration = at(animations.durations);
  return {
    duration: duration === 'auto' ? 0 : duration,
    auto: duration === 'auto',
    delay: at(animations.delays),
    iterations: at(animations.iterations),
    direction: at(animations.directions),
    fill: at(animations.fillModes),
  };
}

/**
 * What a page's `updateTiming()` set on a CSS animation's effect, which
 * stands over the `animation-*` longhand it names from then on, whatever
 * the style comes to (CSS Animations 2, 4.2): the rest still follow it.
 * An effect's easing is none of them: it eases the iteration under the
 * keyframes' `animation-timing-function`, which is no longhand's.
 */
export interface TimingOverride {
  duration?: number | 'auto';
  delay?: number;
  delayPercent?: number;
  endDelay?: number;
  endDelayPercent?: number;
  iterations?: number;
  direction?: AnimationDirection;
  fill?: FillMode;
}

/** A run's timing with what a page set laid over it (`TimingOverride`). */
export function overTiming(timing: Timing, over?: TimingOverride): Timing {
  if (!over) return timing;
  const out = { ...timing };
  if (over.duration !== undefined) {
    out.duration = over.duration === 'auto' ? 0 : over.duration;
    out.auto = over.duration === 'auto';
  }
  if (over.delay !== undefined) {
    out.delay = over.delay;
    delete out.delayPercent;
  }
  if (over.delayPercent !== undefined) {
    out.delay = 0;
    out.delayPercent = over.delayPercent;
  }
  if (over.endDelay !== undefined) {
    out.endDelay = over.endDelay;
    delete out.endDelayPercent;
  }
  if (over.endDelayPercent !== undefined) {
    out.endDelay = 0;
    out.endDelayPercent = over.endDelayPercent;
  }
  if (over.iterations !== undefined) out.iterations = over.iterations;
  if (over.direction !== undefined) out.direction = over.direction;
  if (over.fill !== undefined) out.fill = over.fill;
  return out;
}

/** Whether an animation has yet to start, is under way, or is over. */
export type Phase = 'before' | 'active' | 'after';

/**
 * How far through the frames of its current iteration an animation is,
 * `time` milliseconds after it started — 0 at its `from`, 1 at its `to` —
 * and its phase (Web Animations 1, 4.8 to 4.10). The progress is null
 * where the animation has no effect: before its delay unless it fills
 * backwards, and after its end unless it fills forwards. An iteration that
 * ends where the next begins is at 1, so an animation that fills forwards
 * holds its `to` and not its `from`; and one that alternates plays its odd
 * iterations backwards.
 */
export function progressAt(
  timing: Timing,
  time: number,
): {
  progress: number | null;
  phase: Phase;
  /** Whether the progress grows as time passes, at `time`. */
  forwards: boolean;
  /** How long from `time` the active phase goes on: 0 outside it. */
  left: number;
  /** The "before flag" an easing of it takes (`ease`), where it is set. */
  before?: true;
} {
  const { duration, delay, iterations, direction, fill } = timing;
  const active = duration === 0 || iterations === 0 ? 0 : duration * iterations;
  const end = Math.max(delay + active + (timing.endDelay ?? 0), 0);
  const beforeActive = Math.max(Math.min(delay, end), 0);
  const activeAfter = Math.max(Math.min(delay + active, end), 0);
  const phase: Phase =
    time < beforeActive ? 'before' : time >= activeAfter ? 'after' : 'active';
  let activeTime: number | null;
  if (phase === 'before') {
    activeTime =
      fill === 'backwards' || fill === 'both'
        ? Math.max(time - delay, 0)
        : null;
  } else if (phase === 'active') {
    activeTime = time - delay;
  } else {
    activeTime =
      fill === 'forwards' || fill === 'both'
        ? Math.max(Math.min(time - delay, active), 0)
        : null;
  }
  const left = phase === 'active' ? activeAfter - time : 0;
  if (activeTime === null) {
    return { progress: null, phase, forwards: true, left };
  }
  const overall =
    duration === 0
      ? phase === 'before'
        ? 0
        : iterations
      : activeTime / duration;
  let simple = overall === Infinity ? 0 : overall % 1;
  if (
    simple === 0 &&
    phase !== 'before' &&
    activeTime === active &&
    iterations !== 0
  ) {
    simple = 1;
  }
  let iteration: number;
  if (phase === 'after' && iterations === Infinity) iteration = Infinity;
  else if (simple === 1) iteration = Math.floor(overall) - 1;
  else iteration = Math.floor(overall);
  let forwards = direction === 'normal' || direction === 'alternate';
  if (direction === 'alternate' || direction === 'alternate-reverse') {
    const turn = direction === 'alternate-reverse' ? iteration + 1 : iteration;
    forwards = turn === Infinity || turn % 2 === 0;
  }
  const progress = forwards ? simple : 1 - simple;
  return phase === (forwards ? 'before' : 'after')
    ? { progress, phase, forwards, left, before: true }
    : { progress, phase, forwards, left };
}

/** One frame of a property's: where it is, the declaration it gives the
 *  property, the frame that is in — whose other declarations it is
 *  computed among — and the easing to the next frame of the property's. */
export interface TrackFrame {
  offset: number;
  declaration: Declaration;
  frame: Keyframe;
  easing: Easing | null;
}

/** A track among `tracks` takes a frame of its property's: in a
 *  `@keyframes`, over an earlier one's at that offset (CSS Animations 1,
 *  3), and in a script's effect beside it, where only a later declaration
 *  of the same keyframe takes its place: which of several at an offset is
 *  used goes by the side the progress is on (`spanAt`). */
export function addTrackFrame(
  tracks: Map<string, TrackFrame[]>,
  prop: string,
  given: TrackFrame,
  script: boolean,
): void {
  const track = tracks.get(prop);
  if (!track) {
    tracks.set(prop, [given]);
    return;
  }
  const at = track.findIndex(
    (f) => f.offset === given.offset && (!script || f.frame === given.frame),
  );
  if (at >= 0) track[at] = given;
  else track.push(given);
}

/**
 * A `@keyframes` by property: for each property its frames set, those
 * frames in order of offset, one at an offset but for a script's
 * (`addTrackFrame`). Kept by the rule.
 */
export function tracksOf(
  rule: KeyframesRule,
): ReadonlyMap<string, readonly TrackFrame[]> {
  const known = TRACKS.get(rule);
  if (known) return known;
  const tracks = new Map<string, TrackFrame[]>();
  for (const frame of rule.frames) {
    const easing = frame.easing === null ? null : parseEasing(frame.easing);
    for (const offset of frame.offsets) {
      for (const declaration of frame.declarations) {
        addTrackFrame(
          tracks,
          declaration.prop,
          { offset, declaration, frame, easing },
          !!rule.script,
        );
      }
    }
  }
  for (const track of tracks.values()) {
    track.sort((a, b) => a.offset - b.offset);
  }
  TRACKS.set(rule, tracks);
  return tracks;
}

const TRACKS = new WeakMap<
  KeyframesRule,
  ReadonlyMap<string, readonly TrackFrame[]>
>();

/**
 * Where a property is between its frames at an iteration's progress: the
 * frame before and the frame after — null for the element's own value,
 * where no frame is at 0 or at 1 and one is made of it (CSS Animations 1,
 * 3) — and how far between them it is, eased by the earlier frame's
 * easing, or the animation's. Of several at one offset, which a script's
 * effect may have, the last is where a span starts and the first where one
 * ends, and past either end of the iteration the outermost is the value
 * (Web Animations 1, "the effect value of a keyframe effect").
 */
export function spanAt(
  frames: readonly TrackFrame[],
  progress: number,
  easing: Easing,
  /** The "before flag" its easing takes (`ease`). */
  before = false,
): {
  from: TrackFrame | null;
  to: TrackFrame | null;
  q: number;
  /** Where in the iteration the span between the two starts and ends. */
  start: number;
  end: number;
  /** What eases it. */
  easing: Easing;
} {
  const points: { offset: number; frame: TrackFrame | null }[] = [];
  if (frames[0].offset > 0) points.push({ offset: 0, frame: null });
  for (const frame of frames) points.push({ offset: frame.offset, frame });
  if (frames[frames.length - 1].offset < 1) {
    points.push({ offset: 1, frame: null });
  }
  const last = points.length - 1;
  const alone =
    progress < 0 && points[0].offset === 0 && points[1].offset === 0
      ? 0
      : progress >= 1 &&
          points[last].offset === 1 &&
          points[last - 1].offset === 1
        ? last
        : -1;
  if (alone >= 0) {
    const { offset, frame } = points[alone];
    return {
      from: frame,
      to: frame,
      q: 0,
      start: offset,
      end: offset,
      easing: frame?.easing ?? easing,
    };
  }
  let at = 0;
  for (let i = 1; i < last; i += 1) {
    if (points[i].offset <= progress) at = i;
  }
  const a = points[at];
  const b = points[at + 1];
  const width = b.offset - a.offset;
  // a progress before the first frame or past the last is a distance out
  // of the span between the two nearest, which its easing extrapolates
  // (Web Animations 1, the effect value of a keyframe effect): an effect's
  // easing that overshoots runs its values past their ends
  const t = width > 0 ? (progress - a.offset) / width : 1;
  const eases = a.frame?.easing ?? easing;
  return {
    from: a.frame,
    to: b.frame,
    q: ease(eases, t, before),
    start: a.offset,
    end: b.offset,
    easing: eases,
  };
}
