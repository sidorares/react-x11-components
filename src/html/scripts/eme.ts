// Encrypted Media Extensions, as a page's scripts see it, for one key system:
// Clear Key (`org.w3.clearkey`, EME 9.1), whose licence is a JSON Web Key Set
// the page hands over itself. `navigator.requestMediaKeySystemAccess`, the
// access, the keys, their sessions and the map of what each key's status is,
// and a media element's `mediaKeys` and `setMediaKeys`.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing, and `installDom` calls it with what it reaches
// the host by.
//
// **Every other key system is a `NotSupportedError`.** A DRM system's module
// is a platform's, signed, and nothing here is one; Clear Key is the system
// EME itself defines for a page to test with. Nor is anything kept: a
// configuration that asks for persistent state or a distinctive identifier
// as `required` is refused, and so is a `persistent-license` session, so no
// licence outlives its document and nothing names the machine.
//
// **What a page streams through a `MediaSource` is what is decrypted**, on the
// host, as its segments are cut (`feeds.ts`): the platform's player is handed
// H.264 and AAC, and never a key, so the keys an element has go to the host
// each time they move (`open`). A file played by its URL is the player's to
// open, encrypted or not, and tells no `encrypted` event. A configuration is
// supported only where a media element plays its container (`canPlayType`),
// and only for the codecs Clear Key decrypts in it.
//
// A window's, and a secure context's (`[SecureContext]`): a worker has none.

/** What `installDom` hands this. */
export interface EmeDeps {
  DOMException: unknown;
  EventTarget: unknown;
  Event: unknown;
  /** Sets a target's `on<type>` handler, which takes its place among its
   *  listeners as it is first set (HTML 8.1.8.1). */
  setHandler(target: unknown, type: string, value: unknown): void;
  /** Dispatches an event the user agent fires. */
  fire(target: unknown, event: unknown): void;
  /** Runs a step in a task of its own. */
  task(fn: () => void): void;
  /** Whether the document may use the `encrypted-media` feature
   *  (Permissions Policy), asked of the host. */
  allowed(): boolean;
  /** What a media element's `canPlayType` answers for a type. */
  canPlay(type: string): string;
  /** The keys an element has now, `[[id, key]…]` in hexadecimal, as JSON:
   *  those of every session of its `MediaKeys` that is not closed. */
  open(element: unknown, keys: string): void;
}

/** What it gives back. */
export interface EmeInstalled {
  interfaces: Record<string, unknown>;
  /** `navigator.requestMediaKeySystemAccess`, past its brand check. */
  request(args: ArrayLike<unknown>): Promise<unknown>;
  /** A media element's `mediaKeys`. */
  mediaKeysOf(element: object): unknown;
  /** A media element's `setMediaKeys`, past its brand check. */
  setMediaKeys(element: object, args: ArrayLike<unknown>): Promise<unknown>;
  /** The `encrypted` event an element is told as its stream's initialization
   *  data comes (EME 7.4.1). */
  encrypted(initDataType: string, initData: Uint8Array): unknown;
}

export function installEme(deps: EmeDeps): EmeInstalled {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const DOMException: Any = D.DOMException;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const setHandler: Any = D.setHandler;
  const fire: Any = D.fire;
  const task: Any = D.task;
  const allowed: Any = D.allowed;
  const canPlay: Any = D.canPlay;
  const open: Any = D.open;

  const WM: Any = WeakMap;
  const wmGet: Any = WM.prototype.get;
  const wmSet: Any = WM.prototype.set;
  const wmHas: Any = WM.prototype.has;
  const wmDelete: Any = WM.prototype.delete;
  const apply: Any = Reflect.apply;
  const classOf: Any = Object.prototype.toString;
  const isView: Any = ArrayBuffer.isView;
  const parseJson: Any = JSON.parse;
  const stringify: Any = JSON.stringify;
  const fromCharCode: Any = String.fromCharCode;
  const Uint8: Any = Uint8Array;
  const NativePromise: Any = Promise;
  const TOKEN = Object.freeze(Object.create(null));

  const KEY_SYSTEM = 'org.w3.clearkey';
  /** What a request is generated from (EME 9.1.2, and the Initialization
   *  Data Format Registry): a `pssh` box, a key ID list, a WebM key ID. */
  const INIT_DATA_TYPES = ['cenc', 'keyids', 'webm'];
  /** What Clear Key decrypts ("cbcs-1-9" is "cbcs" with its pattern named). */
  const SCHEMES = ['cenc', 'cbcs', 'cbcs-1-9'];
  /** How much initialization data or licence is read at most (EME 6.6.2
   *  and 6.6.4: a larger one is no valid one). */
  const MOST = 64 * 1024;
  /** How long a key ID may be (EME 9.1.3, as browsers have it). */
  const KEY_ID_MOST = 512;
  /** The Common SystemID of a `pssh` box (Common Encryption, 8.1.2). */
  const COMMON_SYSTEM = '1077efecc0b24d02ace33c1e52e2fb4b';
  const REQUIREMENTS = ['required', 'optional', 'not-allowed'];
  const SESSION_TYPES = ['temporary', 'persistent-license'];
  const MESSAGE_TYPES = [
    'license-request',
    'license-renewal',
    'license-release',
    'individualization-request',
  ];
  /** The codecs Clear Key decrypts in each container, as RFC 6381 names
   *  them: case matters in a codec, as it does not in a type. */
  const CODECS: Record<string, Record<string, RegExp[]>> = {
    'video/mp4': {
      video: [/^avc[13]\.[0-9a-fA-F]{6}$/, /^vp09(\.\d\d){3,7}$/],
      audio: [],
    },
    'audio/mp4': {
      video: [],
      audio: [/^mp4a\.40\.(2|5|29)$/, /^opus$/, /^flac$/],
    },
    'video/webm': {
      video: [/^vp8$/, /^vp9$/, /^vp09(\.\d\d){3,7}$/],
      audio: [],
    },
    'audio/webm': { video: [], audio: [/^opus$/, /^vorbis$/] },
  };

  const typeError = (message: string): Any => new TypeError(message);
  const illegal = (): Any => typeError('Illegal invocation');
  const illegalConstructor = (name: string): Any =>
    typeError(`Failed to construct '${name}': Illegal constructor`);
  const failed = (iface: string, method: string, message: string): string =>
    `Failed to execute '${method}' on '${iface}': ${message}`;
  const rejected = (error: Any): Any => NativePromise.reject(error);
  /** A promise settled in a task of its own, as EME settles each it
   *  returns ("queue a task to resolve"). */
  const later = (fn: () => Any): Any =>
    new NativePromise((resolve: Any, reject: Any) => {
      task(() => {
        try {
          resolve(fn());
        } catch (error) {
          reject(error);
        }
      });
    });
  /** Runs an operation that returns a promise, turning what it throws into
   *  a rejection (Web IDL 3.7.8). */
  const promised = (fn: () => Any): Any => {
    try {
      return fn();
    } catch (error) {
      return rejected(error);
    }
  };

  const slots = new WM();
  const slotOf = (self: Any, tag: string): Any => {
    const s =
      self && (typeof self === 'object' || typeof self === 'function')
        ? apply(wmGet, slots, [self])
        : null;
    if (!s || !s[tag]) throw illegal();
    return s;
  };
  const hasSlot = (self: Any, tag: string): boolean => {
    if (!self || typeof self !== 'object') return false;
    const s = apply(wmGet, slots, [self]);
    return !!s && !!s[tag];
  };

  // --- Web IDL conversions ------------------------------------------------

  const domString = (v: Any): string => `${v}`;
  const isObject = (v: Any): boolean =>
    (typeof v === 'object' && v !== null) || typeof v === 'function';
  /** A dictionary: undefined and null are an empty one, and any other
   *  primitive no dictionary at all. */
  const dictionary = (v: Any, what: string): Any => {
    if (v === undefined || v === null) return {};
    if (!isObject(v)) throw typeError(`${what} is not an object.`);
    return v;
  };
  const sequence = (v: Any, what: string, each: (item: Any) => Any): Any[] => {
    if (!isObject(v)) {
      throw typeError(`${what} cannot be converted to a sequence.`);
    }
    const iterator = v[Symbol.iterator];
    if (typeof iterator !== 'function') {
      throw typeError(`${what} cannot be converted to a sequence.`);
    }
    const out: Any[] = [];
    for (const item of { [Symbol.iterator]: () => apply(iterator, v, []) }) {
      out.push(each(item));
    }
    return out;
  };
  const enumeration = (v: Any, values: string[], what: string): string => {
    const s = domString(v);
    if (!values.includes(s)) {
      throw typeError(`The provided value '${s}' is not a valid ${what}.`);
    }
    return s;
  };
  const tagOf = (v: Any): string => apply(classOf, v, []);
  /** A `BufferSource`'s bytes, copied: a shared memory, or a view of one,
   *  is none (no `[AllowShared]` in EME). */
  const bufferSource = (v: Any, what: string): Uint8Array => {
    if (isObject(v)) {
      if (isView(v)) {
        if (tagOf(v.buffer) === '[object ArrayBuffer]') {
          return new Uint8(v.buffer, v.byteOffset, v.byteLength).slice();
        }
      } else if (tagOf(v) === '[object ArrayBuffer]') {
        return new Uint8(v).slice();
      }
    }
    throw typeError(
      `${what} is not of type '(ArrayBuffer or ArrayBufferView)'.`,
    );
  };
  /** An `ArrayBuffer`, the object itself, not shared. */
  const arrayBuffer = (v: Any, what: string): ArrayBuffer => {
    if (isObject(v) && !isView(v) && tagOf(v) === '[object ArrayBuffer]') {
      return v;
    }
    throw typeError(`${what} is not of type 'ArrayBuffer'.`);
  };
  const required = (count: number, need: number, where: string): void => {
    if (count < need) {
      throw typeError(
        `${where}: ${need} argument${need > 1 ? 's' : ''} required, but only ${count} present.`,
      );
    }
  };

  // --- bytes ----------------------------------------------------------------

  const hexOf = (bytes: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 1) {
      s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return s;
  };
  const BASE64URL =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const base64url = (bytes: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n =
        (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      s += BASE64URL[(n >> 18) & 63] + BASE64URL[(n >> 12) & 63];
      if (i + 1 < bytes.length) s += BASE64URL[(n >> 6) & 63];
      if (i + 2 < bytes.length) s += BASE64URL[n & 63];
    }
    return s;
  };
  /** base64url with no padding, as Clear Key's key IDs and keys are
   *  written (EME 9.1.3, 9.1.4), or null where it is not. */
  const fromBase64url = (s: Any): Uint8Array | null => {
    if (typeof s !== 'string' || s.length % 4 === 1) return null;
    const out: number[] = [];
    let bits = 0;
    let value = 0;
    for (let i = 0; i < s.length; i += 1) {
      const at = BASE64URL.indexOf(s[i]);
      if (at < 0) return null;
      value = (value << 6) | at;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((value >> bits) & 255);
      }
    }
    return new Uint8(out);
  };
  /** JSON of bytes that are ASCII, or null: Clear Key's messages are
   *  (EME 9.1.3, 9.1.4). */
  const asciiJson = (bytes: Uint8Array): Any => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] > 0x7f) return null;
      text += fromCharCode(bytes[i]);
    }
    try {
      return parseJson(text);
    } catch {
      return null;
    }
  };
  const utf8 = (text: string): ArrayBuffer => {
    const out = new Uint8(text.length);
    for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
    return out.buffer;
  };
  const keyIdFits = (id: Uint8Array | null): boolean =>
    !!id && id.length > 0 && id.length <= KEY_ID_MOST;

  /**
   * The key IDs a request asks for, from what it is generated from (EME
   * 9.1.2): null where the data is no valid data of its type, which is a
   * `TypeError`, and an empty list where it names none of Clear Key's.
   */
  const keyIdsOf = (type: string, data: Uint8Array): Uint8Array[] | null => {
    if (data.length > MOST) return null;
    if (type === 'webm') return keyIdFits(data) ? [data] : null;
    if (type === 'keyids') {
      const json = asciiJson(data);
      if (!json || typeof json !== 'object' || !Array.isArray(json.kids)) {
        return null;
      }
      if (!json.kids.length) return null;
      const ids: Uint8Array[] = [];
      for (const kid of json.kids) {
        const id = fromBase64url(kid);
        if (!keyIdFits(id)) return null;
        ids.push(id!);
      }
      return ids;
    }
    // `cenc`: one or more `pssh` boxes, end to end (ISO/IEC 23001-7, 8.1),
    // of which those of the Common SystemID name key IDs
    const ids: Uint8Array[] = [];
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let at = 0;
    if (!data.length) return null;
    while (at < data.length) {
      if (at + 32 > data.length) return null;
      const size = view.getUint32(at);
      const name = fromCharCode(
        data[at + 4],
        data[at + 5],
        data[at + 6],
        data[at + 7],
      );
      if (name !== 'pssh' || size < 32 || at + size > data.length) return null;
      const version = data[at + 8];
      if (version > 1) return null;
      const system = hexOf(data.subarray(at + 12, at + 28));
      let next = at + 28;
      const found: Uint8Array[] = [];
      if (version === 1) {
        if (next + 4 > at + size) return null;
        const count = view.getUint32(next);
        next += 4;
        if (next + count * 16 > at + size) return null;
        for (let i = 0; i < count; i += 1) {
          found.push(data.slice(next, next + 16));
          next += 16;
        }
      }
      if (next + 4 > at + size) return null;
      const dataSize = view.getUint32(next);
      if (next + 4 + dataSize !== at + size) return null;
      if (system === COMMON_SYSTEM) ids.push(...found);
      at += size;
    }
    return ids;
  };

  /**
   * The keys of a licence (EME 9.1.4): a JSON Web Key Set of symmetric keys,
   * each a 128-bit key and the ID it is for, or null where the response is
   * no such set.
   */
  const keysOf = (data: Uint8Array): Array<[Uint8Array, Uint8Array]> | null => {
    if (data.length > MOST) return null;
    const json = asciiJson(data);
    if (!json || typeof json !== 'object' || !Array.isArray(json.keys)) {
      return null;
    }
    if (!json.keys.length) return null;
    const keys: Array<[Uint8Array, Uint8Array]> = [];
    for (const jwk of json.keys) {
      if (!jwk || typeof jwk !== 'object' || jwk.kty !== 'oct') return null;
      const id = fromBase64url(jwk.kid);
      const key = fromBase64url(jwk.k);
      if (!keyIdFits(id) || !key || key.length !== 16) return null;
      keys.push([id!, key]);
    }
    return keys;
  };

  // --- configurations -----------------------------------------------------

  /** A `MediaKeySystemMediaCapability`, its members read in order. */
  const capabilityOf = (v: Any): Any => {
    const d = dictionary(v, 'MediaKeySystemMediaCapability');
    const contentType =
      d.contentType === undefined ? '' : domString(d.contentType);
    const scheme = d.encryptionScheme;
    const encryptionScheme =
      scheme === undefined || scheme === null ? null : domString(scheme);
    const robustness =
      d.robustness === undefined ? '' : domString(d.robustness);
    return { contentType, encryptionScheme, robustness };
  };
  /** A `MediaKeySystemConfiguration`, its members read in order. */
  const configurationOf = (v: Any): Any => {
    const d = dictionary(v, 'MediaKeySystemConfiguration');
    const list = (member: string, each: (x: Any) => Any): Any[] =>
      d[member] === undefined
        ? []
        : sequence(d[member], `The '${member}' member`, each);
    const audioCapabilities = list('audioCapabilities', capabilityOf);
    const distinctiveIdentifier =
      d.distinctiveIdentifier === undefined
        ? 'optional'
        : enumeration(
            d.distinctiveIdentifier,
            REQUIREMENTS,
            'enum value of type MediaKeysRequirement',
          );
    const initDataTypes = list('initDataTypes', domString);
    const label = d.label === undefined ? '' : domString(d.label);
    const persistentState =
      d.persistentState === undefined
        ? 'optional'
        : enumeration(
            d.persistentState,
            REQUIREMENTS,
            'enum value of type MediaKeysRequirement',
          );
    const sessionTypes =
      d.sessionTypes === undefined
        ? null
        : sequence(d.sessionTypes, "The 'sessionTypes' member", domString);
    const videoCapabilities = list('videoCapabilities', capabilityOf);
    return {
      audioCapabilities,
      distinctiveIdentifier,
      initDataTypes,
      label,
      persistentState,
      sessionTypes,
      videoCapabilities,
    };
  };

  const WHITE = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;
  const TOKEN_CHARS = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  /** A MIME type's essence and its parameters (MIME Sniffing, "parse a MIME
   *  type"), or null where it is none. */
  const parseType = (
    text: string,
  ): { essence: string; params: Array<[string, string]> } | null => {
    const s = text.replace(WHITE, '');
    const slash = s.indexOf('/');
    if (slash <= 0) return null;
    const type = s.slice(0, slash);
    let at = s.indexOf(';', slash);
    if (at < 0) at = s.length;
    const subtype = s.slice(slash + 1, at).replace(WHITE, '');
    if (!TOKEN_CHARS.test(type) || !TOKEN_CHARS.test(subtype)) return null;
    const params: Array<[string, string]> = [];
    while (at < s.length) {
      at += 1;
      while (at < s.length && /[\t\n\f\r ]/.test(s[at])) at += 1;
      let end = at;
      while (end < s.length && s[end] !== ';' && s[end] !== '=') end += 1;
      const name = s.slice(at, end).toLowerCase();
      at = end;
      if (at >= s.length || s[at] === ';') continue;
      at += 1;
      let value = '';
      if (s[at] === '"') {
        at += 1;
        while (at < s.length && s[at] !== '"') {
          if (s[at] === '\\' && at + 1 < s.length) at += 1;
          value += s[at];
          at += 1;
        }
        while (at < s.length && s[at] !== ';') at += 1;
      } else {
        let close = s.indexOf(';', at);
        if (close < 0) close = s.length;
        value = s.slice(at, close).replace(WHITE, '');
        at = close;
      }
      if (name && TOKEN_CHARS.test(name)) params.push([name, value]);
    }
    return {
      essence: `${type}/${subtype}`.toLowerCase(),
      params,
    };
  };

  /** Whether Clear Key decrypts a capability of a kind, and a media element
   *  plays its container (EME 3.1.1.3, "Get Supported Capabilities for
   *  Audio/Video Type", steps 3.4 to 3.14). */
  const capabilityFits = (capability: Any, kind: string): boolean => {
    const parsed = parseType(capability.contentType);
    if (!parsed) return false;
    const table = CODECS[parsed.essence];
    if (!table || !parsed.essence.startsWith(`${kind}/`)) return false;
    if (canPlay(parsed.essence) === '') return false;
    // a parameter Clear Key does not know of is a type it does not take
    let codecs: string[] | null = null;
    for (const [name, value] of parsed.params) {
      if (name !== 'codecs' || codecs) return false;
      codecs = value.split(',').map((c: string) => c.replace(WHITE, ''));
    }
    for (const codec of codecs ?? []) {
      if (!table[kind].some((pattern) => pattern.test(codec))) return false;
    }
    if (
      capability.encryptionScheme !== null &&
      !SCHEMES.includes(capability.encryptionScheme)
    ) {
      return false;
    }
    return capability.robustness === '';
  };
  const capabilitiesOf = (requested: Any[], kind: string): Any[] | null => {
    const supported: Any[] = [];
    for (const capability of requested) {
      if (capability.contentType === '') return null;
      if (capabilityFits(capability, kind)) supported.push({ ...capability });
    }
    return supported.length ? supported : null;
  };

  /** EME 3.1.1.2, "Get Supported Configuration": what of a configuration
   *  Clear Key supports, or null. */
  const supportedConfiguration = (candidate: Any): Any => {
    const accumulated: Any = { label: candidate.label };
    if (candidate.initDataTypes.length) {
      const types = candidate.initDataTypes.filter(
        (type: string) => type !== '' && INIT_DATA_TYPES.includes(type),
      );
      if (!types.length) return null;
      accumulated.initDataTypes = types;
    } else {
      accumulated.initDataTypes = [];
    }
    // no distinctive identifier, and no state kept between documents
    if (candidate.distinctiveIdentifier === 'required') return null;
    accumulated.distinctiveIdentifier = 'not-allowed';
    if (candidate.persistentState === 'required') return null;
    accumulated.persistentState = 'not-allowed';
    const sessionTypes = candidate.sessionTypes ?? ['temporary'];
    for (const type of sessionTypes) {
      if (type !== 'temporary') return null;
    }
    accumulated.sessionTypes = sessionTypes.slice();
    if (
      !candidate.videoCapabilities.length &&
      !candidate.audioCapabilities.length
    ) {
      return null;
    }
    if (candidate.videoCapabilities.length) {
      const video = capabilitiesOf(candidate.videoCapabilities, 'video');
      if (!video) return null;
      accumulated.videoCapabilities = video;
    } else {
      accumulated.videoCapabilities = [];
    }
    if (candidate.audioCapabilities.length) {
      const audio = capabilitiesOf(candidate.audioCapabilities, 'audio');
      if (!audio) return null;
      accumulated.audioCapabilities = audio;
    } else {
      accumulated.audioCapabilities = [];
    }
    return accumulated;
  };
  /** A configuration as a page reads it: a new object each time. */
  const configurationCopy = (c: Any): Any => ({
    initDataTypes: c.initDataTypes.slice(),
    audioCapabilities: c.audioCapabilities.map((x: Any) => ({ ...x })),
    videoCapabilities: c.videoCapabilities.map((x: Any) => ({ ...x })),
    distinctiveIdentifier: c.distinctiveIdentifier,
    persistentState: c.persistentState,
    sessionTypes: c.sessionTypes.slice(),
    label: c.label,
  });

  // --- interfaces -----------------------------------------------------------

  /** An event handler IDL attribute, which the realm's `EventTarget` runs
   *  from `_handlers` as it dispatches. */
  const handler = (proto: Any, name: string, tag: string): void => {
    const get = function (this: Any) {
      slotOf(this, tag);
      return this._handlers[name] ?? null;
    };
    const set = function (this: Any, fn: Any) {
      slotOf(this, tag);
      setHandler(
        this,
        name,
        typeof fn === 'function' || (typeof fn === 'object' && fn) ? fn : null,
      );
    };
    Object.defineProperty(get, 'name', { value: `get on${name}` });
    Object.defineProperty(set, 'name', { value: `set on${name}` });
    Object.defineProperty(proto, 'on' + name, {
      get,
      set,
      enumerable: true,
      configurable: true,
    });
  };
  /** Classes made Web IDL interfaces: their members enumerable, as IDL's
   *  are, and their objects' class strings their names. */
  const idl = (classes: Record<string, Any>): void => {
    for (const name of Object.getOwnPropertyNames(classes)) {
      const C = classes[name];
      for (const on of [C.prototype, C]) {
        for (const key of Object.getOwnPropertyNames(on)) {
          if (['constructor', 'prototype', 'length', 'name'].includes(key)) {
            continue;
          }
          const d = Object.getOwnPropertyDescriptor(on, key)!;
          if (d.enumerable || (!d.get && typeof d.value !== 'function')) {
            continue;
          }
          Object.defineProperty(on, key, { ...d, enumerable: true });
        }
      }
      Object.defineProperty(C.prototype, Symbol.toStringTag, {
        value: name,
        configurable: true,
      });
    }
  };

  class MediaKeySystemAccess {
    constructor(token: Any = undefined, configuration: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor('MediaKeySystemAccess');
      apply(wmSet, slots, [this, { access: true, configuration }]);
    }
    get keySystem(): string {
      slotOf(this, 'access');
      return KEY_SYSTEM;
    }
    getConfiguration(): Any {
      return configurationCopy(slotOf(this, 'access').configuration);
    }
    createMediaKeys(): Any {
      return promised(() => {
        const { configuration } = slotOf(this, 'access');
        return later(() => new MediaKeys(TOKEN, configuration));
      });
    }
  }

  class MediaKeys {
    constructor(token: Any = undefined, configuration: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor('MediaKeys');
      apply(wmSet, slots, [
        this,
        {
          keys: true,
          sessionTypes: configuration.sessionTypes.slice(),
          /** Its sessions not closed yet, and the elements it is set on. */
          sessions: [],
          elements: [],
        },
      ]);
    }
    createSession(...args: Any[]): Any {
      const s = slotOf(this, 'keys');
      const type =
        args[0] === undefined
          ? 'temporary'
          : enumeration(
              args[0],
              SESSION_TYPES,
              'enum value of type MediaKeySessionType',
            );
      if (!s.sessionTypes.includes(type)) {
        throw new DOMException(
          failed(
            'MediaKeys',
            'createSession',
            `Unsupported session type '${type}'.`,
          ),
          'NotSupportedError',
        );
      }
      const session = new MediaKeySession(TOKEN, type, this);
      s.sessions.push(session);
      return session;
    }
    getStatusForPolicy(...args: Any[]): Any {
      return promised(() => {
        slotOf(this, 'keys');
        const policy = dictionary(args[0], 'MediaKeysPolicy');
        const version =
          policy.minHdcpVersion === undefined
            ? undefined
            : domString(policy.minHdcpVersion);
        if (version === undefined) {
          throw typeError(
            failed(
              'MediaKeys',
              'getStatusForPolicy',
              'The policy has no members.',
            ),
          );
        }
        // Clear Key decrypts to the page, whatever the output is
        return later(() => 'usable');
      });
    }
    setServerCertificate(serverCertificate: Any): Any {
      return promised(() => {
        slotOf(this, 'keys');
        required(
          arguments.length,
          1,
          failed('MediaKeys', 'setServerCertificate', ''),
        );
        const bytes = bufferSource(
          serverCertificate,
          failed('MediaKeys', 'setServerCertificate', 'parameter 1'),
        );
        if (!bytes.length) {
          throw typeError(
            failed(
              'MediaKeys',
              'setServerCertificate',
              'The serverCertificate parameter is empty.',
            ),
          );
        }
        // Clear Key takes no server certificate (EME 5.2.3, step 1)
        return later(() => false);
      });
    }
  }

  /** A pair iterator (Web IDL 3.7.10.1) over a status map's entries as
   *  they stand at each step. */
  const StatusIterator = Object.create(
    Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())),
  );
  const ITERATION = new WM();
  Object.defineProperty(StatusIterator, 'next', {
    value: function next(this: Any): Any {
      const state = apply(wmGet, ITERATION, [this]);
      if (!state) throw illegal();
      const entries = slotOf(state.map, 'statuses').entries;
      if (state.index >= entries.length) {
        return { value: undefined, done: true };
      }
      const entry = entries[state.index];
      state.index += 1;
      const key = entry.id.slice().buffer;
      return {
        value:
          state.kind === 'key'
            ? key
            : state.kind === 'value'
              ? entry.status
              : [key, entry.status],
        done: false,
      };
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(StatusIterator, Symbol.toStringTag, {
    value: 'MediaKeyStatusMap Iterator',
    configurable: true,
  });
  const statusIterator = (map: Any, kind: string): Any => {
    slotOf(map, 'statuses');
    const it = Object.create(StatusIterator);
    apply(wmSet, ITERATION, [it, { map, kind, index: 0 }]);
    return it;
  };

  class MediaKeyStatusMap {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor('MediaKeyStatusMap');
      apply(wmSet, slots, [this, { statuses: true, entries: [] }]);
    }
    get size(): number {
      return slotOf(this, 'statuses').entries.length;
    }
    has(keyId: Any): boolean {
      const s = slotOf(this, 'statuses');
      required(arguments.length, 1, failed('MediaKeyStatusMap', 'has', ''));
      const hex = hexOf(
        bufferSource(keyId, failed('MediaKeyStatusMap', 'has', 'parameter 1')),
      );
      return s.entries.some((entry: Any) => entry.hex === hex);
    }
    get(keyId: Any): Any {
      const s = slotOf(this, 'statuses');
      required(arguments.length, 1, failed('MediaKeyStatusMap', 'get', ''));
      const hex = hexOf(
        bufferSource(keyId, failed('MediaKeyStatusMap', 'get', 'parameter 1')),
      );
      return s.entries.find((entry: Any) => entry.hex === hex)?.status;
    }
    entries(): Any {
      return statusIterator(this, 'key+value');
    }
    keys(): Any {
      return statusIterator(this, 'key');
    }
    values(): Any {
      return statusIterator(this, 'value');
    }
    forEach(callback: Any, thisArg: Any = undefined): void {
      const s = slotOf(this, 'statuses');
      if (typeof callback !== 'function') {
        throw typeError(
          failed(
            'MediaKeyStatusMap',
            'forEach',
            'The callback provided as parameter 1 is not a function.',
          ),
        );
      }
      for (let i = 0; i < s.entries.length; i += 1) {
        const entry = s.entries[i];
        apply(callback, thisArg, [entry.status, entry.id.slice().buffer, this]);
      }
    }
  }
  Object.defineProperty(MediaKeyStatusMap.prototype, Symbol.iterator, {
    value: MediaKeyStatusMap.prototype.entries,
    writable: true,
    configurable: true,
  });

  let sessionIds = 0;
  /** EME 6.6.4.1, "Update Key Statuses": the map takes the statuses given,
   *  in the order of their key IDs, and its session hears of it. */
  const updateStatuses = (session: Any, statuses: Any[]): void => {
    const map = slotOf(session, 'session').map;
    const entries = statuses
      .map(([id, status]) => ({ id, hex: hexOf(id), status }))
      .sort((a, b) => (a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0));
    slotOf(map, 'statuses').entries = entries;
    task(() => fire(session, new Event('keystatuseschange')));
  };
  /** What a `MediaKeys` holds told to the host, for each element it is set
   *  on, or for `element` alone. */
  const keysMoved = (keys: Any, element?: Any): void => {
    const k = keys ? slotOf(keys, 'keys') : { sessions: [], elements: [] };
    const all: [string, string][] = [];
    for (const session of k.sessions) {
      for (const { id, key } of slotOf(session, 'session').held.values()) {
        all.push([hexOf(id), hexOf(key)]);
      }
    }
    const said = stringify(all);
    for (const el of element ? [element] : k.elements) open(el, said);
  };
  /** EME 6.6.4.3, "Session Closed". */
  const sessionClosed = (session: Any, reason: string): void => {
    const s = slotOf(session, 'session');
    if (s.closed) return;
    s.closing = true;
    s.closed = true;
    s.held = new Map();
    const { sessions } = slotOf(s.keys, 'keys');
    sessions.splice(sessions.indexOf(session), 1);
    keysMoved(s.keys);
    updateStatuses(session, []);
    s.expiration = NaN;
    s.closedResolve(reason);
  };
  const sessionState = (self: Any, method: string): Any => {
    const s = slotOf(self, 'session');
    if (s.closing || s.closed) {
      throw new DOMException(
        failed('MediaKeySession', method, 'The session is already closed.'),
        'InvalidStateError',
      );
    }
    return s;
  };
  const callable = (s: Any, method: string): void => {
    if (!s.callable) {
      throw new DOMException(
        failed(
          'MediaKeySession',
          method,
          'The session is not yet initialized.',
        ),
        'InvalidStateError',
      );
    }
  };

  class MediaKeySession extends EventTarget {
    constructor(
      token: Any = undefined,
      type: Any = undefined,
      keys: Any = undefined,
    ) {
      super();
      if (token !== TOKEN) throw illegalConstructor('MediaKeySession');
      const s: Any = {
        session: true,
        type,
        keys,
        sessionId: '',
        expiration: NaN,
        map: new MediaKeyStatusMap(TOKEN),
        uninitialized: true,
        callable: false,
        closing: false,
        closed: false,
        held: new Map(),
        closedResolve: null,
        closedPromise: null,
      };
      s.closedPromise = new NativePromise((resolve: Any) => {
        s.closedResolve = resolve;
      });
      apply(wmSet, slots, [this, s]);
    }
    get sessionId(): string {
      return slotOf(this, 'session').sessionId;
    }
    get expiration(): number {
      return slotOf(this, 'session').expiration;
    }
    get closed(): Any {
      // a getter whose type is a promise rejects where it would throw
      // (Web IDL 3.7.6)
      return promised(() => slotOf(this, 'session').closedPromise);
    }
    get keyStatuses(): Any {
      return slotOf(this, 'session').map;
    }
    generateRequest(initDataType: Any, initData: Any): Any {
      return promised(() => {
        slotOf(this, 'session');
        required(
          arguments.length,
          2,
          failed('MediaKeySession', 'generateRequest', ''),
        );
        const type = domString(initDataType);
        const data = bufferSource(
          initData,
          failed('MediaKeySession', 'generateRequest', 'parameter 2'),
        );
        const s = sessionState(this, 'generateRequest');
        if (!s.uninitialized) {
          throw new DOMException(
            failed(
              'MediaKeySession',
              'generateRequest',
              'The session is already initialized.',
            ),
            'InvalidStateError',
          );
        }
        s.uninitialized = false;
        if (type === '') {
          throw typeError(
            failed(
              'MediaKeySession',
              'generateRequest',
              'The initDataType parameter is empty.',
            ),
          );
        }
        if (!data.length) {
          throw typeError(
            failed(
              'MediaKeySession',
              'generateRequest',
              'The initData parameter is empty.',
            ),
          );
        }
        if (!INIT_DATA_TYPES.includes(type)) {
          throw new DOMException(
            failed(
              'MediaKeySession',
              'generateRequest',
              `The initialization data type '${type}' is not supported.`,
            ),
            'NotSupportedError',
          );
        }
        const ids = keyIdsOf(type, data);
        return later(() => {
          if (!ids) {
            throw typeError(
              failed(
                'MediaKeySession',
                'generateRequest',
                'The initialization data is not valid.',
              ),
            );
          }
          if (!ids.length) {
            throw new DOMException(
              failed(
                'MediaKeySession',
                'generateRequest',
                'The initialization data names no key Clear Key can ask for.',
              ),
              'NotSupportedError',
            );
          }
          // EME 9.1.3: a licence request is the key IDs, as JSON
          const message = utf8(
            stringify({
              kids: ids.map(base64url),
              type: s.type,
            }),
          );
          s.sessionId = `${(sessionIds += 1)}`;
          s.callable = true;
          task(() => {
            if (s.closed) return;
            const event = new MediaKeyMessageEvent('message', {
              messageType: 'license-request',
              message,
            });
            fire(this, event);
          });
          return undefined;
        });
      });
    }
    load(sessionId: Any): Any {
      return promised(() => {
        slotOf(this, 'session');
        required(arguments.length, 1, failed('MediaKeySession', 'load', ''));
        const id = domString(sessionId);
        const s = sessionState(this, 'load');
        if (!s.uninitialized) {
          throw new DOMException(
            failed(
              'MediaKeySession',
              'load',
              'The session is already initialized.',
            ),
            'InvalidStateError',
          );
        }
        s.uninitialized = false;
        if (id === '') {
          throw typeError(
            failed(
              'MediaKeySession',
              'load',
              'The sessionId parameter is empty.',
            ),
          );
        }
        // only a persistent licence is loaded, and none is kept here
        throw typeError(
          failed(
            'MediaKeySession',
            'load',
            "The session type is not 'persistent-license'.",
          ),
        );
      });
    }
    update(response: Any): Any {
      return promised(() => {
        slotOf(this, 'session');
        required(arguments.length, 1, failed('MediaKeySession', 'update', ''));
        const data = bufferSource(
          response,
          failed('MediaKeySession', 'update', 'parameter 1'),
        );
        const s = sessionState(this, 'update');
        callable(s, 'update');
        if (!data.length) {
          throw typeError(
            failed(
              'MediaKeySession',
              'update',
              'The response parameter is empty.',
            ),
          );
        }
        const keys = keysOf(data);
        return later(() => {
          if (s.closed) return undefined;
          if (!keys) {
            throw typeError(
              failed(
                'MediaKeySession',
                'update',
                'The response is not a valid Clear Key licence.',
              ),
            );
          }
          for (const [id, key] of keys) s.held.set(hexOf(id), { id, key });
          keysMoved(s.keys);
          updateStatuses(
            this,
            [...s.held.values()].map((k: Any) => [k.id, 'usable']),
          );
          return undefined;
        });
      });
    }
    close(): Any {
      return promised(() => {
        const s = slotOf(this, 'session');
        if (s.closing || s.closed) return NativePromise.resolve(undefined);
        callable(s, 'close');
        s.closing = true;
        return later(() => {
          sessionClosed(this, 'closed-by-application');
          return undefined;
        });
      });
    }
    remove(): Any {
      return promised(() => {
        const s = sessionState(this, 'remove');
        callable(s, 'remove');
        return later(() => {
          if (s.closed) return undefined;
          const released = [...s.held.values()].map((k: Any) => [
            k.id,
            'released',
          ]);
          s.held = new Map();
          keysMoved(s.keys);
          updateStatuses(this, released);
          s.expiration = NaN;
          return undefined;
        });
      });
    }
  }
  handler(MediaKeySession.prototype, 'keystatuseschange', 'session');
  handler(MediaKeySession.prototype, 'message', 'session');

  class MediaKeyMessageEvent extends Event {
    constructor(type: Any, init: Any) {
      required(
        arguments.length,
        2,
        "Failed to construct 'MediaKeyMessageEvent'",
      );
      super(type, init);
      const d = dictionary(init, 'MediaKeyMessageEventInit');
      if (d.message === undefined) {
        throw typeError(
          "Failed to construct 'MediaKeyMessageEvent': Failed to read the 'message' property from 'MediaKeyMessageEventInit': Required member is undefined.",
        );
      }
      const message = arrayBuffer(
        d.message,
        "Failed to construct 'MediaKeyMessageEvent': The 'message' member",
      );
      if (d.messageType === undefined) {
        throw typeError(
          "Failed to construct 'MediaKeyMessageEvent': Failed to read the 'messageType' property from 'MediaKeyMessageEventInit': Required member is undefined.",
        );
      }
      const messageType = enumeration(
        d.messageType,
        MESSAGE_TYPES,
        'enum value of type MediaKeyMessageType',
      );
      apply(wmSet, slots, [
        this,
        { message: true, messageType, data: message },
      ]);
    }
    get messageType(): string {
      return slotOf(this, 'message').messageType;
    }
    get message(): ArrayBuffer {
      return slotOf(this, 'message').data;
    }
  }

  class MediaEncryptedEvent extends Event {
    constructor(type: Any, ...rest: Any[]) {
      required(
        arguments.length,
        1,
        "Failed to construct 'MediaEncryptedEvent'",
      );
      super(type, rest[0]);
      const d = dictionary(rest[0], 'MediaEncryptedEventInit');
      const initData =
        d.initData === undefined || d.initData === null
          ? null
          : arrayBuffer(
              d.initData,
              "Failed to construct 'MediaEncryptedEvent': The 'initData' member",
            );
      const initDataType =
        d.initDataType === undefined ? '' : domString(d.initDataType);
      apply(wmSet, slots, [this, { encrypted: true, initData, initDataType }]);
    }
    get initDataType(): string {
      return slotOf(this, 'encrypted').initDataType;
    }
    get initData(): ArrayBuffer | null {
      return slotOf(this, 'encrypted').initData;
    }
  }

  const interfaces: Record<string, Any> = {
    MediaKeySystemAccess,
    MediaKeys,
    MediaKeySession,
    MediaKeyStatusMap,
    MediaKeyMessageEvent,
    MediaEncryptedEvent,
  };
  idl(interfaces);

  /** EME 3.1.1.1, `requestMediaKeySystemAccess`, past Web IDL's
   *  conversions, which come first. */
  const request = (args: ArrayLike<Any>): Any =>
    promised(() => {
      const where =
        "Failed to execute 'requestMediaKeySystemAccess' on 'Navigator'";
      required(args.length, 2, where);
      const keySystem = domString(args[0]);
      const configurations = sequence(
        args[1],
        `${where}: The provided value`,
        configurationOf,
      );
      if (!allowed()) {
        throw new DOMException(
          `${where}: The document may not use the 'encrypted-media' feature.`,
          'SecurityError',
        );
      }
      if (keySystem === '') {
        throw typeError(`${where}: The keySystem parameter is empty.`);
      }
      if (!configurations.length) {
        throw typeError(
          `${where}: The supportedConfigurations parameter is empty.`,
        );
      }
      return later(() => {
        if (keySystem !== KEY_SYSTEM) {
          throw new DOMException(
            `${where}: Unsupported keySystem or supportedConfigurations.`,
            'NotSupportedError',
          );
        }
        for (const candidate of configurations) {
          const supported = supportedConfiguration(candidate);
          if (supported) return new MediaKeySystemAccess(TOKEN, supported);
        }
        throw new DOMException(
          `${where}: Unsupported keySystem or supportedConfigurations.`,
          'NotSupportedError',
        );
      });
    });

  /** Each media element's `mediaKeys`, and whether it is attaching some. */
  const attached = new WM();
  const attaching = new WM();
  const mediaKeysOf = (element: object): Any =>
    apply(wmGet, attached, [element]) ?? null;
  /** EME 7.2, `setMediaKeys`. */
  const setMediaKeys = (element: object, args: ArrayLike<Any>): Any =>
    promised(() => {
      const where = "Failed to execute 'setMediaKeys' on 'HTMLMediaElement'";
      required(args.length, 1, where);
      const keys = args[0] === undefined || args[0] === null ? null : args[0];
      if (keys !== null && !hasSlot(keys, 'keys')) {
        throw typeError(
          `${where}: The provided value is not of type 'MediaKeys'.`,
        );
      }
      if (keys === mediaKeysOf(element)) return NativePromise.resolve();
      if (apply(wmHas, attaching, [element])) {
        throw new DOMException(
          `${where}: Another request is in progress.`,
          'InvalidStateError',
        );
      }
      apply(wmSet, attaching, [element, true]);
      return later(() => {
        apply(wmDelete, attaching, [element]);
        const had = mediaKeysOf(element);
        if (had) {
          const { elements } = slotOf(had, 'keys');
          elements.splice(elements.indexOf(element), 1);
        }
        apply(wmSet, attached, [element, keys]);
        if (keys) slotOf(keys, 'keys').elements.push(element);
        keysMoved(keys, element);
        return undefined;
      });
    });

  return {
    interfaces,
    request,
    mediaKeysOf,
    setMediaKeys,
    encrypted: (initDataType, initData): Any =>
      new MediaEncryptedEvent('encrypted', {
        initDataType,
        initData: initData.buffer,
      }),
  };
}
