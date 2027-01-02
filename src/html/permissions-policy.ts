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
// match itself: that is stricter than the specification, never looser. The
// host makes the two exceptions, by where the frame is: the document of the
// `data:` URL its `src` names, and a sandboxed one of its `src`'s address
// (`_containerValue` in `scripts/host.ts`).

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
  // no registry's: what Chromium has a frame's scroll into view stop at
  'vertical-scroll',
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

/** Features read in a policy and used by nothing here: a page is not told
 *  they are supported, since it takes that for the feature. */
const UNUSED: ReadonlySet<string> = new Set([
  'all-screens-capture',
  'attribution-reporting',
  'bluetooth',
  'browsing-topics',
  'captured-surface-control',
  'identity-credentials-get',
  'join-ad-interest-group',
  'language-detector',
  'on-device-speech-recognition',
  'private-state-token-issuance',
  'private-state-token-redemption',
  'run-ad-auction',
  'summarizer',
  'translator',
]);

/** The features a page's `permissionsPolicy.features()` lists. */
export function supportedFeatures(): string[] {
  return [...ANYWHERE, ...SELF].filter((name) => !UNUSED.has(name)).sort();
}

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
  /** Origins, each serialized, and a header's wildcards: `scheme:`, and
   *  `scheme://host:port` with a `*` or a `*.` for the host or a `*` for
   *  the port. */
  readonly origins: readonly string[];
  /** The endpoint a header's declaration has its violations sent to. */
  readonly reportTo?: string;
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
        // a URL's origin, where it is one that is not opaque, and no
        // wildcard, which only a header has
        const origin = originOf(target);
        if (origin && origin !== 'null' && !origin.includes('*')) {
          origins.push(origin);
        }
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
  /** Whether its `credentialless` was set, an `<iframe>`'s alone. */
  readonly credentialless?: boolean;
  readonly allow: string;
  readonly allowfullscreen: boolean;
  /** The frame's declared origin (7.2), `'null'` for an opaque one. */
  readonly declared: string;
  /** The `data:` URL its `src` names, whose origin is the opaque one of the
   *  document it brings and of no other: `'src'` is that document. */
  readonly data?: string;
  /** The address its `src` names, where a sandbox takes its origin away. */
  readonly sandboxed?: string;
  /** Its `src` as it was written, for a report. */
  readonly src?: string;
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
 * and a header that does not parse declares nothing. `header` is
 * `Permissions-Policy-Report-Only` for what is only reported.
 */
export function parsePermissionsPolicy(
  headers: readonly (readonly [string, string])[],
  origin: string,
  header = 'permissions-policy',
): PolicyDirective {
  const lines = headers
    .filter(([name]) => name.toLowerCase() === header)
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
    const reportTo = value.params?.['report-to'];
    const to = reportTo === undefined ? undefined : { reportTo };
    if (items.some((item) => item.kind === 'token' && item.value === '*')) {
      out.set(feature, {
        all: true,
        self: null,
        src: null,
        origins: [],
        ...to,
      });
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
    out.set(feature, { all: false, self, src: null, origins, ...to });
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

/** An allowlist as a page reads it (Permissions Policy 6.1,
 *  `getAllowlistForFeature()`), in order, as Chromium has it. */
export function allowlistText(list: Allowlist): string[] {
  if (list.all) return ['*'];
  return [
    ...new Set([
      ...(list.self === null ? [] : [list.self]),
      ...(list.src === null ? [] : [list.src]),
      ...list.origins,
    ]),
  ].sort();
}

/** A header's permissions-source-expression (5.1), serialized: an origin, a
 *  scheme alone, or an origin with a wildcard for its host, the start of
 *  its host or its port; null for anything else. */
function sourceExpression(text: string): string | null {
  const scheme = /^[a-z][a-z0-9+.-]*:$/i.exec(text);
  if (scheme) return text.toLowerCase();
  const wild =
    /^([a-z][a-z0-9+.-]*):\/\/(\*(?=[:/]|$)|\*\.)?([^/:*?#@]*)(:\*|:\d+)?\/?$/i.exec(
      text,
    );
  const [, name, star, host, port] = wild ?? [];
  if (star || port === ':*') {
    // `*` is a whole host, and any other wildcard needs one after it
    if ((star === '*') === !!host) return null;
    const origin = originOf(
      `${name}://${host || 'x'}${port === ':*' ? '' : (port ?? '')}`,
    );
    if (!origin || origin === 'null') return null;
    const rest = origin.slice(origin.indexOf('://') + 3);
    return (
      `${name!.toLowerCase()}://` +
      (star === '*' ? `*${rest.slice(1)}` : `${star ?? ''}${rest}`) +
      (port === ':*' ? port : '')
    );
  }
  const origin = originOf(text);
  return origin && origin !== 'null' && !/[/]{2}[^/]*\*/.test(text)
    ? origin
    : null;
}

/** Whether a wildcard expression holds an origin: the scheme it names, a
 *  host it is or is under, and its port, each but what a `*` stands for. */
function wildcardHolds(expression: string, origin: string): boolean {
  if (expression.endsWith(':') && !expression.includes('//')) {
    return origin.startsWith(`${expression}//`);
  }
  const parts = (text: string): string[] =>
    /^([^:]+):\/\/(\[[^\]]*\]|[^:]*)(:.*)?$/.exec(text)?.slice(1) ?? [];
  const [scheme, host, port] = parts(expression);
  const [ofScheme, ofHost, ofPort] = parts(origin);
  if (scheme !== ofScheme || !host || !ofHost) return false;
  if (port !== ':*' && port !== ofPort) return false;
  return host.startsWith('*')
    ? ofHost.endsWith(host.slice(1))
    : host === ofHost;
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
    expression.includes('*') || expression.endsWith(':')
      ? wildcardHolds(expression, origin)
      : expression === origin,
  );
}
