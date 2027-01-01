// `<Html scripts>` and `navigator.usb` over a host's devices (`scripts/usb.ts`,
// `scripts/usb-apis.ts`), and `nodeUsb()` over a stand-in for the `usb`
// package.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlUsb } from '../../src/html/index.js';
import { nodeUsb, nodeUsbOver } from '../../src/html/node-usb.js';
import type { LibDevice, NodeUsbModule } from '../../src/html/node-usb.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { usableUsbDevice } from '../../src/html/scripts/usb.js';
import { CONFIGURATIONS, descriptor, FakeUsb } from '../fake-usb.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

/** A page whose scripts run, over `usb`, and what they log. */
async function page(
  script: string,
  usb: HtmlUsb | undefined,
  options: { url?: string; headers?: [string, string][] } = {},
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body><script>${script}</script></body></html>`,
      partial: false,
      baseUrl: options.url ?? PAGE,
      ...(options.headers && { headers: options.headers }),
      'data-testname': 'doc',
      scripts: {
        devices: usb ? { usb } : {},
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
    settle,
  };
}

/** A script that asks for a device at a press, and hands it on as `device`. */
const ASK = (options = '{ filters: [] }', then = '') => `
  const why = (p) => p.then(() => 'ok', (e) => e.name);
  let device;
  document.addEventListener('mouseup', async () => {
    try {
      device = await navigator.usb.requestDevice(${options});
    } catch (e) { console.log('refused', e.name); return; }
    ${then}
  }, { once: true });
`;

test('a page is given only the device the user picks, and it is the same object again', async () => {
  const usb = new FakeUsb();
  usb.attach('a', { serialNumber: 'A1' });
  usb.attach('b', { productId: 2 });
  const shown = await page(
    `navigator.usb.getDevices().then((d) => console.log('before', d.length));
    ${ASK(
      '{ filters: [{ vendorId: 0x18d1 }], exclusionFilters: [{ vendorId: 0x18d1, productId: 2 }] }',
      `const again = await navigator.usb.getDevices();
       console.log('picked', device.productName, device.vendorId.toString(16),
         device instanceof USBDevice, again.length, again[0] === device,
         device.configuration, device.configurations.length,
         device.configurations[0] instanceof USBConfiguration,
         device.opened);`,
    )}`,
    usb,
  );
  assert.equal(await shown.until('before'), '0');
  await shown.press();
  assert.equal(
    await shown.until('picked'),
    'Imaginary printer 18d1 true 1 true null 1 true false',
  );
  assert.equal(usb.asked.length, 1);
  assert.equal(usb.asked[0].request.origin, 'https://example.test');
  assert.deepEqual(usb.asked[0].offered, ['a']);
  assert.deepEqual(usb.asked[0].request.filters, [{ vendorId: 0x18d1 }]);
});

test('a chooser closed with nothing picked, or none at all, is NotFoundError', async () => {
  const usb = new FakeUsb();
  usb.attach('a');
  usb.pick = null;
  const shown = await page(ASK(), usb);
  await shown.press();
  assert.equal(await shown.until('refused'), 'NotFoundError');
  assert.equal(usb.asked.length, 1);
  cleanup();

  const none = await page(ASK(), {
    devices: async () => [],
  });
  await none.press();
  assert.equal(await none.until('refused'), 'NotFoundError');
});

test('a device is opened, configured, claimed and spoken to', async () => {
  const usb = new FakeUsb();
  usb.attach('a');
  const shown = await page(
    ASK(
      undefined,
      `
    console.log('unopened', await why(device.claimInterface(0)));
    await device.open();
    console.log('unconfigured', await why(device.claimInterface(0)), device.configuration);
    await device.selectConfiguration(1);
    const [first, data, keys] = device.configuration.interfaces;
    console.log('protected', await why(device.claimInterface(2)), keys.claimed);
    await device.claimInterface(1);
    console.log('claimed', data.claimed, first.claimed, data.alternate.interfaceName,
      data.alternate.endpoints[0] instanceof USBEndpoint, device.opened);
    const result = await device.transferIn(2, 4);
    console.log('in', result.status, result instanceof USBInTransferResult,
      new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength).join());
    const out = await device.transferOut(2, new Uint8Array([9, 8, 7]).subarray(1));
    console.log('out', out.status, out.bytesWritten);
    const control = await device.controlTransferIn(
      { requestType: 'vendor', recipient: 'device', request: 5, value: 0x1234, index: 0x5678 }, 7);
    console.log('control', control.data.getUint16(0), control.data.getUint8(2),
      control.data.getUint16(3).toString(16), control.data.getUint16(5).toString(16));
    console.log('checks', await why(device.transferIn(1, 4)), await why(device.transferIn(16, 4)),
      await why(device.transferOut(2, new ArrayBuffer(33554433))),
      await why(device.controlTransferIn({ requestType: 'vendor', recipient: 'interface',
        request: 0, value: 0, index: 0 }, 1)),
      await why(device.controlTransferIn({ requestType: 'vendor', recipient: 'interface',
        request: 0, value: 0, index: 2 }, 1)),
      await why(device.transferOut(2)));
    await device.releaseInterface(1);
    console.log('released', data.claimed, await why(device.transferIn(2, 4)));
    await device.close();
    console.log('closed', device.opened);
  `,
    ),
    usb,
  );
  await shown.press();
  assert.equal(await shown.until('unopened'), 'InvalidStateError');
  assert.equal(await shown.until('unconfigured'), 'InvalidStateError null');
  assert.equal(await shown.until('protected'), 'SecurityError false');
  assert.equal(await shown.until('claimed'), 'true false Data true true');
  assert.equal(await shown.until('in'), 'ok true 0,1,2,3');
  assert.equal(await shown.until('out'), 'ok 2');
  assert.equal(await shown.until('control'), '7 5 1234 5678');
  assert.equal(
    await shown.until('checks'),
    'NotFoundError IndexSizeError DataError InvalidStateError SecurityError TypeError',
  );
  assert.equal(await shown.until('released'), 'false NotFoundError');
  assert.equal(await shown.until('closed'), 'false');
  assert.deepEqual(usb.log, [
    'a open',
    'a configuration 1',
    'a claim 1',
    'a out 2 8,7',
    'a release 1',
    'a close',
  ]);
  assert.equal(usb.openConnections, 0);
});

test('a stall is a status, and calls that change a state turn others away', async () => {
  const usb = new FakeUsb();
  usb.attach('a');
  usb.stalled = true;
  const shown = await page(
    ASK(
      undefined,
      `
    const busy = await Promise.all([why(device.open()), why(device.open()), why(device.close())]);
    console.log('opening', busy.join());
    await device.selectConfiguration(1);
    await device.claimInterface(1);
    const stall = await device.transferIn(2, 8);
    console.log('stall', stall.status, stall.data);
  `,
    ),
    usb,
  );
  await shown.press();
  assert.equal(
    await shown.until('opening'),
    'ok,InvalidStateError,InvalidStateError',
  );
  assert.equal(await shown.until('stall'), 'stall null');
});

test('a device that goes is told of, and nothing more can be done with it', async () => {
  const usb = new FakeUsb();
  usb.attach('a');
  usb.managed = true;
  const shown = await page(
    `navigator.usb.onconnect = (e) =>
      console.log('came', e.device.productId, e instanceof USBConnectionEvent);
    navigator.usb.getDevices().then(async ([device]) => {
      await device.open();
      navigator.usb.addEventListener('disconnect', async (e) => {
        console.log('went', e.device === device, device.opened,
          await device.open().then(() => 'ok', (x) => x.name));
      }, { once: true });
      console.log('ready', 1);
    });`,
    usb,
  );
  await shown.until('ready');
  await act(async () => usb.detach('a'));
  assert.equal(await shown.until('went'), 'true false NotFoundError');
  assert.equal(usb.openConnections, 0);
  await act(async () => usb.attach('c', { productId: 7 }));
  assert.equal(await shown.until('came'), '7 true');
});

test('a page sees no hub and no security key, and no one else’s choice', async () => {
  const usb = new FakeUsb();
  usb.managed = true;
  usb.attach('hub', { deviceClass: 9 });
  usb.attach('key', { vendorId: 0x1050, productId: 0x0407 });
  usb.attach('a');
  const shown = await page(
    `navigator.usb.getDevices().then((d) =>
      console.log('seen', d.map((x) => x.productId).join()));`,
    usb,
  );
  assert.equal(await shown.until('seen'), String(0xf00d));
  assert.equal(
    usableUsbDevice(descriptor({ vendorId: 0x1050, productId: 0x0407 })),
    false,
  );
});

test('a choice is kept by serial number, forgotten by forget(), and shared by a seam’s documents', async () => {
  const usb = new FakeUsb();
  usb.attach('a', { serialNumber: 'A1' });
  const first = await page(
    ASK(undefined, "console.log('picked', device.serialNumber);"),
    usb,
  );
  await first.press();
  assert.equal(await first.until('picked'), 'A1');
  cleanup();

  // the same device plugged in again, in another document
  await act(async () => {
    usb.detach('a');
    usb.attach('again', { serialNumber: 'A1' });
  });
  const second = await page(
    `navigator.usb.getDevices().then(async (d) => {
      console.log('again', d.length, d[0].serialNumber);
      await d[0].forget();
      console.log('forgot', (await navigator.usb.getDevices()).length,
        await d[0].open().then(() => 'ok', (e) => e.name));
    });`,
    usb,
  );
  assert.equal(await second.until('again'), '1 A1');
  assert.equal(await second.until('forgot'), '0 NotFoundError');
});

test('a document that goes leaves no device open and nothing watching', async () => {
  const usb = new FakeUsb();
  usb.managed = true;
  usb.attach('a');
  const shown = await page(
    `navigator.usb.getDevices().then(async ([d]) => {
      await d.open();
      console.log('open', d.opened);
    });`,
    usb,
  );
  assert.equal(await shown.until('open'), 'true');
  assert.equal(usb.openConnections, 1);
  assert.equal(usb.watching, 1);
  cleanup();
  assert.equal(usb.openConnections, 0);
  assert.equal(usb.watching, 0);
});

test('a dedicated worker reaches the devices its page was given', async () => {
  const usb = new FakeUsb();
  usb.managed = true;
  usb.attach('a');
  const shown = await page(
    `const source = \`
      const methods = [typeof navigator.usb.getDevices, typeof navigator.usb.requestDevice].join(' ');
      navigator.usb.getDevices().then(async ([d]) => {
        await d.open();
        await d.selectConfiguration(1);
        await d.claimInterface(1);
        const r = await d.transferIn(2, 3);
        postMessage([methods, d.productName, r.data.byteLength, d.opened].join(' '));
      }).catch((e) => postMessage('failed ' + e.name + ' ' + e.message));
    \`;
    const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
    worker.onmessage = (e) => console.log('worker', e.data);`,
    usb,
  );
  assert.equal(
    await shown.until('worker'),
    'function undefined Imaginary printer 3 true',
  );
  assert.equal(usb.openConnections, 1);
  cleanup();
  const end = Date.now() + 5000;
  while (usb.openConnections && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(usb.openConnections, 0);
});

test('the usb policy feature refuses the page', async () => {
  const usb = new FakeUsb();
  usb.managed = true;
  usb.attach('a');
  const shown = await page(
    `navigator.usb.getDevices().then(
      () => console.log('got'), (e) => console.log('refused', e.name));`,
    usb,
    { headers: [['permissions-policy', 'usb=()']] },
  );
  assert.equal(await shown.until('refused'), 'SecurityError');
});

// --- nodeUsb() over a stand-in for the `usb` package -------------------------

function library(calls: string[], fail: Record<string, string> = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const attached = new Set(['h1']);
  const step = (name: string): void => {
    calls.push(name);
    const message = fail[name];
    if (message) throw new Error(message);
  };
  const device = (handle: string): LibDevice => {
    const view = (bytes: number[]) => {
      const all = Uint8Array.of(0, ...bytes);
      return { buffer: all.buffer, byteOffset: 1, byteLength: bytes.length };
    };
    return {
      ...descriptor(),
      handle,
      get configuration() {
        return { configurationValue: 1 };
      },
      get productName(): string {
        calls.push('read name');
        return 'Printer';
      },
      configurations: CONFIGURATIONS,
      open: async () => step('open'),
      close: async () => step('close'),
      reset: async () => step('reset'),
      selectConfiguration: async () => step('configuration'),
      claimInterface: async () => step('claim'),
      releaseInterface: async () => step('release'),
      selectAlternateInterface: async () => step('alternate'),
      detachKernelDriver: async () => step('detach'),
      attachKernelDriver: async () => step('attach'),
      controlTransferIn: async (_s, _n, timeout) => {
        step(`control ${timeout}`);
        return { status: 'ok', data: view([1, 2]) };
      },
      controlTransferOut: async (_s, data) => {
        step('control out');
        return { status: 'ok', bytesWritten: data.length };
      },
      clearHalt: async () => step('clear'),
      transferIn: async () => {
        step('in');
        return { status: 'ok', data: view([5, 6, 7]) };
      },
      transferOut: async (_e, data) => {
        step('out');
        return { status: 'ok', bytesWritten: data.length };
      },
    };
  };
  const module: NodeUsbModule = {
    WebUSB: class {
      async getDevices() {
        return [...attached].map(device);
      }
      addEventListener(type: string, listener: () => void): void {
        calls.push(`listen ${type}`);
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      }
      removeEventListener(type: string, listener: () => void): void {
        calls.push(`unlisten ${type}`);
        listeners.get(type)?.delete(listener);
      }
    },
  };
  return {
    load: async () => module,
    emit: (type: string) => {
      for (const l of [...(listeners.get(type) ?? [])]) l();
    },
  };
}

nodeTest('nodeUsb maps the package’s devices and errors', async () => {
  const calls: string[] = [];
  const lib = library(calls, { in: 'transferIn error: Stall' });
  const usb = nodeUsbOver(lib.load);
  const [found] = await usb.devices();
  assert.equal(found.id, 'h1');
  assert.equal(found.productName, 'Printer');
  assert.equal(found.configurationValue, 1);
  await usb.devices();
  assert.equal(
    calls.filter((c) => c === 'read name').length,
    1,
    'a descriptor is read once while the device is attached',
  );

  const connection = await found.open();
  assert.deepEqual(await connection.transferIn(2, 8), { status: 'stall' });
  const control = await connection.controlTransferIn(
    {
      requestType: 'vendor',
      recipient: 'device',
      request: 0,
      value: 0,
      index: 0,
    },
    2,
  );
  assert.deepEqual([...control.data!], [1, 2]);
  assert.ok(calls.includes('control 30000'));
  assert.deepEqual(await connection.transferOut(2, Uint8Array.of(1, 2, 3)), {
    status: 'ok',
    bytesWritten: 3,
  });
  assert.equal(connection.isochronousTransferIn, undefined);
});

nodeTest(
  'nodeUsb names a cancelled transfer and detaches a driver to claim',
  async () => {
    const calls: string[] = [];
    const fail: Record<string, string> = { in: 'Cancelled' };
    const lib = library(calls, fail);
    const connection = await (await nodeUsbOver(lib.load).devices())[0].open();
    await assert.rejects(connection.transferIn(1, 8), { name: 'AbortError' });
    // refused once, as where a kernel driver holds the interface
    fail.claim = 'claimInterface error: busy';
    const claimed = connection.claimInterface(0);
    delete fail.claim;
    await claimed;
    assert.deepEqual(calls.slice(-3), ['claim', 'detach', 'claim']);
    await connection.releaseInterface(0);
    assert.deepEqual(calls.slice(-2), ['release', 'attach']);
    // and where no driver can be detached, it stays refused
    fail.claim = 'claimInterface error: busy';
    fail.detach = 'detachKernelDriver error: not supported';
    await assert.rejects(connection.claimInterface(1), {
      name: 'NetworkError',
    });
  },
);

nodeTest('nodeUsb listens to the package only while watched', async () => {
  const calls: string[] = [];
  const lib = library(calls);
  const usb = nodeUsbOver(lib.load);
  let told = 0;
  const stop = usb.watch!(() => told++);
  await new Promise((r) => setTimeout(r, 5));
  lib.emit('connect');
  assert.equal(told, 1);
  stop();
  lib.emit('disconnect');
  assert.equal(told, 1);
  assert.deepEqual(
    calls.filter((c) => c.includes('listen')),
    [
      'listen connect',
      'listen disconnect',
      'unlisten connect',
      'unlisten disconnect',
    ],
  );
});

nodeTest('nodeUsb with no package finds no device', async () => {
  const usb = nodeUsbOver(async () => null);
  assert.deepEqual(await usb.devices(), []);
});

nodeTest('the usb package loads and lists what is attached', async () => {
  const devices = await nodeUsb().devices();
  assert.ok(Array.isArray(devices));
});

test('a device that goes while it is being opened fails the open, and what opens late is closed', async () => {
  // WPT's webusb/usbDevice "disconnect rejects open requests in progress"
  const usb = new FakeUsb();
  usb.attach('a');
  usb.managed = true;
  let late: () => void = () => {};
  usb.next.set('a open', () => new Promise<void>((go) => (late = go)));
  const shown = await page(
    `navigator.usb.getDevices().then(async ([device]) => {
      const opening = device.open();
      console.log('opening', 1);
      console.log('open', await opening.then(() => 'ok', (e) => e.name), device.opened);
    });`,
    usb,
  );
  await shown.until('opening');
  await act(async () => usb.detach('a'));
  assert.equal(await shown.until('open'), 'NotFoundError false');
  await act(async () => late());
  await shown.settle();
  assert.equal(usb.openConnections, 0);
});
