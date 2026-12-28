// A frame's page whose server is slow over the end of it (HTML 7.4.5, "load
// an HTML document", and 13.2.6.4.8): its scripts run as its parser meets
// them, over what came so far. WPT's moving-between-documents and
// parser-text-node-coalescing-and-mutations are the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A response's body, a piece at a time as the test sends one. */
class Body {
  returned = false;
  private _pieces: (Uint8Array | null)[] = [];
  private _wake: (() => void) | null = null;
  send(piece: string | Uint8Array | null): void {
    this._pieces.push(
      typeof piece === 'string' ? new TextEncoder().encode(piece) : piece,
    );
    this._wake?.();
  }
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: async () => {
        while (!this._pieces.length) {
          await new Promise<void>((go) => (this._wake = go));
        }
        const value = this._pieces.shift()!;
        return value ? { done: false, value } : { done: true, value };
      },
      return: async () => {
        this.returned = true;
        return { done: true, value: undefined };
      },
    };
  }
}

/** What fills a page past the kilobyte its encoding is told from. */
const FILL = `<!--${'-'.repeat(1100)}-->`;
const SLOW = 'https://app.test/slow';

async function framed(
  page: string,
  type = 'text/html; charset=utf-8',
): Promise<{
  body: Body;
  logs: string[];
  said: (what: string) => Promise<void>;
}> {
  const body = new Body();
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><body>${page}</body>`,
      partial: false,
      baseUrl: 'https://app.test/page',
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(level === 'log' ? text : `${level}: ${text}`),
        fetch: async (request) => ({
          url: request.url,
          status: 200,
          statusText: '',
          redirected: false,
          headers: [['content-type', type]] as [string, string][],
          body: request.url === SLOW ? '' : 'elsewhere<script>1</script>',
          ...(request.url === SLOW && { chunks: body }),
        }),
      },
    }),
    { backend: 'mock' },
  );
  const said = async (what: string): Promise<void> => {
    const end = Date.now() + 8000;
    while (!logs.includes(what)) {
      assert.ok(Date.now() < end, `no "${what}", in:\n${logs.join('\n')}`);
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
  };
  return { body, logs, said };
}

const FRAME =
  `<iframe id="f" src="${SLOW}" onload="console.log('load ' + contentDocument.body.textContent.trim())"></iframe>` +
  '<script>window.say = (s) => console.log(s);</script>';

test("a frame's script runs before the rest of its page is here, which its parser reads on to as it comes, and its load waits for all of it", async () => {
  const { body, logs, said } = await framed(FRAME);
  // cut inside an end tag, and then inside a character
  body.send(`<!doctype html>${FILL}<p id=a>one</p><script>parent.say(
    'first ' + document.body.textContent.trim().slice(0, 3) + ' ' + document.readyState +
    ' ' + !!document.getElementById('b'));</scr`);
  body.send('ipt>');
  await said('first one loading false');
  const rest = new TextEncoder().encode(
    "<p id=b>tw\u00f6</p><script>document.write('<i>three</i>'); parent.say('second ' + document.getElementById('b').textContent);</script><b>four</b>",
  );
  const cut = rest.indexOf(0xc3) + 1;
  body.send(rest.slice(0, cut));
  body.send(rest.slice(cut));
  await said('second tw\u00f6');
  assert.ok(!logs.some((l) => l.startsWith('load')), logs.join('\n'));
  body.send(null);
  const end = Date.now() + 8000;
  while (!logs.some((l) => l.startsWith('load'))) {
    assert.ok(Date.now() < end, logs.join('\n'));
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  const loads = logs.filter((l) => l.startsWith('load'));
  assert.equal(loads.length, 1);
  assert.match(loads[0], /^load one.*tw\u00f6.*threefour$/s);
});

test("a frame's page with no script, one in another encoding and one whose only end tag is in a comment are shown once they are all here", async () => {
  const cases: [string, string, string | undefined][] = [
    ['<p>a</p>', '<p>b</p>', undefined],
    ['<p>a</p><!-- </script> -->', '<p>b</p>', undefined],
    [
      '<p>a</p><script>1</script>',
      '<p>b</p>',
      'text/html; charset=windows-1251',
    ],
  ];
  for (const [first, second, type] of cases) {
    const { body, logs, said } = await framed(
      `${FRAME}<script>setTimeout(function look() {
        const at = document.getElementById('f').contentDocument.URL;
        console.log('at ' + at); if (at === 'about:blank') setTimeout(look, 5); }, 0)</script>`,
      type,
    );
    body.send(`<!doctype html>${FILL}${first}`);
    await said('at about:blank');
    logs.length = 0;
    // the piece has been read by the time the page has looked twice more
    await said('at about:blank');
    logs.length = 0;
    await said('at about:blank');
    assert.ok(!logs.some((l) => l.startsWith('load')), logs.join('\n'));
    body.send(second);
    body.send(null);
    await said(`at ${SLOW}`);
    await cleanup();
  }
});

test('a frame sent elsewhere while its page is still coming lets the rest of it go, and one whose script opens its document reads no more of it', async () => {
  const away = await framed(
    `${FRAME}<script>window.go = () => { document.getElementById('f').src = 'https://app.test/other'; }</script>`,
  );
  away.body.send(
    `<!doctype html>${FILL}<p>one</p><script>parent.say('ran'); parent.go();</script>`,
  );
  await away.said('ran');
  await away.said('load elsewhere1');
  away.body.send("<script>parent.say('too late')</script>");
  away.body.send(null);
  const end = Date.now() + 8000;
  while (!away.body.returned) {
    assert.ok(Date.now() < end, 'the body was never let go');
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  assert.ok(!away.logs.includes('too late'), away.logs.join('\n'));
  await cleanup();

  const opened = await framed(FRAME);
  opened.body.send(
    `<!doctype html>${FILL}<p>one</p><script>setTimeout(() => {
      document.open(); document.write('mine'); document.close(); parent.say('opened'); }, 0);</script>`,
  );
  await opened.said('opened');
  opened.body.send("<script>parent.say('too late')</script>");
  opened.body.send(null);
  await opened.said('load mine');
  assert.ok(!opened.logs.includes('too late'), opened.logs.join('\n'));
});

test('a script the parser ends in an element that went to another document meanwhile runs nowhere, moved back or not', async () => {
  const { body, logs, said } = await framed(
    `<iframe id="f" src="${SLOW}"></iframe><script>
      window.say = (s) => console.log(s);
      const from = () => document.getElementById('f').contentDocument;
      window.away = () => { document.body.append(from().getElementById('m')); say('away'); };
      window.back = () => { from().body.append(document.getElementById('m')); say('back'); };
    </script>`,
  );
  const inner = (n: number): string =>
    `<script>parent.say('ran ${n}')</script>`;
  body.send(
    `<!doctype html>${FILL}<script>setTimeout(() => parent.away(), 0)</script><div id=m>`,
  );
  await said('away');
  body.send(`${inner(1)}</div><script>parent.back()</script>${inner(2)}`);
  body.send(null);
  await said('ran 2');
  assert.deepEqual(logs, ['away', 'back', 'ran 2']);
});
