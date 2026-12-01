/**
 * `white-space` (CSS Text 4, 3.4): `normal`, `pre`, `pre-wrap` and
 * `pre-line` alone, or any of `white-space-collapse`, `text-wrap-mode` and
 * `white-space-trim`'s keywords each at most once, in any order. Read into
 * its three parts, with what is left out at its initial value.
 */
export interface WhiteSpaceParts {
  collapse:
    | 'collapse'
    | 'preserve'
    | 'preserve-breaks'
    | 'preserve-spaces'
    | 'break-spaces';
  wrap: boolean;
  /** `white-space-trim`'s keywords, in its grammar's order. */
  trims: string[];
}

const SINGLE: Record<string, WhiteSpaceParts> = {
  normal: { collapse: 'collapse', wrap: true, trims: [] },
  pre: { collapse: 'preserve', wrap: false, trims: [] },
  'pre-wrap': { collapse: 'preserve', wrap: true, trims: [] },
  'pre-line': { collapse: 'preserve-breaks', wrap: true, trims: [] },
};

const COLLAPSES = new Set([
  'collapse',
  'preserve',
  'preserve-breaks',
  'preserve-spaces',
  'break-spaces',
]);
const TRIMS = ['discard-before', 'discard-after', 'discard-inner'];

/** A `white-space` value's parts, or null where it is none. */
export function parseWhiteSpace(value: string): WhiteSpaceParts | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  if (words.length === 1 && SINGLE[words[0]]) return SINGLE[words[0]];
  let collapse: WhiteSpaceParts['collapse'] | null = null;
  let wrap: boolean | null = null;
  const trims = new Set<string>();
  for (const word of words) {
    if (COLLAPSES.has(word) && collapse === null) {
      collapse = word as WhiteSpaceParts['collapse'];
    } else if ((word === 'wrap' || word === 'nowrap') && wrap === null) {
      wrap = word === 'wrap';
    } else if (TRIMS.includes(word) && !trims.has(word)) {
      trims.add(word);
    } else {
      return null;
    }
  }
  return {
    collapse: collapse ?? 'collapse',
    wrap: wrap ?? true,
    trims: TRIMS.filter((t) => trims.has(t)),
  };
}

/** A `white-space` value as it serializes: one of its keywords where its
 *  parts are one's, else the parts that are not initial. */
export function whiteSpaceText(parts: WhiteSpaceParts): string {
  const { collapse, wrap, trims } = parts;
  if (!trims.length) {
    if (collapse === 'collapse') return wrap ? 'normal' : 'nowrap';
    if (collapse === 'preserve') return wrap ? 'pre-wrap' : 'pre';
    if (collapse === 'preserve-breaks' && wrap) return 'pre-line';
    if (collapse === 'break-spaces' && wrap) return 'break-spaces';
  }
  const out: string[] = [];
  if (collapse !== 'collapse') out.push(collapse);
  if (!wrap) out.push('nowrap');
  out.push(...trims);
  return out.length ? out.join(' ') : 'normal';
}
