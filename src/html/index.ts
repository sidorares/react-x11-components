// `<Html>` — a static HTML + CSS renderer with selectable text, a resource
// seam, a script seam, and real widgets for form controls.
//
// The engine is `node.ts` and the files under `css/` and `layout/`; this file
// is the React half: props, the theme, the seams, and the controls mounted
// beside the element. See `docs/prd-html.md` for why the element draws the
// document rather than composing it out of `<box>`es, and `docs/components/
// html.md` for the reference.
//
// **What it is not.** It does not fetch anything, and it never will:
// `onResource` is how an application supplies what a document asks for, and
// a document rendered without it cannot reach the network or the disk. It
// executes nothing either, unless the application says so: `scripts` runs
// a document's scripts in the engine under `scripts/`, loaded only then,
// and what they fetch still goes through the application's seams. Off, which
// is the default, that is the whole security posture, and it is a property
// of the design rather than a setting.
import React from 'react';
import type { ReactElement, ReactNode } from 'react';
import {
  canPlayMediaType,
  useDesktopSettings,
  useSystemAppearance,
  useTheme,
  useWindowState,
} from 'react-x11';
import type {
  DrawnNode,
  KeyboardEvent as X11KeyboardEvent,
  MouseEvent as X11MouseEvent,
  Rect,
  WheelEvent as X11WheelEvent,
} from 'react-x11';
import {
  XK_DOWN,
  XK_ESCAPE,
  XK_END,
  XK_HOME,
  XK_KP_ENTER,
  XK_LEFT,
  XK_PAGE_DOWN,
  XK_PAGE_UP,
  XK_RETURN,
  XK_RIGHT,
  XK_SPACE,
  XK_TAB,
  XK_UP,
} from 'react-x11/keysyms';
import { tint } from 'react-x11/style';
import type { Style } from 'react-x11/style';

import type {} from 'react-x11/jsx-runtime';

import { useLinkClicks, useSelectionMenu } from '../richtext/index.js';
import { useFontPrewarm } from '../internal/prewarm.js';
import { hx } from './hx.js';
import {
  attr,
  flatParentOf,
  instancedBy,
  isElement,
  isXmlType,
  shadowRootOf,
  tagOf,
  showsMediaControls,
} from './dom.js';
import {
  focusableElement,
  isEditable,
  shadowIncludingInclusiveAncestor,
} from './focus.js';
import { TopLayer } from './top-layer.js';
import {
  documentReferrerPolicy,
  linkReferrerPolicy,
  referrerPolicyOf,
} from './referrer.js';
import type { Document, Element, HtmlChange } from './dom.js';
import { markerPlace } from './marker-stand-ins.js';
import type { AnyNode } from 'domhandler';
import { litHighlight } from './css/color.js';
import {
  ELEMENT,
  HtmlViewNode,
  TOUCH_SLOP_PX,
  registerHtmlView,
  snapClock,
  wheelClock,
} from './node.js';
import type {
  DocumentInteraction,
  HtmlViewProps,
  IndicatedPart,
  OffsetRect,
  ScriptRequest,
} from './node.js';
import {
  clipboardChord,
  documentPoint,
  domButton,
  domButtons,
  domLocks,
  domKey,
  isModifierKey,
  fireDomEvent,
  modifiersOf,
  modifiersOfKey,
  NO_MODIFIERS,
} from './dom-events.js';
import type {
  DomEventHandler,
  DomEventInit,
  HtmlDomEventType,
} from './dom-events.js';
import { inputType, isDisabled } from './form.js';
import type { RootLook } from './css/style.js';
import type {
  MatchedRule as HtmlMatchedRule,
  ViewportOverflow,
} from './css/cascade.js';
import type {
  FontFaceInit,
  SheetSource as HtmlSheetSource,
} from './css/parse.js';
import type { ControlRect } from './controls.js';
import type { ElementScroll } from './layout/scroll.js';
import type { FieldSelection, FormSubmission, SubmittedEntry } from './form.js';
import type { HtmlFile, HtmlPickFiles } from './files.js';
import { CLICK_SLOP, madeUpByCore, useForms } from './widgets.js';
import { useVideos } from './videos.js';
import { useSounds } from './sounds.js';
import type { MediaState } from './media.js';
import type { MediaEventKind } from './media.js';
import type { StreamShown } from './media-devices.js';
import { useEmbedded } from './embedded.js';
import type { Embedded, RenderEmbedded } from './embedded.js';
import type { HtmlClipboardData } from './clipboard.js';
import { useDocumentDrag } from './drag.js';
import type { HtmlDownloadHandler, HtmlDownloadRequest } from './download.js';
import type { HtmlDrop } from './drag.js';
import { syntheticClick, useFocusStops, useFocusableMarkup } from './stops.js';
import { readyFor } from './encoding.js';
import { useScriptedHtml } from './scripts/scripted.js';
import {
  SB_DOWNLOADS,
  SB_ORIGIN,
  SB_POPUPS,
  SB_PROPAGATES,
  SB_SCRIPTS,
  sandboxOfPolicy,
} from './scripts/sandbox.js';
import { linkTarget, navigableFor } from './scripts/target.js';
import { corsSetting, fontAllowed } from './scripts/script-origin.js';
import { isOwnAddress, NO_ADDRESS, originAt, serializedOrigin } from './url.js';
import type { DocumentOrigin } from './url.js';
import { embedderPolicyOf } from './scripts/coop.js';
import { trustworthy } from './fetch-metadata.js';
import type {
  ConsoleProperty,
  ConsoleResult,
  HtmlScripts,
  InternalHtmlProps,
  RemoteAsk,
} from './scripts/scripted.js';
import type { HandleInternals } from './scripts/host.js';
import type { MarginLength } from './paint.js';
import { useParsedOnceLaidOut, type ImageOutcome } from './parsed.js';
import type { ResourceRequest, ResourceResult } from './resources.js';

export {
  ELEMENT as HTMLVIEW_ELEMENT,
  HtmlViewNode,
  registerHtmlView,
} from './node.js';
export type {
  HtmlViewProps,
  IndicatedPart,
  OffsetRect,
  ScriptRequest,
} from './node.js';
export type { ElementScroll } from './layout/scroll.js';
export type { AccessibleElement } from './accessibility.js';
import type { AccessibleElement } from './accessibility.js';
export type {
  DomEventHandler,
  HtmlDomEvent,
  HtmlDomEventType,
} from './dom-events.js';
export type {
  AudioSource,
  ImageOrigin,
  ResourceRequest,
  ResourceResult,
  VideoSource,
} from './resources.js';
export type { ResourceClock, ResourceHop } from './resource-timing.js';
export type { BareField, ControlRect } from './controls.js';
export type {
  EmbeddedKind,
  EmbeddedRect,
  MediaRect,
  MediaState,
} from './media.js';
export type { RenderEmbedded } from './embedded.js';
export type {
  FieldSelection,
  FormEnctype,
  FormMethod,
  FormSubmission,
  SubmitContext,
} from './form.js';
export { formSubmission } from './form.js';
export { downloadSource } from './network.js';
export {
  acceptFilters,
  fileTypeOf,
  readHtmlFiles,
  useHtmlFilePicker,
} from './files.js';
export type { HtmlFile, HtmlFileRequest, HtmlPickFiles } from './files.js';
export type {
  ConsoleProperty,
  ConsoleResult,
  ConsoleValue,
  HtmlScripts,
  RemoteAsk,
  ScriptViewport,
} from './scripts/scripted.js';
export type {
  FetchRequest,
  FetchResponse,
  HtmlVisibility,
} from './scripts/host.js';
export type { AbortSignalLike } from './scripts/platform.js';
export { preloadHtmlScripts } from './scripts/hook.js';
export { HtmlSessionHistory } from './scripts/session.js';
export type {
  HtmlNavigationType,
  HtmlSessionEntry,
  HtmlSessionOptions,
  HtmlSessionRestore,
} from './scripts/session.js';
export { NO_WEBTRANSPORT } from './transport.js';
export type {
  HtmlWebTransport,
  WebTransportConnectRequest,
  WebTransportPriority,
  WebTransportReady,
  WebTransportSessionEvents,
  WebTransportSessionLike,
  WebTransportStats,
  WebTransportStreamEvents,
  WebTransportStreamLike,
  WebTransportStreamStats,
} from './transport.js';
export { NO_WEBSOCKET } from './socket.js';
export { memoryClipboard, useHtmlClipboard } from './clipboard.js';
export type { HtmlClipboard, HtmlClipboardData } from './clipboard.js';
export type { HtmlDragData, HtmlDrop } from './drag.js';
export { dispositionOf, downloadName, safeFilename } from './download.js';
export type {
  HtmlDownloadHandler,
  HtmlDownloadRequest,
  HtmlDownloadSource,
} from './download.js';
export type { HtmlPermissions, HtmlPermissionState } from './permissions.js';
export { memoryNotifications, useHtmlNotifications } from './notifications.js';
export { useHtmlWakeLock } from './wake-lock.js';
export type { HtmlWakeLock } from './wake-lock.js';
export type {
  HtmlPictureInPicture,
  HtmlPictureInPicturePicture,
  HtmlPictureInPictureSize,
  HtmlPictureInPictureVideo,
} from './picture-in-picture.js';
export { usePictureInPictureWindow } from './picture-in-picture-window.js';
export type {
  PictureInPictureWindow,
  PictureInPictureWindowOptions,
} from './picture-in-picture-window.js';
export type {
  HtmlXR,
  HtmlXRDevice,
  HtmlXRFrame,
  HtmlXRInput,
  HtmlXRMode,
  HtmlXRPicture,
  HtmlXRPose,
  HtmlXRSession,
  HtmlXRSessionEvents,
  HtmlXRView,
} from './webxr.js';
export type {
  HtmlDevices,
  HtmlBatteryStatus,
  HtmlShareData,
  HtmlSensors,
  HtmlSensorSource,
  HtmlSensorReading,
  HtmlSensorType,
  HtmlPressure,
  HtmlPressureSource,
  HtmlPressureState,
  HtmlGeolocation,
  HtmlGeolocationCoordinates,
  HtmlAbortSignal,
  HtmlDetectedBarcode,
  HtmlDetectedFace,
  HtmlDetectedText,
  HtmlIdle,
  HtmlShapeImage,
  HtmlShapes,
  HtmlIdleState,
  HtmlWallet,
  HtmlWalletRequest,
  HtmlLocalFont,
  HtmlContacts,
  HtmlFilePickers,
  HtmlPickedDirectory,
  HtmlPickedEntry,
  HtmlPickedFile,
  HtmlPickerRequest,
  HtmlContact,
  HtmlContactAddress,
  HtmlContactProperty,
  HtmlScreen,
} from './devices.js';
export type {
  HtmlBluetooth,
  HtmlBluetoothAdvertisement,
  HtmlBluetoothAttribute,
  HtmlBluetoothCharacteristic,
  HtmlBluetoothConnection,
  HtmlBluetoothConnectionEvents,
  HtmlBluetoothDevice,
  HtmlBluetoothProperty,
  HtmlBluetoothRequest,
} from './bluetooth.js';
export type {
  HtmlUsb,
  HtmlUsbAlternate,
  HtmlUsbConfiguration,
  HtmlUsbConnection,
  HtmlUsbDevice,
  HtmlUsbDeviceDescriptor,
  HtmlUsbEndpoint,
  HtmlUsbFilter,
  HtmlUsbInResult,
  HtmlUsbInterface,
  HtmlUsbIsochronousInResult,
  HtmlUsbIsochronousOutResult,
  HtmlUsbOutResult,
  HtmlUsbRequest,
  HtmlUsbSetup,
  HtmlUsbTransferStatus,
} from './usb.js';
// `devices.usb` over the `usb` package, an optional peer
export { nodeUsb } from './node-usb.js';
export type { NodeUsbOptions } from './node-usb.js';
export type {
  HtmlPayments,
  HtmlPaymentAnswer,
  HtmlPaymentApp,
  HtmlPaymentPicture,
  HtmlPaymentTransaction,
} from './payments.js';
// a software authenticator a host attaches through `devices.authenticators`
export { VirtualAuthenticator } from './webauthn.js';
export type {
  AuthenticatorProtocol,
  AuthenticatorTransport,
  VirtualAuthenticatorOptions,
  VirtualCredential,
} from './webauthn.js';
import type {
  HtmlDisplay,
  HtmlDisplayFeature,
  HtmlOrientationType,
  HtmlScreenOrientation,
  ViewportSegment,
} from './display.js';
export type {
  HtmlDisplay,
  HtmlDisplayFeature,
  HtmlOrientationType,
  HtmlScreenOrientation,
  ViewportSegment,
};
export { orientationAngle } from './display.js';
export { parseWindowFeatures } from './popups.js';
export type {
  HtmlNavigationSource,
  HtmlPopup,
  HtmlPopupFeatures,
  HtmlPopups,
  WindowFeatures,
} from './popups.js';
export type {
  HtmlNotification,
  HtmlNotificationEvents,
  HtmlNotifications,
  HtmlShownNotification,
} from './notifications.js';
export type {
  HtmlWebSocket,
  WebSocketConnectRequest,
  WebSocketConnectionLike,
  WebSocketEvents,
  WebSocketOpened,
} from './socket.js';
export { NO_WEBRTC, rtcError } from './rtc.js';
export type {
  HtmlWebRTC,
  RTCCandidateLike,
  RTCCapabilitiesLike,
  RTCCertificateLike,
  RTCCodecLike,
  RTCCodecParametersLike,
  RTCConnectRequest,
  RTCConnectionEvents,
  RTCConnectionLike,
  RTCDataChannelEvents,
  RTCDataChannelInitLike,
  RTCDataChannelLike,
  RTCDescriptionsLike,
  RTCDirectionLike,
  RTCEncodingLike,
  RTCErrorDetailLike,
  RTCErrorName,
  RTCHeaderExtensionChoice,
  RTCHeaderExtensionLike,
  RTCIceServerLike,
  RTCKeygenLike,
  RTCPriorityLike,
  RTCRtpParametersLike,
  RTCRtpSourceLike,
  RTCSessionState,
  RTCStatsLike,
  RTCTransceiverInit,
  RTCTransceiverLike,
  RTCTransceiverState,
  RTCTransportStateLike,
} from './rtc.js';
export {
  NO_MEDIA_DEVICES,
  idleSource,
  mediaError,
  toI420,
} from './media-devices.js';
export type {
  EchoCancellationMode,
  HtmlMediaDevices,
  MediaAudioData,
  MediaDeviceCapabilities,
  MediaDeviceDescription,
  MediaDeviceKind,
  MediaErrorName,
  MediaMode,
  MediaPermission,
  MediaPermissionRequest,
  MeteringMode,
  PhotoControlCapabilities,
  PhotoControls,
  PhotoControlSettings,
  PhotoPoint,
  PhotoRange,
  PhotoSettings,
  PhotoState,
  MediaRange,
  MediaSettings,
  MediaSourceEvents,
  MediaSourceLike,
  MediaVideoFrame,
  MediaVideoFormat,
  DisplayCapture,
  DisplayWants,
  ShownSource,
  StreamShown,
} from './media-devices.js';
export { fakeMediaDevices } from './fake-media.js';
export { coreMediaDevices, coreTrackSource } from './core-media.js';
export type { CoreMediaOptions } from './core-media.js';
export { gpuWebGL } from './webgl.js';
export { dawnWebGPU } from './webgpu.js';
export type { HtmlWebGPU } from './webgpu.js';
export { onnxWebNN } from './onnx.js';
export type { OnnxWebNNOptions } from './onnx.js';
export type {
  HtmlWebNN,
  HtmlWebNNContext,
  HtmlWebNNContextOptions,
  HtmlWebNNGraph,
  HtmlWebNNGraphDescription,
  HtmlWebNNOperand,
  HtmlWebNNOperator,
  WebNNDescriptor,
  WebNNOptions,
  WebNNSupport,
} from './webnn.js';
export type {
  HtmlGLCommand,
  HtmlGLContext,
  HtmlGLOptions,
  HtmlWebGL,
} from './webgl.js';
export type { FakeMediaDevices, FakeMediaOptions } from './fake-media.js';
export { linkTarget, navigableFor } from './scripts/target.js';
export type { Navigable } from './scripts/target.js';
export {
  HTML_USER_AGENT,
  HtmlNetwork,
  NetworkError,
  canPlayMedia,
  decodeText,
  defaultHtmlNetwork,
  escapeHtml,
  mixedContent,
  readDataUrl,
  resourceResult,
  schemeOf,
  sniffCharset,
  useHtmlNetwork,
  videoSource,
} from './network.js';
export {
  encodingOf,
  htmlTextDecoder,
  readyFor,
  sniffDocumentEncoding,
  sniffEncoding,
  sniffXmlEncoding,
} from './encoding.js';
export type { HtmlTextDecoder } from './encoding.js';
export { threadTransport } from './thread-transport.js';
export type { ThreadTransportOptions } from './thread-transport.js';
export type {
  DocumentResponse,
  HtmlDocumentHop,
  Fetched,
  HtmlNetworkActivity,
  HtmlNetworkOptions,
  HtmlNetworkSeams,
  HtmlPrefetchRequest,
  HtmlRequestKind,
  HtmlTransport,
  Loaded,
  PlatformPlays,
  PostData,
  ResourceKind,
} from './network.js';
export { BounceTracking } from './bounce-tracking.js';
export { HtmlClientHints } from './client-hints.js';
export type {
  HtmlClientHintValues,
  HtmlClientHintsOptions,
} from './client-hints.js';
export type { BounceTrackingOptions } from './bounce-tracking.js';
export {
  CookieJar,
  defaultPath,
  domainMatch,
  parseCookieDate,
  parseSetCookie,
  pathMatch,
  publicSuffixList,
} from './cookies.js';
export type {
  CookieContext,
  CookieInit,
  CookieJarOptions,
  CookieListItem,
  CookieSameSite,
  HtmlCookie,
  HtmlCookieStore,
  HtmlDocumentCookies,
  ParsedCookie,
  PublicSuffix,
} from './cookies.js';
export {
  MemoryStorageArea,
  STORAGE_QUOTA,
  defaultStorage,
  memoryStorage,
} from './storage.js';
export type {
  HtmlIdbBlobs,
  HtmlIdbCommit,
  HtmlIdbEntry,
  HtmlIdbMeta,
  HtmlIdbRange,
  HtmlIdbRecord,
  HtmlIdbStoreSchema,
  HtmlIndexedDB,
  HtmlStorage,
  HtmlStorageArea,
  HtmlStorageChange,
} from './storage.js';
export {
  CACHE_FILE,
  IDB_BLOBS_FILE,
  HtmlProfile,
  PROFILE_FILE,
  PROFILE_VERSION,
  WORKERS_FILE,
} from './profile.js';
export type { HtmlProfileHttpCache, HtmlProfileOptions } from './profile.js';
export type {
  HtmlCachedHead,
  HtmlCachedResponse,
  HtmlHttpCacheStore,
} from './http-cache.js';
export { HtmlServiceWorkers, memoryServiceWorkers } from './service-workers.js';
export type {
  HtmlServiceWorkerRecord,
  HtmlServiceWorkerRequest,
  HtmlServiceWorkerScript,
  HtmlServiceWorkerStore,
  HtmlServiceWorkerUpdateViaCache,
  HtmlServiceWorkerVersion,
  HtmlServiceWorkersOptions,
} from './service-workers.js';
export { memoryCaches } from './cache-storage.js';
export type {
  HtmlCacheAddition,
  HtmlCacheEntry,
  HtmlCacheRequest,
  HtmlCacheResponse,
  HtmlCacheStore,
} from './cache-storage.js';
export type { ComputedStyle, RootLook } from './css/style.js';
export type {
  MatchedRule as HtmlMatchedRule,
  RuleSource as HtmlRuleSource,
} from './css/cascade.js';
export type { SheetSource as HtmlSheetSource } from './css/parse.js';
export type { ViewportOverflow } from './css/cascade.js';
export type {
  AnyNode,
  ChildNode,
  Document,
  Element,
  HtmlChange,
  ParentNode,
  ShadowRoot,
  ShadowRootMode,
} from './dom.js';
export {
  isXmlType,
  appendChild,
  attachShadow,
  createElement as createHtmlElement,
  createText,
  parseFragment,
  removeNode,
  replaceNode,
  shadowRootOf,
} from './dom.js';

const h = React.createElement;

// The one side effect, at this component's own module scope — the rule the
// whole tree-shaking contract rests on (AGENTS.md).
registerHtmlView();

// --- props -----------------------------------------------------------------

/** What the document may do to the outside world. Nothing, by default. */
export interface HtmlProps {
  /** The HTML. Append to it as chunks stream in. */
  source: string;
  /**
   * A document to draw in place of parsing `source`, which is then not
   * read: one a host holds and changes, as a browser holds a frame's
   * document a page writes into. Its changes are told through the handle's
   * `refresh`, as a script's are. A browser draws an `<iframe>` with it
   * (`renderEmbedded`).
   */
  document?: Document;
  /**
   * What `source` was served as, a MIME type (default `text/html`). An XML
   * type — `application/xhtml+xml`, `image/svg+xml`, `text/xml`, anything
   * `+xml` — reads it by XML's rules and not HTML's: no element is implied,
   * moved or dropped, names keep their case, and a document that is not
   * well-formed is an error and nothing of it. An XML document is read once
   * all of it is here, so for one `partial` defaults to false.
   */
  contentType?: string;
  /**
   * Whether more source may still arrive (default true, matching
   * `<Markdown partial>`). While true the parser is left open and a `source`
   * that extends the last one is written as a delta, so the nodes already
   * parsed keep their identity and their layout. Set false when the stream
   * ends.
   *
   * False ends the parse, and that is final: a later `source` re-parses even
   * when it extends the last one. An editor handing over the whole document
   * on every keystroke wants the default.
   */
  partial?: boolean;
  /** Mouse selection, Ctrl+A / Ctrl+C, PRIMARY. Default true. */
  selectable?: boolean;
  /**
   * Whether the document's CSS animations and animated images run. Default
   * true. False draws each animation as it stands once it has run one
   * iteration at no length — the frame it ends on where it fills forwards
   * — and each animated GIF or WebP at its first frame, which is what a capture
   * that has to come out the same every time wants. It does not answer
   * `(prefers-reduced-motion: reduce)`: the page held at rest is the one
   * that animates, under `no-preference`, and `reducedMotion` says which
   * page that is.
   */
  animate?: boolean;
  /**
   * Whether the desktop has asked for less motion, which
   * `@media (prefers-reduced-motion)` is answered from: true takes the
   * page's `reduce` branch, false its `no-preference` one. Default: the
   * desktop's own setting, `useSystemAppearance().reducedMotion` — macOS's
   * Reduce motion, GNOME's animations switch — followed as it changes, as
   * a browser follows it. Set it where the application decides instead: a
   * preference of its own, or a capture that has to come out the same on
   * every machine.
   */
  reducedMotion?: boolean;
  /**
   * The screen the document is on, where it folds: its posture, and the
   * folds or hinges across the viewport (`HtmlDisplay`). `device-posture`,
   * `horizontal-` and `vertical-viewport-segments`, the
   * `viewport-segment-*` environment variables, `viewport.segments` and
   * `navigator.devicePosture` are answered from it, as on a folding phone.
   * Default: a flat screen of one piece. A frame's document is told none
   * of it (CSS Viewport Segments 1, 6).
   */
  foldingScreen?: HtmlDisplay;
  /**
   * How the screen the document is on is turned (`HtmlScreenOrientation`):
   * what `screen.orientation` says, its `change` heard as this changes, and
   * the frame a motion sensor made with `referenceFrame: 'screen'` turns its
   * readings into. A desktop's display, landscape at 0, where it is not
   * given. It moves nothing the layout reads.
   */
  screenOrientation?: HtmlScreenOrientation;
  /**
   * The colour scheme a document that does not say which it is drawn in —
   * `color-scheme: normal`, the initial value — is drawn in: the user
   * agent's default (CSS Color Adjust 1, 2.1). Default: the palette's, since
   * the palette is this renderer's look, so a document dropped into a dark
   * application is drawn dark. A host that shows the web as a browser does
   * sets `'light'`: every browser draws a page that says nothing about its
   * scheme light, on white, whatever the reader prefers — and its form
   * controls light, in a browser's colours rather than a dark palette's
   * widgets. The palette still
   * answers `@media (prefers-color-scheme)` and the scheme `light dark`
   * takes, which are the reader's preference.
   */
  defaultColorScheme?: 'light' | 'dark';
  /**
   * The colour scheme the reader prefers, which `@media
   * (prefers-color-scheme)`, `matchMedia` and a `light dark` scheme are
   * answered from. Default: the palette's — the application's own scheme.
   * A host that emulates a reader sets it: a browser's
   * `Emulation.setEmulatedMedia` (the example browser's remote debugging),
   * or a capture that has to come out the same on every machine. A frame's
   * document is told its element's scheme, whatever this says.
   */
  preferredColorScheme?: 'light' | 'dark';
  /** Extra author stylesheets, applied after the document's own. */
  stylesheet?: string | string[];
  /**
   * The encoding the host decoded `source` from, as a label (`'shift_jis'`,
   * `'windows-1251'`). A stylesheet `onResource` hands over as bytes, with no
   * byte order mark, charset or `@charset` of its own, is decoded with it, as
   * CSS says a sheet is in its document's encoding. It is what a page reads
   * in `document.characterSet`, what a form with no `accept-charset` is sent
   * in, and what a URL's query is written in where a page's script resolves
   * one. Default UTF-8.
   */
  charset?: string;
  /**
   * The URL the document came from. Given one — or a document with an
   * absolute `<base href>` — every URL the document names reaches
   * `onResource` and `onLink` absolute: resolved against its `<base href>`
   * or this, and a `url()` in a linked stylesheet against the stylesheet's
   * own URL, as a browser resolves it. Absent, URLs are handed over as the
   * document wrote them.
   *
   * Nothing is fetched because of it: it says where relative URLs point,
   * and `onResource` still decides whether anything goes there.
   *
   * Its fragment names the document's `:target`: the element whose id it
   * is, or the `<a>` it is the name of. A host that follows a link to
   * `#section` passes the same URL with that fragment, which resolves
   * nothing differently and restyles only where a rule tests `:target`;
   * a document with no URL can be given a fragment alone, `'#section'`.
   */
  baseUrl?: string | null;
  /**
   * An external resource is wanted — an `<img src>`, a `<link rel=stylesheet>`
   * or an `@import`, or a font an `@font-face` declares and the document
   * uses. Return the bytes or the text, or a promise of them, or `null` to
   * decline. A stylesheet's bytes are decoded as CSS says, from the
   * `charset` the protocol named, if the host passes it on, and its `url`,
   * if the host passes that, is where it came from after redirects.
   *
   * A `<video>`'s source is asked for as `kind: 'video'` — its `src`, or
   * each `<source>` whose `media` holds — with the `type` its `<source>`
   * gives: answer `{ kind: 'video', src }` for core's
   * `<video>` to play with the platform's player — where
   * `useSupports('mediaPlayback')` says there is one — or `{ kind: 'video',
   * frames }` with a `VideoFrames` sink the host decodes it into. Declined,
   * the next `<source>` is asked for, and with none left the video is its
   * poster.
   *
   * **Absent, nothing loads.** This component has no network and no
   * filesystem of its own; images render as a frame, linked stylesheets are
   * skipped, videos show their posters and text is set in the fonts the
   * system has. The host is the one that knows its cache, its proxy and
   * whether this document is trusted.
   */
  onResource?: (
    request: ResourceRequest,
  ) => Promise<ResourceResult | null> | ResourceResult | null;
  /**
   * A `<script>` was found. Handed over **unparsed and unevaluated** — the
   * type, the `src`, the text, the element — for an application that brings
   * its own engine. Nothing here reads it. Called while the element is
   * reading its props, so a host queues the script and runs it later —
   * after `onParsed`, once the handle's `scriptsUnblocked` says the sheets
   * before it are in — rather than in the callback.
   */
  onScript?: (script: ScriptRequest) => void;
  /**
   * Run the document's scripts, in an engine of this package's — a
   * `node:vm` context a document, with a DOM over the one drawn here,
   * frames, workers, a canvas and `fetch` — loaded the first time a
   * document turns it on. `true` takes a default for every seam; an object
   * overrides any of them (`HtmlScripts`). **Default off**, and nothing runs.
   *
   * What the scripts load still goes through the application: a `<script
   * src>` and the modules it imports through `onResource`, as `kind:
   * 'script'`; a page's own requests through `scripts.fetch`, and nowhere
   * without one. `useHtmlNetwork(url)` supplies both.
   *
   * It runs where a page's `import()` stays in its context: Bun, and Node
   * 20, or 24 and later, started with `--experimental-vm-modules`.
   * Elsewhere the document is drawn as with JavaScript off, and a warning
   * says why (`preloadHtmlScripts`). **Not a sandbox against a hostile
   * page** — see "Scripts" in the docs. Turning it on or off makes a new
   * document, as a browser reloads a page for its switch.
   */
  scripts?: boolean | HtmlScripts;
  /**
   * The headers of the response the document came in, for what it says of
   * itself whether or not its scripts run: a `Content-Security-Policy`'s
   * `sandbox`, which takes from it what its tokens do not give back — a form
   * sent (`allow-forms`), a link that opens a window (`allow-popups`), a
   * download (`allow-downloads`), `autofocus` (`allow-scripts`) — and makes
   * what it loads a document of no origin's (`allow-same-origin`). Where its
   * scripts run, `scripts.headers` says the same, and is read first. And a
   * `Content-Language`, the document's language where no `lang` and no
   * `<meta http-equiv="content-language">` says one (HTML 3.2.6.2), which
   * `:lang()` matches by.
   */
  headers?: [string, string][];
  /**
   * The headers of the Early Hints response (a 103, RFC 8297) the
   * document's navigation kept (`HtmlNetwork`'s `document` answers them as
   * `earlyHints`): each `rel=preload` of its `Link` is asked for as the
   * response's own `Link` preloads are, held to the 103's own policies, and
   * timed as `initiatorType: "early-hints"`. Where scripts run,
   * `scripts.earlyHints` says the same, and is read first. Default: none.
   */
  earlyHints?: [string, string][];
  /**
   * Which links the user has visited: asked of each `<a>` and `<area>` with
   * an `href`, given its URL resolved against the document's base, and true
   * where it is in the user's history. A visited link, and what is inside
   * one, is drawn in the colours its `:visited` rules give it, and in those
   * alone (Selectors 4, 8.2). Nothing a page can read differs:
   * `getComputedStyle`, `matches(':visited')` and every other answer to a
   * script are those of an unvisited link, as in every browser. Default:
   * none is visited, since this component keeps no history of its own.
   */
  visitedLinks?: (url: string) => boolean;
  /**
   * Whether the host runs the document's scripts: an application that
   * brings an engine says so, and the document is drawn as a browser draws
   * one that runs JavaScript — a `<noscript>` is drawn as nothing, nothing
   * in it is asked for through `onResource` or handed to `onScript`, and
   * `@media (scripting: enabled)` holds. **This component runs nothing
   * either way.** Default false: a `<noscript>` is drawn, as it is with
   * JavaScript off.
   */
  scripting?: boolean;
  /**
   * Something happened to the document, before this component does what it
   * does about it: a `click` before a link is followed, a button pressed or
   * a box ticked; a `keydown` before a field types it; a `submit` before
   * the entries are built and `onSubmit` is called; `input`, `change`,
   * `focusin`, `focusout`, `toggle` as they happen. Synchronous, and
   * returning `false` from it cancels an event that can be — the page's
   * `preventDefault()`. "Events before their defaults" in the docs has
   * the order.
   */
  onDomEvent?: DomEventHandler;
  /** The parse has ended: every element is in the tree. Once a document,
   *  a microtask after the source that ended it, or after core first lays
   *  the element out where that is later — when a host runs the scripts it
   *  was handed, each once the sheets before it are in
   *  (`scriptsUnblocked`), and then tells `DOMContentLoaded`. Held for the
   *  layout because a script measures the document, and a browser lays a
   *  page out at its viewport's width before one does. */
  onParsed?: () => void;
  /** Everything the document asked for has arrived or failed — counted
   *  from its first complete layout, since a background, a font or a
   *  chosen image source is asked for only as one finds it — but for a
   *  lazy image, which holds no `load`. Once a document: `load`'s moment. */
  onLoaded?: () => void;
  /**
   * A link was activated. Absent means clicks do nothing: this component
   * never navigates by itself. The `href` is resolved against the
   * document's base where it has one (`baseUrl`), and as written where not.
   */
  onLink?: (href: string, ev: X11MouseEvent<DrawnNode>) => void;
  /** The parsed document, each time it is re-parsed — the DOM handle. */
  onDocument?: (document: Document) => void;
  /**
   * A form control changed, or a `<button>` was pressed — reported with its
   * `value`. The element is the one in the DOM, so a handler that wants to
   * keep the value writes it back with `setAttribute`-shaped mutation and
   * calls the handle's `refresh()`.
   */
  onControlChange?: (element: Element, value: string | boolean) => void;
  /**
   * A form was submitted — a submit button pressed, or Enter in one of its
   * text fields. Handed over as the request it makes: the method, the URL
   * (resolved as `onLink`'s `href` is, and for a GET with the form's entries
   * as its query), a POST's encoded body and its content type, and the
   * entries themselves. Absent means submitting does nothing: this
   * component never sends anything by itself, any more than it navigates.
   */
  onSubmit?: (submission: FormSubmission) => void;
  /**
   * Ask the user for files: a press on an `<input type=file>`, its label or,
   * under a gesture, a script's `click()`. Default: none, and a file input
   * opens nothing. `useHtmlFilePicker()` is core's file dialog.
   */
  onPickFiles?: HtmlPickFiles;
  /**
   * A page asked to have something saved: an `<a download>` of its own
   * origin, or of a `blob:` or `data:` URL it made. Default: none, and such a
   * link is a link like any other, since a component that shows a page writes
   * nothing to a disk for it. `HtmlNetwork.download` reads what it names.
   */
  onDownload?: HtmlDownloadHandler;
  /**
   * Read what another application dropped on the document, for a page's
   * `drop`: `readHtmlFiles` is one. Default: none, and nothing from outside
   * the process lands on it. A drag from one element of a document to another
   * needs none of this.
   */
  onDropFiles?: (paths: string[]) => Promise<readonly HtmlFile[]>;
  /**
   * How the document asks to be scrolled: the `overflow` its root element
   * gives the viewport, or its `<body>` where the root's is `visible` (CSS
   * Overflow 3, 3.3), as a viewport uses it — `visible` is `auto` there and
   * `clip` is `hidden`. Reported once the document is first laid out, and
   * again when a build changes it.
   *
   * The viewport is the host's: whatever box scrolls this component. The
   * element lays the root and the body out as `visible` either way, and
   * does nothing with the answer itself. A host that shows the web as a
   * browser does hides the scrollbar of an axis that is `hidden` and lets
   * the reader scroll it with neither the wheel nor the keys, though a
   * link to a fragment still scrolls there — what Acid2's `html { overflow:
   * hidden }` asks of it.
   */
  onViewportOverflow?: (overflow: ViewportOverflow) => void;
  /**
   * A scroll container in the document scrolled — under the wheel, or by
   * the handle's `scrollElementTo` — told once it is drawn where it went:
   * what a page hears as the element's `scroll`. See [Scroll
   * containers](docs/components/html.md#scroll-containers). A
   * `<textarea>`'s text scrolled in its widget is told the same way.
   */
  onElementScroll?: (element: Element) => void;
  /**
   * What a `<canvas>` shows, drawn in its content box as an `<img>` is, in
   * its place in the paint order: an image the context's `drawImage`
   * takes — an ntk `Image` of the canvas's pixels — or null for nothing.
   * Nothing runs a page's script here, so the pixels are the host's; the
   * handle's `canvasChanged` says when they change. See [Embedded
   * content](docs/components/html.md#embedded-content).
   */
  canvasImage?: (element: Element) => unknown | null;
  /**
   * Whether `canvasImage`'s picture lets nothing behind it show: a WebGL
   * context with no alpha. A player under one that covers it is hidden, and
   * nothing is painted over it again.
   */
  canvasOpaque?: (element: Element) => boolean;
  /**
   * A layer surface (react-x11's `createLayerSurface`) a canvas's frames
   * are drawn into, where there is one: the document offers the canvas to
   * the presenter as a part that shows it, and leaves a hole for it, so a
   * frame the page draws reaches the screen with no composite of its pixels
   * over the window's.
   */
  canvasLayer?: (element: Element) => { readonly surface: unknown } | null;
  /**
   * What to show in an `<iframe>`, a `<canvas>`, or an `<embed>` or an
   * `<object>` that shows no image: called with where the element's content
   * box is, in this component's space, and what it returns is mounted
   * there, filling it, beside the document as a `<video>`'s player is —
   * cut by what clips the element, faded as it is
   * faded, and kept mounted, the same node, while the element moves.
   * Nothing is loaded or drawn for one by this component: absent, or
   * answering null, the box is the empty one the document lays out. A
   * browser mounts another `<Html>` with the frame's document in it.
   */
  renderEmbedded?: RenderEmbedded;
  /** Base text style. Defaults: theme `fontSize` (14), `sans-serif`. */
  fontSize?: number;
  fontFamily?: string;
  /** Code font: the face the UA sheet sets code in, which stands for the
   *  generic `monospace` there as a browser's fixed-width font does, at
   *  that generic's smaller size. Default `'monospace'` — there is no theme
   *  token for it. */
  monoFamily?: string;
  /** Selection band fill. Default: theme accent at 35% opacity. */
  selectionColor?: string;
  /**
   * How the document's scrollbars are laid out. `'overlay'`, the default,
   * draws a thin bar over what scrolls and takes no room, as core draws a
   * pane's. `'classic'` is a browser's with its scrollbars always shown: a
   * bar 15 CSS pixels wide beside the content, which is laid out in what it
   * leaves, with a track of its own, `scrollbar-gutter` keeping room for one
   * that does not show. The viewport has them too, drawn by the document at
   * the edges of the pane that scrolls it, so give that pane
   * `scrollbar={false}`. See [Scroll
   * containers](docs/components/html.md#scroll-containers).
   */
  scrollbars?: 'overlay' | 'classic';
  /** The root `<box>`'s style. */
  style?: Style | Style[];
  /**
   * A handle on the element — what `useHtmlHandle()` supplies. React 19
   * takes `ref` as an ordinary prop on a function component, so it is
   * declared here rather than needing `forwardRef`; it is forwarded to
   * `<htmlview>`, so what lands in it is the node that owns the document.
   */
  ref?: React.Ref<unknown>;
  'data-testname'?: string;
}

/** A scroll control as a pseudo-element's name (CSS Overflow 5): a
 *  `::scroll-button()` by its direction, a `::scroll-marker` and the
 *  `::scroll-marker-group`. */
export type ScrollPseudo =
  | 'column'
  | 'scroll-marker'
  | 'scroll-marker-group'
  | `scroll-button(${string})`;

/** A highlight pseudo-element as `HtmlHandle.computedStyle` names it,
 *  without its colons: a custom highlight's by its name, unescaped. */
export type HighlightPseudo =
  | 'selection'
  | 'target-text'
  | 'spelling-error'
  | 'grammar-error'
  | 'search-text'
  | `highlight(${string})`;

/** What an application holds to read or change the document it rendered. */
export interface HtmlHandle {
  /** The live DOM. Mutable: this is domhandler's tree, and `domutils` speaks
   *  it, as do the helpers this module re-exports. */
  readonly document: Document | null;
  /**
   * The DOM changed — restyle, re-lay-out and repaint.
   *
   * Explicit rather than observed, and that is the trade the component makes
   * on purpose: watching a plain object graph for mutations costs a proxy per
   * node, which would tax the static render that this is built to make fast
   * in order to speed up the path it is not.
   *
   * Told what changed — every change since the last `refresh`, shaped as a
   * `MutationObserver` reports them (`HtmlChange`) — it restyles only the
   * elements a selector that tests what changed can reach: a class
   * toggled on a menu restyles the menu and what is in it, and an inline
   * style moving a box positioned out of the flow repaints where it was
   * and is. Without them, every element is styled again, which is always
   * right and costs what a first rendering does.
   */
  refresh(changes?: readonly HtmlChange[]): void;
  /** The element under a point, in the window's coordinates — of the
   *  document as it is now: one changed and `refresh()`ed is laid out
   *  first, as `elementRect` lays it out, and one the pane around the
   *  element has scrolled is read where the scroll has it, before the
   *  frame that draws it there. */
  elementAt(x: number, y: number): Element | null;
  /** The link under a point, in the window's coordinates — resolved, as
   *  `onLink` is handed one — for a status bar, or a menu on a link. */
  hrefAt(x: number, y: number): string | null;
  /**
   * Where an element is, in logical pixels from the document's top left:
   * the space the offset of a box scrolling the document is in, so a link
   * to `#section` is `scroller.scrollTo({ y: handle.elementRect(el).y })`.
   * A block's border box; an inline element's across its fragments, padding
   * and border included, as `getBoundingClientRect` measures it, and as
   * tall as its lines. A box fixed to the viewport, and what is in it, is
   * where the scroll of the pane around the element draws it — where the
   * pane is scrolled now, before the frame that draws it there. Null for an
   * element with no box.
   */
  elementRect(element: Element): Rect | null;
  /**
   * Where the fragment of `baseUrl` points, laid out first, for the host to
   * scroll there as a browser scrolls to a URL's fragment: the text its
   * text directives name (`#:~:text=…`), around all its lines, which a
   * browser scrolls to the middle of the viewport, or else the element it
   * names, whose top goes to the top — `scroller.scrollTo({ y: rect.y })`,
   * in `elementRect`'s coordinates. Null where it points at neither. See
   * [Text fragments](docs/components/html.md#text-fragments).
   */
  indicatedPart(): IndicatedPart | null;
  /**
   * Where an element is as `offsetParent`, `offsetLeft`, `offsetTop`,
   * `offsetWidth` and `offsetHeight` measure it (CSSOM View 7), laid out
   * first: its offset parent — the nearest positioned or transformed
   * element around it, or a `<td>`, a `<th>` or a `<table>` around one
   * that is not positioned, or the `<body>` — and its border edge from that
   * one's padding edge, in logical pixels, where layout put it before any
   * transform or scroll moved it. Null for an element with no box.
   */
  offsetRect(element: Element): OffsetRect | null;
  /**
   * What an assistive technology is told of an element: its computed role,
   * by the names WebDriver's Get Computed Role answers (`generic` for one
   * with none), and its accessible name, by accname 1.2 and HTML-AAM —
   * what the document's focus stops and form widgets hand the platform's
   * accessibility tree. Laid out first; null with no document.
   */
  accessibility(element: Element): AccessibleElement | null;
  /**
   * Where a scroll container in the document is scrolled to, how far it can
   * be and its scrollport, in CSS pixels, laid out first — `scrollTop`,
   * `scrollHeight`, `clientHeight` and their kin. Null for an element that
   * is no scroll container: one whose `overflow` is `visible` or `clip`,
   * or that has no box.
   */
  scrollState(element: Element): ElementScroll | null;
  /** A `<canvas>`'s picture changed (`canvasImage`): repaint it. */
  canvasChanged(
    element: Element,
    alphaVersion?: number,
    rect?: number[] | null,
  ): void;
  /**
   * Tell a `<video>`'s player what a script asked of it: `paused` for
   * `play()` and `pause()`, `muted`, `volume`, `playbackRate`, and
   * `currentTime` to seek. Kept for the element, so a player mounted later
   * is told it too; a field never set is what the markup says — `autoplay`
   * plays it from the start, and the `muted` attribute mutes it.
   */
  setMediaState(element: Element, state: MediaState): void;
  /**
   * Draw an animation a page's script made (`Element.animate()`): its
   * effect, as the JSON `<Html scripts>`' realm describes it, and where its
   * time is (`css/scripted.ts`), by an id that is its composite order; or,
   * with either null, take it off the element.
   */
  setScriptAnimation(
    element: Element,
    id: number,
    effect: string | null,
    play: string | null,
  ): void;
  /**
   * The sheets a page's script adopted on its document
   * (`document.adoptedStyleSheets`), as text, applied after the document's
   * own at once: a script that adopts one reads what it styles in the same
   * task. They stand until the next render hands the view its `stylesheet`.
   */
  adoptSheets(sheets: readonly string[]): void;
  /**
   * What an animation's `commitStyles()` writes: the values `properties`
   * come to on the element now, those animations made after `id` left out,
   * as `prop\u0000value` pairs joined by `\u0001`; null where the element
   * is not rendered.
   */
  scriptAnimationValues(
    element: Element,
    id: number,
    properties: readonly string[],
  ): string | null;
  /**
   * Scroll a scroll container to an offset in CSS pixels, either axis left
   * where it is where it is left out, kept within how far it can be — as a
   * script sets `scrollTop` or calls `scrollTo`. Answers where it came to,
   * or null for an element that is no scroll container. `onElementScroll`
   * is told where it moved.
   */
  scrollElementTo(
    element: Element,
    to: { x?: number; y?: number },
    /** A relative scroll, `scrollBy()`'s, which a snap container snaps
     *  in the direction it went; `step` for a step of a smooth one before
     *  its last, which goes that way and does not snap. */
    relative?: boolean | 'step',
    /** The element the scroll brings into view — `scrollIntoView()`'s,
     *  a fragment's — lined up as its `scroll-snap-align` says where it
     *  is one of the container's snap areas. */
    target?: Element | null,
    /** Whether the page named the alignment `target` comes in with, which
     *  a container that does not snap keeps, its `scroll-snap-align`
     *  aside. */
    named?: boolean,
  ): { x: number; y: number } | null;
  /** The document's `<title>`, if it had one. */
  readonly title: string | null;
  /** The URL the document's relative URLs resolve against — its
   *  `<base href>`, or `baseUrl` — or null where it has none. */
  readonly base: string | null;
  /**
   * An element's style as `getComputedStyle` reads it, laid out first:
   * the properties a script reads, by name, lengths in CSS pixels and
   * colours as `rgb()`. `pseudo` asks for a `::before` or an `::after`, and
   * is null where no rule gives the element one; a block's
   * `first-line` or `first-letter`, the style it would have with no rule
   * where none reaches it; for a highlight
   * pseudo-element — `selection`, `target-text`, `spelling-error`,
   * `grammar-error` or `highlight(name)`, the name unescaped — as though
   * that highlight were the one active (CSS Pseudo 4, 7.3); or, for the
   * root element, for one of a view transition's pseudo-elements, written
   * without its colons — `view-transition-group(name)`. A file input's
   * `file-selector-button` is its button's, a text field's `placeholder` its
   * hint's, a select's `picker(select)` its picker's, and any other
   * element's its own.
   */
  computedStyle(
    element: Element,
    pseudo?:
      | 'before'
      | 'after'
      | 'backdrop'
      | 'marker'
      | 'first-line'
      | 'first-letter'
      | 'file-selector-button'
      | 'placeholder'
      | 'picker(select)'
      | 'checkmark'
      | 'picker-icon'
      | ScrollPseudo
      | HighlightPseudo
      | `view-transition${string}`
      | null,
  ): Record<string, string> | null;
  /**
   * A custom property's computed value, as `getComputedStyle` reads it by
   * its name, case and all: every `var()` in it replaced, and the empty
   * string where nothing sets it. Asked by its name because a theme sets
   * hundreds of them on the root, which every element inherits. Null for
   * an element the document has not styled.
   */
  customProperty(
    element: Element,
    name: string,
    pseudo?:
      | 'before'
      | 'after'
      | 'marker'
      | 'first-line'
      | 'first-letter'
      | ScrollPseudo
      | HighlightPseudo
      | null,
  ): string | null;
  /**
   * Whether a media query holds for the document, as `matchMedia` answers:
   * from the same width, viewport height, scale, colour scheme, preference
   * for motion and scripting its own `@media` rules are matched against.
   * False with no document.
   */
  matchMedia(query: string): boolean;
  /**
   * Whether the document's first rendering still waits on a head stylesheet
   * or an import of one (HTML, "render-blocking"). The page's animation-frame
   * loop asks this so a pending sheet holds rAF as `blocking=render` does.
   * False with no document.
   */
  renderBlocked(): boolean;
  /**
   * Settled once no style sheet holds back a script the parser met (HTML,
   * "has a style sheet that is blocking scripts"): of the sheets the parse
   * made, those before `script` in the document — or all of them, for a
   * deferred script or a module — each while its `media` holds, a
   * `<link rel=stylesheet>` until its `load` or `error` is told and a
   * `<style>` until what it imports is in. A host runs such a script once
   * this settles, so it reads the document as those sheets style it.
   * Settled at once with no document.
   */
  scriptsUnblocked(script?: Element | null): Promise<void>;
  /**
   * Ask the document whether it may be left, before the host goes to
   * another — a typed address, Reload, a tab closed — as a browser asks
   * (HTML 7.4.2.4): with `scripts` on, its `beforeunload` is told, and it
   * stays only where it asks to be confirmed, the user has pressed or typed
   * in it, and `scripts.promptToUnload` says to stay. True to leave it, and
   * true with no scripts. A navigation the page starts itself is asked as
   * it starts, and a document left without asking hears its
   * `beforeunload` as it goes, with nothing it can keep.
   */
  beforeUnload(): boolean;
  /**
   * Run what a console typed in the document's realm, as the page's own
   * code at its global scope — `var`s and functions it declares are the
   * window's — and answer what it came to, or threw, written out as the
   * page's `console.log` writes a value. Only the string crosses: nothing
   * of the page's is handed to the host. Null where the document runs no
   * scripts (`scripts` off, or its engine not loaded yet).
   */
  evaluate(code: string): ConsoleResult | null;
  /**
   * A level of an object `evaluate` came to (`ConsoleValue.id`): its own
   * properties, each described as a result is — a getter left unread, as
   * an `accessor` — a map's and a set's entries as `[[Entries]]`, and its
   * prototype as `[[Prototype]]`, each an object of its own to read a
   * level of. The page's realm keeps the newest five hundred such objects;
   * null for one it no longer keeps, or with no scripts.
   */
  inspectValue(id: number): ConsoleProperty[] | null;
  /** Let go of every object the page's realm kept for `inspectValue`: a
   *  console cleared. */
  releaseValues(): void;
  /**
   * What a remote debugging client asks the document's realm, answered in
   * the Chrome DevTools Protocol's shape, as JSON: `{ result }`, a
   * `RemoteObject`, or `{ exceptionDetails }` — run as the page's own code
   * at its global scope, as `evaluate` runs a console's. An object comes
   * back by value where `returnByValue` asks, and otherwise by an
   * `objectId` the realm keeps until a `release` lets it go; a promise
   * `awaitPromise` asks for is what it settles to. Null where the document
   * runs no scripts, or the realm went before a promise settled. This is
   * the seam the example browser's remote debugging stands on
   * (`examples/browser/remote/`).
   */
  evaluateScript(ask: RemoteAsk): Promise<string | null>;
  /**
   * WebDriver's Generate Test Report (Reporting API 1, 9.1), which automation
   * asks of a document: a report of type `test`, its body `{ message }`, that
   * the document's `ReportingObserver`s hear and that is sent to the
   * `default` group of its `Reporting-Endpoints` where it names one. False
   * where the document runs no scripts.
   */
  generateTestReport(message: string): boolean;
  /**
   * The classes, or the ids, that would bring one more of the document's
   * rules onto an element were it to carry them, besides those it has: a
   * name a rule's subject asks for, where the rule's whole selector matches
   * the element with it — under the media as they hold now, and with the
   * pointer and the focus wherever the rule wants them. What a developer's
   * tools offer as a class or an id is typed. The element is not changed,
   * and nothing the document keeps is. Sorted; empty with no document.
   */
  namesThatStyle(element: Element, attribute: 'class' | 'id'): string[];
  /**
   * The rules that match an element, as a developer's tools list them: its
   * own `style` first, then its tree's rules in the order they win — the
   * author's before the user agent's, a later layer before an earlier, the
   * more specific first and of two alike the later — and HTML's
   * presentational hints, each with its declarations as written and the
   * media it is under. Under the media as they hold, the pointer and the
   * focus where they are. Which declaration wins a property is the
   * reader's to work out from the order, `!important` turning it round.
   * A rule from a sheet says where it was written (`source`).
   */
  matchedRules(element: Element): HtmlMatchedRule[];
  /**
   * The sheets the document is styled by, a `@import`ed one and a shadow
   * tree's among them, each with the text it was parsed from: what a
   * rule's `source.sheet` is, for as long as the sheets read the same.
   */
  styleSheets(): HtmlSheetSource[];
  /**
   * What a form control holds, as a script reads it: what was typed into a
   * field or its markup's value where nothing was, the option a `<select>`
   * shows, whether a checkbox or a radio is checked. Null for what is no
   * control. The `value` attribute is the field's default, and stays as the
   * markup wrote it.
   */
  controlValue(element: Element): string | boolean | null;
  /** Set what a control holds, as a script sets `value` or `checked`: no
   *  event, and a field's widget shows it where it is, its focus kept. A
   *  boolean is a checkbox's or a radio's checkedness. False for what is no
   *  control, and for a boolean handed any other. */
  setControlValue(element: Element, value: string | boolean): boolean;
  /**
   * A text field's selection, as a script reads `selectionStart`,
   * `selectionEnd` and `selectionDirection` (HTML 4.10.5.2.10): offsets
   * into what it holds in UTF-16 code units, and the end the caret's but
   * for `'backward'`. Its widget's, where core's field says (react-x11
   * with `setSelectionRange` on a `<textinput>`), and else the last set —
   * a caret at the end of its text where none was. Null for what is no
   * text field.
   */
  controlSelection(element: Element): FieldSelection | null;
  /**
   * Select in a text field, as a script's `setSelectionRange` does: the
   * offsets clamped to what it holds, the start to the end, and no event.
   * Its widget shows it while it has the focus, where core's field takes
   * a selection; and it is kept for the widget mounted next. False for
   * what is no text field.
   */
  setControlSelection(
    element: Element,
    start: number,
    end: number,
    direction?: FieldSelection['direction'],
  ): boolean;
  /**
   * Scroll a text area as a page's `scrollLeft` and `scrollTop` do, in its
   * own pixels from its start, each axis left where it is undefined: its
   * widget scrolls, a line across only where it does not wrap, and a line
   * scrolled to its end is cut by no `text-overflow` mark. False where no
   * widget that scrolls is mounted for it.
   */
  scrollControl(element: Element, x?: number, y?: number): boolean;
  /**
   * How far a text field has scrolled what it holds, as a page's
   * `scrollLeft` and `scrollTop` read it: from where its text starts, and
   * negative where that runs left or up the page. An unfocused field of one
   * line shows its start. Null for what is no text field, or has no widget.
   */
  controlScroll(element: Element): { x: number; y: number } | null;
  /** What another application is dragging over the document, for a host
   *  that takes drops for it, as one of a `<Frame>` pane does: whether what
   *  is under it takes the drop. A drag from another application reaches the
   *  document by itself where it has a window of its own. */
  dragOver(drop: HtmlDrop): boolean;
  /** It left. */
  dragLeave(): void;
  /** It was dropped, with its `paths` and its `text`, which the document
   *  reads through `onDropFiles`: whether a page took it. */
  dropHere(drop: HtmlDrop): Promise<boolean>;
  /**
   * Drop a control's picker, as a script's `showPicker()` does once it is
   * allowed to: a drop-down `<select>`'s menu, which its widget drops
   * where core's `<Select>` takes `open` (react-x11 with the select's open
   * state), or a date, a time, a month, a week or a `datetime-local`
   * input's calendar or columns; `:open` matches either while it is down.
   * No focus moves. False where nothing drops: a list box, a disabled or
   * read-only control, an `<input>` of any other type, or an older core's
   * select.
   */
  showPicker(element: Element): boolean;
  /** Shut whatever control's picker is down: an auto popover or a dialog a
   *  page shows hides it. */
  hidePickers?(but?: Element): void;
  /** An option chosen by its access key, as the user's choice of it is:
   *  false where nothing mounted takes it. */
  commandOption?(element: Element): boolean;
  /** Give an element the focus, as Tab gives it: a control's widget, a
   *  link, a button, an element with a `tabindex`. False where it takes
   *  none. `visible`, where given, is whether its focus shows,
   *  `:focus-visible`, as FocusOptions' `focusVisible` says it, where the
   *  document decides otherwise. */
  focus(element: Element, visible?: boolean): boolean;
  /** Take the focus off whatever of the document's has it. */
  blur(): void;
  /** The document's element whose widget or stop has the focus, or null. */
  readonly activeElement: Element | null;
  /**
   * Run what a click on an element does, with no click told of: follow a
   * link through `onLink`, press a button — a submit button submits, its
   * `submit` asked about first — open or close a `<details>`. A host's
   * `el.click()` calls it once its own click was not cancelled. False
   * where a click does nothing. A checkbox's and a radio's state are
   * `setControlValue`'s.
   */
  activate(element: Element): boolean;
  /** Send a form as `form.submit()` does: no validation, no `submit`. */
  submitForm(
    form: Element,
    submitter?: Element | null,
    entries?: readonly SubmittedEntry[],
  ): void;
  /** HTML's interactive validation of a form: true where it may go, and
   *  else false, with the reason shown at its first wrong control. */
  reportValidity(
    form: Element,
    submitter?: Element | null,
    /** Whether this is an attempt to send it, which shows the user what is
     *  wrong (`:user-invalid`), as `requestSubmit()` is. */
    attempt?: boolean,
  ): boolean;
  /** Put a form's controls back as their markup has them, as
   *  `form.reset()` does after its `reset`. */
  resetForm(form: Element): void;
}

// --- the look ---------------------------------------------------------------

/** Whether two looks say the same: each value is a string, a number or a
 *  boolean. */
function sameLook(a: RootLook, b: RootLook): boolean {
  const keys = Object.keys(a) as (keyof RootLook)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

function deriveLook(
  theme: Record<string, unknown>,
  props: HtmlProps,
): RootLook {
  const text = String(theme.text ?? '#2d3436');
  return {
    color: text,
    fontFamily: props.fontFamily ?? 'sans-serif',
    fontSize: props.fontSize ?? Number(theme.fontSize ?? 14),
    monoFamily: props.monoFamily ?? 'monospace',
    linkColor: String(theme.accent ?? '#2980b9'),
    borderColor: String(theme.border ?? '#b2bec3'),
    mutedColor: String(theme.textMuted ?? '#7f8c8d'),
    background: String(theme.background ?? 'white'),
    colorScheme: theme.scheme === 'dark' ? 'dark' : 'light',
    selection:
      props.selectionColor ??
      litHighlight(
        String(
          theme.selection ?? tint(String(theme.accent ?? '#2980b9'), 0.35),
        ),
        theme.scheme === 'dark' ? 'dark' : 'light',
      ),
    ...(props.selectionColor !== undefined && { selectionGiven: true }),
    ...(props.defaultColorScheme && { normalScheme: props.defaultColorScheme }),
    ...(((props as InternalHtmlProps)._preferredScheme ??
      props.preferredColorScheme) && {
      preferredScheme:
        (props as InternalHtmlProps)._preferredScheme ??
        props.preferredColorScheme,
    }),
    surface: String(theme.surface ?? theme.background ?? 'white'),
    controlPadY: Number(theme.paddingY ?? 6),
    controlBorder: Number(theme.borderWidth ?? 1),
    controlRadius: Number(theme.radius ?? 4),
    // not `fontSize` and `fontFamily`, which a host sets to the web's
    // `medium` and the face it reads pages in
    controlFontSize: Number(theme.fontSize ?? 14),
    controlFontFamily: String(theme.fontFamily ?? 'sans-serif'),
    ...(typeof theme.focusRing === 'string' && { focusRing: theme.focusRing }),
    ...(typeof theme.focusRingWidth === 'number' && {
      focusRingWidth: theme.focusRingWidth,
    }),
    ...(typeof theme.focusRingOffset === 'number' && {
      focusRingOffset: theme.focusRingOffset,
    }),
  };
}

/** What a document sets in the code face: the elements the UA sheet puts in
 *  it, and a style sheet that names `monospace`, in either case. */
const CODE_MARKUP = /<(?:code|pre|kbd|samp|tt|listing|xmp)\b|monospace/i;

/**
 * The code face, once the source holds code, and null before. A source that
 * grows is read once, from a little before where it was last read to find a
 * name a chunk split, so a document streamed in thousands of pieces is not
 * read again at each one; a source that does not start with the last is
 * read whole. Once found, found: warming a face twice warms nothing.
 */
function useCodeFamily(source: string, family: string): string | null {
  const read = React.useRef({ source: '', found: false });
  const seen = read.current;
  if (!seen.found && source !== seen.source) {
    const from = source.startsWith(seen.source)
      ? Math.max(0, seen.source.length - 'monospace'.length)
      : 0;
    seen.found = CODE_MARKUP.test(from ? source.slice(from) : source);
    seen.source = source;
  }
  return seen.found ? family : null;
}

// --- the component ----------------------------------------------------------

/** The elements a `referrerpolicy` attribute says the referrer of what
 *  they load for (HTML 2.5.5): an image's, a script's and a link's, and a
 *  drawing's `<image>`'s (SVG 2, 12.3). */
const REFERRING = new Set(['img', 'image', 'script', 'link']);

/**
 * A rendered HTML document. Text selects across the whole of it — mouse
 * (double/triple click for word and block), Ctrl+A, Ctrl+C, and X11 PRIMARY
 * on release.
 *
 * ```jsx
 * <box style={{ overflow: 'scroll', flexGrow: 1 }}>
 *   <Html source={html}
 *         onLink={(href) => openInBrowser(href)}
 *         onResource={(r) => r.kind === 'image' ? loadImage(r.url) : null} />
 * </box>
 * ```
 */

export function Html(props: HtmlProps): ReactElement {
  if (props.scripts) return h(ScriptedHtml, props);
  // what a document's own policy takes from it, whether or not anything runs
  const sandbox = props.headers ? sandboxOfPolicy(props.headers) : 0;
  return h(
    HtmlDocument,
    (sandbox
      ? { ...props, _sandbox: sandbox, _linksAlone: true }
      : props) as InternalHtmlProps,
  );
}

/** `<Html scripts>`: the document with its scripts' seams filled in
 *  (`scripts/scripted.ts`), and the engine's own handle on it. */
function ScriptedHtml(props: HtmlProps): ReactElement {
  const handle = useHtmlHandle();
  const outer = props.ref;
  const ref = React.useCallback(
    (node: unknown) => {
      (handle.ref as React.RefObject<unknown>).current = node;
      if (typeof outer === 'function') outer(node);
      else if (outer) (outer as React.RefObject<unknown>).current = node;
    },
    [outer, handle],
  );
  return h(HtmlDocument, { ...useScriptedHtml(props, handle), ref });
}

function HtmlDocument(props: InternalHtmlProps): ReactElement {
  const {
    source,
    contentType,
    partial = !(contentType && isXmlType(contentType)),
    selectable = true,
    animate = true,
    stylesheet,
    charset,
    baseUrl,
    onLink,
    onScript,
    onDocument,
    onControlChange,
    onSubmit,
    onViewportOverflow,
    onDomEvent,
    style,
  } = props;

  const theme = useTheme() as unknown as Record<string, unknown>;
  // read whether or not the prop decides, since a hook is called every
  // render or never
  const desktop = useSystemAppearance();
  const reducedMotion = props.reducedMotion ?? desktop.reducedMotion;
  // an editing host's caret blinks as the desktop says, or not at all, and
  // is drawn while the window has the keyboard
  const { caretBlink, caretBlinkMs } = useDesktopSettings();
  const windowFocused = useWindowState().focused;
  // what the document's sandbox takes from it, which its host knows
  const sandbox = props._sandbox ?? 0;
  const headers = props.headers;
  // a link that says to save what it names, with no script to read it: the
  // realm answers for one where a document's scripts run (`downloadLink`)
  const onDownload = sandbox & SB_DOWNLOADS ? undefined : props.onDownload;
  // the document's origin: what runs it says, and where nothing does its
  // address, but for a sandbox's (`HtmlViewProps.documentOrigin`)
  const originSaid = props._documentOrigin;
  const documentOrigin = React.useCallback(
    (): DocumentOrigin =>
      sandbox & SB_ORIGIN
        ? 'null'
        : // what runs a document nobody gave an address has it at `about:blank`
          !baseUrl
          ? NO_ADDRESS
          : (originSaid?.() ?? originAt(baseUrl)),
    [originSaid, sandbox, baseUrl],
  );
  // what a sandbox loads is asked for as of no origin, and another origin's
  // font by CORS, which its answer is held to (`fontAllowed`)
  const onResource = React.useMemo(() => {
    const given = props.onResource;
    if (!given) return given;
    const opaque = !!(sandbox & SB_ORIGIN);
    // what its response's `Cross-Origin-Embedder-Policy` says of its
    // subresources' cookies (HTML 7.1.4), in a secure context alone
    const embedder =
      headers && baseUrl
        ? embedderPolicyOf(headers, trustworthy(baseUrl))
        : 'unsafe-none';
    const credentialless = embedder === 'credentialless';
    return (resource: ResourceRequest) => {
      const origin =
        opaque || baseUrl || props._documentOrigin ? documentOrigin() : null;
      // under the policy its `url()` said, or the sheet that named it,
      // where one did; else its element's referrer policy, or its
      // document's — which a speculative parse says itself, its element
      // standing in no document
      const policy =
        (resource.policyOfUrl && resource.referrerPolicy) ||
        (resource.referrer !== undefined && resource.referrerPolicy) ||
        referrerPolicyOf(
          REFERRING.has(tagOf(resource.element))
            ? attr(resource.element, 'referrerpolicy')
            : null,
        ) ||
        (resource.speculative ? resource.referrerPolicy : '') ||
        documentReferrerPolicy(resource.element, headers);
      const request = policy
        ? { ...resource, referrerPolicy: policy }
        : resource;
      const marked = opaque ? { ...request, opaqueOrigin: true } : request;
      // a `no-cors` request alone: a CORS one, a sheet's or a script's
      // whose element says how (`crossorigin`), goes by its own mode
      const noCors =
        !request.cors && attr(request.element, 'crossorigin') === undefined;
      const asked = !noCors
        ? marked
        : credentialless
          ? { ...marked, credentialless: true }
          : embedder === 'require-corp'
            ? { ...marked, requireCorp: true }
            : marked;
      // a sheet is asked for by CORS as its link's `crossorigin` says, and
      // what the sheet names is not, but where its `url()` says so
      const sheetMode =
        request.kind !== 'stylesheet'
          ? null
          : (request.cors?.mode ??
            (!request.referrer &&
            !!request.element &&
            tagOf(request.element) === 'link'
              ? corsSetting(attr(request.element, 'crossorigin'))
              : null));
      const mode =
        request.kind === 'font'
          ? (request.cors?.mode ?? 'anonymous')
          : sheetMode;
      if (!mode || origin === null || ownFont(request.url, origin)) {
        return given(asked);
      }
      const named = serializedOrigin(origin);
      const cors = {
        origin: named,
        mode,
      };
      return Promise.resolve(given({ ...asked, cors })).then((result) => {
        // a service worker's answer says what it is, and is judged there
        const judged =
          result?.kind === 'font' ||
          (result?.kind === 'stylesheet' && !result.type);
        if (!judged) return result;
        const allowed = fontAllowed(
          result,
          request.url,
          named,
          mode === 'use-credentials' ? 'include' : 'same-origin',
        );
        if (!allowed) return null;
        // a sheet its answer let the page have is the page's to read
        return result.kind === 'stylesheet' && result.headers
          ? { ...result, type: 'cors' as const }
          : result;
      });
    };
  }, [props.onResource, sandbox, baseUrl, headers, documentOrigin]);
  const followed = React.useMemo(() => {
    const refuses = props._linksAlone
      ? sandbox & (SB_POPUPS | SB_PROPAGATES | SB_DOWNLOADS)
      : 0;
    // where scripts run, the page's realm follows a link or does not
    if (!onLink || props.scripts) return onLink;
    return (href: string, ev: X11MouseEvent<DrawnNode>) => {
      const anchor = linkAround(viewNode.current?.elementAtPoint(ev.x, ev.y));
      // a link being edited goes nowhere, as in every engine
      if (anchor && isEditable(anchor)) return;
      if (!onDownload && !refuses) {
        onLink(href, ev);
        return;
      }
      const document = viewNode.current?.document ?? null;
      // with no script to open a window for it, a sandbox's link to a new
      // one goes nowhere: no tab carries its flags
      if (
        refuses & (SB_POPUPS | SB_PROPAGATES) &&
        navigableFor(document, linkTarget(anchor, document)) === 'tab'
      ) {
        return;
      }
      const name = anchor && attr(anchor, 'download');
      if (name === undefined || name === null || !sameOriginAs(href, baseUrl)) {
        onLink(href, ev);
        return;
      }
      // nor does what it would save (HTML 4.6.5, "allowed to download")
      if (refuses & SB_DOWNLOADS) return;
      if (onDownload) {
        onDownload({
          url: href,
          filename: name,
          referrer: baseUrl ?? null,
          referrerPolicy:
            linkReferrerPolicy(anchor) ||
            documentReferrerPolicy(document, headers),
        });
      } else onLink(href, ev);
    };
  }, [
    onLink,
    onDownload,
    props.scripts,
    props._linksAlone,
    baseUrl,
    sandbox,
    headers,
  ]);
  const links = useLinkClicks(followed);
  const menu = useSelectionMenu(selectable);

  // The element, for the document's base when a form is submitted, as well
  // as wherever the application's `ref` wants it — and the handle's way to
  // what this component holds, the widgets and the focus (`interactive`).
  const viewNode = React.useRef<HtmlViewNode | null>(null);
  const rootNode = React.useRef<DrawnNode | null>(null);
  const live = React.useRef<Live | null>(null);
  const interactive = React.useMemo(
    () => documentInteraction(viewNode, rootNode, live),
    [],
  );
  const outerRef = props.ref;
  // what the handle's `beforeUnload` asks: the document's scripts, where
  // they run (`_unloadCheck`)
  const unloadCheck = React.useRef(props._unloadCheck);
  unloadCheck.current = props._unloadCheck;
  // and what its `evaluate` runs them with (`_evaluate`)
  const evaluate = React.useRef(props._evaluate);
  evaluate.current = props._evaluate;
  const inspectValue = React.useRef(props._inspectValue);
  inspectValue.current = props._inspectValue;
  const releaseValues = React.useRef(props._releaseValues);
  releaseValues.current = props._releaseValues;
  const evaluateScript = React.useRef(props._evaluateScript);
  evaluateScript.current = props._evaluateScript;
  const testReport = React.useRef(props._testReport);
  testReport.current = props._testReport;
  const viewRef = React.useCallback(
    (node: HtmlViewNode | null) => {
      viewNode.current = node;
      if (node) {
        node.interactive = interactive;
        node.unloadCheck = () => unloadCheck.current?.() ?? true;
        node.evaluate = (code) => evaluate.current?.(code) ?? null;
        node.inspectValue = (id) => inspectValue.current?.(id) ?? null;
        node.releaseValues = () => releaseValues.current?.();
        node.evaluateScript = (ask) =>
          evaluateScript.current?.(ask) ?? Promise.resolve(null);
        node.testReport = (message) => testReport.current?.(message) ?? false;
      }
      if (typeof outerRef === 'function') outerRef(node);
      else if (outerRef) (outerRef as React.RefObject<unknown>).current = node;
    },
    [outerRef, interactive],
  );

  const derived = React.useMemo(
    () => deriveLook(theme, props),
    [
      theme,
      props.fontSize,
      props.fontFamily,
      props.monoFamily,
      props.defaultColorScheme,
      props.selectionColor,
      (props as InternalHtmlProps)._preferredScheme,
      props.preferredColorScheme,
    ],
  );
  // the same object for the same look: a theme made anew at each render, as
  // a provider given a literal makes it, would restyle the whole document
  const held = React.useRef(derived);
  if (!sameLook(held.current, derived)) held.current = derived;
  const look = held.current;
  // a document with code in it sets that code in the mono family, and its
  // render is the head start its first layout would otherwise wait on the
  // system's font matcher for (`useFontPrewarm`)
  useFontPrewarm(useCodeFamily(source, look.monoFamily));

  const documentRef = React.useRef<Document | null>(null);
  const [controls, setControls] = React.useState<ControlRect[]>([]);
  const [domRevision, setDomRevision] = React.useState(0);
  // how far across the viewport's scrollable overflow reaches past the
  // element's width, which a box of no size marks for the pane around it
  const [scrollReach, setScrollReach] = React.useState(0);
  // the pane reaches that far from the layout pass after the box marking it
  // mounts, and a scroll across held until it does is handed over at a
  // paint (`_releaseHeldScroll`): one that came before the box, which a
  // busy thread has, found the pane short and gave up, and nothing painted
  // the element again to try once it reached
  React.useLayoutEffect(() => {
    if (scrollReach > 0) viewNode.current?.reachMarked();
  }, [scrollReach]);
  // What a document's markup opens and closes in its top layer — its
  // popovers and dialogs, by `popovertarget`, `commandfor`, a dialog's form,
  // a press outside, Escape — where no script engine runs it, whose DOM
  // does all of it (`top-layer.ts`). Its events reach the host as they
  // happen, by the props as they are now.
  const told = React.useRef(onDomEvent);
  told.current = onDomEvent;
  const scripted = !!props.scripting;
  const topLayer = React.useMemo(
    () =>
      scripted
        ? null
        : new TopLayer({
            document: () => viewNode.current?.document ?? null,
            touch: (changes) => viewNode.current?.touchDocument(changes),
            fire: (type, target, init, cancelable) =>
              fireDomEvent(told.current, type, target, init, cancelable),
            // owed until its widget or its stop is mounted, which what is
            // in a dialog just opened has none of yet
            focus: (el) => {
              if (!interactive.focus(el) && focusableElement(el)) {
                interactive.told(el);
              }
            },
            activeElement: () => interactive.activeElement(),
            rectOf: (el) => viewNode.current?.elementRect(el) ?? null,
          }),
    // one for every document it draws: what it holds of one taken out of
    // the tree, or of the document before, is let go as it is next asked
    [scripted, interactive],
  );
  const forms = useForms({
    view: viewNode,
    baseUrl,
    charset,
    onControlChange,
    onSubmit,
    onPickFiles: props.onPickFiles,
    onStep: props._onStep,
    onElementScroll: props.onElementScroll,
    onDomEvent,
    sandbox,
    topLayer,
    // owed until its stop is mounted, which an option of a picker just
    // opened has none of yet
    focus: (el, visible) => {
      if (!interactive.focus(el, visible) && focusableElement(el)) {
        interactive.told(el);
      }
    },
    touch: (changes) => {
      if (changes) viewNode.current?.touchDocument(changes);
      else setDomRevision((n) => n + 1);
    },
    hold: () => live.current?.stops.hold(),
  });

  // The keyboard's way through what the document draws: a box that takes
  // the focus for each link, button and summary Tab reaches (`stops.ts`).
  const stops = useFocusStops({
    view: viewNode,
    root: rootNode,
    forms,
    selectable,
    onLink: followed,
    onDomEvent,
  });
  const mayHaveStops = useFocusableMarkup(source);
  // core's `<video>` over each video the document can show one over
  // (`videos.ts`)
  const videos = useVideos(viewNode);
  // what a Picture-in-Picture window takes a video's picture from
  React.useLayoutEffect(() => {
    if (viewNode.current) viewNode.current.pictures = videos;
  });
  // core's `<audio>` for each that a page's script plays (`sounds.ts`)
  const sounds = useSounds(viewNode);
  // what the host shows in the iframes, canvases and embeds (`embedded.ts`)
  const embedded = useEmbedded(props.renderEmbedded, viewNode);
  const events = useDocumentEvents(
    onDomEvent,
    viewNode,
    forms,
    stops,
    embedded,
    props._readClipboard,
    props._movesHeard,
  );

  /** A press, or its release, as the top layer's light dismiss hears it:
   *  at the control whose widget it is on, or what the document draws
   *  under it — not on a scroll bar, nor in a frame's document. */
  const lightDismiss = (type: 'down' | 'up', ev: X11MouseEvent<DrawnNode>) => {
    const node = viewNode.current;
    if (!topLayer || !node || events.onBar()) return;
    const target = ev.target as DrawnNode;
    if (embedded.contains(target)) return;
    topLayer.pointer(
      type,
      forms.controlOf(target) ?? node.elementAtPoint(ev.x, ev.y),
      documentPoint(ev, node.getClientRects()[0]),
    );
  };
  const drag = useDocumentDrag({
    view: viewNode,
    baseUrl,
    onDomEvent,
    embedded,
    pressed: events.pressedElement,
    pressPoint: events.pressPoint,
    controlOf: forms.controlOf,
    onDropFiles: props.onDropFiles,
  });
  // Whether a report's widgets are still to come, which a page's frame waits
  // for as it waits for a paint (`paintOwed`): the render that mounts them is
  // a task on, and core lays them out in the window's frame after it, before
  // which a text area has nothing to scroll.
  const mounting = React.useRef(false);
  live.current = {
    forms,
    stops,
    onLink: followed,
    onDownload,
    drag: drag.external,
    mounting,
  };
  // what a script focused before anything could take it takes it from the
  // render that mounts a widget or a stop for it, however long that is: no
  // count of turns is long enough on a page still loading
  React.useEffect(() => interactive.settleFocus());
  // what its forms and its links are written in, where that is no UTF-8
  React.useEffect(() => {
    void readyFor(charset);
  }, [charset]);
  // the parse's end, and the load behind it, told once core has laid the
  // element out: a host runs the page's scripts from them, and they measure
  // the document (`parsed.ts`)
  const lifecycle = useParsedOnceLaidOut(props, viewNode);

  const handleDocument = React.useCallback(
    (doc: Document) => {
      documentRef.current = doc;
      onDocument?.(doc);
    },
    [onDocument],
  );

  // The controls the element reports are held as state because they are React
  // elements: the element decides *where* a widget goes, React decides what it
  // is. Same split as `<Flow onNodeBodies>`, and for the same reason — a
  // painted control is a picture of a control.
  const handleControls = React.useCallback((rects: ControlRect[]) => {
    mounting.current = true;
    setControls(rects);
  }, []);
  const onPaint = React.useRef(props._onPaint);
  onPaint.current = props._onPaint;
  React.useLayoutEffect(() => {
    if (!mounting.current) return;
    const window = (
      viewNode.current?.root as {
        window?: { requestAnimationFrame?(step: () => void): unknown };
      } | null
    )?.window;
    const mounted = () => {
      mounting.current = false;
      onPaint.current?.();
    };
    if (!onPaint.current || !window?.requestAnimationFrame) {
      mounting.current = false;
    } else window.requestAnimationFrame(mounted);
  }, [controls]);

  // a `<link>`'s sheet applied, or not to be had, and what an `<img>` came
  // to: told as the page's `load` or `error` at the element, after the fact
  const handleSheet = React.useCallback(
    (element: Element, outcome: ImageOutcome) => {
      if (outcome !== 'none') void fireDomEvent(onDomEvent, outcome, element);
    },
    [onDomEvent],
  );

  // what an image came to, held behind a script the parse waits at
  // (`useParsedOnceLaidOut`)
  const imageTold = props._onImage ?? (onDomEvent ? handleSheet : undefined);
  const imageToldRef = React.useRef(imageTold);
  imageToldRef.current = imageTold;
  const handleImage = React.useCallback(
    (element: Element, outcome: ImageOutcome) => {
      const told = imageToldRef.current;
      if (told) lifecycle.imageHeld(told, element, outcome);
    },
    [lifecycle.imageHeld],
  );

  const selectionColor = look.selection!;

  const viewProps: HtmlViewProps & {
    ref?: React.Ref<unknown>;
    onLayout?: () => void;
  } = {
    source,
    ...(props.document && { document: props.document }),
    ...(contentType && { contentType }),
    complete: !partial,
    stylesheet,
    charset,
    headers: props.headers,
    earlyHints: props.earlyHints,
    ...(props.visitedLinks && { visitedLinks: props.visitedLinks }),
    baseUrl,
    look,
    selectionColor,
    onResource,
    onScript,
    onDocument: handleDocument,
    onControls: handleControls,
    onMedia: videos.onMedia,
    onSounds: sounds.onSounds,
    onMediaEvent: props._onMediaEvent,
    onMediaControl: props._onMediaControl,
    mediaPictureInPicture: props._mediaPictureInPicture,
    onEmbedded: props.renderEmbedded ? embedded.onEmbedded : undefined,
    embeddedView: props.renderEmbedded ? embedded.viewOf : undefined,
    onFocusStops: stops.onFocusStops,
    watchStops: stops.watch,
    onViewportOverflow,
    ...(props.scrollbars && { scrollbars: props.scrollbars }),
    ...((props as InternalHtmlProps)._viewportBars === false && {
      viewportBars: false,
    }),
    onScrollReach: setScrollReach,
    onElementScroll: props.onElementScroll,
    onViewportScroll: props._onViewportScroll,
    onPaint: props._onPaint,
    embedderScheme: props._embedderScheme,
    frameElement: props._frameElement,
    embedderOrigin: props._embedderOrigin,
    documentOrigin,
    onCssEventsOwed: props._onCssEventsOwed,
    cssEventsHeard: props._cssEventsHeard,
    onSnapsOwed: props._onSnapsOwed,
    onImage: imageTold ? handleImage : undefined,
    onHeaderLink: props._onHeaderLink,
    canvasImage: props.canvasImage,
    canvasOpaque: props.canvasOpaque,
    canvasLayer: props.canvasLayer,
    framed: props._framed,
    paintImage: props._paintImage,
    canvasFallback: !!(sandbox & SB_SCRIPTS),
    canvasContent: props._canvasContent,
    domRevision,
    animate,
    reducedMotion,
    foldingScreen: props.foldingScreen,
    screenOrientation: props.screenOrientation,
    caretBlink,
    caretBlinkMs,
    windowFocused,
    scripting: props.scripting ?? false,
    onParsed: lifecycle.onParsed,
    onLoaded: lifecycle.onLoaded,
    onParserBlocked: lifecycle.onParserBlocked,
    onLayout: lifecycle.onLayout,
    onSheet: onDomEvent ? handleSheet : undefined,
    batched: props._batched,
    takesPreload: props._takesPreload,
    parserCustom: props._parserCustom,
    ref: viewRef as React.Ref<unknown>,
    // grown with the component, where an application grows it: the root's
    // background covers the whole of it, as a page's covers the window
    style: {
      alignSelf: 'stretch',
      flexGrow: 1,
      // and what it draws past its width is under the pointer too: the
      // element is no wider than the pane, so once the pane was scrolled
      // across by more than that, no wheel and no press in it was the
      // document's. The pane cuts what this reaches past the document
      ...(scrollReach > 0 ? { hitSlop: { right: scrollReach } } : null),
    },
  };

  const children: ReactNode[] = [
    h(ELEMENT, { key: 'view', ...viewProps } as Record<string, unknown>),
    // what keeps a key in the document while a focus a script asked for
    // has nothing to take it, which only a page that hears keys needs
    ...(onDomEvent ? [stops.keyHolder()] : []),
    // over the document and under its widgets: a video a control is drawn
    // over is no video a player is mounted for
    ...videos.render(),
    ...embedded.render(),
    // no room, and nothing drawn: where they are among the children is
    // nothing anyone sees
    ...sounds.render(),
    // The viewport's scrollable overflow, past the element's own width,
    // which the element stays: core's pane scrolls as far as a box under it
    // reaches, so a box of no size where it ends lets the pane scroll the
    // document across (CSS Overflow 3, 2.2), where a page wider than its
    // window was cut at its right edge
    ...(scrollReach > 0
      ? [
          hx('box', {
            key: 'reach',
            style: {
              position: 'absolute',
              left: scrollReach,
              top: 0,
              width: 0,
              height: 0,
              pointerEvents: 'none',
            },
          }),
        ]
      : []),
  ];
  // The widgets and the stops in Tab's order (`tabOrder`), which is the
  // order core's Tab goes through a subtree in where the document hands it
  // on: into the document at its first, and out of it after its last. A
  // widget that is no stop keeps its place after the one before it.
  const { widgets, message } = forms.render(controls, look);
  const boxes = stops.render();
  const placed: { order: number; at: number; node: ReactNode }[] = [];
  let last = -1;
  controls.forEach((rect, i) => {
    const own = stops.orderOf(rect.element);
    if (own !== undefined) last = own;
    placed.push({
      order: own ?? last + 0.5,
      at: placed.length,
      node: widgets[i],
    });
  });
  for (const box of boxes) {
    const order = stops.orderOf(box.element) ?? -1;
    placed.push({ order, at: placed.length, node: box.node });
  }
  placed.sort((a, b) => a.order - b.order || a.at - b.at);
  for (const { node } of placed) children.push(node);
  children.push(message);
  if (props._frames)
    children.push(h(React.Fragment, { key: 'frames' }, props._frames));

  const rootStyle: Style = { flexDirection: 'column', position: 'relative' };
  return hx(
    'box',
    {
      style: style
        ? [rootStyle, ...(Array.isArray(style) ? style : [style])]
        : rootStyle,
      // The whole selection: a drag across the document, word and block
      // granularity, Ctrl+A, Ctrl+C, PRIMARY on release, and one visible
      // selection per application. One element answers for every paragraph,
      // so there is nothing per-block to thread through.
      selectable,
      // a document whose host hears what happens to it drags as a page does:
      // core's drag, of what the press was on (`useDocumentDrag`)
      ...(onDomEvent && drag.rootProps),
      // Where the document has stops of its own, Tab goes to them and not
      // to the surface they are on, which a press still focuses for the
      // selection's keys — and Tab from there goes on from the press.
      ...(selectable && (stops.hasStops ?? mayHaveStops) && { tabIndex: -1 }),
      ref: rootNode,
      selectionColor: props.selectionColor,
      ...links,
      // what the page hears first, before anything in the document — a
      // widget included — does what it does (`useDocumentEvents`)
      onMouseDownCapture: (ev: X11MouseEvent<DrawnNode>) => {
        // core's press for Space or Enter on a widget, which it makes a
        // mouse's: a keyboard's click tells a page of no pointer (UI Events,
        // WPT's keyboard-click-event), and dismisses no popover
        if (madeUpByCore(ev)) return;
        events.onMouseDownCapture(ev);
        lightDismiss('down', ev);
      },
      onMouseUpCapture: (ev: X11MouseEvent<DrawnNode>) => {
        if (madeUpByCore(ev)) return;
        // what the release lands on is taken before the page hears of it,
        // as a browser hit-tests a release before it dispatches anything:
        // a click listener that makes the label inert still has the label
        // check its radio (WPT's inert-form-control)
        forms.noteRelease(ev);
        events.onMouseUpCapture(ev);
        lightDismiss('up', ev);
      },
      onContextMenuCapture: events.onContextMenuCapture,
      onKeyDownCapture: events.onKeyDownCapture,
      onKeyUpCapture: events.onKeyUpCapture,
      onCompositionStartCapture: events.onCompositionStartCapture,
      onCompositionUpdateCapture: events.onCompositionUpdateCapture,
      onCompositionEndCapture: events.onCompositionEndCapture,
      onMouseMoveCapture: events.onMouseMoveCapture,
      onMouseLeave: events.onMouseLeave,
      onWheelCapture: events.onWheelCapture,
      onWheel: events.onWheel,
      onMouseDown: (ev: X11MouseEvent<DrawnNode>) => {
        // a press in an `<iframe>`'s document is that document's, as a key
        // typed there is: it bubbles out of the frame's own `<Html>`, whose
        // node answers `elementAtPoint` and `hrefAtPoint` too, and this one
        // took it a second time — a details toggled back, and a link
        // followed or a form sent by the page
        if (embedded.contains(ev.target as DrawnNode)) return;
        if (events.onBar()) return;
        viewNode.current?.pressedAt(ev.x, ev.y);
        links.onMouseDown(ev);
        forms.onMouseDown(ev);
        stops.onMouseDown(ev);
      },
      onKeyDown: (ev: X11KeyboardEvent<DrawnNode>) => {
        stops.onKeyDown(ev);
        if (ev.defaultPrevented) return;
        // a media element's keys, where it shows its controls and has the
        // focus, and Escape out of the fullscreen its bar made
        const focused = stops.elementOf(ev.target as DrawnNode);
        const media =
          focused && showsMediaControls(focused) ? focused : undefined;
        if (
          !ev.ctrlKey &&
          !ev.metaKey &&
          !ev.altKey &&
          ((media && viewNode.current?.mediaKey(media, ev.keysym)) ||
            (ev.keysym === XK_ESCAPE &&
              viewNode.current?.leaveMediaFullscreen()))
        ) {
          ev.preventDefault();
          return;
        }
        // Escape is a close request at the last popover or dialog shown
        // (HTML 7.7.2), where the document's markup is what shows them
        if (
          ev.keysym === XK_ESCAPE &&
          !embedded.contains(ev.target as DrawnNode) &&
          topLayer?.closeRequest()
        ) {
          ev.preventDefault();
          return;
        }
        // the scroll keys, where the focus is on the document or a link of
        // it — a field's widget keeps its arrows
        const view = viewNode.current;
        const key =
          ev.keysym === undefined ? undefined : SCROLL_KEYS[ev.keysym];
        if (!view || !key || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const target = ev.target as DrawnNode;
        const on = stops.elementOf(target);
        const held = stops.holds(target);
        // and not where a focus is owed: what will take it may keep its
        // arrows, as a field's widget does — but for a scrollable region a
        // script focused, which nothing mounts for, and which they scroll
        if (
          held &&
          on &&
          (focusableElement(on) || !view.scrollableRegion(on))
        ) {
          return;
        }
        if (
          !on &&
          !held &&
          target !== rootNode.current &&
          target !== (view as unknown)
        )
          return;
        const [axis, how, sign] = key;
        const back = ev.keysym === XK_SPACE && ev.shiftKey;
        if (view.scrollForKey(axis, how, back ? -1 : sign, on ?? null)) {
          ev.preventDefault();
        }
      },
      onMouseUp: (ev: X11MouseEvent<DrawnNode>) => {
        if (embedded.contains(ev.target as DrawnNode)) return;
        if (events.onBar() || events.panned()) return;
        // the click the press and the release made, which the page may
        // cancel: then no link is followed and no button pressed
        if (!events.clicked(ev)) return;
        // a scroll marker or a scroll button scrolls its carousel
        const activated =
          ev.button === 1 &&
          viewNode.current?.activateScrollControlAt(ev.x, ev.y);
        if (activated) {
          // a marker in `tabs` mode keeps the focus (CSS Overflow 5, 3.1.5)
          // and scrolls nothing: what it scrolled the page to stands
          if (activated !== true) {
            forms.scriptFocus(activated, undefined, true);
            stops.focus(activated);
          }
          return;
        }
        links.onMouseUp(ev);
        forms.onMouseUp(ev);
      },
      // the menu takes the press, which the document lets go of first
      onContextMenu: (ev: X11MouseEvent<DrawnNode>) => {
        if (selectable && !ev.defaultPrevented) events.menuTakes(ev);
        menu.onContextMenu(ev);
      },
      'data-testname': props['data-testname'],
    } as Record<string, unknown>,
    ...children,
  );
}

/**
 * A handle on a rendered document, for reading or changing it.
 *
 * ```jsx
 * const handle = useHtmlHandle();
 * <Html source={html} ref={handle.ref} />
 * // later
 * handle.document?.children …           // domhandler's tree
 * handle.refresh();                      // and the view catches up
 * ```
 */
export function useHtmlHandle(): HtmlHandle & { ref: React.Ref<unknown> } {
  const nodeRef = React.useRef<HtmlViewNode | null>(null);
  const [, force] = React.useReducer((n: number) => n + 1, 0);
  return React.useMemo(() => makeHtmlHandle(nodeRef, force), []);
}

/** A handle on the node `nodeRef` comes to hold, which answers nothing until
 *  it holds one. */
export function makeHtmlHandle(
  nodeRef: React.RefObject<HtmlViewNode | null>,
  force: () => void,
): HtmlHandle & HandleInternals & { ref: React.Ref<unknown> } {
  return {
    ref: nodeRef as unknown as React.Ref<unknown>,
    get document() {
      return nodeRef.current?.document ?? null;
    },
    get title() {
      return nodeRef.current?.title ?? null;
    },
    get base() {
      return nodeRef.current?.documentBase ?? null;
    },
    refresh: (changes?: readonly HtmlChange[]) => {
      nodeRef.current?.touchDocument(changes ?? null);
      force();
    },
    elementAt: (x: number, y: number) =>
      (nodeRef.current?.settle(),
      nodeRef.current?.scrollBarOwnerAt(x, y) ??
        nodeRef.current?.elementAtPoint(x, y)) ?? null,
    hrefAt: (x: number, y: number) =>
      nodeRef.current?.hrefAtPoint(x, y) ?? null,
    elementRect: (element: Element) =>
      nodeRef.current?.elementRect(element) ?? null,
    indicatedPart: () => nodeRef.current?.indicatedPart() ?? null,
    offsetRect: (element: Element) =>
      nodeRef.current?.offsetRect(element) ?? null,
    accessibility: (element: Element) =>
      nodeRef.current?.accessibility(element) ?? null,
    askImage: (element) => {
      nodeRef.current?.askImage(element);
      return !!nodeRef.current;
    },
    imageLoadingChanged: (element) =>
      nodeRef.current?.imageLoadingChanged(element),
    imageSelected: (element) => nodeRef.current?.imageSelected(element) ?? '',
    imagePixels: (element, wide, unstyled) =>
      nodeRef.current?.imagePixels(element, wide, unstyled) ?? null,
    imagePixelsAt: (element, width, height) =>
      nodeRef.current?.imagePixelsAt(element, width, height) ?? null,
    sheetResponse: (element) => nodeRef.current?.sheetResponse(element) ?? null,
    sheetFailed: (element) => nodeRef.current?.sheetFailed(element) ?? false,
    sheetPending: (element) => nodeRef.current?.sheetPending(element) ?? false,
    imageCame: (element, run) => {
      if (nodeRef.current) nodeRef.current.imageCame(element, run);
      else run();
    },
    imageState: (element) =>
      nodeRef.current?.imageState(element) ?? {
        complete: true,
        available: false,
        width: 0,
        height: 0,
        src: '',
      },
    clientBox: (element: Element) =>
      nodeRef.current?.clientBoxOf(element) ?? null,
    containerSize: (element: Element) =>
      nodeRef.current?.containerSizeOf(element),
    frameScheme: (element: Element) =>
      nodeRef.current?.frameSchemeOf(element) ?? null,
    scrollableRegion: (element: Element) =>
      nodeRef.current?.scrollableRegion(element) ?? false,
    checkVisibility: (element, asks) =>
      nodeRef.current?.checkVisibility(element, asks) ?? false,
    isActive: (element: Element) => nodeRef.current?.isActive(element) ?? false,
    skippedContent: (element: Element) =>
      nodeRef.current?.skippedContent(element) ?? false,
    isHovered: (element: Element) =>
      nodeRef.current?.isHovered(element) ?? false,
    drawnAtViewport: (element: Element) =>
      nodeRef.current?.atViewport(element) ?? false,
    viewportMoves: (element: Element) =>
      nodeRef.current?.viewportMoves(element) ?? 'xy',
    elementRects: (element: Element) =>
      nodeRef.current?.elementRects(element) ?? null,
    boxSpace: (element: Element) => nodeRef.current?.boxSpace(element) ?? null,
    pseudoElementRect: (
      element: Element,
      which: string,
      edge: 'margin' | 'border' | 'padding' | 'content',
    ) => nodeRef.current?.pseudoElementRect(element, which, edge) ?? null,
    snapChanged: (element: Element | null, kind: 'change' | 'changing') =>
      nodeRef.current?.snapChanged(element, kind) ?? null,
    takeSnapsLaidOut: () => nodeRef.current?.takeSnapsLaidOut() ?? [],
    playsMedia: () => {
      const app = nodeRef.current?.app;
      return !app || canPlayMediaType(app, 'video/mp4') !== false;
    },
    textFragmentElement: () => nodeRef.current?.textFragmentElement() ?? null,
    textFragmentHidden: () => nodeRef.current?.textFragmentHidden() ?? null,
    textTarget: () => nodeRef.current?.textTarget() ?? null,
    scrollGestureOwed: (element: Element | null) =>
      nodeRef.current?.scrollGestureOwed(element) ?? false,
    takeCssEvents: () => nodeRef.current?.takeCssEvents() ?? [],
    updateScrollAnimations: () => nodeRef.current?.updateScrollAnimations(),
    scrollInsets: (element: Element, scroller: Element | null) =>
      nodeRef.current?.scrollInsets(element, scroller) ?? [
        0, 0, 0, 0, 0, 0, 0, 0,
      ],
    scrollMoves: (scroller: Element, element: Element) =>
      nodeRef.current?.scrollMoves(scroller, element) ?? false,
    playerShows: (element: Element, kind: MediaEventKind, value: string) =>
      nodeRef.current?.playerShows(element, kind, value),
    showClip: (element: Element, file: string | null, reports?: boolean) =>
      nodeRef.current?.showClip(element, file, reports),
    atWindow: (x: number, y: number) => nodeRef.current?.atWindow(x, y) ?? null,
    showStream: (element: Element, shown: StreamShown | null) =>
      nodeRef.current?.showStream(element, shown),
    videoSized: (element: Element, width: number, height: number) =>
      nodeRef.current?.videoSized(element, width, height),
    geometryKey: () => nodeRef.current?.geometryKey() ?? '',
    frameSized: (size: { width: number; height: number }) =>
      nodeRef.current?.frameSized(size),
    snapshotCanvases: () => nodeRef.current?.snapshotCanvases(),
    takeCanvasPictures: () => nodeRef.current?.takeCanvasPictures() ?? [],
    canvasPictures: () => nodeRef.current?.canvasPictures() ?? null,
    customPropertyNames: (element: Element, pseudo: string | null) =>
      nodeRef.current?.customPropertyNames(element, pseudo) ?? [],
    geometryOwed: () => nodeRef.current?.geometryOwed() ?? false,
    updateContentVisibility: () => nodeRef.current?.updateContentVisibility(),
    revealSkipped: (element: Element) =>
      nodeRef.current?.revealSkipped(element) ?? false,
    skipsElement: (element: Element) =>
      nodeRef.current?.skipsElement(element) ?? false,
    hiddenFromUser: (element: Element) =>
      nodeRef.current?.hiddenFromUser(element) ?? false,
    rememberSizes: () => nodeRef.current?.rememberSizes(),
    paintTiming: () => nodeRef.current?.paintTiming() ?? null,
    framePeriod: () => nodeRef.current?.framePeriod() ?? null,
    paintOwed: () =>
      !!nodeRef.current?.paintOwed() ||
      !!nodeRef.current?.interactive?.mounting(),
    layoutShift: () => nodeRef.current?.layoutShift() ?? null,
    timeWork: (told) => nodeRef.current?.timeWork(told),
    contentCandidates: () => nodeRef.current?.contentCandidates() ?? [],
    contentKey: () => nodeRef.current?.contentKey() ?? '',
    layoutPending: () => nodeRef.current?.layoutPending() ?? false,
    barRoom: (element: Element) => nodeRef.current?.barRoomOf(element) ?? null,
    frameFit: (element: Element) =>
      nodeRef.current?.frameFitOf(element) ?? null,
    effectiveZoom: (element: Element) =>
      nodeRef.current?.effectiveZoomOf(element) ?? 1,
    pointerElement: () => nodeRef.current?.pointerElement() ?? null,
    focusState: () => ({
      element: activeOf(nodeRef.current?.focusedElement ?? null),
      visible: nodeRef.current?.focusShows ?? false,
    }),
    pointerDrawn: () => nodeRef.current?.pointerDrawn() ?? null,
    embedRendered: (element) => nodeRef.current?.embedRendered(element) ?? null,
    lazyNear: (element) => nodeRef.current?.lazyNear(element) ?? null,
    mountsEmbedded: (element) =>
      nodeRef.current?.mountsEmbedded(element) ?? null,
    selectionKey: () => nodeRef.current?.selectionKey() ?? '',
    hoverAgain: () => nodeRef.current?.hoverAgain(),
    fragmentShown: (url: string) => nodeRef.current?.fragmentShown(url),
    addressMoved: (url: string) => nodeRef.current?.addressMoved(url),
    canvasSeen: () => nodeRef.current?.canvasSeen(),
    hoverOn: (element) => nodeRef.current?.hoverOn(element),
    pointIn: (how, element, x, y) =>
      nodeRef.current?.pointIn(how, element, x, y) ?? null,
    viewportHeld: (busy: number) =>
      nodeRef.current?.viewportHeld(busy) ?? false,
    unoccluded: (element: Element) =>
      nodeRef.current?.unoccluded(element) ?? false,
    intersectionsOf: (
      elements: readonly (Element | null)[],
      root: Element | null,
      margin: readonly MarginLength[] | null,
    ) => nodeRef.current?.intersectionsOf(elements, root, margin) ?? null,
    viewless: (
      document,
      size,
      baseUrl,
      charset,
      frame,
      canvasFallback,
      documentOrigin,
    ) => {
      const page = nodeRef.current;
      if (!page) return null;
      const node = page.viewlessOf(
        document,
        size,
        baseUrl,
        charset,
        frame,
        canvasFallback,
        documentOrigin,
      );
      return makeHtmlHandle({ current: node }, () => {});
    },
    textPointAt: (x: number, y: number) =>
      nodeRef.current?.textPointAt(x, y) ?? null,
    viewNode: () => nodeRef.current,
    startsFrom: (views) =>
      nodeRef.current?.startsFrom(
        views.flatMap(
          (view) => (view as Partial<HandleInternals>).viewNode?.() ?? [],
        ),
      ),
    controlIndexAt: (element: Element, x: number, y: number) =>
      nodeRef.current?.interactive?.controlIndexAt(element, x, y) ??
      nodeRef.current?.fieldIndexAt(element, x, y) ??
      null,
    controlRangeRects: (element: Element, start: number, end: number) =>
      nodeRef.current?.interactive?.controlRangeRects(element, start, end) ??
      null,
    fieldRangeOffsets: (element: Element, start: number, end: number) => {
      const node = nodeRef.current;
      return (
        node?.fieldRangeRects(
          element,
          String(node.interactive?.controlValue(element) ?? ''),
          start,
          end,
        ) ?? null
      );
    },
    textRects: (
      start: AnyNode,
      startOffset: number,
      end: AnyNode,
      endOffset: number,
    ) => nodeRef.current?.textRects(start, startOffset, end, endOffset) ?? null,
    setHighlights: (highlights) => nodeRef.current?.setHighlights(highlights),
    setRegisteredProperties: (rules) =>
      nodeRef.current?.setRegisteredProperties(rules),
    viewportScroll: () => nodeRef.current?.viewportScroll() ?? { x: 0, y: 0 },
    scrollOrigin: () => nodeRef.current?.scrollOrigin() ?? { x: 0, y: 0 },
    scrollViewport: (
      x: number,
      y: number,
      target: Element | null,
      relative: boolean | 'step',
      named?: boolean,
    ) => nodeRef.current?.scrollViewport(x, y, target, relative, named),
    snapViewport: (x, y, target, relative, from, named) =>
      nodeRef.current?.snapViewport(x, y, target, relative, from, named) ?? {
        x,
        y,
      },
    layoutNow: () => nodeRef.current?.layoutNow(),
    elementsAt: (x: number, y: number, on?: number) =>
      (nodeRef.current?.settle(), nodeRef.current?.elementsAtPoint(x, y, on)) ??
      [],
    pageElementAt: (x: number, y: number, on: number) =>
      (nodeRef.current?.settle(),
      nodeRef.current?.scrollBarOwnerAt(x, y) ??
        nodeRef.current?.elementAtPoint(x, y, on)) ?? null,
    documentSize: () =>
      nodeRef.current?.documentSize() ?? { width: 0, height: 0 },
    viewportReserved: () =>
      nodeRef.current?.viewportReserved() ?? { width: 0, height: 0 },
    viewportBarRoom: () =>
      nodeRef.current?.viewportBarRoom() ?? { width: 0, height: 0 },
    requestResize: () => nodeRef.current?.requestResize() ?? false,
    interrupted: () => nodeRef.current?.interrupted(),
    animatedAround: (element) =>
      nodeRef.current?.animatedAround(element) ?? null,
    cssAnimations: (element, subtree) =>
      nodeRef.current?.cssAnimationsOf(element, subtree) ?? [],
    cssTransitions: (element, subtree) =>
      nodeRef.current?.cssTransitionsOf(element, subtree) ?? [],
    cssTransitionFrames: (key) =>
      nodeRef.current?.cssTransitionFramesOf(key) ?? null,
    seekTransition: (key, currentTime, holds) =>
      nodeRef.current?.seekTransition(key, currentTime, holds),
    seekAnimation: (key, currentTime, paused, overrides) =>
      nodeRef.current?.seekAnimation(key, currentTime, paused, overrides),
    timeAnimation: (key, timing) => nodeRef.current?.timeAnimation(key, timing),
    effectAnimation: (key, effect) =>
      nodeRef.current?.effectAnimation(key, effect),
    effectTransition: (key, effect) =>
      nodeRef.current?.effectTransition(key, effect),
    rangeAnimation: (key, end, edge) =>
      nodeRef.current?.rangeAnimation(key, end, edge),
    timelineAnimation: (key, kind, el, axis) =>
      nodeRef.current?.timelineAnimation(key, kind, el, axis),
    seekScrolled: (key, mode, time, rate, overrides) =>
      nodeRef.current?.seekScrolled(key, mode, time, rate, overrides),
    viewAdjust: (element, vertical, insets) =>
      nodeRef.current?.viewAdjustOf(element, vertical, insets) ?? null,
    timelineAxis: (element, axis) =>
      nodeRef.current?.timelineAxisOf(element, axis) ?? '',
    timelineSource: (element, axis) =>
      nodeRef.current?.timelineSourceOf(element, axis),
    cancelCss: (kind, key) => nodeRef.current?.cancelCss(kind, key),
    cssKeyframes: (element, pseudo, name, easing, rule) =>
      nodeRef.current?.cssKeyframesOf(element, pseudo, name, easing, rule) ??
      null,
    keyframesRule: (name) => nodeRef.current?.keyframesRule(name) ?? null,
    focusStartAt: (element) => nodeRef.current?.startAt(element),
    transitionCaptureOld: (scope, roots) =>
      nodeRef.current?.transitionCaptureOld(scope, roots) ?? '',
    transitionOutbound: () => nodeRef.current?.transitionOutbound() ?? null,
    transitionInbound: (token) =>
      nodeRef.current?.transitionInbound(token) ?? false,
    transitionCaptureNew: (scope) =>
      nodeRef.current?.transitionCaptureNew(scope) ?? '',
    transitionRemaining: (scope) =>
      nodeRef.current?.transitionRemaining(scope) ?? 0,
    transitionEnd: (scope) => nodeRef.current?.transitionEnd(scope),
    transitionScope: (scope, on) => nodeRef.current?.transitionScope(scope, on),
    importedCss: (href) => nodeRef.current?.importedCss(href) ?? null,
    selectionPoints: () => nodeRef.current?.selectionPoints() ?? null,
    selectedText: () => nodeRef.current?.parent?.selectedText?.() ?? '',
    findText: (query, from, options) =>
      nodeRef.current?.findText(query, from, options) ?? null,
    selectionText: (sc, so, ec, eo) =>
      nodeRef.current?.selectionText(sc, so, ec, eo) ?? null,
    selectPoints: (points) => nodeRef.current?.selectPoints(points),
    setCaret: (point) => nodeRef.current?.setCaret(point),
    movedPoint: (node, offset, granularity, back, within) =>
      nodeRef.current?.movedPoint(node, offset, granularity, back, within) ??
      null,
    scrollState: (element: Element) =>
      nodeRef.current?.scrollStateOf(element) ?? null,
    canvasChanged: (
      element: Element,
      alphaVersion?: number,
      rect?: number[] | null,
    ) => nodeRef.current?.canvasChanged(element, alphaVersion, rect),
    setMediaState: (element: Element, state: MediaState) =>
      nodeRef.current?.setMediaState(element, state),
    setScriptAnimation: (
      element: Element,
      id: number,
      effect: string | null,
      play: string | null,
    ) => nodeRef.current?.setScriptAnimation(element, id, effect, play),
    adoptSheets: (sheets: readonly string[]) =>
      nodeRef.current?.adoptSheets(sheets),
    scriptAnimationValues: (
      element: Element,
      id: number,
      properties: readonly string[],
    ) =>
      nodeRef.current?.scriptAnimationValues(element, id, properties) ?? null,
    scrollElementTo: (
      element: Element,
      to: { x?: number; y?: number },
      relative?: boolean,
      target?: Element | null,
      named?: boolean,
    ) =>
      nodeRef.current?.scrollElementTo(element, to, relative, target, named) ??
      null,
    styleWhileOwed: (element, pseudo) =>
      nodeRef.current?.computedStyle(element, pseudo, true) ?? null,
    layoutOwed: () => nodeRef.current?.layoutOwed() ?? false,
    computedValues: (element, pseudo) =>
      nodeRef.current?.computedStyle(element, pseudo, false, true) ?? null,
    fontMedium: () => nodeRef.current?.fontMedium() ?? 16,
    innerText: (element) => nodeRef.current?.innerText(element) ?? null,
    computedStyle: (
      element: Element,
      pseudo?:
        'before' | 'after' | 'marker' | ScrollPseudo | HighlightPseudo | null,
    ) => nodeRef.current?.computedStyle(element, pseudo ?? null) ?? null,
    customProperty: (
      element: Element,
      name: string,
      pseudo?:
        'before' | 'after' | 'marker' | ScrollPseudo | HighlightPseudo | null,
    ) => nodeRef.current?.customProperty(element, name, pseudo ?? null) ?? null,
    matchMedia: (query: string) => nodeRef.current?.matchMedia(query) ?? false,
    renderBlocked: () => nodeRef.current?.renderBlocked() ?? false,
    fontFaces: () => nodeRef.current?.fontFaces() ?? [],
    matchFonts: (query, text) =>
      nodeRef.current?.matchFonts(query, text) ?? { keys: [], found: false },
    loadFonts: (keys) =>
      nodeRef.current?.loadFonts(keys) ??
      Promise.resolve(keys.map(() => false)),
    fontsSettled: () => nodeRef.current?.fontsSettled() ?? Promise.resolve(),
    scriptFonts: () => nodeRef.current?.scriptFonts() ?? null,
    scriptFontsChanged: (id: number, added: boolean) =>
      nodeRef.current?.scriptFontsChanged(id, added),
    scriptFontSet: (id: number, family: string, init: FontFaceInit) =>
      nodeRef.current?.scriptFontSet(id, family, init),
    svgMeasure: () => nodeRef.current?.svgMeasure() ?? null,
    svgComputed: (el: Element, computed?: boolean) =>
      nodeRef.current?.svgComputed(el, computed) ?? null,
    visitedSets: (el: Element, props: readonly string[]) =>
      nodeRef.current?.visitedSets(el, props) ?? false,
    canvasText: () => nodeRef.current?.canvasText() ?? null,
    systemColors: () => nodeRef.current?.systemColors(),
    foreignRect: (element) => nodeRef.current?.foreignRect(element) ?? null,
    readerPreferences: () => nodeRef.current?.readerPreferences() ?? false,
    preference: (name: string) => nodeRef.current?.preference(name) ?? null,
    overridePreference: (name: string, value: string | null) =>
      nodeRef.current?.overridePreference(name, value),
    mediaEnvironment: () => nodeRef.current?.mediaEnvironment() ?? '',
    pictureOf: (element: Element) =>
      nodeRef.current?.pictures?.pictureOf(element),
    releasePicture: (element: Element) =>
      nodeRef.current?.pictures?.release(element),
    displayShape: () => nodeRef.current?.displayShape() ?? null,
    screenOrientation: () => nodeRef.current?.screenOrientation() ?? null,
    scriptsUnblocked: (script?: Element | null) =>
      nodeRef.current?.scriptsUnblocked(script ?? null) ?? Promise.resolve(),
    beforeUnload: () => nodeRef.current?.unloadCheck?.() ?? true,
    evaluate: (code: string) => nodeRef.current?.evaluate?.(code) ?? null,
    inspectValue: (id: number) => nodeRef.current?.inspectValue?.(id) ?? null,
    releaseValues: () => nodeRef.current?.releaseValues?.(),
    evaluateScript: (ask: RemoteAsk) =>
      nodeRef.current?.evaluateScript?.(ask) ?? Promise.resolve(null),
    generateTestReport: (message: string) =>
      nodeRef.current?.testReport?.(message) ?? false,
    namesThatStyle: (element: Element, attribute: 'class' | 'id') =>
      nodeRef.current?.namesThatStyle(element, attribute) ?? [],
    matchedRules: (element: Element) =>
      nodeRef.current?.matchedRules(element) ?? [],
    styleSheets: () => nodeRef.current?.styleSheets() ?? [],
    registeredSyntax: (name: string) =>
      nodeRef.current?.registeredSyntax(name) ?? null,
    parserWrite: (
      script: Element,
      markup: string,
      run?: (inline: Element) => void,
    ) => nodeRef.current?.parserWrite(script, markup, run) ?? false,
    parserOpen: (element: Element) =>
      nodeRef.current?.parserOpen(element) ?? false,
    parserResume: (script: Element) => nodeRef.current?.parserResume(script),
    loadHeldAgain: () => nodeRef.current?.loadHeldAgain() ?? false,
    loadSoon: () => nodeRef.current?.loadSoon(),
    parserMade: () => nodeRef.current?.parserMade() ?? [],
    parserReplaced: () => nodeRef.current?.parserReplaced() ?? [],
    controlValue: (element: Element) =>
      nodeRef.current?.interactive?.controlValue(element) ?? null,
    setControlValue: (element: Element, value: string | boolean) =>
      nodeRef.current?.interactive?.setControlValue(element, value) ?? false,
    setCheckedness: (
      element: Element,
      checked: boolean,
      tell: (changes: readonly HtmlChange[]) => void,
    ) =>
      nodeRef.current?.interactive?.setCheckedness(element, checked, tell) ??
      false,
    showSelection: (select: Element) =>
      nodeRef.current?.interactive?.showSelection(select),
    controlSelection: (element: Element) =>
      nodeRef.current?.interactive?.controlSelection(element) ?? null,
    setControlSelection: (
      element: Element,
      start: number,
      end: number,
      direction?: FieldSelection['direction'],
    ) =>
      nodeRef.current?.interactive?.setControlSelection(element, {
        start,
        end,
        direction:
          direction === 'forward' || direction === 'backward'
            ? direction
            : 'none',
      }) ?? false,
    scrollControl: (element: Element, x?: number, y?: number) =>
      nodeRef.current?.interactive?.scrollControl?.(element, x, y) ?? false,
    controlScroll: (element: Element) =>
      nodeRef.current?.controlScroll(element) ?? null,
    showPicker: (element: Element) =>
      nodeRef.current?.interactive?.showPicker(element) ?? false,
    commandOption: (element) =>
      nodeRef.current?.interactive?.commandOption?.(element) ?? false,
    hidePickers: (but) => nodeRef.current?.interactive?.hidePickers?.(but),
    pickFiles: (element: Element) =>
      nodeRef.current?.interactive?.pickFiles(element),
    download: (request: HtmlDownloadRequest) =>
      nodeRef.current?.interactive?.download(request) ?? false,
    dragOver: (drop: HtmlDrop) =>
      nodeRef.current?.interactive?.dragOver(drop) ?? false,
    dragLeave: () => nodeRef.current?.interactive?.dragLeave(),
    dropHere: (drop: HtmlDrop) =>
      nodeRef.current?.interactive?.dropHere(drop) ?? Promise.resolve(false),
    setFiles: (element: Element, files: readonly HtmlFile[]) =>
      nodeRef.current?.interactive?.setFiles(element, files),
    // `placed` is the script host's, and no application's: the page's
    // `focus()` scrolls to the element itself
    focus: (element: Element, visible?: boolean, placed?: boolean) =>
      nodeRef.current?.interactive?.focus(element, visible, placed) ?? false,
    toldFocus: (element: Element) =>
      nodeRef.current?.interactive?.told(element),
    focusOutside: () => nodeRef.current?.interactive?.focusOutside() ?? false,
    scriptsBlocked: () => nodeRef.current?.scriptsBlocked() ?? false,
    focusLost: () => nodeRef.current?.interactive?.focusLost() ?? null,
    focusOwed: () => nodeRef.current?.interactive?.focusOwed() ?? null,
    focusHeld: () => nodeRef.current?.interactive?.focusHeld() ?? null,
    blur: () => nodeRef.current?.interactive?.blur(),
    forgetFocus: (element: Element) =>
      nodeRef.current?.interactive?.forgetFocus(element),
    get activeElement() {
      return nodeRef.current?.interactive?.activeElement() ?? null;
    },
    activate: (element: Element) =>
      nodeRef.current?.interactive?.activate(element) ?? false,
    submitForm: (
      form: Element,
      submitter?: Element | null,
      entries?: readonly SubmittedEntry[],
    ) => nodeRef.current?.interactive?.submit(form, submitter ?? null, entries),
    reportValidity: (
      form: Element,
      submitter?: Element | null,
      attempt?: boolean,
    ) =>
      nodeRef.current?.interactive?.reportValidity(
        form,
        submitter ?? null,
        attempt,
      ) ?? true,
    resetForm: (form: Element) => nodeRef.current?.interactive?.reset(form),
  };
}

// --- what happens to the document --------------------------------------------

/** The keys that scroll a document's scroll containers, and how: the
 *  axis, a line, a page or to the end, and which way (`scrollForKey`). */
const SCROLL_KEYS: Record<
  number,
  ['x' | 'y', 'line' | 'page' | 'end', 1 | -1]
> = {
  [XK_DOWN]: ['y', 'line', 1],
  [XK_UP]: ['y', 'line', -1],
  [XK_RIGHT]: ['x', 'line', 1],
  [XK_LEFT]: ['x', 'line', -1],
  [XK_PAGE_DOWN]: ['y', 'page', 1],
  [XK_PAGE_UP]: ['y', 'page', -1],
  [XK_SPACE]: ['y', 'page', 1],
  [XK_HOME]: ['y', 'end', -1],
  [XK_END]: ['y', 'end', 1],
};

/** What the handle reaches through `interactive`, as this render has it. */
interface Live {
  forms: ReturnType<typeof useForms>;
  stops: ReturnType<typeof useFocusStops>;
  onLink?: (href: string, ev: X11MouseEvent<DrawnNode>) => void;
  onDownload?: HtmlDownloadHandler;
  drag: ReturnType<typeof useDocumentDrag>['external'];
  mounting: React.RefObject<boolean>;
}

/** The node core's window has focused, where the element is in a window. */
function focusedNode(view: HtmlViewNode | null): DrawnNode | null {
  // core's node has its window's event manager on its `root`, which its
  // declarations leave out
  const root = (view as unknown as { root?: unknown } | null)?.root as
    { events?: { focused?: DrawnNode | null } } | null | undefined;
  return root?.events?.focused ?? null;
}

/**
 * Whether a press focuses a focusable area it lands in: not a link or a
 * button with no `tabindex` of its own, which WebKit focuses on no press
 * and Chrome and Firefox by the platform (`pressLanded`). Everything else,
 * a `tabindex` element, a field, an editing host, a summary, it focuses, as
 * every engine does.
 */
function pressFocuses(el: Element): boolean {
  if (attr(el, 'tabindex') !== undefined) return true;
  switch (tagOf(el)) {
    case 'a':
    case 'area':
      return attr(el, 'href') === undefined;
    case 'button':
      return false;
    case 'input':
      return !/^(?:button|submit|reset|image)$/.test(inputType(el));
  }
  return true;
}

/**
 * The element's `interactive`: what the handle asks of the widgets and the
 * focus, through `live`, which every render sets — so one object, made
 * once, answers from the render the handle is called after.
 */
function documentInteraction(
  view: React.RefObject<HtmlViewNode | null>,
  root: React.RefObject<DrawnNode | null>,
  live: React.RefObject<Live | null>,
): DocumentInteraction {
  /** The document's element a node takes the focus for. */
  const owner = (node: DrawnNode | null): Element | null => {
    const now = live.current;
    if (!node || !now) return null;
    return now.forms.controlOf(node) ?? now.stops.elementOf(node);
  };
  return {
    // Core's press goes to the nearest node that takes the focus, and what the
    // document draws has none under it but the surface. A browser leaves the
    // focus where it is when the nearest area that takes it around the press
    // has it, which a page's `mousedown` may just have done: a button that
    // focuses itself there lost the focus again as the handler returned. Told
    // a microtask later, a blur put right here is one the page never hears.
    // And it gives the focus to that area where it does not have it, as
    // `mousedown`'s default action does in every engine: a stop is mounted
    // for a few areas alone, and takes no press, so a click on a `tabindex`
    // element focused nothing. But for a link or a button with no
    // `tabindex` of its own (`pressFocuses`), which WebKit focuses on no
    // press and Chrome and Firefox by the platform: the focus goes nowhere
    // there, as it always did. A press lights no ring on what it focuses
    // (`userInput('pointer')`), but where it takes the keys typed in it.
    pressLanded(at) {
      const now = live.current;
      if (!now) return;
      const held = view.current?.focusedElement ?? null;
      const keep = (el: Element): void => {
        // and its ring as it was: a press that moves no focus changes
        // nothing of whether it shows
        const shows = !!view.current?.focusShows;
        this.focus(el);
        if (shows) view.current?.setFocus(el, true);
      };
      let area = false;
      for (let el = at; el; el = flatParentOf(el)) {
        if (el === held) {
          keep(el);
          return;
        }
        // a host whose root delegates its focus is focused through what in
        // it takes the focus, whatever its own tabindex: what in it has the
        // focus keeps it, and else its focus delegate takes it (HTML 6.6.3,
        // "get the focusable area"), as every engine has it
        if (shadowRootOf(el)?.delegatesFocus) {
          if (held && shadowIncludingInclusiveAncestor(el, held)) {
            keep(held);
            return;
          }
          const delegate = view.current?.focusDelegate(el) ?? null;
          if (delegate) {
            area = true;
            if (this.focus(delegate)) return;
            break;
          }
          continue;
        }
        if (focusableElement(el)) {
          area = true;
          if (pressFocuses(el) && this.focus(el)) return;
          break;
        }
      }
      // a press on a link or a button is one on what takes the focus, which a
      // script's focus after it rings no more than after a press it focused
      if (!area) now.forms.pressedNothing();
      // and a focus owed to something else is not what the press wanted
      if (now.forms.owed()) now.forms.letGo();
    },
    controlValue: (el) => live.current?.forms.value(el) ?? null,
    setControlValue: (el, value) =>
      live.current?.forms.setValue(el, value) ?? false,
    setCheckedness: (el, checked, tell) =>
      live.current?.forms.setValue(el, checked, tell) ?? false,
    showSelection: () => live.current?.forms.showSelection(),
    controlSelection: (el) => live.current?.forms.selection(el) ?? null,
    controlIndexAt: (el, x, y) => live.current?.forms.indexAt(el, x, y) ?? null,
    controlRangeRects: (el, start, end) =>
      live.current?.forms.rangeRects(el, start, end) ?? null,
    setControlSelection: (el, selection) =>
      live.current?.forms.setSelection(el, selection) ?? false,
    scrollControl: (el, x, y) =>
      live.current?.forms.scrollField(el, x, y) ?? false,
    controlScrolled: (el) => live.current?.forms.scrolled(el) ?? null,
    showPicker: (el) => live.current?.forms.showPicker(el) ?? false,
    commandOption: (el) => live.current?.forms.commandOption(el) ?? false,
    hidePickers: (but) => live.current?.forms.hidePickers(but),
    download: (request) => {
      const save = live.current?.onDownload;
      save?.(request);
      return !!save;
    },
    dragOver: (drop) => live.current?.drag.over(drop) ?? false,
    dragLeave: () => live.current?.drag.leave(),
    dropHere: (drop) => live.current?.drag.drop(drop) ?? Promise.resolve(false),
    pickFiles: (el) => live.current?.forms.pickFiles(el),
    setFiles: (el, files) => live.current?.forms.setFiles(el, files),
    focus: (el, visible, placed) => {
      const now = live.current;
      if (!now) return false;
      const had = view.current?.focusedElement === el;
      now.forms.scriptFocus(el, visible, placed);
      const took = now.forms.focusControl(el) || now.stops.focus(el);
      // one that has the focus already is told nothing, and has it
      // indicated where the page says to all the same (HTML 6.6.3, the
      // focus() method steps, after the focusing steps)
      if (had && visible && view.current?.focusedElement === el) {
        view.current.setFocus(el, true);
      }
      // one with nothing mounted yet to take it is told it has it next
      // (`told`), and shows as this ask says
      if (!took && !focusableElement(el)) now.forms.scriptFocus(null);
      // A dialog with nothing in it that takes the focus takes it itself
      // (HTML 4.11.4.2, the dialog focusing steps), and is the page's
      // `activeElement`, as a browser's is. No widget or stop is mounted
      // for one, so the focus is held as it is for an element still to
      // mount one (`told`): the keys — Escape, which closes a modal one —
      // come through the document and are told at the dialog.
      // So is a scrollable region a script focuses (HTML 6.6.2), which has
      // no stop either: the scroll keys reach it through the document, and
      // scroll it, as they scroll what holds the focus
      if (
        !took &&
        root.current &&
        ((tagOf(el) === 'dialog' && attr(el, 'open') !== undefined) ||
          (!focusableElement(el) && !!view.current?.scrollableRegion(el)))
      ) {
        // what had it hears it go now, so that its getting it back when
        // the dialog closes, in the same task, is news to it
        now.forms.letGo();
        if (now.forms.focusedOwed(el)) now.stops.hold();
        return true;
      }
      return took;
    },
    told: (el) => {
      const now = live.current;
      if (now?.forms.focusedOwed(el)) now.stops.hold();
    },
    settleFocus: () => {
      const now = live.current;
      const el = now?.forms.owed();
      if (el) void (now!.forms.focusControl(el) || now!.stops.focus(el));
    },
    forgetFocus: (el) => {
      const now = live.current;
      now?.forms.forget(el);
      // and core's, where a widget or a stop of it still has it: its blur
      // finds nothing holding the element, and tells nothing
      const node = focusedNode(view.current);
      if (node && owner(node) === el) {
        node.blur();
        // and the document keeps the keys, as after a `blur()`: Tab goes on
        // from where the element stood, where core's own started again at
        // the window's first stop
        now?.stops.hold();
      }
    },
    blur: () => {
      const now = live.current;
      const forms = now?.forms;
      const node = focusedNode(view.current);
      if (forms?.owed()) {
        forms.letGo();
        // and core's focus, where it went into the element's widget all the
        // same: core's button, box and radio keep their focus to themselves
        // and tell nothing of taking it, so the debt stays, and a widget
        // left holding it answered for the element after its `blur()`
        if (node && owner(node)) {
          node.blur();
          now?.stops.hold();
        }
        return;
      }
      if (node && owner(node)) {
        node.blur();
        // the document keeps the keys, told at its body, as a browser's does
        // once what had the focus lets it go to the viewport (HTML 6.6.4):
        // with no focused node core sends a key to the window, past the
        // page, and an Escape after a `blur()` closed no dialog
        now?.stops.hold();
      }
      // and the page hears it before `blur()` returns (HTML 6.6.4, the
      // unfocusing steps), where core's blur is told a microtask later for a
      // move between two fields: a `focus()` straight after it found the
      // element still holding the focus, and told nothing
      forms?.letGo();
    },
    activeElement: () =>
      activeOf(live.current?.forms.owed() ?? owner(focusedNode(view.current))),
    focusLost: () => live.current?.forms.lost() ?? null,
    mounting: () => !!live.current?.mounting.current,
    focusOwed: () => live.current?.forms.owed() ?? null,
    // a stop's element, where the page's focus is the stop's: not the
    // stand-in's, whose element is a focus owed, nor a widget's
    focusHeld: () => {
      const now = live.current;
      const node = focusedNode(view.current);
      if (!now || !node || now.forms.owed() || now.stops.holds(node)) {
        return null;
      }
      return now.stops.elementOf(node);
    },
    focusOutside: () => {
      const inside = root.current;
      let at: DrawnNode | null = focusedNode(view.current);
      if (!at || !inside) return false;
      for (; at; at = at.parent as DrawnNode | null) {
        if (at === inside) return false;
      }
      return true;
    },
    activate: (el) => {
      const node = view.current;
      const now = live.current;
      if (!node || !now) return false;
      const href = node.hrefOf(el);
      if (href !== null) {
        now.onLink?.(
          href,
          syntheticClick(NO_MODIFIERS, node, root.current, el),
        );
        return true;
      }
      return now.forms.activate(el);
    },
    submit: (form, submitter, entries) =>
      live.current?.forms.submitNow(form, submitter, entries),
    reportValidity: (form, submitter, attempt) =>
      live.current?.forms.validate(form, submitter, attempt) ?? true,
    reset: (form) => live.current?.forms.resetNow(form),
  };
}

/** The form controls a disabled one hears nothing at: no press reaches
 *  it, as none reaches one in a browser. */
const CONTROLS = new Set(['button', 'input', 'select', 'textarea']);

/** What a press on a control's widget ticks or presses: its click is the
 *  widget's to tell, after the box changes (`widgets.ts`). */
const CLICKS_ITSELF = new Set([
  'file',
  'checkbox',
  'radio',
  'submit',
  'reset',
  'button',
]);

/**
 * The document's pointer and key events, told to the host before anything
 * else does anything about them: the root's capture phase, which runs
 * before a widget's own handlers. A press's `mousedown`, cancelled, keeps
 * the press from focusing or selecting, as `preventDefault()` keeps it in
 * a browser, and a `keydown` keeps the key from the field it was typed in.
 * The `click` is the press and the release together, on the nearest
 * element both were on (UI Events 3.5), and `clicked` answers whether its
 * default — a link followed, a button pressed — goes on.
 */
function useDocumentEvents(
  onDomEvent: DomEventHandler | undefined,
  view: React.RefObject<HtmlViewNode | null>,
  forms: ReturnType<typeof useForms>,
  stops: ReturnType<typeof useFocusStops>,
  embedded: Embedded,
  readClipboard?: () => Promise<HtmlClipboardData>,
  movesHeard?: () => boolean,
) {
  const pressed = React.useRef<Element | null>(null);
  /** The wheel's gesture over what is mounted beside the document
   *  (`onWheel`): when its last turn was, and whether what is mounted had
   *  room for its first. */
  const beside = React.useRef<{ at: number; room: boolean } | null>(null);
  /** The wheel transaction under way (UI Events 5.4.1): the element its
   *  first wheel was over, and when the last of its wheels was. */
  const wheeling = React.useRef<{
    el: Element;
    at: number;
    x: number;
    y: number;
    parent: unknown;
    prev: unknown;
  } | null>(null);
  /** Where that press was, on what the document draws. */
  const pressPoint = React.useRef<{ x: number; y: number } | null>(null);
  const released = React.useRef<Element | null>(null);
  /** The element each button held was pressed on: a click needs its own
   *  press, whatever was pressed since. */
  const pressedBy = React.useRef(new Map<number, Element>());
  /** The pseudo-element each button went down on, and the last release's
   *  (`pseudoTarget`), which a click carries where both are the same. */
  const pressedPseudo = React.useRef(new Map<number, string | undefined>());
  const releasedPseudo = React.useRef<string | undefined>(undefined);
  /** What core's count of a press has to be taken back by: it counts
   *  presses close together whichever button made them, and a click's count
   *  starts again with a button (UI Events 3.5). */
  const countFrom = React.useRef(0);
  const lastButton = React.useRef(0);
  /** Where the last press was, while the pointer has stayed there: a press
   *  dragged away was no click, and the next is a first one. */
  const stayedAt = React.useRef<{ x: number; y: number } | null>(null);
  /** The keys down, which a press of one again is the repeat of. */
  const keysDown = React.useRef(new Set<number>());
  /** Whether the press was on a scroll container's bar: no click, no
   *  link, no event of the page's comes of it. */
  const barPress = React.useRef(false);
  /** Whether it is on the corner a box is resized by, which is dragged. */
  const cornerPress = React.useRef(false);
  /** The scroller the bar being pressed is of. */
  const barOwner = React.useRef<Element | null>(null);
  /** The finger down, where the backend says a press is one: where it
   *  was, the last few points it went through, `[ms, x, y]`, for its speed
   *  as it lets go, whether it has become a pan — which no click, no
   *  link and no more of the page's events come of — and whether the page
   *  cancelled the `touchmove` that would have made it one, which keeps it
   *  a press to its release. */
  const finger = React.useRef<{
    x: number;
    y: number;
    samples: [number, number, number][];
    panning: boolean;
    held?: boolean;
    /** Whether it pans nothing, there being nothing that can go that way:
     *  its pointer is cancelled, and its touch told to its end. */
    still?: boolean;
  } | null>(null);
  /** Whether the last press was a finger's that panned, or that went as far
   *  and was the page's: neither is a tap. */
  const panned = React.useRef(false);
  const fire = (
    type: HtmlDomEventType,
    target: Element,
    init?: DomEventInit,
  ): boolean => fireDomEvent(onDomEvent, type, target, init);

  /** The element a pointer event is on: the control whose widget it is in,
   *  or what the document draws under it. A disabled control hears none. */
  const pointedAt = (ev: X11MouseEvent<DrawnNode>): Element | null => {
    const node = view.current;
    const control = forms.controlOf(ev.target as DrawnNode);
    return (
      control ??
      (node && ev.target === (node as unknown)
        ? node.elementAtPoint(ev.x, ev.y)
        : null)
    );
  };
  /** The pseudo-element of `target`'s a press is on, as `pseudo()` names
   *  it with no `::`, where it is on one of what the document draws. */
  const pseudoAt = (
    ev: X11MouseEvent<DrawnNode>,
    target: Element,
  ): string | undefined => {
    const node = view.current;
    if (!node || ev.target !== (node as unknown)) return undefined;
    const at = node.pseudoAtPoint(ev.x, ev.y);
    return at && at.element === target ? at.which : undefined;
  };
  const mouse = (ev: X11MouseEvent<DrawnNode>): DomEventInit => ({
    ...(isTouch(ev) && {
      pointerType: 'touch' as const,
      windowX: ev.x,
      windowY: ev.y,
      ...contactOf(ev),
    }),
    ...documentPoint(ev, view.current?.getClientRects()[0]),
    screenX: ev.screenX,
    screenY: ev.screenY,
    button: domButton(ev.button),
    detail: ev.detail === undefined ? undefined : ev.detail - countFrom.current,
    locks: domLocks(ev.nativeEvent?.buttons ?? 0),
    ...modifiersOf(ev),
  });
  /** What a move is told as: its point, and what ntk gathered since the last
   *  one it handed on. Its samples are device pixels from the window's
   *  corner, and the event's logical pixels. */
  const moved = (ev: X11MouseEvent<DrawnNode>): DomEventInit => {
    const init: DomEventInit = {
      ...mouse(ev),
      button: 0,
      detail: 0,
      buttons: domButtons(ev.nativeEvent?.buttons ?? 0),
    };
    const native = ev.nativeEvent as
      | {
          x?: number;
          y?: number;
          time?: number;
          coalesced?: { x: number; y: number; time?: number }[];
        }
      | undefined;
    const list = native?.coalesced;
    if (list && list.length > 1) {
      const scale = (ev.target as DrawnNode | null)?.scale ?? 1;
      const by = {
        x: (init.x ?? 0) - ev.x,
        y: (init.y ?? 0) - ev.y,
      };
      const now = native.time ?? 0;
      init.samples = list.map((sample) => [
        sample.x / scale + by.x,
        sample.y / scale + by.y,
        Math.max(0, now - (sample.time ?? now)),
      ]);
    }
    return init;
  };
  /** The element a pointer's event that hit nothing goes to: a button held
   *  past the document's edge goes on being told, at the root, where a
   *  browser's does. */
  const offDocument = (): Element | null => {
    const doc = view.current?.document;
    return doc ? rootElementOf(doc) : null;
  };
  /** What a key is typed at: a control's widget, a stop's element, the
   *  element a focus is owed to (`stops.ts`), or the document's body where
   *  the document itself has the focus. */
  const keyedAt = (target: DrawnNode): Element | null => {
    const node = view.current;
    if (!node) return null;
    const owner = forms.controlOf(target) ?? stops.elementOf(target);
    if (owner) return owner;
    return node.document ? bodyOf(node.document) : null;
  };
  const key =
    (type: 'keydown' | 'keyup') => (ev: X11KeyboardEvent<DrawnNode>) => {
      // a key a composition takes is the composition's, which types its text
      if (!onDomEvent || ev.composing) return;
      // a key typed in an `<iframe>`'s document is that document's: the
      // embedding page neither hears it nor can cancel it
      if (embedded.contains(ev.target as DrawnNode)) return;
      const target = keyedAt(ev.target as DrawnNode);
      if (!target) return;
      const names = domKey(ev);
      const native = ev.nativeEvent as
        { keycode?: number; buttons?: number; repeat?: boolean } | undefined;
      const keycode = native?.keycode ?? ev.keysym ?? 0;
      const repeat =
        type === 'keydown' && (native?.repeat ?? keysDown.current.has(keycode));
      if (type === 'keydown') keysDown.current.add(keycode);
      else keysDown.current.delete(keycode);
      const go = fire(type, target, {
        key: names.key,
        code: names.code,
        repeat,
        locks: domLocks(native?.buttons ?? 0),
        ...modifiersOfKey(modifiersOf(ev), names.key, type === 'keydown'),
      });
      if (!go) ev.preventDefault();
    };
  const keyDown = key('keydown');
  /** An arrow key on a radio button, the page having let it be: the next
   *  radio of its group, or the one before, focused and checked, and the
   *  key kept from the widget, whose group holds the one radio. */
  const radioKey = (ev: X11KeyboardEvent<DrawnNode>) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const forward =
      ev.keysym === XK_RIGHT || ev.keysym === XK_DOWN
        ? true
        : ev.keysym === XK_LEFT || ev.keysym === XK_UP
          ? false
          : null;
    const enter = ev.keysym === XK_RETURN || ev.keysym === XK_KP_ENTER;
    if (forward === null && !enter) return;
    // what has the focus, as Space finds it: a focus a script's `focus()`
    // owes reaches the radio through the stand-in until its widget is in
    const el =
      forms.owed() ??
      view.current?.focusedElement ??
      forms.controlOf(ev.target as DrawnNode) ??
      keyedAt(ev.target as DrawnNode);
    if (!el || tagOf(el) !== 'input') return;
    const type = (attr(el, 'type') ?? '').trim().toLowerCase();
    // Enter on a box or a radio is the form's, and ticks nothing (HTML
    // 4.10.21.2)
    if (enter && (type === 'checkbox' || type === 'radio')) {
      forms.submitFrom(el);
    } else if (type === 'radio' && forward !== null) {
      forms.radioStep(el, forward);
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
  };
  const keyUp = key('keyup');
  /** Whether what is `:active` is so by a held Space, which a release of
   *  the pointer leaves alone. */
  const keyActive = React.useRef(false);
  /**
   * Space held on a button or a box activates it as a press does, and is
   * `:active` until it comes up (HTML 4.16.3, "being activated"); another
   * key — a Tab away — lets it go, as Chromium and Gecko do.
   */
  const spaceActive = (ev: X11KeyboardEvent<DrawnNode>, down: boolean) => {
    const node = view.current;
    if (!node) return;
    const space = ev.keysym === XK_SPACE || ev.codepoint === 32;
    if (!space) {
      // another key lets a held Space go, and a Tab, which takes the focus
      // away, a press of the pointer's too, as Chromium has it
      if (down && (keyActive.current || ev.keysym === XK_TAB)) {
        keyActive.current = false;
        node.setActive(null);
      }
      return;
    }
    if (!down) {
      if (keyActive.current) {
        keyActive.current = false;
        node.setActive(null);
      }
      return;
    }
    // a Space the page cancelled activates nothing
    if (ev.defaultPrevented) return;
    // what has the focus: a widget's or a stop's element, or the one a
    // focus is owed to, which a key a script's `focus()` was just followed
    // by reaches through the stand-in
    // (the control whose widget the key reached first: a radio's widget
    // tells no focus of its own, and the focused element is the last one's)
    const reached = ev.target as DrawnNode;
    const target =
      forms.owed() ??
      forms.controlOf(reached) ??
      stops.elementOf(reached) ??
      node.focusedElement;
    // and one a `keydown` listener disabled is activated no more
    if (!target || !activatedBySpace(target) || isDisabled(target)) return;
    keyActive.current = true;
    // the element alone, as Chromium and Gecko have a key's activation
    node.setActive(target, true);
  };
  /** What a composition is at, told as a key is: where the focus is. */
  const composition =
    (type: 'compositionstart' | 'compositionupdate' | 'compositionend') =>
    (ev: X11KeyboardEvent<DrawnNode> & { data?: string }) => {
      if (!onDomEvent || embedded.contains(ev.target as DrawnNode)) return;
      const target = keyedAt(ev.target as DrawnNode);
      if (target) fire(type, target, { data: ev.data });
    };
  /** The key just told, where it is the clipboard's chord and the page let
   *  it be: told as what it is, before core's own copy, cut or paste. An
   *  event is told at once and a read of the clipboard is not, so with a
   *  clipboard to read, a paste stops core's and is the page's to make. */
  const clipboardKey = (ev: X11KeyboardEvent<DrawnNode>) => {
    if (!onDomEvent || ev.defaultPrevented || ev.composing) return;
    if (embedded.contains(ev.target as DrawnNode)) return;
    const chord = clipboardChord(ev, view.current?.app);
    const target = chord && keyedAt(ev.target as DrawnNode);
    if (!chord || !target) return;
    // a paste as plain text is a paste of the text alone: the page hears
    // no other type, and inserts what it is handed (WPT's tentative
    // paste-as-plaintext-data)
    const plain = chord === 'pasteText';
    const type = plain ? 'paste' : chord;
    if (type === 'paste' && readClipboard) {
      ev.preventDefault();
      const told = (clipboard: HtmlClipboardData) => {
        if (!view.current) return;
        const text = clipboard['text/plain'];
        fire('paste', target, {
          clipboard: !plain
            ? clipboard
            : typeof text === 'string'
              ? { 'text/plain': text }
              : {},
        });
      };
      readClipboard().then(told, () => told({}));
      return;
    }
    if (!fire(type, target, modifiersOf(ev))) ev.preventDefault();
  };
  /** A finger's move, in logical pixels: a pan once it has gone
   *  `TOUCH_SLOP_PX` from where it was pressed and `touch-action` lets it,
   *  and the page's pointer then cancelled. Answers whether it panned. */
  const fingerMoved = (ev: X11MouseEvent<DrawnNode>): boolean => {
    const f = finger.current;
    const node = view.current;
    if (!f || !node) return false;
    const last = f.samples[f.samples.length - 1];
    f.samples.push([nowMs(), ev.x, ev.y]);
    if (f.samples.length > 8) f.samples.shift();
    if (f.still) {
      const target = pressed.current;
      if (onDomEvent && target) fire('touchmove', target, mouse(ev));
      return true;
    }
    if (!f.panning) {
      if (f.held) return false;
      if (Math.hypot(ev.x - f.x, ev.y - f.y) < TOUCH_SLOP_PX) return false;
      // the page hears the move that would pan first, as its `touchmove`,
      // and may keep it a press, as Chromium tells a touch before it
      // scrolls (Touch Events 2, 8)
      const target = pressed.current;
      if (onDomEvent && target && !fire('touchmove', target, mouse(ev))) {
        f.held = true;
        return false;
      }
      // the whole way from the press, as the content follows the finger
      const pans = node.touchPan(ev.x - f.x, ev.y - f.y);
      if (!pans) {
        f.held = true;
        return false;
      }
      // a pan of nothing, where nothing can scroll that way: the pointer is
      // the browser's all the same, and the touch goes on being told
      if (pans === 'still') {
        f.still = true;
        if (onDomEvent && target) {
          fire('pointercancel', target, { ...mouse(ev), touchGoesOn: true });
        }
        return true;
      }
      f.panning = true;
      if (onDomEvent && target) fire('pointercancel', target, mouse(ev));
      return true;
    }
    node.touchPan(ev.x - last[1], ev.y - last[2]);
    return true;
  };
  /** How fast the finger was going as it let go, in logical pixels a
   *  millisecond: across the points of the last `FLING_WINDOW_MS`, as a
   *  browser's velocity tracker reads it, so a finger that stopped before
   *  it lifted flings nothing. */
  const fingerSpeed = (x: number, y: number): { x: number; y: number } => {
    const f = finger.current;
    if (!f) return { x: 0, y: 0 };
    const now = nowMs();
    f.samples.push([now, x, y]);
    const recent = f.samples.filter(([t]) => now - t <= FLING_WINDOW_MS);
    const first = recent[0];
    const dt = now - (first?.[0] ?? now);
    if (!first || recent.length < 2 || dt < 1) return { x: 0, y: 0 };
    return { x: (x - first[1]) / dt, y: (y - first[2]) / dt };
  };

  return {
    onMouseDownCapture: (ev: X11MouseEvent<DrawnNode>) => {
      // what is done in a media element's controls is the user agent's,
      // and no page hears it (HTML 4.8.11.13)
      if (view.current?.playback.elementOf(ev.target)) return;
      forms.userInput('pointer');
      pressed.current = null;
      panned.current = false;
      // a press on the corner a box is resized by is the corner's: no page
      // hears it, and it focuses and selects nothing, in any engine, so it
      // goes no further
      if (
        ev.button === 1 &&
        !isTouch(ev) &&
        view.current?.resizeAt(ev.x, ev.y)
      ) {
        cornerPress.current = true;
        barPress.current = true;
        barOwner.current = null;
        finger.current = null;
        ev.capturePointer?.();
        ev.preventDefault();
        return;
      }
      cornerPress.current = false;
      // a finger pans what it presses once it moves (`fingerMoved`)
      finger.current = isTouch(ev)
        ? { x: ev.x, y: ev.y, samples: [[nowMs(), ev.x, ev.y]], panning: false }
        : null;
      if (finger.current) view.current?.touchStart(ev.x, ev.y);
      // a press on a scroll container's bar is the bar's (`defaultMouseDown`),
      // but for a finger's, which goes to what the bar is drawn over
      const node = view.current;
      if (
        node &&
        !finger.current &&
        ev.target === (node as unknown) &&
        node.scrollBarAt(ev.x, ev.y)
      ) {
        barPress.current = true;
        // a page hears it pressed at the scroller, which keeps nothing from
        // scrolling (WPT's pointerevent_mouse-pointer-on-scrollbar)
        barOwner.current = node.scrollBarOwnerAt(ev.x, ev.y);
        if (barOwner.current && onDomEvent) {
          fire('mousedown', barOwner.current, mouse(ev));
        }
        return;
      }
      barPress.current = false;
      // what the press goes down on, found once: `:active` may change what
      // is drawn there, as `#wrapper:active { display: none }` does, and
      // the page hears the press at what it went down on all the same
      const target = pointedAt(ev);
      // what a button goes down on is `:active` until it comes up, whatever
      // the page does with the press and whichever button it is, as
      // Chromium, Gecko and WebKit have it — but for the press core makes
      // of a held Space as it activates the control (its
      // `synthesizeClick`), which leaves the key's `:active` as it is
      if (!keyActive.current) node?.setActive(target);
      if (ev.button !== lastButton.current || !stayedAt.current) {
        countFrom.current = ev.detail - 1;
      } else if (ev.detail === 1) countFrom.current = 0;
      lastButton.current = ev.button;
      stayedAt.current = { x: ev.x, y: ev.y };
      if (node) node.pressesBefore = countFrom.current;
      if (!onDomEvent) return;
      if (!target) return;
      pressed.current = target;
      pressPoint.current =
        ev.target === (node as unknown) ? { x: ev.x, y: ev.y } : null;
      pressedBy.current.set(ev.button, target);
      // a press on what the document draws holds the pointer until its
      // release, wherever that is: a stroke dragged off the window ends
      if (ev.target === (node as unknown)) ev.capturePointer?.();
      const pseudo = pseudoAt(ev, target);
      pressedPseudo.current.set(ev.button, pseudo);
      if (!fire('mousedown', target, { ...mouse(ev), pseudo })) {
        ev.preventDefault();
        return;
      }
      // the press's selection starts here (Chromium's
      // `DispatchSelectStart`), and a page that says no has its press go on
      // as a press and its text stay as it was
      if (
        ev.button === 1 &&
        !finger.current &&
        ev.target === (node as unknown) &&
        node?.startsSelectionAt(
          ev.x,
          ev.y,
          ev.detail - countFrom.current > 1,
        ) &&
        !fire('selectstart', target, modifiersOf(ev))
      ) {
        node.selectsNothing();
      }
    },
    // the menu a secondary press asks for, which X11 and macOS ask on the
    // press: an event of its own in core, after it, and the page's to keep
    // from opening
    onContextMenuCapture: (ev: X11MouseEvent<DrawnNode>) => {
      if (!onDomEvent) return;
      const target = pressed.current ?? pointedAt(ev);
      if (
        target &&
        !fire('contextmenu', target, {
          ...mouse(ev),
          pseudo: pseudoAt(ev, target),
        })
      ) {
        ev.preventDefault();
        // and no menu of the application's around the document either, as a
        // browser shows none of its own: core's `<ContextMenu>` opens from
        // the bubble, whether or not the press was cancelled
        ev.stopPropagation();
      }
    },
    onMouseUpCapture: (ev: X11MouseEvent<DrawnNode>) => {
      released.current = null;
      if (view.current?.playback.elementOf(ev.target)) return;
      if (cornerPress.current) {
        cornerPress.current = false;
        view.current?.resizeEnds();
        return;
      }
      if (!keyActive.current) view.current?.setActive(null);
      const f = finger.current;
      if (f) {
        const speed = fingerSpeed(ev.x, ev.y);
        finger.current = null;
        view.current?.touchEnd(
          f.panning ? speed.x : 0,
          f.panning ? speed.y : 0,
        );
        // a pan is no press of the page's any more: no release, no click
        if (f.panning) {
          panned.current = true;
          return;
        }
        // nor is a finger that went past the slop a tap, whoever kept it
        // from panning: its release clicks nothing
        if (f.held || f.still) panned.current = true;
      }
      if (barPress.current) {
        const owner = barOwner.current;
        barOwner.current = null;
        if (owner && onDomEvent) fire('mouseup', owner, mouse(ev));
        return;
      }
      if (!onDomEvent) return;
      const target = pointedAt(ev) ?? (pressed.current && offDocument());
      if (!target) return;
      released.current = target;
      const pseudo = pseudoAt(ev, target);
      releasedPseudo.current = pseudo;
      // nothing to keep from happening: a cancelled release still clicks
      fire('mouseup', target, {
        ...mouse(ev),
        pseudo,
        ...(panned.current && { swiped: true }),
      });
    },
    onKeyDownCapture: (ev: X11KeyboardEvent<DrawnNode>) => {
      view.current?.noteInput();
      if (embedded.contains(ev.target as DrawnNode)) return;
      // a modifier alone, or a chord, is no move through the document:
      // Ctrl+C after a click leaves a script's focus without its ring
      if (!(ev.ctrlKey || ev.altKey || ev.metaKey || isModifierKey(ev))) {
        forms.userInput('keyboard');
      }
      keyDown(ev);
      // once the page has heard it, and only where it let it be
      spaceActive(ev, true);
      clipboardKey(ev);
      radioKey(ev);
    },
    onKeyUpCapture: (ev: X11KeyboardEvent<DrawnNode>) => {
      if (!embedded.contains(ev.target as DrawnNode)) spaceActive(ev, false);
      keyUp(ev);
    },
    onCompositionStartCapture: composition('compositionstart'),
    onCompositionUpdateCapture: composition('compositionupdate'),
    onCompositionEndCapture: composition('compositionend'),
    onMouseMoveCapture: (ev: X11MouseEvent<DrawnNode>) => {
      const node = view.current;
      if (cornerPress.current) {
        node?.resizeTo(ev.x, ev.y);
        return;
      }
      const stayed = stayedAt.current;
      if (stayed && Math.hypot(ev.x - stayed.x, ev.y - stayed.y) > CLICK_SLOP) {
        stayedAt.current = null;
      }
      if (finger.current && fingerMoved(ev)) return;
      node?.notePointer(ev.x, ev.y);
      // over what the document draws, `:hover` moves before the page hears
      // the move (`pointerMoved`); over a control's widget, or a frame's
      // mount, the pointer is over its element, which the document hovers
      // with all around it: the node hears only the moves over what it
      // draws (`pointerBeside`)
      if (node && ev.target === (node as unknown)) node.pointerMoved(ev);
      else if (node) {
        const target = ev.target as DrawnNode;
        const bar = node.playback.elementOf(target);
        node.pointerBeside(
          ev.x,
          ev.y,
          bar ?? forms.controlOf(target) ?? embedded.elementOf(target),
        );
        if (bar) return;
      }
      // a move nothing listens for costs the hit test nothing, and lays
      // nothing out: `elementAtPoint` settles what is owed. A finger's may
      // be another document's to hear, whose listeners this one knows
      // nothing of
      if (!onDomEvent) return;
      if (movesHeard?.() === false && !(isTouch(ev) && pressed.current)) return;
      // the pointer over a frame is over the frame's element, to the page
      // that holds it, and its moves are the frame's own
      const frame = embedded.elementOf(ev.target as DrawnNode);
      if (frame) {
        // a finger's moves are the view's it pressed wherever it goes, so
        // one through a frame may be over none (`DomHost._fingerMoves`)
        if (!isTouch(ev)) fire('mouseover', frame, mouse(ev));
        return;
      }
      const target = pointedAt(ev) ?? (pressed.current && offDocument());
      if (!target) return;
      fire('mousemove', target, moved(ev));
    },
    onMouseLeave: (ev: X11MouseEvent<DrawnNode>) => {
      view.current?.notePointer(null);
      view.current?.pointerLeft();
      if (!onDomEvent || movesHeard?.() === false) return;
      const at = offDocument();
      if (at) fire('mouseleave', at, mouse(ev));
    },
    onWheelCapture: (ev: X11WheelEvent<DrawnNode>) => {
      // where it turned, for the scroll container under it to take it
      // (`canScroll`)
      view.current?.wheelAt({ x: ev.x, y: ev.y });
      if (!onDomEvent) return;
      // a wheel soon after the last is of its transaction, and goes to the
      // element the transaction's first went to, whatever has come under
      // the pointer since, as long as that is still in the document
      // and a pointer that moved ends it
      const now = wheelClock.now();
      const was = wheeling.current;
      const target =
        was &&
        now - was.at < WHEEL_TRANSACTION_MS &&
        Math.abs(ev.x - was.x) < 2 &&
        Math.abs(ev.y - was.y) < 2 &&
        // nor is it the same transaction once its target was moved, or
        // is no longer drawn
        was.el.parent === was.parent &&
        was.el.prev === was.prev &&
        inDocument(was.el) &&
        view.current?.elementRect(was.el)
          ? was.el
          : pointedAt(ev as unknown as X11MouseEvent<DrawnNode>);
      if (!target) {
        wheeling.current = null;
        return;
      }
      wheeling.current = {
        el: target,
        at: now,
        x: ev.x,
        y: ev.y,
        parent: target.parent,
        prev: target.prev,
      };
      // a page that takes the wheel for itself keeps the pane from
      // scrolling with it, as a canvas does
      const go = fire('wheel', target, {
        ...documentPoint(ev, view.current?.getClientRects()[0]),
        ...modifiersOf(ev as unknown as Partial<X11MouseEvent<DrawnNode>>),
        deltaX: ev.deltaX,
        deltaY: ev.deltaY,
      });
      if (!go) ev.preventDefault();
    },
    /**
     * The wheel over what is mounted beside the document — a frame, a field,
     * a player — whose element a scroll container of the document's holds.
     * Core asks each node out from the one under the pointer, and the mount
     * is beside the document's and not in it, so the wheel went from a frame
     * with nothing to scroll straight to the page, past the panel the frame
     * is in. What is mounted has the wheel where it has room for it, then
     * the document's scroll containers, and then core's walk goes on. Which
     * it is holds for the gesture, as core latches one: a frame scrolled to
     * its end does not hand on the rest of the flick.
     */
    onWheel: (ev: X11WheelEvent<DrawnNode>) => {
      const node = view.current;
      if (!node || ev.defaultPrevented) return;
      if ((ev.target as unknown) === node) return;
      const s = node.scale;
      const dx = ev.deltaX * s;
      const dy = ev.deltaY * s;
      const now = wheelClock.now();
      let turn = beside.current;
      if (!turn || now - turn.at > WHEEL_LATCH_MS) {
        let room = false;
        const root = ev.currentTarget as unknown as WheelNode | null;
        for (
          let n = ev.target as unknown as WheelNode | null;
          n && n !== root && !room;
          n = n.parent
        ) {
          room = n.scrollRoom
            ? n.scrollRoom(dx, dy)
            : (n.canScroll?.(dx, dy) ?? false);
        }
        turn = beside.current = { at: now, room };
      }
      turn.at = now;
      if (turn.room || !node.canScroll(dx, dy)) return;
      ev.preventDefault();
      node.scrollBy({ x: ev.deltaX, y: ev.deltaY });
    },
    /** Whether the press now under way is a scroll bar's. */
    onBar: () => barPress.current,
    /** The element the press now under way was on: none of a finger's,
     *  which pans and drags nothing. */
    pressedElement: () => (finger.current ? null : pressed.current),
    pressPoint: () =>
      pressed.current && !finger.current ? pressPoint.current : null,
    /** Whether the last press was a finger's that panned, of which nothing
     *  is the page's to follow. */
    panned: () => panned.current,
    /**
     * The menu a secondary press opens takes the pointer, and the release
     * with it, which then reaches neither the document nor the page: the
     * press is over for both as it opens. `:active` goes, as Chromium's
     * goes when a menu takes the mouse, and the page's pointer is cancelled
     * (Pointer Events 3, 4.1.3.5), as it is where a drag takes it, or the
     * page goes on holding a button nobody holds and takes the next press
     * of another for a move.
     */
    menuTakes: (ev: X11MouseEvent<DrawnNode>): void => {
      if (embedded.contains(ev.target as DrawnNode)) return;
      if (!keyActive.current) view.current?.setActive(null);
      const target = pressed.current;
      pressed.current = null;
      pressedBy.current.delete(ev.button);
      if (onDomEvent && target) fire('pointercancel', target, mouse(ev));
    },
    clicked: (ev: X11MouseEvent<DrawnNode>): boolean => {
      const down = pressedBy.current.get(ev.button);
      const up = released.current;
      pressedBy.current.delete(ev.button);
      if (pressed.current === down) pressed.current = null;
      released.current = null;
      if (!onDomEvent || !down || !up) return true;
      // a tap clicks what is under it as it ends, whatever the press
      // listeners did with what it went down on, as every engine has it
      const target = isTouch(ev) ? up : sharedAncestor(down, up);
      if (!target) return true;
      // the others' click is a click of no default (UI Events 3.5), which
      // a disabled control hears too, as in every engine
      if (ev.button !== 1) {
        fire('auxclick', target, mouse(ev));
        return true;
      }
      // a disabled control hears no click (HTML 4.10.18.5)
      if (CONTROLS.has(tagOf(target)) && isDisabled(target)) return true;
      // a checkbox's, a radio's and a button's widget tell their own click
      // as they tick or press (`widgets.ts`)
      if (
        tagOf(target) === 'input' &&
        CLICKS_ITSELF.has(inputType(target)) &&
        forms.controlOf(ev.target as DrawnNode)
      ) {
        // where the pointer was, which that click carries
        forms.pointedClick(target, mouse(ev));
        return true;
      }
      // on the pseudo-element both the press and the release were in: a
      // `::before`'s marker is in it
      const downPseudo = pressedPseudo.current.get(ev.button);
      const init = {
        ...mouse(ev),
        pseudo:
          down === target && up === target
            ? pseudoAround(downPseudo, releasedPseudo.current)
            : undefined,
        ...(view.current?.scrollControlAt(ev.x, ev.y) && { scrolls: true }),
      };
      const go = fire('click', target, init);
      if (init.detail === 2) fire('dblclick', target, init);
      return go;
    },
  };
}

/** The pseudo-element of an element that two of its are in, as the host
 *  names them: the same one, or the one the other's marker is in. */
function pseudoAround(a?: string, b?: string): string | undefined {
  if (a === b || a === `${b}::marker`) return b;
  return b === `${a}::marker` ? a : undefined;
}

/** Whether core says a pointer event is a finger's: the backend tags what
 *  it emulates of a touch point (react-x11's Wayland seat does), and X11
 *  and macOS tag nothing. */
function isTouch(ev: { nativeEvent?: unknown }): boolean {
  return (
    (ev.nativeEvent as { pointerType?: string } | undefined)?.pointerType ===
    'touch'
  );
}

/** What the backend says of a finger's contact (core's `nativeEvent`): its
 *  size, device pixels as the event's other measures are, made the
 *  logical ones a page reads, and its pressure, where it says them. */
function contactOf(ev: {
  nativeEvent?: unknown;
  target?: unknown;
}): Pick<DomEventInit, 'width' | 'height' | 'pressure'> {
  const native = ev.nativeEvent as
    { width?: number; height?: number; pressure?: number } | undefined;
  const scale = (ev.target as DrawnNode | null)?.scale ?? 1;
  const out: Pick<DomEventInit, 'width' | 'height' | 'pressure'> = {};
  if (Number(native?.width) > 0) out.width = Number(native!.width) / scale;
  if (Number(native?.height) > 0) out.height = Number(native!.height) / scale;
  if (Number(native?.pressure) > 0) out.pressure = Number(native!.pressure);
  return out;
}

/** What a finger's speed as it lets go is read across. */
const FLING_WINDOW_MS = 100;

/** A clock for a finger's speed: the one its fling and its snap are
 *  stepped on (`snapClock`), so a test that holds it holds the whole
 *  gesture, and a finger moved a frame apart on a slow runner is not read
 *  as one that stopped before it lifted. */
function nowMs(): number {
  return snapClock.now();
}

/** Whether a font is the document's own to have with no CORS: what no network
 *  answers, one of its own origin, and a `file:` page's own files, as before. */
function ownFont(url: string, origin: DocumentOrigin): boolean {
  return /^(?:data|blob):/i.test(url) || isOwnAddress(url, origin);
}

function linkAround(el: Element | null | undefined): Element | null {
  // one a `<use>` draws a copy of, before any around the `<use>`
  const copied = el && instancedBy(el);
  if (copied && tagOf(copied) === 'a') return copied;
  for (let at = el ?? null; at; at = flatParentOf(at)) {
    if (tagOf(at) === 'a' || tagOf(at) === 'area') return at;
  }
  return null;
}

declare const URL: new (url: string) => { origin: string };

/** Whether an address is of a document's origin, or is one a page made: what
 *  a link's `download` counts on (HTML 4.6.5). */
function sameOriginAs(href: string, base: string | null | undefined): boolean {
  if (/^(?:blob|data):/i.test(href)) return true;
  try {
    return new URL(href).origin === new URL(base ?? '').origin;
  } catch {
    return false;
  }
}

/** The nearest element two are both in, themselves included. */
function sharedAncestor(a: Element, b: Element): Element | null {
  const around = new Set<Element>();
  for (let at: Element | null = a; at; at = flatParentOf(at)) around.add(at);
  for (let at: Element | null = b; at; at = flatParentOf(at)) {
    if (around.has(at)) return at;
  }
  return null;
}

/** Whether Space activates an element, as it presses a button and ticks a
 *  box: what it is `:active` while held on. */
function activatedBySpace(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'button') return true;
  if (tag !== 'input') return false;
  return SPACE_ACTIVATED.has((attr(el, 'type') ?? '').trim().toLowerCase());
}
const SPACE_ACTIVATED = new Set([
  'submit',
  'reset',
  'button',
  'image',
  'checkbox',
  'radio',
]);

/** The document's first element. */
function rootElementOf(doc: Document): Element | null {
  for (const child of doc.children) if (isElement(child)) return child;
  return null;
}

/** The document's `<body>`, or its first element where it has none: what a
 *  key typed with the document itself focused is typed at, as
 *  `document.activeElement` is the body then. */
function bodyOf(doc: Document): Element | null {
  let first: Element | null = null;
  for (const child of doc.children) {
    if (!isElement(child)) continue;
    first ??= child;
    if (tagOf(child) !== 'html') continue;
    for (const inner of child.children) {
      if (isElement(inner) && tagOf(inner) === 'body') return inner;
    }
    return child;
  }
  return first;
}

declare module 'react-x11/jsx-runtime' {
  namespace JSX {
    interface IntrinsicElements {
      htmlview: HtmlViewProps & {
        key?: string | number;
        ref?: React.Ref<unknown>;
      };
    }
  }
}

/** A node core's wheel may scroll: a built-in scroller says whether it has
 *  room from where it is, and any other whether it scrolls at all. */
interface WheelNode {
  parent: WheelNode | null;
  scrollRoom?(dx: number, dy: number): boolean;
  canScroll?(dx: number, dy: number): boolean;
}

/** How long a quiet wheel ends a gesture: core's. */
const WHEEL_LATCH_MS = 250;

/** How long a wheel transaction outlasts its last wheel (UI Events 5.4.1
 *  leaves it to the user agent; Blink keeps a gesture's target about this
 *  long). */
const WHEEL_TRANSACTION_MS = 500;

/** Whether an element is still in the tree it was found in. */
function inDocument(el: Element): boolean {
  let at: { parent: unknown; type?: unknown } = el;
  while (at.parent) at = at.parent as typeof at;
  return at.type === 'root';
}

/** What the page has as its active element for what has the focus: a
 *  `::scroll-marker`'s scroll container for the marker (CSS Overflow 5,
 *  7.1). */
function activeOf(el: Element | null): Element | null {
  return markerPlace(el)?.scroller ?? el;
}
