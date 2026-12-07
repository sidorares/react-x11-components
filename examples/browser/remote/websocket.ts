// The WebSocket the remote debugging endpoints speak (RFC 6455): text
// frames, which is all the Chrome DevTools Protocol sends, both ends of it.
//
// Written out rather than a dependency: the protocol's half a browser needs
// is a handshake and a frame reader of some sixty lines, and the runtime's
// own `WebSocket` is a client only, and on Node 22 and later only. The
// browser's endpoint is a server to a debugging client and a client of each
// tab's, so it is both here.
import { createHash, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** The opcodes a frame carries. */
const TEXT = 0x1;
const BINARY = 0x2;
const CLOSE = 0x8;
const PING = 0x9;
const PONG = 0xa;

/** The largest message a debugging client may send: a screenshot is what
 *  the other way carries, and no command is near this. */
const MOST_MESSAGE = 256 * 1024 * 1024;

/** One end of a socket, speaking text messages. */
export class WebSocketConnection {
  private _buffer: Buffer = Buffer.alloc(0);
  private _fragments: Buffer[] = [];
  private _closed = false;
  private readonly _messages = new Set<(text: string) => void>();
  private readonly _closes = new Set<() => void>();

  constructor(
    private readonly _socket: Duplex,
    /** Whether this end masks what it sends: a client's does. */
    private readonly _masks: boolean,
    head?: Buffer,
  ) {
    _socket.on('data', (chunk: Buffer) => this._read(chunk));
    _socket.on('close', () => this._end());
    _socket.on('error', () => this._end());
    if (head?.length) this._read(head);
  }

  get closed(): boolean {
    return this._closed;
  }

  onMessage(fn: (text: string) => void): () => void {
    this._messages.add(fn);
    return () => this._messages.delete(fn);
  }

  onClose(fn: () => void): () => void {
    if (this._closed) queueMicrotask(fn);
    else this._closes.add(fn);
    return () => this._closes.delete(fn);
  }

  send(text: string): void {
    if (this._closed) return;
    this._write(TEXT, Buffer.from(text, 'utf8'));
  }

  close(): void {
    if (this._closed) return;
    this._write(CLOSE, Buffer.from([0x03, 0xe8]));
    this._socket.end();
    this._end();
  }

  private _end(): void {
    if (this._closed) return;
    this._closed = true;
    for (const fn of this._closes) fn();
    this._closes.clear();
  }

  private _write(opcode: number, payload: Buffer): void {
    const length = payload.length;
    const head: number[] = [0x80 | opcode];
    const mask = this._masks ? 0x80 : 0;
    if (length < 126) head.push(mask | length);
    else if (length < 65536) head.push(mask | 126, length >> 8, length & 255);
    else {
      head.push(mask | 127, 0, 0, 0, 0);
      head.push(
        (length >>> 24) & 255,
        (length >>> 16) & 255,
        (length >>> 8) & 255,
        length & 255,
      );
    }
    let body = payload;
    if (this._masks) {
      const key = randomBytes(4);
      head.push(...key);
      body = Buffer.alloc(length);
      for (let i = 0; i < length; i++) body[i] = payload[i] ^ key[i & 3];
    }
    this._socket.write(Buffer.concat([Buffer.from(head), body]));
  }

  private _read(chunk: Buffer): void {
    this._buffer = this._buffer.length
      ? Buffer.concat([this._buffer, chunk])
      : chunk;
    for (;;) {
      const b = this._buffer;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let length = b[1] & 0x7f;
      let at = 2;
      if (length === 126) {
        if (b.length < 4) return;
        length = b.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (b.length < 10) return;
        length = b.readUInt32BE(2) * 2 ** 32 + b.readUInt32BE(6);
        at = 10;
      }
      if (length > MOST_MESSAGE) {
        this._socket.destroy();
        this._end();
        return;
      }
      const key = masked ? b.subarray(at, at + 4) : null;
      if (masked) at += 4;
      if (b.length < at + length) return;
      let payload = Buffer.from(b.subarray(at, at + length));
      this._buffer = b.subarray(at + length);
      if (key) for (let i = 0; i < length; i++) payload[i] ^= key[i & 3];
      if (opcode === CLOSE) {
        this.close();
        return;
      }
      if (opcode === PING) {
        this._write(PONG, payload);
        continue;
      }
      if (opcode === PONG) continue;
      if (opcode === TEXT || opcode === BINARY || opcode === 0) {
        this._fragments.push(payload);
        if (!fin) continue;
        payload = Buffer.concat(this._fragments);
        this._fragments = [];
        const text = payload.toString('utf8');
        for (const fn of this._messages) fn(text);
      }
    }
  }
}

/**
 * Take an HTTP upgrade as a WebSocket: the handshake answered, and the
 * socket a connection from then on. Null, and the socket ended, where the
 * request is no WebSocket's.
 */
export function acceptWebSocket(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): WebSocketConnection | null {
  const key = request.headers['sec-websocket-key'];
  if (
    typeof key !== 'string' ||
    String(request.headers.upgrade).toLowerCase() !== 'websocket'
  ) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const accept = createHash('sha1')
    .update(key + GUID)
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  (socket as Socket).setNoDelay?.(true);
  return new WebSocketConnection(socket, false, head);
}

/** Open a WebSocket to `ws://host:port/path`, a client's end of it. */
export function connectWebSocket(url: string): Promise<WebSocketConnection> {
  const { hostname, port, pathname, search } = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port) || 80, hostname);
    const key = randomBytes(16).toString('base64');
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onData);
      const status = head.subarray(0, head.indexOf('\r\n')).toString();
      if (!/^HTTP\/1\.1 101\b/.test(status)) {
        socket.destroy();
        reject(new Error(`WebSocket handshake refused: ${status}`));
        return;
      }
      socket.setNoDelay(true);
      resolve(new WebSocketConnection(socket, true, head.subarray(end + 4)));
    };
    socket.on('data', onData);
    socket.once('error', reject);
    socket.once('connect', () =>
      socket.write(
        `GET ${pathname}${search} HTTP/1.1\r\n` +
          `Host: ${hostname}:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\n` +
          'Sec-WebSocket-Version: 13\r\n\r\n',
      ),
    );
  });
}
