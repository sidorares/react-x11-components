// <Html scripts> — Soft Navigations (WICG): which of the page's work came of
// a user's interaction, and the `soft-navigation` and
// `interaction-contentful-paint` entries that come of a URL and a paint both
// being one's. Source text, as `dom.ts` is: it runs in the page's realm and
// closes over nothing.
//
// Nothing of it runs until a page observes one of the two types
// (`watchSoft` in `dom.ts`). From then on the interaction under way is a
// number the host's store keeps beside the scheduling state
// (`schedulingStore`), so an `await` of the page's finds it again, and the
// host marks each node the page changes under one (`SoftPaints`).

export interface SoftNavigationDeps {
  bridge(op: string, a?: unknown): unknown;
  now(): number;
  /** An interaction's larger paint, and a soft navigation, as entries
   *  (`resource-timing.ts`), told and kept. */
  paint(context: unknown, largest: unknown, paintTime: number): unknown;
  navigation(context: unknown, paintTime: number): void;
  /** The navigation id moves on. */
  navigated(): void;
}

/** What the facade calls of it. */
export interface SoftNavigation {
  /** The interaction the page's code runs for now, 0 for none. */
  current(): number;
  /** `fn` run for an interaction, or for none, and what was there put back. */
  within<T>(id: number, fn: () => T): T;
  /** A callback kept for later, to run for the interaction there is now. */
  bound<F>(fn: F): F;
  /** An event of an interaction is dispatched: what runs it for the one. */
  began(id: number, startTime: number): void;
  /** The user scrolled. */
  scrolled(): void;
  /** The document's own session came to `url`, by a navigation of `type`. */
  committed(type: string, url: string): void;
  /** What each interaction painted that is larger than what it had. */
  painted(found: [id: number, largest: () => unknown][], at: number): void;
}

export function installSoftNavigation(
  deps: SoftNavigationDeps,
  url: string,
): SoftNavigation {
  'use strict';
  interface Context {
    id: number;
    start: number;
    /** When its first paint was; -1 before it. */
    first: number;
    /** The user acted or scrolled since it painted: it is told of no more. */
    over: boolean;
    url: string | null;
    type: string;
    committed: boolean;
    largest: unknown;
  }
  /** The interactions there have been, the last of them: a page that
   *  listens for a week of clicks keeps no more. */
  const MOST = 200;
  const contexts = new Map<number, Context>();
  /** The one whose URL the document last went to. */
  let candidate: Context | null = null;
  const apply = Reflect.apply;

  const current = (): number => Number(deps.bridge('interaction')) || 0;
  const within = <T>(id: number, fn: () => T): T => {
    const was = current();
    if (was === id) return fn();
    deps.bridge('enterInteraction', id);
    try {
      return fn();
    } finally {
      deps.bridge('enterInteraction', was);
    }
  };
  /** Each that painted ends at the next input or scroll. */
  const end = (but: number): void => {
    for (const c of contexts.values()) {
      if (c.id !== but && c.first >= 0) c.over = true;
    }
  };
  const evaluate = (c: Context): void => {
    if (c.committed || candidate !== c || c.url === null || c.first < 0) return;
    c.committed = true;
    deps.navigated();
    deps.navigation(c, c.first);
  };

  return {
    current,
    within,
    bound<F>(fn: F): F {
      const id = current();
      if (!id || typeof fn !== 'function') return fn;
      return function (this: unknown, ...args: unknown[]) {
        return within(id, () => apply(fn as never, this, args));
      } as F;
    },
    began(id, startTime) {
      end(id);
      if (contexts.has(id)) return;
      contexts.set(id, {
        id,
        start: startTime,
        first: -1,
        over: false,
        url: null,
        type: '',
        committed: false,
        largest: null,
      });
      if (contexts.size > MOST) {
        contexts.delete(contexts.keys().next().value as number);
      }
    },
    scrolled: () => end(0),
    committed(type, to) {
      if (to === url) return;
      url = to;
      const c = contexts.get(current());
      if (!c) return;
      if (c.url === null) {
        c.url = to;
        c.type = type;
      }
      candidate = c;
      evaluate(c);
    },
    painted(found, at) {
      const those: [Context, () => unknown][] = [];
      for (const [id, largest] of found) {
        const c = contexts.get(id);
        if (c && !c.over) those.push([c, largest]);
      }
      // the navigations first, whose number the paints' entries have
      for (const [c] of those) {
        if (c.first < 0) c.first = at;
        evaluate(c);
      }
      for (const [c, largest] of those)
        c.largest = deps.paint(c, largest(), at);
    },
  };
}
