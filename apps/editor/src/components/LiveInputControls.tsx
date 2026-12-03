import { useEffect, useState } from 'react';
import { validLiveMediaInputName } from '../state/liveMediaInputs';
import { DEFAULT_NODOS_TEXTURE_SLOT } from '../state/nodosTextureSlots';
import { NodosTextureSlotPicker } from './NodosTextureSlotPicker';
import { WebcamPreviewControls } from './WebcamPreviewControls';
import './LiveInputControls.css';

/** Source-first routing: a named input and the webcam preview share one destination. */
export function LiveInputControls({
  inputNames,
  currentName,
  destination,
  disabled = false,
  onUse,
}: {
  inputNames: string[];
  currentName?: string;
  destination?: string;
  disabled?: boolean;
  onUse: (name: string) => boolean;
}) {
  const [name, setName] = useState(currentName || DEFAULT_NODOS_TEXTURE_SLOT);
  const [error, setError] = useState('');
  useEffect(() => {
    setName(currentName || DEFAULT_NODOS_TEXTURE_SLOT);
    setError('');
  }, [currentName, destination]);
  const choices = [...inputNames, ...(currentName ? [currentName] : [])];
  const valid = validLiveMediaInputName(name);
  const usingHere = !!destination && currentName === name.trim();
  const apply = () => {
    if (disabled || !valid) return false;
    const applied = onUse(name.trim());
    setError(applied ? '' : 'Select an unlocked object to use this input.');
    return applied;
  };

  return (
    <section className="live-input-controls" aria-label="Live input routing">
      <strong>Live input</strong>
      <NodosTextureSlotPicker
        slot={name}
        inputNames={choices}
        disabled={disabled}
        onSelect={(next) => {
          setName(next);
          setError('');
        }}
      >
        <button type="button" disabled={disabled || !valid || usingHere} onClick={apply}>
          {usingHere ? 'Using input here' : 'Use input here'}
        </button>
      </NodosTextureSlotPicker>
      {!valid && <small role="alert">Select a valid Nodos texture input.</small>}
      {error && <small role="alert">{error}</small>}
      <p role="status">
        {!destination
          ? 'Select one object to use a live input.'
          : usingHere
            ? `${name.trim()} → ${destination}`
            : `Use ${name.trim() || 'an input'} on ${destination}.`}
      </p>
      <small>Use the texture input value in Nodos. Input names are case-sensitive.</small>
      <WebcamPreviewControls
        tag={name.trim()}
        disabled={disabled || !valid}
        onBeforeStart={apply}
      />
    </section>
  );
}
