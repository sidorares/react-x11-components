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
  allowlistText,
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
        "camera *; nonsense *; microphone 'SRC' bad:url% https://*.x.test; midi *",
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

nodeTest('a header names a scheme, a host or a port by a wildcard', () => {
  const list = (value: string) =>
    parsePermissionsPolicy(
      [['permissions-policy', `fullscreen=(${value})`]],
      APP,
    ).get('fullscreen')!;
  for (const [expression, holds, holdsNot] of [
    ['https:', 'https://a.test:81', 'http://a.test'],
    ['https://*:8443', 'https://a.test:8443', 'https://a.test'],
    ['https://a.test:*', 'https://a.test:81', 'https://b.test'],
    ['https://*.a.test', 'https://b.a.test', 'https://a.test'],
  ] as const) {
    const of = list(`"${expression}"`);
    assert.deepEqual(allowlistText(of), [expression]);
    assert.equal(allowlistMatches(of, holds), true, expression);
    assert.equal(allowlistMatches(of, holdsNot), false, expression);
  }
  for (const wrong of [
    '*://a.test',
    'https://*.*.a.test',
    'https://a.*.test',
    'https://*a.test',
  ]) {
    assert.deepEqual(allowlistText(list(`"${wrong}" self`)), [APP], wrong);
  }
});

test("a page reads its document's policy and a frame's, as the frame's attributes stand", async () => {
  const logs = await scene(
    `<iframe id="f"></iframe><script>
      const own = document.permissionsPolicy;
      const say = (name, value) => console.log(name + ': ' + JSON.stringify(value));
      say('same', own === document.permissionsPolicy);
      say('features', [own.features().includes('payment'), own.features().includes('browsing-topics')]);
      say('list', own.getAllowlistForFeature('fullscreen'));
      say('none', own.getAllowlistForFeature('camera'));
      say('default', [own.getAllowlistForFeature('usb'), own.getAllowlistForFeature('gamepad')]);
      say('allowed', [own.allowedFeatures().includes('fullscreen'), own.allowedFeatures().includes('camera')]);
      say('origins', ['${APP}', '${OTHER}', 'https://third.test', 'no url'].map((o) => own.allowsFeature('fullscreen', o)));
      say('unknown', own.allowsFeature('nonsense'));
      const f = document.getElementById('f');
      const policy = f.permissionsPolicy;
      const has = () => policy.allowedFeatures().includes('fullscreen');
      const seen = [has()];
      f.src = '${OTHER}/';
      seen.push(has());
      f.allow = 'fullscreen';
      seen.push(has());
      f.src = 'https://third.test/';
      seen.push(has());
      f.allow = 'camera *';
      seen.push(policy.allowsFeature('camera'));
      say('frame', seen);
      const thrown = (fn) => { try { fn(); return 'none'; } catch (e) { return e.name; } };
      say('made', [thrown(() => new PermissionsPolicy()), thrown(() => Document.prototype.permissionsPolicy), thrown(() => Object.getOwnPropertyDescriptor(Document.prototype, 'permissionsPolicy').get.call(f))]);
    <\/script>`,
    {},
    {
      headers: [
        ['permissions-policy', `fullscreen=(self "${OTHER}"), camera=()`],
      ],
    },
  );
  assert.equal(await said(logs, 'same'), 'true');
  // one this has no use for is not said to be supported
  assert.equal(await said(logs, 'features'), '[true,false]');
  assert.equal(await said(logs, 'list'), JSON.stringify([APP, OTHER]));
  assert.equal(await said(logs, 'none'), '[]');
  assert.equal(await said(logs, 'default'), JSON.stringify([[APP], ['*']]));
  assert.equal(await said(logs, 'allowed'), '[true,false]');
  assert.equal(await said(logs, 'origins'), '[true,true,false,false]');
  assert.equal(await said(logs, 'unknown'), 'false');
  // the frame's own, its `src`'s with no `allow`, with one, one the page's
  // header does not hold, and one the page has not itself
  assert.equal(await said(logs, 'frame'), '[true,false,true,false,false]');
  assert.equal(
    await said(logs, 'made'),
    '["TypeError","TypeError","TypeError"]',
  );
});

test("'src' of a sandboxed frame is the document its src names, and no other it goes to", async () => {
  // WPT's permissions-policy-opaque-origin, its -history and
  // policy-extends-to-sandbox
  const logs = await scene(
    `${LISTENS}
    <iframe allow="fullscreen" sandbox="allow-scripts" src="${OTHER}/boxed"></iframe>
    <iframe sandbox="allow-scripts" src="${OTHER}/silent"></iframe>
    <iframe allow="fullscreen" sandbox="allow-scripts" src="${OTHER}/moves"></iframe>
    <iframe allow="fullscreen" sandbox="allow-scripts" src="${OTHER}/strolls"></iframe>
    <iframe allow="fullscreen" sandbox="allow-scripts" srcdoc="${reports('written').replaceAll('"', '&quot;')}"></iframe>`,
    {
      [`${OTHER}/boxed`]: reports(
        'boxed',
        `<iframe sandbox="allow-scripts" src="${OTHER}/within"></iframe>`,
      ),
      [`${OTHER}/within`]: reports('within'),
      [`${OTHER}/silent`]: reports('silent'),
      [`${OTHER}/moves`]: `<script>location = 'https://third.test/moved';<\/script>`,
      ['https://third.test/moved']: reports('moved'),
      [`${OTHER}/strolls`]: `<script>location = '/strolled';<\/script>`,
      [`${OTHER}/strolled`]: reports('strolled'),
    },
  );
  assert.equal(await said(logs, 'boxed'), 'true');
  // two opaque origins are not one
  assert.equal(await said(logs, 'within'), 'false');
  assert.equal(await said(logs, 'silent'), 'false');
  assert.equal(await said(logs, 'moved'), 'false');
  // another document of the same site is of another opaque origin
  assert.equal(await said(logs, 'strolled'), 'false');
  // and its srcdoc's document is its own
  assert.equal(await said(logs, 'written'), 'true');
});

/** What a page's observer logs, and what its endpoints are sent. */
async function violations(
  script: string,
  headers: [string, string][],
): Promise<{ logs: string[]; sent: [string, string][] }> {
  const sent: [string, string][] = [];
  const logs = await scene(
    `<script>
      new ReportingObserver((reports) => {
        for (const r of reports) console.log('report: ' + JSON.stringify([r.type, r.url, r.body]));
      }, { types: ['permissions-policy-violation', 'potential-permissions-policy-violation'] }).observe();
      ${script}
    <\/script>`,
    {},
    {
      headers: [
        ...headers,
        ['reporting-endpoints', 'one="/one", two="/two", default="/rest"'],
      ],
      fetch: async (request) => {
        if (request.destination === 'report') {
          sent.push([request.url, String(request.body)]);
        }
        return {
          url: request.url,
          status: 200,
          statusText: '',
          redirected: false,
          headers: HTML,
          body: '',
        };
      },
    },
  );
  await act(() => new Promise((r) => setTimeout(r, 30)));
  return { logs, sent };
}

test('a feature a page uses against its policy is reported to its observers and to the endpoint the policy names', async () => {
  const { logs, sent } = await violations(
    `document.fullscreenEnabled;
     navigator.canShare && navigator.canShare({});
     navigator.geolocation.getCurrentPosition(() => {}, () => {});
     document.body.requestFullscreen().catch(() => console.log('refused: yes'));`,
    [
      [
        'permissions-policy',
        'fullscreen=();report-to=one, geolocation=();report-to=two, web-share=()',
      ],
      // a use the document may not make is not reported twice
      ['permissions-policy-report-only', 'fullscreen=();report-to=two'],
    ],
  );
  assert.equal(await said(logs, 'refused'), 'yes');
  const told = logs.filter((l) => l.startsWith('report: '));
  // asking whether it is allowed is no use of it
  assert.equal(told.length, 2, logs.join('\n'));
  const where = JSON.parse(told[0]!.slice(8))[2];
  assert.equal(where.featureId, 'geolocation');
  assert.equal(where.sourceFile, `${APP}/`);
  const [type, url, body] = JSON.parse(told[1]!.slice(8));
  assert.equal(type, 'permissions-policy-violation');
  assert.equal(url, `${APP}/`);
  assert.equal(body.featureId, 'fullscreen');
  assert.equal(body.disposition, 'enforce');
  assert.equal(body.sourceFile, `${APP}/`);
  assert.equal(typeof body.lineNumber, 'number');
  assert.deepEqual(
    sent.map(([to]) => to),
    [`${APP}/two`, `${APP}/one`],
  );
  assert.deepEqual(JSON.parse(sent[1]![1])[0].body, body);
});

test('a Permissions-Policy-Report-Only refuses nothing and reports what it would', async () => {
  const { logs, sent } = await violations(
    `navigator.keyboard.getLayoutMap().then((m) => console.log('read: ' + m.size));`,
    [['permissions-policy-report-only', 'keyboard-map=()']],
  );
  assert.equal(await said(logs, 'read'), '0');
  const body = JSON.parse(await said(logs, 'report'))[2];
  assert.equal(body.featureId, 'keyboard-map');
  assert.equal(body.disposition, 'report');
  // one that names no endpoint is the default's
  assert.deepEqual(
    sent.map(([to]) => to),
    [`${APP}/rest`],
  );
});

test("a frame's allow that hands on what its document may not is a potential violation", async () => {
  const { logs } = await violations(
    `const f = document.createElement('iframe');
     f.allow = 'camera; geolocation';
     f.src = '/framed';
     document.body.append(f);`,
    [['permissions-policy', 'camera=()']],
  );
  const [type, , body] = JSON.parse(await said(logs, 'report'));
  assert.equal(type, 'potential-permissions-policy-violation');
  assert.equal(body.featureId, 'camera');
  assert.equal(body.allowAttribute, 'camera; geolocation');
  assert.equal(body.srcAttribute, '/framed');
  assert.equal(logs.filter((l) => l.startsWith('report: ')).length, 1);
});

test('a document whose policy has no unload is told none as it goes', async () => {
  const logs = await scene(
    `${LISTENS}
    <iframe id="a" src="${APP}/a"></iframe>
    <iframe id="b" allow="unload 'none'" src="${APP}/b"></iframe>
    <iframe id="c" src="${APP}/c"></iframe>
    <script>
      onload = () => {
        for (const id of ['a', 'b', 'c']) {
          const w = document.getElementById(id).contentWindow;
          for (const type of ['pagehide', 'unload']) {
            w.addEventListener(type, () => console.log(id + '-' + type + ': yes'));
          }
        }
        document.getElementById('a').remove();
        document.getElementById('b').remove();
        document.getElementById('c').remove();
        setTimeout(() => console.log('gone: yes'), 50);
      };
    <\/script>`,
    {
      [`${APP}/a`]: 'a',
      [`${APP}/b`]: 'b',
      [`${APP}/c`]: {
        body: '<script>1<\/script>c',
        headers: [['permissions-policy', 'unload=()']],
      },
    },
  );
  await said(logs, 'gone');
  assert.deepEqual(logs.filter((l) => l !== 'gone: yes').sort(), [
    'a-pagehide: yes',
    'a-unload: yes',
    'b-pagehide: yes',
    'c-pagehide: yes',
  ]);
});

/** A frame that focuses what it is told to, and says what came of it. */
const FOCUSES = `<input id="in"><script>
  addEventListener('message', (e) => {
    if (e.data.window) window.focus();
    else (e.data.up ? parent.document : document).getElementById(e.data.id).focus();
    parent.postMessage('done', '*');
  });
<\/script>`;

test('a frame with no focus-without-user-activation takes the focus from nothing, and moves it where it has it', async () => {
  const logs = await scene(
    `<input id="top"><input id="other">
    <iframe id="none" allow="focus-without-user-activation 'none'" src="${APP}/none"></iframe>
    <iframe id="plain" src="${APP}/plain"></iframe>
    <script>
      const at = (id) => document.getElementById(id);
      const tell = (frame, what) => new Promise((done) => {
        onmessage = done;
        at(frame).contentWindow.postMessage(what, '*');
      });
      const where = () => document.activeElement.id + '/' + (document.activeElement.contentDocument?.activeElement?.id ?? '');
      onload = async () => {
        const say = (name) => console.log(name + ': ' + where());
        at('top').focus();
        await tell('none', { id: 'in' });
        say('refused');
        await tell('none', { window: true });
        say('window');
        // the one that calls is asked, not the one focused
        await tell('none', { id: 'other', up: true });
        say('up');
        at('none').contentDocument.getElementById('in').focus();
        say('handed');
        at('top').focus();
        at('none').focus();
        await tell('none', { id: 'in' });
        say('has');
        at('top').focus();
        await tell('plain', { id: 'in' });
        say('allowed');
      };
    <\/script>`,
    { [`${APP}/none`]: FOCUSES, [`${APP}/plain`]: FOCUSES },
  );
  assert.equal(await said(logs, 'refused'), 'top/');
  assert.equal(await said(logs, 'window'), 'top/');
  assert.equal(await said(logs, 'up'), 'top/');
  assert.equal(await said(logs, 'handed'), 'none/in');
  assert.equal(await said(logs, 'has'), 'none/in');
  assert.equal(await said(logs, 'allowed'), 'plain/in');
});

test('a worker handed a feature its page may not use is an error, and none it was refused', async () => {
  const logs = await scene(
    `<script>
      const code = (body) => URL.createObjectURL(new Blob([body]));
      const runs = (name, make) => new Promise((done) => {
        const worker = make();
        const on = worker.port ?? worker;
        const end = (said) => { console.log(name + ': ' + said); worker.terminate?.(); done(); };
        worker.onerror = (e) => { e.preventDefault(); end('error'); };
        on.onmessage = (e) => end(e.data);
      });
      const plain = code("postMessage('runs')");
      const shared = code("onconnect = (e) => e.ports[0].postMessage('runs')");
      const data = 'data:text/javascript,' + encodeURIComponent("postMessage('runs')");
      const nests = "const w = new Worker(" + JSON.stringify(plain) + ", { allow: 'usb' }); w.onerror = (e) => { e.preventDefault(); postMessage('error'); }; w.onmessage = (e) => postMessage(e.data);";
      (async () => {
        await runs('beyond', () => new Worker(plain, { allow: 'serial' }));
        await runs('without', () => new Worker(plain, { allow: "serial 'none'" }));
        await runs('held', () => new Worker(plain, { allow: 'usb; hid' }));
        // an opaque origin, which the page's own 'self' does not hold
        await runs('apart', () => new Worker(data, { allow: 'hid' }));
        await runs('default', () => new Worker(data, { allow: 'usb' }));
        await runs('nested', () => new Worker(code(nests), { allow: "usb 'none'" }));
        await runs('header', () => new Worker('/worker.js'));
        await runs('shared', () => new SharedWorker(shared, { allow: 'usb; hid' }));
        await runs('same', () => new SharedWorker(shared, { allow: 'hid;  usb' }));
        await runs('other', () => new SharedWorker(shared, { allow: 'usb' }));
      })();
    <\/script>`,
    {},
    {
      headers: [['permissions-policy', 'serial=(), hid=self']],
      fetch: async (request) => ({
        url: request.url,
        status: 200,
        statusText: '',
        redirected: false,
        headers: [
          ['content-type', 'text/javascript'],
          ['permissions-policy', 'usb=()'],
        ],
        body: `const w = new Worker(URL.createObjectURL(new Blob(["postMessage('runs')"])), { allow: 'usb' });
          w.onerror = (e) => { e.preventDefault(); postMessage('error'); };
          w.onmessage = (e) => postMessage(e.data);`,
      }),
    },
  );
  for (const [name, expected] of [
    ['beyond', 'error'],
    ['without', 'runs'],
    ['held', 'runs'],
    ['apart', 'error'],
    ['default', 'runs'],
    ['nested', 'error'],
    // a worker's own script's response takes a feature from it
    ['header', 'error'],
    ['shared', 'runs'],
    ['same', 'runs'],
    ['other', 'error'],
  ] as const) {
    assert.equal(await said(logs, name, 20_000), expected, name);
  }
});

test('a document denied autoplay plays nothing with sound before the user has used it', async () => {
  // WPT's autoplay-default-permissions-policy
  const plays = (name: string) => `<script>
    const said = (muted) => {
      const a = document.createElement('audio');
      a.muted = muted;
      return Promise.race([
        a.play().then(() => 'plays', (e) => e.name),
        new Promise((go) => setTimeout(go, 0, 'plays')),
      ]);
    };
    Promise.all([said(false), said(true)]).then((all) =>
      parent.postMessage('${name}: ' + all.join(' '), '*'));
  <\/script>`;
  const other = 'https://other.example/a';
  const logs = await scene(
    `${LISTENS}<iframe src="${other}"></iframe><iframe allow="autoplay" src="${other}llowed"></iframe>`,
    { [other]: plays('denied'), [`${other}llowed`]: plays('allowed') },
  );
  assert.equal(await said(logs, 'denied'), 'NotAllowedError plays');
  assert.equal(await said(logs, 'allowed'), 'plays plays');
  cleanup();
  // and a host may let every document play, as WPT's runs start a browser
  const free = await scene(
    `${LISTENS}<iframe src="${other}"></iframe>`,
    { [other]: plays('denied') },
    { autoplay: 'allowed' },
  );
  assert.equal(await said(free, 'denied'), 'plays plays');
});
