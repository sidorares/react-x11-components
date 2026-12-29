// What a page's Payment Request asks of the host: the seam
// (`HtmlDevices.payments`) and its two halves, Secure Payment Confirmation
// and Payment Method Manifest.
//
// Nothing here moves money, and nothing here is a default. With no seam no
// payment method is supported, no manifest is asked for and no signature is
// made (`scripts/payment.ts`). A host that hands `confirm` shows its user a
// transaction and says what they chose. What a page gets of an acceptance is
// a WebAuthn assertion over what was shown, made by an authenticator the
// host attached (`HtmlDevices.authenticators`), which the page's bank or
// network may take as the user's word: it charges nothing by itself. A host
// that hands `apps` is told of the web payment apps a method names, which are
// looked for by asking the method's own server, and that is all: no app is
// installed or opened.
//
// The client data a confirmation signs is made here and not in the page's
// realm, as a WebAuthn ceremony's is: what is signed has to be what the
// user was shown, whatever a page's script did to its realm.

import { parseLinks } from './link-header.js';
import {
  base64url,
  fromBase64url,
  getAssertion,
  makeCredential,
  makeSigningKey,
} from './webauthn.js';
import type {
  CeremonyOutcome,
  CredentialCreationRequest,
  MadeAssertion,
  MadeCredential,
  SigningKey,
  VirtualAuthenticator,
} from './webauthn.js';

declare const URL: new (
  url: string,
  base?: string,
) => {
  href: string;
  protocol: string;
  origin: string;
  username: string;
  password: string;
  pathname: string;
  search: string;
  hash: string;
};
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/** A picture a page names for its user, its bytes as they were fetched, which
 *  have been decoded once. */
export interface HtmlPaymentPicture {
  url: string;
  bytes: Uint8Array;
}

/** A transaction a page asks its user to confirm (Secure Payment
 *  Confirmation), as a host is to show it. */
export interface HtmlPaymentTransaction {
  /** The origin of the page that asks, and of the page at the top. */
  origin: string;
  topOrigin: string;
  /** Whose credential would sign: the bank's or the network's domain. */
  rpId: string;
  /** Who is paid: a name, an https origin, or both, as the page says. */
  payeeName: string | null;
  payeeOrigin: string | null;
  total: { currency: string; value: string };
  /** The card or account, its icon null where it could not be had and the
   *  page let that be. */
  instrument: {
    displayName: string;
    details: string | null;
    icon: HtmlPaymentPicture | null;
  };
  /** The networks' and issuers' logos, each null where it could not be
   *  had. */
  logos: { label: string; picture: HtmlPaymentPicture | null }[];
  /** Whether an authenticator attached holds one of the credentials. Where
   *  none does there is nothing to sign with, which only the user is told:
   *  the page must not be able to tell it from a refusal. */
  credential: boolean;
  /** Whether the page wants its user offered a way to opt out. */
  optOut: boolean;
}

/** What the user chose: to confirm it, to be verified some other way, to opt
 *  out, or neither. */
export type HtmlPaymentAnswer = 'accept' | 'another-way' | 'opt-out' | 'cancel';

/** A web payment app a payment method names (Payment Method Manifest): its
 *  web app manifest, parsed and not vouched for. */
export interface HtmlPaymentApp {
  url: string;
  manifest: Readonly<Record<string, unknown>>;
}

export interface HtmlPayments {
  /**
   * Show a transaction and answer what the user chose of it. `signal` aborts
   * where the page takes it back or goes. Absent,
   * `secure-payment-confirmation` is a method that is not supported.
   */
  confirm?(
    transaction: HtmlPaymentTransaction,
    signal: AbortSignalShape,
  ): Promise<HtmlPaymentAnswer>;
  /**
   * Be told the web payment apps an https payment method names, once a
   * request asked of it. They are looked for only where this is handed: the
   * method's server hears of it.
   */
  apps?(method: string, apps: readonly HtmlPaymentApp[]): void;
}

export interface AbortSignalShape {
  readonly aborted: boolean;
}

// --- Payment Method Manifest ----------------------------------------------------

/** One request of the search: null where it failed, was redirected where it
 *  may not be, or a policy refused it. */
export type ManifestFetch = (
  url: string,
  method: 'HEAD' | 'GET',
  options: {
    referrer?: string;
    /** The redirects it may take, each within the site it starts at. */
    redirects: number;
  },
) => Promise<{
  url: string;
  status: number;
  headers: readonly [string, string][];
  body: string;
} | null>;

const parsed = (url: string, base?: string) => {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
};
const record = (text: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/** The https URLs of a manifest's `default_applications`, each once; null
 *  where the manifest is not valid (Payment Method Manifest, "validate and
 *  parse"), which takes all of it. */
export function defaultApplications(
  text: string,
  base: string,
): string[] | null {
  const manifest = record(text);
  if (!manifest) return null;
  const apps: string[] = [];
  if (manifest.default_applications !== undefined) {
    if (!Array.isArray(manifest.default_applications)) return null;
    for (const app of manifest.default_applications) {
      const url = typeof app === 'string' ? parsed(app, base) : null;
      if (url?.protocol !== 'https:') return null;
      if (!apps.includes(url.href)) apps.push(url.href);
    }
  }
  if (manifest.supported_origins !== undefined) {
    const origins = manifest.supported_origins;
    if (!Array.isArray(origins) || !origins.length) return null;
    for (const origin of origins) {
      const url = typeof origin === 'string' ? parsed(origin) : null;
      if (
        url?.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      ) {
        return null;
      }
    }
  }
  return apps;
}

/** The web payment apps a method names (Payment Method Manifest): its
 *  identifier asked where its manifest is, the manifest, and each web app
 *  manifest that names. None where any step fails. */
export async function paymentApps(
  method: string,
  fetch: ManifestFetch,
): Promise<HtmlPaymentApp[]> {
  const head = await fetch(method, 'HEAD', { redirects: 3 });
  if (!head || (head.status !== 200 && head.status !== 204)) return [];
  const link = head.headers
    .filter(([name]) => name.toLowerCase() === 'link')
    .flatMap(([, value]) => parseLinks(value))
    .find((l) =>
      (l.params.rel ?? '')
        .toLowerCase()
        .split(/\s+/)
        .includes('payment-method-manifest'),
    );
  const at = link && parsed(link.href, head.url);
  if (!at || at.protocol !== 'https:') return [];
  const got = await fetch(at.href, 'GET', { redirects: 0, referrer: head.url });
  if (got?.status !== 200) return [];
  const found: HtmlPaymentApp[] = [];
  for (const url of defaultApplications(got.body, got.url) ?? []) {
    const app = await fetch(url, 'GET', { redirects: 0, referrer: got.url });
    const manifest = app?.status === 200 ? record(app.body) : null;
    if (manifest) found.push({ url, manifest });
  }
  return found;
}

// --- Secure Payment Confirmation ----------------------------------------------------

/** ES256, the one algorithm a browser bound key here is of. */
const ES256 = -7;

/** The credentials made for payments, by the authenticator that holds each
 *  and its id: one of these may sign for a page of another domain than its
 *  own (SPC, 5), which no other credential does. With each the key bound to
 *  this process beside it, where there is one. */
const paying = new WeakMap<
  VirtualAuthenticator,
  Map<string, SigningKey | null>
>();

const takesES256 = (algorithms: readonly number[]): boolean =>
  !algorithms.length || algorithms.includes(ES256);

/**
 * `makeCredential` with the `payment` extension (SPC, 5): the credential is
 * marked one that pays, and a browser bound key is made with it where the
 * page takes one, its public key in the client data and its signature over
 * that in the extension's output.
 */
export async function makePaymentCredential(
  authenticators: readonly VirtualAuthenticator[],
  request: CredentialCreationRequest,
  algorithms: readonly number[],
): Promise<CeremonyOutcome<MadeCredential & { clientDataJSON?: Uint8Array }>> {
  const bound = takesES256(algorithms) ? await makeSigningKey() : null;
  let { clientDataJSON } = request;
  if (bound) {
    const text = new TextDecoder().decode(clientDataJSON);
    clientDataJSON = new TextEncoder().encode(
      `${text.slice(0, -1)},"payment":{"browserBoundPublicKey":${JSON.stringify(base64url(bound.cose))}}}`,
    );
  }
  const outcome = await makeCredential(authenticators, {
    ...request,
    clientDataJSON,
  });
  if (!('result' in outcome)) return outcome;
  const made = outcome.result;
  const holder = authenticators.find((a) =>
    a.holdsAny(request.rpId, [made.rawId]),
  );
  if (holder) {
    const held = paying.get(holder) ?? new Map<string, SigningKey | null>();
    paying.set(holder, held.set(base64url(made.rawId), bound));
  }
  const extensions = { ...made.extensions };
  if (bound) {
    extensions.payment = {
      browserBoundSignature: { signature: await bound.sign(clientDataJSON) },
    };
  }
  return { result: { ...made, clientDataJSON, extensions } };
}

/** What a page's `show()` of `secure-payment-confirmation` asks, as its realm
 *  sends it: bytes as base64url. */
export interface ConfirmationRequest {
  challenge: string;
  credentialIds: string[];
  rpId: string;
  payeeName: string | null;
  payeeOrigin: string | null;
  total: { currency: string; value: string };
  instrument: {
    displayName: string;
    details: string | null;
    icon: string;
    iconMustBeShown: boolean;
  };
  logos: { url: string; label: string }[] | null;
  algorithms: number[];
  showOptOut: boolean;
}

/** Where the page that asks is, as the host knows it. */
export interface ConfirmationPlace {
  origin: string;
  host: string;
  sameOrigin: boolean;
  topOrigin: string;
}

const refuse = (error: string, message: string) => ({ error, message });

/**
 * A transaction confirmed (SPC, 4 and 6): its pictures fetched, the user
 * asked, and, where they accept, an assertion of one of the credentials over
 * client data that says what they were shown.
 */
export async function confirmPayment(
  confirm: NonNullable<HtmlPayments['confirm']>,
  authenticators: readonly VirtualAuthenticator[],
  ask: ConfirmationRequest,
  place: ConfirmationPlace,
  /** A picture's bytes, null where it cannot be had or does not decode. */
  picture: (url: string) => Promise<Uint8Array | null>,
  signal: AbortSignalShape,
): Promise<CeremonyOutcome<MadeAssertion & { clientDataJSON: Uint8Array }>> {
  const take = async (url: string): Promise<HtmlPaymentPicture | null> => {
    const bytes = await picture(url);
    return bytes && { url, bytes };
  };
  const [icon, ...logos] = await Promise.all([
    take(ask.instrument.icon),
    ...(ask.logos ?? []).map((l) => take(l.url)),
  ]);
  if (!icon && ask.instrument.iconMustBeShown) {
    return refuse(
      'NotSupportedError',
      "The payment instrument's icon could not be shown.",
    );
  }
  const ids = ask.credentialIds
    .map((id) => fromBase64url(id))
    .filter((id) => id !== null);
  let holder: VirtualAuthenticator | null = null;
  let id: Uint8Array | null = null;
  for (const a of authenticators) {
    if (!a.canVerifyUser) continue;
    const held = a
      .candidates(ask.rpId, ids)
      .find(
        (c) =>
          ask.rpId === place.host ||
          paying.get(a)?.has(base64url(c.credentialId)),
      );
    if (!held) continue;
    holder = a;
    id = held.credentialId;
    break;
  }
  const details = ask.instrument.details;
  const answer = await confirm(
    {
      origin: place.origin,
      topOrigin: place.topOrigin,
      rpId: ask.rpId,
      payeeName: ask.payeeName,
      payeeOrigin: ask.payeeOrigin,
      total: { ...ask.total },
      instrument: { displayName: ask.instrument.displayName, details, icon },
      logos: (ask.logos ?? []).map((l, i) => ({
        label: l.label,
        picture: logos[i],
      })),
      credential: holder !== null,
      optOut: ask.showOptOut,
    },
    signal,
  );
  if (signal.aborted) return refuse('AbortError', 'The request was aborted.');
  if (answer === 'opt-out' && ask.showOptOut) {
    return refuse('OptOutError', 'The user opted out.');
  }
  // confirmed with nothing to sign with, and verified some other way, are one
  // answer to the page
  if (answer === 'another-way' || (answer === 'accept' && !holder)) {
    return refuse('NotAllowedError', 'The payment was not authenticated.');
  }
  if (answer !== 'accept' || !holder || !id) {
    return refuse('AbortError', 'The user cancelled the payment.');
  }
  // the credential's bound key, or a new one where this process has none
  // of its: what a relying party takes for a device it has not seen
  const held = paying.get(holder);
  const key = base64url(id);
  let bound = held?.get(key) ?? null;
  if (!takesES256(ask.algorithms)) bound = null;
  else if (!bound) {
    bound = await makeSigningKey();
    if (held?.has(key)) held.set(key, bound);
  }
  const payment: Record<string, unknown> = {
    rpId: ask.rpId,
    topOrigin: place.topOrigin,
  };
  if (ask.payeeName !== null) payment.payeeName = ask.payeeName;
  if (ask.payeeOrigin !== null) payment.payeeOrigin = ask.payeeOrigin;
  if (ask.logos) {
    payment.paymentEntitiesLogos = ask.logos.map((l, i) => ({
      url: logos[i] ? l.url : '',
      label: l.label,
    }));
  }
  payment.total = { value: ask.total.value, currency: ask.total.currency };
  payment.instrument = {
    icon: icon ? icon.url : '',
    displayName: ask.instrument.displayName,
    ...(details === null ? {} : { details }),
  };
  if (bound) payment.browserBoundPublicKey = base64url(bound.cose);
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: 'payment.get',
      challenge: ask.challenge,
      origin: place.origin,
      crossOrigin: !place.sameOrigin,
      ...(place.sameOrigin ? {} : { topOrigin: place.topOrigin }),
      payment,
    }),
  );
  const outcome = await getAssertion([holder], {
    rpId: ask.rpId,
    clientDataJSON,
    allow: [id],
    userVerification: 'required',
    extensions: {},
  });
  if (!('result' in outcome)) return outcome;
  const extensions = { ...outcome.result.extensions };
  if (bound) {
    extensions.payment = {
      browserBoundSignature: { signature: await bound.sign(clientDataJSON) },
    };
  }
  return { result: { ...outcome.result, clientDataJSON, extensions } };
}
