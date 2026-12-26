// Type-level test: the declarations compile against react-x11's JSX
// namespace, both as a component and as the raw `<htmlview>` element the
// component's augmentation adds.
import { Html, useHtmlHandle } from '../../src/index.js';
import { createHtmlElement, parseHtmlFragment } from '../../src/index.js';
import type {
  HtmlControlRect,
  HtmlDocument,
  HtmlDomEvent,
  HtmlElement,
  HtmlFieldSelection,
  HtmlProps,
  HtmlResourceRequest,
  HtmlResourceResult,
  HtmlScriptRequest,
} from '../../src/index.js';

export const asComponent = (
  <box style={{ overflow: 'scroll', flexGrow: 1 }}>
    <Html
      source="<h1>Hello</h1><p>a <em>document</em></p>"
      partial={false}
      selectable
      scrollbars="classic"
      stylesheet="p { margin: 0 }"
      fontSize={15}
      monoFamily="'JetBrains Mono', monospace"
      onLink={(href, ev) => {
        void href;
        void ev.x;
      }}
      onScript={(script) => {
        // Handed over, never run: the text is a string like any other.
        void script.text.length;
        void script.src;
        void script.type;
      }}
      onResource={(request) => {
        if (request.kind === 'stylesheet')
          return { kind: 'stylesheet', text: '' };
        return null;
      }}
      onControlChange={(element, value) => {
        void element.attribs.name;
        void value;
      }}
      style={{ padding: 12 }}
    />
  </box>
);

// A resource handler may be async, and may hand back an image it decoded.
const resource = async (
  request: HtmlResourceRequest,
): Promise<HtmlResourceResult | null> => {
  if (request.kind === 'image') {
    return { kind: 'image', bytes: new Uint8Array(0) };
  }
  return { kind: 'stylesheet', text: 'body { margin: 0 }' };
};
void resource;

// The stylesheet prop takes one or several.
const sheets: HtmlProps['stylesheet'] = ['a { color: red }', 'p { margin: 0 }'];
export const withSheets = <Html source="<p>x</p>" stylesheet={sheets} />;

// The handle exposes the live DOM, and the DOM helpers speak it.
export function WithHandle(): React.ReactElement {
  const handle = useHtmlHandle();
  const doc: HtmlDocument | null = handle.document;
  if (doc) {
    const inserted: HtmlElement = createHtmlElement('p', { class: 'note' });
    void inserted.attribs.class;
    void parseHtmlFragment('<b>bold</b>').length;
    void handle.title;
    void handle.elementAt(0, 0);
    handle.refresh();
  }
  return <Html source="<p>x</p>" ref={handle.ref} />;
}

// The rects the element reports for its form controls.
const rect: HtmlControlRect = {
  element: createHtmlElement('input'),
  kind: 'input',
  x: 0,
  y: 0,
  width: 100,
  height: 24,
  fontFamily: 'sans-serif',
  fontSize: 14,
};
void rect;

const script: HtmlScriptRequest['type'] = 'text/javascript';
void script;

// A stylesheet may come back as bytes, with the charset the protocol named,
// and the document's own encoding is a prop.
export const withBytes = (
  <Html
    source="<link rel=stylesheet href=a.css><p>x</p>"
    charset="windows-1252"
    onResource={(request): HtmlResourceResult | null =>
      request.kind === 'stylesheet'
        ? { kind: 'stylesheet', bytes: new Uint8Array(0), charset: 'shift_jis' }
        : null
    }
  />
);

// A host that runs the scripts: it says so, hears what happens before it
// happens, and cancels with false.
export const scripted = (
  <Html
    source="<a href=/x>x</a>"
    scripting
    onDomEvent={(event: HtmlDomEvent) => {
      void event.target.attribs.href;
      void event.x;
      void event.key;
      void event.submitter;
      if (event.type === 'click' && event.cancelable) return false;
    }}
    onParsed={() => {}}
    onLoaded={() => {}}
  />
);

// What the handle gives a script host.
export function ScriptHost(): React.ReactElement {
  const handle = useHtmlHandle();
  const doc = handle.document;
  const el = doc && (doc.children[0] as HtmlElement);
  if (el) {
    const value: string | boolean | null = handle.controlValue(el);
    void value;
    const set: boolean = handle.setControlValue(el, 'x');
    void set;
    // a field's selection, in UTF-16 code units, as a script's
    const selected: HtmlFieldSelection | null = handle.controlSelection(el);
    void selected?.direction;
    const took: boolean = handle.setControlSelection(el, 0, 1, 'backward');
    void took;
    // a select's menu dropped, as a script's showPicker() drops it
    const dropped: boolean = handle.showPicker(el);
    void dropped;
    void handle.focus(el);
    handle.blur();
    const active: HtmlElement | null = handle.activeElement;
    void active;
    void handle.activate(el);
    handle.submitForm(el, null);
    const valid: boolean = handle.reportValidity(el);
    void valid;
    handle.resetForm(el);
    const style = handle.computedStyle(el, 'before');
    void style?.color;
  }
  return <Html source="<p>x</p>" ref={handle.ref} />;
}
