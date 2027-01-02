// What a response's `Document-Policy` turns on (Document Policy), of what is
// read here.

/**
 * Whether a document's response turns a boolean of its `Document-Policy`
 * on: `force-load-at-top`, `expect-no-linked-resources`, written alone or
 * as `?1` in the policy's structured dictionary.
 */
export function documentPolicyAsks(
  headers: readonly (readonly [string, string])[] | undefined,
  policy: string,
): boolean {
  for (const [name, value] of headers ?? []) {
    if (name.toLowerCase() !== 'document-policy') continue;
    for (const member of value.split(',')) {
      const [key, given] = member.split(';')[0].split('=');
      if (key.trim().toLowerCase() !== policy) continue;
      if (given === undefined || given.trim() === '?1') return true;
    }
  }
  return false;
}

/**
 * Whether a document's or a worker's response lets it make a `Profiler`
 * (JS Self-Profiling, 2): `js-profiling`, or a `js-profiling-mode` this
 * knows, which say when a browser gets its sampler ready and are one here.
 */
export function documentPolicyProfiles(
  headers: readonly (readonly [string, string])[] | undefined,
): boolean {
  return (
    documentPolicyAsks(headers, 'js-profiling') ||
    (headers ?? []).some(
      ([name, value]) =>
        name.toLowerCase() === 'document-policy' &&
        value
          .split(',')
          .some((one) =>
            /^\s*js-profiling-mode=(eager|lazy)\s*(;|$)/.test(one),
          ),
    )
  );
}
