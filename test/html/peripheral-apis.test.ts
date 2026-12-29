// `<Html scripts>` and what a page asks of hardware this engine has none of
// (`peripheral-apis.ts`): a presentation display, MIDI ports, a compositor's
// ink trail, a captured tab. Each answers that there is none,
// after the checks its specification makes first.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlPermissions,
  HtmlPermissionState,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

function permissions(
  held: Record<string, HtmlPermissionState> = {},
): HtmlPermissions {
  return {
    state: (name: string) => held[name] ?? 'denied',
    request: (name: string) => Promise.resolve(held[name] ?? 'denied'),
    watch: () => () => {},
  };
}

/** A page whose scripts run, and what they log. */
async function page(
  markup: string,
  options: { permissions?: HtmlPermissions; url?: string } = {},
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: options.url ?? PAGE,
      'data-testname': 'doc',
      scripts: {
        ...(options.permissions && { permissions: options.permissions }),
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

test('a presentation request finds no display, after the checks before it', async () => {
  const shown = await page(`<script>
    const names = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.name; } };
    console.log('made', names(() => new PresentationRequest('next.html')),
      names(() => new PresentationRequest([])),
      names(() => new PresentationRequest('https://@')),
      names(() => new PresentationRequest('unsupported://x')),
      names(() => new PresentationRequest('http://example.org/')));
    const request = new PresentationRequest(['unsupported://x', 'next.html']);
    navigator.presentation.defaultRequest = request;
    console.log('default', navigator.presentation.defaultRequest === request,
      navigator.presentation.receiver, names(() => { navigator.presentation.defaultRequest = {}; }));
    Promise.all([request.getAvailability(), request.getAvailability()]).then(([a, b]) =>
      console.log('availability', a === b, a.value, a instanceof PresentationAvailability));
    request.start().catch((e) => console.log('no gesture', e.name));
    request.reconnect('x').catch((e) => console.log('reconnect', e.name));
    document.addEventListener('mouseup', () => {
      new PresentationRequest('next.html').start().catch((e) => console.log('gesture', e.name));
    }, { once: true });
    const close = new PresentationConnectionCloseEvent('close', { reason: 'wentaway' });
    console.log('close event', close.reason, JSON.stringify(close.message),
      names(() => new PresentationConnectionCloseEvent('close', { reason: 'x' })));
  </script>`);
  assert.equal(
    await shown.until('made'),
    'ok NotSupportedError SyntaxError NotSupportedError SecurityError',
  );
  assert.equal(await shown.until('default'), 'true null TypeError');
  assert.equal(await shown.until('availability'), 'true false true');
  assert.equal(await shown.until('no gesture'), 'InvalidAccessError');
  assert.equal(await shown.until('reconnect'), 'NotFoundError');
  await shown.press();
  assert.equal(await shown.until('gesture'), 'NotFoundError');
  assert.equal(await shown.until('close event'), 'wentaway "" TypeError');
});

test('MIDI access is the permission’s, and has no ports', async () => {
  const granted = await page(
    `<script>
    navigator.requestMIDIAccess({ sysex: true }).then((access) =>
      console.log('access', access.inputs.size, access.outputs.size,
        access.sysexEnabled, access instanceof MIDIAccess));
    const message = new MIDIMessageEvent('midimessage', { data: new Uint8Array([144]) });
    console.log('event', message.data[0], new MIDIConnectionEvent('x').port);
  </script>`,
    { permissions: permissions({ midi: 'granted' }) },
  );
  assert.equal(await granted.until('access'), '0 0 true true');
  assert.equal(await granted.until('event'), '144 null');
  cleanup();
  const denied = await page(
    `<script>
    navigator.requestMIDIAccess().catch((e) => console.log('refused', e.name));
  </script>`,
  );
  assert.equal(await denied.until('refused'), 'SecurityError');
});

test('a serial port is none to be had, after the checks before it', async () => {
  const shown = await page(`<script>
    console.log('serial', navigator.serial === navigator.serial,
      navigator.serial instanceof Serial, typeof SerialPort, Serial.prototype.requestPort.length);
    navigator.serial.getPorts().then((ports) => console.log('ports', ports.length));
    navigator.serial.requestPort({ filters: [{}] }).catch((e) => console.log('empty filter', e.name));
    navigator.serial.requestPort({ filters: [{ usbProductId: 1 }] })
      .catch((e) => console.log('product alone', e.name));
    navigator.serial.requestPort().catch((e) => console.log('no gesture', e.name));
    document.addEventListener('mouseup', () => {
      navigator.serial.requestPort({ filters: [{ usbVendorId: 1 }] })
        .catch((e) => console.log('gesture', e.name));
    }, { once: true });
  </script>`);
  assert.equal(await shown.until('serial'), 'true true function 0');
  assert.equal(await shown.until('ports'), '0');
  assert.equal(await shown.until('empty filter'), 'TypeError');
  assert.equal(await shown.until('product alone'), 'TypeError');
  assert.equal(await shown.until('no gesture'), 'SecurityError');
  await shown.press();
  assert.equal(await shown.until('gesture'), 'NotFoundError');
});

test('an ink presenter checks what it is handed and draws nothing', async () => {
  const shown = await page(`<canvas id="area"></canvas><script>
    const style = { color: 'green', diameter: 3 };
    navigator.ink.requestPresenter({ presentationArea: area }).then((p) => {
      console.log('presenter', p.presentationArea === area);
      try { p.updateInkTrailStartPoint(new PointerEvent('pointermove'), style); }
      catch (e) { console.log('untrusted', e.name); }
    });
    navigator.ink.requestPresenter('nope').catch((e) => console.log('bad param', e.name));
    const loose = document.createElement('canvas');
    navigator.ink.requestPresenter({ presentationArea: loose })
      .catch((e) => console.log('not in the document', e.name));
  </script>`);
  assert.equal(await shown.until('presenter'), 'true');
  assert.equal(await shown.until('untrusted'), 'NotAllowedError');
  assert.equal(await shown.until('bad param'), 'TypeError');
  assert.equal(await shown.until('not in the document'), 'NotAllowedError');
});

test('a crop target and a capture handle configuration', async () => {
  const shown = await page(`<div id="a"></div><div id="b"></div><script>
    Promise.all([CropTarget.fromElement(a), CropTarget.fromElement(b), CropTarget.fromElement(a)])
      .then(([x, y, z]) => console.log('targets', x !== y, x === z, String(x)));
    CropTarget.fromElement(1).catch((e) => console.log('no element', e.name));
    const set = (config) => {
      try { navigator.mediaDevices.setCaptureHandleConfig(config); return 'ok'; }
      catch (e) { return e.name; }
    };
    console.log('handle', set({ handle: 'x'.repeat(1024) }), set({ handle: 'x'.repeat(1025) }),
      set({ permittedOrigins: ['*'] }), set({ permittedOrigins: ['*', 'https://a.test'] }));
  </script>`);
  assert.equal(await shown.until('targets'), 'true true [object CropTarget]');
  assert.equal(await shown.until('no element'), 'TypeError');
  assert.equal(
    await shown.until('handle'),
    'ok TypeError ok NotSupportedError',
  );
});

test('no USB or HID device is found, after the checks before it', async () => {
  const shown = await page(`<script>
    const usb = (options) => navigator.usb.requestDevice(options).then(() => 'ok', (e) => e.name);
    const hid = (options) =>
      navigator.hid.requestDevice(options).then((d) => 'none ' + d.length, (e) => e.name);
    navigator.usb.getDevices().then((d) => console.log('usb', d.length));
    usb({ filters: [] }).then((r) => console.log('unasked', r));
    document.addEventListener('mouseup', async () => {
      console.log('usb asked', await usb({ filters: [] }), await usb({}),
        await usb({ filters: [{ productId: 1 }] }),
        await usb({ filters: [], exclusionFilters: [{ protocolCode: 1 }] }));
      console.log('hid asked', await hid({ filters: [{ productId: 1 }] }), await hid({}),
        await hid({ filters: [], exclusionFilters: [] }), await hid({ filters: [] }));
    }, { once: true });
    const packet = new USBIsochronousInTransferPacket('stall');
    const made = new USBIsochronousInTransferResult([packet]);
    console.log('made', made.packets[0] === packet, made.data,
      new USBOutTransferResult('ok', 42).bytesWritten);
    try { new USBInTransferResult('lost'); } catch (e) { console.log('no status', e.name); }
  </script>`);
  assert.equal(await shown.until('usb'), '0');
  assert.equal(await shown.until('unasked'), 'SecurityError');
  assert.equal(await shown.until('made'), 'true null 42');
  assert.equal(await shown.until('no status'), 'TypeError');
  await shown.press();
  assert.equal(
    await shown.until('usb asked'),
    'NotFoundError TypeError TypeError TypeError',
  );
  assert.equal(
    await shown.until('hid asked'),
    'TypeError TypeError TypeError none 0',
  );
});
