// What the Rendering panel watches: each frame's damage, what became of a
// scroll's blit and why, and how the document's animations reached the
// screen — the probe a session chasing a scroll that repainted its whole
// pane once wrote by hand, kept.
//
// **Nothing here runs unless a probe is on.** There is no per-frame
// bookkeeping to switch off: switching a probe on wraps the methods it
// watches, as own properties of the two nodes it watches — the window's
// root node and the document's `<Html>` node — and switching every probe
// off deletes them again, so the prototypes are never touched and a page
// whose tools never opened this runs exactly the code it always did.
// `test/browser-render-probe.test.ts` holds both halves of that.
//
// **These are react-x11's internals, reached on purpose.** Nothing on
// core's exports map says when a frame's damage is taken, what the scroll
// blit decided, or who claimed the viewport, and no seam should exist just
// for a debugging aid: so the probe wraps `WindowNode`'s `invalidate`,
// `_applyScrollBlits`, `_takeDamage`, `_blitTarget`, `_blitKeptDamage`,
// `_scrollBlitSafe`, `_cornerPins` and `_viewportFixedPins`
// (react-x11 `src/nodes/scrollblit.js`, `invalidate.js`), and the
// `<Html>` node's `_frame`, `_restyleInPlace`, `_rebuildFrame` and
// `_claimLaidOut` (`src/html/node.ts`), and reads `_pendingScrolls`,
// `_pendingBlitFrom` and `_lastReasons`. A release of either that renames
// one of them makes the probe report less, never break the page: a method
// that is not there is not wrapped. What it reads is core's for the frame
// it is in, and is never written.
//
// Measuring is not free, and it is not invisible: with the blit probe on
// every claim carries a captured stack, and the overlay the panel draws
// over the page claims its own pixels. Claims the overlay makes are known
// (`overlayRoot`), so a frame that only redrew the overlay is not reported,
// and a blit the overlay poisoned says so.

/** A rectangle, in whichever units its field says. */
export interface ProbeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a piece of a frame's damage was for. */
export type DamageKind =
  /** An ordinary repaint: something changed there. */
  | 'repaint'
  /** The strip a scroll blit's shift exposed. */
  | 'strip'
  /** Furniture a blit pinned — what the document draws fixed to the
   *  viewport, a rounded ancestor's corners — repaired where it is and
   *  where the copy dragged it. */
  | 'pin'
  /** What changed inside a blitting pane while its blit was armed (the
   *  ledger), repainted after the copy. */
  | 'ledger'
  /** The pane's scrollbars, repaired after a blit. */
  | 'bar';

export interface ProbeDamage extends ProbeRect {
  kind: DamageKind;
}

/** What became of a frame's scroll blit. */
export interface BlitOutcome {
  /** `blitted`: the band was copied and only `repaintedShare` of the pane
   *  repainted. `poisoned`: a claim inside the viewport made the frame no
   *  pure scroll. `declined`: a gate said a repaint is cheaper or safer. */
  result: 'blitted' | 'poisoned' | 'declined';
  /** Why, in a sentence. */
  why: string;
  /** Which gate: `claim`, `arming`, `foreign-damage`, `unsafe`,
   *  `late-gate`, `pins`, `refused`, `two-panes`, `element`, `ledger`
   *  (what changed under the armed blit is over a quarter of it), or `early`
   *  (a geometric gate: borders, fractions, a diagonal, a small pane). */
  gate?: string;
  /** The pane, in window device pixels. */
  viewport: ProbeRect | null;
  dx: number;
  dy: number;
  /** How much of the pane the frame repainted, 0 to 1, where it blitted. */
  repaintedShare?: number;
  /** What the pins cover of the pane, 0 to 1. */
  pinShare?: number;
  pins?: ProbeRect[];
  /** The claim that poisoned it, where one did: its rect, the reason it was
   *  given, what made it, and the stack of the call. */
  claim?: {
    rect: ProbeRect | null;
    reason: string | null;
    source: string;
    stack: string;
    /** Made by the overlay the panel draws, not by the page. */
    byOverlay: boolean;
  };
}

/** One frame the probe saw. */
export interface ProbeFrame {
  seq: number;
  /** `performance.now()` at the frame. */
  at: number;
  /** The damage, in window device pixels; null where the frame repainted
   *  the whole window. */
  damage: ProbeDamage[] | null;
  /** `invalidate`'s reasons for the frame. */
  reasons: readonly string[];
  blit: BlitOutcome | null;
  /** What the document's animation frame did since the last frame:
   *  restyles in place, restyles refused, and builds of subtrees. */
  animation: { restyled: number; refused: number; rebuilt: number } | null;
  /** Where a layout the frame owed moved or reshaped boxes, in window
   *  device pixels (`_claimLaidOut`'s claims); null where it claimed the
   *  whole element. */
  shifts: ProbeRect[] | null;
}

/** One frame that painted, for the frame rate: when it ended, how long it
 *  took, and whether it repainted any of the document (a frame that drew
 *  only the tools' own panel is not the page's). */
export interface FrameTiming {
  at: number;
  ms: number;
  page: boolean;
}

/** The frame rate over a window of time, as `frameStats` works it out. */
export interface FrameStats {
  /** Frames a second that repainted the document, and all the window's. */
  fps: number;
  allFps: number;
  /** How long a page frame took: the median, the 95th percentile, the
   *  longest, in milliseconds. */
  median: number;
  p95: number;
  worst: number;
  /** Page frames over 16.7 ms. */
  slow: number;
  frames: number;
}

export interface ProbeSwitches {
  /** Each frame's damage, by kind. */
  paint: boolean;
  /** What became of each scroll's blit, and why. */
  blit: boolean;
  /** Frames of animations rebuilt against restyled in place, and which
   *  animations a presenter lifted onto layers. */
  animation: boolean;
  /** Where layouts moved boxes. */
  shifts: boolean;
  /** Each frame's damage and the layers, recorded and not drawn: what a
   *  remote client's `LayerTree.enable` asks for. */
  layers: boolean;
  /** Frame rate: when each frame painted and how long the frame took
   *  (`_flushFrame`, layout and paint), page frames told apart from those
   *  that painted only what is beside the document. */
  fps: boolean;
}

const OFF: ProbeSwitches = {
  paint: false,
  blit: false,
  animation: false,
  shifts: false,
  layers: false,
  fps: false,
};

/** The nodes the probe wraps, typed as loosely as they are reached. */
type Wrappable = Record<string, unknown>;

interface Installed {
  obj: Wrappable;
  name: string;
  /** Whether the object had an own property of that name before. */
  own: boolean;
  previous: unknown;
}

/** A claim recorded while the blit probe is on. */
interface Claim {
  rect: ProbeRect | null;
  reason: string | null;
  source: unknown;
  error: Error;
}

/** How a wrapped method is called through. */
type Through = (...args: unknown[]) => unknown;

/** The names the probe wraps, for a test to look for. */
export const WINDOW_METHODS = [
  '_flushFrame',
  'invalidate',
  '_applyScrollBlits',
  '_takeDamage',
  '_blitTarget',
  '_blitKeptDamage',
  '_scrollBlitSafe',
  '_cornerPins',
  '_viewportFixedPins',
] as const;
export const DOCUMENT_METHODS = [
  '_frame',
  '_restyleInPlace',
  '_rebuildFrame',
  '_claimLaidOut',
] as const;

/** The most frames kept. */
const KEPT_FRAMES = 120;
/** The most frame timings kept: some four seconds at 120 Hz. */
const KEPT_TIMINGS = 512;

const LIMIT_PINS = 0.25;

function plainRect(r: unknown): ProbeRect | null {
  const o = r as Partial<ProbeRect> | null;
  if (!o || typeof o.x !== 'number' || typeof o.width !== 'number') {
    return null;
  }
  return { x: o.x, y: o.y ?? 0, width: o.width, height: o.height ?? 0 };
}

function overlap(a: ProbeRect, b: ProbeRect): ProbeRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : null;
}

function inside(inner: ProbeRect, outer: ProbeRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** Whether a rect is a thin one along a pane's right or bottom edge: the
 *  scrollbar's thumb and track, which a blit repairs after the copy. */
function alongEdge(r: ProbeRect, vp: ProbeRect): boolean {
  const reach = 40;
  return (
    (r.width <= reach && r.x + r.width >= vp.x + vp.width - reach) ||
    (r.height <= reach && r.y + r.height >= vp.y + vp.height - reach)
  );
}

const area = (r: ProbeRect) => Math.max(0, r.width) * Math.max(0, r.height);

/** What a node is, for a sentence: its kind, and the element it draws
 *  where it is a document's. */
function describe(node: unknown): string {
  const n = node as {
    kind?: string;
    constructor?: { name?: string };
    props?: { id?: string };
  } | null;
  if (!n) return 'nothing named';
  const kind = n.kind ?? n.constructor?.name ?? 'node';
  return n.props?.id ? `<${kind} id=${n.props.id}>` : `<${kind}>`;
}

/** Whether `node` is `root` or inside it. */
function within(node: unknown, root: unknown): boolean {
  if (!root) return false;
  for (
    let at = node as { parent?: unknown } | null;
    at;
    at = at.parent as never
  ) {
    if (at === root) return true;
  }
  return false;
}

/** The scroll container a node is drawn in, where it has one. */
export function paneOf(node: unknown): Wrappable | null {
  for (
    let at = (node as { parent?: unknown } | null)?.parent as {
      parent?: unknown;
      isScroller?: () => boolean;
    } | null;
    at;
    at = at.parent as never
  ) {
    if (typeof at.isScroller === 'function' && at.isScroller()) {
      return at as Wrappable;
    }
  }
  return null;
}

/**
 * The probe for one tab's document. Inert until `set` switches a probe on;
 * `frames` and the listeners are all it keeps.
 */
export class RenderProbe {
  private _switches: ProbeSwitches = OFF;
  private _installed: Installed[] = [];
  private _window: Wrappable | null = null;
  private _document: Wrappable | null = null;
  private readonly _listeners = new Set<() => void>();
  private readonly _frameListeners = new Set<(frame: ProbeFrame) => void>();
  private _seq = 0;
  /** The frames seen, newest last. */
  readonly frames: ProbeFrame[] = [];
  /** The frames timed while `fps` is on, newest last. */
  readonly timings: FrameTiming[] = [];
  /** Whether the frame under way repainted the document. */
  private _pagePainted = false;
  /** The node the overlay draws in, whose claims are its own. */
  overlayRoot: unknown = null;

  /** `resolve` names the `<Html>` node to watch as it is asked: a tab's
   *  documents come and go, and the probe follows whichever is shown. */
  constructor(private readonly _resolve: (() => unknown) | null = null) {}

  /** Watch the document `resolve` names now, if that is another. */
  follow(): void {
    if (this._resolve) this.attach(this._resolve());
  }

  // what the frame under way has gathered
  private _claims: Claim[] = [];
  private _poison = new Map<unknown, Claim>();
  private _blit: BlitOutcome | null = null;
  private _anim = { restyled: 0, refused: 0, rebuilt: 0 };
  private _inFrame = 0;
  private _inLaidOut = 0;
  private _shifts: ProbeRect[] | null = [];
  private _overlayClaims: ProbeRect[] = [];
  /** What the blit gates said, call by call, inside `_applyScrollBlits`. */
  private _gates: {
    kept: unknown;
    safe: boolean | undefined;
    pins: ProbeRect[] | null;
    blitCalled: boolean;
    blitOk: boolean;
    dx: number;
    dy: number;
  } | null = null;

  /** Which probes are on. */
  get switches(): ProbeSwitches {
    return this._switches;
  }

  /** Whether any probe is on, and so whether anything is wrapped. */
  get on(): boolean {
    const s = this._switches;
    return s.paint || s.blit || s.animation || s.shifts || s.layers || s.fps;
  }

  /** The `<Html>` node watched. */
  get document(): Wrappable | null {
    return this._document;
  }

  subscribe = (listener: () => void): (() => void) => {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  };

  /** Each frame as it is seen. */
  onFrame(listener: (frame: ProbeFrame) => void): () => void {
    this._frameListeners.add(listener);
    return () => this._frameListeners.delete(listener);
  }

  /**
   * The document to watch: its `<Html>` node, whose root is the window's.
   * A new document is a new node, so the probes that are on move to it.
   */
  attach(document: unknown): void {
    const doc = (document as Wrappable | null) ?? null;
    if (doc === this._document) return;
    const switches = this._switches;
    this._uninstall();
    this._document = doc;
    this._window = (doc?.root as Wrappable | undefined) ?? null;
    if (this.on) this._install(switches);
    this._tell();
  }

  /** Switch probes on and off: what is on is wrapped, and nothing else.
   *  Everything is unwrapped and what is now on wrapped again, so a set
   *  that changes nothing that is on costs a few property writes. */
  set(next: Partial<ProbeSwitches>): void {
    const switches = { ...this._switches, ...next };
    this._uninstall();
    if (this._resolve) {
      const doc = (this._resolve() as Wrappable | null) ?? null;
      this._document = doc;
      this._window = (doc?.root as Wrappable | undefined) ?? null;
    }
    this._switches = switches;
    if (this.on) this._install(switches);
    else this.frames.length = 0;
    if (!switches.fps) this.timings.length = 0;
    this._tell();
  }

  /** The frame rate over the last `ms` milliseconds of timings. */
  frameStats(ms = 1000, now = performance.now()): FrameStats {
    const recent = this.timings.filter((t) => t.at > now - ms);
    const page = recent.filter((t) => t.page).map((t) => t.ms);
    page.sort((a, b) => a - b);
    const at = (q: number) =>
      page.length
        ? page[Math.min(page.length - 1, Math.floor(q * page.length))]
        : 0;
    return {
      fps: (page.length * 1000) / ms,
      allFps: (recent.length * 1000) / ms,
      median: at(0.5),
      p95: at(0.95),
      worst: page.length ? page[page.length - 1] : 0,
      slow: page.filter((d) => d > 1000 / 60).length,
      frames: page.length,
    };
  }

  /** The animations a presenter has on layers of their own, and those the
   *  document's clock runs, each as an element and which of its
   *  pseudo-elements: read when asked, from the document as it stands. */
  animations(): {
    lifted: { el: object; pseudo: string }[];
    clocked: { el: object; pseudo: string }[];
  } {
    const doc = this._document as {
      _lifted?: Map<string, { el: object; pseudo: string; clocked?: boolean }>;
      _timeline?: {
        live?: (
          skip: ((el: object, pseudo: string) => boolean) | null,
        ) => { el: object; targets: string[] }[];
      };
    } | null;
    const lifted: { el: object; pseudo: string }[] = [];
    const seen = new Set<string>();
    const keyOf = new Map<object, number>();
    const key = (el: object, pseudo: string) => {
      if (!keyOf.has(el)) keyOf.set(el, keyOf.size);
      return `${keyOf.get(el)}:${pseudo}`;
    };
    for (const target of doc?._lifted?.values() ?? []) {
      if (target.clocked) continue;
      lifted.push({ el: target.el, pseudo: target.pseudo ?? '' });
      seen.add(key(target.el, target.pseudo ?? ''));
    }
    const clocked: { el: object; pseudo: string }[] = [];
    for (const entry of doc?._timeline?.live?.(null) ?? []) {
      for (const pseudo of entry.targets) {
        if (!seen.has(key(entry.el, pseudo))) {
          clocked.push({ el: entry.el, pseudo });
        }
      }
    }
    return { lifted, clocked };
  }

  /** What the document's pane pins fixed to its viewport now
   *  (`viewportFixedRects`), in window device pixels. */
  pins(): ProbeRect[] {
    const doc = this._document as { viewportFixedRects?: () => unknown } | null;
    const rects = doc?.viewportFixedRects?.() as unknown[] | null | undefined;
    return (rects ?? []).map(plainRect).filter((r): r is ProbeRect => !!r);
  }

  // --- installing -------------------------------------------------------

  /** Wrap `name` on `obj` as an own property; nothing where it has no
   *  such method. */
  private _wrap(
    obj: Wrappable | null,
    name: string,
    make: (through: Through) => Through,
  ): void {
    if (!obj) return;
    const original = obj[name];
    if (typeof original !== 'function') return;
    const own = Object.prototype.hasOwnProperty.call(obj, name);
    const through: Through = (...args) =>
      (original as Through).apply(obj, args);
    this._installed.push({ obj, name, own, previous: original });
    obj[name] = make(through);
  }

  private _install(s: ProbeSwitches): void {
    const win = this._window;
    const doc = this._document;
    if (!win) return;
    this._resetFrame();
    if (s.fps) {
      this._wrap(win, '_flushFrame', (through) => (...args) => {
        this._pagePainted = false;
        const start = performance.now();
        const painted = through(...args);
        if (painted) {
          const at = performance.now();
          this.timings.push({ at, ms: at - start, page: this._pagePainted });
          if (this.timings.length > KEPT_TIMINGS) this.timings.shift();
        }
        return painted;
      });
    }
    // `invalidate` is what tells a claim the overlay made from the page's,
    // and who poisoned a blit; the paint probe needs the first, the blit
    // probe both
    this._wrap(win, 'invalidate', (through) => (...args) => {
      const [, damage, reason, source] = args;
      const pending = s.blit
        ? (win._pendingScrolls as Set<Wrappable> | undefined)
        : undefined;
      const before: Wrappable[] = [];
      if (pending?.size) {
        for (const pane of pending) {
          if (!(pane._pendingBlitFrom as { poisoned?: boolean })?.poisoned) {
            before.push(pane);
          }
        }
      }
      const rect = this._claimRect(damage, win);
      if (
        rect &&
        this.overlayRoot &&
        within(source ?? damage, this.overlayRoot)
      ) {
        this._overlayClaims.push(rect);
      }
      if (this._inLaidOut && this._shifts) {
        if (rect) this._shifts.push(rect);
        else this._shifts = null;
      }
      let claim: Claim | null = null;
      if (s.blit) {
        claim = {
          rect,
          reason: (reason as string | null) ?? null,
          source: source ?? damage,
          error: new Error('claimed here'),
        };
        if (this._claims.length < 64) this._claims.push(claim);
      }
      const out = through(...args);
      if (claim) {
        for (const pane of before) {
          if ((pane._pendingBlitFrom as { poisoned?: boolean })?.poisoned) {
            if (!this._poison.has(pane)) this._poison.set(pane, claim);
          }
        }
      }
      return out;
    });
    if (s.blit || s.paint || s.layers) this._wrapBlit(win);
    this._wrap(win, '_takeDamage', (through) => (...args) => {
      const out = through(...args) as ProbeRect[] | null;
      this._frameTaken(out, win);
      return out;
    });
    if (s.animation && doc) {
      this._wrap(doc, '_frame', (through) => (...args) => {
        this._inFrame += 1;
        try {
          return through(...args);
        } finally {
          this._inFrame -= 1;
        }
      });
      this._wrap(doc, '_restyleInPlace', (through) => (...args) => {
        const out = through(...args);
        if (this._inFrame) {
          if (out) this._anim.restyled += 1;
          else this._anim.refused += 1;
        }
        return out;
      });
      this._wrap(doc, '_rebuildFrame', (through) => (...args) => {
        if (this._inFrame) this._anim.rebuilt += 1;
        return through(...args);
      });
    }
    if (s.shifts && doc) {
      this._wrap(doc, '_claimLaidOut', (through) => (...args) => {
        this._inLaidOut += 1;
        try {
          const out = through(...args);
          // false: the whole element was claimed, which is no region
          if (!out) this._shifts = null;
          return out;
        } finally {
          this._inLaidOut -= 1;
        }
      });
    }
  }

  /** The blit's half: what each gate said, and the outcome. */
  private _wrapBlit(win: Wrappable): void {
    this._wrap(win, '_blitKeptDamage', (through) => (...args) => {
      const out = through(...args);
      if (this._gates) this._gates.kept = out;
      return out;
    });
    this._wrap(win, '_scrollBlitSafe', (through) => (...args) => {
      const out = through(...args) as boolean;
      if (this._gates) this._gates.safe = out;
      return out;
    });
    for (const name of ['_cornerPins', '_viewportFixedPins']) {
      this._wrap(win, name, (through) => (...args) => {
        const out = through(...args) as unknown[] | null;
        if (this._gates && out?.length) {
          const rects = out.map(plainRect).filter((r): r is ProbeRect => !!r);
          this._gates.pins = [...(this._gates.pins ?? []), ...rects];
        }
        return out;
      });
    }
    this._wrap(win, '_blitTarget', (through) => (...args) => {
      const target = through(...args) as Wrappable | null;
      const gates = this._gates;
      if (!target || !gates || typeof target.blit !== 'function') {
        return target;
      }
      // the copy itself: wrapped on the target for this call alone, and
      // put back as `_applyScrollBlits` returns
      const blit = target.blit as Through;
      const own = Object.prototype.hasOwnProperty.call(target, 'blit');
      target.blit = (...a: unknown[]) => {
        gates.blitCalled = true;
        gates.dx = a[1] as number;
        gates.dy = a[2] as number;
        const ok = blit.apply(target, a) as boolean;
        gates.blitOk = !!ok;
        return ok;
      };
      this._restoreTarget = () => {
        if (own) target.blit = blit;
        else delete target.blit;
        this._restoreTarget = null;
      };
      return target;
    });
    this._wrap(win, '_applyScrollBlits', (through) => (...args) => {
      const pending = win._pendingScrolls as Set<Wrappable> | undefined;
      if (!pending?.size) return through(...args);
      const nodes = [...pending];
      const node = nodes[0];
      const from = node._pendingBlitFrom as {
        poisoned?: boolean;
        contents?: boolean;
        x?: number;
        y?: number;
      } | null;
      const viewport = plainRect(node.abs);
      this._gates = {
        kept: undefined,
        safe: undefined,
        pins: null,
        blitCalled: false,
        blitOk: false,
        dx: 0,
        dy: 0,
      };
      const gates = this._gates;
      const poison = this._poison.get(node) ?? null;
      const early = earlyGate(
        win,
        node,
        from,
        viewport,
        args[0] as number,
        args[1] as number,
        !!args[2],
      );
      try {
        return through(...args);
      } finally {
        this._restoreTarget?.();
        this._gates = null;
        this._blit = this._outcome(nodes, from, viewport, gates, poison, early);
      }
    });
  }

  private _restoreTarget: (() => void) | null = null;

  /** What `_applyScrollBlits` decided, said from what its gates told. */
  private _outcome(
    nodes: Wrappable[],
    from: { poisoned?: boolean; contents?: boolean } | null,
    viewport: ProbeRect | null,
    gates: NonNullable<RenderProbe['_gates']>,
    poison: Claim | null,
    early: string | null,
  ): BlitOutcome {
    const base = { viewport, dx: gates.dx, dy: gates.dy };
    const pins = gates.pins ?? [];
    const pinArea = viewport
      ? pins.reduce((sum, p) => {
          const o = overlap(p, viewport);
          return sum + (o ? area(o) : 0);
        }, 0)
      : 0;
    const pinShare = viewport && area(viewport) ? pinArea / area(viewport) : 0;
    const withPins = pins.length ? { pins, pinShare } : {};
    if (nodes.length !== 1) {
      return {
        ...base,
        result: 'declined',
        gate: 'two-panes',
        why: `${nodes.length} panes scrolled in one frame: core blits one at a time.`,
      };
    }
    if (from?.poisoned) {
      const claim = poison ?? this._armingClaim(viewport);
      const by = claim
        ? {
            rect: claim.rect,
            reason: claim.reason,
            source: describe(claim.source),
            stack: claim.error.stack ?? '',
            byOverlay: !!(
              this.overlayRoot && within(claim.source, this.overlayRoot)
            ),
          }
        : undefined;
      return {
        ...base,
        result: 'poisoned',
        gate: poison ? 'claim' : 'arming',
        why: poison
          ? `A claim of the viewport while the blit was armed (${claim?.reason ?? 'no reason given'}, from ${by?.source}).`
          : claim
            ? `Damage already in the viewport as the scroll armed (${claim.reason ?? 'no reason given'}, from ${by?.source}).`
            : 'Poisoned as the scroll armed, by damage no claim of this frame accounts for.',
        ...(by && { claim: by }),
      };
    }
    if (gates.blitCalled) {
      if (!gates.blitOk) {
        return {
          ...base,
          result: 'declined',
          gate: 'refused',
          why: 'The surface refused the copy.',
          ...withPins,
        };
      }
      return {
        ...base,
        result: 'blitted',
        why:
          pinShare > LIMIT_PINS
            ? `Copied; the pins cover ${Math.round(pinShare * 100)}% of the pane.`
            : 'Copied.',
        ...withPins,
      };
    }
    if (from?.contents) {
      return {
        ...base,
        result: 'declined',
        gate: 'element',
        why: "An element's own blit (scrollContents) was declined by a gate.",
        ...withPins,
      };
    }
    if (gates.kept === null) {
      return {
        ...base,
        result: 'declined',
        gate: 'foreign-damage',
        why: 'Something else was claimed inside the viewport: the frame is not a pure scroll.',
      };
    }
    if (gates.safe === false) {
      return {
        ...base,
        result: 'declined',
        gate: 'unsafe',
        why: 'Something drawn over the pane would be dragged by the copy (_scrollBlitSafe).',
        ...withPins,
      };
    }
    if (gates.safe === true) {
      return {
        ...base,
        result: 'declined',
        gate: pinShare > LIMIT_PINS ? 'pins' : 'late-gate',
        why:
          pinShare > LIMIT_PINS
            ? `The repairs would repaint more than 75% of the pane: the pins alone cover ${Math.round(pinShare * 100)}%.`
            : 'The repairs would repaint more than 75% of the pane (the late gate).',
        ...withPins,
      };
    }
    // `_blitKeptDamage` said yes and no pin was asked for: the ledger's
    // repairs were over a quarter of the pane, or a geometric gate stopped
    // it before that
    return {
      ...base,
      result: 'declined',
      gate: gates.kept === undefined ? 'early' : 'ledger',
      why:
        gates.kept === undefined
          ? (early ??
            'An early gate: none of those the probe checks for (a border or radius, a fraction of a pixel, a diagonal step, a small pane, most of it scrolled away) — perhaps a pane nobody can see, or no surface to copy on.')
          : 'What changed inside the pane while the blit was armed would repaint over a quarter of it.',
    };
  }

  /** The claim of this frame that was in the viewport already as the
   *  scroll armed: the first that overlaps it, not the scroll's own. */
  private _armingClaim(viewport: ProbeRect | null): Claim | null {
    if (!viewport) return null;
    for (const claim of this._claims) {
      if (claim.reason === 'scroll') continue;
      if (claim.rect && overlap(claim.rect, viewport)) return claim;
    }
    return null;
  }

  /** The rect a claim names: a node's reach or the rect handed over. */
  private _claimRect(damage: unknown, win: Wrappable): ProbeRect | null {
    if (!damage || damage === win) return null;
    const d = damage as {
      _claimBounds?: () => unknown;
      paintBounds?: () => unknown;
      abs?: unknown;
    };
    if (typeof d._claimBounds === 'function') {
      return plainRect(d._claimBounds());
    }
    return plainRect(damage);
  }

  /** A frame's damage is taken: what it was, and what it was for. */
  private _frameTaken(rects: ProbeRect[] | null, win: Wrappable): void {
    const s = this._switches;
    const reasons = (win._lastReasons as readonly string[] | undefined) ?? [];
    const pane = paneOf(this._document);
    const viewport = plainRect(pane?.abs ?? this._document?.abs);
    // what the frame painted, by kind
    let damage: ProbeDamage[] | null = null;
    if (rects) {
      damage = [];
      const blitted = this._blit?.result === 'blitted' ? this._blit : null;
      const strip = blitted ? stripOf(blitted) : null;
      for (const r of rects) {
        let kind: DamageKind = 'repaint';
        if (blitted && blitted.viewport) {
          if (
            strip &&
            overlap(r, strip) &&
            area(overlap(r, strip)!) * 2 >= area(r)
          ) {
            kind = 'strip';
          } else if (blitted.pins?.some((p) => overlap(r, p))) kind = 'pin';
          else if (
            !inside(r, blitted.viewport) ||
            alongEdge(r, blitted.viewport)
          ) {
            kind = 'bar';
          } else kind = 'ledger';
        }
        damage.push({ ...r, kind });
      }
    }
    // a frame that only repainted the overlay, or only what is beside the
    // document — the tools' own panel — is not the page's
    const pageRects =
      damage && viewport ? damage.filter((r) => overlap(r, viewport)) : damage;
    const overlayOnly =
      !!pageRects &&
      pageRects.length > 0 &&
      pageRects.every((r) => this._overlayClaims.some((c) => inside(r, c)));
    const animation =
      s.animation &&
      (this._anim.restyled || this._anim.refused || this._anim.rebuilt)
        ? { ...this._anim }
        : null;
    const shifts = s.shifts ? this._shifts : [];
    const nothing =
      (pageRects !== null && pageRects.length === 0) || overlayOnly;
    this._pagePainted = !nothing;
    const keep =
      (!nothing && (s.paint || s.layers || s.blit)) ||
      (s.blit && this._blit) ||
      animation ||
      (s.shifts && shifts && shifts.length) ||
      (s.layers && !nothing);
    if (keep) {
      const frame: ProbeFrame = {
        seq: ++this._seq,
        at: performance.now(),
        damage: s.paint || s.layers ? (overlayOnly ? [] : pageRects) : [],
        reasons,
        blit: s.blit ? this._blit : null,
        animation,
        shifts: s.shifts ? shifts : [],
      };
      this.frames.push(frame);
      if (this.frames.length > KEPT_FRAMES) this.frames.shift();
      for (const listener of this._frameListeners) listener(frame);
    }
    this._resetFrame();
  }

  private _resetFrame(): void {
    this._claims = [];
    this._poison = new Map();
    this._blit = null;
    this._anim = { restyled: 0, refused: 0, rebuilt: 0 };
    this._shifts = [];
    this._overlayClaims = [];
  }

  private _uninstall(): void {
    for (const { obj, name, own, previous } of this._installed.reverse()) {
      if (own) obj[name] = previous;
      else delete obj[name];
    }
    this._installed = [];
    this._restoreTarget?.();
    this._resetFrame();
  }

  private _tell(): void {
    for (const listener of this._listeners) listener();
  }
}

/**
 * Which of core's early blit gates a scroll meets, read before
 * `_applyScrollBlits` runs, in the order it asks them
 * (react-x11 `src/nodes/scrollblit.js`), or null where none does. Only
 * what can be read from outside: the gates it shares with nothing else.
 */
function earlyGate(
  win: Wrappable,
  node: Wrappable,
  from: { x?: number; y?: number } | null,
  vp: ProbeRect | null,
  width: number,
  height: number,
  layoutMoved: boolean,
): string | null {
  if (win._highlight || win._traceUpdates) {
    return 'A debug overlay (the element highlight, or traced updates) is drawn over the window, which a copy would drag.';
  }
  if (!Array.isArray(win._damage)) {
    return 'The frame repaints the whole window already.';
  }
  if (layoutMoved) {
    return 'The layout moved something else this frame: it is no pure scroll.';
  }
  if (!vp || !from || typeof from.x !== 'number') return null;
  const scrollX = node.scrollX as number;
  const scrollY = node.scrollY as number;
  if (from.x === scrollX && from.y === scrollY) return null;
  const style = (node.style ?? {}) as Record<string, unknown>;
  const bordered = [
    'borderWidth',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderRadius',
  ].some((k) => typeof style[k] === 'number' && (style[k] as number) > 0);
  if (bordered) {
    return 'The pane has a border or rounded corners, which a copy would shift with its content.';
  }
  const whole = (n: number) => Number.isInteger(n);
  if (
    ![vp.x, vp.y, vp.width, vp.height].every(whole) ||
    !whole(from.x) ||
    !whole(from.y ?? 0)
  ) {
    return 'The pane or its offsets are at a fraction of a pixel: only a whole-pixel shift is a copy.';
  }
  const dx = scrollX - from.x;
  const dy = scrollY - (from.y ?? 0);
  if (dx !== 0 && dy !== 0) {
    return 'The step went both ways at once; a blit copies along one axis.';
  }
  if (Math.abs(dx) >= vp.width || Math.abs(dy) >= vp.height) {
    return 'The step scrolled the whole pane away.';
  }
  const area = vp.width * vp.height;
  if (area < 48 * 1024) {
    return 'The pane is small enough that one repaint is cheaper than the copy.';
  }
  if ((vp.width - Math.abs(dx)) * (vp.height - Math.abs(dy)) < area / 2) {
    return 'Less than half the pane survives the step.';
  }
  if (
    vp.x < 0 ||
    vp.y < 0 ||
    vp.x + vp.width > width ||
    vp.y + vp.height > height
  ) {
    return 'The pane reaches past the window, where there is nothing to copy.';
  }
  return null;
}

/** The strip a blit's shift exposed, as core works it out. */
export function stripOf(b: BlitOutcome): ProbeRect | null {
  const vp = b.viewport;
  if (!vp) return null;
  if (b.dy) {
    return {
      x: vp.x,
      y: b.dy > 0 ? vp.y : vp.y + vp.height + b.dy,
      width: vp.width,
      height: Math.abs(b.dy),
    };
  }
  if (b.dx) {
    return {
      x: b.dx > 0 ? vp.x : vp.x + vp.width + b.dx,
      y: vp.y,
      width: Math.abs(b.dx),
      height: vp.height,
    };
  }
  return null;
}

/** A frame in a line, for the panel's log and a test's failure message. */
export function describeFrame(frame: ProbeFrame): string {
  const parts: string[] = [`#${frame.seq}`];
  if (frame.damage === null) parts.push('whole window');
  else if (frame.damage.length) {
    const counts = new Map<DamageKind, number>();
    for (const d of frame.damage)
      counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
    parts.push([...counts].map(([kind, n]) => `${n} ${kind}`).join(', '));
  }
  if (frame.blit) {
    parts.push(
      frame.blit.result === 'blitted'
        ? `blit copied${frame.blit.pinShare ? ` (pins ${Math.round(frame.blit.pinShare * 100)}%)` : ''}`
        : `blit ${frame.blit.result}: ${frame.blit.why}`,
    );
  }
  if (frame.animation) {
    const a = frame.animation;
    parts.push(
      `animation: ${a.restyled} in place, ${a.rebuilt} rebuilt${a.refused ? `, ${a.refused} refused` : ''}`,
    );
  }
  if (frame.shifts === null) parts.push('layout claimed the whole document');
  else if (frame.shifts.length) parts.push(`${frame.shifts.length} shifted`);
  if (frame.reasons.length) parts.push(`(${frame.reasons.join('+')})`);
  return parts.join(' · ');
}
