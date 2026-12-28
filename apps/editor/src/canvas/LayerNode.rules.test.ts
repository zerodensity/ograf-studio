import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  createComposition,
  createDefaultTransform,
  createFieldDefinition,
  createLayerKeyframe,
  createLayerVisualRule,
  createRectangleLayer,
  type Composition,
} from '@ograf-editor/scene-model';
import { compileDescriptor } from '@ograf-editor/codegen';
import { sampleCompiledLayerVisualState } from '@ograf-editor/ograf-runtime';
import { LayerNode } from './LayerNode';
import { editorRuntimeData } from './masterTimeline';
import { ShaderPreviewClock } from './shaderPreviewClock';

vi.hoisted(() => vi.stubGlobal('HTMLElement', class {}));
afterAll(() => vi.unstubAllGlobals());

let composition: Composition;
vi.mock('../state/projectStore', () => ({
  useActiveComposition: () => composition,
  useProjectStore: (selector: (state: { project: { id: string } }) => unknown) =>
    selector({ project: { id: 'test' } }),
}));

describe('visual rules on the editor canvas', () => {
  it.each([true, false])(
    'moves the outer layer without reapplying rules to its content (show=%s)',
    (show) => {
      const field = createFieldDefinition('boolean', { key: 'show', defaultValue: show });
      const picture = createRectangleLayer();
      const column = createRectangleLayer();
      column.groupId = 'ad';
      const pose = createDefaultTransform({ x: -384, y: 1080, rotation: 10, opacity: 0.8 });
      column.keyframes = [createLayerKeyframe(0, pose)];
      picture.visualRules = [
        createLayerVisualRule({
          fieldId: field.id,
          operator: 'equals',
          value: true,
          actions: [
            { type: 'property', targetGroupId: 'ad', targetProperty: 'layer.offsetX', value: 384 },
            { type: 'property', targetGroupId: 'ad', targetProperty: 'layer.offsetY', value: -216 },
            { type: 'property', targetGroupId: 'ad', targetProperty: 'layer.rotation', value: 20 },
            { type: 'property', targetGroupId: 'ad', targetProperty: 'layer.scale', value: 0.75 },
            { type: 'property', targetGroupId: 'ad', targetProperty: 'layer.opacity', value: 0.5 },
          ],
        }),
      ];
      composition = createComposition({ layers: [picture, column], dataFields: [field] });
      const descriptor = compileDescriptor(composition);
      const data = editorRuntimeData(composition, descriptor.layers);
      const layer = descriptor.layers.find((l) => l.id === column.id)!;
      const state = sampleCompiledLayerVisualState(layer, 0, undefined, data);
      expect(state.transform).toMatchObject(
        show
          ? { x: 0, y: 864, rotation: 30, opacity: 0.4 }
          : { x: -384, y: 1080, rotation: 10, opacity: 0.8 },
      );
      expect(state.paintTracks.scale?.[0]?.value ?? 1).toBe(show ? 0.75 : 1);

      const html = renderToStaticMarkup(
        createElement(LayerNode, {
          layer: column,
          pose,
          isSelected: false,
          assets: [],
          dataFields: [field],
          shaderPreviewClock: new ShaderPreviewClock(),
          compositionFrameRate: composition.frameRate,
          patterns: [],
          onSelect: vi.fn(),
          registerRef: vi.fn(),
          onCommitInlineText: vi.fn(),
          onInlineTextEditingChange: vi.fn(),
          onPreviewInlineText: vi.fn(),
          allowInlineTextEditing: false,
          editingInlineText: false,
        }),
      );
      const host = html.match(/<div class="layer-content-host"[^>]*>/)?.[0];
      expect(host).toBeDefined();
      expect(host).not.toMatch(/transform:|opacity:/);
    },
  );
});
