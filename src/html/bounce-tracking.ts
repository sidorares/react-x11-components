// Bounce tracking mitigations (Navigational-Tracking Mitigations, Privacy
// CG): a site a tab only passes through on its way somewhere else, sent on
// by a redirect with nobody having pressed anything there, is one a tracker
// uses to read its own first-party cookies where another site's are blocked.
// What such a site keeps is let go of, unless its user has used it.
//
// **A policy a host hands in** (`HtmlScripts.bounceTracking`): with none,
// nothing is noted of where a window has been. It lives in memory, for as
// long as the object, and its host says when it is to act (`run`).

import type { CookieJar } from './cookies.js';

export interface BounceTrackingOptions {
  /** Whose sites are told apart, and whose cookies are let go of. */
  cookies: CookieJar;
  /** Told each site whose cookies were let go of, by its registrable
   *  domain, for whatever else a host keeps of it. */
  onClear?: (domain: string) => void;
  /** How long after a bounce its site has to be used, in milliseconds.
   *  Default an hour. */
  grace?: number;
  /** How long a site stays used after a press or a key on it, in
   *  milliseconds. Default 45 days. */
  interaction?: number;
  now?: () => number;
}

/** How long after a page came in it still counts as passing its window on:
 *  a later navigation with no press is one the user watched it make. */
const CLIENT_REDIRECT_MS = 10_000;

/** A window's way since its user last sent it anywhere. */
interface Way {
  /** Where it set out from. */
  initial: string | null;
  /** The sites that passed it on, and where it is now. */
  passed: Set<string>;
  current: string | null;
  at: number;
  /** Whether its document has been pressed or typed in. */
  used: boolean;
  closed: boolean;
  /** Which of all documents it holds now. */
  visit: number;
}

export class BounceTracking {
  private readonly _options: BounceTrackingOptions;
  private readonly _now: () => number;
  private _visits = 0;
  private readonly _ways = new Map<object, Way>();
  /** The sites that only passed a window on, and when. */
  private readonly _bounced = new Map<string, number>();
  /** When each site was last used. */
  private readonly _used = new Map<string, number>();

  constructor(options: BounceTrackingOptions) {
    this._options = options;
    this._now = options.now ?? Date.now;
  }

  /** A document came into a window, through `redirects`. `sent` is whether
   *  a document sent the window there, where a host's own navigation, its
   *  user's, is none. Answers what to call as the document goes: with no
   *  other in its place by then, the window is closed. */
  navigated(
    window: object,
    url: string,
    redirects: readonly string[] = [],
    sent = true,
  ): () => void {
    const now = this._now();
    const site = this._site(url);
    let way = this._ways.get(window);
    if (!way || !sent || way.used || now - way.at > CLIENT_REDIRECT_MS) {
      if (way) this._over(way, now);
      way = {
        // a window's first page is where it set out from
        initial: way ? way.current : site,
        passed: new Set(),
        current: null,
        at: now,
        used: false,
        closed: false,
        visit: 0,
      };
      this._ways.set(window, way);
    } else if (way.current) way.passed.add(way.current);
    for (const hop of redirects) {
      const through = this._site(hop);
      if (through) way.passed.add(through);
    }
    way.current = site;
    way.at = now;
    way.used = false;
    way.closed = false;
    const visit = (way.visit = ++this._visits);
    return () => {
      const last = this._ways.get(window);
      if (last?.visit === visit) last.closed = true;
    };
  }

  /** Its user pressed or typed in a window. */
  activated(window: object): void {
    const way = this._ways.get(window);
    if (!way) return;
    way.used = true;
    if (way.current) this._used.set(way.current, this._now());
  }

  /**
   * Let go of what the sites that only passed a window on keep, and which
   * they were: those whose time to be used is over, or every one there is
   * with `force`, as WebDriver's "run bounce tracking mitigations" has it.
   */
  run(force = false): string[] {
    const now = this._now();
    for (const [window, way] of this._ways) {
      if (!way.closed && now - way.at <= CLIENT_REDIRECT_MS) continue;
      this._over(way, now);
      // what is still open goes on from where it is
      if (way.closed) this._ways.delete(window);
      else {
        way.initial = way.current;
        way.passed.clear();
      }
    }
    const cleared: string[] = [];
    for (const [site, at] of this._bounced) {
      if (!force && now - at < (this._options.grace ?? 3_600_000)) continue;
      this._bounced.delete(site);
      if (this._isUsed(site, now)) continue;
      this._options.cookies.clear(site);
      this._options.onClear?.(site);
      cleared.push(site);
    }
    return cleared;
  }

  /** A way that is over: each site that passed the window on, and is
   *  neither where it set out from nor where it ended, bounced it. */
  private _over(way: Way, now: number): void {
    for (const site of way.passed) {
      if (site === way.initial || site === way.current) continue;
      if (!this._isUsed(site, now)) this._bounced.set(site, now);
    }
  }

  private _isUsed(site: string, now: number): boolean {
    const at = this._used.get(site);
    return (
      at !== undefined &&
      now - at < (this._options.interaction ?? 45 * 24 * 3_600_000)
    );
  }

  /** A URL's registrable domain, or null where it has none. */
  private _site(url: string): string | null {
    return this._options.cookies.site(url)?.replace(/^[a-z]+:\/\//, '') ?? null;
  }
}
