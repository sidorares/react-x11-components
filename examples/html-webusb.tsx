// Run with: npm run examples:html-webusb   (needs a display and `npm i usb`)
//
// WebUSB for real: a page asks for a USB device, the application's chooser
// hands it the one the user picks, and the page opens it and says what it is.
// `nodeUsb()` is `scripts.devices.usb` over the `usb` package.
//
// A page is only shown what it was given, and no chooser here picks for the
// user. On Linux a device wants a udev rule, and on Windows the WinUSB
// driver; macOS opens what no driver of its own holds.
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-x11';
import { Html, nodeUsb } from '../src/html/index.js';
import type { HtmlUsbDevice, HtmlUsbRequest } from '../src/html/index.js';

const PAGE = `<!doctype html>
<style>
  body { font: 14px system-ui, sans-serif; margin: 24px; }
  button { font: inherit; padding: 6px 14px; }
  pre { background: #f4f4f4; padding: 12px; white-space: pre-wrap; }
</style>
<h1>WebUSB</h1>
<p><button id=ask>Choose a device</button></p>
<pre id=out>No device yet.</pre>
<script>
  const hex = (n) => n.toString(16).padStart(4, '0');
  const show = (text) => (out.textContent = text);
  async function describe(device) {
    let text = (device.productName || 'Unnamed device') + '\\n' +
      'vendor ' + hex(device.vendorId) + ', product ' + hex(device.productId) +
      (device.serialNumber ? ', serial ' + device.serialNumber : '') + '\\n';
    try {
      await device.open();
      for (const c of device.configurations) {
        text += 'configuration ' + c.configurationValue + '\\n';
        for (const i of c.interfaces) {
          text += '  interface ' + i.interfaceNumber + ': class ' +
            i.alternate.interfaceClass + ', ' +
            i.alternate.endpoints.length + ' endpoints\\n';
        }
      }
      await device.close();
    } catch (error) {
      text += 'Could not open it: ' + error.message;
    }
    show(text);
  }
  ask.onclick = () =>
    navigator.usb.requestDevice({ filters: [] })
      .then(describe, (e) => show(e.name + ': ' + e.message));
  navigator.usb.onconnect = (e) => show('Plugged in: ' + e.device.productName);
  navigator.usb.ondisconnect = (e) => show('Unplugged: ' + e.device.productName);
</script>`;

interface Asked {
  devices: readonly HtmlUsbDevice[];
  request: HtmlUsbRequest;
  answer(device: HtmlUsbDevice | null): void;
}

const nameOf = (d: HtmlUsbDevice): string =>
  d.productName ?? `${d.vendorId.toString(16)}:${d.productId.toString(16)}`;

function App(): React.ReactElement {
  const [asked, setAsked] = useState<Asked | null>(null);
  // one for the application, as every `<Html>` of it would share what the
  // user chose
  const usb = useMemo(
    () =>
      nodeUsb({
        choose: (devices, request) =>
          new Promise((resolve) => {
            const answer = (device: HtmlUsbDevice | null): void => {
              setAsked(null);
              resolve(device);
            };
            request.signal.addEventListener('abort', () => answer(null));
            setAsked({ devices, request, answer });
          }),
      }),
    [],
  );
  return (
    <window title="react-x11 — WebUSB" width={560} height={480}>
      <Html
        source={PAGE}
        partial={false}
        baseUrl="https://example.test/"
        scripts={{ devices: { usb } }}
        style={{ flexGrow: 1 }}
      />
      {asked && (
        <box
          style={{
            padding: 16,
            gap: 8,
            borderTopWidth: 1,
            borderColor: '#999',
          }}
        >
          <text>{`${asked.request.origin} wants to connect`}</text>
          {asked.devices.length === 0 && (
            <text>No compatible device is attached.</text>
          )}
          {asked.devices.map((device) => (
            <box
              key={device.id}
              style={{ padding: 6, borderWidth: 1, borderColor: '#ccc' }}
              onClick={() => asked.answer(device)}
            >
              <text>{nameOf(device)}</text>
            </box>
          ))}
          <box style={{ padding: 6 }} onClick={() => asked.answer(null)}>
            <text>Cancel</text>
          </box>
        </box>
      )}
    </window>
  );
}

const root = await createRoot();
root.render(<App />);
