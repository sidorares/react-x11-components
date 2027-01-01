// Custom properties and `var()` (CSS Custom Properties 1). A `--name`
// declaration is kept as written, per element and inherited; a `var()` in
// any other declaration is replaced by it before the declaration is read,
// so a shorthand, a `calc()` or a colour function sees the value it names.
//
// `if()` (CSS Values 5, 7.3) is replaced the same way and at the same time:
// it is a substitution function as `var()` is, its branches chosen by what
// the element's custom properties are, `style()`, and by `media()` and
// `supports()`. So a declaration with one waits, unread, for the element's
// custom properties, as one with a `var()` does.
//
// A custom function's call (CSS Mixins 1, 2), `--name(…)`, is the third:
// the `@function` it names is evaluated with its arguments where the call
// is replaced, and what its `result` comes to stands for the call. And
// `inherit()` (CSS Values 5, 7.6) is the fourth: the value the parent has,
// of a custom property or of a property, or of the one declared.
//
// A document with none of these pays nothing: the cascade asks only when
// some declaration has one (`Declaration.custom`, `Declaration.vars`).
//
// What an `attr()` substitutes is attr()-tainted (CSS Values 5, 8.7.2), and
// so is the whole of whatever a substitution made with a tainted value in
// it: a custom property, a `var()`, an `if()` whose condition read one. A
// tainted value as or in a URL makes its declaration invalid at
// computed-value time, so an attribute a page keeps a token in cannot be
// sent anywhere by a style sheet (`substituteIn`).

import { parseMathNumber } from './calc.js';
import { evaluateCondition, styleQuery } from './conditions.js';
import type { StyleAsker } from './conditions.js';
import { environmentValue } from './environment.js';
import { lengthZero, matchesSyntax, validSyntax } from './syntax.js';
import {
  earlyRandoms,
  hasRandom,
  representative,
  validRandoms,
} from './random.js';

/**
 * How many times a tainted value has been read: an attribute an `attr()`
 * substituted, or a tainted custom property a `var()`, a `style()` or an
 * `inherit()` read. Only ever counted up, so a substitution compares it
 * before and after to know whether anything it made it from was tainted —
 * through every nested `var()`, fallback and branch — with nothing passed
 * down to them. A document with no `attr()` never moves it.
 */
let taints = 0;
/** And how many times one an animation set has been, or what was made of it
 *  (CSS Custom Properties 1, 3: "animation-tainted"). */
let moves = 0;

/** What a custom property's value was made from: an `attr()`, and a
 *  declaration of a `@keyframes` rule's. */
export const ATTR_TAINT = 1;
export const ANIMATION_TAINT = 2;

/** Counts a value marked so as read. */
function countRead(marks: number | undefined): void {
  if (!marks) return;
  if (marks & ATTR_TAINT) taints += 1;
  if (marks & ANIMATION_TAINT) moves += 1;
}

/**
 * An element's custom properties: its own over those it inherits, with
 * every `var()` in them already replaced. A chain rather than a copy: an
 * element that sets two properties over a theme of three hundred holds
 * two, where a copy made every such element pay for the theme.
 */
export class CustomProps {
  /** Its own, where `null` is none over an inherited one (`initial`). */
  readonly own: Map<string, string | null>;
  readonly parent: CustomProps | null;
  readonly depth: number;
  /** Which of its own are tainted, and by what (`ATTR_TAINT`,
   *  `ANIMATION_TAINT`); null for none, which is every set in a document
   *  with no `attr()` and no animation of a custom property. */
  taint: Map<string, number> | null = null;

  constructor(parent: CustomProps | null) {
    // a lookup walks the chain, so a long one is folded into one map
    if (parent && parent.depth >= FOLD_DEPTH) parent = parent.folded();
    this.own = new Map();
    this.parent = parent;
    this.depth = parent ? parent.depth + 1 : 0;
  }

  get(name: string): string | undefined {
    for (let at: CustomProps | null = this; at; at = at.parent) {
      const value = at.own.get(name);
      if (value !== undefined) return value ?? undefined;
    }
    return undefined;
  }

  /** `get`, counting a tainted value as read (`taints`): what a
   *  substitution asks. */
  read(name: string): string | undefined {
    for (let at: CustomProps | null = this; at; at = at.parent) {
      const value = at.own.get(name);
      if (value !== undefined) {
        if (value !== null) countRead(at.taint?.get(name));
        return value ?? undefined;
      }
    }
    return undefined;
  }

  /** Whether the value `get` finds is attr()-tainted. */
  tainted(name: string): boolean {
    return (this.marks(name) & ATTR_TAINT) !== 0;
  }

  /** What the value `get` finds is tainted by, 0 for nothing. */
  marks(name: string): number {
    for (let at: CustomProps | null = this; at; at = at.parent) {
      const value = at.own.get(name);
      if (value !== undefined) {
        return value === null ? 0 : (at.taint?.get(name) ?? 0);
      }
    }
    return 0;
  }

  /** Marks one of its own as made from `marks`. */
  mark(name: string, marks: number): void {
    if (!marks) return;
    this.taint ??= new Map();
    this.taint.set(name, (this.taint.get(name) ?? 0) | marks);
  }

  /** `under` with each of these set over it that `was` has otherwise. */
  over(was: CustomProps | null, under: CustomProps | null): CustomProps {
    const out = new CustomProps(under);
    for (const name of this.folded().own.keys()) {
      const value = this.get(name)!;
      if (was?.get(name) === value) continue;
      out.own.set(name, value);
      out.mark(name, this.marks(name));
    }
    return out;
  }

  /** The whole chain as one link, with the same answers. */
  private folded(): CustomProps {
    const out = new CustomProps(null);
    const links: CustomProps[] = [];
    for (let at: CustomProps | null = this; at; at = at.parent) links.push(at);
    for (let i = links.length - 1; i >= 0; i -= 1) {
      const taint = links[i].taint;
      for (const [name, value] of links[i].own) {
        if (value === null) out.own.delete(name);
        else out.own.set(name, value);
        out.taint?.delete(name);
        if (value !== null) out.mark(name, taint?.get(name) ?? 0);
      }
    }
    return out;
  }
}

const FOLD_DEPTH = 16;

/** A custom property an `@property` rule registered, as the cascade
 *  reads it: whether it inherits, and its initial value, null for none. */
/** What a custom property's `revert-layer` and `revert-rule` roll back
 *  to, as written, or undefined for nothing (`customProperties`). */
export interface CustomReverts {
  layer: string | undefined;
  rule: string | undefined;
}

export interface Registration {
  inherits: boolean;
  initial: string | null;
  /** The syntax it was registered with, which a style query compares
   *  its values by (`styleQuery`). */
  syntax?: string;
}

/**
 * The custom properties an element has: `own`, its declarations in cascade
 * order, over `parent`'s. A `var()` in one of its own is resolved against
 * the rest, and one that names a property in a cycle with it, or none with
 * no fallback, leaves it no value at all (CSS Custom Properties 1 2.3, 3) —
 * but for a `registered` one, which is then as though `unset`: its
 * parent's where it inherits, its initial value where it does not, which
 * is also what `initial` gives it (CSS Properties and Values 1, 2.4).
 */
export function customProperties(
  own: ReadonlyMap<string, string>,
  parent: CustomProps | null,
  env: IfEnvironment | null = null,
  registered: ReadonlyMap<string, Registration> | null = null,
  /** What each of `own` is tainted by as it stands, with nothing in it to
   *  say so: what an animation or a transition set (`ATTR_TAINT`,
   *  `ANIMATION_TAINT`). */
  tainted: ReadonlyMap<string, number> | null = null,
  /** A registered property's value as it computes, by its syntax, against
   *  the element's units (`computeRegistered`); null where it is no value
   *  of the syntax. Absent, a value is kept as written, but for a `0` that
   *  is a length: what the cascade's first look, before the element's font
   *  is known, takes. */
  compute:
    | ((value: string, syntax: string, name: string) => string | null)
    | null = null,
  /** What a `revert-layer` and a `revert-rule` a `var()`'s fallback comes
   *  to roll back to, by property, as the cascade has them: undefined
   *  where nothing is under, which leaves it its parent's. */
  reverts: ReadonlyMap<string, CustomReverts> | null = null,
): CustomProps {
  const out = new CustomProps(parent);
  /** The parent's value, tainted as the parent's is. */
  const inherited = (name: string): string | null => {
    if (parent) out.mark(name, parent.marks(name));
    return parent?.get(name) ?? null;
  };
  const unset = (name: string): string | null => {
    const reg = registered?.get(name);
    return reg && !reg.inherits ? reg.initial : inherited(name);
  };
  /** A value set here, as the property's computed value has it; null
   *  where a registered property's is no value of its syntax. */
  const computed = (name: string, value: string): string | null => {
    const syntax = registered?.get(name)?.syntax;
    if (!syntax) return value;
    return compute ? compute(value, syntax, name) : lengthZero(value, syntax);
  };
  /** Sets `name` as a CSS-wide keyword has it, where `value` is one and
   *  nothing else. */
  const wide = (name: string, value: string): boolean => {
    const keyword = value.trim().toLowerCase();
    if (keyword === 'initial') {
      out.own.set(name, registered?.get(name)?.initial ?? null);
    } else if (keyword === 'inherit') {
      out.own.set(name, inherited(name));
    } else if (
      (keyword === 'revert-layer' || keyword === 'revert-rule') &&
      reverts?.has(name)
    ) {
      // the value the layers, or the rules, under its declaration give,
      // as one written there gives it (CSS Cascade 5, 7.3.6)
      const back =
        reverts.get(name)![keyword === 'revert-layer' ? 'layer' : 'rule'];
      out.own.set(
        name,
        back === undefined || hasVar(back)
          ? unset(name)
          : (computed(name, back) ?? unset(name)),
      );
    } else if (
      keyword === 'unset' ||
      keyword === 'revert' ||
      keyword === 'revert-layer' ||
      keyword === 'revert-rule'
    ) {
      // an unregistered custom property inherits, so each of these is its
      // parent's
      out.own.set(name, unset(name));
    } else {
      return false;
    }
    return true;
  };
  for (const [name, value] of own) {
    // a keyword's too: an animation's end of `inherit` beside an `attr()`
    const marks = tainted?.get(name);
    if (marks) out.mark(name, marks);
    if (wide(name, value)) continue;
    // one with a `var()` in it is computed once it is substituted
    out.own.set(
      name,
      hasVar(value) || hasIdentFunction(value)
        ? value
        : (computed(name, value) ?? unset(name)),
    );
  }
  const state = new Map<string, boolean>();
  const stack: string[] = [];
  const cyclic = new Set<string>();
  /** Its value, counted as read where it is tainted, as `read` counts. */
  const resolved = (name: string): string | undefined => {
    const value = out.own.get(name);
    if (value != null) countRead(out.taint?.get(name));
    return value ?? undefined;
  };
  const visit = (name: string): string | undefined => {
    // an inherited one was resolved where it was declared
    if (!own.has(name)) return parent?.read(name);
    const done = state.get(name);
    if (done === false) {
      // on the stack: a cycle, and nothing in it has a value, whatever
      // its fallbacks say
      for (let i = stack.lastIndexOf(name); i < stack.length; i += 1) {
        cyclic.add(stack[i]);
      }
      return undefined;
    }
    if (done === true) return resolved(name);
    state.set(name, false);
    stack.push(name);
    const raw = out.own.get(name);
    if (raw && (hasVar(raw) || hasIdentFunction(raw))) {
      // tainted as a whole where anything it was made from was
      const before = taints;
      const movesBefore = moves;
      // an `inherit()` finds the parent's, its own name's where it names
      // none
      let using = hasInherit(raw) ? inheritingEnv(env, name, parent) : env;
      // a `random-item()` is keyed by the property it is of, and its place
      // among the property's own
      if (using?.randomItem && ITEM_CALL.test(raw)) {
        using = { ...using, property: name, randomItems: { n: 0 } };
      }
      // what an `attr()` brings in is keyed by the property it is of too
      // and what a `style()` compares with
      if (
        (using?.attribute && ATTR_CALL.test(raw)) ||
        (using?.asker && STYLE_QUERY.test(raw))
      ) {
        using = { ...using, property: name, randomsEarly: { n: 0 } };
      }
      const tree = using?.trees?.get(name);
      if (tree) using = { ...using!, tree };
      let value = substitute(raw, visit, using);
      // and an `ident()` its substitution brought together, which a custom
      // property computes to the name it comes to, as any property does
      // (CSS Values 5, 6.2; WPT's ident-function-taint-animation)
      if (value !== null && hasIdentFunction(value)) {
        value = resolveIdentFunctions(value, parseMathNumber);
      }
      const made = value !== null && !cyclic.has(name);
      // a keyword a fallback left as the whole value is the property's, as
      // one written there is: `--c: var(--none, unset)`
      if (!(made && wide(name, value!))) {
        // and what is no value of a registered property's syntax is as
        // though it were unset (CSS Properties and Values 1, 2.8), but for
        // one of the universal syntax, which is the guaranteed-invalid
        // value as an unregistered one is (WPT's var-reference-registered-
        // properties-cycles): its initial value and its parent's stay out
        const kept = made ? computed(name, value!) : null;
        const reg = registered?.get(name);
        out.own.set(
          name,
          kept !== null
            ? kept
            : reg && (reg.syntax ?? '*').trim() !== '*'
              ? unset(name)
              : null,
        );
        if (kept !== null) {
          if (taints !== before) out.mark(name, ATTR_TAINT);
          if (moves !== movesBefore) out.mark(name, ANIMATION_TAINT);
        }
      }
    }
    stack.pop();
    state.set(name, true);
    return resolved(name);
  };
  for (const name of own.keys()) {
    visit(name);
    // an `anchor()` is only an inset's: a property registered with a
    // syntax holds none, whatever its fallback, and is as though `unset`
    // (CSS Anchor Positioning 1, 3.2); an `anchor-size()` is a length
    const syntax = registered?.get(name)?.syntax;
    const value = out.own.get(name);
    if (syntax && syntax.trim() !== '*' && value && ANCHOR_CALL.test(value)) {
      out.own.set(name, unset(name));
    }
  }
  return out;
}

const ANCHOR_CALL = /(?<![\w-])anchor\(/i;

/**
 * `substitute`, remembered for the properties it was asked against: the
 * elements under one that sets custom properties share its `CustomProps`,
 * so a `var()` a utility class writes is replaced once for all of them.
 * What is remembered goes with the properties. With none, there is nothing
 * to key it on that would go, and only fallbacks to read.
 *
 * The value of a property that is no custom property's: null, invalid at
 * computed-value time, where an attr()-tainted value is or is in a URL in
 * what it comes to (`taintsUrl`).
 */
export function substituteIn(
  value: string,
  props: CustomProps | null,
  env: IfEnvironment | null = null,
): string | null {
  // what a `media()` answers is the viewport's, which the properties do
  // not say
  // nor what an `inherit()` finds, which is the parent's
  // nor what an `attr()` reads, which is the element's, as what a
  // `style()` compares by is
  if (
    !props ||
    (env &&
      (MEDIA.test(value) ||
        INHERIT_CALL.test(value) ||
        (env.attribute && ATTR_CALL.test(value)) ||
        (env.randomItem && ITEM_CALL.test(value)) ||
        (env.asker && STYLE_QUERY.test(value)) ||
        (env.environment && SEGMENT_ENV.test(value)) ||
        (env.callsVary && DASHED_CALL.test(value))))
  ) {
    return substituteUntainted(value, props, env);
  }
  let memo = SUBSTITUTED.get(props);
  if (!memo) {
    memo = new Map();
    SUBSTITUTED.set(props, memo);
  }
  const hit = memo.get(value);
  if (hit !== undefined) return hit;
  const out = substituteUntainted(value, props, env);
  memo.set(value, out);
  return out;
}

/**
 * `substituteIn` for a property of an animation's (`animation-name` and its
 * kin): a custom property an animation set, or one made from it, has no
 * value there, and its `var()` is its fallback (CSS Custom Properties 1, 3),
 * as an animation that named itself would have no end.
 */
export function substituteUnmoved(
  value: string,
  props: CustomProps | null,
  env: IfEnvironment | null = null,
): string | null {
  return substitute(
    value,
    (name) =>
      props && !(props.marks(name) & ANIMATION_TAINT)
        ? props.read(name)
        : undefined,
    env,
  );
}

/** `substitute`, or null where what it comes to has a tainted value as or
 *  in a URL. Where nothing tainted was read, which is every substitution in
 *  a document with no `attr()`, it is `substitute` once; where something
 *  was, it is made again, noting where each tainted value went. */
/**
 * The custom properties `value` reads as it is substituted, an `attr()`'s
 * value's and a fallback's only where it is taken: what a cycle with the
 * property it is a declaration of is made of (CSS Values 5, 7.3), where
 * the names written in it say what it could read.
 */
export function customReadsOf(
  value: string,
  props: CustomProps,
  env: IfEnvironment | null,
): Set<string> {
  const read = new Set<string>();
  substitute(
    value,
    (name) => {
      read.add(name);
      return props.read(name);
    },
    env,
  );
  return read;
}

function substituteUntainted(
  value: string,
  props: CustomProps | null,
  env: IfEnvironment | null,
): string | null {
  const before = taints;
  const out = substitute(value, props, env);
  if (out === null || taints === before) return out;
  const ranges: number[] = [];
  const again = substitute(value, props, env, [], ranges);
  return again === null || taintsUrl(again, ranges) ? null : again;
}

/**
 * Whether one of `value`'s attr()-tainted ranges (`ranges`, a start and an
 * end each) is or is in a `<url>` (CSS Values 5, 8.7.2): a `url()`, a
 * `src()`, or a string an `image()` or an `image-set()` takes for one. A
 * tainted value elsewhere is no URL, though it be beside one: an
 * `image("a.png", attr(c type(<color>)))` fades to the attribute's colour.
 * Nor may one pick among an `image-set()`'s, by a resolution or a type,
 * which says what the attribute holds by what is fetched.
 */
export function taintsUrl(value: string, ranges: readonly number[]): boolean {
  const meets = (from: number, to: number): boolean => {
    for (let k = 0; k < ranges.length; k += 2) {
      if (ranges[k] < to && ranges[k + 1] > from) return true;
    }
    return false;
  };
  // the function each bracket open at `i` is, lowercase, '' for none
  const open: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      const close = end < 0 ? value.length : end + 1;
      if (URL_STRINGS.has(open[open.length - 1] ?? '') && meets(i, close)) {
        return true;
      }
      i = close - 1;
    } else if (c === '(' || c === '[' || c === '{') {
      let at = i;
      while (at > 0 && isNameChar(value[at - 1])) at -= 1;
      const name = c === '(' ? value.slice(at, i).toLowerCase() : '';
      if (name === 'url' || name === 'src') {
        const close = closingParen(value, i + 1);
        const end = close < 0 ? value.length : close + 1;
        if (meets(at, end)) return true;
        i = end - 1;
        continue;
      }
      if (name.endsWith('image-set') && picksImage(value, i + 1, meets)) {
        return true;
      }
      open.push(name);
    } else if (c === ')' || c === ']' || c === '}') {
      open.pop();
    }
  }
  return false;
}

/** Whether a tainted range is in what picks an `image-set()`'s option: any
 *  of it past the image it starts with. `start` is past its bracket. */
function picksImage(
  value: string,
  start: number,
  meets: (from: number, to: number) => boolean,
): boolean {
  const close = closingParen(value, start);
  const end = close < 0 ? value.length : close;
  /** Past the image of the option being read, or -1 while in it. */
  let after = -1;
  for (let i = start; i < end; i += 1) {
    const c = value[i];
    if (c === ',') {
      if (after >= 0 && meets(after, i)) return true;
      after = -1;
      continue;
    }
    if (c === '"' || c === "'") {
      const to = stringEnd(value, i);
      i = to < 0 ? end : to;
    } else if (c === '(') {
      const to = closingParen(value, i + 1);
      i = to < 0 ? end : to;
    } else continue;
    if (after < 0) after = i + 1;
  }
  return after >= 0 && meets(after, end);
}

/** The functions a string in which is a URL (CSS Images 4, 2.2 and 2.4). */
const URL_STRINGS = new Set(['image', 'image-set', '-webkit-image-set']);

const SUBSTITUTED = new WeakMap<CustomProps, Map<string, string | null>>();

const MEDIA = /(?:^|[^\w-])media\(/i;

/** An `if()`'s `style()`, which is answered in the units, the types and the
 *  inheritance of the element it is on. */
export const STYLE_QUERY = /(?<![\w-])style\(/i;

/** An `env()` of a viewport segment, which the display says and not the
 *  custom properties, so it is no value kept by them. */
const SEGMENT_ENV = /env\(\s*viewport-segment-/i;

/** Whether a value has a `random-item()` in it. */
export function hasRandomItem(value: string): boolean {
  return ITEM_CALL.test(value);
}

/** Whether a value has a `var()`, an `env()`, an `if()`, an `inherit()`
 *  or a custom function's call in it: whether it is read only once the
 *  element's custom properties are known. An `env()` reads none, but it is
 *  substituted as a `var()` is, at computed-value time (CSS Environment
 *  Variables 1, 3), and with them. */
export function hasVar(value: string): boolean {
  return VAR.test(value) || (value.includes('--') && DASHED_CALL.test(value));
}

/** A tree-counting function (CSS Values 5, 9): `sibling-index()` or
 *  `sibling-count()`, each of no arguments. */
const TREE_COUNTING = /(^|[^\w-])sibling-(index|count)\(\s*\)/gi;

/** Whether a value has a tree-counting function in it, which is the
 *  element's own number and resolved where the value is applied. */
export function hasTreeCounting(value: string): boolean {
  TREE_COUNTING.lastIndex = 0;
  return TREE_COUNTING.test(value);
}

/**
 * A value with its tree-counting functions (CSS Values 5, 9) replaced by
 * the numbers they come to: `index` is the element's place among its
 * parent's element children, from 1, and `count` how many those are.
 */
export function countTree(value: string, index: number, count: number): string {
  TREE_COUNTING.lastIndex = 0;
  return value.replace(
    TREE_COUNTING,
    (_, before: string, fn: string) =>
      `${before}${fn.toLowerCase() === 'index' ? index : count}`,
  );
}

/** An `ident()` (CSS Values 5, 6.2), which makes a name of its arguments. */
const IDENT_CALL = /(^|[^\w-])ident\(/gi;

/** Whether a value has an `ident()` in it, whose integers may be in the
 *  element's units and which is made where the value is applied. */
export function hasIdentFunction(value: string): boolean {
  IDENT_CALL.lastIndex = 0;
  return IDENT_CALL.test(value);
}

/**
 * A value with each `ident()` (CSS Values 5, 6.2) made the name it comes
 * to: its arguments, each a string, an integer or a name, joined and
 * written out as one name, escaped where it has to be. `integer` works an
 * integer's math function out, in the element's units. Null where one is
 * none — an argument of another kind, a math function that is no number,
 * or a name of nothing.
 */
export function resolveIdentFunctions(
  value: string,
  integer: (math: string) => number | null,
): string | null {
  let out = '';
  let from = 0;
  IDENT_CALL.lastIndex = 0;
  for (let m = IDENT_CALL.exec(value); m; m = IDENT_CALL.exec(value)) {
    const open = m.index + m[0].length;
    const close = closingParen(value, open);
    if (close < 0) return null;
    const name = identOf(value.slice(open, close), integer);
    if (name === null) return null;
    out += value.slice(from, m.index + m[1].length) + name;
    from = close + 1;
    IDENT_CALL.lastIndex = from;
  }
  return out + value.slice(from);
}

/** Whether each `ident()` in a value is one as it is parsed (CSS Values 5,
 *  6.2): something, and neither a list nor a `{}` block. What its arguments
 *  are is known once they are substituted. */
export function validIdents(value: string): boolean {
  IDENT_CALL.lastIndex = 0;
  for (let m = IDENT_CALL.exec(value); m; m = IDENT_CALL.exec(value)) {
    const open = m.index + m[0].length;
    const close = closingParen(value, open);
    const args = value.slice(open, close < 0 ? undefined : close);
    if (!args.trim() || braceAtTop(args) || topLevelComma(args) >= 0) {
      return false;
    }
  }
  return true;
}

/** `value` with each `random()` in an `ident()` keyed early, for `property`
 *  (`earlyRandoms`): an `ident()` is a substitution function, so they are
 *  worked out ahead of the value's own, and counted apart from them. */
export function earlyIdents(
  value: string,
  property: string,
  counter: { n: number },
): string | null {
  let out = '';
  let from = 0;
  IDENT_CALL.lastIndex = 0;
  for (let m = IDENT_CALL.exec(value); m; m = IDENT_CALL.exec(value)) {
    const open = m.index + m[0].length;
    const close = closingParen(value, open);
    if (close < 0) break;
    const args = earlyRandoms(
      value.slice(open, close),
      property,
      counter,
      true,
    );
    if (args === null) return null;
    out += value.slice(from, open) + args;
    from = close;
    IDENT_CALL.lastIndex = close;
  }
  return out + value.slice(from);
}

/** The name an `ident()`'s arguments come to, escaped as a name. */
function identOf(
  args: string,
  integer: (math: string) => number | null,
): string | null {
  let name = '';
  for (const arg of identArguments(args)) {
    if (arg[0] === '"' || arg[0] === "'") {
      // a string's characters, as they are
      name += unescapeName(arg.slice(1, arg.endsWith(arg[0]) ? -1 : undefined));
    } else if (/^[+-]?\d+$/.test(arg)) {
      name += String(Number(arg));
    } else if (/^ident\(/i.test(arg)) {
      // one in another's argument is the name it comes to (WPT's
      // ident-function-substitution)
      const inner = resolveIdentFunctions(arg, integer);
      if (inner === null) return null;
      name += unescapeName(inner);
    } else if (/^[\w-]+\(/.test(arg)) {
      const n = integer(arg);
      if (n === null || !Number.isFinite(n)) return null;
      name += String(Math.round(n));
    } else if (/^(?:--|-?(?:[a-z_]|[^\x00-\x7f]|\\))/i.test(arg)) {
      name += unescapeName(arg);
    } else return null;
  }
  if (!name || name === '-') return null;
  return escapeName(name);
}

/** An `ident()`'s arguments, apart at the white space between them. */
function identArguments(args: string): string[] {
  const out: string[] = [];
  let at = -1;
  for (let i = 0; i <= args.length; i += 1) {
    const c = args[i];
    if (i === args.length || /\s/.test(c)) {
      if (at >= 0) out.push(args.slice(at, i));
      at = -1;
      continue;
    }
    if (at < 0) at = i;
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") {
      const end = stringEnd(args, i);
      i = end < 0 ? args.length - 1 : end;
    } else if (c === '(') {
      const end = closingParen(args, i + 1);
      i = end < 0 ? args.length - 1 : end;
    }
  }
  return out;
}

/** A name written out so that it reads back as itself (CSSOM 2.1). */
function escapeName(name: string): string {
  let out = '';
  for (let i = 0; i < name.length; i += 1) {
    const c = name[i];
    const code = c.charCodeAt(0);
    const digit = code >= 0x30 && code <= 0x39;
    if (code === 0) out += '\uFFFD';
    else if (
      (code >= 1 && code <= 0x1f) ||
      code === 0x7f ||
      (digit && (i === 0 || (i === 1 && name[0] === '-')))
    ) {
      out += `\\${code.toString(16)} `;
    } else if (/[\w-]/.test(c) || code > 0x7f) out += c;
    else out += `\\${c}`;
  }
  return out;
}

/** Whether a value has an `inherit()` in it, which reads the parent. */
export function hasInherit(value: string): boolean {
  return INHERIT_CALL.test(value);
}

/**
 * `env` for a value of `property` with an `inherit()` in it: one whose
 * `inherited` finds a custom property in `parent`, the parent's custom
 * properties, and anything else where `env` would.
 */
export function inheritingEnv(
  env: IfEnvironment | null,
  property: string,
  parent: CustomProps | null,
): IfEnvironment {
  return {
    ...(env ?? NO_ENV),
    property,
    inherited: (name) =>
      name.startsWith('--') ? parent?.read(name) : env?.inherited?.(name),
  };
}

/** What nothing answers: no media query and no `@supports` holds. */
const NO_ENV: IfEnvironment = {
  media: () => false,
  supports: () => false,
};

/**
 * What an `if()` asks beyond the element's custom properties: whether a
 * media query holds, for `media()`, and a `@supports` condition, for
 * `supports()`. Without one, both are unknown, and hold nowhere. And what a
 * custom function's call asks: the `@function` its name finds, and whether
 * a value is of a type its parameters or its `returns` name.
 */
export interface IfEnvironment {
  media(query: string): boolean;
  supports(condition: string): boolean;
  /** The `@function` a dashed function names, or null for none, which
   *  leaves the call no value. */
  fn?(
    name: string,
    tree: object | null,
  ): { fn: CustomFunction; tree: object | null } | null;
  /** The shadow root of the tree the value was written in, where a call's
   *  name is looked for first, or null for the document's. */
  tree?: object | null;
  /** That of each custom property's declaration, where it is another. */
  trees?: ReadonlyMap<string, object>;
  /** Whether the `@container` queries of a function's body hold of the
   *  element the value is on. */
  container?(queries: unknown): boolean;
  /** Whether `value` is of `syntax` (`syntax.ts`); absent, every value is. */
  matches?(value: string, syntax: string): boolean;
  /** Whether some `@function` is chosen by a media query, holds one, or
   *  reads the element, so that what a call comes to is more than its text
   *  and the custom properties say. */
  callsVary?: boolean;
  /** What an `inherit()` of `name` finds: the parent's custom property of
   *  the name, or the parent's computed value of the property, as text;
   *  undefined for none. Absent, `inherit()` finds nothing. */
  inherited?(name: string): string | undefined;
  /** The property the value is the declaration of, which an `inherit()`
   *  with no name inherits. */
  property?: string;
  /** An environment variable the user agent defines for this document
   *  alone, at its indices — a viewport segment's (`display.ts`) — or
   *  undefined, which leaves it to the ones every document has. */
  environment?(name: string, indices: readonly number[]): string | undefined;
  /** The element's attribute of a name, which an `attr()` reads (CSS
   *  Values 5, 7.7), in a namespace where one is given and in none where
   *  it is null; undefined where it has none. Absent, an `attr()` is
   *  left as it is written, for what reads it to answer (`content`'s). */
  attribute?(name: string, namespace?: string | null): string | undefined;
  /** What an `if()`'s `style()` reads of the element the value is on: its
   *  units, what its properties are registered as and what it inherits
   *  (`STYLE_QUERY`). Absent, values compare as they are written. */
  asker?: StyleAsker & {
    /** A value compared with, its tree-counting functions and its
     *  `random()`s the element's. */
    settle?(text: string, env: IfEnvironment): string | null;
  };
  /** How many `random()`s the declaration's typed `attr()`s have brought
   *  in, each keyed early by its place (`earlyRandoms`): one count across
   *  the declaration. */
  randomsEarly?: { n: number };
  /** A `random-item()`'s random base value, in [0, 1), for its first
   *  argument once that is substituted, a declaration of `property`, and
   *  its place among the declaration's `random-item()`s; null where the
   *  argument is no key (`random.ts`, `itemBase`). Absent, a call is left
   *  as it is written, and the value it is in is none. */
  randomItem?(key: string, property: string, index: number): number | null;
  /** How many `random-item()`s the declaration has had picked, which
   *  counts each one's place: one count across the declaration. */
  randomItems?: { n: number };
}

/**
 * A custom function (CSS Mixins 1, 2.1): its parameters, the type it
 * returns, and its body, in the order written.
 */
export interface CustomFunction {
  params: readonly FunctionParam[];
  /** The syntax its `result` is held to, or null for any (`type(*)`). */
  returns: string | null;
  body: readonly FunctionItem[];
}

export interface FunctionParam {
  /** As written: a custom property's name, case and all. */
  name: string;
  /** The syntax an argument is held to, or null for any. */
  syntax: string | null;
  /** What it is where the call gives it nothing, or something not of its
   *  type; null for none, which leaves it no value. */
  fallback: string | null;
}

/** A descriptor of a function's body — `result`, or a local custom
 *  property — or an `@media` or an `@container` block of more of them. A `@supports` block
 *  is read as the sheet is, and its descriptors are the body's. */
export type FunctionItem =
  | { kind: 'descriptor'; name: string; value: string }
  | { kind: 'media'; condition: string; body: readonly FunctionItem[] }
  /** Its queries as the cascade reads a rule's (`ContainerQuery`). */
  | { kind: 'container'; queries: unknown; body: readonly FunctionItem[] };

/**
 * Whether each `var()` in a value is one: closed, naming a custom property,
 * and with a fallback, if it has one, that could be a declaration's value —
 * no `;` or `!` outside its brackets, no string a newline cuts off. One that
 * is not makes its declaration invalid as it is parsed, not as it is used,
 * so the declaration before it stands (CSS Custom Properties 1 3). An
 * `if()` has to close, and the `var()`s in its branches be ones.
 */
export function validVars(value: string): boolean {
  let i = 0;
  for (;;) {
    const found = findVar(value, i);
    if (!found) return true;
    const { open, kind } = found;
    let close = closingParen(value, open);
    // the value's end closes what it ends inside
    if (close < 0) {
      if (unbalanced(value.slice(open))) return false;
      close = value.length;
    }
    const inner = value.slice(open, close);
    if (kind === 'attr') {
      const comma = topLevelComma(inner);
      const head = comma < 0 ? inner : inner.slice(0, comma);
      // a name or a type a substitution gives is read once it has
      // one that is none falls back, as it is an arbitrary substitution's
      // argument (CSS Values 5, 7.7): only what could be no value is refused
      if (
        !head.trim() ||
        // an `attr()` names one attribute, in one namespace
        /^\s*\*\|/.test(head) ||
        unbalanced(head) ||
        braceAtTop(head) ||
        !validArguments(head)
      ) {
        return false;
      }
      if (comma >= 0) {
        const fallback = inner.slice(comma + 1);
        if (topLevel(fallback, ';') >= 0 || topLevel(fallback, '!') >= 0) {
          return false;
        }
        // a `{}` block in it is the whole of it, or nothing
        if (bracedArgument(fallback) === null) return false;
        if (hasVar(fallback) && !validVars(fallback)) return false;
      }
      i = close + 1;
      continue;
    }
    if (kind === 'if' || kind === 'fn' || kind === 'item') {
      const valid =
        kind === 'if'
          ? validIf(inner)
          : kind === 'item'
            ? validItems(inner)
            : validCallArguments(inner);
      if (!valid) return false;
      i = close + 1;
      continue;
    }
    const comma = topLevelComma(inner);
    let name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    if (kind === 'var' && !NAME.test(name)) {
      // a `{}` block that is the whole of it is what it holds, and a name a
      // substitution gives is read once it has (CSS Values 5, "component
      // function commas"; CSS Variables 2, 3.1)
      const held = bracedArgument(name);
      if (held === null) return false;
      name = held;
    }
    const given = kind === 'var' && hasVar(name) && validArguments(name);
    // an `inherit()` may name a property, or nothing: the one declared;
    // an `env()` names a variable, and its indices if it is an array
    // what an `env()` names is judged as it is substituted, as a `var()`'s
    // value is: as it is parsed, any head but none, or one with a `{}`
    // block in it (WPT's css-env/syntax: `env(10px)` is invalid at
    // computed-value time, `env({})` as it is parsed)
    const named =
      kind === 'inherit'
        ? !name || INHERIT_NAME.test(name)
        : kind === 'env' && name !== '' && !/[{}]/.test(name);
    // and a `var()`'s name may be an `ident()`, read as it is substituted
    // an `inherit()` with a fallback names something
    if (kind === 'inherit' && !name && comma >= 0) return false;
    const made = kind === 'var' && /^ident\(/i.test(name) && name.endsWith(')');
    if (!named && !made && !given && !NAME.test(name)) return false;
    if (comma >= 0) {
      const fallback = inner.slice(comma + 1);
      if (topLevel(fallback, ';') >= 0 || topLevel(fallback, '!') >= 0) {
        return false;
      }
      // a bracket in it that nothing closes is no value at all
      if (unbalanced(fallback)) return false;
      if (hasVar(fallback) && !validVars(fallback)) return false;
      // and a `{}` block in it is the whole of it, or nothing
      if (bracedArgument(fallback) === null) return false;
    }
    i = close + 1;
  }
}

/** A name a `var()` may give: two dashes, and name characters. `--` alone
 *  names nothing a declaration can set, and so falls back. */
const NAME =
  /^--(?:[\w-]|[^\x00-\x7f]|\\[0-9a-f]{1,6}[ \t\n\r\f]?|\\[^0-9a-f\n\r\f])*$/i;

/** A name with its escapes read: `--\30 ` is `--0`. */
function unescapeName(name: string): string {
  if (!name.includes('\\')) return name;
  return name.replace(
    /\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|([\s\S]))/gi,
    (_, hex: string | undefined, ch: string | undefined) => {
      if (!hex) return ch ?? '';
      // nothing, a surrogate or past Unicode is the replacement character,
      // as CSS reads it, where `fromCodePoint` would throw
      const code = parseInt(hex, 16);
      const valid =
        code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return String.fromCodePoint(valid ? code : 0xfffd);
    },
  );
}

const VAR = /(?:^|[^\w-])(?:var|env|if|inherit|attr|random-item)\(/i;

/** A `random-item()`, which picks one of its items for the element and the
 *  property (CSS Values 5, 8.3). */
const ITEM_CALL = /(?:^|[^\w-])random-item\(/i;

/** What an `env()` names before its fallback (CSS Environment Variables 1,
 *  3): a `<custom-ident>`, and the indices into it where the variable is an
 *  array, each an `<integer [0,∞]>`. */
const ENV_HEAD =
  /^(?:--|-?(?:[a-z_]|[^\x00-\x7f]|\\[^\n\r\f]))(?:[\w-]|[^\x00-\x7f]|\\[^\n\r\f])*(?:\s+\d+)*$/i;

/** An `attr()`, which reads the element and not its custom properties. */
const ATTR_CALL = /(?:^|[^\w-])attr\(/i;

const INHERIT_CALL = /(?:^|[^\w-])inherit\(/i;

/** What an `inherit()` may name: a custom property, or a property. */
const INHERIT_NAME = /^-?[a-z][a-z-]*$/i;

/** A custom function's call: a dashed ident straight before a bracket. */
/** A call of a custom function. */
export const DASHED_CALL = /(?:^|[^\w-])--(?:[\w-]|[^\x00-\x7f])+\(/;

/**
 * `value` with each `var()` in it replaced by the custom property it names,
 * or by its fallback where there is none — or null where there is neither,
 * which makes the declaration invalid at computed-value time. A value is
 * put in with a space either side, so what the tokenizer would not join
 * is not joined: `var(--size)px` is no length.
 */
export function substitute(
  value: string,
  lookup: CustomProps | ((name: string) => string | undefined) | null,
  env: IfEnvironment | null = null,
  /** The custom functions being evaluated, outermost first, a call of any
   *  of which again is a cycle. */
  calls: readonly string[] = [],
  /** Where the attr()-tainted replacements went in what comes back, a
   *  start and an end each, where it is wanted: each function a tainted
   *  value went into the making of is tainted whole. */
  tainted: number[] | null = null,
): string | null {
  const get =
    typeof lookup === 'function'
      ? lookup
      : (name: string) => lookup?.read(name);
  let out = '';
  let i = 0;
  for (;;) {
    const found = findVar(value, i);
    if (!found) break;
    const { at, open, kind } = found;
    let close = closingParen(value, open);
    // a function the value ends inside is closed by its end, as CSS's
    // tokenizer closes it (CSS Syntax 3, 5.4.9)
    if (close < 0) {
      if (unbalanced(value.slice(open))) return null;
      close = value.length;
    }
    const inner = value.slice(open, close);
    const before = taints;
    let replacement: string | undefined | null;
    if (kind === 'attr') {
      replacement = env?.attribute
        ? attrValue(inner, get, env, calls)
        : value.slice(at, close + 1);
      if (replacement === null) return null;
    } else if (kind === 'if') {
      replacement = chooseBranch(inner, get, env, calls);
      if (replacement === null) return null;
    } else if (kind === 'fn') {
      const name = value.slice(at, open - 1);
      replacement = callFunction(name, inner, get, env, calls);
      if (replacement === null) return null;
    } else if (kind === 'item') {
      replacement = env?.randomItem
        ? chooseItem(inner, get, env, calls)
        : value.slice(at, close + 1);
      if (replacement === null) return null;
    } else {
      const comma = topLevelComma(inner);
      let name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
      if (kind === 'var' && !NAME.test(name)) {
        name = bracedArgument(name) ?? name;
      }
      if (kind === 'inherit') {
        // the parent's value of what it names, a custom property's or a
        // property's, or of the property declared where it names none
        if (name && !NAME.test(name) && !INHERIT_NAME.test(name)) return null;
        const of = name ? unescapeName(name) : env?.property;
        replacement = of ? env?.inherited?.(of) : undefined;
      } else if (kind === 'env') {
        // the user agent's variable, at its indices; one it does not
        // define falls back as an undefined custom property does
        if (!ENV_HEAD.test(name)) return null;
        const [ident, ...indices] = name.split(/\s+/);
        const at = indices.map(Number);
        replacement =
          env?.environment?.(unescapeName(ident), at) ??
          environmentValue(unescapeName(ident), at);
      } else if (/^ident\(/i.test(name) || hasVar(name)) {
        // a name an `ident()` or a substitution makes, its own `var()`s
        // first: one that is no custom property's, or none at all, is a
        // lookup of nothing, which falls back (CSS Values 5, 6.2; WPT's
        // var-ident-function and variable-reference-name-substitution)
        const inside = hasVar(name) ? substitute(name, get, env, calls) : name;
        const made =
          inside === null
            ? null
            : resolveIdentFunctions(inside, parseMathNumber);
        replacement =
          made !== null && NAME.test(made)
            ? get(unescapeName(made))
            : undefined;
      } else {
        if (!NAME.test(name)) return null;
        replacement = get(unescapeName(name));
      }
      if (replacement === undefined) {
        if (comma < 0) return null;
        // one in a `{}` block is what the block holds
        const fallback = bracedArgument(inner.slice(comma + 1));
        if (fallback === null) return null;
        const resolved = hasVar(fallback)
          ? substitute(fallback, get, env, calls)
          : fallback;
        if (resolved === null) return null;
        replacement = resolved;
      }
    }
    // a space either side, where nothing parts it from what is around it
    // already, so the tokenizer joins nothing that was apart
    out += value.slice(i, at);
    if (out && !/[\s([{,]$/.test(out)) out += ' ';
    const start = out.length;
    out += replacement.trim();
    if (tainted && taints !== before) tainted.push(start, out.length);
    const next = value[close + 1];
    if (next !== undefined && !/[\s)\]},]/.test(next)) out += ' ';
    i = close + 1;
  }
  const whole = out + value.slice(i);
  if (tainted?.length) {
    // what the trim takes from its start moves every range back
    const lead = whole.length - whole.trimStart().length;
    for (let k = 0; k < tainted.length; k += 1) tainted[k] -= lead;
  }
  return whole.trim();
}

/** The units a number in an attribute may be given by an `attr()`'s type
 *  (CSS Values 5, 7.7.1, `<attr-unit>`). */
const ATTR_UNIT =
  /^(?:%|px|em|rem|ex|rex|cap|rcap|ch|rch|ic|ric|lh|rlh|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|cm|mm|q|in|pt|pc|deg|grad|rad|turn|s|ms|hz|khz|dpi|dpcm|dppx|x|fr)$/i;

const ATTR_NUMBER = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?$/i;

/**
 * What an `attr()` comes to (CSS Values 5, 7.7): the element's attribute,
 * as a string where it gives no type, parsed as its type where it does —
 * `type(<syntax>)`, `number` or a unit, which a number becomes a dimension
 * of. An attribute it does not have, or that is not of its type, is its
 * fallback; with none, a typed one has no value and an untyped one is the
 * empty string. Null for a call that is no `attr()` at all.
 *
 * Its name and type are substituted first, so `attr(var(--x))` reads the
 * attribute `--x` names, and a name and type that are none once they are
 * is its fallback, or no value (8.7.1). A name in a namespace is one an
 * `@namespace` rule declared the prefix of (`namespacePrefix`); any other
 * prefix names no attribute. What the attribute holds, once it is read,
 * is attr()-tainted (`taints`), whether it parsed or the fallback stood
 * for it.
 */
function attrValue(
  inner: string,
  get: (name: string) => string | undefined,
  env: IfEnvironment,
  calls: readonly string[],
): string | null {
  // the attributes found in a cycle, for as long as the outermost `attr()`
  // is being worked out
  if (attrCycles) return attrValueIn(inner, get, env, calls);
  attrCycles = new Set();
  try {
    return attrValueIn(inner, get, env, calls);
  } finally {
    attrCycles = null;
  }
}

/**
 * The attributes whose values read themselves, through others or not, as
 * an `attr()` and all it substitutes is worked out: each from the one read
 * again to the one that read it (CSS Values 5, 7.3, "cyclic substitution
 * contexts"). Such an attribute's value fails, whatever fallbacks it holds,
 * so only an `attr()` outside the cycle falls back: a cycle of three, each
 * with a fallback, comes to the fallback of the `attr()` that entered it,
 * where it came to the fallback of the last one in it.
 */
let attrCycles: Set<string> | null = null;

function attrValueIn(
  inner: string,
  get: (name: string) => string | undefined,
  env: IfEnvironment,
  calls: readonly string[],
): string | null {
  const comma = topLevelComma(inner);
  let headText = comma < 0 ? inner : inner.slice(0, comma);
  if (hasVar(headText)) headText = substitute(headText, get, env, calls) ?? '';
  const head = attrHead(headText);
  const fallback = (typed: boolean): string | null => {
    if (comma < 0) return typed ? null : '""';
    // what a `{}` block holds, where the fallback is one
    const text = bracedArgument(inner.slice(comma + 1));
    if (text === null) return null;
    return hasVar(text) ? substitute(text, get, env, calls) : text;
  };
  if (!head) return fallback(true);
  const { name, prefix, syntax, unit, number } = head;
  const typed = syntax !== null || number || unit !== null;
  // a missing attribute with no fallback is the empty string only where
  // no type is given: an explicit `raw-string` makes the declaration
  // invalid, as every other type does (CSS Values 5, 7.7)
  const missing = (): string | null => fallback(typed || head.raw);
  let namespace: string | null = null;
  if (prefix) {
    const declared = namespaceOfPrefix(prefix);
    if (declared === undefined) return missing();
    namespace = declared;
  }
  const raw = env.attribute!(unescapeName(name), namespace);
  if (raw === undefined) return missing();
  taints += 1;
  // an attribute whose value reads itself, through others or not, has none,
  // and nor has any it reads itself through
  const key = `attr ${name.toLowerCase()}`;
  const on = calls.indexOf(key);
  if (on >= 0) {
    for (let i = on; i < calls.length; i += 1) attrCycles!.add(calls[i]);
    return null;
  }
  if (!typed) return cssString(raw);
  if (unit !== null || number) {
    const n = raw.trim();
    if (!ATTR_NUMBER.test(n)) return fallback(true);
    if (number) return n;
    if (!ATTR_UNIT.test(unit!)) return fallback(true);
    return `${n}${unit!.toLowerCase()}`;
  }
  // the attribute is read as a value, what it substitutes in it too
  const parsed = hasVar(raw)
    ? substitute(raw, get, env, [...calls, key])
    : raw.trim();
  if (parsed === null || !parsed || attrCycles!.has(key)) {
    return fallback(true);
  }
  // a `random()` is of its arguments' type, and is keyed early, for the
  // property the declaration is of (`earlyRandoms`)
  const random = hasRandom(parsed);
  const like = random && validRandoms(parsed) ? representative(parsed) : null;
  if (random && like === null) return fallback(true);
  if (!matchesSyntax(like ?? parsed, syntax!)) return fallback(true);
  let out = parsed;
  if (random && env.property) {
    const early = earlyRandoms(
      parsed,
      env.property,
      (env.randomsEarly ??= { n: 0 }),
    );
    if (early === null) return fallback(true);
    out = early;
  }
  // substituted as the value it was parsed as, which serializes a
  // dimension's unit in lowercase (CSS Values 4, 4.2): `3EM` is `3em`
  return NUMERIC_SYNTAX.test(syntax!)
    ? out.replace(/(\d\.?)([a-z]+)\b/gi, (_, n, u) => n + u.toLowerCase())
    : out;
}

/** A syntax with a dimension in it, whose units serialize lowercase. */
const NUMERIC_SYNTAX =
  /<(?:length|length-percentage|angle|time|resolution|flex|frequency)>/;

/** An `attr()`'s name and type, before its fallback: null where it is
 *  none, which makes its declaration none as it is parsed. Its prefix is
 *  the namespace's as written, '' for `|name`, which is no namespace, and
 *  null for none; `*` is none, since an `attr()` names one attribute (CSS
 *  Values 5, 8.7). A `type()` of a URL is none either: no attribute can
 *  be one (8.7.2). */
function attrHead(text: string): {
  name: string;
  prefix: string | null;
  syntax: string | null;
  unit: string | null;
  number: boolean;
  raw: boolean;
} | null {
  const m =
    /^\s*(?:((?:[\w-]|[^\x00-\x7f]|\\.)*)\|)?((?:[\w-]|[^\x00-\x7f]|\\.)+)\s*([\s\S]*)$/.exec(
      text,
    );
  if (!m) return null;
  const name = m[2];
  const prefix = m[1] ?? null;
  const typeText = m[3].trim();
  if (/^type\(/i.test(typeText)) {
    let end = closingParen(typeText, 5);
    if (end >= 0 && typeText.slice(end + 1).trim()) return null;
    if (end < 0) end = typeText.length;
    const syntax = typeText.slice(5, end).trim();
    if (!validSyntax(syntax) || /<url>/i.test(syntax)) return null;
    return { name, prefix, syntax, unit: null, number: false, raw: false };
  }
  if (/^number$/i.test(typeText)) {
    return { name, prefix, syntax: null, unit: null, number: true, raw: false };
  }
  if (!typeText || /^raw-string$/i.test(typeText)) {
    const raw = !!typeText;
    return { name, prefix, syntax: null, unit: null, number: false, raw };
  }
  // an ident is a unit, which only a unit's name is the type of; and
  // anything else is no type
  if (!/^(?:%|-?[a-z_][\w-]*)$/i.test(typeText)) return null;
  return {
    name,
    prefix,
    syntax: null,
    unit: typeText,
    number: false,
    raw: false,
  };
}

/**
 * The prefix an `attr()` in a style sheet is given for a namespace an
 * `@namespace` rule declared there (CSS Namespaces 3): a sheet's prefix
 * stands for its URL in that sheet alone, so the parser writes the URL in
 * where it reads one (`namespacedAttrs`), as an ident that holds it.
 */
export function namespacePrefix(url: string): string {
  let hex = '';
  for (let i = 0; i < url.length; i += 1) {
    hex += url.charCodeAt(i).toString(16).padStart(4, '0');
  }
  return `${NAMESPACE_MARK}${hex}`;
}

const NAMESPACE_MARK = '-rx-ns-';

/** The URL a prefix `namespacePrefix` wrote stands for, null for a
 *  namespace of nothing, which is none; undefined for any other prefix,
 *  which no `@namespace` declared. */
function namespaceOfPrefix(prefix: string): string | null | undefined {
  if (!prefix.startsWith(NAMESPACE_MARK)) return undefined;
  const hex = prefix.slice(NAMESPACE_MARK.length);
  if (hex.length % 4 || /[^0-9a-f]/.test(hex)) return undefined;
  let url = '';
  for (let i = 0; i < hex.length; i += 4) {
    url += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  }
  return url || null;
}

/**
 * `value` with the namespace prefix of each `attr()` in it that
 * `namespaces` declares written as the URL it stands for
 * (`namespacePrefix`). One it does not declare is left as written, and
 * names no attribute.
 */
export function namespacedAttrs(
  value: string,
  namespaces: ReadonlyMap<string, string>,
): string {
  return value.replace(
    /(?<![\w-])(attr\(\s*)((?:[\w-]|[^\x00-\x7f])+)\|(?!=)/gi,
    (all, open: string, prefix: string) => {
      const url = namespaces.get(prefix);
      return url === undefined ? all : `${open}${namespacePrefix(url)}|`;
    },
  );
}

/** `text` as a CSS string, quoted and escaped (CSSOM, "serialize a
 *  string"). */
export function cssString(text: string): string {
  return `"${text.replace(/[\\"]/g, '\\$&').replace(/[\n\r\f]/g, '\\a ')}"`;
}

/** What a parameter or a local of a call comes to, null for no value, and
 *  whether it was made with what an `attr()` or an animation brought in:
 *  counted as read only where it is (`taints`, `moves`). */
interface FrameValue {
  v: string | null;
  tainted: boolean;
  moved: boolean;
}

function measured(work: () => string | null): FrameValue {
  const [t, m] = [taints, moves];
  const v = work();
  const out = { v, tainted: taints !== t, moved: moves !== m };
  taints = t;
  moves = m;
  return out;
}

/** The functions found in a cycle while the outermost call is worked out:
 *  each is as though it had no value, whatever its result says (CSS Values
 *  5, 7.3), a default or a local nothing reads among what it calls by. */
let callCycles: Set<string> | null = null;
/** What a call in `calls` goes by: two functions of one name in two trees
 *  are two. */
const CALL_KEYS = new WeakMap<CustomFunction, string>();
let callKeys = 0;

const WIDE_KEYWORD =
  /^\s*(initial|inherit|unset|revert|revert-layer|revert-rule)\s*$/i;

/**
 * What a call of the custom function `name` comes to (CSS Mixins 1, 2.3),
 * or null where it has no value: no `@function` of the name in the tree the
 * value is of or one around it, a call inside one of the functions it calls
 * (a cycle), more arguments than parameters, or none for a parameter with no
 * default, no `result`, or a `result` that is not of the type it `returns`.
 *
 * Each argument is substituted where the call is, as any other part of the
 * value is, and one that is not of its parameter's type is as though not
 * given, its default standing for it. In the body a `var()` finds a local
 * first, then a parameter, then what the caller would have found — the
 * element's custom properties, or the scope of the function whose body
 * makes the call — so a function sees what it is called from, and that is
 * what an `inherit()` and an `inherit` there find. A parameter's type is a
 * registration of its name in the body: its values, a local's of the name
 * and a `style()` compare as it computes, and `initial` is the parameter. A
 * local or a default can name another; one that comes round to itself has no
 * value, whatever its fallback says, as a custom property in a cycle has
 * none.
 */
function callFunction(
  name: string,
  inner: string,
  get: (name: string) => string | undefined,
  env: IfEnvironment | null,
  calls: readonly string[],
): string | null {
  if (callCycles) return callFunctionIn(name, inner, get, env, calls);
  callCycles = new Set();
  try {
    return callFunctionIn(name, inner, get, env, calls);
  } finally {
    callCycles = null;
  }
}

function callFunctionIn(
  name: string,
  inner: string,
  get: (name: string) => string | undefined,
  env: IfEnvironment | null,
  calls: readonly string[],
): string | null {
  const found = env?.fn?.(name, env.tree ?? null);
  if (!found) return null;
  const { fn, tree } = found;
  let key = CALL_KEYS.get(fn);
  if (!key) CALL_KEYS.set(fn, (key = `${name}() ${++callKeys}`));
  const on = calls.indexOf(key);
  if (on >= 0) {
    for (let i = on; i < calls.length; i += 1) callCycles!.add(calls[i]);
    return null;
  }
  const args = splitArguments(inner);
  if (args.length > fn.params.length) return null;
  const within = [...calls, key];
  /** A value as a type computes it, null where it is none of it: its
   *  `random()`s keyed by the function and `of`, what of it the value is. */
  const typed = (
    v: string | null,
    syntax: string | null,
    of: string,
  ): string | null => {
    if (v === null || syntax === null) return v;
    if (env!.asker?.settle) {
      const randomsEarly = { n: 0 };
      v = env!.asker.settle(v, {
        ...env!,
        property: `${name}-${of}`,
        randomsEarly,
      });
      if (v === null) return null;
    }
    if (env!.matches && !env!.matches(v, syntax)) return null;
    return env!.asker?.compute?.(v, syntax) ?? v;
  };
  const read = (value: FrameValue | undefined): string | undefined => {
    if (!value) return undefined;
    if (value.tainted) taints += 1;
    if (value.moved) moves += 1;
    return value.v ?? undefined;
  };
  const params = new Map(fn.params.map((p) => [p.name, p]));
  // the arguments as the caller sees them, one that is no value or not of
  // its type null
  const given = new Map<string, FrameValue>();
  for (let k = 0; k < fn.params.length; k += 1) {
    const param = fn.params[k];
    if (k >= args.length) {
      if (param.fallback === null) return null;
      continue;
    }
    const arg = measured(() =>
      typed(
        hasVar(args[k]) ? substitute(args[k], get, env, calls) : args[k],
        param.syntax,
        param.name,
      ),
    );
    given.set(param.name, arg);
  }
  // the body is of the tree its rule is in, and what is around it is what
  // the call is in
  const body: IfEnvironment = {
    ...env!,
    tree,
    inherited: (n) => (n.startsWith('--') ? get(n) : env!.inherited?.(n)),
  };
  if (env!.asker) {
    body.asker = {
      ...env!.asker,
      inherited: get,
      registered: (n) => {
        const param = params.get(n);
        if (!param) return env!.asker!.registered?.(n) ?? null;
        const initial = paramOf(n) ?? null;
        return param.syntax === null
          ? { initial }
          : { initial, syntax: param.syntax };
      },
    };
  }
  // the body as its conditions hold: the last `result` and the last of
  // each local stand
  const locals = new Map<string, string>();
  let result: string | null = null;
  const take = (items: readonly FunctionItem[]): void => {
    for (const item of items) {
      if (item.kind === 'media') {
        if (env!.media(item.condition)) take(item.body);
      } else if (item.kind === 'container') {
        if (env!.container?.(item.queries)) take(item.body);
      } else if (item.name === 'result') {
        result = item.value;
      } else {
        locals.set(item.name, item.value);
      }
    }
  };
  take(fn.body);
  const done = new Map<string, FrameValue>();
  const stack: string[] = [];
  const cyclic = new Set<string>();
  const own = (
    id: string,
    n: string,
    raw: string,
    lookup: (name: string) => string | undefined,
    initial: () => string | undefined,
  ): FrameValue | undefined => {
    const known = done.get(id);
    if (known) return known;
    const at = stack.indexOf(id);
    if (at >= 0) {
      for (let j = at; j < stack.length; j += 1) cyclic.add(stack[j]);
      return undefined;
    }
    stack.push(id);
    const value = measured(() => {
      let v = hasVar(raw) ? substitute(raw, lookup, body, within) : raw;
      const keyword = v && WIDE_KEYWORD.exec(v)?.[1].toLowerCase();
      if (keyword) v = (keyword === 'initial' ? initial() : get(n)) ?? null;
      return typed(v, params.get(n)?.syntax ?? null, n);
    });
    stack.pop();
    if (cyclic.has(id)) value.v = null;
    done.set(id, value);
    return value;
  };
  // the parameters, which a default reads beside the others, and under
  // them what the caller sees
  const defaultOf = (n: string): FrameValue | undefined =>
    own(`param ${n}`, n, params.get(n)!.fallback!, paramOf, () => undefined);
  const paramOf = (n: string): string | undefined => {
    if (!params.has(n)) return get(n);
    const arg = read(given.get(n));
    // the default stands for one that is no value, marked as it was
    return arg === undefined && params.get(n)!.fallback !== null
      ? read(defaultOf(n))
      : arg;
  };
  // and the body's locals over them, an `initial` one the parameter's
  const localOf = (n: string): FrameValue | undefined =>
    own(`local ${n}`, n, locals.get(n)!, scope, () =>
      params.has(n) ? paramOf(n) : undefined,
    );
  const scope = (n: string): string | undefined =>
    locals.has(n) ? read(localOf(n)) : paramOf(n);
  // what nothing reads may still call the function, which is a cycle
  for (const param of fn.params) {
    if (param.fallback !== null && hasVar(param.fallback)) {
      defaultOf(param.name);
    }
  }
  for (const [n, raw] of locals) if (hasVar(raw)) localOf(n);
  const written: string | null = result;
  if (written === null) return null;
  const out = hasVar(written)
    ? substitute(written, scope, body, within)
    : written;
  if (callCycles!.has(key)) return null;
  // a keyword one of no type comes to is the property's it is called for
  return typed(out, fn.returns, 'result');
}

/** A call's arguments: its value cut at each comma outside brackets, an
 *  argument wrapped whole in `{}` unwrapped, which is how one holds a
 *  comma of its own. A call of nothing has none. */
function splitArguments(inner: string): string[] {
  if (!inner.trim()) return [];
  return topLevelSplit(inner, ',').map((arg) => {
    const t = arg.trim();
    return wrappedInBraces(t) ? t.slice(1, -1).trim() : t;
  });
}

/** Whether a call's arguments are ones a custom function's may be (CSS
 *  Mixins 1, 2.3): none, or each a value of its own, a `{}` block only as
 *  the whole of one, and none that starts as a declaration does, which is
 *  kept for named arguments. */
function validCallArguments(inner: string): boolean {
  if (!validArguments(inner)) return false;
  if (!inner.trim()) return true;
  return topLevelSplit(inner, ',').every((arg) => {
    const own = bracedArgument(arg);
    return (
      !!own &&
      topLevel(own, '!') < 0 &&
      (arg.trim()[0] === '{' || !/^--(?:[^\s:\\]|\\.)*\s*:/.test(own)) &&
      // an unquoted URL an escaped line feed makes none
      !/(?<![\w-])url\(\s*[^\s"'()]*\\\n/i.test(own)
    );
  });
}

/** Whether `text` is one `{}` block, its brace closing at its end. */
function wrappedInBraces(text: string): boolean {
  if (text[0] !== '{' || !text.endsWith('}')) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(text, i);
      if (end < 0) return false;
      i = end;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0 && i < text.length - 1) return false;
    }
  }
  return depth === 0;
}

/** Whether a call's arguments are ones as it is parsed: values, with no
 *  `;` or `!` outside their brackets, and the `var()`s in them ones. */
function validArguments(inner: string): boolean {
  if (topLevel(inner, ';') >= 0 || topLevel(inner, '!') >= 0) return false;
  return !hasVar(inner) || validVars(inner);
}

/**
 * The value an `if()` stands for: the first branch whose condition holds,
 * its own `var()`s and `if()`s replaced — or nothing where none holds, so
 * that a declaration of nothing else is invalid at computed-value time —
 * or null where it is no `if()`, or the branch it takes has a `var()` with
 * nothing to stand for it. Branches are `condition: value`, separated by
 * `;`, and `else` holds always.
 */
function chooseBranch(
  inner: string,
  get: (name: string) => string | undefined,
  env: IfEnvironment | null,
  calls: readonly string[],
): string | null {
  const fill = (text: string): string | null =>
    hasVar(text) ? substitute(text, get, env, calls) : text;
  const { settle, ...asker } = env?.asker ?? {};
  const style: StyleAsker = {
    ...asker,
    strict: true,
    value: (text) => {
      const out = fill(text);
      return out !== null && settle ? settle(out, env!) : out;
    },
  };
  for (const branch of topLevelSplit(inner, ';')) {
    if (!branch.trim()) continue;
    const colon = topLevel(branch, ':');
    if (colon < 0) return null;
    let test = branch.slice(0, colon).trim();
    // the whole of a condition may be a `var()`, `else` among what it is
    if (/^var\(/i.test(test)) test = fill(test)?.trim() ?? '';
    const holds = /^else$/i.test(test)
      ? true
      : evaluateCondition(test, (name, query) => {
          if (name === 'style') return styleQuery(query, get, style);
          if (name === 'media') {
            if (!env) return undefined;
            const condition =
              query.startsWith('(') || /^not\s/i.test(query)
                ? query
                : `(${query})`;
            return env.media(condition);
          }
          if (name === 'supports') {
            if (!env) return undefined;
            // `supports(display: grid)` is a declaration in no brackets
            const condition = /^[a-z-]+\s*:/i.test(query)
              ? `(${query})`
              : query;
            return env.supports(condition);
          }
          return undefined;
        });
    // what is no condition holds nowhere, and the next is asked
    if (holds) return fill(branch.slice(colon + 1));
  }
  return '';
}

/** Whether an `if()`'s branches are ones as it is parsed: each something,
 *  a `:` and a value, with no `!` of its own, and the `var()`s in them ones.
 *  What is a condition, and which holds, is known once it is substituted. */
function validIf(inner: string): boolean {
  for (const branch of topLevelSplit(inner, ';')) {
    if (!branch.trim()) continue;
    const colon = topLevel(branch, ':');
    if (colon < 0 || !branch.slice(0, colon).trim()) return false;
    if (topLevel(branch, '!') >= 0) return false;
  }
  return !hasVar(inner) || validVars(inner);
}

/**
 * Whether a `random-item()`'s arguments are ones as it is parsed (CSS
 * Values 5, 8.3): a first argument, and one item at least after it, each a
 * value that may be empty, with no `;` or `!` outside its brackets and no
 * bracket closed that it did not open. An item with a comma of its own is
 * wrapped whole in `{}`, and one is that or holds no `{}` (CSS Values 5,
 * 2.6). What the first argument keys the call by is known once it is
 * substituted, so it is not read here.
 */
function validItems(inner: string): boolean {
  const args = topLevelSplit(inner, ',');
  if (args.length < 2 || !args[0].trim()) return false;
  for (const arg of args) {
    if (unbalanced(arg) || closeBrackets(arg) !== arg) return false;
    if (topLevel(arg, ';') >= 0 || topLevel(arg, '!') >= 0) return false;
    const t = arg.trim();
    if (braceAtTop(t) && !wrappedInBraces(t)) return false;
    if (hasVar(arg) && !validVars(arg)) return false;
  }
  return true;
}

/** Whether a `{` opens outside any bracket or string in `text`. */
function braceAtTop(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(text, i);
      if (end < 0) return false;
      i = end;
    } else if (c === '{' && depth === 0) {
      return true;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
    }
  }
  return false;
}

/**
 * The item a `random-item()` picks (CSS Values 5, 8.3): its first argument
 * substituted and read as a key, whose random base value of `n` items is
 * the `floor(n × base)`th, its `{}` taken off and its own substitutions
 * made — those of the items it does not pick are never made, so one that
 * has nothing to stand for it does not make the value none. Nothing where
 * the item is empty, and null where the first argument is no key.
 */
function chooseItem(
  inner: string,
  get: (name: string) => string | undefined,
  env: IfEnvironment,
  calls: readonly string[],
): string | null {
  const args = topLevelSplit(inner, ',');
  if (args.length < 2) return null;
  const counter = (env.randomItems ??= { n: 0 });
  counter.n += 1;
  const index = counter.n;
  // which a `{}` block may hold
  const first = bracedArgument(args[0]);
  const key =
    first !== null && hasVar(first)
      ? substitute(first, get, env, calls)
      : first;
  if (key === null) return null;
  const base = env.randomItem!(key.trim(), env.property ?? '', index);
  if (base === null) return null;
  const items = args.slice(1);
  let item =
    items[Math.min(items.length - 1, Math.floor(base * items.length))].trim();
  if (wrappedInBraces(item)) item = item.slice(1, -1).trim();
  return hasVar(item) ? substitute(item, get, env, calls) : item;
}

/** `value` cut at each `sep` outside brackets and strings. */
function topLevelSplit(value: string, sep: string): string[] {
  const out: string[] = [];
  let rest = value;
  for (;;) {
    const at = topLevel(rest, sep);
    if (at < 0) break;
    out.push(rest.slice(0, at));
    rest = rest.slice(at + 1);
  }
  out.push(rest);
  return out;
}

/** A substitution function in a value: where it starts, where its
 *  bracket opens, and which it is — `fn` a custom function's call. */
interface Found {
  at: number;
  open: number;
  kind: 'var' | 'env' | 'if' | 'inherit' | 'fn' | 'attr' | 'item';
}

/** The next `var(`, `if(`, `inherit(` or `--name(` from `from` that is a
 *  function of its own, and in no string; null where there is none. */
function findVar(value: string, from: number): Found | null {
  const n = value.length;
  for (let i = from; i < n; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (end < 0) return null;
      i = end;
      continue;
    }
    if (i > 0 && isNameChar(value[i - 1])) continue;
    if (c === 'v' || c === 'V') {
      if (value.slice(i, i + 4).toLowerCase() === 'var(') {
        return { at: i, open: i + 4, kind: 'var' };
      }
    } else if (c === 'i' || c === 'I') {
      if (value.slice(i, i + 3).toLowerCase() === 'if(') {
        return { at: i, open: i + 3, kind: 'if' };
      }
      if (value.slice(i, i + 8).toLowerCase() === 'inherit(') {
        return { at: i, open: i + 8, kind: 'inherit' };
      }
    } else if (c === 'a' || c === 'A') {
      if (value.slice(i, i + 5).toLowerCase() === 'attr(') {
        return { at: i, open: i + 5, kind: 'attr' };
      }
    } else if (c === 'e' || c === 'E') {
      if (value.slice(i, i + 4).toLowerCase() === 'env(') {
        return { at: i, open: i + 4, kind: 'env' };
      }
    } else if (c === 'r' || c === 'R') {
      if (value.slice(i, i + 12).toLowerCase() === 'random-item(') {
        return { at: i, open: i + 12, kind: 'item' };
      }
    } else if (c === '-' && value[i + 1] === '-') {
      let end = i + 2;
      while (end < n && isNameChar(value[end])) end += 1;
      if (end > i + 2 && value[end] === '(') {
        return { at: i, open: end + 1, kind: 'fn' };
      }
      i = end - 1;
    }
  }
  return null;
}

/** Whether `c` may be in a name: a letter, a digit, `_`, `-`, or anything
 *  past ASCII. */
function isNameChar(c: string): boolean {
  return /[\w-]/.test(c) || c.charCodeAt(0) > 0x7f;
}

/** The `)` that closes a bracket opened just before `from`, strings and
 *  brackets inside it passed over; -1 where none does. */
export function closingParen(value: string, from: number): number {
  let depth = 0;
  for (let i = from; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (end < 0) return -1;
      i = end;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return c === ')' ? i : -1;
      depth -= 1;
    }
  }
  // the end of a style sheet closes what it leaves open (CSS Syntax 3 5.4)
  return value.length;
}

/** Where a string opened at `at` closes: its quote, or the end, which
 *  closes it too — or -1 where a newline cuts it off, a bad string. */
function stringEnd(value: string, at: number): number {
  const quote = value[at];
  for (let i = at + 1; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') i += 1;
    else if (c === quote) return i;
    else if (c === '\n' || c === '\r' || c === '\f') return -1;
  }
  return value.length;
}

/** `value` with the brackets it ends inside closed, as CSS's tokenizer
 *  closes them at the end of what it reads (CSS Syntax 3, 5.4.9): a value
 *  set on its own, written into a list of declarations, where the `;`
 *  after it would be read inside them. */
export function closeBrackets(value: string): string {
  const open: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (end < 0) return value;
      i = end;
    } else if (c === '(' || c === '[' || c === '{') {
      open.push(c === '(' ? ')' : c === '[' ? ']' : '}');
    } else if (c === ')' || c === ']' || c === '}') {
      if (open.pop() !== c) return value;
    }
  }
  return open.length ? value + open.reverse().join('') : value;
}

/**
 * Whether a value is a `<declaration-value>` (CSS Syntax 3, 4.1): no bad
 * string or bad URL, no bracket closed that nothing opened, and no `;` or
 * `!` outside brackets — what a registered property's initial value has
 * to be (CSS Properties and Values 1, 3.1; WPT's register-property-
 * syntax-parsing).
 */
export function isDeclarationValue(value: string): boolean {
  if (unbalanced(value)) return false;
  if (topLevel(value, ';') >= 0 || topLevel(value, '!') >= 0) return false;
  // an unquoted url() with a quote or a bracket in it is a bad URL
  return !/(?<![\w-])url\(\s*[^\s'")][^)]*?['"(]/i.test(value);
}

/** Whether a bracket closes that nothing opened, which no value holds. */
export function unbalanced(value: string): boolean {
  const open: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (end < 0) return true;
      i = end;
    } else if (c === '(' || c === '[' || c === '{') {
      open.push(c === '(' ? ')' : c === '[' ? ']' : '}');
    } else if (c === ')' || c === ']' || c === '}') {
      if (open.pop() !== c) return true;
    }
  }
  return false;
}

/** The first `ch` outside brackets and strings, or -1. */
function topLevel(value: string, ch: string): number {
  let depth = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (end < 0) return -1;
      i = end;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
    } else if (c === ch && depth === 0) {
      // `<!--` is a token of its own, and no `!`
      if (ch === '!' && value[i - 1] === '<' && value.startsWith('--', i + 1)) {
        continue;
      }
      return i;
    }
  }
  return -1;
}

/**
 * An argument with a `{}` block in it, as CSS Values 5 reads one
 * ("component function commas"): a block that is the whole argument stands
 * for what it holds, which may have commas in it, and one beside anything
 * else makes the function invalid. Null for that, and the argument trimmed
 * where it has no block at its top level.
 */
export function bracedArgument(text: string): string | null {
  const t = text.trim();
  let depth = 0;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = stringEnd(t, i);
      if (end < 0) return t;
      i = end;
    } else if (c === '{' && depth === 0) {
      if (i !== 0) return null;
      let inner = 0;
      for (let j = 0; j < t.length; j += 1) {
        const d = t[j];
        if (d === '\\') j += 1;
        else if (d === '"' || d === "'") {
          const end = stringEnd(t, j);
          if (end < 0) return null;
          j = end;
        } else if (d === '(' || d === '[' || d === '{') inner += 1;
        else if (d === ')' || d === ']' || d === '}') {
          inner -= 1;
          if (inner === 0)
            return j === t.length - 1 ? t.slice(1, j).trim() : null;
        }
      }
      return null;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
    }
  }
  return t;
}

/** The first comma not inside a bracket or a string, or -1. */
export function topLevelComma(value: string): number {
  let depth = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = value.indexOf(c, i + 1);
      if (end < 0) return -1;
      i = end;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
    } else if (c === ',' && depth === 0) {
      return i;
    }
  }
  return -1;
}
