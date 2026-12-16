// <Markdown> — a streaming-friendly GFM renderer with selection, built the
// way this package builds everything: composition over public host
// elements, plus one registered element of its own.
//
// **Why not ntk's MarkdownView / HtmlView** (both deprecated): they render
// a whole document as one opaque widget, which forecloses the two things
// this component exists for — cross-block text selection (their layout
// items are unreachable) and per-block streaming updates (any edit relaid
// the whole document). **Why not Streamdown** (evaluated first): its
// pipeline is remark → rehype → DOM with Tailwind classes — an HTML pass
// and a DOM renderer, neither of which exists here. What was worth taking
// was taken: its `remend` package's unterminated-markdown behaviour is
// implemented natively by `src/internal/markdown/parse.ts`, as parser
// tolerance rather than a repair pre-pass (one pass instead of
// repair-then-reparse). The parser is shared with `<RichTextEditor>`, which
// reads and writes the same markdown this renders.
//
// So: `parse.ts` → AST → this file renders `<box>` structure with one
// `<richtext>` per run of inline text, inside one `selectable` root. During
// streaming, every top-level block whose raw source did not change renders
// from a cache keyed on that raw text, so appending to the tail re-renders
// the tail alone.
//
// **What the selection costs this file: nothing.** react-x11#291 made it a
// core service, so a drag across blocks, the word and block granularities,
// Ctrl+A, Ctrl+C and PRIMARY all arrive with the `selectable` prop on the
// root. What a copy assembles comes from the *layout* — two blocks sharing
// a band of pixels are joined with a tab, one below the last with a newline
// — which is what a table's cells and rows already are on screen, so the
// separator plumbing this renderer used to thread through every cell and
// list line is gone. What is left to say is which parts are not text a
// reader wants: the list markers, with `selectable={false}`.
//
// **MDX (planned, not implemented):** the AST reserves a `component` node
// and the renderer keeps a components-map seam; because a document here is
// ordinary React composition — not a painted widget — interleaving user
// components is structurally possible, in streaming mode too (a pending
// component tag is just one more held-back tail). The parser is the only
// part that would grow. A user component's text joins the selection by
// answering the four accessors in core's docs/extending.md, with nothing to
// register.
import React from 'react';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { Icon, useApp, useTheme } from 'react-x11';
import type { DrawnNode, MouseEvent as X11MouseEvent } from 'react-x11';
import { tint } from 'react-x11/style';
import type { Style } from 'react-x11/style';

import type {
  BlockNode,
  ComponentBlock,
  Document,
  InlineNode,
  ListBlock,
  TableBlock,
} from '../internal/markdown/ast.js';
import {
  matchLink,
  registerRichText,
  RICHTEXT_ELEMENT,
  useLinks,
  useSelectionMenu,
} from '../richtext/index.js';
import type { LinkKinds, RichTextProps, TextRun } from '../richtext/index.js';
import {
  codeBlockLook,
  CodeBlockRunCache,
  codeBlockStyle,
  codeTextStyle,
} from '../codeblock/index.js';
import type { CodeBlockLook } from '../codeblock/index.js';
import type { Language } from '../code-language/index.js';

import { parse } from '../internal/markdown/parse.js';
import { evaluator, resolveExpressions } from './expressions.js';
import type { Evaluate } from './expressions.js';
import { SPREAD_PREFIX } from '../internal/markdown/ast.js';
import { runsOf, plainTextOf } from './spans.js';
import type { InlineStyles } from './spans.js';
import { hx } from './hx.js';
import { CodeLines } from '../internal/codelines.js';
import { useFontPrewarm } from '../internal/prewarm.js';

export type {
  AttributeValue,
  BlockNode,
  ComponentBlock,
  ComponentInline,
  ExpressionInline,
  InlineNode,
  Document as MarkdownDocument,
  ParseOptions,
} from '../internal/markdown/ast.js';
export { SPREAD_PREFIX } from '../internal/markdown/ast.js';
export { CARD_OPEN_DELAY, linkKind } from '../richtext/index.js';
export type {
  InlineBox,
  InlineDrawing,
  LinkCardContext,
  LinkInfo,
  LinkKind,
  LinkKinds,
  LinkLook,
} from '../richtext/index.js';
export { scanTag } from '../internal/markdown/tags.js';
export type { ScannedTag, ScanResult } from '../internal/markdown/tags.js';
// `parseMarkdown` is the name the barrel exports it under, where `parse`
// alone says nothing; both names are one function here, so an import
// written against either entry point works against the other.
export {
  parse,
  parse as parseMarkdown,
  parseInline,
} from '../internal/markdown/parse.js';

const h = React.createElement;

// Registration is a shared-module function so `<Code>` can render the same
// element — but the call sits here, at this component's module scope, so
// the tree-shaking contract ("a component registers its element in its own
// index.ts") keeps holding.
registerRichText();

// --- props -----------------------------------------------------------------

/** What a fence renderer is handed — see `MarkdownProps.fences`. */
export interface FenceInfo {
  /** The fence's info string, lowercased — the key it was looked up by. */
  lang: string;
  /** The fence's content, as it stands. */
  text: string;
  /** True while this fence is the live tail of a streaming document —
   *  its `text` is still growing. */
  partial: boolean;
}

/** Body text's line height by default, as a multiple of the font's own
 *  line: the font's own is dense for reading paragraphs. */
const BODY_LINE_HEIGHT = 1.4;

/** `<Markdown styles>`: a style per part, over the part's own. Text styles
 *  (`paragraph`, `heading`) style the text block: its `lineHeight`, its
 *  margins and alignment — not its runs' size or colour, which the font
 *  props and the theme set. */
export interface MarkdownStyles {
  paragraph?: Style;
  heading?: Style;
  /** The quote's box: its rule, its indent. */
  quote?: Style;
  /** A fence's box: its fill, padding, radius, border. */
  code?: Style;
  /** A link's hover card: its fill, border, padding, width — see
   *  `MarkdownProps.links`. */
  card?: Style;
}

export interface MarkdownProps {
  /** The markdown text. Append to it as chunks stream in. */
  source: string;
  /**
   * Whether more source may still arrive (default true). While true, the
   * live tail is rendered friendly: unclosed emphasis/code close
   * implicitly, half-arrived constructs are hidden or held. Set false when
   * the stream ends, and the tail is re-read under final-document rules.
   */
  partial?: boolean;
  /** Mouse selection, Ctrl+A / Ctrl+C, PRIMARY. Default true. */
  selectable?: boolean;
  /**
   * A link was activated. Absent means clicks do nothing — this component
   * never navigates by itself. Images render as their alt text linked to
   * the image source, so they arrive here too.
   */
  onLink?: (href: string, ev: X11MouseEvent<DrawnNode>) => void;
  /**
   * Kinds of link this document knows: hrefs that name a thing — a pull
   * request, another session — and what a click on one does and what card
   * a resting pointer opens over it, showing the thing as it is now.
   *
   * ```tsx
   * const pullRequest = linkKind({
   *   match: (href) => PR_URL.exec(href),
   *   card: (m) => <PullRequestCard repo={m[1]} number={Number(m[2])} />,
   * });
   * <Markdown source={reply} links={[pullRequest]} onLink={openUrl} />
   * ```
   *
   * A link stays an ordinary markdown link — `[#1476](https://…/pull/1476)`
   * — so the document reads and works anywhere else, and holds which thing
   * it means and never its state. The kinds are tried in order and the
   * first that matches has the link; one without `activate` leaves the
   * click to `onLink`. Give the list a stable identity.
   */
  links?: LinkKinds;
  /** Base text style. Defaults: the theme's `fontSize` (14) and
   *  `fontFamily`. */
  fontSize?: number;
  fontFamily?: string;
  /** Body text's line height — paragraphs, list items, quotes, table cells
   *  — as a multiple of the font's own line, as a `<text>`'s `lineHeight`
   *  is. Default 1.4; 1 is the font's own. Headings
   *  keep the font's own unless `styles.heading` says otherwise. */
  lineHeight?: number;
  /** Fenced code's size. Default: 0.9 × `fontSize`, as `<Code>`'s. */
  codeFontSize?: number;
  /** Fenced code's line height, a multiple of the mono font's own line.
   *  Default 1.4, as `<Code>`'s. */
  codeLineHeight?: number;
  /** Style over the parts of the document, merged over each part's own:
   *  margins, colours, a `lineHeight`. Give it a stable identity — a new
   *  object per render defeats the block cache, as a new `fences` map does. */
  styles?: MarkdownStyles;
  /** Code font, inline and fenced. Default: the theme's `monoFamily`. */
  monoFamily?: string;
  /** Selection band fill. Default: theme accent at 35% opacity. */
  selectionColor?: string;
  /** Syntax colouring in fenced code. Default true. */
  highlight?: boolean;
  /**
   * A `Language` for a fence tag the built-in tokenizers do not cover —
   * js/ts/jsx/tsx, json, shell, sql and glsl are built in, and this is where
   * everything else comes from. `hljsLanguage` is the ready-made one:
   *
   * ```tsx
   * import hljs from 'highlight.js/lib/common';
   * <Markdown resolveLanguage={(tag) => hljsLanguage({ hljs, name: tag })} />
   * ```
   *
   * A tag it does not know is `null`, and the fence paints plain. Give it a
   * stable identity — a new closure per render defeats the block cache, the
   * same way a new `fences` map does.
   */
  resolveLanguage?: (tag: string) => Language | null;
  /**
   * Custom renderers for fenced blocks, keyed by the fence's language
   * (lowercased). A fence whose language has an entry renders through it
   * instead of as a code block — how a ```math fence becomes a `<Formula>`
   * — and the seam is a map so this component never imports the components
   * it hosts. Streaming keeps working: the live tail's fence re-renders as
   * its text grows, with `partial` true until the document ends. The
   * renderer's text joins the document's selection if what it returns
   * answers core's text accessors (docs/extending.md); it is handed a
   * keyed slot, so it does not need a `key` of its own. Give the map a
   * stable identity — a new object per render defeats the block cache.
   */
  fences?: Record<string, (fence: FenceInfo) => ReactNode>;
  /**
   * Components a document may name — the MDX gate (docs/prd-mdx.md).
   *
   * A tag is a component **iff its name is a key here**: there is no
   * capitalisation rule and no HTML fallback, so `<Chart/>` in a document
   * with no `Chart` key is the literal text it has always been, and a
   * document that never passes this prop parses exactly as it did before
   * the feature existed.
   *
   * ```tsx
   * <Markdown source={doc} components={{ Chart, Callout }} />
   * ```
   *
   * A dotted name resolves flat first (`components['Card.Header']`), then by
   * walking (`components.Card.Header`), so compound components work.
   *
   * **Nothing is evaluated.** An attribute is a string, `true` for a bare
   * name, or the `JSON.parse` of a `{…}`; a brace that is not JSON makes the
   * tag unreadable and it stays text. That is what makes this safe to point
   * at a document you did not write — which, for this component, is the
   * usual case.
   *
   * Block position only: a tag on its own line(s) is a component, and one in
   * the middle of a sentence is still text. See `ComponentInline` in
   * src/internal/markdown/ast.ts.
   *
   * Give the map a stable identity — a new object per render defeats the
   * block cache, the same way a new `fences` map does.
   */
  components?: Record<string, ComponentType<Record<string, unknown>>>;
  /**
   * Bindings that `{…}` in this document may read — and, by passing it, the
   * statement that this document may **run code**.
   *
   * ```tsx
   * <Markdown source={doc} components={{ Chart }} scope={{ quarters }} />
   * ```
   *
   * With it, an attribute `{…}` that is not JSON is compiled instead of
   * making the tag text, `{...spread}` works, and `{count}` in the middle of
   * a paragraph renders the value. Without it none of those exist and
   * nothing is ever compiled.
   *
   * **There is no sandbox.** Expressions run through `new Function`, in this
   * process, with this process's authority. `components` decides what a
   * document may *reach*; this decides whether it may *compute* — so do not
   * pass it alongside a document you did not write, which for this component
   * usually means anything a model produced.
   *
   * An expression that throws, or does not compile, renders as nothing and
   * warns once. A value that is not a primitive renders as nothing in prose:
   * there is nowhere in a line of text to put an element.
   *
   * Stable identity, as with `components` — the keys are read once, and a new
   * object per render re-parses the document.
   */
  scope?: Record<string, unknown>;
  /** The root `<box>`'s style — width, padding, margins, `overflow`. */
  style?: Style | Style[];
  'data-testname'?: string;
}

// --- derived look ----------------------------------------------------------

interface Look {
  inline: InlineStyles;
  dim: string;
  border: string;
  headerBg: string;
  headingScales: number[];
  blockGap: number;
  /** Fenced code: shared with `<Code>`, so the two agree in one window. */
  code: CodeBlockLook;
  /** Body text's line height, merged into its `<richtext>` styles. */
  body: Style;
  styles: MarkdownStyles;
  highlight: boolean;
  /** The cursor over a link that a click follows; undefined where none
   *  does. */
  linkCursor: string | undefined;
  /** Cache epoch: two equal keys derive identical elements. */
  key: string;
}

function deriveLook(
  theme: Record<string, unknown>,
  props: MarkdownProps,
  follows: boolean,
): Look {
  const text = String(theme.text ?? '#2d3436');
  const dim = String(theme.textMuted ?? '#7f8c8d');
  const accent = String(theme.accent ?? '#2980b9');
  const border = String(theme.border ?? '#b2bec3');
  const background = String(theme.background ?? 'white');
  const size = props.fontSize ?? Number(theme.fontSize ?? 14);
  // the theme's two faces, as a `<text>` beside the document takes them
  const family = props.fontFamily ?? String(theme.fontFamily ?? 'sans-serif');
  const monoFamily =
    props.monoFamily ?? String(theme.monoFamily ?? 'monospace');
  const highlight = props.highlight !== false;
  const inline: InlineStyles = {
    family,
    monoFamily,
    size,
    color: text,
    linkColor: accent,
    codeColor: text,
    codeBg: tint(text, 0.08),
  };
  return {
    inline,
    dim,
    border,
    headerBg: tint(text, 0.05),
    headingScales: [1.75, 1.4, 1.2, 1.05, 0.95, 0.85],
    blockGap: Math.round(size * 0.7),
    code: codeBlockLook(theme, {
      baseSize: size,
      monoFamily,
      fontSize: props.codeFontSize,
      lineHeight: props.codeLineHeight,
    }),
    body: { lineHeight: props.lineHeight ?? BODY_LINE_HEIGHT },
    styles: props.styles ?? {},
    highlight,
    linkCursor: follows ? 'pointer' : undefined,
    key: [
      follows ? 'p' : '-',
      text,
      dim,
      accent,
      border,
      background,
      size,
      family,
      monoFamily,
      highlight,
      props.lineHeight,
      props.codeFontSize,
      props.codeLineHeight,
      props.styles ? JSON.stringify(props.styles) : '',
    ].join('|'),
  };
}

// --- components ------------------------------------------------------------

/**
 * The component a tag names, or undefined. Flat key first, so a map can spell
 * a dotted name literally, then the walk, so `Card.Header` finds the property
 * hanging off `Card`.
 */
function resolveComponent(
  map: MarkdownProps['components'],
  name: string,
): ComponentType<Record<string, unknown>> | undefined {
  if (!map) return undefined;
  const flat = map[name];
  if (flat) return flat;
  if (!name.includes('.')) return undefined;
  let cur: unknown = map;
  for (const part of name.split('.')) {
    if (cur == null || (typeof cur !== 'object' && typeof cur !== 'function')) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur == null
    ? undefined
    : (cur as ComponentType<Record<string, unknown>>);
}

// --- rendering -------------------------------------------------------------

interface RenderCtx {
  look: Look;
  /** `app.fonts`, when real — table column sizing measures through it. */
  fonts: FontsMeasureLike | null;
  fences?: MarkdownProps['fences'];
  resolveLanguage?: MarkdownProps['resolveLanguage'];
  components?: MarkdownProps['components'];
  /** Present exactly when `scope` was given — the rung that compiles. */
  evaluate?: Evaluate;
  /** True while rendering the live tail block of a streaming document. */
  live?: boolean;
  /** `MarkdownProps.links`, which draw the links they have a look for. */
  links?: LinkKinds;
  /** What the watched links in this block were at — a table keeps its
   *  measured cells only while it holds. */
  linkSig?: string;
}

interface FontsMeasureLike {
  layout(
    content: TextRun[] | string,
    style: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): {
    width: number;
    lines?: readonly { height: number; ascent: number }[];
  };
}

function richtext(
  key: string | number,
  runs: TextRun[],
  style?: Style,
  linkCursor?: string,
  wrap = true,
): ReactElement {
  const props: RichTextProps & { key?: string | number } = { runs };
  if (!wrap) props.wrap = false;
  if (style) props.style = style;
  if (linkCursor) props.linkCursor = linkCursor;
  return h(RICHTEXT_ELEMENT, { ...props, key } as Record<string, unknown>);
}

function inlineStyles(
  ctx: RenderCtx,
  over: Partial<InlineStyles>,
): InlineStyles {
  return { ...ctx.look.inline, ...over };
}

function renderBlocks(blocks: BlockNode[], ctx: RenderCtx): ReactNode[] {
  return blocks.map((b, i) =>
    renderBlock(b, ctx, i, i === 0, i === blocks.length - 1),
  );
}

function renderBlock(
  block: BlockNode,
  ctx: RenderCtx,
  key: number,
  first = key === 0,
  last = false,
): ReactNode {
  const look = ctx.look;
  switch (block.type) {
    case 'paragraph':
      return richtext(
        key,
        runsOf(block.children, look.inline, ctx.links),
        { ...look.body, ...look.styles.paragraph },
        look.linkCursor,
      );

    case 'heading': {
      const scale = look.headingScales[block.depth - 1] ?? 1;
      const s = inlineStyles(ctx, {
        size: Math.round(look.inline.size * scale),
        weight: 700,
      });
      return richtext(
        key,
        runsOf(block.children, s, ctx.links),
        {
          marginTop: first ? 0 : Math.round(look.blockGap * 0.6),
          ...look.styles.heading,
        },
        look.linkCursor,
      );
    }

    case 'code':
      return renderCode(block.text, block.lang, ctx, key, first, last);

    case 'quote': {
      const quoted: RenderCtx = {
        ...ctx,
        look: {
          ...look,
          inline: { ...look.inline, color: look.dim, codeColor: look.dim },
        },
      };
      return hx(
        'box',
        {
          key,
          style: {
            ...STYLES.column,
            gap: look.blockGap,
            borderLeftWidth: 3,
            borderLeftColor: look.border,
            paddingLeft: 10,
            ...look.styles.quote,
          },
        },
        ...renderBlocks(block.children, quoted),
      );
    }

    case 'list':
      return renderList(block, ctx, key);

    case 'rule':
      return hx('box', {
        key,
        style: {
          height: 1,
          backgroundColor: look.border,
          marginTop: 2,
          marginBottom: 2,
        },
      });

    case 'table':
      return renderTable(block, ctx, key);

    case 'component':
      return renderComponent(block, ctx, key);
  }
}

/**
 * A component block. The node only exists because the parser was told this
 * name resolves, so the lookup here agrees by construction — the `undefined`
 * branch is for the window between a `components` prop changing and the
 * re-parse that follows it.
 *
 * Children arrive as a laid-out column of blocks, so a component places one
 * child and does not have to know what markdown is.
 */
function renderComponent(
  block: ComponentBlock,
  ctx: RenderCtx,
  key: number,
): ReactNode {
  const Component = resolveComponent(ctx.components, block.name);
  if (!Component) return null;
  const props: Record<string, unknown> = {};
  // Insertion order is the order they were written, which is what decides
  // whether a spread overrides a named attribute or the other way round.
  for (const [name, value] of Object.entries(block.attributes)) {
    if (name.startsWith(SPREAD_PREFIX)) {
      const spread =
        value.kind === 'expression' ? ctx.evaluate?.(value.src) : undefined;
      if (spread && typeof spread === 'object') Object.assign(props, spread);
      continue;
    }
    props[name] =
      value.kind === 'literal' ? value.value : ctx.evaluate?.(value.src);
  }
  const children =
    block.children.length === 0
      ? undefined
      : hx(
          'box',
          {
            style: {
              flexDirection: 'column',
              gap: ctx.look.blockGap,
              alignItems: 'stretch',
            },
          },
          renderBlocks(block.children, ctx),
        );
  return h(React.Fragment, { key }, h(Component, props, children));
}

function renderCode(
  text: string,
  lang: string,
  ctx: RenderCtx,
  key: number,
  first: boolean,
  last: boolean,
): ReactNode {
  const custom = ctx.fences?.[lang];
  if (custom) {
    // the fragment carries the key, so a renderer returns bare elements —
    // the same courtesy `<Tree>`'s render seams extend
    return h(
      React.Fragment,
      { key },
      custom({ lang, text, partial: ctx.live === true }),
    );
  }
  return h(CodeFence, {
    key,
    text,
    lang,
    look: ctx.look.code,
    style: fenceStyle(ctx.look, first, last),
    highlight: ctx.look.highlight,
    resolveLanguage: ctx.resolveLanguage,
  });
}

/**
 * A fence's margins: the code's own spacing above and below it, less the gap
 * the document's column already puts between blocks — and none at either end
 * of the document, where there is nothing to space it from.
 */
function fenceStyle(look: Look, first: boolean, last: boolean): Style {
  const extra = Math.max(0, look.code.spacing - look.blockGap);
  return {
    marginTop: first ? 0 : extra,
    marginBottom: last ? 0 : extra,
    ...look.styles.code,
  };
}

interface CodeFenceProps {
  text: string;
  lang: string;
  look: CodeBlockLook;
  style?: Style;
  highlight: boolean;
  resolveLanguage?: MarkdownProps['resolveLanguage'];
}

/**
 * A fenced block of code. A component rather than a render function so
 * that it keeps a tokenizer between renders (`CodeBlockRunCache`): a fence
 * being streamed is tokenized again from the line that changed, where it
 * was tokenized whole for every token a model wrote.
 */
function CodeFence(props: CodeFenceProps): ReactElement {
  const { text, lang, look, style, highlight, resolveLanguage } = props;
  const cache = React.useRef<CodeBlockRunCache | null>(null);
  cache.current ??= new CodeBlockRunCache();
  React.useEffect(() => () => cache.current?.dispose(), []);
  const runs = cache.current.runs(text, look, {
    lang,
    highlight,
    ...(resolveLanguage ? { resolveLanguage } : null),
  });
  // The block scrolls horizontally rather than wrapping — code is code.
  return hx(
    'box',
    {
      style: {
        ...codeBlockStyle(look),
        overflow: 'scroll',
        flexDirection: 'column',
        ...style,
      },
    },
    // in blocks of lines, so a fence that streams lays out the block its
    // new lines land in (`../internal/codelines.ts`)
    h(CodeLines, {
      runs,
      style: codeTextStyle(look, false),
      wrap: false,
    }),
  );
}

/** The font's own line at the body text's face and size: its height and
 *  ascent, as the text engine sets them. A guess where there is no engine. */
function fontLine(
  ctx: RenderCtx,
  inline: InlineStyles,
): { height: number; ascent: number } {
  const line = ctx.fonts?.layout('Hx', {
    family: inline.family,
    size: inline.size,
  }).lines?.[0];
  return line && line.height > 0
    ? { height: line.height, ascent: line.ascent }
    : { height: inline.size * 1.2, ascent: inline.size * 0.95 };
}

function renderList(list: ListBlock, ctx: RenderCtx, key: number): ReactNode {
  const look = ctx.look;
  const gap = list.tight ? Math.round(look.blockGap * 0.25) : look.blockGap;
  const markerWidth = list.ordered
    ? Math.max(String(list.start + list.items.length - 1).length, 1) *
        Math.ceil(look.inline.size * 0.62) +
      10
    : Math.round(look.inline.size * 1.15);
  // The bullet or the number is chrome, not text: `selectable={false}` keeps
  // it out of what a drag across the list lights up *and* out of what the
  // drag copies. CSS spells this `user-select: none`.
  const markerStyle: Style = { ...STYLES.markerBox, width: markerWidth };
  const items = list.items.map((item, i) => {
    let marker: ReactNode;
    if (item.checked !== null) {
      // As big as the text's lower case and a little more — 12px at the
      // default 14 — and centred on the letters of the first line: on its
      // baseline, less about a third of an em. A numeric `lineHeight`
      // multiplies the font's own line, ascent and descent, and the leading
      // it adds is shared above and below the letters.
      const size = look.inline.size;
      const box = Math.max(10, Math.round(size * 0.86));
      const font = fontLine(ctx, look.inline);
      const line = font.height * Number(look.body.lineHeight);
      const baseline = (line - font.height) / 2 + font.ascent;
      marker = hx(
        'box',
        { selectable: false, style: markerStyle },
        h(
          'box',
          {
            style: {
              width: box,
              height: box,
              borderWidth: 1,
              borderColor: item.checked ? look.inline.linkColor : look.border,
              borderRadius: Math.round(box / 4),
              backgroundColor: item.checked ? look.inline.linkColor : undefined,
              alignItems: 'center',
              justifyContent: 'center',
              marginTop: Math.max(
                0,
                Math.round(baseline - size * 0.3 - box / 2),
              ),
            },
          },
          item.checked
            ? h(Icon, { name: 'check', size: box - 2, color: 'white' })
            : null,
        ),
      );
    } else {
      // the text itself, sized as the column the box around it used to be:
      // a list is a few boxes per item, and at 600 KB there were 1,582 of
      // these for yoga to lay out and absolutize on every width change
      marker = hx(
        'text',
        {
          selectable: false,
          style: {
            flexShrink: 0,
            width: markerWidth,
            color: look.dim,
            fontSize: look.inline.size,
            fontFamily: look.inline.family,
            // on the item's first line, which `lineHeight` makes taller
            ...look.body,
          },
        },
        list.ordered ? `${list.start + i}.` : '•',
      );
    }
    const only = item.children.length === 1 ? item.children[0] : undefined;
    return hx(
      'box',
      { key: i, style: STYLES.itemRow },
      marker,
      // An item that is one paragraph — nearly every item — is the
      // paragraph, taking the rest of the row; the column is for an item of
      // several blocks, which needs the gap between them.
      only?.type === 'paragraph'
        ? richtext(
            0,
            runsOf(only.children, look.inline, ctx.links),
            { ...STYLES.itemText, ...look.body },
            look.linkCursor,
          )
        : hx(
            'box',
            {
              style: {
                ...STYLES.column,
                gap: Math.round(look.blockGap * 0.4),
                flexGrow: 1,
                flexShrink: 1,
              },
            },
            ...renderBlocks(item.children, ctx),
          ),
    );
  });
  return hx('box', { key, style: { ...STYLES.column, gap } }, ...items);
}

function renderTable(
  table: TableBlock,
  ctx: RenderCtx,
  key: number,
): ReactNode {
  return h(MarkdownTable, {
    key,
    table,
    look: ctx.look,
    fonts: ctx.fonts,
    links: ctx.links,
    linkSig: ctx.linkSig ?? '',
  });
}

interface MarkdownTableProps {
  table: TableBlock;
  look: Look;
  fonts: FontsMeasureLike | null;
  links: LinkKinds | undefined;
  linkSig: string;
}

/** What a table keeps between renders. */
interface TableKept {
  look: Look;
  fonts: FontsMeasureLike | null;
  /** The link kinds and the watched links' versions the cells were
   *  measured with: a kind's label is text the cell's width is of. */
  links: LinkKinds | undefined;
  linkSig: string;
  /** Each cell's measured width, by what the cell holds. */
  widthOf: Map<string, number>;
  /** The column widths the rows were built at. */
  widths: string;
  /** Each row's element, by where it is and what it holds. */
  rows: Map<string, ReactElement>;
}

/**
 * A table. A component rather than a render function so that it keeps its
 * rows between renders: a table that streams is a block whose source
 * changes with every row, and it was measured cell by cell and rebuilt row
 * by row for each — 115 ms a row at 800 rows, laying every row out again.
 * Now a cell is measured once for what it holds, and a row keeps its
 * element while it holds the same cells at the same column widths.
 */
function MarkdownTable(props: MarkdownTableProps): ReactElement {
  const { table, look, fonts, links, linkSig } = props;
  const size = look.inline.size;
  const padX = Math.round(size * 0.6);
  const padY = Math.round(size * 0.35);
  const cols = table.align.length;

  const keptRef = React.useRef<TableKept | null>(null);
  if (
    !keptRef.current ||
    keptRef.current.look !== look ||
    keptRef.current.fonts !== fonts ||
    keptRef.current.links !== links ||
    keptRef.current.linkSig !== linkSig
  ) {
    keptRef.current = {
      look,
      fonts,
      links,
      linkSig,
      widthOf: new Map(),
      widths: '',
      rows: new Map(),
    };
  }
  const kept = keptRef.current;

  // Column widths: max-content per column, measured through the app's font
  // manager, capped so one long cell cannot starve the rest. Without a
  // font manager (the mock backend) an even fallback keeps the shape.
  const widths: number[] = new Array<number>(cols).fill(0);
  const headStyles: InlineStyles = { ...look.inline, weight: 700 };
  const widthOf = new Map<string, number>();
  const measure = (
    cells: InlineNode[][],
    s: InlineStyles,
    head: boolean,
  ): string[] => {
    const keys: string[] = [];
    for (let c = 0; c < cols; c += 1) {
      const cellKey = `${head ? 'h' : 'b'}${JSON.stringify(cells[c])}`;
      keys.push(cellKey);
      let w = widthOf.get(cellKey) ?? kept.widthOf.get(cellKey);
      if (w === undefined) {
        if (fonts) {
          w = fonts.layout(runsOf(cells[c], s, links), {
            family: s.family,
            size: s.size,
          }).width;
        } else {
          w = plainTextOf(cells[c]).length * size * 0.55;
        }
      }
      widthOf.set(cellKey, w);
      widths[c] = Math.max(widths[c], Math.min(Math.ceil(w), size * 26));
    }
    return keys;
  };
  const headKeys = measure(table.header, headStyles, true);
  const rowKeys = table.rows.map((row) => measure(row, look.inline, false));
  kept.widthOf = widthOf;
  for (let c = 0; c < cols; c += 1)
    widths[c] = Math.max(widths[c] + padX * 2 + 2, size * 2.5);
  // a column that grew is every row laid out again
  const widthsKey = `${widths.join(',')}|${table.align.join(',')}`;
  if (widthsKey !== kept.widths) {
    kept.widths = widthsKey;
    kept.rows = new Map();
  }

  // Nothing here says "these are cells and those are rows": a copy reads the
  // boxes below, where two cells share a band of pixels and the next row
  // starts under them, and joins them with tabs and newlines accordingly.
  const renderRow = (
    cells: InlineNode[][],
    s: InlineStyles,
    rowKey: string | number,
    bg?: string,
    divided?: boolean,
  ): ReactElement =>
    hx(
      'box',
      {
        key: rowKey,
        style: {
          flexDirection: 'row',
          backgroundColor: bg,
          borderTopWidth: divided ? 1 : undefined,
          borderTopColor: divided ? look.border : undefined,
        },
      },
      // A cell is its text. The padding it needs is a margin: the cell has
      // no background or border of its own — the row paints both — so the
      // space around the text looks the same either way, and there is no
      // box per cell for yoga to lay out.
      ...cells.map((cell, c) =>
        richtext(
          c,
          runsOf(cell, s, links),
          {
            textAlign: table.align[c] ?? undefined,
            width: widths[c] - padX * 2,
            marginLeft: padX,
            marginRight: padX,
            marginTop: padY,
            marginBottom: padY,
            ...look.body,
          },
          look.linkCursor,
        ),
      ),
    );

  const rows = new Map<string, ReactElement>();
  const row = (
    id: string,
    cellKeys: string[],
    make: () => ReactElement,
  ): ReactElement => {
    const rowKey = `${id}|${cellKeys.join('|')}`;
    const element = kept.rows.get(rowKey) ?? make();
    rows.set(rowKey, element);
    return element;
  };
  const children: ReactElement[] = [];
  children.push(
    row('h', headKeys, () =>
      renderRow(table.header, headStyles, 'h', look.headerBg),
    ),
  );
  table.rows.forEach((cells, r) => {
    children.push(
      row(String(r), rowKeys[r]!, () =>
        renderRow(cells, look.inline, r, undefined, true),
      ),
    );
  });
  kept.rows = rows;

  // A wide table scrolls inside its own viewport instead of forcing the
  // document wider (the root stays vertical-only).
  return hx(
    'box',
    { style: { overflow: 'scroll', flexDirection: 'column' } },
    hx(
      'box',
      {
        style: {
          ...STYLES.column,
          borderWidth: 1,
          borderColor: look.border,
          borderRadius: 6,
          alignSelf: 'flex-start',
        },
      },
      ...children,
    ),
  );
}

const STYLES = {
  column: { flexDirection: 'column' },
  itemRow: { flexDirection: 'row' },
  itemText: { flexGrow: 1, flexShrink: 1 },
  markerBox: { flexDirection: 'row', flexShrink: 0 },
} as const satisfies Record<string, Style>;

// --- the component ---------------------------------------------------------

/** What the last render made for one top-level block. */
interface RenderedBlock {
  raw: string;
  live: boolean;
  first: boolean;
  /** Last in the document: a fence there takes no space below it. */
  last: boolean;
  key: number;
  element: ReactNode;
  /** The links in the block a kind watches, and the versions they were
   *  drawn at: a change to one draws the block again. */
  watched?: string[];
  sig?: string;
}

/** The hrefs in a block that a kind with `watch` has, each once: the
 *  links whose state the block's drawing depends on. The tree is walked as
 *  plain data, so every block shape — a list, a quote, a table's cells —
 *  is reached without a case of its own. */
function watchedIn(
  block: BlockNode,
  kinds: LinkKinds | undefined,
): string[] | undefined {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const v of value) walk(v);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const node = value as { type?: unknown; href?: unknown };
    if (node.type === 'link' && typeof node.href === 'string') {
      if (matchLink(kinds, node.href)?.kind.watch) found.add(node.href);
    }
    for (const v of Object.values(value)) {
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(block);
  return found.size ? [...found] : undefined;
}

interface BlockCache {
  epoch: string;
  blocks: RenderedBlock[];
  /** a key no block has had */
  next: number;
}

/**
 * A markdown document. Feed it a growing `source` while `partial` and it
 * renders each chunk as it arrives without flashing raw syntax; text is
 * selectable across every block — mouse (double/triple click for
 * word/block), Ctrl+A, Ctrl+C, and X11 PRIMARY on release.
 *
 * ```jsx
 * <box style={{ overflow: 'scroll', flexGrow: 1 }}>
 *   <Markdown source={streamed} partial={stillStreaming}
 *             onLink={(href) => openInBrowser(href)} />
 * </box>
 * ```
 */
export function Markdown(props: MarkdownProps): ReactElement {
  const { source, partial = true, selectable = true, onLink, style } = props;
  // `Theme` is an interface, so it has no implicit index signature — the
  // same widening `hx.ts` documents for the `theme` prop.
  const theme = useTheme() as unknown as Record<string, unknown>;
  const app = useApp() as { fonts?: FontsMeasureLike } | null;

  // Whether a click on a link does something, which is what shows the
  // pointer over one. `links` asks only whether a kind activates.
  const kinds = props.links;
  const follows =
    !!onLink || !!kinds?.some((k) => typeof k.activate === 'function');
  const look = React.useMemo(
    () => deriveLook(theme, props, follows),
    [
      follows,
      theme,
      props.fontSize,
      props.fontFamily,
      props.monoFamily,
      props.highlight,
      props.lineHeight,
      props.codeFontSize,
      props.codeLineHeight,
      props.styles,
    ],
  );
  // a document with code in it sets that code in the mono family, and its
  // render is the head start (a fence or a code span needs a backtick or a
  // tilde fence; an indented block is rare enough to find its own way)
  useFontPrewarm(
    source.includes('`') || source.includes('~~~')
      ? look.inline.monoFamily
      : null,
  );

  const links = useLinks({
    ...(onLink ? { onLink } : null),
    ...(kinds ? { kinds } : null),
    ...(props.styles?.card ? { cardStyle: props.styles.card } : null),
  });
  const menu = useSelectionMenu(selectable);

  // Links a kind watches: each href the document links to is listened to
  // once, and a change bumps its version, which every cached block holding
  // it compares, so those blocks alone are drawn again.
  const watching = !!kinds?.some((k) => typeof k.watch === 'function');
  const linkVersions = React.useRef(new Map<string, number>());
  const [, redraw] = React.useState(0);
  const listening = React.useRef<{
    kinds: LinkKinds | undefined;
    stops: Map<string, () => void>;
  }>({ kinds, stops: new Map() });

  // The gate the parser asks. Memoised on the map's identity so that a
  // stable `components` prop keeps one function, and the parse memo below
  // does not re-read the whole document on every render.
  const componentMap = props.components;
  const isComponent = React.useMemo(
    () =>
      componentMap
        ? (name: string) => resolveComponent(componentMap, name) !== undefined
        : undefined,
    [componentMap],
  );

  // `scope` is both the gate and the bindings: giving one turns expression
  // parsing on, and is where the compiled functions get their arguments.
  const scope = props.scope;
  const evaluate = React.useMemo(
    () => (scope ? evaluator(scope) : undefined),
    [scope],
  );

  // The last parse, which the next one resumes from: an edit or a streamed
  // chunk reads the blocks around the change, and a 600 KB document is not
  // read again whole for one paragraph (ParseOptions.previous). Only ever a
  // hint — a parse resumed from it answers what a parse from scratch would.
  const lastParse = React.useRef<Document | null>(null);
  const doc: Document = React.useMemo(() => {
    const parsed = parse(source, {
      partial,
      ...(isComponent ? { isComponent } : null),
      ...(evaluate ? { expressions: true } : null),
      ...(lastParse.current ? { previous: lastParse.current } : null),
    });
    lastParse.current = parsed;
    // Expressions resolve to text here rather than during the render, so
    // every `runsOf` caller downstream keeps seeing an inline tree it
    // already understands. `raws` is carried through, so the block cache
    // still keys on the source text; a change of `scope` invalidates it
    // through the seam epoch instead.
    return evaluate ? resolveExpressions(parsed, evaluate) : parsed;
  }, [source, partial, isComponent, evaluate]);

  // Per-block element cache: a block whose raw source is what it was (and
  // is still the live tail, or not, and still first, or not) is the same
  // ReactElement, so React bails out and the retained nodes keep their
  // layout caches. Streaming appends re-render only the block that changed.
  //
  // Each block keeps its React key from one render to the next, found by
  // lining the blocks up with the last render's from both ends: those the
  // change left alone keep theirs, and the changed ones in the middle take
  // the keys of the ones they replace, in order, so an edited paragraph is
  // updated where it stands. Keyed by index, a paragraph inserted mid-way
  // moved every block after it onto another block's key, and all of them
  // were rendered and laid out again: a second, in a 600 KB document.
  const cacheRef = React.useRef<BlockCache | null>(null);
  const fonts = app?.fonts ?? null;
  // Neither the fences map nor `resolveLanguage` can be part of a string
  // key, so their *identity* is counted instead: a new one is a new epoch,
  // and every cached block that might have rendered through it is re-derived.
  const seamsRef = React.useRef<{
    fences: MarkdownProps['fences'];
    resolveLanguage: MarkdownProps['resolveLanguage'];
    components: MarkdownProps['components'];
    scope: MarkdownProps['scope'];
    links: MarkdownProps['links'];
    gen: number;
  }>({
    fences: props.fences,
    resolveLanguage: props.resolveLanguage,
    components: props.components,
    scope: props.scope,
    links: kinds,
    gen: 0,
  });
  if (
    seamsRef.current.fences !== props.fences ||
    seamsRef.current.resolveLanguage !== props.resolveLanguage ||
    seamsRef.current.components !== props.components ||
    seamsRef.current.scope !== props.scope ||
    seamsRef.current.links !== kinds
  ) {
    seamsRef.current = {
      fences: props.fences,
      resolveLanguage: props.resolveLanguage,
      components: props.components,
      scope: props.scope,
      links: kinds,
      gen: seamsRef.current.gen + 1,
    };
  }
  const epoch = `${look.key}|${fonts ? 'f' : '-'}|${seamsRef.current.gen}`;
  if (!cacheRef.current || cacheRef.current.epoch !== epoch) {
    // the keys carry over, so a new epoch updates each block in place
    cacheRef.current = {
      epoch,
      blocks: (cacheRef.current?.blocks ?? []).map((b) => ({
        ...b,
        element: undefined,
      })),
      next: cacheRef.current?.next ?? 0,
    };
  }
  const cache = cacheRef.current;

  const children: ReactNode[] = [];
  {
    const was = cache.blocks;
    const n = doc.blocks.length;
    let head = 0;
    while (head < n && head < was.length && was[head].raw === doc.raws[head]) {
      head += 1;
    }
    let tail = 0;
    while (
      tail < n - head &&
      tail < was.length - head &&
      was[was.length - 1 - tail].raw === doc.raws[n - 1 - tail]
    ) {
      tail += 1;
    }
    const kept: RenderedBlock[] = [];
    const ctx: RenderCtx = {
      look,
      fonts,
      fences: props.fences,
      resolveLanguage: props.resolveLanguage,
      components: props.components,
      ...(evaluate ? { evaluate } : null),
      ...(kinds ? { links: kinds } : null),
    };
    const versions = linkVersions.current;
    const sigOf = (watched: string[] | undefined): string =>
      watched ? watched.map((href) => versions.get(href) ?? 0).join(',') : '';
    for (let i = 0; i < n; i += 1) {
      const raw = doc.raws[i];
      const live = partial && i === n - 1;
      const first = i === 0;
      const last = i === n - 1;
      // the block this one stands for in the last render, if any
      const before =
        i < head
          ? was[i]
          : i >= n - tail
            ? was[was.length - n + i]
            : i < was.length - tail
              ? was[i]
              : undefined;
      const key = before ? before.key : cache.next++;
      const reuse =
        before &&
        before.element !== undefined &&
        before.raw === raw &&
        before.live === live &&
        before.first === first &&
        before.last === last &&
        (before.sig ?? '') === sigOf(before.watched);
      let element: ReactNode;
      let watched: string[] | undefined;
      let sig: string | undefined;
      if (reuse) {
        element = before.element;
        watched = before.watched;
        sig = before.sig;
      } else {
        watched = watching ? watchedIn(doc.blocks[i], kinds) : undefined;
        sig = sigOf(watched);
        const blockCtx: RenderCtx = {
          ...ctx,
          ...(live ? { live } : null),
          ...(sig ? { linkSig: sig } : null),
        };
        element = renderBlock(doc.blocks[i], blockCtx, key, first, last);
      }
      children.push(element);
      kept.push({
        raw,
        live,
        first,
        last,
        key,
        element,
        ...(watched?.length ? { watched, sig } : null),
      });
    }
    // what the next render lines up against; the rest falls away with the
    // text that made it
    cache.blocks = kept;
  }

  React.useEffect(() => {
    const l = listening.current;
    if (l.kinds !== kinds) {
      for (const stop of l.stops.values()) stop();
      l.stops.clear();
      l.kinds = kinds;
    }
    const wanted = new Set<string>();
    for (const block of cacheRef.current?.blocks ?? []) {
      for (const href of block.watched ?? []) wanted.add(href);
    }
    for (const [href, stop] of l.stops) {
      if (wanted.has(href)) continue;
      stop();
      l.stops.delete(href);
    }
    for (const href of wanted) {
      if (l.stops.has(href)) continue;
      const found = matchLink(kinds, href);
      if (!found?.kind.watch) continue;
      l.stops.set(
        href,
        found.kind.watch(found.ref, () => {
          const v = linkVersions.current;
          v.set(href, (v.get(href) ?? 0) + 1);
          redraw((n) => n + 1);
        }),
      );
    }
  });
  React.useEffect(
    () => () => {
      for (const stop of listening.current.stops.values()) stop();
      listening.current.stops.clear();
    },
    [],
  );

  const rootStyle: Style = {
    flexDirection: 'column',
    gap: look.blockGap,
    alignItems: 'stretch',
  };

  return hx(
    'box',
    {
      style: style
        ? [rootStyle, ...(Array.isArray(style) ? style : [style])]
        : rootStyle,
      // The whole selection: a drag across blocks, word and block
      // granularity, Ctrl+A, Ctrl+C, PRIMARY on release, and one visible
      // selection per application. The surface is a focus target and shows
      // an I-beam because it said this.
      selectable,
      selectionColor: props.selectionColor,
      ...links.handlers,
      ...menu,
      'data-testname': props['data-testname'],
    } as Record<string, unknown>,
    ...children,
    // the open card hangs off the link in a window of its own; the slot is
    // after every block, so opening it moves no block's key
    links.card,
  );
}
