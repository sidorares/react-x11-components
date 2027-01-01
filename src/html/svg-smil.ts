// SMIL in an SVG image, as it is drawn: `<animate>`, `<set>`,
// `<animateTransform>` and `<animateMotion>` run on the image's own clock,
// which starts as the image is first drawn, and what they set is drawn.
//
// The timing is `scripts/smil.ts`'s, the engine a page's scripts drive, run
// here over the image's own tree: an image runs no script, so nothing it
// does fires an event, seeks or pauses, and what is left is the intervals,
// the values and the sandwich, which are the hard part and are the same.
// `smil.ts` is source text a page's realm is handed, and closes over
// nothing, so it runs as well in this one, over a stand-in for the DOM it
// reads (`StandIn`). It is loaded the first time an image with an animation
// in it is drawn (`loadSmil`), so an app that draws none loads none of it.
//
// What the engine sets is kept where a page's SMIL keeps it, `ANIMATED` in
// `svg-geometry.ts`, by the image's element, and the drawing's copy writes
// it over the attributes (`animatedAttribs` in svg.ts). A frame is the
// image's clock moving on to a sample that sets something else: `<Html>`
// paints the boxes that drew it again, as it does an animated GIF's
// (`_gifFrame`), so nothing ticks for an image nothing paints.
import type { Element } from 'domhandler';

import type { SmilDeps, SmilInstall } from './scripts/smil.js';
import { ANIMATED } from './scripts/svg-geometry.js';
import { rgbaOf } from './css/color.js';

type InstallSmil = (deps: SmilDeps) => SmilInstall;

/** The elements that animate (SVG Animations 2), by local name. */
const ANIMATIONS = new Set([
  'animate',
  'set',
  'animatemotion',
  'animatetransform',
]);

/** How often a running clock is looked at, in ms: a display's frame. */
const TICK_MS = 1000 / 60;

const localOf = (name: string): string => name.slice(name.indexOf(':') + 1);

/** Whether a drawing's tree holds an element that animates. */
export function holdsAnimations(root: Element): boolean {
  const stack: unknown[] = [root];
  for (let at = stack.pop(); at; at = stack.pop()) {
    const el = at as Element;
    if (el.type !== 'tag') continue;
    if (ANIMATIONS.has(localOf(el.name).toLowerCase())) return true;
    for (const child of el.children) stack.push(child);
  }
  return false;
}

let installSmil: InstallSmil | null = null;
let loading: Promise<void> | null = null;
let unloadable = false;

/** Loads the engine, once; `installSmil` is set when it is in. */
function loadSmil(): void {
  loading ??= import('./scripts/smil.js').then(
    (m) => {
      installSmil = m.installSmil;
    },
    () => {
      // left at rest: an image that cannot be animated is drawn as written
      unloadable = true;
    },
  );
}

/** What `smil.ts` reads of an element, over a domhandler `Element`. */
class StandIn {
  constructor(
    readonly el: Element,
    private readonly _of: (el: Element) => StandIn,
    readonly ownerDocument: unknown,
  ) {}
  get localName(): string {
    return localOf(this.el.name);
  }
  get id(): string {
    return this.el.attribs.id ?? '';
  }
  get parentElement(): StandIn | null {
    const parent = this.el.parent as Element | null;
    return parent && parent.type === 'tag' ? this._of(parent) : null;
  }
  get children(): StandIn[] {
    const out: StandIn[] = [];
    for (const child of this.el.children) {
      if (child.type === 'tag') out.push(this._of(child as Element));
    }
    return out;
  }
  get isConnected(): boolean {
    return true;
  }
}

/** A stand-in for the classes `smil.ts` makes its events and errors of,
 *  which nothing here throws or fires. */
class Inert {
  constructor(..._args: unknown[]) {}
}

/**
 * An SVG image's animations: their clock, and what they set at the time a
 * paint asks about, written into `ANIMATED`. `indexAt` and `nextChange` are
 * the shape `<Html>` asks an animated GIF (`AnimatedImage`), so the same
 * timer repaints both.
 */
export class SmilImage {
  private readonly _root: Element;
  private _engine: SmilInstall | null = null;
  private _now = 0;
  /** What was set, as one number: moves whenever something set moves. */
  private _version = 0;
  private readonly _standIns = new WeakMap<Element, StandIn>();
  private _animations: StandIn[] | null = null;
  private _ids: Map<string, Element> | null = null;

  /** Where its clock started, and the stretch of it that is shown: from the
   *  first number on, and held at the second. */
  private _origin = 0;
  private readonly _shown: readonly [number, number] | null;

  constructor(root: Element, shown: readonly [number, number] | null = null) {
    this._root = root;
    this._shown = shown;
    loadSmil();
  }

  /** What has been set, as a number that moves as it does: what the copy
   *  of the drawing is made again for. */
  get version(): number {
    return this._version;
  }

  /** The sample at `now`, in ms on the document's clock, written where
   *  the drawing reads it; the number that says what it set. */
  indexAt(now: number): number {
    this._now = now;
    const engine = this._start();
    if (this._shown && engine) {
      const [from, to] = this._shown;
      this._now = this._origin + Math.min(from + now - this._origin, to);
    }
    if (engine) engine.flush();
    return this._version;
  }

  /** When to look again: a frame on, while the engine is loading or the
   *  clock runs over something that animates; null for an image whose
   *  engine could not be loaded. */
  nextChange(now: number): number | null {
    if (unloadable) return null;
    if (this._engine && !this._engine.active()) return null;
    if (this._engine && this._shown) {
      const [from, to] = this._shown;
      if (now - this._origin >= to - from) return null;
    }
    return now + TICK_MS;
  }

  private _start(): SmilInstall | null {
    if (this._engine || !installSmil) return this._engine;
    const of = (el: Element): StandIn => {
      let made = this._standIns.get(el);
      if (!made) {
        made = new StandIn(el, of, doc);
        this._standIns.set(el, made);
      }
      return made;
    };
    const doc = {
      defaultView: null,
      getElementById: (id: string): StandIn | null => {
        const el = this._idIndex().get(id);
        return el ? of(el) : null;
      },
    };
    const engine = installSmil({
      DOMException: Inert,
      Event: Inert,
      // no page runs here, so the host's own are its own
      Map,
      Set,
      fire: () => {},
      // the engine's own updates are for its events, which an image has
      // none of: what is drawn is sampled as each paint asks (`indexAt`)
      later: () => null,
      cancel: () => {},
      document: () => doc,
      now: () => this._now,
      getAttr: (el, name) => {
        const attribs = (el as StandIn).el.attribs;
        return attribs[name] ?? attribs[name.toLowerCase()] ?? null;
      },
      computed: (el, property) => {
        const attribs = (el as StandIn).el.attribs;
        return attribs[property] ?? '';
      },
      epoch: () => 0,
      animations: () => (this._animations ??= this._findAnimations(of)),
      unitSize: () => null,
      color: (text) => {
        const rgba = rgbaOf(text);
        return rgba ? rgba.map((v) => Math.round(v * 255)) : null;
      },
      push: (changes) => {
        for (const [standIn, attrs] of changes) {
          const el = (standIn as StandIn).el;
          let own = ANIMATED.get(el);
          for (const name in attrs) {
            const v = attrs[name];
            if (v === null) own?.delete(name);
            else (own ??= new Map()).set(name, v);
          }
          if (own?.size) ANIMATED.set(el, own);
          else ANIMATED.delete(el);
        }
        this._version += 1;
      },
      isSvg: () => true,
      onLoad: (fn) => fn(),
      languages: () => ['en'],
      attributeHandler: () => null,
    });
    this._engine = engine;
    this._origin = this._now;
    return engine;
  }

  private _findAnimations(of: (el: Element) => StandIn): StandIn[] {
    const out: StandIn[] = [];
    const walk = (el: Element): void => {
      if (ANIMATIONS.has(localOf(el.name).toLowerCase())) out.push(of(el));
      for (const child of el.children) {
        if (child.type === 'tag') walk(child as Element);
      }
    };
    walk(this._root);
    return out;
  }

  private _idIndex(): Map<string, Element> {
    if (this._ids) return this._ids;
    const ids = new Map<string, Element>();
    const walk = (el: Element): void => {
      const id = el.attribs.id;
      if (id && !ids.has(id)) ids.set(id, el);
      for (const child of el.children) {
        if (child.type === 'tag') walk(child as Element);
      }
    };
    walk(this._root);
    return (this._ids = ids);
  }
}
