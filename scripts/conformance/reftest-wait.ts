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
): boolean {
  const root = doc?.children.find((c) => c.type === 'tag');
  return /\b(reftest|test)-wait\b/.test(root?.attribs?.class ?? '');
}
