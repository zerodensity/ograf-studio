import qrcode from 'qrcode-generator';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const issue = vi.hoisted(() => vi.fn());
const playout = vi.hoisted(() => ({ host: '127.0.0.1', controllerPath: '/control/' }));
vi.mock('../layout/EditorWindow', () => ({
  useEditorWindow: () => ({ window: {} }),
}));
vi.mock('../state/sharedPlayoutEditor', () => ({
  useSharedPlayoutEditor: () => ({
    checking: false,
    links: {
      viewerUrl: `http://${playout.host}:4320/preview/`,
      outputUrl: `http://${playout.host}:4320/output/`,
      operatorUrl: `http://${playout.host}:4320${playout.controllerPath}`,
      dockUrl: `http://${playout.host}:4320/dock/`,
      dockPairingRequired: false,
    },
    preparingName: null,
    publicationName: null,
    error: null,
  }),
}));
vi.mock('../state/sharedPlayoutPairing', () => ({ createSharedPlayoutPairingCode: issue }));

import { SharedPlayoutLinks } from './SharedPlayoutLinks';

beforeEach(() => {
  playout.host = '127.0.0.1';
  playout.controllerPath = '/control/';
  issue.mockClear();
});

it('defaults to Output without offering or issuing a pairing code before publication', () => {
  const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
  expect(html).toContain('Open a template to start the shared Live session.');
  expect(html).toContain('href="http://127.0.0.1:4320/control/"');
  expect(html).toContain('href="http://127.0.0.1:4320/output/"');
  expect(html).toContain('href="http://127.0.0.1:4320/dock/"');
  expect(html).toMatch(/<input [^>]*aria-label="Select Output"[^>]*checked/);
  expect(html).not.toMatch(/pairing|enter the code|copy code|the compact dock opens/i);
  expect(issue).not.toHaveBeenCalled();
});

it.each(['127.0.0.1', '127.0.0.2', '[::1]', 'localhost'])(
  'keeps links and explains how to enable scanning on a local-only listener at %s',
  (host) => {
    playout.host = host;
    const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
    expect(html).toContain('File → Preferences → Network');
    expect(html).toContain(`href="http://${host}:4320/output/"`);
    expect(html).not.toContain('<img');
    expect(html).toContain('aria-label="Select Output"');
    expect(html).toContain('aria-label="Select Controller"');
    expect(html).toContain('aria-label="Select Dock"');
    expect(html).toContain('aria-label="Copy dock link"');
    expect(html).not.toContain('Create pairing code');
  },
);

it.each(['192.168.1.42', '[fd00::42]'])(
  'shows separate Output, Controller and Dock links with only the Output QR selected for %s',
  (host) => {
    playout.host = host;
    const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html.match(/<a href=/g)).toHaveLength(3);
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html).toContain('Interactive preview');
    expect(html).not.toContain('Compact dock layout');
    expect(html).toContain('For OBS, vMix, etc.');
    expect(html).toContain(`href="http://${host}:4320/dock/"`);
    expect(html).toContain(`href="http://${host}:4320/control/"`);
    expect(html).toContain(`href="http://${host}:4320/output/"`);
    for (const label of ['Output', 'Controller', 'Dock']) {
      expect(html).toContain(`aria-label="Select ${label}"`);
      expect(html).toContain(`aria-label="Copy ${label.toLowerCase()} link"`);
    }
    const qr = qrcode(0, 'M');
    qr.addData(`http://${host}:4320/output/`, 'Byte');
    qr.make();
    expect(html).toContain('alt="Output QR code"');
    expect(html).toContain(`src="${qr.createDataURL(4)}"`);
    expect(html).not.toContain('--playout-host');
    expect(html).not.toMatch(/pairing|enter the code|copy code/i);
    expect(issue).not.toHaveBeenCalled();
  },
);

it('keeps a legacy controller link usable without putting the operator key in a QR code', () => {
  playout.host = '192.168.1.42';
  playout.controllerPath = '/control/legacy-key/';
  const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
  expect(html).toContain('href="http://192.168.1.42:4320/control/legacy-key/"');
  expect(html).toContain('aria-label="Select Controller"');
  expect(html).not.toContain('alt="Controller QR code"');
  expect(html).toContain('alt="Output QR code"');
});
