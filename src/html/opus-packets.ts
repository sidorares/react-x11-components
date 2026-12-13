// Opus packets taken apart and put together (RFC 6716, 3.2): what a page's
// `AudioEncoder` makes of a frame duration libopus does not code, a multiple
// of one it does, coded a frame at a time and handed over as one packet of
// all of them, as Chromium's repacketizer hands it.

/** A packet's TOC byte and its frames, or null for bytes that are no Opus
 *  packet. */
export function opusFrames(
  packet: Uint8Array,
): { toc: number; frames: Uint8Array[] } | null {
  if (!packet.byteLength) return null;
  const toc = packet[0];
  let at = 1;
  /** A frame's length as RFC 6716, 3.2.1 codes one: a byte, or two. */
  const length = (): number | null => {
    if (at >= packet.byteLength) return null;
    const first = packet[at++];
    if (first < 252) return first;
    if (at >= packet.byteLength) return null;
    return first + 4 * packet[at++];
  };
  const code = toc & 3;
  if (code === 0) return { toc, frames: [packet.subarray(1)] };
  if (code === 1) {
    const rest = packet.byteLength - 1;
    if (rest % 2) return null;
    return {
      toc,
      frames: [packet.subarray(1, 1 + rest / 2), packet.subarray(1 + rest / 2)],
    };
  }
  if (code === 2) {
    const first = length();
    if (first === null || at + first > packet.byteLength) return null;
    return {
      toc,
      frames: [packet.subarray(at, at + first), packet.subarray(at + first)],
    };
  }
  if (at >= packet.byteLength) return null;
  const header = packet[at++];
  const vbr = (header & 0x80) !== 0;
  const padded = (header & 0x40) !== 0;
  const count = header & 0x3f;
  if (!count) return null;
  let padding = 0;
  if (padded) {
    for (;;) {
      if (at >= packet.byteLength) return null;
      const p = packet[at++];
      padding += p === 255 ? 254 : p;
      if (p !== 255) break;
    }
  }
  const end = packet.byteLength - padding;
  const sizes: number[] = [];
  if (vbr) {
    for (let i = 0; i < count - 1; i++) {
      const size = length();
      if (size === null) return null;
      sizes.push(size);
    }
    const used = sizes.reduce((a, b) => a + b, 0);
    if (at + used > end) return null;
    sizes.push(end - at - used);
  } else {
    const each = (end - at) / count;
    if (!Number.isInteger(each) || each < 0) return null;
    for (let i = 0; i < count; i++) sizes.push(each);
  }
  const frames: Uint8Array[] = [];
  for (const size of sizes) {
    frames.push(packet.subarray(at, at + size));
    at += size;
  }
  return { toc, frames };
}

/** Packets of one configuration made one packet of all their frames, of
 *  code 3 and of variable size; null where they differ in their mode,
 *  bandwidth, frame size or channels, or hold more than 48 frames. */
export function opusJoin(packets: Uint8Array[]): Uint8Array | null {
  if (packets.length === 1) return packets[0];
  let toc = -1;
  const frames: Uint8Array[] = [];
  for (const packet of packets) {
    const parsed = opusFrames(packet);
    if (!parsed) return null;
    const config = parsed.toc & 0xfc;
    if (toc >= 0 && config !== toc) return null;
    toc = config;
    frames.push(...parsed.frames);
  }
  if (!frames.length || frames.length > 48) return null;
  const head: number[] = [toc | 3, 0x80 | frames.length];
  for (let i = 0; i < frames.length - 1; i++) {
    const size = frames[i].byteLength;
    if (size < 252) head.push(size);
    else {
      const low = 252 + (size & 3);
      head.push(low, (size - low) >> 2);
    }
  }
  const total = frames.reduce((n, f) => n + f.byteLength, head.length);
  const out = new Uint8Array(total);
  out.set(head);
  let at = head.length;
  for (const frame of frames) {
    out.set(frame, at);
    at += frame.byteLength;
  }
  return out;
}
