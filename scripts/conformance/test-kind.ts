/**
 * Whether WPT's manifest makes a test a crashtest by its name, which it
 * asks before it looks at what the file holds (`tools/manifest/sourcefile.py`,
 * `name_is_crashtest`): a markup file whose type flag is `crash`
 * (`foo-crash.html`, `foo-crash.tentative.html`) or one in a `crashtests`
 * directory. Such a file passes by loading, whatever testharness.js it
 * includes says; one generated from a `.any.js` or a `.worker.js` is no
 * markup file of its own, and stays a testharness test.
 */
export function isCrashtestName(test: string): boolean {
  const path = test.split(/[?#]/)[0];
  const file = path.slice(path.lastIndexOf('/') + 1);
  // what `.any.js` and `.worker.js` are run as, which are no file of their own
  if (/\.(?:any|window|worker|sharedworker|serviceworker)\.html$/.test(file)) {
    return false;
  }
  const ext = file.lastIndexOf('.');
  if (ext < 0 || !/^\.(?:html|htm|xhtml|xht|xml|svg)$/.test(file.slice(ext))) {
    return false;
  }
  // as `SourceFile` reads its type flag: after the name's last `-`, up to a dot
  const name = file.slice(0, ext);
  const typeFlag = name.includes('-')
    ? name.slice(name.lastIndexOf('-') + 1).split('.')[0]
    : '';
  return (
    typeFlag === 'crash' || path.split('/').slice(0, -1).includes('crashtests')
  );
}
