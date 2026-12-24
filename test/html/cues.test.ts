// The cues a video shows, drawn over it (WebVTT 7.2 and 7.4;
// `_cues` in src/html/layout/boxes.ts and `layoutCues` in layout/block.ts):
// what the realm hands the host (`MEDIA_CUES`) laid out as boxes in the
// video's box, `::cue` and `::cue()` styling them. The realm's half is
// `text-tracks.test.ts`'s, and WPT's webvtt/rendering holds the rest.
import assert from 'node:assert/strict';
import { afterEach } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import { MEDIA_CUES } from '../../src/html/dom.js';
import type { ShownCue } from '../../src/html/dom.js';
import { findById, metric, render, renderAsking, view } from './harness.js';
import { test } from 'node:test';

afterEach(cleanup);

const cue = (over: Partial<ShownCue>): ShownCue => ({
  id: 1,
  nodes: [{ t: 'xx' }],
  vertical: '',
  snap: true,
  line: null,
  lineAlign: 'start',
  position: null,
  positionAlign: 'auto',
  size: 100,
  align: 'center',
  autoLine: -1,
  ...over,
});

/** A 320 by 180 video showing `cues`, and where each cue's box is laid out
 *  from the video's top left, with what it holds. */
async function shown(cues: ShownCue[], sheet = '') {
  const { node } = await render(
    '<style>body { margin: 0 } video { display: block; width: 320px; height: 180px }' +
      `::cue { font: 10px/1 monospace; } ${sheet}</style><video id="v"></video>`,
  );
  const el = view(node);
  const video = findById(el.document, 'v')!;
  Object.defineProperty(video, MEDIA_CUES, { value: cues, configurable: true });
  await act(() =>
    el.touchDocument([
      { type: 'attributes', target: video, attributeName: '-rx-cues' },
    ]),
  );
  await act();
  const root = (el as unknown as { _tree: { root: Any } })._tree.root;
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const find = (box: Any): Any =>
    box.el === video ? box : box.children.map(find).find(Boolean);
  const box = find(root);
  return {
    video: box,
    cues: box.children.map((c: Any) => ({
      x: Math.round(c.x - box.x),
      y: Math.round(c.y - box.y),
      width: Math.round(c.width),
      height: Math.round(c.height),
      inner: c.children[0],
    })),
  };
}

metric(
  'a cue is a box over the video, placed and sized by its settings',
  async () => {
    const { cues } = await shown([
      // centred, the whole width, on the last line
      cue({ id: 1 }),
      // `align:start`: from the middle, half the width, on the line above
      cue({ id: 2, align: 'start' }),
      // `position:20%; size:30%`, centred on it, its line 50% down
      cue({ id: 3, position: 20, size: 30, snap: false, line: 50 }),
    ]);
    assert.deepEqual(
      cues.map(({ x, y, width, height }: Record<string, number>) => [
        x,
        y,
        width,
        height,
      ]),
      [
        [0, 170, 320, 10],
        [160, 160, 160, 10],
        [16, 90, 96, 10],
      ],
    );
  },
);

metric(
  "::cue styles a cue's text and ::cue() its objects, with only what a cue takes",
  async () => {
    const { cues } = await shown(
      [cue({ nodes: [{ t: 'a ' }, { n: 'b', c: ['x'], k: [{ t: 'b' }] }] })],
      '::cue { color: rgb(0, 128, 0); display: block; margin-left: 50px } ::cue(b.x) { color: rgb(0, 0, 255) }',
    );
    const root = cues[0].inner;
    assert.equal(root.style.color, '#008000');
    // `display` and `margin` are not a cue's to take
    assert.equal(root.kind, 'inline');
    assert.equal(root.style.marginLeft, 0);
    const bold = root.children.find(
      (c: { kind: string }) => c.kind === 'inline',
    );
    assert.equal(bold.style.color, '#0000ff');
    assert.equal(bold.style.fontWeight, 700, "the UA's ::cue(b)");
  },
);

metric(
  "a ::cue() rule's container query is its video's, as ::cue's is",
  async () => {
    // the stand-in a cue's object is matched as is in no tree, and its
    // rule's `@container` is asked of the video (WPT's container-for-cue)
    const { cues } = await shown(
      [cue({ nodes: [{ t: 'a ' }, { n: 'b', k: [{ t: 'b' }] }] })],
      'video { container-type: size } @container (width = 320px) {' +
        ' ::cue { color: rgb(0, 128, 0) } ::cue(b) { color: rgb(0, 0, 255) } }',
    );
    const root = cues[0].inner;
    assert.equal(root.style.color, '#008000');
    const bold = root.children.find(
      (c: { kind: string }) => c.kind === 'inline',
    );
    assert.equal(bold.style.color, '#0000ff');
  },
);

metric("::cue's outline is round the cue box, and not its text", async () => {
  // as Chromium draws it, WPT's selectors/cue/outline_properties and
  // cue_function/outline_properties: round the cue, the video's width
  const { video, cues } = await shown(
    [cue({})],
    '::cue { outline: 2px solid rgb(0, 0, 255) }',
  );
  assert.equal(video.children[0].style.outlineStyle, 'solid');
  assert.equal(video.children[0].style.outlineWidth, 2);
  assert.equal(cues[0].width, 320);
  assert.equal(cues[0].inner.style.outlineStyle, 'none');
});

metric("a cue's text is a twentieth of its video's shorter side", async () => {
  // 5vmin, as Firefox and Safari have it and w3c/webvtt#529 asks, where
  // WebVTT 7.4 says 5vh: WPT's portrait.tentative, a video 180 wide and 320
  // tall, sets its text at 9px, where 5vh made it 16
  const { node } = await render(
    '<style>body { margin: 0 } video { display: block }</style>' +
      '<video id="v" style="width: 180px; height: 320px"></video>' +
      '<video id="w" style="width: 320px; height: 180px"></video>',
  );
  const el = view(node);
  const sizes: number[] = [];
  for (const id of ['v', 'w']) {
    const video = findById(el.document, id)!;
    Object.defineProperty(video, MEDIA_CUES, {
      value: [cue({})],
      configurable: true,
    });
    await act(() =>
      el.touchDocument([
        { type: 'attributes', target: video, attributeName: '-rx-cues' },
      ]),
    );
    await act();
    type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const find = (box: Any): Any =>
      box.el === video ? box : box.children.map(find).find(Boolean);
    const box = find((el as unknown as { _tree: { root: Any } })._tree.root);
    sizes.push(box.children[0].style.fontSize);
  }
  assert.deepEqual(sizes, [9, 9]);
});

metric(
  ':past and :future match an object by the timestamp before it, against the clock',
  async () => {
    // what the realm hands over for `<00:01><b>a</b><00:05><b>b</b>` at 3s
    const { cues } = await shown(
      [
        cue({
          nodes: [
            { n: 'b', p: 1, k: [{ t: 'a' }] },
            { n: 'b', p: 2, k: [{ t: 'b' }] },
            { n: 'i', k: [{ t: 'c' }] },
          ],
        }),
      ],
      '::cue(:past) { color: rgb(0, 128, 0) } ::cue(b:future) { color: rgb(0, 0, 255) }',
    );
    const [past, future, none] = cues[0].inner.children.filter(
      (c: { kind: string }) => c.kind === 'inline',
    );
    assert.equal(past.style.color, '#008000');
    assert.equal(future.style.color, '#0000ff');
    // no timestamp before it: neither
    assert.equal(none.style.color, 'white');
  },
);

metric(
  '::cue(selector) matches the cue itself as its root: *, :root and #id of its identifier',
  async () => {
    const { cues } = await shown(
      [
        cue({ id: 1, ident: 'foo', nodes: [{ n: 'c', k: [{ t: 'a' }] }] }),
        cue({ id: 2, nodes: [{ t: 'b' }] }),
      ],
      '::cue(#foo) { color: rgb(0, 128, 0) } ::cue(:root) { text-shadow: 1px 1px red }' +
        // an object's opacity is no engine's
        ' ::cue(*) { opacity: 0.2 } ::cue(:not(:root)) { font-style: italic }',
    );
    const [foo, plain] = cues.map((c: { inner: Any }) => c.inner);
    type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
    assert.equal(foo.style.color, '#008000');
    assert.equal(plain.style.color, 'white');
    assert.ok(foo.style.textShadow?.length, 'the root is :root');
    assert.equal(foo.style.opacity, 1);
    assert.equal(foo.style.fontStyle, 'normal', 'the root is not :not(:root)');
    const object = foo.children.find(
      (c: { kind: string }) => c.kind === 'inline',
    );
    assert.equal(object.style.fontStyle, 'italic', 'an object is not the root');
  },
);

metric(
  "a track's STYLE blocks style its cues over the page's rules, matched as WebVTT's document has them",
  async () => {
    const styles = [
      // over the page's, normal and !important alike
      '::cue { color: rgb(0, 128, 0) } ::cue(b) { color: rgb(0, 0, 255) !important }',
      // the element under ::cue has no name, namespace, attribute or parent
      ':not(video)::cue { text-decoration: underline } video::cue { font-style: italic }' +
        ' * ::cue(b) { font-style: italic }',
      // and a URL that is no data: URL is none
      "::cue { background-image: url('x.png') }",
    ];
    const { cues } = await shown(
      [cue({ styles, nodes: [{ t: 'a ' }, { n: 'b', k: [{ t: 'b' }] }] })],
      '::cue { color: red } ::cue(b) { color: red !important }',
    );
    const root = cues[0].inner;
    assert.equal(root.style.color, '#008000');
    assert.ok(root.style.textDecorationLine.includes('underline'));
    assert.equal(root.style.fontStyle, 'normal');
    assert.equal(root.style.backgroundImage, null);
    const bold = root.children.find(
      (c: { kind: string }) => c.kind === 'inline',
    );
    assert.equal(bold.style.color, '#0000ff');
    assert.equal(bold.style.fontStyle, 'normal');
  },
);

test("the images a cue's ground and its objects' grounds name are asked for", async () => {
  const { asked, el } = await renderAsking(
    '<style>video { display: block; width: 320px; height: 180px }' +
      ' ::cue { background-image: url(cue.png) } ::cue(b) { background-image: url(b.png) }' +
      '</style><video id="v"></video>',
    {},
  );
  const video = findById(el.document, 'v')!;
  Object.defineProperty(video, MEDIA_CUES, {
    value: [cue({ nodes: [{ t: 'a ' }, { n: 'b', k: [{ t: 'b' }] }] })],
    configurable: true,
  });
  await act(() =>
    el.touchDocument([
      { type: 'attributes', target: video, attributeName: '-rx-cues' },
    ]),
  );
  await act();
  assert.deepEqual([...asked].sort(), ['b.png', 'cue.png']);
});

metric(
  'a vertical cue runs down the video, its auto line at the left for rl and the right for lr',
  async () => {
    const { cues } = await shown([
      cue({ id: 1, vertical: 'rl', size: 50, nodes: [{ t: 'ab' }] }),
      cue({
        id: 2,
        vertical: 'lr',
        size: 50,
        nodes: [{ t: 'ab' }],
        autoLine: -1,
      }),
    ]);
    const [rl, lr] = cues;
    // its size is down the video, centred where its position is 50%
    assert.deepEqual([rl.y, rl.height], [45, 90]);
    assert.equal(rl.x, 0);
    assert.equal(lr.x + lr.width, 320);
    // a column of its line's width, its text set down it
    assert.ok(rl.width < rl.height, `${rl.width} by ${rl.height}`);
  },
);

metric(
  'a cue in a region is laid out in its region, which its anchors place and the video cuts off',
  async () => {
    const region = (over: object) => ({
      key: 1,
      width: 50,
      lines: 3,
      rx: 0,
      ry: 100,
      vx: 0,
      vy: 100,
      ...over,
    });
    // 50% wide, its bottom left on the video's: the cue at its bottom, as
    // wide as it
    const { video } = await shown([cue({ region: region({}) })]);
    type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const area = video.children.find((c: Any) => c.style.overflowX === 'clip');
    const [box] = area.children;
    const [cueBox] = box.children;
    assert.deepEqual(
      [box.x - video.x, box.width, Math.round(box.y + box.height - video.y)],
      [0, 160, 180],
    );
    assert.equal(cueBox.width, 160);
    assert.equal(
      Math.round(cueBox.y + cueBox.height),
      Math.round(box.y + box.height),
    );
    // the area the regions are in is the video's, so a region past it is cut
    assert.deepEqual([area.width, area.height], [320, 180]);
  },
);
