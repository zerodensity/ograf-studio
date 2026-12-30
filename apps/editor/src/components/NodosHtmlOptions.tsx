import { nodosLanePins, type NodosPlaybackOptions } from '@ograf-editor/codegen';
import type { Composition } from '@ograf-editor/scene-model';
import type { ProjectSetDocument } from '../state/projectSet';

type Props = {
  set: ProjectSetDocument | null;
  composition: Composition | undefined;
  options: NodosPlaybackOptions;
  onChange: (key: keyof NodosPlaybackOptions, checked: boolean) => void;
};

export function NodosHtmlOptions({ set, composition, options, onChange }: Props) {
  const definition = set?.transitionLogic;
  const laneControls = !!definition && options.selectors;
  const canSelect = !!definition || (set?.templates.length ?? 0) > 1;
  const steps = composition?.keyframes.filter((frame) => frame.role === 'step') ?? [];
  const hasStepPin =
    options.playback &&
    !definition &&
    (steps.length > 1 ||
      set?.templates.some(({ project }) => {
        const main = project.compositions.find((item) => item.id === project.mainCompositionId);
        return (main?.keyframes.filter((frame) => frame.role === 'step').length ?? 0) > 1;
      }));
  const checkbox = (key: keyof NodosPlaybackOptions, title: string, disabled = false) => (
    <label className="studio-export-option">
      <input
        type="checkbox"
        checked={options[key]}
        disabled={disabled}
        onChange={(event) => onChange(key, event.currentTarget.checked)}
      />
      {title}
    </label>
  );
  return (
    <section className="studio-export-nodos" role="group" aria-label="Nodos for HTML">
      <h3>Nodos for HTML</h3>
      {checkbox('playback', 'Expose playback controls', laneControls)}
      {checkbox('selectors', 'Expose template / state selectors', !canSelect)}
      {checkbox('actions', 'Expose custom actions as triggers')}
      {checkbox('startOnAir', 'Start on air', !options.playback && !laneControls)}
      <p>
        {laneControls
          ? 'Each lane uses its own pin. Choose 0 for Off or a state number to take it on air.'
          : !options.playback
            ? 'Playback starts automatically in Nodos. No playback pins are required.'
            : definition
              ? 'Show takes the initial lane selection on or off air.'
              : 'Show plays IN or OUT.'}
        {options.startOnAir &&
          (options.playback || laneControls) &&
          ' An initial pin value overrides Start on air, even if the pin is unwired.'}
        {options.selectors && !definition && ' Template 0 is the first template.'}
        {hasStepPin && ' Step 0 is the first step.'}
        {options.actions && ' Turn a trigger on to fire its action.'}
      </p>
      {(options.selectors || (hasStepPin && !canSelect)) && (
        <details>
          <summary>Selector values</summary>
          {definition ? (
            nodosLanePins(definition).map(({ pin, slotId, states }) => {
              const name = definition.slots.find((slot) => slot.id === slotId)?.name;
              return (
                <div key={slotId}>
                  <strong>{name}</strong>{' '}
                  {pin !== name && (
                    <span>
                      · Pin <code>{pin}</code>
                    </span>
                  )}
                  <ol start={0}>
                    <li>Off</li>
                    {states.map((id) => (
                      <li key={id}>{definition.states.find((state) => state.id === id)?.name}</li>
                    ))}
                  </ol>
                </div>
              );
            })
          ) : (
            <ol start={0}>
              {(canSelect && set ? set.templates : steps).map(({ id, name }) => (
                <li key={id}>{name}</li>
              ))}
            </ol>
          )}
        </details>
      )}
    </section>
  );
}
