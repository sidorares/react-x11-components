// Permissions Policy: what a frame's `allow` and a response's
// `Permissions-Policy` let a document use, worked out on the host up
// through every frame to the top (`src/html/permissions-policy.ts`, and
// `_featureAllowed` in `src/html/scripts/host.ts`). Each check keeps a
// page from something, so each test is a frame asking for what it was
// refused beside one asking for what it was given.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import {
  allowlistMatches,
  containerPolicy,
  defaultAllowlist,
  parseAllowAttribute,
  parsePermissionsPolicy,
} from '../../src/html/permissions-policy.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const APP = 'https://app.test';
const OTHER = 'https://other.test';

nodeTest(
  'an allow attribute is read feature by feature, its first entry each',
  () => {
    const policy = parseAllowAttribute(
      "fullscreen; camera 'none'; geolocation 'self' https://x.test/a; " +
        "camera *; nonsense *; microphone 'SRC' bad:url%; midi *",
      APP,
      OTHER,
    );
    assert.deepEqual(policy.get('fullscreen'), {
      all: false,
      self: null,
      src: OTHER,
      origins: [],
    });
    // `'none'` holds no origin, and the second `camera` is passed over
    assert.deepEqual(policy.get('camera'), {
      all: false,
      self: null,
      src: null,
      origins: [],
    });
    assert.deepEqual(policy.get('geolocation'), {
      all: false,
      self: APP,
      src: null,
      origins: ['https://x.test'],
    });
    assert.equal(policy.get('microphone')?.src, OTHER);
    assert.equal(policy.get('midi')?.all, true);
    assert.equal(policy.has('nonsense'), false);
  },
);

nodeTest(
  'an allowlist holds what it names, and an opaque origin only where it is *',
  () => {
    const policy = parseAllowAttribute(
      "fullscreen *; camera 'none'; geolocation 'self' 'src'",
      APP,
      OTHER,
    );
    const fullscreen = policy.get('fullscreen')!;
    const camera = policy.get('camera')!;
    const geolocation = policy.get('geolocation')!;
    assert.equal(allowlistMatches(fullscreen, 'null'), true);
    assert.equal(allowlistMatches(camera, APP), false);
    assert.equal(allowlistMatches(geolocation, APP), true);
    assert.equal(allowlistMatches(geolocation, OTHER), true);
    assert.equal(allowlistMatches(geolocation, 'https://third.test'), false);
    // `'src'` of a sandboxed frame is an opaque origin, which holds no
    // document, an opaque one among them
    const sandboxed = parseAllowAttribute('fullscreen', APP, 'null').get(
      'fullscreen',
    )!;
    assert.equal(allowlistMatches(sandboxed, 'null'), false);
  },
);

nodeTest(
  'allowfullscreen is fullscreen for every origin, where allow names no fullscreen, and no container but an iframe has one',
  () => {
    const frame = {
      iframe: true,
      allow: '',
      allowfullscreen: true,
      declared: OTHER,
    };
    assert.equal(containerPolicy(frame, APP).get('fullscreen')?.all, true);
    const named = containerPolicy(
      { ...frame, allow: "fullscreen 'none'" },
      APP,
    );
    assert.equal(named.get('fullscreen')?.all, false);
    assert.equal(containerPolicy({ ...frame, iframe: false }, APP).size, 0);
  },
);

nodeTest(
  'a Permissions-Policy header is a dictionary of allowlists, and what does not parse declares nothing',
  () => {
    const policy = parsePermissionsPolicy(
      [
        ['Permissions-Policy', 'fullscreen=self, camera=()'],
        [
          'permissions-policy',
          'geolocation=(self "https://x.test" "https://*.y.test"), midi=*, nonsense=*',
        ],
      ],
      APP,
    );
    const fullscreen = policy.get('fullscreen')!;
    assert.equal(allowlistMatches(fullscreen, APP, true), true);
    assert.equal(allowlistMatches(fullscreen, OTHER), false);
    assert.equal(allowlistMatches(policy.get('camera')!, APP, true), false);
    const geolocation = policy.get('geolocation')!;
    assert.equal(allowlistMatches(geolocation, 'https://x.test'), true);
    assert.equal(allowlistMatches(geolocation, 'https://a.y.test'), true);
    assert.equal(allowlistMatches(geolocation, 'https://y.test'), false);
    assert.equal(allowlistMatches(policy.get('midi')!, OTHER), true);
    assert.equal(policy.has('nonsense'), false);
    assert.equal(
      parsePermissionsPolicy([['permissions-policy', 'fullscreen=(']], APP)
        .size,
      0,
    );
    // a document's own `self` is its own origin, opaque or not
    const opaque = parsePermissionsPolicy(
      [['permissions-policy', 'fullscreen=self']],
      'null',
    ).get('fullscreen')!;
    assert.equal(allowlistMatches(opaque, 'null', true), true);
    assert.equal(allowlistMatches(opaque, 'null'), false);
  },
);

nodeTest(
  'a feature is everywhere by default, or the origin it is asked in',
  () => {
    assert.equal(defaultAllowlist('sync-xhr'), '*');
    assert.equal(defaultAllowlist('fullscreen'), 'self');
    assert.equal(defaultAllowlist('nonsense'), null);
  },
);

const HTML: [string, string][] = [['content-type', 'text/html']];

interface Page {
  body: string;
  headers?: [string, string][];
}

/** A page of `APP` with `body` in it, on a network that answers `pages`,
 *  and what its scripts logged. */
async function scene(
  body: string,
  pages: Record<string, Page | string> = {},
  extra: Partial<HtmlScripts> = {},
): Promise<string[]> {
  const logs: string[] = [];
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    const url = request.url.split('#')[0]!;
    const found = pages[url];
    const page = typeof found === 'string' ? { body: found } : found;
    return {
      url,
      status: page ? 200 : 404,
      statusText: '',
      redirected: false,
      headers: [...HTML, ...(page?.headers ?? [])],
      body: page?.body ?? 'missing',
    };
  };
  const scripts: HtmlScripts = {
    log: (_level, text) => void logs.push(text),
    fetch,
    ...extra,
  };
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body style="margin:0">${body}</body></html>`,
      partial: false,
      baseUrl: `${APP}/`,
      scripts,
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 480, height: 320, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return logs;
}

/** What `name` said once it said it. */
async function said(logs: string[], name: string, ms = 4000): Promise<string> {
  const prefix = `${name}: `;
  const end = Date.now() + ms;
  for (;;) {
    const line = logs.find((l) => l.startsWith(prefix));
    if (line) return line.slice(prefix.length);
    assert.ok(Date.now() < end, `no "${name}", in:\n${logs.join('\n')}`);
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
}

/** A page that tells the top whether it may go fullscreen, as `name`. */
const reports = (name: string, more = ''): string =>
  `<script>top.postMessage(${JSON.stringify(name)} + ': ' + document.fullscreenEnabled, '*');<\/script>${more}`;

/** The top's listener, which logs what its frames tell it. */
const LISTENS = `<script>addEventListener('message', (e) => console.log(e.data));<\/script>`;

test("a frame of the page's own origin is refused what its allow says 'none' of, and one that says nothing has it", async () => {
  const logs = await scene(
    `${LISTENS}<script>console.log('top: ' + document.fullscreenEnabled);<\/script>
    <iframe allow="fullscreen 'none'" src="${APP}/refused"></iframe>
    <iframe src="${APP}/plain"></iframe>
    <iframe allow="fullscreen 'none'" srcdoc="${reports('srcdoc').replaceAll('"', '&quot;')}"></iframe>`,
    {
      [`${APP}/refused`]: reports('refused'),
      [`${APP}/plain`]: reports('plain'),
    },
  );
  assert.equal(await said(logs, 'top'), 'true');
  assert.equal(await said(logs, 'refused'), 'false');
  assert.equal(await said(logs, 'srcdoc'), 'false');
  assert.equal(await said(logs, 'plain'), 'true');
});

test("another origin's frame has a feature its allow names only for the origins its allowlist holds", async () => {
  const logs = await scene(
    `${LISTENS}
    <iframe allow="fullscreen 'none'" src="${OTHER}/none"></iframe>
    <iframe allow="fullscreen ${APP}" src="${OTHER}/elsewhere"></iframe>
    <iframe src="${OTHER}/silent"></iframe>
    <iframe allow="fullscreen" src="${OTHER}/src"></iframe>`,
    {
      [`${OTHER}/none`]: reports('none'),
      [`${OTHER}/elsewhere`]: reports('elsewhere'),
      [`${OTHER}/silent`]: reports('silent'),
      [`${OTHER}/src`]: reports('src'),
    },
  );
  assert.equal(await said(logs, 'none'), 'false');
  assert.equal(await said(logs, 'elsewhere'), 'false');
  assert.equal(await said(logs, 'silent'), 'false');
  assert.equal(await said(logs, 'src'), 'true');
});

test("a frame of the page's origin in another origin's frame has only what that frame hands on", async () => {
  // the page's origin is not enough: the frame around it decides, and one
  // that was given nothing has nothing to give
  const logs = await scene(
    `${LISTENS}
    <iframe src="${OTHER}/refusing"></iframe>
    <iframe allow="fullscreen *" src="${OTHER}/handing"></iframe>`,
    {
      [`${OTHER}/refusing`]: reports(
        'refusing',
        `<iframe allow="fullscreen *" src="${APP}/in-refusing"></iframe>`,
      ),
      [`${OTHER}/handing`]: reports(
        'handing',
        `<iframe allow="fullscreen" src="${APP}/in-handing"></iframe>`,
      ),
      [`${APP}/in-refusing`]: reports('in-refusing'),
      [`${APP}/in-handing`]: reports('in-handing'),
    },
  );
  assert.equal(await said(logs, 'refusing'), 'false');
  assert.equal(await said(logs, 'in-refusing'), 'false');
  assert.equal(await said(logs, 'handing'), 'true');
  assert.equal(await said(logs, 'in-handing'), 'true');
});

test('a feature handed to a frame reaches the frames of its own origin in it by default, and no other', async () => {
  // Permissions Policy 9.7's default allowlist is `'self'` of the document
  // around the frame: a frame given `fullscreen` hands it to the frames of
  // its own origin it holds, and keeps it from the rest
  const logs = await scene(
    `${LISTENS}
    <iframe allow="fullscreen" src="${OTHER}/given"></iframe>
    <iframe src="${OTHER}/not-given"></iframe>`,
    {
      [`${OTHER}/given`]: reports(
        'given',
        `<iframe src="${OTHER}/given-own"></iframe><iframe src="${APP}/given-top"></iframe>`,
      ),
      [`${OTHER}/not-given`]: reports(
        'not-given',
        `<iframe src="${OTHER}/not-given-own"></iframe>`,
      ),
      [`${OTHER}/given-own`]: reports('given-own'),
      [`${APP}/given-top`]: reports('given-top'),
      [`${OTHER}/not-given-own`]: reports('not-given-own'),
    },
  );
  assert.equal(await said(logs, 'given'), 'true');
  assert.equal(await said(logs, 'given-own'), 'true');
  assert.equal(await said(logs, 'given-top'), 'false');
  assert.equal(await said(logs, 'not-given'), 'false');
  assert.equal(await said(logs, 'not-given-own'), 'false');
});

test("a page's Permissions-Policy holds its own document and what it can delegate", async () => {
  const logs = await scene(
    `${LISTENS}<script>console.log('top: ' + document.fullscreenEnabled);<\/script>
    <iframe allow="fullscreen" src="${OTHER}/delegated"></iframe>
    <iframe src="${APP}/own"></iframe>
    <iframe src="${APP}/declares"></iframe>`,
    {
      [`${OTHER}/delegated`]: reports('delegated'),
      [`${APP}/own`]: reports('own'),
      [`${APP}/declares`]: {
        body: reports('declares'),
        headers: [['permissions-policy', 'fullscreen=()']],
      },
    },
    { headers: [['permissions-policy', 'fullscreen=self']] },
  );
  assert.equal(await said(logs, 'top'), 'true');
  // `self` holds the page's origin and no other, `allow` or not
  assert.equal(await said(logs, 'delegated'), 'false');
  assert.equal(await said(logs, 'own'), 'true');
  // and a frame's own response takes a feature from itself
  assert.equal(await said(logs, 'declares'), 'false');
});

test('a page that refuses itself a feature in its Permissions-Policy has it nowhere', async () => {
  const logs = await scene(
    `${LISTENS}<script>console.log('top: ' + document.fullscreenEnabled);<\/script>
    <iframe allow="fullscreen *" src="${APP}/under"></iframe>`,
    { [`${APP}/under`]: reports('under') },
    { headers: [['permissions-policy', 'fullscreen=()']] },
  );
  assert.equal(await said(logs, 'top'), 'false');
  assert.equal(await said(logs, 'under'), 'false');
});

test("'src' of a data: URL is the document it brings, and no other of an opaque origin", async () => {
  // WPT's iframe-allow
  const data = (body: string) =>
    `data:text/html;base64,${Buffer.from(body).toString('base64')}`;
  const moves = `<script>location = ${JSON.stringify(data(reports('moved')))};</script>`;
  const logs = await scene(
    `${LISTENS}
    <iframe allow="fullscreen" src="${data(reports('named'))}"></iframe>
    <iframe src="${data(reports('silent'))}"></iframe>
    <iframe allow="fullscreen 'self'" src="${data(reports('self'))}"></iframe>
    <iframe allow="fullscreen" sandbox="allow-scripts" src="${data(reports('sandboxed'))}"></iframe>
    <iframe allow="fullscreen" src="${data(moves)}"></iframe>`,
  );
  assert.equal(await said(logs, 'named'), 'true');
  assert.equal(await said(logs, 'silent'), 'false');
  assert.equal(await said(logs, 'self'), 'false');
  assert.equal(await said(logs, 'sandboxed'), 'false');
  assert.equal(await said(logs, 'moved'), 'false');
});

test("what a frame's allow says after its navigation began changes nothing of the document it brought", async () => {
  const logs = await scene(
    `${LISTENS}
    <script>
      const refused = document.createElement('iframe');
      refused.allow = "fullscreen 'none'";
      document.body.append(refused);
      refused.src = '${APP}/refused';
      refused.allow = 'fullscreen *';
      const allowed = document.createElement('iframe');
      document.body.append(allowed);
      allowed.src = '${APP}/allowed';
      allowed.allow = "fullscreen 'none'";
    <\/script>`,
    {
      [`${APP}/refused`]: reports('refused'),
      [`${APP}/allowed`]: reports('allowed'),
    },
  );
  assert.equal(await said(logs, 'refused'), 'false');
  assert.equal(await said(logs, 'allowed'), 'true');
});

test("a permission the user granted is no frame's whose allow takes the feature from it, of the page's origin or not", async () => {
  // the feature's policy decides before the permission does (Permissions
  // 2.6, "the permission state"): granted to the origin, and still denied
  // to the frame its embedder refused it
  const ask = (name: string): string =>
    `<script>navigator.permissions.query({ name: 'geolocation' }).then((s) => top.postMessage(${JSON.stringify(name)} + ': ' + s.state, '*'));<\/script>`;
  const logs = await scene(
    `${LISTENS}
    <iframe allow="geolocation 'none'" src="${APP}/refused"></iframe>
    <iframe src="${APP}/plain"></iframe>
    <iframe allow="geolocation 'none'" src="${OTHER}/refused-other"></iframe>
    <iframe allow="geolocation" src="${OTHER}/given-other"></iframe>`,
    {
      [`${APP}/refused`]: ask('refused'),
      [`${APP}/plain`]: ask('plain'),
      [`${OTHER}/refused-other`]: ask('refused-other'),
      [`${OTHER}/given-other`]: ask('given-other'),
    },
    {
      permissions: {
        state: () => 'granted',
        request: () => Promise.resolve('granted'),
        watch: () => () => {},
      },
    },
  );
  assert.equal(await said(logs, 'refused'), 'denied');
  assert.equal(await said(logs, 'plain'), 'granted');
  assert.equal(await said(logs, 'refused-other'), 'denied');
  assert.equal(await said(logs, 'given-other'), 'granted');
});
