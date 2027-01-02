// The cascade: which declarations reach an element, in what order, and what
// they compute to.
//
// Matching is `css-select`'s. That is the one part of a CSS engine where a
// hand-written version is reliably both slower and wronger — `css-select`
// compiles a selector to a closure once and the closure is what runs per
// element, and it has the combinator, `:nth-child(an+b)` and attribute-
// operator cases right — so it is imported, through an adapter that answers
// `:hover` from this renderer's own pointer state, and pseudo-classes that
// answer `:focus` and its kin from which element's widget holds the focus.
//
// What is *not* delegated is the choice of which selectors to try. Testing
// every rule against every element is O(rules × elements) and is what makes
// a naive engine quadratic on a real page; rules are indexed here by their
// rightmost simple selector, so an element tries the handful of rules that
// could possibly match it. That is the same index a browser keeps, and it is
// the difference between a 3 ms and a 300 ms first paint on a document with
// a framework stylesheet attached.
import { initialLetterOf, initialLetters } from './initial-letter.js';
import { forgivenSelector } from './forgiving.js';
import { SVG_PROPERTIES, noteSvgSteps } from './svg-properties.js';
import type { SvgStep } from './svg-properties.js';
import { drawingMask, INLINE_MASK, isShapeMask } from './shape-masks.js';
import { compile } from 'css-select';
import * as DomUtils from 'domutils';
import { Element as DomElement, isDocument, isTag } from 'domhandler';
import { parseMathNumberWith } from './calc.js';
import {
  earlyRandoms,
  hasRandom,
  itemBase,
  randomBase,
  resolveRandoms,
} from './random.js';
import type { AnyNode, Element } from 'domhandler';

import { CONTROL_PSEUDOS, TREE_PSEUDOS } from '../control-state.js';
import { scrollButtonEnabled, scrollButtonFocus } from '../scroll-buttons.js';
import {
  scrollMarkerFocus,
  scrollMarkerGroupFocused,
  scrollPartPointed,
  scrollMarkerPseudoState,
  scrollMarkerState,
} from '../scroll-marker-state.js';
import { directionOf } from '../direction.js';
import {
  addRegistered,
  mixRegistered,
  mixesRegistered,
} from './registered-mix.js';
import {
  indeterminateSet,
  isDisabled,
  isFirstLegend,
  isFormAssociated,
  isMultiple,
  optionChecked,
} from '../form.js';
import {
  NON_RENDERED,
  isForeign,
  pragmaSetCount,
  pragmaSetLanguage,
  ShadowRoot,
  ATTRIBUTE_SPACES,
  anyXmlDocuments,
  assignedSlot,
  attr,
  classAnimated,
  classOf,
  attributeName,
  flatParentOf,
  isDefinedElement,
  isElement,
  isInputButton,
  inActiveTransition,
  isModal,
  hasSlotted,
  holdModalPlacement,
  leavingModal,
  leftTopLayer,
  letGoOfModalPlacement,
  isFullscreen,
  isPictureInPicture,
  isCheckable,
  hasPicker,
  isDropDown,
  BASE_PICKERS,
  BASE_SELECTS,
  baseSelectOf,
  isPickerOpen,
  isInterestSource,
  isInterestTarget,
  isPopoverOpen,
  isNavigationSource,
  isMuted,
  hasMediaFlag,
  isPaused,
  mutationGeneration,
  matchesFocus,
  shadowRootAround,
  shadowRootOf,
  tagOf,
  treeGeneration,
  treesChanged,
  isRootElement,
  isDocumentElementOf,
  isXmlDocument,
  localNameOf,
  namespaceOf,
  typeNameOf,
  HTML_NAMESPACE,
  MATHML_NS,
  SVG_NS,
  XML_NS,
  attributeNamespaceOf,
  isQuirksDocument,
  EXTRA_ATTRIBUTES,
  drawableCanvasOf,
  isDrawable,
  isDrawableCanvas,
} from '../dom.js';
import { QUIRKY, quirkyLength, svgAttributeLengths } from './quirks.js';
import type { StyleGate } from '../dom.js';
import {
  HEIGHT_AXIS,
  NO_SCROLL_STATES,
  WIDTH_AXIS,
  containerAxes,
  containerHolds,
  unitSide,
} from './containers.js';
import type {
  ContainerQuery,
  ContainerSize,
  ScrollStates,
} from './containers.js';
import {
  LIGHT_DARK,
  lightDark,
  rgbaOf,
  SYSTEM_COLOR,
  browserColors,
  systemColorTable,
  systemColors,
  usedColorScheme,
} from './color.js';
import {
  VISITED_PAINT,
  VISITED_STYLE,
  visitedPaintStyle,
  visitedSeen,
} from './visited.js';
import {
  asciiLower,
  escapeEnd,
  familyList,
  mediaMatches,
  namespaceAt,
  parseMediaQuery,
  parseStylesheet,
  readIdent,
  specificityOf,
  startsIdent,
  supportsCondition,
} from './parse.js';
import type {
  MediaCondition,
  PropertyRule,
  ReaderPreferences,
  SheetSource,
} from './parse.js';
import {
  displayKey,
  displayShape,
  segmentEnvironment,
  type DisplayShape,
  type HtmlDisplay,
} from '../display.js';
import type {
  Declaration,
  FunctionRule,
  KeyframesRule,
  StyleRule,
  Stylesheet,
} from './parse.js';
import { lengthZero, matchesSyntax } from './syntax.js';
import { computeRegistered } from './registered-compute.js';
import type { RegisteredContext } from './registered-compute.js';
import { mixAnchored, readsAnchor } from './anchor.js';
import type { AnchorInset, AnchorSize, InsetSide } from './anchor.js';
import { computedText, shapeOutsideText } from '../computed.js';
import {
  NO_ANIMATIONS,
  NO_TRANSITIONS,
  animationLonghand,
  parseAnimation,
  restingFrames,
  spanAt,
  steepest as steepestOf,
} from './animation.js';
import type { Animations } from './animation.js';
import type { Keyframe } from './parse.js';
import {
  discrete,
  addField,
  settleSums,
  interpolateField,
  addedSize,
  keywordSizes,
  visibleSpan,
} from './interpolate.js';
import type { AnimationTimeline, Sample } from './timeline.js';
import {
  addMotion,
  isContainer,
  isShapeMotion,
  placedByWhatItHolds,
  presentedMotion,
  svgTransformCss,
  underAttributes,
} from './shape-animations.js';
import {
  shapeEllipse,
  shapePolygons,
  shapeRoundedRect,
} from './basic-shape.js';
import type { ShapeAnimations, ShapeMotion } from './shape-animations.js';
import {
  animatedWillChange,
  fieldsAnimatedBy,
  addsOnto,
  noteAnimated,
  noteSettled,
  settledOf,
  tracksFor,
  transferTransitioned,
  transitionedCustom,
  transitionsDisplay,
  transitionsHold,
} from './timeline.js';
import { sampleScripts } from './scripted.js';
import type { ScriptAnimations } from './scripted.js';
import {
  OWN_COLOR,
  ownColors,
  drawnShadows,
  motionAgain,
  ANCHOR_SIZE_UNSET,
  READ_ALONE,
  animatedFields,
  applyDeclaration,
  fontQuery,
  blockify,
  inlinify,
  inlinifiesChildren,
  holdsItems,
  settleAlign,
  settleButton,
  settleFieldset,
  settleLegend,
  settleContainer,
  settleContentVisibility,
  settleDecorationInset,
  settleAlternates,
  settleOverflow,
  settleSpacing,
  settleOutline,
  settleClamp,
  copyStyle,
  copyComputedStyle,
  CONTAIN_LAYOUT,
  CONTAIN_SIZE,
  SAID_NONE,
  SCOPE_READS,
  decorate,
  inherit,
  initialAtZoom,
  takeZoomedInitials,
  zoomedBy,
  initialStyle,
  sameValue,
  sameStyle,
  drawingClipOf,
  keepComputedOverflow,
  computedShapeOf,
  standardName,
  APPEARANCE_KEYWORDS,
} from './style.js';
import type {
  FeatureValues,
  FontPalette,
  AnchorSizeField,
  BoxShadow,
  ComputedStyle,
  Display,
  RootLook,
} from './style.js';
import type { FontFamilies } from '../fonts.js';
import { absoluteUrls, parseDeclarations } from './parse.js';
import {
  counterStyleNameAllowed,
  CounterStyles,
  counterStyleRule,
} from './counter-styles.js';
import type { CounterStyleRule } from './counter-styles.js';
import { paletteOfRule, paletteValuesParts } from './palette-values-rule.js';
import { PALETTE_CHROME, uaStylesheet } from './ua.js';
import {
  isMathMLElement,
  mathFontScale,
  mathmlHints,
  mathmlListId,
  mathmlUserAgent,
} from './mathml.js';
import { holdsMathBoxes, mathRoleOfTag } from '../layout/math-boxes.js';
import { settleStretch, stretches } from './stretch.js';
import type { UnitContext } from './values.js';
import {
  FIXED_SIZE,
  inkColor,
  keywordFontSize,
  legacyColor,
  parseColor,
  parseLength,
  waitsForColor,
  colorEnd,
  colorFieldsOf,
  splitValue,
} from './values.js';
import {
  CustomProps,
  countTree,
  customProperties,
  type CustomReverts,
  earlyIdents,
  hasIdentFunction,
  hasInherit,
  hasRandomItem,
  hasTreeCounting,
  hasVar,
  substitute,
  resolveIdentFunctions,
  ANIMATION_TAINT,
  ATTR_TAINT,
  DASHED_CALL,
  STYLE_QUERY,
  substituteIn,
  substituteUnmoved,
  customReadsOf,
  validVars,
} from './vars.js';
import type { IfEnvironment, Registration } from './vars.js';
import {
  SELECTION_SHADOW,
  GEOMETRY_OF,
  GEOMETRY_TAGS,
  ROOT_BOX_PROPS,
  SHAPE_TAGS,
  isShapeProp,
  isUse,
  CLIP_PATH,
  shapeFont,
  shapeFontSize,
  shapeValue,
  urlIds,
  useHref,
} from './shapes.js';
import type {
  DrawingUnits,
  ShapeContext,
  ShapeStyle,
  ShapeStyles,
} from './shapes.js';

/** The properties that pick a face, whose font-relative lengths are the
 *  parent's (`ctxFont`). */
const FONT_PARENT_UNITS = new Set([
  'font-weight',
  'font-style',
  'font-stretch',
  'font-width',
  'font-size-adjust',
  'font-feature-settings',
  'font-variation-settings',
  // and what names a palette or an alternate, as an `ident()` in it reads
  // its lengths (WPT's using-font-relative-units-in-font-properties)
  'font-palette',
  'font-variant-alternates',
]);

/** Where a declaration came from. Higher wins before specificity is asked. */
const enum Origin {
  UserAgent = 0,
  Presentation = 1,
  Author = 2,
  Inline = 3,
  /** A `@position-try` rule's declarations, in the position option layout
   *  tries a box with (CSS Anchor Positioning 1, 4.2, the position
   *  fallback origin): over the author's normal declarations, its own
   *  `style` among them, and under animations and every `!important`. */
  PositionFallback = 4,
  /** What an animation leaves (`restingFrames`): over every declaration
   *  but an `!important` one (CSS Cascade 5, 6.1). */
  Animation = 5,
  AuthorImportant = 6,
  InlineImportant = 7,
  /** The UA sheet's `!important`, over every author's (CSS Cascade 4,
   *  6.1): HTML's `contain: size` on an image whose `sizes` is `auto`. */
  UserAgentImportant = 8,
}

/** Where a MathML element's user agent declarations stand among the user
 *  agent's rules: before every one of the HTML sheet's, whose orders start
 *  at -1,000,000 (`uaStylesheet`). */
const MATHML_ORDER = -2_000_000;

/** Where a base-select's own declarations stand among the user agent's:
 *  over every rule of the HTML sheet's, as `-internal-auto-base()`'s base
 *  value stands over its auto one. */
const BASE_SELECT_ORDER = -1;
const BASE_SELECT_SPECIFICITY = 0x7fffffff;

/** Whether the author's `appearance` gives a select its base look:
 *  `base-select`, or every control's `base`. */
const authorBaseSelect = (candidates: readonly Candidate[]): boolean =>
  /^base(-select)?$/.test(authorAppearance(candidates));

/** The author's `appearance` that wins among an element's candidates, or ''
 *  where none does, as `stylesControl` reads it. They come as
 *  the index's buckets had them, a class's before a type's, and which wins
 *  is asked in cascade order: a `.own::picker(select)` lost to a weaker
 *  `::picker(select)`. */
function authorAppearance(candidates: readonly Candidate[]): string {
  let appearance = '';
  const authors = candidates.filter(
    (c) =>
      !fromUserAgent(c.origin) &&
      c.origin !== Origin.Animation &&
      pick(c).some((d) => APPEARANCE_NAMES.has(d.prop) || d.prop === 'all'),
  );
  for (const c of authors.sort(byCascade)) {
    for (const d of pick(c)) {
      if (!APPEARANCE_NAMES.has(d.prop) && d.prop !== 'all') continue;
      const value = d.value.trim().toLowerCase();
      if (d.prop === 'all') appearance = '';
      else if (value === 'revert' || value === 'revert-layer') appearance = '';
      else if (APPEARANCE_KEYWORDS.has(value)) appearance = value;
    }
  }
  return appearance;
}

/**
 * A base-select list box's own look: Chromium's base values for a select
 * (`-internal-auto-base()`'s second), a border of its colour, no fill, its
 * font and its colour its parent's, as tall as `max(24px, 1lh)` a row, its
 * `size` rows or four.
 */
function baseSelectDeclarations(el: Element): Declaration[] {
  const size = parseInt(attr(el, 'size') ?? '', 10);
  const rows = size > 0 ? size : 4;
  // a disabled one's text is half there, as its options' is from it
  const key = isDisabled(el) ? -rows : rows;
  let kept = BASE_SELECT_KEPT.get(key);
  if (!kept) {
    kept = parseDeclarations(
      'font: inherit; text-shadow: inherit; text-transform: initial;' +
        'letter-spacing: inherit; word-spacing: inherit; text-align: initial;' +
        'text-indent: initial; white-space: inherit;' +
        (key < 0
          ? 'color: color-mix(currentColor 50%, transparent);'
          : 'color: inherit;') +
        'background-color: transparent; user-select: none;' +
        'border: 1px solid currentColor; border-radius: 0;' +
        'box-sizing: content-box; vertical-align: baseline;' +
        'align-items: initial; overflow: auto;' +
        'min-inline-size: calc-size(auto, max(size, 24px));' +
        'min-block-size: calc-size(auto, max(size, 24px, 1lh));' +
        `block-size: calc(max(24px, 1lh) * ${rows});`,
    );
    BASE_SELECT_KEPT.set(key, kept);
  }
  return kept;
}

const BASE_SELECT_KEPT = new Map<number, Declaration[]>();

/** A base-select drop-down's own look: Chromium's base values, an inline
 *  flex box of its button and its icon, its colour's border with round
 *  corners, padded a quarter and a half of an em, at least 24px. */
const BASE_DROPDOWN = (state: string): Declaration[] =>
  parseDeclarations(
    'font: inherit; text-shadow: inherit; text-transform: initial;' +
      'letter-spacing: inherit; word-spacing: inherit; text-align: initial;' +
      'text-indent: initial; white-space: inherit; color: inherit;' +
      `background-color: transparent; ${state} user-select: none;` +
      'display: inline-flex; align-items: normal; gap: 0.5em;' +
      'border: 1px solid currentColor; border-radius: 0.5em;' +
      'padding-block: 0.25em; padding-inline: 0.5em; overflow: visible;' +
      'min-inline-size: calc-size(auto, max(size, 24px));' +
      'min-block-size: calc-size(auto, max(size, 24px, 1lh));',
  );

/** That look as the select is: a hover tints it a tenth of its text's
 *  colour and a press a fifth, and disabled its text is half there. The UA
 *  sheet's rules for them say what a change of any of them restyles. */
const BASE_DROPDOWN_DECLARATIONS = {
  rest: BASE_DROPDOWN(''),
  hovered: BASE_DROPDOWN(
    'background-color: color-mix(currentColor 10%, transparent);',
  ),
  active: BASE_DROPDOWN(
    'background-color: color-mix(currentColor 20%, transparent);',
  ),
  disabled: BASE_DROPDOWN('color: color-mix(currentColor 50%, transparent);'),
};

const SHUT_PICKER = parseDeclarations('display: none;');

/** A select that says `appearance: base`, whose cursor says it is disabled. */
const BASE_CURSOR = {
  enabled: parseDeclarations('cursor: default;'),
  disabled: parseDeclarations('cursor: not-allowed;'),
};

/** What every control has in its base look (CSS Forms 1, `appearance:
 *  base`), as Chromium's base values have it: its parent's font and ink, no
 *  ground, and a border of its ink. */
const BASE_ALL =
  'font: inherit; text-shadow: inherit; text-transform: initial;' +
  'letter-spacing: inherit; word-spacing: inherit; text-align: initial;' +
  'text-indent: initial; white-space: initial; align-items: initial;' +
  'color: inherit; background-color: transparent; box-sizing: border-box;' +
  'border: 1px solid currentColor; border-radius: 0; padding: 0;' +
  'vertical-align: baseline;';
const BASE_LEAST =
  'min-inline-size: calc-size(auto, max(size, 24px));' +
  'min-block-size: calc-size(auto, max(size, 24px, 1lh));';
const BASE_BUTTON =
  'display: inline-flex; gap: 0.5em; border-radius: 0.5em;' +
  `padding-block: 0.25em; padding-inline: 0.5em; cursor: default;${BASE_LEAST}`;

/** And what each has of its own. */
const BASE_LOOKS = {
  button: BASE_BUTTON,
  field: 'display: inline-block; cursor: text;',
  date: 'display: inline-block; cursor: default;',
  file: 'display: inline-block; cursor: default; border: none;',
  color:
    'display: inline-flex; inline-size: 24px; block-size: 24px;' +
    'border-radius: 0.5em; cursor: default;',
  check:
    'display: inline-flex; align-items: center; justify-content: center;' +
    'margin: 0; inline-size: 1em; block-size: 1em; font-size: 24px;' +
    'cursor: default;',
  radio:
    'display: inline-flex; align-items: center; justify-content: center;' +
    'margin: 0; inline-size: 1em; block-size: 1em; font-size: 24px;' +
    'cursor: default;' +
    'border-radius: 50%;',
  meter: 'display: block; inline-size: 100%; block-size: 1em;',
  progress: 'display: block; inline-size: 100%; block-size: calc(1em + 2px);',
} as const;
type BaseLook = keyof typeof BASE_LOOKS;

const BASE_LOOK_KEPT = new Map<string, Declaration[]>();

/** Which base look a control has, or null for one that keeps its own. */
function baseLookOf(el: Element): BaseLook | null {
  const tag = tagOf(el);
  if (tag === 'button' || tag === 'meter' || tag === 'progress') return tag;
  if (tag === 'textarea') return 'field';
  if (tag !== 'input') return null;
  const type = (attr(el, 'type') ?? '').trim().toLowerCase();
  switch (type) {
    case 'hidden':
    case 'image':
    case 'range':
      return null;
    case 'button':
    case 'submit':
    case 'reset':
      return 'button';
    case 'checkbox':
      return 'check';
    case 'radio':
    case 'file':
    case 'color':
      return type;
    case 'date':
    case 'datetime-local':
    case 'month':
    case 'time':
    case 'week':
      return 'date';
  }
  return 'field';
}

function baseLookDeclarations(look: BaseLook, disabled: boolean) {
  const key = `${look} ${disabled}`;
  let kept = BASE_LOOK_KEPT.get(key);
  if (!kept) {
    kept = parseDeclarations(
      BASE_ALL +
        BASE_LOOKS[look] +
        (disabled
          ? 'cursor: not-allowed; color: color-mix(currentColor 50%, transparent);'
          : ''),
    );
    BASE_LOOK_KEPT.set(key, kept);
  }
  return kept;
}

/** The mark of a checkbox or a radio button in its base look, which takes
 *  its room whether or not it shows. */
const CHECKMARKS = {
  check: "content: '\\2713' / '';",
  mixed: "content: '\\2500' / '';",
  radio:
    "content: '' / ''; inline-size: 0.5em; block-size: 0.5em;" +
    'border-radius: 50%; background-color: currentColor;',
};
const CHECKMARK_KEPT = new Map<string, Declaration[]>();

function checkmarkDeclarations(el: Element): Declaration[] {
  const radio = baseLookOf(el) === 'radio';
  const mixed = !radio && indeterminateSet(el);
  const kind = radio ? 'radio' : mixed ? 'mixed' : 'check';
  const shown = mixed || attr(el, 'checked') !== undefined;
  const key = `${kind} ${shown}`;
  let kept = CHECKMARK_KEPT.get(key);
  if (!kept) {
    kept = parseDeclarations(
      `display: block; ${CHECKMARKS[kind]}${shown ? '' : 'visibility: hidden;'}`,
    );
    CHECKMARK_KEPT.set(key, kept);
  }
  return kept;
}

/** A rule of the user agent's over every one of the HTML sheet's. */
const baseRule = (declarations: Declaration[]): StyleRule =>
  ({
    declarations,
    layer: null,
    specificity: BASE_SELECT_SPECIFICITY,
    order: BASE_SELECT_ORDER,
  }) as unknown as StyleRule;

/** Whether a candidate is the UA sheet's, normal or `!important`. */
function fromUserAgent(origin: Origin): boolean {
  return origin === Origin.UserAgent || origin === Origin.UserAgentImportant;
}

/**
 * An element's style being worked out from what a `revert` or a
 * `revert-layer` leaves, for the properties that roll back to it. Only
 * those roll back: what was declared under them is computed in the style
 * the element has, its custom properties, its zoom and, once it is settled,
 * its font. `h1 { font-size: 50px; margin-top: revert }` is `0.67em` of
 * 50px, and a `color: var(--accent)` a layer up rolled back reads the
 * `--accent` the element has.
 */
interface Rolling {
  custom: CustomProps | null;
  zoom: number;
  face: FaceSource | null;
  line: LineSource | null;
  /** What the element has rolled back to already, by the level it rolled
   *  back from (`levelOf`): a layer rolls back through the ones under it,
   *  each worked out once. Null for none yet. */
  styles: Map<string, ComputedStyle> | null;
}

/** An element's style as it is worked out (`Cascade._cascadeStyle`), for
 *  what it rolls back to: what it is made from, and the candidate whose
 *  declaration is being applied, whose layer a `revert-layer` rolls back. */
interface Rollback extends Rolling {
  el: Element;
  parentStyle: ComputedStyle;
  inFlexContainer: boolean;
  candidates: Candidate[];
  own: boolean;
  at: Candidate | null;
}

interface Candidate {
  origin: Origin;
  /** How many shadow trees deep the tree the declarations were written for
   *  is (`TreeInfo.depth`), the document's 0: of two from different trees,
   *  the outer one's normal declarations win and the inner one's
   *  `!important` ones (CSS Cascade 5, 6.1, "context"). */
  context: number;
  /** That tree's shadow root, null for the document's: where an
   *  `animation-name` in its declarations finds its `@keyframes` first
   *  (CSS Scoping 1, 3.5). */
  tree: ShadowRoot | null;
  /** The rule's cascade layer, null for none (`StyleRule.layer`). */
  layer: readonly number[] | null;
  specificity: number;
  order: number;
  declarations: Declaration[];
  /** Only this declaration is taken from `declarations`, for the `!important`
   *  passes where a rule contributes some of its declarations at one level
   *  and the rest at another. `-1` takes them all. */
  only: number;
  /** A scoped rule's scope proximity, how many generations the element is
   *  from the root it matched from; absent for one in no `@scope`, which
   *  is as far as can be (CSS Cascade 6, 6.2). */
  proximity?: number;
  /** The host a `::part()` rule's element is a part of, in the rule's tree:
   *  its originating element, whose attributes an `attr()` in its
   *  declarations reads (CSS Values 5, 7.7). Absent for any other rule. */
  host?: Element;
}

/** A rule that matches an element, as `Cascade.matchedRules` lists it. */
export interface MatchedRule {
  /** As written, or null for the element's own `style` and for HTML's
   *  presentational hints. */
  selector: string | null;
  origin: 'inline' | 'author' | 'presentation' | 'user-agent';
  /** Its ids, classes and types. */
  specificity: [number, number, number];
  /** The media it is under, in words, or null for none. */
  media: string | null;
  declarations: { property: string; value: string; important: boolean }[];
  /** Where it was written, or null for what no sheet holds: the element's
   *  own `style`, HTML's presentational hints and the user agent's rules. */
  source: RuleSource | null;
}

/** Where a rule was written. A list of selectors is a rule each, so this is
 *  where the one that matched starts: `.b` in `.a, .b { … }`. */
export interface RuleSource {
  sheet: SheetSource;
  /** The selector's offset in `sheet.text`. */
  offset: number;
  /** The line and the column of that offset, each counted from 1 as an
   *  editor counts them. */
  line: number;
  column: number;
}

/** Where each line of a sheet's text starts, made once a rule of it is
 *  placed, and only for a sheet a developer's tools read. */
const LINE_STARTS = new WeakMap<SheetSource, readonly number[]>();

/** Where a rule stands in its sheet's text. */
function ruleSource(sheet: SheetSource, offset: number): RuleSource {
  let starts = LINE_STARTS.get(sheet);
  if (!starts) {
    const found = [0];
    const { text } = sheet;
    for (
      let at = text.indexOf('\n');
      at >= 0;
      at = text.indexOf('\n', at + 1)
    ) {
      found.push(at + 1);
    }
    LINE_STARTS.set(sheet, (starts = found));
  }
  let lo = 0;
  let hi = starts.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid;
  }
  return { sheet, offset, line: lo + 1, column: offset - starts[lo] + 1 };
}

/** A rule's media, as a developer's tools print them: each block's
 *  conditions joined by `and`, the blocks by `and`, a block's list by
 *  `,`. What a condition does not keep in words is said as `(…)`. */
function mediaText(media: readonly (readonly MediaCondition[])[]): string {
  const one = (c: MediaCondition): string => {
    const parts: string[] = [];
    if (c.min !== undefined) parts.push(`(min-width: ${c.min}px)`);
    if (c.max !== undefined) parts.push(`(max-width: ${c.max}px)`);
    if (c.minHeight !== undefined) parts.push(`(min-height: ${c.minHeight}px)`);
    if (c.maxHeight !== undefined) parts.push(`(max-height: ${c.maxHeight}px)`);
    if (c.minResolution !== undefined)
      parts.push(`(min-resolution: ${c.minResolution}dppx)`);
    if (c.maxResolution !== undefined)
      parts.push(`(max-resolution: ${c.maxResolution}dppx)`);
    if (c.minDevice !== undefined)
      parts.push(`(min-device-width: ${c.minDevice}px)`);
    if (c.maxDevice !== undefined)
      parts.push(`(max-device-width: ${c.maxDevice}px)`);
    if (c.minDeviceHeight !== undefined)
      parts.push(`(min-device-height: ${c.minDeviceHeight}px)`);
    if (c.maxDeviceHeight !== undefined)
      parts.push(`(max-device-height: ${c.maxDeviceHeight}px)`);
    if (c.scheme) parts.push(`(prefers-color-scheme: ${c.scheme})`);
    if (c.motion) parts.push(`(prefers-reduced-motion: ${c.motion})`);
    for (const [name, values] of Object.entries(c.reader ?? {})) {
      const feature = name.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
      parts.push(values.map((v) => `(prefers-${feature}: ${v})`).join(' or '));
    }
    if (c.scripting) parts.push(`(scripting: ${c.scripting})`);
    return parts.join(' and ') || '(…)';
  };
  return media.map((block) => block.map(one).join(', ')).join(' and ');
}

/** What `css-select` is handed. Its `Adapter` is generic over the node type
 *  and this only ever passes domhandler's, so the shape is spelled out
 *  rather than threaded through two type parameters at every call. */
type CssSelectAdapter = typeof DomUtils & {
  isTag: typeof isTag;
  isHovered(el: Element): boolean;
  isActive(el: Element): boolean;
  isVisited(el: Element): boolean;
};

/** A style handed to every element with the same sharing key, and the key
 *  that element's children share under (`Cascade.sharedStyleFor`). */
export interface SharedStyle {
  style: ComputedStyle;
  key: number;
}

/** A restyle in place's sharing (`Cascade.restyleSharing`). */
export interface RestyleSharing {
  /** An element's style, from its parent's as this restyle has it: `was` is
   *  the one it had. */
  styleFor(
    el: Element,
    parent: Element | null,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    was: ComputedStyle,
  ): ComputedStyle;
  end(): void;
}

/**
 * The styles of the build before, for a build that only some elements'
 * styles can differ in (`Cascade.beginSharing`): what each element's came
 * to, and the elements to style again — `restyle`, each with everything in
 * it, since a style is its parent's and the rules', and a rule reads an
 * element's ancestors.
 */
export interface KeptStyles {
  styles: ReadonlyMap<Element, { style: ComputedStyle; inFlex: boolean }>;
  restyle: ReadonlySet<Element>;
  /**
   * Whether `restyle` names the elements a change reached and nothing under
   * them (`Cascade.crossed`): an element under one is styled again only
   * where its parent's style came out other than it was, which is all its
   * own is computed from beside the rules — so a band that changes a
   * page's grid at its top styles the grid's children again and keeps
   * their children's. Without it, `restyle` holds everything it reaches.
   */
  follow?: boolean;
  /** The root box's style in the build the styles were kept from: the
   *  parent of an element with no element above it — `<html>`, or the top
   *  of a fragment — for `follow`. */
  root?: ComputedStyle;
}

/** Whether a container query finds in two styles of one element what it
 *  finds (`Cascade._containerFor`): its type, the names it goes by,
 *  whether its box takes size containment, which a query's answer and a
 *  container unit's container turn on, and whether its writing mode is
 *  vertical, which turns its inline axis. */
function sameContainer(a: ComputedStyle, b: ComputedStyle): boolean {
  return (
    a.containerType === b.containerType &&
    a.containerName === b.containerName &&
    a.scrollStateContainer === b.scrollStateContainer &&
    a.anchoredContainer === b.anchoredContainer &&
    (a.containerType === 'normal' ||
      (takesSizeContainment(a.display) === takesSizeContainment(b.display) &&
        isVertical(a) === isVertical(b)))
  );
}

/** Whether a style's writing mode is vertical, where a container's inline
 *  axis is its height. */
function isVertical(style: ComputedStyle): boolean {
  return style.writingMode !== 'horizontal-tb';
}

/** Whether an element of this style may have a box that takes size
 *  containment: as `takesSizeContainment` says, or an inline box that may be
 *  replaced, which is atomic and takes it where its box is one. */
function mayTakeSizeContainment(el: Element, style: ComputedStyle): boolean {
  if (takesSizeContainment(style.display)) return true;
  return style.display === 'inline' && MAYBE_REPLACED.has(tagOf(el));
}

/** The elements a box may be replaced for (`replacedKind`, and an
 *  `<object>`'s image). */
const MAYBE_REPLACED = new Set([
  'frame',
  'img',
  'svg',
  'iframe',
  'video',
  'embed',
  'canvas',
  'object',
  'textarea',
  'meter',
  'progress',
  'select',
  'input',
]);

/** Whether a box of this `display` takes size containment (CSS Containment
 *  2, 3.1), as `containmentApplies` has it of a box: none for no box, an
 *  inline box, a table or any part of one but its caption. An inline box
 *  that is replaced takes it, which only its box says (`laidOutSize`); a
 *  container unit, which goes by this, passes over one. */
function takesSizeContainment(display: Display): boolean {
  switch (display) {
    case 'block':
    case 'inline-block':
    case 'list-item':
    case 'flex':
    case 'inline-flex':
    case 'table-caption':
      return true;
    default:
      return false;
  }
}

/** A shadow tree's sheets, as the cascade is handed them: every tree whose
 *  sheets read the same — `key` — shares their rules (`Cascade.bindShadows`),
 *  which a component stamped out on every card of a page has parsed and
 *  indexed once. */
export interface ShadowSheets {
  key: string;
  sheets: Stylesheet[];
}

/**
 * The rules written for one tree (CSS Scoping 1, 3.2): the document's, or a
 * set of shadow trees'. Its ordinary rules are in the cascade's indexes,
 * filed under `id` (`IndexedRule.scope`); what is here is what is asked of
 * the elements at its edges — its host, from inside (`:host`), the light
 * children assigned to its slots (`::slotted()`), and the parts of the
 * shadow trees of the hosts in it (`::part()`) — and its `@keyframes`.
 */
interface TreeRules {
  id: number;
  host: HostRule[];
  slotted: SlottedRule[];
  parts: PartRule[];
  keyframes: Map<string, KeyframesRule[]>;
  /** Its `@function` rules by name, in the order written; null for none. */
  functions: Map<string, FunctionRule[]> | null;
  /** Its `@position-try` rules' declarations, the last of each name. */
  positionTries: Map<
    string,
    { declarations: Declaration[]; layer: readonly number[] | null }
  >;
  /** Its `@counter-style` rules, in their order (`counterStylesOf`). */
  counters: CounterRule[];
}

interface CounterRule {
  name: string;
  rule: CounterStyleRule;
  media: MediaCondition[][] | null;
  layer: readonly number[] | null;
}

function newTreeRules(id: number): TreeRules {
  return {
    id,
    host: [],
    slotted: [],
    parts: [],
    keyframes: new Map(),
    functions: null,
    positionTries: new Map(),
    counters: [],
  };
}

/** The tree an element is in: its shadow root, null for the document's,
 *  how many shadow trees deep it is — the document's 0 — and its rules. */
interface TreeInfo {
  root: ShadowRoot | null;
  depth: number;
  rules: TreeRules;
}

/** What a rule is for of an element — itself, or a pseudo-element of it. */
type PseudoTarget = '' | PseudoElement;

/** A rule whose subject is its tree's host, seen from inside: `:host`,
 *  `:host()` or `:host-context()` alone, or before a pseudo-element. */
interface HostRule {
  rule: StyleRule;
  /** Its id in a sharing key, below every index's (`_scopedId`). */
  id: number;
  pseudo: PseudoTarget;
  host: (host: Element) => boolean;
}

/** `::slotted()`: what the slot has to be, in its tree, and what the light
 *  child assigned to it has to be. */
interface SlottedRule {
  rule: StyleRule;
  id: number;
  pseudo: PseudoTarget;
  slot: (slot: Element) => boolean;
  el: (el: Element) => boolean;
}

/** `::part()`: what the host has to be, in the rule's tree, the part names
 *  the element has to have, and the pseudo-classes after it. `inner` for
 *  one that hangs off `:host`, which is the tree's own host's parts, seen
 *  from inside: the elements of the tree, and of the trees inside it that
 *  export theirs to it (CSS Shadow Parts 1, 4.1). */
interface PartRule {
  rule: StyleRule;
  id: number;
  pseudo: PseudoTarget;
  host: (host: Element) => boolean;
  names: readonly string[];
  el: ((el: Element) => boolean) | null;
  inner: boolean;
}

/** The user agent's rules' tree (`IndexedRule.scope`): every one. */
const UA_SCOPE = -1;

/** What `Cascade.previous` answers for an element, or a pseudo-element,
 *  the document did not draw before: new, or under an element that was
 *  `display: none`. Its starting style stands for the style it had. */
export const UNRENDERED = Symbol('unrendered');

/**
 * The elements a declaration of theirs takes as `inherit`, whatever the
 * property: what an animation of their parent changes reaches them where
 * the property is not inherited too, `height: inherit` under a parent whose
 * height runs (`HtmlViewNode._animationReach`). Noted as a style is
 * computed, and never taken back: a mark too many restyles an element at
 * its parent's frames, which comes to what it was.
 */
export const INHERITS_EXPLICITLY = new WeakSet<object>();

const INHERIT_VALUE = /^\s*inherit\s*$/i;

/** The colour the UA sheet gives a table in quirks mode, which the cascade
 *  works out from the document's body (`Cascade._quirkColor`). */
const QUIRK_INHERIT = '-rx-quirk-inherit';

/** The body element of the document an element is in (HTML 3.1.3): the
 *  first child of its root element that is a `<body>` or a `<frameset>`,
 *  or null where there is none. */
function documentBody(el: Element): Element | null {
  let at: AnyNode = el;
  for (;;) {
    while (at.parent) at = at.parent;
    if (!(at instanceof ShadowRoot)) break;
    at = at.host;
  }
  if (!isDocument(at)) return null;
  for (const root of at.children) {
    if (!isTag(root)) continue;
    if (tagOf(root) !== 'html') return null;
    for (const child of root.children) {
      if (!isTag(child)) continue;
      const tag = tagOf(child);
      if (tag === 'body' || tag === 'frameset') return child;
    }
    return null;
  }
  return null;
}

/** The name a rule for an element is filed under: a type selector's,
 *  lower-cased, which in an XML document leaves the matcher to tell `DIV` from
 *  `div` (`compoundKey`). */
function bucketTag(el: Element): string {
  return el.namespace === undefined ? tagOf(el) : localNameOf(el).toLowerCase();
}

/** A selector that says something of the edge of a shadow tree. */
const SCOPING = /:host|::?(?:slotted|part)\(/i;

/** What the pointer entering or leaving an element can change
 *  (`Cascade.hoverTouches`): nothing; the element alone, and what is in it
 *  only through what it inherits (`HOVER_SELF`); the element and what is in
 *  it; those and the siblings after it; or those through a rule at a
 *  shadow tree's edge, which no restyle in place can answer
 *  (`StateRules.edge`). Each reaches more than the one before. */
export type HoverTouch = 0 | 1 | 2 | 3 | 4;
export const HOVER_UNTOUCHED = 0;
export const HOVER_SELF = 1;
export const HOVER_TOUCHED = 2;
export const HOVER_FOLLOWED = 3;
export const HOVER_EDGE = 4;

/**
 * The elements under one whose state changed that a compound leading below
 * reaches (`PointerCompounds.below`): those `match` names, among its
 * children where `child`, and anywhere under it otherwise. One `match` a
 * subject, so that a walk under an ancestor can be seen to cover a walk
 * under an element in it.
 */
export interface BelowReach {
  readonly match: (el: Element) => boolean;
  readonly child: boolean;
}

/** The sides of the viewport a style reads (`Cascade.viewportReaders`). */
export const VIEWPORT_WIDTH = 1;
export const VIEWPORT_HEIGHT = 2;
/** What sides of the viewport each style holds a length of, by the style:
 *  a style is shared by every element alike in what it is computed from. */
const VIEWPORT_SIDES = new WeakMap<ComputedStyle, number>();

/** Which pseudo-elements' rules test the pointer (`Cascade.hoverPseudo`). */
export const HOVER_PSEUDO_NONE = 0;
export const HOVER_PSEUDO_GENERATED = 1;
export const HOVER_PSEUDO_OTHER = 2;

/** The pseudo-elements a pointer move can restyle: `::selection`'s style
 *  is worked out as a selection is painted. */
const POINTER_PSEUDO_ELEMENTS = [
  'before',
  'after',
  'first-letter',
  'first-line',
  'marker',
  'details-content',
  'details-content-before',
  'details-content-after',
  'details-content-first-letter',
  'details-content-first-line',
  'picker-before',
  'picker-after',
  'picker-first-letter',
  'picker-first-line',
  'picker-backdrop',
] as const;

/** What a length in a container's units asks of the containers above
 *  an element: the nearest that has the axis, by no name (`_containerUnit`).
 *  Its answer is a size, which these are told apart by. */
const CQ_INLINE: ContainerQuery = {
  name: null,
  condition: '',
  axes: WIDTH_AXIS,
};
const CQ_BLOCK: ContainerQuery = {
  name: null,
  condition: '',
  axes: HEIGHT_AXIS,
};
/** The axis each read of a container unit's basis is of: `CQ_INLINE`'s and
 *  `CQ_BLOCK`'s, and those of a query's lengths (`_queryUnitKey`), whose
 *  answer is a size as theirs is. */
const UNIT_AXIS = new WeakMap<ContainerQuery, 'inline' | 'block'>([
  [CQ_INLINE, 'inline'],
  [CQ_BLOCK, 'block'],
]);

/** What a style reads of the root element's: a `rem` its font size, an
 *  `rlh` its line height (`Cascade.rootReaders`). */
export const ROOT_FONT_SIZE = 1;
export const ROOT_LINE_HEIGHT = 2;
/** A length read from the root's face — an `rex`, an `rcap`, an `rch`, an
 *  `ric`, an `rlh` — which a face of the root's that arrives moves, whatever
 *  the element's own face (`HtmlViewNode._takeFaces`). */
export const ROOT_FACE = 4;
/** What each style read of the root's, by the style, as `VIEWPORT_SIDES`. */
const ROOT_READS = new WeakMap<ComputedStyle, number>();

/** Whether a style read a length from the root's face (`ROOT_FACE`). */
export function readsRootFace(style: ComputedStyle): boolean {
  return ((ROOT_READS.get(style) ?? 0) & ROOT_FACE) !== 0;
}

/**
 * The styles that hold a length read from a face: an `ex`, a `ch`, an `lh`
 * of a `normal` line height. What a face that arrives changes in a style is
 * its family list, which a style can take where it is
 * (`HtmlViewNode._takeFaces`); these come out otherwise, and are computed
 * again. Noted by the style, since a style is shared, as `ROOT_READS` is.
 */
const FACE_READS = new WeakSet<ComputedStyle>();

/** Whether a length in a style was read from a face (`FACE_READS`). */
export function readsFace(style: ComputedStyle): boolean {
  return FACE_READS.has(style);
}

/** A compiled matcher, kept beside the rule it came from. */
interface IndexedRule {
  rule: StyleRule;
  match: ((el: Element) => boolean) | null;
  /** Set once compilation has been attempted, so a selector `css-select`
   *  refuses is not recompiled once per element for the rest of the pass. */
  compiled: boolean;
  /** Which rule this is, in a sharing key (`Cascade.sharedStyleFor`). */
  id: number;
  /** The ids and classes the rule asks of its subject's ancestors
   *  (`ancestorKeys`): an element with no ancestor of one of them is not
   *  the rule's, which is known without matching it. Null until first
   *  asked, and set by `Cascade._needsOf` alone, which notes the names. */
  needs: readonly string[] | null;
  /** Whether the selector is the class or the id the rule is filed under,
   *  and nothing else (`keyOnly`): an element its bucket is asked for is
   *  the rule's, with no matcher to run. */
  keyOnly: boolean;
  /** For a rule kept for drawings: whether it declares something a
   *  drawing's root does not have from its box's style. Null until asked. */
  root: boolean | null;
  /** The selector as it is matched in the tree a `<use>`'s copy is in
   *  (`Cascade.shapeStyles`), compiled once one is first asked. */
  inCopy: ((el: Element) => boolean) | null;
  inCopyCompiled: boolean;
  /** The tree the rule is for (`TreeRules.id`): the document's 0, a set
   *  of shadow trees' their own, and the user agent's every tree's
   *  (`UA_SCOPE`). */
  scope: number;
  /** For a rule written from inside a shadow tree past its top, `:host(…)
   *  .x`: what the tree's host has to be, asked once the rest of the
   *  selector has matched (`readHost`). Null in every other rule. */
  host: ((host: Element) => boolean) | null;
}

/**
 * What makes a selector's match depend on more than the element's own tag and
 * attributes and its ancestors' — its siblings, where it sits among them,
 * what it contains, or where the document is scrolled to. Two elements that
 * look alike from the root down can still differ under a rule with one of
 * these, so an element such a rule could reach does not share its style
 * (`Cascade.sharedStyleFor`). css-select spells some of them under other
 * names, and those count too: `:checked` and `:selected` read which option
 * comes first, and `:parent` and `:contains()` the element's contents; `:has-slotted` reads what the
 * host it is in has; and a control's state is in no attribute, so two forms
 * alike but for what was typed in them take different rules. Over-broad on
 * purpose: a `+` or `~` inside an attribute value, or the `~=` operator,
 * costs sharing and nothing else.
 *
 * `:disabled` and `:enabled` are not here, though they read which legend of
 * a fieldset comes first: the sharing key says which is (`_styleToShare`).
 * The UA sheet reads both, and every `<input>` and `<textarea>` would be
 * matched for itself: some 2.5 ms more of a whole restyle of a page of 600
 * controls.
 */
const UNSHAREABLE =
  /[+~]|:(?:first|last|only)-(?:child|of-type)|:nth-|:empty|:blank|:has\(|:has-slotted|:focus-within|:target|:scope|:-rx-modal-placed\b|:picture-in-picture\b|:(?:checked|selected|parent|defined|modal|navigation-source|interest-source|interest-target|(?:user-)?(?:in)?valid|in-range|out-of-range|placeholder-shown|indeterminate|default|read-only|read-write)\b|:(?:state|dir)\(|:i?contains\(/i;

/**
 * Rules bucketed by the key of their rightmost compound selector. An element
 * only ever tries `id`, its classes, its tag and the universal bucket.
 */
class RuleIndex {
  readonly byId = new Map<string, IndexedRule[]>();
  readonly byClass = new Map<string, IndexedRule[]>();
  readonly byTag = new Map<string, IndexedRule[]>();
  /** By the attribute their subject has to have, lower-cased. */
  readonly byAttr = new Map<string, IndexedRule[]>();
  /** Those whose subject is `:root`: asked of an element with no element
   *  above it. */
  readonly rootRules: IndexedRule[] = [];
  readonly universal: IndexedRule[] = [];
  /** Whether any rule in here is pointer-sensitive, so the renderer knows
   *  whether a pointer move can change the cascade at all. */
  hoverSensitive = false;
  /** …and focus-sensitive, for a widget taking the focus or giving it up. */
  focusSensitive = false;
  /** …and whether one is under `@container`, whose answer a scroll can
   *  turn with no layout (`Cascade.containerPseudo`). */
  containerSensitive = false;
  /** …and whether one tests `:target`, for the document's URL taking
   *  another fragment (`Cascade.setTarget`). */
  targetSensitive = false;
  /** …and whether one tests `:target-current`, `:target-before` or
   *  `:target-after`, for which the element view works a scroll marker
   *  group's active marker out (`noteScrollMarkers`). */
  markerSensitive = false;
  /** …and whether one tests `:hover` or `:active` of a scroll button, a
   *  scroll marker or their group (`Cascade.partsPointed`). */
  partsPointed = false;
  /** The rules that test `:hover` or the focus, in buckets of their own:
   *  the ones whose answers a pointer move or a focus change can change,
   *  which is all that is asked to know whether an element's did
   *  (`Cascade.pointerChanged`). Null until there is one. */
  pointer: RuleIndex | null = null;
  /** The buckets holding a rule an element cannot share its style under
   *  (`UNSHAREABLE`): the ids, classes and tags whose elements compute
   *  their own, and whether the universal bucket makes every element do so. */
  readonly ownStyleIds = new Set<string>();
  readonly ownStyleClasses = new Set<string>();
  readonly ownStyleTags = new Set<string>();
  readonly ownStyleAttrs = new Set<string>();
  ownStyleRoot = false;
  ownStyleEverywhere = false;
  /** How many rules are in here, so an empty index costs one comparison. */
  size = 0;
  /** Whether ids and classes are filed and asked for with no regard to
   *  ASCII case, as a document in quirks mode matches them (HTML's
   *  "case-sensitivity of selectors"): set by the cascade before anything
   *  is filed, and asked through `key`, so that what files a rule and what
   *  looks for it never disagree. */
  fold = false;
  private _contentAt = -1;
  private _content = false;

  /** Whether any rule in here declares a `content`: an index whose rules
   *  set only a look, as the user-agent sheet's `::scroll-button(*)` does,
   *  makes no box, and was matched against every element of every build
   *  to find that out. Worked out again when `size` has moved. */
  declaresContent(): boolean {
    if (this._contentAt !== this.size) {
      this._contentAt = this.size;
      this._content = false;
      for (const indexed of this.all()) {
        if (indexed.rule.declarations.some((d) => d.prop === 'content')) {
          this._content = true;
          break;
        }
      }
    }
    return this._content;
  }
  /** The rules under a media query, which a width can turn on or off
   *  (`Cascade.crossed`). */
  readonly withMedia: IndexedRule[] = [];
  private _nextId = 0;

  /** `self`: whether the index is a pseudo-element's, whose element is
   *  one of the containers its `@container` rules may ask — a `::before`
   *  asks the element it is in (CSS Conditional 5, 3.1). */
  constructor(readonly self = false) {}

  /** An id or a class as it is filed and looked for here (`fold`). */
  key(name: string): string {
    return this.fold ? asciiLower(name) : name;
  }

  /** Every rule filed here, bucket by bucket. */
  *all(): IterableIterator<IndexedRule> {
    for (const map of [this.byId, this.byClass, this.byTag, this.byAttr]) {
      for (const bucket of map.values()) yield* bucket;
    }
    yield* this.rootRules;
    yield* this.universal;
  }

  /** A rule of another index, filed here under its key as it is. */
  adopt(indexed: IndexedRule): void {
    this.size += 1;
    this._bucket(rightmostKey(indexed.rule.selector)).push(indexed);
  }

  /**
   * Whether a bucket here could hold a rule for `el`, by its tag, id and
   * classes and without matching anything: an index of a rule or two is
   * asked of every element — the user-agent sheet's `q::before` and
   * `q::after` made every element of a document split its `class` twice —
   * and almost none of them has a rule in it.
   */
  reaches(el: Element): boolean {
    if (this.universal.length || this.byTag.has(bucketTag(el))) return true;
    return this.names(el);
  }

  /** Whether a bucket here is for `el`'s id, a class of its, an attribute
   *  it has, or `:root` where nothing is above it. */
  names(el: Element): boolean {
    if (this.byAttr.size && this.attrs(el)) return true;
    if (this.rootRules.length && !elementParent(el)) return true;
    if (this.byId.size) {
      const id = attr(el, 'id');
      if (id && this.byId.has(this.key(id))) return true;
    }
    if (this.byClass.size) {
      const className = classOf(el);
      if (className) {
        for (const name of className.split(CLASS_SPACE)) {
          if (name && this.byClass.has(this.key(name))) return true;
        }
      }
    }
    return false;
  }

  /** Whether a bucket here is for an attribute `el` has. */
  attrs(el: Element): boolean {
    const attribs = el.attribs;
    for (const name in attribs) {
      if (this.byAttr.has(name)) return true;
      const lower = name.toLowerCase();
      if (lower !== name && this.byAttr.has(lower)) return true;
    }
    return false;
  }

  add(
    rule: StyleRule,
    key = rightmostKey(rule.selector),
    scope = 0,
    host: ((host: Element) => boolean) | null = null,
  ): IndexedRule {
    this.size += 1;
    const indexed: IndexedRule = {
      rule,
      match: null,
      compiled: false,
      id: this._nextId++,
      needs: null,
      keyOnly: keyOnly(rule.selector, key),
      root: null,
      inCopy: null,
      inCopyCompiled: false,
      scope,
      host,
    };
    const probe = probeText(rule);
    if (probe.includes(':hover') || probe.includes(':active')) {
      this.hoverSensitive = true;
    }
    const focus = FOCUS.test(probe);
    if (focus) this.focusSensitive = true;
    if (TARGET_PSEUDO.test(probe)) this.targetSensitive = true;
    if (MARKER_PSEUDO.test(probe)) this.markerSensitive = true;
    if (PART_POINTED.test(probe)) this.partsPointed = true;
    if (rule.containers) this.containerSensitive = true;
    // and one under `@container`, whose answer is the container's an
    // element finds above it, which no sharing key says; and one in an
    // `@scope`, whose root is an element above it
    if (UNSHAREABLE.test(rule.selector) || rule.containers || rule.scope) {
      const { name } = key;
      if (key.kind === 'id') this.ownStyleIds.add(this.key(name));
      else if (key.kind === 'class') this.ownStyleClasses.add(this.key(name));
      else if (key.kind === 'tag') this.ownStyleTags.add(name);
      else if (key.kind === 'attr') this.ownStyleAttrs.add(name);
      else if (key.kind === 'root') this.ownStyleRoot = true;
      else this.ownStyleEverywhere = true;
    }
    this._bucket(key).push(indexed);
    if (rule.media) this.withMedia.push(indexed);
    if (focus || HOVER.test(probe)) {
      if (!this.pointer) {
        this.pointer = new RuleIndex(this.self);
        this.pointer.fold = this.fold;
      }
      this.pointer.size += 1;
      this.pointer._bucket(key).push(indexed);
    }
    return indexed;
  }

  private _bucket(key: SelectorKey): IndexedRule[] {
    return key.kind === 'id'
      ? mapBucket(this.byId, this.key(key.name))
      : key.kind === 'class'
        ? mapBucket(this.byClass, this.key(key.name))
        : key.kind === 'tag'
          ? mapBucket(this.byTag, key.name)
          : key.kind === 'attr'
            ? mapBucket(this.byAttr, key.name)
            : key.kind === 'root'
              ? this.rootRules
              : this.universal;
  }
}

/** Both bars, hidden by nothing (`scrollbarHidden`). */
/** What a page's `::-webkit-scrollbar` makes of an element's scrollbars
 *  (`Cascade.scrollbarHidden`): which it hides, whether it styles them at
 *  all, and how thick it makes them. */
export interface OwnScrollbars {
  x: boolean;
  y: boolean;
  own?: boolean;
  width?: number;
  height?: number;
}
const SHOWN: OwnScrollbars = { x: false, y: false };

/** The pseudo-elements a rule can style here. */
type PseudoElement =
  | 'before'
  | 'after'
  | 'first-letter'
  | 'first-line'
  | 'marker'
  | 'selection'
  | 'placeholder'
  | 'scrollbar'
  | 'slider-thumb'
  | 'slider-track'
  | 'spin-button'
  | 'file-selector-button'
  | 'backdrop'
  | 'cue'
  // a cue's WebVTT Node Objects, `::cue(selector)`, filed under the
  // selector in its parentheses, which a node is matched against
  | 'cue-node'
  | 'scroll-marker'
  // a `::column::scroll-marker`, by the multicol container
  | 'column-marker'
  | 'scroll-marker-group'
  | ScrollButton
  | 'details-content'
  | 'checkmark'
  | 'picker-icon'
  // a customizable select's `::picker(select)`, the one `::picker()` has
  | 'picker'
  | 'column'
  // a `::marker` of a `::before` or an `::after` that is a list item, by
  // the element they are of (CSS Pseudo 4, 4.2)
  | 'before-marker'
  | 'after-marker'
  // a `::details-content`'s or a `::picker(select)`'s own, which are what
  // is generated in that box and its first line (CSS Pseudo 4, 4.2)
  | NestedPseudo;

/** The pseudo-elements of a pseudo-element's box: filed by the element that
 *  is of, and styled from that box (`Cascade.nestedPseudoStyleFor`). */
export type NestedPseudo =
  | 'details-content-before'
  | 'details-content-after'
  | 'details-content-first-letter'
  | 'details-content-first-line'
  | 'picker-before'
  | 'picker-after'
  | 'picker-first-letter'
  | 'picker-first-line'
  | 'picker-backdrop';
const NESTED_PSEUDOS: ReadonlySet<string> = new Set<NestedPseudo>([
  'details-content-before',
  'details-content-after',
  'details-content-first-letter',
  'details-content-first-line',
  'picker-before',
  'picker-after',
  'picker-first-letter',
  'picker-first-line',
  'picker-backdrop',
]);

/** The pseudo-elements a widget is told of, and not a box of the document's
 *  (`Cascade.partStyle`). */
export type WidgetPart =
  | 'placeholder'
  | 'slider-thumb'
  | 'slider-track'
  | 'spin-button'
  | 'file-selector-button';

/** A widget's part's style (`Cascade._widgetPart`), and what it was worked
 *  out from. */
interface KeptPart {
  from: ComputedStyle;
  key: string;
  style: ComputedStyle;
}

/** What a highlight rule at a shadow tree's edge is filed as among its
 *  tree's lists, by the highlight's name (`highlightKey`): no pseudo-element
 *  of `PseudoElement`'s has a space or a colon in it, so no two meet. */
function highlightTarget(name: string): PseudoTarget {
  return `highlight:${name}` as PseudoTarget;
}

/** A selector's trailing `::before`, `::after`, `::first-letter`,
 *  `::first-line`, `::marker`, `::selection`, `::placeholder`,
 *  `::backdrop`, `::file-selector-button`, `::target-text` or a
 *  `::highlight()`, or CSS 2's single-colon spelling of any of its first
 *  four. `::-webkit-input-placeholder` is `::placeholder` under the name
 *  WebKit gave it, which Chrome and Safari still take, and pages written
 *  before the standard name still use, as `::-webkit-file-upload-button` is
 *  `::file-selector-button`. `::-webkit-slider-thumb` and
 *  `::-webkit-slider-runnable-track` are a range's, which only Chrome's and
 *  Safari's names reach, and every page that draws one writes. */
const PSEUDO_ELEMENT =
  /::?(before|after|first-letter|first-line)$|::(marker|selection|placeholder|file-selector-button|backdrop|cue|details-content|checkmark|picker-icon|picker\(\s*select\s*\)|column|target-text|spelling-error|grammar-error|-webkit-input-placeholder|-webkit-file-upload-button|-webkit-scrollbar|-webkit-slider-thumb|-webkit-slider-runnable-track|-webkit-inner-spin-button)$|::highlight\(\s*((?:\\[0-9a-fA-F]{1,6}[ \t\n\r\f]?|\\[^\n\r\f]|[^\s()\\])+)\s*\)$|::scroll-button\(\s*([a-zA-Z*-]+)\s*\)((?::(?:enabled|disabled|focus-visible|focus|hover|active)|:(?:is|where|not)\(\s*:(?:enabled|disabled|focus-visible|focus|hover|active)\s*\))*)$|::scroll-marker((?::(?:target-(?:current|before|after)|focus-visible|focus-within|focus|hover|active)|:(?:is|where|not)\(\s*:(?:target-(?:current|before|after)|focus-visible|focus-within|focus|hover|active)\s*\))*)$|::scroll-marker-group((?::(?:focus-within|hover|active)|:(?:is|where|not)\(\s*:(?:focus-within|hover|active)\s*\))*)$/i;

/**
 * The rules a `::scroll-button()` rule is filed as, by direction: its rule
 * for the element, with a test of the button's state where it names one,
 * `:-rx-scroll-button(<direction> enabled)` — what the element view says of
 * the element (`scrollButtonEnabled`), told as a change of
 * `-rx-scroll-buttons`. Its specificity is the rule's, the state counted
 * in.
 */
function scrollButtonRules(pseudo: {
  rule: StyleRule;
  buttons?: readonly ScrollButton[];
  physical?: string;
  states?: string;
}): [ScrollButton, StyleRule][] {
  const out: [ScrollButton, StyleRule][] = [];
  for (const which of pseudo.buttons!) {
    const direction = which.slice('scroll-button-'.length);
    const tests = partStates(
      pseudo.states ?? '',
      (state) => `:-rx-scroll-button(${direction} ${state})`,
    );
    const rule =
      tests || pseudo.physical
        ? { ...pseudo.rule, selector: pseudo.rule.selector + tests }
        : pseudo.rule;
    if (pseudo.physical) PHYSICAL_BUTTONS.set(rule, pseudo.physical);
    out.push([which, rule]);
  }
  return out;
}

/** A scroll container's `::scroll-button()`s, one a logical direction, in
 *  the order they are made (CSS Overflow 5, 4). */
export type ScrollButton =
  | 'scroll-button-block-start'
  | 'scroll-button-inline-start'
  | 'scroll-button-inline-end'
  | 'scroll-button-block-end';
export const SCROLL_BUTTONS: readonly ScrollButton[] = [
  'scroll-button-block-start',
  'scroll-button-inline-start',
  'scroll-button-inline-end',
  'scroll-button-block-end',
];

/** What a `::scroll-button()`'s argument names: `*` each of them, a
 *  physical direction any of them, by its scroller's writing mode and
 *  direction (`PHYSICAL_BUTTONS`). */
const SCROLL_BUTTON_NAMES: Readonly<Record<string, readonly ScrollButton[]>> = {
  '*': SCROLL_BUTTONS,
  'block-start': ['scroll-button-block-start'],
  'inline-start': ['scroll-button-inline-start'],
  'inline-end': ['scroll-button-inline-end'],
  'block-end': ['scroll-button-block-end'],
  up: SCROLL_BUTTONS,
  left: SCROLL_BUTTONS,
  right: SCROLL_BUTTONS,
  down: SCROLL_BUTTONS,
};

/** The physical direction a filed `::scroll-button()` rule names, which is
 *  the button's it is filed under only where the scroller's writing mode
 *  and direction say so (`scrollButtonStyleFor`). */
const PHYSICAL_BUTTONS = new WeakMap<StyleRule, string>();

/** The logical direction a `::scroll-button()`'s argument comes to in its
 *  scroller's writing mode and direction: `left` is `inline-start` from
 *  left to right, `inline-end` from right to left, and `block-end` in
 *  `vertical-rl`. */
export function logicalScrollButton(
  named: string,
  mode: string,
  direction: string,
): string {
  if (!/^(?:up|down|left|right)$/.test(named)) return named;
  const rtl = direction === 'rtl';
  if (mode === 'horizontal-tb') {
    if (named === 'up') return 'block-start';
    if (named === 'down') return 'block-end';
    return (named === 'left') !== rtl ? 'inline-start' : 'inline-end';
  }
  // the lines of `sideways-lr` run up the page
  const up = rtl !== (mode === 'sideways-lr');
  if (named === 'up') return up ? 'inline-end' : 'inline-start';
  if (named === 'down') return up ? 'inline-start' : 'inline-end';
  const lr = mode === 'vertical-lr' || mode === 'sideways-lr';
  return (named === 'left') === lr ? 'block-start' : 'block-end';
}

/** The states a rule tests after a `::scroll-button()`, a `::scroll-marker`
 *  or a marker group, as `PSEUDO_ELEMENT` takes them, each asked of the
 *  element as `ask` writes it: `:hover`, `:is(:hover)` and `:not(:hover)`. */
function partStates(text: string, ask: (state: string) => string): string {
  return text
    .toLowerCase()
    .replace(/:(is|where|not)\(\s*:([a-z-]+)\s*\)/g, (_m, fn, state) =>
      fn === 'not' ? `:not(${ask(state)})` : ask(state),
    )
    .replace(/:([a-z-]+)(?=:|$)/g, (_m, state) => ask(state));
}

/** The pseudo-elements WebKit named, under what their rules are kept by. */
const VENDOR_PSEUDO_ELEMENTS: Readonly<Record<string, PseudoElement>> = {
  '-webkit-input-placeholder': 'placeholder',
  '-webkit-file-upload-button': 'file-selector-button',
  '-webkit-scrollbar': 'scrollbar',
  '-webkit-slider-thumb': 'slider-thumb',
  '-webkit-slider-runnable-track': 'slider-track',
  '-webkit-inner-spin-button': 'spin-button',
};

/**
 * The name `::target-text`'s rules are kept under among the custom
 * highlights' (`Cascade.highlightStyle`): the text a URL's text directive
 * matched (`text-fragments.ts`) is a highlight like any other, with a look
 * the UA sheet gives it, and painted above them (CSS Pseudo 4, 3.5). No
 * `::highlight()` can name it, since no identifier starts with a space.
 */
export const TARGET_TEXT = ' target-text';

/** Whether a highlight's rule has read a custom property in this process:
 *  until one does, a change of nothing but those draws nothing. One does
 *  draw where such a highlight is lit, in a style worked out as it is
 *  painted (WPT's highlight-custom-properties-dynamic-001). */
export const highlightVars = { seen: false };

/** The names `::spelling-error`'s and `::grammar-error`'s rules are kept
 *  under, as `TARGET_TEXT` is: nothing here checks a spelling, so they
 *  paint nothing, and `getComputedStyle` reads them all the same. */
const SPELLING_ERROR = ' spelling-error';
const GRAMMAR_ERROR = ' grammar-error';
/** And `::search-text`'s, a find-in-page's matches, of which there are none:
 *  a rule for the match it is at (`:current`) is a name nothing asks for. */
const SEARCH_TEXT = ' search-text';
const SEARCH_TEXT_RULE =
  /::search-text(?::(current)|:not\(\s*:current\s*\))?$/i;
/** And the one `highlightPseudoStyle` asks for `::selection`'s, whose
 *  rules are indexed with the other pseudo-elements'. */
const SELECTION = ' selection';
/**
 * The name `::highlight(*)`'s rules are kept under: the universal
 * highlight, whose rules every custom highlight takes beneath its own
 * (CSS Pseudo 4, 3.4). Filed at one type less than the rule as written,
 * since it counts no specificity: a `::highlight(foo)` wins over it
 * wherever it stands in the sheet. `::highlight(\*)` is the highlight
 * named `*`, which no space starts.
 */
const UNIVERSAL_HIGHLIGHT = ' *';

/**
 * The key a highlight pseudo-element's rules are kept under, from its name
 * as `getComputedStyle` hands it over without its colons: `selection`,
 * `target-text`, `spelling-error`, `grammar-error`, or `highlight(name)`
 * with the custom highlight's name unescaped. Null for any other.
 */
export function highlightKey(pseudo: string): string | null {
  switch (pseudo) {
    case 'selection':
      return SELECTION;
    case 'target-text':
      return TARGET_TEXT;
    case 'spelling-error':
      return SPELLING_ERROR;
    case 'grammar-error':
      return GRAMMAR_ERROR;
    case 'search-text':
      return SEARCH_TEXT;
  }
  const m = /^highlight\(([\s\S]+)\)$/.exec(pseudo);
  return m ? m[1] : null;
}

/** A highlight pseudo-element's style as `getComputedStyle` reads it
 *  (`Cascade.highlightPseudoStyle`), and whether its `color` is
 *  `currentColor`, the originating element's, which a descendant's that
 *  inherits it is its own originating element's. */
export interface HighlightPseudoStyle {
  style: ComputedStyle;
  currentColor: boolean;
  /** The `color` declared of a function of `currentColor`, if it was. */
  waits: Declaration | null;
}

/** What each property a highlight pseudo-element takes sets of its
 *  computed style (CSS Pseudo 4, 3.2): the rest are its originating
 *  element's. */
const HIGHLIGHT_FIELDS: Record<string, readonly HighlightField[]> = {
  color: ['color'],
  'background-color': ['backgroundColor', 'backgroundColorSource'],
  background: ['backgroundColor', 'backgroundColorSource'],
  'text-decoration': [
    'textDecorationLine',
    'textDecorationColor',
    'textDecorationStyle',
    'textDecorationThickness',
  ],
  'text-decoration-line': ['textDecorationLine'],
  'text-decoration-color': ['textDecorationColor'],
  'text-decoration-style': ['textDecorationStyle'],
  'text-decoration-thickness': ['textDecorationThickness'],
  'text-underline-offset': ['textUnderlineOffset'],
  'text-shadow': ['textShadow'],
  fill: ['fill'],
  stroke: ['stroke'],
  'stroke-width': ['strokeWidth'],
};
type HighlightField =
  | 'color'
  | 'backgroundColor'
  | 'backgroundColorSource'
  | 'textDecorationLine'
  | 'textDecorationColor'
  | 'textDecorationStyle'
  | 'textDecorationThickness'
  | 'textUnderlineOffset'
  | 'textShadow'
  | 'fill'
  | 'stroke'
  | 'strokeWidth';
const UNDERLINE_POSITION = 'text-underline-position';
const HIGHLIGHT_FIELD_LIST: readonly HighlightField[] = [
  ...new Set(Object.values(HIGHLIGHT_FIELDS).flat()),
];

/**
 * What a highlight's rules set, in cascade order (`candidates` sorted by
 * `byCascade`): the colour, the background, its lines and its shadow. A
 * colour or a background counts only where the declaration that wins it is
 * one: an invalid value is no declaration, and `revert` goes back to the
 * user agent's, which has none — so either leaves the paired defaults to
 * the palette (CSS Pseudo 4, 3.6; css-pseudo/active-selection-053, -054 and
 * selection-background-color-revert). A function — a `var()`, a
 * `light-dark()`, a `color-mix()` — is taken as setting it, since what it
 * comes to is the computed style's to say (highlight-styling-004), and so
 * is a system colour (`Mark`, `MarkText`).
 */
/** What of a `::selection` paints a selected SVG text's glyphs
 *  (`svgSelectionPaint`). */
const SVG_SELECTION_PROPS = new Set([
  'fill',
  'stroke',
  'stroke-width',
  'color',
  'text-shadow',
]);

function highlightSets(candidates: readonly Candidate[]): {
  color: boolean;
  background: boolean;
  decorated: boolean;
  shadowed: boolean;
  /** The winning `color` and background, in lower case. */
  ink: string;
  ground: string;
} {
  let color: string | null = null;
  let background: string | null = null;
  let decorated = false;
  let shadowed = false;
  for (const candidate of candidates) {
    for (const d of candidate.declarations) {
      if (d.prop === 'color') color = d.value;
      else if (d.prop === 'background-color') background = d.value;
      else if (d.prop === 'background') background = '';
      else if (DECORATION_PROPS.has(d.prop)) decorated = true;
      else if (d.prop === 'text-shadow') shadowed = true;
    }
  }
  return {
    color: setsColour(color),
    background: setsColour(background),
    decorated,
    shadowed,
    ink: (color ?? '').trim().toLowerCase(),
    ground: (background ?? '').trim().toLowerCase(),
  };
}

/**
 * The colour a highlight draws the text it lights in: its rules' where they
 * set one, and its parent's highlight's where they do not, or take it
 * (`inherit`). Null for `currentColor`, which is what it starts at: the
 * colour of the highlight layer under it, or the element's own where none
 * sets one (CSS Pseudo 4, 3.6.3), which only the painter knows
 * (`withInk` in `paint.ts`).
 */
function highlightInk(
  sets: ReturnType<typeof highlightSets>,
  own: ComputedStyle,
  parent: SelectionStyle | null,
): string | null {
  if (sets.ink === 'currentcolor') return null;
  if (!sets.color || sets.ink === 'inherit' || sets.ink === 'unset') {
    return parent?.color ?? null;
  }
  return own.color;
}

/** Whether a highlight's rules give it a background of its own, rather than
 *  its parent's (`highlightInk`). */
function groundsItself(sets: ReturnType<typeof highlightSets>): boolean {
  return (
    sets.background && sets.ground !== 'inherit' && sets.ground !== 'unset'
  );
}

/** A highlight's own `text-decoration` as a style whose lines are its own
 *  alone, or null for none: the ones the element's text is drawn with are
 *  the element's to draw, and the highlight's computed style inherits them
 *  as any style does. */
export function highlightDecoration(own: ComputedStyle): ComputedStyle | null {
  const ruled = { ...own, underline: null, lineThrough: null, overline: null };
  decorate(ruled);
  return ruled.underline || ruled.lineThrough || ruled.overline ? ruled : null;
}

/** Whether a highlight's winning colour declaration sets anything: `''`
 *  for a `background` shorthand, which is taken as setting it. */
function setsColour(value: string | null): boolean {
  if (value === null) return false;
  const v = value.trim().toLowerCase();
  if (v === 'revert' || v === 'revert-layer' || v === 'revert-rule') {
    return false;
  }
  if (v === '' || v.includes('(') || CSS_WIDE_KEYWORDS.has(v)) return true;
  // a system colour, which the UA's `::target-text` look is written in
  if (SYSTEM_COLOR.test(v)) return true;
  return parseColor(value) !== null;
}

const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset']);

/**
 * A highlight's background, `own` where its rules set one and its parent's
 * highlight's where they do not (CSS Pseudo 4, 3.5), with `currentColor`
 * worked out to the highlight's own colour, `current`, since a context
 * takes no `currentColor`. One that waits for the colour is kept as
 * it computed (`backgroundWaits`), and a highlight that inherits it works it
 * out again with its own: a `<span>` whose `::selection` sets a colour, in
 * a `div::selection { background: currentColor }`, is lit in that colour.
 * A highlight with no colour up its chain passes `current` null and
 * keeps the value as it computed: its `currentColor` is the colour of the
 * highlight layer under it (3.6.3), which only the painter knows
 * (`_litReplaced`).
 */
function highlightBackground(
  own: string | null | undefined,
  parent: SelectionStyle | null,
  current: string | null,
): Pick<SelectionStyle, 'background' | 'backgroundWaits'> {
  const given =
    own !== undefined
      ? own
      : (parent?.backgroundWaits ?? parent?.background ?? null);
  if (given === null) return { background: null };
  if (given !== 'currentColor' && !waitsForColor(given)) {
    return { background: given };
  }
  if (current === null) return { background: given, backgroundWaits: given };
  return { background: inkColor(given, current), backgroundWaits: given };
}

/**
 * What a `::selection` makes of the text it covers (CSS Pseudo 4, 3.2): the
 * colour the text is drawn in, null for its own, and the band under it,
 * null for none.
 */
export interface SelectionStyle {
  color: string | null;
  background: string | null;
  /** The background as it computed, where it is `currentColor` or waits for
   *  it (a mix): what a highlight that inherits it works out again with its
   *  own colour (`highlightBackground`). Absent for any other. */
  backgroundWaits?: string;
  /** A highlight's own `text-decoration`, a custom highlight's or the
   *  selection's, as a style whose `underline` and `lineThrough` are its
   *  lines and nothing it inherits: drawn over the text it lights
   *  (`paintHighlightRules`). Null or absent for none. */
  decoration?: ComputedStyle | null;
  /** A `::selection` that sets lines and no colour, at the root of its
   *  chain: its colours are the palette's, as a selection no rule styles
   *  is (CSS Pseudo 4, 3.3.1). */
  palette?: boolean;
  /** Its colours are the user agent's, which no rule of an author's has set
   *  either of up its chain: an element whose rule sets one takes neither
   *  (CSS Pseudo 4, 3.3.1). */
  agent?: boolean;
  /** A highlight's own `text-shadow`, cast from the text it lights
   *  (`paintHighlightShadows`), with the colour a shadow in `currentColor`
   *  takes, which the painter works out (`withInk`): null until then. Null
   *  or absent for none. */
  shadow?: { shadows: BoxShadow[]; color: string | null } | null;
}

/**
 * What applies to a `::marker` (CSS Pseudo 4, 4.3): the font, `white-space`,
 * `color`, `content` and the animation and transition properties, and the
 * text properties Chromium adds to them (its `valid_for_marker`), with
 * `-webkit-text-fill-color` and its kin, which Gecko takes. A rule's other
 * declarations, an animation's frames of them among them, are dropped from
 * a marker's cascade, so `position`, `float`, `opacity` and `list-style`
 * read their initial values there (WPT's marker-supported-properties).
 */
const MARKER_TAKES = new Set([
  'all',
  'color',
  'content',
  // which Gecko takes, as CSS Lists 3, 4.6 has every element and
  // pseudo-element with a box count
  'counter-increment',
  'counter-reset',
  'counter-set',
  'cursor',
  'direction',
  'font',
  'font-family',
  'font-feature-settings',
  'font-kerning',
  'font-language-override',
  'font-optical-sizing',
  'font-palette',
  'font-size',
  'font-size-adjust',
  'font-stretch',
  'font-style',
  'font-synthesis',
  'font-synthesis-position',
  'font-synthesis-small-caps',
  'font-synthesis-style',
  'font-synthesis-weight',
  'font-variant',
  'font-variant-alternates',
  'font-variant-caps',
  'font-variant-east-asian',
  'font-variant-emoji',
  'font-variant-ligatures',
  'font-variant-numeric',
  'font-variant-position',
  'font-variation-settings',
  'font-weight',
  'hyphens',
  '-webkit-hyphens',
  'letter-spacing',
  'line-break',
  'line-height',
  'overflow-wrap',
  'word-wrap',
  'quotes',
  'tab-size',
  'text-combine-upright',
  'text-decoration-skip-ink',
  'text-decoration-skip-spaces',
  'text-emphasis',
  'text-emphasis-color',
  'text-emphasis-position',
  'text-emphasis-style',
  'text-orientation',
  'text-shadow',
  'text-transform',
  'text-wrap',
  'text-wrap-mode',
  'text-wrap-style',
  'unicode-bidi',
  'white-space',
  'white-space-collapse',
  'word-break',
  'word-spacing',
  '-webkit-text-fill-color',
  '-webkit-text-stroke',
  '-webkit-text-stroke-color',
  '-webkit-text-stroke-width',
]);

/** Whether a declaration of `prop` applies to a `::marker` (`MARKER_TAKES`):
 *  a custom property does, and the animation and transition properties
 *  under any name. */
function markerTakes(prop: string): boolean {
  const name = standardName(prop.toLowerCase());
  return (
    name.startsWith('--') ||
    name.startsWith('animation') ||
    name.startsWith('transition') ||
    MARKER_TAKES.has(name)
  );
}

/**
 * What applies to a `::first-line` (CSS Pseudo 4, 2.1.1): fonts, colour and
 * opacity, the background, what is set of inline text, its decorations, and
 * the animation properties. The rest a rule says is dropped from its
 * cascade, as from a marker's, so a page reads its initial value, as in
 * every browser (WPT's first-line-allowed-properties).
 */
const FIRST_LINE_TAKES = new Set([
  'all',
  'color',
  'opacity',
  'mix-blend-mode',
  'direction',
  'unicode-bidi',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'baseline-source',
  'vertical-align',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'line-fit-edge',
  'text-box-edge',
  'text-justify',
  'text-shadow',
  'text-transform',
  'text-rendering',
  'text-orientation',
  'text-combine-upright',
  'text-autospace',
  'text-spacing',
  'text-spacing-trim',
  'hanging-punctuation',
  'ruby-align',
  'ruby-overhang',
  'ruby-position',
  'fill',
  'stroke',
  'paint-order',
]);
/** And the families of them, by how each name starts. */
const FIRST_LINE_FAMILIES =
  /^(?:--|font|background|animation|text-decoration|text-underline|text-emphasis|-webkit-text-)/;

/** And what a `::first-letter` takes besides (2.2.1): its box's margins,
 *  padding, borders and shadows, and where it floats or is sunk. */
const FIRST_LETTER_FAMILIES =
  /^(?:margin|padding|border|corner|outline|initial-letter|box-)|^(?:float|shape-outside|shape-margin|shape-image-threshold)$/;

/** Whether a declaration of `prop` applies to a `::first-line`. */
function firstLineTakes(prop: string): boolean {
  const name = standardName(prop.toLowerCase());
  return FIRST_LINE_TAKES.has(name) || FIRST_LINE_FAMILIES.test(name);
}

/** Whether a declaration of `prop` applies to a `::first-letter`. */
function firstLetterTakes(prop: string): boolean {
  return (
    firstLineTakes(prop) ||
    FIRST_LETTER_FAMILIES.test(standardName(prop.toLowerCase()))
  );
}

/** Whether an element's own rules give it a colour, and not its parent's. */
function setsColor(candidates: readonly Candidate[]): boolean {
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const { declarations, only } = candidates[i];
    for (let j = declarations.length - 1; j >= 0; j -= 1) {
      const d = declarations[j];
      if (d.prop !== 'color' || (only >= 0 && only !== j)) continue;
      return !/^(?:inherit|unset|currentcolor)$/i.test(d.value.trim());
    }
  }
  return false;
}

/** What applies to each of an element's pseudo-elements that takes some
 *  properties alone, by what its animations are kept under. */
const TARGET_TAKES: Readonly<
  Record<string, ((prop: string) => boolean) | undefined>
> = {
  marker: markerTakes,
  'first-line': firstLineTakes,
  'first-letter': firstLetterTakes,
};

/** A pseudo-element's candidates with what does not apply to it dropped
 *  (`markerTakes`): a candidate that takes one declaration (`only`) takes it
 *  where it applies, and is dropped where it does not. */
function applying(
  candidates: Candidate[],
  takes: (prop: string) => boolean,
): Candidate[] {
  const out: Candidate[] = [];
  for (const c of candidates) {
    if (c.only >= 0) {
      const d = c.declarations[c.only];
      if (d && takes(d.prop)) out.push({ ...c, declarations: [d], only: 0 });
    } else if (c.declarations.every((d) => takes(d.prop))) {
      out.push(c);
    } else {
      out.push({
        ...c,
        declarations: c.declarations.filter((d) => takes(d.prop)),
      });
    }
  }
  return out;
}

/**
 * The HTML style sheet's `::marker` rule (HTML 15.3.8, CSS Lists 3, 3.1.1):
 * a marker's direction isolated, its case its own, so an item in capitals
 * has no marker in them, its digits as wide as one another, which the
 * numbers of a list line up by, and no indent. A `text-indent` applies to
 * no marker (`MARKER_TAKES`), so it is never another.
 */
const MARKER_SHEET: Candidate = {
  origin: Origin.UserAgent,
  context: 0,
  tree: null,
  layer: null,
  specificity: 1,
  order: -1,
  declarations: parseDeclarations(
    'unicode-bidi: isolate; font-variant-numeric: tabular-nums;' +
      ' text-transform: none; text-indent: 0',
  ),
  only: -1,
};

/** The properties of a highlight's `text-decoration`, which it draws over
 *  the text it lights (CSS Pseudo 4, 3.6). */
const DECORATION_PROPS = new Set([
  'text-decoration',
  'text-decoration-line',
  'text-decoration-color',
  'text-decoration-style',
  'text-decoration-thickness',
  'text-underline-offset',
]);

/**
 * A rule for a pseudo-element, as the pseudo-element it styles and a rule
 * for the element it hangs off, which is what gets matched. The specificity
 * is the whole selector's, the pseudo-element counted in. `p::before`
 * matches `p`; `p ::before` and `p > ::before` have nothing left of their
 * last compound and match any child, `p *` and `p > *`.
 */
/** The properties `::cue` and `::cue()` take (WebVTT 8.2.1), each a name
 *  or the start of a shorthand's longhands' names; every other declaration
 *  of their rules is passed over. */
const CUE_PROPERTIES =
  /^(?:color|opacity|visibility|text-shadow|line-height|white-space|text-combine-upright|ruby-position|text-decoration|background|outline|font)(?:-|$)|^--/;

/** The element a track's STYLE blocks match `::cue`'s originating element
 *  against: no name, namespace, attribute or parent (`_embeddedInto`). */
const EMBEDDED_ORIGIN = (() => {
  const el = new DomElement('', {});
  el.namespace = '';
  return el;
})();

const CUE_ONLY = new WeakMap<Declaration[], Declaration[]>();
const CUE_NODE_ONLY = new WeakMap<Declaration[], Declaration[]>();
/** A candidate of a cue's rule with only what a cue takes of it; of a
 *  `::cue(selector)` rule (`node`), not its `opacity`, which no engine
 *  gives an object (WPT's not_allowed_properties). */
function cueOnly(c: Candidate, node = false): Candidate {
  const cache = node ? CUE_NODE_ONLY : CUE_ONLY;
  let kept = cache.get(c.declarations);
  if (!kept) {
    kept = c.declarations.filter(
      (d) =>
        CUE_PROPERTIES.test(d.prop) && !(node && d.prop.startsWith('opacity')),
    );
    cache.set(c.declarations, kept);
  }
  if (kept.length === c.declarations.length) return c;
  // `only` names a declaration by its place, which the filter moved; one
  // it dropped leaves the candidate nothing
  if (c.only < 0) return { ...c, declarations: kept };
  const only = kept.indexOf(c.declarations[c.only]);
  return only < 0
    ? { ...c, declarations: [], only: -1 }
    : { ...c, declarations: kept, only };
}

/** The selector of the element a pseudo-element is of, from what of the
 *  rule's is before it. */
function elementOf(head: string): string {
  const trimmed = head.trimEnd();
  if (!trimmed) return '*';
  return head !== trimmed || /[>+~]$/.test(trimmed) ? `${trimmed} *` : trimmed;
}

function splitPseudoElement(rule: StyleRule): {
  which: PseudoElement | 'highlight' | 'scroll-button';
  rule: StyleRule;
  name?: string;
  /** A `::scroll-button()`'s, the directions it names. */
  buttons?: readonly ScrollButton[];
  /** The physical direction it names, where that is what it names. */
  physical?: string;
  /** And the states after it, as written (`partStates`). */
  states?: string;
} | null {
  // `::cue(selector)` (WebVTT 8.2.1): its argument is what a cue's node
  // objects are matched against, whatever element it is of
  const cue = /::cue\(\s*([^]*?)\s*\)$/i.exec(rule.selector);
  if (cue && cue[1]) {
    // `:past` and `:future` (WebVTT 8.2.2) are which side of the clock an
    // object's timestamp is, which the builder writes on its stand-in as
    // an attribute no cue's text can set (`cueNodes`)
    const selector = cue[1]
      .replace(/:past(?![\w-])/gi, '[-rx-past]')
      .replace(/:future(?![\w-])/gi, '[-rx-future]');
    return { which: 'cue-node', rule: { ...rule, selector } };
  }
  // the pointer over a `::details-content` is over its details and not over
  // the summary that is shown in place of the first of it
  const over = /::details-content:hover$/i.exec(rule.selector);
  if (over) {
    const of = rule.selector.slice(0, over.index);
    return {
      which: 'details-content',
      rule: {
        ...rule,
        selector:
          (of && !/[\s>+~]$/.test(of) ? of : `${of}*`) +
          ':hover:not(:has(> summary:first-of-type:hover))',
      },
    };
  }
  // a column's scroll marker is filed as its container's, apart from the
  // container's own (CSS Overflow 5, 5.1)
  const column = /::column(?=::scroll-marker(?![\w-]))/i.exec(rule.selector);
  if (column) {
    const selector =
      rule.selector.slice(0, column.index) +
      rule.selector.slice(column.index + '::column'.length);
    const of = splitPseudoElement({ ...rule, selector });
    return of?.which === 'scroll-marker'
      ? { ...of, which: 'column-marker' }
      : null;
  }
  const found = SEARCH_TEXT_RULE.exec(rule.selector);
  if (found) {
    return {
      which: 'highlight',
      rule: {
        ...rule,
        selector: elementOf(rule.selector.slice(0, found.index)),
      },
      name: found[1] ? `${SEARCH_TEXT} current` : SEARCH_TEXT,
    };
  }
  const m = PSEUDO_ELEMENT.exec(rule.selector);
  if (!m) return null;
  const selector = elementOf(rule.selector.slice(0, m.index));
  // `:target-current` and its kin after a `::scroll-marker` are its state,
  // asked of its element (`scrollMarkerPseudoState`) as
  // `:-rx-scroll-marker(current)`, counted in the rule's specificity
  // `:focus-within` after a `::scroll-marker-group` is where one of its
  // markers has the focus, asked of its scroller (`scrollMarkerGroupFocused`)
  if (m[7] !== undefined) {
    const tests = partStates(
      m[7],
      (state) => `:-rx-scroll-marker-group(${state})`,
    );
    return {
      which: 'scroll-marker-group',
      rule: { ...rule, selector: selector + tests },
    };
  }
  if (m[6] !== undefined) {
    const tests = partStates(
      m[6],
      (state) => `:-rx-scroll-marker(${state.replace('target-', '')})`,
    );
    return {
      which: 'scroll-marker',
      rule: { ...rule, selector: selector + tests },
    };
  }
  if (m[4] !== undefined) {
    const named = m[4].toLowerCase();
    const buttons = SCROLL_BUTTON_NAMES[named];
    if (!buttons) return null;
    // `:enabled` and `:disabled` after it are its state, asked of its
    // element by direction (`scrollButtonRules`)
    return {
      which: 'scroll-button',
      rule: { ...rule, selector },
      buttons,
      physical: /-|\*/.test(named) ? undefined : named,
      states: m[5],
    };
  }
  // a custom highlight's, by its name, which is case-sensitive and may be
  // written with escapes: `::highlight(multi\ word)` is `multi word`'s
  if (m[3] !== undefined) {
    if (m[3] === '*') {
      return {
        which: 'highlight',
        rule: { ...rule, selector, specificity: rule.specificity - 1 },
        name: UNIVERSAL_HIGHLIGHT,
      };
    }
    const ident = startsIdent(m[3], 0) ? readIdent(m[3], 0) : null;
    if (!ident || ident.end !== m[3].length) return null;
    return {
      which: 'highlight',
      rule: { ...rule, selector },
      name: ident.value,
    };
  }
  const name = (m[1] ?? m[2]).toLowerCase();
  if (
    name === 'target-text' ||
    name === 'spelling-error' ||
    name === 'grammar-error'
  ) {
    return {
      which: 'highlight',
      rule: { ...rule, selector },
      name: ` ${name}`,
    };
  }
  // `::before::marker` is the marker of a `::before`, which the element is
  // matched for as it is for the `::before`
  if (name === 'marker') {
    const of = /::?(before|after)$/i.exec(selector);
    if (of) {
      const element = selector.slice(0, of.index);
      return {
        which: `${of[1].toLowerCase()}-marker` as PseudoElement,
        rule: { ...rule, selector: element.trim() ? element : '*' },
      };
    }
  }
  // `::details-content::before` is generated in the box of a pseudo-element
  // of the element, which the element is matched for
  const inside = /::(details-content|picker)(?:\(\s*select\s*\))?$/i.exec(
    selector,
  );
  if (inside) {
    const which = `${inside[1].toLowerCase()}-${name}`;
    if (!NESTED_PSEUDOS.has(which)) return null;
    const of = selector.slice(0, inside.index);
    return {
      which: which as NestedPseudo,
      rule: {
        ...rule,
        selector: of && !/[\s>+~]$/.test(of) ? of : `${of}*`,
      },
    };
  }
  if (name.startsWith('picker(')) {
    return { which: 'picker', rule: { ...rule, selector } };
  }
  return {
    which: (VENDOR_PSEUDO_ELEMENTS[name] ?? name) as PseudoElement,
    rule: { ...rule, selector },
  };
}

/**
 * Which of a view transition's pseudo-elements a rule styles (CSS View
 * Transitions 1, 3.2): the tree's root, a group, an image pair, an old or
 * a new image — the name its argument names, null for `*`, which is any
 * (and not `\*`, which names `*`, an ordinary name), the classes it
 * asks the element to have had, and whether it asks to be the only child
 * of its parent (`:only-child`, the one pseudo-class it may take).
 */
export interface TransitionPart {
  part:
    | 'view-transition'
    | 'group'
    | 'group-children'
    | 'image-pair'
    | 'old'
    | 'new';
  name: string | null;
  classes: readonly string[];
  /** What `:only-child` or `:not(:only-child)` asks, null for neither. */
  onlyChild: boolean | null;
}

const TRANSITION_PART =
  /::view-transition(?:-(group-children|group|image-pair|old|new)\(\s*([^()]*?)\s*\))?(:only-child|:not\(\s*:only-child\s*\))?$/i;

/** What each rule for a view transition's pseudo-element styles, by the
 *  rule for its originating element (`splitTransitionPart`). */
const TRANSITION_PARTS = new WeakMap<StyleRule, TransitionPart>();

/**
 * A rule for a view transition's pseudo-element, as the part it styles and
 * a rule for its originating element, which is what gets matched — `*`
 * where the selector names none. A name or a class in its argument makes
 * it as specific as a type selector, and `*` alone as no selector at all
 * (CSS View Transitions 1, 3.2; 2, 3.2). Null for a rule for none, or one
 * whose argument is no name or class list.
 */
function splitTransitionPart(
  rule: StyleRule,
): { rule: StyleRule; part: TransitionPart } | null {
  const m = TRANSITION_PART.exec(rule.selector);
  if (!m) return null;
  const head = rule.selector.slice(0, m.index).trimEnd();
  const selector = !head ? '*' : /[>+~]$/.test(head) ? `${head} *` : head;
  let name: string | null = null;
  const classes: string[] = [];
  let typed = true;
  if (m[1]) {
    const arg = m[2];
    let i = 0;
    if (arg[0] === '*') i = 1;
    else if (arg[0] !== '.') {
      if (!startsIdent(arg, 0)) return null;
      const ident = readIdent(arg, 0);
      name = ident.value;
      i = ident.end;
    }
    while (i < arg.length) {
      if (arg[i] !== '.' || !startsIdent(arg, i + 1)) return null;
      const ident = readIdent(arg, i + 1);
      classes.push(ident.value);
      i = ident.end;
    }
    typed = name !== null || classes.length > 0;
  }
  const part: TransitionPart = {
    part: (m[1]?.toLowerCase() ?? 'view-transition') as TransitionPart['part'],
    name,
    classes,
    onlyChild: m[3] ? !/^:not/i.test(m[3]) : null,
  };
  const specificity =
    specificityOf(head) + (typed ? 1 : 0) + (m[3] ? 1_000 : 0);
  return { rule: { ...rule, selector, specificity }, part };
}

/**
 * The compounds of a selector that test `:hover`, each without it (and
 * without an `:active` beside it), and whether one is followed by a sibling
 * combinator, which reaches the element's later siblings.
 *
 * A `:hover` inside `:is()`, `:where()` or `:not()` is found where it is:
 * each takes a selector list and matches the element it is written on, so
 * a list entry of one compound tests that element — `a:not(:hover)` is a
 * compound of `a`'s that tests the pointer — and an entry with combinators
 * in it names an ancestor or an earlier sibling, as it would outside.
 * Tailwind 4 writes every `group-hover:` that way, `:is(:where(.group):hover
 * *)`, and a page of them built its document again on every move. Whatever
 * the nesting, the element whose hover changed is one a compound found here
 * matches, and what changes with it is itself, what is in it, and what
 * follows it where a sibling combinator is in play: a selector reads an
 * element, its ancestors and the siblings before each of them, and nothing
 * else. `nested` is left for a function this cannot read a selector list
 * in — `:nth-child(… of :hover)`, `:host()` — which reaches elements no
 * compound names.
 *
 * A `:hover` in a compound's `:has()` is the other way about, since what
 * it tests is below: the compound, without its `:has()`, is an ancestor of
 * the element the pointer is over — or an earlier sibling of it or of an
 * ancestor, where the argument starts at a sibling (Selectors 4, 4.5). So
 * it is given as an anchor (`has`).
 *
 * `:active` is the pointer's too: a press sets it on the element pressed
 * and all around it (`HtmlViewNode.setActive`), a chain as the hover's is,
 * and its compounds are found and reach as `:hover`'s do. A move of the
 * pointer that presses nothing leaves its answers as they were, which
 * `pointerChanged` finds, so a selector that tests only it costs a hover a
 * look and no restyle — Wikipedia's buttons' `:focus:not(:active)` among
 * them.
 *
 * The focus is the other state a change of reaches only some elements, and
 * `kind` says which is asked for: `FOCUS_STATE` finds the compounds that
 * test `:focus`, `:focus-visible` or `:focus-within` the same way. Either
 * kind leaves the other's pseudo-classes out of a compound as well as its
 * own, so what is left matches wherever the compound could, in any state —
 * `a:focus:hover` is a compound of `a`'s, for both.
 */
export function pointerCompounds(
  selector: string,
  kind: StateKind = HOVER_STATE,
): PointerCompounds {
  const out: PointerCompounds = {
    compounds: [],
    subjects: [],
    siblings: false,
    nested: false,
    has: [],
    followed: [],
    later: [],
    below: [],
    host: false,
  };
  scanComplex(selector, out, kind, true);
  return out;
}

/** A state a change of reaches only the elements some compound names: which
 *  selectors mention it at all, which tests it anywhere, and which of the
 *  pseudo-classes `STATE_PSEUDO_AT` takes out of a compound are its own. */
export interface StateKind {
  mentions: RegExp;
  any: RegExp;
  own: RegExp;
}

/** The pointer's: `:hover`, and `:active`, which a press sets. */
export const HOVER_STATE: StateKind = {
  mentions: /:(?:hover|active)/i,
  any: /:(?:hover|active)(?![\w-])/i,
  own: /^:(?:hover|active)$/i,
};

/** The focus's: `:focus`, `:focus-visible` and `:focus-within`. */
export const FOCUS_STATE: StateKind = {
  mentions: /:focus/i,
  any: /:focus(?:-visible|-within)?(?![\w-])/i,
  own: /^:focus/i,
};

export interface PointerCompounds {
  compounds: string[];
  /** The compounds in `compounds` that are their selector's subject, at
   *  its top: `.card:hover`'s, and `.card:hover::before`'s. A change of
   *  the state changes the style of the element one matches and no other,
   *  and of what is in it only through what that inherits. */
  subjects: string[];
  siblings: boolean;
  nested: boolean;
  has: { anchor: string; siblings: boolean }[];
  /** The compounds and anchors a sibling combinator follows: the ones
   *  whose elements' later siblings change with them. */
  followed: string[];
  /**
   * Of `followed`'s compounds, each with what among the later siblings of
   * the element it matches, and in them, its rule can restyle: the subject
   * as `below` names one, or null for all of it — a compound nested in a
   * function, and a subject that names every element. `:hover ~ .label`
   * restyles the labels after what is hovered, and not every row after it
   * with all it holds. `alone` where it is the selector's own compound,
   * and its rule restyles nothing in its element.
   */
  later: { compound: string; subject: string | null; alone: boolean }[];
  /**
   * The compounds that test the state and lead below to the selector's
   * subject, and are not it: `.anchor-link`'s `:hover > .anchor-link`,
   * which changes the children of the element that matches `*` named so
   * and nothing else. Each with its subject, without what tests a state or
   * names a pseudo-element, and whether the subject is its child. The
   * compound is not in `compounds`, which reach all that is in their
   * element.
   */
  below: { compound: string; subject: string; child: boolean }[];
  /** Whether a `:host()` tests the state: what the host's flip changes is
   *  in its tree, matched by rules no restyle in place asks
   *  (`StateRules.edge`). */
  host: boolean;
}

/** The functions that take a selector list and match the element they are
 *  written on (Selectors 4, 4.2 to 4.4), under the names css-select and
 *  older sheets know them by. */
const MATCHES_ANY = /^(?:is|where|not|matches|any|-webkit-any|-moz-any)$/i;

/** The compounds of a complex selector, each with the combinator after it. */
/**
 * The classes, or the ids, a selector's subject asks for: the names in its
 * last compound, escapes resolved, and none inside a functional
 * pseudo-class, which may ask for them only in part (`:not(.x)`, `:is(.a,
 * .b)`).
 */
function subjectNames(selector: string, attribute: 'class' | 'id'): string[] {
  const parts = compoundsOf(selector);
  const compound = parts[parts.length - 1]?.text ?? '';
  const mark = attribute === 'class' ? '.' : '#';
  const out: string[] = [];
  let i = 0;
  while (i < compound.length) {
    const c = compound[i];
    if (c === '.' || c === '#') {
      const name = readIdent(compound, i + 1);
      if (c === mark && name.value) out.push(name.value);
      i = Math.max(name.end, i + 1);
    } else if (c === '[') {
      i = balancedEnd(compound, i, '[', ']');
    } else if (c === '(') {
      i = balancedEnd(compound, i, '(', ')');
    } else if (c === '\\') {
      i = escapeEnd(compound, i);
    } else i += 1;
  }
  return out;
}

function compoundsOf(selector: string): { text: string; next: string }[] {
  const parts: { text: string; next: string }[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  const split = (end: number, next: string): void => {
    const text = selector.slice(start, end).trim();
    if (text) parts.push({ text, next });
    else if (parts.length && next !== ' ') parts[parts.length - 1].next = next;
  };
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (quote) {
      if (c === quote && selector[i - 1] !== '\\') quote = '';
      continue;
    }
    if (c === '\\') i = escapeEnd(selector, i) - 1;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[\s>+~]/.test(c)) {
      split(i, c === '+' || c === '~' || c === '>' ? c : ' ');
      start = i + 1;
    }
  }
  split(selector.length, '');
  return parts;
}

/** A selector list's entries: split at its top-level commas. */
function selectorsOf(list: string): string[] {
  const entries: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i];
    if (quote) {
      if (c === quote && list[i - 1] !== '\\') quote = '';
    } else if (c === '\\') i = escapeEnd(list, i) - 1;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      entries.push(list.slice(start, i));
      start = i + 1;
    }
  }
  entries.push(list.slice(start));
  return entries;
}

/** Where the parenthesis opened at `open` closes, or the text's end. */
function closeOf(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== '\\') quote = '';
    } else if (c === '\\') i = escapeEnd(text, i) - 1;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** What one simple selector of a compound asks of its tree's host:
 *  `:host`, `:host()` or `:host-context()`, with the function's argument,
 *  null for `:host`, and whether the host's ancestors are asked too; an
 *  `:is()`, a `:where()` or a `:not()` with one of those in its list, each
 *  entry what its compound asks, null for one that can match no host; or a
 *  `:has()`, its relative selectors asked of what the host's shadow tree
 *  holds. */
type HostTerm =
  | { arg: string | null; context: boolean }
  | { any: (HostTerm[] | null)[]; negated: boolean }
  | { has: string };

/** What a compound asks of its tree's host, every term of it, null where
 *  it can match none; and whether a `:host` stands in the compound itself,
 *  which then nothing but the host matches, or only in a function's list,
 *  `:is(:host, aside)`, which an element in the tree may match as well. */
interface HostCompound {
  terms: HostTerm[] | null;
  own: boolean;
}

/** A selector with each `:host-context(X)` read as `:is(X *, X)`, what
 *  it asks: X of the host or of an element around it. Read as `:is(X)`,
 *  an anchor of a `:host-context(X):has()` asked the host for X, which an
 *  element around it has (`MutationRules.noteEdge`). */
function hostContextAround(selector: string): string {
  const at = /:host-context\(/i.exec(selector);
  if (!at) return selector;
  const open = at.index + at[0].length - 1;
  const close = closeOf(selector, open);
  const arg = selector.slice(open + 1, close).trim();
  return (
    selector.slice(0, at.index) +
    `:is(${arg} *, ${arg})` +
    hostContextAround(selector.slice(close + 1))
  );
}

/** `:host` or `:host-context` at the start of a string, and no longer
 *  name. */
const HOST_AT = /^:host(-context)?(?![\w-])/i;
/** The functions that match the host where an entry of their list does
 *  (Selectors 4, 3.6, a featureless element). */
const HOST_LIST_AT = /^:(is|where|matches|not)\(/i;
/** `:has(`, which matches the host by what is below it (Selectors 4,
 *  3.6: it is "allowed to match featureless elements"), in its own tree
 *  the shadow tree it hosts. */
const HOST_HAS_AT = /^:has\(/i;

/**
 * What a compound says of its tree's host (CSS Scoping 1, 3.2.1): undefined
 * where it names no `:host`, of its own or in the list of an `:is()`, a
 * `:where()` or a `:not()`. The host is featureless in its own tree, so
 * only those match it there, each `:not()` where no entry of its list
 * does and every entry could: `:host:host`, `:is(:host, aside)` and
 * `:not(:not(:host))` match it, and `:host.dark`, `div:host`,
 * `:host:not(body)` and `:not(.dark:host)` match nothing.
 */
function hostCompound(text: string): HostCompound | undefined {
  if (!/:host/i.test(text)) return undefined;
  const terms: HostTerm[] = [];
  let own = false;
  let listed = false;
  // anything else in the compound, which no host matches
  let other = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ':' && text[i + 1] !== ':') {
      const m = HOST_AT.exec(text.slice(i));
      if (m) {
        own = true;
        let end = i + m[0].length;
        let arg: string | null = null;
        if (text[end] === '(') {
          const close = closeOf(text, end);
          arg = close < text.length ? text.slice(end + 1, close).trim() : '';
          if (!arg || compoundsOf(arg).length !== 1) other = true;
          end = Math.min(text.length, close + 1);
        }
        const context = m[1] !== undefined;
        if (context && arg === null) other = true;
        terms.push({ arg, context });
        i = end;
        continue;
      }
      const has = HOST_HAS_AT.exec(text.slice(i));
      if (has) {
        const open = i + has[0].length - 1;
        const close = closeOf(text, open);
        const arg = text.slice(open + 1, close).trim();
        if (arg) terms.push({ has: arg });
        else other = true;
        i = close + 1;
        continue;
      }
      const fn = HOST_LIST_AT.exec(text.slice(i));
      if (fn) {
        const open = i + fn[0].length - 1;
        const close = closeOf(text, open);
        let found = false;
        const any = selectorsOf(text.slice(open + 1, close)).map((entry) => {
          const one = entry.trim();
          if (!one || compoundsOf(one).length !== 1) return null;
          const read = hostCompound(one);
          if (read) found = true;
          return read?.terms ?? null;
        });
        if (found) {
          listed = true;
          terms.push({ any, negated: fn[1].toLowerCase() === 'not' });
        } else other = true;
        i = close + 1;
        continue;
      }
    }
    other = true;
    if (c === '\\') i = escapeEnd(text, i);
    else if (c === '[') i = bracketEnd(text, i) + 1;
    else if (c === '(') i = closeOf(text, i) + 1;
    else i += 1;
  }
  if (!own && !listed) return undefined;
  return { terms: other ? null : terms, own };
}

/** A selector written in a shadow tree, as it reads of the host
 *  (`readHost`). `ordinary` where every `:host` in it is in a function's
 *  list, so that it is a selector for the tree's elements as well, with
 *  each `:host` matching none of them: `:is(:host, aside) .x`. */
type HostReading =
  | { kind: 'none' }
  | { kind: 'never'; ordinary: boolean }
  | { kind: 'subject'; host: HostTerm[]; ordinary: boolean }
  | { kind: 'anchored'; host: HostTerm[]; rest: string; ordinary: boolean };

/**
 * A selector written in a shadow tree, read for its host (CSS Scoping 1,
 * 3.1.1). In its own tree the host stands where the shadow root does, above
 * the tree's top, so a `:host` compound is the selector's subject — a rule
 * for the host, from inside — or its first compound, before a descendant
 * or a child combinator; then the rest is matched inside the tree, with the
 * child at its top (`:-rx-top`). Anywhere else it matches nothing: the host
 * has no ancestor and no sibling in its tree.
 */
function readHost(selector: string): HostReading {
  const compounds = compoundsOf(selector);
  let host: HostTerm[] | undefined;
  let named = false;
  let never = false;
  let ordinary = true;
  for (let i = 0; i < compounds.length; i += 1) {
    const found = hostCompound(compounds[i].text);
    if (found === undefined) continue;
    named = true;
    if (found.own) ordinary = false;
    if (found.terms === null || i > 0) never = true;
    else host = found.terms;
  }
  if (!named) return { kind: 'none' };
  if (never || !host) return { kind: 'never', ordinary };
  if (compounds.length === 1) return { kind: 'subject', host, ordinary };
  const next = compounds[0].next;
  if (next !== ' ' && next !== '>') return { kind: 'never', ordinary };
  let rest = '';
  for (let i = 1; i < compounds.length; i += 1) {
    const { text, next: after } = compounds[i];
    rest += i === 1 && next === '>' ? `${text}:-rx-top` : text;
    if (after) rest += after === ' ' ? ' ' : ` ${after} `;
  }
  return { kind: 'anchored', host, rest, ordinary };
}

/** Where `::name(` opens outside every function, bracket and string in a
 *  selector, and where its argument closes; null where it does not. */
function pseudoFunction(
  selector: string,
  name: RegExp,
): { at: number; close: number } | null {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (quote) {
      if (c === quote && selector[i - 1] !== '\\') quote = '';
    } else if (c === '\\') i = escapeEnd(selector, i) - 1;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === ':' && depth === 0) {
      const m = name.exec(selector.slice(i));
      if (m) return { at: i, close: closeOf(selector, i + m[0].length - 1) };
    }
  }
  return null;
}

/** The compound a pseudo-element hangs off, from what is written before
 *  it: `*` where nothing is, or where a combinator ends it. */
function originOf(head: string): string {
  const trimmed = head.trimEnd();
  return !trimmed
    ? '*'
    : head !== trimmed || /[>+~]$/.test(trimmed)
      ? `${trimmed} *`
      : trimmed;
}

/**
 * `::slotted(<compound>)` (CSS Scoping 1, 3.2.2): the slot it hangs off,
 * as a selector, and what the assigned element has to be. Undefined where
 * the selector has none; null where it is not one that can match.
 */
function readSlotted(
  selector: string,
): { slot: string; arg: string } | null | undefined {
  const found = pseudoFunction(selector, SLOTTED_AT);
  if (!found) return undefined;
  if (found.close !== selector.length - 1) return null;
  const arg = selector
    .slice(found.at + '::slotted('.length, found.close)
    .trim();
  if (!arg || compoundsOf(arg).length !== 1) return null;
  return { slot: originOf(selector.slice(0, found.at)), arg };
}
const SLOTTED_AT = /^::slotted\(/i;

/**
 * `::part(<ident>+)` (CSS Shadow Parts 1, 4.1): the host it hangs off, as
 * a selector, the names, and the pseudo-classes after it, of the part's
 * state — `:hover`, `:checked`. Undefined where the selector has none;
 * null where it is not one that can match.
 */
function readPart(
  selector: string,
): { host: string; names: string[]; after: string | null } | null | undefined {
  const found = pseudoFunction(selector, PART_AT);
  if (!found) return undefined;
  const names = selector
    .slice(found.at + '::part('.length, found.close)
    .trim()
    .split(/\s+/);
  if (!names[0] || names.some((n) => !PART_NAME.test(n))) return null;
  const after = selector.slice(found.close + 1);
  if (after && (after[0] !== ':' || after.includes('::'))) return null;
  if (after && compoundsOf(after).length !== 1) return null;
  return {
    host: originOf(selector.slice(0, found.at)),
    names,
    after: after || null,
  };
}
const PART_AT = /^::part\(/i;
const PART_NAME = /^(?:--|-?[_a-zA-Z\u0080-\uffff])[-\w\u0080-\uffff]*$/;

/** The parent of an element in the shadow-including tree: the host for the
 *  top of a shadow tree. */
function shadowIncludingParent(el: Element): Element | null {
  const parent = el.parent;
  if (parent instanceof ShadowRoot) return parent.host;
  return isElement(parent) ? parent : null;
}

/** A space-separated list's tokens: a `part` attribute's names. */
function tokensOf(value: string): string[] {
  return value.split(/[ \t\n\f\r]+/).filter((name) => name.length > 0);
}

/**
 * The names `names`, parts of the tree a host hosts, go by in the tree the
 * host is in, through its `exportparts` (CSS Shadow Parts 1, 3.2): each
 * entry an `inner` it exports as it is, or an `inner: outer` it exports
 * as `outer`. A name no entry names is not seen there.
 */
function exportedNames(
  names: readonly string[],
  exportparts: string,
): string[] {
  const out: string[] = [];
  for (const entry of exportparts.split(',')) {
    const [inner, outer, extra] = entry.split(':').map((part) => part.trim());
    if (!inner || extra !== undefined) continue;
    if (outer !== undefined && !outer) continue;
    if (names.includes(inner)) out.push(outer ?? inner);
  }
  return out;
}

/** `pointerCompounds` for one complex selector, into `out` — `top` where it
 *  is a rule's own, whose last compound is its subject, and not one nested
 *  in a function. */
function scanComplex(
  selector: string,
  out: PointerCompounds,
  kind: StateKind,
  top = false,
): void {
  const parts = compoundsOf(selector);
  for (let p = 0; p < parts.length; p += 1) {
    const { text, next } = parts[p];
    const compoundsFrom = out.compounds.length;
    const hasFrom = out.has.length;
    const found = scanCompound(text, out, kind);
    const sibling = next === '+' || next === '~';
    if (found.args.length) {
      out.has.push({
        anchor: found.bare.trim() || '*',
        siblings: found.args.some((arg) =>
          selectorsOf(arg).some((one) => /^\s*[+~]/.test(one)),
        ),
      });
    }
    // a compound that leads below, by a descendant or a child combinator,
    // reaches what in its element the subject names: every element in it
    // can be one only where the subject is a compound this cannot read
    const subject =
      found.pointer && top && p < parts.length - 1 && !sibling
        ? subjectOf(parts[parts.length - 1].text)
        : null;
    if (subject) {
      out.below.push({
        compound: found.bare.trim() || '*',
        subject,
        child: next === '>' && p === parts.length - 2,
      });
    } else if (found.pointer) {
      out.compounds.push(found.bare.trim() || '*');
      if (top && p === parts.length - 1) {
        out.subjects.push(found.bare.trim() || '*');
      }
    }
    // what follows the element this compound matches follows one whose
    // hover, or whose answer to a `:has()`, changed
    // — the one this compound matches, or one a selector nested in it
    // named, which is more than it reaches and never less
    if (sibling && (found.pointer || found.below || found.args.length)) {
      out.siblings = true;
      // this compound's own, the last pushed, reaches what the subject of
      // its selector names; one a selector nested in it named, whose
      // element may be another, reaches all of it
      const own = found.pointer ? out.compounds.length - 1 : -1;
      const named = top ? subjectOf(parts[parts.length - 1].text) : '*';
      for (let i = compoundsFrom; i < out.compounds.length; i += 1) {
        out.followed.push(out.compounds[i]);
        out.later.push({
          compound: out.compounds[i],
          subject: i === own && named !== '*' ? named : null,
          alone: i === own,
        });
      }
      for (let i = hasFrom; i < out.has.length; i += 1) {
        out.followed.push(out.has[i].anchor);
      }
    }
  }
}

/** The legacy pseudo-elements, written with one colon (CSS 2.1, 5.12). */
const LEGACY_PSEUDO_ELEMENT =
  /^:(?:before|after|first-line|first-letter)(?![\w-])/i;

/**
 * A subject compound as `PointerCompounds.below` matches elements by: what
 * it asks of an element, without a pseudo-element and what follows it, and
 * without the states this renderer keeps, so that it names every element
 * that can match it in any state — and without its functional
 * pseudo-classes, each of which only narrows what the rest matches, whatever
 * it asks of other elements. A `:hover` inside one is the subject's own,
 * which its compound answers for (`scanComplex`). Angular's docs write
 * `*:hover > kbd:not(:has(kbd))`, which read as a compound of `*`'s reached
 * all that every hovered element holds, the `<body>` among them, and every
 * move built the boxes.
 */
function subjectOf(compound: string): string {
  let bracket = 0;
  let quote = '';
  let own = '';
  /** Where the pseudo-class being read starts, which a `(` after its name
   *  makes a function to leave out. */
  let colon = -1;
  for (let i = 0; i < compound.length; i += 1) {
    const c = compound[i];
    if (quote) {
      if (c === quote && compound[i - 1] !== '\\') quote = '';
      own += c;
      continue;
    }
    if (c === '\\') {
      const end = escapeEnd(compound, i);
      own += compound.slice(i, end);
      i = end - 1;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[') bracket += 1;
    else if (c === ']') bracket = Math.max(0, bracket - 1);
    else if (c === '(' && bracket === 0 && colon >= 0) {
      own = own.slice(0, own.length - (i - colon));
      i = closeOf(compound, i);
      colon = -1;
      continue;
    } else if (c === ':' && bracket === 0) {
      if (
        compound[i + 1] === ':' ||
        LEGACY_PSEUDO_ELEMENT.test(compound.slice(i))
      ) {
        break;
      }
      colon = i;
    } else if (bracket === 0 && !/[\w-]/.test(c)) colon = -1;
    own += c;
  }
  return own.replace(new RegExp(STATE_PSEUDO.source, 'gi'), '').trim() || '*';
}

/**
 * What one compound says of the pointer: the compound without what tests
 * it (`bare`), whether it tests the element's own hover (`pointer`), the
 * arguments of each `:has()` of the element's that tests it below (`args`),
 * and whether a selector nested in it named another element's (`below`),
 * whose compounds went into `out`. Of the focus, likewise, for
 * `FOCUS_STATE`.
 */
function scanCompound(
  text: string,
  out: PointerCompounds,
  kind: StateKind,
): { bare: string; pointer: boolean; below: boolean; args: string[] } {
  let bare = '';
  let pointer = false;
  let below = false;
  const args: string[] = [];
  let bracket = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== '\\') quote = '';
      bare += c;
      continue;
    }
    if (c === '\\') {
      const end = escapeEnd(text, i);
      bare += text.slice(i, end);
      i = end - 1;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[') bracket += 1;
    else if (c === ']') bracket = Math.max(0, bracket - 1);
    else if (c === ':' && bracket === 0 && text[i + 1] !== ':') {
      const m = STATE_PSEUDO_AT.exec(text.slice(i));
      if (m) {
        if (kind.own.test(m[0])) pointer = true;
        i += m[0].length - 1;
        continue;
      }
      const fn = FUNCTION_AT.exec(text.slice(i));
      if (fn) {
        const open = i + fn[0].length - 1;
        const close = closeOf(text, open);
        const arg = text.slice(open + 1, close);
        const whole = text.slice(i, close + 1);
        i = close;
        if (!kind.any.test(arg)) {
          bare += whole;
          continue;
        }
        const name = fn[1].toLowerCase();
        if (name === 'host') {
          // the host's own state, whose flip changes its tree
          out.host = true;
          bare += whole;
        } else if (name === 'has') {
          // the compound is kept without it: its argument is what the
          // pointer changes, and whatever holds the `:hover` in there, the
          // element it tests is in the anchor's subtree or a later
          // sibling's — but for one a selector in a function there names,
          // which may be above the anchor or before it (`readsApart`)
          args.push(arg);
          if (testsApart(arg, kind)) out.nested = true;
        } else if (MATCHES_ANY.test(name)) {
          // Kept as what the entries that test this element's hover ask
          // of it besides — `:where(a:hover)` is a compound of `a`'s, and
          // so is `:not(a:hover)`, which only an `a` can change its answer
          // to. Tailwind's typography writes its links `.prose
          // :where(a:hover):not(:where(.not-prose, .not-prose *))`, and
          // without the `a` that was a compound every element matched.
          const own: string[] = [];
          let any = false;
          for (const entry of selectorsOf(arg)) {
            if (!kind.any.test(entry)) continue;
            const parts = compoundsOf(entry);
            if (parts.length !== 1) {
              scanComplex(entry, out, kind);
              below = true;
              continue;
            }
            // of this element itself
            const one = scanCompound(parts[0].text, out, kind);
            if (one.below) below = true;
            if (!one.pointer && !one.args.length) continue;
            if (one.pointer) pointer = true;
            args.push(...one.args);
            const rest = one.bare.trim();
            if (rest && rest !== '*') own.push(rest);
            else any = true;
          }
          if (own.length && !any) bare += `:is(${own.join(',')})`;
        } else {
          out.nested = true;
          bare += whole;
        }
        continue;
      }
    }
    bare += c;
  }
  return { bare, pointer, below, args };
}

/** A functional pseudo-class's name and its opening parenthesis, at the
 *  start of a string. */
const FUNCTION_AT = /^:([\w-]+)\(/;

/**
 * Whether `entry`, a selector in a function in a `:has()`'s argument, reads
 * what no walk from a change finds. It is the document's (`compileHoisted`),
 * so what a combinator in it climbs to may be above the `:has()`'s element.
 * What a sibling combinator reaches is beside what it was tested from, which
 * is inside the `:has()`'s element unless the argument starts at a sibling
 * (`siblings`), when it may be before the element: Tailwind's `peer` in a
 * `has-`, `:has(:is(.peer ~ *))`, stays inside it.
 */
function readsApart(entry: string, siblings: boolean): boolean {
  const parts = compoundsOf(entry);
  if (parts.length < 2) return false;
  return (
    siblings ||
    parts.slice(0, -1).some(({ next }) => next !== '+' && next !== '~')
  );
}

/** Whether a `:has()`'s argument has a function in it that holds a selector
 *  testing `kind`'s state that `readsApart`. */
function testsApart(arg: string, kind: StateKind): boolean {
  const siblings = selectorsOf(arg).some((one) => /^\s*[+~]/.test(one));
  for (let i = arg.indexOf(':'); i >= 0; i = arg.indexOf(':', i + 1)) {
    const fn = FUNCTION_AT.exec(arg.slice(i));
    if (!fn || !MATCHES_ANY.test(fn[1])) continue;
    const open = i + fn[0].length - 1;
    const entries = selectorsOf(arg.slice(open + 1, closeOf(arg, open)));
    if (
      entries.some(
        (entry) => kind.any.test(entry) && readsApart(entry, siblings),
      )
    ) {
      return true;
    }
  }
  return false;
}

/** `:hover` or `:active` anywhere in a selector. */
const HOVER = HOVER_STATE.any;

/** `:focus`, `:focus-visible` or `:focus-within` anywhere in a selector. */
const FOCUS = FOCUS_STATE.any;

/** A pseudo-class of a state this renderer keeps — `:hover`, `:active`,
 *  `:focus` and its two kin — at the start of a string, and nothing
 *  longer. */
const STATE_PSEUDO_AT =
  /^:(?:hover|active|focus(?:-visible|-within)?)(?![\w-])/i;

/** Any of them anywhere in a selector. */
const STATE_PSEUDO = /:(?:hover|active|focus(?:-visible|-within)?)(?![\w-])/i;

/** `:target` anywhere in a selector, and not `::target-text`. */
const TARGET_PSEUDO = /:target(?![\w-])/i;

/** `:target-current`, `:target-before` or `:target-after` anywhere in a
 *  selector: a scroll marker's state (CSS Overflow 5, 3.1.7). */
const MARKER_PSEUDO =
  /:(?:target-(?:current|before|after)(?![\w-])|-rx-scroll-marker\()/i;

/** `:hover` or `:active` of a scroll button, a scroll marker or a marker
 *  group, as its rule is filed (`partStates`). */
const PART_POINTED = /:-rx-scroll-[a-z-]+\([^)]*(?:hover|active)\)/;

/** A selector whose matcher keeps answers (`cacheResults`): css-select
 *  keeps what a `:has()`, a `:contains()` or an `:icontains()` answered for
 *  an element, and what a descendant combinator after one found above it.
 *  Every other matcher is told to keep nothing (`compileSelector`). */
const KEEPS_ANSWERS = /:(?:has|i?contains)\(/i;

/** css-select's `aliases`, which it does not export: pseudo-classes it
 *  compiles as an `:is()` of a selector it holds. */
const SELECTOR_ALIASES =
  /^(?:any-link|link|disabled|enabled|checked|required|optional|read-only|read-write|selected|checkbox|file|password|radio|reset|image|submit|parent|header|button|input|text)$/i;

/** Whether a functional pseudo-class compiles a selector of its own: one
 *  that takes a list, and `:nth-child()` with an `of`. */
function compilesSelector(name: string, arg: string): boolean {
  return (
    MATCHES_ANY.test(name) ||
    (/^nth-(?:last-)?child$/.test(name) && /\sof\s/i.test(arg))
  );
}

/** A combinator at a selector's start, past white space and comments: a
 *  sheet's comments are gone by here, and a page's own selector keeps them. */
const STARTS_AT_COMBINATOR = /^(?:\s|\/\*[^]*?\*\/)*[>+~]/;

/**
 * A `:has()`'s argument with `* > ` before each entry that starts at no
 * combinator and has one in it.
 *
 * css-select reads `:has(X Y)` as `:scope X Y`, and the descendant combinator
 * it puts after `:scope` there may take the element itself
 * (`_flexibleDescendant`, fb55/css-select#1928), so `.a:has(.a .b)` held of an
 * `.a` with a `.b` in it, where `X` has to be inside the element (Selectors 4,
 * 4.5). Under `* > X Y` that combinator has the `*` to take for the element:
 * `X`'s parent is the element or is inside it, which is `X` inside it. An
 * entry of one compound is that already, being what the element is searched
 * for.
 *
 * This form because of what each of the others costs. css-select keeps a
 * `:has()`'s answers to answer what is under an element with, unless an entry
 * starts at a combinator or names `:scope`, so `> X Y, > * X Y` and `:scope
 * X:not(:scope) Y` took some fifteen times as long over a deep tree. And
 * `* X Y` says the same, but walks up from each of `X`'s ancestors in turn,
 * which took thirteen times as long forty levels of `X` down.
 *
 * A `:scope` in the argument is compiled apart by then (`hoistFromHas`), so no
 * entry here names it: an entry that did would be anchored at nothing.
 */
function insideHas(arg: string): string {
  return selectorsOf(arg)
    .map((entry) =>
      compoundsOf(entry).length < 2 || STARTS_AT_COMBINATOR.test(entry)
        ? entry
        : `* > ${entry}`,
    )
    .join(',');
}

/**
 * `text` with what `compileHoisted` compiles apart taken out of each
 * `:has()` in it, into `hoisted`, and `:-rx-hoisted(n)` left in its place,
 * and each such argument held inside its element (`insideHas`). `inHas` says
 * `text` is such a `:has()`'s argument.
 */
function hoistFromHas(
  text: string,
  hoisted: Hoisted[],
  inHas: boolean,
): string {
  const hoist = (whole: string): string => {
    hoisted.push(whole);
    return `:-rx-hoisted(${hoisted.length - 1})`;
  };
  let out = '';
  let i = 0;
  while (i < text.length) {
    let end = i + 1;
    let piece = '';
    if (text[i] === '\\') end = escapeEnd(text, i);
    else if (text[i] === '[') end = bracketEnd(text, i) + 1;
    else if (text[i] === ':') {
      const fn = FUNCTION_AT.exec(text.slice(i));
      if (fn) {
        const open = i + fn[0].length - 1;
        const close = closeOf(text, open);
        const name = fn[1].toLowerCase();
        const arg = text.slice(open + 1, close);
        const own = compilesSelector(name, arg);
        end = close + 1;
        if (name === 'has' || own) {
          const held = hoistFromHas(arg, hoisted, name === 'has');
          const whole =
            text.slice(i, open + 1) +
            (name === 'has' ? insideHas(held) : held) +
            text.slice(close, end);
          piece = own && inHas ? hoist(whole) : whole;
        }
      } else if (inHas) {
        const name = /^:([\w-]+)/.exec(text.slice(i))?.[1];
        if (name && (SELECTOR_ALIASES.test(name) || /^scope$/i.test(name))) {
          end = i + 1 + name.length;
          piece = hoist(text.slice(i, end));
        }
      }
    }
    out += piece || text.slice(i, end);
    i = end;
  }
  return out;
}

/** The bar of an attribute selector's namespace, in what is inside its
 *  brackets: `-1` for one with none, where a `|` is only a `|=`. */
function attributeBar(inside: string): number {
  const bar = inside.indexOf('|');
  if (bar < 1 || inside[bar + 1] === '=') return -1;
  return /^(?:\*|-rx-\d+)$/.test(inside.slice(0, bar)) ? bar : -1;
}

/**
 * The test of an attribute selector in a namespace, or of any, as the inside
 * of its brackets, `[-rx-n|a=b]` or `[*|a=b]` (`qualifiedSelector`). css-select
 * refuses both, and the tree keeps an attribute under the name it was
 * written with, so each of an element's attributes is read for what it
 * means (`attributeName`), and css-select is handed one at a time: a test
 * holds where any of the attributes it names answers, and its operators and
 * its case are the matcher's.
 */
function namespacedAttribute(inside: string): (el: Element) => boolean {
  const bar = attributeBar(inside);
  const spec = inside.slice(0, bar);
  const namespace = spec === '*' ? null : namespaceAt(Number(spec.slice(4)));
  const written = inside.slice(bar + 1);
  const { value: name } = readIdent(written, 0);
  const lower = asciiLower(name);
  let held: string | undefined;
  const test = compile(`[${written}]`, {
    xmlMode: true,
    adapter: {
      ...DomUtils,
      isTag,
      getAttributeValue: () => held,
      hasAttrib: () => held !== undefined,
    },
  } as unknown as Parameters<typeof compile>[1]) as unknown as (
    el: Element,
  ) => boolean;
  return (el) => {
    // what HTML's parser made keeps its names in lower case
    const folded = el.namespace === undefined;
    for (const key in el.attribs) {
      const found = attributeName(el, key);
      if (folded ? asciiLower(found.local) !== lower : found.local !== name) {
        continue;
      }
      if (namespace !== null && found.namespace !== namespace) continue;
      held = el.attribs[key];
      if (test(el)) return true;
    }
    // and those `attribs` cannot hold, which only a selector in a namespace,
    // or of any, can reach (`EXTRA_ATTRIBUTES`)
    // under its name as it was set, which on an HTML element the selector's
    // in lower case has to be
    for (const x of EXTRA_ATTRIBUTES.get(el) ?? []) {
      const local = x.name.slice(x.name.indexOf(':') + 1);
      if (local !== (folded ? lower : name)) continue;
      if (namespace !== null && x.ns !== namespace) continue;
      held = x.value;
      if (test(el)) return true;
    }
    return false;
  };
}

/** An attribute selector whose value is compared with no regard to case, by
 *  its `i`, and has a letter past ASCII in it, which that says nothing of. */
const CASELESS_ATTRIBUTE =
  /\[[^\]]*[^\x00-\x7f][^\]]*[ \t\n\r\f"'][iI][ \t\n\r\f]*\]/;
const CASELESS_FLAG = /(?<=[ \t\n\r\f"'])[iI][ \t\n\r\f]*$/;

/**
 * The test of such a one, as the inside of its brackets: only ASCII's letters
 * go with no regard to case (Selectors 4, 6.3), where css-select folds them
 * all, and `[foo="ä" i]` found an `Ä`.
 */
function caselessAttribute(
  inside: string,
  xml: boolean,
): (el: Element) => boolean {
  const start = inside.search(/[^ \t\n\r\f]/);
  const { value: name } = readIdent(inside, start);
  const lower = asciiLower(name);
  let held: string | undefined;
  const test = compile(`[${asciiLower(inside.replace(CASELESS_FLAG, ''))}]`, {
    xmlMode: true,
    adapter: {
      ...DomUtils,
      isTag,
      getAttributeValue: () => held,
      hasAttrib: () => held !== undefined,
    },
  } as unknown as Parameters<typeof compile>[1]) as unknown as (
    el: Element,
  ) => boolean;
  return (el) => {
    const html = !xml && namespaceOf(el) === HTML_NAMESPACE;
    const value = el.attribs[html ? lower : name];
    if (value === undefined) return false;
    held = asciiLower(value);
    return test(el);
  };
}

/** An attribute selector whose name has a capital in it, up to it. */
const MIXED_ATTRIBUTE = /\[[ \t\n\r\f]*[^\]=~|^$*"' \t\n\r\f]*[A-Z]/;

/**
 * The test of an attribute selector with a capital in its name, as the inside
 * of its brackets, in an HTML document (Selectors 4, 6.6): the name is in
 * lower case to an HTML element, and as it is written to any other, whose
 * attributes keep their case: a script's `setAttribute('viewBox')`, and what
 * HTML's parser adjusts on a drawing (`adjustAttributes`). css-select has
 * one name for both, in lower case.
 */
function mixedCaseAttribute(inside: string): (el: Element) => boolean {
  const start = inside.search(/[^ \t\n\r\f]/);
  const { value: name, end } = readIdent(inside, start);
  const lower = asciiLower(name);
  let held: string | undefined;
  const adapter = {
    ...DomUtils,
    isTag,
    getAttributeValue: () => held,
    hasAttrib: () => held !== undefined,
  };
  // an HTML element's value goes with no regard to case where HTML lists its
  // attribute, which css-select knows by the name
  const make = (text: string, xmlMode: boolean) =>
    compile(text, { xmlMode, adapter } as unknown as Parameters<
      typeof compile
    >[1]) as unknown as (el: Element) => boolean;
  const ofHtml = make(
    `[${asciiLower(inside.slice(0, end))}${inside.slice(end)}]`,
    false,
  );
  const ofOthers = make(`[${inside}]`, true);
  return (el) => {
    const { attribs } = el;
    if (!(lower in attribs) && !(name in attribs)) return false;
    const html = namespaceOf(el) === HTML_NAMESPACE;
    held = attribs[html ? lower : name];
    return held !== undefined && (html ? ofHtml : ofOthers)(el);
  };
}

/** An attribute selector, up to its value, whose value HTML has compared
 *  with no regard to case on an HTML element of an HTML document (HTML,
 *  "case-sensitivity of selectors"), as css-select lists them. */
const FOLDED_ATTRIBUTE =
  /\[[ \t\n\r\f]*(?:accept|accept-charset|align|alink|axis|bgcolor|charset|checked|clear|codetype|color|compact|declare|defer|dir|direction|disabled|enctype|face|frame|hreflang|http-equiv|lang|language|link|media|method|multiple|nohref|noresize|noshade|nowrap|readonly|rel|rev|rules|scope|scrolling|selected|shape|target|text|type|valign|valuetype|vlink)[ \t\n\r\f]*[~|^$*]?=/;

/**
 * What else an attribute selector HTML folds the value of asks of an
 * element: nothing of an HTML one, and of any other, a drawing's or one a
 * script made in another namespace, that the value is as written.
 * css-select folds it whatever the element is. Asked only of what css-select
 * matched, so a page's `[type=checkbox]` costs what it did. Null where the
 * case is the same either way: a flag says it, or there is no letter.
 */
function foldedAttribute(inside: string): ((el: Element) => boolean) | null {
  const value = inside.slice(inside.indexOf('=') + 1);
  if (!/[a-z]/i.test(value) || /["' \t\n\r\f][is][ \t\n\r\f]*$/i.test(value)) {
    return null;
  }
  const strict = compile(`[${inside}]`, {
    xmlMode: true,
    adapter: { ...DomUtils, isTag },
  } as unknown as Parameters<typeof compile>[1]) as unknown as (
    el: Element,
  ) => boolean;
  return (el) => namespaceOf(el) === HTML_NAMESPACE || strict(el);
}

/** `text` with each attribute selector in a namespace, or of any, and in an
 *  HTML document (`mixed`) each with a capital in its name, taken out of it
 *  into `hoisted`, and `:-rx-hoisted(n)` left in its place; and in an HTML
 *  document (`folded`) each whose value HTML folds with one after it
 *  (`foldedAttribute`). Asked only of a selector that may have one. */
function hoistAttributes(
  text: string,
  hoisted: Hoisted[],
  mixed: boolean,
  folded: boolean,
  xml: boolean,
): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    let end = i + 1;
    if (c === '\\') end = escapeEnd(text, i);
    else if (c === '"' || c === "'") {
      while (end < text.length && text[end] !== c) {
        end = text[end] === '\\' ? escapeEnd(text, end) : end + 1;
      }
      end += 1;
    } else if (c === '[') {
      const close = bracketEnd(text, i);
      const inside = text.slice(i + 1, close);
      end = close + 1;
      const bar = attributeBar(inside);
      if (bar > 0 && startsIdent(inside, bar + 1)) {
        hoisted.push(namespacedAttribute(inside));
        out += `:-rx-hoisted(${hoisted.length - 1})`;
        i = end;
        continue;
      }
      if (bar < 0 && CASELESS_ATTRIBUTE.test(text.slice(i, end))) {
        hoisted.push(caselessAttribute(inside, xml));
        out += `:-rx-hoisted(${hoisted.length - 1})`;
        i = end;
        continue;
      }
      if (mixed && bar < 0 && MIXED_ATTRIBUTE.test(`[${inside}`)) {
        hoisted.push(mixedCaseAttribute(inside));
        out += `:-rx-hoisted(${hoisted.length - 1})`;
        i = end;
        continue;
      }
      if (folded && bar < 0 && FOLDED_ATTRIBUTE.test(`[${inside}`)) {
        const as = foldedAttribute(inside);
        if (as) {
          hoisted.push(as);
          out += `${text.slice(i, end)}:-rx-hoisted(${hoisted.length - 1})`;
          i = end;
          continue;
        }
      }
    }
    out += text.slice(i, end);
    i = end;
  }
  return out;
}

/** What `compileHoisted` compiles apart: a selector, or a matcher already. */
type Hoisted = string | ((el: Element) => boolean);

/**
 * A selector compiled by `make`, with what a `:has()` holds compiled apart.
 *
 * css-select hands the `:has()`'s element, as a context, to whatever in its
 * argument compiles a selector of its own, and reads that selector as
 * relative to the element, where one has a combinator in it
 * (fb55/css-select#1930): so
 * `.p:has(+ .a:not(.b))` asked for a `.b` inside the `.p`, which its sibling
 * never is, and held of every `.a`, and `.p:has(+ :is(.a))` of none. An
 * `:is()`, a `:where()` and a `:not()` take a selector of the document's
 * (Selectors 4, 4.2 to 4.4), which reads above the `:has()`'s element as
 * freely as anywhere: `:has(> .a:is(.x .a))` with the `.x` around it. Apple's
 * product pages style a section by `:has(+ .section.theme-dark:not(.alt))`.
 * Each of them is compiled by itself, with no context to read, and
 * `:nth-child(… of S)` and css-select's `aliases` with it, which are `:is()`s
 * under other names: `:has(+ input:checked)` matched nothing. So is a `:scope`,
 * which is the query's and not the `:has()`'s element (fb55/css-select#1931):
 * `el.closest(':has(:scope .a)')` found `el` for an `.a` in it, where it finds
 * what `el` is in. What is left of an argument goes through `insideHas`.
 *
 * An attribute selector in a namespace goes the same way, since css-select
 * refuses it (`namespacedAttribute`), and so does one with a capital in its
 * name where the document is HTML's (`mixedCaseAttribute`).
 *
 * Only what is compiled changes: what reads a rule for what it reaches reads
 * it as written, and never sees `-rx-hoisted` or the `* > `.
 */
const NO_WORD = /\[[^\]"'=]*~=\s*(?:""|'')\s*[is]?\s*\]/gi;

/** A selector's hex escapes as css-what reads them: in lower case, one of no
 *  character — NUL, a surrogate, past U+10FFFF — as U+FFFD, and what ends it
 *  one space (CSS Syntax 3, 4.3.7). A NUL as written is U+FFFD too (3.3). */
function plainEscapes(selector: string): string {
  if (selector.includes('\0')) selector = selector.replace(/\0/g, '\ufffd');
  if (!/[\\\x80-\xaf]/.test(selector)) return selector;
  return selector.replace(
    /\\(?:([\da-f]{1,6})(?:\r\n|[ \t\r\n\f])?|[^])|[\x80-\xaf]/gi,
    (whole, hex?: string) => {
      // a letter past ASCII css-what reads none of
      if (whole.length === 1) return `\\${whole.charCodeAt(0).toString(16)} `;
      if (!hex) return whole;
      const code = parseInt(hex, 16);
      const none =
        code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
      return `\\${none ? 'fffd' : code.toString(16)} `;
    },
  );
}

export function compileHoisted<Pseudos extends object>(
  selector: string,
  pseudos: Pseudos,
  make: (selector: string, pseudos: Pseudos) => (el: Element) => boolean,
  /** Whether names are matched as an XML document's are. */
  xml = false,
): (el: Element) => boolean {
  const hoisted: Hoisted[] = [];
  selector = plainEscapes(headingBare(selector));
  // a word of no letters is in no list of words (Selectors 4, 6.1), where
  // css-select finds it at the start of any
  if (selector.includes('~=')) {
    selector = selector.replace(NO_WORD, ':not(*)');
  }
  const mixed =
    !xml && selector.includes('[') && MIXED_ATTRIBUTE.test(selector);
  const folded =
    !xml && selector.includes('[') && FOLDED_ATTRIBUTE.test(selector);
  let text =
    mixed ||
    folded ||
    selector.includes('|') ||
    CASELESS_ATTRIBUTE.test(selector)
      ? hoistAttributes(selector, hoisted, mixed, folded, xml)
      : selector;
  if (/:has\(/i.test(text)) text = hoistFromHas(text, hoisted, false);
  if (!hoisted.length) return make(text, pseudos);
  const matchers: ((el: Element) => boolean)[] = [];
  const own = {
    ...pseudos,
    // `?.`: a sheet can write the name too, with any number
    '-rx-hoisted': (el: Element, at: string | null) =>
      matchers[Number(at)]?.(el) === true,
  };
  for (const one of hoisted) {
    matchers.push(typeof one === 'string' ? make(one, own) : one);
  }
  return make(text, own);
}

/**
 * How a selector's names are matched: as an HTML document has them
 * (`false`); as an XML document does (`true`: with their case, and an
 * attribute's value too, Selectors 4, 3.10); or as a document in quirks
 * mode does (`'quirks'`: an id and a class with no regard to ASCII case,
 * HTML's "case-sensitivity of selectors").
 */
type NameCase = boolean | 'quirks';

/**
 * A selector compiled to a matcher over this adapter. css-select keeps the
 * answers of a `:has()` above the subject, or of the ancestors a
 * descendant combinator tried under one, for as long as the matcher lives
 * (`cacheResults`) — which is the cascade's life, and neither a pointer
 * move nor a change to the tree is a new cascade while the sheets read as
 * they did. So a selector that tests the pointer or the focus keeps none:
 * with them, `#box:has(a:hover) .m` answered what it did before the first
 * move, for good. And one that keeps answers is compiled again once a tree
 * has changed (`treeGeneration`): `div:has(img)` answered what it did
 * before a stream's next chunk brought the image in, before a checkbox
 * under `label:has(:checked)` was ticked, and before an application's
 * `refresh()`. Only those, and only once they are next asked: compiling
 * one is a few microseconds, and a page's rules are mostly not them.
 *
 * Any other selector keeps nothing, and has to be told: a descendant
 * combinator after an `:is()` or a `:not()` with a combinator in it keeps
 * what it found as one after a `:has()` does (fb55/css-select#1929), so
 * `:is(.x .a) .y` answered what it did before the `.x` came. Telling them
 * changes nothing else, and a selector with no such function has nothing
 * to turn off. A release that narrows that cache leaves this as it is:
 * these matchers outlive a change, which is what the option is for.
 */
function compileSelector(
  selector: string,
  adapter: CssSelectAdapter,
  pseudos: typeof PSEUDOS = PSEUDOS,
  /** Whether what it answers may be kept: not where the adapter's tree
   *  moves under it, as a `<use>`'s copy's does (`Cascade.shapeStyles`). */
  cache = true,
  /** How names are matched (`NameCase`). */
  names: NameCase = false,
): (el: Element) => boolean {
  const keep =
    cache && KEEPS_ANSWERS.test(selector) && !STATE_PSEUDO.test(selector);
  // where the siblings are the tree's own: a `<use>`'s copy has its own
  const kept =
    adapter.getSiblings === DomUtils.getSiblings ? nthKept : (s: string) => s;
  let text = kept(classesBeyondAscii(noEmptyWords(selector)));
  const make = () =>
    compileHoisted(
      text,
      pseudos,
      (one, own) =>
        compile(one, {
          adapter,
          xmlMode: names === true,
          quirksMode: names === 'quirks',
          pseudos: own,
          cacheResults: keep,
        } as unknown as Parameters<typeof compile>[1]) as unknown as (
          node: Element,
        ) => boolean,
      names === true,
    );
  // compiled here, so a selector css-select refuses throws to the caller;
  // but for what an `:is()` or a `:where()` forgives (Selectors 4, 4.2),
  // which is taken out of it, as a page's query takes it out
  let match: (el: Element) => boolean;
  try {
    match = make();
  } catch (error) {
    if (!/:(?:is|where)\(/i.test(text)) throw error;
    const written = text;
    const forgiven = forgivenSelector(written, (entry) => {
      text = entry;
      try {
        make();
        return true;
      } catch {
        return false;
      } finally {
        text = written;
      }
    });
    if (forgiven === null) throw error;
    text = forgiven;
    match = make();
  }
  if (!keep) return match;
  let at = treeGeneration();
  return (el) => {
    const now = treeGeneration();
    if (now !== at) {
      match = make();
      at = now;
    }
    return match(el);
  };
}

/** The root of the `@scope` a scoped rule is being matched in, which its
 *  `:scope` is (`compileRule`): null for the document's root. Set around
 *  each call of a matcher, which is synchronous. */
let SCOPE_ROOT: Element | null = null;
/** The host of the shadow tree a scoped rule is being matched in, where it
 *  can be a root of the rule's scope (`compileRule`): a combinator climbs
 *  from the top of the tree to it while it is the root, and no further. */
let SCOPE_HOST: Element | null = null;
/** The document a scoped rule is being matched in, where an implicit scope
 *  whose sheet no element holds — one the document adopted — has it for
 *  its root (`compileRule`): no element, which `:scope` is while it is the
 *  root, and which a combinator climbs to from the root element. */
let SCOPE_DOC: Element | null = null;
/** How many generations the last scoped match was from its root: its scope
 *  proximity (CSS Cascade 6, 6.2), which the cascade orders by. */
let SCOPE_PROXIMITY = Infinity;

/** A scoped rule's selectors as they are compiled: each `:scope` the root
 *  `SCOPE_ROOT` says, which css-select's own cannot be told per match. */
function scopeRooted(selector: string): string {
  return selector.replace(/:scope(?![\w-])/gi, ':-rx-scope-root');
}

/** What `compileRule` asks of the shadow trees a scoped rule is in: what
 *  a selector's `:host` asks of a host, compiled (`Cascade._hostTest`), null
 *  where it can match none; and the elements that hold the sheets of the
 *  tree a host hosts, in order (`Cascade.bindShadows`). */
interface ScopeTrees {
  hostTest(terms: HostTerm[]): ((host: Element) => boolean) | null;
  owners(host: Element): readonly (Element | null)[] | undefined;
}

const NO_MATCH = (_el: Element): boolean => false;

/**
 * A rule's selector compiled to a matcher: `compileSelector`'s, and for a
 * rule in an `@scope` one that finds the roots it can be matched from
 * (CSS Cascade 6, 2.5). A root of a scope is an element its start matches,
 * the element itself or an element above it, that is in the scope around
 * it; an element is in a scope where it is the root or under it and is
 * neither a limit nor under one between it and the root. The selector is
 * matched from the nearest root it matches from, whose distance is the
 * match's proximity (`SCOPE_PROXIMITY`). None of it keeps answers: each
 * depends on the root it was asked from.
 *
 * In a shadow tree the host stands above the tree's top as a root, which a
 * start's `:host` matches and an implicit scope's root is where the sheet
 * is the tree's own (CSS Cascade 6, 2.5; csswg-drafts#9025), and a
 * combinator climbs to it from the top of the tree while it is the root
 * (`SCOPE_HOST`). `trees` reads a start's `:host`, and finds the element
 * holding an implicit scope's sheet in the tree being matched; without it
 * a start reads a `:host` as matching nothing, as the document's does.
 * `asHost` matches the host itself, which is featureless there: only as a
 * root.
 */
function compileRule(
  rule: StyleRule,
  adapter: CssSelectAdapter,
  pseudos: typeof PSEUDOS = PSEUDOS,
  cache = true,
  names: NameCase = false,
  trees?: ScopeTrees,
  asHost = false,
): (el: Element) => boolean {
  if (!rule.scope) {
    return compileSelector(rule.selector, adapter, pseudos, cache, names);
  }
  const root = pseudos.root as (el: Element) => boolean;
  const own = {
    ...pseudos,
    '-rx-scope-root': (el: Element) =>
      SCOPE_ROOT === null ? root(el) : el === SCOPE_ROOT,
  } as typeof PSEUDOS;
  // a combinator climbs from the tree's top to its host while the host is
  // the root, and from the host nowhere; and to the document while it is
  // the root, which nothing but `:scope` matches
  const featureless = (el: unknown): boolean =>
    el === SCOPE_DOC && SCOPE_DOC !== null;
  const climbing: CssSelectAdapter = trees
    ? {
        ...adapter,
        isTag: ((node: AnyNode) =>
          (SCOPE_DOC !== null &&
            SCOPE_ROOT === SCOPE_DOC &&
            node === SCOPE_DOC) ||
          adapter.isTag(node)) as typeof isTag,
        getName: (el) => (featureless(el) ? '' : adapter.getName(el)),
        getAttributeValue: (el, name) =>
          featureless(el) ? undefined : adapter.getAttributeValue(el, name),
        hasAttrib: (el, name) =>
          featureless(el) ? false : adapter.hasAttrib(el, name),
        getParent: (el) => {
          if (el === SCOPE_HOST) return null;
          const parent = adapter.getParent(el);
          return SCOPE_HOST !== null &&
            SCOPE_ROOT === SCOPE_HOST &&
            parent instanceof ShadowRoot &&
            parent.host === SCOPE_HOST
            ? SCOPE_HOST
            : parent;
        },
      }
    : adapter;
  const make = (selector: string) =>
    compileSelector(scopeRooted(selector), climbing, own, false, names);
  let hostable = false;
  let implicit = false;
  const levels = rule.scope.map((level) => {
    let start: ((el: Element) => boolean) | null = null;
    let host: ((host: Element) => boolean) | null = null;
    if (level.start === null) {
      hostable = true;
      implicit = true;
    } else {
      const reading: HostReading = trees
        ? readHost(level.start)
        : { kind: 'none' };
      if (reading.kind === 'none') start = make(level.start);
      else {
        hostable = true;
        const ordinary = reading.ordinary ? make(level.start) : NO_MATCH;
        if (reading.kind === 'never') start = ordinary;
        else if (reading.kind === 'subject') {
          start = ordinary;
          host = trees!.hostTest(reading.host);
        } else {
          // `:host > .x`: the rest matched in the tree, with its host asked
          const rest = make(reading.rest);
          const test = trees!.hostTest(reading.host);
          start = test
            ? (el) =>
                ordinary(el) ||
                (SCOPE_HOST !== null && test(SCOPE_HOST) && rest(el))
            : ordinary;
        }
      }
    }
    return {
      start,
      host,
      end: level.end === null ? null : make(level.end),
      sheet: level.sheet,
    };
  });
  const subject = make(rule.selector);
  /** The element above `at` a root is looked for in: its parent, or the
   *  tree's host above the tree's top, and none above the host. */
  const parentOf = (at: Element): Element | null => {
    if (at === SCOPE_HOST) return null;
    const parent = at.parent;
    if (parent instanceof ShadowRoot) {
      return parent.host === SCOPE_HOST ? SCOPE_HOST : null;
    }
    if (parent !== null && parent === SCOPE_DOC) return SCOPE_DOC;
    return parent && isTag(parent as Element) ? (parent as Element) : null;
  };
  /** Whether `el` is in the scope `root` and `end` make. */
  const within = (
    el: Element,
    root: Element,
    end: ((el: Element) => boolean) | null,
  ): boolean => {
    if (!end) return true;
    for (let at: Element | null = el; at; at = parentOf(at)) {
      SCOPE_ROOT = root;
      if (at !== SCOPE_DOC && end(at)) return false;
      if (at === root) break;
    }
    return true;
  };
  /** The roots of level `i` that `el` is in the scope of, and of the
   *  scopes around it. */
  const rootsAt = (i: number, el: Element): Element[] => {
    const level = levels[i];
    const around: (Element | null)[] = i === 0 ? [null] : rootsAt(i - 1, el);
    const out: Element[] = [];
    for (const outer of around) {
      if (level.start === null) {
        const root = implicitScopeRoot(
          level.sheet,
          SCOPE_HOST ?? SCOPE_DOC,
          trees,
        );
        if (!root) continue;
        let found = false;
        for (let at: Element | null = el; at; at = parentOf(at)) {
          if (at === root) found = true;
          if (found || at === outer) break;
        }
        if (found && within(el, root, level.end)) out.push(root);
        continue;
      }
      for (let at: Element | null = el; at; at = parentOf(at)) {
        SCOPE_ROOT = outer;
        const starts =
          at === SCOPE_HOST
            ? level.host !== null && level.host(at)
            : at !== SCOPE_DOC && level.start(at);
        if (starts && within(el, at, level.end)) out.push(at);
        if (at === outer) break;
      }
    }
    return out;
  };
  return (el) => {
    // the host a root can be: of the tree `el` is in, or `el` itself
    SCOPE_HOST =
      !hostable || !trees
        ? null
        : asHost
          ? el
          : (shadowRootAround(el)?.host ?? null);
    // the document, where an implicit scope's sheet is the document's and
    // no element holds it
    SCOPE_DOC =
      implicit && trees && SCOPE_HOST === null ? documentAround(el) : null;
    let best = Infinity;
    if (!asHost || SCOPE_HOST !== null) {
      for (const at of rootsAt(levels.length - 1, el)) {
        let distance = 0;
        for (let up: Element | null = el; up && up !== at; up = parentOf(up)) {
          distance += 1;
        }
        if (distance >= best) continue;
        SCOPE_ROOT = at;
        if (subject(el)) best = distance;
      }
    }
    SCOPE_ROOT = null;
    SCOPE_HOST = null;
    SCOPE_DOC = null;
    SCOPE_PROXIMITY = best;
    return best !== Infinity;
  };
}

/** The document an element is in, as a scope's root stands for it
 *  (`SCOPE_DOC`); null for an element in none. */
function documentAround(el: Element): Element | null {
  let at: AnyNode | null = el.parent;
  while (at && !isDocument(at)) at = at.parent;
  return at as unknown as Element | null;
}

/** An implicit scope's root: the parent of the element that holds its
 *  sheet — for one an `@import` brought in, of the sheet that imported it
 *  — or the host of the shadow tree whose top holds it. A sheet no element
 *  holds — one a tree adopted — has the root of its tree, `host`: the
 *  shadow tree's host, or the document (`SCOPE_DOC`). Trees
 *  whose sheets read alike share one parse, whose source names one tree's
 *  element, so in a shadow tree the element is the one at its place among
 *  that tree's own (`SheetSource.index`). */
function implicitScopeRoot(
  sheet: Stylesheet | undefined,
  host: Element | null,
  trees: ScopeTrees | undefined,
): Element | null {
  const source = sheet?.source;
  let owner = source?.element ?? source?.owner ?? null;
  if (host && trees && source?.index !== undefined) {
    const own = trees.owners(host);
    if (own && source.index < own.length) owner = own[source.index];
  }
  if (!owner) return host;
  const parent = owner.parent;
  if (parent instanceof ShadowRoot) return parent.host;
  return parent && isTag(parent as Element) ? (parent as Element) : null;
}

/**
 * Whether the host of the shadow tree a scoped rule is in can be what it
 * styles: where its innermost scope's root can be the host — a start that
 * reads `:host`, or an implicit scope — and its subject can be that root,
 * which the host is featureless as: `:scope`, and an `:is()` or a
 * `:where()` with a `:scope` in its list (`scopeSubject`).
 */
function hostRooted(rule: StyleRule): boolean {
  const scope = rule.scope;
  if (!scope?.length) return false;
  const start = scope[scope.length - 1].start;
  if (start !== null && readHost(start).kind !== 'subject') return false;
  const compounds = compoundsOf(rule.selector);
  return scopeSubject(compounds[compounds.length - 1].text);
}

/** Whether a compound can match a scope's root that is a shadow host: it
 *  is `:scope`, `*`, or an `:is()` or a `:where()` one of whose entries
 *  is, and nothing else. */
function scopeSubject(text: string): boolean {
  let found = false;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '*') {
      i += 1;
      continue;
    }
    const m = /^:scope(?![\w-])/i.exec(text.slice(i));
    if (m) {
      found = true;
      i += m[0].length;
      continue;
    }
    const fn = /^:(is|where|matches)\(/i.exec(text.slice(i));
    if (!fn) return false;
    const open = i + fn[0].length - 1;
    const close = closeOf(text, open);
    const any = selectorsOf(text.slice(open + 1, close)).some((entry) => {
      const one = entry.trim();
      return one !== '' && compoundsOf(one).length === 1 && scopeSubject(one);
    });
    if (!any) return false;
    found = true;
    i = close + 1;
  }
  return found;
}

/**
 * What a scoped rule reads, as selectors with no `@scope` around them, for
 * what reads a rule's text for what a change, a hover or a focus reaches:
 * its own with each `:scope` its root's start, `:is()` of it, and each
 * limit, as itself and as what it holds. Each says more than the rule
 * matches, never less: a root's start is asked of every ancestor, and a
 * limit restyles all it holds.
 */
const SCOPE_PROBES = new WeakMap<StyleRule, readonly string[]>();
function scopeProbes(rule: StyleRule): readonly string[] {
  let kept = SCOPE_PROBES.get(rule);
  if (kept) return kept;
  const limits: string[] = [];
  let around = '';
  const rooted = (selector: string): string =>
    around ? selector.replace(/:scope(?![\w-])/gi, `:is(${around})`) : selector;
  for (const level of rule.scope ?? []) {
    const here = level.start === null ? '*' : rooted(level.start);
    around = here;
    if (level.end) {
      for (const part of selectorsOf(rooted(level.end))) {
        limits.push(part, `${part} *`);
      }
    }
  }
  kept = [rooted(rule.selector), ...limits];
  // one that names its root only to say what it is not, `:not(:scope)`, is
  // in the scope all the same, which its root's start decides
  if (
    around &&
    around !== '*' &&
    /:scope(?![\w-])/i.test(rule.selector) &&
    !/^:where\(:scope\)/i.test(rule.selector) &&
    !/:scope(?![\w-])/i.test(
      rule.selector.replace(/\((?:[^()]|\([^()]*\))*\)/g, '()'),
    )
  ) {
    kept = [...kept, `:is(${around}) ${kept[0]}`];
  }
  SCOPE_PROBES.set(rule, kept);
  return kept;
}

/** A rule's selector as what reads its text for a state reads it: with its
 *  scopes' starts and limits where it is in an `@scope`. */
function probeText(rule: StyleRule): string {
  return rule.scope ? scopeProbes(rule).join(', ') : rule.selector;
}

/**
 * Where an element is among its parent's element children: how many come
 * before it and after it, of all and of its own name — as css-select
 * counts them for `:nth-child()` and its kin, each sibling by name
 * (`getName`'s, an XHTML `<svg:svg>` an `svg`). Worked out for every child
 * of the parent at once and kept by the element until a tree changes
 * (`treeGeneration`): css-select counts the siblings before an element
 * every time it is asked, so a table of 10,000 rows under
 * `tr:nth-child(odd)` was 50 million steps to style.
 */
interface Place {
  gen: number;
  index: number;
  fromEnd: number;
  ofType: number;
  ofTypeFromEnd: number;
}
const PLACES = new WeakMap<Element, Place>();

/** An element's type in an HTML document: its name, but for one a script
 *  made in a namespace of no language this draws, which is its namespace
 *  and its local name (Selectors 4, 13.4): a `span` of `http://dummy1/` is
 *  of another type than an HTML `span` beside it (WPT's
 *  nth-of-type-namespace). */
const plainNameOf = (el: Element): string =>
  el.namespace !== undefined &&
  el.namespace !== HTML_NAMESPACE &&
  el.namespace !== SVG_NS &&
  el.namespace !== MATHML_NS
    ? expandedNameOf(el)
    : el.name.endsWith(':svg')
      ? tagOf(el)
      : el.name;

/** The same in an XML document, where an element's type is its namespace and
 *  its local name (Selectors 4, 13.4): `<p>` and `<html:p>` are of one type
 *  under `xmlns:html`, and `<p xmlns="">` is of another. */
const expandedNameOf = (el: Element): string =>
  `${el.namespace} ${localNameOf(el)}`;

/** Whether an element is in an XML document. */
function inXmlDocument(el: Element): boolean {
  if (!anyXmlDocuments()) return false;
  let at: AnyNode = el;
  while (at.parent) at = at.parent;
  return isXmlDocument(at);
}

function placeOf(el: Element): Place {
  const gen = treeGeneration();
  const kept = PLACES.get(el);
  if (kept !== undefined && kept.gen === gen) return kept;
  const nameOf = inXmlDocument(el) ? expandedNameOf : plainNameOf;
  const siblings = DomUtils.getSiblings(el);
  const elements: Element[] = [];
  const ofName = new Map<string, number>();
  for (const sibling of siblings) {
    if (!isTag(sibling as Element)) continue;
    const element = sibling as Element;
    elements.push(element);
    const name = nameOf(element);
    ofName.set(name, (ofName.get(name) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  for (let i = 0; i < elements.length; i += 1) {
    const element = elements[i];
    const name = nameOf(element);
    const before = seen.get(name) ?? 0;
    seen.set(name, before + 1);
    PLACES.set(element, {
      gen,
      index: i,
      fromEnd: elements.length - 1 - i,
      ofType: before,
      ofTypeFromEnd: ofName.get(name)! - 1 - before,
    });
  }
  return (
    PLACES.get(el) ?? { gen, index: 0, fromEnd: 0, ofType: 0, ofTypeFromEnd: 0 }
  );
}

/** An `An+B`, read as Selectors 3 has it (6.6.5.2) — `odd`, `even`, `3`,
 *  `-n+3`, `2n + 1` — as the A and the B; null for anything else, which is
 *  left to css-select. */
function nthOf(arg: string): [number, number] | null {
  const text = arg.trim().toLowerCase();
  if (text === 'odd') return [2, 1];
  if (text === 'even') return [2, 0];
  const m = /^([+-]?\d*)n\s*(?:([+-])\s*(\d+))?$|^([+-]?\d+)$/.exec(text);
  if (!m) return null;
  if (m[4] !== undefined) return [0, Number(m[4])];
  const a = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]);
  const b = m[3] !== undefined ? Number(m[3]) * (m[2] === '-' ? -1 : 1) : 0;
  return [a, b];
}

const NTH_CHECKS = new Map<string, [number, number] | null>();

/** Whether an element matches an `An+B` counted from `from`. Every element
 *  has a place, the root and a shadow tree's tops among them (Selectors 4,
 *  13.3), so `n` is every one. */
function nthHolds(
  arg: string | null,
  el: Element,
  from: 'index' | 'fromEnd' | 'ofType' | 'ofTypeFromEnd',
): boolean {
  let ab = NTH_CHECKS.get(arg ?? '');
  if (ab === undefined) {
    ab = nthOf(arg ?? '');
    NTH_CHECKS.set(arg ?? '', ab);
  }
  if (!ab) return false;
  const [a, b] = ab;
  if (a === 1 && b <= 0) return true;
  const i = placeOf(el)[from] + 1;
  if (a === 0) return i === b;
  const n = (i - b) / a;
  return Number.isInteger(n) && n >= 0;
}

/** `:nth-child()` and its kin, where their argument is a plain `An+B`, as
 *  the pseudo-classes that answer them from `placeOf`, and the three that
 *  are `:nth-of-type()`s by other names, since css-select tells types apart
 *  by name alone. */
function nthKept(selector: string): string {
  if (!/:(?:nth-|(?:first|last|only)-of-type)/i.test(selector)) return selector;
  return selector
    .replace(
      /(?<!\\):nth-(child|last-child|of-type|last-of-type)\(([^()]*)\)/gi,
      (whole, kind: string, arg: string) =>
        nthOf(arg) ? `:-rx-nth-${kind.toLowerCase()}(${arg})` : whole,
    )
    .replace(
      /(?<!\\):(first|last|only)-of-type(?![\w-])/gi,
      (_whole, kind: string) => {
        const end = kind.toLowerCase();
        return `${end === 'last' ? '' : ':-rx-nth-of-type(1)'}${end === 'first' ? '' : ':-rx-nth-last-of-type(1)'}`;
      },
    );
}

function mapBucket(
  map: Map<string, IndexedRule[]>,
  key: string,
): IndexedRule[] {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = [];
    map.set(key, bucket);
  }
  return bucket;
}

/**
 * The rightmost compound selector's most selective key. `#id` beats `.class`
 * beats a tag name; a selector ending in `*`, a pseudo-class or an attribute
 * test alone lands in the universal bucket, which is the correct fallback
 * rather than a failure.
 */
/**
 * The bucket a rule is filed under (`rightmostKey`): an id, a class, a
 * type, an attribute its subject has to have, `:root`, or none. The first
 * three name what an element is, the next two what only some elements
 * have, which the universal bucket held: GitHub's 1,443 rules there —
 * Primer's `[data-color-mode=…][data-light-theme=…]` themes, its `:root`
 * tokens, `[hidden]`, `[popover]` — were asked of every element.
 */
type SelectorKey = {
  kind: 'id' | 'class' | 'tag' | 'attr' | 'root' | 'any';
  name: string;
};

function rightmostKey(selector: string): SelectorKey {
  // Scan to the last top-level combinator; everything after it is the
  // compound this rule finally has to match.
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (quote) {
      if (c === quote && selector[i - 1] !== '\\') quote = '';
      continue;
    }
    // an escaped character is part of a name, whatever it is — and a hex
    // escape takes the space after it: `.c\6c ass` is the class `class`
    if (c === '\\') i = escapeEnd(selector, i) - 1;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (
      depth === 0 &&
      (c === ' ' ||
        c === '>' ||
        c === '+' ||
        c === '~' ||
        // CSS's other white space: `div\fp` is a descendant too
        c === '\t' ||
        c === '\n' ||
        c === '\r' ||
        c === '\f')
    ) {
      start = i + 1;
    }
  }
  return compoundKey(selector.slice(start));
}

/**
 * Whether a selector is nothing but the class or the id it is filed under
 * (`rightmostKey`): `.p-4`, `#nav`, as a utility framework writes all its
 * rules. An element its bucket is asked for has that class or that id,
 * which is all such a rule asks. A type is left to the matcher, which
 * reads an element's name its own way (`getName`).
 */
function keyOnly(selector: string, key: SelectorKey): boolean {
  if (key.kind !== 'class' && key.kind !== 'id') return false;
  const text = selector.trim();
  if (text[0] !== (key.kind === 'class' ? '.' : '#')) return false;
  const name = readIdent(text, 1);
  return name.end === text.length && name.value === key.name;
}

/**
 * A compound selector's most selective key (`rightmostKey`): its id, else
 * its first class, its type, the first attribute it tests, or `:root` —
 * and of an `:is()` or a `:where()` of one complex selector, the key of
 * that selector's subject, which is this compound's too: `:is(.a .b)`
 * matches only what `.b` does. An attribute in a namespace, or any, is no
 * key, nor is anything inside `:not()`.
 */
function compoundKey(compound: string): SelectorKey {
  let id: string | null = null;
  let cls: string | null = null;
  let tag: string | null = null;
  let attrName: string | null = null;
  let root = false;
  /** The best key an `:is()` or a `:where()` in it gave. */
  let inner: SelectorKey | null = null;
  let i = 0;
  while (i < compound.length) {
    const c = compound[i];
    // Names as the matcher reads them, escapes resolved: `.md\:flex` is
    // the class `md:flex`, and filed under its first half it never matched.
    if (c === '#' || c === '.') {
      const name = readIdent(compound, i + 1);
      if (c === '#' && !id) id = name.value;
      if (c === '.' && !cls) cls = name.value;
      i = Math.max(name.end, i + 1);
    } else if (c === '[') {
      const end = balancedEnd(compound, i, '[', ']');
      if (attrName === null)
        attrName = attributeTested(compound.slice(i + 1, end - 1));
      i = end;
    } else if (c === ':') {
      const skip = compound[i + 1] === ':' ? 2 : 1;
      const ident = readIdent(compound, i + skip);
      const end = Math.max(ident.end, i + skip);
      if (compound[end] === '(') {
        const close = balancedEnd(compound, end, '(', ')');
        const fn = ident.value.toLowerCase();
        if (skip === 1 && (fn === 'is' || fn === 'where') && !inner) {
          const arg = compound.slice(end + 1, close - 1);
          if (selectorsOf(arg).length === 1) {
            const key = rightmostKey(arg.trim());
            if (key.kind !== 'any') inner = key;
          }
        }
        i = close;
      } else {
        if (skip === 1 && ident.value.toLowerCase() === 'root') root = true;
        i = end;
      }
    } else if (startsIdent(compound, i)) {
      const name = readIdent(compound, i);
      if (!tag) tag = name.value.toLowerCase();
      i = name.end;
    } else {
      i += 1;
    }
  }
  if (id) return { kind: 'id', name: id };
  if (cls) return { kind: 'class', name: cls };
  if (inner && (inner.kind === 'id' || inner.kind === 'class')) return inner;
  if (tag && tag !== '*') return { kind: 'tag', name: tag };
  if (inner && inner.kind === 'tag') return inner;
  if (attrName !== null) return { kind: 'attr', name: attrName };
  if (inner) return inner;
  if (root) return { kind: 'root', name: '' };
  return { kind: 'any', name: '' };
}

/**
 * The attribute an attribute selector's inside (`[…]` without its
 * brackets) tests, lower-cased as the matcher compares an HTML document's:
 * null where it names a namespace, or any, which a name alone does not
 * say.
 */
function attributeTested(inside: string): string | null {
  let i = 0;
  while (i < inside.length && /\s/.test(inside[i])) i += 1;
  if (!startsIdent(inside, i)) return null;
  const name = readIdent(inside, i);
  let j = name.end;
  while (j < inside.length && /\s/.test(inside[j])) j += 1;
  // `ns|name`, where the `|` is no `|=`
  if (inside[j] === '|' && inside[j + 1] !== '=') return null;
  return name.value.toLowerCase();
}

/**
 * The ids and classes a selector asks of its subject's ancestors: for each
 * compound a descendant or a child combinator follows, its id, or else its
 * first class, as `#name` or `.name`. Such a compound is an ancestor of
 * the subject — one a sibling combinator follows is a sibling of one — so
 * an element with no ancestor of some such name is not the rule's, which
 * is known without matching it. A compound with neither asks nothing.
 */
function ancestorKeys(selector: string): string[] {
  const keys: string[] = [];
  const compounds = compoundsOf(selector);
  for (let i = 0; i < compounds.length - 1; i += 1) {
    const { text, next } = compounds[i];
    if (next !== ' ' && next !== '>') continue;
    const key = compoundKey(text);
    if (key.kind === 'id') keys.push(`#${key.name}`);
    else if (key.kind === 'class') keys.push(`.${key.name}`);
  }
  return keys;
}

/** No names: what is above the root. */
const NO_NAMES: ReadonlySet<string> = new Set();
const NO_ELEMENTS: ReadonlySet<Element> = new Set();

/** Whether two styles drawn in a fade are one: what they show, and where it
 *  is going, which what is in them goes to (`settledOf`). */
function alikeDrawn(a: ComputedStyle, b: ComputedStyle): boolean {
  const to = settledOf(a);
  const other = settledOf(b);
  if ((to === null) !== (other === null)) return false;
  return sameStyle(a, b) && (to === null || sameStyle(to, other!));
}

/** The element a selector's ancestor is matched against: the parent, where
 *  that is an element — not the document, nor a shadow tree's root, as the
 *  matcher's own climb stops there. */
function elementParent(el: Element): Element | null {
  const parent = el.parent;
  return parent && isTag(parent as Element) ? (parent as Element) : null;
}

/** A drawing none of whose own elements a rule reaches. */
const NO_SHAPES: ReadonlyMap<Element, ShapeStyle> = new Map();

/** What the rules matched in the copy a `<use>` makes of an element: each
 *  element they reach, with its place in the copy and its rules in cascade
 *  order; how many elements the copy has; and the `<use>`s in it. */
interface CopyMatch {
  /** Whether each animates, moves, masks or is clipped to a shape by its
   *  rules or its attributes, which is then styled for each copy. */
  rules: {
    el: Element;
    at: number;
    candidates: Candidate[];
    moves: boolean;
  }[];
  size: number;
  uses: Element[];
}

/**
 * What `Cascade.shapeStyles` keeps for the drawings of one build of the
 * boxes (`BoxTree.shapeCopies`): the document's elements by their ids, and
 * what the rules matched in the copy of each element a `<use>` names —
 * the same whichever `<use>` makes it, so a page of hundreds of icons from
 * one sprite matches each symbol once — and what that comes to for a
 * drawing of each style. A build is made again whenever the document, its
 * style sheets or a viewport a value reads change, and a pointer move
 * changes nothing a copy is matched by: nothing in one is under the
 * pointer, and a drawing whose style it changes has another style.
 */
export class ShapeCopies {
  /** @internal */
  readonly matched = new Map<Element, CopyMatch>();
  /** @internal What each copy comes to for a drawing of a style, and the
   *  key that names it. */
  resolved = new WeakMap<
    ComputedStyle,
    Map<Element, { into: Map<Element, ShapeStyle> | null; key: string }>
  >();
  constructor(readonly byId: (id: string) => Element | null) {}

  /** All of it forgotten: what a `<use>` names came, grew or changed, which
   *  builds none of the drawings that name it. */
  forget(): void {
    this.matched.clear();
    this.resolved = new WeakMap();
  }
}

/** What the rules asked of every element of a drawing, or of every one of
 *  a type, ask of its ancestors (`Cascade.shapeStyles`). */
interface ShapeNeeds {
  /** The classes and the ids some such rule names in an ancestor. */
  classes: Set<string>;
  ids: Set<string>;
  /** Whether a rule asked of every element asks nothing of its ancestors,
   *  and the types with such a rule. */
  universal: boolean;
  tags: Set<string>;
}

function balancedEnd(
  text: string,
  from: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

/** What `Cascade.firstLetterRules` found for an element. */
export interface FirstLetterRules {
  readonly el: Element;
  readonly candidates: readonly unknown[];
}

/** What the pointer is over, for `:hover`. A chain rather than one element,
 *  because `li:hover a` has to light up while the pointer is on the `li`. */
export interface PointerState {
  hovered: ReadonlySet<Element>;
  active: ReadonlySet<Element>;
}

const NO_POINTER: PointerState = { hovered: new Set(), active: new Set() };

/** Where the focus is, for `:focus` and its kin: the element whose widget
 *  holds it, whether that shows (`:focus-visible`), and the element with
 *  every element around it (`:focus-within`). No element of a document
 *  takes the focus itself; a control's widget, mounted beside it, does. */
export interface FocusState {
  element: Element | null;
  visible: boolean;
  within: ReadonlySet<Element>;
}

export const NO_FOCUS: FocusState = {
  element: null,
  visible: false,
  within: new Set(),
};

/** Whether a rule at a shadow tree's edge can test `el`'s state: it hosts a
 *  tree, is in one, or is a host's light child, which a slot may take. */
function atShadowEdge(el: Element): boolean {
  if (shadowRootOf(el) || shadowRootAround(el)) return true;
  const parent = el.parent;
  return (
    !!parent && isTag(parent as Element) && !!shadowRootOf(parent as Element)
  );
}

/**
 * What the selectors that test one state — the pointer, or the focus — say
 * of the elements a change of it can restyle: the compounds that test it,
 * each without it and with whether a sibling combinator follows it, and
 * the anchors of the `:has()`s that test it (`pointerCompounds`).
 */
class StateRules {
  /** The compounds, each without the state, with what a change of it
   *  reaches from an element one matches (`HoverTouch`), the most any
   *  selector has it reach; and their matchers, compiled when a change
   *  first asks (`touches`). */
  private _compounds = new Map<string, HoverTouch>();
  /** What each compound's rules restyle in the element it matches, past
   *  what follows it: `HOVER_UNTOUCHED` where every rule's sibling
   *  combinator follows it and it is the selector's own (`later`'s `own`). */
  private _own = new Map<string, HoverTouch>();
  private _matchers:
    | { match: (el: Element) => boolean; touch: HoverTouch; own: HoverTouch }[]
    | null = null;
  /** Whether a change can be restyled where it happened
   *  (`HtmlViewNode._hoverInPlace`): false where a selector tests the
   *  state inside a functional pseudo-class, which reaches elements no
   *  compound names. */
  local = true;
  /** Whether a rule at a shadow tree's edge tests the state: a flip of a
   *  host, of an element in a tree or of one assigned to a slot is then
   *  answered by building the boxes (`HOVER_EDGE`), since those rules are
   *  in no index a restyle in place asks. */
  edge = false;
  /** The compounds that lead below (`PointerCompounds.below`), each with
   *  its subjects and whether each is only ever a child; and their
   *  matchers, compiled when a change first asks. */
  private _below = new Map<string, Map<string, boolean>>();
  private _belowMatchers:
    { match: (el: Element) => boolean; reaches: BelowReach[] }[] | null = null;
  /** The compounds a sibling combinator follows (`PointerCompounds.later`),
   *  each with the subjects its rules can restyle among the later siblings
   *  of the element it matches, and in them, or null for all of it; and
   *  their matchers, compiled when a change first asks (`later`). */
  private _later = new Map<string, Set<string> | null>();
  private _laterMatchers:
    | {
        match: (el: Element) => boolean;
        subjects: ((el: Element) => boolean)[] | null;
      }[]
    | null = null;
  /** The compounds whose `:has()` tests the state, each without it,
   *  whether its argument starts at a sibling, and whether a sibling
   *  combinator follows it (`anchors`). */
  private _anchors = new Map<
    string,
    { siblings: boolean; followed: boolean }
  >();
  private _anchorMatchers:
    | {
        match: (el: Element) => boolean;
        siblings: boolean;
        followed: boolean;
      }[]
    | null = null;

  constructor(private readonly _kind: StateKind) {}

  /** These rules for another cascade, whose matchers its own adapter
   *  compiles. */
  rebound(): this {
    this._matchers = null;
    this._belowMatchers = null;
    this._laterMatchers = null;
    this._anchorMatchers = null;
    return this;
  }

  note(selector: string): void {
    if (!this._kind.mentions.test(selector)) return;
    const found = pointerCompounds(selector, this._kind);
    if (found.nested) this.local = false;
    if (found.host) this.noteEdge(selector);
    for (const { compound, subject, child } of found.below) {
      let subjects = this._below.get(compound);
      if (!subjects) this._below.set(compound, (subjects = new Map()));
      subjects.set(subject, child && (subjects.get(subject) ?? true));
    }
    for (const { compound, subject } of found.later) {
      const kept = this._later.get(compound);
      if (kept === null) continue;
      if (subject === null) this._later.set(compound, null);
      else if (kept) kept.add(subject);
      else this._later.set(compound, new Set([subject]));
    }
    if (found.later.length) this._laterMatchers = null;
    const followed = new Set(found.followed);
    // a compound that is a subject here may be followed or lead elsewhere
    // in the same selector, which reaches more
    const subjects = found.subjects.filter(
      (c) => found.compounds.indexOf(c) === found.compounds.lastIndexOf(c),
    );
    // a compound each of whose places here is its own, followed, restyles
    // nothing in its element: `:hover ~ .tag`'s every element is one, and
    // the pointer coming into the page reached all of it from the root
    const alone = new Map<string, number>();
    for (const { compound, alone: own } of found.later) {
      if (own) alone.set(compound, (alone.get(compound) ?? 0) + 1);
    }
    for (const c of found.compounds) {
      const self = subjects.includes(c) ? HOVER_SELF : HOVER_TOUCHED;
      const touch = followed.has(c) ? HOVER_FOLLOWED : self;
      const was = this._compounds.get(c) ?? HOVER_UNTOUCHED;
      if (touch > was) this._compounds.set(c, touch);
      const places = found.compounds.filter((one) => one === c).length;
      const own = (alone.get(c) ?? 0) === places ? HOVER_UNTOUCHED : self;
      if (own > (this._own.get(c) ?? HOVER_UNTOUCHED)) this._own.set(c, own);
      else if (!this._own.has(c)) this._own.set(c, own);
    }
    for (const { anchor, siblings } of found.has) {
      const was = this._anchors.get(anchor);
      this._anchors.set(anchor, {
        siblings: siblings || (was?.siblings ?? false),
        followed: followed.has(anchor) || (was?.followed ?? false),
      });
    }
  }

  /**
   * A rule at a shadow tree's edge that tests the state (`edge`): one that
   * reads the state of an element no host, tree or slot holds — an
   * ancestor of a host's, through `:host-context()`, `:has()` or a compound
   * before a `::part()`'s host — is answered by no restyle at all.
   */
  noteEdge(selector: string): void {
    if (!this._kind.mentions.test(selector)) return;
    const part = /::part\(/i.exec(selector);
    const before = part ? compoundsOf(selector.slice(0, part.index)) : [];
    if (
      /:host-context\(|:has\(/i.test(selector) ||
      before.slice(0, -1).some((c) => this._kind.mentions.test(c.text))
    ) {
      this.local = false;
    } else this.edge = true;
  }

  /** `Cascade.hoverTouches`, for this state. */
  touches(
    el: Element,
    compile: (selector: string) => ((el: Element) => boolean) | null,
    below?: BelowReach[],
  ): HoverTouch {
    if (this.edge && atShadowEdge(el)) return HOVER_EDGE;
    // the ones that reach most first, so the first that matches is the
    // answer
    this._matchers ??= [...this._compounds]
      .sort(([, a], [, b]) => b - a)
      .flatMap(([compound, touch]) => {
        const match = compile(compound);
        const own = this._own.get(compound) ?? touch;
        return match ? [{ match, touch, own }] : [];
      });
    let found: HoverTouch = HOVER_UNTOUCHED;
    for (const { match, touch } of this._matchers) {
      if (match(el)) {
        found = touch;
        break;
      }
    }
    // the element alone is all a subject reaches, so what a compound that
    // leads below reaches from it is asked for as well
    if (found > HOVER_SELF) return found;
    this._belowInto(el, compile, below);
    return found;
  }

  /** What the compounds `el` matches that lead below reach in it, into
   *  `below` (`PointerCompounds.below`). */
  private _belowInto(
    el: Element,
    compile: (selector: string) => ((el: Element) => boolean) | null,
    below?: BelowReach[],
  ): void {
    if (!this._below.size) return;
    if (!this._belowMatchers) {
      // one matcher a subject, shared by every compound that leads to it
      const subjects = new Map<string, ((el: Element) => boolean) | null>();
      const subjectMatch = (subject: string) => {
        if (!subjects.has(subject)) subjects.set(subject, compile(subject));
        return subjects.get(subject)!;
      };
      const reaches = new Map<string, BelowReach>();
      this._belowMatchers = [];
      for (const [compound, of] of this._below) {
        const match = compile(compound);
        if (!match) continue;
        const list: BelowReach[] = [];
        for (const [subject, child] of of) {
          // one that compiles to nothing names no element: nor does its
          // rule, which the cascade drops
          const m = subjectMatch(subject);
          if (!m) continue;
          const key = `${child ? '>' : ' '}${subject}`;
          let reach = reaches.get(key);
          if (!reach) reaches.set(key, (reach = { match: m, child }));
          list.push(reach);
        }
        if (list.length) this._belowMatchers.push({ match, reaches: list });
      }
    }
    for (const { match, reaches } of this._belowMatchers) {
      if (!match(el)) continue;
      if (below) for (const r of reaches) if (!below.includes(r)) below.push(r);
    }
  }

  /**
   * `Cascade.hoverLater`, for this state: the subjects the rules whose
   * followed compounds `el` matches can restyle among its later siblings
   * and in them, or null for all of it, and what every compound it matches
   * restyles in `el` itself. A compound or a subject that compiles to
   * nothing names no element, as in `touches`, which compiles them first.
   */
  later(
    el: Element,
    compile: (selector: string) => ((el: Element) => boolean) | null,
    below?: BelowReach[],
  ): {
    subjects: ((el: Element) => boolean)[] | null;
    own: HoverTouch;
  } {
    // what the rules restyle in `el` itself, from every compound it
    // matches, followed or not; and below it, where that is no more than
    // the element
    let own: HoverTouch = HOVER_UNTOUCHED;
    for (const m of this._matchers ?? []) {
      if (m.own > own && m.match(el)) own = m.own;
    }
    if (own <= HOVER_SELF) this._belowInto(el, compile, below);
    return { subjects: this._laterOf(el, compile), own };
  }

  private _laterOf(
    el: Element,
    compile: (selector: string) => ((el: Element) => boolean) | null,
  ): ((el: Element) => boolean)[] | null {
    if (!this._laterMatchers) {
      const subjects = new Map<string, ((el: Element) => boolean) | null>();
      const subjectMatch = (subject: string) => {
        if (!subjects.has(subject)) subjects.set(subject, compile(subject));
        return subjects.get(subject)!;
      };
      this._laterMatchers = [];
      for (const [compound, of] of this._later) {
        const match = compile(compound);
        if (!match) continue;
        const list = of && [...of].map(subjectMatch).filter((m) => !!m);
        this._laterMatchers.push({ match, subjects: list });
      }
    }
    const out: ((el: Element) => boolean)[] = [];
    for (const { match, subjects } of this._laterMatchers) {
      if (!match(el)) continue;
      if (!subjects) return null;
      for (const m of subjects) if (!out.includes(m)) out.push(m);
    }
    return out;
  }

  /** `Cascade.hoverAnchors`, for this state. */
  anchors(
    el: Element,
    into: Map<Element, HoverTouch>,
    compile: (selector: string) => ((el: Element) => boolean) | null,
  ): void {
    if (!this._anchors.size) return;
    this._anchorMatchers ??= [...this._anchors]
      .sort(([, a], [, b]) => Number(b.followed) - Number(a.followed))
      .flatMap(([anchor, { siblings, followed }]) => {
        const match = compile(anchor);
        return match ? [{ match, siblings, followed }] : [];
      });
    const note = (at: Element, followed: boolean): void => {
      if (followed) into.set(at, HOVER_FOLLOWED);
      else if ((into.get(at) ?? HOVER_UNTOUCHED) < HOVER_TOUCHED) {
        into.set(at, HOVER_TOUCHED);
      }
    };
    const siblings = this._anchorMatchers.some((m) => m.siblings);
    for (let at: Element | null = el; at;) {
      if (at !== el) {
        for (const { match, followed } of this._anchorMatchers) {
          if (match(at)) {
            note(at, followed);
            break;
          }
        }
      }
      if (siblings) {
        for (let s = at.prev; s; s = s.prev) {
          if (!isTag(s as Element)) continue;
          for (const m of this._anchorMatchers) {
            if (m.siblings && m.match(s as Element)) {
              note(s as Element, m.followed);
              break;
            }
          }
        }
      }
      const parent: Element['parent'] = at.parent;
      at = parent && isTag(parent as Element) ? (parent as Element) : null;
    }
  }
}

// --- what a change to the DOM can restyle ---------------------------------
//
// An application that changed the tree and says how (`refresh(changes)`)
// restyles what the change can reach, where every element was styled again.
// What it can reach is the selectors': a class, an id or an attribute a
// selector tests, or what an element holds, is something a change makes
// another answer for, and where in the selector it is tested says for which
// elements — the one changed, what is in it, its later siblings, or,
// through a `:has()`, those around it. `Cascade.crossed` is the same
// question asked of a width, and `StateRules` of the pointer.

/** A change can restyle the element it was made to: a selector tests what
 *  changed in its subject. */
export const CHANGES_SELF = 1;
/** …what is in it: tested in a compound a descendant or a child combinator
 *  follows. */
export const CHANGES_BELOW = 2;
/** …its later siblings and what is in them: tested in a compound a sibling
 *  combinator follows. */
export const CHANGES_LATER = 4;
/** Elements this cannot say: what `:nth-child(… of …)` counts by, which
 *  is any sibling's. */
export const CHANGES_ANYWHERE = 64;

/**
 * An element a change can change the answer to a `:has()` of, as the
 * change finds it (`HtmlViewNode._scopeOf`): one that matches `compound`,
 * among the elements around what changed. A `:has()` asks what is below
 * its element, or after it where its argument starts at a sibling, so the
 * element whose answer changed is an ancestor of what changed, or with
 * `siblings` an earlier sibling of it or of an ancestor. What changes with
 * its answer is what its compound's place in its selector (`at`,
 * `CHANGES_*`) says.
 *
 * The compound is the `:has()`'s, with nothing in it a change to the tree
 * can change the answer to (`stableCompound`): its type, classes, ids and
 * attribute tests, which are the element's own. So an element whose answer
 * changed matches it before the change and after, and it is asked after.
 * Where one of those is what changed, the element's own test of it
 * reaches as far as the anchor would (`CHANGES_*` on its key).
 *
 * Where its argument goes down child combinators alone, and tests nothing
 * of an element but the element (`childLevels`), the element whose answer
 * changed is at most `levels` above the one a key is tested of, and no
 * ancestor further up: `:has(> .caption)` asks only of an element's
 * children, so a change to a `.caption` reaches its parent's answer.
 */
export interface HasAnchor {
  readonly compound: string;
  readonly at: number;
  readonly siblings: boolean;
  readonly levels?: number;
  /** The stable part of the subject of the rule, for a `:has()` above it in
   *  the rule's own selector: all it can restyle in its element. */
  readonly subject?: string;
}

/** A `:has()` somewhere a change reaches elements no compound names —
 *  inside `:nth-child(… of …)`, or one every element is the anchor of
 *  that reaches past itself: what it reaches is noted `CHANGES_ANYWHERE`. */
const ANYWHERE_ANCHOR: HasAnchor = {
  compound: '*',
  at: CHANGES_ANYWHERE,
  siblings: true,
};

const EMPTY_ANCHORS: ReadonlySet<HasAnchor> = new Set();
const EMPTY_NODES: readonly AnyNode[] = [];

/** The most elements of what came or went that are matched against the
 *  subjects of the `:has()`s that ask only of those (`Cascade.
 *  _heldReached`), past which every such `:has()` is taken to be reached:
 *  what a framework renders a page's section with is restyled with its
 *  anchors, as it was. */
const HELD_WALK = 512;

/** The anchor of a `:has()` in a compound at `at` whose element matches
 *  `stable` (`stableCompound`), its argument starting at a sibling where
 *  `siblings` says, and asking only so many levels down where `levels`
 *  says (`childLevels`). */
function anchorOf(
  stable: string,
  at: number,
  siblings: boolean,
  levels?: number,
  subject?: string | null,
): HasAnchor {
  if (at & CHANGES_ANYWHERE) return ANYWHERE_ANCHOR;
  const compound = stable || '*';
  // every element's answer, past which what changes is everything — but
  // for one that asks only a few levels down, whose answer changes only
  // for the few elements that far above what changed: Apple's product
  // pages style `:has(>.caption-primary) .caption`, and every change to
  // their tree restyled, built and laid out all of it. Nor for one above a
  // subject that names something, which restyles below each element around
  // a change only what that subject names (`ChangeAnchors.at`'s
  // `subjects`): YouTube's sheets hold `:has(>[role=dialog] .host)
  // [dialog]`, and the player's clock, ticking once a second, restyled,
  // built and laid out all of its watch page
  if (
    compound === '*' &&
    levels === undefined &&
    at & (CHANGES_BELOW | CHANGES_LATER) &&
    (at !== CHANGES_BELOW || !subject || subject === '*')
  ) {
    return ANYWHERE_ANCHOR;
  }
  return {
    compound,
    at,
    siblings,
    ...(levels !== undefined && { levels }),
    ...(subject && subject !== '*' && { subject }),
  };
}

/** The pseudo-classes an element's answer to is read from elements above
 *  it (`PSEUDO_INHERITED`, `READS_AROUND`'s `:lang()`, `:dir()` and
 *  `:heading()`). */
const READS_ABOVE =
  /:(?:disabled|enabled|read-only|read-write|dir|lang|heading|(?:user-)?(?:in)?valid|in-range|out-of-range)\b/i;

/** The pseudo-classes an element's answer to is read from what it holds
 *  (`HOLDS_TESTS`): a level below it. */
const READS_HELD = /:(?:empty|blank|parent)\b/i;

/**
 * How many levels below a `:has()`'s element the elements its argument
 * `entry` tests are, at most (`HasAnchor.levels`), counting a sibling of
 * its element as none: where it starts at a child or a sibling, goes on
 * with child and sibling combinators alone and tests nothing of an element
 * but the element — no functional pseudo-class but an `:is()`, a `:where()`
 * or a `:not()` of names and attributes (`stableCompound`), whose argument
 * could read anything above (`:is(.a .b)`), and none an element takes from
 * its ancestors or from what it holds. Undefined for any other. Apple's
 * `.section:has(+ .section:not(.background-alt))` asks of the next section
 * its own classes, and every change anywhere in a page of sections built
 * all of them again.
 */
function childLevels(entry: string): number | undefined {
  const start = /^\s*([>+~])\s*/.exec(entry);
  if (!start) return undefined;
  const parts = compoundsOf(entry.slice(start[0].length));
  if (!parts.length) return undefined;
  let levels = start[1] === '>' ? 1 : 0;
  for (let i = 0; i < parts.length; i += 1) {
    const { text, next } = parts[i];
    if (i < parts.length - 1) {
      if (next === '>') levels += 1;
      else if (next !== '+' && next !== '~') return undefined;
    }
    if (READS_ABOVE.test(text) || READS_HELD.test(text)) return undefined;
    if (text.includes('(') && stableCompound(text) !== text.trim()) {
      return undefined;
    }
  }
  return levels;
}

/** An anchor whose argument starts at a sibling: its own, or a `:has()`'s
 *  around it in whose argument it is. */
function withSiblings(anchor: HasAnchor): HasAnchor {
  return anchor.siblings ? anchor : { ...anchor, siblings: true };
}

/** What an element matching both of two stable compounds matches. */
function bothOf(a: string, b: string): string {
  if (!a || a === '*') return b;
  if (!b || b === '*') return a;
  return `${a}:is(${b})`;
}

/**
 * What of a compound no change to the tree can change an element's answer
 * to (`HasAnchor`): its type, classes, ids and attribute selectors, and an
 * `:is()`, a `:where()` or a `:not()` of compounds of only those — each the
 * element's own name or attributes. A pseudo-class reads the element's
 * place among its siblings, what it holds, the pointer or the focus, and
 * goes. '' where nothing is left.
 */
function stableCompound(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      const end = escapeEnd(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (c === '[') {
      const close = bracketEnd(text, i);
      out += text.slice(i, close + 1);
      i = close + 1;
    } else if (c === ':') {
      const fn = FUNCTION_AT.exec(text.slice(i));
      if (fn) {
        const open = i + fn[0].length - 1;
        const close = closeOf(text, open);
        // an element's namespace is its for good
        if (fn[1] === '-rx-ns') out += text.slice(i, close + 1);
        else if (MATCHES_ANY.test(fn[1])) {
          const entries = selectorsOf(text.slice(open + 1, close));
          const stable = entries.every((entry) => {
            const one = entry.trim();
            return (
              one !== '' &&
              compoundsOf(one).length === 1 &&
              stableCompound(one) === one
            );
          });
          if (stable) out += text.slice(i, close + 1);
        }
        i = close + 1;
      } else {
        const m = /^::?[\w-]*/.exec(text.slice(i));
        i += Math.max(1, m ? m[0].length : 1);
      }
    } else {
      out += c;
      i += 1;
    }
  }
  return out.trim();
}

/** What `:valid` and its kin read: every constraint a field can state. */
const VALIDITY_READS: readonly string[] = [
  'a:-rx-form',
  'a:type',
  'a:value',
  'a:required',
  'a:readonly',
  'a:disabled',
  'a:min',
  'a:max',
  'a:step',
  'a:pattern',
  'a:minlength',
  'a:maxlength',
  'a:multiple',
  'a:checked',
  'a:selected',
  'a:name',
  'a:form',
];

/** What `:in-range` and `:out-of-range` read. */
const RANGE_READS: readonly string[] = [
  'a:-rx-form',
  'a:type',
  'a:value',
  'a:min',
  'a:max',
  'a:readonly',
  'a:disabled',
];

/**
 * What a simple pseudo-class reads that a change to the DOM can change: the
 * attributes it is answered from (`a:`), or what an element holds (`s`),
 * and none for one answered from something else — the pointer, the focus,
 * the URL's fragment's target as the cascade is told it. One not here is
 * one css-select refuses, which drops the rule out of the cascade (a
 * vendor's `:-moz-focusring`), so it reads nothing either.
 */
const PSEUDO_READS: Record<string, readonly string[]> = {
  root: [],
  scope: [],
  // an `<hN>` in HTML's namespace, which no change makes another; its
  // level, which `:heading()` reads, is the function's (`scanChanges`)
  heading: [],
  hover: [],
  active: [],
  focus: [],
  'focus-visible': [],
  'focus-within': [],
  // an upgrade, which the script engine tells as a change of this
  // attribute nothing has (`DomHost`'s `ceDefined`)
  defined: ['a:-rx-defined'],
  // a dialog `showModal()` opened, which the script engine tells as a
  // change of this attribute nothing has (`DomHost`'s `modal`), and an
  // element made the fullscreen one, as a change of the other
  modal: ['a:-rx-modal', 'a:-rx-fullscreen'],
  // and as modal while it leaves, which the UA sheet places it by
  '-rx-modal-placed': ['a:-rx-modal'],
  // a select whose author `appearance` is `base-select`, which its own
  // style says, and so a change of that style restyles what it holds
  '-rx-base-select': [],
  '-rx-base-dropdown': ['a:multiple', 'a:size'],
  '-rx-base-picker': ['a:multiple', 'a:size'],
  '-rx-base-option': [],
  // an option's selectedness, a drop-down's first option's among them, which
  // no attribute says and a change to another option moves: told of every
  // option of a customizable select as a change of an attribute nothing has
  '-rx-option-selected': ['a:selected', 'a:-rx-option'],
  fullscreen: ['a:-rx-fullscreen'],
  // a video in a Picture-in-Picture window, which the script engine tells
  // as a change of this attribute nothing has (`DomHost`'s `pip`)
  'picture-in-picture': ['a:-rx-picture-in-picture'],
  // nothing here fills a form in
  autofill: [],
  '-webkit-autofill': [],
  host: [],
  '-rx-top': [],
  // the document's mode, which nothing changes but a document made anew
  '-rx-quirks': [],
  '-rx-html-document': [],
  // told of each slot a change of what is assigned reaches (`slotsReached`)
  'has-slotted': ['a:-rx-slotted'],
  // what the URL's fragment names, which an `id` or a link's `name` is
  target: ['a:id', 'a:name'],
  checked: ['a:checked', 'a:selected', 'a:type'],
  selected: ['a:selected'],
  // what no attribute of the element says: what was typed in it, what a
  // script set, a form's controls, a radio's group, a form's first button,
  // told as a change of an attribute nothing has (`controlsReached`)
  default: ['a:checked', 'a:selected', 'a:type', 'a:form', 'a:-rx-form'],
  indeterminate: [
    'a:type',
    'a:switch',
    'a:checked',
    'a:name',
    'a:form',
    'a:value',
    'a:-rx-form',
  ],
  valid: VALIDITY_READS,
  invalid: VALIDITY_READS,
  'user-valid': VALIDITY_READS,
  'user-invalid': VALIDITY_READS,
  // a fieldset's `disabled` too, which reads inside it (`PSEUDO_INHERITED`),
  // and its first legend, told as a change of it (`legendMovedIn`)
  disabled: ['a:disabled', 'a:type'],
  enabled: ['a:disabled', 'a:type'],
  // and the type, which says whether `required` applies at all
  required: ['a:required', 'a:type'],
  optional: ['a:required', 'a:type'],
  'read-only': ['a:readonly', 'a:disabled', 'a:contenteditable', 'a:type'],
  'read-write': ['a:readonly', 'a:disabled', 'a:contenteditable', 'a:type'],
  'placeholder-shown': ['a:placeholder', 'a:value', 'a:type', 'a:-rx-form'],
  link: ['a:href', 'a:xlink:href'],
  'any-link': ['a:href', 'a:xlink:href'],
  'local-link': ['a:href', 'a:xlink:href'],
  visited: ['a:href', 'a:xlink:href'],
  // a `<select>`'s picker open or shut is told as a change of this
  // attribute nothing has (`useForms`'s `pickerChanged`), and whether it is
  // a drop-down box at all by the two it is read from
  open: ['a:open', 'a:-rx-picker-open'],
  closed: ['a:open', 'a:-rx-picker-open', 'a:multiple', 'a:size'],
  'popover-open': ['a:popover', 'a:-rx-popover-open'],
  // an interest invoker's, told as changes of attributes nothing has
  'interest-source': ['a:-rx-interest-source'],
  'interest-target': ['a:-rx-interest-target'],
  // what started the navigation going on, which the script engine tells
  // as a change of this attribute nothing has (`navigationSource`)
  'navigation-source': ['a:-rx-navigation-source'],
  // a scroll marker active, or before or after the one that is, which the
  // element view tells as a change of this attribute nothing has
  // (`noteScrollMarkers`)
  'target-current': ['a:-rx-scroll-marker'],
  'target-before': ['a:-rx-scroll-marker'],
  'target-after': ['a:-rx-scroll-marker'],
  // a view transition begun, ended or given other types, which the script
  // engine tells as a change of this attribute nothing has (`vtActive`)
  'active-view-transition': ['a:-rx-view-transition'],
  'active-view-transition-type': ['a:-rx-view-transition'],
  muted: ['a:muted', 'a:-rx-muted'],
  'volume-locked': [],
  playing: ['a:autoplay', 'a:-rx-paused'],
  paused: ['a:autoplay', 'a:-rx-paused'],
  seeking: ['a:-rx-seeking'],
  buffering: ['a:-rx-buffering'],
  stalled: ['a:-rx-stalled'],
  'in-range': RANGE_READS,
  'out-of-range': RANGE_READS,
  // what an element holds, and so where its own later siblings are
  // reached from (`treeChange`), beside where it sits
  empty: ['s', 'h'],
  // and whether it holds text of its own, which a text written on to that
  // was white space alone changes (`'k'`)
  blank: ['s', 'h', 'k'],
  parent: ['s', 'h'],
  // and where it sits from the end, which a child put in at the end of
  // its parent changes for the one that was last (`'e'`)
  'first-child': ['s'],
  'last-child': ['s', 'e'],
  'only-child': ['s', 'e'],
  'first-of-type': ['s'],
  'last-of-type': ['s', 'e'],
  'only-of-type': ['s', 'e'],
  // css-select's own, after jQuery's
  header: [],
  checkbox: ['a:type'],
  file: ['a:type'],
  password: ['a:type'],
  radio: ['a:type'],
  reset: ['a:type'],
  image: ['a:type'],
  submit: ['a:type'],
  button: ['a:type'],
  input: [],
  text: ['a:type'],
};

/** The keys of what an element holds or where it sits among its siblings
 *  (`PSEUDO_READS`, `scanFunctionChanges`), its text among them: a
 *  `:has()` whose argument tests one asks it of elements that stay. */
const SITS_KEYS = new Set(['s', 'h', 'e', 'n', 'k', 't']);

/** The pseudo-classes whose answer for an element is read from elements
 *  around it that no key says: a focus inside it, a slot's assigned
 *  nodes, a radio's group, a direction from its text. */
const READS_AROUND =
  /:(?:focus-within|has-slotted|indeterminate|default|dir|lang|heading)\b/i;

/** The pseudo-classes whose answer an element's descendants take from it —
 *  a fieldset's `disabled`, an editing host's — so a change of what they
 *  read reaches what is in the element too. */
const PSEUDO_INHERITED = new Set([
  'disabled',
  'enabled',
  'read-only',
  'read-write',
]);

/** A selector's keys and where each is tested, as `MutationRules.note`
 *  takes them: at `bits`, or in a `:has()`'s argument, through `anchor`. */
type NoteChange = (
  key: string,
  bits: number,
  anchor: HasAnchor | null,
  /** For a key tested above its rule's subject, what of that subject no
   *  change to the tree can change (`stableCompound`): the elements below
   *  the one changed that the rule can style. Absent, or '', for any. For
   *  a sibling combinator (`'+'`, `'~'`), that of the compound it leads
   *  to. */
  subject?: string | null,
  /** For a key a pseudo-class tests, what of the compound it is in no
   *  change to the tree can change, the elements around it in an `:is()`
   *  or a `:not()` with it: what the element whose answer to it changes
   *  has to match for the compound to (`MutationRules.tested`). Absent, or
   *  '', for any. For a sibling combinator, that of the compound it
   *  follows. */
  where?: string | null,
  /** And what the pseudo-class tests of that element: what it holds
   *  (`:empty`), or where it sits among its siblings (`:first-child`);
   *  absent for anything else. */
  tests?: Tests,
  /** For one that tests where an element sits, what of the compound a
   *  child or a descendant combinator leads to it from no change to the
   *  tree can change, and that combinator: what is around the element it
   *  sits in has to match. */
  parent?: string | null,
) => void;

/** What a pseudo-class tests of its element (`NoteChange`): what it holds,
 *  or where it sits, and then which way it counts — both ends, for `only`. */
type Tests = 'holds' | 'only' | Counting;

/**
 * Which way a test of where an element sits counts among its siblings, and
 * so which of a holder's children a child coming or going can turn its
 * answer for (`HtmlViewNode`'s `turnedKids`): `first` for the first of
 * them or of its type alone (`:first-child`, `:first-of-type`), and `last`
 * the same from the end; `fromStart` for every one after what came or went
 * (`:nth-child()`, `:nth-of-type()`), and `fromEnd` for every one before it
 * (`:nth-last-child()`, `:nth-last-of-type()`); `any` for every one, where
 * no end says (`sibling-count()`, a rule at a shadow tree's edge).
 */
export type Counting = 'first' | 'last' | 'fromStart' | 'fromEnd' | 'any';

/** The pseudo-classes that test what an element holds, which a change to
 *  what it holds can change the answer to of that element alone. */
const HOLDS_TESTS = new Set(['empty', 'blank', 'parent']);

/** Those that test where an element sits among its siblings, which a
 *  change to what holds it can change the answer to of its siblings, and
 *  which way each counts. `:nth-child()` and its kin are functions
 *  (`scanFunctionChanges`). */
const SITS_TESTS = new Map<string, Tests>([
  ['first-child', 'first'],
  ['last-child', 'last'],
  ['only-child', 'only'],
  ['first-of-type', 'first'],
  ['last-of-type', 'last'],
  ['only-of-type', 'only'],
]);

/**
 * The keys a complex selector tests, each with where (`CHANGES_*`): `at`
 * for its subject compound, or `has` for every compound where the selector
 * is a `:has()`'s argument, which reaches only the elements whose answer
 * to that `:has()` changed whatever compound tests it. `outer` is what the
 * subject's element matches besides, where the selector is an entry of an
 * `:is()` or a `:not()` in a compound (`stableCompound` of it). `subject`
 * is the subject compound's stable part, handed to the keys tested above
 * it, for a rule's own selector; none for one inside a function.
 */
function scanChanges(
  selector: string,
  at: number,
  has: HasAnchor | null,
  note: NoteChange,
  outer = '',
  subject: string | null = null,
  /** Where this is a function's argument above a rule's subject, that
   *  subject's stable part (`scanFunctionChanges`). */
  above: string | null = null,
  /** Where this is a function's argument, what the combinators lead to the
   *  compound it is in from (`NoteChange`'s `parent`): an argument of one
   *  compound tests that compound's element. */
  around: string | null = null,
): void {
  const parts = compoundsOf(selector);
  /** What the descendant and child combinators before a compound lead to
   *  it from, back to the nearest sibling combinator: the stable part of
   *  each compound, `*` for one with none, each with its combinator. */
  let chain = '';
  for (let i = 0; i < parts.length; i += 1) {
    const { text, next } = parts[i];
    const last = i === parts.length - 1;
    const bits = last
      ? at
      : next === '+' || next === '~'
        ? CHANGES_LATER
        : CHANGES_BELOW;
    // a sibling combinator, with what it follows and what it leads to
    if (has === null && (next === '+' || next === '~')) {
      const trail = bothOf(
        i + 1 === parts.length - 1 ? outer : '',
        stableCompound(parts[i + 1].text),
      );
      note(next, bits, null, trail || '*', stableCompound(text) || '*');
    }
    // What the combinators lead to a compound of the rule's own from, with
    // them: all the compounds back to a sibling combinator, where one has a
    // stable part. `.list > :nth-child(2) > :first-child > *` asks of the
    // children of the second child of a `.list`, and read as of any child,
    // every child put in a `<body>` reached all that the `<body>` held.
    if (i > 0) {
      const before = parts[i - 1];
      chain = /[> ]/.test(before.next)
        ? `${chain}${stableCompound(before.text) || '*'}${before.next === '>' ? ' > ' : ' '}`
        : '';
    }
    // — in a function's argument as much: the element of
    // `:not(.menu > .item:first-child)` sits in a `.menu` or its answer
    // stays, and with `.menu >` left out of an argument a webmail page's
    // every child of its `<body>` was one. A `:has()`'s argument asks at
    // its anchor instead.
    const parent =
      has !== null
        ? null
        : /[^*>\s]/.test(chain)
          ? chain
          : parts.length === 1
            ? around
            : null;
    scanCompoundChanges(
      text,
      bits,
      has,
      note,
      last ? outer : '',
      last ? above : (subject ?? above),
      parent,
    );
  }
}

/** The keys one compound tests (`scanChanges`). An attribute selector is a
 *  key of its own (`v:`), whose answer for the values an attribute had and
 *  has says whether a change of it is one (`MutationRules.tests`). */
function scanCompoundChanges(
  text: string,
  bits: number,
  has: HasAnchor | null,
  note: NoteChange,
  outer = '',
  subject: string | null = null,
  parent: string | null = null,
): void {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i = escapeEnd(text, i);
    } else if (c === '.' || c === '#') {
      const name = readIdent(text, i + 1);
      note(`${c === '.' ? 'c' : 'i'}:${name.value}`, bits, has, subject);
      i = Math.max(name.end, i + 1);
    } else if (c === '[') {
      const close = bracketEnd(text, i);
      const inside = text.slice(i + 1, close);
      const name = attributeNameOf(inside);
      // one in a namespace, or any, by its local name: the name an attribute
      // is kept under says neither (`MutationRules.tests`)
      const named = attributeBar(inside) > 0 ? `|${name}` : name;
      note(`v:${named}\u0000${text.slice(i, close + 1)}`, bits, has, subject);
      i = close + 1;
    } else if (c === ':' && text[i + 1] === ':') {
      // a pseudo-element left in a compound — `::slotted()`, `::part()` —
      // is a shadow tree's, which a document with one restyles whole
      i += 2;
      while (i < text.length && /[\w-]/.test(text[i])) i += 1;
      if (text[i] === '(') i = closeOf(text, i) + 1;
    } else if (c === ':') {
      const fn = FUNCTION_AT.exec(text.slice(i));
      if (fn) {
        const open = i + fn[0].length - 1;
        const close = closeOf(text, open);
        scanFunctionChanges(
          fn[1].toLowerCase(),
          text.slice(open + 1, close),
          bothOf(outer, stableCompound(text)),
          bits,
          has,
          note,
          parent,
          subject,
        );
        i = close + 1;
        continue;
      }
      const m = /^:([\w-]+)/.exec(text.slice(i));
      const name = (m?.[1] ?? '').toLowerCase();
      const reads = PSEUDO_READS[name] ?? [];
      // What is inside the element takes the answer too, and in a
      // `:has()`'s argument so does the element whose answer it changes,
      // which is inside it too: no attribute one of these reads is a
      // style-only one, and a change of any other restyles its element
      // and everything in it (`HtmlViewNode._scopeOf`).
      const inherited = has === null && PSEUDO_INHERITED.has(name);
      const tests: Tests | undefined = HOLDS_TESTS.has(name)
        ? 'holds'
        : SITS_TESTS.get(name);
      for (const key of reads) {
        note(
          key,
          inherited ? bits | CHANGES_BELOW : bits,
          has,
          inherited ? null : subject,
          bothOf(outer, stableCompound(text)),
          tests,
          parent,
        );
      }
      i += m ? m[0].length : 1;
    } else {
      // a type, `*`, or what is between: no change to the DOM can make an
      // element another type
      i += 1;
    }
  }
}

/** The keys a functional pseudo-class tests (`scanCompoundChanges`), in a
 *  compound whose element matches `stable` (`stableCompound`). */
function scanFunctionChanges(
  name: string,
  arg: string,
  stable: string,
  bits: number,
  has: HasAnchor | null,
  note: NoteChange,
  /** What a child combinator leads to the compound from, in a rule's own
   *  selector (`NoteChange`'s `parent`). */
  parent: string | null = null,
  /** The stable part of the subject of the rule, where the compound is
   *  above it in the rule's own selector (`scanChanges`). */
  subject: string | null = null,
): void {
  if (name === 'has') {
    // a `:has()` inside another's argument: the outer one's element is the
    // one whose answer changes with the inner one's, and is around it
    for (const entry of selectorsOf(arg)) {
      // one that starts at a sibling asks what is after its element
      const sibling = /^\s*[+~]/.test(entry);
      const anchored =
        has ?? anchorOf(stable, bits, false, childLevels(entry), subject);
      const at = sibling ? withSiblings(anchored) : anchored;
      const relative = entry.replace(/^\s*[>+~]\s*/, '');
      const parts = compoundsOf(relative);
      // And what an element holds is what a `:has()` asks — any of it,
      // where the argument reads where an element sits or what it holds
      // (`'s'`). One that reads neither, only each element's own name and
      // attributes down a line of descendants, answers otherwise for a
      // child put in or taken out only where what came or went holds an
      // element its subject can be: no element that stays gains or loses
      // an ancestor, and what it is matched on is its own (`'g'`).
      // joshwcomeau.com's `html:has([data-disable-document-scroll=true])`
      // put the root among what every sparkle its like button made
      // reached, which built the whole document three times a second.
      let sits =
        sibling ||
        !parts.length ||
        READS_AROUND.test(relative) ||
        parts.some(({ next }) => next === '+' || next === '~');
      // and whether a text put in or changed can change its answer, which
      // is what it holds or says, or a direction it gives: not where an
      // element sits, nor a focus or a radio's group, which a character
      // typed into a code demo changed none of — every `.group:has(:checked)`
      // of tailwindcss.com's rules put the group and all it holds among
      // the elements each one reached (`'x'`, `TreeReach.anchors`)
      let textual = !parts.length || /:dir\b/i.test(relative);
      scanChanges(relative, bits, at, (key, b, anchor, subject) => {
        if (SITS_KEYS.has(key)) sits = true;
        if (key === 'h' || key === 't' || key === 'k') textual = true;
        note(key, b, anchor, subject);
      });
      if (sits) {
        note('s', bits, at);
        if (textual) note('x', bits, at);
      } else {
        const subject = stableCompound(parts[parts.length - 1].text);
        note('g', bits, at, subject || '*');
      }
    }
  } else if (MATCHES_ANY.test(name)) {
    // the element it is written on, as the compound it is in — whose
    // element the subject of each entry is, so a `:has()` there is that
    // element's: `.b:not(:has(> .c))`'s is a `.b`
    for (const entry of selectorsOf(arg)) {
      if (has && readsApart(entry, has.siblings)) {
        scanChanges(entry, CHANGES_ANYWHERE, ANYWHERE_ANCHOR, note);
      } else {
        // `.menu > :not(:first-child)` asks it of a `.menu`'s children
        scanChanges(entry, bits, has, note, stable, null, subject, parent);
      }
    }
  } else if (name === 'lang' || name === 'dir') {
    // what the nearest element up that says one says: a change to one
    // reaches what is in it, and in a `:has()`'s argument the element
    // whose answer it changes is in it, as for `PSEUDO_INHERITED` — but
    // only what the rule can style of that (`subject`, or the compound
    // where this is its subject). A mail page's one `.item:dir(rtl) .mark`
    // had every row of its list restyled for each page of rows put in,
    // whose checkboxes tell the list `-rx-form` (`controlsReached`)
    const keys = name === 'lang' ? ['a:lang', 'a:xml:lang'] : DIR_READS;
    for (const key of keys) {
      note(key, has ? bits : bits | CHANGES_BELOW, has, subject ?? stable);
    }
  } else if (name === 'heading') {
    // a heading's level, from the `headingoffset` of it and of each
    // element up its parents and hosts to a `headingreset` (`headingLevel`),
    // which reaches what is in it as a language does
    for (const key of ['a:headingoffset', 'a:headingreset']) {
      note(key, has ? bits : bits | CHANGES_BELOW, has, subject ?? stable);
    }
  } else if (
    name === '-rx-scroll-marker' ||
    name === '-rx-scroll-marker-group'
  ) {
    // a `::scroll-marker`'s state, told as a change of this attribute
    // nothing has (`noteScrollMarkers`)
    note('a:-rx-scroll-marker', bits, has, subject, stable, undefined, parent);
  } else if (name === '-rx-scroll-button') {
    // a `::scroll-button()` enabled or disabled, told as a change of this
    // attribute nothing has (`setScrollButtonsEnabled`)
    note('a:-rx-scroll-buttons', bits, has, subject, stable, undefined, parent);
  } else if (name === 'state') {
    // a custom element's own states, told as a change of this attribute
    // nothing has (`DomHost`'s `customStates`)
    note('a:-rx-state', bits, has, subject, stable, undefined, parent);
  } else if (/^nth-(?:last-)?(?:child|of-type)$/.test(name)) {
    // what in the element the rule can style, as for `:first-child` and
    // its kin (`scanCompoundChanges`): `.list:nth-child(2) .label` reached
    // all of each child of what a child came into or went from
    const fromEnd = name.startsWith('nth-last-');
    const counting = fromEnd ? 'fromEnd' : 'fromStart';
    note('s', bits, has, subject, stable, counting, parent);
    // counted from the end: every child's place, where one is put in at it
    if (fromEnd) note('n', bits, has, subject, stable);
    // `of S`: what S tests decides where an element's siblings count it
    const of = /\bof\b/i.exec(arg);
    if (of) {
      const list = arg.slice(of.index + 2);
      for (const entry of selectorsOf(list)) {
        scanChanges(entry, CHANGES_ANYWHERE, ANYWHERE_ANCHOR, note);
      }
    }
  } else if (name === 'contains' || name === 'icontains') {
    // the text of everything in the element: the element's own, and that
    // of every element around it, as a `:has()` asks
    if (has) note('t', bits, has);
    else {
      note('t', bits, null);
      note('t', bits, anchorOf(stable, bits, false));
    }
  }
  // `:host()` and `:host-context()` are a shadow tree's, which a document
  // with one restyles whole; any other css-select refuses
}

/** Where the attribute selector opened at `open` closes. */
function bracketEnd(text: string, open: number): number {
  let quote = '';
  for (let i = open + 1; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== '\\') quote = '';
    } else if (c === '\\') i = escapeEnd(text, i) - 1;
    else if (c === '"' || c === "'") quote = c;
    else if (c === ']') return i;
  }
  return text.length;
}

/** The name an attribute selector's body tests, lower-cased as HTML's
 *  attribute names are, and without a namespace: `[xlink|href]` tests
 *  `href`, and `[lang|=en]` tests `lang`. */
function attributeNameOf(body: string): string {
  return asciiLower(attributeNameAsWritten(body));
}

/** `attributeNameOf` as the selector spells it, which is the name
 *  css-select asks an element for. */
function attributeNameAsWritten(body: string): string {
  let name = '';
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '|' && body[i + 1] !== '=') {
      name = '';
      continue;
    }
    if (/[\s=~|^$*\]]/.test(c)) {
      if (name) break;
      continue;
    }
    name += c;
  }
  return name;
}

/** What `:dir()` reads of an element and all around it: a `dir`, what makes
 *  it a telephone number or gives a field with `auto` its text, and a turn
 *  of what an element with `auto` holds (`directionHolder`). */
const DIR_READS: readonly string[] = [
  'a:dir',
  'a:type',
  'a:value',
  'a:-rx-form',
  'a:-rx-dir',
];

/** The white space a `class` lists names between: HTML's, which is ASCII's
 *  — an em space is part of a name, and Acid3 asks for `f\2003g`. */
const CLASS_SPACE = /[\t\n\f\r ]+/;

/** An element's classes as its `class` lists them, split at HTML's white
 *  space. */
function classesOf(value: string | null): string[] {
  return value ? value.split(CLASS_SPACE).filter(Boolean) : [];
}

/** The names a declaration's `attr()`s read, as written: a `var()` or a
 *  namespace's prefix and its bar among them. */
const ATTR_FUNCTION = /\battr\(\s*([^\s,)]+)/gi;

/**
 * Every rule's selector, read for what a change to the DOM can make another
 * answer for (`Cascade.attributeChange`, `treeChange`): by key — `c:` a
 * class, `i:` an id, `a:` an attribute a pseudo-class or an `attr()` reads,
 * `v:` an attribute selector, `s` what an element holds, `t` its text —
 * where it is tested, the `:has()`s whose answer it can change, and the
 * pseudo-elements whose rules test it.
 */
/** A subject into what a key reaches (`MutationRules`): null once one of
 *  its rules reaches everything there, for `whole`. */
function noteReach(
  reach: Map<string, Set<string> | null>,
  key: string,
  subject: string | null | undefined,
  whole: boolean,
): void {
  const kept = reach.get(key);
  if (kept === null) return;
  if (whole) reach.set(key, null);
  else if (kept) kept.add(subject!);
  else reach.set(key, new Set([subject!]));
}

/** The keys a change to the tree reaches (`MutationRules.treePseudo`):
 *  where an element sits, what it holds, its text, a sibling combinator. */
const TREE_KEYS = new Set(['s', 'x', 'h', 'k', 't', 'e', 'n', 'g', '+', '~']);

/** How many sheets a cascade's reading of its rules may hold that its
 *  document no longer has before it reads them afresh (`Cascade`). */
const SHEETS_GONE = 16;

class MutationRules {
  private _bits = new Map<string, number>();
  /** What each key tested above a rule's subject can restyle below the
   *  element it changes: the subjects' stable compounds, or null for all
   *  that is there (`below`). */
  private _below = new Map<string, Set<string> | null>();
  /** And what it can restyle among the element's later siblings, from a
   *  test before a sibling combinator: the same, of what they hold as well
   *  (`later`). */
  private _later = new Map<string, Set<string> | null>();
  /** What a test of what an element holds or where it sits is of
   *  (`tested`), by where it reaches and whom. */
  private _tested = new Map<string, Set<string> | null>();
  private _pseudo = new Map<string, 0 | 1 | 2>();
  private _anchors = new Map<string, Set<HasAnchor>>();
  /** Each attribute's selectors (`v:` keys), by the attribute's name. */
  private _tests = new Map<string, Set<string>>();
  /** One anchor for each compound, place and kind, so that a set of them
   *  holds each once. */
  private _interned = new Map<string, HasAnchor>();
  /** For each anchor of a `:has()` that asks what an element holds only of
   *  the elements its subject can be (`'g'`), those subjects, as stable
   *  compounds (`Cascade.treeChange`). */
  private _held = new Map<HasAnchor, Set<string>>();
  /** Every class's, and every id's, for a change whose old value is not
   *  known: what any class a selector tests can reach. */
  anyClass = 0;
  anyId = 0;
  anyClassPseudo: 0 | 1 | 2 = 0;
  /** Which pseudo-elements' rules can answer otherwise for a change to the
   *  tree: those that test what an element holds or where it sits, that
   *  have a sibling combinator or that have a `:has()`
   *  (`TreeReach.pseudo`). */
  treePseudo: 0 | 1 | 2 = 0;
  anyIdPseudo: 0 | 1 | 2 = 0;
  readonly anyClassAnchors = new Set<HasAnchor>();
  readonly anyIdAnchors = new Set<HasAnchor>();
  /** Every `:has()`'s anchor, for a change to what an element holds, which
   *  any of them may ask of whatever was added or taken away. */
  readonly everyAnchor = new Set<HasAnchor>();
  /** Whether a `:has()` is in any rule, and whether one is where what a
   *  change reaches cannot be said (`ANYWHERE_ANCHOR`). */
  asksHas = false;
  hasAnywhere = false;
  /** Whether a sibling combinator is in a selector outside a `:has()`: a
   *  child added or taken away is another element's earlier sibling. */
  siblings = false;
  /** What of the compounds a `~` follows, and of those it leads to from
   *  each, no change to the tree can change (`stableCompound`): what a
   *  child whose answer changed has to be, and what a later sibling of it,
   *  for that sibling's answer to change with it; `'*'` and null for any
   *  element. And the same of a `+`, whose later sibling is the next. */
  readonly tilde = new Map<string, Set<string> | null>();
  readonly plus = new Map<string, Set<string> | null>();
  /** Whether a rule reaches across a shadow tree's edge (`noteEdge`), so
   *  that what a change reaches below an element is what is below it in
   *  its shadow tree and in its slots too (`HtmlViewNode._scopeOf`). */
  crossesTrees = false;

  /** A rule's selector — its origin's, for a pseudo-element's (`pseudo`
   *  1 for a `::before`'s or an `::after`'s, 2 for any other's) — and the
   *  attributes its declarations read with `attr()`. */
  note(
    selector: string,
    pseudo: 0 | 1 | 2,
    declarations: readonly Declaration[],
  ): void {
    this._scan(selector, pseudo, declarations, 0);
  }

  /**
   * A rule at a shadow tree's edge (`Cascade._addScoped`): a `:host`, a
   * `:host()` or a `:host-context()`, which a tree's rule tests of the host
   * and of what is around it, a `::slotted()`, of what the host's slots
   * are given, and a `::part()`, which a rule outside a tree tests of what
   * is in it. Where each compound is tested is across an edge from where
   * the rule's subject is, so every key it tests is taken to reach the
   * element it is tested of and everything below it, across those edges
   * as well — more than it may, never less — and each function read as
   * the `:is()` its argument is matched as.
   */
  noteEdge(
    selector: string,
    pseudo: 0 | 1 | 2,
    declarations: readonly Declaration[],
  ): void {
    this.crossesTrees = true;
    const read = hostContextAround(selector).replace(
      /::?(?:host|slotted)\(/gi,
      ':is(',
    );
    // a `::part()`'s names are its element's `part`, which no style-only
    // attribute is: a change of it restyles its element and what is in it
    this._scan(
      read.replace(/::part\([^)]*\)/gi, ''),
      pseudo,
      declarations,
      CHANGES_SELF | CHANGES_BELOW,
    );
  }

  /** `note`, every key's bits, and every anchor's place, widened by
   *  `wider`. */
  private _scan(
    selector: string,
    pseudo: 0 | 1 | 2,
    declarations: readonly Declaration[],
    wider: number,
  ): void {
    const note: NoteChange = (
      key,
      narrow,
      anchor,
      subject,
      where,
      tests,
      parent,
    ) => {
      if (pseudo > this.treePseudo && (anchor || TREE_KEYS.has(key))) {
        this.treePseudo = pseudo;
      }
      if (key === '+' || key === '~') {
        this.siblings = true;
        const pairs = key === '~' ? this.tilde : this.plus;
        const lead = wider || !where ? '*' : where;
        const trail = wider || !subject || subject === '*' ? null : subject;
        const trails = pairs.get(lead);
        if (trail === null) pairs.set(lead, null);
        else if (trails === undefined) pairs.set(lead, new Set([trail]));
        else trails?.add(trail);
        return;
      }
      // a rule at a tree's edge reaches past what its selector says, and
      // asks what an element holds of all of it
      if (key === 'g' && wider) key = 's';
      if (key[0] === 'v' && key[1] === ':') {
        const name = key.slice(2, key.indexOf('\u0000'));
        let tests = this._tests.get(name);
        if (!tests) this._tests.set(name, (tests = new Set()));
        tests.add(key);
      }
      const isClass = key[0] === 'c' && key[1] === ':';
      const isId = key[0] === 'i' && key[1] === ':';
      if ((isClass || isId) && !this._named.has(key)) {
        this._named.add(key);
        this._folded = null;
      }
      // in a `:has()`'s argument, a key reaches the elements whose answer
      // to it changed, and where it is in the argument says nothing
      let bits = wider | (anchor ? 0 : narrow);
      if (anchor) {
        this.asksHas = true;
        if (anchor.at & CHANGES_ANYWHERE) {
          this.hasAnywhere = true;
          bits |= CHANGES_ANYWHERE;
        } else {
          const one = this._intern(anchor, wider);
          let set = this._anchors.get(key);
          if (!set) this._anchors.set(key, (set = new Set()));
          set.add(one);
          this.everyAnchor.add(one);
          if (key === 'g') {
            let subjects = this._held.get(one);
            if (!subjects) this._held.set(one, (subjects = new Set()));
            subjects.add(subject || '*');
          }
          if (isClass) this.anyClassAnchors.add(one);
          else if (isId) this.anyIdAnchors.add(one);
        }
      }
      if (bits) this._bits.set(key, (this._bits.get(key) ?? 0) | bits);
      // below the element it changes, a key tested above a subject reaches
      // what the subject can match; a rule at a tree's edge, or one whose
      // subject says nothing stable, reaches everything there
      const whole = !subject || subject === '*' || !!wider || !!anchor;
      if (bits & CHANGES_BELOW) noteReach(this._below, key, subject, whole);
      // and among its later siblings, and in them, from before a `+` or a
      // `~`: `#nav.dark ~ #curtain` is one element, where a class of the
      // local nav on Apple's pages restyled all that came after it
      if (bits & CHANGES_LATER) noteReach(this._later, key, subject, whole);
      // and of what holds what came or went, or of its children, which
      // elements its compound names
      if (key === 's' || key === 'h') {
        this._noteTested(bits, tests, where, parent, !!wider || !!anchor);
      }
      if (isClass) {
        this.anyClass |= bits;
        if (pseudo > this.anyClassPseudo) this.anyClassPseudo = pseudo;
      } else if (isId) {
        this.anyId |= bits;
        if (pseudo > this.anyIdPseudo) this.anyIdPseudo = pseudo;
      }
      if (pseudo > (this._pseudo.get(key) ?? 0)) this._pseudo.set(key, pseudo);
    };
    const parts = compoundsOf(selector);
    const subject =
      parts.length > 1 ? stableCompound(parts[parts.length - 1].text) : null;
    scanChanges(selector, CHANGES_SELF, null, note, '', subject);
    const part = /::part\(/i.test(selector);
    let counted = false;
    for (const declaration of declarations) {
      // a tree-counting function reads where the element sits among its
      // siblings from either end, as `:nth-child()` and `:nth-last-child()`
      // on the subject do — or, in a custom property, where whatever reads
      // it sits, which may be any element (`Cascade._counted`)
      if (!counted && hasTreeCounting(declaration.value)) {
        counted = true;
        const stable = declaration.custom
          ? '*'
          : stableCompound(parts[parts.length - 1].text) || '*';
        // (either end: `sibling-index()` and `sibling-count()`)
        note('s', CHANGES_SELF, null, null, stable, 'any', null);
        note('n', CHANGES_SELF, null, null, stable);
      }
      // and a call's function may read one, by the names the cascade keeps
      // (`_callAttributes`)
      if (DASHED_CALL.test(declaration.value)) note('a:()', CHANGES_SELF, null);
      if (!declaration.value.includes('attr(')) continue;
      for (const m of declaration.value.matchAll(ATTR_FUNCTION)) {
        // a name a `var()` gives, or one in a namespace, which the element
        // holds under a prefix of its own, could be any attribute's
        const name = /[|(]/.test(m[1]) ? '*' : asciiLower(m[1]);
        // and a `::part()` rule's is the host's, whose tree holds the part
        const reach = part ? CHANGES_BELOW : CHANGES_SELF;
        note(`a:${name}`, reach, null);
      }
    }
  }

  /**
   * A test of what an element holds or where it sits, into `tested`: of
   * the holder of what came or went, for one of what an element holds, or
   * of its children, for one of where an element sits, by which way it
   * counts (`Counting`); for the element's own style, or for what is below
   * it. By the compound it is in, and for a child in a rule's subject the
   * one a child combinator leads to it from as well, which the holder has
   * to match; or any, where it says none, is no such test, or is wider
   * than its selector.
   */
  private _noteTested(
    bits: number,
    tests: Tests | undefined,
    where: string | null | undefined,
    parent: string | null | undefined,
    wider: boolean,
  ): void {
    for (const [bit, at] of [
      [CHANGES_SELF, 'self'],
      [CHANGES_BELOW, 'below'],
      [CHANGES_LATER, 'later'],
    ] as const) {
      if (!(bits & bit)) continue;
      if (!tests || wider) {
        this._tested.set(`${at} holder`, null);
        this._tested.set(`${at} any`, null);
        continue;
      }
      const whos =
        tests === 'holds'
          ? (['holder'] as const)
          : tests === 'only'
            ? (['first', 'last'] as const)
            : [tests];
      const named = where && where !== '*' ? where : null;
      // a child a combinator leads to is one of what the compound it leads
      // from names: as a selector of the two, matched of the child.
      // `.group > :first-child .button` and Wikipedia's
      // `table.mw-collapsible :first-child tr` ask nothing of a `<body>`'s
      // children, and every child put in the `<body>` reached all of it
      const from = tests === 'holds' ? null : parent;
      const one = from ? `${from}${named ?? '*'}` : named;
      for (const who of whos) {
        const key = `${at} ${who}`;
        const kept = this._tested.get(key);
        if (kept === null) continue;
        if (!one) this._tested.set(key, null);
        else if (kept) kept.add(one);
        else this._tested.set(key, new Set([one]));
      }
    }
  }

  /** The one anchor like `anchor`, its place widened by `wider`. */
  private _intern(anchor: HasAnchor, wider: number): HasAnchor {
    const at = anchor.at | wider;
    // a rule at a tree's edge reaches past what its subject says
    const subject = wider ? undefined : anchor.subject;
    const id = `${at} ${+anchor.siblings} ${anchor.levels ?? ''} ${anchor.compound}\u0000${subject ?? ''}`;
    let one = this._interned.get(id);
    if (!one) {
      one = { ...anchor, at, subject };
      this._interned.set(id, one);
    }
    return one;
  }

  /** Every class's and id's key noted (`c:`, `i:`), and the same by what
   *  each is folded to ASCII lower case, made as it is first asked for. */
  private _named = new Set<string>();
  private _folded: Map<string, string[]> | null = null;

  /** The class or id keys noted that are `key` as a document in quirks
   *  mode compares them, folded to ASCII lower case: `c:Foo` and `c:FOO`
   *  are both `c:foo` there. */
  folded(key: string): readonly string[] {
    const fold = (k: string): string => k.slice(0, 2) + asciiLower(k.slice(2));
    if (!this._folded) {
      this._folded = new Map();
      for (const named of this._named) {
        const at = fold(named);
        const list = this._folded.get(at);
        if (list) list.push(named);
        else this._folded.set(at, [named]);
      }
    }
    return this._folded.get(fold(key)) ?? [];
  }

  /** Where a key is tested, as `CHANGES_*` bits; 0 for nowhere. */
  bits(key: string): number {
    return this._bits.get(key) ?? 0;
  }

  /** The subjects a key's reach below the element it changes can
   *  restyle, as stable compounds; null for everything there. */
  below(key: string): ReadonlySet<string> | null {
    return this._below.get(key) ?? null;
  }

  /** What a key tested before a sibling combinator can restyle among the
   *  later siblings of the element it changes, and in them, or null for
   *  all that is there. */
  later(key: string): ReadonlySet<string> | null {
    return this._later.get(key) ?? null;
  }

  /**
   * Which elements a test of what an element holds or where it sits can
   * change the answer of, to their own style (`self`), to what is below
   * them (`below`) or to their later siblings (`later`): of the holder of
   * what came or went (`holder`), or of its children, by which way the
   * test counts (`Counting`). Stable compounds, a child's with the one its
   * parent is to match before it; null for any element, and undefined for
   * none.
   */
  tested(
    at: 'self' | 'below' | 'later',
    who: 'holder' | Counting,
  ): ReadonlySet<string> | null | undefined {
    return this._tested.get(`${at} ${who}`);
  }

  /** The anchors of the `:has()`s whose argument tests a key. */
  anchors(key: string): ReadonlySet<HasAnchor> | undefined {
    return this._anchors.get(key);
  }

  /** The anchors a child put in or taken out reaches only where what came
   *  or went holds an element one of its subjects names (`'g'`), with
   *  those subjects — less the ones another `:has()` with the same anchor
   *  asks anything of what an element holds (`'s'`), which it reaches
   *  whatever came. */
  held(): ReadonlyMap<HasAnchor, ReadonlySet<string>> {
    const sits = this._anchors.get('s');
    if (sits) for (const anchor of sits) this._held.delete(anchor);
    return this._held;
  }

  /** The attribute selectors that test an attribute, as `v:` keys. */
  tests(name: string): ReadonlySet<string> | undefined {
    return this._tests.get(name);
  }

  /** Whether any rule reads an attribute: a selector that tests it, an
   *  `attr()` that names it, or one whose name only reading tells. */
  readsAttribute(name: string): boolean {
    const lower = asciiLower(name);
    return (
      this.bits(`a:${lower}`) !== 0 ||
      this.bits('a:*') !== 0 ||
      this._tests.has(name) ||
      this._tests.has(lower) ||
      this.namespacedTests(name) !== undefined
    );
  }

  /** Those that test an attribute of a local name in a namespace, or in
   *  any, whichever prefix the name a change tells is written with. */
  namespacedTests(name: string): ReadonlySet<string> | undefined {
    return this._tests.get(`|${name.slice(name.indexOf(':') + 1)}`);
  }

  /** The pseudo-elements whose rules test a key: 0 none, 1 a `::before`
   *  or an `::after` only, 2 another. */
  pseudo(key: string): 0 | 1 | 2 {
    return this._pseudo.get(key) ?? 0;
  }
}

/**
 * The `:has()`s a change can change the answer to (`Cascade.
 * attributeChange`, `treeChange`), for the elements around it to be asked
 * whether they are one's (`at`), and whether any asks what is after its
 * element (`siblings`), which says which elements those are
 * (`HtmlViewNode`'s `spreadAnchors`). An element is asked only about the
 * anchors its id or one of its classes could match (`anchorKey`), and
 * those that need neither: a treeChange asks every `:has()` in the sheets.
 */
export class ChangeAnchors {
  readonly siblings: boolean;
  /** How far above what changed the elements whose answers it changed can
   *  be: the most of the anchors' `levels`, or Infinity where one has
   *  none. */
  readonly levels: number;
  /** Each anchor's matcher and place, by the id or the class an element
   *  has to have to match it, compiled when an element is first asked
   *  about; null where one cannot be. */
  private _byKey: Map<string, AnchorMatcher[]> | null | undefined = undefined;
  private _rest: AnchorMatcher[] = [];

  constructor(
    private readonly _anchors: readonly HasAnchor[],
    private readonly _compile: (
      anchor: HasAnchor,
    ) => ((el: Element) => boolean) | null,
    private readonly _compileSubject: (
      subject: string,
    ) => ((el: Element) => boolean) | null,
    /** Whether an id and a class are keyed folded to ASCII lower case, as
     *  a document in quirks mode matches them (`RuleIndex.fold`). */
    private readonly _fold = false,
  ) {
    this.siblings = _anchors.some((a) => a.siblings);
    this.levels = Math.max(..._anchors.map((a) => a.levels ?? Infinity));
  }

  /** The places (`CHANGES_*`) of the anchors whose compound `el` matches,
   *  `distance` levels above what changed, or fewer: 0 for none, null
   *  where a compound cannot be asked. `beside` is for an element that is
   *  no ancestor of what changed, an earlier sibling of what is, which
   *  only an anchor that starts at a sibling can answer otherwise for:
   *  Apple's `.section:has(.all-access-pass)` is asked of the sections
   *  around a change for no reason but that a card's `:has(~ .card-control)`
   *  is among the anchors, and every section was built again for it.
   *  What a `:has()` above its rule's subject reaches in `el` is what that
   *  subject names, each into `subjects`, and is no bit: Apple's
   *  `:has(>.caption-primary) .caption` is asked of the `<body>` at every
   *  change to what it holds, and all that is in it was styled again. */
  at(
    el: Element,
    distance = 0,
    beside = false,
    subjects: Set<(el: Element) => boolean> | null = null,
  ): number | null {
    if (this._byKey === undefined) this._prepare();
    const byKey = this._byKey;
    if (!byKey) return null;
    let bits = 0;
    const ask = (list: readonly AnchorMatcher[] | undefined): void => {
      if (!list) return;
      for (const { match, at, levels, siblings, subject } of list) {
        if (beside && !siblings) continue;
        if ((bits | at) === bits || distance > levels) continue;
        const narrowed = subject && subjects && at === CHANGES_BELOW;
        if ((!narrowed || !subjects.has(subject)) && match(el)) {
          if (narrowed) subjects.add(subject);
          else bits |= at;
        }
      }
    };
    const fold = this._fold ? asciiLower : (name: string) => name;
    const id = el.attribs.id;
    if (id) ask(byKey.get(`#${fold(id)}`));
    for (const name of classesOf(classOf(el) ?? null)) {
      ask(byKey.get(`.${fold(name)}`));
    }
    ask(this._rest);
    return bits;
  }

  private _prepare(): void {
    const byKey = new Map<string, AnchorMatcher[]>();
    for (const anchor of this._anchors) {
      const match = this._compile(anchor);
      if (!match) {
        this._byKey = null;
        return;
      }
      const written = anchorKey(anchor.compound);
      const key =
        this._fold && written
          ? written[0] + asciiLower(written.slice(1))
          : written;
      const one = {
        match,
        at: anchor.at,
        levels: anchor.levels ?? Infinity,
        siblings: anchor.siblings,
        subject:
          anchor.subject !== undefined
            ? this._compileSubject(anchor.subject)
            : null,
      };
      if (!key) {
        this._rest.push(one);
        continue;
      }
      let list = byKey.get(key);
      if (!list) byKey.set(key, (list = []));
      list.push(one);
    }
    this._byKey = byKey;
  }
}

interface AnchorMatcher {
  match: (el: Element) => boolean;
  at: number;
  levels: number;
  siblings: boolean;
  /** What it can restyle in its element (`HasAnchor.subject`); null for
   *  all that is there. */
  subject: ((el: Element) => boolean) | null;
}

/** What a change to an element's attribute reaches, from the element
 *  (`Cascade.attributeChange`). */
export interface AttributeReach {
  bits: number;
  pseudo: 0 | 1 | 2;
  anchors: ChangeAnchors | null;
  /** What a reach below the element can restyle there, as one matcher of
   *  the subjects of the rules that test the change; null for everything
   *  there. */
  below: ((el: Element) => boolean) | null;
  /** And among the element's later siblings and what they hold, for a
   *  reach of them. */
  later: ((el: Element) => boolean) | null;
}

/** What a change to what an element holds reaches, from the element
 *  (`Cascade.treeChange`). */
export interface TreeReach {
  bits: number;
  /** Whether what came or went reaches the holder's children and what is
   *  in them, past `bits`: a test of where an element sits that a sibling
   *  combinator follows, which asks how all the children line up. */
  kidsLater: boolean;
  /** Whether it reaches the children after where it came or went and what
   *  is in them: a sibling combinator, which reads an element's earlier
   *  siblings and no later one. */
  followers: boolean;
  /** Which of the children after where it came or went `followers` and
   *  `kidsLater` reach, by what the sibling combinators follow and lead to
   *  (`MutationRules.tilde`, `plus`); null for every one of them, with
   *  what is in them. */
  siblings: SiblingReach | null;
  /** Where `bits` reach the holder and its children themselves, which of
   *  them a test of what an element holds or where it sits in a rule's
   *  subject can change; null for every one. */
  self: TreeTested | null;
  /** Where `bits` reach below: from which of them a test of that above a
   *  subject reaches, and what there it can restyle (`subjects`, null for
   *  anything); null for everything in the holder. */
  below: TreeBelow | null;
  /** Where `kidsLater` reaches from: the children a test of where an
   *  element sits before a sibling combinator is of, by the compound it is
   *  in and which way it counts, so that only those a change can turn it
   *  for are leads whose later siblings it reaches — a row appended to a
   *  list turns nothing for `.list > :first-child ~ .row`, and
   *  `.card:first-child:nth-last-child(2) ~ .card` changes nothing in a
   *  holder of no `.card`. Null where `kidsLater` is not. */
  later: KidTests | null;
  /** Where `bits` reach the holder's own later siblings (`CHANGES_LATER`):
   *  the holders a test of what an element holds before a sibling
   *  combinator is of, by the compound it is in, and what among those
   *  siblings, and in them, its rule's subject names (`subjects`, null for
   *  all of it) — `.cell:not(:empty) ~ .label` reaches nothing past a
   *  `<head>` a script came or went in. Null for every later sibling of
   *  any holder, with what is in them. */
  holderLater: TreeBelow | null;
  anchors: ChangeAnchors | null;
  /** Which pseudo-elements' rules it can change the answer to, which a
   *  restyle compares no style of (`HtmlViewNode._seedsThatMoved`). */
  pseudo: 0 | 1 | 2;
}

/** Which elements a test reaches (`TreeTested`): those a matcher takes,
 *  every one, or none. */
export type Tested = ((el: Element) => boolean) | boolean;

/**
 * `TreeReach.siblings`: what of the compounds the sibling combinators
 * follow (`lead`) and lead to from them (`trail`) no change to the tree
 * can change (`MutationRules.tilde`, `plus`). A `~` reaches the children
 * after one it follows whose answer changed that it leads to from it; a
 * `+`, the child after it, where it leads to that. Apple's forms style
 * `:checked ~ .form-label`, its cards `.headline + *` and its page
 * `#ac-ln-menustate:checked ~ #main`, and a banner put in at the top of a
 * `<body>` restyled all of it.
 */
export interface SiblingReach {
  tilde: readonly SiblingPair[];
  plus: readonly SiblingPair[];
}

export interface SiblingPair {
  lead: Tested;
  trail: Tested;
}

/** `TreeReach.self`: of the holder of what came or went, and of each of its
 *  children, which a test can change the answer for. */
export interface TreeTested {
  holder: Tested;
  kids: KidTests;
}

/** Of a holder's children, which the tests that count each way are of
 *  (`Counting`): the ones to ask of those a change can turn them for. */
export type KidTests = Readonly<Record<Counting, Tested>>;

/** The ways a test counts (`Counting`). */
const COUNTINGS: readonly Counting[] = [
  'first',
  'last',
  'fromStart',
  'fromEnd',
  'any',
];

/** Every child, for any change: a test that could not be read. */
const EVERY_KID: KidTests = {
  first: false,
  last: false,
  fromStart: false,
  fromEnd: false,
  any: true,
};

/** `TreeReach.below`. */
export interface TreeBelow extends TreeTested {
  subjects: ((el: Element) => boolean) | null;
}

/** What children put in at the end of an element reach, from where
 *  (`Cascade.appendChange`). */
export interface AppendReach {
  empty: number;
  blank: number;
  text: number;
  last: number;
  every: number;
  anchors: ChangeAnchors | null;
  /** As `TreeReach.pseudo`. */
  pseudo: 0 | 1 | 2;
}

/** An element of one attribute, under each of `names`, or of none, for an
 *  attribute selector to be asked about (`Cascade._flips`). */
function holding(names: readonly string[], value: string | null): Element {
  const attribs: Record<string, string> = {};
  if (value !== null) for (const name of names) attribs[name] = value;
  return new DomElement('div', attribs);
}

/** An id (`#…`) or a class (`.…`) an element has to have to match a
 *  compound — its id where it names one — or '' where it needs neither. */
function anchorKey(compound: string): string {
  let found = '';
  let i = 0;
  while (i < compound.length) {
    const c = compound[i];
    if (c === '\\') i = escapeEnd(compound, i);
    else if (c === '[') i = bracketEnd(compound, i) + 1;
    else if (c === '(') i = closeOf(compound, i) + 1;
    else if (c === '#' || c === '.') {
      const name = readIdent(compound, i + 1);
      if (name.value && c === '#') return `#${name.value}`;
      if (name.value && !found) found = `.${name.value}`;
      i = Math.max(name.end, i + 1);
    } else i += 1;
  }
  return found;
}

/**
 * The face a style's font-relative units are measured in: its family list,
 * size, weight, slant and width, the five that pick one. A family's faces
 * can be different fonts altogether — a page's `@font-face` rules may set
 * its bold in another file — so an `ex` in bold text is the bold face's,
 * and a `ch` in condensed text is the condensed face's "0".
 */
export interface MetricFace {
  family: string;
  size: number;
  weight: number;
  style: ComputedStyle['fontStyle'];
  stretch: number;
}

/** What a face measures, where the fonts can say: of a text, for a width,
 *  and `cap` for the height of its capitals where it is asked heights. */
export type FaceMetric = (
  face: MetricFace,
  text?: string,
  /** The advance down a vertical line, set upright, its face's `vmtx`
   *  says, where it says one. */
  vertical?: boolean,
) => number | null;

/** What a style's face is read from: a computed style, or the part of one
 *  a declaration's font-relative units are measured against. */
type FaceSource = Pick<
  ComputedStyle,
  'fontFamily' | 'fontSize' | 'fontWeight' | 'fontStyle' | 'fontStretch'
> & {
  /** What the font's size is scaled by, where it is a style's
   *  (`Cascade._adjustFactor`). */
  fontSizeAdjust?: ComputedStyle['fontSizeAdjust'];
};

/** The names `text-orientation` is declared under, read with the face
 *  where a sheet declares a writing mode: what a `ch` is measured as. */
const TEXT_ORIENTATION_NAMES = new Set([
  'text-orientation',
  '-webkit-text-orientation',
  '-epub-text-orientation',
]);

/** …and its line height, for `lh`. */
type LineSource = FaceSource &
  Pick<ComputedStyle, 'lineHeight' | 'lineHeightIsLength'>;

function faceOf(style: FaceSource): MetricFace {
  return {
    family: style.fontFamily,
    size: style.fontSize,
    weight: style.fontWeight,
    style: style.fontStyle,
    stretch: style.fontStretch,
  };
}

function faceKey(style: FaceSource): string {
  return `${style.fontFamily}\u0001${style.fontSize}\u0001${style.fontWeight}\u0001${style.fontStyle}\u0001${style.fontStretch}`;
}

/** What `Cascade._web` holds. */
interface WebColors {
  look: RootLook;
  initial: ComputedStyle;
  systemColors: Map<string, string>;
  sheet: WeakMap<Declaration, Declaration>;
}

function webColorsOf(
  look: RootLook,
  scale: number,
  ua: Stylesheet | undefined,
): WebColors {
  const web: RootLook = {
    ...look,
    ...browserColors(look.colorScheme),
    webColors: true,
  };
  delete web.focusRing;
  // the two sheets are one text but for the colours in it, so a rule and a
  // declaration of one are the other's at the same place
  const sheet = new WeakMap<Declaration, Declaration>();
  const own = ua?.rules ?? [];
  uaStylesheet(web).rules.forEach((rule, i) =>
    rule.declarations.forEach((d, j) => {
      const at = own[i]?.declarations[j];
      if (at && at.value !== d.value) sheet.set(at, d);
    }),
  );
  return {
    look: web,
    initial: initialStyle(web, scale),
    systemColors: systemColorTable(web),
    sheet,
  };
}

/**
 * A cascade over a fixed set of stylesheets. Rebuilt when the sheets change;
 * re-run when the DOM, the viewport band or the pointer state does.
 */
export class Cascade {
  private _index = new RuleIndex();
  /** The media queries over what is no rule of an index here — a
   *  `@keyframes`, a rule at a shadow tree's edge — which a width that
   *  turns one of them changes in ways `crossed` does not look for. Those
   *  that turn on no width a resize moves through are no matter: GitHub
   *  keeps its `@keyframes` under `prefers-reduced-motion`, and every
   *  breakpoint a drag crossed styled the whole page again. */
  private _mediaOutsideRules: MediaCondition[][][] = [];
  /** …and those over a `@keyframes`, read from the sheets by each cascade. */
  private _keyframeMedia: MediaCondition[][][] = [];
  /** The rules for pseudo-elements, kept apart: they never style the
   *  element itself, and a document with none of them asks nothing. */
  private _pseudo: Record<PseudoElement, RuleIndex> = {
    before: new RuleIndex(true),
    after: new RuleIndex(true),
    'first-letter': new RuleIndex(true),
    'first-line': new RuleIndex(true),
    marker: new RuleIndex(true),
    selection: new RuleIndex(true),
    placeholder: new RuleIndex(true),
    scrollbar: new RuleIndex(true),
    'slider-thumb': new RuleIndex(true),
    'slider-track': new RuleIndex(true),
    'spin-button': new RuleIndex(true),
    'file-selector-button': new RuleIndex(true),
    backdrop: new RuleIndex(true),
    cue: new RuleIndex(true),
    'cue-node': new RuleIndex(true),
    'scroll-marker': new RuleIndex(true),
    'column-marker': new RuleIndex(true),
    'scroll-marker-group': new RuleIndex(true),
    'scroll-button-block-start': new RuleIndex(true),
    'scroll-button-inline-start': new RuleIndex(true),
    'scroll-button-inline-end': new RuleIndex(true),
    'scroll-button-block-end': new RuleIndex(true),
    'details-content': new RuleIndex(true),
    checkmark: new RuleIndex(true),
    'picker-icon': new RuleIndex(true),
    picker: new RuleIndex(true),
    column: new RuleIndex(true),
    'before-marker': new RuleIndex(true),
    'after-marker': new RuleIndex(true),
    'details-content-before': new RuleIndex(true),
    'details-content-after': new RuleIndex(true),
    'details-content-first-letter': new RuleIndex(true),
    'details-content-first-line': new RuleIndex(true),
    'picker-before': new RuleIndex(true),
    'picker-after': new RuleIndex(true),
    'picker-first-letter': new RuleIndex(true),
    'picker-first-line': new RuleIndex(true),
    'picker-backdrop': new RuleIndex(true),
  };
  /** The rules for each custom highlight's `::highlight()`, by its name
   *  (CSS Highlight API 1, 3): a document with none asks nothing. */
  private _highlights = new Map<string, RuleIndex>();
  /** The rules for a view transition's pseudo-elements, by their
   *  originating element, each part's own (`TRANSITION_PARTS`). */
  private _transitionRules = new RuleIndex(true);
  /** The rules under `@starting-style` (CSS Transitions 2, 3.1), an
   *  element's own, its `::before`'s and `::after`'s, its `::backdrop`'s
   *  and a customizable select's `::picker(select)`'s, asked only for a
   *  starting style (`_startingStyle`): no other style reads them. */
  private _starting = {
    '': new RuleIndex(),
    before: new RuleIndex(true),
    after: new RuleIndex(true),
    backdrop: new RuleIndex(true),
    picker: new RuleIndex(true),
  };
  /** The `@keyframes` a view transition under way makes, each group's
   *  from where its element was to where it is (CSS View Transitions 1,
   *  7.8), found before any sheet's. */
  transitionKeyframes: ReadonlyMap<string, KeyframesRule> | null = null;
  /** The elements a view transition was started on (CSS View Transitions
   *  2, 2.2.1, step 5): each has layout containment and
   *  `view-transition-scope: all` for the transition's length, over what its
   *  rules give it, and a style of its own. */
  transitionScopes: ReadonlyMap<
    Element,
    { width: number; height: number } | null
  > | null = null;
  /** The author's rules that could style a shape in a drawing: the ones
   *  that declare a property a shape has (`shapes.ts`) and whose subject
   *  is no element of HTML's alone. They are in `_index` too, for the
   *  elements that have boxes; these are asked of the ones in an inline
   *  `<svg>`, which have none (`shapeStyles`). */
  private _shapes = new RuleIndex();
  /** The rules that give a drawing's elements nothing but geometry
   *  (`GEOMETRY_OF`): a framework's `width` and `height`, asked only of the
   *  elements a geometry property applies to (`shapeStyles`), where filed
   *  with the paint properties every element of every drawing asked them. */
  private _geometryQueue: [
    StyleRule,
    ReturnType<typeof rightmostKey>,
    number,
    ((host: Element) => boolean) | null,
  ][] = [];
  /** `_geometryQueue` filed, made the first time a drawing asks: a page
   *  with no inline drawing never files them. */
  private _geometryIndex: RuleIndex | null = null;
  private _geometryHover = false;
  /** The rules that set a custom property, which a drawing's element that
   *  reads one is asked (`_ruleCustoms`), filed the first time one is. */
  private _customQueue: [
    StyleRule,
    ReturnType<typeof rightmostKey>,
    number,
    ((host: Element) => boolean) | null,
  ][] = [];
  private _customIndex: RuleIndex | null = null;
  /** Whether a rule that gives a drawing's elements something reads a
   *  custom property. */
  private _shapesReadVars = false;
  private _shapeNeeds: ShapeNeeds | null = null;
  private _adapter!: CssSelectAdapter;
  /** The rules of the indexes by id, for `matchedRules`, made once asked. */
  private _rulesById: Map<number, IndexedRule> | null = null;
  /** The sheets it was made from, the document's and the shadow trees',
   *  for what a developer's tools ask of them… */
  private readonly _sheets: readonly Stylesheet[];
  /** …and where each rule of them came from, made once asked. */
  private _sourceOf: Map<StyleRule, SheetSource> | null = null;
  /**
   * The tree a `<use>`'s copy is in, for `_copyAdapter`: the element it is
   * a copy of, which is its top (`ShapeStyles.used`). A copy is its own
   * tree, a shadow tree of the `<use>`'s (SVG 2, 5.5.1), so a selector is
   * matched against its original with nothing above that element and
   * nothing beside it — the top of a copy is its tree's first child and
   * its last, whichever of its parent's it is. Its top is hovered and
   * active as its `<use>` is (`_copyHovered`), and nothing deeper in it is
   * said to be: a hit test finds the `<use>` and not what of it.
   */
  private _copyTop: Element | null = null;
  private _copyHovered = false;
  private _copyActive = false;
  private _copyAdapter!: CssSelectAdapter;
  /** What the selectors that test the pointer, and the ones that test the
   *  focus, say of the elements a change of it reaches. */
  private _hoverRules = new StateRules(HOVER_STATE);
  private _focusRules = new StateRules(FOCUS_STATE);
  /** …and the ones that test what a change to the DOM can change
   *  (`attributeChange`, `treeChange`). */
  private _changeRules = new MutationRules();
  /** The sheets those three have read. */
  private _noted = new Set<Stylesheet>();
  /** The sheets whose rules are in the indexes, by the tree they are filed
   *  under (`_stillHolds`). */
  private _filed = new Map<Stylesheet, TreeRules>();
  /** The rules filed by this cascade, in `_index` and `_pseudo`: all of
   *  them, or those it added to the indexes it took over (`addedReach`). */
  private _latest: IndexedRule[] = [];
  /** Each rule of the indexes made from a sheet's under another selector,
   *  followed by the sheet's: its place in the cascade is the sheet's rule's,
   *  which a sheet put in before it moves (`_takeOver`). */
  private _restated: StyleRule[] = [];
  /** The cascade in force, which the matchers ask for the pointer, the focus
   *  and the target: one is compiled once, and may outlive the cascade it
   *  was compiled for (`_takeOver`). */
  private _current: { cascade: Cascade } = { cascade: this };
  /** What `attributeChange` asks: each attribute selector compiled alone
   *  (`_flips`), each anchor's compound, and each set of anchors as one. */
  private _attributeTests = new Map<
    string,
    ((el: Element) => boolean) | null
  >();
  private _anchorMatchers = new Map<
    HasAnchor,
    ((el: Element) => boolean) | null
  >();
  private _anchorSets = new WeakMap<ReadonlySet<HasAnchor>, ChangeAnchors>();
  private _pointer: PointerState = NO_POINTER;
  private _focus: FocusState = NO_FOCUS;
  private _target: Element | null = null;
  readonly initial: ComputedStyle;
  readonly look: RootLook;
  /** The scheme the document is told the reader prefers, which its media
   *  queries and a `color-scheme` naming both are answered by
   *  (`RootLook.preferredScheme`). */
  get preferredScheme(): 'light' | 'dark' {
    return this.look.preferredScheme ?? this.look.colorScheme;
  }
  /** Viewport width the media queries were evaluated at, in device pixels
   *  like every other length here. A move of either moves
   *  `highlightGeneration`: a custom highlight's style is worked out as it
   *  is painted, and a `vw` or a `cqw` with no container in it is the
   *  viewport's, which kept it at the size it had. */
  get viewportWidth(): number {
    return this._viewportWidth;
  }
  set viewportWidth(width: number) {
    if (width === this._viewportWidth) return;
    this._viewportWidth = width;
    this.highlightGeneration += 1;
    this._reregister();
  }
  get viewportHeight(): number {
    return this._viewportHeight;
  }
  set viewportHeight(height: number) {
    if (height === this._viewportHeight) return;
    this._viewportHeight = height;
    this.highlightGeneration += 1;
    this._reregister();
  }
  private _viewportWidth = 0;
  private _viewportHeight = 0;
  /** The room the viewport's classic scrollbars always take, whatever the
   *  document comes to (`viewportReserve`): what a `vw` and a `vh` are of
   *  less, where a media query is asked of all of the viewport (CSS Values
   *  4, 6.1.2). */
  get reserved(): { width: number; height: number } {
    return this._reserved;
  }
  set reserved(room: { width: number; height: number }) {
    const was = this._reserved;
    if (room.width === was.width && room.height === was.height) return;
    this._reserved = room;
    this.highlightGeneration += 1;
    this._reregister();
  }
  private _reserved = { width: 0, height: 0 };
  /** What `100vw` and `100vh` come to, in device pixels. */
  get unitWidth(): number {
    return Math.max(0, this._viewportWidth - this._reserved.width);
  }
  get unitHeight(): number {
    return Math.max(0, this._viewportHeight - this._reserved.height);
  }
  /** Whether the desktop has asked for less motion, which
   *  `prefers-reduced-motion` is answered from: set before a restyle, as
   *  the viewport is, so a change of it restyles over the sheets as they
   *  were parsed. */
  reader: boolean | ReaderPreferences = false;
  /** Whether the host runs the document's scripts: what a `scripting`
   *  media query is answered from (`<Html scripting>`). */
  scripting = false;
  /** Whether a `<canvas content="drawable">` lays its children out for a
   *  script to draw (`HtmlScripts.htmlInCanvas`). */
  canvasContent = false;
  /** The screen's size in CSS pixels, which `device-width` and its kin are
   *  answered from: the page's viewport for a frame's document, and null
   *  for a page's, whose screen is its own viewport. */
  screen: { width: number; height: number } | null = null;
  /** The display's shape — its posture and the viewport's segments — which
   *  `device-posture`, the segment media features and the
   *  `viewport-segment-*` environment variables are answered from; null
   *  for a continuous screen of one segment, and for a frame's document,
   *  which is told nothing of the display (CSS Viewport Segments 1, 6).
   *  Worked out from `displaySource` at the viewport's size. */
  get display(): DisplayShape | null {
    return this._displayAt(this.viewportWidth, this.viewportHeight);
  }
  /** What the host says of the display (`<Html foldingScreen>`): set before a
   *  restyle, as `screen` is. */
  displaySource: HtmlDisplay | null = null;
  private _displayMade: {
    source: HtmlDisplay;
    width: number;
    height: number;
    scale: number;
    shape: DisplayShape;
    key: string;
  } | null = null;
  /** The display's shape over a viewport of a size in device pixels. */
  private _displayAt(width: number, height: number): DisplayShape | null {
    const source = this.displaySource;
    if (!source) return null;
    const made = this._displayMade;
    if (
      made?.source === source &&
      made.width === width &&
      made.height === height &&
      made.scale === this.scale
    ) {
      return made.shape;
    }
    const shape = displayShape(source, width / this.scale, height / this.scale);
    this._displayMade = {
      source,
      width,
      height,
      scale: this.scale,
      shape,
      key: displayKey(shape),
    };
    return shape;
  }
  private get _displayKey(): string {
    return this.display ? this._displayMade!.key : '';
  }
  /** What the document's Content Security Policy says of a `style`
   *  attribute (`style-src-attr`), where its host holds one: set before a
   *  restyle, as `scripting` is. */
  styleGate: StyleGate | null = null;
  /** Device pixels per CSS pixel. Every computed length is device; a
   *  `@media` width is the one CSS-pixel comparison left, and it divides. */
  readonly scale: number;
  /** Every width at which some `@media` rule changes its mind, in CSS
   *  pixels — the unit the author wrote them in. */
  readonly breakpoints: number[];
  /** The styles a tree's `@counter-style` rules come to where the media in
   *  force are `key`'s, by its root, null for the document's
   *  (`_countersIn`). */
  private _counterStyles = new Map<
    ShadowRoot | null,
    {
      key: string;
      rules: readonly CounterRule[];
      outer: CounterStyles | null;
      styles: CounterStyles;
    }
  >();
  /** Whether a shadow tree has a `@counter-style` rule. */
  private _treeCounters = false;
  /** The sheets' `@font-palette-values` rules, in order (`fontPaletteOf`). */
  private _paletteRules: {
    name: string;
    families: string[];
    palette: FontPalette;
    media: MediaCondition[][] | null;
    layer: readonly number[] | null;
  }[] = [];
  /** What the sheets' `@font-feature-values` rules give each family's
   *  names, null where they have none (`settleAlternates`). */
  featureValues: FeatureValues | null = null;
  /** The document's rules: its elements', and the ones of its tree's
   *  edges (`TreeRules`) — its `::part()` rules — and its `@keyframes`,
   *  by name, in document order: which one a name finds turns on the
   *  media in force (`keyframes`). */
  private _document: TreeRules = newTreeRules(0);
  private _docInfo: TreeInfo = { root: null, depth: 0, rules: this._document };
  /** Each set of shadow trees' rules, by how their sheets read
   *  (`ShadowSheets.key`), and the trees bound to each (`bindShadows`). */
  private _byKey = new Map<string, TreeRules>();
  private _nextTree = 1;
  private _bound = new Map<ShadowRoot, TreeRules>();
  /** The elements that hold each shadow tree's sheets, in order, a null
   *  for one it adopted (`bindShadows`): where an implicit `@scope` of a
   *  parse trees share finds its root in each. */
  private _owners: ReadonlyMap<ShadowRoot, readonly (Element | null)[]> =
    new Map();
  /** What is known of each shadow tree (`_rootInfo`), and of the tree each
   *  element is in, for a build (`_treeInfo`). */
  private _roots = new Map<ShadowRoot, TreeInfo>();
  private _trees = new WeakMap<Element, TreeInfo>();
  private _treesAt = -1;
  /** Whether there is a shadow tree to tell an element's from the
   *  document's: where there is none, nothing asks which tree an element
   *  is in, and a document styles as it did before there were any. */
  private _scoped = false;
  /** Whether a rule says something across a shadow tree's edge — `:host`,
   *  `::slotted()`, `::part()` — which the change index does not hold, so
   *  what a change reaches cannot be said (`attributeChange`). */
  /** The ids of the rules of the trees' edges in a sharing key, below
   *  every index's. */
  private _scopedId = -1;
  /** The pseudo-elements a rule of a tree's edge is for. */
  private _scopedPseudos = new Set<PseudoTarget>();
  /** Whether any tree has a `@keyframes`. */
  private _anyKeyframes = false;
  /** Whether a sheet declares a `@keyframes`. */
  get hasKeyframes(): boolean {
    return this._anyKeyframes;
  }
  /** The style an element has in the document as it is drawn, or a
   *  pseudo-element's (`pseudo`, '' for the element's own): what a
   *  transition starts from (`AnimationTimeline.transition`). Null where it
   *  has none, which starts none. */
  previous:
    | ((
        el: Element,
        pseudo: string,
      ) => ComputedStyle | typeof UNRENDERED | null)
    | null = null;
  /** Set while a style is worked out that is not rendered — one of what a
   *  `display: none` element holds, for a page's `getComputedStyle` — which
   *  takes no starting style, as it starts no transition. */
  unrendered = false;

  /** The document's timeline, where its animations run, and the time on
   *  it the styles are computed at; null where none runs, and a document
   *  is drawn as it stands once each has run (`restingFrames`). */
  timeline: AnimationTimeline | null = null;
  /** The clock the animations of a drawing's elements run on, which the
   *  document's timeline does not reach (`shapeStyles`); none, and they
   *  are not run. */
  shapeAnimations: ShapeAnimations | null = null;
  /** The animations the page's scripts made (`Element.animate()`), which
   *  run on `timeline`'s clock where it is given and are drawn at rest
   *  where it is not, as a CSS animation is. */
  scripts: ScriptAnimations | null = null;

  /** A face's x-height, for `ex`, where the fonts can say. */
  private _xHeightOf: FaceMetric | null;
  private _xHeights = new Map<string, number>();
  private _capHeights = new Map<string, number>();
  /** The advance of a face's "0", for `ch`, likewise. */
  private _zeroWidthOf: FaceMetric | null;
  private _zeroWidths = new Map<string, number>();
  private _waterWidths = new Map<string, number>();
  private _downAdvances = new Map<string, number>();
  /** A face's own line height, for `lh` where `line-height` is `normal`,
   *  likewise. */
  private _normalLineOf: FaceMetric | null;
  private _normalLines = new Map<string, number>();
  /** Whether any declaration sets a custom property or reads one: without
   *  one, no element's style asks about them. */
  private _vars = false;
  /**
   * Whether a style holds a length in a unit of the viewport's width —
   * `vw`, `vmin`, `vmax` — or of its height, `vh` and the same two: a style
   * holds such a length as a number, so it is computed again when that
   * side of the viewport moves (`HtmlViewNode._update`). Or whether a
   * `@media` rule tests the viewport's height or its aspect ratio, which a
   * resize that crosses no breakpoint changes too.
   *
   * A length is noted as it is resolved (`_viewportRead`), for the styles
   * computed since a build styled every element (`beginSharing`), and not
   * as a sheet mentions one: Wikipedia's skin has a `75vw` under a class
   * its pages are not served with, and noted from the sheet, every pixel of
   * a resize styled the whole article again and built its boxes again.
   */
  get readsViewportWidth(): boolean {
    return this._queriesWidth || this._heldWidth || this._mediaWidth;
  }
  get readsViewportHeight(): boolean {
    return this._queriesHeight || this._heldHeight || this._mediaHeight;
  }
  /**
   * Whether what reads that side of the viewport is something no style
   * holds and no media band says — a container query's length in a
   * viewport unit — so that a move of it can change what any element
   * matches, and every style is computed again. Where it is not, the
   * styles to compute again are those that hold a length of it
   * (`viewportReaders`), and the rules a `@media` on the height or the
   * aspect ratio turns on or off (`mediaBand`, `crossed`).
   */
  get queriesViewportWidth(): boolean {
    return this._queriesWidth;
  }
  get queriesViewportHeight(): boolean {
    return this._queriesHeight;
  }
  private _queriesWidth = false;
  private _queriesHeight = false;
  /** Whether a `@media` rule tests the viewport's height, or its aspect
   *  ratio, which its width moves too: the conditions that do
   *  (`Stylesheet.sized`). */
  private _mediaWidth = false;
  private _mediaHeight = false;
  private _sized: MediaCondition[] = [];
  private _heldWidth = false;
  private _heldHeight = false;
  /** The sides of the viewport read since the style being computed began
   *  (`_computeStyle`): `VIEWPORT_WIDTH`, `VIEWPORT_HEIGHT`. */
  private _sidesRead = 0;
  /** The elements one of whose pseudo-elements' styles held a length of
   *  the viewport, with the sides: a style kept for a pseudo-element is
   *  kept by its element's (`pseudoStyleFor`), so the element is what is
   *  styled again. */
  private _pseudoSides = new Map<Element, number>();
  /** What of the root element's font the document reads (`ROOT_FONT_SIZE`,
   *  `ROOT_LINE_HEIGHT`): a length in `rem` or `rlh`, in a style or in what
   *  a container query compares (`remRead`, `rlhRead`) — and whether this
   *  build found what it reads moved: then no style is kept, since one far
   *  from the root reads it. */
  private _rootRead = 0;
  private _rootMoved = false;
  /** What of the root's the style being computed read (`_computeStyle`),
   *  noted on it (`ROOT_READS`), as `_sidesRead` is. */
  private _rootBits = 0;
  /** The elements one of whose pseudo-elements' styles read the root's
   *  font, and those a container query of whose compared a length that
   *  does, with what each read: what is styled again when it moves
   *  (`rootReaders`), the element being what keeps both. */
  private _pseudoRoot = new Map<Element, number>();
  private _queryRoot = new Map<Element, number>();
  private _remRead = (): void => {
    this._rootRead |= ROOT_FONT_SIZE;
    this._rootBits |= ROOT_FONT_SIZE;
  };
  /** A length read from the root's face, noted as such (`ROOT_FACE`). */
  private _rootFace(length: number): number {
    this._rootRead |= ROOT_FACE;
    this._rootBits |= ROOT_FACE;
    return length;
  }
  private _rlhRead(): void {
    this._rootRead |= ROOT_LINE_HEIGHT;
    this._rootBits |= ROOT_LINE_HEIGHT;
  }
  /** Whether a length in the style being computed was read from a face
   *  (`FACE_READS`), as `_sidesRead` is. */
  private _faceRead = false;
  private _viewportRead = (unit: 'vw' | 'vh' | 'vmin' | 'vmax'): void => {
    if (unit !== 'vh') {
      this._heldWidth = true;
      this._sidesRead |= VIEWPORT_WIDTH;
    }
    if (unit !== 'vw') {
      this._heldHeight = true;
      this._sidesRead |= VIEWPORT_HEIGHT;
    }
  };
  /** A viewport unit in a container query's length: read as rules are
   *  matched, before any style is, so one that moves can change what any
   *  element matches (`queriesViewportWidth`). */
  private _queryViewportRead = (unit: 'vw' | 'vh' | 'vmin' | 'vmax'): void => {
    if (unit !== 'vh') this._queriesWidth = true;
    if (unit !== 'vw') this._queriesHeight = true;
  };

  /**
   * The elements whose styles hold a length of a side of the viewport in
   * `sides`, among `styles` — a build's — with the elements whose
   * pseudo-elements' do: what a move of that side changes, where nothing
   * else reads it (`queriesViewportWidth`). An element under one is
   * computed again only where its parent's style came out other than it
   * was (`KeptStyles.follow`), as a font size of `2vw` hands on. Python's
   * documentation sets a `vw` on a few elements, and each pixel of a drag
   * styled all 19,680 of them again, 46% of a frame.
   */
  /** Whether a style holds a length of a side of the viewport in `sides`:
   *  the root box's, which belongs to no element and is computed again in
   *  every build. */
  holdsViewport(style: ComputedStyle, sides: number): boolean {
    return ((VIEWPORT_SIDES.get(style) ?? 0) & sides) !== 0;
  }

  /** That an element keeps the style it had, which the one just worked out
   *  for it came to as well, whatever that one read: `height: 260px` made
   *  `100vh` in a viewport 260 tall is the same style, and follows the
   *  viewport from then on. */
  keepsReads(style: ComputedStyle, made: ComputedStyle): void {
    if (style === made) return;
    for (const notes of [VIEWPORT_SIDES, ROOT_READS]) {
      const read = notes.get(made);
      if (read) notes.set(style, (notes.get(style) ?? 0) | read);
    }
    if (FACE_READS.has(made)) FACE_READS.add(style);
  }

  /** Whether a pseudo-element's style holds a length of those sides of
   *  the viewport (`_pseudoSides`), which its element's restyle in place
   *  does not make again. */
  pseudoReadsViewport(sides: number): boolean {
    for (const read of this._pseudoSides.values())
      if (read & sides) return true;
    return false;
  }

  viewportReaders(
    styles: ReadonlyMap<Element, { style: ComputedStyle }>,
    sides: number,
  ): Set<Element> {
    const readers = new Set<Element>();
    for (const [el, { style }] of styles) {
      if ((VIEWPORT_SIDES.get(style) ?? 0) & sides) readers.add(el);
    }
    for (const [el, read] of this._pseudoSides) {
      if (read & sides) readers.add(el);
    }
    return readers;
  }

  /** What of the root element's font some style of the document, or some
   *  container query, reads (`ROOT_FONT_SIZE`, `ROOT_LINE_HEIGHT`,
   *  `ROOT_FACE`). */
  get readsRoot(): number {
    return this._rootRead;
  }

  /**
   * The elements among `styles` — a build's — that read what `bits` names
   * of the root element's font: whose style holds a length in `rem` or
   * `rlh`, whose pseudo-element's does, or a container query of whose
   * compares one (`_queryRoot`). What a move of the root's font changes
   * wherever it is, where an element is otherwise styled again only where
   * its parent's style moved (`KeptStyles.follow`): a `<body>` with a size
   * of its own keeps every `rem` under it from hearing of the root's.
   */
  rootReaders(
    styles: ReadonlyMap<Element, { style: ComputedStyle }>,
    bits: number,
  ): Set<Element> {
    const readers = new Set<Element>();
    if (!(this._rootRead & bits)) return readers;
    for (const [el, { style }] of styles) {
      if ((ROOT_READS.get(style) ?? 0) & bits) readers.add(el);
    }
    for (const notes of [this._pseudoRoot, this._queryRoot]) {
      for (const [el, read] of notes) {
        if (read & bits && styles.has(el)) readers.add(el);
      }
    }
    return readers;
  }

  /** Whether a pseudo-element's style reads what `bits` names of the
   *  root's font, which its element's restyle in place does not make
   *  again (`pseudoReadsViewport`). */
  pseudoReadsRoot(bits: number): boolean {
    for (const read of this._pseudoRoot.values()) if (read & bits) return true;
    return false;
  }

  /** What of the root element's font differs between two of its styles,
   *  of what the document reads of it: its size, a `rem`; its line height,
   *  an `rlh`, which its size moves where it is `normal` or a number; and
   *  its face, an `rex`, an `rcap`, an `rch` or an `ric`, which another
   *  family, weight, slant or width moves whatever its size. */
  rootMetricsMoved(was: ComputedStyle, now: ComputedStyle): number {
    let moved = 0;
    const read = this._rootRead;
    if (
      read & ROOT_FACE &&
      (faceKey(was) !== faceKey(now) ||
        was.fontSizeAdjust?.metric !== now.fontSizeAdjust?.metric ||
        was.fontSizeAdjust?.value !== now.fontSizeAdjust?.value)
    ) {
      moved |= ROOT_FACE;
    }
    if (read & ROOT_FONT_SIZE && was.fontSize !== now.fontSize) {
      moved |= ROOT_FONT_SIZE;
    }
    if (
      read & ROOT_LINE_HEIGHT &&
      this._lineHeightOf(was) !== this._lineHeightOf(now)
    ) {
      moved |= ROOT_LINE_HEIGHT;
    }
    return moved;
  }
  /**
   * What an `if()` asks beyond the element's custom properties (`vars.ts`):
   * a `media()` is answered for the viewport, and read as a `vmin` is, so a
   * style that took a branch by one is computed again when the viewport
   * moves; a `supports()` as a `@supports` block's condition is.
   */
  private _ifEnv: IfEnvironment = {
    media: (query) => {
      this._viewportRead('vmin');
      let conditions = this._ifMedia.get(query);
      if (!conditions) {
        conditions = parseMediaQuery(query);
        this._ifMedia.set(query, conditions);
      }
      return mediaMatches(
        [conditions],
        this.viewportWidth / this.scale,
        this.preferredScheme,
        this.viewportHeight / this.scale,
        this.scale,
        this.reader,
        this.scripting,
        this.screen,
        this.display,
      );
    },
    supports: (condition) =>
      supportsCondition(
        // a length's unit may be left out in quirks mode
        this.quirks && this._inQuirks()
          ? condition.replace(
              /([a-z-]+)\s*:\s*([+-]?[\d.]+)(?=\s*(?:\)|$))/gi,
              (all, prop: string, n: string) =>
                QUIRKY.has(prop.toLowerCase())
                  ? `${prop}: ${quirkyLength(prop.toLowerCase(), n)}`
                  : all,
            )
          : condition,
      ) !== false,
    environment: (name, indices) =>
      this.displaySource
        ? segmentEnvironment(this.display, name, indices)
        : undefined,
    fn: (name, tree) => this._functionNamed(name, tree as ShadowRoot | null),
    matches: matchesSyntax,
  };
  private _ifMedia = new Map<string, MediaCondition[]>();
  /** Whether what a call of some `@function` comes to is the element's to
   *  say (`FunctionRule.readsElement`), or the tree's its name is in. */
  private _callsElement = false;
  /** The attributes the functions' `attr()`s read, which a call reads; null
   *  for none. */
  private _callAttributes: Set<string> | null = null;
  /** Whether any tree has a `@position-try` rule (`TreeRules`). */
  private _positionTries = false;
  /** Whether a position option's style is being cascaded, which tries no
   *  options of its own (`positionTryStyles`). */
  private _tryingPosition = false;
  /** The families the document loads itself (`fonts.ts`), or null for a
   *  document with no `@font-face`. */
  private _families: FontFamilies | null;
  /** The root element's computed style: its `font-size` is what a `rem`
   *  is and its line height what an `rlh` is (CSS Values 4, 6.1.1), in
   *  every element but the root, whose own declarations measure them from
   *  the initial values. Set as the root's style is computed, which a build
   *  does ahead of every element under it, or with the styles a cascade
   *  keeps from the one before it (`keepsStylesOf`). */
  private _root: ComputedStyle | null = null;
  /** The constructor's `documentElement`, which is the root in its turn. */
  private readonly _documentElement: Element | null;
  /** The element `_inQuirks` last answered for, and its answer. */
  private _quirksOf: [Element | null, boolean] = [null, false];
  /** The constructor's `xml`. */
  readonly xml: boolean;
  /** The constructor's `quirks`. */
  readonly quirks: boolean;
  private _mapFamilies: ((list: string) => string) | undefined;
  /** `_mapFamilies` for a drawing's rules, which notes what it maps as
   *  wanted. */
  private _shapeFamilies: ((list: string) => string) | undefined;
  /** Whether any declaration has a length in `lh` or `rlh`: only then is
   *  the line height settled ahead of the declarations that read it. */
  /** The element whose style is being computed (`_cascadeStyle`). */
  private _styling: Element | null = null;
  /** `random()`'s base value for a key (`random.ts`), in the document the
   *  element being styled is in, and the element's own where the call is
   *  element-scoped: a style no other element shares, as one that counts
   *  the element's siblings is. */
  private _randomBase = (key: string, element: boolean): number => {
    const el = this._styling;
    if (element) this._containerUnitRead = true;
    let root: object = this;
    for (let at: { parent: unknown } | null = el; at;) {
      root = at;
      at = at.parent as { parent: unknown } | null;
    }
    return randomBase(root, key, element ? el : null);
  };
  /** A `random-item()`'s base value (`IfEnvironment.randomItem`), keyed by
   *  the standard name of a `-webkit-` alias, as a `random()` is. */
  private _randomItem = (
    key: string,
    property: string,
    index: number,
  ): number | null =>
    itemBase(key, standardName(property), index, this._randomBase);
  /** Its attribute of a name, for an `attr()` (`IfEnvironment.attribute`,
   *  `attributeIn`). */
  private _attributeOf = (
    name: string,
    namespace?: string | null,
  ): string | undefined => {
    this._attributeRead = true;
    return attributeIn(this._styling, name, namespace);
  };
  /** Whether the style being worked out read one of its element's
   *  attributes through an `attr()`. One in a `style` attribute is no
   *  rule's, so `readsAttribute` does not know the `data-*` attribute it
   *  reads, which is then in no sharing key: such a style is kept for no
   *  other element and for no later build (`_computedFor`). */
  private _attributeRead = false;
  /** Whether it is a pseudo-element's, which its element is a container of. */
  private _stylingPseudo = false;
  /** The tree each declaration of it that may call a function was written
   *  in, where that is a shadow tree; null where none is. */
  private _callTrees: Map<Declaration, ShadowRoot> | null = null;
  /** The host each `::part()` declaration of the style being worked out is
   *  of (`Candidate.host`); null where none is. */
  private _partHosts: Map<Declaration, Element> | null = null;
  private _lh = false;
  /** Whether a declaration anywhere may be a `revert` or a `revert-layer`,
   *  which only then have what they roll back to kept to hand
   *  (`Rollback`): most documents have none. */
  private _reverts = false;
  /** The properties the user agent's sheet declares (`UnitContext.uaSets`). */
  private _uaProps = new Set<string>();
  private _uaSets = (name: string): boolean => {
    const props = this._uaProps;
    if (props.has(name)) return true;
    // a shorthand over it, or a longhand of it, the UA sheet sets
    for (let at = name.indexOf('-'); at > 0; at = name.indexOf('-', at + 1)) {
      if (props.has(name.slice(0, at))) return true;
    }
    for (const p of props) if (p.startsWith(`${name}-`)) return true;
    return false;
  };
  /** Whether a declaration anywhere sets `scroll-snap-type`: what makes a
   *  layout ask whether a snap container is at rest where it should be
   *  (`HtmlViewNode._resnap`). */
  snaps = false;
  /** Whether a declaration anywhere sets `scroll-initial-target`: what
   *  makes a layout scroll each container no one has scrolled to its
   *  initial target (`HtmlViewNode._toInitialTargets`). */
  initialTargets = false;
  /** Whether a rule anywhere is in an implicit `@scope`, whose root is the
   *  parent of its sheet's element: what makes a sheet's element that moves
   *  restyle where it was and where it is, though the sheets read as they
   *  did (`HtmlViewNode._cascadeChanged`). */
  implicitScopes = false;
  /** Whether a declaration anywhere sets `zoom`, which only then is looked
   *  for ahead of an element's other declarations (`_ownZoom`). */
  private _zoom = false;
  /** Whether any sheet or `style` attribute sets an `accent-color`, which
   *  `AccentColor` is the element's then. */
  private _accents = false;
  /** Whether any declaration says `appearance: base`. */
  private _baseLooks = false;
  /** Whether any sheet or `style` attribute declares a writing mode: what
   *  the writing mode and the direction are applied ahead of the rest for
   *  (`_cascadeStyle`), so that a logical property among them maps by the
   *  element's own, wherever it is declared (CSS Writing Modes 4, 6.4). */
  private _writing = false;
  /** Whether any declares a `direction`, which is read ahead the same way
   *  for the elements it is declared of. */
  private _direction = false;
  /** The pseudo-classes css-select is handed: `:root` this cascade's, and
   *  the focus's three answered from `_focus`. */
  private _pseudos!: typeof PSEUDOS;
  /** The colour schemes the page says it supports with a `<meta
   *  name="color-scheme">` (HTML 4.2.5.4), which its root element takes
   *  as it takes a presentational attribute: under any rule that sets its
   *  `color-scheme`. Set by the box builder from the document. */
  pageColorScheme: string | null = null;
  /** The scheme `pageColorScheme` came to, by what it was (`_pageScheme`). */
  private _pageSchemeKept: {
    of: string;
    scheme: 'light' | 'dark' | undefined;
  } | null = null;
  /** The element whose `width` and `height` size an `<img>`: its
   *  dimension attribute source (HTML 15.4.3), which is the `<source>` its
   *  `<picture>` chose where that has either (`ImageSources`), and the
   *  `<img>` where none says otherwise. */
  dimensionSource: ((img: Element) => Element) | null = null;
  /** What a presentational hint's URL resolves to, against the document's
   *  base and in its encoding (HTML 2.4.2, "encoding-parse a URL"): a
   *  `background` attribute's. The node sets it; null leaves it as written. */
  hintUrl: ((url: string) => string) | null = null;
  /** The document's base, which a `style` attribute's `url()` resolves
   *  against, as a sheet's resolves against its own (CSSOM's base URI).
   *  The node sets it; null leaves it as written. */
  urlBase: string | null = null;
  /** Whether a `content-visibility: auto` element is not relevant to the
   *  user, and so skips what it holds (`HtmlViewNode._autoSkipped`). Its
   *  style is its own alone (`_running`). */
  autoSkipped: ((el: Element) => boolean) | null = null;
  /** The frame this document is shown in, whose `marginwidth` and
   *  `marginheight` are its body's (`presentationHints`). */
  frameElement: Element | null = null;
  /** Each system colour as the `light-dark()` it is: the palette's where
   *  the element's scheme is the palette's, and Chrome's in an SVG image,
   *  which has none. */
  readonly systemColors: Map<string, string>;
  /** The host's code face as a computed list (`UnitContext.codeFamily`). */
  private _codeFamily: string | null;

  constructor(
    sheets: Stylesheet[],
    look: RootLook,
    viewportWidth: number,
    viewportHeight: number,
    scale = 1,
    xHeight: FaceMetric | null = null,
    zeroWidth: FaceMetric | null = null,
    normalLine: FaceMetric | null = null,
    families: FontFamilies | null = null,
    /** The document's element where it is not an `<html>`: an SVG image's
     *  `<svg>`, which is `:root` there (Selectors 4, 14.1). */
    documentElement: Element | null = null,
    /** The element the document's URL names by its fragment, which is
     *  `:target` (Selectors 4, 9.1): an SVG image's, `image.svg#icon`. A
     *  document's moves with its URL (`setTarget`). */
    target: Element | null = null,
    /** The shadow trees' sheets, a set for each way they read: what each
     *  styles is in the trees bound to it (`bindShadows`). */
    shadows: readonly ShadowSheets[] = [],
    /** The cascade this one takes over from: its reading of its sheets
     *  (`_noted`), and its indexes where it holds nothing that has gone
     *  (`_takeOver`). */
    before: Cascade | null = null,
    /** Whether the document is an XML document (`XML_DOCUMENTS`): its names
     *  are matched with their case, and only its HTML, SVG and MathML are
     *  what the user agent's sheet says of them. */
    xml = false,
    /** Whether the document is in quirks mode (`isQuirksDocument`): its ids
     *  and classes are matched with no regard to ASCII case, in its rules
     *  and in what files them (`RuleIndex.fold`). */
    quirks = false,
  ) {
    this.xml = xml;
    this.quirks = quirks;
    if (quirks) {
      for (const index of [
        this._index,
        ...Object.values(this._pseudo),
        this._transitionRules,
        ...Object.values(this._starting),
        this._shapes,
      ]) {
        index.fold = true;
      }
    }
    this._sheets = [...sheets, ...shadows.flatMap((tree) => tree.sheets)];
    const takes =
      before !== null &&
      before.xml === xml &&
      before.quirks === quirks &&
      before._stillHolds(sheets, shadows);
    // What a rule says it tests is the same in every cascade it is in, and
    // reading that is most of what making one costs: a page that links five
    // sheets late read every rule of all of them for each, a second of
    // GitHub's load. A reading only ever says more, and what a rule that
    // has gone left in it reaches more than it need, never less, so it is
    // kept but for a few sheets gone.
    if (
      before &&
      (takes || before._noted.size <= this._sheets.length + SHEETS_GONE)
    ) {
      this._hoverRules = before._hoverRules.rebound();
      this._focusRules = before._focusRules.rebound();
      this._changeRules = before._changeRules;
      this._noted = before._noted;
    }
    this._target = target;
    this._xHeightOf = xHeight;
    this._zeroWidthOf = zeroWidth;
    this._normalLineOf = normalLine;
    this._families = families;
    this._mapFamilies = families
      ? (list: string) => families.map(list)
      : undefined;
    // a drawing's text holds no computed style, so what its rules name is
    // wanted as it is mapped, or a face only a drawing sets text in is
    // never asked for
    this._shapeFamilies = families
      ? (list: string) => {
          const mapped = families.map(list);
          families.want?.(mapped);
          return mapped;
        }
      : undefined;
    this.look = look;
    this._documentElement = documentElement;
    this._codeFamily = familyList(look.monoFamily);
    this.systemColors = systemColorTable(documentElement ? null : look);
    for (const [name, color] of look.bodyLinks ?? []) {
      this.systemColors.set(name, color);
    }
    this._uaSheet = sheets[0];
    this.initial = initialStyle(look, scale);
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.scale = scale;
    if (takes) this._takeOver(before);
    else this._makeMatchers(documentElement);
    const breakpoints = new Set<number>();
    // a family's feature values, a name's last over any before it, in
    // layer order and then document order: a later layer's rule goes over
    // an earlier layer's wherever it is (WPT's
    // font-variant-alternates-layers)
    const featureRules = sheets
      .flatMap((sheet) => sheet.featureValues ?? [])
      .map((rule, order) => ({ rule, order }))
      .sort(
        (a, b) =>
          compareLayers(a.rule.layer ?? null, b.rule.layer ?? null) ||
          a.order - b.order,
      );
    for (const { rule } of featureRules) {
      const { families, values } = rule;
      const all = (this.featureValues ??= new Map());
      for (const family of families) {
        let types = all.get(family);
        if (!types) all.set(family, (types = new Map()));
        for (const [type, name, numbers] of values) {
          let names = types.get(type);
          if (!names) types.set(type, (names = new Map()));
          names.set(name, numbers);
        }
      }
    }
    for (const sheet of sheets) {
      // the palettes, one object a rule for as long as its sheet's parse
      // is kept: a run is told from another by it
      for (const rule of sheet.paletteValues ?? []) {
        let read = PALETTE_RULES.get(rule);
        if (read === undefined) {
          const parts = paletteValuesParts(rule.prelude, rule.declarations);
          read = parts && { name: parts.name, ...paletteOfRule(parts) };
          PALETTE_RULES.set(rule, read);
        }
        if (!read) continue;
        const { media, layer } = rule;
        this._paletteRules.push({ ...read, media, layer });
        if (media) this._keyframeMedia.push(media);
      }
      // and its registrations, made once every sheet is read (`_register`)
      for (const rule of sheet.properties ?? []) {
        this._propertyRules.push(rule);
        if (rule.media) this._propertyMedia.push(rule.media);
      }
      this._addSheet(sheet, this._document, breakpoints);
    }
    this._register();
    // A shadow tree's sheets go in the same indexes, each rule filed
    // under its tree (`IndexedRule.scope`) and asked of that tree's
    // elements alone (`_matchInto`): one look in a bucket for every
    // element, whichever tree it is in, and the trees whose sheets read
    // the same — a component's, stamped out on every card — share one set
    // of rules, parsed and indexed once. Its `@font-face`
    // rules are not read: the document's are what count.
    for (const { key, sheets: own } of shadows) {
      const rules = this._treeRules(key);
      for (const sheet of own) this._addSheet(sheet, rules, breakpoints);
    }
    this._scoped = shadows.length > 0;
    this._treeCounters = [...this._byKey.values()].some(
      (rules) => rules.counters.length > 0,
    );
    this.breakpoints = [...breakpoints].sort((a, b) => a - b);
  }

  /** The counter styles a name written in a tree finds (CSS Scoping 1, 3.5):
   *  `tree` is the shadow root the rule that named one is in, null for the
   *  document's, noted on the style of `el` or of what it inherits from
   *  (`noteTree`). One that is in the document no more, whose style another
   *  element took, is the element's own tree. */
  counterStylesOf(tree: object | null, el: Element): CounterStyles {
    if (!this._treeCounters || !tree) return this._countersIn(null);
    const root = tree as ShadowRoot;
    return this._countersIn(
      this._bound.has(root) ? root : shadowRootAround(el),
    );
  }

  /** The counter styles a tree's sheets define whose media hold, over those
   *  of the tree around it, the predefined ones past the document's. */
  private _countersIn(root: ShadowRoot | null): CounterStyles {
    const rulesIn = root ? this._rootInfo(root).rules : this._document;
    const outer = root ? this._countersIn(shadowRootAround(root.host)) : null;
    if (outer && !rulesIn.counters.length) return outer;
    let key = '';
    for (const { media } of rulesIn.counters) {
      if (media) key += this._mediaHold(media) ? '1' : '0';
    }
    const kept = this._counterStyles.get(root);
    if (
      kept?.key === key &&
      kept.rules === rulesIn.counters &&
      kept.outer === outer
    ) {
      return kept.styles;
    }
    const rules = new Map<string, CounterStyleRule>();
    const layers = new Map<string, readonly number[] | null>();
    for (const { name, rule, media, layer } of rulesIn.counters) {
      if (media && !this._mediaHold(media)) continue;
      // the latest layer's, a rule in no layer over every layer's (CSS
      // Cascade 5, 6.4.3), and of those the last
      const was = layers.get(name);
      if (was !== undefined && compareLayers(layer, was) < 0) continue;
      layers.set(name, layer);
      rules.set(name, rule);
    }
    const styles = new CounterStyles(rules, outer);
    this._counterStyles.set(root, {
      key,
      rules: rulesIn.counters,
      outer,
      styles,
    });
    return styles;
  }

  /**
   * The palette a style's `font-palette` comes to (CSS Fonts 4, 9.1, 9.2):
   * a font's for a light or a dark background, or what the
   * `@font-palette-values` of the name says for the first of the element's
   * families that has one — the last such rule whose media hold, in the
   * latest layer. Null for `normal`, and for a name no rule gives.
   */
  fontPaletteOf(style: ComputedStyle): FontPalette | null {
    const named = style.passiveInherited['font-palette'];
    if (named === undefined || named === 'normal') return null;
    if (named === 'light') return LIGHT_PALETTE;
    if (named === 'dark') return DARK_PALETTE;
    const rules = this._paletteRules.filter(
      ({ name, media }) => name === named && (!media || this._mediaHold(media)),
    );
    if (!rules.length) return null;
    const found = new Map<string, FontPalette>();
    for (const family of style.familyWritten.split(',')) {
      const key = family.trim().toLowerCase();
      let best: (typeof rules)[number] | null = null;
      for (const rule of rules) {
        if (!rule.families.includes(key)) continue;
        if (best && compareLayers(rule.layer, best.layer) < 0) continue;
        best = rule;
      }
      if (best && !found.has(key)) found.set(key, best.palette);
    }
    if (found.size < 2) return found.values().next().value ?? null;
    // each family's own, one object for the same ones: two styles' texts
    // are told apart by it
    const known = this._facePalettes.find(
      ({ faces }) =>
        faces!.size === found.size &&
        [...found].every(([key, palette]) => faces!.get(key) === palette),
    );
    if (known) return known;
    const made = { ...found.values().next().value, faces: found };
    this._facePalettes.push(made);
    return made;
  }
  /** The palettes made of more than one family's (`fontPaletteOf`). */
  private _facePalettes: FontPalette[] = [];

  /**
   * The custom properties the `@property` rules register: the last valid
   * one for a name, in the latest layer, one in no layer over every
   * layer's (CSS Cascade 5, 6.4.3: `@property` is ordered by layer as a
   * declaration is), of those whose `@media` blocks hold at the viewport
   * (CSS Properties and Values 1, 3). Made again where the viewport moves
   * a block's answer (`_reregister`).
   */
  private _register(): void {
    this._registered = null;
    this._registeredBase = null;
    this._nonInherited = null;
    this._propertyHolds = this._propertyMedia
      .map((media) => (this._mediaHold(media) ? '1' : '0'))
      .join('');
    const layers = new Map<string, readonly number[] | null>();
    for (const {
      name,
      inherits,
      initial,
      syntax,
      layer = null,
      media = null,
    } of this._propertyRules) {
      if (media && !this._mediaHold(media)) continue;
      const was = layers.get(name);
      if (was !== undefined && compareLayers(layer, was) < 0) continue;
      layers.set(name, layer);
      (this._registered ??= new Map()).set(name, {
        inherits,
        // as it computes (CSS Properties and Values 1, 2.4), which is
        // what the root inherits and an element reset to it holds: an
        // initial value is computationally independent, so the root's
        // size and the viewport's are all it is measured against
        initial:
          initial && syntax
            ? (computeRegistered(initial, syntax, {
                em: this.initial.fontSize,
                rem: this.initial.fontSize,
                vw: this.unitWidth,
                vh: this.unitHeight,
                scale: this.scale,
              }) ?? lengthZero(initial, syntax))
            : initial,
        syntax,
      });
    }
    if (!this._registered) return;
    // A registered property has its initial value where nothing sets it
    // (CSS Properties and Values 1, 2.4), which the root inherits from the
    // start, and one that does not inherit is reset to it under anything
    // that set it (`_customFor`). Unregistered, a `var()` of one nobody
    // sets is no value: a page that draws a gradient's stops from
    // `--blob-core`, registered at `0%` and set only on some elements,
    // drew no gradient on the rest.
    this._registeredBase = new CustomProps(null);
    // which every element has, whether or not anything sets one
    this._vars = true;
    for (const [name, { inherits, initial }] of this._registered) {
      if (initial !== null) this._registeredBase.own.set(name, initial);
      if (!inherits) (this._nonInherited ??= new Map()).set(name, initial);
    }
  }

  /** `_register` again, where the viewport moved what a `@media` block
   *  around an `@property` answers. */
  private _reregister(): void {
    if (!this._propertyMedia.length) return;
    const holds = this._propertyMedia
      .map((media) => (this._mediaHold(media) ? '1' : '0'))
      .join('');
    if (holds !== this._propertyHolds) this._register();
  }

  /** Every `@property` rule of the sheets, in their order, and the
   *  `@media` blocks around those under one, with what those last answered
   *  (`_register`). */
  private _propertyRules: PropertyRule[] = [];
  private _propertyMedia: MediaCondition[][][] = [];
  private _propertyHolds = '';

  /** Whether the `@media` blocks around a rule hold at the viewport. */
  private _mediaHold(media: MediaCondition[][]): boolean {
    return mediaMatches(
      media,
      this.viewportWidth / this.scale,
      this.preferredScheme,
      this.viewportHeight / this.scale,
      this.scale,
      this.reader,
      this.scripting,
      this.screen,
      this.display,
    );
  }

  /** What a matcher is compiled over: made before the sheets, whose rules
   *  at a shadow tree's edges are compiled as they are read (`_addScoped`),
   *  and reaching what they ask through `_current`, not `this`. */
  private _makeMatchers(documentElement: Element | null): void {
    const now = this._current;
    const xml = this.xml;
    // css-select has none of the focus's three, and a pseudo-class is
    // handed only the element, so they are closures of the cascade's own
    this._pseudos = {
      ...PSEUDOS,
      ...(documentElement && {
        root: (el: Element) => el === documentElement,
      }),
      target: (el: Element) => el === now.cascade._target,
      focus: (el: Element) => matchesFocus(el, now.cascade._focus.element),
      'focus-visible': (el: Element) =>
        now.cascade._focus.visible && now.cascade._focus.element === el,
      'focus-within': (el: Element) => now.cascade._focus.within.has(el),
      '-rx-modal-placed': (el: Element) => now.cascade._modalPlaced(el),
    };
    // css-select's default adapter is domutils; `isHovered` and `isActive`
    // are its documented hooks for exactly this, so `:hover` costs an
    // adapter field rather than a fork of the matcher.
    // `{ ...DomUtils, isTag }` is css-select's own default adapter, spelled
    // out because domutils 4 no longer carries `isTag` — it moved to
    // domhandler — and because the three pointer hooks are the whole reason
    // for building one at all.
    this._adapter = {
      ...DomUtils,
      isTag,
      // a type selector sees `tagOf`'s name — XHTML's `<svg:svg>` is an
      // `svg` — asked only of a name that could be one: this runs for every
      // type selector tried, and the parser has lowercased all but SVG's
      // capitals, which a selector's name has lost. An XML document's are
      // local names, of any namespace: `svg` with no `@namespace` is that
      // name in all of them.
      getName: xml
        ? localNameOf
        : (el: Element) =>
            el.name.endsWith(':svg') ? tagOf(el) : typeNameOf(el),
      // and an element is in the classes SMIL has it in (`classOf`)
      getAttributeValue: (el: Element, name: string) =>
        name === 'class' ? classOf(el) : el.attribs?.[name],
      hasAttrib: (el: Element, name: string) =>
        (name === 'class' ? classOf(el) : el.attribs?.[name]) !== undefined,
      isHovered: (el: Element) => now.cascade._pointer.hovered.has(el),
      isActive: (el: Element) => now.cascade._pointer.active.has(el),
      // true only in the pass that works out a visited style
      // (`_withVisited`), and only of a link the host says is visited
      isVisited: (el: Element) =>
        now.cascade._visitedMode && el === now.cascade._visitedFor,
    };
    this._copyAdapter = {
      ...this._adapter,
      getParent: (el) =>
        el === now.cascade._copyTop ? null : DomUtils.getParent(el),
      getSiblings: (el) =>
        el === now.cascade._copyTop ? [el] : DomUtils.getSiblings(el),
      prevElementSibling: (el) =>
        el === now.cascade._copyTop ? null : DomUtils.prevElementSibling(el),
      isHovered: (el) =>
        el === now.cascade._copyTop && now.cascade._copyHovered,
      isActive: (el) => el === now.cascade._copyTop && now.cascade._copyActive,
    };
  }

  /**
   * Whether the indexes here hold nothing but what a cascade of `sheets` and
   * `shadows` would: every sheet filed in them is among those, for the tree
   * it is filed under. Each sheet is its parse (`_parseSheet`), so one that
   * reads otherwise, or was taken out, is not there, and one that moved from
   * a tree to another is under other rules' id.
   */
  private _stillHolds(
    sheets: readonly Stylesheet[],
    shadows: readonly ShadowSheets[],
  ): boolean {
    let held = 0;
    for (const sheet of sheets) {
      if (this._filed.get(sheet) === this._document) held += 1;
    }
    for (const { key, sheets: own } of shadows) {
      const rules = this._byKey.get(key);
      if (!rules) continue;
      for (const sheet of own) if (this._filed.get(sheet) === rules) held += 1;
    }
    return held === this._filed.size;
  }

  /**
   * The indexes of `before`, and all a walk of its rules left, for this
   * cascade to add the rules of its new sheets to: the rest of a sheet's
   * reading is done again from the sheet's short lists (`_addSheet`). A page
   * of 28,000 rules that puts in a sheet of two walked all of them, which
   * every chunk of GitHub's and YouTube's scripts did, some 60 ms each.
   *
   * It stands on three things. A rule's place in the cascade is read as it
   * is matched, from `order`, which `_restyle`'s `place` sets on the sheets'
   * own rules, so which bucket holds what in what order says nothing, and a
   * sheet may land anywhere: GitHub's land before the sheets in its `<body>`.
   * What was made from a rule under another selector has its own `order`,
   * put right here. A matcher reads what changes through `_current`, so it
   * can be kept with its index, compiled. And `before` is not asked again:
   * its indexes are this cascade's now.
   */
  private _takeOver(before: Cascade): void {
    this._index = before._index;
    this._pseudo = before._pseudo;
    this._highlights = before._highlights;
    this._transitionRules = before._transitionRules;
    this._starting = before._starting;
    this._shapes = before._shapes;
    this._geometryQueue = before._geometryQueue;
    this._geometryIndex = before._geometryIndex;
    this._geometryHover = before._geometryHover;
    this._customQueue = before._customQueue;
    this._customIndex = before._customIndex;
    this._shapesReadVars = before._shapesReadVars;
    this._filed = before._filed;
    this._restated = before._restated;
    this._mediaOutsideRules = before._mediaOutsideRules;
    this._document = before._document;
    this._docInfo = before._docInfo;
    this._byKey = before._byKey;
    this._nextTree = before._nextTree;
    this._scopedId = before._scopedId;
    this._scopedPseudos = before._scopedPseudos;
    // what an `IndexedRule.needs` it holds has noted
    this._askedIds = before._askedIds;
    this._askedClasses = before._askedClasses;
    this._uaProps = before._uaProps;
    this._vars = before._vars;
    this._lh = before._lh;
    this._reverts = before._reverts;
    this.snaps = before.snaps;
    this.initialTargets = before.initialTargets;
    this.implicitScopes = before.implicitScopes;
    this._zoom = before._zoom;
    this._accents = before._accents;
    this._baseLooks = before._baseLooks;
    this._writing = before._writing;
    this._direction = before._direction;
    this._adapter = before._adapter;
    this._copyAdapter = before._copyAdapter;
    this._pseudos = before._pseudos;
    this._current = before._current;
    this._current.cascade = this;
    const restated = this._restated;
    for (let i = 0; i < restated.length; i += 2) {
      restated[i].order = restated[i + 1].order;
    }
    // listed in the order of the sheets, which may have one between them now
    for (const rules of [this._document, ...this._byKey.values()]) {
      rules.keyframes.clear();
      rules.counters = [];
    }
  }

  /**
   * A sheet read into this cascade, under the tree it is for: its rules
   * where they are not in the indexes yet (`_fileRules`), and each time
   * what is found from its short lists, in the order of the sheets.
   */
  private _addSheet(
    sheet: Stylesheet,
    rules: TreeRules,
    breakpoints: Set<number>,
  ): void {
    if (!this._filed.has(sheet)) {
      this._filed.set(sheet, rules);
      this._fileRules(sheet, rules);
    }
    // the functions, every one of a name: which one a call finds is asked
    // as it is made (`_functionNamed`)
    for (const rule of sheet.functions ?? []) {
      rules.functions ??= new Map();
      let named = rules.functions.get(rule.name);
      if (!named) rules.functions.set(rule.name, (named = []));
      named.push(rule);
      const element = rule.readsElement || rules !== this._document;
      if (element) this._callsElement = true;
      if (element || rule.media || rule.readsMedia) {
        this._ifEnv.callsVary = true;
      }
      for (const name of rule.attributes) {
        (this._callAttributes ??= new Set()).add(name);
      }
    }
    // a position option, the last of a name in the latest layer of the
    // tree (CSS Anchor Positioning 1, 4.2: a name is cascaded as an
    // `@keyframes` name is), a rule in no layer over every layer's
    for (const rule of sheet.positionTries ?? []) {
      const was = rules.positionTries.get(rule.name);
      if (!was || compareLayers(rule.layer, was.layer) >= 0) {
        rules.positionTries.set(rule.name, rule);
      }
      this._positionTries = true;
      if (!this._reverts) this._reverts = usesRevert(rule.declarations);
    }
    // a counter style's rule whole over any before it of its name in its
    // layer or an earlier one (`_countersIn`)
    for (const { prelude, declarations, media, layer } of sheet.counterStyles ??
      []) {
      const style = counterStyleRule(prelude, declarations);
      if (!style) continue;
      rules.counters.push({ ...style, media, layer });
      if (media) this._keyframeMedia.push(media);
    }
    // what a function comes to is its caller's declaration
    if (sheet.functions?.length) this._reverts = true;
    for (const rule of sheet.keyframes ?? []) {
      let named = rules.keyframes.get(rule.name);
      if (!named) rules.keyframes.set(rule.name, (named = []));
      named.push(rule);
      this._anyKeyframes = true;
      if (rule.media) this._keyframeMedia.push(rule.media);
    }
    for (const bp of sheet.breakpoints) breakpoints.add(bp);
    // a query on the viewport's height reads it, and one on its aspect
    // ratio its width as well: each in the media band (`mediaBand`)
    if (sheet.readsHeight) this._mediaHeight = true;
    if (sheet.readsWidth) this._mediaWidth = true;
    if (sheet.sized) this._sized.push(...sheet.sized);
  }

  /**
   * A sheet's rules into the indexes, filed under the tree they are for —
   * the user agent's for every tree. The rules written from inside a shadow
   * tree about what is outside it — `:host`, `::slotted()` — and from
   * outside it about what is inside — `::part()` — are the tree's own
   * (`_addScoped`). Anything new a walk of them leaves on the cascade is
   * taken over with the indexes (`_takeOver`).
   */
  private _fileRules(sheet: Stylesheet, rules: TreeRules): void {
    const noted = this._noted.has(sheet);
    this._noted.add(sheet);
    for (const rule of sheet.rules) {
      if (rule.order < 0) {
        for (const d of rule.declarations) this._uaProps.add(d.prop);
      }
      if (!this._vars && usesVars(rule.declarations)) this._vars = true;
      if (!this._lh && usesLh(rule.declarations)) this._lh = true;
      if (!this._reverts) this._reverts = usesRevert(rule.declarations);
      if (!this.snaps && usesSnap(rule.declarations)) this.snaps = true;
      if (!this.initialTargets && usesInitialTarget(rule.declarations)) {
        this.initialTargets = true;
      }
      if (!this._zoom && usesZoom(rule.declarations)) this._zoom = true;
      if (!this._accents && setsAccent(rule.declarations)) this._accents = true;
      if (!this._baseLooks && usesBaseLook(rule.declarations)) {
        this._baseLooks = true;
      }
      if (
        !this.implicitScopes &&
        rule.scope?.some((level) => level.start === null)
      ) {
        this.implicitScopes = true;
      }
      if (!this._writing && usesWritingMode(rule.declarations)) {
        this._writing = true;
      }
      if (!this._direction) {
        this._direction = usesDirection(rule.declarations);
      }
      const scope = rule.order < 0 ? UA_SCOPE : rules.id;
      // a starting style's rule, which only a starting style asks — and
      // none at a tree's edge, which no starting style here is asked of
      if (rule.starting) {
        if (SCOPING.test(rule.selector)) continue;
        const pseudo = splitPseudoElement(rule);
        if (!pseudo) {
          this._starting[''].add(rule, rightmostKey(rule.selector), scope);
        } else if (
          pseudo.which === 'before' ||
          pseudo.which === 'after' ||
          pseudo.which === 'backdrop' ||
          pseudo.which === 'picker'
        ) {
          this._starting[pseudo.which].add(pseudo.rule, undefined, scope);
          this._restated.push(pseudo.rule, rule);
        }
        continue;
      }
      const scoped =
        SCOPING.test(rule.selector) && this._addScoped(rule, rules);
      if (scoped) {
        if (!noted) {
          const split = splitPseudoElement(rule);
          this._changeRules.noteEdge(
            (split?.rule ?? rule).selector,
            !split
              ? 0
              : split.which === 'before' || split.which === 'after'
                ? 1
                : 2,
            rule.declarations,
          );
        }
        // `:is(:host, aside) .x` is a rule of the tree's too
        if (scoped !== 'also') continue;
      }
      // `@scope (:host) { :scope { … } }`: a rule of the tree's that styles
      // its host as well, as the root of its scope
      if (rules !== this._document && hostRooted(rule)) {
        this._addHostRooted(rule, rules, noted);
      }
      const transition = splitTransitionPart(rule);
      if (transition) {
        TRANSITION_PARTS.set(transition.rule, transition.part);
        this._transitionRules.add(transition.rule, undefined, scope);
        this._restated.push(transition.rule, rule);
        continue;
      }
      const pseudo = splitPseudoElement(rule);
      if (
        (pseudo?.which === 'highlight' || pseudo?.which === 'selection') &&
        readsVars(rule.declarations)
      ) {
        highlightVars.seen = true;
      }
      if (pseudo?.which === 'scroll-button') {
        for (const [which, derived] of scrollButtonRules(pseudo)) {
          this._latest.push(this._pseudo[which].add(derived, undefined, scope));
          this._restated.push(derived, rule);
        }
      } else if (pseudo?.which === 'highlight') {
        let index = this._highlights.get(pseudo.name!);
        if (!index)
          this._highlights.set(pseudo.name!, (index = this._newIndex(true)));
        index.add(pseudo.rule, undefined, scope);
        this._restated.push(pseudo.rule, rule);
      } else if (pseudo) {
        this._latest.push(
          this._pseudo[pseudo.which].add(pseudo.rule, undefined, scope),
        );
        this._restated.push(pseudo.rule, rule);
      } else {
        const key = rightmostKey(rule.selector);
        this._latest.push(this._index.add(rule, key, scope));
        if (
          rule.order >= 0 &&
          (key.kind !== 'tag' || SHAPE_TAGS.has(key.name)) &&
          declaresShape(rule.declarations)
        ) {
          this._shapes.add(rule, key, scope);
          if (readsVars(rule.declarations)) this._shapesReadVars = true;
        } else if (
          rule.order >= 0 &&
          (key.kind !== 'tag' || GEOMETRY_TAGS.has(key.name)) &&
          declaresGeometry(rule.declarations)
        ) {
          this._queueGeometry(rule, key, scope, null);
          if (readsVars(rule.declarations)) this._shapesReadVars = true;
        }
        if (rule.order >= 0 && declaresCustom(rule.declarations)) {
          this._queueCustom(rule, key, scope, null);
        }
      }
      if (noted) continue;
      const kind = !pseudo
        ? 0
        : pseudo.which === 'before' || pseudo.which === 'after'
          ? 1
          : 2;
      const read = pseudo?.rule ?? rule;
      const [selector, ...limits] = read.scope
        ? scopeProbes(read)
        : [read.selector];
      this._hoverRules.note(selector);
      this._focusRules.note(selector);
      this._changeRules.note(selector, kind, rule.declarations);
      for (const limit of limits) {
        this._hoverRules.note(limit);
        this._focusRules.note(limit);
        this._changeRules.note(limit, 0, rule.declarations);
      }
    }
    for (const rule of sheet.keyframes ?? []) {
      for (const frame of rule.frames) {
        const declarations = frame.declarations;
        if (!this._vars && usesVars(declarations)) this._vars = true;
        if (!this._lh && usesLh(declarations)) this._lh = true;
        if (!this._reverts) this._reverts = usesRevert(declarations);
      }
    }
  }

  /** Whether a pointer move can change what this cascade produces. */
  get hoverSensitive(): boolean {
    return (
      this._index.hoverSensitive ||
      this._pseudo.before.hoverSensitive ||
      this._pseudo.after.hoverSensitive ||
      this._pseudo['first-letter'].hoverSensitive ||
      this._pseudo['first-line'].hoverSensitive ||
      this._pseudo.marker.hoverSensitive ||
      this._boxPseudosFollow('hoverSensitive') ||
      this.widgetPartsFollow('hoverSensitive')
    );
  }

  setPointer(pointer: PointerState): void {
    this._pointer = pointer;
  }

  /** Whether a widget taking the focus or giving it up can change what this
   *  cascade produces. */
  get focusSensitive(): boolean {
    return (
      this._index.focusSensitive ||
      this._pseudo.before.focusSensitive ||
      this._pseudo.after.focusSensitive ||
      this._pseudo['first-letter'].focusSensitive ||
      this._pseudo['first-line'].focusSensitive ||
      this._pseudo.marker.focusSensitive ||
      this._boxPseudosFollow('focusSensitive') ||
      this.widgetPartsFollow('focusSensitive')
    );
  }

  setFocus(focus: FocusState): void {
    this._focus = focus;
  }

  /** The element the fragment of the document's URL names, `:target`
   *  (Selectors 4, 9.1), or null for none. It is in no tree, so a matcher
   *  that kept what a `:has()` answered of the last one is told as one of a
   *  tree that changed is (`compileSelector`): `div:has(:target)` answered
   *  what it first did through every fragment after it. */
  setTarget(target: Element | null): void {
    if (target === this._target) return;
    this._target = target;
    treesChanged();
  }

  /** Whether a rule tests `:target`: whether a new one can restyle
   *  anything. */
  get targetSensitive(): boolean {
    return (
      this._index.targetSensitive ||
      Object.values(this._pseudo).some((index) => index.targetSensitive)
    );
  }

  /** Whether a rule tests a scroll marker's state, `:target-current` and
   *  its kin: whether the element view works out the active marker of each
   *  scroll marker group (`noteScrollMarkers`). */
  get markerSensitive(): boolean {
    return (
      this._index.markerSensitive ||
      Object.values(this._pseudo).some((index) => index.markerSensitive)
    );
  }

  /** Whether a rule tests the pointer over a scroll button, a scroll marker
   *  or a marker group, which are no elements (`setHover`). */
  get partsPointed(): boolean {
    return (
      SCROLL_BUTTONS.some((which) => this._pseudo[which].partsPointed) ||
      this._pseudo['scroll-marker'].partsPointed ||
      this._pseudo['column-marker'].partsPointed ||
      this._pseudo['scroll-marker-group'].partsPointed
    );
  }

  /** Whether a pointer move can be restyled where it happened
   *  (`HtmlViewNode._hoverInPlace`): false where a selector tests the
   *  pointer inside a functional pseudo-class, which reaches elements no
   *  compound names. */
  get hoverLocal(): boolean {
    return this._hoverRules.local;
  }

  /** …and a focus change. */
  get focusLocal(): boolean {
    return this._focusRules.local;
  }

  /**
   * Which pseudo-elements' rules test the pointer: none's
   * (`HOVER_PSEUDO_NONE`); a `::before`'s or an `::after`'s only
   * (`HOVER_PSEUDO_GENERATED`), whose boxes a move restyles where they are
   * as it does an element's; or a `::first-line`'s, a `::first-letter`'s
   * or a `::marker`'s (`HOVER_PSEUDO_OTHER`), which layout styles and a
   * move cannot. A `::placeholder`'s is none of them, nor a range's thumb's
   * or track's: each is no box's (`widgetPartsFollow`).
   */
  get hoverPseudo(): 0 | 1 | 2 {
    return this._pseudoRules('hoverSensitive');
  }

  /** …and which test the focus. */
  get focusPseudo(): 0 | 1 | 2 {
    return this._pseudoRules('focusSensitive');
  }

  /** Whether a rule for an element is under `@container`: a layout may
   *  have one styled again in the update it is in. */
  get queriesContainers(): boolean {
    return this._index.containerSensitive;
  }

  /** …and which are under `@container`, for a scroll that turns a
   *  scroll-state query's answer (`HtmlViewNode._askScrollStates`). */
  get containerPseudo(): 0 | 1 | 2 {
    return this._pseudoRules('containerSensitive');
  }

  /** Whether a rule of a `::details-content`'s, or of a pseudo-element's in
   *  such a box, asks: each is styled as the boxes are built. */
  private _boxPseudosFollow(
    state: 'hoverSensitive' | 'focusSensitive' | 'containerSensitive',
  ): boolean {
    if (this._pseudo['details-content'][state]) return true;
    for (const which of NESTED_PSEUDOS) {
      if (this._pseudo[which as NestedPseudo][state]) return true;
    }
    return false;
  }

  private _pseudoRules(
    state: 'hoverSensitive' | 'focusSensitive' | 'containerSensitive',
  ): 0 | 1 | 2 {
    if (
      this._pseudo['first-letter'][state] ||
      this._pseudo['first-line'][state] ||
      this._pseudo.marker[state] ||
      this._boxPseudosFollow(state)
    ) {
      return HOVER_PSEUDO_OTHER;
    }
    return this._pseudo.before[state] || this._pseudo.after[state]
      ? HOVER_PSEUDO_GENERATED
      : HOVER_PSEUDO_NONE;
  }

  /**
   * Whether the pointer entering or leaving `el` can change a style: one of
   * the compounds a selector tests the pointer in matches it, the pointer
   * aside. A move between two paragraphs of a page whose only such rule is
   * `a:hover` touches nothing, and restyles nothing. `HOVER_FOLLOWED`
   * where a sibling combinator follows one that matches, so the element's
   * later siblings can change with it — those rules' elements alone: a
   * sheet with one `.peer:hover ~ *` in it does not make every row of a
   * table restyle the rows after it. A compound that leads below to a
   * subject touches only what in the element the subject names, pushed
   * onto `below` (`BelowReach`): Bootstrap's docs write `:hover >
   * .anchor-link`, and every element the pointer crossed reached all that
   * was in it, the whole page of 7,800 elements built again a move.
   * `HOVER_EDGE` where a rule at a shadow tree's edge can test it.
   */
  hoverTouches(el: Element, below?: BelowReach[]): HoverTouch {
    return this._hoverRules.touches(
      el,
      (selector) => this._compile(selector),
      below,
    );
  }

  /** `hoverTouches` for the focus: whether `el` taking the focus or giving
   *  it up, or its `:focus-within` changing, can change a style. */
  focusTouches(el: Element, below?: BelowReach[]): HoverTouch {
    return this._focusRules.touches(
      el,
      (selector) => this._compile(selector),
      below,
    );
  }

  /**
   * What among the later siblings of `el`, and in them, a flip of its hover
   * can restyle where `hoverTouches` answers `HOVER_FOLLOWED`: the elements
   * `subjects` match, or null for all of it; and what it restyles in `el`
   * itself (`own`, a `HoverTouch` short of followed), with what a compound
   * that leads below reaches in it, into `below`, where that is the
   * element alone.
   */
  hoverLater(
    el: Element,
    below?: BelowReach[],
  ): { subjects: ((el: Element) => boolean)[] | null; own: HoverTouch } {
    return this._hoverRules.later(
      el,
      (selector) => this._compile(selector),
      below,
    );
  }

  /** `hoverLater` for the focus. */
  focusLater(
    el: Element,
    below?: BelowReach[],
  ): { subjects: ((el: Element) => boolean)[] | null; own: HoverTouch } {
    return this._focusRules.later(
      el,
      (selector) => this._compile(selector),
      below,
    );
  }

  /**
   * The elements whose `:has()` may have changed its answer as `el` was
   * hovered or left: the ancestors of it a compound whose `:has()` tests
   * the pointer names, and their earlier siblings and its own where the
   * argument starts at a sibling — a superset, which is restyled and found
   * the same where it did not. Into `into`, each with whether its later
   * siblings can change with it (`hoverTouches`).
   */
  hoverAnchors(el: Element, into: Map<Element, HoverTouch>): void {
    this._hoverRules.anchors(el, into, (selector) => this._compile(selector));
  }

  /** `hoverAnchors` for the focus: `form:has(input:focus)`'s form. */
  focusAnchors(el: Element, into: Map<Element, HoverTouch>): void {
    this._focusRules.anchors(el, into, (selector) => this._compile(selector));
  }

  /**
   * What a change to an element's attribute can restyle (`CHANGES_*`, from
   * the element), the `:has()`s whose answer it can change, and which
   * pseudo-elements' rules test it — or null where that cannot be said:
   * where a selector tests the attribute somewhere a change reaches
   * elements no compound names (`CHANGES_ANYWHERE`).
   *
   * A document with shadow trees is answered as one without: every tree's
   * rules are noted in the one index, so what a change reaches is said of
   * all of them at once, and a tree's element is restyled by its tree's
   * rules alone. Next.js mounts one tree on every page, its route
   * announcer, which no sheet styles. A rule at a tree's edge is noted
   * as reaching below across it (`MutationRules.noteEdge`): GitHub's
   * `<tool-tip>` brings a tree of `:host()` rules, and every change
   * restyled the whole page while one did.
   *
   * A class's or an id's change is the tokens that came or went, where the
   * old value is known (`was`), and every class's or id's where it is not
   * (`undefined`): a class a selector tests that the element lost is as
   * much a change as one it took. An attribute selector is a change where
   * it answers otherwise for the value the attribute had than for the one
   * it has (`_flips`): Primer's `[class*=PricingOptions__item]` is no
   * change of a heading's class, and made every one of them unscopable.
   */
  attributeChange(
    name: string,
    was: string | null | undefined,
    now: string | null,
  ): AttributeReach | null {
    const rules = this._changeRules;
    let bits = 0;
    let pseudo: 0 | 1 | 2 = 0;
    const found: ReadonlySet<HasAnchor>[] = [];
    // what the reach below the element can restyle, and among what comes
    // after it: the subjects of every rule that tests the change there, or
    // everything
    let below: Set<string> | null = new Set();
    let later: Set<string> | null = new Set();
    const add = (key: string): void => {
      const own = rules.bits(key);
      if (own & CHANGES_BELOW && below) {
        const subjects = rules.below(key);
        if (!subjects) below = null;
        else for (const s of subjects) below.add(s);
      }
      if (own & CHANGES_LATER && later) {
        const subjects = rules.later(key);
        if (!subjects) later = null;
        else for (const s of subjects) later.add(s);
      }
      bits |= own;
      const p = rules.pseudo(key);
      if (p > pseudo) pseudo = p;
      const anchors = rules.anchors(key);
      if (anchors) found.push(anchors);
    };
    // a class or an id, as the rules spell it: any case of it in quirks
    // mode, where they match with no regard to ASCII case
    const keyed = (key: string): void => {
      if (!this.quirks) add(key);
      else for (const named of rules.folded(key)) add(named);
    };
    add(`a:${name}`);
    // what an `attr()` reads by a name not known until it is read
    add('a:*');
    const called = this._callAttributes;
    if (called?.has(asciiLower(name)) || called?.has('*')) add('a:()');
    const tests = rules.tests(name);
    if (tests) {
      // an element with the value it had and one with the value it has, by
      // how a selector spells the attribute's name
      const holders = new Map<string, [Element, Element]>();
      for (const key of tests) {
        if (was === undefined || this._flips(key, was, now, holders)) add(key);
      }
    }
    // an element made up with an attribute says nothing of a namespace,
    // which is what's around it as well, so any change may be one
    const namespaced = rules.namespacedTests(name);
    if (namespaced) for (const key of namespaced) add(key);
    if (name === 'class') {
      if (was === undefined) {
        below = null;
        later = null;
        bits |= rules.anyClass;
        if (rules.anyClassPseudo > pseudo) pseudo = rules.anyClassPseudo;
        found.push(rules.anyClassAnchors);
      } else {
        const before = new Set(classesOf(was));
        const after = new Set(classesOf(now));
        for (const c of before) if (!after.has(c)) keyed(`c:${c}`);
        for (const c of after) if (!before.has(c)) keyed(`c:${c}`);
      }
    } else if (name === 'id') {
      if (was === undefined) {
        below = null;
        later = null;
        bits |= rules.anyId;
        if (rules.anyIdPseudo > pseudo) pseudo = rules.anyIdPseudo;
        found.push(rules.anyIdAnchors);
      } else {
        if (was) keyed(`i:${was}`);
        if (now) keyed(`i:${now}`);
      }
    }
    if (bits & CHANGES_ANYWHERE) return null;
    // `add` may have set them null, which the compiler does not see
    const narrowed = below as Set<string> | null;
    const after = later as Set<string> | null;
    return {
      bits,
      pseudo,
      anchors: this._changeAnchors(found),
      below: narrowed && narrowed.size ? this._subjectsMatcher(narrowed) : null,
      later: after && after.size ? this._subjectsMatcher(after) : null,
    };
  }

  /**
   * Whether an attribute selector (a `v:` key) answers otherwise for the
   * value its attribute had (`was`, null for none) than for the one it has
   * (`now`): asked of an element with that attribute alone, which is all
   * one reads, by css-select, so its case rules and its operators are the
   * matcher's own. True where css-select refuses it.
   */
  private _flips(
    key: string,
    was: string | null,
    now: string | null,
    holders: Map<string, [Element, Element]>,
  ): boolean {
    let test = this._attributeTests.get(key);
    if (test === undefined) {
      test = this._compile(key.slice(key.indexOf('\u0000') + 1));
      this._attributeTests.set(key, test);
    }
    if (!test) return true;
    // the element asked is HTML's, whose value may be folded, and a change of
    // case alone is one to any other (`foldedAttribute`)
    if (was && now && was !== now && asciiLower(was) === asciiLower(now)) {
      return true;
    }
    const written = attributeNameAsWritten(
      key.slice(key.indexOf('\u0000') + 2, -1),
    );
    let pair = holders.get(written);
    if (!pair) {
      const names = [written, asciiLower(written)];
      pair = [holding(names, was), holding(names, now)];
      holders.set(written, pair);
    }
    return test(pair[0]) !== test(pair[1]);
  }

  /** The anchors in `sets`, as one set to ask elements about; null for
   *  none. A set a key keeps is kept as it is, and asked as one set for
   *  as long as the cascade lives. */
  private _changeAnchors(
    sets: readonly ReadonlySet<HasAnchor>[],
  ): ChangeAnchors | null {
    const full = sets.filter((set) => set.size > 0);
    if (!full.length) return null;
    let set: ReadonlySet<HasAnchor> = full[0];
    if (full.length > 1) {
      const union = new Set<HasAnchor>();
      for (const one of full) for (const a of one) union.add(a);
      set = union;
    }
    let anchors = this._anchorSets.get(set);
    if (!anchors) {
      anchors = new ChangeAnchors(
        [...set],
        (anchor) => {
          let match = this._anchorMatchers.get(anchor);
          if (match === undefined) {
            match = this._compile(anchor.compound);
            this._anchorMatchers.set(anchor, match);
          }
          return match;
        },
        (subject) => this._subjectsMatcher(new Set([subject])),
        this.quirks,
      );
      this._anchorSets.set(set, anchors);
    }
    return anchors;
  }

  /** Whether a rule reads what a control holds or what is around it
   *  (`controlsReached`): one with none is told nothing of it, and typing
   *  in a field restyles nothing. */
  get readsControls(): boolean {
    return this._reads('a:-rx-form');
  }

  /** Whether a rule reads what a slot has (`slotsReached`). */
  get readsSlotted(): boolean {
    return this._reads('a:-rx-slotted');
  }

  /** Whether a rule reads a direction a text can turn (`directionHolder`),
   *  or a hint does (`autoDirected`). */
  get readsDirection(): boolean {
    return this.directionHinted || this._reads('a:-rx-dir');
  }

  /** Whether an element whose direction is its text's has been styled, its
   *  `direction` a hint from its text (`presentationHints`): a text that
   *  turns has it styled again. */
  directionHinted = false;

  private _reads(key: string): boolean {
    const rules = this._changeRules;
    return !!rules.bits(key) || !!rules.anchors(key);
  }

  /** Whether a rule reaches across a shadow tree's edge, so that a
   *  change reaches across one below the element it is made to
   *  (`MutationRules.crossesTrees`). */
  get changesCrossTrees(): boolean {
    return this._changeRules.crossesTrees;
  }

  /** Whether a `:has()` is in any rule: what an element holds, wherever it
   *  is — inside a drawing too — may be what one asks. */
  get asksWhatElementsHold(): boolean {
    return this._changeRules.asksHas;
  }

  /**
   * What a change to what an element holds can restyle, from that element
   * (`CHANGES_*`): the selectors that read what an element holds —
   * `:empty`, `:first-child` and their kin — or its text, `:contains()`,
   * where `text` says the change was a text's; and the children after
   * what came or went, where a sibling combinator is in play. And every `:has()`
   * that asks what an element holds or where it sits, and those that ask
   * only of the elements their subject can be where `nodes`, what came or
   * went, holds one (`MutationRules.held`). Null as `attributeChange`.
   */
  treeChange(
    text = false,
    nodes: readonly AnyNode[] = EMPTY_NODES,
  ): TreeReach | null {
    const rules = this._changeRules;
    if (rules.hasAnywhere) return null;
    // A child coming or going changes where its siblings sit and how they
    // line up, which a sibling combinator reaches past: the holder's
    // children and what is in them. Its own later siblings only a test of
    // what it holds before one reaches (`'h'`), and a text's change only
    // that and a test of text: a script a page puts in its `<head>`
    // restyled the whole `<body>` wherever a page had a `+`.
    const sits = text ? 0 : rules.bits('s');
    let bits = sits | rules.bits('h');
    if (text) bits |= rules.bits('t');
    if ((bits | rules.bits('s')) & CHANGES_ANYWHERE) return null;
    const kidsLater = !text && (sits & CHANGES_LATER) !== 0;
    let later = rules.bits('h') & CHANGES_LATER;
    if (text) later |= rules.bits('t') & CHANGES_LATER;
    bits = (bits & ~CHANGES_LATER) | later;
    const asked =
      (text ? rules.anchors('x') : rules.anchors('s')) ?? EMPTY_ANCHORS;
    // Below the holder, a test of what an element holds or where it sits
    // reaches from an element its compound names, and what there its
    // rule's subject does: the webmail page's split buttons hide a
    // separator `.button:not(:first-child) .content`, and every popup it
    // put in its `<body>` restyled and built all 13,000 of its elements.
    const below =
      bits & CHANGES_BELOW && !(text && rules.bits('t') & CHANGES_BELOW)
        ? this._treeBelow()
        : null;
    // and of the holder and its children themselves, the ones a subject's
    // compound names: what else a child coming or going holds and sits
    // beside is no test of where it is
    const self =
      bits & CHANGES_SELF && !(text && rules.bits('t') & CHANGES_SELF)
        ? this._treeSelf()
        : null;
    return {
      bits,
      kidsLater,
      followers: !text && rules.siblings,
      siblings: rules.siblings ? this._siblingReach() : null,
      below,
      self,
      later: kidsLater ? this._treeLater() : null,
      // a text's own tests are of no holder this says
      holderLater:
        later && !(text && rules.bits('t') & CHANGES_LATER)
          ? this._treeHolderLater()
          : null,
      anchors: this._changeAnchors([
        text ? asked : this._heldReached(asked, nodes),
      ]),
      pseudo: rules.treePseudo,
    };
  }

  private _heldIds = new Map<HasAnchor, number>();
  private _heldSets = new Map<string, Set<HasAnchor>>();

  /**
   * `sits` and the anchors that ask what an element holds only of the
   * elements their subject can be (`MutationRules.held`) whose subjects an
   * element in `nodes`, or in what they hold, matches: as one set, the same
   * set for the same anchors, which `_changeAnchors` keeps as one. Past
   * `HELD_WALK` elements, every one of them, as though each matched. One
   * that asks only so many levels down (`HasAnchor.levels`) is reached
   * only by what is no further into what came than that: the rest of it
   * came with it, and is styled whole. A dialog Apple's pages move into the
   * `<body>` holds a `.caption-primary`, which `:has(>.caption-primary)`
   * asks of the `<body>`'s children alone.
   */
  private _heldReached(
    sits: ReadonlySet<HasAnchor>,
    nodes: readonly AnyNode[],
  ): ReadonlySet<HasAnchor> {
    const held = this._changeRules.held();
    if (!held.size || !nodes.length) return sits;
    const pending = new Map<HasAnchor, ((el: Element) => boolean) | null>();
    for (const [anchor, subjects] of held) {
      pending.set(anchor, this._subjectsMatcher(subjects));
    }
    const reached: HasAnchor[] = [];
    const reach = (anchor: HasAnchor): void => {
      reached.push(anchor);
      pending.delete(anchor);
    };
    // what css-select refuses is reached by anything
    for (const [anchor, match] of pending) if (!match) reach(anchor);
    const stack: [AnyNode, number][] = nodes.map((node) => [node, 1]);
    let walked = 0;
    while (stack.length && pending.size) {
      const [node, depth] = stack.pop()!;
      if (!isTag(node)) continue;
      if ((walked += 1) > HELD_WALK) {
        // what is left to walk is no shallower than what the stack holds
        let left = depth;
        for (const [, at] of stack) if (at < left) left = at;
        for (const anchor of [...pending.keys()]) {
          if ((anchor.levels ?? Infinity) >= left) reach(anchor);
        }
        break;
      }
      let deeper = false;
      for (const [anchor, match] of pending) {
        const levels = anchor.levels ?? Infinity;
        if (depth <= levels && match!(node)) reach(anchor);
        else if (depth < levels) deeper = true;
      }
      if (!deeper) continue;
      for (const child of node.children) stack.push([child, depth + 1]);
    }
    if (!reached.length) return sits;
    for (const anchor of reached) {
      if (!this._heldIds.has(anchor)) {
        this._heldIds.set(anchor, this._heldIds.size);
      }
    }
    const key = `${sits.size} ${reached
      .map((anchor) => this._heldIds.get(anchor)!)
      .sort((a, b) => a - b)
      .join(' ')}`;
    let set = this._heldSets.get(key);
    if (!set) {
      set = new Set([...sits, ...reached]);
      this._heldSets.set(key, set);
    }
    return set;
  }

  /**
   * What putting children in at the end of an element, or writing on to
   * the text that ends one, can restyle besides what is new (`treeChange`
   * for any change of what one holds), from where (`CHANGES_*`): `empty`,
   * from the element, what tests whether it holds anything, `:empty` and
   * its kin, and of those `blank`, whether it holds text; `text`, from the
   * element, a test of its text; `last`, from the children before what
   * came that were last, or last of their type — `:last-child` and its kin;
   * and `every`, from every child before it — what counts from the end,
   * `:nth-last-child()`. A sibling combinator reaches only what is after
   * the child it follows, which is what came. And every `:has()`. Null as
   * `attributeChange`.
   */
  appendChange(): AppendReach | null {
    const rules = this._changeRules;
    if (rules.hasAnywhere) return null;
    const empty = rules.bits('h');
    const blank = rules.bits('k');
    const text = rules.bits('t');
    const last = rules.bits('e');
    const every = rules.bits('n');
    if ((empty | text | last | every | rules.bits('s')) & CHANGES_ANYWHERE) {
      return null;
    }
    return {
      empty,
      blank,
      text,
      last,
      every,
      anchors: this._changeAnchors([rules.everyAnchor]),
      pseudo: rules.treePseudo,
    };
  }

  private _subjects = new Map<string, ((el: Element) => boolean) | null>();

  /** One matcher for a set of stable compounds (`AttributeReach.below`),
   *  kept for the cascade's life; null where css-select refuses it. */
  /** `TreeReach.below` for this cascade's rules: what the tests of what an
   *  element holds and where it sits above a subject are of
   *  (`MutationRules.tested`), and those subjects; null where a compound
   *  could not be compiled. */
  private _treeBelow(): TreeBelow | null {
    if (this._treeBelowKept !== undefined) return this._treeBelowKept;
    const rules = this._changeRules;
    let subjects: Set<string> | null = new Set();
    for (const key of ['s', 'h']) {
      if (!(rules.bits(key) & CHANGES_BELOW)) continue;
      const below = rules.below(key);
      if (!below) subjects = null;
      else if (subjects) for (const one of below) subjects.add(one);
    }
    const tested = this._treeTested('below');
    this._treeBelowKept = tested && {
      ...tested,
      subjects:
        subjects && subjects.size ? this._subjectsMatcher(subjects) : null,
    };
    return this._treeBelowKept;
  }

  private _treeBelowKept: TreeBelow | null | undefined = undefined;

  /** `TreeReach.self` for this cascade's rules. */
  private _treeSelf(): TreeTested | null {
    if (this._treeSelfKept === undefined) {
      this._treeSelfKept = this._treeTested('self');
    }
    return this._treeSelfKept;
  }

  private _treeSelfKept: TreeTested | null | undefined = undefined;

  /** `TreeReach.later` for this cascade's rules: every child, where a
   *  compound could not be compiled. */
  private _treeLater(): KidTests {
    if (this._treeLaterKept === undefined) {
      this._treeLaterKept = this._treeTested('later')?.kids ?? EVERY_KID;
    }
    return this._treeLaterKept;
  }

  private _treeLaterKept: KidTests | undefined = undefined;

  /** `TreeReach.holderLater` for this cascade's rules: null where a
   *  compound could not be compiled. */
  private _treeHolderLater(): TreeBelow | null {
    if (this._treeHolderLaterKept !== undefined) {
      return this._treeHolderLaterKept;
    }
    const tested = this._treeTested('later');
    const subjects = this._changeRules.later('h');
    this._treeHolderLaterKept = tested && {
      ...tested,
      subjects:
        subjects && subjects.size ? this._subjectsMatcher(subjects) : null,
    };
    return this._treeHolderLaterKept;
  }

  private _treeHolderLaterKept: TreeBelow | null | undefined = undefined;

  /** `TreeReach.siblings` for this cascade's rules: any element, where a
   *  compound could not be compiled. */
  private _siblingReach(): SiblingReach {
    if (this._siblingReachKept) return this._siblingReachKept;
    const rules = this._changeRules;
    const pairsOf = (
      pairs: ReadonlyMap<string, ReadonlySet<string> | null>,
    ): SiblingPair[] =>
      [...pairs].map(([lead, trails]) => ({
        lead:
          lead === '*'
            ? true
            : (this._subjectsMatcher(new Set([lead])) ?? true),
        trail: trails === null ? true : (this._subjectsMatcher(trails) ?? true),
      }));
    this._siblingReachKept = {
      tilde: pairsOf(rules.tilde),
      plus: pairsOf(rules.plus),
    };
    return this._siblingReachKept;
  }

  private _siblingReachKept: SiblingReach | null = null;

  /** What the tests of what an element holds and where it sits are of,
   *  where they reach (`MutationRules.tested`), as matchers; null where
   *  one could not be compiled. */
  private _treeTested(at: 'self' | 'below' | 'later'): TreeTested | null {
    const rules = this._changeRules;
    const one = (set: ReadonlySet<string> | null | undefined): Tested | null =>
      set === undefined
        ? false
        : set === null
          ? true
          : this._subjectsMatcher(set);
    const holder = one(rules.tested(at, 'holder'));
    if (holder === null) return null;
    const kids = {} as Record<Counting, Tested>;
    for (const counting of COUNTINGS) {
      const tested = one(rules.tested(at, counting));
      if (tested === null) return null;
      kids[counting] = tested;
    }
    return { holder, kids };
  }

  private _subjectsMatcher(
    subjects: ReadonlySet<string>,
  ): ((el: Element) => boolean) | null {
    const key = [...subjects].sort().join(', ');
    let match = this._subjects.get(key);
    if (match === undefined) {
      match = this._compile(key);
      this._subjects.set(key, match);
    }
    return match;
  }

  /**
   * The rules that match `el`, as a developer's tools list them: the
   * element's own `style` first, then the rules of its tree in the order
   * they win — the author's before the user agent's, a later layer before
   * an earlier, the more specific first and, of two alike, the later — and
   * HTML's presentational hints, each with its declarations as written and
   * whether it is under media. Under the media as they hold now, and with
   * the pointer and the focus where they are (`HtmlHandle.matchedRules`).
   * Which declaration wins a property is the reader's to work out from the
   * order: `!important` turns it round, as it does in the cascade.
   */
  matchedRules(el: Element): MatchedRule[] {
    // the rules at a shadow tree's edge — `:host`, `::slotted()` — are
    // kept apart from the indexes, under ids of their own, and not listed
    const ids: number[] = [];
    this._matchInto(this._index, el, null, ids);
    // made again where the index has grown since
    let byId = this._rulesById;
    if (!byId || byId.size !== this._index.size) {
      byId = new Map();
      for (const indexed of this._index.all()) byId.set(indexed.id, indexed);
      this._rulesById = byId;
    }
    const seen = new Set<number>();
    const rules: StyleRule[] = [];
    for (const id of ids) {
      const indexed = byId.get(id);
      if (!indexed || seen.has(id)) continue;
      seen.add(id);
      rules.push(indexed.rule);
    }
    rules.sort(
      (a, b) =>
        Number(a.order < 0) - Number(b.order < 0) ||
        compareLayers(b.layer, a.layer) ||
        b.specificity - a.specificity ||
        b.order - a.order,
    );
    const written = (declarations: readonly Declaration[]) =>
      declarations
        .filter((d) => !d.computed)
        .map((d) => ({
          property: d.prop,
          value: d.value,
          important: d.important,
        }));
    const out: MatchedRule[] = [];
    const inline = attr(el, 'style');
    if (inline) {
      out.push({
        selector: null,
        origin: 'inline',
        specificity: [1, 0, 0],
        media: null,
        declarations: written(parseDeclarations(inline)),
        source: null,
      });
    }
    let sources = this._sourceOf;
    if (!sources) {
      sources = this._sourceOf = new Map();
      for (const sheet of this._sheets) {
        if (!sheet.source) continue;
        for (const rule of sheet.rules) sources.set(rule, sheet.source);
      }
    }
    for (const rule of rules) {
      const spec = rule.specificity;
      const sheet = sources.get(rule);
      out.push({
        selector: rule.written ?? rule.selector,
        origin: rule.order < 0 ? 'user-agent' : 'author',
        specificity: [
          Math.floor(spec / 1_000_000),
          Math.floor(spec / 1_000) % 1_000,
          spec % 1_000,
        ],
        media: rule.media ? mediaText(rule.media) : null,
        declarations: written(rule.declarations),
        source:
          sheet && rule.at !== undefined ? ruleSource(sheet, rule.at) : null,
      });
    }
    const hints = presentationHints(
      el,
      this.dimensionSource,
      this.frameElement,
      this.hintUrl,
    );
    if (hints.length) {
      // above the user agent's rules, as the cascade has them
      const ua = out.findIndex((r) => r.origin === 'user-agent');
      out.splice(ua < 0 ? out.length : ua, 0, {
        selector: null,
        origin: 'presentation',
        specificity: [0, 0, 0],
        media: null,
        declarations: written(hints),
        source: null,
      });
    }
    return out;
  }

  /** The sheets the document is styled by, in the cascade's order, each one
   *  what a rule's `source.sheet` is (`HtmlHandle.styleSheets`): an imported
   *  sheet before the one importing it, and the shadow trees' after the
   *  document's. */
  sheetSources(): SheetSource[] {
    const out: SheetSource[] = [];
    for (const sheet of this._sheets) {
      if (sheet.source) out.push(sheet.source);
    }
    return out;
  }

  /**
   * The classes, or the ids, that would bring one more of the author's
   * rules onto `el` were it to carry them, besides what it has: each name a
   * rule's subject asks for, where the rule's selector matches the element
   * as though it had that name too — a class added to its classes, an id
   * in place of its own — under the media as they hold now, with the
   * pointer and the focus taken to be wherever the rule wants them. What a
   * developer's tools offer as a class or an id is typed: only a name some
   * style would answer (`HtmlHandle.namesThatStyle`).
   *
   * Each rule is matched through an adapter of its own, which answers the
   * element's attribute with the name in it, compiled for the question and
   * keeping no answer: no matcher of the cascade's is asked, nothing it
   * keeps is touched, and the element is not changed.
   */
  namesThatStyle(el: Element, attribute: 'class' | 'id'): string[] {
    const own = (el.attribs[attribute] ?? '').split(/\s+/).filter(Boolean);
    const have = new Set(own);
    const scope = (this._scoped ? this._treeInfo(el) : this._docInfo).rules.id;
    // the rules whose subject asks for a name the element does not have
    const asking = new Map<string, StyleRule[]>();
    for (const indexed of this._index.all()) {
      if (indexed.scope === UA_SCOPE) continue;
      if (this._scoped && indexed.scope !== scope) continue;
      for (const name of subjectNames(indexed.rule.selector, attribute)) {
        if (have.has(name)) continue;
        let rules = asking.get(name);
        if (!rules) asking.set(name, (rules = []));
        rules.push(indexed.rule);
      }
    }
    if (!asking.size) return [];
    let trying = '';
    const value = (): string =>
      attribute === 'class' ? [...own, trying].join(' ') : trying;
    const base = this._adapter;
    const adapter: CssSelectAdapter = {
      ...base,
      getAttributeValue: (e: Element, name: string) =>
        e === el && name === attribute
          ? value()
          : base.getAttributeValue(e, name),
      hasAttrib: (e: Element, name: string) =>
        (e === el && name === attribute) || base.hasAttrib(e, name),
    };
    const width = this.viewportWidth / this.scale;
    const height = this.viewportHeight / this.scale;
    const matchers = new Map<StyleRule, ((e: Element) => boolean) | null>();
    const matcherOf = (rule: StyleRule) => {
      if (matchers.has(rule)) return matchers.get(rule)!;
      let match: ((e: Element) => boolean) | null = null;
      try {
        // a state the user can put an element in is one it can be in
        const stateless = rule.selector.replace(
          /:(?:hover|active|focus(?:-visible|-within)?)(?![\w-])/gi,
          ':is(*)',
        );
        match = compileSelector(
          stateless,
          adapter,
          this._pseudos,
          false,
          this._nameCase,
        );
      } catch {
        match = null;
      }
      matchers.set(rule, match);
      return match;
    };
    const out: string[] = [];
    for (const [name, rules] of asking) {
      trying = name;
      for (const rule of rules) {
        if (
          !mediaMatches(
            rule.media,
            width,
            this.preferredScheme,
            height,
            this.scale,
            this.reader,
            this.scripting,
            this.screen,
            this.display,
          )
        ) {
          continue;
        }
        if (matcherOf(rule)?.(el)) {
          out.push(name);
          break;
        }
      }
    }
    return out.sort();
  }

  /** How this cascade's selectors match names (`NameCase`). */
  private get _nameCase(): NameCase {
    return this.xml || (this.quirks && 'quirks');
  }

  /** An id or a class as this cascade's names are compared, folded to
   *  ASCII lower case in quirks mode (`RuleIndex.fold`). */
  private _fold(name: string): string {
    return this.quirks ? asciiLower(name) : name;
  }

  /** An index made after the constructor, filing as its own do. */
  private _newIndex(self = false): RuleIndex {
    const index = new RuleIndex(self);
    index.fold = this.quirks;
    return index;
  }

  /** A selector compiled as a rule's is, or null where css-select refuses
   *  it, as a rule it refuses drops out of the cascade. */
  private _compile(selector: string): ((el: Element) => boolean) | null {
    try {
      return compileSelector(
        selector,
        this._adapter,
        this._pseudos,
        true,
        this._nameCase,
      );
    } catch {
      return null;
    }
  }

  /** Whether a rule at a shadow tree's edge styles a pseudo-element: what
   *  a restyle in place of an edge's move cannot reach (`_restyleHover`). */
  get pseudoAtEdges(): boolean {
    for (const which of this._scopedPseudos) if (which !== '') return true;
    return false;
  }

  /**
   * The elements whose styles a viewport `from` device pixels wide and one
   * `to` wide make differently, for a resize that crossed a breakpoint:
   * each one a rule matches whose media hold at one width and not at the
   * other, or a pseudo-element of it is — or null where that cannot be
   * told from the rules here, as for a rule at a shadow tree's edge or a
   * `@keyframes` under a media query. A shadow tree's own rules are in the
   * indexes, filed under the tree, and the walk goes into every tree. A
   * band changes few elements: Wikipedia's 1120px
   * breakpoint turns 55 rules over, which match 27 of 4,386 elements, and
   * its 1400px one 2, which match none — where every element was styled
   * again and every box built again.
   */
  crossed(
    from: number,
    to: number,
    root: { children?: readonly unknown[] },
    /** The viewport's height before and after, which a query on it or on
     *  the aspect ratio reads. */
    fromHeight = this.viewportHeight,
    toHeight = this.viewportHeight,
    /** What the document's drawings name, asked as `addedReach` asks it. */
    named: ReadonlySet<Element> = NO_ELEMENTS,
  ): Set<Element> | null {
    const answers = (
      media: MediaCondition[][] | null,
      width: number,
      height: number,
    ): boolean =>
      mediaMatches(
        media,
        width / this.scale,
        this.preferredScheme,
        height / this.scale,
        this.scale,
        this.reader,
        this.scripting,
        this.screen,
        this.display,
      );
    for (const list of [
      this._mediaOutsideRules,
      this._keyframeMedia,
      this._propertyMedia,
    ]) {
      for (const media of list) {
        if (answers(media, from, fromHeight) !== answers(media, to, toHeight)) {
          return null;
        }
      }
    }
    const holds = (rule: StyleRule, width: number, height: number): boolean =>
      answers(rule.media, width, height);
    const turned = this._newIndex();
    for (const index of [this._index, ...Object.values(this._pseudo)]) {
      for (const indexed of index.withMedia) {
        if (
          holds(indexed.rule, from, fromHeight) !==
          holds(indexed.rule, to, toHeight)
        ) {
          turned.adopt(indexed);
        }
      }
    }
    const reached = new Set<Element>();
    if (!turned.size) return reached;
    const stack: unknown[] = [...(root.children ?? [])];
    while (stack.length) {
      const node = stack.pop();
      if (!isElement(node as never)) continue;
      const el = node as Element;
      if (turned.reaches(el)) {
        const matched: number[] = [];
        this._matchInto(turned, el, null, matched, undefined, false, true);
        if (matched.length) reached.add(el);
      }
      for (const child of el.children) stack.push(child);
      // and the tree it hosts, whose rules are asked of its elements alone
      // (`_matchInto`): MDN's pages are custom elements with trees of their
      // own, and every breakpoint a drag crossed styled the page again
      const shadow = this._scoped ? shadowRootOf(el) : null;
      if (shadow) for (const child of shadow.children) stack.push(child);
    }
    for (const top of named) this._reachInCopy(turned, top, reached);
    return reached;
  }

  /**
   * The elements the rules `added` can style, for a cascade made again
   * where all the sheets did is add them (`HtmlViewNode._sheetsAdded`):
   * each one an added rule's selector matches, whatever media it is under,
   * or whose pseudo-element it does — the rest are styled as they were, by
   * the rules they were. Found as `crossed` finds what a breakpoint turns
   * rules on and off for, from the rules this cascade filed, where each is
   * known by its declarations, which a pseudo-element's rule keeps: an added
   * rule is in a sheet no cascade had filed. Null where one is in neither
   * `_index` nor `_pseudo`: a rule at a shadow tree's edge, a highlight's, a
   * view transition's.
   *
   * What a drawing names is asked as a `<use>` copies it as well, in a tree
   * of its own (`_copyTop`), which a rule can match where it matches nothing
   * where the element stands: `symbol:first-child rect` of any symbol, since
   * nothing is beside a copy.
   */
  addedReach(
    added: readonly StyleRule[],
    root: { children?: readonly unknown[] },
    /** Whether the markup writes no `<html>`, and a style the cascade makes
     *  stands for the root's: one no element's rules are asked for, which
     *  a rule that may match the root changes (`impliedHtml`). */
    impliedRoot = false,
    /** What the document's drawings name (`namedBy`). */
    named: ReadonlySet<Element> = NO_ELEMENTS,
  ): Set<Element> | null {
    const reached = new Set<Element>();
    if (!added.length) return reached;
    if (impliedRoot) {
      for (const rule of added) {
        const key = rightmostKey(rule.selector);
        if (
          key.kind === 'root' ||
          key.kind === 'any' ||
          (key.kind === 'tag' && key.name === 'html')
        ) {
          return null;
        }
      }
    }
    const declarations = new Set(added.map((rule) => rule.declarations));
    const turned = this._newIndex();
    for (const indexed of this._latest) {
      if (declarations.has(indexed.rule.declarations)) turned.adopt(indexed);
    }
    if (turned.size < added.length) return null;
    const stack: unknown[] = [...(root.children ?? [])];
    while (stack.length) {
      const node = stack.pop();
      if (!isElement(node as never)) continue;
      const el = node as Element;
      if (turned.reaches(el)) {
        const matched: number[] = [];
        this._matchInto(turned, el, null, matched, undefined, false, true);
        if (matched.length) reached.add(el);
      }
      for (const child of el.children) stack.push(child);
      const shadow = this._scoped ? shadowRootOf(el) : null;
      if (shadow) for (const child of shadow.children) stack.push(child);
    }
    for (const top of named) this._reachInCopy(turned, top, reached);
    return reached;
  }

  /** What in the copy a `<use>` makes of `top` the rules of `turned` match,
   *  put in `reached`. */
  private _reachInCopy(
    turned: RuleIndex,
    top: Element,
    reached: Set<Element>,
  ): void {
    this._copyTop = top;
    try {
      const stack: AnyNode[] = [top];
      for (let at = stack.pop(); at; at = stack.pop()) {
        if (!isTag(at)) continue;
        if (!reached.has(at) && turned.reaches(at)) {
          const matched: number[] = [];
          this._matchInto(turned, at, null, matched, undefined, true, true);
          if (matched.length) reached.add(at);
        }
        for (const child of at.children) stack.push(child);
      }
    } finally {
      this._copyTop = null;
    }
  }

  /** Which media band a viewport of device pixels falls in: the width's
   *  among the breakpoints, and the answer of each condition on the height
   *  or the aspect ratio. Two viewports in the same band produce identical
   *  styles, which is what lets a resize skip restyling. Tailwind's docs
   *  have an `(orientation: portrait)`, and read as a `vw` it styled the
   *  page again at every step of a drag. */
  mediaBand(width: number, height: number): string {
    const cssWidth = width / this.scale;
    const display = this._displayAt(width, height);
    let band = 0;
    for (const bp of this.breakpoints) {
      if (cssWidth >= bp) band += 1;
      else break;
    }
    let key = String(band);
    for (const c of this._sized) {
      key += mediaMatches(
        [[c]],
        cssWidth,
        this.preferredScheme,
        height / this.scale,
        this.scale,
        this.reader,
        this.scripting,
        this.screen,
        display,
      )
        ? '1'
        : '0';
    }
    // the viewport's segments move with its size, which no breakpoint says
    if (display) key += ` ${this._displayMade!.key}`;
    return key;
  }

  /**
   * The `@position-try` rule a position option's name finds, and the tree
   * it is in, or null. Its name is tree-scoped, as a `@keyframes` name is
   * (CSS Shadow 1, 3.5): looked for in the tree whose rule named it, then
   * in each tree around that one out to the document's.
   */
  private _positionTry(
    name: string,
    tree: ShadowRoot | null,
  ): { declarations: Declaration[]; tree: ShadowRoot | null } | null {
    for (let root = tree; root; root = shadowRootAround(root.host)) {
      const found = this._rootInfo(root).rules.positionTries.get(name);
      if (found) return { declarations: found.declarations, tree: root };
    }
    const found = this._document.positionTries.get(name);
    return found ? { declarations: found.declarations, tree: null } : null;
  }

  /**
   * The `@keyframes` an animation's name finds, or null. A name is
   * tree-scoped (CSS Scoping 1, 3.5): it is looked for in the tree whose
   * rule named it — `tree`, null for the document's (`animationTree`) —
   * and then in each tree around that one out to the document's, so a
   * shadow tree's `@keyframes` is its own, and a `::part()` rule of the
   * page's names the page's whatever the part's tree has.
   */
  keyframes(
    name: string,
    tree: ShadowRoot | null = null,
  ): KeyframesRule | null {
    const made = this.transitionKeyframes?.get(name);
    if (made) return made;
    for (let root = tree; root; root = shadowRootAround(root.host)) {
      const found = this._keyframesIn(this._rootInfo(root).rules, name);
      if (found) return found;
    }
    return this._keyframesIn(this._document, name);
  }

  /**
   * The `@keyframes` of a name one tree has, or null: of its rules of the
   * name whose media hold, the one in the latest layer — no layer
   * outranking any, as for a style rule — and the last of those, but that
   * an `@-webkit-keyframes` never takes the place of an `@keyframes`, as in
   * Blink (`ScopedStyleResolver::AddKeyframeStyle`).
   */
  private _keyframesIn(rules: TreeRules, name: string): KeyframesRule | null {
    const named = rules.keyframes.get(name);
    if (!named) return null;
    const width = this.viewportWidth / this.scale;
    const height = this.viewportHeight / this.scale;
    let found: KeyframesRule | null = null;
    for (const rule of named) {
      if (
        !mediaMatches(
          rule.media,
          width,
          this.preferredScheme,
          height,
          this.scale,
          this.reader,
          this.scripting,
          this.screen,
          this.display,
        )
      ) {
        continue;
      }
      if (found) {
        const by = compareLayers(rule.layer, found.layer);
        if (by < 0 || (by === 0 && rule.prefixed && !found.prefixed)) {
          continue;
        }
      }
      found = rule;
    }
    return found;
  }

  /**
   * The `@function` a call of `name` in a tree finds, and the tree it is in,
   * or null (CSS Mixins 1, 2.1): the tree's own, then each tree's around it
   * out to the document's, as an animation's name is looked for.
   */
  private _functionNamed(
    name: string,
    tree: ShadowRoot | null,
  ): { fn: FunctionRule; tree: ShadowRoot | null } | null {
    for (let root = tree; root; root = shadowRootAround(root.host)) {
      const fn = this._functionIn(this._rootInfo(root).rules, name);
      if (fn) return { fn, tree: root };
    }
    const fn = this._functionIn(this._document, name);
    return fn && { fn, tree: null };
  }

  /**
   * One tree's `@function` of a name: of the rules whose media hold, the one
   * in the latest layer — no layer outranking any, as for a style rule — and
   * the last of those. A rule under a media query is read as a `vmin` is, so
   * a style that called it is computed again when the viewport moves.
   */
  private _functionIn(rules: TreeRules, name: string): FunctionRule | null {
    const named = rules.functions?.get(name);
    if (!named) return null;
    let found: FunctionRule | null = null;
    for (const rule of named) {
      if (rule.media) {
        this._viewportRead('vmin');
        if (
          !mediaMatches(
            rule.media,
            this.viewportWidth / this.scale,
            this.preferredScheme,
            this.viewportHeight / this.scale,
            this.scale,
            this.reader,
            this.scripting,
            this.screen,
            this.display,
          )
        ) {
          continue;
        }
      }
      if (found && compareLayers(rule.layer, found.layer) < 0) continue;
      found = rule;
    }
    return found;
  }

  /** A sharing key no element has: for what a box no element makes holds,
   *  a `::details-content`'s children, whose parent style is the box's and
   *  not their element's parent's (`sharedStyleFor`). */
  freshShareKey(): number {
    return this._nextShareKey++;
  }

  /** Computed styles by sharing key, for one build (`sharedStyleFor`): one
   *  map for the elements shared without matching, one for the elements
   *  shared by what they matched. */
  private _shared = new Map<string, SharedStyle>();
  /** The styles worked out under each parent's style, by what else they
   *  were worked out from, kept across builds (`_computedFor`). */
  /** The style `_computedFor` kept that a style an element was handed is
   *  a copy of, field for field, until a face changes either. */
  private _copiedFrom = new WeakMap<ComputedStyle, ComputedStyle>();
  private _computed = new WeakMap<ComputedStyle, Map<string, ComputedStyle>>();
  private _sharedByMatch = new Map<string, SharedStyle>();
  private _nextShareKey = 1;
  /** Custom property sets by what made them, for one build (`_customFor`). */
  private _customs = new Map<string, CustomProps>();
  /** The custom properties the document's `@property` rules register, the
   *  last rule for a name over any before it; null for none. */
  private _registered: Map<string, Registration> | null = null;
  /** A custom property's registration, null for none: what a transition
   *  of one runs it as (`AnimationTimeline.transition`). */
  private _registration = (name: string): Registration | null =>
    this._registered?.get(name) ?? null;
  /** The syntax a custom property is registered with, by `@property` or by
   *  a page's `CSS.registerProperty`, which Typed OM reifies its computed
   *  value by; null where it is not registered. */
  registeredSyntax(name: string): string | null {
    return this._registered?.get(name)?.syntax ?? null;
  }
  /** What the root inherits: each registered property's initial value. */
  private _registeredBase: CustomProps | null = null;
  /** The registered properties that do not inherit, with their initial
   *  values, and for each set an element inherits, those it holds at
   *  another value, which the element's own are reset from. */
  private _nonInherited: Map<string, string | null> | null = null;
  private _resets = new WeakMap<
    CustomProps,
    ReadonlyMap<string, string | null> | null
  >();
  private _ids = new WeakMap<object, number>();
  private _nextId = 1;

  /** The styles kept from the build before, while a build that keeps them
   *  runs, and what each kept element shares under in this one. */
  private _kept: KeptStyles | null = null;
  /** Whether a build is styling the document (`beginSharing`). */
  private _inBuild = false;
  /** The timeline the last build ran its animations on: the document's,
   *  where a style `pseudoStyleFor` keeps has to have been worked out. */
  private _buildTimeline: AnimationTimeline | null = null;
  private _keptShared = new Map<Element, SharedStyle>();

  /**
   * A box tree is about to be built: the styles shared in the last build
   * were computed against a pointer and a viewport that may have moved.
   *
   * With `kept`, only its `restyle` elements are matched: a build the
   * pointer asked for — a hover that moved something — changes the styles
   * of the elements the move reached, and every other element's is what it
   * was. Matching them all again was most of such a build: a frame of 550 ms
   * on a page with a Tailwind sheet, and 150 without it.
   */
  beginSharing(kept: KeptStyles | null = null): void {
    // every style there is is about to be computed: whether one holds a
    // length of the viewport's, or a `rem`, is for this build to find out
    if (!kept) {
      this._heldWidth = false;
      this._heldHeight = false;
      this._pseudoSides.clear();
      this._rootRead = 0;
      this._pseudoRoot.clear();
      this._queryRoot.clear();
    }
    this._rootMoved = false;
    this._namesKept.clear();
    this._keepNames = true;
    this._inBuild = true;
    this._buildTimeline = this.timeline;
    this._shared.clear();
    this._sharedByMatch.clear();
    // the kept styles' custom properties are the sets in here, which the
    // elements styled under them find again
    if (!kept) this._customs.clear();
    // and every element's container queries are about to be asked again
    if (!kept) this._containerReads.clear();
    this._kept = kept;
    this._keptShared.clear();
    this._newContainers.clear();
    // which tree each element is in, found again: an element a script
    // moved into another tree since the last build is styled by its rules
    this._trees = new WeakMap();
  }

  /**
   * The styles of the document are `before`'s, and go on being the ones
   * this cascade's builds keep (`_sheetsAdded`): it was made for the rules a
   * sheet added, and styles the root only if one reaches it. So the root is
   * taken over with them, and what they read of its font, which only
   * computing a style notes. A page with a font size on its `html` measured
   * every `rem` an added rule holds from the initial size, and a rule that
   * moved the root left the `rem`s kept under a `<body>` of another size.
   */
  keepsStylesOf(before: Cascade): void {
    this._root = before._root;
    this._rootRead = before._rootRead;
    this._pseudoRoot = before._pseudoRoot;
    this._queryRoot = before._queryRoot;
  }

  /** Whether an element's parent has the style it had before the build,
   *  what the element's own is computed from beside the rules (`follow`). */
  private _parentAsWas(
    el: Element,
    parentStyle: ComputedStyle,
    kept: KeptStyles,
  ): boolean {
    // the parent a style inherits from: the host above a shadow tree's
    // top, the slot a light child is assigned to
    const parent = flatParentOf(el);
    const was = parent ? kept.styles.get(parent)?.style : kept.root;
    if (
      was === undefined ||
      (was !== parentStyle && !sameStyle(was, parentStyle))
    ) {
      return false;
    }
    // a table in quirks mode reads its body's colour as well
    // (`_quirkColor`), so it is styled again where the body's style moved
    if (el.name !== 'table' || !inQuirksDocument(el)) return true;
    const body = documentBody(el);
    if (!body) return true;
    const before = kept.styles.get(body)?.style;
    const now = this.stylesOf?.(body);
    return !!before && !!now && (before === now || sameStyle(before, now));
  }

  /** The build is over: nothing later is answered from what it kept. */
  endSharing(): void {
    this._kept = null;
    this._keptShared.clear();
    this._namesKept.clear();
    this._keepNames = false;
    this._inBuild = false;
  }

  /**
   * The ids and the classes some rule asks of an ancestor (`_needsOf`),
   * as the rules are first asked of: what is known of the names above an
   * element is kept to these, so a page of utility classes keeps the few
   * its variants name — `.dark`, `.group` — and most of its elements none.
   * `_askedGen` counts the names noted, since what was worked out before
   * one was noted is short of it.
   */
  private _askedIds = new Set<string>();
  private _askedClasses = new Set<string>();
  private _askedGen = 0;

  /**
   * The asked names of an element and of every element above it, as the
   * matcher climbs to them — an element's parents, up to the root of the
   * tree it is in — kept for a build (`beginSharing`), whose elements are
   * styled from the top down and ask for their parents' in turn: one set
   * for an element and every element under it that adds no name. Outside
   * a build — a hover's restyle in place — they are worked out once for
   * each element matched and not kept, since nothing then says the
   * document has not changed under them.
   */
  private _namesKept = new Map<Element, ReadonlySet<string>>();
  private _keepNames = false;

  /** The names a rule asks of its subject's ancestors (`IndexedRule.needs`),
   *  worked out once, with each a rule had not asked before noted. */
  private _needsOf(indexed: IndexedRule): readonly string[] {
    if (indexed.needs) return indexed.needs;
    const written = ancestorKeys(indexed.rule.selector);
    // which an element's own are folded to as well, in quirks mode
    const needs = (indexed.needs = this.quirks
      ? written.map((key) => key[0] + asciiLower(key.slice(1)))
      : written);
    for (const name of needs) {
      const asked = name[0] === '#' ? this._askedIds : this._askedClasses;
      if (asked.has(name.slice(1))) continue;
      asked.add(name.slice(1));
      this._askedGen += 1;
      this._namesKept.clear();
    }
    return needs;
  }

  /** The names of `el`'s own that a rule asks of an ancestor, or null. */
  private _ownAsked(el: Element): string[] | null {
    let own: string[] | null = null;
    if (this._askedIds.size) {
      const id = attr(el, 'id');
      const key = id && this._fold(id);
      if (key && this._askedIds.has(key)) own = [`#${key}`];
    }
    if (this._askedClasses.size) {
      const className = classOf(el);
      if (className) {
        for (const name of className.split(CLASS_SPACE)) {
          const key = name && this._fold(name);
          if (key && this._askedClasses.has(key)) {
            (own ??= []).push(`.${key}`);
          }
        }
      }
    }
    return own;
  }

  /** The asked names of `el` and of everything above it (`_namesKept`). */
  private _namesAbove(el: Element): ReadonlySet<string> {
    if (!this._keepNames) {
      let names: Set<string> | null = null;
      for (let at: Element | null = el; at; at = elementParent(at)) {
        const own = this._ownAsked(at);
        if (own) for (const name of own) (names ??= new Set()).add(name);
      }
      return names ?? NO_NAMES;
    }
    const kept = this._namesKept.get(el);
    if (kept) return kept;
    // the ones not known yet, the nearest first, under the nearest that is
    const chain: Element[] = [];
    let base: ReadonlySet<string> = NO_NAMES;
    for (let at: Element | null = el; at; at = elementParent(at)) {
      const known = this._namesKept.get(at);
      if (known) {
        base = known;
        break;
      }
      chain.push(at);
    }
    // and then down: each one's are those above it and its own
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const at = chain[i];
      const own = this._ownAsked(at);
      if (own) {
        const names = new Set(base);
        for (const name of own) names.add(name);
        base = names;
      }
      this._namesKept.set(at, base);
    }
    return base;
  }

  /**
   * The document's shadow trees, each with how its sheets read — the key
   * of the `ShadowSheets` it was handed, which a tree with no sheet has as
   * `''` — as they are now: asked again whenever the document is restyled,
   * since a cascade outlives the tree it was made for where the sheets read
   * the same.
   */
  bindShadows(
    roots: ReadonlyMap<ShadowRoot, string>,
    owners: ReadonlyMap<ShadowRoot, readonly (Element | null)[]> = new Map(),
  ): void {
    this._owners = owners;
    this._bound.clear();
    this._roots.clear();
    this._trees = new WeakMap();
    for (const [root, key] of roots)
      this._bound.set(root, this._treeRules(key));
    this._scoped = this._byKey.size > 0 || roots.size > 0;
  }

  /** The rules of the shadow trees whose sheets read as `key`. */
  private _treeRules(key: string): TreeRules {
    let rules = this._byKey.get(key);
    if (!rules) {
      rules = newTreeRules(this._nextTree++);
      this._byKey.set(key, rules);
    }
    return rules;
  }

  /** What is known of a shadow tree: how deep it is, and its rules — the
   *  user agent's alone, where it was bound to none. */
  private _rootInfo(root: ShadowRoot): TreeInfo {
    let info = this._roots.get(root);
    if (info) return info;
    const outer = shadowRootAround(root.host);
    info = {
      root,
      depth: (outer ? this._rootInfo(outer).depth : 0) + 1,
      rules: this._bound.get(root) ?? this._treeRules(''),
    };
    this._roots.set(root, info);
    return info;
  }

  /** The tree an element is in, found once a build, and again once the
   *  tree has changed (`treeGeneration`): a refresh that builds nothing —
   *  one in place, or of what no box draws — styles an element a script
   *  moved into a shadow tree by that tree's rules, where it took the
   *  document's. */
  private _treeInfo(el: Element): TreeInfo {
    if (!this._scoped) return this._docInfo;
    const at = treeGeneration();
    if (at !== this._treesAt) {
      this._trees = new WeakMap();
      this._treesAt = at;
    }
    let info = this._trees.get(el);
    if (info) return info;
    const root = shadowRootAround(el);
    info = root ? this._rootInfo(root) : this._docInfo;
    this._trees.set(el, info);
    return info;
  }

  /** A rule a crossing cannot ask the indexes about (`crossed`): its media
   *  noted, so that a width they turn at styles the whole document. */
  private _outsideIndexes(rule: StyleRule): void {
    if (rule.media) this._mediaOutsideRules.push(rule.media);
  }

  /**
   * A rule that says something of a shadow tree's edge (`SCOPING`), into
   * its tree's lists, or into the indexes as the rest of it with a test of
   * the host (`IndexedRule.host`). True where it was taken — whether or not
   * it can ever match: one of the document's for a `:host` or a slot,
   * which no element of it is from inside, matches nothing — and false
   * where it says nothing of one after all, a `:host` in an attribute's
   * value, and is an ordinary rule. `'also'` where it was taken and is an
   * ordinary rule as well, every `:host` in it in a function's list.
   */
  private _addScoped(rule: StyleRule, rules: TreeRules): boolean | 'also' {
    const pseudo = splitPseudoElement(rule);
    // a highlight's is the document's, by its name, wherever it is — but
    // a part's or a slotted element's, which no index matches, is filed
    // with them by its name (`highlightTarget`) — and a scroll button's is
    // filed by its directions, as the document's
    if (
      pseudo?.which === 'scroll-button' ||
      (pseudo?.which === 'highlight' &&
        readPart(pseudo.rule.selector) === undefined &&
        readSlotted(pseudo.rule.selector) === undefined)
    ) {
      return false;
    }
    if (pseudo) this._restated.push(pseudo.rule, rule);
    const which: PseudoTarget =
      pseudo?.which === 'highlight'
        ? highlightTarget(pseudo.name!)
        : (pseudo?.which ?? '');
    const subject = pseudo?.rule ?? rule;
    const selector = subject.selector;
    const shadow = rules !== this._document;
    const slotted = readSlotted(selector);
    if (slotted !== undefined) {
      this._noteEdge(rule.selector);
      if (!slotted || !shadow) return true;
      const slot = this._matcherIn(slotted.slot, true);
      const el = this._compile(slotted.arg);
      if (!slot || !el) return true;
      rules.slotted.push({
        rule: subject,
        id: this._scopedId--,
        pseudo: which,
        slot,
        el,
      });
      this._scopedPseudos.add(which);
      this._outsideIndexes(rule);
      return true;
    }
    const part = readPart(selector);
    if (part !== undefined) {
      this._noteEdge(rule.selector);
      if (!part) return true;
      // `:host::part()` is the tree's own host's, and every other the parts
      // of a host in the tree
      const own = readHost(part.host);
      const inner = own.kind === 'subject';
      if (inner && !shadow) return true;
      const host = inner
        ? this._hostTest(own.host)
        : subject.scope
          ? this._scopedHost(subject, part.host)
          : this._matcherIn(part.host, shadow);
      const el = part.after ? this._compile(`*${part.after}`) : null;
      if (!host || (part.after && !el)) return true;
      rules.parts.push({
        rule: subject,
        id: this._scopedId--,
        pseudo: which,
        host,
        names: part.names,
        el,
        inner,
      });
      this._scopedPseudos.add(which);
      this._outsideIndexes(rule);
      return true;
    }
    const reading = readHost(selector);
    if (reading.kind === 'none') return false;
    // as a host's it matches nothing, and as the tree's own it may
    if (!shadow || reading.kind === 'never') return !reading.ordinary;
    const test = this._hostTest(reading.host);
    if (!test) return !reading.ordinary;
    const taken = reading.ordinary ? 'also' : true;
    if (reading.kind === 'subject') {
      this._noteEdge(rule.selector);
      rules.host.push({
        rule: subject,
        id: this._scopedId--,
        pseudo: which,
        host: test,
      });
      this._scopedPseudos.add(which);
      this._outsideIndexes(rule);
      return taken;
    }
    // `:host(.dark) .x`: the rest, which is in the tree, matched as any
    // rule of the tree's, and then its host asked
    const derived = { ...subject, selector: reading.rest };
    this._restated.push(derived, rule);
    const key = rightmostKey(reading.rest);
    if (which) this._pseudo[which].add(derived, key, rules.id, test);
    else {
      this._index.add(derived, key, rules.id, test);
      if (
        (key.kind !== 'tag' || SHAPE_TAGS.has(key.name)) &&
        declaresShape(subject.declarations)
      ) {
        this._shapes.add(derived, key, rules.id, test);
        if (readsVars(subject.declarations)) this._shapesReadVars = true;
      } else if (
        (key.kind !== 'tag' || GEOMETRY_TAGS.has(key.name)) &&
        declaresGeometry(subject.declarations)
      ) {
        this._queueGeometry(derived, key, rules.id, test);
        if (readsVars(subject.declarations)) this._shapesReadVars = true;
      }
      if (declaresCustom(subject.declarations)) {
        this._queueCustom(derived, key, rules.id, test);
      }
    }
    // what its host is asked can test the state too, `:host(:hover) .x`
    if (HOVER_STATE.mentions.test(rule.selector)) {
      this._index.hoverSensitive = true;
    }
    if (FOCUS_STATE.mentions.test(rule.selector)) {
      this._index.focusSensitive = true;
    }
    if (TARGET_PSEUDO.test(rule.selector)) this._index.targetSensitive = true;
    if (MARKER_PSEUDO.test(rule.selector)) this._index.markerSensitive = true;
    this._hoverRules.note(rule.selector);
    this._focusRules.note(rule.selector);
    if (UNSHAREABLE.test(rule.selector)) this._index.ownStyleEverywhere = true;
    return taken;
  }

  /** What `compileRule` asks of the shadow trees: the owners through
   *  `_current`, since a matcher outlives the cascade that compiled it. */
  private readonly _scopeTrees: ScopeTrees = {
    hostTest: (terms) => this._hostTest(terms),
    owners: (host) => {
      const root = shadowRootOf(host);
      return root ? this._current.cascade._owners.get(root) : undefined;
    },
  };

  /**
   * A scoped rule of a shadow tree that its host can be the subject of, as
   * the root of its scope (`hostRooted`), into the tree's `:host` rules as
   * well as the indexes: the host is no element of its tree, which the
   * indexes are asked about.
   */
  private _addHostRooted(
    rule: StyleRule,
    rules: TreeRules,
    noted: boolean,
  ): void {
    let match: ((el: Element) => boolean) | null | undefined;
    rules.host.push({
      rule,
      id: this._scopedId--,
      pseudo: '',
      host: (host) => {
        if (match === undefined) {
          try {
            match = compileRule(
              rule,
              this._adapter,
              this._pseudos,
              false,
              this._nameCase,
              this._scopeTrees,
              true,
            );
          } catch {
            match = null;
          }
        }
        return match !== null && match(host);
      },
    });
    const probe = probeText(rule);
    this._noteEdge(probe);
    if (!noted) this._changeRules.noteEdge(probe, 0, rule.declarations);
    this._outsideIndexes(rule);
  }

  /**
   * A rule of a tree's edge that tests the pointer or the focus, or where
   * an element sits: what makes a restyle in place safe is asked of the
   * indexes, which the rule is not in, so a change of the state builds the
   * boxes again, and no element shares a style a sibling could change.
   */
  private _noteEdge(selector: string): void {
    if (HOVER_STATE.mentions.test(selector)) {
      this._index.hoverSensitive = true;
      this._hoverRules.noteEdge(selector);
    }
    if (FOCUS_STATE.mentions.test(selector)) {
      this._index.focusSensitive = true;
      this._focusRules.noteEdge(selector);
    }
    if (TARGET_PSEUDO.test(selector)) this._index.targetSensitive = true;
    if (MARKER_PSEUDO.test(selector)) this._index.markerSensitive = true;
    if (UNSHAREABLE.test(selector)) this._index.ownStyleEverywhere = true;
  }

  /** A selector for an element of a tree, compiled, with its `:host` read
   *  where it is written in a shadow tree (`readHost`). Null where it can
   *  match nothing. */
  private _matcherIn(
    selector: string,
    shadow: boolean,
  ): ((el: Element) => boolean) | null {
    const reading = readHost(selector);
    if (reading.kind === 'none') return this._compile(selector);
    // what it matches with every `:host` in it matching nothing
    const own = reading.ordinary ? this._compile(selector) : null;
    if (!shadow || reading.kind !== 'anchored') return own;
    const rest = this._compile(reading.rest);
    const test = this._hostTest(reading.host);
    if (!rest || !test) return own;
    const anchored = (el: Element): boolean => {
      if (!rest(el)) return false;
      const root = shadowRootAround(el);
      return root !== null && test(root.host);
    };
    return own ? (el) => own(el) || anchored(el) : anchored;
  }

  /** What a compound asks of the host, compiled, every term of it
   *  (`hostCompound`); null where it can match no host. */
  private _hostTest(
    terms: readonly HostTerm[],
  ): ((host: Element) => boolean) | null {
    const tests: ((host: Element) => boolean)[] = [];
    for (const term of terms) {
      const test =
        'any' in term
          ? this._hostList(term)
          : 'has' in term
            ? this._hostHas(term.has)
            : this._hostOne(term);
      if (!test) return null;
      tests.push(test);
    }
    if (tests.length === 1) return tests[0];
    return (host) => tests.every((test) => test(host));
  }

  /** What a `:host` asks of the host: nothing, of `:host`; its argument,
   *  of `:host()`; and of `:host-context()`, its argument of the host or
   *  of an element around it, outside the tree. */
  private _hostOne(found: {
    arg: string | null;
    context: boolean;
  }): ((host: Element) => boolean) | null {
    if (found.arg === null) return () => true;
    const match = this._compile(found.arg);
    if (!match || !found.context) return match;
    return (host) => {
      for (let at: Element | null = host; at; at = shadowIncludingParent(at)) {
        if (match(at)) return true;
      }
      return false;
    };
  }

  /** What a `:has()` asks of the host: that an element of the shadow tree
   *  it hosts, which is all that is below it in that tree, matches one of
   *  its relative selectors, from the host (featureless-005). `> x` is one
   *  at the tree's top (`:-rx-top`), `x` any of them, and `+ x` and `~ x`
   *  none: the host has no sibling in its tree. */
  private _hostHas(arg: string): ((host: Element) => boolean) | null {
    const tests: ((el: Element) => boolean)[] = [];
    for (const entry of selectorsOf(arg)) {
      let rest = entry.trim();
      if (!rest || rest[0] === '+' || rest[0] === '~') continue;
      if (rest[0] === '>') {
        const compounds = compoundsOf(rest.slice(1).trim());
        if (!compounds.length) continue;
        rest = '';
        compounds.forEach(({ text, next }, i) => {
          rest += i === 0 ? `${text}:-rx-top` : text;
          if (next) rest += next === ' ' ? ' ' : ` ${next} `;
        });
      }
      const test = this._compile(rest);
      if (test) tests.push(test);
    }
    if (!tests.length) return null;
    return (host) => {
      const root = shadowRootOf(host);
      if (!root) return false;
      const stack: AnyNode[] = [...root.children];
      while (stack.length) {
        const node = stack.pop() as AnyNode;
        if (!isTag(node)) continue;
        if (tests.some((test) => test(node))) return true;
        for (const child of node.children) stack.push(child);
      }
      return false;
    };
  }

  /** What an `:is()`, a `:where()` or a `:not()` asks of the host: that
   *  an entry of its list matches it, or that none does. An entry that can
   *  match no host is passed over in a list, and makes a `:not()` no
   *  host's: `:not(.dark:host)` matches nothing, where `:not(:host(.dark))`
   *  matches a host that is not dark. */
  private _hostList(term: {
    any: (HostTerm[] | null)[];
    negated: boolean;
  }): ((host: Element) => boolean) | null {
    const tests: ((host: Element) => boolean)[] = [];
    for (const entry of term.any) {
      const test = entry && this._hostTest(entry);
      if (test) tests.push(test);
      else if (term.negated) return null;
    }
    if (term.negated) return (host) => !tests.some((test) => test(host));
    if (!tests.length) return null;
    return (host) => tests.some((test) => test(host));
  }

  /**
   * The rules of the trees at an element's edges that reach it, or its
   * pseudo-element `pseudo`, into `out` — each in its own tree's context
   * (`Candidate.context`), and its id into `matched`:
   *
   *  - where it hosts a shadow tree, that tree's `:host` rules, an inner
   *    tree's;
   *  - for each slot it is assigned to, that slot's tree's `::slotted()`
   *    rules, and on through a slot assigned to another slot;
   *  - where it is in a shadow tree and has a `part`, the `::part()`
   *    rules of the tree its host is in, and of each tree further out its
   *    names are exported to, through the hosts' `exportparts` (CSS
   *    Shadow Parts 1, 3.2) — outer trees'.
   */
  private _scopedInto(
    el: Element,
    pseudo: PseudoTarget,
    out: Candidate[],
    matched?: number[],
  ): void {
    const shadow = shadowRootOf(el);
    if (shadow) {
      const inner = this._rootInfo(shadow);
      for (const r of inner.rules.host) {
        if (
          r.pseudo !== pseudo ||
          !this._holds(r.rule, el, pseudo !== '') ||
          !r.host(el)
        ) {
          continue;
        }
        matched?.push(r.id);
        // a scoped rule's proximity, which its match has just said
        const proximity = r.rule.scope ? SCOPE_PROXIMITY : Infinity;
        pushRule(out, r.rule, Origin.Author, inner.depth, shadow, proximity);
      }
    }
    // a slot assigned to a slot is flattened through, and no `::slotted()`
    // matches it, only what it holds (CSS Scoping 1, 3.2.2)
    const isSlot = tagOf(el) === 'slot' && !isForeign(el);
    for (
      let slot = isSlot ? null : assignedSlot(el);
      slot;
      slot = assignedSlot(slot)
    ) {
      const where = this._treeInfo(slot);
      for (const r of where.rules.slotted) {
        if (
          r.pseudo !== pseudo ||
          !this._holds(r.rule, el, pseudo !== '') ||
          !r.el(el) ||
          !r.slot(slot)
        ) {
          continue;
        }
        matched?.push(r.id);
        pushRule(out, r.rule, Origin.Author, where.depth, where.root);
      }
    }
    const part = el.attribs.part;
    if (part === undefined) return;
    // a part of each host out from it, by the names it has there: the
    // host's own tree's `:host::part()` rules, and the rules of the tree
    // the host is in
    let names = tokensOf(part);
    for (let tree = this._treeInfo(el); names.length && tree.root;) {
      const host = tree.root.host;
      const outer = this._treeInfo(host);
      this._partsInto(el, pseudo, names, host, tree, true, out, matched);
      this._partsInto(el, pseudo, names, host, outer, false, out, matched);
      const exported = host.attribs.exportparts;
      if (exported === undefined) break;
      names = exportedNames(names, exported);
      tree = outer;
    }
  }

  /** The `::part()` rules of one tree that reach `el` as a part of `host`
   *  named `names`, into `out`: its `:host::part()` ones (`inner`), or the
   *  rest. */
  private _partsInto(
    el: Element,
    pseudo: PseudoTarget,
    names: readonly string[],
    host: Element,
    tree: TreeInfo,
    inner: boolean,
    out: Candidate[],
    matched?: number[],
  ): void {
    for (const r of tree.rules.parts) {
      if (
        r.inner !== inner ||
        r.pseudo !== pseudo ||
        !this._holds(r.rule, el, pseudo !== '') ||
        !r.names.every((name) => names.includes(name)) ||
        (r.el !== null && !r.el(el)) ||
        !r.host(host)
      ) {
        continue;
      }
      matched?.push(r.id);
      // a scoped rule's proximity, which its host's match has just said
      const proximity = r.rule.scope ? SCOPE_PROXIMITY : Infinity;
      const from = out.length;
      pushRule(out, r.rule, Origin.Author, tree.depth, tree.root, proximity);
      for (let i = from; i < out.length; i += 1) out[i].host = host;
    }
  }

  /**
   * The host compound of a scoped `::part()` rule, `:scope::part(a)`,
   * compiled as the rule's selector is (`compileRule`): from the roots of
   * its scope, so that its `:scope` is the root and not the document's.
   * Null where it cannot compile.
   */
  private _scopedHost(
    rule: StyleRule,
    host: string,
  ): ((el: Element) => boolean) | null {
    try {
      return compileRule(
        { ...rule, selector: host },
        this._adapter,
        this._pseudos,
        false,
        this._nameCase,
        this._scopeTrees,
      );
    } catch {
      return null;
    }
  }

  /** Whether a rule's media queries hold now, and its container queries
   *  for `el` — or its pseudo-element, for `self`. */
  private _holds(rule: StyleRule, el: Element, self: boolean): boolean {
    return (
      mediaMatches(
        rule.media,
        this.viewportWidth / this.scale,
        this.preferredScheme,
        this.viewportHeight / this.scale,
        this.scale,
        this.reader,
        this.scripting,
        this.screen,
        this.display,
      ) &&
      (!rule.containers || this._containersHold(rule.containers, el, self))
    );
  }

  // --- container queries ----------------------------------------------------
  //
  // An `@container` rule holds for an element where its query holds of the
  // element's query container (CSS Conditional 5, 3): the nearest ancestor
  // in the flat tree that can answer it — a size container of the axes its
  // size features read, of the name it gives — or for a pseudo-element its
  // element. A size is layout's, and layout comes after the styles, so a
  // query is answered for the size the last layout left the container,
  // which the renderer says as it is asked (`_sizeOf`), and each answer is
  // noted (`_containerReads`); a layout then says which elements' answers
  // it changed (`containersMoved`), and only those are styled again, as a
  // browser styles a container's contents once it knows the container's
  // size. A container no layout has sized yet — the first — answers no
  // size query, so a document whose queries hold is laid out twice the
  // first time.

  /** The styles of the elements styled so far, by element: a build's as it
   *  goes, which is the tree's once it is built (`BoxBuilder.run`), and a
   *  container's style is what a query finds it by — its type, its names,
   *  its font, its custom properties. */
  stylesOf: ((el: Element) => ComputedStyle | undefined) | null = null;
  /** A size container's content box as the last layout left it, as
   *  `containersMoved`'s `sizeOf` says it: asked of a read, since no layout
   *  need have heard of a container before a restyle in place, which no
   *  layout follows, is the first to read it. None on a cascade with no
   *  boxes behind it, an SVG image's. */
  laidOutSize: ((el: Element) => ContainerSize | null | undefined) | null =
    null;
  /** A scroll-state container's scroll states as they stand, as
   *  `containersMoved`'s `scrollOf` says them, and asked as `laidOutSize` is:
   *  undefined where the renderer cannot say. */
  laidOutScroll: ((el: Element) => ScrollStates | undefined) | null = null;
  /** The script sizes a face's MATH table says, as fractions — what
   *  `font-size: math` scales a formula's scripts by (`mathFontScale`) —
   *  or null for a face with no table. None on a cascade with no fonts. */
  mathScales:
    | ((face: MetricFace) => { script: number; scriptScript: number } | null)
    | null = null;
  /** Each size container's content box as a layout it was told of left it,
   *  in device pixels, or null for one it gave no box: what stands for one
   *  `laidOutSize` cannot say. */
  private _containerSizes = new Map<Element, ContainerSize | null>();
  /** Each scroll-state container's scroll states as the renderer last
   *  told them (`containersMoved`), none where it has not: what stands for
   *  one `laidOutScroll` cannot say. */
  private _scrollStates = new Map<Element, ScrollStates>();
  private _scrollRead = false;
  /** What each element's style read of size containers: for each query,
   *  the container it found and how it answered — and for a length in
   *  `cqw` or its kin, in its style or in what one of its queries
   *  compares, the size it was read as (`UNIT_AXIS`). */
  private _containerReads = new Map<
    Element,
    Map<ContainerQuery, { container: Element; answer: boolean | number }>
  >();
  /** Whether the style being computed holds a length in a container's
   *  units, which is the element's alone: two elements of one key and one
   *  set of rules are in containers of other sizes (`sharedStyleFor`). A
   *  tree-counting function says so too (`_counted`): two siblings of one
   *  key and one set of rules are at other places among them. */
  private _containerUnitRead = false;

  /**
   * A value with its tree-counting functions (CSS Values 5, 9) replaced by
   * the numbers they come to for the element being styled — a
   * pseudo-element's, its originating element's — among its parent's
   * element children in the DOM. What it comes to is the element's alone,
   * so no other element shares the style (`_containerUnitRead`).
   */
  private _counted(value: string): string {
    this._containerUnitRead = true;
    return this._countedAt(this._styling, value);
  }

  /** A value with its tree-counting functions replaced by the numbers they
   *  come to for `el`: a container's, in what a query of it compares
   *  (`_ask`), as much as the element being styled's. */
  private _countedAt(el: Element | null, value: string): string {
    // a shadow root's children are siblings of one another as an
    // element's are (WPT's calc-sibling-function-in-shadow-dom)
    const siblings = !el
      ? undefined
      : el.parent instanceof ShadowRoot
        ? el.parent.children
        : elementParent(el)?.children;
    if (!el || !siblings) return countTree(value, 1, 1);
    let index = 0;
    let count = 0;
    for (const child of siblings) {
      if (!isTag(child)) continue;
      count += 1;
      if (child === el) index = count;
    }
    return countTree(value, index || 1, count || 1);
  }

  /**
   * A container unit's basis for `el`, or its pseudo-element for `self`:
   * the content box in `axis` of the nearest size container that has the
   * axis (CSS Conditional 5, 3.4), in device pixels — the viewport's where
   * there is none, or where no layout has sized it yet — noted as a query's
   * answer is, for the layout after to say whether it still holds.
   */
  private _containerUnit(
    el: Element,
    self: boolean,
    axis: 'inline' | 'block',
  ): number {
    const query = axis === 'inline' ? CQ_INLINE : CQ_BLOCK;
    const found = this._containerFor(query, el, self, true);
    this._containerUnitRead = true;
    const value = this._unitBasis(query, found ? this._sizeOf(found[0]) : null);
    if (found) {
      let reads = this._containerReads.get(el);
      if (!reads) this._containerReads.set(el, (reads = new Map()));
      reads.set(this._readKey(query, self), {
        container: found[0],
        answer: value,
      });
    }
    return value;
  }

  /** What a read of `query` is noted under: the query, or for a
   *  pseudo-element a copy of it, since a pseudo-element's query finds its
   *  element where the element's own finds what is above it, and one
   *  element with `.a` and `.a::after` under one `@container` has read two
   *  containers. */
  private _selfReads = new WeakMap<ContainerQuery, ContainerQuery>();
  private _readKey(query: ContainerQuery, self: boolean): ContainerQuery {
    if (!self) return query;
    let key = this._selfReads.get(query);
    if (!key) {
      key = { ...query };
      const axis = UNIT_AXIS.get(query);
      if (axis) UNIT_AXIS.set(key, axis);
      this._selfReads.set(query, key);
    }
    return key;
  }

  /** What a container unit of `query`'s axis is a hundredth of, for a
   *  container of `size`: the viewport's side where it has none. */
  private _unitBasis(
    query: ContainerQuery,
    size: ContainerSize | null,
  ): number {
    const inline = UNIT_AXIS.get(query) === 'inline';
    if (size) return unitSide(size, inline);
    this._viewportRead(inline ? 'vw' : 'vh');
    return inline ? this.unitWidth : this.unitHeight;
  }

  /**
   * A container unit's basis in a query asked of `container`: the content
   * box in `axis` of the nearest size container above it that has the
   * axis, since a query's lengths are the container's and no element is
   * the container of its own (CSS Conditional 5, 3.4) — the viewport's, at
   * the container's zoom, where there is none or no layout has sized it.
   * Noted for `reader`, the element whose rule asked, as its own units
   * are (`_containerUnit`), for the layout after to say whether it holds.
   */
  private _queryUnit(
    container: Element | null,
    axis: 'inline' | 'block',
    zoom: number,
    reader: Element | null,
  ): number {
    const inline = axis === 'inline';
    const found = container
      ? this._containerFor(
          inline ? CQ_INLINE : CQ_BLOCK,
          container,
          false,
          true,
        )
      : null;
    const size = found ? this._sizeOf(found[0]) : null;
    const viewport = inline ? this.unitWidth : this.unitHeight;
    if (found && reader) {
      let reads = this._containerReads.get(reader);
      if (!reads) this._containerReads.set(reader, (reads = new Map()));
      reads.set(this._queryUnitKey(found[0], axis), {
        container: found[0],
        answer: size ? unitSide(size, inline) : viewport,
      });
    }
    if (size) return unitSide(size, inline);
    this._queryViewportRead(inline ? 'vw' : 'vh');
    return viewport * zoom;
  }

  /** What a query's container unit is noted under (`_queryUnit`): one for
   *  each container and axis, read as `CQ_INLINE` and `CQ_BLOCK` are, so
   *  that two queries of one element that find other containers keep a
   *  read each. */
  private _queryUnitKeys = new WeakMap<
    Element,
    { inline?: ContainerQuery; block?: ContainerQuery }
  >();
  private _queryUnitKey(
    container: Element,
    axis: 'inline' | 'block',
  ): ContainerQuery {
    let keys = this._queryUnitKeys.get(container);
    if (!keys) this._queryUnitKeys.set(container, (keys = {}));
    let key = keys[axis];
    if (!key) {
      key = {
        name: null,
        condition: '',
        axes: axis === 'inline' ? WIDTH_AXIS : HEIGHT_AXIS,
      };
      UNIT_AXIS.set(key, axis);
      keys[axis] = key;
    }
    return key;
  }

  /** An element that stands for another while it is matched, and that
   *  other, which its rules' container queries are asked of: a cue's
   *  object for its video (`cueNodeStyleFor`). */
  private _containerStand: [Element, Element] | null = null;

  /** Whether a rule's `@container` blocks all hold for `el`: one query of
   *  each block's list. */
  private _containersHold(
    blocks: ContainerQuery[][],
    el: Element,
    self: boolean,
  ): boolean {
    const stand = this._containerStand;
    if (stand && stand[0] === el) el = stand[1];
    for (const queries of blocks) {
      let any = false;
      for (const query of queries) {
        if (this._queryHolds(query, el, self)) {
          any = true;
          break;
        }
      }
      if (!any) return false;
    }
    return true;
  }

  private _queryHolds(
    query: ContainerQuery,
    el: Element,
    self: boolean,
  ): boolean {
    // a `<general-enclosed>` in it selects no container (`unknown`)
    if (query.unknown) return false;
    const found = this._containerFor(query, el, self);
    // no container is an unknown, and holds nowhere
    if (!found) return false;
    const [container, style] = found;
    // its style says first whether its box takes size containment, since
    // the last layout's box may be of the style before (`sameContainer`)
    const size =
      query.axes && mayTakeSizeContainment(container, style)
        ? this._sizeOf(container)
        : null;
    const scroll =
      query.scroll || query.anchored
        ? (this.laidOutScroll?.(container) ??
          this._scrollStates.get(container) ??
          NO_SCROLL_STATES)
        : null;
    // what it compares in a `rem` or an `rlh` is the root's, wherever the
    // element is (`rootReaders`)
    const outerRoot = this._rootBits;
    this._rootBits = 0;
    const answer = this._ask(query, size, style, scroll, container, el);
    const rootRead = this._rootBits;
    this._rootBits = outerRoot;
    if (rootRead) {
      this._queryRoot.set(el, (this._queryRoot.get(el) ?? 0) | rootRead);
    }
    if (query.axes || query.scroll || query.anchored) {
      if (query.scroll) this._scrollRead = true;
      let reads = this._containerReads.get(el);
      if (!reads) this._containerReads.set(el, (reads = new Map()));
      reads.set(this._readKey(query, self), { container, answer });
    }
    return answer;
  }

  /** A query's answer for a container of a size and a style. */
  private _ask(
    query: ContainerQuery,
    size: ContainerSize | null,
    style: ComputedStyle,
    scroll: ScrollStates | null = null,
    /** The container, whose attributes an `attr()` in a feature reads. */
    container: Element | null = null,
    /** The element whose rule asks, for whom the containers its container
     *  units read are noted (`_queryUnit`): none where an answer is only
     *  compared with the last (`containersMoved`). */
    reader: Element | null = null,
  ): boolean {
    // a logical feature reads the container's own writing mode
    if (size && isVertical(style) && !size.vertical) {
      size = { width: size.width, height: size.height, vertical: true };
    }
    return containerHolds(
      query,
      size,
      (name) => style.custom?.get(name),
      (text) => {
        // a `var()` in a length it compares with is the container's too
        // (WPT's var-evaluation, w3c/csswg-drafts#8088)
        if (hasVar(text)) {
          const out = substitute(text, style.custom ?? this._registeredBase);
          if (out === null) return null;
          text = out;
        }
        // a query's relative lengths are the container's (3.2), and its
        // lengths at the container's zoom, since its size is: a query is
        // in the container's CSS pixels (CSS Viewport 1, 5)
        const zoom = style.effectiveZoom;
        const root = this._root;
        const rootZoom = root ? zoom / root.effectiveZoom : 1;
        const ctx: UnitContext = {
          em: style.fontSize,
          rem: root
            ? (root.fontSize * zoom) / root.effectiveZoom
            : style.fontSize,
          remRead: this._remRead,
          rlh: () => {
            this._rlhRead();
            return root
              ? (this._lineHeightOf(root) * zoom) / root.effectiveZoom
              : this._lineHeightOf(style);
          },
          // and its font-relative lengths of every kind the container's,
          // the root's for the root's units, as a style's are
          ex: () => this._exOf(style),
          cap: () => this._capOf(style),
          ch: () => this._chIn(style, style),
          ic: () => this._icIn(style, style),
          lh: () => this._lineHeightOf(style),
          rex: () => this._rootFace(this._exOf(root ?? style) * rootZoom),
          rcap: () => this._rootFace(this._capOf(root ?? style) * rootZoom),
          rch: () =>
            this._rootFace(this._chIn(root ?? style, root ?? style) * rootZoom),
          ric: () =>
            this._rootFace(this._icIn(root ?? style, root ?? style) * rootZoom),
          vw: this.unitWidth * zoom,
          vh: this.unitHeight * zoom,
          viewport: this._queryViewportRead,
          cq: (axis) => this._queryUnit(container, axis, zoom, reader),
          // and its `cqi` and `cqb` are of the container's writing mode,
          // whatever the subject's
          vertical: () => isVertical(style),
          scale: this.scale * zoom,
        };
        // and its `sibling-index()` is the container's place (CSS Values
        // 5, 9)
        const len = parseLength(
          container && hasTreeCounting(text)
            ? this._countedAt(container, text)
            : text,
          ctx,
        );
        return typeof len === 'number' ? len : null;
      },
      scroll,
      // a `var()` in what a feature compares with is the container's,
      // and so is an attribute an `attr()` reads (CSS Values 5, 7.7)
      (text) => {
        const attr = !!container && ATTR_IN.test(text);
        const out =
          !attr && !hasVar(text)
            ? text
            : substitute(
                text,
                style.custom ?? this._registeredBase,
                attr
                  ? {
                      ...this._ifEnv,
                      attribute: (name, namespace) =>
                        attributeIn(container, name, namespace),
                    }
                  : null,
              );
        // a tree-counting function is the container's too
        return out !== null && container && hasTreeCounting(out)
          ? this._countedAt(container, out)
          : out;
      },
      (name) => this._registered?.get(name) ?? null,
      (text) => {
        const picked = LIGHT_DARK.test(text)
          ? lightDark(text, style.colorScheme)
          : text;
        const parsed = picked === null ? null : parseColor(picked);
        if (parsed === null) return null;
        // as the colour it computes to, however it was written: a name
        // and a hex are kept as they were read, and `white`, `#fff` and
        // `rgb(255 255 255)` are one colour
        const rgba = rgbaOf(parsed);
        return rgba
          ? rgba.map((c) => Math.round(c * 1e4) / 1e4).join()
          : parsed;
      },
      // an `inherit` is what the container inherits: its parent's in the
      // flat tree, and at the top the initial values of what is registered
      (name) => {
        const parent = container && flatParentOf(container);
        const from = parent ? this.stylesOf?.(parent) : undefined;
        return (from?.custom ?? this._registeredBase)?.get(name);
      },
    );
  }

  /** The scroll container whose marker group or buttons are being styled:
   *  boxes beside it, which a size query looks for a container of around
   *  it. Null for the root element's, which are in its box. */
  private _beside: Element | null = null;
  private _styledBeside(
    el: Element,
    style: () => ComputedStyle | null,
  ): ComputedStyle | null {
    this._beside = isRootElement(el) ? null : el;
    try {
      return style();
    } finally {
      this._beside = null;
    }
  }

  /** The container a query asks for `el`, and its style: the nearest
   *  ancestor in the flat tree — or `el`, for its pseudo-element — of the
   *  query's name, if it gives one, and that is a size container of the
   *  axes it reads, whatever its box. One whose box takes no size
   *  containment — an inline box, a table or a cell, `display: contents`,
   *  an element of a drawing — is the query's container all the same, and
   *  its size features are unknown (CSS Conditional 5, 3.1: `_sizeOf` is
   *  null), so a style feature beside them in an `or` still answers. A
   *  container unit (`units`) passes over such a container to the next
   *  that takes it (3.4). */
  private _containerFor(
    query: ContainerQuery,
    el: Element,
    self: boolean,
    units = false,
  ): [Element, ComputedStyle] | null {
    const stylesOf = this.stylesOf;
    if (!stylesOf) return null;
    for (let at = self ? el : flatParentOf(el); at; at = flatParentOf(at)) {
      // a box beside its element is in no size of it
      if (at === this._beside && (query.axes || units)) continue;
      const style = stylesOf(at);
      if (!style) {
        // an element of a drawing has no style of its own here, and one
        // that declares itself a size container is the container a size
        // query finds, which takes no size containment and never matches
        // (WPT's never-match-container)
        if (query.axes && this._drawingContainer(at, query)) return null;
        continue;
      }
      if (
        query.name !== null &&
        !` ${style.containerName} `.includes(` ${query.name} `)
      ) {
        continue;
      }
      if (query.axes) {
        const type = style.containerType;
        if (type === 'normal') continue;
        if (units && !takesSizeContainment(style.display)) continue;
        if (query.axes & ~containerAxes(type, isVertical(style))) continue;
      }
      // a scroll-state query, of a scroll-state container, and an anchored
      // one of an anchored container
      if (query.scroll && !style.scrollStateContainer) continue;
      if (query.anchored && !style.anchoredContainer) continue;
      return [at, style];
    }
    return null;
  }

  /** Whether an element with no style, an SVG one in a drawing, declares
   *  itself a container a size query would find: its last `container-type`
   *  or `container` declaration a size one, and its name the query's. */
  private _drawingContainer(el: Element, query: ContainerQuery): boolean {
    if (namespaceOf(el) !== SVG_NS) return false;
    let type = 'normal';
    let names = '';
    for (const d of this.declarationsOf(el).normal) {
      const prop = d.prop.toLowerCase();
      const v = d.value.trim().toLowerCase();
      if (prop === 'container-type') type = v;
      else if (prop === 'container-name') names = v;
      else if (prop === 'container') {
        const [n, t] = v.split('/');
        names = n.trim();
        type = t?.trim() ?? 'normal';
      }
    }
    if (type !== 'size' && type !== 'inline-size') return false;
    return query.name === null || ` ${names} `.includes(` ${query.name} `);
  }

  /** Whether any rule styles a `::scroll-button()`, whose state the
   *  element view then works out (`setScrollButtonsEnabled`). */
  get hasScrollButtons(): boolean {
    return SCROLL_BUTTONS.some((which) => this._pseudo[which].size > 0);
  }

  /** Whether any rule is under an `@container` whose answer is a size's. */
  get readsContainers(): boolean {
    return this._containerReads.size > 0;
  }

  /** Moves whenever what a custom highlight's style reads may have
   *  changed — a container's size (`sizeContainers`), or the tree, which
   *  an element's own style may not show (`HtmlViewNode.touchDocument`):
   *  what a highlight's styler keeps is good while it stands. */
  highlightGeneration = 0;

  /**
   * Every size container's content box as a layout left it, whether or not
   * a style read it (`sizeOf` as `containersMoved` takes it): a custom
   * highlight's style is worked out as the document is painted, after the
   * layout that `containersMoved` hears of, and kept until a size it may
   * have read moves, whether or not an element's style read that one.
   */
  sizeContainers(
    containers: Iterable<Element>,
    sizeOf: (el: Element) => ContainerSize | null | undefined,
  ): void {
    for (const el of containers) {
      const size = sizeOf(el);
      if (size === undefined) continue;
      const had = this._containerSizes.get(el);
      if (
        had === size ||
        (had && size && had.width === size.width && had.height === size.height)
      ) {
        continue;
      }
      // a style that read it still hears of it from `containersMoved`,
      // which compares what it read with what `sizeOf` says, not with this
      this._containerSizes.set(el, size);
      this.highlightGeneration += 1;
    }
  }

  /** Whether an element's style, or its pseudo-elements', read a
   *  container query or a container's units: what it read is an ancestor's
   *  past its parent (`HtmlViewNode._restyleInPlace`). */
  readsAContainer(el: Element): boolean {
    return this._containerReads.has(el);
  }

  /** Whether some style read a container's scroll state, which a scroll
   *  can move with no layout (`containersMoved`'s `scrollOf`). */
  get readsScrollState(): boolean {
    return this._scrollRead && this._containerReads.size > 0;
  }

  /**
   * A layout came to these sizes: `sizeOf` a size container's content box,
   * in device pixels, null for one it gave no box, or undefined where it
   * did not lay the container out and its size stands. The elements whose
   * container queries answer otherwise for them, which the boxes are
   * built again for, keeping every other element's style — or null for
   * none, which is a layout most of the time: a width a query does not
   * turn on changes no answer.
   *
   * An element no build styles — under a `display: none`, styled only for
   * a page's read of it (`HtmlViewNode._styleOf`) — has nothing a build
   * could make again, and no build would note its answer anew: reported,
   * it was reported at every scroll after, each a build. What it read is
   * forgotten instead, and `forgot` told, for the read that styles it next
   * to ask again.
   */
  containersMoved(
    sizeOf: (el: Element) => ContainerSize | null | undefined,
    /** A scroll-state container's scroll states, as `sizeOf` its size:
     *  undefined where they stand as they were told last. */
    scrollOf: ((el: Element) => ScrollStates | undefined) | null = null,
    /** Whether a build styles an element; absent, every one. */
    built: ((el: Element) => boolean) | null = null,
    forgot: ((el: Element) => void) | null = null,
  ): Set<Element> | null {
    if (!this._containerReads.size) return null;
    const sizes = new Map<Element, ContainerSize | null | undefined>();
    const scrolls = new Map<Element, ScrollStates | undefined>();
    const moved = new Set<Element>();
    for (const [el, reads] of this._containerReads) {
      for (const [query, read] of reads) {
        let size: ContainerSize | null | undefined;
        if (query.axes) {
          size = sizes.get(read.container);
          if (!sizes.has(read.container)) {
            size = sizeOf(read.container);
            sizes.set(read.container, size);
          }
        } else size = this._containerSizes.get(read.container) ?? null;
        let scroll: ScrollStates | undefined;
        if (query.scroll || query.anchored) {
          if (!scrolls.has(read.container)) {
            scrolls.set(read.container, scrollOf?.(read.container));
          }
          scroll = scrolls.get(read.container);
        }
        // nothing it reads is told otherwise
        if (size === undefined && scroll === undefined) continue;
        if (query.axes && size === undefined) {
          size = this._sizeOf(read.container);
        }
        const style = this.stylesOf?.(read.container);
        if (!style) continue;
        const now = UNIT_AXIS.has(query)
          ? this._unitBasis(query, size ?? null)
          : this._ask(
              query,
              size ?? null,
              style,
              query.scroll || query.anchored
                ? (scroll ??
                    this._scrollStates.get(read.container) ??
                    NO_SCROLL_STATES)
                : null,
              read.container,
            );
        if (now !== read.answer) {
          if (built && !built(el)) {
            this._containerReads.delete(el);
            forgot?.(el);
          } else moved.add(el);
          break;
        }
      }
    }
    for (const [container, size] of sizes) {
      if (size !== undefined) this._containerSizes.set(container, size);
    }
    for (const [container, scroll] of scrolls) {
      if (scroll !== undefined) this._scrollStates.set(container, scroll);
    }
    return moved.size ? moved : null;
  }

  /** A size container's content box, as the last layout left it: the
   *  boxes' (`laidOutSize`), or as one was last heard of where they do not
   *  say. Every read of a size comes here, a query asked again by
   *  `containersMoved` among them, for a query's container units. */
  private _sizeOf(container: Element): ContainerSize | null {
    const now = this.laidOutSize?.(container);
    return now !== undefined
      ? now
      : (this._containerSizes.get(container) ?? null);
  }

  /**
   * An element's custom properties: its parent's, or its own over them —
   * shared by every element whose parent has the same ones and whose own
   * come from the same declarations. Tailwind 4 sets thirty-five of them on
   * every element (`*, ::before, ::after { --tw-shadow: 0 0 #0000; … }`),
   * and a set per element was a fifth of building the boxes; it also kept
   * each element's `var()`s from being replaced once for its siblings,
   * which `substituteIn` remembers by the set they were read against.
   */
  private _customFor(
    parentStyle: ComputedStyle,
    candidates: Candidate[],
  ): CustomProps | null {
    let key = '';
    let inherits = false;
    // a set that reads the element's attributes is the element's alone,
    // and so is one that picks a `random-item()`'s item, which may be
    // keyed by the element
    let attributes = false;
    let items = false;
    // the tree each calls its functions from, where some are called
    let trees: Map<string, ShadowRoot> | null = null;
    for (const c of candidates) {
      if (!this._hasCustom(c)) continue;
      key += `${this._idOf(c.declarations)}:${c.only},`;
      if (!inherits && customInherits(c)) inherits = true;
      if (!attributes || !items) {
        for (const d of pick(c)) {
          if (!d.custom) continue;
          if (ATTR_IN.test(d.value)) attributes = true;
          if (hasRandomItem(d.value)) items = true;
          // what a function reads may be any of it
          if (this._callsElement && DASHED_CALL.test(d.value)) {
            trees ??= new Map();
            attributes = items = inherits = true;
          }
        }
      }
    }
    // what an `inherit()` of a property finds is the parent's style, not
    // only its custom properties, so the set is the parent's style's own
    if (inherits) key = `${this._idOf(parentStyle)}^${key}`;
    const parent = parentStyle.custom ?? this._registeredBase;
    // what a registered property that does not inherit holds above, it
    // does not hold here: a function of the parent's set, so of the key
    const resets =
      parent && this._nonInherited ? this._resetsUnder(parent) : null;
    if (!key && !resets) return parent;
    key = `${parent ? this._idOf(parent) : 0}|${key}`;
    const hit = attributes || items ? undefined : this._customs.get(key);
    if (hit) return hit;
    const own = new Map<string, string>();
    // what a transition or an animation set, tainted (`Declaration.tainted`,
    // `animated`)
    let tainted: Map<string, number> | null = null;
    // what a `revert-layer` and a `revert-rule` a fallback comes to roll
    // back to, by property (`customProperties`' `reverts`)
    let reverts: Map<string, CustomReverts> | null = null;
    if (resets) {
      for (const [name, initial] of resets) own.set(name, initial ?? 'initial');
    }
    for (const c of candidates) {
      // what the rules before this one left, for its `revert-rule`s
      let before: Map<string, string> | null = null;
      for (const d of pick(c)) {
        if (!d.custom) continue;
        if (REVERT_RULE.test(d.value)) {
          before ??= customBefore(candidates, c, resets);
          const value = before.get(d.prop);
          if (value !== undefined) own.set(d.prop, value);
          else own.delete(d.prop);
          continue;
        }
        if (!REVERT_LAYER.test(d.value)) {
          own.set(d.prop, d.value);
          if (trees) {
            if (c.tree) trees.set(d.prop, c.tree);
            else trees.delete(d.prop);
          }
          const marks =
            (d.tainted ? ATTR_TAINT : 0) | (d.animated ? ANIMATION_TAINT : 0);
          if (marks) (tainted ??= new Map()).set(d.prop, marks);
          else tainted?.delete(d.prop);
          // a `var()` whose fallback may come to a `revert-layer` or a
          // `revert-rule` rolls back as one written there does, which only
          // its substitution can tell (WPT's revert-layer-in-fallback)
          if (
            (REVERT_IN_FALLBACK.test(d.value) && d.value.includes('var(')) ||
            (trees && DASHED_CALL.test(d.value))
          ) {
            before ??= customBefore(candidates, c, resets);
            (reverts ??= new Map()).set(d.prop, {
              layer:
                customUnder(d.prop, candidates, c) ??
                resets?.get(d.prop) ??
                undefined,
              rule: before.get(d.prop),
            });
          } else reverts?.delete(d.prop);
          continue;
        }
        // what the layers under this one say, and nothing where they say
        // nothing
        const value = customUnder(d.prop, candidates, c);
        if (value !== null) own.set(d.prop, value);
        else if (resets?.has(d.prop)) {
          own.set(d.prop, resets.get(d.prop) ?? 'initial');
        } else own.delete(d.prop);
      }
    }
    const env = inherits ? this._inheritEnv(parentStyle, '') : this._ifEnv;
    let withAttributes = attributes
      ? { ...env, attribute: this._attributeOf }
      : env;
    if (items)
      withAttributes = { ...withAttributes, randomItem: this._randomItem };
    if (trees) {
      const container = this._containerAsker();
      withAttributes = { ...withAttributes, trees, container };
    }
    const made = customProperties(
      own,
      parent,
      withAttributes,
      this._registered,
      tainted,
      null,
      reverts,
    );
    // what a registered property's value computes to waits for the
    // element's font (`_computedCustom`), which may have read the set
    // and so does an `if()`'s `style()`, which compares in its units
    let queries = false;
    for (const value of own.values()) queries ||= STYLE_QUERY.test(value);
    if (queries || trees || (this._registered && this._setsRegistered(own))) {
      DECLARED.set(made, {
        own,
        parent,
        env: withAttributes,
        tainted,
        reverts,
      });
    }
    if (!attributes && !items) this._customs.set(key, made);
    return made;
  }

  /** Whether a set of declared custom properties holds a registered one of
   *  a syntax that computes: what has to be computed again once the
   *  element's font is known. */
  private _setsRegistered(own: ReadonlyMap<string, string>): boolean {
    for (const name of own.keys()) {
      const syntax = this._registered!.get(name)?.syntax;
      if (syntax !== undefined && syntax.trim() !== '*') return true;
    }
    return false;
  }

  /**
   * An element's custom properties with each registered one it sets at its
   * computed value (CSS Properties and Values 1, 2.4), against the
   * element's own font, line height, root and viewport: `14em` is `140px`
   * on an element of 10px, to its children and to a `var()` of it, an
   * unregistered property's among them. The set `_customFor` made is what
   * the element's font itself was read against, as written. Kept by that
   * set and what its values read of the element's units, so the elements
   * that share a set share this too, but where a value reads a container
   * or the element's place among its siblings.
   */
  private _computedCustom(
    raw: CustomProps,
    ctx: UnitContext,
    style: ComputedStyle,
  ): CustomProps {
    const declared = DECLARED.get(raw);
    if (!declared) return raw;
    let read = '';
    for (const [name, value] of raw.own) {
      if (value && this._registered?.get(name)?.syntax) read += `${value} `;
    }
    // and an `if()`'s `style()` compares any value in the element's units
    let queries = false;
    for (const value of declared.own.values()) {
      if (!STYLE_QUERY.test(value)) continue;
      read += `${value} `;
      queries = true;
    }
    let key: string | null = '';
    // the ones in a cycle with the element's font come to their initial
    // values (`_unitCycle`), which no other element's set shares
    const noted = UNIT_CYCLES.get(style);
    const cycles = noted
      ? new Set([...noted.values()].flatMap((names) => [...names]))
      : null;
    if (ELEMENT_UNITS.test(read) || cycles || declared.env?.trees) key = null;
    else if (queries || FONT_UNITS.test(read)) {
      key = [
        ctx.em,
        ctx.rem,
        ctx.vw,
        ctx.vh,
        ctx.scale,
        style.fontFamily,
        style.fontWeight,
        style.fontStyle,
        style.fontStretch,
        style.lineHeight,
        style.writingMode,
      ].join('|');
    }
    if (key !== null && (queries || LIGHT_DARK.test(read)))
      key += `|${style.colorScheme}`;
    // and a system colour the palette's or a browser's
    if (key !== null && style.webColors) key += '|web';
    // and `AccentColor` the element's own
    if (key !== null && this._accents && SYSTEM_COLOR.test(read)) {
      key += `|${style.passiveInherited['accent-color']}`;
    }
    let kept = COMPUTED_SETS.get(raw);
    const hit = key === null ? undefined : kept?.get(key);
    if (hit) return hit;
    const units = { ...ctx, colorScheme: style.colorScheme };
    let own = declared.own;
    if (cycles) {
      const swapped = new Map(own);
      // a registered one to its initial value, and an unregistered one
      // to the guaranteed-invalid value, which a `var()` falls back from
      for (const name of cycles) swapped.set(name, 'initial');
      own = swapped;
    }
    const made = customProperties(
      own,
      declared.parent,
      {
        ...(declared.env ?? this._ifEnv),
        asker: this._styleAsker(units, declared.parent),
      },
      this._registered,
      declared.tainted,
      // a tree-counting function is a number of the element that holds
      // the property (CSS Values 5, 9), a keyframe's as much as its own
      // and a `random()` its own, keyed by the property (`random.ts`),
      // where its syntax is a type's: under `*` it is kept as written
      (value, syntax, name) => {
        let v = hasTreeCounting(value) ? this._counted(value) : value;
        if (hasRandom(v) && syntax.trim() !== '*') {
          const resolved = resolveRandoms(v, name, this._randomBase);
          if (resolved === null) return null;
          v = resolved;
        }
        return computeRegistered(v, syntax, units);
      },
      declared.reverts,
    );
    if (key !== null) {
      if (!kept) COMPUTED_SETS.set(raw, (kept = new Map()));
      kept.set(key, made);
    }
    return made;
  }

  /** Whether a function's `@container` queries hold of the element, or the
   *  pseudo-element, being styled now: an answer no other shares. */
  private _containerAsker(): (queries: unknown) => boolean {
    const el = this._styling!;
    const self = this._stylingPseudo;
    return (queries) => {
      this._containerUnitRead = true;
      return this._containersHold([queries as ContainerQuery[]], el, self);
    };
  }

  /** What an `if()`'s `style()` reads of an element: its units, its
   *  properties' registrations, and `parent`'s properties for what it
   *  inherits (`IfEnvironment.asker`). */
  private _styleAsker(
    units: RegisteredContext,
    parent: CustomProps | null,
  ): NonNullable<IfEnvironment['asker']> {
    return {
      registered: (name) => this._registered?.get(name) ?? null,
      inherited: (name) => parent?.get(name),
      length: (text) => {
        const len = parseLength(text, units);
        return typeof len === 'number' ? len : null;
      },
      compute: (text, syntax) => computeRegistered(text, syntax, units),
      settle: (text, env) => {
        const counted = hasTreeCounting(text) ? this._counted(text) : text;
        if (!hasRandom(counted)) return counted;
        // keyed as what any substitution function works out is
        const early = earlyRandoms(
          counted,
          env.property ?? '',
          (env.randomsEarly ??= { n: 0 }),
        );
        return early === null
          ? null
          : resolveRandoms(early, env.property ?? '', this._randomBase);
      },
    };
  }

  /** The registered properties that do not inherit and that `parent`
   *  holds at other than their initial values, with those values: what an
   *  element under it is reset to. Null for none. */
  private _resetsUnder(
    parent: CustomProps,
  ): ReadonlyMap<string, string | null> | null {
    let known = this._resets.get(parent);
    if (known !== undefined) return known;
    let out: Map<string, string | null> | null = null;
    for (const [name, initial] of this._nonInherited!) {
      if (parent.get(name) !== (initial ?? undefined)) {
        (out ??= new Map()).set(name, initial);
      }
    }
    this._resets.set(parent, out);
    return out;
  }

  /** Whether a candidate sets a custom property. */
  private _hasCustom(c: Candidate): boolean {
    if (c.only >= 0) return !!c.declarations[c.only].custom;
    let has = CUSTOM_IN.get(c.declarations);
    if (has === undefined) {
      has = c.declarations.some((d) => !!d.custom);
      CUSTOM_IN.set(c.declarations, has);
    }
    return has;
  }

  /** A number for an object, to key a string by. */
  private _idOf(of: object): number {
    let id = this._ids.get(of);
    if (id === undefined) {
      id = this._nextId++;
      this._ids.set(of, id);
    }
    return id;
  }

  /**
   * What a canvas's `font` comes to (HTML 4.12.5.1.8): the shorthand over the
   * canvas's style, or over 10px where nothing styles it, with no line height
   * and in CSS pixels, since a context has no scale of the display's. Null
   * for what is no font, which the context ignores: a CSS-wide keyword too,
   * and a `var()`, which only a style has. `families` are the faces it is
   * set in where they are not the document's: a worker's. `root` is the
   * root element's style, which `rem` and `rlh` are of; and `lh` is the
   * canvas's own line height, as a font size's is its parent's (CSS Values
   * 4, 6.1.1), in CSS pixels as everything here is.
   */
  canvasFont(
    value: string,
    parent: ComputedStyle | null,
    families?: FontFamilies,
    rootStyle?: ComputedStyle | null,
  ): ComputedStyle | null {
    if (!fontQuery(value) || /var\(/i.test(value)) return null;
    const unit = parent ? this.scale * parent.effectiveZoom : 1;
    const above = {
      ...(parent ?? this.initial),
      fontSize: parent ? parent.fontSize / unit : 10,
    };
    const root = rootStyle ?? this._root ?? this.initial;
    const rootUnit = this.scale * root.effectiveZoom;
    const style = inherit(above, this.initial);
    applyDeclaration(style, above, 'font', value, {
      em: above.fontSize,
      rem: root.fontSize / rootUnit,
      lh: () =>
        parent ? this._lineHeightOf(parent) / unit : above.fontSize * 1.2,
      rlh: () => this._lineHeightOf(root) / rootUnit,
      vw: this.unitWidth / this.scale,
      vh: this.unitHeight / this.scale,
      scale: 1,
      initial: this.initial,
      fallbackFamily: () => this.initial.fontFamily,
      families: families
        ? (list) => families.map(list)
        : (list) => this._families?.map(list) ?? list,
    });
    // a canvas with no style to go by takes `math` as `medium`, as every
    // engine does, where the context's 10px is only what its relative units
    // are of (WPT's canvas.2d.disconnected-font-size-math)
    if (!parent && style.fontSizeMath) {
      style.fontSize =
        keywordFontSize('medium', above.fontSize, this.initial.fontSize) ??
        style.fontSize;
    }
    const faces = families ?? this._families;
    if (faces?.mapFor) style.fontFamily = faces.mapFor(style, false);
    style.lineHeight = 'normal';
    style.lineHeightIsLength = false;
    return style;
  }

  /**
   * `styleFor`, shared between the elements that must compute the same
   * style, with the key this element's children share under.
   *
   * A style is a function of the parent's style, the rules that match, the
   * presentational attributes, the inline style and whether the parent is a
   * flex container. Outside the rules `UNSHAREABLE` names, what matches
   * depends only on the element's tag and attributes and its ancestors', and
   * the hints read nothing else either. So the key is the parent's key, the
   * flex flag, the tag and every attribute — plus the pointer state where a
   * rule asks for it — and an element whose key has been computed in this
   * build takes that style object, matching nothing. A long document is a
   * few kinds of element many times over: the benchmark's 600 KB report is
   * 9,039 elements and 110 keys, and computing every style again was a third
   * of an edit.
   *
   * An element a rule `UNSHAREABLE` could reach is matched, since where it
   * sits decides what matches — and then shared by what matched: the same
   * parent, attributes and rules make the same style. That is what keeps a
   * striped table from being a style per row, and it keeps the key its
   * children share under, which an element-per-key would have taken from the
   * whole subtree.
   *
   * The style is handed out shared, so nothing may write to it — nothing
   * does after the cascade, and `rootStyle` does not go through here.
   */
  sharedStyleFor(
    el: Element,
    parentStyle: ComputedStyle,
    parentKey: number,
    inFlexContainer: boolean,
  ): SharedStyle {
    let shared = this._sharedStyleFor(
      el,
      parentStyle,
      parentKey,
      inFlexContainer,
    );
    if (this.visitedLink) {
      shared = this._withVisited(el, parentStyle, inFlexContainer, shared);
    }
    const size = this.transitionScopes?.get(el);
    if (size === undefined) return shared;
    // a transition's scope: its own style, and a key nothing else has
    const style = copyStyle(shared.style);
    SCOPE_READS.set(style, shared.style);
    style.viewTransitionScope = 'all';
    style.contain |= CONTAIN_LAYOUT;
    // and the groups of what is in it are in its own, unless a rule says
    // (CSS View Transitions 2, w3c/csswg-drafts#14995)
    if (!style.viewTransitionGroup) style.viewTransitionGroup = 'contain';
    // it is captured itself, as the document's root is, by the same name
    // where no rule gives it one or says `none`, as Chromium has it
    if (
      style.viewTransitionName === 'none' &&
      style.viewTransitionNameTree !== SAID_NONE
    ) {
      style.viewTransitionName = 'root';
      style.viewTransitionNameTree = shadowRootAround(el);
    }
    // and while its update runs it keeps the size it was captured at, as
    // though `contain: size` and that size were its rules'
    if (size) {
      style.contain |= CONTAIN_SIZE;
      style.containIntrinsicWidth = size.width;
      style.containIntrinsicHeight = size.height;
      style.containIntrinsicAutoWidth = false;
      style.containIntrinsicAutoHeight = false;
    }
    return { style, key: this._nextShareKey++ };
  }

  /**
   * Which links the host says are visited (`HtmlProps.visitedLinks`), asked
   * of an `<a>` or an `<area>` with an `href`, resolved. Null, which is the
   * default, is none: no visited style is worked out at all.
   */
  visitedLink: ((el: Element) => boolean) | null = null;
  /** Set while a visited style is worked out, which is the only time
   *  `:visited` matches anything. */
  private _visitedMode = false;
  /** The one link `:visited` matches while it does: the nearest one at or
   *  around the element styled, where it is visited, as Blink matches it.
   *  A link around that one matches neither `:visited` nor `:link`. */
  private _visitedFor: Element | null = null;
  private _nearestLink(el: Element): Element | null {
    for (let at: Element | null = el; at; at = flatParentOf(at)) {
      const tag = tagOf(at);
      if ((tag === 'a' || tag === 'area') && at.attribs.href !== undefined) {
        return at;
      }
    }
    return null;
  }
  private _isVisitedLink(el: Element): boolean {
    const tag = tagOf(el);
    return (
      (tag === 'a' || tag === 'area') &&
      el.attribs.href !== undefined &&
      this.visitedLink !== null &&
      this.visitedLink(el)
    );
  }

  /**
   * An element in a visited link, or one itself, with its visited style
   * (`css/visited.ts`): worked out with `:visited` matching, from its
   * parent's visited style, and kept beside a copy of its style that is its
   * own, which no other element shares. Paint reads that style's colours
   * and nothing else does.
   */
  private _withVisited(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    shared: SharedStyle,
  ): SharedStyle {
    // what a script may draw into a canvas and read back is never styled as
    // visited, whatever link it is or is in
    if (this.canvasContent && drawableCanvasOf(el)) return shared;
    if (VISITED_STYLE.has(shared.style)) return shared;
    const parentVisited = VISITED_STYLE.get(parentStyle);
    if (!parentVisited && !this._isVisitedLink(el)) return shared;
    let visited: ComputedStyle;
    const link = this._nearestLink(el);
    this._visitedMode = true;
    this._visitedFor = link && this._isVisitedLink(link) ? link : null;
    try {
      visited = this._computeStyle(
        el,
        parentVisited ?? parentStyle,
        inFlexContainer,
        this._candidates(el),
        true,
        null,
      );
    } finally {
      this._visitedMode = false;
    }
    const style = copyStyle(shared.style);
    VISITED_STYLE.set(style, visited);
    visitedSeen.any = true;
    const paint = visitedPaintStyle(style, visited, copyStyle);
    if (paint) VISITED_PAINT.set(style, paint);
    return { style, key: shared.key };
  }

  private _sharedStyleFor(
    el: Element,
    parentStyle: ComputedStyle,
    parentKey: number,
    inFlexContainer: boolean,
  ): SharedStyle {
    const kept = this._kept;
    if (
      kept !== null &&
      !this._rootMoved &&
      !kept.restyle.has(el) &&
      (!kept.follow || this._parentAsWas(el, parentStyle, kept)) &&
      !this._underNewContainer(el)
    ) {
      // An element the change did not reach keeps its style, under a key
      // of its own: a key stands for an element's ancestors, which the
      // elements styled again under it have in common, and two kept
      // elements with one style need not — a hover restyled in place
      // leaves a hovered card's children the styles its neighbours' have.
      let shared = this._keptShared.get(el);
      if (shared !== undefined) return shared;
      const was = kept.styles.get(el);
      if (was !== undefined && was.inFlex === inFlexContainer) {
        shared = { style: was.style, key: this._nextShareKey++ };
        this._keptShared.set(el, shared);
        return shared;
      }
    }
    const made = this._styleToShare(
      el,
      parentStyle,
      parentKey,
      inFlexContainer,
    );
    if (kept !== null) {
      const was = kept.styles.get(el)?.style;
      if (was && !sameContainer(was, made.style)) this._newContainers.add(el);
    }
    return made;
  }

  /** The elements this build found another kind of container than they
   *  were, or stopped being one: what a query in anything under one finds
   *  has changed, whatever its parent's style came to (`sameContainer`). */
  private _newContainers = new Set<Element>();
  private _underNewContainer(el: Element): boolean {
    if (!this._newContainers.size) return false;
    for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
      if (this._newContainers.has(at)) return true;
    }
    return false;
  }

  /** The style of an element no style kept answers for, shared where it
   *  can be. */
  private _styleToShare(
    el: Element,
    parentStyle: ComputedStyle,
    parentKey: number,
    inFlexContainer: boolean,
  ): SharedStyle {
    // one a script animates is as far through its animations as the page
    // has it, and another element alike in every way is not: two `<li>`s
    // with one faded in shared the fade
    if (this.scripts?.has(el)) {
      return {
        style: this.styleFor(el, parentStyle, inFlexContainer),
        key: this._nextShareKey++,
      };
    }
    let key = `${parentKey}\u0001${inFlexContainer ? 1 : 0}`;
    const tag = tagOf(el);
    // a name in no language this knows is one to a rule all the same
    const called = tag || `\u0002${el.name}`;
    key += `\u0001${called.length}:${called}`;
    // an XML document's `<html:p>` and `<svg:p>` have one tag
    if (el.namespace) key += `\u0001n${el.namespace}`;
    // what `:disabled` and `:enabled` read that no attribute says: whether
    // a legend is its fieldset's first, which a disabled one leaves live, and
    // whether a custom element takes part in forms (`UNSHAREABLE`)
    if (tag === 'legend') {
      if (isFirstLegend(el)) key += '\u0001first';
    } else if (tag.includes('-') && isFormAssociated(el)) {
      key += '\u0001form';
    }
    if (this._index.hoverSensitive) {
      if (this._pointer.hovered.has(el)) key += '\u0001:hover';
      if (this._pointer.active.has(el)) key += '\u0001:active';
    }
    // `:focus-within` is not shared under (`UNSHAREABLE`), and the focus
    // is on one element
    if (this._index.focusSensitive) {
      if (this._focus.element === el) {
        key += this._focus.visible ? '\u0001:focus-visible' : '\u0001:focus';
      } else if (matchesFocus(el, this._focus.element)) {
        // a host of the focused element's tree
        key += '\u0001:focus';
      }
    }
    // a direction its text gives it is in no attribute (`autoDirected`)
    if (autoDirected(el, tag, attr(el, 'dir')?.toLowerCase())) {
      this.directionHinted = true;
      key += `\u0001d${directionOf(el)}`;
    }
    // A `data-*` attribute means nothing to a style but what a rule reads
    // of it, which `_changeRules` says, as it does for a refresh that
    // changes one: unread, it would make every row of a list a key of its
    // own, and each row's subtree styled from nothing. TodoMVC gives each
    // `<li>` a `data-id`, and Speedometer's jQuery steps styled 500
    // elements a render. An `<input>`'s `value` is the same: a selector
    // reads it, and the states that read what a field holds are no
    // sharer's (`UNSHAREABLE`), its direction in the key above. Each
    // TodoMVC row holds an `<input class=edit value=…>` of its title.
    const attribs = el.attribs;
    for (const name in attribs) {
      if (
        ((name.length > 5 &&
          name.charCodeAt(4) === 45 &&
          name.startsWith('data')) ||
          (name === 'value' && tag === 'input')) &&
        !this._changeRules.readsAttribute(name)
      ) {
        continue;
      }
      const value = attribs[name];
      key += `\u0001${name.length}:${name}=${value.length}:${value}`;
    }
    // which tree's rules it is styled by, and where it hosts a tree, that
    // tree's `:host` rules: a `<b>` assigned to a slot in one card and the
    // `<b>` the slot falls back to in another have parents of one key, and
    // two `<my-card>`s alike in every way can host trees of other sheets
    if (this._scoped) {
      const tree = this._treeInfo(el).rules.id;
      if (tree) key += `\u0001s${tree}`;
      const shadow = shadowRootOf(el);
      if (shadow) key += `\u0001h${this._rootInfo(shadow).rules.id}`;
    }
    // and an image's hints are the attributes of the source it chose, where
    // that sizes it (`presentationHints`)
    if (tag === 'img' && this.dimensionSource) {
      const source = this.dimensionSource(el);
      if (source !== el) {
        const w = attr(source, 'width');
        const h = attr(source, 'height');
        key += `\u0001sized by=${w?.length ?? -1}:${w ?? ''}=${h?.length ?? -1}:${h ?? ''}`;
      }
    }
    if (!this._shareable(el)) {
      const matched: number[] = [];
      const candidates = this._candidates(el, matched);
      key += `\u0001${matched.join(',')}`;
      // and a MathML element's user agent declarations, which are no rule's
      const math = mathmlUserAgent(el);
      if (math) key += `\u0001m${mathmlListId(math)}`;
      let shared = this._sharedByMatch.get(key);
      if (shared === undefined) {
        shared = {
          style: this._computedFor(
            el,
            parentStyle,
            inFlexContainer,
            candidates,
            key,
            tag,
          ),
          key: this._nextShareKey++,
        };
        if (
          !this._running(shared.style, el) &&
          !this._containerUnitRead &&
          !this._attributeRead
        ) {
          this._sharedByMatch.set(key, shared);
        }
      }
      return shared;
    }
    let shared = this._shared.get(key);
    if (shared === undefined) {
      const matched: number[] = [];
      const candidates = this._candidates(el, matched);
      shared = {
        style: this._computedFor(
          el,
          parentStyle,
          inFlexContainer,
          candidates,
          `${key}\u0001${matched.join(',')}`,
          tag,
        ),
        key: this._nextShareKey++,
      };
      if (
        !this._running(shared.style, el) &&
        !this._containerUnitRead &&
        !this._attributeRead
      ) {
        this._shared.set(key, shared);
      }
    }
    return shared;
  }

  /**
   * An element's style, from the styles this cascade has worked out from
   * the same things before, in any build: its parent's style, the rules it
   * matched, its name and its attributes (`key`, less the share key its
   * parent had, which is the build's). A build's sharing starts again at
   * every build, and a list a page's script fills a row at a time — every
   * row a new element, TodoMVC's after each action — had each kind of
   * element in a row worked out again at each, which was most of what
   * building the rows cost.
   *
   * Only a style that read nothing but those is kept: none that holds a
   * length of the viewport, of the root's font, of a face or of a
   * container, which are noted on it and move apart from them; none that
   * read an attribute through an `attr()` (`_attributeRead`), since a
   * `data-*` one only a `style` attribute reads is in no key; none that
   * animates, which
   * a timeline keeps by the element; one with transitions only for an
   * element new to the document, which starts none; and of
   * no element whose style reads its state or what it holds (`_keepsNone`).
   * `scale` and the page's scheme are in the key, as everything else a
   * style is worked out from is this cascade's.
   */
  private _computedFor(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    candidates: Candidate[],
    key: string,
    tag: string,
  ): ComputedStyle {
    this._containerUnitRead = false;
    this._attributeRead = false;
    const timeline = this.timeline;
    const keeps =
      computedKeptOn &&
      !this._keepsNone(el, tag) &&
      (!timeline || timeline.empty || !timeline.animates(el));
    // a transition starts only from a style it had before or a starting
    // style, which one new to the document with no `@starting-style` rule
    // has none of: its style is its after-change style, as worked out
    const fresh =
      keeps &&
      !this._starting[''].size &&
      (this.previous?.(el, '') ?? UNRENDERED) === UNRENDERED;
    const local =
      `${key.slice(key.indexOf('\u0001'))}` +
      `\u0001x${this.scale}\u0001${this._pageScheme()}\u0001${this._displayKey}`;
    // under the style a parent's copy was made from, which it is to the
    // field: a row's children are found under the row's style however
    // many rows have had a copy of it
    const parentKept = this._copiedFrom.get(parentStyle) ?? parentStyle;
    let kept = keeps ? this._computed.get(parentKept) : undefined;
    const found = kept?.get(local);
    if (found && (fresh || found.transitions === NO_TRANSITIONS)) {
      computedReused += 1;
      // an element's own, as every style worked out is: what is kept by a
      // style — a pseudo-element's style worked out under it
      // (`pseudoStyleFor`), whether one came out as it was — takes one
      // that is the same object for the same element and moment alone
      const copy = copyComputedStyle(found);
      this._copiedFrom.set(copy, found);
      return copy;
    }
    const style = this._computeStyle(
      el,
      parentStyle,
      inFlexContainer,
      candidates,
      true,
      '',
    );
    if (
      keeps &&
      !this._containerUnitRead &&
      !this._attributeRead &&
      style.animations === NO_ANIMATIONS &&
      (fresh || style.transitions === NO_TRANSITIONS) &&
      style.contentVisibility !== 'auto' &&
      !VIEWPORT_SIDES.has(style) &&
      !FACE_READS.has(style) &&
      !ROOT_READS.has(style) &&
      !UNIT_CYCLES.has(style)
    ) {
      if (!kept) this._computed.set(parentKept, (kept = new Map()));
      // an id or a text a row's attributes hold is a key no other row has,
      // and a parent kept for the page's life would keep every one
      if (kept.size >= COMPUTED_PER_PARENT) kept.clear();
      // a copy, which nothing that changes a tree's styles where they are
      // reaches
      const pristine = copyComputedStyle(style);
      kept.set(local, pristine);
      this._copiedFrom.set(style, pristine);
    }
    return style;
  }

  /** Whether an element's style reads more than its name, its attributes,
   *  its parent's style and the rules it matched: the root's and the
   *  body's take the viewport's overflow, a dialog's, a popover's and one
   *  in full screen their state, a MathML element's, a list box's and a
   *  fieldset's what they hold, a table's in quirks mode the body's
   *  colour. */
  private _keepsNone(el: Element, tag: string): boolean {
    return (
      this._isRoot(el) ||
      tag === 'body' ||
      tag === 'html' ||
      tag === 'dialog' ||
      tag === 'select' ||
      tag === 'fieldset' ||
      tag === 'table' ||
      'popover' in el.attribs ||
      isFullscreen(el) ||
      isMathMLElement(el) ||
      // and one a canvas lays out the `drawable` attributes above it
      (this.canvasContent && drawableCanvasOf(el) !== null)
    );
  }

  /** Whether a style is an element's alone: one its animations run in is
   *  as far through them as its own started, and no other element's, and
   *  one its transitions run in is where its own are. */
  private _running(style: ComputedStyle, el: Element): boolean {
    // and one a script animates, at rest as much as on a clock
    if (this.scripts?.has(el)) return true;
    // and one whose `content-visibility: auto` skips what it holds while it
    // is not relevant to the user, which is the element's to be
    if (style.contentVisibility === 'auto') return true;
    const timeline = this.timeline;
    if (timeline === null) return false;
    return style.animations !== NO_ANIMATIONS || timeline.transiting(el);
  }

  /** Whether no rule `UNSHAREABLE` names could reach this element: the same
   *  buckets `_candidates` looks in. */
  private _shareable(el: Element): boolean {
    const index = this._index;
    if (index.ownStyleEverywhere) return false;
    // its user agent's declarations are of its place among its siblings,
    // which no sharing key says (`mathmlUserAgent`)
    if (isMathMLElement(el)) return false;
    // nor what classes an animation has it in, where its `class` says others
    if (classAnimated(el)) return false;
    // nor whether a select is a customizable one, which is noted as its
    // candidates are gathered (`_baseSelect`): one alike another was none
    if (el.name === 'select') return false;
    if (index.ownStyleTags.size && index.ownStyleTags.has(bucketTag(el))) {
      return false;
    }
    if (index.ownStyleRoot && !elementParent(el)) return false;
    if (index.ownStyleAttrs.size) {
      for (const name in el.attribs) {
        if (index.ownStyleAttrs.has(name.toLowerCase())) return false;
      }
    }
    if (index.ownStyleIds.size) {
      const id = attr(el, 'id');
      if (id && index.ownStyleIds.has(index.key(id))) return false;
    }
    if (index.ownStyleClasses.size) {
      const className = classOf(el);
      if (className) {
        for (const name of className.split(CLASS_SPACE)) {
          if (name && index.ownStyleClasses.has(index.key(name))) {
            return false;
          }
        }
      }
    }
    return true;
  }

  /**
   * The computed style for one element, given its parent's. The box builder
   * asks for every element in document order, through `sharedStyleFor`, so
   * a style is computed only for the elements with none to share.
   */
  styleFor(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    /** Whether the element is one of the document's, whose animations run
     *  on its timeline: not one `rootStyle` made up. */
    inDocument = true,
  ): ComputedStyle {
    return this._computeStyle(
      el,
      parentStyle,
      inFlexContainer,
      this._candidates(el),
      true,
      inDocument ? '' : null,
    );
  }

  /**
   * Styles for a restyle in place, shared as a build shares them
   * (`_styleToShare`): elements alike under parents alike come to one style,
   * worked out once, so a class that recolours a thousand rows, or a custom
   * property set on the root, works out no more styles than a build of them
   * would. A key stands for an element's ancestors, so what an element not
   * restyled here holds is shared among its own children alone. `end` once
   * the restyle is over.
   */
  restyleSharing(): RestyleSharing {
    const keys = new Map<Element | null, number>();
    const keyOf = (el: Element | null): number => {
      let key = keys.get(el);
      if (key === undefined) keys.set(el, (key = this._nextShareKey++));
      return key;
    };
    // of those worked out each for itself, by the style each had
    const alike = new Map<
      ComputedStyle,
      { parentKey: number; style: ComputedStyle; key: number }[]
    >();
    const end = (): void => {
      this._shared.clear();
      this._sharedByMatch.clear();
    };
    end();
    return {
      styleFor: (el, parent, parentStyle, inFlexContainer, was) => {
        // one in transition, or that could start one, or whose animation a
        // timeline keeps, is worked out from its own style before and at
        // its own time
        const timeline = this.timeline;
        const parentKey = keyOf(parent);
        if (
          was.transitions !== NO_TRANSITIONS ||
          (timeline && (timeline.animates(el) || timeline.transiting(el)))
        ) {
          const style = this.styleFor(el, parentStyle, inFlexContainer);
          // those that had one style, under parents alike, and come to one
          // again are alike still: a fade runs a list's rows in step, and
          // what they hold is then worked out once for all of them. Not one
          // an animation runs, which is noted of its style, and only those
          // with something in them to share
          if (
            (!el.children.some(isTag) && !shadowRootOf(el)) ||
            this.scripts?.has(el) ||
            style.animations !== NO_ANIMATIONS
          ) {
            keys.delete(el);
            return style;
          }
          let group = alike.get(was);
          if (!group) alike.set(was, (group = []));
          for (const one of group) {
            if (one.parentKey !== parentKey || !alikeDrawn(one.style, style)) {
              continue;
            }
            keys.set(el, one.key);
            return one.style;
          }
          const key = this._nextShareKey++;
          keys.set(el, key);
          // a few: an element none is in step with is not looked for
          if (group.length < 8) group.push({ parentKey, style, key });
          return style;
        }
        const shared = this._styleToShare(
          el,
          parentStyle,
          parentKey,
          inFlexContainer,
        );
        keys.set(el, shared.key);
        return shared.style;
      },
      end,
    };
  }

  /**
   * The style of an element's `::before` or `::after`, or null when it has
   * none: no rule reaches it, or the rules that do leave `content` at
   * `normal` or `none`, which make no box (CSS 2.1 12.2). It inherits from
   * the element's own style, as a pseudo-element does, and a flex or a grid
   * box's are items, as a `display: contents` element's in one are
   * (`holdsItems`). Not shared: few elements have one, and where
   * a rule gives every element one — a clearfix — the style is the cost of
   * the box it makes.
   */
  pseudoStyleFor(
    el: Element,
    which: 'before' | 'after',
    elementStyle: ComputedStyle,
  ): ComputedStyle | null {
    const index = this._pseudo[which];
    const indexed = index.size > 0 && index.reaches(el);
    const edges = this._scoped && this._scopedPseudos.has(which);
    if (!indexed && !edges) return null;
    // Worked out already under this very style, in a build: the builder
    // asks again for the counters, and a build that keeps an element's
    // style keeps what it was worked out from — what else changes one in a
    // build, the pointer, a band crossed, an animation's clock, styles the
    // element again (`KeptStyles`), into a style of its own. A crossing's
    // build matched a document's every `::before` and `::after` again, half
    // of it on Wikipedia. Not outside one: a hover or an animation frame
    // restyled in place changes a pseudo-element and not the element, and
    // what that comes to is kept for the next build to start from — where
    // it was worked out on the document's timeline. A layer's frames are
    // sampled on a fork of it (`sprites.ts`), at times through a cycle, and
    // a build that kept the element gave its pseudo-element the last.
    const style = (): ComputedStyle | null =>
      this._pseudoStyle(el, which, elementStyle, indexed, edges);
    if (this.timeline !== this._buildTimeline) return style();
    let kept = this._pseudoKept.get(el);
    if (kept?.from !== elementStyle) {
      kept = { from: elementStyle, before: undefined, after: undefined };
      this._pseudoKept.set(el, kept);
    } else if (this._inBuild && kept[which] !== undefined) {
      return kept[which];
    }
    return (kept[which] = style());
  }

  /** What `pseudoStyleFor` keeps, by element: the style worked out from,
   *  and each pseudo-element's style under it, undefined until asked. */
  private _pseudoKept = new WeakMap<
    Element,
    {
      from: ComputedStyle;
      before: ComputedStyle | null | undefined;
      after: ComputedStyle | null | undefined;
    }
  >();

  /**
   * Lets go of what `pseudoStyleFor` keeps for an element, where a restyle
   * in place passed over part of it: a drag's layout set aside the box of its
   * `::before`, so nothing asked for that pseudo-element's style at the width
   * the step is at. The build owed keeps the element's style where it came
   * out as it was, and would take the pseudo-element's kept under it, of a
   * width before: a `vw` in a `::before` stayed that of an earlier step once
   * the drag rested.
   */
  forgetPseudoStyles(el: Element): void {
    this._pseudoKept.delete(el);
  }

  /**
   * A `::before`'s or an `::after`'s style as `getComputedStyle` reads it:
   * the one `pseudoStyleFor` makes where the element has one, and where it
   * has none, what the rules that reach it make of it all the same — a
   * browser answers for a pseudo-element its rules style whether or not
   * they give it a `content`. Null where no rule reaches it. Kept nowhere,
   * and its animations at rest: a style of no content makes no box.
   */
  pseudoComputedStyle(
    el: Element,
    which: 'before' | 'after',
    elementStyle: ComputedStyle,
  ): ComputedStyle | null {
    const generated = this.pseudoStyleFor(el, which, elementStyle);
    if (generated) return generated;
    const index = this._pseudo[which];
    const indexed = index.size > 0 && index.reaches(el);
    const edges = this._scoped && this._scopedPseudos.has(which);
    if (!indexed && !edges) return null;
    return this._pseudoStyle(el, which, elementStyle, indexed, edges, false);
  }

  private _pseudoStyle(
    el: Element,
    which: 'before' | 'after',
    elementStyle: ComputedStyle,
    indexed: boolean,
    edges: boolean,
    /** Whether only one with a `content` is a style: one that makes a box,
     *  whose animations run. */
    generated = true,
  ): ComputedStyle | null {
    const candidates: Candidate[] = [];
    if (indexed) this._matchInto(this._pseudo[which], el, candidates);
    if (edges) this._scopedInto(el, which, candidates);
    if (!candidates.length) return null;
    // One that no rule gives a `content` is none, whatever else reaches it —
    // `content` is not inherited, and its initial `normal` is nothing here.
    // Tailwind's `*, ::before, ::after` reaches both of every element's.
    if (generated && !candidates.some(setsContent)) return null;
    candidates.sort(byCascade);
    const style = this._computeStyle(
      el,
      elementStyle,
      holdsItems(elementStyle),
      candidates,
      false,
      generated ? which : null,
    );
    if (!generated) return style;
    if (style.content === 'normal' || style.content === 'none') return null;
    // what `auto` is on a `::before` or an `::after` (CSS UI 4, 6.1): text
    // a stylesheet made up, which no browser selects or copies
    if (style.userSelect === 'auto') style.userSelect = 'none';
    return style;
  }

  /**
   * The style of one of a view transition's pseudo-elements (CSS View
   * Transitions 1, 3): the rules for its part whose argument it answers —
   * its name or `*`, and classes its element had — over what the
   * transition gives it itself (`dynamic`: the user agent's, after its
   * sheet, 7.8), inheriting from `parentStyle`, the style of the part it
   * hangs in, and the root element's for the tree's root. Its animations
   * run on `timeline`, which is the transition's, as `key`.
   */
  transitionStyle(
    root: Element,
    part: TransitionPart['part'],
    name: string,
    classes: readonly string[],
    onlyChild: boolean,
    parentStyle: ComputedStyle,
    dynamic: readonly Declaration[],
    timeline: AnimationTimeline,
    key: string,
    /** The style under its animations, which `getKeyframes()` reads an
     *  end the rule has no frame at from. */
    underlying = false,
  ): ComputedStyle {
    const candidates: Candidate[] = [];
    if (this._transitionRules.size > 0) {
      this._matchInto(
        this._transitionRules,
        root,
        candidates,
        undefined,
        (indexed) => {
          const p = TRANSITION_PARTS.get(indexed.rule);
          return (
            !!p &&
            p.part === part &&
            (p.name === null || p.name === name) &&
            p.classes.every((c) => classes.includes(c)) &&
            (p.onlyChild === null || p.onlyChild === onlyChild)
          );
        },
      );
    }
    if (dynamic.length) {
      candidates.push({
        origin: Origin.UserAgent,
        context: 0,
        tree: null,
        layer: null,
        // as `:root::view-transition-group(name)` is, over the sheet's
        // `(*)` rules
        specificity: 1_001,
        order: -1,
        declarations: dynamic as Declaration[],
        only: -1,
      });
    }
    candidates.sort(byCascade);
    if (underlying) {
      return this._cascadeStyle(root, parentStyle, false, candidates, false);
    }
    const was = this.timeline;
    this.timeline = timeline;
    try {
      return this._computeStyle(
        root,
        parentStyle,
        false,
        candidates,
        false,
        key,
      );
    } finally {
      this.timeline = was;
    }
  }

  /**
   * A control as a page reads it. One the palette draws has the palette's
   * border and ground in its style, none and transparent, which is how the
   * box comes to the widget's size, and a page is owed the web's: what a
   * browser's `getComputedStyle` answers, and what a page that writes a
   * read value back builds on, as a library that copies an element's style
   * does, and every test of CSS UI 4's list. Written back, any of them takes
   * the palette's look off, as it takes a browser's; read as the palette's,
   * the control drew neither the web's look nor its own. The style itself
   * where the page styles the control, and where it is no control. Kept by
   * the style, as elements share one only where the same rules match them.
   */
  styleAsRead(
    el: Element,
    style: ComputedStyle,
    parentStyle: ComputedStyle,
  ): ComputedStyle {
    if (
      style.styledControl ||
      !PALETTE_TAGS.has(tagOf(el)) ||
      drawnByDocument(el)
    ) {
      return style;
    }
    const kept = READ_STYLES.get(style);
    if (kept) return kept;
    const web = this._cascadeStyle(
      el,
      parentStyle,
      false,
      this._candidates(el).filter((c) => !PALETTE_CHROME.has(c.declarations)),
      false,
    );
    const read = copyStyle(style);
    for (const field of PALETTE_FIELDS) {
      (read as unknown as Record<string, unknown>)[field] = web[field];
    }
    READ_STYLES.set(style, read);
    return read;
  }

  /** An element's style under its animations and transitions: what an
   *  animation's keyframes run from and to where they give no value. */
  underlyingStyleFor(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    /** A keyframe's declarations, at the animation origin over the rest:
     *  what the frame's values compute to (`KeyframeEffect.getKeyframes`). */
    frame: readonly Declaration[] | null = null,
  ): ComputedStyle {
    const candidates = this._candidates(el);
    return this._cascadeStyle(
      el,
      parentStyle,
      inFlexContainer,
      frame ? withAnimations(candidates, [[...frame]]) : candidates,
      true,
    );
  }

  /**
   * The style of the `::backdrop` of an element in its top layer (CSS
   * Position 4, 3.2): a box fixed to the viewport, all of it, under the
   * element and over everything before it in the layer, in the UA sheet's
   * dim — Primer's search dialog sets its own. It inherits from its element
   * (CSS Position 4 since 2023, and Chrome), so a dialog's `color` is its
   * backdrop's `currentColor`. Drawn at rest: a backdrop's animations, a
   * fade in as the dialog opens, run on no clock here.
   */
  /**
   * The style of the slot a `<select>`'s children are in, in the user
   * agent's shadow tree (HTML 15.5.15, whatwg/html#3748): `display:
   * contents`, the select's inherited properties and the rest initial,
   * which is what a child takes with `inherit`. One for each style of the
   * select, so what is kept by a parent's style finds it again.
   */
  selectSlotStyle(selectStyle: ComputedStyle): ComputedStyle {
    let slot = this._selectSlots.get(selectStyle);
    if (!slot) {
      slot = inherit(selectStyle, this.initial);
      slot.display = 'contents';
      this._selectSlots.set(selectStyle, slot);
    }
    return slot;
  }
  private _selectSlots = new WeakMap<ComputedStyle, ComputedStyle>();

  /**
   * The style of a `<details>`'s `::details-content` (CSS Pseudo 4, 3.4):
   * the box all it holds but its summary is in, which inherits from it —
   * the UA sheet's `display: block`, and `content-visibility: hidden` while
   * it is shut, which leaves it a box of no size with nothing in it. Its
   * animations and transitions run on the element's clock as a `::before`'s
   * do, so an accordion can open a height to `auto` (`interpolate-size`).
   */
  detailsContentStyleFor(
    el: Element,
    elementStyle: ComputedStyle,
  ): ComputedStyle {
    const index = this._pseudo['details-content'];
    const candidates: Candidate[] = [];
    if (index.size > 0 && index.reaches(el)) {
      this._matchInto(index, el, candidates);
    }
    if (this._scoped && this._scopedPseudos.has('details-content')) {
      this._scopedInto(el, 'details-content', candidates);
    }
    candidates.sort(byCascade);
    return this._computeStyle(
      el,
      elementStyle,
      elementStyle.display === 'flex' || elementStyle.display === 'inline-flex',
      candidates,
      false,
      'details-content',
    );
  }

  /**
   * The style of a `::before` or an `::after` in the box of a
   * `::details-content` or a `::picker(select)` (CSS Pseudo 4, 4.2),
   * inheriting from that box's, `parentStyle`: null where nothing gives it a
   * `content`, which makes no box. At rest: none of its animations run.
   */
  nestedPseudoStyleFor(
    el: Element,
    which: NestedPseudo,
    parentStyle: ComputedStyle,
  ): ComputedStyle | null {
    const index = this._pseudo[which];
    if (index.size === 0 || !index.reaches(el)) return null;
    const candidates: Candidate[] = [];
    this._matchInto(index, el, candidates);
    if (!candidates.some(setsContent)) return null;
    candidates.sort(byCascade);
    const style = this._computeStyle(
      el,
      parentStyle,
      holdsItems(parentStyle),
      candidates,
    );
    if (style.content === 'normal' || style.content === 'none') return null;
    if (style.userSelect === 'auto') style.userSelect = 'none';
    return style;
  }

  /** Whether any rule styles a `::column`: what a snap container asks
   *  before it looks for columns among its areas. */
  get styledColumns(): boolean {
    return this._pseudo.column.size > 0;
  }

  /** Whether any rule styles a `::column::scroll-marker`: what a layout asks
   *  before it counts any columns (`HtmlViewNode._columnsMoved`). */
  get markedColumns(): boolean {
    return this._pseudo['column-marker'].size > 0;
  }

  /**
   * A multicol container's `::column` style (CSS Overflow 5, 5.1): what its
   * columns take, of which only the scroll snapping properties do anything
   * here, a column a snap area where its `scroll-snap-align` says. Null
   * where no rule styles one.
   */
  columnStyleFor(
    el: Element,
    elementStyle: ComputedStyle,
    /** Whether it is made where no rule styles one too. */
    made = false,
  ): ComputedStyle | null {
    const index = this._pseudo.column;
    const candidates: Candidate[] = [];
    if (index.size > 0 && index.reaches(el)) {
      this._matchInto(index, el, candidates);
    }
    if (this._scoped && this._scopedPseudos.has('column')) {
      this._scopedInto(el, 'column', candidates);
    }
    if (!candidates.length && !made) return null;
    candidates.sort(byCascade);
    return this._computeStyle(el, elementStyle, false, candidates, false, null);
  }

  /**
   * The style of a scroll container's `::scroll-marker-group`, or of an
   * element's `::scroll-marker` (CSS Overflow 5, 3): what the rules for it
   * make of it, inheriting from the element, blockified as a box beside the
   * scroller is, and made whether or not a rule reaches it. Null for a
   * marker no rule gives a `content`, which makes no box as a `::before`
   * makes none.
   */
  scrollMarkerStyleFor(
    el: Element,
    which: 'scroll-marker' | 'scroll-marker-group' | 'column-marker',
    elementStyle: ComputedStyle,
    /** Whether a page asks (`getComputedStyle`), which is answered of a
     *  marker no `content` makes a box of too. */
    read = false,
  ): ComputedStyle | null {
    const make = () => this._scrollMarkerStyle(el, which, elementStyle, read);
    return which === 'scroll-marker-group'
      ? this._styledBeside(el, make)
      : make();
  }

  private _scrollMarkerStyle(
    el: Element,
    which: 'scroll-marker' | 'scroll-marker-group' | 'column-marker',
    elementStyle: ComputedStyle,
    read: boolean,
  ): ComputedStyle | null {
    const index = this._pseudo[which];
    const candidates: Candidate[] = [];
    if (index.size > 0 && index.reaches(el)) {
      this._matchInto(index, el, candidates);
    }
    if (this._scoped && this._scopedPseudos.has(which)) {
      this._scopedInto(el, which, candidates);
    }
    // the group is made whether or not a rule styles it, of the initial
    // style, blockified (WPT's scroll-marker-group-015); a marker only where
    // a rule gives it a `content`
    if (which !== 'scroll-marker-group' && !read) {
      if (!candidates.length || !candidates.some(setsContent)) return null;
    }
    candidates.sort(byCascade);
    const style = this._computeStyle(
      el,
      elementStyle,
      false,
      candidates,
      false,
      null,
    );
    if (which !== 'scroll-marker-group') {
      if (read) return style;
      if (style.content === 'normal' || style.content === 'none') return null;
      // text a stylesheet made up, as a `::before`'s (`_pseudoStyle`)
      if (style.userSelect === 'auto') style.userSelect = 'none';
      return style;
    }
    blockify(style, true);
    // whatever the page says, as Chrome computes it: layout contained, and
    // so a stacking context over the flow, and in the flow size contained
    // too, taking no room for its markers, so that the scroller's own size
    // never turns on them (CSS Overflow 5, 3.1.1). Absolute or fixed, it is
    // as large as they are (WPT's scroll-marker-group-016)
    style.contain |= CONTAIN_LAYOUT;
    if (style.position !== 'absolute' && style.position !== 'fixed') {
      style.contain |= CONTAIN_SIZE;
    }
    return style;
  }

  /**
   * The style of an option's `::checkmark` in a customizable select (CSS
   * UI 4): what the rules for it make of it, the UA sheet's `✓` among
   * them, inheriting from the option, blockified as a flex item. Null
   * where nothing gives it a `content`, which makes no box.
   */
  checkmarkStyleFor(
    el: Element,
    elementStyle: ComputedStyle,
  ): ComputedStyle | null {
    return this.selectPartStyleFor(el, 'checkmark', elementStyle);
  }

  /**
   * The style of a part of a customizable select (CSS UI 4): an option's
   * `::checkmark`, a drop-down's `::picker-icon` — each null where nothing
   * gives it a `content`, which makes no box — and a drop-down's
   * `::picker(select)`, made whatever reaches it. Each inherits from its
   * element, and the first two are blockified as the items of a flex box.
   */
  selectPartStyleFor(
    el: Element,
    which: 'checkmark' | 'picker-icon' | 'picker',
    elementStyle: ComputedStyle,
  ): ComputedStyle | null {
    const candidates = this._partCandidates(el, which);
    const generated = which !== 'picker';
    if (generated && !candidates.some(setsContent)) return null;
    candidates.sort(byCascade);
    // its animations run as a `::before`'s do, a script's among them
    const style = this._computeStyle(
      el,
      elementStyle,
      // the page may draw a shut picker in its button's row
      (generated || !isPickerOpen(el)) && holdsItems(elementStyle),
      candidates,
      false,
      which,
    );
    if (!generated) {
      // open, it is in the top layer, and out of the flow as all there is
      if (
        isPickerOpen(el) &&
        style.position !== 'absolute' &&
        style.position !== 'fixed'
      ) {
        style.position = 'absolute';
      }
      return style;
    }
    if (style.content === 'normal' || style.content === 'none') return null;
    return style;
  }

  /** The rules that reach an element's part of a customizable select. */
  private _partCandidates(
    el: Element,
    which: 'checkmark' | 'picker-icon' | 'picker',
  ): Candidate[] {
    const index = this._pseudo[which];
    const candidates: Candidate[] = [];
    if (index.size > 0 && index.reaches(el)) {
      this._matchInto(index, el, candidates);
    }
    if (this._scoped && this._scopedPseudos.has(which)) {
      this._scopedInto(el, which, candidates);
    }
    if (which === 'checkmark' && tagOf(el) === 'input') {
      pushRule(
        candidates,
        baseRule(checkmarkDeclarations(el)),
        Origin.UserAgent,
        0,
        null,
      );
    }
    // a picker that is shut is `display: none`, which a transition of its
    // `display` holds off as it does a popover's
    if (which === 'picker' && !isPickerOpen(el)) {
      pushRule(candidates, baseRule(SHUT_PICKER), Origin.UserAgent, 0, null);
    }
    return candidates;
  }

  /**
   * The style of an element's `::scroll-button()` for a direction (CSS
   * Overflow 5, 4): what the rules for it make of it, inheriting from the
   * element. Null where no rule gives it a `content`, which makes no box,
   * as a `::before` makes none.
   */
  scrollButtonStyleFor(
    el: Element,
    which: ScrollButton,
    elementStyle: ComputedStyle,
    /** Whether a page asks (`getComputedStyle`), which is answered of one
     *  no `content` makes a box of too. */
    read = false,
  ): ComputedStyle | null {
    const index = this._pseudo[which];
    if (
      !read &&
      (index.size === 0 || !index.declaresContent() || !index.reaches(el))
    ) {
      return null;
    }
    return this._styledBeside(el, () =>
      this._scrollButtonStyle(el, which, elementStyle, read),
    );
  }

  private _scrollButtonStyle(
    el: Element,
    which: ScrollButton,
    elementStyle: ComputedStyle,
    read: boolean,
  ): ComputedStyle | null {
    const index = this._pseudo[which];
    const candidates: Candidate[] = [];
    const { writingMode, direction } = elementStyle;
    this._matchInto(index, el, candidates, undefined, ({ rule }) => {
      const named = PHYSICAL_BUTTONS.get(rule);
      return (
        !named ||
        logicalScrollButton(named, writingMode, direction) ===
          which.slice('scroll-button-'.length)
      );
    });
    if (!read && !candidates.some(setsContent)) return null;
    candidates.sort(byCascade);
    // a button, with a button's look: the palette's, where the page leaves
    // its look alone, and the web's where it styles it, as for a `<button>`
    // (`dropPaletteChrome`; WPT's scroll-buttons-appearance)
    if (stylesControl(el, candidates)) {
      let kept = 0;
      for (const c of candidates) {
        if (
          c.origin === Origin.UserAgent &&
          PALETTE_CHROME.has(c.declarations)
        ) {
          continue;
        }
        candidates[kept++] = c;
      }
      candidates.length = kept;
    }
    const style = this._computeStyle(
      el,
      elementStyle,
      false,
      candidates,
      false,
      null,
    );
    if (read) return style;
    if (style.content === 'normal' || style.content === 'none') return null;
    return style;
  }

  /**
   * The style of a media element's `::cue` (WebVTT 8.2.1): what the rules
   * for it make of the cue's text, inheriting from the element, which the
   * builder gives the root of each cue it shows (`_cues` in boxes.ts). Its
   * `vw` and `vh` are the video's (WebVTT 7.4), so the default `5vh` is a
   * twentieth of the video's height, and not of the window's: `video` is
   * its size in device pixels, which the viewport stands at while it is
   * computed.
   */
  cueStyleFor(
    el: Element,
    elementStyle: ComputedStyle,
    video: { width: number; height: number },
    /** The cue's root as `::cue(selector)` matches it: `*`, `:root`, and
     *  `#id` of the cue's identifier (WebVTT 8.2.1). */
    root: Element | null = null,
    /** The CSS of its track's STYLE blocks. */
    styles: readonly string[] = [],
  ): ComputedStyle {
    const width = this._viewportWidth;
    const height = this._viewportHeight;
    this._viewportWidth = video.width;
    this._viewportHeight = video.height;
    try {
      return this._cueStyle(el, elementStyle, root, styles);
    } finally {
      this._viewportWidth = width;
      this._viewportHeight = height;
    }
  }

  private _cueStyle(
    el: Element,
    elementStyle: ComputedStyle,
    root: Element | null,
    styles: readonly string[],
  ): ComputedStyle {
    const index = this._pseudo.cue;
    const candidates: Candidate[] = [];
    if (index.size > 0 && index.reaches(el)) {
      this._matchInto(index, el, candidates);
    }
    const nodes = this._pseudo['cue-node'];
    if (root && nodes.size > 0) {
      const ofRoot: Candidate[] = [];
      this._matchInto(nodes, root, ofRoot);
      for (const c of ofRoot) candidates.push(cueOnly(c, true));
    }
    if (this._scoped && this._scopedPseudos.has('cue')) {
      this._scopedInto(el, 'cue', candidates);
    }
    if (styles.length) this._embeddedInto(styles, root, true, candidates);
    candidates.sort(byCascade);
    return this._computeStyle(
      el,
      elementStyle,
      false,
      candidates.map((c) => cueOnly(c)),
      false,
      null,
    );
  }

  /**
   * The style of one of a cue's WebVTT Node Objects (WebVTT 8.2.1): what
   * the `::cue(selector)` rules whose selector matches `node` make of it,
   * inheriting from `parent`. `node` stands for the object — its name
   * (`c`, `i`, `b`, `u`, `v`, `lang`, `ruby`, `rt`), its classes, a voice's
   * `voice` and a language's `lang` — in a tree of its own, and `el` is the
   * video it is shown over. Its `vw` and `vh` are the video's.
   */
  cueNodeStyleFor(
    el: Element,
    node: Element,
    parent: ComputedStyle,
    video: { width: number; height: number },
    styles: readonly string[] = [],
  ): ComputedStyle {
    const width = this._viewportWidth;
    const height = this._viewportHeight;
    this._viewportWidth = video.width;
    this._viewportHeight = video.height;
    try {
      const index = this._pseudo['cue-node'];
      const candidates: Candidate[] = [];
      // the stand-in for the cue's object is in no tree, and its rule's
      // container queries are the video's, as `::cue`'s are (WPT's
      // container-for-cue)
      this._containerStand = [node, el];
      try {
        if (index.size > 0) this._matchInto(index, node, candidates);
      } finally {
        this._containerStand = null;
      }
      if (styles.length) this._embeddedInto(styles, node, false, candidates);
      candidates.sort(byCascade);
      return this._computeStyle(
        el,
        parent,
        false,
        candidates.map((c) => cueOnly(c, true)),
        false,
        null,
      );
    } finally {
      this._viewportWidth = width;
      this._viewportHeight = height;
    }
  }

  /**
   * The rules of a track's STYLE blocks a cue's root (`root`, where the
   * rule may have no argument) or one of its objects takes, as candidates
   * past the page's at their level, normal or `!important` (WPT's
   * embedded_style_cascade_priority and its layer twin). The compound
   * before `::cue` is matched against an element with no name, namespace,
   * attribute or parent, which the cue's pseudo-elements stand on: so
   * `:not(video)::cue` and `*|*::cue(b)` match, and `video::cue` or
   * `* ::cue(i)` do not (WebVTT 6.1's "hypothetical document").
   */
  private _embeddedInto(
    styles: readonly string[],
    stand: Element | null,
    root: boolean,
    out: Candidate[],
  ): void {
    const width = this.viewportWidth / this.scale;
    const height = this.viewportHeight / this.scale;
    for (const text of styles) {
      for (const rule of this._embeddedRules(text)) {
        const cue = /^([^]*?)::cue(?:\(\s*([^]*?)\s*\))?$/i.exec(
          rule.selector.replace(/^\s+|\s+$/g, ''),
        );
        if (!cue) continue;
        const [, origin, arg] = cue;
        if (arg === undefined ? !root : !stand) continue;
        if (
          !mediaMatches(
            rule.media,
            width,
            this.preferredScheme,
            height,
            this.scale,
            this.reader,
            this.scripting,
            this.screen,
            this.display,
          )
        ) {
          continue;
        }
        // white space before `::cue` is a descendant combinator: `* ::cue`
        // is the pseudo-element of an element inside another
        const of = /\s$/.test(origin) && origin.trim() ? `${origin}*` : origin;
        if (of.trim() && !this._embeddedMatch(of, EMBEDDED_ORIGIN)) continue;
        if (arg !== undefined && !this._embeddedMatch(arg, stand!)) continue;
        const at = out.length;
        pushRule(out, rule, Origin.Author);
        for (let i = at; i < out.length; i += 1) {
          const c = cueOnly(out[i], arg !== undefined);
          // the far end of its level: an outer context's normal
          // declarations win, and an inner one's `!important` ones
          out[i] = {
            ...c,
            context: c.origin === Origin.AuthorImportant ? 1 : -1,
          };
        }
      }
    }
  }

  private readonly _embeddedSheets = new Map<string, StyleRule[]>();
  private readonly _embeddedMatchers = new Map<
    string,
    ((el: Element) => boolean) | null
  >();

  private _embeddedRules(text: string): StyleRule[] {
    let rules = this._embeddedSheets.get(text);
    if (!rules) {
      // a URL in one is a `data:` URL, or nothing: no STYLE block fetches
      // (WebVTT 6.1, and WPT's embedded_style_urls), so a declaration
      // naming another is dropped as one that does not parse
      rules = parseStylesheet(text).rules.map((rule) => {
        const kept = rule.declarations.filter(
          (d) => !/url\(\s*(?!['"]?\s*data:)/i.test(d.value),
        );
        return kept.length === rule.declarations.length
          ? rule
          : { ...rule, declarations: kept };
      });
      this._embeddedSheets.set(text, rules);
    }
    return rules;
  }

  private _embeddedMatch(selector: string, el: Element): boolean {
    let match = this._embeddedMatchers.get(selector);
    if (match === undefined) {
      match = this._compile(selector);
      this._embeddedMatchers.set(selector, match);
    }
    return !!match && match(el);
  }

  /**
   * The style of a customizable select's picker's `::backdrop`, which is its
   * alone, under the sheet's rule for every backdrop: null where no rule
   * names one, since what a popover's is otherwise draws nothing. At rest.
   */
  pickerBackdropStyleFor(
    el: Element,
    pickerStyle: ComputedStyle,
  ): ComputedStyle | null {
    const index = this._pseudo['picker-backdrop'];
    if (index.size === 0 || !index.reaches(el)) return null;
    const candidates: Candidate[] = [];
    this._matchInto(index, el, candidates);
    if (!candidates.length) return null;
    const every: Candidate[] = [];
    this._matchInto(this._pseudo.backdrop, el, every);
    candidates.push(...every.filter((c) => fromUserAgent(c.origin)));
    return this._backdropOf(el, pickerStyle, candidates);
  }

  backdropStyleFor(el: Element, elementStyle: ComputedStyle): ComputedStyle {
    const index = this._pseudo.backdrop;
    const candidates: Candidate[] = [];
    if (index.size > 0 && index.reaches(el)) {
      this._matchInto(index, el, candidates);
    }
    if (this._scoped && this._scopedPseudos.has('backdrop')) {
      this._scopedInto(el, 'backdrop', candidates);
    }
    // its animations and transitions run, as a `::before`'s do
    return this._backdropOf(el, elementStyle, candidates, 'backdrop');
  }

  private _backdropOf(
    el: Element,
    elementStyle: ComputedStyle,
    candidates: Candidate[],
    target?: 'backdrop',
  ): ComputedStyle {
    candidates.sort(byCascade);
    const style = this._computeStyle(
      el,
      elementStyle,
      false,
      candidates,
      false,
      target,
    );
    // in the top layer with its element, and out of the flow as it is
    if (style.position !== 'absolute' && style.position !== 'fixed') {
      style.position = 'absolute';
      blockify(style, false);
    }
    // with a box of its own, as its element has (CSS Position 4, 3.1)
    if (style.display === 'contents') style.display = 'block';
    return style;
  }

  /**
   * The rules for an element's `::first-letter`, or null when none reaches
   * it. They are matched against the element here, and its style computed
   * later by `firstLetterStyle`, because the pseudo-element inherits from
   * the box its letter turns out to be in — a `<span>` the block opens with,
   * a `::before` — which the builder has not reached yet.
   */
  firstLetterRules(
    el: Element,
    /** Its `::details-content`'s or its picker's, for the box that is. */
    which:
      | 'first-letter'
      | 'details-content-first-letter'
      | 'picker-first-letter' = 'first-letter',
  ): FirstLetterRules | null {
    const matched = this._pseudoCandidates(el, which);
    if (!matched?.length) return null;
    const candidates = applying(matched, firstLetterTakes);
    candidates.sort(byCascade);
    return { el, candidates };
  }

  /** Whether any rule styles a `::first-line`: a document with none asks
   *  nothing more of its blocks. */
  get hasFirstLine(): boolean {
    return (
      this._pseudo['first-line'].size > 0 ||
      this._pseudo['details-content-first-line'].size > 0 ||
      this._pseudo['picker-first-line'].size > 0 ||
      (this._scoped && this._scopedPseudos.has('first-line'))
    );
  }

  /**
   * The rules that reach an element's `::first-line`, `::first-letter` or
   * `::selection`: the indexed ones, and those at a shadow tree's edges,
   * a `::part()`'s or a `::slotted()`'s, which no index holds (CSS Shadow
   * Parts 1, 4.2). Null where neither could reach it.
   */
  private _pseudoCandidates(
    el: Element,
    which:
      | 'first-line'
      | 'first-letter'
      | 'selection'
      | 'details-content-first-line'
      | 'details-content-first-letter'
      | 'picker-first-line'
      | 'picker-first-letter',
  ): Candidate[] | null {
    const index = this._pseudo[which];
    const indexed = index.size > 0 && index.reaches(el);
    const edges = this._scoped && this._scopedPseudos.has(which);
    if (!indexed && !edges) return null;
    const candidates: Candidate[] = [];
    if (indexed) this._matchInto(index, el, candidates);
    if (edges) this._scopedInto(el, which, candidates);
    return candidates;
  }

  /** Whether any rule styles a `::first-letter`, which a block's letter is
   *  looked for through its first blocks for (`buildSubtrees`). */
  get hasFirstLetter(): boolean {
    return (
      this._pseudo['first-letter'].size > 0 ||
      this._pseudo['details-content-first-letter'].size > 0 ||
      this._pseudo['picker-first-letter'].size > 0 ||
      (this._scoped && this._scopedPseudos.has('first-letter'))
    );
  }

  /**
   * A list item's `::marker` style, inheriting from its own, or null when no
   * rule reaches it (CSS Lists 3, 3.1): the colour and the font a bullet or
   * a number is set in, and a `content` it is set as instead.
   */
  markerStyle(
    el: Element,
    style: ComputedStyle,
    /** The `::before` or `::after` whose marker it is, where it is one of
     *  those: `style` is then that pseudo-element's. */
    of?: 'before' | 'after',
  ): ComputedStyle | null {
    const index = this._pseudo[of ? (`${of}-marker` as const) : 'marker'];
    // an item's own marker runs its animations and transitions, as a
    // `::before` does, a script's as much as its rules'; a `::before`'s or
    // an `::after`'s is drawn at rest
    const target = of ? null : 'marker';
    const scripted = target !== null && !!this.scripts?.of(el, target);
    const matched: Candidate[] = [];
    if (index.size && index.reaches(el)) this._matchInto(index, el, matched);
    if (!matched.length && !scripted) return null;
    return this._markerOf(el, style, matched, target);
  }

  /**
   * A `::marker`'s computed style as `getComputedStyle` reads it: its rules'
   * (`markerStyle`), or where none reaches it the style it would be made
   * with all the same — its element's inherited, under the HTML style
   * sheet's `::marker` rule.
   */
  markerComputedStyle(el: Element, style: ComputedStyle): ComputedStyle {
    return (
      this.markerStyle(el, style) ?? this._markerOf(el, style, [], 'marker')
    );
  }

  /**
   * A marker's style from the rules that reach it, what applies to a marker
   * of them (`forMarker`), under the HTML style sheet's `::marker` rule
   * (`MARKER_SHEET`): a user agent's, which a rule's `revert` goes back to
   * (CSS Cascade 4, 7.3.3) and an animation goes over.
   */
  private _markerOf(
    el: Element,
    style: ComputedStyle,
    matched: Candidate[],
    target: string | null,
  ): ComputedStyle {
    const candidates = applying(matched, markerTakes);
    candidates.push(MARKER_SHEET);
    candidates.sort(byCascade);
    return this._computeStyle(el, style, false, candidates, false, target);
  }

  /** Whether any rule styles a `::selection`: a document with none draws
   *  a selection in the palette's colour, and asks nothing. */
  get hasSelection(): boolean {
    return (
      this._pseudo.selection.size > 0 ||
      (this._scoped && this._scopedPseudos.has('selection'))
    );
  }

  /**
   * An element's `::selection`, over its parent's (`parent`, null for the
   * palette's own): the colour and the background the rules that reach it
   * set, and its parent's for either they leave alone. Both inherit along
   * the chain of highlights rather than the elements' (CSS Pseudo 4, 3.5,
   * "highlight inheritance"), which is what Chrome draws: a `<span>` in a
   * `div::selection { background: red }` is selected in red, and a `<p>`
   * whose own rule sets only a colour keeps the red under it.
   *
   * The palette's highlight is taken only where no rule has set either
   * (3.6, "paired defaults"): one that sets a colour and no background is
   * selected over none, as Chrome has it. A rule that sets neither — a
   * `text-shadow` only — leaves the element where its parent was.
   */
  selectionStyle(
    el: Element,
    style: ComputedStyle,
    parent: SelectionStyle | null,
  ): SelectionStyle | null {
    return this._visitedHighlight(el, style, (from) =>
      this._selectionStyle(el, from, parent),
    );
  }

  private _selectionStyle(
    el: Element,
    style: ComputedStyle,
    parent: SelectionStyle | null,
  ): SelectionStyle | null {
    const candidates = this._pseudoCandidates(el, 'selection');
    if (!candidates?.length) return parent;
    candidates.sort(byCascade);
    const sets = highlightSets(candidates);
    const { color, background, decorated, shadowed } = sets;
    if (!color && !background && !decorated && !shadowed) return parent;
    const own = this._computeStyle(el, style, false, candidates);
    let shadow = parent?.shadow ?? null;
    if (shadowed) {
      const shadows = drawnShadows(own.textShadow);
      shadow = shadows && { shadows, color: null };
    }
    const decoration = decorated
      ? highlightDecoration(own)
      : (parent?.decoration ?? null);
    if (!color && !background) {
      // lines and no colour: the colours are where the parent had them,
      // and the palette's at the root of the chain, as no rule set either
      return parent
        ? { ...parent, decoration, shadow }
        : { color: null, background: null, palette: true, decoration, shadow };
    }
    const ink = highlightInk(sets, own, parent);
    return {
      color: ink,
      ...highlightBackground(
        groundsItself(sets) ? own.backgroundColor : undefined,
        parent,
        ink,
      ),
      decoration,
      shadow,
    };
  }

  /**
   * What a `::selection` gives an SVG text content element's glyphs: its
   * `fill`, `stroke` and `stroke-width`, and its `color` as the fill where
   * it sets none, as Chrome paints selected SVG text (WPT's css-pseudo/
   * svg-text-selection-002, -fill-only and textpath-selection-011). Its
   * `text-shadow` goes under the text's own, and so by a name of its own
   * (`SELECTION_SHADOW`; svg-text-selection-shadow). Each from the nearest element up the chain whose rules set it, as a
   * highlight inherits (CSS Pseudo 4, 3.5). Null where none is set.
   */
  svgSelectionPaint(el: Element): Record<string, string> | null {
    const index = this._pseudo.selection;
    if (!index.size) return null;
    const out: Record<string, string> = {};
    for (let at: Element | null = el; at;) {
      if (index.reaches(at)) {
        const candidates: Candidate[] = [];
        this._matchInto(index, at, candidates);
        candidates.sort(byCascade);
        const own: Record<string, string> = {};
        for (const c of candidates) {
          for (const d of c.declarations) {
            if (SVG_SELECTION_PROPS.has(d.prop)) own[d.prop] = d.value;
          }
        }
        for (const [prop, value] of Object.entries(own)) {
          if (!(prop in out)) out[prop] = value;
        }
      }
      const up: AnyNode | null = at.parent;
      at = up && 'attribs' in up ? (up as Element) : null;
    }
    if (!out.fill && out.color) out.fill = out.color;
    delete out.color;
    if (out['text-shadow']) {
      out[SELECTION_SHADOW] = out['text-shadow'];
      delete out['text-shadow'];
    }
    return Object.keys(out).length ? out : null;
  }

  /** Whether any rule styles a custom highlight or `::target-text`
   *  (`highlightStyle`), which the UA sheet's does. */
  get hasHighlights(): boolean {
    return this._highlights.size > 0;
  }

  /**
   * An element's `::highlight(name)`, over its parent's: the colour and
   * the background the rules for that highlight set, and its parent's for
   * either they leave alone, inherited along the chain of that highlight as
   * `::selection`'s is (CSS Pseudo 4, 3.5). A custom highlight has no
   * default look: text no rule reaches is drawn as it was. `::target-text`
   * is the highlight named `TARGET_TEXT`, which the UA sheet gives one.
   */
  highlightStyle(
    el: Element,
    style: ComputedStyle,
    name: string,
    parent: SelectionStyle | null,
  ): SelectionStyle | null {
    return this._visitedHighlight(el, style, (from) =>
      this._highlightStyle(el, from, name, parent),
    );
  }

  /** What `styled` makes of a highlight over an element's style. A highlight
   *  is painted and read by nothing else, so a visited link's is its visited
   *  style's, `:visited` matching (`css/visited.ts`). */
  private _visitedHighlight(
    el: Element,
    style: ComputedStyle,
    styled: (from: ComputedStyle) => SelectionStyle | null,
  ): SelectionStyle | null {
    const visited = VISITED_STYLE.get(style);
    if (!visited || this._visitedMode) return styled(style);
    const link = this._nearestLink(el);
    this._visitedMode = true;
    this._visitedFor = link && this._isVisitedLink(link) ? link : null;
    try {
      return styled(visited);
    } finally {
      this._visitedMode = false;
    }
  }

  private _highlightStyle(
    el: Element,
    style: ComputedStyle,
    name: string,
    parent: SelectionStyle | null,
  ): SelectionStyle | null {
    let candidates: Candidate[] = [];
    if (!this._matchHighlight(name, el, candidates)) return parent;
    // the UA sheet's look, `::target-text`'s, is where the chain starts and
    // no more (CSS Pseudo 4, 3.5): matched on every element, it took the
    // place of what an author's `p::target-text` hands a `<span>` in it
    let agent = parent?.agent ?? false;
    if (parent) {
      candidates = candidates.filter((c) => !fromUserAgent(c.origin));
      if (agent) {
        // inherited, they are the user agent's still, and an author's colour
        // here takes both away as it does at the root (WPT's
        // highlight-paired-cascade-004)
        const sets = highlightSets(candidates);
        if (sets.color || sets.background) {
          agent = false;
          parent = { ...parent, color: null, background: null, agent };
        }
      }
    } else if (candidates.some((c) => fromUserAgent(c.origin))) {
      // and it is a paired default (3.3.1): an author's colour or
      // background takes both of its values away, so a `::target-text`
      // that sets only a background leaves the text the colour of what is
      // under it, a custom highlight's, where `MarkText` drew over it
      const author = candidates.filter((c) => !fromUserAgent(c.origin));
      const sets = highlightSets(author);
      if (sets.color || sets.background) candidates = author;
      else agent = true;
    }
    candidates.sort(byCascade);
    const sets = highlightSets(candidates);
    const { color, background, decorated, shadowed } = sets;
    if (!color && !background && !decorated && !shadowed) return parent;
    const own = this._computeStyle(el, style, false, candidates);
    const decoration = decorated
      ? highlightDecoration(own)
      : (parent?.decoration ?? null);
    let shadow = parent?.shadow ?? null;
    if (shadowed) {
      const shadows = drawnShadows(own.textShadow);
      shadow = shadows && { shadows, color: null };
    }
    const ink = highlightInk(sets, own, parent);
    return {
      color: ink,
      ...highlightBackground(
        groundsItself(sets) ? own.backgroundColor : undefined,
        parent,
        ink,
      ),
      decoration,
      shadow,
      ...(agent && { agent }),
    };
  }

  /**
   * The rules for a highlight that reach an element, into `out`: its own
   * index's, and for a custom highlight the universal highlight's beneath
   * them (`UNIVERSAL_HIGHLIGHT`). False where neither has a rule for it.
   */
  private _matchHighlight(key: string, el: Element, out: Candidate[]): boolean {
    const index =
      key === SELECTION ? this._pseudo.selection : this._highlights.get(key);
    let reached = false;
    if (index?.size && index.reaches(el)) {
      this._matchInto(index, el, out);
      reached = true;
    }
    // a `::part()`'s or a `::slotted()`'s highlight, at a shadow tree's
    // edges, which no index holds (CSS Shadow 1, 4.2.1: WPT's
    // pseudo-elements-after-part)
    const edge = key === SELECTION ? 'selection' : highlightTarget(key);
    if (this._scoped && this._scopedPseudos.has(edge)) {
      const before = out.length;
      this._scopedInto(el, edge, out);
      if (out.length > before) reached = true;
    }
    // a custom highlight's, which `::highlight(*)` names: none of the
    // user agent's, whose names start with a space
    if (key.startsWith(' ')) return reached;
    const universal = this._highlights.get(UNIVERSAL_HIGHLIGHT);
    if (universal?.size && universal.reaches(el)) {
      this._matchInto(universal, el, out);
      reached = true;
    }
    return reached;
  }

  /**
   * A highlight pseudo-element's computed style, as `getComputedStyle`
   * reads it (CSS Pseudo 4, 7.3), over its originating element's parent's
   * (`parent`, null at the root): `key` is `highlightKey`'s. Only the
   * properties a highlight takes are its own (3.2) — the colour, the
   * background colour, the text decoration, the text shadow, the fill and
   * the stroke — and each the rules leave alone, or set to `inherit` or
   * `unset`, is the parent's highlight's, inherited or not (3.5). At the
   * root it is its initial value, and the colour `currentColor`. Every
   * other property is the element's, which is what a font-relative length
   * is resolved against, and a custom property is the element's where the
   * highlight's rules set none.
   *
   * Worked out as it is asked for, and kept nowhere: the painter has its
   * own (`highlightStyle`), which is what a frame draws.
   */
  highlightPseudoStyle(
    el: Element,
    style: ComputedStyle,
    key: string,
    parent: HighlightPseudoStyle | null,
  ): HighlightPseudoStyle {
    // the value each field is last given, in cascade order
    const given = new Map<HighlightField, string>();
    let colour: Declaration | null = null;
    let position = false;
    let own: ComputedStyle | null = null;
    const matched: Candidate[] = [];
    if (this._matchHighlight(key, el, matched)) {
      const candidates: Candidate[] = [];
      for (const c of matched) {
        // the user agent's look — `::target-text`'s marks — is a paired
        // default (3.3.1) the painter falls back on, and no part of what
        // the cascade computes: Chrome reads the originating element's
        // colour where no author's rule sets one
        if (
          c.origin === Origin.UserAgent ||
          c.origin === Origin.UserAgentImportant
        ) {
          continue;
        }
        const declarations = pick(c).filter(
          (d) =>
            d.custom ||
            d.prop === UNDERLINE_POSITION ||
            Object.hasOwn(HIGHLIGHT_FIELDS, d.prop),
        );
        if (declarations.length) {
          candidates.push({ ...c, declarations, only: -1 });
        }
      }
      if (candidates.length) {
        candidates.sort(byCascade);
        for (const c of candidates) {
          for (const d of c.declarations) {
            for (const field of HIGHLIGHT_FIELDS[d.prop] ?? []) {
              given.set(field, d.value.trim().toLowerCase());
            }
            if (d.prop === 'color') colour = d;
            if (d.prop === UNDERLINE_POSITION) position = true;
          }
        }
        own = this._computeStyle(el, style, false, candidates);
      }
    }
    const out: ComputedStyle = {
      ...style,
      custom: own?.custom ?? style.custom,
    };
    const set = (field: HighlightField): boolean => {
      const value = given.get(field);
      return value !== undefined && value !== 'inherit' && value !== 'unset';
    };
    for (const field of HIGHLIGHT_FIELD_LIST) {
      if (field === 'color') continue;
      const from = set(field) ? own! : (parent?.style ?? this.initial);
      (out as unknown as Record<string, unknown>)[field] = from[field];
    }
    // an inherited property of the text's, which a highlight's own says over
    // what the highlight around it has, and never over its element's
    const around = position ? own! : parent?.style;
    const { [UNDERLINE_POSITION]: _own, ...inherited } = style.passiveInherited;
    const under = around?.passiveInherited[UNDERLINE_POSITION];
    out.passiveInherited = under
      ? { ...inherited, [UNDERLINE_POSITION]: under }
      : inherited;
    // the colour with the colour it was read from (`colorSource`)
    let waits: Declaration | null = null;
    let currentColor: boolean;
    let from: ComputedStyle;
    if (set('color')) {
      currentColor = given.get('color') === 'currentcolor';
      from = currentColor ? style : own!;
      if (!currentColor && /currentcolor/i.test(colour!.value)) waits = colour;
    } else if (parent?.waits) {
      // a colour made from `currentColor` is made again from each element's
      // own (WPT's highlight-cascade-currentcolor-color-mix)
      currentColor = false;
      waits = parent.waits;
      from = this._computeStyle(el, style, false, [
        { ...MARKER_SHEET, declarations: [waits] },
      ]);
    } else if (parent && !parent.currentColor) {
      currentColor = false;
      from = parent.style;
    } else {
      currentColor = true;
      from = style;
    }
    out.color = from.color;
    out.colorSource = from.colorSource;
    return { style: out, currentColor, waits };
  }

  /**
   * Whether a rule for a `::placeholder`, or a range's thumb or track, tests
   * the pointer (`hoverSensitive`) or the focus (`focusSensitive`). A move of
   * either restyles no box for it, where one for any other pseudo-element
   * does (`hoverPseudo`): what it changes is a widget's, which is told the
   * look again (`HtmlViewNode._reportControls`). `input:focus::placeholder
   * { color: transparent }`, which takes the hint away as the field is typed
   * into, is the one pages write.
   */
  widgetPartsFollow(state: 'hoverSensitive' | 'focusSensitive'): boolean {
    return (
      this._pseudo.placeholder[state] ||
      this._pseudo['slider-thumb'][state] ||
      this._pseudo['slider-track'][state] ||
      this._pseudo['file-selector-button'][state]
    );
  }

  /**
   * A text field's `::placeholder` style, inheriting from its own (CSS
   * Pseudo 4), or null where no rule reaches it — and the UA sheet's
   * reaches every field. Only the properties that apply to a `::first-line`
   * apply to it, and the widget it is handed to draws the colour and the
   * opacity of them (`controlRectsOf`).
   *
   * Kept by element, under the style it inherits from and the rules that
   * matched: the controls are reported at every layout, and a focus that
   * changes which rules match asks again and comes to another answer.
   */
  placeholderStyle(el: Element, style: ComputedStyle): ComputedStyle | null {
    return this._widgetPart(el, style, 'placeholder');
  }

  /**
   * A range's `::-webkit-slider-thumb` or `::-webkit-slider-runnable-track`
   * style, a number field's `::-webkit-inner-spin-button`, or a file input's
   * `::file-selector-button`, as `placeholderStyle`
   * is a field's hint's, or null where no rule reaches it. Its parent here
   * is the control, where Blink has the track and a box between them:
   * neither takes anything a page sets on them that the range would not
   * have handed on.
   */
  partStyle(
    el: Element,
    style: ComputedStyle,
    part: Exclude<WidgetPart, 'placeholder'>,
  ): ComputedStyle | null {
    return this._widgetPart(el, style, part);
  }

  private _widgetPart(
    el: Element,
    style: ComputedStyle,
    which: WidgetPart,
  ): ComputedStyle | null {
    const index = this._pseudo[which];
    const indexed = index.size > 0 && index.reaches(el);
    const edges = this._scoped && this._scopedPseudos.has(which);
    if (!indexed && !edges) return null;
    const candidates: Candidate[] = [];
    const matched: number[] = [];
    if (indexed) this._matchInto(index, el, candidates, matched);
    if (edges) this._scopedInto(el, which, candidates, matched);
    // a file input's button has the look its input has
    const base =
      which === 'file-selector-button' && style.appearanceText === 'base';
    if (base) {
      pushRule(
        candidates,
        baseRule(baseLookDeclarations('button', isDisabled(el))),
        Origin.UserAgent,
        0,
        null,
      );
    }
    if (!candidates.length) return null;
    const key = matched.join(',') + (base ? ` ${isDisabled(el)}` : '');
    const kept = this._widgetParts[which].get(el);
    if (kept?.from === style && kept.key === key) return kept.style;
    candidates.sort(byCascade);
    const out = this._computeStyle(el, style, false, candidates);
    this._widgetParts[which].set(el, { from: style, key, style: out });
    return out;
  }

  /**
   * Which of a scroll container's bars its `::-webkit-scrollbar` hides:
   * both at `display: none`, and the vertical one at `width: 0` and the
   * horizontal one at `height: 0`, as Chrome and Safari have it. Pages
   * hide a carousel's bar so, often beside `scrollbar-width: none`, which
   * the computed style holds. It hides nothing where `scrollbar-width` or
   * `scrollbar-color` is set. And how thick it makes the ones it leaves, in
   * device pixels, where it says so in a length: `width` the one down the
   * side, and `height` the one along the bottom. Kept by element, as a
   * placeholder's is.
   */
  scrollbarHidden(el: Element, style: ComputedStyle): OwnScrollbars {
    // which says nothing where the standard's own properties do (CSS
    // Scrollbars 1, and WPT's scrollbar-width-016)
    if (style.scrollbarWidth !== 'auto' || style.scrollbarThumbColor !== null) {
      return SHOWN;
    }
    const index = this._pseudo.scrollbar;
    if (!index.size || !index.reaches(el)) return SHOWN;
    const candidates: Candidate[] = [];
    const matched: number[] = [];
    this._matchInto(index, el, candidates, matched);
    if (!candidates.length) return SHOWN;
    const key = matched.join(',');
    const kept = this._scrollbars.get(el);
    if (kept?.from === style && kept.key === key) return kept.hidden;
    candidates.sort(byCascade);
    const out = this._computeStyle(el, style, false, candidates);
    const none = out.display === 'none';
    const hidden: OwnScrollbars = {
      x: none || out.height === 0,
      y: none || out.width === 0,
      own: true,
      ...(typeof out.width === 'number' && { width: out.width }),
      ...(typeof out.height === 'number' && { height: out.height }),
    };
    this._scrollbars.set(el, { from: style, key, hidden });
    return hidden;
  }

  /** What `scrollbarHidden` keeps, by element. */
  private _scrollbars = new WeakMap<
    Element,
    { from: ComputedStyle; key: string; hidden: OwnScrollbars }
  >();

  /** What `_widgetPart` keeps, by element. */
  private _widgetParts = {
    placeholder: new WeakMap<Element, KeptPart>(),
    'slider-thumb': new WeakMap<Element, KeptPart>(),
    'slider-track': new WeakMap<Element, KeptPart>(),
    'spin-button': new WeakMap<Element, KeptPart>(),
    'file-selector-button': new WeakMap<Element, KeptPart>(),
  };

  /**
   * An element's `::first-line` style, inheriting from its own, or null
   * when no rule reaches it (CSS 2.1 5.12.1).
   */
  firstLineStyle(
    el: Element,
    style: ComputedStyle,
    /** Its `::details-content`'s or its picker's, whose own style `style` is
     *  then. */
    which:
      | 'first-line'
      | 'details-content-first-line'
      | 'picker-first-line' = 'first-line',
  ): ComputedStyle | null {
    const matched = this._pseudoCandidates(el, which);
    if (!matched?.length) return null;
    const candidates = applying(matched, firstLineTakes);
    candidates.sort(byCascade);
    const line = this._computeStyle(
      el,
      style,
      false,
      candidates,
      false,
      which === 'first-line' ? which : null,
    );
    // an inline box, whatever the rules say of its `display`, its `float`
    // or its `position`, none of which applies to it (CSS Pseudo 4,
    // 2.1.1): `getComputedStyle` reads it so, as Chrome does
    line.display = 'inline';
    line.float = 'none';
    line.position = 'static';
    return line;
  }

  /**
   * The style of a `::first-letter` inside a box of `parentStyle`. It is an
   * inline box, or a float where it floats, whatever the rules say of its
   * `display` or its `position` (CSS 2.1 5.12.2). One with an
   * `initial-letter` is laid out as a float at the line's start in a font of
   * the size that takes (`sizeInitialLetter`), but where it is `asRead` by a
   * page, which reads what it computes to.
   */
  firstLetterStyle(
    rules: FirstLetterRules,
    parentStyle: ComputedStyle,
    asRead = false,
  ): ComputedStyle {
    const style = this._computeStyle(
      rules.el,
      parentStyle,
      false,
      rules.candidates as Candidate[],
      false,
      'first-letter',
    );
    if (!asRead) this._sizeInitialLetter(style, parentStyle);
    style.display = style.float === 'none' ? 'inline' : 'block';
    style.position = 'static';
    return style;
  }

  /** Make a letter with an `initial-letter` a float whose capitals are as
   *  tall as from the first line's cap height down to the baseline of the
   *  line its size says (CSS Inline 3, 7.3): what its own `font-size` and
   *  `line-height` say goes for nothing. One that floats already has none
   *  (7.1). `initialIn` in layout/block.ts places it. */
  private _sizeInitialLetter(
    style: ComputedStyle,
    parent: ComputedStyle,
  ): void {
    const letter = initialLetterOf(style);
    if (!letter) return;
    if (style.float !== 'none') {
      const { 'initial-letter': _, ...passive } = style.passive;
      style.passive = passive;
      return;
    }
    const cap = this._capOf(style) / style.fontSize;
    const tall =
      (letter.size - 1) * this._lineHeightOf(parent) + this._capOf(parent);
    if (cap > 0 && tall > 0) style.fontSize = tall / cap;
    style.textSize = style.fontSize;
    style.lineHeight = 'normal';
    style.lineHeightIsLength = false;
    style.float = parent.direction === 'rtl' ? 'right' : 'left';
    initialLetters.any = true;
  }

  /** Faces came or changed: what was read of one is read again, the list
   *  it is kept under being the same where a family has another weight now
   *  (`HtmlViewNode._takeFaces`). */
  facesChanged(): void {
    // whose font lists the walk of the tree's styles changes where they
    // are, and one only kept here would keep the old list
    this._computed = new WeakMap();
    this._copiedFrom = new WeakMap();
    this._xHeights.clear();
    this._capHeights.clear();
    this._zeroWidths.clear();
    this._waterWidths.clear();
    this._downAdvances.clear();
    this._normalLines.clear();
  }

  /** What a style with none of the palette's colours is made with
   *  (`ComputedStyle.webColors`): a browser's in the palette's scheme, the
   *  initial style and the system colours of them, and what each of the user
   *  agent's declarations is under them. Made the first time one is. */
  private get _web(): WebColors {
    return (this._webMade ??= webColorsOf(
      this.look,
      this.scale,
      this._uaSheet,
    ));
  }
  private _webMade: WebColors | null = null;
  /** The user agent's sheet as this cascade was handed it, the first. */
  private readonly _uaSheet: Stylesheet | undefined;
  private _lookFor(style: ComputedStyle): RootLook {
    return style.webColors ? this._web.look : this.look;
  }
  private _colorsFor(style: ComputedStyle): Map<string, string> {
    const table = style.webColors ? this._web.systemColors : this.systemColors;
    const accent = this._accents && style.passiveInherited['accent-color'];
    return accent && accent !== 'auto' ? this._accented(table, accent) : table;
  }

  /** A table of system colours whose `AccentColor` is an element's
   *  `accent-color` (CSS Color 4, 6.2), and whose `AccentColorText` is black
   *  or white, whichever is read on it. At `currentColor` both wait for the
   *  element's colour. Kept by the table and the colour. */
  private _accented(
    table: Map<string, string>,
    accent: string,
  ): Map<string, string> {
    const key = `${accent}|${table === this.systemColors}`;
    let made = this._accentTables.get(key);
    if (!made) {
      made = new Map(table)
        .set('accentcolor', accent)
        .set('accentcolortext', `contrast-color(${accent})`);
      this._accentTables.set(key, made);
    }
    return made;
  }
  private _accentTables = new Map<string, Map<string, string>>();

  /**
   * The style a canvas's content inherits from: the canvas's, with each value
   * the palette had a part in as a browser's colours make it. A colour it
   * inherits may be the palette's however far up it was set, so the canvas is
   * styled again from the root down, once with the palette and once without,
   * and what differs is taken. Everything else, what an animation is at among
   * it, is the canvas's own.
   */
  private _webParent(canvas: Element, style: ComputedStyle): ComputedStyle {
    const known = this._webParents.get(style);
    if (known) return known;
    const root = this._root;
    const [own, web] = this._bothColors(canvas);
    this._root = root;
    const out = copyStyle(style);
    const to = out as unknown as Record<string, unknown>;
    const a = own as unknown as Record<string, unknown>;
    const b = web as unknown as Record<string, unknown>;
    for (const key of Object.keys(a)) {
      if (key !== 'custom' && !sameValue(a[key], b[key])) to[key] = b[key];
    }
    // a registered colour is computed where it is set (`_computedCustom`)
    out.custom = web.custom?.over(own.custom, style.custom) ?? style.custom;
    out.webColors = true;
    this._webParents.set(style, out);
    return out;
  }
  private readonly _webParents = new WeakMap<ComputedStyle, ComputedStyle>();

  /** An element's style at rest with the palette's colours, and with none. */
  private _bothColors(el: Element): [ComputedStyle, ComputedStyle] {
    const parent = flatParentOf(el);
    const [own, web] = parent
      ? this._bothColors(parent)
      : [this.initial, this._web.initial];
    const flex = own.display === 'flex' || own.display === 'inline-flex';
    const of = (from: ComputedStyle): ComputedStyle =>
      this._computeStyle(el, from, flex, this._candidates(el), true, null);
    return [of(own), of(web)];
  }

  /** A colour as an element of a colour scheme computes it from: the system
   *  colours in it the palette's or a browser's, and the branch of each
   *  `light-dark()` the scheme picks. */
  inScheme(value: string, style: ComputedStyle | null): string {
    const read = SYSTEM_COLOR.test(value)
      ? systemColors(value, style ? this._colorsFor(style) : this.systemColors)
      : value;
    if (!LIGHT_DARK.test(read)) return read;
    const scheme = (style ?? this.initial).colorScheme;
    return lightDark(read, scheme) ?? value;
  }

  /** What one of a unit comes to in a computed style, in device pixels:
   *  an `SVGLength`'s `value`, which a script reads for an `ex` or a `vw`
   *  in a drawing (`svg-dom.ts`). Null for a unit this has no answer for. */
  unitLength(
    style: ComputedStyle,
    unit: string,
    rootStyle: ComputedStyle | null = null,
    /** Whose length it is, which its container units are of: the content
     *  box of the nearest size container above it (CSS Conditional 5,
     *  3.1), where with none they were the viewport's. */
    el: Element | null = null,
  ): number | null {
    const zoom = style.effectiveZoom;
    const root = rootStyle ?? this._root ?? this.initial;
    const rootZoom = zoom / root.effectiveZoom;
    const read = this._faceRead;
    const ctx: UnitContext = {
      em: style.fontSize,
      rem: root.fontSize * rootZoom,
      vw: this.unitWidth * zoom,
      vh: this.unitHeight * zoom,
      scale: this.scale * zoom,
      zoom,
      ex: () => this._exOf(style),
      cap: () => this._capOf(style),
      ch: () => this._chIn(style, style),
      ic: () => this._icIn(style, style),
      lh: () => this._lineHeightOf(style),
      rlh: () => this._lineHeightOf(root) * rootZoom,
      rex: () => this._exOf(root) * rootZoom,
      rcap: () => this._capOf(root) * rootZoom,
      rch: () => this._chIn(root, root) * rootZoom,
      ric: () => this._icIn(root, root) * rootZoom,
      ...(el && {
        // a script's measure, which notes no read of a container's
        cq: (axis: 'inline' | 'block') => {
          const query = axis === 'inline' ? CQ_INLINE : CQ_BLOCK;
          const found = this._containerFor(query, el, false, true);
          return this._unitBasis(query, found ? this._sizeOf(found[0]) : null);
        },
      }),
    };
    const len = parseLength(`1${unit}`, ctx);
    this._faceRead = read;
    return typeof len === 'number' ? len : null;
  }

  /** The scheme the page's supported colour schemes come to, which
   *  `color-scheme: normal` uses where the page says some, or undefined
   *  (`ApplyContext.pageScheme`). */
  pageScheme(): 'light' | 'dark' | undefined {
    return this._pageScheme();
  }

  private _pageScheme(): 'light' | 'dark' | undefined {
    const of = this.pageColorScheme;
    if (!of) return undefined;
    const kept = this._pageSchemeKept;
    if (kept?.of === of) return kept.scheme;
    const scheme =
      usedColorScheme(of, this.preferredScheme, this.initial.colorScheme) ??
      undefined;
    this._pageSchemeKept = { of, scheme };
    return scheme;
  }

  /** The x-height of a style's font: the font's own, asked once per face,
   *  or half an em. */
  private _exOf(style: FaceSource): number {
    return this._rawEx(style) * this._adjustFactor(style);
  }

  /** The x-height of a style's font at its `font-size`, before
   *  `font-size-adjust` scales it. */
  private _rawEx(style: FaceSource): number {
    this._faceRead = true;
    const key = faceKey(style);
    let ex = this._xHeights.get(key);
    if (ex === undefined) {
      ex = this._xHeightOf?.(faceOf(style)) ?? NaN;
      if (!(ex > 0)) ex = style.fontSize * 0.5;
      this._xHeights.set(key, ex);
    }
    return ex;
  }

  /**
   * What `font-size-adjust` scales a style's font by (CSS Fonts 5, 2.5): the
   * aspect it says over the one its metric of the first available font has,
   * at the style's `font-size`. 1 where it says none, or `from-font`, which
   * is the font's own aspect, or where the font has no such metric.
   */
  private _adjustFactor(style: FaceSource): number {
    const adjust = style.fontSizeAdjust;
    if (!adjust || adjust.value === 'from-font' || !(style.fontSize > 0)) {
      return 1;
    }
    const metric = this._metricOf(style, adjust.metric);
    return metric > 0 ? (adjust.value * style.fontSize) / metric : 1;
  }

  /** One of `font-size-adjust`'s metrics of a style's first available
   *  font at its `font-size`, in device pixels. An ideograph's height is an
   *  em, which no engine here measures otherwise. */
  private _metricOf(
    style: FaceSource,
    metric: NonNullable<ComputedStyle['fontSizeAdjust']>['metric'],
  ): number {
    switch (metric) {
      case 'cap-height':
        return this._rawCap(style);
      case 'ch-width':
        return this._rawCh(style);
      case 'ic-width':
        return this._rawIc(style);
      case 'ic-height':
        return style.fontSize;
      default:
        return this._rawEx(style);
    }
  }

  /** The size `font-size-adjust` sets a style's text at, and the value it
   *  computes to, a `from-font` the font's own aspect (CSS Fonts 5, 2.5). */
  private _settleAdjust(style: ComputedStyle): void {
    let adjust = style.fontSizeAdjust;
    if (adjust?.value === 'from-font') {
      const size = style.fontSize;
      const metric = size > 0 ? this._metricOf(style, adjust.metric) : 0;
      adjust = { metric: adjust.metric, value: size > 0 ? metric / size : 1 };
      style.fontSizeAdjust = adjust;
    }
    const size = adjust
      ? style.fontSize * this._adjustFactor(style)
      : style.fontSize;
    if (style.textSize !== size) style.textSize = size;
  }

  /** The height of the capitals of a style's font: the font's own, asked
   *  once per face, its ascent where it states none, or seven tenths of an
   *  em. */
  private _capOf(style: FaceSource): number {
    return this._rawCap(style) * this._adjustFactor(style);
  }

  private _rawCap(style: FaceSource): number {
    this._faceRead = true;
    const key = faceKey(style);
    let cap = this._capHeights.get(key);
    if (cap === undefined) {
      cap = this._xHeightOf?.(faceOf(style), 'cap') ?? NaN;
      if (!(cap > 0)) cap = style.fontSize * 0.7;
      this._capHeights.set(key, cap);
    }
    return cap;
  }

  /** A `ch` for an element: the advance of its "0" along its inline axis
   *  (CSS Values 4, 6.1.1), which in a vertical line set upright is the
   *  em a glyph stands in there (`uprightItems`), and otherwise the
   *  font's "0" across. */
  private _chIn(
    style: Pick<ComputedStyle, 'writingMode' | 'textOrientation'>,
    face: FaceSource,
  ): number {
    if (
      (style.writingMode === 'vertical-rl' ||
        style.writingMode === 'vertical-lr') &&
      style.textOrientation === 'upright'
    ) {
      return this._rawDown(face, '0') * this._adjustFactor(face);
    }
    return this._chOf(face);
  }

  /** An `ic` for an element: the advance of its "水" along its inline
   *  axis (CSS Values 4, 6.1.1), which in a vertical line is an em, since
   *  an ideograph is set upright there an em tall, and otherwise the
   *  font's "水" across. */
  private _icIn(
    style: Pick<ComputedStyle, 'writingMode'>,
    face: FaceSource,
  ): number {
    if (
      style.writingMode === 'vertical-rl' ||
      style.writingMode === 'vertical-lr'
    ) {
      return this._rawDown(face, '\u6c34') * this._adjustFactor(face);
    }
    return this._rawIc(face) * this._adjustFactor(face);
  }

  /** How far down a vertical line a character set upright advances in a
   *  style's font: its glyph's vertical advance, which the face's `vmtx`
   *  says and an upright cell is laid out as long as (`uprightItems`), or
   *  an em where the face says none (CSS Values 4, 6.1.1). */
  private _rawDown(face: FaceSource, text: string): number {
    this._faceRead = true;
    const key = `${faceKey(face)}|${text}`;
    let down = this._downAdvances.get(key);
    if (down === undefined) {
      down = this._zeroWidthOf?.(faceOf(face), text, true) ?? NaN;
      if (!(down > 0)) down = face.fontSize;
      this._downAdvances.set(key, down);
    }
    return down;
  }

  /** The advance of a style's font's "水" at its `font-size`. */
  private _rawIc(face: FaceSource): number {
    this._faceRead = true;
    const key = faceKey(face);
    let ic = this._waterWidths.get(key);
    if (ic === undefined) {
      ic = this._zeroWidthOf?.(faceOf(face), '\u6c34') ?? NaN;
      if (!(ic >= 0)) ic = face.fontSize;
      this._waterWidths.set(key, ic);
    }
    return ic;
  }

  /** The advance of a style's font's "0": the font's own, asked once per
   *  face, or half an em. */
  private _chOf(style: FaceSource): number {
    return this._rawCh(style) * this._adjustFactor(style);
  }

  private _rawCh(style: FaceSource): number {
    this._faceRead = true;
    const key = faceKey(style);
    let ch = this._zeroWidths.get(key);
    if (ch === undefined) {
      ch = this._zeroWidthOf?.(faceOf(style)) ?? NaN;
      if (!(ch >= 0)) ch = style.fontSize * 0.5;
      this._zeroWidths.set(key, ch);
    }
    return ch;
  }

  /** A style's computed line height as a length, for `lh`: `normal` as
   *  its font's own, asked once per face, or 1.2em. */
  private _lineHeightOf(style: LineSource): number {
    const set = style.lineHeight;
    if (set !== 'normal') {
      return style.lineHeightIsLength ? set : set * style.fontSize;
    }
    this._faceRead = true;
    const key = faceKey(style);
    let line = this._normalLines.get(key);
    if (line === undefined) {
      line = this._normalLineOf?.(faceOf(style)) ?? NaN;
      if (!(line > 0)) line = style.fontSize * 1.2;
      this._normalLines.set(key, line);
    }
    // and that font is set at the size `font-size-adjust` says
    return line * this._adjustFactor(style);
  }

  /**
   * `styleFor`, from the rules and hints already gathered for `el`, and
   * what its animations make of it. Which animations an element has is the
   * cascade's answer, so an animated element is styled again with what they
   * come to among its declarations, at the animation origin: over the
   * author's normal ones and under their `!important` ones. Where its
   * animations run (`timeline`), that is the values they pass through now
   * (`_animatedDeclarations`); where none runs, the frame each that fills
   * forwards ends on (`restingFrames`).
   */
  private _computeStyle(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    candidates: Candidate[],
    /** Whether the style is the element's own, and not that of one of its
     *  pseudo-elements. */
    own = false,
    /** Which of the element's animations run: its own (''), a `::before`'s,
     *  an `::after`'s, a `::backdrop`'s or a `::marker`'s. Null for a style
     *  whose animations do not run, and are drawn at rest: a `::before`'s
     *  marker, a first letter's or line's, and an element's that
     *  `rootStyle` made up. */
    target: string | null = null,
  ): ComputedStyle {
    // which sides of the viewport it reads, noted on the style
    // (`viewportReaders`), and on any style being computed around it; and
    // what of the root's font, the same way (`rootReaders`)
    const outer = this._sidesRead;
    const outerRoot = this._rootBits;
    const outerFace = this._faceRead;
    this._sidesRead = 0;
    this._rootBits = 0;
    this._faceRead = false;
    const style = this._computeStyleOf(
      el,
      parentStyle,
      inFlexContainer,
      candidates,
      own,
      target,
    );
    this._settleAdjust(style);
    const sides = this._sidesRead;
    this._sidesRead = outer | sides;
    if (sides) {
      VIEWPORT_SIDES.set(style, (VIEWPORT_SIDES.get(style) ?? 0) | sides);
      if (!own) {
        this._pseudoSides.set(el, (this._pseudoSides.get(el) ?? 0) | sides);
      }
    }
    if (this._faceRead) FACE_READS.add(style);
    this._faceRead ||= outerFace;
    const rootBits = this._rootBits;
    this._rootBits = outerRoot | rootBits;
    if (rootBits) {
      ROOT_READS.set(style, (ROOT_READS.get(style) ?? 0) | rootBits);
      if (!own) {
        this._pseudoRoot.set(el, (this._pseudoRoot.get(el) ?? 0) | rootBits);
      }
    }
    // where the root's font moved in a build that keeps styles, every one
    // that reads it is computed again, wherever it is: its parent's can
    // come out as it was (`sharedStyleFor`)
    if (own && this._rootRead && this._kept && this._isRoot(el)) {
      const was = this._kept.styles.get(el)?.style;
      if (was && this.rootMetricsMoved(was, style)) this._rootMoved = true;
    }
    return style;
  }

  /**
   * An element's starting style (CSS Transitions 2, 3.1): its style with
   * the `@starting-style` rules that match it cascaded with the rest, in
   * their places, from its parent's style after the change, not the
   * parent's starting style. Null where none matches, where it is not
   * rendered, or where it comes to `display: none`: none of them starts a
   * transition.
   */
  private _startingStyle(
    el: Element,
    pseudo: string,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    candidates: Candidate[],
    own: boolean,
  ): ComputedStyle | null {
    if (this.unrendered) return null;
    const index =
      pseudo === '' ||
      pseudo === 'before' ||
      pseudo === 'after' ||
      pseudo === 'backdrop' ||
      pseudo === 'picker'
        ? this._starting[pseudo]
        : null;
    if (!index?.size) return null;
    const starting: Candidate[] = [];
    this._matchInto(index, el, starting);
    if (!starting.length) return null;
    const all = [...candidates, ...starting].sort(byCascade);
    const style = this._cascadeStyle(
      el,
      parentStyle,
      inFlexContainer,
      all,
      own,
    );
    return style.display === 'none' ? null : style;
  }

  /**
   * Whether the UA sheet places a dialog as a modal one
   * (`:-rx-modal-placed`): while it is modal, and as it leaves the top
   * layer as one, while the transition of its `overlay` the style it was
   * drawn in runs holds it there — said once, as it closes, from that style
   * (`leavingModal`), and let go of as its style comes to an `overlay` of
   * `none`. A dialog nothing holds is placed as what it is from its close:
   * Chrome reads `position: absolute` straight after one.
   */
  private _modalPlaced(el: Element): boolean {
    if (isModal(el)) return true;
    const state = leavingModal(el);
    if (state !== null) return state === true;
    const drawn = this.previous?.(el, '') ?? null;
    const held =
      !!drawn &&
      drawn !== UNRENDERED &&
      drawn.overlay === 'auto' &&
      transitionsHold(drawn.transitions, 'overlay');
    holdModalPlacement(el, held);
    return held;
  }

  /** Whether an element is the root a `rem` and an `rlh` are of. */
  private _isRoot(el: Element): boolean {
    return el === this._documentElement || isRootElement(el);
  }

  private _computeStyleOf(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    candidates: Candidate[],
    own: boolean,
    target: string | null,
  ): ComputedStyle {
    let style = this._cascadeStyle(
      el,
      parentStyle,
      inFlexContainer,
      candidates,
      own,
    );
    // where the names are looked for: in the tree whose rule named them
    const tree = ANIMATION_TREES.get(style.animations) ?? null;
    // and the one the frames are found in, which may be one around it
    let framesTree: ShadowRoot | null = null;
    const keyframesOf = (name: string) => {
      const found = this.keyframes(name, tree);
      if (found && tree) {
        framesTree = tree;
        while (
          framesTree &&
          this._keyframesIn(this._rootInfo(framesTree).rules, name) !== found
        ) {
          framesTree = shadowRootAround(framesTree.host);
        }
      }
      return found;
    };
    // how many of the layers are the rules' animations, under a page's own
    let cssLayers = Infinity;
    const timeline = target === null ? null : this.timeline;
    // the fields its animations set now, which no transition starts on
    let animated: ReadonlySet<string> | null = null;
    // what they come to, a list of declarations each, at the animation
    // origin; and what they make of the element as `will-change` would
    let layers: Declaration[][] | null = null;
    let willChange = 0;
    // and the frames of SVG's properties among them (`SvgStep`)
    const svgSteps: SvgStep[] = [];
    if (
      style.animations === NO_ANIMATIONS ||
      !this._anyKeyframes ||
      // one not displayed runs none (CSS Animations 1, 3), but what shows
      // it itself
      (timeline &&
        style.display === 'none' &&
        !animatesDisplay(style.animations, keyframesOf))
    ) {
      if (timeline && !timeline.empty) timeline.drop(el, target!);
    } else if (timeline) {
      const samples = timeline.sample(
        el,
        target!,
        style.animations,
        keyframesOf,
        style.animationTimeline,
        style.animationRangeStart,
        style.animationRangeEnd,
        compositionsOf(style),
      );
      animated = fieldsAnimatedBy(samples, style);
      if (samples) {
        layers = this._animatedDeclarations(
          el,
          parentStyle,
          inFlexContainer,
          candidates,
          own,
          style,
          samples,
          svgSteps,
          framesTree,
        );
        // its next frame is when what they draw next changes
        timeline.pace(el, target!, timeline.now + this._unchangedFor);
      }
      // what its animations set acts as named in `will-change`, in a delay
      // as much as under way (Web Animations 1, 5.6): a style made here is
      // the element's alone (`_alone`)
      willChange |= timeline.willChange(el, target!);
    } else {
      layers = restingFrames(style.animations, keyframesOf);
      // and at rest, each that fills forwards is in effect
      willChange |= restingWillChange(style.animations, keyframesOf);
    }
    // And the animations the page's scripts made for it, over its CSS
    // animations, as they composite (Web Animations 1, 5.4.2): a frame they
    // leave a property out of at either end is the element's value under
    // the CSS ones. On the timeline's clock, which asks for their frames as
    // it does a CSS animation's, or at rest.
    const scripted =
      target === null ? null : (this.scripts?.of(el, target) ?? null);
    if (scripted) {
      // a frame is the page's to write
      this._reverts = true;
      const sampling = sampleScripts(scripted, timeline ? timeline.now : null);
      let unchanged = Infinity;
      if (sampling.samples) {
        const under = layers
          ? this._cascadeStyle(
              el,
              parentStyle,
              inFlexContainer,
              withAnimations(candidates, layers, framesTree),
              own,
            )
          : style;
        const declarations = this._animatedDeclarations(
          el,
          parentStyle,
          inFlexContainer,
          candidates,
          own,
          under,
          sampling.samples,
          target === 'marker' ? null : svgSteps,
        );
        unchanged = this._unchangedFor;
        cssLayers = layers?.length ?? 0;
        layers = layers ? [...layers, ...declarations] : declarations;
        const fields = fieldsAnimatedBy(sampling.samples, under)!;
        animated = animated ? new Set([...animated, ...fields]) : fields;
      }
      timeline?.noteScripts(el, target!, sampling, timeline.now + unchanged);
      willChange |= sampling.willChange;
    } else if (timeline?.hasScripts(el, target!)) {
      // a script's last animation of it is over
      timeline.noteScripts(el, target!, null);
    }
    // and of a marker's frames, or a first line's or letter's, what applies
    // to it
    const takes = target ? TARGET_TAKES[target] : undefined;
    if (layers && takes) {
      layers = layers.map((l) => l.filter((d) => takes(d.prop)));
    }
    if (layers) {
      style = this._cascadeStyle(
        el,
        parentStyle,
        inFlexContainer,
        withAnimations(candidates, layers, framesTree, cssLayers),
        own,
      );
    }
    style.willChange |= willChange;
    // and what its transitions make of it, from the style the document has
    // for it now (CSS Transitions 1, 3): none for one not displayed, and
    // none on what its animations set, now or in the style before
    if (timeline) {
      const pseudo = target!;
      // — but for `display` itself, where `allow-discrete` runs it, which
      // holds the element as it was until the run is over (CSS Transitions
      // 2, 3.1)
      // — and none for a pseudo-element of an element not displayed
      if (
        (style.display === 'none' && !transitionsDisplay(style.transitions)) ||
        (!own && parentStyle.display === 'none') ||
        // and none for a `::before` or an `::after` that generates no box:
        // what it ran on is no longer rendered (CSS Transitions 2, 3.1)
        ((pseudo === 'before' || pseudo === 'after') &&
          (style.content === 'normal' || style.content === 'none'))
      ) {
        timeline.dropTransitions(el, pseudo);
      } else {
        const settled = style;
        // under a parent in transition, the after-change style is the one
        // from the parent's after-change style, and its starting style too
        const settledParent = settledOf(parentStyle);
        const target = settledParent
          ? this._cascadeStyle(
              el,
              settledParent,
              inFlexContainer,
              candidates,
              own,
            )
          : style;
        style = timeline.transition(
          el,
          pseudo,
          style,
          () => {
            const was = this.previous?.(el, pseudo) ?? null;
            // one not rendered before has none, and its starting style
            // stands for it (CSS Transitions 2, 3.1)
            if (was !== UNRENDERED && was?.display !== 'none') return was;
            const starting = this._startingStyle(
              el,
              pseudo,
              settledParent ?? parentStyle,
              inFlexContainer,
              candidates,
              own,
            );
            // a legend is laid out as a block whatever its `display`, which
            // reads as it was written: two of one block are no change
            if (starting && own && tagOf(el) === 'legend') {
              const from = copyStyle(starting);
              const to = copyStyle(settled);
              blockify(from, true);
              blockify(to, true);
              if (from.display === to.display) {
                starting.display = settled.display;
                starting.displayAsWritten = settled.displayAsWritten;
              }
            }
            return starting;
          },
          animated,
          target,
          this._registration,
          (base, samples) =>
            this._animatedDeclarations(
              el,
              parentStyle,
              inFlexContainer,
              candidates,
              own,
              base,
              samples,
            ),
        );
        // a custom property in transition is read by what its style reads
        // it with a `var()` (CSS Properties and Values 1, 2.6): the style
        // is computed again with it at the animation origin, under the
        // animations' own, and what else is in transition laid over it. So
        // is a font size in transition, which every `em`, `ex` and `lh` of
        // the element's measures (CSS Transitions 1, 3: the transition
        // origin is a cascade origin), and a `rem` of the root's
        const custom = transitionedCustom(style);
        const sized =
          style !== settled &&
          style.fontSize !== settled.fontSize &&
          !animated?.has('fontSize');
        // and a line height in transition, which every `lh` of the
        // element's measures
        const lined =
          style !== settled &&
          (style.lineHeight !== settled.lineHeight ||
            style.lineHeightIsLength !== settled.lineHeightIsLength) &&
          !animated?.has('lineHeight');
        // and what an effect a page gave one draws, over what the rest run
        const pages = timeline.transitSamples(el, pseudo);
        const paged = fieldsAnimatedBy(pages, style);
        if (custom || sized || lined || pages) {
          const transitioned = style;
          const declarations: Declaration[] = [];
          for (const [prop, { value, tainted }] of custom ?? []) {
            declarations.push({
              prop,
              // one at no value, as a discrete transition from one comes
              // to, is the guaranteed-invalid value `initial` gives an
              // unregistered one (CSS Variables 1, 2.2), where a null
              // value read as a keyword threw out of the cascade
              value: value ?? 'initial',
              important: false,
              custom: true,
              ...(tainted ? { tainted: true as const } : null),
            });
          }
          if (sized) {
            declarations.push({
              prop: 'font-size',
              value: '',
              important: false,
              computed: { fontSize: transitioned.fontSize },
            });
          }
          if (lined) {
            declarations.push({
              prop: 'line-height',
              value: '',
              important: false,
              computed: {
                lineHeight: transitioned.lineHeight,
                lineHeightIsLength: transitioned.lineHeightIsLength,
              },
            });
          }
          style = this._cascadeStyle(
            el,
            parentStyle,
            inFlexContainer,
            withAnimations(candidates, [
              declarations,
              ...(pages
                ? this._animatedDeclarations(
                    el,
                    parentStyle,
                    inFlexContainer,
                    candidates,
                    own,
                    transitioned,
                    pages,
                    svgSteps,
                  )
                : []),
              ...(layers ?? []),
            ]),
            own,
          );
          const record = style as unknown as Record<string, unknown>;
          const was = transitioned as unknown as Record<string, unknown>;
          for (const field of timeline.transitsOf(el, pseudo)?.keys() ?? []) {
            if (!field.startsWith('--') && !paged?.has(field)) {
              record[field] = was[field];
            }
          }
          style.willChange |= transitioned.willChange;
          for (const { rule } of pages ?? []) {
            style.willChange |= animatedWillChange(rule);
          }
          transferTransitioned(transitioned, style);
        }
        if (settledParent && !settledOf(style)) noteSettled(style, target);
        if (animated || paged) {
          noteAnimated(style, new Set([...(animated ?? []), ...(paged ?? [])]));
        }
        // a `content-visibility` a transition runs brings its own
        // containment, which the cascade settled for the value after
        if (style.contentVisibility !== settled.contentVisibility) {
          settleContentVisibility(
            style,
            !pseudo &&
              style.contentVisibility === 'auto' &&
              !!this.autoSkipped?.(el),
          );
        }
        // and the transition origin is over the position fallback origin
        // too: what a transition sets now, each position option has
        if (style !== settled && style.positionTryStyles) {
          style.positionTryStyles = transitionedOptions(
            style.positionTryStyles,
            settled,
            style,
          );
        }
      }
    }
    // an element that left the top layer and whose style no longer holds it
    // there: a dialog that left it as a modal one is placed as what it is
    // now (`_modalPlaced`), and it has no `::backdrop`, which nothing styles
    // again, so the backdrop's transitions and animations are over (CSS
    // Position 4, 4.1) — kept, one run out asked for a frame at every turn
    // for as long as the document stood. Of a style the document draws,
    // whose transitions hold its `overlay`, and of no read's.
    if (
      own &&
      target !== null &&
      style.overlay !== 'auto' &&
      leftTopLayer(el)
    ) {
      letGoOfModalPlacement(el);
      if (timeline) {
        if (!timeline.empty) timeline.drop(el, 'backdrop');
        timeline.dropTransitions(el, 'backdrop');
      }
    }
    // one that is no list item has no `::marker`, and what its marker ran is
    // over (CSS Animations 1, 3; CSS Transitions 1, 3)
    if (own && target !== null && timeline && style.display !== 'list-item') {
      if (!timeline.empty) timeline.drop(el, 'marker');
      timeline.dropTransitions(el, 'marker');
    }
    // which faces of the document's own families this family, weight and
    // slant ask for — known only now, with all three computed
    this._families?.note(style);
    // and which list its text is set in while they come
    if (this._families?.mapFor) {
      style.fontFamily = this._families.mapFor(style);
    }
    if (svgSteps.length && target !== 'marker') noteSvgSteps(style, svgSteps);
    return style;
  }

  /**
   * A registered custom property's value at a sample's progress: each end
   * the frame's value or what is under it, added onto or accumulated where
   * the frame says, mixed, and each iteration past the first adding the
   * last frame's value again. Null where an end is not of the syntax, which
   * then goes over half-way as an unregistered one does.
   */
  private _mixRegistered(
    prop: string,
    syntax: string,
    sample: Sample,
    span: ReturnType<typeof spanAt>,
    styleAt: (frame: Keyframe | null) => ComputedStyle,
    customUnder: ReadonlyMap<string, string>,
    lastFrame: Keyframe | null,
  ): string | null {
    const underValue =
      customUnder.get(prop) ?? styleAt(null).custom?.read(prop) ?? null;
    const end = (
      at: { frame: Keyframe | null } | null | undefined,
    ): string | null => {
      if (!at?.frame) return underValue;
      const own = styleAt(at.frame).custom?.read(prop) ?? null;
      const mode = at.frame.composite ?? sample.composite ?? 'replace';
      if (mode === 'replace' || own === null || underValue === null) {
        return own;
      }
      // a value that cannot be added onto what is under it replaces it, as
      // a frame of another type does (CSS Properties and Values 1, 5.1)
      return addRegistered(syntax, underValue, own) ?? own;
    };
    const a = end(span.from);
    const b = end(span.to);
    if (a === null || b === null) return null;
    let value = mixRegistered(syntax, a, b, span.q);
    const times = Math.min(sample.accumulateIterations ?? 0, 1000);
    if (value !== null && times > 0 && lastFrame) {
      const last = styleAt(lastFrame).custom?.read(prop);
      for (let i = 0; i < times && value !== null && last; i += 1) {
        value = addRegistered(syntax, value, last, true) ?? value;
      }
    }
    return value;
  }

  /**
   * What an element's animations come to at the timeline's time: for each
   * animation, a declaration of each property its frames set, holding the
   * computed value between the two frames around its progress (`spanAt`),
   * interpolated field by field (`interpolateField`) — or, for a property
   * whose values cannot be, the nearer one's (`discrete`). A frame's value
   * is computed as the frame's declarations would be at the animation
   * origin, so its `em`, its `var()` and its percentages are the element's;
   * a frame the animation makes of the element's own value is `base`.
   */
  private _animatedDeclarations(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    candidates: Candidate[],
    own: boolean,
    base: ComputedStyle,
    samples: readonly Sample[],
    /** Where the frames of SVG's properties are gathered, which no field
     *  of the style holds as `getComputedStyle` reads them (`SvgStep`). */
    svg: SvgStep[] | null = null,
    /** The tree their frames are in (`withAnimations`). */
    tree: ShadowRoot | null = null,
  ): Declaration[][] {
    // how long from now what they draw changes by nothing anyone sees
    // (`_unchangedFor`), and how far from where a transform turns or scales
    // what it moves can be: twice the box's sides where its style says
    // them, and twice the viewport's longer side where it does not
    let unchanged = Infinity;
    const w = base.width;
    const h = base.height;
    const reach =
      typeof w === 'number' && typeof h === 'number'
        ? 2 * (w + h)
        : 2 * Math.max(this.viewportWidth, this.viewportHeight, 2048);
    const styles = new Map<Keyframe, ComputedStyle>();
    const styleAt = (frame: Keyframe | null): ComputedStyle => {
      if (!frame) return base;
      let style = styles.get(frame);
      if (!style) {
        style = this._cascadeStyle(
          el,
          parentStyle,
          inFlexContainer,
          withAnimations(candidates, [frame.declarations], tree),
          own,
        );
        styles.set(frame, style);
      }
      return style;
    };
    const out: Declaration[][] = [];
    // what each field is under the sample being worked out: the element's
    // own, and then each sample's on top of it in their composite order,
    // which a frame that adds or accumulates is composited onto and an end
    // a track leaves out is (Web Animations 1, 5.4.4)
    const under = new Map<string, unknown>();
    const underOf = (key: string): unknown =>
      under.has(key)
        ? under.get(key)
        : (base as unknown as Record<string, unknown>)[key];
    // and each registered custom property's, as its text
    const customUnder = new Map<string, string>();
    // and whether each custom property's is attr()-tainted, which what is
    // made from it is all the way (CSS Values 5, 8.7.2)
    const taintUnder = new Map<string, boolean>();
    const taintedUnder = (prop: string): boolean =>
      taintUnder.get(prop) ?? !!base.custom?.tainted(prop);
    for (const sample of samples) {
      const { rule, progress, easing } = sample;
      const declarations: Declaration[] = [];
      const lastFrame = rule.frames[rule.frames.length - 1] ?? null;
      // what this one makes is under the next, and never under another
      // property of its own: the two sides of a `background-position` are
      // one field, which the second mixed again from what the first had
      const made = new Map<string, unknown>();
      for (const [prop, frames] of tracksFor(
        rule,
        base.direction === 'rtl',
        base.writingMode,
      )) {
        const span = spanAt(frames, progress, easing, sample.before);
        const { from, to, q } = span;
        if (svg && SVG_PROPERTIES[prop]) {
          svg.push({
            prop,
            from: from?.declaration.value ?? null,
            fromMode: from?.frame.composite ?? sample.composite ?? 'replace',
            to: to?.declaration.value ?? null,
            toMode: to?.frame.composite ?? sample.composite ?? 'replace',
            q,
          });
        }
        // a registered custom property of a type that interpolates runs
        // as that type (`registered-mix.ts`)
        const custom = prop.startsWith('--');
        const taintedAt = (at: typeof from): boolean => {
          if (!at?.frame) return taintedUnder(prop);
          const mode = at.frame.composite ?? sample.composite ?? 'replace';
          return (
            !!styleAt(at.frame).custom?.tainted(prop) ||
            (mode !== 'replace' && taintedUnder(prop))
          );
        };
        const marks: Pick<Declaration, 'tainted' | 'animated'> = {};
        if (custom) {
          marks.animated = true;
          const tainted = taintedAt(from) || taintedAt(to);
          if (tainted) marks.tainted = true;
          taintUnder.set(prop, tainted);
        }
        const syntax = custom ? this._registered?.get(prop)?.syntax : undefined;
        if (syntax && mixesRegistered(syntax)) {
          const mixed = this._mixRegistered(
            prop,
            syntax,
            sample,
            span,
            styleAt,
            customUnder,
            lastFrame,
          );
          if (mixed !== null) {
            declarations.push({
              prop,
              value: mixed,
              important: false,
              custom: true,
              ...marks,
            });
            customUnder.set(prop, mixed);
            unchanged = 0;
            continue;
          }
        }
        // as its declaration only where that is of the property alone: a
        // `font` in a frame would set every longhand it names again, over
        // the ones that have run already
        const alone = (f: typeof from): boolean =>
          !f?.declaration || f.declaration.prop === prop;
        const fields =
          READ_ALONE.has(prop) && alone(from) && alone(to)
            ? null
            : animatedFields(prop);
        if (!fields) {
          // a property whose values this cannot read goes over half-way,
          // as its declaration: the element's own, where that end is it
          const at = discrete(from, to, q);
          if (at) {
            declarations.push(
              custom ? { ...at.declaration, ...marks } : at.declaration,
            );
          }
          unchanged = 0;
          continue;
        }
        let a = styleAt(from?.frame ?? null) as unknown as Record<
          string,
          unknown
        >;
        let b = styleAt(to?.frame ?? null) as unknown as Record<
          string,
          unknown
        >;
        const sizes =
          /^(?:min-|max-)?(?:width|height|inline-size|block-size)$/.test(prop);
        const keywords = base.interpolateSize === 'allow-keywords';
        const computed: Record<string, unknown> = {};
        let flips = false;
        // an inset or a size with an `anchor()` or an `anchor-size()` at
        // either end runs between where each end puts the box, which
        // layout knows (`mixAnchored`); one with neither leaves no anchor
        // where the element's own declarations had one
        const anchored = anchorPatch(
          fields,
          a as unknown as ComputedStyle,
          b as unknown as ComputedStyle,
          q,
          this._anchorUnits(base),
        );
        // a frame that adds or accumulates, and an end left out, where a
        // sample has anything under it to composite onto
        const compositeOf = (frame: Keyframe | null | undefined) =>
          frame?.composite ?? sample.composite ?? 'replace';
        const fromMode = from?.frame ? compositeOf(from.frame) : 'replace';
        const toMode = to?.frame ? compositeOf(to.frame) : 'replace';
        const layered =
          under.size > 0 ||
          fromMode !== 'replace' ||
          toMode !== 'replace' ||
          !!sample.accumulateIterations;
        if (layered) {
          const ends = (
            record: Record<string, unknown>,
            frame: Keyframe | null | undefined,
            mode: string,
          ): Record<string, unknown> => {
            const outRecord: Record<string, unknown> = { ...record };
            const adds =
              mode !== 'replace' && addsOnto(fields, underOf, record);
            // a size with a keyword or a `calc-size()` in it adds whole
            if (adds && frame && sizes) {
              const beneath: Record<string, unknown> = {};
              for (const key of fields) beneath[key] = underOf(key);
              const added = addedSize(
                fields[0],
                beneath as unknown as ComputedStyle,
                record as unknown as ComputedStyle,
                keywords,
              );
              if (added !== undefined) return Object.assign(outRecord, added);
            }
            for (const key of fields) {
              if (!frame) outRecord[key] = underOf(key);
              else if (adds) {
                const added = addField(
                  key,
                  underOf(key),
                  record[key],
                  mode === 'accumulate',
                  prop,
                );
                if (added !== undefined) outRecord[key] = added;
              }
            }
            return outRecord;
          };
          a = ends(a, from?.frame, fromMode);
          b = ends(b, to?.frame, toMode);
        }
        // a size between a length and a keyword, as a `calc-size()` of the
        // keyword, where `interpolate-size` lets it run, or one of them is a
        // `calc-size()` (`keywordSizes`)
        if (sizes) {
          const pair = keywordSizes(
            a as unknown as ComputedStyle,
            b as unknown as ComputedStyle,
            keywords,
          );
          if (pair) {
            a = { ...a, ...pair.was };
            b = { ...b, ...pair.now };
          }
        }
        for (const key of fields) {
          if (anchored?.mixed.has(key)) {
            computed[key] = q < 0.5 ? a[key] : b[key];
            continue;
          }
          let value = interpolateField(
            key,
            colorEnd(a, key),
            colorEnd(b, key),
            q,
          );
          if (value === undefined) {
            flips = true;
            break;
          }
          // each iteration past the first adds the last frame's value again
          // (4.4.9, `iterationComposite: 'accumulate'`)
          const times = Math.min(sample.accumulateIterations ?? 0, 1000);
          if (times > 0 && lastFrame) {
            const last = (
              styleAt(lastFrame) as unknown as Record<string, unknown>
            )[key];
            for (let i = 0; i < times; i += 1) {
              const added = addField(key, value, last, true, prop);
              if (added === undefined) break;
              value = added;
            }
          }
          // a colour with its source beside it, the `oklab()` a mix with
          // no legacy colour at either end comes to (`colorFieldsOf`)
          // — and a sum past the gamut clipped, as a computed value is,
          // and not mapped as what is drawn is (`settleSums`): the field is
          // read here, before the record is settled
          const colour = colorFieldsOf(key, settleSums(value));
          if (colour) Object.assign(computed, colour);
          else computed[key] = value;
        }
        if (!flips && anchored) Object.assign(computed, anchored.patch);
        if (flips) {
          const at = visibilityLike(fields[0], a, b, q) ?? discrete(a, b, q);
          for (const key of fields) computed[key] = at[key];
          const end = (at === a ? a : b) as unknown as ComputedStyle;
          Object.assign(computed, anchorsOf(fields, end));
          unchanged = 0;
        } else if (anchored?.mixed.size) {
          // where it is next is layout's to say, a frame from now
          unchanged = 0;
        } else if (unchanged > 0 && sample.left > 0) {
          let most = 0;
          for (const key of fields) {
            most = Math.max(most, visibleSpan(key, a[key], b[key], reach));
          }
          unchanged = Math.min(unchanged, unchangedFor(sample, span, most));
        }
        // the next animation up composites onto the sum as it is, and the
        // style takes it clipped
        const settled = layered ? settleRecord(computed) : computed;
        declarations.push({
          prop,
          value: '',
          important: false,
          computed: settled,
        });
        for (const key of fields) made.set(key, computed[key]);
      }
      for (const [key, value] of made) under.set(key, value);
      if (declarations.length) out.push(declarations);
    }
    this._unchangedFor = unchanged;
    return out;
  }

  /** What a mix of anchored values (`mixAnchored`) reads the lengths beside
   *  its calls with: the element's units, at its zoom. */
  private _anchorUnits(style: ComputedStyle): UnitContext {
    const zoom = style.effectiveZoom;
    return {
      em: style.fontSize,
      rem: style.fontSize,
      vw: this.unitWidth * zoom,
      vh: this.unitHeight * zoom,
      scale: this.scale * zoom,
      zoom,
    };
  }

  /** What a typed linked parameter (`link-params.ts`) is computed against:
   *  the units of the element that shows the image, and its colours. */
  linkUnits(style: ComputedStyle): RegisteredContext {
    return {
      ...this._anchorUnits(style),
      colorScheme: style.colorScheme,
      systemColors: this._colorsFor(style),
    };
  }

  /** How long from now the animations `_animatedDeclarations` last worked
   *  out change nothing anyone sees. */
  private _unchangedFor = 0;

  /** The style the candidates come to, in their order. */
  private _cascadeStyle(
    el: Element,
    parentStyle: ComputedStyle,
    inFlexContainer: boolean,
    candidates: Candidate[],
    own: boolean,
    /** What is being rolled back, where `candidates` are the ones a
     *  `revert` or a `revert-layer` leaves. */
    rolling?: Rolling,
  ): ComputedStyle {
    // whose attributes an `attr()` in any declaration reads, and for a
    // `::part()` rule's, the host's
    this._styling = el;
    let hosts: Map<Declaration, Element> | null = null;
    let trees: Map<Declaration, ShadowRoot> | null = null;
    for (const c of candidates) {
      if (!c.host && !(this._callsElement && c.tree)) continue;
      for (const d of c.declarations) {
        if (!d.vars) continue;
        if (c.host) (hosts ??= new Map()).set(d, c.host);
        if (c.tree) (trees ??= new Map()).set(d, c.tree);
      }
    }
    this._partHosts = hosts;
    this._callTrees = trees;
    this._stylingPseudo = !own;
    // a script can read what a canvas's content is drawn in: none of it
    // is the palette's
    if (own && this.canvasContent && !parentStyle.webColors) {
      const canvas = drawableCanvasOf(el);
      if (canvas) parentStyle = this._webParent(canvas, parentStyle);
      this._styling = el;
    }
    const initials = parentStyle.webColors ? this._web.initial : this.initial;
    let style = inherit(parentStyle, initials);
    // custom properties first, in cascade order, so every `var()` in the
    // declarations below finds the one that wins
    if (rolling) style.custom = rolling.custom;
    else if (this._vars) {
      style.custom = this._customFor(parentStyle, candidates);
    }
    // then the element's own `zoom` (CSS Viewport 1, 5), which every length
    // after it is scaled by: the parent is seen at the element's zoom
    // (`zoomedBy`), so what it inherits, an `inherit` and an `em` in its
    // `font-size` are the parent's lengths zoomed, and the units below
    // resolve at the display scale times the zooms from the root down
    const unzoomed = parentStyle;
    if (this._zoom) {
      const own =
        rolling?.zoom ?? this._ownZoom(style, parentStyle, candidates);
      if (own !== 1) {
        const custom = style.custom;
        parentStyle = zoomedBy(parentStyle, own);
        style = inherit(parentStyle, initials);
        style.custom = custom;
        style.zoom = own;
      }
    }
    const zoom = style.effectiveZoom;
    // the initial values that are lengths are at the element's zoom too: a
    // border it leaves at `medium` is 3px at its zoom (CSS Viewport 1, 5),
    // and so is one an `initial` names
    const initial = zoom === 1 ? initials : initialAtZoom(initials, zoom);
    if (initial !== initials) takeZoomedInitials(style, initial);

    // The unit context has to be built twice: once with the parent's font
    // size, so a `font-size: 1.2em` in the cascade resolves against the
    // right em, and again after the font size is settled so every *other*
    // em-relative length in the same rule resolves against this element's.
    const root = this._isRoot(el);
    const rootStyle = root ? this.initial : (this._root ?? this.initial);
    // whose declaration is being applied: the UA sheet's families are the
    // host's own faces, and its lists end where they end
    let authored = true;
    // the root's lengths are at its own zoom, and a `rem` here is at this
    // element's
    const rootZoom = zoom / rootStyle.effectiveZoom;
    // what a `revert` and a `revert-layer` roll back
    const roll: Rollback | null = this._reverts
      ? {
          el,
          parentStyle: unzoomed,
          inFlexContainer,
          candidates,
          own,
          at: null,
          custom: style.custom,
          zoom: style.zoom,
          face: rolling?.face ?? null,
          line: rolling?.line ?? null,
          styles: rolling?.styles ?? null,
        }
      : null;
    // the writing mode the element comes to, where it is read ahead: a `vi`
    // or a `vb` is of the element's own (CSS Values 4, 6.1.2), and the
    // declarations are applied again in their places, so one in a rule
    // with `writing-mode: initial` ahead of the rule that makes the element
    // vertical read the width
    let writingAhead: string | null = null;
    const ctxParent: UnitContext = {
      em: parentStyle.fontSize,
      rem: rootStyle.fontSize * rootZoom,
      remRead: this._remRead,
      initial,
      rootElement: this._isRoot(el),
      uaSets: this._uaSets,
      reverted: roll ? () => this._reverted(roll) : undefined,
      revertedLayer: roll ? () => this._revertedLayer(roll) : undefined,
      revertedRule: roll ? () => this._revertedRule(roll) : undefined,
      fallbackFamily: () => (authored ? this.initial.fontFamily : null),
      codeFamily: () => (authored ? null : this._codeFamily),
      vw: this.unitWidth * zoom,
      vh: this.unitHeight * zoom,
      vertical: () => (writingAhead ?? style.writingMode) !== 'horizontal-tb',
      viewport: this._viewportRead,
      cq: (axis) => this._containerUnit(el, !own, axis),
      scale: this.scale * zoom,
      zoom,
      ex: () => this._exOf(parentStyle),
      cap: () => this._capOf(parentStyle),
      ch: () => this._chIn(parentStyle, parentStyle),
      ic: () => this._icIn(parentStyle, parentStyle),
      families: this._mapFamilies,
      // the parent's line at its own zoom, and that at the element's: a
      // `normal` line is whole pixels, 18 at 16px and 37 at 32, where
      // `2lh` of the first at `zoom: 2` is 72 and not 74
      lh: () => (this._lineHeightOf(unzoomed) * zoom) / unzoomed.effectiveZoom,
      rlh: () => {
        this._rlhRead();
        this._rootRead |= ROOT_FACE;
        this._rootBits |= ROOT_FACE;
        return this._lineHeightOf(rootStyle) * rootZoom;
      },
      // the root's face's own, as `rem` is its size: a length in one moves
      // with the root's font (`remRead`, which the parser tells), and with
      // a face of it that arrives (`ROOT_FACE`)
      rex: () => this._rootFace(this._exOf(rootStyle) * rootZoom),
      rcap: () => this._rootFace(this._capOf(rootStyle) * rootZoom),
      rch: () => this._rootFace(this._chIn(rootStyle, rootStyle) * rootZoom),
      ric: () => this._rootFace(this._icIn(rootStyle, rootStyle) * rootZoom),
      focusRing: this._lookFor(style).focusRing,
      paletteScheme: this.preferredScheme,
      pageScheme: this._pageScheme(),
      systemColors: this._colorsFor(style),
    };
    // The writing mode and the direction first, where a sheet declares a
    // writing mode: a logical property maps by the element's own
    // (CSS Writing Modes 4, 6.4), and is read before the declaration that
    // sets it wherever that comes later in cascade order — `margin-block:
    // 8px` in a rule ahead of the one that makes the element `vertical-rl`
    // was its top and bottom margins. Not applied again in their places
    // below: what wins is in force from here on. And where the
    // element has a `dir`: its direction is a presentational hint, after the
    // user agent's rules, and the user agent's margins and paddings are
    // logical (HTML 15.3.7), so a `<ul dir="rtl">` was indented on the left.
    const mapped =
      this._writing ||
      el.attribs.dir !== undefined ||
      (this._direction &&
        candidates.some((c) => declaresDirection(c.declarations)));
    if (mapped) {
      for (const c of candidates) {
        if (roll) roll.at = c;
        for (const d of pick(c)) {
          if (MAPPING_PROPS.has(d.prop)) {
            this._apply(style, parentStyle, d, ctxParent);
          } else if (d.prop === 'all') {
            // which sets the writing mode as well, in its place, and not
            // the direction (CSS Cascade 4, 3.2)
            this._apply(
              style,
              parentStyle,
              { ...d, prop: 'writing-mode' },
              ctxParent,
            );
          }
        }
      }
      writingAhead = style.writingMode;
    }
    // The family, the weight, the slant and the width go with the size:
    // together they pick the face an `ex`, a `ch` or an `lh` in any
    // declaration is measured in, however the declarations are ordered. A
    // `width: 10ex` in a sheet under an inline `font-weight: 900` was
    // measured in the family's regular face. The colour scheme goes ahead of
    // the rest for the same reason: every `light-dark()` among them is read
    // by it. An `all` sets each of them too, in its place among them: a
    // `button { all: unset }` is the parent's size, not the UA sheet's.
    // whether the `font-size` that wins is `math`, which a later
    // `inherit` or a length takes back
    let sizeIsMath = false;
    for (const c of candidates) {
      if (roll) roll.at = c;
      authored = !fromUserAgent(c.origin);
      for (const d of pick(c)) {
        if (d.prop === 'font-size') {
          sizeIsMath = d.value.trim().toLowerCase() === 'math';
        } else if (d.prop === 'font' || d.prop === 'all') sizeIsMath = false;
        if (
          d.prop === 'font-family' ||
          d.prop === 'font-weight' ||
          d.prop === 'font-style' ||
          d.prop === 'font-stretch' ||
          d.prop === 'color-scheme' ||
          d.prop === 'font-size' ||
          // and what it scales the text by, which an `ex` reads
          d.prop === 'font-size-adjust' ||
          d.prop === 'font' ||
          d.prop === 'all' ||
          // and how deep in a formula, which `font-size: math` scales by
          d.prop === 'math-depth' ||
          // and the orientation, which makes a `ch` in a vertical line set
          // upright an em (`_chIn`)
          (this._writing && TEXT_ORIENTATION_NAMES.has(d.prop))
        ) {
          this._apply(style, parentStyle, d, ctxParent);
        }
      }
    }
    // a formula's script, the parent's size scaled by how far its depth
    // went, once its depth is known (MathML Core, 4.5)
    style.fontSizeMath = sizeIsMath;
    if (sizeIsMath && style.mathDepth !== parentStyle.mathDepth) {
      // the parent's face's MATH table, which a web font that arrives later
      // changes: noted, so the style is computed again then (`readsFace`;
      // WPT's math-script-level-004)
      this._faceRead = true;
      style.fontSize =
        parentStyle.fontSize *
        mathFontScale(
          parentStyle.mathDepth,
          style.mathDepth,
          this.mathScales?.(faceOf(parentStyle)) ?? null,
        );
    }
    // The generic `monospace` alone is set smaller than any other family:
    // 13px where the rest are 16, the fixed-width default every browser
    // keeps beside its standard one, and why a `<pre>` is 13px. A size
    // that is a keyword is read from that family's row of the table, and
    // one relative to a keyword's — an `em` or a percentage of one, all
    // the way up to the root's `medium` — is scaled by 13/16 where the
    // family becomes the generic and back where it stops being it, set on
    // the element or not; a length of its own, or a size under one, is
    // what it says in any family. Blink's CheckForGenericFamilyChange,
    // which WebKit shares; Gecko scales only a size that comes of a
    // keyword, and reads an `em` of one from the keyword's row as well.
    const basis = style.fontSizeBasis;
    const mono = style.genericMonospace;
    if (basis !== 'absolute' && (mono || parentStyle.genericMonospace)) {
      if (basis !== 'relative') {
        style.fontSize = keywordFontSize(
          basis,
          parentStyle.fontSize,
          this.initial.fontSize * zoom,
          mono,
        )!;
      } else if (mono !== parentStyle.genericMonospace) {
        style.fontSize *= mono ? FIXED_SIZE : 1 / FIXED_SIZE;
      }
    }
    // The face as the first pass settled it. The second applies every
    // declaration again in cascade order, the font's among them, so the
    // style passes through the fonts of every rule on the way: read from
    // it, the `10ex` in `div { font-family: foo; width: 10ex }` was `foo`'s
    // under an inline `font-family: Ahem` that came after it.
    if (this._families?.mapFor) {
      style.fontFamily = this._families.mapFor(style);
    }
    const face: FaceSource = rolling?.face ?? {
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle,
      fontStretch: style.fontStretch,
      fontSizeAdjust: style.fontSizeAdjust,
    };
    const settled = style.fontSize;
    let line: LineSource | null = rolling?.line ?? null;
    if (roll) roll.face = face;
    // the root's other declarations measure a `rem` from its own size
    if (root) this._root = style;
    const ctx: UnitContext = {
      ...ctxParent,
      em: face.fontSize,
      rem: root ? face.fontSize : ctxParent.rem,
      ex: () => this._exOf(face),
      cap: () => this._capOf(face),
      ch: () => this._chIn(style, face),
      ic: () => this._icIn(style, face),
      lh: () => this._lineHeightOf(line ?? style),
      // and an `rlh` from its own line
      ...(root && { rlh: () => this._lineHeightOf(line ?? style) }),
    };
    // an `lh` in `line-height` is the parent's line height, as an `em` in
    // `font-size` is its size (CSS Values 4, 6.1.1): read as the element's,
    // `line-height: 2lh` doubled itself in each pass that set it
    const ctxLine: UnitContext = {
      ...ctx,
      lh: ctxParent.lh,
      rlh: ctxParent.rlh,
    };
    // and a font-relative length in what picks the face, a weight, a slant,
    // a width, an adjustment or a feature's value, is the parent's, or its
    // face would be measured in itself (CSS Properties and Values 1, 6.1,
    // w3c/csswg-drafts#8169)
    const ctxFont: UnitContext = {
      ...ctx,
      em: ctxParent.em,
      ex: ctxParent.ex,
      cap: ctxParent.cap,
      ch: ctxParent.ch,
      ic: ctxParent.ic,
      rlh: ctxParent.rlh,
    };
    // the line height, which an `lh` in any other declaration reads, ahead
    // of them — a `font` sets one too — and read as it is then, for the
    // same reason as the face: set again with the rest, in its place among
    // them. A `font` sets the size as well, which the first pass settled.
    if (this._lh) {
      for (const c of candidates) {
        if (roll) roll.at = c;
        authored = !fromUserAgent(c.origin);
        for (const d of pick(c)) {
          if (
            d.prop === 'line-height' ||
            d.prop === 'font' ||
            d.prop === 'all'
          ) {
            this._apply(
              style,
              parentStyle,
              d,
              d.prop === 'line-height' ? ctxLine : ctx,
            );
          }
        }
      }
      style.fontSize = settled;
      line ??= {
        ...face,
        lineHeight: style.lineHeight,
        lineHeightIsLength: style.lineHeightIsLength,
      };
      if (roll) roll.line = line;
    }
    // the accent colour ahead of the rest, whose `AccentColor` is the
    // element's own. In `accent-color` itself it is the parent's, in the
    // parent's colour, as an `em` in `font-size` is the parent's size
    let ctxAccent = ctx;
    if (this._accents) {
      const above = parentStyle.passiveInherited['accent-color'] ?? 'auto';
      ctxAccent = {
        ...ctx,
        systemColors:
          above === 'auto'
            ? ctx.systemColors
            : this._accented(
                style.webColors ? this._web.systemColors : this.systemColors,
                /^currentcolor$/i.test(above)
                  ? parentStyle.color
                  : inkColor(above, parentStyle.color),
              ),
      };
      for (const c of candidates) {
        if (roll) roll.at = c;
        authored = !fromUserAgent(c.origin);
        for (const d of pick(c)) {
          if (d.prop !== 'accent-color' && d.prop !== 'all') continue;
          const accent = { ...d, prop: 'accent-color' };
          this._apply(style, parentStyle, accent, ctxAccent);
        }
      }
      ctx.systemColors = this._colorsFor(style);
      ctxLine.systemColors = ctx.systemColors;
      ctxFont.systemColors = ctx.systemColors;
    }
    // the registered custom properties it sets, at their computed values
    // now that its units are known, and what an `if()`'s `style()` chose
    if (style.custom) {
      style.custom = this._computedCustom(style.custom, ctx, style);
    }
    // the tree whose rule named the animations, where it is a shadow tree
    let animationTree: ShadowRoot | null = null;
    const scoped = this._scoped;
    // the colour scheme the first pass settled, which every `light-dark()`
    // and system colour in the declarations is read by, wherever its own
    // declaration stands among them: applied again in its place, a `*`
    // rule's `color-scheme: initial` held a `color: CanvasText` before an
    // id's `color-scheme: dark` to the light scheme (WPT's color-scheme-
    // table-border-currentcolor-responsive)
    const schemeAhead = style.colorScheme;
    const schemeWords = style.colorSchemeKeywords;
    for (const c of candidates) {
      if (roll) roll.at = c;
      authored = !fromUserAgent(c.origin);
      for (const d of pick(c)) {
        if (d.prop === 'font-size' || d.custom) continue;
        if (d.prop === 'color-scheme') continue;
        // the one that wins is in force already, the writing mode as much
        // as the direction: applied again in its place, an author's
        // `writing-mode` held the element's logical properties to itself
        // until a later `!important` one, the user agent's on `<math>`
        // among them, took it back
        if (mapped && MAPPING_PROPS.has(d.prop)) continue;
        this._apply(
          style,
          parentStyle,
          d,
          d.prop === 'line-height'
            ? ctxLine
            : FONT_PARENT_UNITS.has(d.prop)
              ? ctxFont
              : d.prop === 'accent-color'
                ? ctxAccent
                : ctx,
        );
        if (mapped && d.prop === 'all') {
          style.writingMode = writingAhead as typeof style.writingMode;
        }
        if (d.prop === 'all') {
          style.colorScheme = schemeAhead;
          style.colorSchemeKeywords = schemeWords;
        }
        if (scoped && ANIMATION_NAMES.has(d.prop)) animationTree = c.tree;
        if (scoped && TREE_SCOPED.has(d.prop)) noteTree(style, d, c.tree);
      }
    }
    // kept beside the lists, which are shared by what they were read from
    if (animationTree && style.animations !== NO_ANIMATIONS) {
      const named = { ...style.animations };
      ANIMATION_TREES.set(named, animationTree);
      style.animations = named;
    }
    // A `font` is applied again, to keep its other longhands in cascade
    // order, and it sets the size it names as well: the size is the first
    // pass's, which the declarations that outrank the `font` had their say
    // in, and the scale after them. `span { font: 15px/1 Ahem }` under
    // `.b > span { font-size: 3.75em }` was 15px, its `em`s 3.75 of its
    // parent's.
    style.fontSize = settled;
    style.fontSizeBasis = basis;
    settleSpacing(style);
    if (style.fontVariantAlternates || style.fontAlternateFeatures) {
      settleAlternates(style, this.featureValues);
    }
    style.fontPalette = this.fontPaletteOf(style);

    // A table never keeps HTML's alignment, `-webkit-center` and its kin:
    // the `<td align="center">` every mail centres its body table in
    // centres the table, and the text in its cells stays at their start —
    // as Blink resets it ("tables never support the -webkit-* values for
    // text-align"). An author's own `text-align: center` is not HTML's, and
    // is inherited into the table as it always was.
    if (style.alignBlocks !== null && tagOf(el) === 'table') {
      style.textAlign = 'start';
      style.alignBlocks = null;
    }
    settleClamp(style, parentStyle);
    settleAlign(style, parentStyle);
    if (stretches.any) settleStretch(style, parentStyle);
    // `auto` is the parent's used value where that is `none` or `all`
    // (CSS UI 4, 6.1), which is what the parent's style holds: so text in
    // a `user-select: none` toolbar is none however deep, and reads `auto`
    if (style.userSelect.startsWith('auto')) {
      const above = parentStyle.userSelect;
      style.userSelect =
        above === 'none' || above === 'auto none'
          ? 'auto none'
          : above === 'all' || above === 'auto all'
            ? 'auto all'
            : 'auto';
    }
    settleOverflow(style);
    settleOutline(style, this._lookFor(style), this.scale * zoom);
    settleContainer(style);
    settleContentVisibility(
      style,
      own && style.contentVisibility === 'auto' && !!this.autoSkipped?.(el),
    );
    settleDecorationInset(style, this.scale * zoom);
    // after the containment, which keeps a body's `overflow` its own
    if (own && (el.name.length === 4 || isXmlDocument(el.parent))) {
      propagateOverflow(el, style, parentStyle);
    }
    // An element in its document's top layer is drawn over all of it
    // (`overlay`), positioned against the initial containing block or the
    // viewport whatever is around it, and out of the flow whatever it was
    // given: `static`, `relative` and `sticky` are `absolute` (CSS Position
    // 4, 3.1), as Chrome computes them. A dialog `showModal()` opened is in
    // one here, and a popover shown.
    if (
      own &&
      ((el.name.length === 6 && isModal(el)) ||
        isPopoverOpen(el) ||
        // the root is all of the viewport as it is, and laid out as it was
        // (WPT's fullscreen-root-block-size): made absolute, it was as wide
        // as what it held
        (isFullscreen(el) && !this._isRoot(el)))
    ) {
      style.overlay = 'auto';
      if (style.position !== 'absolute' && style.position !== 'fixed') {
        style.position = 'absolute';
      }
      // and it has a box, which `contents` would leave it without (CSS
      // Position 4, 3.1)
      if (style.display === 'contents') style.display = 'block';
    }
    // and the root element's is block-level, whatever it says (CSS Display 3,
    // 2.7): an `<html>` has the user agent's sheet to say so, and in an XML
    // document it is as likely to be a name nothing says anything of. One
    // that says `contents` is a block too (2.5): it has a box, which the
    // canvas takes its background from
    if (own && root && style.display === 'contents') style.display = 'block';
    // and where it has no meaning it is `none` (Appendix B): what is
    // replaced, a form control and a break have no contents to hand on,
    // and an `<object>`'s or an `<audio>`'s fallback is no such thing; nor
    // has a MathML element, whose children its own layout places (MathML
    // Core, 2.1.1), as Blink, Gecko and WebKit compute it
    else if (
      own &&
      style.display === 'contents' &&
      ((el.name.length <= 8 && CONTENTS_IS_NONE.has(tagOf(el))) ||
        isMathMLElement(el))
    ) {
      style.display = 'none';
    }
    // `math` is an inner display of MathML elements alone (MathML Core,
    // 2.1.1): on any other element, and on a pseudo-element, it is `flow`
    if (style.math && !(own && isMathMLElement(el))) {
      style.display = style.display === 'block' ? 'block' : 'inline';
      style.math = false;
    }
    // a float in a formula, a token's text's as well, is none, and is not
    // made a block for being one (MathML Core, 2.2.2), as Blink adjusts it
    if (
      parentStyle.math &&
      style.float !== 'none' &&
      isMathMLElement(el.parent as Element)
    ) {
      style.float = 'none';
    }
    // what a drawable canvas holds is laid out in the canvas, each child of
    // it a block in its flow, and what a script may draw is a picture of its
    // own, so a group of its own
    let drawnAsBlock = false;
    if (own && this.canvasContent) {
      // one of no box of its own holds the canvas's children as well
      let around = flatParentOf(el);
      if (parentStyle.display === 'contents') {
        const canvas = drawableCanvasOf(el);
        while (
          around &&
          around !== canvas &&
          this.stylesOf?.(around)?.display === 'contents'
        ) {
          around = flatParentOf(around);
        }
      }
      if (around?.name === 'canvas' && isDrawableCanvas(around)) {
        style.position = 'static';
        style.float = 'none';
        drawnAsBlock = true;
        // nor does what decorates the canvas's line reach into it
        style.underline = null;
        style.lineThrough = null;
        style.overline = null;
      }
      if (
        (el.name === 'canvas' && isDrawableCanvas(el)) ||
        (el.attribs.drawable !== undefined && isDrawable(el))
      ) {
        style.isolation = 'isolate';
      }
    }
    blockify(style, inFlexContainer || (own && root) || drawnAsBlock);
    // a MathML element lays each of its children out as a box, so one that
    // would be inline — an `<annotation>` given `display: initial` — is a
    // block, where an inline box is on no line and drew nothing. But for a
    // token's, whose children are on its line.
    if (
      own &&
      style.display === 'inline' &&
      parentStyle.math &&
      isMathMLElement(el) &&
      holdsMathBoxes(mathRoleOfTag(tagOf(el.parent as Element)))
    ) {
      style.display = 'block';
    }
    // and what a ruby holds is inlinified (CSS Ruby 1, 2.1)
    if (!root && inlinifiesChildren(parentStyle)) inlinify(style);
    // no box of its own, so what it holds is the items of the box around it
    // (`holdsItems`), but in a `-webkit-box`, which blockifies nothing in a
    // browser and is a flex box here alone
    if (style.display === 'contents') {
      style.itemsThrough = holdsItems(parentStyle) && !parentStyle.webkitBox;
    }
    // a box in another writing mode than its parent's is no inline box: an
    // inline one is an inline-block, the root of a flow of its own (CSS
    // Writing Modes 4, 3.1)
    if (
      this._writing &&
      style.writingMode !== parentStyle.writingMode &&
      style.display === 'inline' &&
      !root
    ) {
      style.display = 'inline-block';
    }
    // the answer that took the palette's chrome from the control, if it
    // had any (`_candidates`), for what draws its box (`styledField`)
    if (
      own &&
      el.name.length >= 5 &&
      el.name.length <= 8 &&
      CONTROL_TAGS.has(tagOf(el)) &&
      stylesControl(el, candidates)
    ) {
      style.styledControl = true;
    }
    // A checkbox's or a radio button's native look takes no padding and no
    // border, whatever the page set: Blink and WebKit reset both
    // (`LayoutTheme::AdjustCheckboxStyle`), so it is as large as its size
    // says, and reads none of them. Firefox keeps the width and draws none.
    if (
      own &&
      el.name.length === 5 &&
      style.appearance !== 'none' &&
      style.appearanceText !== 'base' &&
      isCheckable(el)
    ) {
      noEdges(style);
    }
    if (own && el.name.length === 6 && isListBox(el)) {
      settleListBox(el, style, this._lineHeightOf(style), this.scale * zoom);
    }
    // a drop-down at its native look sets its caption on its font's own
    // line, whatever the page's `line-height`, which computes to `normal`,
    // as Blink's theme makes it (`LayoutTheme::AdjustMenuListStyle`)
    if (
      own &&
      el.name.length === 6 &&
      !style.styledControl &&
      style.appearance !== 'none' &&
      tagOf(el) === 'select' &&
      isDropDown(el) &&
      !isMultiple(el)
    ) {
      style.lineHeight = 'normal';
      style.lineHeightIsLength = false;
    }
    // a button is laid out as one, whatever `display` it was given, and
    // so is an input button
    if (
      own &&
      ((el.name.length === 6 && tagOf(el) === 'button') || isInputButton(el))
    ) {
      settleButton(style);
    }
    // and so is a fieldset, a block container whatever it says
    if (own && el.name.length === 8 && tagOf(el) === 'fieldset') {
      settleFieldset(style);
    }
    // and its rendered legend, a block whatever it says (HTML 15.3.13)
    if (
      own &&
      el.name.length === 6 &&
      style.display !== 'block' &&
      style.float === 'none' &&
      style.position !== 'absolute' &&
      style.position !== 'fixed' &&
      tagOf(el) === 'legend' &&
      isFirstLegend(el)
    ) {
      settleLegend(style);
    }
    // each `@position-try` rule its fallbacks name, cascaded with the
    // element's own declarations at the position fallback origin (CSS
    // Anchor Positioning 1, 4.2): over its normal declarations, and under
    // its animations and every `!important` one — for layout to try in
    // turn (`positionTryStyles`); an option naming no rule is none
    if (
      this._positionTries &&
      style.positionTryFallbacks &&
      !this._tryingPosition
    ) {
      let rules = '';
      style.positionTryStyles = style.positionTryFallbacks.map((option) => {
        const found =
          option.name === null
            ? null
            : this._positionTry(
                option.name,
                style.positionTryTree as ShadowRoot | null,
              );
        if (!found) return null;
        rules += `${option.name}{${found.declarations
          .map((d) => `${d.prop}:${d.value}`)
          .join(';')}}`;
        this._tryingPosition = true;
        let tried: ComputedStyle;
        try {
          tried = this._cascadeStyle(
            el,
            parentStyle,
            inFlexContainer,
            withPositionTry(candidates, found.declarations, found.tree),
            own,
          );
        } finally {
          this._tryingPosition = false;
        }
        // its text size, as `_computeStyle` settles an element's: cascaded
        // apart, it kept the parent's, and an option's 20px/1 lines under a
        // 16px body were set at 16px
        this._settleAdjust(tried);
        for (const d of found.declarations) {
          if (TREE_SCOPED.has(d.prop)) noteTree(tried, d, found.tree);
        }
        tried.positionTryStyles = null;
        return tried;
      });
      style.positionTryRules = rules;
    }
    decorate(style, parentStyle);
    if (own && this._pseudo['first-line'].size > 0) {
      ownColors.any = true;
      if (setsColor(candidates)) OWN_COLOR.add(style);
    }
    return style;
  }

  /** The style the user agent's rules alone make, which an author's `revert`
   *  rolls back to; null in the user agent's. */
  private _reverted(roll: Rollback): ComputedStyle | null {
    const { at } = roll;
    if (!at || fromUserAgent(at.origin)) return null;
    return this._rolledBack(roll, '', () =>
      roll.candidates.filter((c) => fromUserAgent(c.origin)),
    );
  }

  /** The style the layers under the declaration's make, which an author's
   *  `revert-layer` rolls back to; null in the user agent's. */
  private _revertedLayer(roll: Rollback): ComputedStyle | null {
    const { at } = roll;
    if (!at || fromUserAgent(at.origin)) return null;
    return this._rolledBack(roll, levelOf(at), () =>
      underLayer(roll.candidates, at),
    );
  }

  /** The style the candidates before the declaration's own make, its rule
   *  left out, which a `revert-rule` rolls back to (CSS Cascade 6, 7.4):
   *  the cascade as though the rule were not there. Cascade order and not
   *  the sheet's, so an `!important` one finds every normal declaration,
   *  and one in the `style` attribute the sheets' rules. */
  private _revertedRule(roll: Rollback): ComputedStyle | null {
    const { at } = roll;
    if (!at) return null;
    return this._rolledBack(roll, `rule ${candidateId(at)}`, () => {
      const left: Candidate[] = [];
      for (const c of roll.candidates) {
        if (c === at) break;
        if (c.declarations !== at.declarations) left.push(c);
      }
      return left;
    });
  }

  /** The style `left` make of the element, made the first time one is met,
   *  and again once the element's font is settled, which what was declared
   *  there is measured in. */
  private _rolledBack(
    roll: Rollback,
    level: string,
    left: () => Candidate[],
  ): ComputedStyle {
    const styles = (roll.styles ??= new Map());
    const key = roll.face ? `${level}/` : level;
    let back = styles.get(key);
    if (!back) {
      const styling = this._styling;
      const hosts = this._partHosts;
      const trees = this._callTrees;
      const pseudo = this._stylingPseudo;
      const root = this._root;
      back = this._cascadeStyle(
        roll.el,
        roll.parentStyle,
        roll.inFlexContainer,
        left(),
        roll.own,
        roll,
      );
      this._styling = styling;
      this._partHosts = hosts;
      this._callTrees = trees;
      this._stylingPseudo = pseudo;
      // it is no root's font for the rest of the document
      this._root = root;
      styles.set(key, back);
    }
    return back;
  }

  /** The element's own `zoom`, its declarations applied to `style` ahead
   *  of the rest. */
  private _ownZoom(
    style: ComputedStyle,
    parentStyle: ComputedStyle,
    candidates: Candidate[],
  ): number {
    let ctx: UnitContext | null = null;
    for (const c of candidates) {
      for (const d of pick(c)) {
        if (d.prop !== 'zoom') continue;
        ctx ??= {
          em: parentStyle.fontSize,
          rem: parentStyle.fontSize,
          vw: this.unitWidth,
          vh: this.unitHeight,
          scale: this.scale,
          initial: this.initial,
        };
        this._apply(style, parentStyle, d, ctx);
      }
    }
    return style.zoom;
  }

  /** One declaration, its `var()`s replaced first. One that names a
   *  custom property with no value, and has no fallback, is invalid at
   *  computed-value time, and the property is as though `unset`. */
  /** Whether the element being styled is in a document in quirks mode,
   *  whose declarations take a bare number for a length
   *  (`quirkyLength`). */
  private _inQuirks(): boolean {
    const el = this._styling;
    if (this._quirksOf[0] === el) return this._quirksOf[1];
    let at: AnyNode | null = el;
    while (at?.parent) at = at.parent;
    const answer = !!at && isDocument(at) && isQuirksDocument(at);
    this._quirksOf = [el, answer];
    return answer;
  }

  private _apply(
    style: ComputedStyle,
    parentStyle: ComputedStyle,
    d: Declaration,
    ctx: UnitContext,
  ): void {
    // an animation's value, computed already (`_animatedDeclarations`):
    // what it makes of an inset's `anchor()` or a size's `anchor-size()`
    // by side, over what the element's own declarations made of the rest
    if (d.computed) {
      const { anchorInsets, anchorSizes, ...rest } = d.computed as Record<
        string,
        unknown
      >;
      // a path an animation runs is the record's: the text the element's
      // own declaration was written in is no longer what is drawn
      const path = style.passive['offset-path'];
      Object.assign(style, rest);
      // the offset properties an animation runs are a passive record's,
      // which the motion path is read from
      if (rest.passive) {
        if (style.passive['offset-path'] !== path) style.offsetPathText = null;
        motionAgain(style, ctx);
      }
      if (anchorInsets) {
        style.anchorInsets = mergedAnchors(
          style.anchorInsets,
          anchorInsets as Record<string, AnchorInset | null>,
        );
      }
      if (anchorSizes) {
        style.anchorSizes = mergedAnchors(
          style.anchorSizes,
          anchorSizes as Record<string, AnchorSize | null>,
        );
      }
      return;
    }
    // a colour of the palette's in the user agent's sheet is a browser's in
    // a style that is to have none
    if (style.webColors) d = this._web.sheet.get(d) ?? d;
    if (this._styling && INHERIT_VALUE.test(d.value)) {
      INHERITS_EXPLICITLY.add(this._styling);
    }
    // a registered property whose value reads the font back, read by the
    // font: the two are a cycle, and the declaration is invalid at
    // computed-value time, as the property is (CSS Properties and Values
    // 1, 2.5)
    if (d.vars && this._registered && UNIT_CYCLE_PROPS.has(d.prop)) {
      // noted for the declaration as well, since one applied again once
      // the properties have come to their initial values finds no unit
      let noted = UNIT_CYCLES.get(style);
      const root = !!ctx.rootElement;
      let cyclic = this._unitCycle(d.prop, d.value, style.custom, root);
      // what the names written say it could read, held to what it reads:
      // an `attr()` reads what its attribute holds, and a fallback is read
      // only where it is taken
      if ((cyclic || ATTR_IN.test(d.value)) && style.custom) {
        const env = this._declarationEnv(d, parentStyle, style, ctx);
        const read = customReadsOf(d.value, style.custom, env);
        cyclic = read.size
          ? this._unitCycle(
              d.prop,
              [...read].map((name) => `var(${name})`).join(' '),
              style.custom,
              root,
            )
          : null;
      }
      cyclic ??= noted?.get(d.prop)?.size ? [...noted.get(d.prop)!] : null;
      if (cyclic) {
        if (!noted) UNIT_CYCLES.set(style, (noted = new Map()));
        let names = noted.get(d.prop);
        if (!names) noted.set(d.prop, (names = new Set()));
        for (const name of cyclic) names.add(name);
        applyDeclaration(style, parentStyle, d.prop, 'unset', ctx);
        return;
      }
    }
    if (!d.vars) {
      if (d.value === QUIRK_INHERIT && d.prop === 'color') {
        this._quirkColor(style, parentStyle, ctx);
        return;
      }
      // a bare number where the unitless length quirk takes one, asked
      // of the document only where it would change something
      const quirky =
        d.escaped || !QUIRKY.has(d.prop)
          ? d.value
          : quirkyLength(d.prop, d.value);
      const value = quirky !== d.value && this._inQuirks() ? quirky : d.value;
      applyDeclaration(style, parentStyle, d.prop, value, ctx);
      if (OFFSET_PATH_SET.has(d.prop)) computeOffsetShape(style, ctx);
      return;
    }
    const moves = style.custom && /^(?:-webkit-)?animation(?:-|$)/.test(d.prop);
    // a `::part()` rule's is of the host it is a part of, which a rule of
    // the tree around it knows no siblings of (CSS Values 5, 9)
    const host = this._partHosts?.get(d);
    const styling = this._styling;
    const env = this._declarationEnv(d, parentStyle, style, ctx);
    if (host) this._styling = host;
    let value = (moves ? substituteUnmoved : substituteIn)(
      d.value,
      style.custom,
      env,
    );
    // after the `var()`s, so one that brings a tree-counting function in
    // counts the element that reads it and not the one that set it
    if (value !== null && hasTreeCounting(value)) {
      value = host ? countTree(value, 1, 1) : this._counted(value);
    }
    if (host) this._styling = styling;
    // and a `random()`, which the element and the property it is of are a
    // key of, and the call's place in the value is (`random.ts`): after
    // what was substituted, whose calls count among the declaration's
    // one in an `ident()` is worked out ahead of them, and keyed apart
    if (value !== null && hasRandom(value) && hasIdentFunction(value)) {
      value = earlyIdents(
        value,
        standardName(d.prop),
        env.randomsEarly ?? { n: 0 },
      );
    }
    if (value !== null && hasRandom(value)) {
      value = resolveRandoms(value, standardName(d.prop), this._randomBase);
    }
    // and an `ident()`, whose integers are worked out in its units
    if (value !== null && hasIdentFunction(value)) {
      value = resolveIdentFunctions(value, (math) =>
        parseMathNumberWith(math, (token) => {
          const length = parseLength(token, ctx);
          return typeof length === 'number' ? length : null;
        }),
      );
    }
    // unset first: a value that does not parse once it is substituted is
    // invalid at computed-value time, and does not leave the property what
    // an earlier declaration gave it. `applyDeclaration` is what reads a
    // logical property or an `all` as the properties it stands for. A
    // fallback that is `revert` is the one value that keeps what the
    // cascade has reached, so there is nothing to go back from
    if (value === null || !REVERT.test(value)) {
      applyDeclaration(style, parentStyle, d.prop, 'unset', ctx);
    }
    if (value !== null)
      applyDeclaration(style, parentStyle, d.prop, value, ctx);
    if (OFFSET_PATH_SET.has(d.prop)) computeOffsetShape(style, ctx);
  }

  /** A value of a property that is in no computed style, one of SVG's
   *  (`HtmlViewNode.svgComputed`), with what is to be substituted in it: an
   *  `attr()` is the element's attribute, by its name as written. Null for no
   *  value. */
  substitutedFor(
    el: Element,
    prop: string,
    value: string,
    custom: CustomProps | null,
  ): string | null {
    return substituteIn(value, custom, {
      ...this._ifEnv,
      attribute: (name, namespace) => attributeIn(el, name, namespace),
      property: prop,
    });
  }

  /** What a declaration's `var()`s, `attr()`s and the rest are
   *  substituted in: the parent's for an `inherit()`, the element's
   *  attributes for an `attr()`, and a count of its randoms. */
  private _declarationEnv(
    d: Declaration,
    parentStyle: ComputedStyle,
    style: ComputedStyle,
    ctx: UnitContext,
  ): IfEnvironment {
    let env = hasInherit(d.value)
      ? this._inheritEnv(parentStyle, d.prop)
      : this._ifEnv;
    // a function may read any of it, and of what is around the call
    const calls = this._callsElement && DASHED_CALL.test(d.value);
    if (calls) {
      env = {
        ...this._inheritEnv(parentStyle, d.prop),
        tree: this._callTrees?.get(d) ?? null,
        container: this._containerAsker(),
      };
    }
    if (calls || STYLE_QUERY.test(d.value)) {
      env = {
        ...env,
        property: env.property ?? standardName(d.prop),
        randomsEarly: { n: 0 },
        asker: this._styleAsker(
          { ...ctx, colorScheme: style.colorScheme },
          parentStyle.custom ?? this._registeredBase,
        ),
      };
    }
    if (calls || ATTR_IN.test(d.value)) {
      env = {
        ...env,
        attribute: this._attributeOf,
        property: env.property ?? standardName(d.prop),
        randomsEarly: env.randomsEarly ?? { n: 0 },
      };
    }
    if (calls || hasRandomItem(d.value)) {
      env = {
        ...env,
        property: env.property ?? standardName(d.prop),
        randomItem: this._randomItem,
        randomItems: { n: 0 },
      };
    }
    return env;
  }

  /**
   * The custom properties a `font-size`, a `font` or a `line-height` reads
   * that are in a cycle with it (CSS Properties and Values 1, 2.5), a
   * fallback's among them: a registered one whose value holds a unit that
   * reads the property back, `em` and its kin for the font and `lh` for the
   * line, the root's `rem` and `rlh` on the root, there or in what it
   * substitutes; and every one on the way to it, an unregistered one that
   * reads such a property included. A universal one is no cycle, and one
   * that inherits a computed value holds none of the units. Null for none.
   */
  private _unitCycle(
    prop: string,
    text: string,
    custom: CustomProps | null,
    root: boolean,
  ): string[] | null {
    if (!custom) return null;
    // the element's own as declared, where a `var()` in an unregistered
    // one still says what it reads, and what it inherits as computed
    const declared = DECLARED.get(custom)?.own;
    const valueOf = (name: string): string | undefined =>
      declared?.get(name) ?? custom.get(name);
    const units =
      prop === 'line-height'
        ? root
          ? LINE_CYCLE_ROOT
          : LINE_CYCLE
        : root
          ? FONT_CYCLE_ROOT
          : FONT_CYCLE;
    const computes = (name: string): boolean => {
      const syntax = this._registered?.get(name)?.syntax;
      return !!syntax && syntax.trim() !== '*';
    };
    const known = new Map<string, boolean>();
    // whether a property's computed value reads the font: a registered
    // one's where what it substitutes holds the unit, an unregistered one's
    // where it reads such a registered one
    const reads = (name: string, seen: Set<string>): boolean => {
      const was = known.get(name);
      if (was !== undefined) return was;
      if (seen.has(name)) return false;
      seen.add(name);
      const value = valueOf(name);
      let out = false;
      if (value !== undefined) {
        out = computes(name) ? holds(value, seen) : readsAny(value, seen);
      }
      seen.delete(name);
      known.set(name, out);
      return out;
    };
    // whether text a registered property substitutes holds the unit: in
    // itself, in an unregistered property's text it takes in, or in a
    // registered one's computed value that reads the font
    const holds = (text: string, seen: Set<string>): boolean => {
      if (units.test(text)) return true;
      for (const [, name] of text.matchAll(VAR_NAMES)) {
        if (seen.has(name)) continue;
        if (computes(name)) {
          if (reads(name, seen)) return true;
          continue;
        }
        const value = valueOf(name);
        if (value === undefined) continue;
        seen.add(name);
        const found = holds(value, seen);
        seen.delete(name);
        if (found) return true;
      }
      return false;
    };
    const readsAny = (text: string, seen: Set<string>): boolean => {
      for (const [, name] of text.matchAll(VAR_NAMES)) {
        if (reads(name, seen)) return true;
      }
      return false;
    };
    // the ones on the way from the declaration to the unit
    let out: string[] | null = null;
    const walk = (text: string, seen: Set<string>): void => {
      for (const [, name] of text.matchAll(VAR_NAMES)) {
        if (seen.has(name) || !reads(name, new Set())) continue;
        seen.add(name);
        (out ??= []).push(name);
        const value = valueOf(name);
        if (value !== undefined) walk(value, seen);
      }
    };
    walk(text, new Set());
    return out;
  }

  /**
   * The tables inherit color from body quirk (Quirks Mode 3.5): a table in a
   * document in quirks mode that no rule but the UA sheet's gives a colour
   * takes its document's body's, and the initial colour where it has no
   * body, not its parent's: the body's wherever it is, before the table in
   * the document or after it.
   */
  private _quirkColor(
    style: ComputedStyle,
    parentStyle: ComputedStyle,
    ctx: UnitContext,
  ): void {
    const el = this._styling;
    const body = el ? documentBody(el) : null;
    if (!body) {
      applyDeclaration(style, parentStyle, 'color', 'initial', ctx);
      return;
    }
    applyDeclaration(style, this._styleAt(body), 'color', 'inherit', ctx);
  }

  /** An element's style as it has been computed, or worked out from its
   *  ancestors' where it has not been yet (`_quirkColor`), its animations
   *  at rest, inside the computation of another element's. */
  private _styleAt(el: Element): ComputedStyle {
    const known = this.stylesOf?.(el);
    if (known) return known;
    const parent = el.parent;
    const parentStyle =
      parent && isTag(parent) ? this._styleAt(parent) : this.initial;
    const styling = this._styling;
    const hosts = this._partHosts;
    const trees = this._callTrees;
    const pseudo = this._stylingPseudo;
    const root = this._root;
    const style = this.styleFor(el, parentStyle, false, false);
    this._styling = styling;
    this._partHosts = hosts;
    this._callTrees = trees;
    this._stylingPseudo = pseudo;
    this._root = root;
    return style;
  }

  /**
   * What an `inherit()` in a declaration of `property` finds (CSS Values 5,
   * 7.6): the parent's custom property of a name, and the parent's
   * computed value of a property as a declaration reads it back
   * (`computedText`) — so `border-radius: calc(inherit() - 4px)` is the
   * parent's radius less four pixels.
   */
  private _inheritEnv(
    parentStyle: ComputedStyle,
    property: string,
  ): IfEnvironment {
    return {
      ...this._ifEnv,
      property,
      inherited: (name) =>
        name.startsWith('--')
          ? (parentStyle.custom ?? this._registeredBase)?.read(name)
          : computedText(parentStyle, name, this.scale),
    };
  }

  /**
   * The root's style — nothing above it to inherit from.
   *
   * When the document has no `<body>` of its own, which is every fragment
   * and so the common case for this component, the root box takes the style
   * a `<body>` would have had: the UA sheet's margin and font, and any
   * author `body { … }` rule. Without it a fragment renders hard against the
   * left edge while the same markup inside `<html><body>` does not, which
   * reads as a bug in the renderer rather than as a missing element. With
   * no `<html>` either, the body inherits from an `<html>` that author
   * `html { … }` rules have styled, as the one a browser implies would be.
   *
   * A document with a `<body>` and no `<html>` — the usual shape of a page
   * that starts `<!DOCTYPE html><title>` — has the root box standing in for
   * that implied `<html>` instead, so an `html { font-size }` still reaches
   * the body. Taken as the initial style, the rule matched nothing and the
   * whole page came out at the theme's size.
   *
   * `html` is the implied `<html>`'s own style where the root box stands in
   * for the body inside it, and null otherwise: what an `html { … }` or a
   * `:root { … }` rule gives it that is not inherited has no box to be
   * drawn on, and its background is the canvas's (`paintDocument`).
   */
  rootStyle(
    hasBody: boolean,
    hasHtml = true,
  ): { style: ComputedStyle; html: ComputedStyle | null } {
    const style = copyStyle(this.initial);
    style.display = 'block';
    // an `<html>` with no `<body>` yet — a head whose script runs before
    // the parser has made one — has no body's margins around it: the root
    // is the initial containing block alone, as it is with one (HTML's
    // body is the parser's to make, and nothing stands in for it)
    if (hasHtml) return { style, html: null };
    const synthetic = new DomElement('body', {}, []);
    let parent = style;
    let html: ComputedStyle | null = null;
    if (!hasHtml) {
      const element = new DomElement('html', {}, hasBody ? [] : [synthetic]);
      synthetic.parent = element;
      parent = this.styleFor(element, style, false, false);
      if (hasBody) return { style: asRoot(parent), html: null };
      html = parent;
    }
    // Only the box the body would have drawn is taken, not its layout role:
    // the root is still the initial containing block.
    return {
      style: asRoot(this.styleFor(synthetic, parent, false, false)),
      html,
    };
  }

  /** Whether a pointer move can change what a rule gives a shape in a
   *  drawing. */
  get shapesFollowPointer(): boolean {
    return this._shapes.hoverSensitive || this._geometryHover;
  }

  /** Whether a rule gives a shape in a drawing anything: with none, what a
   *  change does outside a drawing's style leaves it as it was. */
  get stylesShapes(): boolean {
    return (
      this._shapes.size > 0 ||
      this._geometryQueue.length > 0 ||
      this.scripts?.empty === false
    );
  }

  /** A rule of geometry alone, filed now where the index is made and
   *  kept for it where it is not (`_geometry`). */
  private _queueGeometry(
    rule: StyleRule,
    key: ReturnType<typeof rightmostKey>,
    scope: number,
    host: ((host: Element) => boolean) | null,
  ): void {
    this._geometryQueue.push([rule, key, scope, host]);
    if (rule.selector.includes(':hover') || rule.selector.includes(':active')) {
      this._geometryHover = true;
    }
    this._geometryIndex?.add(rule, key, scope, host);
  }

  /** A rule that sets a custom property, filed now where the index is
   *  made and kept for it where it is not (`_customRules`). */
  private _queueCustom(
    rule: StyleRule,
    key: ReturnType<typeof rightmostKey>,
    scope: number,
    host: ((host: Element) => boolean) | null,
  ): void {
    this._customQueue.push([rule, key, scope, host]);
    this._customIndex?.add(rule, key, scope, host);
  }

  /** The rules that set a custom property, filed (`_customQueue`). */
  private get _customRules(): RuleIndex {
    let index = this._customIndex;
    if (!index) {
      index = this._customIndex = this._newIndex();
      for (const [rule, key, scope, host] of this._customQueue) {
        index.add(rule, key, scope, host);
      }
    }
    return index;
  }

  /**
   * The custom properties a drawing's element sets, by its rules and then
   * its `style`, in cascade order, or null for none: what a `var()` in it,
   * and in what it holds, is substituted against, as an HTML element's
   * custom properties are its rules' (`ownCustoms` is its `style`'s). A
   * rule that sets one on a shape, `rect { --length: 100px }`, was read by
   * no element of the drawing, and its `width="var(--length)"` was none.
   */
  private _ruleCustoms(
    el: Element,
    inCopy: boolean,
  ): Map<string, string> | null {
    const candidates: Candidate[] = [];
    this._matchInto(
      this._customRules,
      el,
      candidates,
      undefined,
      undefined,
      inCopy,
    );
    const inline = ownCustoms(el);
    if (!candidates.length) return inline;
    candidates.sort(byCascade);
    let out: Map<string, string> | null = null;
    let important: Map<string, string> | null = null;
    for (const c of candidates) {
      for (const d of pick(c)) {
        if (!d.custom) continue;
        if (d.important) (important ??= new Map()).set(d.prop, d.value);
        else (out ??= new Map()).set(d.prop, d.value);
      }
    }
    if (inline) for (const [k, v] of inline) (out ??= new Map()).set(k, v);
    if (important)
      for (const [k, v] of important) (out ??= new Map()).set(k, v);
    return out;
  }

  /** Whether an animation these rules name has a frame that reads a
   *  `var()`, which is the custom properties' of the element it runs on. */
  private _keyframesReadVars(
    candidates: readonly Candidate[],
    tree: ShadowRoot | null,
  ): boolean {
    for (const c of candidates) {
      for (const d of pick(c)) {
        if (d.prop !== 'animation' && d.prop !== 'animation-name') continue;
        if (d.vars) return true;
        const names =
          d.prop === 'animation'
            ? parseAnimation(d.value)?.names
            : animationLonghand(NO_ANIMATIONS, 'names', d.value)?.names;
        for (const name of names ?? []) {
          const frames = name && this.keyframes(name, tree)?.frames;
          if (frames && frames.some((f) => readsVars(f.declarations))) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /** The rules of geometry alone, filed (`_geometryQueue`). */
  private get _geometry(): RuleIndex {
    let index = this._geometryIndex;
    if (!index) {
      index = this._geometryIndex = this._newIndex();
      for (const [rule, key, scope, host] of this._geometryQueue) {
        index.add(rule, key, scope, host);
      }
    }
    return index;
  }

  /** What a `rem`, a `vw` and its kin in an inline drawing's geometry are
   *  of, as the document has them now, in its user units (`DrawingUnits`):
   *  the root's font size and the viewport, in CSS pixels, unzoomed. */
  drawingUnits(): DrawingUnits {
    const root = this._root ?? this.initial;
    const css = (device: number): number =>
      Number.isFinite(device) && device > 0 ? device / this.scale : 0;
    return {
      rem: css(root.fontSize / root.effectiveZoom),
      vw: css(this.unitWidth),
      vh: css(this.unitHeight),
    };
  }

  /**
   * What the rules give the elements of an inline drawing, `root` and what
   * is in it, or null where none reaches one: the narrow cascade of
   * `shapes.ts`. `style` is the root's computed style — its `color`, its
   * custom properties and its font size are what a value in the drawing is
   * read against, as though every element in it had inherited them, which
   * all but one a rule gives its own has.
   *
   * An element's rules and its `style` attribute are put in cascade order,
   * and each property is the last valid declaration's. The presentation
   * attributes are below them all (SVG 2, 6.2), and `SvgView` reads those
   * itself. The root's box has its paint, its opacity and whether it is
   * shown from its computed style, so those are left out for it.
   *
   * What a `<use>` draws is a copy, styled in a tree of its own
   * (`ShapeStyles.used`): the element it names is looked for as `copyTree`
   * looks — the drawing's own first, then the document's — and what is in
   * it asked of where it stands in that tree, once a build for all the
   * `<use>`s that name it (`ShapeCopies`). An icon sprite's `<symbol>`,
   * outside the drawing in a hidden `<svg>` of them, is styled that way,
   * and so is one of the drawing's own.
   *
   * A presentation attribute with a `var()` in it is a declaration of the
   * element's under all of those (`Origin.Presentation`), substituted
   * against the custom properties the element has: the root's, and those
   * a `style` in the drawing sets on the way down to it. What a `<use>`
   * draws has the root's.
   *
   * Asked as a drawing is first painted (`BoxTree.shapeStyler`), of the
   * rules in `_shapes` alone: a page of hundreds of icons pays for the ones
   * it shows, a look in the buckets for each of their elements where no
   * rule reaches them, and a document with no such rule a look at the
   * attributes of the shapes' properties (`drawingVars`).
   */
  shapeStyles(
    root: Element,
    style: ComputedStyle,
    copies: ShapeCopies | null = null,
  ): ShapeStyles | null {
    // what is styled so far is what a box asked for on the way is of: a
    // `<g>` clipped to its fill box is as large as the rules make what it
    // holds (`SvgMeasure.shape`)
    const clock = this.shapeAnimations;
    const around = clock?.styling ?? null;
    const styling = { root, of: null };
    if (clock) clock.styling = styling;
    const ran = clock?.begin(root) ?? null;
    try {
      return this._shapeStyles(root, style, copies, styling);
    } finally {
      if (clock) clock.styling = around;
      clock?.end(root, ran);
    }
  }

  private _shapeStyles(
    root: Element,
    style: ComputedStyle,
    copies: ShapeCopies | null,
    styling: { of: ReadonlyMap<Element, ShapeStyle> | null },
  ): ShapeStyles | null {
    const index = this._shapes;
    // the drawing's tree, whose rules and attributes are of one context,
    // and whose ids are its own: the build's index is of the document's
    const tree = this._scoped ? this._treeInfo(root) : this._docInfo;
    const byId =
      copies && !tree.root
        ? copies.byId
        : (id: string) => elementById(root, id);
    // A presentation attribute is a declaration too (SVG 2, 6.2), and one
    // with a `var()` in it is read here, where the drawing's custom
    // properties are: `SvgView` reads the attribute as it is written, and
    // `var(--color-primary)` is no colour it can paint with. So a drawing
    // with one is asked of whether a rule reaches it or not.
    const geometry = this._geometryQueue.length ? this._geometry : null;
    // Nor is one a page's script animates an element of.
    const scripts = this.scripts?.empty === false ? this.scripts : null;
    const vars =
      !index.size && !geometry
        ? !!scripts?.within(root) ||
          drawingVars(root, byId) ||
          this._drawsWebFamily(root, byId)
        : true;
    if (!vars) return null;
    // and the custom properties a rule sets on an element in it, where the
    // drawing reads one (`_ruleCustoms`): a page that sets them on `*`
    // asks them of no drawing that reads none
    const ruleCustoms =
      this._customQueue.length > 0 &&
      (this._shapesReadVars || drawingVars(root, byId));
    // The rules kept by a class or an id are asked of the elements with
    // that name. The rest — `.dark .logo path`, `.menu [aria-hidden]` — are
    // asked of every `<path>`, or of every element, and nearly all of them
    // are for some other part of the page: each says so by the class or the
    // id it asks of an ancestor, which is looked for once for the drawing,
    // around it and in it, where matching the rule would look for it from
    // each of its elements. On a page with none of them around a drawing,
    // nothing is matched at all. A copy's tree has nothing around it.
    const needs = (this._shapeNeeds ??= this._needsOfShapes());
    let found = new Set<string>();
    const asks = needs.classes.size > 0 || needs.ids.size > 0;
    const note = (el: Element): void => {
      if (needs.ids.size) {
        const id = attr(el, 'id');
        const key = id && this._fold(id);
        if (key && needs.ids.has(key)) found.add(`#${key}`);
      }
      if (needs.classes.size) {
        const className = classOf(el);
        if (className) {
          for (const name of className.split(CLASS_SPACE)) {
            const key = this._fold(name);
            if (needs.classes.has(key)) found.add(`.${key}`);
          }
        }
      }
    };
    if (asks) {
      let at = root.parent;
      while (at && at.type === 'tag') {
        note(at as Element);
        at = at.parent;
      }
    }
    const live = (indexed: IndexedRule): boolean => {
      const keys = indexed.needs;
      if (keys) for (const key of keys) if (!found.has(key)) return false;
      return true;
    };
    // The root's box has its paint from its computed style, so most of the
    // rules that name a drawing by its class — an icon set's — have
    // nothing else to say of it.
    const liveForRoot = (indexed: IndexedRule): boolean =>
      (indexed.root ??= declaresRootShape(indexed.rule.declarations)) &&
      live(indexed);

    /** The elements under `top` and it, in document order, the top first:
     *  its ancestors are noted before an element is asked of. Each with
     *  the rules it matched, in cascade order, where it matched any. */
    const walk = (
      top: Element,
      inCopy: boolean,
      each: (el: Element, candidates: Candidate[] | null) => void,
    ): void => {
      const stack: Element[] = [top];
      while (stack.length) {
        const el = stack.pop()!;
        // what is in a `<foreignObject>` is not the drawing's to draw
        if (el.name !== 'foreignobject' && el.name !== 'foreignObject') {
          const children = el.children;
          for (let i = children.length - 1; i >= 0; i -= 1) {
            const child = children[i];
            if (child.type === 'tag') stack.push(child as Element);
          }
        }
        if (asks) note(el);
        const tag = tagOf(el);
        const asked = found.size
          ? index.universal.length > 0 || index.byTag.has(tag)
          : needs.universal || needs.tags.has(tag);
        const ruled = index.size > 0 && (asked || index.names(el));
        // and what gives it nothing but geometry, where geometry is its
        const placed =
          !!geometry &&
          GEOMETRY_TAGS.has(tag) &&
          (geometry.universal.length > 0 ||
            geometry.byTag.has(tag) ||
            geometry.names(el));
        // its attributes with a `var()` in them, and whether its `style`
        // has one, where the drawing has any (`drawingVars`)
        const presented = vars ? attributeVars(el) : null;
        const inline = attr(el, 'style');
        const inlineVars = !!inline && hasVar(inline);
        // a `transform-origin` attribute, or a `transform` that is no list
        // of SVG's, which `SvgView` would draw otherwise
        const moves =
          el !== root &&
          (presentedMotion(el) !== null ||
            (!!inline &&
              (INLINE_MOTION.test(inline) ||
                INLINE_MASK.test(inline) ||
                INLINE_FONT.test(inline))) ||
            clipsToShape(el) ||
            !!scripts?.has(el));
        // a family of the document's, which `SvgView` would hand the text
        // engine by a name nobody has (`FontFamilies.map`)
        const family = el === root ? null : webFamily(el, this._families);
        if (
          !ruled &&
          !placed &&
          !presented &&
          !inlineVars &&
          !moves &&
          !family
        ) {
          each(el, null);
          continue;
        }
        const candidates: Candidate[] = [];
        if (ruled) {
          this._matchInto(
            index,
            el,
            candidates,
            undefined,
            el === root && !inCopy ? liveForRoot : live,
            inCopy,
          );
        }
        // matched whole: what they name of an ancestor is not among what
        // `live` looks for, which is the paint rules' alone, kept small
        if (placed && el !== root) {
          this._matchInto(
            geometry!,
            el,
            candidates,
            undefined,
            undefined,
            inCopy,
          );
        }
        if (presented) {
          // under every rule, as an HTML element's presentational
          // attributes are (`presentationHints`)
          candidates.push({
            origin: Origin.Presentation,
            context: tree.depth,
            tree: tree.root,
            layer: null,
            specificity: 0,
            order: 0,
            declarations: presented,
            only: -1,
          });
        }
        if (family && family !== 'style') {
          candidates.push({
            origin: Origin.Presentation,
            context: tree.depth,
            tree: tree.root,
            layer: null,
            specificity: 0,
            order: 0,
            declarations: family,
            only: -1,
          });
        }
        if (candidates.length || inlineVars || moves || family) {
          if (inline) {
            pushInlineShapes(candidates, inline, tree.depth, tree.root);
          }
          candidates.sort(byCascade);
        }
        each(el, candidates.length || moves ? candidates : null);
      }
    };

    let ctx: ShapeContext | null = null;
    /** The units an element's lengths are read in: `ctx`'s, with its own
     *  font size for an `em`. Its ancestors in the drawing are styled
     *  already, and an element a `<use>` copies is of the size it has where
     *  it stands. */
    const fontUnitsOf = (
      el: Element,
      candidates: Candidate[],
      ctx: ShapeContext,
    ): UnitContext => {
      const k = ctx.units.scale || 1;
      let own: string | undefined;
      for (const c of candidates) {
        for (const d of pick(c)) {
          if (d.vars) continue;
          const size =
            d.prop === 'font-size'
              ? shapeValue('font-size', d.value, ctx)
              : d.prop === 'font'
                ? shapeFont(d.value, ctx)?.['font-size']
                : null;
          if (size) own = size;
        }
      }
      const sizeOf = (at: Element, said: string | undefined): number => {
        if (at === root) return ctx.units.em / k;
        const up =
          at.parent && isTag(at.parent) ? (at.parent as Element) : root;
        const value =
          said ?? of?.get(at)?.['font-size'] ?? attr(at, 'font-size');
        const inherited = (): number => sizeOf(up, of?.get(up)?.['font-size']);
        return value === undefined || value === 'inherit'
          ? inherited()
          : shapeFontSize(value, inherited());
      };
      return { ...ctx.units, em: sizeOf(el, own) * k };
    };
    /** What an element's rules come to, against the drawing's style and
     *  the custom properties the element has. */
    const resolve = (
      candidates: Candidate[],
      isRoot: boolean,
      custom: CustomProps | null = style.custom,
      /** The element, where it is the drawing's own and its animations
       *  and transform are run (`ShapeAnimations`): what a `<use>` copies
       *  is styled once a build for all its copies, but for what moves. */
      el: Element | null = null,
      /** The copy it is in, where it is in one: the `<use>` that makes it,
       *  the element that one names, and what is styled of it so far. */
      copy: {
        use: Element;
        target: Element;
        into: ReadonlyMap<Element, ShapeStyle> | null;
      } | null = null,
    ): Record<string, string> | null => {
      // at the drawing's zoom, as its box's lengths are (`_computeStyle`):
      // what they come to is user units, CSS pixels the zoom then scales
      const zoom = style.effectiveZoom;
      const rootStyle = this._root ?? this.initial;
      ctx ??= {
        color: style.color,
        scheme: style.colorScheme,
        units: {
          em: style.fontSize,
          rem: (rootStyle.fontSize * zoom) / rootStyle.effectiveZoom,
          remRead: this._remRead,
          vw: this.unitWidth * zoom,
          vh: this.unitHeight * zoom,
          viewport: this._viewportRead,
          scale: this.scale * zoom,
          zoom,
          initial: this.initial,
          systemColors: this._colorsFor(style),
          families: this._shapeFamilies,
        },
      };
      let own: Record<string, string> | null = null;
      let motion: ShapeMotion | null = null;
      // an `em` is of the element's own font, which the drawing's box has
      // the size of only where nothing between sets another
      const units =
        el && !isRoot && candidates.some((c) => pick(c).some(readsFontSize))
          ? fontUnitsOf(el, candidates, ctx)
          : null;
      const ctxOf: ShapeContext = units ? { ...ctx, units } : ctx;
      /** Its CSS mask's declarations, in cascade order (`drawingMask`). */
      let masks: [string, string][] | null = null;
      /** A declaration's value with its `var()`s and its `attr()`s
       *  substituted: an `attr()` reads the element's own attribute (CSS
       *  Values 5, 7.7), by its name as written, which an SVG element keeps
       *  in its case. What a `<use>` copies is styled for every copy, and
       *  is left as it is written. */
      const substituted = (d: Declaration): string | null =>
        substituteIn(
          d.value,
          custom,
          el && ATTR_IN.test(d.value)
            ? {
                ...this._ifEnv,
                attribute: (name, namespace) =>
                  attributeIn(el, name, namespace),
                property: d.prop,
              }
            : this._ifEnv,
        );
      const valueOf = (d: Declaration): string | null =>
        d.vars ? substituted(d) : d.value;
      for (const c of candidates) {
        for (const d of pick(c)) {
          if (isShapeMotion(d.prop)) {
            // the root's are its box's, which the document animates
            if (isRoot || !el) continue;
            const raw = d.vars ? substituted(d) : d.value;
            if (raw !== null) {
              motion = addMotion(motion, d.prop, raw, ctxOf.units);
            }
            continue;
          }
          if (isShapeMask(d.prop)) {
            // the root's mask is its box's, which the document draws
            if (isRoot || !el) continue;
            const raw = d.vars ? substituted(d) : d.value;
            if (raw !== null) (masks ??= []).push([d.prop, raw]);
            continue;
          }
          if (!isShapeProp(d.prop)) continue;
          if (isRoot && ROOT_BOX_PROPS.has(d.prop)) {
            // the box has it, from the same attribute (`presentationHints`),
            // and hands it over (`SvgDrawing.draw`): the attribute, as
            // written, is taken away from under it
            if (c.origin === Origin.Presentation) {
              (own ??= {})[d.prop] = 'inherit';
            }
            continue;
          }
          // a `var()` with nothing to stand for it, or that stands for
          // something the property does not take, is invalid at
          // computed-value time, and the property as though `unset`
          let raw = d.vars ? substituted(d) : d.value;
          // a bare number one comes to in an attribute is a length in quirks
          // mode, which reads it as a declaration's (WPT's
          // css-var-on-length-attributes-quirk), and one an `env()` comes to
          // is one in any, as a linked parameter's is (WPT's link-parameters-
          // geometry)
          if (
            raw !== null &&
            (this.quirks || /\benv\(/i.test(d.value)) &&
            c.origin === Origin.Presentation &&
            SIZING_ATTRIBUTES.has(d.prop)
          ) {
            raw = svgAttributeLengths(raw);
          }
          if (d.prop === 'font') {
            // a shorthand, which sets its longhands, or is `unset` where
            // a `var()` in it made it nothing
            const set =
              (raw === null ? null : shapeFont(raw, ctx)) ??
              (d.vars ? shapeFont('unset', ctx) : null);
            if (set) Object.assign((own ??= {}), set);
            continue;
          }
          if (d.prop === 'marker') {
            // a shorthand for the three markers, each set to its value
            const one =
              (raw === null ? null : shapeValue('marker-start', raw, ctx)) ??
              (d.vars ? shapeValue('marker-start', 'unset', ctx) : null);
            if (one !== null) {
              own ??= {};
              own['marker-start'] = own['marker-mid'] = own['marker-end'] = one;
            }
            continue;
          }
          let value: string | null;
          if (d.vars) {
            value =
              (raw === null ? null : shapeValue(d.prop, raw, ctxOf)) ??
              shapeValue(d.prop, 'unset', ctxOf);
          } else value = shapeValue(d.prop, d.value, ctxOf);
          if (value !== null) (own ??= {})[d.prop] = value;
        }
      }
      if (el && !isRoot) motion = underAttributes(el, motion);
      const clock = this.shapeAnimations;
      // a container placed about its stroke box is placed once what it
      // holds is styled, whose strokes the rules may give
      if (!motion && el && !isRoot && scripts?.has(el)) motion = UNMOVED;
      if (motion && el && clock) {
        const above = (prop: string): string | null =>
          aboveInDrawing(prop, el, root, of, copy, ctxOf, style);
        if (!copy && placedByWhatItHolds(el, motion)) {
          deferred.push({ el, motion, own, at: place, valueOf, above });
        } else {
          const moved = clock.sample(
            el,
            root,
            motion,
            own,
            (name) => this.keyframes(name, tree.root),
            ctxOf,
            undefined,
            valueOf,
            above,
            copy?.use,
          );
          if (moved) own = { ...own, ...moved };
        }
      }
      // a basic shape it is clipped to, laid down in its reference box as
      // a path its copy makes a `<clipPath>` of (`clipCopies`)
      const clip =
        own?.['clip-path'] ??
        (el && !isRoot ? shapeClipAttribute(el) : undefined);
      if (
        clip !== undefined &&
        el &&
        !isRoot &&
        clip !== 'none' &&
        clip !== 'inherit' &&
        !clip.startsWith('url(')
      ) {
        own = own ?? {};
        if (!copy && isContainer(el)) {
          own['clip-path'] = clip;
          (boxed ??= []).push({ el, clip, masks: null, ctx: ctxOf, at: place });
        } else {
          own['clip-path'] = drawingClipPath(
            clip,
            el,
            root,
            own!,
            ctxOf,
            this.shapeAnimations,
          );
        }
      }
      // its CSS mask, laid down in its boxes as the layers its copy makes a
      // `<mask>` of (`maskCopied`)
      if (masks && el && !isRoot) {
        own ??= {};
        if (!copy && isContainer(el)) {
          own.mask = 'none';
          (boxed ??= []).push({ el, clip: null, masks, ctx: ctxOf, at: place });
        } else {
          own.mask = drawingMask(
            masks,
            el,
            root,
            own,
            ctxOf,
            this.shapeAnimations,
          );
        }
      }
      return own;
    };
    // an element's place in the walks is what the key names it by
    let key = '';
    let place = -1;
    // (a list a closure fills, which a `let` of null would be narrowed
    // past)
    const deferred: {
      el: Element;
      motion: ShapeMotion;
      own: Record<string, string> | null;
      at: number;
      valueOf: (d: Declaration) => string | null;
      above: (prop: string) => string | null;
    }[] = [];
    // the containers clipped or masked by a box of what they hold, which is
    // styled after them
    let boxed = null as
      | {
          el: Element;
          clip: string | null;
          masks: [string, string][] | null;
          ctx: ShapeContext;
          at: number;
        }[]
      | null;
    const named = (own: Record<string, string>, at: number): string => {
      let part = `${at}{`;
      for (const prop in own) part += `${prop}:${own[prop]};`;
      return `${part}}`;
    };

    // (made as they are first needed: most drawings need none of them)
    let of = null as Map<Element, ShapeStyle> | null;
    const put = (el: Element, own: ShapeStyle): void => {
      styling.of = of ??= new Map();
      of.set(el, own);
    };
    // the `<use>`s met, and the drawing's own elements by their ids, which
    // one looks in first
    let uses = null as Element[] | null;
    let ids = null as Map<string, Element> | null;
    // The custom properties a `style` in the drawing sets, by the element
    // that sets them, over its parent's: the root's are its box's, and an
    // element's parent is walked before it.
    let customs: Map<Element, CustomProps | null> | null = null;
    const customOf = (el: Element): CustomProps | null => {
      let at: Element | null = customs ? el : null;
      while (at && at !== root) {
        const found = customs!.get(at);
        if (found !== undefined) return found;
        at = at.parent && isTag(at.parent) ? (at.parent as Element) : null;
      }
      return style.custom;
    };
    /** `customOf` with what its rules set, of an element and of what is
     *  around it in the drawing. */
    const ruledCustom = (el: Element): CustomProps | null => {
      if (el === root) return style.custom;
      const parent =
        el.parent && isTag(el.parent)
          ? ruledCustom(el.parent as Element)
          : style.custom;
      const set = this._ruleCustoms(el, false);
      return set ? customProperties(set, parent) : parent;
    };
    // the ids its elements name by a `url(#…)`, some of which may be of
    // elements outside it
    let refs: string[] | null = null;
    const refer = (id: string): void => void (refs ??= []).push(id);
    const each = (el: Element, candidates: Candidate[] | null): void => {
      place += 1;
      if (isUse(el)) (uses ??= []).push(el);
      if (el !== root) {
        const id = el.attribs.id;
        if (id && !ids?.has(id)) (ids ??= new Map()).set(id, el);
        const set = !vars
          ? null
          : ruleCustoms
            ? this._ruleCustoms(el, false)
            : ownCustoms(el);
        if (set) {
          const parent = el.parent && isTag(el.parent) ? el.parent : root;
          (customs ??= new Map()).set(
            el,
            customProperties(set, customOf(parent as Element)),
          );
        }
      }
      urlIds(el.name, el.attribs, refer);
      // the rules' are asked of nothing in a drawing that reads none, but its
      // animations' frames may (`keyframesReadVars`)
      const custom =
        !ruleCustoms &&
        candidates &&
        el !== root &&
        this._customQueue.length > 0 &&
        this._keyframesReadVars(candidates, tree.root)
          ? ruledCustom(el)
          : customOf(el);
      const own = candidates && resolve(candidates, el === root, custom, el);
      if (!own) return;
      urlIds('', own, refer);
      put(el, own);
      key += named(own, place);
    };
    walk(root, false, each);
    // What it names outside itself — the `<marker>`s of a flow editor's
    // arrowheads in an `<svg>` of their own, a gradient kept in a hidden
    // one — is styled where it stands, as its own elements are, with what
    // the drawing's root has where nothing between sets its own; and drawn
    // from a copy (`copyTree`). An id it has an element of is its own.
    if (refs) {
      const list: string[] = refs;
      let outside: Set<Element> | null = null;
      for (let i = 0; i < list.length; i += 1) {
        const id = list[i];
        if (ids?.has(id) || root.attribs.id === id) continue;
        const target = byId(id);
        if (!target || outside?.has(target)) continue;
        (outside ??= new Set()).add(target);
        if (asks) {
          for (let at = target.parent; at && isTag(at); at = at.parent) {
            note(at as Element);
          }
        }
        walk(target, false, each);
      }
    }
    // and a container placed by its stroke box, now what it holds is
    const units = ctx as ShapeContext | null;
    if (deferred.length && units && this.shapeAnimations) {
      const styled = of;
      // from the last back, since a container's box is of what the ones in
      // it are moved by
      for (const item of deferred.reverse()) {
        const { el, motion, own, at, valueOf, above } = item;
        const moved = this.shapeAnimations.sample(
          el,
          root,
          motion,
          own,
          (name) => this.keyframes(name, tree.root),
          units,
          (kid) => styled?.get(kid),
          valueOf,
          above,
        );
        if (!moved) continue;
        put(el, { ...own, ...moved });
        key += `~${named(moved, at)}`;
      }
    }
    for (const { el, clip, masks, ctx, at } of boxed ?? []) {
      const own = { ...of?.get(el) } as Record<string, string>;
      const laid: Record<string, string> = clip
        ? {
            'clip-path': drawingClipPath(
              clip,
              el,
              root,
              own,
              ctx,
              this.shapeAnimations,
            ),
          }
        : {
            mask: drawingMask(masks!, el, root, own, ctx, this.shapeAnimations),
          };
      put(el, { ...own, ...laid });
      key += `~${named(laid, at)}`;
    }
    if (!uses) return of ? { of, used: null, key } : null;

    // Each element a `<use>` names, in the tree of its copy: once however
    // many name it, and one a copy's `<use>` names in turn, however deep —
    // `copyTree` stops at a depth, and a `<use>` that names what it is in
    // finds it being walked. What is matched there is the same for every
    // drawing, and kept for the build (`ShapeCopies`); what it comes to is
    // the drawing's, since every property the copy inherits is the
    // `<use>`'s, and its custom properties and its colour are the
    // drawing's, as they are for the rest of it — kept too, for each
    // style a drawing has, which the icons of a page mostly share.
    const matched = copies?.matched ?? new Map<Element, CopyMatch>();
    let styled = copies?.resolved.get(style);
    if (!styled) {
      styled = new Map();
      copies?.resolved.set(style, styled);
    }
    const follows = this.shapesFollowPointer;
    const { hovered, active } = this._pointer;
    /** Whether the pointer's state reaches a `<use>`'s copy, which is then
     *  matched for that copy alone. */
    const pointed = (use: Element): boolean =>
      follows && (hovered.has(use) || active.has(use));
    const match = (target: Element, by: Element): CopyMatch => {
      // what a page's script animates now is not what it did at the build
      const scripted =
        pointed(by) ||
        (!!scripts && (scripts.has(target) || scripts.within(target)));
      let copy = scripted ? undefined : matched.get(target);
      if (copy) return copy;
      const rules: CopyMatch['rules'] = [];
      const inner: Element[] = [];
      let size = 0;
      found = new Set();
      this._copyTop = target;
      this._copyHovered = hovered.has(by);
      this._copyActive = active.has(by);
      try {
        walk(target, true, (el, candidates) => {
          if (isUse(el)) inner.push(el);
          if (candidates) {
            const moves =
              !!scripts?.has(el) ||
              clipsToShape(el) ||
              presentedMotion(el) !== null ||
              candidates.some((c) =>
                pick(c).some(
                  (d) => isShapeMotion(d.prop) || isShapeMask(d.prop),
                ),
              );
            rules.push({ el, at: size, candidates, moves });
          }
          size += 1;
        });
      } finally {
        this._copyTop = null;
        this._copyHovered = this._copyActive = false;
      }
      copy = { rules, size, uses: inner };
      if (!scripted) matched.set(target, copy);
      return copy;
    };
    let used: Map<Element, ReadonlyMap<Element, ShapeStyle>> | null = null;
    let made: Set<Element> | null = null;
    for (let i = 0; i < uses.length; i += 1) {
      const use = uses[i];
      const id = useHref(use);
      if (id === null) continue;
      const target = ids?.get(id) ?? byId(id);
      if (!target) continue;
      const copy = match(target, use);
      // what moves in it does in each copy on its own, and at each asking
      const moves = pointed(use) || copy.rules.some((rule) => rule.moves);
      let done = moves ? undefined : styled.get(target);
      if (!done) {
        let into: Map<Element, ShapeStyle> | null = null;
        let part = moves ? `${i};` : '';
        for (const rule of copy.rules) {
          const { el, at, candidates } = rule;
          const own = rule.moves
            ? resolve(candidates, false, style.custom, el, {
                use,
                target,
                into,
              })
            : resolve(candidates, false);
          if (!own) continue;
          (into ??= new Map()).set(el, own);
          part += named(own, at);
        }
        done = { into, key: part };
        if (!moves) styled.set(target, done);
      }
      const first = !made?.has(target);
      if (first || moves) {
        (made ??= new Set()).add(target);
        if (first) for (const next of copy.uses) uses.push(next);
        // its place in the key is after what came before it
        if (done.key) key += `@${place + 1}:${done.key}`;
        place += copy.size;
      }
      if (done.into) (used ??= new Map()).set(use, done.into);
    }
    return of || used ? { of: of ?? NO_SHAPES, used, key } : null;
  }

  /** Whether a drawing, or what a `<use>` in it draws, sets text in a family
   *  of the document's by an attribute or a `style` (`webFamily`). */
  private _drawsWebFamily(
    root: Element,
    byId: (id: string) => Element | null,
  ): boolean {
    if (!this._families?.mayName) return false;
    const stack: Element[] = [root];
    const seen = new Set<Element>();
    for (let el = stack.pop(); el; el = stack.pop()) {
      if (el !== root && webFamily(el, this._families)) return true;
      if (isUse(el)) {
        const id = useHref(el);
        const target = id === null ? null : byId(id);
        if (target && !seen.has(target)) {
          seen.add(target);
          stack.push(target);
        }
      }
      for (const child of el.children) {
        if (child.type === 'tag') stack.push(child as Element);
      }
    }
    return false;
  }

  /** `ShapeNeeds`, and each such rule's own (`IndexedRule.needs`). */
  private _needsOfShapes(): ShapeNeeds {
    const index = this._shapes;
    const needs: ShapeNeeds = {
      classes: new Set(),
      ids: new Set(),
      universal: false,
      tags: new Set(),
    };
    const read = (bucket: IndexedRule[]): boolean => {
      let free = false;
      for (const indexed of bucket) {
        const keys = this._needsOf(indexed);
        if (!keys.length) free = true;
        for (const key of keys) {
          (key[0] === '#' ? needs.ids : needs.classes).add(key.slice(1));
        }
      }
      return free;
    };
    needs.universal = read(index.universal);
    for (const [tag, bucket] of index.byTag) {
      if (read(bucket)) needs.tags.add(tag);
    }
    // A rule kept by a class, an id or an attribute is asked of what has it,
    // whoever is around, and what it names of an ancestor is looked for all
    // the same, since a rule whose names were not found is passed over
    // (`shapeStyles`' `live`): `.scope .st0` gave its fill to the first
    // `.st0` it matched, which is what noted the names, and to no other.
    for (const buckets of [index.byId, index.byClass, index.byAttr]) {
      for (const bucket of buckets.values()) read(bucket);
    }
    read(index.rootRules);
    return needs;
  }

  /**
   * Whether the pointer's move from `was` to where it is changed which
   * rules match `el`, or its `::before`, `::after` or another of its
   * pseudo-elements: the rules that test `:hover` asked under both, and
   * nothing else, since no other rule's answer is the pointer's. An element
   * they answer the same for, under a parent whose style is what it was, has
   * the style it had — which is most of what a move reaches: the rows of a
   * hovered table body, what is in a hovered card. The focus's move from
   * `wasFocus` likewise, the rules that test it asked under both.
   */
  pointerChanged(
    el: Element,
    was: PointerState,
    wasFocus: FocusState = this._focus,
  ): boolean {
    const now = this._pointer;
    const nowFocus = this._focus;
    const after = this._pointerAnswers(el);
    this._pointer = was;
    this._focus = wasFocus;
    const before = this._pointerAnswers(el);
    this._pointer = now;
    this._focus = nowFocus;
    return before !== after;
  }

  /** The ids of the rules testing the pointer or the focus that match
   *  `el` as things stand, the element's and each pseudo-element's. */
  private _pointerAnswers(el: Element): string {
    let answers = '';
    const ask = (index: RuleIndex, name: string): void => {
      const pointer = index.pointer;
      if (!pointer || !pointer.reaches(el)) return;
      const matched: number[] = [];
      this._matchInto(pointer, el, null, matched);
      if (matched.length) answers += `${name}${matched.join(',')};`;
    };
    ask(this._index, '');
    for (const which of POINTER_PSEUDO_ELEMENTS)
      ask(this._pseudo[which], which);
    return answers;
  }

  /** The rules of `index` that match `el`, pushed onto `out` as candidates,
   *  and their ids onto `matched` in the order they were tried. */
  private _matchInto(
    index: RuleIndex,
    el: Element,
    out: Candidate[] | null,
    matched?: number[],
    /** The rules to try, where some are known not to match without it. */
    live?: (indexed: IndexedRule) => boolean,
    /** Whether `el` is matched where a `<use>` draws a copy of it
     *  (`_copyTop`). */
    inCopy = false,
    /** Whether a rule matches whatever its media say (`crossed`). */
    anyMedia = false,
  ): void {
    // A media query's width is CSS pixels; the viewport is kept in device.
    const width = this.viewportWidth / this.scale;
    const height = this.viewportHeight / this.scale;
    // the rules of the tree the element is in, and the user agent's
    const scoped = this._scoped;
    const tree = scoped ? this._treeInfo(el) : this._docInfo;
    const scope = tree.rules.id;

    // the asked names above the element (`_namesAbove`), worked out where a
    // rule first asks for them, and again after one notes a name
    let above: ReadonlySet<string> = NO_NAMES;
    let aboveGen = -1;
    const hasAncestors = (needs: readonly string[]): boolean => {
      if (aboveGen !== this._askedGen) {
        const parent = elementParent(el);
        above = parent ? this._namesAbove(parent) : NO_NAMES;
        aboveGen = this._askedGen;
      }
      for (const name of needs) if (!above.has(name)) return false;
      return true;
    };
    // the user agent's rules are for what it knows: in an XML document a
    // `<div>` in no namespace is an inline box like any name nobody knows,
    // and so, in any document, is a `<button>` a script made in a namespace
    // none of its languages is (WPT's css-ui/appearance-auto-non-html-
    // namespace-001), which the HTML sheet's rules framed as a button. Not
    // one in no namespace, a WebVTT cue's objects among them, which the
    // user agent's `::cue` rules style (WebVTT 8.2.1)
    const unknown =
      (this.xml || !!(el as Element).namespace) && tagOf(el) === '';
    const consider = (bucket: IndexedRule[] | undefined): void => {
      if (!bucket) return;
      for (const indexed of bucket) {
        if (scoped && indexed.scope !== scope && indexed.scope !== UA_SCOPE) {
          continue;
        }
        if (unknown && indexed.rule.order < 0) continue;
        if (live !== undefined && !live(indexed)) continue;
        const rule = indexed.rule;
        if (
          !anyMedia &&
          !mediaMatches(
            rule.media,
            width,
            this.preferredScheme,
            height,
            this.scale,
            this.reader,
            this.scripting,
            this.screen,
            this.display,
          )
        ) {
          continue;
        }
        // (its container queries are asked last, below: only of an element
        // the selector is the element's, since each is a read of a container
        // the layout after has to measure, `containersMoved`)
        // filed under the class or the id that is all it asks
        if (indexed.keyOnly && !inCopy) {
          if (indexed.host !== null && !indexed.host(tree.root!.host)) {
            continue;
          }
          if (
            rule.containers !== undefined &&
            !anyMedia &&
            !this._containersHold(rule.containers, el, index.self)
          ) {
            continue;
          }
          matched?.push(indexed.id);
          if (out === null) continue;
          const origin = rule.order < 0 ? Origin.UserAgent : Origin.Author;
          pushRule(out, rule, origin, tree.depth, tree.root);
          continue;
        }
        // naming an ancestor no ancestor of the element is: not its, with
        // no walk up the tree to say so
        if (!inCopy) {
          const needs = this._needsOf(indexed);
          if (needs.length && !hasAncestors(needs)) continue;
        }
        let match: ((el: Element) => boolean) | null;
        if (inCopy) {
          if (!indexed.inCopyCompiled) {
            indexed.inCopyCompiled = true;
            try {
              // what it finds above an element depends on which copy it is
              // in, so none of it is kept
              indexed.inCopy = compileRule(
                rule,
                this._copyAdapter,
                this._pseudos,
                false,
                this._nameCase,
                this._scopeTrees,
              );
            } catch {
              indexed.inCopy = null;
            }
          }
          match = indexed.inCopy;
        } else {
          if (!indexed.compiled) {
            indexed.compiled = true;
            try {
              indexed.match = compileRule(
                rule,
                this._adapter,
                this._pseudos,
                true,
                this._nameCase,
                this._scopeTrees,
              );
            } catch {
              // A selector this matcher does not know (`::-moz-…`, a CSS4
              // form it has not learnt) drops out of the cascade rather than
              // out of the render.
              indexed.match = null;
            }
          }
          match = indexed.match;
        }
        if (!match || !match(el)) continue;
        const proximity = rule.scope ? SCOPE_PROXIMITY : Infinity;
        if (indexed.host !== null && !indexed.host(tree.root!.host)) continue;
        if (
          rule.containers !== undefined &&
          !anyMedia &&
          !this._containersHold(rule.containers, el, index.self)
        ) {
          continue;
        }
        matched?.push(indexed.id);
        if (out === null) continue;
        const origin = rule.order < 0 ? Origin.UserAgent : Origin.Author;
        pushRule(out, rule, origin, tree.depth, tree.root, proximity);
      }
    };

    const id = attr(el, 'id');
    if (id) consider(index.byId.get(index.key(id)));
    const className = classOf(el);
    if (className) {
      for (const name of className.split(CLASS_SPACE)) {
        if (name) consider(index.byClass.get(index.key(name)));
      }
    }
    consider(index.byTag.get(bucketTag(el)));
    if (index.byAttr.size) {
      const attribs = el.attribs;
      for (const name in attribs) {
        const bucket = index.byAttr.get(name);
        if (bucket) consider(bucket);
        else {
          const lower = name.toLowerCase();
          if (lower !== name) consider(index.byAttr.get(lower));
        }
      }
    }
    if (index.rootRules.length && (inCopy || !elementParent(el))) {
      consider(index.rootRules);
    }
    consider(index.universal);
  }

  /** Whether what the rules set of `props` for an element in a link, or of
   *  one, is otherwise where the link is visited: whether it is or not, so
   *  that the answer says nothing of where the user has been. */
  visitedSets(el: Element, props: readonly string[]): boolean {
    const link = this._nearestLink(el);
    if (!link) return false;
    const won = (): string => {
      const { normal, important } = this.declarationsOf(el);
      const values: Record<string, string> = {};
      for (const d of [...normal, ...important]) {
        if (props.includes(d.prop)) values[d.prop] = d.value;
      }
      return props.map((name) => values[name] ?? '').join('\n');
    };
    const plain = won();
    this._visitedMode = true;
    this._visitedFor = link;
    try {
      return won() !== plain;
    } finally {
      this._visitedMode = false;
      this._visitedFor = null;
    }
  }

  /** The declarations that reach an element, in cascade order, its
   *  `!important` ones apart and after: what SVG's properties are read from
   *  as a page asks for one (`svg-properties.ts`), which no computed style
   *  keeps. */
  declarationsOf(el: Element): {
    normal: Declaration[];
    important: Declaration[];
  } {
    const normal: Declaration[] = [];
    const important: Declaration[] = [];
    for (const c of this._candidates(el)) {
      const list = c.only >= 0 ? [c.declarations[c.only]] : c.declarations;
      for (const d of list) {
        if (d.prop === 'all' || d.prop.startsWith('--')) continue;
        (d.important ? important : normal).push(d);
      }
    }
    return { normal, important };
  }

  /** Every rule and hint that applies to `el`, in cascade order — and, into
   *  `matched` when it is passed, the ids of the rules, in the order they
   *  were tried. */
  /**
   * A select whose author `appearance` is `base-select` takes its base
   * look (CSS UI 4, customizable select), as Chromium's sheet has it
   * through `-internal-auto-base()`: the base values over the UA sheet's
   * own, and under every author's, pushed as the UA's of the greatest
   * specificity. Noted in `BASE_SELECTS` for its options' rules. A
   * drop-down whose `::picker(select)` is not at `base-select` too has its
   * button drawn so all the same, as Chrome draws it over a menu of its
   * own; the picker here is the document's either way, which of the two it
   * is noted in `BASE_PICKERS`, since a picker shuts as it turns from one
   * to the other.
   */
  private _baseSelect(
    el: Element,
    out: Candidate[],
    tree: { depth: number; root: ShadowRoot | null },
  ): void {
    const dropDown = isDropDown(el);
    if (
      tagOf(el) !== 'select' ||
      // no widget here takes many from a menu, so the document draws one
      // that does, whatever its `appearance`
      !(authorBaseSelect(out) || (dropDown && isMultiple(el)))
    ) {
      BASE_SELECTS.delete(el);
      BASE_PICKERS.delete(el);
      return;
    }
    BASE_SELECTS.add(el);
    if (dropDown && authorBaseSelect(this._partCandidates(el, 'picker'))) {
      BASE_PICKERS.add(el);
    } else BASE_PICKERS.delete(el);
    pushRule(
      out,
      baseRule(
        dropDown
          ? BASE_DROPDOWN_DECLARATIONS[
              isDisabled(el)
                ? 'disabled'
                : this._pointer.active.has(el)
                  ? 'active'
                  : this._pointer.hovered.has(el)
                    ? 'hovered'
                    : 'rest'
            ]
          : baseSelectDeclarations(el),
      ),
      Origin.UserAgent,
      tree.depth,
      tree.root,
    );
    if (authorAppearance(out) === 'base') {
      pushRule(
        out,
        baseRule(BASE_CURSOR[isDisabled(el) ? 'disabled' : 'enabled']),
        Origin.UserAgent,
        tree.depth,
        tree.root,
      );
    }
  }

  private _candidates(el: Element, matched?: number[]): Candidate[] {
    const out: Candidate[] = [];
    this._matchInto(this._index, el, out, matched);
    const tree = this._scoped ? this._treeInfo(el) : this._docInfo;
    if (this._scoped) this._scopedInto(el, '', out, matched);
    // a MathML element's own, under every rule of the HTML sheet's
    const math = mathmlUserAgent(el);
    if (math) {
      pushRule(
        out,
        {
          declarations: math,
          layer: null,
          specificity: 0,
          order: MATHML_ORDER,
        } as unknown as StyleRule,
        Origin.UserAgent,
        tree.depth,
        tree.root,
      );
    }

    const hints = presentationHints(
      el,
      this.dimensionSource,
      this.frameElement,
      this.hintUrl,
    );
    if (
      !this.directionHinted &&
      autoDirected(el, tagOf(el), attr(el, 'dir')?.toLowerCase())
    ) {
      this.directionHinted = true;
    }
    // the page's colour schemes are its root's where no rule sets them —
    // the scheme it is drawn in, and not its computed `color-scheme`, which
    // stays `normal` (CSS Color Adjust 1, 3), as `getComputedStyle` reads it
    if (
      this.pageColorScheme &&
      el.name === 'html' &&
      tree.root === null &&
      !(el.parent && isTag(el.parent as Element))
    ) {
      const scheme = usedColorScheme(
        this.pageColorScheme,
        this.preferredScheme,
        this.initial.colorScheme,
      );
      hints.push({
        prop: 'color-scheme',
        value: this.pageColorScheme,
        important: false,
        ...(scheme && { computed: { colorScheme: scheme } }),
      });
    }
    if (hints.length) {
      out.push({
        origin: Origin.Presentation,
        context: tree.depth,
        tree: tree.root,
        layer: null,
        specificity: 0,
        order: 0,
        declarations: hints,
        only: -1,
      });
    }

    const inline = attr(el, 'style');
    if (inline && (!this.styleGate || this.styleGate.attribute(el, inline))) {
      const declarations = parseDeclarations(inline);
      const base = this.urlBase;
      if (base !== null) {
        // but a custom property's, which is a value as written (CSS
        // Variables 1, 2.4)
        for (const d of declarations) {
          if (!d.custom) d.value = absoluteUrls(d.value, base);
        }
      }
      if (!this._vars && usesVars(declarations)) this._vars = true;
      if (!this._lh && usesLh(declarations)) this._lh = true;
      if (!this._reverts) this._reverts = usesRevert(declarations);
      if (!this._zoom && usesZoom(declarations)) this._zoom = true;
      if (!this._accents && setsAccent(declarations)) this._accents = true;
      if (!this._baseLooks && usesBaseLook(declarations)) {
        this._baseLooks = true;
      }
      if (!this.snaps && usesSnap(declarations)) this.snaps = true;
      if (!this.initialTargets && usesInitialTarget(declarations)) {
        this.initialTargets = true;
      }
      if (!this._writing && usesWritingMode(declarations)) {
        this._writing = true;
      }
      if (!this._direction) {
        this._direction = usesDirection(declarations);
      }
      pushInline(out, declarations, tree.depth, tree.root);
    }
    // a select's base look, over the UA sheet's (`baseSelectDeclarations`):
    // after the inline style, whose `appearance: base-select` counts as a
    // rule's does, as a page that sets it from a script needs
    if (el.name === 'select') this._baseSelect(el, out, tree);
    else if (this._baseLooks && CONTROL_TAGS.has(tagOf(el))) {
      // and any other control's base look, in the same place
      const look = baseLookOf(el);
      if (look && authorAppearance(out) === 'base') {
        pushRule(
          out,
          baseRule(baseLookDeclarations(look, isDisabled(el))),
          Origin.UserAgent,
          tree.depth,
          tree.root,
        );
      }
    }

    out.sort(byCascade);
    dropPaletteChrome(el, out);
    return out;
  }
}

/**
 * Takes the palette's control chrome (`PALETTE_CHROME`) out of an element's
 * candidates where the page styles the control (`stylesControl`), so what
 * shows through is the web's UA values the page was written against. `out`
 * is in cascade order, so the UA's candidates are the ones before the first
 * of any other origin.
 */
function dropPaletteChrome(el: Element, out: Candidate[]): void {
  let chrome = false;
  let i = 0;
  for (; i < out.length && out[i].origin === Origin.UserAgent; i += 1) {
    if (PALETTE_CHROME.has(out[i].declarations)) chrome = true;
  }
  if (!chrome || !(drawnByDocument(el) || stylesControl(el, out))) return;
  let kept = 0;
  for (const c of out) {
    if (c.origin === Origin.UserAgent && PALETTE_CHROME.has(c.declarations)) {
      continue;
    }
    out[kept++] = c;
  }
  out.length = kept;
}

/** Whether a control has no palette's look, and so no widget, the page's
 *  rules or none: a list box, and a colour well. The web's UA sheet draws
 *  it, as in a browser (`dropPaletteChrome`). */
function drawnByDocument(el: Element): boolean {
  if (isListBox(el)) return true;
  return (
    tagOf(el) === 'input' &&
    (attr(el, 'type') ?? '').trim().toLowerCase() === 'color'
  );
}

/** Whether an element is a `<select>` drawn as a list box (HTML 15.5.17):
 *  one with `multiple`, or a size over one. */
function isListBox(el: Element): boolean {
  return tagOf(el) === 'select' && !isDropDown(el);
}

/**
 * A list box: a box the document draws its options in, one a row, which
 * scrolls across none of them and down what does not fit, as many rows tall
 * as its size says, four where it says none (HTML 15.5.17), wherever the
 * page leaves its height alone. A row is Blink's option: a line of its font
 * and a pixel under it, and no less than `1.2em`. It has no widget, and the
 * palette has no look for it (`dropPaletteChrome`): an unstyled one is the
 * web's, as in a browser. In a vertical writing mode its rows go across, and
 * it is as many wide and scrolls that way (WPT's css-writing-modes/forms).
 */
function settleListBox(
  el: Element,
  style: ComputedStyle,
  line: number,
  scale: number,
): void {
  // a base-select list box's are its base look's (`_baseSelect`)
  if (BASE_SELECTS.has(el)) return;
  const vertical = style.writingMode !== 'horizontal-tb';
  style.overflowX = vertical ? 'auto' : 'hidden';
  style.overflowY = vertical ? 'hidden' : 'auto';
  style.userSelect = 'none';
  if (
    vertical
      ? style.width !== 'auto' || style.widthKeyword || style.widthSize
      : style.height !== 'auto' || style.heightKeyword || style.heightSize
  ) {
    return;
  }
  // as tall as its rows, all of them, where it is sized by its content
  // (CSS Basic UI 4, 5.1): its `size` says nothing
  if (style.passive['field-sizing'] === 'content') return;
  // and as tall as its `contain-intrinsic-size` says under size
  // containment, which layout makes its content's height (`finishHeight`):
  // its rows are its height with no content, which the length takes the
  // place of, as Blink sizes a list box (CSS Sizing 4, 5.1). A table's box
  // takes no size containment, and keeps its rows.
  if (
    style.contain & CONTAIN_SIZE &&
    (vertical ? style.containIntrinsicWidth : style.containIntrinsicHeight) !==
      null &&
    !TABLE_DISPLAYS.has(style.display)
  ) {
    return;
  }
  const size = parseInt(attr(el, 'size') ?? '', 10);
  const rows = size > 1 ? size : 4;
  const row = Math.max(line, style.fontSize * 1.2) + scale;
  let edges = 0;
  if (style.boxSizing === 'border-box') {
    const padding = (side: unknown) => (typeof side === 'number' ? side : 0);
    edges = vertical
      ? style.borderLeftWidth +
        style.borderRightWidth +
        padding(style.paddingLeft) +
        padding(style.paddingRight)
      : style.borderTopWidth +
        style.borderBottomWidth +
        padding(style.paddingTop) +
        padding(style.paddingBottom);
  }
  style[vertical ? 'width' : 'height'] = rows * row + edges;
}

/** The displays whose box takes no size containment (`containmentApplies`):
 *  a table's and its inner parts'. */
const TABLE_DISPLAYS: ReadonlySet<string> = new Set([
  'table',
  'inline-table',
  'table-row',
  'table-row-group',
  'table-header-group',
  'table-footer-group',
  'table-column',
  'table-column-group',
  'table-cell',
]);

/** A box with no padding and no border, as a native look resets them. */
function noEdges(style: ComputedStyle): void {
  style.paddingTop = 0;
  style.paddingRight = 0;
  style.paddingBottom = 0;
  style.paddingLeft = 0;
  style.borderTopWidth = 0;
  style.borderRightWidth = 0;
  style.borderBottomWidth = 0;
  style.borderLeftWidth = 0;
  style.borderTopStyle = 'none';
  style.borderRightStyle = 'none';
  style.borderBottomStyle = 'none';
  style.borderLeftStyle = 'none';
}

/** The elements `display: contents` computes to `none` on (CSS Display 3,
 *  Appendix B, "unusual elements"): HTML's replaced elements, its form
 *  controls that are no button, and its breaks. A `<button>`, a
 *  `<details>`, a `<fieldset>` and a `<legend>` are not among them. */
const CONTENTS_IS_NONE = new Set([
  'br',
  'wbr',
  'meter',
  'progress',
  'canvas',
  'embed',
  'object',
  'audio',
  'iframe',
  'img',
  'video',
  'frame',
  'frameset',
  'input',
  'textarea',
  'select',
]);

/** The elements whose look is a control's own until the page styles it
 *  (`stylesControl`): the fields a widget is mounted for, a button and a
 *  gauge. */
const CONTROL_TAGS = new Set([
  'input',
  'textarea',
  'select',
  'button',
  'meter',
  'progress',
]);

/** The controls the palette's chrome is for (`chromeText`). */
const PALETTE_TAGS = new Set(['input', 'textarea', 'select', 'button']);

/** What the palette's chrome sets (`chromeText`) and a page's value for
 *  which takes a control's look off, which a page reads the web's values of
 *  (`styleAsRead`). Its padding is not one, and reads as laid out: a page
 *  that writes it back, as one that copies a style does, keeps the control
 *  as it was drawn. */
const PALETTE_FIELDS = [
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderTopStyle',
  'borderRightStyle',
  'borderBottomStyle',
  'borderLeftStyle',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderTopColorSource',
  'borderRightColorSource',
  'borderBottomColorSource',
  'borderLeftColorSource',
  'borderRadius',
  'borderRadiusY',
  'backgroundColor',
  'backgroundColorSource',
] as const satisfies readonly (keyof ComputedStyle)[];

/** `styleAsRead`'s answers, by the style they were read from. */
const READ_STYLES = new WeakMap<ComputedStyle, ComputedStyle>();

/**
 * Whether the page takes a control's native look away: an author's value
 * for one of the appearance-disabling properties (CSS UI 4, 7.2.1), or an
 * `appearance` of `none`. Who declared them decides, not what to. Every
 * author-origin declaration is cascaded, `revert` rolling back what came
 * before it, and any value left counts: `border: none; background:
 * transparent` takes the look off as a red border does, and so does a page
 * writing back the value `getComputedStyle` read. Blink
 * (`LayoutTheme::IsControlStyled`), Gecko and WebKit do the same. The
 * palette's chrome goes on this answer (`dropPaletteChrome`), and the
 * document draws a field on it (`ComputedStyle.styledControl`). An
 * animation's values are not the page's declarations, and do not count.
 *
 * `menulist-button` is a drop-down `<select>`'s devolved look by name: its
 * arrow on a box the page draws, whether or not the page set anything on
 * the box. To every other control it is `auto`.
 */
function stylesControl(el: Element, candidates: readonly Candidate[]): boolean {
  // what the author's declarations leave of each property, with the
  // candidates that set it: a `revert-layer` takes back only its own layer's
  let left: Map<string, Candidate[]> | null = null;
  let appearance = '';
  for (const c of candidates) {
    if (fromUserAgent(c.origin) || c.origin === Origin.Animation) {
      continue;
    }
    for (const d of pick(c)) {
      const value = d.value.trim().toLowerCase();
      const back =
        value === 'revert' ||
        value === 'revert-layer' ||
        value === 'revert-rule';
      if (APPEARANCE_NAMES.has(d.prop)) {
        // by the value that wins: `appearance: none; appearance: auto` keeps
        // the control's look, as a reset a page takes back does
        if (back) appearance = '';
        else if (APPEARANCE_KEYWORDS.has(value)) appearance = value;
        continue;
      }
      // every one of them, and `appearance` back to its initial `none`
      if (d.prop === 'all') appearance = back ? '' : 'none';
      const names = d.prop === 'all' ? EVERY_DISABLING : DISABLING.get(d.prop);
      if (!names) continue;
      left ??= new Map();
      for (const name of names) {
        const under = left.get(name);
        if (value === 'revert') left.delete(name);
        else if (!back) {
          if (under) under.push(c);
          else left.set(name, [c]);
        } else if (under) {
          const kept = under.filter(
            (o) => o.origin !== c.origin || compareLayers(o.layer, c.layer),
          );
          if (kept.length) left.set(name, kept);
          else left.delete(name);
        }
      }
    }
  }
  if (left?.size) return true;
  return (
    appearance === 'none' ||
    appearance === 'base' ||
    (appearance === 'menulist-button' && isDropDown(el))
  );
}

/** `appearance`, under each name a page writes it. */
const APPEARANCE_NAMES = new Set([
  'appearance',
  '-webkit-appearance',
  '-moz-appearance',
]);

/**
 * Each name a declaration can set an appearance-disabling property under
 * (CSS UI 4, 7.2.1) and what it sets: the listed names, their shorthands
 * and the prefixed names pages write beside them. `background-repeat`,
 * `background-blend-mode`, `border-spacing` and `border-collapse` are not
 * on the list. A logical side stands for the side it is on a horizontal
 * line, which is enough to tell whether an author's value is left: it
 * matters only to a `revert` of a side another name set.
 */
const DISABLING = disablingProperties();

/** Every property `DISABLING` stands for, as `all` sets them. */
const EVERY_DISABLING = [...new Set([...DISABLING.values()].flat())];

function disablingProperties(): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  const background = [
    'color',
    'image',
    'attachment',
    'position',
    'clip',
    'origin',
    'size',
  ].map((part) => `background-${part}`);
  for (const name of background) out.set(name, [name]);
  out.set('background', background);
  out.set('background-position-x', ['background-position']);
  out.set('background-position-y', ['background-position']);
  out.set('-webkit-background-clip', ['background-clip']);
  out.set('-webkit-background-origin', ['background-origin']);
  out.set('-webkit-background-size', ['background-size']);

  const image = ['source', 'slice', 'width', 'outset', 'repeat'].map(
    (part) => `border-image-${part}`,
  );
  for (const name of image) out.set(name, [name]);
  out.set('border-image', image);
  out.set('-webkit-border-image', image);

  const parts = ['color', 'style', 'width'];
  const named = (side: string) => parts.map((p) => `border-${side}-${p}`);
  const sides: Record<string, string> = {
    top: 'top',
    right: 'right',
    bottom: 'bottom',
    left: 'left',
    'block-start': 'top',
    'block-end': 'bottom',
    'inline-start': 'left',
    'inline-end': 'right',
  };
  for (const [side, on] of Object.entries(sides)) {
    const edges = named(on);
    out.set(`border-${side}`, edges);
    parts.forEach((p, i) => out.set(`border-${side}-${p}`, [edges[i]]));
  }
  const spans: Record<string, readonly string[]> = {
    block: ['top', 'bottom'],
    inline: ['left', 'right'],
  };
  for (const [span, around] of Object.entries(spans)) {
    out.set(`border-${span}`, around.flatMap(named));
    parts.forEach((p, i) =>
      out.set(
        `border-${span}-${p}`,
        around.map((side) => named(side)[i]),
      ),
    );
  }
  const physical = ['top', 'right', 'bottom', 'left'];
  parts.forEach((p, i) =>
    out.set(
      `border-${p}`,
      physical.map((side) => named(side)[i]),
    ),
  );
  // `border` sets the border image back as well
  out.set('border', [...physical.flatMap(named), ...image]);

  const corners: Record<string, string> = {
    'top-left': 'start-start',
    'top-right': 'start-end',
    'bottom-right': 'end-end',
    'bottom-left': 'end-start',
  };
  for (const [corner, logical] of Object.entries(corners)) {
    const name = `border-${corner}-radius`;
    out.set(name, [name]);
    out.set(`border-${logical}-radius`, [name]);
  }
  const radii = Object.keys(corners).map((c) => `border-${c}-radius`);
  out.set('border-radius', radii);
  out.set('-webkit-border-radius', radii);
  return out;
}

/** The declarations that name an element's animations. */
const ANIMATION_NAMES = new Set([
  'animation',
  'animation-name',
  '-webkit-animation',
  '-webkit-animation-name',
]);

/** The declarations whose names are tree-scoped references, or define
 *  tree-scoped names, for anchor positioning and view transitions
 *  (`noteTree`). */
const TREE_SCOPED = new Set([
  'list-style-type',
  'list-style',
  'content',
  'scroll-timeline-name',
  'scroll-timeline',
  'view-timeline-name',
  'view-timeline',
  'animation-timeline',
  'view-transition-name',
  'view-transition-class',
  'view-transition-group',
  'anchor-name',
  'position-anchor',
  'anchor-scope',
  'position-try-fallbacks',
  'position-try',
  'top',
  'right',
  'bottom',
  'left',
  'inset',
  'inset-block',
  'inset-inline',
  'inset-block-start',
  'inset-block-end',
  'inset-inline-start',
  'inset-inline-end',
  'width',
  'height',
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'block-size',
  'inline-size',
  'min-block-size',
  'min-inline-size',
  'max-block-size',
  'max-inline-size',
]);

/** A keyword every property takes, which names nothing. */
const CSS_WIDE_NAME =
  /^\s*(?:inherit|initial|unset|revert|revert-layer|revert-rule)\s*$/i;

/** Note the tree of the rule a declaration came from beside what it set,
 *  where it names anchors or `@position-try` rules: what a name matches is
 *  a name of the same tree (CSS Anchor Positioning 1, 2.1). */
function noteTree(
  style: ComputedStyle,
  d: Declaration,
  tree: ShadowRoot | null,
): void {
  switch (d.prop) {
    case 'list-style-type':
    case 'list-style':
      // a keyword took the tree with the name, from where it took that
      if (!CSS_WIDE_NAME.test(d.value)) {
        // and a string, a `symbols()` and a style no rule may define are the
        // same from every tree
        style.listStyleTypeTree = counterStyleNameAllowed(style.listStyleType)
          ? tree
          : null;
      }
      return;
    case 'content':
      if (!CSS_WIDE_NAME.test(d.value)) {
        const counts =
          Array.isArray(style.content) &&
          style.content.some((item) => /^counters?$/.test(item.kind));
        style.contentTree = counts ? tree : null;
      }
      return;
    case 'scroll-timeline-name':
    case 'scroll-timeline':
      style.scrollTimelineNameTree = tree;
      return;
    case 'view-timeline-name':
    case 'view-timeline':
      style.viewTimelineNameTree = tree;
      return;
    case 'animation-timeline':
      style.animationTimelineTree = tree;
      return;
    case 'view-transition-name':
      if (style.viewTransitionName !== 'none') {
        style.viewTransitionNameTree = tree;
      }
      return;
    case 'view-transition-group':
      style.viewTransitionGroupTree = tree;
      return;
    case 'view-transition-class':
      style.viewTransitionClassTree = tree;
      return;
    case 'anchor-name':
      style.anchorNamesTree = tree;
      return;
    case 'position-anchor':
      style.positionAnchorTree = tree;
      return;
    case 'anchor-scope':
      style.anchorScopeTree = tree;
      return;
    case 'position-try-fallbacks':
    case 'position-try':
      style.positionTryTree = tree;
      return;
    default:
      if (readsAnchor(d.value)) style.anchorFunctionsTree = tree;
  }
}

/** The shadow tree whose rule named an element's animations, by its lists
 *  (`Cascade._cascadeStyle`): where their names are looked for first. The
 *  document's are in none. */
const ANIMATION_TREES = new WeakMap<Animations, ShadowRoot>();

/** The tree an element's animations' names are looked for in first
 *  (`Cascade.keyframes`): null for the document's. */
export function animationTree(animations: Animations): ShadowRoot | null {
  return ANIMATION_TREES.get(animations) ?? null;
}

/** An implied element's style as the root box's: its look, not its role —
 *  the root is still a block, in flow, and the initial containing block. */
function asRoot(style: ComputedStyle): ComputedStyle {
  style.display = 'block';
  style.position = 'static';
  style.float = 'none';
  return style;
}

/** `:heading` and `:heading()` (Selectors 5, 14.3), here and of a page's
 *  own query. css-select checks a function's arity against whether the
 *  pseudo-class has an argument, so one name cannot be both: a bare
 *  `:heading` is handed it as `:-rx-heading` (`headingBare`). */
export const HEADING_PSEUDOS = {
  '-rx-heading': (el: Element): boolean => headingLevel(el) > 0,
  heading: (el: Element, levels?: string | null): boolean => {
    const level = headingLevel(el);
    return (
      level > 0 &&
      (levels ?? '').split(',').some((one) => Number(one.trim()) === level)
    );
  },
};

/** A selector with each bare `:heading` written `:-rx-heading`, outside a
 *  string and an attribute selector's brackets; as it was where it has
 *  none, which is nearly every selector. */
export function headingBare(selector: string): string {
  if (!/:heading/i.test(selector)) return selector;
  let out = '';
  let quote = '';
  let brackets = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (quote) {
      if (c === '\\') {
        out += c + (selector[++i] ?? '');
        continue;
      }
      if (c === quote) quote = '';
    } else if (c === '\\') {
      out += c + (selector[++i] ?? '');
      continue;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '[') {
      brackets++;
    } else if (c === ']') {
      brackets = Math.max(0, brackets - 1);
    } else if (
      c === ':' &&
      !brackets &&
      selector[i - 1] !== ':' &&
      /^heading(?![\w(\\-])/i.test(selector.slice(i + 1, i + 9 + 1))
    ) {
      out += ':-rx-heading';
      i += 'heading'.length;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * An element's heading level (HTML 4.3.6, "heading level"): an HTML `<hN>`'s
 * N, plus the `headingoffset` of it and of each element up its parents —
 * through a shadow root to its host, never through a slot — as far as the
 * first that has `headingreset`, whose own offset counts, at most 9. 0 for
 * what is no heading. A negative offset, or one no integer, adds nothing.
 */
export function headingLevel(el: Element): number {
  const name = el.name;
  const digit = name.charCodeAt(name.length - 1) - 48;
  if (digit < 1 || digit > 6) return 0;
  if (tagOf(el) !== `h${digit}` || namespaceOf(el) !== HTML_NAMESPACE) {
    return 0;
  }
  let level = digit;
  for (let at: Element | null = el; at && level < 9;) {
    const { headingoffset, headingreset } = at.attribs;
    if (
      (headingoffset !== undefined || headingreset !== undefined) &&
      namespaceOf(at) === HTML_NAMESPACE
    ) {
      if (headingoffset !== undefined) {
        const n = /^[\t\n\f\r ]*([+-]?\d+)/.exec(headingoffset);
        if (n && Number(n[1]) > 0) level += Number(n[1]);
      }
      if (headingreset !== undefined) break;
    }
    const parent: Element['parent'] = at.parent;
    at =
      parent instanceof ShadowRoot
        ? parent.host
        : parent && isTag(parent as Element)
          ? (parent as Element)
          : null;
  }
  return Math.min(level, 9);
}

/** What `qualifiedSelector` leaves for a matcher to ask, here and of a page's
 *  own query: an element's namespace, by the number it calls it. */
export const NAMESPACE_PSEUDOS = {
  '-rx-ns': (el: Element, id?: string | null): boolean =>
    namespaceOf(el) === namespaceAt(Number(id)),
};

/** Whether an element is in a document in quirks mode: what its tree is
 *  in, through the shadow trees it is in, is one. */
function inQuirksDocument(el: Element): boolean {
  const at = topThroughHosts(el);
  return isDocument(at) && isQuirksDocument(at);
}

/** The top of the tree an element is in, through the hosts of the shadow
 *  trees it is in: its document, where it is in one. */
function topThroughHosts(el: Element): AnyNode {
  let at: AnyNode = el;
  for (;;) {
    while (at.parent) at = at.parent;
    if (!(at instanceof ShadowRoot)) return at;
    at = at.host;
  }
}

/** `:root` is the `<html>` element: the one a browser implies around a
 *  fragment, whose style the root box takes (`rootStyle`), and never a
 *  fragment's top-level elements, which css-select would take for it.
 *
 *  `:focus` and its two kin are here as matching nothing, and each cascade
 *  answers them from where the focus is (`Cascade.setFocus`): no element
 *  of the document takes it itself — a control's widget does, beside it.
 *  css-select has none of the three and throws on them, which dropped
 *  every rule that named one, `:not(:focus)` among them: Wikipedia's skip
 *  link hides with `.mw-jump-link:not(:focus)`, and without it stood in
 *  the flow at the top of every page. */
const PSEUDOS = {
  ...CONTROL_PSEUDOS,
  ...TREE_PSEUDOS,
  ...HEADING_PSEUDOS,
  root: (el: Element) => {
    const parent = el.parent;
    if (parent && isTag(parent as Element)) return false;
    return (
      el.name === 'html' ||
      isXmlDocument(parent) ||
      (!!parent && isDocumentElementOf(el, parent))
    );
  },
  // the top of a shadow tree, where `:host > .x`'s `.x` is (`readHost`)
  '-rx-top': (el: Element) => el.parent instanceof ShadowRoot,
  // an element of a document in quirks mode, which the UA sheet's quirks
  // rules ask for (HTML 15.3.3, 15.3.7, 15.3.8, 15.3.10, 15.4.3)
  '-rx-quirks': (el: Element) => inQuirksDocument(el),
  // an element of no XML document: what the HTML parser can have made,
  // which the UA sheet's rules for a form in a table are about (HTML
  // 15.3.8, WPT's form-in-tables-xhtml)
  '-rx-html-document': (el: Element) => !isXmlDocument(topThroughHosts(el)),
  ...NAMESPACE_PSEUDOS,
  // a `::scroll-button()`'s state, by direction (`scrollButtonRules`)
  '-rx-scroll-button': (el: Element, arg?: string | null): boolean => {
    const [direction, state] = (arg ?? '').split(' ');
    if (state === 'hover' || state === 'active') {
      return scrollPartPointed(el, `scroll-button ${direction}`, state);
    }
    if (state === 'focus') return scrollButtonFocus(el, direction) !== null;
    if (state === 'focus-visible') {
      return scrollButtonFocus(el, direction) === true;
    }
    const enabled = scrollButtonEnabled(el, direction);
    return state === 'enabled' ? enabled : !enabled;
  },
  // a `::scroll-marker-group` one of whose markers has the focus, or that
  // the pointer is over
  '-rx-scroll-marker-group': (el: Element, arg?: string | null): boolean =>
    arg === 'hover' || arg === 'active'
      ? scrollPartPointed(el, 'scroll-marker-group', arg)
      : scrollMarkerGroupFocused(el),
  // a `::scroll-marker`'s state in its group (`splitPseudoElement`)
  '-rx-scroll-marker': (el: Element, arg?: string | null): boolean =>
    arg === 'hover' || arg === 'active'
      ? scrollPartPointed(el, 'scroll-marker', arg)
      : arg === 'focus' || arg === 'focus-within'
        ? scrollMarkerFocus(el) !== null
        : arg === 'focus-visible'
          ? scrollMarkerFocus(el) === true
          : scrollMarkerPseudoState(el) === arg,
  // the host, which nothing in its tree is: a `:host` this reads in a
  // compound of its own is the host's (`readHost`), and one inside a
  // function's list, `:not(:host)`, is nothing's
  host: (_el: Element) => false,
  // a slot something is assigned to, through the slots assigned to it —
  // white space included, as a text node is assigned like any other —
  // and not its own fallback (CSS Scoping 1, 3.2.3)
  'has-slotted': (el: Element) => el.name === 'slot' && hasSlotted(el),
  // a class name `classesBeyondAscii` read out of a selector, as code
  // points in hex
  '-rx-class': (el: Element, points: string | null): boolean => {
    const value = classOf(el);
    if (!value || !points) return false;
    const name = points
      .split(' ')
      .map((hex) => String.fromCodePoint(parseInt(hex, 16)))
      .join('');
    return value.split(CLASS_SPACE).includes(name);
  },
  // a custom element's to be that no definition has made one yet: a
  // page's scripts upgrade it (`isDefinedElement`)
  defined: (el: Element) => isDefinedElement(el),
  // `:nth-child()` and its three kin, without `of`, from where each
  // element is among its siblings, worked out once a parent and a tree
  // (`placeOf`, `nthKept`)
  '-rx-nth-child': (el: Element, arg: string | null) =>
    nthHolds(arg, el, 'index'),
  '-rx-nth-last-child': (el: Element, arg: string | null) =>
    nthHolds(arg, el, 'fromEnd'),
  '-rx-nth-of-type': (el: Element, arg: string | null) =>
    nthHolds(arg, el, 'ofType'),
  '-rx-nth-last-of-type': (el: Element, arg: string | null) =>
    nthHolds(arg, el, 'ofTypeFromEnd'),
  // a dialog in its document's top layer, which only a page's scripts put
  // one in (`isModal`), and the fullscreen element (Selectors 4, 9.5)
  modal: (el: Element) => isModal(el) || isFullscreen(el),
  // one, or one a transition holds in the top layer as it leaves as one:
  // what the UA sheet places as a modal dialog — a cascade's own, which
  // asks what drew it (`Cascade._modalPlaced`), and only `:modal` here
  '-rx-modal-placed': (el: Element) => isModal(el),
  // a select in its base look (`BASE_SELECTS`), whose options the UA
  // sheet styles as a customizable select's
  '-rx-base-select': (el: Element) => BASE_SELECTS.has(el),
  // and a drop-down one, a button and a picker
  '-rx-base-dropdown': (el: Element) => BASE_SELECTS.has(el) && isDropDown(el),
  '-rx-base-picker': (el: Element) => BASE_PICKERS.has(el),
  // an option or an optgroup of a customizable select, and not of a select
  // in one
  '-rx-base-option': (el: Element) => baseSelectOf(el) !== null,
  '-rx-option-selected': (el: Element) => optionChecked(el),
  // a popover a page's scripts showed (`isPopoverOpen`)
  'popover-open': (el: Element) => isPopoverOpen(el),
  'interest-source': (el: Element) => isInterestSource(el),
  'interest-target': (el: Element) => isInterestTarget(el),
  // what started the navigation going on (CSS Navigation 1,
  // `isNavigationSource`)
  'navigation-source': (el: Element) => isNavigationSource(el),
  // the root while a view transition is active, and of one of the types
  // named (CSS View Transitions 1, 3.3; 2, 3.3), which are case-sensitive
  'active-view-transition': (el: Element) => inActiveTransition(el),
  'active-view-transition-type': (el: Element, types: string | null) =>
    !!types &&
    inActiveTransition(
      el,
      types
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  // a media element muted, by its attribute or a page's script (`isMuted`)
  muted: (el: Element) => isMuted(el),
  'volume-locked': (_el: Element) => false,
  // a WebXR DOM overlay's root: no session here shows one
  'xr-overlay': (_el: Element) => false,
  // the document's fullscreen element (`isFullscreen`, Fullscreen 2, 4)
  fullscreen: (el: Element) => isFullscreen(el),
  // the document's Picture-in-Picture element (Picture-in-Picture, 4.4)
  'picture-in-picture': (el: Element) => isPictureInPicture(el),
  // a media element playing or paused, as its `paused` is (`isPaused`),
  // and seeking, buffering or stalled as the page's script engine loads
  // it (`hasMediaFlag`)
  playing: (el: Element) => isPaused(el) === false,
  paused: (el: Element) => isPaused(el) === true,
  seeking: (el: Element) => hasMediaFlag(el, 'seeking'),
  buffering: (el: Element) => hasMediaFlag(el, 'buffering'),
  stalled: (el: Element) => hasMediaFlag(el, 'stalled'),
  // a `<details>` or a `<dialog>` open, and one shut (Selectors 4, 14.1):
  // css-select has neither, and dropped every rule that named one — and a
  // `<select>` whose drop-down box is down or up, or a date input whose
  // calendar is (HTML 16.6.1), as its widget says (`isPickerOpen`)
  open: (el: Element) =>
    opens(el) ? el.attribs.open !== undefined : isPickerOpen(el),
  closed: (el: Element) =>
    opens(el)
      ? el.attribs.open === undefined
      : hasPicker(el) && !isPickerOpen(el),
  focus: (_el: Element) => false,
  'focus-visible': (_el: Element) => false,
  'focus-within': (_el: Element) => false,
  // a scroll marker the active one of its group, or before or after it in
  // the group's order (CSS Overflow 5, 3.1.7): what the element view
  // worked out of where its scroller is (`noteScrollMarkers`)
  'target-current': (el: Element) => scrollMarkerState(el) === 'current',
  'target-before': (el: Element) => scrollMarkerState(el) === 'before',
  'target-after': (el: Element) => scrollMarkerState(el) === 'after',
  // css-select has none, and threw on one, so `:not(:target)` matched
  // nothing; the element the URL's fragment names is the cascade's to say
  // (`setTarget`)
  target: (_el: Element) => false,
  // css-select's, but its ranges and tags lower-cased as ASCII has it, and
  // no other script (CSS 2.1 4.1.3): Unicode's took `:lang(\u212Al)`, a
  // Kelvin sign for the K, for `:lang(kl)`
  lang: (el: Element, code: string | null): boolean => matchesLang(el, code),
};

/** Whether an element opens and shuts by its `open` attribute: a
 *  `<details>` or a `<dialog>`. */
function opens(el: Element): boolean {
  return el.name === 'details' || el.name === 'dialog';
}

/** Whether an element's language is in one of `:lang()`'s ranges (CSS
 *  Selectors 4, 7.2): the cascade's and a page's query's alike. */
export function matchesLang(el: Element, code: string | null): boolean {
  const ranges = (code ?? '')
    .split(',')
    .map((range) => range.trim().replace(/^['"]|['"]$/g, ''))
    .filter((range) => range.length > 0)
    .map((range) => asciiLower(range).split('-'));
  const value = languageOf(el);
  if (!value) return ranges.some((range) => range[0] === '');
  const tag = asciiLower(value).split('-');
  return ranges.some((range) => langRangeMatches(tag, range));
}

/**
 * An element's language: the `lang` or `xml:lang` of the nearest element
 * from it up that says one, or with none saying, the document's, as its
 * `<meta http-equiv="content-language">` sets it — searched from the
 * document, where a fragment's `<meta>` is a sibling of what it covers —
 * or else as the response it came in says (`setResponseLanguage`).
 * '' where none does, or the nearest says ''.
 */
export function languageOf(el: Element): string {
  let root = el;
  for (let node: Element | null = el; node;) {
    const value = ownLanguage(node);
    if (value != null) return value;
    root = node;
    const parent: Element['parent'] = node.parent;
    // the top of a shadow tree is in its host's language (HTML 3.2.6.2)
    node =
      parent instanceof ShadowRoot
        ? parent.host
        : parent && isTag(parent as Element)
          ? (parent as Element)
          : null;
  }
  const top = root.parent ?? root;
  return pragmaLanguage(top) || (RESPONSE_LANGUAGE.get(top) ?? '');
}

/**
 * What an element itself says of its language (HTML 3.2.6.2): `lang` in
 * the XML namespace, which the HTML parser makes no attribute of, and else
 * a `lang` in no namespace on an HTML, SVG or MathML element. An `xml:lang`
 * the HTML parser read on an HTML element is a name and nothing more.
 */
function ownLanguage(node: Element): string | undefined {
  const xml = node.attribs['xml:lang'];
  if (xml !== undefined && attributeNamespaceOf(node, 'xml:lang') === XML_NS) {
    return xml;
  }
  const lang = node.attribs.lang;
  if (lang === undefined) return undefined;
  if (node.namespace === undefined) return lang;
  const ns = namespaceOf(node);
  return ns === HTML_NAMESPACE || ns === SVG_NS || ns === MATHML_NS
    ? lang
    : undefined;
}

/** Each document's language as the response it came in says it, by its
 *  `Content-Language` (`setResponseLanguage`). */
const RESPONSE_LANGUAGE = new WeakMap<object, string>();

/**
 * The language a document's response says it is in, its
 * `Content-Language` header, which HTML has as the language of an element
 * nothing else gives one: after a `lang`, an `xml:lang` and the
 * pragma-set default language (HTML 3.2.6.2). A header that names more
 * than one language, or two headers, which a network joins into one list,
 * names the first, as every engine reads it (WPT's the-lang-attribute-011),
 * where a `<meta>` that names more than one names none (`pragmaLanguage`).
 * Kept by the document node, the parent of its root element. Whether that
 * moved the document's language.
 */
export function setResponseLanguage(
  doc: object,
  headers: readonly (readonly [string, string])[] | undefined,
): boolean {
  const value = headers?.find(
    ([name]) => name.trim().toLowerCase() === 'content-language',
  )?.[1];
  const lang =
    value === undefined
      ? ''
      : value
          .split(',')[0]
          .trim()
          .split(/[\t\n\f\r ]/)[0];
  const before = RESPONSE_LANGUAGE.get(doc) ?? '';
  if (lang) RESPONSE_LANGUAGE.set(doc, lang);
  else RESPONSE_LANGUAGE.delete(doc);
  return lang !== before;
}

/**
 * A selector with each class name that has white space in it beyond
 * ASCII's — an em space, a no-break space — asked by `:-rx-class()`
 * instead: css-select refuses any `~=` word with `\s` in it, which takes
 * the class selector with it, though HTML splits a `class` at ASCII white
 * space alone and such a name is one class (Acid3's test 33,
 * `.f\2003g\3000h`). The name goes over as its code points in hex, so
 * nothing in it is read again as a selector. Asked only of a selector
 * with an escape or a character past ASCII in it.
 */
function classesBeyondAscii(selector: string): string {
  if (!/[\\\u0080-\uffff]/.test(selector)) return selector;
  return selector.replace(CLASS_TOKEN, (token, raw: string) => {
    const name = raw.replace(
      /\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^])/g,
      (_m, hex: string | undefined, char: string | undefined) => {
        if (!hex) return char!;
        // what CSS Syntax 3 (4.3.7) reads no code point as is U+FFFD
        const n = parseInt(hex, 16);
        return n && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff)
          ? String.fromCodePoint(n)
          : '\ufffd';
      },
    );
    if (!/\s/.test(name) || /[\t\n\f\r ]/.test(name)) return token;
    const points = Array.from(name, (c) => c.codePointAt(0)!.toString(16));
    return `:-rx-class(${points.join(' ')})`;
  });
}
/** A class selector, its name with any escapes in it. */
const CLASS_TOKEN =
  /\.((?:[A-Za-z0-9_-]|[^\x00-\x7f]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f0-9a-fA-F]))+)/g;

/**
 * A selector with its `[attr~=""]` made one that matches nothing: an empty
 * string is no word of a list, and such a selector represents nothing
 * (Selectors 3, 6.3.1) — which the matcher's `~=` is not told, taking the
 * empty word for one between two spaces, or at either end of none.
 */
function noEmptyWords(selector: string): string {
  if (!selector.includes('~=')) return selector;
  return selector.replace(
    /\[[^\]"']*~=\s*(?:""|'')\s*(?:[is]\s*)?\]/gi,
    ':not(*)',
  );
}

/**
 * A document's language as a `<meta http-equiv="content-language">` sets
 * it — HTML's pragma-set default language, the last such `<meta>`'s
 * `content` up to its first white space, and none where it lists more
 * than one — by the document's root element, found once while the tree
 * holds still (`treeGeneration`): a stream's next chunk may bring the
 * `<meta>`, and an application change its `content` and `refresh()`.
 */
function pragmaLanguage(root: { children: unknown[] }): string {
  const at = treeGeneration();
  const sets = pragmaSetCount();
  if (at !== pragmaLanguageAt || sets !== pragmaSetsAt) {
    PRAGMA_LANGUAGE = new WeakMap();
    pragmaLanguageAt = at;
    pragmaSetsAt = sets;
  }
  let lang = PRAGMA_LANGUAGE.get(root);
  if (lang !== undefined) return lang;
  lang = '';
  const stack: { children: unknown[] }[] = [root];
  while (stack.length) {
    const node = stack.pop()! as Element;
    if (
      isTag(node) &&
      node.name === 'meta' &&
      node.attribs['http-equiv']?.trim().toLowerCase() === 'content-language'
    ) {
      const content = node.attribs.content;
      if (content !== undefined && !content.includes(',')) {
        const candidate = content.trim().split(/[\t\n\f\r ]/)[0];
        if (candidate) lang = candidate;
      }
    }
    // in document order: the last one pushed is taken first; and not into
    // a <template>, whose content is no part of the document
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      const child = node.children[i] as Element;
      if (isTag(child) && !NON_RENDERED.has(child.name)) stack.push(child);
    }
  }
  // and what a `<meta>` set as it went in, which its going leaves set
  // (HTML 4.2.5.3, WPT's http-equiv-lang-removal)
  if (!lang) lang = pragmaSetLanguage(root) ?? '';
  PRAGMA_LANGUAGE.set(root, lang);
  return lang;
}

let PRAGMA_LANGUAGE = new WeakMap<object, string>();
let pragmaLanguageAt = -1;
let pragmaSetsAt = -1;

/**
 * The page's supported colour schemes: the content of the first `<meta
 * name="color-scheme">` in tree order that is a `color-scheme` value (HTML
 * 4.2.5.4), or null. One in the body counts, as in every engine (WPT's
 * meta-color-scheme-single-value-in-body), and one in a `<template>`,
 * whose content is no part of the document, does not.
 */
export function metaColorScheme(root: { children: unknown[] }): string | null {
  const stack: unknown[] = [];
  for (let i = root.children.length - 1; i >= 0; i -= 1) {
    stack.push(root.children[i]);
  }
  while (stack.length) {
    const el = stack.pop() as Element;
    if (!isTag(el) || NON_RENDERED.has(el.name)) continue;
    if (el.name === 'meta' && !isForeign(el)) {
      const name = el.attribs.name?.trim().toLowerCase();
      const content = el.attribs.content?.trim();
      if (name === 'color-scheme' && content && usedColorScheme(content)) {
        return content;
      }
      continue;
    }
    // in tree order: the first child is taken next
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      stack.push(el.children[i]);
    }
  }
  return null;
}

/** RFC 4647's extended filtering, of a tag's subtags by a range's, as
 *  css-select does it. */
function langRangeMatches(tag: string[], range: string[]): boolean {
  if (range[0] !== '*' && range[0] !== tag[0]) return false;
  let at = 1;
  for (let r = 1; r < range.length; r += 1) {
    if (range[r] === '*') continue;
    while (at < tag.length && tag[at] !== range[r]) {
      if (tag[at++].length <= 1) return false;
    }
    if (at >= tag.length) return false;
    at += 1;
  }
  return true;
}

/** Whether any of these declarations sets a custom property or reads one. */
function usesVars(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (d.custom || d.vars) return true;
  return false;
}

/** Whether any of the declarations has a length in `lh` or `rlh`. */
/** An `attr()` in a value (`IfEnvironment.attribute`). */
const ATTR_IN = /(?:^|[^\w-])attr\(/i;
const REVERT = /^\s*revert\s*$/i;
const REVERT_LAYER = /^\s*revert-layer\s*$/i;

/** A `revert-layer` or a `revert-rule` anywhere in a value. */
const REVERT_IN_FALLBACK = /(?<![\w-])revert-(?:layer|rule)(?![\w-])/i;
const REVERT_RULE = /^\s*revert-rule\s*$/i;

/**
 * An element's attribute of a name, for an `attr()`: HTML's names are its
 * lowercase ones. In a namespace, one the element holds as `prefix:name`
 * whose prefix an `xmlns:prefix` on it or around it binds to that
 * namespace (Namespaces in XML 1.0, 6.1), as an XHTML document read as
 * HTML keeps it; `xml` and `xlink` are bound where nothing declares them,
 * as HTML's parser binds them on its foreign elements.
 */
function attributeIn(
  el: Element | null,
  name: string,
  namespace?: string | null,
): string | undefined {
  const attribs = el?.attribs;
  if (!attribs) return undefined;
  // HTML's names are kept in ASCII's lower case, and XML's as written
  // (CSS Values 5, 7.7), and only an attribute in no namespace answers:
  // one `setAttributeNS` gave a namespace and no prefix is kept under its
  // bare name (`ATTRIBUTE_SPACES`)
  if (!namespace) {
    // an HTML element's is lowercased whatever the tree keeps, so
    // `attr(RESULT)` is no attribute `setAttributeNS` kept as `RESULT`
    // (WPT's attr-case-sensitivity-002); a drawing's keeps its case, its
    // `viewBox` among it
    const key =
      inXmlDocument(el!) ||
      (attribs[name] !== undefined && namespaceOf(el!) !== HTML_NAMESPACE)
        ? name
        : asciiLower(name);
    const value = attribs[key];
    return value !== undefined && ATTRIBUTE_SPACES.get(el!)?.get(key)
      ? undefined
      : value;
  }
  const local = name.toLowerCase();
  for (const key in attribs) {
    const colon = key.indexOf(':');
    if (colon <= 0 || key.slice(colon + 1).toLowerCase() !== local) continue;
    if (prefixBinding(el!, key.slice(0, colon)) === namespace) {
      return attribs[key];
    }
  }
  return undefined;
}

/** The namespace a prefix is bound to at an element, by the `xmlns:`
 *  attributes on it and its ancestors; undefined for none. */
function prefixBinding(el: Element, prefix: string): string | undefined {
  const declaration = `xmlns:${prefix}`;
  for (let at: Element | null = el; at;) {
    const bound =
      at.attribs[declaration] ?? at.attribs[declaration.toLowerCase()];
    if (bound !== undefined) return bound;
    const parent: Element['parent'] = at.parent;
    at = parent && isTag(parent) ? parent : null;
  }
  return BOUND_PREFIXES.get(prefix.toLowerCase());
}

const BOUND_PREFIXES = new Map([
  ['xml', 'http://www.w3.org/XML/1998/namespace'],
  ['xmlns', 'http://www.w3.org/2000/xmlns/'],
  ['xlink', 'http://www.w3.org/1999/xlink'],
]);

function usesSnap(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (d.prop === 'scroll-snap-type') return true;
  return false;
}

function usesInitialTarget(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) {
    if (d.prop === 'scroll-initial-target') return true;
  }
  return false;
}

function usesRevert(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (/revert/i.test(d.value)) return true;
  return false;
}

function usesLh(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (LH.test(d.value)) return true;
  return false;
}
const LH = /\d\.?r?lh\b/i;

function usesBaseLook(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) {
    if (APPEARANCE_NAMES.has(d.prop) && /^\s*(base\s*$|var\()/i.test(d.value)) {
      return true;
    }
  }
  return false;
}

function setsAccent(declarations: readonly Declaration[]): boolean {
  return declarations.some((d) => d.prop === 'accent-color');
}

function usesZoom(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (d.prop === 'zoom') return true;
  return false;
}

/** The names a writing mode is declared by, its prefixed ones among them,
 *  and the direction's, which a logical property maps by as well. */
const WRITING_PROPS = new Set([
  'writing-mode',
  '-webkit-writing-mode',
  '-ms-writing-mode',
  '-epub-writing-mode',
]);
const MAPPING_PROPS = new Set([...WRITING_PROPS, 'direction']);

function usesWritingMode(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (WRITING_PROPS.has(d.prop)) return true;
  return false;
}

function usesDirection(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (d.prop === 'direction') return true;
  return false;
}

/** Whether a rule's declarations set a direction, by the array. */
const DIRECTION_IN = new WeakMap<Declaration[], boolean>();

function declaresDirection(declarations: Declaration[]): boolean {
  let has = DIRECTION_IN.get(declarations);
  if (has === undefined) {
    has = usesDirection(declarations);
    DIRECTION_IN.set(declarations, has);
  }
  return has;
}

/** Whether a candidate declares `content`. */
function setsContent(c: Candidate): boolean {
  for (const d of pick(c)) if (d.prop === 'content') return true;
  return false;
}

/** Whether a rule's declarations set a custom property, by the array. */
const CUSTOM_IN = new WeakMap<Declaration[], boolean>();

/** A custom property set's declarations, by the set `_customFor` made of
 *  them, where a registered one among them computes: what
 *  `_computedCustom` makes it again from. */
const DECLARED = new WeakMap<
  CustomProps,
  {
    own: ReadonlyMap<string, string>;
    parent: CustomProps | null;
    env: IfEnvironment | null;
    tainted: ReadonlyMap<string, number> | null;
    reverts: ReadonlyMap<string, CustomReverts> | null;
  }
>();

/** The sets `_computedCustom` made of one, by what its values read of the
 *  element's units. */
const COMPUTED_SETS = new WeakMap<CustomProps, Map<string, CustomProps>>();

/** The properties that read the font or the line a unit is measured in,
 *  which a registered property holding the unit makes a cycle with. */
const UNIT_CYCLE_PROPS = new Set(['font-size', 'font', 'line-height']);
const FONT_CYCLE = /(?:\d|\.)(?:em|ex|cap|ch|ic|lh)(?![\w-])/i;
const FONT_CYCLE_ROOT = /(?:\d|\.)r?(?:em|ex|cap|ch|ic|lh)(?![\w-])/i;
const LINE_CYCLE = /(?:\d|\.)lh(?![\w-])/i;
const LINE_CYCLE_ROOT = /(?:\d|\.)r?lh(?![\w-])/i;
const VAR_NAMES = /var\(\s*(--[^\s,)]+)/g;

/** The registered properties a style's font or line made a cycle with
 *  (`_unitCycle`), which come to their initial values. */
const UNIT_CYCLES = new WeakMap<ComputedStyle, Map<string, Set<string>>>();

/** A unit or a function a registered value reads of the element alone: a
 *  container's size, its place among its siblings. */
const ELEMENT_UNITS =
  /\dcq(?:[whib]|min|max)\b|sibling-(?:index|count)\(|(?<![\w-])random(?:-item)?\(/i;

/** Whether a declaration of a drawing's element may read its font's size:
 *  one with a font-relative unit that is not the size itself. */
function readsFontSize(d: Declaration): boolean {
  return (
    d.prop !== 'font-size' &&
    d.prop !== 'font' &&
    d.prop !== 'font-family' &&
    /\d(?:em|ex|ch|cap|ic|lh)\b/i.test(d.value)
  );
}

/** A unit a registered value reads of the element's font, line height,
 *  root, viewport or writing mode. */
const FONT_UNITS =
  /[\d.](?:r?(?:em|ex|ch|ic|cap|lh)|[sld]?v(?:[whib]|min|max))\b/i;

/** Whether a candidate sets a custom property with an `inherit()` in it,
 *  which reads the parent's style (`_customFor`). */
function customInherits(c: Candidate): boolean {
  if (c.only >= 0) {
    const d = c.declarations[c.only];
    return !!d.custom && hasInherit(d.value);
  }
  let has = INHERIT_IN.get(c.declarations);
  if (has === undefined) {
    has = c.declarations.some((d) => !!d.custom && hasInherit(d.value));
    INHERIT_IN.set(c.declarations, has);
  }
  return has;
}

const INHERIT_IN = new WeakMap<Declaration[], boolean>();

/** The document's first element with an id, looked for from one of its
 *  elements: `shapeStyles`' answer where no index of them is handed in. */
function elementById(from: Element, id: string): Element | null {
  let top: Element['parent'] | Element = from;
  while (top.parent) top = top.parent;
  const stack = [...top.children].reverse();
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (node.type !== 'tag') continue;
    const el = node as Element;
    if (el.attribs.id === id) return el;
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      stack.push(el.children[i]);
    }
  }
  return null;
}

/**
 * Whether a drawing has a `var()` in a presentation attribute of a shape's
 * properties or in a `style`, or sets a custom property in a `style` —
 * in it, in what a `<use>` in it draws, or in what it names by a `url(#…)`
 * — for `shapeStyles` to read where no rule reaches the drawing. Only the
 * attributes by those names are looked at: a path's `d` may be thousands
 * of characters long, and is no declaration.
 */
export function drawingVars(
  root: Element,
  byId: (id: string) => Element | null,
): boolean {
  const stack: Element[] = [root];
  let targets: Set<Element> | null = null;
  for (let el = stack.pop(); el; el = stack.pop()) {
    if (attributeVars(el)) return true;
    if (el !== root && (presentedMotion(el) || clipsToShape(el))) return true;
    // the root's own custom properties are its box's already
    const style = el.attribs.style;
    if (
      el !== root &&
      style &&
      (INLINE_MOTION.test(style) ||
        INLINE_MASK.test(style) ||
        INLINE_FONT.test(style))
    ) {
      return true;
    }
    if (style && (hasVar(style) || (el !== root && style.includes('--')))) {
      return true;
    }
    const follow = (id: string | null): void => {
      const target = id === null ? null : byId(id);
      if (target && !(targets ??= new Set()).has(target)) {
        targets.add(target);
        stack.push(target);
      }
    };
    if (isUse(el)) follow(useHref(el));
    // and in what it names by a `url(#…)`, which `shapeStyles` styles too
    urlIds(el.name, el.attribs, follow);
    const children = el.children;
    for (let i = children.length - 1; i >= 0; i -= 1) {
      if (children[i].type === 'tag') stack.push(children[i] as Element);
    }
  }
  return false;
}

/** A `style` attribute that says how a drawing's element moves: what
 *  `SvgView` does not read, and `shapeStyles` does where it is set. */
/** A `clip-path` of a basic shape, in a `style` attribute or as the
 *  attribute itself: what `SvgView` does not cut to, and the drawing's
 *  cascade lays down (`drawingClipPath`). */
const CLIP_SHAPE_DECLARED =
  /(?:^|[;\s])clip-path\s*:\s*(?!\s*(?:url\(|none\b|inherit\b))[a-z-]+\(|(?:^|[;\s])clip-path\s*:\s*(?:fill|stroke|view|border|padding|content|margin)-box/i;
const CLIP_SHAPE_VALUE =
  /^(?:(?:fill|stroke|view|border|padding|content|margin)-box\s+)?(?:circle|ellipse|inset|rect|xywh|polygon|path|shape)\(/i;

/** Whether an element clips to a basic shape by its `style` or its
 *  `clip-path` attribute. */
function clipsToShape(el: Element): boolean {
  const style = el.attribs.style;
  if (style && CLIP_SHAPE_DECLARED.test(style)) return true;
  return shapeClipAttribute(el) !== undefined;
}

/** The `clip-path` attribute where it is a basic shape, its bare numbers
 *  lengths as a presentation attribute's are (`svgAttributeLengths`). */
function shapeClipAttribute(el: Element): string | undefined {
  const attr = el.attribs['clip-path']?.trim();
  return attr && CLIP_SHAPE_VALUE.test(attr)
    ? svgAttributeLengths(attr)
    : undefined;
}

/** A `font` in a `style` attribute, a shorthand `SvgView` reads no part of:
 *  a chart's `<g style="font: 10px sans-serif">` was set at 16px. */
const INLINE_FONT = /(?:^|[;\s])font\s*:/i;

/** What a drawing's element, or one in the copy a `<use>` makes, would
 *  inherit of a property: the nearest value around it, as the rules (`of`,
 *  and `copy.into` in the copy) or an attribute give it, and else the
 *  drawing's own. Null where none says. */
function aboveInDrawing(
  prop: string,
  el: Element,
  root: Element,
  of: ReadonlyMap<Element, ShapeStyle> | null,
  copy: {
    use: Element;
    target: Element;
    into: ReadonlyMap<Element, ShapeStyle> | null;
  } | null,
  ctx: ShapeContext,
  style: ComputedStyle,
): string | null {
  let inCopy = copy;
  let at: Element | null = el;
  while (at && at !== root) {
    if (inCopy && at === inCopy.target) {
      at = inCopy.use;
      inCopy = null;
    } else at = at.parent && isTag(at.parent) ? (at.parent as Element) : null;
    if (!at) break;
    const own = (inCopy ? inCopy.into : of)?.get(at)?.[prop];
    if (own !== undefined && own !== 'inherit') return own;
    if (own === 'inherit' || at === root) continue;
    const attribute = at.attribs[prop];
    const read = attribute && shapeValue(prop, attribute, ctx);
    if (read && read !== 'inherit') return read;
  }
  if (prop === 'color') return style.color;
  if (prop === 'font-size') {
    return String(style.fontSize / (ctx.units.scale || 1));
  }
  const attribute = root.attribs[prop];
  return (attribute && shapeValue(prop, attribute, ctx)) || null;
}

/** The motion of a drawing's element no rule moves, which a page's script
 *  animates. */
const UNMOVED: ShapeMotion = {
  animations: NO_ANIMATIONS,
  transform: null,
  origin: null,
  box: null,
};

const INLINE_MOTION =
  /(?:^|[;\s])(?:transform(?:-origin|-box)?|translate|rotate|scale|animation(?:-[a-z-]+)?|transition(?:-[a-z-]+)?|offset-(?:path|distance|rotate|anchor|position))\s*:/i;

/** A style's `animation-composition` as a list, from its passive record,
 *  empty where it is all `replace`. */
export function compositionsOf(
  style: ComputedStyle,
): readonly ('replace' | 'add' | 'accumulate')[] {
  const written = style.passive['animation-composition'];
  if (!written || written === 'replace') return [];
  return written.split(', ') as ('replace' | 'add' | 'accumulate')[];
}

/** A `font` or a `font-family` in a `style` attribute. */
const INLINE_FAMILY = /(?:^|[;\s])font(?:-family)?\s*:/i;

/** The family of the document's an element of a drawing may name: its
 *  `font-family` attribute as a declaration, or `'style'` for one its
 *  `style` does; null for neither. */
function webFamily(
  el: Element,
  families: FontFamilies | null,
): Declaration[] | 'style' | null {
  if (!families?.mayName) return null;
  const said = el.attribs['font-family'];
  if (said && !hasVar(said) && families.mayName(said)) {
    return parseDeclarations(`font-family:${said}`);
  }
  const style = el.attribs.style;
  return style && INLINE_FAMILY.test(style) && families.mayName(style)
    ? 'style'
    : null;
}

/** The geometry properties whose attributes every bare number of is a
 *  length. */
const SIZING_ATTRIBUTES = new Set([
  'x',
  'y',
  'width',
  'height',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
]);

/** An element's presentation attributes of a shape's properties that have
 *  a `var()` in them, as declarations to substitute, or null for none. One
 *  whose `var()` is no `var()` is invalid as it is parsed, and left out as
 *  an invalid declaration is. Kept by the element until an application
 *  says it changed the DOM (`mutationGeneration`): the parser sets an
 *  element's attributes once, and a `setAttribute` and a `refresh()` left
 *  a `fill="var(--brand)"` made `fill="#00f"` painting the brand colour. */
function attributeVars(el: Element): Declaration[] | null {
  const at = mutationGeneration();
  if (at !== attributeVarsAt) {
    ATTRIBUTE_VARS = new WeakMap();
    attributeVarsAt = at;
  }
  let found = ATTRIBUTE_VARS.get(el);
  if (found !== undefined) return found;
  found = null;
  const attribs = el.attribs;
  for (const name in attribs) {
    if (!isShapeProp(name) || !hasVar(attribs[name])) continue;
    for (const d of parseDeclarations(`${name}:${attribs[name]}`)) {
      if (d.prop === name && d.vars && !d.important) (found ??= []).push(d);
    }
  }
  ATTRIBUTE_VARS.set(el, found);
  return found;
}
let ATTRIBUTE_VARS = new WeakMap<Element, Declaration[] | null>();
let attributeVarsAt = -1;

/** The custom properties an element's `style` sets, in order, or null for
 *  none. */
function ownCustoms(el: Element): Map<string, string> | null {
  const style = el.attribs.style;
  if (!style || !style.includes('--')) return null;
  let out: Map<string, string> | null = null;
  for (const d of parseDeclarations(style)) {
    if (d.custom) (out ??= new Map()).set(d.prop, d.value);
  }
  return out;
}

/** Whether declarations set a property a shape in a drawing has, but for
 *  geometry alone (`declaresGeometry`). */
function declaresShape(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) {
    if (GEOMETRY_OF[d.prop]) continue;
    if (isShapeProp(d.prop) || isShapeMotion(d.prop) || isShapeMask(d.prop)) {
      return true;
    }
  }
  return false;
}

/** Whether declarations set a custom property. */
function declaresCustom(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (d.custom) return true;
  return false;
}

/** Whether a declaration reads a custom property. */
function readsVars(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (d.vars) return true;
  return false;
}

/** Whether declarations set a geometry property (`GEOMETRY_OF`). */
function declaresGeometry(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) if (GEOMETRY_OF[d.prop]) return true;
  return false;
}

/** Whether declarations set one a drawing's root does not have from its
 *  box's style (`ROOT_BOX_PROPS`). */
function declaresRootShape(declarations: readonly Declaration[]): boolean {
  for (const d of declarations) {
    if (isShapeProp(d.prop) && !ROOT_BOX_PROPS.has(d.prop)) return true;
  }
  return false;
}

/** A `style` attribute's declarations of a shape's properties, as
 *  candidates: over every rule, and its `!important` ones over theirs —
 *  of the tree `context` deep, the drawing's. */
function pushInlineShapes(
  out: Candidate[],
  inline: string,
  context: number,
  tree: ShadowRoot | null,
): void {
  const declarations = parseDeclarations(inline).filter(
    (d) => isShapeProp(d.prop) || isShapeMotion(d.prop) || isShapeMask(d.prop),
  );
  pushInline(out, declarations, context, tree);
}

/** A `style` attribute's declarations as candidates, element-attached
 *  (CSS Cascade 5, 6.1): over every rule of its tree, and its
 *  `!important` ones over theirs. */
function pushInline(
  out: Candidate[],
  declarations: Declaration[],
  context: number,
  tree: ShadowRoot | null,
): void {
  const normal = declarations.filter((d) => !d.important);
  const important = declarations.filter((d) => d.important);
  if (normal.length) {
    out.push({
      origin: Origin.Inline,
      context,
      tree,
      layer: null,
      specificity: 0,
      order: 0,
      declarations: normal,
      only: -1,
    });
  }
  if (important.length) {
    out.push({
      origin: Origin.InlineImportant,
      context,
      tree,
      layer: null,
      specificity: 0,
      order: 0,
      declarations: important,
      only: -1,
    });
  }
}

function pick(c: Candidate): Declaration[] {
  return c.only < 0 ? c.declarations : [c.declarations[c.only]];
}

/** The level of the normal cascade a candidate's declarations are at, its
 *  `!important` ones with the normal ones of their layer: an origin, a
 *  tree, the `style` attribute apart, and a layer. */
function levelOf(c: Candidate): string {
  return `${normalOrigin(c.origin)}|${c.context}|${c.layer?.join('.') ?? ''}`;
}

/** The origin an `!important` candidate's normal declarations are at. */
function normalOrigin(origin: Origin): Origin {
  switch (origin) {
    case Origin.AuthorImportant:
      return Origin.Author;
    case Origin.InlineImportant:
      return Origin.Inline;
    case Origin.UserAgentImportant:
      return Origin.UserAgent;
    default:
      return origin;
  }
}

/**
 * The candidates in the layers under `of`'s, in their order, which its
 * `revert-layer` rolls back to (CSS Cascade 5, 7.3.6): as though nothing
 * were declared in its layer, and for an `!important` one nothing between
 * the layer's normal declarations and its `!important` ones either. So a
 * layer's `!important` declarations go with its normal ones, and what is
 * left is every layer whose normal declarations lose to these. The `style`
 * attribute, a position option and the animations are layers of their own
 * over the author's.
 */
function underLayer(candidates: readonly Candidate[], of: Candidate) {
  const origin = normalOrigin(of.origin);
  return candidates.filter((c) => {
    const other = normalOrigin(c.origin);
    if (other !== origin) {
      const by = IMPORTANCE[other] - IMPORTANCE[origin];
      if (by !== 0) return by < 0;
    }
    if (c.context !== of.context) return c.context > of.context;
    if (other !== origin) return other < origin;
    return compareLayers(c.layer, of.layer) < 0;
  });
}

/** A number for each candidate a `revert-rule` rolls back from, which keys
 *  the style it rolls back to (`Rolling.styles`). */
const CANDIDATE_IDS = new WeakMap<Candidate, number>();
let candidateCount = 0;
function candidateId(c: Candidate): number {
  let id = CANDIDATE_IDS.get(c);
  if (id === undefined) CANDIDATE_IDS.set(c, (id = candidateCount += 1));
  return id;
}

/** The custom properties the candidates before `of` set, its rule left out,
 *  which a `revert-rule` in it rolls back to: each `revert-rule` among them
 *  rolls back the same way, and a `revert-layer` to the layers under it. */
function customBefore(
  candidates: readonly Candidate[],
  of: Candidate,
  resets: ReadonlyMap<string, string | null> | null | undefined,
): Map<string, string> {
  const left: Candidate[] = [];
  for (const c of candidates) {
    if (c === of) break;
    if (c.declarations !== of.declarations) left.push(c);
  }
  const own = new Map<string, string>();
  if (resets) {
    for (const [name, initial] of resets) own.set(name, initial ?? 'initial');
  }
  for (const c of left) {
    let before: Map<string, string> | null = null;
    for (const d of pick(c)) {
      if (!d.custom) continue;
      let value: string | null | undefined = d.value;
      if (REVERT_RULE.test(d.value)) {
        before ??= customBefore(left, c, resets);
        value = before.get(d.prop);
      } else if (REVERT_LAYER.test(d.value)) {
        value = customUnder(d.prop, left, c) ?? undefined;
      }
      if (value === undefined || value === null) own.delete(d.prop);
      else own.set(d.prop, value);
    }
  }
  return own;
}

/** A custom property's value under the layer of `of`, whose `revert-layer`
 *  it is, or null where nothing under it declares one. */
function customUnder(
  prop: string,
  candidates: readonly Candidate[],
  of: Candidate,
): string | null {
  const under = underLayer(candidates, of);
  for (let i = under.length - 1; i >= 0; i -= 1) {
    const declared = pick(under[i]);
    for (let k = declared.length - 1; k >= 0; k -= 1) {
      const d = declared[k];
      if (!d.custom || d.prop !== prop) continue;
      return REVERT_LAYER.test(d.value)
        ? customUnder(prop, under, under[i])
        : d.value;
    }
  }
  return null;
}

/** Candidates in cascade order with what an element's animations leave
 *  among them: after every normal declaration and before the first
 *  `!important` one, a later animation after an earlier. */
/**
 * Position options with what transitions set on the element over them: each
 * field the style after its transitions has otherwise than the style they
 * ran from (`settled`), the transition origin being over the position
 * fallback origin (CSS Anchor Positioning 1, 4.2; CSS Cascade 5, 6.1).
 */
function transitionedOptions(
  options: readonly (ComputedStyle | null)[],
  settled: ComputedStyle,
  style: ComputedStyle,
): (ComputedStyle | null)[] {
  const fields: string[] = [];
  const from = settled as unknown as Record<string, unknown>;
  const to = style as unknown as Record<string, unknown>;
  for (const key of Object.keys(to)) {
    if (key !== 'positionTryStyles' && from[key] !== to[key]) {
      fields.push(key);
    }
  }
  if (!fields.length) return [...options];
  return options.map((option) => {
    if (!option) return option;
    const copy = copyStyle(option) as unknown as Record<string, unknown>;
    for (const key of fields) copy[key] = to[key];
    return copy as unknown as ComputedStyle;
  });
}

/** The inset sides an `anchor()` may stand for (`anchorInsets`). */
const ANCHOR_INSET_SIDES = new Set(['top', 'right', 'bottom', 'left']);

/** The fields an `anchor-size()` may stand for (`anchorSizes`). */
const ANCHOR_SIZE_FIELDS = new Set<string>(Object.keys(ANCHOR_SIZE_UNSET));

/** What `fields` of a style hold of `anchor()` and `anchor-size()`, as a
 *  patch an animated declaration carries (`_apply`): each field's, or null
 *  for one that holds none. */
function anchorsOf(
  fields: readonly string[],
  style: ComputedStyle,
): {
  anchorInsets?: Record<string, unknown>;
  anchorSizes?: Record<string, unknown>;
} {
  const out: {
    anchorInsets?: Record<string, unknown>;
    anchorSizes?: Record<string, unknown>;
  } = {};
  for (const key of fields) {
    if (ANCHOR_INSET_SIDES.has(key)) {
      (out.anchorInsets ??= {})[key] =
        style.anchorInsets?.[key as InsetSide] ?? null;
    }
    if (ANCHOR_SIZE_FIELDS.has(key)) {
      (out.anchorSizes ??= {})[key] =
        style.anchorSizes?.[key as AnchorSizeField] ?? null;
    }
  }
  return out;
}

/**
 * An animated inset's or size's `anchor()` and `anchor-size()`, `q` of the
 * way from `a` to `b` (`mixAnchored`): the fields each mixes, and the patch
 * of the style's anchors to carry — a mix where either end has one, and
 * none where neither does. Null where no field can hold one.
 */
function anchorPatch(
  fields: readonly string[],
  a: ComputedStyle,
  b: ComputedStyle,
  q: number,
  units: UnitContext,
): {
  mixed: Set<string>;
  patch: {
    anchorInsets?: Record<string, unknown>;
    anchorSizes?: Record<string, unknown>;
  };
} | null {
  let any = false;
  for (const key of fields) {
    if (ANCHOR_INSET_SIDES.has(key) || ANCHOR_SIZE_FIELDS.has(key)) {
      any = true;
      break;
    }
  }
  if (!any) return null;
  const mixed = new Set<string>();
  const patch = anchorsOf(fields, a);
  const from = patch;
  const to = anchorsOf(fields, b);
  const mixInto = (
    map: 'anchorInsets' | 'anchorSizes',
    key: string,
    field: string,
  ) => {
    const x = from[map]?.[key] ?? null;
    const y = to[map]?.[key] ?? null;
    if (x === null && y === null) return false;
    const ends = a as unknown as Record<string, unknown>;
    const other = b as unknown as Record<string, unknown>;
    const mix = mixAnchored(
      (x ?? ends[field]) as never,
      (y ?? other[field]) as never,
      q,
      units,
    );
    patch[map]![key] = mix ?? (q < 0.5 ? x : y);
    mixed.add(field);
    return true;
  };
  for (const key of fields) {
    // an inset's `anchor()` first, which wins over an `anchor-size()` in it
    if (ANCHOR_INSET_SIDES.has(key) && mixInto('anchorInsets', key, key)) {
      continue;
    }
    if (ANCHOR_SIZE_FIELDS.has(key)) mixInto('anchorSizes', key, key);
  }
  return { mixed, patch };
}

/** Anchors with a patch over them by key, a null taking a key out; null
 *  where none is left. */
function mergedAnchors<V>(
  was: Readonly<Partial<Record<string, V>>> | null,
  patch: Record<string, V | null>,
): Record<string, V> | null {
  const out: Record<string, V> = { ...(was as Record<string, V>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

/** `candidates` with a `@position-try` rule's declarations among them, at
 *  the position fallback origin, from the tree the rule is in. */
function withPositionTry(
  candidates: readonly Candidate[],
  declarations: Declaration[],
  tree: ShadowRoot | null,
): Candidate[] {
  let at = 0;
  while (
    at < candidates.length &&
    candidates[at].origin < Origin.PositionFallback
  ) {
    at += 1;
  }
  return [
    ...candidates.slice(0, at),
    {
      origin: Origin.PositionFallback,
      context: 0,
      tree,
      layer: null,
      specificity: 0,
      order: 0,
      declarations,
      only: -1,
    },
    ...candidates.slice(at),
  ];
}

function withAnimations(
  candidates: readonly Candidate[],
  frames: readonly Declaration[][],
  /** The tree the `@keyframes` of the first `within` of them are in, which
   *  what they name is looked for from (CSS Shadow 1, 3.5). */
  tree: ShadowRoot | null = null,
  within = Infinity,
): Candidate[] {
  let at = 0;
  while (at < candidates.length && candidates[at].origin < Origin.Animation) {
    at += 1;
  }
  return [
    ...candidates.slice(0, at),
    ...frames.map((declarations, order) => ({
      origin: Origin.Animation,
      context: 0,
      tree: order < within ? tree : null,
      layer: null,
      specificity: 0,
      order,
      declarations,
      only: -1,
    })),
    ...candidates.slice(at),
  ];
}

/** A rule's declarations as candidates, for an element of the tree
 *  `context` deep — the rule's tree, `tree` — at its origin, and its
 *  `!important` ones at theirs. */
function pushRule(
  out: Candidate[],
  rule: StyleRule,
  origin: Origin,
  context = 0,
  tree: ShadowRoot | null = null,
  proximity = Infinity,
): void {
  let hasImportant = false;
  for (const d of rule.declarations) {
    if (d.important) {
      hasImportant = true;
      break;
    }
  }
  if (!hasImportant) {
    out.push({
      origin,
      context,
      tree,
      layer: rule.layer,
      specificity: rule.specificity,
      order: rule.order,
      declarations: rule.declarations,
      only: -1,
      ...(proximity !== Infinity && { proximity }),
    });
    return;
  }
  // A rule with a mix contributes at two levels, so `!important` on one
  // declaration does not drag the rest of the block up with it.
  for (let i = 0; i < rule.declarations.length; i += 1) {
    const d = rule.declarations[i];
    out.push({
      origin: d.important
        ? origin === Origin.UserAgent
          ? Origin.UserAgentImportant
          : Origin.AuthorImportant
        : origin,
      context,
      tree,
      layer: rule.layer,
      specificity: rule.specificity,
      order: rule.order,
      declarations: rule.declarations,
      only: i,
      ...(proximity !== Infinity && { proximity }),
    });
  }
}

/**
 * Cascade order, the last declaration winning: by origin and importance,
 * then — between two of the same — by context, an outer tree's normal
 * declaration over an inner one's and an inner tree's `!important` one over
 * an outer one's (CSS Cascade 5, 6.1): a page's `my-card { color }` over
 * the card's own `:host { color }`, whatever their specificity, and its
 * `::part()` rules over the part's own tree's rules and its `style`. Then a
 * `style` attribute over its tree's rules; then layers, specificity and
 * order. The presentational hints are under every author rule, whatever
 * its tree — a host's `align` under its tree's `:host { text-align }`, as
 * Chrome has it. In a document with no shadow tree every context is 0, and
 * the order is the one by origin.
 */
function byCascade(a: Candidate, b: Candidate): number {
  if (a.origin !== b.origin) {
    const by = IMPORTANCE[a.origin] - IMPORTANCE[b.origin];
    if (by !== 0) return by;
  }
  if (a.context !== b.context) {
    return a.origin >= Origin.AuthorImportant
      ? a.context - b.context
      : b.context - a.context;
  }
  if (a.origin !== b.origin) return a.origin - b.origin;
  if (a.layer !== b.layer) {
    // a later layer wins over an earlier one whatever the specificity, and
    // for `!important` an earlier one does (CSS Cascade 5, 6.4)
    const by = compareLayers(a.layer, b.layer);
    if (by !== 0) return a.origin >= Origin.AuthorImportant ? -by : by;
  }
  if (a.specificity !== b.specificity) return a.specificity - b.specificity;
  // the nearer scope's root wins, after specificity (CSS Cascade 6, 6.2)
  if (a.proximity !== b.proximity) {
    const by = (b.proximity ?? Infinity) - (a.proximity ?? Infinity);
    if (by !== 0) return by;
  }
  return a.order - b.order;
}

/** Each origin's place by origin and importance alone: the user agent's;
 *  the presentational hints; the author's normal declarations, `style`
 *  attributes among them; a position option's (`PositionFallback`); the
 *  animations'; the author's `!important`; the user agent's `!important`.
 *  One for each `Origin`, in its order: an origin added there is added
 *  here, or every place after it is read one out. */
const IMPORTANCE: readonly number[] = [0, 1, 2, 2, 3, 4, 5, 5, 6];

/**
 * Which of two layers wins for a normal declaration: a later one over an
 * earlier one, and a rule in no layer over any, as a rule directly in a
 * layer is over the layers inside it.
 */
function compareLayers(
  a: readonly number[] | null,
  b: readonly number[] | null,
): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return b.length - a.length;
}

/**
 * The presentational attributes, as declarations. They sit above the UA
 * sheet and below every author rule, which is where HTML says they go — and
 * they matter more here than they would in a modern browser, because the
 * documents a desktop application is handed (mail, exported reports,
 * anything generated by a template from 2009) are full of them.
 */
/** The CSS properties that are presentation attributes on an SVG element
 *  (SVG 2, 6.6) and are not SVG's own, which `svg-properties.ts` has. */
const SVG_CSS_HINTS = new Set([
  'color',
  'opacity',
  'display',
  'visibility',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-variant',
  'font-stretch',
  'letter-spacing',
  'word-spacing',
  'text-decoration',
  'cursor',
  'direction',
  'unicode-bidi',
  'pointer-events',
  'writing-mode',
  'clip-path',
  'filter',
  'mask',
  'overflow',
  'transform-origin',
  'white-space',
  'text-overflow',
  'font-size-adjust',
  'alignment-baseline',
  'dominant-baseline',
  'baseline-shift',
]);
/** Those of them a bare number of which is a length in user units, as a
 *  presentation attribute reads it (`svgAttributeLengths`). */
const SVG_LENGTH_HINTS = new Set([
  'font-size',
  'letter-spacing',
  'word-spacing',
  'clip-path',
  'transform-origin',
  'baseline-shift',
]);
/** What a `<foreignObject>`'s attributes say that the drawing does for it:
 *  it hands the object's HTML a context already turned, masked and
 *  filtered (`ForeignPainter`, `DrawingFilter`), so on the box the HTML is
 *  laid out in they would turn, mask or filter it twice. Its `overflow` is
 *  its own hint (`presentationHints`). */
const FOREIGN_DRAWN = new Set(['filter', 'mask', 'overflow']);
/** The elements an attribute names the size of (SVG 2, 6.6's `width` and
 *  `height`): a rectangle, an image and a `<foreignObject>`, and an `<svg>`
 *  where it is the outermost one, which its own branch has. */
const SIZED_BY_ATTRIBUTES = new Set(['rect', 'image', 'foreignobject']);
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Whether an element's direction is its text's: `dir=auto`, or a <bdi>
 *  with no `dir` of its own. */
export function autoDirected(
  el: Element,
  tag: string,
  dir: string | undefined,
): boolean {
  return dir === 'auto' || (tag === 'bdi' && dir !== 'ltr' && dir !== 'rtl');
}

/** Whether `dir=auto` makes an element `unicode-bidi: plaintext`, its text
 *  being plain text a paragraph at a time (HTML 15.3.5): a text area, a
 *  <pre>, and a field for a search, a telephone number, a URL or an email
 *  address. Any other element it isolates. */
function plaintextAuto(el: Element, tag: string): boolean {
  if (tag === 'textarea' || tag === 'pre') return true;
  return (
    tag === 'input' &&
    PLAINTEXT_FIELDS.has((attr(el, 'type') ?? '').toLowerCase())
  );
}
const PLAINTEXT_FIELDS = new Set(['search', 'tel', 'url', 'email']);

function presentationHints(
  el: Element,
  dimensionSource: ((img: Element) => Element) | null = null,
  frameElement: Element | null = null,
  hintUrl: ((url: string) => string) | null = null,
): Declaration[] {
  const out: Declaration[] = [];
  const tag = tagOf(el);
  const push = (prop: string, value: string): void => {
    out.push({ prop, value, important: false });
  };
  // a MathML element's are its own (`mathmlHints`), and none of HTML's
  if (isMathMLElement(el)) {
    mathmlHints(el, push);
    return out;
  }

  const align = attr(el, 'align');
  if (align) {
    const v = align.toLowerCase();
    const side = v === 'middle' ? 'center' : v;
    // image alignment (HTML 15.4.3): an image's, an image button's and an
    // embedded object's, a frame's among them
    const image =
      tag === 'img' ||
      tag === 'object' ||
      tag === 'embed' ||
      tag === 'iframe' ||
      (tag === 'input' && attr(el, 'type')?.trim().toLowerCase() === 'image');
    if ((image || tag === 'table') && (v === 'left' || v === 'right')) {
      push('float', v);
    } else if (image) {
      // an image's other alignments are its line's
      const va = IMAGE_ALIGN[v];
      if (va) push('vertical-align', va);
    } else if (tag === 'hr') {
      // a rule narrower than its line stands where it is aligned
      if (v === 'left') {
        push('margin-left', '0');
        push('margin-right', 'auto');
      } else if (v === 'right') {
        push('margin-left', 'auto');
        push('margin-right', '0');
      } else if (v === 'center') {
        push('margin-left', 'auto');
        push('margin-right', 'auto');
      }
    } else if (tag === 'table') {
      // a table's `align` places the table and leaves its text alone: set
      // as its text's, `<table align="center">` — the frame of nearly
      // every mail — stood at the left with its cells' text centred
      if (side === 'center') {
        push('margin-left', 'auto');
        push('margin-right', 'auto');
      }
    } else if (
      ALIGNS_BLOCKS.has(tag) &&
      (side === 'center' || side === 'left' || side === 'right')
    ) {
      // these align the blocks in them as well as their text (HTML's
      // rendering, "align descendants"): the table a `<td align="center">`
      // or a `<div align="center">` holds is centred in it
      push('text-align', `-webkit-${side}`);
    } else if (tag === 'legend') {
      // which its rules place (`justify-self`), and its text as it was
    } else if (side === 'center') push('text-align', 'center');
    else if (v === 'left' || v === 'right' || v === 'justify')
      push('text-align', v);
  }
  const valign = attr(el, 'valign');
  if (valign) push('vertical-align', valign.toLowerCase());
  // HTML's `dir` is its element's `direction`: `<table dir="rtl">` starts
  // at the right, and a Hebrew or an Arabic message is written this way
  const dir = attr(el, 'dir')?.toLowerCase();
  if (dir === 'rtl' || dir === 'ltr') push('direction', dir);
  // and one whose direction is its text's, `dir=auto` or a <bdi>, is set in
  // that direction, so its `start` and `end` are that side (HTML 15.3.5's
  // `[dir]:dir(rtl)` and `bdi:dir(rtl)`). A hint, where the attribute is
  // read already, rather than rules that would have every document track
  // what each element's direction turns on; a text that turns tells the
  // element (`directionHinted`, `derivedChanges`)
  else if (autoDirected(el, tag, dir)) push('direction', directionOf(el));
  // and one of the three values isolates the element from the text around
  // it, an element whose text is plain text taking its first strong
  // letter's direction a paragraph at a time with `auto` (HTML 15.3.5's
  // `[dir=ltr i], [dir=rtl i], [dir=auto i]` and its `plaintext` rule); a
  // <bdo> is isolate-override whatever the attribute says, the sheet's
  if ((dir === 'ltr' || dir === 'rtl' || dir === 'auto') && tag !== 'bdo') {
    push(
      'unicode-bidi',
      dir === 'auto' && plaintextAuto(el, tag) ? 'plaintext' : 'isolate',
    );
  }

  // each a legacy colour value, which needs no `#`
  const bgcolor = attr(el, 'bgcolor');
  const background = bgcolor === undefined ? null : legacyColor(bgcolor);
  if (background) push('background-color', background);
  if (BACKGROUNDS.has(tag)) {
    const background = attr(el, 'background')?.trim();
    if (background) {
      const url = hintUrl ? hintUrl(background) : background;
      push('background-image', `url("${url.replace(/["\\\n]/g, '')}")`);
    }
  }
  if (tag === 'body') {
    // the text's colour, and the links'
    const text = attr(el, 'text');
    const ink = text === undefined ? null : legacyColor(text);
    if (ink) push('color', ink);
    // and its margins, by the first of these that is a number, each of two
    // sides (HTML 15.3.2): the frame's are the document's body's alone, and
    // no `rightmargin` or `bottommargin` is read, as Chrome and Firefox read
    // none and WPT has it
    const up = el.parent?.parent;
    const frame = up && isDocument(up) ? frameElement : null;
    const across =
      pixelAttr(attr(el, 'marginwidth')) ??
      pixelAttr(attr(el, 'leftmargin')) ??
      (frame && pixelAttr(attr(frame, 'marginwidth')));
    if (across) {
      push('margin-left', across);
      push('margin-right', across);
    }
    const down =
      pixelAttr(attr(el, 'marginheight')) ??
      pixelAttr(attr(el, 'topmargin')) ??
      (frame && pixelAttr(attr(frame, 'marginheight')));
    if (down) {
      push('margin-top', down);
      push('margin-bottom', down);
    }
  } else if (tag === 'a' && attr(el, 'href') !== undefined) {
    const body = closestBody(el);
    const link = body ? attr(body, 'link') : undefined;
    const ink = link === undefined ? null : legacyColor(link);
    if (ink) push('color', ink);
  }
  const color = attr(el, 'color');
  if (color !== undefined && (tag === 'font' || tag === 'basefont')) {
    const ink = legacyColor(color);
    if (ink) push('color', ink);
  }
  const face = attr(el, 'face');
  if (face && tag === 'font') push('font-family', face);
  const size = attr(el, 'size');
  if (size && tag === 'font') {
    const keyword = legacyFontSize(size);
    if (keyword) push('font-size', keyword);
  }

  // A canvas's `width` and `height` are its bitmap's size and no CSS size,
  // but map to its `aspect-ratio`, read as non-negative integers (HTML
  // 15.4.3, "map to the aspect-ratio property"): that is the ratio it keeps
  // where `contain: size` takes its natural one away (WPT's
  // `css-flexbox/canvas-contain-size`, `canvas-aspect-ratio`).
  if (tag === 'canvas') {
    const w = nonNegativeInteger(attr(el, 'width'));
    const h = nonNegativeInteger(attr(el, 'height'));
    if (w !== null && h !== null) push('aspect-ratio', `auto ${w} / ${h}`);
  }

  // `width`/`height` are lengths on the replaced and table elements and mean
  // nothing anywhere else, which is what stops a `<input width>` from
  // becoming a CSS width the widget then disagrees with.
  if (
    SIZED.has(tag) ||
    // an image button's are its image's, as an `<img>`'s are (HTML 15.4.3)
    (tag === 'input' &&
      (attr(el, 'type') ?? '').trim().toLowerCase() === 'image')
  ) {
    const width = attr(el, 'width');
    const height = attr(el, 'height');
    // an `<img>` whose `<picture>` chose a `<source>` with a `width` or a
    // `height` is sized by that source's (HTML 15.4.3, its "dimension
    // attribute source"): an art-directed picture reserves another shape
    // at each breakpoint
    const source = tag === 'img' && dimensionSource ? dimensionSource(el) : el;
    // a table's width, and a cell's either way, take no zero (HTML 15.3.8,
    // "maps to the dimension property (ignoring zero)")
    const zeroless = tag === 'table' || tag === 'td' || tag === 'th';
    if (source === el) {
      const w = dimensionAttr(width, zeroless);
      if (w) push('width', w);
      const h = dimensionAttr(height, tag === 'td' || tag === 'th');
      if (h) push('height', h);
      // and, both numbers, an image's the ratio it has before it loads, or
      // where it has none of its own (HTML 15.4.3, "map to the
      // aspect-ratio property")
      if (RATIO_SIZED.has(tag) || tag === 'input') {
        ratioHint(width, height, push);
      }
    } else {
      // The source's in place of the image's own, which stay where the
      // source's are there and do not parse — a `width="abc"` leaves the
      // image's, and so does a `width="50%"` its ratio — and go where the
      // source has none: a source with a `width` alone leaves the height to
      // the image's ratio. Chrome, Firefox and Safari all map them so,
      // each the image's own and then the source's over them, which is why
      // an invalid one here is followed by nothing that drops it.
      const w = attr(source, 'width');
      const h = attr(source, 'height');
      if (w !== undefined) {
        const own = dimensionAttr(width);
        if (own) push('width', own);
        const its = dimensionAttr(w);
        if (its) push('width', its);
      }
      if (h !== undefined) {
        const own = dimensionAttr(height);
        if (own) push('height', own);
        const its = dimensionAttr(h);
        if (its) push('height', its);
      }
      if (w !== undefined && h !== undefined) {
        ratioHint(width, height, push);
        ratioHint(w, h, push);
      }
    }
  } else if (tag === 'svg') {
    // an SVG's are CSS lengths of their own, units and all (SVG 2, 5.1.1),
    // where it is the outermost one: an `<svg>` inside another is sized by
    // its attributes alone, which are no presentation attributes there
    // (svgwg#1057), as every engine has them
    if (outermostSvg(el)) {
      const width = attr(el, 'width');
      const w = width ? svgSizeHint(width) : null;
      if (w) push('width', w);
      const height = attr(el, 'height');
      const h = height ? svgSizeHint(height) : null;
      if (h) push('height', h);
    }
    // and its `transform` is the `transform` property's, on its CSS box,
    // under every rule (SVG 2, 8.5, CSS Transforms 1, 13): read in SVG's own
    // grammar, which has no units, and none for a list that is none of
    // SVG's. The drawing takes it no further (`SvgDrawing`'s `_viewFor`)
    const transform = attr(el, 'transform');
    if (transform) {
      const css = svgTransformCss(transform);
      if (css !== 'none') push('transform', css);
    }
    // and its paint is its `fill` and `stroke` properties' (13.2), which a
    // rule of the document's then sets over the attribute
    // — a `var()` in either among it, which the cascade substitutes as it
    // does one in a rule
    for (const prop of ['fill', 'stroke']) {
      const value = attr(el, prop);
      if (!value) continue;
      if (!hasVar(value)) push(prop, value);
      else if (validVars(value)) {
        out.push({ prop, value, important: false, vars: true });
      }
    }
  }
  // an SVG element's attribute of a CSS property's name is a declaration of
  // it (SVG 2, 6.6), as `color`, `opacity` and `visibility` are: looked for
  // among its own attributes, and its namespace asked only where one is
  let svg: boolean | undefined;
  for (const name in el.attribs) {
    if (!SVG_CSS_HINTS.has(name)) continue;
    svg ??= namespaceOf(el) === SVG_NAMESPACE;
    if (!svg) break;
    if (tag === 'foreignobject' && FOREIGN_DRAWN.has(name)) continue;
    const value = el.attribs[name].trim();
    if (value && !hasVar(value)) {
      push(
        name,
        SVG_LENGTH_HINTS.has(name) ? svgAttributeLengths(value) : value,
      );
    }
  }
  // its `transform` is the `transform` property's (SVG 2, 8.5), spelled
  // `gradientTransform` on a gradient and `patternTransform` on a pattern,
  // and the other spellings nothing; the outermost `<svg>`'s is its box's,
  // above, and a `<foreignObject>`'s the drawing's to turn what it holds by
  const turn =
    tag === 'lineargradient' || tag === 'radialgradient'
      ? (el.attribs.gradientTransform ?? el.attribs.gradienttransform)
      : tag === 'pattern'
        ? (el.attribs.patternTransform ?? el.attribs.patterntransform)
        : tag === 'svg' || tag === 'foreignobject'
          ? undefined
          : el.attribs.transform;
  if (turn !== undefined && (svg ??= namespaceOf(el) === SVG_NAMESPACE)) {
    const css = svgTransformCss(turn);
    if (css !== 'none') push('transform', css);
  }
  // and the size of a rectangle, an image and a `<foreignObject>` is its
  // `width` and `height` properties', units and all
  if (SIZED_BY_ATTRIBUTES.has(tag)) {
    for (const prop of ['width', 'height']) {
      const value = attr(el, prop);
      if (value === undefined) continue;
      if (!(svg ??= namespaceOf(el) === SVG_NAMESPACE)) break;
      const v = value.trim();
      const size = /^auto$/i.test(v) ? 'auto' : svgSizeHint(v);
      if (size) push(prop, size);
    }
  }
  if (tag === 'foreignobject') {
    // what it holds is cut to it, as SVG's UA sheet has it (SVG 2,
    // appendix D) — a hint and not a rule of the UA sheet's, since a type
    // selector here matches no element with a capital in its name — unless
    // its `overflow` attribute, a presentation attribute, says otherwise
    push('overflow', attr(el, 'overflow')?.trim() || 'hidden');
  }

  if (
    (tag === 'title' || tag === 'script' || tag === 'style') &&
    namespaceOf(el) === 'http://www.w3.org/2000/svg'
  ) {
    // SVG's sheet says nothing of these, which are never drawn whatever their
    // `display`; the rule that hides them is HTML's, for its own
    push('display', attr(el, 'display')?.trim() || 'inline');
  }

  if (tag === 'table') {
    tableBorders(el, push);
    const spacing = attr(el, 'cellspacing');
    if (spacing) push('border-spacing', lengthAttr(spacing));
  }
  if (TABLE_SECTIONS.has(tag) || tag === 'tr') {
    // a row's or a group's height (HTML 15.3.8), and the lines `rules` draws
    // between rows and groups
    const h = dimensionAttr(attr(el, 'height'));
    if (h) push('height', h);
    const table = rowTable(el, tag);
    const rules = table && tableRules(table);
    if (
      (rules === 'groups' && tag !== 'tr') ||
      (rules === 'rows' && tag === 'tr')
    ) {
      push('border-block-width', '1px');
      push('border-block-style', 'solid');
    }
  } else if (tag === 'colgroup') {
    const table = el.parent;
    if (table && isTag(table) && tagOf(table) === 'table') {
      if (tableRules(table) === 'groups') {
        push('border-inline-width', '1px');
        push('border-inline-style', 'solid');
      }
    }
  }
  if ((tag === 'td' || tag === 'th') && el.parent) {
    // `cellpadding` lives on the table and applies to its cells, which is the
    // one presentational attribute that is not on the element it styles.
    const table = closestTable(el);
    const padding = table ? attr(table, 'cellpadding') : undefined;
    if (padding) push('padding', lengthAttr(padding));
    // and the table's `border` and `rules` its cells' borders
    const own = cellTable(el);
    if (own) cellBorders(own, push);
  }
  if (tag === 'hr') {
    // its colour, which its border is drawn in (HTML 15.3.11)
    const color = attr(el, 'color');
    const ink = color === undefined ? null : legacyColor(color);
    if (ink) push('color', ink);
    // and its thickness: a solid one's borders are each half its `size`,
    // and a shaded one is its `size` tall, its bottom border gone at 1
    const size = nonNegativeInteger(attr(el, 'size'));
    if (size !== null) {
      if (color !== undefined || attr(el, 'noshade') !== undefined) {
        push('border-width', `${size / 2}px`);
      } else if (size === 1) push('border-bottom-width', '0');
      else if (size > 1) push('height', `${size - 2}px`);
    }
  }
  if ((tag === 'td' || tag === 'th') && attr(el, 'nowrap') !== undefined) {
    push('white-space', 'nowrap');
  }
  if (tag === 'br') {
    // below the floats: `<br clear="all">` after a floated image
    const clear = attr(el, 'clear')?.toLowerCase();
    if (clear === 'all' || clear === 'both') push('clear', 'both');
    else if (clear === 'left' || clear === 'right') push('clear', clear);
  }
  if (tag === 'ol') {
    const type = attr(el, 'type');
    const mapped = OL_TYPES[type ?? ''];
    if (mapped) push('list-style-type', mapped);
    // the number a list starts at is its `list-item` counter's, one before
    // it, or counting down one after it (HTML's rendering, "Lists")
    const start = htmlInteger(attr(el, 'start'));
    if (start !== null) {
      push(
        'counter-reset',
        attr(el, 'reversed') !== undefined
          ? `reversed(list-item) ${start + 1}`
          : `list-item ${start - 1}`,
      );
    }
  }
  if (tag === 'ul') {
    const type = attr(el, 'type')?.toLowerCase();
    if (type && BULLETS.has(type)) push('list-style-type', type);
  }
  if (tag === 'li') {
    // an item's `value` is the number it goes on from
    const value = htmlInteger(attr(el, 'value'));
    if (value !== null) push('counter-set', `list-item ${value}`);
    const type = attr(el, 'type');
    const mapped =
      OL_TYPES[type ?? ''] ??
      (type && BULLETS.has(type.toLowerCase()) ? type.toLowerCase() : null);
    if (mapped) push('list-style-type', mapped);
  }
  if (tag === 'frameset') {
    push('grid-template-columns', frameTracks(attr(el, 'cols')));
    push('grid-template-rows', frameTracks(attr(el, 'rows')));
    const gap = framesetBorder(el);
    if (gap !== 6) {
      push('gap', `${gap}px`);
      push('column-rule-width', `${gap}px`);
      push('row-rule-width', `${gap}px`);
    }
    const color = attr(el, 'bordercolor');
    const legacy = color && legacyColor(color);
    if (legacy) {
      push('column-rule-color', legacy);
      push('row-rule-color', legacy);
    }
  }
  if (tag === 'iframe') {
    // what it does not read as a number other than zero takes the border
    // the UA sheet gives every frame away (HTML 15.4.4), as Chromium reads
    // it, and `frameborder="0"` is on every embed there has ever been
    const border = attr(el, 'frameborder');
    if (border !== undefined && !parseInt(border, 10)) {
      push('border-width', '0');
    }
  }
  if (
    tag === 'img' ||
    tag === 'object' ||
    tag === 'embed' ||
    tag === 'marquee' ||
    (tag === 'input' &&
      (attr(el, 'type') ?? '').trim().toLowerCase() === 'image')
  ) {
    // an image's, an object's and an image button's border, solid and as
    // wide as the attribute where it is a number above zero (HTML 15.4.3)
    if (tag !== 'embed' && tag !== 'marquee') {
      const border = nonNegativeInteger(attr(el, 'border'));
      if (border) {
        push('border-width', `${border}px`);
        push('border-style', 'solid');
      }
    }
    // its margins, each a dimension (HTML 15.4.3)
    const hspace = dimensionAttr(attr(el, 'hspace'));
    if (hspace) {
      push('margin-left', hspace);
      push('margin-right', hspace);
    }
    const vspace = dimensionAttr(attr(el, 'vspace'));
    if (vspace) {
      push('margin-top', vspace);
      push('margin-bottom', vspace);
    }
  }
  return out;
}

/** An image's `align` other than a side, as its `vertical-align`. */
const IMAGE_ALIGN: Record<string, string> = {
  top: 'top',
  texttop: 'text-top',
  // its middle on its parent's baseline (HTML 15.4.3)
  middle: '-webkit-baseline-middle',
  center: '-webkit-baseline-middle',
  absmiddle: 'middle',
  abscenter: 'middle',
  bottom: 'baseline',
  baseline: 'baseline',
  absbottom: 'bottom',
};

/** The elements whose `align` aligns the blocks in them too. */
const ALIGNS_BLOCKS = new Set([
  'div',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
]);

/** The elements a `background` attribute gives a background image. */
const BACKGROUNDS = new Set([
  'body',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
]);

function closestBody(el: Element): Element | null {
  let node = el.parent;
  while (node) {
    if (node.type === 'tag' && (node as Element).name === 'body') {
      return node as Element;
    }
    node = node.parent;
  }
  return null;
}

/** What the `width` and `height` attributes give a ratio as well. */
const RATIO_SIZED = new Set(['img', 'video']);

/** The `aspect-ratio` a `width` and a `height` attribute map to, where both
 *  are numbers and neither a percentage. */
function ratioHint(
  width: string | undefined,
  height: string | undefined,
  push: (prop: string, value: string) => void,
): void {
  if (!width || !height) return;
  const w = parseFloat(width);
  const h = parseFloat(height);
  // a zero of either is a degenerate ratio, which lays nothing out and
  // which a page reads
  if (w >= 0 && h >= 0 && !/%/.test(width + height)) {
    push('aspect-ratio', `auto ${w} / ${h}`);
  }
}

/** The tracks a `<frameset>`'s `cols` or `rows` lists (HTML 15.6, "rules for
 *  parsing a list of dimensions"): a length takes its pixels while there is
 *  room, a percentage its share, and a relative one what they leave. */
function frameTracks(list: string | undefined): string {
  const sizes = (list ?? '')
    .replace(/,$/, '')
    .split(',')
    .map((text) => {
      const m = /^[\s]*(\d*)(\.[\d\s]*)?\s*([%*]?)/.exec(text)!;
      const value =
        Number(m[1] || 0) + Number(`0${(m[2] ?? '').replace(/\s/g, '')}`);
      const unit = m[1] || m[3] ? m[3] || 'px' : '*';
      return { value: unit === '*' && !m[1] ? 1 : value, unit };
    });
  const has = (unit: string): boolean => sizes.some((s) => s.unit === unit);
  // with nothing to take what is left, the sizes are shares of it all
  const shares = !has('*') && !(has('%') && has('px'));
  const percent = sizes.reduce(
    (sum, s) => (s.unit === '%' ? sum + s.value : sum),
    0,
  );
  const most = Math.max(1, ...sizes.map((s) => s.value));
  return sizes
    .map(({ value, unit }) => {
      if (unit === '*' || shares) {
        // no share so large that one beside it is a fraction of a pixel
        const share = most > MOST_SHARE ? (value / most) * MOST_SHARE : value;
        return `minmax(0, ${Math.max(share, unit === '*' ? 1 : 0)}fr)`;
      }
      return unit === '%'
        ? `minmax(0, ${percent > 100 ? (value / percent) * 100 : value}%)`
        : `minmax(0, ${Math.min(value, 1e5)}px)`;
    })
    .join(' ');
}

const MOST_SHARE = 500;

/** The room between a `<frameset>`'s frames: its `border`, or that of the
 *  frameset it is in, 6 pixels where none says, as Chromium has it, and
 *  none under a `frameborder` of 0. */
function framesetBorder(el: Element): number {
  for (
    let at: Element | null = el;
    at && tagOf(at) === 'frameset';
    at = at.parent as Element | null
  ) {
    const on = attr(at, 'frameborder')?.trim().toLowerCase();
    if (on === '0' || on === 'no') return 0;
    const border = nonNegativeInteger(attr(at, 'border'));
    if (border !== null && border !== undefined) return Math.min(border, 1000);
    if (on !== undefined) return 6;
  }
  return 6;
}

const SIZED = new Set([
  'img',
  'marquee',
  'table',
  'td',
  'th',
  'col',
  'colgroup',
  'iframe',
  'video',
  'object',
  'embed',
  'hr',
]);

const OL_TYPES: Record<string, string> = {
  '1': 'decimal',
  a: 'lower-alpha',
  A: 'upper-alpha',
  i: 'lower-roman',
  I: 'upper-roman',
};

/** What a `<ul type>` or an `<li type>` names that is not a number. */
const BULLETS = new Set(['disc', 'circle', 'square', 'none']);

/** An attribute read as HTML reads an integer: its leading digits, signed,
 *  whatever follows them; null where it has none. A counter is a 32-bit
 *  integer in a browser, and one past that is kept to it. */
function htmlInteger(value: string | undefined): number | null {
  const match = value === undefined ? null : /^\s*([+-]?\d+)/.exec(value);
  if (!match) return null;
  return Math.max(-2147483648, Math.min(2147483647, Number(match[1])));
}

/** `<font size>`'s keyword (HTML 15.3.4, "rules for parsing a legacy font
 *  size"): digits from 1 to 7, or a step up or down from 3, which is
 *  `medium`; null for no digits. */
function legacyFontSize(value: string): string | null {
  const m = /^[\t\n\f\r ]*([+-]?)([0-9]+)/.exec(value);
  if (!m) return null;
  let n = parseInt(m[2], 10);
  if (m[1] === '+') n += 3;
  else if (m[1] === '-') n = 3 - n;
  return LEGACY_FONT_SIZES[Math.max(1, Math.min(7, n)) - 1];
}
const LEGACY_FONT_SIZES = [
  'x-small',
  'small',
  'medium',
  'large',
  'x-large',
  'xx-large',
  'xxx-large',
];

/**
 * An attribute that maps to a dimension property (HTML 2.3.4.4, "rules for
 * parsing dimension values"): digits, a fraction, and a `%` straight after
 * them, whatever follows; no sign, no exponent, nothing before the digits
 * but white space. Null where it parses to nothing, and to zero where zero
 * is ignored.
 */
function dimensionAttr(
  value: string | undefined,
  ignoringZero = false,
): string | null {
  const m =
    value === undefined
      ? null
      : /^[\t\n\f\r ]*(\d+)(?:\.(\d*))?(%?)/.exec(value);
  if (!m) return null;
  const n = Number(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  if (ignoringZero && n === 0) return null;
  return m[3] ? `${n}%` : `${n}px`;
}

/** The elements that group a table's rows. */
const TABLE_SECTIONS = new Set(['thead', 'tbody', 'tfoot']);

/** A table's `rules`, where it is one of its keywords (HTML 15.3.8). */
function tableRules(
  table: Element,
): 'none' | 'groups' | 'rows' | 'cols' | 'all' | null {
  const rules = attr(table, 'rules')?.toLowerCase();
  return rules === 'none' ||
    rules === 'groups' ||
    rules === 'rows' ||
    rules === 'cols' ||
    rules === 'all'
    ? rules
    : null;
}

/** The `border-style` each `frame` gives its table (HTML 15.3.8). */
const TABLE_FRAMES = new Map([
  ['void', 'hidden'],
  ['above', 'outset hidden hidden hidden'],
  ['below', 'hidden hidden outset hidden'],
  ['hsides', 'outset hidden outset hidden'],
  ['lhs', 'hidden hidden hidden outset'],
  ['rhs', 'hidden outset hidden hidden'],
  ['vsides', 'hidden outset'],
  ['box', 'outset'],
  ['border', 'outset'],
]);

/** A table's `border` as a width (HTML 15.3.8): what it parses to as a
 *  non-negative integer, 1px where it parses to nothing, and null where
 *  there is none. */
function tableBorderWidth(table: Element): string | null {
  const border = attr(table, 'border');
  if (border === undefined) return null;
  return pixelAttr(border) ?? '1px';
}

/**
 * A table's borders, from its `border`, `frame`, `rules` and `bordercolor`
 * (HTML 15.3.8), in the order HTML's sheet has them: `rules` collapses the
 * borders and hides the table's own, a `border` other than zero is outset
 * over that, and `frame` says which sides show. The black HTML gives a
 * table with `rules` or `frame` gives way to a `bordercolor`.
 */
function tableBorders(
  table: Element,
  push: (prop: string, value: string) => void,
): void {
  const rules = tableRules(table);
  const frame = TABLE_FRAMES.get(attr(table, 'frame')?.toLowerCase() ?? '');
  if (rules) {
    push('border-style', 'hidden');
    push('border-collapse', 'collapse');
  }
  const width = tableBorderWidth(table);
  if (width) push('border-width', width);
  if (width && width !== '0px') push('border-style', 'outset');
  if (frame) push('border-style', frame);
  if (rules || frame) push('border-color', 'black');
  const color = attr(table, 'bordercolor');
  const ink = color === undefined ? null : legacyColor(color);
  if (ink) push('border-color', ink);
}

/** The table a cell's borders are its, by HTML's selectors: `table > tr`
 *  or a group's rows, `table > tbody > tr`. */
function cellTable(cell: Element): Element | null {
  const row = cell.parent;
  if (!row || !isTag(row) || tagOf(row as Element) !== 'tr') return null;
  return rowTable(row as Element, 'tr');
}

/** The table a row or a group of rows is in, by HTML's selectors. */
function rowTable(el: Element, tag: string): Element | null {
  let up = el.parent;
  if (!up || !isTag(up)) return null;
  if (tag === 'tr' && TABLE_SECTIONS.has(tagOf(up as Element))) {
    up = up.parent;
    if (!up || !isTag(up)) return null;
  }
  return tagOf(up as Element) === 'table' ? (up as Element) : null;
}

/** A cell's borders, from its table's `border` and `rules` (HTML 15.3.8):
 *  1px inset where the border is not zero, and where there are `rules`, a
 *  1px solid line where they draw one and none where they do not. */
function cellBorders(
  table: Element,
  push: (prop: string, value: string) => void,
): void {
  const width = tableBorderWidth(table);
  // the table's `bordercolor` is its cells' too, and a CSS colour of its
  // own is not (WPT's table-border-color-not-inherited)
  const color = attr(table, 'bordercolor');
  const ink = color === undefined ? null : legacyColor(color);
  if (width && width !== '0px') {
    push('border-width', '1px');
    push('border-style', 'inset');
    if (ink) push('border-color', ink);
  }
  const rules = tableRules(table);
  if (!rules) return;
  push('border-width', '1px');
  if (rules === 'all') push('border-style', 'solid');
  else if (rules === 'cols') {
    push('border-block-style', 'none');
    push('border-inline-style', 'solid');
  } else push('border-style', 'none');
  // in the cell's own colour where the table says none (WPT's
  // table-border-color-not-inherited)
  if (ink) push('border-color', ink);
}

/** A presentational length: bare numbers are pixels, `50%` stays a percent. */
function lengthAttr(value: string): string {
  const v = value.trim();
  if (v.endsWith('%')) return v;
  const n = parseFloat(v);
  return Number.isFinite(n) ? `${n}px` : v;
}

/** An attribute read as HTML reads a non-negative integer (2.3.4.2): its
 *  leading digits, after white space and a `+`; null for none, or for a
 *  number below zero. */
function nonNegativeInteger(value: string | undefined): number | null {
  const m =
    value === undefined ? null : /^[\t\n\f\r ]*([+-]?)(\d+)/.exec(value);
  if (!m) return null;
  const n = Number(m[2]);
  return m[1] === '-' && n !== 0 ? null : n;
}

/** An attribute that maps to a pixel length (HTML 15.2): a non-negative
 *  integer, followed by anything at all, or undefined where there is none. */
function pixelAttr(value: string | undefined): string | undefined {
  const m = value === undefined ? null : /^\s*([+-]?)(\d+)/.exec(value);
  if (!m) return undefined;
  const n = Number(m[2]);
  return m[1] === '-' && n !== 0 ? undefined : `${n}px`;
}

/** A number and a unit, as an SVG's `width` and `height` are written. */
const SVG_LENGTH =
  /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i;

/**
 * The `width`/`height` of an inline `<svg>` as CSS: they are presentation
 * attributes for the properties of the same names (SVG 2, 5.1.1), so
 * `height="50%"` is a percentage of the containing block like a style's.
 * A bare number is pixels; null for what CSS would not parse.
 */
/** Whether an `<svg>` is an outermost one (SVG 2, 5.1.2): not in another
 *  SVG element, or straight in a `<foreignObject>`, whose HTML it is. */
function outermostSvg(el: Element): boolean {
  const parent = el.parent;
  if (!parent || parent.type !== 'tag') return true;
  return (
    namespaceOf(parent as Element) !== SVG_NAMESPACE ||
    tagOf(parent) === 'foreignobject'
  );
}

function svgSizeHint(value: string): string | null {
  const v = value.trim();
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%$/i.test(v)) return v;
  const m = SVG_LENGTH.exec(v);
  if (!m) return null;
  return m[2] ? v : `${parseFloat(m[1])}px`;
}

function closestTable(el: Element): Element | null {
  let node = el.parent;
  while (node) {
    if (node.type === 'tag' && (node as Element).name === 'table')
      return node as Element;
    node = node.parent;
  }
  return null;
}

/**
 * The `overflow` a document gives the box that scrolls it, on each axis, as
 * a viewport uses it: `visible` is `auto` there, and `clip` is `hidden`
 * (CSS Overflow 3, 3.3).
 */
export interface ViewportOverflow {
  x: 'auto' | 'hidden' | 'scroll';
  y: 'auto' | 'hidden' | 'scroll';
}

/** What a document whose root and body leave `overflow` alone gives its
 *  viewport. */
export const VIEWPORT_AUTO: ViewportOverflow = Object.freeze({
  x: 'auto',
  y: 'auto',
});

/** The `overflow` that went to the viewport other than `visible`, by the
 *  style of the root element or the `<body>` it went from
 *  (`propagateOverflow`). */
const VIEWPORT_OVERFLOW = new WeakMap<ComputedStyle, ViewportOverflow>();

/** What an element's style gave the viewport (`propagateOverflow`), or
 *  undefined where it gave nothing. */
export function overflowGivenToViewport(
  style: ComputedStyle | null | undefined,
): ViewportOverflow | undefined {
  return style ? VIEWPORT_OVERFLOW.get(style) : undefined;
}

function viewportValue(
  value: ComputedStyle['overflowX'],
): ViewportOverflow['x'] {
  return value === 'visible' ? 'auto' : value === 'clip' ? 'hidden' : value;
}

/**
 * The root element's `overflow` is the viewport's, and so is the first
 * `<body>`'s where the root's is `visible` — and the element it went to the
 * viewport from has a used `overflow` of `visible` (CSS Overflow 3, 3.3).
 * The viewport here is the element, as tall as the document, which a host
 * scrolls. Kept on the `<html>`, bun.sh's `html { height: 100%;
 * overflow-y: scroll }` made it a box a window tall that held the page in
 * it, and the document came out a window tall, with everything below cut
 * off; kept on a `<body>`, an `overflow: hidden` made it a formatting
 * context, which a first child's margin did not collapse through and which
 * grew to hold a float. Containment on either element keeps the body's to
 * the body (CSS Containment 2, 3), and a body that makes no box has none to
 * give.
 *
 * The element's is `visible` afterwards whatever it was, so what went is
 * kept beside its style (`VIEWPORT_OVERFLOW`): the body's goes only where
 * the root's did not, and the host that scrolls the document is told what
 * the viewport has (`BoxTree.viewportOverflow`) — Acid2's `html { overflow:
 * hidden }` is there to hide a browser's scrollbars.
 */
function propagateOverflow(
  el: Element,
  style: ComputedStyle,
  parentStyle: ComputedStyle,
): void {
  const tag = tagOf(el);
  if (tag === 'html' || isRootElement(el)) {
    if (!isRootElement(el)) return;
  } else if (tag === 'body') {
    // the root `<html>`'s, or one written with none, in the `<html>` the
    // cascade supplies
    const parent = el.parent;
    if (parent instanceof ShadowRoot) return;
    if (
      parent &&
      parent.type !== 'root' &&
      !(
        isRootElement(parent as Element) &&
        tagOf(parent) === 'html' &&
        firstBody(parent as Element) === el
      )
    ) {
      return;
    }
    if (VIEWPORT_OVERFLOW.has(parentStyle)) return;
    if (style.contain || parentStyle.contain) return;
    if (style.display === 'none' || style.display === 'contents') return;
  } else {
    return;
  }
  if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
    VIEWPORT_OVERFLOW.set(style, {
      x: viewportValue(style.overflowX),
      y: viewportValue(style.overflowY),
    });
    keepComputedOverflow(style, style.overflowX, style.overflowY);
  }
  style.overflowX = 'visible';
  style.overflowY = 'visible';
}

function firstBody(html: Element): Element | null {
  for (const child of html.children) {
    if (child.type === 'tag' && tagOf(child) === 'body') {
      return child as Element;
    }
  }
  return null;
}

/** Whether one of the animations sets `display`, and so may show an element
 *  that is otherwise `display: none`. */
function animatesDisplay(
  animations: ComputedStyle['animations'],
  keyframesOf: (name: string) => KeyframesRule | null,
): boolean {
  return animations.names.some(
    (name) =>
      name !== null &&
      keyframesOf(name)?.frames.some((frame) =>
        frame.declarations.some((d) => d.prop === 'display'),
      ),
  );
}

/** What the animations that fill forwards make of an element at rest, as
 *  `will-change` naming what they set would: each is in effect for good
 *  (Web Animations 1, 5.6; `animatedWillChange`). */
function restingWillChange(
  animations: ComputedStyle['animations'],
  keyframesOf: (name: string) => KeyframesRule | null,
): number {
  let bits = 0;
  const { names, fillModes } = animations;
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    if (name === null) continue;
    const fill = fillModes[i % fillModes.length];
    if (fill !== 'forwards' && fill !== 'both') continue;
    const rule = keyframesOf(name);
    if (rule) bits |= animatedWillChange(rule);
  }
  return bits;
}

/**
 * How long from now an animation's span between two frames changes nothing
 * anyone sees, where all it changes across the span is `visible` of the
 * least changes anyone sees (`visibleSpan`): as long as the easing at its
 * steepest takes to move it one of them, and no longer than the span, or
 * the animation, goes on — where another span's values, or none, begin. 0
 * where it changes as soon as it can, at a frame from now.
 */
function unchangedFor(
  sample: Sample,
  span: ReturnType<typeof spanAt>,
  visible: number,
): number {
  const { duration, forwards, left, progress } = sample;
  if (!(duration > 0)) return 0;
  // to the end of the span, the way the progress is going
  const across = forwards ? span.end - progress : progress - span.start;
  const out = Math.min(Math.max(0, across) * duration, left);
  if (visible === 0) return out;
  const steepest = steepestOf(span.easing);
  if (!(visible < Infinity) || !(steepest < Infinity)) return 0;
  const width = span.end - span.start;
  return Math.min(out, (width * duration) / (visible * steepest));
}

const LIGHT_PALETTE: FontPalette = Object.freeze({ base: 'light' });
const DARK_PALETTE: FontPalette = Object.freeze({ base: 'dark' });

/** What each `@font-palette-values` rule of a kept parse was read as. */
const PALETTE_RULES = new WeakMap<
  object,
  { name: string; families: string[]; palette: FontPalette } | null
>();

/** A record of composited fields, each as a style holds it (`settleSums`). */
function settleRecord(
  record: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) out[key] = settleSums(record[key]);
  return out;
}

/**
 * A drawing's element's basic-shape `clip-path` laid down in its reference
 * box (CSS Masking 1, 5.1), as `CLIP_PATH` path data in its user units:
 * the box its fill takes up, that grown by half its stroke, or the
 * viewport it is in. `SvgView` clips to a `<clipPath>` alone, and a shape
 * of CSS's own drew nothing of the clip.
 */
function drawingClipPath(
  value: string,
  el: Element,
  root: Element,
  own: Record<string, string>,
  ctx: ShapeContext,
  clock: ShapeAnimations | null,
): string {
  const read = drawingClipOf(value, ctx.units);
  if (!read || !clock) return 'none';
  const box = clock.referenceBox(el, root, read.box, own);
  const scale = ctx.units.scale || 1;
  const { polys, rule } = shapePolygons(
    read.shape,
    box.width * scale,
    box.height * scale,
  );
  let d = '';
  const e = shapeEllipse(read.shape, box.width * scale, box.height * scale);
  if (e) {
    // two arcs, which `SvgView` sets as it sets a `<circle>`, where chords
    // of our own came out apart from it
    const [cx, cy, rx, ry] = e.map((v) => v / scale);
    const r = `${+rx.toFixed(4)} ${+ry.toFixed(4)} 0 1 0`;
    const x = box.x + cx;
    const y = +(box.y + cy).toFixed(4);
    if (rx > 0 && ry > 0) {
      d = `M${+(x + rx).toFixed(4)} ${y}A${r} ${+(x - rx).toFixed(4)} ${y}`;
      d += `A${r} ${+(x + rx).toFixed(4)} ${y}Z`;
    }
    return `${CLIP_PATH}${rule} ${d || 'M0 0Z'}`;
  }
  const rounded = shapeRoundedRect(
    read.shape,
    box.width * scale,
    box.height * scale,
  );
  if (rounded?.rx && rounded.ry && rounded.w > 0 && rounded.h > 0) {
    // its corners as arcs, for the same reason
    const n = (v: number) => +v.toFixed(4);
    const x = box.x + rounded.x / scale;
    const y = box.y + rounded.y / scale;
    const w = rounded.w / scale;
    const h = rounded.h / scale;
    const rx = rounded.rx.map((r) => r / scale);
    const ry = rounded.ry.map((r) => r / scale);
    const arc = (i: number, ex: number, ey: number) =>
      `A${n(rx[i])} ${n(ry[i])} 0 0 1 ${n(ex)} ${n(ey)}`;
    d =
      `M${n(x + rx[0])} ${n(y)}H${n(x + w - rx[1])}` +
      arc(1, x + w, y + ry[1]) +
      `V${n(y + h - ry[2])}` +
      arc(2, x + w - rx[2], y + h) +
      `H${n(x + rx[3])}` +
      arc(3, x, y + h - ry[3]) +
      `V${n(y + ry[0])}` +
      arc(0, x + rx[0], y) +
      'Z';
    return `${CLIP_PATH}${rule} ${d}`;
  }
  for (const poly of polys) {
    for (let i = 0; i + 1 < poly.length; i += 2) {
      const x = box.x + poly[i] / scale;
      const y = box.y + poly[i + 1] / scale;
      d += `${i ? 'L' : 'M'}${+x.toFixed(4)} ${+y.toFixed(4)}`;
    }
    if (poly.length) d += 'Z';
  }
  // a shape of no area clips everything away
  return `${CLIP_PATH}${rule} ${d || 'M0 0Z'}`;
}

/** The declarations that set `offset-path`. */
const OFFSET_PATH_SET = new Set(['offset-path', 'offset']);

/**
 * `offset-path`'s record made to hold a basic shape as it computes (CSS
 * Motion Path 1, 2.1), as `shape-outside` writes one (`shapeOutsideText`):
 * its lengths in pixels, its centre a position from the reference box's
 * corner where it said one, `rect()` and `xywh()` the `inset()` they come
 * to, and the box after it where it is not the border box. Worked out here,
 * where the writer is reached, from the text as written, which the motion
 * path goes on being drawn from (`offsetPathText`); a ray computes in the
 * record already, and a path and a `url()` are as written.
 */
function computeOffsetShape(style: ComputedStyle, ctx: UnitContext): void {
  const kept = style.passive['offset-path'];
  if (kept === undefined || kept === 'none') return;
  const written = style.offsetPathText ?? kept;
  let box = 'border-box';
  let fn: string | null = null;
  for (const part of splitValue(written)) {
    if (/^[a-z-]+-box$/i.test(part)) box = part.toLowerCase();
    else fn = part;
  }
  if (fn === null || /^(?:ray|url|path)\(/i.test(fn)) return;
  const shape = computedShapeOf(fn, ctx);
  if (!shape) return;
  const text = shapeOutsideText(shape, ctx.scale);
  const computed = box === 'border-box' ? text : `${text} ${box}`;
  if (computed === kept) return;
  style.offsetPathText = written;
  style.passive = { ...style.passive, 'offset-path': computed };
}

/** The most styles `_computedFor` keeps under one parent's style. */
const COMPUTED_PER_PARENT = 256;

/** Whether `Cascade._computedFor` keeps what it works out: a test holds a
 *  build that takes them to one that works every style out. */
let computedKeptOn = true;
export function keepComputedStyles(on: boolean): void {
  computedKeptOn = on;
}

/** How many styles `_computedFor` has taken from what it kept, for a test
 *  to say that some were. */
let computedReused = 0;
export function computedStylesReused(): number {
  return computedReused;
}

/**
 * Which end a property that goes over as `visibility` does is at, `q` of
 * the way between two frames: `display` the end that is not `none` (CSS
 * Display 4, 2.8), `content-visibility` the one that is not `hidden` (CSS
 * Containment 2, 4) and `overlay` the one that is `auto` (CSS Position 4,
 * 3.2), all the way between them, and each end itself at its end and past
 * it; null where neither end, or both, is the one it leaves, and the value
 * goes over at the half-way point as any discrete one does. An animation
 * from `none` to `block` is `block` from its first moment to its last.
 */
function visibilityLike<T extends Record<string, unknown>>(
  field: string,
  a: T,
  b: T,
  q: number,
): T | null {
  const off =
    field === 'display' || field === 'overlay'
      ? 'none'
      : field === 'contentVisibility'
        ? 'hidden'
        : undefined;
  if (off === undefined || (a[field] === off) === (b[field] === off)) {
    return null;
  }
  return q <= 0 ? a : q >= 1 ? b : a[field] === off ? b : a;
}
