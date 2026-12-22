// Web Authentication: `VirtualAuthenticator` on its own (its attestation and
// assertions held to its own public key), and `<Html scripts>`'s
// `navigator.credentials` over a host's authenticators — the ceremonies, what
// waits and what fails at once, and what a page reads of a credential.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  VirtualAuthenticator,
  base64url,
  creationRequestOf,
  encodeCbor,
  fromBase64url,
  getAssertion,
  makeCredential,
  requestRequestOf,
} from '../../src/html/webauthn.js';
import type {
  MadeAssertion,
  MadeCredential,
  VirtualAuthenticatorOptions,
} from '../../src/html/webauthn.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const subtle = globalThis.crypto.subtle;
/** Bytes as the DOM's `BufferSource` types them. */
const bs = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;
const sha256 = async (b: Uint8Array) =>
  new Uint8Array(await subtle.digest('SHA-256', bs(b)));
const concat = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
/** An ECDSA signature of DER as raw r || s, which `verify` takes. */
const rawSignature = (der: Uint8Array): Uint8Array => {
  const out = new Uint8Array(64);
  let at = 2;
  for (const half of [0, 32]) {
    const length = der[at + 1];
    const int = der.subarray(at + 2, at + 2 + length);
    const trimmed = int[0] === 0 ? int.subarray(1) : int;
    out.set(trimmed, half + 32 - trimmed.length);
    at += 2 + length;
  }
  return out;
};

const request = (
  overrides: Record<string, unknown> = {},
): ReturnType<typeof creationRequestOf> =>
  creationRequestOf({
    rpId: 'example.test',
    user: { id: base64url(new Uint8Array([7])), name: 'n', displayName: 'N' },
    clientDataJSON: base64url(
      new TextEncoder().encode('{"type":"webauthn.create"}'),
    ),
    algorithms: [-7],
    exclude: [],
    attachment: null,
    residentKey: 'discouraged',
    userVerification: 'preferred',
    attestation: 'none',
    extensions: {},
    ...overrides,
  });

const authenticator = (options: Partial<VirtualAuthenticatorOptions> = {}) =>
  new VirtualAuthenticator({ protocol: 'ctap2', transport: 'usb', ...options });

nodeTest(
  'a credential is attested by its own key, and asserts with it',
  async () => {
    const a = authenticator();
    const made = await makeCredential([a], request({ attestation: 'direct' }));
    assert.ok('result' in made);
    const credential = made.result as MadeCredential;
    // packed self attestation: the authenticator data and the client data's
    // hash, signed by the credential's own key
    const authData = credential.authenticatorData;
    assert.equal(authData[32] & 0x41, 0x41, 'user present, attested');
    assert.deepEqual(
      [...authData.subarray(0, 32)],
      [...(await sha256(new TextEncoder().encode('example.test')))],
    );
    const key = await subtle.importKey(
      'spki',
      bs(credential.publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const clientDataJSON = new TextEncoder().encode(
      '{"type":"webauthn.create"}',
    );
    const object = credential.attestationObject;
    // the signature is the last byte string of the attestation statement
    const sigAt = [...object].findIndex(
      (_, i) =>
        object[i] === 0x63 && object[i + 1] === 0x73 && object[i + 2] === 0x69,
    );
    const sigLength = object[sigAt + 5];
    const sig = object.subarray(sigAt + 6, sigAt + 6 + sigLength);
    assert.ok(
      await subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        bs(rawSignature(sig)),
        bs(concat(authData, await sha256(clientDataJSON))),
      ),
      'the attestation verifies',
    );

    const getData = new TextEncoder().encode('{"type":"webauthn.get"}');
    const asserted = await getAssertion(
      [a],
      requestRequestOf({
        rpId: 'example.test',
        clientDataJSON: base64url(getData),
        allow: [base64url(credential.rawId)],
        userVerification: 'preferred',
        extensions: {},
      }),
    );
    assert.ok('result' in asserted);
    const assertion = asserted.result as MadeAssertion;
    assert.equal(
      new DataView(assertion.authenticatorData.buffer).getUint32(33),
      1,
    );
    assert.ok(
      await subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        bs(rawSignature(assertion.signature)),
        bs(concat(assertion.authenticatorData, await sha256(getData))),
      ),
      'the assertion verifies',
    );
  },
);

nodeTest(
  'what no authenticator can answer fails, and an unconsenting one waits',
  async () => {
    // a U2F key keeps no discoverable credential
    assert.deepEqual(
      Object.keys(
        await makeCredential(
          [authenticator({ protocol: 'ctap1/u2f' })],
          request({ residentKey: 'required' }),
        ),
      ),
      ['error', 'message'],
    );
    assert.deepEqual(
      await makeCredential(
        [authenticator({ isUserConsenting: false })],
        request(),
      ),
      { wait: true },
    );
    assert.deepEqual(await makeCredential([], request()), { wait: true });
    // an excluded credential the authenticator holds
    const a = authenticator();
    const made = await makeCredential([a], request());
    const id = (made as { result: MadeCredential }).result.rawId;
    const again = await makeCredential(
      [a],
      request({ exclude: [base64url(id)] }),
    );
    assert.equal((again as { error: string }).error, 'InvalidStateError');
  },
);

nodeTest('CBOR is written as CTAP2 writes it', () => {
  assert.deepEqual(
    [
      ...encodeCbor(
        new Map<number | string, never>([
          [1, 2 as never],
          [-1, 'a' as never],
        ]),
      ),
    ],
    [0xa2, 0x01, 0x02, 0x20, 0x61, 0x61],
  );
  assert.deepEqual(
    [...fromBase64url(base64url(new Uint8Array([250, 251, 252, 1])))!],
    [250, 251, 252, 1],
  );
  assert.equal(fromBase64url('not base64url!'), null);
});

async function page(
  markup: string,
  authenticators: VirtualAuthenticator[],
  url = 'https://example.test/page.html',
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: url,
      scripts: {
        devices: { authenticators: () => authenticators },
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  return {
    logs,
    async until(prefix: string) {
      const end = Date.now() + 8000;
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

const CREATE = `
  const create = (extra = {}) => navigator.credentials.create({ publicKey: {
    rp: { name: 'rp' },
    user: { id: new Uint8Array([1, 2]), name: 'n', displayName: 'N' },
    challenge: new Uint8Array([255]),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    ...extra,
  } });
`;

test('a page makes a credential on the host authenticator and asserts with it', async () => {
  const a = authenticator({ hasResidentKey: true });
  const shown = await page(
    `<script>${CREATE}
    (async () => {
      const c = await create({ authenticatorSelection: { residentKey: 'required' }, extensions: { credProps: true } });
      const data = new TextDecoder().decode(c.response.clientDataJSON);
      console.log('made', c instanceof PublicKeyCredential, c.type,
        c.response instanceof AuthenticatorAttestationResponse,
        c.response.getPublicKeyAlgorithm(), c.authenticatorAttachment,
        JSON.stringify(c.getClientExtensionResults()),
        data.startsWith('{"type":"webauthn.create","challenge":"_w","origin":"https://example.test","crossOrigin":false'));
      const got = await navigator.credentials.get({ publicKey: { challenge: new Uint8Array([1]) } });
      console.log('got', got.id === c.id, got.response instanceof AuthenticatorAssertionResponse,
        new Uint8Array(got.response.userHandle).join(','), Object.keys(got.toJSON()).join(','));
    })().catch((e) => console.log('made', e.name, e.message));
  </script>`,
    [a],
  );
  assert.equal(
    await shown.until('made'),
    'true public-key true -7 cross-platform {"credProps":{"rk":true}} true',
  );
  assert.equal(
    await shown.until('got'),
    'true true 1,2 id,rawId,response,authenticatorAttachment,clientExtensionResults,type',
  );
  assert.equal(a.credentials().length, 1);
});

test('a ceremony no authenticator can answer fails at once, and one with none attached waits for its timeout', async () => {
  const shown = await page(
    `<script>${CREATE}
    const started = performance.now();
    create({ authenticatorSelection: { userVerification: 'required' } }).catch((e) =>
      console.log('refused', e.name));
    navigator.credentials.get({ publicKey: { challenge: new Uint8Array([1]), timeout: 1000000 } })
      .catch((e) => console.log('unheld', e.name));
    create({ rp: { name: 'rp', id: 'other.test' } }).catch((e) => console.log('rp', e.name));
    create({ user: { id: new Uint8Array(65), name: 'n', displayName: 'N' } })
      .catch((e) => console.log('long', e.name));
  </script>`,
    [authenticator()],
  );
  assert.equal(await shown.until('refused'), 'NotAllowedError');
  assert.equal(await shown.until('unheld'), 'NotAllowedError');
  assert.equal(await shown.until('rp'), 'SecurityError');
  assert.equal(await shown.until('long'), 'TypeError');

  cleanup();
  const none = await page(
    `<script>${CREATE}
    const started = performance.now();
    create({ timeout: 50 }).catch((e) =>
      console.log('timed', e.name, performance.now() - started >= 40));
    const controller = new AbortController();
    navigator.credentials.create({ publicKey: {
      rp: { name: 'rp' }, user: { id: new Uint8Array(1), name: 'n', displayName: 'N' },
      challenge: new Uint8Array(1), pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    }, signal: controller.signal }).catch((e) => console.log('abort', e));
    controller.abort('why');
  </script>`,
    [],
  );
  assert.equal(await none.until('timed'), 'NotAllowedError true');
  assert.equal(await none.until('abort'), 'why');
});

test('navigator.credentials is a secure context’s alone, and its capabilities are sorted', async () => {
  const shown = await page(
    `<script>
    PublicKeyCredential.getClientCapabilities().then((c) => {
      const keys = Object.keys(c);
      console.log('capabilities', keys.join() === [...keys].sort().join(),
        c.userVerifyingPlatformAuthenticator);
    });
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then((v) =>
      console.log('uvpaa', v));
    navigator.credentials.create({ password: { id: 'id', password: 'pw' } }).then((c) =>
      console.log('password', c instanceof PasswordCredential, c.type, c.password));
  </script>`,
    [authenticator({ transport: 'internal', hasUserVerification: true })],
  );
  assert.equal(await shown.until('capabilities'), 'true true');
  assert.equal(await shown.until('uvpaa'), 'true');
  assert.equal(await shown.until('password'), 'true password pw');

  cleanup();
  const insecure = await page(
    `<script>console.log('insecure', 'credentials' in navigator, typeof PublicKeyCredential);</script>`,
    [],
    'http://example.test/page.html',
  );
  assert.equal(await insecure.until('insecure'), 'false undefined');
});

test('a digital credential request is checked and then waits for a wallet there is none of', async () => {
  const shown = await page(
    `<script>
    const request = (requests, signal) => navigator.credentials.get({ digital: { requests }, signal });
    request([]).catch((e) => console.log('empty', e.name));
    request([{ protocol: 'bogus', data: {} }]).catch((e) => console.log('bogus', e.name));
    request([{ protocol: 'org-iso-mdoc', data: {} }]).catch((e) => console.log('unactivated', e.name));
    console.log('allows', DigitalCredential.userAgentAllowsProtocol('openid4vp-v1-unsigned'),
      DigitalCredential.userAgentAllowsProtocol('a b'));
  </script>`,
    [],
  );
  assert.equal(await shown.until('empty'), 'TypeError');
  assert.equal(await shown.until('bogus'), 'TypeError');
  assert.equal(await shown.until('unactivated'), 'NotAllowedError');
  assert.equal(await shown.until('allows'), 'true false');
});
