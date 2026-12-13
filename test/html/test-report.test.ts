// WebDriver's Generate Test Report through the handle
// (`HtmlHandle.generateTestReport`): a `test` report the document's
// observers hear, sent to its `default` endpoint where it names one.

import assert from 'node:assert/strict';
import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { PAGE_URL, scripted } from './csp-harness.js';

/** A page whose scripts run, its handle, what it logs and what it sent. */
async function reporting(
  body: string,
  headers: [string, string][],
  scripts = true,
) {
  const logs: string[] = [];
  const sent: FetchRequest[] = [];
  let handle: HtmlHandle | null = null;
  function Page() {
    const own = useHtmlHandle();
    handle = own;
    return React.createElement(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
      partial: false,
      baseUrl: `${PAGE_URL}#fragment`,
      ref: own.ref,
      ...(scripts && {
        scripts: {
          headers,
          log: (level: string, text: string) =>
            void logs.push(`${level}: ${text}`),
          fetch: async (request: FetchRequest) => {
            sent.push(request);
            return {
              url: request.url,
              status: 204,
              statusText: 'No Content',
              redirected: false,
              headers: [],
              body: '',
            };
          },
        },
      }),
    });
  }
  const result = await renderX11(React.createElement(Page), {
    backend: 'mock',
  });
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
  };
  await settle();
  return {
    logs,
    sent,
    settle,
    handle: () => handle!,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length).trim();
    },
    unmount: () => result.unmount(),
  };
}

scripted(
  'a test report is heard by the observers, in order, and sent to the default endpoint',
  async () => {
    const page = await reporting(
      `<script>
       var heard = [];
       new ReportingObserver(function (reports) {
         for (var r of reports) heard.push(r.type + ' ' + r.body.message);
         var json = JSON.parse(JSON.stringify(reports[0]));
         console.log('report ' + reports[0].url + ' ' + json.body.message);
         if (heard.length === 3) console.log('heard ' + heard.join('|'));
       }, { types: ['test'] }).observe();
       new ReportingObserver(function () { console.log('wrong type'); },
         { types: ['csp-violation'] }).observe();
     </script>`,
      [['Reporting-Endpoints', 'default="/reports"']],
    );
    for (const message of ['one', 'two', 'three']) {
      assert.equal(page.handle().generateTestReport(message), true);
    }
    // the report's address has no fragment (Reporting API, "serialize")
    assert.equal(await page.until('report'), `${PAGE_URL} one`);
    assert.equal(await page.until('heard'), 'test one|test two|test three');
    assert.ok(!page.logs.some((l) => l.includes('wrong type')));
    // what the endpoint is sent, resolved against the document
    const posted = page.sent.filter((r) => r.destination === 'report');
    assert.equal(posted.length, 3);
    assert.equal(posted[0].url, 'https://example.test/reports');
    assert.equal(posted[0].method, 'POST');
    assert.deepEqual(JSON.parse(String(posted[0].body)), [
      {
        type: 'test',
        age: 0,
        url: PAGE_URL,
        user_agent: '',
        body: { message: 'one' },
      },
    ]);
    page.unmount();
  },
);

scripted(
  'a test report goes to no endpoint the document did not name',
  async () => {
    const page = await reporting(
      `<script>
       new ReportingObserver(function (reports) {
         console.log('report ' + reports[0].body.message);
       }).observe();
     </script>`,
      [['Reporting-Endpoints', 'other="/reports"']],
    );
    assert.equal(page.handle().generateTestReport('alone'), true);
    assert.equal(await page.until('report'), 'alone');
    assert.deepEqual(
      page.sent.filter((r) => r.destination === 'report'),
      [],
    );
    page.unmount();
  },
);

scripted('a document whose scripts do not run reports nothing', async () => {
  const page = await reporting('<p>no scripts</p>', [], false);
  assert.equal(page.handle().generateTestReport('nobody'), false);
  page.unmount();
});

scripted(
  'the buffer keeps a hundred reports of each type, so a flood of one pushes out none of another',
  async () => {
    const page = await reporting(
      `<script>
       document.addEventListener('securitypolicyviolation', function () {
         console.log('violated');
       });
       window.check = function () {
         new ReportingObserver(function (r) {
           console.log('csp ' + r.length + ' ' + r[0].type);
         }, { types: ['csp-violation'], buffered: true }).observe();
         new ReportingObserver(function (r) {
           console.log('test ' + r.length + ' ' + r[0].body.message + ' ' +
             r[r.length - 1].body.message);
         }, { types: ['test'], buffered: true }).observe();
         new ReportingObserver(function (r) {
           console.log('all ' + r.length + ' ' + r[0].type);
         }, { buffered: true }).observe();
       };
     </script>
     <img src="https://example.test/a.png">`,
      [['Content-Security-Policy', "img-src 'none'"]],
    );
    await page.until('violated');
    for (let i = 0; i < 110; i += 1) {
      assert.equal(page.handle().generateTestReport(String(i)), true);
    }
    page.handle().evaluate('check()');
    assert.equal(await page.until('csp'), '1 csp-violation');
    assert.equal(await page.until('test'), '100 10 109');
    assert.equal(await page.until('all'), '101 csp-violation');
    page.unmount();
  },
);
