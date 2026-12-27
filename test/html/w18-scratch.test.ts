import { test } from 'node:test';
import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { FONTS, RED_PNG } from './harness.js';
await preloadHtmlScripts();
async function run(body: string, files: Record<string,string> = {}, popups=false) {
  await renderX11(React.createElement(Html, { source: `<!doctype html><body>${body}`, partial:false, baseUrl:'https://example.test/page.html',
    onResource: async (r: any) => { await new Promise((g) => setTimeout(g, 80)); console.log('ask', r.kind, r.url.slice(0,60)); return r.kind === 'image' ? { kind:'image', bytes: RED_PNG } : null; },
    scripts: { log: (_l: string, t: string) => console.log('LOG', t), fetch: async ({url}: any) => ({url,status:200,statusText:'OK',redirected:false,headers:[['content-type','text/html']],body:files[new URL(url).pathname] ?? ''}) } } as any),
    { width:400, height:300, fonts: FONTS! } as any);
  for (let i=0;i<150;i++) await act(() => new Promise((r)=>setTimeout(r,10)));
}
for (const ms of [0, 1, 5, 20, 60, 100]) test('late '+ms, () => run('<iframe id="f" srcdoc="iframe"></iframe><iframe id="g" srcdoc="iframe"></iframe><script>setTimeout(function(){' +
 'var img = f.contentDocument.createElement("img"); img.src = "/a.png"; console.log("set", f.contentDocument.body && f.contentDocument.body.textContent);' +
 'img.onload = function () { console.log("load"); f.parentNode.removeChild(f); img.decode().then(null, function (e) { console.log(e.name); }); };},'+ms+')</script>'));
test('moved', () => run('<iframe id="a" src="/a.html"></iframe><iframe id="s" sandbox="allow-same-origin"></iframe><script>onload=function(){' +
 'var img = a.contentDocument.querySelector("img"); console.log("complete", img.complete); s.contentDocument.body.appendChild(img); img.addEventListener("load", function(){console.log("load", img.complete)});}</script>',
 {'/a.html':'<div style="height:9000px"></div><img loading="lazy" src="/b.png"><script>window.x=1</script>'}));
