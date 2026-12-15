import qrcode from 'qrcode-generator';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const issue = vi.hoisted(() => vi.fn());
const playout = vi.hoisted(() => ({ host: '127.0.0.1', dockPath: '/dock/' }));
vi.mock('../layout/EditorWindow', () => ({
  useEditorWindow: () => ({ window: {} }),
}));
vi.mock('../state/sharedPlayoutEditor', () => ({
  useSharedPlayoutEditor: () => ({
    checking: false,
    links: {
      viewerUrl: `http://${playout.host}:4320/preview/`,
      outputUrl: `http://${playout.host}:4320/output/`,
      operatorUrl: `http://${playout.host}:4320/control/`,
      dockUrl: `http://${playout.host}:4320${playout.dockPath}`,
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
  playout.dockPath = '/dock/';
  issue.mockClear();
});

it('allows explicit browser pairing before a template is published without issuing a code on render', () => {
  const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
  expect(html).toContain('Open a template to start the shared Live session.');
  expect(html).toContain('href="http://127.0.0.1:4320/control/"');
  expect(html).toContain('href="http://127.0.0.1:4320/dock/"');
  expect(html).toContain('The Dock opens directly on the Studio computer.');
  expect(html).toMatch(/<button type="button">Create pairing code<\/button>/);
  expect(html).not.toContain('aria-label="Browser pairing code"');
  expect(issue).not.toHaveBeenCalled();
});

it.each(['127.0.0.1', '127.0.0.2', '[::1]', 'localhost'])(
  'keeps links and explains how to enable scanning on a local-only listener at %s',
  (host) => {
    playout.host = host;
    const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
    expect(html).toContain('--playout-host');
    expect(html).toContain(`href="http://${host}:4320/output/"`);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('type="radio"');
  },
);

it.each(['192.168.1.42', '[fd00::42]'])(
  'offers all four destinations but only renders the selected Dock code for %s',
  (host) => {
    playout.host = host;
    const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    for (const label of ['Viewer', 'Output', 'Operator', 'Dock']) {
      expect(html).toContain(`aria-label="Show ${label} QR code"`);
      expect(html).toContain(`aria-label="Copy ${label.toLowerCase()} link"`);
    }
    const qr = qrcode(0, 'M');
    qr.addData(`http://${host}:4320/dock/`, 'Byte');
    qr.make();
    expect(html).toContain('alt="Dock QR code"');
    expect(html).toContain(`src="${qr.createDataURL(4)}"`);
    expect(html).not.toContain('--playout-host');
    expect(issue).not.toHaveBeenCalled();
  },
);

it('does not turn a legacy operator key into a scannable Dock link', () => {
  playout.host = '192.168.1.42';
  playout.dockPath = '/control/legacy-key/?dock=1';
  const html = renderToStaticMarkup(createElement(SharedPlayoutLinks));
  expect(html).toMatch(/<input [^>]*aria-label="Show Dock QR code"[^>]*disabled/);
  expect(html).not.toContain('alt="Dock QR code"');
  expect(html).toContain('alt="Viewer QR code"');
});
