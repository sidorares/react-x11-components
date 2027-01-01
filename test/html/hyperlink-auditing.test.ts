// A followed link's `ping` (HTML 4.6.6, hyperlink auditing): a POST the user
// agent makes to each URL it names, alongside the navigation.

import assert from 'node:assert/strict';
import { act } from 'react-x11/test';
import { PAGE_URL, policed, scripted } from './csp-harness.js';

const header = (headers: [string, string][], name: string) =>
  headers.find(([k]) => k.toLowerCase() === name)?.[1];

async function sentTo(
  page: Awaited<ReturnType<typeof policed>>,
  count: number,
) {
  const end = Date.now() + 5000;
  const pings = () => page.sent.filter((r) => r.method === 'POST');
  while (pings().length < count && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return pings();
}

scripted(
  'a followed link pings what its ping attribute names, with text/ping, Ping-From and Ping-To and no Referer',
  async () => {
    const page = await policed(
      '',
      `<a id="a" href="#there" ping="/seen  https://other.test/seen javascript:void(0) http://[nope">go</a>
      <script>
        document.getElementById('a').click();
        console.log('clicked');
      </script>`,
    );
    await page.until('clicked');
    const pings = await sentTo(page, 2);
    assert.deepEqual(
      pings.map((r) => r.url),
      ['https://example.test/seen', 'https://other.test/seen'],
    );
    const [own, other] = pings;
    assert.equal(own.body, 'PING');
    assert.equal(header(own.headers, 'content-type'), 'text/ping');
    assert.equal(header(own.headers, 'ping-from'), PAGE_URL);
    assert.equal(header(own.headers, 'ping-to'), `${PAGE_URL}#there`);
    assert.equal(own.referrer, null);
    assert.equal(own.credentials, 'include');
    assert.equal(own.mode, 'no-cors');
    // another origin, from a secure document, is told where the link went
    // and not where it was
    assert.equal(header(other.headers, 'ping-from'), undefined);
    assert.equal(header(other.headers, 'ping-to'), `${PAGE_URL}#there`);
    page.unmount();
  },
);

scripted(
  'a link with no ping, or one not followed, pings nothing',
  async () => {
    const page = await policed(
      '',
      `<a id="a" href="#there">go</a>
    <a id="b" ping="/seen">no href</a>
    <script>
      document.getElementById('a').click();
      document.getElementById('b').click();
      setTimeout(function () { console.log('done'); }, 50);
    </script>`,
    );
    await page.until('done');
    assert.deepEqual(
      page.sent.filter((r) => r.method === 'POST'),
      [],
    );
    page.unmount();
  },
);

scripted("a drawing's link pings too", async () => {
  // SVG 2, 16.2: an `<a>` in a drawing has HTML's `ping`
  const page = await policed(
    '',
    `<svg><a id="a" href="#there" ping="/seen"><text>go</text></a></svg>
      <script>
        document.getElementById('a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        console.log('clicked');
      </script>`,
  );
  await page.until('clicked');
  const [own] = await sentTo(page, 1);
  assert.equal(own.url, 'https://example.test/seen');
  assert.equal(header(own.headers, 'ping-to'), `${PAGE_URL}#there`);
  page.unmount();
});
