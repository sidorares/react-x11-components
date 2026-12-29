// Web Authentication's authenticators, on the host: what `<Html scripts>`
// hands a page's `navigator.credentials.create()` and `get()` once its own
// realm has checked their arguments and made their client data
// (`scripts/credentials.ts`).
//
// Nothing here is a default a host gets without asking. A host that hands
// none (`HtmlDevices.authenticators`) is a machine with no authenticator
// attached, where a page's ceremony waits for one until its timeout and then
// fails with `NotAllowedError`, as it does in a browser whose user never
// touches a key. No platform authenticator is reached: Touch ID, Windows
// Hello and a phone over hybrid are each a platform's, signed, and none is
// here.
//
// What is here is a software authenticator, `VirtualAuthenticator`, with the
// options and credentials of WebAuthn's WebDriver extension (WebAuthn 3,
// 11.3 and 11.6), which is what WPT drives its tests with and what an
// application can hand a page for passkeys kept in software. Its keys are
// made, kept and used through the runtime's own `crypto.subtle`: ES256,
// EdDSA and RS256 where a CTAP2 authenticator is asked, ES256 alone for a
// U2F one. Its attestation is `none`, or self attestation in the `packed`
// format where a page asks for any other, since it has no certificate.
//
// The client's steps that pick an authenticator, and that wait where none
// can answer, are here too (`makeCredential`, `getAssertion`): which
// authenticator a ceremony goes to turns on what each can do, and that is
// the host's to know.

declare const TextEncoder: new () => { encode(text: string): Uint8Array };

/** A CTAP version a virtual authenticator speaks (WebAuthn 3, 11.3). */
export type AuthenticatorProtocol = 'ctap1/u2f' | 'ctap2' | 'ctap2_1';
/** How a virtual authenticator is reached (WebAuthn 3, 5.8.4). */
export type AuthenticatorTransport =
  'usb' | 'nfc' | 'ble' | 'smart-card' | 'hybrid' | 'internal';

/** A virtual authenticator's options (WebAuthn 3, 11.3, "Authenticator
 *  Configuration"). What is left out is its default. */
export interface VirtualAuthenticatorOptions {
  protocol: AuthenticatorProtocol;
  transport: AuthenticatorTransport;
  /** Whether it can keep discoverable credentials. Default false. */
  hasResidentKey?: boolean;
  /** Whether it can verify its user. Default false. */
  hasUserVerification?: boolean;
  /** Whether its user consents to a ceremony, the test of user presence.
   *  Default true; where false, every ceremony waits for good. */
  isUserConsenting?: boolean;
  /** Whether verifying its user succeeds. Default false. */
  isUserVerified?: boolean;
  /** The extensions it supports, by their WebDriver names: `largeBlob`,
   *  `credBlob`, `prf`, `minPinLength`. Default none. */
  extensions?: readonly string[];
  /** Whether a credential it makes is backup eligible. Default false. */
  defaultBackupEligibility?: boolean;
  /** Whether a credential it makes is backed up. Default false. */
  defaultBackupState?: boolean;
}

/** A credential a virtual authenticator keeps (WebAuthn 3, 11.6,
 *  "Credential Parameters"), its bytes as bytes. */
export interface VirtualCredential {
  credentialId: Uint8Array;
  isResidentCredential: boolean;
  rpId: string;
  /** Its private key, PKCS #8. */
  privateKey: Uint8Array;
  userHandle: Uint8Array | null;
  signCount: number;
  largeBlob: Uint8Array | null;
  backupEligibility: boolean;
  backupState: boolean;
  userName: string;
  userDisplayName: string;
}

/** What a page's `create()` asks of the authenticators, its arguments
 *  checked and its client data made (`scripts/credentials.ts`). */
export interface CredentialCreationRequest {
  rpId: string;
  user: { id: Uint8Array; name: string; displayName: string };
  clientDataJSON: Uint8Array;
  /** The algorithms a page accepts, its order of preference. */
  algorithms: readonly number[];
  exclude: readonly Uint8Array[];
  attachment: 'platform' | 'cross-platform' | null;
  residentKey: 'discouraged' | 'preferred' | 'required';
  userVerification: 'required' | 'preferred' | 'discouraged';
  attestation: string;
  extensions: CreationExtensions;
}

export interface CreationExtensions {
  credProps?: boolean;
  largeBlob?: { support: string } | null;
  credBlob?: Uint8Array | null;
  prf?: { first?: Uint8Array; second?: Uint8Array } | true | null;
  minPinLength?: boolean;
  credentialProtectionPolicy?: string | null;
  enforceCredentialProtectionPolicy?: boolean;
}

/** What a page's `get()` asks of the authenticators. */
export interface CredentialRequestRequest {
  rpId: string;
  clientDataJSON: Uint8Array;
  allow: readonly Uint8Array[];
  userVerification: 'required' | 'preferred' | 'discouraged';
  extensions: RequestExtensions;
}

export interface RequestExtensions {
  largeBlob?: { read?: boolean; write?: Uint8Array } | null;
  getCredBlob?: boolean;
  /** PRF inputs: for every credential, and by credential id (base64url). */
  prf?: {
    eval?: { first: Uint8Array; second?: Uint8Array } | null;
    byCredential?: Record<
      string,
      { first: Uint8Array; second?: Uint8Array }
    > | null;
  } | null;
}

/** A credential made. */
export interface MadeCredential {
  rawId: Uint8Array;
  attestationObject: Uint8Array;
  authenticatorData: Uint8Array;
  transports: string[];
  /** Its public key, SubjectPublicKeyInfo DER. */
  publicKey: Uint8Array;
  algorithm: number;
  attachment: 'platform' | 'cross-platform';
  /** The client extension outputs, bytes as bytes. */
  extensions: Record<string, unknown>;
}

/** An assertion made. */
export interface MadeAssertion {
  rawId: Uint8Array;
  authenticatorData: Uint8Array;
  signature: Uint8Array;
  userHandle: Uint8Array | null;
  attachment: 'platform' | 'cross-platform';
  extensions: Record<string, unknown>;
}

/** What a ceremony comes to: a result, a `DOMException`'s name, or no
 *  answer yet, which the page waits on until its timeout: no authenticator
 *  attached, or one whose user does not consent. */
export type CeremonyOutcome<T> =
  { result: T } | { error: string; message: string } | { wait: true };

// --- the runtime's crypto.subtle, structurally --------------------------------

interface RuntimeKey {
  readonly type: string;
  readonly algorithm: { name: string };
}
interface RuntimeSubtle {
  generateKey(
    algorithm: unknown,
    extractable: boolean,
    usages: string[],
  ): Promise<{ privateKey: RuntimeKey; publicKey: RuntimeKey }>;
  importKey(
    format: string,
    data: unknown,
    algorithm: unknown,
    extractable: boolean,
    usages: string[],
  ): Promise<RuntimeKey>;
  exportKey(format: string, key: RuntimeKey): Promise<unknown>;
  sign(
    algorithm: unknown,
    key: RuntimeKey,
    data: Uint8Array,
  ): Promise<ArrayBuffer>;
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
}
interface RuntimeCrypto {
  subtle: RuntimeSubtle;
  getRandomValues(bytes: Uint8Array): Uint8Array;
}
const runtimeCrypto = (): RuntimeCrypto => {
  const c = (globalThis as { crypto?: RuntimeCrypto }).crypto;
  if (!c?.subtle) throw new Error('this runtime has no crypto.subtle');
  return c;
};
const randomBytes = (n: number): Uint8Array =>
  runtimeCrypto().getRandomValues(new Uint8Array(n));
const sha256 = async (bytes: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await runtimeCrypto().subtle.digest('SHA-256', bytes));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const concat = (...parts: Uint8Array[]): Uint8Array => {
  let length = 0;
  for (const p of parts) length += p.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Base64url with no padding (RFC 4648, 5), WebAuthn's own. */
export function base64url(bytes: Uint8Array): string {
  const table =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      table[n >> 18] +
      table[(n >> 12) & 63] +
      table[(n >> 6) & 63] +
      table[n & 63];
  }
  if (i < bytes.length) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8);
    out += table[n >> 18] + table[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += table[(n >> 6) & 63];
  }
  return out;
}

/** Bytes of base64url, with or without padding; null where it is not. */
export function fromBase64url(text: string): Uint8Array | null {
  const clean = text.replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean) || clean.length % 4 === 1) return null;
  const table =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 6) | table.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

// --- CBOR, as CTAP2 writes it -------------------------------------------------

/** A CBOR value: maps are `Map`s, written in the order they hold. */
export type Cbor =
  | number
  | string
  | boolean
  | Uint8Array
  | readonly Cbor[]
  | Map<number | string, Cbor>;

const head = (major: number, n: number): number[] => {
  const m = major << 5;
  if (n < 24) return [m | n];
  if (n < 0x100) return [m | 24, n];
  if (n < 0x10000) return [m | 25, n >> 8, n & 255];
  return [m | 26, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** CBOR of a value, in CTAP2's canonical form where its maps are written in
 *  that order (RFC 8949, 4.2.1; CTAP 2.1, 8). */
export function encodeCbor(value: Cbor): Uint8Array {
  const out: number[] = [];
  const put = (v: Cbor): void => {
    if (typeof v === 'number') {
      if (v >= 0) out.push(...head(0, v));
      else out.push(...head(1, -1 - v));
    } else if (typeof v === 'boolean') out.push(v ? 0xf5 : 0xf4);
    else if (typeof v === 'string') {
      const b = utf8(v);
      out.push(...head(3, b.length), ...b);
    } else if (v instanceof Uint8Array) {
      out.push(...head(2, v.length));
      for (const byte of v) out.push(byte);
    } else if (v instanceof Map) {
      out.push(...head(5, v.size));
      for (const [k, item] of v) {
        put(k);
        put(item);
      }
    } else {
      out.push(...head(4, v.length));
      for (const item of v) put(item);
    }
  };
  put(value);
  return new Uint8Array(out);
}

// --- keys ----------------------------------------------------------------------

/** The COSE algorithms a CTAP2 authenticator here makes keys of, its order of
 *  preference where a page names several. */
const CTAP2_ALGORITHMS = [-7, -8, -257];

const KEY_ALGORITHMS: Record<
  number,
  { gen: unknown; imp: unknown; sign: unknown }
> = {
  [-7]: {
    gen: { name: 'ECDSA', namedCurve: 'P-256' },
    imp: { name: 'ECDSA', namedCurve: 'P-256' },
    sign: { name: 'ECDSA', hash: 'SHA-256' },
  },
  [-8]: {
    gen: { name: 'Ed25519' },
    imp: { name: 'Ed25519' },
    sign: { name: 'Ed25519' },
  },
  [-257]: {
    gen: {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    imp: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    sign: { name: 'RSASSA-PKCS1-v1_5' },
  },
};

interface Jwk {
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
  d?: string;
}

/** A credential's key, held. */
interface HeldKey {
  algorithm: number;
  privateKey: RuntimeKey;
  /** Its COSE public key. */
  cose: Uint8Array;
  /** Its public key, SubjectPublicKeyInfo DER. */
  spki: Uint8Array;
}

const b64u = (text: string | undefined): Uint8Array =>
  fromBase64url(text ?? '') ?? new Uint8Array(0);

async function holdKey(
  algorithm: number,
  privateKey: RuntimeKey,
): Promise<HeldKey> {
  const subtle = runtimeCrypto().subtle;
  const jwk = (await subtle.exportKey('jwk', privateKey)) as Jwk;
  const pub: Jwk = { ...jwk };
  delete pub.d;
  for (const part of ['p', 'q', 'dp', 'dq', 'qi', 'key_ops', 'ext']) {
    delete (pub as Record<string, unknown>)[part];
  }
  const publicKey = await subtle.importKey(
    'jwk',
    pub,
    KEY_ALGORITHMS[algorithm].imp,
    true,
    ['verify'],
  );
  const spki = new Uint8Array(
    (await subtle.exportKey('spki', publicKey)) as ArrayBuffer,
  );
  let map: Map<number, Cbor>;
  if (algorithm === -7) {
    map = new Map<number, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, b64u(jwk.x)],
      [-3, b64u(jwk.y)],
    ]);
  } else if (algorithm === -8) {
    map = new Map<number, Cbor>([
      [1, 1],
      [3, -8],
      [-1, 6],
      [-2, b64u(jwk.x)],
    ]);
  } else {
    map = new Map<number, Cbor>([
      [1, 3],
      [3, -257],
      [-1, b64u(jwk.n)],
      [-2, b64u(jwk.e)],
    ]);
  }
  return { algorithm, privateKey, cose: encodeCbor(map), spki };
}

/** A key of its PKCS #8, whichever algorithm it is of; null where it is
 *  none of them. */
async function importPrivateKey(pkcs8: Uint8Array): Promise<HeldKey | null> {
  const subtle = runtimeCrypto().subtle;
  for (const algorithm of CTAP2_ALGORITHMS) {
    try {
      const key = await subtle.importKey(
        'pkcs8',
        pkcs8,
        KEY_ALGORITHMS[algorithm].imp,
        true,
        ['sign'],
      );
      return await holdKey(algorithm, key);
    } catch {
      // not this algorithm's
    }
  }
  return null;
}

/** An ECDSA signature as raw r || s, as DER (RFC 3279, 2.2.3), which
 *  WebAuthn signatures are. */
function derSignature(raw: Uint8Array): Uint8Array {
  const half = raw.length / 2;
  const int = (bytes: Uint8Array): number[] => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    const v = [...bytes.subarray(i)];
    if (v[0] & 0x80) v.unshift(0);
    return [0x02, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, half)), ...int(raw.subarray(half))];
  return new Uint8Array([0x30, body.length, ...body]);
}

async function signWith(key: HeldKey, data: Uint8Array): Promise<Uint8Array> {
  const raw = new Uint8Array(
    await runtimeCrypto().subtle.sign(
      KEY_ALGORITHMS[key.algorithm].sign,
      key.privateKey,
      data,
    ),
  );
  return key.algorithm === -7 ? derSignature(raw) : raw;
}

/** A key that is no credential's, which signs as an ES256 one does: a
 *  payment's browser bound key (`payments.ts`). */
export interface SigningKey {
  /** Its COSE public key. */
  cose: Uint8Array;
  sign(data: Uint8Array): Promise<Uint8Array>;
}

export async function makeSigningKey(): Promise<SigningKey> {
  const pair = await runtimeCrypto().subtle.generateKey(
    KEY_ALGORITHMS[-7].gen,
    true,
    ['sign', 'verify'],
  );
  const key = await holdKey(-7, pair.privateKey);
  return { cose: key.cose, sign: (data) => signWith(key, data) };
}

async function hmacSha256(
  key: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const subtle = runtimeCrypto().subtle;
  const k = await subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await subtle.sign('HMAC', k, data));
}

/** WebAuthn PRF's salt of an input (WebAuthn 3, 10.1.4). */
const prfSalt = async (input: Uint8Array): Promise<Uint8Array> =>
  sha256(concat(utf8('WebAuthn PRF'), new Uint8Array([0]), input));

// --- the authenticator ------------------------------------------------------------

interface Held extends VirtualCredential {
  key: HeldKey;
  /** hmac-secret's per-credential secret, made as it is first asked for. */
  credRandom?: Uint8Array;
  credBlob?: Uint8Array | null;
}

/** Authenticator data's flags (WebAuthn 3, 6.1). */
const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;
const ED = 0x80;

let lastAuthenticatorId = 0;

/**
 * A software authenticator (WebAuthn 3, 11.3): the virtual authenticator of
 * WebAuthn's WebDriver extension, which keeps its credentials in memory.
 */
export class VirtualAuthenticator {
  /** Its id, as WebDriver names it. */
  readonly id: string;
  readonly protocol: AuthenticatorProtocol;
  readonly transport: AuthenticatorTransport;
  readonly hasResidentKey: boolean;
  readonly hasUserVerification: boolean;
  isUserConsenting: boolean;
  isUserVerified: boolean;
  readonly extensions: ReadonlySet<string>;
  readonly defaultBackupEligibility: boolean;
  readonly defaultBackupState: boolean;
  private readonly _held: Held[] = [];

  constructor(options: VirtualAuthenticatorOptions) {
    this.id = `authenticator-${++lastAuthenticatorId}`;
    this.protocol = options.protocol;
    this.transport = options.transport;
    this.hasResidentKey = options.hasResidentKey ?? false;
    this.hasUserVerification = options.hasUserVerification ?? false;
    this.isUserConsenting = options.isUserConsenting ?? true;
    this.isUserVerified = options.isUserVerified ?? false;
    this.extensions = new Set(options.extensions ?? []);
    this.defaultBackupEligibility = options.defaultBackupEligibility ?? false;
    this.defaultBackupState = options.defaultBackupState ?? false;
  }

  /** Whether it is the platform's (WebAuthn 3, 6.2.1). */
  get attachment(): 'platform' | 'cross-platform' {
    return this.transport === 'internal' ? 'platform' : 'cross-platform';
  }
  /** Whether it can keep discoverable credentials: no U2F authenticator can. */
  get canKeepResident(): boolean {
    return this.protocol !== 'ctap1/u2f' && this.hasResidentKey;
  }
  /** Whether it can verify its user: no U2F authenticator can. */
  get canVerifyUser(): boolean {
    return this.protocol !== 'ctap1/u2f' && this.hasUserVerification;
  }

  /** Keep a credential (WebAuthn 3, 11.6, "Add Credential"). Rejects where
   *  its private key is no key of an algorithm here, or it is discoverable
   *  and this authenticator keeps none. */
  async addCredential(credential: VirtualCredential): Promise<void> {
    if (credential.isResidentCredential && !this.canKeepResident) {
      throw new Error('this authenticator keeps no discoverable credentials');
    }
    const key = await importPrivateKey(credential.privateKey);
    if (!key)
      throw new Error('the private key is no key of ES256, EdDSA or RS256');
    this._remove(credential.credentialId);
    this._held.push({ ...credential, key });
  }

  /** What it keeps (WebAuthn 3, 11.7, "Get Credentials"). */
  credentials(): VirtualCredential[] {
    return this._held.map((h) => ({
      credentialId: h.credentialId,
      isResidentCredential: h.isResidentCredential,
      rpId: h.rpId,
      privateKey: h.privateKey,
      userHandle: h.userHandle,
      signCount: h.signCount,
      largeBlob: h.largeBlob,
      backupEligibility: h.backupEligibility,
      backupState: h.backupState,
      userName: h.userName,
      userDisplayName: h.userDisplayName,
    }));
  }

  /** Forget a credential (11.8); answers whether it kept it. */
  removeCredential(credentialId: Uint8Array): boolean {
    return this._remove(credentialId);
  }
  /** Forget every credential (11.9). */
  removeAllCredentials(): void {
    this._held.length = 0;
  }
  /** Change a credential's backup flags (11.11); answers whether it kept it. */
  setCredentialProperties(
    credentialId: Uint8Array,
    props: { backupEligibility?: boolean; backupState?: boolean },
  ): boolean {
    const h = this._find(credentialId);
    if (!h) return false;
    if (typeof props.backupEligibility === 'boolean') {
      h.backupEligibility = props.backupEligibility;
    }
    if (typeof props.backupState === 'boolean')
      h.backupState = props.backupState;
    return true;
  }

  /** A user's names on its discoverable credentials for a relying party. */
  renameUser(
    rpId: string,
    userId: Uint8Array,
    name: string,
    displayName: string,
  ): void {
    for (const h of this._held) {
      if (h.rpId === rpId && h.userHandle && sameBytes(h.userHandle, userId)) {
        h.userName = name;
        h.userDisplayName = displayName;
      }
    }
  }

  private _find(id: Uint8Array): Held | undefined {
    return this._held.find((h) => sameBytes(h.credentialId, id));
  }
  private _remove(id: Uint8Array): boolean {
    const i = this._held.findIndex((h) => sameBytes(h.credentialId, id));
    if (i < 0) return false;
    this._held.splice(i, 1);
    return true;
  }

  /** Whether it keeps one of these credentials for the relying party. */
  holdsAny(rpId: string, ids: readonly Uint8Array[]): boolean {
    return this._held.some(
      (h) => h.rpId === rpId && ids.some((id) => sameBytes(id, h.credentialId)),
    );
  }

  /** The credentials it would assert with, best first. */
  candidates(
    rpId: string,
    allow: readonly Uint8Array[],
  ): readonly VirtualCredential[] {
    return this._candidates(rpId, allow);
  }
  private _candidates(rpId: string, allow: readonly Uint8Array[]): Held[] {
    return this._held.filter(
      (h) =>
        h.rpId === rpId &&
        (allow.length
          ? allow.some((id) => sameBytes(id, h.credentialId))
          : h.isResidentCredential),
    );
  }

  /**
   * authenticatorMakeCredential (WebAuthn 3, 6.3.2), once the client has
   * chosen this authenticator: a credential of the first algorithm here the
   * page accepts, discoverable as `resident` says.
   */
  async makeCredential(
    request: CredentialCreationRequest,
    resident: boolean,
    verified: boolean,
  ): Promise<MadeCredential> {
    const supported = this.protocol === 'ctap1/u2f' ? [-7] : CTAP2_ALGORITHMS;
    const algorithm = request.algorithms.find((a) => supported.includes(a))!;
    const pair = await runtimeCrypto().subtle.generateKey(
      KEY_ALGORITHMS[algorithm].gen,
      true,
      ['sign', 'verify'],
    );
    const key = await holdKey(algorithm, pair.privateKey);
    const pkcs8 = new Uint8Array(
      (await runtimeCrypto().subtle.exportKey(
        'pkcs8',
        pair.privateKey,
      )) as ArrayBuffer,
    );
    const credentialId = randomBytes(this.protocol === 'ctap1/u2f' ? 64 : 16);
    const ext = request.extensions;
    const held: Held = {
      credentialId,
      isResidentCredential: resident,
      rpId: request.rpId,
      privateKey: pkcs8,
      userHandle: resident ? request.user.id : null,
      signCount: 0,
      largeBlob: null,
      backupEligibility: this.defaultBackupEligibility,
      backupState: this.defaultBackupState,
      userName: request.user.name,
      userDisplayName: request.user.displayName,
      key,
      credBlob: null,
    };
    const authenticatorExtensions = new Map<string, Cbor>();
    const outputs: Record<string, unknown> = {};
    if (ext.credBlob && this.extensions.has('credBlob')) {
      const stored = ext.credBlob.length <= 32;
      if (stored) held.credBlob = ext.credBlob;
      authenticatorExtensions.set('credBlob', stored);
      outputs.credBlob = stored;
    }
    if (ext.prf && !this.extensions.has('prf')) {
      outputs.prf = { enabled: false };
    } else if (ext.prf) {
      held.credRandom = randomBytes(32);
      authenticatorExtensions.set('hmac-secret', true);
      const prf: Record<string, unknown> = { enabled: true };
      if (ext.prf !== true && ext.prf.first) {
        const results: Record<string, Uint8Array> = {
          first: await hmacSha256(
            held.credRandom,
            await prfSalt(ext.prf.first),
          ),
        };
        if (ext.prf.second) {
          results.second = await hmacSha256(
            held.credRandom,
            await prfSalt(ext.prf.second),
          );
        }
        prf.results = results;
      }
      outputs.prf = prf;
    }
    if (ext.minPinLength && this.extensions.has('minPinLength')) {
      authenticatorExtensions.set('minPinLength', 4);
    }
    if (ext.largeBlob) {
      outputs.largeBlob = {
        supported: resident && this.extensions.has('largeBlob'),
      };
    }
    this._held.push(held);
    let flags = UP | AT;
    if (verified) flags |= UV;
    if (held.backupEligibility) flags |= BE;
    if (held.backupState) flags |= BS;
    if (authenticatorExtensions.size) flags |= ED;
    const idLength = new Uint8Array([
      credentialId.length >> 8,
      credentialId.length & 255,
    ]);
    const authenticatorData = concat(
      await sha256(utf8(request.rpId)),
      new Uint8Array([flags, 0, 0, 0, 0]),
      new Uint8Array(16),
      idLength,
      credentialId,
      key.cose,
      authenticatorExtensions.size
        ? encodeCbor(authenticatorExtensions)
        : new Uint8Array(0),
    );
    let attestationObject: Uint8Array;
    if (request.attestation === 'none') {
      attestationObject = encodeCbor(
        new Map<string, Cbor>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authenticatorData],
        ]),
      );
    } else {
      const sig = await signWith(
        key,
        concat(authenticatorData, await sha256(request.clientDataJSON)),
      );
      attestationObject = encodeCbor(
        new Map<string, Cbor>([
          ['fmt', 'packed'],
          [
            'attStmt',
            new Map<string, Cbor>([
              ['alg', algorithm],
              ['sig', sig],
            ]),
          ],
          ['authData', authenticatorData],
        ]),
      );
    }
    return {
      rawId: credentialId,
      attestationObject,
      authenticatorData,
      transports: [this.transport],
      publicKey: key.spki,
      algorithm,
      attachment: this.attachment,
      extensions: outputs,
    };
  }

  /**
   * authenticatorGetAssertion (WebAuthn 3, 6.3.3) with the credential the
   * client chose of this authenticator's.
   */
  async getAssertion(
    request: CredentialRequestRequest,
    credential: VirtualCredential,
    verified: boolean,
  ): Promise<MadeAssertion> {
    const held = this._find(credential.credentialId)!;
    held.signCount++;
    const ext = request.extensions;
    const authenticatorExtensions = new Map<string, Cbor>();
    const outputs: Record<string, unknown> = {};
    if (ext.getCredBlob && this.extensions.has('credBlob')) {
      const blob = held.credBlob ?? new Uint8Array(0);
      authenticatorExtensions.set('credBlob', blob);
      outputs.getCredBlob = blob;
    }
    const credRandom = this.extensions.has('prf') ? held.credRandom : undefined;
    if (ext.prf && !credRandom) {
      outputs.prf = {};
    } else if (ext.prf && credRandom) {
      const input =
        ext.prf.byCredential?.[base64url(held.credentialId)] ?? ext.prf.eval;
      if (input) {
        const results: Record<string, Uint8Array> = {
          first: await hmacSha256(credRandom, await prfSalt(input.first)),
        };
        if (input.second) {
          results.second = await hmacSha256(
            credRandom,
            await prfSalt(input.second),
          );
        }
        outputs.prf = { results };
      } else outputs.prf = {};
    }
    if (
      ext.largeBlob &&
      this.extensions.has('largeBlob') &&
      held.isResidentCredential
    ) {
      if (ext.largeBlob.read) {
        outputs.largeBlob = held.largeBlob ? { blob: held.largeBlob } : {};
      } else if (ext.largeBlob.write) {
        held.largeBlob = ext.largeBlob.write;
        outputs.largeBlob = { written: true };
      }
    } else if (ext.largeBlob?.write) outputs.largeBlob = { written: false };
    else if (ext.largeBlob?.read) outputs.largeBlob = {};
    let flags = UP;
    if (verified) flags |= UV;
    if (held.backupEligibility) flags |= BE;
    if (held.backupState) flags |= BS;
    if (authenticatorExtensions.size) flags |= ED;
    const count = held.signCount;
    const authenticatorData = concat(
      await sha256(utf8(request.rpId)),
      new Uint8Array([
        flags,
        (count >>> 24) & 255,
        (count >> 16) & 255,
        (count >> 8) & 255,
        count & 255,
      ]),
      authenticatorExtensions.size
        ? encodeCbor(authenticatorExtensions)
        : new Uint8Array(0),
    );
    const signature = await signWith(
      held.key,
      concat(authenticatorData, await sha256(request.clientDataJSON)),
    );
    return {
      rawId: held.credentialId,
      authenticatorData,
      signature,
      userHandle: held.isResidentCredential ? held.userHandle : null,
      attachment: this.attachment,
      extensions: outputs,
    };
  }
}

// --- the client's choice of authenticator ------------------------------------------

/**
 * A page's `create()` taken to the authenticators (WebAuthn 3, 5.1.3, from
 * step 20): the first that can answer it, by its attachment, its keeping of
 * discoverable credentials, its verifying of its user, its algorithms and
 * its extensions, and whose user consents. One that holds an excluded
 * credential answers `InvalidStateError` once its user consents. Where none
 * is attached, or the only ones that could answer have users who do not
 * consent, the page waits; where none can answer, it is `NotAllowedError`
 * at once, as a browser's virtual environment has it, since no user is
 * there to try another key.
 */
export async function makeCredential(
  authenticators: readonly VirtualAuthenticator[],
  request: CredentialCreationRequest,
): Promise<CeremonyOutcome<MadeCredential>> {
  let waiting = !authenticators.length;
  for (const a of authenticators) {
    if (request.attachment && request.attachment !== a.attachment) continue;
    if (request.residentKey === 'required' && !a.canKeepResident) continue;
    if (request.userVerification === 'required' && !a.canVerifyUser) continue;
    if (request.extensions.largeBlob?.support === 'required') {
      if (!a.extensions.has('largeBlob') || !a.canKeepResident) continue;
    }
    if (!a.isUserConsenting) {
      waiting = true;
      continue;
    }
    if (a.holdsAny(request.rpId, request.exclude)) {
      return {
        error: 'InvalidStateError',
        message: 'The authenticator holds one of the excluded credentials.',
      };
    }
    const supported = a.protocol === 'ctap1/u2f' ? [-7] : CTAP2_ALGORITHMS;
    if (!request.algorithms.some((alg) => supported.includes(alg))) continue;
    const verifies =
      a.canVerifyUser && request.userVerification !== 'discouraged';
    if (request.userVerification === 'required' && !a.isUserVerified) continue;
    const verified = verifies && a.isUserVerified;
    const resident =
      a.canKeepResident &&
      (request.residentKey === 'required' ||
        request.residentKey === 'preferred' ||
        request.extensions.largeBlob?.support === 'required');
    const made = await a.makeCredential(request, resident, verified);
    if (request.extensions.credProps) {
      // a CTAP 2.0 authenticator may keep any credential discoverable, so
      // nothing is said of one it was not asked to (as Chromium has it)
      made.extensions.credProps =
        a.protocol === 'ctap2' &&
        a.canKeepResident &&
        request.residentKey === 'discouraged'
          ? {}
          : { rk: resident };
    }
    return { result: made };
  }
  return waiting ? { wait: true } : notAllowed();
}

const notAllowed = (): { error: string; message: string } => ({
  error: 'NotAllowedError',
  message:
    'The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.',
});

/**
 * A page's `get()` taken to the authenticators (WebAuthn 3, 5.1.4, from
 * step 18): the first that holds a credential it may assert with — one the
 * page allows, or a discoverable one where it allows none — and whose user
 * consents and, where the page requires it, is verified. It waits and
 * fails as `makeCredential` does.
 */
export async function getAssertion(
  authenticators: readonly VirtualAuthenticator[],
  request: CredentialRequestRequest,
): Promise<CeremonyOutcome<MadeAssertion>> {
  let waiting = !authenticators.length;
  for (const a of authenticators) {
    if (request.userVerification === 'required' && !a.canVerifyUser) continue;
    const found = a.candidates(request.rpId, request.allow);
    if (!found.length) continue;
    if (!a.isUserConsenting) {
      waiting = true;
      continue;
    }
    if (request.userVerification === 'required' && !a.isUserVerified) continue;
    const verified =
      a.canVerifyUser &&
      request.userVerification !== 'discouraged' &&
      a.isUserVerified;
    return { result: await a.getAssertion(request, found[0], verified) };
  }
  return waiting ? { wait: true } : notAllowed();
}

// --- signals --------------------------------------------------------------------

/** `PublicKeyCredential.signalUnknownCredential()` (WebAuthn 3, 5.1.10): the
 *  relying party no longer knows the credential, which an authenticator
 *  that keeps it as discoverable forgets. */
export function signalUnknownCredential(
  authenticators: readonly VirtualAuthenticator[],
  rpId: string,
  credentialId: Uint8Array,
): void {
  for (const a of authenticators) {
    for (const c of a.credentials()) {
      if (
        c.rpId === rpId &&
        c.isResidentCredential &&
        sameBytes(c.credentialId, credentialId)
      ) {
        a.removeCredential(c.credentialId);
      }
    }
  }
}

/** `signalAllAcceptedCredentials()` (5.1.11): the credentials the relying
 *  party accepts for a user, which every other discoverable credential of
 *  that user's is forgotten for. */
export function signalAllAcceptedCredentials(
  authenticators: readonly VirtualAuthenticator[],
  rpId: string,
  userId: Uint8Array,
  accepted: readonly Uint8Array[],
): void {
  for (const a of authenticators) {
    for (const c of a.credentials()) {
      if (
        c.rpId === rpId &&
        c.isResidentCredential &&
        c.userHandle &&
        sameBytes(c.userHandle, userId) &&
        !accepted.some((id) => sameBytes(id, c.credentialId))
      ) {
        a.removeCredential(c.credentialId);
      }
    }
  }
}

/** `signalCurrentUserDetails()` (5.1.12): a user's name and display name
 *  now, which its discoverable credentials take. */
export function signalCurrentUserDetails(
  authenticators: readonly VirtualAuthenticator[],
  rpId: string,
  userId: Uint8Array,
  name: string,
  displayName: string,
): void {
  for (const a of authenticators) a.renameUser(rpId, userId, name, displayName);
}

// --- the realm's wire ---------------------------------------------------------------

/* What `scripts/credentials.ts` sends and is told, as JSON: bytes as
 * base64url, and in what a ceremony comes to, a byte string of an extension
 * output as `{ $b }`. */

const bytesOf = (v: unknown): Uint8Array =>
  typeof v === 'string'
    ? (fromBase64url(v) ?? new Uint8Array(0))
    : new Uint8Array(0);
const maybeBytes = (v: unknown): Uint8Array | null =>
  typeof v === 'string' ? fromBase64url(v) : null;
type Wire = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A `create()` request of its JSON. */
export function creationRequestOf(json: Wire): CredentialCreationRequest {
  const ext = json.extensions ?? {};
  return {
    rpId: String(json.rpId),
    user: {
      id: bytesOf(json.user?.id),
      name: String(json.user?.name ?? ''),
      displayName: String(json.user?.displayName ?? ''),
    },
    clientDataJSON: bytesOf(json.clientDataJSON),
    algorithms: (json.algorithms ?? []).map(Number),
    exclude: (json.exclude ?? []).map(bytesOf),
    attachment: json.attachment ?? null,
    residentKey: json.residentKey,
    userVerification: json.userVerification,
    attestation: String(json.attestation ?? 'none'),
    extensions: {
      credProps: !!ext.credProps,
      largeBlob: ext.largeBlob ?? null,
      credBlob: maybeBytes(ext.credBlob),
      prf:
        ext.prf === true
          ? true
          : ext.prf
            ? {
                first: bytesOf(ext.prf.first),
                second: maybeBytes(ext.prf.second) ?? undefined,
              }
            : null,
      minPinLength: !!ext.minPinLength,
    },
  };
}

/** A `get()` request of its JSON. */
export function requestRequestOf(json: Wire): CredentialRequestRequest {
  const ext = json.extensions ?? {};
  const values = (v: Wire | null | undefined) =>
    v
      ? { first: bytesOf(v.first), second: maybeBytes(v.second) ?? undefined }
      : null;
  let byCredential: Record<
    string,
    { first: Uint8Array; second?: Uint8Array }
  > | null = null;
  if (ext.prf?.byCredential) {
    byCredential = {};
    for (const key of Object.keys(ext.prf.byCredential)) {
      byCredential[key] = values(ext.prf.byCredential[key])!;
    }
  }
  return {
    rpId: String(json.rpId),
    clientDataJSON: bytesOf(json.clientDataJSON),
    allow: (json.allow ?? []).map(bytesOf),
    userVerification: json.userVerification,
    extensions: {
      largeBlob: ext.largeBlob
        ? {
            read: !!ext.largeBlob.read,
            write: maybeBytes(ext.largeBlob.write) ?? undefined,
          }
        : null,
      getCredBlob: !!ext.getCredBlob,
      prf: ext.prf ? { eval: values(ext.prf.eval), byCredential } : null,
    },
  };
}

/** What a ceremony came to, as the realm is told it. */
export function ceremonyJson(outcome: CeremonyOutcome<unknown>): Wire {
  if (!('result' in outcome)) return outcome;
  const outputs = (v: unknown): unknown => {
    if (v instanceof Uint8Array) return { $b: base64url(v) };
    if (v === null || typeof v !== 'object') return v;
    const out: Wire = {};
    for (const key of Object.keys(v)) out[key] = outputs((v as Wire)[key]);
    return out;
  };
  const r = outcome.result as Wire;
  const result: Wire = {};
  for (const key of Object.keys(r)) {
    const v = r[key];
    if (key === 'extensions') result.extensions = outputs(v);
    else if (v instanceof Uint8Array) result[key] = base64url(v);
    else result[key] = v;
  }
  return { result };
}
