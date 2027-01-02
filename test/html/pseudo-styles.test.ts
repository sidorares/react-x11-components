// <Html> — what applies to a pseudo-element and what does not, as a page
// reads it and as a marker is drawn (CSS Pseudo 4).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup } from 'react-x11/test';

import type { Element } from '../../src/html/index.js';
import { parseColor } from '../../src/html/css/values.js';
import type { Box, BoxTree } from '../../src/html/layout/boxes.js';
import { boxOf, fillsOf, findById, render, solidPng, view } from './harness.js';

afterEach(cleanup);

test('a ::first-line and a ::first-letter take the properties that apply to them, and no others', async () => {
  // css-pseudo/first-line-allowed-properties and first-letter-…
  const { node } = await render(
    '<style>#a::first-line,#a::first-letter{color:rgb(1,2,3);' +
      'margin:5px;border:2px solid;transform:rotate(45deg);' +
      'word-break:break-all;letter-spacing:4px;--x:1;background:red;' +
      'transition:color 1s;vertical-align:12%}</style><p id="a">text</p>',
  );
  const el = view(node);
  const a = findById(el.document, 'a')!;
  const read = (pseudo: string): (string | undefined)[] => {
    const style = el.computedStyle(a, pseudo)!;
    return [
      'color',
      'margin-top',
      'border-top-width',
      'transform',
      'word-break',
      'letter-spacing',
      'transition-duration',
      'vertical-align',
    ].map((name) => style[name]);
  };
  const shared = ['none', 'normal', '4px', '0s', '12%'];
  assert.deepEqual(read('first-line'), [
    'rgb(1, 2, 3)',
    '0px',
    '0px',
    ...shared,
  ]);
  assert.deepEqual(read('first-letter'), [
    'rgb(1, 2, 3)',
    '5px',
    '2px',
    ...shared,
  ]);
});

test('a ::search-text has a computed style, and a highlight its underline position', async () => {
  // css-pseudo/highlight-cascade/highlight-pseudos-computed-search-text and
  // selection-underline-position
  const { node } = await render(
    '<style>#a::search-text{background-color:blue;color:lime}' +
      '#a::search-text:not(:current){background-color:green}' +
      '#a::search-text:current{background-color:red}' +
      '#a::selection{text-underline-position:under}</style>' +
      '<p id="a">x<b id="b">y</b></p>',
  );
  const el = view(node);
  const read = (id: string, pseudo: string, name: string) =>
    el.computedStyle(findById(el.document, id)!, pseudo)![name];
  for (const id of ['a', 'b']) {
    assert.equal(read(id, 'search-text', 'background-color'), 'rgb(0, 128, 0)');
    assert.equal(read(id, 'search-text', 'color'), 'rgb(0, 255, 0)');
    assert.equal(read(id, 'selection', 'text-underline-position'), 'under');
  }
  assert.equal(read('a', 'search-text', 'text-underline-position'), 'auto');
});

test("a highlight's colour made from currentColor is made from each element's own", async () => {
  // css-pseudo/highlight-cascade/highlight-cascade-currentcolor-color-mix
  const { node } = await render(
    '<style>#a{color:rgb(200,0,0)}#b{color:rgb(0,0,200)}' +
      '#a::selection{color:color-mix(in srgb, rgb(0,100,0), currentcolor)}' +
      '#c{color:color-mix(in srgb, rgb(0,100,0), rgb(0,0,200))}</style>' +
      '<p id="a">x<b id="b">y</b></p><p id="c"></p>',
  );
  const el = view(node);
  const colour = (id: string, pseudo: string | null) =>
    el.computedStyle(findById(el.document, id)!, pseudo)!.color;
  assert.equal(colour('b', 'selection'), colour('c', null));
});

test("an outside marker's text is spaced as its item's is, and a bullet is not", async () => {
  // css-pseudo/marker-letter-spacing and marker-word-spacing
  const at = async (type: string, css: string): Promise<number> => {
    const { node } = await render(
      `<ol style="margin:0;padding:0 0 0 200px;${css}">` +
        `<li id="a" style="list-style:outside ${type}">x</li></ol>`,
    );
    const box = boxOf(view(node), 'a') as unknown as Box;
    return box.x - box.marker!.x;
  };
  const moved = async (type: string, css: string): Promise<number> =>
    Math.round((await at(type, css)) - (await at(type, '')));
  // `1`, `.` and the space after them
  assert.equal(await moved('decimal', 'letter-spacing:10px'), 30);
  assert.equal(await moved('decimal', 'word-spacing:10px'), 10);
  assert.equal(await moved('disc', 'letter-spacing:10px'), 0);
  assert.equal(await moved("'a b'", 'word-spacing:10px'), 10);
});

test("an image marker is its item's to the pointer over all of its line, a ::before's too", async () => {
  // css-pseudo/marker-hit-testing
  const { node } = await render(
    '<style>body{margin:0}#a,#b{margin-left:100px;font:20px/60px sans-serif}' +
      '#a,#b::before{display:list-item;list-style:outside url(x.png)}' +
      '#b::before{content:"c"}</style><div id="a">x</div><div id="b"></div>',
    400,
    {
      onResource: () => ({
        kind: 'image',
        bytes: solidPng(40, 20, [255, 0, 0]),
      }),
    },
  );
  for (let i = 0; i < 3; i++) await act();
  const el = view(node);
  const at = (y: number) =>
    el.elementAtPoint(el.abs.x + 70, el.abs.y + y)?.attribs.id;
  assert.deepEqual([at(5), at(30), at(65), at(90)], ['a', 'a', 'b', 'b']);
  assert.equal(at(130), undefined);
});

/** Change an attribute and tell the document of it, as a script's does. */
async function change(
  el: ReturnType<typeof view>,
  target: Element,
  name: string,
  value: string,
): Promise<void> {
  const oldValue = target.attribs[name] ?? null;
  target.attribs[name] = value;
  await act(() =>
    el.touchDocument([
      { type: 'attributes', target, attributeName: name, oldValue },
    ] as never),
  );
  await act();
}

test("what sets a colour of its own on a first line keeps it, though it is the line's block's", async () => {
  // css-pseudo/first-line-change-inline-color
  const { node } = await render(
    '<style>#a{color:#00ff00}#a::first-line{color:#0000ff}.own{color:#00ff00}' +
      'span{border-bottom:3px solid}</style><div id="a"><p>x <span id="s">' +
      'text</span></p></div>',
  );
  const el = view(node);
  const border = async () =>
    (await fillsOf(el))
      .filter((f) => f.h === 3 && typeof f.style === 'string')
      .map((f) => parseColor(f.style as string));
  assert.deepEqual(await border(), [parseColor('#0000ff')]);
  await change(el, findById(el.document, 's')!, 'class', 'own');
  assert.deepEqual(await border(), [parseColor('#00ff00')]);
});

test('a letter after a break it keeps is no first letter', async () => {
  // css-pseudo/first-letter-with-preceding-new-line
  const letters = async (space: string): Promise<number> => {
    const { node } = await render(
      `<style>#a{white-space:${space}}#a::first-letter{color:red}</style>` +
        '<div id="a">\n  Text</div>',
    );
    let found = 0;
    const walk = (box: Box): void => {
      if (box.pseudo === 'first-letter') found += 1;
      box.children.forEach(walk);
    };
    walk(boxOf(view(node), 'a') as unknown as Box);
    return found;
  };
  assert.equal(await letters('pre'), 0);
  assert.equal(await letters('pre-line'), 0);
  assert.equal(await letters('normal'), 1);
});

test('a highlight follows a custom property its rule reads', async () => {
  // css-pseudo/highlight-custom-properties-dynamic-001
  const { node } = await render(
    '<style>#a{--c:#ff0000}::selection,::highlight(h)' +
      '{background-color:var(--c)}</style><div id="a"><b id="b">x</b></div>',
  );
  const el = view(node);
  const lit = (): (string | null | undefined)[] => {
    const tree = (el as unknown as { _tree: BoxTree })._tree;
    const box = boxOf(el, 'b') as unknown as Box;
    return [tree.selectionStyler!, tree.highlightStyler!('h')].map(
      (of) => of(box)?.background,
    );
  };
  const was = lit();
  assert.equal(was[0], was[1]);
  await change(el, findById(el.document, 'a')!, 'style', '--c:#00ff00');
  const now = lit();
  assert.equal(now[0], now[1]);
  assert.notEqual(now[0], was[0]);
});

test('a :not() of an :is() that holds nothing may follow a pseudo-element, and no other :not() may', async () => {
  // css-pseudo/marker-not-matched-by-other-pseudo-selectors
  const { node } = await render(
    '<style>p{color:rgb(0,0,1)}p::before{content:"x"}' +
      '#a::before:not(:is()){color:rgb(1,2,3)}' +
      '#b::before:not(.x){color:rgb(1,2,3)}</style>' +
      '<p id="a">a</p><p id="b">b</p>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'before')!['color'];
  assert.equal(read('a'), 'rgb(1, 2, 3)');
  assert.equal(read('b'), 'rgb(0, 0, 1)');
});
