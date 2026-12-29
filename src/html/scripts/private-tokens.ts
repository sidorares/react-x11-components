// The Private State Token API (WICG, `trust-token-api`) as a browser has it
// whose user turned it off: `document.hasPrivateToken()` and
// `hasRedemptionRecord()`, a request's `privateToken` and
// `XMLHttpRequest.setPrivateToken()`.
//
// **This function is source text**, as `installDom` is (`dom.ts`).
//
// No issuer's token is ever kept, so none is had, and a request that would
// ask for one or redeem one is `NotAllowedError`, as Chrome's is with the
// setting off: nothing is told to an issuer. One that would send a record it
// redeemed goes with none, as it does wherever there is no record.

export interface PrivateTokenDeps {
  DOMException: unknown;
  URL: unknown;
  /** Whether a document is fully active. */
  active(doc: unknown): boolean;
  isDocument(value: unknown): boolean;
}

export interface PrivateTokenInternals {
  /** A `PrivateToken` dictionary's operation, or a `TypeError`. */
  convert(value: unknown, on: string): string;
  /** What a request with an operation is refused with, or null where it
   *  goes on. */
  refusal(operation: string): unknown;
  /** `Document`'s two operations. */
  operations: Record<string, unknown>;
}

export function installPrivateTokens(
  deps: PrivateTokenDeps,
): PrivateTokenInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const DOMException: Any = D.DOMException;

  /** An issuer's URL: HTTP's, and potentially trustworthy. */
  const isIssuer = (text: string): boolean => {
    let url: Any;
    try {
      url = new D.URL(text);
    } catch {
      return false;
    }
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/.test(
          url.hostname,
        ))
    );
  };
  const member = (
    value: Any,
    values: readonly string[],
    type: string,
    on: string,
  ): string => {
    if (value === undefined) {
      throw new TypeError(
        `${on}: Failed to read the 'privateToken' dictionary: Required member of type ${type} is undefined.`,
      );
    }
    const text = `${value}`;
    if (!values.includes(text)) {
      throw new TypeError(
        `${on}: The provided value '${text}' is not a valid enum value of type ${type}.`,
      );
    }
    return text;
  };

  /** `Document.hasPrivateToken()` and `hasRedemptionRecord()`: there is
   *  none. */
  const has = (name: string): Any => {
    const on = `Failed to execute '${name}' on 'Document'`;
    const operation = {
      [name](this: Any, ...args: Any[]): Any {
        return new Promise((ok) => {
          if (!D.isDocument(this)) throw new TypeError('Illegal invocation');
          if (!args.length) {
            throw new TypeError(
              `${on}: 1 argument required, but only 0 present.`,
            );
          }
          const issuer = `${args[0]}`;
          if (!D.active(this)) {
            throw new DOMException(
              `${on}: The document is not fully active.`,
              'InvalidStateError',
            );
          }
          if (!isIssuer(issuer)) {
            throw new TypeError(
              `${on}: The issuer must be a potentially trustworthy HTTP(S) URL.`,
            );
          }
          ok(false);
        });
      },
    }[name];
    Object.defineProperty(operation, 'length', { value: 1 });
    return operation;
  };

  return {
    convert(value: Any, on: string): string {
      if (
        value === null ||
        (typeof value !== 'object' && typeof value !== 'function')
      ) {
        throw new TypeError(
          `${on}: The provided value is not of type 'PrivateToken'.`,
        );
      }
      const { issuers, operation, refreshPolicy, version } = value;
      let list: string[] | null = null;
      if (issuers !== undefined) {
        if (
          issuers === null ||
          typeof issuers !== 'object' ||
          typeof issuers[Symbol.iterator] !== 'function'
        ) {
          throw new TypeError(`${on}: The issuers are not a sequence.`);
        }
        list = [];
        for (const issuer of issuers) list.push(`${issuer}`);
      }
      const asked = member(
        operation,
        ['token-request', 'send-redemption-record', 'token-redemption'],
        'OperationType',
        on,
      );
      if (refreshPolicy !== undefined) {
        member(refreshPolicy, ['none', 'refresh'], 'RefreshPolicy', on);
      }
      member(version, ['1'], 'TokenVersion', on);
      if (asked === 'send-redemption-record' && !list?.length) {
        throw new TypeError(
          `${on}: privateToken: operation type 'send-redemption-record' requires that the 'issuers' member be present and contain at least one URL.`,
        );
      }
      if (list?.some((issuer) => !isIssuer(issuer))) {
        throw new TypeError(
          `${on}: privateToken: operation type '${asked}' requires that the 'issuers' members be potentially trustworthy HTTP(S) URLs.`,
        );
      }
      return asked;
    },
    refusal: (operation: string) =>
      operation === 'token-request' || operation === 'token-redemption'
        ? new DOMException(
            'Private State Token operations are turned off.',
            'NotAllowedError',
          )
        : null,
    operations: {
      hasPrivateToken: has('hasPrivateToken'),
      hasRedemptionRecord: has('hasRedemptionRecord'),
    },
  };
}
