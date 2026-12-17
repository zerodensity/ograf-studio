import type { CompiledGraphicDescriptor } from '@ograf-editor/ograf-types';
import {
  isElementImageSourceBinding,
  resolveEmbeddedImageNameSource,
} from '@ograf-editor/scene-model';

/** Bound input paths whose unmodified values may be used by Rules and by image-name lookup. */
export function embeddedImageDataPaths(descriptor: CompiledGraphicDescriptor): Set<string> {
  const paths = new Set<string>();
  if (!descriptor.imageNameSources) return paths;
  for (const layer of [
    ...descriptor.layers,
    ...(descriptor.collections ?? []).flatMap((collection) => collection.prototypeLayers),
  ]) {
    for (const binding of layer.bindings ?? (layer.binding ? [layer.binding] : []))
      if (
        binding.imageLookup === 'embedded-name' &&
        isElementImageSourceBinding(layer.element, binding.targetProperty)
      )
        paths.add(JSON.stringify([binding.dataKey, ...(binding.sourcePath ?? [])]));
  }
  return paths;
}

/** A name is resolved at image assignment. Pack only explicit resource sources here. */
export function preservesEmbeddedImageInput(
  value: string,
  sources: Readonly<Record<string, string>> | undefined,
): boolean {
  return (
    sources !== undefined &&
    (Object.hasOwn(sources, value) || resolveEmbeddedImageNameSource(value, sources) === undefined)
  );
}

/** JavaScript object literals give this key special meaning that JSON objects do not have. */
export function prototypeImageNameEntry(
  sources: Readonly<Record<string, string>> | undefined,
): [string, string][] {
  return sources && Object.hasOwn(sources, '__proto__') ? [['__proto__', sources.__proto__!]] : [];
}
