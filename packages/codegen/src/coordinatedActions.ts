import type {
  CompiledGraphicDescriptor,
  CompiledTransitionLogicDescriptor,
  CompiledTransitionLogicTemplate,
} from '@ograf-editor/ograf-types';
import {
  clockTimerActionId,
  parseClockTimerActionId,
  type ClockTimerCommand,
} from '@ograf-editor/scene-model';

export function coordinatedLayers(graphic: CompiledGraphicDescriptor) {
  return [
    ...graphic.layers,
    ...(graphic.collections ?? []).flatMap((collection) =>
      collection.capacity > 0 ? collection.prototypeLayers : [],
    ),
  ];
}

export function executableTimerAction(
  layer: ReturnType<typeof coordinatedLayers>[number] | undefined,
  command: ClockTimerCommand,
): boolean {
  return (
    layer?.element.type === 'text' &&
    !!layer.element.clock &&
    layer.element.clock.mode !== 'clock' &&
    (layer.element.clock.source === 'automatic' || command === 'reset' || command === 'restart')
  );
}

/** Shared by manifest command generation and discovery so timer ownership cannot diverge. */
export function coordinatedTemplateActions(
  descriptor: CompiledTransitionLogicDescriptor,
  template: CompiledTransitionLogicTemplate,
  slotId: string,
) {
  const layers = coordinatedLayers(template.descriptor);
  return template.descriptor.customActions.filter((action) => {
    const clock = parseClockTimerActionId(action.id);
    if (!clock) return true;
    const link = template.sharedLayers.find((candidate) => candidate.layerId === clock.layerId);
    const instance =
      link &&
      descriptor.definition.sharedInstances.find((candidate) => candidate.id === link.instanceId);
    if (instance?.slotId && instance.slotId !== slotId) return false;
    const source = link
      ? descriptor.sharedInstances.find((candidate) => candidate.id === link.instanceId)?.descriptor
      : undefined;
    const clockLayers = source ? coordinatedLayers(source) : layers;
    return executableTimerAction(
      clockLayers.find((layer) => layer.id === (link?.sourceLayerId ?? clock.layerId)),
      clock.command,
    );
  });
}

/** Qualified retained timers needed by any related template without its own executable proxy. */
export function coordinatedSharedTimerActions(
  descriptor: CompiledTransitionLogicDescriptor,
  templates: readonly CompiledTransitionLogicTemplate[],
  slotId: string,
) {
  const candidates = templates.map((template) => ({
    template,
    aliases: new Set(
      coordinatedTemplateActions(descriptor, template, slotId).flatMap((action) => {
        const clock = parseClockTimerActionId(action.id);
        const link =
          clock && template.sharedLayers.find((candidate) => candidate.layerId === clock.layerId);
        return clock && link
          ? [
              clockTimerActionId(
                JSON.stringify([link.instanceId, link.sourceLayerId]),
                clock.command,
              ),
            ]
          : [];
      }),
    ),
  }));
  return descriptor.definition.sharedInstances.flatMap((instance) => {
    if (instance.slotId && instance.slotId !== slotId) return [];
    const related = candidates.filter(
      ({ template }) =>
        template.sharedLayers.some((link) => link.instanceId === instance.id) ||
        template.sharedDataBindings.some((link) => link.instanceId === instance.id),
    );
    if (!related.length) return [];
    const shared = descriptor.sharedInstances.find((candidate) => candidate.id === instance.id)!;
    const layers = coordinatedLayers(shared.descriptor);
    return shared.descriptor.customActions.flatMap((action) => {
      const clock = parseClockTimerActionId(action.id);
      if (
        !clock ||
        !executableTimerAction(
          layers.find((layer) => layer.id === clock.layerId),
          clock.command,
        )
      )
        return [];
      const id = clockTimerActionId(JSON.stringify([instance.id, clock.layerId]), clock.command);
      if (related.every((candidate) => candidate.aliases.has(id))) return [];
      return [{ ...action, id, name: `${instance.name} / ${action.name}` }];
    });
  });
}

export interface LaneCommandTargets {
  slotId: string;
  name: string;
  targets: Array<{ id: string; label: string }>;
}

/** Match the template/shared mounts the coordinator actually dispatches these commands to. */
export function coordinatedCommandTargets(descriptor: CompiledTransitionLogicDescriptor): {
  actions: LaneCommandTargets[];
  loops: LaneCommandTargets[];
} {
  const actions: LaneCommandTargets[] = [];
  const loops: LaneCommandTargets[] = [];
  for (const slot of [...descriptor.definition.slots].sort((a, b) => a.order - b.order)) {
    const actionLabels = new Map<string, Set<string>>();
    const loopLabels = new Map<string, Set<string>>();
    const add = (labels: Map<string, Set<string>>, id: string, label: string) =>
      labels.set(id, new Set([...(labels.get(id) ?? []), label]));
    const templates = descriptor.definition.states
      .filter((state) => state.slotId === slot.id)
      .map((state) => ({
        state,
        template: descriptor.templates.find((template) => template.id === state.templateId)!,
      }));
    for (const { state, template } of templates) {
      const layers = coordinatedLayers(template.descriptor);
      for (const action of coordinatedTemplateActions(descriptor, template, slot.id)) {
        add(actionLabels, action.id, `${state.name} / ${action.name}`);
      }
      const hidden = new Set(template.sharedLayers.map((layer) => layer.layerId));
      for (const layer of layers)
        if (!hidden.has(layer.id) && layer.loop?.timing)
          add(loopLabels, layer.loop.timing.groupId, `${state.name} / ${layer.loop.name}`);
    }
    for (const action of coordinatedSharedTimerActions(
      descriptor,
      templates.map(({ template }) => template),
      slot.id,
    ))
      add(actionLabels, action.id, action.name);
    for (const instance of descriptor.definition.sharedInstances) {
      const relatedTemplates = templates.filter(
        ({ template }) =>
          (!instance.slotId || instance.slotId === slot.id) &&
          (template.sharedLayers.some((link) => link.instanceId === instance.id) ||
            template.sharedDataBindings.some((link) => link.instanceId === instance.id)),
      );
      if (!relatedTemplates.length) continue;
      const shared = descriptor.sharedInstances.find((shared) => shared.id === instance.id)!;
      const layers = coordinatedLayers(shared.descriptor);
      for (const layer of layers)
        if (layer.loop?.timing)
          add(loopLabels, layer.loop.timing.groupId, `${instance.name} / ${layer.loop.name}`);
    }
    const targetList = (labels: Map<string, Set<string>>): LaneCommandTargets => ({
      slotId: slot.id,
      name: slot.name,
      targets: [...labels].map(([id, names]) => ({ id, label: [...names].join(' · ') })),
    });
    if (actionLabels.size) actions.push(targetList(actionLabels));
    if (loopLabels.size) loops.push(targetList(loopLabels));
  }
  return { actions, loops };
}
