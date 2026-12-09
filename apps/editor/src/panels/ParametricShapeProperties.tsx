import {
  MAX_PARAMETRIC_SHAPE_COUNT,
  MAX_PARAMETRIC_SHAPE_RATIO,
  MIN_PARAMETRIC_SHAPE_COUNT,
  MIN_PARAMETRIC_SHAPE_RATIO,
  type ParametricShape,
} from '@ograf-editor/scene-model';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { PropertyRow } from '../components/PropertyRow';
import { beginFocusedHistoryEdit } from '../state/historyStore';

type ShapeParameter = 'holeRatio' | 'points' | 'innerRatio' | 'sides';

interface ShapeNumberProps {
  label: string;
  help: string;
  value: number;
  locked: boolean;
  percentage?: boolean;
  onChange: (next: number) => boolean;
}

function ShapeNumber({ label, help, value, locked, percentage, onChange }: ShapeNumberProps) {
  const displayed = percentage ? Number((value * 100).toFixed(4)) : value;
  const min = percentage ? MIN_PARAMETRIC_SHAPE_RATIO * 100 : MIN_PARAMETRIC_SHAPE_COUNT;
  const max = percentage ? MAX_PARAMETRIC_SHAPE_RATIO * 100 : MAX_PARAMETRIC_SHAPE_COUNT;
  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<{
    history: ReturnType<typeof beginFocusedHistoryEdit>;
    initialValue: number;
    lastValue: number;
  } | null>(null);
  const cancelOnBlur = useRef(false);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (locked) {
      editRef.current?.history.commit();
      editRef.current = null;
    }
    if (input && (locked || input.ownerDocument.activeElement !== input))
      input.value = String(displayed);
  }, [displayed, locked]);

  useEffect(() => () => editRef.current?.history.commit(), []);

  return (
    <PropertyRow help={help} className="inspector-row">
      <span>{label}</span>
      <input
        ref={inputRef}
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={percentage ? 'any' : 1}
        defaultValue={displayed}
        disabled={locked}
        onChange={(event) => {
          const input = event.currentTarget;
          const number = input.valueAsNumber;
          if (locked || !input.validity.valid || !Number.isFinite(number)) return;
          const existing = editRef.current;
          const current = existing?.history.isActive() ? existing : null;
          if (number === (current?.lastValue ?? displayed)) return;
          // Numeric scrubbing can emit input before focus. Give it the same edit boundary as typing.
          if (input.ownerDocument.activeElement !== input) input.focus();
          const edit = current ?? {
            history: beginFocusedHistoryEdit('Edit shape geometry'),
            initialValue: displayed,
            lastValue: displayed,
          };
          editRef.current = edit;
          if (edit.history.apply(() => onChange(percentage ? number / 100 : number)))
            edit.lastValue = number;
        }}
        onBlur={(event) => {
          const input = event.currentTarget;
          const edit = editRef.current;
          const cancel = cancelOnBlur.current;
          editRef.current = null;
          cancelOnBlur.current = false;
          if (!edit?.history.isActive()) {
            input.value = String(displayed);
          } else if (cancel || edit.lastValue === edit.initialValue) {
            edit.history.cancel();
            input.value = String(edit.initialValue);
          } else {
            edit.history.commit();
            input.value = String(edit.lastValue);
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          cancelOnBlur.current = event.key === 'Escape';
          event.currentTarget.blur();
        }}
      />
    </PropertyRow>
  );
}

export function ParametricShapeProperties({
  shape,
  locked,
  onChange,
}: {
  shape: ParametricShape;
  locked: boolean;
  onChange: (parameter: ShapeParameter, value: number) => boolean;
}) {
  switch (shape.kind) {
    case 'donut':
      return (
        <ShapeNumber
          label="Hole size (%)"
          help="Hole size as a percentage of the outer shape."
          value={shape.holeRatio}
          locked={locked}
          percentage
          onChange={(holeRatio) => onChange('holeRatio', holeRatio)}
        />
      );
    case 'star':
      return (
        <>
          <ShapeNumber
            label="Star points"
            help="Number of outer points."
            value={shape.points}
            locked={locked}
            onChange={(points) => onChange('points', points)}
          />
          <ShapeNumber
            label="Inner radius (%)"
            help="Radius of the inner corners as a percentage of the outer radius."
            value={shape.innerRatio}
            locked={locked}
            percentage
            onChange={(innerRatio) => onChange('innerRatio', innerRatio)}
          />
        </>
      );
    case 'polygon':
      return (
        <ShapeNumber
          label="Polygon sides"
          help="Number of sides of the regular polygon."
          value={shape.sides}
          locked={locked}
          onChange={(sides) => onChange('sides', sides)}
        />
      );
  }
}
