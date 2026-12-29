import {
  appendAuthoringPrompt,
  requireOutputLayer,
  isGradientPaint,
  chartRendererFeatureErrors,
  chartAnimationErrors,
  parseChartData,
  cropRectErrors,
  getLayerPropertyValueAtFrame,
  cropRectPoints,
  sourceCropErrors,
  normalizeSourceCrop,
  normalizeCanvasCrop,
  transformMatrix,
  normalizeLayerVisualRule,
  isElementImageSourceBinding,
  validateLogicFunctionDefinitions,
  layerTransformBindingErrors,
  assertLogicFunctionReferenceRemovable,
  isVisualRuleKeyboardTrigger,
  visualRuleKeyboardErrors,
  clockTimerActionId,
  pruneVisualRuleReferences,
  rehomeVisualRuleGroupOwners,
  remapVisualRule,
  renameVisualRuleCustomAction,
  visualRuleFieldIds,
  isVisualRuleMouseFieldId,
  visualRulePlayoutActionErrors,
  layerRulePropertyValueError,
  isMediaPaint,
  getElementShaderPaint,
  getElementShaderPaints,
  isShaderPaint,
  createShaderPaint,
  authoredLiveInput,
  authoredMediaPaint,
  normalizeLayerAutoLayout,
  normalizeTextAnimation,
  textAnimationErrors,
  textAnimatorPaintErrors,
  textPathReferenceErrors,
  textPathCompatibilityErrors,
  normalizeTextCrawl,
  normalizeTicker,
  normalizeDataConnection,
  dataConnectionErrors,
  MAX_DATA_CONNECTIONS,
  normalizeClockTimerSettings,
  validateClockTimerSettings,
  validateTimerAlarmTrigger,
  formatClockTimerValue,
  parseClockTimerManualValue,
  remapClockTimerLayerActions,
  isClockTimerActionId,
  applyLayerMotion,
  applyAnimationPreset,
  applyChartMarkAnimationPreset,
  layerMotionDirections,
  layerMotionStyleAvailable,
  layerMotionWindows,
  migrateShaderBindingTarget,
  shaderPaintConflictsWithBinding,
  parseShaderAnimationProperty,
  shaderAnimationPropertySpec,
  shaderAnimationValueErrors,
  resetLayerPropertyAnimation,
  syncResetShaderParameterDefault,
} from '@ograf-editor/scene-model';
import {
  applyPathEdit,
  PARAMETRIC_PATH_GEOMETRY_KEYS,
  setParametricShape,
  EFFECT_ANIMATION_PROPERTIES,
  assertMaskSourcesRemovable,
  assertModifierSourcesRemovable,
  assertModifierGroupCopySafe,
  applyModifierSafeGroupChanges,
  copyLayerGroups,
  completeLinkedInstanceKeys,
  linkedInstanceKey,
  remapCopiedComponentLink,
  rememberCopiedSchemaIds,
  createLayerGroup,
  dissolveLayerGroup,
  exactLayerGroup,
  getLayerGroups,
  pruneLayerGroups,
  layerGroupMembers,
  moveLayerItems,
  updateLayerGroup,
  layerModifierFieldIds,
  layerMaskErrors,
  TRANSFORM_ANIMATION_PROPERTIES,
  applyDesignTokenBinding,
  markTypographyOverrides,
  addEffect,
  addLayerModifier,
  updateLayerModifier,
  removeLayerModifier,
  duplicateLayerModifier,
  reorderLayerModifiers,
  modifierProperty,
  parseModifierProperty,
  isRevealAnimationProperty,
  modifierParameterSpec,
  layerModifiersErrors,
  remapLayerModifierReferences,
  ensureLegacyEffects,
  updateEffect,
  removeEffect,
  duplicateEffect,
  reorderEffects,
  getEffectStack,
  effectProperty,
  effectParameterValue,
  bindFieldDefaultToken,
  syncDesignToken,
  stylePackColorUsesToken,
  applyStylePack,
  setTilingPattern,
  removeTilingPattern,
  addTilingPatternLayer,
  removeStylePack,
  computeKeyframeFrames,
  retimeAnimationPhase,
  buildComponentDefinition,
  updateComponentDefinitionFromLayers,
  createCustomActionDefinition,
  createFieldDefinition,
  fieldExposedToOgraf,
  createFieldDefinitionFromInput,
  cloneFieldDefinitionWithFreshIds,
  defaultConstraintsForFieldType,
  defaultOptionsForFieldType,
  defaultValueForFieldType,
  createAsset,
  createId,
  withStableGeneratedIds,
  testRundownErrors,
  reviewProjectFingerprint,
  createKeyframe,
  createLayerKeyframe,
  createLayerLoopClip,
  createLayerOfKind,
  disableLegacyTextFit,
  textSizingErrors,
  textSizingOptions,
  textSizingPatch,
  type TextSizing,
  createLayerPropertyKeyframe,
  createMediaCue,
  createTransition,
  defaultTransformForRole,
  findLayerKeyframeAtFrame,
  getLayerAnimatableProperties,
  supportsAnimatedStroke,
  getLayerEffectsAtFrame,
  getLayerTransformAtFrame,
  childTransformReference,
  bakedTranslationChildren,
  getResolvedLayerAnimationTracks,
  getTotalFrames,
  gradientStopIndexForProperty,
  normalizeAuthoredTransformPatch,
  normalizeCornerRadii,
  normalizeLayerEffects,
  inspectShaderElement,
  syncShaderParameterFields,
  syncDesignerBindingDefaults,
  syncDesignerTransformBindingDefaults,
  validateRendererPluginReference,
  validateRendererPluginSnapshot,
  rendererPluginKey,
  syncCompositionShaderParameterFields,
  instantiateComponentDefinition,
  materializeBug,
  materializeClock,
  materializeCountdown,
  materializeLowerThird,
  materializeScoreboard,
  materializeTicker,
  materializeRepeater,
  normalizeDesignTokenValue,
  planLifecycleRetime,
  pruneInvalidGradientStopTracks,
  refreshComponentInstances,
  reconcileProjectComponentInstances,
  resetComponentInstanceOverrides,
  makeComponentInstanceUnique,
  linkExistingComponentLayers,
  findAssetConsumers,
  refreshComponentDependencies,
  resizeConstrainedLayers,
  sortLayerKeyframes,
  sortLayerPropertyKeyframes,
  type AnimatableLayerProperty,
  type Composition,
  type FieldDefinition,
  type EasingPreset,
  type Layer,
  type ParametricShape,
  type MaterializedBroadcastRecipe,
  type MaterializedLowerThird,
  type LayerPropertyKeyframe,
  type LayerTransform,
  type MediaCueSource,
  type MediaPaint,
  type Paint,
  type Project,
  type TickerItem,
  type ChartElement,
} from '@ograf-editor/scene-model';
import type { AuthoringChangeSummary, AuthoringOperation } from './types';

const clone = <T>(value: T): T => structuredClone(value);

function compositionFor(project: Project, compositionId?: string): Composition {
  const id = compositionId ?? project.mainCompositionId;
  const composition = project.compositions.find((candidate) => candidate.id === id);
  if (!composition) throw new Error(`Composition not found: ${id}`);
  return composition;
}

function layerFor(composition: Composition, layerId: string): Layer {
  const layer = composition.layers.find((candidate) => candidate.id === layerId);
  if (!layer) throw new Error(`Layer not found: ${layerId}`);
  return layer;
}

const COMPONENT_LAYER_PATCH_KEYS = new Set([
  'name',
  'isVisible',
  'isGuide',
  'isLocked',
  'blendMode',
  'groupId',
  'parentId',
  'clipChildren',
  'childTransformReference',
  'crop',
  'isMaskOnly',
  'mask',
  'constraints',
  'autoLayout',
  'updateTransition',
  'motionPath',
  'modifiers',
  'motion',
  'animationPresets',
  'keyframes',
  'animationTracks',
  'loop',
  'lighting',
  'element',
  'effects',
  'semantics',
  'designTokenBindings',
  'typographyBinding',
  'bindings',
  'visualRules',
]);

/** Reuse ordinary authoring normalization on canonical children, without instance metadata. */
function applyComponentChildOperations(
  project: Project,
  composition: Composition,
  definition: Composition['components'][number],
  operations: AuthoringOperation[],
): void {
  // Component children own their fields/rules; parent composition Functions are not copied.
  const { functions: _functions, ...sourceComposition } = composition;
  const temporary: Project = {
    ...project,
    mainCompositionId: composition.id,
    compositions: [
      {
        ...sourceComposition,
        layers: definition.layers.map((layer) => ({ ...layer, componentLink: null })),
        dataFields: definition.dataFields,
        components: [],
        runtimeCollections: [],
        assets: [
          ...composition.assets,
          ...(definition.resources ?? []).filter(
            (asset) => !composition.assets.some((candidate) => candidate.id === asset.id),
          ),
        ],
        patterns: [
          ...composition.patterns,
          ...(definition.patterns ?? []).filter(
            (pattern) => !composition.patterns.some((candidate) => candidate.id === pattern.id),
          ),
        ],
      },
    ],
  };
  const result = applyAuthoringOperations(temporary, operations).project;
  // A live source on a linked component also changes the owning project's playback profile.
  project.supportsRealTime = result.supportsRealTime;
  project.supportsNonRealTime = result.supportsNonRealTime;
  const updated = result.compositions[0]!;
  definition.layers = updated.layers;
  definition.dataFields = updated.dataFields;
}

function assertUnlocked(layer: Layer): void {
  if (layer.isLocked) throw new Error(`Layer is locked: ${layer.id}`);
}

function assertImageLookupTarget(layer: Layer, property: string): void {
  if (!isElementImageSourceBinding(layer.element, property))
    throw new Error(
      `Match by name requires an image source. Check "${property}" on "${layer.name}".`,
    );
}

function persistentGroupLayers(composition: Composition, groupId: string): Layer[] {
  const layers = layerGroupMembers(composition, groupId);
  if (layers.length < 2) throw new Error(`Persistent canvas group not found: ${groupId}`);
  for (const layer of layers) assertUnlocked(layer);
  return layers;
}

function effectTargetLayers(
  composition: Composition,
  selector: { layerId?: string; groupId?: string },
): Layer[] {
  if (selector.layerId && selector.groupId)
    throw new Error('Effect operations accept layerId or groupId, not both.');
  if (selector.groupId) return persistentGroupLayers(composition, selector.groupId);
  if (!selector.layerId) throw new Error('Effect operations require layerId or groupId.');
  const layer = layerFor(composition, selector.layerId);
  assertUnlocked(layer);
  return [layer];
}

function assertCollectionCapacity(capacity: number): number {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
    throw new Error('Runtime collection capacity must be an integer from 1 to 100.');
  }
  return capacity;
}

function assertRuntimeCollectionPrototype(
  composition: Composition,
  layerIds: string[],
  collectionId?: string,
): void {
  if (layerIds.length === 0 || new Set(layerIds).size !== layerIds.length) {
    throw new Error('Runtime collection prototype layers must be non-empty and unique.');
  }
  const layers = layerIds.map((layerId) => layerFor(composition, layerId));
  if (layers.some((layer) => layer.isGuide)) {
    throw new Error('Runtime collection prototypes cannot contain guide layers.');
  }
  const groups = new Set(layers.map((layer) => layer.groupId));
  if (groups.size !== 1 || groups.has(null)) {
    throw new Error('Runtime collection prototype layers must share one persistent group.');
  }
  const indexes = layers
    .map((layer) => composition.layers.findIndex((candidate) => candidate.id === layer.id))
    .sort((left, right) => left - right);
  if (indexes.some((index, position) => position > 0 && index !== indexes[position - 1]! + 1)) {
    throw new Error('Runtime collection prototype layers must be contiguous in paint order.');
  }
  const conflict = composition.runtimeCollections.find(
    (collection) =>
      collection.id !== collectionId &&
      collection.prototypeLayerIds.some((layerId) => layerIds.includes(layerId)),
  );
  if (conflict)
    throw new Error(`Prototype layer already belongs to runtime collection: ${conflict.name}`);
}

function descendantsFor(composition: Composition, parentId: string): Layer[] {
  const result: Layer[] = [];
  const visit = (id: string) => {
    for (const layer of composition.layers) {
      if (layer.parentId !== id || result.includes(layer)) continue;
      result.push(layer);
      visit(layer.id);
    }
  };
  visit(parentId);
  return result;
}

function frameInComposition(composition: Composition, frame: number): number {
  if (!Number.isFinite(frame)) throw new Error('Frame must be finite.');
  return Math.max(0, Math.min(getTotalFrames(composition), Math.round(frame)));
}

function materializeTracks(layer: Layer): void {
  const tracks =
    layer.animationTrackMode === 'independent'
      ? layer.animationTracks
      : getResolvedLayerAnimationTracks(layer);
  layer.animationTracks = Object.fromEntries(
    Object.entries(tracks).map(([property, keys]) => [
      property,
      keys?.map((key) => ({ ...key, ...(key.curve ? { curve: { ...key.curve } } : {}) })) ?? [],
    ]),
  );
}

/** The MCP provider schema stays compact; the canonical authoring transaction validates details. */
function validateTextAnimators(value: unknown): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 32)
    throw new Error('Text animators must be an array of at most 32 items.');
  const ids = new Set<string>();
  const choices: Record<string, string[]> = {
    unit: ['character', 'word', 'line'],
    shape: ['square', 'ramp', 'triangle', 'round'],
    easing: ['linear', 'ease-in', 'ease-out', 'ease-in-out'],
    order: ['forward', 'reverse', 'center-out', 'random'],
  };
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new Error('Each text animator must be an object.');
    const animator = item as Record<string, unknown>;
    const allowed = [
      'id',
      'enabled',
      'unit',
      'start',
      'end',
      'offset',
      'offsetKeyframes',
      'shape',
      'easing',
      'order',
      'seed',
      'durationFrames',
      'properties',
    ];
    if (Object.keys(animator).some((key) => !allowed.includes(key)))
      throw new Error('Text animator has an unsupported option.');
    if (
      typeof animator.id !== 'string' ||
      !animator.id.trim() ||
      animator.id.length > 128 ||
      ids.has(animator.id)
    )
      throw new Error('Text animator IDs must be unique nonempty strings.');
    ids.add(animator.id);
    if (animator.enabled !== undefined && typeof animator.enabled !== 'boolean')
      throw new Error('Text animator enabled must be a boolean.');
    for (const [key, options] of Object.entries(choices))
      if (animator[key] !== undefined && !options.includes(String(animator[key])))
        throw new Error(`Unsupported text animator ${key}.`);
    for (const [key, min, max] of [
      ['start', 0, 1],
      ['end', 0, 1],
      ['offset', -1, 1],
    ] as const)
      if (
        animator[key] !== undefined &&
        (typeof animator[key] !== 'number' ||
          !Number.isFinite(animator[key]) ||
          animator[key] < min ||
          animator[key] > max)
      )
        throw new Error(`Text animator ${key} is outside ${min} to ${max}.`);
    if (
      animator.seed !== undefined &&
      (typeof animator.seed !== 'number' || !Number.isSafeInteger(animator.seed))
    )
      throw new Error('Text animator seed must be an integer.');
    if (
      animator.durationFrames !== undefined &&
      (typeof animator.durationFrames !== 'number' ||
        !Number.isSafeInteger(animator.durationFrames) ||
        animator.durationFrames < 1)
    )
      throw new Error('Text animator durationFrames must be positive.');
    if (animator.offsetKeyframes !== undefined) {
      if (!Array.isArray(animator.offsetKeyframes) || animator.offsetKeyframes.length > 512)
        throw new Error('Text animator supports up to 512 offset keys.');
      const frames = new Set<number>();
      for (const entry of animator.offsetKeyframes) {
        if (
          !entry ||
          typeof entry !== 'object' ||
          Array.isArray(entry) ||
          Object.keys(entry).some((key) => key !== 'frame' && key !== 'value') ||
          !Number.isSafeInteger(entry.frame) ||
          entry.frame < 0 ||
          frames.has(entry.frame) ||
          typeof entry.value !== 'number' ||
          !Number.isFinite(entry.value) ||
          entry.value < -1 ||
          entry.value > 1
        )
          throw new Error(
            'Text animator offset keys require unique nonnegative frames and values from -1 to 1.',
          );
        frames.add(entry.frame);
      }
    }
    if (animator.properties !== undefined) {
      if (
        !animator.properties ||
        typeof animator.properties !== 'object' ||
        Array.isArray(animator.properties)
      )
        throw new Error('Text animator properties must be an object.');
      for (const [key, prop] of Object.entries(animator.properties)) {
        if (key === 'color') {
          if (typeof prop !== 'string' || !prop.trim() || prop.length > 128)
            throw new Error('Text animator color must be a color string.');
          continue;
        }
        if (
          !['opacity', 'x', 'y', 'scale', 'rotation', 'blur', 'tracking'].includes(key) ||
          typeof prop !== 'number' ||
          !Number.isFinite(prop) ||
          (key === 'opacity' && (prop < 0 || prop > 1)) ||
          (['scale', 'blur'].includes(key) && prop < 0)
        )
          throw new Error(`Invalid text animator property ${key}.`);
      }
    }
  }
}

function upsertPropertyKey(
  layer: Layer,
  property: AnimatableLayerProperty,
  frame: number,
  value: number,
  easing: EasingPreset = 'ease-in-out',
): LayerPropertyKeyframe {
  assertPropertyApplicable(layer, property, value);
  materializeTracks(layer);
  const track = layer.animationTracks[property] ?? [];
  let key = track.find((candidate) => candidate.frame === frame);
  if (key) key.value = value;
  else {
    key = createLayerPropertyKeyframe(frame, value, { easing });
    track.push(key);
  }
  layer.animationTracks[property] = sortLayerPropertyKeyframes(track);
  return key;
}

function assertPropertyApplicable(
  layer: Layer,
  property: AnimatableLayerProperty,
  value?: number,
  keyIndex?: number,
): void {
  if (property === 'revealThreshold' && layer.element.type !== 'pattern')
    throw new Error('Reveal threshold requires a pattern layer.');
  if (property === 'sourceFrame') {
    if (layer.element.type !== 'image-sequence') {
      throw new Error('Source Frame is supported only by image sequence layers.');
    }
    const lastFrame = Math.max(1, layer.element.frames.length);
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1 || value > lastFrame)) {
      throw new Error(`Source Frame must be a whole image number from 1 to ${lastFrame}.`);
    }
    return;
  }
  if (parseModifierProperty(property)) {
    const spec = modifierParameterSpec(layer, property);
    if (!spec) throw new Error(`Missing numeric modifier parameter: ${property}`);
    if (value !== undefined && (!Number.isFinite(value) || value < spec.min || value > spec.max))
      throw new Error(`Modifier parameter ${property} must be ${spec.min}–${spec.max}.`);
    return;
  }
  if (parseShaderAnimationProperty(property)) {
    if (!shaderAnimationPropertySpec(layer.element, property))
      throw new Error(`Property "${property}" is not exposed by the layer's shader source.`);
    if (value !== undefined) {
      const errors = shaderAnimationValueErrors(layer.element, property, value);
      if (errors.length) throw new Error(errors.join(' '));
    }
    return;
  }
  if (isRevealAnimationProperty(property)) {
    if (value === undefined) return;
    if (property === 'scale' ? value < 0 : value < 0 || value > 1) {
      throw new Error(
        property === 'scale'
          ? 'Scale must be non-negative; 1 is full size.'
          : `Wipe inset ${property} must be from 0 to 1; 0 hides nothing.`,
      );
    }
    return;
  }
  if (property === 'strokeWidth') {
    if (!supportsAnimatedStroke(layer.element)) {
      throw new Error(
        `Property "strokeWidth" is supported only by text and path layers. "${layer.name}" is ${layer.element.type}.`,
      );
    }
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      const key = keyIndex === undefined ? '' : ` key ${keyIndex}`;
      throw new Error(`Layer "${layer.name}" strokeWidth${key} must be finite and non-negative.`);
    }
    return;
  }
  const stopIndex = gradientStopIndexForProperty(property);
  if (stopIndex === null) return;
  const fill =
    layer.element.type === 'rectangle' ||
    layer.element.type === 'ellipse' ||
    layer.element.type === 'path' ||
    layer.element.type === 'pattern' ||
    layer.element.type === 'text'
      ? layer.element.fill
      : null;
  if (!isGradientPaint(fill) || !fill.stops[stopIndex]) {
    throw new Error(
      `Property "${property}" requires gradient stop ${stopIndex} on layer "${layer.name}".`,
    );
  }
  if (value !== undefined && (value < 0 || value > 1)) {
    throw new Error(`Gradient stop offsets must be from 0 to 1.`);
  }
}

function syncAggregateKey(layer: Layer, frame: number, easing: EasingPreset): void {
  let aggregate = findLayerKeyframeAtFrame(layer, frame);
  if (!aggregate) {
    aggregate = createLayerKeyframe(frame, getLayerTransformAtFrame(layer, frame), { easing });
    layer.keyframes.push(aggregate);
    layer.keyframes = sortLayerKeyframes(layer.keyframes);
  } else aggregate.transform = getLayerTransformAtFrame(layer, frame);
}

type PropertyTrackInput = Extract<AuthoringOperation, { type: 'set_property_track' }>['keys'];

function applyPropertyTrack(
  composition: Composition,
  layer: Layer,
  property: AnimatableLayerProperty,
  keys: PropertyTrackInput,
  replace = true,
): LayerPropertyKeyframe[] {
  materializeTracks(layer);
  const normalized = keys.map((input) => ({
    ...input,
    frame: frameInComposition(composition, input.frame),
  }));
  if (new Set(normalized.map((key) => key.frame)).size !== normalized.length) {
    throw new Error('A property track cannot contain multiple keys at the same resolved frame.');
  }
  for (const [index, key] of normalized.entries()) {
    assertPropertyApplicable(layer, property, key.value, index);
    if (!Number.isFinite(key.value)) throw new Error('Property track values must be finite.');
  }

  const affected: LayerPropertyKeyframe[] = [];
  if (replace) {
    layer.animationTracks[property] = sortLayerPropertyKeyframes(
      normalized.map((input) => {
        const key = createLayerPropertyKeyframe(input.frame, input.value, {
          easing: input.easing ?? 'ease-in-out',
        });
        if (input.curve !== undefined && input.curve !== null) key.curve = clone(input.curve);
        affected.push(key);
        return key;
      }),
    );
  } else {
    for (const input of normalized) {
      const key = upsertPropertyKey(layer, property, input.frame, input.value, input.easing);
      if (input.easing !== undefined) key.easing = input.easing;
      if (input.curve === null) delete key.curve;
      else if (input.curve !== undefined) key.curve = clone(input.curve);
      affected.push(key);
    }
  }

  for (const aggregate of layer.keyframes) {
    syncAggregateKey(layer, aggregate.frame, aggregate.easing);
  }
  for (const key of affected) syncAggregateKey(layer, key.frame, key.easing);
  return affected;
}

function applyLoopPropertyTrack(
  layer: Layer,
  property: AnimatableLayerProperty,
  keys: Extract<AuthoringOperation, { type: 'set_loop_property_track' }>['keys'],
  replace = true,
): LayerPropertyKeyframe[] {
  if (property === 'sourceFrame') {
    throw new Error('Source Frame keys belong on the main timeline.');
  }
  const loop = layer.loop;
  if (!loop) throw new Error(`Layer "${layer.name}" has no loop clip.`);
  const normalized = keys.map((input) => ({ ...input, frame: Math.round(input.frame) }));
  if (normalized.some((key) => key.frame < 0 || key.frame > loop.durationFrames)) {
    throw new Error(`Loop keys must stay inside local frames 0..${loop.durationFrames}.`);
  }
  if (new Set(normalized.map((key) => key.frame)).size !== normalized.length) {
    throw new Error('A loop property track cannot contain multiple keys at the same frame.');
  }
  for (const [index, key] of normalized.entries()) {
    assertPropertyApplicable(layer, property, key.value, index);
    if (!Number.isFinite(key.value)) throw new Error('Loop property values must be finite.');
  }

  const existing = loop.tracks[property] ?? [];
  const affected: LayerPropertyKeyframe[] = [];
  if (replace) {
    loop.tracks[property] = sortLayerPropertyKeyframes(
      normalized.map((input) => {
        const key = createLayerPropertyKeyframe(input.frame, input.value, {
          easing: input.easing ?? 'ease-in-out',
        });
        if (input.curve != null) key.curve = clone(input.curve);
        affected.push(key);
        return key;
      }),
    );
  } else {
    for (const input of normalized) {
      let key = existing.find((candidate) => candidate.frame === input.frame);
      if (!key) {
        key = createLayerPropertyKeyframe(input.frame, input.value, {
          easing: input.easing ?? 'ease-in-out',
        });
        existing.push(key);
      } else {
        key.value = input.value;
        if (input.easing !== undefined) key.easing = input.easing;
      }
      if (input.curve === null) delete key.curve;
      else if (input.curve !== undefined) key.curve = clone(input.curve);
      affected.push(key);
    }
    loop.tracks[property] = sortLayerPropertyKeyframes(existing);
  }
  return affected;
}

function bakeResponsiveResize(
  composition: Composition,
  newSize: { width: number; height: number },
): void {
  const oldSize = { width: composition.width, height: composition.height };
  resizeConstrainedLayers(composition, oldSize, newSize);
}

function authorPaint(project: Project, paint: MediaPaint, previous?: unknown) {
  const normalized = authoredMediaPaint(paint, previous);
  if (normalized.source.kind === 'live') {
    project.supportsRealTime = true;
    project.supportsNonRealTime = false;
  }
  return normalized;
}

function applyTextSizingPatch(layer: Layer, properties: Record<string, unknown>) {
  const mode = properties.autoFit;
  if (mode === undefined && properties.textSizing === undefined) return;
  if (layer.element.type !== 'text') throw new Error('Text sizing requires a text layer.');
  const selected = mode ?? layer.element.autoFit;
  const option = textSizingOptions.find((entry) => entry.value === selected);
  if (!option) {
    if (mode !== 'fixed' && mode !== 'squeeze')
      throw new Error('Choose a supported text sizing mode.');
    if (properties.textSizing !== undefined)
      throw new Error('Use a current text sizing mode for textSizing.');
    delete layer.element.textSizing;
    return;
  }
  // Old clients can still explicitly author the previous clip/ellipsis behavior.
  if (
    properties.textSizing === undefined &&
    option.value !== 'horizontal-fit' &&
    (properties.overflowPolicy === 'clip' || properties.overflowPolicy === 'ellipsis')
  ) {
    delete layer.element.textSizing;
    return;
  }
  const errors = textSizingErrors(properties.textSizing as TextSizing | undefined);
  if (errors.length) throw new Error(errors.join(' '));
  const next = textSizingPatch(layer, option.value);
  // An explicit options object replaces the previous settings, so {} removes a cap.
  Object.assign(properties, { ...next, ...properties, overflowPolicy: 'visible' });
  disableLegacyTextFit(layer);
}

function applyElementPatch(project: Project, layer: Layer, patch: Record<string, unknown>): void {
  const { parametricShape, ...properties } = patch;
  applyTextSizingPatch(layer, properties);
  const element = layer.element;
  if (isMediaPaint(properties.fill))
    properties.fill = authorPaint(
      project,
      properties.fill,
      'fill' in element ? element.fill : undefined,
    );
  if (element.type === 'ticker') {
    if (isMediaPaint(properties.background))
      properties.background = authorPaint(project, properties.background, element.background);
    if (Array.isArray(properties.items)) {
      const previous = new Map(element.items.map((item) => [item.id, item.element]));
      properties.items = (properties.items as TickerItem[]).map((item) => {
        if (!item?.element || !('fill' in item.element) || !isMediaPaint(item.element.fill))
          return item;
        const old = previous.get(item.id);
        const fill = authorPaint(
          project,
          item.element.fill,
          old && 'fill' in old ? old.fill : undefined,
        );
        return { ...item, element: { ...item.element, fill } };
      });
    }
  }
  if (element.type !== 'path') {
    if (parametricShape !== undefined)
      throw new Error('Parametric geometry belongs to a path layer.');
    Object.assign(element, properties);
    return;
  }
  if (parametricShape != null) {
    const path = { ...element, ...properties };
    setParametricShape(path, parametricShape as ParametricShape);
    layer.element = path;
    return;
  }
  if (
    parametricShape === null ||
    PARAMETRIC_PATH_GEOMETRY_KEYS.some((key) => Object.hasOwn(properties, key))
  ) {
    delete element.parametricShape;
  }
  Object.assign(element, properties);
}

function addLayer(
  project: Project,
  composition: Composition,
  operation: Extract<AuthoringOperation, { type: 'add_layer' }>,
): string {
  const layer = createLayerOfKind(operation.kind);
  if (operation.id !== undefined) {
    if (composition.layers.some((candidate) => candidate.id === operation.id)) {
      throw new Error(`Layer id already exists: ${operation.id}`);
    }
    layer.id = operation.id;
  }
  if (operation.name !== undefined) layer.name = operation.name.trim() || layer.name;
  const lifecycleFrames = computeKeyframeFrames(composition);
  for (const [index, lifecycle] of composition.keyframes.entries()) {
    const transform = {
      ...defaultTransformForRole(operation.kind, lifecycle.role),
      ...operation.transform,
    };
    layer.keyframes.push(
      createLayerKeyframe(lifecycleFrames[index]?.frame ?? 0, transform, {
        easing:
          composition.transitions.find((transition) => transition.toKeyframeId === lifecycle.id)
            ?.easing ?? 'ease-in-out',
      }),
    );
  }
  if (operation.element) {
    const elementPatch =
      operation.kind === 'shader'
        ? ({ fill: createShaderPaint(operation.element) } as Record<string, unknown>)
        : { ...operation.element };
    if ('type' in elementPatch && elementPatch.type !== layer.element.type) {
      throw new Error('An element patch cannot change the layer element type.');
    }
    if (layer.element.type === 'rectangle' && elementPatch.borderRadius !== undefined) {
      elementPatch.borderRadius = normalizeCornerRadii(elementPatch.borderRadius as never);
    }
    if (isShaderPaint(elementPatch.fill)) elementPatch.fill = createShaderPaint(elementPatch.fill);
    if ('strokePaint' in elementPatch && layer.element.type !== 'text')
      throw new Error('Shader outlines are supported only on text layers.');
    if (isShaderPaint(elementPatch.strokePaint))
      elementPatch.strokePaint = createShaderPaint(elementPatch.strokePaint);
    if (
      layer.element.type === 'text' &&
      elementPatch.strokePaint != null &&
      !isShaderPaint(elementPatch.strokePaint)
    )
      throw new Error('Text strokePaint must be a shader paint or omitted.');
    if (
      layer.element.type === 'text' &&
      operation.kind === 'text' &&
      elementPatch.autoFit === undefined &&
      ((typeof elementPatch.content === 'string' && /[\r\n]/.test(elementPatch.content)) ||
        elementPatch.crawl ||
        elementPatch.overflowPolicy === 'ellipsis' ||
        elementPatch.overflowPolicy === 'clip')
    ) {
      layer.element.autoFit = 'auto-size';
    }
    normalizeElementTextDirectionPatch(layer, elementPatch);
    assertImageSequenceStartFrame(layer, elementPatch);
    normalizeElementClockPatch(layer, elementPatch, true);
    if (layer.element.type === 'text' && elementPatch.textAnimation !== undefined) {
      if (
        !elementPatch.textAnimation ||
        typeof elementPatch.textAnimation !== 'object' ||
        Array.isArray(elementPatch.textAnimation)
      )
        throw new Error('Text animation must be an object.');
      const animation = {
        ...layer.element.textAnimation,
        ...(elementPatch.textAnimation as Record<string, unknown>),
      };
      validateTextAnimators(animation.animators);
      const errors = textAnimationErrors(animation);
      if (errors.length) throw new Error(errors.join('\n'));
      elementPatch.textAnimation = normalizeTextAnimation(animation);
    }
    if (layer.element.type === 'chart' && elementPatch.data !== undefined)
      elementPatch.data = parseChartData(elementPatch.data);
    applyElementPatch(project, layer, elementPatch);
    if (layer.element.type === 'text') {
      const errors = textAnimatorPaintErrors(layer.element);
      if (errors.length) throw new Error(errors.join('\n'));
    }
    if (layer.element.type === 'ticker') layer.element = normalizeTicker(layer.element);
    if (layer.element.type === 'text' && elementPatch.clock === null) delete layer.element.clock;
  }
  refreshClockFallbackText(layer);
  if (layer.element.type === 'chart') assertPinnedChartProvider(composition, layer.element);
  for (const { paint } of getElementShaderPaints(layer.element)) {
    const inspection = inspectShaderElement(paint);
    if (!inspection.valid) throw new Error(inspection.errors.join(' '));
  }
  if (operation.effects)
    layer.effects = normalizeLayerEffects({ ...layer.effects, ...operation.effects });
  materializeTracks(layer);
  const index = Math.max(
    0,
    Math.min(composition.layers.length, operation.index ?? composition.layers.length),
  );
  composition.layers.splice(index, 0, layer);
  syncShaderParameterFields(composition, layer);
  return layer.id;
}

function authoredCueSources(
  sources: MediaCueSource[],
  previous: MediaCueSource[] = [],
): MediaCueSource[] {
  const prior = new Map(previous.map((source) => [source.id, source]));
  return sources.map((source) => {
    if (source.kind !== 'live') return source;
    const old = prior.get(source.id);
    const live = authoredLiveInput(source, old?.kind === 'live' ? old : undefined, 'cue');
    return { ...live, id: source.id, name: source.name };
  });
}

function assertImageSequenceStartFrame(layer: Layer, patch: Record<string, unknown>): void {
  const startFrame = patch.startFrame;
  if (startFrame === undefined) return;
  if (layer.element.type !== 'image-sequence') {
    throw new Error('Playback Start is supported only by image sequence layers.');
  }
  if (typeof startFrame !== 'number' || !Number.isSafeInteger(startFrame) || startFrame < 0) {
    throw new Error('Playback Start must be a non-negative whole composition frame.');
  }
}

function normalizeElementTextDirectionPatch(layer: Layer, patch: Record<string, unknown>): void {
  if (layer.element.type !== 'text') return;
  const direction = patch.direction === undefined ? patch.textDirection : patch.direction;
  if (direction === undefined) return;
  if (direction !== 'auto' && direction !== 'ltr' && direction !== 'rtl')
    throw new Error('Text direction must be auto, ltr or rtl.');
  patch.direction = direction;
  delete patch.textDirection;
  // Older clients could leave the unused alias on a saved text element.
  Reflect.deleteProperty(layer.element, 'textDirection');
}

function normalizeElementClockPatch(
  layer: Layer,
  patch: Record<string, unknown>,
  creating = false,
): void {
  if (!('clock' in patch)) return;
  if (layer.element.type !== 'text')
    throw new Error('Clock/timer settings require a text element.');
  if (patch.clock === null) return;
  if (!patch.clock || typeof patch.clock !== 'object' || Array.isArray(patch.clock))
    throw new Error('Clock/timer settings must be an object or null.');
  if (layer.bindings.some((binding) => ['content', 'runs'].includes(binding.targetProperty)))
    throw new Error('Remove text content bindings before enabling a clock/timer.');
  const supplied = patch.clock as Record<string, unknown>;
  const defaults = normalizeClockTimerSettings({
    mode: supplied.mode,
    referenceTimeMs: Date.now(),
  });
  const clock = { ...defaults, ...layer.element.clock, ...supplied };
  if (creating && supplied.mode === 'count-down' && supplied.initialValueMs === undefined)
    clock.initialValueMs = 60000;
  const errors = validateClockTimerSettings(clock);
  if (errors.length) throw new Error(errors.join(' '));
  patch.clock = normalizeClockTimerSettings(clock);
  patch.runs = [];
}

function refreshClockFallbackText(layer: Layer): void {
  if (layer.element.type !== 'text' || !layer.element.clock) return;
  const clock = layer.element.clock;
  layer.element.content = formatClockTimerValue(
    clock,
    clock.source === 'manual'
      ? (parseClockTimerManualValue(clock, clock.manualValue) ?? 0)
      : clock.mode === 'clock'
        ? clock.referenceTimeMs
        : clock.initialValueMs,
  );
  layer.element.runs = [];
}

function assertPinnedChartProvider(composition: Composition, element: ChartElement): void {
  const reference = element.provider;
  if (!reference)
    throw new Error(
      'Chart creation requires an explicit pinned renderer provider. Select an installed plugin and supply its provider reference.',
    );
  const referenceErrors = validateRendererPluginReference(reference);
  if (referenceErrors.length) throw new Error(referenceErrors.join(' '));
  const key = rendererPluginKey(reference);
  const snapshot = (composition.rendererPlugins ?? []).find(
    (candidate) =>
      candidate?.manifest &&
      rendererPluginKey({ ...candidate.manifest, sha256: candidate.sha256 }) === key,
  );
  if (!snapshot)
    throw new Error('Chart renderer provider is missing from this composition’s pinned catalog.');
  const snapshotErrors = validateRendererPluginSnapshot(snapshot);
  if (snapshotErrors.length) throw new Error(snapshotErrors.join(' '));
  if (!snapshot.manifest.presets.includes(element.preset))
    throw new Error(`Chart renderer provider does not support preset ${element.preset}.`);
  const featureErrors = chartRendererFeatureErrors(element, snapshot.manifest);
  if (featureErrors.length) throw new Error(featureErrors.join(' '));
}

function warnForDegenerateShrinkToFit(
  summary: AuthoringChangeSummary,
  layer: Layer,
  frames: number[],
  operationIndex: number,
): void {
  if (
    layer.element.type !== 'text' ||
    layer.element.autoFit !== 'shrink-to-fit' ||
    layer.element.textSizing?.widthOnly
  )
    return;
  const padding =
    (layer.element.textSizing?.paddingTop ?? 0) + (layer.element.textSizing?.paddingBottom ?? 0);
  for (const frame of frames) {
    const height = Math.max(0, getLayerTransformAtFrame(layer, frame).height - padding);
    const ratio = height / layer.element.fontSize;
    if (ratio < 1.3) {
      summary.warnings.push(
        `Operation ${operationIndex}: shrink-to-fit warning for text layer "${layer.name}": height/fontSize ratio ${ratio.toFixed(3)} at frame ${frame}; check overflow at the minimum font size of ${layer.element.minFontSize}px.`,
      );
    }
  }
}

function operationFrames(
  composition: Composition,
  scope: 'authored' | 'frame' | undefined,
  frame: number | undefined,
): number[] {
  if ((scope ?? 'authored') === 'frame') {
    if (frame === undefined) throw new Error('frame is required when scope="frame".');
    return [frameInComposition(composition, frame)];
  }
  return [...new Set(computeKeyframeFrames(composition).map((item) => item.frame))];
}

function literalRewrite(
  value: string,
  rewrite: { from: string; to: string } | undefined,
  n: number,
): string {
  if (!rewrite) return value;
  return value.replaceAll(rewrite.from, rewrite.to.replaceAll('{n}', String(n)));
}

function duplicateSourceLayers(
  composition: Composition,
  source: Extract<AuthoringOperation, { type: 'duplicate_group' }>['source'],
): Layer[] {
  if ('groupId' in source) {
    return layerGroupMembers(composition, source.groupId!);
  }
  if ('parentId' in source) {
    return composition.layers.filter((layer) => layer.parentId === source.parentId);
  }
  const wanted = new Set(source.layerIds);
  if (wanted.size !== source.layerIds.length) {
    throw new Error('duplicate_group source.layerIds cannot contain duplicates.');
  }
  const layers = composition.layers.filter((layer) => wanted.has(layer.id));
  const missing = source.layerIds.filter((id) => !layers.some((layer) => layer.id === id));
  if (missing.length > 0)
    throw new Error(`duplicate_group source layers not found: ${missing.join(', ')}`);
  return layers;
}

function duplicateGroup(
  composition: Composition,
  operation: Extract<AuthoringOperation, { type: 'duplicate_group' }>,
  operationIndex: number,
  summary: AuthoringChangeSummary,
): void {
  const sources = duplicateSourceLayers(composition, operation.source);
  if (sources.length === 0) throw new Error('duplicate_group source matched no layers.');
  // Preserve a complete subtree without widening Rules or modifiers to its siblings.
  // Arbitrary selections retain the legacy flat-copy contract.
  const sourceGroupId =
    operation.source.groupId ??
    exactLayerGroup(
      composition,
      sources.map((layer) => layer.id),
    );
  const sourceGroups = getLayerGroups(composition);
  const groupIdsToCopy = new Set<string>();
  if (sourceGroupId) {
    groupIdsToCopy.add(sourceGroupId);
    const parents = new Map(sourceGroups.map((group) => [group.id, group.parentGroupId]));
    for (const layer of sources) {
      let id = layer.groupId;
      while (id && !groupIdsToCopy.has(id)) {
        groupIdsToCopy.add(id);
        id = parents.get(id) ?? null;
      }
    }
  }
  assertModifierGroupCopySafe(composition, sources, !sourceGroupId);
  for (const layer of sources) assertUnlocked(layer);

  const totalFrames = getTotalFrames(composition);
  const sourceIds = new Set(sources.map((layer) => layer.id));
  const bindings = operation.bindings ?? 'clone';
  const linkedInstances =
    bindings === 'clear' ? new Set<string>() : completeLinkedInstanceKeys(composition, sources);
  const linkedFieldIds = new Set<string>();
  if (bindings === 'clone' && linkedInstances.size) {
    const fields = new Set(composition.dataFields.map((field) => field.id));
    for (const layer of sources) {
      const key = linkedInstanceKey(layer);
      if (!key || !linkedInstances.has(key)) continue;
      for (const id of Object.values(layer.componentLink?.fieldIds ?? {}))
        if (fields.has(id)) linkedFieldIds.add(id);
    }
  }
  const offsetX = operation.transformOffset?.x ?? 0;
  const offsetY = operation.transformOffset?.y ?? 0;
  const frameOffset = operation.frameOffset ?? 0;
  const lifecycleFrames = new Set(computeKeyframeFrames(composition).map((item) => item.frame));
  const copies: AuthoringChangeSummary['duplicateGroups'][number]['copies'] = [];
  const firstToken = /^\S+\s+/.exec(sources[0]?.name ?? '')?.[0] ?? '';
  const sharedToken = firstToken && sources.every((layer) => layer.name.startsWith(firstToken));

  for (let copyIndex = 1; copyIndex <= operation.count; copyIndex++) {
    const n = copyIndex + 1;
    const frameShift = frameOffset * copyIndex;
    const xShift = offsetX * copyIndex;
    const yShift = offsetY * copyIndex;
    const layerIds: Record<string, string> = {};
    const fieldIds: Record<string, string> = {};
    const groupId = createId('group');
    const groupIds = sourceGroupId
      ? new Map(
          [...groupIdsToCopy].map((id) => [id, id === sourceGroupId ? groupId : createId('group')]),
        )
      : new Map(
          sources.flatMap((entry) => (entry.groupId ? [[entry.groupId, groupId] as const] : [])),
        );
    for (const source of sources) layerIds[source.id] = createId('layer');
    const layerMap = new Map(Object.entries(layerIds));
    const instanceIds = new Map(
      [...linkedInstances].map((key) => [key, createId('component-instance')]),
    );
    const fieldMap = new Map<string, string>();

    if (bindings === 'clone') {
      const boundFieldIds = [
        ...new Set([
          ...sources.flatMap((layer) => [
            ...layer.bindings.map((binding) => binding.fieldId),
            ...(layer.visualRules ?? []).flatMap(visualRuleFieldIds),
            ...layerModifierFieldIds(layer),
          ]),
          ...linkedFieldIds,
        ]),
      ];
      for (const sourceFieldId of boundFieldIds) {
        const sourceField = composition.dataFields.find((field) => field.id === sourceFieldId);
        if (!sourceField)
          throw new Error(`duplicate_group binding field not found: ${sourceFieldId}`);
        if (sourceField.generatedShaderParameter) continue;
        const field = cloneFieldDefinitionWithFreshIds(sourceField);
        field.key = literalRewrite(sourceField.key, operation.fieldKeyRewrite, n);
        field.label = literalRewrite(sourceField.label, operation.labelRewrite, n);
        if (typeof field.defaultValue === 'string') {
          field.defaultValue = literalRewrite(field.defaultValue, operation.labelRewrite, n);
        }
        if (composition.dataFields.some((candidate) => candidate.key === field.key)) {
          throw new Error(`duplicate_group would create duplicate data field key: ${field.key}`);
        }
        composition.dataFields.push(field);
        fieldIds[sourceField.id] = field.id;
        rememberCopiedSchemaIds(sourceField, field, fieldMap);
        summary.generatedIds.push({ operationIndex, kind: 'field', id: field.id });
      }
    }

    const clones = sources.map((source) => {
      const layer = clone(source);
      delete layer.exportKey;
      layer.id = layerIds[source.id]!;
      if (layer.componentLink) {
        const instanceId = instanceIds.get(linkedInstanceKey(source)!);
        if (instanceId) layer.componentLink.instanceId = instanceId;
        else layer.componentLink = null;
      }
      const rewrittenName = literalRewrite(source.name, operation.labelRewrite, n);
      if (operation.namePattern !== undefined) {
        const pattern = operation.namePattern.replaceAll('{n}', String(n));
        layer.name = pattern.includes('{name}')
          ? pattern.replaceAll('{name}', rewrittenName)
          : sharedToken
            ? `${pattern}${rewrittenName.slice(firstToken.length)}`
            : `${pattern}${rewrittenName}`;
      } else layer.name = rewrittenName;
      layer.groupId = source.groupId ? (groupIds.get(source.groupId) ?? groupId) : groupId;
      if (layer.childTransformReference) {
        layer.childTransformReference.x += xShift;
        layer.childTransformReference.y += yShift;
      }
      layer.parentId =
        source.parentId && sourceIds.has(source.parentId)
          ? layerIds[source.parentId]!
          : source.parentId;
      layer.motionPath = source.motionPath
        ? {
            ...source.motionPath,
            sourceLayerId:
              layerIds[source.motionPath.sourceLayerId] ?? source.motionPath.sourceLayerId,
          }
        : null;
      layer.textPath = source.textPath
        ? {
            ...source.textPath,
            sourceLayerId: layerIds[source.textPath.sourceLayerId] ?? source.textPath.sourceLayerId,
          }
        : null;
      if (source.modifiers)
        layer.modifiers = remapLayerModifierReferences(source.modifiers, {
          layers: layerIds,
          groups: groupIds,
          ...(bindings === 'clone' ? { fields: fieldIds } : {}),
        })!;
      const shiftedAggregateKeys = new Map<number, (typeof layer.keyframes)[number]>();
      layer.mask = source.mask
        ? {
            ...source.mask,
            sourceLayerId: layerIds[source.mask.sourceLayerId] ?? source.mask.sourceLayerId,
          }
        : null;
      const orderedAggregateKeys = [
        ...layer.keyframes.filter((key) => lifecycleFrames.has(key.frame)),
        ...layer.keyframes.filter((key) => !lifecycleFrames.has(key.frame)),
      ];
      for (const key of orderedAggregateKeys) {
        const frame = lifecycleFrames.has(key.frame) ? key.frame : key.frame + frameShift;
        if (frame < 0 || frame > totalFrames) {
          throw new Error(
            `duplicate_group copy ${n} would move layer "${source.name}" key from frame ${key.frame} to ${frame}, outside 0..${totalFrames}.`,
          );
        }
        shiftedAggregateKeys.set(frame, {
          ...key,
          id: createId('layer-key'),
          frame,
          transform: {
            ...key.transform,
            x: key.transform.x + xShift,
            y: key.transform.y + yShift,
          },
        });
      }
      layer.keyframes = sortLayerKeyframes([...shiftedAggregateKeys.values()]);
      layer.animationTracks = Object.fromEntries(
        Object.entries(layer.animationTracks).map(([property, keys]) => [
          property,
          (() => {
            const shiftedKeys = new Map<number, LayerPropertyKeyframe>();
            const orderedKeys = [
              ...(keys ?? []).filter((key) => lifecycleFrames.has(key.frame)),
              ...(keys ?? []).filter((key) => !lifecycleFrames.has(key.frame)),
            ];
            for (const key of orderedKeys) {
              const frame = lifecycleFrames.has(key.frame) ? key.frame : key.frame + frameShift;
              if (frame < 0 || frame > totalFrames) {
                throw new Error(
                  `duplicate_group copy ${n} would move layer "${source.name}" property "${property}" key from frame ${key.frame} to ${frame}, outside 0..${totalFrames}.`,
                );
              }
              shiftedKeys.set(frame, {
                ...key,
                id: createId('property-key'),
                frame,
                value:
                  property === 'x'
                    ? key.value + xShift
                    : property === 'y'
                      ? key.value + yShift
                      : key.value,
              });
            }
            return sortLayerPropertyKeyframes([...shiftedKeys.values()]);
          })(),
        ]),
      );
      if (layer.loop) {
        layer.loop.id = createId('layer-loop');
        layer.loop.tracks = Object.fromEntries(
          Object.entries(layer.loop.tracks).map(([property, keys]) => [
            property,
            (keys ?? []).map((key) => ({
              ...key,
              id: createId('loop-property-key'),
              value:
                property === 'x'
                  ? key.value + xShift
                  : property === 'y'
                    ? key.value + yShift
                    : key.value,
              ...(key.curve ? { curve: { ...key.curve } } : {}),
            })),
          ]),
        );
      }
      for (const aggregate of layer.keyframes) {
        aggregate.transform = getLayerTransformAtFrame(layer, aggregate.frame);
      }
      if (layer.element.type === 'text') {
        layer.element.content = literalRewrite(layer.element.content, operation.labelRewrite, n);
      }
      remapClockTimerLayerActions(layer, layerMap);
      if (bindings === 'clear') layer.bindings = [];
      else if (bindings === 'clone') {
        layer.bindings = layer.bindings.map((binding) => ({
          ...binding,
          fieldId: fieldIds[binding.fieldId] ?? binding.fieldId,
        }));
      }
      // Rules that drive siblings inside the group drive the copied siblings.
      layer.visualRules = (layer.visualRules ?? []).map((rule) =>
        remapVisualRule(rule, {
          layerIds: layerMap,
          groupIds,
          ...(bindings === 'clone' ? { fieldIds: fieldMap } : {}),
        }),
      );
      summary.generatedIds.push({ operationIndex, kind: 'layer', id: layer.id });
      summary.affectedLayerIds.push(layer.id);
      return layer;
    });
    composition.layers.push(...clones);
    if (sourceGroupId) copyLayerGroups(composition, groupIds, layerMap);
    for (const layer of clones) {
      syncShaderParameterFields(composition, layer);
      for (const binding of layer.bindings) {
        const field = composition.dataFields.find((candidate) => candidate.id === binding.fieldId);
        if (field?.generatedShaderParameter?.layerId !== layer.id) continue;
        summary.generatedIds.push({ operationIndex, kind: 'field', id: field.id });
        const source = sources.find((candidate) => layerIds[candidate.id] === layer.id);
        const original = source?.bindings.find(
          (candidate) => candidate.targetProperty === binding.targetProperty,
        );
        if (original) fieldIds[original.fieldId] = field.id;
      }
    }
    for (const [id, value] of Object.entries(fieldIds)) fieldMap.set(id, value);
    for (const [index, layer] of clones.entries()) {
      if (bindings === 'clone' && layer.modifiers)
        layer.modifiers = remapLayerModifierReferences(layer.modifiers, { fields: fieldMap })!;
      if (layer.componentLink)
        remapCopiedComponentLink(
          sources[index]!,
          layer,
          composition,
          layerMap,
          fieldMap,
          { x: xShift, y: yShift },
          groupIds,
        );
    }
    copies.push({
      n,
      groupId,
      groups: Object.fromEntries(groupIds),
      layers: layerIds,
      fields: fieldIds,
    });
  }
  summary.duplicateGroups.push({ operationIndex, copies });
}

function recordOperation(summary: AuthoringChangeSummary, operation: AuthoringOperation): void {
  summary.operationTypes.push(operation.type);
  const compositionId = 'compositionId' in operation ? operation.compositionId : undefined;
  if (compositionId) summary.affectedCompositionIds.push(compositionId);
  if ('layerId' in operation && typeof operation.layerId === 'string')
    summary.affectedLayerIds.push(operation.layerId);
  if ('layerIds' in operation && Array.isArray(operation.layerIds)) {
    summary.affectedLayerIds.push(...operation.layerIds);
  }
  if ('frame' in operation && typeof operation.frame === 'number') {
    summary.affectedFrames.push(Math.round(operation.frame));
  }
  if ('keys' in operation) {
    const offsets =
      operation.type === 'stagger_property_track'
        ? operation.layerIds.map((_, index) => index * operation.frameOffset)
        : [0];
    for (const offset of offsets) {
      summary.affectedFrames.push(...operation.keys.map((key) => Math.round(key.frame + offset)));
    }
  }
}

function recordSemanticBlock(
  summary: AuthoringChangeSummary,
  operationIndex: number,
  block: MaterializedLowerThird | MaterializedBroadcastRecipe,
): void {
  const layerIds = [...new Set(Object.values(block.layers))];
  const fieldIds = [...new Set(Object.values(block.fields))];
  summary.affectedLayerIds.push(...layerIds);
  for (const id of layerIds) summary.generatedIds.push({ operationIndex, kind: 'layer', id });
  for (const id of fieldIds) summary.generatedIds.push({ operationIndex, kind: 'field', id });
  summary.generatedIds.push({ operationIndex, kind: 'canvas-group', id: block.groupId });
  summary.generatedIds.push({
    operationIndex,
    kind: 'timeline-group',
    id: block.timelineGroupId,
  });
  if (block.componentId) {
    summary.generatedIds.push({ operationIndex, kind: 'component', id: block.componentId });
  }
  if (block.componentId && block.instanceId) {
    summary.componentInstances.push({
      operationIndex,
      componentId: block.componentId,
      instanceId: block.instanceId,
      groupId: block.groupId,
      linked: true,
      layers: block.layers,
      fields: block.fields,
    });
  }
  summary.semanticBlocks.push({ operationIndex, ...block });
}

function assertObjectFieldPolicy(field: FieldDefinition): void {
  if (
    field.additionalProperties !== undefined &&
    (field.type !== 'object' || typeof field.additionalProperties !== 'boolean')
  ) {
    throw new Error(
      `Field "${field.key}": additionalProperties must be a boolean on an object field.`,
    );
  }
  field.properties.forEach(assertObjectFieldPolicy);
  if (field.items) assertObjectFieldPolicy(field.items);
}

function setNodosFieldExposure(
  composition: Composition,
  field: FieldDefinition,
  exposed: boolean,
): void {
  if (exposed && !fieldExposedToOgraf(field)) {
    throw new Error(`Expose "${field.key}" to OGraf before selecting it as a Nodos input.`);
  }
  const selection = new Set(
    composition.nodosInputFieldIds ??
      composition.dataFields.filter(fieldExposedToOgraf).map(({ id }) => id),
  );
  if (exposed) selection.add(field.id);
  else selection.delete(field.id);
  composition.nodosInputFieldIds = composition.dataFields
    .filter(({ id }) => selection.has(id))
    .map(({ id }) => id);
}

export function applyAuthoringOperations(
  source: Project,
  operations: AuthoringOperation[],
): { project: Project; summary: AuthoringChangeSummary } {
  if (operations.length === 0) throw new Error('At least one authoring operation is required.');
  const project = clone(source);
  reconcileProjectComponentInstances(project);
  const editedTextPaths = new Set<string>();
  const summary: AuthoringChangeSummary = {
    operationCount: operations.length,
    operationTypes: [],
    affectedCompositionIds: [],
    affectedLayerIds: [],
    affectedFrames: [],
    generatedIds: [],
    clearedBindings: [],
    warnings: [],
    duplicateGroups: [],
    componentInstances: [],
    semanticBlocks: [],
    stylePacks: [],
    repeaters: [],
  };

  operations.forEach((operation, operationIndex) => {
    const previousProject = clone(project);
    recordOperation(summary, operation);
    if (operation.type === 'add_review_comment') {
      const composition = compositionFor(project, operation.compositionId);
      if (operation.layerId && !composition.layers.some((layer) => layer.id === operation.layerId))
        throw new Error('Review comment layer not found.');
      if (
        !operation.text.trim() ||
        operation.text.length > 2000 ||
        !operation.author.trim() ||
        operation.author.length > 128 ||
        !Number.isInteger(operation.frame) ||
        operation.frame < 0 ||
        operation.frame > getTotalFrames(composition) ||
        !Number.isFinite(operation.x) ||
        !Number.isFinite(operation.y)
      )
        throw new Error('Review comment has invalid text, author, frame or position.');
      const review = (project.review ??= { comments: [], versions: [] });
      if (review.comments.length >= 1000)
        throw new Error('A project can contain at most 1000 review comments.');
      const id = operation.id ?? createId('comment');
      if (!id || id.length > 256)
        throw new Error('Review comment ID must contain 1 to 256 characters.');
      if (review.comments.some((comment) => comment.id === id))
        throw new Error('Review comment ID already exists.');
      review.comments.push({
        id,
        text: operation.text.trim(),
        author: operation.author.trim(),
        createdAt: operation.createdAt ?? new Date().toISOString(),
        resolved: false,
        compositionId: composition.id,
        layerId: operation.layerId ?? null,
        frame: operation.frame,
        x: operation.x,
        y: operation.y,
      });
      summary.affectedCompositionIds.push(composition.id);
      if (operation.layerId) summary.affectedLayerIds.push(operation.layerId);
      summary.generatedIds.push({ operationIndex, kind: 'review-comment', id });
      return;
    }
    if (operation.type === 'set_review_comment_resolved') {
      const comment = project.review?.comments.find((item) => item.id === operation.commentId);
      if (!comment) throw new Error('Review comment not found.');
      comment.resolved = operation.resolved;
      return;
    }
    if (operation.type === 'save_review_version') {
      if (!operation.name.trim() || operation.name.length > 128)
        throw new Error('Enter a version name (up to 128 characters).');
      const review = (project.review ??= { comments: [], versions: [] });
      const id = operation.id ?? createId('version');
      if (!id || id.length > 256)
        throw new Error('Review version ID must contain 1 to 256 characters.');
      if (review.versions.length >= 32)
        throw new Error('A project can contain at most 32 review versions.');
      if (review.versions.some((version) => version.id === id))
        throw new Error('Review version ID already exists.');
      const { review: _review, ...content } = project;
      const snapshot = clone(content);
      review.versions.push({
        id,
        name: operation.name.trim(),
        createdAt: operation.createdAt ?? new Date().toISOString(),
        snapshot,
      });
      summary.generatedIds.push({ operationIndex, kind: 'review-version', id });
      return;
    }
    if (operation.type === 'set_review_approval') {
      const review = (project.review ??= { comments: [], versions: [] });
      if (operation.author === null) delete review.approval;
      else {
        if (!operation.author.trim() || operation.author.length > 128)
          throw new Error('Enter an approver name (up to 128 characters).');
        review.approval = {
          author: operation.author.trim(),
          at: operation.at ?? new Date().toISOString(),
          fingerprint: reviewProjectFingerprint(project),
        };
      }
      return;
    }
    if (operation.type === 'set_project_metadata') {
      if (operation.outputLayer !== undefined)
        project.outputLayer = requireOutputLayer(operation.outputLayer);
      if (operation.thumbnailFrame !== undefined) project.thumbnailFrame = operation.thumbnailFrame;
      if (operation.id !== undefined) project.id = operation.id;
      if (operation.name !== undefined) project.name = operation.name;
      if (operation.description !== undefined) project.description = operation.description;
      if (operation.version !== undefined) project.version = operation.version;
      if (operation.author !== undefined) project.author = clone(operation.author);
      if (operation.authoringPrompt !== undefined)
        appendAuthoringPrompt(project, operation.authoringPrompt);
      if (operation.supportsRealTime !== undefined)
        project.supportsRealTime = operation.supportsRealTime;
      if (operation.supportsNonRealTime !== undefined)
        project.supportsNonRealTime = operation.supportsNonRealTime;
      reconcileProjectComponentInstances(project, previousProject);
      return;
    }

    const composition = compositionFor(project, operation.compositionId);
    summary.affectedCompositionIds.push(composition.id);
    switch (operation.type) {
      case 'set_test_rundowns': {
        const errors = testRundownErrors(composition, operation.rundowns);
        if (errors.length) throw new Error(errors.join('\n'));
        composition.testRundowns = clone(operation.rundowns);
        break;
      }
      case 'set_logic_functions': {
        const errors = validateLogicFunctionDefinitions(operation.functions, composition);
        if (errors.length) throw new Error(errors.join('\n'));
        if (operation.functions.length) {
          composition.functions = structuredClone(operation.functions);
          project.supportsRealTime = true;
          project.supportsNonRealTime = false;
        } else delete composition.functions;
        break;
      }
      case 'remove_renderer_plugin': {
        const referenceErrors = validateRendererPluginReference(operation.reference);
        if (referenceErrors.length) throw new Error(referenceErrors.join(' '));
        const key = rendererPluginKey(operation.reference);
        const catalog = composition.rendererPlugins ?? [];
        const snapshotIndex = catalog.findIndex(
          (snapshot) =>
            snapshot?.manifest &&
            rendererPluginKey({ ...snapshot.manifest, sha256: snapshot.sha256 }) === key,
        );
        if (snapshotIndex < 0) throw new Error(`Pinned renderer plugin not found: ${key}`);
        const consumers = [
          ...composition.layers,
          ...composition.components.flatMap((component) => component.layers),
        ].filter(
          (layer) =>
            layer.element.type === 'chart' &&
            layer.element.provider &&
            rendererPluginKey(layer.element.provider) === key,
        );
        if (consumers.length)
          throw new Error(
            `Pinned renderer plugin is still used by ${consumers.map((layer) => `"${layer.name}"`).join(', ')}. Select another provider or remove those chart layers first.`,
          );
        composition.rendererPlugins = catalog.filter((_, index) => index !== snapshotIndex);
        break;
      }
      case 'set_composition':
        bakeResponsiveResize(composition, {
          width: operation.width ?? composition.width,
          height: operation.height ?? composition.height,
        });
        if (operation.name !== undefined) composition.name = operation.name;
        if (operation.width !== undefined) composition.width = operation.width;
        if (operation.height !== undefined) composition.height = operation.height;
        if (operation.frameRate !== undefined) composition.frameRate = operation.frameRate;
        if (operation.updateTransitionFrames !== undefined)
          composition.updateTransitionFrames = Math.max(
            0,
            Math.round(operation.updateTransitionFrames),
          );
        if (operation.updateInterruption !== undefined)
          composition.updateInterruption = operation.updateInterruption;
        if (operation.backgroundColor !== undefined || operation.backgroundPaint !== undefined) {
          if (operation.backgroundColor !== undefined && operation.backgroundPaint !== undefined)
            throw new Error('Set backgroundColor or backgroundPaint in one operation.');
          if (operation.backgroundColor !== undefined)
            composition.backgroundColor = operation.backgroundColor;
          const paint = operation.backgroundPaint;
          if (paint == null) delete composition.backgroundPaint;
          else {
            composition.backgroundPaint = isMediaPaint(paint)
              ? authorPaint(project, paint, composition.backgroundPaint)
              : clone(paint);
          }
          delete composition.backgroundStyleId;
          composition.backgroundPaintOverridden = true;
        }
        if (operation.crop !== undefined) {
          if (operation.crop === null) delete composition.crop;
          else {
            const errors = cropRectErrors(operation.crop, composition, true);
            if (errors.length) throw new Error(errors.join(' '));
            const crop = normalizeCanvasCrop(operation.crop, composition.width, composition.height);
            if (crop) composition.crop = crop;
            else delete composition.crop;
          }
        } else if (composition.crop) {
          const crop = normalizeCanvasCrop(composition.crop, composition.width, composition.height);
          if (crop) composition.crop = crop;
          else delete composition.crop;
        }
        break;
      case 'set_composition_layout':
        Object.assign(composition.layout, operation.patch);
        break;
      case 'set_design_system_name': {
        const name = operation.name.trim();
        if (!name) throw new Error('Design-system name cannot be empty.');
        composition.designSystem.name = name;
        break;
      }
      case 'upsert_design_token': {
        const key = operation.key.trim();
        if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) {
          throw new Error(
            'Design-token key must start with a letter or underscore and contain only letters, numbers, dot, dash, or underscore.',
          );
        }
        const conflicting = composition.designSystem.tokens.find(
          (candidate) => candidate.key === key && candidate.id !== operation.tokenId,
        );
        if (conflicting) throw new Error(`Design-token key already exists: ${key}`);
        const value = normalizeDesignTokenValue(operation.tokenType, operation.value);
        const existing = operation.tokenId
          ? composition.designSystem.tokens.find((candidate) => candidate.id === operation.tokenId)
          : undefined;
        if (operation.tokenId && !existing) {
          throw new Error(`Design token not found: ${operation.tokenId}`);
        }
        if (existing) {
          existing.key = key;
          existing.name = operation.name?.trim() || key;
          existing.type = operation.tokenType;
          existing.value = value;
          existing.description = operation.description?.trim() ?? existing.description;
          summary.affectedLayerIds.push(...syncDesignToken(composition, existing.id));
        } else {
          if (
            operation.id &&
            composition.designSystem.tokens.some((candidate) => candidate.id === operation.id)
          ) {
            throw new Error(`Design-token ID already exists: ${operation.id}`);
          }
          const token = {
            id: operation.id ?? createId('design-token'),
            key,
            name: operation.name?.trim() || key,
            type: operation.tokenType,
            value,
            description: operation.description?.trim() ?? '',
          };
          composition.designSystem.tokens.push(token);
          summary.generatedIds.push({
            operationIndex,
            kind: 'design-token',
            id: token.id,
          });
        }
        break;
      }
      case 'remove_design_token': {
        const token = composition.designSystem.tokens.find(
          (candidate) => candidate.id === operation.tokenId,
        );
        if (!token) throw new Error(`Design token not found: ${operation.tokenId}`);
        const consumers = composition.layers.filter((layer) =>
          layer.designTokenBindings.some((binding) => binding.tokenId === token.id),
        );
        const defaultConsumers = composition.dataFields.filter(
          (field) => field.defaultTokenId === token.id,
        );
        if (
          (consumers.length > 0 ||
            defaultConsumers.length > 0 ||
            stylePackColorUsesToken(composition, token.id)) &&
          !operation.force
        ) {
          throw new Error(
            `Design token "${token.key}" is bound by ${consumers.length} layer(s); use force=true to remove the links while preserving materialized values.`,
          );
        }
        for (const layer of consumers) {
          layer.designTokenBindings = layer.designTokenBindings.filter(
            (binding) => binding.tokenId !== token.id,
          );
          summary.affectedLayerIds.push(layer.id);
        }
        for (const field of defaultConsumers) delete field.defaultTokenId;
        if (composition.designSystem.stylePackColors)
          composition.designSystem.stylePackColors =
            composition.designSystem.stylePackColors.filter(
              (link) => link.sourceTokenId !== token.id && link.targetTokenId !== token.id,
            );
        composition.designSystem.tokens = composition.designSystem.tokens.filter(
          (candidate) => candidate.id !== token.id,
        );
        break;
      }
      case 'bind_design_token': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        markTypographyOverrides(layer, [operation.targetProperty]);
        const token = operation.tokenId
          ? composition.designSystem.tokens.find((candidate) => candidate.id === operation.tokenId)
          : composition.designSystem.tokens.find(
              (candidate) => candidate.key === operation.tokenKey,
            );
        if (!token) {
          throw new Error(
            `Design token not found: ${operation.tokenId ?? operation.tokenKey ?? '(missing selector)'}`,
          );
        }
        applyDesignTokenBinding(
          layer,
          { tokenId: token.id, targetProperty: operation.targetProperty },
          token,
        );
        layer.designTokenBindings = [
          ...layer.designTokenBindings.filter(
            (binding) => binding.targetProperty !== operation.targetProperty,
          ),
          { tokenId: token.id, targetProperty: operation.targetProperty },
        ];
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'unbind_design_token': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        layer.designTokenBindings = layer.designTokenBindings.filter(
          (binding) => binding.targetProperty !== operation.targetProperty,
        );
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'add_lifecycle_step': {
        const endIndex = composition.keyframes.findIndex((keyframe) => keyframe.role === 'end');
        const insertionIndex = endIndex >= 0 ? endIndex : composition.keyframes.length;
        const previousKeyframe = composition.keyframes[insertionIndex - 1];
        const nextKeyframe = composition.keyframes[insertionIndex];
        const replacedTransition =
          previousKeyframe && nextKeyframe
            ? composition.transitions.find(
                (transition) =>
                  transition.fromKeyframeId === previousKeyframe.id &&
                  transition.toKeyframeId === nextKeyframe.id,
              )
            : undefined;
        const stepNumber =
          composition.keyframes.filter((keyframe) => keyframe.role === 'step').length + 1;
        const keyframe = createKeyframe({
          name: operation.name?.trim() || `Step ${stepNumber}`,
          role: 'step',
        });
        composition.keyframes.splice(insertionIndex, 0, keyframe);
        if (replacedTransition) {
          composition.transitions = composition.transitions.filter(
            (transition) => transition.id !== replacedTransition.id,
          );
        }
        if (previousKeyframe) {
          composition.transitions.push(
            createTransition(previousKeyframe.id, keyframe.id, {
              durationFrames: replacedTransition?.durationFrames ?? 12,
              easing: replacedTransition?.easing ?? 'ease-in-out',
            }),
          );
        }
        if (nextKeyframe) {
          composition.transitions.push(createTransition(keyframe.id, nextKeyframe.id));
        }
        summary.generatedIds.push({
          operationIndex,
          kind: 'lifecycle-keyframe',
          id: keyframe.id,
        });
        break;
      }
      case 'rename_lifecycle_keyframe': {
        const keyframe = composition.keyframes.find(
          (candidate) => candidate.id === operation.keyframeId,
        );
        if (!keyframe) throw new Error(`Lifecycle keyframe not found: ${operation.keyframeId}`);
        const name = operation.name.trim();
        if (!name) throw new Error('Lifecycle keyframe name cannot be empty.');
        keyframe.name = name;
        break;
      }
      case 'move_lifecycle_keyframe': {
        const plan = planLifecycleRetime(composition, operation.keyframeId, operation.frame);
        if (!plan) {
          throw new Error(`Lifecycle keyframe cannot be moved: ${operation.keyframeId}`);
        }
        for (const update of plan.transitionUpdates) {
          const transition = composition.transitions.find(
            (candidate) => candidate.id === update.transitionId,
          );
          if (transition) transition.durationFrames = update.durationFrames;
        }
        summary.affectedFrames.push(plan.currentFrame, plan.targetFrame);
        summary.warnings.push(
          ...plan.warnings.map((warning) => `Operation ${operationIndex}: ${warning}`),
        );
        break;
      }
      case 'retime_animation_phase': {
        const result = retimeAnimationPhase(composition, operation.phase, operation.targetFrames);
        summary.warnings.push(
          `${operation.phase.toUpperCase()} fit to ${operation.targetFrames} frames; ${result.retimedKeys} property keys retimed.`,
        );
        break;
      }
      case 'remove_lifecycle_step': {
        const index = composition.keyframes.findIndex(
          (candidate) => candidate.id === operation.keyframeId,
        );
        const keyframe = composition.keyframes[index];
        if (!keyframe) throw new Error(`Lifecycle keyframe not found: ${operation.keyframeId}`);
        if (keyframe.role !== 'step') throw new Error('Only pausable Step states can be removed.');
        const removedFrame = computeKeyframeFrames(composition)[index]?.frame ?? 0;
        const previous = composition.keyframes[index - 1];
        const next = composition.keyframes[index + 1];
        const inbound = composition.transitions.find(
          (transition) => transition.toKeyframeId === keyframe.id,
        );
        const outbound = composition.transitions.find(
          (transition) => transition.fromKeyframeId === keyframe.id,
        );
        composition.keyframes.splice(index, 1);
        composition.transitions = composition.transitions.filter(
          (transition) =>
            transition.fromKeyframeId !== keyframe.id && transition.toKeyframeId !== keyframe.id,
        );
        if (previous && next) {
          composition.transitions.push(
            createTransition(previous.id, next.id, {
              durationFrames: (inbound?.durationFrames ?? 0) + (outbound?.durationFrames ?? 0),
              easing: outbound?.easing ?? inbound?.easing ?? 'ease-in-out',
            }),
          );
        }
        const retainedKeys = composition.layers.reduce(
          (count, layer) =>
            count +
            Object.values(getResolvedLayerAnimationTracks(layer)).reduce(
              (layerCount, keys) =>
                layerCount + (keys ?? []).filter((key) => key.frame === removedFrame).length,
              0,
            ),
          0,
        );
        if (retainedKeys > 0) {
          summary.warnings.push(
            `Operation ${operationIndex}: removed Step at frame ${removedFrame}; ${retainedKeys} layer property ${retainedKeys === 1 ? 'key remains' : 'keys remain'} at that authored frame.`,
          );
        }
        summary.affectedFrames.push(removedFrame);
        pruneVisualRuleReferences(composition);
        break;
      }
      case 'add_canvas_guide': {
        if (!Number.isFinite(operation.position)) throw new Error('Guide position must be finite.');
        const id = createId('guide');
        composition.layout.guides.push({
          id,
          axis: operation.axis,
          position: Math.round(operation.position),
        });
        summary.generatedIds.push({ operationIndex, kind: 'guide', id });
        break;
      }
      case 'update_canvas_guide': {
        const guide = composition.layout.guides.find(
          (candidate) => candidate.id === operation.guideId,
        );
        if (!guide) throw new Error(`Canvas guide not found: ${operation.guideId}`);
        if (!Number.isFinite(operation.position)) throw new Error('Guide position must be finite.');
        guide.position = Math.round(operation.position);
        break;
      }
      case 'remove_canvas_guide':
        if (!composition.layout.guides.some((guide) => guide.id === operation.guideId)) {
          throw new Error(`Canvas guide not found: ${operation.guideId}`);
        }
        composition.layout.guides = composition.layout.guides.filter(
          (guide) => guide.id !== operation.guideId,
        );
        break;
      case 'create_timeline_group': {
        const members = [...new Set(operation.layerIds)];
        if (members.length < 2) throw new Error('A timeline group requires at least two layers.');
        for (const layerId of members) layerFor(composition, layerId);
        for (const group of composition.layout.timelineFolders) {
          group.layerIds = group.layerIds.filter((layerId) => !members.includes(layerId));
        }
        composition.layout.timelineFolders = composition.layout.timelineFolders.filter(
          (group) => group.layerIds.length > 0,
        );
        const index = composition.layout.timelineFolders.length;
        const colors = ['#7c6cff', '#31b7d4', '#f09a3e', '#4fc47a', '#d96bb3', '#d3b84a'];
        const id = operation.id ?? createId('timeline-group');
        composition.layout.timelineFolders.push({
          id,
          name: operation.name?.trim() || `Group ${index + 1}`,
          color: operation.color ?? colors[index % colors.length]!,
          layerIds: members,
        });
        summary.affectedLayerIds.push(...members);
        summary.generatedIds.push({ operationIndex, kind: 'timeline-group', id });
        break;
      }
      case 'rename_timeline_group': {
        const group = composition.layout.timelineFolders.find(
          (candidate) => candidate.id === operation.groupId,
        );
        if (!group) throw new Error(`Timeline group not found: ${operation.groupId}`);
        const name = operation.name.trim();
        if (!name) throw new Error('Timeline group name cannot be empty.');
        group.name = name;
        summary.affectedLayerIds.push(...group.layerIds);
        break;
      }
      case 'set_timeline_group_color': {
        const group = composition.layout.timelineFolders.find(
          (candidate) => candidate.id === operation.groupId,
        );
        if (!group) throw new Error(`Timeline group not found: ${operation.groupId}`);
        if (!/^#[0-9a-f]{6}$/i.test(operation.color)) {
          throw new Error('Timeline group color must be a #RRGGBB value.');
        }
        group.color = operation.color;
        summary.affectedLayerIds.push(...group.layerIds);
        break;
      }
      case 'ungroup_timeline_group': {
        const group = composition.layout.timelineFolders.find(
          (candidate) => candidate.id === operation.groupId,
        );
        if (!group) throw new Error(`Timeline group not found: ${operation.groupId}`);
        summary.affectedLayerIds.push(...group.layerIds);
        composition.layout.timelineFolders = composition.layout.timelineFolders.filter(
          (candidate) => candidate.id !== operation.groupId,
        );
        break;
      }
      case 'group_layers': {
        const members = [...new Set(operation.layerIds)];
        if (members.length < 2) throw new Error('group_layers requires at least two layer IDs.');
        for (const layerId of members) layerFor(composition, layerId);
        for (const collection of composition.runtimeCollections) {
          const overlaps = collection.prototypeLayerIds.some((layerId) =>
            members.includes(layerId),
          );
          if (
            overlaps &&
            !collection.prototypeLayerIds.every((layerId) => members.includes(layerId))
          ) {
            throw new Error(
              'Regroup the complete runtime collection prototype or remove the collection first.',
            );
          }
        }
        const id = createLayerGroup(composition, members, operation.name, operation.id);
        summary.generatedIds.push({ operationIndex, kind: 'canvas-group', id });
        summary.affectedLayerIds.push(...members);
        break;
      }
      case 'update_layer_group': {
        updateLayerGroup(composition, operation.groupId, operation.patch);
        summary.affectedLayerIds.push(
          ...layerGroupMembers(composition, operation.groupId).map((layer) => layer.id),
        );
        break;
      }
      case 'move_layer_items': {
        const moved = operation.items.flatMap((item) =>
          'groupId' in item
            ? layerGroupMembers(composition, item.groupId).map((layer) => layer.id)
            : [item.layerId],
        );
        moveLayerItems(composition, operation.items, operation.move, operation.target);
        summary.affectedLayerIds.push(...moved);
        break;
      }
      case 'ungroup_layers': {
        if (operation.groupId && operation.layerIds?.length) {
          throw new Error('ungroup_layers accepts groupId or layerIds, not both.');
        }
        const groupIds = new Set<string>();
        if (operation.groupId) groupIds.add(operation.groupId);
        for (const layerId of operation.layerIds ?? []) {
          const groupId = layerFor(composition, layerId).groupId;
          if (groupId) groupIds.add(groupId);
        }
        if (groupIds.size === 0) throw new Error('ungroup_layers matched no canvas groups.');
        if (
          composition.runtimeCollections.some((collection) =>
            collection.prototypeLayerIds.some((layerId) => {
              const layer = composition.layers.find((candidate) => candidate.id === layerId);
              return Boolean(layer?.groupId && groupIds.has(layer.groupId));
            }),
          )
        ) {
          throw new Error('Remove the runtime collection before ungrouping its prototype.');
        }
        for (const groupId of groupIds) {
          summary.affectedLayerIds.push(
            ...layerGroupMembers(composition, groupId).map((layer) => layer.id),
          );
          dissolveLayerGroup(composition, groupId);
        }
        break;
      }
      case 'save_component': {
        if (
          operation.id &&
          composition.components.some((candidate) => candidate.id === operation.id)
        ) {
          throw new Error(`Component id already exists: ${operation.id}`);
        }
        const definition = buildComponentDefinition(
          composition,
          operation.layerIds,
          operation.name,
          operation.id,
        );
        composition.components.push(definition);
        definition.scope = operation.scope ?? 'local';
        summary.generatedIds.push({ operationIndex, kind: 'component', id: definition.id });
        const instance = linkExistingComponentLayers(composition, definition, operation.layerIds);
        summary.affectedLayerIds.push(...instance.layers.map((layer) => layer.id));
        summary.generatedIds.push({ operationIndex, kind: 'canvas-group', id: instance.groupId });
        summary.componentInstances.push({
          operationIndex,
          componentId: definition.id,
          instanceId: instance.instanceId,
          groupId: instance.groupId,
          linked: true,
          layers: instance.layerIds,
          fields: instance.fieldIds,
        });
        break;
      }
      case 'instantiate_component': {
        const definition = composition.components.find(
          (candidate) => candidate.id === operation.componentId,
        );
        if (!definition) throw new Error(`Component not found: ${operation.componentId}`);
        const instance = instantiateComponentDefinition(
          composition,
          definition,
          {
            x: operation.offset?.x ?? 40,
            y: operation.offset?.y ?? 40,
          },
          operation.linked ?? true,
          operation.identity,
        );
        composition.dataFields.push(...instance.dataFields);
        composition.layers.push(...instance.layers);
        for (const layer of instance.layers) {
          summary.generatedIds.push({ operationIndex, kind: 'layer', id: layer.id });
          summary.affectedLayerIds.push(layer.id);
        }
        for (const field of instance.dataFields) {
          summary.generatedIds.push({ operationIndex, kind: 'field', id: field.id });
        }
        summary.componentInstances.push({
          operationIndex,
          componentId: definition.id,
          instanceId: instance.instanceId,
          groupId: instance.groupId,
          linked: operation.linked ?? true,
          layers: instance.layerIds,
          fields: instance.fieldIds,
        });
        break;
      }
      case 'update_component_from_layers': {
        updateComponentDefinitionFromLayers(composition, operation.componentId, operation.layerIds);
        summary.affectedLayerIds.push(...operation.layerIds);
        break;
      }
      case 'refresh_component_instances': {
        const definition = composition.components.find(
          (candidate) => candidate.id === operation.componentId,
        );
        if (!definition) throw new Error(`Component not found: ${operation.componentId}`);
        for (const refreshed of refreshComponentInstances(
          composition,
          definition,
          operation.instanceIds,
        )) {
          const { instance } = refreshed;
          for (const layer of instance.layers) {
            summary.generatedIds.push({ operationIndex, kind: 'layer', id: layer.id });
          }
          for (const field of instance.dataFields) {
            summary.generatedIds.push({ operationIndex, kind: 'field', id: field.id });
          }
          summary.affectedLayerIds.push(
            ...refreshed.removedLayerIds,
            ...instance.layers.map((layer) => layer.id),
          );
          summary.componentInstances.push({
            operationIndex,
            componentId: definition.id,
            instanceId: refreshed.instanceId,
            groupId: instance.groupId,
            linked: true,
            layers: instance.layerIds,
            fields: instance.fieldIds,
          });
        }
        break;
      }
      case 'rename_component': {
        const definition = composition.components.find(
          (candidate) => candidate.id === operation.componentId,
        );
        if (!definition) throw new Error(`Component not found: ${operation.componentId}`);
        const name = operation.name.trim();
        if (!name) throw new Error('Component name cannot be empty.');
        definition.name = name;
        break;
      }
      case 'update_component_layer': {
        const definition = composition.components.find(
          (candidate) => candidate.id === operation.componentId,
        );
        if (!definition) throw new Error(`Component not found: ${operation.componentId}`);
        const layer = definition.layers.find(
          (candidate) => candidate.id === operation.sourceLayerId,
        );
        if (!layer) throw new Error(`Component source layer not found: ${operation.sourceLayerId}`);
        const keys = Object.keys(operation.patch);
        if (!keys.length) throw new Error('A component layer patch cannot be empty.');
        for (const key of keys)
          if (!COMPONENT_LAYER_PATCH_KEYS.has(key))
            throw new Error(`Unsupported component layer patch: ${key}`);
        if (layer.isLocked && keys.some((key) => key !== 'isLocked')) assertUnlocked(layer);
        const { element, effects, animationTracks, ...remaining } = clone(operation.patch);
        Object.assign(layer, remaining);
        if (effects !== undefined) {
          if (!effects || typeof effects !== 'object' || Array.isArray(effects))
            throw new Error('Component effects must be an object.');
          const before = clone({ element: layer.element, effects: layer.effects });
          layer.effects = normalizeLayerEffects({ ...layer.effects, ...effects });
          const editedEffectProperties = Object.keys(effects).filter((key) => key !== 'stack');
          for (const binding of layer.bindings)
            if (
              binding.targetProperty.startsWith('effects.') &&
              effectParameterValue(before.effects, binding.targetProperty) !==
                effectParameterValue(layer.effects, binding.targetProperty)
            )
              editedEffectProperties.push(binding.targetProperty);
          syncDesignerBindingDefaults(
            { ...composition, layers: definition.layers, dataFields: definition.dataFields },
            layer,
            before,
            editedEffectProperties,
          );
        }
        if (animationTracks !== undefined) {
          if (
            !animationTracks ||
            typeof animationTracks !== 'object' ||
            Array.isArray(animationTracks)
          )
            throw new Error('Component animationTracks must be an object.');
          layer.animationTracks = {
            ...layer.animationTracks,
            ...clone(animationTracks as Layer['animationTracks']),
          };
        }
        if (element !== undefined) {
          if (!element || typeof element !== 'object' || Array.isArray(element))
            throw new Error('Component element must be an object.');
          applyComponentChildOperations(project, composition, definition, [
            {
              type: 'update_element',
              compositionId: composition.id,
              layerId: layer.id,
              patch: element as Record<string, unknown>,
            },
          ]);
        }
        refreshComponentDependencies(composition, definition);
        break;
      }
      case 'update_component_field': {
        const definition = composition.components.find(
          (candidate) => candidate.id === operation.componentId,
        );
        if (!definition) throw new Error(`Component not found: ${operation.componentId}`);
        if (!Object.keys(operation.patch).length)
          throw new Error('A component field patch cannot be empty.');
        if ('id' in operation.patch || 'generatedShaderParameter' in operation.patch)
          throw new Error('Component field identity and shader provenance cannot be patched.');
        const { type: fieldType, ...patch } = operation.patch;
        applyComponentChildOperations(project, composition, definition, [
          {
            type: 'update_data_field',
            compositionId: composition.id,
            fieldId: operation.fieldId,
            ...clone(patch),
            ...(fieldType !== undefined ? { fieldType } : {}),
          },
        ]);
        refreshComponentDependencies(composition, definition);
        break;
      }
      case 'reset_component_overrides': {
        if (
          operation.paths &&
          (operation.paths.length === 0 ||
            operation.paths.length > 1024 ||
            operation.paths.some(
              (path) =>
                path.length > 4096 ||
                !/^\/(?:[^~]|~[01])*$/.test(path) ||
                path === '/' ||
                path
                  .split('/')
                  .slice(1)
                  .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
                  .some((part) => ['__proto__', 'prototype', 'constructor'].includes(part)) ||
                /^\/(id|componentLink)(\/|$)/.test(path),
            ))
        )
          throw new Error(
            'Reset paths must be safe JSON Pointers to authored component properties.',
          );
        if (
          !operation.layerIds.length ||
          new Set(operation.layerIds).size !== operation.layerIds.length
        )
          throw new Error('Reset requires non-empty unique component layer IDs.');
        for (const id of operation.layerIds) {
          const layer = layerFor(composition, id);
          assertUnlocked(layer);
          if (!layer.componentLink)
            throw new Error(`Layer is not a linked component member: ${id}`);
        }
        summary.affectedLayerIds.push(
          ...resetComponentInstanceOverrides(composition, operation.layerIds, operation.paths),
        );
        break;
      }
      case 'make_component_unique': {
        const members = composition.layers.filter(
          (layer) => layer.componentLink?.instanceId === operation.instanceId,
        );
        if (!members.length)
          throw new Error(`Linked component instance not found: ${operation.instanceId}`);
        for (const layer of members) assertUnlocked(layer);
        const definition = makeComponentInstanceUnique(composition, operation.instanceId);
        if (operation.id !== undefined) {
          if (
            composition.components.some(
              (candidate) => candidate !== definition && candidate.id === operation.id,
            )
          )
            throw new Error(`Component id already exists: ${operation.id}`);
          definition.id = operation.id;
          for (const layer of members)
            if (layer.componentLink) layer.componentLink.componentId = definition.id;
        }
        if (operation.name !== undefined) {
          if (!operation.name.trim()) throw new Error('Component name cannot be empty.');
          definition.name = operation.name.trim();
        }
        summary.generatedIds.push({ operationIndex, kind: 'component', id: definition.id });
        summary.affectedLayerIds.push(...members.map((layer) => layer.id));
        break;
      }
      case 'remove_component': {
        const definition = composition.components.find(
          (candidate) => candidate.id === operation.componentId,
        );
        if (!definition) {
          throw new Error(`Component not found: ${operation.componentId}`);
        }
        if (definition.scope === 'set')
          throw new Error(
            'Remove a template-set component through Studio so usage in every template is checked.',
          );
        if (
          [
            ...composition.layers,
            ...composition.components.flatMap((component) => component.layers),
          ].some((layer) => layer.componentLink?.componentId === operation.componentId)
        )
          throw new Error(
            'Component is still used. Remove its instances or make them unique before deleting the asset.',
          );
        composition.components = composition.components.filter(
          (candidate) => candidate.id !== operation.componentId,
        );
        break;
      }
      case 'add_asset': {
        const compact = operation.data.replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) {
          throw new Error('Asset data must be a valid base64 payload without a data-URI prefix.');
        }
        const dataUri = `data:${operation.mimeType};base64,${compact}`;
        const duplicate = composition.assets.find(
          (candidate) => candidate.mimeType === operation.mimeType && candidate.dataUri === dataUri,
        );
        if (duplicate) {
          summary.generatedIds.push({ operationIndex, kind: 'asset', id: duplicate.id });
          summary.warnings.push(
            `Operation ${operationIndex}: reused identical asset "${duplicate.name}" (${duplicate.id}).`,
          );
          break;
        }
        const asset = createAsset({
          name: operation.name.trim(),
          kind: operation.mimeType.startsWith('font/')
            ? 'font'
            : operation.mimeType.startsWith('image/')
              ? 'image'
              : operation.mimeType.startsWith('video/')
                ? 'media'
                : operation.mimeType.startsWith('audio/')
                  ? 'audio'
                  : 'source',
          mimeType: operation.mimeType,
          dataUri,
          originalFileName: operation.name.trim(),
          byteSize:
            Math.floor((compact.length * 3) / 4) -
            (compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0),
          ...(operation.fontFamily ? { fontFamily: operation.fontFamily.trim() } : {}),
          ...(operation.fontWeight ? { fontWeight: operation.fontWeight.trim() } : {}),
          ...(operation.fontStyle ? { fontStyle: operation.fontStyle } : {}),
          ...(operation.packagePath ? { packagePath: operation.packagePath.trim() } : {}),
          ...(operation.licenseName ? { licenseName: operation.licenseName } : {}),
          ...(operation.licenseUrl ? { licenseUrl: operation.licenseUrl } : {}),
          ...(operation.licenseText ? { licenseText: operation.licenseText } : {}),
        });
        composition.assets.push(asset);
        summary.generatedIds.push({ operationIndex, kind: 'asset', id: asset.id });
        break;
      }
      case 'update_asset': {
        const asset = composition.assets.find((candidate) => candidate.id === operation.assetId);
        if (!asset) throw new Error(`Asset not found: ${operation.assetId}`);
        if (operation.name !== undefined) asset.name = operation.name.trim();
        if (operation.fontFamily !== undefined) asset.fontFamily = operation.fontFamily.trim();
        if (operation.fontWeight !== undefined) asset.fontWeight = operation.fontWeight.trim();
        if (operation.fontStyle !== undefined) asset.fontStyle = operation.fontStyle;
        if (operation.packagePath !== undefined) {
          const packagePath = operation.packagePath?.trim();
          if (packagePath) asset.packagePath = packagePath;
          else delete asset.packagePath;
        }
        if (operation.licenseName !== undefined) asset.licenseName = operation.licenseName;
        if (operation.licenseUrl !== undefined) asset.licenseUrl = operation.licenseUrl;
        if (operation.licenseText !== undefined) asset.licenseText = operation.licenseText;
        break;
      }
      case 'remove_asset': {
        const asset = composition.assets.find((candidate) => candidate.id === operation.assetId);
        if (!asset) throw new Error(`Asset not found: ${operation.assetId}`);
        const componentConsumers = findAssetConsumers(composition, asset).componentIds ?? [];
        if (componentConsumers.length)
          throw new Error(
            `Asset is used by component definition(s): ${componentConsumers.join(', ')}. Remove those dependencies first; force cannot orphan component resources.`,
          );
        const reference = `asset:${asset.id}`;
        const layerConsumers = composition.layers.filter((layer) => {
          if (layer.element.type === 'image') return layer.element.src === reference;
          if (layer.element.type === 'audio') return layer.element.src === reference;
          if (layer.element.type === 'image-sequence') {
            if (layer.element.frames.includes(reference)) return true;
          }
          const fill = 'fill' in layer.element ? layer.element.fill : undefined;
          return (
            isMediaPaint(fill) &&
            (fill.source.kind === 'clip'
              ? fill.source.src === reference
              : fill.source.fallback === reference)
          );
        });
        const fieldConsumers = composition.dataFields.filter(
          (field) =>
            (field.type === 'image-url' || field.type === 'file-path') &&
            field.defaultValue === reference,
        );
        if ((layerConsumers.length > 0 || fieldConsumers.length > 0) && !operation.force) {
          throw new Error(
            `Cannot remove asset "${asset.name}" while referenced by ${layerConsumers.length} layer(s) and ${fieldConsumers.length} data field(s). Pass force=true to clear those references atomically.`,
          );
        }
        if (operation.force) {
          for (const layer of layerConsumers) {
            if (layer.element.type === 'image') layer.element.src = null;
            else if (layer.element.type === 'audio') layer.element.src = null;
            else if (layer.element.type === 'image-sequence') {
              layer.element.frames = layer.element.frames.filter((frame) => frame !== reference);
            }
            const paintElement = 'fill' in layer.element ? layer.element : null;
            const mutablePaintElement = paintElement as { fill?: Paint } | null;
            const fill = paintElement?.fill;
            if (isMediaPaint(fill)) {
              if (fill.source.kind === 'live' && fill.source.fallback === reference) {
                delete fill.source.fallback;
              } else if (fill.source.kind === 'clip' && fill.source.src === reference) {
                if (
                  layer.element.type === 'image' ||
                  layer.element.type === 'image-sequence' ||
                  layer.element.type === 'lottie'
                )
                  delete layer.element.fill;
                else if (layer.element.type === 'text') {
                  layer.element.color = '#3b3f4a';
                  delete layer.element.fill;
                } else mutablePaintElement!.fill = '#3b3f4a';
              }
            }
            summary.affectedLayerIds.push(layer.id);
          }
          for (const field of fieldConsumers) field.defaultValue = '';
        }
        if (
          asset.kind === 'font' &&
          composition.layers.some(
            (layer) =>
              layer.element.type === 'text' && layer.element.fontFamily === asset.fontFamily,
          )
        ) {
          summary.warnings.push(
            `Operation ${operationIndex}: removed font asset "${asset.name}" while text layers still request family "${asset.fontFamily}"; those layers will use renderer fallback fonts.`,
          );
        }
        composition.assets = composition.assets.filter((candidate) => candidate.id !== asset.id);
        break;
      }
      case 'add_media_cue': {
        const cue = createMediaCue(operation.cue);
        cue.sources = authoredCueSources(cue.sources);
        if (composition.mediaCues.some((candidate) => candidate.id === cue.id)) {
          throw new Error(`Media cue id already exists: ${cue.id}`);
        }
        composition.mediaCues.push(cue);
        project.supportsRealTime = true;
        project.supportsNonRealTime = false;
        summary.generatedIds.push({ operationIndex, kind: 'media-cue', id: cue.id });
        break;
      }
      case 'update_media_cue': {
        const cue = composition.mediaCues.find((candidate) => candidate.id === operation.cueId);
        if (!cue) throw new Error(`Media cue not found: ${operation.cueId}`);
        const patch = structuredClone(operation.patch);
        if (patch.sources) patch.sources = authoredCueSources(patch.sources, cue.sources);
        Object.assign(cue, patch);
        if (!cue.sources.some((source) => source.id === cue.activeSourceId)) {
          cue.activeSourceId = cue.sources[0]?.id ?? null;
        }
        project.supportsRealTime = true;
        project.supportsNonRealTime = false;
        break;
      }
      case 'remove_media_cue': {
        assertLogicFunctionReferenceRemovable(composition, 'cue', operation.cueId);
        if (!composition.mediaCues.some((cue) => cue.id === operation.cueId)) {
          throw new Error(`Media cue not found: ${operation.cueId}`);
        }
        composition.mediaCues = composition.mediaCues.filter((cue) => cue.id !== operation.cueId);
        pruneVisualRuleReferences(composition);
        break;
      }
      case 'add_layer': {
        const id = addLayer(project, composition, operation);
        summary.affectedLayerIds.push(id);
        summary.generatedIds.push({ operationIndex, kind: 'layer', id });
        warnForDegenerateShrinkToFit(
          summary,
          layerFor(composition, id),
          computeKeyframeFrames(composition).map((item) => item.frame),
          operationIndex,
        );
        break;
      }
      case 'set_tiling_pattern': {
        const pattern = setTilingPattern(
          composition,
          operation.patch,
          operation.patternId,
          operation.id,
        );
        summary.generatedIds.push({ operationIndex, kind: 'pattern', id: pattern.id });
        if (!operation.patternId && operation.createLayer !== false) {
          const id = addTilingPatternLayer(composition, pattern.id);
          summary.generatedIds.push({ operationIndex, kind: 'layer', id });
          summary.affectedLayerIds.push(id);
        }
        summary.affectedLayerIds.push(
          ...composition.layers
            .filter(
              (layer) =>
                (layer.element.type === 'pattern' && layer.element.patternId === pattern.id) ||
                layer.lighting?.patternId === pattern.id,
            )
            .map((layer) => layer.id),
        );
        break;
      }
      case 'remove_tiling_pattern':
        removeTilingPattern(composition, operation.patternId);
        break;
      case 'set_layer_lighting':
        setLayerLighting(composition, operation.layerId, operation.link);
        summary.affectedLayerIds.push(operation.layerId);
        break;
      case 'set_layer_semantics': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        if (operation.patch.role !== undefined) layer.semantics.role = operation.patch.role;
        if (operation.patch.description !== undefined)
          layer.semantics.description = operation.patch.description.trim();
        if (operation.patch.tags !== undefined) {
          layer.semantics.tags = [
            ...new Set(operation.patch.tags.map((tag) => tag.trim()).filter(Boolean)),
          ];
        }
        break;
      }
      case 'apply_style_pack': {
        const applied = applyStylePack(composition, operation.stylePack, {
          refreshTokens: true,
          ...(operation.bindLayers === false ? { bindLayerIds: [] } : {}),
          ...(operation.tokenIds ? { tokenIds: operation.tokenIds } : {}),
        });
        for (const id of applied.createdTokenIds) {
          summary.generatedIds.push({ operationIndex, kind: 'design-token', id });
        }
        summary.affectedLayerIds.push(...applied.affectedLayerIds);
        summary.stylePacks.push({
          operationIndex,
          packId: applied.packId,
          name: applied.name,
          tokenIds: applied.tokenIds,
          affectedLayerIds: applied.affectedLayerIds,
        });
        break;
      }
      case 'remove_style_pack': {
        const removed = removeStylePack(composition);
        if (removed) summary.affectedLayerIds.push(...removed.affectedLayerIds);
        if (removed && !removed.restored)
          summary.warnings.push(
            'This older pack has no pre-pack style snapshot. Its tokens were detached; recover original styling from Undo or an earlier source.',
          );
        break;
      }
      case 'create_lower_third': {
        const block = withStableGeneratedIds(operation.identitySeed, () =>
          materializeLowerThird(composition, operation),
        );
        recordSemanticBlock(summary, operationIndex, block);
        break;
      }
      case 'create_bug':
        recordSemanticBlock(
          summary,
          operationIndex,
          withStableGeneratedIds(operation.identitySeed, () =>
            materializeBug(composition, operation),
          ),
        );
        break;
      case 'create_ticker':
        recordSemanticBlock(
          summary,
          operationIndex,
          withStableGeneratedIds(operation.identitySeed, () =>
            materializeTicker(composition, operation),
          ),
        );
        break;
      case 'create_scoreboard':
        recordSemanticBlock(
          summary,
          operationIndex,
          withStableGeneratedIds(operation.identitySeed, () =>
            materializeScoreboard(composition, operation),
          ),
        );
        break;
      case 'create_clock':
        recordSemanticBlock(
          summary,
          operationIndex,
          withStableGeneratedIds(operation.identitySeed, () =>
            materializeClock(composition, operation),
          ),
        );
        break;
      case 'create_countdown':
        recordSemanticBlock(
          summary,
          operationIndex,
          withStableGeneratedIds(operation.identitySeed, () =>
            materializeCountdown(composition, operation),
          ),
        );
        break;
      case 'create_repeater': {
        const repeater = withStableGeneratedIds(operation.identitySeed, () =>
          materializeRepeater(composition, operation),
        );
        for (const item of repeater.items) {
          summary.generatedIds.push({
            operationIndex,
            kind: 'canvas-group',
            id: item.groupId,
          });
          if (item.index === 0) continue;
          for (const id of Object.values(item.layers)) {
            summary.generatedIds.push({ operationIndex, kind: 'layer', id });
            summary.affectedLayerIds.push(id);
          }
          for (const id of Object.values(item.fields)) {
            summary.generatedIds.push({ operationIndex, kind: 'field', id });
          }
        }
        summary.repeaters.push({ operationIndex, ...repeater });
        break;
      }
      case 'duplicate_group':
        duplicateGroup(composition, operation, operationIndex, summary);
        break;
      case 'remove_layer':
        assertMaskSourcesRemovable(composition, new Set([operation.layerId]));
        assertModifierSourcesRemovable(composition, new Set([operation.layerId]));
        if (
          composition.runtimeCollections.some((collection) =>
            collection.prototypeLayerIds.includes(operation.layerId),
          )
        ) {
          throw new Error(
            'Remove the runtime collection before deleting one of its prototype layers.',
          );
        }
        assertUnlocked(layerFor(composition, operation.layerId));
        rehomeVisualRuleGroupOwners(composition.layers, new Set([operation.layerId]));
        composition.layers = composition.layers.filter((layer) => layer.id !== operation.layerId);
        pruneLayerGroups(composition);
        for (const layer of composition.layers) {
          if (layer.parentId === operation.layerId) layer.parentId = null;
        }
        pruneVisualRuleReferences(composition);
        break;
      case 'rename_layer':
        layerFor(composition, operation.layerId).name = operation.name;
        break;
      case 'set_layer_flags': {
        const layer = layerFor(composition, operation.layerId);
        if (operation.isVisible !== undefined) layer.isVisible = operation.isVisible;
        if (operation.isGuide !== undefined) layer.isGuide = operation.isGuide;
        if (operation.isMaskOnly !== undefined) layer.isMaskOnly = operation.isMaskOnly;
        if (operation.blendMode !== undefined) layer.blendMode = operation.blendMode;
        if (operation.isGuide === true) pruneVisualRuleReferences(composition);
        break;
      }
      case 'set_layer_layout': {
        const layer = layerFor(composition, operation.layerId);
        if (operation.parentId === layer.id) throw new Error('A layer cannot parent itself.');
        if (
          operation.parentId &&
          !composition.layers.some((candidate) => candidate.id === operation.parentId)
        ) {
          throw new Error(`Transform parent not found: ${operation.parentId}`);
        }
        if (
          operation.parentId &&
          descendantsFor(composition, layer.id).some(
            (candidate) => candidate.id === operation.parentId,
          )
        ) {
          throw new Error('Transform parent would create a cycle.');
        }
        if (operation.isLocked !== undefined) layer.isLocked = operation.isLocked;
        if (operation.clipChildren !== undefined) layer.clipChildren = operation.clipChildren;
        if (operation.groupId !== undefined)
          applyModifierSafeGroupChanges(
            composition.layers,
            new Map([[layer.id, operation.groupId]]),
          );
        if (operation.parentId !== undefined) layer.parentId = operation.parentId;
        if (operation.transformChildren !== undefined) {
          if (operation.transformChildren) {
            if (layer.isGuide) throw new Error('A guide cannot transform exported children.');
            layer.childTransformReference = childTransformReference(
              layer,
              frameInComposition(composition, operation.referenceFrame ?? 0),
            );
          } else delete layer.childTransformReference;
        }
        if (operation.constraints) Object.assign(layer.constraints, operation.constraints);
        if (operation.textPath !== undefined) {
          assertUnlocked(layer);
          editedTextPaths.add(`${composition.id}\0${layer.id}`);
          const value = operation.textPath;
          if (
            value !== null &&
            (typeof value !== 'object' ||
              Array.isArray(value) ||
              Object.keys(value).some(
                (key) => !['sourceLayerId', 'startOffset', 'alignment'].includes(key),
              ))
          )
            throw new Error('Text path requires sourceLayerId, startOffset and alignment.');
          layer.textPath = value ? structuredClone(value) : null;
        }
        if (operation.motionBlur !== undefined) {
          const value = operation.motionBlur;
          if (value === null) delete layer.motionBlur;
          else if (
            typeof value !== 'object' ||
            Array.isArray(value) ||
            typeof value.enabled !== 'boolean' ||
            !Number.isFinite(value.shutterAngle) ||
            value.shutterAngle < 0 ||
            value.shutterAngle > 360 ||
            Object.keys(value).some((key) => key !== 'enabled' && key !== 'shutterAngle')
          )
            throw new Error('Motion blur requires enabled and a shutterAngle from 0 to 360.');
          else layer.motionBlur = { enabled: value.enabled, shutterAngle: value.shutterAngle };
        }
        if (operation.autoLayout) {
          layer.autoLayout = normalizeLayerAutoLayout({
            ...layer.autoLayout,
            ...operation.autoLayout,
          });
        }
        if (operation.updateTransition) {
          layer.updateTransition = {
            ...(layer.updateTransition ?? { style: 'inherit', durationFrames: 0, distance: 24 }),
            ...operation.updateTransition,
          };
          layer.updateTransition.durationFrames = Math.max(
            0,
            Math.round(layer.updateTransition.durationFrames),
          );
          layer.updateTransition.distance = Math.max(0, layer.updateTransition.distance);
        }
        if (operation.motionPath !== undefined) {
          if (operation.motionPath) {
            const source = composition.layers.find(
              (candidate) => candidate.id === operation.motionPath!.sourceLayerId,
            );
            if (!source || source.element.type !== 'path')
              throw new Error('Motion-path source must be an editable path layer.');
            if (source.id === layer.id) throw new Error('A layer cannot follow itself.');
          }
          layer.motionPath = operation.motionPath ? structuredClone(operation.motionPath) : null;
        }
        break;
      }
      case 'set_layer_motion': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const windows = layerMotionWindows(composition);
        if (!windows) throw new Error('Animate In/Out needs a Start, Step, and End keyframe.');
        const available = operation.side === 'in' ? windows.inFrames : windows.outFrames;
        if (available < 1) throw new Error(`Animate ${operation.side} has no available frames.`);
        if (operation.spec) {
          if (operation.spec.durationFrames > available)
            throw new Error(`Animate ${operation.side} duration exceeds ${available} frames.`);
          if (!layerMotionStyleAvailable(layer, operation.spec.style))
            throw new Error(
              operation.spec.style === 'grow'
                ? 'Grow motion would reflow text; use wipe or scale.'
                : 'Focus motion needs the layer’s built-in blur effect.',
            );
          const directions = layerMotionDirections(operation.spec.style);
          if (operation.spec.direction && !directions.includes(operation.spec.direction))
            throw new Error(
              `${operation.spec.style} motion directions: ${directions.join(', ') || 'none'}.`,
            );
          if ((operation.spec.offsetFrames ?? 0) < 0)
            throw new Error('Animate offsetFrames must be 0 or more.');
          if (operation.spec.durationFrames + (operation.spec.offsetFrames ?? 0) > available)
            throw new Error(
              `Animate ${operation.side} duration plus offset exceeds ${available} frames.`,
            );
        }
        applyLayerMotion(composition, layer, operation.side, operation.spec);
        break;
      }
      case 'apply_animation_preset': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const errors = validateRendererPluginReference(operation.reference);
        if (errors.length) throw new Error(errors.join(' '));
        const key = rendererPluginKey(operation.reference);
        const snapshot = (composition.animationPresetPlugins ?? []).find(
          (candidate) =>
            rendererPluginKey({ ...candidate.manifest, sha256: candidate.sha256 }) === key,
        );
        if (!snapshot)
          throw new Error(
            'The exact animation preset pack is not present in this composition. Install and apply it through Configuration and Animate In/Out first.',
          );
        if (operation.target === 'chart-marks') {
          if (operation.offsetFrames !== undefined)
            throw new Error(
              'Chart mark presets use delayFrames and staggerFrames, not finish offset.',
            );
          applyChartMarkAnimationPreset(
            composition,
            layer,
            snapshot,
            operation.presetId,
            operation.side,
            {
              durationFrames: operation.durationFrames,
              delayFrames: operation.delayFrames ?? 0,
              staggerFrames: operation.staggerFrames ?? 0,
              ...(operation.parameters === undefined ? {} : { parameters: operation.parameters }),
            },
          );
          if (layer.element.type === 'chart') {
            const provider = composition.rendererPlugins?.find(
              (entry) =>
                layer.element.type === 'chart' &&
                layer.element.provider &&
                rendererPluginKey({ ...entry.manifest, sha256: entry.sha256 }) ===
                  rendererPluginKey(layer.element.provider),
            );
            if (!provider)
              throw new Error('Chart mark animation requires a pinned compatible renderer.');
            const errors = chartRendererFeatureErrors(layer.element, provider.manifest);
            if (errors.length) throw new Error(errors.join(' '));
          }
          break;
        }
        if (operation.delayFrames !== undefined || operation.staggerFrames !== undefined)
          throw new Error('Mark delay/stagger require target chart-marks.');
        applyAnimationPreset(composition, layer, snapshot, operation.presetId, operation.side, {
          durationFrames: operation.durationFrames,
          ...(operation.offsetFrames === undefined ? {} : { offsetFrames: operation.offsetFrames }),
          ...(operation.parameters === undefined ? {} : { parameters: operation.parameters }),
        });
        break;
      }
      case 'remove_animation_preset_plugin': {
        const errors = validateRendererPluginReference(operation.reference);
        if (errors.length) throw new Error(errors.join(' '));
        const key = rendererPluginKey(operation.reference);
        const catalog = composition.animationPresetPlugins ?? [];
        if (
          !catalog.some(
            (snapshot) =>
              rendererPluginKey({ ...snapshot.manifest, sha256: snapshot.sha256 }) === key,
          )
        )
          throw new Error('Animation preset snapshot not found for this exact reference.');
        const users = [
          ...composition.layers,
          ...composition.components.flatMap((component) => component.layers),
        ].filter((layer) =>
          [
            ...Object.values(layer.animationPresets ?? {}),
            ...Object.values(
              layer.element.type === 'chart' ? (layer.element.markAnimations ?? {}) : {},
            ),
          ].some((application) => application && rendererPluginKey(application.reference) === key),
        );
        if (users.length)
          throw new Error(
            `Animation preset pack is still referenced by: ${users.map((layer) => layer.name).join(', ')}.`,
          );
        const remaining = catalog.filter(
          (snapshot) =>
            rendererPluginKey({ ...snapshot.manifest, sha256: snapshot.sha256 }) !== key,
        );
        if (remaining.length) composition.animationPresetPlugins = remaining;
        else delete composition.animationPresetPlugins;
        break;
      }
      case 'set_layer_visual_rules': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        for (const rule of operation.rules) {
          if (isVisualRuleKeyboardTrigger(rule.trigger) || rule.keyboard !== undefined) {
            const errors = visualRuleKeyboardErrors(rule.keyboard);
            if (errors.length) throw new Error(errors.join(' '));
          }
        }
        const rules = operation.rules.map(normalizeLayerVisualRule);
        const fieldIds = new Set(composition.dataFields.map((field) => field.id));
        const actionIds = new Set(composition.customActions.map((action) => action.actionId));
        // Built-in clock/timer commands are custom actions too, as they are in exported packages.
        for (const candidate of composition.layers) {
          if (candidate.isGuide || candidate.element.type !== 'text' || !candidate.element.clock)
            continue;
          for (const command of ['start', 'pause', 'reset', 'restart'] as const)
            actionIds.add(clockTimerActionId(candidate.id, command));
        }
        const layerIds = new Set(composition.layers.map((candidate) => candidate.id));
        for (const rule of rules) {
          const trigger = rule.trigger ?? 'data';
          if (trigger === 'timer-alarm') {
            const errors = validateTimerAlarmTrigger(rule.timerAlarm, composition.layers);
            if (errors.length) throw new Error(errors.join(' '));
          }
          if (rule.hostGroupId && layer.groupId !== rule.hostGroupId)
            throw new Error(
              `Visual rule owner group does not contain this layer: ${rule.hostGroupId}`,
            );
          if (
            trigger === 'data' &&
            !fieldIds.has(rule.fieldId) &&
            !isVisualRuleMouseFieldId(rule.fieldId)
          )
            throw new Error(`Visual rule field not found: ${rule.fieldId}`);
          for (const fieldId of visualRuleFieldIds(rule)) {
            if (!fieldIds.has(fieldId)) throw new Error(`Visual rule field not found: ${fieldId}`);
          }
          if (trigger === 'custom-action' && (!rule.eventId || !actionIds.has(rule.eventId)))
            throw new Error(`Visual rule trigger custom action not found: ${rule.eventId ?? ''}`);
          if (
            trigger === 'step' &&
            rule.eventId &&
            !composition.keyframes.some((key) => key.id === rule.eventId && key.role === 'step')
          )
            throw new Error(`Visual rule trigger step not found: ${rule.eventId}`);
          for (const action of rule.actions) {
            if (action.type === 'property') {
              const error = layerRulePropertyValueError(action.targetProperty, action.value);
              if (error) throw new Error(error);
            }
            if (action.type === 'playout') {
              const errors = visualRulePlayoutActionErrors(action);
              if (errors.length) throw new Error(errors.join(' '));
            }
            if (
              (action.type === 'visibility' ||
                action.type === 'toggle-visibility' ||
                action.type === 'property') &&
              action.targetLayerId &&
              !layerIds.has(action.targetLayerId)
            )
              throw new Error(`Visual rule target layer not found: ${action.targetLayerId}`);
            if (
              (action.type === 'visibility' ||
                action.type === 'toggle-visibility' ||
                action.type === 'property') &&
              action.targetGroupId &&
              !composition.layers.some((candidate) => candidate.groupId === action.targetGroupId)
            )
              throw new Error(`Visual rule target group not found: ${action.targetGroupId}`);
            if (action.type === 'property' && action.imageLookup) {
              if (typeof action.value !== 'string')
                throw new Error('Match by name requires a string image source.');
              // Explicit action targets override the rule owner. As in the Rules panel,
              // a group's first member determines the available properties.
              const groupId = action.targetGroupId || (!action.targetLayerId && rule.hostGroupId);
              const target = groupId
                ? composition.layers.find((member) => member.groupId === groupId)!
                : action.targetLayerId
                  ? layerFor(composition, action.targetLayerId)
                  : layer;
              assertImageLookupTarget(target, action.targetProperty);
            }
            if (
              (action.type === 'custom-action' || action.type === 'shader-animation') &&
              !actionIds.has(action.actionId)
            ) {
              throw new Error(`Visual rule custom action not found: ${action.actionId}`);
            }
            if (
              (action.type === 'play-sound' || action.type === 'take-media') &&
              !composition.mediaCues.some((cue) => cue.id === action.cueId)
            ) {
              throw new Error(`Visual rule media cue not found: ${action.cueId}`);
            }
          }
        }
        layer.visualRules = structuredClone(rules);
        break;
      }
      case 'set_layer_crop': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        if (layer.element.type === 'audio') throw new Error('Audio layers have no visual crop.');
        if (operation.crop === null) {
          delete layer.crop;
          break;
        }
        const rect = operation.crop;
        if (operation.coordinateSpace !== 'composition') {
          const errors = sourceCropErrors(rect);
          if (errors.length) throw new Error(errors.join(' '));
          const normalized = normalizeSourceCrop(rect);
          if (normalized) layer.crop = { points: cropRectPoints(normalized) };
          else delete layer.crop;
        } else {
          if (
            ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
            rect.width <= 0 ||
            rect.height <= 0
          )
            throw new Error(
              'Composition-space crop must be a finite non-empty rectangle in pixels.',
            );
          const at = operation.frame ?? 0;
          const pose = getLayerTransformAtFrame(layer, at);
          const [a, b, c, d, e, f] = transformMatrix(pose);
          const scale = Math.max(0.000001, getLayerPropertyValueAtFrame(layer, 'scale', at));
          const ox = pose.width * pose.transformOriginX,
            oy = pose.height * pose.transformOriginY;
          const determinant = a * d - b * c;
          layer.crop = {
            points: cropRectPoints(rect).map((point) => {
              const x = point.x - e,
                y = point.y - f;
              return {
                x: (ox + ((d * x - c * y) / determinant - ox) / scale) / pose.width,
                y: (oy + ((-b * x + a * y) / determinant - oy) / scale) / pose.height,
              };
            }),
          };
        }
        break;
      }
      case 'set_layer_mask': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        if (operation.sourceLayerId === null) {
          layer.mask = null;
          break;
        }
        const source = layerFor(composition, operation.sourceLayerId);
        layer.mask = {
          sourceLayerId: source.id,
          mode: operation.mode ?? 'alpha',
          inverted: operation.inverted ?? false,
        };
        const errors = layerMaskErrors(composition);
        if (errors.length) throw new Error(errors.join(' '));
        if (operation.hideSource !== false) {
          assertUnlocked(source);
          source.isMaskOnly = true;
        }
        summary.affectedLayerIds.push(source.id);
        break;
      }
      case 'edit_path': {
        const layer = layerFor(composition, operation.layerId);
        applyPathEdit(layer, operation.edit, operation.frame ?? 0);
        break;
      }
      case 'update_element': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        if (
          layer.element.type === 'chart' &&
          layer.element.provider != null &&
          'provider' in operation.patch &&
          operation.patch.provider == null
        )
          throw new Error(
            'A configured chart must retain an explicit pinned renderer provider. Select a replacement plugin instead of clearing its provider.',
          );
        const before = clone({ element: layer.element, effects: layer.effects });
        const legacyShaderPatch =
          operation.patch.type === 'shader' &&
          layer.element.type === 'rectangle' &&
          !!getElementShaderPaint(layer.element);
        if (
          'type' in operation.patch &&
          operation.patch.type !== layer.element.type &&
          !legacyShaderPatch
        ) {
          throw new Error('An element patch cannot change the layer element type.');
        }
        const previousStrokeWidth = supportsAnimatedStroke(layer.element)
          ? layer.element.strokeWidth
          : null;
        if (supportsAnimatedStroke(layer.element) && operation.patch.strokeWidth !== undefined) {
          assertPropertyApplicable(layer, 'strokeWidth', Number(operation.patch.strokeWidth));
        }
        const elementPatch = { ...operation.patch };
        normalizeElementTextDirectionPatch(layer, elementPatch);
        assertImageSequenceStartFrame(layer, elementPatch);
        if (layer.element.type === 'chart' && elementPatch.animation != null) {
          const errors = chartAnimationErrors(elementPatch.animation);
          if (errors.length) throw new Error(errors.join('\n'));
        }
        if (legacyShaderPatch) delete elementPatch.type;
        const previousShader = getElementShaderPaint(layer.element);
        const previousStrokeShader = getElementShaderPaint(layer.element, 'stroke');
        // Older clients patched shader-layer fields directly; retain that route on migrated fills.
        if (
          layer.element.type === 'rectangle' &&
          previousShader &&
          ['fragmentSource', 'parameters', 'resolutionScale', 'speed', 'inputImage'].some(
            (key) => key in elementPatch,
          )
        ) {
          const legacy: Record<string, unknown> = {};
          for (const key of [
            'fragmentSource',
            'parameters',
            'resolutionScale',
            'speed',
            'inputImage',
          ]) {
            if (key in elementPatch) {
              legacy[key] = elementPatch[key];
              delete elementPatch[key];
            }
          }
          elementPatch.fill = { ...previousShader, ...legacy };
        }
        if (isShaderPaint(elementPatch.fill)) {
          const incoming = elementPatch.fill;
          const sourceChanged =
            incoming.fragmentSource !== undefined &&
            incoming.fragmentSource !== previousShader?.fragmentSource;
          elementPatch.fill = createShaderPaint({
            ...previousShader,
            ...incoming,
            parameters: {
              ...(sourceChanged ? {} : previousShader?.parameters),
              ...incoming.parameters,
            },
          });
        }
        if (
          isShaderPaint(elementPatch.fill) &&
          elementPatch.fill.parameters !== undefined &&
          elementPatch.fill.fragmentSource === previousShader?.fragmentSource
        ) {
          const inspection = inspectShaderElement(elementPatch.fill);
          if (!inspection.valid) throw new Error(inspection.errors.join(' '));
        }
        if ('strokePaint' in elementPatch) {
          if (layer.element.type !== 'text')
            throw new Error('Shader outlines are supported only on text layers.');
          if (elementPatch.strokePaint != null && !isShaderPaint(elementPatch.strokePaint))
            throw new Error('Text strokePaint must be a shader paint or omitted.');
          if (isShaderPaint(elementPatch.strokePaint)) {
            const incoming = elementPatch.strokePaint;
            const sourceChanged =
              incoming.fragmentSource !== undefined &&
              incoming.fragmentSource !== previousStrokeShader?.fragmentSource;
            elementPatch.strokePaint = createShaderPaint({
              ...previousStrokeShader,
              ...incoming,
              parameters: {
                ...(sourceChanged ? {} : previousStrokeShader?.parameters),
                ...incoming.parameters,
              },
            });
            if (!sourceChanged) {
              const inspection = inspectShaderElement(
                elementPatch.strokePaint as ReturnType<typeof createShaderPaint>,
              );
              if (!inspection.valid) throw new Error(inspection.errors.join(' '));
            }
          }
        }
        if (layer.element.type === 'rectangle' && elementPatch.borderRadius !== undefined) {
          const radiusPatch = elementPatch.borderRadius;
          elementPatch.borderRadius = normalizeCornerRadii(
            radiusPatch && typeof radiusPatch === 'object'
              ? { ...layer.element.borderRadius, ...radiusPatch }
              : (radiusPatch as never),
          );
        }
        if (layer.element.type === 'text' && elementPatch.textAnimation !== undefined) {
          if (!elementPatch.textAnimation || typeof elementPatch.textAnimation !== 'object') {
            throw new Error('Text textAnimation must be an object.');
          }
          const mergedAnimation = {
            ...layer.element.textAnimation,
            ...(elementPatch.textAnimation as Record<string, unknown>),
          };
          if (
            'animators' in (elementPatch.textAnimation as Record<string, unknown>) ||
            layer.element.textAnimation.animators?.length
          ) {
            validateTextAnimators(mergedAnimation.animators);
            const errors = textAnimationErrors(mergedAnimation);
            if (errors.length) throw new Error(errors.join('\n'));
          }
          elementPatch.textAnimation = normalizeTextAnimation(mergedAnimation);
          const errors = textAnimatorPaintErrors({
            ...layer.element,
            ...elementPatch,
          } as typeof layer.element);
          if (errors.length) throw new Error(errors.join('\n'));
        }
        normalizeElementClockPatch(layer, elementPatch);
        if (
          layer.element.type === 'text' &&
          elementPatch.crawl !== undefined &&
          elementPatch.crawl !== null
        ) {
          if (typeof elementPatch.crawl !== 'object' || Array.isArray(elementPatch.crawl))
            throw new Error('Text crawl must be an object.');
          elementPatch.crawl = normalizeTextCrawl({
            ...layer.element.crawl,
            ...(elementPatch.crawl as Record<string, unknown>),
          });
        }
        if (layer.element.type === 'chart' && elementPatch.data !== undefined)
          elementPatch.data = parseChartData(elementPatch.data);
        if (
          layer.element.type === 'text' &&
          elementPatch.content !== undefined &&
          !('runs' in elementPatch)
        ) {
          const authoredText = layer.element.runs.length
            ? layer.element.runs.map((run) => run.text).join('')
            : layer.element.content;
          if (String(elementPatch.content) !== authoredText) elementPatch.runs = [];
        }
        applyElementPatch(project, layer, elementPatch);
        if (layer.element.type === 'text') {
          const errors = textAnimatorPaintErrors(layer.element);
          if (errors.length) throw new Error(errors.join('\n'));
        }
        if (layer.element.type === 'ticker') layer.element = normalizeTicker(layer.element);
        if (layer.element.type === 'text' && elementPatch.crawl === null)
          delete layer.element.crawl;
        if (layer.element.type === 'text' && elementPatch.clock === null)
          delete layer.element.clock;
        if (elementPatch.clock === null) pruneVisualRuleReferences(composition);
        if ('clock' in elementPatch) refreshClockFallbackText(layer);
        markTypographyOverrides(layer, Object.keys(elementPatch));
        for (const binding of layer.designTokenBindings) {
          const property = binding.targetProperty;
          if (
            'borderRadius' in elementPatch &&
            property.startsWith('borderRadius') &&
            property !== 'borderRadius' &&
            before.element.type === 'rectangle' &&
            layer.element.type === 'rectangle'
          ) {
            const corner = property.slice('borderRadius'.length);
            const key =
              `${corner.charAt(0).toLowerCase()}${corner.slice(1)}` as keyof typeof layer.element.borderRadius;
            if (before.element.borderRadius[key] !== layer.element.borderRadius[key])
              binding.overridden = true;
          }
          if (
            Object.keys(elementPatch).some(
              (key) =>
                key === property ||
                property.startsWith(`${key}.`) ||
                property.startsWith(`${key}[`) ||
                (layer.element.type === 'text' && key === 'fill' && property === 'color'),
            )
          )
            binding.overridden = true;
        }
        if (
          (layer.element.type === 'image' || layer.element.type === 'image-sequence') &&
          elementPatch.crop === null
        )
          delete layer.element.crop;
        if (
          (layer.element.type === 'text' ||
            layer.element.type === 'chart' ||
            layer.element.type === 'image' ||
            layer.element.type === 'image-sequence' ||
            layer.element.type === 'lottie') &&
          elementPatch.fill == null &&
          'fill' in elementPatch
        )
          delete layer.element.fill;
        if (
          layer.element.type === 'text' &&
          'strokePaint' in elementPatch &&
          elementPatch.strokePaint == null
        )
          delete layer.element.strokePaint;
        const paints = getElementShaderPaints(layer.element);
        if (
          paints.some(
            ({ slot, paint }) =>
              paint.fragmentSource !==
              (slot === 'stroke' ? previousStrokeShader : previousShader)?.fragmentSource,
          )
        )
          syncShaderParameterFields(composition, layer);
        for (const { paint } of paints) {
          const inspection = inspectShaderElement(paint);
          if (!inspection.valid) throw new Error(inspection.errors.join(' '));
        }
        syncShaderParameterFields(composition, layer);
        if (
          layer.element.type === 'text' &&
          elementPatch.color !== undefined &&
          typeof layer.element.fill === 'string'
        )
          layer.element.fill = String(elementPatch.color);
        if (supportsAnimatedStroke(layer.element) && operation.patch.strokeWidth !== undefined) {
          const track = layer.animationTracks.strokeWidth;
          if (!track?.length && layer.element.type === 'text') materializeTracks(layer);
          else if (track?.length === 1 && track[0]!.value === previousStrokeWidth) {
            track[0]!.value = layer.element.strokeWidth;
          }
        }
        pruneInvalidGradientStopTracks(layer);
        if (layer.element.type === 'chart' && layer.element.provider != null)
          assertPinnedChartProvider(composition, layer.element);
        syncDesignerBindingDefaults(composition, layer, before, Object.keys(elementPatch));
        break;
      }
      case 'update_transform': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const bound = syncDesignerTransformBindingDefaults(composition, layer, operation.patch);
        const patch = normalizeAuthoredTransformPatch(bound.patch);
        if (!Object.keys(patch).length) break;
        const frames = operationFrames(composition, operation.scope, operation.frame);
        for (const frame of frames) {
          const before = getLayerTransformAtFrame(layer, frame);
          const aggregate = findLayerKeyframeAtFrame(layer, frame);
          const easing = aggregate?.easing ?? 'ease-in-out';
          for (const [property, value] of Object.entries(patch) as [
            keyof LayerTransform,
            number,
          ][]) {
            upsertPropertyKey(layer, property, frame, value, easing);
          }
          syncAggregateKey(layer, frame, easing);
          const after = getLayerTransformAtFrame(layer, frame);
          const deltaX = after.x - before.x;
          const deltaY = after.y - before.y;
          for (const descendant of bakedTranslationChildren(composition.layers, layer)) {
            const pose = getLayerTransformAtFrame(descendant, frame);
            if (deltaX !== 0) upsertPropertyKey(descendant, 'x', frame, pose.x + deltaX, easing);
            if (deltaY !== 0) upsertPropertyKey(descendant, 'y', frame, pose.y + deltaY, easing);
            syncAggregateKey(descendant, frame, easing);
          }
        }
        warnForDegenerateShrinkToFit(summary, layer, frames, operationIndex);
        break;
      }
      case 'add_modifier': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const modifier = addLayerModifier(
          layer,
          operation.modifierType,
          operation.params,
          operation.index,
          operation.id,
        );
        if (operation.name !== undefined || operation.enabled !== undefined)
          updateLayerModifier(layer, modifier.id, {
            ...(operation.name !== undefined ? { name: operation.name } : {}),
            ...(operation.enabled !== undefined ? { enabled: operation.enabled } : {}),
          });
        summary.generatedIds.push({ operationIndex, kind: 'modifier', id: modifier.id });
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'update_modifier': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const before = clone({
          element: layer.element,
          effects: layer.effects,
          modifiers: layer.modifiers,
        });
        const modifier = updateLayerModifier(layer, operation.modifierId, operation.patch);
        const edited: string[] = [];
        for (const [param, value] of Object.entries(operation.patch.params ?? {})) {
          const property = modifierProperty(modifier, param);
          if (typeof value !== 'number' || !modifierParameterSpec(layer, property)) continue;
          edited.push(property);
          for (const frame of operationFrames(composition, operation.scope, operation.frame))
            upsertPropertyKey(layer, property, frame, value);
        }
        syncDesignerBindingDefaults(composition, layer, before, edited);
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'duplicate_modifier': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const modifier = duplicateLayerModifier(layer, operation.modifierId, operation.id);
        summary.generatedIds.push({ operationIndex, kind: 'modifier', id: modifier.id });
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'remove_modifier': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        removeLayerModifier(layer, operation.modifierId);
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'reorder_modifiers': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        reorderLayerModifiers(layer, operation.modifierIds);
        summary.affectedLayerIds.push(layer.id);
        break;
      }
      case 'add_effect':
      case 'duplicate_effect': {
        const layers = effectTargetLayers(composition, operation);
        if (operation.type === 'duplicate_effect')
          for (const layer of layers)
            if (!getEffectStack(layer.effects).some((effect) => effect.id === operation.effectId))
              throw new Error(`Group effect not found on every member: ${operation.effectId}`);
        const effectId = operation.id ?? createId('fx');
        for (const layer of layers)
          if (operation.type === 'add_effect')
            addEffect(layer, operation.effectType, operation.patch, operation.index, effectId);
          else duplicateEffect(layer, operation.effectId, effectId);
        summary.generatedIds.push({ operationIndex, kind: 'effect', id: effectId });
        summary.affectedLayerIds.push(...layers.map((layer) => layer.id));
        break;
      }
      case 'update_effect': {
        const layers = effectTargetLayers(composition, operation);
        for (const layer of layers)
          if (!getEffectStack(layer.effects).some((effect) => effect.id === operation.effectId))
            throw new Error(`Group effect not found on every member: ${operation.effectId}`);
        for (const layer of layers) {
          const before = clone({ element: layer.element, effects: layer.effects });
          const effect = updateEffect(layer, operation.effectId, operation.patch);
          for (const [param, value] of Object.entries(operation.patch.params ?? {}))
            if (typeof value === 'number')
              for (const frame of operationFrames(composition, operation.scope, operation.frame))
                upsertPropertyKey(
                  layer,
                  effectProperty(effect, param) as AnimatableLayerProperty,
                  frame,
                  value,
                );
          syncDesignerBindingDefaults(
            composition,
            layer,
            before,
            Object.keys(operation.patch.params ?? {}).map((param) => effectProperty(effect, param)),
          );
        }
        summary.affectedLayerIds.push(...layers.map((layer) => layer.id));
        break;
      }
      case 'remove_effect':
      case 'reorder_effects': {
        const layers = effectTargetLayers(composition, operation);
        const effectIds =
          operation.type === 'remove_effect' ? [operation.effectId] : operation.effectIds;
        for (const layer of layers)
          if (
            effectIds.some(
              (effectId) => !getEffectStack(layer.effects).some((effect) => effect.id === effectId),
            )
          )
            throw new Error('Group effect is not present on every member layer.');
        if (operation.type === 'remove_effect') {
          for (const layer of layers) removeEffect(layer, operation.effectId);
        } else {
          const shared = new Set(operation.effectIds);
          for (const layer of layers) {
            const stack = getEffectStack(layer.effects),
              queue = operation.effectIds.map((effectId) =>
                stack.find((effect) => effect.id === effectId)!,
              ),
              reordered = stack.map((effect) => (shared.has(effect.id) ? queue.shift()! : effect));
            reorderEffects(
              layer,
              reordered.map((effect) => effect.id),
            );
          }
        }
        summary.affectedLayerIds.push(...layers.map((layer) => layer.id));
        break;
      }
      case 'update_effects': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const before = clone({ element: layer.element, effects: layer.effects });
        layer.effects = ensureLegacyEffects(
          normalizeLayerEffects({ ...layer.effects, ...operation.patch }),
          operation.patch,
        );
        for (const frame of operationFrames(composition, operation.scope, operation.frame)) {
          for (const property of EFFECT_ANIMATION_PROPERTIES) {
            if (operation.patch[property] !== undefined) {
              const key = upsertPropertyKey(layer, property, frame, layer.effects[property]);
              syncAggregateKey(layer, frame, key.easing);
            }
          }
        }
        syncDesignerBindingDefaults(composition, layer, before, Object.keys(operation.patch));
        break;
      }
      case 'set_property_key': {
        if (!Number.isFinite(operation.value))
          throw new Error('Property key value must be finite.');
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const frame = frameInComposition(composition, operation.frame);
        const key = upsertPropertyKey(
          layer,
          operation.property,
          frame,
          operation.value,
          operation.easing,
        );
        if (operation.easing !== undefined) key.easing = operation.easing;
        if (operation.curve === null) delete key.curve;
        else if (operation.curve !== undefined) key.curve = clone(operation.curve);
        syncAggregateKey(layer, frame, key.easing);
        summary.generatedIds.push({ operationIndex, kind: 'property-key', id: key.id });
        break;
      }
      case 'set_property_track': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const keys = applyPropertyTrack(
          composition,
          layer,
          operation.property,
          operation.keys,
          operation.replace,
        );
        for (const key of keys) {
          summary.generatedIds.push({ operationIndex, kind: 'property-key', id: key.id });
        }
        break;
      }
      case 'set_layer_loop': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const activation = operation.activation;
        if (
          activation?.type === 'step' &&
          !composition.keyframes.some(
            (keyframe) => keyframe.id === activation.stepKeyframeId && keyframe.role === 'step',
          )
        ) {
          throw new Error(`Loop activation Step not found: ${activation.stepKeyframeId}`);
        }
        if (
          activation?.type === 'customAction' &&
          !composition.customActions.some(
            (action) => action.actionId === activation.customActionId,
          ) &&
          !isClockTimerActionId(composition.layers, activation.customActionId)
        ) {
          throw new Error(`Loop activation custom action not found: ${activation.customActionId}`);
        }
        const nextDuration = operation.durationFrames ?? layer.loop?.durationFrames ?? 30;
        if (!Number.isInteger(nextDuration) || nextDuration < 1) {
          throw new Error('Loop durationFrames must be a positive integer.');
        }
        if (
          layer.loop &&
          Object.values(layer.loop.tracks).some((track) =>
            track?.some((key) => key.frame > nextDuration),
          )
        ) {
          throw new Error(
            `Shortening this loop to ${nextDuration} frames would strand existing loop keys.`,
          );
        }
        const created = !layer.loop;
        layer.loop ??= createLayerLoopClip(operation.id ? { id: operation.id } : {});
        if (operation.name !== undefined) layer.loop.name = operation.name.trim() || 'Loop';
        if (operation.activation !== undefined) {
          layer.loop.activation = clone(operation.activation);
          if (operation.activation.type === 'customAction' && operation.repeatCount === undefined) {
            layer.loop.repeatCount = 1;
          }
        }
        layer.loop.durationFrames = nextDuration;
        if (operation.timing !== undefined) {
          if (operation.timing === null) delete layer.loop.timing;
          else layer.loop.timing = clone(operation.timing);
        }
        if (operation.phaseOffsetFrames !== undefined) {
          layer.loop.phaseOffsetFrames = Math.round(operation.phaseOffsetFrames);
        }
        if (operation.repeatCount !== undefined) {
          layer.loop.repeatCount =
            operation.repeatCount === null ? null : Math.max(1, Math.round(operation.repeatCount));
        }
        if (created) {
          summary.generatedIds.push({ operationIndex, kind: 'loop', id: layer.loop.id });
        }
        break;
      }
      case 'set_loop_property_track': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const keys = applyLoopPropertyTrack(
          layer,
          operation.property,
          operation.keys,
          operation.replace,
        );
        for (const key of keys) {
          summary.generatedIds.push({ operationIndex, kind: 'property-key', id: key.id });
        }
        break;
      }
      case 'remove_layer_loop': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        if (!layer.loop) throw new Error(`Layer "${layer.name}" has no loop clip.`);
        layer.loop = null;
        break;
      }
      case 'stagger_property_track': {
        operation.layerIds.forEach((layerId, index) => {
          const layer = layerFor(composition, layerId);
          assertUnlocked(layer);
          const offset = index * operation.frameOffset;
          const keys = applyPropertyTrack(
            composition,
            layer,
            operation.property,
            operation.keys.map((key) => ({ ...key, frame: key.frame + offset })),
            operation.replace,
          );
          for (const key of keys) {
            summary.generatedIds.push({ operationIndex, kind: 'property-key', id: key.id });
          }
        });
        break;
      }
      case 'move_property_key': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        materializeTracks(layer);
        const track = layer.animationTracks[operation.property] ?? [];
        const key = track.find((candidate) => candidate.id === operation.keyframeId);
        if (!key) throw new Error(`Property key not found: ${operation.keyframeId}`);
        const frame = frameInComposition(composition, operation.frame);
        if (track.some((candidate) => candidate.id !== key.id && candidate.frame === frame)) {
          throw new Error(`Property track already has a key at frame ${frame}.`);
        }
        key.frame = frame;
        layer.animationTracks[operation.property] = sortLayerPropertyKeyframes(track);
        syncAggregateKey(layer, frame, key.easing);
        break;
      }
      case 'reset_property_animation': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        const frame = frameInComposition(composition, operation.frame);
        resetLayerPropertyAnimation(layer, operation.property, frame, {
          composition,
          ...(operation.loopElapsedFrames !== undefined
            ? { loopElapsedFrames: operation.loopElapsedFrames }
            : {}),
        });
        // Reset removes authored animation, not operator data. Only source-owned shader
        // defaults follow the frozen uniform; ordinary bindings and their values stay intact.
        syncResetShaderParameterDefault(composition, layer, operation.property);
        break;
      }
      case 'remove_property_key': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        materializeTracks(layer);
        const track = layer.animationTracks[operation.property] ?? [];
        if (track.length <= 1) throw new Error('A property track must retain at least one key.');
        if (!track.some((candidate) => candidate.id === operation.keyframeId)) {
          throw new Error(`Property key not found: ${operation.keyframeId}`);
        }
        layer.animationTracks[operation.property] = track.filter(
          (candidate) => candidate.id !== operation.keyframeId,
        );
        break;
      }
      case 'set_property_key_easing': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        materializeTracks(layer);
        const key = layer.animationTracks[operation.property]?.find(
          (candidate) => candidate.id === operation.keyframeId,
        );
        if (!key) throw new Error(`Property key not found: ${operation.keyframeId}`);
        key.easing = operation.easing;
        if (operation.curve === null) delete key.curve;
        else if (operation.curve !== undefined) key.curve = clone(operation.curve);
        break;
      }
      case 'reorder_layers': {
        if (new Set(operation.layerIds).size !== composition.layers.length) {
          throw new Error('Layer order must contain every layer exactly once.');
        }
        const byId = new Map(composition.layers.map((layer) => [layer.id, layer]));
        composition.layers = operation.layerIds.map((id) => {
          const layer = byId.get(id);
          if (!layer) throw new Error(`Layer order contains unknown layer: ${id}`);
          return layer;
        });
        break;
      }
      case 'add_data_connection': {
        composition.dataConnections ??= [];
        if (composition.dataConnections.length >= MAX_DATA_CONNECTIONS)
          throw new Error(
            `A composition supports at most ${MAX_DATA_CONNECTIONS} data connections.`,
          );
        const connection = normalizeDataConnection({
          name: `Data connection ${composition.dataConnections.length + 1}`,
          ...operation.connection,
          ...(operation.id !== undefined ? { id: operation.id } : {}),
        });
        if (composition.dataConnections.some((candidate) => candidate.id === connection.id))
          throw new Error(`Data connection id already exists: ${connection.id}`);
        const errors = dataConnectionErrors(connection, composition.dataFields);
        if (errors.length) throw new Error(errors.join(' '));
        composition.dataConnections.push(connection);
        summary.generatedIds.push({ operationIndex, kind: 'data-connection', id: connection.id });
        break;
      }
      case 'update_data_connection': {
        const connection = (composition.dataConnections ?? []).find(
          (c) => c.id === operation.connectionId,
        );
        if (!connection) throw new Error(`Data connection not found: ${operation.connectionId}`);
        const next = { ...connection, ...structuredClone(operation.patch), id: connection.id };
        const errors = dataConnectionErrors(next, composition.dataFields);
        if (errors.length) throw new Error(errors.join(' '));
        Object.assign(connection, next);
        break;
      }
      case 'remove_data_connection': {
        if (!(composition.dataConnections ?? []).some((c) => c.id === operation.connectionId))
          throw new Error(`Data connection not found: ${operation.connectionId}`);
        composition.dataConnections = composition.dataConnections.filter(
          (c) => c.id !== operation.connectionId,
        );
        break;
      }
      case 'add_data_field': {
        if (composition.dataFields.some((field) => field.key === operation.key)) {
          throw new Error(`Data field key already exists: ${operation.key}`);
        }
        const field = createFieldDefinition(operation.fieldType, {
          key: operation.key,
          label: operation.label ?? operation.key,
          description: operation.description ?? '',
          ...(operation.defaultValue !== undefined ? { defaultValue: operation.defaultValue } : {}),
          required: operation.required ?? false,
          ...(operation.exposeToOgraf !== undefined
            ? { exposeToOgraf: operation.exposeToOgraf }
            : {}),
          ...(operation.additionalProperties !== undefined
            ? { additionalProperties: operation.additionalProperties }
            : {}),
          ...(operation.nodosType !== undefined ? { nodosType: operation.nodosType } : {}),
          ...(operation.options ? { options: operation.options } : {}),
          ...(operation.constraints ? { constraints: operation.constraints } : {}),
          ...(operation.fileExtensions ? { fileExtensions: operation.fileExtensions } : {}),
          ...(operation.properties
            ? { properties: operation.properties.map(createFieldDefinitionFromInput) }
            : {}),
          ...(operation.items !== undefined
            ? {
                items:
                  operation.items === null ? null : createFieldDefinitionFromInput(operation.items),
              }
            : {}),
        });
        assertObjectFieldPolicy(field);
        if (operation.id !== undefined) {
          if (composition.dataFields.some((candidate) => candidate.id === operation.id)) {
            throw new Error(`Data field id already exists: ${operation.id}`);
          }
          field.id = operation.id;
        }
        if (operation.defaultTokenId !== undefined)
          bindFieldDefaultToken(composition, field, operation.defaultTokenId);
        composition.dataFields.push(field);
        if (operation.exposeToNodos !== undefined)
          setNodosFieldExposure(composition, field, operation.exposeToNodos);
        summary.generatedIds.push({ operationIndex, kind: 'field', id: field.id });
        break;
      }
      case 'update_data_field': {
        const field = composition.dataFields.find(
          (candidate) => candidate.id === operation.fieldId,
        );
        if (!field) throw new Error(`Data field not found: ${operation.fieldId}`);
        if (
          field.generatedShaderParameter &&
          [
            operation.fieldType,
            operation.nodosType,
            operation.additionalProperties,
            operation.constraints,
            operation.properties,
            operation.items,
            operation.options,
            operation.fileExtensions,
          ].some((value) => value !== undefined)
        ) {
          throw new Error(
            'Shader field types and ranges are defined by #pragma ograf in the layer source. Edit the declaration to change them.',
          );
        }
        const runtimeCollection = composition.runtimeCollections.find(
          (collection) => collection.fieldId === field.id,
        );
        if (operation.key !== undefined) {
          const key = operation.key.trim();
          if (!key) throw new Error('Data field key cannot be empty.');
          if (
            composition.dataFields.some(
              (candidate) => candidate.id !== field.id && candidate.key === key,
            )
          ) {
            throw new Error(`Data field key already exists: ${key}`);
          }
          field.key = key;
        }
        if (operation.label !== undefined) field.label = operation.label;
        if (operation.description !== undefined) field.description = operation.description;
        // A set_data_field upsert may repeat the structured type just to change its
        // extra-field policy. Preserve child definitions, defaults and array limits.
        const keepStructure =
          operation.fieldType === field.type && (field.type === 'object' || field.type === 'array');
        if (operation.fieldType !== undefined && !keepStructure) {
          delete field.nodosType;
          if (operation.fieldType !== 'object') delete field.additionalProperties;
          const defaults = createFieldDefinition(operation.fieldType);
          field.type = operation.fieldType;
          field.options = operation.options ?? defaultOptionsForFieldType(operation.fieldType);
          field.constraints =
            operation.constraints ?? defaultConstraintsForFieldType(operation.fieldType);
          field.fileExtensions = operation.fileExtensions ?? [];
          field.defaultValue =
            operation.defaultValue ?? defaultValueForFieldType(operation.fieldType, field.options);
          field.properties =
            operation.properties?.map(createFieldDefinitionFromInput) ?? defaults.properties;
          field.items =
            operation.items === undefined
              ? defaults.items
              : operation.items === null
                ? null
                : createFieldDefinitionFromInput(operation.items);
        } else {
          if (operation.options !== undefined) field.options = operation.options;
          if (operation.constraints !== undefined) field.constraints = operation.constraints;
          if (operation.fileExtensions !== undefined) {
            field.fileExtensions = operation.fileExtensions;
          }
          if (operation.defaultValue !== undefined) field.defaultValue = operation.defaultValue;
          if (operation.properties !== undefined) {
            field.properties = operation.properties.map(createFieldDefinitionFromInput);
          }
          if (operation.items !== undefined) {
            field.items =
              operation.items === null ? null : createFieldDefinitionFromInput(operation.items);
          }
        }
        if (operation.required !== undefined) field.required = operation.required;
        if (operation.nodosType === null) delete field.nodosType;
        else if (operation.nodosType !== undefined) field.nodosType = operation.nodosType;
        if (operation.exposeToOgraf !== undefined) field.exposeToOgraf = operation.exposeToOgraf;
        if (operation.additionalProperties !== undefined)
          field.additionalProperties = operation.additionalProperties;
        assertObjectFieldPolicy(field);
        if (operation.exposeToNodos !== undefined)
          setNodosFieldExposure(composition, field, operation.exposeToNodos);
        if (operation.defaultTokenId !== undefined)
          bindFieldDefaultToken(composition, field, operation.defaultTokenId);
        else if (
          operation.defaultValue !== undefined ||
          (operation.fieldType !== undefined && !keepStructure)
        )
          delete field.defaultTokenId;
        if (runtimeCollection) {
          if (field.type !== 'array' || field.items?.type !== 'object') {
            throw new Error(
              'Remove the runtime collection before changing its field away from object-item array data.',
            );
          }
          if (field.constraints.maxItems !== undefined) {
            runtimeCollection.capacity = assertCollectionCapacity(field.constraints.maxItems);
          } else {
            field.constraints = { ...field.constraints, maxItems: runtimeCollection.capacity };
          }
        }
        break;
      }
      case 'remove_data_field': {
        assertLogicFunctionReferenceRemovable(composition, 'field', operation.fieldId);
        const field = composition.dataFields.find(
          (candidate) => candidate.id === operation.fieldId,
        );
        if (!field) throw new Error(`Data field not found: ${operation.fieldId}`);
        if (field.generatedShaderParameter)
          throw new Error(
            'Remove the corresponding #pragma ograf declaration from the shader source to remove its generated data field.',
          );
        const consumers = composition.layers.filter(
          (layer) =>
            layer.bindings.some((binding) => binding.fieldId === operation.fieldId) ||
            layerModifierFieldIds(layer).includes(operation.fieldId) ||
            layer.loop?.timing?.holdFieldId === operation.fieldId ||
            (layer.visualRules ?? []).some((rule) =>
              visualRuleFieldIds(rule).includes(operation.fieldId),
            ),
        );
        const collectionConsumers = composition.runtimeCollections.filter(
          (collection) => collection.fieldId === operation.fieldId,
        );
        const connectionConsumers = (composition.dataConnections ?? []).filter((connection) =>
          connection.mappings.some((mapping) => mapping.fieldId === operation.fieldId),
        );
        if (
          (consumers.length > 0 ||
            collectionConsumers.length > 0 ||
            connectionConsumers.length > 0) &&
          !operation.force
        ) {
          throw new Error(
            `Cannot remove data field "${field.key}" while it is used by ${[
              consumers.length
                ? `layer${consumers.length === 1 ? '' : 's'} ${consumers.map((layer) => `"${layer.name}" (${layer.id})`).join(', ')}`
                : '',
              collectionConsumers.length
                ? `runtime collection${collectionConsumers.length === 1 ? '' : 's'} ${collectionConsumers.map((collection) => `"${collection.name}" (${collection.id})`).join(', ')}`
                : '',
              connectionConsumers.length
                ? `data connection${connectionConsumers.length === 1 ? '' : 's'} ${connectionConsumers.map((connection) => `"${connection.name}" (${connection.id})`).join(', ')}`
                : '',
            ]
              .filter(Boolean)
              .join(' and ')}. Pass force=true to clear those uses atomically.`,
          );
        }
        for (const layer of consumers) {
          if (layer.loop?.timing?.holdFieldId === operation.fieldId) delete layer.loop.timing;
          for (const modifier of layer.modifiers ?? [])
            if (
              modifier.type === 'hide-empty' &&
              modifier.params.source.kind === 'field' &&
              modifier.params.source.fieldId === operation.fieldId
            )
              removeLayerModifier(layer, modifier.id);
          const removedBindings = layer.bindings.filter(
            (binding) => binding.fieldId === operation.fieldId,
          );
          layer.bindings = layer.bindings.filter(
            (binding) => binding.fieldId !== operation.fieldId,
          );
          for (const _binding of removedBindings) {
            summary.clearedBindings.push({
              layerId: layer.id,
              layerName: layer.name,
              fieldId: field.id,
            });
          }
          summary.affectedLayerIds.push(layer.id);
        }
        composition.dataFields = composition.dataFields.filter(
          (candidate) => candidate.id !== field.id,
        );
        for (const connection of connectionConsumers)
          connection.mappings = connection.mappings.filter(
            (mapping) => mapping.fieldId !== field.id,
          );
        if (collectionConsumers.length > 0) {
          composition.runtimeCollections = composition.runtimeCollections.filter(
            (collection) => collection.fieldId !== field.id,
          );
        }
        pruneVisualRuleReferences(composition);
        break;
      }
      case 'set_layer_binding': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        if (operation.binding) {
          if (operation.binding.imageLookup)
            assertImageLookupTarget(layer, operation.binding.targetProperty);
          const errors = layerTransformBindingErrors(
            operation.binding,
            composition.dataFields.find((field) => field.id === operation.binding!.fieldId),
          );
          if (errors.length) throw new Error(errors.join(' '));
        }
        if (
          operation.binding?.targetProperty === 'clock.manualValue' &&
          (layer.element.type !== 'text' || !layer.element.clock)
        )
          throw new Error('Manual time bindings require a clock/timer layer.');
        if (
          layer.element.type === 'text' &&
          layer.element.clock &&
          operation.binding &&
          ['content', 'runs'].includes(operation.binding.targetProperty)
        )
          throw new Error(
            'Clock/timer layers generate their text; content bindings are not supported.',
          );
        if (
          operation.binding &&
          shaderPaintConflictsWithBinding(layer.element, operation.binding.targetProperty)
        )
          throw new Error(
            'Shader and media paints cannot bind their whole fill or gradient stops; bind a supported inner property instead.',
          );
        if (
          operation.binding &&
          !composition.dataFields.some((field) => field.id === operation.binding?.fieldId)
        ) {
          throw new Error(`Binding references unknown field: ${operation.binding.fieldId}`);
        }
        layer.bindings = operation.binding
          ? [
              {
                ...clone(operation.binding),
                targetProperty: migrateShaderBindingTarget(operation.binding.targetProperty),
              },
            ]
          : [];
        break;
      }
      case 'set_layer_bindings': {
        const layer = layerFor(composition, operation.layerId);
        assertUnlocked(layer);
        for (const binding of operation.bindings) {
          if (binding.imageLookup) assertImageLookupTarget(layer, binding.targetProperty);
          const errors = layerTransformBindingErrors(
            binding,
            composition.dataFields.find((field) => field.id === binding.fieldId),
          );
          if (errors.length) throw new Error(errors.join(' '));
        }
        if (
          operation.bindings.some((binding) => binding.targetProperty === 'clock.manualValue') &&
          (layer.element.type !== 'text' || !layer.element.clock)
        )
          throw new Error('Manual time bindings require a clock/timer layer.');
        if (
          layer.element.type === 'text' &&
          layer.element.clock &&
          operation.bindings.some((binding) => ['content', 'runs'].includes(binding.targetProperty))
        )
          throw new Error(
            'Clock/timer layers generate their text; content bindings are not supported.',
          );
        if (
          operation.bindings.some((binding) =>
            shaderPaintConflictsWithBinding(layer.element, binding.targetProperty),
          )
        )
          throw new Error(
            'Shader and media paints cannot bind their whole fill or gradient stops; bind a supported inner property instead.',
          );
        for (const binding of operation.bindings) {
          if (!composition.dataFields.some((field) => field.id === binding.fieldId)) {
            throw new Error(`Binding references unknown field: ${binding.fieldId}`);
          }
        }
        const targets = operation.bindings.map((binding) => binding.targetProperty);
        if (new Set(targets).size !== targets.length) {
          throw new Error('A layer cannot bind the same target property more than once.');
        }
        layer.bindings = clone(operation.bindings).map((binding) => ({
          ...binding,
          targetProperty: migrateShaderBindingTarget(binding.targetProperty),
        }));
        break;
      }
      case 'create_runtime_collection': {
        const field = composition.dataFields.find(
          (candidate) => candidate.id === operation.fieldId,
        );
        if (!field) throw new Error(`Data field not found: ${operation.fieldId}`);
        if (field.type !== 'array' || field.items?.type !== 'object') {
          throw new Error('Runtime collections require an array field with object items.');
        }
        if (
          composition.runtimeCollections.some(
            (collection) => collection.fieldId === operation.fieldId,
          )
        ) {
          throw new Error(`Array field already drives a runtime collection: ${field.key}`);
        }
        const layerIds = [...new Set(operation.prototypeLayerIds)];
        if (layerIds.length !== operation.prototypeLayerIds.length) {
          throw new Error('Runtime collection prototype layers must be unique.');
        }
        assertRuntimeCollectionPrototype(composition, layerIds);
        if (
          !Number.isFinite(operation.offsetPerItem.x) ||
          !Number.isFinite(operation.offsetPerItem.y)
        ) {
          throw new Error('Runtime collection item offsets must be finite.');
        }
        const capacity = assertCollectionCapacity(operation.capacity ?? 12);
        const id = operation.id ?? createId('runtime-collection');
        if (composition.runtimeCollections.some((collection) => collection.id === id)) {
          throw new Error(`Runtime collection id already exists: ${id}`);
        }
        field.constraints = { ...field.constraints, maxItems: capacity };
        composition.runtimeCollections.push({
          id,
          name: operation.name?.trim() || field.label || field.key,
          fieldId: field.id,
          prototypeLayerIds: layerIds,
          offsetPerItem: { ...operation.offsetPerItem },
          capacity,
          overflow: operation.overflow ?? 'truncate',
          itemKeyPath: operation.itemKeyPath ?? [],
          sortPath: operation.sortPath ?? [],
          sortDirection: operation.sortDirection ?? 'none',
          pageSize: Math.max(0, Math.round(operation.pageSize ?? 0)),
          page: Math.max(0, Math.round(operation.page ?? 0)),
        });
        summary.affectedLayerIds.push(...layerIds);
        summary.generatedIds.push({ operationIndex, kind: 'runtime-collection', id });
        break;
      }
      case 'update_runtime_collection': {
        const collection = composition.runtimeCollections.find(
          (candidate) => candidate.id === operation.collectionId,
        );
        if (!collection) throw new Error(`Runtime collection not found: ${operation.collectionId}`);
        if (operation.fieldId !== undefined) {
          const field = composition.dataFields.find(
            (candidate) => candidate.id === operation.fieldId,
          );
          if (!field) throw new Error(`Data field not found: ${operation.fieldId}`);
          if (field.type !== 'array' || field.items?.type !== 'object') {
            throw new Error('Runtime collections require an array field with object items.');
          }
          if (
            composition.runtimeCollections.some(
              (candidate) =>
                candidate.id !== collection.id && candidate.fieldId === operation.fieldId,
            )
          ) {
            throw new Error(`Array field already drives another runtime collection: ${field.key}`);
          }
          collection.fieldId = field.id;
        }
        if (operation.name !== undefined) collection.name = operation.name.trim();
        if (operation.prototypeLayerIds !== undefined) {
          const layerIds = [...new Set(operation.prototypeLayerIds)];
          if (layerIds.length !== operation.prototypeLayerIds.length) {
            throw new Error('Runtime collection prototype layers must be unique.');
          }
          assertRuntimeCollectionPrototype(composition, layerIds, collection.id);
          collection.prototypeLayerIds = layerIds;
          summary.affectedLayerIds.push(...layerIds);
        }
        if (operation.offsetPerItem !== undefined) {
          if (
            !Number.isFinite(operation.offsetPerItem.x) ||
            !Number.isFinite(operation.offsetPerItem.y)
          ) {
            throw new Error('Runtime collection item offsets must be finite.');
          }
          collection.offsetPerItem = { ...operation.offsetPerItem };
        }
        if (operation.capacity !== undefined) {
          collection.capacity = assertCollectionCapacity(operation.capacity);
        }
        if (operation.overflow !== undefined) collection.overflow = operation.overflow;
        if (operation.itemKeyPath !== undefined)
          collection.itemKeyPath = [...operation.itemKeyPath];
        if (operation.sortPath !== undefined) collection.sortPath = [...operation.sortPath];
        if (operation.sortDirection !== undefined)
          collection.sortDirection = operation.sortDirection;
        if (operation.pageSize !== undefined)
          collection.pageSize = Math.max(
            0,
            Math.min(collection.capacity, Math.round(operation.pageSize)),
          );
        if (operation.page !== undefined) collection.page = Math.max(0, Math.round(operation.page));
        const field = composition.dataFields.find(
          (candidate) => candidate.id === collection.fieldId,
        );
        if (field) field.constraints = { ...field.constraints, maxItems: collection.capacity };
        break;
      }
      case 'remove_runtime_collection': {
        if (
          !composition.runtimeCollections.some(
            (collection) => collection.id === operation.collectionId,
          )
        ) {
          throw new Error(`Runtime collection not found: ${operation.collectionId}`);
        }
        composition.runtimeCollections = composition.runtimeCollections.filter(
          (collection) => collection.id !== operation.collectionId,
        );
        break;
      }
      case 'add_custom_action': {
        const actionId = operation.actionId.trim();
        if (!actionId) throw new Error('Custom action id cannot be empty.');
        if (
          composition.customActions.some((action) => action.actionId === actionId) ||
          isClockTimerActionId(composition.layers, actionId)
        ) {
          throw new Error(`Custom action id already exists: ${actionId}`);
        }
        const action = createCustomActionDefinition({
          ...(operation.id ? { id: operation.id } : {}),
          actionId,
          name: operation.name?.trim() || actionId,
          description: operation.description ?? '',
        });
        if (composition.customActions.some((candidate) => candidate.id === action.id)) {
          throw new Error(`Custom action definition id already exists: ${action.id}`);
        }
        composition.customActions.push(action);
        summary.generatedIds.push({ operationIndex, kind: 'custom-action', id: action.id });
        break;
      }
      case 'update_custom_action': {
        const action = composition.customActions.find(
          (candidate) => candidate.actionId === operation.actionId,
        );
        if (!action) throw new Error(`Custom action not found: ${operation.actionId}`);
        if (operation.nextActionId !== undefined) {
          const previousActionId = action.actionId;
          const nextActionId = operation.nextActionId.trim();
          if (nextActionId !== previousActionId)
            assertLogicFunctionReferenceRemovable(composition, 'action', previousActionId);
          if (!nextActionId) throw new Error('Custom action id cannot be empty.');
          if (
            composition.customActions.some(
              (candidate) => candidate.id !== action.id && candidate.actionId === nextActionId,
            ) ||
            isClockTimerActionId(composition.layers, nextActionId)
          ) {
            throw new Error(`Custom action id already exists: ${nextActionId}`);
          }
          action.actionId = nextActionId;
          for (const layer of composition.layers) {
            if (
              layer.loop?.activation.type === 'customAction' &&
              layer.loop.activation.customActionId === previousActionId
            ) {
              layer.loop.activation.customActionId = nextActionId;
            }
            if (
              layer.element.type === 'text' &&
              layer.element.textAnimation.customActionId === previousActionId
            ) {
              layer.element.textAnimation.customActionId = nextActionId;
            }
          }
          renameVisualRuleCustomAction(composition.layers, previousActionId, nextActionId);
        }
        if (operation.name !== undefined) action.name = operation.name;
        if (operation.description !== undefined) action.description = operation.description;
        break;
      }
      case 'remove_custom_action': {
        assertLogicFunctionReferenceRemovable(composition, 'action', operation.actionId);
        const action = composition.customActions.find(
          (candidate) => candidate.actionId === operation.actionId,
        );
        if (!action) throw new Error(`Custom action not found: ${operation.actionId}`);
        composition.customActions = composition.customActions.filter(
          (candidate) => candidate.id !== action.id,
        );
        for (const layer of composition.layers) {
          if (
            layer.loop?.activation.type === 'customAction' &&
            layer.loop.activation.customActionId === action.actionId
          ) {
            layer.loop = null;
          }
          if (
            layer.element.type === 'text' &&
            layer.element.textAnimation.customActionId === action.actionId
          ) {
            layer.element.textAnimation.customActionId = null;
          }
        }
        pruneVisualRuleReferences(composition);
        break;
      }
      case 'set_transition': {
        const transition = composition.transitions.find(
          (candidate) => candidate.id === operation.transitionId,
        );
        if (!transition) throw new Error(`Transition not found: ${operation.transitionId}`);
        if (operation.durationFrames !== undefined) {
          const previousFrames = new Map(
            computeKeyframeFrames(composition).map((item) => [item.keyframeId, item.frame]),
          );
          const previousDuration = transition.durationFrames;
          transition.durationFrames = Math.max(0, Math.round(operation.durationFrames));
          if (transition.durationFrames !== previousDuration) {
            const nextFrames = new Map(
              computeKeyframeFrames(composition).map((item) => [item.keyframeId, item.frame]),
            );
            const newTotal = getTotalFrames(composition);
            for (const layer of composition.layers) {
              const tracks = getResolvedLayerAnimationTracks(layer);
              for (const property of getLayerAnimatableProperties(layer)) {
                for (const key of tracks[property] ?? []) {
                  if (key.frame > newTotal) {
                    summary.warnings.push(
                      `Operation ${operationIndex}: transition retiming for layer "${layer.name}" property "${property}": key at frame ${key.frame} is outside the new composition duration ${newTotal}.`,
                    );
                  }
                  for (const [keyframeId, oldFrame] of previousFrames) {
                    const nextFrame = nextFrames.get(keyframeId);
                    if (
                      nextFrame !== undefined &&
                      oldFrame !== nextFrame &&
                      key.frame === oldFrame
                    ) {
                      summary.warnings.push(
                        `Operation ${operationIndex}: transition retiming for layer "${layer.name}" property "${property}": key remains at moved lifecycle frame ${oldFrame}; lifecycle "${keyframeId}" is now frame ${nextFrame}.`,
                      );
                    }
                  }
                }
              }
            }
          }
        }
        if (operation.easing !== undefined) transition.easing = operation.easing;
        break;
      }
    }
    for (const current of project.compositions) syncCompositionShaderParameterFields(current);
    summary.affectedLayerIds.push(...reconcileProjectComponentInstances(project, previousProject));
  });

  for (const composition of project.compositions) {
    syncCompositionShaderParameterFields(composition);
    const functionErrors = validateLogicFunctionDefinitions(composition.functions, composition);
    if (functionErrors.length) throw new Error(functionErrors.join('\n'));
    const modifierErrors = layerModifiersErrors(composition.layers, composition.dataFields);
    if (modifierErrors.length) throw new Error(modifierErrors.join('\n'));
    for (const layer of composition.layers) {
      if (!layer.textPath) continue;
      const errors = textPathReferenceErrors(layer, layer.textPath, composition.layers);
      if (layer.element.type === 'text') errors.push(...textPathCompatibilityErrors(layer.element));
      const oldComposition = source.compositions.find((item) => item.id === composition.id);
      const oldLayer = oldComposition?.layers.find((item) => item.id === layer.id);
      const oldErrors =
        oldLayer?.textPath && oldComposition
          ? textPathReferenceErrors(oldLayer, oldLayer.textPath, oldComposition.layers)
          : [];
      if (oldLayer?.textPath && oldLayer.element.type === 'text')
        oldErrors.push(...textPathCompatibilityErrors(oldLayer.element));
      const introduced = editedTextPaths.has(`${composition.id}\0${layer.id}`)
        ? errors
        : errors.filter((error) => !oldErrors.includes(error));
      if (introduced.length) throw new Error(introduced.join('\n'));
    }
  }
  summary.operationTypes = [...new Set(summary.operationTypes)];
  summary.affectedCompositionIds = [...new Set(summary.affectedCompositionIds)];
  summary.affectedLayerIds = [...new Set(summary.affectedLayerIds)];
  summary.affectedFrames = [...new Set(summary.affectedFrames)].sort((a, b) => a - b);
  summary.warnings = [...new Set(summary.warnings)];
  return { project, summary };
}

export function materializeLayerAnimation(layer: Layer): void {
  materializeTracks(layer);
  for (const property of TRANSFORM_ANIMATION_PROPERTIES) {
    if (!layer.animationTracks[property]?.length) {
      throw new Error(`Layer property track was not materialized: ${property}`);
    }
  }
  getLayerEffectsAtFrame(layer, 0);
}
import { setLayerLighting } from '@ograf-editor/scene-model';
