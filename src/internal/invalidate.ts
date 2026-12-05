/**
 * The reasons core's `invalidate` and `invalidateMeasure` take: react-x11's
 * `INVALIDATE_REASONS` (`src/nodes/damage.js`), which is on no exports map,
 * and which `node.d.ts` declares as a `string`. So a word outside it
 * type-checks, and core warns of it in development at every frame that
 * claims with it — `<Html>` claimed with `'paint'`, which is none.
 *
 * A reason is diagnostics alone (the frame log, `REACT_X11_DEBUG_PAINT`,
 * the tracer) but for a layout change, where `'scroll'`, `'position'`,
 * `'resize'` and `'child-list'` each spare core work it would do for any
 * other: name one of those only where it is what happened. Anything here
 * that passes a reason on to core types it with this, and when core adds a
 * reason, it is added here.
 */
export type InvalidateReason =
  /** a React commit changed what a node draws */
  | 'props'
  /** an absolute box of a set size moved and changed nothing else */
  | 'position'
  /** a `:hover`, `:focus`, `:active` or `:disabled` restyle */
  | 'style-state'
  /** a box shadow got smaller: where it was still owes a repaint */
  | 'shadow'
  /** …and the same for an outline a style swap took away */
  | 'outline'
  /** a theme or token change restyled a subtree */
  | 'theme'
  /** the ink under a `currentColor` moved */
  | 'ink'
  /** the reading direction moved */
  | 'direction'
  /** a `scale` prop zoomed a subtree */
  | 'scale'
  /** a font size an `em` length read moved */
  | 'units'
  /** a frame of an animation or a transition */
  | 'animation'
  /** a scroll, or a pane panned */
  | 'scroll'
  /** text content, an input's value, or editing at the caret */
  | 'text'
  /** the selection lit or unlit a range of text */
  | 'selection'
  /** content arrived or reflowed: an image decoded, a document laid out */
  | 'content'
  /** an element said its own size changed (`invalidateMeasure`) */
  | 'measure'
  /** children were added, removed or reordered */
  | 'child-list'
  /** the focus moved */
  | 'focus'
  /** the caret blinked or moved */
  | 'caret'
  /** the window changed size */
  | 'resize'
  /** the window's first frame */
  | 'mount'
  /** the backing store was lost and owes a redraw */
  | 'expose'
  /** DevTools' hover highlight */
  | 'highlight'
  /** DevTools' outline of what just re-rendered */
  | 'trace-updates'
  /** a compositor started or stopped */
  | 'capabilities'
  /** a layout algorithm arrived, left, or has something new to read */
  | 'layout';
