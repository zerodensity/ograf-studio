import {
  LIVE_MEDIA_ELEMENT_TAG,
  parseClockTimerActionId,
  type TransitionLogicDefinition,
} from '@ograf-editor/scene-model';
import type { ExportArtifacts } from './buildExportArtifacts';
import {
  coordinatedCommandTargets,
  executableTimerAction,
  coordinatedLayers,
} from './coordinatedActions';
import {
  NODOS_ELECTRONODE_PINS,
  nodosDisplayName,
  type NodosPageInputs,
  type NodosInputContract,
  type NodosInputDeclaration,
} from './nodosInputs';

export interface NodosPlaybackOptions {
  playback: boolean;
  selectors: boolean;
  actions: boolean;
  startOnAir: boolean;
}

export const DEFAULT_NODOS_PLAYBACK: Readonly<NodosPlaybackOptions> = {
  playback: false,
  selectors: false,
  actions: false,
  startOnAir: true,
};

export interface IndependentPreviewMember {
  id: string;
  name: string;
  artifacts: ExportArtifacts;
}

type PlaybackMode = 'single' | 'coordinated' | 'independent';

export function resolveNodosPlaybackOptions(
  requested: NodosPlaybackOptions,
  mode: PlaybackMode,
): NodosPlaybackOptions {
  const selectors = mode !== 'single' && requested.selectors;
  // A coordinated Take belongs to one lane. A second master gate could take unrelated lanes.
  const lanes = mode === 'coordinated' && selectors;
  const playback = !lanes && requested.playback;
  return {
    ...requested,
    playback,
    selectors,
    startOnAir: requested.startOnAir || (!lanes && !playback),
  };
}

interface LanePin {
  pin: string;
  slotId: string;
  states: string[];
}
interface ActionPin {
  pin: string;
  id: string;
  slotId?: string;
  templateIndex?: number;
}
interface PlaybackContract {
  mode: PlaybackMode;
  startOnAir: boolean;
  show?: string;
  step?: string;
  stepCount: number;
  template?: string;
  lanes: LanePin[];
  actions: ActionPin[];
  members?: (Pick<NodosPageInputs, 'wrapped' | 'exposure'> & {
    stepCount: number;
    inputs: string[];
  })[];
}

// User fields retain their exact names. Only generated pins can be renamed.
function pinName(taken: Set<string>, suggestion: string): string {
  let base = suggestion.replace(/[^A-Za-z0-9_.-]/g, '_');
  if (!/^[A-Za-z_]/.test(base) || ['constructor', 'prototype', '__proto__'].includes(base))
    base = 'Control.' + base;
  let name = base.slice(0, 128);
  for (let i = 2; taken.has(name); i++) {
    const suffix = '_' + i;
    name = base.slice(0, 128 - suffix.length) + suffix;
  }
  taken.add(name);
  return name;
}

export function nodosLanePins(definition: TransitionLogicDefinition): LanePin[] {
  const taken = new Set([
    ...NODOS_ELECTRONODE_PINS,
    'slots',
    ...Array.from({ length: 16 }, (_, i) => 'TextureInput' + (i + 1)),
  ]);
  return definition.slots.flatMap((slot) => {
    const states = definition.states.filter((s) => s.slotId === slot.id).map((s) => s.id);
    return states.length ? [{ pin: pinName(taken, slot.id), slotId: slot.id, states }] : [];
  });
}

function addPin(inputs: NodosInputDeclaration[], name: string, type: string, label?: string) {
  const displayName = nodosDisplayName(name, label);
  inputs.push(displayName ? { name, type, displayName } : { name, type });
}

function singleActions(member: ExportArtifacts) {
  const layers = member.descriptor ? coordinatedLayers(member.descriptor) : [];
  return (member.manifest.customActions ?? []).filter((action) => {
    const timer = parseClockTimerActionId(action.id);
    if (timer)
      return executableTimerAction(
        layers.find((l) => l.id === timer.layerId),
        timer.command,
      );
    // Loop commands and other actions requiring a payload cannot be fired by a Boolean pin.
    return !action.schema;
  });
}

type PageContract = (NodosPageInputs & { playback: PlaybackContract }) | NodosInputContract;
const texture = 'nos.sys.vulkan.Texture';

/** Add transport metadata only to standalone pages. Packages and presets keep the original contract. */
export function nodosPlaybackContract(
  artifacts: ExportArtifacts,
  requested?: NodosPlaybackOptions,
  members?: readonly IndependentPreviewMember[],
): PageContract | undefined {
  const coordinated = artifacts.transitionDescriptor;
  const mode = members ? 'independent' : coordinated ? 'coordinated' : 'single';
  const all = members?.map((m) => m.artifacts) ?? [artifacts];
  if (!members && (!requested || !artifacts.manifest.supportsRealTime))
    return artifacts.nodosInputContract;
  if (members && !all.every((item) => item.manifest.supportsRealTime))
    return {
      error:
        'Nodos requires real-time playback for every template. Export the set with the Real-time or Dual profile.',
    };
  const options = resolveNodosPlaybackOptions(requested ?? DEFAULT_NODOS_PLAYBACK, mode);
  // ElectroNode can report false or zero for an unwired pin. Without an explicit
  // opt-in, use the original autoplay binding and declare no transport pins.
  // An independent player opens on its first member, like the browser selector.
  if (!options.playback && !options.selectors && !options.actions)
    return artifacts.nodosInputContract;
  const inputs: NodosInputDeclaration[] = [];
  const byName = new Map<string, string>();
  const sources: NodosPageInputs[] = [];
  for (const item of all) {
    const source = item.nodosInputContract;
    if (source && 'error' in source) return source;
    const page = source ?? {
      inputs: [],
      wrapped: {},
      exposure: {},
      liveMediaElementTag: LIVE_MEDIA_ELEMENT_TAG,
    };
    sources.push(page);
    for (const p of page.inputs) {
      const previous = byName.get(p.name);
      if (previous && previous !== p.type)
        throw new Error(
          'Nodos input "' +
            p.name +
            '" has conflicting types across templates. Use distinct field keys or the same Nodos type.',
        );
      if (!previous) {
        byName.set(p.name, p.type);
        inputs.push(p);
      }
    }
  }
  const taken = new Set([...NODOS_ELECTRONODE_PINS, ...byName.keys()]);
  function control(suggestion: string, type: string, label?: string) {
    const name = pinName(taken, suggestion);
    addPin(
      inputs,
      name,
      type,
      label ?? (name !== suggestion ? 'Playback · ' + suggestion : undefined),
    );
    return name;
  }
  const stepCount = Math.max(1, ...all.map((a) => a.manifest.stepCount ?? 1));
  const playback: PlaybackContract = {
    mode,
    startOnAir: options.startOnAir,
    stepCount,
    lanes: [],
    actions: [],
  };
  if (options.playback) {
    playback.show = control('Show', 'bool');
    if (!coordinated && stepCount > 1) playback.step = control('Step', 'int');
  }
  if (members) {
    if (options.selectors) playback.template = control('Template', 'int');
    playback.members = sources.map(({ inputs, wrapped, exposure }, i) => ({
      inputs: inputs.filter((p) => p.type !== texture).map((p) => p.name),
      stepCount: all[i]!.manifest.stepCount ?? 1,
      wrapped,
      exposure,
    }));
  }
  if (coordinated && options.selectors) {
    const { definition } = coordinated;
    playback.lanes = nodosLanePins(definition).map((lane) => ({
      ...lane,
      pin: control(lane.pin, 'int', definition.slots.find((s) => s.id === lane.slotId)?.name),
    }));
  }
  if (options.actions) {
    if (coordinated) {
      for (const lane of coordinatedCommandTargets(coordinated).actions) {
        for (const action of lane.targets) {
          const pin = control(
            'Action.' + lane.slotId + '.' + action.id,
            'bool',
            lane.name + ' · ' + action.label,
          );
          playback.actions.push({ pin, slotId: lane.slotId, id: action.id });
        }
      }
    } else {
      all.forEach((source, templateIndex) => {
        for (const { id, name } of singleActions(source)) {
          const prefix = members ? templateIndex + '.' : '';
          const label = members ? members[templateIndex]!.name + ' · ' + name : name;
          const pin = control('Action.' + prefix + id, 'bool', label);
          playback.actions.push({ pin, id, ...(members ? { templateIndex } : {}) });
        }
      });
    }
  }
  if (inputs.length > 64)
    throw new Error(
      'The HTML page needs ' +
        inputs.length +
        ' Nodos inputs. ElectroNode supports 64. Disable unused playback options or deselect fields in Data → Nodos inputs.',
    );
  return { ...sources[0]!, inputs, playback };
}
