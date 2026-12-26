// Drawings kept on offscreen surfaces of their own, made once for a key and
// composited after: how a blurred shadow is drawn a second time without its
// blur. ntk bakes a shadow's blur on every fill of a path — a path has no
// short name to cache it by — which put 500ms on each repaint of a grid of
// thirty cards; the name is the shadow's geometry and colour, which only
// the painter knows, so the cache is here.
//
// And a box whose transform is animating, drawn on a surface once and
// composited through the matrix each frame has (`SpriteStore`): what turned
// a card on X11 drew the card and everything in it again sixty times a
// second, for pixels that had not changed.

import { Surface } from 'react-x11/ntk';
import { PIXMAP_SIDE } from './draw-image.js';

/** ntk's `Surface`, as this uses it. */
export interface SurfaceLike {
  getContext(kind: '2d'): unknown;
  /** Every pixel transparent again: what lets one be drawn on twice. */
  clear?(): unknown;
  destroy?(): void;
}

interface Kept {
  surface: SurfaceLike;
  pixels: number;
}

/**
 * A transparent surface of its own, the caller's to destroy once drawn: a
 * masked element is drawn on one and composited. Null where the backend
 * has no offscreen surface — the headless mock.
 */
export function newSurface(
  app: unknown,
  width: number,
  height: number,
): SurfaceLike | null {
  try {
    return new Surface(app as never, {
      width,
      height,
    }) as unknown as SurfaceLike;
  } catch {
    return null;
  }
}

/**
 * Surfaces by key, the least recently drawn given up first once they hold
 * more than `budget` pixels. One too large for a quarter of the budget is
 * not made, and the caller draws the thing itself; so does one on a backend
 * with no offscreen surface — the headless mock — after the first attempt.
 */
export class SurfaceCache {
  private readonly kept = new Map<string, Kept>();
  private pixels = 0;
  private unavailable = false;

  constructor(
    private readonly app: unknown,
    private readonly budget = 8 * 1024 * 1024,
  ) {}

  /** Whether a surface is kept under `key`. */
  has(key: string): boolean {
    return this.kept.has(key);
  }

  get(
    key: string,
    width: number,
    height: number,
    draw: (ctx: unknown) => void,
  ): SurfaceLike | null {
    const hit = this.kept.get(key);
    if (hit) {
      // re-inserted: a Map iterates in insertion order, oldest first
      this.kept.delete(key);
      this.kept.set(key, hit);
      return hit.surface;
    }
    const pixels = width * height;
    if (this.unavailable || !(width > 0 && height > 0)) return null;
    if (pixels > this.budget / 4) return null;
    // one no server makes, which says nothing of the next
    if (width > PIXMAP_SIDE || height > PIXMAP_SIDE) return null;
    let surface: SurfaceLike;
    try {
      surface = new Surface(this.app as never, {
        width,
        height,
      }) as unknown as SurfaceLike;
    } catch {
      this.unavailable = true;
      return null;
    }
    // a new surface is transparent: ntk clears its pixmap as it makes it
    draw(surface.getContext('2d'));
    this.kept.set(key, { surface, pixels });
    this.pixels += pixels;
    for (const [oldest, entry] of this.kept) {
      if (this.pixels <= this.budget || entry.surface === surface) break;
      this.kept.delete(oldest);
      this.pixels -= entry.pixels;
      entry.surface.destroy?.();
    }
    return surface;
  }

  destroy(): void {
    for (const entry of this.kept.values()) entry.surface.destroy?.();
    this.kept.clear();
    this.pixels = 0;
  }
}

/** A rectangle in the document's coordinates. */
export interface StaleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Sprite {
  surface: SurfaceLike;
  width: number;
  height: number;
  key: string;
  /** Kept while its box animates, and given up once it does not. */
  animated: boolean;
  /** What it holds that a build since changed, to paint again (`carry`). */
  stale: StaleRect[] | null;
  /** Where what the box holds was laid out when it was drawn, for `relaid`. */
  shape: readonly number[] | null;
}

/**
 * Surfaces kept for boxes from one paint to the next: a box drawn on a
 * surface of its own — one that turns, or a group an opacity fades — is
 * drawn on one once, and each paint after composites it, through the matrix
 * and at the opacity it has then (`paintSprite`). A surface answers for the
 * size it was made at and for its key — what the painter knows the drawing
 * depends on — and for nothing else, so the element forgets the ones a
 * change reaches (`drop`, `clear`), and the ones kept for an animation once
 * it is over (`sweep`). At most `budget` pixels are kept, the least recently
 * drawn given up first, and none is made larger than a quarter of it: that
 * box is drawn on a surface for each paint, as before.
 */
export class SpriteStore {
  private readonly kept = new Map<object, Sprite>();
  private pixels = 0;
  private unavailable = false;
  /**
   * Surfaces given up since the last paint ended, by size, for `make` to
   * draw on again rather than make one: a box laid out again at the same
   * size, or restyled, asks for one the size it had. What no paint took is
   * destroyed as it ends (`trim`).
   */
  private readonly free = new Map<string, SurfaceLike[]>();
  private freePixels = 0;
  /**
   * The one 2d context each surface is drawn through (`context`), for as
   * long as the surface lives. ntk makes a new context for every
   * `getContext`, and each hangs three listeners on the pixmap that keep it
   * alive until the pixmap goes: a sprite painted again at each frame of an
   * animation inside it left one a frame on its surface, with a GC and a
   * Picture made for each.
   */
  private readonly contexts = new Map<SurfaceLike, { destroy?(): void }>();

  constructor(
    private readonly app: unknown,
    private readonly budget = 8 * 1024 * 1024,
  ) {}

  /** How many surfaces are kept. */
  get size(): number {
    return this.kept.size;
  }

  /** The context `surface` is drawn through: one for its life, made on
   *  the first ask and destroyed with it. */
  context(surface: SurfaceLike): unknown {
    let ctx = this.contexts.get(surface);
    if (!ctx) {
      ctx = surface.getContext('2d') as { destroy?(): void };
      this.contexts.set(surface, ctx);
    }
    return ctx;
  }

  /** A surface and its context, destroyed. */
  private discard(surface: SurfaceLike): void {
    this.contexts.get(surface)?.destroy?.();
    this.contexts.delete(surface);
    surface.destroy?.();
  }

  /** Whether a surface is kept for `box`. */
  has(box: object): boolean {
    return this.kept.has(box);
  }

  /** The surface kept for `box`, drawn at this size under `key`; null where
   *  none is, and one kept under another is given up. */
  get(
    box: object,
    width: number,
    height: number,
    key: string,
  ): SurfaceLike | null {
    const hit = this.kept.get(box);
    if (!hit) return null;
    if (hit.width !== width || hit.height !== height || hit.key !== key) {
      this.drop(box);
      return null;
    }
    // re-inserted: a Map iterates in insertion order, oldest first
    this.kept.delete(box);
    this.kept.set(box, hit);
    return hit.surface;
  }

  /** A transparent surface kept for `box` from now on — while it animates,
   *  where `animated` — for the caller to draw under `key`; null where none
   *  is made: too large, or no surface to be had. */
  make(
    box: object,
    width: number,
    height: number,
    key: string,
    animated = false,
    shape: readonly number[] | null = null,
  ): SurfaceLike | null {
    this.drop(box);
    const pixels = width * height;
    if (this.unavailable || !(width > 0 && height > 0)) return null;
    if (pixels > this.budget / 4) return null;
    // a new surface is transparent: ntk clears its pixmap as it makes it
    const surface =
      this.reuse(width, height) ?? newSurface(this.app, width, height);
    if (!surface) {
      this.unavailable = true;
      return null;
    }
    this.kept.set(box, {
      surface,
      width,
      height,
      key,
      animated,
      stale: null,
      shape,
    });
    this.pixels += width * height;
    for (const oldest of this.kept.keys()) {
      if (this.pixels <= this.budget || oldest === box) break;
      this.drop(oldest);
    }
    return surface;
  }

  /**
   * After a build that made every box again for a document that changed
   * only where `move` says: each surface goes to the box that draws what it
   * holds now, with what changed inside it marked to be painted again
   * (`takeStale`), or is given up where `move` answers null. A box's
   * surface is kept across the frames of an animation inside it rather
   * than painted whole at each: Zen Garden 219's sidebar, turned in a
   * perspective, was painted whole every frame for the eight marquees in
   * it.
   */
  carry(
    move: (box: object) => { box: object; stale: StaleRect[] } | null,
  ): void {
    for (const [box, sprite] of [...this.kept]) {
      const to = move(box);
      this.kept.delete(box);
      if (!to) {
        this.pixels -= sprite.width * sprite.height;
        this.release(sprite.surface, sprite.width, sprite.height);
        continue;
      }
      if (to.stale.length) {
        sprite.stale = sprite.stale ? [...sprite.stale, ...to.stale] : to.stale;
      }
      this.kept.set(to.box, sprite);
    }
  }

  /** Marks `rect` of the surface kept for `box` out of date, to be painted
   *  again on it where it is next drawn (`takeStale`). */
  markStale(box: object, rect: StaleRect): void {
    const sprite = this.kept.get(box);
    if (!sprite) return;
    if (sprite.stale) sprite.stale.push(rect);
    else sprite.stale = [rect];
  }

  /** What the surface kept for `box` holds out of date, handed over once. */
  takeStale(box: object): StaleRect[] | null {
    const sprite = this.kept.get(box);
    const stale = sprite?.stale ?? null;
    if (sprite) sprite.stale = null;
    return stale;
  }

  /**
   * After a layout at another width, or under another viewport: the
   * surfaces whose boxes `same` says laid out as they were when drawn are
   * kept, and the rest given up. A layout that moves a box and leaves what
   * it holds as it was — a card of a fixed width in a column a resize
   * narrows — leaves its surface right, where every surface was thrown
   * away and each box drawn again at each width of the drag.
   */
  relaid(same: (box: object, shape: readonly number[]) => boolean): void {
    for (const [box, sprite] of [...this.kept]) {
      if (!sprite.shape || !same(box, sprite.shape)) this.drop(box);
    }
  }

  /** The surface kept for `box` is what is drawn now, and what no later
   *  paint finds: one painted short of a backdrop still being read back. */
  unfinished(box: object): void {
    const sprite = this.kept.get(box);
    if (sprite) sprite.key = '';
  }

  /** Give up the surface kept for `box`, where one is. */
  drop(box: object): void {
    const sprite = this.kept.get(box);
    if (!sprite) return;
    this.kept.delete(box);
    this.pixels -= sprite.width * sprite.height;
    this.release(sprite.surface, sprite.width, sprite.height);
  }

  /** A surface given up, kept for this paint to draw on again where it can
   *  be made transparent and there is room, and destroyed where not. */
  private release(surface: SurfaceLike, width: number, height: number): void {
    const pixels = width * height;
    if (!surface.clear || this.freePixels + pixels > this.budget) {
      this.discard(surface);
      return;
    }
    const key = `${width}x${height}`;
    const list = this.free.get(key);
    if (list) list.push(surface);
    else this.free.set(key, [surface]);
    this.freePixels += pixels;
  }

  /** A surface given up at this size, transparent again; null where none. */
  private reuse(width: number, height: number): SurfaceLike | null {
    const key = `${width}x${height}`;
    const list = this.free.get(key);
    const surface = list?.pop();
    if (!surface) return null;
    if (!list!.length) this.free.delete(key);
    this.freePixels -= width * height;
    try {
      surface.clear!();
    } catch {
      this.discard(surface);
      return null;
    }
    return surface;
  }

  /** Destroy what was given up and no paint drew on again: called as a
   *  paint ends, so nothing outlives the frame that could have used it. */
  trim(): void {
    for (const list of this.free.values()) {
      for (const surface of list) this.discard(surface);
    }
    this.free.clear();
    this.freePixels = 0;
  }

  /** Give up each surface kept for an animation whose box `animates` says
   *  no longer does. */
  sweep(animates: (box: object) => boolean): void {
    for (const [box, sprite] of [...this.kept]) {
      if (sprite.animated && !animates(box)) this.drop(box);
    }
  }

  clear(): void {
    for (const sprite of this.kept.values()) {
      this.release(sprite.surface, sprite.width, sprite.height);
    }
    this.kept.clear();
    this.pixels = 0;
  }

  /** Every surface, kept or given up, destroyed: the element is going. */
  destroy(): void {
    this.clear();
    this.trim();
  }
}
