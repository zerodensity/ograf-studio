import type { TextPaintMeasurement, TextSampleBounds } from '@ograf-editor/scene-model';
import {
  selfStyledCapture,
  selfStyledCaptureObstacle,
} from '@ograf-editor/ograf-runtime/src/selfStyledCapture';

type Bounds = TextSampleBounds | null;
type ClipOwner = NonNullable<TextPaintMeasurement['clippingOwners']>[number];

/** Inspect the actual alpha plane. A tall font line box alone does not establish a crop. */
export function inkBounds(
  pixels: Uint8ClampedArray,
  width: number,
  offsetX: number,
  offsetY: number,
): Bounds {
  let left = width,
    right = -1,
    top = Infinity,
    bottom = -1;
  for (let i = 3; i < pixels.length; i += 4) {
    if (!pixels[i]) continue;
    const pixel = (i - 3) / 4;
    const x = pixel % width,
      y = Math.floor(pixel / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return right < 0
    ? null
    : {
        x: offsetX + left,
        y: offsetY + top,
        width: right - left + 1,
        height: bottom - top + 1,
      };
}

export function clippedInkEdges(ink: Bounds, visible: Bounds) {
  const edges: NonNullable<TextPaintMeasurement['clippedEdges']> = [];
  if (!ink) return edges;
  if (!visible || visible.x > ink.x) edges.push('left');
  if (!visible || visible.y > ink.y) edges.push('top');
  if (!visible || visible.x + visible.width < ink.x + ink.width) edges.push('right');
  if (!visible || visible.y + visible.height < ink.y + ink.height) edges.push('bottom');
  return edges;
}

function losesInk(before: Uint8ClampedArray, after: Uint8ClampedArray): boolean {
  for (let i = 3; i < before.length; i += 4) {
    if (before[i]! > after[i]! + 1) return true;
  }
  return false;
}

export async function measureTextPaint(
  host: HTMLElement,
  content: HTMLElement,
  offset: number,
  padding: number,
  fontEmbedCSS: string,
  crop: boolean,
  parentId?: string,
  maskSourceId?: string,
): Promise<TextPaintMeasurement> {
  const range = document.createRange();
  range.selectNodeContents(content);
  const rect = range.getBoundingClientRect();
  const layoutBounds =
    rect.width || rect.height
      ? { x: rect.x - offset, y: rect.y, width: rect.width, height: rect.height }
      : null;
  const box = host.getBoundingClientRect();
  const left = Math.floor(
    Math.min(box.left, layoutBounds ? rect.left : box.left) - offset - padding,
  );
  const top = Math.floor(Math.min(box.top, layoutBounds ? rect.top : box.top) - padding);
  const width =
    Math.ceil(Math.max(box.right, layoutBounds ? rect.right : box.right) - offset + padding) - left;
  const height =
    Math.ceil(Math.max(box.bottom, layoutBounds ? rect.bottom : box.bottom) + padding) - top;
  const unknown = (message: string): TextPaintMeasurement => ({
    measurementStatus: 'unmeasured',
    measurementError: message,
    layoutBounds,
  });
  if (!width || !height || width > 16384 || height > 16384 || width * height > 16_777_216)
    return unknown('Text exceeds the browser measurement surface.');
  const wrapper = document.createElement('div');
  Object.assign(wrapper.style, {
    position: 'relative',
    width: width + 'px',
    height: height + 'px',
  });
  const clone = host.cloneNode(true) as HTMLElement;
  Object.assign(clone.style, { position: 'absolute', left: -left + 'px', top: -top + 'px' });
  wrapper.append(clone);
  const text = (clone.querySelector<HTMLElement>('[data-ograf-shader-base]') ?? clone)
    .firstElementChild as HTMLElement;
  const obstacle = selfStyledCaptureObstacle(wrapper);
  if (obstacle) return unknown('Cannot measure text with ' + obstacle + '.');
  const draw = selfStyledCapture(wrapper, {
    width,
    height,
    canvasWidth: width,
    canvasHeight: height,
    style: {},
    fontEmbedCSS,
  });
  const sample = async () => {
    const canvas = await draw();
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('The browser could not measure the text pixels.');
    try {
      return context.getImageData(0, 0, width, height).data;
    } finally {
      canvas.width = canvas.height = 0;
    }
  };
  const own = {
    overflow: text.style.overflow,
    clipPath: text.style.clipPath,
    textOverflow: text.style.textOverflow,
  };
  const surface = clone.style.clipPath;
  const mask = clone.style.maskImage;
  const maskId = clone.dataset.ografLayerMaskId;
  Object.assign(text.style, { overflow: 'visible', clipPath: 'none', textOverflow: 'clip' });
  clone.style.clipPath = 'none';
  clone.style.maskImage = 'none';
  delete clone.dataset.ografLayerMaskId;
  try {
    let previous = await sample();
    const ink = inkBounds(previous, width, left, top);
    const owners: ClipOwner[] = [];
    const compare = async (owner: ClipOwner) => {
      const next = await sample();
      if (losesInk(previous, next)) owners.push(owner);
      previous = next;
    };
    if (
      ink &&
      (own.overflow === 'hidden' || own.overflow === 'clip' || own.textOverflow === 'ellipsis')
    ) {
      Object.assign(text.style, { overflow: own.overflow, textOverflow: own.textOverflow });
      await compare('own-box');
    }
    if (ink && own.clipPath && own.clipPath !== 'none') {
      text.style.clipPath = own.clipPath;
      await compare(crop ? 'crop' : 'reveal');
    }
    if (ink && parentId && surface && surface !== 'none') {
      clone.style.clipPath = surface;
      await compare('parent');
    }
    if (ink && mask && mask !== 'none') {
      clone.style.maskImage = mask;
      if (maskId) clone.dataset.ografLayerMaskId = maskId;
      await compare('mask');
    }
    const visible = inkBounds(previous, width, left, top);
    const clipId = owners.includes('parent')
      ? parentId
      : owners.includes('mask')
        ? maskSourceId
        : undefined;
    return {
      measurementStatus: 'measured',
      layoutBounds,
      inkBounds: ink,
      visibleBounds: visible,
      inkClipped: owners.length > 0,
      clippedEdges: clippedInkEdges(ink, visible),
      clippingOwners: owners,
      ...(clipId ? { clippingLayerId: clipId } : {}),
    };
  } catch (error) {
    return unknown(error instanceof Error ? error.message : String(error));
  }
}
