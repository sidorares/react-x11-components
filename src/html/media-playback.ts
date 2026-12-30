// What a media element's control bar shows (`media-controls.ts`): whether it
// plays, where it is, how long it is and how loud. Kept by element, apart
// from the rects the players are mounted by (`media.ts`), since a player says
// where it is four times a second and only the bar showing it renders again.
//
// A video's bar is over its picture, so it comes and goes: there while the
// video is paused, while the pointer has moved over it lately, and while it
// is being dragged. That is here too, on a clock a test holds.
import type { Element } from './dom.js';

declare const setTimeout: (fn: () => void, ms: number) => unknown;
declare const clearTimeout: (timer: unknown) => void;

export interface Playback {
  paused: boolean;
  /** Seconds in, and seconds long: `NaN` until something said, `Infinity`
   *  for a live stream. */
  time: number;
  duration: number;
  volume: number;
  muted: boolean;
  fullscreen: boolean;
  /** The pointer moved over the video lately. */
  active: boolean;
  /** Something in the bar is held down. */
  held: boolean;
}

/** How long a video's bar stays after the pointer last moved over it. */
export const CONTROLS_REST_MS = 2500;

/** The clock a video's bar goes away on, which a test holds. */
export const mediaControlsClock = {
  arm: (run: () => void, ms: number): unknown => setTimeout(run, ms),
  disarm: (timer: unknown): void => clearTimeout(timer),
};

const UNHEARD: Playback = {
  paused: true,
  time: 0,
  duration: NaN,
  volume: 1,
  muted: false,
  fullscreen: false,
  active: false,
  held: false,
};

export class PlaybackStore {
  private _now = new WeakMap<Element, Playback>();
  private _listeners = new WeakMap<Element, Set<() => void>>();
  private _rests = new Map<Element, unknown>();

  private _owners = new WeakMap<object, Element>();

  /** `node` is the root of `el`'s bar. */
  own(node: object, el: Element): void {
    this._owners.set(node, el);
  }

  /** The media element whose bar `node` is in, or null. */
  elementOf(node: unknown): Element | null {
    let at = node as { parent?: unknown } | null | undefined;
    while (at) {
      const el = this._owners.get(at);
      if (el) return el;
      at = at.parent as { parent?: unknown } | null | undefined;
    }
    return null;
  }

  has(el: Element): boolean {
    return this._now.has(el);
  }

  get(el: Element): Playback {
    return this._now.get(el) ?? UNHEARD;
  }

  /** Lays `patch` over what is known, and tells who shows it where that
   *  changed something. */
  set(el: Element, patch: Partial<Playback>): void {
    const was = this.get(el);
    const next = { ...was, ...patch };
    let same = this._now.has(el);
    for (const key in patch) {
      const k = key as keyof Playback;
      if (!Object.is(was[k], next[k])) same = false;
    }
    if (same) return;
    this._now.set(el, next);
    for (const listener of [...(this._listeners.get(el) ?? [])]) listener();
  }

  subscribe(el: Element, listener: () => void): () => void {
    let set = this._listeners.get(el);
    if (!set) this._listeners.set(el, (set = new Set()));
    set.add(listener);
    return () => void set.delete(listener);
  }

  /** The pointer moved over `el`: its bar shows, and rests again. */
  poke(el: Element): void {
    const rest = this._rests.get(el);
    if (rest !== undefined) mediaControlsClock.disarm(rest);
    this._rests.set(
      el,
      mediaControlsClock.arm(() => this.rest(el), CONTROLS_REST_MS),
    );
    this.set(el, { active: true });
  }

  /** The pointer left, or has been still long enough. */
  rest(el: Element): void {
    const rest = this._rests.get(el);
    if (rest !== undefined) mediaControlsClock.disarm(rest);
    this._rests.delete(el);
    this.set(el, { active: false });
  }
}

/** `m:ss`, or `h:mm:ss` from an hour on; empty for no time at all. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const all = Math.floor(seconds);
  const s = String(all % 60).padStart(2, '0');
  const m = Math.floor(all / 60) % 60;
  const h = Math.floor(all / 3600);
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
