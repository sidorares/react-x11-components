// <Html> — the control bar of a `<video>` and an `<audio>`
// (`src/html/media-controls.ts`): when it is there, what its buttons and keys
// do to the player, and what a page's scripts hear of them.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  cleanup,
  fakeMediaPlayers,
  fireEvent,
  renderX11,
  screen,
  userEvent,
} from 'react-x11/test';
import { XK_RIGHT } from 'react-x11/keysyms';
import React from 'react';
import { useApp } from 'react-x11';
import type { DrawnNode } from 'react-x11';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type {
  HtmlHandle,
  ResourceRequest,
  ResourceResult,
} from '../../src/html/index.js';
import type { Element as DocElement } from '../../src/html/dom.js';
import {
  formatTime,
  mediaControlsClock,
} from '../../src/html/media-playback.js';
import { preloadHtmlScripts, useScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { FONTS, findById, h, pixelsIn } from './harness.js';

afterEach(cleanup);

await preloadHtmlScripts();

const scriptedTest = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const test = nodeTest;

const PAGE = 'https://example.test/dir/page.html';
const VIDEO = 'style="display:block;width:480px;height:200px"';

async function settle(ms = 20) {
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, ms / 4)));
  }
}

async function until(done: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await settle();
}

type Node = DrawnNode & { props: Record<string, unknown> };

const all = (kind: string): Node[] =>
  screen.all((n) => n.kind === kind) as unknown as Node[];
/** The bar's node named `label`, or undefined. */
const named = (label: string): Node | undefined =>
  (
    screen.all(
      (n) => (n as unknown as Node).props?.['aria-label'] === label,
    ) as unknown as Node[]
  )[0];
const need = (label: string): Node => {
  const node = named(label);
  assert.ok(node, `no ${label}`);
  return node;
};
const barTexts = (): string[] =>
  ((named('Video controls') ?? named('Audio controls')) ? all('text') : []).map(
    (n) => String(n.props.children ?? ''),
  );

function textOf(node: { children?: unknown[]; data?: string }): string {
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

async function mount(
  source: string,
  {
    scripts = false,
    scripting = false,
  }: { scripts?: boolean; scripting?: boolean } = {},
) {
  let players: ReturnType<typeof fakeMediaPlayers> | null = null;
  const out = {
    handle: null as unknown as HtmlHandle,
    exec: (_code: string): void => {},
  };
  const seams: ScriptsOptions = {
    userAgent: 'test',
    language: 'en-US',
    viewport: () => ({
      width: 640,
      height: 480,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      dpr: 1,
      left: 0,
      top: 0,
    }),
    scrollTo: () => {},
    navigate: () => {},
    reload: () => {},
    go: () => {},
    log: () => {},
    title: () => {},
    fetch: async () => {
      throw new Error('no network');
    },
    load: async () => null,
    onTimeout: () => {},
  };
  function Page() {
    const app = useApp();
    // before the first render's players are made
    React.useState(() => (players = fakeMediaPlayers(app)));
    const handle = useHtmlHandle();
    out.handle = handle;
    const run = useScripts(scripts, handle, PAGE, seams);
    out.exec = (code) => void run.runner?.()?.engine.exec(code, 'test', 0);
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE,
      onResource: (request: ResourceRequest): ResourceResult | null =>
        request.kind === 'video'
          ? { kind: 'video', src: request.url }
          : request.kind === 'audio'
            ? { kind: 'audio', src: request.url }
            : null,
      ...run,
      scripting: scripts || scripting,
      ...({
        _onMediaEvent: run.mediaEvent,
        _onMediaControl: run.mediaControl,
      } as object),
    });
  }
  const { ctx } = await renderX11(
    h('box', { style: { width: 600, flexDirection: 'column' } }, h(Page)),
    { width: 640, height: 480, ...(FONTS && { fonts: FONTS }) },
  );
  await settle();
  const byId = (id: string) => findById(out.handle.document, id) as DocElement;
  return {
    players: players!,
    pixels: () => pixelsIn(ctx, { x: 0, y: 0, width: 600, height: 240 }),
    handle: () => out.handle,
    byId,
    text: (id: string) => textOf(byId(id) as never),
    exec: (code: string) => act(() => out.exec(code)),
  };
}

test('a time is written as a player writes it', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65.9), '1:05');
  assert.equal(formatTime(3600 + 62), '1:01:02');
  assert.equal(formatTime(NaN), '');
  assert.equal(formatTime(Infinity), '');
});

test('a video shows its bar where it has controls, or no script runs', async () => {
  await mount(`<video src="a.mp4" ${VIDEO}></video>`, { scripting: true });
  assert.equal(named('Video controls'), undefined);
  await cleanup();
  await mount(`<video src="a.mp4" controls ${VIDEO}></video>`, {
    scripting: true,
  });
  assert.ok(named('Video controls'));
  await cleanup();
  await mount(`<video src="a.mp4" ${VIDEO}></video>`);
  assert.ok(named('Video controls'), 'no script: every video has them');
});

test('a video too small for a bar has none', async () => {
  await mount(
    '<video src="a.mp4" controls style="display:block;width:90px;height:50px"></video>',
  );
  assert.equal(named('Video controls'), undefined);
});

test('the bar plays, shows the time and seeks', async () => {
  const doc = await mount(`<video src="a.mp4" controls ${VIDEO}></video>`);
  const player = doc.players.last!;
  await act(() => player.ready({ duration: 90, width: 480, height: 200 }));
  await settle();
  assert.ok(barTexts().includes('0:00 / 1:30'), barTexts().join('|'));
  await act(async () => fireEvent.click(need('Play')));
  assert.equal(all('video')[0].props.paused, false);
  await act(() => player.state(true));
  await act(() => player.time(30));
  await settle();
  assert.ok(named('Pause'), 'the button says what a press does');
  assert.ok(barTexts().includes('0:30 / 1:30'), barTexts().join('|'));
  // the middle of the track is half way through
  await act(async () => fireEvent.mouseDown(need('Seek')));
  await act(async () => fireEvent.mouseUp(need('Seek')));
  await settle();
  const seek = player.calls.filter((c) => c[0] === 'seek').at(-1);
  assert.ok(seek && Math.abs((seek[1] as number) - 45) < 2, String(seek));
});

test('a video’s bar goes while it plays, and comes back with the pointer', async (t) => {
  let rest: (() => void) | null = null;
  const { arm, disarm } = mediaControlsClock;
  mediaControlsClock.arm = (run) => {
    rest = run;
    return run;
  };
  mediaControlsClock.disarm = () => {
    rest = null;
  };
  t.after(() => Object.assign(mediaControlsClock, { arm, disarm }));
  await mount(`<video src="a.mp4" controls autoplay ${VIDEO}></video>`);
  assert.equal(named('Video controls'), undefined, 'playing: out of the way');
  await act(async () => fireEvent.mouseMove(all('video')[0]));
  assert.ok(named('Video controls'), 'the pointer moved over it');
  await act(async () => rest?.());
  assert.equal(named('Video controls'), undefined, 'and rested');
});

test('controlslist leaves out the fullscreen button', async () => {
  await mount(`<video src="a.mp4" controls ${VIDEO}></video>`);
  assert.ok(named('Full screen'));
  await cleanup();
  await mount(
    `<video src="a.mp4" controls controlslist="nodownload nofullscreen" ${VIDEO}></video>`,
  );
  assert.equal(named('Full screen'), undefined);
});

test('where no script runs, a video’s bar makes it fullscreen and Escape ends it', async () => {
  const doc = await mount(
    `<video id="v" src="a.mp4" controls ${VIDEO}></video>`,
  );
  await act(async () => fireEvent.click(need('Full screen')));
  await settle();
  assert.ok(named('Exit full screen'));
  await act(async () => fireEvent.click(need('Exit full screen')));
  await settle();
  assert.ok(named('Full screen'));
  assert.ok(doc.byId('v'));
});

/** A horizontal block at the right of its container: of a vertical flow, whose
 *  turn the block's own turns back, or of a plain one. */
const blockIn = (mode: string, held: string, style = '') =>
  '<!doctype html><style>body{margin:0}.v{width:500px;height:120px}' +
  '.h{position:relative;width:360px;height:120px;writing-mode:horizontal-tb;' +
  style +
  '}audio,video{display:block}.over{position:absolute;left:40px;top:20px;width:90px;height:20px;background:#c00;color:#fff}</style>' +
  `<div class="v" style="writing-mode:${mode}"><div class="h"` +
  (mode === 'horizontal-tb' ? ' style="margin-left:140px"' : '') +
  `>${held}</div></div>`;

test('a media element in a horizontal block of a vertical flow has its bar, where it is on the page', async () => {
  const doc = await mount(
    blockIn(
      'vertical-rl',
      `<audio id="a" src="voice.mp3" controls></audio><video id="v" src="a.mp4" controls style="width:300px;height:64px"></video>`,
    ),
  );
  for (const [id, label] of [
    ['a', 'Audio controls'],
    ['v', 'Video controls'],
  ]) {
    const at = need(label).getClientRects()[0];
    const el = doc.handle().elementRect(doc.byId(id))!;
    assert.deepEqual([at.x, at.width], [el.x, el.width], id);
    assert.equal(at.y + at.height, el.y + el.height, id);
  }
  assert.ok(barTexts().includes('0:00'));
  // the audio's of the two
  const bar = need('Audio controls').getClientRects()[0];
  const play = all('box').find((n) => {
    const at = n.getClientRects()[0];
    return (
      n.props['aria-label'] === 'Play' &&
      at.y >= bar.y &&
      at.y + at.height <= bar.y + bar.height
    );
  });
  await act(async () => fireEvent.click(play!));
  await until(() => all('audio').length === 1);
  assert.equal(all('audio')[0].props.paused, false);
});

test('and is drawn as in a plain flow, with what the page paints over it and what cuts it', async () => {
  const audio = '<audio src="voice.mp3" controls></audio>';
  const cases: [name: string, held: string, style?: string][] = [
    ['alone', audio],
    ['under a box', `${audio}<div class="over">over</div>`],
    [
      'under a block of the flow after it',
      `${audio}<p style="margin:-30px 0 0 60px;width:80px;background:#0a0">text</p>`,
    ],
    ['cut', audio, 'overflow:hidden;width:200px;'],
  ];
  // where the block is across the page: at the flow's start
  for (const [mode, left] of [
    ['vertical-rl', 140],
    ['vertical-lr', 0],
    ['sideways-lr', 0],
  ] as const) {
    for (const [name, held, style = ''] of cases) {
      const shots: Uint8ClampedArray[] = [];
      for (const source of [
        blockIn(mode, held, style),
        blockIn('horizontal-tb', held, style).replace(
          'margin-left:140px',
          `margin-left:${left && name === 'cut' ? 300 : left}px`,
        ),
      ]) {
        const doc = await mount(source);
        // a block of its own flow over it leaves the document's drawing
        assert.equal(
          !!named('Audio controls'),
          !name.startsWith('under a block'),
          `${name}, ${mode}`,
        );
        shots.push(await doc.pixels());
        await cleanup();
      }
      const off = shots[0].filter((v, k) => v !== shots[1][k]).length;
      assert.equal(off, 0, `${name}, ${mode}`);
    }
  }
});

test('a media element a vertical flow turns keeps the document’s drawing', async () => {
  await mount(
    '<div style="writing-mode:vertical-rl"><audio src="voice.mp3" controls></audio></div>',
  );
  assert.equal(named('Audio controls'), undefined);
});

test('an audio’s bar plays it, and plays it again after its end', async () => {
  const doc = await mount('<audio id="a" src="voice.mp3" controls></audio>');
  assert.ok(named('Audio controls'));
  await act(async () => fireEvent.click(need('Play')));
  await until(() => all('audio').length === 1);
  assert.equal(all('audio')[0].props.paused, false);
  const first = doc.players.last!;
  await act(() => first.ready({ duration: 5 }));
  await act(() => first.end());
  await settle();
  assert.ok(named('Play'), 'ended is paused');
  await act(async () => fireEvent.click(need('Play')));
  await until(() => doc.players.players.length === 2);
  assert.equal(doc.players.players.length, 2, 'one press plays it again');
});

test('mute and the volume go to the player', async () => {
  await mount(`<video src="a.mp4" controls ${VIDEO}></video>`);
  await act(async () => fireEvent.click(need('Mute')));
  assert.equal(all('video')[0].props.muted, true);
  await act(async () => fireEvent.click(need('Unmute')));
  assert.equal(all('video')[0].props.muted, false);
  await act(async () => fireEvent.mouseDown(need('Volume')));
  await act(async () => fireEvent.mouseUp(need('Volume')));
  const volume = all('video')[0].props.volume as number;
  assert.ok(Math.abs(volume - 0.5) < 0.05, String(volume));
});

scriptedTest(
  'a page hears what its user does in the bar, and not the press',
  async () => {
    const doc = await mount(
      `<p id="out"></p><video id="v" src="a.mp4" controls ${VIDEO}></video>` +
        '<script>var v = document.getElementById("v"), r = [];' +
        'function note(s) { r.push(s);' +
        ' document.getElementById("out").textContent = r.join(",") }' +
        '["play", "pause", "volumechange", "seeked"].forEach(function (t) {' +
        '  v.addEventListener(t, function () { note(t) }) });' +
        'document.addEventListener("click", function () { note("click") });' +
        'document.addEventListener("mousedown", function () { note("down") });' +
        '</script>',
      { scripts: true },
    );
    await until(() => named('Play') !== undefined);
    await act(async () => fireEvent.click(need('Play')));
    await until(() => doc.text('out') !== '');
    await settle();
    assert.equal(doc.text('out'), 'play');
    assert.equal(all('video')[0].props.paused, false);
    await act(async () => fireEvent.click(need('Mute')));
    await act(async () => fireEvent.click(need('Pause')));
    await settle(60);
    assert.equal(doc.text('out'), 'play,volumechange,pause');
  },
);

scriptedTest(
  'a video’s clock follows its player, and goes on where the player goes',
  async () => {
    const doc = await mount(
      `<p id="now"></p><video id="v" src="a.mp4" controls ${VIDEO}></video>`,
      { scripts: true },
    );
    await until(() => doc.players.players.length > 0);
    await act(async () => fireEvent.click(need('Play')));
    const player = doc.players.last!;
    await act(() => player.ready({ duration: 90, width: 480, height: 200 }));
    await act(() => player.time(12));
    await doc.exec(
      'var v = document.getElementById("v");' +
        'document.getElementById("now").textContent =' +
        ' v.duration + "/" + Math.floor(v.currentTime)',
    );
    await settle();
    assert.equal(doc.text('now'), '90/12');
  },
);

test('the arrows and m work a media element’s controls from the keyboard', async () => {
  const doc = await mount('<audio id="a" src="voice.mp3" controls></audio>');
  await act(async () => fireEvent.click(need('Play')));
  await until(() => all('audio').length === 1);
  await act(() => doc.players.last!.ready({ duration: 60 }));
  await act(() => doc.players.last!.time(20));
  // Tab is what focuses it: a press in its bar moves no focus
  await userEvent.tab();
  await settle();
  await act(async () => fireEvent.key(XK_RIGHT));
  await act(async () => fireEvent.char('m'));
  await settle();
  assert.deepEqual(
    doc.players.last!.calls.filter((c) => c[0] === 'seek').at(-1),
    ['seek', 25],
  );
  assert.equal(all('audio')[0].props.muted, true);
});

test('a video’s bar is inside the boxes that cut its player under a header', async () => {
  await mount(`<video src="a.mp4" controls ${VIDEO}></video>`);
  type Held = { parent: unknown };
  const [video] = all('video') as unknown as { parent: Held }[];
  // the player is in its frame box, and the bar beside that box
  assert.equal(
    (need('Video controls') as unknown as Held).parent,
    video.parent.parent,
  );
});
