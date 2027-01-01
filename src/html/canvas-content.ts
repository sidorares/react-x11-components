/**
 * What a script may draw of a document into a canvas (HTML in canvas,
 * docs/prd-html-in-canvas.md), and what it may not.
 *
 * A canvas's pixels are the page's to read, so a picture of an element that
 * goes into one is painted with none of what a page may not see: an image or
 * a frame of another origin, what is mounted over the document, the text a
 * link's `#:~:text=` named. (A visited link is never styled as one there,
 * `Cascade._withVisited`, nor is any of it in a colour of the desktop's,
 * `ComputedStyle.webColors`.)
 *
 * The guard is what a paint is handed. Everything `paint.ts` draws that is
 * not a box of the document's reaches it through `PaintOptions`, so the
 * options such a picture is painted with are made here, from a table with an
 * entry for every one of them. An option added to `PaintOptions` does not
 * compile until it has one, which is when to ask what a page could read of
 * it. Nothing here falls back to letting a thing through: what is not known
 * to be the page's is left out.
 */

import type { PaintOptions } from './paint.js';

/** On a canvas its page tainted, by drawing on it what it may not read: a
 *  picture another canvas's script can read leaves it out whole. No pixel of
 *  what tainted it is in it, since none ever reached the page
 *  (`DomHost._imageClean`). A registered symbol, since the host's copy of
 *  this module need not be the document's. */
export const TAINTED_CANVAS = Symbol.for(
  '@react-x11/components/html tainted canvas',
);

/** On an element a script drew into the canvas it is in, which is under the
 *  pointer from then on; before that nothing shows it anywhere. */
export const DRAWN_ELEMENT = Symbol.for(
  '@react-x11/components/html drawn element',
);

/**
 * - `same`: nothing of it is anyone's but the page's: a number, a cache, how
 *   something is drawn and not what.
 * - `none`: left out: what is not the page's, or is another paint's.
 * - `guarded`: the caller's, which has to have asked whose it is.
 */
type Reading = 'same' | 'none' | 'guarded';

const READING = {
  // where and how large, the caller's to say
  originX: 'guarded',
  originY: 'guarded',
  damage: 'guarded',
  viewport: 'guarded',
  scale: 'same',
  // every picture, by whose it is
  imageFor: 'guarded',
  backgroundImageFor: 'guarded',
  // the selection and the page's highlights, which it can read already,
  // and never the text a fragment directive named
  selection: 'guarded',
  highlights: 'guarded',
  selectionColor: 'guarded',
  svgSelection: 'same',
  litReplaced: 'guarded',
  // whether one came, which an `error` event tells
  imagePending: 'same',
  imageFailed: 'guarded',
  // when one came is another site's to say, or not
  imageWaits: 'none',
  imageRefused: 'guarded',
  imageReadable: 'same',
  // which says what a picture waits for
  askImage: 'guarded',
  // a frame's document is drawn by its own view, with its own options
  framePicture: 'none',
  transitionImage: 'none',
  held: 'none',
  // the elements in it a script may draw, which have pictures of their own
  captured: 'guarded',
  // a video's player and the like, over the document and not in it
  mounted: 'none',
  // surfaces kept by box for the window's paint
  sprites: 'none',
  lifted: 'none',
  shadowless: 'none',
  drag: 'none',
  recording: 'none',
  retain: 'none',
  skip: 'none',
  hold: 'none',
  groupRead: 'none',
  // the document's canvas, which is no part of an element
  canvas: 'none',
  canvasSource: 'none',
  noCanvas: 'none',
  groundCanvas: 'none',
  embedderScheme: 'none',
  atViewport: 'none',
  // how it is drawn
  reframe: 'same',
  scrollbarHidden: 'same',
  classicBars: 'same',
  surface: 'same',
  cached: 'same',
  tilesKept: 'same',
  drawingKept: 'same',
  // read back on some backends, by the pictures' own store
  filters: 'guarded',
  svgBox: 'same',
  drawingUnits: 'same',
  drawingText: 'same',
  recolour: 'same',
  // what a paint works out as it goes, of the tree it paints
  hoisted: 'none',
  captureTop: 'none',
  backdrop: 'none',
  ownPainted: 'none',
  backdropPainted: 'none',
  surfaceX: 'none',
  surfaceY: 'none',
  clips: 'none',
  within: 'none',
  negative: 'none',
  fixed: 'none',
  selectionStyler: 'none',
  shapeStyler: 'none',
  maskType: 'none',
  foreign: 'none',
  matrix: 'none',
} as const satisfies Record<keyof PaintOptions, Reading>;

/** The options the caller answers for. */
export type GuardedOptions = Pick<
  PaintOptions,
  {
    [K in keyof typeof READING]: (typeof READING)[K] extends 'guarded'
      ? K
      : never;
  }[keyof typeof READING]
>;

/** The options a picture a page can read is painted with, from the
 *  document's own and what the caller has asked whose it is. */
export function readableOptions(
  options: PaintOptions,
  guarded: GuardedOptions,
): PaintOptions {
  const out: Record<string, unknown> = {};
  for (const [name, reading] of Object.entries(READING)) {
    if (reading === 'same') {
      const value = options[name as keyof PaintOptions];
      if (value !== undefined) out[name] = value;
    } else if (reading === 'guarded') {
      out[name] = guarded[name as keyof GuardedOptions];
    }
  }
  return out as unknown as PaintOptions;
}

/** A picture of an element as it was last painted for a script to draw. */
export interface CanvasPicture {
  /** The canvas it is content of. */
  canvas: object;
  element: object;
  /** Its border box's size, in CSS pixels. */
  width: number;
  height: number;
  /** How far left of and above its border box's corner the pixels start, in
   *  CSS pixels, and how many of them there are to one. */
  left: number;
  top: number;
  density: number;
  /** Its `mix-blend-mode`, which it is drawn into the canvas with, since
   *  there is nothing under it in its picture. */
  blend: string;
  /** Its pixels, straight RGBA, and their size. */
  pixelWidth: number;
  pixelHeight: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Whether two pictures of an element draw the same. */
export function samePicture(a: CanvasPicture, b: CanvasPicture): boolean {
  if (
    a.canvas !== b.canvas ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.left !== b.left ||
    a.top !== b.top ||
    a.density !== b.density ||
    a.blend !== b.blend ||
    a.pixelWidth !== b.pixelWidth ||
    a.pixelHeight !== b.pixelHeight
  ) {
    return false;
  }
  const { data: x } = a;
  const { data: y } = b;
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
  return true;
}
