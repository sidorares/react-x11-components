import { test } from 'node:test';
import { scriptedPage } from '../html/harness.ts';
test('probe', async () => {
  const p = await scriptedPage(`<iframe id=f srcdoc="<div id=wrapper>(outer)<dialog id=dialog style='display:block'>(dialog)</dialog></div>"></iframe>
<script>f.onload=()=>{const w=f.contentWindow;const s=w.getSelection();s.selectAllChildren(w.wrapper);const a=s.toString().replace(/\\)\\s*\\(/g,')(').trim();w.dialog.showModal();s.selectAllChildren(w.wrapper);const b=s.toString().replace(/\\)\\s*\\(/g,')(').trim();console.log('R '+a+' | '+b)}</script>`);
  console.error(await p.until('R'));
});
