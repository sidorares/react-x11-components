// A page's WebCodecs over the platform's H.264 and H.265 (`nal.ts`,
// `platform-webcodecs.ts`): the bitstreams read and written, against
// parameter sets of real files, and a page's `VideoEncoder` and
// `VideoDecoder`, in its window and in a worker, over codecs that stand in
// for the platform's. They take and make Annex B as core's do, with a real
// SPS in front of each key frame, and each slice says which picture it is.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  Html,
  preloadHtmlScripts,
  useHtmlHandle,
} from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import {
  annexBUnits,
  lengthPrefixedUnits,
  readDescription,
  sequenceInfo,
  toAnnexB,
  toLengthPrefixed,
  withColour,
  writeDescription,
} from '../../src/html/nal.js';
import { platformCodecs } from '../../src/html/platform-codecs.js';
import type { PlatformVideoCodecs } from '../../src/html/platform-codecs.js';
import {
  PlatformWebVideoDecoder,
  platformProfile,
} from '../../src/html/platform-webcodecs.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { useSpareThreads } from '../../src/html/scripts/workers.js';
import { videoToolbox } from '../videotoolbox.js';
import { findById, h } from './harness.js';

const source = platformCodecs.source;
afterEach(() => {
  platformCodecs.source = source;
  cleanup();
});
await preloadHtmlScripts();
const pageTest = SCRIPTS_CONTAINED ? test : test.skip;

const hex = (text: string): Uint8Array =>
  Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
const text = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** x264's `avcC` of a 320×240 High file, whose pictures are in order. */
const AVCC = hex(
  '0164000bffe100186764000bacb20283f6022000000300200000030291e28549' +
    '01000668ebc3cb22c0fdf8f800',
);
/** The same of a file with B-frames, whose pictures may be two out of
 *  order. */
const AVCC_B = hex(
  '0164000cffe100196764000cacd94141fb011000000300100000030148f14299' +
    '6001000668ebe3cb22c0fdf8f800',
);
/** x265's parameter sets of a 320×240 Main file. */
const HEVC_SETS = [
  '40010c01ffff01600000030090000003000003003c928090',
  '42010101600000030090000003000003003ca00a080f16592a4932bc05a02000000300200000030141',
  '4401c172b46240',
].map(hex);

test('avcC and hvcC are read and written back as they were', () => {
  const avc = readDescription('h264', AVCC)!;
  assert.equal(avc.lengthSize, 4);
  assert.deepEqual(
    avc.sets.map((s) => s[0]),
    [0x67, 0x68],
  );
  assert.equal(text(writeDescription('h264', avc.sets)!), text(AVCC));

  const hvcc = writeDescription('hevc', HEVC_SETS)!;
  // the profile, tier and level are the SPS's own bytes
  assert.equal(text(hvcc.subarray(0, 13)), '010160000000900000000000' + '3c');
  const back = readDescription('hevc', hvcc)!;
  assert.deepEqual(back.sets.map(text), HEVC_SETS.map(text));

  for (const bad of ['', '00', '01640', '0164000bffe100ff67']) {
    assert.equal(readDescription('h264', hex(bad)), null, `read ${bad}`);
  }
});

test('units are framed by start codes and by lengths, and a length past the end is no chunk', () => {
  const units = [hex('6742'), hex('65000003010203'), hex('41ff')];
  assert.deepEqual(annexBUnits(toAnnexB(units)).map(text), units.map(text));
  const prefixed = toLengthPrefixed(units);
  assert.deepEqual(
    lengthPrefixedUnits(prefixed, 4)!.map(text),
    units.map(text),
  );
  // three-byte start codes, and zeros after a unit
  assert.deepEqual(annexBUnits(hex('0000016742000000016500000000')).map(text), [
    '6742',
    '65',
  ]);
  prefixed[3] = 0xff;
  assert.equal(lengthPrefixedUnits(prefixed, 4), null);
});

test('an SPS says how far its pictures are out of order, and takes the colours it is given', () => {
  const [sps] = readDescription('h264', AVCC)!.sets;
  assert.deepEqual(sequenceInfo('h264', [sps]), { reorder: 0, colour: null });
  const [ordered] = readDescription('h264', AVCC_B)!.sets;
  assert.equal(sequenceInfo('h264', [ordered])?.reorder, 2);
  // x265 was told `bframes=0`
  assert.equal(sequenceInfo('hevc', HEVC_SETS)?.reorder, 0);

  const colour = { primaries: 6, transfer: 13, matrix: 6, fullRange: false };
  const coloured = withColour(ordered, colour);
  assert.deepEqual(sequenceInfo('h264', [coloured]), { reorder: 2, colour });
  // and again over what is there now, which leaves one of them
  const again = { primaries: 1, transfer: 1, matrix: 1, fullRange: true };
  const twice = withColour(coloured, again);
  assert.deepEqual(sequenceInfo('h264', [twice]), {
    reorder: 2,
    colour: again,
  });
  assert.equal(twice.length, coloured.length);
});

test('a codec string is held to the profiles and the levels there are', () => {
  const h264 = (s: string) => platformProfile('h264', s);
  assert.equal(h264('avc1.42001E'), 'baseline');
  assert.equal(h264('avc3.64000b'), 'high');
  for (const s of ['avc1.FF000b', 'avc1.4D401D', 'avc1.42001', 'avc1']) {
    assert.equal(h264(s), null, s);
  }
  const hevc = (s: string) => platformProfile('hevc', s);
  assert.equal(hevc('hvc1.1.6.L123.00'), 'main');
  assert.equal(hevc('hev1.1.6.L60.90'), 'main');
  assert.equal(hevc('hvc1.C99.6FFFFFF.L93'), null);
  assert.equal(hevc('hvc1.2.4.L93.B0'), null);
});

// --- codecs that stand in for the platform's --------------------------------

/** What the stand-in was made with and handed. */
interface Seen {
  encoders: Record<string, unknown>[];
  /** Each access unit decoded, as its units' types. */
  decoded: number[][];
  open: number;
}

/** The platform's codecs: a slice is its type, then its picture's number. */
function standIn(): Seen {
  const seen: Seen = { encoders: [], decoded: [], open: 0 };
  const sets = readDescription('h264', AVCC)!.sets;
  const rows = [
    { codec: 'h264', profiles: ['baseline', 'main', 'high'], hardware: true },
  ];
  const codecs: PlatformVideoCodecs = {
    name: 'stand-in',
    capabilities: () => ({ encode: rows, decode: rows }),
    encoder(config) {
      seen.encoders.push(config);
      seen.open++;
      let n = 0;
      return {
        encode: async (_frame, time, options) => {
          const key = !!options?.key || n === 0;
          const slice = Uint8Array.of(key ? 0x65 : 0x41, ++n, 0x80);
          return {
            data: toAnnexB(key ? [...sets, slice] : [slice]),
            key,
            time,
          };
        },
        close: () => void seen.open--,
      };
    },
    decoder() {
      seen.open++;
      return {
        decode: async (data, time) => {
          const units = annexBUnits(data);
          seen.decoded.push(units.map((u) => u[0] & 0x1f));
          const luma = units[units.length - 1][1];
          return {
            format: 'I420',
            width: 4,
            height: 2,
            planes: [
              new Uint8Array(8).fill(luma),
              new Uint8Array(2).fill(128),
              new Uint8Array(2).fill(128),
            ],
            strides: [4, 2, 2],
            time,
          };
        },
        close: () => void seen.open--,
      };
    },
  };
  platformCodecs.source = () => codecs;
  return seen;
}

test('pictures decoded out of order come out in the order they are shown', async () => {
  standIn();
  const slice = (type: number, n: number) =>
    toLengthPrefixed([Uint8Array.of(type, n, 0x80)]);
  /** Which chunks' pictures each step brought out. */
  async function run(lowDelay: boolean): Promise<number[][]> {
    const decoder = new PlatformWebVideoDecoder({
      codec: 'h264',
      string: 'avc1.64000b',
      description: AVCC_B,
      lowDelay,
    });
    assert.equal(await decoder.open(), null);
    const steps: number[][] = [];
    // I P B B, then another key frame: the times are the order shown
    for (const [i, [type, time]] of [
      [0x65, 0],
      [0x41, 30],
      [0x01, 10],
      [0x01, 20],
      [0x65, 40],
    ].entries()) {
      const out = await decoder.decode(slice(type, i), i % 4 === 0, time, i);
      steps.push(out.map((p) => p.index));
    }
    steps.push((await decoder.flush()).map((p) => p.index));
    decoder.close();
    return steps;
  }
  // two are held, and a key frame lets go of all before it
  assert.deepEqual(await run(false), [[], [], [0], [2], [3, 1], [4]]);
  assert.deepEqual(await run(true), [[0], [1], [2], [3], [4], []]);
});

test('a picture past 8K is an error, and is never handed on', async () => {
  standIn();
  const { source: codecs } = platformCodecs;
  let width = 8192;
  platformCodecs.source = () => ({
    ...codecs()!,
    decoder: () => ({
      decode: async (_data, time) => ({
        format: 'I420',
        width,
        height: 4352,
        planes: [],
        strides: [],
        time,
      }),
      close: () => {},
    }),
  });
  const decoder = new PlatformWebVideoDecoder({
    codec: 'h264',
    string: 'avc1.64000b',
    description: AVCC,
    lowDelay: false,
  });
  await decoder.open();
  const key = toLengthPrefixed([Uint8Array.of(0x65, 1, 0x80)]);
  assert.equal((await decoder.decode(key, true, 0, 1)).length, 1);
  width = 25600;
  await assert.rejects(decoder.decode(key, true, 1, 2), /25600×4352/);
});

/** What runs in the page, and in its worker: three pictures coded, and what
 *  was coded decoded with what the encoder said of it. */
const CYCLE = `
async function cycle(format) {
  const config = { codec: 'avc1.42001E', width: 4, height: 2, avc: { format } };
  const chunks = [], metas = [], frames = [];
  const fail = (e) => { throw e; };
  const support = await VideoEncoder.isConfigSupported(config);
  const large = await VideoEncoder.isConfigSupported({ ...config, width: 7680, height: 4320 });
  const layers = await VideoEncoder.isConfigSupported({ ...config, scalabilityMode: 'L1T2' });
  const odd = await VideoEncoder.isConfigSupported({ ...config, width: 5 });
  const encoder = new VideoEncoder({ output: (c, m) => { chunks.push(c); metas.push(m); }, error: fail });
  encoder.configure(config);
  for (let i = 0; i < 3; i++) {
    const frame = new VideoFrame(new Uint8Array(4 * 2 * 4).fill(90), {
      format: 'RGBA', codedWidth: 4, codedHeight: 2, timestamp: i * 10, duration: 7,
    });
    encoder.encode(frame, { keyFrame: i === 0 });
    frame.close();
  }
  await encoder.flush();
  encoder.close();
  const bytes = chunks.map((c) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); return [...b.slice(0, 5)]; });
  const said = metas.filter((m) => m.decoderConfig).map((m) => m.decoderConfig);
  const decoder = new VideoDecoder({ output: (f) => {
    frames.push([f.timestamp, f.duration, f.format, f.colorSpace.matrix]); f.close();
  }, error: fail });
  const { colorSpace, ...bare } = said[0];
  decoder.configure(bare);
  for (const c of chunks) decoder.decode(c);
  await decoder.flush();
  decoder.close();
  return { supported: [support.supported, large.supported, layers.supported, odd.supported],
    types: chunks.map((c) => c.type), bytes, configs: said.length,
    description: said[0].description ? new Uint8Array(said[0].description).length : null, frames };
}`;

async function run(
  script: string,
  cycle = CYCLE,
): Promise<Record<string, unknown>> {
  let handle!: HtmlHandle;
  function Doc() {
    const held = useHtmlHandle();
    handle = held;
    return h(Html, {
      source: `<p id="out"></p><script>${cycle}
        const out = (v) => { document.getElementById('out').textContent = JSON.stringify(v); };
        ${script}</script>`,
      partial: false,
      ref: held.ref,
      baseUrl: 'https://example.test/',
      scripts: {},
    });
  }
  await renderX11(h(Doc), { backend: 'mock' });
  const deadline = Date.now() + 15000;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const p = findById(handle.document, 'out') as unknown as {
      children: { data: string }[];
    };
    if (p?.children.length) return JSON.parse(p.children[0].data);
    assert.ok(Date.now() < deadline, 'the page said nothing');
  }
}

const FRAMES = [0, 10, 20].map((t) => [t, 7, 'I420', 'smpte170m']);

pageTest(
  "a page's H.264 is the platform's: avc with its description beside it, and Annex B with none",
  async () => {
    const seen = standIn();
    const { avc, annexb } = (await run(
      `(async () => out({ avc: await cycle('avc'), annexb: await cycle('annexb') }))()
        .catch((e) => out({ threw: String(e) }));`,
    )) as Record<string, Record<string, unknown>>;
    // too large, layers, and an odd width, which H.264 cannot say
    assert.deepEqual(avc.supported, [true, false, false, false]);
    assert.deepEqual(avc.types, ['key', 'delta', 'delta']);
    // a length and the slice, its parameter sets in the description
    assert.deepEqual((avc.bytes as number[][])[0], [0, 0, 0, 3, 0x65]);
    assert.equal(avc.configs, 1);
    assert.ok(Number(avc.description) > AVCC.length, 'the colours are in it');
    // the colours come back from the stream: the config was handed none
    assert.deepEqual(avc.frames, FRAMES);
    // a start code and the SPS
    assert.deepEqual((annexb.bytes as number[][])[0], [0, 0, 0, 1, 0x67]);
    assert.equal(annexb.description, null);
    assert.deepEqual(annexb.frames, FRAMES);
    // both ways, the platform has the sets in front of the key frame
    assert.deepEqual(seen.decoded, [[7, 8, 5], [1], [1], [7, 8, 5], [1], [1]]);
    assert.equal(seen.encoders[0].profile, 'baseline');
    assert.equal(seen.open, 0, 'every codec was closed');
  },
);

pageTest("a worker's H.264 is its page's process's", async (t) => {
  // the thread kept ready for a next worker holds this process open
  t.after(() => useSpareThreads(false));
  const seen = standIn();
  const result = await run(
    `const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(CYCLE)} +
      "cycle('avc').then(postMessage, (e) => postMessage({ threw: String(e) }));"])));
     worker.onmessage = (e) => out(e.data);`,
  );
  assert.deepEqual(result.frames, FRAMES);
  assert.deepEqual(result.supported, [true, false, false, false]);
  assert.deepEqual(seen.decoded, [[7, 8, 5], [1], [1]]);
  assert.equal(seen.open, 0, 'every codec was closed');
});

const real = videoToolbox();
(SCRIPTS_CONTAINED && real ? test : test.skip)(
  "a page's H.264 goes through VideoToolbox and back, on a Mac",
  async () => {
    platformCodecs.source = () => real;
    // a flat picture, larger than the smallest the hardware codes
    const script = CYCLE.replaceAll(
      'width: 4, height: 2',
      'width: 64, height: 32',
    )
      .replace('4 * 2 * 4', '64 * 32 * 4')
      .replace(
        'codedWidth: 4, codedHeight: 2',
        'codedWidth: 64, codedHeight: 32',
      );
    const { avc, annexb } = (await run(
      `(async () => out({ avc: await cycle('avc'), annexb: await cycle('annexb') }))()
        .catch((e) => out({ threw: String(e) }));`,
      script,
    )) as Record<string, Record<string, unknown>>;
    assert.deepEqual(avc.types, ['key', 'delta', 'delta']);
    assert.deepEqual(avc.frames, FRAMES);
    assert.ok(Number(avc.description) > 20, 'a description');
    assert.deepEqual((annexb.bytes as number[][])[0], [0, 0, 0, 1, 0x27]);
    assert.deepEqual(annexb.frames, FRAMES);
  },
);
