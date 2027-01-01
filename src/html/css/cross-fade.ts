// A `cross-fade()` image (CSS Images 4, 2.6): its images, each with the
// share it is drawn at. The cascade keeps one as a url is kept, under a mark
// no url can start with, as it keeps a `paint()` (`paint-image.ts`), so
// every path that draws or sizes an image finds it where it looks a url up;
// the store answers it once what it names is in (`../faded.ts`).

import type { BackgroundImage } from './style.js';

/** What a `cross-fade()`'s key starts with. */
const MARK = '\u0002';

/** One of its images. */
export interface FadePart {
  /** A url's, a gradient, or null for one of a colour alone, or none. */
  image: BackgroundImage;
  color: string | null;
  /** Its percentage, from 0 to 100; null where it says none. */
  share: number | null;
}

export interface CrossFade {
  parts: readonly FadePart[];
  /** As it was written, its relative lengths resolved, for a page to read. */
  text: string;
}

const READ = new Map<string, CrossFade>();

/** A `cross-fade()`'s key. */
export function fadeKeyOf(fade: CrossFade): string {
  return MARK + JSON.stringify(fade);
}

/** The `cross-fade()` a key is of, or null for a url's. */
export function fadeOf(key: string): CrossFade | null {
  if (key[0] !== MARK) return null;
  let fade = READ.get(key);
  if (!fade) {
    if (READ.size >= 256) READ.clear();
    READ.set(key, (fade = JSON.parse(key.slice(1)) as CrossFade));
  }
  return fade;
}

/** The urls one names, a `cross-fade()` in it as one of them. */
export function fadeUrls(fade: CrossFade): string[] {
  const out: string[] = [];
  for (const { image } of fade.parts) {
    if (typeof image === 'string') out.push(image);
    else if (image && 'url' in image) out.push(image.url);
  }
  return out;
}

/**
 * The share of the whole each image is drawn at, from 0 to 1 (2.6.1): what
 * the percentages said leave is split between those that say none, and
 * percentages past 100 together are brought down to it. Less than 100
 * together leaves the image that much transparent.
 */
export function fadeShares(parts: readonly FadePart[]): number[] {
  let said = 0;
  let unsaid = 0;
  for (const { share } of parts) {
    if (share === null) unsaid += 1;
    else said += share;
  }
  const rest = unsaid ? Math.max(0, 100 - said) / unsaid : 0;
  const over = Math.max(said, 100);
  return parts.map(({ share }) => (share === null ? rest / 100 : share / over));
}
