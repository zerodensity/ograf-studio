import type {
  CompiledGraphicDescriptor,
  CompiledLayer,
  CompiledLayerBinding,
} from '@ograf-editor/ograf-types';

export type RuntimeImageNameSources = Readonly<Record<string, string>>;

const emptySources: RuntimeImageNameSources = Object.freeze({});
const sourcesByLayer = new WeakMap<CompiledLayer, RuntimeImageNameSources>();
const sourcesByBinding = new WeakMap<CompiledLayerBinding, RuntimeImageNameSources>();

/** Mounted layers share their composition's catalog, including expanded collection rows. */
export function associateRuntimeImageNames(
  descriptor: CompiledGraphicDescriptor,
  templateSources?: ReadonlyMap<string, RuntimeImageNameSources>,
): void {
  if (!descriptor.imageNameSources && !templateSources?.size) return;
  for (const layer of [
    ...descriptor.layers,
    ...(descriptor.collections ?? []).flatMap((collection) => collection.prototypeLayers),
  ]) {
    if (descriptor.imageNameSources) sourcesByLayer.set(layer, descriptor.imageNameSources);
    if (!templateSources?.size) continue;
    for (const binding of layer.bindings ?? (layer.binding ? [layer.binding] : [])) {
      if (binding.imageLookupTemplateId === undefined) continue;
      const sources = templateSources.get(binding.imageLookupTemplateId);
      if (sources) sourcesByBinding.set(binding, sources);
      else sourcesByBinding.delete(binding);
    }
  }
}

export function runtimeImageNames(layer: CompiledLayer): RuntimeImageNameSources {
  return sourcesByLayer.get(layer) ?? emptySources;
}

export function runtimeBindingImageNames(
  layer: CompiledLayer,
  binding: CompiledLayerBinding,
  imageNameSources?: RuntimeImageNameSources,
): RuntimeImageNameSources {
  return binding.imageLookupTemplateId === undefined
    ? (imageNameSources ?? runtimeImageNames(layer))
    : (sourcesByBinding.get(binding) ?? emptySources);
}
