import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  createRendererPluginSnapshot,
  rendererPluginKey,
  studioPluginReference,
  type RendererPluginSnapshot,
} from '@ograf-editor/scene-model';
import { groupPluginRequirements, type PluginLoadWarning } from '../state/pluginLoadWarnings';

vi.mock('./useMovableDialog', () => ({
  useMovableDialog: () => ({ dialogProps: {}, handleProps: {} }),
}));

import { PluginLoadWarningDialog } from './PluginLoadWarningDialog';

const warning: PluginLoadWarning = {
  key: 'template-a:chart',
  templateId: 'template-a',
  templateName: 'A20 — Win Probability',
  projectId: 'project-a',
  reference: { id: 'chart.test', version: '1.3.1', sha256: 'a'.repeat(64) },
  replacement: { id: 'chart.test', version: '1.3.1', sha256: 'b'.repeat(64) },
  pluginName: 'Chart.js renderer',
  reason: 'missing-bundle',
  objects: 1,
  componentObjects: 0,
  replacementErrors: [],
};

function render(row = warning, active = true, bundles: RendererPluginSnapshot[] = []) {
  const catalog = new Map(
    bundles.map((snapshot) => [rendererPluginKey(studioPluginReference(snapshot)), snapshot]),
  );
  const warnings = bundles.length
    ? bundles.map((bundle, i) => ({
        ...row,
        key: String(i),
        templateId: String(i),
        templateName: 'Template ' + i,
        reference: studioPluginReference(bundle),
      }))
    : [row];
  const actions = {
    busy: false,
    isActive: () => active,
    onClose: vi.fn(),
    onReview: vi.fn(),
    onUseInstalled: vi.fn(),
    onEnableSaved: vi.fn(),
    onOpenTemplate: vi.fn(),
    onInstall: vi.fn(),
    onLocate: vi.fn(),
    onRestore: vi.fn(),
  };
  return {
    actions,
    html: renderToStaticMarkup(
      createElement(PluginLoadWarningDialog, {
        rows: groupPluginRequirements(warnings, catalog, actions.isActive),
        documentName: 'NFL Review Set',
        error: '',
        owner: {} as Window,
        actions,
        onClose: actions.onClose,
      }),
    ),
  };
}

describe('plugin load warning dialog', () => {
  it('shows manual repair for missing saved code even when an installed version matches', () => {
    const { html, actions } = render();
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('Plugin mismatch — charts unavailable');
    expect(html).toContain('NFL Review Set');
    expect(html).toContain('A20 — Win Probability');
    expect(html).toContain('The renderer code is missing from the document.');
    expect(html).toContain('The version numbers match, but these are different renderer builds.');
    expect(html).toContain('a'.repeat(64));
    expect(html).toContain('b'.repeat(64));
    expect(html).toContain('Installed, enabled and trusted');
    expect(html).toContain('Use installed renderer');
    expect(html).toContain('Locate plugin…');
    expect(html).not.toContain('Trust &amp; Install');
    expect(actions.onUseInstalled).not.toHaveBeenCalled();
    expect(actions.onEnableSaved).not.toHaveBeenCalled();
  });

  it('requires opening an inactive affected template before offering its source migration', () => {
    const { html } = render(warning, false);
    expect(html).toContain('Open affected template');
    expect(html).not.toContain('>Use installed renderer<');
    expect(html).toContain('Review plugin settings…');
  });

  it('does not offer trust or enablement without a verified snapshot', () => {
    const { html, actions } = render({ ...warning, reason: 'untrusted', replacement: null });
    expect(html).toContain('has not been trusted in Studio');
    expect(html).toContain('Review plugin settings…');
    expect(html).not.toContain('>Use installed renderer<');
    expect(html).not.toContain('>Enable<');
    expect(html).not.toContain('>Trust &amp; Install<');
    expect(actions.onReview).not.toHaveBeenCalled();
  });

  it('offers enablement separately from a renderer migration for a trusted disabled build', () => {
    const { html } = render({ ...warning, reason: 'disabled', replacement: null });
    expect(html).toContain('The saved renderer is disabled in Studio.');
    expect(html).toContain('>Enable<');
    expect(html).not.toContain('Trust &amp; Install');
  });

  it('offers one Trust & Install per distinct build and shows exactly what bulk approval covers', () => {
    const bundle = (id: string) =>
      createRendererPluginSnapshot({
        manifest: {
          schemaVersion: 1,
          apiVersion: 1,
          kind: 'chart',
          id,
          name: id,
          version: '1.0.0',
          author: 'Example author',
          presets: ['bar'],
          license: 'MIT',
        },
        source: 'export default {apiVersion:1,create(){}};',
        licenseText: 'MIT',
      });
    const one = bundle('test.first'),
      two = bundle('test.second');
    const row = { ...warning, reason: 'not-installed' as const, replacement: null };
    const single = render(row, true, [one, one]);
    expect(single.html.match(/>Trust &amp; Install</g)).toHaveLength(1);
    expect(single.html).not.toContain('Install All');
    expect(single.html).toContain('2 charts');
    const { html, actions } = render(row, true, [one, one, two]);
    expect(html.match(/>Trust &amp; Install</g)).toHaveLength(2);
    expect(html).toContain('Trust &amp; Install All (2)');
    expect(html).toContain('Example author');
    expect(html).toContain('JavaScript');
    expect(html).toContain('Technical details');
    expect(html).toContain(one.sha256);
    expect(html).not.toContain(one.source);
    expect(html).not.toContain('Use for new charts');
    expect(actions.onInstall).not.toHaveBeenCalled();
  });
});
