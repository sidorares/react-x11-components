// A `cross-fade()` as `<Html>`'s paint draws it (CSS Images 4, 2.6): an
// image whose picture is its images added together, each as large as it is
// drawn and at its share. It is a drawing, as an SVG image is, so a
// background's size, its tiles, a border image's slices and a raster kept
// of it are what they are for one.

import { Element } from 'domhandler';
import { fadeShares } from './css/cross-fade.js';
import type { CrossFade, FadePart } from './css/cross-fade.js';
import { SvgDrawing } from './svg.js';
import type { IntrinsicSize } from './svg.js';

/** One of its images as it is drawn: a loaded image, or the gradient or the
 *  colour its part is. */
export interface FadedPart {
  part: FadePart;
  /** What its url came to, null for one that failed and for no url's. */
  image: unknown | null;
  share: number;
}

/** What draws one (`paintCrossFade`, in paint.ts), which draws gradients. */
export type FadePainter = (
  faded: FadedImage,
  ...at: Parameters<SvgDrawing['drawImage']>
) => void;

/**
 * Its natural size: each of its images' that has one, averaged by their
 * percentages, where a colour and a gradient have none and have no say
 * (2.6.2). None where no image has one.
 */
function naturalSize(
  parts: readonly FadedPart[],
  sizes: readonly (IntrinsicSize | null)[],
): IntrinsicSize {
  let width = 0;
  let height = 0;
  let all = 0;
  let sized = 0;
  for (const size of sizes) if (size?.width && size.height) sized += 1;
  if (!sized) return { width: null, height: null, ratio: 0 };
  const total = parts.reduce(
    (sum, { share }, i) =>
      sizes[i]?.width && sizes[i]!.height ? sum + share : sum,
    0,
  );
  for (const [i, { share }] of parts.entries()) {
    const size = sizes[i];
    if (!size?.width || !size.height) continue;
    const weight = total > 0 ? share : 1;
    width += size.width * weight;
    height += size.height * weight;
    all += weight;
  }
  width /= all;
  height /= all;
  return { width, height, ratio: width / height };
}

export class FadedImage extends SvgDrawing {
  readonly parts: readonly FadedPart[];
  /** Whether a colour in it waits for the element's own. */
  readonly inks: boolean;

  constructor(
    fade: CrossFade,
    images: readonly (unknown | null)[],
    sizes: readonly (IntrinsicSize | null)[],
    private readonly _painter: FadePainter,
  ) {
    const shares = fadeShares(fade.parts);
    const parts = fade.parts.map((part, i) => ({
      part,
      image: images[i],
      share: shares[i],
    }));
    super(new Element('svg', {}), naturalSize(parts, sizes));
    this.parts = parts;
    this.inks = /currentcolor/i.test(fade.text);
  }

  override drawImage(...at: Parameters<SvgDrawing['drawImage']>): void {
    if (at[3] > 0 && at[4] > 0) this._painter(this, ...at);
  }

  override luminance(): SvgDrawing {
    return this;
  }

  override pathsAlone(): boolean {
    return false;
  }
}
