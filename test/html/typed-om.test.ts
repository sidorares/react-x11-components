// <Html scripts>' CSS Typed OM (CSS Typed OM 1, 4.3 and 4.5): numeric
// values with the types CSS gives them — added and multiplied as 4.3.3
// has it, a TypeError where they do not go together — their sum values,
// which `to()` and `toSum()` convert through, a `calc()` parsed as Chrome
// reifies one, the transform components and their matrices, and
// `CSSStyleValue.parse()`. WPT's `css/css-typed-om/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What each expression of the page's comes to, as a string, or the name
 *  of what it threw. */
async function inPage(...expressions: string[]): Promise<string[]> {
  const page = await scriptedPage(
    `<div id="e"></div><script>console.log("out " + JSON.stringify([${expressions
      .map(
        (e) =>
          `(function () { try { return String(${e}); } catch (x) { return '!' + x.name; } })()`,
      )
      .join(', ')}]));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('a numeric value has the type its units make, and math values add and multiply them', async () => {
  const out = await inPage(
    'JSON.stringify(CSS.px(1).mul(CSS.px(2)).type())',
    'JSON.stringify(CSS.px(1).add(CSS.percent(2)).type())',
    'JSON.stringify(new CSSMathInvert(CSS.s(1)).type())',
    'new CSSMathSum(CSS.px(1), CSS.s(1))',
    'new CSSMathSum(new CSSMathProduct(CSS.px(1), CSS.px(1)), CSS.percent(1))',
    'new CSSMathProduct(CSS.px(1).add(CSS.percent(1)), CSS.deg(1).add(CSS.percent(1)))',
    'new CSSNumericValue()',
  );
  assert.deepEqual(out, [
    '{"length":2}',
    '{"length":1,"percentHint":"length"}',
    '{"time":-1}',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    '!TypeError',
  ]);
});

test('a value’s stringifier is an operation of no arguments, not Object.prototype.toString', async () => {
  // Web IDL 3.7.6: the required counts were read off a plain object, where
  // `toString` is every object's, so the stringifier's `length` was a function
  const out = await inPage(
    'typeof CSSStyleValue.prototype.toString.length',
    'CSSStyleValue.prototype.toString.length',
    'CSS.px(3).toString()',
    'CSSStyleValue.prototype.toString.call({})',
  );
  assert.deepEqual(out, ['number', '0', '3px', '!TypeError']);
});

test('arithmetic simplifies what is all one unit, and leaves a math value made of the rest', async () => {
  const out = await inPage(
    'new CSSMathSum(CSS.number(1)).add(CSS.number(2), CSS.number(3))',
    'CSS.number(10).mul(CSS.px(5), CSS.number(2))',
    'CSS.number(10).mul(CSS.px(5), CSS.px(2)).constructor.name',
    'CSS.number(1).sub(CSS.number(1), new CSSMathNegate(1), new CSSMathSum(1))',
    'CSS.number(2).div(CSS.number(2), CSS.px(2))',
    'CSS.number(2).div(CSS.number(0))',
    'new CSSMathMin(CSS.px(1), CSS.percent(1)).min()',
  );
  assert.deepEqual(out, [
    '6',
    '100px',
    'CSSMathProduct',
    'calc(1 + -1 + 1 - (1))',
    'calc(2 * 0.5 / 2px)',
    '!RangeError',
    'min(1px, 1%)',
  ]);
});

test('to() and toSum() convert through the sum value', async () => {
  const out = await inPage(
    "new CSSMathProduct(CSS.px(4), new CSSMathInvert(CSS.px(2))).to('number')",
    "new CSSMathMax(CSS.cm(1), CSS.mm(1)).to('mm').value.toFixed(6)",
    "new CSSMathClamp(CSS.px(90), CSS.px(100), CSS.px(110)).to('px')",
    "new CSSMathMin(CSS.px(2), CSS.em(3)).to('px')",
    'new CSSMathSum(CSS.px(1), CSS.em(1), CSS.vw(1), CSS.rem(1)).toSum()',
    "new CSSMathSum(CSS.cm(1), CSS.mm(10)).toSum('mm', 'cm')",
    "CSS.px(1).toSum('px', 'lemon')",
  );
  assert.deepEqual(out, [
    '2',
    '10.000000',
    '100px',
    '!TypeError',
    'calc(1em + 1px + 1rem + 1vw)',
    'calc(20mm + 0cm)',
    '!SyntaxError',
  ]);
});

test('a calc() parses to a math value, its like terms put together, and serializes with the parentheses its nesting needs', async () => {
  const out = await inPage(
    "CSSNumericValue.parse('calc(10px)').constructor.name",
    "CSSNumericValue.parse('calc(1px + 1in)')",
    "CSSNumericValue.parse('calc(9em - 8px + 1vh + (2 * min(10px, 20%)))')",
    "CSSNumericValue.parse('clamp(10px, 10%, 20px)').constructor.name",
    "CSSNumericValue.parse('calc(calc(1px * 2s) + 3%)')",
    'new CSSMathSum(new CSSMathNegate(1), 2, 3)',
    'new CSSMathProduct(new CSSMathInvert(1), 2, 3)',
    'new CSSMathMax(new CSSMathSum(1, 2), 3)',
  );
  assert.deepEqual(out, [
    'CSSMathSum',
    'calc(97px)',
    'calc(9em - 8px + 1vh + (2 * min(10px, 20%)))',
    'CSSMathClamp',
    '!SyntaxError',
    'calc((-1) + 2 + 3)',
    'calc((1 / 1) * 2 * 3)',
    'max(1 + 2, 3)',
  ]);
});

test('transform components check their arguments, serialize as their functions and come to their matrices', async () => {
  const out = await inPage(
    'new CSSTransformValue([new CSSTranslate(CSS.px(1), CSS.percent(2), CSS.px(3)), new CSSRotate(1, 2, 3, CSS.deg(90)), new CSSSkew(CSS.deg(90), CSS.turn(0)), new CSSPerspective(CSS.px(-1)), new CSSMatrixComponent(new DOMMatrixReadOnly([1, 2, 3, 4, 5, 6]))])',
    'new CSSTranslate(CSS.deg(1), CSS.px(0))',
    'new CSSTranslate(CSS.px(0), CSS.px(0), CSS.percent(0))',
    'new CSSRotate(CSS.px(1), 0, 0, CSS.deg(0))',
    'new CSSSkew(3.14, CSS.deg(0))',
    "new CSSPerspective('auto')",
    'new CSSTransformValue([])',
    'new CSSTransformValue([new CSSScale(2, 2), new CSSTranslate(CSS.px(10), CSS.px(20))]).toMatrix()',
    'new CSSTranslate(CSS.px(1), CSS.em(1)).toMatrix()',
    'new CSSPerspective(CSS.px(0.5)).toMatrix().m34',
    '(function () { var s = new CSSSkew(CSS.deg(0), CSS.deg(0)); s.is2D = false; return s.is2D; })()',
    '(function () { var t = new CSSTransformValue([new CSSScale(1, 1)]); t[1] = new CSSRotate(CSS.deg(4)); return t.length + " " + t.is2D + " " + t; })()',
  );
  assert.deepEqual(out, [
    'translate3d(1px, 2%, 3px) rotate3d(1, 2, 3, 90deg) skew(90deg) perspective(calc(-1px)) matrix(1, 2, 3, 4, 5, 6)',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    'matrix(2, 0, 0, 2, 20, 40)',
    '!TypeError',
    '-1',
    'true',
    '2 true scale(1, 1) rotate(4deg)',
  ]);
});

test('CSSStyleValue.parse() reifies a value for its property, and refuses what the property does not take', async () => {
  const out = await inPage(
    "CSSStyleValue.parse('transform', 'translateX(0) rotateZ(90deg) perspective(none)')",
    "CSSStyleValue.parse('transform', 'rotateZ(90deg)')[0].is2D",
    "CSSStyleValue.parse('WiDtH', 'calc(1px + calc(1px) + calc(1px * 2) + 1%)')",
    "CSSStyleValue.parse('width', '0').unit",
    "CSSStyleValue.parse('opacity', '0').unit",
    "CSSStyleValue.parse('display', 'block').constructor.name",
    "CSSStyleValue.parseAll('transition-duration', '1s, 2s, 3s').length",
    "CSSStyleValue.parse('lemon', 'auto')",
    "CSSStyleValue.parse('width', '10deg')",
    "CSSStyleValue.parse('--foo', '')",
  );
  assert.deepEqual(out, [
    'translate(0px, 0px) rotate3d(0, 0, 1, 90deg) perspective(none)',
    'false',
    'calc(4px + 1%)',
    'px',
    'number',
    'CSSKeywordValue',
    '3',
    '!TypeError',
    '!TypeError',
    '!TypeError',
  ]);
});

test('an unparsed value holds its strings and references, and serializes them as they tokenize', async () => {
  const out = await inPage(
    "new CSSUnparsedValue(['lem', 'on', new CSSVariableReferenceValue('--A', new CSSUnparsedValue(['baz ', new CSSVariableReferenceValue('--B')]))])",
    "(function () { var u = new CSSUnparsedValue(['a']); u[1] = new CSSVariableReferenceValue('--x'); return u.length + ' ' + [...u].length; })()",
    "(function () { var u = new CSSUnparsedValue(['a']); u[3] = 'c'; })()",
    "new CSSVariableReferenceValue('bar')",
    "new CSSVariableReferenceValue('--foo').fallback",
  );
  assert.deepEqual(out, [
    'lem/**/onvar(--A,baz var(--B))',
    '2 2',
    '!RangeError',
    '!TypeError',
    'null',
  ]);
});

test('a MathML element has an attributeStyleMap over its style, as an HTML and an SVG element have', async () => {
  // ElementCSSInlineStyle is a mixin of MathMLElement's too (MathML Core
  // 2.1.4): it had `style` alone, and WPT's MathML attributeStyleMap tests
  // found no map on any of its elements
  const out = await inPage(
    "(function () { var m = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'mi'); var map = m.attributeStyleMap; map.set('color', 'rgb(0, 255, 0)'); map.set('margin-left', CSS.px(10)); var read = [map.constructor.name, m.style.color, m.style.marginLeft, map.get('margin-left').unit, map === m.attributeStyleMap]; map.clear(); read.push(m.style.color === '', 'attributeStyleMap' in MathMLElement.prototype); return read.join('|'); })()",
  );
  assert.deepEqual(out, [
    'StylePropertyMap|rgb(0, 255, 0)|10px|px|true|true|true',
  ]);
});

test('an element’s attributeStyleMap reads and writes its style, held to what each property takes', async () => {
  const out = await inPage(
    "(function () { e.style.cssText = 'width: 10px; transition-duration: 1s, 2s; --foo: auto; margin: 1px'; var m = e.attributeStyleMap; return [m.get('WIDTH'), m.getAll('transition-duration').length, m.get('--foo').constructor.name, m.get('margin').constructor.name, [...m.keys()].join()].join('|'); })()",
    "(function () { e.attributeStyleMap.set('width', CSS.px(5)); return e.style.width; })()",
    "e.attributeStyleMap.set('width', CSS.deg(0))",
    "e.attributeStyleMap.set('width', '10s')",
    "e.attributeStyleMap.set('margin', CSS.deg(0))",
    "e.attributeStyleMap.set('width', CSS.px(1), CSS.px(2))",
    "(function () { e.attributeStyleMap.append('transition-duration', '3s', CSS.s(4)); return e.style.transitionDuration; })()",
    "e.attributeStyleMap.append('width', '1px')",
    "(function () { e.attributeStyleMap.set('height', new CSSUnparsedValue([new CSSVariableReferenceValue('--A')])); return e.attributeStyleMap.get('height').constructor.name; })()",
    "(function () { e.attributeStyleMap.delete('transition-duration'); e.attributeStyleMap.set('transform', new CSSTransformValue([new CSSRotate(CSS.deg(45))])); return e.computedStyleMap().get('transform').constructor.name; })()",
    "(function () { e.style.backgroundImage = 'url(\"x.png\")'; return e.attributeStyleMap.get('background-image').constructor.name; })()",
    "(function () { e.attributeStyleMap.clear(); return e.attributeStyleMap.size + ' ' + (e.attributeStyleMap === e.attributeStyleMap); })()",
    'new StylePropertyMap()',
  );
  assert.deepEqual(out, [
    // a shorthand's longhands, which the style lists as CSSOM does
    '10px|2|CSSUnparsedValue|CSSStyleValue|width,transition-duration,--foo,margin-top,margin-right,margin-bottom,margin-left',
    '5px',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    '1s, 2s, 3s, 4s',
    '!TypeError',
    'CSSUnparsedValue',
    'CSSTransformValue',
    'CSSImageValue',
    '0 true',
    '!TypeError',
  ]);
});

test('a colour holds each channel to the kind of value its function takes, and parses from its text', async () => {
  const out = await inPage(
    'new CSSRGB(0.5, CSS.number(73), CSS.percent(91))',
    'new CSSRGB(undefined, 0, 0)',
    'new CSSRGB(0, 0, 0, CSS.number(1))',
    'new CSSHSL(180, 0.5, 0.5).h',
    'new CSSHWB(180, 0, 0)',
    'new CSSHWB(CSS.px(1), 0, 0)',
    '(function () { var c = new CSSLCH(0, 0, 0); c.c = CSS.number(1); })()',
    "CSSColorValue.parse('hsla(123, 100%, 20%, .5)')",
    "CSSColorValue.parse('#00bfff')",
    "CSSColorValue.parse('transparent')",
    "CSSColorValue.parse('GrayText').constructor.name",
    "CSSColorValue.parse('initial')",
    'new CSSColorValue()',
  );
  assert.deepEqual(out, [
    'rgb(50% 73 91%)',
    '!SyntaxError',
    '!SyntaxError',
    '180deg',
    '!TypeError',
    '!SyntaxError',
    '!SyntaxError',
    'hsl(123deg 100% 20% / 50%)',
    'rgb(0 191 255)',
    'rgb(0 0 0 / 0%)',
    'CSSKeywordValue',
    '!SyntaxError',
    '!TypeError',
  ]);
});

test('a style map sets a number only where the property takes its kind, a negative one where the range holds none in a calc()', async () => {
  const out = await inPage(
    "e.attributeStyleMap.set('backdrop-filter', CSS.s(0))",
    "e.attributeStyleMap.set('opacity', CSS.deg(0))",
    "(function () { e.attributeStyleMap.set('opacity', CSS.number(0.5)); return e.style.opacity; })()",
    "(function () { e.attributeStyleMap.set('padding-top', CSS.px(-3)); return e.style.paddingTop + ' ' + e.attributeStyleMap.get('padding-top').constructor.name; })()",
    "(function () { e.attributeStyleMap.set('margin-top', CSS.px(-3)); return e.style.marginTop; })()",
    "(function () { e.attributeStyleMap.set('width', CSS.px(1).add(CSS.percent(2))); return e.style.width; })()",
    "(function () { e.style.marginBottom = 'initial'; return e.attributeStyleMap.get('margin-bottom').constructor.name; })()",
    "(function () { e.style.color = 'red'; return e.attributeStyleMap.get('color').constructor.name; })()",
    "(function () { e.style.color = 'currentcolor'; return e.attributeStyleMap.get('color').constructor.name; })()",
    "(function () { e.style.fontFamily = 'serif'; return e.attributeStyleMap.get('font-family').constructor.name; })()",
  );
  assert.deepEqual(out, [
    '!TypeError',
    '!TypeError',
    '0.5',
    'calc(-3px) CSSMathSum',
    '-3px',
    'calc(2% + 1px)',
    'CSSKeywordValue',
    'CSSStyleValue',
    'CSSKeywordValue',
    'CSSStyleValue',
  ]);
});

test("a registered custom property's computed value is reified by its syntax, and an unregistered one as tokens", async () => {
  // CSS Properties and Values 1, 6.1: registered by `@property` or by
  // `CSS.registerProperty`, each item of what its syntax matches is reified
  // as that component's type is; unregistered, or registered as `*`, a token
  // sequence. Every custom property came out a token sequence
  const page = await scriptedPage(
    `<style>
      @property --len { syntax: '<length>'; inherits: false; initial-value: 0px }
      @property --sum { syntax: '<length-percentage>'; inherits: false; initial-value: 0px }
      @property --pick { syntax: '<custom-ident> | <length>'; inherits: false; initial-value: a }
      @property --list { syntax: '<length>+'; inherits: false; initial-value: 0px }
      @property --any { syntax: '*'; inherits: false }
      #e { --len: 10px; --sum: calc(10px + 10%); --pick: none; --list: 1px 2px 3px;
        --any: 5px; --plain: 5px }
    </style><div id="e"></div><script>
    CSS.registerProperty({ name: '--n', syntax: '<integer>', inherits: false,
      initialValue: '0' });
    var e = document.getElementById('e'), m = e.computedStyleMap();
    var kind = function (v) { return v.constructor.name + ' ' + v; };
    var iterated = Array.from(m).filter(function (x) { return x[0] === '--len'; });
    console.log('out ' + JSON.stringify([
      kind(m.get('--len')), m.get('--len').unit, kind(m.get('--sum')),
      kind(m.get('--pick')), m.getAll('--list').map(kind).join(', '),
      kind(m.get('--n')), kind(m.get('--any')), kind(m.get('--plain')),
      kind(iterated[0][1][0])]));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'CSSUnitValue 10px',
    'px',
    'CSSMathSum calc(10% + 10px)',
    'CSSKeywordValue none',
    'CSSUnitValue 1px, CSSUnitValue 2px, CSSUnitValue 3px',
    'CSSUnitValue 0',
    'CSSUnparsedValue 5px',
    'CSSUnparsedValue 5px',
    'CSSUnitValue 10px',
  ]);
});

test("CSSStyleValue.parse() reads a custom property's value as an unparsed value, which set() takes", async () => {
  // CSS Typed OM 1, 5.1 (WPT's typedom): it was a base CSSStyleValue,
  // which a custom property's set() refuses
  const out = await inPage(
    "CSSStyleValue.parse('--x', 'foo bar thing').constructor.name",
    "(e.attributeStyleMap.set('--y', CSSStyleValue.parse('--x', 'foo  bar')), e.attributeStyleMap.get('--y'))",
  );
  assert.deepEqual(out, ['CSSUnparsedValue', 'foo  bar']);
});

test('a style map holds what was set, whatever the block writes, until the block says otherwise', async () => {
  // WPT's css-typed-om/the-stylepropertymap/properties
  const out = await inPage(
    "(e.attributeStyleMap.set('opacity', CSS.percent(50)), [e.style.opacity, e.attributeStyleMap.get('opacity')].join())",
    "(e.style.opacity = '0.2', e.attributeStyleMap.get('opacity'))",
    "(e.attributeStyleMap.set('background-size', CSS.px(5)), [e.attributeStyleMap.get('background-size').constructor.name, e.computedStyleMap().get('background-size').constructor.name].join())",
    "(e.attributeStyleMap.set('transition-timing-function', new CSSKeywordValue('step-start')), e.attributeStyleMap.get('transition-timing-function'))",
    "(e.style.margin = '10px', e.attributeStyleMap.set('padding', e.attributeStyleMap.get('margin')))",
    "e.attributeStyleMap.set('grid-auto-rows', new CSSUnitValue(-1, 'fr'))",
    "(e.style.textShadow = '0 0 1px red, 0 0 2px red', e.attributeStyleMap.getAll('text-shadow').length)",
    "(e.style.counterReset = 'none', e.attributeStyleMap.get('counter-reset').constructor.name)",
    "document.createElement('i').computedStyleMap().get('width')",
    "new CSSKeywordValue(' a b')",
    "(e.attributeStyleMap.set('orphans', new CSSMathSum(2, 3)), e.attributeStyleMap.get('orphans').values.length)",
  );
  assert.deepEqual(out, [
    '0.5,50%',
    '0.2',
    'CSSUnitValue,CSSUnitValue',
    'step-start',
    '!TypeError',
    '!TypeError',
    '1',
    'CSSKeywordValue',
    'undefined',
    '\\ a\\ b',
    '2',
  ]);
});

test('a computed style map reads the computed value: a number of lines, a border of no style, an auto duration, and what a calc() below its range comes to', async () => {
  const at = (css: string, name: string) =>
    `(e.style.cssText = ${JSON.stringify(css)}, e.computedStyleMap().get('${name}'))`;
  const out = await inPage(
    at('line-height:1.5', 'line-height'),
    at('border-top-width:thick', 'border-top-width'),
    at('', 'animation-duration'),
    at('padding-top:calc(-3%)', 'padding-top'),
    at('column-gap:calc(-3%)', 'column-gap'),
    at('column-count:calc(-3)', 'column-count'),
    at('orphans:calc(0)', 'orphans'),
    at('animation-iteration-count:calc(-3)', 'animation-iteration-count'),
    at('border-image-slice:calc(-3)', 'border-image-slice'),
    at('word-spacing:0%', 'word-spacing'),
    at('word-spacing:0', 'word-spacing'),
    at('letter-spacing:0', 'letter-spacing'),
    at('text-underline-offset:0%', 'text-underline-offset'),
    at('animation-delay:-3.14ms', 'animation-delay'),
    at('animation-duration:calc(-3s)', 'animation-duration'),
    at('border-inline-start-width:thick', 'border-inline-start-width'),
    at('clip-path:view-box', 'clip-path'),
    at('text-autospace:insert', 'text-autospace'),
  );
  assert.deepEqual(out, [
    '1.5',
    '5px',
    'auto',
    '0%',
    '0%',
    '1',
    '1',
    '0',
    '0',
    '0%',
    '0px',
    'normal',
    '0%',
    '-0.00314s',
    '0s',
    '5px',
    'view-box',
    'insert',
  ]);
});

test('a computed style map has currentcolor, a caret of auto and a dashed name as keywords, and what it has no class for as a plain value', async () => {
  // WPT's the-stylepropertymap/properties: each colour property,
  // border-radius, column-rule-*, column-height, anchor-scope,
  // transition-property and offset-rotate
  const kind = (name: string, css: string) =>
    `(e.style.cssText = ${JSON.stringify(`${name}:${css}`)}, (function (v) { return v.constructor.name + ' ' + v; })(e.computedStyleMap().get('${name}')))`;
  const colours = [
    'background-color',
    'border-top-color',
    'border-inline-end-color',
    'column-rule-color',
    'outline-color',
    'text-decoration-color',
    'text-emphasis-color',
    'accent-color',
    'caret-color',
    'flood-color',
    'stop-color',
  ];
  const out = await inPage(
    ...colours.map((name) => kind(name, 'currentcolor')),
    kind('background-color', 'red'),
    kind('caret-color', 'auto'),
    kind('anchor-scope', '--a'),
    kind('transition-property', 'none'),
    kind('border-top-left-radius', '3px'),
    kind('column-rule-style', 'dotted'),
    kind('column-height', '1in'),
    kind('margin-block', '5%'),
    `(e.style.cssText = 'offset-rotate:3.14rad', e.computedStyleMap().get('offset-rotate').value.toFixed(5))`,
  );
  assert.deepEqual(out, [
    ...colours.map(() => 'CSSKeywordValue currentcolor'),
    'CSSStyleValue rgb(255, 0, 0)',
    'CSSKeywordValue auto',
    'CSSKeywordValue --a',
    'CSSKeywordValue none',
    'CSSStyleValue 3px',
    'CSSStyleValue dotted',
    'CSSUnitValue 96px',
    'CSSUnitValue 5%',
    '179.90875',
  ]);
});

test('a style map appends to a filter with spaces, and to no list a shorthand’s var() holds', async () => {
  const map = (css: string, then: string) =>
    `(e.style.cssText = ${JSON.stringify(css)}, e.attributeStyleMap.${then}, e.style.cssText)`;
  const out = await inPage(
    map('', "append('filter', 'blur(1px)', 'grayscale(1)')"),
    map('filter:blur(1px)', "append('filter', 'invert(1) opacity(0.5)')"),
    map('filter:none', "append('filter', 'blur(1px)')"),
    map('', "append('filter', 'blur(1px), grayscale(1)')"),
    map('transition:var(--a)', "append('transition-duration', CSS.s(1))"),
    // and keeps the class of a value its property has none for
    "(e.style.cssText = '', e.attributeStyleMap.set('column-rule-width', CSS.px(3)), e.attributeStyleMap.get('column-rule-width').constructor.name)",
    'new CSSMathProduct(CSS.deg(1), new CSSMathInvert(2))',
    'new CSSRotate(0, 0, 0, new CSSMathProduct(CSS.deg(1), new CSSMathInvert(0)))',
  );
  assert.deepEqual(out, [
    'filter: blur(1px) grayscale(1);',
    'filter: blur(1px) invert(1) opacity(0.5);',
    '!TypeError',
    '!TypeError',
    '!TypeError',
    'CSSUnitValue',
    'calc(1deg / 2)',
    'rotate3d(0, 0, 0, calc(1deg / 0))',
  ]);
});

test('a computed currentcolor is a keyword, a corner and a rule of no class, and a list of filters is appended to with spaces', async () => {
  // WPT's css-typed-om/the-stylepropertymap/properties and
  // append-space-separated
  const computed = (name: string, value: string) =>
    `(function () { e.style.cssText = ''; e.style.setProperty('${name}', '${value}');` +
    ` var v = e.computedStyleMap().get('${name}');` +
    ` return v.constructor.name + ' ' + v; })()`;
  const append = (style: string, name: string, ...values: string[]) =>
    `(function () { e.style.cssText = '${style}';` +
    ` e.attributeStyleMap.append('${name}', ${values.map((v) => `'${v}'`).join()});` +
    ` return e.style.getPropertyValue('${name}'); })()`;
  const out = await inPage(
    computed('background-color', 'currentcolor'),
    computed('border-top-color', 'currentcolor'),
    computed('border-inline-start-color', 'currentcolor'),
    computed('accent-color', 'currentcolor'),
    computed('caret-color', 'auto'),
    computed('background-color', 'red'),
    computed('border-top-left-radius', '5px'),
    computed('column-rule-style', 'dotted'),
    computed('column-height', '1cm'),
    computed('column-height', 'calc(-1px)'),
    computed('font-stretch', 'condensed'),
    computed('font-stretch', '60%'),
    computed('transition-property', 'none'),
    computed('anchor-scope', '--a'),
    "(function () { e.style.cssText = 'column-rule-width: thin'; return e.attributeStyleMap.get('column-rule-width').constructor.name; })()",
    append('filter: blur(1px)', 'filter', 'grayscale(1)', 'invert(1)'),
    append('filter: none', 'filter', 'grayscale(1)'),
    append('', 'filter', 'blur(1px), grayscale(1)'),
    append('transition: var(--a)', 'transition-duration', '1s'),
  );
  assert.deepEqual(out, [
    'CSSKeywordValue currentcolor',
    'CSSKeywordValue currentcolor',
    'CSSKeywordValue currentcolor',
    'CSSKeywordValue currentcolor',
    'CSSKeywordValue auto',
    'CSSStyleValue rgb(255, 0, 0)',
    'CSSStyleValue 5px',
    'CSSStyleValue dotted',
    'CSSUnitValue 37.7953px',
    'CSSUnitValue 0px',
    'CSSKeywordValue condensed',
    'CSSUnitValue 60%',
    'CSSKeywordValue none',
    'CSSKeywordValue --a',
    'CSSKeywordValue',
    'blur(1px) grayscale(1) invert(1)',
    '!TypeError',
    '!TypeError',
    '!TypeError',
  ]);
});
