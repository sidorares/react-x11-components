// `--host-resolver-rules`, as Chrome takes it: names resolved to other
// hosts than DNS says, for a test that serves `web-platform.test` from the
// loopback with nothing on the machine changed.
//
//   --host-resolver-rules="MAP *.web-platform.test 127.0.0.1, MAP nowhere.test ~NOTFOUND"
//
// A rule is `MAP <pattern> <host>`, or `EXCLUDE <pattern>`, which leaves a
// name to DNS; the first rule a name matches decides it, and `~NOTFOUND`
// resolves it nowhere. A pattern is a host name, a `*` standing for any run
// of characters. What Chrome's rules also take — a port in a pattern, a
// replacement port — is not read.
//
// The flag is the browser's, and a page resolves names in its own process
// and on its network's threads, so the rules travel as
// `BROWSER_HOST_RESOLVER_RULES`, which a tab's process inherits, and this
// module is imported wherever a name is resolved: in each process, and as
// the setup of each thread (`HOST_RULES_SETUP`). Importing it puts a
// resolver in front of `dns.lookup` that reads the variable as it is
// asked, and hands every name to DNS where it is unset.
import dns from 'node:dns';

/** The URL of this module, for a thread to import before it resolves. */
export const HOST_RULES_SETUP = import.meta.url;

/** Where the browser keeps the rules for its tabs' processes. */
export const HOST_RULES_ENV = 'BROWSER_HOST_RESOLVER_RULES';

type Rule =
  | { kind: 'map'; pattern: RegExp; host: string }
  | { kind: 'exclude'; pattern: RegExp };

/** The rules a `--host-resolver-rules` value says, in order. Throws on one
 *  this does not read, so a mistyped flag is no silent DNS lookup. */
export function parseHostRules(value: string): Rule[] {
  const rules: Rule[] = [];
  for (const part of value.split(',')) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const [verb, pattern, host] = words;
    const regexp = new RegExp(
      `^${pattern
        ?.toLowerCase()
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')}$`,
    );
    if (
      verb?.toUpperCase() === 'MAP' &&
      pattern &&
      host &&
      words.length === 3
    ) {
      rules.push({ kind: 'map', pattern: regexp, host });
    } else if (
      verb?.toUpperCase() === 'EXCLUDE' &&
      pattern &&
      words.length === 2
    ) {
      rules.push({ kind: 'exclude', pattern: regexp });
    } else {
      throw new Error(
        `a host resolver rule this browser does not read: "${part.trim()}"`,
      );
    }
  }
  return rules;
}

/** What the rules make of `host`: another host, `~NOTFOUND`, or null for
 *  DNS's answer. */
export function resolveByRules(
  rules: readonly Rule[],
  host: string,
): string | null {
  // a name written with its root's dot is the same name
  const name = host.toLowerCase().replace(/\.$/, '');
  for (const rule of rules) {
    if (!rule.pattern.test(name)) continue;
    return rule.kind === 'map' ? rule.host : null;
  }
  return null;
}

// The browser's own flag, read as the browser's process loads this, before
// anything it imports makes a network: kept where its tabs' processes find
// it, and read once here, so a rule this browser does not take stops it.
const flag = process.argv
  .slice(2)
  .find((a) => a.startsWith('--host-resolver-rules='));
if (flag) {
  const value = flag.slice('--host-resolver-rules='.length);
  parseHostRules(value);
  process.env[HOST_RULES_ENV] = value;
}

let parsed: { value: string; rules: Rule[] } | null = null;
function currentRules(): Rule[] {
  const value = process.env[HOST_RULES_ENV] ?? '';
  if (parsed?.value !== value)
    parsed = { value, rules: value ? parseHostRules(value) : [] };
  return parsed.rules;
}

type Callback = (...args: unknown[]) => void;
const PATCHED = Symbol.for('react-x11-browser.host-rules');
const holder = dns as unknown as Record<string | symbol, unknown>;
if (!holder[PATCHED]) {
  holder[PATCHED] = true;
  const lookup = dns.lookup as unknown as (...args: unknown[]) => unknown;
  holder.lookup = function (
    host: string,
    options: unknown,
    callback?: Callback,
  ) {
    const to =
      typeof host === 'string' ? resolveByRules(currentRules(), host) : null;
    if (to === null) return lookup.call(dns, host, options, callback);
    const cb = (typeof options === 'function' ? options : callback) as Callback;
    if (to === '~NOTFOUND') {
      const error = Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
        code: 'ENOTFOUND',
        errno: -3008,
        syscall: 'getaddrinfo',
        hostname: host,
      });
      process.nextTick(cb, error);
      return;
    }
    // the host the rule names, resolved as any is, with the options asked
    return lookup.call(
      dns,
      to,
      typeof options === 'function' ? {} : options,
      cb,
    );
  };
}
