// Client hints (RFC 8942; Client Hints Infrastructure, WICG): what a server
// asks to be told of the browser and its machine in `Accept-CH`, sent with
// the requests made of it after that.
//
// **A policy a host hands in** (`HtmlNetworkOptions.clientHints`, and the
// same one to `HtmlScripts.clientHints`): with none, no request carries a
// hint and no `Accept-CH` is read. What a hint says is the host's to hand
// over (`values`), and one it says nothing of is never sent.
//
// What a site asked for is kept by its origin, in memory, from the responses
// of top-level navigations alone, and goes with its data: `Clear-Site-Data`,
// and a cookie jar's `clear`. Another origin is told of a hint only where the
// document's Permissions Policy delegates it, which the document says
// (`DomHost.clientHintsFor`): nothing here sends one anywhere by itself.

import type { UrlClass } from './scripts/platform.js';
import { roundedMemory } from './devices.js';
import { trustworthy } from './fetch-metadata.js';

declare const URL: UrlClass;

/** What a host says of the machine and its user, each left out where it
 *  says nothing. */
export interface HtmlClientHintValues {
  /** In GiB; what is sent is `navigator.deviceMemory`'s rounding of it. */
  deviceMemory?: number;
  /** Where a new document will be shown: a document's own requests say its
   *  own. In CSS pixels. */
  viewport?: { width: number; height: number; devicePixelRatio?: number };
  colorScheme?: 'light' | 'dark';
  reducedMotion?: boolean;
  reducedTransparency?: boolean;
  /** What is known of the connection: its round trip in milliseconds, its
   *  speed in megabits a second, and which cellular network is as fast. */
  connection?: {
    rtt: number;
    downlink: number;
    effectiveType: 'slow-2g' | '2g' | '3g' | '4g';
  };
  /** The version of the operating system. */
  platformVersion?: string;
}

export interface HtmlClientHintsOptions {
  /** Asked as each request is made. */
  values?: () => HtmlClientHintValues;
}

/** Each hint, by the policy-controlled feature that says who is told. */
const FEATURES: Readonly<Record<string, string>> = {
  'sec-ch-ua': 'ch-ua',
  'sec-ch-ua-mobile': 'ch-ua-mobile',
  'sec-ch-ua-platform': 'ch-ua-platform',
  'sec-ch-ua-arch': 'ch-ua-arch',
  'sec-ch-ua-bitness': 'ch-ua-bitness',
  'sec-ch-ua-form-factors': 'ch-ua-form-factors',
  'sec-ch-ua-full-version': 'ch-ua-full-version',
  'sec-ch-ua-full-version-list': 'ch-ua-full-version-list',
  'sec-ch-ua-model': 'ch-ua-model',
  'sec-ch-ua-platform-version': 'ch-ua-platform-version',
  'sec-ch-ua-wow64': 'ch-ua-wow64',
  'sec-ch-device-memory': 'ch-device-memory',
  'device-memory': 'ch-device-memory',
  'sec-ch-dpr': 'ch-dpr',
  dpr: 'ch-dpr',
  'sec-ch-viewport-width': 'ch-viewport-width',
  'viewport-width': 'ch-viewport-width',
  'sec-ch-viewport-height': 'ch-viewport-height',
  'sec-ch-prefers-color-scheme': 'ch-prefers-color-scheme',
  'sec-ch-prefers-reduced-motion': 'ch-prefers-reduced-motion',
  'sec-ch-prefers-reduced-transparency': 'ch-prefers-reduced-transparency',
  rtt: 'ch-rtt',
  downlink: 'ch-downlink',
  ect: 'ch-ect',
};

/** The hints sent without being asked for: what the `User-Agent` says. */
const LOW_ENTROPY = ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform'];

export type HintHeaders = Record<string, string>;

/** `Accept-CH`'s value, a list of tokens (RFC 8942, 3.1): the hints in it
 *  this knows, and none of one that does not parse. */
export function acceptedHints(field: string): string[] {
  const names = field.split(',').map((name) => name.trim().toLowerCase());
  return names.every((name) => /^[a-z][\w-]*$/.test(name))
    ? names.filter((name) => name in FEATURES)
    : [];
}

/** `<meta http-equiv=Delegate-CH>`'s value: each hint, and the origins it is
 *  delegated to; nothing of one that does not parse. */
export function delegatedHints(content: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of content.split(';')) {
    const [name, ...to] = part.trim().split(/\s+/);
    if (!name && !to.length) continue;
    const hint = name.toLowerCase();
    if (!/^[a-z][\w-]*$/.test(hint)) return new Map();
    const origins: string[] = [];
    for (const url of to) {
      try {
        origins.push(new URL(url).origin);
      } catch {
        return new Map();
      }
    }
    if (hint in FEATURES) out.set(hint, origins);
  }
  return out;
}

const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
};

export class HtmlClientHints {
  private readonly _values: () => HtmlClientHintValues;
  /** What each origin asked for, by its last top-level document that said. */
  private readonly _granted = new Map<string, ReadonlySet<string>>();

  constructor(options: HtmlClientHintsOptions = {}) {
    this._values = options.values ?? (() => ({}));
  }

  /** The hints a site's documents may send as they are shown. */
  granted(url: string): ReadonlySet<string> {
    return this._granted.get(originOf(url)) ?? new Set();
  }

  /** Forget what sites asked for: every one, or a host and those under it. */
  clear(host?: string): void {
    if (host === undefined) return this._granted.clear();
    for (const origin of [...this._granted.keys()]) {
      const at = new URL(origin).hostname;
      if (at === host || at.endsWith(`.${host}`)) this._granted.delete(origin);
    }
  }

  /** What a top-level navigation to `url` carries: no policy holds it, since
   *  the site it goes to is the one that asked. */
  navigation(
    url: string,
    userAgent: string,
    viewport?: HtmlClientHintValues['viewport'],
  ): HintHeaders {
    return trustworthy(url)
      ? this.headers(this.granted(url), userAgent, viewport, () => true)
      : {};
  }

  /**
   * What a response says of its site's hints: `Accept-CH` of a top-level
   * navigation's, and `Clear-Site-Data`, which comes after it, where the
   * document it was asked for by is of the site (`own`). Answers whether the
   * navigation is to be made again for a hint `Critical-CH` names (Client
   * Hints Reliability): one asked for, that can be said and was not.
   */
  learn(
    url: string,
    field: (name: string) => string | null,
    own: boolean,
    /** What a top-level navigation sent, null for any other request. */
    sent: HintHeaders | null,
    again: () => HintHeaders,
  ): boolean {
    if (!trustworthy(url)) return false;
    const origin = originOf(url);
    const accept = sent ? field('accept-ch') : null;
    const asked = accept === null ? [] : acceptedHints(accept);
    if (asked.length) this._granted.set(origin, new Set(asked));
    else if (accept !== null) this._granted.delete(origin);
    const clears = field('clear-site-data');
    if (own && clears && /"(?:cache|cookies|clientHints|\*)"/.test(clears)) {
      this._granted.delete(origin);
      return false;
    }
    const critical = asked.length ? field('critical-ch') : null;
    if (critical === null || !sent) return false;
    const now = again();
    return acceptedHints(critical).some(
      (name) => asked.includes(name) && name in now && !(name in sent),
    );
  }

  /** The hints of `names`, and those sent unasked, that `allowed` lets
   *  through by their feature and that there is something to say of. */
  headers(
    names: Iterable<string>,
    userAgent: string,
    viewport: HtmlClientHintValues['viewport'],
    allowed: (feature: string, hint: string) => boolean,
  ): HintHeaders {
    const out: HintHeaders = {};
    let values: HtmlClientHintValues | null = null;
    for (const name of new Set([...LOW_ENTROPY, ...names])) {
      if (!allowed(FEATURES[name], name)) continue;
      values ??= this._values();
      const said = valueOf(name, values, viewport, userAgent);
      if (said !== null) out[name] = said;
    }
    return out;
  }
}

function valueOf(
  name: string,
  values: HtmlClientHintValues,
  viewport: HtmlClientHintValues['viewport'],
  userAgent: string,
): string | null {
  const view = viewport ?? values.viewport;
  const said = (value: string | number | undefined): string | null =>
    value === undefined ? null : `${value}`;
  const flag = (on: boolean | undefined): string | null =>
    on === undefined ? null : on ? '"reduce"' : '"no-preference"';
  const ua = name.startsWith('sec-ch-ua') ? userAgentHints(userAgent) : null;
  const listed = (brands: UaBrand[]): string =>
    brands.map((b) => `${quoted(b.brand)};v=${quoted(b.version)}`).join(', ');
  switch (name.replace(/^sec-ch-/, '')) {
    case 'ua':
      return listed(ua!.brands);
    case 'ua-mobile':
      return ua!.mobile ? '?1' : '?0';
    case 'ua-platform':
      return quoted(ua!.platform);
    case 'ua-arch':
      return quoted(ua!.architecture);
    case 'ua-bitness':
      return quoted(ua!.bitness);
    case 'ua-form-factors':
      return quoted(ua!.mobile ? 'Mobile' : 'Desktop');
    case 'ua-full-version':
      return quoted(ua!.fullVersion);
    case 'ua-full-version-list':
      return listed(ua!.fullVersionList);
    case 'ua-model':
      return '""';
    case 'ua-platform-version':
      return quoted(values.platformVersion ?? '');
    case 'ua-wow64':
      return '?0';
    case 'device-memory':
      return said(roundedMemory(values.deviceMemory) ?? undefined);
    case 'dpr':
      return said(view?.devicePixelRatio);
    case 'viewport-width':
      return said(view && Math.ceil(view.width));
    case 'viewport-height':
      return said(view && Math.ceil(view.height));
    case 'prefers-color-scheme':
      return values.colorScheme ? quoted(values.colorScheme) : null;
    case 'prefers-reduced-motion':
      return flag(values.reducedMotion);
    case 'prefers-reduced-transparency':
      return flag(values.reducedTransparency);
    // coarse, so that neither tells one connection from another (Network
    // Information, "privacy considerations")
    case 'rtt':
      return said(
        values.connection &&
          Math.min(3000, Math.round(values.connection.rtt / 50) * 50),
      );
    case 'downlink':
      return said(
        values.connection &&
          Math.min(10, Math.round(values.connection.downlink * 20) / 20),
      );
    case 'ect':
      return said(values.connection?.effectiveType);
  }
  return null;
}

const quoted = (text: string): string =>
  `"${text.replace(/[^ -~]/g, '').replace(/["\\]/g, '\\$&')}"`;

export interface UaBrand {
  brand: string;
  version: string;
}

/** What the user agent string says, as `navigator.userAgentData` and the
 *  `Sec-CH-UA-*` headers say it (User-Agent Client Hints). */
export interface UaHints {
  brands: UaBrand[];
  fullVersionList: UaBrand[];
  fullVersion: string;
  mobile: boolean;
  platform: string;
  architecture: string;
  bitness: string;
}

/** The compatibility tokens every browser's string carries. */
const COMPAT = /^(Mozilla|AppleWebKit|Safari|Gecko|KHTML|Version|Mobile|like)$/;

/** The products a user agent string names (6.1): Chrome's as Chromium's and
 *  Google Chrome's, as Chrome sends them, and otherwise each `Name/version`
 *  that is no compatibility token, or the first bare product after the
 *  system comment, with the version it has. */
function productsOf(userAgent: string): UaBrand[] {
  const chrome = /Chrome\/([\d.]+)/.exec(userAgent);
  if (chrome) {
    const edge = /Edg\/([\d.]+)/.exec(userAgent);
    return [
      { brand: 'Chromium', version: chrome[1] },
      edge
        ? { brand: 'Microsoft Edge', version: edge[1] }
        : { brand: 'Google Chrome', version: chrome[1] },
    ];
  }
  const found: UaBrand[] = [];
  const rest = userAgent.replace(/\([^)]*\)/g, ' ');
  for (const m of rest.matchAll(/([A-Za-z][\w.-]*)(?:\/([\d.]+))?/g)) {
    if (COMPAT.test(m[1])) continue;
    found.push({ brand: m[1], version: m[2] ?? '' });
    if (!m[2]) break;
  }
  return found.slice(0, 2);
}

const PLATFORMS: readonly [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/Macintosh|Mac OS X/, 'macOS'],
  [/CrOS/, 'Chrome OS'],
  [/Linux|X11/, 'Linux'],
];

let lastHints: { userAgent: string; hints: UaHints } | null = null;

export function userAgentHints(userAgent: string): UaHints {
  if (lastHints?.userAgent === userAgent) return lastHints.hints;
  const products = productsOf(userAgent);
  const major = (version: string): string => version.split('.')[0];
  const fullVersion = products[0]?.version ?? '';
  // with the GREASE brand (6.2) Chromium's algorithm makes of the first
  // product's major version, in an order of its version's, so a server
  // cannot read a position
  const n = Number(major(fullVersion)) || 0;
  const chars = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
  const grease = ['8', '99', '24'][n % 3];
  const listOf = (full: boolean): UaBrand[] => {
    const brands = [
      ...products.map((p) => ({
        brand: p.brand,
        version: full ? p.version : major(p.version),
      })),
      {
        brand: `Not${chars[n % chars.length]}A${chars[(n + 1) % chars.length]}Brand`,
        version: full ? `${grease}.0.0.0` : grease,
      },
    ];
    const shift = n % brands.length;
    return [...brands.slice(shift), ...brands.slice(0, shift)];
  };
  const arch = (globalThis as { process?: { arch?: string } }).process?.arch;
  const hints: UaHints = {
    brands: listOf(false),
    fullVersionList: listOf(true),
    fullVersion,
    mobile: /Mobile/.test(userAgent),
    platform: PLATFORMS.find(([sign]) => sign.test(userAgent))?.[1] ?? '',
    architecture: arch === 'arm64' || arch === 'arm' ? 'arm' : 'x86',
    bitness: arch === 'ia32' || arch === 'arm' ? '32' : '64',
  };
  lastHints = { userAgent, hints };
  return hints;
}
