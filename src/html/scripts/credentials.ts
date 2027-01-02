// Credential Management and Web Authentication, in a page's realm:
// `navigator.credentials`, `Credential`, `PasswordCredential`,
// `FederatedCredential`, `PublicKeyCredential` and its responses.
//
// The split is the specification's. What a method does before it goes "in
// parallel" is here: converting its arguments as Web IDL does, the
// relying-party checks, the client data, the timer and the abort. What an
// authenticator does is the host's (`../webauthn.ts`, the `webauthn` op and
// the `__webauthn` entry), whose `HtmlDevices.authenticators` are what is
// attached. With none, a ceremony waits until its timeout and then fails with
// `NotAllowedError`, as in a browser whose user never touches a key.
//
// A password or a federated credential is made and stored nowhere: `get()`
// of one answers null, which is what a browser with no saved password for
// the origin answers, and `store()` keeps nothing.
//
// What crosses is primitives and JSON, bytes as base64url.

declare const TextEncoder: new () => { encode(text: string): Uint8Array };

/** What `installDom` hands this. */
export interface CredentialsDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  DOMException: unknown;
  /** Run a function in `ms` milliseconds; answers how to cancel it. */
  after(fn: () => void, ms: number): () => void;
  /** The document a navigator is of: undefined for no navigator, null for
   *  one whose document is gone. */
  docOf(nav: unknown): unknown;
  /** Whether a document is fully active. */
  active(doc: unknown): boolean;
  /** Whether a document may use a policy-controlled feature. */
  allowed(feature: string, doc: unknown): boolean;
  /** A document's number for the host, undefined for the realm's own. */
  docId(doc: unknown): unknown;
  hasTransientActivation(): boolean;
  consumeActivation(): void;
  /** Whether a value is one of the realm's `AbortSignal`s. */
  isSignal(value: unknown): boolean;
  /** A signal's state, past what a page can patch. */
  aborted(signal: unknown): boolean;
  reason(signal: unknown): unknown;
  /** Be told as a signal aborts; answers how to stop. */
  onAbort(signal: unknown, fn: () => void): () => void;
  /** Whether a value is one of the realm's `<form>` elements. */
  isForm(value: unknown): boolean;
}

/** What `installDom` has of this. */
export interface CredentialsInternals {
  /** `navigator.credentials`, and the interfaces of the global, as the realm
   *  is a window's or a worker's, secure or not. */
  place(proto: object, worker: boolean, secure: boolean): void;
  interfaces(worker: boolean, secure: boolean): Record<string, unknown>;
  names: readonly string[];
  /** A payment confirmed, as the `PublicKeyCredential` it is, its client data
   *  the host's (`payment.ts`). */
  confirmed(result: unknown): unknown;
  base64url(bytes: Uint8Array): string;
}

export function installCredentials(
  deps: CredentialsDeps,
): CredentialsInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const DOMException: Any = D.DOMException;
  const P: Any = Promise;
  const freeze: Any = Object.freeze;
  const stringify: Any = JSON.stringify;
  const parse: Any = JSON.parse;
  const toString: Any = Object.prototype.toString;

  // --- base64url -------------------------------------------------------------------

  const TABLE =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const b64 = (bytes: Uint8Array): string => {
    let out = '';
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      out +=
        TABLE[n >> 18] +
        TABLE[(n >> 12) & 63] +
        TABLE[(n >> 6) & 63] +
        TABLE[n & 63];
    }
    if (i < bytes.length) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8);
      out += TABLE[n >> 18] + TABLE[(n >> 12) & 63];
      if (i + 1 < bytes.length) out += TABLE[(n >> 6) & 63];
    }
    return out;
  };
  /** Bytes of base64url (WebAuthn 3, 5.10.1's Base64URLString, padding
   *  allowed); null where the text is none. */
  const unb64 = (text: string): Uint8Array | null => {
    const clean = text.replace(/=+$/, '');
    if (!/^[A-Za-z0-9_-]*$/.test(clean) || clean.length % 4 === 1) return null;
    const out: number[] = [];
    let bits = 0;
    let value = 0;
    for (let i = 0; i < clean.length; i++) {
      value = (value << 6) | TABLE.indexOf(clean[i]);
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((value >> bits) & 255);
      }
    }
    return new Uint8Array(out);
  };
  const bufferOf = (bytes: Uint8Array): ArrayBuffer => {
    const out = new ArrayBuffer(bytes.length);
    new Uint8Array(out).set(bytes);
    return out;
  };
  const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

  // --- Web IDL conversions --------------------------------------------------------

  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');
  const fail = (method: string, on: string, what: string): never => {
    throw new TypeError(`Failed to execute '${method}' on '${on}': ${what}`);
  };
  /** A dictionary (Web IDL 3.2.17): undefined and null are an empty one. */
  const dict = (v: Any, type: string, where: string): Any => {
    if (v === undefined || v === null) return {};
    if (!isObject(v)) {
      throw new TypeError(
        `${where}The provided value is not of type '${type}'.`,
      );
    }
    return v;
  };
  const required = (
    v: Any,
    member: string,
    type: string,
    where: string,
  ): Any => {
    if (v === undefined) {
      throw new TypeError(
        `${where}Failed to read the '${member}' property from '${type}': Required member is undefined.`,
      );
    }
    return v;
  };
  const domString = (v: Any): string => {
    if (typeof v === 'symbol') {
      throw new TypeError('Cannot convert a Symbol value to a string');
    }
    return String(v);
  };
  const usvString = (v: Any): string =>
    domString(v).replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      '�',
    );
  /** `unsigned long` (Web IDL 3.2.4.9), no [EnforceRange]. */
  const ulong = (v: Any): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    const t = Math.trunc(n) % 2 ** 32;
    return t < 0 ? t + 2 ** 32 : t;
  };
  /** `long` (Web IDL 3.2.4.8). */
  const long = (v: Any): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) | 0 : 0;
  };
  const sequence = (v: Any, type: string, where: string): Any[] => {
    if (!isObject(v) || typeof v[Symbol.iterator] !== 'function') {
      throw new TypeError(
        `${where}The provided value cannot be converted to a sequence.`,
      );
    }
    return [...v].map((item) => item);
  };
  /** A `BufferSource` (Web IDL 3.2.24), copied: never a shared buffer. */
  const bufferSource = (v: Any, where: string): Uint8Array => {
    const tag = toString.call(v);
    if (tag === '[object ArrayBuffer]') return new Uint8Array(v.slice(0));
    if (ArrayBuffer.isView(v)) {
      const buffer = (v as Any).buffer;
      if (toString.call(buffer) !== '[object ArrayBuffer]') {
        throw new TypeError(
          `${where}The provided ArrayBufferView value must not be shared.`,
        );
      }
      return new Uint8Array(
        buffer.slice(v.byteOffset, v.byteOffset + v.byteLength),
      );
    }
    throw new TypeError(
      `${where}The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.`,
    );
  };
  const optional = <T>(v: Any, convert: (v: Any) => T): T | undefined =>
    v === undefined ? undefined : convert(v);

  /** `PublicKeyCredentialDescriptor`. */
  const descriptor = (v: Any, where: string): Any => {
    const d = dict(v, 'PublicKeyCredentialDescriptor', where);
    const id = bufferSource(
      required(d.id, 'id', 'PublicKeyCredentialDescriptor', where),
      where,
    );
    const transports = optional(d.transports, (t) =>
      sequence(t, 'sequence', where).map(domString),
    );
    const type = domString(
      required(d.type, 'type', 'PublicKeyCredentialDescriptor', where),
    );
    return { id, transports, type };
  };
  const prfValues = (v: Any, where: string): Any => {
    const d = dict(v, 'AuthenticationExtensionsPRFValues', where);
    const first = bufferSource(
      required(d.first, 'first', 'AuthenticationExtensionsPRFValues', where),
      where,
    );
    const second = optional(d.second, (s) => bufferSource(s, where));
    return { first, second };
  };
  const prfInputs = (v: Any, where: string): Any => {
    const d = dict(v, 'AuthenticationExtensionsPRFInputs', where);
    const evaluate = optional(d.eval, (e) => prfValues(e, where));
    const byCredential = optional(d.evalByCredential, (r) => {
      if (!isObject(r)) {
        throw new TypeError(
          `${where}The provided value is not of type 'record'.`,
        );
      }
      const out: Record<string, Any> = {};
      for (const key of Object.keys(r)) {
        out[domString(key)] = prfValues(r[key], where);
      }
      return out;
    });
    return { eval: evaluate, evalByCredential: byCredential };
  };
  const largeBlobInputs = (v: Any, where: string): Any => {
    const d = dict(v, 'AuthenticationExtensionsLargeBlobInputs', where);
    return {
      read: optional(d.read, (r) => !!r),
      support: optional(d.support, domString),
      write: optional(d.write, (w) => bufferSource(w, where)),
    };
  };
  /** `AuthenticationExtensionsClientInputs`: what this client has of it. */
  const publicKeyParams = (v: Any, where: string): Any[] =>
    sequence(v, 'sequence', where).map((p) => {
      const T = 'PublicKeyCredentialParameters';
      const q = dict(p, T, where);
      const alg = long(required(q.alg, 'alg', T, where));
      const type = domString(required(q.type, 'type', T, where));
      return { type, alg };
    });
  const extensionInputs = (v: Any, where: string): Any => {
    const d = dict(v, 'AuthenticationExtensionsClientInputs', where);
    return {
      appid: optional(d.appid, domString),
      appidExclude: optional(d.appidExclude, domString),
      credBlob: optional(d.credBlob, (b) => bufferSource(b, where)),
      credProps: optional(d.credProps, (b) => !!b),
      credentialProtectionPolicy: optional(
        d.credentialProtectionPolicy,
        domString,
      ),
      enforceCredentialProtectionPolicy: optional(
        d.enforceCredentialProtectionPolicy,
        (b) => !!b,
      ),
      getCredBlob: optional(d.getCredBlob, (b) => !!b),
      hmacCreateSecret: optional(d.hmacCreateSecret, (b) => !!b),
      largeBlob: optional(d.largeBlob, (l) => largeBlobInputs(l, where)),
      minPinLength: optional(d.minPinLength, (b) => !!b),
      payment: optional(d.payment, (p) => {
        const q = dict(p, 'AuthenticationExtensionsPaymentInputs', where);
        const params = optional(q.browserBoundPubKeyCredParams, (s) =>
          publicKeyParams(s, where),
        );
        return {
          isPayment: !!q.isPayment,
          algorithms: (params ?? [])
            .filter((a: Any) => a.type === 'public-key')
            .map((a: Any) => a.alg),
        };
      }),
      prf: optional(d.prf, (p) => prfInputs(p, where)),
    };
  };
  /** `PublicKeyCredentialCreationOptions` (WebAuthn 3, 5.4). */
  const creationOptions = (v: Any, where: string): Any => {
    const T = 'PublicKeyCredentialCreationOptions';
    const d = dict(v, T, where);
    const attestation =
      d.attestation === undefined ? 'none' : domString(d.attestation);
    const attestationFormats =
      d.attestationFormats === undefined
        ? []
        : sequence(d.attestationFormats, 'sequence', where).map(domString);
    const authenticatorSelection = optional(d.authenticatorSelection, (s) => {
      const a = dict(s, 'AuthenticatorSelectionCriteria', where);
      return {
        authenticatorAttachment: optional(a.authenticatorAttachment, domString),
        requireResidentKey:
          a.requireResidentKey === undefined ? false : !!a.requireResidentKey,
        residentKey: optional(a.residentKey, domString),
        userVerification:
          a.userVerification === undefined
            ? 'preferred'
            : domString(a.userVerification),
      };
    });
    const challenge = bufferSource(
      required(d.challenge, 'challenge', T, where),
      where,
    );
    const excludeCredentials =
      d.excludeCredentials === undefined
        ? []
        : sequence(d.excludeCredentials, 'sequence', where).map((c) =>
            descriptor(c, where),
          );
    const extensions = optional(d.extensions, (e) => extensionInputs(e, where));
    const hints =
      d.hints === undefined
        ? []
        : sequence(d.hints, 'sequence', where).map(domString);
    const pubKeyCredParams = publicKeyParams(
      required(d.pubKeyCredParams, 'pubKeyCredParams', T, where),
      where,
    );
    const rpGiven = required(d.rp, 'rp', T, where);
    const rpDict = dict(rpGiven, 'PublicKeyCredentialRpEntity', where);
    const rpName = domString(
      required(rpDict.name, 'name', 'PublicKeyCredentialRpEntity', where),
    );
    const rp = { name: rpName, id: optional(rpDict.id, domString) };
    const timeout = optional(d.timeout, ulong);
    const userGiven = required(d.user, 'user', T, where);
    const userDict = dict(userGiven, 'PublicKeyCredentialUserEntity', where);
    const U = 'PublicKeyCredentialUserEntity';
    const userName = domString(required(userDict.name, 'name', U, where));
    const displayName = domString(
      required(userDict.displayName, 'displayName', U, where),
    );
    const userId = bufferSource(required(userDict.id, 'id', U, where), where);
    return {
      attestation,
      attestationFormats,
      authenticatorSelection,
      challenge,
      excludeCredentials,
      extensions,
      hints,
      pubKeyCredParams,
      rp,
      timeout,
      user: { name: userName, displayName, id: userId },
    };
  };
  /** `PublicKeyCredentialRequestOptions` (WebAuthn 3, 5.5). */
  const requestOptions = (v: Any, where: string): Any => {
    const T = 'PublicKeyCredentialRequestOptions';
    const d = dict(v, T, where);
    const allowCredentials =
      d.allowCredentials === undefined
        ? []
        : sequence(d.allowCredentials, 'sequence', where).map((c) =>
            descriptor(c, where),
          );
    const challenge = bufferSource(
      required(d.challenge, 'challenge', T, where),
      where,
    );
    const extensions = optional(d.extensions, (e) => extensionInputs(e, where));
    const hints =
      d.hints === undefined
        ? []
        : sequence(d.hints, 'sequence', where).map(domString);
    const rpId = optional(d.rpId, domString);
    const timeout = optional(d.timeout, ulong);
    const userVerification =
      d.userVerification === undefined
        ? 'preferred'
        : domString(d.userVerification);
    return {
      allowCredentials,
      challenge,
      extensions,
      hints,
      rpId,
      timeout,
      userVerification,
    };
  };
  const MEDIATIONS = ['silent', 'optional', 'conditional', 'required'];
  const mediationOf = (v: Any, where: string): string => {
    if (v === undefined) return 'optional';
    const m = domString(v);
    if (!MEDIATIONS.includes(m)) {
      throw new TypeError(
        `${where}The provided value '${m}' is not a valid enum value of type CredentialMediationRequirement.`,
      );
    }
    return m;
  };
  const signalOf = (v: Any, where: string): Any => {
    if (v === undefined) return undefined;
    if (!D.isSignal(v)) {
      throw new TypeError(
        `${where}Failed to read the 'signal' property: Failed to convert value to 'AbortSignal'.`,
      );
    }
    return v;
  };
  /** `PasswordCredentialData` (Credential Management, 3.2). Its `origin`
   *  is the realm's whether or not it is given, so nothing requires it, as
   *  Chromium has it. */
  const passwordData = (v: Any, where: string): Any => {
    const T = 'PasswordCredentialData';
    const d = dict(v, T, where);
    const iconURL = optional(d.iconURL, usvString);
    const id = usvString(required(d.id, 'id', T, where));
    const name = optional(d.name, usvString);
    const origin = optional(d.origin, usvString);
    const password = usvString(required(d.password, 'password', T, where));
    return { iconURL, id, name, origin, password };
  };
  const federatedData = (v: Any, where: string): Any => {
    const T = 'FederatedCredentialInit';
    const d = dict(v, T, where);
    const iconURL = optional(d.iconURL, usvString);
    const id = usvString(required(d.id, 'id', T, where));
    const name = optional(d.name, usvString);
    const origin = optional(d.origin, usvString);
    const protocol = optional(d.protocol, domString);
    const provider = usvString(required(d.provider, 'provider', T, where));
    return { iconURL, id, name, origin, protocol, provider };
  };

  /** `DigitalCredentialRequestOptions` and `…CreationOptions` (Digital
   *  Credentials): a sequence of requests, each a protocol and an object. */
  const digitalOptions = (v: Any, where: string, create: boolean): Any => {
    const T = create
      ? 'DigitalCredentialCreationOptions'
      : 'DigitalCredentialRequestOptions';
    const R = create
      ? 'DigitalCredentialCreateRequest'
      : 'DigitalCredentialGetRequest';
    const d = dict(v, T, where);
    const requests = sequence(
      required(d.requests, 'requests', T, where),
      'sequence',
      where,
    ).map((r) => {
      const q = dict(r, R, where);
      const data = required(q.data, 'data', R, where);
      if (!isObject(data)) {
        throw new TypeError(
          `${where}Failed to read the 'data' property from '${R}': The provided value is not of type 'object'.`,
        );
      }
      const protocol = domString(required(q.protocol, 'protocol', R, where));
      return { data, protocol };
    });
    return { requests };
  };

  // --- the host ---------------------------------------------------------------------

  /** The relying party's place, as the host knows it: its origin, whether it
   *  is opaque, whether it is of one origin with every document around it,
   *  and the top-level origin. */
  const contextOf = (doc: Any): Any =>
    parse(String(call('webauthn', 'context', D.docId(doc)) ?? '{}'));

  /** What refuses a document the credentials a browser stores for an origin:
   *  an opaque origin, which has none, and a document around it of another
   *  origin (Credential Management, 2.5 and 3.3, "same-origin with its
   *  ancestors"). Null where nothing does. */
  const originBound = (doc: Any): Any => {
    const place = contextOf(doc);
    return place.opaque
      ? new DOMException(
          'Credentials of an origin cannot be used in an opaque one.',
          'SecurityError',
        )
      : place.sameOrigin
        ? null
        : notAllowed();
  };

  const pending = new Map<number, (said: Any) => void>();
  let lastRequest = 0;
  D.entry('__webauthn', () => {
    const [id, said] = D.input() as [number, string];
    const settle = pending.get(id);
    if (!settle) return false;
    const answer = parse(said);
    if (answer.wait) return true;
    pending.delete(id);
    settle(answer);
    return true;
  });
  /** Ask the host for a ceremony; `settle` is told what it comes to, unless
   *  it waits. Answers how to stop asking. */
  const ask = (
    what: string,
    request: Any,
    settle: (said: Any) => void,
  ): (() => void) => {
    const id = ++lastRequest;
    pending.set(id, settle);
    call('webauthn', what, id, stringify(request));
    return () => {
      if (pending.delete(id)) call('webauthn', 'cancel', id);
    };
  };

  /** A valid domain (URL 3.4) as the relying-party check reads one: dot
   *  separated labels of letters, digits and hyphens, none starting or ending
   *  in a hyphen. */
  const VALID_DOMAIN =
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
  /** Whether `rpId` is a registrable domain suffix of or equal to `host`
   *  (HTML 7.1.1.4), with no public suffix list: a suffix of more than one
   *  label, or the host itself. */
  const rpIdHolds = (rpId: string, host: string): boolean => {
    const id = rpId.toLowerCase();
    if (!VALID_DOMAIN.test(id)) return false;
    if (id === host) return true;
    if (!host.endsWith(`.${id}`)) return false;
    return id.includes('.');
  };

  // --- the interfaces ---------------------------------------------------------------

  const slots = new WeakMap<object, Any>();
  const slot = (self: Any): Any => {
    const s = slots.get(self);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };
  let making = false;
  const make = (Kind: Any, s: Any): Any => {
    making = true;
    let made: Any;
    try {
      made = new Kind();
    } finally {
      making = false;
    }
    slots.set(made, s);
    return made;
  };

  class Credential {
    constructor() {
      if (!making) throw new TypeError('Illegal constructor');
    }
    get id(): string {
      return slot(this).id;
    }
    get type(): string {
      return slot(this).type;
    }
    static isConditionalMediationAvailable(): Any {
      return P.resolve(false);
    }
  }

  const userData = {
    get name(): string {
      return slot(this).name;
    },
    get iconURL(): string {
      return slot(this).iconURL;
    },
  };

  class PasswordCredential extends Credential {
    constructor(given?: Any) {
      if (making) {
        super();
        return;
      }
      if (!arguments.length) {
        fail(
          'construct',
          'PasswordCredential',
          '1 argument required, but only 0 present.',
        );
      }
      making = true;
      try {
        super();
      } finally {
        making = false;
      }
      const s = passwordOf(given, 'construct');
      slots.set(this, s);
    }
    get password(): string {
      return slot(this).password;
    }
  }
  class FederatedCredential extends Credential {
    constructor(given?: Any) {
      if (making) {
        super();
        return;
      }
      if (!arguments.length) {
        fail(
          'construct',
          'FederatedCredential',
          '1 argument required, but only 0 present.',
        );
      }
      making = true;
      try {
        super();
      } finally {
        making = false;
      }
      slots.set(this, federatedOf(given, 'construct'));
    }
    get provider(): string {
      return slot(this).provider;
    }
    get protocol(): string | null {
      return slot(this).protocol;
    }
  }
  /** A one-time code from a message (WebOTP), which is the host's to hand
   *  over (`HtmlDevices.oneTimeCode`). */
  class OTPCredential extends Credential {
    get code(): string {
      return slot(this).code;
    }
  }
  /** The presentation and issuance protocols a wallet here would be asked
   *  in (Digital Credentials, 4.1). */
  const PRESENTATION_PROTOCOLS = [
    'openid4vp-v1-unsigned',
    'openid4vp-v1-signed',
    'openid4vp-v1-multisigned',
    'org-iso-mdoc',
  ];
  const ISSUANCE_PROTOCOLS = ['openid4vci'];
  class DigitalCredential extends Credential {
    get protocol(): string {
      return slot(this).protocol;
    }
    get data(): Any {
      return slot(this).data;
    }
    static userAgentAllowsProtocol(protocol?: Any): boolean {
      if (!arguments.length) {
        fail(
          'userAgentAllowsProtocol',
          'DigitalCredential',
          '1 argument required, but only 0 present.',
        );
      }
      const p = domString(protocol);
      return (
        PRESENTATION_PROTOCOLS.includes(p) || ISSUANCE_PROTOCOLS.includes(p)
      );
    }
  }

  for (const Kind of [PasswordCredential, FederatedCredential]) {
    for (const key of Object.keys(userData)) {
      const d = Object.getOwnPropertyDescriptor(userData, key)!;
      const get = d.get!;
      Object.defineProperty(Kind.prototype, key, {
        get: function (this: Any) {
          return get.call(this);
        },
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(
        Object.getOwnPropertyDescriptor(Kind.prototype, key)!.get!,
        'name',
        { value: `get ${key}` },
      );
    }
  }

  /** A `PasswordCredential`'s slot of its data or a form (Credential
   *  Management, 3.3). */
  const passwordOf = (given: Any, method: string): Any => {
    const where = `Failed to ${method === 'construct' ? "construct 'PasswordCredential'" : "execute 'create' on 'CredentialsContainer'"}: `;
    if (D.isForm(given)) {
      // "Create a PasswordCredential from an HTMLFormElement": its controls
      // read by their autocomplete tokens
      const s: Any = {
        type: 'password',
        id: '',
        password: '',
        name: '',
        iconURL: '',
      };
      for (const control of [...given.elements]) {
        const tokens = String(control.getAttribute?.('autocomplete') ?? '')
          .toLowerCase()
          .split(/\s+/);
        const value = usvString(control.value ?? '');
        if (tokens.includes('username')) s.id = value;
        else if (
          tokens.includes('current-password') ||
          tokens.includes('new-password')
        ) {
          s.password = value;
        } else if (tokens.includes('photo')) s.iconURL = value;
        else if (tokens.includes('name') || tokens.includes('nickname')) {
          s.name = value;
        }
      }
      if (!s.id || !s.password) {
        throw new TypeError(`${where}'id' and 'password' must not be empty.`);
      }
      return s;
    }
    if (!isObject(given)) {
      throw new TypeError(
        `${where}The provided value is not of type '(PasswordCredentialData or HTMLFormElement)'.`,
      );
    }
    const data = passwordData(given, where);
    if (!data.id) throw new TypeError(`${where}'id' must not be empty.`);
    if (!data.password)
      throw new TypeError(`${where}'password' must not be empty.`);
    return {
      type: 'password',
      id: data.id,
      password: data.password,
      name: data.name ?? '',
      iconURL: data.iconURL ?? '',
    };
  };
  const federatedOf = (given: Any, method: string): Any => {
    const where = `Failed to ${method === 'construct' ? "construct 'FederatedCredential'" : "execute 'create' on 'CredentialsContainer'"}: `;
    if (!isObject(given)) {
      throw new TypeError(
        `${where}The provided value is not of type 'FederatedCredentialInit'.`,
      );
    }
    const data = federatedData(given, where);
    if (!data.id) throw new TypeError(`${where}'id' must not be empty.`);
    if (!data.provider)
      throw new TypeError(`${where}'provider' must not be empty.`);
    return {
      type: 'federated',
      id: data.id,
      provider: data.provider,
      protocol: data.protocol ?? null,
      name: data.name ?? '',
      iconURL: data.iconURL ?? '',
    };
  };

  class AuthenticatorResponse {
    constructor() {
      if (!making) throw new TypeError('Illegal constructor');
    }
    get clientDataJSON(): ArrayBuffer {
      return slot(this).clientDataJSON;
    }
  }
  class AuthenticatorAttestationResponse extends AuthenticatorResponse {
    get attestationObject(): ArrayBuffer {
      return slot(this).attestationObject;
    }
    getTransports(): string[] {
      return [...slot(this).transports];
    }
    getAuthenticatorData(): ArrayBuffer {
      return bufferOf(slot(this).authenticatorData);
    }
    getPublicKey(): ArrayBuffer | null {
      const s = slot(this);
      return s.publicKey ? bufferOf(s.publicKey) : null;
    }
    getPublicKeyAlgorithm(): number {
      return slot(this).algorithm;
    }
  }
  class AuthenticatorAssertionResponse extends AuthenticatorResponse {
    get authenticatorData(): ArrayBuffer {
      return slot(this).authenticatorData;
    }
    get signature(): ArrayBuffer {
      return slot(this).signature;
    }
    get userHandle(): ArrayBuffer | null {
      return slot(this).userHandle;
    }
  }

  /** The client extension outputs as a page is handed them, bytes as
   *  `ArrayBuffer`s, a new object each time. */
  const extensionOutputs = (outputs: Any): Any => {
    const revive = (v: Any): Any => {
      if (v === null || typeof v !== 'object') return v;
      if (typeof v.$b === 'string')
        return bufferOf(unb64(v.$b) ?? new Uint8Array(0));
      const out: Any = {};
      for (const key of Object.keys(v)) out[key] = revive(v[key]);
      return out;
    };
    return revive(outputs ?? {});
  };
  /** Outputs as JSON (WebAuthn 3, 5.1's toJSON): bytes as base64url. */
  const outputsJson = (outputs: Any): Any => {
    const plain = (v: Any): Any => {
      if (v === null || typeof v !== 'object') return v;
      if (typeof v.$b === 'string') return v.$b;
      const out: Any = {};
      for (const key of Object.keys(v)) out[key] = plain(v[key]);
      return out;
    };
    return plain(outputs ?? {});
  };

  class PublicKeyCredential extends Credential {
    get rawId(): ArrayBuffer {
      return slot(this).rawId;
    }
    get response(): Any {
      return slot(this).response;
    }
    get authenticatorAttachment(): string | null {
      return slot(this).attachment;
    }
    getClientExtensionResults(): Any {
      return extensionOutputs(slot(this).extensions);
    }
    toJSON(): Any {
      const s = slot(this);
      const r = slots.get(s.response);
      const response: Any = {
        clientDataJSON: b64(new Uint8Array(r.clientDataJSON)),
      };
      if (s.response instanceof AuthenticatorAttestationResponse) {
        response.authenticatorData = b64(r.authenticatorData);
        response.transports = [...r.transports];
        if (r.publicKey) response.publicKey = b64(r.publicKey);
        response.publicKeyAlgorithm = r.algorithm;
        response.attestationObject = b64(new Uint8Array(r.attestationObject));
      } else {
        response.authenticatorData = b64(new Uint8Array(r.authenticatorData));
        response.signature = b64(new Uint8Array(r.signature));
        if (r.userHandle)
          response.userHandle = b64(new Uint8Array(r.userHandle));
      }
      const out: Any = {
        id: s.id,
        rawId: b64(new Uint8Array(s.rawId)),
        response,
      };
      if (s.attachment !== null) out.authenticatorAttachment = s.attachment;
      out.clientExtensionResults = outputsJson(s.extensions);
      out.type = 'public-key';
      return out;
    }
    static override isConditionalMediationAvailable(): Any {
      return P.resolve(call('webauthn', 'conditional') === true);
    }
    static isUserVerifyingPlatformAuthenticatorAvailable(): Any {
      return P.resolve(call('webauthn', 'uvpaa') === true);
    }
    static getClientCapabilities(): Any {
      const uvpaa = call('webauthn', 'uvpaa') === true;
      const conditional = call('webauthn', 'conditional') === true;
      const capabilities: Record<string, boolean> = {
        conditionalCreate: conditional,
        conditionalGet: conditional,
        'extension:credBlob': true,
        'extension:credProps': true,
        'extension:getCredBlob': true,
        'extension:largeBlob': true,
        'extension:minPinLength': true,
        'extension:prf': true,
        hybridTransport: false,
        passkeyPlatformAuthenticator: conditional,
        relatedOrigins: false,
        signalAllAcceptedCredentials: true,
        signalCurrentUserDetails: true,
        signalUnknownCredential: true,
        userVerifyingPlatformAuthenticator: uvpaa,
      };
      const sorted: Record<string, boolean> = {};
      for (const key of Object.keys(capabilities).sort()) {
        sorted[key] = capabilities[key];
      }
      return P.resolve(sorted);
    }
    static parseCreationOptionsFromJSON(options: Any): Any {
      if (!arguments.length) {
        fail(
          'parseCreationOptionsFromJSON',
          'PublicKeyCredential',
          '1 argument required, but only 0 present.',
        );
      }
      return creationFromJson(options);
    }
    static parseRequestOptionsFromJSON(options: Any): Any {
      if (!arguments.length) {
        fail(
          'parseRequestOptionsFromJSON',
          'PublicKeyCredential',
          '1 argument required, but only 0 present.',
        );
      }
      return requestFromJson(options);
    }
    static signalUnknownCredential(options: Any): Any {
      return signal('unknown', options, 'signalUnknownCredential');
    }
    static signalAllAcceptedCredentials(options: Any): Any {
      return signal('accepted', options, 'signalAllAcceptedCredentials');
    }
    static signalCurrentUserDetails(options: Any): Any {
      return signal('details', options, 'signalCurrentUserDetails');
    }
  }

  // --- from JSON --------------------------------------------------------------------

  const encodingError = (): never => {
    throw new DOMException('Invalid base64url string', 'EncodingError');
  };
  const fromB64 = (v: Any): ArrayBuffer => {
    const bytes = unb64(domString(v));
    if (!bytes) encodingError();
    return bufferOf(bytes!);
  };
  const descriptorFromJson = (v: Any, where: string): Any => {
    const T = 'PublicKeyCredentialDescriptorJSON';
    const d = dict(v, T, where);
    const id = fromB64(required(d.id, 'id', T, where));
    const transports = optional(d.transports, (t) =>
      sequence(t, 'sequence', where).map(domString),
    );
    const type = domString(required(d.type, 'type', T, where));
    const out: Any = { type, id };
    if (transports) out.transports = transports;
    return out;
  };
  /** Extension inputs of JSON: the bytes WebAuthn's extensions take are
   *  base64url there, and everything else is as it is. */
  const extensionsFromJson = (v: Any, where: string): Any => {
    const d = dict(v, 'AuthenticationExtensionsClientInputsJSON', where);
    const out: Any = {};
    for (const key of Object.keys(d)) {
      const value = d[key];
      if (value === undefined) continue;
      if (key === 'credBlob') out.credBlob = fromB64(value);
      else if (key === 'largeBlob') {
        const l = dict(
          value,
          'AuthenticationExtensionsLargeBlobInputsJSON',
          where,
        );
        const lb: Any = {};
        if (l.support !== undefined) lb.support = domString(l.support);
        if (l.read !== undefined) lb.read = !!l.read;
        if (l.write !== undefined) lb.write = fromB64(l.write);
        out.largeBlob = lb;
      } else if (key === 'prf') {
        const p = dict(value, 'AuthenticationExtensionsPRFInputsJSON', where);
        const values = (x: Any): Any => {
          const q = dict(x, 'AuthenticationExtensionsPRFValuesJSON', where);
          const r: Any = {
            first: fromB64(
              required(
                q.first,
                'first',
                'AuthenticationExtensionsPRFValuesJSON',
                where,
              ),
            ),
          };
          if (q.second !== undefined) r.second = fromB64(q.second);
          return r;
        };
        const prf: Any = {};
        if (p.eval !== undefined) prf.eval = values(p.eval);
        if (p.evalByCredential !== undefined) {
          const byCredential: Any = {};
          for (const id of Object.keys(
            dict(p.evalByCredential, 'record', where),
          )) {
            byCredential[id] = values(p.evalByCredential[id]);
          }
          prf.evalByCredential = byCredential;
        }
        out.prf = prf;
      } else out[key] = value;
    }
    return out;
  };
  const creationFromJson = (v: Any): Any => {
    const where =
      "Failed to execute 'parseCreationOptionsFromJSON' on 'PublicKeyCredential': ";
    const T = 'PublicKeyCredentialCreationOptionsJSON';
    const d = dict(v, T, where);
    const out: Any = {};
    const rp = dict(
      required(d.rp, 'rp', T, where),
      'PublicKeyCredentialRpEntity',
      where,
    );
    out.rp = {
      name: domString(
        required(rp.name, 'name', 'PublicKeyCredentialRpEntity', where),
      ),
    };
    if (rp.id !== undefined) out.rp.id = domString(rp.id);
    const U = 'PublicKeyCredentialUserEntityJSON';
    const user = dict(required(d.user, 'user', T, where), U, where);
    out.user = {
      name: domString(required(user.name, 'name', U, where)),
      displayName: domString(
        required(user.displayName, 'displayName', U, where),
      ),
      id: fromB64(required(user.id, 'id', U, where)),
    };
    out.challenge = fromB64(required(d.challenge, 'challenge', T, where));
    out.pubKeyCredParams = sequence(
      required(d.pubKeyCredParams, 'pubKeyCredParams', T, where),
      'sequence',
      where,
    ).map((p) => {
      const q = dict(p, 'PublicKeyCredentialParameters', where);
      return {
        type: domString(
          required(q.type, 'type', 'PublicKeyCredentialParameters', where),
        ),
        alg: long(
          required(q.alg, 'alg', 'PublicKeyCredentialParameters', where),
        ),
      };
    });
    if (d.timeout !== undefined) out.timeout = ulong(d.timeout);
    out.excludeCredentials =
      d.excludeCredentials === undefined
        ? []
        : sequence(d.excludeCredentials, 'sequence', where).map((c) =>
            descriptorFromJson(c, where),
          );
    if (d.authenticatorSelection !== undefined) {
      const a = dict(
        d.authenticatorSelection,
        'AuthenticatorSelectionCriteria',
        where,
      );
      const s: Any = {};
      if (a.authenticatorAttachment !== undefined) {
        s.authenticatorAttachment = domString(a.authenticatorAttachment);
      }
      if (a.residentKey !== undefined) s.residentKey = domString(a.residentKey);
      s.requireResidentKey =
        a.requireResidentKey === undefined ? false : !!a.requireResidentKey;
      s.userVerification =
        a.userVerification === undefined
          ? 'preferred'
          : domString(a.userVerification);
      out.authenticatorSelection = s;
    }
    out.hints =
      d.hints === undefined
        ? []
        : sequence(d.hints, 'sequence', where).map(domString);
    out.attestation =
      d.attestation === undefined ? 'none' : domString(d.attestation);
    out.attestationFormats =
      d.attestationFormats === undefined
        ? []
        : sequence(d.attestationFormats, 'sequence', where).map(domString);
    if (d.extensions !== undefined)
      out.extensions = extensionsFromJson(d.extensions, where);
    return out;
  };
  const requestFromJson = (v: Any): Any => {
    const where =
      "Failed to execute 'parseRequestOptionsFromJSON' on 'PublicKeyCredential': ";
    const T = 'PublicKeyCredentialRequestOptionsJSON';
    const d = dict(v, T, where);
    const out: Any = {};
    out.challenge = fromB64(required(d.challenge, 'challenge', T, where));
    if (d.timeout !== undefined) out.timeout = ulong(d.timeout);
    if (d.rpId !== undefined) out.rpId = domString(d.rpId);
    out.allowCredentials =
      d.allowCredentials === undefined
        ? []
        : sequence(d.allowCredentials, 'sequence', where).map((c) =>
            descriptorFromJson(c, where),
          );
    out.userVerification =
      d.userVerification === undefined
        ? 'preferred'
        : domString(d.userVerification);
    out.hints =
      d.hints === undefined
        ? []
        : sequence(d.hints, 'sequence', where).map(domString);
    if (d.extensions !== undefined)
      out.extensions = extensionsFromJson(d.extensions, where);
    return out;
  };

  // --- signals -----------------------------------------------------------------------

  /** One of the three signal methods (WebAuthn 3, 5.1.10–5.1.12): its rpId
   *  held to the relying party's place, its ids base64url, and then the host
   *  told. */
  const signal = (kind: string, options: Any, method: string): Any => {
    try {
      const where = `Failed to execute '${method}' on 'PublicKeyCredential': `;
      const T =
        kind === 'unknown'
          ? 'UnknownCredentialOptions'
          : kind === 'accepted'
            ? 'AllAcceptedCredentialsOptions'
            : 'CurrentUserDetailsOptions';
      const d = dict(options, T, where);
      const request: Any = {};
      if (kind === 'unknown') {
        request.credentialId = domString(
          required(d.credentialId, 'credentialId', T, where),
        );
        request.rpId = domString(required(d.rpId, 'rpId', T, where));
      } else if (kind === 'accepted') {
        request.allAcceptedCredentialIds = sequence(
          required(
            d.allAcceptedCredentialIds,
            'allAcceptedCredentialIds',
            T,
            where,
          ),
          'sequence',
          where,
        ).map(domString);
        request.rpId = domString(required(d.rpId, 'rpId', T, where));
        request.userId = domString(required(d.userId, 'userId', T, where));
      } else {
        request.displayName = domString(
          required(d.displayName, 'displayName', T, where),
        );
        request.name = domString(required(d.name, 'name', T, where));
        request.rpId = domString(required(d.rpId, 'rpId', T, where));
        request.userId = domString(required(d.userId, 'userId', T, where));
      }
      const place = contextOf(undefined);
      if (place.opaque || !rpIdHolds(request.rpId, place.host)) {
        return P.reject(
          new DOMException(
            'The relying party ID is not a registrable domain suffix of, nor equal to the current domain.',
            'SecurityError',
          ),
        );
      }
      const ids =
        kind === 'unknown'
          ? [request.credentialId]
          : kind === 'accepted'
            ? [request.userId, ...request.allAcceptedCredentialIds]
            : [request.userId];
      for (const id of ids) {
        if (!unb64(id)) {
          return P.reject(new TypeError('Invalid base64url string'));
        }
      }
      call('webauthn', 'signal', kind, stringify(request));
      return P.resolve(undefined);
    } catch (error) {
      return P.reject(error);
    }
  };

  // --- the ceremonies ----------------------------------------------------------------

  /** A ceremony's timer, from its `timeout` (WebAuthn 3, 5.1.3 step 10):
   *  300 seconds where it names none, and 10 minutes at most. */
  const lifetime = (timeout: number | undefined): number =>
    timeout === undefined ? 300000 : Math.min(timeout, 600000);

  const RESIDENT_KEYS = ['discouraged', 'preferred', 'required'];
  const VERIFICATIONS = ['required', 'preferred', 'discouraged'];
  const ATTACHMENTS = ['platform', 'cross-platform'];

  /** The client data (WebAuthn 3, 5.8.1), serialized as 5.8.1.1 has it. */
  const clientData = (
    type: string,
    challenge: Uint8Array,
    place: Any,
  ): Uint8Array => {
    let text = `{"type":${stringify(type)},"challenge":${stringify(b64(challenge))},"origin":${stringify(place.origin)},"crossOrigin":${place.sameOrigin ? 'false' : 'true'}`;
    if (!place.sameOrigin) text += `,"topOrigin":${stringify(place.topOrigin)}`;
    text += '}';
    return utf8(text);
  };

  const notAllowed = (): Any =>
    new DOMException(
      'The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.',
      'NotAllowedError',
    );

  /** Run a ceremony: ask the host, and settle as it answers, as the timer
   *  runs out, or as the signal aborts. */
  const ceremony = (
    what: string,
    request: Any,
    timeout: number | null,
    abortSignal: Any,
    made: (result: Any) => Any,
  ): Any =>
    new P((resolve: Any, reject: Any) => {
      let done = false;
      const stops: (() => void)[] = [];
      const finish = (fn: () => void): void => {
        if (done) return;
        done = true;
        for (const stop of stops) stop();
        fn();
      };
      if (abortSignal) {
        stops.push(
          D.onAbort(abortSignal, () =>
            finish(() => reject(D.reason(abortSignal))),
          ),
        );
      }
      if (timeout !== null) {
        stops.push(D.after(() => finish(() => reject(notAllowed())), timeout));
      }
      stops.push(
        ask(what, request, (said: Any) =>
          finish(() => {
            if (said.error) reject(new DOMException(said.message, said.error));
            else {
              try {
                resolve(made(said.result));
              } catch (error) {
                reject(error);
              }
            }
          }),
        ),
      );
    });

  /** `PublicKeyCredential.[[Create]]` (WebAuthn 3, 5.1.3), its options
   *  converted. */
  const createPublicKey = (doc: Any, options: Any, abortSignal: Any): Any => {
    const place = contextOf(doc);
    const payment = options.extensions?.payment?.isPayment
      ? options.extensions.payment
      : null;
    // a credential that pays (SPC, 5): the `payment` policy is what lets a
    // frame make one, and only a platform authenticator that verifies its
    // user and keeps it does
    if (payment) {
      const chosen = options.authenticatorSelection ?? {};
      if (
        !D.allowed('payment', doc) ||
        chosen.userVerification !== 'required' ||
        !['required', 'preferred'].includes(chosen.residentKey) ||
        chosen.authenticatorAttachment !== 'platform'
      ) {
        return P.reject(
          new DOMException(
            'A payment credential needs the payment permission, and a platform authenticator that verifies its user and keeps it.',
            'NotSupportedError',
          ),
        );
      }
    }
    if (!place.sameOrigin) {
      if (!payment && !D.allowed('publickey-credentials-create', doc)) {
        return P.reject(notAllowed());
      }
      if (!D.hasTransientActivation()) return P.reject(notAllowed());
      D.consumeActivation();
    }
    const userId: Uint8Array = options.user.id;
    // only a user handle too long is refused, as Chromium has it: an empty
    // one is taken
    if (userId.length > 64) {
      return P.reject(
        new TypeError(
          "Failed to execute 'create' on 'CredentialsContainer': The `user.id` field must be between 1 and 64 bytes.",
        ),
      );
    }
    if (place.opaque) return P.reject(notAllowed());
    const host = String(place.host ?? '');
    if (!VALID_DOMAIN.test(host) && !/^[\d.]+$/.test(host)) {
      return P.reject(
        new DOMException(
          'The effective domain is not a valid domain.',
          'SecurityError',
        ),
      );
    }
    let rpId = host;
    if (options.rp.id !== undefined) {
      if (!rpIdHolds(options.rp.id, host)) {
        return P.reject(
          new DOMException(
            'The relying party ID is not a registrable domain suffix of, nor equal to the current domain.',
            'SecurityError',
          ),
        );
      }
      rpId = options.rp.id.toLowerCase();
    }
    let algorithms: number[] = options.pubKeyCredParams
      .filter((p: Any) => p.type === 'public-key')
      .map((p: Any) => p.alg);
    if (!algorithms.length) {
      if (options.pubKeyCredParams.length) {
        return P.reject(
          new DOMException(
            'No supported credential types.',
            'NotSupportedError',
          ),
        );
      }
      algorithms = [-7, -257];
    }
    const selection = options.authenticatorSelection ?? {
      requireResidentKey: false,
      userVerification: 'preferred',
    };
    const residentKey = RESIDENT_KEYS.includes(selection.residentKey)
      ? selection.residentKey
      : selection.requireResidentKey
        ? 'required'
        : 'discouraged';
    const userVerification = VERIFICATIONS.includes(selection.userVerification)
      ? selection.userVerification
      : 'preferred';
    const attachment = ATTACHMENTS.includes(selection.authenticatorAttachment)
      ? selection.authenticatorAttachment
      : null;
    const ext = options.extensions ?? {};
    const json = clientData('webauthn.create', options.challenge, place);
    const request = {
      rpId,
      user: {
        id: b64(userId),
        name: options.user.name,
        displayName: options.user.displayName,
      },
      clientDataJSON: b64(json),
      algorithms,
      exclude: options.excludeCredentials
        .filter((c: Any) => c.type === 'public-key')
        .map((c: Any) => b64(c.id)),
      attachment,
      residentKey,
      userVerification,
      attestation: ['indirect', 'direct', 'enterprise'].includes(
        options.attestation,
      )
        ? options.attestation
        : 'none',
      extensions: {
        credProps: !!ext.credProps,
        largeBlob: ext.largeBlob
          ? {
              support:
                ext.largeBlob.support === 'required' ? 'required' : 'preferred',
            }
          : null,
        credBlob: ext.credBlob ? b64(ext.credBlob) : null,
        prf: ext.prf
          ? ext.prf.eval
            ? {
                first: b64(ext.prf.eval.first),
                second: ext.prf.eval.second ? b64(ext.prf.eval.second) : null,
              }
            : true
          : null,
        minPinLength: !!ext.minPinLength,
      },
      payment: payment ? payment.algorithms : null,
    };
    if (ext.appid !== undefined) {
      return P.reject(
        new DOMException(
          'The appid extension is only for assertions.',
          'NotSupportedError',
        ),
      );
    }
    if (
      ext.largeBlob &&
      (ext.largeBlob.read !== undefined || ext.largeBlob.write)
    ) {
      return P.reject(
        new DOMException(
          'largeBlob read and write are not allowed when creating a credential.',
          'NotSupportedError',
        ),
      );
    }
    if (ext.prf?.evalByCredential) {
      return P.reject(
        new DOMException(
          'evalByCredential is not allowed when creating a credential.',
          'NotSupportedError',
        ),
      );
    }
    return ceremony(
      'create',
      request,
      lifetime(options.timeout),
      abortSignal,
      (result: Any) => {
        const rawId = unb64(result.rawId)!;
        const response = make(AuthenticatorAttestationResponse, {
          // the host's own where a payment's bound key is in it
          clientDataJSON: bufferOf(
            result.clientDataJSON ? unb64(result.clientDataJSON)! : json,
          ),
          attestationObject: bufferOf(unb64(result.attestationObject)!),
          authenticatorData: unb64(result.authenticatorData)!,
          transports: freeze([...new Set<string>(result.transports)].sort()),
          publicKey: result.publicKey ? unb64(result.publicKey) : null,
          algorithm: result.algorithm,
        });
        return make(PublicKeyCredential, {
          type: 'public-key',
          id: b64(rawId),
          rawId: bufferOf(rawId),
          response,
          attachment: result.attachment,
          extensions: result.extensions,
        });
      },
    );
  };

  /** The credential an assertion comes to, over its client data. */
  const assertionOf = (result: Any, json: Uint8Array): Any => {
    const rawId = unb64(result.rawId)!;
    const response = make(AuthenticatorAssertionResponse, {
      clientDataJSON: bufferOf(json),
      authenticatorData: bufferOf(unb64(result.authenticatorData)!),
      signature: bufferOf(unb64(result.signature)!),
      userHandle: result.userHandle
        ? bufferOf(unb64(result.userHandle)!)
        : null,
    });
    return make(PublicKeyCredential, {
      type: 'public-key',
      id: b64(rawId),
      rawId: bufferOf(rawId),
      response,
      attachment: result.attachment,
      extensions: result.extensions,
    });
  };

  /** `PublicKeyCredential.[[DiscoverFromExternalSource]]` (WebAuthn 3,
   *  5.1.4), its options converted. */
  const getPublicKey = (
    doc: Any,
    options: Any,
    mediation: string,
    uiMode: string | undefined,
    abortSignal: Any,
  ): Any => {
    const place = contextOf(doc);
    // immediate mode (WebAuthn 3, 5.1.4): a credential the client holds,
    // now, behind the user's activation, and never one the page names
    if (uiMode === 'immediate') {
      if (mediation === 'conditional') {
        return P.reject(
          new DOMException(
            'Immediate mode cannot be used with conditional mediation.',
            'NotSupportedError',
          ),
        );
      }
      if (options.allowCredentials.length || !D.hasTransientActivation()) {
        return P.reject(notAllowed());
      }
      D.consumeActivation();
    }
    if (!place.sameOrigin && !D.allowed('publickey-credentials-get', doc)) {
      return P.reject(notAllowed());
    }
    if (place.opaque) return P.reject(notAllowed());
    const host = String(place.host ?? '');
    let rpId = host;
    if (options.rpId !== undefined) {
      if (!rpIdHolds(options.rpId, host)) {
        return P.reject(
          new DOMException(
            'The relying party ID is not a registrable domain suffix of, nor equal to the current domain.',
            'SecurityError',
          ),
        );
      }
      rpId = options.rpId.toLowerCase();
    }
    const ext = options.extensions ?? {};
    if (ext.credProps !== undefined) {
      return P.reject(
        new DOMException(
          'credProps is only supported when creating a credential.',
          'NotSupportedError',
        ),
      );
    }
    if (ext.payment?.isPayment) return P.reject(notAllowed());
    if (ext.largeBlob?.support !== undefined) {
      return P.reject(
        new DOMException(
          'largeBlob support may only be given when creating a credential.',
          'NotSupportedError',
        ),
      );
    }
    if (ext.largeBlob?.read && ext.largeBlob?.write) {
      return P.reject(
        new DOMException(
          'largeBlob may not be read and written at once.',
          'NotSupportedError',
        ),
      );
    }
    const allow = options.allowCredentials.filter(
      (c: Any) => c.type === 'public-key',
    );
    if (ext.prf?.evalByCredential) {
      if (Object.keys(ext.prf.evalByCredential).length && !allow.length) {
        return P.reject(
          new DOMException(
            'evalByCredential needs allowCredentials.',
            'NotSupportedError',
          ),
        );
      }
      for (const id of Object.keys(ext.prf.evalByCredential)) {
        const bytes = unb64(id);
        if (!bytes || !bytes.length) {
          return P.reject(
            new DOMException(
              'Invalid credential ID in evalByCredential.',
              'SyntaxError',
            ),
          );
        }
        if (!allow.some((c: Any) => b64(c.id) === b64(bytes))) {
          return P.reject(
            new DOMException(
              'evalByCredential names a credential allowCredentials does not.',
              'SyntaxError',
            ),
          );
        }
      }
    }
    const userVerification = VERIFICATIONS.includes(options.userVerification)
      ? options.userVerification
      : 'preferred';
    const json = clientData('webauthn.get', options.challenge, place);
    const byCredential: Any = {};
    for (const id of Object.keys(ext.prf?.evalByCredential ?? {})) {
      const v = ext.prf.evalByCredential[id];
      byCredential[b64(unb64(id)!)] = {
        first: b64(v.first),
        second: v.second ? b64(v.second) : null,
      };
    }
    const request = {
      rpId,
      clientDataJSON: b64(json),
      allow: allow.map((c: Any) => b64(c.id)),
      userVerification,
      extensions: {
        largeBlob: ext.largeBlob
          ? {
              read: !!ext.largeBlob.read,
              write: ext.largeBlob.write ? b64(ext.largeBlob.write) : null,
            }
          : null,
        getCredBlob: !!ext.getCredBlob,
        prf: ext.prf
          ? {
              eval: ext.prf.eval
                ? {
                    first: b64(ext.prf.eval.first),
                    second: ext.prf.eval.second
                      ? b64(ext.prf.eval.second)
                      : null,
                  }
                : null,
              byCredential,
            }
          : null,
      },
      mediation,
    };
    // a conditional request waits for the user to pick a credential in the
    // browser's autofill, which is never shown here: it has no timer, and
    // only its signal ends it
    const timer =
      mediation === 'conditional' ? null : lifetime(options.timeout);
    return ceremony('get', request, timer, abortSignal, (result: Any) =>
      assertionOf(result, json),
    );
  };

  /**
   * A digital credential's request (Digital Credentials, 4.2 and 4.3): an
   * opaque origin is refused first, then a document the policy does not
   * reach, then no requests, or none of a protocol here, then a call with no
   * user activation behind it, and only then a request whose data is not
   * JSON. What is left goes to the host's wallet (`HtmlDevices.wallet`), and
   * where there is none only its signal ends it; its mediation is implicitly
   * `required`, and no timer runs.
   */
  const digital = (
    doc: Any,
    requests: Any[],
    create: boolean,
    abortSignal: Any,
  ): Any => {
    const place = contextOf(doc);
    if (place.opaque) {
      return P.reject(
        new DOMException(
          'Digital credentials cannot be requested from an opaque origin.',
          'SecurityError',
        ),
      );
    }
    if (
      !D.allowed(
        create ? 'digital-credentials-create' : 'digital-credentials-get',
        doc,
      )
    ) {
      return P.reject(notAllowed());
    }
    const verb = create ? 'create' : 'get';
    if (!requests.length) {
      return P.reject(
        new TypeError(
          `Failed to execute '${verb}' on 'CredentialsContainer': At least one request must be given.`,
        ),
      );
    }
    const allowed = create ? ISSUANCE_PROTOCOLS : PRESENTATION_PROTOCOLS;
    const kept = requests.filter((r) => allowed.includes(r.protocol));
    if (!kept.length) {
      return P.reject(
        new TypeError(
          `Failed to execute '${create ? 'create' : 'get'}' on 'CredentialsContainer': No request names a protocol this user agent allows.`,
        ),
      );
    }
    if (!D.hasTransientActivation()) return P.reject(notAllowed());
    const asked: string[] = [];
    for (const r of kept) {
      let data: string | undefined;
      try {
        data = stringify(r.data);
      } catch (error) {
        // what the page's own `toJSON` threw is its own to hear
        return P.reject(error);
      }
      // what it is as JSON is an object still, whatever its `toJSON` says
      if (!/^[{[]/.test(data ?? '')) {
        return P.reject(
          new TypeError(
            `Failed to execute '${create ? 'create' : 'get'}' on 'CredentialsContainer': A request's data cannot be serialized as JSON.`,
          ),
        );
      }
      asked.push(`{"protocol":${stringify(r.protocol)},"data":${data}}`);
    }
    // which may have given the request up, or taken its document out
    if (abortSignal && D.aborted(abortSignal)) {
      return P.reject(D.reason(abortSignal));
    }
    if (!D.active(doc)) return notActive();
    D.consumeActivation();
    return ceremony(
      'digital',
      { create, doc: D.docId(doc), requests: parse(`[${asked.join(',')}]`) },
      null,
      abortSignal,
      (result: Any) =>
        make(DigitalCredential, {
          id: '',
          type: 'digital',
          protocol: `${result.protocol}`,
          data: result.data,
        }),
    );
  };

  // --- CredentialsContainer ---------------------------------------------------------

  const containers = new WeakMap<object, Any>();
  /** The document a container is of, past what a page can patch. */
  const docOfContainer = (self: Any): Any => {
    const s = containers.get(self);
    if (!s) throw new TypeError('Illegal invocation');
    return s.doc();
  };
  /** `NotSupportedError` for a request of no one kind, told a task later,
   *  which its signal may abort first, as the request's own steps run in
   *  parallel (Credential Management, 2.2.1 and 2.2.3). */
  const unsupportedLater = (abortSignal: Any, message: string): Any =>
    new P((resolve: Any, reject: Any) => {
      let stopAbort = (): void => {};
      const cancel = D.after(() => {
        stopAbort();
        reject(new DOMException(message, 'NotSupportedError'));
      }, 0);
      if (abortSignal) {
        stopAbort = D.onAbort(abortSignal, () => {
          cancel();
          reject(D.reason(abortSignal));
        });
      }
    });
  const notActive = (): Any =>
    P.reject(
      new DOMException(
        'The document is not fully active.',
        'InvalidStateError',
      ),
    );

  class CredentialsContainer {
    constructor() {
      if (!making) throw new TypeError('Illegal constructor');
    }
    /** Credential Management, 2.2.1, "Request a Credential". */
    get(): Any {
      // `optional` (Web IDL 3.7.4): the operation's length is 0
      const options = arguments[0];
      let doc: Any;
      try {
        doc = docOfContainer(this);
      } catch (error) {
        return P.reject(error);
      }
      let converted: Any;
      try {
        const where = "Failed to execute 'get' on 'CredentialsContainer': ";
        const d = dict(options, 'CredentialRequestOptions', where);
        converted = {
          digital: optional(d.digital, (g) => digitalOptions(g, where, false)),
          federated: optional(d.federated, (f) => {
            const q = dict(f, 'FederatedCredentialRequestOptions', where);
            return {
              protocols: optional(q.protocols, (p) =>
                sequence(p, 'sequence', where).map(domString),
              ),
              providers: optional(q.providers, (p) =>
                sequence(p, 'sequence', where).map(usvString),
              ),
            };
          }),
          identity: d.identity,
          mediation: mediationOf(d.mediation, where),
          otp: optional(d.otp, (o) => {
            const q = dict(o, 'OTPCredentialRequestOptions', where);
            const transport = optional(q.transport, (t) =>
              sequence(t, 'sequence', where).map(domString),
            );
            for (const by of transport ?? []) {
              if (by !== 'sms') {
                throw new TypeError(
                  `${where}The provided value '${by}' is not a valid enum value of type OTPCredentialTransportType.`,
                );
              }
            }
            return transport ?? [];
          }),
          password: d.password === undefined ? false : !!d.password,
          publicKey: optional(d.publicKey, (p) => requestOptions(p, where)),
          signal: signalOf(d.signal, where),
          uiMode: optional(d.uiMode, (m) => {
            const mode = domString(m);
            if (mode !== 'immediate') {
              throw new TypeError(
                `${where}The provided value '${mode}' is not a valid enum value of type CredentialUiMode.`,
              );
            }
            return mode;
          }),
        };
      } catch (error) {
        return P.reject(error);
      }
      if (!doc || !D.active(doc)) return notActive();
      const abortSignal = converted.signal;
      if (abortSignal && D.aborted(abortSignal)) {
        return P.reject(D.reason(abortSignal));
      }
      // a password and a federated credential are one kind (Credential
      // Management, 2.2.1: one interface asked of, as Chromium has it)
      const kinds = [
        converted.password || converted.federated ? 'password' : null,
        converted.publicKey ? 'public-key' : null,
        converted.digital ? 'digital' : null,
        converted.otp !== undefined ? 'otp' : null,
        converted.identity !== undefined ? 'identity' : null,
      ].filter(Boolean);
      if (kinds.length !== 1) {
        return unsupportedLater(
          abortSignal,
          'Only exactly one of password or federated, publicKey, otp or identity may be requested.',
        );
      }
      if (kinds[0] === 'digital') {
        return digital(doc, converted.digital.requests, false, abortSignal);
      }
      if (converted.mediation === 'conditional' && kinds[0] !== 'public-key') {
        return P.reject(
          new TypeError(
            "Failed to execute 'get' on 'CredentialsContainer': Conditional mediation is not supported for this credential type.",
          ),
        );
      }
      if (kinds[0] === 'public-key') {
        return getPublicKey(
          doc,
          converted.publicKey,
          converted.mediation,
          converted.uiMode,
          abortSignal,
        );
      }
      if (kinds[0] === 'password') {
        // nothing is stored for any origin; a request for both kinds, which
        // may show the user a chooser, needs their activation first, as
        // Chromium has it
        const bound = originBound(doc);
        if (bound) return P.reject(bound);
        if (converted.mediation === 'silent') return P.resolve(null);
        if (
          converted.password &&
          converted.federated &&
          !D.hasTransientActivation()
        ) {
          return P.reject(notAllowed());
        }
        return P.resolve(null);
      }
      if (kinds[0] === 'otp' && converted.otp.length) {
        if (!D.allowed('otp-credentials', doc)) {
          return P.reject(
            new DOMException(
              "The 'otp-credentials' feature is not enabled in this document.",
              'NotAllowedError',
            ),
          );
        }
        return ceremony(
          'otp',
          { doc: D.docId(doc) },
          null,
          abortSignal,
          (result: Any) =>
            make(OTPCredential, {
              id: '',
              type: 'otp',
              code: `${result.code}`,
            }),
        );
      }
      return P.reject(
        new DOMException(
          'This credential type is not supported.',
          'NotSupportedError',
        ),
      );
    }
    /** Credential Management, 2.2.2, "Store a Credential". */
    store(credential?: Any): Any {
      let doc: Any;
      try {
        doc = docOfContainer(this);
      } catch (error) {
        return P.reject(error);
      }
      if (!arguments.length) {
        return P.reject(
          new TypeError(
            "Failed to execute 'store' on 'CredentialsContainer': 1 argument required, but only 0 present.",
          ),
        );
      }
      if (!(credential instanceof Credential) || !slots.has(credential)) {
        return P.reject(
          new TypeError(
            "Failed to execute 'store' on 'CredentialsContainer': parameter 1 is not of type 'Credential'.",
          ),
        );
      }
      if (!doc || !D.active(doc)) return notActive();
      if (credential instanceof PublicKeyCredential) {
        return P.reject(
          new DOMException(
            'PublicKeyCredential cannot be stored.',
            'NotSupportedError',
          ),
        );
      }
      if (
        credential instanceof PasswordCredential ||
        credential instanceof FederatedCredential
      ) {
        const bound = originBound(doc);
        if (bound) return P.reject(bound);
      } else {
        return P.reject(
          new DOMException(
            'This credential cannot be stored.',
            'NotSupportedError',
          ),
        );
      }
      return P.resolve(undefined);
    }
    /** Credential Management, 2.2.3, "Create a Credential". */
    create(): Any {
      const options = arguments[0];
      let doc: Any;
      try {
        doc = docOfContainer(this);
      } catch (error) {
        return P.reject(error);
      }
      let converted: Any;
      try {
        const where = "Failed to execute 'create' on 'CredentialsContainer': ";
        const d = dict(options, 'CredentialCreationOptions', where);
        converted = {
          digital: optional(d.digital, (g) => digitalOptions(g, where, true)),
          federated: optional(d.federated, (f) => federatedOf(f, 'create')),
          mediation: mediationOf(d.mediation, where),
          password: optional(d.password, (p) => passwordOf(p, 'create')),
          publicKey: optional(d.publicKey, (p) => creationOptions(p, where)),
          signal: signalOf(d.signal, where),
        };
      } catch (error) {
        return P.reject(error);
      }
      if (!doc || !D.active(doc)) return notActive();
      const abortSignal = converted.signal;
      if (abortSignal && D.aborted(abortSignal)) {
        return P.reject(D.reason(abortSignal));
      }
      const kinds = [
        converted.password ? 'password' : null,
        converted.federated ? 'federated' : null,
        converted.publicKey ? 'public-key' : null,
        converted.digital ? 'digital' : null,
      ].filter(Boolean);
      if (kinds.length !== 1) {
        return unsupportedLater(
          abortSignal,
          'Only exactly one of password, federated or publicKey may be created.',
        );
      }
      if (kinds[0] === 'password' || kinds[0] === 'federated') {
        const bound = originBound(doc);
        if (bound) return P.reject(bound);
      }
      if (kinds[0] === 'password') {
        return P.resolve(make(PasswordCredential, converted.password));
      }
      if (kinds[0] === 'federated') {
        return P.resolve(make(FederatedCredential, converted.federated));
      }
      if (kinds[0] === 'digital') {
        return digital(doc, converted.digital.requests, true, abortSignal);
      }
      return createPublicKey(doc, converted.publicKey, abortSignal);
    }
    /** Credential Management, 2.2.4. */
    preventSilentAccess(): Any {
      let doc: Any;
      try {
        doc = docOfContainer(this);
      } catch (error) {
        return P.reject(error);
      }
      if (!doc || !D.active(doc)) return notActive();
      return P.resolve(undefined);
    }
  }

  /** `navigator.credentials`, [SameObject] for each navigator. */
  const ofNavigator = new WeakMap<object, Any>();
  const containerOf = (nav: Any): Any => {
    let c = ofNavigator.get(nav);
    if (!c) {
      making = true;
      try {
        c = new CredentialsContainer();
      } finally {
        making = false;
      }
      containers.set(c, { doc: () => D.docOf(nav) });
      ofNavigator.set(nav, c);
    }
    return c;
  };

  const exposed = new Map<string, Any>([
    ['Credential', Credential],
    ['CredentialsContainer', CredentialsContainer],
    ['PasswordCredential', PasswordCredential],
    ['FederatedCredential', FederatedCredential],
    ['DigitalCredential', DigitalCredential],
    ['OTPCredential', OTPCredential],
    ['PublicKeyCredential', PublicKeyCredential],
    ['AuthenticatorResponse', AuthenticatorResponse],
    ['AuthenticatorAttestationResponse', AuthenticatorAttestationResponse],
    ['AuthenticatorAssertionResponse', AuthenticatorAssertionResponse],
  ]);
  for (const Kind of exposed.values()) {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    for (const target of [Kind.prototype, Kind]) {
      for (const key of Object.getOwnPropertyNames(target)) {
        if (['constructor', 'prototype', 'length', 'name'].includes(key))
          continue;
        const d = Object.getOwnPropertyDescriptor(target, key)!;
        Object.defineProperty(target, key, { ...d, enumerable: true });
      }
    }
  }

  return {
    names: [...exposed.keys()],
    confirmed: (result: Any) =>
      assertionOf(result, unb64(result.clientDataJSON)!),
    base64url: (bytes: Uint8Array) => b64(bytes),
    place(proto: object, worker: boolean, secure: boolean): void {
      const target = proto as Any;
      delete target.credentials;
      if (worker || !secure) return;
      const get = function (this: Any) {
        if (D.docOf(this) === undefined)
          throw new TypeError('Illegal invocation');
        return containerOf(this);
      };
      Object.defineProperty(get, 'name', { value: 'get credentials' });
      Object.defineProperty(target, 'credentials', {
        get,
        enumerable: true,
        configurable: true,
      });
    },
    interfaces(worker: boolean, secure: boolean): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      if (worker || !secure) return out;
      for (const [name, Kind] of exposed) out[name] = Kind;
      return out;
    },
  };
}
