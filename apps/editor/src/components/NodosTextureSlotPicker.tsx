import { useEffect, useId, useState, type ReactNode } from 'react';
import { NODOS_TEXTURE_SLOTS, useNodosTextureSlotLabels } from '../state/nodosTextureSlots';
import './NodosTextureSlotPicker.css';

export function NodosTextureSlotPicker({
  slot,
  inputNames,
  onSelect,
  disabled,
  children,
}: {
  slot: string;
  inputNames: readonly string[];
  onSelect: (slot: string) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const { labels, setLabel } = useNodosTextureSlotLabels();
  const id = useId();
  const legacySlots = [...new Set([...inputNames, slot])].filter(
    (name) => name && !NODOS_TEXTURE_SLOTS.some((canonical) => canonical === name),
  );
  const labelFor = (name: string) => (Object.hasOwn(labels, name) ? labels[name] : undefined);
  const option = (name: string) => {
    const label = labelFor(name);
    return (
      <option key={name} value={name}>
        {label && label !== name ? `${label} (${name})` : name}
      </option>
    );
  };

  return (
    <div className="nodos-texture-slot-picker">
      <label htmlFor={id}>Texture input</label>
      <div className="nodos-texture-slot-row">
        <select
          id={id}
          value={slot}
          disabled={disabled}
          onChange={(event) => onSelect(event.target.value)}
        >
          {!slot && (
            <option value="" disabled>
              Select texture input…
            </option>
          )}
          {NODOS_TEXTURE_SLOTS.map(option)}
          {legacySlots.length > 0 && (
            <optgroup label="Existing custom inputs">{legacySlots.map(option)}</optgroup>
          )}
        </select>
        {children}
      </div>
      {slot && (
        <TextureSlotLabel
          key={slot}
          slot={slot}
          label={labelFor(slot) ?? ''}
          disabled={disabled}
          onCommit={(label) => setLabel(slot, label)}
        />
      )}
    </div>
  );
}

function TextureSlotLabel({
  slot,
  label,
  disabled,
  onCommit,
}: {
  slot: string;
  label: string;
  disabled: boolean | undefined;
  onCommit: (label: string) => void;
}) {
  const [draft, setDraft] = useState(label);
  useEffect(() => setDraft(label), [label]);

  return (
    <label className="nodos-texture-slot-label">
      Studio label
      <input
        value={draft}
        placeholder={slot}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const next = draft.trim();
          setDraft(next);
          if (next !== label) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          event.currentTarget.blur();
        }}
      />
    </label>
  );
}
