// A drawable canvas's content (HTML in canvas): laid out in the canvas, and
// shown nowhere until a script draws it. docs/prd-html-in-canvas.md
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import type { Element } from 'domhandler';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html, useHtmlHandle } from '../../src/index.js';
import type { HtmlHandle } from '../../src/index.js';
import { FONTS, findById } from './harness.js';

const h = React.createElement;
afterEach(cleanup);

async function shown(source: string, scripting = true): Promise<HtmlHandle> {
  let handle!: HtmlHandle;
  function App() {
    const own = useHtmlHandle();
    handle = own;
    return h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source,
        partial: false,
        scripting,
        _canvasContent: true,
        ref: own.ref,
      } as never),
    );
  }
  await renderX11(h(App), FONTS ? { fonts: FONTS } : { backend: 'mock' });
  await act();
  return handle;
}

const rect = (doc: HtmlHandle, id: string) =>
  doc.elementRect(findById(doc.document, id) as Element);

const PAGE =
  '<!doctype html><style>body{margin:0}canvas{padding:10px;display:block}' +
  '#a{width:50%;height:50%;position:absolute;left:7px;display:inline;float:right}' +
  '#b{width:30px;height:20px}#deep{position:relative}</style>' +
  '<canvas id="c" width="200" height="100" content="CONTENT">text' +
  '<span id="a" drawable></span><div id="b"><i id="deep" drawable>x</i></div>' +
  '</canvas><p id="after">after</p>';

test('a drawable canvas lays its children out over its content box, each a block in its flow, and takes no room for them', async () => {
  const doc = await shown(PAGE.replace('CONTENT', 'Drawable'));
  const c = rect(doc, 'c')!;
  assert.deepStrictEqual([c.width, c.height], [220, 120]);
  const a = rect(doc, 'a')!;
  // half of the content box, in its corner, whatever it says of its place
  assert.deepStrictEqual(
    [a.x - c.x, a.y - c.y, a.width, a.height],
    [10, 10, 100, 50],
  );
  const b = rect(doc, 'b')!;
  assert.deepStrictEqual([b.x - c.x, b.y - c.y], [10, 60]);
  const style = (id: string) =>
    doc.computedStyle(findById(doc.document, id) as Element)!;
  assert.deepStrictEqual(
    [style('a').position, style('a').display, style('a').isolation],
    ['static', 'block', 'isolate'],
  );
  assert.strictEqual(style('b').isolation, 'auto', 'not drawable');
  assert.deepStrictEqual(
    [style('deep').position, style('deep').isolation],
    ['relative', 'isolate'],
  );
});

test('a canvas of no such content lays out none of it, nor one in a document that runs no scripts', async () => {
  for (const doc of [
    await shown(PAGE.replace('CONTENT', 'fallback')),
    await shown(PAGE.replace('CONTENT', 'drawable'), false),
  ]) {
    assert.strictEqual(rect(doc, 'a'), null);
    assert.strictEqual(rect(doc, 'c')!.height, 120);
  }
});
