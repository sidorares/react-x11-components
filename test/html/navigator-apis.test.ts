// `<Html scripts>` and the small navigator interfaces (`navigator-apis.ts`):
// what each answers on a machine with nothing behind it, what a host's
// `devices` seam changes, and which a context that is not secure has.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlDevices } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

/** A page whose scripts run, and what they log. */
async function page(
  markup: string,
  options: { devices?: HtmlDevices; url?: string } = {},
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: options.url ?? PAGE,
      'data-testname': 'doc',
      scripts: {
        ...(options.devices && { devices: options.devices }),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
  };
  await settle();
  return {
    logs,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix} `));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix} `.length).trim();
    },
    async press() {
      await act(async () => {
        fireEvent.mouseDown(node, {});
        fireEvent.mouseUp(node, {});
      });
      await settle();
    },
  };
}

test('with nothing behind them, each answers what a machine with none of it answers', async () => {
  const shown = await page(`<script>
    const n = navigator;
    console.log('cpu', n.cpuPerformance);
    console.log('vibrate', n.vibrate(200), n.vibrate([100, 'x', 50]));
    try { n.vibrate(); } catch (e) { console.log('no pattern', e.name); }
    console.log('autoplay', n.getAutoplayPolicy('mediaelement'),
      n.getAutoplayPolicy(document.createElement('video')));
    try { n.getAutoplayPolicy('nope'); } catch (e) { console.log('bad type', e.name); }
    const s = n.audioSession;
    s.type = 'ambient';
    s.type = 'nothing';
    console.log('session', s === n.audioSession, s.type, s.state, s instanceof AudioSession);
    const c = n.connection;
    console.log('connection', c.type, c.effectiveType, c.downlinkMax, c.rtt, c.saveData);
    console.log('pending', n.scheduling.isInputPending(), n.scheduling.isInputPending({ includeContinuous: true }));
    const vk = n.virtualKeyboard;
    console.log('keyboard on screen', vk.boundingRect.width, vk.boundingRect.height, String(vk));
    console.log('posture', n.devicePosture.type);
    console.log('segments', viewport.segments.length, viewport.segments[0].width === innerWidth, viewport.segments === viewport.segments);
    n.getBattery().then((b) =>
      console.log('battery', b.charging, b.chargingTime, b.dischargingTime, b.level, n.getBattery() === n.getBattery()));
    n.keyboard.getLayoutMap().then((m) => console.log('layout', m instanceof KeyboardLayoutMap, m.size));
    n.keyboard.lock(['KeyA']).then(() => console.log('lock', 'registered'));
    console.log('hints', n.userAgentData.mobile, n.userAgentData.platform,
      n.userAgentData.brands.every((b) => b.brand.length < 32),
      Object.keys(n.userAgentData.toJSON()).join(','));
    n.share({ text: 'hi' }).catch((e) => console.log('share', e.name));
  </script>`);
  assert.equal(await shown.until('cpu'), '0');
  assert.equal(await shown.until('vibrate'), 'true true');
  assert.equal(await shown.until('no pattern'), 'TypeError');
  assert.equal(await shown.until('autoplay'), 'allowed allowed');
  assert.equal(await shown.until('bad type'), 'TypeError');
  assert.equal(await shown.until('session'), 'true ambient inactive true');
  assert.equal(await shown.until('connection'), 'unknown 4g Infinity 0 false');
  assert.equal(await shown.until('pending'), 'false false');
  assert.equal(
    await shown.until('keyboard on screen'),
    '0 0 [object VirtualKeyboard]',
  );
  assert.equal(await shown.until('posture'), 'continuous');
  assert.equal(await shown.until('segments'), '1 true true');
  assert.equal(await shown.until('battery'), 'true 0 Infinity 1 true');
  assert.equal(await shown.until('layout'), 'true 0');
  assert.equal(await shown.until('lock'), 'registered');
  assert.equal(
    await shown.until('hints'),
    'false Linux true brands,mobile,platform',
  );
  // no press behind it, before any share target is asked
  assert.equal(await shown.until('share'), 'NotAllowedError');
});

test('a host that says what the machine has is told to the page', async () => {
  let posture: 'continuous' | 'folded' = 'folded';
  const listeners = new Set<(what: 'posture' | 'battery') => void>();
  const shared: unknown[] = [];
  const devices: HtmlDevices = {
    posture: () => posture,
    battery: () => ({
      charging: false,
      chargingTime: null,
      dischargingTime: 3600,
      level: 0.123456,
    }),
    keyboardLayout: () => ({ KeyA: 'q', KeyQ: 'a', Bad: '' }),
    share: async (data) => {
      shared.push(data);
    },
    watch: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const shown = await page(
    `<script>
    navigator.getBattery().then((b) =>
      console.log('battery', b.charging, b.chargingTime, b.dischargingTime, b.level));
    navigator.keyboard.getLayoutMap().then((m) =>
      console.log('layout', m.size, m.get('KeyA'), m.has('Bad')));
    const p = navigator.devicePosture;
    console.log('posture', p.type);
    p.onchange = () => console.log('moved', p.type);
    document.addEventListener('mouseup', () => {
      navigator.share({ title: 't', url: 'next.html' }).then(
        () => console.log('shared', 'yes'),
        (e) => console.log('shared', e.name));
    }, { once: true });
  </script>`,
    { devices },
  );
  assert.equal(await shown.until('battery'), 'false Infinity 3600 0.12');
  assert.equal(await shown.until('layout'), '2 q false');
  assert.equal(await shown.until('posture'), 'folded');
  posture = 'continuous';
  await act(async () => {
    for (const listener of listeners) listener('posture');
  });
  assert.equal(await shown.until('moved'), 'continuous');
  await shown.press();
  assert.equal(await shown.until('shared'), 'yes');
  assert.deepEqual(shared, [
    { title: 't', url: 'https://example.test/next.html' },
  ]);
});

test('a share with no share target is aborted, after the checks before it', async () => {
  const shown = await page(`<script>
    document.addEventListener('mouseup', () => {
      const first = navigator.share({ text: 'a' });
      navigator.share({ text: 'b' }).catch((e) => console.log('second', e.name));
      first.catch((e) => console.log('first', e.name));
    }, { once: true });
    try { navigator.canShare({ files: new File([''], 'x') }); }
    catch (e) { console.log('files', e.name); }
    console.log('can', navigator.canShare({ url: 'https://a.test/' }),
      navigator.canShare({ url: 'file:///etc/passwd' }), navigator.canShare({}));
  </script>`);
  assert.equal(await shown.until('files'), 'TypeError');
  assert.equal(await shown.until('can'), 'true false false');
  await shown.press();
  // one share at a time: the second is refused while the first is pending
  assert.equal(await shown.until('second'), 'InvalidStateError');
  assert.equal(await shown.until('first'), 'AbortError');
});

test('a context that is not secure has the members that are no secure context’s alone', async () => {
  const shown = await page(
    `<script>
    console.log('has', ['cpuPerformance', 'keyboard', 'devicePosture',
      'getBattery', 'share', 'userAgentData', 'virtualKeyboard']
      .filter((k) => k in navigator).join(',') || 'none');
    console.log('also', ['vibrate', 'connection', 'audioSession', 'scheduling',
      'getAutoplayPolicy'].filter((k) => k in navigator).join(','));
    console.log('globals', typeof Keyboard, typeof BatteryManager, typeof NetworkInformation);
  </script>`,
    { url: 'http://example.test/page.html' },
  );
  assert.equal(await shown.until('has'), 'none');
  assert.equal(
    await shown.until('also'),
    'vibrate,connection,audioSession,scheduling,getAutoplayPolicy',
  );
  assert.equal(await shown.until('globals'), 'undefined undefined function');
});

test('virtualKeyboardPolicy reflects its attribute, and forced-color-adjust computes', async () => {
  const shown = await page(`<div id="a" virtualkeyboardpolicy="MANUAL"></div>
    <div id="b" style="forced-color-adjust: none"><span id="c"></span></div>
    <script>
    console.log('policy', a.virtualKeyboardPolicy, b.virtualKeyboardPolicy || '-');
    a.virtualKeyboardPolicy = 'auto';
    console.log('set', a.getAttribute('virtualkeyboardpolicy'));
    console.log('adjust', getComputedStyle(b).forcedColorAdjust,
      getComputedStyle(c).forcedColorAdjust, getComputedStyle(a).forcedColorAdjust);
  </script>`);
  assert.equal(await shown.until('policy'), 'manual -');
  assert.equal(await shown.until('set'), 'auto');
  assert.equal(await shown.until('adjust'), 'none none auto');
});

test('no gamepad is read, and the interfaces a page looks for are there', async () => {
  // Gamepad, 4 to 7: with none connected `getGamepads()` is an empty list,
  // and a `GamepadEvent` a page makes carries none
  const shown = await page(`<script>
    const none = navigator.getGamepads();
    console.log('pads', Array.isArray(none), none.length, typeof ongamepadconnected,
      ongamepaddisconnected === null);
    const e = new GamepadEvent('gamepadconnected', { bubbles: true });
    console.log('event', e.gamepad, e.bubbles, e.type, e instanceof Event);
    const errors = [];
    for (const f of [() => new Gamepad(), () => new GamepadButton(),
      () => new GamepadEvent(), () => new GamepadEvent('x', { gamepad: {} }),
      () => Gamepad.prototype.id, () => GamepadEvent.prototype.gamepad]) {
      try { f(); errors.push('none'); } catch (x) { errors.push(x.name); }
    }
    console.log('errors', new Set(errors).size, errors[0]);
    let heard = 0;
    window.ongamepadconnected = () => { heard += 1; };
    dispatchEvent(new GamepadEvent('gamepadconnected'));
    console.log('heard', heard);
    const f = document.createElement('iframe');
    document.body.append(f);
    const theirs = f.contentWindow.navigator;
    f.remove();
    console.log('removed', theirs.getGamepads().length);
  </script>`);
  assert.equal(await shown.until('pads'), 'true 0 object true');
  assert.equal(await shown.until('event'), 'null true gamepadconnected true');
  assert.equal(await shown.until('errors'), '1 TypeError');
  assert.equal(await shown.until('heard'), '1');
  assert.equal(await shown.until('removed'), '0');
});

test('device memory is there where a host says it, a power of two, and a related app only at the top', async () => {
  const markup = `<iframe srcdoc="<p>in</p>"></iframe><script>
    const n = navigator;
    console.log('memory', 'deviceMemory' in n, n.deviceMemory);
    const worker = new Worker(URL.createObjectURL(new Blob([
      'postMessage([navigator.deviceMemory, "deviceMemory" in navigator].join(" "))'])));
    worker.onmessage = (e) => console.log('worker', e.data);
    n.getInstalledRelatedApps().then((a) => console.log('apps', Array.isArray(a), a.length));
    onload = () => frames[0].navigator.getInstalledRelatedApps()
      .catch((e) => console.log('framed', e.name));
  </script>`;
  const silent = await page(markup);
  assert.equal(await silent.until('memory'), 'false undefined');
  assert.equal(await silent.until('worker'), 'false');
  assert.equal(await silent.until('apps'), 'true 0');
  assert.equal(await silent.until('framed'), 'InvalidStateError');
  cleanup();
  for (const [gib, told] of [
    [36, 8],
    [5, 4],
    [0.1, 0.25],
  ]) {
    const shown = await page(markup, { devices: { deviceMemory: () => gib } });
    assert.equal(await shown.until('memory'), `true ${told}`);
    assert.equal(await shown.until('worker'), `${told} true`);
    cleanup();
  }
});

test('a private token is validated, none is had, and a request for one is refused', async () => {
  const shown = await page(`<script>
    const issuers = ['https://issuer.example'];
    const made = (token) => {
      try { new Request('/x', { privateToken: token }); return 'ok'; }
      catch (e) { return e.name; }
    };
    const record = { version: 1, operation: 'send-redemption-record' };
    console.log('request', [
      made({ ...record, issuers }),
      made({ ...record, issuers: ['http://localhost'] }),
      made(record), made({ ...record, issuers: [] }),
      made({ ...record, issuers: ['http://issuer.example'] }),
      made({ ...record, issuers: [3] }),
      made({ version: 1, operation: 'token-request', refreshPolicy: 'x' }),
      made({ operation: 'token-request' }),
    ].join(' '));
    const xhr = new XMLHttpRequest();
    const set = (token) => {
      try { xhr.setPrivateToken(token); return 'ok'; } catch (e) { return e.name; }
    };
    const unopened = set({ version: 1, operation: 'token-request' });
    xhr.open('GET', '/x');
    console.log('xhr', unopened, set({ ...record, issuers }), set(record));
    const said = (p) => p.then(String, (e) => e.name);
    Promise.all([
      said(document.hasPrivateToken(issuers[0])),
      said(document.hasRedemptionRecord(issuers[0])),
      said(document.hasPrivateToken('nope')),
      said(document.hasPrivateToken()),
      said(fetch('/x', { privateToken: { version: 1, operation: 'token-request' } })),
    ]).then((all) => console.log('had', all.join(' ')));
  </script>`);
  assert.equal(
    await shown.until('request'),
    'ok ok TypeError TypeError TypeError TypeError TypeError TypeError',
  );
  assert.equal(await shown.until('xhr'), 'InvalidStateError ok TypeError');
  assert.equal(
    await shown.until('had'),
    'false false TypeError TypeError NotAllowedError',
  );
});

test('navigator.preferences sets what the reader prefers for its document', async () => {
  const shown = await page(`<style>
    p { color: rgb(1, 1, 1) }
    @media (prefers-contrast: more) { p { color: rgb(2, 2, 2) } }
    @media (prefers-contrast) and (not (prefers-contrast: more)) { p { color: rgb(3, 3, 3) } }
    @media not (prefers-reduced-data: no-preference) { p { color: rgb(4, 4, 4) } }
  </style><p id="p">x</p><script>
    const all = navigator.preferences;
    const ink = () => getComputedStyle(p).color;
    const holds = (q) => matchMedia(q).matches;
    (async () => {
      const { contrast, colorScheme, reducedData, reducedMotion } = all;
      let told = 0;
      contrast.onchange = () => told++;
      console.log('first', all === navigator.preferences, contrast === all.contrast,
        contrast.override, contrast.value, contrast.validValues.join(), ink());
      await contrast.requestOverride('no-preference');
      const same = told;
      await contrast.requestOverride('more');
      console.log('more', same, told, contrast.override, contrast.value, holds('(prefers-contrast)'), ink());
      await contrast.requestOverride('less');
      console.log('less', holds('(prefers-contrast: more)'), ink());
      const e = await contrast.requestOverride('custom').catch((e) => e);
      console.log('refused', e instanceof DOMException, contrast.override);
      await contrast.requestOverride('');
      contrast.clearOverride();
      console.log('cleared', told, contrast.override, contrast.value, ink());
      await reducedData.requestOverride('reduce');
      await reducedMotion.requestOverride('reduce');
      await colorScheme.requestOverride('dark');
      console.log('rest', ink(), holds('(prefers-reduced-motion)'), holds('(prefers-reduced-transparency)'),
        holds('(prefers-color-scheme: dark)'), colorScheme.value);
      const frame = document.body.appendChild(document.createElement('iframe'));
      const inFrame = (q) => frame.contentWindow.matchMedia(q).matches;
      console.log('frame', inFrame('(prefers-reduced-motion)'), inFrame('(prefers-reduced-data)'), inFrame('(prefers-contrast)'));
    })();
  </script>`);
  assert.equal(
    await shown.until('first'),
    'true true null no-preference more,less,no-preference rgb(1, 1, 1)',
  );
  assert.equal(await shown.until('more'), '1 2 more more true rgb(2, 2, 2)');
  assert.equal(await shown.until('less'), 'false rgb(3, 3, 3)');
  assert.equal(await shown.until('refused'), 'true less');
  assert.equal(
    await shown.until('cleared'),
    '4 null no-preference rgb(1, 1, 1)',
  );
  assert.equal(await shown.until('rest'), 'rgb(4, 4, 4) true false true dark');
  assert.equal(await shown.until('frame'), 'true true false');
});
