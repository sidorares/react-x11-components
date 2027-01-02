// Network Error Logging (W3C): a server's `NEL` header asks for reports of
// what came of the requests a browser made of its origin, sent to the
// endpoints its `Report-To` header names.
//
// **Off unless a host turns it on** (`HtmlNetworkOptions.networkErrorLogging`):
// a report says when and how a reader's machine reached a server, to an
// address of that server's choosing, and an application that never said so
// sends none. `network.ts` hands each hop here (`_send`); with it off there
// is nothing here to hand one to.

import type { UrlClass, UrlLike } from './scripts/platform.js';

declare const URL: UrlClass;

/** What the network hands over of a hop that came to an end. */
export interface NetworkOutcome {
  url: string;
  method: string;
  referrer: string;
  /** How long it took, in milliseconds. */
  elapsed: number;
  /** The response's status and headers, or null where none came. */
  response: { status: number; headers: [string, string][] } | null;
  /** What it failed with, where none came. */
  error?: unknown;
}

/** How a report goes out: the network's own way of sending, which reports
 *  nothing of itself. */
export type SendReport = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; headers: { get(name: string): string | null } }>;

interface Policy {
  group: string;
  until: number;
  subdomains: boolean;
  success: number;
  failure: number;
}

interface Endpoints {
  until: number;
  subdomains: boolean;
  urls: string[];
}

/** An origin's policy and its reporting groups. */
interface Kept {
  policy: Policy | null;
  groups: Map<string, Endpoints>;
}

/** Each object of a header that is JSON values separated by commas
 *  (`json-field-value`), or none where it is no JSON. */
function jsonField(text: string | null): Record<string, unknown>[] {
  if (!text) return [];
  try {
    const list: unknown = JSON.parse(`[${text}]`);
    return (list as unknown[]).filter(
      (each): each is Record<string, unknown> =>
        !!each && typeof each === 'object' && !Array.isArray(each),
    );
  } catch {
    return [];
  }
}

const seconds = (value: unknown): number | null =>
  typeof value === 'number' && value >= 0 ? value : null;
const fraction = (value: unknown, otherwise: number): number =>
  typeof value === 'number' && value >= 0 && value <= 1 ? value : otherwise;

/** A failure as the standard names it (4, "predefined network error types"),
 *  with the phase it was in, by what node's sockets say. */
function failureOf(error: unknown): { type: string; phase: string } {
  let code = '';
  for (
    let at = error as { code?: unknown; cause?: unknown } | undefined, n = 0;
    at && n < 5 && !code;
    at = at.cause as typeof at, n += 1
  ) {
    if (typeof at.code === 'string') code = at.code;
  }
  if (code === 'ENOTFOUND')
    return { type: 'dns.name_not_resolved', phase: 'dns' };
  if (code === 'EAI_AGAIN') return { type: 'dns.unreachable', phase: 'dns' };
  const tcp: Record<string, string> = {
    ECONNREFUSED: 'tcp.refused',
    ECONNRESET: 'tcp.reset',
    ETIMEDOUT: 'tcp.timed_out',
    EHOSTUNREACH: 'tcp.address_unreachable',
    ENETUNREACH: 'tcp.address_unreachable',
    UND_ERR_CONNECT_TIMEOUT: 'tcp.timed_out',
  };
  if (tcp[code]) return { type: tcp[code], phase: 'connection' };
  if (/^(?:ERR_TLS|CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO)/.test(code)) {
    return { type: 'tls.cert.invalid', phase: 'connection' };
  }
  return { type: 'unknown', phase: 'application' };
}

declare const setTimeout: (run: () => void, ms: number) => unknown;

interface QueuedReport {
  at: number;
  report: object;
}
/** How long a report waits for others to go with. */
const DELIVERY_MS = 100;

export class NetworkErrorLog {
  private readonly _origins = new Map<string, Kept>();

  constructor(
    private readonly _sendReport: SendReport,
    private readonly _userAgent: () => string,
    private readonly _random: () => number = Math.random,
    private readonly _delay = DELIVERY_MS,
  ) {}

  /** A hop came to an end: what its headers ask for is kept, and it is
   *  reported where the policy of its origin says. */
  note(outcome: NetworkOutcome): void {
    let url: UrlLike;
    try {
      url = new URL(outcome.url);
    } catch {
      return;
    }
    // a policy is a secure origin's alone (3.2)
    if (url.protocol !== 'https:') return;
    if (outcome.response) this._keep(url.origin, outcome.response.headers);
    this._report(url, outcome);
  }

  private _keep(origin: string, headers: [string, string][]): void {
    const field = (name: string): string | null => {
      const values = headers
        .filter(([n]) => n.toLowerCase() === name)
        .map(([, value]) => value);
      return values.length ? values.join(', ') : null;
    };
    const groups = field('report-to');
    const nel = field('nel');
    if (groups === null && nel === null) return;
    let kept = this._origins.get(origin);
    if (!kept) {
      kept = { policy: null, groups: new Map() };
      this._origins.set(origin, kept);
    }
    const now = Date.now();
    for (const group of jsonField(groups)) {
      const age = seconds(group.max_age);
      const name = typeof group.group === 'string' ? group.group : 'default';
      if (age === null) continue;
      const urls: string[] = [];
      for (const each of Array.isArray(group.endpoints)
        ? (group.endpoints as { url?: unknown }[])
        : []) {
        try {
          const at = new URL(String(each?.url), origin);
          if (at.protocol === 'https:') urls.push(at.href);
        } catch {
          // an endpoint that is no URL is none
        }
      }
      if (!age || !urls.length) kept.groups.delete(name);
      else {
        kept.groups.set(name, {
          until: now + age * 1000,
          subdomains: group.include_subdomains === true,
          urls,
        });
      }
    }
    const asked = jsonField(nel)[0];
    const age = asked && seconds(asked.max_age);
    if (asked && age === 0) kept.policy = null;
    else if (asked && age && typeof asked.report_to === 'string') {
      kept.policy = {
        group: asked.report_to,
        until: now + age * 1000,
        subdomains: asked.include_subdomains === true,
        success: fraction(asked.success_fraction, 0),
        failure: fraction(asked.failure_fraction, 1),
      };
      // the group may be one of the response's `Reporting-Endpoints`, which
      // has no age of its own and takes no subdomain in
      let at = '';
      for (const [, name, url] of (field('reporting-endpoints') ?? '').matchAll(
        /([\w*.-]+)\s*=\s*"([^"]*)"/g,
      )) {
        if (name !== asked.report_to) continue;
        try {
          at = new URL(url, origin).href;
        } catch {
          // an endpoint that is no URL is none
        }
      }
      if (at.startsWith('https:')) {
        kept.groups.set(asked.report_to, {
          until: kept.policy.until,
          subdomains: false,
          urls: [at],
        });
      }
    }
    if (!kept.policy && !kept.groups.size) this._origins.delete(origin);
  }

  /** The policy a URL is under (4.1): its origin's, or that of a domain
   *  above it which takes its subdomains in. */
  private _policyFor(
    url: UrlLike,
  ): { kept: Kept; policy: Policy; own: boolean } | null {
    if (!this._origins.size) return null;
    const live = (origin: string): Kept | null => {
      const kept = this._origins.get(origin);
      return kept?.policy && kept.policy.until > Date.now() ? kept : null;
    };
    const own = live(url.origin);
    if (own) return { kept: own, policy: own.policy!, own: true };
    const port = url.port && `:${url.port}`;
    for (
      let host = url.hostname, dot = host.indexOf('.');
      dot >= 0;
      dot = host.indexOf('.')
    ) {
      host = host.slice(dot + 1);
      const above = live(`https://${host}${port}`);
      if (above?.policy!.subdomains) {
        return { kept: above, policy: above.policy!, own: false };
      }
    }
    return null;
  }

  private _report(url: UrlLike, outcome: NetworkOutcome): void {
    const found = this._policyFor(url);
    if (!found) return;
    const { kept, policy, own } = found;
    const status = outcome.response?.status ?? 0;
    const { type, phase } = outcome.response
      ? { type: status >= 400 ? 'http.error' : 'ok', phase: 'application' }
      : failureOf(outcome.error);
    // a subdomain is told of where its name came to nothing alone, since a
    // domain has no say over what its subdomains' servers answer (4.2)
    if (!own && phase !== 'dns') return;
    const sampling = type === 'ok' ? policy.success : policy.failure;
    if (!sampling || this._random() >= sampling) return;
    const endpoints = kept.groups.get(policy.group);
    if (!endpoints || endpoints.until <= Date.now()) return;
    if (!own && !endpoints.subdomains) return;
    // with no fragment and no credentials (4.2), and of a subdomain, whose
    // pages the domain may have no part in, no more than its origin
    const reported = own
      ? url.href.replace(/#.*$/, '').replace(/^(https:\/\/)[^/?#]*@/, '$1')
      : `${url.origin}/`;
    this._queue(url.origin, endpoints.urls[0], {
      type: 'network-error',
      url: reported,
      user_agent: this._userAgent(),
      body: {
        sampling_fraction: sampling,
        referrer: outcome.referrer,
        // the address is not known here, so it is said to be none
        server_ip: '',
        protocol: '',
        method: outcome.method,
        status_code: status,
        elapsed_time: Math.max(0, Math.round(outcome.elapsed)),
        phase,
        type,
      },
    });
  }

  /** What waits to be delivered, by its origin and endpoint. */
  private readonly _queued = new Map<
    string,
    { origin: string; endpoint: string; reports: QueuedReport[] }
  >();

  /** Reports go together, one delivery an origin and endpoint for all a
   *  page's requests came to in a moment (Reporting API 3.5), as browsers
   *  send them. */
  private _queue(origin: string, endpoint: string, report: object): void {
    if (!this._queued.size) setTimeout(() => this._send(), this._delay);
    const key = `${origin} ${endpoint}`;
    const batch = this._queued.get(key) ?? { origin, endpoint, reports: [] };
    this._queued.set(key, batch);
    batch.reports.push({ at: Date.now(), report });
  }

  private _send(): void {
    const batches = [...this._queued.values()];
    this._queued.clear();
    const now = Date.now();
    for (const { origin, endpoint, reports } of batches) {
      const body = JSON.stringify(
        reports.map(({ at, report }) => ({ age: now - at, ...report })),
      );
      void this._deliver(origin, endpoint, body).catch(() => {});
    }
  }

  /** A report delivered (Reporting API 3.5.2): a CORS request with no
   *  credentials, which another origin's collector has to let through. */
  private async _deliver(
    origin: string,
    endpoint: string,
    body: string,
  ): Promise<void> {
    const type = 'application/reports+json';
    if (new URL(endpoint).origin !== origin) {
      const answer = await this._sendReport(endpoint, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'content-type',
        },
      });
      const allowed = answer.headers.get('access-control-allow-origin');
      const names = (answer.headers.get('access-control-allow-headers') ?? '')
        .toLowerCase()
        .split(',')
        .map((name) => name.trim());
      if (
        answer.status < 200 ||
        answer.status > 299 ||
        (allowed !== '*' && allowed !== origin) ||
        !(names.includes('*') || names.includes('content-type'))
      ) {
        return;
      }
    }
    await this._sendReport(endpoint, {
      method: 'POST',
      headers: { origin, 'content-type': type },
      body,
    });
  }
}
