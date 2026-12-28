// What a page reads of a frame's document in the task that resized the frame:
// laid out at its new size, as a browser lays it out for the read.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

for (const [how, inner] of [
  ['no realm of its own', ''],
  ['a realm of its own', '<script>var own = 1</script>'],
]) {
  test(`a frame of ${how} read in the task that resized it is laid out at its new size`, async () => {
    const page = await scriptedPage(
      `<iframe id="f" style="border:0;width:100px;height:40px" srcdoc='<style>body{margin:0;color:black}#c{container-type:inline-size;width:50%}#t{color:red}@container (min-width: 80px){#t{color:green}}@media (min-width: 150px){#m{color:green}}</style><div id="c"><div id="t">t</div></div><div id="m">m</div>${inner}'></iframe>
      <script>
        onload = function () {
          setTimeout(function () {
            var w = f.contentWindow, doc = f.contentDocument;
            var el = function (id) { return doc.getElementById(id); };
            var read = function () {
              return [el('c').offsetWidth, el('t').getBoundingClientRect().width,
                w.getComputedStyle(el('t')).color, w.getComputedStyle(el('m')).color,
                w.getComputedStyle(el('c')).width].join(' ');
            };
            var out = [read()];
            f.style.width = '200px';
            out.push(read());
            f.style.width = '100px';
            out.push(read());
            console.log('out ' + JSON.stringify(out));
          }, 300);
        };
      </script>`,
    );
    const small = '50 50 rgb(255, 0, 0) rgb(0, 0, 0) 50px';
    assert.deepEqual(JSON.parse(await page.until('out')), [
      small,
      '100 100 rgb(0, 128, 0) rgb(0, 128, 0) 100px',
      small,
    ]);
  });
}
