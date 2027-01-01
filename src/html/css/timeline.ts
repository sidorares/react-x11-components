// A document's timeline (Web Animations 1, 4.3): when each element's
// animations started, and so how far through its frames each is now.
//
// The cascade asks it as it styles an animated element (`sample`), with the
// element's animation lists as they compute: an animation is the one of its
// name the element had the last time it was styled, which keeps the time it
// started — the first of that name, then the second, as CSS Animations 1
// matches them — and any other starts now. A paused one holds the time it
// had come to, and takes up from there when it plays again. One the lists
// no longer name is over, and so is every animation of an element a pass
// that styled the whole document did not style (`beginPass`): one in a
// subtree that stopped being displayed, or that left the document.
//
// It holds no element's style, and no reference to the tree: only the
// times, by element, so that a document built again finds them where it
// left them. What it says the element (`HtmlViewNode`) needs a frame for is
// what it restyles on the next one (`live`, `nextFrame`).

import {
  addTrackFrame,
  ease,
  overTiming,
  parseEasing,
  progressAt,
  timingAt,
  tracksOf,
} from './animation.js';
import type { TimingOverride, TrackFrame } from './animation.js';
import type { Animations, Easing, Timing, Transitions } from './animation.js';
import {
  discreteField,
  interpolateField,
  keywordSizes,
  same,
} from './interpolate.js';
import type { Declaration, KeyframesRule } from './parse.js';
import type {
  AnimationAction,
  AnimationTrigger,
  RangeEdge,
  RangeName,
} from './triggers.js';
import { compositing, scriptProgress } from './scripted.js';
import type { ScriptSampling, ScriptTiming } from './scripted.js';
import {
  INHERITED,
  animatedFields,
  longhandsOfChange,
  READ_ALONE,
  maskFrom,
  maskListOf,
  transitionedFields,
  propertyOfField,
  SPACING_PARTS,
  POSITION_MIRRORS,
  mirrorPositions,
  copyStyle,
  isInherited,
  isLogicalProperty,
  longhandNames,
  physicalNames,
  transitionableFields,
  willChangeOf,
} from './style.js';
import type { ComputedStyle, TimelineRef, WritingMode } from './style.js';
import { PASSIVE } from './passive-properties.js';
import { mixRegistered, mixesRegistered } from './registered-mix.js';
import { colorEnd, colorFieldsOf } from './values.js';
import { ATTR_TAINT, CustomProps } from './vars.js';
import type { Registration } from './vars.js';

/** A key for each CSS animation's run, as a page's `CSSAnimation` is
 *  kept by it (`cssAnimations`). */
const RUN_KEYS = new WeakMap<Running, number>();
const TRANSIT_KEYS = new WeakMap<Transit, number>();

/** A CSS animation run's key, for as long as the run lasts. */
function runKey(run: Running): number {
  let key = RUN_KEYS.get(run);
  if (key === undefined) RUN_KEYS.set(run, (key = ++runKeys));
  return key;
}

/** A transition's key, kept across a seek (`seekTransition`). */
function transitKey(run: Transit): number {
  let key = TRANSIT_KEYS.get(run);
  if (key === undefined) TRANSIT_KEYS.set(run, (key = ++runKeys));
  return key;
}
let runKeys = 0;

/** A CSS animation's `animation-composition`, the list's `i`th as the
 *  other animation lists are read, where it is not `replace`. */
function compositeAt(
  compositions: readonly ('replace' | 'add' | 'accumulate')[],
  i: number,
): Pick<Sample, 'composite'> {
  const mode = compositions.length
    ? compositions[i % compositions.length]
    : 'replace';
  return mode === 'replace' ? {} : { composite: mode };
}

/** How long a frame is: what an animation under way waits for its next. */
export const FRAME_MS = 16;

/** An animation at a time: the frames it runs, how far through them its
 *  iteration is — 0 at `from`, 1 at `to` — and its timing function, which
 *  eases each span between two frames. */
export interface Sample {
  rule: KeyframesRule;
  progress: number;
  easing: Easing;
  /** How its frames composite onto what is under them, where a frame says
   *  nothing of its own (Web Animations 1, 5.4.4); `replace` where absent. */
  composite?: 'replace' | 'add' | 'accumulate';
  /** Which iteration it is in, where its iterations accumulate
   *  (`iterationComposite: 'accumulate'`, 4.4.9): each adds the last
   *  frame's value again. */
  accumulateIterations?: number;
  /** Milliseconds an iteration takes, whether the progress grows as time
   *  passes, and how long the animation goes on from now, 0 for one that
   *  holds where it is: what says how soon a frame of it changes anything
   *  (`pace`). */
  duration: number;
  forwards: boolean;
  left: number;
  /** The "before flag" its frames' easings take (`ease`), where it is
   *  set. */
  before?: boolean;
}

export interface Running {
  name: string;
  /** When it started, on the timeline: its time is the time since, or
   *  the time until where it plays backwards (`TriggerRun.rate`). */
  start: number;
  /** The time it is held at while paused, from its start; null while it
   *  plays. */
  hold: number | null;
  /** Where it waits for a trigger (`animation-trigger`): what the
   *  triggers it hears have made of it. */
  trig?: TriggerRun;
  /** Whether a page's script paused it (`CSSAnimation.pause()`) or
   *  played it, which holds it or runs it whatever `animation-play-state`
   *  says from then on; undefined while the style decides. */
  pagePaused?: boolean;
  /** Whether a page's script cancelled it (`CSSAnimation.cancel()`): it
   *  draws nothing while `animation-name` still names it. */
  pageCancelled?: boolean;
  /** Whether a page's script set where its time is (`seekAnimation`). */
  pageSought?: boolean;
  /** Where its time is on a scroll's timeline, which `start` and `hold`,
   *  the clock's, are not (`ScrollRun`). */
  scroll?: ScrollRun;
  /** Whether it is new and waits, held at its start, for the paint that
   *  first shows it (`AnimationTimeline.startsAtPaint`). */
  pending?: boolean;
  /** On a scroll's timeline: whether a frame has sampled it, where the
   *  layout has its timeline (`framing`), active. Until one has, it is
   *  play-pending, as a browser's is until its next frame, and a frame is
   *  asked for (`HtmlViewNode.cssAnimationsOf`). */
  framed?: boolean;
  /** What a page's `updateTiming()` set on its effect, over the style's
   *  longhands (`AnimationTimeline.timeAnimation`). */
  timing?: TimingOverride;
  /** The effect a page's script gave it, or the frames it set on its own
   *  (`AnimationTimeline.effectAnimation`), over its `@keyframes`; null
   *  where that draws nothing here. */
  effect?: PageEffect | null;
  /** What a page's `rangeStart` and `rangeEnd` set, over its
   *  `animation-range` (`AnimationTimeline.rangeAnimation`). */
  range?: { start?: RangeEdge; end?: RangeEdge };
  /** The timeline a page's script set, over its `animation-timeline`
   *  from then on (`AnimationTimeline.timelineAnimation`). */
  timeline?: TimelineRef;
  /** The timeline it was last sampled on, which one a page took away holds
   *  it on (`timelineAnimation`). */
  seenTimeline?: TimelineRef;
}

/** An effect a page's script gave a CSS animation: its frames, and what of
 *  its timing no `animation-*` longhand says — its easing, its iteration
 *  start and how it composites. The rest is `Running.timing`. */
export interface PageEffect {
  rule: KeyframesRule;
  timing: ScriptTiming;
}

/** What a run draws whose effect the page took away, or gave another
 *  element's. */
const NO_FRAMES: KeyframesRule = {
  name: '',
  prefixed: false,
  frames: [],
  media: null,
  layer: null,
  script: true,
};

/** What a run is at where its effect is the page's: its progress through
 *  the effect's own easing, from its iteration start. */
function pageProgress(
  effect: PageEffect,
  timing: Timing,
  local: number,
  backwards: boolean,
): {
  progress: number | null;
  before?: boolean;
  sample: Omit<Sample, 'progress' | 'forwards' | 'left'>;
} {
  const own: ScriptTiming = {
    ...effect.timing,
    delay: timing.delay,
    endDelay: timing.endDelay ?? 0,
    duration: timing.duration,
    iterations: timing.iterations,
    direction: timing.direction,
    fill: timing.fill,
  };
  const { progress, before, iteration } = scriptProgress(own, local, backwards);
  return {
    progress,
    before,
    sample: {
      rule: effect.rule,
      easing: { type: 'linear' },
      // eased, it is a frame from now that says how it moves
      duration: own.easing.type === 'linear' ? timing.duration : 0,
      ...compositing(own, iteration),
    },
  };
}

/**
 * A CSS animation's time on a scroll-driven timeline (Web Animations 2,
 * 4.4), in percentages of the timeline: held where it is paused — by
 * `animation-play-state` or by the page (`Running.pagePaused`) — and
 * otherwise the timeline's time less its start time, times its rate. Its
 * start time is its attachment range's start, or its end where it plays
 * backwards, aligned to the range at each sample, as "auto-align start
 * time" has it, until a page sets one (`seekScrolled`); and it aligns
 * again when it plays after a pause, as `play()` on such a timeline does.
 */
export interface ScrollRun {
  hold: number | null;
  /** The start time a page set, null while it is aligned to its range. */
  start: number | null;
  rate: number;
  /** Its time as last sampled, null where its timeline was inactive and
   *  nothing held it: what `getAnimations()` reads it as. */
  at: number | null;
  /** Where its effect ended as last sampled, in the timeline's
   *  percentages: what its progress is of, should it come to the clock's
   *  timeline (`AnimationTimeline.sample`). */
  end?: number;
}

/**
 * A triggered animation's play state (CSS Animation Triggers 1): held at
 * its start until a trigger it hears first does something to it
 * (`initial`), and then playing — forwards, or backwards at `rate` -1 —
 * paused, or finished at one end. `seen` is whether each trigger it hears
 * was active when it last heard, so that a change of it is an action.
 */
export interface TriggerRun {
  state: 'initial' | 'playing' | 'paused' | 'finished';
  rate: 1 | -1;
  /** Where it ends, from its start: its delay and its iterations. */
  end: number;
  triggers: readonly AnimationTrigger[];
  seen: Map<string, boolean>;
  /** How many actions changed it, which a page's object of it follows
   *  (`cssAnimations`' `acted`). */
  acted?: number;
}

/** Where a scroll-driven animation's timeline is (Scroll-driven
 *  Animations 1): its progress, a percentage, and whether its scroller is
 *  at either end of its scroll, which puts a time on the end of the
 *  active phase in it (Web Animations 2, "at timeline boundary"). */
/**
 * Where a scroll-driven animation is on its timeline, as `restyleScrolled`
 * compares it with where it was last styled: the timeline's place, held to
 * the animation's range, and the range's ends. Past either end the
 * animation is in its before or after phase, whose value no further scroll
 * changes, so a scroll that moves the timeline and keeps it past the same
 * end restyles nothing: chrome.dev's hero, a dozen pictures and cards a
 * view timeline turns, was restyled at every step of a scroll anywhere on
 * the page, 36,000 pixels below it as much as over it, some 15 ms a step.
 */
function scrolledAt(p: ScrollProgress, from: number, to: number): string {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const at = p.at < lo ? lo - 1 : p.at > hi ? hi + 1 : p.at;
  return `${at},${from},${to}`;
}

export interface ScrollProgress {
  at: number;
  edge: boolean;
  /** Where an edge of an attachment range is, on the same scale: `cover`'s
   *  for a view timeline, the scroll's for a scroll timeline. */
  edgeAt?: (edge: RangeEdge) => number;
  /** Whether it is a view timeline, which alone places a keyframe at a
   *  timeline offset (Scroll-driven Animations 1, 4.4). */
  view?: boolean;
}

interface Target {
  /** By the element's `animation-name` list, null where an entry is
   *  `none`. */
  running: (Running | null)[];
  /** The scroll-driven timelines its animations run on, their ranges,
   *  and where each was when it was last sampled — the timeline and the
   *  range's edges — what a scroll or a layout compares
   *  (`restyleScrolled`); and the timeline as it was then, which a style
   *  asked for between frames reads (`heldProgress`). */
  scrolled?: {
    refs: TimelineRef[];
    ranges: [RangeEdge | null, RangeEdge | null][];
    at: string[];
    progress: (ScrollProgress | null)[];
  };
  /** When it next changes: a frame from now while one is under way, the
   *  end of a delay before one starts, and never once each is over or
   *  paused. */
  next: number;
  /** When a delay of one ends, and whether one is under way, which is a
   *  frame from now until it says otherwise (`pace`). */
  timed: number;
  active: boolean;
  /** Whether a property it animates is inherited, which reaches what the
   *  element holds. */
  inherits: boolean;
  /** What the properties its current animations set make of the element,
   *  as `will-change` naming them would (`animatedWillChange`). */
  willChange: number;
  /** Whether one of them runs on the clock rather than on a scroll's
   *  timeline (`animatesOnClock`). */
  clocked?: boolean;
  /** Whether one of them sets `visibility`, which can show what holds it
   *  (`setsVisibility`). */
  visibility?: boolean;
}

/**
 * What a scroll-driven animation sampled in a pass that is no frame was
 * sampled at, which no timeline is (`restyleScrolled`): so the frame after
 * the layout samples it again.
 */
const STALE_AT = '\u0000';

/** The `calc-size()` fields of the sizes a keyword runs in under
 *  `interpolate-size: allow-keywords`, the limits' among them
 *  (`keywordSizes`). */
const KEYWORD_SIZES = [
  'widthSize',
  'heightSize',
  'minWidthSize',
  'minHeightSize',
  'maxWidthSize',
  'maxHeightSize',
];

/** No element is in a skipped subtree (`endPass`). */
const NONE_SKIPPED = (): boolean => false;

export class AnimationTimeline {
  /** The time the styles are computed at: the clock's, set before each
   *  pass that computes any. */
  now = 0;
  /**
   * Whether the pass under way is a frame of the animations, made where no
   * layout is owed (`HtmlViewNode._makeFrame`): the only pass whose samples
   * of a scroll-driven timeline decide the phase of the animations on it,
   * and so what they owe the page. Any other computes styles before the
   * layout they make, and reads a timeline where the last layout had it,
   * which a change in the same task may have moved — a subject a margin
   * took off the screen, say — so an animation made then would be told
   * `animationstart` from where its subject no longer is. Its sample draws
   * as it is and decides nothing (`STALE_AT`), as Blink re-snapshots a stale
   * timeline before it resolves a pending animation (WPT's
   * `scroll-animations/css/animation-events`).
   */
  framing = false;
  /** Where a scroll-driven timeline is for an element, or null where it
   *  is inactive: the element's to say, which knows the boxes and the
   *  scroll (`HtmlViewNode._timelineProgress`). With none, every such
   *  timeline is inactive. */
  scrollProgress:
    | ((el: object, pseudo: string, ref: TimelineRef) => ScrollProgress | null)
    | null = null;
  private _targets = new Map<object, Map<string, Target>>();
  /** The targets a pass that styles the whole document has styled. */
  private _seen: Set<Target> | null = null;
  /** Each element's transitions, and each pseudo-element's (''
   *  for the element's own), where one runs or has run to its end. */
  private _transitions = new Map<object, Map<string, Transiting>>();
  /** The transitions a pass that styles the whole document has styled. */
  private _seenTransits: Set<Transiting> | null = null;
  /** Where each transition was last seen to be, for the events its moving
   *  owes (`_seenAt`). This timeline's own: a fork shares the runs. */
  private _phases = new WeakMap<Transit, TransitPhase>();
  /** The transitions a page cancelled, by key, which its `play()` takes up
   *  again (`seekTransition`), while their element keeps its transitions
   *  (`CANCELLED_KEPT` of them at most). */
  private _cancelledTransits = new Map<
    number,
    { el: object; pseudo: string; field: string; run: Transit }
  >();
  /** The transition events owed the page, in the order they came about
   *  (`takeCssEvents`). */
  private _cssEvents: CssEventRecord[] = [];
  /** Where each CSS animation's run was last seen to be, and in which
   *  iteration, for the events its moving owes (`_animationAt`). */
  private _runPhases = new WeakMap<
    Running,
    {
      phase: TransitPhase;
      iteration: number;
      delay: number;
      active: number;
      /** The time it was sampled at, and what makes a millisecond of it:
       *  1 on the clock's timeline, 1000 on a scroll's (`_animationAt`). */
      time: number;
      scale: number;
    }
  >();
  /** Told as an event is owed, so the element that tells them knows to
   *  (`HtmlViewNode._oweCssEvents`). A fork has none. */
  onCssEvent: (() => void) | null = null;
  /**
   * Whether a CSS animation the clock runs, or a transition, starts at the
   * paint that first shows it rather than as its style is first computed:
   * held at its start until then (`pending`), and running from that
   * paint's time on (`startPending`), as a browser holds a new animation —
   * a `CSSTransition` is one — until the frame that renders it (Web
   * Animations 1, 4.4.2, the ready time). A style is
   * computed well before the paint where a page asks for one or a build
   * is long — Radix reads a menu's `getComputedStyle` as it mounts it — and
   * a fade of 100ms was over before the menu was first drawn.
   */
  startsAtPaint = false;
  /** Whether a page hears the CSS events the animations tell, which come
   *  of their frames (`startPending`). */
  eventsHeard: (() => boolean) | null = null;
  /** When the longest waiting of them was made, Infinity where none waits:
   *  one a paint does not show for long starts anyway (`startPending`). */
  pendingSince = Infinity;
  /**
   * Whether an animation's end waits for the page to hear of it: one that
   * runs out with its `animationend` not told yet is drawn as it ends, as
   * though it filled forwards, until it is (`releaseEnds`). A browser tells
   * the event before the frame that draws the element as the animation
   * leaves it, and a page that keeps the end — Radix sets
   * `animation-fill-mode: forwards` on a menu fading out as it unmounts it
   * — keeps it from that frame on. Told after, the menu was drawn whole
   * between its fade and its unmounting.
   */
  holdsEnds = false;
  /** The runs whose end waits to be told, with whose they are. */
  private _endsHeld = new Map<Running, { el: object; pseudo: string }>();
  /** Each element's animations a script made, or a pseudo-element's, as
   *  the cascade last sampled them (`noteScripts`): when they next change.
   *  The animations themselves are `ScriptAnimations`', the page's to make
   *  and end, and outlive this: a target here is only their clock. */
  private _scripts = new Map<object, Map<string, ScriptTarget>>();
  /** The script targets a pass that styles the whole document has styled. */
  private _seenScripts: Set<ScriptTarget> | null = null;

  /** A pass begins: where `whole`, it styles every element displayed, and
   *  ends every animation it does not reach (`endPass`). */
  beginPass(whole: boolean): void {
    this._seen = whole ? new Set() : null;
    this._seenTransits = whole ? new Set() : null;
    this._seenScripts = whole ? new Set() : null;
  }

  endPass(
    /** Whether an element the pass did not style is still displayed, in a
     *  subtree `content-visibility` skips: its animations and transitions
     *  go on, held, as a browser's do (CSS Containment 2, 4.1). */
    skipped: (el: object) => boolean = NONE_SKIPPED,
  ): void {
    const seen = this._seen;
    this._seen = null;
    const transits = this._seenTransits;
    this._seenTransits = null;
    const scripts = this._seenScripts;
    this._seenScripts = null;
    if (scripts) {
      // one not styled is not displayed, and draws no frame until it is
      // styled again, when it is sampled again
      for (const [el, targets] of this._scripts) {
        for (const [pseudo, target] of targets) {
          if (!scripts.has(target)) targets.delete(pseudo);
        }
        if (!targets.size) this._scripts.delete(el);
      }
    }
    if (transits) {
      // an element no longer styled is out of the document, or under
      // `display: none`: its transitions are over
      for (const [el, states] of this._transitions) {
        if (skipped(el)) continue;
        for (const [pseudo, state] of states) {
          if (transits.has(state)) continue;
          for (const run of state.running.values()) {
            this._cancelled(el, pseudo, run);
          }
          states.delete(pseudo);
        }
        if (!states.size) this._transitions.delete(el);
      }
    }
    if (!seen) return;
    for (const [el, targets] of this._targets) {
      if (skipped(el)) continue;
      for (const [pseudo, target] of targets) {
        if (seen.has(target)) continue;
        for (const run of target.running) {
          if (run) this._animationCancelled(el, pseudo, run);
        }
        targets.delete(pseudo);
      }
      if (!targets.size) this._targets.delete(el);
    }
  }

  /**
   * An element's animations at `now`, or a pseudo-element's (`pseudo`, ''
   * for the element's own), from its animation lists: each one with an
   * effect, in the order named, which is the order they stack in — a later
   * one over an earlier where both set a property. Null where none has an
   * effect now.
   */
  sample(
    el: object,
    pseudo: string,
    animations: Animations,
    keyframesOf: (name: string) => KeyframesRule | null,
    /** `animation-timeline`, by the same index: `auto` is the clock's. */
    timelines: readonly TimelineRef[] = [],
    /** `animation-range-start` and `-end`, by the same index. */
    rangeStarts: readonly RangeEdge[] = [],
    rangeEnds: readonly RangeEdge[] = [],
    /** `animation-composition`, by the same index. */
    compositions: readonly ('replace' | 'add' | 'accumulate')[] = [],
  ): Sample[] | null {
    let targets = this._targets.get(el);
    const was = targets?.get(pseudo)?.running ?? [];
    const taken = new Set<Running>();
    const running: (Running | null)[] = [];
    const now = this.now;
    let timed = Infinity;
    let active = false;
    let inherits = false;
    let willChange = 0;
    let visibility = false;
    let out: Sample[] | null = null;
    let scrolled: Target['scrolled'] = undefined;
    let clocked = false;
    const { names, easings, playStates, triggers } = animations;
    // each name takes the run that had it, matched from the lists' ends,
    // so that one named again ahead of others is the new one (CSS
    // Animations 1, 4.2)
    const kept: (Running | undefined)[] = [];
    for (let i = names.length - 1; i >= 0 && was.length > 0; i -= 1) {
      const name = names[i];
      if (name === null || !keyframesOf(name)) continue;
      for (let j = was.length - 1; j >= 0; j -= 1) {
        const r = was[j];
        if (!r || r.name !== name || taken.has(r)) continue;
        kept[i] = r;
        taken.add(r);
        break;
      }
    }
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i];
      // a name no `@keyframes` answers makes no animation (CSS Animations
      // 1, 3): none is listed, and none runs until one does
      if (name === null || !keyframesOf(name)) {
        running.push(null);
        continue;
      }
      let run = kept[i];
      let fresh = false;
      if (!run) {
        run = { name, start: now, hold: null };
        fresh = true;
      }
      taken.add(run);
      running.push(run);
      if (run.pageCancelled) continue;
      // one on a scroll's timeline, or on none, is where the scroll has
      // it, and its clock is no part of it
      const ref =
        run.timeline ??
        (timelines.length ? timelines[i % timelines.length] : null);
      run.seenTimeline = ref ?? { kind: 'auto' };
      if (ref && ref.kind !== 'auto') {
        const p =
          ref.kind === 'none'
            ? null
            : (this.scrollProgress?.(el, pseudo, ref) ?? null);
        // where its range starts and ends on the timeline (5.1)
        const rangeStart =
          run.range?.start ??
          (rangeStarts.length ? rangeStarts[i % rangeStarts.length] : null);
        const rangeEnd =
          run.range?.end ??
          (rangeEnds.length ? rangeEnds[i % rangeEnds.length] : null);
        const from = p && rangeStart && p.edgeAt ? p.edgeAt(rangeStart) : 0;
        const to = p && rangeEnd && p.edgeAt ? p.edgeAt(rangeEnd) : 100;
        if (ref.kind !== 'none') {
          scrolled ??= { refs: [], ranges: [], at: [], progress: [] };
          scrolled.refs.push(ref);
          scrolled.ranges.push([rangeStart, rangeEnd]);
          // sampled in a pass that is no frame, it is where no timeline
          // is, so that the frame after the layout samples it again
          // (`STALE_AT`)
          scrolled.at.push(
            !this.framing ? STALE_AT : p ? scrolledAt(p, from, to) : '',
          );
          scrolled.progress.push(p);
        }
        if (ref.kind === 'none') continue;
        // a frame that has its timeline active starts it; one inactive
        // keeps it pending, as an animation's pending play task waits for
        // its timeline (Web Animations 2, 4.4.4)
        if (this.framing && p) run.framed = true;
        else if (!run.framed && !this.framing) timed = Math.min(timed, now);
        // its time: the timeline's from its start time, or where it is
        // held — paused by its play state or by the page
        const s = (run.scroll ??= {
          hold: null,
          start: null,
          rate: 1,
          at: null,
        });
        const live = p
          ? (p.at - (s.start ?? (s.rate < 0 ? to : from))) * s.rate
          : null;
        if (run.pagePaused ?? playStates[i % playStates.length] === 'paused') {
          s.hold ??= live;
        } else if (s.hold !== null) {
          // played again, it is aligned to its range again
          s.hold = null;
          s.start = null;
        }
        const local = s.hold ?? live;
        s.at = local;
        const named =
          run.effect === undefined
            ? keyframesOf(name)
            : (run.effect?.rule ?? NO_FRAMES);
        if (!named || local === null) continue;
        // a frame at a timeline offset is where that offset is in the
        // range, on a view timeline, and nowhere on any other
        const edgeAt = p?.edgeAt;
        const rule =
          p?.view && edgeAt && to - from > 0
            ? placedRule(
                named,
                (range) =>
                  (edgeAt({
                    name: range.name as RangeName,
                    offset: { pct: range.pct },
                  }) -
                    from) /
                  (to - from),
              )
            : named;
        if (!inherits) inherits = animatesInherited(rule);
        const timing = proportional(
          overTiming(timingAt(animations, i), run.timing),
          Math.max(to - from, 0),
        );
        const active =
          timing.duration === 0 || timing.iterations === 0
            ? 0
            : timing.duration * timing.iterations;
        const end = Math.max(timing.delay + active + (timing.endDelay ?? 0), 0);
        s.end = end;
        const activeAfter = Math.max(Math.min(timing.delay + active, end), 0);
        // at its scroller's end, the end of the active phase is in it:
        // it holds its end there as one that fills forwards would — where
        // its time is the timeline's, and not one held elsewhere
        const boundary =
          !!p?.edge &&
          local === live &&
          activeAfter > 0 &&
          Math.abs(local - activeAfter) < 1e-9;
        const fill =
          boundary && (timing.fill === 'none' || timing.fill === 'backwards')
            ? timing.fill === 'none'
              ? 'forwards'
              : 'both'
            : timing.fill;
        const at = progressAt({ ...timing, fill }, local);
        const page =
          run.effect &&
          pageProgress(run.effect, { ...timing, fill }, local, s.rate < 0);
        // and what its moving owes the page, as one on the clock's does —
        // decided in a frame alone, where the layout is done (`framing`)
        if (this.framing) {
          this._animationAt(el, pseudo, run, timing, local, true, boundary);
        }
        if (at.phase !== 'after' || at.progress !== null) {
          willChange |= animatedWillChange(rule);
          visibility ||= showsThrough(rule);
        }
        if (run.effect === null) continue;
        if (page) {
          if (page.progress === null) continue;
          (out ??= []).push({
            ...page.sample,
            progress: page.progress,
            forwards: s.rate >= 0,
            left: 0,
            ...(page.before ? { before: true } : {}),
          });
          continue;
        }
        if (at.progress === null) continue;
        (out ??= []).push({
          rule,
          progress: at.progress,
          easing: easings[i % easings.length],
          ...compositeAt(compositions, i),
          duration: timing.duration,
          forwards: s.rate < 0 ? !at.forwards : at.forwards,
          // it moves as the scroll does, which asks for its frames
          left: 0,
          ...(at.before ? { before: true } : {}),
        });
        continue;
      }
      const timing = overTiming(timingAt(animations, i), run.timing);
      // come from a scroll's timeline to the clock's, it keeps its progress
      // through its effect, as a time of its timing on this one (Web
      // Animations 2, 4.4.1, "setting the timeline of an animation")
      if (run.scroll) {
        const s = run.scroll;
        delete run.scroll;
        if (s.at !== null && s.end && s.end > 0) {
          const active =
            timing.duration === 0 || timing.iterations === 0
              ? 0
              : timing.duration * timing.iterations;
          const end = Math.max(
            timing.delay + active + (timing.endDelay ?? 0),
            0,
          );
          const time = end === Infinity ? 0 : (s.at / s.end) * end;
          if (run.hold !== null) run.hold = time;
          else run.start = now - time;
        }
      }
      clocked = true;
      // new, it waits at its start for the paint that first shows it
      if (fresh && this.startsAtPaint) {
        run.hold = 0;
        run.pending = true;
        this.pendingSince = Math.min(this.pendingSince, now);
      }
      // one that waits for a trigger is held at its start until one does
      // something to it, and plays as its triggers have it after that
      const heard = triggers[i % triggers.length];
      if (heard && !run.trig) {
        run.trig = {
          state: 'initial',
          rate: 1,
          end: 0,
          triggers: heard,
          seen: new Map(),
        };
        run.hold = 0;
      } else if (!heard && run.trig) {
        if (run.trig.rate < 0 && run.hold === null) {
          run.hold = run.start - now;
        }
        delete run.trig;
      }
      const trig = run.trig;
      const rate = trig?.rate ?? 1;
      if (trig) {
        trig.triggers = heard!;
        trig.end = Math.max(
          0,
          timing.delay +
            timing.duration * timing.iterations +
            (timing.endDelay ?? 0),
        );
      }
      const paused =
        (run.pagePaused ?? playStates[i % playStates.length] === 'paused') ||
        (!!trig && trig.state !== 'playing');
      // paused, it holds where it is whatever paints; it waits for none
      if (paused) run.pending = false;
      if (paused && run.hold === null) {
        run.hold = rate * (now - run.start);
      } else if (!paused && run.hold !== null && !run.pending) {
        run.start = now - rate * run.hold;
        run.hold = null;
      }
      // played to one end, it is finished there
      if (trig?.state === 'playing') {
        const t = rate * (now - run.start);
        if (rate > 0 ? t >= trig.end : t <= 0) {
          trig.state = 'finished';
          run.hold = rate > 0 ? trig.end : 0;
        }
      }
      const held = paused || trig?.state === 'finished';
      const rule =
        run.effect === undefined
          ? keyframesOf(name)
          : (run.effect?.rule ?? NO_FRAMES);
      if (!rule) continue;
      if (!inherits) inherits = animatesInherited(rule);
      const time = run.hold ?? rate * (now - run.start);
      // waiting for its paint it has not started, and owes nothing yet; nor
      // waiting for its trigger's first action, which starts it
      if (!run.pending && run.trig?.state !== 'initial') {
        this._animationAt(el, pseudo, run, timing, time);
      }
      // run out, and its end not told yet: drawn as it ends
      const drawn = this._endsHeld.has(run) ? filledForwards(timing) : timing;
      const at = progressAt(drawn, time);
      const { progress, phase } = at;
      // played backwards, it changes the other way, and goes on until its
      // start
      const forwards = rate > 0 ? at.forwards : !at.forwards;
      const left = rate > 0 ? at.left : Math.max(0, time - timing.delay);
      // in its delay, under way, or filling forwards: what it sets acts as
      // named in `will-change` (Web Animations 1, 5.6)
      // — or ahead of its active phase the way it plays, which a page may
      // have turned round
      if (
        progress !== null ||
        phase === 'active' ||
        (phase === 'before' ? rate > 0 : rate < 0)
      ) {
        willChange |= animatedWillChange(rule);
        visibility ||= showsThrough(rule);
      }
      if (!held) {
        if (phase === 'active') {
          active = true;
          // its events come of its frames, so the end of the iteration it
          // is in is a time a frame is due whatever it draws by then (`pace`
          // answers no frame at all for one that changes nothing anyone
          // sees, empty keyframes among them, whose `animationend` never
          // came), and no sooner than a frame from now
          const edge = iterationEdge(timing, time, rate, at.left);
          if (edge !== null && !run.pending) {
            timed = Math.min(
              timed,
              Math.max(now + FRAME_MS, run.start + edge / rate),
            );
          }
        } else if (phase === 'before') {
          // backwards through its delay, it finishes at its start; and
          // waiting for its paint, its delay is counted from now
          timed = Math.min(
            timed,
            rate > 0
              ? (run.pending ? now : run.start) + timing.delay
              : run.start,
          );
        }
      }
      if (run.effect === null) continue;
      if (run.effect) {
        const page = pageProgress(run.effect, drawn, time, rate < 0);
        if (page.progress === null) continue;
        (out ??= []).push({
          ...page.sample,
          progress: page.progress,
          forwards,
          left: !held && phase === 'active' ? left : 0,
          ...(page.before ? { before: true } : {}),
        });
        continue;
      }
      if (progress === null) continue;
      (out ??= []).push({
        rule,
        progress,
        easing: easings[i % easings.length],
        ...compositeAt(compositions, i),
        duration: timing.duration,
        forwards,
        // a paused one, or one before or after its active phase, holds
        left: !held && phase === 'active' ? left : 0,
        ...(at.before ? { before: true } : {}),
      });
    }
    // one the list no longer names is cancelled
    for (const run of was) {
      if (run && !taken.has(run)) this._animationCancelled(el, pseudo, run);
    }
    if (!taken.size) {
      this.drop(el, pseudo);
      return null;
    }
    if (!targets) this._targets.set(el, (targets = new Map()));
    const next = Math.min(timed, active ? now + FRAME_MS : Infinity);
    const target: Target = {
      running,
      next,
      timed,
      active,
      inherits,
      willChange,
      scrolled,
      clocked,
      ...(visibility && { visibility }),
    };
    targets.set(pseudo, target);
    this._seen?.add(target);
    if (this._sought.size) this._sought.delete(el);
    return out;
  }

  /** The elements a page did something to a scroll-driven animation of
   *  since they were last styled (`seekScrolled`, `cancelAnimation`): what
   *  a style asked for before the next frame works out again (`sought`). */
  private _sought = new Set<object>();

  /** Whether a page did something to one of an element's scroll-driven
   *  animations since it was last styled, or to one of its
   *  pseudo-elements'. */
  sought(el: object): boolean {
    return this._sought.size > 0 && this._sought.has(el);
  }

  /**
   * Where a scroll-driven timeline was for an element as it was last
   * styled, or for a pseudo-element: what a style asked for between frames
   * reads, as a browser's timeline holds its time from one frame to the
   * next (Scroll-driven Animations 1, 6.1) — and where it is now, for one
   * the element was not styled with.
   */
  heldProgress = (
    el: object,
    pseudo: string,
    ref: TimelineRef,
  ): ScrollProgress | null => {
    const held = this._heldAt(el, pseudo, ref);
    if (held !== undefined) return held;
    return this.scrollProgress?.(el, pseudo, ref) ?? null;
  };

  /** Where a timeline was as an element was last styled with it, undefined
   *  for one it was not. */
  private _heldAt(
    el: object,
    pseudo: string,
    ref: TimelineRef,
  ): ScrollProgress | null | undefined {
    const scrolled = this._targets.get(el)?.get(pseudo)?.scrolled;
    if (!scrolled) return undefined;
    const i = scrolled.refs.findIndex((r) => r === ref || sameRef(r, ref));
    return i >= 0 ? scrolled.progress[i] : undefined;
  }

  /**
   * What `style` works out with each scroll-driven timeline where its
   * element was last styled with it: the styles of what a
   * `content-visibility` skips, whose animations stand still until it shows
   * (CSS Containment 2, 4.1).
   */
  holding<T>(style: () => T): T {
    const live = this.scrollProgress;
    if (!live) return style();
    this.scrollProgress = (el, pseudo, ref) => {
      const held = this._heldAt(el, pseudo, ref);
      return held === undefined ? live(el, pseudo, ref) : held;
    };
    try {
      return style();
    } finally {
      this.scrollProgress = live;
    }
  }

  /**
   * A scroll or a layout moved: each element whose scroll-driven
   * animations' timelines are somewhere else now is styled again at the
   * next frame. Whether any is.
   */
  restyleScrolled(): boolean {
    const progress = this.scrollProgress;
    if (!progress) return false;
    let any = false;
    for (const [el, targets] of this._targets) {
      for (const [pseudo, target] of targets) {
        const scrolled = target.scrolled;
        if (!scrolled || target.next === 0) continue;
        const moved = scrolled.refs.some((ref, i) => {
          const p = progress(el, pseudo, ref);
          const [start, end] = scrolled.ranges[i];
          const from = start && p?.edgeAt ? p.edgeAt(start) : 0;
          const to = end && p?.edgeAt ? p.edgeAt(end) : 100;
          return (p ? scrolledAt(p, from, to) : '') !== scrolled.at[i];
        });
        if (moved) {
          target.next = 0;
          any = true;
        }
      }
    }
    return any;
  }

  /** Whether a scroll or a layout moved the timeline of a scroll-driven
   *  animation since a frame last sampled it (`restyleScrolled`). */
  scrolledOwed(): boolean {
    for (const targets of this._targets.values()) {
      for (const target of targets.values()) {
        if (target.scrolled && target.next === 0) return true;
      }
    }
    return false;
  }

  /**
   * The CSS animations under way, each its element, its pseudo-element (''
   * for the element's own), its place in its `animation-name` list, its
   * name, its run and a key that is its run's for as long as the run lasts:
   * what a page's `getAnimations()` lists as a `CSSAnimation` each.
   */
  cssAnimations(): {
    el: object;
    pseudo: string;
    index: number;
    name: string;
    run: Running;
    key: number;
  }[] {
    const out: {
      el: object;
      pseudo: string;
      index: number;
      name: string;
      run: Running;
      key: number;
    }[] = [];
    for (const [el, targets] of this._targets) {
      for (const [pseudo, target] of targets) {
        target.running.forEach((run, index) => {
          if (!run) return;
          out.push({
            el,
            pseudo,
            index,
            name: run.name,
            run,
            key: runKey(run),
          });
        });
      }
    }
    return out;
  }

  /** Whether an animation waits for a trigger, or did. */
  get triggered(): boolean {
    for (const targets of this._targets.values()) {
      for (const target of targets.values()) {
        if (target.running.some((run) => run?.trig)) return true;
      }
    }
    return false;
  }

  /**
   * What the triggers the animations hear make of them now: each run of an
   * animation that waits for a trigger takes the action its
   * `animation-trigger` names for a trigger that activated — `stateOf`
   * answering true — or deactivated since it last heard, and is restyled
   * at the next frame. A trigger `stateOf` finds none of, undefined, does
   * nothing: an animation that waits for one no element defines never
   * plays. The elements whose animations changed, which the caller asks a
   * frame for.
   */
  applyTriggers(
    stateOf: (el: object, name: string) => boolean | undefined,
  ): object[] {
    const out: object[] = [];
    for (const [el, targets] of this._targets) {
      let changed = false;
      for (const target of targets.values()) {
        let acted = false;
        for (const run of target.running) {
          const trig = run?.trig;
          if (!trig) continue;
          for (const { name, actions } of trig.triggers) {
            const state = stateOf(el, name);
            if (state === undefined) continue;
            if (state === (trig.seen.get(name) ?? false)) continue;
            trig.seen.set(name, state);
            const action = state ? actions[0] : actions[1];
            if (action && this._act(run!, trig, action)) {
              trig.acted = (trig.acted ?? 0) + 1;
              acted = true;
            }
          }
        }
        if (acted) {
          target.next = 0;
          changed = true;
        }
      }
      if (changed) out.push(el);
    }
    return out;
  }

  /**
   * An action on a triggered animation (CSS Animation Triggers 1,
   * `<animation-action>`), as Web Animations' methods are: `play` plays one
   * not playing — from its start again where it is finished at its end,
   * and from its end where it plays backwards and is finished at its start
   * — `play-once` only where it has not played or is paused, the two
   * directed ones set the way it plays first and play it, `pause` holds one
   * playing, and `reset` and `replay` take it to its start, the one held
   * there unless it never played and the other playing. Whether it changed.
   */
  private _act(
    run: Running,
    trig: TriggerRun,
    action: AnimationAction,
  ): boolean {
    const now = this.now;
    const time = () => run.hold ?? trig.rate * (now - run.start);
    // what a page's own `pause()` holds is held until an action plays it,
    // which takes it from the page as `play()` would
    const running = (): boolean =>
      trig.state === 'playing' && run.pagePaused !== true;
    const resume = (t: number): void => {
      run.pagePaused = undefined;
      run.hold = null;
      run.start = now - trig.rate * t;
      trig.state = 'playing';
    };
    // as `play()` with no rewind: one finished at the end it plays to
    // stays there (CSS Animation Triggers 1, `<animation-action>`)
    const play = (): boolean => {
      if (running()) return false;
      const t = time();
      if (trig.rate > 0 ? t >= trig.end : t <= 0) return false;
      resume(t);
      return true;
    };
    const direct = (rate: 1 | -1): boolean => {
      if (trig.rate === rate) return play();
      const t = time();
      trig.rate = rate;
      if (run.hold === null) run.start = now - rate * t;
      play();
      return true;
    };
    switch (action) {
      case 'play':
        return play();
      case 'play-once':
        return (trig.state === 'initial' || trig.state === 'paused') && play();
      case 'play-forwards':
        return direct(1);
      case 'play-backwards':
        return direct(-1);
      case 'pause':
        if (!running()) return false;
        run.hold = time();
        trig.state = 'paused';
        return true;
      case 'reset':
        run.hold = trig.rate > 0 ? 0 : trig.end;
        if (trig.state !== 'initial') trig.state = 'paused';
        return true;
      case 'replay':
        resume(trig.rate > 0 ? 0 : trig.end);
        return true;
      default:
        return false;
    }
  }

  /**
   * An element's animations under way, or a pseudo-element's, change
   * nothing anyone sees until `at` (`Cascade._animatedDeclarations`, from
   * the values each one's frames run between): its next frame is then,
   * rather than a frame from now, unless a delay ends sooner — and a frame
   * from now at the soonest. Zen Garden 214's enso turns from a scale of 1
   * to one of 3 in ten hours, which moves its edge an eighth of a pixel in
   * two seconds, and it had a frame forty times a second.
   */
  pace(el: object, pseudo: string, at: number): void {
    const target = this._targets.get(el)?.get(pseudo);
    if (!target?.active) return;
    target.next = Math.min(target.timed, Math.max(this.now + FRAME_MS, at));
  }

  /**
   * What an element's script animations, or a pseudo-element's, came to as
   * the cascade sampled them now (`sampleScripts`): when they next change —
   * `at`, where what they draw changes by nothing anyone sees until then,
   * as `pace` has it for a CSS animation. Null where it has none.
   */
  noteScripts(
    el: object,
    pseudo: string,
    sampling: ScriptSampling | null,
    at = 0,
  ): void {
    let targets = this._scripts.get(el);
    if (!sampling) {
      if (targets?.delete(pseudo) && !targets.size) this._scripts.delete(el);
      return;
    }
    const next = Math.min(
      sampling.timed,
      sampling.active ? Math.max(this.now + FRAME_MS, at) : Infinity,
    );
    if (!targets) this._scripts.set(el, (targets = new Map()));
    let target = targets.get(pseudo);
    if (!target)
      targets.set(pseudo, (target = { next, timed: next, inherits: false }));
    target.next = next;
    target.timed = sampling.timed;
    target.inherits = sampling.inherits;
    this._seenScripts?.add(target);
  }

  /**
   * A frame passes `el` over, what it animates being out of the viewport
   * (`HtmlViewNode._animationReach`): no frame is owed it until the next
   * thing one has to see of it — a transition's end, a delay's, an
   * iteration's edge — or until it comes into view (`wake`). Left due, its
   * time stayed behind the clock, and a frame was asked for every
   * millisecond for as long as it was out. False where that time has come
   * (`now`), and the frame samples it as it would one in view.
   */
  rest(el: object, now: number): boolean {
    // each target of the element's, with the time it next has to be seen
    const owed: [{ next: number }, number][] = [];
    for (const target of this._targets.get(el)?.values() ?? []) {
      // one on a scroll's timeline moves by a scroll alone, which
      // `restyleScrolled` sees
      owed.push([target, target.scrolled ? Infinity : target.timed]);
    }
    for (const state of this._transitions.get(el)?.values() ?? []) {
      let ends = Infinity;
      for (const run of state.running.values()) {
        const end = transitSpan(run)[1];
        // one a page holds at its end has nothing more to do
        if (end > now || !run.holds) ends = Math.min(ends, end);
      }
      owed.push([state, ends]);
    }
    for (const target of this._scripts.get(el)?.values() ?? []) {
      owed.push([target, target.timed]);
    }
    if (owed.some(([target, at]) => target.next !== Infinity && at <= now)) {
      return false;
    }
    for (const [target, at] of owed) {
      if (target.next !== Infinity) target.next = at;
    }
    return true;
  }

  /** Nothing `el`'s animations drew in the last frame could be seen: none
   *  of them wants a frame before `until`. `wake` takes it back. */
  defer(el: object, until: number): void {
    for (const all of [this._targets, this._transitions, this._scripts]) {
      for (const target of all.get(el)?.values() ?? []) {
        if (target.next < until) target.next = until;
      }
    }
  }

  /** `el` came into view after a frame passed it over (`rest`): its
   *  animations are due at the next frame. */
  wake(el: object): void {
    for (const all of [this._targets, this._transitions, this._scripts]) {
      for (const target of all.get(el)?.values() ?? []) target.next = 0;
    }
  }

  /** Whether the timeline keeps a clock for an element's script
   *  animations, or a pseudo-element's. */
  hasScripts(el: object, pseudo: string): boolean {
    return this._scripts.size > 0 && !!this._scripts.get(el)?.has(pseudo);
  }

  /** A script changed one of an element's animations, or a
   *  pseudo-element's: it is restyled at the next frame, as one under way
   *  is, and sampled again there. */
  oweScripts(el: object, pseudo: string): void {
    let targets = this._scripts.get(el);
    if (!targets) this._scripts.set(el, (targets = new Map()));
    const target = targets.get(pseudo);
    if (target) target.next = 0;
    else targets.set(pseudo, { next: 0, timed: Infinity, inherits: false });
  }

  /** An element is not displayed: its script animations draw nothing, and
   *  ask for no frame, until it is styled again. */
  dropScripts(el: object): void {
    this._scripts.delete(el);
  }

  /** What an element's animations make of it, or a pseudo-element's, as
   *  `will-change` naming what they set would (`animatedWillChange`), as
   *  of the last time it was sampled: each from the start of its delay to
   *  its end, or for good where it fills forwards. 0 where it has none. */
  willChange(el: object, pseudo: string): number {
    return this._targets.get(el)?.get(pseudo)?.willChange ?? 0;
  }

  /** An element's animations, or a pseudo-element's, are over: its lists
   *  name none. */
  drop(el: object, pseudo: string): void {
    const targets = this._targets.get(el);
    const target = targets?.get(pseudo);
    if (!targets || !target) return;
    for (const run of target.running) {
      if (run) this._animationCancelled(el, pseudo, run);
    }
    targets.delete(pseudo);
    if (!targets.size) this._targets.delete(el);
  }

  /** The runs of an element's own animations, or of its `pseudo`'s, by
   *  its `animation-name` list as it was last styled — when each started,
   *  and the time a paused one holds — or null where it has none. */
  runsOf(
    el: object,
    pseudo = '',
  ): readonly (Readonly<Running> | null)[] | null {
    return this._targets.get(el)?.get(pseudo)?.running ?? null;
  }

  /** When an element's own animations are next due a frame, as they were
   *  last sampled; Infinity where none is. */
  dueAt(el: object): number {
    return this._targets.get(el)?.get('')?.next ?? Infinity;
  }

  /**
   * A timeline holding one element's animations as this one has them, its
   * own and its pseudo-elements': what its style at another time is
   * computed against, `now` set to that time, leaving this one as it was.
   * A sprite's frames are sampled so (`src/html/sprites.ts`).
   */
  fork(el: object): AnimationTimeline {
    const fork = new AnimationTimeline();
    fork.now = this.now;
    const targets = this._targets.get(el);
    if (targets) {
      const copy = new Map<string, Target>();
      for (const [pseudo, target] of targets) {
        const running = target.running.map(
          (run) =>
            run && {
              ...run,
              trig: run.trig && { ...run.trig, seen: new Map(run.trig.seen) },
              scroll: run.scroll && { ...run.scroll },
            },
        );
        copy.set(pseudo, { ...target, running });
      }
      fork._targets.set(el, copy);
    }
    const transits = this._transitions.get(el);
    if (transits) {
      const copy = new Map<string, Transiting>();
      for (const [pseudo, state] of transits) {
        copy.set(pseudo, {
          ...state,
          running: new Map(state.running),
          completed: new Map(state.completed),
        });
      }
      fork._transitions.set(el, copy);
    }
    return fork;
  }

  /** Whether the timeline knows of no animation at all. */
  get empty(): boolean {
    return this._targets.size === 0;
  }

  /** Whether an element, or a pseudo-element of its, has animations or
   *  transitions the timeline keeps: what working its style out again
   *  drops, starts or goes on. */
  animates(el: object): boolean {
    return this._targets.has(el) || this._transitions.has(el);
  }

  /** Whether an animation of an element's, or of a pseudo-element's,
   *  runs on a scroll's or a view's timeline, whose time is the scroll's
   *  and no clock's. */
  drivenByScroll(el: object, pseudo = ''): boolean {
    return !!this._targets.get(el)?.get(pseudo)?.scrolled;
  }

  /** Every element, and pseudo-element ('' for the element's own), with an
   *  animation a scroll drives: whether it is styled again at the next
   *  frame or not, which `live` goes by and a scroll turns on and off at
   *  every step. */
  scrollDriven(): { el: object; pseudo: string }[] {
    const out: { el: object; pseudo: string }[] = [];
    for (const [el, targets] of this._targets) {
      for (const [pseudo, target] of targets) {
        if (target.scrolled) out.push({ el, pseudo });
      }
    }
    return out;
  }

  /** Whether an animation of an element's, or of a pseudo-element of its,
   *  changes as time passes — of `pseudo`'s alone where it is given, ''
   *  for the element's own. */
  isLive(el: object, pseudo?: string): boolean {
    for (const all of [
      this._targets.get(el),
      this._transitions.get(el),
      this._scripts.get(el),
    ]) {
      if (!all) continue;
      if (pseudo !== undefined) {
        const one = all.get(pseudo);
        if (one !== undefined && one.next !== Infinity) return true;
        continue;
      }
      for (const one of all.values()) if (one.next !== Infinity) return true;
    }
    return false;
  }

  /** Whether an animation of an element's, or of a pseudo-element's
   *  (`pseudo`, '' for the element's own), may set `visibility`: a CSS
   *  animation whose keyframes do, a transition on it, or a script's,
   *  whose effect the timeline does not know. What does may show a box
   *  that draws nothing now. */
  setsVisibility(el: object, pseudo: string): boolean {
    if (this._targets.get(el)?.get(pseudo)?.visibility) return true;
    const transiting = this._transitions.get(el)?.get(pseudo)?.running;
    if (transiting) {
      for (const field of transiting.keys()) {
        if (field === 'visibility' || field.startsWith('--')) return true;
      }
    }
    return this._scripts.get(el)?.has(pseudo) ?? false;
  }

  /** The elements with an animation that changes as time passes, and for
   *  each whether what it holds inherits what changes, whether one is a
   *  pseudo-element's, and whose they are ('' for the element's own) —
   *  but those `skip` says the frames of are not this timeline's to run:
   *  one the render server runs on a layer of its own. */
  live(skip: ((el: object, pseudo: string) => boolean) | null = null): {
    el: object;
    inherits: boolean;
    generated: boolean;
    targets: string[];
  }[] {
    const out: {
      el: object;
      inherits: boolean;
      generated: boolean;
      targets: string[];
    }[] = [];
    const byEl = new Map<
      object,
      { el: object; inherits: boolean; generated: boolean; targets: string[] }
    >();
    for (const all of [this._targets, this._transitions, this._scripts]) {
      for (const [el, targets] of all) {
        for (const [pseudo, target] of targets) {
          if (target.next === Infinity) continue;
          if (skip?.(el, pseudo)) continue;
          let entry = byEl.get(el);
          if (!entry) {
            entry = { el, inherits: false, generated: false, targets: [] };
            byEl.set(el, entry);
            out.push(entry);
          }
          if (!entry.targets.includes(pseudo)) entry.targets.push(pseudo);
          entry.inherits ||= target.inherits;
          entry.generated ||= pseudo !== '';
        }
      }
    }
    return out;
  }

  /**
   * Whether anything an element's animations make of it, or its
   * pseudo-elements', can have moved at the time the styles are computed
   * at (`now`): one is due (its `next` is not after it), a script changed
   * one, or a page sought one. Each says when it next changes as it is
   * sampled, so where none is due its style comes out as the last sample
   * left it, and a build need not ask it again. A page's task holds the
   * clock (`holdAnimationClock`), and a script that forces a layout fifty
   * times in one, as Speedometer's NewsSite steps do, had every link a
   * transition ran on styled again at each, at the same time. One on a
   * scroll's timeline is always due.
   */
  due(el: object): boolean {
    if (this._sought.size && this._sought.has(el)) return true;
    const now = this.now;
    for (const all of [this._targets, this._transitions, this._scripts]) {
      const targets = all.get(el);
      if (!targets) continue;
      for (const target of targets.values()) {
        if (target.next <= now) return true;
        // one on a scroll's timeline moves as the scroll does, which no
        // `next` says
        if ((target as Target).scrolled) return true;
      }
    }
    return false;
  }

  /** When an animation next changes, on the timeline; null where none
   *  will without a style change. One `skip` names is not counted
   *  (`live`). */
  nextFrame(
    skip: ((el: object, pseudo: string) => boolean) | null = null,
  ): number | null {
    let next = Infinity;
    for (const all of [this._targets, this._transitions, this._scripts]) {
      for (const [el, targets] of all) {
        for (const [pseudo, target] of targets) {
          if (target.next >= next || skip?.(el, pseudo)) continue;
          next = target.next;
        }
      }
    }
    return next === Infinity ? null : next;
  }

  /**
   * `after` — the style an element comes to now, with no transition: its
   * after-change style — with what its transitions make of it (CSS
   * Transitions 1, 3), or a pseudo-element's (`pseudo`, '' for the
   * element's own). A property the style's transitions name, whose value
   * the change from `before` — its style as the document has it, null
   * where it has none, which is no change to transition from — moves, and
   * whose two values interpolate, starts a transition from one to the
   * other; through its delay it holds where it starts. One under way whose
   * end the style no longer has turns back the way it came where that is
   * where it started, shortened to as much of it as it had come, and
   * otherwise runs from where it is to the new end; one whose property
   * the list no longer names is cancelled, and the property is at its value
   * after the change at once. `after` itself where
   * none runs, and a copy of it otherwise, each field a transition runs on
   * at its value at the timeline's time.
   *
   * A field an animation sets — in `after` (`animated`, the fields its
   * animations with an effect set: `fieldsAnimatedBy`) or in the style
   * before it (`noteAnimated`) — starts none: what changed it is the
   * animation, and a transition does not start when the computed value
   * changes as a result of one (CSS Transitions 1, 3). One under way on it
   * runs on beneath the animation to the end it had, and the animation's
   * value is the field's: a transition is composited before an animation
   * (CSS Transitions 2, 4.1).
   */
  transition(
    el: object,
    pseudo: string,
    after: ComputedStyle,
    before: () => ComputedStyle | null,
    animated: ReadonlySet<string> | null = null,
    /** Its after-change style, where that is not `after`: the style from
     *  its parent's after-change style, under a parent whose inherited
     *  properties are in transition (CSS Transitions 1, 3). What a change
     *  runs to is its; what is drawn of a field none runs on is `after`'s,
     *  which inherits the parent's value as drawn. */
    target: ComputedStyle = after,
    /** A custom property's registration, null for one not registered: a
     *  transition runs on a custom property `transition-property` names
     *  as its syntax interpolates (`registered-mix.ts`), and goes over at
     *  once, or under `allow-discrete` half-way, where it does not (CSS
     *  Properties and Values 1, 2.6). */
    registered: (name: string) => Registration | null = () => null,
    /** What effects a page gave its transitions make of a style, as
     *  declarations each (`transitSamples`). */
    effected: (
      base: ComputedStyle,
      samples: readonly Sample[],
    ) => Declaration[][] = () => [],
  ): ComputedStyle {
    // styled again, with whatever a page sought of its transitions
    if (this._sought.size) this._sought.delete(el);
    const fields = transitionFields(after.transitions, after);
    let states = this._transitions.get(el);
    let state = states?.get(pseudo);
    if (!state && !fields.size) return after;
    const now = this.now;
    const list = after.transitions;
    let wasStyle: ComputedStyle | null | undefined;
    let was: Record<string, unknown> | null = null;
    let wasAnimated: ReadonlySet<string> | undefined;
    // Under `interpolate-size: allow-keywords` a size between a length and
    // a keyword runs as a `calc-size()` of the keyword (CSS Values 5,
    // 12.1), and one between either and a `calc-size()` whatever that says:
    // both ends are written so (`keywordSizes`), and so is what is
    // drawn while one runs, which the next change starts from
    let sized = after;
    if (KEYWORD_SIZES.some((field) => fields.has(field))) {
      wasStyle = before();
      was = wasStyle as unknown as Record<string, unknown> | null;
      if (wasStyle) {
        wasAnimated = ANIMATED_FIELDS.get(wasStyle);
        const pair = keywordSizes(
          wasStyle,
          after,
          after.interpolateSize === 'allow-keywords',
        );
        if (pair) {
          sized = Object.assign(copyStyle(after), pair.now);
          was = Object.assign(
            copyStyle(wasStyle),
            pair.was,
          ) as unknown as Record<string, unknown>;
        }
      }
    }
    const a = (target === after ? sized : target) as unknown as Record<
      string,
      unknown
    >;
    const running = state?.running ?? new Map<string, Transit>();
    const completed = state?.completed ?? new Map<string, unknown>();
    // one waiting for the paint that first shows it has only just begun
    for (const run of running.values()) if (run.pending) beginAt(run, now);
    // one run to its end and left there: a change from a frame a little
    // short of its end, as the document drew it last, is none
    for (const [field, end] of completed) {
      if (!same(end, fieldOf(a, field))) completed.delete(field);
    }
    const mix = (field: string, x: unknown, y: unknown): unknown =>
      isCustom(field)
        ? mixCustom(registered(field)?.syntax, x, y, 0.5)
        : interpolateField(field, x, y, 0.5);
    const wasNow = (): Record<string, unknown> | null => {
      if (wasStyle === undefined) {
        wasStyle = before();
        was = wasStyle as unknown as Record<string, unknown> | null;
        if (wasStyle) wasAnimated = ANIMATED_FIELDS.get(wasStyle);
      }
      return was;
    };
    // whether the other half of a field's longhand (`HALVES`) does not
    // interpolate between where it is and where it goes, which makes the
    // longhand one that does not
    const halfSteps = (
      field: string,
      fromOf: (half: string) => unknown,
    ): boolean =>
      HALVES[field]?.some((half) => {
        const from = fromOf(half);
        const to = fieldOf(a, half);
        return (
          !same(from, to) && interpolateField(half, from, to, 0.5) === undefined
        );
      }) ?? false;
    // the longhands told by a transition made now, each once: two fields may
    // be one longhand's, a corner's radii across and down
    let told: Set<string> | null = null;
    const namesOf = (
      field: string,
      index: number,
      from: unknown,
      to: unknown,
      /** The passive property a record's change is of (`changedEntry`). */
      entry?: string,
    ): readonly string[] | null => {
      if (entry !== undefined) return [entry];
      const names = longhandsOfChange(
        field,
        item(list.properties, index),
        from,
        to,
      );
      if (!names) return null;
      const seen = (told ??= new Set());
      const own = names.filter((name) => !seen.has(name));
      for (const name of own) seen.add(name);
      return own;
    };
    // where a transition under way is now, which one that takes its place
    // starts from: its own value, or what the effects a page gave the
    // element's transitions come to, from the values these run to
    const pages = this.transitSamples(el, pseudo);
    const effects = [...running.values()].some((r) => r.effect !== undefined);
    let base: ComputedStyle | null = null;
    let page: Declaration[][] = [];
    const drawnNow = (field: string, run: Transit): unknown => {
      if (!effects) return transitValue(field, run, now);
      if (!base) {
        base = copyStyle((wasNow() as ComputedStyle | null) ?? after);
        const record = base as unknown as Record<string, unknown>;
        for (const [at, other] of under_) {
          if (isCustom(at)) continue;
          const value =
            other.effect === undefined
              ? transitValue(at, other, now)
              : other.to;
          Object.assign(record, colorFieldsOf(at, value) ?? { [at]: value });
        }
        if (pages) page = effected(base, pages);
      }
      for (let i = page.length - 1; i >= 0; i--) {
        for (let j = page[i].length - 1; j >= 0; j--) {
          const d = page[i][j];
          if (isCustom(field)) {
            if (d.prop === field) return d.value;
          } else if (d.computed && field in d.computed) {
            return (d.computed as Record<string, unknown>)[field];
          }
        }
      }
      return run.effect === undefined ? transitValue(field, run, now) : run.to;
    };
    const under_ = effects ? [...running] : [];
    // which of the transitions made in one style change are listed by their
    // names (CSS Transitions 2, 3.1, "transition generation")
    let generation = 0;
    for (const [field, index] of fields) {
      // most fields of most styles are what they were, and a number or a
      // word that is starts no transition: asked first, since `all` names
      // every field, a couple of hundred for each element styled
      if (was !== null && unmoved(field, a[field], was[field])) continue;
      if (running.has(field) || completed.has(field)) continue;
      if (animated?.has(field)) continue;
      if (!wasNow()) break;
      if (wasAnimated?.has(field)) continue;
      // `currentColor` before and after is the same computed value, which
      // starts none, however the colour it comes to moved (CSS Color 4,
      // 4.5: a transition runs on computed values; WPT's
      // currentcolor-animation-001)
      if (keptCurrentColor(was, a, field)) continue;
      const to = fieldOf(a, field);
      const from =
        field === 'mask'
          ? maskFrom(list.properties, fieldOf(was, field), to)
          : fieldOf(was, field);
      if (same(from, to)) continue;
      // an entry of a passive record, where it is one the list names
      const entry =
        field === 'passive' || field === 'passiveInherited'
          ? changedEntry(list, from, to)
          : undefined;
      if (entry === null) continue;
      // a value that does not interpolate goes over at once, but where the
      // transition says `allow-discrete` (CSS Transitions 2, 3.1)
      const steps = halfSteps(field, (half) => fieldOf(was, half));
      if (
        (steps || mix(field, from, to) === undefined) &&
        item(list.behaviors, index) !== 'allow-discrete'
      ) {
        continue;
      }
      const names = namesOf(field, index, from, to, entry);
      if (!names) continue;
      running.set(field, {
        ...this._made(),
        serial: ++transitSeq,
        generation: (generation ||= ++transitGenerations),
        property:
          names[0] ?? propertyOfField(field, item(list.properties, index)),
        names,
        created: now,
        start: now + item(list.delays, index),
        duration: Math.max(0, item(list.durations, index)),
        easing: item(list.easings, index),
        from,
        to,
        back: from,
        shortening: 1,
        ...(steps ? { discrete: true } : null),
        ...(isCustom(field)
          ? {
              ...customRun(registered(field)),
              ...(taintedIn(was, field) || taintedIn(a, field)
                ? { tainted: true }
                : null),
            }
          : null),
      });
    }
    for (const [field, run] of running) {
      const index = fields.get(field);
      // no longer named: cancelled, at its new value. Named still, by the
      // `all` a `transition` taken away leaves among them, and of no length
      // now, it runs on as it began for as long as its end stands (CSS
      // Transitions 1, 3, steps 3 and 4)
      if (index === undefined) {
        const stands =
          namesField(list, field, after) &&
          (animated?.has(field) || same(run.to, fieldOf(a, field)));
        if (stands) continue;
        this._cancelled(el, pseudo, run);
        running.delete(field);
        continue;
      }
      // beneath an animation, to the end it had
      if (animated?.has(field)) continue;
      const to = fieldOf(a, field);
      if (same(run.to, to)) {
        // the same value, but an `attr()`'s now (CSS Values 5, 8.7.2)
        if (isCustom(field) && !run.tainted && taintedIn(a, field)) {
          run.tainted = true;
        }
        continue;
      }
      let current = drawnNow(field, run);
      if (field === 'mask') current = maskFrom(list.properties, current, to);
      const delay = item(list.delays, index);
      const duration = Math.max(0, item(list.durations, index));
      const easing = item(list.easings, index);
      // whatever comes of it, this one is cancelled (CSS Transitions 1, 3)
      this._cancelled(el, pseudo, run);
      const steps = halfSteps(field, (half) => {
        const run = running.get(half);
        return run ? drawnNow(half, run) : fieldOf(wasNow(), half);
      });
      if (
        same(current, to) ||
        ((steps || mix(field, current, to) === undefined) &&
          item(list.behaviors, index) !== 'allow-discrete')
      ) {
        running.delete(field);
        continue;
      }
      const names =
        field === 'passive' || field === 'passiveInherited'
          ? run.names
          : (namesOf(field, index, current, to) ?? run.names);
      if (same(run.back, to)) {
        // back where it came from: as much of a whole one as it had come
        const done = ease(
          run.easing,
          run.duration > 0
            ? Math.min(1, Math.max(0, (now - run.start) / run.duration))
            : 1,
        );
        const shortening = Math.min(
          1,
          Math.max(0, Math.abs(done * run.shortening + 1 - run.shortening)),
        );
        running.set(field, {
          ...this._made(),
          serial: ++transitSeq,
          generation: (generation ||= ++transitGenerations),
          property: names[0] ?? run.property,
          names,
          created: now,
          start: now + (delay < 0 ? delay * shortening : delay),
          duration: duration * shortening,
          easing,
          from: current,
          to,
          back: run.to,
          shortening,
          ...(steps ? { discrete: true } : null),
          syntax: run.syntax,
          inherits: run.inherits,
          ...(run.tainted || taintedIn(a, field) ? { tainted: true } : null),
        });
      } else {
        running.set(field, {
          ...this._made(),
          serial: ++transitSeq,
          generation: (generation ||= ++transitGenerations),
          property: names[0] ?? run.property,
          names,
          created: now,
          start: now + delay,
          duration,
          easing,
          from: current,
          to,
          back: current,
          shortening: 1,
          ...(steps ? { discrete: true } : null),
          syntax: run.syntax,
          inherits: run.inherits,
          ...(run.tainted || taintedIn(a, field) ? { tainted: true } : null),
        });
      }
    }
    let out: ComputedStyle | null = null;
    let next = Infinity;
    let inherits = false;
    let willChange = 0;
    let custom: Map<string, TransitionedValue> | null = null;
    for (const [field, run] of running) {
      // waiting for its paint it has not begun, and owes its
      // `transitionrun` alone (`_seenPending`)
      if (!run.pending) this._seenAt(el, pseudo, run, now);
      else this._seenPending(el, pseudo, run);
      const [begins, ends] = transitSpan(run);
      const over = now >= ends;
      if (over && !run.holds) {
        running.delete(field);
        completed.set(field, run.to);
        continue;
      }
      // the animation's value is over it, and asks for its own frames
      if (animated?.has(field)) continue;
      // what a page gave it to draw, the cascade puts over the style
      // (`transitSamples`)
      if (run.effect !== undefined) {
        if (!over)
          next = Math.min(next, now < begins ? begins : now + FRAME_MS);
        continue;
      }
      // a size running as a `calc-size()` is drawn as one, its keyword and
      // all, which `sized` has
      out ??= copyStyle(
        sized !== after && KEYWORD_SIZES.some((size) => running.has(size))
          ? sized
          : after,
      );
      const value = transitValue(field, run, now);
      if (isCustom(field)) {
        (custom ??= new Map()).set(field, {
          value: value as string | null,
          tainted: !!run.tainted,
        });
      } else {
        const record = out as unknown as Record<string, unknown>;
        const colour = colorFieldsOf(field, value);
        if (colour) Object.assign(record, colour);
        else record[field] = value;
      }
      if (!over) {
        next = Math.min(next, now < run.start ? run.start : now + FRAME_MS);
      }
      inherits ||= isCustom(field)
        ? run.inherits !== false
        : INHERITED_FIELDS.has(field);
      willChange |= willChangeOf(field);
    }
    if (!running.size && !completed.size) {
      if (state) {
        states!.delete(pseudo);
        if (!states!.size) this._transitions.delete(el);
      }
      return after;
    }
    // what is drawn of it is in transition, and what holds it inherits
    // from its after-change style for what a change runs to
    // a custom property's value is its custom properties', over the
    // after-change style's, which the cascade puts in at the animation
    // origin so that what reads it with a `var()` reads it as it runs
    // (`transitionedCustom`)
    if (out && custom) {
      const props = new CustomProps(out.custom);
      for (const [name, { value, tainted }] of custom) {
        props.own.set(name, value);
        if (tainted) props.mark(name, ATTR_TAINT);
      }
      out.custom = props;
      TRANSITIONED_CUSTOM.set(out, custom);
    }
    if (out && inherits) SETTLED.set(out, target);
    if (!state) {
      state = { running, completed, next, inherits };
      if (!states) this._transitions.set(el, (states = new Map()));
      states.set(pseudo, state);
    } else {
      state.next = next;
      state.inherits = inherits;
    }
    this._seenTransits?.add(state);
    // a transition is an animation, and what it runs acts as `will-change`
    // names it (Web Animations 1, 5.6)
    if (out) out.willChange |= willChange;
    if (out) mirrorPositions(out, after);
    return out ?? after;
  }

  /**
   * The CSS transitions under way, each its element, its pseudo-element
   * ('' for the element's own), its run, a key that is its run's, and
   * none past its end: what a page's `getAnimations()` lists as a
   * `CSSTransition` each (CSS Transitions 2, 4).
   */
  cssTransitions(): {
    el: object;
    pseudo: string;
    run: Transit;
    key: number;
    /** The field of the style it runs on, a custom property's name. */
    field: string;
  }[] {
    const out: {
      el: object;
      pseudo: string;
      run: Transit;
      key: number;
      field: string;
    }[] = [];
    const now = this.now;
    for (const [el, states] of this._transitions) {
      for (const [pseudo, state] of states) {
        for (const [field, run] of state.running) {
          if (now >= transitSpan(run)[1] && !run.holds) continue;
          if (!run.names.length) continue;
          out.push({ el, pseudo, run, key: transitKey(run), field });
        }
      }
    }
    return out;
  }

  /** Whether an element has a transition under way, or one run out, of its
   *  own or of a pseudo-element's: its style is its own. */
  transiting(el: object): boolean {
    return this._transitions.has(el);
  }

  /** The transitions of an element's own, or of its `pseudo`'s, by the
   *  field each runs on, as of the last time it was styled — one past its
   *  end among them, where nothing has styled it since — or null where it
   *  has none under way. */
  transitsOf(
    el: object,
    pseudo = '',
  ): ReadonlyMap<string, Readonly<Transit>> | null {
    const running = this._transitions.get(el)?.get(pseudo)?.running;
    return running?.size ? running : null;
  }

  /** What the effects a page's script gave an element's transitions, or a
   *  pseudo-element's, draw now, in their composite order (CSS Transitions
   *  2, 4.1), or null where none does. */
  transitSamples(el: object, pseudo: string): Sample[] | null {
    const running = this._transitions.get(el)?.get(pseudo)?.running;
    let runs: Transit[] | null = null;
    for (const run of running?.values() ?? []) {
      if (run.effect && run.names.length) (runs ??= []).push(run);
    }
    if (!runs) return null;
    runs.sort(
      (a, b) =>
        a.generation - b.generation || (a.property < b.property ? -1 : 1),
    );
    const out: Sample[] = [];
    for (const run of runs) {
      const local = run.pending ? 0 : this.now - run.created;
      const page = pageProgress(run.effect!, run.effect!.timing, local, false);
      if (page.progress === null) continue;
      out.push({
        ...page.sample,
        progress: page.progress,
        forwards: true,
        left: 0,
        ...(page.before ? { before: true } : {}),
      });
    }
    return out.length ? out : null;
  }

  /** A page gave a CSS transition another effect, or set its own effect's
   *  keyframes (`Transit.effect`): undefined for its own two ends again.
   *  The element it is on, or null where no transition under way has the
   *  key. */
  effectTransition(
    key: number,
    effect: PageEffect | null | undefined,
  ): object | null {
    for (const [el, states] of this._transitions) {
      for (const state of states.values()) {
        for (const run of state.running.values()) {
          if (TRANSIT_KEYS.get(run) !== key) continue;
          for (const one of [
            run,
            ...alongWith(state.running, run).map(([, other]) => other),
          ]) {
            if (effect === undefined) delete one.effect;
            else one.effect = effect;
          }
          state.next = 0;
          this._sought.add(el);
          return el;
        }
      }
    }
    return null;
  }

  /** An element's transitions, or a pseudo-element's, are over: it is not
   *  displayed. */
  dropTransitions(el: object, pseudo: string): void {
    const states = this._transitions.get(el);
    const state = states?.get(pseudo);
    if (!states || !state) return;
    for (const run of state.running.values()) this._cancelled(el, pseudo, run);
    states.delete(pseudo);
    if (!states.size) this._transitions.delete(el);
  }

  /**
   * A transition sampled at `now`: the events its phase moving since it
   * was last sampled owes (CSS Transitions 2, 6.1) — `transitionrun` as it
   * is first seen, `transitionstart` past its delay, `transitionend` at its
   * end, each with the elapsed time the interval it crossed gives, and
   * `transitionend` or `transitionstart` again where a seek took it back.
   */
  private _seenAt(el: object, pseudo: string, run: Transit, now: number): void {
    const was = this._phases.get(run);
    const [starts, ends] = transitSpan(run);
    const phase: TransitPhase =
      now < starts ? 'before' : now < ends ? 'active' : 'after';
    if (was === phase) return;
    this._phases.set(run, phase);
    const delay = starts - run.created;
    const end = ends - starts;
    const begin = Math.max(Math.min(-delay, end), 0);
    const owe = (type: CssEventRecord['type'], elapsed: number, at: number) =>
      this._owe(el, pseudo, run, type, elapsed, at);
    if (was === undefined) owe('transitionrun', begin, run.created);
    const from = was === undefined ? 0 : PHASE_RANK[was];
    const to = PHASE_RANK[phase];
    if (to > from) {
      if (from < 1 && to >= 1) owe('transitionstart', begin, starts);
      if (to === 2) owe('transitionend', end, ends);
    } else if (to < from) {
      // taken back by a seek
      if (from === 2 && to === 1) owe('transitionstart', end, now);
      else if (from === 2) {
        owe('transitionstart', end, now);
        owe('transitionend', begin, now);
      } else owe('transitionend', begin, now);
    }
  }

  /**
   * A transition seen while it waits for the paint that starts it
   * (`startsAtPaint`): `transitionrun`, as it is first seen, which CSS
   * Transitions 2 owes as one goes from idle to pending (5.1, 6.1), and
   * nothing more until it begins. It is taken for one in its before phase
   * from then on, so `_seenAt` owes its `transitionstart` once it begins,
   * and `_cancelled` a `transitioncancel` where it never does.
   */
  private _seenPending(el: object, pseudo: string, run: Transit): void {
    if (this._phases.has(run)) return;
    this._phases.set(run, 'before');
    const delay = run.start - run.created;
    const elapsed = Math.max(Math.min(-delay, run.duration), 0);
    this._owe(el, pseudo, run, 'transitionrun', elapsed, run.created);
  }

  /** A transition's event owed, one for each longhand it is of. */
  private _owe(
    el: object,
    pseudo: string,
    run: Transit,
    type: CssEventRecord['type'],
    elapsed: number,
    at: number,
  ): void {
    for (const name of run.names) {
      this._cssEvents.push({
        el,
        pseudo,
        type,
        name,
        elapsed,
        key: transitKey(run),
        at,
      });
    }
    if (run.names.length) this.onCssEvent?.();
  }

  /** A transition cancelled before its end: `transitioncancel`, with the
   *  active time it had come to (CSS Transitions 2, 6.1), where the page
   *  heard it run and has not heard it end. */
  private _cancelled(el: object, pseudo: string, run: Transit): void {
    const was = this._phases.get(run);
    if (was === undefined || was === 'after') return;
    // one whose time was up is over and not cancelled, whatever found it so:
    // a dialog's fade that kept it displayed takes its box at its end
    if (!run.pending && this.now >= transitSpan(run)[1]) {
      this._seenAt(el, pseudo, run, this.now);
      return;
    }
    this._phases.set(run, 'after');
    this._owe(
      el,
      pseudo,
      run,
      'transitioncancel',
      Math.max(0, Math.min(this.now - run.start, run.duration)),
      this.now,
    );
  }

  /** The transitions and animations of the elements `styled` does not
   *  hold are over, cancelled: they are out of the document (CSS
   *  Transitions 1, 3; CSS Animations 1, 3). */
  endOutside(
    styled: ReadonlyMap<object, unknown>,
    skipped: (el: object) => boolean = NONE_SKIPPED,
  ): void {
    for (const [el, targets] of this._targets) {
      if (styled.has(el) || skipped(el)) continue;
      for (const [pseudo, target] of targets) {
        for (const run of target.running) {
          if (run) this._animationCancelled(el, pseudo, run);
        }
      }
      this._targets.delete(el);
    }
    for (const [el, states] of this._transitions) {
      if (styled.has(el) || skipped(el)) continue;
      for (const [pseudo, state] of states) {
        for (const run of state.running.values()) {
          this._cancelled(el, pseudo, run);
        }
      }
      this._transitions.delete(el);
    }
  }

  /**
   * A CSS animation's run sampled at `time`, from its start: the events
   * its phase or its iteration moving since it was last sampled owes (CSS
   * Animations 1, 4.2) — `animationstart` into its active phase,
   * `animationiteration` into another iteration, `animationend` out of it
   * at its end, and the other way where it was taken back — with the
   * elapsed time the interval it crossed gives. On a scroll's timeline
   * (`scrolled`) its times are percentages of the timeline, which is a
   * hundred seconds long as a page hears it, as in Blink, and every event
   * is due now, at the frame that sampled it; at the timeline's boundary
   * (`boundary`) its end is in its active phase, as the effect's is.
   */
  private _animationAt(
    el: object,
    pseudo: string,
    run: Running,
    timing: Timing,
    time: number,
    scrolled = false,
    boundary = false,
  ): void {
    const { duration, delay, iterations } = timing;
    const active =
      duration === 0 || iterations === 0 ? 0 : duration * iterations;
    const end = Math.max(delay + active + (timing.endDelay ?? 0), 0);
    const beforeActive = Math.max(Math.min(delay, end), 0);
    const activeAfter = Math.max(Math.min(delay + active, end), 0);
    const phase: TransitPhase =
      time < beforeActive
        ? 'before'
        : time >= activeAfter && !(boundary && time === activeAfter)
          ? 'after'
          : 'active';
    const iteration =
      phase === 'active' && duration > 0
        ? Math.max(
            0,
            Math.min(
              Math.floor((time - delay) / duration),
              Math.ceil(iterations) - 1,
            ),
          )
        : 0;
    const scale = scrolled ? 1000 : 1;
    const was = this._runPhases.get(run);
    this._runPhases.set(run, { phase, iteration, delay, active, time, scale });
    if (was?.phase === phase && was.iteration === iteration) return;
    const begin = Math.max(Math.min(-delay, active), 0);
    const finish = Math.max(Math.min(end - delay, active), 0);
    // where on the timeline its time was nought, which places each event
    // where it was due
    const origin = this.now - time;
    const owe = (
      type: CssEventRecord['type'],
      elapsed: number,
      due: number,
    ) => {
      this._cssEvents.push({
        el,
        pseudo,
        type,
        name: run.name,
        elapsed: elapsed * scale,
        key: runKey(run),
        at: scrolled ? this.now : due,
      });
      this.onCssEvent?.();
    };
    const from = was ? PHASE_RANK[was.phase] : 0;
    const to = PHASE_RANK[phase];
    if (to > from) {
      if (from < 1) owe('animationstart', begin, origin + beforeActive);
      if (to === 2) {
        owe('animationend', finish, origin + activeAfter);
        // only a run drawn in its active phase is held at its end: one
        // that comes to be past it without having been, as one made with
        // a delay as negative as its length is, was never drawn filled
        if (this.holdsEnds && !scrolled && from === 1)
          this._endsHeld.set(run, { el, pseudo });
      }
    } else if (to < from) {
      // taken back
      this._endsHeld.delete(run);
      if (from === 2) owe('animationstart', finish, this.now);
      if (to === 0) owe('animationend', begin, this.now);
    } else if (phase === 'active' && was && was.iteration !== iteration) {
      owe(
        'animationiteration',
        iteration * duration,
        origin + delay + iteration * duration,
      );
    }
  }

  /** A CSS animation's run cancelled before its end — no longer named, or
   *  its element not displayed: `animationcancel`, with the active time it
   *  had come to, where it had started and not ended (CSS Animations 2,
   *  4.2). */
  private _animationCancelled(el: object, pseudo: string, run: Running): void {
    this._endsHeld.delete(run);
    const was = this._runPhases.get(run);
    if (!was) {
      // no frame has had it in a phase: its element hears nothing of it,
      // and its object, which a page may hold, that it is cancelled
      if (!this.eventsHeard?.()) return;
      this._cssEvents.push({
        el,
        pseudo,
        type: 'cancelled',
        name: run.name,
        key: runKey(run),
        at: this.now,
        elapsed: 0,
      });
      this.onCssEvent?.();
      return;
    }
    if (was.phase === 'after') return;
    this._runPhases.delete(run);
    // where the clock has it now, or where the scroll last had it
    const time =
      was.scale === 1 ? (run.hold ?? this.now - run.start) : was.time;
    this._cssEvents.push({
      el,
      pseudo,
      // one whose time was up is over, and not cancelled
      type: time - was.delay >= was.active ? 'animationend' : 'animationcancel',
      name: run.name,
      key: runKey(run),
      at: this.now,
      elapsed: Math.max(0, Math.min(time - was.delay, was.active)) * was.scale,
    });
    this.onCssEvent?.();
  }

  /** What a transition made now is besides its timing: one that waits for
   *  the paint that first shows it, where this starts there. */
  private _made(): { pending?: boolean } {
    if (!this.startsAtPaint) return {};
    this.pendingSince = Math.min(this.pendingSince, this.now);
    return { pending: true };
  }

  /** Whether a transition waits for its paint: one in its delay has no
   *  frame of its own before its start to start it where no paint comes
   *  (`pendingSince`). */
  transitPending(): boolean {
    for (const states of this._transitions.values()) {
      for (const state of states.values()) {
        for (const run of state.running.values()) if (run.pending) return true;
      }
    }
    return false;
  }

  /** `startPending` for one element's animations alone: one no paint
   *  will show, in a subtree `content-visibility` skips. */
  startPendingOf(el: object, now: number): void {
    for (const target of this._targets.get(el)?.values() ?? []) {
      for (const run of target.running) {
        if (!run?.pending) continue;
        run.start = now - (run.hold ?? 0);
        run.hold = null;
        run.pending = false;
      }
    }
  }

  /**
   * The paint that first shows the animations and transitions made since
   * the last has happened, at `now`: each that waits for it
   * (`startsAtPaint`) starts then — an animation from where it is held,
   * which is its start unless a page sought it, and a transition made then
   * with its delay to run. Whether any did.
   */
  startPending(now: number): boolean {
    let any = false;
    for (const targets of this._targets.values()) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run?.pending) continue;
          run.start = now - (run.hold ?? 0);
          run.hold = null;
          run.pending = false;
          any = true;
          // one that changes nothing anyone sees had no frame to come while
          // it waited (`pace`): its first is due now, which tells its
          // `animationstart` and works out when the next is — and so is
          // one paced to the end of its iteration (`iterationEdge`) where a
          // page hears what it tells, which is told of a frame
          if (target.next === Infinity || this.eventsHeard?.()) {
            target.next = Math.min(target.next, now);
          }
        }
      }
    }
    for (const [el, states] of this._transitions) {
      for (const [pseudo, state] of states) {
        for (const run of state.running.values()) {
          if (!run.pending) continue;
          beginAt(run, now);
          run.pending = false;
          any = true;
          // past its delay already, it owes its `transitionstart` now: its
          // next frame is as far off as its value holds, which for one
          // stepped at its start, or run discretely, is all of its time
          if (now < transitSpan(run)[1]) this._seenAt(el, pseudo, run, now);
        }
      }
    }
    // they start now, which is later than the style they were made in: read
    // by that, one had not begun yet, and its time was below 0
    if (any && this.now < now) this.now = now;
    this.pendingSince = Infinity;
    return any;
  }

  /** The `animationend`s of the ends held for them (`holdsEnds`) are being
   *  told: each animation leaves its element as it would have at its end,
   *  from the next frame, which restyles it. Whether any was held. */
  releaseEnds(): boolean {
    if (!this._endsHeld.size) return false;
    for (const { el, pseudo } of this._endsHeld.values()) {
      const target = this._targets.get(el)?.get(pseudo);
      if (target) target.next = 0;
    }
    this._endsHeld.clear();
    return true;
  }

  /** The transition events owed since this was last asked, in order. */
  takeCssEvents(): CssEventRecord[] {
    const out = this._cssEvents;
    this._cssEvents = [];
    return out;
  }

  /**
   * A page set where a CSS animation's time is (`CSSAnimation`'s
   * `currentTime`): its run is held there where it is paused, and runs
   * from there where it plays, restyled at the next frame. The element it
   * is on, or null where no run under way has the key.
   */
  seekAnimation(
    key: number,
    currentTime: number,
    paused = false,
    overrides = true,
  ): object | null {
    for (const [el, targets] of this._targets) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          // played again after a cancel, it starts over from there
          run.pageCancelled = false;
          run.pageSought = true;
          // a page's `play()`, `pause()`, `reverse()` or start time stands
          // over its `animation-play-state` from then on, and a seek does
          // not (CSS Animations 2, 4.2)
          if (overrides) run.pagePaused = paused;
          // and a time the page gave it starts one that waited for its paint
          const waited = run.pending;
          run.pending = false;
          if (paused || (run.hold !== null && !waited)) run.hold = currentTime;
          else {
            run.hold = null;
            run.start = this.now - (run.trig?.rate ?? 1) * currentTime;
          }
          target.next = 0;
          this._sought.add(el);
          return el;
        }
      }
    }
    return null;
  }

  /**
   * A page's `updateTiming()` on a CSS animation's effect: what it set
   * stands over the longhands from then on (`Running.timing`), and the run
   * is restyled at the next frame. The element it is on, or null where no
   * run under way has the key.
   */
  timeAnimation(key: number, timing: TimingOverride): object | null {
    for (const [el, targets] of this._targets) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          run.timing = { ...run.timing, ...timing };
          this._sought.add(el);
          target.next = 0;
          return el;
        }
      }
    }
    return null;
  }

  /**
   * A page gave a CSS animation another effect (`CSSAnimation.effect`), or
   * its own other frames (`setKeyframes()`): the run draws those from then
   * on, whatever its `@keyframes` come to (CSS Animations 2, 4.2), nothing
   * for null, and its `@keyframes` again for undefined. The element it is
   * on, or null where no run under way has the key.
   */
  effectAnimation(
    key: number,
    effect: PageEffect | null | undefined,
  ): object | null {
    for (const [el, targets] of this._targets) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          if (effect === undefined) delete run.effect;
          else run.effect = effect;
          this._sought.add(el);
          target.next = 0;
          return el;
        }
      }
    }
    return null;
  }

  /**
   * A page's `rangeStart` or `rangeEnd` on a CSS animation: it stands over
   * that end of its `animation-range` from then on (CSS Animations 2,
   * 4.2; `Running.range`), and the run is restyled at the next frame. The
   * element it is on, or null where no run under way has the key.
   */
  rangeAnimation(key: number, end: boolean, edge: RangeEdge): object | null {
    for (const [el, targets] of this._targets) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          run.range = { ...run.range, [end ? 'end' : 'start']: edge };
          this._sought.add(el);
          target.next = 0;
          return el;
        }
      }
    }
    return null;
  }

  /**
   * A page did something to a CSS animation on a scroll's timeline
   * (`CSSAnimation`, a seek, `pause()`, `play()`, `playbackRate`): it is
   * held at `time` where `mode` is `hold` — at where its timeline has it,
   * the next time it is sampled, for null — runs from the start time
   * `time` for `start`, and is aligned to its range again for `align`, at
   * `rate` (`ScrollRun`), and is restyled at the next frame. The element
   * it is on, or null where no run under way has the key.
   */
  seekScrolled(
    key: number,
    mode: 'align' | 'start' | 'hold',
    time: number | null,
    rate: number,
    overrides = true,
  ): object | null {
    for (const [el, targets] of this._targets) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          this._sought.add(el);
          run.pageCancelled = false;
          // as `seekAnimation` has it: only what overrides the play state
          if (overrides) run.pagePaused = mode === 'hold';
          run.scroll = {
            hold: mode === 'hold' ? time : null,
            start: mode === 'start' ? time : null,
            rate: Number.isFinite(rate) ? rate : 1,
            at: run.scroll?.at ?? null,
          };
          target.next = 0;
          return el;
        }
      }
    }
    return null;
  }

  /**
   * A page set a CSS animation's `timeline` (CSS Animations 2, 4.2): it
   * runs on that one from then on whatever `animation-timeline` comes to,
   * an `auto` the clock's, and null none: held where it is, as Web
   * Animations 1, 4.4.1 holds an animation that loses its timeline, on the
   * one it had. It is restyled at the next frame. The element it is on, or
   * null where no run under way has the key.
   */
  timelineAnimation(key: number, timeline: TimelineRef | null): object | null {
    for (const [el, targets] of this._targets) {
      for (const target of targets.values()) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          if (timeline === null) {
            run.timeline = run.seenTimeline ?? { kind: 'auto' };
            run.pagePaused = true;
            if (run.scroll) run.scroll.hold ??= run.scroll.at;
          } else run.timeline = timeline;
          this._sought.add(el);
          target.next = 0;
          return el;
        }
      }
    }
    return null;
  }

  /** A page cancelled a CSS animation (`CSSAnimation.cancel()`):
   *  `animationcancel`, and it draws nothing until the style names it
   *  again. The element it is on, or null. */
  cancelAnimation(key: number): object | null {
    for (const [el, targets] of this._targets) {
      for (const [pseudo, target] of targets) {
        for (const run of target.running) {
          if (!run || RUN_KEYS.get(run) !== key) continue;
          this._animationCancelled(el, pseudo, run);
          this._sought.add(el);
          run.pageCancelled = true;
          target.next = 0;
          return el;
        }
      }
    }
    return null;
  }

  /** A page cancelled a CSS transition (`CSSTransition.cancel()`):
   *  `transitioncancel`, and the property is at its end value. The element
   *  it is on, or null. */
  cancelTransition(key: number): object | null {
    for (const [el, states] of this._transitions) {
      for (const [pseudo, state] of states) {
        for (const [field, run] of state.running) {
          if (TRANSIT_KEYS.get(run) !== key) continue;
          this._cancelled(el, pseudo, run);
          state.running.delete(field);
          state.completed.set(field, run.to);
          for (const [other, along] of alongWith(state.running, run)) {
            state.running.delete(other);
            state.completed.set(other, along.to);
          }
          state.next = 0;
          const kept = this._cancelledTransits;
          kept.set(key, { el, pseudo, field, run });
          if (kept.size > CANCELLED_KEPT)
            kept.delete(kept.keys().next().value!);
          return el;
        }
      }
    }
    return null;
  }

  /** Whether an element has a CSS animation on the clock, of its own or
   *  of a pseudo-element's, rather than on a scroll's timeline. */
  animatesOnClock(el: object): boolean {
    const targets = this._targets.get(el);
    if (!targets) return false;
    for (const target of targets.values()) if (target.clocked) return true;
    return false;
  }

  /**
   * A page set where a transition's time is (`CSSTransition.currentTime`):
   * it is made again, its key, phase and everything else kept, as made
   * `currentTime` ago, and is restyled at the next frame. The element it
   * is on, or null where no transition under way has the key.
   */
  seekTransition(
    key: number,
    currentTime: number,
    holds = false,
  ): object | null {
    for (const [el, states] of this._transitions) {
      for (const state of states.values()) {
        for (const [field, run] of state.running) {
          if (TRANSIT_KEYS.get(run) !== key) continue;
          const created = this.now - currentTime;
          // the `transitionrun` it owes still, from when it was seen
          // pending (`_seenPending`), is due where the seek made it, so
          // it comes before the `transitionstart` the seek owes
          for (const e of this._cssEvents) {
            if (e.key === key && e.type === 'transitionrun') e.at = created;
          }
          const moved: Transit = {
            ...run,
            created,
            start: created + (run.start - run.created),
            pending: false,
            holds,
          };
          TRANSIT_KEYS.set(moved, key);
          const phase = this._phases.get(run);
          if (phase) this._phases.set(moved, phase);
          for (const [other, along] of alongWith(state.running, run)) {
            state.running.set(other, {
              ...along,
              created,
              start: moved.start,
              pending: false,
              holds,
            });
          }
          state.running.set(field, moved);
          state.next = 0;
          // which a read asks for before the next frame (`sought`)
          this._sought.add(el);
          return el;
        }
      }
    }
    // one the page cancelled, which its `play()` runs again from where the
    // seek has it (CSS Transitions 2, 6.1): a run of its own phase, which
    // owes `transitionrun` again, where its property has none now
    const cancelled = this._cancelledTransits.get(key);
    const states = cancelled && this._transitions.get(cancelled.el);
    const state = states?.get(cancelled!.pseudo);
    if (!cancelled || !state || state.running.has(cancelled.field)) return null;
    this._cancelledTransits.delete(key);
    const { run, field, el } = cancelled;
    const created = this.now - currentTime;
    const moved: Transit = {
      ...run,
      created,
      start: created + (run.start - run.created),
      pending: false,
      holds,
    };
    TRANSIT_KEYS.set(moved, key);
    state.running.set(field, moved);
    state.completed.delete(field);
    state.next = 0;
    this._sought.add(el);
    return el;
  }
}

/** How many transitions a page cancelled a timeline keeps for a `play()`
 *  to take up again (`cancelTransition`). */
const CANCELLED_KEPT = 64;

/** Whether two `animation-timeline` entries name one timeline, as two
 *  styles computed apart hold it. */
function sameRef(a: TimelineRef, b: TimelineRef): boolean {
  // a page's holds an element, which is no JSON
  if (a.kind === 'source' || a.kind === 'subject') {
    return (
      a.kind === b.kind &&
      a.axis === (b as typeof a).axis &&
      (a.kind === 'source'
        ? a.source === (b as typeof a).source
        : a.subject === (b as { subject: object }).subject)
    );
  }
  if (b.kind === 'source' || b.kind === 'subject') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A `@keyframes` with its frames at timeline offsets placed in the
 * iteration, where `place` puts each — outside 0 to 1 where it is outside
 * the animation's range — and the rule as it is where it has none. Kept by
 * the rule and where its frames came to, so a timeline that has not moved
 * finds the rule it made, and the tracks made of it.
 */
function placedRule(
  rule: KeyframesRule,
  place: (range: { name: string; pct: number }) => number,
): KeyframesRule {
  if (!rule.frames.some((f) => f.ranges)) return rule;
  const placed = rule.frames.map((f) =>
    f.ranges ? [...f.offsets, ...f.ranges.map(place)] : f.offsets,
  );
  const key = placed.map((o) => o.join(',')).join(';');
  const kept = PLACED.get(rule);
  if (kept?.key === key) return kept.rule;
  const out: KeyframesRule = {
    ...rule,
    frames: rule.frames.map((f, i) =>
      f.ranges ? { ...f, offsets: placed[i] } : f,
    ),
  };
  PLACED.set(rule, { key, rule: out });
  return out;
}

const PLACED = new WeakMap<
  KeyframesRule,
  { key: string; rule: KeyframesRule }
>();

/** Whether a `@keyframes` sets a property that is inherited — a custom
 *  property is — so that what the element holds changes with it. */
export function animatesInherited(rule: KeyframesRule): boolean {
  let inherits = INHERITS.get(rule);
  if (inherits === undefined) {
    inherits = false;
    for (const prop of tracksOf(rule).keys()) {
      if (prop.startsWith('--') || isInherited(prop)) {
        inherits = true;
        break;
      }
    }
    INHERITS.set(rule, inherits);
  }
  return inherits;
}

const INHERITS = new WeakMap<KeyframesRule, boolean>();

/** A property's transition under way (CSS Transitions 1, 3), on one field
 *  of the computed style. Never changed once made: a change to one under
 *  way makes another. */
export interface Transit {
  /** Which it is, the same in a fork: no other transition has it. */
  serial: number;
  /** Which style change made it: those of one are listed by name. */
  generation: number;
  /** The longhand it is of, as a `CSSTransition` names it. */
  property: string;
  /** The longhands it is told of, one event each (`longhandsOfChange`): none
   *  for one of a field another transition tells of, which no page sees. */
  names: readonly string[];
  /** When it was made, on the timeline: its delay runs from here. */
  created: number;
  /** When it starts, its delay out, on the timeline. */
  start: number;
  /** From its start to its end, in milliseconds. */
  duration: number;
  easing: Easing;
  from: unknown;
  to: unknown;
  /** Its reversing-adjusted start value: where one that turns back the way
   *  it came is going. */
  back: unknown;
  /** Its reversing shortening factor: how much of a whole one that turned
   *  back runs. */
  shortening: number;
  /** Whether it is new and waits for the paint that first shows it
   *  (`AnimationTimeline.startsAtPaint`): until then it has just begun,
   *  wherever the clock is (`beginAt`). */
  pending?: boolean;
  /** For one of a custom property, the syntax it was registered with,
   *  which it runs as, and whether it inherits. */
  syntax?: string;
  inherits?: boolean;
  /** Whether it holds its end once it is over, where a page set its
   *  effect's fill forwards (`seekTransition`): in effect still, and
   *  listed, until a change of the style replaces it. */
  holds?: boolean;
  /** For one of a custom property, whether an end it runs between is
   *  attr()-tainted, which makes what it comes to so all the way (CSS
   *  Values 5, 8.7.2): it reaches no URL, nor an `if()` that chooses one. */
  tainted?: boolean;
  /** Whether it goes over at the half-way point though its field would
   *  interpolate, where the other half of its longhand does not
   *  (`HALVES`), as `allow-discrete` has one run. */
  discrete?: boolean;
  /** The effect a page's script gave it, or the frames it set on its own
   *  (`AnimationTimeline.effectTransition`), which it draws in place of its
   *  own two ends; null where that draws nothing here. It turns back by its
   *  own timing still (CSS Transitions 2, 3.1). */
  effect?: PageEffect | null;
}

/** When a transition's active phase starts and when it is over, on the
 *  timeline: by the effect a page gave it, where it did, and at once where
 *  the page took its effect away. */
export function transitSpan(run: Readonly<Transit>): [number, number] {
  if (run.effect === undefined) return [run.start, run.start + run.duration];
  if (!run.effect) return [run.created, run.created];
  const { delay, endDelay, duration, iterations } = run.effect.timing;
  const active = duration && iterations ? duration * iterations : 0;
  return [
    run.created + delay,
    run.created + Math.max(0, delay + active + endDelay),
  ];
}

let transitSeq = 0;
let transitGenerations = 0;

/**
 * The fields that are halves of one longhand, each by the other: a
 * transition runs on a longhand (CSS Transitions 1, 2), so where one half
 * does not interpolate neither does the other. `contain-intrinsic-width`
 * is a length and whether it is `auto` (CSS Sizing 4, 5.1), and from `auto
 * 10px` to `20px` its length ran while `auto` went over at once, where
 * every browser runs nothing, or under `allow-discrete` goes over whole at
 * the half-way point (WPT's contain-intrinsic-size-interpolation). A gap
 * is a length and whether it is `normal` (CSS Box Alignment 3, 8.1), and
 * from `normal` to `20px` its length ran from nothing while `normal` went
 * over at once, `6px` at 0.3 where it is `20px` (WPT's css-align
 * row-gap-interpolation and column-gap-interpolation). A line height and a
 * tab size are each a number and whether it is of pixels, and from `4` to
 * `14px` a line ran through 7px (WPT's line-height-interpolation,
 * tab-size-interpolation).
 */
const HALVES: Readonly<Record<string, readonly string[]>> = {
  // a size, and the `stretch()` it was written as
  width: ['widthSize'],
  height: ['heightSize'],
  minWidth: ['minWidthSize'],
  minHeight: ['minHeightSize'],
  maxWidth: ['maxWidthSize'],
  maxHeight: ['maxHeightSize'],
  flexBasis: ['flexBasisSize'],
  containIntrinsicWidth: ['containIntrinsicAutoWidth'],
  containIntrinsicAutoWidth: ['containIntrinsicWidth'],
  containIntrinsicHeight: ['containIntrinsicAutoHeight'],
  containIntrinsicAutoHeight: ['containIntrinsicHeight'],
  rowGap: ['rowGapNormal'],
  rowGapNormal: ['rowGap'],
  columnGap: ['columnGapNormal'],
  columnGapNormal: ['columnGap'],
  // a length, and whether it is `hanging` and of `each-line` (CSS Text 3,
  // 7.1)
  textIndent: ['textIndentHanging', 'textIndentEachLine'],
  textIndentHanging: ['textIndent', 'textIndentEachLine'],
  textIndentEachLine: ['textIndent', 'textIndentHanging'],
  // a number, and whether it is of pixels
  lineHeight: ['lineHeightIsLength'],
  lineHeightIsLength: ['lineHeight'],
  tabSize: ['tabSizeIsLength'],
  tabSizeIsLength: ['tabSize'],
};

/** Those of them that are a keyword's or a unit's: whether the value has it,
 *  which two values have to agree on to add (`addsOnto`). */
const KEYWORD_HALVES: ReadonlySet<string> = new Set([
  'lineHeightIsLength',
  'tabSizeIsLength',
  'containIntrinsicAutoWidth',
  'containIntrinsicAutoHeight',
  'rowGapNormal',
  'columnGapNormal',
  'textIndentHanging',
  'textIndentEachLine',
]);

/**
 * Whether a frame of a property adds onto what is under it, each `fields`'
 * value of it at a time: not where a keyword of the property is in one of
 * them alone, whose values do not add, and the frame replaces (Web
 * Animations 1, 5.3.4). `50px hanging` added onto `250px` was `300px
 * hanging` (WPT's text-indent-composition).
 */
export function addsOnto(
  fields: readonly string[],
  under: (field: string) => unknown,
  frame: Record<string, unknown>,
): boolean {
  return fields.every(
    (field) => !KEYWORD_HALVES.has(field) || under(field) === frame[field],
  );
}

/** The transitions made with `run` that no page sees (`Transit.names`):
 *  what a page does to the one it sees is done to them. */
function alongWith(
  running: ReadonlyMap<string, Transit>,
  run: Transit,
): [string, Transit][] {
  return [...running].filter(
    ([, other]) =>
      other !== run &&
      !other.names.length &&
      other.generation === run.generation &&
      other.created === run.created &&
      other.start === run.start,
  );
}

/** Whether a field a transition runs on is a custom property's, which is
 *  its name. */
function isCustom(field: string): boolean {
  return field.charCodeAt(0) === 45 && field.charCodeAt(1) === 45;
}

/** A style's value of a field a transition runs on: a custom property's
 *  text, null where it has none, for one of a custom property. */
function fieldOf(
  style: Record<string, unknown> | null,
  field: string,
): unknown {
  if (!style) return undefined;
  return isCustom(field)
    ? ((style.custom as CustomProps | null)?.get(field) ?? null)
    : colorEnd(style, field);
}

/** Whether a field's value is a number, a flag or a word it already was,
 *  which reads as itself at both ends (`fieldOf`): `currentColor` runs as the
 *  element's colour, and a `null` may stand for another field. */
function unmoved(field: string, now: unknown, was: unknown): boolean {
  if (now !== was) return false;
  return (
    typeof now === 'number' ||
    typeof now === 'boolean' ||
    (typeof now === 'string' && now !== 'currentColor') ||
    (now === null && field !== 'borderRadiusY')
  );
}

/** Whether a field is the keyword `currentColor` in both styles, which is
 *  one computed value whatever the colour each comes to. */
function keptCurrentColor(
  was: Record<string, unknown> | null,
  now: Record<string, unknown>,
  field: string,
): boolean {
  // a gap's rule and a shadow have their colour in them, and are the same
  // with the keyword in it
  if (
    field === 'boxShadow' ||
    field === 'textShadow' ||
    field === 'columnRule' ||
    field === 'rowRule'
  ) {
    return !!was && same(was[field], now[field]);
  }
  return (
    field !== 'color' &&
    was?.[field] === 'currentColor' &&
    now[field] === 'currentColor'
  );
}

/** Whether a style's custom property `field` is attr()-tainted. */
function taintedIn(
  style: Record<string, unknown> | null,
  field: string,
): boolean {
  return !!(style?.custom as CustomProps | null)?.tainted(field);
}

/** What a custom property's transition keeps of its registration. */
function customRun(
  registration: Registration | null,
): Pick<Transit, 'syntax' | 'inherits'> {
  return {
    syntax: registration?.syntax,
    inherits: registration ? registration.inherits : true,
  };
}

/** A custom property's value `q` of the way from `a` to `b`, as its
 *  registered syntax interpolates, or undefined where it does not. */
function mixCustom(
  syntax: string | undefined,
  a: unknown,
  b: unknown,
  q: number,
): unknown {
  if (!syntax || typeof a !== 'string' || typeof b !== 'string') {
    return undefined;
  }
  if (!mixesRegistered(syntax)) return undefined;
  if (q === 0 || a === b) return a;
  if (q === 1) return b;
  return mixRegistered(syntax, a, b, q) ?? undefined;
}

/** A custom property's value as a transition set it, and whether it is
 *  attr()-tainted: as an end it runs between was (CSS Values 5, 8.7.2). */
export interface TransitionedValue {
  /** Null where it has no value, its guaranteed-invalid value: an end of
   *  a discrete transition that was one. */
  value: string | null;
  tainted: boolean;
}

/** The custom properties a transition set in a style, by name. */
const TRANSITIONED_CUSTOM = new WeakMap<
  ComputedStyle,
  Map<string, TransitionedValue>
>();

/** The custom properties `style`'s transitions set, by name, or null where
 *  they set none: a style whose other properties read one with a `var()`
 *  is computed again with them, which only the cascade can. */
/** What is noted of a style in transition, noted of `to` as well: the
 *  style the cascade computed again in its place (`transitionedCustom`). */
export function transferTransitioned(
  from: ComputedStyle,
  to: ComputedStyle,
): void {
  const custom = TRANSITIONED_CUSTOM.get(from);
  if (custom) TRANSITIONED_CUSTOM.set(to, custom);
  const settled = SETTLED.get(from);
  if (settled) SETTLED.set(to, settled);
}

export function transitionedCustom(
  style: ComputedStyle,
): ReadonlyMap<string, TransitionedValue> | null {
  return TRANSITIONED_CUSTOM.get(style) ?? null;
}

/** Where a transition is (Web Animations 1, 4.5.10, an effect's phase):
 *  in its delay, under way, or at its end. */
type TransitPhase = 'before' | 'active' | 'after';

const PHASE_RANK: Record<TransitPhase, number> = {
  before: 0,
  active: 1,
  after: 2,
};

/** A CSS transition event owed the page (CSS Transitions 2, 6.1): its
 *  element and pseudo-element, its type, the longhand and the elapsed
 *  time, in milliseconds. */
export interface CssEventRecord {
  el: object;
  pseudo: string;
  type:
    | 'transitionrun'
    | 'transitionstart'
    | 'transitionend'
    | 'transitioncancel'
    | 'animationstart'
    | 'animationiteration'
    | 'animationend'
    | 'animationcancel'
    // no CSS event: what the animation's object alone hears, as `cancel`
    | 'cancelled';
  /** The longhand a transition is of, or an animation's name. */
  name: string;
  elapsed: number;
  /** Its run's key, which `getAnimations()` knows its object by. */
  key: number;
  /** When on the timeline it was due, which orders the events of a frame
   *  (Web Animations 1, 4.4.18, "update animations and send events"). */
  at: number;
}

/** An element's transitions, or a pseudo-element's, by field. */
interface Transiting {
  running: Map<string, Transit>;
  /** The end of each that ran out, while the style is still at it. */
  completed: Map<string, unknown>;
  /** When it next changes: a frame from now while one runs, the end of a
   *  delay before one starts, never where none runs. */
  next: number;
  /** Whether one runs on an inherited property, which reaches what the
   *  element holds. */
  inherits: boolean;
}

const INHERITED_FIELDS = new Set<string>(INHERITED);

/** The clock of an element's script animations, or a pseudo-element's. */
interface ScriptTarget {
  /** When they next change: a frame from now while one is under way, the
   *  end of a delay before one starts, never where each holds — and 0,
   *  the next frame, where a script changed one. */
  next: number;
  /** When one waiting out its delay starts (`ScriptSampling.timed`). */
  timed: number;
  /** Whether one sets an inherited property. */
  inherits: boolean;
}

/** A list's entry for a transition at `index`, the list repeated to the
 *  length of `transition-property` (CSS Transitions 1, 2). */
function item<T>(list: readonly T[], index: number): T {
  return list[index % list.length];
}

/**
 * The fields a style's transitions run on, each with the index of the
 * transition in its lists: those of each property `transition-property`
 * names, every one for `all` (`transitionableFields`), the last naming of
 * a property winning (CSS Transitions 1, 2.1). A field whose transition
 * has no length — no duration and a delay that is none or negative — is
 * none. Kept by the list.
 */
function transitionFields(
  list: Transitions,
  /** The element's, which a logical property's fields are found by (CSS
   *  Logical Properties 1, 4); horizontal and left to right where none is
   *  given, as for `display`, which no logical property is. */
  writing?: ComputedStyle,
): ReadonlyMap<string, number> {
  let fields = TRANSITION_FIELDS.get(list);
  if (fields) return fields;
  // a list that names a logical property runs on other fields in another
  // writing mode, so it is kept by that as well, and never by the list
  const logical = list.properties.some(isLogicalProperty);
  const rtl = writing?.direction === 'rtl';
  const mode = writing?.writingMode ?? 'horizontal-tb';
  // and by what the lists say, for the longhands each element's cascade
  // puts together again
  const key = `${logical ? `${rtl ? 'rtl' : 'ltr'} ${mode}|` : ''}${list.properties.join(',')}|${list.durations.join(',')}|${list.delays.join(',')}`;
  fields = FIELDS_BY_KEY.get(key);
  if (fields) {
    if (!logical) TRANSITION_FIELDS.set(list, fields);
    return fields;
  }
  const out = new Map<string, number>();
  list.properties.forEach((name, index) => {
    const length =
      Math.max(0, item(list.durations, index)) + item(list.delays, index);
    // a mask's lists are one field, and of two in transition its positions
    // are the one that runs between
    const kept = out.get('mask');
    if (
      kept !== undefined &&
      maskListOf(name) &&
      maskListOf(name) !== 'positions' &&
      maskListOf(list.properties[kept]) === 'positions'
    ) {
      return;
    }
    for (const field of fieldsNamed(name, rtl, mode)) {
      if (length > 0) out.set(field, index);
      else out.delete(field);
    }
  });
  if (!logical) TRANSITION_FIELDS.set(list, out);
  if (FIELDS_BY_KEY.size >= 256) FIELDS_BY_KEY.clear();
  FIELDS_BY_KEY.set(key, out);
  return out;
}

/** The fields a name in `transition-property` is of. */
function fieldsNamed(
  name: string,
  rtl: boolean,
  mode: ComputedStyle['writingMode'],
): Iterable<string> {
  if (name === 'all') return transitionableFields();
  if (isCustom(name)) return [name];
  return (
    physicalNames(name, rtl, mode)?.flatMap(
      (physical) => transitionedFields(physical) ?? [],
    ) ??
    (READ_ALONE.has(name) ? ['fontUnsaidText'] : null) ??
    transitionedFields(name) ??
    passiveFields(name)
  ).filter(
    (f) =>
      !SPACING_PARTS.has(f) &&
      !POSITION_MIRRORS.has(f) &&
      f !== 'interpolateSize',
  );
}

/** Whether a list names a field at all, of whatever length its transition
 *  is: `transitionFields` leaves out those of none. */
function namesField(
  list: Transitions,
  field: string,
  writing: ComputedStyle,
): boolean {
  const rtl = writing.direction === 'rtl';
  return list.properties.some((name) => {
    for (const named of fieldsNamed(name, rtl, writing.writingMode)) {
      if (named === field) return true;
    }
    return false;
  });
}

/** The record a property nothing lays out is an entry of
 *  (`passive-properties.ts`), which runs as any discrete property does. */
function passiveFields(name: string): readonly string[] {
  const passive = PASSIVE[name];
  if (!passive) return [];
  return [passive.inherited ? 'passiveInherited' : 'passive'];
}

/** The property a change between two passive records is of, where it is one
 *  `transition-property` names: the record is one field, and a change of
 *  another entry of it is no transition of this one. Null where it is not. */
function changedEntry(
  list: Transitions,
  from: unknown,
  to: unknown,
): string | null {
  const a = from as Readonly<Record<string, string>>;
  const b = to as Readonly<Record<string, string>>;
  const all = list.properties.includes('all');
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[name] === b[name]) continue;
    if (all || list.properties.includes(name)) return name;
  }
  return null;
}

/** Whether a style's transitions run `display` itself, which only
 *  `allow-discrete` does (CSS Transitions 2, 3.1): what an element whose
 *  `display` comes to `none` is shown through, to the end of the run. */
export function transitionsDisplay(list: Transitions): boolean {
  const index = transitionFields(list).get('display');
  return (
    index !== undefined && item(list.behaviors, index) === 'allow-discrete'
  );
}

/** Whether a style's transitions run `field` allow-discrete for some
 *  time, which holds a discrete value as it was until the run is over (CSS
 *  Transitions 2, 3.1): an `overlay` that holds an element in the top layer
 *  as it leaves, say. */
export function transitionsHold(list: Transitions, field: string): boolean {
  const index = transitionFields(list).get(field);
  return (
    index !== undefined &&
    item(list.behaviors, index) === 'allow-discrete' &&
    Math.max(0, item(list.durations, index)) + item(list.delays, index) > 0
  );
}

const TRANSITION_FIELDS = new WeakMap<Transitions, Map<string, number>>();
const FIELDS_BY_KEY = new Map<string, Map<string, number>>();

/** A transition's value at `t`: where it starts through its delay — a
 *  transition fills backwards (CSS Transitions 1, 3) — and eased between
 *  its two ends after. */
export function transitValue(field: string, run: Transit, t: number): unknown {
  if (t < run.start) return run.from;
  const p = run.duration > 0 ? (t - run.start) / run.duration : 1;
  // one that holds its end is its interpolation there, which for a colour
  // with no legacy end is an `oklab()` (CSS Color 4, 12.4)
  if (p >= 1) {
    return run.holds && !isCustom(field)
      ? (interpolateField(field, run.from, run.to, 1) ?? run.to)
      : run.to;
  }
  const q = ease(run.easing, p);
  if (run.discrete) return discreteField(field, run.from, run.to, q);
  if (isCustom(field)) {
    return (
      mixCustom(run.syntax, run.from, run.to, q) ??
      discreteField(field, run.from, run.to, q)
    );
  }
  return (
    interpolateField(field, run.from, run.to, q) ??
    discreteField(field, run.from, run.to, q)
  );
}

/**
 * What the properties a `@keyframes` sets make of the element it runs on,
 * as `will-change` naming them would: for every property an animation
 * that is current or in effect targets, the element acts as though
 * `will-change` named it (Web Animations 1, 5.6) — so an animation of
 * `opacity` makes a stacking context for as long as it runs, the frames at
 * an opacity of 1 among them, and one of `transform` a containing block as
 * well, from before its delay ends to after its end where it fills
 * forwards. Kept by the rule.
 */
export function animatedWillChange(rule: KeyframesRule): number {
  let bits = WILL_CHANGES.get(rule);
  if (bits === undefined) {
    bits = 0;
    for (const prop of tracksOf(rule).keys()) bits |= willChangeOf(prop);
    WILL_CHANGES.set(rule, bits);
  }
  return bits;
}

const WILL_CHANGES = new WeakMap<KeyframesRule, number>();

/** The fields of the computed style the properties a `@keyframes` sets
 *  decide, for an element of a writing mode and a direction (`tracksFor`).
 *  Kept by the rule, and by those where it names a logical property. */
function fieldsOf(
  rule: KeyframesRule,
  rtl: boolean,
  mode: WritingMode,
): ReadonlySet<string> {
  const logical = namesLogical(rule);
  const key = logical ? `${rtl ? 'rtl' : 'ltr'} ${mode}` : '';
  let kept = FIELDS_OF.get(rule);
  let fields = kept?.get(key);
  if (!fields) {
    const out = new Set<string>();
    for (const prop of tracksFor(rule, rtl, mode).keys()) {
      for (const field of animatedFields(prop) ?? []) out.add(field);
    }
    if (!kept) FIELDS_OF.set(rule, (kept = new Map()));
    kept.set(key, (fields = out));
  }
  return fields;
}

const FIELDS_OF = new WeakMap<
  KeyframesRule,
  Map<string, ReadonlySet<string>>
>();

/** Whether a `@keyframes` sets a logical property. Kept by the rule. */
function namesLogical(rule: KeyframesRule): boolean {
  let logical = NAMES_LOGICAL.get(rule);
  if (logical === undefined) {
    logical = false;
    for (const prop of tracksOf(rule).keys()) {
      if (isLogicalProperty(prop)) logical = true;
    }
    NAMES_LOGICAL.set(rule, logical);
  }
  return logical;
}

const NAMES_LOGICAL = new WeakMap<KeyframesRule, boolean>();

/** Whether a `@keyframes` sets a shorthand that runs as its longhands
 *  (`longhandNames`). Kept by the rule. */
function namesShorthand(rule: KeyframesRule): boolean {
  let shorthand = NAMES_SHORTHAND.get(rule);
  if (shorthand === undefined) {
    shorthand = false;
    for (const prop of tracksOf(rule).keys()) {
      if (longhandNames(prop)) shorthand = true;
    }
    NAMES_SHORTHAND.set(rule, shorthand);
  }
  return shorthand;
}

const NAMES_SHORTHAND = new WeakMap<KeyframesRule, boolean>();

/**
 * A `@keyframes` by the physical properties its frames set, for an element
 * of this writing mode and direction: a logical property's frames are the
 * frames of the physical ones it stands for there (CSS Logical Properties
 * 1, 4; Web Animations 1, 5.3.4), so `block-size` at 0 and `height` at 1
 * are one track of `height` between them, and a later declaration at an
 * offset over an earlier one, of either kind. A frame's values are its
 * style's, which its declarations come to in their order: the logical ones
 * among them resolved as the element's own are (`applyLogical`). A
 * shorthand's are its longhands' in the same way, so each runs by itself —
 * a `background` whose image goes over half-way still runs its colour —
 * and `background` at 0 with `background-position-y` at 1 is one track of
 * that between them. A rule that names neither is its own tracks
 * (`tracksOf`). Kept by the rule and the writing mode.
 */
export function tracksFor(
  rule: KeyframesRule,
  rtl: boolean,
  mode: WritingMode,
): ReadonlyMap<string, readonly TrackFrame[]> {
  const logical = namesLogical(rule);
  if (!logical && !namesShorthand(rule)) return tracksOf(rule);
  const key = logical ? `${rtl ? 'rtl' : 'ltr'} ${mode}` : '';
  let kept = WRITTEN_TRACKS.get(rule);
  const known = kept?.get(key);
  if (known) return known;
  const tracks = new Map<string, TrackFrame[]>();
  for (const frame of rule.frames) {
    const easing = frame.easing === null ? null : parseEasing(frame.easing);
    for (const offset of frame.offsets) {
      for (const declaration of frame.declarations) {
        const given = { offset, declaration, frame, easing };
        for (const prop of physicalNames(declaration.prop, rtl, mode) ?? [
          declaration.prop,
        ]) {
          for (const name of longhandNames(prop) ?? [prop]) {
            addTrackFrame(tracks, name, given, !!rule.script);
          }
        }
      }
    }
  }
  for (const track of tracks.values()) {
    track.sort((a, b) => a.offset - b.offset);
  }
  if (!kept) WRITTEN_TRACKS.set(rule, (kept = new Map()));
  kept.set(key, tracks);
  return tracks;
}

const WRITTEN_TRACKS = new WeakMap<
  KeyframesRule,
  Map<string, ReadonlyMap<string, readonly TrackFrame[]>>
>();

/** Whether a keyframes rule can make what draws nothing draw: it sets
 *  `visibility`, or a custom property a `visibility: var()` may read. */
function showsThrough(rule: KeyframesRule): boolean {
  let shows = SHOWS_THROUGH.get(rule);
  if (shows === undefined) {
    shows = false;
    for (const prop of tracksOf(rule).keys()) {
      if (prop === 'visibility' || prop.startsWith('--')) shows = true;
    }
    SHOWS_THROUGH.set(rule, shows);
  }
  return shows;
}

const SHOWS_THROUGH = new WeakMap<KeyframesRule, boolean>();

/** The fields the animations `samples` are of set — each with an effect at
 *  the timeline's time — or null where there are none. */
export function fieldsAnimatedBy(
  samples: readonly Sample[] | null,
  /** The element's, which a logical property's fields are found by. */
  style: ComputedStyle,
): ReadonlySet<string> | null {
  if (!samples?.length) return null;
  const rtl = style.direction === 'rtl';
  const mode = style.writingMode;
  if (samples.length === 1) return fieldsOf(samples[0].rule, rtl, mode);
  const out = new Set<string>();
  for (const { rule } of samples) {
    for (const f of fieldsOf(rule, rtl, mode)) out.add(f);
  }
  return out;
}

/** The fields of a computed style its animations set, by the style: what a
 *  transition, comparing it as the style before a change, takes for no
 *  change of the element's (`AnimationTimeline.transition`). */
const ANIMATED_FIELDS = new WeakMap<ComputedStyle, ReadonlySet<string>>();

/** A style drawn with an inherited property in transition, to its
 *  after-change style: what the elements it holds have their after-change
 *  styles from (`settledOf`). */
const SETTLED = new WeakMap<ComputedStyle, ComputedStyle>();

/** The after-change style of a style drawn, where a transition of an
 *  inherited property makes the two differ, or one inherited from such a
 *  style does (`noteSettled`); null where they are one. */
export function settledOf(style: ComputedStyle): ComputedStyle | null {
  return SETTLED.get(style) ?? null;
}

/** Notes that `style` is drawn, and `settled` its after-change style. */
export function noteSettled(
  style: ComputedStyle,
  settled: ComputedStyle,
): void {
  if (style !== settled) SETTLED.set(style, settled);
}

/** That `style` is one in which its animations set `fields`. */
export function noteAnimated(
  style: ComputedStyle,
  fields: ReadonlySet<string>,
): void {
  ANIMATED_FIELDS.set(style, fields);
}

/** The fields `style`'s animations set (`noteAnimated`), or null where it
 *  was made with none. */
export function animatedFieldsOf(
  style: ComputedStyle,
): ReadonlySet<string> | null {
  return ANIMATED_FIELDS.get(style) ?? null;
}

/**
 * A CSS animation's timing on a scroll's timeline (Web Animations 2, 4.2,
 * "convert a time-based animation to a proportional animation"): every
 * time a percentage of the timeline, an `auto` duration — 0 — and no delay
 * filling it. A delay a page set as a percentage is that much of the span,
 * and what is left of it is shared out among the parts that are times, as
 * the page's own model has it (`AnimationEffect._norm`).
 */
function proportional(timing: ReturnType<typeof timingAt>, span = 100) {
  const { duration, iterations } = timing;
  const delay = timing.delay;
  const endDelay = timing.endDelay ?? 0;
  const start =
    timing.delayPercent === undefined ? 0 : (span * timing.delayPercent) / 100;
  const finish =
    timing.endDelayPercent === undefined
      ? 0
      : (span * timing.endDelayPercent) / 100;
  const left = span - start - finish;
  const out = { ...timing, delay: start, endDelay: finish };
  delete out.delayPercent;
  delete out.endDelayPercent;
  // `auto` fills the span; a duration of 0s is an iteration of none
  if (timing.auto) {
    out.duration =
      iterations > 0 && iterations !== Infinity && left > 0
        ? left / iterations
        : 0;
    return out;
  }
  const total = Math.max(
    delay +
      (duration === 0 || iterations === 0 ? 0 : duration * iterations) +
      endDelay,
    0,
  );
  if (!(total > 0) || total === Infinity || !(left > 0)) {
    out.duration = 0;
    return out;
  }
  const k = left / total;
  out.delay += delay * k;
  out.endDelay += endDelay * k;
  out.duration = duration * k;
  return out;
}

/** A timing as it is drawn while its end waits to be told (`holdsEnds`):
 *  filling forwards, whatever it fills. */
function filledForwards(timing: Timing): Timing {
  if (timing.fill === 'forwards' || timing.fill === 'both') return timing;
  return { ...timing, fill: timing.fill === 'backwards' ? 'both' : 'forwards' };
}

/** A transition begun at `at`: made then, and started its delay after. */
function beginAt(run: Transit, at: number): void {
  run.start = at + (run.start - run.created);
  run.created = at;
}

/**
 * The time on an animation's own clock its current iteration ends at, the
 * way it plays (`rate`), no further than its active phase goes (`left`, from
 * `time`, as `progressAt` has it): where its next `animationiteration` or
 * its `animationend` is due. Null where it has no length.
 */
function iterationEdge(
  timing: Timing,
  time: number,
  rate: number,
  left: number,
): number | null {
  const { duration, delay, iterations } = timing;
  if (!(duration > 0) || !(iterations > 0)) return null;
  const active = time - delay;
  if (rate > 0) {
    const k = Math.floor(active / duration) + 1;
    return Math.min(delay + k * duration, time + left);
  }
  const k = Math.ceil(active / duration) - 1;
  return delay + Math.max(k * duration, 0);
}
