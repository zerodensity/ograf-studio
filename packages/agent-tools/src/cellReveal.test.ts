import { expect, it } from 'vitest';
import { AuthoringSession, renderCompositionFrameSvg } from '@ograf-editor/authoring-core';
import { createProject, cellRevealGeometry } from '@ograf-editor/scene-model';
import { authoringOperationSchema } from './schemas';

it('authors a linked reveal and can revert it to rows without losing the source symbols', () => {
  const session = new AuthoringSession(createProject());
  const create = {
    type: 'set_tiling_pattern' as const,
    patch: { width: 750, height: 1080, cellReveal: { shape: 'triangle' as const, originX: 12 } },
  };
  expect(authoringOperationSchema.parse(create)).toMatchObject(create);
  const initial = session.apply({ expectedRevision: 0, operations: [create] });
  const source = initial.project.compositions[0]!;
  const patternId = source.patterns[0]!.id;
  const layerId = source.layers[0]!.id;
  const operations = [
    { type: 'set_tiling_pattern' as const, patternId, patch: { cellReveal: { bandWidth: 403 } } },
    {
      type: 'set_property_track' as const,
      layerId,
      property: 'revealThreshold' as const,
      keys: [
        { frame: 0, value: 1420, easing: 'linear' as const },
        { frame: 2, value: 1070 },
      ],
    },
    {
      type: 'add_layer' as const,
      kind: 'pattern' as const,
      element: { patternId, revealThreshold: 736 },
    },
  ];
  for (const op of operations) expect(authoringOperationSchema.parse(op)).toMatchObject(op);
  const linked = session.apply({ expectedRevision: 1, operations });
  expect(linked.validation.valid).toBe(true);
  const composition = linked.project.compositions[0]!;
  const grid = composition.patterns[0]!;
  expect(grid.cellReveal).toMatchObject({ originX: 12, bandWidth: 403, shape: 'triangle' });
  const { svg } = renderCompositionFrameSvg(linked.project, composition.id, 1);
  expect(svg).toContain(cellRevealGeometry(grid, 1245).d);
  expect(svg).toContain(cellRevealGeometry(grid, 736).d);
  const rows = session.apply({
    expectedRevision: 2,
    operations: [{ type: 'set_tiling_pattern', patternId, patch: { cellReveal: null } }],
  });
  expect(rows.project.compositions[0]!.patterns[0]!.cellReveal).toBeNull();
  expect(rows.project.compositions[0]!.patterns[0]!.symbols).toEqual(source.patterns[0]!.symbols);
  expect(session.undo(3).project).toEqual(linked.project);
});
