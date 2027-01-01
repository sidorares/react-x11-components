// What a style sheet's animations make of the shapes in a drawing.
//
// What is inside an inline `<svg>` has no boxes and no computed style
// (`shapes.ts`), and so no animation on the document's timeline: the frame
// loop restyles boxes. But a drawing's elements are animated by CSS as a
// paragraph is (SVG 2, 6.1; CSS Animations 1 applies to any element), and an
// explainer's diagram builds itself up a group at a time — `.fx { opacity: 0
// }` and `.play .fx { animation: rise .5s forwards }`, whose last frame is
// the only place its `opacity: 1` is written. Not run, every such group
// stayed at the opacity it starts from, and the diagram was empty.
//
// So the drawing's cascade (`Cascade.shapeStyles`) reads each element's
// animation lists and `transform` with its shape properties, and this
// samples them, on the document's timeline as a box's are — so a page finds
// each by `getAnimations()`, pauses it and seeks it, and hears its events —
// and with them what a page's scripts made for the element
// (`Element.animate()`). What an animation sets of a shape's properties is
// written over what the rules gave, and its transform is a matrix in the
// element's `transform`, where `SvgView` reads one. Each drawing an
// animation is under way in is noted with when it next changes, and the
// element asks it again then (`HtmlViewNode._shapeFrame`): no frame of the
// document's reaches it, which restyles boxes.
import type { Element } from 'domhandler';
import {
  NO_ANIMATIONS,
  animationLonghand,
  ANIMATION_LONGHANDS,
  NO_TRANSITIONS,
  TRANSITION_LONGHANDS,
  ease,
  parseAnimation,
  parseTransition,
  progressAt,
  spanAt,
  timingAt,
  tracksOf,
  transitionLonghand,
} from './animation.js';
import type { Animations, Easing, Transitions } from './animation.js';
import { blend } from './color.js';
import { interpolateField, interpolateTransforms } from './interpolate.js';
import type { Declaration, KeyframesRule } from './parse.js';
import { sampleScripts } from './scripted.js';
import type { ScriptAnimation } from './scripted.js';
import { animateSvgValue } from './svg-properties.js';
import type { AnimationTimeline, Sample } from './timeline.js';
import {
  attributeGeometry,
  isShapeProp,
  shapeInherits,
  shapeInitial,
  shapeValue,
} from './shapes.js';
import type { ShapeContext, ShapeStyle } from './shapes.js';
import { IDENTITY, multiply, parseTransform } from './transform.js';
import type { Matrix, TransformFunction } from './transform.js';
import { specifiedValue, transformOriginSpecified } from './specified.js';
import type { ShapeStylesOf } from '../scripts/svg-geometry.js';
import { parseLength, splitValue } from './values.js';
import { elementById, offsetMatrix, svgShapeSubpaths } from './motion.js';
import type { Motion } from './motion.js';
import { clipPathOf, motionFrom, timelinesOf } from './style.js';
import type { ClipPath, TimelineRef } from './style.js';
import { parseAnimationRanges, parseEdges } from './triggers.js';
import type { RangeEdge } from './triggers.js';
import { clipPathText } from '../computed.js';
import type { Len, UnitContext } from './values.js';

/** A rectangle in an element's user units. */
export interface ShapeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The motion path's properties, which a drawing's element takes as any
 *  element does (CSS Motion Path 1, 1). */
const OFFSETS = [
  'offset-path',
  'offset-distance',
  'offset-rotate',
  'offset-anchor',
  'offset-position',
];

/** The properties of a drawing's elements read here and not by `SvgView`:
 *  what animates them, and what moves them. */
const MOTION = new Set([
  'animation',
  // and the scroll one runs on (Scroll-driven Animations 1)
  'animation-timeline',
  'animation-range',
  'animation-range-start',
  'animation-range-end',
  ...Object.keys(ANIMATION_LONGHANDS),
  'transition',
  ...Object.keys(TRANSITION_LONGHANDS),
  'transform',
  'transform-origin',
  'transform-box',
  // the individual transforms, which go before `transform` (CSS
  // Transforms 2, 6)
  'translate',
  'rotate',
  'scale',
  // and its motion path, the offset transform before them all (CSS Motion
  // Path 1, 4)
  ...OFFSETS,
]);

/** Whether a declaration says how a drawing's element animates or moves. */
export function isShapeMotion(prop: string): boolean {
  return MOTION.has(prop);
}

/** What an element's rules say of how it animates and moves, as they
 *  cascade: its animation lists, and its transform, origin and box as
 *  written. */
export interface ShapeMotion {
  animations: Animations;
  /** `animation-timeline`, and the ends of `animation-range`, where a rule
   *  set them. */
  timelines?: readonly TimelineRef[] | null;
  rangeStarts?: readonly RangeEdge[] | null;
  rangeEnds?: readonly RangeEdge[] | null;
  /** `transition`, where a rule set any of it. */
  transitions?: Transitions;
  transform: string | null;
  origin: string | null;
  box: string | null;
  /** `translate`, `rotate` and `scale` as written, where a rule set them. */
  translate?: string | null;
  rotate?: string | null;
  scale?: string | null;
  /** The motion path's properties as written, where a rule set any. */
  offset?: Readonly<Record<string, string>>;
}

/** One declaration of how an element moves, over what came before it in
 *  cascade order. Null where none had been made and this makes none. */
export function addMotion(
  motion: ShapeMotion | null,
  prop: string,
  value: string,
  units: UnitContext,
): ShapeMotion | null {
  const was: ShapeMotion = motion ?? {
    animations: NO_ANIMATIONS,
    transform: null,
    origin: null,
    box: null,
  };
  const v = value.trim();
  if (prop === 'animation') {
    const parsed = parseAnimation(v);
    // the shorthand sets the timeline and its range back
    return parsed
      ? {
          ...was,
          animations: parsed,
          timelines: null,
          rangeStarts: null,
          rangeEnds: null,
        }
      : motion;
  }
  if (prop === 'animation-timeline') {
    const timelines = timelinesOf(v, units);
    return timelines ? { ...was, timelines } : motion;
  }
  if (prop === 'animation-range') {
    const ranges = parseAnimationRanges(v, units);
    return ranges
      ? {
          ...was,
          rangeStarts: ranges.map((r) => r[0]),
          rangeEnds: ranges.map((r) => r[1]),
        }
      : motion;
  }
  if (prop === 'animation-range-start' || prop === 'animation-range-end') {
    const end = prop === 'animation-range-end';
    const edges = parseEdges(v, end, units);
    if (!edges) return motion;
    return end ? { ...was, rangeEnds: edges } : { ...was, rangeStarts: edges };
  }
  const key = ANIMATION_LONGHANDS[prop];
  if (key) {
    const set = animationLonghand(was.animations, key, v);
    return set ? { ...was, animations: set } : motion;
  }
  if (prop === 'transition') {
    const parsed = parseTransition(v);
    return parsed ? { ...was, transitions: parsed } : motion;
  }
  const part = TRANSITION_LONGHANDS[prop];
  if (part) {
    const set = transitionLonghand(was.transitions ?? NO_TRANSITIONS, part, v);
    return set ? { ...was, transitions: set } : motion;
  }
  if (prop === 'transform') {
    if (/^(?:initial|unset|revert)$/i.test(v)) {
      return { ...was, transform: 'none' };
    }
    // one that is no value of the property is as though it were not there:
    // kept, it left the attribute under it to `SvgView`, which reads the
    // numbers out of a list that is none of SVG's (WPT's
    // css-transforms/external-styles/svg-external-styles-014)
    if (specifiedValue('transform', v) === null) return motion;
    return { ...was, transform: v };
  }
  if (prop === 'transform-origin') return { ...was, origin: v };
  if (prop === 'transform-box') return { ...was, box: v.toLowerCase() };
  if (prop === 'translate' || prop === 'rotate' || prop === 'scale') {
    return { ...was, [prop]: v };
  }
  if (OFFSETS.includes(prop)) {
    return { ...was, offset: { ...was.offset, [prop]: v } };
  }
  return motion;
}

/** A property of an element in transition (CSS Transitions 1, 3): a shape's
 *  property by its text, a transform by its functions. */
interface ShapeTransit {
  from: unknown;
  to: unknown;
  /** When it starts, its delay over, and how long it runs. */
  start: number;
  duration: number;
  easing: Easing;
  /** Where one that turns back came from, and how much of a whole
   *  transition it is (3.1, the reversing-adjusted start value and the
   *  reversing shortening factor). */
  back: unknown;
  part: number;
}

/** What an element's transitions go by: what each property they are of came
 *  to as it was last asked, and the ones under way. */
interface ShapeChange {
  values: Map<string, unknown>;
  running: Map<string, ShapeTransit>;
}

/** Whether two values a transition compares are one. */
const sameEnd = (a: unknown, b: unknown): boolean =>
  a === b ||
  (typeof a === 'object' &&
    typeof b === 'object' &&
    JSON.stringify(a) === JSON.stringify(b));

/** What moves an element, which a transition runs as its functions. */
const MOVES = new Set(['transform', 'translate', 'rotate', 'scale']);

/** Whether an element's rules put it on a motion path. */
function onPath(motion: ShapeMotion): boolean {
  const path = motion.offset?.['offset-path']?.trim().toLowerCase();
  return !!path && path !== 'none';
}

/** What one element's motion comes to now: the properties its animations
 *  set, and its transform as an SVG matrix, `none` where it has none; null
 *  where it changes nothing. */
export type MotionResult = Record<string, string> | null;

/**
 * The clock of the drawings' elements, kept by the element that draws them
 * across builds and cascades, as the document's timeline is, on which their
 * CSS animations run: which drawings have an animation under way, with when
 * each next changes, and which of their elements run one.
 */
export class ShapeAnimations {
  /** The time now, in milliseconds. */
  now: () => number;
  /** Whether animations run, or are drawn at their start
   *  (`animate={false}`), as the document's are. */
  running: () => boolean = () => true;
  /** Where an element takes up its user space (`getBBox`), for a
   *  `transform-box: fill-box`; null where it cannot be measured. */
  bbox: ((el: Element) => ShapeBox | null) | null = null;
  /** The size in user units an outermost `<svg>` was laid out at, which its
   *  style may give it over its attributes; null where it has no box. */
  laidOut:
    ((root: Element) => { width: number; height: number } | null) | null = null;
  /** And its stroke bounding box, where it is a container: what is in it
   *  grown by the strokes it has (`strokeBoxOf`), which the rules may give
   *  it (`styles`). */
  strokeBox: ((el: Element, styles?: ShapeStylesOf) => ShapeBox | null) | null =
    null;
  /** The drawing whose shapes' styles are being worked out, and what is
   *  styled of it so far (`Cascade.shapeStyles`), which a box asked for on
   *  the way is of. */
  styling: {
    root: Element;
    of: ReadonlyMap<Element, ShapeStyle> | null;
  } | null = null;
  /** Told when a drawing is noted with a time it next changes at. */
  onDue: (() => void) | null = null;
  /** The document's timeline, which an element's CSS animations run on;
   *  null where there is none, and each is drawn at its start. */
  timeline: (() => AnimationTimeline | null) | null = null;
  /** The animations a page's scripts made for an element. */
  scripted: ((el: Element) => readonly ScriptAnimation[] | null) | null = null;
  private _due = new Map<Element, number>();
  /** The elements of each drawing with a CSS animation as it was last
   *  asked, and all of them. */
  private _animated = new WeakMap<Element, Set<Element>>();
  private _runs = new WeakSet<Element>();
  /** The drawings `_animated` has an element for. */
  private _roots = new Set<Element>();
  private _instances = new WeakMap<Element, WeakMap<Element, Element>>();
  private _copies = new WeakSet<object>();
  private _changes = new WeakMap<Element, ShapeChange>();

  constructor(now: () => number) {
    this.now = now;
  }

  /** The drawings due to change by `at`, taken off the list: the element
   *  asks them again, which notes them again where one still runs. */
  takeDue(at: number): Set<Element> {
    const out = new Set<Element>();
    for (const [root, next] of this._due) {
      if (next <= at) {
        out.add(root);
        this._due.delete(root);
      }
    }
    return out;
  }

  /** When the next of them is due, Infinity where none is. */
  nextDue(): number {
    let next = Infinity;
    for (const at of this._due.values()) if (at < next) next = at;
    return next;
  }

  /** Whether what the last drawing asked came to was read of the viewport
   *  its box makes, whose size a layout changes with no change to the
   *  drawing (`BoxTree.shapeStyler`). */
  readsViewport = false;

  /** A drawing is asked again: what it noted is of the ask before. What
   *  `end` is handed once it was. */
  begin(root: Element): ReadonlySet<Element> | null {
    this._due.delete(root);
    this.readsViewport = false;
    const was = this._animated.get(root) ?? null;
    this._animated.delete(root);
    this._roots.delete(root);
    return was;
  }

  /** A drawing was asked: an element whose rules name no animation any more
   *  has cancelled the ones it ran. */
  end(root: Element, was: ReadonlySet<Element> | null): void {
    if (!was) return;
    const now = this._animated.get(root);
    for (const el of was) {
      if (now?.has(el)) continue;
      this._runs.delete(el);
      this.timeline?.()?.drop(el, '');
    }
  }

  /** A drawing taken out of the document runs nothing any more. */
  forget(root: Element): void {
    this._due.delete(root);
    this.end(root, this.begin(root));
  }

  /** The drawings with an element that runs a CSS animation, each with
   *  those elements in document order. */
  *drawings(): Iterable<[Element, ReadonlySet<Element>]> {
    for (const root of this._roots) {
      const all = this._animated.get(root);
      if (all) yield [root, all];
    }
  }

  /** The drawings one of whose animations a page did something to since
   *  they were asked — paused it, sought it — are due at once. */
  oweChanged(): void {
    const timeline = this._roots.size ? this.timeline?.() : null;
    if (!timeline) return;
    for (const [root, all] of this.drawings()) {
      for (const el of all) {
        if (timeline.dueAt(el) !== 0) continue;
        this._note(root, this.now());
        break;
      }
    }
  }

  /** Whether an element is one whose CSS animations are run here, and by no
   *  frame of the document's. */
  runs(el: Element): boolean {
    return this._runs.has(el);
  }

  /** What stands for `el` in the copy `use` makes of it: a copy's
   *  animations are its own (SVG 2, 5.5), and no page finds them. */
  private _instance(use: Element, el: Element): Element {
    let all = this._instances.get(use);
    if (!all) this._instances.set(use, (all = new WeakMap()));
    let found = all.get(el);
    if (!found) {
      all.set(el, (found = Object.create(null) as Element));
      this._copies.add(found);
    }
    return found;
  }

  /** Whether what runs an animation stands for an element in a `<use>`'s
   *  copy, which is no element of the page's. */
  isCopy(el: object): boolean {
    return this._copies.has(el);
  }

  /** What an element's animations come to now, in their composite order —
   *  its style sheets' and then its page's scripts' (Web Animations 1,
   *  5.4.2) — and when the next of them changes. */
  private _samples(
    el: Element,
    /** What its CSS animations are run by: itself, or one of its copies. */
    run: Element,
    root: Element,
    motion: ShapeMotion,
    keyframesOf: (name: string) => KeyframesRule | null,
  ): { samples: Sample[]; next: number } {
    const { animations } = motion;
    const samples: Sample[] = [];
    let next = Infinity;
    const running = this.running();
    const now = this.now();
    const timeline = running ? (this.timeline?.() ?? null) : null;
    if (timeline) {
      if (animations.names.some((n) => n !== null) || timeline.runsOf(run)) {
        const { framing } = timeline;
        // and left there: a style read after this at the time before would
        // take the run back, and tell its events again
        timeline.now = Math.max(timeline.now, now);
        // asked by a paint or by a frame of its own, the document laid out
        timeline.framing = true;
        samples.push(
          ...(timeline.sample(
            run,
            '',
            animations,
            keyframesOf,
            motion.timelines ?? [],
            motion.rangeStarts ?? [],
            motion.rangeEnds ?? [],
          ) ?? []),
        );
        timeline.framing = framing;
        // it starts as it is first asked for, which a paint does
        timeline.startPendingOf(run, now);
        next = timeline.dueAt(run);
        if (timeline.runsOf(run)) {
          let all = this._animated.get(root);
          if (!all) {
            this._animated.set(root, (all = new Set()));
            this._roots.add(root);
          }
          all.add(run);
          this._runs.add(run);
        }
      }
    } else {
      // at rest, or before the first frame: each as it starts
      animations.names.forEach((name, i) => {
        const rule = name === null ? null : keyframesOf(name);
        if (!rule) return;
        const at = progressAt(timingAt(animations, i), 0);
        if (at.progress === null) return;
        samples.push({
          rule,
          progress: at.progress,
          easing: animations.easings[i % animations.easings.length],
          duration: 0,
          forwards: true,
          left: 0,
          ...(at.before && { before: true }),
        });
      });
    }
    const scripts = this.scripted?.(el);
    if (scripts) {
      const made = sampleScripts(scripts, running ? now : null);
      if (made.samples) samples.push(...made.samples);
      next = Math.min(next, made.timed, made.active ? now + 16 : Infinity);
    }
    return { samples, next };
  }

  /**
   * What an element's transitions make of its properties now, by name, over
   * `valueOf`, what each comes to with none: started where one came to
   * another value since the element was last asked, as the drawing was last
   * drawn. `baseOf` is what a property no rule gave it came to then.
   */
  private _transits(
    run: Element,
    root: Element,
    list: Transitions | undefined,
    own: Record<string, string> | null,
    valueOf: (prop: string) => unknown,
    baseOf: (prop: string) => unknown,
    between: (prop: string, a: unknown, b: unknown, q: number) => unknown,
  ): Map<string, unknown> | null {
    if (!list || !this.running()) {
      this._changes.delete(run);
      return null;
    }
    const now = this.now();
    const was = this._changes.get(run);
    const change = was ?? { values: new Map(), running: new Map() };
    if (!was) this._changes.set(run, change);
    const { values, running } = change;
    // each property by the last of the list that names it
    const of = new Map<string, number>();
    list.properties.forEach((name, i) => {
      if (name !== 'all') {
        if (MOVES.has(name) || isShapeProp(name)) of.set(name, i);
        return;
      }
      for (const prop of MOVES) of.set(prop, i);
      for (const prop in own) of.set(prop, i);
      for (const prop of values.keys()) of.set(prop, i);
    });
    const at = (prop: string, t: ShapeTransit): unknown =>
      now < t.start
        ? t.from
        : between(
            prop,
            t.from,
            t.to,
            ease(t.easing, Math.min(1, (now - t.start) / t.duration)),
          );
    for (const [prop, i] of of) {
      const to = valueOf(prop);
      const before = values.has(prop) ? values.get(prop) : baseOf(prop);
      values.set(prop, to);
      if (!was || sameEnd(before, to)) continue;
      const under = running.get(prop);
      const from = under ? at(prop, under) : before;
      running.delete(prop);
      const whole = list.durations[i % list.durations.length];
      const delay = list.delays[i % list.delays.length];
      if (!(whole + delay > 0) || sameEnd(from, to)) continue;
      // a pair that does not run goes over at once, which half way between
      // the two says: it is one of them
      const half = between(prop, from, to, 0.5);
      if (half === undefined || half === from || half === to) continue;
      let part = 1;
      let back = from;
      if (under && sameEnd(under.back, to)) {
        const q = ease(
          under.easing,
          Math.min(1, Math.max(0, (now - under.start) / under.duration)),
        );
        part = Math.min(1, Math.abs(q * under.part + (1 - under.part)));
        back = under.to;
      }
      running.set(prop, {
        from,
        to,
        start: now + (delay < 0 ? delay * part : delay),
        duration: whole * part,
        easing: list.easings[i % list.easings.length],
        back,
        part,
      });
    }
    if (!running.size) return null;
    const out = new Map<string, unknown>();
    let next = Infinity;
    for (const [prop, t] of running) {
      if (!of.has(prop) || now >= t.start + t.duration) {
        running.delete(prop);
        continue;
      }
      out.set(prop, at(prop, t));
      next = Math.min(next, now < t.start ? t.start : now + 16);
    }
    if (next < Infinity) this._note(root, next);
    return out;
  }

  /** A drawing changes again at `at`, or no sooner than it said. */
  private _note(root: Element, at: number): void {
    const was = this._due.get(root);
    if (was === undefined || at < was) this._due.set(root, at);
    if (was === undefined || at < was) this.onDue?.();
  }

  /**
   * What `el`'s animations and transform make of it now, over `own`, what
   * the rules give it: each property an animation sets, at the value it
   * comes to, and `transform` as a matrix in user units about its origin.
   * `root` is the drawing it is in, whose viewport a `view-box` is.
   */
  sample(
    el: Element,
    root: Element,
    motion: ShapeMotion,
    own: Record<string, string> | null,
    keyframesOf: (name: string) => KeyframesRule | null,
    ctx: ShapeContext,
    /** What the rules give the drawing's other elements, which a
     *  container's stroke box reads its children's strokes from. */
    styles?: ShapeStylesOf,
    /** A frame's value with its `var()`s substituted. */
    valueOf: (d: Declaration) => string | null = (d) => d.value,
    /** What it would inherit of a property. */
    above: (prop: string) => string | null = () => null,
    /** The `<use>` it is in a copy of, whose animations are its own. */
    use?: Element,
  ): MotionResult {
    const run = use ? this._instance(use, el) : el;
    const { samples, next } = this._samples(el, run, root, motion, keyframesOf);
    let out: Record<string, string> | null = null;
    // the transform at its keyframes, which are interpolated as lists
    let transform: TransformFunction[] | null | undefined = undefined;
    // and `translate`, `rotate` and `scale` where an animation sets them,
    // each as the list of functions it comes to, interpolated as one
    const individual: Partial<Record<Individual, TransformFunction[] | null>> =
      {};
    const underlying = (prop: string): string => {
      // what the animations under this one make of it, or its rules
      const mine = out?.[prop] ?? own?.[prop];
      return mine !== undefined && mine !== 'inherit' ? mine : ruleless(prop);
    };
    /** What a property is where no rule gives it. */
    const ruleless = (prop: string): string => {
      const attr = el.attribs[prop];
      const read =
        attr === undefined
          ? null
          : (attributeGeometry(prop, attr) ?? shapeValue(prop, attr, ctx));
      if (read && read !== 'inherit') return read;
      return (
        (shapeInherits(prop) ? above(prop) : null) ?? shapeInitial(prop) ?? ''
      );
    };
    const movesBy = (prop: string): TransformFunction[] | null =>
      this._transformOf(
        prop === 'transform'
          ? motion.transform
          : individualTransform(
              prop as Individual,
              motion[prop as Individual] ?? null,
            ),
        ctx,
      ) ?? null;
    const transits = this._transits(
      run,
      root,
      motion.transitions,
      own,
      (prop) => (MOVES.has(prop) ? movesBy(prop) : underlying(prop)),
      (prop) => (MOVES.has(prop) ? null : ruleless(prop)),
      (prop, a, b, q) =>
        MOVES.has(prop)
          ? interpolateTransforms(
              a as TransformFunction[] | null,
              b as TransformFunction[] | null,
              q,
            )
          : mix(prop, a as string, b as string, q, ctx),
    );
    // under what its animations set (CSS Cascade 5, 6.1 has them over, and a
    // property both are of is rare enough to leave there)
    for (const [prop, value] of transits ?? []) {
      if (prop === 'transform') transform = value as TransformFunction[] | null;
      else if (MOVES.has(prop)) {
        individual[prop as Individual] = value as TransformFunction[] | null;
      } else (out ??= {})[prop] = value as string;
    }
    for (const { rule, progress, easing, before } of samples) {
      for (const [prop, frames] of tracksOf(rule)) {
        const span = spanAt(frames, progress, easing, before);
        if (prop === 'translate' || prop === 'rotate' || prop === 'scale') {
          const listOf = (text: string | null | undefined) =>
            this._transformOf(individualTransform(prop, text ?? null), ctx);
          const own: TransformFunction[] | null | undefined =
            prop in individual ? individual[prop] : listOf(motion[prop]);
          const from = span.from ? listOf(valueOf(span.from.declaration)) : own;
          const to = span.to ? listOf(valueOf(span.to.declaration)) : own;
          if (from === undefined || to === undefined) continue;
          const mixed = interpolateTransforms(from, to, span.q);
          individual[prop] =
            mixed === undefined ? (span.q < 0.5 ? from : to) : mixed;
          continue;
        }
        if (prop === 'transform') {
          const own: TransformFunction[] | null | undefined =
            transform !== undefined
              ? transform
              : this._transformOf(motion.transform, ctx);
          const from: TransformFunction[] | null | undefined = span.from
            ? this._transformOf(valueOf(span.from.declaration), ctx)
            : own;
          const to: TransformFunction[] | null | undefined = span.to
            ? this._transformOf(valueOf(span.to.declaration), ctx)
            : own;
          if (from === undefined || to === undefined) continue;
          const mixed = interpolateTransforms(from, to, span.q);
          transform = mixed === undefined ? (span.q < 0.5 ? from : to) : mixed;
          continue;
        }
        if (!isShapeProp(prop) || prop === 'font') continue;
        const read = (d: Declaration): string | null => {
          const value = valueOf(d);
          return value === null ? null : shapeValue(prop, value, ctx);
        };
        const a = span.from ? read(span.from.declaration) : underlying(prop);
        const b = span.to ? read(span.to.declaration) : underlying(prop);
        if (a === null || b === null) continue;
        (out ??= {})[prop] = mix(prop, a === 'inherit' ? b : a, b, span.q, ctx);
      }
    }
    if (next < Infinity) this._note(root, next);
    // an individual transform an animation sets goes before the others and
    // the transform list, as the ones the rules give do (CSS Transforms 2,
    // 6)
    if (Object.keys(individual).length) {
      const list: TransformFunction[] = [];
      for (const prop of INDIVIDUAL) {
        const own =
          prop in individual
            ? individual[prop]
            : this._transformOf(
                individualTransform(prop, motion[prop] ?? null),
                ctx,
              );
        if (own) list.push(...own);
      }
      const rest =
        transform !== undefined
          ? transform
          : this._transformOf(motion.transform, ctx);
      if (rest) list.push(...rest);
      transform = list.length ? list : null;
    }
    // a transform the rules give it, where no animation set one
    const fixed = staticTransform(motion);
    if (transform === undefined && fixed !== null) {
      transform = this._transformOf(fixed, ctx);
      if (transform === undefined) return out;
    }
    // a motion path moves it where no transform does too
    if (onPath(motion) && !transform) transform = [];
    if (transform !== undefined) {
      (out ??= {}).transform =
        transform === null
          ? 'none'
          : matrixText(
              this._placed(el, root, transform, motion, ctx, own, styles),
            );
    }
    return out;
  }

  private _transformOf(
    value: string | null,
    ctx: ShapeContext,
  ): TransformFunction[] | null | undefined {
    if (value === null) return null;
    return parseTransform(value, ctx.units);
  }

  /** A transform list as the matrix it comes to in user units, about the
   *  element's origin in its reference box (CSS Transforms 1, 6, 8). */
  private _placed(
    el: Element,
    root: Element,
    list: readonly TransformFunction[],
    motion: ShapeMotion,
    ctx: ShapeContext,
    own: Record<string, string> | null,
    styles?: ShapeStylesOf,
  ): Matrix {
    // a stroke that does not scale has no box in the element's own user
    // space, so a transform about it is about the fill's
    // (csswg-drafts#9640, WPT's transform-box/svgbox-stroke-box-003 and -004)
    const which =
      (motion.box === 'stroke-box' || motion.box === 'border-box') &&
      (own?.['vector-effect'] ?? el.attribs['vector-effect'] ?? '')
        .trim()
        .toLowerCase() === 'non-scaling-stroke'
        ? 'fill-box'
        : motion.box;
    const box = this.referenceBox(el, root, which, own, styles);
    // lengths were read in device pixels, which a drawing's user units are
    // not: what scales them is the scale it is drawn at
    const scale = ctx.units.scale || 1;
    let m = IDENTITY;
    for (const fn of list) {
      if ('by' in fn) {
        m = multiply(m, [
          1,
          0,
          0,
          1,
          lengthOf(fn.by[0], box.width * scale) / scale,
          lengthOf(fn.by[1], box.height * scale) / scale,
        ]);
      } else if ('matrix' in fn) {
        const [a, b, c, d, e, f] = fn.matrix;
        m = multiply(m, [a, b, c, d, e / scale, f / scale]);
      } else {
        const s = fn.solid;
        m = multiply(m, [s[0], s[1], s[4], s[5], s[12] / scale, s[13] / scale]);
      }
    }
    const [ox, oy] = originIn(motion.origin, box, ctx);
    const offset = this._offset(motion, box, ox, oy, ctx, el);
    if (offset) m = multiply(offset, m);
    return multiply(multiply([1, 0, 0, 1, ox, oy], m), [1, 0, 0, 1, -ox, -oy]);
  }

  /**
   * The offset transform of an element on a motion path (CSS Motion Path 1,
   * 4), in user units about its origin (`ox`, `oy`): its path laid down in
   * its user space, as Chrome lays a drawing's element's down, and its
   * anchor its origin, or a place in its reference box `box`. Null where
   * it is on none.
   */
  private _offset(
    motion: ShapeMotion,
    box: ShapeBox,
    ox: number,
    oy: number,
    ctx: ShapeContext,
    el: Element,
  ): Matrix | null {
    if (!onPath(motion)) return null;
    const p = motion.offset!;
    const units = ctx.units;
    const read = motionFrom(p, p['offset-path'].trim(), units);
    if (!read) return null;
    const scale = units.scale || 1;
    // the anchor and the starting position are places in the reference box,
    // which the offset transform takes from the user space's origin
    const place = (pair: readonly [Len, Len]): [Len, Len] => [
      box.x * scale + lengthOf(pair[0], box.width * scale),
      box.y * scale + lengthOf(pair[1], box.height * scale),
    ];
    const at: Motion = {
      ...read,
      anchor: read.anchor === 'auto' ? 'auto' : place(read.anchor),
      position:
        typeof read.position === 'string'
          ? read.position
          : place(read.position),
    };
    const m = offsetMatrix(at, {
      width: 0,
      height: 0,
      origin: [ox * scale, oy * scale],
      ref: {
        x: box.x * scale,
        y: box.y * scale,
        w: box.width * scale,
        h: box.height * scale,
      },
      radii: [0, 0, 0, 0],
      radiiY: null,
      scale,
      url: (id) => {
        const named = elementById(el, id);
        return named
          ? svgShapeSubpaths(named, { x: 0, y: 0, w: 0, h: 0 }, scale)
          : null;
      },
    });
    return [m[0], m[1], m[2], m[3], m[4] / scale, m[5] / scale];
  }

  /** The box a transform's percentages and origin are of: the element's
   *  own for `fill-box` and `stroke-box`, and the drawing's viewport for
   *  the rest, from its user space's origin (CSS Transforms 1, 4). */
  referenceBox(
    el: Element,
    root: Element,
    which: string | null,
    own: Record<string, string> | null,
    styles?: ShapeStylesOf,
  ): ShapeBox {
    // an element with no CSS layout box has its content box in its fill
    // box and its border box in its stroke box (CSS Transforms 1, 4)
    if (which === 'content-box') which = 'fill-box';
    else if (which === 'border-box') which = 'stroke-box';
    if (which === 'stroke-box' && CONTAINERS.has(el.name.toLowerCase())) {
      const box = this.strokeBox?.(el, styles) ?? null;
      if (box) return box;
    }
    if (which === 'fill-box' || which === 'stroke-box') {
      const box = placedBox(el, own) ?? this.bbox?.(el) ?? null;
      // the stroke's box is the fill's grown by half the stroke's width
      // all round, where it is stroked (SVG 2, 8.10)
      if (box && which === 'stroke-box') {
        const half = strokeWidthOf(el, own) / 2;
        return {
          x: box.x - half,
          y: box.y - half,
          width: box.width + 2 * half,
          height: box.height + 2 * half,
        };
      }
      if (box) return box;
    }
    // the nearest viewport the element is in, which may be an `<svg>`
    // inside the drawing (CSS Transforms 1, 4: `view-box`)
    let viewport = root;
    for (let at = el.parent; at && at !== root; at = at.parent) {
      if (at.type === 'tag' && (at as Element).name.toLowerCase() === 'svg') {
        viewport = at as Element;
        break;
      }
    }
    root = viewport;
    const view = (root.attribs.viewBox ?? root.attribs.viewbox ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (view.length === 4 && view.every(Number.isFinite)) {
      return { x: 0, y: 0, width: view[2], height: view[3] };
    }
    return { x: 0, y: 0, ...this._viewportSize(root) };
  }

  /** The size of the viewport an `<svg>` with no `viewBox` makes, in its
   *  user units: the outermost's as it was laid out, and another's of the
   *  viewport around it, all of which it fills where it says nothing. */
  private _viewportSize(svg: Element): { width: number; height: number } {
    let outer: Element | null = null;
    for (let at = svg.parent; at?.type === 'tag'; at = at.parent) {
      if ((at as Element).name.toLowerCase() === 'svg') {
        outer = at as Element;
        break;
      }
    }
    if (!outer) this.readsViewport = true;
    const laid = outer ? null : (this.laidOut?.(svg) ?? null);
    if (laid && laid.width > 0 && laid.height > 0) return laid;
    const width = (svg.attribs.width ?? '').trim();
    const height = (svg.attribs.height ?? '').trim();
    let around = { width: 300, height: 150 };
    if (outer && (sizedBy(width) || sizedBy(height))) {
      const view = (outer.attribs.viewBox ?? outer.attribs.viewbox ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      around =
        view.length === 4 && view.every(Number.isFinite)
          ? { width: view[2], height: view[3] }
          : this._viewportSize(outer);
    }
    const along = (value: string, of: number): number => {
      const n = parseFloat(value);
      if (!Number.isFinite(n)) return of;
      return value.endsWith('%') ? (n / 100) * of : n;
    };
    return {
      width: along(width, around.width),
      height: along(height, around.height),
    };
  }
}

/** Whether a viewport's side is of the viewport around it: a percentage of
 *  it, or all of it where the `<svg>` says nothing. */
function sizedBy(value: string): boolean {
  return value.endsWith('%') || !Number.isFinite(parseFloat(value));
}

/** The elements whose stroke box is what they hold's (`strokeBoxOf`). */
const CONTAINERS = new Set(['g', 'a', 'switch', 'svg']);

/** Whether an element's transform is about a box of what it holds, which
 *  the rules may size and stroke (`strokeBoxOf`): a container's, which its
 *  children have to be styled for. */
export function placedByWhatItHolds(el: Element, motion: ShapeMotion): boolean {
  return motion.box !== null && motion.box !== 'view-box' && isContainer(el);
}

/** Whether an element's boxes are of what it holds or names, which is
 *  styled after it. */
export function isContainer(el: Element): boolean {
  const name = el.name.toLowerCase();
  return CONTAINERS.has(name) || name === 'use';
}

/** A length, or a percentage of `of`. */
function lengthOf(len: Len, of: number): number {
  if (typeof len === 'number') return len;
  if (len === 'auto') return 0;
  return (len.pct / 100) * of + (len.px ?? 0);
}

/** Where a `transform-origin` is in user units: `0 0` where none is set,
 *  as an SVG element's is (CSS Transforms 1, 6). */
function originIn(
  value: string | null,
  box: ShapeBox,
  ctx: ShapeContext,
): [number, number] {
  if (value === null) return [box.x, box.y];
  const parts = splitValue(value.toLowerCase());
  let x: number | null = null;
  let y: number | null = null;
  const scale = ctx.units.scale || 1;
  const at = (part: string, of: number): number | null => {
    const len = parseLength(part, ctx.units);
    if (len === null || len === 'auto') return null;
    if (typeof len === 'number') return len / scale;
    return (len.pct / 100) * of + (len.px ?? 0) / scale;
  };
  const rest: string[] = [];
  for (const part of parts.slice(0, 2)) {
    if (part === 'left') x = 0;
    else if (part === 'right') x = box.width;
    else if (part === 'top') y = 0;
    else if (part === 'bottom') y = box.height;
    else if (part === 'center') rest.push(part);
    else rest.push(part);
  }
  for (const part of rest) {
    if (part === 'center') {
      if (x === null) x = box.width / 2;
      else if (y === null) y = box.height / 2;
    } else if (x === null) x = at(part, box.width);
    else if (y === null) y = at(part, box.height);
  }
  // one value: the other is `center` (CSS Transforms 1, 6)
  if (parts.length === 1 && y === null) y = box.height / 2;
  if (parts.length === 1 && x === null) x = box.width / 2;
  return [box.x + (x ?? 0), box.y + (y ?? 0)];
}

/** The properties that are numbers, each between its two. */
const NUMERIC = new Set([
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'stop-opacity',
  'stroke-width',
  'stroke-dashoffset',
  'stroke-miterlimit',
  // the geometry properties, in user units; a percentage goes by halves
  'x',
  'y',
  'cx',
  'cy',
  'width',
  'height',
  'r',
  'rx',
  'ry',
  // where both are lengths, and no keyword of a size
  'font-size',
]);

/** A shape's property `q` of the way from `a` to `b`, as CSS interpolates
 *  it (CSS Values 4, 3; CSS Color 4, 12): numbers and colours between
 *  their two, and everything else from one to the other half way. */
function mix(
  prop: string,
  a: string,
  b: string,
  q: number,
  ctx: ShapeContext,
): string {
  if (a === b) return a;
  if (prop === 'clip-path') return mixClips(a, b, q, ctx);
  if (prop === 'd') {
    const as = (d: string): string => (d === 'none' ? d : `path("${d}")`);
    const d = animateSvgValue(
      'd',
      'none',
      as(a),
      'replace',
      as(b),
      'replace',
      q,
      (c) => c,
    );
    return /^path\("(.*)"\)$/s.exec(d)?.[1] ?? d;
  }
  if (NUMERIC.has(prop)) {
    const x = Number(a);
    const y = Number(b);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      let v = x + (y - x) * q;
      if (prop.endsWith('opacity')) v = Math.min(1, Math.max(0, v));
      else if (
        prop !== 'stroke-dashoffset' &&
        prop !== 'x' &&
        prop !== 'y' &&
        prop !== 'cx' &&
        prop !== 'cy'
      ) {
        v = Math.max(0, v);
      }
      return String(v);
    }
  }
  if (
    prop === 'fill' ||
    prop === 'stroke' ||
    prop === 'color' ||
    prop === 'stop-color'
  ) {
    const mixed = blend(a, b, q);
    if (mixed !== null) return mixed;
  }
  if (prop === 'stroke-dasharray' && a !== 'none' && b !== 'none') {
    const xs = a.split(' ').map(Number);
    const ys = b.split(' ').map(Number);
    if (![...xs, ...ys].every(Number.isFinite)) return q < 0.5 ? a : b;
    // each list repeated to as many as both have (SVG 2, 13.5.6)
    let n = Math.max(xs.length, ys.length);
    while (n % xs.length || n % ys.length) n += 1;
    const out: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const x = xs[i % xs.length];
      out.push(Math.max(0, x + (ys[i % ys.length] - x) * q));
    }
    return out.join(' ');
  }
  return q < 0.5 ? a : b;
}

/** Two basic shapes a drawing's element is clipped to, between, as a box's
 *  run (`interpolateField`), written out again for the cascade to lay down;
 *  a pair that does not run goes over half way. */
function mixClips(a: string, b: string, q: number, ctx: ShapeContext): string {
  const x = clipPathOf(a, ctx.units);
  const y = clipPathOf(b, ctx.units);
  if (x && y) {
    const mixed = interpolateField('clipPath', x, y, q);
    if (mixed && typeof mixed === 'object') {
      return clipPathText(mixed as ClipPath, ctx.units.scale || 1);
    }
  }
  return q < 0.5 ? a : b;
}

/** A matrix as an SVG transform attribute has it. */
function matrixText(m: Matrix): string {
  return `matrix(${m.map((n) => +n.toFixed(10)).join(' ')})`;
}

/** A number as SVG's transform list writes one: a sign, digits with a
 *  point or none, and an exponent (SVG 1.1, 7.6). */
const SVG_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

/** How many numbers each function of a transform list takes. */
const SVG_ARITY: Record<string, readonly number[]> = {
  matrix: [6],
  translate: [1, 2],
  scale: [1, 2],
  rotate: [1, 3],
  skewX: [1],
  skewY: [1],
};

/**
 * A `transform` attribute as the `transform` property's value, in CSS's
 * syntax: lengths in user units and angles in degrees, a `rotate()` about a
 * point as the moves around it. `none` for a list that is none of SVG's —
 * a unit, a `rotate()` of two numbers, a name in the wrong case — which
 * leaves the element untransformed in all three browsers, as an invalid
 * attribute does, where `SvgView` reads the numbers out of it and moves the
 * element by them.
 */
export function svgTransformCss(text: string): string {
  const list = svgTransformFunctions(text);
  if (!list) return 'none';
  const out: string[] = [];
  const px = (v: number): string => `${v}px`;
  for (const { name, n } of list) {
    switch (name) {
      case 'matrix':
        out.push(`matrix(${n.join(',')})`);
        break;
      case 'translate':
        out.push(`translate(${px(n[0])},${px(n[1] ?? 0)})`);
        break;
      case 'scale':
        out.push(`scale(${n[0]},${n[1] ?? n[0]})`);
        break;
      case 'rotate':
        if (n.length === 3) {
          out.push(
            `translate(${px(n[1])},${px(n[2])}) rotate(${n[0]}deg) ` +
              `translate(${px(-n[1])},${px(-n[2])})`,
          );
        } else out.push(`rotate(${n[0]}deg)`);
        break;
      case 'skewX':
        out.push(`skewX(${n[0]}deg)`);
        break;
      case 'skewY':
        out.push(`skewY(${n[0]}deg)`);
        break;
    }
  }
  return out.length ? out.join(' ') : 'none';
}

/**
 * A `transform` attribute as the matrix it comes to, in user units, read
 * as `svgTransformCss` reads it; null for none, and for a list that is
 * none of SVG's, which leaves the element untransformed.
 */
export function svgTransformMatrix(text: string): Matrix | null {
  const list = svgTransformFunctions(text);
  if (!list?.length) return null;
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  const rad = (deg: number): number => (deg * Math.PI) / 180;
  for (const { name, n } of list) {
    let f: Matrix;
    switch (name) {
      case 'matrix':
        f = [n[0], n[1], n[2], n[3], n[4], n[5]];
        break;
      case 'translate':
        f = [1, 0, 0, 1, n[0], n[1] ?? 0];
        break;
      case 'scale':
        f = [n[0], 0, 0, n[1] ?? n[0], 0, 0];
        break;
      case 'rotate': {
        const c = Math.cos(rad(n[0]));
        const sn = Math.sin(rad(n[0]));
        const [cx, cy] = n.length === 3 ? [n[1], n[2]] : [0, 0];
        f = [c, sn, -sn, c, cx - c * cx + sn * cy, cy - sn * cx - c * cy];
        break;
      }
      case 'skewX':
        f = [1, 0, Math.tan(rad(n[0])), 1, 0, 0];
        break;
      default:
        f = [1, Math.tan(rad(n[0])), 0, 1, 0, 0];
    }
    m = multiply(m, f);
  }
  return m;
}

/** A `transform` attribute's functions and their numbers, read by SVG's
 *  grammar (SVG 1.1, 7.6); null for a list that is none of SVG's. */
function svgTransformFunctions(
  text: string,
): { name: string; n: number[] }[] | null {
  let at = 0;
  const out: { name: string; n: number[] }[] = [];
  const space = (): void => {
    while (at < text.length && /[\s]/.test(text[at])) at += 1;
  };
  const separator = (): boolean => {
    const from = at;
    space();
    if (text[at] === ',') {
      at += 1;
      space();
    }
    return at > from;
  };
  space();
  while (at < text.length) {
    // functions may stand with nothing between them (SVG 1.1, 7.6)
    if (out.length) separator();
    if (at >= text.length) break;
    const name = /^[a-zA-Z]+/.exec(text.slice(at))?.[0];
    const arity = name !== undefined ? SVG_ARITY[name] : undefined;
    if (!name || !arity) return null;
    at += name.length;
    space();
    if (text[at] !== '(') return null;
    at += 1;
    space();
    const n: number[] = [];
    while (text[at] !== ')') {
      if (n.length) {
        separator();
        if (text[at] === ')') return null;
      }
      const number = SVG_NUMBER.exec(text.slice(at))?.[0];
      if (number === undefined) return null;
      at += number.length;
      n.push(Number(number));
      space();
      if (at >= text.length) return null;
    }
    at += 1;
    if (!arity.includes(n.length)) return null;
    out.push({ name, n });
    space();
  }
  return out;
}

/** Lists read, by their text: a drawing has the same few many times. */
let SVG_LISTS = new Map<string, string>();

/** A `transform` attribute as `svgTransformCss` reads it, kept. */
function svgListOf(text: string): string {
  let css = SVG_LISTS.get(text);
  if (css === undefined) {
    if (SVG_LISTS.size > 4096) SVG_LISTS = new Map();
    css = svgTransformCss(text);
    SVG_LISTS.set(text, css);
  }
  return css;
}

/** A `transform-origin` attribute as the property's value: its numbers are
 *  user units, which CSS writes as pixels (SVG 2, 6.2). */
function svgOriginCss(text: string): string | null {
  const css = text
    .trim()
    .split(/[\s,]+/)
    .map((part) =>
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part)
        ? `${part}px`
        : part,
    )
    .join(' ');
  // one that is no value of the property is as though it were not there
  // (`top 100%`, `left right`): the origin an SVG element starts with
  return transformOriginSpecified(css) === null ? null : css;
}

/**
 * What an element's presentation attributes say of how it moves, where
 * `SvgView` would draw it otherwise: a `transform-origin`, which it does not
 * read, and a `transform` that is no list of SVG's, which it reads the
 * numbers out of. Null where the attributes are `SvgView`'s to draw.
 */
export function presentedMotion(el: Element): ShapeMotion | null {
  const attribs = el.attribs;
  const written = attribs['transform-origin'];
  const origin = written === undefined ? null : svgOriginCss(written);
  const list = attribs.transform;
  const transform = list === undefined ? null : svgListOf(list);
  const invalid =
    transform === 'none' && list !== undefined && list.trim() !== '';
  if (origin === null && !invalid) return null;
  return {
    animations: NO_ANIMATIONS,
    transform,
    origin,
    box: null,
  };
}

/** What the rules say of how an element moves, over what its attributes
 *  say: a declaration's value for each of them it sets, and the
 *  attribute's for the rest, as a presentation attribute is under every
 *  rule (SVG 2, 6.2). The attribute's `transform` counts only where the
 *  rules set an origin or a box it is placed by, or the attributes call for
 *  it (`presentedMotion`). */
export function underAttributes(
  el: Element,
  motion: ShapeMotion | null,
): ShapeMotion | null {
  const presented = presentedMotion(el);
  if (!presented) {
    if (!motion || motion.transform !== null) return motion;
    if (
      motion.origin === null &&
      motion.box === null &&
      !setsIndividual(motion)
    )
      return motion;
    const list = el.attribs.transform;
    return list === undefined
      ? motion
      : { ...motion, transform: svgListOf(list) };
  }
  if (!motion) return presented;
  return {
    ...motion,
    animations: motion.animations,
    transform: motion.transform ?? presented.transform,
    origin: motion.origin ?? presented.origin,
    box: motion.box,
  };
}

/** A shape's stroke width in user units, where it is stroked at all: what
 *  the rules give it over its attributes, and 1 where nothing says. */
function strokeWidthOf(
  el: Element,
  own: Record<string, string> | null,
): number {
  const stroke = own?.stroke ?? el.attribs.stroke;
  if (stroke === undefined || stroke.trim().toLowerCase() === 'none') return 0;
  const width = parseFloat(
    own?.['stroke-width'] ?? el.attribs['stroke-width'] ?? '1',
  );
  return Number.isFinite(width) && width > 0 ? width : 0;
}

/** The individual transforms, in the order they are applied. */
type Individual = 'translate' | 'rotate' | 'scale';
const INDIVIDUAL: readonly Individual[] = ['translate', 'rotate', 'scale'];

/** One individual transform's value as the list of functions it is, `none`
 *  where it is none, and null where it is not set. */
function individualTransform(
  prop: Individual,
  value: string | null,
): string | null {
  if (value === null) return null;
  return staticTransform({
    animations: NO_ANIMATIONS,
    transform: null,
    origin: null,
    box: null,
    [prop]: value,
  });
}

/** Whether a rule set any of `translate`, `rotate` and `scale`. */
function setsIndividual(motion: ShapeMotion): boolean {
  return (
    (motion.translate ?? null) !== null ||
    (motion.rotate ?? null) !== null ||
    (motion.scale ?? null) !== null
  );
}

/** A length or a number written alone, as a transform function takes it. */
const ANGLE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:deg|rad|grad|turn)$/i;

/**
 * The transform an element is drawn with where no animation sets one: its
 * `translate`, `rotate` and `scale`, then its `transform`, about one origin
 * (CSS Transforms 2, 6), as one list. Null where it has none of them.
 */
function staticTransform(motion: ShapeMotion): string | null {
  if (!setsIndividual(motion)) return motion.transform;
  const parts: string[] = [];
  const translate = motion.translate?.trim();
  if (translate && translate.toLowerCase() !== 'none') {
    const v = splitValue(translate);
    if (v.length === 1) parts.push(`translate(${v[0]})`);
    else if (v.length === 2) parts.push(`translate(${v[0]},${v[1]})`);
    else if (v.length === 3) parts.push(`translate3d(${v[0]},${v[1]},${v[2]})`);
  }
  const rotate = motion.rotate?.trim();
  if (rotate && rotate.toLowerCase() !== 'none') {
    const v = splitValue(rotate);
    const angle = v.find((part) => ANGLE.test(part) || part === '0');
    const axis = v.filter((part) => part !== angle).map((p) => p.toLowerCase());
    if (angle !== undefined) {
      if (!axis.length || (axis.length === 1 && axis[0] === 'z')) {
        parts.push(`rotate(${angle})`);
      } else if (axis.length === 1 && axis[0] === 'x') {
        parts.push(`rotateX(${angle})`);
      } else if (axis.length === 1 && axis[0] === 'y') {
        parts.push(`rotateY(${angle})`);
      } else if (axis.length === 3) {
        parts.push(`rotate3d(${axis.join(',')},${angle})`);
      }
    }
  }
  const scale = motion.scale?.trim();
  if (scale && scale.toLowerCase() !== 'none') {
    const v = splitValue(scale).map((part) =>
      part.endsWith('%') ? String(parseFloat(part) / 100) : part,
    );
    if (v.length === 1) parts.push(`scale(${v[0]})`);
    else if (v.length === 2) parts.push(`scale(${v[0]},${v[1]})`);
    else if (v.length === 3) parts.push(`scale3d(${v[0]},${v[1]},${v[2]})`);
  }
  const transform = motion.transform?.trim();
  if (transform && transform.toLowerCase() !== 'none') parts.push(transform);
  return parts.length ? parts.join(' ') : 'none';
}

/** A number of user units a geometry attribute or property says, or null
 *  for what is no plain number: a percentage is the viewport's, which the
 *  copy works out (`placesByPercent`). */
function userUnits(value: string | undefined): number | null | undefined {
  if (value === undefined) return undefined;
  const v = value.trim().replace(/px$/, '');
  return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(v) ? Number(v) : null;
}

/**
 * The fill box of a rectangle, an image, an object, a circle or an ellipse
 * whose geometry a rule gives it (`GEOMETRY_OF`), which the copy writes as
 * its attributes and the attributes alone do not say: `rect { width: 100px }`
 * is a rectangle a hundred wide, of no size by its attributes. Null where no
 * rule gives it geometry, or what one gives is no plain number, and the
 * element's measured box stands.
 */
function placedBox(
  el: Element,
  own: Record<string, string> | null,
): ShapeBox | null {
  if (!own) return null;
  const name = el.name.toLowerCase();
  const of = (prop: string): number | null | undefined => {
    const set = userUnits(own[prop]);
    if (set !== undefined) return set;
    return (
      userUnits(el.attribs[prop]) ?? (el.attribs[prop] === undefined ? 0 : null)
    );
  };
  if (
    name === 'rect' ||
    name === 'image' ||
    name === 'foreignobject' ||
    name === 'use'
  ) {
    if (!['x', 'y', 'width', 'height'].some((p) => own[p] !== undefined)) {
      return null;
    }
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(of);
    if ([x, y, width, height].some((v) => typeof v !== 'number')) return null;
    return { x: x!, y: y!, width: width!, height: height! };
  }
  if (name === 'circle' || name === 'ellipse') {
    const props =
      name === 'circle' ? ['cx', 'cy', 'r'] : ['cx', 'cy', 'rx', 'ry'];
    if (!props.some((p) => own[p] !== undefined)) return null;
    const cx = of('cx');
    const cy = of('cy');
    const rx = of(name === 'circle' ? 'r' : 'rx');
    const ry = of(name === 'circle' ? 'r' : 'ry');
    if ([cx, cy, rx, ry].some((v) => typeof v !== 'number')) return null;
    return { x: cx! - rx!, y: cy! - ry!, width: 2 * rx!, height: 2 * ry! };
  }
  return null;
}
