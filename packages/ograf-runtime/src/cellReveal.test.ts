import { describe, expect, it } from 'vitest';
import { compileDescriptor } from '@ograf-editor/codegen';
import {
  addTilingPatternLayer,
  CELL_SHAPES,
  cellRevealGeometry,
  createCellReveal,
  createDefaultTransform,
  createLayerPropertyKeyframe,
  createProject,
  createTilingPattern,
  layerMaskSvg,
  migrateProject,
  resetLayerPropertyAnimation,
  setTilingPattern,
} from '@ograf-editor/scene-model';
import { sampleCompiledLayerVisualState } from './loopRendering';

describe('stationary pattern reveals', () => {
  it('scales a partial triangle about the same center and gives both halves equal winding', () => {
    const pattern = createTilingPattern({
      width: 750,
      height: 1080,
      cellReveal: createCellReveal(),
    });
    const pitch = 66 * Math.sqrt(0.75);
    const center = 4 * pitch + pitch / 3;
    const y = 5 * 66;
    for (const scale of [0.25, 0.5, 0.75]) {
      const threshold = 1.02 * center + y - (scale - 0.5) * 405;
      const { d } = cellRevealGeometry(pattern, threshold);
      const triangles = [...d.matchAll(/M([-\d.]+) ([-\d.]+)V([-\d.]+)L([-\d.]+) ([-\d.]+)Z/g)].map(
        (match) => match.slice(1).map(Number),
      );
      const x = center + (4 * pitch - center) * scale;
      const tip = center + (5 * pitch + 1 - center) * scale;
      expect(triangles).toContainEqual(
        [x, y - 33.8 * scale, y + 33.8 * scale, tip, y].map(
          (value) => Math.round(value * 100000) / 100000,
        ),
      );
      expect(triangles.every(([x, top, bottom, tip]) => (bottom! - top!) * (tip! - x!) >= 0)).toBe(
        true,
      );
    }
  });

  it.each(CELL_SHAPES)('has deterministic empty and solid endpoints for %s', (shape) => {
    const pattern = createTilingPattern({
      width: 750,
      height: 1080,
      cellReveal: createCellReveal({ shape }),
    });
    expect(cellRevealGeometry(pattern, 3000).d).toBe('');
    expect(cellRevealGeometry(pattern, -500).d).toBe('M0 0H750V1080H0Z');
    const mid = cellRevealGeometry(pattern, 1070);
    expect(mid.d.length).toBeGreaterThan(100);
    expect(cellRevealGeometry(pattern, 736)).not.toEqual(mid);
    expect(cellRevealGeometry(pattern, 1070)).toEqual(mid);
  });

  it('uses composition space for translated sources and preserves the preferred local grid', () => {
    const coordinates = createCellReveal({ coordinates: 'composition' });
    const pattern = createTilingPattern({ width: 750, height: 1080, cellReveal: coordinates });
    const moved = createDefaultTransform({ x: 44, y: 75, width: 750, height: 1080 });
    expect(cellRevealGeometry(pattern, 800, moved).matrix).toBe('matrix(1 0 0 1 -44 -75)');
    coordinates.coordinates = 'local';
    expect(cellRevealGeometry(pattern, 800, moved)).toEqual(cellRevealGeometry(pattern, 800));
  });

  it('retains independent threshold tracks on linked layers through save and reopen, masks and reset', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const definition = setTilingPattern(composition, {
      width: 750,
      height: 1080,
      cellReveal: { shape: 'triangle' },
    });
    const alpha = addTilingPatternLayer(composition, definition.id);
    const photo = addTilingPatternLayer(composition, definition.id);
    const [first, second] = composition.layers;
    first!.animationTracks.revealThreshold = [
      createLayerPropertyKeyframe(0, 1420),
      createLayerPropertyKeyframe(1, 1070),
    ];
    second!.animationTracks.revealThreshold = [
      createLayerPropertyKeyframe(0, 3000),
      createLayerPropertyKeyframe(1, 2300),
    ];
    second!.mask = { sourceLayerId: alpha, mode: 'path', inverted: false };
    const reopened = migrateProject(JSON.parse(JSON.stringify(project))).compositions[0]!;
    const descriptor = compileDescriptor(reopened);
    const layers = new Map(descriptor.layers.map((l) => [l.id, l]));
    const states = new Map(
      descriptor.layers.map((l) => [l.id, sampleCompiledLayerVisualState(l, 0.5)]),
    );
    expect(states.get(alpha)?.paintTracks.revealThreshold?.[0]?.value).toBe(1245);
    expect(states.get(photo)?.paintTracks.revealThreshold?.[0]?.value).toBe(2650);
    const markup = layerMaskSvg(photo, layers, states, 'photo-mask');
    expect(markup).toContain(cellRevealGeometry(definition, 1245).d);
    expect(resetLayerPropertyAnimation(reopened.layers[0]!, 'revealThreshold', 0.5)).toBe(1245);
    expect(reopened.layers[0]!.element).toMatchObject({ revealThreshold: 1245 });
    expect(reopened.layers[1]!.animationTracks.revealThreshold).toHaveLength(2);
    expect(() =>
      setTilingPattern(composition, { cellReveal: { cellSize: 0 } }, definition.id),
    ).toThrow('cellSize');
    expect(() =>
      setTilingPattern(
        composition,
        { width: 16384, height: 16384, cellReveal: { cellSize: 16 } },
        definition.id,
      ),
    ).toThrow('too dense');
  });
});
