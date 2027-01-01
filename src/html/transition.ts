// A view transition as `<Html>` draws it (CSS View Transitions 1): what it
// captured of the old state, the elements of the new, and the timeline the
// pseudo-elements it draws them in animate on. The page's realm runs the
// transition's steps (`scripts/dom.ts`), and asks the element to capture
// each state and to end it; the element builds the tree of pseudo-elements
// as boxes in its top layer (`TransitionTree`) and paints each image.

import type { Element } from 'domhandler';
import { shadowRootAround } from './dom.js';
import { AnimationTimeline, type Running } from './css/timeline.js';
import { readIdent } from './css/parse.js';
import { timingAt } from './css/animation.js';
import type { ComputedStyle } from './css/style.js';
import type { Declaration, KeyframesRule } from './css/parse.js';
import { invert, multiply } from './css/transform.js';
import type { Placed } from './css/transform.js';
import { affineOf, projectionIsAffine } from './css/transform3d.js';
import type { Projection } from './css/transform3d.js';
import type { SurfaceLike } from './surfaces.js';

/**
 * Where an element is, as a transition captures it (7.4): its border box's
 * size and the matrix from its corner to the viewport's, both in device
 * pixels — a projection where it is drawn in perspective, which its group's
 * `matrix3d()` carries (`groupTransform`) — and what of its style its group takes (7.8) — writing mode,
 * direction, text orientation, mix-blend-mode and color-scheme, so the
 * group's `inline-size` / `block-size` and the images' logical insets
 * follow the element (WPT `*-root-vertical-writing-mode`,
 * `massive-element-*-of-viewport-*` under `vertical-lr`).
 */
export interface Placement {
  width: number;
  height: number;
  matrix: Placed;
  direction: string;
  writingMode: string;
  textOrientation: string;
  mixBlendMode: string;
  /** Its `backdrop-filter`, computed, as a declaration's value: what its
   *  group draws the page behind it through, and animates from the old
   *  element's to the new one's (CSS View Transitions 1, 7.8). */
  backdropFilter: string;
  /** The element's `color-scheme` as written (`colorSchemeKeywords`). */
  colorScheme: string;
  /** Its used border widths, top, right, bottom and left, in device
   *  pixels: what a group nested in its group is placed inside, and its
   *  `::view-transition-group-children()`'s border (CSS View Transitions 2,
   *  3.3). */
  borders: readonly [number, number, number, number];
  /** Its `border-radius` and `corner-shape`, computed, as declarations:
   *  what its `::view-transition-group-children()` is shaped by. */
  corners: string;
}

/** An element as the old state had it: where it was, and a picture of it
 *  and all it held, with what it drew past its border box (`ink…`, from
 *  the border box's corner). */
export interface OldImage extends Placement {
  surface: SurfaceLike | null;
  /** Painted at the scale its group draws it at, more pixels than its ink
   *  is wide (`_captureSurface`'s `density`). */
  dense?: boolean;
  inkX: number;
  inkY: number;
  inkWidth: number;
  inkHeight: number;
  /** Where its element drew, from its corner, before its own transform:
   *  what the image reaches past its box, where the ink above has room for
   *  the transform as well. Null for the root's. */
  reach?: { x: number; y: number; width: number; height: number } | null;
  /** Whether a frame of another origin is in it, whose pixels no filter
   *  naming an SVG `<filter>` is run over. */
  foreign?: boolean;
}

/** One name of a transition's: its element's image in the old state, and
 *  its element in the new, where each has one. */
export interface TransitionEntry {
  name: string;
  classes: readonly string[];
  old: OldImage | null;
  el: Element | null;
  /** The pseudo-element of `el` it captures, where it captures one and
   *  not the element: a `::backdrop` with a name of its own (CSS View
   *  Transitions 1, 3.5: a pseudo-element participates as an element). */
  pseudo: 'backdrop' | null;
  /** Where the new element was the last time it was laid out. */
  now: Placement | null;
  /** The `@keyframes` its group runs from where its element was, where it
   *  has both (`ViewTransitionRun.keyframes`). */
  anim: string | null;
  /** The name whose group its group nests in, as each state found it (CSS
   *  View Transitions 2, 12.5.4.3), or null for the tree's root. */
  oldParent: string | null;
  newParent: string | null;
  /** The `@keyframes` its group-children runs from its element's old
   *  border and corners, where it holds a group and has both. */
  childrenAnim: string | null;
}

/** Whether two placements of an element say the same of it: what its group
 *  is styled from (`_transitionTree`). */
export function samePlacement(a: Placement, b: Placement): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.matrix.length === b.matrix.length &&
    a.matrix.every((v, i) => v === b.matrix[i]) &&
    a.direction === b.direction &&
    a.writingMode === b.writingMode &&
    a.textOrientation === b.textOrientation &&
    a.mixBlendMode === b.mixBlendMode &&
    a.backdropFilter === b.backdropFilter &&
    a.colorScheme === b.colorScheme &&
    a.borders.every((v, i) => v === b.borders[i]) &&
    a.corners === b.corners
  );
}

/** The name whose group an entry's group nests in: the new state's where it
 *  has one, as the new capture sets it over the old's (12.5.4.4–5). */
export function parentOf(entry: TransitionEntry): string | null {
  return entry.el ? entry.newParent : entry.oldParent;
}

/**
 * A group's matrix made relative to the group it nests in (CSS View
 * Transitions 2, 12.5.4.7): from the corner of the container's
 * `::view-transition-group-children()`'s padding box — the container's
 * border box, moved in by its border's left and top — where it was from the
 * viewport's.
 */
export function nestedMatrix(m: Placed, container: Placement): Placed | null {
  const [, , , l] = container.borders;
  const [top] = container.borders;
  const inner = placedAfter(container.matrix, [1, 0, 0, 1, l, top]);
  const back = invert(inner);
  return back ? placedAfter(back, m) : null;
}

/** A matrix of the plane as a projection, which does what it does. */
function asProjection(m: Placed): Projection {
  if (m.length === 9) return m;
  return [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
}

/** `m` after `n`, either of them a projection: a matrix of the plane where
 *  what they come to divides by the same number everywhere. */
export function placedAfter(m: Placed, n: Placed): Placed {
  if (m.length === 6 && n.length === 6) return multiply(m, n);
  const a = asProjection(m);
  const b = asProjection(n);
  const p: Projection = [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
  return projectionIsAffine(p) ? affineOf(p) : p;
}

/**
 * The name whose group each captured element's group nests in (CSS View
 * Transitions 2, 12.5.4.2–3), by the flat tree: what its
 * `view-transition-group` asks of the participating elements around it —
 * the nearest whose own is not `normal` for `normal` and `contain`, the
 * nearest of all for `nearest`, the one of that name for a name where one
 * is around it, and none for `none`, as Chromium takes it.
 */
export function containingGroups(
  named: readonly {
    name: string;
    el: Element;
    group: string;
    pseudo?: string | null;
  }[],
  parentOf: (el: Element) => Element | null,
): Map<string, string | null> {
  // a pseudo-element is no ancestor of anything: an element's capture is
  // what what it holds nests in, and a `::backdrop` nests where its
  // element would, from the element's parent
  const by = new Map<Element, { name: string; group: string }>();
  for (const n of named) if (!n.pseudo) by.set(n.el, n);
  const out = new Map<string, string | null>();
  for (const { name, el, group } of named) {
    let nearest: string | null = null;
    let containing: string | null = null;
    let named: string | null = null;
    for (let at = parentOf(el); at; at = parentOf(at)) {
      const p = by.get(at);
      if (!p) continue;
      nearest ??= p.name;
      if (containing === null && p.group !== 'normal' && p.group !== 'none') {
        containing = p.name;
      }
      if (named === null && p.name === group) named = p.name;
    }
    out.set(
      name,
      group === 'none'
        ? null
        : group === 'nearest'
          ? nearest
          : group === 'normal' || group === 'contain'
            ? containing
            : (named ?? containing),
    );
  }
  return out;
}

/** How many live transitions draw each element as their new state: one
 *  such is a grouping element whatever its name has come to since (CSS View
 *  Transitions 1, 3.5, an element "captured in a view transition"), so a
 *  `transform-style: preserve-3d` on it is flattened (`preserves3d`). */
const CAPTURED_NEW = new WeakMap<Element, number>();

/** Whether a live view transition draws an element as its new state. */
export function capturedAsNew(el: Element | null | undefined): boolean {
  return !!el && CAPTURED_NEW.has(el);
}

/** A picture of a box, and where its corner is from the box's. */
export interface HeldPicture {
  surface: SurfaceLike;
  inkX: number;
  inkY: number;
}

export class ViewTransitionRun {
  /** The element it was started on (CSS View Transitions 2, 2.2), whose
   *  subtree its names are found in and whose box its tree is hung in; null
   *  for the document's, whose tree is in the top layer. */
  readonly scope: Element | null;
  /** The shadow roots whose rules name what it captures as the document's
   *  do (`startViewTransition()`'s `shadowRoots`). */
  readonly roots: readonly object[];
  constructor(scope: Element | null = null, roots: readonly object[] = []) {
    this.scope = scope;
    this.roots = roots;
  }
  /** Its old state captured and its update not yet done, or its tree
   *  drawn. */
  phase: 'old' | 'live' = 'old';
  /** Its scope as it was captured, all it holds in it, which is drawn in
   *  its place until its new state is (`PaintOptions.held`). */
  shown: HeldPicture | null = null;
  /** The timer for its tree's next frame. */
  timer: unknown = null;
  /** Its names, in the order its groups are drawn: the old state's in
   *  their elements' paint order, the root's first, and then the new
   *  state's the old had not. */
  readonly entries = new Map<string, TransitionEntry>();
  /** What its pseudo-elements animate on: a clock of its own, which the
   *  document's frames do not run. */
  readonly timeline = new AnimationTimeline();
  /** The `@keyframes` it makes for its groups (`Cascade.transitionKeyframes`). */
  readonly keyframes = new Map<string, KeyframesRule>();
  /** How each of its pseudo-elements was last styled, by its key: what
   *  its style under its animations is worked out from again. */
  readonly styled = new Map<
    string,
    {
      part:
        | 'view-transition'
        | 'group'
        | 'group-children'
        | 'image-pair'
        | 'old'
        | 'new';
      name: string;
      classes: readonly string[];
      onlyChild: boolean;
      parent: ComputedStyle;
      dynamic: readonly Declaration[];
    }
  >();
  /** The document in the viewport as its old state was captured, all of
   *  it: what is drawn while its rendering is suppressed (7.4), until its
   *  new state is captured. */
  held: SurfaceLike | null = null;
  /** When its tree was first drawn, on the clock, which its animations
   *  start from. */
  started = 0;
  /** When its pseudo-elements' animations are all over, on the clock:
   *  `Infinity` while one is paused or never ends. */
  endsAt = 0;

  /** Its rendering suppressed no more: the picture held goes. */
  release(): void {
    this.held?.destroy?.();
    this.held = null;
  }

  /** The elements it holds as captured from its going live to its end
   *  (`capturedAsNew`). */
  private _holding: Element[] = [];

  /** Its tree drawn: its new elements held as captured until it ends. */
  goLive(): void {
    this.phase = 'live';
    for (const entry of this.entries.values()) {
      const el = entry.el;
      if (!el || entry.pseudo) continue;
      CAPTURED_NEW.set(el, (CAPTURED_NEW.get(el) ?? 0) + 1);
      this._holding.push(el);
    }
  }

  dispose(): void {
    this.release();
    this.shown?.surface.destroy?.();
    this.shown = null;
    for (const entry of this.entries.values()) {
      entry.old?.surface?.destroy?.();
    }
    for (const el of this._holding) {
      const n = (CAPTURED_NEW.get(el) ?? 1) - 1;
      if (n > 0) CAPTURED_NEW.set(el, n);
      else CAPTURED_NEW.delete(el);
    }
    this._holding = [];
  }
}

/** The name each element captured by `auto` or `match-element` takes, by
 *  its identity (CSS View Transitions 2, 3.1). */
const ELEMENT_NAMES = new WeakMap<object, string>();
/** And each `::backdrop`'s, by its element's: an identity of its own. */
const BACKDROP_NAMES = new WeakMap<object, string>();
let elementNames = 0;

/**
 * The name an element is captured by (CSS View Transitions 1, 3.5; 2, 3.1),
 * or null for none: its `view-transition-name`, its `id` for `auto` where
 * it has one, and a name its identity makes for `match-element` and for
 * `auto` without one — which a rule reaches by its classes or by `*` alone.
 */
export function captureName(
  el: Element,
  style: ComputedStyle,
  /** The trees whose rules name what the transition captures (`namingTrees`). */
  trees: ReadonlySet<object | null>,
  /** The pseudo-element of `el` whose name it is, which an `id` names
   *  nothing of. */
  pseudo: 'backdrop' | null = null,
): string | null {
  const name = style.viewTransitionName;
  if (name === 'none') return null;
  // a shadow tree's sheet names nothing the document's transition captures
  // (CSS View Transitions 2, 3.1: its document-scoped name is `none`) but
  // where the page named the tree in `shadowRoots`, and one started on an
  // element takes the names of that element's tree, as Chromium does
  // (`scoped/shadow-dom`)
  const tree = style.viewTransitionNameTree;
  if (!trees.has(tree)) return null;
  if (name === 'auto' || name === 'match-element') {
    const id = el.attribs.id;
    // a name of its own the `id` makes, one for every element of that
    // `id`, and never the `id` itself, which a rule names — where the rule
    // is of the element's own tree: through `::part()` it is the element's
    // (CSS View Transitions 2, 3.1)
    if (name === 'auto' && id && !pseudo && shadowRootAround(el) === tree) {
      // (an `id` is one element's in its tree, and another's in another)
      return tree ? `-ua-id-${treeNumber(tree)}-${id}` : `-ua-id-${id}`;
    }
    const names = pseudo ? BACKDROP_NAMES : ELEMENT_NAMES;
    let made = names.get(el);
    if (!made) {
      made = `-ua-element-${++elementNames}`;
      names.set(el, made);
    }
    return made;
  }
  // as a selector's argument reads it: `first\!` is `first!`
  return name.includes('\\') ? readIdent(name, 0).value : name;
}

/** The trees whose rules name what a transition captures: the tree of the
 *  element it was started on, or the document (null), and the `shadowRoots`
 *  the page named. */
export function namingTrees(
  scope: Element | null,
  roots: Iterable<object>,
): ReadonlySet<object | null> {
  return new Set<object | null>([
    scope ? shadowRootAround(scope) : null,
    ...roots,
  ]);
}

/** A number for a shadow tree, for the names its elements' `id`s make. */
const TREE_NUMBERS = new WeakMap<object, number>();
let treeNumbers = 0;
function treeNumber(tree: object): number {
  let n = TREE_NUMBERS.get(tree);
  if (!n) TREE_NUMBERS.set(tree, (n = ++treeNumbers));
  return n;
}

/** The classes an element is captured with (CSS View Transitions 2, 3.2). */
export function captureClasses(
  style: ComputedStyle,
  trees: ReadonlySet<object | null>,
): string[] {
  // a shadow tree's are no document's (CSS View Transitions 2, 3.2)
  if (!trees.has(style.viewTransitionClassTree)) return [];
  const classes = style.viewTransitionClass;
  return classes === 'none' ? [] : classes.split(' ');
}

/** The group an element's nests in, where a rule of one of `trees` says it
 *  (CSS View Transitions 2, 3.3), or ''. */
export function captureGroup(
  style: ComputedStyle,
  trees: ReadonlySet<object | null>,
): string {
  return trees.has(style.viewTransitionGroupTree)
    ? style.viewTransitionGroup
    : '';
}

/**
 * How long a pseudo-element's animations run, in milliseconds from when
 * they started: the longest of their delays and active durations, and
 * `Infinity` where one is paused or runs for ever — a transition is over
 * only once all of them are (CSS View Transitions 1, 7.9).
 */
export function animationsEnd(
  style: ComputedStyle,
  /** Its runs, in the order of its `animation-name` list. */
  runs: readonly (Running | null)[] | null = null,
): number {
  const lists = style.animations;
  let end = 0;
  lists.names.forEach((name, i) => {
    if (name === null) return;
    // one a page moved, played, paused or cancelled is the page's to say
    // (`scriptedTransition`): where it is, at what rate and which way
    if (runs?.[i]?.pageSought || runs?.[i]?.pageCancelled) return;
    if (lists.playStates[i % lists.playStates.length] === 'paused') {
      end = Infinity;
      return;
    }
    const t = timingAt(lists, i);
    end = Math.max(end, t.delay + t.duration * t.iterations);
  });
  return end;
}

/**
 * The rectangle a view transition captures of an element's ink, in the
 * same coordinates as the ink and the viewport: what of it is in the
 * viewport or within one viewport of it, on each axis; and, on an axis it
 * is past the viewport on altogether, as much as one viewport of it from
 * the edge nearest — so a massive element just off the viewport still has a
 * viewport's worth of itself in its picture, and a far-away one its whole
 * box when that fits (WPT `massive-element-*-offscreen-*`,
 * `far-away-capture`). Null where nothing has size.
 */
export function captureClipRect(
  ink: { x: number; y: number; width: number; height: number },
  viewport: { x: number; y: number; width: number; height: number },
): { x0: number; y0: number; x1: number; y1: number } | null {
  if (!(ink.width > 0 && ink.height > 0)) return null;
  if (!(viewport.width > 0 && viewport.height > 0)) return null;
  const along = (
    from: number,
    to: number,
    at: number,
    length: number,
  ): [number, number] => {
    if (to <= at) return [Math.max(from, to - length), to];
    if (from >= at + length) return [from, Math.min(to, from + length)];
    return [Math.max(from, at - length), Math.min(to, at + 2 * length)];
  };
  const [left, right] = along(
    ink.x,
    ink.x + ink.width,
    viewport.x,
    viewport.width,
  );
  const [top, bottom] = along(
    ink.y,
    ink.y + ink.height,
    viewport.y,
    viewport.height,
  );
  const x0 = Math.floor(left);
  const y0 = Math.floor(top);
  const x1 = Math.ceil(right);
  const y1 = Math.ceil(bottom);
  if (!(x1 > x0 && y1 > y0)) return null;
  return { x0, y0, x1, y1 };
}

/**
 * A group's `transform`, in CSS pixels: the matrix that puts its element's
 * border box where it is from the viewport's corner, taken about the
 * group's centre — the origin the group's transform is applied about — so
 * that, applied there, it does what `m` does from the corner. A projection
 * is a `matrix3d()` that leaves depth as it is, as Chromium writes an
 * element seen in a perspective (WPT's `3d-transform-incoming`).
 */
export function groupTransform(
  m: Placed,
  width: number,
  height: number,
  scale: number,
): string {
  if (m.length === 9) {
    const cx = width / 2;
    const cy = height / 2;
    // T(-c) · m · T(c), and its lengths in CSS pixels: S⁻¹ · that · S
    const p = asProjection(
      placedAfter([1, 0, 0, 1, -cx, -cy], placedAfter(m, [1, 0, 0, 1, cx, cy])),
    );
    const [a, b, c, d, e, f, g, h, i] = p;
    const n = (v: number) => String(Number(v.toPrecision(12)));
    return `matrix3d(${[
      a,
      d,
      0,
      g * scale,
      b,
      e,
      0,
      h * scale,
      0,
      0,
      1,
      0,
      c / scale,
      f / scale,
      0,
      i,
    ]
      .map(n)
      .join(', ')})`;
  }
  const [a, b, c, d, e, f] = m;
  const cx = width / 2;
  const cy = height / 2;
  // T(-c) · m · T(c)
  const x = a * cx + c * cy + e - cx;
  const y = b * cx + d * cy + f - cy;
  const n = (v: number) => String(Math.round(v * 1e6) / 1e6);
  return `matrix(${[a, b, c, d, x / scale, y / scale].map(n).join(', ')})`;
}
