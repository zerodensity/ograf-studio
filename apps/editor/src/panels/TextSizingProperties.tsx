import { useState } from 'react';
import {
  type Layer,
  type TextElement,
  type TextSizing,
  legacyWidthModifier,
  textSizingOptions,
  textSizingPatch,
  type TextSizingMode,
} from '@ograf-editor/scene-model';
import { PropertyRow } from '../components/PropertyRow';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { legacyTextSizingLabel } from './textAutoSize';

export function TextSizingSelect({
  label,
  value,
  legacy,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  legacy?: string | undefined;
  disabled?: boolean;
  onChange: (value: TextSizingMode) => void;
}) {
  const previous =
    legacy ?? (!textSizingOptions.some((option) => option.value === value) ? value : undefined);
  return (
    <select
      aria-label={label}
      disabled={disabled}
      value={previous !== undefined ? '' : value}
      onChange={(event) => onChange(event.currentTarget.value as TextSizingMode)}
    >
      {previous !== undefined && (
        <option value="" disabled hidden>
          {previous ? 'Legacy · ' + previous : 'Choose sizing'}
        </option>
      )}
      {textSizingOptions.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

function SizingNumber({
  label,
  help,
  value,
  onChange,
  min = 0,
  max,
  optional = false,
  disabled,
}: {
  label: string;
  help: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  min?: number;
  max?: number;
  optional?: boolean;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <PropertyRow className="inspector-row inspector-row-stacked inspector-text-measure" help={help}>
      <span>{label}</span>
      <input
        aria-label={label}
        type="number"
        disabled={disabled}
        min={min}
        max={max}
        step="any"
        value={draft ?? value ?? ''}
        placeholder={optional ? 'No limit' : undefined}
        onChange={(event) => {
          const input = event.currentTarget;
          setDraft(input.value);
          if (!input.validity.valid) return;
          if (input.value === '') {
            if (optional) onChange(undefined);
            return;
          }
          if (Number.isFinite(input.valueAsNumber)) onChange(input.valueAsNumber);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </PropertyRow>
  );
}

const helpByMode: Record<TextSizingMode, string> = {
  'horizontal-fit':
    'Compress long text horizontally. Keep the height and baseline. Short text stays unchanged.',
  'auto-size':
    'Resize the box around the text and padding. At the width limit, keep the font size and flag overflow.',
  'shrink-to-fit': 'Reduce the font proportionally only when space runs out.',
  'fit-to-width':
    'Enlarge or reduce the font proportionally to fit the available width and height.',
};

const paddingFields = [
  ['paddingLeft', 'Left'],
  ['paddingRight', 'Right'],
  ['paddingTop', 'Top'],
  ['paddingBottom', 'Bottom'],
] as const;

export function TextSizingProperties({
  layer,
  onChange,
}: {
  layer: Layer;
  onChange: (patch: Partial<TextElement>) => void;
}) {
  const element = layer.element;
  if (element.type !== 'text') return null;
  const { autoFit, textSizing: sizing = {} } = element;
  const legacy = legacyTextSizingLabel(layer, element);
  const modifier = legacyWidthModifier(layer);
  const proportional = autoFit === 'shrink-to-fit' || autoFit === 'fit-to-width';
  const disabled = layer.isLocked;
  function update(key: keyof TextSizing, value: number | boolean | undefined) {
    const next = { ...sizing };
    if (value === undefined) delete next[key];
    else Object.assign(next, { [key]: value });
    onChange({ textSizing: next });
  }
  return (
    <>
      <PropertyRow
        className="inspector-row"
        help="Choose how the text fits its box. Changing a legacy mode replaces its fitting behavior."
      >
        <span>Text sizing</span>
        <TextSizingSelect
          label="Text sizing"
          value={autoFit}
          legacy={modifier ? 'Max width' : legacy}
          disabled={disabled}
          onChange={(mode) => onChange(textSizingPatch(layer, mode))}
        />
      </PropertyRow>
      <SizingNumber
        label="Maximum Text Width"
        help="Optional content width in pixels. The padded box can impose a smaller limit. Clear to remove."
        optional
        disabled={disabled || !!legacy}
        value={modifier?.maxWidth ?? sizing.maxWidth}
        onChange={(value) => {
          if (value !== 0) update('maxWidth', value);
        }}
      />
      {legacy ? (
        <p className="inspector-hint">
          {modifier
            ? `Max Text Width uses ${legacy}. Choose a sizing mode to keep the limit and disable the old modifier.`
            : `Keeping the previous ${legacy} settings. Choose a mode to enable the new controls.`}
        </p>
      ) : (
        <>
          <p className="inspector-hint">
            {autoFit === 'fit-to-width' && sizing.widthOnly
              ? 'Enlarge or reduce the font proportionally to fit the available width.'
              : helpByMode[autoFit as TextSizingMode]}
          </p>
          {autoFit === 'horizontal-fit' && (
            <SizingNumber
              label="Min. scale (%)"
              help="Smallest horizontal scale as a percentage of natural width. Clear for no minimum."
              optional
              disabled={disabled}
              value={
                sizing.minScaleX === undefined
                  ? undefined
                  : Number((sizing.minScaleX * 100).toFixed(6))
              }
              max={100}
              onChange={(value) =>
                update('minScaleX', value === undefined ? undefined : value / 100)
              }
            />
          )}
          {proportional && (
            <>
              <PropertyRow
                className="inspector-row"
                help="Fit using the width limit alone. Allow the resulting text to exceed the available height."
              >
                <span>Width only</span>
                <input
                  type="checkbox"
                  checked={!!sizing.widthOnly}
                  disabled={disabled}
                  onChange={(event) => update('widthOnly', event.currentTarget.checked)}
                />
              </PropertyRow>
              {autoFit === 'shrink-to-fit' && (
                <PropertyRow
                  className="inspector-row"
                  help="Reflow long lines to fit the available width before reducing the font size."
                >
                  <span>Wrap lines</span>
                  <input
                    type="checkbox"
                    checked={!!sizing.wrap}
                    disabled={disabled}
                    onChange={(event) => update('wrap', event.currentTarget.checked)}
                  />
                </PropertyRow>
              )}
            </>
          )}
        </>
      )}
      {((!legacy && proportional) || (legacy && !modifier && autoFit === 'shrink-to-fit')) && (
        <SizingNumber
          label="Minimum font size"
          help="Smallest font size in pixels. Overflow is reported if the minimum prevents a fit."
          disabled={disabled}
          min={1}
          max={element.fontSize}
          value={element.minFontSize}
          onChange={(value) => {
            if (value !== undefined) onChange({ minFontSize: value });
          }}
        />
      )}
      {!legacy && (
        <CollapsibleSection
          sectionId="properties.text-padding"
          title="Text padding (px)"
          defaultOpen={false}
        >
          {paddingFields.map(([property, label]) => (
            <SizingNumber
              key={property}
              label={label + ' padding'}
              disabled={disabled}
              help={'Reserve space inside the ' + label.toLowerCase() + ' edge of the text box.'}
              value={sizing[property] ?? 0}
              onChange={(value) => update(property, value)}
            />
          ))}
        </CollapsibleSection>
      )}
    </>
  );
}
