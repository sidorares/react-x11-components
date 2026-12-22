// `<Html scripts>` and the Payment Request API: what a request is made of is
// checked as the specification checks it, and then no method is supported,
// since no payment handler is reached.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

async function page(markup: string, url = 'https://example.test/page.html') {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: url,
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  return {
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length).trim();
    },
  };
}

const SETUP = `
  const total = (value, currency = 'USD') => ({ total: { label: 'Total', amount: { currency, value } } });
  const methods = [{ supportedMethods: 'https://example.test/pay' }];
  const throws = (label, make) => {
    try { make(); console.log(label, 'none'); } catch (e) { console.log(label, e.constructor.name); }
  };
`;

test('a request is checked as it is made', async () => {
  const shown = await page(`<script>${SETUP}
    throws('empty', () => new PaymentRequest([], total('1.00')));
    throws('negative', () => new PaymentRequest(methods, total('-1.00')));
    throws('format', () => new PaymentRequest(methods, total('1.')));
    throws('currency', () => new PaymentRequest(methods, total('1.00', 'US$')));
    throws('pmi', () => new PaymentRequest([{ supportedMethods: 'http://example.test' }], total('1')));
    throws('duplicate', () => new PaymentRequest([...methods, ...methods], total('1')));
    throws('data', () => new PaymentRequest([{ supportedMethods: 'basic-card', data: 'a' }], total('1')));
    const shipping = { ...total('1'), shippingOptions: [
      { id: 'a', label: 'A', amount: { currency: 'usd', value: '0' }, selected: true },
      { id: 'b', label: 'B', amount: { currency: 'usd', value: '0' }, selected: true },
    ] };
    const r = new PaymentRequest(methods, shipping, { requestShipping: true, shippingType: 'delivery' });
    const plain = new PaymentRequest(methods, shipping);
    console.log('made', r.shippingOption, r.shippingType, plain.shippingOption, plain.shippingType,
      typeof r.id, r.id.length > 0, PaymentRequest.length);
  </script>`);
  assert.equal(await shown.until('empty'), 'TypeError');
  assert.equal(await shown.until('negative'), 'TypeError');
  assert.equal(await shown.until('format'), 'TypeError');
  assert.equal(await shown.until('currency'), 'RangeError');
  assert.equal(await shown.until('pmi'), 'RangeError');
  assert.equal(await shown.until('duplicate'), 'RangeError');
  assert.equal(await shown.until('data'), 'TypeError');
  assert.equal(await shown.until('made'), 'b delivery null null string true 2');
});

test('show() needs the user, and no method is supported once it is through', async () => {
  const shown = await page(`<script>${SETUP}
    const r = new PaymentRequest(methods, total('1'));
    r.show().catch((e) => console.log('unactivated', e.name));
    r.canMakePayment().then((v) => console.log('can', v));
    r.abort().catch((e) => console.log('abort', e.name));
    console.log('events', new PaymentMethodChangeEvent('x').methodDetails,
      new PaymentMethodChangeEvent('x', { methodName: 'm' }).methodName);
    try { new PaymentRequestUpdateEvent('x').updateWith(Promise.resolve()); }
    catch (e) { console.log('update', e.name); }
  </script>`);
  assert.equal(await shown.until('unactivated'), 'SecurityError');
  assert.equal(await shown.until('can'), 'false');
  assert.equal(await shown.until('abort'), 'InvalidStateError');
  assert.equal(await shown.until('events'), 'null m');
  assert.equal(await shown.until('update'), 'InvalidStateError');
});

test('a secure payment confirmation is checked, and must be the only method', async () => {
  const shown = await page(`<script>${SETUP}
    const spc = (data) => [{ supportedMethods: 'secure-payment-confirmation', data: {
      credentialIds: [new Uint8Array([1])], challenge: new Uint8Array([1]),
      payeeOrigin: 'https://example.test', rpId: 'example.test',
      instrument: { displayName: 'X', icon: 'https://example.test/i.png' }, ...data } }];
    throws('valid', () => new PaymentRequest(spc({}), total('1')));
    throws('ids', () => new PaymentRequest(spc({ credentialIds: [] }), total('1')));
    throws('payee', () => new PaymentRequest(spc({ payeeOrigin: 'http://example.test' }), total('1')));
    throws('extra', () => new PaymentRequest([...spc({}), ...methods], total('1')));
  </script>`);
  assert.equal(await shown.until('valid'), 'none');
  assert.equal(await shown.until('ids'), 'RangeError');
  assert.equal(await shown.until('payee'), 'TypeError');
  assert.equal(await shown.until('extra'), 'RangeError');
});

test('PaymentRequest is a secure context’s alone', async () => {
  const shown = await page(
    `<script>console.log('insecure', typeof PaymentRequest);</script>`,
    'http://example.test/page.html',
  );
  assert.equal(await shown.until('insecure'), 'undefined');
});
