/**
 * Speculation rules (WICG's nav-speculation, "speculation rules"): what a
 * `<script type="speculationrules">` or a `Speculation-Rules` header says, read
 * into rules, and the URLs a document's rules ask to be prefetched. Pure: what
 * it needs of a document — its links, a selector's match, a URL pattern — it
 * is handed (`RuleContext`), so it is held with no realm.
 *
 * Prefetch alone acts on what is read here. A `prerender` rule is read, so a
 * rule set that holds one is valid, and asks for nothing.
 */

import { referrerPolicyOf } from '../referrer.js';
import type { ReferrerPolicy } from '../referrer.js';
import type { UrlClass } from './platform.js';

declare const URL: UrlClass;

export type Eagerness = 'immediate' | 'eager' | 'moderate' | 'conservative';

/** A document rule's `where` (nav-speculation, "document rule predicate"). */
export type Predicate =
  | { and: Predicate[] }
  | { or: Predicate[] }
  | { not: Predicate }
  | { href: PatternLike[] }
  | { selectors: string[] };

/** A URL pattern, made by the host (`RuleContext.pattern`). */
export interface PatternLike {
  test(url: string): boolean;
}

export interface SpeculationRule {
  source: 'list' | 'document';
  /** A list rule's URLs, resolved. */
  urls: string[];
  /** A document rule's predicate: absent, every link. */
  where: Predicate | null;
  /** Its `referrer_policy`, '' for the document's. */
  referrerPolicy: ReferrerPolicy;
  eagerness: Eagerness;
  /** `expects_no_vary_search`. */
  noVarySearchHint: string | null;
  /** Its tag, or its rule set's: null for none. */
  tag: string | null;
  /** `requires: ["anonymous-client-ip-when-cross-origin"]`. */
  anonymous: boolean;
}

export interface SpeculationRuleSet {
  prefetch: SpeculationRule[];
  prerender: SpeculationRule[];
}

export interface RuleContext {
  /** The base a rule set's own URLs are resolved against: the document's
   *  as an inline set is read, a header's response URL. */
  base: string;
  /** Whether a selector is one a page could match by. */
  validSelector(selector: string): boolean;
  /** A URL pattern of what a rule says, against `base`, or null where it
   *  makes none — no host `URLPattern`, or a pattern that is no pattern. */
  pattern(
    input: string | Record<string, string>,
    base: string,
  ): PatternLike | null;
  /** The document's base now, for a rule `relative_to: "document"`. */
  documentBase(): string;
}

const RULE_KEYS = new Set([
  'source',
  'urls',
  'where',
  'relative_to',
  'requires',
  'referrer_policy',
  'eagerness',
  'expects_no_vary_search',
  'tag',
  'target_hint',
]);
const EAGERNESS = new Set(['immediate', 'eager', 'moderate', 'conservative']);
const PATTERN_KEYS = new Set([
  'protocol',
  'username',
  'password',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
  'baseURL',
]);

class Invalid extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A tag as a rule may have one: printable ASCII alone. */
function validTag(v: unknown): v is string {
  return typeof v === 'string' && /^[\x20-\x7e]*$/.test(v);
}

/**
 * A rule set's text read (nav-speculation, "parse a speculation rule set
 * string"): what is not JSON, or no object, is an error, which the page is
 * told of; a rule that cannot be read is left out, the rest kept.
 */
export function parseRuleSet(
  text: string,
  ctx: RuleContext,
): SpeculationRuleSet | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'not JSON' };
  }
  if (!isObject(parsed)) return { error: 'a rule set is a JSON object' };
  let tag: string | null = null;
  if ('tag' in parsed) {
    if (!validTag(parsed.tag)) return { error: 'a tag is printable ASCII' };
    tag = parsed.tag;
  }
  const rules = (key: 'prefetch' | 'prerender'): SpeculationRule[] => {
    const list = parsed[key as keyof typeof parsed] as unknown;
    if (!Array.isArray(list)) return [];
    const out: SpeculationRule[] = [];
    for (const raw of list) {
      try {
        out.push(parseRule(raw, tag, ctx));
      } catch (e) {
        if (!(e instanceof Invalid)) throw e;
      }
    }
    return out;
  };
  return { prefetch: rules('prefetch'), prerender: rules('prerender') };
}

function parseRule(
  raw: unknown,
  setTag: string | null,
  ctx: RuleContext,
): SpeculationRule {
  if (!isObject(raw)) throw new Invalid();
  for (const key of Object.keys(raw)) {
    if (!RULE_KEYS.has(key)) throw new Invalid();
  }
  let source = raw.source;
  if (source === undefined) {
    if ('urls' in raw && !('where' in raw)) source = 'list';
    else if ('where' in raw && !('urls' in raw)) source = 'document';
    else throw new Invalid();
  }
  if (source !== 'list' && source !== 'document') throw new Invalid();
  let relativeTo: 'ruleset' | 'document' = 'ruleset';
  if ('relative_to' in raw) {
    if (raw.relative_to !== 'ruleset' && raw.relative_to !== 'document') {
      throw new Invalid();
    }
    relativeTo = raw.relative_to;
  }
  const base = relativeTo === 'document' ? ctx.documentBase() : ctx.base;
  const urls: string[] = [];
  let where: Predicate | null = null;
  if (source === 'list') {
    if ('where' in raw || !Array.isArray(raw.urls)) throw new Invalid();
    for (const u of raw.urls) {
      if (typeof u !== 'string') throw new Invalid();
      let url: InstanceType<UrlClass>;
      try {
        url = new URL(u, base);
      } catch {
        continue;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      urls.push(url.href);
    }
  } else {
    if ('urls' in raw || 'relative_to' in raw) throw new Invalid();
    if ('where' in raw) where = parsePredicate(raw.where, ctx);
  }
  let anonymous = false;
  if ('requires' in raw) {
    if (!Array.isArray(raw.requires)) throw new Invalid();
    for (const r of raw.requires) {
      if (r !== 'anonymous-client-ip-when-cross-origin') throw new Invalid();
      anonymous = true;
    }
  }
  let referrerPolicy: ReferrerPolicy = '';
  if ('referrer_policy' in raw) {
    if (typeof raw.referrer_policy !== 'string') throw new Invalid();
    if (raw.referrer_policy !== '') {
      referrerPolicy = referrerPolicyOf(raw.referrer_policy);
      if (!referrerPolicy) throw new Invalid();
    }
  }
  let eagerness: Eagerness = source === 'list' ? 'immediate' : 'conservative';
  if ('eagerness' in raw) {
    if (typeof raw.eagerness !== 'string' || !EAGERNESS.has(raw.eagerness)) {
      throw new Invalid();
    }
    eagerness = raw.eagerness as Eagerness;
  }
  let noVarySearchHint: string | null = null;
  if ('expects_no_vary_search' in raw) {
    if (typeof raw.expects_no_vary_search !== 'string') throw new Invalid();
    noVarySearchHint = raw.expects_no_vary_search;
  }
  let tag = setTag;
  if ('tag' in raw) {
    if (!validTag(raw.tag)) throw new Invalid();
    tag = raw.tag;
  }
  if ('target_hint' in raw && typeof raw.target_hint !== 'string') {
    throw new Invalid();
  }
  return {
    source,
    urls,
    where,
    referrerPolicy,
    eagerness,
    noVarySearchHint,
    tag,
    anonymous,
  };
}

function parsePredicate(raw: unknown, ctx: RuleContext): Predicate {
  if (!isObject(raw)) throw new Invalid();
  const keys = Object.keys(raw);
  const has = (k: string): boolean => keys.includes(k);
  if (has('and') || has('or')) {
    const k = has('and') ? 'and' : 'or';
    if (keys.length !== 1 || !Array.isArray(raw[k])) throw new Invalid();
    const list = (raw[k] as unknown[]).map((p) => parsePredicate(p, ctx));
    return k === 'and' ? { and: list } : { or: list };
  }
  if (has('not')) {
    if (keys.length !== 1) throw new Invalid();
    return { not: parsePredicate(raw.not, ctx) };
  }
  if (has('href_matches')) {
    for (const k of keys) {
      if (k !== 'href_matches' && k !== 'relative_to') throw new Invalid();
    }
    let relativeTo = 'ruleset';
    if (has('relative_to')) {
      if (raw.relative_to !== 'ruleset' && raw.relative_to !== 'document') {
        throw new Invalid();
      }
      relativeTo = raw.relative_to;
    }
    const base = relativeTo === 'document' ? ctx.documentBase() : ctx.base;
    const given = Array.isArray(raw.href_matches)
      ? raw.href_matches
      : [raw.href_matches];
    const href: PatternLike[] = [];
    for (const input of given) {
      let pattern: PatternLike | null;
      if (typeof input === 'string') pattern = ctx.pattern(input, base);
      else if (isObject(input)) {
        const init: Record<string, string> = {};
        for (const [k, v] of Object.entries(input)) {
          if (!PATTERN_KEYS.has(k) || typeof v !== 'string') {
            throw new Invalid();
          }
          init[k] = v;
        }
        if (!('baseURL' in init)) init.baseURL = base;
        pattern = ctx.pattern(init, base);
      } else throw new Invalid();
      if (!pattern) throw new Invalid();
      href.push(pattern);
    }
    return { href };
  }
  if (has('selector_matches')) {
    if (keys.length !== 1) throw new Invalid();
    const given = Array.isArray(raw.selector_matches)
      ? raw.selector_matches
      : [raw.selector_matches];
    const selectors: string[] = [];
    for (const s of given) {
      if (typeof s !== 'string' || !ctx.validSelector(s)) throw new Invalid();
      selectors.push(s);
    }
    return { selectors };
  }
  throw new Invalid();
}

/** Whether a link matches a document rule's predicate. */
export function matchesPredicate(
  predicate: Predicate,
  href: string,
  matches: (selector: string) => boolean,
): boolean {
  if ('and' in predicate) {
    return predicate.and.every((p) => matchesPredicate(p, href, matches));
  }
  if ('or' in predicate) {
    return predicate.or.some((p) => matchesPredicate(p, href, matches));
  }
  if ('not' in predicate)
    return !matchesPredicate(predicate.not, href, matches);
  if ('href' in predicate) return predicate.href.some((p) => p.test(href));
  return predicate.selectors.some(matches);
}

/** `Sec-Speculation-Tags` for the tags of the rules that ask for a URL
 *  (nav-speculation, "collect tags"): a Structured Field List, `null` for a
 *  rule with none, deduped and sorted, `null` first. */
export function speculationTags(tags: Iterable<string | null>): string {
  let none = false;
  const named = new Set<string>();
  for (const t of tags) {
    if (t === null) none = true;
    else named.add(t);
  }
  const out = [...named].sort().map((t) => `"${t.replace(/[\\"]/g, '\\$&')}"`);
  if (none) out.unshift('null');
  return out.join(', ');
}
