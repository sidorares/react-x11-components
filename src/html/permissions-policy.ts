// Permissions Policy (W3C), the data half: what a frame's `allow` attribute
// and a response's `Permissions-Policy` header say, read into allowlists,
// and whether an allowlist holds an origin. Pure, and asked by the script
// host (`scripts/host.ts`), which walks a document's frames up to the top
// with it (9.7, "define an inherited policy for feature in container at
// origin").
//
// An origin here is its serialization, and an opaque one is `'null'`,
// which says nothing of which opaque origin it is. So an opaque origin is
// held by no allowlist but `*`, where the specification would have one
// match itself: that is stricter than the specification, never looser —
// a sandboxed frame's document is held by `'src'` in Chromium, and by
// nothing here.

import { parseSfDictionary } from './compression-dictionary.js';

declare const URL: new (url: string) => { origin: string };

/** What a feature is allowed to by default (Permissions Policy 3.2):
 *  everywhere, or the origin of the document it is asked in. */
export type DefaultAllowlist = '*' | 'self';

/** The features whose default allowlist is `*` (the features registry). */
const ANYWHERE: ReadonlySet<string> = new Set([
  'attribution-reporting',
  'browsing-topics',
  'ch-ua',
  'ch-ua-high-entropy-values',
  'ch-ua-mobile',
  'ch-ua-platform',
  'deferred-fetch-minimal',
  'focus-without-user-activation',
  'gamepad',
  'join-ad-interest-group',
  'media-playback-while-not-visible',
  'picture-in-picture',
  'run-ad-auction',
  'storage-access',
  'sync-xhr',
  'unload',
]);

/** The features whose default allowlist is `'self'`. */
const SELF: ReadonlySet<string> = new Set([
  'accelerometer',
  'all-screens-capture',
  'ambient-light-sensor',
  'autoplay',
  'battery',
  'bluetooth',
  'camera',
  'captured-surface-control',
  'ch-device-memory',
  'ch-downlink',
  'ch-dpr',
  'ch-ect',
  'ch-prefers-color-scheme',
  'ch-prefers-reduced-motion',
  'ch-prefers-reduced-transparency',
  'ch-rtt',
  'ch-ua-arch',
  'ch-ua-bitness',
  'ch-ua-form-factors',
  'ch-ua-full-version',
  'ch-ua-full-version-list',
  'ch-ua-model',
  'ch-ua-platform-version',
  'ch-ua-wow64',
  'ch-viewport-height',
  'ch-viewport-width',
  'clipboard-read',
  'clipboard-write',
  'compute-pressure',
  'cross-origin-isolated',
  'deferred-fetch',
  'digital-credentials-create',
  'digital-credentials-get',
  'display-capture',
  'encrypted-media',
  'fullscreen',
  'geolocation',
  'gyroscope',
  'hid',
  'identity-credentials-get',
  'idle-detection',
  'install-on-device-speech-recognition',
  'keyboard-lock',
  'keyboard-map',
  'language-detector',
  'local-fonts',
  'magnetometer',
  'microphone',
  'midi',
  'on-device-speech-recognition',
  'otp-credentials',
  'payment',
  'payment-handler',
  'private-state-token-issuance',
  'private-state-token-redemption',
  'publickey-credentials-create',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'speaker-selection',
  'summarizer',
  'top-level-storage-access',
  'translator',
  'usb',
  'web-app-installation',
  'web-share',
  'webnn',
  'window-management',
  'xr-spatial-tracking',
]);

/** A policy-controlled feature's default allowlist, or null for a name
 *  that is none, which an attribute and a header pass over (9.2, 9.3). */
export function defaultAllowlist(feature: string): DefaultAllowlist | null {
  if (ANYWHERE.has(feature)) return '*';
  if (SELF.has(feature)) return 'self';
  return null;
}

/** An allowlist (4.7): every origin, or those it names. `self` and `src`
 *  are what `'self'` and `'src'` came to as it was read, `'null'` for an
 *  opaque one, which no origin matches. */
export interface Allowlist {
  readonly all: boolean;
  readonly self: string | null;
  readonly src: string | null;
  /** Origins, each serialized, and `scheme://*.host[:port]` for a
   *  header's wildcard. */
  readonly origins: readonly string[];
}

/** A policy directive: each feature named, and its allowlist. */
export type PolicyDirective = ReadonlyMap<string, Allowlist>;

const NONE: PolicyDirective = new Map();

/** A URL's origin, or '' where it does not parse. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/**
 * Permissions Policy 9.3, "parse policy directive", over an `allow`
 * attribute: `feature allowlist; …`, each feature's first entry alone,
 * `'self'` the origin of the document the frame is in, `'src'` the frame's
 * declared origin, and an entry with no allowlist `'src'`. A name that is
 * no feature is passed over, and `'none'` is an allowlist that holds none.
 */
export function parseAllowAttribute(
  value: string,
  containerOrigin: string,
  targetOrigin: string,
): Map<string, Allowlist> {
  const out = new Map<string, Allowlist>();
  for (const declaration of value.split(';')) {
    const tokens = declaration.split(/[\t\n\f\r ]+/).filter(Boolean);
    if (!tokens.length) continue;
    const [feature, ...targets] = tokens as [string, ...string[]];
    if (!defaultAllowlist(feature) || out.has(feature)) continue;
    if (targets.includes('*')) {
      out.set(feature, { all: true, self: null, src: null, origins: [] });
      continue;
    }
    let self: string | null = null;
    let src: string | null = targets.length ? null : targetOrigin;
    const origins: string[] = [];
    for (const target of targets) {
      const lower = target.toLowerCase();
      if (lower === "'self'") self = containerOrigin;
      else if (lower === "'src'") src = targetOrigin;
      else {
        // a URL's origin, where it is one that is not opaque
        const origin = originOf(target);
        if (origin && origin !== 'null') origins.push(origin);
      }
    }
    out.set(feature, { all: false, self, src, origins });
  }
  return out;
}

/** What a frame's container policy is read from, as it stood when the
 *  frame's navigation began. */
export interface ContainerAttributes {
  /** Whether the frame is an `<iframe>`: no other container has one
   *  (9.4, step 1). */
  readonly iframe: boolean;
  readonly allow: string;
  readonly allowfullscreen: boolean;
  /** The frame's declared origin (7.2), `'null'` for an opaque one. */
  readonly declared: string;
  /** The `data:` URL its `src` names, whose origin is the opaque one of the
   *  document it brings and of no other: `'src'` is that document. */
  readonly data?: string;
}

/**
 * Permissions Policy 9.4, "process permissions policy attributes": the
 * `allow` attribute, and `allowfullscreen` as `fullscreen *` where `allow`
 * names no `fullscreen`.
 */
export function containerPolicy(
  container: ContainerAttributes,
  containerOrigin: string,
): PolicyDirective {
  if (!container.iframe) return NONE;
  const policy = parseAllowAttribute(
    container.allow,
    containerOrigin,
    container.declared,
  );
  if (container.allowfullscreen && !policy.has('fullscreen')) {
    policy.set('fullscreen', { all: true, self: null, src: null, origins: [] });
  }
  return policy;
}

/**
 * Permissions Policy 9.1 and 9.2: a response's `Permissions-Policy`, a
 * Structured Field dictionary of each feature and its allowlist — `*`,
 * `self`, an origin as a string, or an inner list of them. A member that
 * names no feature is passed over, and so is a value of any other shape,
 * and a header that does not parse declares nothing.
 */
export function parsePermissionsPolicy(
  headers: readonly (readonly [string, string])[],
  origin: string,
): PolicyDirective {
  const lines = headers
    .filter(([name]) => name.toLowerCase() === 'permissions-policy')
    .map(([, value]) => value);
  if (!lines.length) return NONE;
  const parsed = parseSfDictionary(lines.join(', '));
  if (!parsed) return NONE;
  const out = new Map<string, Allowlist>();
  for (const [feature, value] of parsed) {
    if (!defaultAllowlist(feature)) continue;
    const items =
      value.kind === 'list'
        ? value.value
        : value.kind === 'token' || value.kind === 'string'
          ? [value]
          : [];
    if (items.some((item) => item.kind === 'token' && item.value === '*')) {
      out.set(feature, { all: true, self: null, src: null, origins: [] });
      continue;
    }
    let self: string | null = null;
    const origins: string[] = [];
    for (const item of items) {
      if (item.kind === 'token' && item.value === 'self') self = origin;
      else if (item.kind === 'string') {
        const expression = sourceExpression(item.value);
        if (expression) origins.push(expression);
      }
    }
    out.set(feature, { all: false, self, src: null, origins });
  }
  return out;
}

/** Whether a document lets a request to `origin` say something of a feature
 *  (9.9, "should request be allowed to use feature?"): by what its response
 *  declared, else by the feature's default. */
export function delegates(
  declared: Allowlist | undefined,
  feature: string,
  origin: string,
  own: string,
): boolean {
  if (declared) return allowlistMatches(declared, origin, origin === own);
  return defaultAllowlist(feature) === '*' || origin === own;
}

/** A header's permissions-source-expression (5.1), serialized: an origin,
 *  or one whose host starts with `*.`; null for anything else. */
function sourceExpression(text: string): string | null {
  const wild = /^([a-z][a-z0-9+.-]*):\/\/\*\.([^/:*]+)(:\d+)?\/?$/i.exec(text);
  if (wild) {
    const origin = originOf(`${wild[1]}://${wild[2]}${wild[3] ?? ''}`);
    if (!origin || origin === 'null') return null;
    const [scheme, rest] = origin.split('://') as [string, string];
    return `${scheme}://*.${rest}`;
  }
  const origin = originOf(text);
  return origin && origin !== 'null' && !/[/]{2}[^/]*\*/.test(text)
    ? origin
    : null;
}

/** Whether a wildcard expression holds an origin: the same scheme and
 *  port, and a host under the expression's. */
function wildcardHolds(expression: string, origin: string): boolean {
  const [scheme, rest] = expression.split('://*.') as [string, string];
  if (!origin.startsWith(`${scheme}://`)) return false;
  const host = origin.slice(scheme.length + 3);
  return host.endsWith(`.${rest}`);
}

/**
 * Permissions Policy 4.7, whether an allowlist matches an origin: `*`, the
 * origin `'self'` or `'src'` came to, or one it names. `own` says the
 * origin is that of the document whose declared policy the allowlist is,
 * which its `self` is whatever that origin is, an opaque one among them.
 */
export function allowlistMatches(
  list: Allowlist,
  origin: string,
  own = false,
): boolean {
  if (list.all) return true;
  if (own && list.self !== null) return true;
  if (origin === 'null' || !origin) return false;
  if (list.self === origin || list.src === origin) return true;
  return list.origins.some((expression) =>
    expression.includes('://*.')
      ? wildcardHolds(expression, origin)
      : expression === origin,
  );
}
