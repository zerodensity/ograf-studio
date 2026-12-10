import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const issue = vi.hoisted(() => vi.fn());
vi.mock('../layout/EditorWindow', () => ({
  useEditorWindow: () => ({ window: {} }),
}));
vi.mock('../state/sharedPlayoutEditor', () => ({
  useSharedPlayoutEditor: () => ({
    checking: false,
    links: {
      viewerUrl: 'http://127.0.0.1:4320/preview/',
      outputUrl: 'http://127.0.0.1:4320/output/',
      operatorUrl: 'http://127.0.0.1:4320/control/',
      dockUrl: 'http://127.0.0.1:4320/dock/',
      dockPairingRequired: false,
    },
    preparingName: null,
    publicationName: null,
    error: null,
  }),
}));
vi.mock('../state/sharedPlayoutPairing', () => ({ createSharedPlayoutPairingCode: issue }));

import { SharedPlayoutLinks } from './SharedPlayoutLinks';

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
