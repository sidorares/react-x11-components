// The HTML in an SVG image's `<foreignObject>`s (SVG 2, 23.2, and 2.7's
// secure modes): an image is a document of its own, so what its objects hold
// is styled by its own sheets over the user agent's, built and laid out as
// an inline drawing's objects are (`ForeignObject`), and painted where the
// drawing reaches each. It loads nothing but a `data:` image and holds no
// widget. How a page turns part of itself into a picture: its markup in an
// SVG image, drawn on a canvas.
//
// `svg.ts` can import none of this, since the box tree and the paint import
// it, so the document hands each image that holds an object the painter
// (`SvgDrawing.html`).
import type { Element } from 'domhandler';

import { buildImageObjects } from './layout/boxes.js';
import type { Box } from './layout/boxes.js';
import { layoutForeign } from './layout/block.js';
import type { FontsLike } from './layout/inline.js';
import { imageForeignPainter } from './paint.js';
import type { Offscreen } from './paint.js';
import { imageSourceOf } from './svg.js';
import type { ImageHtml } from './svg.js';

/** What paints the HTML of an SVG image, laid out by `fonts` and drawn on
 *  `surface`s where the context cannot be drawn through a matrix. */
export function imageHtml(
  fonts: () => FontsLike | null,
  surface: (width: number, height: number) => Offscreen | null,
): ImageHtml {
  return ({ root, objects, cascade, width, height, scale, nested }) => {
    const pictureOf = (el: Element) => nested.get(imageSourceOf(el) ?? '');
    const made = buildImageObjects(root, objects, width, height, {
      cascade,
      scale,
      imageSize: (el) => pictureOf(el)?.size ?? null,
      imageBroken: (el) => !pictureOf(el),
      urlSize: (url) => nested.get(url)?.size ?? null,
      // no widget is mounted in an image
      controlSize: () => ({ width: 0, height: 0 }),
    });
    layoutForeign(made, fonts(), scale);
    return imageForeignPainter(made, {
      scale,
      surface,
      imageFor: (box: Box) => (box.el && pictureOf(box.el)?.image) ?? null,
      backgroundImageFor: (url: string) => {
        const picture = nested.get(url);
        return picture ? { image: picture.image, ...picture.size } : null;
      },
    });
  };
}
