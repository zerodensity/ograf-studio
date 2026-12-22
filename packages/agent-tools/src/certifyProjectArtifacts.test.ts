import { expect, it, vi } from 'vitest';
import { getExportProfile, type ExportArtifacts } from '@ograf-editor/codegen';
import {
  createChartLayer,
  createLayerKeyframe,
  createProject,
  createRendererPluginSnapshot,
  defaultTransformFor,
  studioPluginReference,
} from '@ograf-editor/scene-model';
import { certifyProjectArtifacts } from './certifyProjectArtifacts';

function fixture() {
  const saved = createRendererPluginSnapshot({
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      id: 'test.chart',
      version: '1.0.0',
      kind: 'chart',
      name: 'Chart',
      presets: ['bar'],
      license: 'MIT',
    },
    source: '// saved\nexport default {apiVersion:1,create(){}};',
    licenseText: 'MIT',
  });
  const local = createRendererPluginSnapshot({
    ...saved,
    source: '// installed\nexport default {apiVersion:1,create(){}};',
  });
  const project = createProject();
  const chart = createChartLayer();
  if (chart.element.type !== 'chart') throw new Error('Expected chart.');
  chart.element.provider = studioPluginReference(saved);
  chart.keyframes = [createLayerKeyframe(0, defaultTransformFor('chart'))];
  project.compositions[0]!.layers.push(chart);
  project.compositions[0]!.rendererPlugins = [saved];
  const rejected = {
    valid: false,
    checks: [],
    errors: ['Pin not installed'],
    rendererCandidates: [{ snapshot: local, installedAt: '', trusted: true, enabled: true }],
  };
  return { project, saved, local, rejected };
}

it('exports only the newly certified local renderer with the same thumbnail and profile', async () => {
  const { project, saved, local, rejected } = fixture();
  const original = structuredClone(project);
  const seen: ExportArtifacts[] = [];
  const certify = async (artifacts: ExportArtifacts) => {
    seen.push(artifacts);
    return seen.length === 1 ? rejected : { valid: true, checks: [], errors: [] };
  };
  const thumbnail = vi.fn(async () => 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB');
  const { artifacts } = await certifyProjectArtifacts(
    project,
    '/* runtime */',
    { certify },
    getExportProfile('dual'),
    thumbnail,
  );
  expect(thumbnail).toHaveBeenCalledOnce();
  expect(seen).toHaveLength(2);
  expect(artifacts).toBe(seen[1]);
  expect(artifacts.profile?.id).toBe('dual');
  expect(artifacts.manifest.thumbnails).toEqual(seen[0]!.manifest.thumbnails);
  expect(artifacts.mainJs).not.toContain(saved.sha256);
  expect(artifacts.mainJs).toContain(local.sha256);
  expect(artifacts.resources.find((r) => r.path.endsWith('/renderer.js'))?.data).toBe(local.source);
  expect(project).toEqual(original);
});

it('never replaces a corrupted pin or ignores a second refusal', async () => {
  const { project, rejected } = fixture();
  const certify = vi.fn(async () => rejected);
  await expect(certifyProjectArtifacts(project, '', { certify })).rejects.toThrow(
    'Pin not installed',
  );
  expect(certify).toHaveBeenCalledTimes(2);
  certify.mockClear();
  rejected.rendererCandidates[0]!.snapshot.source += '/* tampered */';
  await expect(certifyProjectArtifacts(project, '', { certify })).rejects.toThrow(
    'Pin not installed',
  );
  expect(certify).toHaveBeenCalledOnce();
});
