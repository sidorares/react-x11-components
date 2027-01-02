// <Html> — what an assistive technology is told of a document's elements:
// the computed role and the accessible name (`accessibility.ts`), which the
// handle answers and the focus stops and form widgets hand core's
// accessibility tree, and which WPT's `test_driver.get_computed_role` and
// `get_computed_label` read through the handle.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html, HtmlViewNode, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import type { Element as DocElement } from '../../src/html/dom.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, findById, h, scriptedPage } from './harness.js';

afterEach(cleanup);

/** A document rendered, with its handle. */
async function rendered(source: string, a11y = false) {
  const out: { handle: HtmlHandle | null } = { handle: null };
  function Doc() {
    const handle = useHtmlHandle();
    out.handle = handle;
    return h(Html, { source, partial: false, ref: handle.ref });
  }
  const result = await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Doc)),
    FONTS
      ? { width: 440, height: 600, fonts: FONTS, a11y }
      : { backend: 'mock', a11y },
  );
  // the widgets and the stops mount once the controls are reported
  await act();
  const handle = out.handle!;
  const byId = (id: string) =>
    findById(handle.document, id) as unknown as DocElement;
  const told = (id: string) => handle.accessibility(byId(id))!;
  return { result, handle, byId, told };
}

/** Each element with an id and a `data-role` or a `data-name`, and what the
 *  handle answers for it where that differs. */
async function mismatches(source: string): Promise<string[]> {
  const { handle, told } = await rendered(source);
  const out: string[] = [];
  const walk = (node: unknown): void => {
    const n = node as {
      attribs?: Record<string, string>;
      children?: unknown[];
    };
    const id = n.attribs?.id;
    if (id) {
      const { role, name } = told(id);
      const wantRole = n.attribs!['data-role'];
      const wantName = n.attribs!['data-name'];
      if (wantRole !== undefined && role !== wantRole) {
        out.push(`${id}: role ${role}, not ${wantRole}`);
      }
      if (wantName !== undefined && name !== wantName) {
        out.push(
          `${id}: name ${JSON.stringify(name)}, not ${JSON.stringify(wantName)}`,
        );
      }
    }
    for (const child of n.children ?? []) walk(child);
  };
  walk(handle.document);
  return out;
}

test('an element is the role HTML-AAM maps it to, by WebDriver’s names', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <a id="link" href="#" data-role="link">x</a>
      <a id="anchor" data-role="generic">x</a>
      <img id="img" alt="x" data-role="image" src="data:,">
      <img id="decor" alt="" data-role="none" src="data:,">
      <img id="named" alt="" aria-label="x" data-role="image" src="data:,">
      <input id="text" data-role="textbox">
      <input id="search" type="search" data-role="searchbox">
      <input id="number" type="number" data-role="spinbutton">
      <input id="switch" type="checkbox" switch data-role="switch">
      <input id="submit" type="submit" data-role="button">
      <select id="select" data-role="combobox"><option>x</option></select>
      <select id="list" size="3" data-role="listbox"><option>x</option></select>
      <section id="section" data-role="generic">x</section>
      <section id="region" aria-label="x" data-role="region">x</section>
      <footer id="footer" data-role="contentinfo">x</footer>
      <main><footer id="in-main" data-role="sectionfooter">x</footer>
        <aside id="aside" data-role="complementary">x</aside></main>
      <article><aside id="in-article" data-role="generic">x</aside>
        <aside id="named-aside" title="x" data-role="complementary">x</aside>
      </article>
      <ul><li id="item" data-role="listitem">x</li>
        <div><li id="wrapped" data-role="listitem">x</li></div></ul>
      <li id="orphan" data-role="generic">x</li>
      <ul role="none"><li id="presented" data-role="generic">x</li></ul>
      <ul aria-owns="owned"></ul><li id="owned" data-role="listitem">x</li>
      <table><thead><tr><th id="col" data-role="columnheader">a</th></tr></thead>
        <tbody><tr id="row" data-role="row"><th id="rowhead" data-role="rowheader">1</th>
          <td id="cell" data-role="cell">2</td></tr></tbody></table>
      <p id="p" data-role="paragraph">x</p>
      <div id="div" data-role="generic">x</div>
      <div id="drag" draggable="true" data-role="group">x</div>
    `),
    [],
  );
});

test('what nothing renders is in no accessibility tree and its role is none, a popover not showing among it', async () => {
  // as Chromium and Firefox answer (WPT's popover-minimum-role): shown, a
  // popover with no role of its own is a group
  assert.deepStrictEqual(
    await mismatches(`
      <div id="popover" popover data-role="none">x</div>
      <div id="shown" popover style="display: block" data-role="group">x</div>
      <button id="gone" style="display: none" data-role="none">x</button>
      <div style="display: none"><p id="inside" data-role="none">x</p></div>
      <div id="invisible" style="visibility: hidden" data-role="generic">x</div>
    `),
    [],
  );
});

test('a role attribute is its first role, and role=none gives way where it would hide something', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <nav id="foo" role="foo" data-role="navigation">x</nav>
      <div id="fallback" role="foo button" data-role="button">x</div>
      <div id="cased" role="foo ReGiOn" aria-label="x" data-role="region">x</div>
      <nav id="unnamed" role="region" data-role="navigation">x</nav>
      <nav id="regroup" role="region group" data-role="group">x</nav>
      <div id="img" role="img" data-role="image">x</div>
      <div id="directory" role="directory" data-role="list">x</div>
      <nav id="abstract" role="widget" data-role="navigation">x</nav>
      <div id="none" role="presentation" data-role="generic">x</div>
      <h1 id="focusable" role="none" tabindex="-1" data-role="heading">x</h1>
      <h1 id="global" role="none" aria-label="x" data-role="heading">x</h1>
      <h1 id="local" role="none" aria-level="2" data-role="generic">x</h1>
      <div id="zero-width" role="button&#8203;" data-role="generic">x</div>
      <table role="none"><tr><td id="cut" aria-describedby="x" data-role="generic">x</td></tr></table>
    `),
    [],
  );
});

test('a name comes from a reference, then aria-label, then the element’s own label, then its content, then its title', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <span id="a">first</span><span id="b">second</span>
      <button id="refs" aria-labelledby="a b" aria-label="no" data-name="first second">x</button>
      <div id="self" role="group" aria-label="self" aria-labelledby="self a" data-name="self first"></div>
      <a id="missing" href="#" aria-labelledby="nothing" data-name="content">content</a>
      <button id="aria" aria-label=" label " title="no" data-name="label">x</button>
      <button id="blank" aria-label="   " data-name="content">content</button>
      <a id="titled" href="#" title="title" data-name="title"></a>
      <div id="group" role="group" title="title" data-name="title">content</div>
      <b id="b-el" data-name="">not named by its content</b>
      <label for="field">field label</label><input id="field" title="no" data-name="field label">
      <label>wrapped <input id="wrapped" type="checkbox" data-name="wrapped"></label>
      <input id="hint" placeholder="hint" data-name="hint">
      <input id="hint-title" placeholder="hint" title="title" data-name="title">
      <input id="go" type="submit" value="Go" data-name="Go">
      <input id="submit" type="submit" data-name="Submit">
      <img id="alt" alt="alt" title="no" src="data:," data-name="alt">
      <img id="empty-alt" alt="" title="no" src="data:," data-name="">
      <fieldset id="fieldset"><legend hidden>hidden</legend><legend>shown</legend></fieldset>
      <table id="table"><caption>caption</caption><tr><td>x</td></tr></table>
      <nav id="spaces" aria-labelledby="s1 s2"><span id="s1">verify</span><span id="s2">spaces</span></nav>
    `),
    [],
  );
  const { told } = await rendered(
    '<fieldset id="f"><legend hidden>hidden</legend><legend>shown</legend></fieldset>' +
      '<table id="t"><caption>caption</caption><tr><td>x</td></tr></table>' +
      '<nav id="n" aria-labelledby="s1 s2"><span id="s1">verify</span><span id="s2">spaces</span></nav>',
  );
  assert.strictEqual(told('f').name, 'shown');
  assert.strictEqual(told('t').name, 'caption');
  assert.strictEqual(told('n').name, 'verify spaces');
});

test('what is hidden is no part of a name, but what a reference names hidden is read whole, and what is not rendered is still named', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <button id="content" data-name="visible">
        <span aria-hidden="true">aria hidden,</span><span hidden>hidden,</span>
        <span style="display:none">none,</span><span>visible</span></button>
      <span id="gone" style="display:none">foo <span>bar</span></span>
      <button id="whole" aria-labelledby="gone" data-name="foo bar">x</button>
      <span id="part">foo <span style="display:none">bar</span></span>
      <button id="partly" aria-labelledby="part" data-name="foo">x</button>
      <h2 id="visibility" data-name="shown, again">shown,
        <span style="visibility:hidden">hidden, <span style="visibility:visible">again</span></span></h2>
      <label for="hidden-label" hidden>hidden label</label>
      <input id="hidden-label" data-name="">
      <dialog id="closed" title="closed dialog" data-name="closed dialog"></dialog>
      <audio id="silent" aria-label="no controls" data-name="no controls"></audio>
    `),
    [],
  );
});

test('a name reads the text as the document draws it, and what its ::before and ::after draw', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <style>
        .before::before { content: "before "; }
        .after::after { content: " after"; }
        .counted::before { counter-set: n 5051; content: counter(n) " "; }
        .block > span { display: block; }
        .seq { counter-reset: seq; }
        .spoken::before { counter-increment: seq; content: "" / counter(seq); }
        .mark::after { content: "*" / "required"; }
      </style>
      <select size="4">
        <optgroup id="legend" label="attribute" data-name="legend"><legend>legend</legend><option>a</option></optgroup>
        <optgroup id="late" label="attribute" data-name="attribute"><option>b</option><legend>legend</legend></optgroup>
      </select>
      <div class="seq">
        <button id="first" class="spoken" data-name="1 go">go</button>
        <h4 id="second" class="spoken" data-name="2 go">go</h4>
        <button id="mark" class="mark" data-name="save required">save</button>
      </div>
      <h1 id="upper" style="text-transform:uppercase" data-name="CALL US">Call us</h1>
      <button id="space" data-name="button label">
        button
        label
      </button>
      <h3 id="nbsp" data-name="a b">a&nbsp;b</h3>
      <a id="inline" href="#" data-name="onetwo"><span>one</span><span>two</span></a>
      <a id="block" href="#" class="block" data-name="one two"><span>one</span><span>two</span></a>
      <button id="generated" class="before after" data-name="before label after">label</button>
      <h3 id="counter" class="counted" data-name="5051 label">label</h3>
      <a id="image" href="#" data-name="one two three"><span>one</span> <img alt="two" src="data:,"> <span>three</span></a>
    `),
    [],
  );
});

test('a control in another’s name is what it holds', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <label>
        <input id="check" type="checkbox" data-name="Flash the screen 3 times">
        Flash the screen <input id="times" value="3" aria-label="number of times" data-name="number of times"> times
      </label>
      <label><input id="select-check" type="checkbox" data-name="Pick 2 of them">
        Pick <select><option>1</option><option selected>2</option></select> of them</label>
      <label><input id="range-check" type="checkbox" data-name="Turn it to 7">
        Turn it to <span role="slider" aria-valuenow="7" tabindex="0">seven</span></label>
    `),
    [],
  );
});

test('aria-owns takes an element into what owns it, out of what hides it', async () => {
  assert.deepStrictEqual(
    await mismatches(`
      <button id="play" aria-owns="label" data-name="Play">
        <div aria-hidden="true"><span id="label">Play</span><span>Pause</span></div></button>
      <a id="link" href="#" aria-owns="warning" data-name="W3C (new window)">W3C</a>
      <div aria-hidden="true"><span id="warning"> (new window)</span></div>
      <h3 id="kept" data-name="treasure"><span hidden aria-owns="treasure">no</span>
        <mark id="treasure">treasure</mark></h3>
    `),
    [],
  );
});

test('a shadow tree is read as it is drawn, and its ids are its own', async () => {
  const { handle, byId, told } = await rendered(
    '<label id="label"><div id="host"><template shadowrootmode="open">' +
      '<span id="inner">from the shadow</span></template></div></label>' +
      '<button id="named" aria-labelledby="label">x</button>' +
      '<button id="none" aria-labelledby="inner">fallback</button>',
  );
  assert.ok(byId('host'));
  assert.strictEqual(told('named').name, 'from the shadow');
  // an id in a shadow tree is not the document's to reference
  assert.strictEqual(told('none').name, 'fallback');
  assert.strictEqual(handle.accessibility(byId('named'))!.role, 'button');
});

test('the stops and the widgets tell core’s accessibility tree what the handle answers', async () => {
  const { result, told } = await rendered(
    // the first and the last stops are mounted, and the widgets
    '<span id="ref">Referenced name</span>' +
      '<a id="link" href="#" aria-labelledby="ref">link text</a>' +
      '<label for="field">Field label</label><input id="field">' +
      '<label><input id="check" type="checkbox"> Remember me</label>' +
      '<div id="tab" role="tab" tabindex="0">Settings</div>',
    true,
  );
  const at = (
    result as unknown as {
      at: { focusables(): { name: string; role: string }[] };
    }
  ).at;
  const names = at.focusables().map((stop) => stop.name);
  for (const id of ['link', 'tab', 'field', 'check']) {
    const { name } = told(id);
    assert.ok(name, `${id} has a name`);
    assert.ok(
      names.includes(name),
      `${id}'s "${name}" in ${JSON.stringify(names)}`,
    );
  }
  assert.strictEqual(told('link').name, 'Referenced name');
  assert.strictEqual(told('field').name, 'Field label');
  assert.strictEqual(told('check').name, 'Remember me');
  const roles = at.focusables().map((stop) => stop.role);
  assert.ok(roles.includes('page tab'), JSON.stringify(roles));
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a custom element’s internals give it a role and a name where it has no attribute of its own',
  async () => {
    // HTML 4.13.7.6, a custom element's default ARIA semantics; WPT
    // custom-elements/ElementInternals-role
    const page = await scriptedPage(
      `<script>
       customElements.define('my-tab', class extends HTMLElement {
         constructor() {
           super();
           const internals = this.attachInternals();
           internals.role = 'tab';
           internals.ariaLabel = 'from internals';
           this.internals = internals;
         }
       });
       </script>
       <my-tab id="plain"></my-tab>
       <my-tab id="own" role="button" aria-label="its own"></my-tab>
       <my-tab id="cleared"></my-tab>
       <script>
       document.getElementById('cleared').internals.role = null;
       console.log('out ready');
       </script>`,
    );
    await page.until('out');
    let node: HtmlViewNode | null = null;
    const find = (n: unknown): void => {
      if (node) return;
      if (n instanceof HtmlViewNode) node = n;
      for (const c of (n as { children?: unknown[] }).children ?? []) find(c);
    };
    find((page.result as unknown as { windowNode: unknown }).windowNode);
    const v = node as unknown as HtmlViewNode;
    const told = (id: string) =>
      v.accessibility(findById(v.document, id) as unknown as DocElement);
    assert.deepStrictEqual(
      ['plain', 'own', 'cleared'].map((id) => told(id)),
      [
        { role: 'tab', name: 'from internals' },
        { role: 'button', name: 'its own' },
        { role: 'generic', name: 'from internals' },
      ],
    );
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a custom element’s internals name it by ariaLabelledByElements where it says nothing of its own',
  async () => {
    // HTML 4.13.7.6: the internals' elements are its default semantics,
    // which its attribute, valid or not, and its own elements go over
    // (WPT's custom-elements/element-internals-aria-element-reflection)
    const page = await scriptedPage(
      `<script>
       customElements.define('my-x', class extends HTMLElement {
         constructor() { super(); this.i = this.attachInternals(); }
       });
       </script>
       <my-x id="plain"></my-x><my-x id="attr" aria-labelledby="b"></my-x>
       <my-x id="bad" aria-labelledby="missing"></my-x><my-x id="own"></my-x>
       <div id="a">From internals</div><div id="b">From attribute</div>
       <div id="c">From the element</div>
       <script>
       for (const el of document.querySelectorAll('my-x')) {
         el.i.ariaLabelledByElements = [document.getElementById('a')];
       }
       document.getElementById('own').ariaLabelledByElements = [document.getElementById('c')];
       console.log('out ready');
       </script>`,
    );
    await page.until('out');
    let node: HtmlViewNode | null = null;
    const find = (n: unknown): void => {
      if (node) return;
      if (n instanceof HtmlViewNode) node = n;
      for (const c of (n as { children?: unknown[] }).children ?? []) find(c);
    };
    find((page.result as unknown as { windowNode: unknown }).windowNode);
    const v = node as unknown as HtmlViewNode;
    const named = (id: string) =>
      v.accessibility(findById(v.document, id) as unknown as DocElement)?.name;
    assert.deepStrictEqual(['plain', 'attr', 'bad', 'own'].map(named), [
      'From internals',
      'From attribute',
      '',
      'From the element',
    ]);
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "the elements a page's script sets as ariaLabelledByElements name the element, while they are in its tree",
  async () => {
    // HTML 2.6.1, reflected element references (WPT's
    // html/dom/aria-element-reflection-labelledby): the attribute they
    // leave is '', which named nothing
    const page = await scriptedPage(
      `<input id="field"><span id="label">From the label</span>
       <input id="later">
       <script>
       document.getElementById('field').ariaLabelledByElements =
         [document.getElementById('label')];
       var loose = document.createElement('span');
       loose.textContent = 'Not in the document';
       document.getElementById('later').ariaLabelledByElements = [loose];
       console.log('out ready');
       </script>`,
    );
    await page.until('out');
    let node: HtmlViewNode | null = null;
    const find = (n: unknown): void => {
      if (node) return;
      if (n instanceof HtmlViewNode) node = n;
      for (const c of (n as { children?: unknown[] }).children ?? []) find(c);
    };
    find((page.result as unknown as { windowNode: unknown }).windowNode);
    const v = node as unknown as HtmlViewNode;
    const name = (id: string) =>
      v.accessibility(findById(v.document, id) as unknown as DocElement)?.name;
    assert.strictEqual(name('field'), 'From the label');
    assert.strictEqual(name('later'), '');
    page.result.unmount();
  },
);

test("an image map's area is rendered as its map is, and a link where it has an href", async () => {
  // the sheet's `area { display: none }` (HTML 15.3.1) is no hiding: an
  // area is drawn by the image its map serves (HTML-AAM, WPT's
  // html-aam/area-role)
  assert.deepStrictEqual(
    await mismatches(
      '<map name="m"><area id="link" shape="rect" coords="0,0,15,15" href="#" alt="x" data-role="link">' +
        '<area id="plain" shape="rect" coords="15,15,31,31" alt="x" data-role="generic"></map>' +
        '<img usemap="#m" alt="x" style="width:32px;height:32px">',
    ),
    [],
  );
});

test("what an element's aria-actions names is no part of its name, however deep or wherever it is read, and a space a text starts in is no end of it", async () => {
  // WPT's aria-actions-host-accname-descendants
  assert.deepStrictEqual(
    await mismatches(`
      <div id="deep" role="menuitem" tabindex="0" aria-actions="e1" data-name="Save Help End">
        Save <span><span><button id="e1" data-name="Edit">Edit</button>
        <button>Help</button></span></span> End
      </div>
      <div id="inner" role="menuitem" tabindex="0" aria-actions="e2" data-name="Save Inner Help End">
        Save <div id="own" role="button" tabindex="0" aria-actions="e3" data-name="Inner Edit">
          Inner <button id="e2">Edit</button> <button id="e3">Help</button></div> End
      </div>
      <div id="by" role="menuitem" tabindex="0" aria-actions="e4" aria-labelledby="cap" data-name="Save End"></div>
      <span id="cap">Save <span><button id="e4">Edit</button></span> End</span>
      <label for="field">Save <a id="e5" href="#">Edit</a> End</label>
      <input id="field" aria-actions="e5" data-name="Save End">`),
    [],
  );
});
