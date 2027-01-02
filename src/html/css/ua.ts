// The user-agent stylesheet — what `<h1>` means before any author says.
//
// Written against the **host theme** rather than against a browser's fixed
// palette, which is the one place this deliberately differs from every UA
// sheet it is modelled on. A document dropped into a dark application should
// not arrive as a white rectangle with black text: `color`, the link colour
// and every rule and border here come from the theme the application is
// already using, so an unstyled document reads as part of the window. An
// author stylesheet still overrides all of it — that is what makes it a UA
// sheet and not a skin.
//
// The theme has the colours of one scheme. A document whose root is of the
// other — `color-scheme: light` under a dark palette — is a browser's in
// that one: the text and the links a `light-dark()` of the theme's and
// Chrome's (`inScheme`), over a canvas of that scheme (`paintDocument`).
import { SCHEME_COLORS } from './color.js';
import { parseStylesheet } from './parse.js';
import type { Declaration, Stylesheet } from './parse.js';
import type { RootLook } from './style.js';

/**
 * The declaration blocks that draw a control as the palette's widget rather
 * than as the web's UA sheet has it. The cascade drops them from an element
 * whose page styles its background or border (`Cascade`'s
 * `dropPaletteChrome`), as Blink drops a control's native appearance
 * (`LayoutTheme::IsControlStyled`), since a page that styles a control
 * builds on the UA values a browser gives it. Keyed by the array, which is
 * what a cascade candidate carries.
 */
export const PALETTE_CHROME = new WeakSet<Declaration[]>();

/** Cache key → parsed sheet. The text depends only on the look, so two
 *  documents in one themed window parse this once between them. */
const CACHE = new Map<string, Stylesheet>();

export function lookKey(look: RootLook): string {
  return [
    look.colorScheme,
    look.color,
    look.fontFamily,
    look.fontSize,
    look.monoFamily,
    look.linkColor,
    look.borderColor,
    look.mutedColor,
    look.fieldBorder,
    look.placeholder,
    look.background,
    look.surface,
    look.controlPadY,
    look.controlBorder,
    look.controlRadius,
    look.controlFontSize,
    look.controlFontFamily,
  ].join('|');
}

export function uaStylesheet(look: RootLook): Stylesheet {
  const key = lookKey(look);
  const hit = CACHE.get(key);
  if (hit) return hit;
  const sheet = parseStylesheet(uaText(look), -1_000_000);
  // after the rest, so its values win over theirs while it applies
  const last = sheet.rules[sheet.rules.length - 1];
  const chrome = parseStylesheet(chromeText(look), last.order + 1);
  for (const rule of chrome.rules) {
    PALETTE_CHROME.add(rule.declarations);
    sheet.rules.push(rule);
  }
  if (CACHE.size > 8) CACHE.clear();
  CACHE.set(key, sheet);
  return sheet;
}

/**
 * Margins above and below are in `em`, so a document that sets `font-size`
 * on `body` scales its whitespace with its text the way a browser's does.
 * The indents of lists, definitions and figures are the HTML standard's
 * 40px (15.3.3, 15.3.8), whatever the size: a list in a 10px sidebar is
 * indented as far as one in the body.
 */
function uaText(look: RootLook): string {
  const mono = look.monoFamily;
  // the theme's colour where the element's scheme is the theme's, and a
  // browser's own for the other scheme where it is not
  const inScheme = (
    own: string,
    which: 'text' | 'link' | 'placeholder',
  ): string =>
    look.colorScheme === 'dark'
      ? `light-dark(${SCHEME_COLORS.light[which]}, ${own})`
      : `light-dark(${own}, ${SCHEME_COLORS.dark[which]})`;
  // Blink's edge round a field, a text area and a select, which is not
  // `ButtonBorder` in the dark: the theme's in its own scheme
  const fieldEdge =
    look.colorScheme === 'dark'
      ? `light-dark(#767676, ${look.fieldBorder ?? look.borderColor})`
      : `light-dark(${look.fieldBorder ?? look.borderColor}, #858585)`;
  return `
/* HTML's sheet is in HTML's namespace (15.2): what of it an element of
   another language must not take, a \`popover\` attribute's rules, says so
   with this prefix */
@namespace html url(http://www.w3.org/1999/xhtml);
html, body, div, p, h1, h2, h3, h4, h5, h6, ol, ul, li, dl, dt, dd,
blockquote, pre, hr, table, form, fieldset, figure, figcaption, address,
article, aside, footer, header, hgroup, main, nav, section, details,
summary, dir, menu, center, dialog, search {
  display: block;
}
/* and each isolates what it holds from the text around it, where a page sets
   it inline (HTML 15.3.3 to 15.3.8) */
div, p, h1, h2, h3, h4, h5, h6, ol, ul, li, dl, dt, dd, blockquote, pre,
table, form, figure, figcaption, address, article, aside, footer, header,
hgroup, main, nav, section, summary, dir, menu, center, listing, plaintext,
xmp, output, caption, colgroup, col, thead, tbody, tfoot, tr, td, th {
  unicode-bidi: isolate;
}
/* HTML's rendering of a marquee: an inline block as wide as its line,
   whose content goes by inside it, cut to it whatever the page says
   (HTML 15.5.10), as Blink and WebKit draw it */
marquee {
  display: inline-block;
  width: stretch;
  text-align: initial;
  overflow: hidden !important;
}
/* HTML 15.3.1's hidden elements. <map> is inline, so an <area> in it the
   author gives a display of its own is drawn. <source> and <track> are not
   in the standard's list, nor here: each is an inline box with nothing in
   it, as WPT's hidden-elements has it. <noscript> is not here either:
   with scripting off a noscript represents its children (HTML 4.12.2), an
   inline element like any the sheet has no rule for */
area, base, basefont, datalist, head, link, meta, noembed, noframes, param,
rp, script, style, template, title, col, colgroup { display: none; }

/* ruby (HTML 15.3.4, CSS Ruby 1, Appendix A): an annotation is half the
   size of its base, on a line of its own font's height, in the font's
   ruby glyphs, and marks no emphasis of its own. A ruby takes no indent,
   which would reach its bases' and annotations' blocks, as Blink's and
   WebKit's sheets set it */
ruby { display: ruby; text-indent: 0; }
rb { display: ruby-base; white-space: nowrap; }
rtc {
  display: ruby-text-container;
  font-size: 50%;
  line-height: normal;
  font-variant-east-asian: ruby;
  text-emphasis: none;
  white-space: nowrap;
}
rt {
  display: ruby-text;
  font-size: 50%;
  line-height: normal;
  font-variant-east-asian: ruby;
  text-emphasis: none;
  white-space: nowrap;
}

/* Chinese centres its annotations, and sets the zhuyin of Taiwan smaller */
rtc:lang(zh), rt:lang(zh) { ruby-align: center; }
rtc:lang(zh-TW), rt:lang(zh-TW) { font-size: 30%; }
/* an annotation in a container is the container's size, not half again */
rtc > rt, rtc > rt:lang(zh-TW) { font-size: 100%; }

/* …and where the host runs the document's scripts (<Html scripting>) it
   represents nothing, as a browser that runs JavaScript hides it: Chrome's
   sheet for a scripted document, which no page's rule shows again. HTML's
   alone: an element of the name in another namespace is no noscript */
@media (scripting: enabled) {
  html|noscript { display: none !important; }
}

/* a slot is where what is assigned to it is drawn, and makes no box of its
   own (HTML 15.3.1) */
html|slot { display: contents; }

/* HTML's bidi rules for the two elements that are about it: a <bdi> is
   isolated, its direction its first strong letter's (a hint,
   \`autoDirected\`), and a <bdo> overrides, whatever its \`dir\` says. The
   \`dir\` attribute's isolation is a presentational hint (\`hints\`), where
   the attribute is read already, rather than a selector every element
   tries */
bdi { unicode-bidi: isolate; }
bdo { unicode-bidi: isolate-override; }

/* the theme's colour and font are the root's (\`initialStyle\`), and the
   body inherits them, from an author's \`html\` rule too. The root
   element's, whatever its name: a script may make a \`<div>\` the root,
   which is in the scheme its \`color-scheme\` says (WPT's
   color-scheme-should-apply-to-root) */
body { margin: 8px; }
:root { color: ${inScheme(look.color, 'text')}; }

/* the margins and paddings of HTML's rendering section, which are logical
   (15.3.3, 15.3.7, 15.3.8): along the lines' blocks and before their
   start, which a vertical writing mode and a right-to-left one put on
   other sides */
p { margin-block: 1em; }
h1 { font-size: 2em;    font-weight: bold; margin-block: 0.67em; }
h2 { font-size: 1.5em;  font-weight: bold; margin-block: 0.83em; }
h3 { font-size: 1.17em; font-weight: bold; margin-block: 1em; }
h4 { font-size: 1em;    font-weight: bold; margin-block: 1.33em; }
h5 { font-size: 0.83em; font-weight: bold; margin-block: 1.67em; }
h6 { font-size: 0.67em; font-weight: bold; margin-block: 2.33em; }
/* and one a \`headingoffset\` moves is drawn as its level is (15.3.7), each
   filed by its tag */
h1:heading(2) { font-size: 1.5em; margin-block: 0.83em; }
h1:heading(3), h2:heading(3) { font-size: 1.17em; margin-block: 1em; }
h1:heading(4), h2:heading(4), h3:heading(4) { font-size: 1em; margin-block: 1.33em; }
h1:heading(5), h2:heading(5), h3:heading(5), h4:heading(5) { font-size: 0.83em; margin-block: 1.67em; }
h1:heading(6, 7, 8, 9), h2:heading(6, 7, 8, 9), h3:heading(6, 7, 8, 9),
h4:heading(6, 7, 8, 9), h5:heading(6, 7, 8, 9) { font-size: 0.67em; margin-block: 2.33em; }

/* HTML's lists (15.3.7), a dir and a menu as a ul: an ol, a ul and a menu
   count their items, and a dir none, so what is in a dir counts in the list
   around it; and an item is aligned as its list is, its \`start\` and \`end\`
   the list's. Each subject is a type, which the rule index files it under. */
dir, dl, menu, ol, ul { margin-block: 1em; }
:is(dir, dl, menu, ol, ul) dir, :is(dir, dl, menu, ol, ul) dl,
:is(dir, dl, menu, ol, ul) menu, :is(dir, dl, menu, ol, ul) ol,
:is(dir, dl, menu, ol, ul) ul { margin-block: 0; }
dir, menu, ol, ul { padding-inline-start: 40px; }
ol, ul, menu { counter-reset: list-item; }
ol[reversed] { counter-reset: reversed(list-item); }
ol { list-style-type: decimal; }
dir, menu, ul { list-style-type: disc; }
:is(dir, menu, ol, ul) dir, :is(dir, menu, ol, ul) menu,
:is(dir, menu, ol, ul) ul { list-style-type: circle; }
:is(dir, menu, ol, ul) :is(dir, menu, ol, ul) dir,
:is(dir, menu, ol, ul) :is(dir, menu, ol, ul) menu,
:is(dir, menu, ol, ul) :is(dir, menu, ol, ul) ul { list-style-type: square; }
li { display: list-item; text-align: match-parent; }

dd { margin-inline-start: 40px; }
dt { font-weight: bold; }

/* the palette's rule beside a quotation, and its text the colour of what
   holds it, as every browser draws it: a page that colours its text on
   what holds a quotation colours the quotation (WPT's CSS2 c71-fwd-parsing-002) */
blockquote {
  margin-block: 1em;
  padding-inline-start: 1em;
  border-inline-start: 3px solid ${look.borderColor};
}

/* HTML's rendering section (15.3.3, 15.3.4) and nothing more: no padding,
   no scroll and no size of the sheet's own, which no browser has and so no
   page that frames its code takes away. The code face stands for the
   generic \`monospace\`, at the smaller size the cascade gives that generic
   (\`genericMonospace\`), as a browser's fixed-width font does */
listing, plaintext, pre, xmp {
  display: block;
  font-family: ${mono};
  white-space: pre;
  margin-block: 1em;
}
code, kbd, samp, tt { font-family: ${mono}; }
/* as Chrome's sheet has them: text set to its columns is not spaced */
code, kbd, listing, plaintext, pre, samp, textarea, tt, xmp {
  text-autospace: no-autospace;
}

/* bolder than what holds it (HTML 15.3.4): a \`<b>\` in a \`<b>\` is bolder
   again, and one in thin text is normal weight */
b, strong { font-weight: bolder; }
i, em, cite, var, dfn, address { font-style: italic; }
u, ins { text-decoration: underline; }
s, strike, del { text-decoration: line-through; }
small { font-size: 0.83em; }
big { font-size: 1.17em; }
sub { vertical-align: sub; font-size: 0.75em; }
sup { vertical-align: super; font-size: 0.75em; }
mark { background-color: Mark; color: MarkText; }
/* the text a URL's text directive names, \`#:~:text=…\` (CSS Pseudo 4's UA
   sheet), lit as a highlight is (\`text-fragments.ts\`) */
::target-text { background-color: Mark; color: MarkText; }
/* the HTML standard's rendering (15.3.4): an abbreviation with its
   expansion in a title says so */
abbr[title], acronym[title] { text-decoration: dotted underline; }
center { text-align: -webkit-center; }
nobr { white-space: nowrap; }
q::before { content: open-quote; }
q::after { content: close-quote; }

/* Deliberately no 'a:hover' rule, though a browser's sheet has one: a
   document containing any ':hover' selector has to be restyled as the
   pointer moves, and a rule that changes nothing (the link is already
   underlined) would make every plain document pay that. An 'a' with no
   'href' is an anchor, not a link, and is drawn as the text around it. */
a[href], ::scroll-marker, ::column::scroll-marker { color: ${inScheme(look.linkColor, 'link')}; text-decoration: underline; cursor: pointer; }

/* HTML's rendering of a rule (15.3.11): a grey box an inset border's
   height, of no content, beside the floats around it as anything that hides
   its overflow is; a colour or \`noshade\` draws it solid */
hr {
  color: gray;
  border-style: inset;
  border-width: 1px;
  margin-block: 0.5em;
  margin-inline: auto;
  overflow: hidden;
}
hr[color], hr[noshade] { border-style: solid; }

/* a picture is cut to its content box unless the page shows what overflows
   it (CSS Overflow 4, 3.1), as Blink's and WebKit's sheets have it */
img, video, canvas, iframe, embed, object {
  overflow: clip;
  overflow-clip-margin: content-box;
}
/* an image whose sizes is its laid-out width is laid out as though it had
   no image, so the candidate that width picks cannot change it (HTML
   15.4.2), and over every author's rule */
img:is([sizes="auto" i], [sizes^="auto," i]) {
  contain: size !important;
  contain-intrinsic-size: 300px 150px;
}
/* a frameset is the window divided among its frames (HTML 15.6) */
frameset {
  display: grid !important;
  height: 100vh;
  overflow: hidden !important;
  gap: 6px;
  grid-auto-rows: 0;
  column-rule: 6px solid #d0d0d0;
  row-rule: 6px solid #d0d0d0;
}
frameset > frameset { height: auto; min-width: 0; min-height: 0; }
frameset > frame {
  display: block !important;
  width: 100% !important;
  height: 100% !important;
  min-width: 0;
  min-height: 0;
  overflow: clip;
}
/* never loaded: a box of its own size, framed as a browser frames one */
iframe { border: 2px inset; }
/* a poster is drawn within the video's box at its own ratio (HTML 15.4.1) */
video { object-fit: contain; }
/* an audio element shows nothing but its controls (HTML 15.3.1), which it
   has with no controls attribute where no script runs (HTML 4.8.11.13) */
@media (scripting: enabled) {
  audio:not([controls]) { display: none !important; }
}
/* an inline drawing is cut to its box unless the page shows what overflows
   it (SVG 2, 6.14), as every engine's sheet has it */
svg:not(:root) { overflow: hidden; }
/* and one that is its document fills the window, which its attributes say
   otherwise of, as they do of any drawing */
svg:root { width: 100%; height: 100%; }
figure { margin-block: 1em; margin-inline: 40px; }

table { display: table; border-collapse: separate; border-spacing: 2px; box-sizing: border-box; text-indent: initial; }
/* HTML's rendering rules (15.3.8): a table's border, and its cells', is in
   their own colour, as any box's is, and its rows' and groups' their
   table's; the black of a table with \`rules\` or \`frame\` is a hint */
thead, tbody, tfoot, tr { border-color: inherit; }
caption { display: table-caption; text-align: center; }
thead { display: table-header-group; }
tbody { display: table-row-group; }
tfoot { display: table-footer-group; }
tr { display: table-row; }
/* a form the HTML parser put straight in a table, where it holds nothing
   (HTML 15.3.8), is no box, whatever the page says; an XML document's is
   a block, as in every engine (\`:-rx-html-document\`) */
:is(table, thead, tbody, tfoot, tr) > form:where(:-rx-html-document) {
  display: none !important;
}
/* HTML's rendering rules: the rows are middle, and a cell takes its row's,
   so a <tr valign="top"> sets its cells at the top */
thead, tbody, tfoot, tr { vertical-align: middle; }
td { display: table-cell; padding: 1px; vertical-align: inherit; }
/* centred where the row's is the initial value, and the row's otherwise
   (HTML 15.3.8) */
th {
  display: table-cell;
  padding: 1px;
  font-weight: bold;
  text-align: -internal-th-center;
  vertical-align: inherit;
}
colgroup { display: table-column-group; }
col { display: table-column; }

/* The form controls are real widgets rather than drawn boxes, so what the
   UA sheet owes them is a *box* of about the right size in the flow — the
   widget is painted into it by the component above. 'inline-block' is what
   makes a label and its input share a line. Chrome's margins and alignment:
   none round a field, a select, a button or a text area, each on its line's
   baseline — a field's text on the text beside it (\`CONTROL_BASELINES\`) —
   and a meter or a progress bar a fifth of an em under it. */
input, button, select, textarea, meter, progress, ::scroll-button(*) {
  display: inline-block;
  vertical-align: baseline;
  margin: 0;
}
meter, progress { vertical-align: -0.2em; box-sizing: border-box; block-size: 1em; }
meter { inline-size: 5em; }
progress { inline-size: 10em; }
/* \`appearance\` is \`none\` but where this sheet gives a control its own
   look (CSS UI 4, 7.2), as Chromium's does: to every control with one, and
   not to a hidden field, a file input or an image button, nor to an element
   of another namespace of one of these names (WPT's widgets default-styles). */
html|input:not([type=hidden i], [type=file i], [type=image i]), html|button,
html|select, html|textarea, html|meter, html|progress { appearance: auto; }
/* A control's text is a system font's, not its parent's: Chrome gives these
   four \`font: -webkit-small-control\`, Arial at the default size less 2pt
   (13.33px) whatever the text around it is set in, and Gecko \`-moz-field\`
   the same. The system here is the palette, and its family and size are the
   ones core's widgets are set in — so a document's form is its window's,
   and the box a control is measured into is the size the widget mounted in
   it draws. A <textarea> is then \`monospace\` in Chrome, the sheet's code
   face here; a <meter> and a <progress> keep their parent's font, as they
   do in Chrome. */
input, button, select, textarea, ::scroll-button(*) {
  font-family: ${look.controlFontFamily ?? look.fontFamily};
  font-size: ${look.controlFontSize ?? look.fontSize}px;
}
textarea { font-family: ${mono}; white-space: pre-wrap; overflow-wrap: break-word; resize: both; }
/* HTML's rendering section (15.3.10): a control's text keeps none of the
   spacing, the line height, the case or the indent of the text around it.
   A button in a paragraph of 'line-height: 1.5' is its own font's line
   tall, as it is in a browser. */
input, select, button, textarea, ::scroll-button(*) {
  letter-spacing: initial;
  word-spacing: initial;
  line-height: initial;
}
input, select, textarea { text-align: initial; }
input, select, button, textarea, ::scroll-button(*) {
  text-transform: initial;
  text-indent: initial;
  text-shadow: initial;
}
/* Chrome's ring round whatever shows it has the focus, and \`auto\` is the
   platform's own: the palette's ring here (\`settleOutline\`), round the
   element's border box, which the document draws — a link's, a button's, a
   field's, whose widget draws none — so a page's \`outline: none\`, or a
   ring of its own, is what shows. A link, a button and a summary have it
   from the box that takes the focus for them (\`stops.ts\`), and a text
   field from its widget; the other controls are core's components, which
   draw their own ring and keep their focus to themselves. */
:focus-visible { outline: auto 1px -webkit-focus-ring-color; }
input:focus-visible, textarea:focus-visible { outline-offset: 0; }
/* The hint a field shows while it is empty is in a muted ink, Chrome's
   #757575 over a field of either scheme: the palette's own muted ink here,
   which core's field draws a hint in where it is told none, and so the same
   in a document and in the window around it. The widget is handed what
   the rules make of it (\`Cascade.placeholderStyle\`). */
::placeholder { color: ${inScheme(look.placeholder ?? look.mutedColor, 'placeholder')}; }
/* Chrome's own margins for the checkables and a range, which sit on their
   border box's bottom edge, the margin under the line */
input[type=checkbox] { margin: 3px 3px 3px 4px; }
input[type=radio] { margin: 3px 3px 0 5px; }
input[type=range] { margin: 2px; }
/* hidden whatever the page says (HTML 15.3.1) */
input[type=hidden i] { display: none !important; }
/* A field's own edges are Chrome's too: the box a browser draws a field in
   once the page has set any of its borders or its background, to anything
   (CSS UI 4 7.2.1), and what that page builds on. A focus rule that sets
   only a border colour is a 2px inset border in it, and a radius alone
   rounds one. A text field's border is 2px and inset round 1px of padding
   above and below and 2px beside; a text area's 1px and solid round 2px; a
   select's 1px and solid, square, with none. Each is on the field's ground,
   and a colour well on a button's. The checkables, a range, a file and an
   image have none, as in Blink's sheet, and an input button has a button's,
   below, which it is drawn with once the page styles it. A field the page
   left alone is the palette's widget, framed by itself (\`chromeText\`).
   The colours are the system colours Blink's sheet names, the theme's in
   its own scheme and Chrome's in the other, so a field on a page that says
   nothing of its scheme is a light one in a dark application, as Chrome
   draws it on a dark desktop. Its text is \`FieldText\`, not the page's
   text around it, unless the page says otherwise. */
input, textarea, select { color: FieldText; }
input {
  padding-block: 1px;
  padding-inline: 2px;
  border: 2px inset ${fieldEdge};
  background-color: Field;
}
input[type=checkbox], input[type=radio], input[type=range], input[type=file],
input[type=image] {
  padding: initial;
  border: initial;
  background-color: initial;
}
/* and an input draws nothing past its padding box (HTML 15.5.1), an image
   button's picture past its content box */
input:not([type=range i], [type=checkbox i], [type=radio i]) {
  overflow: clip !important;
  overflow-clip-margin: 0 !important;
}
input[type=image i] { overflow-clip-margin: content-box !important; border-radius: 0; }
input[type=color] {
  box-sizing: border-box;
  inline-size: 50px;
  block-size: 27px;
  padding: 1px 2px;
  border: 1px solid ButtonBorder;
  background-color: ButtonFace;
}
textarea {
  padding: 2px;
  border: 1px solid ${fieldEdge};
  background-color: Field;
}
/* a text area that does not wrap (HTML 15.5.16) */
textarea[wrap=off i] { white-space: pre; overflow-wrap: normal; }
/* Blink's border box for these, so a page's width holds their edges */
select, input[type=checkbox], input[type=radio], input[type=search] {
  box-sizing: border-box;
}
select {
  border: 1px solid ${fieldEdge};
  border-radius: 0;
  background-color: Field;
}
/* A list box's options are the document's, a row each, as Blink's sheet
   draws them (\`settleListBox\`); a drop-down box's are its widget's menu.
   What is selected is grey, and the selection's colour while it has the
   focus. */
/* and it sits on the bottom of the text beside it, as Blink's sheet has it,
   where a page's own \`vertical-align\` does not say otherwise */
select[multiple]:not([size="1"]), select[size]:not([size="0"], [size="1"], [size=""]) {
  vertical-align: text-bottom;
}
option { display: block; }
select option { padding-block: 0 1px; padding-inline: 2px; min-block-size: 1.2em; white-space: nowrap; }
optgroup { display: block; font-weight: bolder; }
optgroup > option { padding-inline-start: 20px; }
/* a focused list box's selection colours are the user agent's over a page's
   own option colours, as Chromium forces them (crbug.com/415953695), and
   the page's \`option:checked\` colours stand while it has no focus; a
   customizable select's options are the page's to colour */
select option:checked { background-color: light-dark(#c8c8c8, #545454); }
select:not(:-rx-base-select):focus option:checked {
  background-color: SelectedItem !important; color: SelectedItemText !important;
}
/* A customizable select's options (CSS UI 4, \`appearance: base-select\`),
   as Chromium's base values have them: a flex row each, at least 24px
   tall, a checkmark before what it holds, shown on the checked ones; the
   checked one no colour of its own, a hover a tenth of the text's colour
   over it. */
option:-rx-base-option {
  display: flex; align-items: center; gap: 0.5em;
  padding-block: 0; padding-inline: 0.5em; min-inline-size: 24px;
  min-block-size: max(24px, 1lh);
  font-weight: inherit;
}
optgroup option:-rx-base-option { padding-inline-start: 0.5em; font-weight: normal; }
option:-rx-base-option:checked {
  background-color: transparent; color: inherit;
}
option:-rx-base-option:enabled:hover {
  background-color: color-mix(currentColor 10%, transparent);
}
option:-rx-base-option:enabled:active {
  background-color: color-mix(currentColor 20%, transparent);
}
select:enabled option:-rx-base-option:disabled {
  color: color-mix(currentColor 50%, transparent);
}
option:-rx-base-option::checkmark { content: '\\2713' / ''; }
/* The copies a \`<selectedcontent>\` holds of the options of a select that
   takes many are no options of it: a plain block each, and the selected
   ones alone (HTML 15.3.13). */
selectedcontent > option {
  padding: 0; min-block-size: 0; white-space: inherit;
  background-color: transparent;
}
select selectedcontent > option:not(:checked) { display: none; }
/* A customizable drop-down: its own \`<button>\`, where it starts with one,
   is its button's content and nothing of a button's own; its icon is a
   disclosure triangle at the end of its row; its picker is a framed box of
   its options, below it and as wide at least, in the top layer while it is
   open. A hover tints it as an option is tinted. */
select:-rx-base-dropdown:enabled:hover {
  background-color: color-mix(currentColor 10%, transparent);
}
select:-rx-base-dropdown:enabled:active {
  background-color: color-mix(currentColor 20%, transparent);
}
select:-rx-base-dropdown:disabled {
  color: color-mix(currentColor 50%, transparent);
}
select:-rx-base-dropdown > button:first-child { all: unset; display: contents; }
select:-rx-base-dropdown::picker-icon {
  content: counter(-rx-picker-icon, disclosure-open);
  display: block; margin-inline-start: auto;
}
select:-rx-base-dropdown::picker(select) {
  position: fixed; display: block; box-sizing: border-box;
  width: fit-content; height: fit-content;
  border: 1px solid currentColor; border-radius: 0; padding: 0; margin: 0;
  background-color: Canvas; white-space: normal;
  inset: auto; min-inline-size: anchor-size(self-inline); min-block-size: 1lh;
  max-block-size: stretch; overflow: auto;
  position-area: self-block-end span-self-inline-end;
  position-try-order: most-block-size;
  position-try-fallbacks: self-block-start span-self-inline-end,
    self-block-end span-self-inline-start,
    self-block-start span-self-inline-start;
}
/* and one whose \`::picker(select)\` is at its base look is in the text
   colour of what it stands on, where any other has its select's */
select:-rx-base-picker::picker(select) { color: CanvasText; }
/* by a pseudo-class of its own, an option's selectedness: a
   pseudo-element's rule that tests \`:checked\` builds the boxes again at
   every tick of a radio in the document */
option:-rx-base-option:not(:-rx-option-selected)::checkmark { visibility: hidden; }
optgroup:-rx-base-option legend {
  padding-inline: 0.5em; min-block-size: 1lh; font-weight: bolder;
}
select:enabled optgroup:-rx-base-option:disabled legend {
  color: color-mix(currentColor 50%, transparent);
}
/* A <button> is drawn rather than mounted: its content is the document's —
   an icon, a label in spans, a pill of the page's own design, which is what
   most buttons on the web are — and the page restyles it as it restyles
   anything. The edges here are Chrome's, which a page that styles its
   buttons builds on: Codex gives Wikipedia's search button its side padding
   and a 32px min-height, and leaves the 1px above and below the label, and
   the border box the minimum holds, to the browser. One the page left alone
   is the palette's control instead, below the rest of this sheet. An input
   button is drawn as one, its label in its box. */
button, input[type=button], input[type=submit], input[type=reset],
::scroll-button(*) {
  vertical-align: baseline;
  box-sizing: border-box;
  padding-block: 1px;
  padding-inline: 6px;
  border: 2px outset ButtonBorder;
  background-color: ButtonFace;
  color: ButtonText;
  text-align: center;
}
/* an input button's label is one line, which it does not wrap, and is cut
   at its edge */
input[type=button], input[type=submit], input[type=reset] {
  white-space: pre; overflow: clip;
}
button[disabled], input[type=button][disabled], input[type=submit][disabled],
input[type=reset][disabled], ::scroll-button(*):disabled { color: GrayText; }
/* HTML's (15.3.13): a groove in the system's face colour, and as wide as
   its content at least */
fieldset {
  margin-inline: 2px;
  padding-block: 0.35em 0.625em;
  padding-inline: 0.75em;
  border: 2px groove ThreeDFace;
  min-inline-size: min-content;
}
legend { display: block; padding-inline: 2px; }
hr, legend, search { unicode-bidi: isolate; }
legend[align=left i] { justify-self: left; }
legend[align=center i] { justify-self: center; }
legend[align=right i] { justify-self: right; }
/* What a control shows under the pointer (csswg-drafts#14251, read off the
   three engines for what the resolution leaves out): an arrow over what is
   clicked or dragged as a whole, an I-beam over what takes text, and an
   arrow again over a text field that is disabled. \`cursor\` inherits, so
   these keep a control from taking the page's. */
label, select, option, optgroup, button, input,
input[type=file]::file-selector-button,
::scroll-button(*) { cursor: default; }
textarea, input:not([type=hidden i], [type=checkbox i], [type=radio i], [type=button i], [type=submit i], [type=reset i], [type=color i], [type=file i], [type=image i], [type=range i], [type=date i], [type=datetime-local i], [type=month i], [type=time i], [type=week i]) { cursor: text; }
textarea:disabled, input:disabled { cursor: default; }
input[type=image i]:enabled, area[href] { cursor: pointer; }

/* no margin: the rendering section of HTML gives a details none, and nor
   do Chrome, Firefox or Safari — with half an em above and below it, the
   accordions in GitHub's pricing cards were 16px taller than a browser's */
/* a details' first summary is its marker's list item, and any other summary
   a block (HTML 15.3.4) */
details > summary:first-of-type { display: list-item; counter-increment: list-item 0; list-style: disclosure-closed inside; }
details[open] > summary:first-of-type { list-style-type: disclosure-open; }
/* what a details holds but its summary is in a box of its own (HTML 15.3.4,
   CSS Pseudo 4), which a closed one keeps and hides, so that a page can
   animate it open */
details::details-content { display: block; }
details:not([open])::details-content { content-visibility: hidden; }

/* HTML's rendering section (15.3.3): a dialog is a framed box out of the
   flow, centred across its containing block, and one that is not open is
   not drawn. A page keeps one in the markup, closed and often empty, until
   it is wanted: docs.github.com's search, a card fixed under its header,
   was drawn over the breadcrumbs. One \`showModal()\` opened is in the top
   layer as well, and centred in the viewport, as large as the viewport
   leaves room for less its border and padding, scrolling what does not
   fit */
dialog:not([open]) { display: none; }
dialog {
  position: absolute;
  inset-inline-start: 0;
  inset-inline-end: 0;
  width: fit-content;
  height: fit-content;
  margin: auto;
  border: solid;
  padding: 1em;
  background-color: Canvas;
  color: CanvasText;
}
dialog:-rx-modal-placed {
  overflow: auto;
  visibility: visible;
  position: fixed;
  inset-block: 0;
  max-width: calc(100% - 6px - 2em);
  max-height: calc(100% - 6px - 2em);
}
/* HTML's rendering section (15.3.3): a popover is a framed box fixed in
   the middle of the viewport while it shows, in the top layer, and not
   drawn while it is hidden, a dialog the page opened as a dialog apart;
   an HTML element's alone, as \`popover\` is HTML's attribute */
html|*[popover] {
  position: fixed;
  inset: 0;
  width: fit-content;
  height: fit-content;
  margin: auto;
  border: solid;
  padding: 0.25em;
  overflow: auto;
  color: CanvasText;
  background-color: Canvas;
}
dialog:popover-open { display: block; }
/* a button that shows interest is held and lingered on, which would select
   its text (Interest Invokers) */
button[interestfor] { user-select: none; }
html|*[popover]:not(:popover-open):not(dialog[open]) { display: none; }
:popover-open::backdrop {
  pointer-events: none !important;
  background-color: transparent;
}
/* the fullscreen element, all of the viewport over the rest of the
   document, on black (Fullscreen 2, 4.1) */
:not(:root):fullscreen {
  object-fit: contain;
  position: fixed !important;
  inset: 0 !important;
  margin: 0 !important;
  box-sizing: border-box !important;
  min-width: 0 !important;
  max-width: none !important;
  min-height: 0 !important;
  max-height: none !important;
  width: 100% !important;
  height: 100% !important;
  transform: none !important;
}
iframe:fullscreen { border: none !important; padding: 0 !important; }
:not(:root):fullscreen::backdrop { background: black; }
/* what is under an element in the top layer, the whole viewport (CSS
   Position 4, 3.2), and a dialog's dimmed */
::backdrop { display: block; position: fixed; inset: 0; }
/* a cue's text, WebVTT 7.4's: white on a dark ground, its line breaks
   kept (\`cueStyleFor\`), and 5vmin, where WebVTT says 5vh: a twentieth of
   the video's shorter side, as Firefox and Safari have it and
   w3c/webvtt#529 asks, which a portrait video's text fits */
::cue { color: white; background: rgba(0, 0, 0, 0.8); font: 5vmin sans-serif; white-space: pre-line; }
::cue(i) { font-style: italic; }
::cue(b) { font-weight: bold; }
::cue(u) { text-decoration: underline; }
dialog::backdrop { background: rgba(0, 0, 0, 0.1); }

/* a view transition's tree (CSS View Transitions 1, 3.4 and 7.8): the
   root is captured as any named element is, and the tree over everything
   holds a group for each name, sized and placed by the transition, with
   its images faded across in it; any element's, since a transition may be
   started on one (CSS View Transitions 2, 2.2) */
:root { view-transition-name: root; }
::view-transition { position: absolute; inset: 0; }
::view-transition-group(*) {
  position: absolute;
  top: 0;
  left: 0;
  animation-duration: 0.25s;
  animation-fill-mode: both;
}
::view-transition-image-pair(*) { position: absolute; inset: 0; }
::view-transition-group-children(*) {
  position: absolute;
  inset: 0;
  border-style: solid;
  border-color: transparent;
}
::view-transition-old(*), ::view-transition-new(*) {
  position: absolute;
  display: block;
  inset-block-start: 0;
  inline-size: 100%;
  block-size: auto;
}
::view-transition-image-pair(*),
::view-transition-group-children(*),
::view-transition-old(*),
::view-transition-new(*) {
  animation-duration: inherit;
  animation-fill-mode: inherit;
  animation-delay: inherit;
  animation-timing-function: inherit;
  animation-iteration-count: inherit;
  animation-direction: inherit;
  animation-play-state: inherit;
}
/* an image's fade is the transition's to give each image it generates
   (12.4.4), so one it does not generate has none */
@keyframes -ua-view-transition-fade-out { to { opacity: 0; } }
@keyframes -ua-view-transition-fade-in { from { opacity: 0; } }
@keyframes -ua-mix-blend-mode-plus-lighter {
  from { mix-blend-mode: plus-lighter; }
  to { mix-blend-mode: plus-lighter; }
}

/* 'hidden' is an attribute, not a style, and a document that uses it expects
   it to win over the display above. Hidden until found keeps the box and
   skips what it holds, so a page that lays its panels out with a display of
   its own still hides them (HTML 15.3.1). */
[hidden]:not([hidden=until-found i]):not(embed) { display: none; }
[hidden=until-found i]:not(embed) { content-visibility: hidden; }
embed[hidden] { display: inline; height: 0; width: 0; }

/* What HTML's rendering rules add in quirks mode (15.3.3, 15.3.7, 15.3.8,
   15.3.10, 15.4.3), as a sheet after the rest, as Blink's quirks sheet is:
   \`:-rx-quirks\` asks the element's document, and \`:where()\` keeps each
   rule's specificity the spec's. The lists' are written a type at a time,
   since a rule whose subject is a list of types is asked of every
   element. */
form:where(:-rx-quirks) { margin-block-end: 1em; }
li:where(:-rx-quirks) { list-style-position: inside; }
li dir:where(:-rx-quirks), li menu:where(:-rx-quirks),
li ol:where(:-rx-quirks), li ul:where(:-rx-quirks) {
  list-style-position: outside;
}
:is(dir, menu, ol, ul) dir:where(:-rx-quirks),
:is(dir, menu, ol, ul) menu:where(:-rx-quirks),
:is(dir, menu, ol, ul) ol:where(:-rx-quirks),
:is(dir, menu, ol, ul) ul:where(:-rx-quirks),
:is(dir, menu, ol, ul) li:where(:-rx-quirks) {
  list-style-position: unset;
}
table:where(:-rx-quirks) {
  font-weight: initial;
  font-style: initial;
  font-variant: initial;
  font-size: initial;
  line-height: initial;
  white-space: initial;
  text-align: initial;
  /* and its colour is its document's body's (Quirks Mode 3.5), which the
     cascade works out (\`QUIRK_INHERIT\`) */
  color: -rx-quirk-inherit;
}
input:not([type=image i]):where(:-rx-quirks), textarea:where(:-rx-quirks) {
  box-sizing: border-box;
}
img[align=left i]:where(:-rx-quirks) { margin-right: 3px; }
img[align=right i]:where(:-rx-quirks) { margin-left: 3px; }
`;
}

/**
 * The palette's controls, for a `<button>` or a field whose page left its
 * background and border alone: the chrome a mounted widget has, so a form
 * in a document is the size of the window's own. The rules land in
 * `PALETTE_CHROME`, and a page that styles either loses all of them — every
 * background and border longhand counts, radius included, whatever its
 * value — along with the native look it would lose in a browser, and the
 * web's edges above show through. Nothing stays half the palette's and
 * half the page's.
 *
 * A field's frame is its widget's: the element's box has none of the web's
 * edges or ground, which the widget would be drawn inside, and is the size
 * the widget's frame and text take (`measureControl`). Its corners are the
 * element's too: the focus ring the document draws round it is rounded as
 * the frame is. `input[type]` is as specific as the sheet's rules for a
 * type, which these come after.
 */
function chromeText(look: RootLook): string {
  return `
input, input[type], textarea, select {
  padding: 0;
  border: 0;
  background-color: transparent;
}
input, textarea { border-radius: ${look.controlRadius}px; }
button, input[type=button], input[type=submit], input[type=reset],
::scroll-button(*) {
  padding-block: ${look.controlPadY}px;
  padding-inline: 0.75em;
  border: ${look.controlBorder}px solid ButtonBorder;
  border-radius: ${look.controlRadius}px;
}
input[type=button], input[type=submit], input[type=reset] {
  background-color: ButtonFace;
}
`;
}
