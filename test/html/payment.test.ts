// `<Html scripts>` and the Payment Request API: what a request is made of is
// checked as the specification checks it, and then no method is supported,
// since no payment handler is reached.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import type { DrawnNode } from 'react-x11';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';

import {
  Html,
  preloadHtmlScripts,
  VirtualAuthenticator,
} from '../../src/html/index.js';
import type {
  HtmlDevices,
  HtmlPaymentAnswer,
  HtmlPaymentTransaction,
} from '../../src/html/index.js';
import { defaultApplications, paymentApps } from '../../src/html/payments.js';
import type { ManifestFetch } from '../../src/html/payments.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const pressing = FONTS ? test : nodeTest.skip;

async function page(
  markup: string,
  url = 'https://example.test/page.html',
  devices?: HtmlDevices,
  hidden = false,
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: url,
      'data-testname': 'doc',
      scripts: {
        devices,
        ...(hidden && {
          visibility: { hidden: () => true, watch: () => () => {} },
        }),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    // a press needs a server to come from
    devices && FONTS
      ? { width: 300, height: 200, fonts: FONTS }
      : { backend: 'mock' },
  );
  return {
    press: () =>
      act(async () => {
        const doc = screen.getByTestName('doc') as DrawnNode;
        fireEvent.mouseDown(doc, {});
        fireEvent.mouseUp(doc, {});
      }),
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

pressing('a page no window shows has no payment shown', async () => {
  const shown = await page(
    `<script>${SETUP}
    addEventListener('click', () => new PaymentRequest(methods, total('1')).show().catch((e) => console.log('show', document.visibilityState, e.name)));
  </script>`,
    undefined,
    {},
    true,
  );
  await shown.press();
  assert.equal(await shown.until('show'), 'hidden AbortError');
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

const DOT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const CONFIRM = `${SETUP}
  const enrol = () => navigator.credentials.create({ publicKey: {
    rp: { name: 'bank' }, user: { id: new Uint8Array([1]), name: 'n', displayName: 'N' },
    challenge: new Uint8Array([1]), pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { userVerification: 'required', residentKey: 'required', authenticatorAttachment: 'platform' },
    extensions: { payment: { isPayment: true } },
  } });
  const spc = (id, data) => [{ supportedMethods: 'secure-payment-confirmation', data: {
    credentialIds: [id], challenge: new Uint8Array([255]), payeeName: 'Shop',
    payeeOrigin: 'https://shop.test/path', rpId: 'example.test', showOptOut: true,
    instrument: { displayName: 'Card', icon: '${DOT}' }, ...data } }];
  const read = (c) => JSON.parse(new TextDecoder().decode(c.response.clientDataJSON));
  const press = () => new Promise((go) => document.addEventListener('mouseup', go, { once: true }));
`;
const platform = () =>
  new VirtualAuthenticator({
    protocol: 'ctap2_1',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
  });

pressing(
  'a payment the host confirms with its user is signed over what they were shown',
  async () => {
    const asked: HtmlPaymentTransaction[] = [];
    const a = platform();
    const shown = await page(
      `<script>${CONFIRM}
    enrol().then(async (c) => {
      const pressed = press();
      const r = new PaymentRequest(spc(c.rawId), total('1.00'));
      console.log('ready', await r.canMakePayment());
      await pressed;
      // the total confirmed is the one the update asks for
      const got = await r.show(Promise.resolve(total('2.50', 'aud')));
      const data = read(got.details);
      console.log('paid', got instanceof PaymentResponse, got.methodName, got.requestId === r.id,
        got.details instanceof PublicKeyCredential, got.details.id === c.id, data.type,
        data.challenge, JSON.stringify(data.payment.total), data.payment.payeeOrigin,
        data.payment.rpId, data.payment.topOrigin, data.crossOrigin);
      console.log('bound', read(c).payment.browserBoundPublicKey === data.payment.browserBoundPublicKey,
        got.details.getClientExtensionResults().payment.browserBoundSignature.signature instanceof ArrayBuffer);
      await got.complete('success');
      got.complete().catch((e) => console.log('again', e.name));
    }).catch((e) => console.log('paid', e.name, e.message));
  </script>`,
      undefined,
      {
        authenticators: () => [a],
        payments: {
          confirm: async (transaction) => {
            asked.push(transaction);
            return 'accept';
          },
        },
      },
    );
    assert.equal(await shown.until('ready'), 'true');
    await shown.press();
    assert.equal(
      await shown.until('paid'),
      'true secure-payment-confirmation true true true payment.get _w {"value":"2.50","currency":"AUD"} https://shop.test example.test https://example.test false',
    );
    assert.equal(await shown.until('bound'), 'true true');
    assert.equal(await shown.until('again'), 'InvalidStateError');
    assert.equal(asked.length, 1);
    const [t] = asked;
    assert.deepEqual(t.total, { currency: 'AUD', value: '2.50' });
    assert.equal(t.payeeName, 'Shop');
    assert.equal(t.credential, true);
    assert.ok(t.instrument.icon!.bytes.length > 0);
  },
);

pressing(
  'what the user does not accept signs nothing, and a page cannot tell a credential nobody holds',
  async () => {
    const cases: [string, HtmlPaymentAnswer, string, string][] = [
      ['cancelled', 'cancel', '{}', 'AbortError'],
      ['another way', 'another-way', '{}', 'NotAllowedError'],
      ['opted out', 'opt-out', '{}', 'OptOutError'],
      ['no opting out', 'opt-out', '{ showOptOut: false }', 'AbortError'],
      [
        'not held',
        'accept',
        '{ credentialIds: [new Uint8Array([9])] }',
        'NotAllowedError',
      ],
      // a credential not made to pay signs for its own domain alone
      ['another domain', 'accept', "{ rpId: 'bank.test' }", 'NotAllowedError'],
      // and nobody is asked of what cannot be shown
      [
        'no icon',
        'accept',
        "{ instrument: { displayName: 'X', icon: 'data:image/png;base64,AAAA' } }",
        'NotSupportedError',
      ],
    ];
    for (const [label, answer, data, expected] of cases) {
      const a = platform();
      let asked = 0;
      const plain = await a.makeCredential(
        {
          rpId: 'bank.test',
          user: { id: new Uint8Array([1]), name: 'n', displayName: 'N' },
          clientDataJSON: new Uint8Array(0),
          algorithms: [-7],
          exclude: [],
          attachment: null,
          residentKey: 'required',
          userVerification: 'required',
          attestation: 'none',
          extensions: {},
        },
        true,
        true,
      );
      const signs = () =>
        a.credentials().reduce((n, c) => n + Number(c.signCount), 0);
      const shown = await page(
        `<script>${CONFIRM}
      enrol().then(async (c) => {
        const pressed = press();
        console.log('ready', '');
        await pressed;
        const id = ${label === 'another domain' ? `new Uint8Array([${[...plain.rawId]}])` : 'c.rawId'};
        await new PaymentRequest(spc(id, ${data}), total('1.00')).show();
        console.log('shown', 'signed');
      }).catch((e) => console.log('shown', e.name));
    </script>`,
        undefined,
        {
          authenticators: () => [a],
          payments: {
            confirm: async () => {
              asked += 1;
              return answer;
            },
          },
        },
      );
      await shown.until('ready');
      await shown.press();
      assert.equal(await shown.until('shown'), expected, label);
      assert.equal(asked, label === 'no icon' ? 0 : 1, label);
      assert.equal(signs(), 0, label);
      cleanup();
    }
  },
);

pressing(
  'an abort takes a confirmation back from the host, and with no seam none is supported',
  async () => {
    let aborted = false;
    let asked = () => {};
    const waiting = new Promise<void>((go) => {
      asked = go;
    });
    const a = platform();
    const markup = (then: string) => `<script>${CONFIRM}
    enrol().then(async (c) => {
      const pressed = press();
      const r = new PaymentRequest(spc(c.rawId), total('1.00'));
      console.log('ready', await r.canMakePayment());
      await pressed;
      const shown = r.show();
      shown.catch((e) => console.log('shown', e.name));
      ${then}
    });
  </script>`;
    const shown = await page(
      markup(`document.addEventListener('mouseup', () => r.abort());`),
      undefined,
      {
        authenticators: () => [a],
        payments: {
          confirm: (_, signal) =>
            new Promise(() => {
              (
                signal as unknown as {
                  addEventListener(type: string, fn: () => void): void;
                }
              ).addEventListener('abort', () => {
                aborted = true;
              });
              asked();
            }),
        },
      },
    );
    assert.equal(await shown.until('ready'), 'true');
    await shown.press();
    await act(() => waiting);
    await shown.press();
    assert.equal(await shown.until('shown'), 'AbortError');
    assert.equal(aborted, true);
    cleanup();

    const none = await page(markup(''), undefined, {
      authenticators: () => [a],
    });
    assert.equal(await none.until('ready'), 'false');
    await none.press();
    assert.equal(await none.until('shown'), 'NotSupportedError');
  },
);

nodeTest(
  'a payment method’s apps are found by its Link header and its manifest, all of which has to be valid',
  async () => {
    const at = 'https://pay.test/';
    const list = (body: unknown) =>
      defaultApplications(JSON.stringify(body), `${at}m.json`);
    assert.deepEqual(
      list({
        default_applications: ['a.json', `${at}a.json`, 'b.json'],
        supported_origins: ['https://x.test'],
        other: 1,
      }),
      [`${at}a.json`, `${at}b.json`],
    );
    for (const bad of [
      { default_applications: 'a.json' },
      { default_applications: ['a.json', 1] },
      { default_applications: ['a.json', 'http://x.test/b.json'] },
      ...['*', null, [], [1], ['/x'], ['http://x.test']].map(
        (supported_origins) => ({
          default_applications: ['a.json'],
          supported_origins,
        }),
      ),
      ...['https://u:p@x.test', 'https://x.test/p', 'https://x.test/?q'].map(
        (o) => ({ supported_origins: [o] }),
      ),
    ]) {
      assert.equal(list(bad), null, JSON.stringify(bad));
    }

    const asked: string[] = [];
    const network =
      (head: { status?: number; link?: string }): ManifestFetch =>
      async (url, method, { redirects, referrer }) => {
        asked.push(`${method} ${url} ${redirects} ${referrer ?? '-'}`);
        const answer = (body: unknown, headers: [string, string][] = []) => ({
          url: method === 'HEAD' ? `${at}landed/` : url,
          status: method === 'HEAD' ? (head.status ?? 200) : 200,
          headers,
          body: JSON.stringify(body),
        });
        if (method === 'HEAD') {
          return answer('', head.link ? [['Link', head.link]] : []);
        }
        return url.endsWith('m.json')
          ? answer({ default_applications: ['../a.json'] })
          : answer({ name: 'App' });
      };
    const link = '<x>; rel=other, <m.json>; rel="a PAYMENT-METHOD-MANIFEST"';
    assert.deepEqual(await paymentApps(`${at}pay`, network({ link })), [
      { url: `${at}a.json`, manifest: { name: 'App' } },
    ]);
    assert.deepEqual(asked.splice(0), [
      `HEAD ${at}pay 3 -`,
      `GET ${at}landed/m.json 0 ${at}landed/`,
      `GET ${at}a.json 0 ${at}landed/m.json`,
    ]);
    for (const head of [
      {},
      { link, status: 404 },
      { link: '<http://pay.test/m>; rel=payment-method-manifest' },
    ]) {
      assert.deepEqual(await paymentApps(`${at}pay`, network(head)), []);
      assert.equal(asked.splice(0).length, 1);
    }
  },
);

test('PaymentRequest is a secure context’s alone', async () => {
  const shown = await page(
    `<script>console.log('insecure', typeof PaymentRequest);</script>`,
    'http://example.test/page.html',
  );
  assert.equal(await shown.until('insecure'), 'undefined');
});
