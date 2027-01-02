// Agent clusters (HTML 7.1.2.2): which documents of a browsing context group
// share one, and so may share what only an agent cluster shares — a
// `WebAssembly.Module` posted between them, `document.domain` — and which are
// kept apart by their origin, as `Origin-Agent-Cluster: ?1` asks.
//
// The host's alone: a page's realm hears its own key (`DomHost.agentCluster`)
// and compares it with a sender's, and nothing it says changes either.
import { publicSuffixNow } from '../cookies.js';
import { itemIsTrue } from './coop.js';
import { headerList } from './sandbox.js';

/** The runtime's `URL`, the part of it read here (`types` is empty). */
declare const URL: new (url: string) => { protocol: string; hostname: string };

/** A document's agent cluster: the key two documents of one group share
 *  where they share a cluster, and whether that key is an origin, which is
 *  what `originAgentCluster` says. */
export interface AgentCluster {
  key: string;
  originKeyed: boolean;
}

/** What each group has placed each origin in (HTML, "historical agent
 *  cluster key map"): true where by its origin. A group is its `DomShared`. */
const HISTORY = new WeakMap<object, Map<string, boolean>>();
/** The groups whose top-level document is cross-origin isolated, by that
 *  document's origin, which puts
 *  every origin in a cluster of its own (`markIsolated`). */
const ISOLATED = new WeakMap<object, string>();
/** A number for each group and each opaque origin, which a key is made of. */
const NUMBERS = new WeakMap<object, number>();
let numbered = 0;
const numberOf = (thing: object): number => {
  let n = NUMBERS.get(thing);
  if (n === undefined) NUMBERS.set(thing, (n = ++numbered));
  return n;
};

/**
 * Whether a response asks for an origin-keyed agent cluster (HTML,
 * "create and initialize a Document object"): its `Origin-Agent-Cluster` a
 * structured item that is the boolean true, parameters and all, on a
 * response whose URL is a secure context's. `?0`, `?2`, `"?1"`, `1` and an
 * inner list ask nothing.
 */
export function requestsOriginKeying(
  headers: [string, string][],
  secure: boolean,
): boolean {
  if (!secure) return false;
  const raw = headerList(headers, 'origin-agent-cluster');
  return raw !== null && itemIsTrue(raw);
}

/** A group's cross-origin isolation mode (HTML 7.1.2.1). */
export type IsolationMode = 'none' | 'logical' | 'concrete';

/** A group whose top-level document asked for cross-origin isolation. */
export function markIsolated(group: object, origin: string): void {
  ISOLATED.set(group, origin);
}

/** The isolation policy that parts a document's cluster from others of its
 *  origin in a group: none of the origin of the top-level document that
 *  isolated the group, which every document of it is isolated as already. */
export function clusterPolicy<T extends string>(
  group: object,
  policy: T,
  origin: string,
): T | 'unsafe-none' {
  return ISOLATED.get(group) === origin ? 'unsafe-none' : policy;
}

/** The cross-origin isolation mode of a group (HTML 7.1.2.1): `none` unless
 *  its top-level document asked for isolation (`markIsolated`), where no realm
 *  of the group has the `SharedArrayBuffer` constructor. One that asked is
 *  `logical`, which is all a process that other sites' documents share can
 *  give, and `concrete` only where the host says of its process that it holds
 *  nothing of anyone who did not consent (docs/prd-cross-origin-isolation.md):
 *  it is then that `crossOriginIsolated` is true and memory is shared. */
export function isolationModeOf(
  group: object,
  granted: boolean,
): IsolationMode {
  if (!ISOLATED.has(group)) return 'none';
  return granted ? 'concrete' : 'logical';
}

/**
 * A host's site (HTML 7.1.1.2, "obtain a site"): its registrable domain, or
 * the host itself where it has none — an IP address, or a public suffix.
 * The Public Suffix List where it is in, and a host's last label until then.
 */
export function registrableSite(host: string): string {
  if (host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  const suffix =
    publicSuffixNow()?.(host) ?? host.slice(host.lastIndexOf('.') + 1);
  if (!suffix || suffix === host || !host.endsWith(`.${suffix}`)) return host;
  const above = host.slice(0, host.length - suffix.length - 1);
  return `${above.slice(above.lastIndexOf('.') + 1)}.${suffix}`;
}

/**
 * The agent cluster a document of `origin` comes into in `group` (HTML
 * 7.1.2.2, "obtain an agent cluster key"): its site, unless the group is
 * cross-origin isolated, or has placed the origin before — by its origin or
 * its site, whatever this document asks — or this is the first of its origin
 * there and asked for its origin. An opaque origin is its own cluster,
 * `opaque` the one it is.
 */
export function agentClusterOf(
  group: object,
  origin: string,
  opaque: object | null,
  requests: boolean,
  /** Its document's isolation policy, where it has one: its cluster is then
   *  its origin's and that policy's, which the group's history neither
   *  decides nor remembers. */
  isolation = 'unsafe-none',
): AgentCluster {
  isolation = clusterPolicy(group, isolation, origin);
  const prefix =
    `g${numberOf(group)} ` +
    (isolation === 'unsafe-none' ? '' : `${isolation} `);
  if (origin === 'null' || opaque) {
    return {
      key: `${prefix}o${opaque ? numberOf(opaque) : ++numbered}`,
      originKeyed: true,
    };
  }
  if (isolation !== 'unsafe-none') {
    return { key: `${prefix}${origin}`, originKeyed: true };
  }
  let history = HISTORY.get(group);
  if (!history) HISTORY.set(group, (history = new Map()));
  let byOrigin = ISOLATED.has(group);
  if (!byOrigin) {
    const placed = history.get(origin);
    if (placed === undefined) {
      byOrigin = requests;
      history.set(origin, byOrigin);
    } else byOrigin = placed;
  }
  if (byOrigin) return { key: `${prefix}${origin}`, originKeyed: true };
  return { key: `${prefix}site ${originSite(origin)}`, originKeyed: false };
}

/**
 * A tuple origin's site, as `Origin.isSameSite` compares them and an agent
 * cluster is keyed by (HTML 7.1.1.2, "obtain a site"): its scheme and its
 * host's registrable domain. What does not parse is its own site.
 */
export function originSite(serialized: string): string {
  let url: { protocol: string; hostname: string };
  try {
    url = new URL(serialized);
  } catch {
    return serialized;
  }
  return `${url.protocol}//${registrableSite(url.hostname)}`;
}
