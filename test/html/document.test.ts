// <Html> — the document: the streaming source, fragments, and what HTML's
// parser implies.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import type { ChildNode, Element } from 'domhandler';
import {
  HtmlSource,
  appendChild,
  namespaceOf,
  blocksParser,
  createElement,
  isQuirksDocument,
  parseFragment,
  rawTextOf,
} from '../../src/html/dom.js';
import { parseColor } from '../../src/html/css/values.js';
import { controlsOf, formOwner, optionElements } from '../../src/html/form.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  boxOf,
  drawnText,
  fillsOf,
  findById,
  h,
  lineTextsOf,
  metric,
  pointIn,
  render,
  view,
  type LaidBox,
  scriptedPage,
} from './harness.js';

afterEach(cleanup);

test('a growing source is written as a delta and keeps node identity', () => {
  const source = new HtmlSource();
  source.setSource('<p>one</p>', false);
  const first = source.document.children[0];
  source.setSource('<p>one</p><p>two</p>', false);
  assert.strictEqual(
    source.document.children[0],
    first,
    'the settled node is the same object, so its boxes and layout survive',
  );
  assert.strictEqual(source.document.children.length, 2);
});

test("a CDATA section in a fragment is text where its context is SVG's or MathML's, an integration point among them, and a comment in HTML's", () => {
  // HTML 13.2.5.42, the adjusted current node's namespace (WPT's
  // cdata-in-integration-point-fragment)
  const read = (namespace: string | undefined, name: string): string => {
    const context = createElement(name);
    if (namespace)
      (context as Element & { namespace?: string }).namespace = namespace;
    return parseFragment('x<![CDATA[y]]>', false, context)
      .map(
        (kid) => `${kid.type}:${(kid as ChildNode & { data?: string }).data}`,
      )
      .join(' ');
  };
  const MATHML = 'http://www.w3.org/1998/Math/MathML';
  const SVG = 'http://www.w3.org/2000/svg';
  assert.equal(read(MATHML, 'mi'), 'text:xy');
  assert.equal(read(SVG, 'foreignObject'), 'text:xy');
  assert.equal(read(SVG, 'path'), 'text:xy');
  assert.equal(read(undefined, 'div'), 'text:x comment:[CDATA[y]]');
});

test('a document that arrives a character at a time is the tree it would be whole: a doctype keeps its ids, a comment and a CDATA section their text', () => {
  const shape = (source: HtmlSource): string => {
    const out: string[] = [];
    const walk = (node: ChildNode): void => {
      const n = node as ChildNode & { data?: string; name?: string };
      out.push(`${n.type}:${n.data ?? n.name ?? ''}`);
      for (const kid of (node as Element).children ?? []) walk(kid);
    };
    for (const kid of source.document.children) walk(kid);
    return out.join(' ');
  };
  const text =
    '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "x.dtd"><p>a<?pi data?>b<!--c-->d<svg><![CDATA[e]]></svg>';
  const whole = new HtmlSource();
  whole.setSource(text, true);
  const chunked = new HtmlSource();
  for (let i = 1; i <= text.length; i++)
    chunked.setSource(text.slice(0, i), false);
  chunked.setSource(text, true);
  assert.equal(shape(chunked), shape(whole));
  assert.match(shape(chunked), /x\.dtd/);
});

test('a <? with a target is a processing instruction, any other a comment, and one the input ends in nothing', () => {
  const read = (markup: string): string =>
    parseFragment(markup)
      .map((n) => {
        const { type, name, data } = n as unknown as Record<string, string>;
        return type === 'directive' ? `pi ${name}|${data}` : `${type} ${data}`;
      })
      .join(',');
  for (const [markup, expected] of [
    ['<?foo  bar ?>', 'pi ?foo|bar '],
    ['<?foo?>', 'pi ?foo|'],
    ['<?foo??>', 'pi ?foo|?'],
    ['<?_Foo-2 a\0b>', 'pi ?_Foo-2|a\uFFFDb'],
    ['<?xmlfoo?>', 'pi ?xmlfoo|'],
    ['<?XML x?>', 'comment ?XML x?'],
    ['<?xml-stylesheet x?>', 'comment ?xml-stylesheet x?'],
    ['<? foo?>', 'comment ? foo?'],
    ['<?f=oo?>', 'comment ?f=oo?'],
    ['<??>', 'comment ??'],
    ['x<?', 'text x'],
    ['x<?foo', 'text x'],
    ['x<?foo bar?', 'text x'],
    ['x<?#', 'text x,comment ?#'],
    ['x<? ', 'text x,comment ? '],
  ]) {
    assert.equal(read(markup), expected, markup);
  }
});

test('a source that is not an extension re-parses', () => {
  const source = new HtmlSource();
  source.setSource('<p>one</p>', false);
  const first = source.document.children[0];
  source.setSource('<div>different</div>', false);
  assert.notStrictEqual(source.document.children[0], first);
});

test('the last chunk of a stream is still written as a delta', () => {
  const source = new HtmlSource();
  source.setSource('<p>one</p>', false);
  const first = source.document.children[0];
  source.setSource('<p>one</p><p>two</p>', true);
  assert.strictEqual(
    source.document.children[0],
    first,
    'completing the stream is an append like any other, so identity survives',
  );
  assert.ok(source.complete);
});

test('a completed source that grows re-parses instead of extending the parse', () => {
  const source = new HtmlSource();
  source.setSource('<p>hi</p>', true);
  // An append-shaped edit to a *completed* document: the parser has been
  // ended, so this has to reset rather than write. It threw
  // `.write() after done!` before — and only for an edit at the end of the
  // document, because an edit anywhere else is not a prefix (#77).
  source.setSource('<p>hi</p>!', true);
  assert.strictEqual(rawTextOf(source.document), 'hi!');
  assert.ok(source.complete, 'the re-parse is ended again');
});

test('typing at the end of a completed document is a re-parse per keystroke', () => {
  const source = new HtmlSource();
  // Every one of these extends the last, so every one of them is the crash.
  source.setSource('<p>a', true);
  source.setSource('<p>ab', true);
  source.setSource('<p>abc', true);
  assert.strictEqual(rawTextOf(source.document), 'abc');
  assert.strictEqual(
    source.setSource('<p>abc', true),
    false,
    'and an unchanged source is still no work at all',
  );
});

test('a source that yields stops after each script that blocks the parser, takes what it writes after it, and goes on when told', () => {
  const source = new HtmlSource();
  source.setScripting(true);
  source.setYields(true);
  source.setSource(
    '<p id="a">a</p><script defer src="d.js"></script>' +
      '<script type="module"></script><script async src="x.js"></script>' +
      '<script type="text/plain"></script><template><script></script></template>' +
      '<noscript><script></script></noscript>' +
      '<script id="s">one</script><p id="b">b</p>' +
      '<script id="t" src="t.js"></script><p id="c">c</p>',
    true,
  );
  const held = source.held!;
  assert.strictEqual(
    held?.attribs.id,
    's',
    'not a deferred one, a module, an async one, a data block, or one in a template or a noscript',
  );
  assert.ok(!source.complete);
  assert.strictEqual(findById(source.document, 'b'), null, 'nothing after it');
  assert.strictEqual(rawTextOf(held), 'one', 'and it is whole');
  // only the script it waits at writes into the stream
  assert.strictEqual(source.write(createElement('script'), '<i></i>'), false);
  assert.ok(source.write(held, '<i id="w">w'));
  assert.ok(findById(source.document, 'w'), 'parsed as it is written');
  assert.ok(source.write(held, '</i>'));
  source.resume(held);
  assert.strictEqual(source.held?.attribs.id, 't', 'a src blocks too');
  assert.ok(findById(source.document, 'b'));
  assert.strictEqual(findById(source.document, 'c'), null);
  const ids = (): string[] =>
    [...source.document.children]
      .filter((n): n is Element => 'attribs' in n)
      .map((n) => n.attribs.id ?? n.name);
  assert.deepStrictEqual(ids(), [
    'a',
    'script',
    'script',
    'script',
    'script',
    'template',
    'noscript',
    's',
    'w',
    'b',
    't',
  ]);
  source.resume(source.held!);
  assert.strictEqual(source.held, null);
  assert.ok(source.complete, 'to the end of the source');
  assert.deepStrictEqual(ids().slice(-2), ['t', 'c']);
});

test('a script a script writes is waited at before what was written after it, and writes before it', () => {
  const source = new HtmlSource();
  source.setScripting(true);
  source.setYields(true);
  source.setSource('<script id="s"></script><p id="tail"></p>', true);
  const outer = source.held!;
  source.write(outer, '<script id="w" src="w.js"></script><p id="after"></p>');
  assert.strictEqual(findById(source.document, 'after'), null, 'it waits');
  source.write(outer, '<p id="later"></p>');
  source.resume(outer);
  const written = source.held!;
  assert.strictEqual(written.attribs.id, 'w');
  source.write(written, '<p id="from-w"></p>');
  source.resume(written);
  assert.ok(source.complete);
  assert.deepStrictEqual(
    source.document.children.map((n) => (n as Element).attribs.id),
    ['s', 'w', 'from-w', 'after', 'later', 'tail'],
  );
});

test('a source that yields with no script that blocks the parser is parsed whole at once', () => {
  const source = new HtmlSource();
  source.setScripting(true);
  source.setYields(true);
  source.setSource(
    '<p>a</p><script type="module"></script><script defer src="d.js"></script><p>b</p>',
    true,
  );
  assert.strictEqual(source.held, null);
  assert.ok(source.complete);
  assert.strictEqual(source.document.children.length, 4);
});

test('a stream that yields reads no `</script>` across two of its chunks', () => {
  const source = new HtmlSource();
  source.setScripting(true);
  source.setYields(true);
  // read through a call, which an assertion of null does not narrow
  const held = (): Element | null => source.held;
  source.setSource('<p>a</p><script id="s">x</scr', false);
  assert.strictEqual(held(), null);
  source.setSource('<p>a</p><script id="s">x</script', false);
  assert.strictEqual(held(), null, 'no `>` yet');
  source.setSource('<p>a</p><script id="s">x</script><p id="b"></p>', false);
  assert.strictEqual(held()?.attribs.id, 's');
  assert.strictEqual(rawTextOf(held()!), 'x');
  assert.strictEqual(findById(source.document, 'b'), null);
  source.resume(held()!);
  assert.ok(findById(source.document, 'b'));
  assert.ok(!source.complete, 'the stream goes on');
  source.setSource('<p>a</p><script id="s">x</script><p id="b"></p>', true);
  assert.ok(source.complete);
});

test("a source that yields waits at a drawing's self-closed script as at one with an end tag", () => {
  // WPT's unclosed-svg-script: it blocks the parser as any script with a
  // source does (HTML 13.2.6.5), and has no `</script` to stop after
  const whole = '<svg><script href="a.js" id="s"/></svg><p id="b"></p>';
  for (const cut of [whole.length, 12, 20, 32]) {
    const source = new HtmlSource();
    source.setScripting(true);
    source.setYields(true);
    const held = (): Element | null => source.held;
    source.setSource(whole.slice(0, cut), false);
    source.setSource(whole, false);
    assert.strictEqual(held()?.attribs.id, 's', `cut at ${cut}`);
    assert.strictEqual(findById(source.document, 'b'), null);
    source.resume(held()!);
    assert.ok(findById(source.document, 'b'));
  }
  // in HTML it is a start tag as any other, and what follows its text
  const html = new HtmlSource();
  html.setScripting(true);
  html.setYields(true);
  html.setSource('<script src="a.js"/><p id="b"></p></script>', true);
  assert.strictEqual(rawTextOf(html.held!), '<p id="b"></p>');
});

test('turned off while it waits, a source that yields reads on to the end', () => {
  const source = new HtmlSource();
  source.setScripting(true);
  source.setYields(true);
  source.setSource('<script></script><p id="b"></p>', true);
  assert.ok(source.held);
  assert.ok(source.setYields(false));
  assert.strictEqual(source.held, null);
  assert.ok(source.complete);
  assert.ok(findById(source.document, 'b'));
});

test('the document reports its stylesheets, scripts and resources in one pass', () => {
  const source = new HtmlSource();
  source.setSource(
    '<title>T</title><style>p{color:red}</style>' +
      '<link rel="stylesheet" href="a.css"><script src="b.js"></script>' +
      '<img src="c.png">',
    true,
  );
  const facts = source.facts();
  assert.strictEqual(facts.title, 'T');
  assert.strictEqual(facts.sheets.length, 2);
  assert.strictEqual(facts.sheets[0].kind, 'inline');
  assert.strictEqual(facts.sheets[1].kind, 'link');
  assert.strictEqual(facts.scripts.length, 1);
  // the stylesheet link and the image are both resources
  assert.strictEqual(facts.resources.length, 2);
});

test('a row put in or taken out keeps the scan, and one that holds what it reads does not', () => {
  // a list a page's script fills a row at a time scanned the whole
  // document at each row (TodoMVC's, Speedometer's)
  const source = new HtmlSource();
  source.setSource(
    '<style>li{color:red}</style><ul id="list"><li>one</li></ul>',
    true,
  );
  const list = source.document.children.find(
    (n): n is Element => (n as Element).attribs?.id === 'list',
  )!;
  const put = (child: Element): void => {
    appendChild(list, child);
    source.touch(true, [
      {
        type: 'childList',
        target: list,
        addedNodes: [child],
        removedNodes: [],
      },
    ]);
  };
  const facts = source.facts();
  put(createElement('li', {}, [createElement('span')]));
  assert.strictEqual(source.facts(), facts, 'a row of nothing it reads');
  const img = createElement('img', { src: 'x.png' });
  put(createElement('li', {}, [img]));
  const after = source.facts();
  assert.notStrictEqual(after, facts, 'a row with an image in it');
  assert.ok(after.resources.includes(img));
  put(createElement('style', {}, []));
  assert.strictEqual(source.facts().sheets.length, 2, 'a sheet put in');
  // and a checkbox ticked, which is no image button
  const box = createElement('input', { type: 'checkbox' });
  put(box);
  const ticked = source.facts();
  const tell = (name: string): void =>
    source.touch(true, [
      { type: 'attributes', target: box, attributeName: name },
    ]);
  box.attribs.checked = '';
  tell('checked');
  assert.strictEqual(source.facts(), ticked, 'a checkbox ticked');
  box.attribs.type = 'image';
  box.attribs.src = 'b.png';
  tell('type');
  assert.ok(source.facts().resources.includes(box), 'an image button');
});

test("a <template>'s content is none of the document's: no sheet, script, resource, title or base", () => {
  // an inert fragment (HTML 4.12.3), out of the document until a script
  // stamps it in; the walk goes on past it
  const source = new HtmlSource();
  source.setSource(
    '<template><title>Inert</title><base href="http://inert.test/">' +
      '<style>p{color:red}</style><link rel="stylesheet" href="inert.css">' +
      '<script src="inert.js"></script><img src="inert.png">' +
      '<template><img src="deeper.png"></template></template>' +
      '<title>T</title><style>p{color:blue}</style><img src="c.png">',
    true,
  );
  const facts = source.facts();
  assert.strictEqual(facts.title, 'T');
  assert.strictEqual(facts.base, null);
  assert.deepStrictEqual(
    facts.sheets.map((s) => (s.kind === 'inline' ? s.text : s.href)),
    ['p{color:blue}'],
  );
  assert.strictEqual(facts.scripts.length, 0);
  assert.deepStrictEqual(
    facts.resources.map((el) => el.attribs.src),
    ['c.png'],
  );
});

metric(
  "a <template>'s <style> styles nothing, and nothing in it is asked for",
  async () => {
    const asked: string[] = [];
    const scripts: (string | null)[] = [];
    const { node } = await render(
      '<style>p { color: #00ff00 }</style>' +
        '<template><style>p { color: #ff0000 }</style>' +
        '<link rel="stylesheet" href="inert.css"><img src="inert.png">' +
        '<script src="inert.js"></script></template>' +
        '<p id="p">text</p><img src="shown.png">',
      400,
      {
        onResource: (r: { url: string }) => {
          asked.push(r.url);
          return null;
        },
        onScript: (s: { src: string | null }) => scripts.push(s.src),
      },
    );
    const p = boxOf(view(node), 'p') as LaidBox & { style: { color: string } };
    assert.strictEqual(p.style.color, '#00ff00');
    assert.deepStrictEqual(asked, ['shown.png']);
    assert.deepStrictEqual(scripts, []);
  },
);

/** A parsed document's elements, and its text that is not white space. */
function shapeOf(markup: string): string {
  const source = new HtmlSource();
  source.setSource(markup, true);
  type N = { name?: string; children?: N[]; data?: string };
  const walk = (nodes: N[]): string =>
    nodes
      .map((n) =>
        n.name !== undefined
          ? `${n.name}(${walk(n.children ?? [])})`
          : (n.data ?? '').trim(),
      )
      .filter(Boolean)
      .join(' ');
  return walk(source.document.children as unknown as N[]);
}

test("a written <html> holds its content in a body, as HTML's parser has it", () => {
  // htmlparser2 puts content where it stands. The root box stood in for a
  // body around the `<html>`, so a first paragraph's margin stood below
  // the body's, 8px lower than the same page with its `<body>` written.
  assert.strictEqual(
    shapeOf('<html><title>t</title><p>a</p></html>'),
    'html(head(title(t)) body(p(a)))',
    'the first thing that is not head content opens it',
  );
  assert.strictEqual(
    shapeOf('<html>hi</html>'),
    'html(head() body(hi))',
    'text too',
  );
  assert.strictEqual(
    shapeOf('<html><body><p>a</p></body><p>b</p></html><div>c</div>'),
    'html(head() body(p(a) p(b) div(c)))',
    'what comes after the body ends goes back into it',
  );
  assert.strictEqual(
    shapeOf('<html><p>a</p><body class="x"><p>b</p></body></html>'),
    'html(head() body(p(a) p(b)))',
    'and a second body is its attributes, on the first',
  );
  // with no `<html>`, a body written after content takes that content in
  assert.strictEqual(
    shapeOf('<title>t</title><p>a</p><body><div>b</div></body>'),
    'title(t) body(p(a) div(b))',
  );
  // and a fragment is left as it was written
  assert.strictEqual(shapeOf('<p>a</p>b'), 'p(a) b');
});

test("an <html>, a <head> and a doctype inside the document are no nodes, as HTML's parser has them", () => {
  // WordPress saves a post through PHP's DOM, which writes a whole document
  // round it: on github.blog an `<html>` inside the article's column held
  // its blocks, and `.is-layout-constrained > *` reached none of them, so
  // a table's figure kept the 40px side margins Chrome's has taken away.
  // Chrome 154 builds each of these trees.
  const markup =
    '<!doctype html><html lang="en"><body class="a"><section>' +
    '<!DOCTYPE html PUBLIC "x"><html lang="fr" data-x="1">' +
    '<body class="b" id="i"><p>a</p><figure>f</figure></body></html>' +
    '<p>b</p></section></body></html>';
  assert.strictEqual(
    shapeOf(markup),
    '!doctype() html(head() body(section(p(a) figure(f) p(b))))',
  );
  // and their attributes go on the ones there are, where those have none
  const source = new HtmlSource();
  source.setSource(markup, true);
  type E = { name?: string; attribs?: Record<string, string>; children?: E[] };
  const html = (source.document.children as unknown as E[]).find(
    (n) => n.name === 'html',
  )!;
  const body = html.children!.find((n) => n.name === 'body')!;
  assert.deepStrictEqual(html.attribs, { lang: 'en', 'data-x': '1' });
  assert.deepStrictEqual(body.attribs, { class: 'a', id: 'i' });
  assert.strictEqual(
    shapeOf(
      '<!doctype html><html><head></head><body><div><head><title>t</title>' +
        '</head><p>a</p></div></body></html>',
    ),
    '!doctype() html(head() body(div(title(t) p(a))))',
    'a head once the head is behind it',
  );
  assert.strictEqual(
    shapeOf(
      '<!doctype html><html><body><div><html><p>a</p></div><p>b</p></body></html>',
    ),
    '!doctype() html(head() body(div(p(a)) p(b)))',
    'one never closed, closed with what holds it',
  );
});

test("a written <html> has the head HTML's parser implies, round the head content it starts with", () => {
  // Acid3 writes an `<html>` and no `<head>`, and styles its coloured
  // boxes through `:first-child + * .buckets p`: the body after the head
  assert.strictEqual(
    shapeOf(
      '<html><meta charset="x"><title>t</title><style>p{}</style>' +
        '<script>s</script><p>a</p></html>',
    ),
    'html(head(meta() title(t) style(p{}) script(s)) body(p(a)))',
  );
  assert.strictEqual(
    shapeOf('<html><head><title>t</title></head><body>b</body></html>'),
    'html(head(title(t)) body(b))',
    'a written one is the head',
  );
  assert.strictEqual(
    shapeOf('<html><body><p>a</p></body></html>'),
    'html(head() body(p(a)))',
    'and one is implied with nothing in it',
  );
  assert.strictEqual(
    shapeOf('<html><title>t</title></html>'),
    'html(head(title(t)) body())',
    'and closed with what holds it, before the body a document has',
  );
  assert.strictEqual(
    shapeOf('<title>t</title><p>a</p>'),
    'title(t) p(a)',
    'a fragment is left as it was written',
  );
});

test("a source with a doctype is a document, its <html>, head and body written or implied as HTML's parser has them", () => {
  // WPT's tests start `<!doctype html><title>` and write none of the
  // three: `document.head` was null, `document.body` the first element,
  // and `:root` the `<title>` (HTML 13.2.6.4.1 to 13.2.6.4.6)
  assert.strictEqual(
    shapeOf('<!doctype html><title>t</title><script>s</script><div>d</div>'),
    '!doctype() html(head(title(t) script(s)) body(div(d)))',
  );
  assert.strictEqual(
    shapeOf('<!DOCTYPE html>text'),
    '!doctype() html(head() body(text))',
    'text opens the body too',
  );
  assert.strictEqual(
    shapeOf('<!doctype html>'),
    '!doctype() html(head() body())',
    'and an empty document has all three',
  );
  assert.strictEqual(
    shapeOf('<!doctype html><head><title>t</title></head><p>a</p>'),
    '!doctype() html(head(title(t)) body(p(a)))',
    'a written head is the head',
  );
  assert.strictEqual(
    shapeOf('<!doctype html><title>t</title><body class="x"><p>a</p></body>'),
    '!doctype() html(head(title(t)) body(p(a)))',
    'and a written body the body',
  );
  assert.strictEqual(
    shapeOf('<!doctype html><!-- c --><html lang="en"><p>a</p></html>'),
    '!doctype() c html(head() body(p(a)))',
    'and a written html the html, after a comment',
  );
  // a written html after the head content it implied is its attributes,
  // and what follows the head is the body's: WPT's long tests start
  // `<meta name="timeout" content="long"><html class="reftest-wait">`
  assert.strictEqual(
    shapeOf(
      '<!doctype html><meta name="t" content="long"><html class="w">' +
        '<title>t</title><div>d</div>',
    ),
    '!doctype() html(head(meta() title(t)) body(div(d)))',
    'and a written html after an implied one is no element',
  );
  assert.strictEqual(
    shapeOf(
      '<!doctype html><html><title>t</title><head><style></style></head>' +
        '<body><p>a</p></body></html>',
    ),
    '!doctype() html(head(title(t) style()) body(p(a)))',
    'and a written head after an implied one is no element, its end tag closing it',
  );
  assert.strictEqual(
    shapeOf(
      '<!doctype html><meta name="t"><html class="w"><div>d</div></body></html><p>b</p>',
    ),
    '!doctype() html(head(meta()) body(div(d) p(b)))',
    'and what comes after the end tags is the body',
  );
  // a source with no doctype is a fragment, as it always was
  assert.strictEqual(shapeOf('<title>t</title><p>a</p>'), 'title(t) p(a)');
});

test("a table's rows go in the row group and the row HTML's parser implies", () => {
  // htmlparser2 opens none, so a table's rows were its children, and
  // `table.tBodies`, `tbody > tr` and a walk of the tree found another
  // tree than a browser's
  assert.strictEqual(
    shapeOf('<table><tr><td>a</td></tr><tr><td>b</td></tr></table>'),
    'table(tbody(tr(td(a)) tr(td(b))))',
    'one tbody, for both rows',
  );
  assert.strictEqual(
    shapeOf('<table><td>a<td>b</table>'),
    'table(tbody(tr(td(a) td(b))))',
    'a cell opens the row as well',
  );
  assert.strictEqual(
    shapeOf('<table><thead><th>h</th></thead><tbody><td>c</tbody></table>'),
    'table(thead(tr(th(h))) tbody(tr(td(c))))',
    'a written section is used, a row opened in it',
  );
  assert.strictEqual(
    shapeOf('<table><col><tr><td>x</table>'),
    'table(colgroup(col()) tbody(tr(td(x))))',
    'a column opens its group',
  );
  // and an end tag closes what was implied: Acid3's table ends its body
  // from inside a cell, and the space after it is the table's
  const [table] = parseFragment(
    '<table><tr><td><p></tbody> </table>',
  ) as Element[];
  assert.strictEqual(
    table.children
      .map(
        (k) =>
          (k as Element).name ??
          JSON.stringify((k as unknown as { data: string }).data),
      )
      .join(' '),
    'tbody " "',
  );
  // nothing is implied in SVG, whose names these are not
  assert.strictEqual(shapeOf('<svg><tr><td></td></tr></svg>'), 'svg(tr(td()))');
});

/** What Chromium, Firefox and WebKit each make of `innerHTML` in a body
 *  (`DOMParser`), element by element: every row here is theirs. */
test('a start tag that ends foreign content closes it, and what comes after is HTML', () => {
  for (const [markup, shape] of [
    ['<svg><g><div><link></div></g></svg>', 'svg(g()) div(link())'],
    ['<svg><g><div></div><link></g></svg>', 'svg(g()) div() link()'],
    ['<svg><p>x</p><link></svg>', 'svg() p(x) link()'],
    ['<svg><g><meta><rect></rect></g></svg>', 'svg(g()) meta() rect()'],
    ['<svg><table><tr><td>x</table></svg>', 'svg() table(tbody(tr(td(x))))'],
    ['<svg><br><rect></rect></svg>', 'svg() br() rect()'],
    ['<svg><text>a<span>b</span>c</text></svg>', 'svg(text(a)) span(b) c'],
    ['<math><mrow><p>x</p></mrow></math>', 'math(mrow()) p(x)'],
    ['<p>a<svg><div>b</div></svg>', 'p(a svg()) div(b)'],
    // as far as the nearest integration point, and no further
    [
      '<svg><foreignObject><svg><div></div></svg></foreignObject></svg>',
      'svg(foreignObject(svg() div()))',
    ],
    // where it is HTML's already there is nothing to end
    [
      '<svg><foreignObject><div></div><rect></rect></foreignObject><rect></rect></svg>',
      'svg(foreignObject(div() rect()) rect())',
    ],
    [
      '<svg><title><b>x</b></title><rect></rect></svg>',
      'svg(title(b(x)) rect())',
    ],
    ['<math><mi><p>x</p></mi></math>', 'math(mi(p(x)))'],
    // and these are names foreign content may have
    ['<svg><a><font>x</font><tr></tr></a></svg>', 'svg(a(font(x) tr()))'],
  ]) {
    assert.strictEqual(shapeOf(markup), shape, markup);
  }
  // every name that does, and some a reading of the list would add
  for (const name of (
    'b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 ' +
    'h5 h6 head hr i img li listing menu meta nobr ol p pre ruby s small ' +
    'span strike strong sub sup table tt u ul var'
  ).split(' ')) {
    for (const root of ['svg', 'math']) {
      assert.ok(
        shapeOf(`<body><${root}><g><${name}>`).includes(`${root}(g())`),
        `<${name}> stayed in ${root}`,
      );
    }
  }
  for (const name of 'a dir font form input section tr'.split(' ')) {
    assert.ok(
      !shapeOf(`<body><svg><g><${name}>`).includes('svg(g())'),
      `<${name}> ended the drawing`,
    );
  }
});

const SVG = 'http://www.w3.org/2000/svg';
const MATHML = 'http://www.w3.org/1998/Math/MathML';

test('a <link> and a <base> are in the namespace HTML’s parser reads them in, and only an HTML one is the document’s', () => {
  // no walk up the tree says this: all three engines have a `<link>` a
  // script puts in a drawing as a sheet, and the parser's as no sheet
  const link = 'id="t" rel="stylesheet" href="s.css"';
  for (const [markup, namespace] of [
    [`<svg><link ${link}></svg>`, SVG],
    [`<svg><g><a><link ${link}></a></g></svg>`, SVG],
    [`<svg><foreignObject></foreignObject><link ${link}></svg>`, SVG],
    [
      `<svg><foreignObject><svg><link ${link}></svg></foreignObject></svg>`,
      SVG,
    ],
    [`<svg><foreignObject><link ${link}></foreignObject></svg>`, undefined],
    [
      `<svg><foreignObject><div><link ${link}></div></foreignObject></svg>`,
      undefined,
    ],
    [`<svg><title><link ${link}></title></svg>`, undefined],
    [`<svg><desc><link ${link}></desc></svg>`, undefined],
    // SVG's integration points are not MathML's, nor the other way round
    [`<svg><mi><link ${link}></mi></svg>`, SVG],
    [`<svg><annotation-xml encoding="text/html"><link ${link}></svg>`, SVG],
    [`<math><link ${link}></math>`, MATHML],
    [`<math><mrow><link ${link}></mrow></math>`, MATHML],
    [`<math><title><link ${link}></title></math>`, MATHML],
    [`<math><mi><link ${link}></mi></math>`, undefined],
    [`<math><mtext><link ${link}></mtext></math>`, undefined],
    [`<math><annotation-xml><link ${link}></annotation-xml></math>`, MATHML],
    [
      `<math><annotation-xml encoding="MathML-Content"><link ${link}></annotation-xml></math>`,
      MATHML,
    ],
    [
      `<math><annotation-xml encoding="TEXT/HTML"><link ${link}></annotation-xml></math>`,
      undefined,
    ],
    [
      `<math><annotation-xml encoding="application/xhtml+xml"><link ${link}></annotation-xml></math>`,
      undefined,
    ],
    // what ended the drawing leaves it behind
    [`<svg><p></p><link ${link}></svg>`, undefined],
    [`<svg><meta><link ${link}></svg>`, undefined],
    [`<link ${link}>`, undefined],
  ] as const) {
    const source = new HtmlSource();
    source.setSource(markup, true);
    const el = findById(source.document, 't')!;
    assert.strictEqual(el.namespace, namespace, markup);
    const { sheets, resources } = source.facts();
    const expected = namespace === undefined ? 1 : 0;
    assert.strictEqual(sheets.length, expected, `${markup}: its sheet`);
    assert.strictEqual(resources.length, expected, `${markup}: what is asked`);
  }
  const baseOf = (markup: string): string | null => {
    const source = new HtmlSource();
    source.setSource(markup, true);
    return source.facts().base;
  };
  assert.strictEqual(baseOf('<svg><g><base href="/b/"></g></svg>'), null);
  assert.strictEqual(baseOf('<math><base href="/b/"></math>'), null);
  assert.strictEqual(
    baseOf('<svg><foreignObject><base href="/b/"></foreignObject></svg>'),
    '/b/',
  );
  assert.strictEqual(
    baseOf('<svg><g><base href="/b/"></g></svg><base href="/c/">'),
    '/c/',
    'the first that is HTML’s',
  );
  // a `<style>` is SVG's as well, and stays a sheet
  const styled = new HtmlSource();
  styled.setSource('<svg><g><style>rect{fill:blue}</style></g></svg>', true);
  assert.strictEqual(styled.facts().sheets.length, 1);
  // and a preload of a sheet is a `<link>`'s to ask for as well
  const preload = new HtmlSource();
  preload.setSource(
    '<svg><link rel="preload" as="style" href="s.css"></svg>',
    true,
  );
  assert.strictEqual(preload.facts().resources.length, 0);
});

test('a name HTML has is in the namespace HTML’s parser reads it in, and the scan takes what is another language’s for no HTML element', () => {
  // every value here is what Chromium, Firefox and WebKit each answer
  const factsOf = (markup: string) => {
    const source = new HtmlSource();
    source.setSource(markup, true);
    return { source, facts: source.facts() };
  };
  const marked = (markup: string) =>
    findById(factsOf(markup).source.document, 't')!.namespace;
  const NAMES = [
    'title id="t"',
    'object id="t" data="o.png"',
    'input id="t" type="image" src="i.png"',
    'video id="t" poster="v.png"',
    'image id="t" src="m.png"',
  ];
  for (const name of NAMES) {
    const tag = `<${name}></${name.split(' ')[0]}>`;
    assert.strictEqual(marked(`<svg>${tag}</svg>`), SVG, tag);
    assert.strictEqual(marked(`<svg><g>${tag}</g></svg>`), SVG, tag);
    assert.strictEqual(marked(`<math>${tag}</math>`), MATHML, tag);
    assert.strictEqual(marked(`<math><mrow>${tag}</mrow></math>`), MATHML, tag);
    for (const html of [
      tag,
      `<svg><foreignObject>${tag}</foreignObject></svg>`,
      `<svg><desc>${tag}</desc></svg>`,
      `<math><mtext>${tag}</mtext></math>`,
      `<math><annotation-xml encoding="text/html">${tag}</annotation-xml></math>`,
    ]) {
      assert.strictEqual(marked(html), undefined, html);
    }
  }
  // SVG has both of these, so what says is MathML's alone
  for (const tag of ['<style id="t"></style>', '<script id="t"></script>']) {
    assert.strictEqual(marked(`<svg><g>${tag}</g></svg>`), undefined, tag);
    assert.strictEqual(marked(`<math>${tag}</math>`), MATHML, tag);
    assert.strictEqual(marked(`<math><mi>${tag}</mi></math>`), undefined, tag);
  }

  const titleOf = (markup: string) => factsOf(markup).facts.title;
  for (const [markup, title] of [
    ['<svg><title>drawn</title></svg>', null],
    ['<svg><g><title>drawn</title></g></svg>', null],
    ['<svg><title>drawn</title></svg><title>real</title>', 'real'],
    ['<title>real</title><svg><title>drawn</title></svg>', 'real'],
    ['<svg><desc><title>desc</title></desc></svg>', 'desc'],
    ['<svg><foreignObject><title>fo</title></foreignObject></svg>', 'fo'],
    ['<math><title>m</title></math>', null],
    ['<math><mtext><title>mt</title></mtext></math>', 'mt'],
    [
      '<math><annotation-xml encoding="text/html"><title>ax</title></annotation-xml></math>',
      'ax',
    ],
    ['<math><annotation-xml><title>ax</title></annotation-xml></math>', null],
  ] as const) {
    assert.strictEqual(titleOf(markup), title, markup);
  }

  const askedBy = (markup: string) =>
    factsOf(markup).facts.resources.map((el) => el.name);
  for (const asked of [
    '<object data="o.png"></object>',
    '<input type="image" src="i.png">',
    '<video poster="v.png"></video>',
  ]) {
    const name = /\w+/.exec(asked)![0];
    assert.deepStrictEqual(askedBy(`<svg>${asked}</svg>`), [], asked);
    assert.deepStrictEqual(askedBy(`<math>${asked}</math>`), [], asked);
    assert.deepStrictEqual(
      askedBy(`<svg><foreignObject>${asked}</foreignObject></svg>`),
      [name],
      asked,
    );
    assert.deepStrictEqual(askedBy(asked), [name], asked);
  }
  // an `<image>` is an `<img>` in HTML, a drawing's reads no `src`, and
  // MathML has none
  assert.deepStrictEqual(askedBy('<image src="m.png"></image>'), ['img']);
  assert.deepStrictEqual(askedBy('<svg><image src="m.png"></image></svg>'), []);
  assert.deepStrictEqual(
    askedBy('<math><image src="m.png"></image></math>'),
    [],
  );

  const sheetsIn = (markup: string) => factsOf(markup).facts.sheets.length;
  const scriptsIn = (markup: string) => factsOf(markup).facts.scripts.length;
  const STYLE = '<style>p{color:red}</style>';
  const SCRIPT = '<script>ran()</script>';
  assert.strictEqual(sheetsIn(`<math>${STYLE}</math>`), 0);
  assert.strictEqual(sheetsIn(`<svg>${STYLE}</svg>`), 1);
  assert.strictEqual(sheetsIn(`<math><mtext>${STYLE}</mtext></math>`), 1);
  assert.strictEqual(scriptsIn(`<math>${SCRIPT}</math>`), 0);
  assert.strictEqual(scriptsIn(`<svg>${SCRIPT}</svg>`), 1);
  assert.strictEqual(scriptsIn(`<math><mtext>${SCRIPT}</mtext></math>`), 1);
});

test('an <svg> in a <math> is MathML’s and what it holds with it, and the other way round, where a language’s own point takes it back to HTML', () => {
  // every value here is what Chromium, Firefox and WebKit each answer
  const factsOf = (markup: string) => {
    const source = new HtmlSource();
    source.setSource(markup, true);
    return source.facts();
  };
  const TITLE = '<title>x</title>';
  for (const [markup, title] of [
    [`<math><svg>${TITLE}</svg></math>`, null],
    [`<math><svg><foreignObject>${TITLE}</foreignObject></svg></math>`, null],
    [`<svg><math>${TITLE}</math></svg>`, null],
    [`<svg><math><mi>${TITLE}</mi></math></svg>`, null],
    // an `<annotation-xml>` takes an `<svg>` for one
    [
      `<math><annotation-xml><svg><foreignObject>${TITLE}</foreignObject></svg></annotation-xml></math>`,
      'x',
    ],
    [
      `<math><mtext><svg><foreignObject>${TITLE}</foreignObject></svg></mtext></math>`,
      'x',
    ],
    [
      `<svg><foreignObject><math><mi>${TITLE}</mi></math></foreignObject></svg>`,
      'x',
    ],
  ] as const) {
    assert.strictEqual(factsOf(markup).title, title, markup);
  }
  assert.strictEqual(
    factsOf('<math><svg><script>ran()</script></svg></math>').scripts.length,
    0,
    'a script in it does not run',
  );
  assert.strictEqual(
    factsOf('<math><annotation-xml><svg><script>ran()</script></svg>').scripts
      .length,
    1,
  );
});

/**
 * Each table below is what Chromium, Firefox and WebKit make of the markup
 * with `DOMParser`, written out from what they answered. An `<x-m>` says where
 * an end tag left the parser, and in a table a `<style>`, which HTML puts
 * where it stands.
 */
/**
 * A source parsed as a document (`setDocument`), written as the engines'
 * `DOMParser` writes theirs here: a namespace's prefix, the attributes,
 * each text and comment, with adjacent texts as one. Each row's expected
 * tree is what Chrome, Firefox and Safari make of the markup, copied from
 * them.
 */
function documentShape(markup: string, scripting = false): string {
  const source = new HtmlSource();
  source.setScripting(scripting);
  source.setDocument(true);
  source.setSource(markup, true);
  return documentShapeOf(source.document.children);
}

function documentShapeOf(nodes: readonly ChildNode[]): string {
  type N = {
    type: string;
    name?: string;
    data?: string;
    attribs?: Record<string, string>;
    children?: N[];
  };
  const kids = (list: readonly N[]): N[] => {
    const out: N[] = [];
    for (const kid of list) {
      if (kid.type === 'text') {
        if (!kid.data) continue;
        const last = out[out.length - 1];
        if (last?.type === 'text') {
          out[out.length - 1] = { type: 'text', data: last.data + kid.data! };
        } else out.push({ type: 'text', data: kid.data });
      } else out.push(kid);
    }
    return out;
  };
  const write = (n: N): string => {
    if (n.type === 'text') return JSON.stringify(n.data);
    if (n.type === 'comment') return '#' + JSON.stringify(n.data);
    if (n.name === undefined || n.name.startsWith('!')) return '';
    const ns = namespaceOf(n as unknown as Element);
    const prefix = ns.endsWith('/svg')
      ? 's:'
      : ns.endsWith('MathML')
        ? 'm:'
        : '';
    const attrs = Object.keys(n.attribs ?? {})
      .map((key) => `${key}=${n.attribs![key]}`)
      .sort()
      .join(',');
    return `${prefix}${n.name}${attrs ? `[${attrs}]` : ''}(${kids(
      n.children ?? [],
    )
      .map(write)
      .filter(Boolean)
      .join(' ')})`;
  };
  return kids(nodes as unknown as N[])
    .map(write)
    .filter(Boolean)
    .join(' ');
}

function documentHolds(rows: readonly (readonly [string, string])[]): void {
  for (const [markup, shape] of rows) {
    assert.strictEqual(documentShape(markup), shape, JSON.stringify(markup));
  }
}

test('a source asked to be a document is one, its head there for what comes after it, whatever it starts with', () => {
  assert.strictEqual(
    documentShape('<title>t</title><p>a'),
    'html(head(title("t")) body(p("a")))',
  );
  assert.strictEqual(documentShape(''), 'html(head() body())');
  // a stream has its head from the start, before the body is in
  const source = new HtmlSource();
  source.setDocument(true);
  source.setSource('<title>t</title><script>', false);
  assert.strictEqual(
    documentShapeOf(source.document.children),
    'html(head(title("t") script()))',
  );
  source.setSource('<title>t</title><script></script><p>a', true);
  assert.strictEqual(
    documentShapeOf(source.document.children),
    'html(head(title("t") script()) body(p("a")))',
  );
  // and a fragment is left one where nothing asks
  assert.strictEqual(shapeOf('<title>t</title><p>a'), 'title(t) p(a)');
});

test('a frameset takes the body’s place while nothing has been put in the body, and holds frames alone', () => {
  documentHolds([
    [
      '<!doctype html><frameset></frameset></html>x z',
      'html(head() frameset() " ")',
    ],
    // text in a drawing keeps the frameset out, where a NULL in it does not
    [
      '<!doctype html><svg>x</svg><frameset><frame></frameset>',
      'html(head() body(s:svg("x")))',
    ],
    [
      '<!doctype html><svg>\u0000</svg><frameset><frame></frameset>',
      'html(head() frameset(frame()))',
    ],
    // a tag a frameset ignores reads none of what follows as raw text
    [
      '<!doctype html><frameset><frame><textarea>x<frame></frameset>z',
      'html(head() frameset(frame() frame()))',
    ],
    [
      '<!doctype html><body><frameset><frame></frameset>',
      'html(head() body())',
    ],
    [
      '<!doctype html><p>x</p><frameset><frame></frameset>',
      'html(head() body(p("x")))',
    ],
    // white space and comments stay, and nothing else
    [
      '<!doctype html><frameset><frame> x <!--c--></frameset> <noframes>n</noframes>',
      'html(head() frameset(frame() "  " #"c") " " noframes("n"))',
    ],
  ]);
});

test('a template’s content goes on in the mode its first tag gives it', () => {
  documentHolds([
    // what is not white space a column group ignores, and the space it keeps
    [
      '<!doctype html><template><col>x z</template>',
      'html(head(template(col() " ")) body())',
    ],
    [
      '<!doctype html><template><tr><td>a</td></tr><tr><td>b</template>z',
      'html(head(template(tr(td("a")) tr(td("b")))) body("z"))',
    ],
    [
      '<!doctype html><template><col><col></template>z',
      'html(head(template(col() col())) body("z"))',
    ],
    [
      '<!doctype html><template><td>a</td><caption>c</template>z',
      'html(head(template(td("a") "c")) body("z"))',
    ],
    [
      '<!doctype html><template><div>a<td>b</template>z',
      'html(head(template(div("ab"))) body("z"))',
    ],
  ]);
});

test('a document with no doctype, or an old one, is in quirks mode, where a <table> ends no <p>', () => {
  documentHolds([
    [
      '<p><table><tr><td>x</table>y',
      'html(head() body(p(table(tbody(tr(td("x")))) "y")))',
    ],
    [
      '<!doctype html><p><table><tr><td>x</table>y',
      'html(head() body(p() table(tbody(tr(td("x")))) "y"))',
    ],
    [
      '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.0 Transitional//EN"><p><table>x',
      'html(head() body(p("x" table())))',
    ],
    // limited quirks is no quirks for this
    [
      '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "x"><p><table>x',
      'html(head() body(p() "x" table()))',
    ],
  ]);
});

test('a head ends at what is no head content, written or not, and head content after it goes back in', () => {
  documentHolds([
    [
      '<!doctype html><head>x<title>t</title>',
      'html(head() body("x" title("t")))',
    ],
    [
      '<!doctype html><head></head> x<title>t</title>',
      'html(head() " " body("x" title("t")))',
    ],
    [
      '<!doctype html><head><title>t</title></head><meta>z',
      'html(head(title("t") meta()) body("z"))',
    ],
  ]);
});

test('raw text ends with the input, and the document goes on to its body', () => {
  documentHolds([
    ['<!doctype html><script>a', 'html(head(script("a")) body())'],
    ['<!doctype html><title>a', 'html(head(title("a")) body())'],
    ['<!doctype html><body><textarea>a', 'html(head() body(textarea("a")))'],
  ]);
});

test("a script's text is escaped by `<!--` and again by `<script` in it, an end tag reads its attributes, and one the input ends in is dropped", () => {
  // HTML 13.2.5.15 to 13.2.5.33 (html5lib's scriptdata01 and tests16)
  documentHolds([
    // escaped twice, the first `</script>` ends nothing
    [
      '<!doctype html><script><!--<script>-></script>--></script>Q',
      'html(head(script("<!--<script>-></script>-->")) body("Q"))',
    ],
    // escaped once, it ends the element
    [
      '<!doctype html><script><!--a</script>Q',
      'html(head(script("<!--a")) body("Q"))',
    ],
    // `-->` ends the escape, and the second `</script` ends the double one
    [
      '<!doctype html><script><!--<script </script </script>Q',
      'html(head(script("<!--<script </script ")) body("Q"))',
    ],
    [
      '<!doctype html><script><!--<script>--></script>Q',
      'html(head(script("<!--<script>-->")) body("Q"))',
    ],
    // a quoted `>` in an end tag's attributes ends no tag
    [
      '<!doctype html>F<script></script a=">" b>Q',
      'html(head() body("F" script() "Q"))',
    ],
    // an end tag the input ends in is no text
    ['<!doctype html><script></script ', 'html(head(script()) body())'],
    [
      '<!doctype html><script><!--<script --></script/',
      'html(head(script("<!--<script -->")) body())',
    ],
  ]);
});

test('the formatting elements open in a cell, a select or a drawing’s title are theirs', () => {
  documentHolds([
    // the list keeps three alike after its last marker, and lets the
    // earliest go for a fourth
    [
      '<!doctype html><p><b><b><b><b><p>x',
      'html(head() body(p(b(b(b(b())))) p(b(b(b("x"))))))',
    ],
    [
      '<!doctype html><p><b class=a><b class=b><b class=a><b class=a><b class=a><p>x',
      'html(head() body(p(b[class=a](b[class=b](b[class=a](b[class=a](b[class=a]()))))) p(b[class=b](b[class=a](b[class=a](b[class=a]("x")))))))',
    ],
    [
      '<!doctype html><select><option>a<option>b</select>z',
      'html(head() body(select(option("a") option("b")) "z"))',
    ],
    [
      '<!doctype html><table><td><select><td>x</table>',
      'html(head() body(table(tbody(tr(td(select()) td("x"))))))',
    ],
    [
      '<!doctype html><svg><title><b>x</b></title><g>y</g></svg>',
      'html(head() body(s:svg(s:title(b("x")) s:g("y"))))',
    ],
    // an <a> in a table ends the one outside it, which a </a> in it would not reach
    [
      '<!doctype html><a href=1>x<table><a href=2>y</table>z',
      'html(head() body(a[href=1]("x" a[href=2]("y") table()) a[href=2]("z")))',
    ],
    [
      '<!doctype html><nobr>a<nobr>b<nobr>c',
      'html(head() body(nobr("a") nobr("b") nobr("c")))',
    ],
    [
      '<!doctype html><b>1<p>2</b>3</p>',
      'html(head() body(b("1") p(b("2") "3")))',
    ],
    [
      '<!doctype html><div><b><div>x</b>y',
      'html(head() body(div(b() div(b("x") "y"))))',
    ],
    [
      '<!doctype html><table><tr><td><b>x</td></tr></table>y',
      'html(head() body(table(tbody(tr(td(b("x"))))) "y"))',
    ],
  ]);
});

test('a <noscript> holds text where scripts run, and markup where they do not', () => {
  // each as the engines load it as a page, with scripting on
  for (const [markup, shape] of [
    [
      '<!doctype html><head><noscript><img src=x><p>a</p></noscript></head><body>b',
      'html(head(noscript("<img src=x><p>a</p>")) body("b"))',
    ],
    [
      '<!doctype html><noscript><iframe></noscript>X',
      'html(head(noscript("<iframe>")) body("X"))',
    ],
    [
      '<!doctype html><p id=s><noscript><strong>A</strong></noscript><span>B</span></p>',
      'html(head() body(p[id=s](noscript("<strong>A</strong>") span("B"))))',
    ],
    [
      '<!doctype html><b><noscript>x</b>y</noscript>z',
      'html(head() body(b(noscript("x</b>y") "z")))',
    ],
  ] as const) {
    assert.strictEqual(documentShape(markup, true), shape, markup);
  }
  // and with it off, as `DOMParser` reads one, the head keeps what is head
  // content of it and the body takes the rest
  assert.strictEqual(
    documentShape(
      '<!doctype html><head><noscript><link><img src=x></noscript></head><body>b',
    ),
    'html(head(noscript(link())) body(img[src=x]() "b"))',
  );
});

test('a carriage return is a line feed, alone or before one, across chunks as within one', () => {
  documentHolds([
    ['<!doctype html>a\r\nb\rc\r', 'html(head() body("a\\nb\\nc\\n"))'],
    ['<!doctype html><pre>\r\nx</pre>', 'html(head() body(pre("x")))'],
  ]);
  const source = new HtmlSource();
  source.setDocument(true);
  source.setSource('<!doctype html>a\r', false);
  source.setSource('<!doctype html>a\r\nb', true);
  assert.strictEqual(
    documentShapeOf(source.document.children),
    'html(head() body("a\\nb"))',
  );
});

function holds(rows: readonly (readonly [string, string])[]): void {
  for (const [markup, shape] of rows) {
    assert.strictEqual(shapeOf(markup), shape, markup);
  }
}

test('an integration point is one in its own language, where what it holds is read as HTML', () => {
  holds([
    ['<svg><mi><img></mi></svg>', 'svg(mi()) img()'],
    ['<svg><mi><image></image></mi></svg>', 'svg(mi(image()))'],
    ['<svg><mtext><div></div></mtext></svg>', 'svg(mtext()) div()'],
    ['<svg><mo><p>x</p></mo></svg>', 'svg(mo()) p(x)'],
    [
      '<svg><annotation-xml><img></annotation-xml></svg>',
      'svg(annotation-xml()) img()',
    ],
    ['<svg><math><mi><div></div></mi></math></svg>', 'svg(math(mi())) div()'],
    [
      '<svg><math><annotation-xml encoding="text/html"><div></div></annotation-xml></math></svg>',
      'svg(math(annotation-xml())) div()',
    ],
    ['<math><title><div></div></title></math>', 'math(title()) div()'],
    ['<math><desc><img></desc></math>', 'math(desc()) img()'],
    ['<math><title><b>x</b></title></math>', 'math(title()) b(x)'],
    [
      '<math><foreignObject><div></div></foreignObject></math>',
      'math(foreignobject()) div()',
    ],
    [
      '<math><svg><foreignObject><div></div></foreignObject></svg></math>',
      'math(svg(foreignobject())) div()',
    ],
    [
      '<math><svg><title><img></title></svg></math>',
      'math(svg(title())) img()',
    ],
    [
      '<math><annotation-xml><svg><foreignObject><div></div></foreignObject></svg></annotation-xml></math>',
      'math(annotation-xml(svg(foreignObject(div()))))',
    ],
    [
      '<math><mi><svg><title><div></div></title></svg></mi></math>',
      'math(mi(svg(title(div()))))',
    ],
    [
      '<math><mtext><svg><mi><img></mi></svg></mtext></math>',
      'math(mtext(svg(mi()) img()))',
    ],
    [
      '<math><title><style><b>x</b></style></title></math>',
      'math(title(style())) b(x)',
    ],
    ['<svg><mi><style><g></g></style></mi></svg>', 'svg(mi(style(g())))'],
  ]);
});

test("a MathML text point's <mglyph> and <malignmark> are MathML's, and anything else in it HTML's", () => {
  // html5lib's tests10, as all three engines have it
  documentHolds([
    [
      '<!doctype html><math><mi><mglyph></mglyph></mi><mo><malignmark/><b></b></mo></math>',
      'html(head() body(m:math(m:mi(m:mglyph()) m:mo(m:malignmark() b()))))',
    ],
    // an <mi> in no MathML is no point
    [
      '<!doctype html><svg><mi><mglyph></mglyph></mi></svg>',
      'html(head() body(s:svg(s:mi(s:mglyph()))))',
    ],
  ]);
});

test('an <annotation-xml> holds HTML where its encoding says so, which is known only at the end of its tag', () => {
  holds([
    [
      '<math><annotation-xml><img></annotation-xml></math>',
      'math(annotation-xml()) img()',
    ],
    [
      '<math><annotation-xml encoding="text/html"><img></annotation-xml></math>',
      'math(annotation-xml(img()))',
    ],
    [
      '<math><annotation-xml encoding="TEXT/HTML"><img></annotation-xml></math>',
      'math(annotation-xml(img()))',
    ],
    [
      '<math><annotation-xml encoding="application/xhtml+xml"><div></div></annotation-xml></math>',
      'math(annotation-xml(div()))',
    ],
    [
      '<math><annotation-xml encoding="MathML-Content"><div></div></annotation-xml></math>',
      'math(annotation-xml()) div()',
    ],
    [
      '<svg><annotation-xml encoding="text/html"><div></div></annotation-xml></svg>',
      'svg(annotation-xml()) div()',
    ],
    [
      '<math><annotation-xml encoding="text/html"/><img></math>',
      'math(annotation-xml()) img()',
    ],
    [
      '<math><annotation-xml encoding="text/html"><math><mrow><img></mrow></math></annotation-xml></math>',
      'math(annotation-xml(math(mrow()) img()))',
    ],
  ]);
});

test('a <font> with a color, a face or a size ends foreign content, which is known only at the end of its tag', () => {
  holds([
    [
      '<svg><g><font color="red">x</font><rect></rect></g></svg>',
      'svg(g()) font(x) rect()',
    ],
    ['<svg><g><font face="x">x</font></g></svg>', 'svg(g()) font(x)'],
    ['<svg><g><font size="1">x</font></g></svg>', 'svg(g()) font(x)'],
    ['<svg><g><FONT COLOR=red>x</FONT></g></svg>', 'svg(g()) font(x)'],
    ['<svg><g><font class="x">x</font></g></svg>', 'svg(g(font(x)))'],
    ['<svg><g><font>x</font><rect></rect></g></svg>', 'svg(g(font(x) rect()))'],
    ['<svg><font color="red"/>x<rect></rect></svg>', 'svg() font(x rect())'],
    ['<svg><font/>x</svg>', 'svg(font() x)'],
    [
      '<math><mrow><font size="1">x</font></mrow></math>',
      'math(mrow()) font(x)',
    ],
    ['<math><mi><font size="1">x</font></mi></math>', 'math(mi(font(x)))'],
    [
      '<svg><foreignObject><font color="red">x</font></foreignObject></svg>',
      'svg(foreignObject(font(x)))',
    ],
    ['<p><svg><g><font face="x">y</font></g></svg></p>', 'p(svg(g()) font(y))'],
  ]);
});

test('what HTML implies of a name implies nothing in SVG or MathML', () => {
  holds([
    ['<svg><td><td></td></td></svg>', 'svg(td(td()))'],
    ['<svg><tr><tr></tr></tr></svg>', 'svg(tr(tr()))'],
    ['<svg><a><a>x</a></a></svg>', 'svg(a(a(x)))'],
    [
      '<svg><option><option>x</option></option></svg>',
      'svg(option(option(x)))',
    ],
    ['<svg><button><select></select></button></svg>', 'svg(button(select()))'],
    [
      '<svg><select><textarea></textarea></select></svg>',
      'svg(select(textarea()))',
    ],
    ['<svg><form><form>x</form></form></svg>', 'svg(form(form(x)))'],
    ['<svg><tbody><tbody></tbody></tbody></svg>', 'svg(tbody(tbody()))'],
    ['<math><tr><tr></tr></tr></math>', 'math(tr(tr()))'],
    ['<math><a><a>x</a></a></math>', 'math(a(a(x)))'],
    ['<math><form><form></form></form></math>', 'math(form(form()))'],
  ]);
});

test('a name is void in HTML alone', () => {
  holds([
    ['<svg><input><g></g></input></svg>', 'svg(input(g()))'],
    ['<svg><link><g></g></link></svg>', 'svg(link(g()))'],
    ['<svg><wbr><g></g></svg>', 'svg(wbr(g()))'],
    ['<math><area><mi></mi></area></math>', 'math(area(mi()))'],
    ['<math><input>x</input></math>', 'math(input(x))'],
    ['<svg><input/><g></g></svg>', 'svg(input() g())'],
    ['<svg><link/><g></g></svg>', 'svg(link() g())'],
    [
      '<svg><foreignObject><input><g></g></foreignObject></svg>',
      'svg(foreignObject(input() g()))',
    ],
    [
      '<svg><input><foreignObject></input><x-m></x-m>',
      'svg(input(foreignObject()) x-m())',
    ],
  ]);
});

test('an end tag closes what HTML closes, and HTML ignores it past what its scopes stop at', () => {
  holds([
    [
      '<svg><foreignObject><svg><div></svg><x-m></x-m>',
      'svg(foreignObject(svg() div(x-m())))',
    ],
    [
      '<svg><foreignObject><svg><div></div></svg><x-m></x-m>',
      'svg(foreignObject(svg() div())) x-m()',
    ],
    [
      '<svg><foreignObject><svg><span></svg><x-m></x-m>',
      'svg(foreignObject(svg() span(x-m())))',
    ],
    ['<math><mi><div></mi><x-m></x-m>', 'math(mi(div(x-m())))'],
    ['<math><mi><span></mi><x-m></x-m>', 'math(mi(span(x-m())))'],
    ['<math><mi></mi><x-m></x-m>', 'math(mi() x-m())'],
    ['<math><mtext><svg></mtext><x-m></x-m>', 'math(mtext(svg()) x-m())'],
    ['<math><mrow><mi></mrow><x-m></x-m>', 'math(mrow(mi()) x-m())'],
    ['<svg><g><foreignObject></g><x-m></x-m>', 'svg(g(foreignObject()) x-m())'],
    [
      '<svg><foreignObject><div></foreignObject><x-m></x-m>',
      'svg(foreignObject(div(x-m())))',
    ],
    ['<svg><desc><span></desc><x-m></x-m>', 'svg(desc(span(x-m())))'],
    ['<svg><title><span></title><x-m></x-m>', 'svg(title(span(x-m())))'],
    [
      '<math><annotation-xml encoding="text/html"><div></annotation-xml><x-m></x-m>',
      'math(annotation-xml(div(x-m())))',
    ],
    ['<div><svg><g></div><x-m></x-m>', 'div(svg(g())) x-m()'],
    ['<div><svg><mi></div><x-m></x-m>', 'div(svg(mi())) x-m()'],
    ['<div><math><title></div><x-m></x-m>', 'div(math(title())) x-m()'],
    [
      '<div><svg><foreignObject></div><x-m></x-m>',
      'div(svg(foreignObject(x-m())))',
    ],
    ['<div><svg><desc></div><x-m></x-m>', 'div(svg(desc(x-m())))'],
    ['<div><math><mi></div><x-m></x-m>', 'div(math(mi(x-m())))'],
    [
      '<div><math><annotation-xml></div><x-m></x-m>',
      'div(math(annotation-xml(x-m())))',
    ],
    [
      '<div><math><annotation-xml encoding="text/html"></div><x-m></x-m>',
      'div(math(annotation-xml(x-m())))',
    ],
    [
      '<div><svg><foreignObject><svg></div><x-m></x-m>',
      'div(svg(foreignObject(svg(x-m()))))',
    ],
    [
      '<div><svg><title><svg><g></div><x-m></x-m>',
      'div(svg(title(svg(g(x-m())))))',
    ],
    [
      '<span><svg><foreignObject></span><x-m></x-m>',
      'span(svg(foreignObject(x-m())))',
    ],
    ['<span><svg><g></span><x-m></x-m>', 'span(svg(g())) x-m()'],
    [
      '<div><svg><foreignObject><div></div></div></svg></div><x-m></x-m>',
      'div(svg(foreignObject(div()))) x-m()',
    ],
    ['<svg><clipPath><g></clipPath><x-m></x-m>', 'svg(clipPath(g()) x-m())'],
    ['<svg><clipPath><g></clippath><x-m></x-m>', 'svg(clipPath(g()) x-m())'],
    ['<svg><g></x-y><x-m></x-m>', 'svg(g(x-m()))'],
    ['<svg><foreignObject></x-y><x-m></x-m>', 'svg(foreignObject(x-m()))'],
    [
      '<svg><foreignObject><math><foreignObject></foreignObject><x-m></x-m>',
      'svg(foreignObject(math(foreignobject() x-m())))',
    ],
    [
      '<svg><foreignObject><foreignobject></foreignObject><x-m></x-m>',
      'svg(foreignObject(foreignobject() x-m()))',
    ],
    [
      '<svg><foreignObject><x-y><g></x-y><x-m></x-m>',
      'svg(foreignObject(x-y(g()) x-m()))',
    ],
    ['<math><mi><x-y></x-y><x-m></x-m>', 'math(mi(x-y() x-m()))'],
    [
      '<svg><foreignObject><div></g><x-m></x-m>',
      'svg(foreignObject(div(x-m())))',
    ],
  ]);
});

test('a table’s own end tags reach past an integration point, which no other end tag does', () => {
  holds([
    [
      '<table><tr><td><svg><foreignObject></td><style></style></table>',
      'table(tbody(tr(td(svg(foreignObject())) style())))',
    ],
    [
      '<table><tr><td><math><mi></td><style></style></table>',
      'table(tbody(tr(td(math(mi())) style())))',
    ],
    [
      '<table><tr><td><svg><desc></tr><style></style></table>',
      'table(tbody(tr(td(svg(desc()))) style()))',
    ],
    [
      '<table><tr><td><svg><title></table><style></style>',
      'table(tbody(tr(td(svg(title()))))) style()',
    ],
    [
      '<table><tr><td><math><annotation-xml></tbody><style></style></table>',
      'table(tbody(tr(td(math(annotation-xml())))) style())',
    ],
    [
      '<table><tr><td><svg><g></td><style></style></table>',
      'table(tbody(tr(td(svg(g())) style())))',
    ],
    ['<svg><td><foreignObject></td>x', 'svg(td(foreignObject()) x)'],
  ]);
});

test('an end tag with no rule of its own stops at what is special, and leaves the block open for its own end tag', () => {
  holds([
    ['<span><div></span>y', 'span(div(y))'],
    ['<span><p></span>y', 'span(p(y))'],
    ['<span><ul><li></span>y', 'span(ul(li(y)))'],
    ['<x-a><button></x-a>y', 'x-a(button(y))'],
    ['<x-a><select></x-a>y', 'x-a(select(y))'],
    ['<x-a><form></x-a>y', 'x-a(form(y))'],
    ['<x-a><h1></x-a>y', 'x-a(h1(y))'],
    ['<x-a><marquee></x-a>y', 'x-a(marquee(y))'],
    ['<x-a><object></x-a>y', 'x-a(object(y))'],
    ['<x-a><fieldset></x-a>y', 'x-a(fieldset(y))'],
    ['<span><x-b></span>y', 'span(x-b()) y'],
    ['<span><x-b><x-c></span>y', 'span(x-b(x-c())) y'],
    ['<span><span></span>y</span>z', 'span(span() y) z'],
    ['<div><span><div></span>y</div>z</div>w', 'div(span(div(y) z)) w'],
    ['<section><span><div></span></div></section>y', 'section(span(div())) y'],
  ]);
});

test('a block’s end tag goes by its scope, past what is special and not past a table, a button’s content or an object', () => {
  holds([
    ['<div><span></div>y', 'div(span()) y'],
    ['<div><p></div>y', 'div(p()) y'],
    ['<div><ul><li></div>y', 'div(ul(li())) y'],
    ['<section><div></section>y', 'section(div()) y'],
    ['<div><button></div>y', 'div(button()) y'],
    [
      '<div><table><tr><td></div><style></style>',
      'div(table(tbody(tr(td(style())))))',
    ],
    ['<div><table></div><style></style>', 'div(table(style()))'],
    [
      '<div><table><caption></div><style></style>',
      'div(table(caption(style())))',
    ],
    ['<div><object></div>y', 'div(object(y))'],
    ['<div><marquee></div>y', 'div(marquee(y))'],
    ['<div><select></div>y', 'div(select(y))'],
    ['<div><template></div>y</template>z', 'div(template(y) z)'],
    ['<ul><li></ul>y', 'ul(li()) y'],
    ['<summary><p></summary>y', 'summary(p()) y'],
    ['<button><div></button>y', 'button(div()) y'],
    ['<select><div></select>y', 'select(div()) y'],
    ['<address><span><p></address>y', 'address(span(p())) y'],
    ['<div><svg><foreignObject></div>y', 'div(svg(foreignObject(y)))'],
  ]);
});

test('a heading’s end tag ends any heading, and a heading’s start tag the one on top of the stack', () => {
  holds([
    ['<h1>x</h2>y', 'h1(x) y'],
    ['<h3><span></h1>y', 'h3(span()) y'],
    ['<h1><div></h2>y', 'h1(div()) y'],
    ['<div></h1>y', 'div(y)'],
    ['<h1><object></h2>y', 'h1(object(y))'],
    ['<h1>x<h2>y', 'h1(x) h2(y)'],
    ['<h1><span><h2>x', 'h1(span(h2(x)))'],
    ['<h1><p><h2>x', 'h1(p()) h2(x)'],
    ['<p><h1>x', 'p() h1(x)'],
  ]);
});

test('a list item’s end tag stops at a list, and a description’s end tag ends no other', () => {
  holds([
    ['<li><ul></li>y', 'li(ul(y))'],
    ['<li><ol></li>y', 'li(ol(y))'],
    ['<li><div></li>y', 'li(div()) y'],
    ['<li><p></li>y', 'li(p()) y'],
    ['<ul><li><ul><li></ul>y', 'ul(li(ul(li()) y))'],
    ['<dd><ul></dd>y', 'dd(ul()) y'],
    ['<dd></dt>y', 'dd(y)'],
    ['<dt></dd>y', 'dt(y)'],
    ['<li><object></li>y', 'li(object(y))'],
    ['<li><select></li>y', 'li(select(y))'],
  ]);
});

test('a </p> goes by button scope, and makes a <p> where none is in it, but straight in a <template>', () => {
  holds([
    ['<p><button></p>y', 'p(button(p() y))'],
    ['<p><span></p>y', 'p(span()) y'],
    ['<p><select></p>y', 'p(select(p() y))'],
    ['<p><object></p>y', 'p(object(p() y))'],
    ['</p>y', 'p() y'],
    [
      '<p><table><tr><td></p><style></style>',
      'p() table(tbody(tr(td(p() style()))))',
    ],
    ['<div></p>y</div>', 'div(p() y)'],
    ['<template></p></template>y', 'template() y'],
    ['<template><div></p></div></template>y', 'template(div(p())) y'],
    ['<p><noscript></p>y', 'p(noscript()) y'],
  ]);
});

test('a start tag ends a <p> from under what is open in it', () => {
  holds([
    ['<p><li>x', 'p() li(x)'],
    ['<p><dd>x', 'p() dd(x)'],
    ['<p><dt>x', 'p() dt(x)'],
    ['<p><center>x', 'p() center(x)'],
    ['<p><menu>x', 'p() menu(x)'],
    ['<p><summary>x', 'p() summary(x)'],
    ['<p><dialog>x', 'p() dialog(x)'],
    ['<p><hgroup>x', 'p() hgroup(x)'],
    ['<p><search>x', 'p() search(x)'],
    ['<p><dir>x', 'p() dir(x)'],
    ['<p><listing>x', 'p() listing(x)'],
    ['<p><form>x', 'p() form(x)'],
    ['<p><span><div>x', 'p(span()) div(x)'],
    ['<p><x-a><hr>x', 'p(x-a()) hr() x'],
    ['<p><g><hr>x', 'p(g()) hr() x'],
    ['<p><x-a><p>x', 'p(x-a()) p(x)'],
    ['<p><x-a><h1>x', 'p(x-a()) h1(x)'],
    ['<p><span><ul>x', 'p(span()) ul(x)'],
    ['<p><x-a><x-b><div>x', 'p(x-a(x-b())) div(x)'],
  ]);
});

test('a <p> stays open past what its scope stops at', () => {
  holds([
    ['<p><button><p>x', 'p(button(p(x)))'],
    ['<p><object><p>x', 'p(object(p(x)))'],
    ['<p><marquee><div>x', 'p(marquee(div(x)))'],
    ['<p><select><div>x', 'p(select(div(x)))'],
    ['<p><table><tr><td><p>x', 'p() table(tbody(tr(td(p(x)))))'],
    ['<p><svg><foreignObject><div>x', 'p(svg(foreignObject(div(x))))'],
    ['<p><math><mi><div>x', 'p(math(mi(div(x))))'],
    ['<p><template><div>x', 'p(template(div(x)))'],
    ['<p><option><div>x', 'p(option()) div(x)'],
  ]);
});

test('an <li>, a <dd> and a <dt> end their like past what is not special', () => {
  holds([
    ['<li><li>x', 'li() li(x)'],
    ['<li><span><li>x', 'li(span()) li(x)'],
    ['<li><div><li>x', 'li(div()) li(x)'],
    ['<li><p><li>x', 'li(p()) li(x)'],
    ['<li><address><li>x', 'li(address()) li(x)'],
    ['<li><section><li>x', 'li(section(li(x)))'],
    ['<li><ul><li>x', 'li(ul(li(x)))'],
    ['<li><button><li>x', 'li(button(li(x)))'],
    ['<dd><dt>x', 'dd() dt(x)'],
    ['<dt><dd>x', 'dt() dd(x)'],
    ['<dd><div><dt>x', 'dd(div()) dt(x)'],
    ['<dd><dl><dt>x', 'dd(dl(dt(x)))'],
    ['<dd><p><dd>x', 'dd(p()) dd(x)'],
    ['<li><dd>x', 'li(dd(x))'],
    ['<dd><li>x', 'dd(li(x))'],
    ['<li><svg><foreignObject><li>x', 'li(svg(foreignObject(li(x))))'],
  ]);
});

test('a form control closes no other form control', () => {
  holds([
    ['<button><input>x</button>', 'button(input() x)'],
    [
      '<select><button>x</button><option>y</option></select>',
      'select(button(x) option(y))',
    ],
    ['<button><select></select>x', 'button(select() x)'],
    ['<button><textarea></textarea>x', 'button(textarea() x)'],
    ['<datalist><option><input>x', 'datalist(option(input() x))'],
    ['<select><textarea></textarea>x', 'select(textarea() x)'],
    ['<output><button>x', 'output(button(x))'],
    ['<output><input>x', 'output(input() x)'],
    ['<datalist><select></select>x', 'datalist(select() x)'],
    ['<select><datalist></datalist>x', 'select(datalist() x)'],
    ['<option><input>x', 'option(input() x)'],
    ['<button><option>x', 'button(option(x))'],
  ]);
});

test('a <select>, an <option> and a <button> close what HTML’s rules for each say', () => {
  holds([
    ['<select><input>x', 'select() input() x'],
    ['<select><div><input>x', 'select(div()) input() x'],
    ['<select><select>x', 'select() x'],
    ['<select><div><select>x', 'select(div()) x'],
    ['<select><button>x<select>y', 'select(button(x)) y'],
    ['<select><option>a<option>b', 'select(option(a) option(b))'],
    ['<select><option><optgroup>x', 'select(option() optgroup(x))'],
    ['<select><optgroup><optgroup>x', 'select(optgroup() optgroup(x))'],
    ['<select><optgroup><option>x', 'select(optgroup(option(x)))'],
    ['<option><option>x', 'option() option(x)'],
    ['<option><span><option>x', 'option(span(option(x)))'],
    ['<option><optgroup>x', 'option() optgroup(x)'],
    ['<optgroup><optgroup>x', 'optgroup(optgroup(x))'],
    ['<optgroup><option><optgroup>x', 'optgroup(option() optgroup(x))'],
    ['<select><option><hr>x', 'select(option() hr() x)'],
    ['<select><li><hr>x', 'select(li() hr() x)'],
    ['<hr>x', 'hr() x'],
    ['<button><button>x', 'button() button(x)'],
    ['<button><div><button>x', 'button(div()) button(x)'],
    ['<button><span><button>x', 'button(span()) button(x)'],
    ['<button><object><button>x', 'button(object(button(x)))'],
    [
      '<svg><button><foreignObject><button>x',
      'svg(button(foreignObject(button(x))))',
    ],
    [
      '<svg><select><foreignObject><input>x',
      'svg(select(foreignObject(input() x)))',
    ],
  ]);
});

test('a ruby’s parts end one another in a <ruby> alone', () => {
  holds([
    [
      '<ruby><rb>a<rt>b<rtc>c<rp>d<rb>e',
      'ruby(rb(a) rt(b) rtc(c rp(d)) rb(e))',
    ],
    ['<rt>a<rt>b', 'rt(a rt(b))'],
    ['<rt><div><rt>', 'rt(div(rt()))'],
    ['<ruby><rt>a<rp>b', 'ruby(rt(a) rp(b))'],
    ['<ruby><rt><div><rt>x', 'ruby(rt(div(rt(x))))'],
    ['<ruby><rtc><rt>x', 'ruby(rtc(rt(x)))'],
    ['<ruby><rtc><rb>x', 'ruby(rtc() rb(x))'],
    ['<rb>a<rb>b', 'rb(a rb(b))'],
  ]);
});

test('a part of a table outside one is ignored', () => {
  holds([
    ['<tr><td>x', 'x'],
    ['<div><tr><td>x', 'div(x)'],
    ['<td>x', 'x'],
    ['<p><th>x', 'p(x)'],
    ['<tbody>x', 'x'],
    ['<thead>x', 'x'],
    ['<tfoot>x', 'x'],
    ['<col>x', 'x'],
    ['<caption>x', 'x'],
    ['<colgroup>x', 'x'],
    ['<select><tr><td>x', 'select(x)'],
    ['<div><tr>x</tr>y</div>', 'div(xy)'],
    ['<td></td><td>x', 'x'],
  ]);
});

test('a part of a table closes what cannot hold it, past whatever is open in that', () => {
  holds([
    ['<table><tr><td>a<td>b', 'table(tbody(tr(td(a) td(b))))'],
    ['<table><tr><td>a<th>b', 'table(tbody(tr(td(a) th(b))))'],
    ['<table><tr><td><div>a<td>b', 'table(tbody(tr(td(div(a)) td(b))))'],
    [
      '<table><tr><td><span>a<tr><td>b',
      'table(tbody(tr(td(span(a))) tr(td(b))))',
    ],
    ['<table><tr><td><b>a<td>b', 'table(tbody(tr(td(b(a)) td(b))))'],
    [
      '<table><tr><td><div><tbody><style></style>',
      'table(tbody(tr(td(div()))) tbody(style()))',
    ],
    ['<table><tbody><thead><style></style>', 'table(tbody() thead(style()))'],
    ['<table><tfoot><tbody><style></style>', 'table(tfoot() tbody(style()))'],
    ['<table><thead><tbody><style></style>', 'table(thead() tbody(style()))'],
    ['<table><thead><tfoot><style></style>', 'table(thead() tfoot(style()))'],
    ['<table><caption>a<tr><td>b', 'table(caption(a) tbody(tr(td(b))))'],
    ['<table><caption><div><td>b', 'table(caption(div()) tbody(tr(td(b))))'],
    [
      '<table><colgroup><col><tr><style></style>',
      'table(colgroup(col()) tbody(tr(style())))',
    ],
    [
      '<table><colgroup><colgroup><style></style>',
      'table(colgroup() colgroup() style())',
    ],
    [
      '<table><colgroup><tbody><style></style>',
      'table(colgroup() tbody(style()))',
    ],
    ['<table><tr><td>a<caption>b', 'table(tbody(tr(td(a))) caption(b))'],
    [
      '<table><tr><td><col><style></style>',
      'table(tbody(tr(td())) colgroup(col()) style())',
    ],
    [
      '<table><tr><col><style></style>',
      'table(tbody(tr()) colgroup(col()) style())',
    ],
    [
      '<table><tbody><col><style></style>',
      'table(tbody() colgroup(col()) style())',
    ],
    [
      '<table><caption><colgroup><style></style>',
      'table(caption() colgroup() style())',
    ],
    [
      '<table><tr><td><svg><foreignObject><tr><td>b',
      'table(tbody(tr(td(svg(foreignObject()))) tr(td(b))))',
    ],
    [
      '<table><tr><td><math><mi><td>b',
      'table(tbody(tr(td(math(mi())) td(b))))',
    ],
    [
      '<table><tr><td><select><tr><td>b',
      'table(tbody(tr(td(select())) tr(td(b))))',
    ],
    [
      '<table><tr><td><table><tr><td>b<tr><td>c</table><td>d',
      'table(tbody(tr(td(table(tbody(tr(td(b)) tr(td(c))))) td(d))))',
    ],
    [
      '<template><tr><td>x</td></tr><div></div></template>',
      'template(tr(td(x)) div())',
    ],
    ['<template><div><tr>x</template>', 'template(div(x))'],
    ['<template><td>x</template>', 'template(td(x))'],
    [
      '<table><tr><td><template><tr><td>x</template>y',
      'table(tbody(tr(td(template(tr(td(x))) y))))',
    ],
  ]);
});

test('a <table> between a table’s parts ends that table, and in a cell or a caption nests', () => {
  holds([
    ['<table><table><style></style>', 'table() table(style())'],
    ['<table><tr><table><style></style>', 'table(tbody(tr())) table(style())'],
    ['<table><tbody><table><style></style>', 'table(tbody()) table(style())'],
    [
      '<table><colgroup><table><style></style>',
      'table(colgroup()) table(style())',
    ],
    [
      '<table><tr><td><table><style></style>',
      'table(tbody(tr(td(table(style())))))',
    ],
    [
      '<table><caption><table><style></style>',
      'table(caption(table(style())))',
    ],
    [
      '<template><table><table><style></style></template>',
      'template(table() table(style()))',
    ],
  ]);
});

test('a form a fragment parse made owns no control the parser makes outside it, where one a document parse made does', () => {
  // HTML 13.2.6.1 (whatwg/html#12257; WPT's fragment-parse-form-owner-001)
  const markup = '<div><form></div><input type=text></form>';
  const find = (nodes: ChildNode[], name: string): Element | null => {
    for (const node of nodes) {
      if ((node as Element).name === name) return node as Element;
      const deeper = find(
        ((node as Element).children ?? []) as ChildNode[],
        name,
      );
      if (deeper) return deeper;
    }
    return null;
  };
  const context = createElement('div');
  const kids = parseFragment(markup, false, context);
  for (const kid of kids) appendChild(context, kid);
  assert.equal(formOwner(find(kids, 'input')!), null);
  const source = new HtmlSource();
  source.setSource(markup, true);
  const nodes = source.document.children as ChildNode[];
  assert.equal(formOwner(find(nodes, 'input')!), find(nodes, 'form'));
});

test('a <form> goes by the form pointer, and its end tag leaves what it holds open', () => {
  holds([
    ['<form><form></form>x</form>y', 'form() xy'],
    ['<form><div></form>x</div>y', 'form(div(x)) y'],
    ['<form><p></form>x', 'form(p()) x'],
    ['<form><span></form>x</span>y', 'form(span(x)) y'],
    ['<form><li></form>x', 'form(li()) x'],
    ['<div><form></div><form><input></form>x', 'div(form()) input() x'],
    ['<form></form><form></form>x', 'form() form() x'],
    ['<div><form><div></form>x</div></div>y', 'div(form(div(x))) y'],
    [
      '<form><table><tr><td></form><style></style></td></tr></table>',
      'form(table(tbody(tr(td(style())))))',
    ],
    ['<form><table></form><style></style></table>', 'form(table(style()))'],
    [
      '<form><template><form></form></template></form>',
      'form(template(form()))',
    ],
    [
      '<template><form></form><form></form></template>',
      'template(form() form())',
    ],
    [
      '<table><form><tr><td><input></td></tr></form></table>',
      'table(form() tbody(tr(td(input()))))',
    ],
    [
      '<table><tr><form><td>x</td></form></tr></table>',
      'table(tbody(tr(form() td(x))))',
    ],
    [
      '<table><tbody><form><tr><td>x</td></tr></form></tbody></table>',
      'table(tbody(form() tr(td(x))))',
    ],
    [
      '<table><colgroup><form></form></colgroup></table>',
      'table(colgroup() form())',
    ],
    [
      '<form><table><form><tr><td>x</td></tr></form></table></form>',
      'form(table(tbody(tr(td(x)))))',
    ],
    ['<form><svg><form></form></svg><form></form>x', 'form(svg(form())) x'],
    ['<svg><form></form></svg><form>x</form>', 'svg(form()) form(x)'],
    ['<form><svg><g></form>x', 'form(svg(g(x)))'],
    ['</form>x', 'x'],
    [
      '<template><form></template><form>x</form>y',
      'template(form()) form(x) y',
    ],
    [
      '<table><form><tr><td><input>x</td></tr></table>',
      'table(form() tbody(tr(td(input() x))))',
    ],
    [
      '<form><table><tr><td></form></td></tr></table></form>x',
      'form(table(tbody(tr(td()))) x)',
    ],
  ]);
});

test('a <head> ends at the first thing that is not head content', () => {
  holds([
    [
      '<!doctype html><html><head><div>x</head>y',
      '!doctype() html(head() body(div(xy)))',
    ],
    [
      '<!doctype html><html><head><title>t</title><p>x',
      '!doctype() html(head(title(t)) body(p(x)))',
    ],
    [
      '<!doctype html><html><head><meta><body>x',
      '!doctype() html(head(meta()) body(x))',
    ],
    [
      '<!doctype html><html><head><noscript><link></noscript></head><body>x',
      '!doctype() html(head(noscript(link())) body(x))',
    ],
    [
      '<!doctype html><html><head><head><title>t</title></head><body>x',
      '!doctype() html(head(title(t)) body(x))',
    ],
    [
      '<!doctype html><html><head><noscript></head><link></noscript></head><body>x',
      '!doctype() html(head(noscript(link())) body(x))',
    ],
    [
      '<!doctype html><html><head><template></head></template></head><body>x',
      '!doctype() html(head(template()) body(x))',
    ],
  ]);
});

test("a <head> or an <html> written in a head ends with it, so the body is the <html>'s and not the head's", () => {
  // the first thing that is no head content closed one of what stood for the
  // head, and a body opened inside it took the document with it: `body` had
  // no rules, a `200vh` none of its height, and nothing scrolled
  assert.strictEqual(
    shapeOf(
      '<!doctype html><html><head><title>t</title><head><body><p>a</p></body></html>',
    ),
    '!doctype() html(head(title(t)) body(p(a)))',
  );
  assert.strictEqual(
    shapeOf(
      '<!doctype html><html><head><meta name="a"><html class="w"><body><p>a',
    ),
    '!doctype() html(head(meta()) body(p(a)))',
  );
  assert.strictEqual(
    shapeOf('<!doctype html><html><head><head><head><p>a</p></head></html>'),
    '!doctype() html(head() body(p(a)))',
    'however many',
  );
  assert.strictEqual(
    shapeOf('<!doctype html><html><head><head><title>t</title></head><p>a'),
    '!doctype() html(head(title(t)) body(p(a)))',
    'and what is head content stays in it',
  );
});

test('a comment after </body> goes in the <html>, and one after </html> in the document', () => {
  holds([
    [
      '<!doctype html><html><body><p>a</p></body><!-- c --></html>',
      '!doctype() html(head() body(p(a)) c)',
    ],
    [
      '<!doctype html><html><body><p>a</p></body></html><!-- c -->',
      '!doctype() html(head() body(p(a))) c',
    ],
    // white space between them keeps to the body, as anything else goes back
    [
      '<!doctype html><html><body><p>a</p></body> <!-- c --> <!-- d --></html>',
      '!doctype() html(head() body(p(a)) c d)',
    ],
    [
      '<!doctype html><html><body><p>a</p></body><!-- c -->x<!-- d -->',
      '!doctype() html(head() body(p(a) x d) c)',
    ],
    [
      '<!doctype html><html><body><p>a</p></body><!-- c --><p>b</p><!-- d -->',
      '!doctype() html(head() body(p(a) p(b) d) c)',
    ],
    // an end tag that closes nothing leaves a comment where it was
    [
      '<!doctype html><html><body><div><!-- c --></div></body>',
      '!doctype() html(head() body(div(c)))',
    ],
  ]);
});

test("a select's list of options goes on down what it holds, and stops where HTML's does", () => {
  const source = new HtmlSource();
  source.setSource(
    '<!doctype html><select><option>a</option><div><option>b</option></div>' +
      '<optgroup><option>c</option></optgroup><hr>' +
      '<datalist><option>no</option></datalist></select>',
    true,
  );
  const find = (nodes: ChildNode[]): Element | null => {
    for (const node of nodes) {
      const el = node as Element;
      if (el.name === 'select') return el;
      const inner = el.children && find(el.children as ChildNode[]);
      if (inner) return inner;
    }
    return null;
  };
  const select = find(source.document.children as ChildNode[])!;
  assert.deepStrictEqual(
    optionElements(select as never).map(
      (option) => (option.children[0] as unknown as { data: string }).data,
    ),
    ['a', 'b', 'c'],
  );
});

test("a NULL in an attribute's name or its value is U+FFFD, after a `&` as anywhere else", () => {
  // WPT html/syntax/parsing/zero
  const titles = ['&\0auml;', '&au\0ml;', '&auml\0;', 'a\0b'].map(
    (value) =>
      (parseFragment(`<span title='${value}' x\0y>`)[0] as Element).attribs,
  );
  assert.deepStrictEqual(
    titles.map((a) => a.title),
    ['&\ufffdauml;', '&au\ufffdml;', '\u00e4\ufffd;', 'a\ufffdb'],
  );
  assert.ok(Object.hasOwn(titles[0], 'x\ufffdy'));
});

test('innerHTML on an <html> keeps a comment after its body', () => {
  const html = createElement('html');
  const kids = parseFragment(
    '<head></head><body></body><!-- c -->',
    false,
    html as never,
  );
  assert.deepStrictEqual(
    kids.map((kid) => (kid as { name?: string }).name ?? kid.type),
    ['head', 'body', 'comment'],
  );
});

test('a </body> and a </html> close nothing, so what comes after goes where the last of the body left it', () => {
  holds([
    [
      '<!doctype html><html><body><div></body>x',
      '!doctype() html(head() body(div(x)))',
    ],
    [
      '<!doctype html><html><body><div></body>x</div>y',
      '!doctype() html(head() body(div(x) y))',
    ],
    [
      '<!doctype html><html><body><div></html>x</div>y',
      '!doctype() html(head() body(div(x) y))',
    ],
    [
      '<!doctype html><html><body><div></div></body></html>x',
      '!doctype() html(head() body(div() x))',
    ],
    [
      '<!doctype html><html><body><span></body><p>x</p></html>',
      '!doctype() html(head() body(span(p(x))))',
    ],
    [
      '<!doctype html><html><body><table><tr><td></body>x',
      '!doctype() html(head() body(table(tbody(tr(td(x))))))',
    ],
  ]);
});

/**
 * The list of active formatting elements and the adoption agency (HTML
 * 13.2.4.3 and 13.2.6.4.7): a formatting element closed from under what it
 * holds is made again around what comes after it. Each row is what Chrome,
 * Firefox and Safari make of it, where these two pinned what was left before
 * the parser kept the list.
 */
test('a formatting element a start tag closes from under it is made again around what comes after it', () => {
  holds([
    ['<p><a><div>x</div></a>y</p>', 'p(a()) div(a(x)) y p()'],
    ['<p><b><p>x', 'p(b()) p(b(x))'],
    ['<p><b><li>x', 'p(b()) li(b(x))'],
    ['<li><b><li>x', 'li(b()) li(b(x))'],
    ['<dd><i><dt>x', 'dd(i()) dt(i(x))'],
    // the second `<button>` closes the first, and opens in the `<b>` made again
    ['<button><b><button>x', 'button(b()) b(button(x))'],
    // an `<a>` ends the `<a>` before it, wherever it is open
    ['<a>x<a>y', 'a(x) a(y)'],
    ['<a>x<div><a>y', 'a(x) div(a() a(y))'],
    // and a `<p>` closes none of it
    ['<b><b><b><b><p>x', 'b(b(b(b(p(x)))))'],
  ]);
});

test('a formatting element’s end tag moves the block its adoption agency finds out of it, and makes it again in it', () => {
  holds([
    ['<b><div>y</b>x</div>z', 'b() div(b(y) x) z'],
    ['<div><a><div>y</a></div>z</div>w', 'div(a() div(a(y)) z) w'],
    ['<font><p>x</font></p>y', 'font() p(font(x)) y'],
    // what stands between goes with it, where nothing special does
    ['<b><span></b>y', 'b(span()) y'],
    ['<b><x-a><i></b></i>y', 'b(x-a(i())) y'],
    // and a table is out of its reach
    [
      '<b><table><tr><td></b><style></style></table>',
      'b(table(tbody(tr(td(style())))))',
    ],
  ]);
});

test('what is out of place in a table is put in front of it, as foster parenting has it', () => {
  holds([
    ['<table>x<tr><td>y</td></tr></table>', 'x table(tbody(tr(td(y))))'],
    ['<table><div>x</div><tr><td>y', 'div(x) table(tbody(tr(td(y))))'],
    // white space stays in it, and a formatting element is made again
    ['<table> <tr> </tr></table>', 'table(tbody(tr()))'],
    ['<b><table><td>x</td>y</table>z', 'b(y table(tbody(tr(td(x)))) z)'],
    ['<table><b>x<tr><td>y</table>z', 'b(x) table(tbody(tr(td(y)))) b(z)'],
    // a hidden input, a script and a form are the table's own
    [
      '<table><input type=hidden><script></script><input></table>',
      'input() table(input() script())',
    ],
  ]);
});

test('a form owns what the parser met while it pointed at it, in it or not', () => {
  const ownerOf = (markup: string): string | undefined => {
    const source = new HtmlSource();
    source.setSource(markup, true);
    const owner = formOwner(findById(source.document, 'i')!);
    return owner?.attribs.id;
  };
  assert.strictEqual(
    ownerOf(
      '<table><form id="f"><tr><td><input id="i"></td></tr></form></table>',
    ),
    'f',
    'the form closes as it opens, and the row is not in it',
  );
  assert.strictEqual(
    ownerOf('<div><form id="f"></div><form><input id="i"></form>'),
    'f',
    'a form that ended with what held it still turns the next away',
  );
  assert.strictEqual(
    ownerOf('<table><form id="f"></form><tr><td><input id="i">'),
    undefined,
    'an end tag ends the pointing',
  );
  assert.strictEqual(
    ownerOf('<form id="a"><input id="i"></form>'),
    'a',
    'one in a form is that form’s',
  );
  assert.strictEqual(
    ownerOf('<table><form id="f"><tr><td><input id="i" form="g">'),
    undefined,
    'a `form` attribute that names nothing leaves it with none',
  );
  const source = new HtmlSource();
  source.setSource(
    '<table><form id="f"><tr><td><input id="i" name="n"></table>',
    true,
  );
  assert.deepStrictEqual(
    controlsOf(findById(source.document, 'f')!).map((el) => el.attribs.id),
    ['i'],
  );
});

test('a walk of the stack looks as far as a document’s tree goes, and past that takes the name for what it finds', () => {
  const end = (open: number): string =>
    shapeOf(`<div><table>${'<span>'.repeat(open)}</div><x-m></x-m>`);
  // near enough to see the <table>, the </div> is ignored, as the engines have it
  assert.ok(!end(100).endsWith(') x-m()'), 'within the tree’s depth');
  // past what the tree holds it closes, as it did before there was a walk
  assert.ok(end(300).endsWith(') x-m()'), 'past it');
  const item = (open: number): string =>
    shapeOf(`<dd>${'<x-a>'.repeat(open)}<dt>x`);
  assert.ok(item(100).endsWith(') dt(x)'), 'a like near enough is ended');
  assert.ok(!item(300).endsWith(') dt(x)'), 'and past it none is');
});

test('a fragment is read in the part of a table, the form or the <select> it is the content of', () => {
  type N = { name?: string; children?: N[]; data?: string };
  const walk = (nodes: N[]): string =>
    nodes
      .map((n) =>
        n.name !== undefined
          ? `${n.name}(${walk(n.children ?? [])})`
          : (n.data ?? '').trim(),
      )
      .filter(Boolean)
      .join(' ');
  const read = (markup: string, context?: string): string =>
    walk(
      parseFragment(
        markup,
        false,
        context === undefined ? null : createElement(context),
      ) as unknown as N[],
    );
  const form = createElement('form');
  const inForm = createElement('div');
  appendChild(form, inForm);
  // each of these is what all three engines read for `innerHTML`
  for (const [markup, context, shape] of [
    ['<tr><td>x</td></tr>', 'div', 'x'],
    ['<tr><td>x</td></tr>', 'table', 'tbody(tr(td(x)))'],
    ['<tr><td>x</td></tr>', 'tbody', 'tr(td(x))'],
    ['<tr><td>x</td></tr>', 'tr', 'td(x)'],
    ['<td>x', 'tr', 'td(x)'],
    ['<tr><td>x</td></tr>', 'td', 'x'],
    ['<td>x', 'caption', 'x'],
    ['<td>x', 'table', 'tbody(tr(td(x)))'],
    ['<td>x', 'tbody', 'tr(td(x))'],
    ['<col>', 'table', 'colgroup(col())'],
    ['<caption>x', 'table', 'caption(x)'],
    ['<table><tr><td>x', 'table', 'tbody(tr(td(x)))'],
    ['<tr><td>x</td></tr>', 'template', 'tr(td(x))'],
    ['<td>x', 'template', 'td(x)'],
    ['<div><tr><td>x', 'template', 'div(x)'],
    ['</p>x', 'template', 'x'],
    ['</p>x', 'div', 'p() x'],
    ['<div><tr><td>x', 'table', 'div() tbody(tr(td(x)))'],
    ['<form>x</form>', 'table', 'form() x'],
    ['<form>x</form>', 'tr', 'form() x'],
    ['<form>x</form>', 'form', 'x'],
    ['<form>x</form>', 'div', 'form(x)'],
    ['</form>x', 'form', 'x'],
    ['<select><option>x', 'select', 'option(x)'],
    ['<select><option>x', 'div', 'select(option(x))'],
    ['<button>x', 'button', 'button(x)'],
    ['<p>x', 'p', 'p(x)'],
    ['<li><li>', 'ul', 'li() li()'],
    ['<li>x', 'li', 'li(x)'],
  ] as const) {
    assert.strictEqual(read(markup, context), shape, `${markup} in ${context}`);
  }
  assert.strictEqual(
    walk(parseFragment('<form>x</form>', false, inForm) as unknown as N[]),
    'x',
    'the form around it turns one away',
  );
  // nothing says what it is the content of, so it is a template's
  assert.strictEqual(read('<tr><td>x</td></tr>'), 'tr(td(x))');
  const [drawing] = parseFragment('<svg></svg>') as Element[];
  assert.strictEqual(
    walk(
      parseFragment('<x-a><select></x-a>y', false, drawing) as unknown as N[],
    ),
    'x-a(select()) y',
    'with nothing on the stack that says so, it is foreign content all the same',
  );
});

test('a </p> and a </br> end foreign content', () => {
  holds([
    ['<svg><g></p><rect></rect></g></svg>', 'svg(g()) p() rect()'],
    ['<p><svg><g></p><x-m></x-m>', 'p(svg(g())) x-m()'],
    ['<svg><g></br><rect></rect></g></svg>', 'svg(g()) br() rect()'],
    ['<math><mrow></br>x</mrow></math>', 'math(mrow()) br() x'],
    ['<math></p>x</math>', 'math() p() x'],
    // Chromium and WebKit; Firefox ends the integration point as well
    [
      '<svg><foreignObject></p>x</foreignObject></svg>',
      'svg(foreignObject(p() x))',
    ],
    [
      '<svg><foreignObject></br>x</foreignObject></svg>',
      'svg(foreignObject(br() x))',
    ],
    [
      '<p><svg><foreignObject></p>x</foreignObject></svg>',
      'p(svg(foreignObject(p() x)))',
    ],
    ['<math><mi></p>x</mi></math>', 'math(mi(p() x))'],
  ]);
});

test('a start tag takes SVG’s casing in SVG alone, and an end tag finds the name however it is cased', () => {
  holds([
    [
      '<svg><foreignObject><math><foreignObject><x-m></x-m>',
      'svg(foreignObject(math(foreignobject(x-m()))))',
    ],
    [
      '<svg><clipPath><foreignObject><clippath><x-m></x-m>',
      'svg(clipPath(foreignObject(clippath(x-m()))))',
    ],
    [
      '<svg><clipPath><math><clippath><x-m></x-m>',
      'svg(clipPath(math(clipPath(x-m()))))',
    ],
    ['<svg><clipPath><g></g></clipPath></svg>', 'svg(clipPath(g()))'],
    ['<math><clipPath></clipPath></math>', 'math(clippath())'],
    [
      '<svg><foreignObject><clipPath></clipPath></foreignObject></svg>',
      'svg(foreignObject(clippath()))',
    ],
  ]);
});

test('a MathML text point takes an <mglyph> and a <malignmark> as MathML’s, whose /> ends them', () => {
  holds([
    ['<math><mi><mglyph/>x</mi></math>', 'math(mi(mglyph() x))'],
    [
      '<math><mtext><malignmark/>x</mtext></math>',
      'math(mtext(malignmark() x))',
    ],
    ['<math><mi><mglyph>x</mglyph>y</mi></math>', 'math(mi(mglyph(x) y))'],
    ['<mi><mglyph/>x</mi>', 'mi(mglyph(x))'],
    ['<svg><mi><mglyph/>x</mi></svg>', 'svg(mi(mglyph() x))'],
    ['<math><mrow><mglyph/>x</mrow></math>', 'math(mrow(mglyph() x))'],
    ['<math><mi><div><mglyph/>x</div></mi></math>', 'math(mi(div(mglyph(x))))'],
    ['<svg><title><mglyph/>x</title></svg>', 'svg(title(mglyph(x)))'],
  ]);
});

test('an <html> in SVG or MathML is an element like any, and no second document', () => {
  holds([
    ['<svg><html><g></g></html></svg>', 'svg(html(g()))'],
    ['<math><html>x</html></math>', 'math(html(x))'],
    ['<svg><g><html></g><x-m></x-m>', 'svg(g(html()) x-m())'],
    [
      '<svg><foreignObject><html>x</foreignObject></svg>',
      'svg(foreignObject(x))',
    ],
  ]);
  const source = new HtmlSource();
  source.setSource(
    '<html lang="a"><body><svg><html lang="b"></html></svg>',
    true,
  );
  assert.strictEqual(
    (source.document.children[0] as Element).attribs.lang,
    'a',
    'the document’s stays its own',
  );
});

test('a fragment read in SVG or MathML closes and breaks out as a document does', () => {
  // what each engine's `innerHTML` makes in an `<svg>` or a `<math>`
  type N = { name?: string; children?: N[]; data?: string };
  const walk = (nodes: N[]): string =>
    nodes
      .map((n) =>
        n.name !== undefined
          ? `${n.name}(${walk(n.children ?? [])})`
          : (n.data ?? '').trim(),
      )
      .filter(Boolean)
      .join(' ');
  for (const [context, markup, shape] of [
    ['svg', '</svg><g></g>', 'g()'],
    ['svg', '<g></svg><rect></rect>', 'g(rect())'],
    ['svg', '<g><font color="red">x</font>', 'g() font(x)'],
    ['svg', '</p><g></g>', 'p() g()'],
    ['svg', '</br>', 'br()'],
    ['svg', '<td><td>', 'td(td())'],
    ['svg', '<input><g></g>', 'input(g())'],
    [
      'svg',
      '<foreignObject><svg><div></svg><x-m></x-m>',
      'foreignObject(svg() div(x-m()))',
    ],
    ['math', '<mi><div></mi><x-m></x-m>', 'mi(div(x-m()))'],
    [
      'math',
      '<annotation-xml encoding="text/html"><img>',
      'annotation-xml(img())',
    ],
    ['math', '<annotation-xml><img>', 'annotation-xml() img()'],
    ['svg', '<mi><img>', 'mi() img()'],
    ['math', '<title><div></div></title>', 'title() div()'],
  ] as const) {
    const source = new HtmlSource();
    source.setSource(`<${context} id="c"></${context}>`, true);
    const el = findById(source.document, 'c')!;
    assert.strictEqual(
      walk(parseFragment(markup, false, el) as N[]),
      shape,
      `${markup} in <${context}>`,
    );
  }
});

test('the parse waits at no <script> a <math> holds, which no one runs, and at one a drawing holds', () => {
  const source = new HtmlSource();
  source.setSource(
    '<math><script id="m">a()</script></math><svg><script id="s">b()</script></svg>',
    true,
  );
  assert.strictEqual(
    blocksParser(findById(source.document, 'm')!, true),
    false,
  );
  assert.strictEqual(blocksParser(findById(source.document, 's')!, true), true);
});

test("what HTML's parser makes in an element of no namespace, or of one not SVG's or MathML's, is HTML's", () => {
  // WPT's setHTMLUnsafe-xml: a `<p>` parsed into an XML document's `<root>`
  const root = createElement('root');
  (root as Element & { namespace?: string }).namespace = '';
  const [p] = parseFragment('<p><foo>x</foo></p>', false, root) as Element[];
  appendChild(root, p);
  assert.equal(namespaceOf(p), 'http://www.w3.org/1999/xhtml');
  assert.equal(
    namespaceOf(p.children[0] as Element),
    'http://www.w3.org/1999/xhtml',
  );
  // and an `<html>` of another namespace is no `<html>` to the parser
  const html = createElement('html');
  (html as Element & { namespace?: string }).namespace =
    'http://fake-namespace';
  const kids = parseFragment('<body><p>', false, html) as Element[];
  assert.deepEqual(
    kids.map((kid) => kid.name),
    ['p'],
  );
});

test('what a script makes in a namespace is what it was made as, wherever it is put', () => {
  const source = new HtmlSource();
  source.setSource('<svg><g id="g"></g></svg><p id="p"></p>', true);
  const p = findById(source.document, 'p')!;
  const made = (name: string, namespace?: string) => {
    const el = createElement(name, { src: 'x.png', data: 'x.png' });
    if (namespace !== undefined) el.namespace = namespace;
    appendChild(p, el);
    source.touch();
    return el;
  };
  // SVG has a sheet and a script, as HTML has
  const drawnStyle = made('style', SVG);
  const drawnScript = made('script', SVG);
  assert.deepStrictEqual(
    source.facts().sheets.map((sheet) => sheet.element),
    [drawnStyle],
  );
  assert.deepStrictEqual(source.facts().scripts, [drawnScript]);
  // and a name is only a name in anything else, a language of none as much
  made('style', MATHML);
  made('script', MATHML);
  made('style', 'urn:other');
  made('script', '');
  assert.strictEqual(source.facts().sheets.length, 1);
  assert.strictEqual(source.facts().scripts.length, 1);
  made('object', SVG);
  made('embed', SVG);
  made('img', MATHML);
  made('title', SVG);
  assert.deepStrictEqual(source.facts().resources, []);
  assert.strictEqual(source.facts().title, null);
  // an application's own, with no namespace, is HTML's in a drawing too
  appendChild(findById(source.document, 'g')!, createElement('title'));
  source.touch();
  assert.strictEqual(source.facts().title, '');
});

test('a stylesheet a quirks-mode document asks for says so, a link’s and an import’s alike', async () => {
  // HTML 4.2.4: a sheet of its own origin is one whatever its type there,
  // which the host's network judges (`ResourceRequest.quirks`)
  const asked = async (doctype: string) => {
    const out: string[] = [];
    await renderX11(
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, {
          source:
            doctype +
            '<link rel="stylesheet" href="a.css">' +
            '<style>@import url(b.css);</style><p>x</p>',
          partial: false,
          baseUrl: 'https://x.test/page.html',
          onResource: (r: { url: string; kind: string; quirks?: boolean }) => {
            if (r.kind === 'stylesheet') out.push(`${r.url} ${!!r.quirks}`);
            return null;
          },
        }),
      ),
      { backend: 'mock' },
    );
    cleanup();
    return out.sort();
  };
  // an old doctype, as WPT's link-style-error-quirks has
  const old =
    '<!DOCTYPE HTML PUBLIC "-//Sun Microsystems Corp.//DTD HotJava Strict HTML//" "">';
  assert.deepStrictEqual(await asked(old), [
    'https://x.test/a.css true',
    'https://x.test/b.css true',
  ]);
  assert.deepStrictEqual(await asked('<!doctype html>'), [
    'https://x.test/a.css false',
    'https://x.test/b.css false',
  ]);
});

test('what a drawing or a <math> holds asks onResource for nothing, and what a <foreignObject> holds does', async () => {
  const asked: string[] = [];
  await renderX11(
    h(
      'box',
      { style: { width: 300, flexDirection: 'column' } },
      h(Html, {
        source:
          '<svg width="10" height="10"><object data="a.png"></object>' +
          '<input type="image" src="b.png"><video poster="c.png"></video>' +
          '<foreignObject width="10" height="10">' +
          '<object data="d.png"></object></foreignObject></svg>' +
          '<math><object data="e.png"></object>' +
          '<input type="image" src="f.png"><video poster="g.png"></video>' +
          '<image src="h.png"></image></math>',
        partial: false,
        onResource: (r: { url: string }) => {
          asked.push(r.url);
          return null;
        },
      }),
    ),
    { backend: 'mock' },
  );
  assert.deepStrictEqual(asked.sort(), ['d.png']);
});

test('a form submits no <input> a drawing or a <math> holds', () => {
  // what Chromium, Firefox and WebKit each send
  const source = new HtmlSource();
  source.setSource(
    '<form id="f"><input name="a"><svg><input name="b"></svg>' +
      '<math><input name="c"></math>' +
      '<svg><foreignObject><input name="d"></foreignObject></svg></form>',
    true,
  );
  assert.deepStrictEqual(
    controlsOf(findById(source.document, 'f')!).map((el) => el.attribs.name),
    ['a', 'd'],
  );
});

test('a <link> an application puts in a drawing is a sheet, as a script’s is, and one it parsed in a drawing is not', () => {
  const source = new HtmlSource();
  source.setSource('<svg><g id="g"></g></svg><p id="p"></p>', true);
  const g = findById(source.document, 'g')!;
  const own = createElement('link', { rel: 'stylesheet', href: 'own.css' });
  appendChild(g, own);
  source.touch();
  assert.deepStrictEqual(
    source.facts().sheets.map((sheet) => sheet.element),
    [own],
  );
  const [drawing] = parseFragment(
    '<svg><link rel="stylesheet" href="parsed.css"></svg>',
  ) as Element[];
  const parsed = drawing.children[0] as Element;
  // what it was made as stays with it, wherever it goes and in each copy
  appendChild(findById(source.document, 'p')!, parsed);
  appendChild(findById(source.document, 'p')!, parsed.cloneNode() as Element);
  source.touch();
  assert.deepStrictEqual(
    source.facts().sheets.map((sheet) => sheet.element),
    [own],
  );
  // a `<base>` the same way
  const [other] = parseFragment('<svg><base href="/p/"></svg>') as Element[];
  appendChild(g, other.children[0] as Element);
  source.touch();
  assert.strictEqual(source.facts().base, null);
  appendChild(g, createElement('base', { href: '/own/' }));
  source.touch();
  assert.strictEqual(source.facts().base, '/own/');
});

test('a fragment is read as what its context holds', () => {
  const inNamespace = (name: string, namespace?: string): Element => {
    const el = createElement(name);
    if (namespace !== undefined) el.namespace = namespace;
    return el;
  };
  const [drawing] = parseFragment(
    '<svg><g id="g"><title id="t"></svg>',
  ) as Element[];
  const g = findById(drawing, 'g')!;
  const name = (nodes: ChildNode[]) =>
    nodes.map((node) => (node as Element).name).join(' ');
  // SVG's own rules, which read as HTML nested each `<path/>` in the last,
  // and folded what its names keep in capitals
  for (const context of [g, inNamespace('g', SVG), inNamespace('svg', SVG)]) {
    assert.strictEqual(
      name(parseFragment('<path/><path/><clipPath/>', false, context)),
      'path path clipPath',
    );
  }
  assert.strictEqual(
    (
      parseFragment(
        '<mi/><mo/>',
        false,
        inNamespace('math', MATHML),
      ) as Element[]
    ).length,
    2,
  );
  // what breaks out of the context is HTML's until it closes, and the
  // context is there again after it, in all three engines
  const shape = (nodes: ChildNode[]): string =>
    nodes
      .map((node) =>
        node.type === 'text'
          ? (node as unknown as { data: string }).data.trim()
          : `${(node as Element).name}(${shape((node as Element).children)})`,
      )
      .filter(Boolean)
      .join(' ');
  for (const [markup, expected] of [
    ['<div><span/>x</div><path/><path/>', 'div(span(x)) path() path()'],
    ['<br><path/><path/>', 'br() path() path()'],
    ['<p>a</p><clipPath/>b', 'p(a) clipPath() b'],
    ['<svg><div></div></svg><path/>', 'svg() div() path()'],
    ['<b/>x', 'b(x)'],
  ]) {
    assert.strictEqual(
      shape(parseFragment(markup, false, g)),
      expected,
      markup,
    );
  }
  // every row is what `innerHTML` makes of `<link id=a><div id=b><link
  // id=c></div><a><link id=d></a>` in all three engines
  // the `<div>` that breaks out of SVG or MathML says it is HTML's, since
  // where it stands, in the context, says otherwise
  const HTML = 'http://www.w3.org/1999/xhtml';
  for (const [context, a, b, c, d] of [
    [g, SVG, HTML, undefined, SVG],
    [inNamespace('g', SVG), SVG, HTML, undefined, SVG],
    [inNamespace('svg', SVG), SVG, HTML, undefined, SVG],
    [findById(drawing, 't')!, undefined, undefined, undefined, undefined],
    [
      inNamespace('foreignObject', SVG),
      undefined,
      undefined,
      undefined,
      undefined,
    ],
    [inNamespace('title', SVG), undefined, undefined, undefined, undefined],
    [inNamespace('math', MATHML), MATHML, HTML, undefined, MATHML],
    [inNamespace('mrow', MATHML), MATHML, HTML, undefined, MATHML],
    [inNamespace('mi', MATHML), undefined, undefined, undefined, undefined],
    [createElement('div'), undefined, undefined, undefined, undefined],
    [createElement('g'), undefined, undefined, undefined, undefined],
    [null, undefined, undefined, undefined, undefined],
  ] as const) {
    const held = parseFragment(
      '<link id="a"><div id="b"><link id="c"></div><a><link id="d"></a>',
      false,
      context,
    );
    const holder = createElement('div', {}, held);
    const made = (id: string) => findById(holder, id)!.namespace;
    const named = context?.name ?? 'no context';
    assert.strictEqual(made('a'), a, `<link> in ${named}`);
    assert.strictEqual(made('b'), b, `<div> in ${named}`);
    assert.strictEqual(made('c'), c, `<link> in a <div> in ${named}`);
    assert.strictEqual(made('d'), d, `<link> after a <div> in ${named}`);
  }
});

test('a fragment can be parsed and spliced in', () => {
  const nodes = parseFragment('<em>hi</em>');
  assert.strictEqual(nodes.length, 1);
  const holder = createElement('div');
  appendChild(holder, nodes[0]);
  assert.strictEqual(holder.children[0], nodes[0]);
  assert.strictEqual(nodes[0].parent, holder);
});

test('a /> closes a void element and one in SVG, and opens any other', () => {
  // melbcss.com comments an attribute out as `/*target="_blank"*/`, which
  // is no comment inside a tag: the `/` before `>` read as a self-closing
  // flag, and the link was empty, its text beside it
  const serialize = (nodes: ChildNode[]): string =>
    nodes
      .map((node) =>
        node.type === 'text'
          ? (node as unknown as { data: string }).data
          : `<${(node as Element).name}>${serialize((node as Element).children)}</${(node as Element).name}>`,
      )
      .join('');
  assert.strictEqual(
    serialize(
      parseFragment(
        '<a href="" /*target="_blank"*/><address>TBD</address></a>' +
          '<div/>in<br/>div</div>' +
          '<svg><rect/><circle/></svg><math><mi/><mo>+</mo></math>' +
          // an integration point is closed too: it is read in SVG
          '<svg><title/><desc/><foreignObject/><path/></svg>',
      ),
    ),
    '<a><address>TBD</address></a>' +
      '<div>in<br></br>div</div>' +
      '<svg><rect></rect><circle></circle></svg>' +
      '<math><mi></mi><mo>+</mo></math>' +
      '<svg><title></title><desc></desc><foreignObject></foreignObject><path></path></svg>',
  );
});

test('a degenerately nested document is capped, not crashed', async () => {
  // The box tree stops at depth 512 (Blink flattens at the same number), so
  // fuzzer-shaped nesting cannot blow the stack five phases later.
  const depth = 4000;
  const source =
    '<div>'.repeat(depth) + '<p>bottom</p>' + '</div>'.repeat(depth);
  const result = await renderX11(
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, partial: false, 'data-testname': 'doc' }),
    ),
    { backend: 'mock' },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  // The capped content is dropped; the point is that nothing threw.
  assert.strictEqual(typeof el.textContent(), 'string');
  void result;
});

test('the head is shown where a stylesheet says so, as a browser shows it', async () => {
  // `display: none` by the UA sheet, like the rest of what has no box of
  // its own, and no longer skipped whatever the stylesheet said
  const { node } = await render(
    '<html><head><meta name="x" content="PASS"><title>T</title>' +
      '<style>head, meta { display: block } meta::before { content: attr(content) }</style>' +
      '</head><body><p>body</p></body></html>',
  );
  const text = drawnText(view(node));
  assert.ok(text.includes('PASS'), `the meta's ::before is drawn: ${text}`);
  assert.ok(!text.includes('T\n') && !text.startsWith('T'), 'the title is not');
  assert.ok(text.includes('body'));
});

test('head content with no <head> around it stays hidden, as in the head a browser implies', async () => {
  const { node } = await render(
    '<title>Title</title><style>* { display: block }</style><p>body</p>',
  );
  const text = view(node).textContent();
  assert.ok(!text.includes('Title'), `no title: ${text}`);
  assert.ok(!text.includes('display'), 'no stylesheet');
  assert.ok(text.includes('body'));
});

/** The style an element's box computed. */
function styleOf(el: HtmlViewNode, id: string): Record<string, unknown> {
  return (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
}

metric(
  'a <noscript> in the body is drawn, as a browser with scripting off draws it',
  async () => {
    // nothing here runs a script, so a noscript represents its children
    // (HTML 4.12.2): a page's fallback for a browser without JavaScript is
    // what this draws, where the UA sheet hid it as one with JavaScript does
    const { node } = await render(
      '<!DOCTYPE html><html><head><title>t</title></head><body>' +
        '<p id="p">before <noscript><a id="a" href="https://example.test/nojs" ' +
        'style="background: #00ff00">no JavaScript</a></noscript> after</p>' +
        '</body></html>',
    );
    const el = view(node);
    const a = el.elementRect(findById(el.document, 'a')!);
    assert.ok(a && a.width > 0 && a.height > 0, 'the link is laid out');
    assert.ok(
      (await fillsOf(el)).some((f) => f.style === parseColor('#00ff00')),
      'and its background painted',
    );
    assert.strictEqual(
      el.hrefAtPoint(...pointIn(el, 'a')),
      'https://example.test/nojs',
      'and it is a link',
    );
    // inline, as an element the UA sheet has no rule for is
    assert.deepStrictEqual(lineTextsOf(el, 'p'), [
      'before no JavaScript after',
    ]);
  },
);

metric(
  'a <noscript> in the head applies its stylesheets, as a browser with scripting off does',
  async () => {
    // with scripting off HTML's parser keeps a head noscript's <style> and
    // <link> in it (13.2.6.4.5, "in head noscript"), and they apply
    const { node } = await render(
      '<!DOCTYPE html><html><head><title>t</title>' +
        '<noscript><style>p { color: red }</style>' +
        '<link rel="stylesheet" href="nojs.css"></noscript>' +
        '</head><body><p id="p">x</p></body></html>',
      400,
      {
        onResource: (r: { url: string; kind: string }) =>
          r.kind === 'stylesheet' && r.url === 'nojs.css'
            ? { kind: 'stylesheet', text: 'p { margin-left: 13px }' }
            : null,
      },
    );
    const el = view(node);
    assert.strictEqual(styleOf(el, 'p').color, 'red');
    assert.strictEqual(styleOf(el, 'p').marginLeft, 13, 'and the linked one');
    const text = el.textContent();
    assert.ok(
      !text.includes('color'),
      `and nothing of the head drawn: ${text}`,
    );
  },
);

metric(
  "a <noscript> with no <head> around it draws what HTML's parser takes into the body",
  async () => {
    // at the top of the document a noscript is the implied head's, and with
    // scripting off the parser moves what it holds that is not head content
    // into the body (13.2.6.4.5): the link is drawn, the sheet applies and,
    // as the head's, stays hidden whatever another sheet says
    const { node } = await render(
      '<noscript><style>p { color: red }</style>' +
        '<a id="a" href="https://example.test/nojs">no JavaScript</a></noscript>' +
        '<style>* { display: block }</style><p id="p">x</p>',
    );
    const el = view(node);
    const text = el.textContent();
    assert.ok(text.includes('no JavaScript'), `the link is drawn: ${text}`);
    assert.ok(!text.includes('color'), 'and the sheet is not');
    assert.strictEqual(styleOf(el, 'p').color, 'red');
  },
);

metric(
  'a newline straight after a <pre> start tag is no part of its text',
  async () => {
    // HTML's parser drops it as an authoring convenience (13.2.6.4.7), so a
    // code block written `<pre>` and a line break starts on its first line
    // of code, and a second newline is a blank line
    const { node } = await render(
      '<pre id="p">\nfirst\n  second</pre><pre id="q">\n\nafter a blank</pre>' +
        '<pre id="r">\r\ncrlf</pre>',
    );
    const el = view(node);
    assert.deepStrictEqual(lineTextsOf(el, 'p'), ['first\n', '  second']);
    assert.deepStrictEqual(lineTextsOf(el, 'q'), ['\n', 'after a blank']);
    assert.deepStrictEqual(lineTextsOf(el, 'r'), ['crlf']);
    assert.ok(!el.textContent().startsWith('\n'), 'nor of the document');
  },
);

test('a CDATA section the input ends in is its text in a drawing, and a comment that starts with one stays a comment', () => {
  documentHolds([
    ['<svg><![CDATA[foo', 'html(head() body(s:svg("foo")))'],
    ['<svg><![CDATA[', 'html(head() body(s:svg()))'],
    ['<svg><![CDATA[]]', 'html(head() body(s:svg("]]")))'],
    ['<svg><![CDATA[</svg>a', 'html(head() body(s:svg("</svg>a")))'],
    ['<math><![CDATA[x', 'html(head() body(m:math("x")))'],
    ['<svg><!--[CDATA[foo', 'html(head() body(s:svg(#"[CDATA[foo")))'],
    ['<p><![CDATA[foo', 'html(head() body(p(#"[CDATA[foo")))'],
  ]);
});

test('a doctype the input ends in is emitted, and puts the document in quirks mode', () => {
  for (const markup of ['<!DOCTYPE', '<!DOCTYPE html pu', '<!doctype html']) {
    const source = new HtmlSource();
    source.setDocument(true);
    source.setSource(markup, true);
    const first = source.document.children[0] as unknown as {
      type: string;
      data: string;
    };
    assert.strictEqual(first.type, 'directive', markup);
    assert.ok(/^!doctype/i.test(first.data), markup);
    assert.strictEqual(isQuirksDocument(source.document), true, markup);
    assert.strictEqual(
      documentShape(markup),
      'html(head() body())',
      JSON.stringify(markup),
    );
  }
  // one cut short before its keyword is a bogus comment
  assert.strictEqual(documentShape('<!DOCT'), '#"DOCT" html(head() body())');
  // and one that ends is no quirks
  const whole = new HtmlSource();
  whole.setDocument(true);
  whole.setSource('<!DOCTYPE html>', true);
  assert.strictEqual(isQuirksDocument(whole.document), false);
});

test('an HTML 4.01 doctype with an empty system identifier is quirks mode, as one with none is', () => {
  const quirks = (markup: string): boolean => {
    const source = new HtmlSource();
    source.setDocument(true);
    source.setSource(markup, true);
    return isQuirksDocument(source.document);
  };
  for (const kind of ['Frameset', 'Transitional']) {
    const pub = `"-//W3C//DTD HTML 4.01 ${kind}//EN"`;
    assert.strictEqual(quirks(`<!DOCTYPE html PUBLIC ${pub}>`), true, kind);
    assert.strictEqual(quirks(`<!DOCTYPE html PUBLIC ${pub} "">`), true, kind);
    assert.strictEqual(
      quirks(
        `<!DOCTYPE html PUBLIC ${pub} "http://www.w3.org/TR/html4/x.dtd">`,
      ),
      false,
      kind,
    );
  }
});

test('a <template for> patches the markers it names: a start to its end replaced, a marker put before, each case-sensitive, and an unmatched template left inert', () => {
  const source = new HtmlSource();
  source.setSource(
    '<div id="placeholder"><?Start name="a"?><?ENd><?MARKER name="b"?><?marker Name="d"><?marker name="E"><?marker name="f"></div>' +
      '<template for="a">a</template><template for="b">b</template><template for="d">d</template>' +
      '<template for="e">e</template><template for="E">E</template><template for="f">f</template>' +
      '<p id="p">A: <?start name="w1">Loading…<?end> end</p>' +
      '<p id="q"><?start name="u">to the end<i>i</i></p>' +
      '<template for="w1"><b>one</b></template>' +
      '<template for="u"><b>u</b><div id="box"><?start name="n">old<?end></div><template for="n">new</template></template>',
    true,
  );
  const doc = source.document as unknown as ChildNode;
  const all = (n: ChildNode): ChildNode[] => [
    n,
    ...((n as Element).children ?? []).flatMap(all),
  ];
  const nodes = all(doc);
  const byId = (id: string) =>
    nodes.find((n) => (n as Element).attribs?.id === id) as Element;
  const textOf = (n: ChildNode): string =>
    n.type === 'text'
      ? (n as unknown as { data: string }).data
      : ((n as Element).children ?? []).map(textOf).join('');
  assert.strictEqual(textOf(byId('placeholder')), 'Ef');
  assert.strictEqual(
    nodes.filter(
      (n) => (n as Element).name === 'template' && (n as Element).attribs.for,
    ).length,
    4,
    'the four unmatched templates stay',
  );
  assert.strictEqual(textOf(byId('p')), 'A: one end');
  assert.deepStrictEqual(
    byId('p').children.map((n) => n.type),
    ['text', 'tag', 'text'],
    'the markers go with what they held',
  );
  assert.strictEqual(
    textOf(byId('q')),
    'unew',
    'a start with no end runs to its parent end, and a template it brings patches in turn',
  );
  const unmatched = byId('placeholder').children[3] as unknown as {
    type: string;
    name: string;
  };
  assert.strictEqual(unmatched.type, 'directive');
  assert.strictEqual(
    unmatched.name,
    '?marker',
    'an unmatched marker is still a processing instruction',
  );
});

test("a <template for> patches the markers of what holds it, in its target's language, and takes nothing of HTML's in an SVG one", () => {
  const source = new HtmlSource();
  source.setSource(
    '<!doctype html><head><?marker name="h"></head><body>' +
      '<div id="out"><?marker name="d"></div>' +
      '<div id="in"><?marker name="d" name="d"><?marker name="d"><template for="d">x</template></div>' +
      '<svg id="svg"><?marker name="s"></svg>' +
      '<template for="s"><clippath></clippath><p>p</p></p><style>a</style></template>' +
      '<math><mi id="mi"><?marker name="m"></mi></math><template for="m">m</template>' +
      '<template for="h"><meta name="k"></template>' +
      '<table><template for="none"><tr><td></td></tr></template><tr><td id="td">t</td></tr></table>',
    true,
  );
  const all = (n: ChildNode): ChildNode[] => [
    n,
    ...((n as Element).children ?? []).flatMap(all),
  ];
  const nodes = all(source.document as unknown as ChildNode);
  const byId = (id: string) =>
    nodes.find((n) => (n as Element).attribs?.id === id) as Element;
  const names = (n: Element) =>
    n.children.map((c) => (c as Element).name ?? c.type);
  assert.deepStrictEqual(names(byId('out')), ['?marker'], 'out of scope');
  assert.deepStrictEqual(names(byId('in')), ['?marker', 'text']);
  // a tag that would end the drawing is ignored in it
  assert.deepStrictEqual(names(byId('svg')), ['clipPath', 'text', 'style']);
  assert.deepStrictEqual(names(byId('mi')), ['?marker'], 'MathML text');
  const head = nodes.find((n) => (n as Element).name === 'head') as Element;
  assert.deepStrictEqual(names(head), ['meta'], 'the head from the body');
  assert.strictEqual((byId('td').parent as Element).name, 'tr');
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'what a <template for> holds goes where its markers are as it is parsed: its scripts run there, it follows a target a script moves, and observers hear each step in one batch',
  async () => {
    // WPT's template-for-move-while-appending and -mutation-records
    const page = await scriptedPage(
      '<div id="t"><?start name="p">old<b>b</b><?end></div><div id="u"></div>' +
        `<script>
         var t = document.getElementById('t'), seen = [], batches = 0;
         new MutationObserver(function (records) {
           batches += 1;
           seen.push(records.map(function (r) {
             return [].map.call(r.addedNodes, function (n) { return '+' + n.nodeName; }).join('') +
               [].map.call(r.removedNodes, function (n) { return '-' + n.nodeName; }).join('');
           }).join(' '));
         }).observe(t, { childList: true });
         </script>` +
        '<template for="p">A<i>i</i></template>' +
        '<script>1</script>' +
        '<div id="v"><?marker name="q"></div>' +
        `<template for="q">1<script>
         document.currentScript.remove();
         document.getElementById('u').append(document.getElementById('v'));
         </script>2</template>
         <script>console.log('out ' + JSON.stringify([seen, batches, document.getElementById('u').textContent,
           document.querySelectorAll('template').length]))</script>`,
    );
    const [seen, batches, moved, left] = JSON.parse(await page.until('out'));
    assert.deepStrictEqual(seen, ['-#text -B +#text +I -start -end']);
    assert.strictEqual(batches, 1);
    assert.strictEqual(moved, '12');
    assert.strictEqual(left, 0);
    page.result.unmount();
  },
);

test('a document whose <template for> patches draws what it brought, and draws nothing of the markers left', async () => {
  const { node } = await render(
    '<p>A: <?start name="w1">Loading…<?end></p><p>B: <?marker name="w2"><?marker name="none"></p>' +
      '<template for="w1"><b>patched one</b></template>' +
      '<template for="w2"><b>patched two</b></template>',
  );
  assert.strictEqual(
    drawnText(view(node)).replace(/\s+/g, ' ').trim(),
    'A: patched oneB: patched two',
  );
});
