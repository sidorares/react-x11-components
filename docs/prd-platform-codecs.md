# H.264, H.265 and AV1 through the platform's codecs

What it would take for a page's peer connections in `<Html scripts>` to send
and receive H.264, and after it H.265 and AV1, by encoding and decoding each
frame with a codec the platform has, rather than with libav.js. It covers:

- what WPT asks of each codec;
- the codec interface in `src/html/media-codecs.ts`, made pluggable per codec;
- the rungs of the ladder: VideoToolbox on macOS, Media Foundation on
  Windows, Cisco's OpenH264 binary on Linux;
- why node-av is not one of them;
- SDP and capabilities, level fitting, packetization and key frames;
- the order to build it in, and the issues to file upstream.

Status: design, 2026-12-07. Nothing here is built. It replaces the H.264
entry of `docs/prd-webrtc.md`'s open questions.

## The answer, short

H.264 is the one codec RFC 7742 requires of a browser that this package does
not have. The libav.js build it uses (`webm-vp9`) encodes and decodes VP8,
VP9 and Opus, and no published build has H.264. A custom build with OpenH264
compiled to WebAssembly is no answer either: Cisco pays the MPEG LA royalties
only for the binaries Cisco itself builds and hands out. A copy anyone else
compiles is not covered, whatever it is compiled to.

So H.264 is the platform's:

- **macOS: VideoToolbox.** `VTCompressionSession` and
  `VTDecompressionSession` encode and decode H.264 and HEVC in hardware on
  every Mac this runs on, under Apple's licence. @windowkit/appkit 0.35.0 has
  no verb for either. It has `AVPlayer`, `AVPlayerItemVideoOutput`,
  `VTPixelTransferSession` and `VTRegisterSupplementalVideoDecoderIfAvailable`
  for VP9, which play a whole file and convert pixels but code no frame.
- **Windows: Media Foundation's H.264 encoder and decoder MFTs**, through
  @windowkit/win32, under Microsoft's licence.
- **Linux, X11 and Wayland alike: Cisco's OpenH264 binary**, fetched on first
  use through a host seam that shows its licence, as Firefox does. It is
  loaded by FFI or by a small native shim.

The macOS and Windows rungs are core's to own, not this package's. This is
the calendar's precedent ("Talking to the desktop" in AGENTS.md): the macOS
rung can be reached only through the bridge, which core holds
(`CocoaApp._native`). When the second clause of the inclusion rule fails on
one backend only, the whole feature belongs upstream. Core grows a
`videoCodecs(app)` ladder, shaped like WebCodecs, and this package asks it
for a codec before asking anything else. The OpenH264 rung stays here,
behind a seam: core would have to download a binary to hold it, and "nothing
is fetched, by construction" is this package's rule too. So the host decides.

The conformance runs that score this package happen on a Mac. So the macOS
rung alone takes every H.264 test that is reachable, and it goes first.

## What the tests ask for

From the full run of 6 December 2026 (WPT 4b26db8978,
`~/wpt-full/full11`). A test is worth 0.38 points of the `webrtc` area's 265.

| test                                                 | ours    | Chrome | Firefox | Safari | what it needs                                                                                                                                      |
| ---------------------------------------------------- | ------- | -----: | ------: | -----: | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protocol/h264-profile-levels?interop-2026`          | 0 of 8  |    100 |     100 |    100 | H.264 sent and played in a `<video>`, a level the page wrote into the answer, the received size and rate held under that level's MaxFS and MaxMBPS |
| `protocol/h264-profile-levels?rest`                  | 0 of 11 |      0 |     100 |     18 | the same at the other levels, 1 to 6                                                                                                               |
| `protocol/h264-fmtp-modifies-level`                  | 0 of 3  |     33 |     100 |     67 | `max-fs` and `max-mbps` raising and lowering a level's limits                                                                                      |
| `protocol/h264-unidirectional-codec-offer`           | 0 of 3  |     33 |       0 |      0 | an H.264 profile in `RTCRtpSender.getCapabilities` and not in the receiver's, or the other way round                                               |
| `protocol/video-codecs`                              | 1 of 3  |    100 |     100 |    100 | H.264 and VP8 in an initial offer, and both negotiated                                                                                             |
| `simulcast/h264`                                     | 0 of 1  |    100 |     100 |    100 | two H.264 layers, each its own encoder                                                                                                             |
| `RTCRtpTransceiver-setCodecPreferences?interop-2026` | 3 of 7  |    100 |     100 |    100 | H.264 in the capabilities, at more than one payload type, with an rtx each                                                                         |
| `protocol/codecs-subsequent-offer`                   | 0 of 1  |    100 |     100 |    100 | a later offer lists every mandatory codec, H.264 among them                                                                                        |
| `protocol/additional-codecs`                         | 0 of 1  |    100 |     100 |    100 | an H.264 the page wrote into an answer, from the capability's `sdpFmtpLine`, sent and named in the stats                                           |
| `RTCRtpReceiver-video-anyCodec`                      | 0 of 1  |    100 |     100 |    100 | a codec at several payload types, which only H.264 has here, and a receiver that decodes whichever arrives                                         |
| `protocol/h265-level-id`                             | 0 of 3  |      0 |       0 |      0 | H.265 sent, its `level-id` negotiated as RFC 7798 has it                                                                                           |
| `protocol/h265-loopback`                             | 0 of 1  |      0 |       0 |    100 | H.265 both ways                                                                                                                                    |
| `simulcast/av1`                                      | 0 of 1  |      0 |     100 |      0 | AV1 encoded in two layers                                                                                                                          |
| `protocol/av1-profile-asymmetry`                     | 0 of 1  |      0 |     100 |      0 | AV1 in the capabilities, its `profile` ignored by `setParameters`                                                                                  |

H.264 is some 3.5 points of the area, and the `?interop-2026` rows are
Interop 2026's own. H.265 is 1.5 points, and AV1 0.75.

`RTCRtpParameters-codecs.html?rest` fails four subtests on "expected 7 but
got 4", counting the video codecs a remote SDP lists. That is most likely
H.264 too, and it is to be checked once H.264 is offered.

What `h264-unidirectional-codec-offer` asks is a profile one side has and
the other has not. Chrome has one where a hardware encoder does a profile
its decoder does not. Nothing here may invent one: the capabilities say what
the platform answers, and where both directions are the same, that test
stays at what Firefox and Safari score.

## The codec interface, made pluggable

Today `media-codecs.ts` knows two video codecs, by name
(`VideoCodecName = 'VP8' | 'VP9'`), and makes each with libav.js, on the
codecs' thread or on the page's. `videoEncoder(codec)` and
`videoDecoder(codec)` are what the pipeline asks (`werift-media.ts`), and
they answer null where libav.js is not installed.

The change keeps the two interfaces, `VideoEncoderLike` and
`VideoDecoderLike`, as they are, and puts a ladder behind the two functions:

```ts
/** A codec as WebRTC names it, with what its fmtp line says of it. */
export interface VideoCodecConfig {
  mimeType: string; // 'video/H264', 'video/H265', 'video/AV1', 'video/VP8'
  /** RFC 6184's profile-level-id, packetization-mode; RFC 7798's
   *  profile-id, level-id, tier-flag; AV1's profile and level-idx. */
  fmtp: Record<string, string>;
  width: number;
  height: number;
  framerate: number;
  bitrate: number;
}

/** One rung: what it can do, said synchronously, and the codecs it makes. */
export interface VideoCodecProvider {
  readonly name: string; // 'VideoToolbox', 'MediaFoundation', 'OpenH264', 'libav.js'
  /** The codecs it encodes and decodes, as capability rows: read by
   *  `getCapabilities`, which is synchronous. */
  capabilities(direction: 'encode' | 'decode'): VideoCapability[];
  encoder(config: VideoCodecConfig): Promise<VideoEncoderLike | null>;
  decoder(config: VideoCodecConfig): Promise<VideoDecoderLike | null>;
}
```

The pipeline asks the providers in order: core's platform codecs, then a
host's (OpenH264), then libav.js. The first one that makes a codec has it.
VP8 and VP9 stay libav.js's wherever no platform rung is asked for them:
a hardware VP9 encoder is no more than a choice, and nothing in the tests
turns on it.

Six things are load-bearing.

- **Capabilities are synchronous, so a provider is known before a page asks.**
  `RTCRtpSender.getCapabilities` answers at once (`rtc-codecs.ts`, before
  werift is loaded). A provider says what it has from what it can tell
  without opening anything: VideoToolbox's `VTIsHardwareDecodeSupported` and
  a list of what its encoder takes, a Media Foundation enumeration made once
  as the app starts, or whether OpenH264's file is on disk and agreed to.
  A provider that cannot tell offers nothing. That is an ordinary state, not
  an error.
- **The bitstream at the interface is Annex-B, with the parameter sets in
  front of each key frame.** werift's `H264Packetizer` takes Annex-B or
  length-prefixed units, and its depacketizer gives Annex-B. An encoded
  transform's frame is Annex-B in Chrome. VideoToolbox gives AVCC with the
  parameter sets in a format description, so the bridge's verb converts and
  prepends them. The decoder takes Annex-B, and a platform decoder that wants
  a format description makes one from the SPS and PPS it finds, and makes it
  again when they change, which a resolution change does.
- **A frame crosses as I420 or as a surface, whichever the source has.**
  `MediaVideoFrame` is I420 today, and VideoToolbox and Media Foundation want
  NV12. A camera's frame on a Mac is an IOSurface already, so the verb takes
  either: planes it converts with the `VTPixelTransferSession` it has, or a
  surface it hands on untouched. A decoder answers I420 for a canvas and a
  surface for a `<video>`, where core's sink takes one.
- **A platform codec runs on the page's thread.** VideoToolbox and Media
  Foundation code on threads of their own and answer by callback, so the
  codecs' thread (`media-codec-thread.ts`) buys nothing for them and costs a
  copy. It stays for libav.js, and for OpenH264, which codes on the calling
  thread.
- **`encode(frame, key, time)` keeps its key frame.** It is VideoToolbox's
  `kVTEncodeFrameOptionKey_ForceKeyFrame` and Media Foundation's
  `CODECAPI_AVEncVideoForceKeyFrame`. A rate change goes through a
  `configure` the interface gains, rather than a new codec: a new
  VideoToolbox session costs a key frame.
- **What `getStats` says of the codec comes from the rung.**
  `encoderImplementation` and `decoderImplementation` are its name, and
  `powerEfficientEncoder` and `powerEfficientDecoder` are true where it is
  hardware.

`videoCodecOf` and `needsLibAV` go: a codec is handled where some provider
makes it, and is refused nowhere else.

## The rungs

### macOS: VideoToolbox, through core

@windowkit/appkit gains per-frame verbs (the drafted issue is below). Core
exposes them as the Cocoa rung of `videoCodecs(app)`. That rung answers
`H264` encode and decode at Constrained Baseline, Main and High, and `H265`
encode and decode at Main, where `VTIsHardwareDecodeSupported` says so,
which every Apple silicon Mac does. `AV1` is decode-only on M3 and later
(`kCMVideoCodecType_AV1`), and is not offered for sending, because there is
no encoder.

Settings that matter for a call:

- `kVTCompressionPropertyKey_RealTime`;
- `AllowFrameReordering` false, since WebRTC sends no B-frames;
- `ProfileLevel` from the negotiated `profile-level-id`;
- `AverageBitRate`, and `DataRateLimits` for the ceiling;
- `MaxKeyFrameInterval` long, with key frames on request;
- `MaxH264SliceBytes` near the MTU where `packetization-mode=0` was chosen,
  so each slice is one RTP packet.

Two things decide where it runs.

- **A `<Frame>` pane on macOS runs no AppKit.** VideoToolbox needs none: it
  needs no window server and no `NSApplication`. So the verbs are written
  to be callable in a pane's process, from any thread, which the bridge's
  capture verbs were not. The alternative is the capture precedent
  (react-x11#1043): asking the host up the frame channel, and moving the
  frames through a ring of IOSurfaces. That works, but costs a hop at every
  frame both ways, and is the fallback if the bridge cannot be loaded in a
  pane.
- **The floor moves with the feature.** A core without `videoCodecs` offers
  no H.264. That is no breakage, since what a page reads is the
  capabilities, which say so.

### Windows: Media Foundation, through core

The H.264 encoder MFT (`CLSID_MSH264EncoderMFT`, or a hardware vendor's,
found with `MFTEnumEx` and `MFT_ENUM_FLAG_HARDWARE`) and decoder
(`CLSID_MSH264DecoderMFT`), in low-latency mode (`CODECAPI_AVLowLatencyMode`),
through @windowkit/win32 as core's Windows rung.

HEVC needs the HEVC Video Extensions from the Store, so it is offered where
`MFTEnumEx` finds one and not otherwise. AV1 needs the AV1 Video Extension,
and is decode-only.

This rung is written after the macOS one and to the same interface. Nothing
in the test numbers moves for it, since no conformance run is on Windows.

### Linux: Cisco's OpenH264, through a host seam

Firefox's way. Cisco publishes a binary per platform at
`ciscobinary.openh264.org` (`libopenh264-<version>-linux64.<abi>.so.bz2` and
its kin). Cisco pays the royalties for that binary as distributed, and its
licence asks that the user be shown it. The package cannot fetch it, by
construction. So the seam is the host's:

```ts
interface HtmlScripts {
  /** A codec the host has, loaded as it says: the default is none. */
  videoCodecs?: VideoCodecProvider[];
}
```

The package exports `openH264Provider({ library })`. It takes the path of a
library the host already has, and loads it. A host that wants the download,
the example browser among them, does it itself: it shows the licence, asks,
fetches the archive over HTTPS from Cisco's host, checks it against a
SHA-256 the package pins for each version and platform, unpacks it into its
own data directory, and then hands the path over. What the package pins is
the hash, never the bytes. A host that never asks has no H.264 on Linux, and
its pages are told so by the capabilities.

Loading OpenH264 means reaching a C++ interface: `WelsCreateSVCEncoder`
hands back an `ISVCEncoder*`, and its methods are a vtable. There are two
ways.

- **koffi**, an FFI with prebuilt binaries for every platform, as an
  optional peer. It can call through a vtable read out of the object it is
  handed, with no compiler on the user's machine. It is the first choice.
- **A shim of some hundred lines of C**, built per platform and shipped as
  prebuilds. This is the second choice, if koffi's calls through a vtable
  turn out too slow at thirty frames a second (to be measured; FFI overhead
  is per call, and a frame is two or three calls).

OpenH264 encodes Constrained Baseline only. Its decoder takes Constrained
Baseline and, in the 2.x releases, Main and High without interlacing. That
is to be checked against the version pinned. The capabilities on this rung
are therefore Constrained Baseline for sending and whatever the decoder
takes for receiving. This is the one rung where `sendonly` and `recvonly`
profiles honestly differ, which is what `h264-unidirectional-codec-offer`
looks for.

H.265 and AV1 have no such binary: no one pays the HEVC royalties for an
app on Linux. AV1 is royalty-free, so it can come from libav.js (below).

### Not a rung: node-av

node-av 7.1.0 (`node-av`, MIT for the wrapper) binds FFmpeg's C API through
N-API, with prebuilds for every platform (`@seydx/node-av-<platform>`). Its
prebuilt FFmpeg was checked by unpacking `@seydx/node-av-linux-x64@7.1.0`
and reading the configure line in the binary:

- **It is GPL.** The packages say `GPL-3.0-or-later AND FDK-AAC`, and the
  binary is configured with `--enable-gpl --enable-version3 --enable-libx264
--enable-libx265 --enable-libfdk-aac`, all linked statically. An app that
  installs it to send H.264 distributes x264 under the GPL. The FDK AAC
  licence is generally held to be incompatible with the GPL, so the binary's
  own terms are in question.
- **It carries no patent licence.** Whoever distributes x264 or FFmpeg's
  decoder owes what the codec's patents ask, and nothing in the package pays
  it.
- **An LGPL build exists only as a CLI** (`@seydx/node-av-ffmpeg-lgpl`), and
  not as the binding. An LGPL FFmpeg has no H.264 encoder at all, only the
  decoder.
- It asks for Node 22.18 or later, where this package runs on 20.

It would have been the quickest way to the tests. But it moves the licence
question to every app that installs it, which is what Cisco's binary exists
to avoid. If a host has a system FFmpeg it is entitled to, it can still
hand one in as a `VideoCodecProvider`, as it can any codec. The package
ships no adapter for it.

## SDP and capabilities

What is offered is what Chrome offers, for each profile the rungs say they
have. Each row has an rtx paired with it, as VP8's and VP9's have
(`rtc-codecs.ts`), with the same feedback (`VIDEO_FEEDBACK`):

- `profile-level-id=42e01f` (Constrained Baseline) and `42001f` (Baseline),
  `4d001f` (Main) and `64001f` (High);
- each at `packetization-mode=1` and `packetization-mode=0`;
- all with `level-asymmetry-allowed=1`.

That is several payload types for one codec, which is what
`RTCRtpReceiver-video-anyCodec` and `setCodecPreferences` read. The payload
types are Chrome's where a page compares an offer with Chrome's, and free
numbers otherwise. werift's `keepPreferredCodecs` narrowing already holds
for any codec.

Negotiation is RFC 6184, 8.2.2, which werift does not do: it matches codecs
by name and fmtp as text.

- **Profiles match by `profile_idc` and the constraint flags**, and the
  level does not decide whether two rows are one codec. That is the adapter's
  to correct, beside `keepPreferredCodecs`.
- **With `level-asymmetry-allowed=1` on both sides, each side sends at the
  level the other receives at.** That level is the answer's for the offerer,
  and the offer's for the answerer. Without it, both send at the lower of
  the two.
- **A `packetization-mode` that differs is another codec**, and so it is
  another payload type.

An answer keeps the offer's payload types. A codec the page wrote into an
answer from a capability's `sdpFmtpLine` (`additional-codecs`) is sent
where a provider can encode it.

### Fitting the level

A level is a ceiling on frame size and macroblock rate (H.264, Table A-1:
MaxFS in macroblocks, MaxMBPS in macroblocks a second). `max-fs` and
`max-mbps` in the fmtp raise or lower it (RFC 6184, 8.1). The sender holds
what it encodes under it:

- the source's size is scaled down, keeping its aspect, until its
  macroblocks fit MaxFS;
- the frame rate is capped so that size times rate fits MaxMBPS;
- the level written into the stream's SPS is the negotiated one.

That is libwebrtc's adaptation, and it is what the `h264-profile-levels` and
`h264-fmtp-modifies-level` tests measure from the receiving `<video>`'s
`videoWidth`, `videoHeight` and its `requestVideoFrameCallback` rate. It
goes beside the sender's `scaleResolutionDownBy` and `maxFramerate`, and
whichever is smaller wins. It is pure arithmetic and is asserted with no
codec at all.

## Packetization

werift 0.29.3 has the rest:

- `H264Packetizer`: packetization mode 1, a single NAL unit, STAP-A for the
  parameter sets and FU-A for what does not fit. It takes Annex-B or
  length-prefixed input and the parameter sets to put in front of a key
  frame.
- `H264RtpPayload`: the depacketizer, with its key frame flag.
- `H265Packetizer` and `H265RtpPayload` (RFC 7798's AP and FU).
- `Av1Packetizer` and `AV1RtpPayload`.

The pipeline lists none of them: `WeriftMediaModule` and `_packetizerClass`
in `werift-media.ts` name VP8, VP9, Opus and G.711 alone. Adding them there
is most of the RTP work.

Two catches.

- **`dePacketizeRtpPackets` names H.264 `"MPEG4/ISO/AVC"`**, not `"H264"`, so
  a pipeline that hands it the codec's `mimeType` reaches its `default`
  branch, which throws. The adapter maps the name. That is worth filing with werift, as its other
  differences are filed.
- **Mode 0 has no packetizer.** It is a single NAL unit per packet, so the
  encoder is held to slices that fit one (`MaxH264SliceBytes`, OpenH264's
  `SM_SIZELIMITED_SLICE`), and each NAL unit goes out alone. A sender whose
  encoder cannot hold to that does not offer mode 0.

## Key frames

A decoder that lost a frame asks for a key frame. The pipeline does that for
VP8 and VP9 now, through `receiver.sendRtcpPLI`, and a sender hears it
through `onPictureLossIndication`, which sets the encoder's `key`. H.264
needs two more things.

- **The first frame after a key frame request carries its SPS and PPS**,
  which the interface's Annex-B rule already gives.
- **FIR**: werift parses a Full Intra Request (`FullIntraRequest` in its
  RTCP), and Chrome sends FIR for H.264 where the offer says `ccm fir`,
  which `VIDEO_FEEDBACK` does. Whether werift's sender raises anything for
  one is to be checked. If it does not, the adapter hears it as it hears a
  PLI.

A decoder fed a delta frame with no key frame before it fails. That failure
is the request, as it is for VP8: one PLI, and then the next, no more often
than once a key frame interval.

## Simulcast

Each layer is an encoder of its own (`MediaSender._sendVideo` and
`_layerPacketizer` already make one for each). A VideoToolbox session costs
some megabytes and a hardware slot. Three layers are three sessions, which a
Mac takes, and `simulcast/h264` asks for two.

## H.265 and AV1 after it

**H.265**: VideoToolbox encodes and decodes Main, and Media Foundation does
where the extension is installed. The fmtp is RFC 7798's `profile-id`,
`level-id`, `tier-flag` and `tx-mode=SRST`, and `level-id` is negotiated as
`h265-level-id` reads it: the answerer's own receive level, offered back.
werift packetizes it. That is both H.265 tests on a Mac, where Chrome passes
neither.

**AV1** is royalty-free, so a WebAssembly encoder carries no licence
question, only a speed one. libav.js builds variants with libaom or
SVT-AV1, and dav1d; which variant has which, and what it costs a frame at
640×480 in real time, is to be measured. If it keeps up, AV1 is libav.js's
on every platform, beside VP8 and VP9, with VideoToolbox's decoder in front
where there is one. The two tests ask for sending, so a decoder alone takes
neither.

Measured for a page's WebCodecs, which has it now
(`@libav.js/variant-av1-opus` 6.11.9, libaom both ways, no dav1d): some 20 ms
a frame to encode at 640×360 on an M1 Pro, 80 to 115 at 1280×720, and 3 and
10 to 22 to decode. So it keeps up with a call at 640×360 and not at 720p.

## Testing it

CI has no VideoToolbox and no OpenH264, so most of this is tested against a
fake provider. `test/fake-webrtc.ts` gets a provider whose encoder emits a
canned Annex-B stream: an SPS of the configured size and level, a PPS, and
IDR and P slices that need not decode to anything. Its decoder reads the
SPS for the size and answers a grey frame of it. That holds:

- the capabilities and the SDP rows;
- the negotiation, the level fitting and the payload types;
- the packetizers both ways;
- PLI, FIR, mode 0 and the stats;

with no platform at all. Core will need a matching `fakeVideoCodecs(app)`
in `react-x11/test`, as it has `fakeMediaPlayers`.

The real codecs are tested where they are. A VideoToolbox loopback, opt in
behind `REACT_X11_COMPONENTS_PLATFORM_CODECS=1`, runs on a Mac, and the WPT
runner runs the H.264 tests there, which is where the score is counted.

## The work, split

| #   | step                                                                                                                                                                                         | needs | tests it moves                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------- |
| 0   | **The provider interface** in `media-codecs.ts`, libav.js as its first provider, capabilities from the providers, and the fake H.264 provider                                                | —     | none by itself                                                  |
| 1   | **SDP, negotiation and packetization**: the H.264 rows, RFC 6184's matching, level asymmetry, the packetizers and depacketizer in the pipeline, mode 0, FIR. All of it is driven by the fake | 0     | in CI, all the H.264 tests that read SDP and stats              |
| 2   | **appkit's VideoToolbox verbs**, then **core's `videoCodecs(app)`** with its Cocoa rung, a core release, and the floor bump here                                                             | —     | with 1: every H.264 row above, on a Mac                         |
| 3   | **Level fitting** at the sender                                                                                                                                                              | 1     | `h264-profile-levels` both variants, `h264-fmtp-modifies-level` |
| 4   | **H.265** through the same rung                                                                                                                                                              | 2     | `h265-level-id`, `h265-loopback`                                |
| 5   | **OpenH264**: the provider over koffi, and the example browser's download and consent                                                                                                        | 0, 1  | none on the Mac that scores; H.264 on Linux                     |
| 6   | **Media Foundation** in @windowkit/win32 and core's Windows rung                                                                                                                             | 2     | none that is scored; H.264 on Windows                           |
| 7   | **AV1**: measure a libav.js variant; encode and decode if it keeps up                                                                                                                        | 0     | `simulcast/av1`, `av1-profile-asymmetry`                        |

**Where it stands.** Step 2 is done: windowkit/appkit#147 in 0.36.0, and
react-x11#1113 in core 3.11.0. Steps 0 and 1 are done in part, held by
`test/html/webrtc-h264.test.ts` over core's `fakeVideoCodecs`:

- The provider is the platform's for H.264 and libav.js's for VP8 and VP9,
  chosen by codec in `videoEncoder` and `videoDecoder`
  (`src/html/platform-codecs.ts` and `media-codecs.ts`). There is no ladder
  yet: there is one platform rung, and OpenH264 is the second.
- The H.264 rows, every profile the platform names, at Chrome's payload
  types, each with an rtx, and a sender's and a receiver's capabilities
  apart.
- werift's own pairing, which tells H.264 formats apart by profile and mode
  (`pairCodecs`). It compares `profile-level-id` whole, level and all, so two
  levels of one profile pair only by MIME type, in its last pass.
- werift's packetizer and depacketizer in the pipeline, and the
  depacketizer's name.
- Not mode 0, which is offered nowhere: VideoToolbox's hardware encoder
  ignores `MaxH264SliceBytes`, and a noisy 640×480 key frame was one slice of
  155 KB at every setting; with `hardware: 'deny'` the session was refused
  (-12902). A slice limit the encoder holds to is appkit's to find first.
- A decode that fails asks for a key frame, and the stats name the codec.

Left of step 1: RFC 6184's level asymmetry, and whether werift's sender
raises anything for a FIR.

## Open questions

- **Is the platform's licence enough for an app that ships this?** For a
  codec reached through VideoToolbox or Media Foundation, the OS vendor's
  licence is what Chrome and Firefox lean on where they use those codecs.
  That is a statement about common practice and not legal advice. The
  decision is the user's to confirm before step 2 ships.
- **koffi or a shim** for OpenH264: a measurement, in step 5.
- **The bridge in a pane.** Can a `<Frame>` pane's process load
  @windowkit/appkit's VideoToolbox verbs without AppKit? If not, it asks
  its host, as capture does.
- **Hardware sessions are few.** A page with many senders may be refused a
  session. VideoToolbox's software encoder is the fallback
  (`kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder`
  false), and the stats say which one is in use.

## Issues to file upstream (drafts, not filed)

### windowkit/appkit: per-frame H.264 and HEVC encode and decode (VideoToolbox)

> The bridge plays a file (`createPlayer`), converts pixels
> (`VTPixelTransferSession`) and registers the supplemental VP9 decoder, but
> has no way to code one frame at a time, which a WebRTC sender and receiver
> need. Proposed verbs, callable from any thread and in a process with no
> `NSApplication` (a react-x11 `<Frame>` pane):
>
> - `videoCodecSupport()`: synchronous. Returns `{ encode, decode }`, each a
>   list of `{ codec: 'h264' | 'hevc' | 'av1', profiles, hardware }` from
>   `VTIsHardwareDecodeSupported` and the encoder list
>   (`VTCopyVideoEncoderList`).
> - `createVideoEncoder({ codec, profile, level, width, height, framerate,
bitrate, maxBitrate, realTime: true, maxSliceBytes? }, onOutput)`:
>   returns an id. `onOutput(bytes, { key, pts, qp? })` is called from
>   VideoToolbox's callback through a thread-safe function. The bytes are
>   **Annex-B**, with SPS and PPS (or VPS, SPS and PPS) in front of every
>   key frame.
> - `encodeVideoFrame(id, frame, pts, { forceKey })`: `frame` is I420 planes
>   (converted to NV12 with the session's pixel transfer) or an IOSurface id
>   (handed on).
> - `configureVideoEncoder(id, { bitrate, framerate })`, `closeVideoEncoder(id)`.
> - `createVideoDecoder({ codec }, onOutput)`. It takes Annex-B, makes its
>   format description from the parameter sets it finds, and makes it again
>   when they change. `onOutput` gets I420 planes or an IOSurface, as asked.
> - `decodeVideoFrame(id, bytes, pts)`, `closeVideoDecoder(id)`.
>
> Settings: `RealTime`, `AllowFrameReordering=false`, `ProfileLevel`,
> `AverageBitRate`, `DataRateLimits`, `MaxKeyFrameInterval`,
> `MaxH264SliceBytes`. Errors come back as an error per frame, and never as
> a throw from the callback.

### sidorares/react-x11: platform video codecs, `videoCodecs(app)`

> A backend ladder for per-frame video codecs, the shape of WebCodecs'
> `VideoEncoder` and `VideoDecoder` configs (`codec: 'avc1.42e01f'`,
> `'hvc1.1.6.L93.B0'`, `'av01.0.04M.08'`):
>
> - `videoCodecs(app)` returns `{ capabilities(): {encode, decode},
encoder(config, onOutput), decoder(config, onOutput) }`, or null where
>   the backend has none.
> - The Cocoa rung is over appkit's VideoToolbox verbs (above). The Windows
>   rung is over @windowkit/win32's Media Foundation verbs. X11, Wayland and
>   the mock have none.
> - A `<Frame>` pane answers from its own process where the bridge loads
>   there, and otherwise from its host over the frame channel (the capture
>   precedent, #1043).
> - `fakeVideoCodecs(app)` in `react-x11/test`.
>
> Wanted by @react-x11/components' `<Html scripts>` WebRTC
> (docs/prd-platform-codecs.md). The same ladder would serve WebCodecs in a
> page and a native `<MediaPlayer>` path. This belongs in core and not in
> the components package because the macOS rung can only be reached through
> the bridge core holds (the calendar precedent, #508).

### windowkit/win32: Media Foundation H.264 (and HEVC, AV1 decode) encoder and decoder

> The same verbs as appkit's above, over `MFTEnumEx` (hardware first), the
> H.264 encoder and decoder MFTs in low-latency mode, Annex-B in and out,
> NV12 through a video processor MFT or D3D11 textures. HEVC and AV1 are
> offered only where their Store extensions register an MFT.

### werift: the H.264 depacketizer's name

> `dePacketizeRtpPackets` matches H.264 as `"MPEG4/ISO/AVC"`, where every
> other codec is matched by its RTP encoding name (`"VP8"`, `"H265"`,
> `"AV1"`). A caller that passes `"H264"` reaches the `default` branch,
> which throws an `Error` with no message. Accept `"H264"` as well.
