// What a page's `VideoEncoder` hands libvpx: the visible rect of a frame of
// any of WebCodecs' pixel formats, scaled to the size the encoder was
// configured at, as 8-bit I420 with its planes packed one after another.
//
// RGB is converted with BT.601's matrix at limited range, which is what the
// encoder's `decoderConfig` says it was coded in (`smpte170m`), so a decoder
// handed that config draws the colours the page drew; YUV keeps its own
// numbers, at 8 bits. Scaling is bilinear, between sample centres.

/** A frame's resource as the realm hands it over. */
export interface EncoderPictureSource {
  format: string;
  width: number;
  height: number;
  layout: { offset: number; stride: number }[];
  visible: { x: number; y: number; width: number; height: number };
}

/** How a format's samples sit: its chroma subsampling, the bytes a sample
 *  takes, and the bits it has. */
interface Shape {
  sx: number;
  sy: number;
  bytes: number;
  depth: number;
  interleaved: boolean;
}

const YUV = /^I4(20|22|44)A?(P1[02])?$/;

function shapeOf(format: string): Shape | null {
  const m = YUV.exec(format);
  if (m) {
    const depth = m[2] ? Number(m[2].slice(1)) : 8;
    return {
      sx: m[1] === '44' ? 1 : 2,
      sy: m[1] === '20' ? 2 : 1,
      bytes: depth > 8 ? 2 : 1,
      depth,
      interleaved: false,
    };
  }
  if (format === 'NV12') {
    return { sx: 2, sy: 2, bytes: 1, depth: 8, interleaved: true };
  }
  return null;
}

/** A plane read as samples of 8 bits, at whole coordinates within it. */
type Reader = (x: number, y: number) => number;

/** Samples of a plane, scaled from a rect of it to a size, bilinearly. */
function scalePlane(
  read: Reader,
  from: { x: number; y: number; width: number; height: number },
  out: Uint8Array,
  at: number,
  width: number,
  height: number,
): void {
  const fx = from.width / width;
  const fy = from.height / height;
  const right = from.x + from.width - 1;
  const bottom = from.y + from.height - 1;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(
      bottom,
      Math.max(from.y, from.y + (y + 0.5) * fy - 0.5),
    );
    const y0 = Math.floor(sy);
    const y1 = Math.min(bottom, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(
        right,
        Math.max(from.x, from.x + (x + 0.5) * fx - 0.5),
      );
      const x0 = Math.floor(sx);
      const x1 = Math.min(right, x0 + 1);
      const wx = sx - x0;
      const top = read(x0, y0) * (1 - wx) + read(x1, y0) * wx;
      const low = read(x0, y1) * (1 - wx) + read(x1, y1) * wx;
      out[at + y * width + x] = Math.round(top * (1 - wy) + low * wy);
    }
  }
}

/** The picture libvpx is handed for a frame, or null for a format nothing
 *  here reads. */
export function encoderPicture(
  source: EncoderPictureSource,
  data: Uint8Array,
  width: number,
  height: number,
): Uint8Array | null {
  const cw = (width + 1) >> 1;
  const ch = (height + 1) >> 1;
  const out = new Uint8Array(width * height + 2 * cw * ch);
  const v = {
    x: Math.max(0, Math.floor(source.visible.x)),
    y: Math.max(0, Math.floor(source.visible.y)),
    width: Math.max(1, Math.round(source.visible.width)),
    height: Math.max(1, Math.round(source.visible.height)),
  };
  const layout = source.layout;
  const shape = shapeOf(source.format);
  if (shape) {
    const shift = shape.depth - 8;
    const reader =
      (plane: number, step: number, pick: number): Reader =>
      (x, y) => {
        const l = layout[plane];
        const at = l.offset + y * l.stride + (x * step + pick) * shape.bytes;
        if (shape.bytes === 1) return data[at] ?? 0;
        return ((data[at] ?? 0) | ((data[at + 1] ?? 0) << 8)) >> shift;
      };
    scalePlane(reader(0, 1, 0), v, out, 0, width, height);
    const chroma = {
      x: Math.floor(v.x / shape.sx),
      y: Math.floor(v.y / shape.sy),
      width: Math.max(1, Math.ceil(v.width / shape.sx)),
      height: Math.max(1, Math.ceil(v.height / shape.sy)),
    };
    const u = shape.interleaved ? reader(1, 2, 0) : reader(1, 1, 0);
    const w = shape.interleaved ? reader(1, 2, 1) : reader(2, 1, 0);
    scalePlane(u, chroma, out, width * height, cw, ch);
    scalePlane(w, chroma, out, width * height + cw * ch, cw, ch);
    return out;
  }
  const order = { RGBA: 0, RGBX: 0, BGRA: 2, BGRX: 2 }[source.format];
  if (order === undefined) return null;
  // the picture in RGB at the size it is coded at, then converted
  const l = layout[0];
  const rgb = new Uint8Array(width * height * 3);
  const plane = new Uint8Array(width * height);
  for (let c = 0; c < 3; c++) {
    const at = c === 1 ? 1 : c === 0 ? order : 2 - order;
    scalePlane(
      (x, y) => data[l.offset + y * l.stride + x * 4 + at] ?? 0,
      v,
      plane,
      0,
      width,
      height,
    );
    for (let i = 0; i < plane.length; i++) rgb[i * 3 + c] = plane[i];
  }
  for (let i = 0; i < width * height; i++) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    out[i] = Math.round(16 + (219 * (0.299 * r + 0.587 * g + 0.114 * b)) / 255);
  }
  const uAt = width * height;
  const vAt = uAt + cw * ch;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const px = x * 2 + dx;
          const py = y * 2 + dy;
          if (px >= width || py >= height) continue;
          const i = (py * width + px) * 3;
          r += rgb[i];
          g += rgb[i + 1];
          b += rgb[i + 2];
          n += 1;
        }
      }
      r /= n;
      g /= n;
      b /= n;
      out[uAt + y * cw + x] = Math.round(
        128 + (224 * (-0.168736 * r - 0.331264 * g + 0.5 * b)) / 255,
      );
      out[vAt + y * cw + x] = Math.round(
        128 + (224 * (0.5 * r - 0.418688 * g - 0.081312 * b)) / 255,
      );
    }
  }
  return out;
}
