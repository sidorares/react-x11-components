// WPT's hosts, on the loopback where wptserve listens. `web-platform.test` and
// its subdomains resolve here with nothing on the machine changed, but for
// the `nonexistent` ones, which resolve nowhere, as in WPT's `hosts` file. A
// module of its own, since a thread has a resolver of its own: the harness
// imports it, and hands its URL to the network for the thread that makes
// synchronous requests (`HtmlNetworkOptions.threadSetup`).
import dns from 'node:dns';

const lookup = dns.lookup;
// a name written with its root's dot, `web-platform.test.`, is the same
// name, as a resolver reads it
const ours = /(^|\.)(not-)?web-platform\.test\.?$/i;
/** wptserve's not-domains (`tools/serve/serve.py`, `_not_subdomains`): the
 *  hosts WPT names to be no host at all, which its `hosts` file leaves out,
 *  so a request to one fails as a request to a name nobody has does. */
const nowhere = /(^|\.)nonexistent\.(not-)?web-platform\.test\.?$/i;
(dns as { lookup: unknown }).lookup = function (
  host: string,
  options: unknown,
  callback?: (...args: unknown[]) => void,
) {
  const cb = (typeof options === 'function' ? options : callback) as (
    ...args: unknown[]
  ) => void;
  const opts = (typeof options === 'object' && options) || {};
  if (nowhere.test(host)) {
    const error = Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
      code: 'ENOTFOUND',
      errno: -3008,
      syscall: 'getaddrinfo',
      hostname: host,
    });
    process.nextTick(cb, error);
    return;
  }
  if (ours.test(host)) {
    if ((opts as { all?: boolean }).all) {
      process.nextTick(cb, null, [{ address: '127.0.0.1', family: 4 }]);
    } else process.nextTick(cb, null, '127.0.0.1', 4);
    return;
  }
  return (lookup as (...a: unknown[]) => unknown).call(
    dns,
    host,
    options,
    callback,
  );
};
