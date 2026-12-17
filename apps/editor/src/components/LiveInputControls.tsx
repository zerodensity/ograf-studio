import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import {
  isNodosTextureSlot,
  liveInputError,
  type LiveInputSource,
} from '@ograf-editor/scene-model';
import { sameLiveBinding } from '../state/liveMediaInputs';
import { DEFAULT_NODOS_TEXTURE_SLOT } from '../state/nodosTextureSlots';
import { NodosTextureSlotPicker } from './NodosTextureSlotPicker';
import { WebcamPreviewControls } from './WebcamPreviewControls';
import './LiveInputControls.css';

const initial: LiveInputSource = {
  kind: 'live',
  inputType: 'nodos',
  tag: DEFAULT_NODOS_TEXTURE_SLOT,
};

function normalizedBinding(source: LiveInputSource): LiveInputSource {
  const label = source.studioLabel?.trim();
  return {
    kind: 'live',
    tag: source.inputType === 'other' ? source.tag.trim() : source.tag,
    ...(source.inputType && { inputType: source.inputType }),
    ...(source.inputType === 'other' && label && { studioLabel: label }),
  };
}

/** Resources stages a route for the selected object. An existing fill or cue edits its own route. */
export function LiveInputControls({
  inputNames,
  current,
  destination,
  disabled = false,
  mode = 'resources',
  onUse,
}: {
  inputNames: string[];
  current?: LiveInputSource;
  destination?: string;
  disabled?: boolean;
  mode?: 'resources' | 'paint' | 'cue';
  onUse: (source: LiveInputSource) => boolean;
}) {
  const namesId = useId();
  const [draft, setDraft] = useState<LiveInputSource>();
  const [error, setError] = useState('');
  useEffect(() => {
    setDraft(undefined);
    setError('');
  }, [current?.tag, current?.inputType, current?.studioLabel, destination]);
  const source = draft ?? current ?? initial;
  const legacy = current && current.inputType === undefined && !isNodosTextureSlot(current.tag);
  const type = source.inputType ?? (isNodosTextureSlot(source.tag) ? 'nodos' : 'legacy');
  const binding = normalizedBinding(source);
  const problem = liveInputError(binding, mode === 'cue' ? 'cue' : 'paint');
  const usingHere = sameLiveBinding(current, binding);
  const staged = mode === 'resources';

  const apply = (next = binding) => {
    if (disabled || liveInputError(next, mode === 'cue' ? 'cue' : 'paint')) return false;
    // Previewing a saved custom tag must never migrate or rename it.
    const ok = sameLiveBinding(current, next) || onUse(next);
    setError(ok ? '' : 'Select an unlocked object to use this input.');
    if (ok) setDraft(undefined);
    return ok;
  };
  function choose(next: LiveInputSource) {
    setError('');
    setDraft(next);
    if (!staged) apply(normalizedBinding(next));
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setDraft(undefined);
      setError('');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (staged) apply();
      else event.currentTarget.blur();
    }
  }
  const onBlur = () => {
    if (!staged && draft) apply();
  };
  const useButton = staged ? (
    <button type="button" disabled={disabled || !!problem || usingHere} onClick={() => apply()}>
      {usingHere ? 'Using input here' : 'Use input here'}
    </button>
  ) : null;
  return (
    <section className="live-input-controls" aria-label="Live input routing">
      <label className="live-input-field">
        Live input type
        <select
          value={type}
          disabled={disabled}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (next === 'other') {
              choose({ kind: 'live', inputType: 'other', tag: current?.tag ?? '' });
            } else if (next === 'nodos') {
              choose({
                ...initial,
                tag:
                  current && isNodosTextureSlot(current.tag)
                    ? current.tag
                    : DEFAULT_NODOS_TEXTURE_SLOT,
              });
            } else if (legacy) {
              setDraft(undefined);
              setError('');
            }
          }}
        >
          {legacy && <option value="legacy">Existing binding</option>}
          <option value="nodos">Nodos input</option>
          <option value="other">Other</option>
        </select>
      </label>
      {type === 'other' ? (
        <>
          <label className="live-input-field">
            Input name
            <input
              value={source.tag}
              disabled={disabled}
              placeholder="WebcamMain"
              maxLength={128}
              list={inputNames.length ? namesId : undefined}
              onChange={(event) => setDraft({ ...source, tag: event.currentTarget.value })}
              onBlur={onBlur}
              onKeyDown={onKeyDown}
            />
          </label>
          {inputNames.length > 0 && (
            <datalist id={namesId}>
              {inputNames.map((name) => (
                <option value={name} key={name} />
              ))}
            </datalist>
          )}
          <label className="live-input-field">
            Studio label
            <input
              value={source.studioLabel ?? ''}
              disabled={disabled}
              placeholder="Optional"
              onChange={(event) => setDraft({ ...source, studioLabel: event.currentTarget.value })}
              onBlur={onBlur}
              onKeyDown={onKeyDown}
            />
          </label>
          {useButton}
          <small>Custom live source. No Nodos texture pin.</small>
        </>
      ) : (
        <>
          <NodosTextureSlotPicker
            slot={source.tag}
            disabled={disabled}
            onSelect={(tag) => choose({ kind: 'live', inputType: 'nodos', tag })}
          >
            {useButton}
          </NodosTextureSlotPicker>
          <small>
            {type === 'legacy'
              ? 'This saved custom binding keeps its original routing. Choose a new type to convert it.'
              : 'Nodos shows the display name and connects by the numbered slot.'}
          </small>
        </>
      )}
      {problem && <small role="alert">{problem}</small>}
      {error && <small role="alert">{error}</small>}
      {staged && (
        <p role="status">
          {!destination
            ? 'Select one object to use a live input.'
            : usingHere
              ? `${binding.tag} → ${destination}`
              : `Use ${binding.tag || 'an input'} on ${destination}.`}
        </p>
      )}
      <WebcamPreviewControls
        tag={binding.tag}
        inputType={binding.inputType}
        disabled={disabled || !!problem}
        onBeforeStart={() => apply()}
      />
    </section>
  );
}
