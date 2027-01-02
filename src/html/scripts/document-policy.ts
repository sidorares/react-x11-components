// Document Policy (WICG): what a document's response turns on or off for the
// document (`Document-Policy`, `Document-Policy-Report-Only`), and what it
// requires of the documents in its frames (`Require-Document-Policy`, an
// `<iframe>`'s `policy`). Each is a structured dictionary of the
// configuration points below, all of them booleans; what names anything else
// is passed over.

/** The configuration points, with what each is where nothing says. */
const DEFAULTS: Record<string, boolean> = {
  'expect-no-linked-resources': false,
  'force-load-at-top': false,
  'network-efficiency-guardrails': false,
  'sync-xhr': true,
};

interface Setting {
  value: boolean;
  /** The reporting group its `report-to` names. */
  reportTo?: string;
}

/** A policy's settings, by configuration point. */
export type DocumentPolicy = ReadonlyMap<string, Setting>;

const MEMBER =
  /^([a-z*][a-z0-9_\-.*]*)(?:=(\?[01]|[^;,\s]+))?((?:\s*;[^,]*)?)$/;

/** What a field's value, or an `<iframe>`'s `policy`, says. */
export function parseDocumentPolicy(text: string): DocumentPolicy {
  const out = new Map<string, Setting>();
  for (const member of text.split(',')) {
    const m = MEMBER.exec(member.trim());
    if (!m || !Object.hasOwn(DEFAULTS, m[1])) continue;
    const value =
      m[2] === undefined || m[2] === '?1'
        ? true
        : m[2] === '?0'
          ? false
          : null;
    if (value === null) continue;
    const reportTo = /;\s*report-to="?([^";,\s]+)"?/.exec(m[3])?.[1];
    out.set(m[1], { value, ...(reportTo && { reportTo }) });
  }
  return out;
}

/** What a response's fields of one name say together. */
export function documentPolicyOf(
  headers: readonly (readonly [string, string])[],
  name:
    | 'document-policy'
    | 'document-policy-report-only'
    | 'require-document-policy',
): DocumentPolicy {
  return parseDocumentPolicy(
    headers
      .filter(([key]) => key.toLowerCase() === name)
      .map(([, value]) => value)
      .join(','),
  );
}

/** Two policies a frame's document is required to have at once: for a
 *  configuration point both name, the stricter. */
export function bothRequired(
  a: DocumentPolicy,
  b: DocumentPolicy,
): DocumentPolicy {
  const out = new Map(a);
  for (const [name, setting] of b) {
    const had = out.get(name);
    if (!had || (had.value && !setting.value)) out.set(name, setting);
  }
  return out;
}

/** A required policy as `Sec-Required-Document-Policy` says it. */
export function policyText(policy: DocumentPolicy): string {
  return [...policy]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, { value }]) => (value ? name : `${name}=?0`))
    .join(', ');
}

/** Whether a document under `policy` has what is required of it. */
export function meetsRequired(
  policy: DocumentPolicy,
  required: DocumentPolicy,
): boolean {
  for (const [name, { value }] of required) {
    if (!value && (policy.get(name)?.value ?? DEFAULTS[name])) return false;
  }
  return true;
}
