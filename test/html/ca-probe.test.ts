import { afterEach, test } from 'node:test';
import { act, cleanup, pixelAt, renderX11 } from 'react-x11/test';
import { Html } from '../../src/index.js';
import { FONTS, h } from './harness.js';
afterEach(cleanup);

import { readFileSync } from 'node:fs';
const W = '/Users/laplace/Projects/wpt-checkouts/wptload/css/css-masking/mask-image/';


const FILE = readFileSync(W + 'mask-clip-5.html', 'utf8');
const svgs = FILE.slice(FILE.indexOf('<svg'));
const head = FILE.slice(0, FILE.indexOf('<svg'));
const parts = svgs.split(/(?=<svg)/);
const T = parts[1];

for (const [name, first] of [['doc', '<!doctype html>'], ['none', '']] as const) {
  test('var ' + name, async () => {
    const image = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#0000ff"/></svg>');
    const { ctx } = await renderX11(
      h(Html, {
        source: first +
          '<style>foreignObject{mask-image:url(m.svg);mask-clip:fill-box;' +
          'mask-origin:fill-box;mask-repeat:no-repeat}</style>' +
          '<svg width="200" height="200" style="position:absolute;' +
          'left:220px;top:10px"><foreignObject x="50" y="50" width="150" ' +
          'height="150"><div style="background:#00ff00;height:150px"></div>' +
          '</foreignObject></svg>',
        partial: false,
        onResource: async () => {
          await new Promise((go) => setTimeout(go, 20));
          return { kind: 'image' as const, bytes: image };
        },
      }),
      { width: 440, height: 440, fonts: FONTS },
    );
    for (let i = 0; i < 6; i += 1) {
      console.log('PROBE', name, i, String(await pixelAt(ctx, 290, 80)), String(await pixelAt(ctx, 360, 80)));
      if (i > 3) await act();
      await new Promise((go) => setTimeout(go, 15));
    }
  });
}
