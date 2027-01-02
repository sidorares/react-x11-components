// The Payment Request API, in a page's realm: `PaymentRequest`,
// `PaymentResponse`, `PaymentRequestUpdateEvent` and
// `PaymentMethodChangeEvent`.
//
// No payment handler is reached: a wallet, a card sheet and Apple Pay are
// each a platform's, and none is here. So what a request is made of is
// checked as the specification checks it, and then no method is supported:
// `canMakePayment()` answers false, and `show()`, once its own checks and any
// update it was handed are through, rejects with `NotSupportedError`, as a
// browser does for a method it has no handler for.
//
// But for what a host hands in (`HtmlDevices.payments`, `../payments.ts`).
// One that confirms a transaction with its user supports
// `secure-payment-confirmation`, whose `PaymentResponse` holds a signature
// over what the user was shown and charges nothing; and one that asks for a
// method's payment apps is told of them, which a page never is.

declare const URL: new (url: string) => {
  protocol: string;
  username: string;
  password: string;
  origin: string;
  href: string;
};

/** What `installDom` hands this. */
export interface PaymentDeps {
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  /** Queue a task. */
  task(fn: () => void): void;
  /** Whether the realm's document may use a policy-controlled feature. */
  allowed(feature: string): boolean;
  /** Whether the realm's document is fully active. */
  active(): boolean;
  hidden(): boolean;
  hasTransientActivation(): boolean;
  consumeActivation(): void;
  /** A new UUID, for a request's id. */
  uuid(): string;
  /** Ask the host something of payments (the `payment` op). */
  call(...args: unknown[]): unknown;
  /** An entry of the realm's, which the host calls. */
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  /** Run `fn` after a time; answers how to stop it. */
  after(fn: () => void, ms: number): () => void;
  /** `credentials.ts`'s: an assertion's credential, and base64url. */
  confirmed(result: unknown): unknown;
  base64url(bytes: Uint8Array): string;
}

/** What `installDom` has of this. */
export interface PaymentInternals {
  interfaces(worker: boolean, secure: boolean): Record<string, unknown>;
  names: readonly string[];
}

export function installPayment(deps: PaymentDeps): PaymentInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const P: Any = Promise;
  const stringify: Any = JSON.stringify;
  const parse: Any = JSON.parse;

  // --- Web IDL ------------------------------------------------------------------------

  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');
  const WHERE = "Failed to construct 'PaymentRequest': ";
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
  const sequence = (v: Any, where: string): Any[] => {
    if (!isObject(v) || typeof v[Symbol.iterator] !== 'function') {
      throw new TypeError(
        `${where}The provided value cannot be converted to a sequence.`,
      );
    }
    return [...v];
  };
  /** `object` (Web IDL 3.2.20): anything but an object is a TypeError. */
  const object = (v: Any, member: string, where: string): Any => {
    if (!isObject(v)) {
      throw new TypeError(
        `${where}Failed to read the '${member}' property: The provided value is not of type 'object'.`,
      );
    }
    return v;
  };
  const optional = <T>(v: Any, convert: (v: Any) => T): T | undefined =>
    v === undefined ? undefined : convert(v);

  const amountOf = (v: Any, where: string): Any => {
    const T = 'PaymentCurrencyAmount';
    const d = dict(v, T, where);
    const currency = domString(required(d.currency, 'currency', T, where));
    const value = domString(required(d.value, 'value', T, where));
    return { currency, value };
  };
  const itemOf = (v: Any, where: string): Any => {
    const T = 'PaymentItem';
    const d = dict(v, T, where);
    const amount = amountOf(required(d.amount, 'amount', T, where), where);
    const label = domString(required(d.label, 'label', T, where));
    const pending = d.pending === undefined ? false : !!d.pending;
    return { amount, label, pending };
  };
  const shippingOptionOf = (v: Any, where: string): Any => {
    const T = 'PaymentShippingOption';
    const d = dict(v, T, where);
    const amount = amountOf(required(d.amount, 'amount', T, where), where);
    const id = domString(required(d.id, 'id', T, where));
    const label = domString(required(d.label, 'label', T, where));
    const selected = d.selected === undefined ? false : !!d.selected;
    return { amount, id, label, selected };
  };
  const modifierOf = (v: Any, where: string): Any => {
    const T = 'PaymentDetailsModifier';
    const d = dict(v, T, where);
    const additionalDisplayItems = optional(d.additionalDisplayItems, (s) =>
      sequence(s, where).map((i) => itemOf(i, where)),
    );
    const data = optional(d.data, (o) => object(o, 'data', where));
    const supportedMethods = domString(
      required(d.supportedMethods, 'supportedMethods', T, where),
    );
    const total = optional(d.total, (t) => itemOf(t, where));
    return { additionalDisplayItems, data, supportedMethods, total };
  };
  /** `PaymentDetailsBase`'s members, in the order Web IDL reads them. */
  const baseOf = (d: Any, where: string): Any => ({
    displayItems: optional(d.displayItems, (s) =>
      sequence(s, where).map((i) => itemOf(i, where)),
    ),
    modifiers: optional(d.modifiers, (s) =>
      sequence(s, where).map((m) => modifierOf(m, where)),
    ),
    shippingOptions: optional(d.shippingOptions, (s) =>
      sequence(s, where).map((o) => shippingOptionOf(o, where)),
    ),
  });
  const SHIPPING_TYPES = ['shipping', 'delivery', 'pickup'];

  // --- the specification's checks ----------------------------------------------------

  /** A valid decimal monetary value (Payment Request, 7.1). */
  const MONETARY = /^-?[0-9]+(\.[0-9]+)?$/;
  /** A well-formed currency code (ECMA-402, 6.3.1): three ASCII letters. */
  const CURRENCY = /^[A-Za-z]{3}$/;
  /** "Check and canonicalize amount" (7.2): a currency of three letters,
   *  upper-cased, and a value of digits. */
  const canonicalize = (amount: Any): void => {
    if (!CURRENCY.test(amount.currency)) {
      throw new RangeError(
        `'${amount.currency}' is not a valid ISO 4217 currency code.`,
      );
    }
    if (!MONETARY.test(amount.value)) {
      throw new TypeError(`'${amount.value}' is not a valid amount format.`);
    }
    amount.currency = amount.currency.toUpperCase();
  };
  /** "Check and canonicalize total amount" (7.3): no less than zero. */
  const canonicalizeTotal = (amount: Any): void => {
    canonicalize(amount);
    if (amount.value.startsWith('-')) {
      throw new TypeError('The total amount value should be non-negative.');
    }
  };
  /** A valid payment method identifier (Payment Method Identifiers, 3):
   *  a standardized one, or an https URL with no credentials. */
  const STANDARDIZED = /^[a-z]+[0-9a-z]*(-[a-z]+[0-9a-z]*)*$/;
  const validPmi = (pmi: string): boolean => {
    if (STANDARDIZED.test(pmi)) return true;
    let url: Any;
    try {
      url = new URL(pmi);
    } catch {
      return false;
    }
    return url.protocol === 'https:' && !url.username && !url.password;
  };
  const checkPmi = (pmi: string): void => {
    if (!validPmi(pmi)) {
      throw new RangeError(
        `'${pmi}' is not a valid payment method identifier.`,
      );
    }
  };
  /** JSON-serialize what a page handed, rethrowing what that throws: no
   *  longer than a mebibyte, as Chromium has it. */
  const MAX_DATA = 1024 * 1024;
  const serialize = (data: Any): string => {
    const text = stringify(data);
    if (text !== undefined && text.length > MAX_DATA) {
      throw new TypeError(
        `JSON serialization of payment method specific data should be no longer than ${MAX_DATA} characters.`,
      );
    }
    return text === undefined ? 'null' : text;
  };
  const SPC = 'secure-payment-confirmation';
  const VALID_DOMAIN =
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
  /** A buffer's bytes as they are now, as base64url. */
  const bufferBytes = (v: Any, member: string, where: string): string => {
    const tag = Object.prototype.toString.call(v);
    if (tag === '[object ArrayBuffer]') return D.base64url(new Uint8Array(v));
    if (ArrayBuffer.isView(v)) {
      return D.base64url(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    throw new TypeError(
      `${where}Failed to read the '${member}' property: The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.`,
    );
  };
  const httpsUrl = (text: string): boolean => {
    try {
      return new URL(text).protocol === 'https:';
    } catch {
      return false;
    }
  };
  const anyUrl = (text: string): boolean => {
    try {
      new URL(text);
      return true;
    } catch {
      return false;
    }
  };
  /** Secure Payment Confirmation's "steps to validate payment method data"
   *  (SPC, 4.1), on its `SecurePaymentConfirmationRequest`: what is to be
   *  confirmed, as the host is asked it (`ConfirmationRequest`). */
  const checkSpc = (data: Any): Any => {
    const where = WHERE;
    const T = 'SecurePaymentConfirmationRequest';
    const d = dict(data, T, where);
    const algorithms = optional(d.browserBoundPubKeyCredParams, (s) =>
      sequence(s, where)
        .map((p) => {
          const Q = 'PublicKeyCredentialParameters';
          const q = dict(p, Q, where);
          const alg = Number(required(q.alg, 'alg', Q, where)) | 0;
          return { alg, type: domString(required(q.type, 'type', Q, where)) };
        })
        .filter((p) => p.type === 'public-key')
        .map((p) => p.alg),
    );
    const challenge = bufferBytes(
      required(d.challenge, 'challenge', T, where),
      'challenge',
      where,
    );
    const ids = sequence(
      required(d.credentialIds, 'credentialIds', T, where),
      where,
    ).map((id) => bufferBytes(id, 'credentialIds', where));
    const I = 'PaymentCredentialInstrument';
    const instrument = dict(
      required(d.instrument, 'instrument', T, where),
      I,
      where,
    );
    const details = optional(instrument.details, domString);
    const displayName = domString(
      required(instrument.displayName, 'displayName', I, where),
    );
    const icon = domString(required(instrument.icon, 'icon', I, where));
    const iconMustBeShown =
      instrument.iconMustBeShown === undefined || !!instrument.iconMustBeShown;
    const logos = optional(d.paymentEntitiesLogos, (s) =>
      sequence(s, where).map((l) => {
        const L = 'PaymentEntityLogo';
        const q = dict(l, L, where);
        return {
          label: domString(required(q.label, 'label', L, where)),
          url: domString(required(q.url, 'url', L, where)),
        };
      }),
    );
    const payeeName = optional(d.payeeName, domString);
    const payeeOrigin = optional(d.payeeOrigin, domString);
    const rpId = domString(required(d.rpId, 'rpId', T, where));
    const showOptOut = !!d.showOptOut;
    const timeout = optional(d.timeout, (t) => Number(t) >>> 0);
    if (!ids.length)
      throw new RangeError(`${where}credentialIds must not be empty.`);
    if (ids.some((id) => !id)) {
      throw new RangeError(`${where}A credential ID must not be empty.`);
    }
    if (!challenge)
      throw new TypeError(`${where}The challenge must not be empty.`);
    if (!displayName) {
      throw new TypeError(
        `${where}The instrument's displayName must not be empty.`,
      );
    }
    if (!icon || !anyUrl(icon)) {
      throw new TypeError(`${where}The instrument's icon must be a valid URL.`);
    }
    if (details !== undefined && !details) {
      throw new TypeError(
        `${where}The instrument's details must not be empty.`,
      );
    }
    if (!VALID_DOMAIN.test(rpId)) {
      throw new TypeError(`${where}rpId is not a valid domain.`);
    }
    if (payeeName === undefined && payeeOrigin === undefined) {
      throw new TypeError(`${where}A payeeName or a payeeOrigin is required.`);
    }
    if (payeeName !== undefined && !payeeName) {
      throw new TypeError(`${where}payeeName must not be empty.`);
    }
    if (payeeOrigin !== undefined && !httpsUrl(payeeOrigin)) {
      throw new TypeError(`${where}payeeOrigin must be an https origin.`);
    }
    for (const logo of logos ?? []) {
      if (!logo.url || !anyUrl(logo.url)) {
        throw new TypeError(
          `${where}A payment entity logo's url must be a valid URL.`,
        );
      }
      if (!logo.label) {
        throw new TypeError(
          `${where}A payment entity logo's label must not be empty.`,
        );
      }
    }
    return {
      timeout,
      ask: {
        challenge,
        credentialIds: ids,
        rpId: rpId.toLowerCase(),
        payeeName: payeeName ?? null,
        payeeOrigin:
          payeeOrigin === undefined ? null : new URL(payeeOrigin).origin,
        instrument: {
          displayName,
          details: details ?? null,
          icon: new URL(icon).href,
          iconMustBeShown,
        },
        logos:
          logos?.map((l) => ({ url: new URL(l.url).href, label: l.label })) ??
          null,
        algorithms: algorithms ?? [],
        showOptOut,
      },
    };
  };
  /** The details' members checked (Payment Request, 3.1 step 5 and on, and
   *  9.2's update): amounts canonicalized, shipping options of distinct
   *  ids, modifiers of valid identifiers and serializable data. */
  const checkBase = (details: Any, requestShipping: boolean): Any => {
    for (const item of details.displayItems ?? []) canonicalize(item.amount);
    let selected: string | null = null;
    let options = details.shippingOptions;
    if (options && requestShipping) {
      const seen = new Set<string>();
      for (const option of options) {
        canonicalize(option.amount);
        if (seen.has(option.id)) {
          throw new TypeError(
            `Cannot have duplicate shipping option identifiers: '${option.id}'.`,
          );
        }
        seen.add(option.id);
        if (option.selected) selected = option.id;
      }
    } else if (!requestShipping) options = [];
    for (const modifier of details.modifiers ?? []) {
      checkPmi(modifier.supportedMethods);
      if (modifier.total) canonicalizeTotal(modifier.total.amount);
      for (const item of modifier.additionalDisplayItems ?? []) {
        canonicalize(item.amount);
      }
      if (modifier.data !== undefined) serialize(modifier.data);
    }
    return { selected, options };
  };

  // --- the interfaces ----------------------------------------------------------------

  const slots = new WeakMap<object, Any>();
  const slot = (self: Any): Any => {
    const s = slots.get(self);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };
  /** The user agent's "payment request is showing" boolean (3.3). */
  let showing: Any = null;

  /** The confirmations under way, by the number the host tells each by. */
  const confirming = new Map<number, (said: Any) => void>();
  let lastConfirming = 0;
  D.entry('__payment', () => {
    const [id, said] = D.input() as [number, string];
    const settle = confirming.get(id);
    if (!settle) return false;
    confirming.delete(id);
    settle(parse(said));
    return true;
  });
  /** Tell the host of a request's https methods, once a request asks of them,
   *  which looks for their payment apps where it wants them. */
  const lookFor = (s: Any): void => {
    if (s.looked) return;
    s.looked = true;
    const urls = s.methods
      .map((m: Any) => m.supportedMethods)
      .filter((m: string) => !STANDARDIZED.test(m));
    if (urls.length) D.call('payment', 'methods', stringify(urls));
  };

  class PaymentRequest extends EventTarget {
    constructor(methodData: Any, details: Any) {
      // `optional` (Web IDL 3.7.4): the constructor's length is 2
      const options = arguments[2];
      if (arguments.length < 2) {
        throw new TypeError(
          `${WHERE}2 arguments required, but only ${arguments.length} present.`,
        );
      }
      super();
      // Web IDL conversions, in argument order
      const methods = sequence(methodData, WHERE).map((m) => {
        const T = 'PaymentMethodData';
        const d = dict(m, T, WHERE);
        const data = optional(d.data, (o) => object(o, 'data', WHERE));
        const supportedMethods = domString(
          required(d.supportedMethods, 'supportedMethods', T, WHERE),
        );
        return { data, supportedMethods };
      });
      const init = dict(details, 'PaymentDetailsInit', WHERE);
      const base = baseOf(init, WHERE);
      const id = optional(init.id, domString);
      const total = itemOf(
        required(init.total, 'total', 'PaymentDetailsInit', WHERE),
        WHERE,
      );
      const o = dict(options, 'PaymentOptions', WHERE);
      const flag = (v: Any) => (v === undefined ? false : !!v);
      const requestBillingAddress = flag(o.requestBillingAddress);
      const requestPayerEmail = flag(o.requestPayerEmail);
      const requestPayerName = flag(o.requestPayerName);
      const requestPayerPhone = flag(o.requestPayerPhone);
      const requestShipping = flag(o.requestShipping);
      const shippingType =
        o.shippingType === undefined ? 'shipping' : domString(o.shippingType);
      if (!SHIPPING_TYPES.includes(shippingType)) {
        throw new TypeError(
          `${WHERE}The provided value '${shippingType}' is not a valid enum value of type PaymentShippingType.`,
        );
      }
      // the constructor's steps (Payment Request, 3.1)
      if (!D.allowed('payment')) {
        throw new DOMException(
          "Must be in a top-level browsing context or an iframe needs to specify allow='payment' explicitly",
          'SecurityError',
        );
      }
      if (!methods.length) {
        throw new TypeError(`${WHERE}At least one payment method is required.`);
      }
      if (
        methods.length > 1 &&
        methods.some((m) => m.supportedMethods === SPC)
      ) {
        throw new RangeError(
          `${WHERE}Secure payment confirmation must be the only payment method.`,
        );
      }
      const seen = new Set<string>();
      let spc: Any = null;
      for (const m of methods) {
        checkPmi(m.supportedMethods);
        if (seen.has(m.supportedMethods)) {
          throw new RangeError(
            `${WHERE}Payment method '${m.supportedMethods}' is duplicated.`,
          );
        }
        seen.add(m.supportedMethods);
        if (m.data !== undefined) serialize(m.data);
        if (m.supportedMethods === SPC) spc = checkSpc(m.data);
      }
      canonicalizeTotal(total.amount);
      const { selected } = checkBase({ ...base }, requestShipping);
      slots.set(this, {
        id: id ?? D.uuid(),
        state: 'created',
        methods,
        total,
        options: {
          requestBillingAddress,
          requestPayerEmail,
          requestPayerName,
          requestPayerPhone,
          requestShipping,
        },
        shippingOption: requestShipping ? selected : null,
        shippingType: requestShipping ? shippingType : null,
        accept: null,
        spc,
        looked: false,
      });
    }
    get id(): string {
      return slot(this).id;
    }
    get shippingAddress(): null {
      slot(this);
      return null;
    }
    get shippingOption(): string | null {
      return slot(this).shippingOption;
    }
    get shippingType(): string | null {
      return slot(this).shippingType;
    }
    /** `show()` (Payment Request, 3.3). */
    show(): Any {
      const detailsPromise = arguments[0];
      let s: Any;
      try {
        s = slot(this);
      } catch (error) {
        return P.reject(error);
      }
      const given = detailsPromise !== undefined;
      const details = given ? P.resolve(detailsPromise) : null;
      if (!D.hasTransientActivation()) {
        return P.reject(
          new DOMException(
            'PaymentRequest.show() requires transient user activation',
            'SecurityError',
          ),
        );
      }
      D.consumeActivation();
      if (!D.active()) {
        return P.reject(
          new DOMException(
            'The document is not fully active.',
            'InvalidStateError',
          ),
        );
      }
      if (s.state !== 'created') {
        return P.reject(
          new DOMException(
            'Cannot show the payment request.',
            'InvalidStateError',
          ),
        );
      }
      if (showing || D.hidden()) {
        s.state = 'closed';
        return P.reject(
          new DOMException(
            showing
              ? 'Another PaymentRequest UI is already showing.'
              : 'The page is hidden, which shows no payment.',
            'AbortError',
          ),
        );
      }
      s.state = 'interactive';
      showing = this;
      lookFor(s);
      return new P((resolve: Any, reject: Any) => {
        s.accept = { resolve, reject };
        const close = (error: Any): void => {
          if (s.state !== 'interactive' || !s.accept) return;
          s.state = 'closed';
          s.accept = null;
          if (showing === this) showing = null;
          reject(error);
        };
        // a payment to confirm is its user's to answer, on the host
        const confirm = (): void => {
          const id = ++lastConfirming;
          const { timeout, ask } = s.spc;
          const stop = D.after(
            () => {
              s.stop?.();
              close(
                new DOMException(
                  'The operation either timed out or was not allowed.',
                  'NotAllowedError',
                ),
              );
            },
            timeout === undefined ? 300000 : Math.min(timeout, 600000),
          );
          s.stop = () => {
            s.stop = null;
            stop();
            if (confirming.delete(id)) D.call('payment', 'cancel', id);
          };
          confirming.set(id, (said: Any) => {
            if (s.state !== 'interactive' || !s.accept) return;
            // nobody is there to answer: its timer ends it
            if (said.wait) return;
            s.stop?.();
            if (said.error) {
              close(new DOMException(said.message, said.error));
              return;
            }
            s.state = 'closed';
            s.accept = null;
            if (showing === this) showing = null;
            resolve(
              respond({
                requestId: s.id,
                methodName: SPC,
                details: D.confirmed(said.result),
                shippingAddress: null,
                shippingOption: null,
                payerName: null,
                payerEmail: null,
                payerPhone: null,
              }),
            );
          });
          D.call(
            'payment',
            'confirm',
            id,
            stringify({ ...ask, total: s.total.amount }),
          );
        };
        // the payment handlers are consulted in parallel: none here supports
        // a method, which is told once any update it was handed is through
        const consult = (): void =>
          D.task(() => {
            if (s.state !== 'interactive') return;
            if (s.spc && D.call('payment', 'confirms') === true) {
              confirm();
              return;
            }
            close(
              new DOMException(
                'The payment method is not supported.',
                'NotSupportedError',
              ),
            );
          });
        if (!details) {
          consult();
          return;
        }
        details.then(
          (update: Any) => {
            try {
              const where = "Failed to execute 'show' on 'PaymentRequest': ";
              const d = dict(update, 'PaymentDetailsUpdate', where);
              const base = baseOf(d, where);
              optional(d.error, domString);
              optional(d.paymentMethodErrors, (o) =>
                object(o, 'paymentMethodErrors', where),
              );
              const total = optional(d.total, (t) => itemOf(t, where));
              if (total) {
                canonicalizeTotal(total.amount);
                // what is confirmed is what was last asked for
                s.total = total;
              }
              checkBase({ ...base }, s.options.requestShipping);
            } catch (error) {
              close(error);
              return;
            }
            consult();
          },
          () =>
            close(
              new DOMException(
                'The detailsPromise was rejected.',
                'AbortError',
              ),
            ),
        );
      });
    }
    /** `abort()` (3.4). */
    abort(): Any {
      let s: Any;
      try {
        s = slot(this);
      } catch (error) {
        return P.reject(error);
      }
      if (s.state !== 'interactive') {
        return P.reject(
          new DOMException(
            'No show() or retry() in progress, so nothing to abort.',
            'InvalidStateError',
          ),
        );
      }
      const accept = s.accept;
      s.stop?.();
      s.state = 'closed';
      s.accept = null;
      if (showing === this) showing = null;
      accept?.reject(
        new DOMException('The request was aborted.', 'AbortError'),
      );
      return P.resolve(undefined);
    }
    /** `canMakePayment()` (3.5): no method is supported here but a payment
     *  the host confirms. */
    canMakePayment(): Any {
      let s: Any;
      try {
        s = slot(this);
      } catch (error) {
        return P.reject(error);
      }
      if (!D.active()) {
        return P.reject(
          new DOMException(
            'The document is not fully active.',
            'InvalidStateError',
          ),
        );
      }
      if (s.state !== 'created') {
        return P.reject(
          new DOMException(
            'Cannot query payment request.',
            'InvalidStateError',
          ),
        );
      }
      lookFor(s);
      return P.resolve(!!s.spc && D.call('payment', 'confirms') === true);
    }
  }
  for (const type of [
    'shippingaddresschange',
    'shippingoptionchange',
    'paymentmethodchange',
  ]) {
    D.handlerProperty(PaymentRequest.prototype, type);
  }

  let makingResponse = false;
  class PaymentResponse extends EventTarget {
    constructor() {
      if (!makingResponse) throw new TypeError('Illegal constructor');
      super();
    }
    toJSON(): Any {
      const s = slot(this);
      return { ...s.members };
    }
    get requestId(): string {
      return slot(this).members.requestId;
    }
    get methodName(): string {
      return slot(this).members.methodName;
    }
    get details(): Any {
      return slot(this).members.details;
    }
    get shippingAddress(): null {
      return slot(this).members.shippingAddress;
    }
    get shippingOption(): string | null {
      return slot(this).members.shippingOption;
    }
    get payerName(): string | null {
      return slot(this).members.payerName;
    }
    get payerEmail(): string | null {
      return slot(this).members.payerEmail;
    }
    get payerPhone(): string | null {
      return slot(this).members.payerPhone;
    }
    /** `complete()` (Payment Request, 14.2): the page has done with it. */
    complete(): Any {
      const result = arguments[0];
      return ended(this, () => {
        const said = result === undefined ? 'unknown' : domString(result);
        if (!['fail', 'success', 'unknown'].includes(said)) {
          throw new TypeError(
            `Failed to execute 'complete' on 'PaymentResponse': The provided value '${said}' is not a valid enum value of type PaymentComplete.`,
          );
        }
      });
    }
    /** `retry()` (14.3): a confirmation is made once, so there is nothing to
     *  ask the user again. */
    retry(): Any {
      return ended(this, () => {
        throw new DOMException(
          'The payment cannot be tried again.',
          'AbortError',
        );
      });
    }
  }
  /** What ends a response, which is done once. */
  const ended = (self: Any, end: () => void): Any => {
    try {
      const s = slot(self);
      if (s.complete) {
        throw new DOMException(
          'The response is already completed.',
          'InvalidStateError',
        );
      }
      try {
        end();
      } catch (error) {
        s.complete = !(error instanceof TypeError);
        throw error;
      }
      s.complete = true;
      return P.resolve(undefined);
    } catch (error) {
      return P.reject(error);
    }
  };
  const respond = (members: Any): Any => {
    makingResponse = true;
    try {
      const response = new (PaymentResponse as Any)();
      slots.set(response, { members, complete: false });
      return response;
    } finally {
      makingResponse = false;
    }
  };
  D.handlerProperty(PaymentResponse.prototype, 'payerdetailchange');

  class PaymentRequestUpdateEvent extends Event {
    // a rest parameter keeps the constructor's length 1, as `optional` has it
    constructor(type: Any, ...rest: Any[]) {
      const init = rest[0];
      if (!arguments.length) {
        throw new TypeError(
          "Failed to construct 'PaymentRequestUpdateEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
    }
    /** `updateWith()` (Payment Request, 14.1): no event a page can be
     *  handed here is one the user agent dispatched, and an untrusted one
     *  is refused first. */
    updateWith(detailsPromise?: Any): void {
      if (!(this instanceof PaymentRequestUpdateEvent)) {
        throw new TypeError('Illegal invocation');
      }
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'updateWith' on 'PaymentRequestUpdateEvent': 1 argument required, but only 0 present.",
        );
      }
      void detailsPromise;
      throw new DOMException(
        'Cannot update details: the event is not trusted or not being dispatched.',
        'InvalidStateError',
      );
    }
  }
  class PaymentMethodChangeEvent extends PaymentRequestUpdateEvent {
    constructor(type: Any, ...rest: Any[]) {
      const init = rest[0];
      if (!arguments.length) {
        throw new TypeError(
          "Failed to construct 'PaymentMethodChangeEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
      const d = dict(init, 'PaymentMethodChangeEventInit', '');
      const details =
        d.methodDetails === undefined || d.methodDetails === null
          ? null
          : object(d.methodDetails, 'methodDetails', '');
      const name = d.methodName === undefined ? '' : domString(d.methodName);
      slots.set(this, { methodName: name, methodDetails: details });
    }
    get methodName(): string {
      return slot(this).methodName;
    }
    get methodDetails(): Any {
      return slot(this).methodDetails;
    }
  }

  const exposed = new Map<string, Any>([
    ['PaymentRequest', PaymentRequest],
    ['PaymentResponse', PaymentResponse],
    ['PaymentRequestUpdateEvent', PaymentRequestUpdateEvent],
    ['PaymentMethodChangeEvent', PaymentMethodChangeEvent],
  ]);
  for (const Kind of exposed.values()) {
    D.idlAttributes(Kind);
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    for (const key of Object.getOwnPropertyNames(Kind.prototype)) {
      if (key === 'constructor' || key.startsWith('_')) continue;
      const d = Object.getOwnPropertyDescriptor(Kind.prototype, key)!;
      Object.defineProperty(Kind.prototype, key, { ...d, enumerable: true });
    }
  }
  return {
    names: [...exposed.keys()],
    interfaces(worker: boolean, secure: boolean): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      if (worker || !secure) return out;
      for (const [name, Kind] of exposed) out[name] = Kind;
      return out;
    },
  };
}
