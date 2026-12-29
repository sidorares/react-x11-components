// A `paint()` image (CSS Painting API 1, 5): a painter a page's paint
// worklet registered, and what it is handed. The cascade keeps one as an
// image url is kept, under a mark no url can start with, so every path that
// draws an image finds it where it looks a url up, and the paint answers it
// with a drawing of no size of its own (`../painted.ts`).

/** What a `paint()`'s key starts with. */
const MARK = '\u0001';

/** Whether a `paint()` has been read in this process: until one is, no
 *  restyle asks whether a style draws one. */
export const paintImages = { seen: false };

/** A `paint()`'s key, from its text with its `var()`s substituted: its
 *  parts, apart at their commas. */
export function paintKeyOf(args: readonly string[]): string {
  paintImages.seen = true;
  return MARK + args.map((a) => a.trim()).join(MARK);
}

/** The painter's name and its arguments, of a key that is a `paint()`'s. */
export function paintOf(
  url: string,
): { name: string; args: readonly string[] } | null {
  if (url[0] !== MARK) return null;
  const [name, ...args] = url.slice(1).split(MARK);
  return { name, args };
}
