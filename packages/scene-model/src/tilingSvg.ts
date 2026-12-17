import { patternRows, patternRowOffset } from './tiling';
import { escapeSvgAttribute as esc, svgPaint } from './svgPaint';
import type { LayerTransform, PatternElement } from './types';
import { cellRevealGeometry } from './cellReveal';
import { DEFAULT_REVEAL_THRESHOLD } from './layerAnimation';

/** SVG patterns repeat one editable motif; each row needs only one animated pattern offset. */
export function tilingSvgContent(
  element: PatternElement,
  id: string,
  frame = 0,
  pathOnly = false,
  threshold = element.revealThreshold ?? DEFAULT_REVEAL_THRESHOLD,
  transform?: LayerTransform,
): string {
  const pattern = element.definition;
  if (!pattern) return '';
  if (pattern.cellReveal) {
    const { width, height } = pattern;
    const geometry = cellRevealGeometry(pattern, threshold, transform);
    const paint = svgPaint(pathOnly ? 'white' : element.fill, width, height, `${id}-paint`);
    const pose = geometry.matrix ? ` transform="${geometry.matrix}"` : '';
    const path = `<path d="${geometry.d}"${pose} fill-rule="nonzero"`;
    const stroke =
      !pathOnly && element.strokeWidth > 0
        ? `${path} fill="none" stroke="${esc(element.strokeColor)}" stroke-width="${element.strokeWidth}"/>`
        : '';
    const paintRect = `<rect width="${width}" height="${height}" fill="${paint.fill}"`;
    if (pattern.cellReveal.invert) {
      return `<defs>${paint.defs}<mask id="${id}-cells" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}" style="mask-type:luminance"><rect width="${width}" height="${height}" fill="white"/>${path} fill="black"/></mask></defs>${paintRect} mask="url(#${id}-cells)"/>${stroke}`;
    }
    if (!geometry.matrix || !paint.defs)
      return `<defs>${paint.defs}</defs>${path} fill="${paint.fill}"/>${stroke}`;
    return `<defs>${paint.defs}<clipPath id="${id}-cells">${path}/></clipPath></defs>${paintRect} clip-path="url(#${id}-cells)"/>${stroke}`;
  }
  const symbols = new Map(pattern.symbols.map((symbol) => [symbol.key, symbol]));
  const defs: string[] = [],
    rows: string[] = [];
  for (const row of patternRows(pattern)) {
    const rowId = `${id}-r${row.row}`;
    const geometry = row.entries
      .map((entry) => {
        const source = symbols.get(entry.key)!;
        return `<path d="${esc(source.d)}" transform="translate(${entry.x} 0) scale(${entry.width / source.viewBoxWidth} ${entry.height / source.viewBoxHeight})" fill-rule="${esc(source.fillRule)}" clip-rule="${esc(source.fillRule)}"/>`;
      })
      .join('');
    const paint = svgPaint(
      pathOnly ? 'white' : element.fill,
      row.period,
      row.height,
      `${rowId}-paint`,
    );
    defs.push(paint.defs, `<clipPath id="${rowId}-clip">${geometry}</clipPath>`);
    const stroke =
      !pathOnly && element.strokeWidth > 0
        ? `<g fill="none" stroke="${esc(element.strokeColor)}" stroke-width="${element.strokeWidth}">${geometry}</g>`
        : '';
    // Path geometry is authored with explicit fill:none in the outline group through CSS inheritance.
    defs.push(
      `<pattern id="${rowId}" data-ograf-pattern-row="${row.row}" patternUnits="userSpaceOnUse" x="${patternRowOffset(pattern, row, frame)}" y="${row.y}" width="${row.period}" height="${row.height}"><rect width="${row.period}" height="${row.height}" fill="${paint.fill}" clip-path="url(#${rowId}-clip)"/>${stroke}</pattern>`,
    );
    if (!pathOnly && row.blur > 0)
      defs.push(
        `<filter id="${rowId}-blur" x="-50%" y="-100%" width="200%" height="300%"><feGaussianBlur stdDeviation="${row.blur}"/></filter>`,
      );
    rows.push(
      `<rect x="0" y="${row.y}" width="${pattern.width}" height="${row.height}" fill="url(#${rowId})" opacity="${pathOnly ? 1 : row.opacity}"${!pathOnly && row.blur > 0 ? ` filter="url(#${rowId}-blur)"` : ''}/>`,
    );
  }
  return `<defs>${defs.join('')}</defs>${rows.join('')}`;
}
