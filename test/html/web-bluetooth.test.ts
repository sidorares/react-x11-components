// `<Html scripts>` and `navigator.bluetooth` over a host's devices
// (`scripts/bluetooth.ts`, `scripts/bluetooth-apis.ts`).
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlBluetooth } from '../../src/html/index.js';
import { bluetoothFilterMatches } from '../../src/html/scripts/bluetooth.js';
import type { BluetoothFilter } from '../../src/html/scripts/bluetooth.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FakeBluetooth } from '../fake-bluetooth.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const HEART = '0000180d-0000-1000-8000-00805f9b34fb';
const HID = '00001812-0000-1000-8000-00805f9b34fb';

const nearby = (): FakeBluetooth => {
  const bluetooth = new FakeBluetooth();
  bluetooth.add({ id: 'aa', name: 'Band', services: [HEART] });
  bluetooth.add({ id: 'bb', name: 'Keys', services: [HID] });
  return bluetooth;
};

/** What a page logs by `say(name, value)`, over `bluetooth`. */
async function page(
  script: string,
  bluetooth?: HtmlBluetooth,
  options: { url?: string; headers?: [string, string][] } = {},
) {
  const logs: string[] = [];
  const view = await renderX11(
    h(Html, {
      source: `<!doctype html><html><body><script>
        var say = function (name, value) { console.log(name + ' ' + JSON.stringify(value)); };
        var failed = function (e) { return e.name + ': ' + e.message; };
        var pressed = function (fn) { addEventListener('mousedown', fn); };
        ${script}</script></body></html>`,
      partial: false,
      baseUrl: options.url ?? 'https://example.test/page.html',
      ...(options.headers && { headers: options.headers }),
      'data-testname': 'doc',
      scripts: {
        devices: bluetooth ? { bluetooth } : {},
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  return {
    view,
    logs,
    async until(name: string): Promise<unknown> {
      const end = Date.now() + 5000;
      const at = () => logs.findIndex((l) => l.startsWith(`log: ${name} `));
      while (at() < 0 && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 2)));
      }
      assert.ok(at() >= 0, `no "${name}" in:\n${logs.join('\n')}`);
      const [line] = logs.splice(at(), 1);
      return JSON.parse(line.slice(`log: ${name} `.length));
    },
    async press() {
      await act(async () => {
        fireEvent.mouseDown(node, {});
        fireEvent.mouseUp(node, {});
      });
    },
  };
}

test('with no host devices a page finds no adapter and is given no device', async () => {
  const p = await page(
    `navigator.bluetooth.getAvailability().then(function (v) { say('there', v); });
     navigator.bluetooth.getDevices().then(function (v) { say('known', v.length); });
     pressed(function () {
       navigator.bluetooth.requestDevice({ acceptAllDevices: true }).catch(function (e) { say('none', failed(e)); });
     }); say('ready', 1);`,
  );
  assert.equal(await p.until('there'), false);
  assert.equal(await p.until('known'), 0);
  await p.until('ready');
  await p.press();
  assert.equal(
    await p.until('none'),
    'NotFoundError: Bluetooth adapter not available.',
  );
});

test('a page is handed the device its user chose, by an id of its own, and knows it again', async () => {
  const bluetooth = nearby();
  const shown: string[][] = [];
  bluetooth.choosing = async (devices) => {
    shown.push(devices.map((d) => d.id));
    return devices[0] ?? null;
  };
  const script = `
    var nav = navigator.bluetooth;
    nav.requestDevice({ acceptAllDevices: true }).catch(function (e) { say('early', e.name); });
    var ask = function (o) { return nav.requestDevice(o); };
    pressed(function () {
      ask({ filters: [{ services: ['heart_rate'] }] }).then(function (d) {
        return ask({ filters: [{ namePrefix: 'Ba' }] }).then(function (same) {
          return nav.getDevices().then(function (all) {
            say('device', [d.name, d === same, all.length, all[0] === d, d.gatt.connected, d.gatt.device === d]);
            say('id', d.id);
          });
        });
      }).catch(function (e) { say('device', failed(e)); });
    }); say('ready', 1);`;
  const p = await page(script, bluetooth);
  assert.equal(await p.until('early'), 'SecurityError', 'no gesture');
  await p.until('ready');
  await p.press();
  assert.deepEqual(await p.until('device'), [
    'Band',
    true,
    1,
    true,
    false,
    true,
  ]);
  const id = await p.until('id');
  assert.notEqual(id, 'aa');
  // a chooser shows what the filters let through
  assert.deepEqual(shown, [['aa'], ['aa']]);
  cleanup();

  // another page of the origin knows it, and another origin does not
  const known = `navigator.bluetooth.getDevices().then(function (all) { say('known', all.map(function (d) { return d.id; })); });`;
  assert.deepEqual(await (await page(known, bluetooth)).until('known'), [id]);
  cleanup();
  const other = await page(known, bluetooth, { url: 'https://other.test/' });
  assert.deepEqual(await other.until('known'), []);
});

test('a chooser that answers a device the filters leave out hands the page none', async () => {
  const bluetooth = nearby();
  bluetooth.choosing = async () => bluetooth.peripherals.get('bb')!.device;
  const p = await page(
    `pressed(function () {
       navigator.bluetooth.requestDevice({ filters: [{ name: 'Band' }] }).then(function () { say('got', 'it'); }, function (e) { say('got', e.name); });
     }); say('ready', 1);`,
    bluetooth,
  );
  await p.until('ready');
  await p.press();
  assert.equal(await p.until('got'), 'NotFoundError');
});

test('a request is refused for what it asks wrongly, and for what no page may have', async () => {
  const p = await page(
    `var bad = [
       {}, { filters: [] }, { filters: [{}] }, { exclusionFilters: [{ name: 'a' }], acceptAllDevices: true },
       { filters: [{ name: 'a' }], acceptAllDevices: true }, { filters: [{ name: 'a' }], exclusionFilters: [] },
       { filters: [{ namePrefix: '' }] }, { filters: [{ name: '\\u2764'.repeat(83) }] },
       { filters: [{ services: [] }] }, { filters: [{ services: ['no_such'] }] },
       { filters: [{ manufacturerData: [{ companyIdentifier: 1, dataPrefix: new Uint8Array(2), mask: new Uint8Array(1) }] }] },
       { filters: [{ manufacturerData: [{ companyIdentifier: 1 }, { companyIdentifier: 1 }] }] },
       { filters: [{ manufacturerData: [{ companyIdentifier: 65536 }] }] },
       { filters: [{ services: ['human_interface_device'] }] },
       { filters: [{ manufacturerData: [{ companyIdentifier: 0x4c, dataPrefix: Uint8Array.of(2, 0x15) }] }] },
     ];
     pressed(function () {
       Promise.allSettled(bad.map(function (o) { return navigator.bluetooth.requestDevice(o); })).then(function (all) {
         say('bad', all.map(function (r) { return r.reason ? r.reason.name : 'given'; }));
       });
     }); say('ready', 1);`,
    nearby(),
  );
  await p.until('ready');
  await p.press();
  assert.deepEqual(await p.until('bad'), [
    ...new Array<string>(13).fill('TypeError'),
    'SecurityError',
    'SecurityError',
  ]);
});

/** A page with the band in `d`, once it says `ready`. */
const WITH_BAND = `
  var d, bt = navigator.bluetooth;
  pressed(function () {
    if (d) return;
    bt.requestDevice({ filters: [{ name: 'Band' }] }).then(function (got) { d = got; go(); });
  });
  say('listening', 1);`;

test('a device is connected to, tells its page as it goes, and bubbles to navigator.bluetooth', async () => {
  const bluetooth = nearby();
  const p = await page(
    `${WITH_BAND}
     var seen = [];
     var go = function () {
       d.ongattserverdisconnected = function (e) { seen.push('device', e.bubbles, d.gatt.connected); };
       bt.addEventListener('gattserverdisconnected', function (e) { say('gone', seen.concat(e.target === d)); seen = []; });
       d.gatt.addEventListener('maxwritewithoutresponsesizechanged', function () { say('size', d.gatt.maxWriteWithoutResponseSize); });
       Promise.all([d.gatt.connect(), d.gatt.connect()]).then(function (two) {
         say('on', [two[0] === d.gatt, two[1] === d.gatt, d.gatt.connected, d.gatt.maxWriteWithoutResponseSize]);
       });
     };`,
    bluetooth,
  );
  await p.until('listening');
  await p.press();
  assert.deepEqual(await p.until('on'), [true, true, true, 20]);
  assert.equal(bluetooth.connections('aa'), 1, 'two calls, one connection');
  await act(async () => bluetooth.setMtu('aa', 100));
  assert.equal(await p.until('size'), 97);
  await act(async () => bluetooth.disconnect('aa'));
  assert.deepEqual(await p.until('gone'), ['device', true, false, true]);
});

test('a page lets go of a connection, one on its way included, and one that fails says so', async () => {
  const bluetooth = nearby();
  let late = (): void => {};
  const answers = [
    () => new Promise<void>((go) => (late = go)),
    async () => {},
    async () => {
      throw new Error('out of range');
    },
  ];
  bluetooth.connecting = () => answers.shift()!();
  const p = await page(
    `${WITH_BAND}
     var events = 0;
     var go = function () {
       d.addEventListener('gattserverdisconnected', function () { events++; });
       d.gatt.connect().catch(function (e) {
         say('aborted', [e.name, events]);
         return d.gatt.connect();
       }).then(function () {
         d.gatt.disconnect(); d.gatt.disconnect();
         say('released', [d.gatt.connected, events]);
         return d.gatt.connect();
       }).catch(function (e) { say('failed', e.name); });
       d.gatt.disconnect();
     };`,
    bluetooth,
  );
  await p.until('listening');
  await p.press();
  assert.deepEqual(await p.until('aborted'), ['AbortError', 0]);
  assert.deepEqual(await p.until('released'), [false, 1]);
  assert.equal(await p.until('failed'), 'NetworkError');
  // the first comes after all, and is nobody's
  await act(async () => late());
  assert.equal(bluetooth.connections('aa'), 0);
});

test('a device forgotten is known no more, and a page that goes lets go of its devices', async () => {
  const bluetooth = nearby();
  const p = await page(
    `${WITH_BAND}
     var go = function () {
       d.gatt.connect().then(function () { return d.forget(); }).then(function () {
         var was = d.gatt.connected;
         return bt.getDevices().then(function (all) {
           return d.gatt.connect().catch(function (e) { say('forgotten', [was, all.length, e.name]); });
         });
       });
     };`,
    bluetooth,
  );
  await p.until('listening');
  await p.press();
  assert.deepEqual(await p.until('forgotten'), [false, 0, 'SecurityError']);
  assert.equal(bluetooth.connections('aa'), 0);
  cleanup();

  const q = await page(
    `${WITH_BAND} var go = function () { d.gatt.connect().then(function () { say('on', 1); }); };`,
    bluetooth,
  );
  await q.until('listening');
  await q.press();
  await q.until('on');
  assert.equal(bluetooth.connections('aa'), 1);
  cleanup();
  assert.equal(bluetooth.connections('aa'), 0);
});

test('a policy without bluetooth, and a page that is not secure, have none of it', async () => {
  const p = await page(
    `navigator.bluetooth.getAvailability().then(function (v) { say('there', v); });
     navigator.bluetooth.getDevices().catch(function (e) { say('refused', failed(e)); });`,
    nearby(),
    { headers: [['Permissions-Policy', 'bluetooth=()']] },
  );
  assert.equal(await p.until('there'), false);
  assert.equal(
    await p.until('refused'),
    "SecurityError: Failed to execute 'getDevices' on 'Bluetooth': Access to the feature \"bluetooth\" is disallowed by permissions policy.",
  );
  cleanup();
  const plain = await page(
    `say('plain', ['bluetooth' in navigator, typeof Bluetooth, BluetoothUUID.getService('heart_rate'),
       BluetoothUUID.getCharacteristic(0x2a37), BluetoothUUID.canonicalUUID(1)]);`,
    nearby(),
    { url: 'http://example.test/' },
  );
  assert.deepEqual(await plain.until('plain'), [
    false,
    'undefined',
    HEART,
    '00002a37-0000-1000-8000-00805f9b34fb',
    '00000001-0000-1000-8000-00805f9b34fb',
  ]);
});

test('an adapter that comes is told of', async () => {
  const bluetooth = nearby();
  bluetooth.present = false;
  const p = await page(
    `navigator.bluetooth.onavailabilitychanged = function () {
       navigator.bluetooth.getAvailability().then(function (v) { say('now', v); });
     }; say('ready', 1);`,
    bluetooth,
  );
  await p.until('ready');
  await act(async () => bluetooth.setPresent(true));
  assert.equal(await p.until('now'), true);
});

nodeTest('a filter matches a device that has all it gives', () => {
  const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
  const b64 = (...b: number[]) => Buffer.from(b).toString('base64');
  const device = {
    name: 'Band 2',
    services: [HEART],
    manufacturerData: [
      { companyIdentifier: 1, data: Uint8Array.of(0x12, 0x34) },
    ],
  };
  const cases: [BluetoothFilter, boolean][] = [
    [{ name: 'Band 2' }, true],
    [{ name: 'Band' }, false],
    [{ namePrefix: 'Band' }, true],
    [{ services: [HEART], namePrefix: 'Key' }, false],
    [{ services: [HEART, HID] }, false],
    [{ manufacturerData: [{ companyIdentifier: 1 }] }, true],
    [{ manufacturerData: [{ companyIdentifier: 2 }] }, false],
    [
      { manufacturerData: [{ companyIdentifier: 1, dataPrefix: b64(0x12) }] },
      true,
    ],
    [
      { manufacturerData: [{ companyIdentifier: 1, dataPrefix: b64(0x13) }] },
      false,
    ],
    [
      {
        manufacturerData: [
          { companyIdentifier: 1, dataPrefix: b64(0x1f), mask: b64(0xf0) },
        ],
      },
      true,
    ],
    [
      {
        manufacturerData: [
          { companyIdentifier: 1, dataPrefix: b64(0x12, 0x34, 0) },
        ],
      },
      false,
    ],
  ];
  for (const [filter, want] of cases) {
    assert.equal(
      bluetoothFilterMatches(device, filter, bytes),
      want,
      JSON.stringify(filter),
    );
  }
  assert.equal(
    bluetoothFilterMatches({ name: null, services: [] }, { name: '' }, bytes),
    false,
    'no name is not an empty one',
  );
});
