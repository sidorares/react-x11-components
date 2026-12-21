// The host's half of the bridge: `<Html>`'s DOM, by node id, for the facade
// in the page's context (`dom.ts`). Every op takes primitives and answers
// one; an error is a string the facade throws as a `DOMException`, never a
// host object, whose `constructor.constructor` would be the host's
// `Function` (docs/prd-html-scripts.md, "the five leaks").
//
// The tree is the one `<Html>` draws, so a mutation here is a mutation of
// the page: the ops change domhandler's nodes and record each change, and
// `flush` hands the records to the handle's `refresh(changes)` — once a
// task, after the script that made the changes is done (`ScriptEngine`),
// and before anything asks the layout a question (`rect`, `computed`,
// `at`), which has to answer from the change. The same records are what a
// page's `MutationObserver` is handed.
//
// What the page cannot do here is anything the browser does not let it: a
// `fetch` is its own origin's, or another's that lets it by CORS, through
// the browser's network; storage is its origin's, where the host's
// `storage` keeps it — memory, gone with the process, unless the host keeps
// a profile; a cookie is what the host's jar lets the document's address
// have; a navigation is a link the browser follows.
import { orientationAngle } from '../display.js';
import { quirkyLength } from '../css/quirks.js';
import type { ModuleType } from './script-origin.js';
import type { SharedThread } from './workers.js';
import {
  FONT_LEGACY_NAMES,
  collapseFonts,
  fontLonghands,
  isSystemFontValue,
} from '../css/font-specified.js';
import { INTRINSIC_AUTO, REMEMBERING } from '../layout/remembered.js';
import { FRAMED_VIDEOS } from '../paint-timing.js';
import { NativeCanvas, nativeCanvasEnabled } from '../native-canvas.js';
import {
  faceDescriptor,
  faceDescriptorName,
} from '../css/font-face-descriptors.js';
import { diffFrames, takeFrame } from '../frame-store.js';
import { numericTaken } from '../css/typed-om-numbers.js';
import {
  applyMatrices,
  blurPixels,
  colourFilter,
  filterOutsets,
  parseFilter,
  runSteps,
} from '../css/filter.js';
import type { FilterStep } from '../css/filter.js';
import { compileFilter } from '../css/svg-filter.js';
import { trustworthy } from '../fetch-metadata.js';
import type { FetchMode } from '../fetch-metadata.js';
import type { SubmittedEntry } from '../form.js';
import { inEncoding } from '../url.js';
import {
  determineReferrer,
  linkReferrerPolicy,
  referrerPolicyOf,
  referrerPolicyOfHeaders,
  referrerPolicyOfMeta,
} from '../referrer.js';
import type { ReferrerPolicy } from '../referrer.js';
import * as encodingCodecs from '../encoding-codecs.js';
import type { LegacyDecoder } from '../encoding-codecs.js';
import {
  adoptEncodings,
  decodeInEncoding,
  encodingOf,
  metaEncoding,
  outputEncoding,
  sniffEncoding,
  xmlEncoding,
  sniffXmlEncoding,
} from '../encoding.js';
import * as DomUtils from 'domutils';
import { compile, selectAll, selectOne } from 'css-select';
import {
  Comment,
  Document,
  Element,
  ProcessingInstruction,
  Text,
} from 'domhandler';
import { hasChildren, isTag } from 'domhandler';
import type { AnyNode, ChildNode, ParentNode } from 'domhandler';
import type { Rect } from 'react-x11';

import type {
  HighlightPseudo,
  HtmlChange,
  HtmlDomEvent,
  HtmlHandle,
} from '../index.js';
import type {
  CssAnimationInfo,
  CssTransitionInfo,
  CssEventInfo,
  ElementIntersections,
  MoveDirection,
  MoveGranularity,
  ScriptRequest,
} from '../node.js';
import { animationClock } from '../animation-clock.js';
import type { MarginLength } from '../paint.js';
import type { ImageResponse } from '../resources.js';
import type { MediaEventKind } from '../media.js';
import {
  attachShadow,
  parseFragment,
  applyPatchesIn,
  shadowRootOf,
  streamingFragment,
} from '../dom.js';
import type { AdoptedSheet, ParsedReplace } from '../dom.js';
import { sanitizeNodes } from '../sanitize.js';
import { IdbEngine, packStrings } from './idb-engine.js';
import type { IdbPut, IdbQuery, IdbStep } from './idb-engine.js';
import { MemoryIndexedDB } from './idb-memory.js';
import { computedMimeType } from '../mime.js';
import type { SanitizerConfigData } from '../sanitize.js';
import {
  HtmlSource,
  ShadowRoot,
  parsedForm,
  indicatedElement,
  anyIsValues,
  givenIsValue,
  isCustomized,
  assignedSlot,
  assignToSlot,
  isDefinedElement,
  isValueOf,
  isForeign,
  notePragmaLanguage,
  isStyleOrScript,
  hostPreload,
  preloadKind,
  inActiveTransition,
  inTopLayer,
  isModal,
  setActiveTransition,
  isDropDown,
  isPickerOpen,
  isNavigationSource,
  isPopoverOpen,
  setNavigationSource,
  isMuted,
  hasMediaFlag,
  isPaused,
  setMuted,
  setFullscreen,
  isFullscreen,
  setPictureInPicture,
  setMediaFlag,
  setPaused,
  markCustomized,
  setIsValue,
  setCustomStates,
  parsedNullRegistries,
  parsedWithNullRegistry,
  setAutofocusProcessed,
  setModal,
  setPopoverOpen,
  matchesFocus,
  shadowRootAround,
  flatChildrenOf,
  flatParentOf,
  topLayerIn,
  topLayerOf,
  treeGeneration,
  treesChanged,
  isClassicScriptType,
  leftByParser,
  scriptForOther,
  scriptTypeOf,
  scriptUrlOf,
  namespaceFor,
  namespaceOf,
  attributeNamespaceOf,
  ATTRIBUTE_SPACES,
  CDATA_SECTIONS,
  ARIA_DEFAULTS,
  MADE_AS_HTML,
  SHADOW_DISABLED,
  XML_DOCUMENTS,
  anyXmlDocuments,
  instructionSheet,
  instructionSheets,
  sheetInstruction,
  isXmlType,
  localNameOf,
  markXmlDocument,
  parserError,
  tagOf,
  typeNameOf,
  enableLink,
  setEditedLinkSheet,
  setSheetDisabled,
  setStyleGate,
  type StyleGate,
  clearStyleGate,
  styleGateOf,
  sourcePositionOf,
  xmlTree,
  childTextOf,
  scriptTextOf,
  setScriptText,
  isQuirksDocument,
  keepQuirks,
  setQuirksDocument,
  linkApplies,
  relTokens,
  sheetDisabled,
  styleIsCss,
  markMove,
  forgetParsedForms,
  isSvgImage,
  forgetUnended,
  choosesSource,
  imageUrlOf,
} from '../dom.js';
import { scrollMarkerState } from '../scroll-marker-state.js';
import {
  canonicalHighlights,
  composeShorthand,
  expandShorthand,
  highlightSelectorValid,
  declarationTaken,
  specifiedValue,
  transitionSelectorValid,
  withoutHighlights,
  withoutPseudoElements,
} from '../css/specified.js';
import {
  ALIGN_LEGACY_NAMES,
  ALIGN_SHORTHANDS as ALIGN_ONLY_SHORTHANDS,
  ALIGN_SPECIFIED as ALIGN_ONLY_SPECIFIED,
} from '../css/align-specified.js';
import { BOX_SHORTHANDS, BOX_SPECIFIED } from '../css/box-specified.js';
import { GRID_SHORTHANDS, GRID_SPECIFIED } from '../css/grid-specified.js';
import { borderDeclared, collapseBorders } from '../css/borders-specified.js';
import {
  BACKGROUND_LONGHANDS,
  backgroundLonghands,
  collapseBackgrounds,
} from '../css/background-shorthand.js';
import { eventPath, retarget, shadowIncludingHolds } from './event-path.js';
import { NO_MODIFIERS } from '../dom-events.js';
import {
  Cascade,
  NAMESPACE_PSEUDOS,
  HEADING_PSEUDOS,
  compileHoisted,
  highlightKey,
  matchesLang,
} from '../css/cascade.js';
import { languageOf } from '../css/cascade.js';
import type { HighlightPseudoStyle } from '../css/cascade.js';
import { uaStylesheet } from '../css/ua.js';
import { AnimationTimeline } from '../css/timeline.js';
import {
  colorFormText,
  LIGHT_DARK,
  lightDark,
  rgbaIn,
  rgbaOf,
  SYSTEM_COLOR,
  systemColors,
} from '../css/color.js';
import { BROWSER_PROPERTIES } from '../css/property-names.js';
import {
  SHORTHAND_NAMES,
  COMPOSED_NAMES,
  comesFromBox,
  cssomShorthands,
  cssomStyle,
} from '../computed.js';
import {
  declaredProperties,
  fieldsOfProperty,
  fontQuery,
  probedStyle,
} from '../css/style.js';
import type { ComputedStyle, FontQuery, RootLook } from '../css/style.js';
import type { CanvasText } from '../canvas-text.js';
import type { DocumentFontFace, FontMatch, WebFonts } from '../fonts.js';
import type { FontFaceInit, Stylesheet } from '../css/parse.js';
import { mediaListItems } from '../css/media-text.js';
import { parseContainerPrelude } from '../css/containers.js';
import {
  counterStyleDescriptorText,
  counterStyleDescriptorsWork,
  counterStyleNameAllowed,
  counterStyleRuleParts,
} from '../css/counter-styles.js';
import {
  featureValuesCount,
  featureValuesFamilies,
  featureValuesParts,
  featureValuesText,
} from '../css/feature-values-rule.js';
import type { FeatureValuesParts } from '../css/feature-values-rule.js';
import {
  paletteValuesName,
  paletteValuesParts,
  paletteValuesText,
} from '../css/palette-values-rule.js';
import { forgivenSelector, TWO_HAS } from '../css/forgiving.js';
import {
  absoluteUrls,
  anPlusBValid,
  blockParts,
  cssInput,
  importHead,
  mediaMatches,
  parseDeclarations,
  parseMediaQuery,
  parseStylesheet,
  qualifiedSelector,
  scopeRuleParts,
  scriptFontFace,
  selectorList,
  selectorWithoutComments,
  sheetConditions,
  supportsCondition,
} from '../css/parse.js';
import { closeBrackets, hasVar } from '../css/vars.js';
import {
  PageZlib,
  closeChannel,
  openChannel,
  postChannel,
  queryLocks,
  releaseClient,
  releaseLock,
  requestLock,
} from './page-channels.js';
import type { ChannelEnd } from './page-channels.js';
import { FsError, opfsOp, releaseOwner } from './opfs.js';
import {
  ANIMATED,
  animatedMoved,
  drawnWithin,
  svgAnswer,
  unitSize,
} from './svg-geometry.js';
import { SVG_PROPERTIES } from '../css/svg-properties.js';
import type { SvgMeasure } from './svg-geometry.js';
import { matchesSyntax, syntaxMatch, validSyntax } from '../css/syntax.js';
import {
  RELATIVE_LENGTH,
  propertyRuleText,
  readPropertyRule,
} from '../css/property-rule.js';
import { focusableElement, isInert, isTabbable } from '../focus.js';
import { CONTROL_PSEUDOS } from '../control-state.js';
import { serializeXml } from './xml.js';
import { serializeHtml } from './serialize.js';
import type { HtmlSerializer } from './serialize.js';
import {
  anySelectedContent,
  holdsSelectedContent,
  selectedContentMade,
  selectionMoved,
  selectsTouched,
  updateSelectedContents,
} from '../selectedcontent.js';
import { RenderBlocking } from './render-blocking.js';
import {
  agentClusterOf,
  isolationModeOf,
  originSite,
  registrableSite,
} from './agent-cluster.js';
import {
  matchesPredicate,
  parseRuleSet,
  speculationTags,
} from './speculation-rules.js';
import type { SpeculationRuleSet } from './speculation-rules.js';
import type { AgentCluster } from './agent-cluster.js';
import {
  navigationFields,
  resourceEntry,
  serverTimingOf,
} from '../resource-timing.js';
import type {
  ResourceClock,
  ResourceContext,
  ResourceHop,
} from '../resource-timing.js';
import { XAttr, compileXPath, evaluateXPath, prefixesIn } from './xpath.js';
import type { CompiledXPath, XNode } from './xpath.js';
import {
  checkedDefault,
  controlChange,
  controlsMoved,
  forgetValue,
  indeterminateSet,
  isDisabled,
  markFormAssociated,
  isFormAssociated,
  customFormOwner,
  setCustomFormValue,
  setCheckedDefault,
  setCustomError,
  setIndeterminate,
  validated,
  constraintErrors,
  copySelectedness,
  anyNoneSelected,
  isMultiple,
  noneSelected,
  optionElements,
  optionLabel,
  radioGroup,
  selectNone,
  selectOf,
  selectedDefault,
  selectednessSettles,
  setSelectedAttribute,
  setSelectedness,
  inputType,
  shownText,
} from '../form.js';
import type { Bridge, Primitive } from './dom.js';
import { PageCrypto, keySecrets } from './subtle.js';
import { PageCodecs } from './codecs.js';
import {
  LiveRange,
  NodeIterators,
  Ranges,
  composedCompare,
  indexOf,
  isDoctype,
} from './ranges.js';
import type { CharacterData } from './ranges.js';
import { linkOpener, linkTarget, navigableFor } from './target.js';
import { parseWindowFeatures } from '../popups.js';
import type { HtmlNavigationSource, HtmlPopup, HtmlPopups } from '../popups.js';
import type { PopupAsk, WindowGroup, windowOps } from './popups.js';
import {
  CorsError,
  agentHeaders,
  corpBlocked,
  corsCheck,
  forbiddenMethod,
  headerOf,
  nextHop,
  isRedirectStatus,
  redirectOf,
  redirectTainted,
} from './fetch-hops.js';
import { embedderPolicyOf, type EmbedderPolicy } from './coop.js';
import type { Hop } from './fetch-hops.js';
import { integrityMatches } from './integrity.js';
import { readDataUrl } from '../network.js';
import {
  SB_AUTOMATIC,
  SB_DOWNLOADS,
  SB_FORMS,
  SB_NAVIGATION,
  SB_ORIGIN,
  SB_POPUPS,
  SB_PROPAGATES,
  SB_SCRIPTS,
  SB_STORAGE_ACCESS,
  SB_PRESENTATION,
  SB_TOP,
  SB_TOP_GESTURE,
  parseSandbox,
  sandboxOfPolicy,
} from './sandbox.js';
import { framingRefused } from './framing.js';
import {
  inboundParams,
  outboundParams,
  planSession,
  sessionView,
  showBare,
  writeSession,
} from './session.js';
import type {
  SessionArrival,
  SessionInitiator,
  SessionRecord,
  TextDirectiveSent,
} from './session.js';
import { withoutFragmentDirective } from '../text-fragments.js';
import {
  isPlaylist,
  MEDIA_ENOUGH,
  MEDIA_MOST,
  MediaReader,
  readPlaylist,
} from './media.js';
import type { Playlist } from './media.js';
import { removeClip, VideoClips, writeClip } from './clips.js';
import { Feeds, feedTakes } from './feeds.js';
import type { AppendParams } from './feeds.js';
import { serve, unserve } from './loopback.js';
import { PageContexts } from './gl.js';
import { PageGPU } from './gpu.js';
import { PageSources } from './media-sources.js';
import type { HtmlGLOptions, HtmlWebGL } from '../webgl.js';
import type { HtmlWebGPU } from '../webgpu.js';
import { PagePeers } from './peers.js';
import type { ChannelRelay } from './peers.js';
import { PageTransports } from './transports.js';
import { PageSockets } from './sockets.js';
import {
  PageCsp,
  cspNonceOf,
  reportEndpointsOf,
  runningScriptAt,
} from './csp-host.js';
import { FrameStylePolicies } from './frame-styles.js';
import type { CspViolation, CspWhere } from './csp-host.js';
import { directiveFor, evalMatches, reportedUrl, upgradedUrl } from '../csp.js';
import type { CspPolicy } from '../csp.js';
import { PageWorklets } from './worklet-host.js';
import type { CookieListItem, HtmlDocumentCookies } from '../cookies.js';
import { publicSuffixList, publicSuffixNow } from '../cookies.js';
import { MemoryStorageArea, defaultStorage } from '../storage.js';
import { askCaches } from '../cache-storage.js';
import type {
  HtmlCacheAnswer,
  HtmlCacheAsk,
  HtmlCacheStore,
} from '../cache-storage.js';
import type {
  HtmlServiceWorkerRequest,
  HtmlServiceWorkers,
} from '../service-workers.js';
import type { ServiceClient } from './sw-registry.js';
import type {
  HtmlStorage,
  HtmlStorageArea,
  HtmlStorageChange,
} from '../storage.js';
import type { HtmlMediaDevices, StreamShown } from '../media-devices.js';
import type { HtmlWebRTC } from '../rtc.js';
import type { HtmlWebTransport } from '../transport.js';
import type { HtmlWebSocket } from '../socket.js';
import {
  chosenFiles,
  copyControlState,
  formEncoding,
  urlencoded,
} from '../form.js';
import type { HtmlPrefetchRequest, HtmlSyncNetwork } from '../network.js';
import { fetchSync } from './sync-fetch.js';
import { dispositionOf, type HtmlDownloadRequest } from '../download.js';
import type { HtmlFile } from '../files.js';
import { clipboardOfWire, clipboardWire } from '../clipboard.js';
import type { HtmlClipboard } from '../clipboard.js';
import type { HtmlPermissions, HtmlPermissionState } from '../permissions.js';
import { PERMISSION_NAMES, POLICY_FEATURES } from '../permissions.js';
import {
  allowlistMatches,
  containerPolicy,
  defaultAllowlist,
  parsePermissionsPolicy,
} from '../permissions-policy.js';
import type {
  ContainerAttributes,
  PolicyDirective,
} from '../permissions-policy.js';
import type {
  HtmlNotification,
  HtmlNotifications,
  HtmlShownNotification,
} from '../notifications.js';
import type { HtmlWakeLock } from '../wake-lock.js';
import type {
  HtmlDevices,
  HtmlPressureSource,
  HtmlSensorType,
} from '../devices.js';
import type { HtmlPictureInPicture } from '../picture-in-picture.js';
import * as ntk from 'react-x11/ntk';
import { decodeGif } from '../gif.js';
import {
  authEntryFor,
  basicAuthorization,
  keepAuthEntry,
} from '../auth-entries.js';
import { encodePng } from './png.js';
import type {
  AbortControllerClass,
  AbortSignalLike,
  BufferClass,
  ClearTimeout,
  SetTimeout,
  UrlClass,
} from './platform.js';

declare const setTimeout: SetTimeout;
declare const clearTimeout: ClearTimeout;
declare const URL: UrlClass;
declare const AbortController: AbortControllerClass;
declare const Buffer: BufferClass;
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/** The elements HTML's media elements are. */
const MEDIA_TAGS = new Set(['video', 'audio']);

/** A context's setting of its text as it crosses: its direction, its
 *  spacings in CSS pixels, its kerning and its capitals. */
const textSetting = ([
  direction,
  letter,
  word,
  kerning,
  caps,
  language,
]: string[]) => ({
  direction: direction === 'rtl' ? ('rtl' as const) : ('ltr' as const),
  letterSpacing: Number(letter) || 0,
  wordSpacing: Number(word) || 0,
  kerning: kerning ?? 'auto',
  caps: caps || null,
  language: language ?? '',
});

/** The runtime's Web Crypto and its clock, which Node and Bun both have. */
declare const crypto: {
  getRandomValues(array: Uint8Array): Uint8Array;
  randomUUID(): string;
};
declare const performance: { now(): number; timeOrigin: number };

/** ntk's CSS colour parser, straight RGBA from 0 to 1: on the module, and
 *  not in `ntk.d.ts`'s named list (AGENTS.md, "Affordance glyphs"). */
const cssColorStraight = (
  ntk as unknown as {
    cssColorStraight?: (
      color: string,
    ) => [number, number, number, number] | null;
  }
).cssColorStraight;

let alphaEpoch = 0;
const nextAlphaVersion = (): number => (alphaEpoch += 1);

/** A `<canvas>`'s pixels as the page's script drew them (`canvasPut`):
 *  straight RGBA, and a count of the changes, which a view that draws them
 *  re-renders on. */

/** The user's events that end Largest Contentful Paint (Largest Contentful
 *  Paint 1, 3.3: an input, or a scroll), as `<Html>` tells them. */
/** How long the pointer rests on a link before a `moderate` rule prefetches
 *  what it links to, as Chromium waits. */
const HOVER_MODERATE_MS = 200;
const LCP_ENDS = new Set(['keydown', 'mousedown', 'pointerdown', 'wheel']);

export interface CanvasPixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  version: number;
  /** Moves to a number no other change has had when the alpha channel of
   *  what a page drew changes, and stays where the colours alone do:
   *  what a filter casts a shadow from is the alpha. */
  alphaVersion?: number;
  /** For a canvas a WebGL frame is put in: what has changed since the
   *  picture last asked (`canvasImage`), as the box of the pixels, null for
   *  all of them, and undefined where nothing has. It is what a persistent
   *  surface is brought up to date by, where a new picture of the whole
   *  canvas was made for each frame. */
  pending?: number[] | null;
  /** Whether the pixels are a frame's, which `pending` says the changes of. */
  framed?: boolean;
}

/** A request a page's `fetch` makes, and what it came to. */
/**
 * Whether the window a page is shown in is hidden — minimized, or a tab that
 * is not the one in front — and when that changes (`HtmlScripts.visibility`).
 */
export interface HtmlVisibility {
  hidden(): boolean;
  /** Hear a change; answers the way to stop. */
  watch(listener: () => void): () => void;
}

export interface FetchRequest {
  url: string;
  method: string;
  headers: [string, string][];
  body: string | null;
  /** The body's bytes, where it is not text — a stream read to its end, a
   *  `Blob`, an `ArrayBuffer`, a multipart form — sent as they are. */
  bytes?: Uint8Array;
  /**
   * Whether the body was a page's `ReadableStream`, read to its end before
   * it was handed over: a body whose source is null (Fetch 2.2.5), which
   * a request sends once. A network that would send the request again does
   * not: a 421, which HTTP/2 retries on a new connection, is the page's
   * answer (Fetch, HTTP-network-or-cache fetch), and a redirect but a 303
   * is a network error (HTTP-redirect fetch). `HtmlNetwork` hands the
   * runtime's `fetch` such a body as a stream, which it sends once.
   */
  streamedBody?: boolean;
  /** Whether the caller takes the response's body as it arrives
   *  (`FetchResponse.chunks`), as a page's `fetch` does. A host may answer
   *  it whole all the same. */
  stream?: boolean;
  /** Whose cookies it carries (Fetch, a request's credentials mode): none,
   *  the page's own origin's alone, or any. Absent, `same-origin`, a
   *  page's `fetch`'s default. A host with no cookie jar sends none. */
  credentials?: 'omit' | 'same-origin' | 'include';
  /**
   * The document the request is made from, where it is not the one the
   * host's `fetch` serves: a frame's that runs its own scripts (Fetch, a
   * request's client). Its origin is the request's `Origin`, what
   * `same-origin` credentials are reckoned from and what a CORS answer is
   * held to, and its address the `Referer`. Absent, the page's.
   */
  client?: string;
  /** The address of the top-level document whose site is the request's
   *  site for cookies, where the fetcher's page does not say it: a
   *  top-level `about:blank`'s creator's (`DomHost.top`). Absent, the
   *  page's. */
  site?: string;
  /** Whether the document it is made for has storage access (Storage
   *  Access API 3.1): a request to that document's own origin carries its
   *  unpartitioned cookies where the network blocks another site's. */
  storageAccess?: boolean;
  /**
   * Whether a redirect is followed, or answered as it is so that the host
   * can take the next hop itself (`fetch-hops.ts`), which is how a page's
   * request gets the CORS, the preflight and the credentials each hop owes.
   * Absent, `follow`. A network that follows all the same says `redirected`,
   * and what it answers is held to where it landed. The host asks for
   * `manual` alone: `error` is a page's, kept for a worker's `fetch` event.
   */
  redirect?: 'follow' | 'error' | 'manual';
  /**
   * Where a redirect is followed to, asked before that request is sent: the
   * URL it leads to as it is to be asked for, or null where it may not be
   * followed. A document's Content Security Policy is held to each request a
   * redirect makes (Fetch 4.1, "main fetch", step 7), and a server should not
   * hear of one the policy refuses. A network that cannot ask is answered
   * after it landed, held to every URL on its way.
   */
  nextHop?: (url: string) => string | null;
  /** Whether a redirect to an insecure URL is refused, as Mixed Content
   *  holds a blockable request from a secure context at each hop: what a
   *  worker's thread says where no `nextHop` can cross to the page. */
  blockInsecureHops?: boolean;
  /** Whether its `Origin` is `null`, whatever its client's is: a sandboxed
   *  document's, whose address says nothing of who it is, or one a redirect
   *  through another origin tainted (`redirectTainted`). */
  opaqueOrigin?: boolean;
  /** Its request mode (Fetch): `navigate` for a frame's document. Absent,
   *  `cors`, a script's `fetch`'s. What `Sec-Fetch-Mode` says. */
  mode?: FetchMode;
  /** Its destination (Fetch): `iframe`, `worker`, `script`… Absent, none,
   *  a script's `fetch`'s. What `Sec-Fetch-Dest` says. */
  destination?: string;
  /** The URLs before this one on its way, where the host follows its
   *  redirects a hop at a time: what `Sec-Fetch-Site` is reckoned over. */
  through?: string[];
  /** A navigation the user's activation made (`Sec-Fetch-User`). */
  user?: boolean;
  /** Its origin (Fetch, a request's origin), where `opaqueOrigin` says
   *  `null` only because a redirect through another origin tainted it:
   *  `Sec-Fetch-Site` is reckoned from the origin, which a redirect does not
   *  change. Absent, its client's, or none where `opaqueOrigin`. */
  origin?: string;
  /** Its cache mode (Fetch, `RequestCache`): what the HTTP cache may answer
   *  it with and keep of it. Absent, `default`. */
  cache?: string;
  /**
   * What its `Referer` says, worked out already (Referrer Policy, 8.3): the
   * host works it out a hop at a time, from what the hop before came to and
   * the policy a redirect may have changed. Null for none. Absent, the
   * client's address under the default policy.
   */
  referrer?: string | null;
  /**
   * The policy `referrer` was worked out under, for a network that follows
   * the request's redirects itself: it works each hop's out again from what
   * the hop before came to, under this or the policy a redirect's
   * `Referrer-Policy` says (Fetch 4.4, "HTTP-redirect fetch"). Absent, a
   * redirect carries what the first hop did. A host that takes the hops
   * itself (`redirect: 'manual'`) has nothing to do with it.
   */
  referrerPolicy?: string;
}
/** A dedicated worker the page asked for (`new Worker`), as the host
 *  starts it: its script's address, its kind and its name, the script
 *  itself where it is a blob URL's, and the origin it is of. */
export interface WorkerInit {
  url: string;
  type: 'classic' | 'module';
  name: string;
  source: string | null;
  origin: string;
  /** Its owner's storage key (`DomHost.storageKey`), which its caches and,
   *  for a shared worker, which thread it connects to go by: its origin
   *  alone where its owner is first-party. */
  storage?: string;
  /** Whether its owner is a secure context, which a worker is if that is
   *  (HTML 8.1.3.5). */
  secure: boolean;
  /** What opens the keys its owner makes (`subtle.ts`). */
  keySecrets: Uint8Array[];
  /** Its owner's referrer policy, which a worker whose script is a blob
   *  URL's has, as it has no response to say one (HTML 10.2.5.1), and
   *  which its own script is asked for under. */
  referrerPolicy?: string;
  /** Its owner's address as it was when the worker was made, which its own
   *  script's `Referer` is made from (HTML 10.2.6.3 and 10.2.6.4: fetched
   *  with the owner for its client, Referrer Policy 8.3), null where the
   *  owner has none to give. Absent, the network's client's. */
  referrer?: string | null;
  /** Its owner's Content Security Policies, as the headers that would say
   *  them, which a worker whose script is a blob's or a `data:` URL's has
   *  (CSP 3, 4.2.1); a service worker's, its main script's response's,
   *  which its registry kept. */
  csp?: [string, string][];
  /** Whether its owner upgrades its insecure requests, which a worker's own
   *  are then too, whatever its policies say (Upgrade Insecure Requests,
   *  3.3). */
  upgrades?: boolean;
  /** Whether its owner prohibits mixed security contexts, which a worker
   *  then does too, whatever its own address (Mixed Content, 4.4: a
   *  worker's settings ask its owners): one made from a `data:` or a blob
   *  URL in a secure page is held to Mixed Content at every hop. */
  mixed?: boolean;
  /** What a module worker's graph is fetched with (`WorkerOptions`): its
   *  owner's cookies by default, none, or any origin's. */
  credentials?: 'omit' | 'same-origin' | 'include';
  /** Whether its owner's agent cluster has the `logical` cross-origin
   *  isolation mode, which a dedicated worker's is, being its owner's
   *  (HTML 10.2.6.4). A shared and a service worker's is `none`. */
  isolated?: boolean;
  /** Its owner's embedder policy (HTML 7.1.4), which a worker whose script
   *  is a blob or `data:` URL takes, and which a dedicated worker's own
   *  response has to answer with a policy of its own. */
  embedder?: EmbedderPolicy;
  /** The policy-controlled features a worker's realm can use that its
   *  owner's document may not: a dedicated worker's policy is its owner's
   *  (Permissions Policy, 9.10). */
  refused?: string[];
  /** A shared worker's (HTML 10.2.6.4), whose global takes connections
   *  rather than messages of its own. */
  shared?: boolean;
  /** A shared worker's options as its constructor read them: one of its
   *  origin, script and name with others connects to nothing
   *  (`PageWorkers.start`). */
  sharedOptions?: string;
  /** A service worker's (Service Workers 1): the scope it was registered
   *  for, and how its registry knows it and its registration. */
  service?: { scope: string; worker: unknown; registration: unknown };
}

/** Where a page's workers run (`workers.ts`): each started, posted to and
 *  ended by the number `start` answered. */
export interface PageWorkersLike {
  start(init: WorkerInit): number;
  /** A number for a worker refused before it was started. */
  refuse?(): number;
  post(id: number, data: string): void;
  end(id: number): void;
  /** Tells a worker's thread of a data channel the page handed it. */
  rtc?(id: number, message: ChannelRelay): void;
  /** A permission moved: a worker's copy of where each stands follows. */
  permissionMoved?(name: string, state: string): void;
  /** Whether a worker has a connection open (`DomHost.connected`). */
  readonly connected?: boolean;
  /** How many threads have stopped for the back-forward cache. */
  readonly stopped?: number;
}

/** What a realm that is a worker's reaches its page by
 *  (`worker-thread.ts`). */
export interface WorkerScope {
  post(data: string): void;
  close(): void;
  /** A script's source, fetched before this returns, or null. */
  importScript(url: string): string | null;
  /** A blob URL's script an `importScripts` resolved as it parsed its URL,
   *  held to what an import is held to, or null where it may not run. */
  importBlob?(url: string, text: string, type: string): string | null;
  /** Where the last script `importScript` fetched came from in the end,
   *  after its redirects: what says whose its errors are. */
  importedUrl?(): string;
  error(
    message: string,
    filename: string,
    line: number,
    column: number,
    failed?: boolean,
  ): void;
  /** Asks the page process of a data channel the page handed over. */
  rtc?(message: ChannelRelay): void;
  /** What a service worker's realm says to its registry. */
  service?(text: string, bytes?: Uint8Array): void;
}

/** A frame a browser that draws frames mounts a view for (`frames`). */
export interface FrameShown {
  frame: Element;
  document: Document;
  url: string;
  /** What its view resolves against where its address is none to resolve
   *  against: an `about:blank` document's base is its creator's (HTML
   *  2.4.1, "fallback base URL"). Absent where it is `url`. */
  base?: string;
  /** Whether its document runs in a realm of its own (`DomShared.realms`),
   *  or is the page realm's, drawn and nothing more. */
  realm: boolean;
}

/** A form's POST into a frame its target names (`navigateFrame`). */
/** What a lazy `<iframe>`'s navigation began to wait with (`_waitsLazily`):
 *  the address its `src` resolved to then, against the base the document had
 *  then, and the blob a blob URL held then. */
interface LazyFrame {
  src: string | null;
  blob: FetchResponse | null;
}

/** Whether an `<iframe>`'s `loading` attribute is in its Lazy state (HTML
 *  2.5.7): the keyword in any case, and anything else, or none, is Eager. */
function lazyFrame(frame: Element): boolean {
  return (frame.attribs.loading ?? '').toLowerCase() === 'lazy';
}

export interface FramePost {
  /** Bytes where a file is in it. */
  body: string | Uint8Array;
  contentType: string;
}
export interface FetchResponse {
  url: string;
  status: number;
  statusText: string;
  redirected: boolean;
  headers: [string, string][];
  /** The body, decoded as the response says. */
  body: string;
  /** Its bytes, where the network has them: what a page's `fetch` is
   *  handed, so a binary body — a `.wasm`, an image, a font — reaches it as
   *  it came, and `text()` decodes it as Fetch says, as UTF-8. */
  bytes?: Uint8Array;
  /** The body as it arrives, where the request asked for it so and the
   *  host has it so: `body` and `bytes` are then empty. A page's `fetch`
   *  resolves at the headers and reads its body from these, as a browser's
   *  does — a model's reply, a stream of events, a download that trickles. */
  chunks?: AsyncIterable<Uint8Array>;
  /** What the page may read of it (Fetch 2.2.6): `basic` its own
   *  origin's, `cors` another's that let it, `opaque` none of it, and
   *  `default` what a service worker made of nothing. */
  type?: 'basic' | 'cors' | 'opaque' | 'opaqueredirect' | 'default';
  /** The number an opaque response's body is held by here, which a realm
   *  hands back to keep it or to answer with it. */
  held?: number;
  /** Where the redirect an `opaqueredirect` stands for goes, as its
   *  `Location` said, and its status: the host's alone, which no realm is
   *  told, and what a navigation a worker answers with one follows (Fetch
   *  4.4, a navigation's manual redirect). */
  location?: string | null;
  redirectStatus?: number;
  /** That it answered a request with a `Range` header (Fetch 2.2.6, a
   *  response's range-requested flag): an opaque one is no answer
   *  to a request with none, which a worker can hand it to. */
  rangeRequested?: boolean;
}

/** A page's request as the facade hands it over, with what decides
 *  whether another origin's answer is the page's to read. */
interface PageRequest extends FetchRequest {
  mode: 'cors' | 'no-cors' | 'same-origin';
  credentials: 'omit' | 'same-origin' | 'include';
  /** The headers the user agent set, of which CORS asks nothing. */
  uaHeaders?: string[];
  /** What a worker's `fetch` event reads of it. */
  cache?: string;
  redirect?: 'follow' | 'error' | 'manual';
  integrity?: string;
  /** Whether it outlives the document that made it (Fetch 2.2.5, a
   *  request's keepalive), which a document unloaded does not abort. */
  keepalive?: boolean;
  referrerPolicy?: string;
  /** Its referrer as the page's `Request` has it: `client`, `no-referrer`
   *  or a URL of the page's origin (Fetch 2.2.5). Absent, `client`. */
  referrerSource?: string;
  destination?: string;
  /** What made it, which its resource timing entry says: `fetch`,
   *  `xmlhttprequest`, `beacon`, `other`. */
  initiator?: string;
  /** The user name and password of the URL an `XMLHttpRequest` was opened
   *  with, which its URL no longer has (Fetch 2.2.5, a request's
   *  use-URL-credentials flag): sent where a 401 asks for them. */
  userinfo?: { username: string; password: string };
  /** That it is preflighted where CORS reads it, whatever its method and
   *  headers (Fetch 2.2.5, its use-CORS-preflight flag). */
  preflight?: boolean;
}

/** The module types a `<link rel=modulepreload>`'s `as` names. */
const MODULE_PRELOAD_TYPES: Record<string, ModuleType> = {
  json: 'json',
  style: 'css',
  text: 'text',
};

/** The destinations a `<link rel=modulepreload>`'s `as` may name that are
 *  no module's: a script-like one, a module type's, or none is one. */
const NOT_MODULE_DESTINATIONS = new Set([
  'audio',
  'document',
  'embed',
  'fetch',
  'font',
  'frame',
  'iframe',
  'image',
  'manifest',
  'object',
  'report',
  'track',
  'video',
  'webidentity',
  'xslt',
]);

/** A request's preload key (HTML 4.6.7.12): what a preload and the request
 *  that consumes it agree on. */
const preloadKey = (request: PageRequest): string =>
  `${request.url} ${request.destination ?? ''} ${request.mode} ${request.credentials}`;

/** What a page's request says of itself to its resource timing entry. */
const timingOf = (request: PageRequest): Omit<ResourceContext, 'origin'> => ({
  name: request.url,
  initiatorType: request.initiator ?? 'fetch',
  mode: request.mode,
});

/** Whether a request a hop yields is a CORS preflight, which is in a
 *  fetch's time and no hop of it. */
const isPreflight = (request: FetchRequest): boolean =>
  request.method === 'OPTIONS' &&
  request.headers.some(
    ([k]) => k.toLowerCase() === 'access-control-request-method',
  );

/** What CORS remembers of a preflight (Fetch 4.9, the CORS-preflight
 *  cache): what the server allowed, until when. */
interface PreflightEntry {
  until: number;
  methods: Set<string>;
  headers: Set<string>;
  anyMethod: boolean;
  anyHeader: boolean;
}

/**
 * What the host asks of the handle `useHtmlHandle` makes beside its public
 * members, which no other handle owes: the runner's handles forward it,
 * and one without it — a worker's, which draws nothing — answers as an
 * element that scrolls with the document and with every scroll container
 * around it.
 */
export interface HandleInternals {
  /** The names of an element's custom properties that have a value, as a
   *  page enumerates its computed style (`HtmlViewNode.customPropertyNames`). */
  customPropertyNames(element: Element, pseudo: string | null): string[];
  /** The syntax a custom property is registered with in the document, null
   *  where it is not (`HtmlViewNode.registeredSyntax`): what Typed OM
   *  reifies its computed value by. */
  registeredSyntax(name: string): string | null;
  /** A `<select>` left with no option selected, or showing its first
   *  again, which no change of an option's `selected` says (`selectNone`,
   *  `selectednessSettles`): its widget, which reads the option it shows as
   *  it renders, is rendered again. */
  showSelection(select: Element): void;
  /** Every element under a point of the window, the topmost first
   *  (`HtmlViewNode.elementsAtPoint`): `elementsFromPoint`. */
  elementsAt(x: number, y: number): Element[];
  /** How far the viewport's scrollable overflow reaches, across and down,
   *  in CSS pixels (`HtmlViewNode.documentSize`): the root's
   *  `scrollWidth` and `scrollHeight`, laid out first. */
  documentSize(): { width: number; height: number };
  /** The window's `requestResize()` (`HtmlViewNode.requestResize`): the
   *  `<iframe>` the document is shown in given its size, false where the
   *  document is shown in none or did not opt in. */
  requestResize?(): boolean;
  /** What is under the pointer now, where it is over the document. */
  pointerElement(): Element | null;
  /** The element of the document's that has the focus as the cascade has
   *  it, and whether its focus shows, `:focus-visible`
   *  (`HtmlViewNode.focusedElement`, `focusShows`). */
  focusState(): { element: Element | null; visible: boolean };
  /** What was under the pointer as the document was last laid out. */
  pointerDrawn(): Element | null;
  /** Whether an `<embed>` may hold a document, by what the document renders
   *  of it (`HtmlViewNode.embedRendered`). Null until it has styles. */
  embedRendered(element: Element): boolean | null;
  /** Whether a lazy `<iframe>` is near what can be seen, as a lazy image is
   *  (`HtmlViewNode.lazyNear`): false where it has no box, null where the
   *  document owes the layout that would say. */
  lazyNear(element: Element): boolean | null;
  /** Whether the document has something mounted over an embedded element,
   *  as it last reported them (`HtmlViewNode.mountsEmbedded`). Null where it
   *  owes a layout. */
  mountsEmbedded(element: Element): boolean | null;
  /** What the reader's selection is, to compare. */
  selectionKey(): string;
  /** What is under a pointer that did not move is `:hover` now. */
  hoverAgain(): void;
  /** The page's document went to a fragment of itself, a fragment
   *  directive and all: what `:target` and `::target-text` go by from now
   *  on (`HtmlViewNode.fragmentShown`). */
  fragmentShown?(url: string): void;
  /** The page's script made a canvas, which may draw an `<img>` of an SVG
   *  image (`HtmlViewNode.canvasSeen`). */
  canvasSeen?(): void;
  /** `:hover` is on what has the pointer's capture, whatever it is over. */
  hoverOn(element: Element | null): void;
  /** A point of the page in an element's own coordinates
   *  (`HtmlViewNode.pointIn`). */
  pointIn(
    how: 'offset' | 'layer',
    element: Element,
    x: number,
    y: number,
  ): [number, number] | null;
  /** Hand the host what a page asked to have saved: whether it takes it. */
  download(request: HtmlDownloadRequest): boolean;
  /** A file input's dialog (`HtmlProps.onPickFiles`). */
  pickFiles(element: Element): void;
  /** Set what a file input holds, as a script's `files` does. */
  setFiles(element: Element, files: readonly HtmlFile[]): void;
  /** The document told an element has the focus before anything is there
   *  to take core's (`DocumentInteraction.told`). */
  toldFocus(element: Element): void;
  /** Whether something of the window around the document has core's focus:
   *  the application's own field, which autofocus leaves it in. */
  focusOutside(): boolean;
  /** What had the focus and lost what took it for it, focused until the
   *  rendering update's fixup (`DocumentInteraction.focusLost`). */
  focusLost?(): Element | null;
  /** The element whose stop has the focus (`DocumentInteraction.focusHeld`),
   *  which the fixup asks about whether or not its stop is still there. */
  focusHeld?(): Element | null;
  /** What is selected in the document, as it is drawn: what a copy of it
   *  puts on the clipboard. */
  selectedText(): string;
  /** `document.write` from the script the parse waits at, into the input
   *  stream after it (`HtmlViewNode.parserWrite`): false where the parse
   *  waits at no such script. */
  parserWrite(
    script: Element,
    markup: string,
    run?: (inline: Element) => void,
  ): boolean;
  /** The script the parse waits at has run, and the parse goes on
   *  (`HtmlViewNode.parserResume`). */
  parserResume(script: Element): void;
  /** What the parser put in the tree since this was last asked, once the
   *  page's scripts have begun to run (`HtmlViewNode.parserMade`). */
  parserMade(): readonly ChildNode[];
  /** What the parser replaced selectedcontent elements' children with,
   *  asked before `parserMade`. */
  parserReplaced?(): readonly ParsedReplace[];
  /** The document styled and laid out as it stands now, and what that
   *  moves — a snap container re-snapped — done, for a page that reads
   *  where the viewport is scrolled (`HtmlViewNode.layoutNow`). */
  layoutNow(): void;
  /** A page's script was stopped inside an op, and what the document was
   *  in the middle of is made again (`HtmlViewNode.interrupted`). */
  interrupted(): void;
  /** `computedStyle` leaving what is owed waiting, whose boxes may yet move
   *  where `layoutOwed` says so (`HtmlViewNode.computedStyle`). */
  styleWhileOwed(
    element: Element,
    pseudo: string | null,
  ): Record<string, string> | null;
  layoutOwed(): boolean;
  /** An element's computed values, as Typed OM reifies them, where
   *  `computedStyle` has its resolved values: insets, sizes and margins as
   *  they compute, and an inset `anchor()` the length its layout came to
   *  (`HtmlViewNode.computedStyle`'s `computed`). */
  computedValues?(
    element: Element,
    pseudo: string | null,
  ): Record<string, string> | null;
  /** The document's `medium` font size, in CSS pixels
   *  (`HtmlViewNode.fontMedium`). */
  fontMedium?(): number;
  /** An element's `innerText`, null where it is not being rendered
   *  (`HtmlViewNode.innerText`). */
  innerText?(element: Element): string | null;
  /** The document's `@font-face` faces, as `document.fonts` lists them
   *  (`HtmlViewNode.fontFaces`). */
  fontFaces(): DocumentFontFace[];
  /** The faces a `font` matches, by key, as `document.fonts.load()` and
   *  `check()` find them (`HtmlViewNode.matchFonts`). */
  matchFonts(query: FontQuery, text: string): FontMatch;
  /** Load faces by key, settled with whether each loaded
   *  (`HtmlViewNode.loadFonts`). */
  loadFonts(keys: readonly string[]): Promise<boolean[]>;
  /** Settles once no face is on its way (`HtmlViewNode.fontsSettled`). */
  fontsSettled(): Promise<void>;
  /** The document's fonts, where a page's `new FontFace` goes. */
  scriptFonts(): WebFonts | null;
  /** A face a page's script made joined the document's, or left. */
  scriptFontsChanged(id: number, added: boolean): void;
  /** What `svg-geometry.ts` asks of the document. */
  svgMeasure(): SvgMeasure | null;
  /** SVG's properties of an element as `getComputedStyle` reads them. */
  svgComputed(element: Element): Record<string, string> | null;
  /** What a canvas's context asks of the fonts. */
  canvasText(): CanvasText | null;
  /** Where what a `<foreignObject>` holds was laid out in it. */
  foreignRect(element: Element): { object: Element; rect: Rect } | null;
  /** The CSS animations under way on an element, or on what it holds as
   *  well, or in the whole document for null, as a page's
   *  `getAnimations()` lists them (`HtmlViewNode.cssAnimationsOf`). */
  cssAnimations(element: Element | null, subtree: boolean): CssAnimationInfo[];
  /** The CSS transitions under way, the same way
   *  (`HtmlViewNode.cssTransitionsOf`). */
  cssTransitions(
    element: Element | null,
    subtree: boolean,
  ): CssTransitionInfo[];
  /** A CSS transition's longhand and the computed values it runs between,
   *  by its run's key (`HtmlViewNode.cssTransitionFramesOf`). */
  cssTransitionFrames(
    key: number,
  ): { property: string; from: string; to: string } | null;
  /** A page set where a CSS transition is, and whether its effect fills
   *  forwards (`HtmlViewNode.seekTransition`). */
  seekTransition(key: number, currentTime: number, holds?: boolean): void;
  /** And a CSS animation, held there where the page paused it
   *  (`HtmlViewNode.seekAnimation`). */
  seekAnimation(
    key: number,
    currentTime: number,
    paused: boolean,
    overrides?: boolean,
  ): void;
  /** And its timing, as a page's `updateTiming()` set it on its effect: a
   *  JSON object of what it set (`HtmlViewNode.timeAnimation`). */
  timeAnimation(key: number, timing: string): void;
  /** And an end of its range, as a page's `rangeStart` or `rangeEnd` set
   *  it (`HtmlViewNode.rangeAnimation`). */
  rangeAnimation(key: number, end: boolean, edge: string): void;
  /** And its timeline, as a page set it: `document`, `none`, or a scroll
   *  or a view timeline of an element (`HtmlViewNode.timelineAnimation`). */
  timelineAnimation(
    key: number,
    kind: string,
    el: Element | null,
    axis: string,
  ): void;
  /** And one on a scroll's timeline, held, run from a start time or
   *  aligned to its range (`HtmlViewNode.seekScrolled`). */
  seekScrolled(
    key: number,
    mode: 'align' | 'start' | 'hold',
    time: number | null,
    rate: number,
    overrides?: boolean,
  ): void;
  /** How far from where the scroll is now, in CSS pixels, each edge of a
   *  view timeline's subject crosses each edge of its scrollport, less the
   *  insets given — null for `auto`, the `scroll-padding` there — as
   *  layout placed it and as the sticky boxes it is in move it: its start
   *  entering, its end leaving, its start at the near edge and its end at
   *  the far one (`HtmlViewNode.viewAdjustOf`). */
  viewAdjust(
    element: Element,
    vertical: boolean,
    insets: [number | null, number | null],
  ): { enters: number; leaves: number; start: number; end: number } | null;
  /** The physical axis a page's scroll or view timeline's axis is for the
   *  scroller it measures, `x` or `y`, and `r` after it where the scroll
   *  origin is at its end (`HtmlViewNode.timelineAxisOf`). */
  timelineAxis(element: Element, axis: string): string;
  /** The source an anonymous timeline on an element measures, null for
   *  the viewport, and the physical axis it does along; undefined for one
   *  with no box (`HtmlViewNode.timelineSourceOf`). */
  timelineSource(
    element: Element,
    axis: string,
  ): { source: Element | null; axis: 'x' | 'y' } | undefined;
  /** And one a page cancelled (`HtmlViewNode.cancelCss`). */
  cancelCss(kind: 'animation' | 'transition', key: number): void;
  /** A view transition's steps, as the page's realm runs them: its old
   *  state captured, its new captured and its tree drawn — each answering
   *  the name two elements share, which skips it, or '' — how long until
   *  its animations are over, and its end
   *  (`HtmlViewNode.transitionCaptureOld` and the rest). */
  /** A CSS animation's keyframes, as `getKeyframes()` lists them
   *  (`HtmlViewNode.cssKeyframesOf`). */
  cssKeyframes(
    element: Element,
    pseudo: string,
    name: string,
  ):
    | {
        /** A number, or a timeline offset (`cover 0%`). */
        offset: number | { rangeName: string; pct: number };
        /** Where it is in the iteration, null where it is placed nowhere. */
        computed: number | null;
        easing: string;
        composite: 'auto' | 'replace';
        values: Record<string, string>;
      }[]
    | null;
  /** Move the sequential focus navigation starting point (HTML 6.6.4) to
   *  an element, as the focusing steps for it do whether or not it takes
   *  the focus (`HtmlViewNode.startAt`). */
  focusStartAt(element: Element | null): void;
  transitionCaptureOld(scope?: Element | null): string;
  /** The document's old state, captured for a cross-document view
   *  transition, handed out as the document goes: a number the view that
   *  draws the document shown in its place takes it by
   *  (`transitionInbound`), or null where none was captured
   *  (`HtmlViewNode.transitionOutbound`). */
  transitionOutbound(): number | null;
  /** The old state another view handed out, taken as this one's: what its
   *  new state is captured against (`HtmlViewNode.transitionInbound`). */
  transitionInbound(token: number): boolean;
  transitionCaptureNew(scope?: Element | null): string;
  transitionRemaining(scope?: Element | null): number | null;
  transitionEnd(scope?: Element | null): void;
  /** A transition started on an element, or over: the element's scope and
   *  containment for its length (`HtmlViewNode.transitionScope`). */
  transitionScope(scope: Element, on: boolean): void;
  /** Text of a stylesheet `@import` fetched, for `CSSImportRule.styleSheet`
   *  (`HtmlViewNode.importedCss`). */
  importedCss(href: string): string | null;
  /** What a page's script changed of an `<img>`, or the one it made, is
   *  asked for and watched (`HtmlViewNode.askImage`). */
  askImage(element: Element): void;
  /** The URL "update the image data" selects for an `<img>` now
   *  (`HtmlViewNode.imageSelected`). */
  imageSelected(element: Element): string;
  /** An `<img>`'s decoded pixels, straight RGBA, or null where it has no
   *  raster in (`HtmlViewNode.imagePixels`). */
  imagePixels?(
    element: Element,
  ): { width: number; height: number; data: Uint8Array } | null;
  /** What a page reads of an `<img>`: `complete` and its kin
   *  (`HtmlViewNode.imageState`). */
  imageState(element: Element): {
    complete: boolean;
    available: boolean;
    width: number;
    height: number;
    src: string;
    /** Where what it shows came from (`ResourceStore.response`). */
    response?: ImageResponse | null;
  };
  /** Where a `<link>`'s stylesheet came from (`HtmlViewNode.sheetResponse`),
   *  which a page reads its rules by. */
  sheetResponse?(element: Element): ImageResponse | null;
  /** What the document's media queries are answered from, as a key that
   *  moves where an answer may (`HtmlViewNode.mediaEnvironment`). */
  mediaEnvironment(): string;
  /** A video's picture for a Picture-in-Picture window, its player moved
   *  there from the document (`Videos.pictureOf`). */
  pictureOf?(
    element: Element,
  ): import('../picture-in-picture.js').HtmlPictureInPicturePicture | undefined;
  /** Its picture back in the document (`Videos.release`). */
  releasePicture?(element: Element): void;
  /** The display's shape over the viewport (`HtmlViewNode.displayShape`):
   *  what `viewport.segments` and `navigator.devicePosture` read where a
   *  host says the screen folds. Null for a flat screen of one piece. */
  displayShape?(): import('../display.js').DisplayShape | null;
  /** How the screen is turned (`<Html screenOrientation>`), null where the
   *  host says nothing. */
  screenOrientation?(): import('../display.js').HtmlScreenOrientation | null;
  /** Whether an element is drawn where the viewport is — fixed to it, or
   *  in a box that is — so that no scroll of the pane around the document
   *  moves it (`HtmlViewNode.atViewport`). */
  drawnAtViewport(element: Element): boolean;
  /** The axes a scroll of the pane moves an element on, as `'xy'`, `'x'`,
   *  `'y'` or `''`: both for one in the document, none for one fixed to the
   *  viewport, and for a fixed box anchored to something in the document,
   *  those it follows its anchor on (`HtmlViewNode.viewportMoves`). */
  viewportMoves?(element: Element): string;
  /** Each of an element's fragments, in `elementRect`'s coordinates
   *  (`HtmlViewNode.elementRects`): `getClientRects()`. Null where it has
   *  no box. */
  elementRects?(element: Element): Rect[] | null;
  /** The box `edge` names of one of an element's pseudo-elements, in
   *  `elementRect`'s coordinates (`HtmlViewNode.pseudoElementRect`): a
   *  `CSSPseudoElement`'s `getBoxQuads()`. Null where it has none. */
  pseudoElementRect?(
    element: Element,
    which: string,
    edge: 'margin' | 'border' | 'padding' | 'content',
  ): Rect | null;
  /** An element's padding box and its top and left borders, in CSS
   *  pixels, where it is no scroll container, as `clientWidth` and its
   *  kin read it; null where its box is none or inline
   *  (`HtmlViewNode.clientBoxOf`). */
  clientBox(element: Element): {
    width: number;
    height: number;
    top: number;
    left: number;
    /** How far what it holds reaches — its `scrollWidth` and
     *  `scrollHeight` where it scrolls nothing. */
    scrollWidth?: number;
    scrollHeight?: number;
  } | null;
  /** A size container's content box as the last layout left it, in CSS
   *  pixels (`HtmlViewNode.containerSizeOf`): what a frame's document is
   *  styled by on the page's side reads its containers by. Undefined where
   *  no layout has said. */
  containerSize?(
    element: Element,
  ): { width: number; height: number; vertical?: boolean } | null | undefined;
  /** The scheme the document in an embedded element is told the reader
   *  prefers (`HtmlViewNode.frameSchemeOf`). Null where nothing styles it. */
  frameScheme?(element: Element): 'light' | 'dark' | null;
  /** Whether an element is drawn, as `checkVisibility` asks, faded to
   *  nothing or invisible where `asks` says to look
   *  (`HtmlViewNode.checkVisibility`). */
  checkVisibility(
    element: Element,
    asks: {
      opacity: boolean;
      visibility: boolean;
      contentVisibilityAuto?: boolean;
    },
  ): boolean;
  /** Whether `:active` matches an element: a press or a held Space is
   *  activating it or what it holds (`HtmlViewNode.setActive`). */
  isActive?(element: Element): boolean;
  /** Whether `:hover` matches an element: the pointer is over it or what
   *  it holds, up to an element in the top layer
   *  (`HtmlViewNode.isHovered`). */
  isHovered?(element: Element): boolean;
  /** The element the first text directive of the document's URL matched
   *  in (`HtmlViewNode.textFragmentElement`). */
  textFragmentElement?(): Element | null;
  /** Whether an element is a scrollable region, which `focus()` takes and
   *  Tab does not (`HtmlViewNode.scrollableRegion`). */
  scrollableRegion?(element: Element): boolean;
  /** Whether a scroll container's scroll moves an element: not where the
   *  element, or a box between them, is positioned against something
   *  outside it (`HtmlViewNode.scrollMoves`). */
  scrollMoves(scroller: Element, element: Element): boolean;
  /** A snap container's snap targets, the viewport's for null, where they
   *  are other than its `kind` of snap event last told
   *  (`HtmlViewNode.snapChanged`). */
  snapChanged?(
    element: Element | null,
    kind: 'change' | 'changing',
  ): { block: Element | null; inline: Element | null } | null;
  /** The snap containers, the viewport as null, whose snap targets a
   *  layout or a restyle changed where nothing scrolled them, since this
   *  was last asked: what owes a `scrollsnapchange` with no `scrollend` to
   *  tell it (`HtmlViewNode.takeSnapsLaidOut`). */
  takeSnapsLaidOut?(): (Element | null)[];
  /** Whether the user's scroll of a scroll container, the viewport's for
   *  null, is still under way to where it snaps, which its `scrollend`
   *  waits for (`HtmlViewNode.scrollGestureOwed`). */
  scrollGestureOwed?(element: Element | null): boolean;
  /** The CSS events the document owes, in the order a page hears them,
   *  and the ends held for them let go (`HtmlViewNode.takeCssEvents`). */
  takeCssEvents?(): CssEventInfo[];
  /** An element's `scroll-margin` and a scroll container's
   *  `scroll-padding`, the viewport's for null, top first, in CSS pixels
   *  (`HtmlViewNode.scrollInsets`). */
  scrollInsets?(element: Element, scroller: Element | null): number[];
  /** What a page's `MediaSource` came to, for its element's player to
   *  play, or null for none any more: a file of a clip (`clips.ts`), or the
   *  URL of a feed (`feeds.ts`), whose player says what it does
   *  (`reports`). */
  showClip(element: Element, file: string | null, reports?: boolean): void;
  /** What a media element whose `srcObject` is a `MediaStream` shows and
   *  plays, or null for none any more (`HtmlViewNode.showStream`). */
  showStream?(element: Element, shown: StreamShown | null): void;
  /** What the boxes were laid out and scrolled as, as a key that moves
   *  wherever a measurement of them may (`HtmlViewNode.geometryKey`). */
  geometryKey(): string;
  /** Whether a change waits to be laid out, asked with nothing moved,
   *  where `geometryKey` would make the key new (`renderingMoved`). */
  geometryOwed?(): boolean;
  /** The rendering update's decision of which `content-visibility: auto`
   *  elements are relevant to the user
   *  (`HtmlViewNode.updateContentVisibility`). */
  updateContentVisibility?(): void;
  /** Make what skips an element relevant at once, as a focus does
   *  (`HtmlViewNode.revealSkipped`). */
  revealSkipped?(element: Element): boolean;
  /** Whether what a `content-visibility` other than `auto` skips holds an
   *  element (`HtmlViewNode.hiddenFromUser`). */
  hiddenFromUser?(element: Element): boolean;
  /** The resize step's last remembered sizes (`HtmlViewNode.rememberSizes`). */
  rememberSizes?(): void;
  /** What the document has painted, as Paint Timing marks it: 0 nothing,
   *  1 something paintable, 2 something contentful, null with no document
   *  (`HtmlViewNode.paintTiming`). */
  paintTiming?(): 0 | 1 | 2 | null;
  /** What Largest Contentful Paint counts of what the document paints now
   *  (`HtmlViewNode.contentCandidates`), and a key that moves with it. */
  contentCandidates?(): { el: Element; url: string; size: number }[];
  contentKey?(): string;
  /** Whether a layout is owed, which the next frame's paint does
   *  (`HtmlViewNode.layoutPending`); nothing is laid out to answer. */
  layoutPending?(): boolean;
  /** An element's effective zoom, its zooms multiplied down to it
   *  (`HtmlViewNode.effectiveZoomOf`). */
  effectiveZoom?(element: Element): number;
  /** Whether the page waits to hear of its viewport, given how long its
   *  tasks have taken so far (`HtmlViewNode.viewportHeld`). */
  viewportHeld(busy: number): boolean;
  /** What an `IntersectionObserver` measures of its targets against its
   *  root, the viewport for null (`HtmlViewNode.intersectionsOf`). */
  intersectionsOf(
    elements: readonly (Element | null)[],
    root: Element | null,
    margin: readonly MarginLength[] | null,
  ): ElementIntersections | null;
  /** The DOM boundary point nearest a logical window point, as
   *  `caretPositionFromPoint` answers (`HtmlViewNode.textPointAt`). */
  textPointAt(x: number, y: number): { node: AnyNode; offset: number } | null;
  /** Where a press at a logical window point would put a text field's
   *  caret, an offset into what it shows; null where it has no widget. */
  controlIndexAt(element: Element, x: number, y: number): number | null;
  /** Where `[start, end)` of what a text field shows is drawn, in logical
   *  window pixels, a rectangle a line; null where it has no widget. */
  controlRangeRects?(
    element: Element,
    start: number,
    end: number,
  ): { rects: Rect[]; box: Rect } | null;
  /** Where its widget will draw `[start, end)` of what a text field
   *  holds, in CSS pixels from the field's border box, before the widget is
   *  mounted to say (`HtmlViewNode.fieldRangeRects`). */
  fieldRangeOffsets?(
    element: Element,
    start: number,
    end: number,
  ): Rect[] | null;
  /** Where the text between two DOM boundary points is drawn, in
   *  `elementRect`'s coordinates (`HtmlViewNode.textRects`). */
  textRects(
    start: AnyNode,
    startOffset: number,
    end: AnyNode,
    endOffset: number,
  ): Rect[] | null;
  /** The custom highlights a page's `CSS.highlights` holds, to draw
   *  (`HtmlViewNode.setHighlights`). */
  setHighlights(highlights: readonly HighlightRanges[]): void;
  /** Where a script's scroll of the viewport comes to rest, where the
   *  root makes it a snap container, or with the element it brings into
   *  view lined up (`HtmlViewNode.snapViewport`). */
  snapViewport(
    x: number,
    y: number,
    target?: Element | null,
    relative?: boolean,
    /** Where a relative scroll began, as the page has it, in CSS pixels
     *  from the viewport's corner: ahead of the pane, which a scroll made
     *  earlier in the task may not have moved yet. */
    from?: { x: number; y: number },
  ): { x: number; y: number };
  /** Where the viewport is scrolled, in CSS pixels, and a scroll of it
   *  where it snaps: what a frame's document with no realm of its own has
   *  its window's scroll from (`HtmlViewNode.viewportScroll`). */
  viewportScroll?(): { x: number; y: number };
  scrollViewport?(
    x: number,
    y: number,
    target: Element | null,
    relative: boolean,
  ): void;
  /** What the page's `CSS.registerProperty` registered, as `@property`
   *  rules (`HtmlViewNode.setRegisteredProperties`). */
  setRegisteredProperties(rules: string): void;
  /** The reader's selection in the document as DOM boundary points, and
   *  a page's drawn as one (`HtmlViewNode.selectionPoints`,
   *  `selectPoints`). */
  selectionPoints(): {
    sc: AnyNode;
    so: number;
    ec: AnyNode;
    eo: number;
    key: string;
  } | null;
  selectPoints(
    points: { sc: AnyNode; so: number; ec: AnyNode; eo: number } | null,
  ): void;
  /** Where the page's selection is collapsed, the caret an edit is made
   *  at, which the document draws in an editing host that has the focus;
   *  null for none (`HtmlViewNode.setCaret`). */
  setCaret(point: { node: AnyNode; offset: number } | null): void;
  /** A boundary point moved by a character, a word or a line through the
   *  text the document draws, kept in an editing host where one is given
   *  (`HtmlViewNode.movedPoint`). */
  movedPoint(
    node: AnyNode,
    offset: number,
    granularity: MoveGranularity,
    direction: MoveDirection,
    within?: AnyNode | null,
  ): { node: AnyNode; offset: number } | null;
}

/** A custom highlight as a page's `CSS.highlights` holds it: a live
 *  range by its id, a static one by its two points' node ids and offsets. */
interface HighlightSpec {
  name: string;
  priority: number;
  /** A live range by its id, a static one by its two points, and an
   *  `OpaqueRange` by its field and its offsets in the field's value. */
  ranges: (
    | number
    | [number, number, number, number]
    | { f: number; s: number; e: number }
  )[];
}

/** A custom highlight as the document draws it (CSS Highlight API 1): its
 *  name, its priority, and its ranges' boundary points as they are now. */
export interface HighlightRanges {
  name: string;
  priority: number;
  ranges: { sc: AnyNode; so: number; ec: AnyNode; eo: number }[];
  /** Its `OpaqueRange`s: ranges of a text field's value in UTF-16 code
   *  units, which the field's widget draws (`HtmlViewNode.fieldHighlights`).
   *  Absent where it has none. */
  fields?: { field: Element; start: number; end: number }[];
}

/** What the page around the document gives the host: where it is shown,
 *  where it goes, and what it may fetch. */
export interface HostSeams {
  handle: HtmlHandle & Partial<HandleInternals>;
  /** Whether this is a secure context, where it is not for the document's
   *  address to say: a worker's. */
  secureContext?: boolean;
  /** The cross-origin isolation mode of the realm's agent cluster, where it
   *  is not the document's group's to say: a worker's (HTML 7.1.2.1). */
  crossOriginIsolation?: 'none' | 'logical';
  /** The pane the document is shown in, in CSS pixels — its size and its
   *  scroll — with the page's zoom and the device's scale, and where its
   *  top left is in the window, in logical pixels. */
  viewport(): {
    width: number;
    height: number;
    scrollX: number;
    scrollY: number;
    /** Where `scrollX` counts from for a page (`ScriptViewport.originX`). */
    originX?: number;
    /** Where `scrollY` counts from (`ScriptViewport.originY`). */
    originY?: number;
    zoom: number;
    dpr: number;
    left: number;
    top: number;
  };
  scrollTo(x: number, y: number): void;
  /** A navigation the page asked for: an address assigned, `open`. `post`
   *  is the form a link's or a form's target sends it with, into a window
   *  of the group; `name` what a tab is opened with. */
  navigate(
    url: string,
    how: 'here' | 'replace' | 'tab',
    post?: FramePost | null,
    name?: string,
    /** The document that sent it (`HtmlNavigationSource`). */
    source?: HtmlNavigationSource,
  ): void;
  /** Prefetch a document a page's speculation rules ask for
   *  (`HtmlScripts.prefetch`): the number a navigation names it by. */
  prefetch?(request: HtmlPrefetchRequest): number | null | void;
  /** What a page's `window.open` reaches (`HtmlPopups`). */
  popups?: HtmlPopups;
  /** The window this document is shown in, where a page opened it. */
  popup?: HtmlPopup | null;
  /** What the window this document is shown in goes by, where a host opened
   *  it under a name. */
  windowName?: string;
  /** A page closed the window it is in, a tab of its host's: `alone` where
   *  its history has one entry, which is what lets a page close a window no
   *  script opened. Answers whether it closes. */
  close?(alone: boolean): boolean | void;
  reload(): void;
  go(delta: number): void;
  /** A page that is being left asked to be confirmed first (HTML 7.4.2.4,
   *  "prompt to unload"): whether to leave it. Absent, it is left. */
  promptToUnload?(): boolean;
  /** What the page writes to its console. */
  log(level: string, text: string): void;
  /** The document's title changed. */
  title(title: string | null): void;
  fetch(request: FetchRequest, signal: AbortSignalLike): Promise<FetchResponse>;
  /** What a page's synchronous requests are made through, on a thread that
   *  stays awake while this one sleeps (`sync-fetch.ts`). Absent, a page
   *  has only asynchronous ones. */
  syncNetwork?: HtmlSyncNetwork | null;
  /** A synchronous request where this realm makes them its own way: a web
   *  worker's, whose page has a network to answer it with. Throws what it
   *  came to, a `TimeoutError` by name where `timeout` ms ran out. */
  fetchSync?(request: FetchRequest, timeout: number): FetchResponse;
  /** An op on the origin private file system where this realm's store is
   *  another thread's: a worker's, whose page holds it (`opfs.ts`). Throws
   *  an `FsError` where the op failed. */
  opfs?(origin: string, op: string, a: string, b: string, c: string): Primitive;
  /** A blob URL a worker's page made, which the worker's realm reads as its
   *  own (`blobAt`): its type and its bytes as base64, asked of the page
   *  process, which answers for the worker's own origin alone. Null for
   *  none. */
  ownerBlob?(url: string): { type: string; base64: string } | null;
  /** A `navigator.locks` op where this realm's locks are another thread's:
   *  a worker's, whose page process holds the origin's (`page-channels.ts`),
   *  which tells it what it was granted and what was stolen as
   *  `__lockGranted` and `__lockStolen`. `client` is this realm's, which
   *  its requests and releases go by. */
  locks?(
    origin: string,
    client: string,
    op: 'request' | 'release' | 'query',
    id: number,
    name: string,
    exclusive: boolean,
    flags: string,
  ): Primitive;
  /** A `BroadcastChannel` op where this realm's channels are another
   *  thread's: a worker's, whose page process holds every channel of the
   *  process (`page-channels.ts`), so a worker's meet its page's, its
   *  frames' and its other workers'. What another posts comes back as
   *  `__bcMessage`. A channel opens with this realm's origin and its name,
   *  and `''` for an opaque origin: the page process keys that by the worker
   *  itself, since a token made here is another thread's too. */
  broadcast?(
    op: 'open' | 'post' | 'close',
    id: number,
    origin: string,
    name: string,
    message: string,
  ): void;
  userAgent: string;
  language: string;
  /** The label of the encoding the host decoded the document from. */
  charset?: string;
  /** What a media element's `canPlayType` answers: whether what plays the
   *  page's media can play the type. None, `''` for every type. */
  canPlayType?(type: string): string;
  /** Whether `fetch` is a network the host was given: a media element
   *  fetches its source through it to know its duration and when it can
   *  play, and with none is ready as soon as it is asked. */
  network?: boolean;
  /** What keeps a page's service workers (`HtmlScripts`' `serviceWorkers`).
   *  Absent, a page has none. */
  serviceWorkers?: HtmlServiceWorkers | null;
  /** What a worker's `caches` ask, where its store is across a thread.
   *  Absent, the store is `storage`'s. */
  caches?(origin: string, ask: HtmlCacheAsk): Promise<HtmlCacheAnswer>;
  /** What a page's `WebTransport` sessions are carried over (`HtmlScripts`'
   *  `webTransport`). Absent, every session fails, as with no network. */
  webTransport?: HtmlWebTransport;
  /** What a page's `WebSocket`s are carried over (`HtmlScripts`'
   *  `webSocket`). Absent, every socket fails, as with no network. */
  webSocket?: HtmlWebSocket;
  /** The clipboard a page's `copy`, `paste` and `navigator.clipboard` reach
   *  (`HtmlScripts`' `clipboard`). Absent, they reach none. */
  clipboard?: HtmlClipboard;
  /** What a page's notifications reach (`HtmlScripts`' `notifications`).
   *  Absent, a page's `Notification` is refused. */
  notifications?: HtmlNotifications;
  /** What keeps the screen on for a page that holds a screen wake lock
   *  (`HtmlScripts`' `wakeLock`). Absent, every request is refused. */
  wakeLock?: HtmlWakeLock;
  /** What a page's small navigator interfaces ask of the machine
   *  (`HtmlScripts`' `devices`). Absent, a page is told what a machine with
   *  none of them answers. */
  devices?: HtmlDevices;
  /** What shows a page's video in a window of its own (`HtmlScripts`'
   *  `pictureInPicture`). Absent, a request is refused. */
  pictureInPicture?: HtmlPictureInPicture;
  /** What a page has been allowed (`HtmlScripts`' `permissions`). Absent,
   *  nothing has, and asking refuses. */
  permissions?: HtmlPermissions;
  /** Whether the page's window is hidden (`HtmlScripts`' `visibility`).
   *  Absent, it is always shown. */
  visibility?: HtmlVisibility;
  /** What a page's `RTCPeerConnection`s are carried over (`HtmlScripts`'
   *  `webRTC`). Absent, no stack: an operation that needs one rejects. */
  webRTC?: HtmlWebRTC;
  /** The page's cameras, microphones and screens (`HtmlScripts`'
   *  `mediaDevices`). Absent, there are none. */
  mediaDevices?: HtmlMediaDevices;
  /** What a page's WebGL contexts draw through (`HtmlScripts`' `webgl`).
   *  Absent, they keep their state and draw nothing. */
  webgl?: HtmlWebGL;
  /** What a page's `navigator.gpu` runs on (`HtmlScripts`' `webgpu`).
   *  Absent, a page has no `navigator.gpu`. */
  webgpu?: HtmlWebGPU;
  /** A thread's own GPU made a frame for the page process to show: its
   *  pixels go there, moved, under the number it knows them by. */
  shipFrame?(id: number): void;
  /** Whether the page has not taken the frames shipped to it yet: a thread
   *  with a GPU of its own draws no more until it has. */
  frameBusy?(): boolean;
  /** The sheets the document adopted (`document.adoptedStyleSheets`),
   *  each its text, for `<Html>` to apply after the document's own. */
  adopt?(sheets: string[]): void;
  /** What `document.cookie` and `cookieStore` read and write (`HtmlScripts`'
   *  `cookies`). Absent, a document has no cookies. */
  cookies?: HtmlDocumentCookies;
  /** Where `localStorage`, `sessionStorage` and IndexedDB are kept
   *  (`HtmlScripts`' `storage`). Absent, the process's memory. */
  storage?: HtmlStorage;
  /**
   * Whether the browser draws the page's frames and runs each one's scripts
   * in a realm of its own (`ScriptRunner`'s frames): a frame's document is
   * still loaded here, and its scripts are not run here, nor its `load`
   * told, which its own runner does. Absent, a frame is a document nothing
   * draws, its inline scripts run in the page's realm (`__frameScript`).
   */
  drawsFrames?: boolean;
  /**
   * Whether what the page mounts over a frame is the engine's own view of
   * its document (`FramePage`), which tells when that document has all it
   * asked for in (`followFrame`). Absent where a host mounts its own over
   * embedded elements (`renderEmbedded`): a frame's `load` then waits for
   * nothing its document asked for.
   */
  framesFollowed?: boolean;
}

/** All a page is told of an opaque response. */
const OPAQUE_HEAD = {
  status: 0,
  statusText: '',
  headers: [] as [string, string][],
  type: 'opaque',
  url: '',
  redirected: false,
};

/** How many opaque responses a document holds at once (`_opaques`). */
const OPAQUE_HELD = 64;

/** A response's body, all of it, read here. */
export async function wholeBytes(response: FetchResponse): Promise<Uint8Array> {
  if (!response.chunks) {
    return response.bytes ?? new TextEncoder().encode(response.body ?? '');
  }
  const pieces: Uint8Array[] = [];
  for await (const piece of response.chunks) pieces.push(piece);
  return joinBytes(pieces);
}

/** Bytes as one piece. */
function joinBytes(pieces: Uint8Array[]): Uint8Array {
  let size = 0;
  for (const piece of pieces) size += piece.length;
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole;
}

/** Bytes as lowercase hex, two digits a byte. */
function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/** An error the facade throws by name: `DOMException`'s. */
/** A frame's navigation that came to a download its sandbox may not save. */
class DownloadRefused extends Error {}

class DomError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
  }
}
const hierarchy = (what: string) => new DomError('HierarchyRequestError', what);

/** The look a frame's document is styled in, which nothing draws here: a
 *  browser's defaults, in its light scheme. */
const FRAME_LOOK: RootLook = {
  color: '#000000',
  fontFamily: 'serif',
  fontSize: 16,
  monoFamily: 'monospace',
  linkColor: '#0000ee',
  borderColor: '#000000',
  mutedColor: '#808080',
  background: '#ffffff',
  colorScheme: 'light',
  surface: '#ffffff',
  controlPadY: 1,
  controlBorder: 2,
  controlRadius: 0,
};

/** `FRAME_LOOK`, telling a frame's document the reader prefers `scheme`. */
const FRAME_LOOKS = {
  light: { ...FRAME_LOOK, preferredScheme: 'light' },
  dark: { ...FRAME_LOOK, preferredScheme: 'dark' },
} satisfies Record<'light' | 'dark', RootLook>;

function frameLook(scheme: 'light' | 'dark'): RootLook {
  return FRAME_LOOKS[scheme];
}

/** A frame's viewport where it says nothing of its own: HTML's 300 by 150. */
const FRAME_SIZE = { width: 300, height: 150 };

/** How deep frames in documents with no realm of their own are followed
 *  (`_loadsFrame`): a document that frames itself is refused before this, and a
 *  chain of others' stops here. */
const MAX_FRAME_DEPTH = 32;
/** An address whose document is a blank one or a `srcdoc`, with a query or
 *  a fragment or neither: of the origin of what made it (HTML 7.1.1). */
const BLANK_OR_SRCDOC = /^about:(?:blank|srcdoc)(?:[?#]|$)/i;

/** The pseudo-elements the host answers a computed style for: a `::before`
 *  or an `::after`, a block's first line and letter, and the highlights
 *  (`highlightKey`). */
type ComputedPseudo =
  | 'before'
  | 'after'
  | 'backdrop'
  | 'marker'
  | 'first-line'
  | 'first-letter'
  | 'picker(select)'
  | HighlightPseudo
  | null;

/** What `computed` and `customProperty` are asked of, as the facade names
 *  it (`getComputedStyle`): any other name is the element's own. */
function computedPseudo(b: Primitive): ComputedPseudo {
  if (
    b === 'before' ||
    b === 'after' ||
    b === 'backdrop' ||
    b === 'marker' ||
    b === 'first-line' ||
    b === 'first-letter' ||
    b === 'picker(select)'
  )
    return b;
  return typeof b === 'string' && highlightKey(b) !== null
    ? (b as HighlightPseudo)
    : null;
}

/** A selector that is nothing but type names, a list of them: answered by
 *  a lookup of each element's name (`_query`). CSS's white space alone
 *  between them, which a vertical tab is none of: `foo\v` is no selector. */
const QUERY_TYPES =
  /^[ \t\n\r\f]*[a-z][a-z0-9]*(?:[ \t\n\r\f]*,[ \t\n\r\f]*[a-z][a-z0-9]*)*[ \t\n\r\f]*$/i;

/** A selector of one `data-` attribute equal to a value with no escape in
 *  it (`_query`): a `data-` value is matched with its case in HTML, as
 *  css-select matches every attribute it does not list. */
const QUERY_DATA =
  /^[ \t\n\r\f]*\[[ \t\n\r\f]*(data-[a-z0-9_-]+)[ \t\n\r\f]*=[ \t\n\r\f]*(?:"([^"\\\n]*)"|'([^'\\\n]*)')[ \t\n\r\f]*\][ \t\n\r\f]*$/i;

/**
 * The first element `root` holds that `test` takes, in tree order: what
 * css-select's `selectOne` walks (domutils' `findOne`, over the root's
 * children), with no call a level and no adapter between. A page's query is
 * asked thousands of times a load, and the walk was most of what one cost.
 * What a `<template>` holds is its content's, and no descendant of it.
 */
function firstUnder(
  root: AnyNode,
  test: (el: Element) => boolean,
): Element | null {
  if (!hasChildren(root) || isTemplate(root)) return null;
  const lists: ChildNode[][] = [root.children];
  const at: number[] = [0];
  while (lists.length) {
    const top = lists.length - 1;
    const list = lists[top];
    const i = at[top];
    if (i >= list.length) {
      lists.pop();
      at.pop();
      continue;
    }
    at[top] = i + 1;
    const node = list[i];
    if (isTag(node) && test(node)) return node;
    if (hasChildren(node) && node.children.length > 0 && !isTemplate(node)) {
      lists.push(node.children);
      at.push(0);
    }
  }
  return null;
}

/** Every element `root` holds that `test` takes, in tree order: what
 *  css-select's `selectAll` walks (domutils' `findAll`). */
function allUnder(root: AnyNode, test: (el: Element) => boolean): Element[] {
  const found: Element[] = [];
  if (!hasChildren(root) || isTemplate(root)) return found;
  const lists: ChildNode[][] = [root.children];
  const at: number[] = [0];
  while (lists.length) {
    const top = lists.length - 1;
    const list = lists[top];
    const i = at[top];
    if (i >= list.length) {
      lists.pop();
      at.pop();
      continue;
    }
    at[top] = i + 1;
    const node = list[i];
    if (isTag(node) && test(node)) found.push(node);
    if (hasChildren(node) && node.children.length > 0 && !isTemplate(node)) {
      lists.push(node.children);
      at.push(0);
    }
  }
  return found;
}

/** A selector that names the node a query is asked from (`_query`). */
const QUERY_SCOPED = /:scope(?![\w-])/i;

/**
 * A page's selector as CSS reads one at its edges: what it leaves open at
 * its end is closed there, as CSS's tokenizer closes a string and a block at
 * the end of its input (CSS Syntax 3, 4.3; `[foo` and `:nth-child(1` are
 * selectors, WPT's missing-right-token and unclosed-constructs), and a `&`
 * with no rule around it is `:scope` (CSS Nesting 1, 2). An escape at the
 * end is U+FFFD, and nothing in a string (4.3.7): `#foo\` is an ID. What a
 * string or an attribute selector holds is left as it is.
 */
function closedSelector(text: string): string {
  if (!/["'[(&]|\\$/.test(text)) return text;
  let out = '';
  const open: string[] = [];
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      if (i === text.length - 1) out += quote ? '' : '\uFFFD';
      else out += text.slice(i, i + 2);
      i += 1;
    } else if (quote) {
      out += c;
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
      out += c;
    } else if (c === '[' || c === '(') {
      open.push(c === '[' ? ']' : ')');
      out += c;
    } else if ((c === ']' || c === ')') && open[open.length - 1] === c) {
      open.pop();
      out += c;
    } else if (c === '&' && !open.includes(']')) out += ':scope';
    else out += c;
  }
  return out + quote + open.reverse().join('');
}

/** A selector that needs a matcher keeping answers for as long as it lives
 *  (css-select's `cacheResults`): a `:has()`, a `:contains()`. */
const KEEPS_ANSWERS = /:(?:has|i?contains)\(/i;

/** How many compiled queries a page keeps (`_query`). */
const KEPT_QUERIES = 1000;

/** The parts of a URL a pattern has, as the host's `URLPattern` names them. */
const URL_PATTERN_PARTS = [
  'protocol',
  'username',
  'password',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
] as const;
/** How many of the patterns pages made the host keeps made. */
const URL_PATTERNS_KEPT = 256;
/** What of the runtime's `URLPattern` the host reads, written out, since
 *  `src/` names none of the runtime's globals. */
interface HostUrlPatternComponent {
  input: string;
  groups: Record<string, string | undefined>;
}
type HostUrlPattern = {
  readonly [part in (typeof URL_PATTERN_PARTS)[number]]: string;
} & {
  readonly hasRegExpGroups: boolean;
  test(...args: unknown[]): boolean;
  exec(...args: unknown[]):
    | ({ inputs: unknown[] } & {
        [part in (typeof URL_PATTERN_PARTS)[number]]: HostUrlPatternComponent;
      })
    | null;
};
type HostUrlPatternClass = new (...args: unknown[]) => HostUrlPattern;

/** The elements that hold a document of their own: a frame's. */
const FRAME_TAGS = new Set(['iframe', 'frame', 'object', 'embed']);

/** What says which image an `<img>` shows, or how it is fetched (HTML
 *  4.8.4.3.8, "relevant mutations"): changing one loads its image again. */
const IMAGE_ATTRIBUTES = new Set([
  'src',
  'srcset',
  'sizes',
  'crossorigin',
  'referrerpolicy',
]);

/** What a `<source>` in a `<picture>` says of the image the `<img>` after
 *  it shows (HTML 4.8.4.3.8, "relevant mutations"). */
const SOURCE_ATTRIBUTES = new Set([
  'srcset',
  'sizes',
  'media',
  'type',
  'width',
  'height',
]);

/** The `<img>` a `<source>` in a `<picture>` is before, whose image it may
 *  say: null where it is in no `<picture>`, or none comes after it. */
function pictureImageAfter(source: Element): Element | null {
  if (tagOf(source) !== 'source') return null;
  const picture = source.parent;
  if (!(picture instanceof Element) || tagOf(picture) !== 'picture') {
    return null;
  }
  for (let next = source.next; next; next = next.next) {
    if (next instanceof Element && tagOf(next) === 'img') return next;
  }
  return null;
}

/** Whether an `<img>`'s attribute changing from `was` to `now` is one of
 *  its relevant mutations: its `src`, `srcset` and `sizes` whatever they
 *  are set to, and its `crossorigin` and `referrerpolicy` only where the
 *  state they are in moved, which a value of another case, or another
 *  invalid one, does not. */
function imageStateMoved(
  name: string,
  was: string | null,
  now: string | null,
): boolean {
  if (name === 'crossorigin') return corsState(was) !== corsState(now);
  if (name === 'referrerpolicy') {
    return referrerState(was) !== referrerState(now);
  }
  return true;
}
/** A CORS settings attribute's state (HTML 2.5.4). */
function corsState(value: string | null): string {
  if (value === null) return 'none';
  return asciiLower(value) === 'use-credentials'
    ? 'use-credentials'
    : 'anonymous';
}
/** A referrer policy attribute's state (HTML 2.5.5), "" for any value that
 *  is none of its keywords. */
function referrerState(value: string | null): string {
  const policy = value === null ? '' : asciiLower(value);
  return REFERRER_POLICIES.has(policy) ? policy : '';
}
const REFERRER_POLICIES = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'same-origin',
  'origin',
  'strict-origin',
  'origin-when-cross-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);
/** ASCII lower case, as an enumerated attribute is matched. */
const asciiLower = (s: string): string =>
  s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Whether a node is an HTML `<img>`, or an `<input>` in the Image Button
 *  state, which fetches its `src` and fires `load` or `error` at itself as
 *  an `<img>` does (HTML 4.10.5.1.20). */
function isImage(node: AnyNode): node is Element {
  if (!(node instanceof Element)) return false;
  // SVG's `<image>` is one too (SVG 2, 12.3): what its `href` names is
  // asked for and its `load` or `error` told as an `<img>`'s are
  if (node.namespace) return isSvgImage(node);
  if (node.name === 'img') return true;
  return (
    node.name === 'input' && asciiLower(node.attribs.type ?? '') === 'image'
  );
}

/** The elements a window is reached by the `name` of, as well as by their
 *  `id` (HTML 7.2.2.3): those four, and a frame, whose name is its child
 *  navigable's target name. */
const NAMED_BY_NAME = new Set([
  'embed',
  'form',
  'img',
  'object',
  'iframe',
  'frame',
]);

/** The elements a document is reached by the name of (HTML 3.1.5), and an
 *  `object` and an `img` by its `id`. */
const DOCUMENT_NAMED = new Set(['embed', 'form', 'iframe', 'img', 'object']);

/** Whether a node is a `<template>`, whose children are its content's
 *  and no part of the tree a page walks (HTML 4.12.3): HTML's alone, so a
 *  `template` an XML document has in no namespace, or SVG's, holds its
 *  children as any element does. */
function isTemplate(node: AnyNode): boolean {
  return (
    node instanceof Element &&
    node.name === 'template' &&
    namespaceOf(node) === XHTML_NS
  );
}

/** Each `<template>`'s content, once a page has asked for it, and the
 *  fragments that are one. Kept by the node rather than a realm's number
 *  for it: the realms over one document share its templates. */
const TEMPLATE_CONTENTS = new WeakMap<Element, Document>();
const CONTENT_FRAGMENTS = new WeakSet<AnyNode>();
/** Each content fragment's template, its host (DOM's "host-including
 *  inclusive ancestor" goes on through it, so nothing holding a template is
 *  put in its content, however many boundaries apart). */
const CONTENT_HOSTS = new WeakMap<AnyNode, Element>();

/**
 * A `<template>`'s content (HTML 4.12.3): a fragment over the template's own
 * list of children, so there is one list. What the parser and `innerHTML`
 * put in a template and what a page puts in its content are the same
 * nodes, and whatever reads the template — its `innerHTML`, the serializing
 * of what it is in, a clone — reads what is there now. As a copy made once,
 * it was what the template held the first time a page asked: Vue keeps one
 * `<template>` for its static trees, sets its `innerHTML` and moves its
 * `content` out each time, and from the second on it moved out nothing,
 * which took JSFiddle's editors with it.
 */
function templateContent(template: Element): Document {
  let content = TEMPLATE_CONTENTS.get(template);
  if (!content) {
    content = new Document(template.children);
    for (const kid of template.children) kid.parent = content;
    TEMPLATE_CONTENTS.set(template, content);
    CONTENT_FRAGMENTS.add(content);
    CONTENT_HOSTS.set(content, template);
  }
  return content;
}

/** The entry list a page's realm sent with a submission, as JSON of
 *  `[name, value, file]` triples: what the page wrote is no reason to
 *  throw, so anything else sends none. */
function submittedEntries(json: string): SubmittedEntry[] | undefined {
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list)) return undefined;
    return list.map((e) => ({
      name: String(e[0]),
      value: String(e[1]),
      file: e[2] === 1,
    }));
  } catch {
    return undefined;
  }
}

/** A copy's `is` values (DOM 4.4, "clone a node", which creates each
 *  element with its original's): the two trees are alike, so their
 *  elements are found in the same order. */
function copyIsValues(node: AnyNode, copy: AnyNode, deep: boolean): void {
  const stack: [AnyNode, AnyNode][] = [[node, copy]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (a instanceof Element && b instanceof Element) {
      const is = givenIsValue(a);
      if (is !== undefined) setIsValue(b, is);
    }
    if (!deep) return;
    const from = (a as { children?: AnyNode[] }).children ?? [];
    const to = (b as { children?: AnyNode[] }).children ?? [];
    for (let i = 0; i < from.length && i < to.length; i += 1) {
      stack.push([from[i], to[i]]);
    }
  }
}

/**
 * The elements under `root` that pass `test`, in tree order — or the
 * first, for `one` — leaving out what a `<template>` holds, which is its
 * content's: `getElementById`, `getElementsByTagName` and a window's names
 * find none of it, as a browser's walk of the tree finds none.
 */
function elementsIn(
  root: ParentNode,
  test: (el: Element) => boolean,
  one = false,
): Element[] {
  const out: Element[] = [];
  if (isTemplate(root)) return out;
  const stack: AnyNode[] = [];
  for (let i = root.children.length - 1; i >= 0; i -= 1) {
    stack.push(root.children[i]);
  }
  while (stack.length) {
    const at = stack.pop()!;
    if (!(at instanceof Element)) continue;
    if (test(at)) {
      out.push(at);
      if (one) break;
    }
    if (at.name === 'template') continue;
    for (let i = at.children.length - 1; i >= 0; i -= 1) {
      stack.push(at.children[i]);
    }
  }
  return out;
}

/** Bumped at every change a script makes to any tree's children, or to
 *  an `id` or a `name` (`_tell`), with `treeGeneration` for what the
 *  parser writes: a window's names hold while neither moves (`_namesOf`).
 *  One count for every host, since a frame's realm can change its
 *  parent's tree. */
let edits = 0;

/** css-select's view of a tree for a page's own query. A selector's type is
 *  lowercased and the parser keeps SVG's capitals, so without this
 *  `querySelector('foreignObject')` and d3's `select` found nothing. */
const QUERY_ADAPTER = {
  ...DomUtils,
  isTag,
  getName: typeNameOf,
};

/** What a query in an XML document differs by: names have their case, and
 *  a type selector is of a local name, under any prefix. */
const XML_QUERY = {
  xmlMode: true,
  adapter: { ...QUERY_ADAPTER, getName: localNameOf },
};

/** Whether an element the parser made stands in a drawing: the parser keeps
 *  a namespace only for what an HTML document reads otherwise, so what is
 *  around it says whose it is. A `<script>` is HTML's here, which is where
 *  a page's scripts are run from. */
const SVG_NS = 'http://www.w3.org/2000/svg';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
/** The namespace an element the parser made has where it stands, where
 *  that is SVG's or MathML's (HTML 13.2.6.5), by one walk up: a `<math>`
 *  and what is in one that is no HTML integration point's are MathML's,
 *  and in a drawing all but a `<script>` (`inDrawing`) are SVG's. */
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const foreignNamespace = (el: Element): string | undefined => {
  if (MADE_AS_HTML.has(el)) return undefined;
  const found = namespaceOf(el);
  if (found === MATHML_NS) return found;
  if (found === SVG_NS && el.name !== 'script') return found;
  return undefined;
};

/** What a copy keeps of what was made of what it copies, which is a tree
 *  alike to it: that it was made as HTML, which in a drawing nothing else
 *  says, as a copy first heard of there is no wrapper that already knows, and
 *  the namespaces `setAttributeNS` gave its attributes. */
const copyMadeAsHtml = (from: AnyNode, to: AnyNode): void => {
  if (from instanceof Element && MADE_AS_HTML.has(from)) {
    MADE_AS_HTML.add(to as Element);
  }
  if (from instanceof Element) {
    const spaces = ATTRIBUTE_SPACES.get(from);
    if (spaces) ATTRIBUTE_SPACES.set(to as Element, new Map(spaces));
  }
  const kids = (from as ParentNode).children;
  const copies = (to as ParentNode).children;
  if (!kids || !copies) return;
  for (let i = 0; i < copies.length; i += 1) {
    copyMadeAsHtml(kids[i], copies[i]);
  }
};

/** A document's element where it is a drawing: a document of SVG's own, as
 *  no document HTML's parser makes is. */
function drawingRootOf(doc: ParentNode): Element | null {
  const root = doc.children.find((k) => k instanceof Element) as
    Element | undefined;
  return root?.name === 'svg' && root.namespace === SVG_NS ? root : null;
}

/** The element a document's title is read from (HTML 3.1.3): the first
 *  `<title>` of HTML's, wherever it stands, and in a drawing that is a
 *  document, the first `<title>` of the drawing's own. */
function titleOf(doc: ParentNode): Element | null {
  const root = drawingRootOf(doc);
  if (root) {
    return (root.children.find(
      (k) =>
        k instanceof Element && k.name === 'title' && k.namespace === SVG_NS,
    ) ?? null) as Element | null;
  }
  return DomUtils.findOne(
    (el) => el.name === 'title' && !isForeign(el),
    doc.children,
  );
}

/** The document an XML parser that met a fatal error makes: Gecko's. */
/** A script element's types that are JavaScript, the empty one among them
 *  (HTML 4.12.1). */
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** Whether an HTML document has a script that runs: a classic one or a
 *  module, inline or not, in its shadow trees as much as in its own. A
 *  declarative shadow root's script runs as the parser meets it, and a
 *  document whose one script was in one was taken for one with none, which
 *  no realm of its own was made for. */
function hasScripts(doc: Document): boolean {
  const runs = (el: Element) =>
    tagOf(el) === 'script' &&
    isStyleOrScript(el) &&
    (isClassicScriptType(scriptTypeOf(el)) || scriptTypeOf(el) === 'module');
  const stack: AnyNode[] = [...doc.children];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (!isTag(node)) continue;
    if (runs(node)) return true;
    stack.push(...node.children);
    const root = shadowRootOf(node);
    if (root) stack.push(...root.children);
  }
  return false;
}

/** How long a user's press or key lets a page do what takes one: the realm's
 *  window, as Chrome's (`dom.ts`). */
const TRANSIENT_ACTIVATION_MS = 5000;

/** A document of nothing, `about:blank`'s, for a window's first: an `<html>`
 *  holding a head and a body, as HTML's parser makes one of no markup. */
export function blankDocument(): Document {
  const html = new Element('html', {}, []);
  DomUtils.appendChild(html, new Element('head', {}, []));
  DomUtils.appendChild(html, new Element('body', {}, []));
  const doc = new Document([]);
  DomUtils.appendChild(doc, html);
  return doc;
}

/** Text as it goes in markup, and an attribute's value. */
const escapeText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const escapeAttribute = (text: string): string =>
  escapeText(text).replace(/"/g, '&quot;');

/** A response's body, where it arrives a chunk at a time, let go unread: a
 *  `no-cors` answer's, one CORS refused, one the page no longer wants. */
function release(response: FetchResponse): void {
  void response.chunks?.[Symbol.asyncIterator]().return?.();
}

/**
 * A page's `fetch` held to its request's `integrity` (Fetch 4.1, "main
 * fetch", step 22; SRI 3.3.5): where the metadata names a hash this knows,
 * an opaque response fails, and any other is read whole and fails where its
 * bytes are not what the strongest hash says. A body that would have come a
 * chunk at a time comes whole, as it has to be read before a page sees it.
 */
async function checkedIntegrity(
  request: { integrity?: string },
  value: FetchResponse,
): Promise<FetchResponse> {
  const metadata = (request.integrity ?? '').trim();
  // empty, or naming no hash this knows (which holds of anything, eligible
  // or not): nothing to hold it to
  if (!metadata || integrityMatches(metadata, new Uint8Array(0), false)) {
    return value;
  }
  if (value.type === 'opaque' || value.type === 'opaqueredirect') {
    release(value);
    throw new TypeError('Failed to fetch: integrity on an opaque response.');
  }
  let bytes = value.bytes ?? new TextEncoder().encode(value.body ?? '');
  if (value.chunks) {
    const parts: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of value.chunks) {
      parts.push(chunk);
      length += chunk.length;
    }
    bytes = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
  }
  if (!integrityMatches(metadata, bytes, true)) {
    throw new TypeError(
      'Failed to fetch: the body is not what its integrity says.',
    );
  }
  const { chunks: _chunks, ...rest } = value;
  return { ...rest, body: '', bytes };
}

/** The types a frame shows a media document for, rather than the text of. */
const MEDIA_DOCUMENT = /^(?:(?:audio|video)\/.|application\/ogg$)/;

/**
 * The document a frame shows for a media file (HTML 7.5.6, "read-media"): one
 * element that plays it, where it is, as Chromium's is. Read as text, a clip
 * of 97 KB was a paragraph of every character there is, which took a minute
 * to lay out, with the page's `load` behind it.
 */
function mediaDocument(url: string, type: string): string {
  return (
    '<!doctype html><html><head><meta name="viewport" ' +
    'content="width=device-width"></head>' +
    '<body style="margin: 0px; background: black;">' +
    '<video controls autoplay name="media" style="position: absolute; ' +
    'inset: 0px; margin: auto; max-width: 100%; max-height: 100%;">' +
    `<source src="${escapeAttribute(url)}" type="${escapeAttribute(type)}">` +
    '</video></body></html>'
  );
}

/** The types an HLS playlist is served as (RFC 8216, 4, and the two older
 *  names players still meet). */
const HLS_TYPE =
  /^\s*(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl)|audio\/(?:x-)?mpegurl)\b/i;

/** Bytes as base64, which is how they cross to the page. */
/** Take a notification down, whatever the host's hook makes of it. */
function closeShown(shown: HtmlShownNotification | null | undefined): void {
  try {
    void Promise.resolve(shown?.close()).catch(() => {});
  } catch {
    // a page that has gone cannot hear it did not close
  }
}

/** A colour a canvas is handed, its system colours and `light-dark()`s
 *  made the light scheme's, as a canvas, which is no element, has them. */
function canvasColorValue(value: string): string {
  let v = value.trim();
  if (SYSTEM_COLOR.test(v)) v = systemColors(v, undefined);
  if (LIGHT_DARK.test(v)) v = lightDark(v, 'light') ?? v;
  return v;
}

/** An alpha byte as a canvas writes it: the shortest decimal that comes
 *  back to the same byte, as Chrome has it — `0.5`, `0.25`, `0.004`. */
function canvasAlpha(byte: number): string {
  if (byte <= 0) return '0';
  for (let digits = 1; digits < 4; digits += 1) {
    const text = (byte / 255).toFixed(digits);
    if (Math.round(Number(text) * 255) === byte) return String(Number(text));
  }
  return String(Number((byte / 255).toFixed(4)));
}

function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64',
  );
}

/** How much of a file crosses to a page at once. */
const FILE_CHUNK = 6 * 2 ** 20;

/** Bytes from what crossed as base64. */
function bytesOf(text: string): Uint8Array {
  return Buffer.from(text, 'base64');
}

/** The methods a request may have and be a simple one (Fetch 2.2.1). */
const SIMPLE_METHODS = new Set(['GET', 'HEAD', 'POST']);

/** The response headers a page may read of another origin's answer
 *  without its say (Fetch 2.2.2, "CORS-safelisted response-header name"). */
const SAFELISTED_RESPONSE = new Set([
  'cache-control',
  'content-language',
  'content-length',
  'content-type',
  'expires',
  'last-modified',
  'pragma',
]);

/**
 * A request header a page may not set (Fetch 2.2.2, "forbidden request-
 * header"): the browser's own to set, or none at all. And `User-Agent`,
 * which Fetch took off that list and Chrome still drops: a page that sets
 * one sends Chrome's, and its preflight names no `user-agent`. The AI SDK
 * sets one on its requests, and api.ekazinich.com, which allows only
 * `Content-Type` and `Authorization`, refused the preflight that named it.
 */
function forbiddenRequestHeader(name: string): boolean {
  const n = name.toLowerCase();
  return (
    /^(accept-charset|accept-encoding|access-control-request-headers|access-control-request-method|connection|content-length|cookie|cookie2|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via)$/.test(
      n,
    ) || /^(proxy-|sec-)/.test(n)
  );
}

/** A response's headers less what no page reads, its cookies. */
function readable(headers: [string, string][]): [string, string][] {
  return headers.filter(([k]) => !/^set-cookie2?$/i.test(k));
}

/** The bytes no CORS-safelisted header value may hold (Fetch 2.2.2). */
const UNSAFE_BYTES = /[\u0000-\u0008\u000a-\u001f"():<>?@[\\\]{}\u007f]/;

/** Whether a request header is one a simple request may have (Fetch
 *  2.2.2, "CORS-safelisted request-header"). */
function corsSafelisted(name: string, value: string): boolean {
  if (value.length > 128) return false;
  switch (name.toLowerCase()) {
    case 'accept':
      return !UNSAFE_BYTES.test(value);
    case 'accept-language':
    case 'content-language':
      return /^[0-9A-Za-z *,\-.;=]*$/.test(value);
    case 'content-type': {
      if (UNSAFE_BYTES.test(value)) return false;
      const essence = value.split(';')[0].trim().toLowerCase();
      return (
        essence === 'application/x-www-form-urlencoded' ||
        essence === 'multipart/form-data' ||
        essence === 'text/plain'
      );
    }
    case 'range': {
      // a simple range, one whose start is no later than its end
      const range = /^bytes=(\d+)-(\d*)$/.exec(value);
      return (
        !!range && (range[2] === '' || BigInt(range[1]) <= BigInt(range[2]))
      );
    }
    default:
      return false;
  }
}

/** Whether a `no-cors` request may have a header (Fetch 2.2.2). */
/** A `Range` of one simple range, which a `no-cors` request carries where
 *  the user agent set it (Fetch 2.2.2, a privileged no-CORS request-header):
 *  a media element's, handed on by a worker that fetches `event.request`.
 *  What it is answered with is held to its range (`rangeRequested`). */
function privilegedRange(name: string, value: string): boolean {
  return name.toLowerCase() === 'range' && /^bytes=\d+-\d*$/.test(value);
}

function noCorsSafelisted(name: string, value: string): boolean {
  return (
    /^(accept|accept-language|content-language|content-type)$/i.test(name) &&
    corsSafelisted(name, value)
  );
}

/** The names of a request's headers that make it no simple one, as the
 *  preflight names them: lower case, sorted, once each. */
function unsafeRequestHeaders(headers: [string, string][]): string[] {
  const names = new Set<string>();
  let safelisted = 0;
  for (const [name, value] of headers) {
    if (corsSafelisted(name, value)) safelisted += value.length;
    else names.add(name.toLowerCase());
  }
  // past 1024 bytes of them, every safelisted one is unsafe as well
  if (safelisted > 1024) {
    for (const [name] of headers) names.add(name.toLowerCase());
  }
  return [...names].sort();
}

/** A comma-separated list of tokens, lower-cased unless `fold` is false. */
/** A list of tokens a preflight's `Access-Control-Allow-Methods` or
 *  `-Headers` holds, or null where an element is no token: "extract header
 *  list values" failing, which makes the preflight a network error (Fetch
 *  4.8, steps 7.3 and 7.4). */
function tokenListOf(value: string | null, fold = true): Set<string> | null {
  for (const part of (value ?? '').split(',')) {
    const token = part.replace(/^[ \t]+|[ \t]+$/g, '');
    if (token && !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(token)) return null;
  }
  return listOf(value, fold);
}

function listOf(value: string | null, fold = true): Set<string> {
  const out = new Set<string>();
  for (const part of (value ?? '').split(',')) {
    const token = part.trim();
    if (token) out.add(fold ? token.toLowerCase() : token);
  }
  return out;
}

/** The `@font-face` descriptor each of `FontFace`'s attributes is (CSS
 *  Font Loading 3, 2.1), `width` and `stretch` one. */
const FONT_FACE_ATTRIBUTES: Readonly<Record<string, string>> = {
  style: 'font-style',
  weight: 'font-weight',
  stretch: 'font-stretch',
  width: 'font-stretch',
  unicodeRange: 'unicode-range',
  display: 'font-display',
  featureSettings: 'font-feature-settings',
  variationSettings: 'font-variation-settings',
  sizeAdjust: 'size-adjust',
  ascentOverride: 'ascent-override',
  descentOverride: 'descent-override',
  lineGapOverride: 'line-gap-override',
};

/** The ops whose first argument is a node, whose layout the view that
 *  draws its document answers (`DomHost._op`). */
const NODE_READS = new Set([
  'active',
  'animationValues',
  'blur',
  'viewScroll',
  'viewScrollTo',
  'viewFragmentShown',
  'activate',
  'atViewport',
  'clientBox',
  'computed',
  'cssAnimations',
  'cssTransitions',
  'customProperty',
  'edges',
  'focus',
  'fontFaceNew',
  'mediaState',
  'movePoint',
  'offset',
  'pickFiles',
  'pointerHover',
  'rect',
  'rects',
  'reset',
  'scrollElement',
  'scrollInsets',
  'scrollMoves',
  'scrollState',
  'selection',
  'fieldText',
  'setSelection',
  'setValue',
  'showPicker',
  'styleProperties',
  'submit',
  'svgLength',
  'validate',
  'value',
  'visible',
  'vtEnd',
  'vtRemaining',
]);

/** The properties a block's declarations are held to the grammars of as
 *  CSSOM reads them, and the shorthands it writes back from their
 *  longhands: box alignment's, the gaps', flex layout's, a box's sides'
 *  and a grid's. */
const ALIGN_SPECIFIED = new Set([
  ...ALIGN_ONLY_SPECIFIED,
  ...BOX_SPECIFIED,
  ...GRID_SPECIFIED,
]);
const ALIGN_SHORTHANDS: Record<string, readonly string[]> = {
  ...ALIGN_ONLY_SHORTHANDS,
  ...BOX_SHORTHANDS,
  ...GRID_SHORTHANDS,
};

/** A declaration block as CSSOM serializes one (6.7.2), which is what a
 *  browser writes into a `style` attribute it changes: each declaration
 *  ended with a `;`, so that text appended to it is a declaration of its
 *  own. */
function serializeDeclarations(
  declarations: readonly { prop: string; value: string; important: boolean }[],
): string {
  const all = lastWhere(declarations, (d) => d.prop === 'all');
  const said =
    all < 0
      ? declarations
      : declarations.filter(
          (d, i) =>
            i <= all ||
            !coveredByAll(d.prop) ||
            d.value !== declarations[all].value ||
            d.important !== declarations[all].important,
        );
  return collapseBackgrounds(
    collapseFonts(collapseBorders(withAlignShorthands([...said], true))),
  )
    .map((d) => `${d.prop}: ${d.value}${d.important ? ' !important' : ''};`)
    .join(' ');
}

/** `border-image`'s image as `el.style` keeps `border-image-source`'s;
 *  null for none. */
function borderImageSource(token: string): string | null {
  const specified = specifiedValue('border-image-source', token);
  return specified === undefined ? token : specified;
}

/** A declaration block's declarations, from its text: an element's
 *  `style` attribute, or what a rule's braces hold. */
function declarationsIn(block: string | null | undefined) {
  if (!block) return [];
  const out = parseDeclarations(block).flatMap((d) => {
    d = legacyNamed(d);
    // a custom property's value is serialized exactly as it was written
    // (CSS Variables 1, 2.4): its `url()` tokens, numbers and strings too
    const value = d.custom ? d.value : tidyValue(d.value);
    // `font` and `font-variant` are their longhands, as `cssText` and the
    // attribute write them back (`collapseFonts`)
    if (d.prop === 'font' || d.prop === 'font-variant') {
      const specified = specifiedValue(d.prop, value);
      if (specified === null) return [];
      const longhands =
        specified === undefined
          ? CSS_WIDE_VALUE.test(value)
            ? fontLonghands(d.prop, value)
            : null
          : fontLonghands(d.prop, specified);
      if (longhands) {
        return longhands.map(([prop, v]) => ({ ...d, prop, value: v }));
      }
    }
    // a border shorthand is its longhands, as `cssText` and the attribute
    // write them back (`collapseBorders`)
    const border = borderDeclared(d.prop, value, borderImageSource);
    if (border) {
      return border.map(([prop, v]) => ({ ...d, prop, value: v }));
    }
    // and so is `background`, where the layers' grammar reads it
    // (`collapseBackgrounds`)
    if (d.prop === 'background') {
      const specified = specifiedValue('background', value);
      if (specified === null) return [];
      const background =
        specified === undefined && !CSS_WIDE_VALUE.test(value)
          ? null
          : backgroundLonghands(specified ?? value);
      if (background) {
        return background.map(([prop, v]) => ({ ...d, prop, value: v }));
      }
    }
    // a colour is kept in its canonical form, a hex as the `rgb()` it is,
    // as `el.style` keeps one it is set to (`specifiedValue`), so a rule
    // and a `style` attribute read back as Chrome and WebKit have them
    if (!d.custom && /(?:^|-)color$/.test(d.prop)) {
      const specified = specifiedValue(d.prop, value);
      if (specified === null) return [];
      if (typeof specified === 'string' && specified !== value) {
        return [{ ...d, value: specified }];
      }
    }
    const decl = value === d.value ? d : { ...d, value };
    // a value its property does not take is no declaration of the block's
    // (CSS Syntax 3, 5.4.6; CSSOM 6.7.1, "parse a CSS declaration block")
    if (
      !ALIGN_SPECIFIED.has(decl.prop) &&
      declarationTaken(decl.prop, value) === false
    ) {
      return [];
    }
    // what a block says of box alignment, the gaps and flex layout is
    // held to their grammars and its shorthands read as their longhands,
    // as `el.style` sets them (`align-specified.ts`)
    if (!ALIGN_SPECIFIED.has(decl.prop)) return [decl];
    const specified = specifiedValue(decl.prop, value);
    if (specified === null) return [];
    if (specified === undefined) return [decl];
    const longhands = expandShorthand(decl.prop, specified);
    return longhands
      ? longhands.map(([prop, v]) => ({
          prop,
          value: v,
          important: decl.important,
        }))
      : [{ ...decl, value: specified }];
  });
  // and of those, only a longhand's last declaration stands, as a block
  // that parses one again keeps it (CSSOM 6.7, "set a CSS declaration")
  const all = lastWhere(out, (d) => d.prop === 'all');
  if (all >= 0) {
    // `all` sets every property it covers (CSS Cascade 4, 3.1), so what
    // was declared of them before it, an earlier `all` among them, is
    // gone from the block
    const kept = out.filter((d, i) => i >= all || !coveredByAll(d.prop));
    out.length = 0;
    out.push(...kept);
  }
  // a property declared twice is the block's once, by its last
  // declaration, but that a normal one after an important one is dropped,
  // as Blink and Gecko parse a block: `color: green; color: var(--x)` is
  // `color: var(--x)`
  const stands = new Map<string, number>();
  for (let i = 0; i < out.length; i += 1) {
    const was = stands.get(out[i].prop);
    if (was !== undefined && out[was].important && !out[i].important) {
      continue;
    }
    stands.set(out[i].prop, i);
  }
  const once =
    stands.size === out.length
      ? out
      : out.filter((d, i) => stands.get(d.prop) === i);
  return supersededBackgrounds(once);
}

/** A block's declarations with what a later one of `background` takes the
 *  place of left out: a shorthand kept as written — one with a `var()` in
 *  it, which no longhand says yet — gives way to a longhand after it, and
 *  a longhand to such a shorthand after it, as one property's declarations
 *  do (`collapseBackgrounds` writes the longhands back as the shorthand). */
function supersededBackgrounds<D extends { prop: string; important: boolean }>(
  decls: D[],
): D[] {
  const longhand = (prop: string) =>
    (BACKGROUND_LONGHANDS as readonly string[]).includes(prop);
  if (!decls.some((d) => d.prop === 'background')) return decls;
  const covers = (d: D) => d.prop === 'background' || longhand(d.prop);
  return decls.filter((d, i) => {
    if (!covers(d)) return true;
    for (let j = i + 1; j < decls.length; j += 1) {
      const later = decls[j];
      if (
        !covers(later) ||
        (later.prop !== 'background') === (d.prop !== 'background')
      ) {
        continue;
      }
      if (d.important && !later.important) continue;
      return false;
    }
    return true;
  });
}

const CSS_WIDE_VALUE =
  /^\s*(?:inherit|initial|unset|revert|revert-layer|revert-rule)\s*$/i;

/** The legacy name aliases of the UI properties (CSS UI 4, 7.2.2): the
 *  `-webkit-` name every engine reads `appearance` under, which a block
 *  keeps as `appearance` and reads back under both. */
const UI_LEGACY_NAMES: Readonly<Record<string, string>> = Object.assign(
  Object.create(null),
  { '-webkit-appearance': 'appearance' },
);

/** A property's standard name for a legacy one, or undefined. */
function legacyAlias(name: string): string | undefined {
  return (
    FONT_LEGACY_NAMES[name] ?? ALIGN_LEGACY_NAMES[name] ?? UI_LEGACY_NAMES[name]
  );
}

/** A declaration under the name a block keeps it by, a legacy name's
 *  (`font-stretch`, `-webkit-flex`, `grid-gap`, `-webkit-appearance`) its
 *  standard one's. */
function legacyNamed<D extends { prop: string }>(d: D): D {
  const name = legacyAlias(d.prop);
  return name ? { ...d, prop: name } : d;
}

/** A property's name as a block keeps it. */
function blockName(name: string): string {
  return legacyAlias(name.toLowerCase()) ?? name;
}

/** The index of the last declaration that `pick` takes, -1 for none. */
function lastWhere<T>(list: readonly T[], pick: (d: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i -= 1) if (pick(list[i])) return i;
  return -1;
}

/** Whether `all` sets a property: every one but `direction`,
 *  `unicode-bidi` and the custom properties (CSS Cascade 4, 3.1), `all`
 *  itself standing for what it set. */
function coveredByAll(prop: string): boolean {
  return (
    prop !== 'direction' && prop !== 'unicode-bidi' && !prop.startsWith('--')
  );
}

/** A block's declaration of a property as it stands: its own last one, or
 *  the `all` after it that sets it. For `all` itself, its last one where
 *  no property it sets is declared after it. */
function standingDeclaration(
  decls: readonly { prop: string; value: string; important: boolean }[],
  name: string,
): { prop: string; value: string; important: boolean } | undefined {
  const at = lastWhere(decls, (d) => d.prop === 'all');
  if (name === 'all') {
    if (at < 0) return undefined;
    // one declared after it as `all` declares it still says the same
    const all = decls[at];
    return decls
      .slice(at + 1)
      .some(
        (d) =>
          coveredByAll(d.prop) &&
          (d.value !== all.value || d.important !== all.important),
      )
      ? undefined
      : all;
  }
  const own = lastWhere(decls, (d) => d.prop === name);
  if (own > at || !coveredByAll(name)) return own >= 0 ? decls[own] : undefined;
  return at >= 0 && coveredByAll(name) ? decls[at] : undefined;
}

/** The longhands of the alignment, gap and flex shorthands. */
const ALIGN_LONGHAND = new Set(Object.values(ALIGN_SHORTHANDS).flat());

/** A block's declarations with the alignment, gap and flex shorthands
 *  said where the block has all of a shorthand's longhands, each as
 *  important as the rest, and their value makes one (CSSOM 6.7.2,
 *  "serialize a CSS declaration block"). */
function withAlignShorthands(
  decls: { prop: string; value: string; important: boolean }[],
  stored = false,
): { prop: string; value: string; important: boolean }[] {
  if (!decls.some((d) => ALIGN_LONGHAND.has(d.prop))) return decls;
  const out: { prop: string; value: string; important: boolean }[] = [];
  const said = new Set<string>();
  for (const d of decls) {
    if (said.has(d.prop)) continue;
    // the text a block keeps, which the cascade reads, says only a box's
    // sides as their shorthand: an alignment shorthand would drop both its
    // halves where the cascade refuses one, as Chromium's refuses
    // `align-content: last baseline`. Of the shorthands a longhand is in,
    // the one with the most longhands is tried first, and the next where
    // its value makes none: `grid`, then `grid-template` (CSSOM 6.7.2)
    const shorthands = Object.keys(stored ? BOX_SHORTHANDS : ALIGN_SHORTHANDS)
      .filter((s) => ALIGN_SHORTHANDS[s].includes(d.prop))
      .sort((a, b) => ALIGN_SHORTHANDS[b].length - ALIGN_SHORTHANDS[a].length);
    const composed = shorthands.find((shorthand) => {
      const names = ALIGN_SHORTHANDS[shorthand];
      const parts = names.map((n) => decls.find((e) => e.prop === n));
      if (!parts.every((p) => p && p.important === d.important)) return false;
      const value = composeShorthand(
        shorthand,
        (n) => decls.find((e) => e.prop === n)?.value ?? null,
      );
      if (!value) return false;
      out.push({ prop: shorthand, value, important: d.important });
      for (const n of names) said.add(n);
      return true;
    });
    if (composed) continue;
    out.push(d);
  }
  return out;
}

/** A number of a value as CSS serializes it: a fraction with a leading
 *  0, no `+`, no zero after the point, and no negative 0. */
const NUMBER =
  /(^|[\s,(/*+-])([+-]?)(\d*)(?:\.(\d+))?(?![\d.])(?=%|[a-z]|[\s,)/*]|$)/gi;

/**
 * A declaration's value as CSSOM serializes a specified value that is kept
 * as written (CSSOM 6.7.2): its numbers canonical, `.5em` as `0.5em` and
 * `-0` as `0`, its strings in double quotes and a `url()`'s argument a
 * string. A value with a `var()` is kept as written, as a browser keeps
 * one, since what it substitutes is no value yet.
 */
function tidyValue(value: string): string {
  if (!/[.+'(]|-0/.test(value)) return value;
  if (/\b(?:var|env|attr|random-item)\(/i.test(value)) return value;
  let out = '';
  let i = 0;
  let plain = '';
  // the string just read is a `url(`'s argument
  let urlString = false;
  const flush = (): void => {
    out += plain.replace(
      NUMBER,
      (all, before: string, sign: string, whole: string, frac?: string) => {
        if (!whole && !frac) return all;
        const fraction = (frac ?? '').replace(/0+$/, '');
        const int = whole.replace(/^0+(?=\d)/, '') || '0';
        const zero = int === '0' && !fraction;
        const text = fraction ? `${int}.${fraction}` : int;
        return `${before}${sign === '-' && !zero ? '-' : ''}${text}`;
      },
    );
    plain = '';
  };
  while (i < value.length) {
    const c = value[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      let text = '';
      while (j < value.length && value[j] !== c) {
        if (value[j] === '\\' && j + 1 < value.length) {
          text += value[j] + value[j + 1];
          j += 2;
          continue;
        }
        text += value[j];
        j += 1;
      }
      flush();
      // the quote it had need not be escaped, and the double quote does
      const inner =
        c === "'"
          ? text.replace(/\\'/g, "'").replace(/(^|[^\\])"/g, '$1\\"')
          : text;
      out += `"${inner}"`;
      i = j + 1;
      if (urlString) {
        urlString = false;
        let k = i;
        while (k < value.length && /\s/.test(value[k])) k += 1;
        if (value[k] === ')') i = k;
      }
      continue;
    }
    const url = /^url\(\s*([^"'()\s]*)\s*\)/i.exec(value.slice(i));
    if (url && !/[\w-]/.test(value[i - 1] ?? '')) {
      flush();
      out += `url("${url[1].replace(/["\\]/g, '\\$&')}")`;
      i += url[0].length;
      continue;
    }
    // a `url(` with a string in it is a function and the string its
    // argument, which the white space around is no part of (CSS Syntax 3,
    // 4.3.6): `url( "foo" )` is `url("foo")`
    const quoted = /^url\(\s*(["'])/i.exec(value.slice(i));
    if (quoted && !/[\w-]/.test(value[i - 1] ?? '')) {
      flush();
      out += 'url(';
      i += quoted[0].length - 1;
      urlString = true;
      continue;
    }
    plain += c;
    i += 1;
  }
  flush();
  return out;
}

/** What a block declares a property as, as `getPropertyValue` reads it: a
 *  shorthand it keeps as its longhands composed from them. */
function declarationValue(
  block: string | null | undefined,
  name: string,
): string {
  name = blockName(name);
  const decls = declarationsIn(block);
  const found = standingDeclaration(decls, name);
  // a longhand a system font set says nothing of itself (CSS Fonts 4, 2.8)
  if (found) return isSystemFontValue(found.value) ? '' : found.value;
  if (name === 'all') return '';
  const composed = composeShorthand(
    name,
    (longhand) => standingDeclaration(decls, longhand)?.value ?? null,
  );
  return composed ?? '';
}

/** `getPropertyPriority`: 'important' where the block's last declaration
 *  of the property is, '' otherwise. */
function declarationPriority(
  block: string | null | undefined,
  name: string,
): string {
  const found = standingDeclaration(declarationsIn(block), blockName(name));
  return found?.important ? 'important' : '';
}

/** A `@font-face` block's descriptors (`font-face-descriptors.ts`): each
 *  in the form it reads back, under the name it is kept by, what is none
 *  of its grammar dropped and the last of each name standing. A
 *  descriptor takes no `!important`, which drops it. */
function faceDeclarations(
  block: string | null | undefined,
): { prop: string; value: string; important: boolean }[] {
  const out = new Map<
    string,
    { prop: string; value: string; important: boolean }
  >();
  // read as written: a descriptor's grammar is its own, and no property's
  // (`declarationsIn` holds each to its property's)
  for (const d of block ? parseDeclarations(block) : []) {
    if (d.important) continue;
    const prop = faceDescriptorName(d.prop);
    const value = faceDescriptor(prop, d.value);
    if (value === null) continue;
    out.delete(prop);
    out.set(prop, { prop, value: value ?? d.value, important: false });
  }
  return [...out.values()];
}

/** `getPropertyValue` of a `@font-face`'s descriptor. */
function faceDeclarationValue(
  block: string | null | undefined,
  name: string,
): string {
  const prop = faceDescriptorName(name);
  return faceDeclarations(block).find((d) => d.prop === prop)?.value ?? '';
}

/** A `@font-face` block with a descriptor set, or null where the value is
 *  none of its grammar; an empty one removes it. */
function withFaceDescriptor(
  block: string | null | undefined,
  name: string,
  value: string,
): string | null {
  const prop = faceDescriptorName(name);
  const raw = value.trim();
  const said = raw ? faceDescriptor(prop, raw) : '';
  if (said === null) return null;
  const decls = faceDeclarations(block);
  const at = decls.findIndex((d) => d.prop === prop);
  const kept = decls.filter((d) => d.prop !== prop);
  if (raw) {
    kept.splice(at < 0 ? kept.length : at, 0, {
      prop,
      value: said ?? raw,
      important: false,
    });
  }
  return serializeDeclarations(kept);
}

/** The page sizes `size` names (CSS Paged Media 3, 7.2.1). */
const PAGE_SIZES = new Set([
  'a5',
  'a4',
  'a3',
  'b5',
  'b4',
  'jis-b5',
  'jis-b4',
  'letter',
  'legal',
  'ledger',
]);

/** A length an `@page`'s `size` takes: no percentage, and none below 0. */
const PAGE_LENGTH =
  /^(?:0|\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px|cm|mm|q|in|pt|pc|em|rem|ex|rex|ch|rch|ic|ric|cap|rcap|lh|rlh|vw|vh|vi|vb|vmin|vmax))$/i;

/**
 * An `@page` descriptor's value as it serializes, or null where its grammar
 * does not take it (CSS Paged Media 3, 7.2 and 8.2): `size` is `auto`, one
 * or two lengths, or a page size and an orientation in either order, the
 * size first and `portrait`, which it is anyway, left out; and
 * `page-orientation` one of its three keywords. Neither takes a keyword
 * every property does.
 */
function pageDescriptor(name: string, value: string): string | null {
  const words = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (name === 'page-orientation') {
    return words.length === 1 &&
      /^(?:upright|rotate-left|rotate-right)$/.test(words[0])
      ? words[0]
      : null;
  }
  if (!words.length || words.length > 2) return null;
  if (words.length === 1 && words[0] === 'auto') return 'auto';
  if (words.every((w) => PAGE_LENGTH.test(w))) return words.join(' ');
  const sizes = words.filter((w) => PAGE_SIZES.has(w));
  const turns = words.filter((w) => w === 'portrait' || w === 'landscape');
  if (sizes.length + turns.length !== words.length) return null;
  if (sizes.length > 1 || turns.length > 1) return null;
  if (!sizes.length) return turns[0];
  return turns[0] === 'landscape' ? `${sizes[0]} landscape` : sizes[0];
}

/** The properties an `@page` rule declares beside its descriptors: those
 *  of the page context (CSS Paged Media 3, 8), its margins, its box's
 *  padding, border and background, and the text it is drawn in. */
const PAGE_CONTEXT =
  /^(?:margin(?:-.+)?|padding(?:-.+)?|border(?!-(?:collapse|spacing)$)(?:-.+)?|background(?:-.+)?|outline(?:-.+)?|box-shadow|color|font(?:-.+)?|line-height|direction|counter-(?:increment|reset|set)|quotes|visibility)$/;

/** An `@page` block's declarations, in order: its descriptors by their
 *  grammars (`pageDescriptor`), and the properties of the page context as
 *  any block takes them, a shorthand as its longhands; what is none of
 *  either dropped, and the last of each name standing. */
function pageDeclarations(
  block: string | null | undefined,
): { prop: string; value: string; important: boolean }[] {
  const out: { prop: string; value: string; important: boolean }[] = [];
  const put = (d: { prop: string; value: string; important: boolean }) => {
    const at = out.findIndex((x) => x.prop === d.prop);
    if (at >= 0) out.splice(at, 1);
    out.push(d);
  };
  for (const d of block ? parseDeclarations(block) : []) {
    const prop = d.prop.toLowerCase();
    if (prop === 'size' || prop === 'page-orientation') {
      const value = pageDescriptor(prop, d.value);
      if (value !== null) put({ prop, value, important: d.important });
      continue;
    }
    if (!PAGE_CONTEXT.test(prop)) continue;
    const one = `${prop}: ${d.value}${d.important ? ' !important' : ''}`;
    for (const x of declarationsIn(one)) put(x);
  }
  return out;
}

/** `getPropertyValue` of an `@page` block: a shorthand composed from the
 *  longhands it keeps. */
function pageDeclarationValue(
  block: string | null | undefined,
  name: string,
): string {
  const prop = name.toLowerCase();
  const decls = pageDeclarations(block);
  const found = decls.find((d) => d.prop === prop);
  if (found) return found.value;
  return (
    composeShorthand(
      prop,
      (longhand) => decls.find((d) => d.prop === longhand)?.value ?? null,
    ) ?? ''
  );
}

/** An `@page` block with a descriptor or a property set as `setProperty`
 *  sets it, or null where it does not take the value; an empty value
 *  removes it. A shorthand sets its longhands, where it declared them. */
function withPageDeclaration(
  block: string | null | undefined,
  name: string,
  value: string,
  priority: Primitive,
): string | null {
  const prop = name.toLowerCase();
  const raw = value.trim();
  const important = priority === 'important';
  let set: { prop: string; value: string; important: boolean }[];
  let names: Set<string>;
  if (prop === 'size' || prop === 'page-orientation') {
    names = new Set([prop]);
    const said = raw ? pageDescriptor(prop, raw) : '';
    if (said === null) return null;
    set = said ? [{ prop, value: said, important }] : [];
  } else {
    if (!PAGE_CONTEXT.test(prop)) return null;
    // as a block of it alone takes it
    const alone = withDeclaration('', prop, value, priority);
    if (alone === null) return null;
    set = declarationsIn(alone);
    names = new Set([
      prop,
      ...(expandShorthand(prop, 'none') ?? []).map(([n]) => n),
    ]);
  }
  const decls = pageDeclarations(block);
  const at = decls.findIndex((d) => names.has(d.prop));
  const kept = decls.filter((d) => !names.has(d.prop));
  kept.splice(at < 0 ? kept.length : at, 0, ...set);
  return serializeDeclarations(kept);
}

/** The properties a block declares, in order, joined by commas. */
function declarationNames(block: string | null | undefined): string {
  return declarationsIn(block)
    .map((d) => d.prop)
    .join(',');
}

/** A block as CSSOM serializes it (`serializeDeclarations`). */
function declarationText(block: string | null | undefined): string {
  return serializeDeclarations(withAlignShorthands(declarationsIn(block)));
}

/**
 * A block with a property set as `setProperty` sets it (CSSOM 6.7), and
 * serialized: a value the property does not take leaves the block as it
 * was, which is null; one it does is kept in its canonical form, and a
 * shorthand it expands as its longhands. What the block declared of it is
 * replaced where it stood, as CSSOM's "set a CSS declaration" has it, and
 * a property it did not declare goes at the end. An empty value removes
 * the property.
 */
/** The names a style has beside its computed longhands: its shorthands,
 *  the properties kept as declared, SVG's and `marker`, and every other a
 *  browser knows, drawn here or not (`BROWSER_PROPERTIES`). */
const STYLE_NAMES_BESIDE: readonly string[] = [
  ...SHORTHAND_NAMES,
  ...BROWSER_PROPERTIES,
  ...declaredProperties(),
  ...Object.keys(SVG_PROPERTIES),
  'marker',
];

/** Every name a style has an attribute for: a computed style's, worked
 *  out from an initial style, since which names it has does not turn on an
 *  element and a layout to find them out would be the page's to wait for,
 *  and what it leaves out. */
let STYLE_NAMES: string[] | null = null;
let STYLE_NAME_SET: Set<string> | null = null;
function styleNames(): string[] {
  return (STYLE_NAMES ??= [
    ...Object.keys(cssomStyle(probedStyle(), 1, null)),
    ...STYLE_NAMES_BESIDE,
  ]);
}
function styleNameSet(): Set<string> {
  return (STYLE_NAME_SET ??= new Set(styleNames()));
}

function withDeclaration(
  block: string | null | undefined,
  name: string,
  value: string,
  priority: Primitive,
): string | null {
  name = blockName(name);
  const raw = closeBrackets(value);
  const specified = raw && specifiedValue(name, raw);
  if (specified === null) return null;
  // and where no grammar is read, what the cascade makes of it
  if (raw && specified === undefined && declarationTaken(name, raw) === false) {
    return null;
  }
  const longhands = raw && specified ? expandShorthand(name, specified) : null;
  const names = new Set([
    name,
    ...(expandShorthand(name, 'none') ?? []).map(([n]) => n),
  ]);
  const decls = declarationsIn(block);
  // `all` set or removed sets or removes every property it covers, and
  // what it sets goes after what stays (CSSOM 6.7.2)
  const takes = (prop: string): boolean =>
    names.has(prop) || (name === 'all' && coveredByAll(prop));
  const at = name === 'all' ? -1 : decls.findIndex((x) => takes(x.prop));
  const kept = decls.filter((x) => !takes(x.prop));
  const important = priority === 'important';
  const set = longhands
    ? longhands.map(([prop, v]) => ({ prop, value: v, important }))
    : raw
      ? [{ prop: name, value: specified || raw, important }]
      : [];
  kept.splice(at < 0 ? kept.length : at, 0, ...set);
  return serializeDeclarations(kept);
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** The input types that are text fields, whose caret is in their text. */
const CARET_FIELD_TYPES = new Set([
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number',
]);

/** SVG's text content elements, whose caret is in the text they draw. */
const SVG_TEXT_CONTENT = new Set(['text', 'tspan', 'textPath', 'textpath']);

/** What an `IntersectionObserver` measures for an element: the element, or
 *  for what is inside an inline `<svg>`, the outermost `<svg>`, whose box
 *  is the one the document has. */
function svgStandIn(el: Element): Element {
  if (namespaceOf(el) !== SVG_NAMESPACE) return el;
  let outer: Element | null = null;
  for (let at = el.parent; at instanceof Element; at = at.parent) {
    if (tagOf(at) === 'svg' && namespaceOf(at) === SVG_NAMESPACE) outer = at;
  }
  return outer ?? el;
}

/** Where two rectangles meet, an edge that only touches counting, or null
 *  where they do not (Intersection Observer, 3.2.8). */
function meet(a: Rect | null, b: Rect): Rect | null {
  if (!a) return null;
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return x0 <= x1 && y0 <= y1
    ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    : null;
}

/** An observer's margin as it serializes — four lengths, `px` or `%`,
 *  which the facade checked — or null where it grows nothing. */
function marginLengths(text: string): MarginLength[] | null {
  const lengths = text
    .split(' ')
    .filter(Boolean)
    .map((part) => ({
      value: parseFloat(part) || 0,
      percent: part.endsWith('%'),
    }));
  return lengths.length === 4 && lengths.some((m) => m.value !== 0)
    ? lengths
    : null;
}

/** A node's shadow-including root (DOM 4.2.2): the root of its tree, and
 *  of its shadow host's tree where that is a shadow root. */
function shadowIncludingRoot(node: AnyNode): AnyNode {
  let at = node;
  for (;;) {
    while (at.parent) at = at.parent;
    if (!(at instanceof ShadowRoot)) return at;
    at = at.host;
  }
}

export { trustworthy };

/** Whether a URL is one Mixed Content holds back from a secure document:
 *  `http:` or `ws:` to a host that is not this machine's. */
function insecureUrl(url: string): boolean {
  return /^(http|ws):/i.test(url) && !trustworthy(url);
}

/** What a frame's document is to Fetch (Fetch, "request destination"): the
 *  element that holds it. */
function frameDestination(frame: Element): string {
  const tag = tagOf(frame);
  return tag === 'frame' || tag === 'object' || tag === 'embed'
    ? tag
    : 'iframe';
}

/** A URL's origin, or '' where it is none. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/** The elements whose content HTML's parser reads as text, whatever it
 *  holds (HTML 13.4, the fragment case): `<noscript>` among them where
 *  scripts run, as they do in a document this host serves. */
const RAW_TEXT = new Set([
  'script',
  'style',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'plaintext',
]);

/**
 * A sheet's text as CSSOM's list of rules, each its text (CSS Syntax 3,
 * "consume a list of rules", as far as where each ends): at the `}` that
 * closes a block at the top level, or the `;` that ends an at-rule with
 * none, past comments, strings and escapes. A rule is trimmed and the
 * comments before it left out; `<!--` and `-->` are not rules, and
 * neither is what a `;` ends that is no at-rule, which CSS drops.
 */
export function cssRulesOf(
  css: string,
  /** Told of what was no rule and dropped, which `insertRule`, handed one
   *  rule and nothing else, refuses (CSSOM 1, "parse a CSS rule"). */
  dropped?: { any: boolean },
): string[] {
  css = cssInput(css);
  const out: string[] = [];
  const n = css.length;
  // the closing bracket of each block open, innermost last
  const open: string[] = [];
  // what the text ends inside, past its brackets: a string or a comment
  let inside = '';
  let start = 0;
  const end = (at: number, statement: boolean): void => {
    // `<!--` and `-->` where a rule would start are nothing (CSS Syntax 3,
    // "consume a stylesheet's contents"): an ident after `-->` is the
    // rule's, which an ident that took the `-->` in would not leave it
    const rule = css
      .slice(start, at)
      .trim()
      .replace(/^(?:(?:<!--|-->)\s*)+/, '');
    start = at;
    if (!rule) return;
    if (statement && !rule.startsWith('@')) {
      if (dropped) dropped.any = true;
      return;
    }
    out.push(rule);
  };
  for (let i = 0; i < n; i++) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      if (close < 0) inside = '*/';
      const after = close < 0 ? n : close + 2;
      // a comment before a rule is not the rule's
      if (!css.slice(start, i).trim()) start = after;
      i = after - 1;
    } else if (ch === '"' || ch === "'") {
      // a newline ends a string that has not ended, and a form feed is one
      i += 1;
      while (
        i < n &&
        css[i] !== ch &&
        css[i] !== '\n' &&
        css[i] !== '\r' &&
        css[i] !== '\f'
      ) {
        i += css[i] === '\\' ? 2 : 1;
      }
      if (i >= n) inside = ch;
    } else if (ch === '\\') {
      i += 1;
    } else if (ch === '{' || ch === '(' || ch === '[') {
      open.push(ch === '{' ? '}' : ch === '(' ? ')' : ']');
    } else if (ch === '}' || ch === ')' || ch === ']') {
      // a closing bracket of another kind inside is only a token, and so is
      // a `}` that closes no block: at the top of a sheet it is the next
      // rule's prelude (CSS Syntax 3, "consume an at-rule" and "consume a
      // qualified rule" when not nested), so `@scope }{}` is one rule, whose
      // prelude is none, and `} b {}` drops `b`
      if (open[open.length - 1] !== ch) continue;
      open.pop();
      if (!open.length && ch === '}') end(i + 1, false);
    } else if (ch === ';' && !open.length) {
      end(i + 1, true);
    }
  }
  // What the text ends inside is closed there, as CSS's tokenizer closes it
  // (CSS Syntax 3, 5.4.9), and the rule says so in its text: rules are
  // written back beside each other (`_writeSheets`), where what one left
  // open would hold the rest. Grafana's global styles set `content: "\f0d7"`
  // in a JavaScript string, a form feed and so a broken string, one rule of
  // 578 that each go in by `insertRule`: the 246 after it were lost in it,
  // `.grafana-app` among them, and no dashboard had a height.
  const before = out.length;
  end(n, false);
  if (out.length > before) {
    let rule = out.pop() as string;
    const atRule = rule[0] === '@';
    // what has no block by then is no rule, but for an at-rule
    if (!atRule && !open.includes('}')) {
      if (dropped) dropped.any = true;
      return out;
    }
    // an escape at the end of the text is nothing in a string, and U+FFFD
    // anywhere else (CSS Syntax 3, 4.3.7): `--foo: foo\` is `foo\uFFFD`,
    // where the brace closing the rule after it was what it escaped
    // (asked of the text, since the rule is trimmed: `foo\ ` escapes a space)
    if (inside !== '*/' && /(?<!\\)(?:\\\\)*\\$/.test(css)) {
      rule = rule.slice(0, -1) + (inside ? '' : '\uFFFD');
    } else if (/(?<!\\)(?:\\\\)*\\$/.test(rule)) {
      // the white space it escaped, which the trim took
      rule += ' ';
    }
    rule += inside + open.reverse().join('');
    out.push(atRule && !rule.endsWith('}') ? `${rule};` : rule);
  }
  return out;
}

/** Whether a selector has a hash that starts as no identifier does, outside
 *  its strings and attribute selectors: `#123` and `#-1a` are hash tokens
 *  of the unrestricted type, which no ID selector is (CSS Syntax 3, 4.3.1;
 *  Selectors 4, 18), so a query of one throws, as css-select did not. The
 *  cascade's parser refuses one already. WPT's escaped-eof. */
function numericHash(selector: string): boolean {
  if (!selector.includes('#')) return false;
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") {
      i += 1;
      while (i < selector.length && selector[i] !== c) {
        i += selector[i] === '\\' ? 2 : 1;
      }
    } else if (c === '[') {
      // to the bracket's end, past its strings
      i += 1;
      while (i < selector.length && selector[i] !== ']') {
        const q = selector[i];
        if (q === '\\') i += 2;
        else if (q === '"' || q === "'") {
          i += 1;
          while (i < selector.length && selector[i] !== q) {
            i += selector[i] === '\\' ? 2 : 1;
          }
          i += 1;
        } else i += 1;
      }
    } else if (c === '#' && /^-?\d/.test(selector.slice(i + 1, i + 3))) {
      return true;
    }
  }
  return false;
}

/**
 * What `serialize` writes of `node`, each element in it with an `is` value
 * and no `is` attribute written with one first (HTML 13.3, "serializing
 * HTML fragments"). The serializer reads attributes alone, so the attribute
 * is put first for the call and taken off after; a page that gave no
 * element an `is` value pays a boolean.
 */
function withIsWritten(node: AnyNode, serialize: () => string): string {
  if (!anyIsValues()) return serialize();
  const lent: [Element, Record<string, string>][] = [];
  const stack: AnyNode[] = [node];
  while (stack.length) {
    const at = stack.pop()!;
    if (at instanceof Element) {
      const is = givenIsValue(at);
      if (is !== undefined && at.attribs.is === undefined) {
        lent.push([at, at.attribs]);
        at.attribs = { is, ...at.attribs };
      }
    }
    const kids = (at as { children?: AnyNode[] }).children;
    if (kids) for (const kid of kids) stack.push(kid);
  }
  try {
    return serialize();
  } finally {
    for (const [el, attribs] of lent) el.attribs = attribs;
  }
}

/**
 * A copy of what a node holds, each shadow tree in it that `getHTML()`
 * writes put first in its host as the `<template shadowrootmode>` that
 * would make it again (HTML 8.5.2, "serializing HTML fragments"): one that
 * is serializable where `serializable`, and one `listed` either way.
 */
function withShadowTemplates(
  node: ParentNode,
  serializable: boolean,
  listed: ReadonlySet<AnyNode>,
  /** The shadow roots whose custom element registry is not their host
   *  document's, which the page's realm knows: written with
   *  `shadowrootcustomelementregistry`. */
  ownRegistry: ReadonlySet<AnyNode>,
): ParentNode {
  const shadowOf = (el: Element): ChildNode | null => {
    const root = shadowRootOf(el);
    if (!root || !((serializable && root.serializable) || listed.has(root))) {
      return null;
    }
    const attribs: Record<string, string> = { shadowrootmode: root.mode };
    if (root.delegatesFocus) attribs.shadowrootdelegatesfocus = '';
    if (root.serializable) attribs.shadowrootserializable = '';
    if (root.clonable) attribs.shadowrootclonable = '';
    if (root.slotAssignment === 'manual') {
      attribs.shadowrootslotassignment = 'manual';
    }
    if (ownRegistry.has(root)) attribs.shadowrootcustomelementregistry = '';
    return new Element('template', attribs, root.children.map(copy));
  };
  const copy = (child: ChildNode): ChildNode => {
    if (!(child instanceof Element)) return child.cloneNode(false) as ChildNode;
    const kids = child.children.map(copy);
    const shadow = shadowOf(child);
    return new Element(
      child.name,
      { ...child.attribs },
      shadow ? [shadow, ...kids] : kids,
    );
  };
  const kids = node.children.map(copy);
  const shadow = node instanceof Element ? shadowOf(node) : null;
  return new Document(shadow ? [shadow, ...kids] : kids);
}

/** A `<style>`'s rules as CSSOM has them (`sheetRules`), and which edit of
 *  them this is, so the page asks for them again only when they change. */
interface SheetState {
  rules: string[];
  version: number;
  /** For a `<link>`'s: the text the document parsed for it, which the
   *  rules are read from again when it changes and the page has edited
   *  none of them. */
  from?: string;
  edited?: boolean;
}

/** Counts the hosts made, each a token its storage changes carry, so
 *  that the document that made one does not hear it. */
let hostTokens = 0;

/** A change as an observer is handed it (DOM 4.3.4), by node. */
interface Mutation {
  type: 'attributes' | 'childList' | 'characterData';
  target: AnyNode;
  added: readonly AnyNode[];
  removed: readonly AnyNode[];
  previous: AnyNode | null;
  next: AnyNode | null;
  attributeName: string | null;
  oldValue: string | null;
}

/** What `observe()` asked to see (DOM 4.3.1), its defaults filled in. */
interface ObserveOptions {
  childList: boolean;
  attributes: boolean;
  characterData: boolean;
  subtree: boolean;
  attributeOldValue: boolean;
  characterDataOldValue: boolean;
  attributeFilter: string[] | null;
}

/** A page's `MutationObserver`, as the host keeps it. */
interface Observer {
  on: Map<AnyNode, ObserveOptions>;
  queue: Mutation[];
}

/** How many changes a task may make before `<Html>` is told to restyle
 *  everything rather than what they reach. */
const CHANGES_TOLD = 4000;

/**
 * A page's selector with each `:host()` and `:host-context()` made a bare
 * `:host`, which matches nothing in a query, as a featureless host matches
 * nothing a query is asked of. css-what reads their argument as a selector
 * list, and css-select then looks them up among its own functions alone and
 * throws, where `:not(:host(.a))` is a selector that matches every element
 * (CSS Scoping 1, 3.2.1). Validity is the sheet's parser's (`selectorList`),
 * asked before.
 */
function withoutHostArguments(selector: string): string {
  if (!/:host(?:-context)?\(/i.test(selector)) return selector;
  let out = '';
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (quote) {
      if (c === '\\') {
        out += selector.slice(i, i + 2);
        i += 1;
        continue;
      }
      if (c === quote) quote = '';
      out += c;
      continue;
    }
    if (c === '\\') {
      out += selector.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    const host = /^:host(?:-context)?\(/i.exec(selector.slice(i));
    if (c === ':' && host && !/[\w-]/.test(selector[i - 1] ?? '')) {
      let depth = 0;
      let j = i + host[0].length - 1;
      let inner = '';
      for (; j < selector.length; j += 1) {
        const d = selector[j];
        if (inner) {
          if (d === '\\') j += 1;
          else if (d === inner) inner = '';
        } else if (d === '"' || d === "'") inner = d;
        else if (d === '\\') j += 1;
        else if (d === '(') depth += 1;
        else if (d === ')' && --depth === 0) break;
      }
      out += ':host';
      i = j;
      continue;
    }
    out += c;
  }
  return out;
}

/** What css-select takes and a sheet's parser refuses: a pseudo-class that
 *  takes an identifier, or a list of them, or a list of integers
 *  (`:heading()`), which css-select reads as any text; a `:has()` or a
 *  `:not()`, which forgive nothing (`:has(123)`); and a `*` after a
 *  simple selector in one compound (`.foo*`). */
const TAKES_AN_IDENT =
  /:(?:state|dir|lang|heading|has|not|host|host-context)\(|[\w)\]]\*(?!=)/i;

/** What a page's own selector can ask, beyond css-select: a function, or
 *  a string for one of css-select's aliases to take over
 *  (`CONTROL_PSEUDOS`). */
type Pseudos = Record<
  string,
  string | ((el: Element, arg?: string | null) => boolean)
>;

/** What an entry into the page answers: the engine's `call`. */
export interface Entries {
  call(entry: string, input: unknown): Primitive;
  /** Host work that makes several entries in a row, run under one watchdog
   *  (`ScriptEngine.batched`). */
  batched?(fn: () => void): void;
  /** How long the task under way may still wait on an op, in ms
   *  (`ScriptEngine.waitLeft`). */
  readonly waitLeft?: number;
  /** How long the page's tasks have taken, in ms (`ScriptEngine.busy`). */
  readonly busy?: number;
  /** Whether an entry has timed out since last asked (`ScriptEngine`): the
   *  host repairs the tree then, as termination can leave it half-moved. */
  timedOutSince?(): boolean;
  /** And whether one was stopped inside an op, where `<Html>` may have
   *  been half way through styling or laying out the document
   *  (`ScriptEngine.interruptedSince`). */
  interruptedSince?(): boolean;
  /** A worker's imported script, run in the page from inside its call
   *  (`ScriptEngine.runNested`): whether it ran, or threw what is now at
   *  `__thrown`. */
  runNested?(
    code: string,
    url: string,
    muted?: boolean,
  ): 'ran' | 'threw' | 'muted' | null;
  /** A page's classic script, run as a script of its own with the element
   *  of `script`'s id its `currentScript` (`ScriptEngine.exec`): whether
   *  it ran to its end. */
  exec?(code: string, url: string, script: number): boolean;
  /** Whether this realm's code is running (`ScriptEngine.running`): where
   *  it is not, what calls into it is another realm's. */
  readonly running?: boolean;
  /** Run now what a task owed the realms it reached, before the next task
   *  (`ScriptEngine.drainOwed`). */
  drainOwed?(): void;
  /** Whether the realm is in the back-forward cache (`ScriptEngine.frozen`). */
  readonly frozen?: boolean;
  /** A module preload's module, fetched into the realm's module map
   *  (`ScriptEngine.preloadModule`): whether it came. */
  preloadModule?(url: string, type?: ModuleType): Promise<boolean>;
}

/**
 * What the hosts of one page's documents share: the page's and each of its
 * frames', a realm and a host each (`ScriptRunner`), over one tree of
 * nodes. Everything kept by a node is here — a frame's script and the
 * page's reach the same nodes, the page through `contentDocument` — and
 * so are the changes waiting to be told, by document, since what one
 * realm changes may be drawn by another's `<Html>`. What is a realm's own
 * — its ids, its timers, its observers, its address — stays its host's.
 */
/** How long a synchronous request may hold a page, at most: the task's own
 *  limit comes first, and only a host that raised it gets this far. */
const SYNC_REQUEST_MS = 30_000;

/** The document an element is in, if any. */
function documentHolding(element: Element): Document | null {
  let node: AnyNode = element;
  while (node.parent) node = node.parent;
  return node instanceof Document ? node : null;
}

/** Whether a host is an IP address, which has no domain to relax to. */
function isAddress(host: string): boolean {
  return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
}

/** A host's public suffix: the Public Suffix List's where it has loaded
 *  (`publicSuffixNow`), else its last label, as a `CookieJar`'s default. */
function publicSuffixOf(host: string): string {
  const list = publicSuffixNow();
  return list?.(host) ?? host.slice(host.lastIndexOf('.') + 1);
}

/** Each realm's host, by its engine (`registerEntries`), and the engine
 *  whose code is running (`ScriptEngine.incumbent`, which the runner hands
 *  over, so that this module asks nothing of the engine's). */
const ENTRY_HOSTS = new WeakMap<object, DomHost>();
let incumbentEntries: () => object | null = () => null;

/** A realm's engine is its host's: the runner says so as it makes both. */
export function registerEntries(
  entries: object,
  host: DomHost,
  incumbent: () => object | null,
): void {
  ENTRY_HOSTS.set(entries, host);
  incumbentEntries = incumbent;
}

/** What a frame's `about:blank` takes of the document that navigated it
 *  there (`DomShared.blankInitiators`): that document's origin and base URL
 *  as they were, and the document its origin is had from (`_originRoot`),
 *  whose `document.domain` it shares. */
interface BlankInitiator {
  origin: string;
  base: string;
  root: Document;
}

/** The keys `DomHost.opaqueKey` hands a realm, by the opaque origin. */
const OPAQUE_KEYS = new WeakMap<object, string>();
let opaqueKeyCount = 0;

/**
 * What `document.domain` may be set to from a document whose effective
 * domain is `host` (HTML 7.1.1, "is a registrable domain suffix of or is
 * equal to"): `value` parsed as a host, where it is `host` itself, or a
 * suffix of it at a dot that is no public suffix and has one under it. An
 * IP address is neither, and a value with more in it than a host is none.
 * Null where it may not.
 */
function registrableSuffix(value: string, host: string): string | null {
  // a port, a path, a user or a space is more than a host, and a colon
  // anywhere but in an IPv6 address is a port
  if (value === '' || /[/?#@\\\s]/.test(value)) return null;
  if (value.includes(':') && !value.startsWith('[')) return null;
  let parsed: string;
  try {
    const url = new URL(`http://${value}/`);
    parsed = url.hostname;
  } catch {
    return null;
  }
  if (parsed === '' || parsed === host) return parsed || null;
  if (isAddress(parsed) || isAddress(host)) return null;
  if (!host.endsWith(`.${parsed}`)) return null;
  if (publicSuffixOf(parsed) === parsed) return null;
  if (`.${publicSuffixOf(host)}`.endsWith(`.${parsed}`)) return null;
  return parsed;
}

/** What a frame's navigation is referred from, where the frame's own
 *  document sent it there (`navigateFrame`): that document's address — null
 *  for one of an opaque origin — and its referrer policy. */
export interface FrameSource {
  url: string | null;
  policy: ReferrerPolicy;
}

/** How long the document shown in a frame in place of one that went may
 *  take to be revealed and still run its view transition, as a tab's has
 *  (`INBOUND_TIMEOUT` in `./session.ts`): Chromium's four seconds. */
const FRAME_INBOUND_MS = 4000;

/** Where a frame's navigation went that a service worker's scope holds,
 *  which stops the network's way to it (`_navigationFetch`). */
class WorkerHop {
  constructor(readonly url: string) {}
}

/** A navigation's referrer at the hop a redirect makes to `url`, worked out
 *  again from what the hop before came to (Referrer Policy, 8.3), as the
 *  network works it out at each hop it follows. */
function rereferred(
  request: FetchRequest,
  url: string,
): Pick<FetchRequest, 'referrer'> {
  if (request.referrer === undefined) return {};
  if (request.referrer === null) return { referrer: null };
  return {
    referrer: determineReferrer(
      request.referrer,
      url,
      (referrerPolicyOf(request.referrerPolicy ?? '') ||
        'strict-origin-when-cross-origin') as ReferrerPolicy,
    ),
  };
}

export class DomShared {
  /** The page's shared workers, by the origin that made each, its script
   *  and its name (HTML 10.2.6.4, "the SharedWorker constructor"): one
   *  thread its frames' realms and its popups' connect to as the page's own
   *  does (`PageWorkers.start`), where a realm's own map made each a thread
   *  of its own. */
  readonly sharedWorkers = new Map<string, SharedThread>();
  /** A frame's document that went captured its old state for a
   *  cross-document view transition (`vtOutbound`): what the document shown
   *  in the frame in its place takes as it is revealed (`vtInbound`) — the
   *  origin it was of, its snapshot containing block's size, the number the
   *  view of the new one takes its pictures by, and when. A frame has no
   *  session for it to go in, as a tab's documents have. */
  readonly frameTransitions = new WeakMap<
    Element,
    { origin: string; size: string; token: number | null; at: number }
  >();
  /** What each frame's document reads as `document.referrer`: the
   *  referrer its request was made with, or none (`_frameLoaded`). */
  readonly referrers = new WeakMap<Document, string>();
  /** A frame's `about:blank` that a navigation went to, with the origin
   *  and base URL of the document that initiated it, which the blank takes
   *  (HTML 7.4.2.2, "navigate": the initiator origin snapshot and the about
   *  base URL), whatever the document around it is. */
  readonly blankInitiators = new WeakMap<Document, BlankInitiator>();
  /** Each document's ancestor origins list (HTML 7.2.4,
   *  `location.ancestorOrigins`), made the first time it is asked for and
   *  kept: what the attributes of the frames around it say after that
   *  changes nothing of it (`DomHost.ancestorOriginsOf`). */
  readonly ancestorLists = new WeakMap<Document, string[]>();
  /** Each frame's navigable's name (HTML 7.3.1, target name), where its
   *  window set one or its `name` attribute changed: what the next document
   *  it shows is named, whichever realm runs it. Its `name` attribute until
   *  then (`DomHost.frameName`). */
  readonly frameNames = new WeakMap<Element, string>();
  readonly inert = new WeakSet<Element>();
  /** The domain `document.domain` was set to (HTML 7.5.2), by the document
   *  whose origin it is (`DomHost._originRoot`): two documents are of one
   *  origin-domain where both set the same, of one scheme, or neither set
   *  one and they are of one origin (`DomHost.sameOriginDomainWith`). */
  readonly domains = new WeakMap<Document, string>();
  /** Each document's encoding where its bytes came through here, by its
   *  name. One a host handed over is the host's to say (`charset`). */
  readonly encodings = new WeakMap<Document, string>();
  /** The type of a document a frame shows for what is no HTML or XML: an
   *  image, a media file or text, which `document.contentType` reads (HTML
   *  7.5.5, 7.5.6) where the tree is the HTML that shows it. */
  readonly mediaTypes = new WeakMap<Document, string>();
  /** The `<script>`s a page's script made, and whether each still has its
   *  `async` forced on (HTML 4.12.1, "force async"): true until a script
   *  sets `async` or adds the attribute. A script the parser made has
   *  none. */
  readonly forceAsync = new WeakMap<Element, boolean>();
  readonly frames = new WeakMap<Element, Document>();
  readonly frameOf = new WeakMap<Document, Element>();
  /** The origin a frame's next document has storage access at, from the
   *  navigation that is taking it there (Storage Access API 6.2): its
   *  document had storage access, and was sent on to its own origin by
   *  itself or a document of its site. */
  readonly storageAccessCarried = new WeakMap<Element, string>();
  readonly frameStyles = new WeakMap<
    Document,
    { key: string; cascade: Cascade; timeline: AnimationTimeline }
  >();
  readonly checkedDefaults = new WeakMap<Element, string | null>();
  readonly frameLoads = new WeakMap<Element, number>();
  readonly frameAt = new WeakMap<Element, string>();
  /** The address a frame's document came from, where `setFrameLocation`
   *  has moved its frame's `location` since (`frameAddressOf`). */
  readonly frameCameFrom = new WeakMap<Document, string>();
  readonly frameSent = new WeakMap<Element, string | null>();
  readonly written = new WeakMap<Element, ChildNode>();
  readonly sheets = new WeakMap<Element, SheetState>();
  readonly sheetsChanged = new Set<Element>();
  sheetVersion = 0;
  readonly documents = new WeakSet<Document>();
  readonly xml = XML_DOCUMENTS;
  readonly owners = new WeakMap<AnyNode, Document>();
  readonly doctypes = new WeakMap<AnyNode, [string, string, string]>();
  /** Changes made to documents nothing draws, counted (`_frameStyle`). */
  foreignChanges = 0;
  /** The `<Html>` each frame's document is drawn by, where one is: what a
   *  change to it is told to, whichever realm made it. */
  readonly drawn = new WeakMap<Document, HtmlHandle>();
  /** And the viewport each is drawn in, as a realm's seams answer one:
   *  what a point of `elementFromPoint` is of. */
  readonly drawnViewports = new WeakMap<
    Document,
    () => ReturnType<HostSeams['viewport']>
  >();
  /** The hosts of the tree whose intersection observers watch something:
   *  a paint of any realm's view may move what they measure through the
   *  frames, so each other is asked to look again (`othersPainted`). */
  readonly observing = new Set<DomHost>();
  /** The hosts whose realms have read the screen's orientation, which a
   *  turn of it is told to (`DomHost.screenTurned`). */
  readonly screenReaders = new Set<DomHost>();
  /** The hosts whose realms gave a node a scoped registry (`ceScoped`):
   *  what is connected in a document of the group, by any realm, is noted
   *  for each, since a registry of one realm is associated with a document
   *  another realm put one of its nodes in (HTML 4.13.4) — a popup's,
   *  whose shadow root a registry of its opener's was given. */
  readonly scopedHosts = new Set<DomHost>();
  /** The changes made to each drawn frame's document since its `<Html>`
   *  was last told. */
  readonly changes = new Map<Document, HtmlChange[]>();
  /** The frames that have a document, which a browser that draws frames
   *  mounts one for each of (`frames`), and who is told as that changes. */
  readonly frameList = new Set<Element>();
  readonly frameListeners = new Set<() => void>();
  /** The frames' documents that run in a realm of their own: those loaded
   *  as HTML or XML, with a script in them, where the browser draws frames.
   *  A frame's first `about:blank`, what a script writes into one and a
   *  document with no script are the page realm's, since a page reaches
   *  into them at once, before a realm could be made. */
  readonly realms = new WeakSet<Document>();
  /** The documents of `<object>`s and `<embed>`s that are shown as they
   *  stand, in a view of their own, where a drawing is otherwise shown as
   *  the picture of it (`DomHost.framed`). */
  readonly live = new WeakSet<Document>();
  /** Each document's sandboxing flags, where it has any (`./sandbox.ts`):
   *  kept here, by the document, where no realm can reach them. */
  readonly sandboxes = new WeakMap<Document, number>();
  /** Each frame's container policy attributes as its last navigation
   *  began (`_loadFrame`), until the document it brings is put in it. */
  readonly startedContainers = new WeakMap<Element, ContainerAttributes>();
  /** And each frame's document's, which its Permissions Policy is worked
   *  out from (`_policyInherited`): a page that changes `allow` after the
   *  navigation began changes nothing of the document it brought. */
  readonly containers = new WeakMap<Document, ContainerAttributes>();
  /** Each document's inherited policy (Permissions Policy 9.5), a feature
   *  at a time as it is first asked, and its declared policy (9.6). */
  readonly inheritedPolicies = new WeakMap<Document, Map<string, boolean>>();
  readonly declaredPolicies = new WeakMap<Document, PolicyDirective>();
  /** The windows that can reach each other over this tree, once one has
   *  opened another (`./popups.ts`). */
  windows: WindowGroup | null = null;
  /** A node one realm hands another (`handOver`), and that realm's origin:
   *  another origin's takes nothing. */
  handed: { node: AnyNode; host: DomHost } | null = null;
  /** The document of this tree's frames that has the focus — the focused
   *  navigable's active document (HTML 6.6.2) — once something was focused
   *  in one: an ancestor's `activeElement` is the frame on the way down to
   *  it, and `hasFocus()` holds of it and of the documents around it. Null
   *  until then, which is each top-level document's own. */
  focused: Document | null = null;
  /** The document each top-level document had the focus in last, which a
   *  window that closes gives it back to (`windowGoes`). */
  readonly lastIn = new WeakMap<Document, Document>();
  /** The host of each realm, by the document it is the realm of: where a
   *  window's events are dispatched, for a frame's document with no realm
   *  of its own the realm of the document its frame is in. */
  readonly runs = new WeakMap<Document, DomHost>();

  /** Each `<canvas>`'s pixels, whichever realm's script drew them, and who
   *  is told as they change. */
  readonly canvases = new WeakMap<Element, CanvasPixels>();
  readonly canvasListeners = new Set<
    (canvas: Element, rect?: number[] | null) => void
  >();

  /** The frames' documents changed: one came, or went on to another. */
  framesChanged(): void {
    for (const listener of [...this.frameListeners]) listener();
  }
}

/** The longest wait a runtime timer takes (2^31 - 1 ms): Node fires a
 *  longer one after 1ms. */
const LONGEST_WAIT = 2 ** 31 - 1;

/** How many of the scheduler's urgent tasks go ahead of the timers in one
 *  turn of the clock (`_runUrgent`). */
const URGENT_RUNS = 64;

/**
 * The clock a page's timers run on: every `setTimeout` and `setInterval` the
 * page's realm makes comes to the `timer` op, and the op arms it here. One
 * object, exported from this module though not from the package, so a test
 * can hold it (`test/held-clock.ts`): what a realm times with its timers,
 * DTMF's tones among them, is then the test's clock and not the loop's,
 * whose time Node reads once an iteration, so a timer armed late in a busy
 * one comes due early by the wall clock.
 */
export const timerClock = {
  now(): number {
    return performance.now();
  },
  arm(step: () => void, ms: number): unknown {
    return setTimeout(step, ms);
  },
  disarm(handle: unknown): void {
    clearTimeout(handle);
  },
};

/** The root of the tree a node is in, through a shadow root's host: a
 *  document, or what a script holds out of one. */
function treeRootOf(node: AnyNode): AnyNode {
  let at = node;
  for (;;) {
    if (at.parent) at = at.parent;
    else if (at instanceof ShadowRoot) at = at.host;
    else return at;
  }
}

/** Attributes whose write to the value they had still means something to a
 *  control's state. */
const SAME_VALUE_STATEFUL = new Set(['checked', 'value', 'selected', 'open']);

/** A string argument of an op, or '' for anything else. */
const text = (v: Primitive): string => (typeof v === 'string' ? v : '');

/** One op's handler (`DomHost._ops`): `this` is the host it runs on. */
type OpHandler = (
  this: DomHost,
  op: string,
  a: Primitive,
  b: Primitive,
  c: Primitive,
  d: Primitive,
) => Primitive;

/** The ops' table, from entries of a name or of names that share one. */
function opTable(
  entries: [string | string[], OpHandler][],
): ReadonlyMap<string, OpHandler> {
  const table = new Map<string, OpHandler>();
  for (const [names, handler] of entries) {
    for (const name of typeof names === 'string' ? [names] : names) {
      if (table.has(name)) throw new Error(`op '${name}' twice`);
      table.set(name, handler);
    }
  }
  return table;
}

/** The policy-controlled features a worker's realm can use
 *  (`[Exposed=…Worker]` and decided by a policy), which a dedicated worker
 *  takes from its owner's document. */
const WORKER_FEATURES = ['compute-pressure'];

export class DomHost {
  private _ids = new WeakMap<AnyNode, number>();
  private _nodes = new Map<number, AnyNode>();
  private _next = 2;
  /** The sheets this realm's shadow roots adopted, by their numbers
   *  (`adoptedSheet`). */
  private _adoptedSheets = new Map<number, AdoptedSheet>();
  private _timers = new Map<number, unknown>();
  /** When each timer armed now comes due, and its step, by its id: what a
   *  freeze takes off the clock (`pauseTimers`). An urgent one is a task of
   *  the page's scheduler that goes ahead of a timer's (`_runDue`). */
  private _due = new Map<
    number,
    { at: number; fire: () => void; seq: number; urgent: boolean }
  >();
  /** What each timer had left as the document was frozen, while it is. */
  private _paused: Map<number, number> | null = null;
  private _fetches = new Map<number, InstanceType<AbortControllerClass>>();
  /** The fetches of `_fetches` that are keepalive requests. */
  private _keepalive = new Set<number>();
  /** What a page's `MediaSource`s were appended (`clips.ts`), and the files
   *  the player is handed them in. */
  private readonly _clips = new VideoClips({
    plays: (type) => !!this._seams.canPlayType?.(type),
    write: writeClip,
    remove: removeClip,
    show: (element, file) => this._seams.handle.showClip?.(element, file),
  });
  /** What a page's `MediaSource`s of fragmented MP4 were appended, handed
   *  to the player as HLS over loopback (`feeds.ts`). */
  private readonly _feeds = new Feeds({
    show: (element, url, at) => {
      this._seams.handle.showClip?.(element, url, url !== null);
      // past the key frame the stream starts at, where the page is
      if (url && at)
        this._seams.handle.setMediaState(element, { currentTime: at });
    },
    serve,
    unserve,
  });
  /** A `SourceBuffer`'s id, as the page's realm knows it, to the clip or
   *  the feed that holds it. */
  private readonly _mse = new Map<number, { feed: boolean; id: number }>();
  private _mseNext = 1;
  /** A page's WebGL contexts, where the host has a GL (`gl.ts`). */
  private readonly _contexts = new PageContexts({
    webgl: () => this._seams.webgl,
    pixels: (element, width, height) => {
      let pixels = this._s.canvases.get(element);
      if (!pixels || pixels.width !== width || pixels.height !== height) {
        pixels = {
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
          version: 0,
        };
        this._s.canvases.set(element, pixels);
      }
      return pixels.data;
    },
    drawn: (element) => {
      const pixels = this._s.canvases.get(element);
      if (pixels) pixels.version += 1;
      else this._contexts.settle(element);
      for (const listener of [...this._s.canvasListeners]) listener(element);
    },
  });
  /** A page's WebGPU, where the host has an engine (`gpu.ts`). */
  private readonly _gpu = new PageGPU({
    webgpu: () => this._seams.webgpu,
    pixels: (element, width, height) => {
      let pixels = this._s.canvases.get(element);
      if (!pixels || pixels.width !== width || pixels.height !== height) {
        pixels = {
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
          version: 0,
        };
        this._s.canvases.set(element, pixels);
      }
      return pixels.data;
    },
    drawn: (element) => {
      const pixels = this._s.canvases.get(element);
      if (pixels) pixels.version += 1;
      for (const listener of [...this._s.canvasListeners]) listener(element);
    },
    element: (id) => {
      try {
        return id < 0 ? null : this._element(id);
      } catch {
        return null;
      }
    },
    tell: (entry, value) => {
      if (!this._disposed) this.entries?.call(entry, value);
    },
  });
  /** What each media element's source is being read for (`_mediaFetch`). */
  private _mediaFetches = new Map<
    Element,
    InstanceType<AbortControllerClass>
  >();
  /** The bodies being handed to the page a chunk at a time (`_pump`). */
  private _bodies = new Map<number, AsyncIterator<Uint8Array>>();
  /** The document's map of preloaded resources (HTML 4.6.7.12), of the
   *  preloads it fetches itself, `as=fetch` and `as=track`: each response,
   *  by its preload key, until a request of the same key takes it
   *  (`_takePreload`), or the document goes. */
  private _preloads = new Map<string, Promise<FetchResponse>>();
  /** What a page's request whose body is still arriving has been timed at,
   *  for its resource timing entry once the body ends. */
  private _fetchClocks = new Map<
    number,
    { clock: ResourceClock; context: Omit<ResourceContext, 'origin'> }
  >();
  /** The changes since `<Html>` was last told, as `refresh` takes them. */
  private _changes: HtmlChange[] = [];
  /** The page's `MutationObserver`s, by id in the order they were made: the
   *  nodes each watches and how, and the records queued for it. */
  private _observers = new Map<number, Observer>();
  /** The names the page's custom elements were defined under, and what has
   *  happened since the facade last asked to the elements that may be
   *  theirs (`_custom…`): null until the first definition, so a page that
   *  makes none pays nothing for it. */
  private _custom: { names: Set<string>; log: Primitive[][] } | null = null;
  /** Each node put where it is connected since the facade last asked, and
   *  its document (`'s'`): what a scoped registry's elements and roots in
   *  it associate the registry with (HTML 4.13.4, its scoped document
   *  set). Null until the page gives a node a scoped registry
   *  (`ceScoped`), so a page that never does pays nothing for it. */
  private _scoped: Primitive[][] | null = null;
  /** A node connected in `doc`, noted for each realm of the group whose
   *  scoped registries may be associated with it (`DomShared.scopedHosts`),
   *  in that realm's own ids. */
  private _noteScoped(node: AnyNode, doc: AnyNode): void {
    for (const host of this._s.scopedHosts) {
      if (host._disposed || !host._scoped) continue;
      host._scoped.push(['s', host.idOf(node), host.idOf(doc)]);
    }
  }
  /** The `<template>`s' contents (`content`), whose node document is an
   *  inert one in a browser: nothing in them is a custom element, and a
   *  copy of them none either, until it is put in the document. */
  /** The address the document is at, which `history.pushState` moves. */
  url: string;
  /** Scripts that are never run: what `innerHTML` and
   *  `insertAdjacentHTML` put in, which HTML does not run either. */
  readonly inert: WeakSet<Element>;
  /** Whether a script a page's script made has `async` forced on
   *  (`DomShared.forceAsync`). */
  private readonly _forceAsync: WeakMap<Element, boolean>;
  /** A frame's document — an `<iframe>`'s, an `<object>`'s — and the frame
   *  each document is, and the cascade its styles were last worked out
   *  with, by its sheets' texts (`_frameStyle`). */
  private readonly _frames: WeakMap<Element, Document>;
  private readonly _frameOf: WeakMap<Document, Element>;
  private readonly _frameStyles: WeakMap<
    Document,
    { key: string; cascade: Cascade; timeline: AnimationTimeline }
  >;
  /** The script the parser met that is running, whose `document.write`
   *  goes in after it (`write`), and the last node each wrote. */
  writing: Element | null = null;
  /** HTML's ignore-destructive-writes counter: above 0 while a script
   *  from a file, or a module's graph, runs, when a `document.write` with
   *  no insertion point does nothing rather than open the document. */
  ignoreWrites = 0;
  /** The boxes whose checkedness a script set (HTML's "dirty checkedness"),
   *  each with the `checked` attribute the page has given it since: its
   *  default, which is what a reset puts back and what the page reads as
   *  the attribute, where `<Html>` keeps the box's state in the attribute
   *  itself. Acid3's test 43 sets the attribute of a radio a click checked
   *  and a script unchecked, and looks to see it stay unchecked. */
  private readonly _checkedDefaults: WeakMap<Element, string | null>;
  /** Each frame's navigations, counted: a load answers only the last. */
  private readonly _frameLoads: WeakMap<Element, number>;
  /** Where each frame's document is from, which its window's `location`
   *  reads and whose origin says whether the page may read the document:
   *  `about:blank` until a load is in, and another origin's address at
   *  once, since nothing of one is loaded (`_frameDocument`). */
  private readonly _frameAt: WeakMap<Element, string>;
  /** Where a frame's window was sent (`location.replace`, `href = …`),
   *  which its `src` does not say, until its `src` changes: null for
   *  `about:blank`. */
  private readonly _frameSent: WeakMap<Element, string | null>;
  private readonly _written: WeakMap<Element, ChildNode>;
  /** The rules of each `<style>` a page asked the sheet of, and those a
   *  page changed since the last `flush` (`_writeSheets`). */
  private readonly _sheets: WeakMap<Element, SheetState>;
  private readonly _sheetsChanged: Set<Element>;
  /** The documents a page made of its own (`_documentOf`), which are
   *  documents and not fragments, though the tree has one kind of root. */
  private readonly _documents: WeakSet<Document>;
  /** The XML documents a page made (`createDocument`), by their content
   *  type: an element's name keeps its case in one. */
  private readonly _xml: WeakMap<Document, string>;
  /** A node's document where its tree does not say (DOM 4.4, "node
   *  document"): one a page made in another document, or took out of one.
   *  A node in a tree is its root's, where the root is a document; the
   *  entry nearest it up the tree says otherwise. */
  private readonly _owners: WeakMap<AnyNode, Document>;
  /** A doctype's name and its two ids. */
  private readonly _doctypes: WeakMap<AnyNode, [string, string, string]>;
  /** The live ranges (`ranges.ts`), which every change below moves. */
  private _ranges = new Ranges({
    error: (kind, message) => new DomError(kind, message),
    insert: (parent, node, before) => this._insert(parent, node, before),
    check: (parent, node, before) =>
      this._validInsert(parent, node, before, false),
    remove: (node) => this._take(node),
    replaceData: (node, offset, count, data) =>
      this._replaceData(node, offset, count, data),
    split: (node, offset) => this._splitText(node, offset),
    // a range's copies, upgraded as the op returns, in the order they were
    // made, which is tree order (DOM 4.5, "clone", which creates each
    // element as `createElement` does)
    clone: (node, deep) => {
      const clone = this._clone(node, deep);
      if (this._custom && !this._inTemplate(node)) this._customMade(clone);
      return clone;
    },
    fragment: (node) => {
      const fragment = new Document([]);
      this._owners.set(fragment, this._ownerOf(node));
      return fragment;
    },
    isFragment: (node) => this._isFragment(node),
    isDocument: (node) => this._isDocument(node),
  });
  /** The page's node iterators, which a removal moves as it moves the
   *  ranges. */
  private _iterators = new NodeIterators();
  /** Changes made to a page's own documents, counted, and the count a
   *  frame's styles were last worked out at: a selector's kept answers
   *  are good only while its tree holds still (`_frameStyle`). */
  private _foreignSeen = -1;
  /** Where timers and fetches call back into the page. */
  entries: Entries | null = null;
  /** What had the focus as the document went into the back-forward cache,
   *  until something else is told of the focus (`dispatch`). */
  private _keptFocus: Element | null = null;
  /** The document in the back-forward cache let go of, with the page it is
   *  in (`ScriptRunner._letGo`): what it holds another asked about. */
  letGo: (() => void) | null = null;
  /** Where a script with a source, or a module, that a page's script put
   *  in is handed as it goes in (`ScriptRunner.add`), so the scripts that
   *  run in order run in the order they went in (`_prepareScript`). */
  scriptConnected: ((request: ScriptRequest) => void) | null = null;
  /** Where this page's workers run, where it may start them. */
  workers: PageWorkersLike | null = null;
  /** The page this realm is the worker of, where it is one. */
  workerScope: WorkerScope | null = null;
  /** This document as a service worker's client, where the host keeps
   *  service workers (`ScriptRunner`). */
  serviceClient: ServiceClient | null = null;
  /** The frame a script last focused, which is a `WindowClient.focused`. */
  focusedFrame: Element | null = null;
  /** Where the document is in the host's session across documents, where
   *  the host keeps one (`HtmlSessionHistory`): set before the page's
   *  realm is made, which reads it as it starts. */
  arrival: SessionArrival | null = null;
  /** The frame this document is shown in, where its realm is a frame's:
   *  what a cross-document view transition in the frame is kept by
   *  (`DomShared.frameTransitions`). */
  ownFrame: Element | null = null;
  /**
   * What may scroll the document to a text directive in its URL as it
   * loads (URL Fragment Text Directives, 3.5.4), as its runner seeds it:
   * whether a user's activation is behind the navigation that brought it
   * ("text directive user activation"), the origin of the document that
   * sent it there, null for the host's own, whether its window has an
   * opener, and whether its `Document-Policy` forces it to load at its
   * top (3.8, `force-load-at-top`).
   */
  textDirective: {
    user: boolean;
    initiator: string | null;
    alone: boolean;
    atTop: boolean;
  } = { user: true, initiator: null, alone: true, atTop: false };
  /** Whether the URL the document came at had a fragment directive. */
  private readonly _hadDirective: boolean;
  private _disposed = false;
  /** The document is being left: nothing its scripts change now is drawn
   *  (`leaving`). */
  private _leaving = false;
  /** An element the page focused that could not take the focus yet, which
   *  is asked again a frame on (`focus`). */
  private _focusing: Element | null = null;
  /** The focused element a script took out of the document, which lost the
   *  focus as it went (HTML, "focus fixup steps") whether or not it was put
   *  back: `<Html>` lets it go at its next render, and until then nothing
   *  the page asks finds it focused (`_focusedNow`). A focus moved anywhere
   *  else takes its place. */
  private _focusFixedUp: Element | null = null;

  /** What every realm's host over one page's documents shares
   *  (`DomShared`). */
  private readonly _s: DomShared;

  constructor(
    readonly document: Document,
    private readonly _seams: HostSeams,
    url: string,
    shared: DomShared = new DomShared(),
    /** The top-level document's address: the page's, whose site is the site
     *  for cookies of every frame in it. Its own, for a page. */
    top: string | null = null,
  ) {
    // a fragment directive is the user agent's, and no part of the URL a
    // page reads (HTML, "remove the fragment directive"): `#:~:text=…` is
    // `location.hash` ''
    this.url = withoutFragmentDirective(url);
    this._hadDirective = this.url !== url;
    adoptEncodings(encodingCodecs);
    this._ids.set(document, 1);
    this._nodes.set(1, document);
    this._s = shared;
    shared.runs.set(document, this);
    this.inert = shared.inert;
    this._forceAsync = shared.forceAsync;
    this._frames = shared.frames;
    this._frameOf = shared.frameOf;
    this._frameStyles = shared.frameStyles;
    this._checkedDefaults = shared.checkedDefaults;
    this._frameLoads = shared.frameLoads;
    this._frameAt = shared.frameAt;
    this._frameSent = shared.frameSent;
    this._written = shared.written;
    this._sheets = shared.sheets;
    this._sheetsChanged = shared.sheetsChanged;
    this._documents = shared.documents;
    this._xml = shared.xml;
    this._owners = shared.owners;
    this._doctypes = shared.doctypes;
    shared.drawn.set(document, _seams.handle);
    this._unwatchPermissions =
      _seams.permissions?.watch?.((name) => this._permissionMoved(name)) ??
      null;
    this._unwatchDevices =
      _seams.devices?.watch?.((what) => {
        if (this._disposed) return;
        this.entries?.call(
          what === 'battery' ? '__battery' : '__devicePosture',
          null,
        );
      }) ?? null;
    this._top = top ?? this.url;
    // a `<style>`'s text is its policies' to allow, as the scan meets it
    this._styleGate = {
      sheet: (el, text) => this._styleAllowed(el, text, 'style'),
      attribute: (el, text) => this._styleAllowed(el, text, 'style attribute'),
      base: (el, href) => this._baseAllowed(el, href),
    };
    setStyleGate(document, this._styleGate);
    // what another document of the origin does to its storage, which this
    // one hears as a `storage` event
    this._unwatchStorage =
      this._storageOf().watch?.((change) => this._storageChanged(change)) ??
      null;
  }

  /** What this host's policies answer of its document's styles
   *  (`setStyleGate`), let go of as it goes. */
  private _styleGate: StyleGate;

  /** The bridge the facade is handed: never throws, never answers an
   *  object. */
  readonly bridge: Bridge = (op, a, b, c, d) => {
    try {
      const out = this._op(op, a, b, c, d);
      // Only a primitive crosses. An object is the obvious leak and was
      // always nulled; a function is not `typeof 'object'`, so the old
      // guard let one through, and a host function in a page's hands is an
      // escape (`e.constructor.constructor('return process')()`). No op
      // returns one today — this keeps it that way.
      const kind = typeof out;
      return out === null ||
        kind === 'string' ||
        kind === 'number' ||
        kind === 'boolean' ||
        kind === 'undefined'
        ? out
        : null;
    } catch (error) {
      const kind = error instanceof DomError ? error.kind : 'Error';
      const message = String((error as Error)?.message ?? error);
      return `\u0001${kind}\u0001${message}`;
    }
  };

  /** Told what a promise a remote debugging client awaited came to, by
   *  the id it asked with (`ScriptRunner.evaluateScript`). */
  remoteSettled: ((id: number, json: string) => void) | null = null;

  /** What a node is, for the wrapper a page is handed of it: its type and
   *  its name, and an element's namespace where it was made in one. */
  private _infoOf(node: AnyNode): string {
    if (node instanceof Element) {
      // a namespace the element was made in, where it says one: `~`
      // for none
      const ns = node.namespace ?? foreignNamespace(node);
      return ns === undefined
        ? `1|${node.name}`
        : `1|${node.name}\u0000${ns || '~'}`;
    }
    if (node instanceof Text) {
      return CDATA_SECTIONS.has(node) ? '4|#cdata-section' : '3|#text';
    }
    if (node instanceof ProcessingInstruction && !isDoctype(node)) {
      return `7|${node.name.slice(1)}`;
    }
    if (node instanceof ShadowRoot) return '11|#shadow-root';
    if (node instanceof Comment) return '8|#comment';
    if (this._isDocument(node)) {
      const type = this._xml.get(node as Document);
      return type ? `9|#document\u0000${type}` : '9|#document';
    }
    if (node instanceof Document) return '11|#document-fragment';
    if (isDoctype(node)) return `10|${this._doctypeOf(node)[0]}`;
    return '3|#text';
  }

  /** Nodes as a list answer: their ids, and after a `;` what each node
   *  numbered here for the first time is (`_infoOf`), as `id:length:info`,
   *  so a page makes its wrapper without asking (`idList`). A node numbered
   *  before is asked about as it is wrapped, if it is not yet. */
  private _handOut(nodes: readonly AnyNode[]): string {
    let ids = '';
    let infos = '';
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const fresh = !this._ids.has(node);
      const id = this.idOf(node);
      ids += i ? `,${id}` : `${id}`;
      if (fresh) {
        const info = this._infoOf(node);
        infos += `${id}:${info.length}:${info}`;
      }
    }
    return infos ? `${ids};${infos}` : ids;
  }

  /** A node's id, made the first time it is asked for. */
  /** Whether the page's scripts defined a custom element name, or an `is`
   *  for one (`ParserCustom.defined`): a name any registry defined, which
   *  the facade looks up for the parser's intended parent. */
  customDefined(name: string, is: string | undefined): boolean {
    const names = this._custom?.names;
    return !!names && (names.has(name) || (is !== undefined && names.has(is)));
  }

  /** The element a number names, null for none. */
  elementById(id: number): Element | null {
    const node = this._nodes.get(id);
    return node instanceof Element ? node : null;
  }

  idOf(node: AnyNode | null | undefined): number {
    if (!node) return 0;
    let id = this._ids.get(node);
    if (id === undefined) {
      id = this._next++;
      this._ids.set(node, id);
      this._nodes.set(id, node);
    }
    return id;
  }

  /** A task of the page's ended: the documents of the frames it took out
   *  of the document unload (`_framesLeft`), and what it changed is drawn. */
  settled(): void {
    if (this._selectedPending.size) this._selectedFlush();
    if (this._framesGone) this._framesLeft();
    this.flush();
  }

  /** Hand the tree's changes to `<Html>`: a restyle, a layout and a paint
   *  of the document as the page left it. */
  flush(): void {
    // A timed-out entry may have been terminated inside a tree-moving op,
    // between the parent's `children` update and the siblings' `prev`/`next`
    // — which `nextSibling`/`previousSibling` read straight off the node.
    // Rebuild the links from the children arrays, the op's first write, so
    // the tree is whole before it is drawn or read again. Only on a
    // timeout, which is rare, so the walk costs nothing in the common case.
    if (this.entries?.timedOutSince?.()) this._repairTree();
    // and one stopped inside an op ran none of the `finally`s of what the op
    // was in the middle of: `<Html>` makes the document's styles, boxes and
    // layout again rather than go on from what was left
    if (this.entries?.interruptedSince?.()) this._seams.handle.interrupted?.();
    // a document being left changes nothing anyone sees
    if (this._leaving) {
      this._changes = [];
      return;
    }
    if (this._sheetsChanged.size) this._writeSheets();
    this._syncHighlights();
    this._tellChanges();
    // and where the page's caret is, in the tree as it was just told
    this._syncCaret();
  }

  /** The tree's changes, told to the `<Html>` that draws each document
   *  they were made in (`flush`). */
  private _tellChanges(): void {
    if (this._s.changes.size && !this._disposed) {
      // what this realm, or another, changed in another realm's document
      const pending = [...this._s.changes];
      this._s.changes.clear();
      for (const [doc, changes] of pending) {
        this._s.drawn
          .get(doc)
          ?.refresh(changes.length > CHANGES_TOLD ? undefined : changes);
      }
    }
    if (!this._changes.length || this._disposed) return;
    const changes = this._changes;
    this._changes = [];
    // past a few thousand, working out what they reach costs what styling
    // everything does
    this._seams.handle.refresh(
      changes.length > CHANGES_TOLD ? undefined : changes,
    );
    this._changedSinceLooked();
  }

  /**
   * The page changed its document: where its resize observers watch
   * something, whether what they measure moved is asked once the task is
   * over (`_resizeMoved`). A paint asks too, but a change may paint
   * nothing — a box hidden, or of no height, a width flipped — and
   * unkernel.dev copies each frame of its terminal onto its canvas only
   * from a `ResizeObserver` on such a box: told of nothing, the terminal
   * stayed black until something else painted.
   */
  private _changedSinceLooked(): void {
    if (!this._resizeWatched || !this._looked || this._resizeAfterChange) {
      return;
    }
    this._resizeAfterChange = setTimeout(() => {
      this._resizeAfterChange = null;
      this._resizeMoved(false);
    }, 0);
  }
  private _resizeAfterChange: ReturnType<typeof setTimeout> | null = null;

  /** Make the tree whole again from the `children` arrays — the first
   *  write of a mutation op, and the source of truth — for this host's
   *  document and any shadow trees in it. Run after a timeout (`flush`),
   *  where termination may have left a node's `prev`/`next` out of step
   *  with its parent's children, or — a half-finished move — a node in two
   *  parents' children at once. A node is kept under the first parent the
   *  walk reaches it through, in document order, and dropped from any
   *  other, so the result is a tree: every node has one parent, and a
   *  cycle a corrupt move might have made cannot loop the walk. One tree,
   *  so the walk is the document's size, and only on a rare timeout. */
  private _repairTree(): void {
    this._relink(this.document, new Set());
  }

  private _relink(node: AnyNode, seen: Set<AnyNode>): void {
    const kids = (node as { children?: AnyNode[] }).children;
    if (!kids) return;
    // drop any child already reached under another parent (or earlier in
    // this same array): a tree holds each node once
    let cleaned: AnyNode[] | null = null;
    for (let i = 0; i < kids.length; i += 1) {
      if (seen.has(kids[i])) {
        cleaned ??= kids.slice(0, i);
        continue;
      }
      seen.add(kids[i]);
      cleaned?.push(kids[i]);
    }
    const list = cleaned ?? kids;
    if (cleaned) (node as { children: AnyNode[] }).children = cleaned;
    for (let i = 0; i < list.length; i += 1) {
      const kid = list[i] as {
        parent: AnyNode | null;
        prev: AnyNode | null;
        next: AnyNode | null;
      };
      kid.parent = node;
      kid.prev = list[i - 1] ?? null;
      kid.next = list[i + 1] ?? null;
      // a shadow tree hangs off its host, not off `children`
      if (list[i] instanceof Element) {
        const root = shadowRootOf(list[i] as Element);
        if (root) this._relink(root, seen);
      }
      this._relink(list[i], seen);
    }
  }

  /** An event `<Html>` told of, dispatched in the page; whether its default
   *  goes on. */
  dispatch(event: HtmlDomEvent): boolean {
    // the user's first input or scroll ends Largest Contentful Paint (Largest
    // Contentful Paint 1, 3.3): what paints after it is no candidate
    if (this._lcpOn && LCP_ENDS.has(event.type)) this._lcpOn = false;
    // a document in the back-forward cache keeps its focus (HTML 6.6.2: "if
    // a document's fully active state changes, its focused area of the
    // document will stay the same"): the blur `<Html>` reports as it is
    // hidden is never told, nor the focus of the same element as it is
    // shown again (WPT's `back-forward-cache/focus.html`)
    if (event.type === 'focusout' || event.type === 'focusin') {
      if (this.entries?.frozen) {
        if (event.type === 'focusout') this._keptFocus = event.target;
        return true;
      }
      const kept = this._keptFocus;
      this._keptFocus = null;
      if (event.type === 'focusin' && kept && event.target === kept) {
        return true;
      }
    }
    // a key is the focused document's (HTML 6.6.2, the focused area of the
    // focused navigable): one a script gave the focus to in a frame under
    // this document, whose view core's focus never went into, hears it in
    // the realm that runs it, and this document does not
    if (event.type === 'keydown' || event.type === 'keyup') {
      const to = this._keyedFrame(event.target);
      if (to) return to.host.dispatch({ ...event, target: to.target });
    }
    // a summary's activation opened or closed its details (`toggleDetails`
    // in `widgets.ts`): told as the attribute's change is, one `toggle` a
    // task with its states, and its name group closed around it
    if (
      event.type === 'toggle' &&
      !event.oldState &&
      event.target instanceof Element &&
      event.target.name === 'details' &&
      namespaceOf(event.target) === XHTML_NS
    ) {
      const el = event.target;
      this._detailsChanged(
        el,
        'open',
        el.attribs.open === undefined ? '' : null,
      );
      return true;
    }
    if (event.type.startsWith('mouse')) this._under = event.target;
    // a rule that waits for the pointer on a link (`_pointerAt`)
    if (this._linksWatched) {
      if (event.type === 'mousemove' || event.type === 'mousedown') {
        this._pointerAt(
          event.target instanceof Element ? event.target : null,
          event.type === 'mousedown',
        );
      } else if (event.type === 'mouseleave') this._pointerAt(null, false);
    }
    // the user's focus came to something in a document
    if (event.type === 'focusin' && event.target instanceof Element) {
      this.focusCameTo(this._ownerOf(event.target));
    }
    // a user's press or key has used the page (HTML 6.4.1, "activation
    // triggering input event"): what the realm notes of it is the page's to
    // say, so what a gesture lets through asks this
    let activated: number[] | null = null;
    if (
      event.type === 'mousedown' ||
      (event.type === 'keydown' && event.key !== 'Escape')
    ) {
      this._activatedAt = Date.now();
      activated = this._notifyActivation(this._ownerOf(event.target));
    }
    const answer = this.entries?.call('__event', {
      type: event.type,
      target: this.idOf(event.target),
      activated,
      x: event.x,
      y: event.y,
      screenX: event.screenX,
      screenY: event.screenY,
      samples: event.samples,
      pointerType: event.pointerType,
      locks: event.locks,
      button: event.button,
      buttons: event.buttons,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      detail: event.detail,
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      data: event.data,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      submitter: event.submitter ? this.idOf(event.submitter) : 0,
      relatedTarget: event.relatedTarget ? this.idOf(event.relatedTarget) : 0,
      pseudo: event.pseudo,
      oldState: event.oldState,
      newState: event.newState,
      clipboard: event.clipboard && clipboardWire(event.clipboard, base64Of),
      drag: event.drag && {
        entries: event.drag.entries,
        hasFiles: event.drag.hasFiles,
        files: event.drag.files?.map((file) => this._toldFile(file)),
        effectAllowed: event.drag.effectAllowed,
        dropEffect: event.drag.dropEffect,
      },
    });
    // a press the page let go on takes the focus to the document it is in,
    // whatever it lands on, as the frame a press is in is focused in every
    // engine: a frame's editor loses it to a press on the page around it
    if (
      event.type === 'mousedown' &&
      answer !== false &&
      event.target instanceof Element
    ) {
      const doc = this._ownerOf(event.target);
      const was = this._s.focused;
      this._blurOther(doc);
      // once core has moved its own focus for the press, which lets what
      // had it go: where that is nothing in this document, the focus is
      // the document's own, and an element that took it says so itself
      void Promise.resolve().then(() => {
        if (!this._disposed && this._s.focused === was) this.focusCameTo(doc);
      });
    }
    // what a page left in the drag's store, for what the drag does next
    if (event.drag && this._dragOut) {
      Object.assign(event.drag, JSON.parse(this._dragOut));
      this._dragOut = null;
    }
    return answer !== false;
  }

  /** The address the top-level document was made at. */
  private readonly _top: string;
  /** The address of the document this one's window is at the top of, whose
   *  site is the site for cookies of every document under it: for a
   *  top-level `about:blank` a page made, its creator's, as its origin is
   *  (HTML 7.1.1), or a window a page opened with `window.open("")` sent
   *  its frames' requests as of no site, and its `document.cookie` read
   *  none of the cookies its opener's site keeps by SameSite. */
  get top(): string {
    return this.creator &&
      !this.creatorOrigin &&
      /^about:(?:blank|srcdoc)(?:[?#]|$)/i.test(this._top)
      ? this.creator
      : this._top;
  }
  /** What a request says is its site for cookies, where the fetcher's page
   *  cannot say it: a top-level `about:blank`'s, whose page is that
   *  address (`FetchRequest.site`). */
  private get _requestSite(): { site?: string } {
    // the fetcher is the top-level document's, whose page is its own
    // address, for every frame under it as much as for it
    let root: DomHost = this;
    while (root.frameParent) root = root.frameParent;
    const top = root.top;
    return top === root._top ? {} : { site: top };
  }
  /** The host's fetch, each request saying its site where `_requestSite`
   *  has one. */
  private _fetchSeam(
    request: FetchRequest,
    signal: AbortSignalLike,
  ): Promise<FetchResponse> {
    const site = this._requestSite;
    let sent = site.site ? { ...request, ...site } : request;
    // a navigation's storage access is the document it brings's, which the
    // frame's navigation says itself
    if (this._hasStorageAccess && request.mode !== 'navigate') {
      sent = { ...sent, storageAccess: true };
    }
    return this._seams.fetch(sent, signal);
  }
  /** A page's windows, where the host may open any (`./popups.ts`). */
  windows: ReturnType<typeof windowOps> | null = null;
  /** A worklet's module's source, fetched as the document's for the
   *  worklet's destination, which its runner answers (`worklet-host.ts`). */
  workletFetch:
    | ((
        url: string,
        destination: string,
        credentials: string,
      ) => Promise<string | null>)
    | null = null;
  /** The page's worklets, made as it first adds a module to one. */
  private _workletsMade: PageWorklets | null = null;
  /** The document's worklets (`worklet-host.ts`), made as one is first
   *  asked for. */
  private _worklets(): PageWorklets {
    return (this._workletsMade ??= new PageWorklets({
      fetch: (url, destination, credentials) =>
        this.workletFetch?.(url, destination, credentials) ??
        Promise.resolve(null),
      // what the document's enforced policies let be compiled, which a
      // worklet's global is held to natively (CSP 3, 4.4)
      compiles: () => {
        this.cspScan();
        const enforced = this.csp.enforced();
        const allows = (wasm: boolean): boolean =>
          enforced.every((directives) => {
            const list = directiveFor(directives, 'script-src');
            return !list || evalMatches(list, wasm);
          });
        return { strings: allows(false), wasm: allows(true) };
      },
    }));
  }
  /** What a worklet's scope posted, and what it has registered, told to the
   *  page a task later, after the microtasks its code queued (`__drain`),
   *  and a processor whose constructor threw, by its port. */
  private _workletTell(scope: number, failed = -1, message = ''): void {
    setTimeout(() => {
      if (this._disposed || !this._workletsMade) return;
      const { messages, names } = this._workletsMade.drain(scope);
      const named = JSON.stringify(names);
      if (
        !messages.length &&
        failed < 0 &&
        this._workletNames.get(scope) === named
      ) {
        return;
      }
      this._workletNames.set(scope, named);
      this.entries?.call('__workletMessages', [
        scope,
        JSON.stringify(messages),
        named,
        failed,
        message,
      ]);
    }, 0);
  }
  /** What each worklet's scope was last told the page it has registered. */
  private readonly _workletNames = new Map<number, string>();
  /** What made this document, where it is `about:blank`: its origin and its
   *  base are that document's (HTML 7.1.1). */
  creator: string | null = null;
  /** The opaque origin that made it, where one did: an address says nothing
   *  of that, and a sandbox's address is a real origin's. */
  creatorOrigin: object | null = null;
  /** The document that made it, where it is a window's `about:blank` of
   *  that document's origin: which shares its `document.domain` with it,
   *  as it shares the origin (`_originRoot`). */
  creatorDocument: Document | null = null;
  /** Told as a planned navigation's task is queued and as it runs: the
   *  document's `load` waits for it (its runner's). */
  onLoadDelayed: ((on: boolean) => void) | null = null;
  /** Whether the document is in a window a page opened (an auxiliary
   *  browsing context), set by the runner: its focus is its own window's,
   *  and what the application draws beside it holds none of it. */
  auxiliary = false;
  /** A script of the realm's own document a script reopened and wrote
   *  into, run as a classic script of the realm's (`_frameRun`): set by the
   *  runner, which holds the engine. */
  runOwnScript?: (code: string, url: string, element: Element) => void;
  /** The realm's own document, written by its own parser
   *  (`_frameWrite`), has come to its end: set by the runner, which then
   *  takes it as parsed and loaded, as a view would tell it. */
  ownWritten: (() => void) | null = null;
  /** The realm's own document opened again once its parse ended (HTML
   *  8.4.2), whose parse and `load` are to come again: set by the runner,
   *  which forgets that it was parsed and loaded. */
  reopenOwn: (() => void) | null = null;
  /** The host of a realm of its own made now for a frame's document a
   *  script is writing a script into (`ScriptRunner.takeWrittenFrame`):
   *  set by the runner. Null where none can be made. */
  takeWrittenFrame: ((doc: Document, frame: Element) => DomHost | null) | null =
    null;
  /** The frames' documents a script writes into whose realms were made as
   *  the writing started, which what is written goes on to (`writeOwn`). */
  private readonly _writtenRealms = new WeakMap<Document, DomHost>();
  /** The source of a classic script a frame's document holds, asked for as
   *  this document's script would be (its runner's `_scriptFrom`): what a
   *  script-created parser waits at (`_frameDrive`). Null where it did not
   *  come. */
  frameScriptSource:
    ((url: string, element: Element) => Promise<string | null>) | null = null;
  /** This document's opaque origin, where it has one: `'null'` is what it
   *  serializes to, and this is which it is. */
  private readonly _opaqueOwn = {};
  /** What `document.referrer` reads. */
  referrer = '';
  /** The document's Content Security Policies, and what it asks of them
   *  (`csp-host.ts`): a request, inline content, a string compiled. */
  readonly csp: PageCsp<Element> = new PageCsp<Element>({
    url: () => this.url,
    // `'self'` is the origin of the document's address, a sandbox's as much
    // as any (CSP 3, 6.7.2.7; WPT's `frame-src-sandboxed-allowed`)
    origin: () => this._cspSelf(),
    referrer: () => this.referrer,
    status: () => (/^https?:/i.test(this.url) ? 200 : 0),
    tell: (v, target) => this._tellViolation(v, target),
    send: (url, body, type) => this._sendReport(url, body, type),
    endpoint: (group) => endpointUrl(this.reportEndpoints.get(group), this.url),
    // at once where nothing of the page's is running, so the next script is
    // guarded, and else once what runs has returned: an entry entered
    // inside another would take the input the outer one has yet to read
    changed: (said) => {
      const tell = () => {
        if (!this._disposed) this.entries?.call('__cspPolicy', [said]);
      };
      if (this.entries?.running) void Promise.resolve().then(tell);
      else tell();
    },
    // the page's code that caused it, where some is running, else the
    // element's place in the document its parser read (CSP 3, 5.3)
    where: (target) => {
      const running = this.entries?.running ? runningScriptAt() : null;
      if (running) return running;
      const at = target ? sourcePositionOf(target) : null;
      return at
        ? {
            sourceFile: this.url,
            lineNumber: at.contentLine,
            columnNumber: at.contentColumn,
          }
        : {};
    },
  });
  /** Where a `report-to` group sends, from the response's
   *  `Reporting-Endpoints` and `Report-To`. */
  reportEndpoints = new Map<string, string>();
  /**
   * The policy its requests' referrers are made under where a request names
   * none (HTML, a policy container's referrer policy): the one its response
   * said in `Referrer-Policy`, a worker's from its script's, set by whoever
   * makes the host. A `<meta name="referrer">` changes it from there on
   * (`_noteReferrer`).
   */
  referrerPolicy: ReferrerPolicy = '';
  /** When the document's response says it was last modified, in ms since
   *  the epoch, or NaN where it says nothing (`Last-Modified`). */
  lastModified = NaN;
  /** What the document's response says in `Refresh`, isomorphic-decoded:
   *  a declarative refresh as a `<meta http-equiv=refresh>` is one (HTML
   *  7.4.6.1). Null where it says nothing. */
  refresh: string | null = null;
  /** What the document's response says in `Server-Timing`, its metrics:
   *  what its navigation entry hands a page. */
  serverTiming: ReturnType<typeof serverTimingOf> = [];
  /** The headers of the response this document came in, which its
   *  declared Permissions Policy is read from (`_declaredPolicy`). */
  documentHeaders: [string, string][] = [];
  /** The document's embedder policy (HTML 7.1.4): its response's
   *  `Cross-Origin-Embedder-Policy` over a secure context, or, for a
   *  document of no response of its own, that of the one that made it. A
   *  page's `no-cors` responses of another origin are its to refuse
   *  (`corpBlocked`), and under `credentialless` sent with no credentials. */
  embedderPolicy: EmbedderPolicy = 'unsafe-none';
  /** Whether the document came from a prefetch, which its navigation
   *  entry's `deliveryType` says (`HtmlScripts.prefetched`). */
  prefetched = false;
  /** What the fetch that brought the document was timed at
   *  (`HtmlScripts.navigationTiming`), for its navigation entry. */
  navigationTiming: ResourceClock | null = null;
  /** Whether the document around this one's frame is of another origin:
   *  what the frame's element is, and all it reaches, is refused it. */
  foreignParent = false;

  /** This document's origin. */
  get origin(): string {
    return this._origin();
  }

  /** This document's agent cluster (`./agent-cluster.ts`), which its runner
   *  works out as the document is made, from what its response asked and
   *  what its group has had of its origin. */
  agentCluster: AgentCluster | null = null;
  private get _cluster(): AgentCluster {
    return (this.agentCluster ??= agentClusterOf(
      this.shared,
      this._origin(),
      this.opaqueOrigin,
      false,
    ));
  }

  /**
   * Whether this document has nothing to keep anything under: an opaque
   * origin's, which serializes to the one `null` every sandbox and `data:`
   * document would share, and so has no store, no lock, no permission and no
   * channel of its own. A `file:` page is the exception, as in browsers: it
   * serializes the same and keeps a `localStorage`.
   */
  get originless(): boolean {
    if (this.sandbox & SB_ORIGIN) return true;
    return this._origin() === 'null' && !/^file:/i.test(this.url);
  }

  /** Which opaque origin this document has, or null for one of a scheme, a
   *  host and a port: what two documents of no address's origin compare. */
  get opaqueOrigin(): object | null {
    if (this._origin() !== 'null') return null;
    return this.creatorOrigin ?? this._opaqueOwn;
  }

  /** What a page's realm tells this document's opaque origin by (HTML
   *  7.1.1.3, `Origin`): one string for each `opaqueOrigin`, and null for a
   *  tuple origin. */
  get opaqueKey(): string | null {
    const opaque = this.opaqueOrigin;
    if (!opaque) return null;
    let key = OPAQUE_KEYS.get(opaque);
    if (!key) OPAQUE_KEYS.set(opaque, (key = `h${++opaqueKeyCount}`));
    return key;
  }

  /** What this document's sandbox takes from it (`./sandbox.ts`). */
  get sandbox(): number {
    return this._s.sandboxes.get(this.document) ?? 0;
  }

  /** The document around this one's frame, where that is a realm's. */
  frameParent: DomHost | null = null;

  /** The storage key a worker's thread was handed by its owner
   *  (`WorkerInit.storage`), which a worker has no frames to work out. */
  storagePartition: string | null = null;

  /**
   * What this document's storage is kept by (Storage, 4.4; the storage key
   * Chromium partitions by): its origin, and where the top-level site is
   * another or a document around it is of another site, that site and that
   * bit too, so a third party's caches, shared workers and service workers
   * are not the ones its first-party pages see. A first-party key is the
   * origin alone, which is what every store kept before. An opaque origin
   * keys nothing anyone else does.
   */
  storageKey(): string {
    if (this.storagePartition) return this.storagePartition;
    const origin = this._origin();
    if (origin === 'null') return origin;
    const own = originSite(origin);
    let root: DomHost = this;
    let crossAncestor = false;
    for (let host = this.frameParent; host; host = host.frameParent) {
      root = host;
      const at = host._origin();
      if (at === 'null' || originSite(at) !== own) crossAncestor = true;
    }
    const topOrigin = originOf(root.top) || 'null';
    const top = topOrigin === 'null' ? 'null' : originSite(topOrigin);
    if (top === own && !crossAncestor) return origin;
    return `${origin}^${top}${crossAncestor ? '^x' : ''}`;
  }

  /** The flags a window this document opens starts with: its own, unless it
   *  lets its windows out of its sandbox. */
  get popupSandbox(): number {
    return this.sandbox & SB_PROPAGATES ? this.sandbox : 0;
  }

  /** A window with no opener. That is a tab, the host's, unless this document
   *  may open none, or has flags to hand on, which a tab cannot carry: a host
   *  is told of no document that keeps them (`openApart`). */
  private _openTab(
    url: string,
    target: string,
    noreferrer: boolean,
    user?: boolean,
  ): void {
    if (this.sandbox & SB_POPUPS) return;
    const name = /^_blank$/i.test(target) ? '' : target;
    if (this.popupSandbox) {
      const features = { popup: false, noreferrer };
      this.windows?.apart({ url, name, features, post: null });
    } else {
      this._seams.navigate(url, 'tab', null, name, this.tabSource(user, url));
    }
  }

  /** This document as what opens a tab: `navigationSource`, with whether a
   *  user's activation was behind it as the page had it before the window
   *  spent it, where the page said. */
  tabSource(user?: boolean, url?: string): HtmlNavigationSource {
    const source = this.navigationSource(url);
    return user === undefined ? source : { ...source, user };
  }

  /** When a user last pressed or keyed in this document, as the host saw it
   *  (`dispatch`). */
  private _activatedAt = -Infinity;

  /** Whether a user's press or key is behind what a page does now (HTML
   *  6.4.1, "transient activation"), by the host's clock: as long as the
   *  realm's `TRANSIENT_ACTIVATION_MS`. */
  private _transientlyActive(): boolean {
    return Date.now() - this._activatedAt < TRANSIENT_ACTIVATION_MS;
  }

  /**
   * URL Fragment Text Directives, 3.5.4, "check if a text directive can be
   * scrolled", as the document loads: a URL with no directive spends
   * nothing, and one with any spends the user's activation it arrived with,
   * scrolling only where that was there, in a document of HTML or text, in
   * no frame, and sent by a document of its own origin or into a window
   * with no opener, which no other page can watch it scroll in. The host's
   * own navigation, its address bar's, is the user's (3.5.4, step 5).
   */
  private _textDirectiveScrolls(): boolean {
    if (!this._hadDirective) return false;
    const t = this.textDirective;
    const user = t.user;
    t.user = false;
    if (XML_DOCUMENTS.has(this.document)) return false;
    const type = this._s.mediaTypes.get(this.document);
    if (type && type !== 'text/plain') return false;
    if (this.frameParent) return false;
    if (t.initiator === null) return true;
    if (!user) return false;
    const origin = this._origin();
    if (origin !== 'null' && t.initiator === origin) return true;
    return t.alone;
  }

  /** What this document hands the next one it plans to send its window to
   *  (`TextDirectiveSent`): the activation it arrived with goes on once,
   *  where nothing spent it. */
  private _sendTextDirective(): TextDirectiveSent {
    const user = this._transientlyActive() || this.textDirective.user;
    this.textDirective.user = false;
    return { user, initiator: this._origin() };
  }

  /**
   * A link followed in a document no view draws yet — a window a page has
   * just opened, still on its first `about:blank` — which the view would
   * have handed the host as a press on it (`onLink`): the document's own
   * navigation to where the link says, under the link's referrer policy
   * (HTML 4.6.4, "follow the hyperlink"). The window's seams hold it for
   * the view that mounts (`Popup.seams`). False where a view draws the
   * document, and said no, or it is no link.
   *
   * Only what the realm hands on as its own navigation to another document
   * is followed here, and the host says so itself, whatever the realm
   * asked: a `javascript:` URL is no navigation, and runs in the realm
   * under its policies and Trusted Types (`navigateTo`), a `download` is
   * a file and no navigation, and a target that is not the window itself
   * is the realm's to choose a navigable for. Handed to the seam, each
   * went past what it is held to.
   */
  private _followUndrawn(link: Element): boolean {
    if (this._handle.document) return false;
    const tag = tagOf(link);
    if (tag !== 'a' && tag !== 'area') return false;
    const href = link.attribs.href;
    if (href === undefined) return false;
    if (link.attribs.download !== undefined) return false;
    if (!/^(|_self)$/i.test(linkTarget(link, this.document))) return false;
    const url = this._resolve(href.trim(), link, true);
    if (!url || /^javascript:/i.test(url)) return false;
    const source = this.navigationSource(url);
    this._seams.navigate(url, 'here', null, undefined, {
      ...source,
      referrerPolicy: linkReferrerPolicy(link) || source.referrerPolicy,
    });
    return true;
  }

  /** This document as what sends a window somewhere: its origin, and
   *  whether a user's press or key is behind it now. */
  navigationSource(url?: string): HtmlNavigationSource {
    // the document refers the navigation, under its own policy
    let source: HtmlNavigationSource = {
      origin: this._origin(),
      user: this._transientlyActive(),
      referrer: this.url,
      referrerPolicy: this.documentReferrerPolicy(),
    };
    if (this._prefetches.size) {
      source = { ...source, prefetched: [...this._prefetches.values()] };
    }
    // and hands over what a `blob:` URL names, read as the navigation
    // begins, since no host can fetch one
    const blob = url && /^blob:/i.test(url) ? this._blobResponse(url) : null;
    if (blob?.bytes) {
      const type = blob.headers.find(([n]) => n === 'content-type')?.[1];
      source = { ...source, blob: { type: type ?? '', bytes: blob.bytes } };
    }
    return source;
  }

  /** The rule sets of the document's `<script type="speculationrules">`, by
   *  the element, in the order they came in. */
  private _ruleSets = new Map<
    Element | object,
    { set: SpeculationRuleSet; text: string | null; base: string }
  >();
  /** What this document had prefetched, by URL: the number the host's
   *  network keeps it by, which its navigations name
   *  (`HtmlNavigationSource.prefetched`). */
  private _prefetches = new Map<string, number>();
  /** URLs a rule asked for that were not prefetched, and will not be. */
  private _notPrefetched = new Set<string>();
  private _speculationDue = false;

  /**
   * An inline `<script type="speculationrules">`'s text, read and registered
   * for the document (nav-speculation, "register a speculation rule set"):
   * its rules are run against the document after the task, and again after
   * every change while one of them is a document rule. Answers the error a
   * text that is no rule set is, for the runner to report.
   */
  addSpeculationRules(el: Element, text: string): string | null {
    const base = this.documentBaseUrl();
    const read = parseRuleSet(text, this._ruleContext(base));
    if ('error' in read) return read.error;
    this._addRuleSet(el, { set: read, text, base });
    return null;
  }

  /** A rule set the document holds from now on. One that waits for the
   *  pointer has its moves told, which a page that listens for none would
   *  not have (`movesHeard`). */
  private _addRuleSet(
    key: Element | object,
    kept: { set: SpeculationRuleSet; text: string | null; base: string },
  ): void {
    this._ruleSets.set(key, kept);
    if (kept.set.prefetch.some((r) => r.eagerness !== 'immediate')) {
      this._linksWatched = true;
      this.movesHeard = true;
    }
    this._speculateSoon();
  }

  /** Whether a rule waits for the pointer on a link. */
  private _linksWatched = false;
  /** The link the pointer is over now, and since when. */
  private _overLink: Element | null = null;
  /** The links the pointer came over (an `eager` rule's), was over for
   *  `HOVER_MODERATE_MS` (a `moderate` one's) and pressed (any rule's). */
  private _linksHovered = new WeakSet<Element>();
  private _linksDwelt = new WeakSet<Element>();
  private _linksPressed = new WeakSet<Element>();

  /**
   * The pointer moved over, or pressed, what a rule may wait for: the link
   * it is in. A press counts whatever the page does with it, as a
   * `preventDefault()` in its `pointerdown` keeps no prefetch back in
   * Chromium.
   */
  private _pointerAt(target: Element | null, pressed: boolean): void {
    let link: Element | null = null;
    for (let at = target; at; at = flatParentOf(at)) {
      if (
        (at.name === 'a' || at.name === 'area') &&
        at.attribs.href !== undefined &&
        namespaceOf(at) === XHTML_NS
      ) {
        link = at;
        break;
      }
    }
    if (pressed) {
      if (!link || this._linksPressed.has(link)) return;
      this._linksPressed.add(link);
      this._speculateSoon();
      return;
    }
    if (link === this._overLink) return;
    this._overLink = link;
    if (!link || this._linksHovered.has(link)) return;
    this._linksHovered.add(link);
    this._speculateSoon();
    const over = link;
    setTimeout(() => {
      if (this._disposed || this._overLink !== over) return;
      this._linksDwelt.add(over);
      this._speculateSoon();
    }, HOVER_MODERATE_MS);
  }

  /** Whether a link has had what a rule of an eagerness waits for. */
  private _linkTriggers(link: Element, eagerness: string): boolean {
    if (this._linksPressed.has(link)) return true;
    if (eagerness === 'conservative') return false;
    if (this._linksDwelt.has(link)) return true;
    return eagerness === 'eager' && this._linksHovered.has(link);
  }

  /**
   * The rule sets a top-level document's `Speculation-Rules` header names
   * (nav-speculation, "process the Speculation-Rules header"): a Structured
   * Field List of strings, all of it ignored where it is anything else, each
   * URL fetched with CORS as `speculationrules`, and what answers 2xx as
   * `application/speculationrules+json` read as UTF-8, whatever it says,
   * against where it came from.
   */
  speculationRulesHeader(headers: readonly [string, string][]): void {
    const values = headers
      .filter(([k]) => k.toLowerCase() === 'speculation-rules')
      .map(([, v]) => v);
    if (!values.length) return;
    const urls: string[] = [];
    for (const item of values.join(',').split(',')) {
      const m = /^\s*"((?:[^"\\]|\\[\\"])*)"(?:;[^,]*)?\s*$/.exec(item);
      if (!m) return;
      urls.push(m[1].replace(/\\(.)/g, '$1'));
    }
    // once the document's policies are in, which the fetches are held to
    void Promise.resolve().then(() => {
      if (!this._disposed) this._fetchRuleSets(urls);
    });
  }

  private _fetchRuleSets(urls: string[]): void {
    for (const given of urls) {
      let url: string;
      try {
        url = new URL(given, this.url).href;
      } catch {
        continue;
      }
      if (!/^https?:/i.test(url)) continue;
      void this._fetchFor(
        {
          url,
          method: 'GET',
          headers: [],
          body: null,
          mode: 'cors',
          // another origin's answers with no credentials asked of it
          credentials: 'same-origin',
          redirect: 'follow',
          destination: 'speculationrules',
        },
        new AbortController().signal,
      ).then(
        (response) => {
          if (this._disposed) return;
          if (response.status < 200 || response.status > 299) return;
          const type = (
            response.headers.find(
              ([k]) => k.toLowerCase() === 'content-type',
            )?.[1] ?? ''
          )
            .split(';')[0]
            .trim()
            .toLowerCase();
          if (type !== 'application/speculationrules+json') return;
          const bytes =
            response.bytes ?? new TextEncoder().encode(response.body ?? '');
          const text = new TextDecoder().decode(bytes);
          const read = parseRuleSet(text, this._ruleContext(response.url));
          if ('error' in read) return;
          this._addRuleSet({}, { set: read, text: null, base: response.url });
        },
        () => {},
      );
    }
  }

  /** What reading a rule set asks of the document. */
  private _ruleContext(base: string) {
    return {
      base,
      documentBase: () => this.documentBaseUrl(),
      validSelector: (selector: string): boolean => {
        try {
          this._query(selector, this.document);
          return true;
        } catch {
          return false;
        }
      },
      pattern: (input: string | Record<string, string>, against: string) => {
        const Pattern = (
          globalThis as {
            URLPattern?: new (
              input: unknown,
              base?: string,
            ) => { test(url: string): boolean };
          }
        ).URLPattern;
        if (!Pattern) return null;
        try {
          return typeof input === 'string'
            ? new Pattern(input, against)
            : new Pattern(input);
        } catch {
          return null;
        }
      },
    };
  }

  /** Run the rules after the task that changed what they read. */
  private _speculateSoon(): void {
    if (this._speculationDue || !this._ruleSets.size) return;
    this._speculationDue = true;
    setTimeout(() => {
      this._speculationDue = false;
      if (!this._disposed) this._speculate();
    }, 0);
  }

  /**
   * The URLs the document's prefetch rules ask for now (nav-speculation,
   * "consider speculative loads"), each prefetched once through the host's
   * network (`HostSeams.prefetch`): a list rule's URLs, and the links of the
   * document — and of its shadow trees — a document rule's predicate
   * matches. An `immediate` rule asks at once, and the others wait for the
   * pointer on a link to the URL, as Chromium has them: `eager` for it to
   * come over the link, `moderate` for it to rest there `HOVER_MODERATE_MS`
   * and `conservative` for a press, which each of them takes. A rule set
   * whose element left the document asks for nothing. Only an `https:` URL
   * with no credentials in it is prefetched, a cross-site one only under a
   * policy that sends no more than an origin across sites, and none at all
   * where the host has no network to prefetch with.
   */
  private _speculate(): void {
    const wanted = new Map<
      string,
      {
        tags: (string | null)[];
        rule: SpeculationRuleSet['prefetch'][0];
        policy: ReferrerPolicy;
      }
    >();
    const want = (
      url: string,
      rule: SpeculationRuleSet['prefetch'][0],
      policy: ReferrerPolicy,
    ) => {
      const at = url.split('#')[0];
      const seen = wanted.get(at);
      if (seen) seen.tags.push(rule.tag);
      else wanted.set(at, { tags: [rule.tag], rule, policy });
    };
    let links: { el: Element; href: string }[] | null = null;
    const linksNow = (): { el: Element; href: string }[] => {
      if (links) return links;
      const found: { el: Element; href: string }[] = (links = []);
      // the flat tree's: a link a shadow tree's slot does not take is no
      // link of the document's
      const walk = (nodes: readonly AnyNode[]): void => {
        for (const node of nodes) {
          if (!(node instanceof Element)) continue;
          if (
            (node.name === 'a' || node.name === 'area') &&
            node.attribs.href !== undefined &&
            namespaceOf(node) === XHTML_NS
          ) {
            const href = this._resolve(node.attribs.href, node, true);
            if (/^https?:/i.test(href)) found.push({ el: node, href });
          }
          walk(flatChildrenOf(node));
        }
      };
      walk(flatChildrenOf(this.document));
      return links;
    };
    const self = this.url.split('#')[0];
    const root = this.document.children.find(
      (n): n is Element => n instanceof Element,
    );
    const base = this.documentBaseUrl();
    for (const [el, kept] of [...this._ruleSets]) {
      if (el instanceof Element && documentHolding(el) !== this.document) {
        this._ruleSets.delete(el);
        continue;
      }
      // an inline set's URLs are the document's base's, read again where
      // that moved (a `<base>`, `history.pushState`)
      if (kept.text !== null && kept.base !== base) {
        const read = parseRuleSet(kept.text, this._ruleContext(base));
        kept.base = base;
        if (!('error' in read)) kept.set = read;
      }
      for (const rule of kept.set.prefetch) {
        const now = rule.eagerness === 'immediate';
        if (rule.source === 'list') {
          for (const url of rule.urls) {
            if (url.split('#')[0] === self && url.includes('#')) continue;
            // one that waits waits for a link to the URL
            if (!now) {
              const at = url.split('#')[0];
              if (
                !linksNow().some(
                  (l) =>
                    l.href.split('#')[0] === at &&
                    this._linkTriggers(l.el, rule.eagerness),
                )
              ) {
                continue;
              }
            }
            want(url, rule, rule.referrerPolicy);
          }
          continue;
        }
        for (const { el: link, href } of linksNow()) {
          if (!now && !this._linkTriggers(link, rule.eagerness)) continue;
          // a link to this document's own fragment is no navigation
          if (href.split('#')[0] === self && href.includes('#')) continue;
          if (
            rule.where &&
            !matchesPredicate(rule.where, href, (selector) => {
              // `:scope` is the document's root
              try {
                return this._query(selector, root ?? link)(link);
              } catch {
                return false;
              }
            })
          ) {
            continue;
          }
          // the rule's policy, else the link's own (nav-speculation, "compute
          // a speculative load referrer policy")
          want(href, rule, rule.referrerPolicy || linkReferrerPolicy(link));
        }
      }
    }
    // what no rule asks for now is no prefetch of the document's: a removed
    // rule set's, a link gone
    for (const url of [...this._prefetches.keys()]) {
      if (!wanted.has(url)) this._prefetches.delete(url);
    }
    const prefetch = this._seams.prefetch;
    if (!prefetch) return;
    for (const [url, { tags, rule, policy }] of wanted) {
      if (this._prefetches.has(url) || this._notPrefetched.has(url)) continue;
      const answer = this._prefetchOf(url, rule, policy, tags, prefetch);
      if (typeof answer === 'number') this._prefetches.set(url, answer);
      else this._notPrefetched.add(url);
    }
  }

  /** One URL prefetched, where the document may: the number its host keeps
   *  it by, or null. */
  private _prefetchOf(
    url: string,
    rule: SpeculationRuleSet['prefetch'][0],
    own: ReferrerPolicy,
    tags: (string | null)[],
    prefetch: NonNullable<HostSeams['prefetch']>,
  ): number | null {
    let target: InstanceType<typeof URL>;
    try {
      target = new URL(url);
    } catch {
      return null;
    }
    if (target.protocol !== 'https:' || target.username || target.password) {
      return null;
    }
    const from = this.url;
    let crossSite = false;
    try {
      const here = new URL(from);
      crossSite =
        here.protocol !== target.protocol ||
        registrableSite(here.hostname) !== registrableSite(target.hostname);
    } catch {
      crossSite = true;
    }
    if (crossSite && rule.anonymous) return null;
    const policy = own || this.documentReferrerPolicy();
    // across sites only what sends no more than an origin there (Chrome's
    // "sufficiently strict" policies)
    if (
      crossSite &&
      policy &&
      policy !== 'strict-origin-when-cross-origin' &&
      policy !== 'strict-origin' &&
      policy !== 'same-origin' &&
      policy !== 'no-referrer'
    ) {
      return null;
    }
    const source = this._referrerSource(undefined);
    const referrer =
      source === null
        ? null
        : determineReferrer(
            source,
            url,
            policy || 'strict-origin-when-cross-origin',
          );
    const answer = prefetch({
      url,
      referrer,
      initiator: from,
      noVarySearchHint: rule.noVarySearchHint,
      tags: speculationTags(tags),
    });
    return typeof answer === 'number' ? answer : null;
  }

  /** Whether this document may send the window at the top of it somewhere
   *  (HTML 7.4.2.3, "allowed by sandboxing to navigate"), a gesture behind it
   *  or not. */
  mayNavigateTop(gesture: boolean): boolean {
    return !(this.sandbox & (gesture ? SB_TOP_GESTURE : SB_TOP));
  }
  /** The document a frame of this document shows, by the frame's id. */
  frameDocumentAt(id: number): Document | null {
    const frame = this._nodes.get(id);
    return (frame && this._frames.get(frame as Element)) ?? null;
  }

  /** What the realms of this page share, for a frame's host to be made
   *  over (`ScriptRunner`'s frames). */
  get shared(): DomShared {
    return this._s;
  }

  /**
   * The frames in this realm's document that have a document of their own
   * to show, HTML's or XML's, each with it, its address and whether it runs
   * in a realm of its own (`DomShared.realms`): what a browser that draws
   * frames mounts a frame for (`drawsFrames`), another origin's among them,
   * which runs at its own origin.
   */
  /** The URL of a document this realm holds: its own, or the one a frame
   *  of it shows. '' for one no frame shows. */
  private _documentUrl(doc: Document): string {
    if (doc === this.document) return this.url;
    for (const frame of this._s.frameList) {
      if (this._frames.get(frame) === doc)
        return this._frameAt.get(frame) ?? '';
    }
    return '';
  }

  /** The base URL of a document this realm holds (HTML 2.4.1, "document
   *  base URL"): the first `<base href>` in it, resolved against its
   *  address, and else its address — or this document's base, for one
   *  whose address is `about:blank` or `about:srcdoc`, or that no frame
   *  shows, which take their creator's. This document's own is the
   *  handle's, or its creator's where it is an `about:blank` a window
   *  opened. */
  /** What a document's base URL is where it has no `<base href>` (HTML
   *  2.4.1, "fallback base URL"): its address, or for an `about:blank` or
   *  an `about:srcdoc` one, its creator's base. */
  private _fallbackBase(doc: Document): string {
    if (doc === this.document) return this.creator ?? this.url;
    const at = this._documentUrl(doc);
    return !at || /^about:(?:blank|srcdoc)(?:[?#]|$)/i.test(at)
      ? (this._s.blankInitiators.get(doc)?.base ??
          this._handle.base ??
          this.creator ??
          this.url)
      : at;
  }

  /** This document's base before any `<base>` in it (HTML 2.4.1): the one
   *  `<Html>` was handed, but where that says no more than `about:blank`, and
   *  the document is one a creator or a navigation's initiator made, that
   *  one's (the about base URL), which the host does not know. */
  private _addressBase(): string {
    const handed = this._handle.base;
    if (handed && !(this.creator && /^about:blank(?:[?#]|$)/i.test(handed))) {
      return handed;
    }
    return this.creator ?? handed ?? this.url;
  }

  private _documentBase(doc: Document): string {
    const own = this._addressBase();
    // the page's: its first `<base href>` as the tree stands now, which a
    // script may have changed since `<Html>` last read it (HTML 2.4.1,
    // "dynamic changes to base URLs"), against the address it came from
    // — and where `<Html>` has worked none out yet, as a frame's realm has
    // none while the document it was written comes in, still its tree's:
    // an import map after a `<base href>` resolves against it
    const fallback = this._fallbackBase(doc);
    const base = DomUtils.findOne(
      (el) =>
        el.name === 'base' && el.attribs.href !== undefined && !isForeign(el),
      doc.children,
    );
    if (!base) return doc === this.document ? own : fallback;
    if (doc === this.document && !this._baseAllowed(base, base.attribs.href)) {
      return fallback;
    }
    try {
      const href = base.attribs.href.trim();
      // its query in the document's encoding (HTML's "encoding-parse a URL")
      const url =
        inEncoding(href, fallback, this._encodingOf(doc)) ??
        new URL(href, fallback).href;
      // a `data:` or `javascript:` base is none (HTML 2.4.1, "set the
      // frozen base URL")
      return /^(?:data|javascript):/i.test(url) ? fallback : url;
    } catch {
      return fallback;
    }
  }

  /** The address a frame's document came from, `about:srcdoc` for a
   *  `srcdoc` one, where `frames` hands its base; null for none. Where
   *  its document came from and not where its `location` is now: a
   *  `document.open()` or a `pushState` moves the one and keeps the
   *  document's policy container (HTML 8.4.2; 7.4.4), so a written
   *  `about:blank` that takes a realm of its own still has its parent's
   *  policies, `upgrade-insecure-requests` and `script-src` among them. */
  frameAddressOf(frame: Element): string | null {
    const doc = this._frames.get(frame);
    return (
      (doc && this._s.frameCameFrom.get(doc)) ??
      this._frameAt.get(frame) ??
      null
    );
  }

  frames(): FrameShown[] {
    const out: FrameShown[] = [];
    for (const frame of this._s.frameList) {
      if (!this._loadsFrame(frame)) continue;
      const document = this._frames.get(frame);
      let url = this._frameAt.get(frame) ?? 'about:blank';
      // a `srcdoc` document's base is the page's (HTML 4.8.5)
      if (url === 'about:srcdoc') url = this.url;
      if (!document) continue;
      // an `<embed>` that loaded nothing has nothing to draw, and nothing a
      // page could write in: it has no `contentDocument`
      if (frame.name === 'embed' && url === 'about:blank') continue;
      // an `about:blank` one resolves against what made it: a `<link>` a
      // script put in a frame it made asked for `style.css` as written,
      // and it failed (WPT's link-load-event-alt-002)
      const base = /^about:blank(?:[?#]|$)/i.test(url)
        ? this._fallbackBase(document)
        : undefined;
      out.push({
        frame,
        document,
        url,
        realm: this._s.realms.has(document),
        ...(base && { base }),
      });
    }
    return out;
  }

  /**
   * Whether an `<object>` or an `<embed>` shows its document as it stands,
   * in a view of its own, rather than the picture an image of it would be
   * (`DomShared.live`). A drawing with nothing to change it stays a picture,
   * which `object-fit` reaches and a mount over the box would not: one with
   * a script is live from the start, and one a page's script writes into is
   * from then on.
   */
  framed(element: Element): boolean {
    const document = this._frames.get(element);
    return !!document && this._s.live.has(document);
  }

  /** An `<object>`'s or an `<embed>`'s document has come to need showing as
   *  it stands: told as a change of an attribute nothing has, which builds
   *  the element's box, a frame now where it was an image. */
  private _goLive(doc: Document): void {
    const frame = this._frameOf.get(doc);
    if (!frame || (frame.name !== 'object' && frame.name !== 'embed')) return;
    if (!this._seams.drawsFrames || this._s.live.has(doc)) return;
    this._s.live.add(doc);
    if (this._loadsFrame(frame)) {
      this._tell(frame, {
        type: 'attributes',
        target: frame,
        attributeName: '-rx-framed',
      });
    }
  }

  /**
   * What the parser put in the document since the page's scripts began to
   * run (`HandleInternals.parserMade`), told as the DOM tells an insertion
   * (HTML 13.2.6.1, "insert an element at the adjusted insertion
   * location"): a record of each node, which the parser appended to a
   * parent already in the tree, for the page's mutation observers, and
   * each custom element connected, with what it holds, once. Not to
   * `<Html>`, whose parser made it. Null where there was nothing; where
   * there was, what the facade is told of it (`__mutated`) — but for what
   * the op that wrote it made, which the op's own return tells: whether the
   * document's `<body>` was among it, whose `on…` attributes the window's
   * handlers come to be as the parser sets them, after a head's scripts
   * listened (HTML 8.1.8.1); and the media elements it made or put a node
   * in, which select a source as the parser's insertion would have them
   * (4.8.11.5), as a list of ids.
   */
  private _noncesSwept = false;
  parserInserted(): { body: boolean; media: string } | null {
    // what the parser put before the body holds the document's rendering
    this._renderBlocking.parsed();
    const replaced = this._seams.handle.parserReplaced?.() ?? [];
    const made = this._seams.handle.parserMade?.();
    this._noteAutofocus(made ?? [], false);
    if (made?.length && this._policed(this.document)) this._judgeMade(made);
    // and the first time, what the parser made before the page's scripts
    // began, its nonces hidden as theirs are
    if (!this._noncesSwept) {
      this._noncesSwept = true;
      this._hideNonces(this.document.children);
    } else if (made?.length) this._hideNonces(made);
    if (this._disposed) return null;
    // the first time, the media the parser made before the page's scripts
    // began, which select a source before the first of them runs
    const media = new Set<number>();
    if (!this._mediaSwept) {
      this._mediaSwept = true;
      const walk = (nodes: readonly AnyNode[]): void => {
        for (const node of nodes) {
          // a template's content is in no document of its own yet
          if (!(node instanceof Element) || tagOf(node) === 'template') {
            continue;
          }
          if (MEDIA_TAGS.has(tagOf(node))) media.add(this.idOf(node));
          walk(node.children);
        }
      };
      walk(this.document.children);
    }
    // the links it made that ask for what no one else does, a prefetch, a
    // module or a preload of the page's own (`_preloadLink`), as a link a
    // script put in is: the first time, all of them before the scripts
    this._parsedLinks(this._linksSwept ? (made ?? []) : this.document.children);
    // and the details it made open, which tell `toggle` (`_parsedDetails`)
    this._parsedDetails(
      this._linksSwept ? (made ?? []) : this.document.children,
    );
    this._linksSwept = true;
    // and the frames it made with nothing to load hear their `load` as they
    // go in, before the script after them (`_parsedBlankFrames`)
    if (this._seams.drawsFrames) {
      this._parsedBlankFrames(
        this._framesSwept ? (made ?? []) : this.document.children,
      );
      this._framesSwept = true;
    }
    if (this._disposed) return null;
    if (!made?.length && !replaced.length) {
      return media.size ? { body: false, media: [...media].join(',') } : null;
    }
    const list = made ?? [];
    // what the parser put in a host or a shadow tree may change what a slot
    // is assigned, signalled as a script's insertion is (`_slotsMoved`)
    if (this._slotsWatched) {
      const parents = new Set<AnyNode>();
      for (const node of list) if (node.parent) parents.add(node.parent);
      for (const parent of parents) {
        this._slotsMoved(parent, { type: 'childList' } as HtmlChange);
      }
    }
    const fresh =
      this._custom || this._s.scopedHosts.size ? new Set<AnyNode>(list) : null;
    let body = false;
    let next = 0;
    // what the parser put in a selectedcontent in place of what it held,
    // told where it did it among what it made
    const replacedUpTo = (at: number): void => {
      while (next < replaced.length && replaced[next].at <= at) {
        const { target, removed, added } = replaced[next++];
        this._record(target, added, removed, null, null);
        if (fresh && this._custom && this._inDocument(target)) {
          for (const node of added) this._customLog('c', node);
        }
      }
    };
    for (let i = 0; i < list.length; i += 1) {
      replacedUpTo(i);
      const node = list[i];
      const parent = node.parent;
      if (!parent) continue;
      if (node instanceof Element && MEDIA_TAGS.has(tagOf(node))) {
        media.add(this.idOf(node));
      }
      if (parent instanceof Element && MEDIA_TAGS.has(tagOf(parent))) {
        media.add(this.idOf(parent));
      }
      if (
        node instanceof Element &&
        node.name === 'body' &&
        parent instanceof Element &&
        parent.parent === this.document
      ) {
        body = true;
      }
      if (this._observers.size) {
        this._queue(parent, {
          type: 'childList',
          target: parent,
          added: [node],
          removed: [],
          previous: node.prev,
          next: null,
          attributeName: null,
          oldValue: null,
        });
      }
      if (fresh && this._inDocument(parent)) {
        let above: AnyNode = parent;
        while (above instanceof ShadowRoot) above = above.host;
        if (!fresh.has(above)) {
          if (this._custom) this._customLog('c', node);
          this._noteScoped(node, this.document);
        }
      }
    }
    replacedUpTo(Infinity);
    return { body, media: [...media].join(',') };
  }

  /** Whether the media the parser made before the scripts began have been
   *  told to the page (`parserInserted`). */
  private _mediaSwept = false;

  /** Whether the links the parser made before the scripts began have been
   *  asked for (`parserInserted`). */
  private _linksSwept = false;
  private readonly _linksAsked = new WeakSet<Element>();

  /** Whether the frames the parser made before the scripts began have been
   *  looked at (`parserInserted`). */
  private _framesSwept = false;

  /**
   * Each `<iframe>` in what the parser made that has nothing to load, given
   * its `about:blank` and its `load` there and then, as a script's is as it
   * goes in (HTML 4.8.5, "process the iframe attributes" with
   * initialInsertion): before the script after it runs, so one that sets
   * the frame's `onload` hears only what a navigation brings it, as in
   * every engine (WPT's `form-double-submit-multiple-targets`), and an
   * `onload` attribute has run by then. A frame with something to load is
   * loaded once the parse has ended (`loadFrames`), as a document that
   * comes over a network comes after the scripts the parser meets.
   */
  private _parsedBlankFrames(nodes: readonly AnyNode[]): void {
    for (const node of nodes) {
      if (this._disposed) return;
      if (!(node instanceof Element) || tagOf(node) === 'template') continue;
      if (node.name !== 'iframe' || isForeign(node)) {
        this._parsedBlankFrames(node.children);
        continue;
      }
      const src = node.attribs.src?.trim();
      if (
        !this._frames.has(node) &&
        node.attribs.srcdoc === undefined &&
        (!src || /^about:blank(?:[?#]|$)/i.test(src))
      ) {
        this._frameIn(node);
      }
    }
  }

  /** Each details the parser made open, which tells `toggle` as its
   *  attribute's being set does (HTML 4.11.1, "the details element's
   *  attribute changed steps", run as the parser gives an element its
   *  attributes): in the page's own document as its parse goes on, and in a
   *  document `DOMParser` made, which no view draws. Once an element
   *  (`_detailsSeen`), so a later insertion tells nothing more. */
  private _parsedDetails(nodes: readonly AnyNode[]): void {
    for (const el of DomUtils.findAll(
      (n) => n.name === 'details' && n.attribs.open !== undefined,
      nodes as AnyNode[],
    )) {
      if (namespaceOf(el) !== XHTML_NS || this._detailsSeen.has(el)) continue;
      // a template's content is in no document
      let inert = false;
      for (let at = el.parent; at; at = at.parent) {
        if (at instanceof Element && tagOf(at) === 'template') inert = true;
      }
      if (inert) continue;
      this._detailsSeen.add(el);
      this._detailsToggle(el, 'closed');
    }
  }

  /** Each `<link>` in what the parser made, asked for as one a script puts
   *  in is (`_preloadLink`); a template's content is in no document. */
  private _parsedLinks(nodes: readonly AnyNode[]): void {
    for (const node of nodes) {
      if (this._disposed) return;
      if (!(node instanceof Element) || tagOf(node) === 'template') continue;
      if (node.name === 'link') {
        if (this._linksAsked.has(node)) continue;
        this._linksAsked.add(node);
        this._preloadLink(node);
      } else this._parsedLinks(node.children);
    }
  }

  /** The document's render-blocking element set (HTML 3.1.6), which the
   *  page's frames ask about (`renderBlocked`). */
  private readonly _renderBlocking = new RenderBlocking({
    document: () => this.document,
    url: () => this.url,
    xml: () => this._xml.has(this.document),
    resolve: (href, el) => this._resolve(href, el),
    mediaMatches: (query) => {
      try {
        return this._handle.matchMedia(query) === true;
      } catch {
        return false;
      }
    },
    scriptMade: (el) => this._forceAsync.has(el),
    connected: (el) => documentHolding(el) === this.document,
  });

  /** What an element fetches settled, or the script ran: it holds the
   *  document's rendering no more (HTML 3.1.6, "unblock rendering"). */
  renderUnblock(el: Element): void {
    this._renderBlocking.unblock(el);
  }
  /** Whether a fetch `el` makes now is render-blocking, as its resource
   *  timing entry says (`renderBlockingStatus`). */
  rendersBlockedBy(el: Element): boolean {
    return this._renderBlocking.blocksFetch(el);
  }

  /** Load the frames the document has, as a browser loads a frame as the
   *  parser meets it: those its markup has, where the browser draws frames
   *  and nothing has asked for them yet. */
  loadFrames(): void {
    if (this._disposed) return;
    this._framesLoaded = true;
    this._framesIn(this.document.children);
  }
  /** Whether the frames the markup has have been asked to load. */
  private _framesLoaded = false;
  /** The `<object>`s and `<embed>`s with no URL held to `object-src`. */
  private readonly _pluginsAsked = new WeakSet<Element>();

  private readonly _natives = new Map<number, NativeCanvas>();
  private readonly _byElement = new WeakMap<Element, NativeCanvas>();
  private _native(nid: number): NativeCanvas {
    let n = this._natives.get(nid);
    if (!n) {
      n = new NativeCanvas((id) => this._natives.get(id) ?? null);
      this._natives.set(nid, n);
    }
    return n;
  }
  /** SPIKE: the surface a native canvas is drawn on, once it has one. */
  nativeSurface(element: Element): unknown {
    const n = this._byElement.get(element);
    return n && !n.dropped ? n.ensure() : null;
  }

  /** The layer a native canvas's frames are drawn into, once it has one. */
  canvasLayer(element: Element): { readonly surface: unknown } | null {
    const n = this._byElement.get(element);
    const layer = n && !n.dropped ? n.layer : null;
    return layer?.surface ? layer : null;
  }

  /** A `<canvas>`'s pixels, where a script drew any. */
  canvas(element: Element): CanvasPixels | null {
    this._contexts.settle(element);
    return this._s.canvases.get(element) ?? null;
  }

  /** Whether a canvas's picture has nothing behind it show through. */
  canvasOpaque(element: Element): boolean {
    return this._gpu.opaque(element) ?? this._contexts.opaque(element);
  }

  /** The alpha number of a canvas's pixels as they are, read as nothing
   *  else is: no frame is asked for. */
  canvasAlpha(element: Element): number | undefined {
    // SPIKE: a native canvas's alpha is not read back; its shadow is kept
    if (this._byElement.has(element)) return 1;
    return this._s.canvases.get(element)?.alphaVersion;
  }

  /** Be told when a canvas's pixels change; answers the way to stop. */
  onCanvas(
    listener: (canvas: Element, rect?: number[] | null) => void,
  ): () => void {
    this._s.canvasListeners.add(listener);
    return () => this._s.canvasListeners.delete(listener);
  }

  /** Be told when a frame's document comes or goes; answers the way to
   *  stop. */
  onFrames(listener: () => void): () => void {
    this._s.frameListeners.add(listener);
    return () => this._s.frameListeners.delete(listener);
  }

  /**
   * A frame of this document's whose document runs in a realm of its own
   * pushed an entry (HTML 7.4.2.3.3) — of its own document's, `state`, or
   * of the next one it goes to, `away` — or goes to another in place of its
   * entry, `replace`: what the history its top-level traversable keeps
   * counts as the frame's (`__frameStepped`), with the entry's address, a
   * task later, since the frame's realm is in an op.
   */
  frameStepped(
    frame: Element,
    kind: 'state' | 'away' | 'replace',
    url: string,
  ): void {
    setTimeout(() => {
      if (this._disposed || !this.entries) return;
      this.entries.call('__frameStepped', [this.idOf(frame), kind, url]);
    }, 0);
  }

  /**
   * A frame's document has come to the end of its load in its own realm
   * (`drawsFrames`): the frame's `load`, in this one, then what the frame's
   * realm does once it was heard (its `pageshow`, `shown`), and only then
   * the page's own `load`, which the frame held.
   * The frame's document is completely loaded by then, as HTML's "the end"
   * has it before its container is told: run after the page's `load`, a
   * `location.href` its handler set on the frame found the frame's document
   * still loading, and replaced its entry where every browser pushes one.
   */
  frameLoaded(frame: Element, shown?: () => void): void {
    const told = !this._disposed && this.entries !== null;
    if (told) this.entries!.call('__fire', [this.idOf(frame), 'load']);
    shown?.();
    if (told && !this._disposed) this._frameDone(frame);
  }

  /** The frames whose document is on its way, which hold the page's own
   *  `load` until theirs (HTML 7.4.5, "delay the load event"). */
  private _framesLoading = new Set<Element>();
  /** The frames whose navigation's response is still on its way, by the
   *  load that asked for it: what `stop()` or a traversal aborts (HTML
   *  7.2.6.10), where a document that has come is left to finish. */
  private readonly _frameFetches = new WeakMap<Element, number>();
  /** Told once no frame in the document is loading. */
  onFramesLoaded: (() => void) | null = null;
  /** Whether a frame in the document is still loading its document, or a
   *  media element its source (`_mediaDelaying`): either holds `load`. */
  get framesLoading(): boolean {
    for (const frame of this._framesLoading) {
      if (!this._loadsFrame(frame)) this._framesLoading.delete(frame);
    }
    return this._framesLoading.size > 0 || this._mediaDelaying.size > 0;
  }
  /** The frames whose first `javascript:` URL is still to run, by the load
   *  it was sent with (`framePlanned`). */
  private readonly _javascriptFirst = new WeakMap<Element, number>();
  private _frameDone(frame: Element): void {
    if (!this._framesLoading.delete(frame)) return;
    if (!this.framesLoading) this.onFramesLoaded?.();
  }

  /** What each `<object>` came to represent (HTML 4.8.7): its fallback
   *  content, or what it names. One with neither is still deciding. */
  private _objectShows = new WeakMap<Element, 'fallback' | 'content'>();
  /** The `<object>`s and `<embed>`s inside an `<object>` still deciding,
   *  by that `<object>`, loaded once it shows its fallback. */
  private _insideDeciding = new Map<Element, Set<Element>>();

  /** An `<object>` came to represent its fallback or what it names: what
   *  waits inside it loads, or never will. */
  private _objectShown(object: Element, shows: 'fallback' | 'content'): void {
    this._objectShows.set(object, shows);
    const inside = this._insideDeciding.get(object);
    if (!inside) return;
    this._insideDeciding.delete(object);
    if (shows === 'content') return;
    for (const frame of inside) this._frameIn(frame);
  }

  /**
   * Whether an `<object>` or an `<embed>` loads where it is: not inside a
   * media element, nor inside an `<object>` that represents what it names
   * rather than its fallback (HTML 4.8.6 and 4.8.7). One inside an
   * `<object>` still deciding waits for it.
   */
  private _plugInLoads(frame: Element): boolean {
    for (let at = frame.parent; at instanceof Element; at = at.parent) {
      if (isForeign(at)) continue;
      const tag = at.name;
      if (tag === 'video' || tag === 'audio') return false;
      if (tag !== 'object') continue;
      const shows = this._objectShows.get(at) ?? this._objectDeciding(at);
      if (shows === 'content') return false;
      if (shows === 'deciding') {
        let inside = this._insideDeciding.get(at);
        if (!inside) this._insideDeciding.set(at, (inside = new Set()));
        inside.add(frame);
        return false;
      }
    }
    return true;
  }

  /** An `<object>` whose `data` could not be had: it shows its fallback,
   *  and hears `error` in a task, as HTML's fetch failing tells it. */
  private _objectFailed(object: Element): void {
    this._objectShown(object, 'fallback');
    setTimeout(() => {
      if (this._disposed) return;
      this.entries?.call('__fire', [this.idOf(object), 'error']);
      this._frameDone(object);
    }, 0);
  }

  /** What an `<object>` no outcome was noted for represents now: one that
   *  is loading is deciding, one that holds a document what it names, and
   *  any other its fallback. */
  private _objectDeciding(
    object: Element,
  ): 'fallback' | 'content' | 'deciding' {
    if (this._frameFetches.has(object) || this._framesLoading.has(object)) {
      return 'deciding';
    }
    return this._frames.has(object) ? 'content' : 'fallback';
  }
  /** The media elements whose "delaying-the-load-event flag" is set (HTML
   *  4.8.11.5), as the page's realm says (`mediaDelay`). */
  private _mediaDelaying = new Set<Element>();
  /** A media element's flag set or cleared: the last that holds `load`
   *  lets it go in a task, since the realm says so from inside an op. */
  private _mediaDelay(el: Element, on: boolean): void {
    if (on) {
      this._mediaDelaying.add(el);
      return;
    }
    if (!this._mediaDelaying.delete(el) || this.framesLoading) return;
    setTimeout(() => {
      if (!this._disposed && !this.framesLoading) this.onFramesLoaded?.();
    }, 0);
  }

  /** The frames a view of the page follows (`FramePage`), each with how
   *  many do. */
  private _frameViews = new Map<Element, number>();
  /** The `load` each document of this realm's in an `<iframe>` owes the
   *  frame, until the view that draws it says it is loaded
   *  (`frameViewLoaded`). */
  private _loadsOwed = new WeakMap<Document, () => void>();
  /** The frames whose document owes its `load` and that no view follows
   *  yet, asked again after a paint whether the page mounts one
   *  (`_awaitView`). */
  private _viewsAwaited = new Set<Element>();

  /**
   * A view of the page follows a frame for as long as the page mounts one
   * over it, and draws whatever document the frame shows: one of this
   * realm's has its `load` wait for that view to have all it asked for in,
   * since only a view asks for its images and its sheets. Answers the way to
   * stop following.
   */
  followFrame(frame: Element): () => void {
    this._frameViews.set(frame, (this._frameViews.get(frame) ?? 0) + 1);
    this._viewsAwaited.delete(frame);
    return () => {
      const left = (this._frameViews.get(frame) ?? 1) - 1;
      if (left > 0) {
        this._frameViews.set(frame, left);
        return;
      }
      this._frameViews.delete(frame);
      // a view goes as React commits, where no page code runs
      void Promise.resolve().then(() => this._awaitView(frame));
    };
  }

  /** The view of a frame's document of this realm's has it loaded, all it
   *  asked for in: the frame's `load`, where it waited for it. */
  frameViewLoaded(doc: Document): void {
    const owed = this._loadsOwed.get(doc);
    if (!owed) return;
    this._loadsOwed.delete(doc);
    owed();
  }

  /**
   * Whether an `<iframe>`'s document of this realm's has its `load` wait
   * for a view (HTML 13.2.7, "the end"): one follows the frame, or the page
   * mounts one over it, or may once it has laid out what changed
   * (`HtmlViewNode.mountsEmbedded`). One the page mounts nothing over — not
   * rendered, or refused a mount — has nothing on its way, and a host that
   * mounts its own views over frames (`framesFollowed`) says nothing of
   * what they asked for.
   */
  private _waitsForView(frame: Element): boolean {
    if (frame.name !== 'iframe' || !this._seams.framesFollowed) return false;
    if (this._frameViews.has(frame)) return true;
    const mounts = this._seams.handle.mountsEmbedded?.(frame);
    if (!mounts && mounts !== null) return false;
    this._viewsAwaited.add(frame);
    return true;
  }

  /** A frame whose document waits for a view no one follows it with yet:
   *  still awaited where the page mounts one, or may, and loaded now where
   *  it mounts none. A frame out of the document hears nothing. */
  private _awaitView(frame: Element): void {
    this._viewsAwaited.delete(frame);
    const doc = this._frames.get(frame);
    if (!doc || !this._loadsOwed.has(doc) || this._frameViews.has(frame)) {
      return;
    }
    if (!this._inDocument(frame)) {
      this._loadsOwed.delete(doc);
      return;
    }
    const mounts = this._seams.handle.mountsEmbedded?.(frame) ?? false;
    if (mounts === false) this.frameViewLoaded(doc);
    else this._viewsAwaited.add(frame);
  }

  /**
   * The viewports the facade watches (`rendering`), by the id of the
   * document each is of — this one's, 1, and those of the page realm's
   * frames it made windows for — each with what it was last answered, and
   * whether the facade was woken since it last asked.
   */
  private _viewports = new Map<number, string>([[1, '']]);
  /** Whether a page listens for what a pointer's moves make: until one
   *  does `<Html>` tells it nothing of them (`noteHeard`). */
  movesHeard = false;
  /** Whether a page listens for what an animation or a transition tells,
   *  or has asked for its animations: until it does, `<Html>` runs no frame
   *  of an animation that draws nothing (`HtmlViewNode._drawsNothing`). */
  cssEventsHeard = false;
  /** The element the last of the pointer's events was told at. */
  private _under: Element | null = null;
  /** What the pointer is over and around it, once a kind (`pointers.ts`),
   *  and how far up that a removal has moved it, or -1. */
  private _pointerChains: (Element[] | null)[] = [null, null];
  private _pointerCut = [-1, -1];
  private _viewportsWoken = false;

  /** `<Html>` painted (`ScriptRunner.painted`): the facade is woken for a
   *  frame where a viewport it watches is another size, or answers a media
   *  query from anything else, than it was last told — a pane resized, an
   *  `<iframe>`'s box the page laid out again — so that the frame runs its
   *  resize steps and reports its media queries (HTML's "update the
   *  rendering") whether or not anything else asked for one. */
  /** The pointer did not move and what is under it may have: told as the
   *  boundary events it comes to, as a browser's fake move is
   *  (`MouseEventManager`'s), where a page listens for them, and `:hover`
   *  moved with it whether or not one does. */
  askUnder(): void {
    if (this._disposed || !this.entries) return;
    // what `:hover` matches follows it whether or not a page listens, as a
    // browser's hover follows a layout under a still pointer
    if (!this.movesHeard) {
      this._seams.handle.hoverAgain?.();
      return;
    }
    const el = this._seams.handle.pointerElement?.() ?? null;
    if (!el || el === this._under) return;
    this.dispatch({
      ...NO_MODIFIERS,
      type: 'mouseover',
      target: el,
      cancelable: false,
    });
    this._seams.handle.hoverAgain?.();
  }

  /** The reader's selection moved, which a page that listens hears as it
   *  moves and not only as it next reads it. */
  askSelection(): void {
    if (this._disposed || !this.entries || !this._selectionHeard) return;
    const key = this._seams.handle.selectionKey?.() ?? '';
    if (key === this._selectionSeen) return;
    this._selectionSeen = key;
    this.entries.call('__selectionMoved', null);
  }
  private _selectionHeard = false;
  /** Whether the page's frame has its first contentful paint still to
   *  mark (`paintTiming`), and what it was last answered. */
  private _paintsOwed = false;
  private _paintsSeen: 0 | 1 | 2 = 0;
  /**
   * Largest Contentful Paint (`lcp`): whether candidates are still looked
   * for, the content each element was a candidate with (an image's URL, ''
   * for its text), each considered once whatever it later becomes, the
   * largest reported, and when each candidate not yet reported was first
   * found painted, which an image's `loadTime` is. The boxes are walked
   * again only where `contentKey` moved (`_lcpWalk`).
   */
  private _lcpOn = true;
  private _lcpSeen = new WeakMap<Element, Set<string>>();
  private _lcpLargest = 0;
  private _lcpFound = new WeakMap<Element, Map<string, number>>();
  private _lcpWalked: {
    key: string;
    found: { el: Element; url: string; size: number }[];
  } | null = null;
  /** Whether a candidate is waiting for the page's next frame to report. */
  private _lcpOwed = false;

  /** What the document paints that Largest Contentful Paint counts, walked
   *  again only where its key moved; each candidate's first sighting is
   *  noted. */
  private _lcpWalk(): { el: Element; url: string; size: number }[] {
    const key = this._handle.contentKey?.() ?? '';
    if (key && this._lcpWalked?.key === key) return this._lcpWalked.found;
    const found = this._handle.contentCandidates?.() ?? [];
    // a layout the walk itself did moves the key: what it answers is the
    // key after it
    this._lcpWalked = { key: this._handle.contentKey?.() ?? '', found };
    const at = performance.now();
    for (const c of found) {
      if (this._lcpSeen.get(c.el)?.has(c.url)) continue;
      let times = this._lcpFound.get(c.el);
      if (!times) this._lcpFound.set(c.el, (times = new Map()));
      if (!times.has(c.url)) times.set(c.url, at);
    }
    return found;
  }

  /** Whether a candidate not yet considered paints larger than the largest
   *  reported, which a frame reports (`lcp`). */
  private _lcpWaiting(): boolean {
    if (!this._lcpOn) return false;
    // a candidate is something painted, and a layout owed is a paint to
    // come, which asks again (`painted`): walked now, the boxes are laid
    // out from a timer while the page is still changing them
    if (this._handle.layoutPending?.()) return false;
    for (const c of this._lcpWalk()) {
      if (c.size <= this._lcpLargest) continue;
      if (!this._lcpSeen.get(c.el)?.has(c.url)) return true;
    }
    return false;
  }

  /** The largest of the candidates this frame paints for the first time,
   *  where it is larger than every one before (Largest Contentful Paint 1,
   *  3.4, one entry a frame), as `[id, size, url, loadTime]`; every one of
   *  them is considered, and none is again. */
  private _lcpTake(): [number, number, string, number] | null {
    this._lcpOwed = false;
    if (!this._lcpOn) return null;
    let best: { el: Element; url: string; size: number } | null = null;
    for (const c of this._lcpWalk()) {
      let seen = this._lcpSeen.get(c.el);
      if (seen?.has(c.url)) continue;
      if (!seen) this._lcpSeen.set(c.el, (seen = new Set()));
      seen.add(c.url);
      if (c.size > this._lcpLargest && (!best || c.size > best.size)) {
        best = c;
      }
    }
    if (!best) return null;
    this._lcpLargest = best.size;
    const loaded = best.url
      ? (this._lcpFound.get(best.el)?.get(best.url) ?? performance.now())
      : 0;
    return [this.idOf(best.el), best.size, best.url, loaded];
  }
  /** Whether a page listens for `slotchange` anywhere: from then on each
   *  change is asked what it did to slot assignment (`_slotsMoved`). */
  private _slotsWatched = false;
  /** Each shadow root's slots and what each was assigned, as a page last
   *  saw them; a root not here was empty. */
  private _slotsTold = new WeakMap<
    ShadowRoot,
    Map<Element, readonly ChildNode[]>
  >();
  /** The slots a change signalled (DOM 4.2.2.5, "signal a slot change"),
   *  each once, for the page's next mutation observer microtask. */
  private _signalSlots: Element[] = [];
  private _selectionSeen = '';

  /** The screen's posture: the devices seam's, else what `<Html foldingScreen>`
   *  says, else continuous (Device Posture API, 2). */
  private _posture(): 'continuous' | 'folded' {
    const told =
      this._seams.devices?.posture?.() ??
      this._seams.handle.displayShape?.()?.posture;
    if (this._postureSeen === null) this._postureSeen = told ?? 'continuous';
    return told === 'folded' ? 'folded' : 'continuous';
  }
  /** The posture the page was last told of, null before it asked. */
  private _postureSeen: 'continuous' | 'folded' | null = null;

  /** How the screen is turned, as `type angle` (Screen Orientation, 5): what
   *  the top-level document's `<Html screenOrientation>` says, else a
   *  desktop's display, landscape at its natural angle. Every document of a
   *  tree is on the one screen. */
  private _screenOrientation(): string {
    const top = this._topOf(this.document);
    const handle = (this._s.drawn.get(top) ??
      this._seams.handle) as HostSeams['handle'];
    const told = handle.screenOrientation?.() ?? null;
    const angle = orientationAngle(told);
    return angle === null ? 'landscape-primary 0' : `${told!.type} ${angle}`;
  }
  /** The orientation this realm last read or was told of. */
  private _screenSeen = '';

  /** The screen turned: each realm of the tree that has read how it is
   *  turned is told, and fires `change` at its `screen.orientation`
   *  (Screen Orientation, "screen orientation change steps"). */
  screenTurned(): void {
    for (const host of [...this._s.screenReaders]) host._tellScreen();
  }
  private _tellScreen(): void {
    if (this._disposed || !this.entries) return;
    const now = this._screenOrientation();
    if (now === this._screenSeen) return;
    this._screenSeen = now;
    this.entries.call('__screenOrientation', now);
  }

  renderingMoved(): void {
    if (this._disposed || !this.entries) return;
    // a posture `<Html foldingScreen>` moved, which no seam's watcher tells,
    // and which a paint is the first to show
    if (this._postureSeen !== null && this._posture() !== this._postureSeen) {
      this._postureSeen = this._posture();
      this.entries.call('__devicePosture', null);
    }
    if (this._viewportsWoken) return;
    // a focus whose element lost what took it, which the next rendering
    // update fixes up (`focusFixup`)
    // and so is one told that nothing took, whose element is no focusable
    // area any more: a host its `:focus` made `display: none` before any
    // stop was mounted for it
    const owed = this._waitingFocus();
    if (
      this._handle.focusLost?.() ||
      (owed &&
        this._ownerOf(owed) === this.document &&
        this._focusableArea(owed, false) === 0)
    ) {
      this._viewportsWoken = true;
      this.entries.call('__rendering', null);
      return;
    }
    // what the page's first paints are marked by, which only a paint
    // moves, and nothing else wakes a frame for
    if (this._paintsOwed) {
      const state = this._handle.paintTiming?.() ?? 0;
      if (state > this._paintsSeen) {
        this._paintsSeen = state;
        this._viewportsWoken = true;
        this.entries.call('__rendering', null);
        return;
      }
    }
    // a candidate for Largest Contentful Paint the page has yet to hear of,
    // which only a paint shows
    if (!this._lcpOwed && this._lcpWaiting()) {
      this._lcpOwed = true;
      this._viewportsWoken = true;
      this.entries.call('__rendering', null);
      return;
    }
    for (const [id, was] of this._viewports) {
      if (this._viewportKey(id) === was) continue;
      this._viewportsWoken = true;
      this.entries.call('__rendering', null);
      return;
    }
    const seen = this._intersecting;
    if (seen && this._intersections(seen.query) !== seen.answer) {
      this._viewportsWoken = true;
      this.entries.call('__rendering', null);
      return;
    }
    // the boxes the page's resize observers measure, laid out or scrolled
    // since their last frame
    // — once what is owed is laid out, where it can be: a frame now would
    // lay it out, in the middle of a drag's step, so it is asked again a
    // little later, when the layout has most likely come, and woken then
    // whatever is owed, since a layout that paints nothing asks nothing
    this._resizeMoved(false);
  }

  /** This realm's view painted: what another realm of the tree measures
   *  through it, a frame's observers the top viewport, may have moved. */
  othersPainted(): void {
    for (const host of this._s.observing) {
      if (host !== this) host.intersectionsMoved();
    }
  }

  /** Whether what this realm's intersection observers measure moved, which
   *  wakes a frame. */
  intersectionsMoved(): void {
    if (this._disposed || !this.entries || this._viewportsWoken) return;
    const seen = this._intersecting;
    if (seen && this._intersections(seen.query) !== seen.answer) {
      this._viewportsWoken = true;
      this.entries.call('__rendering', null);
    }
  }

  /** Whether the boxes the page's resize observers measure were laid out
   *  or scrolled since their last frame, which a frame is asked for;
   *  `late` where a layout owed has been waited for already. */
  private _resizeMoved(late: boolean): void {
    if (this._disposed || !this.entries || this._viewportsWoken) return;
    if (!this._resizeWatched || !this._looked || this._viewportHeld()) return;
    if (!late && this._handle.geometryOwed?.()) {
      if (this._resizeLater) return;
      this._resizeLater = setTimeout(() => {
        this._resizeLater = null;
        this._resizeMoved(true);
      }, 32);
      return;
    }
    if ((this._handle.geometryKey?.() || '') === this._looked) return;
    this._viewportsWoken = true;
    this.entries.call('__rendering', null);
  }
  private _resizeLater: ReturnType<typeof setTimeout> | null = null;

  /** Whether the page's `ResizeObserver`s watch anything, as their last
   *  frame said (`geometry`). */
  private _resizeWatched = false;
  /** What `:navigation-source` matches, where a navigation is going on
   *  that an element started. */
  private _navigationSource: Element | null = null;

  /**
   * What the page's intersection observers asked at their last frame, and
   * what it was answered: after each paint it is asked again
   * (`renderingMoved`), and the facade woken for a frame where the answer
   * moved — a layout that moved a target, a scroll inside the document, an
   * image come in — as nothing else would wake it for one.
   */
  private _intersecting: { query: string; answer: string } | null = null;

  /**
   * Each observer's targets measured against its root (`intersectionsOf`):
   * `query` is a JSON list, an observer an entry, of its root's id (0 for
   * the viewport), its `scrollMargin` as it serializes and its targets'
   * ids. An observer a line: its root's rectangle, or '' for the viewport,
   * then each target's, `;` before each — its bounding box and the part
   * of it shown, in CSS pixels in the document's coordinates, or the box
   * alone where none of it is, or '' where it has no box or is not in the
   * root.
   */
  private _intersections(query: string): string {
    const handle = this._seams.handle;
    const observers = JSON.parse(query) as [
      number,
      string,
      number[],
      number?,
    ][];
    const rect = (r: Rect) => `${r.x},${r.y},${r.width},${r.height}`;
    return observers
      .map(([rootId, margin, ids, docId]) => {
        const rootDoc = docId ? this._nodes.get(docId) : null;
        if (rootDoc instanceof Document && rootDoc !== this.document) {
          return this._inFrameDocument(rootDoc, ids, marginLengths(margin));
        }
        // the implicit root of a frame's realm is the top-level document's
        // viewport (3.2.8): every target is measured through the frames to
        // it, and its root told as its size and scroll, `T`, or `X` where
        // this realm is no origin-domain of the top's, whose root bounds
        // are null — numbers, either way, and nothing of its document
        if (
          !rootId &&
          !rootDoc &&
          this.frameParent &&
          this._s.frameOf.has(this.document)
        ) {
          let top: DomHost = this;
          while (top.frameParent) top = top.frameParent;
          const v = top._seams.viewport();
          const head = `${this.sameOriginDomainWith(top) ? 'T' : 'X'}${v.width},${v.height},${v.scrollX},${v.scrollY}`;
          const lengths = marginLengths(margin);
          const parts = ids.map((id) => {
            const el = this._nodes.get(id);
            return el instanceof Element
              ? this._throughFrames(el, lengths)
              : '';
          });
          return [head, ...parts].join(';');
        }
        // the viewport for 0; a root no longer here measures nothing
        const root = rootId ? this._nodes.get(rootId) : null;
        const elements = ids.map((id) => {
          const el = this._nodes.get(id);
          return el instanceof Element ? el : null;
        });
        const lengths = marginLengths(margin);
        // a target in another document than this realm's is measured in
        // the view that draws it and through the frames above it, with the
        // viewport for its root (3.2.8, the implicit root); an element of
        // this document is the root of no target of another
        const own = elements.map((el) =>
          el && this._ownerOf(el) !== this.document ? null : el,
        );
        // a shape in an inline `<svg>` has no box of the document's, so the
        // outermost `<svg>` is measured, and what it shows cuts the shape
        // where its matrices draw it
        const measured = own.map((el) => el && svgStandIn(el));
        const found =
          root === null || root instanceof Element
            ? handle.intersectionsOf?.(measured, root, lengths)
            : null;
        if (!found) return ';'.repeat(ids.length);
        const measure = measured.some((m, i) => m !== own[i])
          ? (handle as Partial<HandleInternals>).svgMeasure?.()
          : undefined;
        const parts = found.targets.map((t, i) => {
          const el = elements[i];
          // with the document for the root, a frame's target is in none
          // (WPT's cross-document-root)
          if (el && own[i] === null) {
            return root === null && !rootDoc
              ? this._throughFrames(el, lengths)
              : '';
          }
          // a shape in the `<svg>` that is the root has nothing around it
          // to cut it before the root's rectangle, which the facade cuts
          const inRoot = !!el && measured[i] === root && root !== el;
          if (!t && !inRoot) return '';
          let box: Rect | null = t?.rect ?? null;
          let shown = t?.shown ?? null;
          if (el && measured[i] !== el) {
            const drawn = measure ? svgAnswer('drawn', el, measure, 0) : null;
            box = drawn
              ? { x: drawn[0], y: drawn[1], width: drawn[2], height: drawn[3] }
              : null;
            shown =
              box && inRoot ? box : box && shown ? meet(box, shown) : null;
          }
          if (!box) return '';
          return shown ? `${rect(box)},${rect(shown)}` : rect(box);
        });
        return [found.root ? rect(found.root) : '', ...parts].join(';');
      })
      .join('\n');
  }

  /**
   * An observer whose root is a frame's document (Intersection Observer,
   * 3.2.8): its viewport, the frame's content box, is the root, `D` and its
   * size; each target is measured in the view that draws it, in that
   * viewport's coordinates, and one in another document is in none.
   */
  private _inFrameDocument(
    doc: Document,
    ids: number[],
    margin: MarginLength[] | null,
  ): string {
    const rect = (r: Rect) => `${r.x},${r.y},${r.width},${r.height}`;
    const view = this._s.drawn.get(doc) as
      (HtmlHandle & Partial<HandleInternals>) | undefined;
    const elements = ids.map((id) => {
      const el = this._nodes.get(id);
      return el instanceof Element && this._ownerOf(el) === doc ? el : null;
    });
    const found = view?.intersectionsOf?.(elements, null, margin);
    const size = this._frameSize(doc);
    const head = `D${size.width},${size.height}`;
    if (!view || !found) return [head, ...ids.map(() => '')].join(';');
    const scroll = view.viewportScroll?.() ?? { x: 0, y: 0 };
    const moved = (r: Rect): Rect => ({
      ...r,
      x: r.x - scroll.x,
      y: r.y - scroll.y,
    });
    const parts = found.targets.map((t, i) =>
      !elements[i] || !t
        ? ''
        : t.shown
          ? `${rect(moved(t.rect))},${rect(moved(t.shown))}`
          : rect(moved(t.rect)),
    );
    return [head, ...parts].join(';');
  }

  /**
   * A target in a frame's document, with the viewport for its root
   * (Intersection Observer, 3.2.8): `F` and its bounding box in its own
   * viewport's coordinates, then where that viewport's corner is in this
   * realm's document, then what the frames above it and the boxes around
   * them leave of it, in this realm's document's coordinates, as a target
   * of this document's has it — for the root and its margin, which are
   * the realm's, to cut. '' where no view draws it or a frame above it is
   * in none, and no part shown where a frame above it shows none of it.
   */
  private _throughFrames(el: Element, margin: MarginLength[] | null): string {
    const rect = (r: Rect) => `${r.x},${r.y},${r.width},${r.height}`;
    let doc = this._ownerOf(el);
    const view = (
      doc === this.document ? this._seams.handle : this._s.drawn.get(doc)
    ) as (HtmlHandle & Partial<HandleInternals>) | undefined;
    const target = view?.intersectionsOf?.([el], null, margin)?.targets[0];
    if (!view || !target) return '';
    const scroll = view.viewportScroll?.() ?? { x: 0, y: 0 };
    const box = {
      x: target.rect.x - scroll.x,
      y: target.rect.y - scroll.y,
      width: target.rect.width,
      height: target.rect.height,
    };
    // in the coordinates of the viewport of `doc`, as it goes up
    let shown: Rect | null = target.shown
      ? {
          ...target.shown,
          x: target.shown.x - scroll.x,
          y: target.shown.y - scroll.y,
        }
      : null;
    let ox = 0;
    let oy = 0;
    for (let depth = 0; depth < 16; depth++) {
      const frame = this._s.frameOf.get(doc);
      // a window's own document, a popup's, has its own viewport for the
      // implicit root, as Chromium measures it (WPT's
      // target-in-different-window)
      if (!frame && depth === 0) {
        return shown ? `F${rect(box)},0,0,${rect(shown)}` : `F${rect(box)},0,0`;
      }
      if (!frame) return '';
      // the document it is in, which from a frame's realm may be no
      // document this realm knows: the page's, at the top of the tree
      let parent = this._ownerOf(frame);
      if (parent === this.document) {
        let at: AnyNode = frame;
        while (at.parent) at = at.parent;
        if (at instanceof Document) parent = at;
      }
      // to the top-level document, which is this realm's own but where the
      // realm is a frame's: its view is the top realm's
      const top = !this._s.frameOf.has(parent);
      let topHost: DomHost = this;
      while (top && topHost.frameParent) topHost = topHost.frameParent;
      const parentView = (
        parent === this.document
          ? this._seams.handle
          : (this._s.drawn.get(parent) ??
            (top && topHost.document === parent
              ? topHost._seams.handle
              : undefined))
      ) as (HtmlHandle & Partial<HandleInternals>) | undefined;
      const at = parentView?.intersectionsOf?.([frame], null, margin)
        ?.targets[0];
      const style = parentView?.computedStyle(frame, null);
      if (!parentView || !at || !style) return '';
      const px = (name: string): number => parseFloat(style[name] ?? '') || 0;
      // its content box is the viewport the document below is drawn in
      const left = px('border-left-width') + px('padding-left');
      const topEdge = px('border-top-width') + px('padding-top');
      // where it was laid out, where a transform draws it elsewhere: its
      // drawn bounds through a perspective can reach far past the viewer,
      // and what shows of it is cut by `at.shown` all the same
      const base = at.laid ?? at.rect;
      // and a matrix that flattens it to no area shows nothing of it, a
      // turn edge-on (WPT's transformed-iframe-003)
      const flat = !!at.flat;
      const content = {
        x: base.x + left,
        y: base.y + topEdge,
        width: Math.max(
          0,
          base.width - left - px('border-right-width') - px('padding-right'),
        ),
        height: Math.max(
          0,
          base.height -
            topEdge -
            px('border-bottom-width') -
            px('padding-bottom'),
        ),
      };
      shown =
        shown && at.shown && !flat
          ? meet(
              meet(
                { ...shown, x: shown.x + content.x, y: shown.y + content.y },
                content,
              ),
              at.shown,
            )
          : null;
      ox += content.x;
      oy += content.y;
      if (top) {
        const head = `F${rect(box)},${ox},${oy}`;
        return shown ? `${head},${rect(shown)}` : head;
      }
      const s = parentView.viewportScroll?.() ?? { x: 0, y: 0 };
      if (shown) shown = { ...shown, x: shown.x - s.x, y: shown.y - s.y };
      ox -= s.x;
      oy -= s.y;
      doc = parent;
    }
    return '';
  }

  /** Whether what the page hears of its viewport waits: its `resize`, its
   *  media query lists' `change` and its `ResizeObserver`s, each of which
   *  finds what it last found (`HtmlViewNode.viewportHeld`). The frame
   *  still comes, for what its intersection observers measure against, and
   *  what the page reads stays what is there. */
  private _viewportHeld(): boolean {
    return this._seams.handle.viewportHeld?.(this.entries?.busy ?? 0) ?? false;
  }

  /** What a document's viewport is now, as `rendering` answers it: its
   *  width and height in CSS pixels, then what its media queries are
   *  answered from. */
  private _viewportKey(id: number): string {
    const v = this._seams.viewport();
    if (id === 1) {
      const media = this._seams.handle.mediaEnvironment?.() ?? '';
      return `${v.width} ${v.height} ${v.dpr} ${media}`;
    }
    const doc = this._nodes.get(id);
    if (!(doc instanceof Document) || !this._frameOf.has(doc)) return '0 0';
    const size = this._frameSize(doc);
    return `${size.width} ${size.height} ${v.dpr} ${this._frameScheme(doc)}`;
  }

  /** The view a point of a document's viewport is hit-tested in, and that
   *  viewport: the realm's own for 0, else the view that draws a frame's
   *  document the realm runs. Null where the document has none — one no
   *  frame shows, `createHTMLDocument`'s — or no root element to hit
   *  (CSSOM View 6, `elementFromPoint`'s step 1). */
  private _pointView(id: number): {
    handle: HtmlHandle & Partial<HandleInternals>;
    v: ReturnType<HostSeams['viewport']>;
  } | null {
    const doc = id ? this._nodes.get(id) : this.document;
    if (!(doc instanceof Document)) return null;
    if (!doc.children.some((n) => n.type === 'tag')) return null;
    if (doc === this.document) {
      return { handle: this._handle, v: this._seams.viewport() };
    }
    const handle = this._s.drawn.get(doc);
    const viewport = this._s.drawnViewports.get(doc);
    if (!handle || !viewport) return null;
    return { handle, v: viewport() };
  }

  /** Whether a media query holds for a frame's document that runs in this
   *  realm: at its viewport, its frame's content box, as its styles are
   *  worked out (`_frameComputed`), in the look a frame is styled in. */
  private _frameMedia(doc: Document, query: string): boolean {
    const size = this._frameSize(doc);
    const page = this._seams.viewport();
    return mediaMatches(
      [parseMediaQuery(query)],
      size.width,
      this._frameScheme(doc),
      size.height,
      page.dpr,
      false,
      true,
      this._screen(),
    );
  }

  /** The screen a frame's document's `device-width` and its kin are
   *  answered from: the page's, which its `screen.width` reads, and which
   *  is the page's viewport. */
  private _screen(): { width: number; height: number } {
    const page = this._seams.viewport();
    return { width: page.width, height: page.height };
  }

  /**
   * The targets the realm's next scroll steps tell, in the order they
   * scrolled, each once (CSSOM View, "pending scroll event targets"): a
   * scroll container in a document this realm runs, or the document of a
   * frame with no realm of its own, whose pane scrolled. Taken whole by the
   * `scrolls` op, so a scroll made as they are told waits for the steps of
   * the rendering update after.
   */
  private _scrollsPending: (Element | Document)[] = [];
  scrollPending(target: Element | Document): void {
    if (!this._scrollsPending.includes(target)) {
      this._scrollsPending.push(target);
    }
  }
  /** The targets whose `scroll` the realm has told (`scrolls`), whose
   *  `scrollend` the runner owes a frame on. */
  onScrollsTold: ((told: (Element | Document)[]) => void) | null = null;

  /** The documents this realm runs that owe CSS events (`cssOwed`), which
   *  the `cssEvents` op takes. */
  private _cssOwing = new Set<Document>();
  cssOwed(document: Document): void {
    this._cssOwing.add(document);
  }
  /** The frames' documents this realm runs and draws, with no realm of
   *  their own, whose last remembered sizes its resize step takes
   *  (`rememberSizes`): their views take none at a paint, as a document
   *  whose scripts run does not. */
  readonly framesRun = new Set<Document>();
  /** Whether a document this realm runs owes CSS events. */
  get cssOwing(): boolean {
    return this._cssOwing.size > 0;
  }
  /** Whether the CSS events wait for the scripts the parser met, which a
   *  browser runs before its first rendering update: `<Html>` draws a
   *  document, and starts its animations, before any of them
   *  (`ScriptRunner.parsed`). */
  cssHeld = true;

  /**
   * Documents in the order HTML's rendering update walks them (8.1.7.3,
   * "docs"): this realm's own first, then each frame's by its frame
   * element's place in the tree, a frame's before the frames in it.
   */
  private _inDocOrder<T extends { document: Document }>(items: T[]): T[] {
    const chain = (doc: Document): Element[] => {
      const out: Element[] = [];
      for (let at: Document | undefined = doc; at && at !== this.document;) {
        const frame = this._frameOf.get(at);
        if (!frame || out.includes(frame)) break;
        out.unshift(frame);
        let root: AnyNode = frame;
        while (root.parent) root = root.parent;
        at = root instanceof Document ? root : undefined;
      }
      return out;
    };
    const chains = new Map(items.map((i) => [i.document, chain(i.document)]));
    const order = (a: T, b: T): number => {
      if (a.document === b.document) return 0;
      if (a.document === this.document) return -1;
      if (b.document === this.document) return 1;
      const x = chains.get(a.document)!;
      const y = chains.get(b.document)!;
      for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
        if (x[i] === y[i]) continue;
        return DomUtils.compareDocumentPosition(x[i], y[i]) & 4 ? -1 : 1;
      }
      return x.length - y.length;
    };
    // stable: what a document owes stays in the order it came
    return items
      .map((item, at) => ({ item, at }))
      .sort((a, b) => order(a.item, b.item) || a.at - b.at)
      .map((e) => e.item);
  }

  /** The root a node is in: its document, through any shadow roots. */
  private _rootDocument(node: AnyNode): Document | null {
    let at: AnyNode = node;
    for (;;) {
      if (at.parent) at = at.parent;
      else if (at instanceof ShadowRoot) at = at.host;
      else break;
    }
    return at instanceof Document ? at : null;
  }

  /**
   * A snap container's `scrollsnapchanging`, as it scrolls, or its
   * `scrollsnapchange`, before its `scrollend` (CSS Scroll Snap 2, 6.1),
   * where its snap targets are other than that event last told: at the
   * element, and the viewport's, for null, at the document.
   */
  snapEvent(el: Element | null, kind: 'change' | 'changing'): void {
    if (this._disposed || !this.entries) return;
    const told = this._snapChangeOf(el, kind);
    if (!told) return;
    this.entries.call('__snapEvent', [
      told[0],
      kind === 'change' ? 'scrollsnapchange' : 'scrollsnapchanging',
      told[1],
      told[2],
    ]);
  }

  /** A snap container's targets as its `kind` of snap event tells them,
   *  where they are other than it last told: the container's id, the
   *  document's for the viewport, and the block and inline targets' ids,
   *  0 for none. */
  private _snapChangeOf(
    el: Element | null,
    kind: 'change' | 'changing' = 'change',
  ): [number, number, number] | null {
    // asked of the view that draws the element's document
    const view = (el ? this._drawing(el) : this._seams.handle) as
      (HtmlHandle & Partial<HandleInternals>) | null;
    const told = view?.snapChanged?.(el, kind);
    if (!told) return null;
    // a target in a shadow tree the container is not in is told as the
    // host it is in, as an event's target is retargeted (DOM 4.2.2.2)
    const at = el ?? this.document;
    const idOf = (t: Element | null) => {
      const node = t && retarget(t, at);
      return node ? this.idOf(node) : 0;
    };
    return [el ? this.idOf(el) : 0, idOf(told.block), idOf(told.inline)];
  }

  /** The snap containers of the page's view that a layout or a restyle
   *  snapped to other targets where nothing scrolled them. */
  private _snapsLaidOut(): (Element | null)[] {
    const view = this._seams.handle as
      (HtmlHandle & Partial<HandleInternals>) | null;
    return view?.takeSnapsLaidOut?.() ?? [];
  }

  /** What the player of one of the page's media elements said: the page
   *  hears it on the element whose source it is, and nowhere else
   *  (`mediaPlayed`, in `dom.ts`). As strings, as `__media` is told, since
   *  a live stream's length is `Infinity`, which JSON has no word for. */
  mediaEvent(
    el: Element,
    src: string,
    kind: MediaEventKind,
    value: string,
  ): void {
    if (this._disposed || !this.entries) return;
    const feed = this._feeds.of(el);
    if (feed) {
      // a feed's player, in its session's seconds, as the page hears it
      const said = feed.playerSaid(src, kind, value);
      if (!said) return;
      this.entries.call('__player', [
        this.idOf(el),
        feed.pageSrc,
        said.kind,
        said.value,
      ]);
      return;
    }
    this.entries.call('__player', [this.idOf(el), src, kind, value]);
  }

  /** Whether what plays the page's media plays a feed: HLS of fragmented
   *  MP4. */
  private _feedsPlay(): boolean {
    const plays = this._seams.canPlayType;
    return !!plays?.('application/vnd.apple.mpegurl') && !!plays('video/mp4');
  }

  /** Whether a scroll's `scrollend` waits for the user's gesture still
   *  under way on it: a wheel not yet rested, a finger, a fling, and the
   *  snap they end in, which Chrome tells it after. The page's document is
   *  the viewport's; a frame's with no realm of its own waits for none. */
  scrollGestureOwed(target: Element | Document | null): boolean {
    if (this._disposed) return false;
    if (target instanceof Element) {
      const view = this._drawing(target) as
        (HtmlHandle & Partial<HandleInternals>) | null;
      return !!view?.scrollGestureOwed?.(target);
    }
    if (target && target !== this.document) return false;
    const view = this._seams.handle as
      (HtmlHandle & Partial<HandleInternals>) | null;
    return !!view?.scrollGestureOwed?.(null);
  }

  /** And each one's `scrollend`, a frame after its last `scroll`: a frame's
   *  document's bubbles to its window, as the page's does (CSSOM View
   *  13.1). */
  elementsScrolledEnd(targets: Iterable<Element | Document>): void {
    if (this._disposed || !this.entries) return;
    for (const target of targets) {
      if (target instanceof Element) this.snapEvent(target, 'change');
      this.entries.call('__fire', [
        this.idOf(target),
        'scrollend',
        target instanceof Document,
      ]);
    }
  }

  /** The document is being left (`ScriptRunner.dispose`): what its
   *  `pagehide` and `unload` listeners change is drawn nowhere. */
  leaving(): void {
    this._leaving = true;
  }

  private _arm(id: number, fire: () => void, ms: number, urgent = false): void {
    if (this._paused) {
      // armed while frozen, by a task under way as the document went
      this._paused.set(id, ms);
      this._due.set(id, { at: 0, fire, seq: ++this._dueSeq, urgent });
      return;
    }
    this._due.set(id, {
      at: timerClock.now() + ms,
      fire,
      seq: ++this._dueSeq,
      urgent,
    });
    this._armClock(id, ms);
  }

  /**
   * A timer on the runtime's clock, which arms no wait past `LONGEST_WAIT`:
   * Node fires a longer one after 1ms, and `_runDue` would then run every
   * timer due before its time, the harness's own timeout among them, where
   * a page armed one 1e300ms away (WPT's `audioparam-large-endtime`, an
   * automation event's). A wait that long is armed a part at a time.
   */
  private _armClock(id: number, ms: number): void {
    this._timers.set(
      id,
      ms > LONGEST_WAIT
        ? timerClock.arm(() => {
            const due = this._due.get(id);
            if (due) this._armClock(id, Math.max(0, due.at - timerClock.now()));
          }, LONGEST_WAIT)
        : timerClock.arm(() => this._runDue(id), ms),
    );
  }

  /** The order timers were armed in, which breaks a tie in when they are
   *  due. */
  private _dueSeq = 0;

  /**
   * A timer's time came: it and every other timer due by then run, in the
   * order they are due, then armed (HTML 8.6, "run steps after a timeout":
   * one with a shorter wait set later runs first). The runtime makes a 0ms
   * timer a 1ms one, and runs timers that came due in one turn in the
   * order they were armed, so `setTimeout(f, 1)` then `setTimeout(g, 0)`
   * ran `f` first.
   */
  private _runDue(id: number): void {
    const own = this._due.get(id);
    if (!own) return;
    const ready = [...this._due]
      .filter(([, due]) => due.at <= own.at)
      .sort(([, a], [, b]) => a.at - b.at || a.seq - b.seq);
    // under one watchdog between them. A timer is disarmed only as it fires,
    // and its state is put right before its task begins (`fire`), so one the
    // watchdog stops leaves the ones after it armed for their own turns
    const run = (): void => {
      let ran = false;
      const fire = (other: number, due: { fire: () => void }): void => {
        if (other !== id) {
          const handle = this._timers.get(other);
          if (handle !== undefined) timerClock.disarm(handle);
        }
        // each a task of its own: what the one before owed the realms it
        // reached runs first, as a microtask checkpoint does
        if (ran) this.entries?.drainOwed?.();
        due.fire();
        ran = true;
      };
      const urgent = { left: URGENT_RUNS };
      for (const [other, due] of ready) {
        this._runUrgent(urgent, fire);
        // what an earlier one cleared, or re-armed, is not this one any more
        if (this._due.get(other) !== due) continue;
        fire(other, due);
      }
      this._runUrgent(urgent, fire);
    };
    if (ready.length > 1 && this.entries?.batched) this.entries.batched(run);
    else run();
  }

  /**
   * The page's scheduler's tasks that go ahead of a timer's, each due now,
   * in the order they were armed: a continuation of `scheduler.yield()` of
   * user-visible priority or above, and a user-blocking task (Prioritized
   * Task Scheduling, as Chromium's task queues rank them above a timer's).
   * A timer task that yields three times runs its three continuations
   * before the two timers due after it, as WPT's `yield-priority-timers`
   * holds; armed on the clock as any timer is, they waited behind them.
   * Looked for again after each, since one queues the next as it runs,
   * and no more than `URGENT_RUNS` of them a turn: a page that yields in a
   * loop would hold the thread from everything else, and past them each
   * waits on its clock as a timer does.
   */
  private _runUrgent(
    urgent: { left: number },
    fire: (other: number, due: { fire: () => void }) => void,
  ): void {
    // a frozen document's wait for its thaw (`pauseTimers`)
    while (!this._paused && urgent.left > 0) {
      const now = timerClock.now();
      let next: [number, { at: number; fire: () => void; seq: number }] | null =
        null;
      for (const entry of this._due) {
        const due = entry[1];
        if (!due.urgent || due.at > now) continue;
        if (!next || due.seq < next[1].seq) next = entry;
      }
      if (!next) return;
      urgent.left -= 1;
      fire(next[0], next[1]);
    }
  }

  /**
   * The document is frozen for the back-forward cache, and its timers stop
   * where they are: HTML's timer initialisation steps wait until the document
   * has been fully active for the timeout, so what a timer has left as the
   * document goes is what it waits once it is shown again (`resumeTimers`),
   * and the time it was kept counts for nothing. WPT's
   * `back-forward-cache/timers.html` holds a timer to that.
   */
  pauseTimers(): void {
    if (this._paused) return;
    const now = timerClock.now();
    this._paused = new Map();
    for (const [id, handle] of this._timers) {
      timerClock.disarm(handle);
      this._paused.set(id, Math.max(0, (this._due.get(id)?.at ?? now) - now));
    }
    this._timers.clear();
  }

  /** It is shown again, and each timer waits what it had left. */
  resumeTimers(): void {
    const paused = this._paused;
    if (!paused) return;
    this._paused = null;
    for (const [id, left] of paused) {
      const due = this._due.get(id);
      if (due) this._arm(id, due.fire, left, due.urgent);
    }
  }

  /** The document is frozen for the back-forward cache, and its WebTransport
   *  sessions go (`PageTransports.contextCleanup`). */
  /**
   * WebDriver's Generate Test Report (Reporting API 1, 9.1): a report of type
   * `test`, its body the message, heard by the document's observers and sent
   * to its `default` endpoint where it names one. False where the document
   * runs no scripts, or is gone.
   */
  testReport(message: string): boolean {
    if (this._disposed || !this.entries) return false;
    const url = reportedUrl(this.url);
    const endpoint = endpointUrl(this.reportEndpoints.get('default'), this.url);
    if (endpoint) {
      this._sendReport(
        endpoint,
        JSON.stringify([
          { type: 'test', age: 0, url, user_agent: '', body: { message } },
        ]),
        'application/reports+json',
      );
    }
    return this.entries.call('__testReport', [message, url]) === true;
  }

  contextCleanup(): void {
    this._transportsMade?.contextCleanup();
    // a document hidden in the cache lets its screen go (Screen Wake Lock)
    this._wakeLetGo();
  }

  /** Whether the document has a WebSocket or a peer connection open
   *  (`ScriptRunner.salvageable`). */
  get connected(): boolean {
    return (
      !!this._socketsMade?.open ||
      !!this._peersMade?.open ||
      !!this.workers?.connected
    );
  }

  dispose(): void {
    this._disposed = true;
    this._s.observing.delete(this);
    this._s.screenReaders.delete(this);
    this._s.scopedHosts.delete(this);
    // a preload nothing took goes with its document
    for (const made of this._preloads.values()) {
      made.then(release, () => {});
    }
    this._preloads.clear();
    // a page's own notifications go with it (Notifications API, 2.4)
    for (const shown of this._shown.values()) closeShown(shown);
    // and what it kept the screen on for (Screen Wake Lock, 8.3)
    this._wakeLetGo();
    this._shown.clear();
    this._unwatchPermissions?.();
    this._unwatchDevices?.();
    for (const watch of this._sensorWatches.values()) watch.stop();
    this._sensorWatches.clear();
    for (const stop of this._pressureWatches.values()) stop();
    this._pressureWatches.clear();
    this._geoWatch?.();
    this._geoWatch = null;
    this._unwatchPip?.();
    if (this._pipOpen) {
      this._pipOpen = false;
      this._seams.pictureInPicture?.close();
    }
    this._unwatchPermissions = null;
    for (const { key, end } of this._channels.values()) {
      closeChannel(key, end);
    }
    this._channels.clear();
    for (const zlib of this._zlibs.values()) zlib.dispose();
    this._zlibs.clear();
    releaseClient(this._origin(), this._lockClient);
    releaseOwner(this._lockClient);
    this._unwatchStorage?.();
    this._unwatchStorage = null;
    this._codecsHeld?.dispose();
    this._unwatchCookies?.();
    this._unwatchCookies = null;
    this._transportsMade?.dispose();
    this._transportsMade = null;
    this._socketsMade?.dispose();
    this._socketsMade = null;
    this._peersMade?.dispose();
    this._peersMade = null;
    this._sourcesMade?.dispose();
    this._sourcesMade = null;
    if (this._s.drawn.get(this.document) === this._seams.handle) {
      this._s.drawn.delete(this.document);
    }
    // a document another realm still holds a node of — a frame's, which a
    // page read `contentDocument` of, has its nodes in the page realm's ids
    // for good — holds no host that is gone, nor what the host held
    if (this._s.runs.get(this.document) === this) {
      this._s.runs.delete(this.document);
    }
    if (styleGateOf(this.document) === this._styleGate) {
      clearStyleGate(this.document);
    }
    for (const timer of this._timers.values()) timerClock.disarm(timer);
    this._timers.clear();
    this._due.clear();
    this._paused = null;
    // a keepalive request goes on to its end with the document gone, and
    // nobody hears its answer (Fetch 4.1, "fetch", the keepalive step):
    // a page's beacon on `pagehide` is one
    for (const [id, fetch] of this._fetches) {
      if (!this._keepalive.has(id)) fetch.abort();
    }
    this._fetches.clear();
    this._keepalive.clear();
    for (const fetch of this._mediaFetches.values()) fetch.abort();
    this._mediaFetches.clear();
    this._clips.dispose();
    this._feeds.dispose();
    this._mse.clear();
    this._contexts.dispose();
    this._gpu.dispose();
    for (const body of this._bodies.values()) void body.return?.();
    this._bodies.clear();
    this._observers.clear();
    for (const response of this._opaques.values()) release(response);
    this._opaques.clear();
    this.serviceClient?.detach();
    this.serviceClient = null;
    this.entries = null;
  }

  private _node(id: Primitive): AnyNode {
    const node = typeof id === 'number' ? this._nodes.get(id) : undefined;
    if (!node) throw new DomError('NotFoundError', 'No such node.');
    return node;
  }
  /** Whether a page's `CSS.supports()` takes a declaration: a custom
   *  property, or one a style has (`styleProperties`), a colour property's
   *  value a colour. */
  private _supportsDeclaration(
    property: string,
    value: string,
    root: Primitive,
  ): boolean {
    if (property.startsWith('--')) return true;
    if (!styleNameSet().has(property)) return false;
    // a value the property does not take, as its setter has it
    if (declarationTaken(property, value) === false) return false;
    return true;
  }

  private _element(id: Primitive): Element {
    const node = this._node(id);
    if (!(node instanceof Element)) {
      throw new DomError('InvalidNodeTypeError', 'Not an element.');
    }
    return node;
  }
  private _parent(id: Primitive): ParentNode {
    const node = this._node(id);
    if (!(node instanceof Element || node instanceof Document)) {
      throw hierarchy('This node has no children.');
    }
    return node;
  }
  /** A fragment: a `Document` node that is not the document. */
  private _isFragment(node: AnyNode): boolean {
    return (
      node instanceof Document &&
      node !== this.document &&
      !this._documents.has(node)
    );
  }
  /** A document: the drawn one, or one a page made. */
  private _isDocument(node: AnyNode): boolean {
    return node === this.document || this._documents.has(node as Document);
  }

  /** The element a script focused that no widget or stop has taken yet
   *  (`_focusing`), where it is in the document. */
  /** What the page has focused that took the focus, a widget or a stop,
   *  and still holds it: the fixup asks whether it came to be inert, which
   *  leaves what took the focus for it mounted and makes it no focusable
   *  area (WPT's dynamic-inert-on-focused-element). Not the body or the
   *  root, which stand for the viewport. */
  private _focusedArea(): Element | null {
    const el = this._handle.activeElement as Element | null | undefined;
    if (!el?.parent) return null;
    const tag = tagOf(el);
    if (tag === 'body' || tag === 'html') return null;
    return this._isDocument(shadowIncludingRoot(el)) ? el : null;
  }

  private _waitingFocus(): Element | null {
    const el = this._focusing;
    return el?.parent && this._isDocument(shadowIncludingRoot(el)) ? el : null;
  }

  /**
   * Whether an element is a focusable area of itself (HTML 6.6.2), drawn as
   * the page left it: 2 for one Tab reaches, 1 for one it does not, 0 for
   * none. `reveal` is a focus's: what a `content-visibility: auto` element
   * skips is focusable, and focusing it makes the element relevant to the
   * user (CSS Containment 2, 4.1.1), so it skips nothing from there. The
   * fixup asks of what has the focus already, and reveals nothing.
   */
  private _focusableArea(el: Element, reveal: boolean): number {
    if (isInert(el)) return 0;
    // a scrollable region, by script alone (HTML 6.6.2): focusable, and no
    // stop Tab reaches
    if (!focusableElement(el)) {
      this.flush();
      return this._handle.scrollableRegion?.(el) ? 1 : 0;
    }
    this.flush();
    if (reveal) this._handle.revealSkipped?.(el);
    const shown =
      this._handle.checkVisibility?.(el, {
        opacity: false,
        visibility: true,
      }) ?? !!this._handle.elementRect(el);
    // what has no box at all is rendered where `focus()` takes it as such:
    // relevant canvas fallback content and a drawing's element, which the
    // fixup kept blurring a frame after they took the focus
    if (!shown && (this._hasBox(el) || !this._renderedForFocus(el))) return 0;
    return isTabbable(el) ? 2 : 1;
  }

  /** Whether an element has a box, shown or not. */
  private _hasBox(el: Element): boolean {
    return (
      this._handle.checkVisibility?.(el, {
        opacity: false,
        visibility: false,
      }) ?? !!this._handle.elementRect(el)
    );
  }

  /**
   * Whether an element `focus()` asks of is rendered enough to be a
   * focusable area (HTML 6.6.2): it has a box, it is an `<area>`, whose
   * image is what is drawn, or it is relevant canvas fallback content
   * (HTML 4.12.5) — in the flat tree under a canvas that has a box, where
   * `display: none` on it or between it and the canvas keeps it from the
   * focus whether or not scripts run, as in every engine (WPT's
   * canvas-descendants-focusability-003); nothing here draws that content,
   * so the styles say, a container query of the canvas's among them.
   */
  private _renderedForFocus(el: Element): boolean {
    const visible = this._handle.checkVisibility;
    if (!visible) return true;
    // a frame's document no view draws yet has no boxes to ask about
    const doc = this._ownerOf(el);
    if (doc !== this.document && !this._s.drawn.has(doc)) return true;
    const asks = { opacity: false, visibility: false };
    if (visible(el, asks) || tagOf(el) === 'area') return true;
    const between: Element[] = [el];
    let canvas: Element | null = null;
    // what a drawing holds, and the HTML its `<foreignObject>` does, has no
    // box of the document's: the drawing's outermost `<svg>` says
    let drawing: Element | null = namespaceOf(el) === SVG_NS ? el : null;
    for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
      if (namespaceOf(at) === SVG_NS) drawing = at;
      if (!canvas && tagOf(at) === 'canvas') canvas = at;
      if (!canvas) between.push(at);
    }
    if (drawing) return visible(drawing, asks);
    if (!canvas || !visible(canvas, asks)) return false;
    return between.every(
      (at) => this._handle.computedStyle(at)?.display !== 'none',
    );
  }

  /** The document a node is in (DOM 4.4, "node document"): a shadow
   *  root's is its host's. */
  private _ownerOf(node: AnyNode): Document {
    for (
      let at: AnyNode | null = node;
      at;
      at = at.parent ?? (at instanceof ShadowRoot ? at.host : null)
    ) {
      if (this._isDocument(at)) return at as Document;
      const owner = this._owners.get(at);
      if (owner) return owner;
    }
    return this.document;
  }

  /** A node, and all it holds, made `doc`'s (DOM 4.5, "adopt"). */
  private _adopt(node: AnyNode, doc: Document): void {
    const old = this._ownerOf(node);
    if (this._custom && old !== doc) {
      this._customLog('a', node, [this.idOf(old), this.idOf(doc)]);
    }
    // what it holds follows it, shadow trees and all (shadow-including)
    const forget = (at: AnyNode): void => {
      for (const kid of (at as ParentNode).children ?? []) {
        this._owners.delete(kid);
        forget(kid);
      }
      const root = at instanceof Element ? shadowRootOf(at) : null;
      if (root) {
        this._owners.delete(root);
        forget(root);
      }
    };
    forget(node);
    if (doc === this.document && !node.parent) this._owners.delete(node);
    else this._owners.set(node, doc);
    // an `<img>` whose node document changed updates its image data again
    // (HTML 4.8.4.3.8's relevant mutations), now the new document's to load
    if (old !== doc) this._imagesMade([node]);
  }

  /** A copy of a node, its document's (DOM 4.5, "clone"). */
  private _clone(node: AnyNode, deep: boolean): ChildNode {
    const clone = node.cloneNode(deep) as ChildNode;
    copyMadeAsHtml(node, clone);
    copyIsValues(node, clone, deep);
    this._copiedControls(node, clone, deep);
    this._cloneShadows(node, clone, deep);
    this._copiedScripts(node, clone, deep);
    this._copiedNonces(node, clone, deep);
    const owner = this._ownerOf(node);
    if (owner !== this.document) this._owners.set(clone, owner);
    this._imagesMade([clone]);
    if (isDoctype(node)) this._doctypes.set(clone, this._doctypeOf(node));
    const type = this._xml.get(node as Document);
    if (this._isDocument(node)) {
      this._documents.add(clone as unknown as Document);
      if (type) markXmlDocument(clone as unknown as Document, type);
    }
    return clone;
  }

  /** A copy's controls, holding what their originals hold (the cloning
   *  steps): what was typed, and a box's default where its `checked`
   *  attribute holds its state. The two trees are alike, so their elements
   *  are found in the same order. */
  private _copiedControls(node: AnyNode, copy: AnyNode, deep: boolean): void {
    const stack: [AnyNode, AnyNode][] = [[node, copy]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      if (a instanceof Element && b instanceof Element) {
        const tag = a.name.toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          copyControlState(a, b);
          if (this._checkedDefaults.has(a)) {
            this._checkedDefaults.set(b, this._checkedDefaults.get(a)!);
          }
        } else if (tag === 'option') copySelectedness(a, b);
      }
      if (!deep) return;
      const from = (a as { children?: AnyNode[] }).children ?? [];
      const to = (b as { children?: AnyNode[] }).children ?? [];
      for (let i = 0; i < from.length && i < to.length; i += 1) {
        stack.push([from[i], to[i]]);
      }
    }
  }

  /** A copy's nonces, which are the elements' slots and no attribute (HTML
   *  2.6.3, the cloning steps), and its `style` attributes, which a copy of
   *  an element its document styled may have whatever the document's
   *  policies say of inline style: the two trees are alike, so their
   *  elements are found in the same order. */
  private _copiedNonces(node: AnyNode, copy: AnyNode, deep: boolean): void {
    if (!this.csp.policies.length) return;
    const all = deep
      ? DomUtils.findAll(() => true, [node])
      : node instanceof Element
        ? [node]
        : [];
    const to = deep
      ? DomUtils.findAll(() => true, [copy])
      : copy instanceof Element
        ? [copy]
        : [];
    for (let i = 0; i < all.length && i < to.length; i += 1) {
      const nonce = this._nonceSlot.get(all[i]);
      if (nonce !== undefined) this._nonceSlot.set(to[i], nonce);
      const style = to[i].attribs.style;
      if (style !== undefined) this._styleByCssom.set(to[i], style);
    }
  }

  /** Each element's cryptographic nonce (HTML 2.6.3), where it is no longer
   *  its attribute's: hidden from it, or set by a script. */
  private _nonceSlot = new WeakMap<Element, string>();
  /** An element's nonce as CSP reads it: its slot's, or its attribute's,
   *  and none where it is not nonceable (`cspNonceOf`). */
  nonceOf(el: Element): string {
    return cspNonceOf(el, this._nonceSlot.get(el));
  }
  /** The nonces of elements connected to a document whose policies a
   *  response's header brought, hidden from their attributes (HTML 2.6.3,
   *  "becomes browsing-context connected"): what a style rule or a
   *  dangling markup injection could read is gone, and the slot keeps it. */
  private _hideNonces(nodes: readonly AnyNode[]): void {
    if (!this.csp.policies.some((p) => p.source === 'header')) return;
    for (const el of DomUtils.findAll((e) => !!e.attribs.nonce, [...nodes])) {
      // what is in a node that is listed too is met twice, and hidden once
      if (!el.attribs.nonce || !this._inDocument(el)) continue;
      this._nonceSlot.set(el, el.attribs.nonce);
      el.attribs.nonce = '';
    }
  }

  /** A copy's scripts, which a script made, so `async` is forced on in
   *  each (`forceAsync`), and which have started where the scripts they
   *  copy have (HTML 4.12.1, the script element's cloning steps): a script
   *  `innerHTML` made, copied into the document, runs no more than it would
   *  have (`_prepareScript`). The two trees are alike, so their scripts are
   *  found in the same order. A copy's `[[ScriptText]]` is not copied: no
   *  Trusted Types sink set it, so its text is held to the policies as it
   *  is prepared, as in every engine (WPT's script-enforcement-001). */
  private _copiedScripts(node: AnyNode, copy: AnyNode, deep: boolean): void {
    const isScript = (el: Element): boolean => el.name === 'script';
    const from = deep
      ? DomUtils.findAll(isScript, [node])
      : node instanceof Element && isScript(node)
        ? [node]
        : [];
    if (!from.length) return;
    const to = deep ? DomUtils.findAll(isScript, [copy]) : [copy as Element];
    for (let i = 0; i < from.length && i < to.length; i++) {
      this._forceAsync.set(to[i], true);
      if (this.inert.has(from[i])) this.inert.add(to[i]);
    }
  }

  /** Whether a script a page's script put in runs in the order it went in
   *  (HTML 4.12.1.1, "the list of scripts that will execute in order as
   *  soon as possible"): one a script made and set `async` false on, with
   *  no `async` attribute. Google's module loader sets it on every module
   *  it puts in, since a module needs the ones put in before it to have
   *  run. */
  /** A script the parser met with nothing to run, which is not started,
   *  and is the parser's no longer: `async` is forced on, as in one a
   *  script made, and text put in it prepares it (`_connected`). */
  unstarted(el: Element): void {
    leftByParser(el);
    if (!this._forceAsync.has(el)) this._forceAsync.set(el, true);
  }

  /** Whether a script's `async` is forced on: one a page's script made, or
   *  one the parser met that has started no longer its own. */
  forcedAsync(el: Element): boolean {
    return this._forceAsync.get(el) === true;
  }

  /** The document a node is in (`_ownerOf`). */
  nodeDocument(node: AnyNode): Document {
    return this._ownerOf(node);
  }

  /** The encoding of the document `el` is in, as it was decoded: what a
   *  classic script of it falls back to (HTML 4.12.1.1, "prepare the script
   *  element"). A frame's document's is its own, not the page's. */
  documentEncodingOf(el: Element): string {
    return this._encodingOf(this._ownerOf(el));
  }

  /** A document's encoding, as it was decoded (`_encodingOf`): what a view
   *  of a frame's document resolves its links' and its forms' addresses
   *  in. */
  encodingOfDocument(doc: Document): string {
    return this._encodingOf(doc);
  }

  inOrder(el: Element): boolean {
    return this._forceAsync.get(el) === false && el.attribs.async === undefined;
  }

  /** The shadow trees a clone takes (DOM 4.4, "clone a node"): a host
   *  whose shadow root is clonable gives its copy a root of the same kind
   *  and a copy of the tree in it, whether or not the clone is deep, and
   *  a deep clone does so for every host in what it copies. */
  private _cloneShadows(node: AnyNode, copy: AnyNode, deep: boolean): void {
    if (node instanceof Element && copy instanceof Element) {
      const root = shadowRootOf(node);
      if (root && root.clonable && !shadowRootOf(copy)) {
        const made = attachShadow(copy, {
          mode: root.mode,
          delegatesFocus: root.delegatesFocus,
          clonable: root.clonable,
          serializable: root.serializable,
          slotAssignment: root.slotAssignment,
        });
        if (made) {
          made.registryNull = root.registryNull;
          for (const child of root.children) {
            DomUtils.appendChild(made, this._clone(child, true));
          }
        }
      }
    }
    if (!deep) return;
    const from = (node as { children?: AnyNode[] }).children ?? [];
    const to = (copy as { children?: AnyNode[] }).children ?? [];
    for (let i = 0; i < from.length && i < to.length; i += 1) {
      this._cloneShadows(from[i], to[i], true);
    }
  }

  /** Whether a box's `checked` attribute holds its state and its default
   *  is kept apart (HTML 4.10.5.4, "dirty checkedness"): a script set it, or
   *  the user ticked it. */
  private _isDirtyBox(el: Element): boolean {
    if (this._checkedDefaults.has(el)) return true;
    if (!/^(?:checkbox|radio)$/i.test(el.attribs.type ?? '')) return false;
    const kept = checkedDefault(el);
    if (kept === undefined) return false;
    this._checkedDefaults.set(el, kept);
    return true;
  }

  /** An option's `selected` attribute set or taken away by a page (HTML
   *  4.10.10): its default, and its selectedness where its dirtiness is
   *  false, and the options of its `<select>` that took another one's
   *  place told (`setSelectedAttribute`). */
  private _selectedAttribute(el: Element, value: string | null): void {
    const kept = selectedDefault(el);
    const oldValue = kept !== undefined ? kept : (el.attribs.selected ?? null);
    const changes = setSelectedAttribute(el, value);
    for (const change of changes) {
      if (change.target !== el) this._tell(change.target, change);
    }
    this._changed(el, 'attributes', 'selected', oldValue);
    if (changes.length) this._selectedChanged(el);
  }

  /** What selectedness changes made: each told, as a change of the
   *  attribute `:checked` reads. */
  private _toldSelectedness(changes: readonly HtmlChange[]): void {
    for (const change of changes) this._tell(change.target, change);
  }

  /** A radio whose group changed: where it is checked, the other radios
   *  of the group it is in now are unchecked, as a script's `checked =
   *  false` would leave them, dirty. */
  private _radioRegrouped(el: Element): void {
    if (!/^radio$/i.test((el.attribs.type ?? '').trim())) return;
    if (this._handle.controlValue(el) !== true) return;
    for (const other of radioGroup(el)) {
      if (this._handle.controlValue(other) !== true) continue;
      if (!this._checkedDefaults.has(other)) {
        this._checkedDefaults.set(other, other.attribs.checked ?? null);
      }
      this._handle.setControlValue(other, false);
    }
  }

  /** What a select's selectedness came to, shown in its selectedcontent
   *  elements: the `value` and `selectedIndex` setters, an option's
   *  `selected`, a reset (HTML 4.10.7). */
  private _selectedChanged(el: Element): void {
    if (!anySelectedContent()) return;
    const select = el.name === 'select' ? el : selectOf(el);
    if (select) this._selectedUpdate(select);
  }

  /** A dirty box's `checked` attribute set or taken away: its default
   *  changed, its state not, and the page's observers told. */
  private _defaultChecked(el: Element, value: string | null): void {
    const oldValue = this._checkedDefaults.get(el) ?? null;
    this._checkedDefaults.set(el, value);
    setCheckedDefault(el, value);
    this._tell(el, controlChange(el));
    if (this._observers.size) {
      this._queue(el, {
        type: 'attributes',
        target: el,
        added: [],
        removed: [],
        previous: null,
        next: null,
        attributeName: 'checked',
        oldValue,
      });
    }
  }

  /** An expression, compiled, or its `SyntaxError`. What is compiled is
   *  kept, since a page runs one a great many times. */
  private _xpaths = new Map<string, CompiledXPath>();
  private _xpath(text: string): CompiledXPath {
    let compiled = this._xpaths.get(text);
    if (!compiled) {
      try {
        compiled = compileXPath(text);
      } catch (error) {
        throw new DomError(
          'SyntaxError',
          `The string '${text}' is not a valid XPath expression.`,
        );
      }
      this._xpaths.set(text, compiled);
    }
    return compiled;
  }

  /** What HTML's serializer needs of where `node` is: whether scripting is
   *  on for its document (HTML 8.1.3.4), which is the realm's own or one a
   *  frame shows, outside a template's content, and the doctypes' names. */
  private _htmlWriter(node: AnyNode): HtmlSerializer {
    let scripting = true;
    for (let at = node.parent; at; at = at.parent) {
      if (
        CONTENT_FRAGMENTS.has(at) ||
        (at instanceof Element &&
          tagOf(at) === 'template' &&
          namespaceOf(at) === HTML_NAMESPACE)
      ) {
        scripting = false;
        break;
      }
    }
    if (scripting) {
      const doc = this._ownerOf(node);
      scripting = doc === this.document || this._frameOf.has(doc);
    }
    return {
      scripting,
      doctypeName: (doctype) => this._doctypeOf(doctype)[0],
    };
  }

  /** A doctype's name, public id and system id: those it was made with,
   *  or what the markup it was parsed from says. */
  private _doctypeOf(node: AnyNode): [string, string, string] {
    const kept = this._doctypes.get(node);
    if (kept) return kept;
    const data = (node as ProcessingInstruction).data ?? '';
    const m =
      /^!doctype\s*([^\s>]*)(?:\s+public\s*(?:"([^"]*)"|'([^']*)'))?(?:\s*(?:system\s*)?(?:"([^"]*)"|'([^']*)'))?/i.exec(
        data,
      );
    const out: [string, string, string] = m
      ? // no name is the empty string (HTML 13.2.5.53, its DOM's)
        [
          m[1].replace(/[A-Z]+/g, (c) => c.toLowerCase()),
          m[2] ?? m[3] ?? '',
          m[4] ?? m[5] ?? '',
        ]
      : ['html', '', ''];
    this._doctypes.set(node, out);
    return out;
  }

  /** A node's data, from `offset`, `count` code units of it replaced by
   *  `data` (DOM 4.10, "replace data"), the ranges in it moved. */
  private _replaceData(
    node: CharacterData,
    offset: number,
    count: number,
    data: string,
  ): void {
    const length = node.data.length;
    if (!(offset >= 0 && offset <= length)) {
      throw new DomError(
        'IndexSizeError',
        `The offset ${offset} is greater than the node's length (${length}).`,
      );
    }
    const taken = Math.max(0, Math.min(count, length - offset));
    const oldValue = node.data;
    node.data =
      oldValue.slice(0, offset) + data + oldValue.slice(offset + taken);
    this._ranges.replacedData(node, offset, taken, data.length);
    this._changed(node, 'characterData', null, oldValue);
  }

  /** A text split at `offset`, its rest a text after it (DOM 4.11). */
  private _splitText(node: Text, offset: number): Text {
    const length = node.data.length;
    if (!(offset >= 0 && offset <= length)) {
      throw new DomError(
        'IndexSizeError',
        `The offset ${offset} is larger than the Text node's length.`,
      );
    }
    const added = new Text(node.data.slice(offset));
    const owner = this._ownerOf(node);
    if (owner !== this.document) this._owners.set(added, owner);
    const parent = node.parent;
    if (parent) {
      this._put(parent, [added], node.next);
      this._ranges.split(node, offset, added);
    }
    this._replaceData(node, offset, length - offset, '');
    return added;
  }

  /** What the page's last look at its observers was answered (`geometry`). */
  private _looked = '';
  /** How many looks a handle with no `geometryKey` was asked for. */
  private _looks = 0;

  /**
   * The `<Html>` an op reads the layout of: the one that draws the
   * document its node is in — a frame's document of this realm's, which the
   * frame's own view draws, for a node there (`DomShared.drawn`) — and the
   * page's for everything else. Set for the op alone (`_op`).
   */
  private get _handle(): HtmlHandle & Partial<HandleInternals> {
    return (this._opView ?? this._seams.handle) as HtmlHandle &
      Partial<HandleInternals>;
  }
  private _opView: HtmlHandle | null = null;

  /** The frame element in `doc` that the focused document is in, where it
   *  is in one of `doc`'s frames, however deep (`DomShared.focused`). */
  private _frameToFocus(doc: Document): Element | null {
    for (let at = this._s.focused; at && at !== doc;) {
      const up = this._frameParent(at);
      if (up === doc) return this._s.frameOf.get(at) ?? null;
      at = up;
    }
    return null;
  }

  /** The document `doc`'s frame is in, where it is the document its frame
   *  shows now and the frame is in a document. */
  private _frameParent(doc: Document): Document | null {
    const frame = this._s.frameOf.get(doc);
    if (!frame || this._s.frames.get(frame) !== doc) return null;
    // the frame's document, which may be another realm's own: a host knows
    // its own document and those it made, and the realm's hosts the rest
    for (
      let at: AnyNode | null = frame as AnyNode;
      at;
      at = at.parent ?? (at instanceof ShadowRoot ? at.host : null)
    ) {
      if (this._isDocument(at) || this._s.runs.has(at as Document)) {
        return at === doc ? null : (at as Document);
      }
      const owner = this._owners.get(at);
      if (owner) return owner === doc ? null : owner;
    }
    return null;
  }

  /** Whether `doc` is the focused document or holds it in a frame. */
  private _holdsFocus(doc: Document): boolean {
    const focused = this._s.focused;
    if (!focused) return doc === this.document && !this._s.frameOf.has(doc);
    return focused === doc || this._frameToFocus(doc) !== null;
  }

  /** The top-level document `doc` is in, through its frames. */
  private _topOf(doc: Document): Document {
    let at = doc;
    for (;;) {
      const up = this._frameParent(at);
      if (!up) return at;
      at = up;
    }
  }

  /** The document the focus is in: the one a script or the user gave it
   *  to, else the top-level one's own. */
  private _focusedFrom(doc: Document): Document {
    return this._s.focused ?? this._topOf(doc);
  }

  /**
   * The focus came to something in `doc`, or to `doc` itself. Where it was
   * in another document, that one's window hears `blur` and this one's
   * `focus`, as the focused frame changes in a browser (HTML 6.6.3's focus
   * update steps fire them at a document's global as it leaves and joins
   * the focus chain, and every engine fires them as the frame the focus is
   * in changes): before the element that takes the focus hears its own.
   */
  focusCameTo(doc: Document, restore = false, steal = false): void {
    const was = this._focusedFrom(doc);
    // a window's `focus()` moves the focus within its own top-level window
    // and takes none from another's, as no engine lets a frame bring its
    // window to the front: where that window has it back, it is there
    const top = this._topOf(doc);
    if (restore && !steal && was !== doc && this._topOf(was) !== top) {
      this._s.lastIn.set(top, doc);
      return;
    }
    this._s.focused = doc;
    this._s.lastIn.set(top, doc);
    if (was === doc) return;
    // what a document the focus goes down from had focused is its frame's
    // now (the focusing steps of a navigable set each ancestor's focused
    // area to its navigable container): it lets it go
    if (restore && this._isAbove(was, doc)) this._viewOfDoc(was)?.blur();
    // a document that keeps what it had focused tells it `blur` before its
    // window, and one the focus comes back to tells `focus` after its
    // window's, as Chrome dispatches them on the window and its focused
    // element as the frame the focus is in changes
    this._windowFocus(was, false, this._ownFocusOf(was));
    this._windowFocus(doc, true, restore ? this._ownFocusOf(doc) : null);
  }

  /**
   * This realm's document came to a window. One a page opened takes the
   * focus as it opens, as a browser focuses the window `window.open()`
   * makes, and its opener's window and what it had focused hear `blur`
   * (`opener`); a window's next document takes the focus where its last had
   * it, and nothing hears of that.
   */
  windowCame(last: DomHost | null, opener: DomHost | null): void {
    const focused = this._s.focused;
    if (last && focused && this._topOf(focused) === last.document) {
      this._s.focused = this.document;
      this._s.lastIn.set(this.document, this.document);
    } else if (opener) {
      // where nothing was focused yet, the focus is in the opener's window
      this._s.focused ??= opener._topOf(opener.document);
      this.focusCameTo(this.document, true, true);
    }
  }

  /** This realm's window goes: where it has the focus, the window that
   *  opened it has it back, where it is still there, in the document it had
   *  it in last, which hears `focus` with what it has focused. */
  windowGoes(to: DomHost | null): void {
    const focused = this._s.focused;
    if (!focused || this._topOf(focused) !== this.document) return;
    if (!to || to._disposed) {
      this._s.focused = null;
      return;
    }
    to.focusCameTo(this._s.lastIn.get(to.document) ?? to.document, true, true);
  }

  /** Whether `above` holds `doc` in one of its frames, however deep. */
  private _isAbove(above: Document, doc: Document): boolean {
    for (let at = this._frameParent(doc); at; at = this._frameParent(at)) {
      if (at === above) return true;
    }
    return false;
  }

  /** What `doc` has focused itself, the frames the focus is in aside: what
   *  its view has, or what a host is focusing there while its widget or
   *  stop is still to come. */
  private _ownFocusOf(doc: Document): Element | null {
    const host = this._s.runs.get(doc) as DomHost | undefined;
    for (const at of host && host !== this ? [this, host] : [this]) {
      const waiting = at._focusing;
      if (waiting?.parent && at._ownerOf(waiting) === doc) return waiting;
    }
    return this._viewOfDoc(doc)?.activeElement ?? null;
  }

  /** The `<Html>` that draws `doc`: a frame's view, or the view of the
   *  realm it is the document of. */
  private _viewOfDoc(doc: Document): HtmlHandle | null {
    return (
      this._s.drawn.get(doc) ??
      (this._s.runs.get(doc) as DomHost | undefined)?._seams.handle ??
      null
    );
  }

  /** The window of `doc` takes the focus (`window.focus()`, HTML 7.2.7):
   *  its document is the focused one, and what it had focused keeps it. */
  focusWindowOf(doc: Document): void {
    this.focusCameTo(doc, true);
  }

  /** Where a key this document's view heard goes, where the focus is in
   *  another document of its page (`DomShared.focused`): a frame's under it
   *  a script focused, which core's focus never went into, or a sibling's
   *  whose view kept core's focus as the focus moved on, as a modal
   *  dialog's does. That document's realm, at what it has focused, else its
   *  body. */
  private _keyedFrame(
    target: AnyNode,
  ): { host: DomHost; target: Element } | null {
    const focused = this._s.focused;
    if (!focused) return null;
    const doc = this._ownerOf(target);
    if (focused === doc || this._topOf(focused) !== this._topOf(doc)) {
      return null;
    }
    const host = this._realmOf(focused);
    if (!host) return null;
    const root = focused.children.find(
      (n): n is Element => n instanceof Element,
    );
    const body = root?.children.find(
      (n): n is Element => n instanceof Element && n.name === 'body',
    );
    const at = this._ownFocusOf(focused) ?? body ?? root;
    return at ? { host, target: at } : null;
  }

  /** The host whose realm runs `doc`'s window: its own, else that of the
   *  document its frame is in. */
  private _realmOf(doc: Document): DomHost | null {
    for (let at: Document | null = doc; at; at = this._frameParent(at)) {
      const host = this._s.runs.get(at) as DomHost | undefined;
      if (host) return host._disposed ? null : host;
    }
    return null;
  }

  /**
   * HTML 6.4.2, "activation notification", for a user's press or key in
   * `doc`, before its event is dispatched: the windows it activates — its
   * own, those of the documents its frame is in, and those of the frames
   * under it of its origin — each told in the realm that runs it
   * (`__activated`), which sets its activation and grows its close watcher
   * manager's groups by one. Those of this realm's are answered, for the
   * event's own entry to tell first (`__event`'s `activated`), where an
   * entry more at every key would read every live list again.
   */
  private _notifyActivation(doc: Document): number[] {
    const docs: Document[] = [doc];
    for (let at = this._frameParent(doc); at; at = this._frameParent(at)) {
      docs.push(at);
    }
    const origin = this._realmOf(doc)?._originOfDocument(doc) ?? 'null';
    if (origin !== 'null') {
      for (const frame of this._s.frameList) {
        const shown = this._s.frames.get(frame);
        if (!shown || shown === doc || !this._isAbove(doc, shown)) continue;
        if (this._realmOf(shown)?._originOfDocument(shown) === origin) {
          docs.push(shown);
        }
      }
    }
    // a document Picture-in-Picture window and its opener share their
    // activation, either way (Document Picture-in-Picture, 2.5)
    const group = this._s.windows;
    const topHost = this._realmOf(docs[docs.length - 1]);
    const mine =
      group && topHost
        ? [...group.slots].find((slot) => slot.runner?.host === topHost)
        : undefined;
    if (group && mine) {
      const pipOf = (a: typeof mine, b: typeof mine): boolean =>
        !!a.popup?.features.pictureInPicture && a.opener === b;
      for (const slot of group.slots) {
        const shown = slot.runner?.host.document;
        if (shown && (pipOf(slot, mine) || pipOf(mine, slot))) {
          docs.push(shown);
        }
      }
    }
    const told = new Map<DomHost, number[]>([[this, []]]);
    for (const at of docs) {
      const host = this._realmOf(at);
      if (!host?.entries) continue;
      const ids = told.get(host) ?? [];
      ids.push(at === host.document ? 0 : host.idOf(at));
      told.set(host, ids);
    }
    for (const [host, ids] of told) {
      if (host !== this) host.entries?.call('__activated', ids);
    }
    return told.get(this)!;
  }

  /** HTML 6.4.2, "consume user activation" and "consume history-action
   *  user activation": spent in the window of every document of the page's
   *  frames, whatever its origin, which each realm that runs one other than
   *  this hears (`__activationConsumed`, `__historyConsumed`). */
  private _spentInPage(
    entry: '__activationConsumed' | '__historyConsumed',
  ): void {
    let top: Document = this.document;
    for (let at = this._frameParent(top); at; at = this._frameParent(at)) {
      top = at;
    }
    const hosts = new Set<DomHost>();
    const topHost = this._realmOf(top);
    if (topHost) hosts.add(topHost);
    for (const frame of this._s.frameList) {
      const shown = this._s.frames.get(frame);
      if (!shown || !this._isAbove(top, shown)) continue;
      const host = this._realmOf(shown);
      if (host) hosts.add(host);
    }
    // and in a document Picture-in-Picture window's and its opener's, each
    // with the frames it holds (Document Picture-in-Picture, 2.5)
    const group = this._s.windows;
    const mine =
      group && topHost
        ? [...group.slots].find((slot) => slot.runner?.host === topHost)
        : undefined;
    if (group && mine) {
      const pipOf = (a: typeof mine, b: typeof mine): boolean =>
        !!a.popup?.features.pictureInPicture && a.opener === b;
      for (const slot of group.slots) {
        const other = slot.runner?.host;
        if (!other || !(pipOf(slot, mine) || pipOf(mine, slot))) continue;
        hosts.add(other);
        for (const frame of this._s.frameList) {
          const shown = this._s.frames.get(frame);
          if (!shown || !this._isAbove(other.document, shown)) continue;
          const host = this._realmOf(shown);
          if (host) hosts.add(host);
        }
      }
    }
    hosts.delete(this);
    for (const host of hosts) host.entries?.call(entry, null);
  }

  /** `focus` or `blur` at the window of `doc`, in whichever realm runs it:
   *  its own, else that of the document its frame is in. The element of
   *  `doc` told it with the window, where one is. */
  private _windowFocus(
    doc: Document,
    focused: boolean,
    element: Element | null,
  ): void {
    let at: Document = doc;
    for (;;) {
      const host = this._s.runs.get(at);
      if (host) {
        if (!host._disposed) {
          host.entries?.call('__windowFocus', [
            at === doc ? 0 : host.idOf(doc),
            focused,
            element && host._ownerOf(element) === doc ? host.idOf(element) : 0,
          ]);
        }
        return;
      }
      const up = this._frameParent(at);
      if (!up) return;
      at = up;
    }
  }

  /** What has the focus in `doc` lets it go, where the focus goes to
   *  another document: its view's `blur()`, as an element focused in
   *  another frame clears the focused element of the one it leaves. */
  private _blurOther(doc: Document): void {
    const was = this._focusedFrom(doc);
    if (was === doc) return;
    const view = this._viewOfDoc(was);
    if (view && view.activeElement) view.blur();
  }

  /** The view that draws the document of the node an op is about, where it
   *  is another document's than this realm's own and something draws it. */
  private _viewOfNode(op: string, id: Primitive): HtmlHandle | null {
    if (!NODE_READS.has(op)) return null;
    const node = typeof id === 'number' ? this._nodes.get(id) : undefined;
    if (!node) return null;
    const view = this._drawing(node);
    return view && view !== this._seams.handle ? view : null;
  }

  private _op(
    op: string,
    a: Primitive,
    b: Primitive,
    c: Primitive,
    d: Primitive,
  ): Primitive {
    const view = this._viewOfNode(op, a);
    if (!view) return this._opIn(op, a, b, c, d);
    const was = this._opView;
    this._opView = view;
    try {
      return this._opIn(op, a, b, c, d);
    } finally {
      this._opView = was;
    }
  }

  private _opIn(
    op: string,
    a: Primitive,
    b: Primitive,
    c: Primitive,
    d: Primitive,
  ): Primitive {
    // the selectedcontent updates a removal queued are done by the time the
    // page asks anything again (`_selectedPending`)
    if (this._selectedPending.size) this._selectedFlush();
    // a WebTransport session's or stream's (`transports.ts`)
    if (op.charCodeAt(0) === 119 && op.charCodeAt(1) === 116) {
      return this._transports().op(op, a, b, c);
    }
    // a WebSocket's (`sockets.ts`)
    if (op.charCodeAt(0) === 119 && op.charCodeAt(1) === 115) {
      return this._sockets().op(op, a, b, c, d);
    }
    // a peer connection's (`peers.ts`)
    if (
      op.charCodeAt(0) === 114 &&
      op.charCodeAt(1) === 116 &&
      op.charCodeAt(2) === 99
    ) {
      return this._peers().op(op, a, b, c, d);
    }
    // a media source's (`media-sources.ts`)
    if (op.charCodeAt(0) === 109 && op.charCodeAt(1) === 100) {
      return this._sources().op(op, a, b);
    }
    const handler = DomHost._ops.get(op);
    if (handler === undefined) {
      throw new DomError('NotSupportedError', `No op '${op}'.`);
    }
    return handler.call(this, op, a, b, c, d);
  }

  /**
   * What each op does, by its name: `_opIn` looks the op up here. A
   * handler a function of its own is one V8 optimizes on its own, where
   * a `switch` of every op was too large for its optimizing compiler and
   * compared an op's name with every case before it.
   */
  private static readonly _ops: ReadonlyMap<string, OpHandler> = opTable([
    // how the screen is turned, as `type angle` (`screen.orientation`)
    [
      'screenOrientation',
      function () {
        this._s.screenReaders.add(this);
        return (this._screenSeen = this._screenOrientation());
      },
    ],
    // --- the tree
    [
      'info',
      function (op, a, b, c, d) {
        return this._infoOf(this._node(a));
      },
    ],
    [
      'parent',
      function (op, a, b, c, d) {
        const node = this._node(a);
        return this._isDocument(node) ? 0 : this.idOf(node.parent);
      },
    ],
    // an event's whole path, in one answer (`event-path.ts`)
    [
      'eventPath',
      function (op, a, b, c, d) {
        return eventPath(
          this._node(a),
          b === true,
          c ? this._node(c) : null,
          (node) => this.idOf(node),
          d ? this._node(d) : null,
        );
      },
    ],
    // what a pointer is over and around it (`pointers.ts`), and how far
    // up that a removal has moved it since it was last asked
    [
      'pointerChain',
      function (op, a, b, c, d) {
        const chain: Element[] = [];
        let at: Element | null = b ? this._element(b) : null;
        for (; at; at = flatParentOf(at)) chain.push(at);
        this._pointerChains[a as number] = chain;
        this._pointerCut[a as number] = -1;
        return chain.map((el) => this.idOf(el)).join(',');
      },
    ],
    // a pointer's capture has `:hover` go with it
    [
      'pointerHover',
      function (op, a, b, c, d) {
        this._handle.hoverOn?.(a ? this._element(a) : null);
        return null;
      },
    ],
    [
      'pointerOver',
      function (op, a, b, c, d) {
        const cut = this._pointerCut.join(',');
        this._pointerCut = [-1, -1];
        return cut;
      },
    ],
    // a page came to listen for its selection's changes
    [
      'slotsHeard',
      function (op, a, b, c, d) {
        this._watchSlots();
        return null;
      },
    ],
    // the slots signalled since the last microtask asked, in order
    [
      'signalSlots',
      function (op, a, b, c, d) {
        const slots = this._signalSlots;
        if (!slots.length) return '';
        this._signalSlots = [];
        return slots.map((slot) => this.idOf(slot)).join(',');
      },
    ],
    [
      'cssEventsHeard',
      function (op, a, b, c, d) {
        this.cssEventsHeard = true;
        return null;
      },
    ],
    [
      'selectionHeard',
      function (op, a, b, c, d) {
        this._selectionHeard = true;
        this._selectionSeen = this._handle.selectionKey?.() ?? '';
        return null;
      },
    ],
    // a page came to listen for what a pointer's moves make
    [
      'movesHeard',
      function (op, a, b, c, d) {
        this.movesHeard = true;
        const el = this._handle.pointerDrawn?.() ?? null;
        this._under = el;
        return el ? this.idOf(el) : 0;
      },
    ],
    [
      'pointIn',
      function (op, a, b, c, d) {
        // a read of the layout, of what the page's script changed as well
        this.flush();
        const v = this._seams.viewport();
        const at = this._handle.pointIn?.(
          a as 'offset' | 'layer',
          this._element(b),
          (c as number) + v.scrollX,
          (d as number) + v.scrollY,
        );
        return at ? `${at[0]},${at[1]}` : '';
      },
    ],
    // the document a node is in, and none for a document
    [
      'owner',
      function (op, a, b, c, d) {
        const node = this._node(a);
        return this._isDocument(node) ? 0 : this.idOf(this._ownerOf(node));
      },
    ],
    [
      'doctype',
      function (op, a, b, c, d) {
        return this._doctypeOf(this._node(a)).join('\u0000');
      },
    ],
    [
      'kids',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (!('children' in node) || isTemplate(node)) return '';
        const kids =
          b === 'elements'
            ? node.children.filter((k) => k instanceof Element)
            : node.children;
        return this._handOut(kids);
      },
    ],
    [
      ['first', 'last'],
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (!('children' in node) || !node.children.length) return 0;
        if (isTemplate(node)) return 0;
        return this.idOf(
          op === 'first' ? node.children[0] : node.children.at(-1),
        );
      },
    ],
    [
      ['next', 'prev'],
      function (op, a, b, c, d) {
        let at: AnyNode | null = this._node(a);
        do {
          at = op === 'next' ? at.next : at.prev;
        } while (at && b === 'element' && !(at instanceof Element));
        return this.idOf(at);
      },
    ],
    // whether its shadow-including root is a document (DOM 4.4): a frame's
    // and one a page made are documents as much as the one drawn is
    [
      'connected',
      function (op, a, b, c, d) {
        return this._isDocument(shadowIncludingRoot(this._node(a)));
      },
    ],
    [
      'contains',
      function (op, a, b, c, d) {
        const outer = this._node(a);
        for (let at: AnyNode | null = this._node(b); at; at = at.parent) {
          if (at === outer) return true;
        }
        return false;
      },
    ],
    [
      'equal',
      function (op, a, b, c, d) {
        return (
          DomUtils.getOuterHTML(this._node(a)) ===
          DomUtils.getOuterHTML(this._node(b))
        );
      },
    ],
    [
      'position',
      function (op, a, b, c, d) {
        return this._position(this._node(a), this._node(b));
      },
    ],
    [
      'text',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (node instanceof Text || node instanceof Comment) return node.data;
        if (node instanceof ProcessingInstruction) return node.data;
        if (node === this.document) return null;
        // `innerText`: what the document draws of it, where it is drawn
        if (
          b === 'rendered' &&
          node instanceof Element &&
          this._inDocument(node)
        ) {
          this.flush();
          const handle = this._seams.handle as Partial<HandleInternals>;
          const shown = handle.innerText?.(node);
          if (typeof shown === 'string') return shown;
        }
        return DomUtils.textContent(node);
      },
    ],
    [
      'setText',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (node instanceof ProcessingInstruction) {
          node.data = text(b);
          return null;
        }
        if (node instanceof Text || node instanceof Comment) {
          this._replaceData(node, 0, node.data.length, text(b));
          return null;
        }
        const parent = this._parent(a);
        this._replaceAll(parent, text(b) ? [new Text(text(b))] : []);
        return null;
      },
    ],
    // a node made in a document — the drawn one where none is named —
    // and an element in a namespace where one is: `~` for none
    [
      'create',
      function (op, a, b, c, d) {
        let node: AnyNode;
        if (a === 'element') {
          const el = new Element(text(b), {}, []);
          if (typeof d === 'string' && d) el.namespace = d === '~' ? '' : d;
          else MADE_AS_HTML.add(el);
          if (el.name === 'script') this._forceAsync.set(el, true);
          if (el.name === 'selectedcontent') selectedContentMade();
          node = el;
        } else if (a === 'text') node = new Text(text(b));
        else if (a === 'cdata') {
          node = new Text(text(b));
          CDATA_SECTIONS.add(node);
        } else if (a === 'pi') {
          const data = text(b);
          const space = data.indexOf(' ');
          node = new ProcessingInstruction(
            `?${data.slice(0, space)}`,
            data.slice(space + 1),
          );
        } else if (a === 'comment') node = new Comment(text(b));
        else node = new Document([]);
        const doc = c ? this._node(c) : this.document;
        if (doc !== this.document && this._isDocument(doc)) {
          this._owners.set(node, doc as Document);
        }
        return this.idOf(node);
      },
    ],
    // what a custom element's internals say of its ARIA semantics, by the
    // attribute it stands for, which the accessibility tree reads where
    // the element has no attribute of its own (`ARIA_DEFAULTS`)
    [
      'ariaDefault',
      function (op, a, b, c, d) {
        const el = this._element(a);
        let defaults = ARIA_DEFAULTS.get(el);
        if (c === null || c === undefined) {
          defaults?.delete(text(b));
        } else {
          if (!defaults) ARIA_DEFAULTS.set(el, (defaults = new Map()));
          defaults.set(text(b), text(c));
        }
        return null;
      },
    ],
    // a custom element `createElementNS` made with a prefix, given it once
    // its constructor has run (DOM 4.9, "create an element", 6.1.3.9): in
    // HTML's namespace by name, as one made with a prefix is
    [
      'setPrefix',
      function (op, a, b, c, d) {
        const el = this._node(a) as Element;
        el.name = `${text(b)}:${el.name.slice(el.name.indexOf(':') + 1)}`;
        el.namespace = HTML_NAMESPACE;
        MADE_AS_HTML.delete(el);
        return null;
      },
    ],
    [
      'createDoctype',
      function (op, a, b, c, d) {
        const name = text(a);
        const publicId = text(b);
        const systemId = text(c);
        const node = new ProcessingInstruction(
          '!doctype',
          `!DOCTYPE ${name}${publicId ? ` PUBLIC "${publicId}"` : ''}${
            systemId ? `${publicId ? '' : ' SYSTEM'} "${systemId}"` : ''
          }`,
        );
        this._doctypes.set(node, [name, publicId, systemId]);
        const doc = d ? this._node(d) : this.document;
        if (doc !== this.document) this._owners.set(node, doc as Document);
        return this.idOf(node);
      },
    ],
    // an XML document, empty: what `createDocument` fills
    [
      'newXml',
      function (op, a, b, c, d) {
        const doc = new Document([]);
        this._documents.add(doc);
        markXmlDocument(doc, text(a) || 'application/xml');
        return this.idOf(doc);
      },
    ],
    [
      'insert',
      function (op, a, b, c, d) {
        this._insert(this._parent(a), this._node(b), c ? this._node(c) : null);
        return null;
      },
    ],
    // DOM 4.2.3, "move" (`moveBefore`): the node put where it goes with
    // none of the removing and insertion steps run for it, so what it is
    // in the top layer, its scripts, its nonce and its render-blocking
    // stay as they were, and a custom element in it hears a move
    [
      'move',
      function (op, a, b, c, d) {
        this._moving += 1;
        try {
          this._insert(
            this._parent(a),
            this._node(b),
            c ? this._node(c) : null,
          );
        } finally {
          this._moving -= 1;
        }
        return null;
      },
    ],
    [
      'replace',
      function (op, a, b, c, d) {
        this._replace(this._parent(a), this._node(b), this._node(c));
        return null;
      },
    ],
    // what a parent holds replaced, as one record (DOM 4.2.6,
    // `replaceChildren`, "replace all"): a removal and an insertion
    // were two, which an observer told the children went and came back
    [
      'replaceChildren',
      function (op, a, b, c, d) {
        const parent = this._parent(a);
        const node = b ? this._node(b) : null;
        if (node) this._validInsert(parent, node, null, false);
        this._replaceAll(
          parent,
          !node
            ? []
            : this._isFragment(node)
              ? ((node as Document).children.slice() as ChildNode[])
              : [node as ChildNode],
        );
        return null;
      },
    ],
    // a node's data changed in place, and a text split in two, as the
    // standard has them move the ranges in them
    [
      'replaceData',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (!(node instanceof Text || node instanceof Comment)) {
          throw new DomError('InvalidNodeTypeError', 'Not character data.');
        }
        this._replaceData(node, Number(b), Number(c), text(d));
        return null;
      },
    ],
    [
      'splitText',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (!(node instanceof Text)) {
          throw new DomError('InvalidNodeTypeError', 'Not a text.');
        }
        return this.idOf(this._splitText(node, Number(b)));
      },
    ],
    // a node taken into another document, out of wherever it was
    // (`adoptNode`), and a copy of one made in it (`importNode`)
    [
      'adoptNode',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (this._isDocument(node)) {
          throw new DomError(
            'NotSupportedError',
            'A document cannot be adopted.',
          );
        }
        if (node instanceof ShadowRoot) {
          throw hierarchy('A shadow root cannot be adopted.');
        }
        if (node.parent) this._take(node as ChildNode);
        this._adopt(node, this._node(b) as Document);
        return null;
      },
    ],
    [
      'import',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (this._isDocument(node) || node instanceof ShadowRoot) {
          throw new DomError(
            'NotSupportedError',
            'That node cannot be imported.',
          );
        }
        const clone = this._clone(node, !!b);
        this._adopt(clone, this._node(c) as Document);
        if (this._custom) this._customMade(clone);
        return this.idOf(clone);
      },
    ],

    // --- node iterators, by id: the facade's runs the filter, and the
    // host keeps where it is, which a removal moves
    [
      'iterNew',
      function (op, a, b, c, d) {
        return this._iterators.make(this._node(a));
      },
    ],
    [
      'iterDrop',
      function (op, a, b, c, d) {
        this._iterators.drop(Number(a));
        return null;
      },
    ],
    [
      'iterGet',
      function (op, a, b, c, d) {
        const it = this._iterators.get(Number(a));
        return it
          ? `${this.idOf(it.reference.node)},${it.reference.before}`
          : '';
      },
    ],
    [
      'iterStep',
      function (op, a, b, c, d) {
        const it = this._iterators.get(Number(a));
        return it ? this.idOf(this._iterators.step(it, b === true)) : 0;
      },
    ],
    [
      'iterEnd',
      function (op, a, b, c, d) {
        // the step the filter took, kept where it was accepted
        const it = this._iterators.get(Number(a));
        if (it && it.candidate && b === true) it.reference = it.candidate;
        if (it) it.candidate = null;
        return null;
      },
    ],

    // --- ranges (`ranges.ts`), by id: the facade's `Range` holds one
    [
      'rangeNew',
      function (op, a, b, c, d) {
        return this._ranges.make(a ? this._node(a) : this.document);
      },
    ],
    [
      'rangeDrop',
      function (op, a, b, c, d) {
        this._ranges.drop(Number(a));
        return null;
      },
    ],
    [
      'rangeClone',
      function (op, a, b, c, d) {
        const r = this._ranges.get(Number(a));
        return this._ranges.add(new LiveRange(r.sc, r.so, r.ec, r.eo));
      },
    ],
    // where the text of a range is drawn: x, y, width and height in the
    // document's CSS pixels a rectangle, flat, or '' where the document
    // draws no text there (`Range.getClientRects`)
    [
      'rangeRects',
      function (op, a, b, c, d) {
        this.flush();
        const r = this._ranges.get(Number(a));
        const rects = this._inDocument(r.sc)
          ? this._handle.textRects?.(r.sc, r.so, r.ec, r.eo)
          : null;
        return rects
          ? rects.map((q) => `${q.x},${q.y},${q.width},${q.height}`).join(',')
          : '';
      },
    ],
    // where an `OpaqueRange`'s text is drawn in its field: x, y, width and
    // height in the document's CSS pixels a rectangle, flat, as
    // `rangeRects` has them, from the window's logical pixels its widget
    // lays the text out in; '' where it has no widget
    [
      'valueRangeRects',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const start = Number(b) >>> 0;
        const end = Number(c) >>> 0;
        const answer = this._handle.controlRangeRects?.(el, start, end);
        const v = this._seams.viewport();
        const zoom = v.zoom || 1;
        const doc = (q: Rect): Rect => ({
          x: (q.x - v.left) / zoom + v.scrollX,
          y: (q.y - v.top) / zoom + v.scrollY,
          width: q.width / zoom,
          height: q.height / zoom,
        });
        const field = this._handle.elementRect(el);
        // a widget is laid out inside its field's box, its border box or
        // its content box: one mounted in this render and not laid out yet,
        // as in the script that made the range, is not
        const at = answer && doc(answer.box);
        const placed =
          !!at &&
          !!field &&
          at.x >= field.x - 1 &&
          at.y >= field.y - 1 &&
          at.x + at.width <= field.x + field.width + 1 &&
          at.y + at.height <= field.y + field.height + 1;
        const rects = placed ? answer.rects.map(doc) : null;
        if (!rects) {
          // where it will draw the text, from the field's own rect
          const box = field;
          const offsets =
            box && this._handle.fieldRangeOffsets?.(el, start, end);
          if (!box || !offsets?.length) return '';
          // a range with nothing in it is drawn nowhere, as its widget says
          if (end <= start) return '';
          return offsets
            .map((q) => `${box.x + q.x},${box.y + q.y},${q.width},${q.height}`)
            .join(',');
        }
        return rects
          .map((q) => `${q.x},${q.y},${q.width},${q.height}`)
          .join(',');
      },
    ],
    // the boundary point nearest a point of the viewport's, in CSS
    // pixels: a node's id and an offset, or '' (`caretPositionFromPoint`)
    [
      'textAt',
      function (op, a, b, c, d) {
        this.flush();
        const v = this._seams.viewport();
        const x = Number(a);
        const y = Number(b);
        if (!(x >= 0 && y >= 0 && x < v.width && y < v.height)) return '';
        const px = v.left + x * v.zoom;
        const py = v.top + y * v.zoom;
        const hit = this._handle.elementAt(px, py);
        const caret = hit && this._caretOn(hit, px, py, c === 'range');
        if (caret) return `${this.idOf(caret.node)},${caret.offset}`;
        const at = this._handle.textPointAt?.(px, py);
        return at ? `${this.idOf(at.node)},${at.offset}` : '';
      },
    ],
    // the page's custom highlights (`CSS.highlights`), as JSON: each one's
    // name, priority and ranges — a live range by its id, a static one by
    // its two points — drawn at the next flush; or, with a document's
    // id, a frame's window's, drawn in the frame
    [
      'highlights',
      function (op, a, b, c, d) {
        const doc = b ? (this._node(b) as Document) : this.document;
        const spec = JSON.parse(text(a)) as HighlightSpec[];
        if (spec.length) this._highlightSpecs.set(doc, spec);
        else if (this._highlightsTold.has(doc)) {
          this._highlightSpecs.set(doc, []);
        } else this._highlightSpecs.delete(doc);
        return null;
      },
    ],
    [
      'rangeGet',
      function (op, a, b, c, d) {
        const r = this._ranges.get(Number(a));
        return `${this.idOf(r.sc)},${r.so},${this.idOf(r.ec)},${r.eo}`;
      },
    ],
    [
      'rangeSet',
      function (op, a, b, c, d) {
        this._ranges.set(
          this._ranges.get(Number(a)),
          this._node(b),
          Number(c),
          d === true,
        );
        return null;
      },
    ],
    // a selection's composed range (Selection API): made as a range is,
    // and set by its two points, which may be in different trees
    [
      'rangeComposed',
      function (op, a, b, c, d) {
        this._ranges.get(Number(a)).composed = true;
        return null;
      },
    ],
    [
      'rangeSetComposed',
      function (op, a, b, c, d) {
        const [sc, so, ec, eo, leader] = JSON.parse(text(b)) as number[];
        this._ranges.setComposed(
          this._ranges.get(Number(a)),
          this._node(sc),
          so,
          this._node(ec),
          eo,
          leader ? this._ranges.get(leader) : null,
        );
        return null;
      },
    ],
    // where one boundary point is from another in shadow-including tree
    // order, in any trees of a document: -1, 0 or 1
    [
      'pointOrder',
      function (op, a, b, c, d) {
        return composedCompare(
          this._node(a),
          Number(b) || 0,
          this._node(c),
          Number(d) || 0,
        );
      },
    ],
    [
      'rangeBeside',
      function (op, a, b, c, d) {
        const how = text(c);
        this._ranges.setBeside(
          this._ranges.get(Number(a)),
          this._node(b),
          how.startsWith('start'),
          how.endsWith('After'),
        );
        return null;
      },
    ],
    [
      'rangeSelect',
      function (op, a, b, c, d) {
        const r = this._ranges.get(Number(a));
        if (c === true) this._ranges.selectNodeContents(r, this._node(b));
        else this._ranges.selectNode(r, this._node(b));
        return null;
      },
    ],
    [
      'rangeCollapse',
      function (op, a, b, c, d) {
        this._ranges.collapse(this._ranges.get(Number(a)), b === true);
        return null;
      },
    ],
    [
      'rangeCompare',
      function (op, a, b, c, d) {
        return this._ranges.compare(
          this._ranges.get(Number(a)),
          Number(b),
          this._ranges.get(Number(c)),
        );
      },
    ],
    [
      'rangeCommon',
      function (op, a, b, c, d) {
        return this.idOf(
          this._ranges.commonAncestor(this._ranges.get(Number(a))),
        );
      },
    ],
    [
      'rangeDelete',
      function (op, a, b, c, d) {
        this._ranges.deleteContents(this._ranges.get(Number(a)));
        return null;
      },
    ],
    [
      'rangeContents',
      function (op, a, b, c, d) {
        return this.idOf(
          this._ranges.contents(this._ranges.get(Number(a)), b === true),
        );
      },
    ],
    [
      'rangeInsert',
      function (op, a, b, c, d) {
        this._ranges.insertNode(
          this._ranges.get(Number(a)),
          this._node(b) as ChildNode,
        );
        return null;
      },
    ],
    [
      'rangeSurround',
      function (op, a, b, c, d) {
        this._ranges.surround(
          this._ranges.get(Number(a)),
          this._node(b) as ChildNode,
        );
        return null;
      },
    ],
    [
      'rangeText',
      function (op, a, b, c, d) {
        return this._ranges.text(this._ranges.get(Number(a)));
      },
    ],
    [
      'rangePoint',
      function (op, a, b, c, d) {
        return this._ranges.point(
          this._ranges.get(Number(a)),
          this._node(b),
          Number(c),
          d === true,
        );
      },
    ],
    [
      'rangeIntersects',
      function (op, a, b, c, d) {
        return this._ranges.intersects(
          this._ranges.get(Number(a)),
          this._node(b),
        );
      },
    ],
    [
      'remove',
      function (op, a, b, c, d) {
        const node = this._node(a) as ChildNode;
        if (node.parent) this._take(node);
        return null;
      },
    ],
    // `script.async`: forced on in a script a script made, until it is
    // set (HTML 4.12.1)
    [
      'scriptForceAsync',
      function (op, a, b, c, d) {
        return this._forceAsync.get(this._element(a)) === true;
      },
    ],
    [
      'scriptAsyncSet',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (this._forceAsync.has(el)) this._forceAsync.set(el, false);
        return null;
      },
    ],
    // a script's text as a Trusted Types sink set it (`SCRIPT_TEXTS`)
    [
      'scriptText',
      function (op, a, b, c, d) {
        setScriptText(this._element(a), text(b));
        return null;
      },
    ],
    [
      'clone',
      function (op, a, b, c, d) {
        const node = this._node(a);
        const clone = this._clone(node, !!b);
        if (this._custom && !this._inTemplate(node)) this._customMade(clone);
        return this.idOf(clone);
      },
    ],

    // --- attributes
    [
      'attr',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const name = text(b);
        if (name === 'checked' && this._isDirtyBox(el)) {
          return this._checkedDefaults.get(el)!;
        }
        // an option's content attribute, where its selectedness is kept in
        // the attribute (`setSelectedness`)
        if (name === 'selected' && el.name === 'option') {
          const kept = selectedDefault(el);
          if (kept !== undefined) return kept;
        }
        return el.attribs[name] ?? null;
      },
    ],
    [
      'attrs',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const names = Object.keys(el.attribs);
        const kept = el.name === 'option' ? selectedDefault(el) : undefined;
        if (kept !== undefined) {
          const listed = names.filter((n) => n !== 'selected');
          if (kept !== null) listed.push('selected');
          return listed.join('\u0000');
        }
        if (!this._isDirtyBox(el)) return names.join('\u0000');
        // the default a dirty box's `checked` is, and not its state
        const listed = names.filter((n) => n !== 'checked');
        if (this._checkedDefaults.get(el) !== null) listed.push('checked');
        return listed.join('\u0000');
      },
    ],
    [
      'setAttr',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const name = text(b);
        if (name === 'checked' && this._isDirtyBox(el)) {
          this._defaultChecked(el, text(c));
          return null;
        }
        if (name === 'selected' && el.name === 'option') {
          this._selectedAttribute(el, text(c));
          return null;
        }
        const oldValue = el.attribs[name] ?? null;
        el.attribs[name] = text(c);
        if (name === 'async' && this._forceAsync.has(el)) {
          this._forceAsync.set(el, false);
        }
        this._changed(el, 'attributes', name, oldValue);
        if (name === 'loading') this._lazyLoadingChanged(el);
        // a frame given another address, or another `srcdoc`, goes there:
        // where its document is this realm's, once its `navigate` lets it
        // (`frameAttributeNavigate`), which the address answered is for
        if (this._sendsFrame(el, name, true)) {
          const asked = this._attributeNavigation(el);
          if (asked) return asked;
          this._attributeStep(el);
          this._frameSent.delete(el);
          this._loadFrame(el, true);
        } else if (
          this._framesLoaded &&
          ((el.name === 'object' && name === 'data') ||
            (el.name === 'embed' && name === 'src'))
        ) {
          // and one put in with nothing to show has something now; while
          // the parse goes on it is one of those `loadFrames` will find
          this._frameIn(el);
        }
        return null;
      },
    ],
    // the namespace `setAttributeNS` gives an attribute, which no prefix
    // around it need say, for what a selector reads of it
    // the scripts `createContextualFragment` parsed, which run as they
    // are put in a document as a parser's would not (DOM's Range,
    // "unmark all scripts in fragment as already started"); a parser in
    // its fragment scripting mode leaves their `async` forced on
    // (whatwg/html#13079), so an external one runs as soon as it can, in
    // no order with the rest (HTML 4.12.1.1)
    [
      'scriptsUnstarted',
      function (op, a, b, c, d) {
        const at = this._node(a);
        const kids = 'children' in at ? at.children : [];
        for (const el of DomUtils.findAll(
          (e) => isStyleOrScript(e) && tagOf(e) === 'script',
          kids as AnyNode[],
        )) {
          this.inert.delete(el);
          forgetUnended(el);
          if (!this._forceAsync.has(el)) this._forceAsync.set(el, true);
        }
        return null;
      },
    ],
    // the namespace of an attribute, as its `Attr` answers it
    [
      'attrNamespace',
      function (op, a, b, c, d) {
        return attributeNamespaceOf(this._element(a), text(b)) ?? '';
      },
    ],
    [
      'attrSpace',
      function (op, a, b, c, d) {
        const el = this._element(a);
        let spaces = ATTRIBUTE_SPACES.get(el);
        if (!spaces) ATTRIBUTE_SPACES.set(el, (spaces = new Map()));
        spaces.set(text(b), text(c));
        return null;
      },
    ],
    [
      'delAttr',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const name = text(b);
        if (name === 'checked' && this._isDirtyBox(el)) {
          this._defaultChecked(el, null);
          return null;
        }
        if (name === 'selected' && el.name === 'option') {
          this._selectedAttribute(el, null);
          return null;
        }
        if (name in el.attribs) {
          const oldValue = el.attribs[name];
          delete el.attribs[name];
          ATTRIBUTE_SPACES.get(el)?.delete(name);
          if (name === 'disabled' && el.name === 'link') enableLink(el);
          this._changed(el, 'attributes', name, oldValue);
          if (name === 'loading') this._lazyLoadingChanged(el);
          // a frame that loses its `srcdoc` goes to its `src`, and one that
          // loses its `src` to `about:blank`
          if (this._sendsFrame(el, name, false)) {
            this._frameSent.delete(el);
            this._loadFrame(el, true);
          }
        }
        return null;
      },
    ],
    [
      'style',
      function (op, a, b, c, d) {
        return declarationValue(this._inlineStyle(this._element(a)), text(b));
      },
    ],
    [
      'stylePriority',
      function (op, a, b, c, d) {
        return declarationPriority(
          this._inlineStyle(this._element(a)),
          text(b),
        );
      },
    ],
    [
      'styleNames',
      function (op, a, b, c, d) {
        return declarationNames(this._inlineStyle(this._element(a)));
      },
    ],
    // `style.cssText`, serialized as CSSOM serializes a block, each
    // declaration ended: CodeMirror appends `visibility: hidden` to it
    [
      'styleText',
      function (op, a, b, c, d) {
        return declarationText(this._inlineStyle(this._element(a)));
      },
    ],
    // an element's nonce, and one a script sets without its attribute
    [
      'nonce',
      function (op, a, b, c, d) {
        const el = this._element(a);
        return this._nonceSlot.get(el) ?? el.attribs.nonce ?? '';
      },
    ],
    // a `style` CSSOM is about to write (`cssText`), which no policy
    // holds back
    [
      'styleByCssom',
      function (op, a, b, c, d) {
        this._styleByCssom.set(this._element(a), text(b));
        return null;
      },
    ],
    [
      'setNonce',
      function (op, a, b, c, d) {
        this._nonceSlot.set(this._element(a), text(b));
        return null;
      },
    ],
    [
      'setStyle',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const oldValue = el.attribs.style ?? null;
        // a block a policy kept from being parsed holds nothing to add to
        // in a document in quirks mode a bare number is a length where the
        // quirk takes one (`el.style.height = 100`)
        const value = isQuirksDocument(this._ownerOf(el))
          ? quirkyLength(text(b), text(c))
          : text(c);
        const written = withDeclaration(
          this._inlineStyle(el) ?? null,
          text(b),
          value,
          d,
        );
        if (written === null) return null;
        // a declaration set as it was, or a property removed that was not
        // there, changes nothing, and no record says it did (CSSOM 6.7.2:
        // only an update runs "update style attribute")
        if (
          written ===
          serializeDeclarations(declarationsIn(this._inlineStyle(el)))
        ) {
          return null;
        }
        // the attribute is the block serialized, the empty one included
        el.attribs.style = written;
        // what CSSOM wrote is no inline content a policy holds back (CSP
        // 3, 4.2.3 is asked of the attribute as markup or `setAttribute`
        // sets it)
        if (written) this._styleByCssom.set(el, written);
        this._changed(el, 'attributes', 'style', oldValue);
        return null;
      },
    ],
    // the same of a rule's block, handed over as its text, which the
    // facade writes back to the rule itself (`replaceRule`)
    [
      'blockValue',
      function (op, a, b, c, d) {
        return c === 'font-face'
          ? faceDeclarationValue(text(a), text(b))
          : c === 'page'
            ? pageDeclarationValue(text(a), text(b))
            : declarationValue(text(a), text(b));
      },
    ],
    [
      'blockPriority',
      function (op, a, b, c, d) {
        return c === 'font-face'
          ? ''
          : c === 'page'
            ? pageDeclarations(text(a)).find(
                (d) => d.prop === text(b).toLowerCase(),
              )?.important
              ? 'important'
              : ''
            : declarationPriority(text(a), text(b));
      },
    ],
    [
      'blockNames',
      function (op, a, b, c, d) {
        return b === 'font-face' || b === 'page'
          ? (b === 'page' ? pageDeclarations : faceDeclarations)(text(a))
              .map((d) => d.prop)
              .join(',')
          : declarationNames(text(a));
      },
    ],
    // the style fields a property sets, joined by commas, a shorthand's
    // its longhands': what replacing an animation counts properties by
    [
      'longhands',
      function (op, a, b, c, d) {
        return fieldsOfProperty(text(a)).join(',');
      },
    ],
    [
      'blockText',
      function (op, a, b, c, d) {
        return b === 'font-face' || b === 'page'
          ? serializeDeclarations(
              (b === 'page' ? pageDeclarations : faceDeclarations)(text(a)),
            )
          : declarationText(text(a));
      },
    ],
    [
      'pageBlockSet',
      function (op, a, b, c, d) {
        return withPageDeclaration(text(a), text(b), text(c), d);
      },
    ],
    [
      'faceBlockSet',
      function (op, a, b, c, d) {
        return withFaceDescriptor(text(a), text(b), text(c));
      },
    ],
    [
      'blockSet',
      function (op, a, b, c, d) {
        return withDeclaration(text(a), text(b), text(c), d);
      },
    ],
    // an `@counter-style` rule's text read as its `CSSCounterStyleRule`
    // reads it (CSS Counter Styles 3, 9): its name and its descriptors,
    // each serialized, or null where its name is no counter style's
    // an `@font-palette-values` rule's parts and its text, as JSON, or
    // null where it names no palette (`palette-values-rule.ts`)
    [
      'paletteValues',
      function (op, a, b, c, d) {
        const rule = text(a);
        // the block's `{`, past an escaped one in the name (`--\{`)
        const open = rule.search(/(?<!\\)\{/);
        const close = rule.lastIndexOf('}');
        if (open < 0) return null;
        const parts = paletteValuesParts(
          rule.slice(0, open).replace(/^@font-palette-values/i, ''),
          parseDeclarations(
            rule.slice(open + 1, close > open ? close : undefined),
          ),
        );
        return parts === null
          ? null
          : JSON.stringify({ ...parts, text: paletteValuesText(parts) });
      },
    ],
    [
      'paletteValuesName',
      function (op, a, b, c, d) {
        return paletteValuesName(text(a)) !== null;
      },
    ],
    // an `@font-feature-values` rule's parts, as JSON, or null where it
    // is no rule (`feature-values-rule.ts`)
    [
      'featureValues',
      function (op, a, b, c, d) {
        const parts = featureValuesParts(text(a));
        return parts === null ? null : JSON.stringify(parts);
      },
    ],
    // a rule's text from its parts, as the CSSOM serializes it
    [
      'featureValuesText',
      function (op, a, b, c, d) {
        return featureValuesText(JSON.parse(text(a)) as FeatureValuesParts);
      },
    ],
    // a prelude's families as a list serializes them, or null
    [
      'featureValuesFamilies',
      function (op, a, b, c, d) {
        return featureValuesFamilies(text(a));
      },
    ],
    // whether a feature type takes as many numbers
    [
      'featureValuesCount',
      function (op, a, b, c, d) {
        return featureValuesCount(text(a), Number(b));
      },
    ],
    [
      'counterStyle',
      function (op, a, b, c, d) {
        const rule = text(a);
        const open = rule.indexOf('{');
        const close = rule.lastIndexOf('}');
        if (open < 0) return null;
        const parts = counterStyleRuleParts(
          rule.slice(0, open).replace(/^@counter-style/i, ''),
          parseDeclarations(
            rule.slice(open + 1, close > open ? close : undefined),
          ),
        );
        return parts === null ? null : JSON.stringify(parts);
      },
    ],
    // a descriptor's value as its grammar takes it, serialized, or null
    [
      'counterStyleValue',
      function (op, a, b, c, d) {
        return counterStyleDescriptorText(text(a), text(b));
      },
    ],
    [
      'counterStyleName',
      function (op, a, b, c, d) {
        return counterStyleNameAllowed(text(a));
      },
    ],
    // whether descriptors make a rule its system can count with
    [
      'counterStyleWorks',
      function (op, a, b, c, d) {
        return counterStyleDescriptorsWork(JSON.parse(text(a)));
      },
    ],
    // a keyframe's block, without what no keyframe takes: the animation
    // properties but its timing function and its composition (CSS
    // Animations 1, 3; CSS Animations 2, 4), dropped as they are read,
    // so a shorthand takes nothing it did not declare
    [
      'keyframeBlock',
      function (op, a, b, c, d) {
        return serializeDeclarations(
          declarationsIn(text(a)).filter(
            (x) =>
              !/^animation(?:-|$)/.test(x.prop) ||
              /^animation-(?:timing-function|composition)$/.test(x.prop),
          ),
        );
      },
    ],

    // --- shadow trees, which `<Html>` draws: one attached builds the
    // document again at the next flush, as a new tree to draw
    [
      'attachShadow',
      function (op, a, b, c, d) {
        const host = this._element(a);
        const mode = b === 'closed' ? 'closed' : 'open';
        const current = shadowRootOf(host);
        // a declarative root is the script's to take, emptied, where it
        // asks for its mode (DOM 4.9, "attach a shadow root", step 4)
        if (current?.declarative && current.mode === mode) {
          this._replaceAll(current, []);
          current.declarative = false;
          return this.idOf(current);
        }
        if (current) {
          throw new DomError(
            'NotSupportedError',
            "Failed to execute 'attachShadow' on 'Element': Shadow root cannot be created on a host which already hosts a shadow tree.",
          );
        }
        const [clonable, serializable, manual] = text(d).split(',');
        const root = attachShadow(host, {
          mode,
          delegatesFocus: c === true,
          clonable: clonable === '1',
          serializable: serializable === '1',
          slotAssignment: manual === '1' ? 'manual' : 'named',
        });
        if (!root) {
          throw new DomError(
            'NotSupportedError',
            "Failed to execute 'attachShadow' on 'Element': This element does not support attachShadow",
          );
        }
        this._tell(host, { type: 'shadowRoot', target: host });
        return this.idOf(root);
      },
    ],
    // an open root, or a closed one where the element's own internals ask
    [
      'shadowRoot',
      function (op, a, b, c, d) {
        const root = shadowRootOf(this._element(a));
        return root && (root.mode === 'open' || b === true)
          ? this.idOf(root)
          : 0;
      },
    ],
    [
      'shadowHost',
      function (op, a, b, c, d) {
        return this.idOf((this._node(a) as ShadowRoot).host);
      },
    ],
    // a shadow root's `clonable` and `serializable`
    [
      'shadowFlags',
      function (op, a, b, c, d) {
        const root = this._node(a) as ShadowRoot;
        return `${root.clonable ? 1 : 0}${root.serializable ? 1 : 0}${root.slotAssignment === 'manual' ? 1 : 0}`;
      },
    ],
    // `slot.assign(...nodes)`: the slot's manually assigned nodes, which
    // a root whose slot assignment is manual draws (HTML 4.12.4)
    [
      'assignSlot',
      function (op, a, b, c, d) {
        const slot = this._element(a);
        const nodes = text(b)
          ? text(b)
              .split(',')
              .map((id) => this._node(Number(id)) as ChildNode)
          : [];
        const before = nodes.map((n) => assignedSlot(n));
        assignToSlot(slot, nodes);
        this._slotsMoved(slot);
        for (const was of before) if (was) this._slotsMoved(was);
        // and drawn: the flat tree of each host whose slot it moved is
        // another, which no node's place says, so its boxes are built again
        // as for a shadow tree attached, where its fallback stayed drawn
        const hosts = new Set<Element>();
        for (const at of [slot, ...before]) {
          const host = at ? shadowRootAround(at)?.host : null;
          if (host) hosts.add(host);
        }
        for (const host of hosts) {
          this._tell(host, { type: 'shadowRoot', target: host });
        }
        return null;
      },
    ],
    // the slot a node is assigned to (DOM 4.2.2.3), where its tree is
    // open, or whatever its tree where the flat tree is asked for
    [
      'assignedSlot',
      function (op, a, b, c, d) {
        const slot = assignedSlot(this._node(a) as ChildNode);
        if (!slot) return 0;
        if (b !== true && shadowRootAround(slot)?.mode !== 'open') return 0;
        return this.idOf(slot);
      },
    ],
    // what a slot is assigned, its own children for a fallback where it
    // is asked to flatten, and the slots in that, theirs
    [
      'assignedNodes',
      function (op, a, b, c, d) {
        const out: ChildNode[] = [];
        const add = (slot: Element, flatten: boolean): void => {
          const root = shadowRootAround(slot);
          const assigned = root ? root.assignedTo(slot) : [];
          const nodes = assigned.length || !flatten ? assigned : slot.children;
          for (const node of nodes) {
            if (
              flatten &&
              node instanceof Element &&
              node.name === 'slot' &&
              shadowRootAround(node)
            ) {
              add(node, true);
            } else out.push(node);
          }
        };
        add(this._element(a), b === true);
        return out.map((n) => this.idOf(n)).join(',');
      },
    ],
    [
      'shadowMode',
      function (op, a, b, c, d) {
        return (this._node(a) as ShadowRoot).mode;
      },
    ],
    [
      'shadowDelegates',
      function (op, a, b, c, d) {
        return (this._node(a) as ShadowRoot).delegatesFocus;
      },
    ],
    // whether an element is a focusable area of itself (HTML 6.6.2):
    // what a host that delegates its focus hands it to, and what a
    // dialog's focusing steps look for in it. One that is not rendered is
    // none, as `hidden` makes it, or a closed dialog around it: 2 for one
    // Tab reaches too, which is all a dialog's steps take, 1 for one it
    // does not, 0 for none
    // HTML 8.1.7.3, the focus fixup: what had the focus and lost what
    // took it for it, where it is no focusable area now — one disabled,
    // hidden or no longer focusable — to be blurred
    // — or one whose stop still has it, since what the report of stops
    // says comes with a render of `<Html>`, which a frame does not wait
    // for: asked of the stop's element now, a frame finds it as the change
    // left it, wherever the render is
    [
      'focusFixup',
      function (op, a, b, c, d) {
        const el =
          this._handle.focusLost?.() ??
          this._handle.focusHeld?.() ??
          this._waitingFocus() ??
          null;
        if (!el) {
          // what still holds the focus, which only inertness takes it
          // from without a render: asked at each frame, so with no layout
          const held = this._focusedArea();
          return held && this._ownerOf(held) === this.document && isInert(held)
            ? this.idOf(held)
            : 0;
        }
        if (this._ownerOf(el) !== this.document) return 0;
        return this._focusableArea(el, false) === 0 ? this.idOf(el) : 0;
      },
    ],
    [
      'focusable',
      function (op, a, b, c, d) {
        return this._focusableArea(this._element(a), true);
      },
    ],
    // a dialog's focusing steps put an end to autofocus in the top-level
    // document of their own origin (HTML 4.11.4.2): its candidates go,
    // and its autofocus processed flag is set
    [
      'autofocusProcessed',
      function (op, a, b, c, d) {
        let top: DomHost = this;
        while (top.frameParent) top = top.frameParent;
        if (top !== this && top.origin !== this.origin) return null;
        top._autofocused = true;
        top._autofocus = [];
        setAutofocusProcessed(top.document);
        return null;
      },
    ],
    // a declarative root whose registry is null, which the page's
    // registries are kept by
    [
      'shadowRegistryNull',
      function (op, a, b, c, d) {
        return (this._node(a) as ShadowRoot).registryNull;
      },
    ],
    // whether the parser has made an element or a root of no registry
    [
      'registriesParsedNull',
      function (op, a, b, c, d) {
        return parsedNullRegistries();
      },
    ],
    // whether an element has no registry where its parent would give it
    // one: the parser wrote it with `customelementregistry` (true), or
    // it is a top element of a template's contents, whose document has
    // none (HTML 4.12.3) until it is adopted ('template')
    [
      'elementRegistryNull',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (parsedWithNullRegistry(el)) return true;
        const parent = el.parent;
        return (parent instanceof Element && parent.name === 'template') ||
          (parent !== null && CONTENT_FRAGMENTS.has(parent))
          ? 'template'
          : false;
      },
    ],

    // --- custom elements (`_custom…`)
    // a name defined, local name `b` (its own, or the element an `is`
    // extends), and the elements in document `c`, where one is named, it
    // upgrades, in shadow-including tree order (HTML 4.13.4, `define()`,
    // "upgrade particular elements within a document")
    [
      'ceDefine',
      function (op, a, b, c, d) {
        const name = text(a);
        const local = text(b);
        (this._custom ??= { names: new Set(), log: [] }).names.add(name);
        if (!c) return '';
        const found: number[] = [];
        this._customWalk(this._node(c), (el) => {
          if (
            el.name !== local ||
            (el.namespace && el.namespace !== HTML_NAMESPACE)
          ) {
            return;
          }
          if (local === name || isValueOf(el) === name)
            found.push(this.idOf(el));
        });
        return found.join(',');
      },
    ],
    // the elements in a node that may be custom elements, for
    // `customElements.upgrade()`
    [
      'ceCandidates',
      function (op, a, b, c, d) {
        const found: number[] = [];
        if (!this._custom) return '';
        this._customWalk(this._node(a), (el) => {
          if (this._customCandidate(el)) found.push(this.idOf(el));
        });
        return found.join(',');
      },
    ],
    // what was connected from now on, for the scoped registries the page
    // gives nodes (`_scoped`)
    [
      'ceScoped',
      function (op, a, b, c, d) {
        this._scoped ??= [];
        this._s.scopedHosts.add(this);
        return null;
      },
    ],
    // the elements and the shadow roots in a node, itself first, in
    // shadow-including tree order: what a scoped registry's may be among
    [
      'ceTree',
      function (op, a, b, c, d) {
        const found: number[] = [];
        this._customWalk(this._node(a), (el) => {
          found.push(this.idOf(el));
          const root = shadowRootOf(el);
          if (root) found.push(this.idOf(root));
        });
        return found.join(',');
      },
    ],
    // what happened to them since the last time, as JSON: what was
    // connected first, then what happened to the custom elements
    [
      'ceTake',
      function (op, a, b, c, d) {
        const custom = this._custom;
        const scoped = this._scoped;
        if (!custom?.log.length && !scoped?.length) return '';
        const log = [...(scoped ?? []), ...(custom?.log ?? [])];
        if (custom) custom.log = [];
        if (scoped) this._scoped = [];
        return JSON.stringify(log);
      },
    ],
    // an element a definition made a custom element: `:defined` from now
    // what a form-associated custom element submits: a string, entries
    // as JSON, or null for nothing
    [
      'formValue',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const value = typeof b === 'string' ? b : null;
        setCustomFormValue(
          el,
          value === null ? null : c === true ? JSON.parse(value) : value,
        );
        return null;
      },
    ],
    // an element's `is` value (DOM 4.9): what made it a customized
    // built-in, which a copy keeps, or the `is` it was parsed with; and
    // the one `createElement(name, { is })` gives an element it makes
    [
      'ceIs',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (typeof b === 'string') {
          setIsValue(el, b);
          return null;
        }
        return isValueOf(el) ?? null;
      },
    ],
    [
      'ceDefined',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (typeof c === 'string') setIsValue(el, c);
        markCustomized(el);
        if (b === true) markFormAssociated(el);
        // a definition that disables shadow, which a declarative root the
        // parser meets after it is refused by (HTML 13.2.6.4.4)
        if (d === true) SHADOW_DISABLED.add(el);
        if (this._isDocument(shadowIncludingRoot(el))) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-defined',
          });
        }
        return null;
      },
    ],

    // each of a list of form-associated custom elements' form owner and
    // whether it is disabled, `owner:1` or `owner:0`, which the facade
    // compares with what it told each callback last (HTML 4.10.17.3,
    // "reset the form owner", and 4.13.7, `formDisabledCallback`): one op
    // for all of them after an op that may have changed either
    [
      'faceStates',
      function (op, a, b, c, d) {
        const out: string[] = [];
        for (const id of text(a).split(',')) {
          const el = this._nodes.get(Number(id));
          if (!(el instanceof Element)) {
            out.push('0:0');
            continue;
          }
          const connected = this._isDocument(shadowIncludingRoot(el));
          const owner = customFormOwner(el, connected);
          out.push(`${this.idOf(owner)}:${isDisabled(el) ? 1 : 0}`);
        }
        return out.join(',');
      },
    ],

    // a dialog `showModal()` opened (true), or `close()` closed (false):
    // `:modal` and the top layer from now, told as a change of an
    // attribute nothing has, which only `:modal` reads. Whether it is
    // modal, given neither — taken out of the document, it is not.
    [
      'modal',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (
          typeof b === 'boolean' &&
          (!b || this._inShownDocument(el)) &&
          setModal(el, b) &&
          this._inShownDocument(el)
        ) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-modal',
          });
        }
        return isModal(el);
      },
    ],
    // an element made the fullscreen element or taken out (Fullscreen
    // 2), told as a change of an attribute nothing has, which
    // `:fullscreen` reads; given no `b`, whether it is fullscreen
    [
      'fullscreen',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (
          typeof b === 'boolean' &&
          (!b || this._inDocument(el)) &&
          setFullscreen(el, b) &&
          this._inDocument(el)
        ) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-fullscreen',
          });
        }
        return isFullscreen(el);
      },
    ],
    // a popover shown or hidden (HTML 6.12), told as a change of an
    // attribute nothing has, which only `:popover-open` reads; given no
    // `b`, whether it is showing — taken out of the document, it is not.
    // Shown, `c` is what showed it, its implicit anchor element, if
    // anything did
    [
      'popoverOpen',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (
          typeof b === 'boolean' &&
          (!b || this._inShownDocument(el)) &&
          setPopoverOpen(
            el,
            b,
            b && typeof c === 'number' ? this._element(c) : null,
          ) &&
          this._inShownDocument(el)
        ) {
          // an auto popover shown hides a control's picker, which is one
          // (HTML 6.12, "hide all popovers until")
          if (b && /^(?:|auto)$/i.test((el.attribs.popover ?? 'x').trim())) {
            this._hidePickers(el);
          }
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-popover-open',
          });
        }
        return isPopoverOpen(el);
      },
    ],

    // what started the navigation going on, or 0 where none is
    // (`:navigation-source`), told as a change of an attribute nothing has
    [
      'navigationSource',
      function (op, a, b, c, d) {
        const el = typeof a === 'number' && a ? this._element(a) : null;
        const was = this._navigationSource;
        if (was === el) return true;
        this._navigationSource = el;
        for (const [at, on] of [
          [was, false],
          [el, true],
        ] as const) {
          if (!at) continue;
          setNavigationSource(at, on);
          this._tell(at, {
            type: 'attributes',
            target: at,
            attributeName: '-rx-navigation-source',
          });
        }
        return true;
      },
    ],

    // `document.write` from a script the parser met: the markup goes into
    // the document after the script and after what it wrote before, as
    // the parser would have read it there (HTML 8.4.3). Its scripts run,
    // as a parser's do. False where no such script is running.
    [
      'write',
      function (op, a, b, c, d) {
        const script = this.writing;
        // where the parse waits at the script, into the input stream at the
        // insertion point, which the parser reads on from, as HTML's does.
        // The insertion point is the parser's, so a script that took itself
        // out of the document (`document.body.innerText = ''`) still writes
        // there, into what the parser has open
        if (
          script &&
          this._handle.parserWrite?.(script, text(a), (inline) =>
            this._runWritten(inline),
          )
        ) {
          this.parserInserted();
          return true;
        }
        // no insertion point: the facade opens the document, where nothing
        // running holds the counter (HTML 8.4.3, "document write steps")
        if (!script?.parent) return this.ignoreWrites > 0 ? false : 'open';
        // a document parsed whole before its scripts ran — a frame's, which
        // the page's realm made — takes it as a fragment after the script
        const kids = parseFragment(text(a));
        if (!kids.length) return true;
        const after = this._written.get(script) ?? script;
        const parent = after.parent ?? script.parent;
        this._put(parent, kids, after.next);
        this._written.set(script, kids[kids.length - 1]);
        return true;
      },
    ],

    // --- markup
    [
      'html',
      function (op, a, b, c, d) {
        const node = this._node(a);
        // in an XML document it is XML (DOM Parsing 2.2)
        if (anyXmlDocuments() && this._xml.has(this._ownerOf(node))) {
          const writer = {
            doctype: (n: AnyNode) => this._doctypeOf(n),
            cdata: (n: Text) => CDATA_SECTIONS.has(n),
          };
          return b
            ? serializeXml(node, writer)
            : (node as ParentNode).children
                .map((kid) => serializeXml(kid, writer))
                .join('');
        }
        // HTML's fragment serialization (HTML 13.3)
        return withIsWritten(node, () =>
          serializeHtml(node, b === true, this._htmlWriter(node)),
        );
      },
    ],
    // `getHTML()` (HTML 8.5.2): what a node holds, with the shadow trees
    // it asks for written as the declarative templates that make them —
    // the serializable ones where `b`, and those `c` lists
    [
      'getHTML',
      function (op, a, b, c, d) {
        const node = this._node(a) as ParentNode;
        const nodes = (list: string) =>
          new Set<AnyNode>(
            list
              .split(',')
              .filter(Boolean)
              .map((id) => this._node(Number(id))),
          );
        return serializeHtml(
          withShadowTemplates(node, b === true, nodes(text(c)), nodes(text(d))),
          false,
          this._htmlWriter(node),
        );
      },
    ],
    [
      'setHtml',
      function (op, a, b, c, d) {
        const parent = this._parent(a);
        // `setHTMLUnsafe` takes declarative shadow roots, as the document's
        // parser does (HTML 8.5.1)
        let kids = this._parseIn(parent, text(b), c === true);
        // sanitized before any of it is in the document, where a sanitizer
        // was named (HTML 8.6, "sanitize")
        if (typeof d === 'string') kids = this._sanitized(kids, d);
        // and what a template is handed is its content's, one that has one
        // keeping it (HTML 8.4, the `innerHTML` setter)
        this._replaceAll(
          (parent instanceof Element && TEMPLATE_CONTENTS.get(parent)) ||
            parent,
          kids,
        );
        if (!this._inDocument(parent)) this._imagesMade(parent.children);
        return null;
      },
    ],
    [
      'adjacent',
      function (op, a, b, c, d) {
        const node = this._node(a) as ChildNode;
        const where = text(b);
        const inside = where === 'afterbegin' || where === 'beforeend';
        // an HTML document's `<html>` is no context of `insertAdjacentHTML`'s,
        // `d`: a `<body>` is (HTML 8.5, step 3), as no element is.
        // `outerHTML`'s keeps it
        const around = inside ? node : node.parent;
        const context =
          d === true &&
          around instanceof Element &&
          tagOf(around) === 'html' &&
          !this._xml.has(this._ownerOf(around))
            ? null
            : around;
        const kids = this._parseIn(context, text(c));
        if (where === 'beforebegin' || where === 'afterend') {
          if (!node.parent) throw hierarchy('The element has no parent.');
          const before = where === 'beforebegin' ? node : node.next;
          this._put(node.parent, kids, before);
        } else if (where === 'afterbegin' || where === 'beforeend') {
          const parent = this._parent(a);
          const first = where === 'afterbegin' ? parent.children[0] : null;
          this._put(parent, kids, first ?? null);
        } else {
          throw new DomError('SyntaxError', `'${where}' is not a position.`);
        }
        return null;
      },
    ],
    // the HTML insertion methods (HTML 8.5.2): `appendHTML`, `prependHTML`,
    // `beforeHTML`, `afterHTML`, `replaceWithHTML` and their `Unsafe`
    // forms. `c` is where, then whether it is the safe form and whether
    // its scripts run; `d` the sanitizer's JSON, or none
    [
      'insertHtml',
      function (op, a, b, c, d) {
        const [where, flags = ''] = text(c).split(':');
        const node = this._node(a);
        const place = this._insertionPlace(node, where, false);
        if (!place) return null;
        if (flags[0] === '1' && DomHost._scriptContext(place.context)) {
          return null;
        }
        const kids = this._insertable(
          parseFragment(text(b), true, place.context),
          typeof d === 'string' ? d : null,
          flags[1] === '1',
        );
        this._put(place.parent, kids, place.before);
        if (where === 'replace' && node.parent === place.parent) {
          this._take(node as ChildNode);
        }
        this._patchWith(kids);
        if (!this._inDocument(place.parent)) this._imagesMade(kids);
        return null;
      },
    ],
    // the HTML streaming methods (HTML 8.5.4): a parser for the place,
    // made ready as the stream is, its number handed to the page
    [
      'streamHtml',
      function (op, a, b, c, d) {
        const where = text(b);
        const flags = text(c);
        const node = this._node(a);
        const place = this._insertionPlace(node, where, true)!;
        if (DomHost._scriptContext(place.context)) {
          throw new DomError(
            'NotSupportedError',
            'A script element takes no stream of HTML.',
          );
        }
        if (where === 'set') this._replaceAll(place.parent, []);
        if (where === 'replace') this._take(node as ChildNode);
        const n = this._htmlStreamNext++;
        this._htmlStreams.set(n, {
          parser: streamingFragment(place.context),
          parent: place.parent,
          before: place.before,
          sanitizer: typeof d === 'string' ? d : null,
          runScripts: flags[1] === '1',
        });
        return n;
      },
    ],
    [
      'streamHtmlWrite',
      function (op, a, b, c, d) {
        const stream = this._htmlStreams.get(Number(a));
        if (!stream)
          throw new DomError('InvalidStateError', 'The stream ended.');
        this._streamPut(Number(a), stream.parser.write(text(b)));
        return null;
      },
    ],
    [
      'streamHtmlClose',
      function (op, a, b, c, d) {
        const stream = this._htmlStreams.get(Number(a));
        if (!stream)
          throw new DomError('InvalidStateError', 'The stream ended.');
        try {
          this._streamPut(Number(a), stream.parser.end());
        } finally {
          this._htmlStreams.delete(Number(a));
        }
        return null;
      },
    ],
    [
      'streamHtmlAbort',
      function (op, a, b, c, d) {
        this._htmlStreams.delete(Number(a));
        return null;
      },
    ],
    [
      'content',
      function (op, a, b, c, d) {
        return this.idOf(templateContent(this._element(a)));
      },
    ],

    // --- selectors
    [
      'query',
      function (op, a, b, c, d) {
        const root = this._node(a);
        const options = this._queryOptions();
        // a view transition's pseudo-element is no element, and nor is a
        // highlight's
        if (this._transitionSelector(text(b))) return c ? '' : 0;
        const selector = this._withoutHighlights(text(b));
        if (selector === null) return c ? '' : 0;
        try {
          const query = this._query(selector, root);
          // one that tests the siblings after the root is css-select's to
          // walk (`prepareContext`); any other is a walk of what the root
          // holds, in the order css-select walks it
          if (
            (query as { shouldTestNextSiblings?: boolean })
              .shouldTestNextSiblings
          ) {
            if (c) {
              return this._handOut(selectAll(query, root as Element, options));
            }
            return this.idOf(selectOne(query, root as Element, options));
          }
          if (c) return this._handOut(allUnder(root, query));
          return this.idOf(firstUnder(root, query));
        } catch (error) {
          throw new DomError(
            'SyntaxError',
            `'${text(b)}' is not a valid selector: ${(error as Error).message}`,
          );
        }
      },
    ],
    [
      'matches',
      function (op, a, b, c, d) {
        if (this._transitionSelector(text(b))) return false;
        const selector = this._withoutHighlights(text(b));
        if (selector === null) return false;
        try {
          const el = this._element(a);
          return this._query(selector, el)(el);
        } catch {
          throw new DomError(
            'SyntaxError',
            `'${text(b)}' is not a valid selector.`,
          );
        }
      },
    ],
    [
      'parsedForm',
      function (op, a, b, c, d) {
        const from = this._element(a);
        const form = parsedForm(from);
        return form && this._ownerOf(form) === this._ownerOf(from)
          ? this.idOf(form)
          : 0;
      },
    ],
    [
      'closest',
      function (op, a, b, c, d) {
        if (this._transitionSelector(text(b))) return 0;
        const selector = this._withoutHighlights(text(b));
        if (selector === null) return 0;
        try {
          const from = this._element(a);
          const query = this._query(selector, from);
          for (let at: AnyNode | null = from; at; at = at.parent) {
            if (at instanceof Element && query(at)) return this.idOf(at);
          }
        } catch {
          throw new DomError(
            'SyntaxError',
            `'${text(b)}' is not a valid selector.`,
          );
        }
        return 0;
      },
    ],
    [
      'named',
      function (op, a, b, c, d) {
        return (
          this._namesOf((b ? this._node(b) : this.document) as Document).get(
            text(a),
          ) ?? []
        )
          .map((el) => this.idOf(el))
          .join(',');
      },
    ],
    [
      'docNames',
      function (op, a, b, c, d) {
        return this._documentNames(this._node(a) as Document);
      },
    ],
    [
      'byId',
      function (op, a, b, c, d) {
        return this.idOf(
          elementsIn(
            b ? (this._node(b) as ParentNode) : this.document,
            (el) => el.attribs.id === text(a),
            true,
          )[0],
        );
      },
    ],
    [
      'byTag',
      function (op, a, b, c, d) {
        const root = this._node(a) as ParentNode;
        const xml = this._xml.has(this._ownerOf(root) as Document);
        // in an HTML document, an HTML element by the name in ASCII lower
        // case and any other by the name as given (DOM 4.2.6.2), so
        // `FONT` finds no SVG `<font>` and `altGlyph` finds SVG's
        const raw = text(b);
        const lower = xml
          ? raw
          : raw.replace(/[A-Z]+/g, (c) => c.toLowerCase());
        const matches = (el: Element): boolean => {
          if (raw === '*') return true;
          if (raw === lower) return el.name === raw;
          if (el.name === lower) return namespaceOf(el) === HTML_NAMESPACE;
          return el.name === raw && namespaceOf(el) !== HTML_NAMESPACE;
        };
        return this._handOut(elementsIn(root, matches));
      },
    ],
    [
      'byTagNS',
      function (op, a, b, c, d) {
        const root = this._node(a) as ParentNode;
        const ns = text(b);
        const name = text(c);
        return this._handOut(
          elementsIn(
            root,
            (el) =>
              (ns === '*' || namespaceOf(el) === ns) &&
              (name === '*' ||
                el.name.slice(el.name.indexOf(':') + 1) === name),
          ),
        );
      },
    ],
    // the namespace a prefix reaches at a node
    [
      'lookupNamespace',
      function (op, a, b, c, d) {
        return namespaceFor(this._node(a), text(b));
      },
    ],
    // XML, parsed and serialized, and XPath over the tree
    [
      'parseXml',
      function (op, a, b, c, d) {
        const xml = xmlTree(text(a));
        // an `XMLHttpRequest`'s document is none at all where the markup is
        // not well-formed (XHR 3.6.9, "document response")
        if (!xml.wellFormed && text(c) === 'strict') return null;
        const kids = xml.wellFormed ? xml.kids : [parserError()];
        const doc = new Document(kids);
        for (const kid of kids) kid.parent = doc;
        this._documents.add(doc);
        markXmlDocument(doc, text(b));
        // read with XML scripting support disabled (XHR 3.6.9, DOMParser),
        // so its scripts are already started: none runs where it is moved
        // into a document, nor does a copy of it (`_copiedScripts`)
        for (const el of DomUtils.findAll(
          (e) => localNameOf(e) === 'script' && isStyleOrScript(e),
          kids,
        )) {
          this.inert.add(el);
        }
        return this.idOf(doc);
      },
    ],
    [
      'serializeXml',
      function (op, a, b, c, d) {
        return serializeXml(this._node(a), {
          doctype: (node) => this._doctypeOf(node),
          cdata: (node) => CDATA_SECTIONS.has(node),
        });
      },
    ],
    [
      'xpathPrefixes',
      function (op, a, b, c, d) {
        return JSON.stringify(prefixesIn(this._xpath(text(a))));
      },
    ],
    [
      'xpath',
      function (op, a, b, c, d) {
        const { node, attr, namespaces } = JSON.parse(text(b)) as {
          node: number;
          attr: string | null;
          namespaces: Record<string, string>;
        };
        const context =
          attr === null
            ? this._node(node)
            : new XAttr(this._element(node), attr);
        const root = attr === null ? context : this._node(node);
        const owner = this._isDocument(root as AnyNode)
          ? (root as Document)
          : this._ownerOf(root as AnyNode);
        const value = evaluateXPath(this._xpath(text(a)), context as XNode, {
          namespaces,
          html: !this._xml.has(owner as Document),
        });
        return JSON.stringify(
          Array.isArray(value)
            ? value.map((n) =>
                n instanceof XAttr ? [this.idOf(n.el), n.name] : this.idOf(n),
              )
            : value,
        );
      },
    ],
    [
      'byClass',
      function (op, a, b, c, d) {
        const wanted = text(b)
          .split(/[\t\n\f\r ]+/)
          .filter(Boolean);
        const root = this._node(a) as ParentNode;
        if (!wanted.length) return '';
        return this._handOut(
          elementsIn(root, (el) => {
            const has = (el.attribs.class ?? '').split(/[\t\n\f\r ]+/);
            return wanted.every((w) => has.includes(w));
          }),
        );
      },
    ],

    // --- the sheets
    // a `<style>`'s rules, where they are not the edit the page has
    // whether a page may read a `<link>`'s rules (CSSOM 6.1, origin
    // -clean), by where its sheet came from: null where nothing says yet
    [
      'sheetClean',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const response = this._imageDrawn(el)?.sheetResponse?.(el);
        if (!response) return null;
        if (response.type) return response.type !== 'opaque';
        // every address of the way, since a sheet that went through another
        // origin is opaque, home again or not
        return [...(response.through ?? []), response.url].every((url) =>
          this._ownImage(url),
        );
      },
    ],
    [
      'sheetRules',
      function (op, a, b, c, d) {
        const state = this._sheetOf(this._element(a));
        return state.version === b
          ? ''
          : `${state.version}\u0000${JSON.stringify(state.rules)}`;
      },
    ],
    [
      'sheetInsert',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const state = this._sheetOf(el);
        // one rule, and what follows it as much a syntax error as nothing
        const dropped = { any: false };
        const rules = cssRulesOf(text(b), dropped);
        const brace = rules.length === 1 ? rules[0].indexOf('{') : -1;
        const prelude =
          brace > 0 && !rules[0].startsWith('@')
            ? rules[0].slice(0, brace)
            : null;
        const highlights =
          prelude === null ? null : highlightSelectorValid(prelude);
        if (
          rules.length !== 1 ||
          dropped.any ||
          (prelude !== null &&
            (transitionSelectorValid(prelude) === false ||
              highlights === false ||
              // a `:has()` holds no other (Selectors 4, 14.1)
              (TWO_HAS.test(prelude) &&
                forgivenSelector(prelude, () => true) === null) ||
              // a selector the cascade does not take, as it parses a sheet:
              // a pseudo-class nobody has, `:-khtml-drag`, an argument
              // css-select takes as any text, as a query's
              (highlights === null &&
                transitionSelectorValid(prelude) === null &&
                !selectorList(prelude)) ||
              !anPlusBValid(prelude)))
        ) {
          throw new DomError(
            'SyntaxError',
            `Failed to parse the rule '${text(b)}'.`,
          );
        }
        // a highlight's name as `selectorText` serializes it
        if (highlights) {
          rules[0] = `${canonicalHighlights(prelude!)} ${rules[0].slice(brace)}`;
        }
        const index = Number(c);
        if (!(index >= 0 && index <= state.rules.length)) {
          throw new DomError(
            'IndexSizeError',
            `The index provided (${index}) is larger than the maximum index (${state.rules.length}).`,
          );
        }
        const was = state.version;
        state.rules.splice(index, 0, rules[0]);
        state.edited = true;
        state.version = this._s.sheetVersion += 1;
        this._sheetsChanged.add(el);
        return `${was}\u0000${state.version}\u0000${rules[0]}`;
      },
    ],
    // a `<style>`'s or a `<link>`'s sheet disabled, or let be (CSSOM
    // 6.1.1, `disabled`): out of the cascade while it is, told as a
    // change of an attribute nothing has, which the cascade reads
    [
      'sheetDisabled',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (setSheetDisabled(el, b === true)) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-sheet-disabled',
          });
        }
        return null;
      },
    ],
    [
      'sheetDelete',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const state = this._sheetOf(el);
        const index = Number(b);
        if (!(index >= 0 && index < state.rules.length)) {
          throw new DomError(
            'IndexSizeError',
            `The index provided (${index}) is outside the range [0, ${state.rules.length}).`,
          );
        }
        const was = state.version;
        state.rules.splice(index, 1);
        state.edited = true;
        state.version = this._s.sheetVersion += 1;
        this._sheetsChanged.add(el);
        return `${was}\u0000${state.version}`;
      },
    ],
    // `CSS.supports`: as `<Html>` answers an `@supports`, a condition as
    // it is written or, where it is no condition, in parentheses
    // a dedicated worker, started, posted to and ended: the page's side
    // `addModule` (`worklets.ts`): the graph fetched and run on the host,
    // and what came of it told a task after
    [
      'worklet',
      function (op, a, b, c, d) {
        const ask = JSON.parse(text(a)) as {
          ask: number;
          scope: number;
          kind: string;
          url: string;
          credentials: string;
          sampleRate: number;
        };
        void this._worklets()
          .add(
            Number(ask.scope),
            ask.kind === 'paint' ? 'paint' : 'audio',
            String(ask.url),
            String(ask.credentials),
            Number(ask.sampleRate) || 0,
          )
          .then((added) => {
            if (this._disposed) return;
            // what its modules posted as they ran, before the promise
            this._workletTell(Number(ask.scope));
            this.entries?.call('__workletAdded', [
              Number(ask.ask),
              added.status,
              JSON.stringify(added.names),
            ]);
          });
        return null;
      },
    ],
    // an `AudioWorkletNode`'s processor, made in its worklet's scope as the
    // node is made (Web Audio 1, 1.32.4.2), and what its constructor threw
    // the node's `processorerror`, a task later
    [
      'workletConstruct',
      function (op, a, b, c, d) {
        const ask = JSON.parse(text(a)) as {
          scope: number;
          sampleRate: number;
          port: number;
          name: string;
          options: string;
          frame: number;
        };
        const made = this._worklets().construct(
          Number(ask.scope),
          Number(ask.sampleRate) || 0,
          Number(ask.port),
          String(ask.name),
          String(ask.options),
          Number(ask.frame) || 0,
        );
        this._workletTell(
          Number(ask.scope),
          made.status === 'error' ? Number(ask.port) : -1,
          made.error,
        );
        return null;
      },
    ],
    // a message to a port of an audio worklet's scope, from the page's end
    [
      'workletPost',
      function (op, a, b, c, d) {
        const ask = JSON.parse(text(a)) as {
          scope: number;
          sampleRate: number;
          port: number;
          text: string;
        };
        this._worklets().post(
          Number(ask.scope),
          Number(ask.sampleRate) || 0,
          Number(ask.port),
          String(ask.text),
        );
        this._workletTell(Number(ask.scope));
        return null;
      },
    ],
    [
      'workerStart',
      function (op, a, b, c, d) {
        if (!this.workers) {
          throw new DomError(
            'NotSupportedError',
            "Failed to construct 'Worker': workers are not supported here.",
          );
        }
        const init = JSON.parse(text(a)) as Omit<
          WorkerInit,
          'source' | 'origin'
        >;
        // its script asked for securely where the document's policies
        // upgrade insecure requests (Upgrade Insecure Requests, 4.1)
        this.cspScan();
        init.url = this.csp.upgrade(String(init.url));
        // a script of another origin is a fetch that fails (HTML 10.2.4,
        // "run a worker"): the worker's plain `error`, a task later, and no
        // thread. Asked here and not of the facade, whose answer is a
        // page's to change
        if (!this._workerAllowed(String(init.url), typeof b === 'string')) {
          // a script handed over with its source is a blob URL's, which only
          // a page that forged what it reads of itself gets here with
          if (typeof b === 'string') {
            throw new DomError(
              'SecurityError',
              "A worker's script is its own origin's.",
            );
          }
          const id = this.workers.refuse?.() ?? -1;
          setTimeout(() => {
            if (this._disposed) return;
            this.entries?.call('__workerError', [id, '', '', 0, 0, true]);
          }, 0);
          return id;
        }
        // its script is the document's to fetch, so its policies' to allow
        // (`worker-src`, CSP 3, 6.1.?): a worker refused is its `error`, a
        // task later, and no thread
        if (!init.service) {
          this.cspScan();
          const csp = {
            url: String(init.url),
            destination: init.shared ? 'sharedworker' : 'worker',
          };
          if (!this.csp.request(csp)) {
            const id = this.workers.refuse?.() ?? -1;
            setTimeout(() => {
              if (this._disposed) return;
              this.entries?.call('__workerError', [
                id,
                `Refused to create a worker from '${csp.url}' because it violates the document's Content Security Policy.`,
                csp.url,
                0,
                0,
              ]);
            }, 0);
            return id;
          }
        }
        return this.workers.start({
          ...init,
          source: typeof b === 'string' ? b : null,
          origin: this._origin(),
          storage: this.storageKey(),
          secure: this._secureContext(),
          ...(!init.shared &&
            this._isolationMode() === 'logical' && { isolated: true }),
          keySecrets: keySecrets(this._keySecret()),
          // its script is asked for with this document for its client, as it
          // is now: a shared worker's by the document that made it, whatever
          // connects to it later
          referrerPolicy: this.documentReferrerPolicy(),
          referrer: this._referrerSource(undefined),
          csp: this.csp.policies.map((p): [string, string] => [
            p.disposition === 'enforce'
              ? 'content-security-policy'
              : 'content-security-policy-report-only',
            p.text,
          ]),
          ...(this.csp.upgrades && { upgrades: true }),
          ...(this.prohibitsMixedContent() && { mixed: true }),
          embedder: this.embedderPolicy,
          ...(!init.shared && {
            refused: WORKER_FEATURES.filter((f) => !this._featureAllowed(f)),
          }),
        });
      },
    ],
    [
      'workerPost',
      function (op, a, b, c, d) {
        this.workers?.post(Number(a), text(b));
        return null;
      },
    ],
    [
      'workerEnd',
      function (op, a, b, c, d) {
        this.workers?.end(Number(a));
        return null;
      },
    ],
    // and the worker's
    [
      'workerPostOut',
      function (op, a, b, c, d) {
        this.workerScope?.post(text(a));
        return null;
      },
    ],
    [
      'workerClose',
      function (op, a, b, c, d) {
        this.workerScope?.close();
        return null;
      },
    ],
    [
      'importScript',
      function (op, a, b, c, d) {
        // fetched before this returns, and run as a script of its own; a
        // blob URL's, which the realm resolved as it parsed the URL, handed
        // over (HTML 10.3.4, step 4)
        const url = text(a);
        const code =
          typeof b === 'string'
            ? (this.workerScope?.importBlob?.(url, b, text(c)) ?? null)
            : (this.workerScope?.importScript(url) ?? null);
        if (code === null) return null;
        // whose it is, and so whether what it throws is muted, is where it
        // landed, a redirect to another origin's making it that origin's
        const landed = this.workerScope?.importedUrl?.() || url;
        const own = /^(?:data|blob):/i.test(landed);
        return (
          this.entries?.runNested?.(
            code,
            landed,
            !own && originOf(landed) !== this._origin(),
          ) ?? null
        );
      },
    ],
    [
      'workerErrorOut',
      function (op, a, b, c, d) {
        const [message, filename, line, column] = JSON.parse(text(a));
        this.workerScope?.error(message, filename, line, column);
        return null;
      },
    ],

    // SPIKE: a canvas drawn on the native context
    [
      'nativeCanvas',
      function (op, a, b, c, d) {
        return nativeCanvasEnabled();
      },
    ],
    [
      'nativeRun',
      function (op, a, b, c, d) {
        const [nid, element, w, h] = text(a).split(',').map(Number);
        const n = this._native(nid);
        n.run(`${w},${h}`, text(b), text(c));
        const dirty = n.takeDirty();
        if (element) {
          const el = this._element(element);
          this._byElement.set(el, n);
          // a frame that drew what the last one did shows nothing new
          if (dirty !== 'none')
            for (const listener of [...this._s.canvasListeners])
              listener(el, dirty);
        }
        return null;
      },
    ],
    // a canvas the page goes on drawing in its own realm
    [
      'nativeDrop',
      function (op, a, b, c, d) {
        const nid = Number(text(a));
        this._natives.get(nid)?.dispose();
        this._natives.delete(nid);
        return null;
      },
    ],
    [
      'nativeRead',
      function (op, a, b, c, d) {
        const [nid, x, y, w, h] = text(a).split(',').map(Number);
        return this._native(nid).read(x, y, w, h);
      },
    ],
    // a canvas's pixels, the rectangle a task changed: its bitmap's
    // size, where the rectangle is in it, and its rows as base64
    [
      'canvasPut',
      function (op, a, b, c, d) {
        const canvas = this._element(a);
        const [width, height, x, y, w, h] = text(b).split(',').map(Number);
        if (![width, height, x, y, w, h].every(Number.isInteger)) return null;
        let pixels = this._s.canvases.get(canvas);
        if (!pixels || pixels.width !== width || pixels.height !== height) {
          pixels = {
            width,
            height,
            data: new Uint8ClampedArray(width * height * 4),
            version: 0,
          };
          this._s.canvases.set(canvas, pixels);
        }
        const rows = Buffer.from(text(c), 'base64');
        let alphaMoved = pixels.alphaVersion === undefined;
        for (let row = 0; row < h && y + row < height; row += 1) {
          const line = rows.subarray(row * w * 4, (row + 1) * w * 4);
          const into = ((y + row) * width + x) * 4;
          const n = Math.max(0, Math.min(w, width - x));
          if (!alphaMoved) {
            for (let i = 3; i < n * 4; i += 4) {
              if (line[i] !== pixels.data[into + i]) {
                alphaMoved = true;
                break;
              }
            }
          }
          pixels.data.set(line.subarray(0, n * 4), into);
        }
        if (alphaMoved) pixels.alphaVersion = nextAlphaVersion();
        pixels.version += 1;
        for (const listener of [...this._s.canvasListeners]) listener(canvas);
        return null;
      },
    ],
    // a frame a WebGL context kept (`frame-store.ts`) as the canvas's
    // pixels, moved and not copied: the canvas's size, and the number
    [
      'canvasPutFrame',
      function (op, a, b, c, d) {
        const canvas = this._element(a);
        const frame = takeFrame(Number(c));
        if (!frame) return null;
        const was = this._s.canvases.get(canvas);
        // as `canvasPut` has it, the alpha moved only where a pixel's did,
        // since the picture is told of a change in it
        const same =
          !!was &&
          was.width === frame.width &&
          was.height === frame.height &&
          was.alphaVersion !== undefined;
        const diff = same
          ? diffFrames(was.data, frame.data, frame.width, frame.height)
          : null;
        // a frame that is the picture already shows nothing new
        if (same && diff && !diff.rect) return null;
        const alphaMoved = !diff || diff.alpha;
        const rect = diff?.rect ?? null;
        // what has changed since the picture last asked is the union
        let pending: number[] | null | undefined;
        if (!rect || !was || was.pending === null) pending = null;
        else if (was.pending === undefined) pending = rect;
        else {
          pending = [
            Math.min(was.pending[0], rect[0]),
            Math.min(was.pending[1], rect[1]),
            Math.max(was.pending[2], rect[2]),
            Math.max(was.pending[3], rect[3]),
          ];
        }
        this._s.canvases.set(canvas, {
          width: frame.width,
          height: frame.height,
          data: frame.data,
          version: (was?.version ?? 0) + 1,
          alphaVersion: alphaMoved ? nextAlphaVersion() : was?.alphaVersion,
          pending,
          framed: true,
        });
        for (const listener of [...this._s.canvasListeners]) {
          listener(
            canvas,
            rect ? [...rect, frame.width, frame.height] : undefined,
          );
        }
        return null;
      },
    ],
    // a bitmap as a file (`toDataURL`, `toBlob`, `convertToBlob`): its
    // size and its straight RGBA as base64, and the PNG as base64, the
    // one type every bitmap is had as
    [
      'encodeImage',
      function (op, a, b, c, d) {
        const [width, height] = text(a).split(',').map(Number);
        if (!(width > 0 && height > 0)) return '';
        const rgba = Buffer.from(text(b), 'base64');
        if (rgba.length !== width * height * 4) return '';
        const png = encodePng(width, height, rgba);
        return Buffer.from(png.buffer, png.byteOffset, png.length).toString(
          'base64',
        );
      },
    ],
    // a blob's image decoded for `createImageBitmap`, through the ladder
    // a document's images are, and the page told its size and its
    // straight RGBA, or '' where it is no image (`__imageDecoded`)
    [
      'imageDecode',
      function (op, a, b, c, d) {
        const id = Number(a);
        const bytes = Buffer.from(text(b), 'base64');
        const tell = (size: string, data: string) => {
          if (!this._disposed) {
            this.entries?.call('__imageDecoded', [id, size, data]);
          }
        };
        void Promise.resolve()
          .then(
            () =>
              decodeGif(bytes) ??
              ntk.decodeImageBytes(bytes, { offThread: true }),
          )
          .then(
            (image) =>
              tell(
                `${image.width},${image.height}`,
                Buffer.from(
                  image.data.buffer,
                  image.data.byteOffset,
                  image.data.length,
                ).toString('base64'),
              ),
            () => tell('', ''),
          );
        return null;
      },
    ],
    // a colour a page names, as straight RGBA bytes
    // a canvas's colours, read as CSS reads one (`css/color.ts`), which
    // keeps to its grammar where ntk's reader is lenient, and closes what
    // the end of the text leaves open
    [
      'color',
      function (op, a, b, c, d) {
        const rgba = rgbaOf(canvasColorValue(text(a)));
        return rgba ? rgba.map((v) => Math.round(v * 255)).join(',') : '';
      },
    ],
    // and in the colour space of a canvas that is no sRGB one
    [
      'colorIn',
      function (op, a, b, c, d) {
        const rgba = rgbaIn(canvasColorValue(text(a)), text(b));
        return rgba ? rgba.map((v) => Math.round(v * 255)).join(',') : '';
      },
    ],
    // and as a canvas reads one back (HTML 4.12.5.1.6, "serialization of
    // a color"): a legacy sRGB colour as `#rrggbb` where it is opaque and
    // `rgba()` where it is not, any other as CSS serializes it
    // whether a value is one a context's `filter` takes (HTML 4.12.5.1.21):
    // a `<filter-value-list>` or `none`, and no CSS-wide keyword
    [
      'canvasFilter',
      function (op, a, b, c, d) {
        return (
          parseFilter(text(a), { em: 10, rem: 16, vw: 0, vh: 0, scale: 1 }) !==
          undefined
        );
      },
    ],
    // how far past what a draw paints its filter reaches, as `[left, top,
    // right, bottom]`, or '' where the filter does nothing to it
    [
      'canvasFilterOf',
      function (op, a, b, c, d) {
        const list = parseFilter(text(a), {
          em: Number(b) || 10,
          rem: 16,
          vw: 0,
          vh: 0,
          scale: 1,
        });
        if (!colourFilter(list ?? null)) return '';
        // a `<filter>`'s region may reach anywhere on the canvas
        if (list?.some((f) => f.fn === 'url')) {
          return JSON.stringify([1e7, 1e7, 1e7, 1e7]);
        }
        const out = filterOutsets(list ?? null);
        return JSON.stringify(
          out ? [out.left, out.top, out.right, out.bottom] : [0, 0, 0, 0],
        );
      },
    ],
    // a context's filter run over the pixels a draw was painted on, in a
    // layer of their own (HTML 4.12.5.1.21): `c` is the layer's width,
    // its height and the context's font size, which an em is of, and `d`
    // its straight RGBA pixels as base64. Null for a list that does
    // nothing, which leaves the layer as it is
    [
      'canvasFilterRun',
      function (op, a, b, c, d) {
        const [width, height, em, canvasId, lx, ly, cw, ch] = text(b)
          .split(',')
          .map(Number);
        // the `<filter>` a layer's filter objects come to (`layerFilterOf`)
        if (text(a).startsWith('<filter')) {
          return this._canvasMarkupFilter(text(a), text(c), width, height, em);
        }
        const list = parseFilter(text(a), {
          em,
          rem: 16,
          vw: 0,
          vh: 0,
          scale: 1,
        });
        const filter = colourFilter(list ?? null);
        if (!filter) return null;
        const bytes = Buffer.from(text(c), 'base64');
        const data = new Uint8ClampedArray(
          bytes.buffer,
          bytes.byteOffset,
          bytes.length,
        );
        if (data.length !== width * height * 4) return null;
        let tainted = false;
        let given = filter.steps;
        if (given?.some((step) => step.kind === 'svg')) {
          // each `url()` the `<filter>` it names in the canvas's document,
          // whose user space is the canvas's and whose bounding box is the
          // canvas (HTML 4.12.5.1.21); one that names none has the whole
          // list ignored, as an `OffscreenCanvas`'s always does
          const compiled = this._canvasFilterSteps(
            given,
            canvasId ? (this._node(canvasId) as Element) : null,
            { x: lx, y: ly, width: cw, height: ch, em },
          );
          if (!compiled) return null;
          if (compiled === 'none') {
            data.fill(0);
            return Buffer.from(
              data.buffer,
              data.byteOffset,
              data.length,
            ).toString('base64');
          }
          tainted = compiled.tainted;
          given = compiled.steps;
        }
        if (given) {
          // a shadow's colour as the context reads one, a system colour
          // among them; its `currentColor` is the canvas's colour, which
          // the context's own colours never are: black where none is known
          const steps = given.map((step) =>
            step.kind !== 'shadow'
              ? step
              : {
                  ...step,
                  color: /^currentcolor$/i.test(step.color)
                    ? 'black'
                    : canvasColorValue(step.color),
                },
          );
          runSteps(data, width, height, steps);
        } else {
          if (filter.matrices.length) {
            applyMatrices(data, data, filter.matrices);
          }
          if (filter.blur > 0) blurPixels(data, width, height, filter.blur);
        }
        if (filter.alpha < 1) {
          for (let i = 3; i < data.length; i += 4) data[i] *= filter.alpha;
        }
        // marked where what the filter drew may tell what no page may know
        return (
          (tainted ? '!' : '') +
          Buffer.from(data.buffer, data.byteOffset, data.length).toString(
            'base64',
          )
        );
      },
    ],
    [
      'canvasColor',
      function (op, a, b, c, d) {
        const value = canvasColorValue(text(a));
        const rgba = rgbaOf(value);
        if (!rgba) return '';
        const form = colorFormText(value);
        if (form) return form;
        const [r, g, blue] = rgba.slice(0, 3).map((v) => Math.round(v * 255));
        const alpha = Math.round(rgba[3] * 255);
        if (alpha >= 255) {
          return `#${[r, g, blue].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
        }
        return `rgba(${r}, ${g}, ${blue}, ${canvasAlpha(alpha)})`;
      },
    ],
    // and as a computed style serializes it (`cssomColor`), for the
    // editing commands, which compare colours by it
    // what numbers a property takes, as Typed OM sets one
    // (`typed-om-numbers.ts`)
    [
      'typedNumber',
      function (op, a, b, c, d) {
        return numericTaken(text(a), text(b), c === true);
      },
    ],
    [
      'colorText',
      function (op, a, b, c, d) {
        const rgba = cssColorStraight?.(text(a).trim());
        if (!rgba) return '';
        const [r, g, blue] = rgba.slice(0, 3).map((v) => Math.round(v * 255));
        const alpha = Math.round(rgba[3] * 1000) / 1000;
        return alpha >= 1
          ? `rgb(${r}, ${g}, ${blue})`
          : `rgba(${r}, ${g}, ${blue}, ${alpha})`;
      },
    ],

    [
      'supports',
      function (op, a, b, c, d) {
        // what a page's text leaves open ends where it ends, as a sheet's
        // does (CSS Syntax 3, 5.4.8): `selector(::details-content:hover` is
        // the selector
        const condition = b === true ? closeBrackets(text(a)) : text(a);
        // a page's `CSS.supports()` asks of a declaration this cannot
        // answer whether the property is one a style has and the value
        // one it takes, as setting it would (`supportsDeclaration`)
        const declare =
          b === true
            ? (property: string, value: string) =>
                this._supportsDeclaration(property, value, c)
            : undefined;
        const answer = supportsCondition(condition, declare);
        // to a page, what is no condition is false: a declaration it knows
        // answers true or false, and only what does not parse is left
        if (declare) {
          if (answer !== false || /^\s*\(/.test(condition)) {
            return answer !== false;
          }
          return supportsCondition(`(${condition})`, declare) !== false;
        }
        if (answer !== null || /^\s*\(/.test(condition))
          return answer !== false;
        return supportsCondition(`(${condition})`) !== false;
      },
    ],
    // what is wrong with a property a page registers, CSS Properties
    // and Values 1, 4.1's checks of its syntax and initial value: '' for
    // nothing
    // an `@property` rule as CSSOM reads it, its `cssText` last, or ''
    // for one that is no rule (`property-rule.ts`)
    [
      'propertyRule',
      function (op, a, b, c, d) {
        const rule = readPropertyRule(text(a));
        return rule
          ? JSON.stringify([
              rule.name,
              rule.syntax,
              rule.inherits,
              rule.initialValue,
              propertyRuleText(rule),
            ])
          : '';
      },
    ],
    [
      'propertyRegistration',
      function (op, a, b, c, d) {
        const syntax = text(a);
        const initial = text(b);
        if (!validSyntax(syntax)) {
          return 'The syntax provided is not a valid custom property syntax.';
        }
        if (c !== true) {
          return syntax.trim() === '*'
            ? ''
            : "An initial value must be provided if the syntax is not '*'";
        }
        if (syntax.trim() !== '*' && !matchesSyntax(initial, syntax)) {
          return 'The initial value provided does not parse for the given syntax.';
        }
        if (hasVar(initial) || RELATIVE_LENGTH.test(initial)) {
          return 'The initial value provided is not computationally independent.';
        }
        return '';
      },
    ],
    // the reader's selection where it changed since the page last heard
    // of it or set it: its two points as ids and offsets, '' for none,
    // and null for no change
    [
      'documentSelection',
      function (op, a, b, c, d) {
        const points = this._handle.selectionPoints?.() ?? null;
        const key = points?.key ?? '';
        if (key === this._selectionTold) return null;
        this._selectionTold = key;
        return points
          ? JSON.stringify([
              this.idOf(points.sc),
              points.so,
              this.idOf(points.ec),
              points.eo,
            ])
          : '';
      },
    ],
    [
      'selectedText',
      function (op, a, b, c, d) {
        return this._handle.selectedText?.() ?? null;
      },
    ],
    // the page's selection, drawn as the reader's is
    [
      'setDocumentSelection',
      function (op, a, b, c, d) {
        // the page's changes first: a selection is made of the text the
        // document has, and a shadow tree attached in the same task holds
        // some of it
        this.flush();
        const points = text(a)
          ? (JSON.parse(text(a)) as [number, number, number, number])
          : null;
        this._handle.selectPoints?.(
          points
            ? {
                sc: this._node(points[0]),
                so: points[1],
                ec: this._node(points[2]),
                eo: points[3],
              }
            : null,
        );
        // what the page set is what it has heard of
        this._selectionTold = this._handle.selectionPoints?.()?.key ?? '';
        return null;
      },
    ],
    // the page's selection as its live range, by its id, or 0 for none:
    // drawn as a caret where it is collapsed, at each flush
    [
      'documentCaret',
      function (op, a, b, c, d) {
        this._caret = Number(a) || 0;
        return null;
      },
    ],
    // a boundary point moved through the drawn text, as `modify` moves
    // the selection's focus
    [
      'movePoint',
      function (op, a, b, c, d) {
        // the page's changes first: a `dir` it set turns a line's boundary
        this.flush();
        const unit = text(c);
        // which way it goes, and the editing host it stays in, or 0
        const [way, host] = JSON.parse(text(d) || '["forward",0]') as [
          string,
          number,
        ];
        const moved = this._handle.movedPoint?.(
          this._node(a),
          Number(b) || 0,
          unit === 'word' ||
            unit === 'line' ||
            unit === 'lineboundary' ||
            unit === 'paragraph'
            ? unit
            : 'character',
          way === 'backward' || way === 'left' || way === 'right'
            ? way
            : 'forward',
          host ? this._node(host) : null,
        );
        return moved
          ? JSON.stringify([this.idOf(moved.node), moved.offset])
          : null;
      },
    ],
    // the component of a registered custom property's syntax its value
    // is of, and the items it is of, which Typed OM reifies each of by
    // the component's type (CSS Properties and Values 1, 6.1): '' where
    // the property is not registered, or registered as `*`
    [
      'registeredMatch',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const handle = this._drawing(el) as Partial<HandleInternals> | null;
        const syntax = handle?.registeredSyntax?.(text(b));
        if (!syntax || syntax.trim() === '*') return '';
        const match = syntaxMatch(text(c), syntax);
        return match
          ? JSON.stringify([
              match.component.type ? match.component.name : '',
              match.items,
            ])
          : '';
      },
    ],
    // what the page registered, as `@property` rules, told at once
    [
      'registeredProperties',
      function (op, a, b, c, d) {
        this._handle.setRegisteredProperties?.(text(a));
        return null;
      },
    ],
    // the sheets the document adopted, each its text, in order
    [
      'adopt',
      function (op, a, b, c, d) {
        const sheets: unknown = JSON.parse(text(a) || '[]');
        if (Array.isArray(sheets)) {
          const texts = sheets.map((sheet) => String(sheet));
          // the view at once, so the task that adopted them reads them, and
          // the host's render after, which hands them on as `stylesheet`
          this._seams.handle?.adoptSheets?.(texts);
          this._seams.adopt?.(texts);
        }
        return null;
      },
    ],
    // a sheet a shadow root adopted, by the number the realm gave it:
    // the text every root that holds it reads, each told it changed
    [
      'adoptedSheet',
      function (op, a, b, c, d) {
        const sheet = this._adoptedSheets.get(Number(a));
        if (!sheet) {
          this._adoptedSheets.set(Number(a), {
            text: text(b),
            roots: new Set(),
          });
          return null;
        }
        sheet.text = text(b);
        for (const root of sheet.roots) {
          this._tell(root.host, { type: 'shadowRoot', target: root.host });
        }
        return null;
      },
    ],
    // the sheets a shadow root adopted, by those numbers, in order
    [
      'adoptShadow',
      function (op, a, b, c, d) {
        const root = this._node(a) as ShadowRoot;
        for (const sheet of root.adopted) sheet.roots.delete(root);
        root.adopted = text(b)
          ? text(b)
              .split(',')
              .map((id) => this._adoptedSheets.get(Number(id))!)
          : [];
        for (const sheet of root.adopted) sheet.roots.add(root);
        this._tell(root.host, { type: 'shadowRoot', target: root.host });
        return null;
      },
    ],
    // a sheet's text as rules, for a sheet of the page's own and what a
    // grouping rule holds
    // a sheet's text with its `url()`s resolved against a base of its own
    [
      'cssAbsolute',
      function (op, a, b, c, d) {
        return absoluteUrls(text(a), text(b));
      },
    ],
    // whether a style rule's selectors are what the cascade takes, as it
    // parses a sheet (`selectorList`): a rule it drops is in no `cssRules`
    [
      'selectorValid',
      function (op, a, b, c, d) {
        return selectorList(text(a)) !== null;
      },
    ],
    // a media query list's queries as CSSOM serializes them, apart
    // (`mediaListItems`)
    [
      'mediaItems',
      function (op, a, b, c, d) {
        return mediaListItems(text(a)).join('\u0001');
      },
    ],
    // whether an `@container`'s prelude is one, as the cascade reads it
    // (`parseContainerPrelude`): a rule it drops is in no `cssRules`
    [
      'containerPrelude',
      function (op, a, b, c, d) {
        return parseContainerPrelude(text(a)) !== null;
      },
    ],
    // whether a selector's `An+B`s are what CSS reads as one
    [
      'anPlusB',
      function (op, a, b, c, d) {
        return anPlusBValid(text(a));
      },
    ],
    [
      'cssRules',
      function (op, a, b, c, d) {
        // with `b`, one rule and nothing after it, as `insertRule` takes it
        const dropped = { any: false };
        const rules = cssRulesOf(text(a), b === true ? dropped : undefined);
        return JSON.stringify(dropped.any ? [] : rules);
      },
    ],
    // a block CSS Nesting reads: its own declarations, then its rules and
    // the runs of declarations after them (`CSSNestedDeclarations`)
    [
      'blockParts',
      function (op, a, b, c, d) {
        return JSON.stringify(blockParts(text(a)));
      },
    ],
    // an `@scope` rule's start and end (`CSSScopeRule`), or null where its
    // prelude is none; `b` where it is nested in a style rule
    [
      'scopeRule',
      function (op, a, b, c, d) {
        return JSON.stringify(scopeRuleParts(text(a), b === true));
      },
    ],
    // the document's sheets, in tree order: its `<style>`s and the
    // `<link>`s that are a stylesheet
    // the `<link>` an `<?xml-stylesheet?>` before a document's root stands
    // for, an HTML document's as much as an XML one's, where it links a
    // sheet: its `sheet` is that one's
    // (CSSOM's LinkStyle), or ''
    [
      'instructionSheet',
      function (op, a, b, c, d) {
        const node = this._node(a);
        const doc = node.parent;
        if (
          !doc ||
          (!this._isDocument(doc) && !this._xml.has(doc as Document))
        ) {
          return '';
        }
        const link = instructionSheet(doc as Document, node);
        return link ? this.idOf(link) : '';
      },
    ],
    // the instruction such a `<link>` stands for, its sheet's owner, or ''
    [
      'sheetInstruction',
      function (op, a, b, c, d) {
        const instruction = sheetInstruction(this._node(a) as Element);
        return instruction ? this.idOf(instruction) : '';
      },
    ],
    [
      'sheets',
      function (op, a, b, c, d) {
        const root = a ? (this._node(a) as ParentNode) : this.document;
        return [
          ...(this._isDocument(root) || this._xml.has(root as Document)
            ? instructionSheets(root as Document)
            : []),
          ...DomUtils.findAll(
            (el) =>
              (tagOf(el) === 'style' &&
                isStyleOrScript(el) &&
                // nor one of a type that is no CSS
                styleIsCss(el) &&
                // one a policy refuses makes no sheet (HTML 4.2.6,
                // "update a style block")
                this._styleSheetAllowed(el)) ||
              (tagOf(el) === 'link' &&
                !isForeign(el) &&
                /(?:^|[\t\n\f\r ])stylesheet(?:[\t\n\f\r ]|$)/i.test(
                  el.attribs.rel ?? '',
                ) &&
                // a disabled one has no sheet (HTML 4.6.7), and an
                // alternate one has one that styles nothing
                el.attribs.disabled === undefined),
            root.children,
          )
            // what a `<template>` holds is no part of the document
            .filter((el) => {
              for (let at = el.parent; at; at = at.parent) {
                if (at instanceof Element && at.name === 'template')
                  return false;
              }
              return true;
            }),
        ]
          .map((el) => this.idOf(el))
          .join(',');
      },
    ],

    // --- frames
    // whether a frame's document is its initial `about:blank`: one a
    // `javascript:` URL made is a new one, as HTML makes it
    [
      'frameInitialBlank',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        const doc = this._frames.get(frame);
        const src = (frame.attribs.src ?? '').trim();
        return (
          !!doc &&
          this._initialBlank.has(doc) &&
          !this._frameSent.has(frame) &&
          !/^javascript:/i.test(src)
        );
      },
    ],
    // a document's `location.ancestorOrigins`: this one's, or that of the
    // document a frame of this realm's shows
    [
      'ancestorOrigins',
      function (op, a, b, c, d) {
        const doc = a ? this._frames.get(this._element(a)) : this.document;
        return JSON.stringify(doc ? this.ancestorOriginsOf(doc) : []);
      },
    ],
    // a frame's navigable's name, which its window reads and sets
    [
      'frameName',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        if (b !== undefined && b !== null) {
          this._s.frameNames.set(frame, text(b));
        }
        return this.frameName(frame);
      },
    ],
    [
      'frameDocument',
      function (op, a, b, c, d) {
        const doc = this._frameDocument(this._element(a));
        return doc ? this.idOf(doc) : 0;
      },
    ],
    // whether an `<object>` or an `<embed>` holds a document it loaded,
    // as a child navigable, asked without loading one: an image it shows
    // is no navigable's (HTML 4.8.6, 4.8.7)
    // a frame put in whose post-connection steps have yet to run, which
    // holds no navigable until they do (`_connected`)
    // (0: whether any is)
    [
      'framePending',
      function (op, a, b, c, d) {
        return Number(a) === 0
          ? this._framesPending.size > 0
          : this._framesPending.has(this._element(a));
      },
    ],
    [
      'holdsDocument',
      function (op, a, b, c, d) {
        const doc = this._frames.get(this._element(a));
        // and a document it was answered with: its initial `about:blank`
        // is no child navigable of an `<object>` or an `<embed>`, which
        // has none until a document comes, and none where its load failed
        return (
          !!doc &&
          !this._initialBlank.has(doc) &&
          !this._s.mediaTypes.get(doc)?.startsWith('image/')
        );
      },
    ],
    // the referrer policy of a document of this tree's, which a frame's
    // session reads of the one it leaves (HTML 7.2.6.5): one the realm
    // holds already, whose `<meta>` it could read itself
    [
      'referrerPolicyOf',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        return doc instanceof Document
          ? this.referrerPolicyOfDocument(doc)
          : '';
      },
    ],
    [
      'frameElement',
      function (op, a, b, c, d) {
        const doc = this._node(a) as Document;
        const frame = this._frameOf.get(doc);
        // of the document around this one, which is not this one's to reach
        // where it is another origin's
        if (!frame || (doc === this.document && this.foreignParent)) return 0;
        return this.idOf(frame);
      },
    ],
    // where a frame's document is from, read only of this one's origin: the
    // page may set another origin's window's `location`, and not read it
    [
      'frameLocation',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        this._frameDocument(frame);
        const at = this._frameAt.get(frame) ?? 'about:blank';
        if (!this._reaches(frame)) {
          throw new DomError(
            'SecurityError',
            "A frame of another origin's address is none of this document's.",
          );
        }
        return at;
      },
    ],
    [
      'frameNavigate',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        // only its own origin-domain may send it a `javascript:` URL
        // (`maySend`)
        const shown = this._frames.get(frame);
        if (
          /^javascript:/i.test(this._resolve(text(b))) &&
          (!this._sameOrigin(this._frameAt.get(frame) ?? 'about:blank') ||
            (shown && !this._sameOriginDomain(this.document, shown)))
        ) {
          return null;
        }
        // `reload`, `traverse`, or the document that asked, by its id,
        // where it was the frame's own: its refresh, a link in it — and
        // its id negated where it asked for itself again, its refresh to its
        // own address
        const how = typeof d === 'number' ? (d < 0 ? 'reload' : '') : text(d);
        const asked =
          typeof d === 'number' && d ? this._node(Math.abs(d)) : null;
        const source =
          asked instanceof Document && asked === shown ? asked : null;
        // a reload or a step of a frame whose document is this realm's;
        // anything else this document asks of a frame, whatever runs there
        if (how === 'reload' || how === 'traverse') {
          this.navigateFrame(frame, text(b), null, text(c), how, source);
        } else this.navigateFrameFrom(frame, text(b), null, text(c), source);
        return null;
      },
    ],
    // `document.domain` set (HTML 7.5.2), which makes the document of
    // another origin-domain than the documents of its origin that did not,
    // and of one with those of its site that set the same (`_setDomain`)
    [
      'setDomain',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        return doc instanceof Document
          ? this._setDomain(doc, text(b))
          : 'opaque';
      },
    ],
    // whether `document.open()` may run on a document of this realm's
    // (HTML 8.4.2): where the realm whose code reached it is of its
    // origin, not its origin-domain — this realm while its code runs, and
    // the window around it while another realm's code reaches in
    [
      'openAllowed',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        const entry =
          this.entries?.running === false && this.frameParent
            ? this.frameParent
            : this;
        if (entry === this || !(doc instanceof Document)) return true;
        const origin = this._originOfDocument(doc);
        return origin !== 'null' && origin === entry._origin();
      },
    ],
    // what `document.domain` reads: the domain it was set to, else its
    // origin's host, and '' for an opaque origin (HTML 7.5.2)
    [
      'domain',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        return doc instanceof Document ? this._effectiveDomain(doc) : '';
      },
    ],
    // whether a `javascript:` URL may run in a document of this realm's
    // (HTML, "navigate to a `javascript:` URL"): where it is of one
    // origin-domain with the document that asked — the one given, else
    // this realm's while its code runs, and the window around it while
    // another realm's code reaches into it
    [
      'javascriptAllowed',
      function (op, a, b, c, d) {
        const target = this._node(a) as Document;
        const from = b
          ? (this._node(b) as Document)
          : this.entries?.running === false && this.frameParent
            ? this.frameParent.document
            : this.document;
        return this._sameOriginDomain(from, target);
      },
    ],
    // the document a `javascript:` URL's string makes, in the place of the
    // one a frame of this realm's shows (`navigateToJavascript`)
    [
      'frameJavascriptDocument',
      function (op, a, b, c, d) {
        this._javascriptFrame(this._element(a), text(b));
        return null;
      },
    ],
    // HTML 6.6.5, the candidates flushed at a rendering step
    [
      'autofocusFlush',
      function (op, a, b, c, d) {
        return this._autofocusFlush();
      },
    ],
    [
      'noteTarget',
      function (op, a, b, c, d) {
        this._noteTarget();
        return null;
      },
    ],
    // a document's autofocus delegate (HTML, "autofocus delegate"): the
    // first element in it with `autofocus` that is a focusable area, or 0
    [
      'autofocusDelegate',
      function (op, a, b, c, d) {
        const found = DomUtils.findOne(
          (el) =>
            el.attribs.autofocus !== undefined &&
            focusableElement(el) &&
            !isInert(el),
          (this._node(a) as Document).children,
        );
        return found ? this.idOf(found) : 0;
      },
    ],
    // a frame whose `src` or `srcdoc` changed, which its `navigate` let
    // go (`_attributeNavigation`)
    [
      'frameAttributeGo',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        this._frameSent.delete(frame);
        this._loadFrame(frame, true);
        return null;
      },
    ],
    // whether a step to one of this frame's entries is its to take (HTML,
    // "apply the traverse history step": whether the window that asked is
    // "allowed by sandboxing to navigate" each it moves), where the page's
    // realm, which keeps the joint history, says what the step moves: a
    // sandboxed frame may move itself, and the top window only where its
    // flags let it navigate the top — and no other window
    [
      'stepAllowed',
      function (op, a, b, c, d) {
        const parent = this.frameParent;
        const frame = parent?._frameOf.get(this.document);
        if (!this.sandbox || !parent?.entries || !frame) return true;
        if (parent.frameParent) return true;
        const said = parent.entries.call('__stepChanges', [
          parent.idOf(frame),
          text(a),
        ]);
        if (typeof said !== 'string' || !said) return true;
        const self = parent.idOf(frame);
        const gesture = b === true;
        for (const moved of JSON.parse(said) as (string | number)[]) {
          if (moved === 'top') {
            const may =
              !(this.sandbox & SB_TOP) ||
              (gesture && !(this.sandbox & SB_TOP_GESTURE));
            if (!may) return false;
          } else if (moved !== self && this.sandbox & SB_NAVIGATION) {
            return false;
          }
        }
        return true;
      },
    ],
    // whether the document goes for the next one its window shows, rather
    // than with its frame taken out of the page: a top-level one always
    [
      'replacedInPlace',
      function (op, a, b, c, d) {
        const parent = this.frameParent;
        if (!parent) return true;
        const frame = parent._frameOf.get(this.document);
        return !!frame && documentHolding(frame) !== null;
      },
    ],
    // a frame's address changed by its own history, with no navigation:
    // never to or from another origin, since what the address says is what
    // `frameDocument` hands a page a document by
    [
      'setFrameLocation',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        const at = this._frameAt.get(frame) ?? 'about:blank';
        const to = text(b);
        if (
          !this._reaches(frame) ||
          !(this._sameOrigin(to) || originOf(to) === originOf(at))
        ) {
          throw new DomError(
            'SecurityError',
            "A frame's history stays in its origin.",
          );
        }
        // what the document came from stays what it came from
        // (`frameAddressOf`)
        const doc = this._frames.get(frame);
        if (doc && !this._s.frameCameFrom.has(doc)) {
          this._s.frameCameFrom.set(doc, at);
        }
        this._frameAt.set(frame, to);
        return null;
      },
    ],
    // a frame document's viewport, its window's `innerWidth`
    [
      'frameSize',
      function (op, a, b, c, d) {
        const size = this._frameSize(this._node(a) as Document);
        return `${size.width} ${size.height}`;
      },
    ],
    // a media query, as a frame's document in this realm answers it: at
    // its own viewport, and not the page's
    [
      'frameMedia',
      function (op, a, b, c, d) {
        try {
          return this._frameMedia(this._node(a) as Document, text(b));
        } catch {
          return false;
        }
      },
    ],
    // the viewports the facade's rendering steps run for, by the ids of
    // their documents — this one's, 1, and frames' in this realm — a line
    // each: the width, the height and what its media queries are
    // answered from (`renderingMoved`)
    [
      'rendering',
      function (op, a, b, c, d) {
        this.flush();
        const ids = text(a).split(' ').map(Number).filter(Boolean);
        const held = this._viewportHeld();
        const keys = ids.map(
          (id) => (held && this._viewports.get(id)) || this._viewportKey(id),
        );
        this._viewports = new Map(ids.map((id, i) => [id, keys[i]]));
        this._viewportsWoken = false;
        return keys.join('\n');
      },
    ],
    // the rendering update's scroll steps: the targets that scrolled
    // since the last, this document's first and then each frame's, in the
    // order each scrolled (CSSOM View, "run the scroll steps") — each with
    // the snap targets its `scrollsnapchanging` tells first, where they
    // are other than it last told (CSS Scroll Snap 2, 6.1). What scrolls
    // as these are told waits for the next.
    [
      'scrolls',
      function (op, a, b, c, d) {
        const pending = this._scrollsPending;
        this._scrollsPending = [];
        const told = this._inDocOrder(
          pending
            .map((target) => ({
              target,
              document:
                target instanceof Document
                  ? target
                  : this._rootDocument(target),
            }))
            .filter(
              (t): t is { target: Element | Document; document: Document } =>
                !!t.document,
            ),
        ).map((t) => t.target);
        const laidOut = this._snapsLaidOut();
        if (!told.length && !laidOut.length) return '';
        const out: number[][] = told.map((target) => {
          if (!(target instanceof Element)) return [this.idOf(target)];
          const view = this._drawing(target) as
            (HtmlHandle & Partial<HandleInternals>) | null;
          const snap = view?.snapChanged?.(target, 'changing');
          if (!snap) return [this.idOf(target)];
          // a target in a shadow tree the container is not in is told as
          // the host it is in (`snapEvent`)
          const idOf = (t: Element | null) => {
            const node = t && retarget(t, target);
            return node ? this.idOf(node) : 0;
          };
          return [this.idOf(target), idOf(snap.block), idOf(snap.inline)];
        });
        // and after them, each container a layout or a restyle snapped to
        // other targets where it did not scroll: its `scrollsnapchange`,
        // which no `scrollend` will tell (CSS Scroll Snap 2, 6.1), marked
        // by a fourth entry
        for (const target of laidOut) {
          const snap = this._snapChangeOf(target);
          if (snap) out.push([...snap, 1]);
        }
        if (told.length) this.onScrollsTold?.(told);
        return JSON.stringify(out);
      },
    ],
    // the rendering update's "update animations and send events": the CSS
    // events each document this realm runs owes, its own first and then
    // each frame's (HTML 8.1.7.3), in the order each view has them, and
    // the ends held for them let go (`HtmlViewNode.takeCssEvents`)
    [
      'cssEvents',
      function (op, a, b, c, d) {
        if (!this._cssOwing.size || this.cssHeld) return '';
        const owing = this._inDocOrder(
          [...this._cssOwing].map((document) => ({ document })),
        );
        this._cssOwing.clear();
        const events: unknown[] = [];
        for (const { document } of owing) {
          const view = (
            document === this.document
              ? this._seams.handle
              : this._s.drawn.get(document)
          ) as (HtmlHandle & Partial<HandleInternals>) | null | undefined;
          for (const e of view?.takeCssEvents?.() ?? []) {
            events.push({ ...e, element: this.idOf(e.element) });
          }
        }
        return events.length ? JSON.stringify(events) : '';
      },
    ],

    // --- the document
    [
      'root',
      function (op, a, b, c, d) {
        // the document asked of: this one, or one a page made of its own
        const doc = a ? (this._node(a) as ParentNode) : this.document;
        return this.idOf(
          doc.children.find((k) => k instanceof Element) ?? null,
        );
      },
    ],
    // a document of a page's own, out of the one drawn
    [
      'newDocument',
      function (op, a, b, c, d) {
        // its `<title>` the text given, where one was
        const title =
          a === null || a === undefined
            ? ''
            : `<title>${DomUtils.getOuterHTML(new Text(text(a)))}</title>`;
        return this.idOf(
          this._documentOf(
            `<!doctype html><html><head>${title}</head><body></body></html>`,
          ),
        );
      },
    ],
    [
      'parseDocument',
      function (op, a, b, c, d) {
        const doc = this._documentOf(text(a));
        // a document response's bytes were in this (XHR 3.6.9)
        if (typeof c === 'string') this._s.encodings.set(doc, c);
        if (typeof b === 'string') {
          const kept = this._sanitized(doc.children, b);
          doc.children.splice(0, doc.children.length, ...kept);
          kept.forEach((kid, i) => {
            kid.parent = doc;
            kid.prev = kept[i - 1] ?? null;
            kid.next = kept[i + 1] ?? null;
          });
        }
        // what it made open tells `toggle` (`_parsedDetails`)
        this._parsedDetails(doc.children);
        return this.idOf(doc);
      },
    ],
    // a frame's document opened for writing: what the frame was loading
    // goes no further, and holds no `load` of the page's
    // what a script writes into a frame's document it opened, and its
    // end: read by a parser of the document's own (`_frameWrite`)
    [
      'frameWrite',
      function (op, a, b, c, d) {
        return this._frameWrite(this._node(a) as Document, text(b));
      },
    ],
    [
      'frameClose',
      function (op, a, b, c, d) {
        return this._frameClose(this._node(a) as Document);
      },
    ],
    [
      'openDocument',
      function (op, a, b, c, d) {
        this._openParsers.delete(this._node(a) as Document);
        this._writtenRealms.delete(this._node(a) as Document);
        // in no-quirks mode until what is written says otherwise (HTML
        // 8.4.2, step 14)
        setQuirksDocument(this._node(a) as Document, false);
        const frame = this._frameOf.get(this._node(a) as Document);
        if (frame) {
          this._frameLoads.set(frame, (this._frameLoads.get(frame) ?? 0) + 1);
          this._frameDone(frame);
        }
        return null;
      },
    ],
    // the realm's own document made again of what it wrote between
    // `open` and `close`
    [
      'fillOwn',
      function (op, a, b, c, d) {
        this._fill(this.document, text(a));
        return null;
      },
    ],
    // a page's own document made again of what it wrote between `open`
    // and `close`
    [
      'fillDocument',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        if (!this._documents.has(doc as Document)) {
          throw new DomError('InvalidStateError', 'Not a document of its own.');
        }
        if (this._writtenLive(doc as Document, text(b))) return null;
        this._fill(doc as Document, text(b));
        this._wroteFrame(doc as Document);
        return null;
      },
    ],
    [
      'serverTiming',
      function (op, a, b, c, d) {
        // what the response a document came in said in `Server-Timing`, for
        // its navigation entry: the page's own, or a frame's this realm
        // loaded
        const doc = this._node(a);
        if (doc === this.document) return JSON.stringify(this.serverTiming);
        if (!(doc instanceof Document)) return '[]';
        return JSON.stringify(
          serverTimingOf(this._responseHeaders.get(doc) ?? []),
        );
      },
    ],
    [
      'navigationTiming',
      function (op, a, b, c, d) {
        // what the fetch that brought the document says of itself, for its
        // navigation entry (Navigation Timing 2, 4): the page's own
        const clock =
          this._node(a) === this.document ? this.navigationTiming : null;
        const fields = clock && navigationFields(clock, this._origin());
        return fields ? JSON.stringify(fields) : '';
      },
    ],
    [
      'deliveryType',
      function (op, a, b, c, d) {
        // how the document's own response came (Navigation Timing 2,
        // Speculation Rules): a frame's is none of this
        return this._node(a) === this.document && this.prefetched
          ? 'navigational-prefetch'
          : '';
      },
    ],
    [
      'refreshHeader',
      function (op, a, b, c, d) {
        // the `Refresh` header of the response a document came in: the
        // page's own, or a frame's this realm loaded
        const doc = this._node(a);
        if (doc === this.document) return this.refresh;
        if (!(doc instanceof Document)) return null;
        return headerOf(this._responseHeaders.get(doc) ?? [], 'refresh');
      },
    ],
    [
      'lastModified',
      function (op, a, b, c, d) {
        // HTML 3.1.2: the page's own response's; any other document's, and
        // one whose response says nothing, is now
        return Number(a) === this.idOf(this.document) &&
          Number.isFinite(this.lastModified)
          ? this.lastModified
          : -1;
      },
    ],
    [
      'title',
      function (op, a, b, c, d) {
        const title = titleOf(
          a ? (this._node(a) as ParentNode) : this.document,
        );
        // its child text content, ASCII white space stripped and collapsed
        // (HTML 3.1.3): a no-break space and the rest are text
        if (!title) return '';
        let data = '';
        for (const kid of title.children) {
          if (kid instanceof Text) data += kid.data;
        }
        return data.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '');
      },
    ],
    [
      'setTitle',
      function (op, a, b, c, d) {
        const doc = b ? (this._node(b) as ParentNode) : this.document;
        // HTML 3.1.3: a drawing's own `<title>`, made where it has none; in
        // a document whose element is HTML's, the title element, or one made
        // in the head where there is a head; in any other, nothing
        const root = drawingRootOf(doc);
        const element = doc.children.find((k) => k instanceof Element) as
          Element | undefined;
        let title = titleOf(doc);
        if (!root && (!element || namespaceOf(element) !== HTML_NAMESPACE)) {
          return null;
        }
        if (!title) {
          const head =
            root ??
            (element!.name === 'html'
              ? (element!.children.find(
                  (k) =>
                    k instanceof Element &&
                    k.name === 'head' &&
                    namespaceOf(k) === HTML_NAMESPACE,
                ) as Element | undefined)
              : undefined);
          if (!head) return null;
          title = new Element('title', {}, []);
          if (root) title.namespace = SVG_NS;
          this._put(head, [title], root ? (root.children[0] ?? null) : null);
        }
        // the empty string makes no text (DOM's "string replace all")
        this._replaceAll(title, text(a) ? [new Text(text(a))] : []);
        if (doc === this.document) this._seams.title(text(a) || null);
        return null;
      },
    ],
    [
      'disabled',
      function (op, a, b, c, d) {
        return isDisabled(this._element(a));
      },
    ],

    // a view transition's steps, which the element draws (CSS View
    // Transitions 1, 7.4 to 7.9): what is captured, by the layout what a
    // script changed comes to; the time until its animations are over,
    // -1 for never
    [
      ['vtOld', 'vtNew', 'vtRemaining', 'vtEnd', 'vtScope'],
      function (op, a, b, c, d) {
        this.flush();
        // the view that draws the document the transition is of — the
        // page's, or a frame's — or none, which answers as none would; and
        // the element it was started on, where it was (CSS View Transitions
        // 2, 2.2), or null for the document's
        const handle = (
          a ? this._drawing(this._node(a)) : this._handle
        ) as Partial<HandleInternals> | null;
        const scope = b ? this._element(b) : null;
        if (op === 'vtScope') {
          if (scope) handle?.transitionScope?.(scope, !!c);
          return null;
        }
        if (op === 'vtEnd') {
          handle?.transitionEnd?.(scope);
          return null;
        }
        if (op === 'vtRemaining') {
          const left = handle?.transitionRemaining
            ? handle.transitionRemaining(scope)
            : 0;
          return left === null ? -2 : left === Infinity ? -1 : left;
        }
        const capture =
          op === 'vtOld'
            ? handle?.transitionCaptureOld
            : handle?.transitionCaptureNew;
        return capture
          ? capture.call(handle, scope)
          : this._op('transitionNames', null, null, null, null);
      },
    ],
    // a fetched `@import`'s text, for `CSSImportRule.styleSheet`
    [
      'importedCss',
      function (op, a, b, c, d) {
        const handle = this._handle as Partial<HandleInternals> | null;
        return handle?.importedCss?.(text(a)) ?? null;
      },
    ],
    // a view transition active with its types, `\u0000`-joined — or,
    // given null, none: what `:active-view-transition` matches the root
    // by, told as a change of an attribute nothing has
    [
      'vtActive',
      function (op, a, b, c, d) {
        const doc = (a ? this._node(a) : this.document) as Document;
        // the element a transition was started on, which matches as the
        // root does for the document's
        const root = c
          ? this._element(c)
          : DomUtils.findOne(() => true, doc.children, false);
        const types =
          typeof b === 'string' ? (b ? b.split('\u0000') : []) : null;
        if (setActiveTransition(c ? root! : doc, types) && root) {
          this._tell(root, {
            type: 'attributes',
            target: root,
            attributeName: '-rx-view-transition',
          });
        }
        return null;
      },
    ],
    // the names a view transition would capture elements by, where two
    // elements have one: what skips it (CSS View Transitions 1, 7.3)
    [
      'transitionNames',
      function (op, a, b, c, d) {
        this.flush();
        const seen = new Set<string>();
        for (const el of DomUtils.findAll(() => true, this.document.children)) {
          const name =
            this._handle.computedStyle(el, null)?.['view-transition-name'] ??
            'none';
          if (name === 'none' || name === 'auto' || name === 'match-element') {
            continue;
          }
          if (seen.has(name)) return name;
          seen.add(name);
        }
        return '';
      },
    ],

    // --- layout, which answers from the tree as the page left it
    // an element's padding and border widths, top, right, bottom, left
    // each, in CSS pixels: what its content box is less than its border
    // box (`ResizeObserver`)
    // whether what the page hears of its viewport waits, which a resize
    // observer's later passes in a frame go by (`_viewportHeld`)
    [
      'viewportHeld',
      function (op, a, b, c, d) {
        return this._viewportHeld();
      },
    ],
    // and its effective zoom, which its sizes are taken off by
    // (`ResizeObserver`, `currentCSSZoom`)
    [
      'edges',
      function (op, a, b, c, d) {
        this.flush();
        const element = this._element(a);
        const style = this._handle.computedStyle(element, null);
        if (!style) return '';
        const n = (name: string) => parseFloat(style[name] ?? '0') || 0;
        return [
          n('padding-top'),
          n('padding-right'),
          n('padding-bottom'),
          n('padding-left'),
          n('border-top-width'),
          n('border-right-width'),
          n('border-bottom-width'),
          n('border-left-width'),
          this._handle.effectiveZoom?.(element) ?? 1,
        ].join(',');
      },
    ],
    // what the boxes were laid out and scrolled as: a look of the page's
    // observers that finds the same skips what it would find again, and
    // one with no such key asks for it each time
    // — and, where `a` says so, whether the page's `ResizeObserver`s
    // watch them, which has a frame asked for after a paint that moved
    // them (`renderingMoved`), the frame being where they are told
    // what skips an element made relevant to the user, as a focus or a
    // scroll into view does; true where what still skips it is no
    // `auto`'s, which a scroll into view does nothing for
    // (`HtmlViewNode.hiddenFromUser`)
    [
      'revealSkipped',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        this._handle.revealSkipped?.(el);
        return this._handle.hiddenFromUser?.(el) ?? false;
      },
    ],
    // which `content-visibility: auto` elements are relevant to the user,
    // at the rendering update's intersection steps
    [
      'contentVisibility',
      function (op, a, b, c, d) {
        this.flush();
        this._handle.updateContentVisibility?.();
        return '';
      },
    ],
    // the rendering update's last remembered sizes, before its resize
    // observers (CSS Sizing 4, 5.4)
    [
      'rememberSizes',
      function (op, a, b, c, d) {
        if (!INTRINSIC_AUTO.seen && !REMEMBERING.size) return '';
        this.flush();
        this._handle.rememberSizes?.();
        // and the frames' documents it runs with no realm of their own,
        // which no other realm's resize step reaches (WPT's
        // `contain-intrinsic-size/forget-on-disconnect-in-iframe`)
        for (const document of this.framesRun) {
          const view = this._s.drawn.get(document) as
            (HtmlHandle & Partial<HandleInternals>) | undefined;
          view?.rememberSizes?.();
        }
        return '';
      },
    ],
    [
      'geometry',
      function (op, a, b, c, d) {
        if (a !== undefined) this._resizeWatched = a === true;
        if (this._looked && this._viewportHeld()) return this._looked;
        this.flush();
        this._looked = this._handle.geometryKey?.() || `new ${++this._looks}`;
        return this._looked;
      },
    ],
    [
      'rect',
      function (op, a, b, c, d) {
        this.flush();
        const element = this._element(a);
        const rect =
          this._handle.elementRect(element) ?? this._foreignRect(element);
        return rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : '';
      },
    ],
    // each fragment, flat, four numbers a rectangle; '' where the element
    // has one alone, or none, which `rect` answers for
    [
      'rects',
      function (op, a, b, c, d) {
        this.flush();
        const rects = this._handle.elementRects?.(this._element(a));
        if (!rects || rects.length < 2) return '';
        return rects
          .map((r) => `${r.x},${r.y},${r.width},${r.height}`)
          .join(',');
      },
    ],
    // a pseudo-element's box, the edge it names, four numbers or '' where
    // it has none (`CSSPseudoElement.getBoxQuads`)
    [
      'pseudoRect',
      function (op, a, b, c, d) {
        this.flush();
        const edge = text(c);
        const rect = this._handle.pseudoElementRect?.(
          this._element(a),
          text(b),
          edge === 'margin' || edge === 'padding' || edge === 'content'
            ? edge
            : 'border',
        );
        return rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : '';
      },
    ],
    // the axes a scroll of the viewport moves an element on: none for one
    // fixed to it, or in one that is, but those a fixed box follows its
    // anchor on (`scrollIntoView`)
    [
      'atViewport',
      function (op, a, b, c, d) {
        this.flush();
        const element = this._element(a);
        const moves = this._handle.viewportMoves?.(element);
        if (moves !== undefined) return moves;
        return this._handle.drawnAtViewport?.(element) === true ? '' : 'xy';
      },
    ],
    // whether a scroll container's scroll moves an element, which it
    // does not for one positioned against something outside it
    // (`scrollIntoView`)
    [
      'scrollInsets',
      function (op, a, b, c, d) {
        this.flush();
        return (
          this._handle.scrollInsets?.(
            this._element(a),
            typeof b === 'number' ? this._element(b) : null,
          ) ?? [0, 0, 0, 0, 0, 0, 0, 0]
        ).join(',');
      },
    ],
    [
      'scrollMoves',
      function (op, a, b, c, d) {
        this.flush();
        return (
          this._handle.scrollMoves?.(this._element(a), this._element(b)) !==
          false
        );
      },
    ],
    // what the page's `IntersectionObserver`s measure, all of them at
    // once, at a frame (`_intersections`); '' for none, which stops the
    // look after each paint
    [
      'intersections',
      function (op, a, b, c, d) {
        this.flush();
        const query = text(a);
        if (!query) {
          this._intersecting = null;
          this._s.observing.delete(this);
          return '';
        }
        const answer = this._intersections(query);
        this._intersecting = { query, answer };
        this._s.observing.add(this);
        return answer;
      },
    ],
    // `offsetParent` and the offsets from it, in one walk up the boxes:
    // the parent's id, then x, y, width and height in CSS pixels, or ''
    // for an element with no box (`HtmlHandle.offsetRect`)
    // what a `ResizeObserver` measures of each of a list of elements (ids,
    // comma separated) in one call, where it was three for each (`offset`,
    // `computed` for its display and writing mode, `edges`): for each, its
    // offset geometry, display, writing mode and edges as those ops answer
    // them, or null where it has no offset geometry
    [
      'resizeBoxes',
      function (op, a, b, c, d) {
        this.flush();
        const out: Array<[string, string, string, string] | null> = [];
        for (const id of text(a).split(',')) {
          let element: Element;
          try {
            element = this._element(Number(id));
          } catch {
            out.push(null);
            continue;
          }
          const r = this._handle.offsetRect(element);
          if (!r) {
            out.push(null);
            continue;
          }
          const style = this._handle.computedStyle(element, null);
          const n = (name: string) => parseFloat(style?.[name] ?? '0') || 0;
          out.push([
            `${this.idOf(r.parent)},${r.x},${r.y},${r.width},${r.height}`,
            style?.display ?? '',
            style?.['writing-mode'] ?? '',
            style
              ? [
                  n('padding-top'),
                  n('padding-right'),
                  n('padding-bottom'),
                  n('padding-left'),
                  n('border-top-width'),
                  n('border-right-width'),
                  n('border-bottom-width'),
                  n('border-left-width'),
                  this._handle.effectiveZoom?.(element) ?? 1,
                ].join(',')
              : '',
          ]);
        }
        return JSON.stringify(out);
      },
    ],
    // and the element's effective zoom, which its offsets are read
    // without (`unzoomedOffset`)
    [
      'offset',
      function (op, a, b, c, d) {
        this.flush();
        const element = this._element(a);
        const r = this._handle.offsetRect(element);
        return r
          ? `${this.idOf(r.parent)},${r.x},${r.y},${r.width},${r.height},${r.pageX},${r.pageY},${this._handle.effectiveZoom?.(element) ?? 1}`
          : '';
      },
    ],
    // every name a style has an attribute for, a computed style's list
    // with what it leaves out
    [
      'styleProperties',
      function (op, a, b, c, d) {
        return styleNames().join(',');
      },
    ],
    [
      'computed',
      function (op, a, b, c, d) {
        this.flush();
        const pseudo = computedPseudo(b);
        // and a file input's button, which only a document draws, for its
        // widget (`Cascade.partStyle`)
        const part = b === 'file-selector-button' ? b : pseudo;
        // a page's realm asks for the shorthands (`d`) only where it reads
        // one: they are no part of what a read of a longhand sends
        const send = (style: Record<string, string> | null): string =>
          style ? JSON.stringify(d ? cssomShorthands(style) : style) : '';
        // the computed values, which Typed OM reifies (`computedStyleMap`)
        if (d === 'values') {
          const el = this._element(a);
          if (!this._inDocument(el)) return send(this._frameStyle(el, pseudo));
          const values = (
            this._seams.handle as Partial<HandleInternals>
          ).computedValues?.(el, part);
          return values ? JSON.stringify(values) : '';
        }
        // SVG's properties, asked for apart as a page reads one
        // (`svg-properties.ts`)
        if (d === 'svg') {
          const el = this._element(a);
          if (!this._inDocument(el)) return '';
          const handle = this._drawing(el) as Partial<HandleInternals> | null;
          const svg = handle?.svgComputed?.(el);
          return svg ? JSON.stringify(svg) : '';
        }
        // a view transition's, which the element answers for its root
        if (typeof b === 'string' && b.startsWith('view-transition')) {
          return send(
            this._handle.computedStyle(
              this._element(a),
              b as `view-transition${string}`,
            ),
          );
        }
        // a frame's document's, which nothing draws
        if (!this._inDocument(this._element(a))) {
          return send(this._frameStyle(this._element(a), pseudo));
        }
        // a style can be read with text waiting to be set again, which only
        // moves its boxes: marked so with a `~`, and asked for again with
        // the property (`c`) where a page reads one a box decides
        const { handle } = this._seams;
        if (typeof c === 'string') {
          if (!comesFromBox(c)) return '';
        } else if (handle.styleWhileOwed) {
          const json = send(handle.styleWhileOwed(this._element(a), part));
          return json && !d && handle.layoutOwed?.() ? `~${json}` : json;
        }
        return send(handle.computedStyle(this._element(a), part));
      },
    ],
    [
      'computedShorthands',
      function (op, a, b, c, d) {
        return JSON.stringify(COMPOSED_NAMES);
      },
    ],
    [
      'computedSvg',
      function (op, a, b, c, d) {
        return JSON.stringify(Object.keys(SVG_PROPERTIES));
      },
    ],
    // the document's `medium` in CSS pixels, which its keyword sizes are
    // worked out from
    [
      'fontMedium',
      function (op, a, b, c, d) {
        return this._handle.fontMedium?.() ?? 16;
      },
    ],
    // the few values of an element's computed style the editing commands
    // read (`editing.ts`), by camel-case name: a command asks them of
    // every node it walks, and a whole style is most of a read
    [
      'editingStyle',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const { handle } = this._seams;
        const style = !this._inDocument(el)
          ? this._frameStyle(el, null)
          : handle.styleWhileOwed
            ? handle.styleWhileOwed(el, null)
            : handle.computedStyle(el, null);
        if (!style) return '';
        return JSON.stringify({
          display: style.display,
          whiteSpace: style['white-space'],
          backgroundColor: style['background-color'],
          color: style.color,
          fontFamily: style['font-family'],
          fontSize: style['font-size'],
          fontStyle: style['font-style'],
          fontWeight: style['font-weight'],
          textAlign: style['text-align'],
          textDecoration: style['text-decoration-line'],
          verticalAlign: style['vertical-align'],
          // whether a page's own rule or `style` sets a preformatted
          // element's white space, where the user agent's rule is no style
          // a join keeps (`joinedWhiteSpace` in `editing.ts`)
          ownWhiteSpace:
            (el.name === 'pre' || el.name === 'listing' || el.name === 'xmp') &&
            this._inDocument(el) &&
            handle
              .matchedRules(el)
              .some(
                (rule) =>
                  rule.origin !== 'user-agent' &&
                  rule.declarations.some((d) =>
                    /^(white-space|white-space-collapse|text-wrap-mode|text-wrap)$/.test(
                      d.property,
                    ),
                  ),
              )
              ? '1'
              : '',
        });
      },
    ],
    // one custom property's, by its name: a theme's hundreds are no part
    // of what `computed` sends
    // the names of an element's custom properties, as its computed style
    // is enumerated: asked only then, since a theme sets hundreds of them
    [
      'customNames',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        if (!this._inDocument(el)) return '';
        const pseudo = computedPseudo(b);
        return (
          this._handle.customPropertyNames?.(
            el,
            pseudo === 'before' || pseudo === 'after' ? pseudo : null,
          ) ?? []
        ).join('\n');
      },
    ],
    [
      'customProperty',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const pseudo = computedPseudo(b);
        if (!this._inDocument(el)) {
          return this._frameComputed(el, pseudo)?.custom?.get(text(c)) ?? '';
        }
        return (
          this._handle.customProperty(
            el,
            text(c),
            pseudo === 'backdrop' || pseudo === 'picker(select)'
              ? null
              : pseudo,
          ) ?? ''
        );
      },
    ],
    // what is hit at a point of a document's viewport, the realm's own or,
    // with its id, one a frame shows (CSSOM View 6): 0 where it has no
    // viewport, no root element, or the point is outside it
    [
      'at',
      function (op, a, b, c, d) {
        this.flush();
        const view = this._pointView(Number(c) || 0);
        if (!view) return 0;
        const { handle, v } = view;
        const x = Number(a);
        const y = Number(b);
        if (!(x >= 0 && y >= 0 && x < v.width && y < v.height)) return 0;
        return this.idOf(
          handle.elementAt(v.left + x * v.zoom, v.top + y * v.zoom),
        );
      },
    ],
    // every element under the point, the topmost first, as ids joined by
    // commas, '' where the point is outside the viewport
    [
      'atAll',
      function (op, a, b, c, d) {
        this.flush();
        const view = this._pointView(Number(c) || 0);
        if (!view) return '';
        const { handle, v } = view;
        const x = Number(a);
        const y = Number(b);
        if (!(x >= 0 && y >= 0 && x < v.width && y < v.height)) return '';
        const all = handle.elementsAt?.(
          v.left + x * v.zoom,
          v.top + y * v.zoom,
        );
        return (all ?? []).map((el) => this.idOf(el)).join(',');
      },
    ],
    [
      'viewport',
      function (op, a, b, c, d) {
        // where it is scrolled, read after what the page changed is laid
        // out, which can scroll it: a root that became a snap container
        if (a === true) {
          this.flush();
          this._handle.layoutNow?.();
        }
        const v = this._seams.viewport();
        return `${v.width},${v.height},${v.scrollX},${v.scrollY},${v.dpr},${v.originX ?? 0},${v.originY ?? 0}`;
      },
    ],
    // how far the viewport's scrollable overflow reaches: the root's
    // `scrollWidth` and `scrollHeight`, or '' where nothing answers
    [
      'documentSize',
      function (op, a, b, c, d) {
        this.flush();
        const size = this._handle.documentSize?.();
        return size ? `${size.width},${size.height}` : '';
      },
    ],
    // a window's `requestResize()` (CSS Sizing 4, 5.3.2): its document's,
    // or with a frame element, the document that frame shows, given its
    // frame's size by the view drawing it; '1' where it was, '' where the
    // document is in no `<iframe>` or did not opt in
    [
      'requestResize',
      function (op, a, b, c, d) {
        this.flush();
        if (!a) return this._handle.requestResize?.() ? '1' : '';
        const frame = this._element(a);
        const doc = this._s.frames.get(frame);
        const view = doc
          ? (this._s.drawn.get(doc) as
              { requestResize?(): boolean } | undefined)
          : undefined;
        return view?.requestResize?.() ? '1' : '';
      },
    ],
    // a scroll container in the document: where it is scrolled to, how
    // far it can be and its scrollport, in CSS pixels, or '' for an
    // element that is none (`HtmlHandle.scrollState`)
    // in the element's own CSS pixels, with its effective zoom taken off,
    // as its offsets are (CSS Viewport 1, 5: a scroller `zoom: 4` scrolls
    // as far, and is as wide, as one with none)
    [
      'scrollState',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const s = this._handle.scrollState(el);
        const z = this._zoomOf(el);
        return s
          ? [
              s.x,
              s.y,
              s.width,
              s.height,
              s.clientWidth,
              s.clientHeight,
              s.clientTop,
              s.clientLeft,
            ]
              .map((v) => v / z)
              .join(',')
          : '';
      },
    ],
    [
      'clientBox',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const r = this._handle.clientBox?.(el);
        const z = this._zoomOf(el);
        return r
          ? [
              r.width,
              r.height,
              r.top,
              r.left,
              r.scrollWidth ?? r.width,
              r.scrollHeight ?? r.height,
            ]
              .map((v) => v / z)
              .join(',')
          : '';
      },
    ],
    // `checkVisibility`, by whether to ask the opacity and the visibility
    // (`HtmlViewNode.checkVisibility`); a handle without it answers by
    // whether the element has a box
    [
      'visible',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const asks = {
          opacity: b === true,
          visibility: c === true,
          contentVisibilityAuto: d === true,
        };
        return (
          this._handle.checkVisibility?.(el, asks) ??
          !!this._handle.elementRect(el)
        );
      },
    ],
    // and scrolled, an axis left where it is where it is not a number:
    // by `true` for a relative scroll, or for the element a scroll into
    // view brings into view by its id, which a snap lines up
    // the element the URL's first text directive matched in, which a
    // navigation to the fragment scrolls into view: 0 for none
    [
      'textFragment',
      function (op, a, b, c, d) {
        // nothing scrolls a document its policy keeps at its top as it
        // loads, to its text or to its element (3.5.5): -1
        if (this.textDirective.atTop) return -1;
        if (!this._textDirectiveScrolls()) return 0;
        // no flush: one at the end of the parse moved when a document is
        // first laid out and snapped, where nothing names text
        const el = this._handle.textFragmentElement?.() ?? null;
        return el && documentHolding(el) === this.document ? this.idOf(el) : 0;
      },
    ],
    [
      'scrollElement',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        this._fragmentOwed.delete(this._ownerOf(el));
        // a page's offsets are the element's own CSS pixels (`scrollState`)
        const z = this._zoomOf(el);
        const x =
          typeof b === 'number' && Number.isFinite(b) ? b * z : undefined;
        const y =
          typeof c === 'number' && Number.isFinite(c) ? c * z : undefined;
        const to = this._handle.scrollElementTo(
          el,
          { x, y },
          d === true,
          typeof d === 'number' ? this._element(d) : null,
        );
        return to ? `${to.x / z},${to.y / z}` : '';
      },
    ],
    [
      'scrollTo',
      function (op, a, b, c, d) {
        // where the root makes the viewport a snap container, where the
        // scroll comes to rest (`HtmlViewNode.snapViewport`): with the
        // element a scroll into view brings into view by its id, and
        // `scrollBy()`'s the way it went
        // from the viewport's scroll origin, as a page writes `scrollX`:
        // negative from one at the right
        const at = this._seams.viewport();
        const x = Math.max(0, (Number(a) || 0) + (at.originX ?? 0));
        const y = Math.max(0, (Number(b) || 0) + (at.originY ?? 0));
        const target = typeof c === 'number' ? this._element(c) : null;
        // relative where `d` is true, or where it is where the scroll
        // began as the page reads it
        const relative = d === true || typeof d === 'string';
        const began = typeof d === 'string' ? d.split(',').map(Number) : null;
        const from =
          began && began.every(Number.isFinite)
            ? {
                x: Math.max(0, began[0] + (at.originX ?? 0)),
                y: Math.max(0, began[1] + (at.originY ?? 0)),
              }
            : undefined;
        // against the style the page has now, as a scroll is (CSSOM View
        // 4, "perform a scroll" runs after the style is up to date)
        this.flush();
        const to = this._handle.snapViewport?.(
          x,
          y,
          target,
          relative,
          from,
        ) ?? {
          x,
          y,
        };
        this._seams.scrollTo(to.x, to.y);
        return null;
      },
    ],
    // as the document's own `@media` rules are matched: its width, its
    // scheme, its preference for motion
    [
      'media',
      function (op, a, b, c, d) {
        try {
          return this._handle.matchMedia(text(a));
        } catch {
          return false;
        }
      },
    ],
    // a head stylesheet still on its way holds the page's first paint
    // (`HtmlViewNode.renderBlocked`), which the animation-frame loop
    // asks so rAF waits as it does for `blocking=render`
    // and so does the document's render-blocking element set, and the
    // end of its head (HTML 3.1.6): `a` is whether the parse goes on
    [
      'renderBlocked',
      function (op, a, b, c, d) {
        return (
          this._renderBlocking.blocked(a === true) ||
          this._handle.renderBlocked() === true
        );
      },
    ],
    // what the document has painted, as Paint Timing has it: what the
    // page's frame marks its first paint and its first contentful paint
    // by, and the host asks again after each paint until both are marked
    // — `a` is true once it has, which asks nothing
    [
      'paintTiming',
      function (op, a, b, c, d) {
        this._paintsOwed = a !== true;
        if (a === true) return null;
        const state = this._handle.paintTiming?.() ?? null;
        this._paintsSeen = state ?? 0;
        return state;
      },
    ],
    // Largest Contentful Paint's entry for this frame, if it has one:
    // `[id, size, url, loadTime]`, or null
    [
      'lcp',
      function (op, a, b, c, d) {
        const taken = this._lcpTake();
        return taken ? JSON.stringify(taken) : null;
      },
    ],
    // what a render-blocking element fetches settled
    [
      'renderUnblock',
      function (op, a, b, c, d) {
        const node = this._nodes.get(Number(a));
        if (node instanceof Element) this._renderBlocking.unblock(node);
        return null;
      },
    ],

    // a document's `@font-face` faces, `document.fonts`'s (CSS Font
    // Loading 3), asked of the view that draws it: the page's, or a
    // frame's
    [
      'fontFaces',
      function (op, a, b, c, d) {
        this.flush();
        return JSON.stringify(this._fontsOf(a)?.fontFaces?.() ?? []);
      },
    ],
    // the faces a `font` matches, by key, and whether any matched before
    // their ranges were asked; '' for a `font` that is none
    [
      'fontMatch',
      function (op, a, b, c, d) {
        const query = fontQuery(text(b));
        if (!query) return '';
        this.flush();
        const match = this._fontsOf(a)?.matchFonts?.(query, text(c));
        return JSON.stringify(match ?? { keys: [], found: false });
      },
    ],
    // whether a `font` a worker's `fonts` is asked about is one: it has no
    // document to match it against (CSS Font Loading 3, 2.6, step 1)
    [
      'fontQueryValid',
      function (op, a, b, c, d) {
        return fontQuery(text(a)) !== null;
      },
    ],
    // faces loaded by key, and the page told whether each did
    // (`__fontsLoaded`)
    [
      'fontLoad',
      function (op, a, b, c, d) {
        const id = Number(b);
        let keys: string[] = [];
        try {
          const raw: unknown = JSON.parse(text(c));
          if (Array.isArray(raw)) {
            keys = raw.filter((k): k is string => typeof k === 'string');
          }
        } catch {
          // no keys, and nothing loads
        }
        const loading = this._fontsOf(a)?.loadFonts?.(keys);
        const tell = (loaded: boolean[]) => {
          if (!this._disposed)
            this.entries?.call('__fontsLoaded', [id, loaded]);
        };
        if (loading) loading.then(tell, () => tell(keys.map(() => false)));
        else tell(keys.map(() => false));
        return null;
      },
    ],
    // a `FontFace` attribute's value, by its descriptor's grammar, in the
    // form a browser serializes it; null where it is none (CSS Font
    // Loading 3, 2.1: a `SyntaxError`)
    [
      'fontDescriptor',
      function (op, a, b, c, d) {
        const name = FONT_FACE_ATTRIBUTES[text(a)];
        return name ? (faceDescriptor(name, text(b)) ?? null) : null;
      },
    ],
    // a face `new FontFace` made, from what a script handed over: whether
    // its family, its descriptors and its source can be read
    [
      'fontFaceNew',
      function (op, a, b, c, d) {
        const fonts = this._fontsOf(a)?.scriptFonts?.();
        const doc = this._node(a) as Document;
        const root = doc.children?.find((k) => k instanceof Element);
        if (!fonts || !root) return true;
        const id = Number(b);
        const { family, src, init } = JSON.parse(text(c)) as {
          family: string;
          src: string | null;
          init: FontFaceInit;
        };
        const rule = scriptFontFace(
          family,
          src,
          typeof d === 'string' ? Buffer.from(d, 'base64') : null,
          init,
          this._handle.base ?? this.url,
        );
        if (!rule) return false;
        fonts.makeFace(
          id,
          rule,
          root as Element,
          (ok) => this._faceDone(id, ok),
          () => this._faceStarted(id),
        );
        return true;
      },
    ],
    // a document's `document.fonts` was made: it hears from here on that a
    // face of the sheets' started to load, and what came of it
    // (`__fontRuleFace`), as a face a script made is told its own
    [
      'fontsWatch',
      function (op, a, b, c, d) {
        const fonts = this._fontsOf(a)?.scriptFonts?.();
        if (!fonts) return null;
        const doc = a;
        fonts.faceEvents = (key, ok) => {
          void Promise.resolve().then(() => {
            if (!this._disposed) {
              this.entries?.call('__fontRuleFace', [doc, key, ok]);
            }
          });
        };
        return null;
      },
    ],
    [
      'fontFaceSet',
      function (op, a, b, c, d) {
        const { family, ...init } = JSON.parse(text(c)) as FontFaceInit & {
          family: string;
        };
        this._fontsOf(a)
          ?.scriptFonts?.()
          ?.setFace(Number(b), String(family), init);
        return null;
      },
    ],
    [
      'fontFaceLoad',
      function (op, a, b, c, d) {
        const id = Number(b);
        const fonts = this._fontsOf(a)?.scriptFonts?.();
        if (!fonts) {
          this._faceDone(id, false);
          return null;
        }
        void fonts.loadFace(id).then(
          (ok) => this._faceDone(id, ok),
          () => this._faceDone(id, false),
        );
        return null;
      },
    ],
    [
      'fontFaceAdd',
      function (op, a, b, c, d) {
        this._fontsOf(a)?.scriptFontsChanged?.(Number(b), c === true);
        return null;
      },
    ],
    // what a canvas's context asks of the fonts (`canvas-text.ts`): each
    // is null where there is no text engine, and the context makes do
    //
    // a face of a worker's `fonts` that loaded, its bytes base64, or with
    // none one taken out: the page's engine sets the worker's text, in the
    // worker's faces alone (`CanvasText.forWorker`)
    [
      'canvasFace',
      function (op, a, b, c, d) {
        void this._seams.handle
          ?.canvasText?.()
          ?.face(
            Number(a),
            text(b),
            JSON.parse(text(c) || '{}') as FontFaceInit,
            typeof d === 'string'
              ? new Uint8Array(Buffer.from(d, 'base64'))
              : null,
          );
        return null;
      },
    ],
    [
      'canvasFont',
      function (op, a, b, c, d) {
        this.flush();
        const fonts = this._canvasFonts(a);
        if (!fonts) return null;
        const font = fonts.font(text(b), this._canvasOf(a));
        return font ? JSON.stringify(font) : '';
      },
    ],
    [
      'canvasTextNow',
      function (op, a, b, c, d) {
        const fonts = this._canvasFonts(a);
        if (!fonts) return null;
        const canvas = this._canvasOf(a);
        // and its language, which a context's `lang` of `inherit` takes: a
        // canvas element's, and for an `OffscreenCanvas`, whose owner is
        // its document, the document element's (HTML 4.12.5.1.8)
        const element = canvas ?? this._documentElementOf(a);
        const language = element ? languageOf(element).replace(/,/g, '') : '';
        return `${fonts.generation},${fonts.direction(canvas)},${language}`;
      },
    ],
    [
      'canvasMeasure',
      function (op, a, b, c, d) {
        const answer = this._canvasFonts(a)?.measure(
          text(b),
          text(c),
          textSetting(text(d).split(',')),
        );
        return answer ? JSON.stringify(answer) : null;
      },
    ],
    // the bytes as a string of one byte a character, which crosses
    // uncopied, where base64 would be a third more to decode
    [
      'canvasRaster',
      function (op, a, b, c, d) {
        const [size, stroke, ...setting] = text(d).split(',');
        const raster = this._canvasFonts(a)?.raster(
          text(b),
          text(c),
          Number(size),
          textSetting(setting),
          Number(stroke),
        );
        if (!raster) return null;
        const { data, ...head } = raster;
        const bytes = Buffer.from(data.buffer, data.byteOffset, data.length);
        return `${JSON.stringify(head)}\n${bytes.toString('latin1')}`;
      },
    ],
    // what a page's SMIL animations set now (`smil.ts`), by element: a
    // value, or null where an attribute is no longer animated
    [
      'smil',
      function (op, a, b, c, d) {
        for (const [id, attrs] of JSON.parse(text(a)) as Array<
          [number, Record<string, string | null>]
        >) {
          let el: Element;
          try {
            el = this._element(id);
          } catch {
            continue;
          }
          let own = ANIMATED.get(el);
          for (const name in attrs) {
            const v = attrs[name];
            if (v === null) own?.delete(name);
            else (own ??= new Map()).set(name, v);
          }
          if (own?.size) ANIMATED.set(el, own);
          else ANIMATED.delete(el);
          // and the drawing it is in is drawn again with it, as a change
          // of an attribute nothing has, which reaches the drawing and
          // those that name it (`inlineDrawing`)
          if (this._isDocument(shadowIncludingRoot(el))) {
            this._tell(el, {
              type: 'attributes',
              target: el,
              attributeName: '-rx-smil',
            });
          }
        }
        animatedMoved();
        return null;
      },
    ],
    // where what an inline drawing holds is (`svg-geometry.ts`)
    [
      'svg',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const drawing = this._drawing(el);
        let question = text(b);
        // a shape in no document has an outline all the same, of its
        // attributes, which the length and the point along it are of (SVG 2,
        // 4.6.4), and matrices of its own `transform`s, with no viewport to
        // place them in, so its screen CTM is its CTM, as every engine
        // answers them; the rest ask a drawing it is in
        if (!drawing && question === 'screenCtm') question = 'ctm';
        const handle = (drawing ??
          (question === 'length' || question === 'point' || question === 'ctm'
            ? this._handle
            : null)) as Partial<HandleInternals> | null;
        const measure = handle?.svgMeasure?.();
        if (!measure) return '';
        const answer = svgAnswer(question, el, measure, Number(c), Number(d));
        return answer ? answer.join(',') : '';
      },
    ],
    // what one of a relative unit comes to for an element's length, in
    // user units, or for no element's (`svg-dom.ts`)
    [
      'svgLength',
      function (op, a, b, c, d) {
        this.flush();
        const el = a ? this._element(a) : null;
        const handle = (
          el ? this._drawing(el) : this._handle
        ) as Partial<HandleInternals> | null;
        const measure = handle?.svgMeasure?.();
        if (!measure) return '';
        return unitSize(el, text(b), text(c), measure) ?? '';
      },
    ],
    // the page told once none of the document's faces is on its way
    // (`__fontsSettled`), which `document.fonts.ready` waits for
    [
      'fontsSettled',
      function (op, a, b, c, d) {
        const id = Number(b);
        const tell = () => {
          if (!this._disposed) this.entries?.call('__fontsSettled', [id]);
        };
        const settling = this._fontsOf(a)?.fontsSettled?.();
        if (settling) settling.then(tell, tell);
        else tell();
        return null;
      },
    ],

    // the CSS animations under way on an element, or on what it holds,
    // or in the whole document for 0: each with its element by its id
    // a CSS animation's keyframes, by its element, its pseudo-element's
    // key ('' for its own) and its name
    [
      'cssKeyframes',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const handle = this._drawing(el) as Partial<HandleInternals> | null;
        const frames = handle?.cssKeyframes?.(el, text(b), text(c)) ?? null;
        // an unresolved offset, NaN, which JSON has none of, as `'nan'`
        return frames
          ? JSON.stringify(frames, (k, v) =>
              k === 'computed' && Number.isNaN(v) ? 'nan' : v,
            )
          : '';
      },
    ],
    [
      'cssAnimations',
      function (op, a, b, c, d) {
        // a page that holds an animation reads where it is, at any time
        this.cssEventsHeard = true;
        // what a script changed is styled before it is asked of
        this.flush();
        const el = a ? this._element(a) : null;
        const list = this._handle.cssAnimations?.(el, b === true) ?? [];
        const id = (e: Element | null) => (e ? this.idOf(e) : 0);
        return JSON.stringify(
          list.map((x) => ({
            ...x,
            element: id(x.element),
            timeline:
              x.timeline.kind === 'scroll'
                ? {
                    ...x.timeline,
                    source: id(x.timeline.source),
                    from: x.timeline.from ? id(x.timeline.from) : undefined,
                  }
                : x.timeline.kind === 'view'
                  ? { ...x.timeline, subject: id(x.timeline.subject) }
                  : x.timeline,
          })),
        );
      },
    ],
    [
      'seekTransition',
      function (op, a, b, c, d) {
        this._handle.seekTransition?.(Number(a), Number(b), c === true);
        return null;
      },
    ],
    [
      'cancelCss',
      function (op, a, b, c, d) {
        this._handle.cancelCss?.(
          a === 'animation' ? 'animation' : 'transition',
          Number(b),
        );
        return null;
      },
    ],
    // a page's `updateTiming()` on a CSS animation's effect
    [
      'timeAnimation',
      function (op, a, b, c, d) {
        this._handle.timeAnimation?.(Number(a), String(b));
        return null;
      },
    ],
    // and its `rangeStart` or `rangeEnd`
    [
      'rangeAnimation',
      function (op, a, b, c, d) {
        this._handle.rangeAnimation?.(Number(a), b === true, String(c));
        return null;
      },
    ],
    [
      'timelineAnimation',
      function (op, a, b, c, d) {
        this._handle.timelineAnimation?.(
          Number(a),
          String(b),
          c ? this._element(c) : null,
          String(d),
        );
        return null;
      },
    ],
    [
      'seekAnimation',
      function (op, a, b, c, d) {
        this._handle.seekAnimation?.(
          Number(a),
          Number(b),
          c === true,
          d !== false,
        );
        return null;
      },
    ],
    // a view timeline's subject: how far from the scroll now each of its
    // edges crosses each of its scrollport's, less the insets given
    [
      'viewAdjust',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const handle = this._drawing(el) as Partial<HandleInternals> | null;
        const inset = (v: unknown): number | null =>
          typeof v === 'number' && Number.isFinite(v) ? v : null;
        const v = handle?.viewAdjust?.(el, b === true, [inset(c), inset(d)]);
        return v ? `${v.enters},${v.leaves},${v.start},${v.end}` : '';
      },
    ],
    // a page's timeline's axis against its scroller: `x` or `y`, and `r`
    // where its scroll origin is at that axis's end
    [
      'timelineAxis',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const handle = this._drawing(el) as Partial<HandleInternals> | null;
        return handle?.timelineAxis?.(el, String(b)) ?? '';
      },
    ],
    // where an anonymous timeline on an element looks for its source:
    // its id, or none for the viewport, and the physical axis, `x` or `y`;
    // '' for a subject with no box
    [
      'timelineSource',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        const handle = this._drawing(el) as Partial<HandleInternals> | null;
        const found = handle?.timelineSource?.(el, String(b));
        if (!found) return '';
        const source = found.source ? this.idOf(found.source) : '';
        return `${source},${found.axis}`;
      },
    ],
    // one on a scroll's timeline: `align`, `start` or `hold`, the time
    // (null to hold it where its timeline has it) and its rate
    // its mode with a `-` after it where it overrides no play state
    [
      'seekScrolled',
      function (op, a, b, c, d) {
        const mode = text(b).replace(/-$/, '');
        this._handle.seekScrolled?.(
          Number(a),
          mode === 'start' || mode === 'hold' ? mode : 'align',
          typeof c === 'number' && Number.isFinite(c) ? c : null,
          Number(d),
          !text(b).endsWith('-'),
        );
        return null;
      },
    ],
    [
      'cssTransitions',
      function (op, a, b, c, d) {
        this.flush();
        const el = a ? this._element(a) : null;
        const list = this._handle.cssTransitions?.(el, b === true) ?? [];
        return JSON.stringify(
          list.map((x) => ({ ...x, element: this.idOf(x.element) })),
        );
      },
    ],
    // a CSS transition's two keyframes, by its run's key
    [
      'cssTransitionFrames',
      function (op, a, b, c, d) {
        this.flush();
        const frames = this._handle.cssTransitionFrames?.(Number(a)) ?? null;
        return frames ? JSON.stringify(frames) : '';
      },
    ],
    // what a media element whose `srcObject` is a stream shows and plays:
    // its first live video track's source and its first live audio
    // track's, each a number, negative where the page disabled the track
    // and 0 for none (`mediaStreamPlay`)
    [
      'mediaStream',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const sources = this._sources();
        const shown = (n: Primitive) => {
          const id = Number(n) || 0;
          return id ? sources.shown(Math.abs(id), id > 0) : null;
        };
        const video = shown(b);
        const audio = shown(c);
        this._handle.showStream?.(el, video || audio ? { video, audio } : null);
        return null;
      },
    ],
    // what a page asked of a media element's player — `paused`, `muted`,
    // `volume`, `playbackRate`, or `currentTime` for a seek — kept by
    // `<Html>` for the player it mounts over the element
    [
      'mediaState',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const name = text(b);
        // a video has a frame to show (`mediaReady`): contentful to Paint
        // Timing from then on
        if (name === 'framed') {
          if (el && tagOf(el) === 'video') FRAMED_VIDEOS.add(el);
          return null;
        }
        if (name === 'paused' || name === 'muted') {
          this._handle.setMediaState(el, { [name]: c === true });
          // `:muted` reads it, told as an attribute nothing has
          if (name === 'muted' && setMuted(el, c === true)) {
            this._tell(el, {
              type: 'attributes',
              target: el,
              attributeName: '-rx-muted',
            });
          }
          // and `:playing` and `:paused` read the other
          if (name === 'paused' && setPaused(el, c === true)) {
            this._tell(el, {
              type: 'attributes',
              target: el,
              attributeName: '-rx-paused',
            });
          }
        } else if (
          name === 'seeking' ||
          name === 'buffering' ||
          name === 'stalled'
        ) {
          // `:seeking`, `:buffering` and `:stalled` read them
          if (setMediaFlag(el, name, c === true)) {
            this._tell(el, {
              type: 'attributes',
              target: el,
              attributeName: `-rx-${name}`,
            });
          }
        } else if (
          name === 'currentTime' &&
          typeof c === 'number' &&
          Number.isFinite(c) &&
          this._feeds.of(el)
        ) {
          // a feed's player is sought in its session's seconds, or handed a
          // session of its own (`Feed.seek`)
          const t = this._feeds.of(el)!.seek(c);
          if (t !== null) this._handle.setMediaState(el, { currentTime: t });
        } else if (
          (name === 'volume' ||
            name === 'playbackRate' ||
            name === 'currentTime') &&
          typeof c === 'number' &&
          Number.isFinite(c)
        ) {
          this._handle.setMediaState(el, { [name]: c });
        }
        return null;
      },
    ],

    // what a page's script says of one of its animations: its effect, as
    // a JSON string the host reads (`css/scripted.ts`), and where its
    // time is — or, with either null, that the element has it no longer
    // — told to the `<Html>` that draws the element's document
    [
      'animation',
      function (op, a, b, c, d) {
        const el = this._element(a);
        this._drawing(el)?.setScriptAnimation(
          el,
          Number(b),
          typeof c === 'string' ? c : null,
          typeof d === 'string' ? d : null,
        );
        return null;
      },
    ],
    // what `commitStyles` writes: the values of the properties named,
    // with the animation at the top of the element's effect stack, or
    // null where the element is not rendered
    [
      'animationValues',
      function (op, a, b, c, d) {
        // of the document as the page's script left it
        this.flush();
        const el = this._element(a);
        const handle = this._drawing(el);
        if (!handle) return null;
        return handle.scriptAnimationValues(
          el,
          Number(b),
          text(c).split('\u0000').filter(Boolean),
        );
      },
    ],

    // --- controls and the focus, which are `<Html>`'s
    [
      'value',
      function (op, a, b, c, d) {
        return this._handle.controlValue(this._element(a));
      },
    ],
    [
      'setValue',
      function (op, a, b, c, d) {
        const el = this._element(a);
        // checkedness a script set is the box's from then on, and its
        // attribute only its default (HTML 4.10.5.4, "dirty checkedness")
        if (
          typeof b === 'boolean' &&
          el.name === 'input' &&
          /^(checkbox|radio)$/i.test(el.attribs.type ?? '') &&
          !this._checkedDefaults.has(el)
        ) {
          this._checkedDefaults.set(el, el.attribs.checked ?? null);
        }
        const set = this._handle.setControlValue(
          el,
          typeof b === 'boolean' ? b : text(b),
        );
        if (el.name === 'select') this._selectedChanged(el);
        return set;
      },
    ],
    // an option's selectedness as a script sets it (HTML 4.10.10, the
    // `selected` setter, `dirty`, and `new Option()`), a `<select>`'s by
    // index (its `selectedIndex` setter), and what is selected: an
    // option's own, or the ids of a select's options that are
    // how many times a `<style>`'s children have changed
    [
      'styleBlock',
      function (op, a, b, c, d) {
        return this._styleBlocks.get(this._element(a)) ?? 0;
      },
    ],
    [
      'optionSelect',
      function (op, a, b, c, d) {
        const changes = setSelectedness(
          this._element(a),
          b === true,
          c === true,
        );
        // the option asks for a reset (HTML 4.10.10, `selected`'s setter):
        // a drop-down box left with none shows its first again
        const select = selectOf(this._element(a));
        if (select && selectednessSettles(select)) {
          this._handle.showSelection?.(select);
        }
        this._toldSelectedness(changes);
        // the same selectedness set again shows nothing new
        if (changes.length) this._selectedChanged(this._element(a));
        return null;
      },
    ],
    [
      'selectIndex',
      function (op, a, b, c, d) {
        const options = optionElements(this._element(a));
        const index = Number(b);
        const changes: HtmlChange[] = [];
        options.forEach((o, i) => {
          if (i !== index) changes.push(...setSelectedness(o, false, false));
        });
        const select = this._element(a);
        const had = noneSelected(select);
        const chosen = options[index];
        if (chosen) changes.push(...setSelectedness(chosen, true, true));
        // and with none at the index, none is selected (HTML 4.10.7), which
        // a select showing its first as none of its options' attributes
        // says is no change of theirs
        else selectNone(select);
        if (noneSelected(select) !== had) this._handle.showSelection?.(select);
        this._toldSelectedness(changes);
        this._selectedChanged(select);
        return null;
      },
    ],
    // an option's text (HTML 4.10.10, `text`), as `optionLabel` reads it
    [
      'optionText',
      function (op, a, b, c, d) {
        return optionLabel(this._element(a));
      },
    ],
    [
      'selectedness',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (el.name === 'option') return el.attribs.selected !== undefined;
        const ids = optionElements(el)
          .filter((o) => o.attribs.selected !== undefined)
          .map((o) => this.idOf(o))
          .join(',');
        // and `-` for a select a script left with none, whose first option
        // stands for nothing
        return ids === '' && noneSelected(el) ? '-' : ids;
      },
    ],
    // what is wrong with a control, as every flag that holds, a space
    // between, then NUL and the first one's words, or '' for nothing;
    // whether it is validated at all; and a script's own reason, from
    // `setCustomValidity()`, '' taking it back
    [
      'validity',
      function (op, a, b, c, d) {
        const wrong = constraintErrors(this._element(a));
        return wrong.length
          ? `${wrong.map((w) => w.flag).join(' ')}\u0000${wrong[0].message}`
          : '';
      },
    ],
    [
      'willValidate',
      function (op, a, b, c, d) {
        return validated(this._element(a));
      },
    ],
    // a form's submission planned for a frame whose first `javascript:`
    // URL has not run: the URL's run, and the `load` its `about:blank`
    // tells, are let go, as every engine lets them go (WPT's
    // jsurl-navigation-then-form-submit), and the frame hears only the
    // document the submission brings
    [
      'framePlanned',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        const serial = this._frameLoads.get(frame);
        if (
          serial !== undefined &&
          this._javascriptFirst.get(frame) === serial
        ) {
          this._javascriptFirst.delete(frame);
          this._frameLoads.set(frame, serial + 1);
          this._frameDone(frame);
        }
        return null;
      },
    ],
    // the document a frame was on its way to goes no further: its window's
    // `stop()`, or a traversal that moves it (HTML 7.2.6.10, "abort the
    // ongoing navigation"), and its `load` is not told
    [
      'frameAbort',
      function (op, a, b, c, d) {
        const frame = this._element(a);
        const serial = this._frameLoads.get(frame);
        if (serial === undefined || this._frameFetches.get(frame) !== serial) {
          return null;
        }
        this._frameFetches.delete(frame);
        this._frameLoads.set(frame, serial + 1);
        this._frameDone(frame);
        return null;
      },
    ],
    // a field's value its markup's again, as its type comes back to a
    // value mode (HTML 4.10.5)
    [
      'cleanValue',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (forgetValue(el)) this._tell(el, controlChange(el));
        return null;
      },
    ],
    [
      'customValidity',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (setCustomError(el, text(b))) this._tell(el, controlChange(el));
        return null;
      },
    ],
    // a box's `indeterminate`, which is in no attribute; given no `b`,
    // what it is
    [
      'indeterminate',
      function (op, a, b, c, d) {
        const el = this._element(a);
        if (typeof b === 'boolean' && setIndeterminate(el, b)) {
          this._tell(el, controlChange(el));
        }
        return indeterminateSet(el);
      },
    ],
    // a custom element's states, `:state()` from now, told as a change of
    // an attribute nothing has, which only it reads
    [
      'customStates',
      function (op, a, b, c, d) {
        const el = this._element(a);
        const names = text(b).split('\u0000').filter(Boolean);
        if (setCustomStates(el, names)) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-state',
          });
        }
        return null;
      },
    ],
    // a text field's selection, as `start end direction`, or '' for
    // what has none; and set, from offsets the page's realm clamped
    [
      'selection',
      function (op, a, b, c, d) {
        const s = this._handle.controlSelection(this._element(a));
        return s ? `${s.start} ${s.end} ${s.direction}` : '';
      },
    ],
    // what a text field's widget shows, which its selection is offsets
    // into: an email's white space at its ends, which `value` takes off
    [
      'fieldText',
      function (op, a, b, c, d) {
        return shownText(this._element(a));
      },
    ],
    [
      'setSelection',
      function (op, a, b, c, d) {
        return this._handle.setControlSelection(
          this._element(a),
          Number(b),
          Number(c),
          d === 'forward' || d === 'backward' ? d : 'none',
        );
      },
    ],
    // a control's picker shown, `showPicker()`'s last steps (HTML
    // 4.10.5.4): 'unrendered' for a `<select>` with no box to drop a menu
    // from, which the page is refused, and else whether one is down
    [
      'showPicker',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        if (el.name === 'select' && !this._handle.elementRect(el)) {
          return 'unrendered';
        }
        return this._handle.showPicker(el) ? 'shown' : 'none';
      },
    ],
    [
      'focus',
      function (op, a, b, c, d) {
        this.flush();
        const el = this._element(a);
        // one in no document, and an inert one, is no focusable area, and
        // the focusing steps leave the focus where it was (HTML 6.6.3, 6.3)
        if (!this._isDocument(shadowIncludingRoot(el))) return null;
        if (isInert(el)) return null;
        this.focusedFrame = el.name === 'iframe' ? el : null;
        // a frame focused hands the focus to its document (HTML 6.6.3, the
        // focusing steps' "navigable container"), and anything else has it
        // in its own
        // one the parser has only just put in has its initial `about:blank`
        // to hand the focus to, as its `contentDocument` would
        if (
          (el.name === 'iframe' || el.name === 'frame') &&
          !this._s.frames.has(el) &&
          el.parent &&
          namespaceOf(el) === XHTML_NS
        ) {
          this._frameDocument(el);
        }
        const inFrame = this._s.frames.get(el);
        // what takes the focus: what its markup makes focusable, or a
        // scrollable region, which `focus()` alone takes — and only where
        // it is being rendered, or is relevant canvas fallback content
        // (HTML 6.6.2, a focusable area): a `hidden` button, and what a
        // canvas nothing draws holds, keep the focus where it was
        const area =
          focusableElement(el) || !!this._handle.scrollableRegion?.(el);
        if (area && !inFrame && !this._renderedForFocus(el)) return null;
        const to = inFrame ?? (area ? this._ownerOf(el) : null);
        if (to) {
          this._blurOther(to);
          this.focusCameTo(to);
        }
        // A control just put in has no widget until the render that the
        // flush asked for, nor a link shown a stop: asked again once it
        // has, and until then the element the page has the focus on, as a
        // browser focuses it at once — a dialog `showModal()` opened
        // focuses what is in it, and one opened over it gives the focus
        // back to that as it closes. Not one that can take no focus at
        // all, which a page focuses to find out whether it can.
        this._focusing = null;
        this._focusFixedUp = null;
        // whether the page asked for the focus to show, or not (FocusOptions'
        // `focusVisible`), or left it to the document
        const visible = b === undefined ? undefined : b === 1;
        if (this._handle.focus(el, visible)) {
          // a stop the render to come mounts the box of, which core's focus
          // follows only then: the element has the focus now, as `focus()`
          // gives it before it returns, and brings it into view — a slide
          // of a carousel was focused a frame late and never scrolled to
          if (this._handle.activeElement !== el && area) {
            this._focusing = el;
            setTimeout(() => {
              if (!this._disposed && this._focusing === el) {
                this._focusing = null;
              }
            }, 16);
          }
        } else {
          const pending = area;
          if (pending) {
            this._focusing = el;
            // and its focus events now, as a browser's are
            this._handle.toldFocus?.(el);
          }
          setTimeout(() => {
            if (this._disposed) return;
            // focused elsewhere since
            if (pending && this._focusing !== el) return;
            if (pending) this._focusing = null;
            // or taken back, as a press elsewhere takes a focus still owed
            if (pending && this._handle.activeElement !== el) return;
            this._handle.focus(el, visible);
          }, 16);
        }
        return null;
      },
    ],
    // of the element's document's view, where it names one (`_op`)
    [
      'blur',
      function (op, a, b, c, d) {
        if (!this._opView || this._focusing === this._node(a)) {
          this._focusing = null;
        }
        // what the focus was in goes back to the element's document, whose
        // `activeElement` is its body then
        const of =
          typeof a === 'number' ? this._ownerOf(this._node(a)) : this.document;
        if (this._s.focused === of || this._frameToFocus(of)) {
          this.focusCameTo(of);
        }
        this._handle.blur();
        return null;
      },
    ],
    // the focusing steps ran for an element, which moves the sequential
    // focus navigation starting point to it whether or not it took the
    // focus (HTML 6.6.4): a focus reset's body, which takes none
    [
      'focusStart',
      function (op, a, b, c, d) {
        const handle = this._handle as Partial<HandleInternals> | null;
        handle?.focusStartAt?.(typeof a === 'number' ? this._element(a) : null);
        return null;
      },
    ],
    // a frame's document with no realm of its own: where its viewport is
    // scrolled, and a scroll of it, from the view that draws it (`_op`)
    [
      'viewScroll',
      function (op, a, b, c, d) {
        this.flush();
        const at = this._handle.viewportScroll?.() ?? { x: 0, y: 0 };
        return `${at.x},${at.y}`;
      },
    ],
    [
      'viewScrollTo',
      function (op, a, b, c, d) {
        this.flush();
        const target = typeof d === 'number' ? this._element(d) : null;
        this._fragmentOwed.delete(this._ownerOf(this._node(a)));
        const [x, y, relative] = text(b).split(',');
        this._handle.scrollViewport?.(
          Number(x) || 0,
          Number(y) || 0,
          target,
          relative === '1',
        );
        return null;
      },
    ],
    [
      'active',
      function (op, a, b, c, d) {
        // a frame's document's, from the view that draws it (`_op`), and the
        // element focused as it waits for a widget or a stop where it is
        // that document's
        const doc =
          typeof a === 'number' ? (this._node(a) as Document) : this.document;
        // the focus in one of its frames, however deep, is that frame's
        // (HTML 6.6.4, the focused area of the document is its navigable
        // container where the focus is in the navigable)
        const frame = this._frameToFocus(doc);
        if (frame) return this.idOf(frame);
        const waiting = this._focusing;
        const active =
          waiting?.parent && this._ownerOf(waiting) === doc
            ? waiting
            : this._handle.activeElement;
        // an element taken out of the document has lost the focus as it went
        // (HTML, "focus fixup steps"), though `<Html>` hears of it only at
        // its next render
        return active &&
          (shadowIncludingRoot(active) !== doc || active === this._focusFixedUp)
          ? 0
          : this.idOf(active);
      },
    ],
    // `document.hasFocus()` (HTML 6.6.4): the focused document, or one
    // that holds it in a frame
    [
      'hasFocus',
      function (op, a, b, c, d) {
        return this._holdsFocus(
          typeof a === 'number' ? (this._node(a) as Document) : this.document,
        );
      },
    ],
    [
      'activate',
      function (op, a, b, c, d) {
        const node = this._node(a);
        if (!(node instanceof Element)) return false;
        return this._handle.activate(node) || this._followUndrawn(node);
      },
    ],
    [
      'submit',
      function (op, a, b, c, d) {
        this.flush();
        // the entry list the page's `formdata` listeners added to, where
        // the page made one
        this._handle.submitForm(
          this._element(a),
          b ? this._element(b) : null,
          typeof c === 'string' ? submittedEntries(c) : undefined,
        );
        return null;
      },
    ],
    [
      'validate',
      function (op, a, b, c, d) {
        // a sandbox's form is no form to send, before its `submit` is asked
        // about (HTML 4.10.21.3, step 3)
        if (c === true && this.sandbox & SB_FORMS) return false;
        return this._handle.reportValidity(
          this._element(a),
          b ? this._element(b) : null,
          c === true,
        );
      },
    ],
    [
      'reset',
      function (op, a, b, c, d) {
        const form = this._element(a);
        this._handle.resetForm(form);
        if (anySelectedContent()) {
          for (const select of DomUtils.findAll(
            (e) => e.name === 'select',
            form.children,
          )) {
            this._selectedChanged(select);
          }
        }
        // and a reset puts a dirty box back to its default, clean again
        for (const el of DomUtils.findAll(
          (e) => this._checkedDefaults.has(e),
          form.children,
        )) {
          const value = this._checkedDefaults.get(el)!;
          this._checkedDefaults.delete(el);
          const oldValue = el.attribs.checked ?? null;
          if (value === null) delete el.attribs.checked;
          else el.attribs.checked = value;
          this._changed(el, 'attributes', 'checked', oldValue);
        }
        return null;
      },
    ],

    // --- the window
    [
      'log',
      function (op, a, b, c, d) {
        this._seams.log(text(a), text(b));
        return null;
      },
    ],
    // what a remote debugging client awaited came to (`__remoteEval`)
    [
      'remoteSettled',
      function (op, a, b, c, d) {
        this.remoteSettled?.(Number(a), text(b));
        return null;
      },
    ],
    [
      'now',
      function (op, a, b, c, d) {
        return performance.now();
      },
    ],
    // where `now` counts from, which the realm's `performance.timeOrigin`
    // is: so that `timeOrigin + now()` there is this thread's clock, which
    // werift's stats and a synchronization source are stamped with
    [
      'timeOrigin',
      function (op, a, b, c, d) {
        return performance.timeOrigin;
      },
    ],
    [
      'navigator',
      function (op, a, b, c, d) {
        return `${this._seams.userAgent}\u0000${this._seams.language}`;
      },
    ],
    // whether the page's requests reach a network, which a media element
    // loads its source through
    [
      'hasNetwork',
      function (op, a, b, c, d) {
        return this._seams.network === true;
      },
    ],
    [
      'serviceWorkers',
      function (op, a, b, c, d) {
        return !!this._seams.serviceWorkers;
      },
    ],
    // what a page's service worker objects ask of the registry, and what a
    // worker's own realm says to it
    [
      'sw',
      function (op, a, b, c, d) {
        if (this.serviceClient) return this.serviceClient.heard(text(a));
        this._serviceSaid(text(a));
        return null;
      },
    ],
    [
      'cache',
      function (op, a, b, c, d) {
        this._cacheOp(Number(a), text(b));
        return null;
      },
    ],
    // a body a `put` or an `addAll` hands over before its batch, as base64,
    // or one it lets go of (`_cacheBodies`)
    [
      'cacheBody',
      function (op, a, b, c, d) {
        if (typeof b === 'string') {
          this._cacheBodies.set(
            Number(a),
            new Uint8Array(Buffer.from(b, 'base64')),
          );
        } else this._cacheBodies.delete(Number(a));
        return null;
      },
    ],
    [
      'image',
      function (op, a, b, c, d) {
        const el = this._node(a) as Element;
        if (b === 'clean') return this._imageClean(el);
        // what "update the image data" selects now, as its microtask runs
        if (b === 'selected') {
          return this._imageDrawn(el)?.imageSelected?.(el) ?? '';
        }
        if (b === 'pixels') {
          // as `w,h|base64`, or '' where there is no raster to draw. Never
          // an image of another origin that no CORS let through: the
          // page's realm runs the facade, so a canvas's taint there keeps
          // nothing from a page, and those pixels are drawn as nothing
          if (!this._imageDrawn(el)?.imageState?.(el)?.response) return '';
          if (!this._imageClean(el)) return '';
          const px = this._imageDrawn(el)?.imagePixels?.(el);
          return px ? `${px.width},${px.height}|${base64Of(px.data)}` : '';
        }
        const state = this._imageDrawn(el)?.imageState?.(el);
        // nothing draws it: as it would be with no image to wait for
        if (!state) return b === 'complete' ? true : b === 'src' ? '' : 0;
        const read = state[text(b) as keyof typeof state];
        return typeof read === 'object' ? null : read;
      },
    ],
    [
      'canPlayType',
      function (op, a, b, c, d) {
        // the three answers HTML has, and none other (4.8.11.3)
        const answer = this._seams.canPlayType?.(text(a)) ?? '';
        return answer === 'probably' || answer === 'maybe' ? answer : '';
      },
    ],
    // a node's base URL, its document's (HTML 2.4.1): this realm's own, or
    // another document's of it — a frame's — by the `<base>` it has
    [
      'base',
      function (op, a, b, c, d) {
        return this._documentBase(
          a ? (this._node(a) as Document) : this.document,
        );
      },
    ],
    [
      'location',
      function (op, a, b, c, d) {
        return this.url;
      },
    ],
    // the document's address changed by its own history. Never to another
    // origin: this is what every check of a document's origin reads
    // the page's document went to a fragment of itself: its view draws
    // `:target` and seeks the text directives there (`fragmentShown`)
    [
      'fragmentShown',
      function (op, a, b, c, d) {
        this._seams.handle.fragmentShown?.(text(a));
        return null;
      },
    ],
    // the page made a canvas: an SVG `<img>` is a raster before its load
    [
      'canvasSeen',
      function (op, a, b, c, d) {
        this._seams.handle.canvasSeen?.();
        return null;
      },
    ],
    // and a frame's document of this realm's with no realm of its own,
    // told the view that draws it (`_op`), and none where none does:
    // that view's `:target` is what a snap container in it lines up
    [
      'viewFragmentShown',
      function (op, a, b, c, d) {
        if (this._opView) this._handle.fragmentShown?.(text(b));
        return null;
      },
    ],
    [
      'setLocation',
      function (op, a, b, c, d) {
        const to = text(a);
        if (originOf(to) !== originOf(this.url)) {
          throw new DomError(
            'SecurityError',
            "A document's history stays in its origin.",
          );
        }
        this.url = to;
        // what the document's rules resolve against may have moved
        if (this._ruleSets.size) this._speculateSoon();
        return null;
      },
    ],
    [
      'encodingParse',
      function (op, a, b, c, d) {
        // HTML's "encoding-parse a URL" of a page's `input` against a base it
        // names, in the encoding of the document `c` is, the page's where it
        // is 0, `''` where it makes no URL: the facade asks only for a URL
        // with something past ASCII in it, in a document whose encoding may
        // write a query otherwise than UTF-8 does
        try {
          return (
            inEncoding(
              text(a),
              text(b),
              this._encodingOf(
                typeof c === 'number' && c
                  ? (this._node(c) as Document)
                  : this.document,
              ),
            ) ?? new URL(text(a), text(b)).href
          );
        } catch {
          return '';
        }
      },
    ],
    [
      'resolve',
      function (op, a, b, c, d) {
        // against the entry settings object where `d` says so (HTML 7.2.4:
        // a `Location`'s `href`, `assign()` and `replace()`): the document
        // of the realm whose code is running, which may be another window's
        // of this one's origin-domain that reached this one's `location`
        if (d === true) return this._resolveForEntry(text(a), c === true);
        return this._resolve(
          text(a),
          typeof b === 'number' && b ? this._node(b) : null,
          c === true,
        );
      },
    ],
    [
      'mediaType',
      function (op, a, b, c, d) {
        return this._s.mediaTypes.get(this._node(a) as Document) ?? '';
      },
    ],
    [
      'quirks',
      function (op, a, b, c, d) {
        // a document made to show an image, a media file or text is in
        // no-quirks mode, as a browser's is (HTML 7.5.5, 7.5.6)
        const doc = this._node(a) as Document;
        return !this._s.mediaTypes.has(doc) && isQuirksDocument(doc);
      },
    ],
    [
      'characterSet',
      function (op, a, b, c, d) {
        return this._encodingOf(
          a ? (this._node(a) as Document) : this.document,
        );
      },
    ],
    [
      'encodingLabel',
      function (op, a, b, c, d) {
        return encodingOf(text(a)) ?? '';
      },
    ],
    [
      'urlPattern',
      function (op, a, b, c, d) {
        return this._urlPattern(text(a), text(b));
      },
    ],
    [
      'textDecode',
      function (op, a, b, c, d) {
        return this._textDecode(Number(a), text(b), text(c), Number(d));
      },
    ],
    [
      'decodeResponse',
      function (op, a, b, c, d) {
        // by the charset it was handed, else what the bytes say of their
        // own where `c` asks: an XML declaration's, or a `<meta>`'s in the
        // first kilobyte (XHR 3.6.9), else UTF-8; marked, as `_textDecode`'s
        // is
        const bytes = new Uint8Array(Buffer.from(text(a), 'base64'));
        const sniffed =
          text(c) === 'xml'
            ? xmlEncoding(bytes)
            : text(c) === 'html'
              ? metaEncoding(bytes)
              : null;
        const label = text(b) || sniffed;
        // the encoding it is in on a line of its own, for a document
        // response to be in it
        const name = (label && encodingOf(label)) || 'UTF-8';
        return `=${name}\n${decodeInEncoding(bytes, label)}`;
      },
    ],
    [
      'formEncoding',
      function (op, a, b, c, d) {
        return formEncoding(this._element(a), this._encodingOf(this.document));
      },
    ],
    [
      'formQuery',
      function (op, a, b, c, d) {
        return urlencoded(JSON.parse(text(a)) as [string, string][], text(b));
      },
    ],
    [
      'url',
      function (op, a, b, c, d) {
        return urlJson(text(a), text(b));
      },
    ],
    [
      'setUrl',
      function (op, a, b, c, d) {
        try {
          const url = new URL(text(a));
          (url as unknown as Record<string, string>)[text(b)] = text(c);
          return urlJson(url.href, '');
        } catch {
          return '';
        }
      },
    ],
    [
      'navigate',
      function (op, a, b, c, d) {
        this._seams.navigate(
          text(a),
          b ? 'replace' : 'here',
          null,
          undefined,
          this.navigationSource(text(a)),
        );
        return null;
      },
    ],
    // this frame sends the window it is in somewhere, which it has no
    // address of and may not read: a frame of another origin only behind a
    // gesture, as Chromium keeps a frame from taking a page away, and a
    // sandboxed one as its flags say (HTML 7.4.2.3)
    // the document a frame of this realm's is in sent elsewhere, where it
    // is a frame's of the parent realm with no realm of its own: the
    // parent window's `location` (HTML 7.2.3.4). A frame's sandbox lets
    // it navigate no ancestor but the top (7.4.2.3, "allowed by
    // sandboxing to navigate"), and a `javascript:` URL goes nowhere up
    [
      'navigateParent',
      function (op, a, b, c, d) {
        const to = this._resolve(text(a));
        const parent = this.frameParent;
        if (!parent || /^javascript:/i.test(to)) return null;
        const frame = parent._frameOf.get(this.document);
        const around = frame && parent._frameOf.get(parent._ownerOf(frame));
        if (!around) return null;
        if (this.sandbox & SB_NAVIGATION) {
          throw new DomError(
            'SecurityError',
            `Blocked a frame from navigating its parent to '${to}'.`,
          );
        }
        parent.navigateFrameFrom(around, to, null);
        return null;
      },
    ],
    [
      'navigateTop',
      function (op, a, b, c, d) {
        const to = this._resolve(text(a));
        const parent = this.frameParent;
        if (!parent || parent.frameParent || /^javascript:/i.test(to)) {
          return null;
        }
        const gesture = this.entries?.call('__windowActivation', null) === true;
        if (!this.mayNavigateTop(gesture) || (!this.sandbox && !gesture)) {
          throw new DomError(
            'SecurityError',
            `Blocked a frame from navigating the top window to '${to}'.`,
          );
        }
        this.windows?.initiates(0);
        parent._seams.navigate(to, 'here', null, undefined, {
          origin: this._origin(),
          user: gesture,
        });
        return null;
      },
    ],
    // `window.open` and what it reads (`./windows.ts`, `./popups.ts`)
    [
      'windowFeatures',
      function (op, a, b, c, d) {
        return JSON.stringify(parseWindowFeatures(text(a)));
      },
    ],
    [
      'windowBase',
      function (op, a, b, c, d) {
        return this._addressBase();
      },
    ],
    [
      'windowPopups',
      function (op, a, b, c, d) {
        if (this.sandbox & SB_POPUPS) return 'sandboxed';
        return !this._seams.popups
          ? 'none'
          : this._seams.popups.unblocked
            ? 'any'
            : 'gesture';
      },
    ],
    [
      'windowBlocked',
      function (op, a, b, c, d) {
        this._seams.popups?.blocked?.(text(a));
        return null;
      },
    ],
    [
      'windowOpen',
      function (op, a, b, c, d) {
        if (this.sandbox & SB_POPUPS) return 0;
        const ask = JSON.parse(text(a)) as PopupAsk;
        const id = this.windows?.open(ask) ?? 0;
        // a document Picture-in-Picture window's document is in its
        // opener's mode (Document Picture-in-Picture, 2.1, step 13)
        if (id && ask.features.pictureInPicture) {
          for (const slot of this._s.windows?.slots ?? []) {
            const doc = slot.id === id ? slot.runner?.host.document : null;
            if (doc) setQuirksDocument(doc, isQuirksDocument(this.document));
          }
        }
        return id;
      },
    ],
    [
      'windowTab',
      function (op, a, b, c, d) {
        this._openTab(
          text(a),
          text(c),
          !!b,
          typeof d === 'boolean' ? d : undefined,
        );
        return null;
      },
    ],
    [
      'windowFind',
      function (op, a, b, c, d) {
        return this.windows?.find(text(a)) ?? 0;
      },
    ],
    [
      'windowInitiates',
      function (op, a, b, c, d) {
        this.windows?.initiates(Number(a));
        return null;
      },
    ],
    [
      'windowClose',
      function (op, a, b, c, d) {
        this.windows?.close(Number(a));
        return null;
      },
    ],
    [
      'windowFocus',
      function (op, a, b, c, d) {
        this.windows?.focus(Number(a));
        if (!Number(a)) this.focusWindowOf(this.document);
        return null;
      },
    ],
    // a frame's window's `focus()`, of a frame of this realm's document
    // that is no window of this realm's own
    [
      'focusDocument',
      function (op, a, b, c, d) {
        const doc = this._s.frames.get(this._element(a));
        if (doc) this.focusWindowOf(doc);
        return null;
      },
    ],
    [
      'windowResizeTo',
      function (op, a, b, c, d) {
        // a script's `resizeTo` in this window: a popup's host updates the
        // window it shows; a top-level tab has no popup and keeps the size
        // the realm already set (`windowSize`)
        this._seams.popup?.resizeTo(Number(a) || 0, Number(b) || 0);
        return null;
      },
    ],
    [
      'windowNavigate',
      function (op, a, b, c, d) {
        // nothing runs a script in another window's document here, and HTML
        // has it do nothing for another origin's
        if (!/^javascript:/i.test(text(b))) {
          this.windows?.navigate(Number(a), this._resolve(text(b)), !!c);
        }
        return null;
      },
    ],
    [
      'windowName',
      function (op, a, b, c, d) {
        this.windows?.named(text(a));
        return null;
      },
    ],
    [
      'windowDisown',
      function (op, a, b, c, d) {
        this.windows?.disown();
        return null;
      },
    ],
    [
      'windowReached',
      function (op, a, b, c, d) {
        this.windows?.reached(Number(a));
        return null;
      },
    ],
    [
      'windowOpener',
      function (op, a, b, c, d) {
        return this.windows?.openerOf(Number(a)) ?? 0;
      },
    ],
    [
      'topOpener',
      function (op, a, b, c, d) {
        return this.windows?.topOpener() ?? 0;
      },
    ],
    [
      'windowLength',
      function (op, a, b, c, d) {
        return this.windows?.lengthOf(Number(a)) ?? 0;
      },
    ],
    [
      'windowFollow',
      function (op, a, b, c, d) {
        if (this.sandbox & SB_POPUPS) return true;
        const { noopener, noreferrer } = linkOpener(text(b), text(c));
        const made = this.windows?.follow(
          text(a),
          text(b),
          noopener,
          noreferrer,
          null,
        );
        return made ?? false;
      },
    ],
    // what a page writes into the `about:blank` a window opened with: read
    // back as it is written, and the scripts in it run at the end
    [
      'writeWindow',
      function (op, a, b, c, d) {
        const markup = text(a);
        this.windows?.wrote();
        if (!b) this._fill(this.document, markup);
        else if (/<script/i.test(markup)) {
          this._replaceAll(this.document, this._htmlTree(markup, true));
        }
        return null;
      },
    ],
    [
      'documentOrigin',
      function (op, a, b, c, d) {
        return this._origin();
      },
    ],
    // the origin of a document of this realm's a frame shows, which its
    // window's `origin` reads: its own, or for an `about:blank` the one it
    // has of what made it (`_originOfDocument`)
    [
      'originOfDocument',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        return doc instanceof Document ? this._originOfDocument(doc) : 'null';
      },
    ],
    // the frames of the document this one's frame is in, which a parent of
    // another origin's still answers by index (HTML 7.2.3.3): how many,
    // and the one at an index — -1 for this document's own frame, else its
    // number there, which a message to it is addressed by (`realmAt`)
    [
      'parentFrames',
      function (op, a, b, c, d) {
        return this._parentFrames().length;
      },
    ],
    // and of the document at the top of them, which a frame reaches past a
    // parent of another origin's (`__linkTop`)
    [
      'topFrames',
      function (op, a, b, c, d) {
        let top: DomHost = this;
        while (top.frameParent) top = top.frameParent;
        return top === this ? 0 : top.frames().length;
      },
    ],
    // a frame beside this one's sent elsewhere, as the parent sends it,
    // but by no sandbox, which navigates no navigable but its own and
    // those in it (HTML 7.6.5, the sandboxed navigation flag)
    [
      'siblingNavigate',
      function (op, a, b, c, d) {
        const parent = this.frameParent;
        const frame = parent?._nodes.get(Number(a));
        if (
          parent &&
          frame instanceof Element &&
          !(this.sandbox & SB_NAVIGATION) &&
          !/^javascript:/i.test(text(b))
        ) {
          parent.navigateFrameFrom(frame, this._resolve(text(b)), null);
        }
        return null;
      },
    ],
    [
      'parentFrame',
      function (op, a, b, c, d) {
        const at = this._parentFrames()[Number(a)];
        if (!at || !this.frameParent) return 0;
        return at === this._frameOf.get(this.document)
          ? -1
          : this.frameParent.idOf(at);
      },
    ],
    // a navigation planned as a task, before which the document's `load`
    // may not be told (`ScriptRunner`'s load delay)
    [
      'loadDelayed',
      function (op, a, b, c, d) {
        this.onLoadDelayed?.(a === true);
        return null;
      },
    ],
    // this document's realm pushed an entry, and it is a frame's: a step
    // of the history above it (`frameStepped`)
    [
      'frameStepped',
      function (op, a, b, c, d) {
        const frame = this._frameOf.get(this.document);
        const kind = text(a);
        if (frame && this.frameParent) {
          this.frameParent.frameStepped(
            frame,
            kind === 'away' || kind === 'replace' ? kind : 'state',
            text(b),
          );
        }
        return null;
      },
    ],
    // which agent cluster this document is in, and whether by its origin
    // (HTML 7.1.2.2): what a `WebAssembly.Module` or a track a message
    // carries is held to, and what `originAgentCluster` reads
    [
      'agentCluster',
      function (op, a, b, c, d) {
        return this._cluster.key;
      },
    ],
    [
      'originAgentCluster',
      function (op, a, b, c, d) {
        return this._cluster.originKeyed;
      },
    ],
    // and its cross-origin isolation mode (HTML 7.1.2.1), which decides
    // whether the realm has the `SharedArrayBuffer` constructor
    [
      'isolationMode',
      function (op, a, b, c, d) {
        return this._isolationMode();
      },
    ],
    [
      'opaqueKey',
      function (op, a, b, c, d) {
        return this.opaqueKey;
      },
    ],
    [
      'originSite',
      function (op, a, b, c, d) {
        return originSite(text(a));
      },
    ],
    // whether the document is a top-level traversable's, which only a
    // traversal there can be canceled in (HTML 7.2.6.10)
    [
      'topLevel',
      function (op, a, b, c, d) {
        return this.frameParent === null;
      },
    ],
    [
      'opaqueSrcdoc',
      function (op, a, b, c, d) {
        const frame = this._frameOf.get(this.document);
        return (
          !!frame &&
          this._frameAt.get(frame) === 'about:srcdoc' &&
          !!(this.sandbox & SB_ORIGIN)
        );
      },
    ],
    // a frame's document reads what its request was referred from (HTML,
    // `document.referrer`), a frame's realm its own document's, and the
    // page its own (`DomShared.referrers`)
    [
      'referrer',
      function (op, a, b, c, d) {
        const doc = a ? this._node(a) : this.document;
        if (doc === this.document && this.referrer) return this.referrer;
        return doc instanceof Document
          ? (this._s.referrers.get(doc) ?? '')
          : '';
      },
    ],
    // any sandbox, whatever its tokens: none lifts `document.domain`'s flag
    // (HTML 7.1.?, "sandboxed document.domain browsing context flag")
    [
      'sandboxed',
      function (op, a, b, c, d) {
        return this.sandbox !== 0;
      },
    ],
    // whether a document's sandbox takes its scripts away, which disables
    // scripting for what is in it (HTML 8.1.3, "scripting is disabled")
    [
      'scriptsSandboxed',
      function (op, a, b, c, d) {
        const doc = this._node(a);
        return (
          doc instanceof Document &&
          ((this._s.sandboxes.get(doc) ?? 0) & SB_SCRIPTS) !== 0
        );
      },
    ],
    [
      'frameNamed',
      function (op, a, b, c, d) {
        const frame = navigableFor(this.document, text(a));
        return typeof frame === 'string' ? 0 : this.idOf(frame);
      },
    ],
    [
      'handOver',
      function (op, a, b, c, d) {
        this._s.handed = { node: this._node(a), host: this };
        return null;
      },
    ],
    [
      'takeNode',
      function (op, a, b, c, d) {
        const handed = this._s.handed;
        this._s.handed = null;
        if (!handed) return 0;
        // of one origin-domain, as two realms are handed each other's
        // globals (`sameOriginDomainWith`)
        if (handed.host !== this && !this.sameOriginDomainWith(handed.host)) {
          throw new DomError(
            'SecurityError',
            "A node of another origin's is none of this document's.",
          );
        }
        return this.idOf(handed.node);
      },
    ],
    // what crosses to a realm of another origin, which this one holds
    // nothing of (`ScriptEngine.link`)
    [
      'realmPost',
      function (op, a, b, c, d) {
        this.windows?.post(Number(a), text(b), text(c));
        return null;
      },
    ],
    [
      'realmWire',
      function (op, a, b, c, d) {
        this.windows?.wire(Number(a), text(b));
        return null;
      },
    ],
    // `window.open`, to where its name says (`navigableFor`): a frame of
    // the page's, the page's own tab, or a new one
    [
      'open',
      function (op, a, b, c, d) {
        const to = navigableFor(this.document, text(b));
        if (to === 'here') {
          this._seams.navigate(
            text(a),
            'here',
            null,
            undefined,
            this.navigationSource(text(a)),
          );
        } else if (to === 'tab') this._openTab(text(a), text(b), false);
        else this.navigateFrameFrom(to, text(a), null);
        return null;
      },
    ],
    [
      'reload',
      function (op, a, b, c, d) {
        this._seams.reload();
        return null;
      },
    ],
    [
      'promptToUnload',
      function (op, a, b, c, d) {
        return this._seams.promptToUnload?.() !== false;
      },
    ],
    // the host's session across documents, where it keeps one: what the
    // page reads as it starts, what its own navigations make of it, and
    // the navigation to another document it starts (`./session.ts`)
    [
      'session',
      function (op, a, b, c, d) {
        return this.arrival ? JSON.stringify(sessionView(this.arrival)) : null;
      },
    ],
    [
      'sessionWrite',
      function (op, a, b, c, d) {
        if (!this.arrival) return null;
        const written = JSON.parse(text(a)) as {
          entries?: unknown;
          index?: unknown;
        } | null;
        if (!written || !Array.isArray(written.entries)) return null;
        writeSession(
          this.arrival,
          written.entries.filter(
            (e): e is SessionRecord & { mine: boolean } =>
              !!e && typeof e === 'object',
          ),
          Number(written.index) || 0,
        );
        return null;
      },
    ],
    // a cross-document view transition's old state captured, its
    // snapshot containing block's size, for the document shown in its
    // place — or '' for none — and what this one is handed of the one
    // before it (CSS View Transitions 2, "inbound view transition params")
    // The pictures go with it: the view of the document that goes hands
    // them out, and the view of the one shown in its place takes them.
    [
      'vtOutbound',
      function (op, a, b, c, d) {
        const size = typeof a === 'string' && a ? a : null;
        const handle = this._handle as Partial<HandleInternals> | null;
        const token = size ? (handle?.transitionOutbound?.() ?? null) : null;
        // a frame's by its element, which the document shown in the frame
        // in its place is in: each document a frame shows has a session
        // of its own, which the next does not share
        if (this.ownFrame) {
          if (size && !this.originless) {
            this.shared.frameTransitions.set(this.ownFrame, {
              origin: this.origin,
              size,
              token,
              at: Date.now(),
            });
          } else this.shared.frameTransitions.delete(this.ownFrame);
        } else if (this.arrival) outboundParams(this.arrival, size, token);
        return null;
      },
    ],
    [
      'vtInbound',
      function (op, a, b, c, d) {
        let taken: { size: string; token: number | null } | null = null;
        if (this.ownFrame) {
          // of the frame's own document before it, and of this one's origin,
          // which a frame's document carries no activation to say
          const kept = this.shared.frameTransitions.get(this.ownFrame);
          this.shared.frameTransitions.delete(this.ownFrame);
          if (
            kept &&
            kept.origin === this.origin &&
            !this.originless &&
            Date.now() - kept.at <= FRAME_INBOUND_MS
          ) {
            taken = kept;
          }
        } else if (this.arrival) taken = inboundParams(this.arrival);
        if (!taken) return null;
        const handle = this._handle as Partial<HandleInternals> | null;
        if (taken.token !== null) handle?.transitionInbound?.(taken.token);
        // marked where it is a frame's, whose activation has no entry it
        // came from to say it was of this origin
        return this.ownFrame ? `frame:${taken.size}` : taken.size;
      },
    ],
    [
      'sessionPlan',
      function (op, a, b, c, d) {
        if (!this.arrival) return null;
        const plan = JSON.parse(text(a)) as Record<string, unknown> | null;
        const type = plan?.type;
        if (
          type !== 'push' &&
          type !== 'replace' &&
          type !== 'reload' &&
          type !== 'traverse'
        ) {
          return null;
        }
        planSession(this.arrival, {
          type,
          key: typeof plan?.key === 'string' ? plan.key : undefined,
          navState:
            typeof plan?.navState === 'string' ? plan.navState : undefined,
          textDirective: this._sendTextDirective(),
          ...((type === 'push' || type === 'replace') && {
            initiator: this._navigationInitiator(),
          }),
        });
        return null;
      },
    ],
    [
      'go',
      function (op, a, b, c, d) {
        this._seams.go(Number(a) || 0);
        return null;
      },
    ],
    [
      'storage',
      function (op, a, b, c, d) {
        return this._storage(text(a), text(b), text(c), text(d));
      },
    ],
    [
      'cookie',
      function (op, a, b, c, d) {
        return this._cookie(text(a), text(b), text(c));
      },
    ],
    [
      'idb',
      function (op, a, b, c, d) {
        return this._idb(text(a), text(b), text(c), text(d));
      },
    ],
    [
      'opfs',
      function (op, a, b, c, d) {
        return this._opfs(text(a), text(b), text(c), text(d));
      },
    ],
    [
      'ownerBlob',
      function (op, a, b, c, d) {
        const blob = this._seams.ownerBlob?.(text(a)) ?? null;
        return blob ? `${blob.type}\u0000${blob.base64}` : null;
      },
    ],
    [
      'cacheUsage',
      function (op, a, b, c, d) {
        return this._cacheUsage();
      },
    ],
    [
      'timer',
      function (op, a, b, c, d) {
        const id = Number(a);
        const repeat = !!c;
        const urgent = !!d && !repeat;
        // what the page's realm clamped already, by the timer's nesting
        // level (HTML 8.6), and an interval's repeats past five levels
        const ms = Math.max(0, Number(b) || 0);
        let repeats = 0;
        const fire = () => {
          // an interval is armed again as it fires, from before its
          // callback runs, as Node arms one
          if (repeat) {
            repeats += 1;
            this._arm(id, fire, repeats >= 5 ? Math.max(4, ms) : ms);
          } else {
            this._timers.delete(id);
            this._due.delete(id);
          }
          this.entries?.call('__timer', [id]);
        };
        this._arm(id, fire, ms, urgent);
        return null;
      },
    ],
    [
      'clearTimer',
      function (op, a, b, c, d) {
        const timer = this._timers.get(Number(a));
        if (timer !== undefined) {
          timerClock.disarm(timer);
          this._timers.delete(Number(a));
        }
        this._due.delete(Number(a));
        this._paused?.delete(Number(a));
        return null;
      },
    ],
    // --- observers
    [
      'observe',
      function (op, a, b, c, d) {
        let observer = this._observers.get(Number(a));
        if (!observer) {
          observer = { on: new Map(), queue: [] };
          this._observers.set(Number(a), observer);
        }
        const raw = JSON.parse(text(c)) as Partial<ObserveOptions>;
        observer.on.set(this._node(b), {
          childList: !!raw.childList,
          attributes: !!raw.attributes,
          characterData: !!raw.characterData,
          subtree: !!raw.subtree,
          attributeOldValue: !!raw.attributeOldValue,
          characterDataOldValue: !!raw.characterDataOldValue,
          attributeFilter: Array.isArray(raw.attributeFilter)
            ? raw.attributeFilter.map(String)
            : null,
        });
        return null;
      },
    ],
    [
      'disconnect',
      function (op, a, b, c, d) {
        this._observers.delete(Number(a));
        return null;
      },
    ],
    [
      'observed',
      function (op, a, b, c, d) {
        // the observers with records, in the order they were made
        return [...this._observers]
          .filter(([, o]) => o.queue.length)
          .map(([id]) => id)
          .join(',');
      },
    ],
    [
      'takeRecords',
      function (op, a, b, c, d) {
        const observer = this._observers.get(Number(a));
        if (!observer?.queue.length) return '[]';
        const queue = observer.queue;
        observer.queue = [];
        const ids = (nodes: readonly AnyNode[]) =>
          nodes.map((n) => this.idOf(n));
        return JSON.stringify(
          queue.map((r) => [
            r.type,
            this.idOf(r.target),
            ids(r.added),
            ids(r.removed),
            this.idOf(r.previous),
            this.idOf(r.next),
            r.attributeName,
            r.oldValue,
          ]),
        );
      },
    ],

    // a page's randomness, `crypto`'s: hex, a primitive
    [
      'random',
      function (op, a, b, c, d) {
        return hex(
          crypto.getRandomValues(
            new Uint8Array(Math.min(65536, Math.max(0, Number(a) || 0))),
          ),
        );
      },
    ],
    // a page's `BroadcastChannel`s, by origin and name
    [
      'bcOpen',
      function (op, a, b, c, d) {
        // an opaque origin talks to itself, whatever else is opaque
        const key = `${this.originless ? this._token : this._origin()} ${text(b)}`;
        const end = { id: Number(a), tell: this._channelTold };
        this._channels.set(Number(a), { key, end });
        // a worker's channels are its page process's (`HostSeams.broadcast`),
        // which keys an opaque one by the worker: every thread's host.ts
        // counts its tokens from h1
        if (this._seams.broadcast) {
          const origin = this.originless ? '' : this._origin();
          this._seams.broadcast('open', end.id, origin, text(b), '');
        } else openChannel(key, end);
        return null;
      },
    ],
    [
      'bcPost',
      function (op, a, b, c, d) {
        const channel = this._channels.get(Number(a));
        if (channel && this._seams.broadcast) {
          this._seams.broadcast('post', channel.end.id, '', '', text(b));
        } else if (channel) {
          postChannel(channel.key, channel.end, text(b), (fn) =>
            setTimeout(fn, 0),
          );
        }
        return null;
      },
    ],
    [
      'bcClose',
      function (op, a, b, c, d) {
        const channel = this._channels.get(Number(a));
        if (channel && this._seams.broadcast) {
          this._seams.broadcast('close', channel.end.id, '', '', '');
        } else if (channel) closeChannel(channel.key, channel.end);
        this._channels.delete(Number(a));
        return null;
      },
    ],
    // a page's `navigator.locks` (`page-channels.ts`)
    [
      'lockRequest',
      function (op, a, b, c, d) {
        this._holdsLocks();
        if (this._seams.locks) {
          return this._seams.locks(
            this._origin(),
            this._lockClient,
            'request',
            Number(a),
            text(b),
            c === true,
            text(d),
          );
        }
        return requestLock(
          this._origin(),
          {
            id: Number(a),
            name: text(b),
            exclusive: c === true,
            client: this._lockClient,
            granted: this._lockGranted,
            stolen: this._lockStolen,
            frozen: () => !!this.entries?.frozen,
            evict: () => this.letGo?.(),
          },
          text(d).includes('i'),
          text(d).includes('s'),
        );
      },
    ],
    [
      'lockRelease',
      function (op, a, b, c, d) {
        if (this.originless) return null;
        if (this._seams.locks) {
          const origin = this._origin();
          this._seams.locks(
            origin,
            this._lockClient,
            'release',
            Number(a),
            '',
            false,
            '',
          );
        } else releaseLock(this._origin(), Number(a), this._lockClient);
        return null;
      },
    ],
    [
      'lockQuery',
      function (op, a, b, c, d) {
        this._holdsLocks();
        if (this._seams.locks) {
          return this._seams.locks(
            this._origin(),
            this._lockClient,
            'query',
            0,
            '',
            false,
            '',
          );
        }
        return queryLocks(this._origin());
      },
    ],
    [
      'lockClient',
      function (op, a, b, c, d) {
        return this._lockClient;
      },
    ],
    // a page's compression streams, on node's zlib
    [
      'zlibNew',
      function (op, a, b, c, d) {
        const id = Number(a);
        const tell = (kind: string, value: unknown): void => {
          if (!this._disposed) this.entries?.call('__zlib', [id, kind, value]);
        };
        this._zlibs.set(
          id,
          new PageZlib(text(b), {
            output: (chunks) => {
              for (const chunk of chunks) tell('data', base64Of(chunk));
            },
            end: (ok) => {
              this._zlibs.delete(id);
              tell('end', ok);
            },
          }),
        );
        return null;
      },
    ],
    [
      'zlibWrite',
      function (op, a, b, c, d) {
        const id = Number(a);
        this._zlibs.get(id)?.write(Buffer.from(text(b), 'base64'), () => {
          if (!this._disposed) {
            this.entries?.call('__zlib', [id, 'written', true]);
          }
        });
        return null;
      },
    ],
    [
      'zlibEnd',
      function (op, a, b, c, d) {
        this._zlibs.get(Number(a))?.end();
        return null;
      },
    ],
    [
      'zlibDrop',
      function (op, a, b, c, d) {
        this._zlibs.get(Number(a))?.dispose();
        this._zlibs.delete(Number(a));
        return null;
      },
    ],
    [
      'uuid',
      function (op, a, b, c, d) {
        return crypto.randomUUID();
      },
    ],
    [
      'secureContext',
      function (op, a, b, c, d) {
        return this._secureContext();
      },
    ],
    // whether a request of this document's to a URL is blocked as mixed
    // content at its first hop, after the document's policies upgrade it,
    // as `_hops` decides it: a beacon says so as it is queued
    [
      'mixedContentBlocked',
      function (op, a, b, c, d) {
        this.cspScan();
        const url = this.csp.upgrades ? this.csp.upgrade(text(a)) : text(a);
        return this.prohibitsMixedContent() && insecureUrl(url);
      },
    ],
    // a file input: which selection it holds, what is in it, a piece of
    // one file's bytes, its picker, and what a script set
    [
      'fileList',
      function (op, a, b, c, d) {
        return this._fileList(this._element(a));
      },
    ],
    [
      'fileChunk',
      function (op, a, b, c, d) {
        return this._fileChunk(Number(a), Number(b));
      },
    ],
    [
      'download',
      function (op, a, b, c, d) {
        if (this.sandbox & SB_DOWNLOADS) return false;
        return (
          this._handle.download?.({
            url: text(a),
            filename: text(b),
            ...(text(c) && { bytes: bytesOf(text(c)) }),
            ...(text(d) && { type: text(d) }),
          }) ?? false
        );
      },
    ],
    [
      'dragOut',
      function (op, a, b, c, d) {
        this._dragOut = text(a);
        return null;
      },
    ],
    [
      'pickFiles',
      function (op, a, b, c, d) {
        this._handle.pickFiles?.(this._element(a));
        return null;
      },
    ],
    [
      'setFiles',
      function (op, a, b, c, d) {
        this._setFiles(this._element(a), text(b));
        return null;
      },
    ],
    [
      'clipboard',
      function (op, a, b, c, d) {
        return this._clipboardOp(text(a), b, text(c));
      },
    ],
    [
      'permission',
      function (op, a, b, c, d) {
        const state = this._permissionState(text(a));
        // what a user refused a frame's storage access is not the page's to
        // see (Storage Access API 4)
        return text(a) === 'storage-access' && state === 'denied'
          ? 'prompt'
          : state;
      },
    ],
    [
      'storageAccess',
      function (op, a, b, c, d) {
        return this._storageAccess(text(a), Number(b), Number(c));
      },
    ],
    [
      'permissionNames',
      function (op, a, b, c, d) {
        return JSON.stringify(PERMISSION_NAMES);
      },
    ],
    [
      'wakeLock',
      function (op, a, b, c, d) {
        return this._wakeLock(text(a), b);
      },
    ],
    // a video's Picture-in-Picture window (`HtmlPictureInPicture`)
    [
      'pip',
      function (op, a, b, c, d) {
        return this._pip(text(a), b, c, d);
      },
    ],
    // what `navigator-apis.ts` asks of the machine (`HtmlDevices`)
    [
      'navigatorApi',
      function (op, a, b, c, d) {
        return this._navigatorApi(text(a), b, c);
      },
    ],
    [
      'permissionAsk',
      function (op, a, b, c, d) {
        this._permissionAsk(Number(a), text(b));
        return null;
      },
    ],
    [
      'notification',
      function (op, a, b, c, d) {
        this._notificationOp(text(a), Number(b), text(c));
        return null;
      },
    ],
    // a page's question of its policies (`csp-page.ts`): whether a string
    // may be compiled, WebAssembly, an `on…` attribute or a `javascript:`
    // URL run, and what the guards are held to
    [
      'csp',
      function (op, a, b, c, d) {
        return this._cspOp(text(a), b, c, d);
      },
    ],
    // whether this document, or a document of this realm's a page names,
    // may use a policy-controlled feature (`_featureAllowed`)
    // a device's sensors (`sensors.ts`): what one is, the watch the realm
    // holds on it, and whether its readings may reach the document now
    [
      'sensor',
      function (op, a, b, c, d) {
        return this._sensor(text(a), b, c, d);
      },
    ],
    // where the device is (`navigator.geolocation`)
    [
      'geolocation',
      function (op, a, b) {
        return this._geolocation(text(a), text(b));
      },
    ],
    // how hard the device is working (`pressure.ts`)
    [
      'pressure',
      function (op, a, b, c, d) {
        return this._pressure(text(a), b, c);
      },
    ],
    [
      'featureAllowed',
      function (op, a, b, c, d) {
        if (b === undefined || b === null) return this._featureAllowed(text(a));
        const doc = this._node(b);
        return doc instanceof Document && this._featureAllowed(text(a), doc);
      },
    ],
    // whether the document's media may not play now: its frame says so
    // where it is hidden, and a frame around it is (`mediaHeldHidden`)
    [
      'mediaHidden',
      function (op, a, b, c, d) {
        return a === true
          ? !this._mediaWhileHidden()
          : !this._mediaWhileHidden() && this._frameHidden();
      },
    ],
    [
      'fullyActive',
      function (op, a, b, c, d) {
        return this._fullyActive();
      },
    ],
    // a close request cancelled spent the user's activation it stood on,
    // in every window of the page (`_spentInPage`)
    [
      'historyConsumed',
      function (op, a, b, c, d) {
        this._spentInPage('__historyConsumed');
        return null;
      },
    ],
    // an API that takes the user's activation spent it, in every window
    // of the page (`_spentInPage`)
    [
      'activationConsumed',
      function (op, a, b, c, d) {
        this._spentInPage('__activationConsumed');
        return null;
      },
    ],
    // a page's WebCodecs codecs (`codecs.ts`): what they code in
    // parallel, told back through `__codec`
    [
      'codec',
      function (op, a, b, c, d) {
        return this._codecs().op(text(a), b, c, d);
      },
    ],
    // a page's `crypto.subtle` (`subtle.ts`): what it asks the runtime,
    // whose errors are told, and what opens a key
    [
      'crypto',
      function (op, a, b, c, d) {
        try {
          return this._subtle().op(text(a), b, c);
        } catch (error) {
          const e = error as Error;
          throw new DomError(e.name, e.message);
        }
      },
    ],
    [
      'fetch',
      function (op, a, b, c, d) {
        this._fetch(Number(a), text(b));
        return null;
      },
    ],
    [
      'ping',
      function (op, a, b, c, d) {
        this._ping(text(a), text(b), text(c));
        return null;
      },
    ],
    [
      'syncRequests',
      function (op, a, b, c, d) {
        return this._seams.fetchSync
          ? 'worker'
          : this._seams.syncNetwork
            ? 'page'
            : '';
      },
    ],
    [
      'fetchSync',
      function (op, a, b, c, d) {
        return this._syncRequest(text(a), Number(b));
      },
    ],
    // a page's WebGPU, where the host has an engine (`gpu.ts`)
    [
      'gpu',
      function (op, a, b, c, d) {
        switch (text(a)) {
          case 'has':
            return this._gpu.has();
          case 'run':
            this._gpu.run(text(b));
            return null;
          case 'ask':
            this._gpu.ask(Number(b), text(c));
            return null;
        }
        return null;
      },
    ],
    // a page's WebGL contexts, where the host has a GL (`gl.ts`)
    [
      'glOpen',
      function (op, a, b, c, d) {
        return this._contexts.open(JSON.parse(text(a)) as HtmlGLOptions);
      },
    ],
    [
      'glRun',
      function (op, a, b, c, d) {
        this._contexts.run(Number(a), text(b));
        return null;
      },
    ],
    [
      'glAsk',
      function (op, a, b, c, d) {
        return this._contexts.ask(Number(a), text(b));
      },
    ],
    [
      'glResize',
      function (op, a, b, c, d) {
        this._contexts.resize(Number(a), Number(b), Number(c));
        return null;
      },
    ],
    [
      'glPresent',
      function (op, a, b, c, d) {
        this._contexts.present(Number(a), this._element(b));
        return null;
      },
    ],
    [
      'glRead',
      function (op, a, b, c, d) {
        return this._contexts.read(Number(a));
      },
    ],
    // a context's frame kept for a canvas to take, rather than read out
    // and sent as text (`frame-store.ts`)
    [
      'glSnapshot',
      function (op, a, b, c, d) {
        return this._contexts.snapshot(Number(a));
      },
    ],
    [
      'glDiscard',
      function (op, a, b, c, d) {
        this._contexts.discard(Number(a), Number(b));
        return null;
      },
    ],
    [
      'glFrame',
      function (op, a, b, c, d) {
        return this._contexts.frameData(Number(a), Number(b));
      },
    ],
    [
      'glBusy',
      function (op, a, b, c, d) {
        return this._seams.frameBusy?.() ? 1 : 0;
      },
    ],
    [
      'glShip',
      function (op, a, b, c, d) {
        this._seams.shipFrame?.(Number(a));
        return null;
      },
    ],
    // a page's `MediaSource` (`mse.ts`), its bytes kept here: a clip of
    // VP9 to be played whole (`clips.ts`), or fragmented MP4 played as
    // it is appended (`feeds.ts`)
    [
      'mseSupports',
      function (op, a, b, c, d) {
        return this._feedsPlay() && feedTakes(text(a));
      },
    ],
    [
      'mseOpen',
      function (op, a, b, c, d) {
        const type = text(a);
        const el = this._element(b);
        const id = this._mseNext;
        if (this._feedsPlay() && feedTakes(type)) {
          this._mseNext += 1;
          this._feeds.open(id, el, text(c), Number(d) || 0);
          this._mse.set(id, { feed: true, id });
          return JSON.stringify({ id, stream: true });
        }
        const clip = this._clips.open(type, el);
        if (!clip) return JSON.stringify({ id: 0 });
        this._mseNext += 1;
        this._mse.set(id, { feed: false, id: clip });
        return JSON.stringify({ id });
      },
    ],
    [
      'mseAppend',
      function (op, a, b, c, d) {
        const held = this._mse.get(Number(a));
        const bytes = Buffer.from(text(b), 'base64');
        if (!held) return JSON.stringify({ failed: true, ranges: [] });
        if (!held.feed) {
          return JSON.stringify(this._clips.append(held.id, bytes));
        }
        const asked = JSON.parse(text(c) || '{}') as Partial<AppendParams>;
        return JSON.stringify(
          this._feeds.append(held.id, bytes, {
            offset: Number(asked.offset) || 0,
            mode: asked.mode === 'sequence' ? 'sequence' : 'segments',
            windowStart: Number(asked.windowStart) || 0,
            windowEnd:
              asked.windowEnd === null || asked.windowEnd === undefined
                ? Infinity
                : Number(asked.windowEnd),
            time: Number(asked.time) || 0,
          }),
        );
      },
    ],
    [
      'mseRemove',
      function (op, a, b, c, d) {
        const held = this._mse.get(Number(a));
        if (!held) return JSON.stringify({ ranges: [] });
        return JSON.stringify(
          held.feed
            ? this._feeds.remove(held.id, Number(b), Number(c))
            : this._clips.remove(held.id, Number(b), Number(c)),
        );
      },
    ],
    [
      'mseAbort',
      function (op, a, b, c, d) {
        const held = this._mse.get(Number(a));
        if (held?.feed) this._feeds.reset(held.id);
        return null;
      },
    ],
    [
      'mseChangeType',
      function (op, a, b, c, d) {
        // a feed takes another type it takes, as a reset of its parser
        const held = this._mse.get(Number(a));
        if (!held?.feed || !this._feedsPlay() || !feedTakes(text(b))) {
          return false;
        }
        this._feeds.reset(held.id);
        return true;
      },
    ],
    [
      'mseEnd',
      function (op, a, b, c, d) {
        const held = this._mse.get(Number(a));
        if (held?.feed) this._feeds.end(held.id);
        else if (held) this._clips.end(held.id);
        return null;
      },
    ],
    [
      'mseClose',
      function (op, a, b, c, d) {
        const held = this._mse.get(Number(a));
        this._mse.delete(Number(a));
        if (held?.feed) this._feeds.close(held.id);
        else if (held) this._clips.close(held.id);
        return null;
      },
    ],
    [
      'mediaFetch',
      function (op, a, b, c, d) {
        this._mediaFetch(this._element(a), Number(b), text(c));
        return null;
      },
    ],
    [
      'mediaDelay',
      function (op, a, b, c, d) {
        this._mediaDelay(this._element(a), b === true);
        return null;
      },
    ],
    [
      'mediaAbort',
      function (op, a, b, c, d) {
        const el = this._element(a);
        this._mediaFetches.get(el)?.abort();
        this._mediaFetches.delete(el);
        return null;
      },
    ],
    [
      'abortFetch',
      function (op, a, b, c, d) {
        this._fetchClocks.delete(Number(a));
        this._fetches.get(Number(a))?.abort();
        this._fetches.delete(Number(a));
        void this._bodies.get(Number(a))?.return?.();
        this._bodies.delete(Number(a));
        return null;
      },
    ],
  ]);

  /** Put a node, or what a fragment holds, into `parent` before `before`
   *  (DOM 4.2.3, "pre-insert"): never into itself or what it holds. */
  private _insert(
    parent: ParentNode,
    node: AnyNode,
    before: AnyNode | null,
  ): void {
    this._validInsert(parent, node, before, false);
    if (before === node) return;
    const moving = this._isFragment(node)
      ? (node as Document).children.slice()
      : [node as ChildNode];
    this._put(parent, moving, before as ChildNode | null);
  }

  /** `child` replaced by `node` (DOM 4.2.3, "replace"). */
  private _replace(parent: ParentNode, node: AnyNode, child: AnyNode): void {
    this._validInsert(parent, node, child, true);
    let reference = child.next;
    if (reference === node) reference = node.next;
    const moving = this._isFragment(node)
      ? (node as Document).children.slice()
      : [node as ChildNode];
    // the node out of where it was, a record of its own, and then the
    // child out and the node in as one (DOM 4.2.3, "replace")
    this._takeOut(moving);
    const removed: ChildNode[] = [];
    const previous =
      child.parent === parent
        ? child.prev
        : reference
          ? reference.prev
          : (parent.children.at(-1) ?? null);
    this._quietly(() => {
      if (child.parent === parent) {
        removed.push(child as ChildNode);
        this._take(child as ChildNode);
      }
      this._put(parent, moving, reference);
    });
    this._record(parent, moving, removed, previous, reference);
  }

  /**
   * Whether `node` may go into `parent` before `child`, or in its place
   * (DOM 4.2.3, "ensure pre-insert validity" and "replace", steps 1–6):
   * never into itself, and into a document only what a document holds —
   * one element, one doctype before it, no text.
   */
  private _validInsert(
    parent: ParentNode,
    node: AnyNode,
    child: AnyNode | null,
    replacing: boolean,
  ): void {
    // only a document, a fragment or an element holds anything (step 1)
    if (
      !(parent instanceof Element) &&
      !this._isDocument(parent) &&
      !this._isFragment(parent) &&
      !(parent instanceof ShadowRoot)
    ) {
      throw hierarchy('That node cannot have children.');
    }
    // a host-including inclusive ancestor, through a shadow root's host
    // and a template content's template (DOM 4.2.3): its children's parent
    // is the content, which has none, and read so a page put a template's
    // ancestor in its content, a tree every walk down went round for good
    for (
      let at: AnyNode | null = parent;
      at;
      at =
        at instanceof ShadowRoot
          ? at.host
          : (at.parent ?? CONTENT_HOSTS.get(at) ?? null)
    ) {
      if (at === node) {
        throw hierarchy('The new child element contains the parent.');
      }
    }
    if (child && child.parent !== parent) {
      throw new DomError(
        'NotFoundError',
        replacing
          ? 'The node to be replaced is not a child of this node.'
          : 'The node before which the new node is to be inserted is not a child of this node.',
      );
    }
    if (this._isDocument(node)) throw hierarchy('A document cannot be moved.');
    const fragment = this._isFragment(node);
    const doctype = isDoctype(node);
    if (
      !fragment &&
      !doctype &&
      !(node instanceof Element) &&
      !(node instanceof Text) &&
      !(node instanceof Comment) &&
      !(node instanceof ProcessingInstruction)
    ) {
      throw hierarchy('That node cannot be inserted.');
    }
    const intoDocument = this._isDocument(parent);
    if (node instanceof Text && intoDocument) {
      throw hierarchy('A document cannot hold text.');
    }
    if (doctype && !intoDocument) {
      throw hierarchy('Only a document holds a doctype.');
    }
    if (!intoDocument) return;
    const kids = parent.children;
    const at = child ? kids.indexOf(child as ChildNode) : kids.length;
    const others = replacing ? kids.filter((k) => k !== child) : kids;
    const hasElement = others.some((k) => k instanceof Element);
    // a doctype at the child or after it, where a new element would go
    // before it: a replaced child's place is its own
    const doctypeAfter = kids
      .slice(replacing ? at + 1 : at)
      .some((k) => isDoctype(k));
    const refused = (): never => {
      throw hierarchy('A document holds one element, after its doctype.');
    };
    if (fragment) {
      const held = (node as Document).children;
      const elements = held.filter((k) => k instanceof Element).length;
      if (elements > 1 || held.some((k) => k instanceof Text)) refused();
      if (elements === 1 && (hasElement || doctypeAfter)) refused();
    } else if (node instanceof Element) {
      if (hasElement || doctypeAfter) refused();
    } else if (doctype) {
      const elementBefore = kids
        .slice(0, at)
        .some((k) => k instanceof Element && k !== child);
      if (others.some((k) => isDoctype(k)) || elementBefore) refused();
      if (!child && hasElement) refused();
    }
  }

  // --- what changed -----------------------------------------------------------
  //
  // Every change the ops make goes through these, as one record each: told
  // `<Html>` at the next `flush`, which restyles what it reaches
  // (`refresh(changes)`), and queued for the observers that watch it, as
  // DOM 4.3.2's "queue a mutation record" has them.

  /** How many times each `<style>`'s children have changed, which its
   *  sheet is made again at (`styleBlock`). */
  private readonly _styleBlocks = new WeakMap<Element, number>();

  /**
   * A `<style>`'s children changed — a child put in or taken out, a text's or
   * a comment's data — which updates its style block (HTML 4.2.6, the style
   * element's children changed steps): its old sheet is let go of, and the
   * page's next read of `sheet` is another object, whatever the text came to.
   */
  private _styleBlockChanged(parent: AnyNode | null): void {
    if (
      !(parent instanceof Element) ||
      tagOf(parent) !== 'style' ||
      !isStyleOrScript(parent)
    ) {
      return;
    }
    this._styleBlocks.set(parent, (this._styleBlocks.get(parent) ?? 0) + 1);
  }

  /** An attribute's or a text's change, recorded. */
  private _changed(
    target: AnyNode,
    type: 'attributes' | 'characterData',
    name: string | null,
    oldValue: string | null,
  ): void {
    if (type === 'characterData') this._styleBlockChanged(target.parent);
    if (type === 'attributes') {
      // and as the attribute is set on one in the document
      if (
        name === 'style' &&
        target instanceof Element &&
        target.attribs.style !== undefined &&
        this.csp.policies.length &&
        this._inDocument(target)
      ) {
        this._styleAllowed(target, target.attribs.style, 'style attribute');
      }
      // a `<meta name="referrer">` changed says the policy again
      if (
        (name === 'content' || name === 'name') &&
        target instanceof Element &&
        target.name === 'meta' &&
        shadowIncludingRoot(target) instanceof Document
      ) {
        this._noteReferrer(target, true);
      }
      // a `nonce` set is the element's nonce (HTML 2.6.3)
      if (name === 'nonce' && target instanceof Element) {
        this._nonceSlot.set(target, target.attribs.nonce ?? '');
      }
      // an `on…` attribute is judged as it is set (HTML 8.1.8.1, the event
      // handler content attributes' change steps)
      if (
        name &&
        name.length > 2 &&
        name.charCodeAt(0) === 111 &&
        name.charCodeAt(1) === 110 &&
        this.csp.policies.length &&
        target instanceof Element &&
        target.attribs[name] !== undefined
      ) {
        this._handlerAllowed(target, name, target.attribs[name]);
      }
      this._tell(target, {
        type,
        target: target as Element,
        attributeName: name!,
        oldValue,
      });
      if (target instanceof Element)
        this._renderBlocking.changed(target, name!);
      // a frame's `name` set is its navigable's name (HTML 4.8.5)
      if (
        name === 'name' &&
        target instanceof Element &&
        (target.name === 'iframe' || target.name === 'frame')
      ) {
        this._s.frameNames.set(target, target.attribs.name ?? '');
      }
      if (
        target instanceof Element &&
        target.name === 'details' &&
        (name === 'open' || name === 'name') &&
        namespaceOf(target) === XHTML_NS
      ) {
        this._detailsChanged(target, name, oldValue);
      }
      // a dialog shown, modal or not, hides a control's picker (HTML
      // 4.11.4.1, "hide all popovers until" the document)
      if (
        name === 'open' &&
        oldValue === null &&
        target instanceof Element &&
        target.name === 'dialog' &&
        target.attribs.open !== undefined &&
        namespaceOf(target) === XHTML_NS
      ) {
        this._hidePickers(target);
      }
      // a radio button's group changed under it (HTML 4.10.5.1.18): its
      // name, its form owner or its type, which made it a radio. Checked
      // still, it unchecks the others of the group it is in now
      if (
        (name === 'type' || name === 'name' || name === 'form') &&
        target instanceof Element &&
        target.name === 'input' &&
        namespaceOf(target) === XHTML_NS
      ) {
        this._radioRegrouped(target);
      }
      // what resets a select's selectedness (HTML 4.10.7, 4.10.10): its
      // `size` or `multiple`, an option's or a group's `disabled`. Where
      // that moved which option is selected, its selectedcontent elements
      // show the one that is
      if (
        anyNoneSelected() &&
        target instanceof Element &&
        (((name === 'size' || name === 'multiple') &&
          target.name === 'select') ||
          (name === 'disabled' &&
            (target.name === 'option' || target.name === 'optgroup')))
      ) {
        const select = target.name === 'select' ? target : selectOf(target);
        if (select && selectednessSettles(select)) {
          this._handle.showSelection?.(select);
        }
      }
      if (
        anySelectedContent() &&
        target instanceof Element &&
        (((name === 'size' || name === 'multiple') &&
          target.name === 'select') ||
          (name === 'disabled' &&
            (target.name === 'option' || target.name === 'optgroup')))
      ) {
        const select = target.name === 'select' ? target : selectOf(target);
        if (select && selectionMoved(select)) this._selectedUpdate(select);
      }
      if (
        isImage(target) &&
        (IMAGE_ATTRIBUTES.has(name!) ||
          // an SVG `<image>`'s source is its `href`, or its `xlink:href`
          ((name === 'href' || name === 'xlink:href') && isSvgImage(target)) ||
          // an `<input>` that comes to be an image button asks for its image
          (name === 'type' && target.name === 'input')) &&
        imageStateMoved(name!, oldValue, target.attribs[name!] ?? null)
      ) {
        this._imageDrawn(target)?.askImage?.(target);
        this._imageUpdateOwed(target);
      }
      // a `<source>` before an `<img>` in a `<picture>` says which image it
      // shows, so its attributes are the `<img>`'s relevant mutations too
      // (HTML 4.8.4.3.8), connected or not
      if (target instanceof Element && SOURCE_ATTRIBUTES.has(name!)) {
        const img = pictureImageAfter(target);
        if (img) {
          this._imageDrawn(img)?.askImage?.(img);
          this._imageUpdateOwed(img);
        }
      }
      // a script given a `src` it did not have, connected and not started,
      // is prepared (HTML 4.12.1, "has a src attribute set where
      // previously the element had no such attribute")
      if (
        oldValue === null &&
        target instanceof Element &&
        target.name === 'script' &&
        (namespaceOf(target) === SVG_NS
          ? name === 'href' || name === 'xlink:href'
          : name === 'src') &&
        target.attribs[name!] !== undefined &&
        this._forceAsync.has(target)
      ) {
        this._prepareScript(target);
      }
      if (this._custom && this._customCandidate(target)) {
        this._custom.log.push([
          't',
          this.idOf(target),
          name,
          oldValue,
          target.attribs[name!] ?? null,
        ]);
      }
    } else {
      this._tell(target, { type, target });
      if (target.parent) this._sheetText(target.parent);
    }
    if (this._observers.size) {
      this._queue(target, {
        type,
        target,
        added: [],
        removed: [],
        previous: null,
        next: null,
        attributeName: name,
        oldValue,
      });
    }
  }

  /** Shut a control's picker in the view that draws `el`'s document. */
  private _hidePickers(el: Element): void {
    const view = this._drawing(el) as
      (HtmlHandle & { hidePickers?(): void }) | null;
    view?.hidePickers?.();
  }

  /** The `toggle` each details owes, by the state it started from: one a
   *  task, however many changes came before it ran. */
  private _detailsToggles = new Map<Element, 'open' | 'closed'>();

  /**
   * HTML 4.11.1, the details element's attribute changed steps: a details
   * opened or closed tells `toggle` in a task, the state it went from and
   * the state it has, and one opened closes the others of its name group
   * ("ensure details exclusivity by closing other elements"); one given a
   * name closes itself where another of the group is open.
   */
  private _detailsChanged(
    el: Element,
    name: string,
    oldValue: string | null,
  ): void {
    const open = el.attribs.open !== undefined;
    if (name === 'name') {
      if (open && this._openInGroup(el).length) this._closeDetails(el);
      return;
    }
    if ((oldValue !== null) === open) return;
    this._detailsToggle(el, open ? 'closed' : 'open');
    if (open) {
      for (const other of this._openInGroup(el)) this._closeDetails(other);
    }
  }

  /** A details' toggle event, told once a task with the state it went from
   *  (HTML 4.11.1, "queue a details toggle event task"). */
  private _detailsToggle(el: Element, from: 'open' | 'closed'): void {
    if (!this._detailsToggles.has(el)) {
      this._detailsToggles.set(el, from);
      setTimeout(() => {
        const started = this._detailsToggles.get(el);
        this._detailsToggles.delete(el);
        if (this._disposed || !started) return;
        this.dispatch({
          type: 'toggle',
          target: el,
          oldState: started,
          newState: el.attribs.open !== undefined ? 'open' : 'closed',
        } as HtmlDomEvent);
      }, 0);
    }
  }

  /** The details that have been put in a document, whose opening from
   *  their markup has been told. */
  private _detailsSeen = new WeakSet<Element>();

  /**
   * HTML 4.11.1, the details element's insertion steps: one that comes in
   * open where its group has another open is closed, and the other is left
   * open. And one the markup made open tells `toggle` as it first comes in,
   * as its attribute's being set does, which closes nothing: the steps that
   * close the rest of a group are an attribute's change, which the markup's
   * is not here. What one change put in is put in a node at a time, each
   * one's steps run before the next is in (DOM 4.2.3, "insert"), so the
   * details after it in that change (`pending`) are none of its group yet:
   * of two open ones in a fragment, the first stays open.
   */
  private _detailsInserted(
    el: Element,
    pending: ReadonlySet<Element> = new Set(),
  ): void {
    if (!this._detailsSeen.has(el)) {
      this._detailsSeen.add(el);
      if (el.attribs.open !== undefined) this._detailsToggle(el, 'closed');
    }
    if (
      el.attribs.open !== undefined &&
      this._openInGroup(el).some((other) => !pending.has(other))
    ) {
      this._closeDetails(el);
    }
  }

  /** The other open details of an element's name group: of its name,
   *  which is not empty, in the same tree. */
  private _openInGroup(el: Element): Element[] {
    const group = el.attribs.name;
    if (!group) return [];
    let root: AnyNode = el;
    while (root.parent) root = root.parent;
    return DomUtils.findAll(
      (other) =>
        other !== el &&
        other.name === 'details' &&
        other.attribs.name === group &&
        other.attribs.open !== undefined &&
        namespaceOf(other) === XHTML_NS,
      (root as ParentNode).children,
    );
  }

  private _closeDetails(el: Element): void {
    const old = el.attribs.open ?? null;
    if (old === null) return;
    delete el.attribs.open;
    this._changed(el, 'attributes', 'open', old);
  }

  /** The selects a removal queued an update of the selectedcontent
   *  elements of (HTML 4.10.17, "queue an update of a select's descendant
   *  selectedcontent elements"): done before the page's next op, or at the
   *  end of its task, which stands in for the microtask. */
  private readonly _selectedPending = new Set<Element>();
  /** Set while selectedcontent elements are updated, whose own changes
   *  update nothing. */
  private _selectedUpdating = false;

  private _selectedFlush(): void {
    const selects = [...this._selectedPending];
    this._selectedPending.clear();
    for (const select of selects) this._selectedUpdate(select);
  }

  /** A select's selectedcontent elements made to hold copies of what its
   *  selected option holds, as one record each (HTML 4.10.17, "update a
   *  select's descendant selectedcontent elements"). */
  private _selectedUpdate(select: Element): void {
    this._selectedPending.delete(select);
    if (!anySelectedContent() || this._selectedUpdating) return;
    this._selectedUpdating = true;
    try {
      updateSelectedContents(
        select,
        (option) => option.children.map((kid) => this._clone(kid, true)),
        (target, nodes) => {
          if (!nodes.length && !target.children.length) return;
          this._replaceAll(target, nodes);
        },
      );
    } finally {
      this._selectedUpdating = false;
    }
  }

  /** What a tree change does to selectedcontent elements: what was put in
   *  updates them now (the insertion and post-connection steps), what was
   *  taken out queues an update (the removing steps). */
  private _selectedTouched(
    parent: ParentNode,
    added: readonly AnyNode[],
    removed: readonly AnyNode[],
  ): void {
    if (this._selectedUpdating) return;
    for (const node of removed) {
      for (const select of selectsTouched(node, parent)) {
        this._selectedPending.add(select);
      }
    }
    // what was put in at once updates each select once: where it brought a
    // selectedcontent, or changed which option is selected, and only in a
    // select in a document (the insertion steps' "if not connected")
    const selects = new Set<Element>();
    const contents = new Set<Element>();
    for (const node of added) {
      for (const select of selectsTouched(node, parent)) selects.add(select);
      if (node instanceof Element && holdsSelectedContent(node)) {
        for (const select of selectsTouched(node, parent)) contents.add(select);
      }
    }
    for (const select of selects) {
      if (!this._inDocument(select)) continue;
      if (contents.has(select) || selectionMoved(select)) {
        this._selectedUpdate(select);
      }
    }
  }

  /**
   * An option put into a select's list of options with its selectedness
   * true is what a select that takes one option selects (HTML 4.10.10, the
   * option's insertion steps; Blink's `OptionInserted`): every other
   * option's selectedness goes, its `selected` attribute kept as its
   * default. Of what one change put in, it is the last such option in tree
   * order, as each one's steps undo the ones before it; through a wrapper or
   * an optgroup, and by a move, as much as straight into the select. A
   * selectedcontent updates after (`_selectedTouched`).
   */
  private _optionsInserted(added: readonly AnyNode[]): void {
    let last: Map<Element, Element> | null = null;
    for (const option of DomUtils.findAll(
      (el) => el.name === 'option' && el.attribs.selected !== undefined,
      added as AnyNode[],
    )) {
      if (namespaceOf(option) !== XHTML_NS) continue;
      const select = selectOf(option);
      if (select && !isMultiple(select))
        (last ??= new Map()).set(select, option);
    }
    if (!last) return;
    for (const option of last.values()) {
      this._toldSelectedness(setSelectedness(option, true, false));
    }
  }

  /** A select whose list of options gains or loses an option runs the
   *  selectedness setting algorithm (HTML 4.10.7): one a script left with
   *  none selected shows its first again. */
  private _optionsListChanged(
    parent: ParentNode,
    added: readonly AnyNode[],
    removed: readonly AnyNode[],
  ): void {
    const option = (node: AnyNode): boolean =>
      node instanceof Element &&
      (node.name === 'option' ||
        DomUtils.findOne((el) => el.name === 'option', node.children) !== null);
    if (!added.some(option) && !removed.some(option)) return;
    for (
      let at: AnyNode | null = parent;
      at instanceof Element;
      at = at.parent
    ) {
      if (at.name === 'select') {
        if (selectednessSettles(at)) this._handle.showSelection?.(at);
        return;
      }
      if (at.name === 'datalist') return;
    }
  }

  /** Nodes put into `parent` before `before`, or at its end, each taken
   *  from wherever it was first: a record of each taking, and one of the
   *  putting. */
  private _put(
    parent: ParentNode,
    nodes: readonly ChildNode[],
    before: ChildNode | null,
  ): void {
    this._takeOut(nodes);
    if (!nodes.length) return;
    const previous = before ? before.prev : (parent.children.at(-1) ?? null);
    const index = before ? indexOf(before) : parent.children.length;
    const owner = this._ownerOf(parent);
    for (const node of nodes) {
      if (this._ownerOf(node) !== owner) this._adopt(node, owner);
      if (before) DomUtils.prepend(before, node);
      else DomUtils.appendChild(parent, node);
    }
    this._ranges.inserted(parent, index, nodes.length);
    this._childList(parent, nodes, [], previous, before);
    this._connected(nodes, parent);
  }

  /** While above 0, a change queues no observer's record: one that is
   *  part of a record of its own (DOM 4.2.3's "suppress observers flag"). */
  private _unobserved = 0;
  /** While above 0, what is taken out and put in is moved (DOM 4.2.3,
   *  "move"): no removing or insertion steps run for it, only the moving
   *  steps, and a custom element in it is told `connectedMoveCallback`. */
  private _moving = 0;
  private _quietly(fn: () => void): void {
    this._unobserved += 1;
    try {
      fn();
    } finally {
      this._unobserved -= 1;
    }
  }
  /** A tree mutation record for the observers, as one change. */
  private _record(
    parent: ParentNode,
    added: readonly AnyNode[],
    removed: readonly AnyNode[],
    previous: AnyNode | null,
    next: AnyNode | null,
  ): void {
    if (!this._observers.size || (!added.length && !removed.length)) return;
    this._queue(parent, {
      type: 'childList',
      target: parent,
      added,
      removed,
      previous,
      next,
      attributeName: null,
      oldValue: null,
    });
  }

  /** Nodes about to go somewhere, out of where they are: each a record of
   *  its own, but a fragment's children, which leave it as one (DOM 4.2.3,
   *  "insert", step 4), and what is in `keep`, whose own record says. */
  private _takeOut(
    nodes: readonly ChildNode[],
    keep: ParentNode | null = null,
  ): void {
    const from = nodes[0]?.parent;
    if (
      from &&
      this._isFragment(from) &&
      nodes.every((n) => n.parent === from)
    ) {
      this._quietly(() => {
        for (const node of nodes) this._take(node);
      });
      this._record(from, [], nodes, null, null);
      return;
    }
    for (const node of nodes) {
      if (node.parent && node.parent !== keep) this._take(node);
    }
  }

  /** A node taken out of its parent, recorded. */
  private _take(node: ChildNode): void {
    const parent = node.parent!;
    const previous = node.prev;
    const next = node.next;
    // out of its tree, it is still its document's
    if (!this._owners.has(node)) {
      const owner = this._ownerOf(node);
      if (owner !== this.document) this._owners.set(node, owner);
    }
    this._ranges.removing(node);
    this._iterators.removing(node);
    DomUtils.removeElement(node);
    this._childList(parent, [], [node], previous, next);
  }

  /** What `parent` holds replaced by `nodes`, as one record (DOM 4.2.3,
   *  "replace all"). */
  private _replaceAll(parent: ParentNode, nodes: readonly ChildNode[]): void {
    this._takeOut(nodes, parent);
    const removed = parent.children.slice();
    const owner = this._ownerOf(parent);
    // With no range or iterator live, which the removing steps move a
    // child at a time, the children go at once: one at a time, each a
    // search of the list and a splice of it, a page that cleared a table
    // of 10,000 rows spent 66 ms in it.
    const quiet = !this._ranges.watching && !this._iterators.watching;
    for (const kid of removed) {
      if (owner !== this.document) this._owners.set(kid, owner);
      if (quiet) {
        kid.prev = null;
        kid.next = null;
        kid.parent = null;
        continue;
      }
      this._ranges.removing(kid);
      this._iterators.removing(kid);
      DomUtils.removeElement(kid);
    }
    if (quiet) parent.children.length = 0;
    for (const node of nodes) {
      if (this._ownerOf(node) !== owner) this._adopt(node, owner);
      DomUtils.appendChild(parent, node);
    }
    this._ranges.inserted(parent, 0, nodes.length);
    if (removed.length || nodes.length) {
      this._childList(parent, nodes, removed, null, null);
    }
    this._connected(nodes, parent);
  }

  /** What a pointer is over moves to what held what was taken out, as
   *  Chromium's `BoundaryEventDispatchTracksNodeRemoval` has it, whether or
   *  not it comes back in the same task. */
  private _pointerLost(parent: AnyNode, removed: readonly AnyNode[]): void {
    for (let kind = 0; kind < 2; kind += 1) {
      const chain = this._pointerChains[kind];
      if (!chain?.length) continue;
      if (
        !(parent instanceof ShadowRoot) &&
        !chain.includes(parent as Element)
      ) {
        continue;
      }
      // what is out is what was around it as the tree has it: a light child
      // whose slot went is where it was, in no box
      for (const node of removed) {
        const at = chain.indexOf(node as Element);
        if (at < 0 || at + 1 <= this._pointerCut[kind]) continue;
        if (shadowIncludingHolds(node, chain[0])) {
          this._pointerCut[kind] = at + 1;
        }
      }
    }
  }

  /** Whether what a script took out held the focused element: it lost the
   *  focus as it went (`_focusFixedUp`). */
  private _focusRemoved(removed: readonly AnyNode[]): void {
    const waiting = this._focusing;
    const focused =
      waiting ?? (this._handle.activeElement as Element | null | undefined);
    if (!focused) return;
    const out = new Set<AnyNode>(removed);
    let at = focused as AnyNode | null;
    while (at) {
      if (out.has(at)) {
        this._focusFixedUp = focused;
        return;
      }
      at = at instanceof ShadowRoot ? at.host : at.parent;
    }
  }

  private _childList(
    parent: ParentNode,
    added: readonly AnyNode[],
    removed: readonly AnyNode[],
    previous: AnyNode | null,
    next: AnyNode | null,
  ): void {
    const change: HtmlChange = {
      type: 'childList',
      target: parent,
      addedNodes: added,
      removedNodes: removed,
      previousSibling: previous,
      nextSibling: next,
    };
    // what a move takes out keeps its transitions and animations
    if (this._moving) markMove(change);
    this._tell(parent, change);
    if (removed.length) {
      if (!this._moving) this._focusRemoved(removed);
      this._pointerLost(parent, removed);
      if (!this._moving) this._renderBlocking.removed();
      for (const node of removed) forgetParsedForms(node);
    }
    if (added.length && !this._moving) this._hideNonces(added);
    if (added.length || removed.length) this._styleBlockChanged(parent);
    if (added.length || removed.length) {
      this._pictureMutated(parent, added, removed, next);
    }
    if (added.length) this._optionsInserted(added);
    if (anyNoneSelected()) this._optionsListChanged(parent, added, removed);
    if (anySelectedContent()) this._selectedTouched(parent, added, removed);
    // a policy a `<meta>` brings is the document's once the element is in
    // its head, and stays when it goes (HTML, the `http-equiv` "Content
    // security policy" state)
    // a `style` attribute is held to the document's policies as the element
    // comes in, whether or not anything styles it: one in the head is drawn
    // by nothing, and is told of all the same (HTML's `style` attribute)
    if (added.length && this.csp.policies.length && this._inDocument(parent)) {
      for (const node of added) {
        if (!(node instanceof Element)) continue;
        for (const el of DomUtils.findAll(
          (e) => e.attribs.style !== undefined,
          [node],
        )) {
          this._styleAllowed(el, el.attribs.style, 'style attribute');
        }
      }
    }
    if (added.length && parent instanceof Element && parent.name === 'head') {
      for (const node of added) this._noteCsp(node);
    }
    // a modal dialog taken out of the document is no longer modal, nor in
    // the top layer (HTML 4.11.4, the dialog's removing steps)
    if (removed.length && !this._moving) {
      const layer = topLayerOf(parent);
      if (layer.length) {
        for (const node of removed) {
          // and a popover taken out is hidden (HTML 6.12, the popover
          // removing steps)
          for (const el of topLayerIn(node, layer)) {
            setModal(el, false);
            setPopoverOpen(el, false);
            // and a fullscreen element is fullscreen no longer
            // (Fullscreen 2, the removing steps)
            setFullscreen(el, false);
          }
        }
      }
    }
    this._sheetText(parent);
    // a frame taken out unloads its document as the task ends, and lets go
    // of it (`_framesLeft`)
    if (removed.length && (this._framesShown.size || this._s.frameList.size)) {
      this._framesGone = true;
    }
    // a custom element is connected, and disconnected, in any document
    // (DOM 4.2.3, "insert", and 4.2.3, "remove"): a frame's, or one a page
    // made, as much as this one
    if (this._custom || this._s.scopedHosts.size) {
      const root = shadowIncludingRoot(parent);
      if (this._isDocument(root)) {
        if (this._custom && this._moving) {
          for (const node of added) this._customLog('m', node);
        } else if (this._custom) {
          for (const node of removed) this._customLog('d', node);
          for (const node of added) this._customLog('c', node);
        }
        for (const node of added) this._noteScoped(node, root);
      }
    }
    if (this._observers.size && !this._unobserved) {
      this._queue(parent, {
        type: 'childList',
        target: parent,
        added,
        removed,
        previous,
        next,
        attributeName: null,
        oldValue: null,
      });
    }
  }

  // --- custom elements --------------------------------------------------------
  //
  // The page's registry is the facade's (`customElements`), and so are an
  // element's custom element state and its reactions (HTML 4.13.6). What
  // the host does is say what happened to the elements that may be custom
  // elements — those named, or `is`-given, a name the page defined, and
  // those a definition made — as the changes that happen to them: put into
  // the document, taken out of it, moved to another document, an attribute
  // changed, or copied into the document (`ceTake`). The facade runs their
  // callbacks, and upgrades the ones it has a definition for, after the op
  // that made the change, as `[CEReactions]` runs them before a DOM method
  // returns.

  /** Whether an element may be a custom element, or become one. */
  private _customCandidate(node: AnyNode): node is Element {
    if (!(node instanceof Element)) return false;
    const names = this._custom!.names;
    if (names.has(node.name)) return true;
    // under a prefix `createElementNS` gave it, which the facade looks its
    // definition up without
    const colon = node.name.indexOf(':');
    if (colon >= 0 && names.has(node.name.slice(colon + 1))) return true;
    const is = isValueOf(node);
    return (is !== undefined && names.has(is)) || isCustomized(node);
  }

  /** Each element in `node`, itself first, in shadow-including tree order
   *  (DOM 4.2.2): a shadow tree straight after its host, before the host's
   *  children. A `<template>`'s content is no part of it. */
  private _customWalk(node: AnyNode, each: (el: Element) => void): void {
    const stack: AnyNode[] = [node];
    while (stack.length) {
      const at = stack.pop()!;
      if (!(at instanceof Element)) {
        if (at instanceof Document) {
          for (let i = at.children.length - 1; i >= 0; i -= 1) {
            stack.push(at.children[i]);
          }
        }
        continue;
      }
      each(at);
      if (at.name === 'template') continue;
      for (let i = at.children.length - 1; i >= 0; i -= 1) {
        stack.push(at.children[i]);
      }
      const root = shadowRootOf(at);
      if (root) stack.push(root);
    }
  }

  /** What happened to each element in `node` that may be a custom
   *  element, noted for the facade, as `kind` and its id and `more`. */
  private _customLog(
    kind: 'c' | 'd' | 'a' | 'u' | 'm',
    node: AnyNode,
    more: Primitive[] = [],
  ): void {
    const log = this._custom!.log;
    this._customWalk(node, (el) => {
      if (this._customCandidate(el)) log.push([kind, this.idOf(el), ...more]);
    });
  }

  /** A copy, whose custom elements a definition the page has upgrades,
   *  connected or not (DOM 4.5, "clone", which creates each element as
   *  `createElement` does): in any document, since what decides is the
   *  registry each element has, which the facade looks a definition up
   *  in, and a document of no browsing context's has none. */
  private _customMade(node: AnyNode): void {
    this._customLog('u', node);
  }

  /**
   * What `querySelector`, `matches` and `closest` are asked with: the
   * pseudo-classes css-select has no answer of its own for, answered as
   * the document stands. It threw on each, where a browser answers, and a
   * page's script that asked one stopped there: GitHub's ask `:target` as
   * they load. One answered from something no script can see here — the
   * pointer's history, a popover, a full screen — matches nothing.
   */
  /** Whether a selector is one of a view transition's pseudo-elements,
   *  which match nothing; one written as no selector takes it is a
   *  syntax error (`transitionSelectorValid`). */
  private _transitionSelector(selector: string): boolean {
    const valid = transitionSelectorValid(selector);
    if (valid === false) {
      throw new DomError(
        'SyntaxError',
        `'${selector}' is not a valid selector.`,
      );
    }
    return valid === true;
  }

  /** A page's selector less the complex selectors in it that name a
   *  custom highlight, which match no element; null where nothing is
   *  left, and one written as no selector takes it is a syntax error
   *  (`highlightSelectorValid`). */
  private _withoutHighlights(written: string): string | null {
    // with its comments out, as a sheet's parser reads it: css-select
    // reads none, and `[foo='bar' /**/ i]` was no selector
    const given = closedSelector(selectorWithoutComments(written));
    // asked before what ends in a pseudo-element is let go of, which
    // `::highlight(foo)::after` does, and is no selector
    const valid = highlightSelectorValid(given);
    // a pseudo-element matches nothing, and whether it is a selector is a
    // sheet's parser's to judge: a `::-webkit-` one whatever it names
    // (Compat Standard), and `::-webkit-x::before` none; a `::slotted()`
    // of one compound, and `::slotted(0)` and `::slotted(a):hover` none
    if (
      valid === false ||
      (/::|:(?:before|after|first-l)/i.test(given) &&
        selectorList(given) === null)
    ) {
      throw new DomError('SyntaxError', `'${given}' is not a valid selector.`);
    }
    const selector = withoutPseudoElements(given);
    if (selector === null) return null;
    if (valid === null) return selector;
    const rest = withoutHighlights(selector);
    return rest.length ? rest.join(', ') : null;
  }

  private _selectOptions(): { pseudos: Pseudos } {
    if (this._pseudos) return this._pseudos;
    const handle = () => this._seams.handle;
    // what the page has been told has the focus, as `activeElement` answers
    // it: an element a script focused before its widget or its stop was
    // there is told it has it at once (`_focusing`), and a `focus` listener
    // that asks `querySelector(':focus')` finds it, as WPT's
    // focus-in-focus-event tests ask
    const focusedNow = (): Element | null => {
      const waiting = this._focusing;
      const el = waiting?.parent
        ? waiting
        : (handle().activeElement as Element | null);
      // and none that a script took out of the document (`_focusFixedUp`)
      return el &&
        el !== this._focusFixedUp &&
        this._isDocument(shadowIncludingRoot(el))
        ? el
        : null;
    };
    const focused = (el: Element): boolean => matchesFocus(el, focusedNow());
    // `:focus-visible` is the focused element's alone, not its hosts', and
    // only where its focus shows, which the cascade knows before the page
    // hears of the focus (`Forms.focused`): what a press focused draws no
    // ring and matches none. A focus the view has yet to take shows as a
    // script's does, which the view says once it takes it.
    const visible = (el: Element): boolean => {
      if (focusedNow() !== el) return false;
      const state = handle().focusState?.();
      return !state || state.element !== el || state.visible;
    };
    const nothing = (_el: Element): boolean => false;
    const pseudos: Pseudos = {
      ...CONTROL_PSEUDOS,
      ...NAMESPACE_PSEUDOS,
      ...HEADING_PSEUDOS,
      defined: (el) => isDefinedElement(el),
      // a form-associated custom element, a form's listed element (HTML
      // 4.10.2), which the facade asks a form's controls for by this
      '-rx-form-associated': (el) => isFormAssociated(el),
      // the element its own document's URL indicates: a frame's document of
      // this realm's goes by the frame's
      target: (el) => {
        const doc = this._ownerOf(el);
        let fragment = '';
        try {
          fragment = new URL(this._documentUrl(doc)).hash.slice(1);
        } catch {}
        return indicatedElement(doc, fragment) === el;
      },
      focus: focused,
      'focus-visible': visible,
      // up to an element in the top layer, which passes it on to nothing
      // around it (`userActionParentOf`)
      'focus-within': (el) => {
        let at = focusedNow() as AnyNode | null;
        while (at) {
          if (at === el) return true;
          if (at instanceof Element && inTopLayer(at)) return false;
          at = at instanceof ShadowRoot ? at.host : at.parent;
        }
        return false;
      },
      // a details or a dialog by its attribute, and a select by its widget's
      // menu, as the cascade answers them
      open: (el) =>
        el.name === 'details' || el.name === 'dialog'
          ? el.attribs.open !== undefined
          : isPickerOpen(el),
      closed: (el) =>
        el.name === 'details' || el.name === 'dialog'
          ? el.attribs.open === undefined
          : isDropDown(el) && !isPickerOpen(el),
      // one that takes an argument has a second parameter, as css-select
      // counts them
      // and the fullscreen element (Selectors 4, 9.5)
      modal: (el) => isModal(el) || isFullscreen(el),
      'popover-open': (el) => isPopoverOpen(el),
      // what started the navigation going on, as the cascade answers it
      'navigation-source': (el) => isNavigationSource(el),
      // a scroll marker's state, as the element view worked it out
      // (`noteScrollMarkers`)
      'target-current': (el) => scrollMarkerState(el) === 'current',
      'target-before': (el) => scrollMarkerState(el) === 'before',
      'target-after': (el) => scrollMarkerState(el) === 'after',
      'active-view-transition': (el) => inActiveTransition(el),
      'active-view-transition-type': (el, types) =>
        !!types &&
        inActiveTransition(
          el,
          String(types)
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      muted: (el) => isMuted(el),
      playing: (el) => isPaused(el) === false,
      paused: (el) => isPaused(el) === true,
      seeking: (el) => hasMediaFlag(el, 'seeking'),
      buffering: (el) => hasMediaFlag(el, 'buffering'),
      stalled: (el) => hasMediaFlag(el, 'stalled'),
      // a page cannot lock a volume, and nothing here does
      'volume-locked': nothing,
      fullscreen: (el) => isFullscreen(el),
      host: nothing,
      // the cascade's, which goes up to a shadow tree's host, where
      // css-select's stops at the top of the tree
      lang: (el, code) => matchesLang(el, code ?? null),
    };
    return (this._pseudos = { pseudos });
  }
  private _pseudos: ReturnType<DomHost['_selectOptions']> | null = null;

  /** The options a page's own query is compiled with (`_query`). */
  private _queryOptions(): ReturnType<DomHost['_selectOptions']> & {
    relativeSelector: false;
    adapter: typeof QUERY_ADAPTER & {
      isActive(el: Element): boolean;
      isHovered(el: Element): boolean;
    };
  } {
    return (this._queryOpts ??= {
      ...this._selectOptions(),
      relativeSelector: false,
      adapter: {
        ...QUERY_ADAPTER,
        // what a press is activating, as the document styles it
        isActive: (el: Element) => this._handle.isActive?.(el) === true,
        // what the pointer is over, as the document styles it: css-select
        // answers `:hover` false with no such method
        isHovered: (el: Element) => this._handle.isHovered?.(el) === true,
      },
    });
  }
  private _queryOpts: ReturnType<DomHost['_queryOptions']> | null = null;

  /**
   * A selector of the page's own — `querySelector`, `matches`, `closest` —
   * compiled as the DOM matches one (DOM 4.2.6): against the whole
   * document, with `:scope` the node it is asked from, and no relative
   * selector, which throws. css-select reads a query from an element as
   * jQuery does, `:scope .a .b`, and `el.querySelectorAll('.a .b')` found
   * none whose `.a` was above `el`. One that names no `:scope` and needs
   * no kept answers (a `:has()` or a `:contains()` does, `KEEPS_ANSWERS`
   * in the cascade) is compiled once: GitHub's scripts ask the same few
   * hundred selectors thousands of times a load. So it is told to keep
   * none, or `:is(.x .a) .y` answers what it did before the `.x` came
   * (fb55/css-select#1929); one compiled for this query keeps what it
   * found until the query ends.
   */
  private _query(selector: string, scope: AnyNode): (el: Element) => boolean {
    const keeps = !QUERY_SCOPED.test(selector) && !KEEPS_ANSWERS.test(selector);
    // an id and a class match with no regard to ASCII case in a document in
    // quirks mode, as the cascade matches them there: worked out by a walk
    // up from the scope only where the realm's own document is in it, since
    // a query is asked thousands of times a load
    const walks = anyXmlDocuments() || isQuirksDocument(this.document);
    const owner = walks ? this._ownerOf(scope) : this.document;
    const xml = anyXmlDocuments() && this._xml.has(owner);
    const quirks = !xml && isQuirksDocument(owner);
    const queries = xml
      ? this._xmlQueries
      : quirks
        ? this._quirksQueries
        : this._queries;
    const kept = keeps ? queries.get(selector) : undefined;
    if (kept) return kept;
    // a list of bare type names is a lookup of the element's, as css-select
    // reads one in an HTML document (`getName`, its name folded): the
    // page's own SMIL asked `animate, set, animateMotion,
    // animateTransform` of the whole document at every frame, 0.8 ms of
    // each on tailwindcss.com, most of it css-select's matcher
    if (keeps && !xml && QUERY_TYPES.test(selector)) {
      const names = new Set(
        selector
          .toLowerCase()
          .split(/\s*,\s*/)
          .map((n) => n.trim()),
      );
      const types = (el: Element): boolean => names.has(typeNameOf(el));
      if (queries.size >= KEPT_QUERIES) queries.clear();
      queries.set(selector, types);
      return types;
    }
    // and one attribute of `data-` with a value, a lookup of the attribute:
    // TodoMVC's scripts find a todo by `[data-id="…"]` from the document at
    // each of Speedometer's steps, through every element of a page of them
    const data = keeps && !xml ? QUERY_DATA.exec(selector) : null;
    if (data) {
      const name = data[1].toLowerCase();
      const value = data[2] ?? data[3];
      const equals = (el: Element): boolean => el.attribs[name] === value;
      if (queries.size >= KEPT_QUERIES) queries.clear();
      queries.set(selector, equals);
      return equals;
    }
    // an argument css-select takes as any text is the parser's to refuse, as
    // a sheet's is, and an `An+B` css-select reads more of than CSS does
    if (TAKES_AN_IDENT.test(selector) && !selectorList(selector)) {
      throw new Error('a pseudo-class given what it does not take');
    }
    if (!anPlusBValid(selector)) throw new Error('no An+B');
    if (numericHash(selector)) throw new Error('a hash that is no identifier');
    // no namespace is declared for a query, so a prefix makes it none
    const namespaced = qualifiedSelector(selector);
    if (namespaced === null) throw new Error('an undeclared namespace prefix');
    const qualified = withoutHostArguments(namespaced);
    const options = {
      ...this._queryOptions(),
      ...(xml && XML_QUERY),
      ...(quirks && { quirksMode: true }),
      cacheResults: !keeps,
    };
    const compiled = (text: string): ((el: Element) => boolean) =>
      compileHoisted(
        text,
        options.pseudos,
        (one, pseudos) =>
          compile(
            one,
            { ...options, pseudos } as Parameters<typeof compile>[1],
            keeps ? undefined : (scope as Element),
          ) as unknown as (el: Element) => boolean,
      );
    // what `:is()` and `:where()` forgive is taken out of them where the
    // selector does not compile as it is, and a `:has()` in a `:has()` is
    // looked for (`forgivenSelector`)
    const forgive = (): string => {
      const forgiven = forgivenSelector(qualified, (entry) => {
        try {
          compiled(entry);
          return true;
        } catch {
          return false;
        }
      });
      if (forgiven === null) throw new Error('a :has() inside a :has()');
      return forgiven;
    };
    let query: (el: Element) => boolean;
    if (TWO_HAS.test(qualified)) query = compiled(forgive());
    else {
      try {
        query = compiled(qualified);
      } catch (error) {
        if (!/:(?:is|where)\(/i.test(qualified)) throw error;
        query = compiled(forgive());
      }
    }
    if (keeps) {
      if (queries.size >= KEPT_QUERIES) queries.clear();
      queries.set(selector, query);
    }
    return query;
  }
  private readonly _queries = new Map<string, (el: Element) => boolean>();
  private readonly _xmlQueries = new Map<string, (el: Element) => boolean>();
  private readonly _quirksQueries = new Map<string, (el: Element) => boolean>();

  /** Whether a node is in a `<template>`'s content. */
  private _inTemplate(node: AnyNode): boolean {
    let at = node;
    while (at.parent) at = at.parent;
    return CONTENT_FRAGMENTS.has(at);
  }

  /**
   * A change, for the `<Html>` that draws the node's document: this realm's
   * own, at the next flush; another realm's — a frame's document the page
   * wrote into, or the page's a frame's script did — through what the
   * realms share, which any realm's flush tells. A node in no document is
   * this realm's, and one in a document a page made that nothing draws is
   * counted instead, for the styles a frame works out (`_frameStyle`).
   */
  /** The `<Html>` that draws a node's document: this realm's, or the one
   *  a frame's document is drawn by; null where nothing draws it. */
  /** The view that draws the document a page's `document.fonts` is of,
   *  by the document's id. */
  /** What came of a load of a face a page's script made, told a microtask
   *  later: a source already here settles inside the op that asked. */
  private _faceStarted(id: number): void {
    void Promise.resolve().then(() => {
      if (!this._disposed) this.entries?.call('__fontFaceStarted', [id]);
    });
  }
  private _faceDone(id: number, ok: boolean): void {
    void Promise.resolve().then(() => {
      if (!this._disposed) this.entries?.call('__fontFaceDone', [id, ok]);
    });
  }

  /** The fonts a canvas draws with: its document's, or the page's for one
   *  in no document yet, which is where a chart measures its labels. */
  private _canvasFonts(id: Primitive): CanvasText | null {
    return (this._fontsOf(id) ?? this._seams.handle)?.canvasText?.() ?? null;
  }

  /** The canvas a context's id is, where it is one: an `OffscreenCanvas`'s
   *  context goes by the document. */
  private _canvasOf(id: Primitive): Element | null {
    const node = this._node(id) as Element;
    return node.attribs ? node : null;
  }

  /** The document element of the document `id` names, or null where it
   *  names no document or the document has none. */
  private _documentElementOf(id: Primitive): Element | null {
    const node = this._node(id) as unknown as Element;
    if (node.attribs || !Array.isArray(node.children)) return null;
    return (node.children.find((child) => isTag(child)) as Element) ?? null;
  }

  /** Where what a `<foreignObject>` holds is drawn, through what the drawing
   *  does to the object: mermaid and d3 size their labels from this. */
  private _foreignRect(element: Element): Rect | null {
    const handle = this._drawing(element) as Partial<HandleInternals> | null;
    const measure = handle?.svgMeasure?.();
    const inside = handle?.foreignRect?.(element);
    if (!measure || !inside) return null;
    return drawnWithin(inside.object, inside.rect, measure);
  }

  private _fontsOf(id: Primitive): Partial<HandleInternals> | null {
    return this._drawing(this._node(id)) as Partial<HandleInternals> | null;
  }

  /** The `<Html>` that draws the document an `<img>` is its node
   *  document's, in the document or out of it: an image a page made is
   *  loaded wherever it is. None for what is in a `<template>`, whose
   *  images load nothing until they are used, nor for a document nothing
   *  draws, which HTML has no reason to load for. */
  private _imageDrawn(el: Element): Partial<HandleInternals> | null {
    if (this._inTemplate(el)) return null;
    const owner = this._ownerOf(el);
    return (
      ((owner === this.document
        ? this._seams.handle
        : this._s.drawn.get(owner)) as Partial<HandleInternals> | undefined) ??
      null
    );
  }

  /** The `<img>`s in what a page's script made out of the document, which
   *  `<Html>` meets in no tree it reads: `innerHTML` on an element of its
   *  own, and a copy. */
  private _imagesMade(nodes: readonly AnyNode[]): void {
    for (const el of DomUtils.findAll(isImage, nodes as AnyNode[])) {
      if (
        isSvgImage(el)
          ? el.attribs.href === undefined &&
            el.attribs['xlink:href'] === undefined
          : el.attribs.src === undefined && el.attribs.srcset === undefined
      ) {
        continue;
      }
      this._imageDrawn(el)?.askImage?.(el);
      this._imageUpdateOwed(el);
    }
  }

  /**
   * An `<img>` had a relevant mutation (HTML 4.8.4.3.8): "update the image
   * data" runs for it a microtask later, which is when `currentSrc` reads
   * what it selects (`__imageUpdate`). Told to the page's realm at each
   * change, since each update takes the place of any before it, and the
   * realm holds `currentSrc` where it was until then: the microtask is the
   * page's, ahead of any it queues after the change. But a `src` in the
   * list of available images, which no `srcset` or `<picture>` chooses
   * past, is the current request's URL at once, before the update awaits
   * a stable state (4.8.4.3.4), and the realm is handed it; and so is no
   * URL, where there is no `src` to select, as the three engines clear it,
   * which HTML has a task do.
   */
  private _imageUpdateOwed(el: Element): void {
    if (!this.entries) return;
    const drawn = this._imageDrawn(el);
    const now =
      !choosesSource(el) &&
      (!imageUrlOf(el) || drawn?.imageState?.(el)?.available)
        ? (drawn?.imageSelected?.(el) ?? '')
        : null;
    // every one, since each takes the place of the one before it
    this.entries.call('__imageUpdate', [this.idOf(el), now]);
  }

  /**
   * The `<img>`s a child put into or taken out of a `<picture>` changes the
   * source of (HTML 4.8.4.3.8, relevant mutations): an `<img>` that comes
   * to be one's child or stops being, and every `<img>` after a `<source>`
   * that comes into one or goes, each asked for again and updated.
   */
  private _pictureMutated(
    parent: ParentNode,
    added: readonly AnyNode[],
    removed: readonly AnyNode[],
    next: AnyNode | null,
  ): void {
    if (!(parent instanceof Element) || tagOf(parent) !== 'picture') return;
    const touched = new Set<Element>();
    const kids = parent.children;
    // the `<img>`s after a place: a `<source>` changes only those it is a
    // previous sibling of, or was
    const after = (from: number): void => {
      for (let i = Math.max(0, from); i < kids.length; i += 1) {
        const kid = kids[i];
        if (kid instanceof Element && tagOf(kid) === 'img') touched.add(kid);
      }
    };
    for (const node of added) {
      if (!(node instanceof Element)) continue;
      if (tagOf(node) === 'img') touched.add(node);
      else if (tagOf(node) === 'source') after(kids.indexOf(node) + 1);
    }
    for (const node of removed) {
      if (!(node instanceof Element)) continue;
      if (tagOf(node) === 'img') touched.add(node);
      else if (tagOf(node) === 'source' && next) after(kids.indexOf(next));
    }
    for (const img of touched) {
      this._imageDrawn(img)?.askImage?.(img);
      this._imageUpdateOwed(img);
    }
  }

  /** An element's effective zoom (CSS Viewport 1, 5.3), which what a page
   *  reads of its box in its own CSS pixels is divided by: 1 where the
   *  handle cannot say. */
  private _zoomOf(el: Element): number {
    const z = this._handle.effectiveZoom?.(el) ?? 1;
    return z > 0 && Number.isFinite(z) ? z : 1;
  }

  /**
   * The caret a press at a logical window point would put on the element
   * the hit test found there, where that is no text the document draws
   * (CSSOM View 6, "caretPositionFromPoint", whose position is the one a
   * click makes): in a text field its own text, an offset into what it
   * shows where its widget says, and 0 for `caretRangeFromPoint` (`range`),
   * as Gecko answers both; for a media element its place in its parent,
   * its controls being a shadow tree of the user agent's that the point is
   * retargeted out of; and for a canvas or what an inline drawing draws but
   * its text, the element itself at 0. Null for anything else, which is
   * the text nearest the point.
   */
  private _caretOn(
    el: Element,
    x: number,
    y: number,
    range: boolean,
  ): { node: AnyNode; offset: number } | null {
    const tag = tagOf(el);
    if (
      tag === 'textarea' ||
      (tag === 'input' && CARET_FIELD_TYPES.has(inputType(el)))
    ) {
      if (range) return { node: el, offset: 0 };
      const offset = this._handle.controlIndexAt?.(el, x, y);
      return { node: el, offset: offset ?? 0 };
    }
    if ((tag === 'audio' || tag === 'video') && el.parent) {
      return { node: el.parent, offset: el.parent.children.indexOf(el) };
    }
    if (tag === 'canvas') return { node: el, offset: 0 };
    if (namespaceOf(el) === SVG_NAMESPACE && !SVG_TEXT_CONTENT.has(el.name)) {
      return { node: el, offset: 0 };
    }
    return null;
  }

  private _drawing(node: AnyNode): HtmlHandle | null {
    const at = treeRootOf(node);
    if (at === this.document) return this._seams.handle;
    return this._s.drawn.get(at as Document) ?? null;
  }

  /** This realm's `BroadcastChannel`s, compression streams and what it
   *  goes by among those holding locks. */
  private _channels = new Map<number, { key: string; end: ChannelEnd }>();
  private _zlibs = new Map<number, PageZlib>();
  private _lockClient = crypto.randomUUID();
  private _channelTold = (id: number, message: string): void => {
    if (!this._disposed) this.entries?.call('__bcMessage', [id, message]);
  };
  /** Told in a task of its own: a lock held by a page that took its
   *  request back in the same task is none. */
  private _lockGranted = (id: number): void => {
    setTimeout(() => {
      if (!this._disposed) this.entries?.call('__lockGranted', [id]);
    }, 0);
  };
  private _lockStolen = (id: number): void => {
    if (!this._disposed) this.entries?.call('__lockStolen', [id]);
  };

  /** The reader's selection as the page last heard of it or set it, as
   *  core's range (`documentSelection`). */
  private _selectionTold = '';

  /** The page's selection, the live range by its id (`documentCaret`). */
  private _caret = 0;
  /** Where `<Html>` was last told its caret is, as a key: the node's id
   *  and the offset, or '' for none. */
  private _caretTold = '';

  /** Tell the document where the page's selection is collapsed, where that
   *  moved: the range is live, so an edit before it moves it with no word
   *  from the page, and it is read again at each flush, as the highlights
   *  are. A caret in another document than this realm's is none. */
  private _syncCaret(): void {
    let point: { node: AnyNode; offset: number } | null = null;
    if (this._caret) {
      try {
        const r = this._ranges.get(this._caret);
        if (r.sc === r.ec && r.so === r.eo && this._inDocument(r.sc)) {
          point = { node: r.sc, offset: r.so };
        }
      } catch {
        // a range the page has let go of
      }
    }
    const key = point ? `${this.idOf(point.node)},${point.offset}` : '';
    if (key === this._caretTold) return;
    this._caretTold = key;
    this._seams.handle.setCaret?.(point);
  }

  /** The custom highlights of each document's registry, as `highlights`
   *  was last told them: the page's, and a frame's window's. */
  private readonly _highlightSpecs = new Map<Document, HighlightSpec[]>();
  /** What each document's `<Html>` was last told of them, as a key: their
   *  names, priorities and ranges' boundary points. */
  private readonly _highlightsTold = new Map<Document, string>();

  /** Tell each document its custom highlights where they changed: their
   *  live ranges move with the tree, so they are read again at each flush,
   *  and told only where a boundary, a name or a priority moved. A range
   *  in another document than its registry's is drawn in neither (CSS
   *  Highlight API 1, 3.2). A frame's that no `<Html>` draws yet is told
   *  once one does. */
  private _syncHighlights(): void {
    if (!this._highlightSpecs.size) return;
    for (const [doc, spec] of this._highlightSpecs) {
      const handle: (HtmlHandle & Partial<HandleInternals>) | undefined =
        doc === this.document ? this._seams.handle : this._s.drawn.get(doc);
      if (!handle) continue;
      const resolved: HighlightRanges[] = [];
      const key: string[] = [];
      for (const h of spec) {
        const ranges: HighlightRanges['ranges'] = [];
        const fields: NonNullable<HighlightRanges['fields']> = [];
        for (const r of h.ranges) {
          if (!Array.isArray(r) && typeof r === 'object') {
            let field: Element;
            try {
              field = this._element(r.f);
            } catch {
              continue;
            }
            if (shadowIncludingRoot(field) !== doc) continue;
            fields.push({ field, start: r.s, end: r.e });
            key.push(`f${r.f},${r.s},${r.e}`);
            continue;
          }
          let point: { sc: AnyNode; so: number; ec: AnyNode; eo: number };
          try {
            if (typeof r === 'number') {
              const live = this._ranges.get(r);
              point = { sc: live.sc, so: live.so, ec: live.ec, eo: live.eo };
            } else {
              point = {
                sc: this._node(r[0]),
                so: r[1],
                ec: this._node(r[2]),
                eo: r[3],
              };
            }
          } catch {
            continue;
          }
          if (
            shadowIncludingRoot(point.sc) !== doc ||
            shadowIncludingRoot(point.ec) !== doc
          ) {
            continue;
          }
          ranges.push(point);
          key.push(
            `${this.idOf(point.sc)},${point.so},${this.idOf(point.ec)},${point.eo}`,
          );
        }
        resolved.push({
          name: h.name,
          priority: h.priority,
          ranges,
          ...(fields.length && { fields }),
        });
        key.push(`|${h.name}:${h.priority}`);
      }
      const told = key.join(';');
      if (told === (this._highlightsTold.get(doc) ?? '')) {
        if (!spec.length) {
          this._highlightSpecs.delete(doc);
          this._highlightsTold.delete(doc);
        }
        continue;
      }
      this._highlightsTold.set(doc, told);
      handle.setHighlights?.(resolved);
    }
  }

  /** Each document's names, with where `edits` and the parser were when
   *  they were found. */
  private readonly _names = new WeakMap<
    Document,
    { at: string; names: Map<string, Element[]> }
  >();

  /**
   * What a document's window is reached by the name of (HTML 7.2.2.3), in
   * tree order: every element by its `id`, and an `embed`, a `form`, an
   * `img`, an `object` and a frame by its `name`. Asked at every global
   * name a page reads that is no global — every `typeof require` of a
   * bundle — so it is found in one walk, and walked again only once a tree
   * has changed since.
   */
  private _namesOf(doc: Document): Map<string, Element[]> {
    const at = `${edits}:${treeGeneration()}`;
    const kept = this._names.get(doc);
    if (kept?.at === at) return kept.names;
    const names = new Map<string, Element[]>();
    const add = (key: string | undefined, el: Element): void => {
      if (!key) return;
      const list = names.get(key);
      if (!list) names.set(key, [el]);
      else if (list[list.length - 1] !== el) list.push(el);
    };
    for (const el of elementsIn(doc, () => true)) {
      add(el.attribs.id, el);
      if (NAMED_BY_NAME.has(el.name) && !isForeign(el)) {
        add(el.attribs.name, el);
      }
    }
    this._names.set(doc, { at, names });
    return names;
  }

  /** Each document's named properties, as `_documentNames` answers them,
   *  with where `edits` and the parser were. */
  private readonly _docNames = new WeakMap<
    Document,
    { at: string; answer: string }
  >();

  /**
   * A document's supported property names (HTML 3.1.5) and what each
   * names, in tree order: an `embed`, a `form`, an `iframe`, an `img` or an
   * `object` by a `name` that is not empty, an `object` by its `id`, and an
   * `img` by its `id` where it has a `name` as well. Answered as
   * `name\u0001ids` entries joined by `\u0002`, the ids by commas, and
   * nothing where it has none, which most documents are. The realm keeps
   * the answer until a list would read again (`docNamesOf`). "Exposed" is
   * left out, as the browsers and WPT's `nameditem-names.html` leave it.
   */
  private _documentNames(doc: Document): string {
    const at = `${edits}:${treeGeneration()}`;
    const kept = this._docNames.get(doc);
    if (kept?.at === at) return kept.answer;
    const names = new Map<string, Element[]>();
    const add = (key: string | undefined, el: Element): void => {
      if (!key) return;
      const list = names.get(key);
      if (!list) names.set(key, [el]);
      else if (list[list.length - 1] !== el) list.push(el);
    };
    for (const el of elementsIn(doc, (el) => DOCUMENT_NAMED.has(el.name))) {
      if (isForeign(el)) continue;
      // an element's `id` ahead of its `name`, as the browsers list them
      const { id, name } = el.attribs;
      if (el.name === 'object' || (el.name === 'img' && name)) add(id, el);
      add(name, el);
    }
    const parts: string[] = [];
    for (const [key, els] of names) {
      parts.push(`${key}\u0001${els.map((el) => this.idOf(el)).join(',')}`);
    }
    const answer = parts.join('\u0002');
    this._docNames.set(doc, { at, answer });
    return answer;
  }

  /**
   * What a change did to slot assignment, once a page listens for it: each
   * shadow root it can have moved — a host's whose children changed, the
   * tree's a slot was put in, taken out or renamed in, a host's whose
   * child took another `slot` — has its slots compared with what was last
   * seen of them, and a slot assigned other nodes, or none, is signalled.
   * So is a slot whose children changed while it is assigned nothing,
   * since its fallback is what it shows (DOM 4.2.2.4 and 4.2.3, the
   * insertion and removal steps).
   */
  private _slotsMoved(node: AnyNode, change?: HtmlChange): void {
    if (change?.type === 'characterData' || change?.type === 'shadowRoot') {
      return;
    }
    if (
      change?.type === 'attributes' &&
      change.attributeName !== 'slot' &&
      change.attributeName !== 'name'
    ) {
      return;
    }
    const roots: ShadowRoot[] = [];
    const add = (root: ShadowRoot | null | undefined): void => {
      if (root && !roots.includes(root)) roots.push(root);
    };
    const around = (n: AnyNode): ShadowRoot | null =>
      n instanceof ShadowRoot ? n : shadowRootAround(n);
    if (!change) {
      add(around(node));
    } else if (change.type === 'childList') {
      if (node instanceof Element) add(shadowRootOf(node));
      add(around(node));
    } else if (change.type === 'attributes') {
      if (change.attributeName === 'slot') {
        const parent = node.parent;
        if (parent instanceof Element) add(shadowRootOf(parent));
      } else if (
        change.attributeName === 'name' &&
        node instanceof Element &&
        node.name === 'slot'
      ) {
        add(around(node));
      }
    }
    // the host's changes move no tree's generation, which what a root
    // assigned is kept by: they go through domutils
    for (const root of roots) root.forgetAssignment();
    if (!this._slotsWatched) return;
    for (const root of roots) {
      const was = this._slotsTold.get(root);
      const now = root.assignment();
      for (const [slot, nodes] of now) {
        const before = was?.get(slot) ?? [];
        if (
          before.length !== nodes.length ||
          before.some((n, i) => n !== nodes[i])
        ) {
          this._signalSlot(slot);
        }
      }
      if (was) {
        for (const [slot, nodes] of was) {
          if (nodes.length && !now.has(slot)) this._signalSlot(slot);
        }
      }
      this._slotsTold.set(root, now);
    }
    if (
      change?.type === 'childList' &&
      node instanceof Element &&
      node.name === 'slot'
    ) {
      const root = shadowRootAround(node);
      if (root && !root.assignedTo(node).length) this._signalSlot(node);
    }
  }

  private _signalSlot(slot: Element): void {
    if (!this._signalSlots.includes(slot)) this._signalSlots.push(slot);
  }

  /** A page came to listen for `slotchange`, or its script attached a
   *  shadow root: what each shadow root of the document is assigned now is
   *  what a later change is compared with. */
  private _watchSlots(): void {
    if (this._slotsWatched) return;
    this._slotsWatched = true;
    const walk = (parent: ParentNode): void => {
      for (const el of elementsIn(parent, (e) => !!shadowRootOf(e))) {
        const root = shadowRootOf(el)!;
        this._slotsTold.set(root, root.assignment());
        walk(root);
      }
    };
    walk(this.document);
  }

  private _tell(node: AnyNode, change: HtmlChange): void {
    this._slotsMoved(node, change);
    // what a document rule matches may have moved
    if (this._ruleSets.size) this._speculateSoon();
    // a query after it asks of the tree as it is now, ahead of the flush
    controlsMoved();
    // and so does the page's base URL, which a `<base>` may have changed
    if (change.type !== 'characterData') this._pageBase = null;
    // what can change a window's names; a text's change cannot
    if (
      change.type === 'childList' ||
      (change.type === 'attributes' &&
        (change.attributeName === 'id' || change.attributeName === 'name'))
    ) {
      edits += 1;
    }
    // up to the document it is in, through the host of a shadow tree
    let at: AnyNode = node;
    for (;;) {
      while (at.parent) at = at.parent;
      if (!(at instanceof ShadowRoot) || !at.host) break;
      at = at.host;
    }
    // An attribute written the value it had changes nothing drawn, and a
    // page that writes one at every frame (Webflow keeps `--extra--nav-min-
    // width` on the root's `style`) was a restyle and a layout of the whole
    // document each time. Its observers still hear it (`_changed`).
    if (
      change.type === 'attributes' &&
      change.oldValue !== null &&
      change.oldValue !== undefined &&
      change.attributeName !== undefined &&
      !SAME_VALUE_STATEFUL.has(change.attributeName) &&
      (change.target as Element).attribs?.[change.attributeName] ===
        change.oldValue
    ) {
      return;
    }
    // A node in no document — what a script builds before it puts it in —
    // changes nothing drawn, and the change that puts it in is told with
    // all it holds. Told, they were most of a change: a webmail page's
    // list builds thirty messages, a thousand elements, apart and puts
    // them in, and the records of the building passed what a change is
    // told as (`CHANGES_TOLD`), so the whole page was styled and built
    // again, three seconds, at every page of messages a scroll loaded.
    if (!this._isDocument(at)) return;
    const doc = at as Document;
    if (doc === this.document) {
      this._changes.push(change);
      return;
    }
    if (this._s.drawn.has(doc)) {
      let list = this._s.changes.get(doc);
      if (!list) this._s.changes.set(doc, (list = []));
      list.push(change);
      // and a frame's style worked out here for the page realm reads it
      // (`_frameStyle`) as it reads one nothing draws
      this._s.foreignChanges += 1;
      return;
    }
    this._s.foreignChanges += 1;
    // no view draws it: where that is because it is shown as a picture, the
    // picture no longer says what the document does
    if (this._xml.has(doc)) this._goLive(doc);
  }

  /** A record queued for each observer interested in it: one watching the
   *  target, or an ancestor with `subtree`, for what it asked to see — with
   *  the old value only where it asked for that (DOM 4.3.2). */
  private _queue(target: AnyNode, record: Mutation): void {
    const interested = new Map<Observer, string | null>();
    for (let at: AnyNode | null = target; at; at = at.parent) {
      for (const observer of this._observers.values()) {
        const options = observer.on.get(at);
        if (!options || (at !== target && !options.subtree)) continue;
        if (record.type === 'attributes') {
          if (!options.attributes) continue;
          const filter = options.attributeFilter;
          if (filter && !filter.includes(record.attributeName!)) continue;
        } else if (record.type === 'characterData') {
          if (!options.characterData) continue;
        } else if (!options.childList) continue;
        const old =
          (record.type === 'attributes' && options.attributeOldValue) ||
          (record.type === 'characterData' && options.characterDataOldValue);
        if (old) interested.set(observer, record.oldValue);
        else if (!interested.has(observer)) interested.set(observer, null);
      }
    }
    for (const [observer, oldValue] of interested) {
      observer.queue.push({ ...record, oldValue });
    }
  }

  /** A `<style>`'s rules as CSSOM has them: read from its text the first
   *  time they are asked for, and kept as the page edits them. */
  private _sheetOf(el: Element): SheetState {
    let state = this._sheets.get(el);
    // a `<link>`'s rules are the sheet it brought in, which only the
    // document has, and which arrives after the element does: read again
    // where it is new, until the page edits a rule of it
    const linked = tagOf(el) === 'link' ? this._linkedText(el) : undefined;
    if (
      !state ||
      (linked !== undefined && !state.edited && state.from !== linked)
    ) {
      state = {
        rules: cssRulesOf(linked ?? DomUtils.textContent(el)),
        version: (this._s.sheetVersion += 1),
        from: linked,
      };
      this._sheets.set(el, state);
    }
    return state;
  }

  /** The text the document parsed for a `<link>`'s sheet, '' where it has
   *  none (not in yet, refused, or no document draws it). */
  private _linkedText(el: Element): string {
    const view = this._drawing(el);
    const sheet = view?.styleSheets?.().find((s) => s.element === el);
    return sheet?.text ?? '';
  }

  /** A page set a `<style>`'s text: its sheet is that text's now, and the
   *  rules it inserted before are gone, as CSSOM has them. */
  private _sheetText(node: AnyNode): void {
    if (!(node instanceof Element) || !this._sheets.has(node)) return;
    this._sheets.delete(node);
    this._sheetsChanged.delete(node);
  }

  /**
   * The rules a page inserted into a `<style>` or deleted from it, written
   * as the element's text, so that `<Html>`, which reads a sheet from its
   * text, draws them. A browser leaves the text as it was; here a page
   * that reads it back after an edit reads the rules, which is what keeps
   * the edit, and no observer is told, since a sheet's edit is no change
   * to the tree. Once a flush, so a library that inserts a rule at a time
   * — styled-components, emotion — writes the text once a task.
   */
  private _writeSheets(): void {
    for (const el of this._sheetsChanged) {
      const state = this._sheets.get(el);
      if (!state) continue;
      // a `<link>`'s sheet is not its text: what a page edits of it is kept
      // beside the element, for the `href` its sheet came from, and the
      // cascade reads it in place of what was fetched (`editedLinkSheet`).
      // A timeline that sizes its days with `insertRule` into the first
      // sheet, a `<link>`'s, had its days as wide as their labels.
      if (tagOf(el) === 'link') {
        if (setEditedLinkSheet(el, state.rules.join('\n'))) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-sheet-edited',
          });
        }
        continue;
      }
      // what the policies said of the sheet as it was, which holds for what
      // CSSOM makes of it (`_styleAllowed`)
      const before = this._policed(el)
        ? this._styleAllowed(el, DomUtils.textContent(el), 'style')
        : true;
      const removed = el.children.slice();
      for (const kid of removed) DomUtils.removeElement(kid);
      const written = new Text(state.rules.join('\n'));
      DomUtils.appendChild(el, written);
      const asked = this._styleAsked.get(el);
      if (asked) {
        asked.text = written.data;
        asked.allowed = before;
      }
      this._tell(el, {
        type: 'childList',
        target: el,
        addedNodes: [written],
        removedNodes: removed,
      });
    }
    this._sheetsChanged.clear();
  }

  // --- frames ---------------------------------------------------------------
  //
  // An `<iframe>` holds a document of its own, which a page reads and
  // writes and asks styles of, and which nothing here draws: it starts as
  // `about:blank`'s, and where its `src` is the page's own origin it is
  // loaded through the browser's network as it goes into the document —
  // HTML parsed, text in a `<pre>`, an image in an `<img>`, as a browser
  // shows them — and the frame hears `load`. Another origin's is never
  // read: its frame has no `contentDocument`, as a browser keeps it from
  // the page, and hears `load` all the same. Acid3's tests make their
  // documents in its `selectors` frame.

  /**
   * A frame sent to an address, which its `src` does not say until it
   * changes: by its window's `location`, or by a link or a form whose
   * target names it (`navigableFor`), with the form's POST where it posts.
   * A frame of another origin is sent there and nothing of it is loaded, as
   * no frame of another origin's is here, so a tracking pixel's POST into a
   * hidden frame is never sent.
   */
  navigateFrame(
    frame: Element,
    url: string,
    post: FramePost | null,
    /** The referrer policy of the link that sent it there, where one did:
     *  the navigation is made under it rather than the frame's own. */
    referrerPolicy = '',
    /** A reload, or a step to an entry of another of the frame's
     *  documents: that document loaded, whatever fragment its address has
     *  (HTML 7.4.2.2, "navigate to a fragment" is neither's). '' for a
     *  navigation to an address. */
    how: '' | 'reload' | 'traverse' = '',
    /** What sent it there, where that is the frame's own document and not
     *  this one, which its referrer is made from (`_frameReferrer`): the
     *  document, whose address and policy are read here, or what a document
     *  that runs in a realm of its own says of itself, its address as it
     *  stands — after a `pushState` — and its policy. */
    source: Document | FrameSource | null = null,
  ): void {
    if (!this._loadsFrame(frame)) return;
    // a `javascript:` URL loads nothing: its script runs in the document the
    // frame shows
    if (/^javascript:/i.test(url)) {
      this._javascriptSent(frame, url);
      return;
    }
    // to a fragment of the document a frame of this realm's shows, with no
    // realm of its own: the same document, at its new address, which the
    // view that draws it takes its `:target` and its scroll from (HTML
    // 7.4.2.3.3, "navigate to a fragment")
    const doc = this._frames.get(frame);
    const at = this._frameAt.get(frame);
    if (
      !how &&
      !post &&
      doc &&
      at &&
      !this._s.realms.has(doc) &&
      url.includes('#') &&
      url.split('#')[0] === at.split('#')[0]
    ) {
      this._frameAt.set(frame, url);
      this._s.framesChanged();
      return;
    }
    this._frameNavigated.set(frame, referrerPolicyOf(referrerPolicy));
    // what the referrer is made from, read before the frame lets the
    // document go
    if (source instanceof Document) {
      this._frameSources.set(frame, {
        url:
          this._originOfDocument(source) === 'null'
            ? null
            : this._documentUrl(source) || null,
        policy: this.referrerPolicyOfDocument(source),
      });
    } else if (source) this._frameSources.set(frame, source);
    else this._frameSources.delete(frame);
    this._carryStorageAccess(frame, url, source, how === 'reload');
    this._frameDocument(frame);
    this._frameSent.set(frame, url === 'about:blank' ? null : url);
    // an `about:blank` takes the origin and the base URL of the document
    // that sent the frame there, as they are now (HTML 7.4.2.2, "navigate":
    // the initiator origin snapshot and the about base URL): the frame's own
    // document, else that of the realm whose code is running, which may be
    // another window's that reached into this one's frames
    if (/^about:blank(?:[?#]|$)/i.test(url) && how) {
      // a reload of a blank, or a step back to one, is of the origin it
      // was navigated to with (HTML 7.4.6.2: the entry's document state
      // keeps it), not of whichever realm's code asked for the step: a
      // frame of another origin's `history.back()` made the blank its own
      const kept = this._blankInitiated.get(frame);
      if (kept) this._blankInitiators.set(frame, kept);
      else this._blankInitiators.delete(frame);
    } else if (/^about:blank(?:[?#]|$)/i.test(url)) {
      const by =
        source instanceof Document
          ? { host: this as DomHost, doc: source }
          : (() => {
              const running = incumbentEntries();
              const host = (running && ENTRY_HOSTS.get(running)) || this;
              return { host, doc: host.document };
            })();
      const initiator = {
        origin: by.host._originOfDocument(by.doc),
        base: by.host._documentBase(by.doc),
        root: by.host._originRoot(by.doc),
      };
      this._blankInitiators.set(frame, initiator);
      this._blankInitiated.set(frame, initiator);
    } else this._blankInitiators.delete(frame);
    this._loadFrame(frame, true, post);
  }

  /**
   * A frame sent to an address by this document — its `location`, a link or
   * a form whose target names it, `window.open()` — rather than by its own.
   * Where the frame's document runs in a realm of its own, that realm hears
   * it first, a task later, as a navigation of its window that a document of
   * this one's origin asked for (HTML 7.4.2.2, "navigate"): a fragment is its
   * own to go to, and `navigate` is told of another document only where this
   * one is of its origin. What it lets go on is loaded as any address is.
   */
  navigateFrameFrom(
    frame: Element,
    url: string,
    post: FramePost | null,
    referrerPolicy = '',
    /** The frame's own document, where it is what asked: what its
     *  referrer is made from, rather than this one. */
    source: Document | null = null,
  ): void {
    const doc = this._frames.get(frame);
    if (!doc || !this._s.realms.has(doc) || !this.windows) {
      this.navigateFrame(frame, url, post, referrerPolicy, '', source);
      return;
    }
    setTimeout(() => {
      if (this._disposed) return;
      // a frame that has gone on to another document since is sent there
      // as an address
      const said =
        this._frames.get(frame) === doc && this._loadsFrame(frame)
          ? this.windows?.navigateFrame(this.idOf(frame), url, !!post)
          : undefined;
      if (said !== 'done') this.navigateFrame(frame, url, post, referrerPolicy);
    }, 0);
  }

  /** Whether two documents of one origin are of one origin-domain (HTML
   *  7.1.1): neither set `document.domain`, or both set it the same. */
  private _sameOriginDomain(a: Document, b: Document): boolean {
    return a === b || this._domainOf(a) === this._domainOf(b);
  }

  /** The document whose origin a document has (HTML 7.1.1): an
   *  `about:blank` or `about:srcdoc` frame's is the document's around it,
   *  its `document.domain` and all, unless its sandbox gave it an origin of
   *  its own, and a popup's `about:blank` is its creator's
   *  (`creatorDocument`); any other document's is its own. */
  private _originRoot(doc: Document): Document {
    return this._originWalk(doc).root;
  }

  /** `_originRoot`'s walk, with the blank another document navigated to
   *  that it went by, where it went by one: whose origin is that document's
   *  as it was (`blankInitiators`), and whose root is that document's. */
  private _originWalk(doc: Document): {
    root: Document;
    initiated: BlankInitiator | null;
  } {
    let at = doc === this.document ? (this.creatorDocument ?? doc) : doc;
    for (let depth = 0; depth < 64; depth++) {
      const frame = this._frameOf.get(at);
      if (!frame) break;
      const url = this._frameAt.get(frame) ?? 'about:blank';
      if (!/^about:(?:blank|srcdoc)(?:[?#]|$)/i.test(url)) break;
      if ((this._s.sandboxes.get(at) ?? 0) & SB_ORIGIN) break;
      const initiated = this._s.blankInitiators.get(at);
      if (initiated) return { root: initiated.root, initiated };
      const around = documentHolding(frame);
      if (!around) break;
      at = around;
    }
    return { root: at, initiated: null };
  }

  /** What `document.domain` was set to on a document, or on the one whose
   *  origin it has, or null where neither set it. */
  private _domainOf(doc: Document): string | null {
    return this._s.domains.get(this._originRoot(doc)) ?? null;
  }

  /** This document's `document.domain`, where it was set (`_domainOf`). */
  get domain(): string | null {
    return this._domainOf(this.document);
  }

  /** The origin of a document of this realm's: its own, or where the frame
   *  that shows it loaded it from, which is its own for one no frame shows. */
  private _originOfDocument(doc: Document): string {
    const { root, initiated } = this._originWalk(doc);
    if (initiated) return initiated.origin;
    if (root === this.document || !this._frameOf.get(root)) {
      return this._origin();
    }
    if ((this._s.sandboxes.get(root) ?? 0) & SB_ORIGIN) return 'null';
    return originOf(this._documentUrl(root)) || 'null';
  }

  /** What `document.domain` reads of a document (HTML 7.5.2): the domain
   *  it was set to, else its origin's host; '' for an opaque origin. */
  private _effectiveDomain(doc: Document): string {
    const origin = this._originOfDocument(doc);
    if (origin === 'null') return '';
    try {
      return this._domainOf(doc) ?? new URL(origin).hostname;
    } catch {
      return '';
    }
  }

  /**
   * `document.domain` set on a document of this realm's (HTML 7.5.2, the
   * setter's steps from its sandbox on): why it may not, where it may not —
   * a sandbox, an opaque origin, or a value that is neither its effective
   * domain nor a registrable domain suffix of it (`registrableSuffix`) —
   * and '' where it may, and is kept on the document whose origin it is
   * (`_originRoot`), and the realms of the page now of one origin-domain
   * with each other linked, and those no longer unlinked
   * (`WindowOps.domainChanged`). The host's to decide and never the
   * facade's: it is what another origin's global is handed over on.
   */
  private _setDomain(
    doc: Document,
    value: string,
  ): '' | 'sandboxed' | 'opaque' | 'suffix' {
    if (this._s.sandboxes.get(doc) ?? 0) return 'sandboxed';
    const origin = this._originOfDocument(doc);
    if (origin === 'null') return 'opaque';
    // only a document of this realm's origin is its to set: a realm that
    // came by another origin's document could otherwise relax it for it
    if (doc !== this.document && origin !== this._origin()) return 'opaque';
    let host: string;
    try {
      host = this._domainOf(doc) ?? new URL(origin).hostname;
    } catch {
      return 'opaque';
    }
    // the list is asked for the first time a page sets it, and a
    // `CookieJar`'s last label stands in until it is in
    if (publicSuffixNow() === undefined) void publicSuffixList();
    const domain = registrableSuffix(value, host);
    if (domain === null) return 'suffix';
    // an origin-keyed agent cluster's documents keep their origin's domain
    // whatever they set (HTML 7.5.2, the setter's step 6)
    if (this._cluster.originKeyed) return '';
    this._s.domains.set(this._originRoot(doc), domain);
    this.windows?.domainChanged();
    return '';
  }

  /**
   * Whether this document and another realm's are of one origin-domain
   * (HTML 7.1.1, "same origin-domain"): of one scheme with one
   * `document.domain` set on both, whatever their ports, or of one origin
   * with it set on neither. A realm is handed another's global on it
   * (`./popups.ts`), and a node (`takeNode`): decided of what the host
   * keeps, never in the facade, whose every builtin a page may replace.
   */
  sameOriginDomainWith(other: DomHost): boolean {
    const a = this._origin();
    const b = other._origin();
    const mine = this.domain;
    const theirs = other.domain;
    if (mine === null && theirs === null) {
      return (
        a === b && (a !== 'null' || this.opaqueOrigin === other.opaqueOrigin)
      );
    }
    return (
      mine === theirs &&
      a !== 'null' &&
      b !== 'null' &&
      a.slice(0, a.indexOf(':')) === b.slice(0, b.indexOf(':'))
    );
  }

  /** The documents `javascript:` URLs' strings made, each for the frame
   *  that shows it next, with the address it is at (`_loadFrame`). */
  private _frameWritten = new Map<Element, { html: string; url: string }>();

  /**
   * A frame of this realm's sent to a `javascript:` URL — by its `src`, or
   * by this document's `location`, link or form: the URL's script runs in
   * the document the frame shows, where it is of one origin-domain with the
   * one around the frame (HTML, "navigate to a `javascript:` URL"), a task
   * later — in this realm where that document has none of its own, and in
   * its own where it has. Nothing is loaded for it.
   */
  private _javascriptSent(frame: Element, url: string): void {
    // the policies of the document that sent it hold its script to
    // `script-src-elem`, as inline script whose text is the URL (CSP 3,
    // 4.2.4)
    this.cspScan(frame);
    // its text decoded, as the engines hash it
    let source = url;
    try {
      source = decodeURIComponent(url);
    } catch {
      // as it is
    }
    if (!this.csp.inline('navigation', source, '', frame)) return;
    const doc = this._frames.get(frame);
    const holder = documentHolding(frame);
    if (!doc || !this._reaches(frame)) return;
    if (holder && !this._sameOriginDomain(holder, doc)) return;
    const realm = this._s.realms.has(doc);
    // and none where a form's submission planned for the frame since takes
    // its place (`framePlanned`)
    const serial = this._frameLoads.get(frame);
    // never from inside the op that sent it, and before the document's
    // `load`, which waits for it (`navigateToJavascript`)
    this.onLoadDelayed?.(true);
    setTimeout(() => {
      try {
        if (this._disposed || this._frames.get(frame) !== doc) return;
        if (this._frameLoads.get(frame) !== serial) return;
        if (realm) this.windows?.navigateFrame(this.idOf(frame), url, false);
        else this.entries?.call('__javascriptUrl', [this.idOf(frame), url]);
      } finally {
        this.onLoadDelayed?.(false);
      }
    }, 0);
  }

  /**
   * The document a `javascript:` URL's string makes (HTML, "evaluate a
   * `javascript:` URL"), put in the place of the one a frame of this realm's
   * shows: HTML, at that one's address, a task later as any document is
   * put in, its `load` told.
   */
  private _javascriptFrame(frame: Element, html: string): void {
    if (!this._loadsFrame(frame)) return;
    this._frameWritten.set(frame, {
      html,
      url: this._frameAt.get(frame) ?? 'about:blank',
    });
    this._loadFrame(frame, true);
  }

  /**
   * The address a frame of this realm's goes to as its `src` or `srcdoc`
   * changes, where its window's `navigation` is to hear of it first (HTML
   * 7.4.2.2, "navigate": a document of the origin that asked, and no
   * initial `about:blank`): the facade fires `navigate` there and loads the
   * frame with `frameAttributeGo` where nothing kept it. Null where the
   * frame goes there at once — a document of a realm of its own hears its
   * navigation there, and another origin's hears nothing.
   */
  /**
   * A frame whose document this realm does not run — another origin's, or
   * one with a realm of its own — sent elsewhere by its attributes: a step
   * of the joint history, as the frame's own navigation would be
   * (`frameStepped`), since no session here sees the push (HTML 7.4.2.2,
   * "navigate": a push, but from the initial `about:blank`, and a replace
   * where the address is the one it shows and of this document's origin,
   * or where the document it shows has not completely loaded).
   */
  private _attributeStep(frame: Element): void {
    if (frame.name !== 'iframe' && frame.name !== 'frame') return;
    const doc = this._frames.get(frame);
    if (!doc || !this.entries || this._initialBlank.has(doc)) return;
    if (!this._s.realms.has(doc) && this._reaches(frame)) return;
    // and one whose document has not completely loaded yet, through its
    // `load` and its `pageshow`, which `frameLoaded` tells before the frame
    // leaves `_framesLoading`, is a replace, as every browser has it (WPT's
    // replace-before-load)
    if (this._framesLoading.has(frame)) return;
    const raw = (frame.attribs.src ?? '').trim();
    if (/^javascript:/i.test(raw)) return;
    const to =
      frame.name === 'iframe' && 'srcdoc' in frame.attribs
        ? 'about:srcdoc'
        : raw
          ? this._resolve(raw)
          : 'about:blank';
    const at = this._frameAt.get(frame) ?? '';
    if (to === at && this._sameOrigin(to)) return;
    this.frameStepped(frame, 'away', to);
  }

  private _attributeNavigation(frame: Element): string | null {
    if (frame.name !== 'iframe' && frame.name !== 'frame') return null;
    const doc = this._frames.get(frame);
    if (!doc || !this.entries || this._initialBlank.has(doc)) return null;
    if (this._s.realms.has(doc) || !this._reaches(frame)) return null;
    if (frame.name === 'iframe' && 'srcdoc' in frame.attribs) {
      return 'about:srcdoc';
    }
    const raw = (frame.attribs.src ?? '').trim();
    // a `javascript:` one is its script, and fires no `navigate`
    if (/^javascript:/i.test(raw)) return null;
    return raw ? this._resolve(raw) : 'about:blank';
  }

  /** A frame's document, made where it has none: null where it is another
   *  origin's, which the page may not read. */
  private _frameDocument(frame: Element, inserted = false): Document | null {
    let doc = this._frames.get(frame);
    if (!doc) {
      // `about:blank`'s, until what it loads is in
      doc = this._blankFrame(frame);
      this._initialBlank.add(doc);
      this._loadFrame(frame, false, null, inserted);
    }
    return this._reaches(frame) ? doc : null;
  }

  /** A frame's navigable's name: what its windows set, else its element's
   *  `name` (HTML 7.3.1). */
  frameName(frame: Element): string {
    return this._s.frameNames.get(frame) ?? frame.attribs.name ?? '';
  }

  /** Whether a frame's document is of this document's origin: where it was
   *  loaded from, unless its sandbox gave it an origin of its own. */
  private _reaches(frame: Element): boolean {
    const doc = this._frames.get(frame);
    if (doc && (this._s.sandboxes.get(doc) ?? 0) & SB_ORIGIN) return false;
    // a blank another document navigated to is of that one's origin and
    // shares its `document.domain`: reached by the realm whose code asks
    // where that is of one origin-domain with it
    const initiated = doc && this._originWalk(doc).initiated;
    if (doc && initiated) {
      const running = incumbentEntries();
      const asker = (running && ENTRY_HOSTS.get(running)) || this;
      const origin = initiated.origin;
      return (
        origin !== 'null' &&
        origin === asker._originOfDocument(asker.document) &&
        asker._domainOf(asker.document) === this._domainOf(doc)
      );
    }
    return this._sameOrigin(this._frameAt.get(frame) ?? 'about:blank');
  }

  /** Whether a frame's element is in a document of this realm's that a
   *  frame shows, rather than in this realm's own (`nestedFrame`). */
  inFrameDocument(frame: Element): boolean {
    return this._ownerOf(frame) !== this.document;
  }

  /** The flags a document loaded in a frame now has: what the document the
   *  frame is in has, and what its `sandbox` says. An attribute changed after
   *  a load is read at the next (HTML 4.8.5). */
  private _frameSandbox(frame: Element): number {
    const around = this._s.sandboxes.get(this._ownerOf(frame)) ?? 0;
    return frame.name === 'iframe' && frame.attribs.sandbox !== undefined
      ? around | parseSandbox(frame.attribs.sandbox)
      : around;
  }

  /** The origin of each document around a frame of this realm's, nearest
   *  first, for what a document asks of what frames it (`./framing.ts`). */
  ancestorOriginsOf(doc: Document): string[] {
    // a document no frame in a document shows has none: one whose frame was
    // taken out among them, whatever it had
    const parent = this._frameParent(doc);
    const frame = this._s.frameOf.get(doc);
    if (!parent || !frame) return [];
    const kept = this._s.ancestorLists.get(doc);
    if (kept) return kept;
    const parentRealm = this._realmOf(parent);
    const parentOrigin = parentRealm?._originOfDocument(parent) ?? 'null';
    const origin = this._realmOf(doc)?._originOfDocument(doc) ?? 'null';
    const above = parentRealm?.ancestorOriginsOf(parent) ?? [];
    // an `<iframe>`'s `referrerpolicy` alone hides the parent's origin from
    // what it holds, wherever else that origin is in the list: `no-referrer`
    // always, `same-origin` from another origin, as WPT's
    // `location-ancestor-origins` tests have it
    const policy =
      frame.name === 'iframe'
        ? (frame.attribs.referrerpolicy ?? '').trim().toLowerCase()
        : '';
    const masked =
      policy === 'no-referrer' ||
      (policy === 'same-origin' &&
        (origin === 'null' || origin !== parentOrigin));
    const list = masked
      ? ['null', ...above.map((o) => (o === parentOrigin ? 'null' : o))]
      : [parentOrigin, ...above];
    this._s.ancestorLists.set(doc, list);
    return list;
  }

  private _ancestorOrigins(frame: Element): string[] {
    const out: string[] = [];
    let doc: Document | undefined = this._ownerOf(frame);
    // a document of this realm's that has no realm of its own
    while (doc && doc !== this.document) {
      const holder = this._frameOf.get(doc);
      if (!holder) break;
      const flags = this._s.sandboxes.get(doc) ?? 0;
      const at = this._frameAt.get(holder) ?? 'about:blank';
      const blank = BLANK_OR_SRCDOC.test(at);
      out.push(
        flags & SB_ORIGIN
          ? 'null'
          : blank
            ? this.origin
            : originOf(at) || 'null',
      );
      doc = this._ownerOf(holder);
    }
    for (let host: DomHost | null = this; host; host = host.frameParent) {
      out.push(host.origin);
    }
    return out;
  }

  /** A frame that shows another document keeps the focus where it had
   *  it: the focused navigable is the frame's whatever document it shows,
   *  so where the focus was in the one it leaves, or in a frame under it,
   *  it is in the new one, as every engine keeps a focused frame focused
   *  across its navigations. Left on the document that went, the next
   *  `contentWindow.focus()` read it as another top-level window's, and
   *  took nothing (WPT's insertparagraph-in-child-of-html). */
  private _keepFocusIn(frame: Element, doc: Document): void {
    const old = this._frames.get(frame);
    const focused = this._s.focused;
    if (!old || old === doc || !focused) return;
    if (focused !== old && !this._isAbove(old, focused)) return;
    this._s.focused = doc;
    const top = this._topOf(old);
    if (this._s.lastIn.get(top) === focused) this._s.lastIn.set(top, doc);
  }

  /** Each frame's first `about:blank` document, its initial one (HTML
   *  7.3.1), whose navigations a page's `navigation` tells nothing of. */
  private _initialBlank = new WeakSet<Document>();

  /** What a frame sent to `about:blank` takes of the document that sent it
   *  (`navigateFrame`), until its new blank is made (`_loadFrame`). */
  private _blankInitiators = new WeakMap<Element, BlankInitiator>();
  /** What a frame's last navigation to `about:blank` took of its
   *  initiator, which a reload of the blank and a step back to it keep. */
  private _blankInitiated = new WeakMap<Element, BlankInitiator>();

  /** A frame given a new `about:blank` document: its first, or where it
   *  is sent to that address. */
  private _blankFrame(frame: Element): Document {
    const doc = this._documentOf('');
    // in quirks mode, as a new browsing context's first document is (HTML
    // 7.3.1.2)
    setQuirksDocument(doc, true);
    this._keepFocusIn(frame, doc);
    this._frames.set(frame, doc);
    this._frameOf.set(doc, frame);
    this._takeContainer(frame, doc);
    this._s.sandboxes.set(doc, this._frameSandbox(frame));
    this._frameAt.set(frame, 'about:blank');
    this._s.frameList.add(frame);
    this._s.framesChanged();
    return doc;
  }

  /** Whether an address is the page's own origin's: `about:blank` is the
   *  origin of the document that made it (HTML 7.1.1). */
  private _sameOrigin(url: string): boolean {
    // with a query or a fragment as much as without: a fragment a frame's
    // `location.hash` or `pushState` gave its blank is still that blank
    if (BLANK_OR_SRCDOC.test(url)) return true;
    // an opaque origin is no other, a `file:` page's frame included, as
    // Chromium and Firefox have them
    const origin = this._origin();
    return origin !== 'null' && originOf(url) === origin;
  }

  /**
   * Whether an attribute set (`set`) or removed sends a frame that has a
   * document to the one its attributes now name (HTML 4.8.5, "process the
   * iframe attributes"): an iframe's `srcdoc` set, changed or removed, and
   * a frame's `src` where it has no `srcdoc`, which shows the document it
   * holds whatever the `src`; an `<object>`'s `data` set. A playground's
   * React gives an `<iframe>` the server rendered its `srcdoc` after the
   * frame had its first `about:blank`, and the frame stayed blank.
   */
  private _sendsFrame(el: Element, name: string, set: boolean): boolean {
    if (!this._frames.has(el) || !this._loadsFrame(el)) return false;
    if (el.name === 'object') return set && name === 'data';
    if (name === 'srcdoc') return el.name === 'iframe';
    return name === 'src' && !(el.name === 'iframe' && 'srcdoc' in el.attribs);
  }

  /** The address a frame loads — where its window sent it, else its `src`
   *  — or null for `about:blank`. A `javascript:` one is `about:blank`
   *  too, whose script is not run: core-js's and Tealium's frames are
   *  `javascript:` ones, for a blank document of the page's origin. */
  private _frameSrc(frame: Element): string | null {
    if (this._frameSent.has(frame)) return this._frameSent.get(frame)!;
    const raw = (
      (frame.name === 'object' ? frame.attribs.data : frame.attribs.src) ?? ''
    ).trim();
    if (!raw || raw === 'about:blank' || /^javascript:/i.test(raw)) {
      return null;
    }
    // against the document the frame is in, a frame's of this realm's as
    // much as this one
    return this._resolve(raw, frame);
  }

  /**
   * The `<iframe>`s whose navigation waits to come near what can be seen
   * (HTML's lazy load resumption steps), each with what it began to wait
   * with: asked again after each paint (`lazyFramesPainted`), and resumed by
   * the viewport, or by `loading` turning eager.
   */
  private _lazyFrames = new Map<Element, () => void>();

  /**
   * The frames' documents of this realm's, with no realm of their own,
   * owed their scroll to the fragment, in the task after their frame's
   * `load` (`_loadFrame`). One a script scrolls first — a scroll
   * container in it, or its viewport — is owed it no more: HTML waits to
   * scroll to the fragment until the user agent "has reason to believe the
   * user is no longer interested", and Chromium drops a fragment anchor at
   * an explicit scroll of the frame. A page that read the frame in its
   * `onload` and scrolled it had the scroll undone a task later, the
   * container taken back to the fragment's element (WPT's
   * `layout-follows-focused-targeted-block`).
   */
  private readonly _fragmentOwed = new WeakSet<Document>();

  /**
   * Whether an `<iframe>`'s navigation waits to be near the viewport (HTML
   * 4.8.5, "process the iframe attributes", and the "will lazy load element
   * steps"): one whose `loading` is `lazy`, in a document whose scripts run,
   * sent to what its `srcdoc` holds or its `src` names, but for the
   * `about:blank` it is put in at. It keeps the address its `src` resolved
   * to, the referrer policy and the blob it read as it began to wait, and
   * holds the document's `load` only for as long as the view does not say
   * it is far (`lazyNear`), as an iframe in view loads before the page does:
   * one below it does not hold it at all. It goes at the next paint, never
   * in the change that sent it, as HTML's lazy load intersection observer
   * is told at a rendering update.
   */
  private _waitsLazily(
    frame: Element,
    navigated: boolean,
    post: FramePost | null,
  ): boolean {
    this._lazyFrames.delete(frame);
    if (
      frame.name !== 'iframe' ||
      post ||
      this._frameSent.has(frame) ||
      this._frameWritten.has(frame) ||
      !lazyFrame(frame) ||
      // the view this realm is lent is its own document's, which is all it
      // can say is near; a frame's document with no realm of its own has a
      // view of its own, and its frames load as they did
      this._ownerOf(frame) !== this.document ||
      (this._s.sandboxes.get(this.document) ?? 0) & SB_SCRIPTS
    ) {
      return false;
    }
    const raw = (frame.attribs.src ?? '').trim();
    if (frame.attribs.srcdoc === undefined) {
      if (!raw) return false;
      if (!navigated && /^about:blank(?:[?#]|$)/i.test(raw)) return false;
    }
    // never at once, even in view: the lazy load observer is told at a
    // rendering update, after the change that sent it
    const near = this._seams.handle.lazyNear?.(frame);
    if (near === undefined) return false;
    // what was on its way is dropped: the frame goes where it is sent last
    this._frameLoads.set(frame, (this._frameLoads.get(frame) ?? 0) + 1);
    if (near === false) this._frameDone(frame);
    else this._framesLoading.add(frame);
    const src = this._frameSrc(frame);
    const policy = referrerPolicyOf(frame.attribs.referrerpolicy);
    const blob = src && /^blob:/i.test(src) ? this._blobResponse(src) : null;
    // a `javascript:` one runs its script as it resumes, as a navigation
    const script =
      frame.attribs.srcdoc === undefined && /^javascript:/i.test(raw);
    this._lazyFrames.set(frame, () => {
      this._lazyFrames.delete(frame);
      if (src) this._frameNavigated.set(frame, policy);
      this._loadFrame(frame, navigated || script, null, false, { src, blob });
    });
    return true;
  }

  /** A paint: each lazy `<iframe>` near what can be seen now goes where it
   *  was waiting to, and one known to be far holds the page's `load` no
   *  longer. */
  lazyFramesPainted(): void {
    for (const [frame, resume] of [...this._lazyFrames]) {
      if (!this._loadsFrame(frame)) {
        this._lazyFrames.delete(frame);
        this._frameDone(frame);
        continue;
      }
      const near = this._seams.handle.lazyNear?.(frame);
      if (near === undefined || near) resume();
      else if (near === false) this._frameDone(frame);
    }
  }

  /** A `loading` attribute changed: a lazy `<iframe>` that waits and is now
   *  eager goes where it was waiting to (HTML 2.5.7, its attribute change
   *  steps). */
  private _lazyLoadingChanged(frame: Element): void {
    if (!lazyFrame(frame)) this._lazyFrames.get(frame)?.();
  }

  /**
   * A frame navigated to what its `src` names: fetched, made a document of
   * its own — HTML parsed, XML parsed as XML (an SVG drawing, XHTML), an
   * image in an `<img>`, text in a `<pre>`, as a browser shows each — its
   * scripts run, and its `load` told. A navigation is a new document, put
   * in the frame once it is in; one the frame has gone on from by then is
   * dropped. One to `about:blank` is a new blank document, where it is a
   * navigation and not the frame's first document (`navigated`), and one
   * to another origin is there at once, since nothing of it is loaded.
   */
  private _loadFrame(
    frame: Element,
    navigated = false,
    post: FramePost | null = null,
    /** Whether the frame is being put in the document: an `<iframe>` with
     *  nothing to load hears its `load` there and then. */
    inserted = false,
    /** What a lazy `<iframe>`'s navigation was waiting with, as it resumes:
     *  its address and what it read, as they were when it began to wait. */
    resumed: LazyFrame | null = null,
  ): void {
    if (!resumed && this._waitsLazily(frame, navigated, post)) return;
    // what the document it brings may use is what the frame said as its
    // navigation began, whatever a page sets after (Permissions Policy 9.4)
    this._s.startedContainers.set(frame, this._containerAttributes(frame));
    const serial = (this._frameLoads.get(frame) ?? 0) + 1;
    this._frameLoads.set(frame, serial);
    this._framesLoading.add(frame);
    const loaded = (): void => {
      if (this._disposed || !this.entries) return;
      if (this._frameLoads.get(frame) !== serial) return;
      // a document of this realm's that has no realm of its own is scrolled
      // to its fragment by this one ("try to scroll to the fragment"), in a
      // task after its frame's `load`, as Chromium's fragment anchor scrolls
      // at the rendering update after it: a page that reads the frame in its
      // `onload` finds it where it was laid out (WPT's
      // `layout-follows-focused-targeted-block`). It is owed before the
      // `load` is told, so that a scroll the page's `onload` makes there
      // takes it back (`_fragmentOwed`).
      const doc = this._frames.get(frame);
      const at = this._frameAt.get(frame) ?? '';
      const owed =
        doc && !this._s.realms.has(doc) && at.includes('#') ? doc : null;
      if (owed) this._fragmentOwed.add(owed);
      this.entries.call('__fire', [this.idOf(frame), 'load']);
      this._frameDone(frame);
      if (owed) {
        setTimeout(() => {
          if (this._disposed || !this.entries) return;
          if (this._frames.get(frame) !== owed) return;
          if (!this._fragmentOwed.delete(owed)) return;
          this.entries.call('__fragment', [this.idOf(owed), at]);
        }, 0);
      }
    };
    // a document a `javascript:` URL's string made, at the address of the
    // document it takes the place of (HTML, "evaluate a `javascript:` URL")
    const written = this._frameWritten.get(frame);
    if (written) {
      this._frameWritten.delete(frame);
      setTimeout(() => {
        if (this._disposed || this._frameLoads.get(frame) !== serial) return;
        const sandbox = this._frameSandbox(frame);
        this._frameLoaded(
          frame,
          this._documentOf(
            written.html,
            true,
            !!this._seams.drawsFrames,
            false,
            !(sandbox & SB_SCRIPTS),
          ),
          written.url,
          'text/html',
          !(sandbox & (SB_SCRIPTS | SB_ORIGIN)),
          loaded,
          sandbox,
        );
      }, 0);
      return;
    }
    // a frame sent to a `javascript:` URL by its `src` runs the URL's script
    // in the document it shows, which stays where it comes to nothing
    // (HTML 7.4.2.2, "navigate"); its first one is still `about:blank`
    const raw = this._frameSent.has(frame)
      ? null
      : ((frame.name === 'object' ? frame.attribs.data : frame.attribs.src) ??
        '');
    // an `<object>`'s `data` is fetched, and a `javascript:` URL is a
    // network error to a fetch: it shows its fallback, and hears no `load`
    // (HTML 4.8.7, "determine what the object element represents")
    if (
      frame.name === 'object' &&
      raw !== null &&
      /^javascript:/i.test(raw.trim())
    ) {
      this._frameDone(frame);
      return;
    }
    if (navigated && raw !== null && /^javascript:/i.test(raw.trim())) {
      this._frameDone(frame);
      this._javascriptSent(frame, this._resolve(raw.trim()));
      return;
    }
    // and by its first one too, which still shows its `about:blank` and
    // tells its `load` (HTML 4.8.5, "process the iframe attributes": a
    // `javascript:` URL is navigated to whether or not it is the first)
    if (
      !navigated &&
      frame.name !== 'object' &&
      raw !== null &&
      /^javascript:/i.test(raw.trim()) &&
      this._frames.has(frame)
    ) {
      this._javascriptSent(frame, this._resolve(raw.trim()));
      this._javascriptFirst.set(frame, serial);
    }
    // an `<iframe srcdoc>` shows the document its attribute holds, before
    // any `src` (HTML 4.8.5), until something sends it elsewhere
    const srcdoc =
      frame.name === 'iframe' && !this._frameSent.has(frame)
        ? frame.attribs.srcdoc
        : undefined;
    if (srcdoc !== undefined) {
      setTimeout(() => {
        if (this._disposed || this._frameLoads.get(frame) !== serial) return;
        const sandbox = this._frameSandbox(frame);
        this._frameLoaded(
          frame,
          this._documentOf(
            srcdoc,
            true,
            !!this._seams.drawsFrames,
            true,
            !(sandbox & SB_SCRIPTS),
          ),
          'about:srcdoc',
          'text/html',
          !(sandbox & (SB_SCRIPTS | SB_ORIGIN)),
          loaded,
          sandbox,
        );
      }, 0);
      return;
    }
    let src = resumed ? resumed.src : this._frameSrc(frame);
    // and so does one whose `data` is no URL, before anything asks of it
    if (frame.name === 'object' && src && !resumed && !parsesAsUrl(src)) {
      this._objectFailed(frame);
      return;
    }
    // a frame is never its own document's address again, which would hold
    // the page in itself without end (HTML 7.8.1, the iframe's "process the
    // iframe attributes", an ancestor's URL)
    if (src && src.split('#')[0] === this.url.split('#')[0]) src = null;
    // sent securely where its document's policies upgrade insecure requests,
    // a frame's navigation as much as a subresource (Upgrade Insecure
    // Requests, 4.1: a nested browsing context's)
    if (src) {
      this.cspScan(frame);
      src = this.csp.upgrade(src);
    }
    // nor one its document's policies refuse (`frame-src`, CSP 3, 4.2.4): it
    // shows nothing of what it was sent to, and still hears its `load`
    const destination = frameDestination(frame);
    if (src && !/^about:/i.test(src)) {
      this.cspScan(frame);
      if (!this.csp.request({ url: src, destination }, frame)) src = null;
    }
    // nor, from a secure document, an insecure one (Mixed Content 2, 4.3:
    // a nested navigation is blockable), at the first hop and at each a
    // redirect makes, which `nextHop` below holds to the same
    const mixed = this.prohibitsMixedContent();
    if (src && mixed && insecureUrl(src)) src = null;
    // a frame its document sends on by its `src` keeps its storage access
    // where that document is of the frame's document's site
    if (src && !this._frameSent.has(frame)) {
      this._carryStorageAccess(frame, src, this._ownerOf(frame));
    }
    // read as the address is set, since a page may revoke it as soon as it
    // has (URL's "blob URL entry", which a parsed URL keeps)
    const blob = resumed
      ? resumed.blob
      : src && /^blob:/i.test(src)
        ? this._blobResponse(src)
        : null;
    // another origin's frame is loaded where the browser draws frames, to
    // run in a realm of its own, at its own origin, which reaches this one
    // as one window of another origin reaches another; elsewhere nothing of
    // it is
    // an `about:blank` with a query or a fragment is a blank document as much
    // as one with neither, at that address, and nothing to fetch
    let blankAt: string | null = null;
    if (src && /^about:blank(?:[?#]|$)/i.test(src)) {
      blankAt = src;
      src = null;
    }
    const foreign = !!src && !blob && !this._sameOrigin(src);
    // a cross-origin document breaks the contiguous same-origin joint the
    // Navigation API shows: forget the window and session this realm kept
    // for the frame, so a later same-origin document starts a history of
    // its own rather than pushing past the gap
    if (foreign && navigated && this.entries) {
      this.entries.call('__forgetFrameWindow', [this.idOf(frame), src]);
    }
    // an `<object>` nothing fetches for fires `error` and shows its
    // fallback (HTML 4.8.7, "determine what the object element represents")
    if (
      frame.name === 'object' &&
      src &&
      !blob &&
      foreign &&
      !this._framed(src)
    ) {
      this._objectFailed(frame);
      return;
    }
    if (!src || (foreign && !(this._seams.drawsFrames && this._framed(src)))) {
      if (!navigated) {
        if (src ?? blankAt) this._frameAt.set(frame, (src ?? blankAt)!);
        // an `<iframe>` whose first document is `about:blank` runs its load
        // event steps as it is put in (HTML 4.8.5, "process the iframe
        // attributes" with initialInsertion), before the script that put it
        // in goes on: a page that sets `onload` after it hears the next
        // document's, a form's submission into the frame among them. Its
        // address matches `about:blank` with no `src`, an empty one, and
        // one of `about:blank` with a query or a fragment alike
        if (
          inserted &&
          !src &&
          frame.name === 'iframe' &&
          (frame.attribs.src === undefined ||
            frame.attribs.src === '' ||
            /^about:blank(?:[?#]|$)/i.test(frame.attribs.src.trim()))
        )
          loaded();
        else setTimeout(loaded, 0);
        return;
      }
      // a navigation from the document the frame shows, which goes in a
      // task of its own once that one is unloaded, as one fetched does
      setTimeout(() => {
        if (this._disposed || this._frameLoads.get(frame) !== serial) return;
        this._unloadFrameDocument(frame);
        if (src) this._frameAt.set(frame, src);
        else {
          // an `about:blank` sent to is referred as a fetched one is, its
          // opaque URL another origin to the policy (HTML 7.4.2.2)
          const referrer = this._frameReferrer(frame, 'about:blank');
          const blank = this._blankFrame(frame);
          this._s.referrers.set(blank, referrer ?? '');
          const initiator = this._blankInitiators.get(frame);
          this._blankInitiators.delete(frame);
          if (initiator) this._s.blankInitiators.set(blank, initiator);
          if (blankAt) this._frameAt.set(frame, blankAt);
          // the next entry of the frame's session as it is put in, before
          // anything the page does next can send the frame on from it: left
          // to its view, which mounts a render later, a page that sent the
          // frame on as soon as it saw the blank had that entry missing, and
          // a step back from the next document went past it
          showBare(frame, blank, blankAt ?? 'about:blank', () =>
            this.referrerPolicyOfDocument(blank),
          );
        }
        // the navigated blank's session, as a fetched document's is: a
        // push onto the frame's history where one was already showing
        if (!src && this.entries && this._loadsFrame(frame)) {
          this.entries.call('__ensureFrameSession', [this.idOf(frame)]);
        }
        loaded();
      }, 0);
      return;
    }
    // where it was made from, under the frame's referrer policy or its
    // document's (HTML 2.5.5), which its document says it was
    const { referrer, policy: referrerPolicy } = this._frameReferral(
      frame,
      src,
    );
    // what its container sent it to is timed for the container's document,
    // which reads it as a resource the frame's element fetched (HTML 7.4.2.2,
    // a child navigable's navigation; Resource Timing 2, its initiator type
    // the element's local name): where the frame's own document sent it
    // elsewhere, a `location` it set or a refresh, nothing is told of it
    const clock: ResourceClock | null =
      !this._frameSent.has(frame) && /^https?:/i.test(src)
        ? { start: performance.now(), hops: [] }
        : null;
    const landed = /^blob:/i.test(src)
      ? blob
        ? Promise.resolve(blob)
        : Promise.reject(new TypeError('A blob: URL that holds nothing.'))
      : /^data:/i.test(src)
        ? // read in the chain, so a URL that holds nothing is a network
          // error the frame shows, and not a throw out of the op that set
          // its `src`
          Promise.resolve(src).then((url) => this._dataResponse(url))
        : this._navigationFetch(
            {
              ...(post
                ? {
                    url: src,
                    method: 'POST',
                    headers: [['content-type', post.contentType]],
                    ...(typeof post.body === 'string'
                      ? { body: post.body }
                      : { body: null, bytes: post.body }),
                  }
                : { url: src, method: 'GET', headers: [], body: null }),
              // a nested navigation, which says what holds it, and carries
              // the cookies of wherever it goes (Fetch 4.2, a navigation
              // request's credentials mode is `include`): left `same-origin`,
              // a frame of another origin was fetched with none
              mode: 'navigate',
              credentials: 'include',
              destination: frameDestination(frame),
              // the cookies of a document that keeps its storage access
              ...(this._s.storageAccessCarried.get(frame) === originOf(src)
                ? { storageAccess: true }
                : {}),
              referrer,
              // which each redirect works it out again under
              referrerPolicy:
                referrerPolicy || 'strict-origin-when-cross-origin',
              // each hop a redirect makes sent securely where the policies
              // upgrade, and asked of them before it is sent
              ...((this.csp.policies.length || mixed) && {
                nextHop: (to: string) => {
                  const upgraded = this.csp.upgrade(to);
                  if (mixed && insecureUrl(upgraded)) return null;
                  return this.csp.request({ url: src!, destination }, frame, [
                    upgraded,
                  ])
                    ? upgraded
                    : null;
                },
              }),
            },
            new AbortController().signal,
            this._frameSandbox(frame),
            0,
            clock,
          );
    const asked = src;
    this._frameFetches.set(frame, serial);
    const landedNow = (): void => {
      if (this._frameFetches.get(frame) === serial) {
        this._frameFetches.delete(frame);
      }
    };
    landed
      .then((response) => {
        landedNow();
        if (this._disposed || this._frameLoads.get(frame) !== serial) return;
        // once the response is all in, and before the frame's document has
        // loaded: its body is all here
        if (clock && clock.hops.length) {
          clock.end = performance.now();
          clock.bytes = response.bytes?.length ?? response.body?.length ?? 0;
          this._markTiming(clock, {
            name: asked,
            initiatorType: frame.name,
            mode: 'navigate',
          });
        }
        // where redirects took it is held to the policies too
        if (
          response.url &&
          response.url !== asked &&
          !this.csp.request({ url: asked, destination }, frame, [response.url])
        ) {
          release(response);
          this._unloadFrameDocument(frame);
          this._blankFrame(frame);
          loaded();
          return;
        }
        // no content is no navigation (HTML 7.4.2.3.3): the frame goes on
        // showing what it was, and hears no `load`
        if (response.status === 204 || response.status === 205) {
          release(response);
          this._frameDone(frame);
          return;
        }
        // nor is an attachment: a download, which the host's to save where
        // it saves anything (HTML 7.4.2.3.3, "handle as a download"), and the
        // frame goes on showing what it was
        const disposition = dispositionOf(
          headerOf(response.headers, 'content-disposition'),
        );
        if (disposition.attachment) {
          release(response);
          if (!(this._frameSandbox(frame) & SB_DOWNLOADS)) {
            this._handle.download?.({
              url: response.url || src!,
              filename: disposition.filename ?? '',
            });
          }
          this._frameDone(frame);
          return;
        }
        const sandbox =
          this._frameSandbox(frame) | sandboxOfPolicy(response.headers);
        const refused = this._refusedFraming(
          frame,
          response,
          response.url || src!,
          sandbox,
        );
        if (refused) {
          release(response);
          this._frameRefused(frame, response.url || src!, refused, loaded);
          return;
        }
        // what it says it is, or where it says nothing, `*/*` among it,
        // what its first bytes are (MIME Sniffing 7): WPT's
        // a-type.historical serves `text/plain` with a byte order mark as
        // `*/*`, and a page with no type at all is HTML where it starts as
        // HTML
        const type = computedMimeType(
          response.headers,
          response.bytes ??
            new TextEncoder().encode((response.body ?? '').slice(0, 1445)),
        );
        // an `<object>` that could not be had shows its fallback (HTML
        // 4.8.7), and an `<embed>` holds a document where it is answered
        // one: an image is its picture, and anything else a plugin's, which
        // nothing here is
        const failed = frame.name === 'object' && response.status >= 400;
        // nor what no document or picture of ours shows: a plugin's type
        // (HTML 4.8.7, "fallback")
        if (frame.name === 'object' && !failed && !objectShowsType(type)) {
          release(response);
          this._objectShown(frame, 'fallback');
          this._frameDone(frame);
          return;
        }
        if (
          failed ||
          (frame.name === 'embed' &&
            type !== 'text/html' &&
            type !== 'text/plain' &&
            !isXmlType(type))
        ) {
          release(response);
          if (!failed) loaded();
          else if (this.entries) {
            this._objectShown(frame, 'fallback');
            this.entries.call('__fire', [this.idOf(frame), 'error']);
            this._frameDone(frame);
          }
          return;
        }
        if (frame.name === 'object') this._objectShown(frame, 'content');
        let doc: Document;
        let scripts = true;
        /** The type a document made to show what is no HTML says it is. */
        let shownAs = '';
        // a media file's bytes are no text of any encoding
        const media = MEDIA_DOCUMENT.test(type);
        const { text, encoding } = media
          ? { text: '', encoding: 'UTF-8' }
          : this._frameText(response, type, frame);
        if (media) {
          release(response);
          doc = this._documentOf(
            mediaDocument(response.url || src!, type),
            true,
          );
          shownAs = type;
          scripts = false;
        } else if (type === 'text/html') {
          doc = this._documentOf(
            text,
            true,
            !!this._seams.drawsFrames,
            false,
            !(this._frameSandbox(frame) & SB_SCRIPTS),
          );
        } else if (isXmlType(type)) {
          const xml = xmlTree(text);
          // one that is not well-formed is the error and nothing of it, as
          // Firefox shows it: Acid3's test 70 looks for what came after a
          // byte UTF-8 has no character for
          const kids = xml.wellFormed ? xml.kids : [parserError()];
          doc = new Document(kids);
          for (const kid of kids) kid.parent = doc;
          this._documents.add(doc);
          markXmlDocument(doc, type);
          // a document that is not well-formed runs none of its scripts
          scripts = xml.wellFormed;
        } else {
          doc = this._documentOf(
            type.startsWith('image/')
              ? `<img src="${escapeAttribute(response.url || src)}">`
              : `<pre>${escapeText(text)}</pre>`,
            true,
          );
          shownAs = type;
          scripts = false;
        }
        this._s.encodings.set(doc, encoding);
        if (shownAs) {
          this._s.mediaTypes.set(doc, shownAs);
          // in no-quirks mode, whatever the markup it is made of says to its
          // parser (HTML 7.5.5, 7.5.6): laid out in quirks mode, a JSON 404's
          // `<pre>` overflowed its frame
          setQuirksDocument(doc, false);
        }
        // what its last request was referred as: worked out again for where
        // a redirect took it, under the same policy (Fetch 4.4, step 14)
        const landedReferrer =
          referrer && response.url && response.url !== asked
            ? determineReferrer(
                referrer,
                response.url,
                referrerPolicy || 'strict-origin-when-cross-origin',
              )
            : referrer;
        this._s.referrers.set(doc, landedReferrer ?? '');
        // its own policy, which a frame's document with no realm of its own
        // has only from here
        this._responseReferrers.set(
          doc,
          referrerPolicyOfHeaders(response.headers),
        );
        // and the headers its response came with, which the realm a frame's
        // document runs in reads its own policies from (`frames.ts`)
        this._responseHeaders.set(
          doc,
          response.headers.map(([k, v]): [string, string] => [k, v]),
        );
        // another origin's scripts never run in this realm, where it was
        // asked for or where it sent the frame, and a sandbox's, of an origin
        // of their own or none to run, no more than they
        if (
          foreign ||
          sandbox & (SB_SCRIPTS | SB_ORIGIN) ||
          !this._sameOrigin(response.url || src)
        ) {
          scripts = false;
        }
        this._frameLoaded(
          frame,
          doc,
          response.url || src!,
          type,
          scripts,
          loaded,
          sandbox,
        );
      })
      .catch((error: unknown) => {
        landedNow();
        // a download a sandbox may not save goes nowhere: the frame keeps
        // what it shows, and hears nothing
        if (error instanceof DownloadRefused) {
          this._seams.log(
            'warn',
            `A sandbox saves no file: ${error.message} was not downloaded.`,
          );
          this._frameDone(frame);
          return;
        }
        // a frame whose document could not be had shows an error page,
        // of no origin, and still hears `load`, as Chromium's does: its
        // document is no longer the page's to reach (WPT's
        // fetch/h1-parsing, a response no parser reads)
        if (this._disposed || this._frameLoads.get(frame) !== serial) return;
        // an `<object>`'s is its `error`, and its fallback (HTML 4.8.7)
        if (frame.name === 'object') {
          this._objectFailed(frame);
          return;
        }
        const why = String((error as Error)?.message ?? error);
        this._seams.log(
          'error',
          `The frame's ${src} could not be loaded: ${why}`,
        );
        // an address that is no URL is `about:blank`, which the frame has
        // already (HTML 4.8.5, "process the iframe attributes")
        let parses = true;
        try {
          new URL(src);
        } catch {
          parses = false;
        }
        if (!parses) {
          loaded();
          return;
        }
        this._frameErrorPage(frame, 'could not be reached.', src, loaded);
      });
  }

  /** Whether a document that is not this one's to read is loaded for a frame:
   *  one of the network's, a `data:` URL, which is its own body, and a `file:`
   *  one for a `file:` page, which the host's network has the say over. */
  private _framed(src: string): boolean {
    return (
      /^(?:https?|data):/i.test(src) ||
      (/^file:/i.test(src) && /^file:/i.test(this.url))
    );
  }

  /**
   * A `blob:` URL as a frame's document is read, from the realm that made it
   * or one of its own origin around this one, since no network has one: every
   * preview written to a blob came out an empty document, with its `load`.
   * Null for one none of them holds, which is a failed load, and a blob of
   * another origin is none of this document's to read.
   */
  private _blobResponse(src: string): FetchResponse | null {
    const url = src.split('#')[0];
    const found = (host: DomHost): FetchResponse | null => {
      const bytes = host.entries?.call('__blobBytes', [url]);
      if (typeof bytes !== 'string') return null;
      const type = host.entries?.call('__blobType', [url]);
      return {
        url: src,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: [['content-type', typeof type === 'string' ? type : '']],
        body: '',
        bytes: Buffer.from(bytes, 'base64'),
      };
    };
    for (let host: DomHost | null = this; host; host = host.frameParent) {
      if (host !== this && !this._sameOrigin(src)) break;
      const answer = found(host);
      if (answer) return answer;
    }
    // the blob URL store is the agent's (File API 8.3), not a realm's: a
    // realm of the page of the URL's origin made it, a window's or a
    // frame's, whichever realm sends a frame there — WPT's
    // RemoteContextHelper makes its blob in the test's page and has another
    // window open it, or put it in a frame
    let origin: string;
    try {
      origin = new URL(url.slice(5)).origin;
    } catch {
      return null;
    }
    if (origin === 'null') return null;
    const others = new Set<DomHost>();
    for (const slot of this._s.windows?.slots ?? []) {
      if (slot.runner?.host) others.add(slot.runner.host);
    }
    for (const frame of this._s.frameList) {
      const shown = this._s.frames.get(frame);
      const host = shown && this._realmOf(shown);
      if (host) others.add(host);
    }
    for (const host of others) {
      if (host === this || host.origin !== origin) continue;
      const answer = found(host);
      if (answer) return answer;
    }
    return null;
  }

  /** A `data:` URL as a frame's document is read: no network has one. */
  private _dataResponse(url: string): FetchResponse {
    const read = readDataUrl(url);
    if (!read) throw new TypeError('A data: URL with nothing in it.');
    return {
      url,
      status: 200,
      statusText: 'OK',
      redirected: false,
      headers: [['content-type', read.type]],
      body: new TextDecoder().decode(read.bytes),
    };
  }

  /** A `data:` URL as a media element's source is read, its bytes whole
   *  and its length said; null for one Fetch reads no body of. */
  private _mediaDataResponse(url: string): FetchResponse | null {
    const read = readDataUrl(url);
    if (!read) return null;
    return {
      url,
      status: 200,
      statusText: 'OK',
      redirected: false,
      headers: [
        ['content-type', read.type],
        ['content-length', String(read.bytes.length)],
      ],
      body: '',
      bytes: read.bytes,
    };
  }

  /** The embedder policy of a document this realm holds (HTML 7.1.4): its
   *  own response's, or, for a document of no response of its own, that of
   *  the one around its frame; the realm's own document's is the host's. */
  private _embedderPolicyOfDoc(doc: Document | undefined): EmbedderPolicy {
    for (let at = doc; at && at !== this.document;) {
      const holder = this._frameOf.get(at);
      if (!holder) break;
      const address = this._frameAt.get(holder) ?? 'about:blank';
      if (!/^(about:(blank|srcdoc)\b|blob:|data:)/i.test(address)) {
        return embedderPolicyOf(
          this.responseHeadersOf(at),
          trustworthy(address),
        );
      }
      at = this._ownerOf(holder);
    }
    return this.embedderPolicy;
  }

  /**
   * Whether the embedder policy of the document a frame is in keeps a
   * response from it (HTML, "check a navigation response's adherence to its
   * embedder policy"; Fetch 3.7 for a navigation): under any policy but
   * `unsafe-none`, a document that sets none of its own, and one of another
   * origin with no `Cross-Origin-Resource-Policy` that lets it in.
   */
  private _embedderRefuses(
    frame: Element,
    response: FetchResponse,
    url: string,
  ): boolean {
    const doc = this._ownerOf(frame);
    const parent = this._embedderPolicyOfDoc(doc);
    if (parent === 'unsafe-none') return false;
    // a document of no response of its own takes the parent's
    if (!/^https?:/i.test(url)) return false;
    if (
      embedderPolicyOf(response.headers, trustworthy(url)) === 'unsafe-none'
    ) {
      return true;
    }
    const origin = doc ? this._docOrigin(doc) : this._origin();
    return corpBlocked(
      origin,
      url,
      response.headers,
      registrableSite,
      'require-corp',
    );
  }

  /** Why a response may not be shown in a frame, or null: read from its
   *  headers, of every document around the frame, before any of it is. */
  private _refusedFraming(
    frame: Element,
    response: FetchResponse,
    url: string,
    sandbox: number,
  ): 'frame-ancestors' | 'x-frame-options' | 'embedder policy' | null {
    if (this._embedderRefuses(frame, response, url)) return 'embedder policy';
    const ancestors = this._ancestorOrigins(frame);
    const refused = framingRefused(
      response.headers,
      url,
      sandbox & SB_ORIGIN ? 'null' : originOf(url) || 'null',
      ancestors,
    );
    // what the document's own policies refuse of where it is framed, its
    // report-only ones too, is reported by them as the document never is
    if (/^https?:/i.test(url)) {
      const endpoints = reportEndpointsOf(response.headers);
      const own = new PageCsp<Element>({
        url: () => url,
        origin: () => originOf(url) || 'null',
        referrer: () => this.url,
        status: () => response.status,
        tell: () => {},
        send: (to, body, type) => this._sendReport(to, body, type),
        endpoint: (group) => endpointUrl(endpoints.get(group), url),
      });
      own.addHeaders(response.headers);
      own.refusedAncestors(ancestors, url);
    }
    return refused;
  }

  /**
   * A frame whose document refused it shows what a browser shows, a page of
   * its own that says so and none of the document, of no origin but its own,
   * and hears `load` as it would for any failure to show one.
   */
  private _frameRefused(
    frame: Element,
    url: string,
    why: string,
    loaded: () => void,
  ): void {
    this._seams.log(
      'error',
      `Refused to display '${url}' in a frame: its ${why} forbids it.`,
    );
    this._frameErrorPage(frame, 'refused to connect.', url, loaded);
  }

  /** The error page a frame shows for what it could not show: a document
   *  of no origin, its scripts off, which the page cannot reach into. */
  private _frameErrorPage(
    frame: Element,
    what: string,
    url: string,
    loaded: () => void,
  ): void {
    const host = /^[a-z]+:\/\/([^/]*)/i.exec(url)?.[1] ?? url;
    const page = this._documentOf(
      `<!doctype html><body style="font:14px sans-serif;color:#666;margin:16px">${escapeText(host)} ${what}`,
      true,
    );
    // the browser's own, which no page's policies hold back
    this._ownPages.add(page);
    this._frameLoaded(
      frame,
      page,
      'about:blank',
      'text/html',
      false,
      loaded,
      SB_ORIGIN | SB_SCRIPTS,
    );
  }

  /**
   * A frame's document is going — another goes in its place, or the frame
   * left the document — and unloads in this realm (HTML 7.4.2.4) while the
   * frame still shows it, where it is one of this realm's that the page has
   * reached: one with a realm of its own unloads as its runner goes, and a
   * frame's initial `about:blank` is never shown.
   */
  private _unloadFrameDocument(frame: Element): void {
    const old = this._frames.get(frame);
    if (!old || !this.entries || this._disposed || !this._ids.has(old)) return;
    if (this._initialBlank.has(old) || this._s.realms.has(old)) return;
    this._framesShown.delete(frame);
    // what it kept the screen on for goes with it, whatever it says
    this._wakeLetGo(old);
    this.entries.call('__unloadDocument', [this.idOf(old)]);
  }

  /** The frames in the document showing one of this realm's documents,
   *  whose leaving the document unloads it (`_framesLeft`), and whether
   *  one may have since the last task. */
  private _framesShown = new Set<Element>();
  private _framesGone = false;

  /** The frames that left the document since the last task: their
   *  documents unload, at the end of the task that took them out. */
  private _framesLeft(): void {
    this._framesGone = false;
    for (const frame of [...this._framesShown]) {
      if (!this._loadsFrame(frame)) this._unloadFrameDocument(frame);
    }
    // and its navigable is destroyed (HTML 4.8.5, the iframe's removing
    // steps): `frameList` is strong, and through `frames` and `runs` held
    // the document, its host, its runner and its realm of every frame a
    // page ever took out. Speedometer makes a frame an iteration, and a
    // tab ran out of its heap 30 MB at a time.
    let left = false;
    for (const frame of [...this._s.frameList]) {
      if (this._frameOnShow(frame)) continue;
      this._discardNavigable(frame);
      this._s.frameList.delete(frame);
      left = true;
    }
    if (left) this._s.framesChanged();
  }

  /** Whether a frame is in a document that is shown: a top-level one, or
   *  one a frame shows that is shown in turn. One taken out, or in a
   *  document a frame no longer shows, is in none. */
  private _frameOnShow(frame: Element): boolean {
    let at: AnyNode = frame;
    for (let depth = 0; depth < MAX_FRAME_DEPTH; depth += 1) {
      const doc = shadowIncludingRoot(at);
      if (!(doc instanceof Document)) return false;
      const holder = this._frameOf.get(doc);
      if (!holder) return true;
      if (this._frames.get(holder) !== doc) return false;
      at = holder;
    }
    return true;
  }

  /** A frame's new document, from `address`, put in the frame: its
   *  scripts run, where it may run any, and its `load` told. */
  private _frameLoaded(
    frame: Element,
    doc: Document,
    address: string,
    type: string,
    scripts: boolean,
    loaded: () => void,
    sandbox = 0,
  ): void {
    // a frame the browser draws runs its own scripts, and tells its own
    // `load` once they have, in a realm of its own — where it has any,
    // HTML's or XML's, which `_frameScripts` cannot run as a browser does:
    // a drawing's it does not run at all. A document with none has no code
    // to want globals of its own, and the page's realm reaches into it at
    // once, as Acid3's do into theirs, where a realm would answer once
    // React had mounted it
    // — and where a service worker can have it for a client, which a secure
    // page's frame of its own origin is, whether or not a scope holds it yet:
    // its `navigator` has to answer for it, and it can be claimed
    this._s.sandboxes.set(doc, sandbox);
    const scripted =
      (type === 'text/html' || isXmlType(type)) && hasScripts(doc);
    const realm =
      !!this._seams.drawsFrames &&
      !(sandbox & SB_SCRIPTS) &&
      (scripted ||
        (!!this._seams.serviceWorkers &&
          this._secureContext() &&
          !(sandbox & SB_ORIGIN) &&
          this._sameOrigin(address)));
    if (realm) this._s.realms.add(doc);
    // the one it shows unloads first, while it is still the frame's
    this._unloadFrameDocument(frame);
    if (this._disposed) return;
    // HTML has a frame's `load` wait for its document to be completely
    // loaded (13.2.7, "the end"), images and all, which only the view the
    // page mounts over the frame asks for (`_waitsForView`). Owed before
    // anything hears of the document, so no view can say it is loaded first.
    const owed = !realm && this._waitsForView(frame);
    if (owed) this._loadsOwed.set(doc, loaded);
    this._keepFocusIn(frame, doc);
    this._frames.set(frame, doc);
    this._frameOf.set(doc, frame);
    this._takeContainer(frame, doc);
    this._frameAt.set(frame, address);
    this._s.frameList.add(frame);
    this._s.framesChanged();
    if (realm) {
      // told as the realm is linked to this one, an entry of the page's
      if (scripted) this._goLive(doc);
      return;
    }
    // what in it is `autofocus`, the top-level document's candidates, and
    // none the view that draws it takes for itself
    this._noteFrameAutofocus(
      doc,
      this._autofocused
        ? []
        : DomUtils.findAll(
            (el) => el.attribs.autofocus !== undefined,
            doc.children,
          ),
    );
    // its window and session, before any script reads `contentWindow`, so
    // a parent setting `src` next still pushes onto this document's history
    if (this.entries && this._loadsFrame(frame)) {
      this.entries.call('__ensureFrameSession', [this.idOf(frame)]);
    }
    if (this._loadsFrame(frame)) this._framesShown.add(frame);
    if (scripts) {
      this._frameScripts(doc, address === 'about:srcdoc' ? this.url : address);
    }
    // its own frames, which no realm of its own loads, are loaded here, as
    // the page's are as they are met
    if (this._seams.drawsFrames && this._holdsFrames(doc)) {
      this._framesIn(doc.children);
    }
    if (!owed) loaded();
  }

  /**
   * A frame's scripts, in tree order: the inline ones of HTML's (or of
   * XHTML's, in an XML document), run in the page's realm with the frame's
   * window and document for their globals (`__frameScript`), where the
   * browser draws no frames: one that does runs them in a realm of the
   * frame's (`_frameLoaded`). A frame here has no realm of its own, so what
   * one declares is its function's and not a window's — enough for a frame
   * that tells its parent it loaded, and short of a page that builds an
   * application in one.
   */
  private _frameScripts(doc: Document, url: string): void {
    const xml = this._xml.has(doc);
    const scripts = DomUtils.findAll(
      (el) =>
        el.name === 'script' &&
        (xml ? el.namespace === HTML_NAMESPACE : !el.namespace) &&
        !el.attribs.src &&
        isClassicScriptType(scriptTypeOf(el)),
      doc.children,
    );
    for (const script of scripts) {
      if (this._disposed || !this.entries) return;
      this.entries.call('__frameScript', [
        this.idOf(doc),
        DomUtils.textContent(script),
        url,
      ]);
    }
  }

  /** The script-created parsers of the frames' documents a script opened
   *  (HTML 8.4.2, "document open steps"), by document. */
  private readonly _openParsers = new Map<Document, FrameParser>();

  /**
   * `document.write` into a frame's document this realm runs, that a script
   * opened (HTML 8.4.3): what it writes is read there and then by the
   * document's own parser, and a script it closes runs before `write`
   * returns, an inline one at once and one with a source once it is here,
   * the parse waiting for it (`_frameDrive`). False where the document is
   * none this can parse into, which then takes its markup whole at `close`
   * (`fillDocument`), and `'realm'` where that document will take a realm
   * of its own as its writing ends (`_writtenLive`), which the page ends at
   * the end of the task that wrote it if no `close` does.
   */
  private _frameWrite(doc: Document, markup: string): boolean | 'realm' {
    // one whose realm was made as its writing started, which parses it
    const into = this._writtenRealms.get(doc);
    if (into) return into.writeOwn(markup);
    // the realm's own, reopened once its parse ended, where the runner runs
    // its scripts as the realm's (`runOwnScript`); and a frame's of it
    if (doc === this.document) {
      if (!this.runOwnScript) return false;
    } else if (!this._documents.has(doc)) return false;
    if (this._xml.has(doc) || !this.entries) return false;
    let parser = this._openParsers.get(doc);
    if (!parser) {
      // one `open` emptied, which nothing has put anything in since
      if (doc.children.length) return false;
      // and one that will take a realm of its own as its writing ends,
      // whose scripts that realm runs, as globals of its own: run here,
      // with the frame's window for their names, a `var` one declares is
      // the function's and gone for the next (`_writtenLive`). Only where
      // what it starts with has a script: held for the realm, markup with
      // none was in no tree until `close`, and a page that reads back what
      // it wrote, as custom-elements' `test_with_window` does, found nothing
      if (this._takesRealmWritten(doc) && /<script/i.test(markup)) {
        const made = this._writtenRealm(doc);
        return made ? made.writeOwn(markup) : 'realm';
      }
      const source = new HtmlSource();
      source.setScripting(true);
      source.setDocument(true, true);
      source.setYields(true);
      source.recordMade();
      parser = {
        source,
        text: '',
        running: [],
        waiting: false,
        driving: false,
      };
      this._openParsers.set(doc, parser);
      // its own, which its runner took as parsed and loaded: what this
      // parse reaches the end of is told again, its frame's `load` too
      if (doc === this.document) this.reopenOwn?.();
    }
    const running = parser.running[parser.running.length - 1];
    // from a script of its own as it runs: in at the insertion point after
    // it, an inline script it writes run there and then
    if (
      !running ||
      !parser.source.write(running, markup, (inline) =>
        this._frameRun(doc, parser!, inline, null),
      )
    ) {
      parser.text += markup;
      parser.source.setSource(parser.text, false);
    }
    this._frameParsed(doc, parser);
    this._frameDrive(doc, parser);
    return true;
  }

  /** `document.close` of a frame's document `_frameWrite` parses: the end
   *  of its input, read once what the parse waits for has run. */
  private _frameClose(doc: Document): boolean {
    const into = this._writtenRealms.get(doc);
    if (into) return into.closeOwn();
    const parser = this._openParsers.get(doc);
    if (!parser) return false;
    parser.source.setSource(parser.text, true);
    this._frameParsed(doc, parser);
    this._frameDrive(doc, parser);
    return true;
  }

  /** What a frame's parser made since it was last asked, put in the
   *  document: what it made at the top moved in, and every node told as a
   *  node put in is (`_put`'s records), but for what is in one told. */
  private _frameParsed(doc: Document, parser: FrameParser): void {
    const made = parser.source.takeMade();
    const root = parser.source.document;
    // its mode is its parser's, once a doctype or the lack of one said it
    setQuirksDocument(doc, isQuirksDocument(root));
    for (const kid of root.children.slice()) {
      DomUtils.removeElement(kid);
      DomUtils.appendChild(doc, kid);
    }
    if (!made.length) return;
    // a script a page's script puts in the realm's own document is the
    // realm's to prepare, as any is (`_prepareScript`)
    if (doc !== this.document) this._scriptOpened.add(doc);
    for (const node of made) {
      if (node instanceof Element && tagOf(node) === 'script') {
        this._frameParserMade.add(node);
      }
    }
    const told = new Set<AnyNode>(made);
    for (const node of made) {
      const parent = node.parent;
      if (!parent || (parent !== doc && told.has(parent))) continue;
      this._childList(parent, [node], [], node.prev, node.next);
      this._connected([node], parent);
    }
  }

  /** The parse of a frame's document goes on through each script it waits
   *  at, an inline one run where it is, until one with a source it has to
   *  wait for; then, once all of it is read, its deferred scripts, in
   *  order, and its end. */
  private _frameDrive(doc: Document, parser: FrameParser): void {
    if (parser.driving || parser.waiting) return;
    parser.driving = true;
    try {
      for (;;) {
        this._frameParsed(doc, parser);
        const held = parser.source.held;
        if (!held) break;
        if (scriptUrlOf(held) !== null) {
          this._frameFetch(doc, parser, held, () => {
            parser.source.resume(held);
            this._frameDrive(doc, parser);
          });
          return;
        }
        this._frameRun(doc, parser, held, null);
        if (this._openParsers.get(doc) !== parser) return;
        parser.source.resume(held);
      }
      if (parser.source.complete) this._frameDeferred(doc, parser);
    } finally {
      parser.driving = false;
    }
  }

  /** The frames' documents a script opened and wrote into, which this realm
   *  runs the scripts of (`_frameWrite`), and the scripts their parsers
   *  made, which are theirs to run. */
  private readonly _scriptOpened = new WeakSet<Document>();
  private readonly _frameParserMade = new WeakSet<Element>();

  /**
   * A script a page's script put into a frame's document that a script
   * opened and wrote, or into a shown frame's initial `about:blank`: run as
   * one of its own, in the page's realm with the
   * frame's window for its globals (`__frameScript`) — an inline one now,
   * one with a source once it is here, its element told `load` or `error`.
   */
  private _prepareFrameScript(el: Element): void {
    if (this._frameParserMade.has(el)) return;
    const root = shadowIncludingRoot(el);
    if (!(root instanceof Document)) return;
    // or in the initial `about:blank` of a frame this realm shows, which
    // has no realm of its own and the page's policies, and whose window is
    // a frame's window of this realm's (WPT's frame-post-connection-steps);
    // never where the document's sandbox runs no scripts
    if (
      !this._scriptOpened.has(root) &&
      (!this._initialBlank.has(root) ||
        root === this._fillingLive ||
        this._s.realms.has(root) ||
        !this._inShownDocument(el))
    ) {
      return;
    }
    if (((this._s.sandboxes.get(root) ?? 0) & SB_SCRIPTS) !== 0) return;
    if (!isClassicScriptType(scriptTypeOf(el))) return;
    if (el.attribs.nomodule !== undefined) return;
    const raw = scriptUrlOf(el);
    if (raw === null) {
      let code = '';
      for (const kid of el.children) if (kid instanceof Text) code += kid.data;
      if (!code) return;
      this.inert.add(el);
      this.entries?.call('__frameScript', [
        this.idOf(root),
        code,
        this.url,
        true,
      ]);
      return;
    }
    this.inert.add(el);
    const url = raw.trim() ? this._resolve(raw.trim()) : '';
    const ask = this.frameScriptSource;
    this.onLoadDelayed?.(true);
    void (url && ask ? ask(url, el) : Promise.resolve(null))
      .catch(() => null)
      .then((code) => {
        try {
          if (this._disposed || !this.entries) return;
          const id = this.idOf(el);
          if (code === null) {
            this.entries.call('__fire', [id, 'error']);
            return;
          }
          if (shadowIncludingRoot(el) === root) {
            this.entries.call('__frameScript', [
              this.idOf(root),
              code,
              url,
              true,
            ]);
          }
          this.entries.call('__fire', [id, 'load']);
        } finally {
          this.onLoadDelayed?.(false);
        }
      });
  }

  /** A frame's script with a source: asked for, the parse waiting, and run
   *  once it is here, its element told `load` or `error`. */
  private _frameFetch(
    doc: Document,
    parser: FrameParser,
    el: Element,
    then: () => void,
  ): void {
    const raw = (scriptUrlOf(el) ?? '').trim();
    const url = raw ? this._resolve(raw) : '';
    const ask = this.frameScriptSource;
    parser.waiting = true;
    this.onLoadDelayed?.(true);
    const asked = url && ask ? ask(url, el) : Promise.resolve(null);
    void asked
      .catch(() => null)
      .then((code) => {
        parser.waiting = false;
        try {
          if (this._disposed || this._openParsers.get(doc) !== parser) return;
          const id = this.idOf(el);
          if (code === null) this.entries?.call('__fire', [id, 'error']);
          else {
            this._frameRun(doc, parser, el, code, url);
            this.entries?.call('__fire', [id, 'load']);
          }
          then();
        } finally {
          this.onLoadDelayed?.(false);
        }
      });
  }

  /** The parse has read all of a frame's document: its deferred scripts,
   *  each once all before it have run (HTML 13.2.7, "the end"), and its
   *  frame's `load`. */
  private _frameDeferred(doc: Document, parser: FrameParser): void {
    const left = DomUtils.findAll(
      (el) =>
        tagOf(el) === 'script' &&
        isStyleOrScript(el) &&
        !this.inert.has(el) &&
        el.attribs.src !== undefined &&
        (el.attribs.defer !== undefined || el.attribs.async !== undefined),
      doc.children,
    );
    const next = (): void => {
      const el = left.shift();
      if (!el) {
        this._openParsers.delete(doc);
        this._wroteFrame(doc);
        if (doc === this.document) this.ownWritten?.();
        return;
      }
      this._frameFetch(doc, parser, el, next);
    };
    next();
  }

  /** One of a frame's scripts run, in the page's realm with the frame's
   *  window and document for its globals (`__frameScript`), as a script
   *  of the frame's parser: what it writes goes in after it. */
  private _frameRun(
    doc: Document,
    parser: FrameParser,
    el: Element,
    code: string | null,
    url = this.url,
  ): void {
    if (this.inert.has(el)) return;
    this.inert.add(el);
    if (!isClassicScriptType(scriptTypeOf(el))) return;
    if (el.attribs.nomodule !== undefined) return;
    let text = code;
    if (text === null) {
      text = '';
      for (const kid of el.children) if (kid instanceof Text) text += kid.data;
    }
    if (!text) return;
    parser.running.push(el);
    try {
      // the realm's own document's, as a script of its own, globals and all
      if (doc === this.document) this.runOwnScript?.(text, url, el);
      else {
        this.entries?.call('__frameScript', [this.idOf(doc), text, url, true]);
      }
    } finally {
      parser.running.pop();
    }
  }

  /** A document's content made again of markup, by the parser `<Html>`
   *  reads a document with, the document itself kept: `document.open`,
   *  `write` and `close`'s. */
  private _fill(doc: Document, markup: string): void {
    this._replaceAll(doc, this._htmlTree(markup));
    setQuirksDocument(
      doc,
      !!this._treeRead && isQuirksDocument(this._treeRead),
    );
  }

  /**
   * A frame's document a script writes a script into, made a document of a
   * realm of its own as the writing starts (HTML 8.4.3), whose own parser
   * reads what is written and runs its scripts as that realm's before
   * `write` returns: made as its writing ended (`_writtenLive`), its
   * scripts ran a turn later or more, after the page had read what they
   * set (WPT's execution-timing 070 to 075, and a scoped registry a
   * written declarative shadow root's script makes). Null where the
   * runner makes none, which leaves it to `_writtenLive`.
   */
  private _writtenRealm(doc: Document): DomHost | null {
    const frame = this._frameOf.get(doc);
    const host = frame && this.takeWrittenFrame?.(doc, frame);
    if (!frame || !host) return null;
    this._writtenRealms.set(doc, host);
    host.entries?.call('__writing', [true]);
    this._s.realms.add(doc);
    this._framesShown.delete(frame);
    this._s.framesChanged();
    return host;
  }

  /** Whether this realm's own document is being written by its own parser
   *  (`writeOwn`), which runs the scripts it makes and tells the runner its
   *  end (`ownWritten`): what a view tells of the same document waits. */
  get writingOwn(): boolean {
    return this._openParsers.has(this.document);
  }

  /** Whether a script is one a parser of a written document made, which
   *  that parser runs (`_frameDrive`). */
  madeByWriting(el: Element): boolean {
    return this._frameParserMade.has(el);
  }

  /** What a page writes into this realm's own document, which a script of
   *  another realm opened as it was made (`_writtenRealm`). */
  writeOwn(markup: string): boolean {
    return this._frameWrite(this.document, markup) === true;
  }

  /** And its `close`. */
  closeOwn(): boolean {
    return this._frameClose(this.document);
  }

  /** Whether a frame's document a script writes takes a realm of its own
   *  as its writing ends where what it is written holds a script
   *  (`_writtenLive`): the frame shows it and draws frames, it is no
   *  realm's yet, no XML and not sandboxed out of scripts. */
  private _takesRealmWritten(doc: Document): boolean {
    const frame = this._frameOf.get(doc);
    if (!frame || this._frames.get(frame) !== doc) return false;
    if (!this._seams.drawsFrames || this._s.realms.has(doc)) return false;
    if (this._xml.has(doc) || !this._loadsFrame(frame)) return false;
    return !((this._s.sandboxes.get(doc) ?? 0) & SB_SCRIPTS);
  }

  /**
   * A frame's document a script wrote with a script in it, made a document
   * of a realm of its own, as one loaded with a script is (`_frameLoaded`):
   * the same document, so what the page holds of it holds, its scripts left
   * to run and its frame's `load` told by the realm that runs them. Filled
   * as the page realm's, a written `about:blank` ran nothing: what a page
   * wrote into one to listen for the page's messages never heard any, and
   * WPT's security-features tests waited for good. False where the frame
   * draws no frames, is sandboxed out of scripts, already shows a document
   * of a realm, or the markup has no script, which is filled as before.
   */
  /** The frame's document `_writtenLive` is filling, whose scripts wait
   *  for the realm it takes. */
  private _fillingLive: Document | null = null;
  private _writtenLive(doc: Document, markup: string): boolean {
    const frame = this._frameOf.get(doc);
    if (!frame || !this._takesRealmWritten(doc)) return false;
    const kids = this._htmlTree(markup, true);
    setQuirksDocument(
      doc,
      !!this._treeRead && isQuirksDocument(this._treeRead),
    );
    const probe = new Document(kids);
    const scripted = hasScripts(probe);
    for (const kid of kids) DomUtils.removeElement(kid);
    if (!scripted) {
      for (const el of DomUtils.findAll((e) => e.name === 'script', kids)) {
        this.inert.add(el);
      }
    }
    // its scripts are its realm's to run, not this one's as an initial
    // `about:blank`'s are (`_prepareFrameScript`)
    this._fillingLive = doc;
    try {
      this._replaceAll(doc, kids);
    } finally {
      this._fillingLive = null;
    }
    if (!scripted) {
      this._wroteFrame(doc);
      return true;
    }
    this._s.realms.add(doc);
    this._framesShown.delete(frame);
    this._s.framesChanged();
    return true;
  }

  /**
   * A frame's document a script wrote has come to its end, and the frame
   * hears `load` in a task of its own, as for a document it loaded (HTML
   * 13.2.7, "the end"). A preview written with `open`, `write` and `close`
   * and a page waiting on the frame's `onload` waited for good. A document
   * that is no frame's has no `load` to tell, and one the frame has gone on
   * from by then none either.
   */
  private _wroteFrame(doc: Document): void {
    const frame = this._frameOf.get(doc);
    if (!frame || this._frames.get(frame) !== doc) return;
    const serial = (this._frameLoads.get(frame) ?? 0) + 1;
    this._frameLoads.set(frame, serial);
    setTimeout(() => {
      if (this._disposed || !this.entries) return;
      if (this._frameLoads.get(frame) !== serial) return;
      this.entries.call('__fire', [this.idOf(frame), 'load']);
    }, 0);
  }

  /** Markup read as a document is, by the parser `<Html>` reads one with,
   *  and made a document's tree; its scripts never run where it goes. */
  /** The document the last `_htmlTree` read its markup into, whose mode
   *  `_documentOf` keeps. */
  private _treeRead: Document | null = null;

  private _htmlTree(
    markup: string,
    live = false,
    declarative = true,
    scripting = declarative,
  ): ChildNode[] {
    const source = new HtmlSource();
    // a document scripts run in reads a `<noscript>`'s content as text, and
    // `DOMParser`'s, the one that attaches no shadow root, runs none, nor
    // does a frame's whose sandbox takes its scripts away (HTML's
    // "scripting is disabled")
    source.setScripting(scripting);
    source.setDocument(true, declarative);
    source.setSource(markup, true);
    // the document it was read into, which the source made again as it
    // was told what it reads
    this._treeRead = source.document;
    const kids = source.document.children.slice();
    for (const kid of kids) DomUtils.removeElement(kid);
    // a frame's document the browser runs keeps its scripts, which its own
    // realm runs as its parser met them
    if (!live) {
      for (const el of DomUtils.findAll((e) => e.name === 'script', kids)) {
        this.inert.add(el);
      }
    }
    return kids;
  }

  /** The frames in what went into the document, each given its document
   *  — and so loaded — as a browser loads a frame as it is put in. */
  private _framesIn(nodes: readonly AnyNode[]): void {
    for (const frame of DomUtils.findAll(
      (el) => FRAME_TAGS.has(el.name),
      nodes as AnyNode[],
    )) {
      this._frameIn(frame);
    }
  }

  /** A frame put in, loaded where it is in the document and has no
   *  document yet. */
  private _frameIn(
    frame: Element,
    /** Whether a page's script put it in just now: a frame that already has
     *  a document is then one put back in. The frames `loadFrames` finds
     *  once the parse ends may have one a script gave them first, and keep
     *  it. */
    inserted = false,
  ): void {
    // one with no URL is held to `object-src` a priori, once (CSP 3, 4.2.5)
    if (
      !isForeign(frame) &&
      (frame.name === 'object' || frame.name === 'embed') &&
      !(
        frame.name === 'object' ? frame.attribs.data : frame.attribs.src
      )?.trim() &&
      !this._pluginsAsked.has(frame)
    ) {
      this._pluginsAsked.add(frame);
      this.cspScan(frame);
      this.csp.plugin(frame);
    }
    // and one whose `data` is a `javascript:` URL, a network error to it,
    // shows its fallback (`_loadFrame`)
    if (isForeign(frame)) return;
    if (
      frame.name === 'object' &&
      (!frame.attribs.data || /^\s*javascript:/i.test(frame.attribs.data))
    ) {
      this._objectShown(frame, 'fallback');
      return;
    }
    if (
      (frame.name === 'object' || frame.name === 'embed') &&
      !this._plugInLoads(frame)
    ) {
      return;
    }
    if (frame.name === 'embed' && !this._embedLoads(frame)) return;
    if (!this._loadsFrame(frame)) return;
    // one put back in that had a document took it out with it: taking a frame
    // out of the document destroys its navigable, and putting it in makes a
    // new one, its initial `about:blank` and what its attributes name loaded
    // again (HTML 4.8.5, the iframe's removing and insertion steps), as a
    // move by `appendChild` does in every engine
    if (this._frames.has(frame)) {
      if (!inserted || (frame.name !== 'iframe' && frame.name !== 'frame')) {
        return;
      }
      this._discardNavigable(frame);
    }
    this._frameDocument(frame, true);
  }

  /** A frame's navigable, gone with the frame from the document (HTML 4.8.5,
   *  "destroy a child navigable"): its document unloads, anything still on
   *  its way to it answers nothing, and it holds no document until it is
   *  put back. */
  private _discardNavigable(frame: Element): void {
    this._unloadFrameDocument(frame);
    this._framesShown.delete(frame);
    this._frameLoads.set(frame, (this._frameLoads.get(frame) ?? 0) + 1);
    // and delays its container's document's `load` no more (HTML 4.8.5,
    // the removing steps): the last frame still loading that a page takes
    // out lets the page's `load` go, in a task, since this is inside an op
    if (this._framesLoading.delete(frame) && !this.framesLoading) {
      setTimeout(() => {
        if (!this._disposed && !this.framesLoading) this.onFramesLoaded?.();
      }, 0);
    }
    this._lazyFrames.delete(frame);
    this._frameWritten.delete(frame);
    this._frameSent.delete(frame);
    this._frames.delete(frame);
    this._frameAt.delete(frame);
  }

  /** The `<embed>`s with an address that are not rendered yet, each looked
   *  at again after a paint (`embedsPainted`). */
  private _embedsWaiting = new Set<Element>();

  /**
   * Whether an `<embed>` loads what it names now, which it does only while
   * it is rendered (HTML 4.8.6): one that is not waits, and loads if that
   * changes. It holds nothing a page reaches at once, as an `<iframe>`'s
   * first `about:blank` is, so nothing is lost by waiting, and a `javascript:`
   * address is a network error to it, and no `load`.
   */
  private _embedLoads(embed: Element): boolean {
    this._embedsWaiting.delete(embed);
    const src = (embed.attribs.src ?? '').trim();
    if (!src || !this._seams.drawsFrames || /^javascript:/i.test(src)) {
      return false;
    }
    // a handle that cannot say has no document to hold it back
    const rendered = this._seams.handle.embedRendered?.(embed);
    if (rendered === undefined || rendered) return true;
    this._embedsWaiting.add(embed);
    return false;
  }

  /** A paint: an `<embed>` that was not rendered may be now, its sheets in
   *  or a script having shown it; and a frame's view may be mounted, or
   *  known never to be (`_awaitView`). */
  embedsPainted(): void {
    for (const embed of [...this._embedsWaiting]) {
      this._embedsWaiting.delete(embed);
      if (this._loadsFrame(embed)) this._frameIn(embed);
    }
    for (const frame of [...this._viewsAwaited]) this._awaitView(frame);
  }

  /** What a page's script put into its tree, as HTML's post-connection
   *  steps take it (DOM 4.2.3, "insert"), in tree order once all of it is
   *  in: a frame loaded, a script prepared. `innerHTML` and
   *  `replaceChildren` insert as `appendChild` does: a video site's player
   *  written in on a click, an `<iframe>` of YouTube's embed, loaded only
   *  once a page read its `contentWindow`, and was an empty box. */
  private _connected(
    nodes: readonly AnyNode[],
    parent: ParentNode | null = null,
  ): void {
    this._noteAutofocus(nodes, true);
    // a move runs no insertion steps: a script is not prepared, a frame
    // keeps its document, and what blocked rendering still does
    if (this._moving) return;
    const found = DomUtils.findAll(
      (el) =>
        el.name === 'script' ||
        el.name === 'link' ||
        el.name === 'style' ||
        el.name === 'details' ||
        el.name === 'meta' ||
        FRAME_TAGS.has(el.name),
      nodes as AnyNode[],
    );
    // each blocks the document's rendering where it may still be added to
    // what does (HTML 3.1.6), whatever its preparing does next
    if (found.length) this._renderBlocking.connected(found);
    // a script a node was put in, connected and not started, is prepared
    // by its children changed steps, which run before the post-connection
    // steps of what was put in (DOM 4.2.3, "insert", steps 9 and 12;
    // whatwg/html#10188): one a script made, or one the parser made with
    // no source, which its parse left empty and so not started
    if (
      parent instanceof Element &&
      parent.name === 'script' &&
      nodes.length &&
      !this._disposed &&
      (this._forceAsync.has(parent) || scriptUrlOf(parent) === null)
    ) {
      this._prepareScript(parent);
    }
    // what a shadow tree in what was put in holds is put in with it, in
    // shadow-including tree order (DOM 4.2.3, "insert", step 11): its
    // scripts, which `findAll` does not reach
    const inTrees = this._shadowScripts(nodes);
    const steps = inTrees ? inTreeOrder(found, inTrees, nodes) : found;
    // the frames put in hold no navigable until their own steps run, so a
    // script put in before one finds no window in it
    for (const el of found) {
      if (FRAME_TAGS.has(el.name)) this._framesPending.add(el);
    }
    // the details put in that have yet to be, as DOM's insert takes each
    // node in turn and runs its insertion steps before the next is in
    let pending: Set<Element> | null = null;
    for (const el of found) {
      if (el.name === 'details') (pending ??= new Set()).add(el);
    }
    try {
      for (const el of steps) {
        if (el.name === 'style') {
          this._contextlessStyle(el);
          continue;
        }
        // a `content-language` pragma sets the document's language as it
        // goes in, which its going leaves set (HTML 4.2.5.3), and a
        // referrer policy is the document's from here, the last one put in
        // or changed saying it (HTML 4.2.5.1, `referrer`): a script put in
        // before it fetches under the policy before
        if (el.name === 'meta') {
          if (!isForeign(el)) notePragmaLanguage(el);
          if (shadowIncludingRoot(el) instanceof Document) {
            this._noteReferrer(el, true);
          }
          continue;
        }
        if (el.name === 'details') {
          pending!.delete(el);
          if (namespaceOf(el) === XHTML_NS) {
            this._detailsInserted(el, pending!);
          }
          continue;
        }
        if (this._disposed) return;
        if (el.name === 'script') this._prepareScript(el);
        else if (el.name === 'link') this._preloadLink(el);
        else {
          this._framesPending.delete(el);
          this._frameIn(el, true);
        }
      }
    } finally {
      for (const el of found) this._framesPending.delete(el);
    }
  }

  /** The frames put in whose post-connection steps have yet to run
   *  (`_connected`), which hold no navigable until they do. */
  private readonly _framesPending = new Set<Element>();

  /** The scripts in the shadow trees of what was put in, at any depth, or
   *  null where there are none: a shadow tree goes into the document with
   *  its host, and its scripts are prepared as the host's light tree's
   *  are. Only scripts: a frame or a sheet in a shadow tree is loaded the
   *  way it was. */
  private _shadowScripts(nodes: readonly AnyNode[]): Element[] | null {
    let out: Element[] | null = null;
    const visit = (list: readonly AnyNode[], inTree: boolean): void => {
      for (const node of list) {
        if (!(node instanceof Element)) continue;
        if (inTree && node.name === 'script') (out ??= []).push(node);
        const root = shadowRootOf(node);
        if (root) visit(root.children, true);
        visit(node.children, inTree);
      }
    };
    visit(nodes, false);
    return out;
  }

  /** The elements with `autofocus` put into the document, in the order
   *  they went in, until one takes the focus (HTML 6.6.5, "autofocus
   *  candidates"): what a scan finds the first time it is asked, the
   *  parser's elements from before anything was told of what it makes
   *  among them, and then what the parser and the page's scripts put in.
   *  The document's own, and only where it is top-level. */
  private _autofocus: Element[] | null = null;
  /** The document's autofocus processed flag (HTML 6.6.5): one element
   *  took the focus by it, or something had it first, and no other will. */
  private _autofocused = false;
  /** Whether the document had a target element (`:target`) at the address
   *  it was last asked at, which autofocus does not take the focus from. */
  private _target = false;
  private _targetFor: string | null = null;
  private _targetTree = -1;

  /** The candidates, scanned for the first time they are asked. */
  private _autofocusList(): Element[] {
    if (!this._autofocus) {
      this._autofocus = DomUtils.findAll(
        (el) => el.attribs.autofocus !== undefined,
        this.document.children,
      );
      if (this._autofocus.length) this._wakeForAutofocus();
    }
    return this._autofocus;
  }

  /** Elements put into the document, the ones with `autofocus` among them
   *  candidates now, at the end — again there, where `moved` says a
   *  script's insertion may be of one that went in before. Those put into
   *  a frame's document of this realm's are the top-level document's
   *  (`_noteFrameAutofocus`). */
  private _noteAutofocus(nodes: readonly AnyNode[], moved: boolean): void {
    if (this._autofocused || this.frameParent || this._disposed) return;
    const scanned = this._autofocus !== null;
    const list = this._autofocusList();
    if (!nodes.length) return;
    let added = false;
    let framed: Map<Document, Element[]> | null = null;
    for (const el of DomUtils.findAll(
      (e) => e.attribs.autofocus !== undefined,
      nodes as AnyNode[],
    )) {
      const holder = documentHolding(el);
      if (holder !== this.document) {
        if (holder) {
          framed ??= new Map();
          const els = framed.get(holder);
          if (els) els.push(el);
          else framed.set(holder, [el]);
        }
        continue;
      }
      // a scan made now found them where they are
      if (!scanned) continue;
      const at = list.indexOf(el);
      if (at >= 0) {
        if (!moved) continue;
        list.splice(at, 1);
      }
      list.push(el);
      added = true;
    }
    if (framed) {
      for (const [doc, els] of framed) this._noteFrameAutofocus(doc, els);
    }
    if (added) this._wakeForAutofocus();
  }

  /**
   * `autofocus` elements that went into `doc`, a frame's document with no
   * realm of its own, as candidates of the top-level document it is in,
   * where that document is this realm's (HTML 6.6.5, the insertion steps,
   * whose target is the top-level document): at the end of its list, after
   * anything already in it. None where `doc`'s sandbox holds back what
   * happens by itself, or a document between it and the top-level one is
   * of another origin. Its autofocus is then the top-level document's
   * alone, so it is done with for the `<Html>` that draws it, whose own
   * autofocus of a control raced the flush and took no target element into
   * account (`setAutofocusProcessed`).
   */
  private _noteFrameAutofocus(doc: Document, found: Element[]): void {
    if (this._s.realms.has(doc)) return;
    if ((this._s.sandboxes.get(doc) ?? 0) & SB_AUTOMATIC) return;
    const top = this._topOf(doc);
    if (top === doc || this._realmOf(top) !== this) return;
    // an opaque origin is no other's
    const origin = this._originOfDocument(doc);
    if (origin === 'null') return;
    for (let at = this._frameParent(doc); at; at = this._frameParent(at)) {
      if (this._originOfDocument(at) !== origin) return;
    }
    setAutofocusProcessed(doc);
    if (this._autofocused || !found.length) return;
    const list = this._autofocusList();
    for (const el of found) {
      const at = list.indexOf(el);
      if (at >= 0) list.splice(at, 1);
      list.push(el);
    }
    this._wakeForAutofocus();
  }

  /** Whether a candidate in `doc`, a document of this top-level document's
   *  frames, may take the focus (HTML 6.6.5, "flush autofocus candidates"):
   *  shown in its frame, and its frame in a document shown, all the way up
   *  to this one, with no target element in it or in a document between. */
  private _autofocusIn(doc: Document): boolean {
    if (this._topOf(doc) !== this.document) return false;
    for (
      let at: Document | null = doc;
      at && at !== this.document;
      at = this._frameParent(at)
    ) {
      let fragment = '';
      try {
        fragment = new URL(this._documentUrl(at)).hash.slice(1);
      } catch {}
      if (fragment && indicatedElement(at, fragment) !== null) return false;
    }
    return true;
  }

  /** A rendering step, which flushes the candidates (`autofocusFlush`),
   *  where nothing else would ask for one: never from inside an op. */
  private _wakeForAutofocus(): void {
    setTimeout(() => {
      if (!this._disposed && !this._autofocused) {
        this.entries?.call('__rendering', null);
      }
    }, 0);
  }

  /**
   * HTML 6.6.5, "flush autofocus candidates", at a rendering step of a
   * top-level document: the first candidate still in it that is a
   * focusable area, now done with, as all of them are where something has
   * the focus already — the document's, a frame's in it, or the
   * application's — or its address names an element. The element to focus,
   * 0 for none yet, and -1 once none ever will be.
   */
  /**
   * The document's target element, as its address made it: one taken out
   * of the document since is its target still (HTML 7.4.6.4), so once one
   * is found it holds for the address, and until then it is looked for
   * again as the tree changes — at the end of the parse (`noteTarget`) and
   * at each flush. An empty fragment costs nothing.
   */
  private _noteTarget(): void {
    if (this._targetFor !== this.url) {
      this._targetFor = this.url;
      this._target = false;
      this._targetTree = -1;
    }
    if (this._target || this._targetTree === treeGeneration()) return;
    this._targetTree = treeGeneration();
    let fragment = '';
    try {
      fragment = new URL(this.url).hash.slice(1);
    } catch {}
    this._target = indicatedElement(this.document, fragment) !== null;
  }

  /** Whether an element of this document is drawn, as the `focusable` op
   *  asks: a focusable area is being rendered (HTML 6.6.2). Null where the
   *  document has no layout yet to say, as before its first one. */
  private _rendered(el: Element): boolean | null {
    this.flush();
    const root = this.document.children.find(
      (n): n is Element => n instanceof Element,
    );
    if (!root || !this._handle.elementRect(root)) return null;
    return (
      this._handle.checkVisibility?.(el, {
        opacity: false,
        visibility: true,
      }) ?? !!this._handle.elementRect(el)
    );
  }

  private _autofocusFlush(): number {
    if (this._autofocused || this.frameParent) return -1;
    const done = (): void => {
      this._autofocused = true;
      this._autofocus = [];
    };
    // what happens by itself, which such a sandbox has none of
    if (this.sandbox & SB_AUTOMATIC) {
      done();
      return -1;
    }
    this._noteTarget();
    const list = this._autofocusList();
    if (!list.length) return 0;
    if (
      this._handle.activeElement ||
      // the top-level document's focused area is one of its frames, where
      // the focus is in a document of the frames in it (HTML 6.6.2)
      this._frameToFocus(this.document) ||
      this._focusing ||
      // the application's own focus, which a page never takes — but for a
      // window a page opened, which is a window of its own, whatever else
      // the application draws beside it has
      (!this.auxiliary && this._handle.focusOutside?.()) ||
      this._target
    ) {
      done();
      return -1;
    }
    while (list.length) {
      const el = list.shift()!;
      const holder = documentHolding(el);
      if (!holder) continue;
      if (holder !== this.document) {
        if (!this._autofocusIn(holder)) continue;
        // a frame's document no view draws has nothing to take the focus,
        // which would be lost. One whose frame has a box waits for its view,
        // as the flush waits on what blocks a document's scripts
        // (`frameDrawn`); one whose frame has none, or that no frames are
        // drawn for, is no focusable area, and is passed over (HTML 6.6.5)
        if (!this._s.drawn.get(holder)) {
          if (this._frameShown(holder) === false) continue;
          list.unshift(el);
          return 0;
        }
      }
      if (!focusableElement(el) || isInert(el)) continue;
      // and rendered (HTML 6.6.2, a focusable area): one in a closed dialog,
      // or under `display: none`, has no box, and is passed over for the
      // candidates after it. An `<area>` is drawn as its image is, and has
      // no box of its own; and with no layout yet, the candidate waits
      if (holder === this.document && tagOf(el) !== 'area') {
        const rendered = this._rendered(el);
        if (rendered === null) {
          list.unshift(el);
          return 0;
        }
        if (!rendered) continue;
      }
      done();
      return this.idOf(el);
    }
    return 0;
  }

  /** Whether the frame `doc` is shown in has a box, which a view comes to
   *  draw `doc` in: false where it has none, or no frames are drawn; null
   *  while the document around it is yet to be drawn or laid out. */
  private _frameShown(doc: Document): boolean | null {
    const frame = this._frameOf.get(doc);
    if (!frame || !this._seams.drawsFrames) return false;
    const view = this._drawing(frame);
    if (!view) return null;
    this.flush();
    if (view.elementRect(frame)) return true;
    const around = treeRootOf(frame) as Document;
    const root = around.children.find((n): n is Element => n.type === 'tag');
    return root && view.elementRect(root) ? false : null;
  }

  /** A view came to draw `doc`, a frame's document with no realm of its
   *  own: a candidate of the top-level document's that waited for one may
   *  take the focus now (`_autofocusFlush`). */
  frameDrawn(doc: Document): void {
    const top = this._realmOf(this._topOf(doc));
    if (top && !top._autofocused && top._autofocus?.length) {
      top._wakeForAutofocus();
    }
  }

  /**
   * A `<style>` put into a document no realm runs and no view draws — one
   * `createHTMLDocument` or `DOMParser` made (whatwg/html#4547): it styles
   * nothing, but its imports are fetched all the same, and it hears `load`
   * once they are in, or `error` where one failed, as a connected `<style>`
   * does in every engine. No `<Html>` ever reads such a document's sheets,
   * so nobody else would tell it. One with nothing to import is told
   * nothing, as before.
   */
  private _contextlessStyle(el: Element): void {
    if (isForeign(el)) return;
    const doc = treeRootOf(el);
    if (!(doc instanceof Document) || doc === this.document) return;
    if (this._realmOf(doc) || this._s.drawn.has(doc)) return;
    const urls: string[] = [];
    for (const step of importHead(DomUtils.textContent(el), null)) {
      if (!('url' in step) || !step.url) continue;
      // against its own document's base, which for one a script made is
      // `about:blank`, and a path of the page's origin resolves against
      // nothing there: every engine fetches it from the page's
      const url =
        this._resolve(step.url, el, true) ||
        this._resolve(step.url, null, true);
      if (url) urls.push(url);
    }
    if (!urls.length) return;
    const id = this.idOf(el);
    const fetched = urls.map((url) =>
      this._timedFetch({
        url,
        method: 'GET',
        headers: [],
        body: null,
        mode: 'no-cors',
        credentials: 'include',
        destination: 'style',
        initiator: 'css',
      }).then(
        (response) => {
          release(response);
          const type = (
            response.headers.find(
              ([n]) => n.toLowerCase() === 'content-type',
            )?.[1] ?? ''
          ).toLowerCase();
          return (
            response.status >= 200 &&
            response.status < 300 &&
            /^\s*text\/css\b/.test(type)
          );
        },
        () => false,
      ),
    );
    void Promise.all(fetched).then((all) => {
      if (this._disposed) return;
      this.entries?.call('__fire', [id, all.every(Boolean) ? 'load' : 'error']);
    });
  }

  /**
   * A `<link rel=preload>` or `modulepreload` a page's script put in, of
   * anything but what `<Html>` asks for itself and tells of (`preloadKind`:
   * a sheet, an image, a script, a font): a preload `as=fetch` or
   * `as=track` (`hostPreload`), or a module, asked for, so
   * that it hears `load` or `error` (HTML 4.2.4), which is all it is for
   * here. A page's loader can wait on it before it puts the script in, as
   * Squoosh's does: with neither told, its editor never loaded.
   */
  private _preloadLink(el: Element): void {
    const { rel, href } = el.attribs;
    if (!rel || !href || isForeign(el) || preloadKind(el)) return;
    const prefetch = /(?:^|\s)prefetch(?:\s|$)/i.test(rel);
    const dictionary = /(?:^|\s)compression-dictionary(?:\s|$)/i.test(rel);
    if (
      !prefetch &&
      !dictionary &&
      !/(?:^|\s)(?:preload|modulepreload)(?:\s|$)/i.test(rel)
    ) {
      return;
    }
    const id = this.idOf(el);
    const tell = (type: string) => {
      if (!this._disposed) this.entries?.call('__fire', [id, type]);
    };
    if (dictionary) {
      // a dictionary, fetched for a later response to be coded against
      // (RFC 9842, 3; HTML's `compression-dictionary` link type): in CORS,
      // whatever its `type`, under its `referrerpolicy`, and with no
      // integrity. The network keeps it where its response says
      // `Use-As-Dictionary`, once its body is in, and it is heard of by its
      // `load` or `error`. One whose URL does not parse asks for nothing
      // and is told nothing, against its own document's base
      const url = this._resolve(href, el, true);
      if (!url) return;
      const cors = el.attribs.crossorigin;
      this._timedFetch({
        url,
        method: 'GET',
        headers: [],
        body: null,
        mode: 'cors',
        credentials:
          cors !== undefined && cors.toLowerCase() === 'use-credentials'
            ? 'include'
            : 'same-origin',
        destination: '',
        initiator: 'link',
        ...(el.attribs.referrerpolicy !== undefined && {
          referrerPolicy: el.attribs.referrerpolicy,
        }),
      }).then(
        (response) => {
          release(response);
          const { status } = response;
          tell(status >= 200 && status < 300 ? 'load' : 'error');
        },
        () => tell('error'),
      );
      return;
    }
    if (prefetch) {
      // a prefetch is the document's own request, held to its policies and
      // to Mixed Content at each hop as a `fetch` is (HTML 4.6.7.15; Fetch's
      // destination "", no-cors): it is heard of by its `load` or `error`
      let url: string;
      try {
        url = this._resolve(href);
      } catch {
        return;
      }
      this._timedFetch({
        url,
        method: 'GET',
        headers: [],
        body: null,
        mode: 'no-cors',
        credentials: 'include',
        destination: '',
        initiator: 'link',
      }).then(
        (response) => {
          release(response);
          const { status } = response;
          tell(
            status === 0 || (status >= 200 && status < 300) ? 'load' : 'error',
          );
        },
        () => tell('error'),
      );
      return;
    }
    // a preload is of an `as` some preload is for, its `type` one that
    // takes, and else nothing: no request and no event (HTML 4.6.7.12).
    // `fetch` and `track` are the page's own requests, timed with the
    // link for their initiator, each by its `crossorigin` as its element's
    // would be
    if (!/(?:^|\s)modulepreload(?:\s|$)/i.test(rel)) {
      const as = hostPreload(el);
      if (!as) return;
      let url: string;
      try {
        url = this._resolve(href);
      } catch {
        return;
      }
      const cors = el.attribs.crossorigin;
      const withCredentials =
        cors !== undefined && cors.toLowerCase() === 'use-credentials';
      // and timed, so the page reads its resource timing entry, the link
      // its initiator (Resource Timing 2; WPT's `supported-as-values`). Its
      // response is the document's preloaded resource, which the first
      // request of the same key takes rather than fetching again
      // (`_takePreload`): the page's `fetch` of what it preloaded is one
      // download, and one entry
      // a potential-CORS request, by its `crossorigin` (HTML 2.5.4): with
      // none, `no-cors` and credentials included, which only a `fetch()` of
      // the same mode takes, as in every browser
      const request: PageRequest = {
        url,
        method: 'GET',
        headers: [],
        body: null,
        mode: cors !== undefined ? 'cors' : 'no-cors',
        credentials:
          cors === undefined || withCredentials ? 'include' : 'same-origin',
        redirect: 'follow',
        destination: as === 'fetch' ? '' : 'track',
        initiator: 'link',
      };
      const key = preloadKey(request);
      const made = this._timedFetch(request);
      // where one of the same key is on its way already, this is the one
      // a request takes, and that one's response goes
      this._preloads.get(key)?.then(release, () => {});
      this._preloads.set(key, made);
      made.then(
        (response) => {
          const { status } = response;
          tell(
            status === 0 || (status >= 200 && status < 300) ? 'load' : 'error',
          );
        },
        () => tell('error'),
      );
      return;
    }
    // a module of a destination no module is for is an error and no
    // request (HTML 4.6.7.13); an `as` no destination is, `script`
    const as = (el.attribs.as ?? '').trim().toLowerCase();
    if (NOT_MODULE_DESTINATIONS.has(as)) {
      void Promise.resolve().then(() => tell('error'));
      return;
    }
    let url: string;
    try {
      url = this._resolve(href);
    } catch {
      return;
    }
    // into the realm's module map, where an `import()` of it finds it, and
    // the two are one fetch
    const preload = this.entries?.preloadModule;
    if (preload) {
      // of the module type its `as` names: `json`, `style` and `text` are
      // a JSON, a CSS and a text module's, and any other a script's
      const type = MODULE_PRELOAD_TYPES[as] ?? 'javascript';
      preload.call(this.entries, url, type).then(
        (came) => tell(came ? 'load' : 'error'),
        () => tell('error'),
      );
      return;
    }
    // else a module, in CORS, timed as Resource Timing has it for one:
    // `other`
    const cors = el.attribs.crossorigin;
    this._timedFetch({
      url,
      method: 'GET',
      headers: [],
      body: null,
      mode: 'cors',
      credentials:
        cors !== undefined && cors.toLowerCase() === 'use-credentials'
          ? 'include'
          : 'same-origin',
      destination: 'script',
      initiator: 'other',
    }).then(
      (response) => {
        release(response);
        tell(
          response.status >= 200 && response.status < 300 ? 'load' : 'error',
        );
      },
      () => tell('error'),
    );
  }

  /** A request the document makes for a link, timed as a page's `fetch`
   *  is, so the page reads its resource timing entry (`_markTiming`). */
  private _timedFetch(request: PageRequest): Promise<FetchResponse> {
    const clock: ResourceClock = { start: performance.now(), hops: [] };
    return this._fetchFor(request, new AbortController().signal, clock).then(
      (response) => {
        clock.end = performance.now();
        clock.bytes = response.bytes?.length ?? response.body?.length ?? 0;
        this._markTiming(clock, timingOf(request));
        return response;
      },
      (error: unknown) => {
        clock.failed = true;
        clock.end = performance.now();
        this._markTiming(clock, timingOf(request));
        throw error;
      },
    );
  }

  /**
   * A script a page's script put into its document, prepared as HTML
   * prepares one that becomes connected (4.12.1.1): an inline classic one
   * runs now, inside the insertion, as a script of its own
   * (`ScriptEngine.exec`), and is started for good (`inert`). Google's
   * sign-in page puts its BotGuard program in a `<script>`, takes it out
   * again at once and reads the global the program made, as jQuery's
   * `globalEval` does; met as `<Html>` next read the tree, it ran a task
   * late, or, taken out by then, never, and the page threw. On Node the
   * context runs the microtasks queued so far as the script ends
   * (`microtaskMode: 'afterEvaluate'`), where HTML leaves them for the end
   * of the outer script, as it does for a worker's `importScripts`
   * (`ScriptEngine.runNested`).
   *
   * One with a `src`, and a module, is handed to the runner now
   * (`scriptConnected`), which fetches it and runs it when HTML would.
   * Met as `<Html>` next read the tree, they were met in the document's
   * order, and Google's module loader puts each module it loads at the top
   * of the `<head>`, so the modules it needs run in the order it put them
   * in (`inOrder`) were met backwards: on Google Photos' shared albums a
   * module ran before the one defining a class it needs. An empty one is
   * still met as `<Html>` reads the tree.
   */
  private _prepareScript(el: Element): void {
    const exec = this.entries?.exec;
    if (!exec || this.inert.has(el) || !isStyleOrScript(el)) return;
    // one a reopened document's parser made is that parser's to run
    // (`_frameDrive`)
    if (this._frameParserMade.has(el)) return;
    if (!this._inDocument(el)) {
      this._prepareFrameScript(el);
      return;
    }
    this._emptiedByPolicy.delete(el);
    // its child text content: the text of its children, and not of what
    // they hold, held to Trusted Types where it is not what the parser or
    // a sink set (`_trustedScriptText`). That comes before its type is read
    // (HTML 4.12.1.1, step 5 before step 8), since a default policy may
    // change the type as it is asked
    const code = this._trustedScriptText(el);
    if (code === null) return;
    // what a default policy emptied returns at step 6, and is no script for
    // the document's later look at its scripts to run with the text it had
    if (!code && childTextOf(el)) this._emptiedByPolicy.add(el);
    const { attribs } = el;
    const type = scriptTypeOf(el);
    const classic = isClassicScriptType(type);
    const module = type === 'module';
    // an import map a page's script puts in is registered as it goes in
    // (HTML 4.12.1.1: an inline one "immediately executes"), so a
    // resolution on the next line reads it
    if (type === 'importmap' || type === 'speculationrules') {
      this.scriptConnected?.({
        type,
        src:
          attribs.src === undefined
            ? null
            : attribs.src && this._resolve(attribs.src),
        text: code,
        element: el,
      });
      return;
    }
    if (!classic && !module) return;
    // an SVG script's source is its `href`, and a `src` is no attribute
    // of its
    const src =
      namespaceOf(el) === SVG_NS
        ? (attribs.href ?? attribs['xlink:href'])
        : attribs.src;
    if (src !== undefined || module) {
      this.scriptConnected?.({
        type,
        src: src === undefined ? null : src && this._resolve(src),
        text: code,
        element: el,
      });
      return;
    }
    if (!code) return;
    this.inert.add(el);
    if (attribs.nomodule !== undefined || scriptForOther(el)) return;
    if (!this._inlineAllowed(el, code, true)) return;
    exec.call(this.entries, code, this.url, this.idOf(el));
  }

  /**
   * A script's source text as it is prepared (Trusted Types, 4.9.1, the
   * "prepare the script element" steps): its child text content, unless
   * that is no longer its `[[ScriptText]]` and the document's policies
   * require Trusted Types — text put in by a way that takes no Trusted Type,
   * a `Text` appended, a `nodeValue`, `innerHTML` — when it is what the
   * default policy makes of it, under the sink its element's interface
   * names. Null where that is refused, and the script is not run: it is
   * marked started, as nothing else is to run it.
   */
  private _trustedScriptText(el: Element): string | null {
    const code = childTextOf(el);
    if (code === scriptTextOf(el) || !this._requiresTrustedTypes()) {
      return code;
    }
    // the host says Trusted Types are required, which the realm may not
    // have heard yet: a `<meta>` a running script put in tells it once that
    // script returns (`csp.changed`)
    const answer = this.entries?.call('__scriptText', [
      code,
      namespaceOf(el) === SVG_NS,
    ]);
    if (typeof answer === 'string') return answer;
    // nor run by the document's later look at its scripts
    this.inert.add(el);
    return null;
  }
  /** The scripts whose last preparation found their text emptied by the
   *  default policy (`_prepareScript`). */
  private readonly _emptiedByPolicy = new WeakSet<Element>();
  /** Whether a script's last preparation returned because the default
   *  policy emptied its text: the runner starts no such script from the
   *  text it holds. */
  emptiedByPolicy(el: Element): boolean {
    return this._emptiedByPolicy.has(el);
  }
  /** Whether a policy of the document's, enforced or reported, says
   *  `require-trusted-types-for`. */
  private _requiresTrustedTypes(): boolean {
    this.cspScan();
    return this.csp.policies.some((p) =>
      p.directives.has('require-trusted-types-for'),
    );
  }

  /** What the policies said of each `<style>`'s text, kept: the scan asks
   *  again at every revision of the document. */
  private _styleAsked = new WeakMap<
    Element,
    { text: string; attribute: string; allowed: boolean; allows: boolean }
  >();
  /** What the policies said of each element's `on…` attributes, by their
   *  name and value: judged once, as each is set. */
  private _handlersJudged = new WeakMap<Element, Map<string, boolean>>();
  /** Whether an `on…` attribute's value may be an element's handler
   *  (`script-src-attr`), told once a name and a value. */
  private _handlerAllowed(el: Element, name: string, value: string): boolean {
    if (!this._policed(el)) return true;
    let judged = this._handlersJudged.get(el);
    if (!judged) this._handlersJudged.set(el, (judged = new Map()));
    const key = `${name}\u0000${value}`;
    let allowed = judged.get(key);
    if (allowed === undefined) {
      this.cspScan(el);
      allowed = this.csp.inline('script attribute', value, '', el, {
        sourceFile: this.url,
      });
      judged.set(key, allowed);
    }
    return allowed;
  }
  /** The `on…` attributes of what the parser made, judged as they were set
   *  there. */
  private _judgeMade(made: readonly AnyNode[]): void {
    const seen = new WeakSet<AnyNode>();
    const walk = (node: AnyNode): void => {
      if (!(node instanceof Element) || seen.has(node)) return;
      seen.add(node);
      for (const name in node.attribs) {
        if (name.length > 2 && name.startsWith('on')) {
          this._handlerAllowed(node, name, node.attribs[name]);
        }
      }
      if (tagOf(node) !== 'template')
        for (const kid of node.children) walk(kid);
    };
    for (const node of made) walk(node);
  }

  /** What the policies said of each `<base>`'s `href`, kept. */
  private _baseAsked = new WeakMap<
    Element,
    { href: string; allowed: boolean }
  >();
  /** Whether a `<base href>` may be the document's base (`base-uri`, CSP 3,
   *  6.3.1.1): resolved against the document's address. */
  private _baseAllowed(el: Element, href: string): boolean {
    if (!this._policed(el)) return true;
    const asked = this._baseAsked.get(el);
    if (asked && asked.href === href) return asked.allowed;
    let url: string;
    try {
      url = new URL(href.trim(), this.creator ?? this.url).href;
    } catch {
      return true;
    }
    this.cspScan(el);
    const allowed = this.csp.allowsUrl('base-uri', url, el, {
      sourceFile: this.url,
    });
    this._baseAsked.set(el, { href, allowed });
    return allowed;
  }
  /** The `style` attribute each element's CSSOM last wrote. */
  private _styleByCssom = new WeakMap<Element, string>();
  /** The policies of each document this realm holds that runs in no realm
   *  of its own, which its view's styles are put to (`frameStylePolicies`). */
  private readonly _framePolicies = new WeakMap<Document, FrameStylePolicies>();
  /** The pages the host shows in a frame itself, a refused one's
   *  (`_frameErrorPage`), which have no policies of a page's. */
  private readonly _ownPages = new WeakSet<Document>();
  /** Whether any document has had its policies made, which the questions
   *  of an element's style ask before looking for its document's. */
  private _framePoliciesMade = false;
  /**
   * The policies of a frame's document this realm holds, which runs in no
   * realm of its own, made once (`FrameStylePolicies`): those it inherits
   * from this document where it is local (CSP 3, 4.2.1, as `throughWorker`'s
   * requests have it), its response's and its head's. Its view's cascade
   * asks them of its `style` attributes, and its scan of its `<style>`s, as
   * this document's ask this host's, and so does what a page reads of its
   * styles with no view (`_frameComputed`): without them a `<meta>` a page
   * wrote into a frame's `about:blank` held back none of its styles. Null
   * for a document that is no such frame's.
   */
  frameStylePolicies(doc: Document): FrameStylePolicies | null {
    const made = this._framePolicies.get(doc);
    if (made) return made;
    const frame = this._frameOf.get(doc);
    if (doc === this.document || !frame || this._ownPages.has(doc)) return null;
    // a document with a realm of its own is that realm's host's to gate
    if (styleGateOf(doc)) return null;
    // where it came from, whose policies it holds whatever `document.open`
    // has made of its address since (`frameAddressOf`)
    const url = this.frameAddressOf(frame) ?? 'about:blank';
    const local = /^(about:|blob:|data:)/i.test(url);
    if (local) this.cspScan();
    const policies = new FrameStylePolicies(doc, {
      url: () => url,
      origin: () => (local ? this._cspSelf() : originOf(url) || 'null'),
      referrer: () => this.url,
      status: () => (/^https?:/i.test(url) ? 200 : 0),
      tell: (v, target) => this._tellViolation(v, target),
      send: (to, body, type) => this._sendReport(to, body, type),
      headers: this.responseHeadersOf(doc),
      inherited: local ? this.csp : null,
      nonceOf: (el) => this.nonceOf(el),
      cssomWrote: (el) => this._styleByCssom.get(el),
    });
    this._framePolicies.set(doc, policies);
    this._framePoliciesMade = true;
    setStyleGate(doc, policies.gate);
    return policies;
  }
  /** The policies of the frame's document an element is in, where it is in
   *  one this realm holds (`frameStylePolicies`): none looked for on a page
   *  that has had no frame. */
  private _framePoliciesOf(el: Element): FrameStylePolicies | null {
    if (!this._framePoliciesMade && !this._s.frameList.size) return null;
    const root = shadowIncludingRoot(el);
    return root === this.document || !(root instanceof Document)
      ? null
      : this.frameStylePolicies(root);
  }
  /** Whether a `<style>`'s text may style the document (HTML 4.2.6,
   *  "update a style block"; `style-src-elem`), or an element's `style`
   *  attribute (`style-src-attr`): what CSSOM wrote there may. */
  /** A `style` attribute's text as CSSOM reads its declarations: none
   *  where the document's policies refuse it as inline style, since its
   *  block is then never parsed (CSSOM 6.7.1, HTML's `style` attribute). */
  private _inlineStyle(el: Element): string | undefined {
    const text = el.attribs.style;
    if (text === undefined) return text;
    const frame = this._framePoliciesOf(el);
    if (frame) {
      return frame.allows(el, text, 'style attribute') ? text : undefined;
    }
    if (!this.csp.policies.length) return text;
    return this._styleAllowed(el, text, 'style attribute') ? text : undefined;
  }

  /** Whether a `<style>` makes a sheet, which one its document's policies
   *  refuse does not. */
  private _styleSheetAllowed(el: Element): boolean {
    const frame = this._framePoliciesOf(el);
    if (frame) return frame.allows(el, DomUtils.textContent(el), 'style');
    return (
      !this.csp.policies.length ||
      this._styleAllowed(el, DomUtils.textContent(el), 'style')
    );
  }

  private _styleAllowed(
    el: Element,
    text: string,
    type: 'style' | 'style attribute',
  ): boolean {
    if (!this._policed(el) || !this._policedBefore(el)) return true;
    const attribute = type === 'style attribute';
    if (attribute && this._styleByCssom.get(el) === text) return true;
    let asked = this._styleAsked.get(el);
    if (!asked) {
      asked = { text: '', attribute: '', allowed: true, allows: true };
      this._styleAsked.set(el, asked);
      asked.text = asked.attribute = '\u0000';
    }
    if (attribute ? asked.attribute === text : asked.text === text) {
      return attribute ? asked.allows : asked.allowed;
    }
    this.cspScan(el);
    const allowed = this.csp.inline(
      type,
      text,
      attribute ? '' : this.nonceOf(el),
      el,
      { sourceFile: this.url },
    );
    if (attribute) {
      asked.attribute = text;
      asked.allows = allowed;
    } else {
      asked.text = text;
      asked.allowed = allowed;
    }
    return allowed;
  }

  /** Whether the document's policies let an inline script run (HTML
   *  4.12.1.1, "prepare the script element", step 19). */
  private _inlineAllowed(el: Element, code: string, dynamic = false): boolean {
    this.cspScan(el);
    // `dynamic` for one a script put in, which `'strict-dynamic'` trusts
    return this.csp.inline(
      'script',
      code,
      this.nonceOf(el),
      el,
      { sourceFile: this.url },
      dynamic,
    );
  }

  /**
   * An inline script a `document.write` wrote, run before the write
   * returns, as HTML's parser runs one at a script nesting level above one
   * (`HtmlSource.write`): as a script of its own, started for good, and
   * writing at the insertion point after it. What the parser made before
   * it is told to the page first, as at a script the parse waits at.
   */
  private _runWritten(el: Element): void {
    const exec = this.entries?.exec;
    if (!exec || this.inert.has(el)) return;
    const { attribs } = el;
    let code = '';
    for (const kid of el.children) if (kid instanceof Text) code += kid.data;
    // one with nothing in it, as one the parser met (`ScriptRunner.add`)
    if (!code) {
      this.unstarted(el);
      return;
    }
    if (!isClassicScriptType(scriptTypeOf(el))) {
      this.unstarted(el);
      return;
    }
    this.inert.add(el);
    if (attribs.nomodule !== undefined || scriptForOther(el)) return;
    if (!this._inlineAllowed(el, code)) return;
    const made = this.parserInserted();
    if (made) this.entries?.call('__mutated', [made.body, made.media]);
    const outer = this.writing;
    this.writing = el;
    try {
      exec.call(this.entries, code, this.url, this.idOf(el));
    } finally {
      this.writing = outer;
    }
  }

  /** Whether a node is in the document drawn, or in a shadow tree that is:
   *  Contentsquare keeps its frame in a closed one. */
  private _inDocument(node: AnyNode): boolean {
    return shadowIncludingRoot(node) === this.document;
  }

  /**
   * Whether a node is in a document this realm shows: its own, or that of a
   * frame it loads (`_loadsFrame`) whose document has no realm of its own,
   * which the frame's view draws. A page's script shows a popover or a
   * modal dialog there into that document's top layer, as it would in its
   * own (WPT's popover-removal-2), where only its own was taken.
   */
  private _inShownDocument(node: AnyNode): boolean {
    const root = shadowIncludingRoot(node);
    if (root === this.document) return true;
    if (!(root instanceof Document) || this._s.realms.has(root)) return false;
    const holder = this._frameOf.get(root);
    return (
      !!holder && this._frames.get(holder) === root && this._loadsFrame(holder)
    );
  }

  /**
   * Whether a frame is one this realm loads: in this document, or in the
   * document of one of its frames that has no realm of its own and is shown,
   * which nothing else would load it from (`_holdsFrames`).
   */
  private _loadsFrame(frame: Element): boolean {
    let at: AnyNode = frame;
    for (let depth = 0; depth < MAX_FRAME_DEPTH; depth += 1) {
      const doc = shadowIncludingRoot(at);
      if (doc === this.document) return true;
      if (!(doc instanceof Document) || !this._holdsFrames(doc)) return false;
      const holder = this._frameOf.get(doc);
      if (!holder || this._frames.get(holder) !== doc) return false;
      at = holder;
    }
    return false;
  }

  /**
   * Whether a frame's document of this realm's loads the frames in it here:
   * one with no realm of its own, of this realm's origin, or a sandbox's,
   * whose every frame is of an origin of none (`_frameSandbox`). Another
   * origin's holds frames whose `about:blank` and `srcdoc` would be its own,
   * which this realm has no way to give them, so it holds none, as before.
   */
  private _holdsFrames(doc: Document): boolean {
    if (this._s.realms.has(doc) || this._xml.has(doc)) return false;
    const holder = this._frameOf.get(doc);
    if (!holder) return false;
    return (
      ((this._s.sandboxes.get(doc) ?? 0) & SB_ORIGIN) !== 0 ||
      this._reaches(holder)
    );
  }

  /**
   * An element's computed style in a frame's document, which nothing here
   * draws: worked out by `<Html>`'s cascade from the user agent's sheet and
   * the document's own `<style>`s, at the frame's size, and read as
   * `getComputedStyle` reads the document's. The cascade is kept while
   * the sheets read the same — Acid3's selector tests add a rule and ask
   * at once. Null for a node in no frame's document.
   */
  private _frameStyle(
    el: Element,
    pseudo: ComputedPseudo,
  ): Record<string, string> | null {
    const style = this._frameComputed(el, pseudo);
    return style ? cssomStyle(style, 1, null) : null;
  }

  /** `_frameStyle`, as the cascade computed it. */
  private _frameComputed(
    el: Element,
    pseudo: ComputedPseudo,
  ): ComputedStyle | null {
    let top: AnyNode = el;
    while (top.parent) top = top.parent;
    const doc = top as Document;
    if (!this._frameOf.has(doc)) return null;
    // what its policies let style it: its `<style>`s, and its elements'
    // `style` attributes, which the cascade asks as it styles each
    const policies = this.frameStylePolicies(doc);
    // its sheets, each under its `media` as the document's are, and none
    // of another type, disabled, or whose `media` holds nowhere here, as
    // `print` does (HTML 4.2.6): a page sets a frame's `media` and reads
    // what it styles at once. A `<link>`'s is the text the view that draws
    // the document loaded, which the realm has no other way to: one no view
    // has loaded styles nothing yet
    let loaded: Map<AnyNode, string> | null = null;
    const linkedText = (link: Element): string | null => {
      loaded ??= new Map(
        (this._s.drawn.get(doc)?.styleSheets() ?? []).flatMap((sheet) =>
          sheet.element ? [[sheet.element as AnyNode, sheet.text]] : [],
        ),
      );
      return loaded.get(link) ?? null;
    };
    const styles = DomUtils.findAll(
      (e) =>
        (e.name === 'style' &&
          isStyleOrScript(e) &&
          styleIsCss(e) &&
          !sheetDisabled(e) &&
          (!policies ||
            policies.allows(e, DomUtils.textContent(e), 'style'))) ||
        (e.name === 'link' &&
          !isForeign(e) &&
          relTokens(e.attribs.rel).includes('stylesheet') &&
          linkApplies(e, relTokens(e.attribs.rel)) === 'yes' &&
          !sheetDisabled(e)),
      doc.children,
    ).flatMap((s) => {
      const media = DomUtils.getAttributeValue(s, 'media') ?? '';
      const under = sheetConditions(media);
      if (under === false) return [];
      const text = s.name === 'link' ? linkedText(s) : DomUtils.textContent(s);
      return text === null ? [] : [{ text, media, under }];
    });
    // its viewport is the frame's content box, where the frame is drawn:
    // Acid3's media queries ask a frame of 0 by 0, then of 100 by 100
    const size = this._frameSize(doc);
    const screen = this._screen();
    const look = frameLook(this._frameScheme(doc));
    const key = `${size.width}x${size.height} ${screen.width}x${screen.height} ${look.preferredScheme}\u0000${styles
      .map(({ text, media }) => `${media}\u0001${text}`)
      .join('\u0000')}`;
    let kept = this._frameStyles.get(doc);
    if (!kept || kept.key !== key) {
      const sheets: Stylesheet[] = [uaStylesheet(look)];
      const layers = new Map<string, number>();
      let order = 0;
      for (const { text, under } of styles) {
        const sheet = parseStylesheet(
          text,
          0,
          layers,
          null,
          under ? [under] : null,
        );
        for (const rule of sheet.rules) rule.order = order++;
        order += 1;
        sheets.push(sheet);
      }
      const cascade = new Cascade(
        sheets,
        look,
        size.width,
        size.height,
        1,
        null,
        null,
        null,
        null,
        null,
        null,
        [],
        null,
        this._xml.has(doc),
        isQuirksDocument(doc),
      );
      cascade.frameElement = this._frameOf.get(doc) ?? null;
      cascade.screen = screen;
      // and the timeline its animations run on, which outlives a cascade
      // made again for other sheets or another size, as a document's does
      kept = {
        key,
        cascade,
        timeline: kept?.timeline ?? new AnimationTimeline(),
      };
      this._frameStyles.set(doc, kept);
    }
    const { cascade, timeline } = kept;
    cascade.styleGate = policies?.gate ?? null;
    // its animations, at the time it is read, where no view draws it: one
    // starts as it is first styled, since nothing paints it. Where a view
    // does, they run on the view's timeline, which a page's seek reaches,
    // and are read here at rest, a forwards fill at its end
    timeline.now = animationClock.now();
    cascade.timeline = this._s.drawn.has(doc) ? null : timeline;
    // its containers are as big as the view that draws it laid them out,
    // where one does (CSS Conditional 5, 3.1): with none, a `cqw` was the
    // viewport's and a size query never matched
    const drawn = this._s.drawn.get(doc) as
      (HtmlHandle & Partial<HandleInternals>) | undefined;
    cascade.laidOutSize = drawn?.containerSize
      ? (e) => drawn.containerSize!(e)
      : null;
    // what css-select kept of a tree is good while no tree changed
    if (this._foreignSeen !== this._s.foreignChanges) {
      this._foreignSeen = this._s.foreignChanges;
      treesChanged();
    }
    // each styled before what it holds, and kept for this read, which is
    // where a container query or unit finds the container above it
    const styled = new Map<Element, ComputedStyle>();
    const styleOf = (e: Element): ComputedStyle => {
      let style = styled.get(e);
      if (!style) {
        style = cascade.styleFor(
          e,
          e.parent instanceof Element ? styleOf(e.parent) : cascade.initial,
          false,
        );
        styled.set(e, style);
      }
      return style;
    };
    cascade.stylesOf = (e) => styled.get(e);
    const style = styleOf(el);
    if (pseudo === 'before' || pseudo === 'after') {
      return cascade.pseudoComputedStyle(el, pseudo, style);
    }
    const name = pseudo ? highlightKey(pseudo) : null;
    if (name === null) return style;
    // a highlight's, each over its parent's (`Cascade.highlightPseudoStyle`)
    const chain: Element[] = [];
    for (let at: AnyNode | null = el; at instanceof Element; at = at.parent) {
      chain.push(at);
    }
    let found: HighlightPseudoStyle | null = null;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      found = cascade.highlightPseudoStyle(
        chain[i],
        styleOf(chain[i]),
        name,
        found,
      );
    }
    return found?.style ?? null;
  }

  /** The scheme a frame's document is told the reader prefers: its
   *  element's, as the view that draws the element answers it
   *  (`HtmlViewNode.frameSchemeOf`), and the light one where nothing draws
   *  it. */
  private _frameScheme(doc: Document): 'light' | 'dark' {
    const frame = this._frameOf.get(doc);
    if (!frame || !this._inShownDocument(frame)) return 'light';
    this.flush();
    const view = (this._drawing(frame) ?? this._seams.handle) as HtmlHandle &
      Partial<HandleInternals>;
    return view.frameScheme?.(frame) ?? 'light';
  }

  /** The size of a frame's viewport: its element's content box as layout
   *  used it, in the frame's own CSS pixels, and HTML's default where it is
   *  in none. Not its rect, which a `zoom` on the frame or around it and a
   *  transform scale: a frame's document is laid out at its CSS size and
   *  drawn zoomed (CSS Viewport 1, 5). */
  private _frameSize(doc: Document): { width: number; height: number } {
    const frame = this._frameOf.get(doc);
    if (!frame || !this._inShownDocument(frame)) return FRAME_SIZE;
    this.flush();
    // measured by the view that draws it, a frame's in a frame's document
    const view = this._drawing(frame) ?? this._seams.handle;
    const rect = view.elementRect(frame);
    const style = view.computedStyle(frame, null);
    if (!rect || !style) return FRAME_SIZE;
    const px = (...names: string[]): number =>
      names.reduce(
        (sum, name) => sum + (parseFloat(style[name] ?? '') || 0),
        0,
      );
    // a used size, which is the border box's under `border-box`
    const edges = style['box-sizing'] === 'border-box';
    return {
      width: Math.max(
        0,
        px('width') -
          (edges
            ? px(
                'border-left-width',
                'border-right-width',
                'padding-left',
                'padding-right',
              )
            : 0),
      ),
      height: Math.max(
        0,
        px('height') -
          (edges
            ? px(
                'border-top-width',
                'border-bottom-width',
                'padding-top',
                'padding-bottom',
              )
            : 0),
      ),
    };
  }

  /** A document of its own made of markup, as `DOMParser` and
   *  `createHTMLDocument` make one: with an `<html>`, a `<head>` and a
   *  `<body>` where the markup has none, as HTML's parser makes them, and
   *  none of its scripts ever run — but a frame's the browser runs in a
   *  realm of its own (`live`). */
  private _documentOf(
    markup: string,
    document = false,
    live = false,
    srcdoc = false,
    scripting = true,
  ): Document {
    // what a frame loads is a document's markup, and so is `DOMParser`'s,
    // which attaches no shadow root a template declares
    const tree = this._htmlTree(
      markup,
      document && live,
      document,
      document && scripting,
    );
    const doc = new Document([]);
    for (const kid of tree) DomUtils.appendChild(doc, kid);
    // its mode is its parser's, but for an `iframe srcdoc` document, which
    // is never in quirks mode (HTML 13.2.6.4.1)
    if (!srcdoc && this._treeRead) keepQuirks(this._treeRead, doc);
    this._documents.add(doc);
    return doc;
  }

  /**
   * Markup parsed as HTML's fragment parsing parses it in `context` (HTML
   * 13.4): inside a `<script>`, a `<style>` and the other raw text elements
   * it is their text, whatever it holds, and inside a `<textarea>` or a
   * `<title>` their text with its character references read; anywhere
   * else, nodes. `next/script` sets an inline script's source as its
   * `innerHTML`, and yahoo.com's had `s<e` in it, which parsed as markup
   * cut the script off at a tag. In an XML document `innerHTML` and its
   * kin read XML (`_parseXml`); `setHTMLUnsafe` and `setHTML`, which say
   * `declarative`, are HTML's fragment parsing in any document (HTML 8.5).
   */
  private _parseIn(
    context: AnyNode | null,
    markup: string,
    declarative = false,
  ): ChildNode[] {
    if (
      !declarative &&
      context &&
      anyXmlDocuments() &&
      this._xml.has(this._ownerOf(context))
    ) {
      return this._parseXml(context, markup);
    }
    const name =
      context instanceof Element && !isForeign(context) ? context.name : '';
    if (RAW_TEXT.has(name)) return markup ? [new Text(markup)] : [];
    if (name === 'textarea' || name === 'title') {
      const held = parseFragment(`<${name}>${markup}</${name}>`).find(
        (k) => k instanceof Element && k.name === name,
      );
      const data = held ? DomUtils.textContent(held) : '';
      return data ? [new Text(data)] : [];
    }
    return this._parse(
      markup,
      declarative,
      context instanceof Element ? context : null,
    );
  }

  /** Whether an element is HTML's `<html>`, which no insertion method puts
   *  anything in or beside. */
  private static _htmlRoot(el: Element): boolean {
    return tagOf(el) === 'html' && namespaceOf(el) === HTML_NAMESPACE;
  }

  /** Where an insertion method puts what it parsed inside a node: a
   *  template's contents, or the node (HTML 8.5.2, "target for HTML
   *  insertion"). */
  private _insertionTarget(node: AnyNode): ParentNode {
    if (node instanceof Element) {
      return tagOf(node) === 'template'
        ? (TEMPLATE_CONTENTS.get(node) ?? templateContent(node))
        : node;
    }
    if (node instanceof Document) return node;
    throw hierarchy('This node has no children.');
  }

  /** Where an insertion method puts what it parses (HTML 8.5.2): the parent,
   *  the child it goes before, and the context it is parsed in. `set` and
   *  `append` and `prepend` are inside the node, the rest beside it. Null
   *  where nothing goes anywhere: a node with no parent, for the methods
   *  that are not streams, which throw. Throws where HTML refuses the
   *  place. */
  private _insertionPlace(
    node: AnyNode,
    where: string,
    stream: boolean,
  ): {
    parent: ParentNode;
    before: ChildNode | null;
    context: Element | null;
  } | null {
    if (where === 'set' || where === 'append' || where === 'prepend') {
      const target = this._insertionTarget(node);
      if (
        where !== 'set' &&
        target instanceof Element &&
        DomHost._htmlRoot(target)
      ) {
        throw hierarchy('Nothing is inserted into an html element.');
      }
      return {
        parent: target,
        before: where === 'prepend' ? (target.children[0] ?? null) : null,
        context: node instanceof Element ? node : null,
      };
    }
    const parent = node.parent;
    if (!parent) {
      if (stream) throw hierarchy('The node has no parent.');
      return null;
    }
    // HTML 8.5.2, "parent for HTML insertion"
    if (
      (parent instanceof Element && tagOf(parent) === 'template') ||
      (!(parent instanceof Element) && !(parent instanceof ShadowRoot))
    ) {
      throw hierarchy('Nothing is inserted beside a child of this node.');
    }
    if (parent instanceof Element && DomHost._htmlRoot(parent)) {
      throw hierarchy('Nothing is inserted into an html element.');
    }
    return {
      parent,
      before:
        where === 'before' ? (node as ChildNode) : (node as ChildNode).next,
      context: parent instanceof Element ? parent : null,
    };
  }

  /** Whether markup is parsed in a script's context, which a safe insertion
   *  puts nothing in and a stream refuses. */
  private static _scriptContext(context: Element | null): boolean {
    return (
      context !== null &&
      tagOf(context) === 'script' &&
      namespaceOf(context) !== MATHML_NS
    );
  }

  /** What a parse made, made ready to insert (HTML 8.5.2, "parse HTML for
   *  insertion"): sanitized where a configuration is named, and its scripts
   *  inert unless the page asked them to run. */
  private _insertable(
    kids: ChildNode[],
    sanitizer: string | null,
    runScripts: boolean,
  ): ChildNode[] {
    if (sanitizer !== null) kids = this._sanitized(kids, sanitizer);
    if (!runScripts) {
      for (const el of DomUtils.findAll((e) => e.name === 'script', kids)) {
        this.inert.add(el);
      }
      for (const kid of kids) {
        if (kid instanceof Element && kid.name === 'script') {
          this.inert.add(kid);
        }
      }
    }
    return kids;
  }

  /** The HTML streaming methods' parsers, by the number the page holds. */
  private _htmlStreams = new Map<
    number,
    {
      parser: ReturnType<typeof streamingFragment>;
      parent: ParentNode;
      before: ChildNode | null;
      sanitizer: string | null;
      runScripts: boolean;
    }
  >();
  private _htmlStreamNext = 1;

  /** What a stream's parser settled, put where the stream inserts: before
   *  the child it was made to go before, which has to be there still. */
  private _streamPut(n: number, kids: ChildNode[]): void {
    const stream = this._htmlStreams.get(n);
    if (!stream) throw new DomError('InvalidStateError', 'The stream ended.');
    if (stream.before && stream.before.parent !== stream.parent) {
      this._htmlStreams.delete(n);
      throw hierarchy('The child the stream inserts before has moved.');
    }
    if (!kids.length) return;
    const made = this._insertable(kids, stream.sanitizer, stream.runScripts);
    this._put(stream.parent, made, stream.before);
    this._patchWith(made);
    if (!this._inDocument(stream.parent)) this._imagesMade(made);
  }

  /** Each `<template for>` an insertion method put in applied where its
   *  markers are in the tree it went into (declarative partial updates),
   *  through the changes the page's observers hear of. */
  private _patchWith(kids: readonly ChildNode[]): void {
    applyPatchesIn(kids, {
      take: (node) => this._take(node),
      put: (parent, nodes, before) => this._put(parent, nodes, before),
    });
  }

  /** What a parse made, sanitized by a configuration the page's realm made
   *  canonical and checked (`sanitizer.ts`, `../sanitize.ts`): a template's
   *  contents and a declarative shadow root among it. */
  private _sanitized(nodes: ChildNode[], json: string): ChildNode[] {
    let config: SanitizerConfigData;
    try {
      config = JSON.parse(json) as SanitizerConfigData;
    } catch {
      return nodes;
    }
    // a template's contents are its children here, which the walk takes
    return sanitizeNodes(nodes, config, {
      shadowRootOf: (el) => shadowRootOf(el),
    });
  }

  /**
   * Markup as `innerHTML` reads it in an XML document (HTML 13.5.2): in an
   * element that declares what is in scope around `context`, and a
   * `SyntaxError` where that is not well-formed. Its scripts never run.
   */
  private _parseXml(context: AnyNode, markup: string): ChildNode[] {
    const scope = new Map<string, string>();
    for (let at: AnyNode | null = context; at; at = at.parent) {
      if (!(at instanceof Element)) continue;
      for (const name in at.attribs) {
        if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
        if (!scope.has(name)) scope.set(name, at.attribs[name]);
      }
    }
    if (context instanceof Element && context.namespace !== undefined) {
      scope.set('xmlns', namespaceOf(context));
    }
    const declared = [...scope]
      .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
      .join('');
    const read = xmlTree(`<fragment${declared}>${markup}</fragment>`);
    const held = read.kids.find((k): k is Element => k instanceof Element);
    if (!read.wellFormed || !held) {
      throw new DomError('SyntaxError', 'The markup is not well-formed XML.');
    }
    const kids = held.children.slice();
    for (const kid of kids) DomUtils.removeElement(kid);
    for (const el of DomUtils.findAll((e) => tagOf(e) === 'script', kids)) {
      this.inert.add(el);
    }
    for (const kid of kids) {
      if (kid instanceof Element && tagOf(kid) === 'script') {
        this.inert.add(kid);
      }
    }
    return kids;
  }

  /** Markup as `innerHTML` reads it in `context`, or `setHTMLUnsafe` with
   *  its declarative shadow roots; its scripts never run. */
  private _parse(
    html: string,
    declarative = false,
    context: Element | null = null,
  ): ChildNode[] {
    const kids = parseFragment(html, declarative, context);
    for (const el of DomUtils.findAll((e) => e.name === 'script', kids)) {
      this.inert.add(el);
    }
    for (const kid of kids) {
      if (kid instanceof Element && kid.name === 'script') this.inert.add(kid);
    }
    return kids;
  }

  /** The page's base URL as its tree stands, kept until a change to the
   *  tree (`_tell`). */
  private _pageBase: string | null = null;
  private _pageBaseKey = '';

  private _resolve(
    url: string,
    node: AnyNode | null = null,
    /** Whether a URL that does not parse comes to `''` rather than itself
     *  (HTML's "encoding-parse a URL" failing). */
    strict = false,
  ): string {
    try {
      // against the document the node is in: a frame's of this realm's has
      // its own address, and its own `<base>`, and its own encoding
      const doc = node ? this._frameDocumentOf(node) : null;
      const own = doc ? this._documentBase(doc) : null;
      // kept by what it is worked out from besides the tree: the address,
      // which history moves, and `<Html>`'s own base
      const key = `${this.url}\n${this._seams.handle.base ?? ''}`;
      if (this._pageBaseKey !== key) {
        this._pageBaseKey = key;
        this._pageBase = null;
      }
      const base =
        own ?? (this._pageBase ??= this._documentBase(this.document));
      // a query is in the document's encoding (URL's "encoding-parse")
      const encoding = outputEncoding(this._encodingOf(doc ?? this.document));
      return encoding === 'UTF-8'
        ? new URL(url, base).href
        : encodingCodecs.urlInEncoding(encoding, url, base);
    } catch {
      return strict ? '' : url;
    }
  }

  /** A URL encoding-parsed relative to the entry settings object (HTML
   *  2.4.2): the base and the encoding of the document of the realm whose
   *  code is running (`ScriptEngine.incumbent`, the realm entered last),
   *  else this one's. An opener that sets its popup's `location.href` to a
   *  relative URL sends it where that URL is from the opener, not from the
   *  popup's own address. */
  private _resolveForEntry(url: string, strict: boolean): string {
    const running = incumbentEntries();
    const host = (running && ENTRY_HOSTS.get(running)) || this;
    return host === this || host._disposed
      ? this._resolve(url, null, strict)
      : host._resolve(url, null, strict);
  }

  /** What the document of the realm whose code is running is as it asks
   *  for a navigation of this one's window (HTML 7.4.2.2, "navigate": the
   *  initiator origin snapshot and the about base URL), else this one: an
   *  `about:blank` that navigation makes takes its origin, its base, its
   *  `document.domain` and its policies (`SessionInitiator`). Another window
   *  of this one's origin-domain may be what asks, through its `location`. */
  private _navigationInitiator(): SessionInitiator {
    const running = incumbentEntries();
    const found = running && ENTRY_HOSTS.get(running);
    const by = found && !found._disposed ? found : this;
    let creator: string;
    try {
      creator = by._documentBase(by.document);
    } catch {
      creator = by.url;
    }
    return {
      creator,
      creatorOrigin: by.opaqueOrigin,
      creatorDocument: by._originRoot(by.document),
      csp: by.csp,
    };
  }

  /** The document's base URL (HTML 2.4.1), which an inline module script
   *  is at: its `import.meta.url`, and what its imports resolve against. */
  documentBaseUrl(): string {
    try {
      return this._documentBase(this.document);
    } catch {
      return this.url;
    }
  }

  /** The document of a frame's of this realm's a node is in, or null where
   *  it is in the realm's own, or in none. */
  private _frameDocumentOf(node: AnyNode): Document | null {
    let root: AnyNode = node;
    while (root.parent) root = root.parent as AnyNode;
    return root instanceof Document && root !== this.document ? root : null;
  }

  /** The label `charset` last was and what it names, which `_resolve` asks
   *  for every URL a page's script reads. */
  private _charset: [string | undefined, string] = [undefined, 'UTF-8'];

  /** A document's encoding (DOM's, by its name): what its bytes were decoded
   *  with, what the host says of the one it handed over, and for a frame's
   *  first `about:blank` what made it. UTF-8 for anything else, a page's
   *  own `createHTMLDocument` among them. */
  private _encodingOf(doc: Document): string {
    // up through the frames whose first `about:blank` each is, and never
    // round: a frame a page moved into the document it shows is in that
    // document until the end of the task takes its navigable
    // (`_framesLeft`), and asked of it, the walk came back to where it began
    for (let at: Document | null = doc, depth = 0; at; depth += 1) {
      const known = this._s.encodings.get(at);
      if (known) return known;
      if (at === this.document) {
        const label = this._seams.charset;
        if (this._charset[0] !== label) {
          this._charset = [label, (label && encodingOf(label)) || 'UTF-8'];
        }
        return this._charset[1];
      }
      const frame: Element | null | undefined =
        depth < MAX_FRAME_DEPTH && this._initialBlank.has(at)
          ? this._frameOf.get(at)
          : null;
      at = frame ? documentHolding(frame) : null;
    }
    return 'UTF-8';
  }

  /** A `TextDecoder`'s bytes, in any encoding but UTF-8, which the realm
   *  decodes itself. A decoder lasts while a stream is going through it. */
  /** The patterns a page's `URLPattern`s stand for, by what each was made
   *  of, at most `URL_PATTERNS_KEPT` of them: one is made again where it
   *  was let go. */
  private _urlPatterns = new Map<string, HostUrlPattern>();
  /** The host's `URLPattern` asked for a page's (URL Pattern), every answer
   *  JSON: `{ r }`, or `{ e }` with what it threw. `new` makes one of a
   *  page's input, base and `ignoreCase` and answers its parts; `test` and
   *  `exec` take what it was made of, an input and a base, and `exec`'s
   *  groups are pairs, a group that did not participate a key alone, since
   *  JSON has no `undefined`. */
  private _urlPattern(op: string, json: string): Primitive {
    const Pattern = (globalThis as { URLPattern?: HostUrlPatternClass })
      .URLPattern;
    if (op === 'has') return typeof Pattern === 'function';
    if (!Pattern) return JSON.stringify({ e: 'URLPattern is not supported' });
    try {
      if (op === 'new') {
        const pattern = this._urlPatternOf(Pattern, json);
        const parts: Record<string, string> = {};
        for (const part of URL_PATTERN_PARTS) parts[part] = pattern[part];
        return JSON.stringify({
          r: { parts, regExp: pattern.hasRegExpGroups },
        });
      }
      const [made, input, base] = JSON.parse(json) as [
        string,
        unknown,
        string | null,
      ];
      const pattern = this._urlPatternOf(Pattern, made);
      const args = base === null ? [input] : [input, base];
      if (op === 'test') return JSON.stringify({ r: pattern.test(...args) });
      const found = pattern.exec(...args);
      if (!found) return JSON.stringify({ r: null });
      const r: Record<string, unknown> = { inputs: found.inputs };
      for (const part of URL_PATTERN_PARTS) {
        const { input: matched, groups } = found[part];
        r[part] = {
          input: matched,
          groups: Object.entries(groups).map(([key, value]) =>
            value === undefined ? [key] : [key, value],
          ),
        };
      }
      return JSON.stringify({ r });
    } catch (e) {
      return JSON.stringify({ e: e instanceof Error ? e.message : String(e) });
    }
  }
  private _urlPatternOf(
    Pattern: HostUrlPatternClass,
    made: string,
  ): HostUrlPattern {
    const kept = this._urlPatterns.get(made);
    if (kept) {
      // the most recently asked last, so the oldest goes first
      this._urlPatterns.delete(made);
      this._urlPatterns.set(made, kept);
      return kept;
    }
    const [input, base, ignoreCase] = JSON.parse(made) as [
      unknown,
      string | null,
      boolean,
    ];
    const pattern =
      base === null
        ? new Pattern(input, { ignoreCase })
        : new Pattern(input, base, { ignoreCase });
    this._urlPatterns.set(made, pattern);
    if (this._urlPatterns.size > URL_PATTERNS_KEPT) {
      this._urlPatterns.delete(this._urlPatterns.keys().next().value!);
    }
    return pattern;
  }
  private _textDecoders = new Map<number, LegacyDecoder>();
  private _textDecode(
    id: number,
    name: string,
    base64: string,
    flags: number,
  ): string | null {
    const stream = (flags & 1) !== 0;
    const decoder =
      this._textDecoders.get(id) ?? encodingCodecs.decoderFor(name);
    if (!decoder) return null;
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    const text = decoder.decode(bytes, stream, (flags & 2) !== 0);
    if (stream) this._textDecoders.set(id, decoder);
    else this._textDecoders.delete(id);
    // marked, since an answer that starts with U+0001 is a host error
    return text === null ? null : `=${text}`;
  }

  /**
   * A frame's response as text, and the encoding it comes to, kept with the
   * document it makes (`_encodedAs`): a frame with no label of its own is in
   * its parent's encoding (HTML's "encoding sniffing algorithm", step 8), and
   * XML has no parent to go by, its own declaration or UTF-8 instead. A
   * response with no bytes was text before it got here.
   */
  private _frameText(
    response: FetchResponse,
    type: string,
    frame: Element,
  ): { text: string; encoding: string } {
    const transport = /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(
      headerOf(response.headers, 'content-type') ?? '',
    )?.[1];
    const named = transport ? encodingOf(transport) : null;
    if (!response.bytes) {
      return { text: response.body, encoding: named ?? 'UTF-8' };
    }
    const bytes = response.bytes;
    // JSON is UTF-8 whatever anything says (RFC 8259, 8.1)
    if (/[/+]json$/.test(type)) {
      return { text: decodeInEncoding(bytes, 'utf-8'), encoding: 'UTF-8' };
    }
    const holder = documentHolding(frame);
    const encoding = isXmlType(type)
      ? sniffXmlEncoding(bytes, named)
      : sniffEncoding(
          bytes,
          named,
          holder && this._encodingOf(holder),
          response.url,
        );
    return { text: decodeInEncoding(bytes, encoding), encoding };
  }

  private _origin(): string {
    if (this.sandbox & SB_ORIGIN || this.creatorOrigin) return 'null';
    try {
      const origin = new URL(this.url).origin;
      // `about:blank` alone is of what made it: `data:` has no origin to share
      return this.creator && this.url.startsWith('about:')
        ? new URL(this.creator).origin
        : origin;
    } catch {
      return 'null';
    }
  }

  /** The page's peer connections, made the first time it makes one. */
  private _peersMade: PagePeers | null = null;
  private _peers(): PagePeers {
    if (!this._peersMade) {
      this._peersMade = new PagePeers({
        webRTC: () => this._seams.webRTC,
        origin: () => this._origin(),
        sources: () => this._sources(),
        tell: (name, input) => {
          if (!this._disposed) this.entries?.call(name, input);
        },
        toWorker: (worker, message) => this.workers?.rtc?.(worker, message),
        toPage: (message) => this.workerScope?.rtc?.(message),
      });
    }
    return this._peersMade;
  }

  /** A worker asked of a data channel this page handed it. */
  rtcFromWorker(worker: number, message: ChannelRelay): void {
    this._peers().fromWorker(worker, message);
  }

  /** In a worker: what became of a data channel the page handed it. */
  rtcHeard(message: ChannelRelay): void {
    this._peers().heard(message);
  }

  /** The page's media sources, made the first time it asks for one. */
  private _sourcesMade: PageSources | null = null;
  private _sources(): PageSources {
    if (!this._sourcesMade) {
      this._sourcesMade = new PageSources({
        devices: () => this._seams.mediaDevices,
        origin: () => this._origin(),
        originless: () => this.originless,
        allowed: (name) => this._featureAllowed(name),
        granted: (name) => this._permissionState(name) === 'granted',
        tell: (name, input) => {
          if (!this._disposed) this.entries?.call(name, input);
        },
        sink: (id, deviceId) => {
          const node = this._nodes.get(id);
          if (node instanceof Element) {
            this._handle.setMediaState(node, { sinkId: deviceId });
          }
        },
        canvas: (id) => {
          const node = this._nodes.get(id);
          if (!(node instanceof Element) || node.name !== 'canvas') return null;
          return {
            pixels: () => this.canvas(node),
            watch: (changed) =>
              this.onCanvas((canvas) => {
                if (canvas === node) changed();
              }),
          };
        },
      });
    }
    return this._sourcesMade;
  }

  /** The page's WebTransport sessions, made the first time it opens one. */
  private _transportsMade: PageTransports | null = null;
  private _transports(): PageTransports {
    if (!this._transportsMade) {
      this._transportsMade = new PageTransports({
        connector: () => this._seams.webTransport,
        origin: () => this._origin(),
        policies: () => this._cspPolicies(),
        // a violation of `connect-src` is told, as a fetch's is
        connects: (url) => {
          this.cspScan();
          return this.csp.request({ url, destination: '' });
        },
        log: (level, text) => this._seams.log(level, text),
        tell: (name, input) => {
          if (!this._disposed) this.entries?.call(name, input);
        },
      });
    }
    return this._transportsMade;
  }

  /** The page's WebSockets, made the first time it opens one. */
  private _socketsMade: PageSockets | null = null;
  private _sockets(): PageSockets {
    if (!this._socketsMade) {
      this._socketsMade = new PageSockets({
        connector: () => this._seams.webSocket,
        origin: () => this._origin(),
        address: () => this.url,
        policies: () => this._cspPolicies(),
        // `ws:` as `wss:` where the document's policies upgrade insecure
        // requests
        upgrade: (url) => {
          this.cspScan();
          return this.csp.upgrade(url);
        },
        // a violation of `connect-src` is told, as a fetch's is
        connects: (url) => {
          this.cspScan();
          return this.csp.request({ url, destination: '' });
        },
        storageAccess: () => this._hasStorageAccess,
        log: (level, text) => this._seams.log(level, text),
        tell: (name, input) => {
          if (!this._disposed) this.entries?.call(name, input);
        },
      });
    }
    return this._socketsMade;
  }

  /** The policy a `<meta http-equiv="Content-Security-Policy">` brings,
   *  kept (HTML, the `http-equiv` "Content security policy" state): once an
   *  element, and for good once it was in its head. */
  private _noteCsp(node: AnyNode): void {
    if (
      node instanceof Element &&
      node.name === 'meta' &&
      (node.attribs['http-equiv'] ?? '').trim().toLowerCase() ===
        'content-security-policy' &&
      node.attribs.content !== undefined
    ) {
      const before = this.csp.policies.length;
      this.csp.addMeta(node, node.attribs.content);
      if (this.csp.policies.length > before) this._cspMetas.push(node);
    }
  }
  /** The `<meta>`s that made a policy, in the order the parser met them. */
  private readonly _cspMetas: Element[] = [];
  /** Whether a policy was in force where the parser met an element: one
   *  from a header, or a `<meta>` before it. A `<meta>` holds back what the
   *  parser meets after it alone, so `<html style>` is the page's whatever a
   *  policy in its head says (WPT's `inline-style-attribute-on-html`). */
  private _policedBefore(el: Element): boolean {
    if (this.csp.policies.some((p) => p.source !== 'meta')) return true;
    // domutils answers where its first node is from its second: PRECEDING
    // is a `<meta>` before the element, which never holds it
    return this._cspMetas.some(
      (meta) => DomUtils.compareDocumentPosition(meta, el) & 2,
    );
  }
  /** The `<meta>` policies the parser has put in the head: those before
   *  `upTo` where a check is about an element, since a policy the parser
   *  has not reached yet holds nothing back. */
  cspScan(upTo: AnyNode | null = null): void {
    // the whole head was looked at since the tree last changed
    const at = treeGeneration();
    if (this._cspScanned === at) return;
    const head = DomUtils.findOne(
      (e) => e.name === 'head',
      this.document.children,
      true,
    );
    if (!head) return;
    // what holds `upTo` in the head, which a policy after it does not reach
    let stop: AnyNode | null = upTo;
    while (stop && stop.parent !== head) stop = stop.parent;
    for (const child of head.children) {
      if (stop && child === stop) return;
      this._noteCsp(child);
    }
    this._cspScanned = at;
  }
  private _cspScanned = -1;
  /** Whether the document has a policy, the parser's `<meta>`s in its
   *  head looked for where it has none yet. */
  private _policed(upTo: AnyNode): boolean {
    if (this.csp.policies.length) return true;
    this.cspScan(upTo);
    return this.csp.policies.length > 0;
  }
  /** The document's enforced policies, those the parser's `<meta>`s are in
   *  it now. */
  private _cspPolicies(): CspPolicy[] {
    this.cspScan();
    return this.csp.enforced();
  }

  /** The origin `'self'` stands for: the address's, or its creator's for
   *  an `about:` document, whatever a sandbox made of the document's. */
  private _cspSelf(): string {
    // an `about:blank` or `srcdoc` is of what made it: a popup's opener, a
    // frame's parent
    if (this.url.startsWith('about:')) {
      if (this.creator) return originOf(this.creator) || 'null';
      if (this.frameParent) return this.frameParent._cspSelf();
    }
    return originOf(this.url) || 'null';
  }

  /** A violation told to the page a task later (CSP 3, 5.3, step 2): at its
   *  element, which the page fires it at where it is in its document, or at
   *  the document. */
  private _tellViolation(v: CspViolation, target: Element | null): void {
    const id = target ? this.idOf(target) : 0;
    // what the document refused before its realm came is told once it has
    const tell = (tries: number): void => {
      if (this._disposed) return;
      if (!this.entries) {
        if (tries < 500) setTimeout(() => tell(tries + 1), 10);
        return;
      }
      this.entries.call('__cspViolation', [JSON.stringify(v), id]);
    };
    setTimeout(() => tell(0), 0);
  }

  /** A report posted, as the browser's own request: credentialed for the
   *  document's own origin alone, and held to no policy (CSP 3, 5.3). */
  /** A report sent for this document (`_sendReport`), as its window's
   *  coming reported a group switch (`WindowSlot.arrives`). */
  sendReport(url: string, body: string, type: string): void {
    this._sendReport(url, body, type);
  }

  private _sendReport(url: string, body: string, type: string): void {
    if (this._disposed) return;
    const controller = new AbortController();
    void Promise.resolve()
      .then(() =>
        this._fetchSeam(
          {
            url,
            method: 'POST',
            headers: [['content-type', type]],
            body,
            credentials: 'same-origin',
            mode: 'no-cors',
            destination: 'report',
            client: this.url,
          },
          controller.signal,
        ),
      )
      .then(
        (response) => release(response),
        () => {},
      );
  }

  /** A page's question of its policies. */
  private _cspOp(
    kind: string,
    a: Primitive,
    b: Primitive,
    c: Primitive,
  ): Primitive {
    const text = (v: Primitive): string => (typeof v === 'string' ? v : '');
    this.cspScan();
    // where each was caused is the `where` seam's to say (`PageCsp`)
    const where: CspWhere = {};
    switch (kind) {
      case 'said':
        return this.csp.said;
      case 'eval':
        return this.csp.compile(text(a), where);
      case 'wasm':
        return this.csp.compile(null, where);
      case 'attr': {
        const node = this._node(a);
        if (!(node instanceof Element)) {
          return this.csp.inline('script attribute', text(b), '', null, where);
        }
        return this._handlerAllowed(node, text(c), text(b));
      }
      case 'form': {
        const node = this._node(b);
        const el = node instanceof Element ? node : null;
        return this.csp.allowsUrl('form-action', text(a), el, where);
      }
      case 'style':
        return this._styleSheetAllowed(this._element(a));
      // a string a Trusted Types sink takes (`trusted-types.ts`)
      case 'ttSink':
        return this.csp.allowsSink(text(a), text(b));
      // a Trusted Types policy's name (`trusted-types.ts`)
      case 'tt': {
        let created: unknown = [];
        try {
          created = JSON.parse(text(b));
        } catch {}
        return this.csp.allowsPolicy(
          text(a),
          Array.isArray(created) ? created.map(String) : [],
        );
      }
      case 'nav': {
        // no element where the document itself was sent there
        const node = b ? this._node(b) : null;
        const el = node instanceof Element ? node : null;
        return this.csp.inline('navigation', text(a), '', el, where);
      }
      default:
        return true;
    }
  }

  /** The policy the last `<meta name="referrer">` that said one brought,
   *  by the document it is in, and the elements already heard (HTML
   *  4.2.5.3, the `referrer` name): one that goes leaves its policy behind.
   *  A frame's document this realm holds has a `<meta>` of its own, which
   *  is no policy of this document's. */
  private _metaReferrers = new WeakMap<AnyNode, ReferrerPolicy>();
  private _referrerMetas = new WeakSet<AnyNode>();
  /** The tree's generation each document was last looked through for its
   *  `<meta name="referrer">`s at. */
  private _referrerScanned = new WeakMap<AnyNode, number>();
  private _noteReferrer(node: AnyNode, again = false): void {
    if (
      !(node instanceof Element) ||
      node.name !== 'meta' ||
      isForeign(node) ||
      (node.attribs.name ?? '').trim().toLowerCase() !== 'referrer' ||
      (!again && this._referrerMetas.has(node))
    ) {
      return;
    }
    this._referrerMetas.add(node);
    const policy = referrerPolicyOfMeta(node.attribs.content ?? '');
    let doc: AnyNode = node;
    while (doc.parent) doc = doc.parent;
    if (policy) this._metaReferrers.set(doc, policy);
  }
  /** What `Referrer-Policy` said of each frame's document this realm
   *  loaded with no realm of its own (`_loadFrame`), whose policy it is
   *  until a `<meta>` says otherwise. */
  private _responseReferrers = new WeakMap<Document, ReferrerPolicy>();
  private _responseHeaders = new WeakMap<Document, [string, string][]>();
  /** The headers the response a frame's document came in had: its own
   *  Content Security Policies, sandbox and `Last-Modified`, where the
   *  page's are the page's. Empty for one of no response. */
  responseHeadersOf(doc: Document): [string, string][] {
    return this._responseHeaders.get(doc) ?? [];
  }
  /** The document's referrer policy: what its response said, unless a
   *  `<meta>` in its head said otherwise since. */
  documentReferrerPolicy(): ReferrerPolicy {
    return this.referrerPolicyOfDocument(this.document);
  }
  /** The referrer policy of this document or of a frame's this realm
   *  holds, as `documentReferrerPolicy` says it: what a navigation away
   *  from it reads as it leaves (HTML 7.2.6.5, the `url` getter). */
  referrerPolicyOfDocument(doc: Document): ReferrerPolicy {
    // what the parser made, anywhere in the document, in tree order, which
    // nothing told of as it went in: looked for again where the tree moved
    if (this._referrerScanned.get(doc) !== treeGeneration()) {
      this._referrerScanned.set(doc, treeGeneration());
      for (const meta of DomUtils.findAll(
        (e) => e.name === 'meta',
        doc.children,
      )) {
        this._noteReferrer(meta);
      }
    }
    return (
      this._metaReferrers.get(doc) ||
      (doc === this.document
        ? this.referrerPolicy
        : (this._responseReferrers.get(doc) ?? ''))
    );
  }
  /** The policy a frame's next navigation is made under, where something
   *  sent it there (`navigateFrame`): the link's, '' for the document's. */
  private _frameNavigated = new WeakMap<Element, ReferrerPolicy>();
  /** What a frame's document request says in its `Referer`: under the
   *  `<iframe>`'s `referrerpolicy` for what its `src` loads, the link's for
   *  where a link sent it, and the document's otherwise. */
  private _frameReferrer(frame: Element, url: string): string | null {
    return this._frameReferral(frame, url).referrer;
  }
  /** The same, with the policy it was made under, which each redirect the
   *  navigation follows works it out again by (Fetch 4.4, step 14). */
  private _frameReferral(
    frame: Element,
    url: string,
  ): { referrer: string | null; policy: ReferrerPolicy } {
    const sent = this._frameNavigated.get(frame);
    this._frameNavigated.delete(frame);
    // made from the frame's own document where that is what sent it there,
    // and else from this one (HTML 7.4.2.2, "navigate": the source
    // document's)
    const from = this._frameSources.get(frame);
    this._frameSources.delete(frame);
    const source = from ? from.url : this._referrerSource(undefined);
    const own =
      sent ??
      (frame.name === 'iframe' && !from
        ? referrerPolicyOf(frame.attribs.referrerpolicy)
        : '');
    const policy = own || (from ? from.policy : this.documentReferrerPolicy());
    if (source === null) return { referrer: null, policy };
    return { referrer: determineReferrer(source, url, policy), policy };
  }
  /** The address a request this document makes is referred from (Referrer
   *  Policy, 8.3): none for an opaque origin's. */
  referrerSourceUrl(): string | null {
    return this._referrerSource(undefined);
  }
  /** The frame's own document, where it sent the frame where it is going
   *  (`navigateFrame`). */
  private _frameSources = new WeakMap<Element, FrameSource>();
  /** The URL a request's referrer is made from (Referrer Policy, 8.3,
   *  steps 2 and 3): its client's for `client`, a document with an opaque
   *  origin having none, and nothing for `no-referrer`. */
  private _referrerSource(source: string | undefined): string | null {
    if (source === 'no-referrer') return null;
    if (source !== undefined && source !== 'client') return source;
    if (!this.workerScope && this._origin() === 'null') return null;
    return this.url;
  }

  /** The frames of the document this one's frame is in, in tree order: the
   *  children its window's indices count. */
  private _parentFrames(): Element[] {
    const parent = this.frameParent?.document;
    if (!parent) return [];
    const out: Element[] = [];
    const walk = (node: AnyNode): void => {
      for (const child of (node as ParentNode).children ?? []) {
        if (child.type !== 'tag') continue;
        const el = child as Element;
        if (el.name === 'iframe' || el.name === 'frame') out.push(el);
        walk(el);
      }
    };
    walk(parent);
    return out;
  }

  /** This host's token, which its storage changes carry. */
  private readonly _token = `h${++hostTokens}`;
  private _unwatchStorage: (() => void) | null = null;

  /** Where the page's storage is kept: the host's, or the process's
   *  memory. */
  private _storageOf(): HtmlStorage {
    return this._seams.storage ?? defaultStorage();
  }

  /** Whether this is a secure context (HTML 8.1.3.5): by the document at
   *  the top of its frames, and by its own where that came over a network
   *  that is not one. A frame of no address of its own is its parent's. A
   *  worker's is its owner's. */
  /** Whether this is a secure context, which a service worker's clients
   *  are. */
  get secure(): boolean {
    return this._secureContext();
  }

  /** What opens the keys this document makes, for a worker it starts. */
  keySecretsOf(): Uint8Array[] {
    return keySecrets(this._keySecret());
  }

  /** A worker's: whether an owner of it prohibits mixed security
   *  contexts (`WorkerInit.mixed`). */
  ownerProhibitsMixed = false;

  /** Whether a request of this document's to an insecure URL is mixed
   *  content (Mixed Content, 4.4, "Does settings prohibit mixed security
   *  contexts?"): where it, or the document it is framed in, came over a
   *  secure scheme. A page at `http://localhost` is trustworthy and still
   *  asks what it likes, as browsers have it. */
  prohibitsMixedContent(): boolean {
    if (this.ownerProhibitsMixed) return true;
    for (let host: DomHost | null = this; host; host = host.frameParent) {
      if (/^(https|wss):/i.test(host.creator ?? host.url)) return true;
    }
    return /^(https|wss):/i.test(this.top);
  }

  /** The cross-origin isolation mode of this realm's agent cluster: a
   *  worker's, as its seams say, or the document's group's. */
  private _isolationMode(): 'none' | 'logical' {
    return this._seams.crossOriginIsolation ?? isolationModeOf(this.shared);
  }

  private _secureContext(): boolean {
    if (this._seams.secureContext !== undefined) {
      return this._seams.secureContext;
    }
    return (
      trustworthy(this.creator ?? this.top) &&
      (!/^(http|ws):/i.test(this.url) || trustworthy(this.url))
    );
  }

  /** The files a page has been told of, by the number it reads them by. */
  private _files: (HtmlFile | undefined)[] = [undefined];
  private _fileIds = new Map<HtmlFile, number>();
  private _fileId(file: HtmlFile): number {
    let id = this._fileIds.get(file);
    if (id === undefined) {
      id = this._files.length;
      this._files.push(file);
      this._fileIds.set(file, id);
    }
    return id;
  }
  /** What a file input holds, as a page's realm makes `File`s of. Nothing
   *  of a file's bytes crosses until the page reads them (`_fileChunk`). */
  private _fileList(el: Element): string {
    return JSON.stringify(chosenFiles(el).map((f) => this._toldFile(f)));
  }
  private _toldFile(file: HtmlFile) {
    return {
      id: this._fileId(file),
      name: file.name,
      type: file.type,
      lastModified: file.lastModified,
      size: file.bytes.length,
    };
  }
  /** What a page's `dataTransfer` came to at the event just told. */
  private _dragOut: string | null = null;
  /** A piece of a file, from an offset: a string has a limit, and a file
   *  has none. */
  private _fileChunk(id: number, at: number): string {
    const file = this._files[id];
    return file ? base64Of(file.bytes.subarray(at, at + FILE_CHUNK)) : '';
  }
  /** What a page's `files` setter gave an input: files of the host's, by
   *  their numbers, or of the page's, with their bytes. */
  private _setFiles(el: Element, list: string): void {
    const given = JSON.parse(list) as {
      id?: number;
      name?: string;
      type?: string;
      lastModified?: number;
      b?: string;
    }[];
    const files: HtmlFile[] = [];
    for (const file of given) {
      const held = file.id ? this._files[file.id] : undefined;
      files.push(
        held ?? {
          name: file.name ?? '',
          type: file.type ?? '',
          lastModified: file.lastModified ?? 0,
          bytes: bytesOf(file.b ?? ''),
        },
      );
    }
    this._seams.handle.setFiles?.(el, files);
  }

  /**
   * A page's clipboard: whether the host handed one, a read and a write of
   * it, and a request for what guards the read. The answer comes as
   * `__clipboard`, under the number the page asked with: a write told as 0
   * is a `copy`'s, whose page has nothing waiting on it.
   */
  /** Whether the user said yes to a read just now, where a host answers that
   *  without its `state` saying so after. */
  private _clipboardGranted = false;
  private _clipboardOp(
    what: string,
    id: Primitive,
    payload: string,
  ): Primitive {
    const seam = this._seams.clipboard;
    if (what === 'on') return seam !== undefined;
    const tell = (ok: boolean, value?: string): void => {
      if (!this._disposed && id) {
        this.entries?.call('__clipboard', [id, ok, value ?? null]);
      }
    };
    if (what === 'request') {
      const asked = this.originless
        ? undefined
        : this._seams.permissions?.request(payload, this._origin());
      if (!asked) tell(true, 'denied');
      else {
        asked.then(
          (state) => {
            if (payload === 'clipboard-read') {
              this._clipboardGranted = state === 'granted';
            }
            this._permissionMoved(payload);
            tell(true, state);
          },
          () => tell(true, 'denied'),
        );
      }
      return null;
    }
    if (!seam) {
      tell(false, 'There is no clipboard.');
      return null;
    }
    // the realm's gate is a gesture's, and a page can talk it round: what the
    // clipboard holds is a user's, so whether it is read is decided here, and
    // whether it is written over, which without a grant takes a press or a
    // key the host saw
    const writes =
      what === 'read' ? null : this._permissionState('clipboard-write');
    // a write with no promise (`id` 0) is what a `copy` or a `cut` left, the
    // user agent's own action at the user's chord or command, which no
    // permission of the Clipboard API's gates: a press or a key the host
    // saw is all it takes
    const refused =
      writes === null
        ? !this._clipboardGranted &&
          this._permissionState('clipboard-read') !== 'granted'
        : !id
          ? !this._transientlyActive()
          : writes === 'denied' ||
            (writes !== 'granted' && !this._transientlyActive());
    if (refused) {
      tell(
        false,
        what === 'read'
          ? 'Read permission denied.'
          : 'Write permission denied.',
      );
      return null;
    }
    const done =
      what === 'read'
        ? seam
            .read()
            .then((data) => JSON.stringify(clipboardWire(data, base64Of)))
        : seam
            .write(clipboardOfWire(JSON.parse(payload), bytesOf))
            .then(() => undefined);
    done.then(
      (value) => tell(true, value),
      () =>
        tell(
          false,
          what === 'read'
            ? 'Read permission denied.'
            : 'Write permission denied.',
        ),
    );
    return null;
  }

  /**
   * Where a permission really stands for this document: what asking would
   * come to, not what a host has said so far. A powerful feature is a secure
   * context's (Permissions 5.1), and what a frame's `allow` leaves out is
   * refused whatever the host says (Permissions Policy 8.8). A host with no
   * `permissions` has nobody to ask, so what it handed a seam for has that
   * seam's answer, and anything else has been refused.
   */
  /** The watches the realm's pressure connections hold, by its number for
   *  each. */
  /** The host's position source watched for the realm's watches, while
   *  it has any. */
  private _geoWatch: (() => void) | null = null;
  /** Where the device is, as JSON of its coordinates (`HtmlGeolocation`),
   *  `''` where that cannot be told; and the realm's watches' watch on it,
   *  which tells it `__geolocation` as it moves. */
  private _geolocation(what: string, mode = ''): Primitive {
    const seam = this._seams.devices?.geolocation;
    if (what === 'has') return !!seam;
    if (what === 'watch') {
      if (!this._geoWatch && seam?.watch) {
        this._geoWatch = seam.watch(
          () =>
            // the host may answer from inside the op that asked
            void Promise.resolve().then(() => {
              if (this._disposed || !this._geoWatch) return;
              this.entries?.call('__geolocation', null);
            }),
        );
      }
      return null;
    }
    if (what === 'stop') {
      this._geoWatch?.();
      this._geoWatch = null;
      return null;
    }
    const at =
      seam?.position(mode === 'approximate' ? 'approximate' : 'precise') ??
      null;
    if (!at) return '';
    const n = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null;
    const latitude = n(at.latitude);
    const longitude = n(at.longitude);
    const accuracy = n(at.accuracy);
    if (latitude === null || longitude === null || accuracy === null) {
      return '';
    }
    return JSON.stringify({
      latitude,
      longitude,
      accuracy,
      altitude: n(at.altitude),
      altitudeAccuracy: n(at.altitudeAccuracy),
      heading: n(at.heading),
      speed: n(at.speed),
    });
  }

  private readonly _pressureWatches = new Map<number, () => void>();
  private _pressure(what: string, a: Primitive, b: Primitive): Primitive {
    const seam = this._seams.devices?.pressure;
    switch (what) {
      case 'supported':
        return seam?.supported(text(a) as HtmlPressureSource) === true;
      case 'watch': {
        const id = Number(b);
        if (!seam) return null;
        this._pressureWatches.get(id)?.();
        const stop = seam.watch(
          text(a) as HtmlPressureSource,
          (state, time) =>
            // the host may answer from inside the op that asked
            void Promise.resolve().then(() => {
              if (this._disposed || !this._pressureWatches.has(id)) return;
              this.entries?.call('__pressure', { id, state, time });
            }),
        );
        this._pressureWatches.set(id, stop);
        return null;
      }
      case 'stop': {
        const id = Number(a);
        this._pressureWatches.get(id)?.();
        this._pressureWatches.delete(id);
        return null;
      }
    }
    return null;
  }

  /** The watches the realm's platform sensors hold on the host's
   *  sensors, by the realm's number for each. */
  private readonly _sensorWatches = new Map<
    number,
    { frequency(hz: number): void; stop(): void }
  >();
  private _sensor(
    what: string,
    a: Primitive,
    b: Primitive,
    c: Primitive,
  ): Primitive {
    const sensors = this._seams.devices?.sensors;
    switch (what) {
      case 'info': {
        const source = sensors?.source(text(a) as HtmlSensorType) ?? null;
        return source ? JSON.stringify(source) : null;
      }
      case 'watch': {
        const id = Number(c);
        if (!sensors) return null;
        this._sensorWatches.get(id)?.stop();
        const watch = sensors.watch(
          text(a) as HtmlSensorType,
          Number(b) || 0,
          (reading, time) => {
            // the host may answer at once, from inside the op that asked:
            // the page is entered after it
            void Promise.resolve().then(() => {
              if (this._disposed || !this._sensorWatches.has(id)) return;
              this.entries?.call('__sensor', { id, reading, time });
            });
          },
        );
        this._sensorWatches.set(id, watch);
        return null;
      }
      case 'frequency':
        this._sensorWatches.get(Number(a))?.frequency(Number(b) || 0);
        return null;
      case 'stop': {
        const id = Number(a);
        this._sensorWatches.get(id)?.stop();
        this._sensorWatches.delete(id);
        return null;
      }
      case 'exposing':
        return this._sensorsExposed();
    }
    return null;
  }

  /** Whether readings may reach this document as far as focus goes
   *  (Generic Sensor, "can expose sensor readings"): the focus of its
   *  top-level traversable is in a document of its origin-domain. Whether it
   *  is visible is the realm's to say. */
  private _sensorsExposed(): boolean {
    let top: Document = this.document;
    for (let at = this._frameParent(top); at; at = this._frameParent(at)) {
      top = at;
    }
    // the focused document, where it is still one of this page's frames: a
    // frame that held the focus and was taken out leaves it at the top
    let focused = this._s.focused ?? top;
    let up: Document = focused;
    for (let at = this._frameParent(up); at; at = this._frameParent(at)) {
      up = at;
    }
    if (up !== top) focused = top;
    const host = this._realmOf(focused);
    if (!host || host._disposed) return false;
    return host === this || this.sameOriginDomainWith(host);
  }

  private _permissionState(name: string): HtmlPermissionState {
    const seams = this._seams;
    const origin = this._origin();
    // what a user grants is by origin, and `null` is no one's: a grant to it
    // would be a grant to every sandbox
    if (this.originless) return 'denied';
    // a worker's is its page's, kept up to date from there
    if (this.workerScope) {
      return seams.permissions?.state(name, origin) ?? 'denied';
    }
    if (!this._secureContext()) return 'denied';
    if (POLICY_FEATURES.has(name) && !this._featureAllowed(name)) {
      return 'denied';
    }
    const media = name === 'camera' || name === 'microphone';
    const device = media && seams.mediaDevices;
    if (media && !device) return 'denied';
    // a permission of a pair of sites is asked with the top-level one
    // (`HtmlPermissions.state`)
    const asked =
      (device ? device.permission?.(name, origin) : undefined) ??
      (name === 'storage-access'
        ? seams.permissions?.state(name, origin, originOf(this.top))
        : seams.permissions?.state(name, origin));
    if (asked) return asked;
    if (device) return 'prompt';
    if (name === 'notifications') {
      return seams.notifications ? 'granted' : 'denied';
    }
    // a host that hands a screen to keep on, and nobody to ask, has decided,
    // as it has for its notifications
    if (name === 'screen-wake-lock') {
      return seams.wakeLock ? 'granted' : 'denied';
    }
    // a user's press is all a write needs (`clipboard.ts`)
    if (name === 'clipboard-write' && seams.clipboard) return 'prompt';
    return 'denied';
  }

  /** The window's has storage access flag (Storage Access API 3.1): set by
   *  a `requestStorageAccess()` that a grant resolved, and the document's
   *  alone — but where the navigation that brought it kept the flag of the
   *  document before it (`storageAccessCarried`), read as it is first
   *  asked. */
  private _storageAccessFlag: boolean | null = null;
  private get _hasStorageAccess(): boolean {
    if (this._storageAccessFlag === null) {
      const frame = this._s.frameOf.get(this.document);
      const carried = frame && this._s.storageAccessCarried.get(frame);
      this._storageAccessFlag =
        !!carried &&
        this._s.frames.get(frame) === this.document &&
        carried === this._origin();
    }
    return this._storageAccessFlag;
  }
  private set _hasStorageAccess(value: boolean) {
    this._storageAccessFlag = value;
  }

  /**
   * Whether the document a frame is being sent to keeps the storage access
   * of the one it shows (Storage Access API 6.2, "the storage access
   * status of a navigation"): where that document has it, the navigation
   * goes to its own origin, and what started it is the document itself or
   * one of its site. A frame its parent sends elsewhere by its `src` keeps
   * none.
   */
  private _carryStorageAccess(
    frame: Element,
    url: string,
    source: Document | FrameSource | null,
    /** Whether it is a reload, which only the frame's document or one of
     *  its origin-domain can ask for. */
    reload = false,
  ): void {
    this._s.storageAccessCarried.delete(frame);
    const current = this._s.frames.get(frame);
    const runner = current && this._s.runs.get(current);
    if (!runner || !runner._hasStorageAccess || (!source && !reload)) return;
    const origin = runner._origin();
    if (origin === 'null' || originOf(url) !== origin) return;
    const from = !source
      ? origin
      : source instanceof Document
        ? this._originOfDocument(source)
        : source.url
          ? originOf(source.url)
          : 'null';
    if (from === 'null' || originSite(from) !== originSite(origin)) return;
    this._s.storageAccessCarried.set(frame, origin);
  }

  /**
   * `document.hasStorageAccess()` and `requestStorageAccess()` (Storage
   * Access API 3.2), decided here and never in the realm: `has` answers
   * true, false, or `invalid` for a document that is not fully active;
   * `request` answers `granted`, `denied`, `invalid`, or `asking` where the
   * user is asked, which `__storageAccess` tells the answer of as `ask`.
   * The user agent allows nothing per site of its own accord (the explicit
   * setting is always "none"), and a grant is the `storage-access`
   * permission's: with no host to ask it is `denied`, and asking needs the
   * user's press or key, by the host's clock.
   */
  private _storageAccess(what: string, id: number, ask: number): Primitive {
    const doc = this._nodes.get(id);
    if (!(doc instanceof Document) || !this._docFullyActive(doc)) {
      return 'invalid';
    }
    const topOrigin = originOf(this.top);
    const topLevel = !this.frameParent && !this._frameOf.get(this.document);
    const origin = this.originless ? 'null' : this._origin();
    const site = (o: string) => (o === 'null' ? null : originSite(o));
    const sameSite = site(origin) !== null && site(origin) === site(topOrigin);
    if (what === 'has') {
      if (origin === 'null' || !this._secureContext()) return false;
      if (topOrigin === 'null') return false;
      if (topLevel || origin === topOrigin) return true;
      if (sameSite) return this._hasStorageAccess;
      if (this._permissionState('storage-access') === 'granted') {
        return this._hasStorageAccess;
      }
      return false;
    }
    if (what !== 'request') return null;
    if (!this._secureContext()) return 'denied';
    if (!this._featureAllowed('storage-access')) return 'denied';
    if (origin === 'null' || topOrigin === 'null') return 'denied';
    if (this.sandbox & SB_STORAGE_ACCESS) return 'denied';
    const granted = (): 'granted' => {
      this._hasStorageAccess = true;
      return 'granted';
    };
    if (topLevel || sameSite) return granted();
    const previous = this._permissionState('storage-access');
    if (previous === 'granted') return granted();
    if (previous === 'denied' || !this._transientlyActive()) return 'denied';
    // the user is asked about this site in the top-level one, and what they
    // say is kept by the two (Storage Access API 4)
    const asked = this._seams.permissions?.request(
      'storage-access',
      this._origin(),
      topOrigin,
    );
    if (!asked) return 'denied';
    const tell = (state: string): void => {
      if (this._disposed) return;
      this._permissionMoved('storage-access');
      if (state === 'granted') this._hasStorageAccess = true;
      this.entries?.call('__storageAccess', [ask, state]);
    };
    void asked.then(
      (state) => tell(state === 'granted' ? 'granted' : 'denied'),
      () => tell('denied'),
    );
    return 'asking';
  }

  /** Whether a document of this realm is fully active: its own, while in its
   *  frame, or one its frames show, each in its frame on the way up. */
  private _docFullyActive(doc: Document): boolean {
    if (!this._fullyActive()) return false;
    for (let at: Document = doc, steps = 0; at !== this.document; steps++) {
      const frame = this._frameOf.get(at);
      if (!frame || steps > 64 || this._frames.get(frame) !== at) return false;
      const root = shadowIncludingRoot(frame);
      if (!(root instanceof Document)) return false;
      at = root;
    }
    return true;
  }

  /** Ask the user, where there is one to ask and it is still a question. */
  private _permissionAsk(id: number, name: string): void {
    const tell = (): void => {
      if (this._disposed) return;
      this._permissionMoved(name);
      this.entries?.call('__permissionAsked', [
        id,
        this._permissionState(name),
      ]);
    };
    const asked =
      this._permissionState(name) === 'prompt'
        ? this._seams.permissions?.request(name, this._origin())
        : undefined;
    void (asked ?? Promise.resolve()).then(tell, tell);
  }

  /** Where each permission stands, for a worker to keep a copy of: a page's
   *  answer is at once, and across a thread none is. */
  permissionStates(): Record<string, string> {
    return Object.fromEntries(
      PERMISSION_NAMES.map((name) => [name, this._permissionState(name)]),
    );
  }

  /** A permission moved: what listens to it hears, here and in workers. */
  private _permissionMoved(name: string): void {
    if (this._disposed) return;
    this.entries?.call('__permission', name);
    this.workers?.permissionMoved?.(name, this._permissionState(name));
  }

  private _unwatchPermissions: (() => void) | null = null;
  private _unwatchDevices: (() => void) | null = null;
  /** Whether this realm has the host's Picture-in-Picture window open, and
   *  what stops hearing the user close it. */
  private _pipOpen = false;
  private _unwatchPip: (() => void) | null = null;
  /**
   * A video's Picture-in-Picture window (`HtmlPictureInPicture`): whether
   * there is one to open, whether a document may (`enabled`), opening it
   * for a video of a size and telling the realm its size (`__pip`), closing
   * it, and the element `:picture-in-picture` matches (`state`), told as a
   * change of an attribute nothing has. The feature's policy is asked again
   * here, whatever the realm found.
   */
  /** The video whose picture is in the Picture-in-Picture window, its
   *  player moved there (`HandleInternals.pictureOf`). */
  private _pipShown: Element | null = null;
  /** Its picture goes back to its document. */
  private _pipLetGo(): void {
    const el = this._pipShown;
    if (!el) return;
    this._pipShown = null;
    this._seams.handle.releasePicture?.(el);
  }

  private _pip(
    what: string,
    a: Primitive,
    b: Primitive,
    c: Primitive,
  ): Primitive {
    const seam = this._seams.pictureInPicture;
    switch (what) {
      case 'supported':
        return !!seam;
      case 'enabled': {
        const doc =
          a === null || a === undefined ? this.document : this._node(a);
        return (
          !!seam &&
          doc instanceof Document &&
          this._featureAllowed('picture-in-picture', doc)
        );
      }
      case 'open': {
        const el = this._element(a);
        if (!seam || !this._featureAllowed('picture-in-picture')) {
          return false;
        }
        const [width, height] = text(b).split('x').map(Number);
        const id = Number(c);
        // the video's picture, its player moved to the window: the one in
        // there before goes back to its document
        this._pipLetGo();
        const picture = this._seams.handle.pictureOf?.(el) ?? undefined;
        if (picture) this._pipShown = el;
        this._pipOpen = true;
        this._unwatchPip ??=
          seam.watch?.((size) => {
            if (this._disposed || !this._pipOpen) return;
            if (size === null) {
              this._pipOpen = false;
              this._pipLetGo();
              this.entries?.call('__pip', { closed: true });
            } else {
              this.entries?.call('__pip', {
                resized: true,
                width: size.width,
                height: size.height,
              });
            }
          }) ?? null;
        seam
          .open(
            { width: width || 0, height: height || 0, picture },
            this._origin(),
          )
          .then(
            (size) => {
              if (this._disposed) return;
              this.entries?.call('__pip', {
                id,
                ok: true,
                width: size.width,
                height: size.height,
              });
            },
            () => {
              if (this._disposed) return;
              this._pipOpen = false;
              this._pipLetGo();
              this.entries?.call('__pip', { id, ok: false });
            },
          );
        return true;
      }
      case 'close':
        if (this._pipOpen) {
          this._pipOpen = false;
          seam?.close();
        }
        this._pipLetGo();
        return null;
      case 'state': {
        const el = this._element(a);
        if (setPictureInPicture(el, b === true) && this._inDocument(el)) {
          this._tell(el, {
            type: 'attributes',
            target: el,
            attributeName: '-rx-picture-in-picture',
          });
        }
        return null;
      }
    }
    return null;
  }
  /**
   * What the page's small navigator interfaces ask (`navigator-apis.ts`),
   * answered as JSON from the host's `devices`, or what a machine with none
   * of them answers: null for a seam it has none of. The share target is
   * asked only for a secure context's document that may use `web-share`,
   * whatever the realm found, since a page can talk its realm round.
   */
  private _navigatorApi(what: string, a: Primitive, b: Primitive): Primitive {
    const devices = this._seams.devices;
    switch (what) {
      case 'posture':
        return JSON.stringify(this._posture());
      case 'segments': {
        // the top-level document's alone, and only where a fold cuts it
        const shape = this._seams.handle.displayShape?.() ?? null;
        return shape && shape.segments.length > 1
          ? JSON.stringify(shape.segments)
          : null;
      }
      case 'battery': {
        const status = devices?.battery?.() ?? null;
        return status ? JSON.stringify(status) : null;
      }
      case 'keyboardLayout':
        return JSON.stringify(devices?.keyboardLayout?.() ?? {});
      case 'canShare':
        return (
          !!devices?.share &&
          this._secureContext() &&
          this._featureAllowed('web-share')
        );
      case 'presentationSandboxed': {
        const doc =
          a === null || a === undefined ? this.document : this._node(a);
        return (
          doc instanceof Document &&
          ((this._s.sandboxes.get(doc) ?? 0) & SB_PRESENTATION) !== 0
        );
      }
      case 'sandboxed': {
        const doc =
          a === null || a === undefined ? this.document : this._node(a);
        return (
          doc instanceof Document && (this._s.sandboxes.get(doc) ?? 0) !== 0
        );
      }
      case 'topLevel': {
        const doc =
          a === null || a === undefined ? this.document : this._node(a);
        return doc instanceof Document && !this._s.frameOf.has(doc);
      }
      case 'uaHints': {
        const arch = (globalThis as { process?: { arch?: string } }).process
          ?.arch;
        return JSON.stringify({
          architecture: arch === 'arm64' || arch === 'arm' ? 'arm' : 'x86',
          bitness: arch === 'ia32' || arch === 'arm' ? '32' : '64',
        });
      }
      case 'share': {
        const share = devices?.share;
        if (
          !share ||
          !this._secureContext() ||
          !this._featureAllowed('web-share')
        ) {
          return false;
        }
        let data: {
          title?: unknown;
          text?: unknown;
          url?: unknown;
          files?: { name?: unknown; type?: unknown; b?: unknown }[];
        };
        try {
          data = JSON.parse(text(a)) ?? {};
        } catch {
          return false;
        }
        const id = Number(b);
        const told = (ok: boolean, name?: string, message?: string): void => {
          if (this._disposed) return;
          this.entries?.call('__shared', { id, ok, name, message });
        };
        share(
          {
            ...(typeof data.title === 'string' && { title: data.title }),
            ...(typeof data.text === 'string' && { text: data.text }),
            ...(typeof data.url === 'string' && { url: data.url }),
            ...(Array.isArray(data.files) &&
              data.files.length && {
                files: data.files.map((f) => ({
                  name: String(f?.name ?? ''),
                  type: String(f?.type ?? ''),
                  bytes: bytesOf(String(f?.b ?? '')),
                })),
              }),
          },
          this._origin(),
        ).then(
          () => told(true),
          (error: unknown) =>
            told(false, (error as { name?: string })?.name, String(error)),
        );
        return true;
      }
    }
    return null;
  }
  /** The documents of this realm holding screen wake locks, each with how
   *  many, and what lets the screen go once none holds one (`wakeLock`). */
  private _wakeHolders = new Map<AnyNode, number>();
  private _wakeHeld: Promise<(() => void) | null> | null = null;
  private _unwatchWake: (() => void) | null = null;
  /**
   * A page's screen wake locks (Screen Wake Lock API): `supported` where the
   * host has a seam, `acquire` as one of its documents takes a sentinel,
   * `release` as it lets one go. The host asks its seam as the first of all
   * is taken and lets go as the last is, or as the page is hidden, whatever
   * the realm says: what a page holds is counted here, and nothing of the
   * seam's reaches it. Every check the facade makes is made again, since a
   * page can talk its realm round (`_wakeLockAllowed`).
   */
  private _wakeLock(what: string, id: Primitive): boolean | null {
    const seam = this._seams.wakeLock;
    if (what === 'supported') return !!seam && !this.workerScope;
    const doc = id === undefined ? this.document : this._nodes.get(Number(id));
    if (!seam || !(doc instanceof Document)) return false;
    if (what === 'acquire') {
      if (!this._wakeLockAllowed(doc)) return false;
      this._wakeHolders.set(doc, (this._wakeHolders.get(doc) ?? 0) + 1);
      if (!this._wakeHeld) {
        this._wakeHeld = Promise.resolve()
          .then(() => seam('screen'))
          .then(
            (release) => (typeof release === 'function' ? release : null),
            () => null,
          );
        // a page hidden lets its screen go (Screen Wake Lock, 8.2), whether
        // or not its realm hears so
        const visibility = this._seams.visibility;
        this._unwatchWake =
          visibility?.watch(() => {
            if (visibility.hidden()) this._wakeLetGo();
          }) ?? null;
      }
      return true;
    }
    if (what === 'release') {
      const held = (this._wakeHolders.get(doc) ?? 0) - 1;
      if (held > 0) this._wakeHolders.set(doc, held);
      else this._wakeLetGo(doc);
      return true;
    }
    return null;
  }
  /**
   * Whether a document of this realm may keep the screen on now, asked by
   * the host whatever the facade found (Screen Wake Lock, 4.2.1): a window's,
   * in a secure context, fully active — a frame's document of this realm in
   * a frame of a document of it, all the way up — and shown, where the
   * `screen-wake-lock` feature reaches it and its permission is granted.
   */
  private _wakeLockAllowed(doc: Document): boolean {
    if (this.workerScope || !this._secureContext()) return false;
    if (!this._fullyActive()) return false;
    for (let at: Document = doc, steps = 0; at !== this.document; steps++) {
      const frame = this._frameOf.get(at);
      if (!frame || steps > 64 || this._frames.get(frame) !== at) return false;
      const root = shadowIncludingRoot(frame);
      if (!(root instanceof Document)) return false;
      at = root;
    }
    if (this._seams.visibility?.hidden() === true) return false;
    if (!this._featureAllowed('screen-wake-lock')) return false;
    return this._permissionState('screen-wake-lock') === 'granted';
  }
  /** A document's screen wake locks let go, or every document's, and the
   *  screen with them once none holds one. */
  private _wakeLetGo(doc: AnyNode | null = null): void {
    if (doc) this._wakeHolders.delete(doc);
    else this._wakeHolders.clear();
    if (this._wakeHolders.size) return;
    this._unwatchWake?.();
    this._unwatchWake = null;
    const held = this._wakeHeld;
    if (!held) return;
    this._wakeHeld = null;
    void held.then((release) => {
      try {
        release?.();
      } catch {
        // a release that fails has let go of what it could
      }
    });
  }
  /** The page's notifications showing, by the number it goes by. */
  private _shown = new Map<number, HtmlShownNotification | null>();
  /**
   * What a page asks of a notification. Its text crosses as JSON, and the
   * origin is added here: it is the one thing of it that is not the page's
   * to say.
   */
  private _notificationOp(what: string, id: number, payload: string): void {
    const seam = this._seams.notifications;
    const tell = (told: string): void => {
      if (!this._disposed) this.entries?.call('__notification', [id, told]);
    };
    if (what === 'focus') {
      seam?.focus?.();
    } else if (what === 'close') {
      const shown = this._shown.get(id);
      this._shown.delete(id);
      closeShown(shown);
    } else if (!seam || this._permissionState('notifications') !== 'granted') {
      // the realm asks first, and a page can talk it round
      tell('error');
    } else {
      this._shown.set(id, null);
      const notification = {
        ...(JSON.parse(payload) as Omit<HtmlNotification, 'origin'>),
        origin: this._origin(),
      };
      void seam
        .show(notification, {
          click: () => {
            if (this._shown.has(id)) tell('click');
          },
          close: () => {
            if (this._shown.delete(id)) tell('close');
          },
        })
        .then(
          (shown) => {
            if (!this._shown.has(id)) {
              closeShown(shown);
              return;
            }
            this._shown.set(id, shown);
            tell('show');
          },
          () => {
            if (this._shown.delete(id)) tell('error');
          },
        );
    }
  }

  /** Whether this document may use a policy-controlled feature
   *  (Permissions Policy 9.10, "is feature enabled in document for origin"
   *  with its own origin), or a document of this realm's a page asks of. */
  /** A dedicated worker's owner's refused features (`WorkerInit.refused`),
   *  which its realm may not use either. */
  featuresRefused: Set<string> | null = null;

  private _featureAllowed(
    feature: string,
    doc: Document = this.document,
  ): boolean {
    if (this.featuresRefused?.has(feature)) return false;
    return this._featureValue(doc, feature, null);
  }

  /**
   * Permissions Policy 9.8, "get feature value for origin": a feature the
   * document's inherited policy disables is disabled for every origin, and
   * one its response declares is enabled for the origins its allowlist
   * holds. `origin` null is the document's own, which its `self` holds
   * whatever it is.
   */
  private _featureValue(
    doc: Document,
    feature: string,
    origin: string | null,
  ): boolean {
    if (!this._policyInherited(doc, feature)) return false;
    const declared = this._declaredPolicy(doc).get(feature);
    if (!declared) return true;
    return origin === null
      ? allowlistMatches(declared, this._docOrigin(doc), true)
      : allowlistMatches(declared, origin);
  }

  /**
   * A document's inherited policy for a feature (Permissions Policy 9.7,
   * "define an inherited policy for feature in container at origin"), up
   * through every frame to the top: disabled where the document around its
   * frame has it disabled, for itself or for this document's origin; else
   * what the frame's `allow` says of it, as it stood when the navigation
   * began; else its default allowlist, `'self'` the origin of the document
   * around the frame. Kept by the document, as a document's policy is made
   * once.
   */
  private _policyInherited(doc: Document, feature: string): boolean {
    const frame = this._s.frameOf.get(doc);
    if (!frame) return true;
    const kept = this._s.inheritedPolicies.get(doc)?.get(feature);
    if (kept !== undefined) return kept;
    // a document whose frame has gone, or shows another, is no longer
    // fully active, and has no feature
    const parent = this._frameParent(doc);
    const parentRealm = parent && this._realmOf(parent);
    if (!parent || !parentRealm) return false;
    let value: boolean;
    const parentOrigin = parentRealm._docOrigin(parent);
    const origin = this._docOrigin(doc);
    if (
      !parentRealm._featureValue(parent, feature, null) ||
      !parentRealm._featureValue(parent, feature, origin)
    ) {
      value = false;
    } else {
      // as it stood when the navigation began, else as it stands
      const container =
        this._s.containers.get(doc) ?? parentRealm._containerAttributes(frame);
      const list = containerPolicy(container, parentOrigin).get(feature);
      value = list
        ? allowlistMatches(list, origin)
        : defaultAllowlist(feature) === '*' ||
          (origin !== 'null' && origin === parentOrigin);
    }
    let map = this._s.inheritedPolicies.get(doc);
    if (!map) this._s.inheritedPolicies.set(doc, (map = new Map()));
    map.set(feature, value);
    return value;
  }

  /** A document's declared policy (Permissions Policy 9.6): what the
   *  response it came in said in `Permissions-Policy`, kept by the
   *  document. A document of no response declares nothing. */
  private _declaredPolicy(doc: Document): PolicyDirective {
    const kept = this._s.declaredPolicies.get(doc);
    if (kept) return kept;
    const own = this._s.runs.get(doc) as DomHost | undefined;
    const parent = this._frameParent(doc);
    const headers =
      own && own.document === doc
        ? own.documentHeaders
        : parent
          ? (this._realmOf(parent)?.responseHeadersOf(doc) ?? [])
          : [];
    const policy = parsePermissionsPolicy(headers, this._docOrigin(doc));
    this._s.declaredPolicies.set(doc, policy);
    return policy;
  }

  /** The origin of a document of this tree's, as the realm that runs it
   *  has it: `'null'` for an opaque one, a local file's among them, since a
   *  `file:` frame is another origin to its page. */
  private _docOrigin(doc: Document): string {
    const host = doc === this.document ? this : this._realmOf(doc);
    if (!host) return 'null';
    if (doc !== host.document) return host._originOfDocument(doc);
    return host.originless ? 'null' : host._origin();
  }

  /** A frame's document takes the container policy attributes its
   *  navigation began with, or those it has now, for one no navigation
   *  brought: its first `about:blank`. */
  private _takeContainer(frame: Element, doc: Document): void {
    const started = this._s.startedContainers.get(frame);
    this._s.startedContainers.delete(frame);
    this._s.containers.set(doc, started ?? this._containerAttributes(frame));
  }

  /** What a frame's container policy is read from (Permissions Policy
   *  9.4), and its declared origin (7.2): an opaque one where the frame,
   *  or the document it is in, is sandboxed from its origin; that
   *  document's for `srcdoc`; the origin of `src` where it parses to one;
   *  else that document's. */
  private _containerAttributes(frame: Element): ContainerAttributes {
    const iframe = frame.name === 'iframe';
    const ownerOrigin = this._docOrigin(this._ownerOf(frame));
    let declared = ownerOrigin;
    if (this._frameSandbox(frame) & SB_ORIGIN) declared = 'null';
    else if (iframe && frame.attribs.srcdoc === undefined) {
      const raw = frame.attribs.src;
      if (raw !== undefined) {
        declared = originOf(this._resolve(raw.trim(), frame, true)) || declared;
      }
    }
    return {
      iframe,
      allow: frame.attribs.allow ?? '',
      allowfullscreen: frame.attribs.allowfullscreen !== undefined,
      declared,
    };
  }

  /** Whether this document's frame turns `media-playback-while-not-visible`
   *  off (WICG's iframe media pausing): its `allow` naming it `'none'`. */
  private _mediaWhileHidden(): boolean {
    const frame = this._frameOf.get(this.document);
    if (!frame) return true;
    return !(frame.attribs.allow ?? '').split(';').some((entry) => {
      const [name, ...list] = entry.trim().split(/\s+/);
      return (
        name === 'media-playback-while-not-visible' && list[0] === "'none'"
      );
    });
  }

  /** Whether a frame around this document is not rendered: none at all,
   *  `visibility: hidden`, or of no size, in the document it is in, as
   *  that document's `<Html>` has it — up to the top. */
  private _frameHidden(): boolean {
    const seen = new Set<AnyNode>();
    for (let doc: AnyNode = this.document; !seen.has(doc);) {
      seen.add(doc);
      const frame = this._frameOf.get(doc as Document);
      if (!frame) return false;
      // the document the frame is in, which another realm's may be: this
      // host's own `_ownerOf` knows only the documents it made
      const root = treeRootOf(frame);
      const handle = this._drawing(frame);
      if (handle) {
        // by its style, which a layout still owed says nothing of
        const style = handle.computedStyle(frame, null);
        if (
          style &&
          (style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.width === '0px' ||
            style.height === '0px')
        ) {
          return true;
        }
      }
      doc = root;
    }
    return false;
  }

  /** Whether the document is still where a user can see it: not one whose
   *  frame has gone. */
  private _fullyActive(): boolean {
    const frame = this._frameOf.get(this.document);
    return !frame || shadowIncludingRoot(frame) instanceof Document;
  }

  private _codecsHeld: PageCodecs | null = null;
  /** The host's half of a page's WebCodecs codecs, made as it is first
   *  asked for: what it tells is held with everything else of a frozen
   *  document's. */
  private _codecs(): PageCodecs {
    return (this._codecsHeld ??= new PageCodecs((id, kind, said) => {
      if (!this._disposed) this.entries?.call('__codec', [id, kind, said]);
    }));
  }
  private _crypto: PageCrypto | null = null;
  /** The host's half of `crypto.subtle`, made as it is first asked for: what
   *  it tells is held with everything else of a frozen document's. */
  private _subtle(): PageCrypto {
    return (this._crypto ??= new PageCrypto(
      this._keySecret(),
      (id, ok, value) => {
        if (!this._disposed) this.entries?.call('__crypto', [id, ok, value]);
      },
    ));
  }
  /** What this host's keys are sealed with: what the store a page's
   *  databases are kept in has, so they open in the next process. */
  private _keySecret(): Uint8Array | undefined {
    return this._storageOf().indexedDB?.keySecret?.();
  }

  /**
   * `localStorage` and `sessionStorage` (HTML 12.2), the origin's area in
   * the host's storage. A change that changed something is told to the
   * other documents of the origin (12.2.4): a key set to what it holds, one
   * removed that was not there and an area cleared that was empty are none.
   */
  /** This window's `sessionStorage` areas by origin, where it has its own
   *  (HTML 12.2.2, a top-level traversable's session storage shed): a
   *  window a page opened, given a copy of its opener's as it opened. Set
   *  on the top's host by its window as each document comes in; null where
   *  the window's are the storage's. */
  sessionShed: Map<string, HtmlStorageArea> | null = null;

  /** The shed of the window this document is in: its top's. */
  private _windowShed(): Map<string, HtmlStorageArea> | null {
    let top: DomHost = this;
    while (top.frameParent) top = top.frameParent;
    return top.sessionShed;
  }

  /** An origin's `sessionStorage` area in this document's window. */
  private _sessionArea(storage: HtmlStorage, origin: string): HtmlStorageArea {
    const shed = this._windowShed();
    if (!shed) return storage.session(origin);
    let area = shed.get(origin);
    if (!area) shed.set(origin, (area = new MemoryStorageArea()));
    return area;
  }

  /** A copy of this window's `sessionStorage`, for a window it opens with
   *  an opener (HTML 7.2.2.1, "window open steps": the new top-level
   *  traversable's session storage is a copy of its opener's): every area
   *  of a window with its own, else this document's origin's. */
  copySessionShed(): Map<string, HtmlStorageArea> {
    const copy = (area: HtmlStorageArea): HtmlStorageArea =>
      new MemoryStorageArea(
        area.keys().map((key): [string, string] => [key, area.get(key) ?? '']),
      );
    const out = new Map<string, HtmlStorageArea>();
    const shed = this._windowShed();
    if (shed) {
      for (const [origin, area] of shed) out.set(origin, copy(area));
    } else if (!this.originless) {
      const key = this.storageKey();
      out.set(key, copy(this._storageOf().session(key)));
    }
    return out;
  }

  private _storage(
    kind: string,
    op: string,
    key: string,
    value: string,
  ): Primitive {
    if (op === 'allowed') return !this.originless;
    const storage = this._storageOf();
    const origin = this.storageKey();
    // sharing `null` would be every sandbox's store in one (HTML 12.2.3)
    if (this.originless) {
      throw new DomError(
        'SecurityError',
        "Failed to read the 'localStorage' property from 'Window': The document is sandboxed and lacks the 'allow-same-origin' flag.",
      );
    }
    const shed = kind === 'session' ? this._windowShed() : null;
    const area =
      kind === 'session'
        ? this._sessionArea(storage, origin)
        : storage.local(origin);
    const tell = (
      changed: string | null,
      oldValue: string | null,
      newValue: string | null,
    ) =>
      storage.tell?.({
        kind: kind === 'session' ? 'session' : 'local',
        origin,
        key: changed,
        oldValue,
        newValue,
        url: this.url,
        source: this._token,
        ...(shed && { shed }),
      });
    switch (op) {
      // marked, as `_textDecode`'s is: a value may start with U+0001, which
      // the bridge reads as a host error
      case 'get': {
        const value = area.get(key);
        return value === null ? null : `=${value}`;
      }
      case 'set': {
        const old = area.get(key);
        if (!area.set(key, value)) {
          throw new DomError(
            'QuotaExceededError',
            `Setting the value of '${key}' exceeded the quota.`,
          );
        }
        if (old !== value) tell(key, old, value);
        return null;
      }
      case 'remove': {
        const old = area.get(key);
        if (old === null) return null;
        area.remove(key);
        tell(key, old, null);
        return null;
      }
      case 'clear':
        if (!area.keys().length) return null;
        area.clear();
        tell(null, null, null);
        return null;
      case 'keys':
        return JSON.stringify(area.keys());
      default:
        return null;
    }
  }

  /** Another document's change to the storage of this one's origin, told
   *  to the page as a `storage` event — its tab's, for `sessionStorage`,
   *  which only this process's documents share. A document in the
   *  back-forward cache is told nothing, then or once it is shown again
   *  (HTML 12.2.1: the event goes to each window whose document is fully
   *  active, WPT's `back-forward-cache/storage-events.html`). */
  private _storageChanged(change: HtmlStorageChange): void {
    if (this._disposed || change.source === this._token) return;
    if (this.entries?.frozen) return;
    if (change.origin !== this.storageKey()) return;
    // a session's change is its window's alone
    if (
      change.kind === 'session' &&
      (change.shed ?? null) !== this._windowShed()
    ) {
      return;
    }
    this.entries?.call('__storage', [
      change.kind,
      change.key,
      change.oldValue,
      change.newValue,
      change.url,
    ]);
  }

  /**
   * `document.cookie` and `cookieStore` (HTML 3.1.3; Cookie Store API),
   * through the host's jar, for the document at `url` — which must be of
   * this realm's origin, whatever the page claims, and on the web: any
   * other document is cookie-averse, and reads ''.
   */
  private _cookie(op: string, given: string, arg: string): Primitive {
    const jar = this._seams.cookies;
    if (op === 'enabled') return !!jar;
    // an `about:blank` or `about:srcdoc` document's cookies are those of
    // its creator's address, whose origin it has (HTML 7.1.1): a frame's
    // first document read none of its page's
    const url = /^about:(?:blank|srcdoc)(?:[?#]|$)/i.test(given)
      ? this.creatorOrigin
        ? given
        : (this.creator ?? this.url)
      : given;
    // a sandbox's `cookieStore` is refused as its `document.cookie` is
    // (Cookie Store API: an opaque origin's promises reject with a
    // `SecurityError`); only the watch its realm sets up as it starts is
    // answered, with nothing
    if (this.sandbox & SB_ORIGIN && op !== 'watch') {
      throw new DomError(
        'SecurityError',
        "The document is sandboxed and lacks the 'allow-same-origin' flag.",
      );
    }
    const averse =
      !jar || !/^https?:/i.test(url) || originOf(url) !== this._origin();
    const { top } = this;
    // a document with storage access reads and writes its unpartitioned
    // cookies where another site's are blocked (Storage Access API 3.1)
    const access = this._hasStorageAccess;
    switch (op) {
      case 'get':
        return averse ? '' : jar.documentCookie(url, top, access);
      case 'set':
        if (!averse) jar.setDocumentCookie(url, arg, top, access);
        return null;
      case 'list': {
        if (averse) return '[]';
        const name = arg ? (JSON.parse(arg) as string) : undefined;
        return JSON.stringify(jar.list(url, top, name, access));
      }
      case 'store':
        return averse
          ? false
          : jar.setFromInit(url, JSON.parse(arg), top, access);
      // `cookieStore`'s `change` events, for the cookies a document at
      // `url` can read, whoever changed them: watched once, from the
      // document's creation URL, and let go as the host goes
      case 'watch':
        if (averse || this._unwatchCookies || !jar.watchFor) return false;
        this._unwatchCookies = jar.watchFor(url, top, (changed, deleted) =>
          this._cookiesChanged(changed, deleted),
        );
        return true;
      default:
        return null;
    }
  }

  /** What stops the jar telling this document of its cookies' changes. */
  private _unwatchCookies: (() => void) | null = null;

  /** A change to the cookies this document reads, told to its realm as a
   *  `change` event at its `cookieStore` (Cookie Store API, "process cookie
   *  changes"): the names and values of those set, the names of those gone.
   *  A document that is not fully active hears none, then or later. */
  private _cookiesChanged(
    changed: CookieListItem[],
    deleted: CookieListItem[],
  ): void {
    if (this._disposed || this.entries?.frozen) return;
    this.entries?.call('__cookieChange', [
      JSON.stringify(changed.map((c) => [c.name, c.value])),
      JSON.stringify(deleted.map((c) => c.name)),
    ]);
  }

  /** IndexedDB's records (`idb-engine.ts`), made as the realm first asks:
   *  over the host's store where it keeps one past the document, else over
   *  the document's own memory, which goes with it. A sandbox's are its
   *  own memory's whatever the host keeps: every opaque origin is `null`. */
  private _idbEngine: IdbEngine | null = null;
  private _idbOf(): IdbEngine {
    if (!this._idbEngine) {
      const kept = this._storageOf().indexedDB;
      const origin = this._origin();
      this._idbEngine = new IdbEngine(
        kept && origin !== 'null' ? kept : new MemoryIndexedDB(),
        () => this.storageKey(),
      );
    }
    return this._idbEngine;
  }

  /**
   * IndexedDB (`idb-engine.ts`): the realm asks for records a request at a
   * time, and each of its transactions that writes keeps its writes here
   * until it commits. Keys cross as their encodings (`idb-codec.ts`),
   * values as the realm's text, and many of them run together
   * (`packStrings`).
   */
  private _idb(op: string, a: string, b: string, c: string): Primitive {
    const engine = this._idbOf();
    const store = engine.store;
    const origin = this.storageKey();
    switch (op) {
      case 'on':
        return true;
      case 'kept':
        // whether what the realm writes outlasts the document
        return !(store instanceof MemoryIndexedDB);
      // a blob a record holds, kept apart from it (`HtmlIdbBlobs`): `a` is
      // the blob's id, and its bytes cross as base64 a piece at a time
      case 'blobs':
        return !!store.blobs;
      case 'blobNew':
        return store.blobs ? store.blobs.create(origin, Number(a) || 0) : null;
      case 'blobWrite':
        store.blobs?.write(origin, a, Number(b) || 0, bytesOf(c));
        return null;
      case 'blobRead': {
        const length = Math.min(Number(c) || 0, FILE_CHUNK);
        return store.blobs
          ? base64Of(store.blobs.read(origin, a, Number(b) || 0, length))
          : '';
      }
      case 'list':
        return JSON.stringify(store.list(origin));
      case 'meta': {
        const meta = store.meta(origin, a);
        return meta ? JSON.stringify(meta) : null;
      }
      case 'stamp':
        return store.stamp(origin, a);
      case 'delete':
        store.delete(origin, a);
        return null;
      case 'usage':
        return store.usage?.(origin) ?? 0;
      case 'begin':
        engine.begin(a, Number(b), c);
        return null;
      case 'abort':
        engine.abort(Number(a));
        return null;
      case 'commit':
        return engine.commit(Number(a), JSON.parse(b));
      case 'get':
        return engine.value(Number(a), Number(b), c) ?? null;
      case 'read':
        return packStrings(engine.read(Number(a), JSON.parse(b) as IdbQuery));
      case 'count': {
        const q = JSON.parse(b) as IdbQuery;
        return q.i === undefined
          ? engine.count(Number(a), q.s, q.r)
          : engine.countEntries(Number(a), q.s, q.i, q.r);
      }
      case 'step':
        return packStrings(engine.step(Number(a), JSON.parse(b) as IdbStep));
      case 'put':
        return engine.put(Number(a), JSON.parse(b) as IdbPut, c);
      case 'remove': {
        const q = JSON.parse(b) as IdbQuery;
        engine.remove(Number(a), q.s, q.r);
        return null;
      }
      case 'dropStore':
        engine.dropStore(Number(a), Number(b));
        return null;
      case 'dropIndex':
        engine.dropIndex(Number(a), Number(b), Number(c));
        return null;
      case 'populate': {
        const q = JSON.parse(b) as {
          s: number;
          i: number;
          e: [string, string[]][];
        };
        engine.populate(Number(a), q.s, q.i, q.e);
        return null;
      }
      case 'dupes':
        return engine.duplicates(Number(a), Number(b), Number(c));
      default:
        return null;
    }
  }

  /**
   * The origin private file system (`opfs.ts`), by origin, its locks held by
   * this document's `_lockClient` until it goes. A sandbox has none: every
   * opaque origin would be the one tree of `null` (File System, 3.4,
   * "locate an entry" over a storage bucket an opaque origin has not got).
   */
  private _opfs(op: string, a: string, b: string, c: string): Primitive {
    if (op === 'opaque') return this.originless;
    if (op === 'origin') return this.originless ? 'null' : this._origin();
    if (this.originless) {
      throw new DomError(
        'SecurityError',
        'Storage directory access is denied.',
      );
    }
    try {
      return this._seams.opfs
        ? this._seams.opfs(this._origin(), op, a, b, c)
        : opfsOp(this._origin(), this._lockClient, op, a, b, c);
    } catch (error) {
      if (error instanceof FsError)
        throw new DomError(error.kind, error.message);
      throw error;
    }
  }

  /** Locks are by origin, and every sandbox's would be the one table of `null`
   *  (Web Locks 3.2): a sandbox could read another's names and hold it up. */
  private _holdsLocks(): void {
    if (this.originless) {
      throw new DomError(
        'SecurityError',
        "Access to the Locks API is denied in this context: the document's origin is opaque.",
      );
    }
  }

  /**
   * Whether a page may read a canvas back once an image or a video was drawn
   * on it (HTML's "CORS-same-origin"): by the response an image was drawn
   * from, whose type is believed where the store knows it — a service
   * worker's answer, or a CORS request's — and by where it came from in the
   * end where not. A video has its pixels in no case (`drawnPixels`), so one
   * that says it asked by CORS is taken at its word.
   */
  private _imageClean(el: Element): boolean {
    if (el.name !== 'video') {
      const response = this._imageDrawn(el)?.imageState?.(el)?.response;
      if (!response) return true;
      if (response.type) return response.type !== 'opaque';
      // every address it was asked for at, since a way that went through
      // another origin is opaque, home again or not
      return [...(response.through ?? []), response.url].every((url) =>
        this._ownImage(url),
      );
    }
    if (el.attribs.crossorigin !== undefined) return true;
    return this._ownImage(this._resolve(el.attribs.src ?? ''));
  }

  /** Whether what came from `url` is this document's own to read: its
   *  origin's, or what no network answered. */
  private _ownImage(url: string): boolean {
    if (!url || /^(?:data|blob):/i.test(url)) return true;
    return originOf(url) === this._origin();
  }

  /**
   * Whether a worker may run from an address: of this document's origin,
   * which a blob this realm made is. An opaque origin is no address's, and
   * `null` is every such origin's serialization, so where this document's is
   * one a worker runs only from what it made itself — a blob of no origin,
   * whose text the realm hands over (`given`), or a `data:` URL — and, for a
   * `file:` page, from a `file:` address as before: never from one a sandbox
   * names, whose `null` a `file:` address's matched.
   */
  private _workerAllowed(url: string, given: boolean): boolean {
    const origin = this._origin();
    // a `data:` script is any document's, and runs at an origin of none
    if (/^data:/i.test(url)) return true;
    if (origin !== 'null') return originOf(url) === origin;
    // a blob it made is `blob:null`, whatever a page's own `String` wrote
    if (/^blob:/i.test(url)) return given && originOf(url) === 'null';
    return !this.originless && /^file:/i.test(url) && /^file:/i.test(this.url);
  }

  /**
   * The POSTs a followed link's `ping` asks for (HTML 4.6.6, hyperlink
   * auditing), made by the user agent and not the page: `text/ping` with a
   * body of `PING`, no `Referer`, the document's cookies, and `Ping-From`
   * and `Ping-To` saying where the link was and where it went, but for
   * `Ping-From` to another origin from a secure document. Nothing is told of
   * what comes of it. The headers are the user agent's, so `no-cors` asks
   * nothing of them (`uaHeaders`).
   */
  private _ping(urls: string, target: string, from: string): void {
    let list: unknown;
    try {
      list = JSON.parse(urls);
    } catch {
      return;
    }
    if (!Array.isArray(list)) return;
    const document = from || this.url;
    for (const url of list) {
      if (typeof url !== 'string' || !/^https?:/i.test(url)) continue;
      const headers: [string, string][] = [['content-type', 'text/ping']];
      if (originOf(url) === originOf(document) || !/^https:/i.test(document)) {
        headers.push(['ping-from', document]);
      }
      headers.push(['ping-to', target]);
      this._fetchFor(
        {
          url,
          method: 'POST',
          headers,
          body: 'PING',
          mode: 'no-cors',
          credentials: 'include',
          redirect: 'follow',
          uaHeaders: headers.map(([k]) => k),
          referrerSource: 'no-referrer',
          destination: '',
          initiator: 'ping',
        },
        new AbortController().signal,
      ).then(release, () => {});
    }
  }

  /** A page's `fetch`: its own origin's, or another's where CORS lets it
   *  (`_fetchFor`), and its answer handed back through `__fetched`. */
  private _fetch(id: number, json: string): void {
    const clock: ResourceClock = { start: performance.now(), hops: [] };
    const answer = (value: FetchResponse | string, refused = false) => {
      if (!this._fetches.has(id) || this._disposed) {
        if (typeof value !== 'string') release(value);
        return;
      }
      if (typeof value === 'string') {
        clock.failed = true;
        clock.end = performance.now();
        this._markTiming(clock, timingOf(request));
      } else if (!value.chunks) {
        clock.end = performance.now();
        clock.bytes = value.bytes?.length ?? value.body?.length ?? 0;
        this._markTiming(clock, timingOf(request));
      } else this._fetchClocks.set(id, { clock, context: timingOf(request) });
      // a body that arrives a chunk at a time is handed on so, after the
      // headers: the page's promise is settled by them, as a browser's is
      if (typeof value !== 'string' && value.chunks) {
        const { bytes: _none, chunks, ...rest } = value;
        // kept before the page hears of it, which may abort it at once
        const iterator = chunks[Symbol.asyncIterator]();
        this._bodies.set(id, iterator);
        this.entries?.call('__fetched', [
          id,
          { ...rest, body: '', streaming: true },
        ]);
        void this._pump(id, iterator);
        return;
      }
      this._fetches.delete(id);
      // what crosses is primitives: the bytes as base64, where there are
      // bytes, and the decoded text where there are none
      let crossing: unknown = value;
      if (typeof value !== 'string') {
        const { bytes, ...rest } = value;
        crossing = bytes
          ? { ...rest, body: '', base64: base64Of(bytes) }
          : rest;
      }
      this.entries?.call(
        '__fetched',
        refused ? [id, crossing, true] : [id, crossing],
      );
    };
    let request: PageRequest;
    try {
      request = this._pageRequest(json);
    } catch {
      return;
    }
    const controller = new AbortController();
    this._fetches.set(id, controller);
    if (request.keepalive) this._keepalive.add(id);
    this._fetchFor(request, controller.signal, clock)
      .then((value) => checkedIntegrity(request, value))
      .then(answer, (error) => {
        if (error instanceof CorsError) {
          this._seams.log(
            'error',
            `Access to fetch at '${request.url}' from origin '${this._origin()}' has been blocked by CORS policy: ${error.message}`,
          );
        }
        answer(
          error instanceof CorsError || !(error instanceof TypeError)
            ? 'Failed to fetch'
            : error.message,
          error instanceof CorsError,
        );
      });
  }

  /** A body handed on a chunk at a time (`__fetchChunk`) until it ends
   *  (`__fetchEnd`), or until the page lets it go (`abortFetch`). */
  private async _pump(
    id: number,
    iterator: AsyncIterator<Uint8Array>,
  ): Promise<void> {
    if (!this._fetches.has(id) || this._disposed) return;
    let failed: string | null = null;
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await iterator.next();
        if (done) break;
        if (!this._fetches.has(id) || this._disposed) return;
        received += value.length;
        if (value.length) {
          this.entries?.call('__fetchChunk', [id, base64Of(value)]);
        }
      }
    } catch {
      failed = 'network error';
    } finally {
      if (this._bodies.get(id) === iterator) this._bodies.delete(id);
    }
    const timed = this._fetchClocks.get(id);
    this._fetchClocks.delete(id);
    if (!this._fetches.delete(id) || this._disposed) return;
    if (timed) {
      timed.clock.end = performance.now();
      timed.clock.bytes = received;
      if (failed) timed.clock.failed = true;
      this._markTiming(timed.clock, timed.context);
    }
    this.entries?.call('__fetchEnd', [id, failed]);
  }

  /** A request as the facade sends it. */
  private _pageRequest(json: string): PageRequest {
    const raw = JSON.parse(json) as Partial<PageRequest>;
    // the six standard names upper case, as Fetch 2.2.1 normalizes them,
    // and any other in the case the page wrote it: a server reads a
    // method case-sensitively (`xUNIcorn` is no `XUNICORN`)
    const given = String(raw.method ?? 'GET');
    const method = /^(?:delete|get|head|options|post|put)$/i.test(given)
      ? given.toUpperCase()
      : given;
    // what a page may not set, which a browser drops (Fetch 2.2.2)
    const headers = Array.isArray(raw.headers)
      ? raw.headers
          .map(([k, v]) => [String(k), String(v)] as [string, string])
          .filter(([k]) => !forbiddenRequestHeader(k))
      : [];
    const agent = agentHeaders(raw.uaHeaders, method, headers);
    return {
      url: this._resolve(String(raw.url ?? '')),
      method,
      headers,
      body: typeof raw.body === 'string' ? raw.body : null,
      ...(raw.stream === true ? { stream: true } : {}),
      ...(agent ? { uaHeaders: agent } : {}),
      ...(raw.streamedBody === true ? { streamedBody: true } : {}),
      ...(typeof (raw as { base64?: unknown }).base64 === 'string'
        ? {
            bytes: new Uint8Array(
              Buffer.from((raw as { base64: string }).base64, 'base64'),
            ),
          }
        : {}),
      mode:
        raw.mode === 'no-cors' || raw.mode === 'same-origin'
          ? raw.mode
          : 'cors',
      credentials:
        raw.credentials === 'omit' || raw.credentials === 'include'
          ? raw.credentials
          : 'same-origin',
      cache: raw.cache,
      redirect:
        raw.redirect === 'error' || raw.redirect === 'manual'
          ? raw.redirect
          : 'follow',
      integrity: raw.integrity,
      ...(raw.keepalive === true ? { keepalive: true } : {}),
      referrerPolicy: raw.referrerPolicy,
      ...(typeof raw.referrer === 'string'
        ? { referrerSource: raw.referrer }
        : {}),
      destination: raw.destination,
      ...(typeof raw.initiator === 'string'
        ? { initiator: raw.initiator }
        : {}),
      ...(raw.preflight === true ? { preflight: true } : {}),
      ...(raw.userinfo &&
      typeof raw.userinfo.username === 'string' &&
      typeof raw.userinfo.password === 'string'
        ? {
            userinfo: {
              username: raw.userinfo.username,
              password: raw.userinfo.password,
            },
          }
        : {}),
    };
  }

  /**
   * A fetch the document made, made a resource timing entry and handed to
   * the page (Resource Timing 2, "mark resource timing"): its page's own
   * `fetch` (`_fetch`), or what the document asked its host for, timed as
   * it was asked (`resourceTimed`).
   */
  private _markTiming(
    clock: ResourceClock,
    context: Omit<ResourceContext, 'origin'>,
  ): void {
    if (this._disposed) return;
    // an entry is a page's record of a fetch, and nothing the fetch itself
    // waits on: whatever goes wrong making it is not the fetch's
    try {
      const record = resourceEntry(clock, {
        ...context,
        origin: this._origin(),
      });
      if (record) this.entries?.call('__resourceTiming', [record]);
    } catch (error) {
      this._seams.log('warn', `A resource timing entry was not made: ${error}`);
    }
  }

  /** A resource the document's host fetched for it, timed as it went
   *  (`ResourceRequest.timing`). */
  resourceTimed(
    clock: ResourceClock,
    context: Omit<ResourceContext, 'origin'>,
  ): void {
    // a preload a render-blocking sheet or script took up is that one's
    // fetch, and blocks as it does
    if (
      !context.renderBlocking &&
      context.initiatorType === 'link' &&
      this._takenUpByBlocking(context.name)
    ) {
      context = { ...context, renderBlocking: true };
    }
    this._markTiming(clock, context);
  }

  /** Whether a render-blocking stylesheet or script names `url`. */
  private _takenUpByBlocking(url: string): boolean {
    for (const el of DomUtils.findAll(
      (e) => e.name === 'link' || e.name === 'script',
      this.document.children,
    )) {
      const href =
        el.name === 'script'
          ? el.attribs.src
          : /(?:^|[\t\n\f\r ])stylesheet(?:[\t\n\f\r ]|$)/i.test(
                el.attribs.rel ?? '',
              )
            ? el.attribs.href
            : undefined;
      if (!href || this._resolve(href, el) !== url) continue;
      if (this._renderBlocking.blocksFetch(el)) return true;
    }
    return false;
  }

  /** A page request's hops, each stamped on `clock` as it is sent and
   *  answered (`ResourceHop`). */
  private _stamped(
    clock: ResourceClock | null,
    request: FetchRequest,
    sent: number,
    response: FetchResponse,
  ): FetchResponse {
    clock?.hops.push({
      url: request.url,
      sent,
      answered: performance.now(),
      status: response.status,
      headers: response.headers,
      ...(isPreflight(request) ? { preflight: true } : {}),
    });
    return response;
  }

  /**
   * A synchronous `XMLHttpRequest`: what `_fetchFor` does, with the thread
   * asleep where that awaits. What comes back is JSON, the bytes as base64,
   * and what fails is the `NetworkError` the page's `send()` throws, or a
   * `TimeoutError`. It waits for no longer than `limit` ms, a worker's
   * `timeout`, nor than the task may wait: the runtime's watchdog counts this
   * and cannot be paused, and past it the whole task goes. So a request that
   * takes too long is one failed request, and the page goes on.
   */
  private _syncRequest(json: string, limit: number): string {
    const timeout = Math.min(
      limit > 0 ? limit : SYNC_REQUEST_MS,
      SYNC_REQUEST_MS,
      this.entries?.waitLeft ?? SYNC_REQUEST_MS,
    );
    const clock: ResourceClock = { start: performance.now(), hops: [] };
    let request: PageRequest | null = null;
    // told before `send()` returns, as its fetch is over by then (Resource
    // Timing 2, 4.2.1, "mark resource timing"): a page that reads its entries
    // on the next line finds it, and a full buffer is told of a task later
    const mark = (): void => {
      clock.end = performance.now();
      const context = request && timingOf(request);
      if (context) this._markTiming(clock, context);
    };
    try {
      request = this._pageRequest(json);
      const {
        bytes,
        chunks: _chunks,
        ...rest
      } = this._fetchNow(request, timeout, clock);
      clock.bytes = bytes?.length ?? rest.body.length;
      mark();
      return JSON.stringify({
        ...rest,
        body: bytes ? '' : rest.body,
        ...(bytes && { base64: base64Of(bytes) }),
      });
    } catch (error) {
      clock.failed = true;
      mark();
      const message = String((error as Error)?.message ?? error);
      // the page's exception says nothing of why, as a browser's does not
      this._seams.log('error', message);
      throw new DomError(
        (error as Error)?.name === 'TimeoutError'
          ? 'TimeoutError'
          : 'NetworkError',
        message,
      );
    }
  }

  /** `_fetchFor`, for `_syncRequest`: the same hops, with this thread asleep
   *  where that awaits. A service worker hears nothing of it: its registry is
   *  on this thread. */
  private _fetchNow(
    request: PageRequest,
    timeout: number,
    clock: ResourceClock | null = null,
  ): FetchResponse {
    this._checkRequest(request);
    const until = performance.now() + timeout;
    const send = (plain: FetchRequest): FetchResponse => {
      const left = until - performance.now();
      if (this._seams.fetchSync) return this._seams.fetchSync(plain, left);
      const network = this._seams.syncNetwork;
      if (!network) throw new TypeError('Failed to fetch');
      // a frame's request is the frame's, and its site for cookies the page's
      const client = { ...plain, client: this.url };
      return fetchSync(network, client, this.top ?? this.url, left);
    };
    const hops = this._hops(request);
    let step = hops.next();
    while (!step.done) {
      const sent = performance.now();
      step = hops.next(
        this._stamped(clock, step.value, sent, send(step.value)),
      );
    }
    return step.value;
  }

  /** What CORS remembers of the preflights this page made. */
  private _preflights = new Map<string, PreflightEntry>();

  /**
   * A media element's source, fetched through the page's network as a
   * browser fetches one — `no-cors`, read by the browser and never by the
   * page — until its container's head says how long it is and a little
   * past that (`MediaReader`), and let go: the rest is the player's to
   * fetch. The page is told what it came to (`__media`): how much has
   * arrived, the duration and the size, that there is data past the
   * head, that there is enough, or that it failed.
   */
  /**
   * A canvas context's `filter` steps with each `url()` compiled for the
   * layer a draw is painted on, which starts at (`x`, `y`) of a canvas
   * `width` by `height` (HTML 4.12.5.1.21): the `<filter>` it names in the
   * canvas's document, in the canvas's coordinates, with the canvas for its
   * bounding box. Null where one names no `<filter>`, which has the whole
   * list ignored, as it is for an `OffscreenCanvas`, which is in no
   * document; `'none'` where one draws nothing.
   *
   * `tainted` where a `<filter>` inside a link draws in `currentColor`:
   * a link's colour is its `:visited` one or its `:link` one, which the
   * UA sheet has apart, so what it drew would tell a page where its user
   * has been (CSS Selectors 4, 9.2), and the canvas is no longer
   * origin-clean, as Chromium has it.
   */
  /**
   * A layer's filter objects run over its pixels (`beginLayer`): the SVG
   * `<filter>` markup the page's realm made of them, compiled with the
   * canvas for its bounding box and user space, and run as an element's
   * `filter: url()` is. Straight RGBA bytes in and out as base64, or null
   * where the markup is no filter, which leaves the layer as it is.
   */
  private _canvasMarkupFilter(
    markup: string,
    pixels: string,
    width: number,
    height: number,
    em: number,
  ): string | null {
    const filter = elementsIn(
      {
        children: parseFragment(`<svg>${markup}</svg>`),
      } as unknown as ParentNode,
      (el) => tagOf(el) === 'filter',
      true,
    )[0];
    if (!filter) return null;
    const bytes = Buffer.from(pixels, 'base64');
    const data = new Uint8ClampedArray(
      bytes.buffer,
      bytes.byteOffset,
      bytes.length,
    );
    if (data.length !== width * height * 4) return null;
    const made = compileFilter(
      filter,
      {
        matrix: [1, 0, 0, 1, 0, 0],
        bbox: { x: 0, y: 0, width, height },
        viewport: [width, height],
        color: 'black',
        em,
      },
      () => null,
    );
    if (made === null) return null;
    if (made === 'none') data.fill(0);
    else
      runSteps(data, width, height, [
        { kind: 'graph', filter: made, key: markup },
      ]);
    return Buffer.from(data.buffer, data.byteOffset, data.length).toString(
      'base64',
    );
  }

  private _canvasFilterSteps(
    steps: readonly FilterStep[],
    canvas: Element | null,
    at: { x: number; y: number; width: number; height: number; em: number },
  ): { steps: FilterStep[]; tainted: boolean } | 'none' | null {
    if (!canvas) return null;
    // its node document's, connected or not
    const root = this._ownerOf(canvas);
    const byId = (id: string): Element | null =>
      elementsIn(root as ParentNode, (el) => el.attribs.id === id, true)[0] ??
      null;
    const out: FilterStep[] = [];
    let tainted = false;
    for (const step of steps) {
      if (step.kind !== 'svg') {
        out.push(step);
        continue;
      }
      const hash = step.url.indexOf('#');
      const el = hash < 0 ? null : byId(step.url.slice(hash + 1));
      if (!el || tagOf(el) !== 'filter') return null;
      const color =
        String(this._handle.computedStyle(el, null)?.color ?? '') || 'black';
      const made = compileFilter(
        el,
        {
          matrix: [1, 0, 0, 1, -at.x, -at.y],
          bbox: { x: 0, y: 0, width: at.width, height: at.height },
          viewport: [at.width, at.height],
          color,
          em: at.em,
        },
        byId,
      );
      if (made === null) return null;
      if (made === 'none') return 'none';
      out.push({ kind: 'graph', filter: made, key: step.url });
      if (!tainted && insideLink(el) && drawsInCurrentColor(el)) {
        tainted = true;
      }
    }
    return { steps: out, tainted };
  }

  /** A media element's request as the document's worker answers it, or
   *  null where none controls the document, or the worker lets it go to
   *  the network. */
  private async _mediaFromWorker(
    url: string,
    destination: string,
    signal: AbortSignalLike,
  ): Promise<FetchResponse | null> {
    if (!this.serviceClient?.controlled || !/^https?:/i.test(url)) return null;
    const request: PageRequest = {
      url,
      method: 'GET',
      headers: [
        ['accept', '*/*'],
        ['range', 'bytes=0-'],
      ],
      body: null,
      mode: 'no-cors',
      credentials: 'include',
      destination,
      uaHeaders: ['range'],
    };
    const answered = await this.serviceClient.fetch(
      this._forWorker(request),
      signal,
    );
    if (!answered) return null;
    if (answered.type === 'opaqueredirect') {
      release(answered);
      throw new TypeError('Failed to fetch');
    }
    return answered;
  }

  private _mediaFetch(el: Element, load: number, url: string): void {
    this._mediaFetches.get(el)?.abort();
    const controller = new AbortController();
    this._mediaFetches.set(el, controller);
    const id = this.idOf(el);
    const tell = (kind: string, ...args: string[]): void => {
      if (controller.signal.aborted || this._disposed) return;
      this.entries?.call('__media', [id, load, kind, ...args]);
    };
    /** The entry made once the fetch is over, however it ends. */
    let timeEnd: (() => void) | null = null;
    const run = async (): Promise<void> => {
      // held to `media-src` before it is asked for (CSP 3, 4.1.2)
      const destination = tagOf(el) === 'audio' ? 'audio' : 'video';
      this.cspScan(el);
      // sent securely where the document's policies upgrade insecure
      // requests (Fetch 4.1, main fetch, step 4), and where it is mixed
      // content, which a media element's request is upgradeable as (Mixed
      // Content 2, 3.1): asked for over `https:`, as Chrome does, from a
      // secure page or a frame in one
      url = this.csp.upgrade(url);
      const mixed = this.prohibitsMixedContent();
      const upgraded = mixed && insecureUrl(url);
      if (upgraded) url = upgradedUrl(url);
      // and so is each hop a redirect makes of a request that was (Mixed
      // Content 2, 4.1), as Chrome's and Firefox's WPT results have it: one
      // that went out over `https:` and was sent to `http:` goes there as it
      // is, which WPT's fetch/metadata element-audio and element-video hold
      // to in their downgrade-upgrade chain, where that port answers no TLS
      const first = url;
      const nextHop = (to: string): string | null => {
        let next = this.csp.upgrade(to);
        if (upgraded && insecureUrl(next)) next = upgradedUrl(next);
        return this.csp.request({ url: first, destination }, el, [next])
          ? next
          : null;
      };
      if (!this.csp.request({ url, destination }, el)) {
        // never from inside the op that asked, and not through `tell`: this
        // fetch is over, and its controller aborted, by the time the timer
        // runs (a later load is told apart by its number)
        setTimeout(() => {
          if (!this._disposed) {
            this.entries?.call('__media', [id, load, 'failed']);
          }
        }, 0);
        return;
      }
      // a resource timing entry of the element's, told once the body is
      // in, or as the fetch ends short of it (Resource Timing 2, 4.2.1)
      const clock: ResourceClock = { start: performance.now(), hops: [] };
      let timed = false;
      const timeIt = (failed = false): void => {
        if (timed) return;
        timed = true;
        clock.end = performance.now();
        if (failed) clock.failed = true;
        this._markTiming(clock, {
          name: first,
          initiatorType: tagOf(el),
          mode: 'no-cors',
        });
      };
      let response: FetchResponse;
      // a `data:` or a `blob:` URL is read here, as a frame's document is:
      // no network has one, and the seam refuses every scheme but HTTP's,
      // so a video whose source was a `data:` URL errored (WPT's
      // createImageBitmap tests make one of every video they draw). Neither
      // is timed, as Resource Timing times HTTP(S) fetches alone.
      const local = /^data:/i.test(url)
        ? this._mediaDataResponse(url)
        : /^blob:/i.test(url)
          ? this._blobResponse(url)
          : undefined;
      if (local === null) {
        // told from a timer, as a refusal above is: this fetch is over by
        // the time it runs
        setTimeout(() => {
          if (!this._disposed) {
            this.entries?.call('__media', [id, load, 'failed']);
          }
        }, 0);
        return;
      }
      if (local) {
        response = local;
      } else {
        try {
          // a controlled client's request goes to its worker first, as a
          // page's `fetch` does (Fetch 4.3, "HTTP fetch"): its answer is
          // the media's, opaque or not, since only this host reads it
          const worker = await this._mediaFromWorker(
            url,
            destination,
            controller.signal,
          );
          // from its start, as a browser asks for a media resource, so the
          // server answers a range it can go on with (HTML 4.8.11.5)
          response =
            worker ??
            (await this._fetchSeam(
              {
                url,
                method: 'GET',
                headers: [
                  ['accept', '*/*'],
                  ['range', 'bytes=0-'],
                ],
                body: null,
                stream: true,
                // a media element's request is `no-cors`, with its cookies
                credentials: 'include',
                mode: 'no-cors',
                destination,
                nextHop,
              },
              controller.signal,
            ));
        } catch {
          timeIt(true);
          tell('failed');
          return;
        }
        clock.hops.push({
          url: response.url || url,
          sent: clock.start,
          answered: performance.now(),
          status: response.status,
          headers: response.headers,
        });
        timeEnd = timeIt;
      }
      if (controller.signal.aborted) {
        release(response);
        return;
      }
      if (response.status && (response.status < 200 || response.status > 299)) {
        release(response);
        timeIt();
        tell('failed');
        return;
      }
      const length = Number(
        response.headers.find(
          ([k]) => k.toLowerCase() === 'content-length',
        )?.[1],
      );
      const reader = new MediaReader(length > 0 ? length : null);
      let told = 0;
      /** What has arrived told, as far as it goes: true where it is all
       *  that is wanted. */
      const step = (complete: boolean): boolean => {
        const head = reader.read(complete);
        if (head === null) {
          tell('failed');
          return true;
        }
        if (head === 'more') return false;
        if (told < 1) {
          told = 1;
          tell(
            'info',
            String(head.duration),
            String(head.width),
            String(head.height),
          );
        }
        if (told < 2 && (reader.received > head.end || complete)) {
          told = 2;
          tell('data');
        }
        if (complete || reader.received >= head.end + MEDIA_ENOUGH) {
          tell('enough');
          return true;
        }
        return false;
      };
      const chunks = response.chunks ?? [
        response.bytes ?? Buffer.from(response.body ?? '', 'latin1'),
      ];
      // an HLS playlist, said by its type or its first line, is read whole
      // and as text (`readPlaylist`), and is no container
      let playlist: Uint8Array[] | null = HLS_TYPE.test(
        response.headers.find(
          ([k]) => k.toLowerCase() === 'content-type',
        )?.[1] ?? '',
      )
        ? []
        : null;
      let size = 0;
      try {
        for await (const chunk of chunks) {
          if (controller.signal.aborted) return;
          clock.bytes = (clock.bytes ?? 0) + chunk.length;
          if (!playlist && !reader.received && isPlaylist(chunk)) playlist = [];
          if (playlist) {
            playlist.push(chunk);
            size += chunk.length;
            if (size > MEDIA_MOST) {
              release(response);
              tell('failed');
              return;
            }
            continue;
          }
          reader.add(chunk);
          tell('progress', String(reader.received));
          if (step(false)) return;
        }
      } catch {
        tell('failed');
        return;
      }
      if (playlist) {
        await this._mediaPlaylist(
          joinBytes(playlist),
          response.url || url,
          controller.signal,
          tell,
        );
        return;
      }
      step(true);
    };
    void run().finally(() => {
      timeEnd?.();
      controller.abort();
      if (this._mediaFetches.get(el) === controller) {
        this._mediaFetches.delete(el);
      }
    });
  }

  /**
   * What an HLS playlist a media element's source is comes to, told as a
   * container's head is (`_mediaFetch`): a media playlist's length, or a
   * multivariant one's first variant's size and, read from that variant's
   * own playlist, its length — the variant a player starts with (RFC 8216,
   * 6.3.1, the first listed). Nothing past the playlists is read: the
   * segments are the player's.
   */
  private async _mediaPlaylist(
    bytes: Uint8Array,
    url: string,
    signal: AbortSignalLike,
    tell: (kind: string, ...args: string[]) => void,
  ): Promise<void> {
    const read = readPlaylist(new TextDecoder().decode(bytes));
    if (!read) {
      tell('failed');
      return;
    }
    let { duration } = read;
    let width = 0;
    let height = 0;
    let received = bytes.length;
    const first = read.variants[0];
    if (first) {
      ({ width, height } = first);
      let variant: Playlist | null = null;
      try {
        const response = await this._fetchSeam(
          {
            url: new URL(first.uri, url).href,
            method: 'GET',
            headers: [],
            body: null,
            credentials: 'include',
          },
          signal,
        );
        if (signal.aborted) return;
        if (
          !response.status ||
          (response.status >= 200 && response.status <= 299)
        ) {
          const text = response.bytes
            ? new TextDecoder().decode(response.bytes)
            : (response.body ?? '');
          received += text.length;
          variant = readPlaylist(text);
        }
      } catch {
        variant = null;
      }
      if (!variant || variant.variants.length) {
        tell('failed');
        return;
      }
      duration = variant.duration;
    }
    tell('progress', String(received));
    tell('info', String(duration), String(width), String(height));
    tell('data');
    tell('enough');
  }

  /**
   * A page's request through the browser's network, under the same-origin
   * policy and CORS (Fetch 4.1, "main fetch"). The page's own origin is
   * answered whole, and so is another that says the page may read it —
   * `Access-Control-Allow-Origin` — where a request that is not a simple
   * one has asked it first with a preflight. ekazinich.com's chat posts
   * JSON to api.ekazinich.com, which is such a request. A `no-cors`
   * request is sent and its answer is opaque; a `same-origin` one goes
   * nowhere else. What is refused is a `CorsError`, reported in the page
   * as a browser reports it.
   */
  private async _fetchFor(
    request: PageRequest,
    signal: AbortSignalLike,
    clock: ResourceClock | null = null,
  ): Promise<FetchResponse> {
    this._checkRequest(request);
    const preloaded = this._takePreload(request);
    if (preloaded) {
      try {
        const response = await preloaded;
        if (clock) clock.preloaded = true;
        return response;
      } catch {
        // a preload that came to nothing leaves the request its own fetch
      }
    }
    // a controlled client's request goes to its worker before CORS asks
    // anything of it (Fetch 4.3, "HTTP fetch")
    if (this.serviceClient?.controlled && /^https?:/i.test(request.url)) {
      const answered = await this.serviceClient.fetch(
        this._forWorker(request),
        signal,
      );
      if (answered) return this._fromWorker(answered, request);
    }
    const hops = this._hops(request);
    let step = hops.next();
    while (!step.done) {
      const sent = performance.now();
      const answered = await this._fetchSeam(step.value, signal);
      step = hops.next(this._stamped(clock, step.value, sent, answered));
    }
    return step.value;
  }

  /**
   * The response of a preload of the request's key the document made, which
   * it takes, once (HTML 4.6.7.12, "consume a preloaded resource"): a `GET`
   * of the same URL, destination, mode and credentials mode, with no
   * integrity of its own to hold the preload's to. Null for none.
   */
  private _takePreload(request: PageRequest): Promise<FetchResponse> | null {
    if (!this._preloads.size || request.method !== 'GET') return null;
    if (request.integrity || request.initiator === 'link') return null;
    const key = preloadKey(request);
    const made = this._preloads.get(key);
    if (!made) return null;
    this._preloads.delete(key);
    return made;
  }

  /** What no page's request may be, whichever way it is waited for. */
  private _checkRequest(request: PageRequest): void {
    try {
      new URL(request.url);
    } catch {
      throw new TypeError('Failed to fetch');
    }
    if (forbiddenMethod(request.method)) {
      throw new TypeError('Failed to fetch');
    }
  }

  /**
   * A page's request a hop at a time, as one body for both ways of waiting
   * for it: this yields each request the network has to make and is resumed
   * with what it answered. So a synchronous request (`_fetchNow`) is held to
   * every rule an asynchronous one (`_fetchFor`) is, at every hop, and the
   * two differ only in how they wait.
   */
  private *_hops(
    request: PageRequest,
  ): Generator<FetchRequest, FetchResponse, FetchResponse> {
    const page = this._origin();
    const urls: string[] = [];
    let hop: Hop = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: request.body,
      ...(request.bytes ? { bytes: request.bytes } : {}),
      ...(request.streamedBody ? { streamedBody: true } : {}),
    };
    let tainting: 'basic' | 'cors' | 'opaque' | null = null;
    // the request's referrer, which each hop works out again from what the
    // one before came to, and its policy, which a redirect may change
    // (Fetch 4.1, "main fetch", step 8; 4.4, "HTTP-redirect fetch")
    let referrer = this._referrerSource(request.referrerSource);
    let policy =
      referrerPolicyOf(request.referrerPolicy) || this.documentReferrerPolicy();
    this.cspScan();
    for (;;) {
      // sent securely where the document's policies upgrade its insecure
      // requests, at each hop (Fetch 4.1, "main fetch", step 4)
      if (this.csp.upgrades) hop = { ...hop, url: this.csp.upgrade(hop.url) };
      // an insecure URL a secure document may not ask for, at any hop
      // (Mixed Content, 4.3, "Should fetching request be blocked as mixed
      // content?": a page's `fetch` and `XMLHttpRequest` are blockable)
      if (this.prohibitsMixedContent() && insecureUrl(hop.url)) {
        throw new TypeError(
          `Mixed Content: The page at '${this.url}' was loaded over HTTPS, but requested an insecure resource '${hop.url}'. This request has been blocked; the content must be served over HTTPS.`,
        );
      }
      // held to the document's policies at each hop, and reported by the URL
      // it was first asked for (CSP 3, 4.1.2; Fetch 4.4, step 15)
      if (
        !this.csp.request(
          { url: request.url, destination: request.destination ?? '' },
          null,
          hop.url === request.url ? [] : [hop.url],
        )
      ) {
        throw new TypeError(
          `${hop.url} is refused by the document's Content Security Policy.`,
        );
      }
      const own = page !== 'null' && originOf(hop.url) === page;
      if (own && (tainting === null || tainting === 'basic')) {
        tainting = 'basic';
      } else if (request.mode === 'same-origin') {
        if (tainting) {
          throw new CorsError('The request was redirected to another origin.');
        }
        throw new TypeError(
          `Fetch API cannot load ${request.url}. Request mode is "same-origin" but the URL's origin is not same as the request origin ${page}.`,
        );
      } else if (request.mode === 'no-cors') {
        if (request.redirect !== 'follow') {
          throw new TypeError('Failed to fetch');
        }
        if (
          !tainting &&
          (!SIMPLE_METHODS.has(hop.method) ||
            !hop.headers.every(
              ([k, v]) =>
                request.uaHeaders?.includes(k) ||
                noCorsSafelisted(k, v) ||
                privilegedRange(k, v),
            ))
        ) {
          throw new TypeError(
            `'${hop.method}' or a header is not allowed in 'no-cors' mode.`,
          );
        }
        tainting = 'opaque';
      } else tainting = 'cors';
      // asked of this hop, in whoever's name is left to it: a sandbox has
      // none from the start, wherever its address is
      const opaqueOrigin =
        page === 'null' || redirectTainted([...urls, hop.url], page);
      const origin = opaqueOrigin ? 'null' : page;
      const sent =
        referrer === null ? null : determineReferrer(referrer, hop.url, policy);
      referrer = sent;
      if (tainting === 'cors') {
        const unsafe = unsafeRequestHeaders(
          hop.headers.filter(([k]) => !request.uaHeaders?.includes(k)),
        );
        if (
          !SIMPLE_METHODS.has(hop.method) ||
          unsafe.length ||
          request.preflight
        ) {
          yield* this._preflight(hop, request, unsafe, origin, sent);
        }
      }
      // whether it carries credentials: `same-origin`'s are a request's
      // while it has not left its origin (Fetch 4.5)
      // and none under `credentialless` where a `no-cors` request has left
      // the page's origin (Fetch, "Cross-Origin-Embedder-Policy allows
      // credentials")
      const embedderAllows =
        request.mode !== 'no-cors' ||
        this.embedderPolicy !== 'credentialless' ||
        (!opaqueOrigin && originOf(hop.url) === page);
      const include =
        embedderAllows &&
        (request.credentials === 'include' ||
          (request.credentials === 'same-origin' && tainting === 'basic'));
      // a Basic authentication the user agent keeps for where it goes, sent
      // from the start where the page set no `Authorization` and its URL
      // had no credentials (Fetch 4.5, "HTTP-network-or-cache fetch")
      const authored = hop.headers.some(
        ([name]) => name.toLowerCase() === 'authorization',
      );
      const entry =
        include && !authored && !request.userinfo
          ? authEntryFor(hop.url)
          : null;
      const asked: FetchRequest = {
        url: hop.url,
        method: hop.method,
        headers: entry
          ? [...hop.headers, ['authorization', entry]]
          : hop.headers,
        body: hop.body,
        ...(hop.bytes ? { bytes: hop.bytes } : {}),
        ...(request.stream ? { stream: true } : {}),
        ...(hop.streamedBody ? { streamedBody: true } : {}),
        // one that came back from another origin carries none
        credentials: include ? 'include' : 'omit',
        redirect: 'manual',
        ...(opaqueOrigin ? { opaqueOrigin: true } : {}),
        // what `Sec-Fetch-*` says, the site over every URL on its way
        mode: request.mode,
        ...(request.destination ? { destination: request.destination } : {}),
        ...(urls.length ? { through: [...urls] } : {}),
        ...(opaqueOrigin && page !== 'null' ? { origin: page } : {}),
        ...(request.cache && request.cache !== 'default'
          ? { cache: request.cache }
          : {}),
        referrer: sent,
        // and the policy it is under, which says what `Origin` it sends
        // outside CORS (Fetch 3.1)
        referrerPolicy: policy,
      };
      let response: FetchResponse = yield asked;
      // a 401 asks for the URL's credentials, which go again as an
      // `Authorization` once, and are kept for where it was asked (Fetch 4.5,
      // step 14, an authentication fetch): never to another origin a CORS
      // request reached, nor for a body with no source to send again
      if (
        response.status === 401 &&
        tainting !== 'cors' &&
        include &&
        !authored &&
        request.userinfo &&
        !hop.streamedBody &&
        headerOf(response.headers, 'www-authenticate') !== null
      ) {
        release(response);
        const authorization = basicAuthorization(request.userinfo);
        response = yield {
          ...asked,
          headers: [...hop.headers, ['authorization', authorization]],
        };
        if (response.status !== 401) {
          keepAuthEntry(hop.url, authorization);
        }
      }
      if (response.redirected && request.redirect === 'error') {
        release(response);
        throw new TypeError('Failed to fetch');
      }
      // a `no-cors` response another origin keeps from this one, at any
      // hop (Fetch 4.3, "HTTP fetch", step 4.2)
      if (
        request.mode === 'no-cors' &&
        corpBlocked(
          page,
          response.url || hop.url,
          response.headers,
          registrableSite,
          this.embedderPolicy,
          include,
        )
      ) {
        release(response);
        throw new TypeError('Failed to fetch: Cross-Origin-Resource-Policy.');
      }
      const location = redirectOf(response.status, response.headers);
      // one that asks to see a redirect, or to be refused one, is so whether
      // or not it says where it goes (Fetch 4.4, "HTTP fetch", step 8)
      const redirect =
        location !== null ||
        (request.redirect !== 'follow' && isRedirectStatus(response.status));
      if (!redirect) {
        const answer = {
          ...response,
          url: response.url || hop.url,
          redirected: urls.length > 0 || response.redirected,
        };
        // a response to a request with a `Range` says so (Fetch 4.6, the
        // range-requested flag), which the opaque one a worker holds keeps
        if (request.headers.some(([n]) => n.toLowerCase() === 'range')) {
          answer.rangeRequested = true;
        }
        if (tainting === 'opaque') return this._opaque(answer);
        // a network that followed the redirect itself: where it landed says
        // whether the page's own origin answered
        if (tainting === 'basic' && originOf(answer.url) === page) {
          return {
            ...answer,
            headers: readable(answer.headers),
            type: 'basic',
          };
        }
        if (tainting === 'basic' && request.mode === 'same-origin') {
          release(response);
          throw new CorsError('The request was redirected to another origin.');
        }
        return this._shared(answer, request, origin);
      }
      // a redirect is a response, and another origin's has to let the page
      // know of it (Fetch 4.3, "HTTP fetch")
      if (tainting === 'cors') {
        try {
          corsCheck(response.headers, request.credentials, origin);
        } catch (error) {
          release(response);
          throw error;
        }
      }
      release(response);
      if (request.redirect === 'error') throw new TypeError('Failed to fetch');
      // a redirect may say what the rest of the way is made under (Fetch
      // 4.4, "HTTP-redirect fetch", step 15)
      policy = referrerPolicyOfHeaders(response.headers) || policy;
      if (request.redirect === 'manual') {
        return this._opaqueRedirect(
          hop.url,
          headerOf(response.headers, 'location'),
          response.status,
        );
      }
      const next = nextHop(
        hop,
        location!,
        response.status,
        urls.length,
        // a URL with a name in it ends a CORS request's way where another
        // origin's (Fetch 4.4, "HTTP-redirect fetch", step 8), and no
        // other request's
        tainting === 'opaque' || request.mode !== 'cors'
          ? null
          : { origin: page, tainting: tainting === 'cors' },
      );
      urls.push(hop.url);
      hop = next;
    }
  }

  /**
   * A frame's document, which the worker whose scope holds its address hears
   * of before the network does, whatever controls this document. Its body is
   * read here, as the network's is for a frame.
   */
  private async _navigationFetch(
    request: FetchRequest,
    signal: AbortSignalLike,
    sandbox = 0,
    /** How many redirects a worker answered with brought it here. */
    hops = 0,
    /** What it is timed on, for the resource timing entry its container's
     *  document makes of it: each hop the network follows, stamped as it
     *  goes on to the next, and the last as it is answered. */
    clock: ResourceClock | null = null,
  ): Promise<FetchResponse> {
    const keeper = this._seams.serviceWorkers;
    // no origin of its own to be a client of any scope in
    if (!(sandbox & SB_ORIGIN) && keeper?.controls(request.url)) {
      // what crosses to the worker's thread is data: the hop a redirect
      // makes is asked of again as its answer comes back
      const { nextHop: _hop, ...data } = request;
      const answered = await keeper.navigation(
        {
          ...data,
          mode: 'navigate',
          destination: request.destination ?? 'iframe',
          credentials: 'include',
          // what the request was made with, under its policy (Fetch 4.1,
          // "main fetch", step 7, before a worker hears of it): the
          // document's whole address went to another origin's worker
          referrer:
            request.referrer === undefined
              ? this.url
              : (request.referrer ?? ''),
          clientId: this.serviceClient?.id,
        },
        signal,
      );
      if (answered) {
        // a redirect it answered with, an opaque one its own `fetch` saw
        // among them, is one the navigation follows from where that redirect
        // was (Fetch 4.4, a navigation's manual redirect), and asks again
        const opaque = answered.type === 'opaqueredirect';
        const status = opaque
          ? (answered.redirectStatus ?? 0)
          : answered.status;
        const location = opaque
          ? (answered.location ?? null)
          : redirectOf(answered.status, answered.headers);
        if (location !== null && isRedirectStatus(status)) {
          release(answered);
          const next = nextHop(
            {
              url: answered.url || request.url,
              method: request.method,
              headers: request.headers,
              body: request.body,
              ...(request.bytes ? { bytes: request.bytes } : {}),
            },
            location,
            status,
            hops,
            null,
          );
          // keeping the fragment it was asked for, where the redirect named
          // none (Fetch 4.4, "HTTP-redirect fetch", step 6)
          const hash = request.url.indexOf('#');
          if (hash >= 0 && !next.url.includes('#')) {
            next.url += request.url.slice(hash);
          }
          return this._navigationFetch(
            { ...request, ...next, ...rereferred(request, next.url) },
            signal,
            sandbox,
            hops + 1,
            clock,
          );
        }
        const bytes = await wholeBytes(answered);
        return {
          ...answered,
          url: answered.redirected ? answered.url : request.url,
          chunks: undefined,
          bytes,
          body: new TextDecoder().decode(bytes),
        };
      }
    }
    // a sandbox that saves no file cuts a response that would be one off as
    // its head arrives (HTML 7.4.2.3, "allowed to download"): read whole, the
    // server has sent it all, which is what a download is
    const cuts = !!(sandbox & SB_DOWNLOADS);
    const stop = new AbortController();
    // a hop the network follows is answered as it goes on to the next, with
    // nothing known of the redirect's own response, which no timing allow
    // check then passes but where it is the document's own origin
    let hop: ResourceHop | null = clock
      ? { url: request.url, sent: performance.now() }
      : null;
    if (hop) clock!.hops.push(hop);
    const then = request.nextHop;
    // a redirect the network follows is a navigation request of its own
    // (HTML 7.4.5, its redirect mode manual), which the worker whose scope
    // holds where it goes hears before the network does: the network's way
    // stops there, and the navigation goes on from it, as it does from a
    // redirect a worker answered with. A GET's alone, whose next hop is the
    // same request at another URL
    const intercepts =
      !(sandbox & SB_ORIGIN) &&
      !!keeper &&
      (request.method ?? 'GET').toUpperCase() === 'GET';
    const timed: FetchRequest =
      (clock && hop) || intercepts
        ? {
            ...request,
            nextHop: (to: string) => {
              const go = then ? then(to) : to;
              if (go !== null && intercepts && keeper!.controls(go)) {
                throw new WorkerHop(go);
              }
              if (!clock || !hop) return go;
              const now = performance.now();
              hop.answered = now;
              hop.headers = [];
              if (go !== null) {
                hop = { url: go, sent: now };
                clock.hops.push(hop);
              }
              return go;
            },
          }
        : request;
    let fetched: FetchResponse;
    try {
      fetched = await this._fetchSeam(
        cuts ? { ...timed, stream: true } : timed,
        cuts ? stop.signal : signal,
      );
    } catch (error) {
      if (!(error instanceof WorkerHop)) throw error;
      if (hops >= 20) throw new TypeError('Failed to fetch');
      if (hop) {
        hop.answered = performance.now();
        hop.headers = [];
      }
      // where it goes keeps the fragment it was asked for, where the
      // redirect named none (Fetch 4.4, "HTTP-redirect fetch", step 6)
      const hash = request.url.indexOf('#');
      const url =
        hash >= 0 && !error.url.includes('#')
          ? error.url + request.url.slice(hash)
          : error.url;
      const { nextHop: _hop, ...rest } = request;
      return this._navigationFetch(
        {
          ...rest,
          url,
          ...rereferred(request, url),
          ...(then ? { nextHop: then } : {}),
        },
        signal,
        sandbox,
        hops + 1,
        clock,
      );
    }
    if (hop) {
      hop.url = fetched.url || hop.url;
      hop.answered = performance.now();
      hop.status = fetched.status;
      hop.headers = fetched.headers;
    }
    if (cuts) {
      const disposition = headerOf(fetched.headers, 'content-disposition');
      if (/^\s*attachment/i.test(disposition ?? '')) {
        stop.abort();
        throw new DownloadRefused(request.url);
      }
      if (fetched.chunks) {
        const bytes = await wholeBytes(fetched);
        fetched = {
          ...fetched,
          chunks: undefined,
          bytes,
          body: new TextDecoder().decode(bytes),
        };
      }
    }
    // the document is at the fragment it was asked for, which a response's
    // address drops
    const hash = request.url.indexOf('#');
    return hash >= 0 && fetched.url && !fetched.url.includes('#')
      ? { ...fetched, url: fetched.url + request.url.slice(hash) }
      : fetched;
  }

  /** A request as a worker's `fetch` event reads it. */
  private _forWorker(request: PageRequest): HtmlServiceWorkerRequest {
    // the URL's credentials are the network's to send, and no worker's to
    // read
    const { userinfo: _userinfo, ...rest } = request;
    return {
      ...rest,
      referrer: this._referrerSource(request.referrerSource) ?? '',
      destination: request.destination ?? '',
    };
  }

  /**
   * What a worker answered with, held to what the request may take (Fetch
   * 4.3, "HTTP fetch", the checks on a service worker's response): an opaque
   * answer is no answer to a request that reads it, and a redirect's trail no
   * answer to one that does not follow.
   */
  private _fromWorker(
    response: FetchResponse,
    request: PageRequest,
  ): FetchResponse {
    const type = response.type ?? 'default';
    if (
      (type === 'opaque' && request.mode !== 'no-cors') ||
      // an opaque answer a ranged request had is no answer to a request with
      // no `Range` (Fetch 4.3, "HTTP fetch", step 5.5): a 206, or a 416
      (type === 'opaque' &&
        response.rangeRequested &&
        !request.headers.some(([n]) => n.toLowerCase() === 'range')) ||
      // a redirect is a request's to see only where it asked to see one
      (type === 'opaqueredirect' && request.redirect !== 'manual') ||
      (type === 'cors' && request.mode === 'same-origin') ||
      (response.redirected && request.redirect && request.redirect !== 'follow')
    ) {
      release(response);
      throw new TypeError('Failed to fetch');
    }
    if (type === 'opaque') return this._opaque(response);
    if (type === 'opaqueredirect') {
      release(response);
      return this._opaqueRedirect(
        response.url || request.url,
        response.location ?? null,
        response.redirectStatus ?? 0,
      );
    }
    return {
      ...response,
      url: response.url || request.url.split('#')[0],
      type:
        type !== 'default'
          ? type
          : originOf(request.url) === this._origin()
            ? 'basic'
            : 'cors',
    };
  }

  /** The responses a page has been told of as opaque, by the number it hands
   *  back to keep one or to answer with it. The oldest goes past
   *  `OPAQUE_HELD`: a page that fetches and drops holds no more than that. */
  private _opaques = new Map<number, FetchResponse>();
  private _opaqueSeq = 0;

  /** What a page sees of a `no-cors` response another origin answered:
   *  nothing, and a number, in a realm that can do something with it. */
  private _opaque(response: FetchResponse): FetchResponse {
    const hidden: FetchResponse = {
      url: '',
      status: 0,
      statusText: '',
      redirected: false,
      headers: [],
      body: '',
      type: 'opaque',
    };
    if (!this._secureContext()) {
      release(response);
      return hidden;
    }
    return { ...hidden, held: this._hold(response) };
  }

  /** What a page is told of a redirect it asked to see (Fetch 2.2.6, "an
   *  opaque-redirect filtered response"): that there was one, at the address
   *  it asked for, and a number that holds where it goes, which a worker that
   *  answers a navigation with it has the navigation follow. */
  private _opaqueRedirect(
    url: string,
    location: string | null,
    status: number,
  ): FetchResponse {
    const told: FetchResponse = {
      url: url.split('#')[0],
      status: 0,
      statusText: '',
      redirected: false,
      headers: [],
      body: '',
      type: 'opaqueredirect',
    };
    if (!this._secureContext()) return told;
    return {
      ...told,
      held: this._hold({ ...told, location, redirectStatus: status }),
    };
  }

  /** A response kept here by a number a realm holds, the oldest let go past
   *  `OPAQUE_HELD`. */
  private _hold(response: FetchResponse): number {
    const held = ++this._opaqueSeq;
    this._opaques.set(held, response);
    for (const [key, oldest] of this._opaques) {
      if (this._opaques.size <= OPAQUE_HELD) break;
      this._opaques.delete(key);
      release(oldest);
    }
    return held;
  }

  /** The head of what a number holds, as the host made it: `_held` is a
   *  field a page can write, so nothing that came with it is believed. */
  private _heldHead(held: number): typeof OPAQUE_HEAD & {
    location?: string | null;
    redirectStatus?: number;
    rangeRequested?: boolean;
  } {
    const kept = this._opaques.get(held);
    if (kept?.type !== 'opaqueredirect') {
      // a ranged answer says so, and nothing else of itself
      return kept?.rangeRequested
        ? { ...OPAQUE_HEAD, rangeRequested: true }
        : OPAQUE_HEAD;
    }
    return {
      ...OPAQUE_HEAD,
      type: 'opaqueredirect',
      url: kept.url,
      location: kept.location ?? null,
      redirectStatus: kept.redirectStatus ?? 0,
    };
  }

  /** An opaque response's bytes, read the first time they are asked for and
   *  kept for a clone's: null where it has gone. */
  private async _opaqueBytes(held: number): Promise<Uint8Array | null> {
    const response = this._opaques.get(held);
    if (!response) return null;
    if (response.chunks) {
      const pieces: Uint8Array[] = [];
      for await (const piece of response.chunks) pieces.push(piece);
      response.chunks = undefined;
      response.bytes = joinBytes(pieces);
    }
    return (
      response.bytes ?? new Uint8Array(Buffer.from(response.body, 'latin1'))
    );
  }

  /** What a service worker's realm said to its registry: a body held here
   *  goes as bytes, which no script has read. */
  private _serviceSaid(said: string): void {
    const scope = this.workerScope;
    if (!scope?.service) return;
    const m = JSON.parse(said) as {
      op: string;
      held?: number;
      f?: number;
      head?: { location?: unknown; redirectStatus?: unknown };
    };
    if (m.op !== 'respond' || m.held === undefined) {
      // where a redirect goes is the host's to say, never a realm's
      if (m.head && ('location' in m.head || 'redirectStatus' in m.head)) {
        delete m.head.location;
        delete m.head.redirectStatus;
        scope.service(JSON.stringify(m));
      } else scope.service(said);
      return;
    }
    const { held, ...rest } = m;
    const head = this._heldHead(held);
    void this._opaqueBytes(held).then((bytes) =>
      scope.service!(
        JSON.stringify({ ...rest, head }),
        bytes ?? new Uint8Array(0),
      ),
    );
  }

  /** The store a page's `caches` are kept in. */
  private _cacheStore(): HtmlCacheStore {
    return (
      this._storageOf().caches ?? (defaultStorage().caches as HtmlCacheStore)
    );
  }

  /** What a worker's `caches` ask, in this page's store. */
  /** What the Cache API holds for this origin, in bytes, for
   *  `navigator.storage.estimate()`: a worker's caches are its page's, a
   *  thread away, and count nothing here. */
  private _cacheUsage(): number {
    if (this._seams.caches || this.originless) return 0;
    const store = this._cacheStore();
    const origin = this._origin();
    let size = 0;
    for (const name of store.names(origin)) {
      for (const entry of store.entries(origin, name)) {
        size += store.body(origin, name, entry.id)?.length ?? 0;
      }
    }
    return size;
  }

  askCaches(origin: string, ask: HtmlCacheAsk): HtmlCacheAnswer {
    return askCaches(this._cacheStore(), origin, ask);
  }

  /** The bodies a page's `put` and `addAll` handed over, by the number the
   *  realm gave each, until the batch that keeps them reads them. A batch
   *  names its bodies rather than carrying them: in one message, an `addAll`
   *  had every body in the realm's heap as base64 at once, and the JSON of
   *  all of it again, and vscode.dev's worker, caching its whole workbench of
   *  some 250 MB, died of its heap limit there. A number names only what this
   *  realm handed over itself, so one a page wrote reads nothing of anyone
   *  else's. */
  private _cacheBodies = new Map<number, Uint8Array>();

  /** A page's `caches`: bytes made of what crossed, the store asked, and what
   *  it answers told back through `__cache`. An opaque response's body stays
   *  here, as it did on the way in. */
  private _cacheOp(n: number, json: string): void {
    const run = async (): Promise<unknown> => {
      if (this._origin() === 'null') return { error: 'SecurityError' };
      const origin = this.storageKey();
      const ask = JSON.parse(json) as HtmlCacheAsk;
      if (ask.op === 'batch') {
        const steps = ask.operations as unknown as {
          bytes: Uint8Array;
          body?: number;
          held?: number;
          response?: unknown;
        }[];
        // each body the batch names is the batch's from here, whatever comes
        // of it, so none is read twice and none outlives it: all of them are
        // taken before anything is awaited
        let gone = false;
        for (const step of steps) {
          if (typeof step.body !== 'number') continue;
          const bytes = this._cacheBodies.get(step.body);
          this._cacheBodies.delete(step.body);
          delete step.body;
          if (bytes) step.bytes = bytes;
          else gone = true;
        }
        if (gone) return { error: 'TypeError', message: 'A body is gone.' };
        for (const step of steps) {
          if ('held' in step && step.held !== undefined) {
            // what the number holds stays opaque whatever came with it:
            // `_held` is a field a page can write, and a body it put under
            // its own URL and a type of its own it could read back
            step.response = this._heldHead(step.held);
            step.bytes =
              (await this._opaqueBytes(step.held)) ?? new Uint8Array(0);
            delete step.held;
          }
        }
      }
      const answer = this._seams.caches
        ? await this._seams.caches(origin, ask)
        : this.askCaches(origin, ask);
      if (!answer.responses) return answer;
      return {
        ...answer,
        responses: answer.responses.map(({ bytes, ...head }) => {
          if (head.type !== 'opaque' && head.type !== 'opaqueredirect') {
            return { ...head, base64: base64Of(bytes) };
          }
          // and where a redirect goes stays here
          const { location, redirectStatus, ...told } = head as typeof head & {
            location?: string | null;
            redirectStatus?: number;
          };
          const redirect = head.type === 'opaqueredirect';
          const ranged = !redirect && head.rangeRequested === true;
          const held = this._hold({
            url: redirect ? head.url : '',
            status: 0,
            // a ranged answer keeps what makes it one (`_heldHead`)
            ...(ranged ? { rangeRequested: true } : {}),
            statusText: '',
            redirected: false,
            headers: [],
            body: '',
            bytes,
            ...(redirect
              ? {
                  type: 'opaqueredirect' as const,
                  location: location ?? null,
                  redirectStatus: redirectStatus ?? 0,
                }
              : {}),
          });
          const { rangeRequested: _ranged, ...said } = told;
          return { ...said, held };
        }),
      };
    };
    const told = (answer: unknown): void => {
      if (!this._disposed) {
        this.entries?.call('__cache', [n, JSON.stringify(answer)]);
      }
    };
    run().then(told, (error: unknown) =>
      told({ error: 'UnknownError', message: String(error) }),
    );
  }

  /** Another origin's answer, where it lets the page read it (Fetch 4.10,
   *  "CORS check"): with only the headers it lets the page read. */
  private _shared(
    response: FetchResponse,
    request: PageRequest,
    origin: string,
  ): FetchResponse {
    try {
      corsCheck(response.headers, request.credentials, origin);
    } catch (error) {
      release(response);
      throw error;
    }
    const include = request.credentials === 'include';
    // a list one element of which is no token exposes nothing (Fetch 4.1,
    // "main fetch": "extract header list values" fails)
    const exposed =
      tokenListOf(
        headerOf(response.headers, 'access-control-expose-headers'),
      ) ?? new Set<string>();
    const all = exposed.has('*') && !include;
    return {
      ...response,
      headers: readable(response.headers).filter(
        ([k]) =>
          all ||
          SAFELISTED_RESPONSE.has(k.toLowerCase()) ||
          exposed.has(k.toLowerCase()),
      ),
      type: 'cors',
    };
  }

  /** Ask another origin whether a request that is not a simple one may be
   *  made (Fetch 4.9, "CORS-preflight fetch"), unless it said so lately. */
  private *_preflight(
    hop: Hop,
    request: PageRequest,
    unsafe: string[],
    origin: string,
    referrer: string | null,
  ): Generator<FetchRequest, void, FetchResponse> {
    const include = request.credentials === 'include';
    const key = `${origin}\u0000${hop.url}\u0000${include}`;
    const kept = this._preflights.get(key);
    const allows = (entry: PreflightEntry): string | null => {
      if (
        !SIMPLE_METHODS.has(hop.method) &&
        !entry.methods.has(hop.method) &&
        !(entry.anyMethod && !include)
      ) {
        return `Method ${hop.method} is not allowed by Access-Control-Allow-Methods in preflight response.`;
      }
      for (const name of unsafe) {
        if (entry.headers.has(name)) continue;
        if (entry.anyHeader && !include && name !== 'authorization') continue;
        return `Request header field ${name} is not allowed by Access-Control-Allow-Headers in preflight response.`;
      }
      return null;
    };
    if (kept && kept.until > Date.now() && allows(kept) === null) return;
    const headers: [string, string][] = [
      ['access-control-request-method', hop.method],
    ];
    if (unsafe.length) {
      headers.push(['access-control-request-headers', unsafe.join(',')]);
    }
    // a preflight carries no cookies (Fetch 4.9)
    const response: FetchResponse = yield {
      url: hop.url,
      method: 'OPTIONS',
      headers,
      body: null,
      credentials: 'omit',
      redirect: 'manual',
      ...(origin === 'null' ? { opaqueOrigin: true } : {}),
      // a request of its own, which says what it is for (Fetch 4.9), and
      // from where, as the request it asks for does
      mode: 'cors',
      ...(request.destination ? { destination: request.destination } : {}),
      referrer,
      // its body is nobody's: only its head is read, and one that never
      // ends holds nothing up (WPT's cors-preflight-unterminated-body)
      stream: true,
    };
    release(response);
    const failed = (why: string) =>
      new CorsError(
        `Response to preflight request doesn't pass access control check: ${why}`,
      );
    if (response.redirected)
      throw failed('Redirect is not allowed for a preflight request.');
    try {
      corsCheck(response.headers, request.credentials, origin);
    } catch (error) {
      throw failed((error as Error).message);
    }
    if (response.status < 200 || response.status > 299) {
      throw failed('It does not have HTTP ok status.');
    }
    const methods = tokenListOf(
      headerOf(response.headers, 'access-control-allow-methods'),
      false,
    );
    const allowed = tokenListOf(
      headerOf(response.headers, 'access-control-allow-headers'),
    );
    if (!methods || !allowed) {
      throw failed('Its allowed methods or headers are no list of tokens.');
    }
    // what it says, or 5 where it says nothing a number is read from — a
    // blank value too, which `Number` reads as 0 (Fetch 4.9, "CORS-
    // preflight fetch", step 7.8; WPT's cors/preflight-cache)
    const said = headerOf(response.headers, 'access-control-max-age')?.trim();
    const age = said ? Number(said) : 5;
    const entry: PreflightEntry = {
      until:
        Date.now() +
        Math.min(Number.isFinite(age) ? Math.max(0, age) : 5, 7200) * 1000,
      methods,
      headers: allowed,
      anyMethod: methods.has('*'),
      anyHeader: allowed.has('*'),
    };
    const refused = allows(entry);
    if (refused) throw new CorsError(refused);
    this._preflights.set(key, entry);
  }

  /** `compareDocumentPosition` (DOM 4.4), by the two nodes' paths. */
  private _position(a: AnyNode, b: AnyNode): number {
    if (a === b) return 0;
    const path = (n: AnyNode): AnyNode[] => {
      const out: AnyNode[] = [];
      for (let at: AnyNode | null = n; at; at = at.parent) out.unshift(at);
      return out;
    };
    const pa = path(a);
    const pb = path(b);
    // in two trees: an order of the trees' own, the same whichever is
    // asked of the other (DOM 4.4, step 6)
    if (pa[0] !== pb[0]) {
      return 1 | 32 | (this.idOf(pa[0]) < this.idOf(pb[0]) ? 4 : 2);
    }
    let i = 0;
    while (i < pa.length && i < pb.length && pa[i] === pb[i]) i += 1;
    if (i === pa.length) return 16 | 4; // b is inside a
    if (i === pb.length) return 8 | 2; // a is inside b
    const parent = pa[i - 1] as ParentNode;
    return parent.children.indexOf(pb[i] as ChildNode) >
      parent.children.indexOf(pa[i] as ChildNode)
      ? 4
      : 2;
  }
}

/** A URL's parts, as JSON, or '' where it is none. */
/** What `found` and `inTrees` hold, in shadow-including tree order over
 *  `nodes` (DOM 4.2.3, "insert", step 11): a host's shadow tree before
 *  its light children. */
function inTreeOrder(
  found: readonly Element[],
  inTrees: readonly Element[],
  nodes: readonly AnyNode[],
): Element[] {
  const wanted = new Set<Element>([...found, ...inTrees]);
  const out: Element[] = [];
  const visit = (list: readonly AnyNode[]): void => {
    for (const node of list) {
      if (!(node instanceof Element)) continue;
      if (wanted.has(node)) out.push(node);
      const root = shadowRootOf(node);
      if (root) visit(root.children);
      visit(node.children);
    }
  };
  visit(nodes);
  return out;
}

function urlJson(href: string, base: string): string {
  try {
    const u = base ? new URL(href, base) : new URL(href);
    return JSON.stringify({
      href: u.href,
      protocol: u.protocol,
      host: u.host,
      hostname: u.hostname,
      port: u.port,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      origin: u.origin,
      username: u.username,
      password: u.password,
    });
  } catch {
    return '';
  }
}

/** A frame's document a script opened, and the parser that reads what is
 *  written to it (`DomHost._frameWrite`). */
interface FrameParser {
  source: HtmlSource;
  /** All that was written, which the source is set to. */
  text: string;
  /** Its scripts that are running, the innermost last. */
  running: Element[];
  /** Whether it waits for a script's source. */
  waiting: boolean;
  /** Whether `_frameDrive` is under way, which a write inside it leaves. */
  driving: boolean;
}

/** Whether an element is in a link: an `<a>` or an `<area>` with an
 *  address, HTML's or SVG's, around it. */
function insideLink(el: Element): boolean {
  for (let at: AnyNode | null = el; at; at = (at.parent as AnyNode) ?? null) {
    const node = at as Element;
    if (!node.attribs) continue;
    const tag = tagOf(node);
    if (
      (tag === 'a' || tag === 'area') &&
      ('href' in node.attribs || 'xlink:href' in node.attribs)
    ) {
      return true;
    }
  }
  return false;
}

/** Whether a `<filter>`'s primitives name `currentColor` in a colour they
 *  draw with, as an attribute or in their `style`. */
function drawsInCurrentColor(filter: Element): boolean {
  const stack: AnyNode[] = [...(filter.children as AnyNode[])];
  while (stack.length) {
    const node = stack.pop() as Element;
    if (!node.attribs) continue;
    for (const name of ['flood-color', 'lighting-color', 'style']) {
      if (/currentcolor/i.test(node.attribs[name] ?? '')) return true;
    }
    stack.push(...(node.children as AnyNode[]));
  }
  return false;
}

/** A reporting endpoint as a response's header named it, resolved against
 *  that response's URL (Reporting 3.2): written relative, as WPT writes
 *  every one, it was sent to a path and went nowhere. */
function endpointUrl(
  endpoint: string | undefined,
  base: string,
): string | null {
  if (!endpoint) return null;
  try {
    return new URL(endpoint, base).href;
  } catch {
    return null;
  }
}

/** Whether an `<object>` shows a response of a type as a document or a
 *  picture of its own: HTML, XML, text, an image, a media file, and the
 *  types a browser shows as text. Any other is a plugin's, which nothing
 *  here is, and the element shows its fallback. */
function objectShowsType(type: string): boolean {
  return (
    type === 'text/html' ||
    isXmlType(type) ||
    type.startsWith('text/') ||
    type.startsWith('image/') ||
    MEDIA_DOCUMENT.test(type) ||
    /^application\/(?:json|javascript|ecmascript|x-javascript)$/.test(type)
  );
}

/** Whether an address parses as a URL on its own: the host hands one that
 *  does not on as written. */
function parsesAsUrl(src: string): boolean {
  try {
    new URL(src);
    return true;
  } catch {
    return false;
  }
}
