// What a web-platform-tests page is handed by whoever runs it, shared by the
// two runners that load WPT's own server: `testharness.tsx`, which shows a
// test in `<Html scripts>` on the in-process X server, and `cdp.ts`, which
// drives the example browser over the Chrome DevTools Protocol on any
// backend. Where a test is served from, the `testharnessreport.js` that
// reports its results on the console, the `testdriver-vendor.js` that sends
// test_driver's commands to the runner by the page's `fetch`, how a key a
// test names is typed, and a reftest's references.

export const HOST = 'web-platform.test';
// the ports `./wpt serve` listens on: its defaults, or what its
// `config.json` moved them to where another server holds those
export const HTTP_PORT = Number(process.env.WPT_HTTP_PORT || 8000);
export const HTTPS_PORT = Number(process.env.WPT_HTTPS_PORT || 8443);
export const H2_PORT = Number(process.env.WPT_H2_PORT || 9000);

/** What the harness's own timeouts are multiplied by, and the time a test is
 *  given here with them: wptrunner's `--timeout-multiplier`, for a machine
 *  with more to run than it has cores. 1 is every result's that is compared
 *  with a browser's. */
export const TIMEOUT_MULTIPLIER =
  Number(process.env.WPT_TIMEOUT_MULTIPLIER) || 1;

/** The address wpt.fyi runs a test at: https for `.https.` and `.h2.`, and
 *  for a service worker's variant, which WPT's manifest forces onto https
 *  (`force_https`); a subdomain for `.www.`. */
export function urlFor(test: string): string {
  const [name, query = ''] = test.split('?');
  const sub = /\.www\./.test(name) ? 'www.' : '';
  // a variant says so as the file's name does (`?wpt_flags=https`), as
  // wptrunner reads a test's flags
  const flags = new URLSearchParams(query).getAll('wpt_flags');
  if (/\.h2\./.test(name) || flags.includes('h2')) {
    return `https://${sub}${HOST}:${H2_PORT}/${test}`;
  }
  if (
    /\.https\.|\.serviceworker(?:-module)?\.html$/.test(name) ||
    flags.includes('https')
  ) {
    return `https://${sub}${HOST}:${HTTPS_PORT}/${test}`;
  }
  return `http://${sub}${HOST}:${HTTP_PORT}/${test}`;
}

// What wptrunner's own testharnessreport.js does, by the console: no
// results table in the document, and every subtest as it finishes.
export const MARK = '\u0001WPT';
/** A `console` call told to BiDi's `log.entryAdded` subscribers: its method
 *  and its arguments, after whatever the page's console logged for it. */
export const CONSOLE_CALL = '\u0001CALL';
export const REPORTER = `(function () {
  function send(o) { console.log(${JSON.stringify(MARK)} + JSON.stringify(o)); }
  // a message's end is where check-layout-th.js says what it found
  function cut(m) {
    m = String(m);
    return m.length > 300 ? m.slice(0, 120) + ' … ' + m.slice(-180) : m;
  }
  function brief(t) {
    return { name: String(t.name), status: t.status, message: t.message == null ? null : cut(t.message) };
  }
  setup({ output: false${
    // a frame's harness with no tests in it ends at its own timeout, and
    // says so to the window around it as a message
    TIMEOUT_MULTIPLIER === 1
      ? ''
      : `, timeout_multiplier: ${TIMEOUT_MULTIPLIER}`
  } });
  add_result_callback(function (t) { send({ kind: 'result', test: brief(t) }); });
  add_completion_callback(function (tests, status) {
    send({ kind: 'done', status: status.status, message: status.message == null ? null : cut(status.message), tests: tests.map(brief) });
  });
})();`;

// test_driver over the page's fetch: each command is a POST to a path the
// host answers once it has done what it says.
export const DRIVER = `(function () {
  var internal = window.test_driver_internal;
  if (!internal) return;
  function post(what, body) {
    // from the document's own address, which a page's <base> moves nothing of,
    // and in a srcdoc frame, whose address no path resolves against, its base
    var at = location.protocol === 'about:' ? document.baseURI : location.href;
    return fetch(new URL('/__testdriver__/' + what, at).href, { method: 'POST', body: JSON.stringify(body || {}) })
      .then(function (r) { return r.text(); })
      .then(function (t) { var o = JSON.parse(t || '{}'); if (o.error) throw new Error(o.error); return o; });
  }
  // in the top document's viewport, which is what WebDriver's origin is: an
  // element of a frame is that far in
  // WebDriver's in-view centre point: the middle of the element's first box
  // as much of it as is in its viewport, floored
  function centre(el) {
    var r = el.getClientRects()[0] || el.getBoundingClientRect();
    var win = el.ownerDocument.defaultView || window;
    var left = Math.max(0, Math.min(r.left, r.right));
    var right = Math.min(win.innerWidth, Math.max(r.left, r.right));
    var top = Math.max(0, Math.min(r.top, r.bottom));
    var bottom = Math.min(win.innerHeight, Math.max(r.top, r.bottom));
    var at = { x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
    try {
      for (var w = el.ownerDocument.defaultView; w && w.frameElement; w = w.parent) {
        var f = w.frameElement.getBoundingClientRect();
        at.x += f.left;
        at.y += f.top;
      }
    } catch (e) {}
    return at;
  }
  // the address of the top-level window an element is in, where that is
  // not this one: WebDriver acts in the window an element is in, and the
  // host brings that window to the front first
  function windowOf(el) {
    try {
      var w = el.ownerDocument.defaultView;
      while (w && w.frameElement) w = w.parent;
      // a popup is a window of its own though it is its own top, as one
      // that drives the pointer for its opener (\`set_test_context\`) is
      return w && (w !== window.top || w.opener)
        ? String(w.location.href)
        : null;
    } catch (e) {
      return null;
    }
  }
  internal.in_automation = true;
  internal.click = function (el) {
    var c = centre(el);
    return post('actions', { window: windowOf(el), actions: [{ type: 'pointer', actions: [
      { type: 'pointerMove', x: c.x, y: c.y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  };
  internal.send_keys = function (el, keys) {
    // WebDriver's Element Send Keys runs the focusing steps for the element
    // first, and those for the document element focus its viewport (HTML
    // 6.6.3, "get the focusable area"): what has the focus loses it, as
    // ChromeDriver and geckodriver have it, where focus() does nothing
    var doc = el && el.ownerDocument;
    if (doc && el === doc.documentElement) {
      var active = doc.activeElement;
      if (active && active !== doc.body && active.blur) active.blur();
    } else if (el && el.focus) {
      // and an editing host that did not have the focus takes its caret after
      // what it holds ("set the text insertion caret")
      var fresh = el.isContentEditable && el.getRootNode().activeElement !== el;
      el.focus();
      if (fresh && el.hasAttribute('contenteditable')) {
        var sel = doc.getSelection();
        var last = el;
        while (last.lastChild) last = last.lastChild;
        if (last.nodeType === 3) sel.collapse(last, last.data.length);
        else { sel.selectAllChildren(el); if (sel.rangeCount) sel.collapseToEnd(); }
      }
    }
    // a modifier in the keys is held for the rest of them, as WebDriver's
    // Element Send Keys has it
    var seq = [], held = [];
    for (var i = 0; i < keys.length; i++) {
      seq.push({ type: 'keyDown', value: keys[i] });
      if (/[\\uE008-\\uE00A\\uE03D\\uE050-\\uE053]/.test(keys[i])) held.push(keys[i]);
      else seq.push({ type: 'keyUp', value: keys[i] });
    }
    while (held.length) seq.push({ type: 'keyUp', value: held.pop() });
    return post('actions', { actions: [{ type: 'key', actions: seq }] });
  };
  function performed(sources) {
    var at = null;
    var out = sources.map(function (src) {
      return Object.assign({}, src, { actions: (src.actions || []).map(function (a) {
        var b = Object.assign({}, a);
        if (a.origin && typeof a.origin === 'object' && a.origin.getBoundingClientRect) {
          var c = centre(a.origin); b.x = c.x + (a.x || 0); b.y = c.y + (a.y || 0); b.origin = 'viewport';
          if (at === null) at = windowOf(a.origin);
        }
        return b;
      }) });
    });
    return post('actions', { window: at, actions: out });
  }
  // WebDriver finds an element as the move to it is made, so a mouse's drag
  // that moves what it is dragged to, as a source taken out at dragstart
  // does, goes to where it is by then: sent in parts, one ahead of each move
  // to an element with the button held
  internal.action_sequence = function (sources) {
    var mice = sources.filter(function (src) { return src.type === 'pointer'; });
    var kind = mice[0] && mice[0].parameters && mice[0].parameters.pointerType;
    if (mice.length !== 1 || (kind && kind !== 'mouse')) return performed(sources);
    var held = false, cuts = [0];
    var acts = mice[0].actions || [];
    acts.forEach(function (a, i) {
      if (a.type === 'pointerDown') held = true;
      else if (a.type === 'pointerUp') held = false;
      else if (a.type === 'pointerMove' && held && a.origin && a.origin.getBoundingClientRect) cuts.push(i);
    });
    var done = Promise.resolve();
    cuts.forEach(function (from, i) {
      done = done.then(function () {
        return performed(sources.map(function (src) {
          return Object.assign({}, src, { actions: (src.actions || []).slice(from, cuts[i + 1]) });
        }));
      });
    });
    return done;
  };
  internal.set_device_posture = function (posture) {
    return post('posture', { posture: String(posture) }).then(function () {});
  };
  internal.clear_device_posture = function () {
    return post('posture', { posture: null }).then(function () {});
  };
  internal.set_display_features = function (features) {
    return post('display', { features: features }).then(function () {});
  };
  internal.clear_display_features = function () {
    return post('display', { features: [] }).then(function () {});
  };
  internal.set_permission = function (params) {
    return post('permission', { name: params.descriptor && params.descriptor.name, panTiltZoom: params.descriptor && params.descriptor.panTiltZoom, state: params.state }).then(function () {});
  };
  // where an element is, for the host to find it in the document it
  // holds: each child's index from the document down, -1 into a shadow
  // root, open or closed
  function pathOf(el) {
    var steps = [];
    var n = el;
    while (n && n.parentNode) {
      var p = n.parentNode;
      steps.push(Array.prototype.indexOf.call(p.childNodes, n));
      if (p.nodeType === 11 && p.host) {
        steps.push(-1);
        n = p.host;
      } else n = p;
    }
    return n === document ? steps.reverse() : null;
  }
  // what an assistive technology is told of the element: <Html>'s answer,
  // which its focus stops and widgets hand the platform's tree
  function told(el) {
    var path = pathOf(el);
    if (!path) return Promise.reject(new Error('not an element of the document'));
    return post('accessibility', { path: path });
  }
  internal.get_computed_role = function (el) { return told(el).then(function (o) { return o.role; }); };
  // an element in no document has no accessible name, as WebDriver's
  // Get Computed Label answers it in Chrome (WPT's aria-element-reflection-labelledby)
  internal.get_computed_label = function (el) {
    if (!pathOf(el)) return Promise.resolve('');
    return told(el).then(function (o) { return o.name; });
  };
  internal.get_accessibility_properties_for_element = told;
  internal.get_accessibility_properties_for_accessibility_node = function (id) {
    return post('accessibility', { path: JSON.parse(id) });
  };
  internal.delete_all_cookies = function () { return post('delete-cookies', {}).then(function () {}); };
  // WebDriver's set storage access: another site's cookies blocked or
  // allowed for an origin under an embedding origin, either '*'
  internal.set_storage_access = function (origin, embedding, blocked) {
    return post('storage-access', { origin: origin, embedding: embedding, blocked: blocked }).then(function () {});
  };
  internal.set_rph_registration_mode = function (mode) {
    return post('rph-mode', mode).then(function () {});
  };
  internal.set_virtual_wallet_behavior = function (action, protocol, response) {
    return post('wallet', { action: action, protocol: protocol, response: response }).then(function () {});
  };
  internal.run_bounce_tracking_mitigations = function () {
    // in a task of its own: a test asks until there is one, and answered in
    // microtasks alone it leaves no timer a turn, the harness's timeout among them
    return post('bounce-tracking', {}).then(function (sites) {
      return new Promise(function (resolve) { setTimeout(resolve, 10, sites); });
    });
  };
  // the address of the document a command's context names, for the host to
  // find it by: this window's where the context is none
  function hrefOf(context) {
    try {
      return String((context || window).location.href);
    } catch (e) {
      return null;
    }
  }
  // WebDriver's Get All Cookies and Get Named Cookie, of that document
  internal.get_all_cookies = function (context) {
    return post('cookies', { url: hrefOf(context) }).then(function (o) { return o.cookies; });
  };
  internal.get_named_cookie = function (name, context) {
    return post('cookies', { url: hrefOf(context), name: String(name) }).then(function (o) { return o.cookies[0] || null; });
  };
  // WebDriver's New Window, at about:blank, and Navigate To in a window it
  // names by its handle, or by a WindowProxy's address
  internal.create_window = function () {
    return post('create-window', {}).then(function (o) { return o.handle; });
  };
  internal.navigate = function (url, context) {
    var to = typeof context === 'string'
      ? { handle: context }
      : { window: context ? hrefOf(context) : null };
    to.url = String(url);
    return post('navigate', to).then(function () {});
  };
  // WebDriver's Generate Test Report, of the document the driver is in
  internal.generate_test_report = function (message) { return post('report', { message: String(message) }).then(function () {}); };
  // a minimized window's documents are hidden, and one whose rect is set
  // again is shown (\`set_window_rect\` is how window_state_context restores)
  internal.minimize_window = function () { return post('minimize', {}); };
  // no BiDi session: what a browser with no event subscriptions answers, in
  // the words the speculation rules tests read it by, which then wait out a
  // fixed time instead
  if (internal.bidi && internal.bidi.speculation) {
    internal.bidi.speculation.prefetch_status_updated.subscribe = function () {
      return Promise.reject('error: Action bidi.session.subscribe not implemented');
    };
  }
  // WebDriver BiDi's bluetooth module: the runner's simulated adapter
  // (\`fake-bluetooth.ts\`), whose events are asked for from the first
  // subscription on
  if (internal.bidi && internal.bidi.bluetooth) {
    var bluetooth = internal.bidi.bluetooth, listening = {}, asking = false;
    var nextBluetooth = function () {
      post('bluetooth-event', {}).then(function (told) {
        (listening[told.name] || []).slice().forEach(function (fn) { fn(told.event); });
        nextBluetooth();
      }, function () {});
    };
    ['handle_request_device_prompt', 'simulate_adapter', 'disable_simulation',
      'simulate_preconnected_peripheral', 'simulate_gatt_connection_response',
      'simulate_gatt_disconnection', 'simulate_gatt_mtu_change', 'simulate_service',
      'simulate_characteristic', 'simulate_characteristic_response',
      'simulate_descriptor', 'simulate_descriptor_response',
    ].forEach(function (name) {
      bluetooth[name] = function (params) {
        return post('bluetooth', { command: name, params: params }).then(function () {});
      };
    });
    ['request_device_prompt_updated', 'gatt_connection_attempted',
      'characteristic_event_generated', 'descriptor_event_generated',
    ].forEach(function (name) {
      bluetooth[name] = bluetooth[name] || {};
      bluetooth[name].subscribe = function () {
        if (!asking) { asking = true; nextBluetooth(); }
        return Promise.resolve(function () { return Promise.resolve(); });
      };
      bluetooth[name].on = function (fn) {
        listening[name] = (listening[name] || []).concat(fn);
        return function () { listening[name] = listening[name].filter(function (h) { return h !== fn; }); };
      };
    });
  }
  // WebDriver BiDi's log.entryAdded, of the console's calls: each is told
  // with the text the host's log had from it, read back a task later, and
  // one that logged nothing is no entry
  if (internal.bidi && internal.bidi.log) {
    var heard = [], hooked = false, asked = false;
    var tellCalls = function () {
      if (asked) return;
      asked = true;
      setTimeout(function () {
        asked = false;
        post('console').then(function (o) {
          o.entries.forEach(function (e) {
            heard.slice().forEach(function (fn) { fn(e); });
          });
        });
      }, 0);
    };
    var hookConsole = function () {
      if (hooked) return;
      hooked = true;
      var log = console.log;
      Object.keys(console).forEach(function (method) {
        var own = console[method];
        if (typeof own !== 'function') return;
        console[method] = function () {
          var args = [].slice.call(arguments);
          own.apply(console, args);
          log(${JSON.stringify(CONSOLE_CALL)} + JSON.stringify({ method: method, args: args.map(function (a) {
            return /^(string|number|boolean)$/.test(typeof a) ? { type: typeof a, value: a } : { type: typeof a };
          }) }));
          tellCalls();
        };
      });
    };
    internal.bidi.log.entry_added.subscribe = function () {
      hookConsole();
      return Promise.resolve(function () { return Promise.resolve(); });
    };
    internal.bidi.log.entry_added.on = function (fn) {
      heard.push(fn);
      return function () { heard = heard.filter(function (h) { return h !== fn; }); };
    };
  }
  internal.set_window_rect = function () { return post('restore', {}).then(function () {}); };
  // WebDriver BiDi's permissions.setPermission, for the document's origin
  if (internal.bidi && internal.bidi.permissions) {
    internal.bidi.permissions.set_permission = function (params) {
      var d = (params && params.descriptor) || {};
      return post('permission', { name: d.name, panTiltZoom: d.panTiltZoom, state: params.state }).then(function () {});
    };
  }
  // WebDriver BiDi's emulation.setGeolocationOverride: the runner's
  // \`devices.geolocation\`, nowhere for an error or for none
  if (internal.bidi && internal.bidi.emulation) {
    internal.bidi.emulation.set_geolocation_override = function (params) {
      var c = params && params.coordinates;
      return post('geolocation', { coordinates: c || null }).then(function () {});
    };
  }
  // WebDriver BiDi's emulation.setScreenOrientationOverride: the main
  // window's \`screenOrientation\`, or none where it is null or not given
  if (internal.bidi && internal.bidi.emulation) {
    internal.bidi.emulation.set_screen_orientation_override = function (params) {
      var o = params && params.screenOrientation;
      return post('orientation', { orientation: o ? { natural: o.natural, type: o.type } : null }).then(function () {});
    };
  }
  // Generic Sensor's virtual sensors (Generic Sensor, 9.2): the runner's
  // \`devices.sensors\`
  internal.create_virtual_sensor = function (type, params) {
    return post('sensor', { op: 'create', type: String(type), params: params || {} }).then(function () {});
  };
  internal.update_virtual_sensor = function (type, reading) {
    return post('sensor', { op: 'update', type: String(type), reading: reading || {} }).then(function () {});
  };
  internal.remove_virtual_sensor = function (type) {
    return post('sensor', { op: 'remove', type: String(type) }).then(function () {});
  };
  internal.get_virtual_sensor_information = function (type) {
    return post('sensor', { op: 'info', type: String(type) });
  };
  // Global Privacy Control's WebDriver commands (GPC, 5)
  internal.get_global_privacy_control = function () {
    return post('gpc', {});
  };
  internal.set_global_privacy_control = function (gpc) {
    return post('gpc', { gpc: gpc });
  };
  // WebAuthn's virtual authenticators (WebAuthn 3, 11): the runner's
  // \`devices.authenticators\`
  internal.add_virtual_authenticator = function (config) {
    return post('webauthn', { op: 'add', config: config || {} });
  };
  internal.remove_virtual_authenticator = function (id) {
    return post('webauthn', { op: 'remove', authenticator: id }).then(function () {});
  };
  internal.add_credential = function (id, credential) {
    return post('webauthn', { op: 'addCredential', authenticator: id, credential: credential || {} }).then(function () {});
  };
  internal.get_credentials = function (id) {
    return post('webauthn', { op: 'getCredentials', authenticator: id });
  };
  internal.remove_credential = function (id, credentialId) {
    return post('webauthn', { op: 'removeCredential', authenticator: id, credentialId: credentialId }).then(function () {});
  };
  internal.remove_all_credentials = function (id) {
    return post('webauthn', { op: 'removeAllCredentials', authenticator: id }).then(function () {});
  };
  internal.set_user_verified = function (id, uv) {
    return post('webauthn', { op: 'setUserVerified', authenticator: id, isUserVerified: uv && uv.isUserVerified }).then(function () {});
  };
  internal.set_credential_properties = function (id, credentialId, props) {
    return post('webauthn', { op: 'setCredentialProperties', authenticator: id, credentialId: credentialId, properties: props || {} }).then(function () {});
  };
  // Secure Payment Confirmation's transaction mode (SPC, 9.1): the runner's
  // \`devices.payments\`
  internal.set_spc_transaction_mode = function (mode) {
    return post('spc', { mode: String(mode) }).then(function () {});
  };
  // Compute Pressure's virtual pressure sources (Compute Pressure, 8): the
  // runner's \`devices.pressure\`
  internal.create_virtual_pressure_source = function (source, options) {
    return post('pressure', { op: 'create', source: String(source), options: options || {} }).then(function () {});
  };
  internal.update_virtual_pressure_source = function (source, state, estimate) {
    return post('pressure', { op: 'update', source: String(source), state: String(state), estimate: estimate }).then(function () {});
  };
  internal.remove_virtual_pressure_source = function (source) {
    return post('pressure', { op: 'remove', source: String(source) }).then(function () {});
  };
})();`;

/** A WebDriver key value as an X keysym. */
export const SPECIAL_KEYS: Record<string, number> = {
  '': 0xff08, // Backspace
  '': 0xff09, // Tab
  '': 0xff0d, // Return
  '': 0xff0d, // Enter
  '': 0xffe1, // Shift
  '': 0xffe3, // Control
  '': 0xffe9, // Alt
  '': 0xff1b, // Escape
  '': 0x0020, // Space
  '': 0xff55, // PageUp
  '': 0xff56, // PageDown
  '': 0xff57, // End
  '': 0xff50, // Home
  '': 0xff51, // Left
  '': 0xff52, // Up
  '': 0xff53, // Right
  '': 0xff54, // Down
  '': 0xffff, // Delete
  '': 0xffeb, // Meta
  '': 0xffe2, // right Shift
  '': 0xffe4, // right Control
  '': 0xffea, // right Alt
  '': 0xffec, // right Meta
  '⌘': 0xffeb, // what a test asks a Mac's Command key with
};

/** What a US keyboard types a shifted character with. */
export const SHIFTED: Record<string, string> = {
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  _: '-',
  '+': '=',
  '{': '[',
  '}': ']',
  '|': '\\',
  ':': ';',
  '"': "'",
  '<': ',',
  '>': '.',
  '?': '/',
  '~': '`',
};

export function keysymOf(value: string): number {
  if (SPECIAL_KEYS[value] !== undefined) return SPECIAL_KEYS[value];
  const code = value.codePointAt(0) ?? 0;
  return code < 0x100 ? code : 0x01000000 + code;
}

/**
 * The reference's URL for a test that may be one of its variants: the
 * variant, its query or its fragment, goes on the reference too, as WPT's
 * manifest has it (`references=[(ref[0] + variant, ...)]` in
 * tools/manifest/sourcefile.py). A reference that draws from
 * `location.search`, as corner-shape's `render-corner-shape-ref.html`
 * does, drew its defaults for every variant without it.
 */
export function referenceUrl(href: string, testUrl: string): string {
  const test = new URL(testUrl);
  const ref = new URL(href, test);
  const variant = test.search + test.hash;
  if (!variant) return ref.href;
  const base = ref.href.replace(/[?#].*$/s, '');
  return base + variant;
}

/** A test's references: `<link rel=match|mismatch href>`, under a prefix
 *  in a drawing, `<html:link>`. */
export function referencesOf(
  source: string,
): Array<{ kind: 'match' | 'mismatch'; href: string }> {
  const out: Array<{ kind: 'match' | 'mismatch'; href: string }> = [];
  for (const tag of source.match(/<(?:[\w.-]+:)?link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?(match|mismatch)\b/i.exec(tag);
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (rel && href) {
      out.push({
        kind: rel[1].toLowerCase() as 'match' | 'mismatch',
        href: href[1].trim(),
      });
    }
  }
  return out;
}
