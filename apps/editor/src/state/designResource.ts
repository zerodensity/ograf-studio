import {
  buildComponentDefinition,
  createComposition,
  createId,
  createLayerGroup,
  type ComponentDefinition,
  type Composition,
  type Layer,
  type Project,
} from '@ograf-editor/scene-model';
import { validateProject } from '@ograf-editor/validation';
import { assertEditorTransferFits } from '@ograf-editor/agent-tools/editor-transport';
import { editorProjectMessage } from './editorProjectMessage';

export type DesignFormat = NonNullable<ComponentDefinition['designFormat']>;

export interface PreparedDesign {
  name: string;
  format: DesignFormat;
  layers: Layer[];
}

/** Keep the prepared artwork on its own source clock, without capturing unrelated
 * project media, plugins, data or template-set component definitions. */
export function designResource(host: Composition, design: PreparedDesign): ComponentDefinition {
  const source = createComposition({
    width: host.width,
    height: host.height,
    frameRate: host.frameRate,
    keyframes: host.keyframes,
    transitions: host.transitions,
    assets: host.assets.filter((asset) => asset.kind === 'font'),
    layers: design.layers,
  });
  const definition = buildComponentDefinition(
    source,
    design.layers.map((layer) => layer.id),
    design.name,
  );
  return { ...definition, scope: 'local', designFormat: design.format };
}

/** Materializing a component normally groups all children together. Preserve the
 * original design's subgroups inside a distinct, selectable placement. */
export function groupDesignPlacement(
  composition: Composition,
  source: ComponentDefinition,
  placed: Layer[],
) {
  if (placed.length < 2) return;
  const groups = new Map<string, string>();
  for (const [index, layer] of placed.entries()) {
    const sourceId = source.layers[index]!.groupId;
    if (sourceId && !groups.has(sourceId)) groups.set(sourceId, createId('group'));
    layer.groupId = sourceId ? groups.get(sourceId)! : null;
  }
  createLayerGroup(
    composition,
    placed.map((layer) => layer.id),
    source.name,
  );
}

/** Use the same validation as the editor bridge before publishing an import or placement. */
export function assertValidDesignProject(project: Project) {
  const result = validateProject(project);
  if (!result.valid) throw new Error(result.errors.slice(0, 3).join(' '));
  assertEditorTransferFits(editorProjectMessage(project));
}
