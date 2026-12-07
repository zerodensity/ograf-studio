import {
  MAX_PARAMETRIC_SHAPE_COUNT,
  MAX_PARAMETRIC_SHAPE_RATIO,
  MIN_PARAMETRIC_SHAPE_COUNT,
  MIN_PARAMETRIC_SHAPE_RATIO,
  type ParametricShape,
} from '@ograf-editor/scene-model';
import { PropertyRow } from '../components/PropertyRow';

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
  return (
    <PropertyRow help={help} className="inspector-row">
      <span>{label}</span>
      <input
        key={displayed}
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={percentage ? 'any' : 1}
        defaultValue={displayed}
        disabled={locked}
        onBlur={(event) => {
          const input = event.currentTarget;
          const number = input.valueAsNumber;
          if (!input.validity.valid || !Number.isFinite(number)) {
            input.value = String(displayed);
          } else if (number !== displayed && !onChange(percentage ? number / 100 : number)) {
            input.value = String(displayed);
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'Escape') event.currentTarget.value = String(displayed);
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
  onChange: (next: ParametricShape) => boolean;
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
          onChange={(holeRatio) => onChange({ ...shape, holeRatio })}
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
            onChange={(points) => onChange({ ...shape, points })}
          />
          <ShapeNumber
            label="Inner radius (%)"
            help="Radius of the inner corners as a percentage of the outer radius."
            value={shape.innerRatio}
            locked={locked}
            percentage
            onChange={(innerRatio) => onChange({ ...shape, innerRatio })}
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
          onChange={(sides) => onChange({ ...shape, sides })}
        />
      );
  }
}
