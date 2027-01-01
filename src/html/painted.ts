// What a paint worklet's painter drew for a box, as `<Html>`'s paint draws
// it: a drawing of no size of its own, as an SVG image with none is, so a
// background's size, its tiles, a border image's slices and a mask are what
// they are for one.
//
// A painter is a page's code and never runs inside a paint. A paint asks for
// the picture it wants, draws the one there is, and is made again once the
// new one is in (`HtmlViewNode._painted`).

import { Element } from 'domhandler';
import { drawImageSized } from './draw-image.js';
import type { ComputedStyle } from './css/style.js';
import { SvgDrawing } from './svg.js';

/** What a painter is asked for: its picture `width` by `height` in CSS
 *  pixels, `scale` device pixels to each. */
export interface PaintAsk {
  element: Element;
  /** The pseudo-element the box is, `''` for the element's own. */
  pseudo: string;
  name: string;
  args: readonly string[];
  width: number;
  height: number;
  scale: number;
  /** What the last picture was made of, which one made of the same is not
   *  made again for (`PaintAnswer.from`). */
  from: string;
  /** Called where a picture that cannot be made yet may be now. */
  again(): void;
}

/** What came of it: a picture, null for none, and undefined where the one
 *  there is stands. */
export interface PaintAnswer {
  from: string;
  image: unknown | null | undefined;
}

let ids = 0;

/** A box's `paint()` image. */
export class PaintedImage extends SvgDrawing {
  private readonly _id = (ids += 1);
  /** The picture last made; null before there is one, and where the painter
   *  failed or is not registered. */
  image: unknown | null = null;
  /** What the picture was made of. */
  from = '';
  /** Moves with the picture, for what is kept by what it was drawn from. */
  version = 0;
  /** The size last asked for, in CSS pixels, and its scale. */
  width = 0;
  height = 0;
  scale = 0;
  /** The box's style as it was last asked for: another may hand the painter
   *  other values. */
  style: ComputedStyle | null = null;

  constructor(private readonly _ask: (image: PaintedImage) => void) {
    super(new Element('svg', {}), { width: null, height: null, ratio: 0 });
  }

  /** The picture to draw `w` by `h` device pixels, asked for again where the
   *  size or the box's style is not what it was asked for with. */
  picture(w: number, h: number, scale: number, style: ComputedStyle): unknown {
    const width = Math.max(1, Math.round(w / scale));
    const height = Math.max(1, Math.round(h / scale));
    if (
      width !== this.width ||
      height !== this.height ||
      scale !== this.scale ||
      style !== this.style
    ) {
      this.width = width;
      this.height = height;
      this.scale = scale;
      this.style = style;
      this._ask(this);
    }
    return this.image;
  }

  /** A key of the picture as it stands. */
  drawnAs(): string {
    return `|${this._id}.${this.version}`;
  }

  override drawImage(
    ctx: Parameters<SvgDrawing['drawImage']>[0],
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const image = this.image as { width: number; height: number } | null;
    if (!image) return;
    // made for whole pixels, and drawn at them: a box a fraction of a pixel
    // across would have it resampled
    const own = Math.abs(image.width - w) < 1 && Math.abs(image.height - h) < 1;
    drawImageSized(
      ctx as unknown as Parameters<typeof drawImageSized>[0],
      image,
      x,
      y,
      own ? image.width : w,
      own ? image.height : h,
    );
  }

  override luminance(): SvgDrawing {
    return this;
  }

  override pathsAlone(): boolean {
    return false;
  }
}
