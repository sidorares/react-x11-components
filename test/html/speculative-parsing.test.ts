// A speculative parse (HTML 13.2.7, `src/html/speculate.ts`): while the parse
// waits at a script, what it has yet to read is read for what it names, and
// asked for as the parse would ask for it. WPT's
// html/syntax/speculative-parsing/ is the check, and its generator's cases
// (tools/generate.py) are what these hold the scan to, positive and negative;
// the second half holds `<Html scripts>` to asking for what the scan found,
// in the words the real element would.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import { HtmlSource, tagOf } from '../../src/html/dom.js';
import type { Element } from '../../src/html/dom.js';
import { Speculation } from '../../src/html/speculate.js';
import type { Speculated } from '../../src/html/speculate.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { findById, FONTS, h, RED_PNG } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

// --- the scan -------------------------------------------------------------

/** What a speculative parse finds after a script the parse waits at in the
 *  `<head>`, `before` it, and `after` it, written in `chunks` cut where they
 *  say. */
function scan(
  after: string,
  options: {
    before?: string;
    scripting?: boolean;
    hasBase?: boolean;
    chunks?: number[];
  } = {},
): Speculated[] {
  const source = new HtmlSource();
  source.setScripting(options.scripting ?? true);
  source.setYields(true);
  source.setSource(
    '<!doctype html><html><head>' +
      (options.before ?? '') +
      '<script src="blocking.js"></script>' +
      after,
    true,
  );
  const held = source.held;
  assert.ok(held, 'the parse waits at the script');
  const unread = source.unread();
  assert.ok(unread);
  const text = unread.ahead + unread.input.slice(unread.from);
  const speculation = new Speculation(held, {
    scripting: options.scripting ?? true,
    hasBase: options.hasBase ?? false,
  });
  const found: Speculated[] = [];
  let at = 0;
  for (const cut of [...(options.chunks ?? []), text.length]) {
    found.push(...speculation.write(text.slice(at, cut)));
    at = cut;
  }
  return found;
}

/** Each found element as its name and what it names. */
function named(found: Speculated[]): string[] {
  return found.map(({ element: el, imported }) => {
    if (imported !== undefined) return `${el.name}:${imported}`;
    const a = el.attribs;
    const what =
      a.src ?? a.href ?? a['xlink:href'] ?? a.srcset ?? a.poster ?? '';
    return `${el.name}:${what}`;
  });
}

nodeTest(
  'what follows the script is found, in order, its attributes read as the parser reads them',
  () => {
    assert.deepEqual(
      named(
        scan(
          '<link rel=stylesheet href="s.css"><script src="a.js?x=1&amp;y=&Gbreve;"></script>' +
            '<body><img src=i.png><video poster="p.png"></video><input type=image src=b.png>' +
            '<image src="image.png">',
        ),
      ),
      [
        'link:s.css',
        'script:a.js?x=1&y=Ğ',
        'img:i.png',
        'video:p.png',
        'input:b.png',
        // `<image>` is the tree builder's `<img>`
        'img:image.png',
      ],
    );
  },
);

nodeTest('what an element reads as text names nothing', () => {
  assert.deepEqual(
    named(
      scan(
        "<script>document.write('<img src=w.png>')</script>" +
          '<style>/* <img src=s.png> */</style>' +
          '<title><img src=t.png></title><body><xmp><script src=x.js></script></xmp>' +
          '<textarea><img src=ta.png></textarea><iframe><img src=if.png></iframe>' +
          '<noembed><img src=ne.png></noembed><noframes><img src=nf.png></noframes>' +
          '<img src=after.png><plaintext><img src=plain.png>',
      ),
    ),
    ['img:after.png'],
  );
});

nodeTest(
  'a <noscript> holds text where scripts run, and markup where they do not',
  () => {
    const markup =
      '<body><noscript><img src=n.png></noscript><img src=after.png>';
    assert.deepEqual(named(scan(markup)), ['img:after.png']);
    assert.deepEqual(named(scan(markup, { scripting: false })), [
      'img:n.png',
      'img:after.png',
    ]);
  },
);

nodeTest(
  'a template holds inert content, and a declarative shadow root the document’s',
  () => {
    assert.deepEqual(
      named(
        scan(
          '<template><script src=t.js></script><link rel=stylesheet href=t.css><img src=t.png></template>' +
            '<body><div><template shadowrootmode="closed"><script src=d.js></script>' +
            '<link rel=stylesheet href=d.css><img src=d.png></template></div>' +
            // a root in inert content, and inert content in a root
            '<template><div><template shadowrootmode="closed"><script src=n1.js></script></template></div></template>' +
            '<div><template shadowrootmode="closed"><template><script src=n2.js></script></template></template></div>' +
            '<img src=after.png>',
        ),
      ),
      ['script:d.js', 'link:d.css', 'img:d.png', 'img:after.png'],
    );
  },
);

nodeTest(
  'in a drawing and a formula only what breaks out of them is HTML’s, and a drawing’s script and image by their href',
  () => {
    assert.deepEqual(
      named(
        scan(
          '<body><svg><script href=sh.js></script><script xlink:href=sx.js></script>' +
            '<script src=ss.js></script><image href=ih.png></image><image src=is.png></image>' +
            '<foreignObject><img src=fo.png></foreignObject></svg>' +
            '<math><script src=m.js></script></math>' +
            '<math><font><script src=mf.js></script></font></math>' +
            '<math><font face><script src=mff.js></script></font></math>' +
            '<img src=after.png>',
        ),
      ),
      // a drawing's `<script>` and `<image>` name their sources in `href` or
      // `xlink:href`, and a `src` is none of theirs
      [
        'script:sh.js',
        'script:sx.js',
        'image:ih.png',
        'img:fo.png',
        'script:mff.js',
        'img:after.png',
      ],
    );
  },
);

nodeTest(
  'the scan goes on in the drawing the script it starts at is in',
  () => {
    const source = new HtmlSource();
    source.setScripting(true);
    source.setYields(true);
    source.setSource(
      '<!doctype html><body><svg><script>void 0</script><image href=in.png></image>' +
        '<script src=in.js></script></svg><img src=out.png>',
      true,
    );
    const held = source.held;
    assert.ok(held && tagOf(held) === 'script');
    const unread = source.unread()!;
    const found = new Speculation(held, {
      scripting: true,
      hasBase: false,
    }).write(unread.ahead + unread.input.slice(unread.from));
    assert.deepEqual(named(found), ['image:in.png', 'img:out.png']);
  },
);

nodeTest(
  'the first <base href> counts for what comes after it, outside a template',
  () => {
    const found = scan(
      '<template shadowrootmode="open"><base href="//nonexistent.test/"></template>' +
        '<script src=a.js></script><base href="//www1.test/"><script src=b.js></script>' +
        '<base href="//www2.test/"><img src=c.png>',
    );
    assert.deepEqual(
      found.map((f) => `${f.element.name}@${f.base}`),
      ['script@null', 'script@//www1.test/', 'img@//www1.test/'],
    );
    // one the document had already stands
    assert.deepEqual(
      scan('<base href="//www1.test/"><img src=c.png>', { hasBase: true }).map(
        (f) => f.base,
      ),
      [null],
    );
  },
);

nodeTest(
  'a <meta> in the head says how what comes after it is fetched, and one in a template or the body nothing',
  () => {
    const found = scan(
      '<img src=a.png><meta name=referrer content=no-referrer><img src=b.png>' +
        '<meta http-equiv="Content-Security-Policy" content="img-src \'none\'"><img src=c.png>',
    );
    // the first `<img>` ends the head, so what is after it says nothing
    assert.deepEqual(
      found.map((f) => `${f.referrerPolicy}/${f.policies.length}`),
      ['/0', '/0', '/0'],
    );
    const inHead = scan(
      '<meta name=referrer content=no-referrer>' +
        '<template shadowrootmode="open"><meta http-equiv="Content-Security-Policy" content="img-src \'none\'"></template>' +
        '<script src=a.js></script>' +
        '<meta http-equiv="Content-Security-Policy" content="script-src \'self\'; img-src *">' +
        '<img src=b.png>',
    );
    assert.deepEqual(
      inHead.map((f) => `${f.referrerPolicy}/${f.policies.length}`),
      ['no-referrer/0', 'no-referrer/1'],
    );
    assert.deepEqual(inHead[1].policies[0].directives.get('img-src'), ['*']);
  },
);

nodeTest(
  'an <img> in a <picture> is found in a stand-in for it, after the sources before it',
  () => {
    const found = scan(
      '<body><picture><source srcset=s1.png type=text/plain><source srcset=s2.png media="not all">' +
        '<br><img src=i.png></picture><picture><source srcset=lone.png></picture>',
    );
    assert.equal(found.length, 1);
    const img = found[0].element;
    const picture = img.parent as Element;
    assert.equal(picture.name, 'picture');
    assert.deepEqual(
      picture.children.map((c) => (c as Element).attribs.srcset ?? 'img'),
      ['s1.png', 's2.png', 'img'],
    );
  },
);

nodeTest(
  'a <style> names the sheets it opens by importing, as the cascade reads them',
  () => {
    assert.deepEqual(
      named(
        scan(
          // WPT's preloader-css-import variants: no quote, no semicolon,
          // no space before the end tag, single quotes; and `@charset` and
          // `@layer` before them, as a sheet may open with
          '<style>\n@import url(a.css);\n</style>' +
            '<style>\n@import url("b.css")\n</style>' +
            '<style>@import url("c.css")</style>' +
            "<style>@charset 'utf-8'; @layer x; /* c */ @import url('d.css'); @import \"e.css\" layer(y) screen;</style>",
        ),
      ),
      [
        'style:a.css',
        'style:b.css',
        'style:c.css',
        'style:d.css',
        'style:e.css',
      ],
    );
    assert.deepEqual(
      named(
        scan(
          // an import after a rule is none, nor one under media that holds
          // nowhere; a `<style>` of another type, or of `print`, is no
          // sheet; and a drawing's or a template's is not asked for here
          '<style>p { color: red } @import "after-rule.css";</style>' +
            '<style>@import "print.css" print;</style>' +
            '<style type="text/plain">@import "plain.css";</style>' +
            '<style media=print>@import "media.css";</style>' +
            '<template><style>@import "template.css";</style></template>' +
            '<body><svg><style>@import "svg.css";</style></svg>',
        ),
      ),
      [],
    );
  },
);

nodeTest('a stream cut anywhere finds what the whole does', () => {
  const after =
    '<link rel=stylesheet href="s.css"><style>@import "i.css";</style><template><img src=t.png></template>' +
    '<body><svg><image href=x.png></image></svg><img srcset="a.png 1x, b.png 2x"><script src="z.js"></script>';
  const whole = named(scan(after));
  const length = after.length + 40;
  for (let cut = 1; cut < length; cut += 7) {
    assert.deepEqual(
      named(scan(after, { chunks: [cut] })),
      whole,
      `cut at ${cut}`,
    );
  }
});

// --- asked for --------------------------------------------------------------
//
// Through `<Html scripts>` itself, as a host has it: the scripts layer holds
// a speculative request to the realm's policies, and its engine asks for a
// script by `onResource`, which answers `slow.js` when the test lets it go.

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/dir/page.html';
const SLOW = 'https://example.test/dir/slow.js';

/** A script's source the test lets go when it says. */
class Held {
  private _go = new Map<string, (code: string) => void>();
  source(url: string): Promise<string> {
    return new Promise((ok) => this._go.set(url, ok));
  }
  async release(url: string, code = 'void 0'): Promise<void> {
    const go = this._go.get(url);
    assert.ok(go, `${url} was asked for`);
    await act(async () => go(code));
    await settle();
  }
}

/** Let the scripts' turns run. */
async function settle(ms = 40) {
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, ms / 4)));
  }
}

/** A page whose scripts run, `slow.js` held until the test lets it go, and
 *  every request `onResource` is asked recorded. `headers` are the
 *  response's, which the host hands its scripts alone, as WPT's runner
 *  does. */
async function hosted(
  source: string,
  options: { held: Held; headers?: [string, string][]; charset?: string },
) {
  const asked: ResourceRequest[] = [];
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Page() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE,
      ...(options.charset && { charset: options.charset }),
      scripts: options.headers ? { headers: options.headers } : true,
      onResource: (
        request: ResourceRequest,
      ): ResourceResult | Promise<ResourceResult> | null => {
        asked.push(request);
        // an image named `held-gone` held until the test lets it go, then a
        // redirect with no `Location`, which comes to nothing
        if (request.kind === 'image' && request.url.endsWith('held-gone.png')) {
          const sent = performance.now();
          return options.held.source(request.url).then(() => {
            request.timing?.hops.push({
              url: request.url,
              sent,
              answered: performance.now(),
              status: 307,
              headers: [],
            });
            return null as unknown as ResourceResult;
          });
        }
        // an image and a sheet as they are, which the store keeps
        if (request.kind === 'image') return { kind: 'image', bytes: RED_PNG };
        // a sheet named `gone` as a 404, stamped as `HtmlNetwork` stamps it
        if (request.kind === 'stylesheet' && request.url.endsWith('gone.css')) {
          const now = performance.now();
          request.timing?.hops.push({
            url: request.url,
            sent: now,
            answered: now,
            status: 404,
            headers: [],
          });
          return null;
        }
        if (request.kind === 'stylesheet') {
          return { kind: 'stylesheet', text: '' };
        }
        // a font named `-kept` as its bytes, any other as nothing
        if (request.kind === 'font' && request.url.endsWith('-kept.woff2')) {
          return { kind: 'font', bytes: new Uint8Array(4) };
        }
        if (request.kind !== 'script' || request.speculative) return null;
        if (request.url === SLOW) {
          return options.held
            .source(SLOW)
            .then((text): ResourceResult => ({ kind: 'script', text }));
        }
        return { kind: 'script', text: 'void 0' };
      },
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Page)),
    FONTS ? { width: 440, height: 400, fonts: FONTS } : { backend: 'mock' },
  );
  await settle();
  return {
    asked,
    /** What was asked for speculatively, as kind and URL. */
    speculated: () =>
      asked
        .filter((r) => r.speculative)
        .map(
          (r) =>
            `${r.kind} ${r.url.replace(/^https:\/\/example\.test\/dir\//, '')}`,
        ),
    byId: (id: string) =>
      handle?.document ? findById(handle.document, id) : null,
    /** What the page noted on its root element. */
    log: () =>
      (handle?.document ? findById(handle.document, 'root') : null)?.attribs[
        'data-log'
      ] ?? '',
  };
}

const HEAD =
  '<!doctype html><html id=root><head><script src="slow.js"></script>';

/** A log kept on `<html id="root">`, which a script in the head can reach. */
const NOTE =
  "function note(s) { var r = document.documentElement; var was = r.getAttribute('data-log'); r.setAttribute('data-log', (was ? was + ' ' : '') + s) }";

test('what follows a script the parse waits at is asked for while it waits, and the parse asks for none of it again', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<link rel=stylesheet href=s.css><script src=later.js></script>' +
      '<body><img id=i src=i.png><img srcset="d1.png 1x, d2.png 2x">',
    { held },
  );
  // in the order the host is asked, which the layers between make no
  // promise of
  assert.deepEqual(doc.speculated().sort(), [
    'image d1.png',
    'image i.png',
    'script later.js',
    'stylesheet s.css',
  ]);
  const script = doc.asked.find((r) => r.url.endsWith('later.js'))!;
  assert.equal(script.client, PAGE, 'asked as the document');
  assert.equal(doc.byId('i'), null, 'the parse has not got there yet');
  const before = doc.asked.length;
  await held.release(SLOW);
  assert.ok(doc.byId('i'), 'the parse has gone on');
  assert.deepEqual(
    doc.asked
      .slice(before)
      .filter((r) => r.kind !== 'script')
      .map((r) => r.url),
    [],
    'the image and the sheet are the store’s already',
  );
  assert.ok(
    doc.asked.slice(before).some((r) => r.url.endsWith('later.js')),
    'the engine asks for the script itself',
  );
});

test('what a script writes after the one it waits at is read ahead, though a <plaintext> it writes makes it text', async () => {
  const held = new Held();
  const doc = await hosted(
    '<!doctype html><html><head><script>' +
      'document.write(\'<script src="slow.js"><\\/script><script>document.write("<plaintext>")<\\/script>' +
      '<!-- speculative --><img src="w.png"><link rel=stylesheet href="w.css">\');' +
      '</script></head><body></body></html>',
    { held },
  );
  assert.deepEqual(doc.speculated(), ['image w.png', 'stylesheet w.css']);
  await held.release(SLOW);
  assert.deepEqual(doc.speculated(), ['image w.png', 'stylesheet w.css']);
});

test('nothing the parse would not ask for is asked for speculatively', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<script src=plain.js type=text/plain></script><script src=nm.js nomodule></script>' +
      '<link href=norel.css><link rel="stylesheet" href=disabled.css disabled>' +
      '<link rel=preload as=fetch href=pf.json><link rel=preload href=pnone.js>' +
      '<link rel=preload as=image href=pm.png media="not all">' +
      '<body><img src=lazy.png loading=lazy><img data-src=data.png>' +
      '<picture><source srcset=plain.png type=text/plain><img></picture>' +
      '<picture><source srcset=nomatch.png media="not all"><img></picture>' +
      '<svg><script src=svgsrc.js></script><image src=svg.png></image></svg>' +
      '<template><img src=template.png></template>',
    { held },
  );
  assert.deepEqual(doc.speculated(), []);
});

test('a <style>’s import is asked for while the parse waits, by the <style>, and a print sheet is left to the parse', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<link rel=stylesheet media=print href=print.css>' +
      '<link rel=stylesheet href=screen.css>' +
      '<style>@import url("imported.css");</style>',
    { held },
  );
  assert.deepEqual(doc.speculated().sort(), [
    'stylesheet imported.css',
    'stylesheet screen.css',
  ]);
  const imported = doc.asked.find((r) => r.url.endsWith('imported.css'))!;
  assert.equal(tagOf(imported.element), 'style', 'a style asks for it');
  const before = doc.asked.length;
  await held.release(SLOW);
  assert.deepEqual(
    doc.asked
      .slice(before)
      .map((r) => r.url.replace(/^https:\/\/example\.test\/dir\//, '')),
    ['print.css'],
    'the import is the store’s already, and the parse asks for the print sheet itself',
  );
});

test('a preload is asked for ahead of the parse as what it preloads', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<link rel=preload as=image href=pi.png><link rel=preload as=script href=ps.js>' +
      '<link rel=preload as=style href=ps.css>' +
      '<link rel=preload as=font href=pf.woff2 crossorigin>',
    { held },
  );
  assert.deepEqual(doc.speculated().sort(), [
    'font pf.woff2',
    'image pi.png',
    'script ps.js',
    'stylesheet ps.css',
  ]);
  const font = doc.asked.find((r) => r.speculative && r.kind === 'font')!;
  assert.equal(font.cors?.mode, 'anonymous', 'by CORS, as its element says');
});

test('a preload read ahead is the element’s preload, which asks again only where the one read ahead came to nothing', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<link rel=preload as=font href=a-kept.woff2 crossorigin>' +
      '<link rel=preload as=font href=b.woff2 crossorigin>',
    { held },
  );
  assert.deepEqual(doc.speculated().sort(), [
    'font a-kept.woff2',
    'font b.woff2',
  ]);
  await held.release(SLOW);
  // one speculative ask refused, by a policy or before the realm is up,
  // is no preload: the element asks for its own (HTML 4.6.7.12)
  const own = doc.asked
    .filter((r) => !r.speculative && r.kind === 'font')
    .map((r) => r.url.split('/').pop());
  assert.deepEqual(own, ['b.woff2']);
});

test('a sheet read ahead that came to nothing is asked for again by its element, and only that fetch is an entry', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<link rel=stylesheet href=gone.css><link rel=stylesheet href=s.css>' +
      `<script>${NOTE}` +
      "setTimeout(function () { note(performance.getEntriesByType('resource').filter(function (e) { return /css$/.test(e.name) }).map(function (e) { return e.name.split('/').pop() }).sort().join(',')) }, 50)" +
      '</script>',
    { held },
  );
  assert.deepEqual(doc.speculated().sort(), [
    'stylesheet gone.css',
    'stylesheet s.css',
  ]);
  await held.release(SLOW);
  await settle(200);
  const asked = doc.asked
    .filter((r) => r.kind === 'stylesheet' && !r.speculative)
    .map((r) => r.url.split('/').pop());
  // the one that failed is forgotten, and its element asks for it itself
  assert.deepEqual(asked, ['gone.css']);
  // one entry each (WPT's resource-timing-failed-fetch)
  assert.equal(doc.log(), 'gone.css,s.css');
});

test("an image read ahead that its element took on its way, and that came to nothing, is that element's entry, where it was none", async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<img src=held-gone.png>' +
      `<script>${NOTE}` +
      "window.onload = function () { note('entries:' + performance.getEntriesByType('resource').filter(function (e) { return /png$/.test(e.name) }).length) }" +
      '</script>',
    { held },
  );
  assert.deepEqual(doc.speculated(), ['image held-gone.png']);
  // the parse goes on, and the `<img>` asks for what is on its way
  await held.release(SLOW);
  await settle(100);
  await held.release(`${PAGE.replace(/[^/]*$/, '')}held-gone.png`);
  await settle(200);
  // asked for once: the element took the speculative fetch, and its
  // failure, as WPT's status-codes-create-entry has a 307's
  assert.equal(
    doc.asked.filter((r) => r.url.endsWith('held-gone.png')).length,
    1,
  );
  assert.equal(doc.log(), 'entries:1');
});

test('what the parse itself makes asks for what a preload preloads', async () => {
  const held = new Held();
  const doc = await hosted(
    // no script before them, so the parse waits at nothing and reads none
    // of them ahead
    '<!doctype html><html id=root><head>' +
      '<link rel=preload as=image href=pi.png><link rel=preload as=script href=ps.js>' +
      '<link rel=preload as=font href=pf.woff2 crossorigin>' +
      '<link rel=preload as=fetch href=pf.json>',
    { held },
  );
  const asked = doc.asked.filter((r) => !r.speculative);
  const of = (end: string) => asked.filter((r) => r.url.endsWith(end));
  assert.equal(of('pi.png').length, 1);
  assert.equal(of('pi.png')[0].kind, 'image');
  assert.equal(of('ps.js')[0]?.kind, 'script');
  assert.equal(of('pf.woff2')[0]?.kind, 'font');
  assert.equal(of('pf.woff2')[0]?.cors?.mode, 'anonymous');
  assert.equal(of('pf.json').length, 0, 'nothing here asks for a fetch');
});

test('a speculative request goes by the <base> and the <meta name=referrer> before it, and by CORS where its element says', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<meta name=referrer content=no-referrer>' +
      '<base href="https://cdn.example.test/assets/">' +
      '<script src=m.js type=module></script>' +
      '<script src=c.js crossorigin=use-credentials referrerpolicy=origin></script>' +
      '<body><img src=a.png crossorigin>',
    { held },
  );
  const by = (end: string) =>
    doc.asked.find((r) => r.speculative && r.url.endsWith(end))!;
  assert.equal(by('m.js').url, 'https://cdn.example.test/assets/m.js');
  assert.equal(by('m.js').cors?.mode, 'anonymous');
  assert.equal(by('m.js').cors?.origin, 'https://example.test');
  assert.equal(by('m.js').referrerPolicy, 'no-referrer');
  assert.equal(by('c.js').cors?.mode, 'use-credentials');
  assert.equal(by('c.js').referrerPolicy, 'origin', 'its own policy first');
  assert.equal(by('a.png').url, 'https://cdn.example.test/assets/a.png');
  assert.equal(by('a.png').cors?.mode, 'anonymous');
  assert.equal(by('a.png').referrerPolicy, 'no-referrer');
});

test("a speculative request's query is in the document's encoding, whatever <meta charset> the scan meets", async () => {
  // WPT's meta-charset-script-src: a URL's query is encoding-parsed in the
  // document's encoding (HTML 2.4.2), and a `<meta charset>` past the
  // prescan changes none of it; read ahead, the request went in UTF-8, and
  // the element's in windows-1252
  const held = new Held();
  const doc = await hosted(
    HEAD + '<meta charset=windows-1254><script src="q.js?e=&Gbreve;"></script>',
    { held, charset: 'windows-1252' },
  );
  const by = doc.asked.find((r) => r.speculative && r.url.includes('q.js'));
  assert.ok(by, 'read ahead');
  assert.equal(by.url, 'https://example.test/dir/q.js?e=%26%23286%3B');
});

test('a speculative request is held to the policies the scan met, which tell nobody of it', async () => {
  const held = new Held();
  const met = await hosted(
    HEAD +
      "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'self' 'unsafe-inline'; img-src 'none'\">" +
      '<script src=ok.js></script><script src="https://elsewhere.test/no.js"></script>' +
      '<body><img src=no.png>',
    { held },
  );
  assert.deepEqual(met.speculated(), ['script ok.js']);
  cleanup();
  const star = await hosted(
    HEAD +
      '<meta http-equiv="Content-Security-Policy" content="script-src \'self\' \'unsafe-inline\'; img-src *">' +
      '<body><img src=yes.png>',
    { held: new Held() },
  );
  assert.deepEqual(star.speculated(), ['image yes.png']);
});

test('nothing is read ahead where the document is under a policy of its own, and the element’s request is refused and told once', async () => {
  // the response's, which the host hands its scripts alone
  const held = new Held();
  const doc = await hosted(
    '<!doctype html><html id=root><head><script>' +
      NOTE +
      "document.addEventListener('securitypolicyviolation', function (e) { note('violated:' + e.blockedURI.split('/').pop()) });" +
      '</script><script src="slow.js"></script><body><img id=i src=no.png>',
    {
      held,
      headers: [
        [
          'Content-Security-Policy',
          "img-src 'none'; script-src 'self' 'unsafe-inline'",
        ],
      ],
    },
  );
  assert.deepEqual(doc.speculated(), []);
  assert.equal(doc.log(), '', 'nothing told of a request never made');
  await held.release(SLOW);
  assert.ok(doc.byId('i'));
  await settle(100);
  assert.equal(doc.log(), 'violated:no.png');
  cleanup();
  // and the document's `<meta>`, once the parse has met it
  const meta = await hosted(
    '<!doctype html><html><head>' +
      '<meta http-equiv="Content-Security-Policy" content="img-src *">' +
      '<script src="slow.js"></script><body><img src=yes.png>',
    { held: new Held() },
  );
  assert.deepEqual(meta.speculated(), []);
});

test('nothing is read ahead where the response says no linked resource is worth it', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD + '<body><img src=i.png><script src=s.js></script>',
    {
      held,
      headers: [['Document-Policy', 'expect-no-linked-resources']],
    },
  );
  assert.deepEqual(doc.speculated(), []);
});

test('a drawing’s script is asked for ahead of the parse by its href, and runs its href and no src', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<body><svg><script href=svg.js></script><script xlink:href=svgx.js></script>' +
      '<script src=svgsrc.js></script>' +
      // and its image, which the parse asks for by its href too (SVG 2, 12.3)
      '<image href=svgi.png></image><image xlink:href=svgx.png></image></svg>',
    { held },
  );
  assert.deepEqual(doc.speculated().sort(), [
    'image svgi.png',
    'image svgx.png',
    'script svg.js',
    'script svgx.js',
  ]);
  // and the parse, with nothing to wait at before them
  const parsed = await hosted(
    '<!doctype html><html id=root><body>' +
      '<svg><script src=svgsrc.js></script><script href=svg.js></script></svg>',
    { held: new Held() },
  );
  const of = (end: string) =>
    parsed.asked.filter((r) => !r.speculative && r.url.endsWith(end));
  assert.equal(of('svgsrc.js').length, 0, 'a src is none of a drawing’s');
  assert.ok(of('svg.js').length, 'a drawing’s script by its href');
});

test('a stylesheet link whose type is no CSS is not asked for ahead of the parse', async () => {
  const held = new Held();
  const doc = await hosted(
    HEAD +
      '<link rel=stylesheet href=plain.css type=text/plain>' +
      '<link rel=stylesheet href=css.css type="text/css; charset=utf-8">',
    { held },
  );
  assert.deepEqual(doc.speculated(), ['stylesheet css.css']);
});
