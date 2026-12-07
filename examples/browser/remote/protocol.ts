// What both ends of the browser's remote debugging share: the shape of a
// Chrome DevTools Protocol message and its errors, and the names the
// browser goes by.

/** The protocol version `/json/version` and `Browser.getVersion` say. */
export const PROTOCOL_VERSION = '1.3';

/** What the browser calls itself to a client. */
export const PRODUCT = 'ReactX11Browser/0.9';

/** A command a client sent. */
export interface Command {
  id: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

/** The JSON-RPC errors the protocol answers with. */
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const SERVER_ERROR = -32000;

/** A command that failed, with the code a client reads. */
export class CdpError extends Error {
  constructor(
    message: string,
    readonly code = SERVER_ERROR,
  ) {
    super(message);
  }
}

/** A command's parameters, read loosely: what a client left out is
 *  `undefined`, and nothing here trusts its types. */
export type Params = Record<string, unknown>;

export const str = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : undefined;
export const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Monotonic seconds, as the protocol's `MonotonicTime` is. */
export const monotonic = (): number => performance.now() / 1000;
