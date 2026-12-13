/**
 * Whether a document's root still says `reftest-wait` or `test-wait`: its
 * document element, whatever it is, as wptrunner reads
 * `document.documentElement.classList` (`reftest-wait_webdriver.js`). An SVG
 * document's root is an `<svg>`, and read off an `<html>` alone, its wait was
 * none: the screenshot was taken as soon as it had loaded, before what it
 * waits for (an `<image>`'s `load`, a SMIL animation's end) had happened.
 */
export function rootWaits(
  doc: {
    children: Array<{
      type: string;
      attribs?: Record<string, string>;
    }>;
  } | null,
  crashtest = false,
): boolean {
  const root = doc?.children.find((c) => c.type === 'tag');
  return waitClass(crashtest).test(root?.attribs?.class ?? '');
}

/**
 * The class a document's root is waited on for: `test-wait` alone for a
 * crashtest, as wptrunner's crashtest executor reads it (`test-wait.js`
 * run with `classname: "test-wait"`), and `reftest-wait` as well for the
 * rest. A crashtest that says `reftest-wait` and never takes it off — as
 * three of editing/crashtests do — has passed once it loaded.
 */
export function waitClass(crashtest = false): RegExp {
  return crashtest ? /\btest-wait\b/ : /\b(reftest|test)-wait\b/;
}
