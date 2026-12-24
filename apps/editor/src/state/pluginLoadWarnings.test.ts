import { describe, expect, it, vi } from 'vitest';
import {
  createChartLayer,
  createProject,
  createRendererPluginSnapshot,
  rendererPluginKey,
  studioPluginReference,
  type RendererPluginSnapshot,
} from '@ograf-editor/scene-model';
import { createProjectSet, addProjectSetTemplate } from './projectSet';
import {
  collectPluginLoadWarnings,
  inspectPluginLoad,
  installReviewedRenderers,
  pluginLoadWarningSignature,
} from './pluginLoadWarnings';

function plugin(version = '1.0.0', source = 'export default {apiVersion:1,create(){}};') {
  return createRendererPluginSnapshot({
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      kind: 'chart',
      id: 'test.chart',
      name: 'Chart.js',
      version,
      license: 'MIT',
      presets: ['bar', 'line'],
    },
    source,
    licenseText: 'MIT',
  });
}
const saved = plugin();
const installed = (snapshot: RendererPluginSnapshot, trusted = true, enabled = true) => ({
  snapshot,
  trusted,
  enabled,
  installedAt: '',
});
function fixture(name = 'Headline') {
  const project = createProject({ name });
  const composition = project.compositions[0]!;
  const chart = createChartLayer();
  if (chart.element.type !== 'chart') throw new Error('Expected chart');
  chart.element.provider = studioPluginReference(saved);
  composition.rendererPlugins = [saved];
  composition.layers.push(chart);
  return { project, composition, chart };
}
const warnings = (project = fixture().project, entries = [installed(saved)]) =>
  collectPluginLoadWarnings({ project, installed: entries, initialized: true });

describe('trust from the mismatch warning', () => {
  const key = (s: RendererPluginSnapshot) => rendererPluginKey(studioPluginReference(s));
  it('lists only referenced verified bundles and never includes unused project code', () => {
    const { project, composition } = fixture();
    composition.rendererPlugins!.push(plugin('2.0.0'));
    const report = (entries: ReturnType<typeof installed>[] = []) =>
      inspectPluginLoad({ project, installed: entries, initialized: true });
    expect([...report().installable.keys()]).toEqual([key(saved)]);
    expect(report([installed(saved, false)]).installable.get(key(saved))).toEqual(saved);
    expect(report([installed(saved, true, false)]).installable.size).toBe(0);
    expect(report([installed({ ...saved, licenseText: 'tampered' })]).installable.size).toBe(0);
    composition.rendererPlugins = [{ ...saved, source: 'modified' }];
    expect(report().installable.size).toBe(0);
    composition.rendererPlugins = [];
    expect(report().installable.size).toBe(0);
  });

  it('does not ask for trust if the saved renderer cannot display the chart', () => {
    const { project, composition, chart } = fixture();
    const wrong = createRendererPluginSnapshot({
      ...saved,
      manifest: { ...saved.manifest, presets: ['line'] },
    });
    if (chart.element.type !== 'chart') throw new Error('Expected chart');
    chart.element.provider = studioPluginReference(wrong);
    composition.rendererPlugins = [wrong];
    const report = inspectPluginLoad({ project, installed: [], initialized: true });
    expect(report.warnings[0]?.reason).toBe('incompatible');
    expect(report.installable.size).toBe(0);
  });

  it('collects required builds across templates without changing the selection', () => {
    const first = fixture('One'),
      second = fixture('Two');
    const projectSet = addProjectSetTemplate(
      createProjectSet('News', first.project),
      second.project,
    );
    const report = inspectPluginLoad({
      projectSet,
      activeTemplateId: projectSet.templates[0]!.id,
      project: first.project,
      installed: [],
      initialized: true,
    });
    expect(report.warnings).toHaveLength(2);
    expect([...report.installable.keys()]).toEqual([key(saved)]);
    expect(JSON.stringify(report.warnings)).not.toContain(saved.source);
  });

  it('deduplicates exact keys, never expands approval, and rechecks after each install', async () => {
    const other = plugin('2.0.0'),
      unreviewed = plugin('3.0.0');
    const live = new Map([
      [key(saved), saved],
      [key(other), other],
    ]);
    const install = vi.fn(async () => {
      live.delete(key(other));
      live.set(key(unreviewed), unreviewed);
    });
    await installReviewedRenderers([key(saved), key(saved), key(other)], () => live, install);
    expect(install.mock.calls).toEqual([[saved]]);
  });

  it('reports the failing build and continues with the remaining approvals', async () => {
    const other = plugin('2.0.0');
    const live = new Map([
      [key(saved), saved],
      [key(other), other],
    ]);
    const install = vi.fn(async (s: RendererPluginSnapshot) => {
      if (s === saved) throw new Error('Storage unavailable');
      live.delete(key(s));
    });
    await expect(installReviewedRenderers([...live.keys()], () => live, install)).rejects.toThrow(
      'Chart.js 1.0.0 — Storage unavailable',
    );
    expect([...live.keys()]).toEqual([key(saved)]);
  });
});

describe('blocking document plugin requirements', () => {
  it('waits for catalog initialization and refresh rather than flashing missing-plugin warnings', () => {
    const project = fixture().project;
    expect(collectPluginLoadWarnings({ project, installed: [], initialized: false })).toEqual([]);
    expect(
      collectPluginLoadWarnings({ project, installed: [], initialized: true, loading: true }),
    ).toEqual([]);
    expect(warnings(project, [])[0]?.reason).toBe('not-installed');
  });

  it('does not interrupt a working exact renderer even when an optional newer build exists', () => {
    expect(warnings(fixture().project, [installed(saved), installed(plugin('1.1.0'))])).toEqual([]);
  });

  it.each([
    [false, true, 'untrusted'],
    [true, false, 'disabled'],
    [false, false, 'untrusted'],
  ] as const)('distinguishes local trust %s and enablement %s', (trusted, enabled, reason) => {
    expect(warnings(fixture().project, [installed(saved, trusted, enabled)])[0]).toMatchObject({
      reason,
      templateId: null,
      templateName: 'Headline',
      reference: studioPluginReference(saved),
      objects: 1,
      componentObjects: 0,
      replacement: null,
    });
  });

  it('silently uses a trusted compatible same-version build while leaving the saved chart intact', () => {
    const replacement = plugin('1.0.0', 'export default {apiVersion:1,create(){/* revision */}};');
    const project = fixture().project;
    const original = structuredClone(project);
    expect(warnings(project, [installed(replacement)])).toEqual([]);
    expect(project).toEqual(original);
    expect(warnings(project, [installed(replacement, false)])[0]?.replacement).toBeNull();
    expect(warnings(project, [installed(replacement, true, false)])[0]?.replacement).toBeNull();
  });

  it('warns when a same-version installed build cannot render a saved chart type', () => {
    const replacement = createRendererPluginSnapshot({
      ...saved,
      manifest: { ...saved.manifest, presets: ['line'] },
    });
    expect(warnings(fixture().project, [installed(replacement)])[0]).toMatchObject({
      reason: 'not-installed',
      replacement: null,
      replacementErrors: [expect.stringContaining('chart type not supported')],
    });
  });

  it('does not offer a migration whose preflight would alter locked objects', () => {
    const { project, chart } = fixture();
    chart.isLocked = true;
    const warning = warnings(project, [installed(plugin('1.1.0'))])[0]!;
    expect(warning.replacement).toBeNull();
    expect(warning.replacementErrors.join(' ')).toContain('Unlock');
  });

  it('reports missing, invalid and unconfigured document requirements', () => {
    const { project, composition, chart } = fixture();
    composition.rendererPlugins = [];
    expect(warnings(project)[0]?.reason).toBe('missing-bundle');
    composition.rendererPlugins = [{ ...saved, source: 'changed after snapshot' }];
    expect(warnings(project)[0]?.reason).toBe('invalid-bundle');
    if (chart.element.type !== 'chart') throw new Error('Expected chart');
    chart.element.provider = null;
    expect(warnings(project)[0]).toMatchObject({ reason: 'unconfigured', reference: null });
    chart.element.provider = { ...studioPluginReference(saved), sha256: 'bad' };
    expect(warnings(project)[0]).toMatchObject({ reason: 'invalid-reference', reference: null });
  });

  it('rejects an installed identity with different exact source or license bytes', () => {
    expect(
      warnings(fixture().project, [installed({ ...saved, source: 'tampered' })])[0]?.reason,
    ).toBe('content-mismatch');
    expect(
      warnings(fixture().project, [installed({ ...saved, licenseText: 'different' })])[0]?.reason,
    ).toBe('content-mismatch');
  });

  it('scans inactive templates and uses only the active template live overlay', () => {
    const first = fixture('First');
    const second = fixture('Second');
    let set = createProjectSet('News', first.project);
    set = addProjectSetTemplate(set, second.project);
    const live = structuredClone(second.project);
    live.compositions[0]!.layers = [];
    const result = collectPluginLoadWarnings({
      project: live,
      projectSet: set,
      activeTemplateId: set.templates[1]!.id,
      installed: [],
      initialized: true,
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      templateId: set.templates[0]!.id,
      templateName: 'First',
      objects: 1,
    });
    // A transient navigation mismatch must not copy one template's requirements into another.
    expect(
      collectPluginLoadWarnings({
        project: live,
        projectSet: set,
        activeTemplateId: set.templates[0]!.id,
        installed: [],
        initialized: true,
      }),
    ).toHaveLength(2);
  });

  it('counts nested compositions, component sources and collection prototypes without expanding copies', () => {
    const { project, composition, chart } = fixture();
    composition.runtimeCollections = [
      {
        id: 'collection',
        name: 'Rows',
        fieldId: 'rows',
        prototypeLayerIds: [chart.id],
        capacity: 10,
        overflow: 'truncate',
        offsetPerItem: { x: 0, y: 80 },
      },
    ];
    const componentChart = structuredClone(chart);
    componentChart.id = 'component-chart';
    composition.components.push({
      id: 'component',
      name: 'Card',
      layers: [componentChart],
      dataFields: [],
    });
    const nested = structuredClone(composition);
    nested.id = 'nested';
    nested.layers = [{ ...structuredClone(chart), id: 'nested-chart' }];
    nested.components = [];
    project.compositions.push(nested);
    expect(warnings(project, [])[0]).toMatchObject({ objects: 2, componentObjects: 1 });
  });

  it('uses a component source context catalog when its own renderer is retained there', () => {
    const { project, composition, chart } = fixture();
    composition.layers = [];
    composition.rendererPlugins = [];
    composition.components.push({
      id: 'component',
      name: 'Card',
      layers: [chart],
      dataFields: [],
      context: {
        frameRate: composition.frameRate,
        keyframes: [],
        transitions: [],
        customActions: [],
        rendererPlugins: [saved],
      },
    });
    expect(warnings(project)).toEqual([]);
  });

  it('keeps its prompt identity stable across ordinary data edits and does not expose plugin source', () => {
    const { project, chart } = fixture();
    const before = warnings(project, []);
    chart.name = 'Renamed chart';
    const after = warnings(project, []);
    expect(pluginLoadWarningSignature(after)).toBe(pluginLoadWarningSignature(before));
    expect(JSON.stringify(after)).not.toContain(saved.source);
    expect(pluginLoadWarningSignature([])).toBe('[]');
  });
});
