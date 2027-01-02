// The stylesheet parser: text in, rules out, error-tolerant the way CSS
// itself is.
//
// **Why this is written rather than imported**, when `htmlparser2` and
// `css-select` were not: ntk brings `postcss`, so a parser was available —
// but postcss is a *tooling* parser. It keeps source positions, comments and
// raws so a transform can print the file back out, and none of that survives
// into a render. What this needs is the opposite: rules already split by
// selector, specificity already computed, declarations already a flat array,
// and the whole thing thrown away when the sheet changes. That is a
// single-pass tokenizer, and going through postcss's AST would mean building
// a large object graph and immediately walking it again.
//
// Selector *matching* is still `css-select`'s (see cascade.ts). Parsing a
// stylesheet is easy; matching `li:nth-child(2n+1) > a[href^="/"]` correctly
// and quickly is not, and that is the part worth importing.
import type { Element } from 'domhandler';

import { parseMath, parseMathNumber, parseMathNumberWith } from './calc.js';
import { hasRandom, representative, validRandoms } from './random.js';
import { specifiedValue, unescapeIdent } from './specified.js';
import { requestKeyed, resolveUrl } from '../url.js';
import { parseContainerPrelude } from './containers.js';
import type { ContainerQuery } from './containers.js';
import {
  isMathFunction,
  parseLength,
  parseStretch,
  splitCommas,
  splitValue,
  trimValue,
} from './values.js';
import {
  closingParen,
  hasIdentFunction,
  validIdents,
  hasTreeCounting,
  hasVar,
  namespacedAttrs,
  unbalanced,
  validVars,
} from './vars.js';
import type { CustomFunction, FunctionItem, FunctionParam } from './vars.js';
import {
  matchesSyntax,
  propertyStatement,
  RELATIVE_LENGTH,
  validSyntax,
} from './syntax.js';
import { linkParamText, parseLinkParam } from './link-params.js';
import { evaluateCondition } from './conditions.js';
import type { Kleene } from './conditions.js';
import { BROWSER_PROPERTIES } from './property-names.js';
import { SVG_PROPERTIES } from './svg-properties.js';
import { cascadeTakes, declaredProperties } from './style.js';

/** One `prop: value` pair, with `!important` already taken off the value. */
export interface Declaration {
  prop: string;
  value: string;
  important: boolean;
  /** A custom property, `--name`, whose name keeps its case. */
  custom?: true;
  /** The value has a `var()` to replace before it is read. */
  vars?: true;
  /** It was written with an escape, read already: `1\31 ` is no number,
   *  though it reads as `11`, which the unitless length quirk asks. */
  escaped?: true;
  /** The computed fields the declaration sets, in place of reading its
   *  value: what an animation comes to between two frames, which no value
   *  written in CSS need be (`Cascade._animatedDeclarations`). */
  computed?: Readonly<Record<string, unknown>>;
  /** A custom property's value a transition or an animation set,
   *  attr()-tainted as an end it runs between was (CSS Values 5, 8.7.2): no
   *  `attr()` is left in it to say so (`Transit.tainted`). */
  tainted?: true;
  /** A custom property's value a `@keyframes` rule set, which no property of
   *  an animation's reads (`ANIMATION_TAINT`). */
  animated?: true;
}

/**
 * A custom property an `@property` rule registers (CSS Properties and
 * Values 1, 3): whether it inherits, and what it is where nothing sets it.
 */
export interface PropertyRule {
  name: string;
  syntax: string;
  inherits: boolean;
  /** Its `initial-value`, or null for none, the guaranteed-invalid value. */
  initial: string | null;
  /** The cascade layer it is in, null for none: the latest layer's rule
   *  of a name is the one that registers it (CSS Cascade 5, 6.4.3). */
  layer?: readonly number[] | null;
  /** The `@media` blocks it sits under, which have to hold for it to
   *  register anything (CSS Properties and Values 1, 3). */
  media?: MediaCondition[][] | null;
}

/**
 * A `@function` rule (CSS Mixins 1, 2.1): a custom function, which a
 * `--name(…)` in a value calls. Which rule a name finds is the cascade's
 * to say: the last of its name whose media hold, in the latest layer.
 */
export interface FunctionRule extends CustomFunction {
  /** As written: a dashed ident, case and all. */
  name: string;
  /** The `@media` blocks the rule sits under, as a style rule's. */
  media: MediaCondition[][] | null;
  /** The cascade layer it is in, as a style rule's. */
  layer: readonly number[] | null;
  /** Whether its body has an `@media` block, which makes what a call
   *  comes to the viewport's to say. */
  readsMedia: boolean;
  /** Whether it has an `@container` block. */
  containers: boolean;
  /** Whether what it comes to is the element's to say: a type, which
   *  computes in the element's units, an `@container`, or a function that
   *  reads the element or what is around the call. */
  readsElement: boolean;
  /** The attributes its `attr()`s name, `*` for one only reading tells. */
  attributes: string[];
}

export interface StyleRule {
  /** One selector — a `a, b` list becomes two rules, so specificity and the
   *  matcher are per-selector rather than per-rule — with what its sheet's
   *  `@namespace`s say written into it (`qualifiedSelector`). */
  selector: string;
  /** It as the sheet has it, where that is another text: for a developer's
   *  tools, as nothing else reads a prefix. */
  written?: string;
  /** Packed (ids, classes, types); comparable as a single number. */
  specificity: number;
  /** Document order, the cascade's last tie-breaker. */
  order: number;
  declarations: Declaration[];
  /** The `@media` blocks this rule sits under, outermost first. Each entry
   *  is one block's comma list, which ORs; the blocks themselves AND. Kept
   *  nested rather than flattened because `(min-width: 40em), print` inside
   *  `(max-width: 60em)` is not the same set as the four conditions in a
   *  row, and flattening cannot tell them apart. */
  media: MediaCondition[][] | null;
  /** The cascade layer this rule is in (CSS Cascade 5): the rank of each
   *  layer on its path, outermost first, in the order the document first
   *  names them. Null for a rule in no layer, which outranks every layer. */
  layer: readonly number[] | null;
  /** The `@container` blocks the rule sits under, outermost first, as its
   *  `@media` blocks are: each block's list ORs, and the blocks AND. Absent
   *  for a rule under none — which is every rule of most documents. */
  containers?: ContainerQuery[][];
  /** Where it was written: the offset of its selector in the text the sheet
   *  was parsed from, comments and all. Absent for a rule no sheet holds. */
  at?: number;
  /** Set for a rule under `@starting-style` (CSS Transitions 2, 3.1): in
   *  the sheet's order with the rest, and matched only for an element's
   *  starting style (`Cascade._startingStyle`). */
  starting?: true;
  /** The `@scope` rules it is in (CSS Cascade 6, 2.5), outermost first.
   *  Its selector is absolute in them: `:scope` is the innermost scope's
   *  root, and a selector that names none has `:where(:scope)` before it,
   *  which adds nothing to its specificity. Absent for a rule in none. */
  scope?: readonly ScopeLevel[];
}

/**
 * One `@scope` rule a style rule is in. `start` and `end` are selector
 * lists, absolute as the rule's own is: a `:scope` in `start` is the root
 * of the scope around this one (none for the outermost, where it is the
 * document's root), and in `end` this scope's root. `end` names the
 * scoping limits, which with what they hold are out of the scope.
 */
export interface ScopeLevel {
  /** Null for an implicit scope, whose root is the parent of the element
   *  that holds `sheet`. */
  start: string | null;
  end: string | null;
  /** The sheet an implicit scope is in, set as it is parsed: its owner is
   *  set as the document places it (`Stylesheet.source`). */
  sheet?: Stylesheet;
}

/** Where a sheet came from, as a developer's tools name it
 *  (`HtmlHandle.styleSheets`). */
export interface SheetSource {
  /** Its own address: a `<link>`'s, or an `@import`'s. Null for one written
   *  in a `<style>`, and for one the host or a page's script made. */
  url: string | null;
  /** The `<style>` or the `<link>` it is. Null for one an `@import` brought
   *  in, and for one the host or a page's script made. */
  element: Element | null;
  /** Its text as it was parsed, which a rule's offsets count in. */
  text: string;
  /** For one an `@import` brought in, the element of the sheet that
   *  started its import chain: where its implicit `@scope` is rooted. */
  owner?: Element | null;
  /** A shadow tree's sheet's place among its tree's own: trees whose
   *  sheets read alike share one parse, and `element` is one tree's, so
   *  the cascade finds each tree's by this (`Cascade.bindShadows`). */
  index?: number;
}

export interface Stylesheet {
  rules: StyleRule[];
  /** Where it came from, set as the document places it: none for the user
   *  agent's, and for a sheet of a host's with no rules in it. */
  source?: SheetSource;
  /** `@import` targets, in order — the host fetches them through the
   *  resource seam and splices the result in ahead of this sheet. Absolute
   *  when the sheet was parsed with a base. */
  imports: string[];
  /** Each import's media query list, where it has one: the condition the
   *  sheet it brings in is under, as though an `@media` block were around
   *  all of it (CSS Cascade 4, 2). Null for an import with none. */
  importConditions: (MediaCondition[] | null)[];
  /** Every width a `@media` rule in this sheet switches on. The renderer
   *  keeps these so a resize can tell "the layout changed" from "the
   *  *cascade* changed", and restyle only when it crossed one. */
  breakpoints: number[];
  /** Whether a `@media` rule in this sheet tests the viewport's height,
   *  which makes a document restyle when the height moves, as a `vh`
   *  does. */
  readsHeight?: boolean;
  /** Whether one tests its aspect ratio, which a width that crosses no
   *  breakpoint can change. */
  readsWidth?: boolean;
  /** The conditions that test the viewport's height or its aspect ratio,
   *  whose answers a resize's media band holds beside the width's
   *  (`Cascade.mediaBand`): `(orientation: portrait)` changes its mind
   *  where the width crosses the height, and at no other step of a drag. */
  sized?: MediaCondition[];
  /** Whether a rule in it is under an `@container`. */
  containers?: boolean;
  /** Whether it names a cascade layer, whose rank is the document's
   *  (`layers`): a sheet that names none parses the same in any place. */
  layered?: boolean;
  /** The `@font-face` rules, in order (see `fonts.ts`). */
  fontFaces: FontFaceRule[];
  /** `@counter-style` rules, in order: a name and its descriptors, which
   *  the cascade reads into counter styles (CSS Counter Styles 3, 3). */
  counterStyles?: {
    prelude: string;
    declarations: Declaration[];
    media: MediaCondition[][] | null;
    /** Its cascade layer, as a `@property`'s (`PropertyRule.layer`). */
    layer: readonly number[] | null;
  }[];
  /** `@font-feature-values` rules, in order (`FeatureValuesRule`). */
  featureValues?: FeatureValuesRule[];
  /** `@font-palette-values` rules (CSS Fonts 4, 9.2), in order: the name
   *  and the descriptors as written, which `Cascade.fontPaletteOf` reads. */
  paletteValues?: {
    prelude: string;
    declarations: Declaration[];
    media: MediaCondition[][] | null;
    layer: readonly number[] | null;
  }[];
  /** `@keyframes` rules, in order (`KeyframesRule`). */
  keyframes?: KeyframesRule[];
  /** The custom properties its `@property` rules register, in order. */
  properties?: PropertyRule[];
  /** Its `@function` rules, in order. */
  functions?: FunctionRule[];
  /** Its `@position-try` rules (CSS Anchor Positioning 1, 4.2), in order:
   *  a name, the declarations of the properties such a rule may set, and
   *  the cascade layer it is in, as a style rule's — the latest layer's
   *  rule of a name being the one that names it. */
  positionTries?: {
    name: string;
    declarations: Declaration[];
    layer: readonly number[] | null;
  }[];
}

/**
 * One `@font-feature-values` rule (CSS Fonts 4, 6.9): the families it is
 * for, lower case, and the numbers each name stands for, by the feature
 * type's block (`stylistic`, `styleset`, `character-variant`, `swash`,
 * `ornaments`, `annotation`).
 */
export interface FeatureValuesRule {
  families: string[];
  values: [type: string, name: string, numbers: number[]][];
  /** Its cascade layer, as a `@property`'s (`PropertyRule.layer`): a name
   *  of a later layer's rule goes over one of an earlier layer's. */
  layer?: readonly number[] | null;
}

const FEATURE_TYPES = new Set([
  'stylistic',
  'styleset',
  'character-variant',
  'swash',
  'ornaments',
  'annotation',
]);

/** A `@font-feature-values` rule's prelude and block, or null for one whose
 *  families are no list of names. A name with a value that is no list of
 *  whole numbers at or above nought is left out. */
function parseFeatureValues(
  prelude: string,
  block: string,
): FeatureValuesRule | null {
  const families: string[] = [];
  for (const part of prelude.split(',')) {
    const name = part
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2')
      .replace(/\s+/g, ' ')
      .toLowerCase();
    if (!name) return null;
    families.push(name);
  }
  const values: FeatureValuesRule['values'] = [];
  const blocks = /@([-a-zA-Z]+)\s*\{([^}]*)\}/g;
  for (let m = blocks.exec(block); m; m = blocks.exec(block)) {
    const type = m[1].toLowerCase();
    if (!FEATURE_TYPES.has(type)) continue;
    for (const declaration of m[2].split(';')) {
      const at = declaration.indexOf(':');
      if (at < 0) continue;
      const name = unescapeIdent(declaration.slice(0, at).trim());
      const words = declaration
        .slice(at + 1)
        .trim()
        .split(/\s+/);
      if (!name || !words.every((w) => /^\d+$/.test(w))) continue;
      values.push([type, name, words.map(Number)]);
    }
  }
  return { families, values };
}

/**
 * One `@keyframes` rule (CSS Animations 1, 3): the frames of the animation
 * an `animation-name` names. Which rule a name finds is the cascade's to
 * say (`Cascade.keyframes`): the last of its name whose media hold, in the
 * latest layer, and never a prefixed one over one that is not.
 */
export interface KeyframesRule {
  /** As written: a name is case-sensitive, as a custom ident is. */
  name: string;
  /** `@-webkit-keyframes`, which Chrome reads and which never takes the
   *  place of an `@keyframes` of the same name, wherever either comes. */
  prefixed: boolean;
  /** The frames in the order written, which is the order two at one
   *  offset cascade in. */
  frames: Keyframe[];
  /** The `@media` blocks the rule sits under, as a style rule's. */
  media: MediaCondition[][] | null;
  /** The cascade layer the rule is in, as a style rule's. */
  layer: readonly number[] | null;
  /** Whether it is a script's effect's, whose keyframes at one offset are
   *  each their own (`addTrackFrame`). */
  script?: true;
}

/** One frame of a `@keyframes`: a block of declarations at the offsets its
 *  selector names. */
export interface Keyframe {
  /** Where in an iteration the frame is, 0 to 1: one per selector in its
   *  list, `from` 0 and `to` 1. */
  offsets: number[];
  /** How its values composite onto the value under them (Web Animations
   *  1, 5.4.4), where a script's keyframe says; the animation's where not. */
  composite?: 'replace' | 'add' | 'accumulate';
  /** The selectors in its list that are timeline offsets, a range's name
   *  and a percentage of it (`cover 0%`), placed only on a view timeline
   *  (Scroll-driven Animations 1, 4.4); none where it has none. */
  ranges?: { name: string; pct: number }[];
  /** What the frame sets: no `!important` one, which a frame ignores, and
   *  none of the animation's or a transition's own properties. */
  declarations: Declaration[];
  /** The `animation-timing-function` the frame eases to the next one by,
   *  as written; null where it gives none and the animation's is used. */
  easing: string | null;
}

/**
 * One `@font-face` (CSS Fonts 4, 4): a face of a family, and where to get
 * it. The descriptors are kept to what choosing and registering a face
 * reads — `font-display` and the feature descriptors are not.
 */
export interface FontFaceRule {
  /** The family as the document names it, unquoted. */
  family: string;
  /** The entries of `src`, in order, which is the order they are tried in:
   *  a `url()` with its `format()` hint lowercased, or the name a `local()`
   *  asks the system for. */
  sources: FontFaceSource[];
  /** The weights the face covers: `[400, 400]` for a static regular, a
   *  range for a variable face. */
  weight: [number, number];
  /** Whether the rule named no weight: the descriptor is then `auto`, the
   *  weights its file has (CSS Fonts 4, 4.3), which a variable face is set
   *  across while it is matched as the `normal` it was always matched as
   *  (`ranged` in `fonts.ts`). */
  weightUnset?: true;
  style: 'normal' | 'italic';
  /** Whether the face was declared `oblique` rather than `italic`: both are
   *  a slanted face to an engine, and CSS matches them apart (CSS Fonts 4,
   *  5.2) — an italic falls back to an oblique face where the family has no
   *  italic one, unless `font-synthesis-style: oblique-only` says not to.
   *  Absent for any other face. */
  oblique?: true;
  /** The widths the face covers, as `font-stretch` percentages: `[75, 75]`
   *  for a condensed face, a range for a variable one. Null for `auto`,
   *  which is matched as `normal` and sets no bound on a `wdth` axis
   *  (CSS Fonts 4, 4.4). */
  stretch: [number, number] | null;
  /** Code point ranges, inclusive; null for every code point. */
  unicodeRange: [number, number][] | null;
  /** The `@media` blocks the rule sits under, as a style rule's. */
  media: MediaCondition[][] | null;
  /** `size-adjust` (CSS Fonts 5, 4.12): what the face's glyphs and metrics
   *  are scaled by, a fraction — absent for 100%. */
  sizeAdjust?: number;
  /** `ascent-override`, `descent-override` and `line-gap-override` (CSS
   *  Fonts 5, 4.11): the metric as a fraction of the font size, in place
   *  of the face's own — absent for `normal`, the face's own. */
  ascentOverride?: number;
  descentOverride?: number;
  lineGapOverride?: number;
  /** The matching descriptors as the rule wrote them, the last of each that
   *  was read: what `FontFace`'s attributes serialize, as they were
   *  specified (CSS Font Loading 3, 2.1), where the fields above are what
   *  matching reads, a range in order and an oblique an italic. */
  written?: {
    style?: string;
    weight?: string;
    stretch?: string;
    display?: string;
    featureSettings?: string;
    variationSettings?: string;
    sizeAdjust?: string;
    ascentOverride?: string;
    descentOverride?: string;
    lineGapOverride?: string;
  };
  /** `font-feature-settings` (CSS Fonts 4, 4.8): the features text in the
   *  face is set with, under what the text's own style asks for (CSS Fonts
   *  4, 7.2's precedence); absent for `normal`. */
  features?: Readonly<Record<string, number>>;
  /** `font-variation-settings` (CSS Fonts 4, 4.9): the point on the
   *  face's axes text in it is set at, under what the text's own style
   *  asks for (7.2); absent for `normal`. */
  variations?: Readonly<Record<string, number>>;
}

export type FontFaceSource =
  /** Its address with what its `url()`'s request URL modifiers say after it
   *  (`requestKeyed`). */
  | { url: string; format: string | null }
  /** `local(Arial)`: a face the system has, by name and unquoted. */
  | { local: string }
  /** The font itself, which only a `new FontFace` hands over. */
  | { bytes: Uint8Array };

/** The tests this evaluates live, all of which must hold: bounds on the
 *  width, the height, the resolution and the aspect ratio, a colour
 *  scheme, and a preference for motion. A query's `or` is more than one
 *  condition, and its `not` the bounds on the other side, the other scheme
 *  or the other preference (`parseMediaQuery`). Anything else — `print`,
 *  `hover`, `forced-colors` — is decided once, at parse time, by
 *  `staticPass`. */
export interface MediaCondition {
  min?: number;
  max?: number;
  /** The viewport's height, as `min`/`max` its width: `min-height`,
   *  `max-height` and a range on `height` (Media Queries 4, 4.2). */
  minHeight?: number;
  maxHeight?: number;
  /** The display's resolution in dots per CSS pixel, its scale: `min-`
   *  and `max-resolution`, and WebKit's `-webkit-min-device-pixel-ratio`,
   *  which a design writes to swap in its high-DPI images. */
  minResolution?: number;
  maxResolution?: number;
  /** The viewport's width over its height: `aspect-ratio` and its `min-`
   *  and `max-`, the device's the viewport's too, and `orientation`, which
   *  is landscape where the width is the greater. */
  minAspect?: number;
  maxAspect?: number;
  /** The screen's, as `min`, `max` and the aspect bounds are the
   *  viewport's: `device-width`, `device-height` and `device-aspect-ratio`,
   *  the Web-exposed screen area's (Media Queries 4, appendix A), which is
   *  the viewport where nothing says what the screen is (`mediaMatches`'
   *  `screen`). A frame's document is answered with the page's. */
  minDevice?: number;
  maxDevice?: number;
  minDeviceHeight?: number;
  maxDeviceHeight?: number;
  minDeviceAspect?: number;
  maxDeviceAspect?: number;
  /** Bounds of a size in a viewport unit, `(width: calc(200vh + 5em))`,
   *  which no number holds before the viewport is known: each measured as
   *  the query is matched, `shift` past it for a strict bound. */
  relative?: RelativeBound[];
  /** `prefers-color-scheme`, answered from the palette in force. */
  scheme?: 'light' | 'dark';
  /** `prefers-reduced-motion`, answered from the desktop's setting
   *  (`mediaMatches`' `reducedMotion`). */
  motion?: 'reduce' | 'no-preference';
  /** `prefers-contrast`, `prefers-reduced-transparency` and
   *  `prefers-reduced-data`, answered from what the reader prefers
   *  (`ReaderPreferences`): for each that is tested, the values it holds
   *  under. */
  reader?: ReaderTests;
  /** `scripting`, answered from whether the host runs the document's
   *  scripts (`mediaMatches`' `scripting`): `enabled` or `none`, since
   *  `initial-only` holds for neither. */
  scripting?: 'enabled' | 'none';
  /** How many segments the viewport is cut into across and down by a fold
   *  or a hinge (CSS Viewport Segments 1, 4): `horizontal-` and
   *  `vertical-viewport-segments`, answered from `mediaMatches`' `display`. */
  minColumns?: number;
  maxColumns?: number;
  minRows?: number;
  maxRows?: number;
  /** `device-posture` (Device Posture API, 2.3), answered from
   *  `mediaMatches`' `display`. */
  posture?: 'continuous' | 'folded';
  /** Set when the query could not be evaluated as any of these tests:
   *  `true` keeps the rule, `false` drops it, and neither depends on the
   *  viewport or the theme. */
  staticPass?: boolean;
}

/** What the reader prefers, past the colour scheme: what the user
 *  preference features are answered from. A page sets each for itself
 *  through `navigator.preferences` (Media Queries 5, 13). */
export interface ReaderPreferences {
  reducedMotion: boolean;
  contrast: string;
  reducedTransparency: string;
  reducedData: string;
}

type ReaderFeature = 'contrast' | 'reducedTransparency' | 'reducedData';
type ReaderTests = Partial<Record<ReaderFeature, readonly string[]>>;

/** The features of `MediaCondition.reader`, each by its name in a query,
 *  with every value it takes, `no-preference` first. */
const READER_FEATURES = new Map<string, [ReaderFeature, readonly string[]]>([
  [
    'prefers-contrast',
    ['contrast', ['no-preference', 'more', 'less', 'custom']],
  ],
  [
    'prefers-reduced-transparency',
    ['reducedTransparency', ['no-preference', 'reduce']],
  ],
  ['prefers-reduced-data', ['reducedData', ['no-preference', 'reduce']]],
]);

/** What a reader who said nothing prefers, past less motion. */
export function readerPreferences(
  reducedMotion: boolean,
  said?: Partial<ReaderPreferences> | null,
): ReaderPreferences {
  return {
    reducedMotion,
    contrast: 'no-preference',
    reducedTransparency: 'no-preference',
    reducedData: 'no-preference',
    ...said,
  };
}

/** What a reader prefers as text, two alike only where every query is
 *  answered alike. */
export function readerKey(reader: boolean | ReaderPreferences): string {
  return typeof reader === 'boolean'
    ? String(reader)
    : `${reader.reducedMotion} ${reader.contrast} ${reader.reducedTransparency} ${reader.reducedData}`;
}

/** A size's bound in a viewport unit: its value as written, and which
 *  bound it is, a lower one where it starts `min`. */
export interface RelativeBound {
  bound: Bound;
  value: string;
  shift: number;
}

/** A length in a viewport unit, which a media query measures as it is
 *  matched (`RelativeBound`), and one in a container unit, which a media
 *  query has no container for and reads as the small viewport's (CSS
 *  Conditional 5, 3.4). */
const VIEWPORT_LENGTH = /(?:\d|\.)(?:[sld]?v|cq)(?:w|h|i|b|min|max)(?![\w-])/i;

const IMPORTANT_RE = /!\s*important\s*$/i;

/** A layer's name: identifiers joined by dots. */
const LAYER_NAME =
  /^-?[_a-zA-Z\u00a0-\uffff][\w\u00a0-\uffff-]*(?:\.-?[_a-zA-Z\u00a0-\uffff][\w\u00a0-\uffff-]*)*$/;

/** The at-rules that are rules with a block — which an `@import` after them
 *  is too late for. */
const BLOCK_AT_RULES = new Set([
  'media',
  'starting-style',
  'supports',
  'font-face',
  'page',
  'keyframes',
  '-webkit-keyframes',
  'counter-style',
  'layer',
  'container',
  'property',
  'font-feature-values',
  'function',
  'position-try',
]);

/** The properties a `@position-try` rule may set (CSS Anchor Positioning
 *  1, 4.2): the insets, the margins, the sizes, the self-alignment, and
 *  `position-anchor` and `position-area`. */
const POSITION_TRY_PROPS =
  /^(?:top|right|bottom|left|inset(?:-(?:block|inline)(?:-(?:start|end))?)?|margin(?:-(?:top|right|bottom|left|(?:block|inline)(?:-(?:start|end))?))?|(?:min-|max-)?(?:width|height|block-size|inline-size)|(?:align|justify|place)-self|position-anchor|position-area)$/;

/**
 * Parse a stylesheet. `order` continues across sheets, so the caller passes
 * a running counter and the cascade's document-order tie-break holds across
 * the whole document rather than restarting per `<style>`.
 *
 * The structure is CSS Syntax's: an at-rule is an at-keyword up to its `;`
 * or its block, a style rule is everything up to its block, and what lies
 * between is read a component value at a time — a string, an escape, a
 * bracketed block with its match — so a brace or a semicolon in a string, in
 * an escape or inside brackets never ends anything. A rule whose selector is
 * not one is dropped whole, and so is a group with any selector in it that
 * is not one (CSS 2.1 4.1.7).
 */
/**
 * What CSS's tokenizer reads of a text (CSS Syntax 3, 3.3, "preprocess the
 * input stream"): a NULL, and a surrogate that is half of no pair, are
 * U+FFFD. One code unit for one, so every offset into the text holds.
 */
export function cssInput(text: string): string {
  return /[\0\ud800-\udfff]/.test(text)
    ? text.replace(
        /\0|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
        '\ufffd',
      )
    : text;
}

/** The cascade layer a sheet is parsed inside, where an `@import` put it
 *  in one: the ranks down to it and its full name. */
export interface ImportLayer {
  ranks: readonly number[];
  path: string;
}

/** A layer's ranks and full name, named for the first time in `layers` if
 *  it has not been, inside `outer`: what `enter` does in a parse, for what
 *  is ranked outside one (`importHead`). One with no name is named by its
 *  rank, which is no other layer's. */
export function rankLayer(
  name: string | null,
  layers: Map<string, number>,
  outer: ImportLayer | null,
): ImportLayer {
  const ranks = outer ? [...outer.ranks] : [];
  let full = outer?.path ?? '';
  for (const part of (name ?? `\u0000${layers.size}`).split('.')) {
    full = full ? `${full}.${part}` : part;
    let rank = layers.get(full);
    if (rank === undefined) {
      rank = layers.size;
      layers.set(full, rank);
    }
    ranks.push(rank);
  }
  return { ranks, path: full };
}

/** One of the statements a sheet opens with that ranks layers or brings a
 *  sheet in (`importHead`). */
export type ImportStep =
  | { layers: string[] }
  | {
      /** Resolved, with the request URL modifiers its `url()` says after
       *  it (`requestKeyed`): an address is `corsOfKey`'s. */
      url: string;
      /** As `Stylesheet.importConditions` has it, `false` where no query
       *  of it can hold, which brings nothing in. */
      conditions: MediaCondition[] | null | false;
      /** `layer(name)`'s name, null for a bare `layer`, false for none. */
      layer: string | null | false;
      /** `scope(…)`'s prelude, as an `@scope` rule's, or null for none. */
      scope: string | null;
    };

/**
 * The `@layer` statements and `@import`s a sheet opens with, in their
 * order: what ranks layers before the sheet's own rules do, and where each
 * imported sheet's layers are ranked (CSS Cascade 5, 2.2 and 6.4.3). An
 * import's layer is ranked where the `@import` stands, and so are the
 * layers the sheet it brings in names, ahead of every layer the importing
 * sheet names after it, which only parsing the imported sheet in that place
 * can rank: the host reads these, ranks and parses each import, and then
 * the sheet (`_placeImports`).
 */
export function importHead(text: string, base: string | null): ImportStep[] {
  if (!/@import/i.test(text)) return [];
  text = withoutComments(cssInput(text), false);
  const steps: ImportStep[] = [];
  let i = 0;
  while (i < text.length) {
    i = skipTrivia(text, i);
    if (text[i] !== '@' || !startsIdent(text, i + 1)) {
      // a style rule closes the imports where it is one: a rule whose
      // selectors are none is dropped as though never written, as the parse
      // drops it (CSS Syntax 3, "parse a stylesheet's contents")
      const blockAt = scanTo(text, i, '{');
      if (blockAt >= text.length) break;
      const selectors = rawSelectors(trimSelector(text.slice(i, blockAt)));
      const none: SelectorNamespaces = { prefixes: null, fallback: null };
      if (selectors?.every((s) => qualifiedSelector(s, none) !== null)) break;
      i = readBlock(text, blockAt).end;
      continue;
    }
    const at = readAtRule(text, i);
    i = at.end;
    const name = at.name.toLowerCase();
    if (name === 'charset') continue;
    if (name === 'layer' && at.block === null) {
      const names = at.prelude
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (names.length && names.every((part) => LAYER_NAME.test(part))) {
        steps.push({ layers: names });
      }
      continue;
    }
    if (name !== 'import') {
      // as a parse has it: a `@namespace` and a rule close the imports,
      // and an at-rule nobody knows is dropped as though never written
      if (name === 'namespace') break;
      if (at.block !== null && BLOCK_AT_RULES.has(name)) break;
      continue;
    }
    const url = importUrl(at.prelude, base);
    if (!url) continue;
    const after = importLayerOf(importTarget(at.prelude)?.rest ?? '');
    steps.push({
      url,
      conditions: importConditions(at.prelude),
      layer: after.layer,
      scope: importScopeOf(after.rest).scope,
    });
  }
  return steps;
}

export function parseStylesheet(
  text: string,
  startOrder = 0,
  /** The document's layers, by their full names, ranked in the order the
   *  document first names them: one map across all of its sheets, since a
   *  layer one sheet names first is the same layer in the next. */
  layers: Map<string, number> = new Map(),
  /** The URL the sheet's own relative URLs resolve against — its own, or
   *  the document's for a `<style>` — or null to leave them as written.
   *  Every `url()`, `@import` and `@font-face` source comes out absolute. */
  base: string | null = null,
  /** The media queries the whole sheet is under, outermost first: the ones
   *  of the `@import` that brought it in, and of the imports that brought
   *  that sheet in. Every rule and face in it is under them, as one inside
   *  an `@media` block is under the block's. */
  under: MediaCondition[][] | null = null,
  /** The layer the whole sheet is in, where an `@import` put it in one: its
   *  rules are in it, and the layers it names inside it. */
  outer: ImportLayer | null = null,
  /** The preludes of the scopes the whole sheet is in, outermost first: its
   *  import's `scope()`, and those of the imports around that. */
  within: readonly string[] | null = null,
): Stylesheet {
  const cuts: number[] = [];
  // a byte order mark a host left on the text is no part of it, as CSS's
  // decode takes it off (CSS Syntax 3, 3.2): `fs.readFileSync(…, 'utf8')`
  // keeps it, and the first rule's selector was no selector. A space, so
  // that every rule is where it was written (`StyleRule.at`)
  if (text.charCodeAt(0) === 0xfeff) text = ` ${text.slice(1)}`;
  text = withoutComments(cssInput(text), false, cuts);
  const sheet: Stylesheet = {
    rules: [],
    imports: [],
    importConditions: [],
    breakpoints: [],
    fontFaces: [],
  };
  let order = startOrder;
  const breakpoints = new Set<number>();
  /** What a media query list tests that a resize has to restyle for: the
   *  widths it changes its mind at, and whether it reads the height. */
  const note = (conditions: MediaCondition[]): void => {
    for (const c of conditions) {
      // the screen's, which is the viewport where the document is drawn
      // at the top, as `device-width` is a page's
      for (const at of [c.min, c.minDevice]) {
        if (at !== undefined) breakpoints.add(at);
      }
      for (const at of [c.max, c.maxDevice]) {
        if (at !== undefined) breakpoints.add(at + MAX_EDGE);
      }
      if (c.relative) {
        // a length in a viewport unit, which either side moves
        sheet.readsHeight = true;
        sheet.readsWidth = true;
        (sheet.sized ??= []).push(c);
      } else if (
        c.minHeight !== undefined ||
        c.maxHeight !== undefined ||
        c.minDeviceHeight !== undefined ||
        c.maxDeviceHeight !== undefined
      ) {
        sheet.readsHeight = true;
        (sheet.sized ??= []).push(c);
      } else if (
        c.minAspect !== undefined ||
        c.maxAspect !== undefined ||
        c.minDeviceAspect !== undefined ||
        c.maxDeviceAspect !== undefined
      ) {
        sheet.readsHeight = true;
        sheet.readsWidth = true;
        (sheet.sized ??= []).push(c);
      }
    }
  };
  for (const conditions of under ?? []) note(conditions);
  // `@import` counts only ahead of every other rule, `@charset` aside
  let importsAllowed = true;
  // and `@namespace` after those and ahead of the rest (CSS Namespaces 3):
  // what it declares, for the selectors and the `attr()`s in the sheet's rules
  let namespacesAllowed = true;
  const names: SelectorNamespaces = { prefixes: null, fallback: null };

  /** A layer's rank, named for the first time if it has not been. */
  const rankOf = (name: string): number => {
    let rank = layers.get(name);
    if (rank === undefined) {
      rank = layers.size;
      layers.set(name, rank);
    }
    return rank;
  };
  /** The path of ranks down to a layer, `a.b` inside `outer` being three
   *  levels, and the layer's full name. */
  const enter = (
    name: string,
    layer: readonly number[] | null,
    path: string,
  ): [number[], string] => {
    sheet.layered = true;
    const ranks = layer ? [...layer] : [];
    let full = path;
    for (const part of name.split('.')) {
      full = full ? `${full}.${part}` : part;
      ranks.push(rankOf(full));
    }
    return [ranks, full];
  };
  // how many `@starting-style` blocks the rule being read is under
  let starting = 0;
  // the `@scope` rules the rule being read is in, outermost first
  let scopes: ScopeLevel[] | null = null;

  /** An `@scope` rule's levels, with the ones around it: null where its
   *  prelude is none. `parents` are the selectors of a style rule it is
   *  nested in, which its start is relative to. */
  const scopeLevels = (
    prelude: string,
    parents: string[] | null,
  ): ScopeLevel[] | null => {
    const read = scopePrelude(prelude);
    if (!read) return null;
    let start: string | null;
    if (read.start === null) {
      // nested in a style rule, its root is what the rule matches
      start = parents ? parents.join(', ') : null;
    } else if (parents) {
      const inner = nestedSelectors(read.start, parents);
      if (!inner) return null;
      start = inner.join(', ');
    } else if (scopes) {
      start = scopedList(read.start);
    } else {
      const own = splitTopLevel(read.start, ',').map(trimSelector);
      if (own.some((part) => !part || /^[>+~]/.test(part))) return null;
      start = rawSelectors(read.start)?.join(', ') ?? null;
    }
    if (start === null && read.start !== null) return null;
    const end = read.end === null ? null : scopedList(read.end);
    if (end === null && read.end !== null) return null;
    const level: ScopeLevel = { start, end };
    if (start === null) level.sheet = sheet;
    return [...(scopes ?? []), level];
  };
  /** An `@scope` rule's body read in its levels: its declarations are its
   *  root's, `:where(:scope)`'s, and its rules are relative to the root. */
  const scopeBody = (
    levels: ScopeLevel[],
    body: string,
    media: MediaCondition[][] | null,
    layer: readonly number[] | null,
    path: string,
    containers: ContainerQuery[][] | null,
    origin: number,
  ): void => {
    const was = scopes;
    scopes = levels;
    const { declarations, nested } = splitNested(body);
    const root = [':where(:scope)'];
    emit(root, parseDeclarations(declarations), media, layer, containers, [
      origin,
    ]);
    for (const item of nested) {
      if (item.kind === 'declarations') {
        emit(root, parseDeclarations(item.text), media, layer, containers, [
          origin + item.at,
        ]);
      } else if (item.kind === 'rule') {
        const list = scopedList(item.prelude);
        const selectors = list === null ? null : rawSelectors(list);
        if (!selectors?.every((s) => qualifiedSelector(s, names) !== null)) {
          continue;
        }
        styleRule(
          selectors,
          item.body,
          media,
          layer,
          path,
          0,
          containers,
          [origin + item.at],
          origin + item.blockAt,
        );
      } else {
        const end = readAtRule(body, item.at).end;
        walk(
          body.slice(item.at, end),
          media,
          layer,
          path,
          containers,
          origin + item.at,
        );
      }
    }
    scopes = was;
  };

  const walk = (
    source: string,
    media: MediaCondition[][] | null,
    layer: readonly number[] | null = null,
    path = '',
    containers: ContainerQuery[][] | null = null,
    /** Where `source` starts in the sheet's text. */
    origin = 0,
  ): void => {
    let i = 0;
    const n = source.length;
    while (i < n) {
      i = skipTrivia(source, i);
      if (i >= n) break;

      if (source[i] === '@' && startsIdent(source, i + 1)) {
        const at = readAtRule(source, i);
        i = at.end;
        const name = at.name.toLowerCase();
        if (name === 'charset') continue;
        if (name === 'namespace') {
          const declared = namespacesAllowed
            ? namespaceRule(at.prelude, at.block)
            : null;
          if (declared) {
            importsAllowed = false;
            if (declared.prefix === null) names.fallback = declared.url;
            else
              (names.prefixes ??= new Map()).set(declared.prefix, declared.url);
          }
          continue;
        }
        if (name === 'import') {
          if (importsAllowed && media === under) {
            const url = importUrl(at.prelude, base);
            const conditions = importConditions(at.prelude);
            if (url && conditions !== false) {
              sheet.imports.push(url);
              sheet.importConditions.push(conditions);
            }
          }
          continue;
        }
        // Only a rule that is one closes the imports: `@media;`, `@page;`
        // and an at-rule nobody knows are dropped as though never written.
        if (at.block !== null && BLOCK_AT_RULES.has(name)) {
          importsAllowed = false;
          namespacesAllowed = false;
        }
        if (name === 'media' && at.block !== null) {
          const conditions = parseMediaQuery(at.prelude);
          note(conditions);
          // A nested `@media` intersects with the one above it; pushing a
          // level rather than merging keeps "all of these blocks hold" exact
          // when two of them overlap.
          walk(
            at.block,
            media ? [...media, conditions] : [conditions],
            layer,
            path,
            containers,
            origin + at.blockAt,
          );
        } else if (name === 'container' && at.block !== null) {
          // a level of its own, as a nested `@media` is
          const queries = parseContainerPrelude(at.prelude);
          if (queries) {
            sheet.containers = true;
            walk(
              at.block,
              media,
              layer,
              path,
              containers ? [...containers, queries] : [queries],
              origin + at.blockAt,
            );
          }
        } else if (name === 'supports' && at.block !== null) {
          // Everything in a `@supports` block is markup this renderer either
          // understands or ignores per-declaration, so entering it is closer
          // to right than skipping it — but for a condition it can answer
          // false (`supportsCondition`)
          if (supportsCondition(at.prelude, undefined, names) !== false) {
            walk(at.block, media, layer, path, containers, origin + at.blockAt);
          }
        } else if (name === 'starting-style' && at.block !== null) {
          // its style rules are the starting style's, and what else it
          // holds — an `@keyframes`, an `@font-face`, a `@layer` — is the
          // sheet's as anywhere (CSS Transitions 2, 3.1)
          if (!at.prelude.trim()) {
            starting += 1;
            walk(at.block, media, layer, path, containers, origin + at.blockAt);
            starting -= 1;
          }
        } else if (name === 'layer') {
          // `@layer a, b;` names layers, and so fixes their order, and
          // `@layer a { … }` puts rules in one; one with no name is a layer
          // of its own. Tailwind 4 writes all of its CSS in four of them.
          const names = at.prelude
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean);
          if (!names.every((part) => LAYER_NAME.test(part))) continue;
          if (at.block === null) {
            for (const part of names) enter(part, layer, path);
          } else if (names.length <= 1) {
            // one with no name is named by its rank, which is no other
            // layer's in any of the document's sheets
            const [ranks, full] = enter(
              names[0] ?? `\u0000${layers.size}`,
              layer,
              path,
            );
            walk(at.block, media, ranks, full, containers, origin + at.blockAt);
          }
        } else if (name === 'scope' && at.block !== null) {
          const levels = scopeLevels(at.prelude, null);
          if (levels) {
            scopeBody(
              levels,
              at.block,
              media,
              layer,
              path,
              containers,
              origin + at.blockAt,
            );
          }
        } else if (name === 'font-face' && at.block !== null) {
          const face = parseFontFace(at.block, base, media);
          if (face) sheet.fontFaces.push(face);
        } else if (name === 'property') {
          const registered = parseProperty(at.prelude, at.block);
          if (registered) {
            (sheet.properties ??= []).push({ ...registered, layer, media });
          }
        } else if (name === 'position-try' && at.block !== null) {
          // a dashed name, and of its declarations those of the properties
          // a position option sets, without `!important`
          const named = at.prelude.trim();
          if (/^--\S+$/.test(named)) {
            (sheet.positionTries ??= []).push({
              name: named,
              declarations: parseDeclarations(at.block).filter(
                (d) => !d.important && POSITION_TRY_PROPS.test(d.prop),
              ),
              layer,
            });
          }
        } else if (name === 'function' && at.block !== null) {
          const fn = parseFunction(at.prelude, at.block, note, base);
          if (fn?.containers) sheet.containers = true;
          if (fn) (sheet.functions ??= []).push({ ...fn, media, layer });
        } else if (name === 'font-feature-values' && at.block !== null) {
          const rule = parseFeatureValues(at.prelude, at.block);
          if (rule) (sheet.featureValues ??= []).push({ ...rule, layer });
        } else if (name === 'font-palette-values' && at.block !== null) {
          (sheet.paletteValues ??= []).push({
            prelude: at.prelude,
            declarations: parseDeclarations(at.block),
            media,
            layer,
          });
        } else if (name === 'counter-style' && at.block !== null) {
          (sheet.counterStyles ??= []).push({
            prelude: at.prelude,
            declarations: parseDeclarations(at.block),
            media,
            layer,
          });
        } else if (
          (name === 'keyframes' || name === '-webkit-keyframes') &&
          at.block !== null
        ) {
          const keyframes = parseKeyframes(at.prelude, at.block);
          if (keyframes) {
            // a frame's `url()` is the sheet's, as a rule's is (`emit`)
            if (base !== null) {
              for (const frame of keyframes.frames) {
                for (const d of frame.declarations) {
                  d.value = absoluteUrls(d.value, base);
                }
              }
            }
            (sheet.keyframes ??= []).push({
              ...keyframes,
              prefixed: name !== 'keyframes',
              media,
              layer,
            });
          }
        }
        // @page, and an at-rule nobody knows: nothing to do, and the block
        // was already consumed.
        continue;
      }

      // A style rule runs to its block, whatever comes first: a stray `;`
      // or an `@` that names nothing is part of its selector, which then is
      // not one, and the rule goes with it.
      const blockAt = scanTo(source, i, '{');
      if (blockAt >= n) break;
      let prelude = trimSelector(source.slice(i, blockAt));
      const block = readBlock(source, blockAt);
      const written: number[] = [];
      // in an `@scope`, under an `@media` or a layer in it, still relative
      // to the scope's root
      if (scopes) prelude = scopedList(prelude) ?? '';
      const selectors = rawSelectors(prelude, written);
      // (a scoped selector's text is no longer the sheet's: its rule is
      // where its prelude starts)
      if (scopes) written.fill(0);
      for (let k = 0; k < written.length; k += 1) written[k] += origin + i;
      i = block.end;
      // a prefix no `@namespace` above declares makes the selector none,
      // and what is nested in it goes with it
      if (!selectors?.every((s) => qualifiedSelector(s, names) !== null)) {
        continue;
      }
      importsAllowed = false;
      namespacesAllowed = false;
      styleRule(
        selectors,
        block.body,
        media,
        layer,
        path,
        0,
        containers,
        written,
        origin + blockAt + 1,
      );
    }
  };

  /**
   * A style rule, and the rules nested in it (CSS Nesting 1): a rule inside
   * a rule's block is relative to it, `&` standing for it and a selector
   * without one a descendant of it, and an `@media`, `@supports` or
   * `@layer` inside one holds declarations for the same selectors, under
   * its condition. Tailwind 4 writes its variants so — `md:flex` is
   * `.md\:flex { @media (width >= 48rem) { display: flex } }`, and
   * `hover:` is `&:hover` — and they were dropped with the rule. Each
   * nested rule comes after its parent's declarations in the cascade's
   * order, as it comes after them in the sheet.
   */
  const styleRule = (
    selectors: string[],
    body: string,
    media: MediaCondition[][] | null,
    layer: readonly number[] | null,
    path: string,
    depth: number,
    containers: ContainerQuery[][] | null,
    /** Where each selector starts in the sheet's text, or one place for
     *  them all: a block nested in a rule is where it is, whatever selector
     *  it is for. */
    written: readonly number[],
    /** Where `body` starts in the sheet's text. */
    bodyAt: number,
  ): void => {
    // the plain case, a block with nothing nested in it
    if (!body.includes('{')) {
      emit(
        selectors,
        parseDeclarations(body),
        media,
        layer,
        containers,
        written,
      );
      return;
    }
    const { declarations, nested } = splitNested(body);
    emit(
      selectors,
      parseDeclarations(declarations),
      media,
      layer,
      containers,
      written,
    );
    if (depth >= MAX_NESTING) return;
    for (const item of nested) {
      const deeper = (
        at: string[],
        block: string,
        within: MediaCondition[][] | null,
        ranks: readonly number[] | null,
        named: string,
        under: ContainerQuery[][] | null,
      ): void =>
        styleRule(
          at,
          block,
          within,
          ranks,
          named,
          depth + 1,
          under,
          [bodyAt + item.at],
          bodyAt + item.blockAt,
        );
      if (item.kind === 'declarations') {
        // after the rules before them, for what the rule itself matches
        emit(
          selectors,
          parseDeclarations(item.text),
          media,
          layer,
          containers,
          [bodyAt + item.at],
        );
        continue;
      }
      if (item.kind === 'rule') {
        const inner = nestedSelectors(item.prelude, selectors);
        if (inner) deeper(inner, item.body, media, layer, path, containers);
        continue;
      }
      const name = item.name.toLowerCase();
      if (item.block === null) continue;
      if (name === 'media') {
        const conditions = parseMediaQuery(item.prelude);
        note(conditions);
        deeper(
          selectors,
          item.block,
          media ? [...media, conditions] : [conditions],
          layer,
          path,
          containers,
        );
      } else if (name === 'container') {
        const queries = parseContainerPrelude(item.prelude);
        if (queries) {
          sheet.containers = true;
          deeper(
            selectors,
            item.block,
            media,
            layer,
            path,
            containers ? [...containers, queries] : [queries],
          );
        }
      } else if (name === 'supports') {
        if (supportsCondition(item.prelude, undefined, names) !== false) {
          deeper(selectors, item.block, media, layer, path, containers);
        }
      } else if (
        name === 'layer' &&
        (!item.prelude.trim() || LAYER_NAME.test(item.prelude.trim()))
      ) {
        // one with no name is a layer of its own, named by its rank, as at
        // the top of a sheet: it was dropped with what it held
        const [ranks, full] = enter(
          item.prelude.trim() || `\u0000${layers.size}`,
          layer,
          path,
        );
        deeper(selectors, item.block, media, ranks, full, containers);
      } else if (name === 'starting-style' && !item.prelude.trim()) {
        starting += 1;
        deeper(selectors, item.block, media, layer, path, containers);
        starting -= 1;
      } else if (name === 'scope') {
        const levels = scopeLevels(item.prelude, selectors);
        if (levels) {
          scopeBody(
            levels,
            item.block,
            media,
            layer,
            path,
            containers,
            bodyAt + item.blockAt,
          );
        }
      }
    }
  };

  const emit = (
    selectors: string[],
    declarations: Declaration[],
    media: MediaCondition[][] | null,
    layer: readonly number[] | null,
    containers: ContainerQuery[][] | null,
    written: readonly number[],
  ): void => {
    if (!declarations.length) return;
    if (base !== null) {
      for (const d of declarations) d.value = absoluteUrls(d.value, base);
    }
    if (names.prefixes) {
      for (const d of declarations) {
        if (d.value.includes('|'))
          d.value = namespacedAttrs(d.value, names.prefixes);
      }
    }
    // the prefixes stop here: what reads a rule reads it with each name
    // resolved, so that nothing after this needs to know its sheet
    const qualified = selectors.map((s) => qualifiedSelector(s, names));
    if (qualified.includes(null)) return;
    for (let k = 0; k < selectors.length; k += 1) {
      const raw = qualified[k]!;
      const selector = raw.includes('\\') ? forMatcher(raw) : raw;
      const rule: StyleRule = {
        selector,
        ...(raw !== selectors[k] && { written: selectors[k] }),
        specificity: specificityOf(selector),
        order: order++,
        declarations,
        media,
        layer,
        at: asWritten(written[k] ?? written[0], cuts),
      };
      if (containers) rule.containers = containers;
      if (starting) rule.starting = true;
      if (scopes) rule.scope = scopes;
      sheet.rules.push(rule);
    }
  };

  if (outer) sheet.layered = true;
  for (const prelude of within ?? []) scopes = scopeLevels(prelude, null);
  walk(text, under, outer?.ranks ?? null, outer?.path ?? '');
  sheet.breakpoints = [...breakpoints].sort((a, b) => a - b);
  return sheet;
}

/** The text of an `:nth-child()` as far as its `of`. */
const NTH_OF_ENDS = /:nth-(?:last-)?child\([^()]*\sof$/i;

/**
 * A style sheet with its comments taken out, strings left alone. CSS drops a
 * comment wherever it stands (CSS 2.1 4.1.9) — between rules, which the
 * scanner already skipped, but also inside a selector: `div /* note *\/ {`
 * kept the note in the selector, the matcher refused it, and the rule was
 * dropped whole. In a selector a comment is replaced by nothing, as the
 * tokenizer does: `.a/**\/.b` is one compound selector, but that it ends an
 * `:nth-child(3 of/**\/li)`'s `of`. In a declaration
 * it is replaced by a space, since there it still ends the token before it:
 * `1/**\/0px` is two values and no length, and `-/**\/10px` is no
 * negative one. `decls` says the text starts inside a declaration block,
 * which a `style` attribute does. `cuts` is handed what a place in what comes
 * back is short of the same place in `text` (`asWritten`), a pair for each
 * comment: where the text goes on after it, and by how much.
 */
function withoutComments(text: string, decls = false, cuts?: number[]): string {
  if (!text.includes('/*')) return text;
  let out = '';
  let from = 0;
  let quote = '';
  // for each open block, whether it holds declarations rather than rules
  const blocks: boolean[] = [];
  let prelude = 0;
  // whether the rule being read is an at-rule, once its first token says
  let atRule: boolean | null = null;
  // how deep in an attribute selector's brackets the prelude is, where a
  // comment still ends the token before it: `[foo=bar/**\/i]` is `bar`
  // and the `i` flag
  let brackets = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i = escapeEnd(text, i) - 1;
      else if (c === quote || c === '\n') quote = '';
      continue;
    }
    if (atRule === null && !isSpace(c) && !(c === '/' && text[i + 1] === '*')) {
      atRule = c === '@';
    }
    if (c === '\\') {
      // an escape: `\/*` is a slash and an asterisk, not a comment
      i += 1;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (
      (c === 'u' || c === 'U') &&
      text[i + 3] === '(' &&
      text.slice(i, i + 3).toLowerCase() === 'url' &&
      !isNameChar(text[i - 1])
    ) {
      // an unquoted url is one token, `/*` and all: `url(a/*b)` is no
      // comment, and taken for one it ran on through the rest of the sheet
      i = urlEnd(text, i + 3) - 1;
    } else if (c === '{') {
      const inDecls = blocks.length ? blocks[blocks.length - 1] : decls;
      blocks.push(inDecls || !opensRuleList(text, prelude, i));
      prelude = i + 1;
      atRule = null;
      brackets = 0;
    } else if (c === '}') {
      blocks.pop();
      prelude = i + 1;
      atRule = null;
      brackets = 0;
    } else if (c === ';') {
      prelude = i + 1;
      atRule = null;
      brackets = 0;
    } else if (c === '[') {
      brackets += 1;
    } else if (c === ']') {
      brackets = Math.max(0, brackets - 1);
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const inDecls = blocks.length ? blocks[blocks.length - 1] : decls;
      // `@media/**\/all` is `@media all`
      out +=
        text.slice(from, i) +
        (inDecls ||
        atRule ||
        brackets > 0 ||
        NTH_OF_ENDS.test(text.slice(Math.max(0, i - 64), i))
          ? ' '
          : '');
      i = close < 0 ? text.length : close + 1;
      from = i + 1;
      cuts?.push(out.length, from - out.length);
    }
  }
  return out + text.slice(from);
}

/** A selector with its comments taken out, as a sheet's prelude has them
 *  (`withoutComments`): what a page's query is read as, since css-select
 *  reads no comment. */
export function selectorWithoutComments(text: string): string {
  return withoutComments(text);
}

/** A place in a sheet's text with its comments out, as a place in the text
 *  as it was written: past the last comment cut before it (`cuts`). */
function asWritten(at: number, cuts: readonly number[]): number {
  let lo = 0;
  let hi = cuts.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cuts[mid * 2] <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo ? at + cuts[lo * 2 - 1] : at;
}

/** Whether the block a `{` at `end` opens holds rules rather than
 *  declarations: a conditional or grouping at-rule's does. */
function opensRuleList(text: string, from: number, end: number): boolean {
  let j = from;
  while (j < end && (isSpace(text[j]) || text[j] === '/')) {
    if (text[j] === '/' && text[j + 1] === '*') {
      const close = text.indexOf('*/', j + 2);
      j = close < 0 ? end : close + 2;
    } else if (text[j] === '/') {
      break;
    } else {
      j += 1;
    }
  }
  return text[j] === '@' && RULE_LIST_AT.test(text.slice(j + 1, end));
}

const RULE_LIST_AT =
  /^(?:media|supports|document|-moz-document|layer|container|scope|starting-style)(?![\w-])/i;

/**
 * Parse a declaration block — also the parser for a `style=""` attribute,
 * which is the same grammar with no braces around it. CSS Syntax's list of
 * declarations: a name, a colon, and everything up to the next `;` that no
 * string or bracket holds; an at-rule in the list is read to its `;` or its
 * block and dropped; anything else is dropped to the next `;`. A value with
 * a `!` left in it once `!important` is taken off is not a value.
 */
export function parseDeclarations(text: string): Declaration[] {
  // a `style` attribute comes here without the sheet's pass over comments
  text = withoutComments(text, true);
  const out: Declaration[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (isSpace(c) || c === ';') {
      i += 1;
      continue;
    }
    if (c === '@' && startsIdent(text, i + 1)) {
      i = readAtRule(text, i).end;
      continue;
    }
    const end = scanTo(text, i, ';');
    if (startsIdent(text, i)) {
      const name = readIdent(text, i);
      let colon = name.end;
      while (colon < end && isSpace(text[colon])) colon += 1;
      if (text[colon] === ':') {
        const raw = text.slice(colon + 1, end);
        let value = trimValue(raw);
        // the end of the block closes what is open, as the end of the
        // input does every block (CSS Syntax 3, 5.4.8): a `style` that
        // leaves a function's bracket open
        if (end >= n) value = closedAtEnd(value);
        const important = IMPORTANT_RE.test(value);
        if (important) value = trimValue(value.replace(IMPORTANT_RE, ''));
        const custom = name.value.startsWith('--');
        // `--` alone is no custom property's name, and a bracket closed
        // that nothing opened makes a value none
        if (
          (value || custom) &&
          !hasBang(value) &&
          name.value !== '--' &&
          !(custom && unbalanced(value))
        ) {
          const declaration: Declaration = {
            // a custom property's name is case-sensitive
            prop: custom ? name.value : name.value.toLowerCase(),
            value: unescapeValue(value),
            important,
          };
          if (custom) declaration.custom = true;
          if (value.includes('\\')) declaration.escaped = true;
          if (hasVar(value)) {
            // a `var()` that is none is a declaration that is none — read
            // untrimmed, since a newline in a string the end left open
            // makes a bad string, where the end alone closes it
            if (!validVars(raw)) {
              i = end + 1;
              continue;
            }
            declaration.vars = true;
          } else if (
            !custom &&
            (hasTreeCounting(value) ||
              hasIdentFunction(value) ||
              hasRandom(value))
          ) {
            // a `random()` that is none makes the declaration none, as a
            // math function that is none does
            if (
              (hasRandom(value) && !validRandoms(value)) ||
              (hasIdentFunction(value) && !validIdents(value))
            ) {
              i = end + 1;
              continue;
            }
            // a tree-counting function is the element's own number, worked
            // out where the declaration is applied, as a `var()` is: in a
            // custom property it stays as written, for the element that
            // reads it to count itself. An `ident()` is made there too,
            // since an integer in it may be in the element's units
            declaration.vars = true;
          }
          out.push(declaration);
        }
      }
    }
    i = end + 1;
  }
  return out;
}

/** A value with the brackets it leaves open closed, the innermost first,
 *  outside its strings, and a string it leaves open in one closed
 *  before them. */
function closedAtEnd(value: string): string {
  let open: string[] | null = null;
  let quote = '';
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '\\') i += 1;
    else if (c === '(' || c === '[' || c === '{') (open ??= []).push(c);
    else if (c === ')' || c === ']' || c === '}') open?.pop();
  }
  if (!open?.length) return value;
  const closer: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  // a string the end leaves open, the end closes first
  return (
    value +
    quote +
    open
      .reverse()
      .map((c) => closer[c])
      .join('')
  );
}

/**
 * An `@namespace` rule (CSS Namespaces 3, 2): an optional prefix and the
 * namespace's URL, a string or a `url()`, and nothing else; null where it
 * is none and is dropped. The prefix is case-sensitive, and null where
 * the rule declares the default namespace. Either may be written with
 * escapes, `u\00072l(` among them, and the URL is a string to the end: no
 * two spellings of one are the same namespace.
 */
function namespaceRule(
  prelude: string,
  block: string | null,
): { prefix: string | null; url: string } | null {
  if (block !== null) return null;
  const spaces = (from: number): number => {
    let at = from;
    while (at < prelude.length && isSpace(prelude[at])) at += 1;
    return at;
  };
  let i = spaces(0);
  let prefix: string | null = null;
  if (startsIdent(prelude, i)) {
    const ident = readIdent(prelude, i);
    if (prelude[ident.end] !== '(') {
      prefix = ident.value;
      i = spaces(ident.end);
    }
  }
  const written = prelude.slice(i);
  const value = startsIdent(written, 0)
    ? urlAsWritten(written)
    : /^(?:"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')\s*$/.test(written)
      ? written
      : null;
  if (value === null) return null;
  const url = parseUrl(value);
  return url === undefined ? null : { prefix, url: url ?? '' };
}

/** A `url()` at the start of a text that holds nothing after it, its name
 *  as an escape-free `url`; null for anything else. */
function urlAsWritten(text: string): string | null {
  const name = readIdent(text, 0);
  if (name.value.toLowerCase() !== 'url' || text[name.end] !== '(') return null;
  const end = urlEnd(text, name.end);
  if (text[end - 1] !== ')' || text.slice(end).trim()) return null;
  return `url${text.slice(name.end, end)}`;
}

/** What a sheet's `@namespace` rules declare, for its selectors: the URL of
 *  each prefix, and of the default namespace, null where none is declared. */
export interface SelectorNamespaces {
  prefixes: Map<string, string> | null;
  fallback: string | null;
}

/** A page's own query, which declares none (DOM 4.2.6). */
export const NO_NAMESPACES: SelectorNamespaces = {
  prefixes: null,
  fallback: null,
};

/** Each namespace a selector names, by the number `:-rx-ns()` calls it: a
 *  URL is any text, so it stays out of the selector, which so many scans read.
 *  No namespace is the first. */
const NAMESPACE_URLS = [''];
const NAMESPACE_IDS = new Map([['', 0]]);

/** The number `:-rx-ns()` calls a namespace. */
function namespaceId(url: string): number {
  let id = NAMESPACE_IDS.get(url);
  if (id === undefined) {
    id = NAMESPACE_URLS.push(url) - 1;
    NAMESPACE_IDS.set(url, id);
  }
  return id;
}

/** The namespace `:-rx-ns()` calls by a number; undefined for one no selector
 *  named, as a sheet can write the pseudo-class too. */
export function namespaceAt(id: number): string | undefined {
  return NAMESPACE_URLS[id];
}

/** The pseudo-classes that are a compound with a compound or a selector list
 *  in it, each to be read for its names: what forgives an entry that is no
 *  selector, what takes a list without, and what takes one compound. */
const FORGIVING_LISTS = new Set(['is', 'where', 'matches']);
const STRICT_LISTS = new Set(['not', 'has', '-webkit-any', '-moz-any', 'any']);
const COMPOUND_ARGUMENTS = new Set([
  'host',
  'host-context',
  'slotted',
  'cue',
  'cue-region',
]);

/**
 * A selector, or a list of them, with what its names' namespaces say written
 * so that a matcher can ask it with no sheet to hand (CSS Namespaces 3, 4;
 * Selectors 4, 5): null where it names a prefix `names` does not declare,
 * which makes it none. `*|e` is `e`, which matches a name in any namespace,
 * and `*|*` is `*`. `ns|e` is `e:-rx-ns(n)`, and `|e` the same with no
 * namespace's number. A default namespace is the same on every compound with
 * no prefix, whether it names a type or not. And an attribute's prefix goes
 * in its brackets as that number (`[-rx-n|a]`, `[|a]` the same with no
 * namespace's), `[*|a]` staying as it is, for `compileHoisted` to compile:
 * every scan of a rule reads it as an attribute selector, as it is one, and a
 * page's own writing of the name is a prefix it did not declare.
 *
 * And `:nth-child(3 of.a)` is written with the space a reader of it looks
 * for after the `of`, which needs none.
 *
 * Done once, where a rule's text is final: this is what `rule.selector` is, so
 * filing a rule, reading its reach and its hover all see a type and a
 * pseudo-class they know, and none of them learns what a bar means.
 */
export function qualifiedSelector(
  selector: string,
  names: SelectorNamespaces = NO_NAMESPACES,
): string | null {
  if (selector.includes(':nth-')) {
    selector = selector.replace(NTH_OF_TIGHT, '$1 ');
  }
  if (names.fallback === null && !selector.includes('|')) return selector;
  return qualifiedList(selector, names, false, false);
}

/** `:nth-child()`'s `of` with what it is of straight after it. */
const NTH_OF_TIGHT = /(:nth-(?:last-)?child\([^()]*\sof)(?=[.#[:*|])/gi;

/** `qualifiedSelector` of a list: `resists` where it is the argument of a
 *  function whose subjects no default namespace reaches, and `forgiving`
 *  where an entry that is no selector matches nothing rather than making all
 *  of it none. */
function qualifiedList(
  list: string,
  names: SelectorNamespaces,
  resists: boolean,
  forgiving: boolean,
): string | null {
  const entries: string[] = [];
  for (const entry of splitTopLevelCommas(list)) {
    const one = qualifiedComplex(entry, names, resists);
    if (one === null && !forgiving) return null;
    entries.push(one ?? ':not(*)');
  }
  return entries.join(',');
}

function qualifiedComplex(
  text: string,
  names: SelectorNamespaces,
  resists: boolean,
): string | null {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (isSpace(c) || c === '>' || c === '+' || c === '~') {
      out += c;
      i += 1;
    } else if (c === '/' && text[i + 1] === '*') {
      // a page's own selector keeps its comments
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop);
      i = stop;
    } else {
      const end = compoundEnd(text, i);
      const subject = !/[^\s>+~]/.test(text.slice(end));
      const one = qualifiedCompound(
        text.slice(i, end),
        names,
        resists && subject,
      );
      if (one === null) return null;
      out += one;
      i = end;
    }
  }
  return out;
}

/** Where a compound selector from `from` ends: at white space, a combinator
 *  or a comment outside its brackets. */
function compoundEnd(text: string, from: number): number {
  let i = from;
  while (i < text.length) {
    const c = text[i];
    if (isSpace(c) || c === '>' || c === '+' || c === '~') return i;
    if (c === '/' && text[i + 1] === '*') return i;
    i = opens(text.charCodeAt(i)) ? componentEnd(text, i) : i + 1;
  }
  return i;
}

/** Where the name of a type or universal selector at `at` ends: `at` for
 *  none. */
function typeNameEnd(text: string, at: number): number {
  if (text[at] === '*') return at + 1;
  return startsIdent(text, at) ? identEnd(text, at) : at;
}

/**
 * Where the type or universal selector at `at` ends, its namespace prefix with
 * it (Selectors 4, 5.1): `at` where there is none, or a bar with no name after
 * it, which what reads on refuses. No space may stand either side of the bar,
 * and `||` is a column combinator.
 */
function typeSelectorEnd(text: string, at: number): number {
  const i = typeNameEnd(text, at);
  if (text[i] !== '|' || text[i + 1] === '|') return i;
  const end = typeNameEnd(text, i + 1);
  return end > i + 1 ? end : at;
}

function qualifiedCompound(
  text: string,
  names: SelectorNamespaces,
  resists: boolean,
): string | null {
  const end = typeSelectorEnd(text, 0);
  const rest = qualifiedSimple(text.slice(end), names);
  if (rest === null) return null;
  const bar = typeNameEnd(text, 0);
  const prefix = bar < end && text[bar] === '|' ? text.slice(0, bar) : null;
  const local = text.slice(prefix === null ? 0 : bar + 1, end);
  if (prefix === '*') return local + rest;
  if (prefix === '') return `${local}:-rx-ns(0)${rest}`;
  if (prefix !== null) {
    const url = names.prefixes?.get(readIdent(prefix, 0).value);
    if (url === undefined) return null;
    return `${local}:-rx-ns(${namespaceId(url)})${rest}`;
  }
  // a shadow tree's host is featureless in it (CSS Scoping 1, 3.2.1), so
  // nothing but `:host` may stand in a compound that names it
  const unnamed =
    names.fallback === null ||
    (!local && (resists || /^:host(?:-context)?(?![\w-])/i.test(rest)));
  if (unnamed) return local + rest;
  return `${local}:-rx-ns(${namespaceId(names.fallback!)})${rest}`;
}

/** What follows a compound's type, with the names in it read. */
function qualifiedSimple(
  text: string,
  names: SelectorNamespaces,
): string | null {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '[') {
      const end = componentEnd(text, i);
      const one = qualifiedAttribute(text.slice(i, end), names);
      if (one === null) return null;
      out += one;
      i = end;
    } else if (c === ':') {
      const from = text[i + 1] === ':' ? i + 2 : i + 1;
      const name = readIdent(text, from);
      const after = Math.max(name.end, from);
      out += text.slice(i, after);
      i = after;
      if (text[i] !== '(') continue;
      const end = componentEnd(text, i);
      const arg = text.slice(i + 1, end - 1);
      const one = qualifiedArgument(asciiLower(name.value), arg, names);
      if (one === null) return null;
      out += `(${one})`;
      i = end;
    } else {
      const end = opens(text.charCodeAt(i)) ? componentEnd(text, i) : i + 1;
      out += text.slice(i, end);
      i = end;
    }
  }
  return out;
}

/** A pseudo-class's argument with the names in it read, where it holds a
 *  selector. Selectors 4, 4.2 to 4.4 leave the subject of each entry of an
 *  `:is()`, a `:where()` or a `:not()` to say its own namespace: no default
 *  namespace reaches one that names no type and no `*`, which all three
 *  engines take a `:has()`'s to be as well, and Chromium's and WebKit's the
 *  last entry's alone, where this is Firefox's and the text's. */
function qualifiedArgument(
  pseudo: string,
  arg: string,
  names: SelectorNamespaces,
): string | null {
  if (FORGIVING_LISTS.has(pseudo)) return qualifiedList(arg, names, true, true);
  if (STRICT_LISTS.has(pseudo)) return qualifiedList(arg, names, true, false);
  if (COMPOUND_ARGUMENTS.has(pseudo)) {
    return qualifiedComplex(arg, names, false);
  }
  if (NTH_OF_PSEUDOS.has(pseudo)) {
    const of = /\sof\s/i.exec(arg);
    if (!of) return arg;
    const list = arg.slice(of.index + of[0].length);
    const read = qualifiedList(list, names, false, false);
    return read === null ? null : arg.slice(0, of.index + of[0].length) + read;
  }
  return arg;
}

/** An attribute selector, brackets and all, as `qualifiedSelector` says. No
 *  default namespace reaches an attribute (CSS Namespaces 3, 4). */
function qualifiedAttribute(
  text: string,
  names: SelectorNamespaces,
): string | null {
  let i = 1;
  while (i < text.length && isSpace(text[i])) i += 1;
  if (text[i] === '|' && text[i + 1] !== '=') return `[-rx-0${text.slice(i)}`;
  if (text[i] === '*' && text[i + 1] === '|' && text[i + 2] !== '=') {
    return `[${text.slice(i)}`;
  }
  if (!startsIdent(text, i)) return text;
  const prefix = readIdent(text, i);
  if (text[prefix.end] !== '|' || text[prefix.end + 1] === '=') return text;
  const url = names.prefixes?.get(prefix.value);
  if (url === undefined) return null;
  return `[-rx-${namespaceId(url)}${text.slice(prefix.end)}`;
}

/**
 * An `@property` rule (CSS Properties and Values 1, 3), or null where it
 * is not a valid one and is ignored, as `readPropertyRule` reads one for a
 * page: its prelude a custom property's name, and its descriptors a
 * `syntax`, the universal one where it says none that is one, whether it
 * `inherits`, which it does where it does not say, and an `initial-value`,
 * the guaranteed-invalid one where it has none. An initial value has to be
 * of the syntax and stand for itself everywhere, so one with a `var()`, a
 * `random()` or, but under the universal syntax, a length of an element's
 * is none, and nor is its rule.
 */
function parseProperty(
  prelude: string,
  /** Null for a statement, `@property --x <length>: 10px;`. */
  block: string | null,
): PropertyRule | null {
  const at = block === null ? prelude.search(/[\s:]|$/) : prelude.length;
  const name = prelude.slice(0, at).trim();
  if (!/^--[^\s]/.test(name) || /[\s,;{}()]/.test(name)) return null;
  const said = propertyStatement(prelude.slice(at));
  if (!said) return null;
  let { syntax, initial } = said;
  let inherits = true;
  for (const d of parseDeclarations(block ?? '')) {
    if (d.prop === 'syntax') {
      const quoted = /^(["'])(.*)\1$/s.exec(d.value);
      if (quoted && validSyntax(quoted[2])) syntax = quoted[2].trim();
    } else if (d.prop === 'inherits') {
      const v = d.value.toLowerCase();
      if (v === 'true' || v === 'false') inherits = v === 'true';
    } else if (d.prop === 'initial-value') {
      initial = d.value;
    }
  }
  // an `initial-value` of nothing at all is the empty value, which the
  // universal syntax takes (csswg-drafts#9078) and the declarations' parser
  // reads as no declaration: the last one written says which it is
  if (initial === null && lastEmptyInitial(block ?? '')) initial = '';
  if (initial !== null && syntax !== '*') {
    if (!matchesSyntax(initial, syntax) || RELATIVE_LENGTH.test(initial)) {
      return null;
    }
  }
  if (initial !== null && hasVar(initial)) return null;
  // nor a `random()`, which is a value of an element's (CSS Values 5, 8.2)
  if (initial !== null && hasRandom(initial)) return null;
  return { name, syntax, inherits, initial };
}

/** Whether a `@property` block's last `initial-value` is written with no
 *  value: `initial-value: ;`. */
function lastEmptyInitial(block: string): boolean {
  let last: string | null = null;
  const text = block.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (const m of text.matchAll(/(?:^|;)\s*initial-value\s*:([^;]*)/gi)) {
    last = m[1];
  }
  return last !== null && last.trim() === '';
}

/**
 * A `@function` rule (CSS Mixins 1, 2.1), or null where it is none and is
 * ignored: its prelude a dashed function's name, its parameters — each a
 * custom property's name, a type and a default, the last two optional —
 * and a `returns` type. A parameter named twice, a type that is no syntax,
 * or a default not of its parameter's type makes the rule none. In the
 * body, `result` and custom properties are its descriptors, in the order
 * written, and an `@media` or a `@supports` block holds more of them; any
 * other descriptor is dropped, and the rule stands. `note` is told of each
 * `@media` the body has, as the sheet's own are.
 */
function parseFunction(
  prelude: string,
  block: string,
  note: (conditions: MediaCondition[]) => void,
  base: string | null,
): Omit<FunctionRule, 'media' | 'layer'> | null {
  const head = dashedName(prelude);
  if (head?.rest[0] !== '(') return null;
  const name = head.name;
  const open = prelude.length - head.rest.length + 1;
  const close = closingParen(prelude, open);
  if (close < 0 || close >= prelude.length) return null;
  const params: FunctionParam[] = [];
  const list = prelude.slice(open, close);
  if (list.trim()) {
    for (const raw of splitTopLevelCommas(list)) {
      const param = parseFunctionParam(raw);
      if (!param || params.some((p) => p.name === param.name)) return null;
      params.push(param);
    }
  }
  const rest = prelude.slice(close + 1).trim();
  let returns: string | null = null;
  if (rest) {
    const m = /^returns\s+([\s\S]+)$/i.exec(rest);
    const type = m ? functionType(m[1]) : undefined;
    if (type === undefined) return null;
    returns = type;
  }
  let readsMedia = false;
  let containers = false;
  let readsElement = returns !== null || params.some((p) => p.syntax !== null);
  const attributes: string[] = [];
  /** A value the function holds, its URLs the sheet's. */
  const held = (value: string): string => {
    readsElement ||= FUNCTION_READS.test(value);
    for (const m of value.matchAll(/(?<![\w-])attr\(\s*([^\s,)]+)/gi)) {
      attributes.push(/[|(]/.test(m[1]) ? '*' : m[1].toLowerCase());
    }
    return base === null ? value : absoluteUrls(value, base);
  };
  for (const p of params) if (p.fallback) p.fallback = held(p.fallback);
  const body = (text: string): FunctionItem[] => {
    const out: FunctionItem[] = [];
    let i = 0;
    while (i < text.length) {
      i = skipTrivia(text, i);
      if (i >= text.length) break;
      if (text[i] === ';') {
        i += 1;
        continue;
      }
      if (text[i] === '@' && startsIdent(text, i + 1)) {
        const at = readAtRule(text, i);
        i = at.end;
        if (at.block === null) continue;
        const kind = at.name.toLowerCase();
        if (kind === 'media') {
          note(parseMediaQuery(at.prelude));
          readsMedia = true;
          out.push({
            kind: 'media',
            condition: at.prelude,
            body: body(at.block),
          });
        } else if (kind === 'container') {
          const queries = parseContainerPrelude(at.prelude);
          if (queries) {
            containers = readsElement = true;
            out.push({ kind: 'container', queries, body: body(at.block) });
          }
        } else if (kind === 'supports') {
          if (supportsCondition(at.prelude) !== false)
            out.push(...body(at.block));
        }
        continue;
      }
      const end = scanTo(text, i, ';');
      // a qualified rule is none of its, and what follows its block is
      // another item (CSS Syntax 3, "consume a block's contents")
      const brace = scanTo(text, i, '{');
      if (brace < end && !/^(?:--|result\s*:)/i.test(text.slice(i, brace))) {
        i = blockEnd(text, brace);
        continue;
      }
      for (const d of parseDeclarations(text.slice(i, end))) {
        // an `!important` one is invalid
        if (!d.important && (d.custom || d.prop === 'result')) {
          out.push({
            kind: 'descriptor',
            name: d.prop,
            value: held(d.value),
          });
        }
      }
      i = end + 1;
    }
    return out;
  };
  const items = body(block);
  return {
    name,
    params,
    returns,
    body: items,
    readsMedia,
    containers,
    readsElement,
    attributes,
  };
}

/** A custom function's or a parameter's name at the start of `text`, its
 *  escapes read, and what comes after it; null for none. */
function dashedName(text: string): { name: string; rest: string } | null {
  if (!text.startsWith('--') || !startsIdent(text, 0)) return null;
  const { value, end } = readIdent(text, 0);
  return value.length > 2 ? { name: value, rest: text.slice(end) } : null;
}

/** A `@function`'s prelude read for its `CSSFunctionRule`, or null where
 *  it is none. */
export function functionSignature(
  prelude: string,
): Pick<FunctionRule, 'name' | 'params' | 'returns'> | null {
  return parseFunction(prelude.trim(), '', () => {}, null);
}

/** What in a `@function` reads the element a call is on, or what is around
 *  the call, and not its arguments and the custom properties alone. */
const FUNCTION_READS =
  /(?<![\w-])(?:attr|inherit|random-item|random|style)\(|(?<![\w-])(?:revert|inherit)/i;

/** One of a `@function`'s parameters, or null where it is none. */
function parseFunctionParam(raw: string): FunctionParam | null {
  const named = dashedName(raw.trim());
  if (!named) return null;
  let rest = named.rest.trim();
  let fallback: string | null = null;
  const colon = scanTo(rest, 0, ':');
  if (colon < rest.length) {
    fallback = rest.slice(colon + 1).trim();
    rest = rest.slice(0, colon).trim();
    if (!fallback || scanTo(fallback, 0, '!') < fallback.length) return null;
    if (hasVar(fallback) && !validVars(fallback)) return null;
  }
  let syntax: string | null = null;
  if (rest) {
    const type = functionType(rest);
    if (type === undefined) return null;
    syntax = type;
  }
  // a default stands for an argument, so has to be one of its type —
  // where that can be said as it is parsed, before a `var()` in it is
  if (
    fallback !== null &&
    syntax !== null &&
    !hasVar(fallback) &&
    !matchesSyntax(
      hasRandom(fallback) ? (representative(fallback) ?? '') : fallback,
      syntax,
    )
  ) {
    return null;
  }
  return { name: named.name, syntax, fallback };
}

/** A parameter's or a `returns` type — one component, `<length>`, or a
 *  syntax in `type()`, which alone may be `*` — as the syntax it is: null
 *  for any, and undefined for none. */
function functionType(text: string): string | null | undefined {
  const t = text.trim();
  const typed = /^type\(([\s\S]*)\)$/i.exec(t);
  const syntax = (typed ? typed[1] : t).trim();
  if (
    !typed &&
    /[|\s*]/.test(syntax.replace(/\\(?:[\da-f]{1,6}\s?|.)/gi, ''))
  ) {
    // more than one component is written in `type()`
    return undefined;
  }
  if (!validSyntax(syntax)) return undefined;
  return syntax === '*' ? null : syntax.replace(/\s*\|\s*/g, ' | ');
}

/** `text` cut at each comma outside brackets and strings. */
function splitTopLevelCommas(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (
    let i = scanTo(text, 0, ',');
    i < text.length;
    i = scanTo(text, i + 1, ',')
  ) {
    out.push(text.slice(start, i));
    start = i + 1;
  }
  out.push(text.slice(start));
  return out;
}

/** Split `a, b > c, d` on top-level commas. */
export function splitSelectors(prelude: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < prelude.length) {
    if (prelude[i] === ',') {
      out.push(trimSelector(prelude.slice(start, i)));
      start = i + 1;
      i += 1;
    } else {
      i = opens(prelude.charCodeAt(i)) ? componentEnd(prelude, i) : i + 1;
    }
  }
  out.push(trimSelector(prelude.slice(start)));
  return out.filter(Boolean);
}

/**
 * A selector with the white space round it taken off, but for a space an
 * escape makes part of an identifier: `#\ ` is an id that is one space
 * (CSS Syntax 3, 4.3.7), which Acid3 hides a `FAIL` with, and trimmed it
 * was `#\`, no selector, and the rule was dropped. CSS's white space
 * alone: a vertical tab after `foo` is no white space, and makes it no
 * selector (WPT's inclusive-ranges), and a no-break space is part of a
 * name.
 */
export function trimSelector(text: string): string {
  const start = /^[ \t\n\r\f]*/.exec(text)![0].length;
  let end = text.length;
  while (end > start && /[ \t\n\r\f]/.test(text[end - 1])) {
    let slashes = 0;
    while (text[end - 2 - slashes] === '\\') slashes += 1;
    if (slashes % 2 === 1) break;
    end -= 1;
  }
  return text.slice(start, end);
}

/**
 * A rule's selectors, or null where any of them is not a selector — an
 * empty one in the list, an identifier that starts with a digit, a
 * combinator with nothing after it — and the rule is dropped whole. Its
 * comments are nothing, as the parse cuts them before it reads a selector:
 * `[foo="bar"] /* sanity check *\/` is a rule a page inserts.
 */
export function selectorList(prelude: string): string[] | null {
  const raw = rawSelectors(trimSelector(withoutComments(prelude)));
  return raw && raw.map((s) => (s.includes('\\') ? forMatcher(s) : s));
}

/** A rule's selectors as written, or null where any of them is not one:
 *  what `selectorList` hands the matcher before its escapes are read, and
 *  what a nested rule's `&` stands for. `starts` is handed where each starts
 *  in the prelude. */
function rawSelectors(prelude: string, starts?: number[]): string[] | null {
  if (!prelude) return null;
  const out: string[] = [];
  let start = 0;
  let i = 0;
  const push = (end: number): boolean => {
    const piece = prelude.slice(start, end);
    // a `&` in a rule nested in nothing is `:scope` (CSS Nesting 1, 2) with
    // no specificity (w3c/csswg-drafts#10196), and a `:has()` holds no
    // other (Selectors 4, 14.1)
    const selector = replaceNesting(trimSelector(piece), ':where(:scope)');
    if (
      !selector ||
      !isSelector(selector) ||
      hasInHas(selector) ||
      !anPlusBValid(selector)
    ) {
      return false;
    }
    out.push(selector);
    starts?.push(start + /^[ \t\n\r\f]*/.exec(piece)![0].length);
    return true;
  };
  while (i < prelude.length) {
    if (prelude[i] === ',') {
      if (!push(i)) return null;
      start = i + 1;
      i += 1;
    } else {
      i = opens(prelude.charCodeAt(i)) ? componentEnd(prelude, i) : i + 1;
    }
  }
  return push(prelude.length) ? out : null;
}

/** A selector whose attribute tests' flags are written with no escape:
 *  `[a="b" \\69]` is `[a="b" i]`, which css-select takes only so. */
export function plainFlags(selector: string): string {
  return selector.replace(
    /(['"\s])\\(?:0{0,4}(?:([46]9)|[57]3)\s?|(i)|s)(?=\s*\])/gi,
    (_, before: string, hex?: string, i?: string) =>
      `${before}${/\s/.test(before) ? '' : ' '}${hex || i ? 'i' : 's'}`,
  );
}

/**
 * A selector's escapes as css-select reads them right. Its hex escapes go
 * in lower case: css-what takes the space that ends `\\6C ` for a
 * descendant combinator, where after `\\6c ` it does not. And in a string
 * an escaped newline goes, since it only continues the line (CSS 2.1
 * 4.3.7): `[title="a\\` and a newline and `b"]` is `[title="ab"]`.
 */
function forMatcher(selector: string): string {
  selector = plainFlags(selector);
  let quote = '';
  let out = '';
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === '\\') {
      const end = escapeEnd(selector, i);
      const escape = selector.slice(i, end);
      if (/^\\[0-9a-f]/i.test(escape)) {
        // the hex digits, and the one space that may end them
        out += escape.toLowerCase().replace(/\s+$/, ' ');
      } else if (!(quote && /^\\[\n\r\f]/.test(escape))) {
        out += escape;
      }
      i = end - 1;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    }
    out += c;
  }
  return out;
}

/** `:not()` of an `:is()` or a `:where()` that holds nothing. */
export const NOT_NOTHING = /^:not\(\s*:(?:is|where|matches)\(\s*\)\s*\)/i;

/**
 * Whether a selector parses as one: compounds of type, universal, class,
 * id, attribute and pseudo selectors, each name a CSS identifier, joined by
 * combinators. What a selector *means* — which pseudo-classes exist — is
 * the matcher's to decide; this only refuses what no grammar would read.
 */
function isSelector(s: string, supports = false): boolean {
  const n = s.length;
  let i = 0;
  let expectCompound = true;
  // which pseudo-element ended the compound, for what `supports` lets
  // follow it
  let endedBy = '';
  // a pseudo-element ends its selector (CSS 2.1 5.10): `p:first-line p`
  // is none, and neither is `p:first-line[id]` — but for the user action
  // pseudo-classes Selectors 4 lets follow one, as in `a::before:hover`
  let ended = false;
  // and `::part()` and `::slotted()` are followed by a pseudo-element of
  // what they select — `::part(label)::before` — and `::part()` by the
  // pseudo-classes of its state, `:checked` among them (CSS Shadow Parts
  // 1, 4.2; CSS Scoping 1, 3.2.2)
  let shadowed: string | null = null;
  // and a view transition's named one by `:only-child` alone, or not (CSS
  // View Transitions 1, 3.2)
  let transition = false;
  while (i < n) {
    const c = s[i];
    if (isSpace(c)) {
      i += 1;
      continue;
    }
    if (ended) return false;
    if (c === '>' || c === '+' || c === '~') {
      if (expectCompound) return false;
      expectCompound = true;
      i += 1;
      continue;
    }
    // one compound: simple selectors with nothing between them
    const from = i;
    while (i < n && !isSpace(s[i]) && !'>+~'.includes(s[i])) {
      const d = s[i];
      // and by `:not(:is())`, which is true of anything: what `:is()`
      // forgives may come to nothing (Selectors 4, 4.2)
      if (ended && !supports) {
        const all = NOT_NOTHING.exec(s.slice(i));
        if (all) {
          i += all[0].length;
          continue;
        }
      }
      if (
        ended &&
        !(
          d === ':' &&
          (s[i + 1] !== ':'
            ? // no pseudo-class follows a `::slotted()` (CSS Scoping 1,
              // 3.2.2), not a user action's either: WPT's parse-slotted.
              // Nor a highlight, whose pseudo-element is no box a pointer
              // is over (CSS Pseudo 4, 3.1): WPT's parsing/highlight-pseudos.
              // Nor a `::column`, which is no element's box to point at
              // (WPT's css-multicol/parsing/column-pseudo-invalid)
              (shadowed !== 'slotted' &&
                endedBy !== 'column' &&
                !HIGHLIGHTS.test(endedBy) &&
                USER_ACTIONS.test(readIdent(s, i + 1).value)) ||
              (shadowed !== null && followsShadow(shadowed, s, i, supports)) ||
              (transition &&
                /^:(?:only-child(?![-\w(])|not\(\s*:only-child\s*\))/i.test(
                  s.slice(i),
                )) ||
              // whether a find-in-page match is the one it is at (CSS Pseudo
              // 4, 3.4)
              (/::search-text$/i.test(s.slice(0, i)) &&
                /^:(?:current(?![\w-(])|not\(\s*:current\s*\))/i.test(
                  s.slice(i),
                )) ||
              // and a user action's in an `:is()`, a `:where()` or a `:not()`
              (shadowed === null &&
                endedBy === 'file-selector-button' &&
                /^:(?:is|where|not)\(\s*:(?:hover|active|focus|focus-visible|focus-within)\s*\)/i.test(
                  s.slice(i),
                )) ||
              // and a scroll control's, in the same
              (shadowed === null &&
                /^scroll-(?:button|marker|marker-group)$/.test(endedBy ?? '') &&
                /^:(?:is|where|not)\(\s*:(?:hover|active|focus|focus-visible|focus-within|enabled|disabled|target-current|target-before|target-after)\s*\)/i.test(
                  s.slice(i),
                )) ||
              // a scroll button's state (CSS Overflow 5, 4.1)
              (endedBy === 'scroll-button' &&
                /^(?:enabled|disabled)$/i.test(readIdent(s, i + 1).value)) ||
              // a scroll marker's place in its group (3.1.7)
              (endedBy === 'scroll-marker' &&
                /^target-(?:current|before|after)$/i.test(
                  readIdent(s, i + 1).value,
                )) ||
              (supports &&
                endedBy === 'details-content' &&
                !STRUCTURAL.test(readIdent(s, i + 1).value))
            : (shadowed === 'part' &&
                (TREE_ABIDING.test(readIdent(s, i + 2).value) ||
                  HIGHLIGHTS.test(readIdent(s, i + 2).value) ||
                  AFTER_PART.test(readIdent(s, i + 2).value))) ||
              (shadowed === 'slotted' &&
                AFTER_SLOTTED.test(readIdent(s, i + 2).value)) ||
              // a `::marker` of a `::before` or an `::after`, which a rule
              // styles too (`splitPseudoElement`)
              ((supports ||
                endedBy === 'before' ||
                endedBy === 'after' ||
                endedBy === 'details-content') &&
                followsElement(endedBy, readIdent(s, i + 2).value)) ||
              // a column's scroll marker (CSS Overflow 5, 5.1)
              (endedBy === 'column' &&
                /^scroll-marker$/i.test(readIdent(s, i + 2).value)) ||
              // what is in a customizable select's picker, and a picker's
              // own (CSS Forms 1, the ::picker() pseudo-element)
              (endedBy === 'picker' &&
                AFTER_PICKER.test(readIdent(s, i + 2).value)))
        )
      ) {
        return false;
      }
      const typed = i === from ? typeSelectorEnd(s, i) : i;
      if (typed > i) {
        i = typed;
      } else if (d === '.' || d === '#') {
        if (!startsIdent(s, i + 1)) return false;
        i = identEnd(s, i + 1);
        // a class prefix, `.foo-*` (CSS Selectors 5, tentative), wherever a
        // selector is read: a `:has()`'s argument is judged as a sheet's
        // selector, and took it for none (WPT's
        // parse-has-class-prefix.tentative)
        if (d === '.' && s[i - 1] === '-' && s[i] === '*') i += 1;
      } else if (d === '[') {
        let j = i + 1;
        while (j < n && isSpace(s[j])) j += 1;
        if (s[j] === '*') j += 1;
        if (s[j] === '|') j += 1;
        else if (s[j - 1] === '*') return false;
        if (!startsIdent(s, j)) return false;
        const end = componentEnd(s, i);
        if (s[end - 1] !== ']') return false;
        // an operator needs a value after it: `[title~=]` is no selector,
        // and takes its group with it (CSS 2.1 4.1.7)
        let k = identEnd(s, j);
        if (s[k] === '|' && s[k + 1] !== '=' && startsIdent(s, k + 1)) {
          k = identEnd(s, k + 1);
        }
        while (k < end - 1 && isSpace(s[k])) k += 1;
        if (k < end - 1) {
          if (s[k] === '=') k += 1;
          else if ('~|^$*'.includes(s[k]) && s[k + 1] === '=') k += 2;
          else return false;
          while (k < end - 1 && isSpace(s[k])) k += 1;
          // which is an identifier or a string, and after it one flag that
          // says how it compares, `i` or `s`, and nothing else (Selectors
          // 4, 6.3)
          if (s[k] === '"' || s[k] === "'") k = stringEnd(s, k);
          else if (k < end - 1 && startsIdent(s, k)) k = identEnd(s, k);
          else return false;
          while (k < end - 1 && isSpace(s[k])) k += 1;
          if (k < end - 1) {
            const flag = readIdent(s, k);
            if (!/^[is]$/.test(asciiLower(flag.value))) return false;
            k = flag.end;
            while (k < end - 1 && isSpace(s[k])) k += 1;
            if (k < end - 1) return false;
          }
        }
        i = end;
      } else if (d === ':') {
        const element = s[i + 1] === ':';
        const at = element ? i + 2 : i + 1;
        if (!startsIdent(s, at)) return false;
        const name = readIdent(s, at);
        // ASCII's case only (CSS 2.1 4.1.3): Unicode's makes `:lin\u212A`,
        // with a Kelvin sign, `:link`
        const lower = asciiLower(name.value);
        if (
          supports && element
            ? !supportedElement(lower)
            : !knownPseudo(lower, element)
        ) {
          return false;
        }
        if (element || LEGACY_PSEUDO_ELEMENTS.test(lower)) {
          endedBy =
            ended &&
            lower !== 'column' &&
            endedBy !== 'picker' &&
            endedBy !== 'column'
              ? endedBy
              : lower;
          // a pseudo-element of a part or a slotted element is the last
          shadowed =
            element && !ended && (lower === 'part' || lower === 'slotted')
              ? lower
              : null;
          transition =
            element && !ended && lower.startsWith('view-transition-');
          ended = true;
        }
        i = name.end;
        if (s[i] === '(') {
          const end = componentEnd(s, i);
          if (s[end - 1] !== ')') return false;
          if (!element && !argumentFits(lower, s.slice(i + 1, end - 1))) {
            return false;
          }
          // and the selectors in it are each one, none of them forgiven
          if (supports && !listedSelectorsFit(lower, s.slice(i + 1, end - 1))) {
            return false;
          }
          // and a `:has()`'s and a `:not()`'s are each one wherever they
          // are, since neither forgives (Selectors 4, 4.5 and 4.3), with no
          // pseudo-element among them (3.6.1): `:has(123)` and
          // `:not(::before)` are no selectors, and the rule goes
          if (
            !supports &&
            !element &&
            (lower === 'has' || lower === 'not') &&
            (!listedSelectorsFit(lower, s.slice(i + 1, end - 1), false) ||
              /(?<!\\)::|(?<!\\):(?:before|after|first-line|first-letter)(?![\w-])/i.test(
                s.slice(i + 1, end - 1),
              ))
          ) {
            return false;
          }
          // a pseudo-element in a selector list a pseudo-class takes is no
          // selector there (Selectors 4, 3.6.1)
          if (
            supports &&
            !element &&
            /^(?:is|where|has|not)$/.test(lower) &&
            /::|:(?:before|after|first-line|first-letter)(?![\w-])/i.test(
              s.slice(i + 1, end - 1),
            )
          ) {
            return false;
          }
          // a `::slotted()`, a `:host()` and a `:host-context()` take one
          // compound selector, and nothing else (CSS Scoping 1, 3.2)
          if (
            (element
              ? lower === 'slotted'
              : lower === 'host' || lower === 'host-context') &&
            !listedSelectorsFit(lower, s.slice(i + 1, end - 1))
          ) {
            return false;
          }
          // `::picker()` and `::scroll-button()` name what they are of: a
          // picker is a select's alone (CSS Forms 1), and a button one
          // direction's, or `*`, each of them (CSS Overflow 5, 3.2)
          const of = element ? ELEMENT_ARGUMENT.get(lower) : undefined;
          if (of && !of.test(s.slice(i + 1, end - 1).trim())) return false;
          i = end;
        } else if (!element && NEEDS_ARGUMENT.has(lower)) return false;
        // and a functional pseudo-element written bare is none (CSS Shadow
        // Parts, CSS Scoping 1, CSS Highlight API 1): `::part {}` is no
        // rule (WPT's css/cssom/invalid-pseudo-elements)
        else if (element && BARE_REFUSED.has(lower)) return false;
        else if (element && ELEMENT_ARGUMENT.has(lower)) {
          return false;
        }
      } else {
        return false;
      }
    }
    expectCompound = false;
  }
  return !expectCompound;
}

/**
 * Whether the selectors a pseudo-class or a `::slotted()` takes are each
 * one, as `selector()` asks (CSS Conditional 4, 3.1): a list is read with
 * nothing forgiven there, so `:is(:foo, .a)` is no selector, and neither
 * is `:is()`. A `:has()`'s are relative, with no `:has()` in them at any
 * depth; an `:nth-child()`'s are what follows its `of`; and a `:host()`'s
 * or a `::slotted()`'s is one compound.
 */
function listedSelectorsFit(
  name: string,
  argument: string,
  /** Read as `selector()` reads it, nothing forgiven anywhere in it; else
   *  as a sheet does, where an `:is()` inside forgives what it holds and
   *  a `:has()` in a `:has()` is `hasInHas`' to judge. */
  strict = true,
): boolean {
  let list = argument;
  let relative = false;
  let compound = false;
  switch (name) {
    case 'is':
    case 'where':
    case 'not':
    case 'matches':
      break;
    case 'has':
      if (strict && /:has\(/i.test(argument)) return false;
      relative = true;
      break;
    case 'nth-child':
    case 'nth-last-child': {
      const of = /^[^,]*?\sof\s([^]*)$/i.exec(argument);
      if (!of) return true;
      list = of[1];
      break;
    }
    case 'host':
    case 'host-context':
    case 'slotted':
      compound = true;
      break;
    default:
      return true;
  }
  const entries = splitTopLevelCommas(list);
  if (compound && entries.length !== 1) return false;
  return entries.every((entry) => {
    let one = entry.trim();
    if (relative && /^[>+~]/.test(one)) one = one.slice(1).trim();
    return (
      one !== '' && isSelector(one, strict) && !(compound && combines(one))
    );
  });
}

/** Whether a selector has a combinator in it: more than one compound. */
function combines(selector: string): boolean {
  for (let i = 0; i < selector.length; i = componentEnd(selector, i)) {
    const c = selector[i];
    if (isSpace(c) || c === '>' || c === '+' || c === '~') return true;
  }
  return false;
}

/**
 * Whether a pseudo-class takes the argument it is given: one where it
 * takes one — `:lang()` names no language, and makes its group invalid as
 * an unknown name does — and none where it takes none. `:is()` and
 * `:where()` forgive an empty list; a vendor's are its own affair.
 */
function argumentFits(name: string, argument: string): boolean {
  if (name.startsWith('-')) return true;
  // a list of a transition's types, each a name of the page's: neither
  // `none` nor the user agent's `-ua-` (CSS View Transitions 2, 3.3)
  if (name === 'active-view-transition-type') {
    return argument.split(',').every((type) => {
      const t = type.trim();
      if (!startsIdent(t, 0) || identEnd(t, 0) !== t.length) return false;
      const lower = asciiLower(readIdent(t, 0).value);
      return lower !== 'none' && !lower.startsWith('-ua-');
    });
  }
  // one identifier: a direction, a custom element's state
  if (name === 'dir' || name === 'state') {
    const t = argument.trim();
    return startsIdent(t, 0) && identEnd(t, 0) === t.length;
  }
  // levels, each an integer (Selectors 5, 14.3): `:heading(2n)` is none
  if (name === 'heading') {
    return splitTopLevelCommas(argument).every((level) =>
      /^[+-]?\d+$/.test(level.trim()),
    );
  }
  // ranges of languages, each an identifier or a string (Selectors 4, 7.2)
  if (name === 'lang') {
    return splitTopLevelCommas(argument).every((range) => {
      const t = range.trim();
      return t[0] === '"' || t[0] === "'"
        ? t.length > 1 && stringEnd(t, 0) === t.length && t.endsWith(t[0])
        : startsIdent(t, 0) && identEnd(t, 0) === t.length;
    });
  }
  // a place, and nothing after it but `of` (Selectors 4, 14.4)
  if (name === 'nth-child' || name === 'nth-last-child') {
    if (/^[+-]?(?:\d+n?|n)\s+\d/i.test(argument.trim())) return false;
  }
  if (NEEDS_ARGUMENT.has(name)) {
    return name === 'is' || name === 'where' || /\S/.test(argument);
  }
  return MAY_TAKE_ARGUMENT.has(name);
}

/** A name with its ASCII letters in lower case, and no other letter's. */
export function asciiLower(name: string): string {
  return name.replace(/[A-Z]+/g, (upper) => upper.toLowerCase());
}

/** The pseudo-classes that are functions, and are nothing without it. */
const NEEDS_ARGUMENT = new Set([
  'active-view-transition-type',
  'contains',
  'dir',
  'has',
  'host-context',
  'icontains',
  'is',
  'lang',
  'matches',
  'not',
  'nth-child',
  'nth-col',
  'nth-last-child',
  'nth-last-col',
  'nth-last-of-type',
  'nth-of-type',
  'state',
  'where',
]);

/** The ones that are a pseudo-class with an argument or without. */
const MAY_TAKE_ARGUMENT = new Set(['current', 'future', 'host', 'past']);

/**
 * Whether a pseudo-class or pseudo-element is one: an unknown one makes its
 * selector invalid, and with it the group (CSS 2.1 4.1.7) — which is also
 * what a browser does with another engine's `:-moz-…`. A vendor prefix is
 * let through: which of them a browser knows is its own affair.
 */
function knownPseudo(name: string, element: boolean): boolean {
  // what the parser writes itself, `:-rx-ns()` and its kin
  if (name.startsWith('-rx-')) return true;
  if (element) {
    return (
      PSEUDO_ELEMENTS.has(name) ||
      VENDOR_ELEMENTS.has(name) ||
      // a `::-webkit-` one is a selector whatever it names, and matches
      // nothing where nothing knows it (Compat Standard, "::-webkit-
      // pseudo-elements"): a list with one in it stands, where another
      // vendor's, `::-moz-x`, `::-apple-x`, takes its list with it
      /^-webkit-./s.test(name)
    );
  }
  return (
    PSEUDO_CLASSES.has(name) ||
    LEGACY_PSEUDO_ELEMENTS.test(name) ||
    VENDOR_CLASSES.has(name)
  );
}

/** The vendors' pseudo-classes a browser takes, which a sheet written for
 *  one keeps: any other, `:-khtml-drag`, `:-webkit-full-screen-ancestor`,
 *  is no selector, and takes its list with it. */
const VENDOR_CLASSES = new Set([
  '-webkit-autofill',
  '-webkit-any',
  '-moz-any',
  '-webkit-any-link',
  '-moz-any-link',
  '-webkit-full-screen',
  '-moz-full-screen',
  '-webkit-drag',
  '-moz-focusring',
  '-moz-placeholder',
  '-moz-placeholder-shown',
  '-moz-ui-invalid',
  '-moz-ui-valid',
  '-moz-read-only',
  '-moz-read-write',
  '-moz-only-whitespace',
]);

const PSEUDO_ELEMENTS = new Set([
  'before',
  'after',
  'first-line',
  'first-letter',
  'selection',
  'placeholder',
  'marker',
  'backdrop',
  'column',
  'file-selector-button',
  'cue',
  'part',
  'slotted',
  'spelling-error',
  'grammar-error',
  'target-text',
  'highlight',
  'details-content',
  // a find-in-page match (CSS Pseudo 4, 3.4)
  'search-text',
  // an option's mark in a customizable select, its button's icon and its
  // drop-down's picker (CSS UI 4)
  'checkmark',
  'picker-icon',
  'picker',
  // a scroll container's markers and their group (CSS Overflow 5, 3)
  'scroll-marker',
  'scroll-marker-group',
  'scroll-button',
  // a view transition's (CSS View Transitions 1, 3.2)
  'view-transition',
  'view-transition-group',
  'view-transition-group-children',
  'view-transition-image-pair',
  'view-transition-old',
  'view-transition-new',
]);

const PSEUDO_CLASSES = new Set([
  // css-select's own, which the matcher answers and the docs promise
  'button',
  'checkbox',
  'file',
  'header',
  'icontains',
  'image',
  'input',
  'parent',
  'password',
  'radio',
  'reset',
  'selected',
  'submit',
  'text',
  // CSS's
  'active',
  'any-link',
  'autofill',
  'blank',
  'buffering',
  'checked',
  'closed',
  'contains',
  'current',
  'default',
  'defined',
  'dir',
  'disabled',
  'empty',
  'enabled',
  'first',
  'first-child',
  'first-of-type',
  'focus',
  'focus-visible',
  'focus-within',
  'fullscreen',
  'future',
  'has',
  'has-slotted',
  'heading',
  'host',
  'host-context',
  'hover',
  'in-range',
  'indeterminate',
  'invalid',
  'is',
  'lang',
  'last-child',
  'last-of-type',
  'left',
  'link',
  'local-link',
  'matches',
  'modal',
  // a view transition's (CSS View Transitions 1, 3.3; 2, 3.3)
  'active-view-transition',
  'active-view-transition-type',
  'muted',
  'not',
  'nth-child',
  'nth-col',
  'nth-last-child',
  'nth-last-col',
  'nth-last-of-type',
  'nth-of-type',
  'only-child',
  'only-of-type',
  'open',
  'optional',
  'out-of-range',
  'past',
  'paused',
  'picture-in-picture',
  'placeholder-shown',
  'playing',
  'popover-open',
  'interest-source',
  'interest-target',
  // a WebXR DOM overlay's root, which no session here shows (WebXR DOM
  // Overlays, 3)
  'xr-overlay',
  'navigation-source',
  'read-only',
  'read-write',
  'required',
  'right',
  'root',
  'scope',
  'seeking',
  'stalled',
  'state',
  'target',
  'target-after',
  'target-before',
  'target-current',
  'target-within',
  'user-invalid',
  'user-valid',
  'valid',
  'visited',
  'volume-locked',
  'where',
]);

/**
 * Specificity, packed. Counted from the selector text rather than from a
 * parse: `#a` is an id, `.a`/`[a]`/`:a` is a class, a bare name is a type,
 * and a pseudo-*element* (`::before`) counts as a type. A pseudo-class
 * that takes selectors counts as Selectors 4 (17) has it: `:is()`,
 * `:not()` and `:has()` as the most specific selector in their list,
 * `:where()` as nothing, and `:nth-child(An+B of S)` as a class and the
 * most specific in S. Counted as a class each, `:where()` was not the
 * zero a library writes it to be: a typography plugin's
 * `.prose :where(p)` beat a page's own `.intro p`.
 */
const LEGACY_PSEUDO_ELEMENTS = /^(?:before|after|first-line|first-letter)$/i;

/**
 * Whether `selector()` takes a pseudo-element (CSS Conditional 4, 3.1):
 * every one a rule takes, the form controls' and scrolling's that browsers
 * have and nothing here draws, and of a vendor's only those a browser has —
 * an unknown `::-webkit-…` is no selector there, where a rule keeps it.
 */
function supportedElement(name: string): boolean {
  if (name.startsWith('-')) return VENDOR_ELEMENTS.has(name);
  return PSEUDO_ELEMENTS.has(name) || SUPPORTED_ELEMENTS.has(name);
}

const SUPPORTED_ELEMENTS = new Set([
  'picker',
  'picker-icon',
  'checkmark',
  'scroll-button',
  'scroll-marker',
  'scroll-marker-group',
  'search-text',
]);

/** The pseudo-elements that name what they are of, and are nothing
 *  without it. */
const ELEMENT_ARGUMENT: ReadonlyMap<string, RegExp> = new Map([
  ['picker', /^select$/i],
  [
    'scroll-button',
    /^(?:\*|up|down|left|right|(?:block|inline)-(?:start|end)|prev|next)$/i,
  ],
]);
/** The pseudo-elements that are functions alone. */
const BARE_REFUSED = new Set(['part', 'slotted', 'highlight']);

const VENDOR_ELEMENTS = new Set([
  '-webkit-scrollbar',
  '-webkit-scrollbar-button',
  '-webkit-scrollbar-corner',
  '-webkit-scrollbar-thumb',
  '-webkit-scrollbar-track',
  '-webkit-scrollbar-track-piece',
  '-webkit-resizer',
  '-webkit-input-placeholder',
  '-webkit-file-upload-button',
  '-webkit-search-cancel-button',
  '-webkit-search-decoration',
  '-webkit-inner-spin-button',
  '-webkit-outer-spin-button',
  '-webkit-details-marker',
  '-webkit-calendar-picker-indicator',
  '-webkit-slider-thumb',
  '-webkit-slider-runnable-track',
  '-webkit-progress-bar',
  '-webkit-progress-value',
  '-webkit-meter-bar',
  '-webkit-color-swatch',
  '-webkit-color-swatch-wrapper',
  '-moz-selection',
  '-moz-placeholder',
  '-moz-range-thumb',
  '-moz-range-track',
  '-moz-focus-inner',
]);

/** The highlights, which follow `::part()` as its tree-abiding ones do. */
const HIGHLIGHTS =
  /^(?:selection|target-text|spelling-error|grammar-error|highlight|search-text)$/i;

/** What `selector()` lets follow a pseudo-element: a `::marker` of a
 *  `::before` or an `::after`, its `::column`s, and what is in the box of a
 *  `::details-content` (CSS Pseudo 4, 4.2). */
function followsElement(by: string, next: string): boolean {
  const name = asciiLower(next);
  if (by === 'before' || by === 'after') {
    return name === 'marker' || name === 'column';
  }
  if (by === 'details-content') {
    return /^(?:before|after|marker|first-line|first-letter|placeholder|selection)$/.test(
      name,
    );
  }
  return false;
}

/** The pseudo-classes that may follow a pseudo-element. */
const USER_ACTIONS = /^(?:hover|active|focus|focus-visible|focus-within)$/i;

/** The pseudo-elements that may follow `::part()` or `::slotted()`: the
 *  ones of an element that are in its box tree, or beside it, as a
 *  `::backdrop` is in the top layer (CSS Position 4, 3.1). */
const TREE_ABIDING =
  /^(?:before|after|marker|placeholder|file-selector-button|backdrop|first-line|first-letter|selection)$/i;

/** The pseudo-elements beside the tree-abiding ones and the highlights
 *  that may follow `::part()` (WPT's pseudo-elements-after-part). */
const AFTER_PART =
  /^(?:cue|details-content|search-text|picker|picker-icon|checkmark|view-transition(?:-group|-image-pair|-old|-new)?)$/i;

/** The pseudo-elements that may follow `::picker(select)`: those of the
 *  picker's own box, and another picker's (CSS Forms 1). */
const AFTER_PICKER =
  /^(?:picker|before|after|marker|placeholder|backdrop|first-letter|first-line)$/i;

/** The pseudo-elements that may follow `::slotted()`: those of an element's
 *  box, and its `::backdrop` in the top layer, and not the ones of its
 *  text, `::first-line` and `::selection`
 *  (CSS Scoping 1, 3.2.2; WPT's slotted-parsing). */
const AFTER_SLOTTED =
  /^(?:before|after|marker|placeholder|file-selector-button|backdrop|details-content|picker|picker-icon|checkmark|scroll-marker|scroll-marker-group|scroll-button)$/i;

/** The pseudo-classes no `::part()` may be followed by besides the
 *  structural ones: those of a shadow tree's host, and a page's. */
const NOT_AFTER_PART = /^(?:host|host-context|scope|left|right|first)$/i;

/**
 * Whether the pseudo-class at `at` (its colon) may follow a `::part()` or a
 * `::slotted()`. A `::part()` takes any but the structural ones and the
 * host's, and a `:not()` of what it takes; a `::slotted()` none. Both take
 * an `:is()` and a `:where()`, which forgive what may not follow them, so
 * `selector()` asks that each entry may.
 */
function followsShadow(
  shadowed: string,
  s: string,
  at: number,
  supports: boolean,
): boolean {
  const name = readIdent(s, at + 1);
  const lower = asciiLower(name.value);
  const pseudo = shadowed === 'part' ? '::part(a)' : '::slotted(*)';
  const entries = (): string[] => {
    if (s[name.end] !== '(') return [];
    const end = componentEnd(s, name.end);
    return splitTopLevelCommas(s.slice(name.end + 1, end - 1));
  };
  if (lower === 'is' || lower === 'where') {
    if (!supports) return true;
    const list = entries();
    return (
      list.length > 0 &&
      list.every((e) => e.trim() !== '' && isSelector(pseudo + e.trim(), true))
    );
  }
  if (shadowed !== 'part') return false;
  if (STRUCTURAL.test(lower) || NOT_AFTER_PART.test(lower)) return false;
  if (lower === 'not') {
    return entries().every(
      (e) => e.trim() !== '' && isSelector(pseudo + e.trim(), supports),
    );
  }
  return true;
}

/** The pseudo-classes that ask where an element is among its siblings,
 *  which no `::part()` may be followed by: a part is a part wherever it
 *  is (CSS Shadow Parts 1, 4.2). */
const STRUCTURAL =
  /^(?:first-child|last-child|only-child|first-of-type|last-of-type|only-of-type|nth-child|nth-last-child|nth-of-type|nth-last-of-type|empty|root|has)$/i;

export function specificityOf(selector: string): number {
  let ids = 0;
  let classes = 0;
  let types = 0;
  /** What the selectors inside pseudo-classes come to, packed. */
  let inner = 0;
  let i = 0;
  const n = selector.length;
  while (i < n) {
    const c = selector[i];
    if (c === '#') {
      ids += 1;
      i = identEnd(selector, i + 1);
    } else if (c === '.') {
      classes += 1;
      i = identEnd(selector, i + 1);
    } else if (c === '[') {
      classes += 1;
      i = componentEnd(selector, i);
    } else if (c === ':') {
      if (selector[i + 1] === ':') {
        types += 1;
        const name = readIdent(selector, i + 2);
        i = name.end;
        if (selector[i] === '(') {
          // `::slotted()` counts its compound, and `::part()`'s names are
          // no selector (CSS Scoping 1, 3.2.2; CSS Shadow Parts 1, 4.1)
          const end = componentEnd(selector, i);
          if (name.value.toLowerCase() === 'slotted') {
            inner += specificityOf(selector.slice(i + 1, end - 1));
          }
          i = end;
        }
      } else {
        const name = readIdent(selector, i + 1);
        const lower = name.value.toLowerCase();
        i = name.end;
        let argument: string | null = null;
        if (selector[i] === '(') {
          const end = componentEnd(selector, i);
          argument = selector.slice(i + 1, end - 1);
          i = end;
        }
        // CSS 2 spelled the four pseudo-elements it had with one colon
        if (LEGACY_PSEUDO_ELEMENTS.test(name.value)) {
          types += 1;
        } else if (lower === '-rx-ns') {
          // a namespace is the type's, and counts nothing of its own
        } else if (argument !== null && SELECTOR_LIST_PSEUDOS.has(lower)) {
          inner += mostSpecific(argument);
        } else if (argument !== null && HOST_PSEUDOS.has(lower)) {
          // a pseudo-class, and its compound (CSS Scoping 1, 3.2.1)
          classes += 1;
          inner += specificityOf(argument);
        } else if (argument !== null && lower === 'where') {
          // nothing
        } else {
          classes += 1;
          if (argument !== null && NTH_OF_PSEUDOS.has(lower)) {
            const of = /\sof\s/i.exec(argument);
            if (of)
              inner += mostSpecific(argument.slice(of.index + of[0].length));
          }
        }
      }
    } else if (c === '*') {
      // the universal selector counts nothing
      i += 1;
    } else if (startsIdent(selector, i)) {
      types += 1;
      i = identEnd(selector, i);
    } else {
      i += 1;
    }
  }
  return ids * 1_000_000 + classes * 1_000 + types + inner;
}

/** The pseudo-classes whose specificity is their argument's most specific
 *  selector, the old names of `:is()` among them. */
const SELECTOR_LIST_PSEUDOS = new Set([
  'is',
  'not',
  'has',
  'matches',
  '-webkit-any',
  '-moz-any',
]);

/** `:host()` and `:host-context()`, whose specificity is a pseudo-class's
 *  and their argument's. */
const HOST_PSEUDOS = new Set(['host', 'host-context']);

/** The pseudo-classes an `of S` may follow. */
const NTH_OF_PSEUDOS = new Set(['nth-child', 'nth-last-child']);

/** The specificity of the most specific selector in a list, packed. An
 *  entry naming a pseudo-element counts nothing: it is no selector in such
 *  a list, which `:is()` forgives and `:not()` and `:has()` refuse
 *  (Selectors 4, 4.2), so `:is(*, ::before) *` is as specific as `*`
 *  (WPT's contextually-invalid-selectors-002). */
function mostSpecific(list: string): number {
  let most = 0;
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= list.length; i += 1) {
    const c = list[i];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === '"' || c === "'" || c === '\\') {
      i = componentEnd(list, i) - 1;
    } else if ((c === ',' && depth === 0) || i === list.length) {
      const entry = list.slice(start, i);
      if (!namesPseudoElement(entry)) {
        most = Math.max(most, specificityOf(entry));
      }
      start = i + 1;
    }
  }
  return most;
}

// --- the little scanner -----------------------------------------------------

function skipTrivia(text: string, from: number): number {
  let i = from;
  for (;;) {
    while (i < text.length && isSpace(text[i])) i += 1;
    if (text[i] === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      i = close < 0 ? text.length : close + 2;
      continue;
    }
    // A stray `<!--` / `-->` is legal at the top of an old stylesheet.
    if (text.startsWith('<!--', i)) {
      i += 4;
      continue;
    }
    if (text.startsWith('-->', i)) {
      i += 3;
      continue;
    }
    return i;
  }
}

function isSpace(c: string): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
}

/** A character an identifier may start with, before escapes: a letter, an
 *  underscore, anything past ASCII. */
function isNameStart(c: string | undefined): boolean {
  if (c === undefined) return false;
  const code = c.charCodeAt(0);
  return (
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x41 && code <= 0x5a) ||
    code === 0x5f ||
    code >= 0x80
  );
}

function isNameChar(c: string | undefined): boolean {
  if (c === undefined) return false;
  const code = c.charCodeAt(0);
  return isNameStart(c) || (code >= 0x30 && code <= 0x39) || code === 0x2d;
}

/** Whether a backslash at `at` escapes what follows — not a newline, and
 *  not the end of the text. */
function isEscape(text: string, at: number): boolean {
  if (text[at] !== '\\' || at + 1 >= text.length) return false;
  const next = text[at + 1];
  return next !== '\n' && next !== '\r' && next !== '\f';
}

/**
 * Whether an identifier starts at `at` (CSS Syntax 4.3.10): a name-start
 * character or an escape, after at most one hyphen — or two hyphens. Every
 * character this accepts, `readIdent` steps over: a scan that finds an
 * identifier and then reads none of it never moves again, which is how a
 * `*` selector once hung the application.
 */
export function startsIdent(text: string, at: number): boolean {
  const c = text[at];
  if (c === '-') {
    const d = text[at + 1];
    return isNameStart(d) || d === '-' || isEscape(text, at + 1);
  }
  return isNameStart(c) || isEscape(text, at);
}

/** Where an identifier from `at` ends, its escapes stepped over. */
function identEnd(text: string, at: number): number {
  let i = at;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x30 && code <= 0x39) ||
      code === 0x2d ||
      code === 0x5f ||
      code >= 0x80
    ) {
      i += 1;
    } else if (code === 0x5c && isEscape(text, i)) {
      i = readEscape(text, i).end;
    } else {
      break;
    }
  }
  return i;
}

/** An identifier from `at`, its escapes resolved, and where it ends. */
export function readIdent(
  text: string,
  at: number,
): { value: string; end: number } {
  const end = identEnd(text, at);
  const raw = text.slice(at, end);
  if (!raw.includes('\\')) return { value: raw, end };
  let value = '';
  let i = at;
  while (i < end) {
    if (text[i] === '\\') {
      const escape = readEscape(text, i);
      value += escape.char;
      i = escape.end;
    } else {
      value += text[i];
      i += 1;
    }
  }
  return { value, end };
}

/** The character an escape at `at` stands for, and where it ends: up to six
 *  hex digits and one white space after them, or the next character. */
function readEscape(text: string, at: number): { char: string; end: number } {
  let i = at + 1;
  let hex = '';
  while (hex.length < 6 && i < text.length && /[0-9a-fA-F]/.test(text[i])) {
    hex += text[i];
    i += 1;
  }
  if (!hex) return { char: text[i] ?? '�', end: i + 1 };
  if (text[i] === '\r' && text[i + 1] === '\n') i += 2;
  else if (isSpace(text[i] ?? '')) i += 1;
  const code = parseInt(hex, 16);
  const char =
    code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
      ? '�'
      : String.fromCodePoint(code);
  return { char, end: i };
}

/**
 * Where the component value starting at `at` ends (CSS Syntax 5.4.7): a
 * string to its closing quote (or the line that breaks it), an escape, a
 * `url(…)` to its parenthesis, a bracketed block to its match — whatever
 * closing brackets of another kind it holds — and otherwise one character.
 * Every scan below goes through this, so a brace in a string, a bracket
 * escaped with a backslash and a semicolon in `url(a;b)` are what they are
 * everywhere at once.
 */
function componentEnd(text: string, at: number): number {
  const c = text[at];
  if (c === '"' || c === "'") return stringEnd(text, at);
  if (c === '\\') return isEscape(text, at) ? readEscape(text, at).end : at + 1;
  if (c === '(' || c === '[' || c === '{') return blockEnd(text, at);
  if (
    (c === 'u' || c === 'U') &&
    text[at + 3] === '(' &&
    text.slice(at, at + 3).toLowerCase() === 'url' &&
    !isNameChar(text[at - 1])
  ) {
    return urlEnd(text, at + 3);
  }
  return at + 1;
}

function stringEnd(text: string, at: number): number {
  const quote = text[at];
  let i = at + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === quote) return i + 1;
    // a newline ends a string that has not ended: it is a bad string, and
    // the newline is not in it
    if (c === '\n' || c === '\r' || c === '\f') return i;
    i = c === '\\' ? escapeEnd(text, i) : i + 1;
  }
  return text.length;
}

/** Where a backslash at `at` stops meaning something inside a string: a
 *  newline after it continues the line, and an escape — six hex digits and
 *  the white space after them included — is read whole. */
/** Where an escape at `at` ends: past its hex digits and the one space
 *  that may close them, or past the character it escapes. */
export function escapeEnd(text: string, at: number): number {
  if (text[at + 1] === '\r' && text[at + 2] === '\n') return at + 3;
  if (isEscape(text, at)) return readEscape(text, at).end;
  return Math.min(text.length, at + 2);
}

function blockEnd(text: string, at: number): number {
  // the closing brackets awaited, innermost last: a block in a block is a
  // step of this loop, never a frame, or a page's 60,000 open brackets are
  // as many frames and the stack runs out (WPT's unclosed-open-brackets)
  const closers = [closerOf(text.charCodeAt(at))];
  let i = at + 1;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === closers[closers.length - 1]) {
      closers.pop();
      i += 1;
      if (!closers.length) return i;
    } else if (code === 0x28 || code === 0x5b || code === 0x7b) {
      closers.push(closerOf(code));
      i += 1;
    } else {
      // a closing bracket of another kind inside is only a token
      i = opens(code) ? componentEnd(text, i) : i + 1;
    }
  }
  return text.length;
}

/** The bracket that closes one that opens. */
function closerOf(open: number): number {
  return open === 0x28 ? 0x29 : open === 0x5b ? 0x5d : 0x7d;
}

/** Whether a character starts a component value longer than itself: a
 *  quote, an escape, an opening bracket, or the `u` of a `url(`. Every other
 *  character is its own, which is what keeps a scan a loop over codes. */
function opens(code: number): boolean {
  return (
    code === 0x22 ||
    code === 0x27 ||
    code === 0x5c ||
    code === 0x28 ||
    code === 0x5b ||
    code === 0x7b ||
    code === 0x75 ||
    code === 0x55
  );
}

/** `url(` at the parenthesis: a quoted argument is a function like any
 *  other; an unquoted one runs to its `)` with its escapes. */
/** Where a `url(` whose parenthesis is at `paren` ends: past its `)`. */
export function urlEnd(text: string, paren: number): number {
  let i = paren + 1;
  while (i < text.length && isSpace(text[i])) i += 1;
  if (text[i] === '"' || text[i] === "'") return blockEnd(text, paren);
  while (i < text.length) {
    const c = text[i];
    if (c === ')') return i + 1;
    i += c === '\\' ? 2 : 1;
  }
  return text.length;
}

/**
 * A `url(…)` as CSS Syntax 3 reads it (4.3.6): quoted, a string, which the
 * end of the sheet may close as it closes the parenthesis; or unquoted, to
 * its `)`, with white space only around it and its escapes resolved. `null`
 * for `none`, or a url of nothing. `undefined` for a bad url — a quote, a
 * parenthesis or white space inside an unquoted one, or anything after a
 * quoted one's string — which makes the declaration it is in invalid.
 */
export function parseUrl(value: string): string | null | undefined {
  const v = value.trim();
  if (!v || v.toLowerCase() === 'none') return null;
  if (!/^url\(/i.test(v)) return unquote(v) || null;
  let i = 4;
  while (i < v.length && isSpace(v[i])) i += 1;
  let out = '';
  const quote = v[i];
  if (quote === '"' || quote === "'") {
    i += 1;
    while (i < v.length && v[i] !== quote) {
      if (v[i] === '\\') {
        if (v[i + 1] === '\n') {
          i += 2;
          continue;
        }
        const escape = readEscape(v, i);
        out += escape.char;
        i = escape.end;
      } else if (v[i] === '\n' || v[i] === '\r' || v[i] === '\f') {
        // a newline ends the string as a bad one, and the url with it
        // (CSS Syntax 3, 4.3.5): `@namespace url('fail);` declares nothing
        return undefined;
      } else {
        out += v[i];
        i += 1;
      }
    }
    i += 1;
    while (i < v.length && isSpace(v[i])) i += 1;
    if (i < v.length && v[i] !== ')') return undefined;
    return rest(v, i) ? undefined : out || null;
  }
  while (i < v.length && v[i] !== ')') {
    const c = v[i];
    if (isSpace(c)) {
      while (i < v.length && isSpace(v[i])) i += 1;
      if (i < v.length && v[i] !== ')') return undefined;
      break;
    }
    if (c === '"' || c === "'" || c === '(') return undefined;
    if (c === '\\') {
      if (!isEscape(v, i)) return undefined;
      const escape = readEscape(v, i);
      out += escape.char;
      i = escape.end;
      continue;
    }
    out += c;
    i += 1;
  }
  return rest(v, i) ? undefined : out || null;
}

/** A `url()`'s request URL modifiers (CSS Values 5, 4.5.1.3), each where it
 *  was said: the CORS mode, the integrity metadata and the referrer policy
 *  its image is fetched under, and the parameters it is shown with. */
export interface UrlModifiers {
  crossOrigin?: 'anonymous' | 'use-credentials';
  integrity?: string;
  referrerPolicy?: string;
  /** Its `param()`s (CSS Linked Parameters 1), as they serialize. */
  params?: string[];
}

/** The policies a `referrer-policy()` takes, Referrer Policy's tokens but
 *  for the empty one. */
const URL_REFERRER_POLICIES = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'same-origin',
  'origin',
  'strict-origin',
  'origin-when-cross-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

const MODIFIER_NAME = /[a-z-]+\(/iy;

/**
 * A `url()` of a string with request URL modifiers after it (CSS Values 5,
 * 4.5.1.3): the url — null for one of nothing — and the modifiers, in any
 * order and each at most once. Only the function form takes one: an
 * unquoted `url(` is a single token, which nothing follows inside. Null
 * where it is no such `url()`, a string alone or none, which `parseUrl`
 * reads; undefined where what follows the string is no modifier, which
 * makes the declaration it is in invalid.
 */
export function parseModifiedUrl(
  value: string,
): { url: string | null; modifiers: UrlModifiers } | null | undefined {
  const v = value.trim();
  if (!/^url\(/i.test(v)) return null;
  let i = 4;
  while (i < v.length && isSpace(v[i])) i += 1;
  const quote = v[i];
  if (quote !== '"' && quote !== "'") return null;
  const close = stringEnd(v, i);
  // an unclosed or bad string is `parseUrl`'s to judge
  if (close <= i + 1 || v[close - 1] !== quote) return null;
  let j = close;
  while (j < v.length && isSpace(v[j])) j += 1;
  if (j >= v.length || v[j] === ')') return null;
  const modifiers: UrlModifiers = {};
  while (j < v.length && v[j] !== ')') {
    MODIFIER_NAME.lastIndex = j;
    const named = MODIFIER_NAME.exec(v);
    if (!named) return undefined;
    const paren = j + named[0].length - 1;
    const end = blockEnd(v, paren);
    if (v[end - 1] !== ')') return undefined;
    const name = named[0].slice(0, -1).toLowerCase();
    const arg = v.slice(paren + 1, end - 1).trim();
    if (name === 'cross-origin') {
      const mode = arg.toLowerCase();
      if (
        modifiers.crossOrigin ||
        !/^(?:anonymous|use-credentials)$/.test(mode)
      )
        return undefined;
      modifiers.crossOrigin = mode as UrlModifiers['crossOrigin'];
    } else if (name === 'integrity') {
      if (modifiers.integrity !== undefined) return undefined;
      if (
        (arg[0] !== '"' && arg[0] !== "'") ||
        stringEnd(arg, 0) !== arg.length ||
        arg[arg.length - 1] !== arg[0] ||
        arg.length < 2
      ) {
        return undefined;
      }
      const text = parseUrl(`url(${arg})`);
      if (text === undefined) return undefined;
      modifiers.integrity = text ?? '';
    } else if (name === 'referrer-policy') {
      const policy = arg.toLowerCase();
      if (modifiers.referrerPolicy || !URL_REFERRER_POLICIES.has(policy))
        return undefined;
      modifiers.referrerPolicy = policy;
    } else if (name === 'param') {
      const param = parseLinkParam(v.slice(j, end));
      if (!param) return undefined;
      (modifiers.params ??= []).push(linkParamText(param));
    } else return undefined;
    j = end;
    while (j < v.length && isSpace(v[j])) j += 1;
  }
  if (j !== v.length - 1) return undefined;
  const url = parseUrl(v.slice(0, close) + ')');
  if (url === undefined) return undefined;
  return { url, modifiers };
}

/** A `url()` of a url and its request URL modifiers as CSSOM writes one:
 *  the url quoted, then the modifiers in the grammar's order — `cross-origin()`,
 *  `integrity()`, `referrer-policy()` — whatever order they were written in. */
export function modifiedUrlText(url: string, modifiers: UrlModifiers): string {
  let text = cssUrl(url).slice(0, -1);
  if (modifiers.crossOrigin) text += ` cross-origin(${modifiers.crossOrigin})`;
  if (modifiers.integrity !== undefined) {
    text += ` integrity(${cssUrl(modifiers.integrity).slice(4, -1)})`;
  }
  if (modifiers.referrerPolicy) {
    text += ` referrer-policy(${modifiers.referrerPolicy})`;
  }
  for (const param of modifiers.params ?? []) text += ` ${param}`;
  return `${text})`;
}

/**
 * A `url()` resolved against `base`, as the key a store asks for it by:
 * the url, with what its request URL modifiers say after it
 * (`requestKeyed`). Null for one of nothing, undefined for a bad one.
 */
function resolvedKey(
  text: string,
  base: string | null,
): string | null | undefined {
  const modified = parseModifiedUrl(text);
  if (modified === undefined) return undefined;
  const url = modified ? modified.url : parseUrl(text);
  if (typeof url !== 'string') return url;
  const resolved = resolveUrl(url, base);
  if (!modified) return resolved;
  const { crossOrigin, integrity, referrerPolicy } = modified.modifiers;
  return requestKeyed(resolved, {
    mode: crossOrigin ?? null,
    integrity,
    referrerPolicy,
  });
}

/** A `url()` as the text it computes to: absolute against `base` where it
 *  is relative, its modifiers in their canonical order. Null where it is
 *  none with modifiers. */
export function modifiedUrlAgainst(value: string, base: string): string | null {
  const read = parseModifiedUrl(value);
  if (!read) return null;
  const url =
    read.url && read.url[0] !== '#' && !/^data:/i.test(read.url)
      ? resolveUrl(read.url, base)
      : (read.url ?? '');
  return modifiedUrlText(url, read.modifiers);
}

/** Whether anything follows a url's `)` at `at`: `url(a) repeat` is no
 *  image, and the declaration it is in is invalid. */
function rest(v: string, at: number): boolean {
  return at + 1 < v.length && v.slice(at + 1).trim() !== '';
}

function unquote(value: string): string {
  const v = value.trim();
  if (
    v.length >= 2 &&
    (v[0] === '"' || v[0] === "'") &&
    v[v.length - 1] === v[0]
  ) {
    return v.slice(1, -1);
  }
  return v;
}

/** The first `target` from `at` that no string, escape or bracket holds, or
 *  the length of the text. */
function scanTo(text: string, at: number, target: string): number {
  const want = target.charCodeAt(0);
  let i = at;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === want) return i;
    i = opens(code) ? componentEnd(text, i) : i + 1;
  }
  return text.length;
}

/** Whether a `!` stands in a value outside its strings and brackets. */
function hasBang(value: string): boolean {
  if (!value.includes('!')) return false;
  for (let at = scanTo(value, 0, '!'); at < value.length;) {
    // `<!--` is a token of its own, which a custom property may hold
    if (value[at - 1] !== '<' || !value.startsWith('--', at + 1)) return true;
    at = scanTo(value, at + 1, '!');
  }
  return false;
}

/**
 * A value with its escapes resolved outside its strings and `url()`s:
 * `\67reen` is `green`. A string keeps its escapes for whoever reads its
 * text, `content` among them.
 */
function unescapeValue(value: string): string {
  if (!value.includes('\\')) return value;
  let out = '';
  let i = 0;
  while (i < value.length) {
    if (isEscape(value, i)) {
      // Resolved where it stands for a name character; any other it is part
      // of an identifier that a value parser should see as one, not as the
      // tab or the semicolon it names — `red \9` is not `red`.
      const escape = readEscape(value, i);
      out +=
        isNameChar(escape.char) && !startsNoIdent(out, value, escape)
          ? escape.char
          : value.slice(i, escape.end);
      i = escape.end;
      continue;
    }
    const end = componentEnd(value, i);
    out += value.slice(i, end);
    i = end;
  }
  return out;
}

/** Whether a character an escape stands for would be no identifier's
 *  written out, where it starts one: `\31 996` is the name `1996`, and
 *  `1996` a number; `\2d` is the name `-`, and `-` no name. `out` is what
 *  comes before the escape, and `escape.end` where what comes after it
 *  starts. */
function startsNoIdent(
  out: string,
  value: string,
  escape: { char: string; end: number },
): boolean {
  if (!IDENT_OPEN.test(out)) return false;
  return escape.char === '-'
    ? !out.endsWith('-') && !startsIdent(`-${value.slice(escape.end)}`, 0)
    : escape.char >= '0' && escape.char <= '9';
}

/** Text that ends where an identifier may start, or one hyphen into one. A
 *  `#` is not it: what follows one is a colour's digits or a name. */
const IDENT_OPEN = /(?:^|[^-#\w\u0080-\uffff\\])-?$/;

/**
 * A `{…}` block: its body, and where the text goes on after it. The end of
 * a style sheet closes a block still open (CSS 2.1 4.2), so a block the end
 * cut off is everything after its brace. Cutting its last character as if
 * it were the `}` made `color: blue` `color: blu` — and left an unclosed
 * `rgb(` to reach paint whole or not, by where the sheet's whitespace fell.
 */
function readBlock(
  text: string,
  braceAt: number,
): { body: string; end: number } {
  const end = blockEnd(text, braceAt);
  const closed = text[end - 1] === '}' && end - 1 > braceAt;
  return { body: text.slice(braceAt + 1, closed ? end - 1 : end), end };
}

interface AtRule {
  name: string;
  prelude: string;
  block: string | null;
  /** Where `block` starts in the text it was read from. */
  blockAt: number;
  end: number;
}

/** An at-rule: its name, and everything up to its `;` or its block. */
function readAtRule(text: string, at: number): AtRule {
  const name = readIdent(text, at + 1);
  let i = name.end;
  // an `@property` statement's value may hold a block, past its colon
  let value = false;
  const property = /^property$/i.test(name.value);
  while (i < text.length && text[i] !== ';' && (text[i] !== '{' || value)) {
    if (property && text[i] === ':') value = true;
    i = opens(text.charCodeAt(i)) ? componentEnd(text, i) : i + 1;
  }
  const prelude = text.slice(name.end, i).trim();
  if (text[i] === '{') {
    const block = readBlock(text, i);
    return {
      name: name.value,
      prelude,
      block: block.body,
      blockAt: i + 1,
      end: block.end,
    };
  }
  return {
    name: name.value,
    prelude,
    block: null,
    blockAt: i,
    end: Math.min(text.length, i + 1),
  };
}

/** Where a width past a maximum starts, for the widths a restyle is due
 *  at: a sixty-fourth of a pixel past it, where the widths a display scale
 *  divides a device width into (`640.5` at 2x) fall on the right side. */
const MAX_EDGE = 1 / 64;

/** How far past a ratio a bound beyond it is — an aspect ratio's or a
 *  resolution's: past square is any width over the height. A power of two,
 *  so that a bound taken to its opposite and back is the number it was:
 *  `not (orientation: landscape)` is portrait, a square viewport included. */
const RATIO_EDGE = 2 ** -30;

/**
 * The media features a range is read on: the viewport's width and height,
 * and the screen's. `device-width` and `device-height` are the Web-exposed
 * screen area's (Media Queries 4, appendix A), which a user agent may answer
 * with the viewport's (CSSOM View 2.3), as a page's are here, and a frame's
 * document with the page's (`mediaMatches`' `screen`). Deprecated, and still
 * what a page from before `width` asks with: DuckDuckGo Lite's phone sheet is
 * `(max-device-width: 700px)`, and a query that went unread held, so a
 * desktop window got the phone's 12px dropdowns.
 */
type RangeSide = 'width' | 'height' | 'device-width' | 'device-height';

/**
 * A width range in Media Queries 4's syntax — `(width >= 48rem)`, `(60rem >
 * width)`, `(40rem <= width < 60rem)` — as the widths it holds between, or
 * null for a term that is not one. A strict bound is a sixty-fourth of a
 * pixel inside the value, where a viewport's width never lands.
 */
function widthRange(
  term: string,
  feature: RangeSide = 'width',
): SizeRange | null {
  const inner = /^\(\s*(.*?)\s*\)$/.exec(term)?.[1];
  if (!inner || !/[<>=]/.test(inner)) return null;
  const parts = inner.split(/\s*(<=|>=|<|>|=)\s*/);
  const isWidth = (part: string) => part.toLowerCase() === feature;
  const out: SizeRange = {};
  // `width OP value`, with the operator read from the width's side
  const bound = (op: string, value: string): boolean => {
    const len = parseLength(value, ZERO_UNITS);
    if (typeof len !== 'number') return false;
    const edge = 1 / 64;
    if (VIEWPORT_LENGTH.test(value)) {
      // measured as the query is matched
      const rel = (out.relative ??= []);
      if (op[0] === '>' || op === '=') {
        rel.push({ lo: true, value, shift: op === '>' ? edge : 0 });
      }
      if (op[0] === '<' || op === '=') {
        rel.push({ lo: false, value, shift: op === '<' ? -edge : 0 });
      }
      return true;
    }
    if (op === '>=' || op === '=') out.min = Math.max(out.min ?? 0, len);
    if (op === '>') out.min = Math.max(out.min ?? 0, len + edge);
    if (op === '<=' || op === '=') out.max = Math.min(out.max ?? Infinity, len);
    if (op === '<') out.max = Math.min(out.max ?? Infinity, len - edge);
    return true;
  };
  const flip: Record<string, string> = {
    '<': '>',
    '<=': '>=',
    '>': '<',
    '>=': '<=',
    '=': '=',
  };
  if (parts.length === 3 && isWidth(parts[0])) {
    return bound(parts[1], parts[2]) ? out : null;
  }
  if (parts.length === 3 && isWidth(parts[2])) {
    return bound(flip[parts[1]], parts[0]) ? out : null;
  }
  if (parts.length === 5 && isWidth(parts[2])) {
    // the two the same way round, and neither an `=`: any other is unknown
    if (parts[1][0] !== parts[3][0] || parts[1] === '=') return null;
    return bound(flip[parts[1]], parts[0]) && bound(parts[3], parts[4])
      ? out
      : null;
  }
  return null;
}

/** A range's bounds on one side, as numbers, or as lengths a viewport unit
 *  makes measured as the query is matched, `lo` for a lower bound. */
interface SizeRange {
  min?: number;
  max?: number;
  relative?: { lo: boolean; value: string; shift: number }[];
}

/** The bounds a range read, under the names of the side it was read on. */
function rangeBounds(range: SizeRange, lo: Bound, hi: Bound): MediaCondition {
  const out: MediaCondition = {};
  if (range.min !== undefined) out[lo] = range.min;
  if (range.max !== undefined) out[hi] = range.max;
  if (range.relative) {
    out.relative = range.relative.map((r) => ({
      bound: r.lo ? lo : hi,
      value: r.value,
      shift: r.shift,
    }));
  }
  return out;
}

/** The operator read from the other side of it. */
const FLIPPED: Record<string, string> = {
  '<': '>',
  '<=': '>=',
  '>': '<',
  '>=': '<=',
  '=': '=',
};

/**
 * A range in Media Queries 4's syntax of a feature that is no size of the
 * viewport (`widthRange`): an aspect ratio, a resolution, or one a desktop
 * screen answers with a number, as the bounds it sets or its answer. Null
 * where a value is none of the feature's, and undefined for a term that is no
 * such range. A strict bound is one `RATIO_EDGE` inside the value.
 */
function featureRange(
  term: string,
): MediaCondition | boolean | null | undefined {
  const inner = /^\(\s*(.*?)\s*\)$/s.exec(term)?.[1];
  if (!inner || !/[<>=]/.test(inner)) return undefined;
  const parts = inner.split(/\s*(<=|>=|<|>|=)\s*/);
  if (parts.length !== 3 && parts.length !== 5) return undefined;
  const isFeature = (part: string) =>
    RANGED_FEATURES.test(part) ||
    RANGED_NUMBERS.has(part.toLowerCase()) ||
    /^(?:horizontal|vertical)-viewport-segments$/i.test(part);
  const at = parts.length === 3 && isFeature(parts[0]) ? 0 : 2;
  if (!isFeature(parts[at])) return undefined;
  const name = parts[at].toLowerCase();
  // each `name op value`, the operator read from the name's side
  const tests: [string, string][] = [];
  if (at === 2) tests.push([FLIPPED[parts[1]], parts[0]]);
  if (at === 0) tests.push([parts[1], parts[2]]);
  if (parts.length === 5) {
    // the two the same way round, and neither an `=`
    if (parts[1][0] !== parts[3][0] || parts[1] === '=') return null;
    tests.push([parts[3], parts[4]]);
  }
  const segments = SEGMENT_FEATURES.exec(name);
  if (segments && !segments[1]) {
    // the viewport's segments, answered live: each bound an integer one
    const [lo, hi]: [Bound, Bound] =
      segments[2] === 'horizontal'
        ? ['minColumns', 'maxColumns']
        : ['minRows', 'maxRows'];
    const out: MediaCondition = {};
    for (const [op, value] of tests) {
      if (!/^[+-]?\d+$/.test(value)) return null;
      const n = Number(value);
      const at: [number | undefined, number | undefined] =
        op === '='
          ? [n, n]
          : op === '<'
            ? [undefined, n - 1]
            : op === '<='
              ? [undefined, n]
              : op === '>'
                ? [n + 1, undefined]
                : [n, undefined];
      if (at[0] !== undefined) out[lo] = Math.max(out[lo] ?? -Infinity, at[0]);
      if (at[1] !== undefined) out[hi] = Math.min(out[hi] ?? Infinity, at[1]);
    }
    return out;
  }
  const numeric = RANGED_NUMBERS.get(name);
  if (numeric !== undefined) {
    let holds = true;
    for (const [op, value] of tests) {
      if (!/^[+-]?\d+$/.test(value)) return null;
      const n = Number(value);
      holds &&=
        op === '='
          ? numeric === n
          : op[0] === '<'
            ? numeric < n || (op === '<=' && numeric === n)
            : numeric > n || (op === '>=' && numeric === n);
    }
    return holds;
  }
  const ratio = name.endsWith('aspect-ratio');
  const [lo, hi]: [Bound, Bound] = !ratio
    ? ['minResolution', 'maxResolution']
    : name.startsWith('device-')
      ? ['minDeviceAspect', 'maxDeviceAspect']
      : ['minAspect', 'maxAspect'];
  let out: MediaCondition = {};
  for (const [op, value] of tests) {
    const n = ratio ? ratioOf(value) : resolutionOf(value, false);
    if (n === null) return null;
    const bound: MediaCondition = {};
    if (op === '=' || op[0] === '>') {
      bound[lo] = op === '>' ? n + RATIO_EDGE : n;
    }
    if (op === '=' || op[0] === '<') {
      bound[hi] = op === '<' ? n - RATIO_EDGE : n;
    }
    const both = meet(out, bound);
    if (!both) return false;
    out = both;
  }
  return out;
}

const RANGED_FEATURES = /^(?:(?:device-)?aspect-ratio|resolution)$/i;

/** What a desktop screen answers the numeric features with. */
/** `horizontal-` and `vertical-viewport-segments`, `min-` and `max-` among
 *  them (CSS Viewport Segments 1, 4). */
const SEGMENT_FEATURES =
  /^(min-|max-)?(horizontal|vertical)-viewport-segments$/;

const RANGED_NUMBERS = new Map([
  ['color', 8],
  ['monochrome', 0],
  ['color-index', 0],
]);

/** How deep rules may nest before the ones further in are dropped: far
 *  past anything written by hand or by a framework, and short of what a
 *  generated sheet could make of the stack. */
const MAX_NESTING = 16;

/** What a rule's block holds besides declarations, `at` and `blockAt`
 *  saying where it and its block start in the block. */
type Nested = { at: number; blockAt: number; end: number } & (
  | { kind: 'rule'; prelude: string; body: string }
  /** Declarations after a nested rule, which are a rule of their own in
   *  its place (CSS Nesting 1, 3.2, `CSSNestedDeclarations`). */
  | { kind: 'declarations'; text: string }
  | { kind: 'at'; name: string; prelude: string; block: string | null }
);

/**
 * A style rule's block, parted into its declarations and the rules nested
 * in it. A declaration runs to its `;` and a nested rule to its block,
 * whichever comes first — `color: red;` and `a:hover { … }` — and a custom
 * property is a declaration whatever its value holds.
 */
function splitNested(body: string): {
  declarations: string;
  nested: Nested[];
} {
  let declarations = '';
  const nested: Nested[] = [];
  // the next `{`, which is looked for again only once it is passed: a block
  // with none in it was read to its end at each of its declarations
  let brace = -1;
  let i = 0;
  while (i < body.length) {
    i = skipTrivia(body, i);
    if (i >= body.length) break;
    if (body[i] === ';') {
      i += 1;
      continue;
    }
    if (body[i] === '@' && startsIdent(body, i + 1)) {
      const at = readAtRule(body, i);
      nested.push({
        kind: 'at',
        name: at.name,
        prelude: at.prelude,
        block: at.block,
        at: i,
        blockAt: at.blockAt,
        end: at.end,
      });
      i = at.end;
      continue;
    }
    const semi = scanTo(body, i, ';');
    if (brace < i) brace = scanTo(body, i, '{');
    if (
      brace < semi &&
      !CUSTOM_DECLARATION.test(body.slice(i, brace)) &&
      !blockValued(body, i, brace, semi)
    ) {
      const block = readBlock(body, brace);
      nested.push({
        kind: 'rule',
        prelude: trimSelector(body.slice(i, brace)),
        body: block.body,
        at: i,
        blockAt: brace + 1,
        end: block.end,
      });
      i = block.end;
      continue;
    }
    const declaration = `${body.slice(i, semi)};`;
    const last = nested[nested.length - 1];
    if (!last) declarations += declaration;
    else if (last.kind === 'declarations') {
      last.text += declaration;
      last.end = semi + 1;
    } else {
      nested.push({
        kind: 'declarations',
        text: declaration,
        at: i,
        blockAt: i,
        end: semi + 1,
      });
    }
    i = semi + 1;
  }
  return { declarations, nested };
}

/**
 * A block CSS Nesting reads, as CSSOM lists it (CSS Nesting 1, 3.2): the
 * declarations it opens with, and then each rule nested in it, as written,
 * and each run of declarations after one, a `CSSNestedDeclarations` of its
 * own. A style rule's own declarations are the first; a group rule nested
 * in a style rule, and an `@scope`, makes them its first run.
 */
export function blockParts(body: string): {
  own: string;
  items: { declarations: boolean; text: string }[];
} {
  const { declarations, nested } = splitNested(body);
  return {
    own: declarations,
    items: nested.map((item) =>
      item.kind === 'declarations'
        ? { declarations: true, text: item.text }
        : { declarations: false, text: body.slice(item.at, item.end).trim() },
    ),
  };
}

const CUSTOM_DECLARATION = /^\s*--[\w-]*\s*:/;

/**
 * Whether what starts at `i`, with a `{` at `brace` before its `;` at
 * `semi`, is a declaration all the same: a name, a colon and the block for
 * its whole value, the one way a property's value holds one (CSS Syntax 3,
 * 5.5.6). No selector ends in a colon, so it is no rule's either way, and
 * with a `var()` in it the declaration stands until it is substituted:
 * `color: { [ var(--a) ] }`.
 */
function blockValued(
  body: string,
  i: number,
  brace: number,
  semi: number,
): boolean {
  if (!startsIdent(body, i)) return false;
  let at = readIdent(body, i).end;
  while (at < brace && isSpace(body[at])) at += 1;
  if (body[at] !== ':') return false;
  at += 1;
  while (at < brace && isSpace(body[at])) at += 1;
  if (at !== brace) return false;
  const after = body.slice(blockEnd(body, brace), semi);
  return after.replace(IMPORTANT_RE, '').trim() === '';
}

/**
 * A nested rule's selectors against its parent's, as written (CSS Nesting
 * 1, 3): a selector that starts with `&` is the parent's with the rest
 * after it, `&:hover` the parent hovered; any other `&` is `:is()` of the
 * parent; one with none is relative to the parent, a descendant unless it
 * starts with a combinator. Null where one of them comes to no selector.
 */
function nestedSelectors(prelude: string, parents: string[]): string[] | null {
  const out: string[] = [];
  for (const part of splitTopLevel(prelude, ',')) {
    const written = trimSelector(part);
    if (!written) return null;
    const own = hasNesting(written) ? written : `& ${written}`;
    for (const parent of parents) {
      // `&` stands for no pseudo-element: a rule nested in one matches
      // nothing (CSS Nesting 1, 4)
      if (namesPseudoElement(parent)) continue;
      const resolved =
        own[0] === '&' &&
        !hasNesting(own.slice(1)) &&
        !/^[\w-]/.test(own.slice(1))
          ? parent + own.slice(1)
          : replaceNesting(own, `:is(${parent})`);
      // a `&` forgives nothing, though it is written as an `:is()`: a
      // `:has()` it puts in another makes no selector (WPT's has-nesting)
      const strict = /:has\(/i.test(parent)
        ? replaceNesting(own, `:-rx-nesting(${parent})`)
        : resolved;
      if (!isSelector(resolved) || hasInHas(strict)) return null;
      out.push(resolved);
    }
  }
  return out;
}

/**
 * An `@scope` rule's prelude: `(<scope-start>)? [to (<scope-end>)]?`,
 * the lists as written, or null where it is none.
 */
function scopePrelude(
  prelude: string,
): { start: string | null; end: string | null } | null {
  let rest = prelude.trim();
  let start: string | null = null;
  if (rest.startsWith('(')) {
    const close = componentEnd(rest, 0);
    if (rest[close - 1] !== ')') return null;
    start = rest.slice(1, close - 1).trim();
    if (!start) return null;
    rest = rest.slice(close).trim();
  }
  if (!rest) return { start, end: null };
  const to = /^to\s*\(/i.exec(rest);
  if (!to) return null;
  const open = to[0].length - 1;
  const close = componentEnd(rest, open);
  if (rest[close - 1] !== ')' || rest.slice(close).trim()) return null;
  const end = rest.slice(open + 1, close - 1).trim();
  if (!end) return null;
  return { start, end };
}

/**
 * An `@scope` rule's start and end as CSSOM reads them (`CSSScopeRule`), each
 * as written, or null where the prelude is none (CSS Cascade 6, 2.5): a list
 * of selectors in each, none ending in a pseudo-element, and a start at the
 * top of a sheet that is not relative. A rule nested in a style rule may
 * start relative to it.
 */
export function scopeRuleParts(
  prelude: string,
  nested: boolean,
): { start: string | null; end: string | null } | null {
  const read = scopePrelude(prelude);
  if (!read) return null;
  const tidy = (list: string): string =>
    splitTopLevel(list, ',')
      .map((part) => trimSelector(part).replace(/\s+/g, ' '))
      .join(', ');
  if (read.start !== null) {
    const own = splitTopLevel(read.start, ',').map(trimSelector);
    if (own.some((part) => !part || namesPseudoElement(part))) return null;
    if (nested) {
      if (scopedList(read.start) === null) return null;
    } else if (
      own.some((part) => /^[>+~]/.test(part)) ||
      !rawSelectors(read.start)
    ) {
      return null;
    }
  }
  if (read.end !== null) {
    const own = splitTopLevel(read.end, ',').map(trimSelector);
    if (own.some((part) => !part || namesPseudoElement(part))) return null;
    if (scopedList(read.end) === null) return null;
  }
  return {
    start: read.start === null ? null : tidy(read.start),
    end: read.end === null ? null : tidy(read.end),
  };
}

/** A list of selectors in an `@scope` made absolute: one that starts with a
 *  combinator, or names neither `:scope` nor `&`, has `:where(:scope)`
 *  before it, and a `&` is `:where(:scope)` (CSS Cascade 6, 2.5.2). Null
 *  where one of them is none. */
function scopedList(list: string): string | null {
  const out: string[] = [];
  for (const part of splitTopLevel(list, ',')) {
    const written = trimSelector(part);
    if (!written) return null;
    let selector: string;
    if (/^[>+~]/.test(written)) selector = `:where(:scope) ${written}`;
    else if (hasNesting(written)) {
      selector = replaceNesting(written, ':where(:scope)');
    } else if (/:scope(?![\w-])/i.test(written)) selector = written;
    else selector = `:where(:scope) ${written}`;
    if (!isSelector(selector)) return null;
    out.push(selector);
  }
  return out.join(', ');
}

/** An `An+B` as CSS Syntax 3, 6.2 reads one, white space where its tokens
 *  allow it and nowhere else: `odd`, `even`, an integer, or `An` with an
 *  integer after it, signed or after a sign of its own. `+ 1n`, `12 n` and
 *  `n- 1 2` are none. */
const AN_PLUS_B = /^(?:odd|even|[+-]?\d+|[+-]?\d*n(?:\s*[+-]\s*\d+)?)$/i;

/**
 * Whether each `:nth-child()`, `:nth-last-child()`, `:nth-of-type()` and
 * `:nth-last-of-type()` in a selector holds an `An+B` (`AN_PLUS_B`), and
 * the first two an `of` with a selector after it, as a sheet, `insertRule`
 * and a page's query read one. css-select's own reading takes far more.
 */
export function anPlusBValid(selector: string): boolean {
  const lower = selector.toLowerCase();
  let at = lower.indexOf(':nth-');
  while (at >= 0) {
    const m = /^:nth-(?:last-)?(child|of-type)\(/.exec(lower.slice(at));
    if (m) {
      const open = at + m[0].length - 1;
      const close = componentEnd(selector, open);
      const arg = selector.slice(open + 1, close - 1);
      // `of` after white space, and before anything that goes on no name:
      // `2 of.a` and `2 of/* c */p` as much as `2 of p`
      const parts = m[1] === 'child' ? arg.split(/\s+of(?![\w\\-])/i) : [arg];
      if (!AN_PLUS_B.test(parts[0].trim())) return false;
      if (parts.length > 1 && !parts.slice(1).join(' of ').trim()) return false;
    }
    at = lower.indexOf(':nth-', at + 5);
  }
  return true;
}

/** Whether a `:has()` holds another, which no selector may (Selectors 4,
 *  4.5): a `&` for a parent with one, in a nested `:has()`, makes the rule
 *  none. Not where an `:is()` or a `:where()` is around the inner one,
 *  which forgives the entry it is in (`forgivenSelector`):
 *  `:has(:is(:has(*)))` is a selector, its `:is()` matching nothing. */
function hasInHas(selector: string): boolean {
  const lower = selector.toLowerCase();
  if (lower.indexOf(':has(') < 0) return false;
  // what each open bracket is: a `:has(`, an `:is(` or a `:where(`, or other
  const stack: ('has' | 'forgives' | '')[] = [];
  let has = 0;
  let forgiving = 0;
  for (let i = 0; i < lower.length; i += 1) {
    const c = lower[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '(') {
      let kind: 'has' | 'forgives' | '' = '';
      if (lower.endsWith(':has', i)) kind = 'has';
      else if (lower.endsWith(':is', i) || lower.endsWith(':where', i)) {
        kind = 'forgives';
      }
      if (kind === 'has') {
        if (has > 0 && forgiving === 0) return true;
        has += 1;
      } else if (kind === 'forgives') forgiving += 1;
      stack.push(kind);
    } else if (c === ')') {
      const kind = stack.pop();
      if (kind === 'has') has -= 1;
      else if (kind === 'forgives') forgiving -= 1;
    }
  }
  return false;
}

/** A pseudo-element in a selector, legacy single-colon ones as well. */
const PSEUDO_ELEMENT = /::|:(?:before|after|first-line|first-letter)\b/i;

/** Whether a selector names a pseudo-element (`PSEUDO_ELEMENT`), outside
 *  its strings and attribute selectors: `[data-x="::"]` names none. */
function namesPseudoElement(selector: string): boolean {
  return PSEUDO_ELEMENT.test(
    selector.replace(
      /\[(?:[^\]"'\\]|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')*\]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'/g,
      '[]',
    ),
  );
}

/** Whether a selector has a `&` outside its strings and escapes. */
function hasNesting(selector: string): boolean {
  return replaceNesting(selector, '') !== selector;
}

/** A selector with every `&` outside its strings and escapes replaced. */
function replaceNesting(selector: string, by: string): string {
  if (!selector.includes('&')) return selector;
  let out = '';
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === '\\') {
      out += selector.slice(i, i + 2);
      i += 1;
    } else if (quote) {
      if (c === quote) quote = '';
      out += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      out += c;
    } else out += c === '&' ? by : c;
  }
  return out;
}

/** A list's items at the top level: no string, escape or bracket parts
 *  them. */
function splitTopLevel(text: string, at: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    if (text[i] === at) {
      out.push(text.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i = opens(text.charCodeAt(i)) ? componentEnd(text, i) : i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/**
 * An `@import`'s URL, a `url()` or a string, as CSS Syntax 3 reads it, and
 * the rest of its prelude after it. An unquoted `url()` runs to its `)` with
 * its escapes resolved, so `url(data:text/css,url\(a\))` is one URL and not
 * one cut at the first `)`; null where the prelude starts with neither, or
 * the URL is a bad one.
 */
function importTarget(
  prelude: string,
  base: string | null = null,
): { url: string | null; rest: string } | null {
  const s = prelude.replace(/^\s+/, '');
  let end: number;
  let url: string | null | undefined;
  if (/^url\(/i.test(s)) {
    end = urlEnd(s, 3);
    url = resolvedKey(s.slice(0, end), base);
  } else if (s[0] === '"' || s[0] === "'") {
    end = stringEnd(s, 0);
    // a newline before its quote makes it a bad string; the end of the
    // sheet closes it (CSS Syntax 3, 4.3.5)
    if (end < s.length && s[end - 1] !== s[0]) return null;
    const closed = end > 1 && s[end - 1] === s[0];
    url = resolvedKey(`url(${s.slice(0, end)}${closed ? '' : s[0]})`, base);
  } else return null;
  return url === undefined ? null : { url, rest: s.slice(end) };
}

/** Its URL against `base`, as `ImportStep` has it. */
function importUrl(prelude: string, base: string | null): string | null {
  return importTarget(prelude, base)?.url ?? null;
}

/**
 * An `@import`'s layer and the rest of its prelude after the URL (CSS
 * Cascade 5, 2.2): `layer`, `layer(name)`, or neither — stripped before
 * the media list is read, so `layer(inertA)` is not a failed media query
 * that leaves the sheet unfetched (view-transitions
 * `at-rule-in-layer-cascade-external-stylesheet`).
 *
 * `layer` is `false` where the prelude names none; `null` for a bare
 * `layer` (anonymous); a string for `layer(name)`.
 */
export function importLayerOf(afterUrl: string): {
  layer: string | null | false;
  rest: string;
} {
  const m = /^\s*layer(?:\s*\(\s*((?:\\.|[^)])*)\s*\))?/i.exec(afterUrl);
  if (!m) return { layer: false, rest: afterUrl };
  const raw = m[1]?.trim();
  // one whose name is none is no layer, and is left to the media list,
  // where it is a query that never holds (WPT's css/cssom/CSSImportRule-
  // layer-false-positive)
  if (raw !== undefined && !raw.includes('\\') && !LAYER_NAME.test(raw)) {
    return { layer: false, rest: afterUrl };
  }
  return { layer: raw ?? null, rest: afterUrl.slice(m[0].length) };
}

/**
 * An `@import`'s `scope(…)` (CSS Cascade 6, 2.1) and the rest of what follows
 * its layer: what an `@scope` rule's prelude would say, a start alone with
 * no brackets of its own as well, and nothing in it an implicit scope. One
 * that is none is left to the media list, where it never holds.
 */
function importScopeOf(afterLayer: string): {
  scope: string | null;
  rest: string;
} {
  const none = { scope: null, rest: afterLayer };
  const m = /^(\s*(?:supports\()?)/i.exec(afterLayer)!;
  // `supports()` may stand ahead of it
  const from = /supports/i.test(m[1])
    ? blockEnd(afterLayer, m[1].length - 1)
    : 0;
  const open = /^\s*scope\(/i.exec(afterLayer.slice(from));
  if (!open) return none;
  const start = from + open[0].length - 1;
  const end = blockEnd(afterLayer, start);
  if (afterLayer[end - 1] !== ')') return none;
  let scope = afterLayer.slice(start + 1, end - 1).trim();
  if (scope && !/^(?:\(|to\s*\()/i.test(scope)) scope = `(${scope})`;
  if (!scopeRuleParts(scope, false)) return none;
  return { scope, rest: afterLayer.slice(0, from) + afterLayer.slice(end) };
}

/**
 * An `@import`'s media query list, the rest of its prelude after the URL,
 * any `layer(…)` and any `supports(…)`: null where it has none, and false where no query in
 * it can ever hold here — a list that only names other media, `print` or
 * `braille` — or its `supports()` does not, which leaves the sheet out,
 * unasked for (CSS 2.1 6.3). Any
 * other list is the condition the sheet it imports is under (CSS Cascade
 * 4, 2): the sheet is fetched once, and its rules hold at the widths the
 * list does. Taken to hold at every width, as it was, a design that
 * imports a sheet a breakpoint — the Zen Garden's 219, `@import
 * url("219-1367.css") all and (min-width: 1367px)` — had all of them at
 * once.
 */
function importConditions(prelude: string): MediaCondition[] | null | false {
  const after = importLayerOf(importTarget(prelude)?.rest ?? '');
  let { rest } = importScopeOf(after.rest);
  // `supports()` is a condition, or a declaration with no brackets of its
  // own (CSS Cascade 5, 2.1), ahead of the media
  const supports = /^\s*supports\(/i.exec(rest);
  if (supports) {
    const open = supports[0].length - 1;
    const end = blockEnd(rest, open);
    if (rest[end - 1] !== ')') return false;
    const inner = rest.slice(open + 1, end - 1).trim();
    const declared = /^-{0,2}[a-z_][\w-]*\s*:/i.test(inner);
    if (supportsCondition(declared ? `(${inner})` : inner) === false) {
      return false;
    }
    rest = rest.slice(end);
  }
  return sheetConditions(rest);
}

/**
 * A media query list a whole sheet is under — an `@import`'s, or a
 * `<style>`'s or a `<link>`'s `media` attribute — as the conditions to
 * parse it under (`parseStylesheet`'s `under`): null where the list is
 * empty or one of its queries always holds, and false where none of them
 * can ever hold here, `print`, which leaves the sheet out and unasked for.
 */
export function sheetConditions(list: string): MediaCondition[] | null | false {
  if (!list.trim()) return null;
  const conditions = parseMediaQuery(list);
  if (!conditions.some((c) => c.staticPass !== false)) return false;
  // one that always holds is no condition
  return conditions.some((c) => c.staticPass === true) ? null : conditions;
}

/**
 * A declaration value with every `url()` in it made absolute against `base`
 * — inside a function too, `image-set()` or a `var()` fallback, and never
 * inside a string. `url(#id)`, a reference into the document itself, is left
 * as it is, as are a `data:` URL, absolute already, and a url that is none.
 *
 * And the string an `image-set()` option starts with, which is a URL as a
 * `url()` is (CSS Images 4, 2.4): written back as the `url()` it resolves
 * to, where a `type()`'s string, or a string anywhere else, is a string.
 */
export function absoluteUrls(value: string, base: string): string {
  if (!/url\(|image-set\(/i.test(value)) return value;
  let out = '';
  let from = 0;
  let i = 0;
  // the depths at which the options of the `image-set()`s open here stand,
  // innermost last, and whether what comes next starts one
  const sets: number[] = [];
  let depth = 0;
  let option = false;
  const resolve = (start: number, end: number): void => {
    // a `url()` with request URL modifiers keeps them, in their order
    const modified = modifiedUrlAgainst(value.slice(start, end), base);
    if (modified !== null) {
      out += value.slice(from, start) + modified;
      from = end;
      return;
    }
    const url = parseUrl(value.slice(start, end));
    if (typeof url === 'string' && url[0] !== '#' && !/^data:/i.test(url)) {
      const resolved = resolveUrl(url, base);
      if (resolved !== url) {
        out += value.slice(from, start) + cssUrl(resolved);
        from = end;
      }
    }
  };
  while (i < value.length) {
    const c = value[i];
    if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (option && sets[sets.length - 1] === depth) resolve(i, end);
      option = false;
      i = end;
      continue;
    }
    if (c === '\\') {
      option = false;
      i = escapeEnd(value, i);
      continue;
    }
    if (
      (c === 'u' || c === 'U') &&
      value[i + 3] === '(' &&
      value.slice(i, i + 3).toLowerCase() === 'url' &&
      !isNameChar(value[i - 1])
    ) {
      const end = urlEnd(value, i + 3);
      resolve(i, end);
      option = false;
      i = end;
      continue;
    }
    if (c === '(') {
      depth += 1;
      option = IMAGE_SET_NAME.test(value.slice(Math.max(0, i - 18), i));
      if (option) sets.push(depth);
    } else if (c === ')') {
      if (sets[sets.length - 1] === depth) sets.pop();
      depth = Math.max(0, depth - 1);
      option = false;
    } else if (c === ',') {
      option = sets[sets.length - 1] === depth;
    } else if (!isSpace(c)) {
      option = false;
    }
    i += 1;
  }
  return from === 0 ? value : out + value.slice(from);
}

/** `image-set` or `-webkit-image-set` ending the text before a parenthesis,
 *  where nothing that continues a name stands before it. */
const IMAGE_SET_NAME = /(?:^|[^\w-])(?:-webkit-)?image-set$/i;

/** A URL as a `url()` that reads back as it: quoted, with the characters a
 *  string cannot hold as they are escaped. */
function cssUrl(url: string): string {
  const escaped = url.replace(/[\\"\n]/g, (c) =>
    c === '\n' ? '\\a ' : `\\${c}`,
  );
  return `url("${escaped}")`;
}

/** The generic families: a `@font-face` may not take one's name, and one
 *  that did would take over every element that asks for it. */
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  '-apple-system',
  'blinkmacsystemfont',
  'inherit',
  'initial',
  'unset',
  'revert',
  'default',
]);

/** The properties a keyframe does not set: the animation's own, and a
 *  transition's (CSS Animations 1, 3), and a container's, which are not
 *  animatable (CSS Conditional 5, 3.1 and 3.2): an animation that set
 *  `container-type` would change what its own queries ask. Nor what sets
 *  the direction and the writing mode, under any name, which are not
 *  animatable either (CSS Writing Modes 4, 2.1–2.2, 5.1 and 9.1), as
 *  Chromium leaves them out of what an animation affects; nor `contain`,
 *  which is not (CSS Containment 2, 2), and a frame `contain: none` took a
 *  `contain: strict` box's size from it; nor `interpolate-size`, which says
 *  how a size runs (CSS Values 5, 12.1). */
const NOT_IN_KEYFRAMES =
  /^(?:(?:-webkit-)?(?:animation|transition)(?:-|$)|container(?:-name|-type)?$|contain$|direction$|interpolate-size$|unicode-bidi$|text-combine-upright$|(?:-(?:webkit|epub|ms)-)?(?:writing-mode|text-orientation)$)/;

/**
 * One property's value in a keyframe a page's script hands an animation
 * (`Element.animate()`, Web Animations 1, 6.6.3), as the declaration a
 * `@keyframes` frame would give it; null where it is no value of one — an
 * `!important`, an animation's or a transition's own property, or a value
 * that is more than one declaration.
 */
export function keyframeDeclaration(
  prop: string,
  value: string,
): Declaration | null {
  if (NOT_IN_KEYFRAMES.test(prop)) return null;
  const read = parseDeclarations(`${prop}:${value}`);
  if (read.length !== 1) return null;
  const [d] = read;
  return d.prop === (d.custom ? prop : prop.toLowerCase()) && !d.important
    ? d
    : null;
}

/** A `<number-token>` percentage, `+12.5%` or `1e2%`. */
const KEYFRAME_PERCENT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%$/i;

/**
 * A `@keyframes` block's name and frames (CSS Animations 1, 3), or null
 * where its prelude is no name. A frame whose selector is not a list of
 * `from`, `to` and percentages from 0 to 100 is dropped whole, as a style
 * rule with a bad selector is, and the frames around it stand.
 */
function parseKeyframes(
  prelude: string,
  block: string,
): { name: string; frames: Keyframe[] } | null {
  const name = keyframesName(prelude);
  if (name === null) return null;
  const frames: Keyframe[] = [];
  let i = 0;
  const n = block.length;
  while (i < n) {
    i = skipTrivia(block, i);
    if (i >= n) break;
    // a frame holds declarations and nothing else
    if (block[i] === '@' && startsIdent(block, i + 1)) {
      i = readAtRule(block, i).end;
      continue;
    }
    const braceAt = scanTo(block, i, '{');
    if (braceAt >= n) break;
    const selector = block.slice(i, braceAt);
    const body = readBlock(block, braceAt);
    i = body.end;
    const selectors = keyframeOffsets(selector);
    if (!selectors) continue;
    const { offsets, ranges } = selectors;
    let easing: string | null = null;
    // and how its values composite onto what is under them, which a frame
    // says as an animation does (CSS Animations 2, 4.3)
    let composite: Keyframe['composite'];
    const declarations: Declaration[] = [];
    for (const d of parseDeclarations(body.body)) {
      if (d.important) continue;
      if (
        d.prop === 'animation-timing-function' ||
        d.prop === '-webkit-animation-timing-function'
      ) {
        easing = d.value;
      } else if (d.prop === 'animation-composition') {
        const v = d.value.trim().toLowerCase();
        if (v === 'replace' || v === 'add' || v === 'accumulate') composite = v;
      } else if (!NOT_IN_KEYFRAMES.test(d.prop)) {
        declarations.push(d);
      }
    }
    const frame: Keyframe = ranges.length
      ? { offsets, ranges, declarations, easing }
      : { offsets, declarations, easing };
    if (composite) frame.composite = composite;
    frames.push(frame);
  }
  return { name, frames };
}

/** A `@keyframes` prelude's name: a string, or an identifier that is not
 *  `none` or a CSS-wide keyword; null for anything else. */
function keyframesName(prelude: string): string | null {
  const v = prelude.trim();
  if (!v) return null;
  if (v[0] === '"' || v[0] === "'") {
    const name = unquote(v);
    return name !== v && name ? name : null;
  }
  if (!startsIdent(v, 0)) return null;
  const ident = readIdent(v, 0);
  if (ident.end !== v.length) return null;
  return KEYFRAMES_RESERVED.has(ident.value.toLowerCase()) ? null : ident.value;
}

const KEYFRAMES_RESERVED = new Set([
  'none',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'revert-rule',
  'default',
]);

/** A keyframe selector's offsets, 0 to 1, and its timeline offsets — a
 *  range's name and a percentage, any percentage (Scroll-driven Animations
 *  1, 4.4) — or null where any of its list is neither. */
function keyframeOffsets(
  selector: string,
): { offsets: number[]; ranges: { name: string; pct: number }[] } | null {
  const offsets: number[] = [];
  const ranges: { name: string; pct: number }[] = [];
  for (const part of selector.split(',')) {
    const v = part.trim().toLowerCase();
    const range = KEYFRAME_RANGE.exec(v);
    if (v === 'from') offsets.push(0);
    else if (v === 'to') offsets.push(1);
    else if (range) {
      const pct = Number(range[2]);
      if (!Number.isFinite(pct)) return null;
      ranges.push({ name: range[1], pct });
    } else if (KEYFRAME_PERCENT.test(v)) {
      const pct = Number(v.slice(0, -1));
      if (!(pct >= 0 && pct <= 100)) return null;
      offsets.push(pct / 100);
    } else {
      return null;
    }
  }
  return { offsets, ranges };
}

const KEYFRAME_RANGE =
  /^(cover|contain|entry|exit|entry-crossing|exit-crossing)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/;

/**
 * A `@font-face` block, or null when it names no family or no source — a
 * rule CSS Fonts 4 (4.3) drops whole. A rule whose sources are all
 * `local()`s is a rule like any other: its family is the document's, and
 * left out here, `"GeistSans Fallback"` — next/font's `src: local("Arial")`
 * with the metrics adjusted — reached the text engine as a name to look up,
 * where fontconfig's nearest guess for a family nobody has set a site's
 * headings in Gill Sans Ultra Bold.
 */
function parseFontFace(
  block: string,
  base: string | null,
  media: MediaCondition[][] | null,
): FontFaceRule | null {
  let family: string | null = null;
  let src: string | null = null;
  let weight: [number, number] = [400, 400];
  let weightUnset = true;
  let style: 'normal' | 'italic' = 'normal';
  let oblique = false;
  let stretch: [number, number] | null = null;
  let unicodeRange: [number, number][] | null = null;
  let features: Readonly<Record<string, number>> | null = null;
  let variations: Readonly<Record<string, number>> | null = null;
  const metrics: Pick<
    FontFaceRule,
    'sizeAdjust' | 'ascentOverride' | 'descentOverride' | 'lineGapOverride'
  > = {};
  const written: NonNullable<FontFaceRule['written']> = {};
  // a descriptor that is not one is dropped, as a declaration is, and the
  // one before it stands
  for (const d of parseDeclarations(block)) {
    const metric = FACE_METRICS[d.prop];
    if (metric) {
      const read = faceMetric(metric, d.value);
      if (read === undefined) continue;
      if (read === null) delete metrics[metric];
      else metrics[metric] = read;
      written[metric] = d.value;
      continue;
    }
    if (d.prop === 'font-display') {
      if (FACE_DISPLAY.test(d.value.trim())) written.display = d.value;
      continue;
    }
    if (d.prop === 'font-family') {
      family = faceRuleFamily(d.value) ?? family;
    } else if (d.prop === 'src') {
      src = d.value;
    } else if (d.prop === 'font-weight') {
      const read = faceWeight(d.value);
      if (read) {
        weight = read;
        weightUnset = false;
        written.weight = d.value;
      }
    } else if (d.prop === 'font-style') {
      const v = d.value.trim().toLowerCase();
      if (v === 'normal' || v === 'italic' || /^oblique\b/.test(v)) {
        style = v === 'normal' ? 'normal' : 'italic';
        oblique = /^oblique\b/.test(v);
        written.style = d.value;
      }
    } else if (d.prop === 'font-stretch' || d.prop === 'font-width') {
      const range = faceStretch(d.value);
      if (range !== undefined) {
        stretch = range;
        written.stretch = d.value;
      }
    } else if (d.prop === 'unicode-range') {
      unicodeRange = unicodeRanges(d.value) ?? unicodeRange;
    } else if (d.prop === 'font-feature-settings') {
      const read = faceFeatures(d.value);
      if (read !== undefined) {
        features = read;
        written.featureSettings = d.value;
      }
    } else if (d.prop === 'font-variation-settings') {
      const read = faceVariations(d.value);
      if (read !== undefined) {
        variations = read;
        written.variationSettings = d.value;
      }
    }
  }
  if (!family || src === null) return null;
  const sources = faceSources(src, base);
  if (!sources.length) return null;
  return {
    family,
    sources,
    weight,
    ...(weightUnset && { weightUnset: true as const }),
    style,
    ...(oblique && { oblique: true as const }),
    stretch,
    unicodeRange,
    media,
    ...(metrics.sizeAdjust !== undefined &&
      metrics.sizeAdjust !== 1 && { sizeAdjust: metrics.sizeAdjust }),
    ...(metrics.ascentOverride !== undefined && {
      ascentOverride: metrics.ascentOverride,
    }),
    ...(metrics.descentOverride !== undefined && {
      descentOverride: metrics.descentOverride,
    }),
    ...(metrics.lineGapOverride !== undefined && {
      lineGapOverride: metrics.lineGapOverride,
    }),
    ...(Object.keys(written).length && { written }),
    ...(features && { features }),
    ...(variations && { variations }),
  };
}

/** `font-display`'s words. */
const FACE_DISPLAY = /^(?:auto|block|swap|fallback|optional)$/i;

/** A metric descriptor's value, a fraction: a percentage of no less than
 *  nought, or for an override `normal`, null, the face's own; undefined
 *  for what is none. */
function faceMetric(
  metric: (typeof FACE_METRICS)[string],
  value: string,
): number | null | undefined {
  const v = value.trim().toLowerCase();
  const pct = /^\+?(\d*\.?\d+(?:e[+-]?\d+)?)%$/.exec(v);
  if (pct) return Number(pct[1]) / 100;
  return v === 'normal' && metric !== 'sizeAdjust' ? null : undefined;
}

/** A face's `font-feature-settings`: each tag's value, `on` 1 and `off`
 *  0, the last of a tag's standing; null for `normal`, and undefined for
 *  what is none, which leaves the descriptor before it. */
function faceFeatures(
  value: string,
): Readonly<Record<string, number>> | null | undefined {
  const v = value.trim();
  if (v.toLowerCase() === 'normal') return null;
  const out: Record<string, number> = {};
  for (const part of splitTopLevel(v, ',')) {
    const m = /^(["'])([\x20-\x7e]{4})\1(?:\s+(on|off|\d+))?$/i.exec(
      part.trim(),
    );
    if (!m) return undefined;
    const said = (m[3] ?? 'on').toLowerCase();
    out[m[2]] = said === 'on' ? 1 : said === 'off' ? 0 : Number(said);
  }
  return Object.freeze(out);
}

/** A `font-variation-settings` descriptor: the value on each axis it
 *  names, the last of a tag standing; null for `normal`, undefined for what
 *  is none. */
function faceVariations(
  value: string,
): Readonly<Record<string, number>> | null | undefined {
  const v = value.trim();
  if (v.toLowerCase() === 'normal') return null;
  const out: Record<string, number> = {};
  for (const part of splitTopLevel(v, ',')) {
    const m =
      /^(["'])([\x20-\x7e]{4})\1\s+(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)$/i.exec(
        part.trim(),
      );
    if (!m) return undefined;
    delete out[m[2]];
    out[m[2]] = Number(m[3]);
  }
  return Object.freeze(out);
}

/** The words `format()` takes as keywords (CSS Fonts 4, 11.1). */
export const FONT_FORMATS: ReadonlySet<string> = new Set([
  'collection',
  'embedded-opentype',
  'opentype',
  'svg',
  'truetype',
  'woff',
  'woff2',
]);

/** Whether a string in `format()` names a format: a keyword, or a variable
 *  font's as it was first written. */
export function namesFormat(text: string): boolean {
  const word = text.toLowerCase();
  return (
    FONT_FORMATS.has(word) ||
    /^(?:woff2?|truetype|opentype)-variations$/.test(word)
  );
}

/** The entries of a `src`, those that are none left out. */
function faceSources(src: string, base: string | null): FontFaceSource[] {
  const sources: FontFaceSource[] = [];
  for (const part of splitTopLevel(src, ',')) {
    const item = part.trim();
    // `local(Gentium Bold)`, `local("Gentium Bold")`: a name as a family's
    // is written, and like one never a keyword (`local(inherit)`)
    const local = /^local\(([\s\S]*)\)$/i.exec(item);
    if (local) {
      const name = faceFamily(local[1]);
      if (name) sources.push({ local: name });
      continue;
    }
    if (!/^url\(/i.test(item)) continue;
    const end = urlEnd(item, 3);
    const url = resolvedKey(item.slice(0, end), base);
    if (typeof url !== 'string') continue;
    // `format("woff2")`, the older `format(woff2)`, or a list of them, of
    // which the first says enough
    const hint = /format\(\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))/i.exec(
      item.slice(end),
    );
    const format = hint ? (hint[1] ?? hint[2] ?? hint[3]).toLowerCase() : null;
    // one of no format there is stays out of the list (4.3.4)
    if (format !== null && !namesFormat(format)) continue;
    sources.push({ url, format });
  }
  return sources;
}

/** What `new FontFace` is handed, as strings a descriptor reads. */
export interface FontFaceInit {
  style?: string;
  weight?: string;
  stretch?: string;
  unicodeRange?: string;
  featureSettings?: string;
  variationSettings?: string;
  sizeAdjust?: string;
  ascentOverride?: string;
  descentOverride?: string;
  lineGapOverride?: string;
}

/**
 * The face `new FontFace` makes (CSS Font Loading 3, 2.1), or null where
 * its family or a descriptor is no value of its kind, or `src` has no
 * source: a rule's bad descriptor is dropped where a script's is its
 * `SyntaxError`. `bytes` is the font where a page handed one over.
 */
export function scriptFontFace(
  name: string,
  src: string | null,
  bytes: Uint8Array | null,
  init: FontFaceInit,
  base: string | null,
): FontFaceRule | null {
  // a name that is no family name is the family all the same, as the
  // page wrote it (csswg-drafts#8919): `FontFace.family` reads it quoted
  const family = faceFamily(name) ?? name;
  const sources: FontFaceSource[] = bytes
    ? [{ bytes }]
    : faceSources(src ?? '', base);
  if (!sources.length) return null;
  const matching = faceMatching(init);
  if (!matching) return null;
  const unicodeRange =
    init.unicodeRange === undefined ? null : unicodeRanges(init.unicodeRange);
  if (init.unicodeRange !== undefined && !unicodeRange) return null;
  const rule: FontFaceRule = {
    family,
    sources,
    ...matching,
    unicodeRange,
    media: null,
  };
  // and what it is set at, as a rule's descriptors say it
  for (const metric of Object.values(FACE_METRICS)) {
    const said = init[metric];
    if (said === undefined) continue;
    const read = faceMetric(metric, said);
    if (read === undefined) return null;
    if (read !== null && !(metric === 'sizeAdjust' && read === 1)) {
      rule[metric] = read;
    }
  }
  if (init.featureSettings !== undefined) {
    const read = faceFeatures(init.featureSettings);
    if (read === undefined) return null;
    if (read) rule.features = read;
  }
  if (init.variationSettings !== undefined) {
    const read = faceVariations(init.variationSettings);
    if (read === undefined) return null;
    if (read) rule.variations = read;
  }
  return rule;
}

/** What a face is matched by, of what a script gave it: null where one of
 *  them is no value of its descriptor. */
export function faceMatching(
  init: FontFaceInit,
): Pick<
  FontFaceRule,
  'weight' | 'weightUnset' | 'style' | 'oblique' | 'stretch' | 'written'
> | null {
  const weight = faceWeight(init.weight ?? 'normal');
  const stretch = init.stretch === undefined ? null : faceStretch(init.stretch);
  const slant = (init.style ?? 'normal').trim().toLowerCase();
  if (!weight || stretch === undefined) return null;
  if (slant !== 'normal' && slant !== 'italic' && !/^oblique\b/.test(slant)) {
    return null;
  }
  return {
    weight,
    ...(init.weight === undefined && { weightUnset: true as const }),
    style: slant === 'normal' ? 'normal' : 'italic',
    // and its angles, which it is matched by among the obliques
    ...(/^oblique\b/.test(slant) && {
      oblique: true as const,
      written: { style: slant },
    }),
    stretch,
  };
}

/**
 * A face `new FontFace` made, as a page's setters left it: its family, its
 * matching descriptors and its `unicode-range`, which a page may change
 * after making it (CSS Font Loading 3, 2.1), each read as the constructor
 * reads it. Null where one is no value of its kind, and the face is as it
 * was.
 */
export function faceUpdated(
  rule: FontFaceRule,
  name: string,
  init: FontFaceInit,
): FontFaceRule | null {
  const matching = faceMatching(init);
  if (!matching) return null;
  const unicodeRange =
    init.unicodeRange === undefined ? null : unicodeRanges(init.unicodeRange);
  if (init.unicodeRange !== undefined && !unicodeRange) return null;
  const { weightUnset: _unset, oblique: _was, written: _said, ...rest } = rule;
  return {
    ...rest,
    family: faceFamily(name) ?? name,
    ...matching,
    // `U+0-10FFFF` is every code point, which no range at all stands for
    unicodeRange:
      unicodeRange &&
      unicodeRange.length === 1 &&
      unicodeRange[0][0] === 0 &&
      unicodeRange[0][1] >= 0x10ffff
        ? null
        : unicodeRange,
  };
}

/** The descriptors that say how big a face's glyphs are drawn and how tall
 *  its lines stand (CSS Fonts 5, 4.11 and 4.12), and the rule's fields. */
const FACE_METRICS: Record<
  string,
  'sizeAdjust' | 'ascentOverride' | 'descentOverride' | 'lineGapOverride'
> = {
  'size-adjust': 'sizeAdjust',
  'ascent-override': 'ascentOverride',
  'descent-override': 'descentOverride',
  'line-gap-override': 'lineGapOverride',
};

/**
 * The mark a generic family's name carries where a string gave it: a family
 * name of that spelling and no generic (CSS Fonts 4, 2.1), so
 * `@font-face { font-family: "serif" }` is the face of `font-family:
 * "serif"` and not of `font-family: serif` (WPT's
 * generic-family-keywords-001). A face's family and a style's list both
 * carry it, which keeps the two keyed apart from the generic, and the font
 * manager is handed none of it (`WebFonts.map`).
 */
export const QUOTED_GENERIC = '\u0002';

/** A list with the generic families' names a string gave taken out, for
 *  a font manager no face of the document's answers them in. */
export function withoutQuotedGenerics(list: string): string {
  if (!list.includes(QUOTED_GENERIC)) return list;
  return list
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith(QUOTED_GENERIC))
    .join(', ');
}

/** A family name as a face or a list keys it: marked where a string gave
 *  a generic family's name (`QUOTED_GENERIC`). */
export function keyedFamily(family: FamilyName): string {
  return family.quoted && GENERIC_FAMILIES.has(family.name.toLowerCase())
    ? QUOTED_GENERIC + family.name
    : family.name;
}

/** A `@font-face` rule's `font-family`: one name, not a list, and no
 *  generic family, which a string gives as a name (`QUOTED_GENERIC`). */
function faceRuleFamily(value: string): string | null {
  const family = readFamilyName(trimValue(value));
  const name = family?.name.trim();
  if (!family || !name || name.includes(',')) return null;
  return family.quoted
    ? keyedFamily({ name, quoted: true })
    : GENERIC_FAMILIES.has(name.toLowerCase())
      ? null
      : name;
}

/** A `@font-face`'s one family name, not a list, and no generic family's. */
function faceFamily(value: string): string | null {
  const name = readFamilyName(trimValue(value))?.name.trim();
  if (!name || name.includes(',')) return null;
  return GENERIC_FAMILIES.has(name.toLowerCase()) ? null : name;
}

/** A name in a `font-family`, and whether a string gave it. */
export interface FamilyName {
  name: string;
  quoted: boolean;
}

/** The generic families Chrome has as keywords. A bare one is the keyword
 *  in any case, and a string keeps its quotes only in this case, since
 *  `'Serif'` read bare is a family of that name and `'serif'` is not. */
export const GENERIC_KEYWORDS = new Set([
  'serif',
  'sans-serif',
  'cursive',
  'fantasy',
  'monospace',
  'system-ui',
  'math',
]);

/** What a family name would mean with no quotes, in any case. */
export const NOT_A_NAME =
  /^(?:inherit|initial|unset|revert|revert-layer|revert-rule|default)$/i;

/**
 * One entry of a `font-family`, as `splitCommas` hands it over (CSS Fonts 4,
 * 2.1), with its escapes read: a string, or identifiers one space joins, a
 * bare generic family in lower case. Null for anything else, and so for
 * what Chrome refuses of the two: a string with anything after it, a
 * generic family with a word after it, where `Foo serif` is a name and
 * `serif Foo` none, and a word that is a CSS-wide keyword or `default`, on
 * its own or with a list around it. `-webkit-body` is a keyword to Chrome
 * and no generic family: it comes back unquoted however it was written.
 */
export function readFamilyName(written: string): FamilyName | null {
  if (written[0] === '"' || written[0] === "'") {
    return stringEnd(written, 0) === written.length
      ? { name: stringText(written), quoted: true }
      : null;
  }
  const words: string[] = [];
  let i = 0;
  while (i < written.length) {
    if (!startsIdent(written, i)) return null;
    const word = readIdent(written, i);
    words.push(word.value);
    i = word.end;
    if (i < written.length && !isSpace(written[i])) return null;
    while (i < written.length && isSpace(written[i])) i += 1;
  }
  if (!words.length) return null;
  const first = words[0].toLowerCase();
  if (GENERIC_KEYWORDS.has(first) || first === '-webkit-body') {
    return words.length === 1 ? { name: first, quoted: false } : null;
  }
  if (words.length === 1 && NOT_A_NAME.test(first)) return null;
  return { name: words.join(' '), quoted: false };
}

/** What a string from its opening quote stands for: its escapes read, and
 *  the lines a backslash carries over joined. */
function stringText(text: string): string {
  if (!text.includes('\\')) {
    const closed = text.length > 1 && text[text.length - 1] === text[0];
    return text.slice(1, closed ? -1 : text.length);
  }
  let out = '';
  let i = 1;
  while (i < text.length && text[i] !== text[0]) {
    if (isEscape(text, i)) {
      const escape = readEscape(text, i);
      out += escape.char;
      i = escape.end;
    } else if (text[i] === '\\') {
      i = escapeEnd(text, i);
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

/** A `font-family` value's names, or null where one is none. */
export function readFamilies(value: string): FamilyName[] | null {
  const names: FamilyName[] = [];
  for (const written of splitCommas(value)) {
    const family = readFamilyName(written);
    if (!family) return null;
    names.push(family);
  }
  return names;
}

/**
 * Family names as the list a style holds. A list is split at its commas
 * wherever it is read, by the text engines too, so a name with one in it,
 * which no face has (`faceFamily`), is left out: Chrome goes on past
 * `'Courier, Arial'` to the next, and handed over it would be two names the
 * page did not write. An empty one is left out as no font's.
 */
export function joinFamilies(names: FamilyName[]): string {
  return names
    .filter(({ name }) => name && !name.includes(','))
    .map(keyedFamily)
    .join(', ');
}

/** An identifier as Chrome tells one here: at most one hyphen, and no digit
 *  after it. `--foo` is one to CSS, and Chrome quotes it. */
const IDENTIFIER = /^-?[a-z_\u0080-\u{10ffff}][-\w\u0080-\u{10ffff}]*$/iu;

/** A family's name: a string where identifiers would not read as it
 *  (CSSOM 6.7.2, and csswg-drafts#5846 for those that need no quotes).
 *  Words one space apart are identifiers, as Chrome, Firefox and WebKit
 *  write `New Century Schoolbook`, but not where the first is a generic
 *  family in any case, which bare would be the keyword or no name, nor a
 *  single CSS-wide keyword. */
export function familyNameText(name: string): string {
  return bareFamilyName(name)
    ? name
    : `"${name
        .replace(/[\\"]/g, '\\$&')
        .replace(
          /[\x01-\x1f\x7f]/g,
          (c) => `\\${c.charCodeAt(0).toString(16)} `,
        )}"`;
}

/** Words that keep a name of several words quoted: what reads as a
 *  keyword, or may come to, as the generic families still being added
 *  and anything a vendor named. */
const KEYWORD_LIKE =
  /^(?:-.*|emoji|fangsong|math|ui-serif|ui-sans-serif|ui-monospace|ui-rounded)$/i;

/** Whether a family's name reads back as itself written bare (CSSOM, as
 *  WPT's `css-fonts/parsing/` and every engine read it): an identifier
 *  that is no keyword in any case, or identifiers a space joins of which
 *  none reads as one, so `New Century Schoolbook` and not `"Serif"`. */
function bareFamilyName(name: string): boolean {
  const words = name.split(' ');
  if (!words.every((w) => IDENTIFIER.test(w))) return false;
  const keyword = (w: string): boolean =>
    NOT_A_NAME.test(w) || GENERIC_KEYWORDS.has(w.toLowerCase());
  if (words.length === 1) return !keyword(name);
  return !words.some((w) => keyword(w) || KEYWORD_LIKE.test(w));
}

/** One name of a `font-family` as it was written, serialized. A host's
 *  list is no sheet's, and may hold what `readFamilyName` is not handed. */
export function writtenFamilyText(written: string): string {
  const family = readFamilyName(written);
  if (!family) return familyNameText(written.replace(/[ \t\n\r\f]+/g, ' '));
  return !family.quoted && GENERIC_KEYWORDS.has(family.name)
    ? family.name
    : familyNameText(family.name);
}

/** A `font-family` value as the list a style holds, or null where a name
 *  in it is none. */
export function familyList(value: string): string | null {
  const names = readFamilies(value);
  return names && joinFamilies(names);
}

/** A `@font-face`'s `font-weight`: one weight, or the range a variable face
 *  covers. `auto` — the file's own range — is taken to be every weight. A
 *  calculation that comes to no weight makes it `normal`, as in Chrome: what
 *  it comes to is not known where the value is parsed. */
function faceWeight(value: string): [number, number] | null {
  const parts = splitValue(value.trim().toLowerCase());
  let none = false;
  const one = (p: string): number | null => {
    if (p === 'normal') return 400;
    if (p === 'bold') return 700;
    if (isMathFunction(p)) {
      const n = parseMathNumber(p);
      if (n === null) return null;
      if (n >= 1 && n <= 1000) return n;
      none = true;
      return 400;
    }
    if (!/^\d+(?:\.\d+)?$/.test(p)) return null;
    const n = Number(p);
    return n >= 1 && n <= 1000 ? n : null;
  };
  if (parts.length === 1) {
    if (parts[0] === 'auto') return [1, 1000];
    const w = one(parts[0]);
    return w === null ? null : [w, w];
  }
  if (parts.length !== 2) return null;
  const a = one(parts[0]);
  const b = one(parts[1]);
  if (a === null || b === null) return null;
  if (none) return [400, 400];
  return a <= b ? [a, b] : [b, a];
}

/**
 * A `@font-face`'s `font-stretch` (CSS Fonts 4, 4.4): `auto`, one width or
 * the range a variable face covers, each a keyword or a percentage, as the
 * property takes them — null for `auto`, and undefined for a value that is
 * none of them, which drops the descriptor. A range written high to low is
 * the same range.
 *
 * Chrome and Safari drop a range with a keyword in it, and Chrome reads
 * `normal` as `auto`; Firefox reads both as the spec has them, and so does
 * this.
 */
function faceStretch(value: string): [number, number] | null | undefined {
  const parts = splitValue(value);
  if (parts.length === 1 && parts[0].toLowerCase() === 'auto') return null;
  if (parts.length < 1 || parts.length > 2) return undefined;
  const ends = parts.map((p) => parseStretch(p));
  const [a, b = a] = ends;
  if (a === null || b === null) return undefined;
  return a <= b ? [a, b] : [b, a];
}

/** `unicode-range`: `U+26`, `U+0-7F`, `U+4??` — inclusive ranges, or null
 *  when any part is not one, and the descriptor is dropped. */
function unicodeRanges(value: string): [number, number][] | null {
  const out: [number, number][] = [];
  for (const part of value.split(',')) {
    const m = /^\s*u\+([0-9a-f?]{1,6})(?:-([0-9a-f]{1,6}))?\s*$/i.exec(part);
    if (!m) return null;
    let lo: number;
    let hi: number;
    if (m[1].includes('?')) {
      if (m[2] || !/^[0-9a-f]*\?+$/i.test(m[1])) return null;
      lo = parseInt(m[1].replace(/\?/g, '0'), 16);
      hi = parseInt(m[1].replace(/\?/g, 'f'), 16);
    } else {
      lo = parseInt(m[1], 16);
      hi = m[2] ? parseInt(m[2], 16) : lo;
    }
    if (hi < lo || lo > 0x10ffff) return null;
    out.push([lo, Math.min(hi, 0x10ffff)]);
  }
  return out.length ? out : null;
}

/**
 * A media query list (Media Queries 4, 3), as the conditions it holds
 * under: any one of them is enough, and each is a run of tests that must
 * all hold. A query is read by Media Queries 4's grammar — `and`, `or` and
 * `not`, over features in parentheses and conditions in them — and one that
 * is none, `(a) and (b) or (c)` or `only (a)`, holds nowhere (3.2). A
 * feature nothing knows, or a value its feature does not take, is neither
 * true nor false (3.2's unknown): `not (unknown: 1)` holds nowhere, as
 * `(unknown: 1)` does, and `(unknown: 1) or (a)` holds where `(a)` does.
 *
 * Every test here bounds one side of one number — the width, the height,
 * the resolution, the aspect ratio — or names the scheme or the motion
 * preference, so the opposite of a test is a bound on the other side, or
 * the other scheme or preference, and the opposite of a run a choice of
 * them: `not (max-width: 600px)` is a `min` just past 600px, and
 * `not (400px <= width <= 700px)` the two sides of it. So a condition stays
 * a run of tests however the query was written, which is what
 * `mediaMatches` answers at any width and the cascade reads its
 * breakpoints from. A query that ran `or` into one term held at every
 * width, and a `not` over a width was decided once, and held at none.
 */
export function parseMediaQuery(prelude: string): MediaCondition[] {
  const out: MediaCondition[] = [];
  for (const query of splitSelectors(prelude)) {
    const holds = queryHolds(query);
    if (!holds.length) out.push({ staticPass: false });
    else if (holds.some(isAlways)) out.push({ staticPass: true });
    else out.push(...holds);
  }
  // no query at all holds everywhere, and a comma with nothing on either
  // side of it is two that are none, which hold nowhere
  return out.length ? out : [{ staticPass: !trimSelector(prelude) }];
}

/** A media query's condition, read: a feature's tests, a fact whatever the
 *  viewport — or null, a feature nothing knows — or parts. */
type MediaPart =
  | { test: MediaCondition }
  | { fact: boolean | null }
  | { not: MediaPart }
  | { and: MediaPart[] }
  | { or: MediaPart[] };

const UNKNOWN: MediaPart = { fact: null };

/** A run of no tests, which holds everywhere. */
function isAlways(c: MediaCondition): boolean {
  return Object.keys(c).length === 0;
}

/**
 * Where a part holds, or where it fails, as conditions any one of which is
 * enough. A part nothing knows does neither, and a `not` asks the part it
 * negates the other question; so only a query with a `not` in it ever asks
 * where a test fails.
 */
function where(part: MediaPart, holds: boolean): MediaCondition[] {
  if ('test' in part) return holds ? [part.test] : opposites(part.test);
  if ('fact' in part) return part.fact === holds ? [{}] : [];
  if ('not' in part) return where(part.not, !holds);
  // `and` holds where every part does and fails where any does; `or` the
  // other way round
  const all = 'and' in part;
  const lists = (all ? part.and : part.or).map((p) => where(p, holds));
  return all === holds ? everyOf(lists) : someOf(lists);
}

/** The words a media type may not be (Media Queries 4, 3). */
const NOT_A_TYPE = new Set(['not', 'and', 'or', 'only', 'layer']);

/** Where one query of a list holds: nowhere where it is none. */
function queryHolds(text: string): MediaCondition[] {
  // a bracket nothing opened is in no value, a part nobody knows included
  if (/[\])}]/.test(text) && unbalanced(text)) return [];
  const tokens = mediaTokens(text);
  const first = tokens[0];
  // a condition, unless it starts with a media type: a `not` before a word
  // is the query's, and before a parenthesis the condition's
  if (
    first?.kind !== 'word' ||
    (first.text === 'not' && tokens[1]?.kind !== 'word')
  ) {
    const cursor = { tokens, at: 0, depth: 0 };
    const part = mediaCondition(cursor, true);
    return part && cursor.at === tokens.length ? where(part, true) : [];
  }
  // `[ not | only ]? <media-type> [ and <media-condition-without-or> ]?`
  const negated = first.text === 'not';
  let at = negated || first.text === 'only' ? 1 : 0;
  const type = tokens[at];
  if (type?.kind !== 'word' || NOT_A_TYPE.has(type.text)) return [];
  at += 1;
  let condition: MediaPart | null = null;
  if (at < tokens.length) {
    const and = tokens[at];
    if (and.kind !== 'word' || and.text !== 'and') return [];
    const cursor = { tokens, at: at + 1, depth: 0 };
    condition = mediaCondition(cursor, false);
    if (!condition || cursor.at !== tokens.length) return [];
  }
  // any medium but the screen is not this one: `print`, `speech`, and the
  // ones CSS 2.1 named that Media Queries retired, `braille`, `embossed`,
  // `handheld`, `projection`, `tty`, `tv`, as is a name nobody has
  const part: MediaPart =
    type.text === 'screen' || type.text === 'all'
      ? (condition ?? { fact: true })
      : { fact: false };
  return where(part, !negated);
}

/**
 * The tokens of a media query its grammar turns on: words, blocks in
 * parentheses, functions, and anything else. White space only parts them,
 * so a word may follow a block with none between: DuckDuckGo writes
 * `(max-device-width: 701px)and (orientation: landscape)`. A word with a
 * `(` straight after it is a function, as CSS Syntax reads one, which
 * makes `(a) and(b)` and `(a)or(b)` no queries, as in every browser.
 */
type MediaToken =
  /** lowercased, its escapes read */
  | { kind: 'word'; text: string }
  /** what is inside the parentheses */
  | { kind: 'block'; text: string }
  | { kind: 'function' }
  | { kind: 'other' };

function mediaTokens(text: string): MediaToken[] {
  const out: MediaToken[] = [];
  let i = 0;
  while (i < text.length) {
    if (isSpace(text[i])) {
      i += 1;
    } else if (text[i] === '(') {
      const block = parenBlock(text, i);
      out.push({ kind: 'block', text: block.inner });
      i = block.end;
    } else if (startsIdent(text, i)) {
      const ident = readIdent(text, i);
      if (text[ident.end] === '(') {
        out.push({ kind: 'function' });
        i = parenBlock(text, ident.end).end;
      } else {
        out.push({ kind: 'word', text: ident.value.toLowerCase() });
        i = ident.end;
      }
    } else {
      out.push({ kind: 'other' });
      i = componentEnd(text, i);
    }
  }
  return out;
}

/** A block from its `(`: what is inside, and where it ends — the end of
 *  the text where nothing closes it, as CSS Syntax closes it there. */
function parenBlock(text: string, at: number): { inner: string; end: number } {
  let i = at + 1;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x29) return { inner: text.slice(at + 1, i), end: i + 1 };
    i = opens(code) ? componentEnd(text, i) : i + 1;
  }
  return { inner: text.slice(at + 1), end: text.length };
}

/** Tokens being read, and how many parentheses deep. */
interface MediaCursor {
  tokens: MediaToken[];
  at: number;
  depth: number;
}

/** How deep conditions in parentheses are read; one further in is taken
 *  for a part nothing knows. */
const MAX_MEDIA_DEPTH = 16;

/**
 * `<media-condition>`, or `<media-condition-without-or>` where `or` is not
 * allowed — after a media type: a `not` and the part it negates, or parts
 * joined all by `and` or all by `or`. Null where the tokens are none; what
 * is left after one is the caller's to refuse.
 */
function mediaCondition(
  cursor: MediaCursor,
  allowOr: boolean,
): MediaPart | null {
  const first = cursor.tokens[cursor.at];
  if (first?.kind === 'word' && first.text === 'not') {
    cursor.at += 1;
    const part = mediaInParens(cursor);
    return part && { not: part };
  }
  const parts: MediaPart[] = [];
  let join = '';
  for (;;) {
    const part = mediaInParens(cursor);
    if (!part) return null;
    parts.push(part);
    const next = cursor.tokens[cursor.at];
    if (next?.kind !== 'word' || (next.text !== 'and' && next.text !== 'or')) {
      break;
    }
    // `and` and `or` at one level, unparenthesised, is no condition
    if (join ? next.text !== join : next.text === 'or' && !allowOr) {
      return null;
    }
    join = next.text;
    cursor.at += 1;
  }
  if (parts.length === 1) return parts[0];
  return join === 'or' ? { or: parts } : { and: parts };
}

/** `<media-in-parens>`: a condition in parentheses, or a feature, or
 *  anything else in them or in a function, which nothing knows. */
function mediaInParens(cursor: MediaCursor): MediaPart | null {
  const token = cursor.tokens[cursor.at];
  if (token?.kind === 'function') {
    cursor.at += 1;
    return UNKNOWN;
  }
  if (token?.kind !== 'block') return null;
  cursor.at += 1;
  // only a parenthesis, a `not` or a function starts a condition; anything else in
  // parentheses is a feature, or nothing anybody knows either way
  if (
    cursor.depth < MAX_MEDIA_DEPTH &&
    /^\s*(?:\(|not\s|-?[a-z_][\w-]*\()/i.test(token.text)
  ) {
    const inner = {
      tokens: mediaTokens(token.text),
      at: 0,
      depth: cursor.depth + 1,
    };
    const part = mediaCondition(inner, true);
    if (part && inner.at === inner.tokens.length) return part;
  }
  const test = featureTest(`(${token.text})`);
  return test === null || typeof test === 'boolean' ? { fact: test } : { test };
}

/** Lists of conditions any one of which is enough, as one such list. */
function someOf(lists: MediaCondition[][]): MediaCondition[] {
  const out = lists.flat();
  return out.some(isAlways) ? [{}] : out;
}

/** A query long enough to make more ways than this through its parts is no
 *  query anybody writes: it is taken to hold nowhere, rather than taking
 *  the time. */
const MAX_MEDIA_WAYS = 64;

/** Lists of conditions, one from each of which must hold, as one list of
 *  conditions any one of which is enough: every way of taking one from each,
 *  its bounds met. A way whose bounds cross holds nowhere, and is left out. */
function everyOf(lists: MediaCondition[][]): MediaCondition[] {
  let out = lists[0] ?? [{}];
  for (const list of lists.slice(1)) {
    const next: MediaCondition[] = [];
    for (const a of out) {
      for (const b of list) {
        const both = meet(a, b);
        if (both) next.push(both);
      }
    }
    if (next.length > MAX_MEDIA_WAYS) return [];
    out = next;
  }
  return out;
}

/** The bounds a condition keeps, lower and upper, and how far past one a
 *  bound beyond it is. */
export type Bound =
  | 'min'
  | 'max'
  | 'minHeight'
  | 'maxHeight'
  | 'minResolution'
  | 'maxResolution'
  | 'minAspect'
  | 'maxAspect'
  | 'minDevice'
  | 'maxDevice'
  | 'minDeviceHeight'
  | 'maxDeviceHeight'
  | 'minDeviceAspect'
  | 'maxDeviceAspect'
  | 'minColumns'
  | 'maxColumns'
  | 'minRows'
  | 'maxRows';
const BOUNDS: [Bound, Bound, number][] = [
  ['min', 'max', MAX_EDGE],
  ['minHeight', 'maxHeight', MAX_EDGE],
  ['minResolution', 'maxResolution', RATIO_EDGE],
  ['minAspect', 'maxAspect', RATIO_EDGE],
  ['minDevice', 'maxDevice', MAX_EDGE],
  ['minDeviceHeight', 'maxDeviceHeight', MAX_EDGE],
  ['minDeviceAspect', 'maxDeviceAspect', RATIO_EDGE],
  ['minColumns', 'maxColumns', 1],
  ['minRows', 'maxRows', 1],
];

/** Two runs of tests as one, or null where nothing passes both. */
function meet(a: MediaCondition, b: MediaCondition): MediaCondition | null {
  const out: MediaCondition = { ...a };
  if (b.relative) out.relative = [...(a.relative ?? []), ...b.relative];
  for (const [lo, hi] of BOUNDS) {
    const min = b[lo];
    const max = b[hi];
    if (min !== undefined) out[lo] = Math.max(out[lo] ?? -Infinity, min);
    if (max !== undefined) out[hi] = Math.min(out[hi] ?? Infinity, max);
    if ((out[lo] ?? -Infinity) > (out[hi] ?? Infinity)) return null;
  }
  if (b.scheme !== undefined) {
    if (out.scheme !== undefined && out.scheme !== b.scheme) return null;
    out.scheme = b.scheme;
  }
  if (b.motion !== undefined) {
    if (out.motion !== undefined && out.motion !== b.motion) return null;
    out.motion = b.motion;
  }
  if (b.reader) {
    const reader: ReaderTests = { ...out.reader };
    for (const [feature, values] of Object.entries(b.reader)) {
      const key = feature as ReaderFeature;
      const both = reader[key]?.filter((v) => values.includes(v)) ?? values;
      if (!both.length) return null;
      reader[key] = both;
    }
    out.reader = reader;
  }
  if (b.scripting !== undefined) {
    if (out.scripting !== undefined && out.scripting !== b.scripting) {
      return null;
    }
    out.scripting = b.scripting;
  }
  if (b.posture !== undefined) {
    if (out.posture !== undefined && out.posture !== b.posture) return null;
    out.posture = b.posture;
  }
  return out;
}

/** Where a run of tests fails: past any one of its bounds, under the other
 *  scheme, or under the other preference for motion. */
function opposites(test: MediaCondition): MediaCondition[] {
  const out: MediaCondition[] = [];
  for (const [lo, hi, edge] of BOUNDS) {
    const min = test[lo];
    const max = test[hi];
    if (min !== undefined) out.push(bounded(hi, min - edge));
    if (max !== undefined) out.push(bounded(lo, max + edge));
    for (const r of test.relative ?? []) {
      if (r.bound === lo) {
        out.push({ relative: [{ ...r, bound: hi, shift: r.shift - edge }] });
      } else if (r.bound === hi) {
        out.push({ relative: [{ ...r, bound: lo, shift: r.shift + edge }] });
      }
    }
  }
  if (test.scheme) {
    out.push({ scheme: test.scheme === 'dark' ? 'light' : 'dark' });
  }
  if (test.motion) {
    out.push({ motion: test.motion === 'reduce' ? 'no-preference' : 'reduce' });
  }
  if (test.reader) {
    for (const [feature, every] of READER_FEATURES.values()) {
      const held = test.reader[feature];
      if (!held) continue;
      const rest = every.filter((v) => !held.includes(v));
      if (rest.length) out.push({ reader: { [feature]: rest } });
    }
  }
  if (test.scripting) {
    out.push({ scripting: test.scripting === 'none' ? 'enabled' : 'none' });
  }
  if (test.posture) {
    out.push({ posture: test.posture === 'folded' ? 'continuous' : 'folded' });
  }
  return out;
}

function bounded(bound: Bound, value: number): MediaCondition {
  const out: MediaCondition = {};
  out[bound] = value;
  return out;
}

/** The size features: the viewport's width and height, bare, `min-` or
 *  `max-`, the device's as well. */
const SIZE_FEATURES = /^(min-|max-)?(device-)?(width|height)$/;

/** The sides a range is read on besides the viewport's width, each with
 *  the bounds it sets. */
const OTHER_SIDES: [RangeSide, Bound, Bound][] = [
  ['height', 'minHeight', 'maxHeight'],
  ['device-width', 'minDevice', 'maxDevice'],
  ['device-height', 'minDeviceHeight', 'maxDeviceHeight'],
];

/**
 * A feature in parentheses, answered: the bounds it sets, true or false
 * where a desktop screen answers it whatever the viewport, or null where
 * it is no feature anybody knows or has a value its feature does not take.
 */
function featureTest(term: string): MediaCondition | boolean | null {
  // Media Queries 4's ranges, which Tailwind 4 writes its breakpoints in:
  // `(width >= 48rem)`, `(40rem <= width < 60rem)`
  const widths = widthRange(term);
  if (widths) return rangeBounds(widths, 'min', 'max');
  for (const [side, lo, hi] of OTHER_SIDES) {
    const range = widthRange(term, side);
    if (range) return rangeBounds(range, lo, hi);
  }
  const range = featureRange(term);
  if (range !== undefined) return range;
  const feature = mediaFeature(term);
  if (!feature) {
    // a feature in the boolean context, `(hover)`: true where its value is
    // anything but zero or none
    const flag = /^\(\s*(-?[a-z][a-z0-9-]*)\s*\)$/i.exec(term);
    if (!flag) return null;
    const key = flag[1].toLowerCase();
    // a size in the boolean context is one that is not nought (Media
    // Queries 4, 2.4.1), which a frame of no height has
    const sized = BOOLEAN_SIZES[key];
    if (sized) return bounded(sized, MAX_EDGE);
    if (BOOLEAN_TRUE.has(key)) return true;
    if (RESOLUTION_FEATURES.has(key)) {
      return key.includes('min-') || key.includes('max-') ? null : true;
    }
    // true where it is anything but `no-preference`, which is `reduce`
    if (key === 'prefers-reduced-motion') return { motion: 'reduce' };
    const reader = READER_FEATURES.get(key);
    if (reader) return { reader: { [reader[0]]: reader[1].slice(1) } };
    // and anything but `none`, which is `enabled`
    if (key === 'scripting') return { scripting: 'enabled' };
    return desktopFeature(key, null);
  }
  const key = feature[1].toLowerCase();
  const value = feature[2];
  const size = SIZE_FEATURES.exec(key);
  if (size) {
    // The viewport's height is answered live as its width is: a design that
    // sets its heading's size by the window's height took the tallest
    // step's at every height. `device-` is the screen's, which a page's
    // viewport answers for and a frame's page's does. A size that is no
    // length is a value the feature does not take: `(min-width:0\0)`, the
    // hack that kept a block for Internet Explorer 9 and 10, held here as a
    // query that asked nothing, and its rules applied.
    const px = parseLength(value, ZERO_UNITS);
    if (typeof px !== 'number') return null;
    const [lo, hi]: [Bound, Bound] = size[2]
      ? size[3] === 'width'
        ? ['minDevice', 'maxDevice']
        : ['minDeviceHeight', 'maxDeviceHeight']
      : size[3] === 'width'
        ? ['min', 'max']
        : ['minHeight', 'maxHeight'];
    const out: MediaCondition = {};
    if (VIEWPORT_LENGTH.test(value)) {
      // a viewport unit, measured as the query is matched
      out.relative = [];
      if (size[1] !== 'max-') out.relative.push({ bound: lo, value, shift: 0 });
      if (size[1] !== 'min-') out.relative.push({ bound: hi, value, shift: 0 });
      return out;
    }
    if (size[1] !== 'max-') out[lo] = px;
    if (size[1] !== 'min-') out[hi] = px;
    return out;
  }
  if (key === 'prefers-color-scheme') {
    // Answered live, from the palette in force: a document dropped into a
    // dark application takes its dark branch, and follows the desktop when
    // that changes. The two schemes are the whole vocabulary.
    const scheme = value.trim().toLowerCase();
    return scheme === 'light' || scheme === 'dark' ? { scheme } : null;
  }
  const reader = READER_FEATURES.get(key);
  if (reader) {
    const said = value.trim().toLowerCase();
    return reader[1].includes(said)
      ? { reader: { [reader[0]]: [said] } }
      : null;
  }
  if (key === 'prefers-reduced-motion') {
    // Answered live, from the desktop's own setting — macOS's Reduce motion,
    // GNOME's and GTK's animations switch, the portal's — as Chrome answers
    // it, and as core stops its own animations under it
    // (`useSystemAppearance().reducedMotion`). `animate={false}` is not
    // this: it holds the page's animations at rest, as the Zen Garden
    // bench holds Chrome's with every one at no length, and the page it
    // holds is the one that animates. `reduce` styles another page — one
    // that shows under it what `no-preference` hides, as joshwcomeau.com's
    // does — so a capture of this one answers `no-preference`.
    const motion = value.trim().toLowerCase();
    return motion === 'reduce' || motion === 'no-preference'
      ? { motion }
      : null;
  }
  if (key === 'scripting') {
    // Answered live, from whether the host runs the document's scripts —
    // `<Html scripting>` — which this never does itself: `enabled` with
    // it on, `none` with it off, and `initial-only` with neither, since a
    // page that runs scripts runs them after the first paint too (Media
    // Queries 5, 9.1).
    const scripting = value.trim().toLowerCase();
    if (scripting === 'initial-only') return false;
    return scripting === 'enabled' || scripting === 'none'
      ? { scripting }
      : null;
  }
  const segments = SEGMENT_FEATURES.exec(key);
  if (segments && /^\s*[+-]?\d+\s*$/.test(value)) {
    // the viewport's segments, answered live (`mediaMatches`' `display`)
    const n = Number(value);
    const [lo, hi]: [Bound, Bound] =
      segments[2] === 'horizontal'
        ? ['minColumns', 'maxColumns']
        : ['minRows', 'maxRows'];
    const out: MediaCondition = {};
    if (segments[1] !== 'max-') out[lo] = n;
    if (segments[1] !== 'min-') out[hi] = n;
    return out;
  }
  if (key === 'device-posture') {
    // the screen's posture, answered live (`mediaMatches`' `display`)
    const posture = value.trim().toLowerCase();
    return posture === 'continuous' || posture === 'folded'
      ? { posture }
      : null;
  }
  if (key === 'orientation') {
    // the viewport's, as its aspect ratio: portrait where its height is at
    // least its width (Media Queries 4, 4.5)
    const orientation = value.trim().toLowerCase();
    if (orientation === 'portrait') return { maxAspect: 1 };
    if (orientation === 'landscape') return { minAspect: 1 + RATIO_EDGE };
    return null;
  }
  if (ASPECT_FEATURES.test(key)) {
    const ratio = ratioOf(value);
    if (ratio === null) return null;
    const out: MediaCondition = {};
    const [lo, hi]: [Bound, Bound] = key.includes('device-')
      ? ['minDeviceAspect', 'maxDeviceAspect']
      : ['minAspect', 'maxAspect'];
    if (!key.startsWith('max-')) out[lo] = ratio;
    if (!key.startsWith('min-')) out[hi] = ratio;
    return out;
  }
  if (RESOLUTION_FEATURES.has(key)) {
    const dppx = resolutionOf(value, key.startsWith('-webkit-'));
    if (dppx === null) return null;
    const out: MediaCondition = {};
    if (!key.includes('max-')) out.minResolution = dppx;
    if (!key.includes('min-')) out.maxResolution = dppx;
    return out;
  }
  // any other feature as a desktop screen with a mouse answers it, and one
  // nothing knows is unknown (Media Queries 4, 3.2): Firefox's and Opera's
  // resolution features, which a design lists beside WebKit's, held here,
  // and a page at one dot to the pixel took the rules it keeps for two
  return desktopFeature(key, value);
}

/**
 * The names a declaration is taken under that the cascade's own list does not
 * have (`declaredProperties`): the mask's, which pages test before they draw
 * an icon as a masked colour and keep a background image under `not` for an
 * engine without them. Drawn here, and the fallback drawn too, an icon was
 * its image in black under the mask, over the colour it was meant to be.
 */
const ANSWERED = new Set(
  [
    'mask',
    'mask-image',
    'mask-repeat',
    'mask-position',
    'mask-size',
    'mask-origin',
    'mask-clip',
    'mask-composite',
  ].flatMap((name) => [name, `-webkit-${name}`]),
);

/**
 * Whether a `@supports` condition holds (CSS Conditional 3, 6): true or
 * false where it turns on declarations this can answer for, combined by
 * `not`, `and` and `or`: by the grammar of a property whose grammar is read
 * (`specifiedValue`), by what the cascade makes of any other it takes
 * (`cascadeTakes`), and false for a property no browser has. Null where it
 * turns on one a browser has and nothing here draws, and the block is
 * entered, as every one was. What is no condition is false, and so is what
 * only CSS's own error handling has a name for (6.1's
 * `<general-enclosed>`): brackets with no declaration in them, and a
 * function nothing knows.
 */
export function supportsCondition(
  prelude: string,
  /** What a declaration this cannot answer comes to, where a caller can
   *  say: a page's `CSS.supports()`, which knows the properties a style
   *  has (`supportsDeclaration`). */
  declare?: (property: string, value: string) => boolean | null,
  /** The namespaces the sheet's `@namespace` rules above the condition
   *  declare, where it is a sheet's: a `selector()` naming a prefix none
   *  of them declares is no selector (CSS Conditional 4, 3.1). */
  names?: SelectorNamespaces,
): boolean | null {
  const answer = evaluateCondition(prelude, (name, inner) =>
    name === ''
      ? supportsDeclaration(inner, declare)
      : supportsFunction(name, inner, names),
  );
  // no condition at all, and a test this cannot answer
  return answer === null ? false : (answer ?? null);
}

/** A function a `@supports` condition tests: `selector()`, what a font or
 *  an at-rule is asked by, and any other false. */
function supportsFunction(
  name: string,
  inner: string,
  names?: SelectorNamespaces,
): Kleene {
  switch (name) {
    // whether its argument is a selector, a `&` in it the scope (CSS
    // Conditional 4, 3.1, CSS Nesting 1, 2); a relative one is none, and
    // so is one with a prefix the sheet declares no namespace for
    case 'selector': {
      const written = trimSelector(inner);
      if (!written) return false;
      const scoped = replaceNesting(written, ':scope');
      if (!isSelector(scoped, true)) return false;
      return !names || qualifiedSelector(scoped, names) !== null;
    }
    // an at-rule this reads (CSS Conditional 5, 2.2)
    case 'at-rule': {
      inner = inner.trim();
      if (inner[0] !== '@' || !startsIdent(inner, 1)) return false;
      const rule = readIdent(inner, 1);
      const known = asciiLower(rule.value);
      return (
        rule.end === inner.length &&
        (BLOCK_AT_RULES.has(known) ||
          STATEMENT_AT_RULES.has(known) ||
          FEATURE_TYPES.has(known))
      );
    }
    // a behaviour no syntax tells apart (CSS Conditional 5, 2.2): what this
    // does of `NAMED_FEATURES`, by its one identifier
    case 'named-feature': {
      const word = inner.trim();
      if (!startsIdent(word, 0)) return false;
      const ident = readIdent(word, 0);
      return (
        ident.end === word.length && NAMED_FEATURES.has(asciiLower(ident.value))
      );
    }
    // what a font is asked by is one word, whose answer is left open
    case 'font-format':
    case 'font-tech':
      return FONT_WORDS.has(inner.toLowerCase()) ? undefined : false;
    default:
      return false;
  }
}

const STATEMENT_AT_RULES = new Set(['import', 'namespace']);

/**
 * The named features (CSS Conditional 5, 2.2.3) this does, of the three
 * the specification lists. `anchor-position-follows-transforms`: an anchor
 * drawn through a transform is the box around it as it is drawn, as
 * Chrome 158 places against it. `single-axis-scroll-container`: a `clip`
 * beside an axis that scrolls scrolls nothing on that axis (`maxScroll`),
 * and a sticky box in it sticks to the scroller outside it there
 * (`stickyPortOf`). `gamut-mapping`: a colour outside the gamut it is
 * drawn in, sRGB or a canvas's, is mapped into it as CSS Color 4, 13.2 has
 * it (`gamutMap`).
 * A name is read in any case, as Chrome reads it.
 */
const NAMED_FEATURES = new Set([
  'anchor-position-follows-transforms',
  'single-axis-scroll-container',
  'gamut-mapping',
]);

/** The words `font-format()` and `font-tech()` take (CSS Fonts 4, 11.1). */
const FONT_WORDS = new Set([
  'collection',
  'embedded-opentype',
  'opentype',
  'svg',
  'truetype',
  'woff',
  'woff2',
  'features-opentype',
  'features-aat',
  'features-graphite',
  'color-colrv0',
  'color-colrv1',
  'color-svg',
  'color-sbix',
  'color-cbdt',
  'variations',
  'palettes',
  'incremental',
]);

/** A declaration in a `@supports` condition's brackets: false where what is
 *  in them is none, and undefined where this cannot answer for it. */
function supportsDeclaration(
  inner: string,
  declare?: (property: string, value: string) => boolean | null,
): Kleene {
  if (!startsIdent(inner, 0)) return false;
  const named = readIdent(inner, 0);
  const custom = named.value.startsWith('--');
  const property = custom ? named.value : asciiLower(named.value);
  const colon = /^\s*:/.exec(inner.slice(named.end));
  if (!colon) return false;
  const written = inner.slice(named.end + colon[0].length).trim();
  const value = written.replace(/\s*!\s*important$/i, '');
  // `--` alone is CSS's own, and names nothing (CSS Variables 1, 2)
  if (named.value === '--') return false;
  // a value is something, and neither a second declaration nor a `!` that is
  // not the one at its end
  if ((!value && !custom) || strayIn(value)) return false;
  // a name the caller knows to be none, whatever its value
  if (declare && declare(property, value) === false) return false;
  // a value read only once it is substituted is not parsed until then,
  // and a declaration whose `var()`s and `env()`s are not well formed is
  // never one (CSS Conditional 3, 6.1)
  if (hasVar(value) && !validVars(value)) return false;
  // a property whose grammar is read answers by it
  const specified = specifiedValue(property, value);
  if (specified !== undefined) return specified !== null;
  const shorthand = SHORTHAND_GRAMMARS[property];
  // a CSS-wide keyword is every property's (CSS Cascade 4, 7.3)
  if (
    Object.hasOwn(SHORTHAND_GRAMMARS, property) &&
    /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i.test(value)
  ) {
    return true;
  }
  if (shorthand) return shorthand(value.toLowerCase());
  // a name the caller knows, with a value this cannot read, is taken
  if (ANSWERED.has(property) || declare || custom) return true;
  // what is read under Firefox's or Edge's own name is no property of
  // Chrome's: a page that asks keeps what it found wrong in that engine
  if (/^-(?:moz|ms)-/.test(property)) return false;
  if (!drawnProperties().has(property)) {
    // one no browser has is none, and one only a browser has is left open:
    // what the block holds besides may be drawn, and so may what a page
    // keeps under `not` for an engine without it
    return browserProperties().has(property) ? undefined : false;
  }
  return cascadeTakes(property, value) ?? true;
}

let drawnNames: Set<string> | null = null;
let browserNames: Set<string> | null = null;

/** Every name the cascade takes a declaration under. */
function drawnProperties(): Set<string> {
  return (drawnNames ??= new Set(declaredProperties()));
}

/** Every name a browser does, drawn here or not. */
function browserProperties(): Set<string> {
  return (browserNames ??= new Set([
    ...BROWSER_PROPERTIES,
    ...Object.keys(SVG_PROPERTIES),
  ]));
}

/** Whether a value has a `;` or a `!` at its top level, which no value
 *  has. */
function strayIn(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    // `<!--` is one token, and no `!`
    if (c === '<' && value.startsWith('<!--', i)) i += 3;
    else if (c === ';' || c === '!') return true;
    if (c === '\\') i += 1;
    else if (c === '(' || c === '[' || c === '{' || c === '"' || c === "'") {
      i = componentEnd(value, i) - 1;
    }
  }
  return false;
}

/** Shorthands of longhands that are kept and read back and lay nothing
 *  out (`passive-properties.ts`), which a `@supports` asks by their own
 *  grammar: `font-synthesis` is `none` or each of its longhands' words once
 *  (CSS Fonts 4, 3.5). */
const SHORTHAND_GRAMMARS: Readonly<Record<string, (value: string) => boolean>> =
  {
    'font-synthesis': (value) => {
      if (value === 'none') return true;
      const words = value.split(/\s+/);
      return (
        new Set(words).size === words.length &&
        words.every((w) => /^(?:weight|style|small-caps|position)$/.test(w))
      );
    },
  };

/** `aspect-ratio` and the device's, bare or `min-`/`max-`. */
const ASPECT_FEATURES = /^(?:min-|max-)?(?:device-)?aspect-ratio$/;

/** A ratio, `16/9` or `16 / 9` or `1.5`, as a number; null for anything
 *  else. One over nothing is infinite, `0/0` with the rest, which no
 *  viewport is past (CSS Values 4, 6.5). */
function ratioOf(value: string): number | null {
  const parts = splitTopLevel(value, '/');
  if (parts.length > 2) return null;
  const numbers = parts.map((part) => mediaNumber(part));
  const [across, down = 1] = numbers;
  if (across === null || down === null) return null;
  return down === 0 ? Infinity : across / down;
}

const PLAIN_NUMBER = /^\+?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?$/i;

/** A number no less than 0, or a calculation that comes to one, held to
 *  0. */
function mediaNumber(value: string): number | null {
  const v = value.trim();
  if (PLAIN_NUMBER.test(v)) return Number(v);
  if (!isMathFunction(v)) return null;
  const n = parseMathNumberWith(v, mediaPx);
  return n === null ? null : Math.max(0, n);
}

/** A length in a calculation in a media query, in CSS pixels. */
function mediaPx(token: string): number | null {
  const px = parseLength(token, ZERO_UNITS);
  return typeof px === 'number' ? px : null;
}

/** The resolution features, the standard's and WebKit's, which Chrome
 *  answers; `min--moz-device-pixel-ratio` and `-o-min-device-pixel-ratio`
 *  are no feature of its, and none of this. */
const RESOLUTION_FEATURES = new Set([
  'resolution',
  'min-resolution',
  'max-resolution',
  '-webkit-device-pixel-ratio',
  '-webkit-min-device-pixel-ratio',
  '-webkit-max-device-pixel-ratio',
]);

/** A resolution in dots per CSS pixel: `2dppx`, `2x`, `192dpi`, `75.6dpcm`,
 *  or WebKit's device pixel ratio, a number. Null for anything else. */
export function resolutionOf(value: string, ratio: boolean): number | null {
  if (isMathFunction(value)) {
    if (ratio) return mediaNumber(value);
    // a calculation is of resolutions, which `sign()` may have lengths in
    let resolutions = false;
    const dppx = parseMath(value, (token) => {
      const n = resolutionOf(token.replace(/^[+-]/, ''), false);
      if (n === null) return mediaPx(token);
      resolutions = true;
      return token[0] === '-' ? -n : n;
    });
    return resolutions && typeof dppx === 'number' ? Math.max(0, dppx) : null;
  }
  const m = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*(dppx|x|dpi|dpcm)?\s*$/i.exec(
    value,
  );
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  if (ratio) return unit ? null : n;
  if (unit === 'dppx' || unit === 'x') return n;
  if (unit === 'dpi') return n / 96;
  if (unit === 'dpcm') return (n * 2.54) / 96;
  return null;
}

/** The sizes the boolean context asks are not nought, by the lower bound
 *  each sets. */
const BOOLEAN_SIZES: Record<string, Bound> = {
  width: 'min',
  height: 'minHeight',
  'device-width': 'minDevice',
  'device-height': 'minDeviceHeight',
};

/** The features true in the boolean context whatever the viewport: a
 *  ratio, a scheme, an orientation, there is always one. */
const BOOLEAN_TRUE = new Set([
  'aspect-ratio',
  'device-aspect-ratio',
  'orientation',
  'prefers-color-scheme',
]);

/**
 * A media feature as a desktop screen driven by a mouse answers it — the
 * device `<Html>` draws on — for the features that do not depend on the
 * viewport: true or false, or null for a feature nothing knows, or a value
 * its feature does not take, which is unknown (Media Queries 4, 3.2): it
 * holds no more under `not` than without it, so each feature lists every
 * value it takes. `value` is null in the boolean context. The colour is
 * eight bits a component on no palette and no grid. `scripting` is the
 * host's to say, and answered live (`featureTest`).
 */
function desktopFeature(key: string, value: string | null): boolean | null {
  const v = value?.trim().toLowerCase() ?? null;
  const numeric = (feature: string, has: number): boolean | null => {
    const bare = key.replace(/^(min|max)-/, '');
    if (bare !== feature) return null;
    if (v === null) return key === feature ? has !== 0 : null;
    // an integer, or a calculation rounded to one
    let n = Number(v);
    if (!/^[+-]?\d+$/.test(v)) {
      const math = isMathFunction(v) ? parseMathNumberWith(v, mediaPx) : null;
      if (math === null) return null;
      n = Math.floor(math + 0.5);
    }
    if (key.startsWith('min-')) return has >= n;
    if (key.startsWith('max-')) return has <= n;
    return has === n;
  };
  const keyword = (answers: Record<string, boolean>, bool: boolean) =>
    v === null ? bool : Object.hasOwn(answers, v) ? answers[v] : null;
  switch (key) {
    case 'hover':
    case 'any-hover':
      return keyword({ hover: true, none: false }, true);
    case 'pointer':
    case 'any-pointer':
      return keyword({ fine: true, coarse: false, none: false }, true);
    case 'update':
      return keyword({ fast: true, slow: false, none: false }, true);
    case 'overflow-block':
      return keyword({ scroll: true, none: false, paged: false }, true);
    case 'overflow-inline':
      return keyword({ scroll: true, none: false }, true);
    case 'scan':
      return keyword({ interlace: false, progressive: false }, false);
    case 'color-gamut':
      return keyword({ srgb: true, p3: false, rec2020: false }, true);
    case 'dynamic-range':
    case 'video-dynamic-range':
      return keyword({ standard: true, high: false }, true);
    case 'forced-colors':
      return keyword({ none: true, active: false }, false);
    case 'inverted-colors':
      return keyword({ none: true, inverted: false }, false);
    case 'prefers-bold-text':
      return keyword({ 'no-preference': true, bold: false }, false);
    // no controls of the host's are laid over the document
    case 'navigation-controls':
      return keyword({ none: true, 'back-button': false }, false);
    // the window's own state is the host's, and not told here
    case 'display-state':
      return keyword(
        { normal: true, minimized: false, maximized: false, fullscreen: false },
        true,
      );
    case 'resizable':
      return keyword({ true: true, false: false }, true);
    // 0 or 1, and no range
    case 'grid':
      return v !== null && isMathFunction(v)
        ? numeric('grid', 0)
        : keyword({ 0: true, 1: false }, false);
    case 'display-mode':
      return keyword(
        {
          browser: true,
          fullscreen: false,
          standalone: false,
          'minimal-ui': false,
          'picture-in-picture': false,
          'window-controls-overlay': false,
          unframed: false,
          application: false,
        },
        true,
      );
    case '-webkit-transform-3d':
      return keyword({ 1: true, 0: false }, true);
    // in the boolean context, which every posture holds (Device Posture
    // API, 2.3); one with a value is answered live (`featureTest`), and so
    // is a calculation of the viewport segments here, as one segment
    case 'device-posture':
      return keyword({ continuous: true, folded: false }, true);
  }
  return (
    // in the boolean context, which a viewport of at least one segment
    // always holds (CSS Viewport Segments, 4)
    numeric('horizontal-viewport-segments', 1) ??
    numeric('vertical-viewport-segments', 1) ??
    numeric('color', 8) ??
    numeric('monochrome', 0) ??
    numeric('color-index', 0)
  );
}

/**
 * A `(name: value)` media feature: the whole term, its name, and its value
 * read to the parenthesis that closes the feature, or null where the term is
 * no such thing. A value may hold parentheses of its own: MediaWiki's
 * breakpoints are `(max-width: calc(640px - 1px))`, and a value read to the
 * first `)` found no feature there — the term was passed over as though it
 * said nothing, and every narrow-screen rule held at every width.
 */
function mediaFeature(term: string): [string, string, string] | null {
  const m = /^\(\s*(-?[a-z][a-z0-9-]*)\s*:([\s\S]*)\)$/i.exec(term);
  if (!m) return null;
  let depth = 0;
  for (const c of m[2]) {
    if (c === '(') depth += 1;
    else if (c === ')' && --depth < 0) return null;
  }
  const value = m[2].trim();
  return depth === 0 && value ? [term, m[1], value] : null;
}

/** A `@media` width is compared with the viewport in CSS pixels — the
 *  cascade divides the device width by the scale before asking — so the
 *  thresholds parse at scale 1 whatever panel the document lands on. */
const ZERO_UNITS = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 };

/** Whether a condition's bounds in a viewport unit hold: each measured
 *  against this viewport, a media query's `em` being the initial font's. */
function relativeHolds(
  bounds: readonly RelativeBound[],
  width: number,
  height: number,
  deviceWidth: number,
  deviceHeight: number,
): boolean {
  const units = { em: 16, rem: 16, vw: width, vh: height, scale: 1 };
  for (const { bound, value, shift } of bounds) {
    const len = parseLength(value, units);
    if (typeof len !== 'number') return false;
    const at = len + shift;
    const size =
      bound === 'min' || bound === 'max'
        ? width
        : bound === 'minHeight' || bound === 'maxHeight'
          ? height
          : bound === 'minDevice' || bound === 'maxDevice'
            ? deviceWidth
            : deviceHeight;
    if (bound.startsWith('min') ? !(size >= at) : !(size <= at)) return false;
  }
  return true;
}

/** Whether what a reader prefers is among the values a condition names. */
function readerHolds(
  tests: ReaderTests,
  reader: boolean | ReaderPreferences,
): boolean {
  for (const [feature, values] of Object.entries(tests)) {
    const said =
      typeof reader === 'boolean'
        ? 'no-preference'
        : reader[feature as ReaderFeature];
    if (!values.includes(said)) return false;
  }
  return true;
}

/** Whether a rule's `@media` blocks all hold at this viewport width, under
 *  this colour scheme and this preference for motion. */
/** What a display's shape answers media queries with (`mediaMatches`'
 *  `display`): `device-posture`, and the viewport segments a fold cuts
 *  across and down. */
export interface MediaDisplay {
  posture: 'continuous' | 'folded';
  columns: number;
  rows: number;
}

export function mediaMatches(
  media: MediaCondition[][] | null,
  width: number,
  scheme: 'light' | 'dark' = 'light',
  /** The viewport's height in CSS pixels; a test of it holds at no height
   *  where none is given. */
  height = NaN,
  /** The display's scale, device pixels to the CSS pixel. */
  resolution = 1,
  /** What the reader prefers, or only whether the desktop has asked for
   *  less motion: what `prefers-reduced-motion` and the features of
   *  `MediaCondition.reader` are answered from. */
  reader: boolean | ReaderPreferences = false,
  /** Whether the host runs the document's scripts: what `scripting` is
   *  answered from. */
  scripting = false,
  /** The screen's size in CSS pixels, which the `device-` features are
   *  answered from; the viewport's where none is given. */
  screen: { width: number; height: number } | null = null,
  /** The display's shape: its posture and how many segments its folds cut
   *  the viewport into, across and down. A continuous screen in one
   *  segment where none is given, as a frame's document is answered. */
  display: MediaDisplay | null = null,
): boolean {
  if (!media) return true;
  const columns = display?.columns ?? 1;
  const rows = display?.rows ?? 1;
  const posture = display?.posture ?? 'continuous';
  const deviceWidth = screen ? screen.width : width;
  const deviceHeight = screen ? screen.height : height;
  const reducedMotion =
    typeof reader === 'boolean' ? reader : reader.reducedMotion;
  for (const block of media) {
    let any = false;
    for (const c of block) {
      if (c.staticPass !== undefined) {
        if (c.staticPass) any = true;
        continue;
      }
      if (
        (c.min === undefined || width >= c.min) &&
        (c.max === undefined || width <= c.max) &&
        (c.minHeight === undefined || height >= c.minHeight) &&
        (c.maxHeight === undefined || height <= c.maxHeight) &&
        (c.minResolution === undefined || resolution >= c.minResolution) &&
        (c.minAspect === undefined || width >= c.minAspect * height) &&
        (c.maxAspect === undefined || width <= c.maxAspect * height) &&
        (c.maxResolution === undefined || resolution <= c.maxResolution) &&
        (c.minDevice === undefined || deviceWidth >= c.minDevice) &&
        (c.maxDevice === undefined || deviceWidth <= c.maxDevice) &&
        (c.minDeviceHeight === undefined ||
          deviceHeight >= c.minDeviceHeight) &&
        (c.maxDeviceHeight === undefined ||
          deviceHeight <= c.maxDeviceHeight) &&
        (c.minDeviceAspect === undefined ||
          deviceWidth >= c.minDeviceAspect * deviceHeight) &&
        (c.maxDeviceAspect === undefined ||
          deviceWidth <= c.maxDeviceAspect * deviceHeight) &&
        (c.scheme === undefined || c.scheme === scheme) &&
        (c.motion === undefined || (c.motion === 'reduce') === reducedMotion) &&
        (c.reader === undefined || readerHolds(c.reader, reader)) &&
        (c.scripting === undefined ||
          (c.scripting === 'enabled') === scripting) &&
        (c.minColumns === undefined || columns >= c.minColumns) &&
        (c.maxColumns === undefined || columns <= c.maxColumns) &&
        (c.minRows === undefined || rows >= c.minRows) &&
        (c.maxRows === undefined || rows <= c.maxRows) &&
        (c.posture === undefined || c.posture === posture) &&
        (c.relative === undefined ||
          relativeHolds(c.relative, width, height, deviceWidth, deviceHeight))
      ) {
        any = true;
      }
    }
    if (!any) return false;
  }
  return true;
}
