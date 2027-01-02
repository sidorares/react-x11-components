// `<Html scripts>` and what a page asks of the machine and of who uses it
// (`machine-apis.ts`): each the host's to answer through `devices`, and a
// browser's refusal where the host says nothing.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import {
  act,
  cleanup,
  fireEvent,
  renderX11,
  screen,
  userEvent,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlDevices,
  HtmlIdleState,
  HtmlPermissionState,
  HtmlScreen,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** How long a line may take to come: only a failure waits it out. A worker's
 *  comes after its thread has loaded its modules, seconds on a busy runner. */
const WAIT_MS = 30_000;

/** A page whose scripts run, and what they log after a tag. */
async function page(
  script: string,
  options: {
    devices?: HtmlDevices;
    granted?: Record<string, HtmlPermissionState>;
    url?: string;
  } = {},
) {
  const logs: string[] = [];
  const granted = options.granted ?? {};
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><p>text</p><script>
        const log = (...said) => console.log(said.join(' '));
        const failed = (tag) => (e) => log(tag, e.name);
        const pressed = (fn) =>
          document.addEventListener('mouseup', fn, { once: true });
        ${script}</script></body>`,
      partial: false,
      baseUrl: options.url ?? 'https://example.test/page.html',
      'data-testname': 'doc',
      scripts: {
        ...(options.devices && { devices: options.devices }),
        permissions: {
          state: (name: string) => granted[name] ?? 'denied',
          request: (name: string) => {
            if (granted[name] === 'prompt') granted[name] = 'granted';
            return Promise.resolve(granted[name] ?? 'denied');
          },
        },
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  return {
    logs,
    press: () =>
      act(async () => {
        fireEvent.mouseDown(node);
        fireEvent.mouseUp(node);
      }),
    /** What is logged after `tag`, once it is. */
    async until(tag: string): Promise<string> {
      const end = Date.now() + WAIT_MS;
      while (Date.now() < end) {
        const found = logs.find((l) => l.startsWith(`${tag} `));
        if (found) return found.slice(tag.length + 1);
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      return assert.fail(`no '${tag}' in ${JSON.stringify(logs)}`);
    },
  };
}

test('with no seams each answers as a browser whose user said no', async () => {
  const shown = await page(`
    log('there', typeof IdleDetector, typeof queryLocalFonts,
      typeof getScreenDetails, 'managed' in navigator, 'setAppBadge' in navigator,
      'hid' in navigator, typeof OTPCredential);
    log('not there', typeof EyeDropper, 'contacts' in navigator, typeof ContactsManager);
    new IdleDetector().start().catch(failed('idle'));
    queryLocalFonts().catch(failed('fonts'));
    getScreenDetails().catch(failed('screens'));
    log('extended', screen.isExtended);
    navigator.managed.getManagedConfiguration(['a']).catch(failed('managed'));
    navigator.managed.getManagedConfiguration(-1).catch(failed('no keys'));
    navigator.setAppBadge(3).then((v) => log('badge', String(v)));
    navigator.setAppBadge(-1).catch(failed('bad badge'));
    navigator.hid.getDevices().then((d) => log('hid', d.length));
    navigator.hid.requestDevice({ filters: [] }).catch(failed('hid unasked'));
  `);
  assert.equal(
    await shown.until('there'),
    'function function function true true true function',
  );
  assert.equal(await shown.until('not there'), 'undefined false undefined');
  assert.equal(await shown.until('idle'), 'NotAllowedError');
  assert.equal(await shown.until('fonts'), 'NotAllowedError');
  assert.equal(await shown.until('screens'), 'NotAllowedError');
  assert.equal(await shown.until('extended'), 'false');
  assert.equal(await shown.until('managed'), 'NotAllowedError');
  assert.equal(await shown.until('no keys'), 'TypeError');
  assert.equal(await shown.until('badge'), 'undefined');
  assert.equal(await shown.until('bad badge'), 'TypeError');
  assert.equal(await shown.until('hid'), '0');
  assert.equal(await shown.until('hid unasked'), 'SecurityError');
});

test('an insecure page has none of them', async () => {
  const shown = await page(
    `log('there', typeof IdleDetector, typeof queryLocalFonts,
      typeof getScreenDetails, 'managed' in navigator, 'setAppBadge' in navigator,
      'hid' in navigator, 'isExtended' in screen);`,
    { url: 'http://example.test/', devices: { fonts: async () => [] } },
  );
  assert.equal(
    await shown.until('there'),
    'undefined undefined undefined false false false false',
  );
});

test('an idle detector is told as its host is, until it is aborted', async () => {
  let tell: ((state: HtmlIdleState) => void) | null = null;
  const asked: number[] = [];
  const shown = await page(
    `const stop = new AbortController();
    const detector = new IdleDetector();
    detector.onchange = () => log(detector.userState, detector.screenState);
    new IdleDetector().start({ threshold: 59999 }).catch(failed('threshold'));
    detector.start({ threshold: 90000, signal: stop.signal })
      .then(() => log('started', detector.userState));
    detector.start().catch(failed('twice'));
    pressed(() => { stop.abort(); log('aborted', '1'); });`,
    {
      granted: { 'idle-detection': 'granted' },
      devices: {
        idle: {
          watch(threshold, listener) {
            asked.push(threshold);
            tell = listener;
            listener({ user: 'active', screen: 'unlocked' });
            return () => void (tell = null);
          },
        },
      },
    },
  );
  assert.equal(await shown.until('threshold'), 'TypeError');
  assert.equal(await shown.until('twice'), 'InvalidStateError');
  assert.equal(await shown.until('started'), 'active');
  assert.equal(await shown.until('active'), 'unlocked');
  tell!({ user: 'idle', screen: 'locked' });
  assert.equal(await shown.until('idle'), 'locked');
  assert.deepEqual(asked, [90000]);
  await shown.press();
  await shown.until('aborted');
  assert.equal(tell, null);
});

test('the fonts there are, sorted and by name, and a font’s file', async () => {
  const font = (postscriptName: string) => ({
    postscriptName,
    fullName: `${postscriptName} Regular`,
    family: postscriptName,
    style: 'Regular',
    bytes: async () => new Uint8Array([0, 1, 0, 0]),
  });
  const shown = await page(
    `(async () => {
      const all = await queryLocalFonts();
      log('all', all.map((f) => f.postscriptName), all[0] instanceof FontData);
      const [one] = await queryLocalFonts({ postscriptNames: ['Beta', 'None'] });
      const file = await one.blob();
      log('one', one.fullName, file.type, file.size);
      log('none', (await queryLocalFonts({ postscriptNames: [] })).length);
    })();`,
    {
      granted: { 'local-fonts': 'granted' },
      devices: { fonts: async () => [font('Beta'), font('Alpha')] },
    },
  );
  assert.equal(await shown.until('all'), 'Alpha,Beta true');
  assert.equal(
    await shown.until('one'),
    'Beta Regular application/octet-stream 4',
  );
  assert.equal(await shown.until('none'), '0');
});

test('an eyedropper needs a press, and gives a colour or up', async () => {
  const picks: (string | null)[] = ['#AABBCC', null];
  const shown = await page(
    `new EyeDropper().open().catch(failed('unasked'));
    pressed(async () => {
      const first = new EyeDropper().open();
      new EyeDropper().open().catch(failed('both'));
      log('picked', (await first).sRGBHex);
      new EyeDropper().open().catch(failed('gave up'));
      const signal = AbortSignal.abort();
      new EyeDropper().open({ signal }).catch(failed('aborted'));
    });`,
    { devices: { eyeDropper: async () => picks.shift() ?? null } },
  );
  assert.equal(await shown.until('unasked'), 'NotAllowedError');
  await shown.press();
  assert.equal(await shown.until('both'), 'InvalidStateError');
  assert.equal(await shown.until('picked'), '#aabbcc');
  assert.equal(await shown.until('gave up'), 'AbortError');
  assert.equal(await shown.until('aborted'), 'AbortError');
});

test('a contact is told only as what the page asked of it', async () => {
  const shown = await page(
    `navigator.contacts.select(['name']).catch(failed('unasked'));
    pressed(async () => {
      navigator.contacts.select(['photo']).catch(failed('no such'));
      const told = await navigator.contacts.select(['name', 'tel', 'address']);
      log('chosen', told.length, JSON.stringify(told[0].name), told[0].tel.length,
        told[0].address[0].city, told[0].address[0].region === '', Object.keys(told[0]).join());
    });`,
    {
      devices: {
        contacts: {
          properties: () => ['name', 'email', 'tel', 'address'],
          select: async () => [
            {
              name: ['Ada'],
              email: ['ada@example.test'],
              address: [{ city: 'London' }],
            },
            { name: ['Grace'] },
          ],
        },
      },
    },
  );
  assert.equal(await shown.until('unasked'), 'SecurityError');
  await shown.press();
  assert.equal(await shown.until('no such'), 'TypeError');
  assert.equal(
    await shown.until('chosen'),
    '1 ["Ada"] 0 London true address,name,tel',
  );
});

test('a managed configuration and a badge are the origin’s', async () => {
  const badges: unknown[] = [];
  let moved: ((what: 'managed') => void) | null = null;
  const shown = await page(
    `navigator.managed.onmanagedconfigurationchange = () => log('moved', '1');
    navigator.managed.getManagedConfiguration(['a', 'c'])
      .then((v) => log('managed', JSON.stringify(v)));
    (async () => {
      await navigator.setAppBadge();
      await navigator.setAppBadge(10.6);
      await navigator.setAppBadge(0);
      log('badged', '1');
    })();`,
    {
      devices: {
        managed: async (_keys, origin) => ({ a: { x: 1 }, b: 2, c: origin }),
        badge: (badge, origin) => void badges.push(badge, origin),
        watch: (listener) => {
          moved = listener;
          return () => {};
        },
      },
    },
  );
  assert.equal(
    await shown.until('managed'),
    '{"a":{"x":1},"c":"https://example.test"}',
  );
  await shown.until('badged');
  const at = 'https://example.test';
  assert.deepEqual(badges, ['flag', at, 10, at, null, at]);
  moved!('managed');
  await shown.until('moved');
});

test('the screens there are, and each as it moves', async () => {
  const one: HtmlScreen = { left: 0, top: 0, width: 800, height: 600 };
  let screens: HtmlScreen[] = [
    { ...one, primary: true, label: 'Built in', internal: true },
    {
      ...one,
      left: 800,
      avail: { left: 800, top: 20, width: 800, height: 580 },
    },
  ];
  let moved: ((what: 'screens') => void) | null = null;
  const shown = await page(
    `(async () => {
      const details = await getScreenDetails();
      const [first, second] = details.screens;
      log('extended', screen.isExtended, details.screens.length);
      log('first', first === details.currentScreen, first.label, first.isInternal,
        first instanceof ScreenDetailed, first instanceof Screen, first.width);
      log('second', second.left, second.availTop, second.availHeight, second.isPrimary);
      log('same', details === await getScreenDetails());
      details.onscreenschange = () =>
        log('now', details.screens.length, details.screens[0] === first);
    })();`,
    {
      granted: { 'window-management': 'granted' },
      devices: {
        screens: () => screens,
        watch: (listener) => {
          moved = listener;
          return () => {};
        },
      },
    },
  );
  assert.equal(await shown.until('extended'), 'true 2');
  assert.equal(await shown.until('first'), 'true Built in true true true 800');
  assert.equal(await shown.until('second'), '800 20 580 false');
  assert.equal(await shown.until('same'), 'true');
  screens = [screens[0]];
  moved!('screens');
  assert.equal(await shown.until('now'), '1 true');
});

test('a frame asks in its own document, and nothing once it is gone', async () => {
  const shown = await page(
    `const frame = document.body.appendChild(document.createElement('iframe'));
    const win = frame.contentWindow;
    const { IdleDetector: Detector, queryLocalFonts: fonts, getScreenDetails: details } = win;
    (async () => {
      const told = await win.getScreenDetails();
      log('in', told.screens.length, 'EyeDropper' in win);
      const detector = new Detector();
      frame.remove();
      log('out', told.screens.length, told.currentScreen);
      detector.start().catch(failed('idle'));
      fonts().catch(failed('fonts'));
      details().catch(failed('screens'));
      Detector.requestPermission().catch(failed('asked'));
    })();`,
    {
      granted: {
        'window-management': 'granted',
        'idle-detection': 'granted',
        'local-fonts': 'granted',
      },
    },
  );
  assert.equal(await shown.until('in'), '1 false');
  assert.equal(await shown.until('out'), '0 ');
  for (const tag of ['idle', 'fonts', 'screens', 'asked']) {
    assert.equal(await shown.until(tag), 'InvalidStateError', tag);
  }
});

test('what made an event of the user’s, and a code that never comes', async () => {
  const shown = await page(
    `pressed((e) => log('mouse', e.sourceCapabilities instanceof InputDeviceCapabilities,
      e.sourceCapabilities.firesTouchEvents));
    const made = new InputDeviceCapabilities({ firesTouchEvents: true });
    log('made', new UIEvent('x', { sourceCapabilities: made }).sourceCapabilities === made,
      new MouseEvent('x').sourceCapabilities === null);
    const stop = new AbortController();
    navigator.credentials.get({ otp: { transport: ['sms'] }, signal: stop.signal })
      .catch(failed('code'));
    navigator.credentials.get({ otp: { transport: ['post'] } }).catch(failed('transport'));
    setTimeout(() => stop.abort(), 1);`,
  );
  assert.equal(await shown.until('made'), 'true true');
  assert.equal(await shown.until('code'), 'AbortError');
  assert.equal(await shown.until('transport'), 'TypeError');
  await shown.press();
  assert.equal(await shown.until('mouse'), 'true false');
});

test('a focus event says what device moved the focus, and nothing where a script did', async () => {
  const shown = await page(
    `const [first, second] = ['first', 'second'].map((id) => {
      const field = document.body.appendChild(document.createElement('input'));
      for (const type of ['focus', 'blur']) {
        field.addEventListener(type, (e) =>
          log(type + '-' + id, String(e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)));
      }
      return field;
    });
    first.focus();
    // asked of what has the focus already, which moves nothing
    first.focus();`,
  );
  assert.equal(await shown.until('focus-first'), 'null');
  await userEvent.tab();
  assert.equal(await shown.until('blur-first'), 'false');
  assert.equal(await shown.until('focus-second'), 'false');
  shown.logs.length = 0;
  await userEvent.tab({ shift: true });
  assert.equal(await shown.until('focus-first'), 'false');
});

test('a dedicated worker’s detector and badge are its page’s', async () => {
  const badges: unknown[] = [];
  const shown = await page(
    `const code = \`
      const detector = new IdleDetector();
      detector.onchange = () => postMessage('idle ' + detector.userState);
      detector.start().catch((e) => postMessage('idle ' + e.name));
      navigator.setAppBadge(4).then(() => postMessage('badge ' + ('managed' in navigator)));
      navigator.hid.getDevices().then((d) =>
        postMessage('hid ' + d.length + ' ' + ('requestDevice' in navigator.hid)));
    \`;
    const worker = new Worker(URL.createObjectURL(new Blob([code])));
    worker.onmessage = (e) => log(e.data);`,
    {
      granted: { 'idle-detection': 'granted' },
      devices: {
        idle: {
          watch(_threshold, listener) {
            listener({ user: 'idle', screen: 'unlocked' });
            return () => {};
          },
        },
        badge: (badge) => void badges.push(badge),
      },
    },
  );
  assert.equal(await shown.until('idle'), 'idle');
  assert.equal(await shown.until('badge'), 'false');
  assert.equal(await shown.until('hid'), '0 false');
  assert.deepEqual(badges, [4]);
});

test('an interface is made as it is first read, and is a property from then on', async () => {
  const shown = await page(`
    const names = ['IdleDetector', 'ScreenDetails', 'HID', 'USB'];
    const made = (name, of = window) => 'value' in Object.getOwnPropertyDescriptor(of, name);
    log('before', names.every((name) => name in window), names.some((name) => made(name)));
    USB = 1;
    log('put', made('USB'), USB, made('HID'), Object.keys(window).includes('HID'));
    log('native', String(HID).includes('[native code]'),
      String(HID.prototype.getDevices).includes('[native code]'));
    log('together', made('HID'), made('HIDDevice'), made('IdleDetector'), USB);
    log('same', navigator.hid instanceof HID, new IdleDetector() instanceof EventTarget,
      IdleDetector === IdleDetector, made('ScreenDetails'));
    const win = document.body.appendChild(document.createElement('iframe')).contentWindow;
    log('frame', win.HID === HID, win.IdleDetector === IdleDetector,
      win.IdleDetector === win.IdleDetector, new win.IdleDetector() instanceof IdleDetector);
  `);
  assert.equal(await shown.until('before'), 'true false');
  assert.equal(await shown.until('put'), 'true 1 false false');
  assert.equal(await shown.until('native'), 'true true');
  assert.equal(await shown.until('together'), 'true true false 1');
  assert.equal(await shown.until('same'), 'true true true true');
  assert.equal(await shown.until('frame'), 'true false true true');
});

test('a page’s detectors are there only where the host has one, and are handed a picture’s pixels', async () => {
  const asked: unknown[] = [];
  const shown = await page(
    `(async () => {
    log('there', typeof FaceDetector, typeof BarcodeDetector, typeof TextDetector);
    log('formats', await BarcodeDetector.getSupportedFormats());
    var canvas = document.createElement('canvas');
    canvas.width = 2; canvas.height = 1;
    var x = canvas.getContext('2d');
    x.fillStyle = '#00ff00'; x.fillRect(0, 0, 2, 1);
    var found = await new BarcodeDetector({ formats: ['qr_code'] }).detect(canvas);
    log('found', found.length, found[0].rawValue, found[0].format, found[0].cornerPoints.length,
      found[0].boundingBox instanceof DOMRectReadOnly, found[0].boundingBox.right);
    canvas.width = 0;
    log('no size', (await new BarcodeDetector().detect(canvas)).length);
    function threw(f) { try { f(); return 'none'; } catch (e) { return e.name; } }
    log('threw', threw(function () { new BarcodeDetector({ formats: [] }); }),
      threw(function () { new BarcodeDetector({ formats: ['unknown'] }); }),
      await TextDetector.create().catch(function (e) { return e.name; }),
      await new TextDetector().detect({}).catch(function (e) { return e.name; }),
      await new TextDetector().detect(new Blob(['x'])).catch(function (e) { return e.name; }),
      'value' in Object.getOwnPropertyDescriptor(window, 'TextDetector'));
    })();
    `,
    {
      devices: {
        shapes: {
          barcodes: {
            formats: async () => ['qr_code', 'unknown', 'of_ours'],
            detect: async (image, options) => {
              asked.push([image.width, image.height, [...image.data], options]);
              return [
                {
                  rawValue: 'hello',
                  format: 'qr_code',
                  boundingBox: { x: 1, y: 2, width: 3, height: 4 },
                  cornerPoints: [{ x: 1, y: 2 }],
                },
              ];
            },
          },
          text: { ready: async () => false, detect: async () => [] },
        },
      },
    },
  );
  for (const [name, said] of [
    ['there', 'undefined function function'],
    ['formats', 'qr_code'],
    ['found', '1 hello qr_code 1 true 4'],
    ['no size', '0'],
    [
      'threw',
      'TypeError TypeError NotSupportedError TypeError NotSupportedError true',
    ],
  ]) {
    assert.equal(await shown.until(name), said);
  }
  assert.deepEqual(asked, [
    [2, 1, [0, 255, 0, 255, 0, 255, 0, 255], { formats: ['qr_code'] }],
  ]);
});
