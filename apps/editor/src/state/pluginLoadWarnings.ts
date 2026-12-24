import {
  chartRendererFeatureErrors,
  rendererPluginKey,
  studioPluginReference,
  validateRendererPluginReference,
  validateRendererPluginSnapshot,
  walkElementContents,
  type Layer,
  type Project,
  type RendererPluginReference,
  type RendererPluginSnapshot,
} from '@ograf-editor/scene-model';
import { chartRendererUpgradeOffers } from './chartRendererUpgrade';
import { isInstalledChartPlugin, type InstalledStudioPlugin } from './pluginSettingsStore';
import type { ProjectSetDocument } from './projectSet';
import { createChartRendererResolver } from './studioRendererResolution';

export type PluginLoadWarningReason =
  | 'unconfigured'
  | 'invalid-reference'
  | 'missing-bundle'
  | 'invalid-bundle'
  | 'not-installed'
  | 'disabled'
  | 'untrusted'
  | 'content-mismatch'
  | 'incompatible';

export interface PluginLoadWarning {
  key: string;
  templateId: string | null;
  templateName: string;
  projectId: string;
  reference: RendererPluginReference | null;
  pluginName: string;
  reason: PluginLoadWarningReason;
  objects: number;
  componentObjects: number;
  /** Only an installed, enabled, trusted candidate whose complete migration preflight passed. */
  replacement: RendererPluginReference | null;
  replacementErrors: string[];
}

interface WarningInput {
  project: Project;
  projectSet?: ProjectSetDocument | null;
  activeTemplateId?: string | null;
  installed: readonly InstalledStudioPlugin[];
  initialized: boolean;
  loading?: boolean;
}

function canonicalMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalMetadata);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalMetadata(child)]),
    );
  return value;
}

/** Match Studio's exact-byte execution policy without reading or changing its global store. */
function sameBundle(saved: RendererPluginSnapshot, local: RendererPluginSnapshot): boolean {
  return (
    saved.source === local.source &&
    saved.licenseText === local.licenseText &&
    JSON.stringify(canonicalMetadata(saved.manifest)) ===
      JSON.stringify(canonicalMetadata(local.manifest))
  );
}

function blockingReason(
  reference: RendererPluginReference,
  saved: RendererPluginSnapshot | undefined,
  installed: readonly InstalledStudioPlugin[],
): PluginLoadWarningReason {
  if (!saved) return 'missing-bundle';
  const key = rendererPluginKey(reference);
  const exact = installed
    .filter(isInstalledChartPlugin)
    .filter((entry) => rendererPluginKey(studioPluginReference(entry.snapshot)) === key);
  const matching = exact.filter((entry) => sameBundle(saved, entry.snapshot));
  if (validateRendererPluginSnapshot(saved).length) return 'invalid-bundle';
  if (!exact.length) return 'not-installed';
  if (!matching.length) return 'content-mismatch';
  if (!matching.some((entry) => entry.trusted)) return 'untrusted';
  if (matching.some((entry) => entry.enabled && entry.trusted)) return 'incompatible';
  return 'disabled';
}

export function collectPluginLoadWarnings(input: WarningInput): PluginLoadWarning[] {
  return inspectPluginLoad(input).warnings;
}

/** Keep executable bytes out of warning records. Only the exact, validated snapshots used
 * by blocked charts can be offered for installation, once per build across the set. */
export function inspectPluginLoad({
  project,
  projectSet,
  activeTemplateId,
  installed,
  initialized,
  loading,
}: WarningInput) {
  const warnings: PluginLoadWarning[] = [];
  const installable = new Map<string, RendererPluginSnapshot>();
  if (!initialized || loading) return { warnings, installable };
  const resolveChart = createChartRendererResolver(installed);
  // One saved snapshot can serve many chart instances and prototypes. Reuse its policy result
  // only within this scan; a new scan always observes the current installed/trust preferences.
  const reasons = new Map<RendererPluginSnapshot, Map<string, PluginLoadWarningReason>>();
  const reasonFor = (
    reference: RendererPluginReference,
    saved: RendererPluginSnapshot | undefined,
  ) => {
    if (!saved) return 'missing-bundle' as const;
    const key = rendererPluginKey(reference);
    let byReference = reasons.get(saved);
    if (byReference?.has(key)) return byReference.get(key)!;
    if (!byReference) reasons.set(saved, (byReference = new Map()));
    const reason = blockingReason(reference, saved, installed);
    byReference.set(key, reason);
    return reason;
  };
  const templates = projectSet
    ? projectSet.templates.map((template) => ({
        id: template.id,
        name: template.name,
        project:
          template.id === activeTemplateId && template.project.id === project.id
            ? project
            : template.project,
      }))
    : [{ id: null, name: project.name, project }];
  for (const template of templates) {
    // A usable document needs no migration preflight. Defer snapshot hashing until a blocked
    // reference needs an offer; healthy live-data edits stay on the cheap execution-policy path.
    let offers: ReturnType<typeof chartRendererUpgradeOffers> | undefined;
    const collected = new Map<string, PluginLoadWarning>();
    const inspect = (layer: Layer, component: boolean, catalog: RendererPluginSnapshot[]) => {
      for (const element of walkElementContents(layer.element)) {
        if (element.type !== 'chart') continue;
        const provider = element.provider;
        const valid = provider && !validateRendererPluginReference(provider).length;
        const reference = valid ? provider : null;
        if (reference && resolveChart(element, catalog)) continue;
        const sourceKey = reference ? rendererPluginKey(reference) : '';
        const saved = reference
          ? catalog.find(
              (snapshot) =>
                snapshot?.manifest?.id === reference.id &&
                snapshot.manifest.version === reference.version &&
                snapshot.sha256 === reference.sha256,
            )
          : undefined;
        let reason: PluginLoadWarningReason = !provider
          ? 'unconfigured'
          : !reference
            ? 'invalid-reference'
            : reasonFor(reference, saved);
        if (saved && (reason === 'not-installed' || reason === 'untrusted')) {
          if (
            !saved.manifest.presets.includes(element.preset) ||
            chartRendererFeatureErrors(element, saved.manifest).length
          ) {
            reason = 'incompatible';
          } else {
            installable.set(sourceKey, saved);
          }
        }
        const key = JSON.stringify([template.id ?? template.project.id, sourceKey, reason]);
        let warning = collected.get(key);
        if (!warning) {
          if (reference)
            offers ??= chartRendererUpgradeOffers(
              template.project,
              installed,
              projectSet,
              template.id,
            );
          const offer = reference
            ? offers?.find((plan) => rendererPluginKey(plan.from) === sourceKey)
            : undefined;
          warning = {
            key,
            templateId: template.id,
            templateName: template.name,
            projectId: template.project.id,
            reference,
            pluginName: saved?.manifest.name ?? reference?.id ?? 'Chart renderer',
            reason,
            objects: 0,
            componentObjects: 0,
            replacement: offer && !offer.errors.length ? studioPluginReference(offer.to) : null,
            replacementErrors: offer?.errors ?? [],
          };
          collected.set(key, warning);
        }
        if (component) warning.componentObjects++;
        else warning.objects++;
      }
    };
    for (const composition of template.project.compositions) {
      // Runtime collection prototypes remain ordinary authored layers in this list.
      const catalog = composition.rendererPlugins ?? [];
      for (const layer of composition.layers) inspect(layer, false, catalog);
      for (const component of composition.components)
        for (const layer of component.layers)
          inspect(layer, true, component.context?.rendererPlugins ?? catalog);
    }
    warnings.push(...collected.values());
  }
  return { warnings, installable };
}

/** Group identical installations across templates. Keep document repairs template-specific. */
export function groupPluginRequirements(
  warnings: PluginLoadWarning[],
  installable: ReadonlyMap<string, RendererPluginSnapshot>,
  isActive: (warning: PluginLoadWarning) => boolean,
) {
  const groups = new Map<string, PluginLoadWarning[]>();
  for (const warning of warnings) {
    const key = warning.reference && rendererPluginKey(warning.reference);
    const groupKey =
      key &&
      ((installable.has(key) &&
        (warning.reason === 'not-installed' || warning.reason === 'untrusted')) ||
        warning.reason === 'disabled')
        ? key
        : warning.key;
    const group = groups.get(groupKey) ?? [];
    group.push(warning);
    groups.set(groupKey, group);
  }
  return [...groups].map(([key, group]) => ({
    key,
    warning: group.find(isActive) ?? group[0]!,
    templates: group.map((w) => w.templateName),
    charts: group.reduce((sum, w) => sum + w.objects + w.componentObjects, 0),
    embedded: installable.get(key),
  }));
}

/** A click approves only the listed builds. Resolve each key again before installation:
 * an earlier install may have satisfied another chart, or the document may have changed. */
export async function installReviewedRenderers(
  keys: readonly string[],
  current: () => ReadonlyMap<string, RendererPluginSnapshot>,
  install: (snapshot: RendererPluginSnapshot) => Promise<void>,
) {
  const failures: string[] = [];
  for (const key of new Set(keys)) {
    const snapshot = current().get(key);
    if (!snapshot) continue;
    try {
      await install(snapshot);
    } catch (cause) {
      failures.push(
        `${snapshot.manifest.name} ${snapshot.manifest.version} — ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }
  if (failures.length) throw new Error(failures.join('\n'));
}

/** Stable across frame, selection and ordinary data edits; no plugin source is serialized. */
export function pluginLoadWarningSignature(warnings: readonly PluginLoadWarning[]): string {
  return JSON.stringify(
    warnings
      .map((warning) => [
        warning.key,
        warning.objects,
        warning.componentObjects,
        warning.replacement ? rendererPluginKey(warning.replacement) : null,
        warning.replacementErrors,
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
  );
}
