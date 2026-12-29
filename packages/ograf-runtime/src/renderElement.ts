import { hasTextAnimation } from '@ograf-editor/scene-model';
import {
  editablePathBounds,
  getPaintAtFrame,
  pathStretchSlices,
  getStrokeWidthAtFrame,
  cornerRadiiToCss,
  hasElementShaderPaint,
  textPathCompatibilityErrors,
  isGradientPaint,
  LOTTIE_READY_TIMEOUT_MS,
  lottiePlayerFrameAtTime,
  imageSequenceFrameIndex,
  paintToCss,
  type Element,
  type LayerAnimationTracks,
  type LayerTransform,
  type Paint,
  type CompiledChartMarkAnimations,
  type LayerEffects,
} from '@ograf-editor/scene-model';
import type { CompiledGraphicDescriptor, CompiledLayer } from '@ograf-editor/ograf-types';
import {
  resolveVisualRuleEffects,
  resolveVisualRuleElement,
  type RuntimeVisualRuleEffect,
} from './runtimeVisualRules';
import { resolveLayerBindingEffects, resolveLayerBindingElement } from './runtimeBindings';
import type { RuntimeImageNameSources } from './runtimeImageNames';
import lottie, { type AnimationItem } from 'lottie-web/build/player/lottie_light_canvas.js';
import { mountPattern, applyPatternPaint } from './patternRendering';
import { disposeLayerEffects, waitForLayerEffectsReady, type GpuWork } from './effectCompositing';
import {
  waitForShadersReady,
  waitForShadersComplete,
  disposeShader,
  mountShader,
  renderShaderAtTime,
  updateShaderParameters,
} from './shaderRendering';
import { paintBackingSizeForLayer } from './mediaResolution';
import {
  disposeShaderPaintContent,
  mountShaderPaintContent,
  renderShaderPaintAtTime,
  shaderPaintBaseHost,
  shaderStrokePaddingForLayer,
  updateShaderPaintContent,
  waitForShaderPaintContentReady,
} from './shaderPaintRendering';
import {
  applyShaderPaintTracks,
  forgetShaderAnimationBase,
  rememberShaderAnimationBase,
} from './shaderAnimationRendering';
import {
  disposeMediaPaintContent,
  mediaPaintBaseHost,
  mountMediaPaintContent,
  renderMediaPaintAtTime,
  updateMediaPaintGeometry,
  updateMediaPaintContent,
  waitForMediaPaintContentReady,
} from './mediaPaintRendering';
import { hasElementMediaPaint } from '@ograf-editor/scene-model';
import {
  disposeCroppedImage,
  mountCroppedImage,
  refreshCroppedImages,
} from './sourceCropRendering';
import { resolveMediaTimelinePosition } from './mediaTimeline';
import {
  IMAGE_SEQUENCE_FRAME_ATTRIBUTE,
  type ImageSequenceFrameOptions,
} from './imageSequencePlayback';
import {
  disposeChart,
  applyChartPaintTracks,
  mountChart,
  renderChartAnimationAtFrame,
  setChartMarkAnimationFrame,
  updateMountedChart,
  waitForChartsReady,
  type RuntimeRendererPluginSnapshot,
} from './chartRendering';
import {
  applyTextAnimationGradient,
  measureTextAnimationLayout,
  mountTextAnimationContent,
  refreshTextAnimationGradient,
  renderTextAnimationAtFrame,
  setTextAnimationPrevious,
} from './textAnimationRendering';
import { applyTextClipMargins, getTextClipMargins } from './textClipMargins';
import {
  applyTextSizing,
  notifyTextFitStatus,
  textLayoutSize,
  usesTextSizing,
} from './textFitting';
import { rememberBackdropElement } from './backdropEffectRendering';
import { prepareModifierTextElement } from './modifierTextRendering';
import type { DecodedImage } from './decodedImage';
import {
  disposeTextCrawl,
  mountTextCrawl,
  renderTextCrawlAtTime,
  textCrawlPaintTargets,
} from './textCrawlRendering';
import { normalizeClockTimerSettings } from '@ograf-editor/scene-model';
import {
  disposeTicker,
  mountTicker,
  renderTickerAtTime,
  updateTicker,
  waitForTickersReady,
  setTickerDeterministicRendering,
  tickerReadinessScope,
} from './tickerRendering';
import {
  clockTimerTextAnimationAtTime,
  clockTimerStateAtTime,
  resolveClockTimerText,
} from './clockTimerRuntime';

interface MountedTextFit {
  content?: HTMLElement;
  observer?: ResizeObserver;
  fontSet?: FontFaceSet;
  onFontsLoaded?: () => void;
  probe?: HTMLElement;
  inputs?: {
    width: number;
    height: number;
    stroke: number;
    document: Document;
    fontStatus: FontFaceSetLoadStatus | undefined;
  };
}

const textFits = new WeakMap<HTMLElement, MountedTextFit>();
const textFitCallbacks = new WeakMap<HTMLElement, () => void>();
const basePaintCache = new WeakMap<HTMLElement, { serialized: string; paint: Paint }>();
const clockContentOptions = new WeakMap<HTMLElement, ElementContentRenderOptions>();
interface MountedLottie {
  container: HTMLElement;
  element: Extract<Element, { type: 'lottie' }>;
  animation: AnimationItem;
  canvas: HTMLCanvasElement;
  requestedWidth: number;
  requestedHeight: number;
  baseWidth: number;
  baseHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  dpr: number;
  observer?: ResizeObserver;
  ownerWindow?: Window;
  onWindowResize?: () => void;
  desiredFrame: number;
  deterministic: boolean;
  ready: boolean;
  settled: boolean;
  readiness: Promise<void>;
  resolveReadiness: () => void;
  error?: Error;
  timeout?: ReturnType<typeof setTimeout>;
  removeListeners: Array<() => void>;
}

const lottieAnimations = new WeakMap<HTMLElement, MountedLottie>();
export const MAX_LOTTIE_BACKING_AXIS = 8_192;
export const MAX_LOTTIE_BACKING_PIXELS = 16_777_216;

interface LottieSizedLayer {
  keyframes: ReadonlyArray<{ transform: { width: number; height: number } }>;
  animationTracks: Partial<Record<'width' | 'height', ReadonlyArray<{ value: number }>>>;
  loop?: {
    tracks: Partial<Record<'width' | 'height', ReadonlyArray<{ value: number }>>>;
  } | null;
}

export interface ElementContentRenderOptions {
  deterministicChart?: boolean;
  timestampMs?: number;
  tickerUpdateContext?: 'authoring' | 'playout';
  tickerAuthoringPaused?: boolean;
  lottieBackingSize?: { width: number; height: number };
  shaderBackingSize?: { width: number; height: number };
  /** Output pixels per authored pixel, excluding any editor view zoom. */
  mediaOutputScale?: { width: number; height: number };
  shaderStrokePadding?: number;
  requiresImageAlpha?: boolean;
  frameRate?: number;
  rendererPlugins?: readonly RuntimeRendererPluginSnapshot[] | undefined;
  chartMarkAnimations?: CompiledChartMarkAnimations | undefined;
  /** An image already loaded and decoded for this source, used instead of fetching it again. */
  stagedImage?: DecodedImage | undefined;
}

export function compiledLayerContentOptions(
  descriptor: Pick<CompiledGraphicDescriptor, 'frameRate' | 'rendererPlugins'>,
  layer: CompiledLayer,
  element = layer.element,
): ElementContentRenderOptions {
  return {
    frameRate: descriptor.frameRate,
    rendererPlugins: descriptor.rendererPlugins,
    chartMarkAnimations: layer.chartMarkAnimations,
    ...(element.type === 'lottie' ? { lottieBackingSize: lottieBackingSizeForLayer(layer) } : {}),
    ...(hasElementShaderPaint(element) || hasElementMediaPaint(element)
      ? {
          shaderBackingSize: paintBackingSizeForLayer(layer, element),
          shaderStrokePadding: shaderStrokePaddingForLayer(layer),
        }
      : {}),
  };
}

function constrainLottieBackingSize(
  size: { width: number; height: number },
  dpr = 1,
): { width: number; height: number } {
  const safeDpr = Math.max(1, Number.isFinite(dpr) ? dpr : 1);
  const physicalWidth = size.width * safeDpr;
  const physicalHeight = size.height * safeDpr;
  const scale = Math.min(
    1,
    MAX_LOTTIE_BACKING_AXIS / physicalWidth,
    MAX_LOTTIE_BACKING_AXIS / physicalHeight,
    Math.sqrt(MAX_LOTTIE_BACKING_PIXELS / (physicalWidth * physicalHeight)),
  );
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
}

/** Maximum authored Lottie box, used to avoid upscaling a backing created at a collapsed key. */
export function lottieBackingSizeForLayer(layer: LottieSizedLayer): {
  width: number;
  height: number;
} {
  const maximum = (property: 'width' | 'height') => {
    const values = [
      ...layer.keyframes.map((keyframe) => keyframe.transform[property]),
      ...(layer.animationTracks[property] ?? []).map((keyframe) => keyframe.value),
      ...(layer.loop?.tracks[property] ?? []).map((keyframe) => keyframe.value),
    ].filter((value) => Number.isFinite(value) && value > 0);
    return Math.max(1, Math.ceil(Math.max(1, ...values)));
  };
  return constrainLottieBackingSize({ width: maximum('width'), height: maximum('height') });
}

function positiveCanvasDimension(...values: unknown[]): number {
  const value = values.find(
    (candidate) => typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0,
  );
  return Math.max(1, Math.round(typeof value === 'number' ? value : 1));
}

function inlinePixelDimension(value: string): number | undefined {
  if (!value.trim().endsWith('px')) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function lottieCanvasSize(
  container: HTMLElement,
  animationData: NonNullable<Extract<Element, { type: 'lottie' }>['animationData']>,
  preferred?: { width: number; height: number },
): { width: number; height: number } {
  const rect = container.isConnected ? container.getBoundingClientRect() : undefined;
  return {
    width: positiveCanvasDimension(
      preferred?.width,
      container.clientWidth,
      inlinePixelDimension(container.style.width),
      rect?.width,
      animationData.w,
    ),
    height: positiveCanvasDimension(
      preferred?.height,
      container.clientHeight,
      inlinePixelDimension(container.style.height),
      rect?.height,
      animationData.h,
    ),
  };
}

function positionLottieCanvas(container: HTMLElement, mounted: MountedLottie): void {
  const rect = container.isConnected ? container.getBoundingClientRect() : undefined;
  const targetWidth = positiveCanvasDimension(
    container.clientWidth,
    inlinePixelDimension(container.style.width),
    rect?.width,
    mounted.baseWidth,
  );
  const targetHeight = positiveCanvasDimension(
    container.clientHeight,
    inlinePixelDimension(container.style.height),
    rect?.height,
    mounted.baseHeight,
  );
  const basePaintScale = Math.min(
    mounted.baseWidth / mounted.sourceWidth,
    mounted.baseHeight / mounted.sourceHeight,
  );
  const targetPaintScale = Math.min(
    targetWidth / mounted.sourceWidth,
    targetHeight / mounted.sourceHeight,
  );
  const presentationScale = targetPaintScale / basePaintScale;
  const basePaintX = (mounted.baseWidth - mounted.sourceWidth * basePaintScale) / 2;
  const basePaintY = (mounted.baseHeight - mounted.sourceHeight * basePaintScale) / 2;
  const targetPaintX = (targetWidth - mounted.sourceWidth * targetPaintScale) / 2;
  const targetPaintY = (targetHeight - mounted.sourceHeight * targetPaintScale) / 2;
  mounted.canvas.style.width = `${mounted.baseWidth * presentationScale}px`;
  mounted.canvas.style.height = `${mounted.baseHeight * presentationScale}px`;
  mounted.canvas.style.left = `${targetPaintX - basePaintX * presentationScale}px`;
  mounted.canvas.style.top = `${targetPaintY - basePaintY * presentationScale}px`;
}

async function decodeEmbeddedLottieImages(
  animationData: NonNullable<Extract<Element, { type: 'lottie' }>['animationData']>,
  document: Document,
): Promise<void> {
  const assets = Array.isArray(animationData.assets) ? animationData.assets : [];
  const sources = new Map<string, string>();
  for (const asset of assets) {
    if (!asset || typeof asset !== 'object' || Array.isArray(asset)) continue;
    const source = 'p' in asset && typeof asset.p === 'string' ? asset.p : '';
    if (!source.startsWith('data:image/')) continue;
    const label = 'id' in asset && typeof asset.id === 'string' ? asset.id : 'embedded image';
    sources.set(source, label);
  }
  const ImageConstructor = document.defaultView?.Image;
  if (!ImageConstructor) {
    if (sources.size > 0) {
      throw new Error('This browser cannot decode embedded Lottie image assets.');
    }
    return;
  }
  await Promise.all(
    [...sources].map(
      ([source, label]) =>
        new Promise<void>((resolve, reject) => {
          const image = new ImageConstructor();
          image.decoding = 'async';
          image.addEventListener(
            'load',
            () => {
              if (image.naturalWidth > 0 && image.naturalHeight > 0) resolve();
              else reject(new Error(`Embedded Lottie image asset "${label}" has no decoded size.`));
            },
            { once: true },
          );
          image.addEventListener(
            'error',
            () => reject(new Error(`Embedded Lottie image asset "${label}" could not be decoded.`)),
            { once: true },
          );
          image.src = source;
        }),
    ),
  );
}

function renderMountedLottieFrame(mounted: MountedLottie): void {
  if (mounted.error) throw mounted.error;
  if (!mounted.ready) return;
  mounted.animation.goToAndStop(mounted.desiredFrame, true);
  if (mounted.error) throw mounted.error;
}

function remountMountedLottie(mounted: MountedLottie): MountedLottie | undefined {
  const desiredFrame = mounted.desiredFrame;
  const deterministic = mounted.deterministic;
  const backingSize = { width: mounted.requestedWidth, height: mounted.requestedHeight };
  renderElementContent(mounted.container, mounted.element, 0, {
    lottieBackingSize: backingSize,
  });
  const replacement = lottieAnimations.get(mounted.container);
  if (!replacement) return undefined;
  replacement.deterministic = deterministic;
  replacement.desiredFrame = desiredFrame;
  positionLottieCanvas(replacement.container, replacement);
  renderMountedLottieFrame(replacement);
  return replacement;
}

function settleLottieReadiness(mounted: MountedLottie): void {
  if (mounted.settled) return;
  mounted.settled = true;
  if (mounted.timeout !== undefined) clearTimeout(mounted.timeout);
  mounted.resolveReadiness();
}

function failMountedLottie(mounted: MountedLottie, message: string): void {
  mounted.error ??= new Error(message);
  settleLottieReadiness(mounted);
}

function mountedLottiesWithin(root: ParentNode): MountedLottie[] {
  const mounted: MountedLottie[] = [];
  if (root instanceof HTMLElement) {
    const own = lottieAnimations.get(root);
    if (own) mounted.push(own);
  }
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    const entry = lottieAnimations.get(element);
    if (entry) mounted.push(entry);
  }
  return mounted;
}

/**
 * Waits for embedded assets and surfaces shader compilation, context, and draw failures.
 *
 * `submitted` returns once every draw is handed to the GPU. That is all the page's own next paint
 * needs, because the browser holds a paint until the GPU has caught up with it. Only `completed`
 * also waits for the GPU's word that the frame is done, which is what reports a failed draw and
 * what a pixel readback must wait for; in Chrome that word arrives about 10 ms later.
 */
export async function waitForElementContentReady(
  root: ParentNode,
  gpuWork: GpuWork = 'completed',
): Promise<void> {
  await waitForTickersReady(root);
  root = tickerReadinessScope(root);
  refreshCroppedImages(root);
  const mounted = mountedLottiesWithin(root);
  await Promise.all(mounted.map((entry) => entry.readiness));
  const failure = mounted.find((entry) => entry.error)?.error;
  if (failure) throw failure;
  await waitForChartsReady(root);
  await waitForShaderPaintContentReady(root);
  await waitForMediaPaintContentReady(root);
  await waitForShadersReady(root);
  await waitForLayerEffectsReady(root, gpuWork);
  if (gpuWork === 'completed') await waitForShadersComplete(root);
  refreshCroppedImages(root);
}

/** Rebuilds Canvas state between changed frames for repeatable non-realtime seeks. */
export function setLottieDeterministicRendering(root: ParentNode, enabled: boolean): void {
  setTickerDeterministicRendering(root, enabled);
  for (const mounted of mountedLottiesWithin(root)) {
    if (enabled && !mounted.deterministic && mounted.ready) {
      const replacement = remountMountedLottie(mounted);
      if (replacement) replacement.deterministic = true;
      continue;
    }
    mounted.deterministic = enabled;
    if (enabled) renderMountedLottieFrame(mounted);
  }
}

/** Repositions fixed backings and rebuilds them when adoption/zoom changes the rendering DPR. */
export function refreshLottiePresentation(root: ParentNode): void {
  for (const mounted of mountedLottiesWithin(root)) {
    const ownerWindow = mounted.container.ownerDocument.defaultView ?? undefined;
    const currentDpr = Math.max(1, ownerWindow?.devicePixelRatio ?? 1);
    if (ownerWindow !== mounted.ownerWindow || Math.abs(currentDpr - mounted.dpr) > 1e-6) {
      remountMountedLottie(mounted);
    } else {
      positionLottieCanvas(mounted.container, mounted);
    }
  }
}

/** Legacy default retained for migrated projects; each text element now carries an absolute floor. */
export const SHRINK_TO_FIT_MIN_RATIO = 0.5;

export interface FittedFontSizeResult {
  fontSize: number;
  ratio: number;
  degenerate: boolean;
}

export interface TextSqueezeScale {
  scaleX: number;
  scaleY: number;
  degenerate: boolean;
}

export function calculateTextSqueezeScale(options: {
  boxWidth: number;
  boxHeight: number;
  naturalWidth: number;
  naturalHeight: number;
}): TextSqueezeScale {
  const naturalWidth = Math.max(0.1, options.naturalWidth);
  const naturalHeight = Math.max(0.1, options.naturalHeight);
  const boxWidth = Math.max(0, options.boxWidth);
  const boxHeight = Math.max(0, options.boxHeight);
  return {
    scaleX: boxWidth / naturalWidth,
    scaleY: boxHeight / naturalHeight,
    degenerate: boxWidth <= 0 || boxHeight <= 0,
  };
}

export function findFittedFontSize(options: {
  mode: 'shrink-to-fit' | 'fit-to-width';
  authoredFontSize: number;
  minFontSize: number;
  fits: (fontSize: number) => boolean;
}): FittedFontSizeResult {
  const authored = Math.max(0.1, options.authoredFontSize);
  const floor =
    options.mode === 'shrink-to-fit' ? Math.min(authored, Math.max(1, options.minFontSize)) : 0.1;
  const rounded = (value: number) => Math.max(0.1, Math.floor(value * 10) / 10);
  if (!options.fits(floor)) {
    const fontSize = rounded(floor);
    return { fontSize, ratio: fontSize / authored, degenerate: true };
  }
  // Most live labels and prices already fit at their designed size. Each probe can force
  // browser layout. Preserve the original 16-step quantization with arithmetic alone when
  // both bounds fit, including its just-below-authored result at exact decimal boundaries.
  if (options.mode === 'shrink-to-fit' && authored > floor && options.fits(authored)) {
    let fitted = floor;
    for (let iteration = 0; iteration < 16; iteration++) fitted = (fitted + authored) / 2;
    const fontSize = rounded(fitted);
    return { fontSize, ratio: fontSize / authored, degenerate: false };
  }

  let lower = floor;
  let upper = Math.max(floor, authored);
  if (options.mode === 'fit-to-width' && options.fits(upper)) {
    lower = upper;
    while (upper < 16_384) {
      const candidate = Math.min(16_384, upper * 2);
      if (options.fits(candidate)) {
        lower = candidate;
        upper = candidate;
        if (candidate === 16_384) break;
      } else {
        upper = candidate;
        break;
      }
    }
  }

  if (lower !== upper) {
    for (let iteration = 0; iteration < 16; iteration++) {
      const candidate = (lower + upper) / 2;
      if (options.fits(candidate)) lower = candidate;
      else upper = candidate;
    }
  }
  const fontSize = rounded(lower);
  return { fontSize, ratio: fontSize / authored, degenerate: false };
}

/** Disconnects text-fitting observation before a renderer discards a content host. */
export function disposeElementContent(container: HTMLElement): void {
  disposeTicker(container);
  disposeTextCrawl(container);
  disposeCroppedImage(container);
  if (typeof container.querySelectorAll === 'function') {
    for (const audio of container.querySelectorAll('audio')) audio.pause();
  }
  disposeLayerEffects(container);
  disposeChart(container);
  forgetShaderAnimationBase(container);
  disposeShaderPaintContent(container);
  disposeMediaPaintContent(container);
  disposeShader(container);
  const mountedLottie = lottieAnimations.get(container);
  if (mountedLottie) {
    if (!mountedLottie.settled) {
      failMountedLottie(mountedLottie, 'Lottie playback was disposed before it became ready.');
    }
    for (const removeListener of mountedLottie.removeListeners) removeListener();
    mountedLottie.observer?.disconnect();
    mountedLottie.ownerWindow?.removeEventListener('resize', mountedLottie.onWindowResize!);
    mountedLottie.animation.destroy();
  }
  lottieAnimations.delete(container);
  const mountedFit = textFits.get(container);
  if (mountedFit?.content?.dataset.ografFitOverflow === 'true')
    queueMicrotask(() => notifyTextFitStatus(container));
  mountedFit?.observer?.disconnect();
  if (mountedFit?.fontSet && mountedFit.onFontsLoaded) {
    mountedFit.fontSet.removeEventListener('loadingdone', mountedFit.onFontsLoaded);
  }
  mountedFit?.probe?.remove();
  textFits.delete(container);
  textFitCallbacks.delete(container);
  basePaintCache.delete(container);
  container.replaceChildren();
  delete container.dataset.ografBasePaint;
}

function rememberPaint(container: HTMLElement, paint: Paint): void {
  container.dataset.ografBasePaint = JSON.stringify(paint);
}

const pathStrokes = new WeakMap<HTMLElement, { nodes: SVGPathElement[]; color: string }>();

/** Re-evaluates paint and stroke tracks against the current authored/data-bound element. */
export function applyAnimatedPaint(
  container: HTMLElement,
  tracks: LayerAnimationTracks,
  frame: number,
  fitLayoutChanged = true,
  transform?: LayerTransform,
): void {
  const directChild = container.firstElementChild as HTMLElement | null;
  const outerHost = directChild?.classList?.contains('layer-content-host')
    ? directChild
    : container;
  if (transform)
    updateMediaPaintGeometry(outerHost, transform, Math.max(0, tracks.scale?.[0]?.value ?? 1));
  applyShaderPaintTracks(outerHost, tracks, frame);
  if (applyPatternPaint(container, tracks, frame, transform)) return;
  const renderHost = shaderPaintBaseHost(outerHost) ?? mediaPaintBaseHost(outerHost) ?? outerHost;
  if (applyChartPaintTracks(renderHost, tracks, frame)) return;
  const serialized = renderHost.dataset?.ografBasePaint;
  const content = renderHost.firstElementChild as HTMLElement | null;
  if (!content) return;
  if (serialized) {
    let cached = basePaintCache.get(renderHost);
    if (cached?.serialized !== serialized) {
      cached = { serialized, paint: JSON.parse(serialized) as Paint };
      basePaintCache.set(renderHost, cached);
    }
    const { paint } = cached;
    const sampledPaint = getPaintAtFrame(paint, tracks, frame);
    const background = paintToCss(sampledPaint);
    for (const fillHost of textCrawlPaintTargets(renderHost) ?? [
      content.querySelector<HTMLElement>('[data-ograf-path-fill]') ?? content,
    ]) {
      // The background shorthand resets background-clip, turning gradient text into a filled box.
      if (isGradientPaint(paint)) {
        if (
          !applyTextAnimationGradient(
            fillHost,
            background,
            isGradientPaint(sampledPaint) ? sampledPaint : undefined,
          )
        )
          fillHost.style.backgroundImage = background;
      } else fillHost.style.background = background;
    }
  }
  const strokeTrack = tracks.strokeWidth ?? [];
  if (strokeTrack.length > 0) {
    const fallback = strokeTrack[0]?.value ?? 0;
    const width = getStrokeWidthAtFrame(strokeTrack, frame, fallback);
    const pathStroke = pathStrokes.get(content);
    if (pathStroke) {
      const value = String(width);
      for (const path of pathStroke.nodes) {
        if (path.getAttribute('stroke-width') === value) continue;
        path.setAttribute('stroke', width > 0 ? pathStroke.color : 'none');
        path.setAttribute('stroke-width', value);
      }
      return;
    }
    const strokeWidth = `${width}px`;
    const strokeChanged = content.style.webkitTextStrokeWidth !== strokeWidth;
    if (strokeChanged) content.style.webkitTextStrokeWidth = strokeWidth;
    if (content.style.paintOrder !== 'stroke fill') content.style.paintOrder = 'stroke fill';
    for (const copy of textCrawlPaintTargets(renderHost) ?? []) {
      copy.style.webkitTextStrokeWidth = content.style.webkitTextStrokeWidth;
      copy.style.paintOrder = 'stroke fill';
    }
    const fit = textFits.get(renderHost);
    // A known size or visibility change still refits synchronously, including on exact seeks.
    // Other hosts keep the synchronous path unless they can prove the layout is unchanged.
    if (
      fitLayoutChanged ||
      strokeChanged ||
      !fit?.observer ||
      fit.inputs?.document !== renderHost.ownerDocument ||
      fit.inputs?.fontStatus !== renderHost.ownerDocument.fonts?.status
    ) {
      textFitCallbacks.get(renderHost)?.();
    }
  }
}

export function applyTextStrokeStyle(
  style: CSSStyleDeclaration,
  strokeColor: string,
  strokeWidth: number,
): void {
  style.webkitTextStrokeColor = strokeColor;
  style.webkitTextStrokeWidth = `${Math.max(0, strokeWidth)}px`;
  style.paintOrder = 'stroke fill';
}

function applyContentBaseStyle(el: HTMLElement | SVGElement): void {
  el.style.width = '100%';
  el.style.height = '100%';
  el.style.boxSizing = 'border-box';
  el.style.pointerEvents = 'none';
  el.style.userSelect = 'none';
}

/**
 * Vanilla-DOM equivalent of the editor's LayerNode content rendering — no framework at runtime.
 * `frameIndex` only matters for `image-sequence` (which frame of the flipbook to show). Lottie is
 * mounted paused at its in-point and is subsequently driven by `renderAnimatedElementAtTime`.
 */
export function renderElementContent(
  container: HTMLElement,
  element: Element,
  frameIndex = 0,
  options: ElementContentRenderOptions = {},
): void {
  if (element.type === 'text' && element.clock) {
    clockContentOptions.set(container, options);
    element = resolveClockTimerText(
      element,
      clockTimerStateAtTime(
        normalizeClockTimerSettings(element.clock),
        (frameIndex * 1000) / Math.max(1, options.frameRate ?? 25),
      ).valueMs,
    );
  }
  rememberBackdropElement(container, element);
  if (options.frameRate !== undefined) {
    container.dataset.ografFrameRate = String(Math.max(1, options.frameRate));
  }
  if (element.type === 'ticker' && updateTicker(container, element, options)) {
    container.dataset.ografRenderedElement = JSON.stringify(element);
    return;
  }
  if (element.type === 'chart' && updateMountedChart(container, element, options)) {
    container.dataset.ografRenderedElement = JSON.stringify(element);
    return;
  }
  const shaderFill = element.type !== 'shader' && hasElementShaderPaint(element);
  const mediaFill = element.type !== 'shader' && hasElementMediaPaint(element);
  if (mediaFill && updateMediaPaintContent(container, element, options)) {
    container.dataset.ografRenderedElement = JSON.stringify(element);
    return;
  }
  if (shaderFill && updateShaderPaintContent(container, element, options)) {
    rememberShaderAnimationBase(container, element);
    container.dataset.ografRenderedElement = JSON.stringify(element);
    return;
  }
  if (
    element.type === 'shader' &&
    updateShaderParameters(container, element, options.shaderBackingSize)
  ) {
    rememberShaderAnimationBase(container, element);
    container.dataset.ografRenderedElement = JSON.stringify(element);
    return;
  }
  const auxiliaryChildren = [...container.children].filter(
    (child) => child.getAttribute('data-ograf-runtime-auxiliary') === 'true',
  );
  const previousContent = [...container.children].find(
    (child) => child.getAttribute('data-ograf-runtime-auxiliary') !== 'true',
  ) as HTMLElement | SVGElement | undefined;
  // A shader effect keeps the content at opacity 0 while its output stands in. It gives back the
  // authored value when disposed, and only that may carry over: the next stack would take a copied
  // 0 as authored and capture an invisible picture.
  disposeLayerEffects(container);
  const previousContentOpacity = previousContent?.style.opacity ?? '';
  disposeElementContent(container);
  container.dataset.ografRenderedElement = JSON.stringify(element);
  rememberShaderAnimationBase(container, element);
  if (mediaFill) {
    mountMediaPaintContent(container, element, options, {
      render: (host, base, baseOptions) =>
        renderElementContent(host, base, frameIndex, baseOptions),
      renderAtTime: renderAnimatedElementAtTime,
      ready: waitForElementContentReady,
      refreshLayout: (host) => textFitCallbacks.get(host)?.(),
      dispose: disposeElementContent,
    });
  } else if (shaderFill) {
    mountShaderPaintContent(container, element, options, {
      render: (host, base, baseOptions) =>
        renderElementContent(host, base, frameIndex, baseOptions),
      renderAtTime: renderAnimatedElementAtTime,
      ready: waitForElementContentReady,
      refreshLayout: (host) => textFitCallbacks.get(host)?.(),
      dispose: disposeElementContent,
    });
  } else
    switch (element.type) {
      case 'ticker': {
        mountTicker(container, element, options, {
          render: (host, item, itemOptions) =>
            renderElementContent(host, item, frameIndex, itemOptions),
          renderAtTime: renderAnimatedElementAtTime,
          ready: waitForElementContentReady,
          dispose: disposeElementContent,
          deterministic: setLottieDeterministicRendering,
        });
        break;
      }
      case 'shader': {
        mountShader(container, element, options.shaderBackingSize);
        break;
      }
      case 'pattern': {
        mountPattern(container, element);
        break;
      }
      case 'chart': {
        mountChart(container, element, options);
        break;
      }
      case 'rectangle': {
        const content = document.createElement('div');
        applyContentBaseStyle(content);
        content.style.background = paintToCss(element.fill);
        rememberPaint(container, element.fill);
        content.style.borderRadius = cornerRadiiToCss(element.borderRadius);
        if (element.strokeWidth > 0) {
          content.style.border = `${element.strokeWidth}px solid ${element.strokeColor}`;
        }
        container.appendChild(content);
        break;
      }
      case 'ellipse': {
        const content = document.createElement('div');
        applyContentBaseStyle(content);
        content.style.background = paintToCss(element.fill);
        rememberPaint(container, element.fill);
        content.style.borderRadius = '50%';
        if (element.strokeWidth > 0) {
          content.style.border = `${element.strokeWidth}px solid ${element.strokeColor}`;
        }
        container.appendChild(content);
        break;
      }
      case 'text': {
        const content = document.createElement('div');
        content.dataset.ografModifierText = 'true';
        content.dataset.ografTextBaseline = String(element.baselineShift);
        applyContentBaseStyle(content);
        const fill = element.fill ?? element.color;
        content.style.color = typeof fill === 'string' ? fill : 'transparent';
        if (isGradientPaint(fill)) {
          content.style.background = paintToCss(fill);
          content.style.backgroundClip = 'text';
          content.style.webkitBackgroundClip = 'text';
          rememberPaint(container, fill);
        }
        applyTextStrokeStyle(content.style, element.strokeColor, element.strokeWidth);
        content.style.fontFamily = element.fontFamily;
        content.style.fontSize = `${element.fontSize}px`;
        content.style.fontWeight = String(element.fontWeight);
        content.style.textAlign = element.textAlign;
        content.style.letterSpacing = `${element.letterSpacing}px`;
        content.style.textTransform = element.textTransform;
        content.dir = element.direction;
        if (element.language.trim()) content.lang = element.language.trim();
        const sizing = usesTextSizing(element);
        const fitMode = sizing ? 'text-sizing' : element.autoFit;
        const intrinsic = sizing || (fitMode === 'squeeze' && !element.crawl);
        const clipMargins = getTextClipMargins(element);
        content.style.display = intrinsic ? 'block' : 'flex';
        content.style.flexDirection = intrinsic ? '' : 'column';
        content.style.justifyContent = intrinsic
          ? ''
          : element.verticalAlign === 'middle'
            ? 'center'
            : element.verticalAlign === 'bottom'
              ? 'flex-end'
              : 'flex-start';
        content.style.transform = intrinsic ? 'none' : `translateY(${element.baselineShift}px)`;
        content.style.whiteSpace = sizing
          ? element.autoFit === 'shrink-to-fit' && element.textSizing?.wrap
            ? 'pre-wrap'
            : 'pre'
          : fitMode === 'auto-size' || fitMode === 'fit-to-width' || fitMode === 'squeeze'
            ? 'pre'
            : element.overflowPolicy === 'ellipsis'
              ? 'nowrap'
              : 'pre-wrap';
        // Shrink-to-fit changes glyph size, not the authored line grid. Keeping the line height in
        // pixels prevents subsequent lines/baselines from moving vertically as longer data forces a
        // smaller fitted font. Other modes retain normal proportional line-height behavior.
        content.style.lineHeight =
          fitMode === 'shrink-to-fit'
            ? `${element.fontSize * element.lineHeight}px`
            : String(element.lineHeight);
        content.style.overflow =
          element.autoFit === 'shrink-to-fit' ||
          element.autoFit === 'fit-to-width' ||
          element.autoFit === 'squeeze' ||
          element.overflowPolicy !== 'visible'
            ? 'hidden'
            : 'visible';
        content.style.textOverflow =
          !sizing && element.overflowPolicy === 'ellipsis' ? 'ellipsis' : 'clip';
        if (intrinsic) {
          Object.assign(content.style, {
            position: 'absolute',
            left: '0',
            top: '0',
            width: 'max-content',
            height: 'max-content',
            minWidth: sizing ? 'min-content' : '1px',
            minHeight: '1px',
            maxWidth: 'none',
            maxHeight: 'none',
            transformOrigin: '0 0',
            overflow: 'visible',
          });
        } else if (clipMargins) applyTextClipMargins(content.style, clipMargins);
        if (hasTextAnimation(element)) {
          mountTextAnimationContent(content, element);
        } else if (element.runs.length > 0) {
          // The outer column flexbox owns vertical alignment. Keep all styled runs in one
          // inline formatting context so a color/font boundary does not become a new row.
          const flow = document.createElement('span');
          flow.dataset.ografRichTextFlow = 'true';
          flow.style.display = 'block';
          flow.style.width = '100%';
          flow.style.flexShrink = '0';
          for (const run of element.runs) {
            const span = document.createElement('span');
            span.textContent = run.text;
            span.style.fontSize = 'inherit';
            if (run.color) span.style.color = run.color;
            if (run.fontWeight !== undefined) span.style.fontWeight = String(run.fontWeight);
            if (run.fontStyle) span.style.fontStyle = run.fontStyle;
            if (run.fontFamily) span.style.fontFamily = run.fontFamily;
            flow.appendChild(span);
          }
          content.appendChild(flow);
        } else content.textContent = element.content;
        container.appendChild(content);
        if (isGradientPaint(fill)) applyTextAnimationGradient(content, paintToCss(fill), fill);
        renderTextAnimationAtFrame(container, element, frameIndex);
        if (element.crawl) {
          mountTextCrawl(container, content, element);
          renderTextAnimationAtFrame(container, element, frameIndex);
        }
        if (
          !element.crawl &&
          (fitMode === 'text-sizing' ||
            fitMode === 'shrink-to-fit' ||
            fitMode === 'fit-to-width' ||
            fitMode === 'squeeze')
        ) {
          const mounted: MountedTextFit = sizing ? { content } : {};
          if (fitMode === 'fit-to-width') {
            const probe = content.cloneNode(true) as HTMLElement;
            // Font fitting uses the completed layout, independent of the sampled entrance frame.
            for (const glyph of probe.querySelectorAll<HTMLElement>(
              '[data-ograf-text-segment], [data-ograf-text-segment-inner]',
            )) {
              glyph.style.transform = 'none';
              glyph.style.filter = 'none';
            }
            Object.assign(probe.style, {
              position: 'fixed',
              left: '-100000px',
              top: '0',
              visibility: 'hidden',
              pointerEvents: 'none',
              transform: 'none',
              zIndex: '-1',
            });
            (document.body ?? document.documentElement).appendChild(probe);
            mounted.probe = probe;
          }
          const fit = () => {
            if (textFitCallbacks.get(container) !== fit) return;
            const { width: boxWidth, height: boxHeight } = sizing
              ? textLayoutSize(container)
              : { width: container.clientWidth, height: container.clientHeight };
            if (!sizing && (boxWidth <= 0 || boxHeight <= 0)) return;
            const currentStrokeWidth = Number.parseFloat(content.style.webkitTextStrokeWidth);
            const strokeExpansion = Math.max(
              0,
              Number.isFinite(currentStrokeWidth) ? currentStrokeWidth : element.strokeWidth,
            );
            const owner = container.ownerDocument;
            const inputs = {
              width: boxWidth,
              height: boxHeight,
              stroke: strokeExpansion,
              document: owner,
              fontStatus: owner.fonts?.status,
            };
            const previous = mounted.inputs;
            // Compiled text retains a stroke-width track even at a constant zero. Its paint
            // pass calls this function every frame; only changed geometry, stroke or fonts
            // can require the binary search and synchronous browser text measurements.
            if (
              previous &&
              previous.width === inputs.width &&
              previous.height === inputs.height &&
              previous.stroke === inputs.stroke &&
              previous.document === inputs.document &&
              previous.fontStatus === inputs.fontStatus
            )
              return;
            if (fitMode === 'text-sizing') {
              // A hidden ancestor preserves the authored box but gives max-content text no
              // layout box. Leave the fit uncached until the first visible resize or paint.
              if (content.getClientRects().length === 0) return;
              applyTextSizing(
                content,
                element,
                { width: boxWidth, height: boxHeight },
                strokeExpansion,
              );
              mounted.inputs = inputs;
              return;
            }
            if (element.content.length === 0) {
              content.style.fontSize = `${element.fontSize}px`;
              content.style.transform = 'none';
              content.dataset.ografAppliedFontSize = String(element.fontSize);
              content.dataset.ografFitRatio = '1';
              content.dataset.ografFitDegenerate = 'false';
              mounted.inputs = inputs;
              return;
            }
            if (fitMode === 'squeeze') {
              content.style.transform = 'none';
              const result = measureTextAnimationLayout(content, () =>
                calculateTextSqueezeScale({
                  boxWidth,
                  boxHeight,
                  naturalWidth: content.scrollWidth + strokeExpansion,
                  naturalHeight: content.scrollHeight + strokeExpansion,
                }),
              );
              content.style.transform = `scale(${result.scaleX}, ${result.scaleY}) translateY(${element.baselineShift}px)`;
              if (clipMargins)
                applyTextClipMargins(content.style, clipMargins, result.scaleX, result.scaleY);
              content.dataset.ografAppliedFontSize = String(element.fontSize);
              content.dataset.ografFitRatio = String(Math.min(result.scaleX, result.scaleY));
              content.dataset.ografFitDegenerate = String(result.degenerate);
              content.dataset.ografSqueezeScaleX = String(result.scaleX);
              content.dataset.ografSqueezeScaleY = String(result.scaleY);
              mounted.inputs = inputs;
              refreshTextAnimationGradient(content);
              return;
            }
            const fits = (fontSize: number) => {
              if (fitMode === 'shrink-to-fit') {
                content.style.fontSize = `${fontSize}px`;
                return (
                  content.scrollWidth + strokeExpansion <= boxWidth + 0.5 &&
                  content.scrollHeight + strokeExpansion <= boxHeight + 0.5
                );
              }
              const probe = mounted.probe;
              if (!probe) return false;
              probe.style.width = `${boxWidth}px`;
              probe.style.height = `${boxHeight}px`;
              probe.style.fontSize = `${fontSize}px`;
              probe.style.webkitTextStrokeWidth = content.style.webkitTextStrokeWidth;
              const range = document.createRange();
              const bounds = measureTextAnimationLayout(probe, () => {
                range.selectNodeContents(probe);
                return range.getBoundingClientRect();
              });
              range.detach();
              const availableHeight = Math.max(0, boxHeight - Math.abs(element.baselineShift));
              return (
                bounds.width + strokeExpansion <= boxWidth + 0.5 &&
                bounds.height + strokeExpansion <= availableHeight + 0.5
              );
            };
            const result = measureTextAnimationLayout(content, () =>
              findFittedFontSize({
                mode: fitMode,
                authoredFontSize: element.fontSize,
                minFontSize: element.minFontSize,
                fits,
              }),
            );
            content.style.fontSize = `${result.fontSize}px`;
            content.dataset.ografAppliedFontSize = String(result.fontSize);
            content.dataset.ografFitRatio = String(result.ratio);
            content.dataset.ografFitDegenerate = String(result.degenerate);
            if (fitMode === 'shrink-to-fit') {
              content.dataset.ografShrinkRatio = String(result.ratio);
              content.dataset.ografShrinkDegenerate = String(result.degenerate);
            }
            mounted.inputs = inputs;
            refreshTextAnimationGradient(content);
          };
          textFitCallbacks.set(container, fit);
          textFits.set(container, mounted);
          fit();
          if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(fit);
            observer.observe(container);
            mounted.observer = observer;
          }
          const fonts = container.ownerDocument.fonts;
          if (fonts) {
            const onFontsLoaded = () => {
              delete mounted.inputs;
              fit();
            };
            fonts.addEventListener('loadingdone', onFontsLoaded);
            void fonts.ready.then(onFontsLoaded);
            mounted.fontSet = fonts;
            mounted.onFontsLoaded = onFontsLoaded;
          }
        }
        break;
      }
      case 'image': {
        if (element.src) {
          const staged =
            options.stagedImage?.src === element.src ? options.stagedImage.image : undefined;
          const img = staged ?? document.createElement('img');
          applyContentBaseStyle(img);
          // Preserve transparent pixels even when the Studio/host document styles generic images.
          img.style.background = 'transparent';
          img.style.objectFit = element.fit ?? 'contain';
          if (!staged) {
            if (options.requiresImageAlpha && /^https?:/i.test(element.src))
              img.crossOrigin = 'anonymous';
            img.src = element.src;
          }
          img.alt = '';
          img.draggable = false;
          container.appendChild(img);
          if (element.crop)
            mountCroppedImage(container, img, element.crop, element.fit ?? 'contain');
        }
        break;
      }
      case 'audio': {
        if (element.src) {
          const audio = document.createElement('audio');
          audio.src = element.src;
          audio.preload = 'auto';
          audio.volume = element.volume;
          audio.loop = false;
          audio.dataset.ografAudio = 'true';
          audio.style.display = 'none';
          container.appendChild(audio);
        }
        break;
      }
      case 'path': {
        if (element.stretchInsets && typeof element.fill === 'string') {
          const slices = pathStretchSlices(element);
          const root = document.createElement('div');
          const nodes: SVGPathElement[] = [];
          pathStrokes.set(root, { nodes, color: element.strokeColor });
          applyContentBaseStyle(root);
          Object.assign(root.style, {
            display: 'grid',
            gridTemplateColumns: `${element.stretchInsets.left}px minmax(0, 1fr) ${element.stretchInsets.right}px`,
            gridTemplateRows: `${element.stretchInsets.top}px minmax(0, 1fr) ${element.stretchInsets.bottom}px`,
            overflow: element.overflow === 'visible' ? 'visible' : 'hidden',
          });
          const SVG_NS = 'http://www.w3.org/2000/svg';
          for (const slice of slices) {
            const svg = document.createElementNS(SVG_NS, 'svg');
            svg.setAttribute('viewBox', `${slice.x} ${slice.y} ${slice.width} ${slice.height}`);
            svg.setAttribute('preserveAspectRatio', 'none');
            Object.assign(svg.style, {
              width: '100%',
              height: '100%',
              gridColumn: String(slice.column),
              gridRow: String(slice.row),
              overflow: 'hidden',
            });
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('d', element.d);
            path.setAttribute('fill', element.fill);
            path.setAttribute('fill-rule', element.fillRule ?? 'nonzero');
            path.setAttribute('stroke', element.strokeWidth > 0 ? element.strokeColor : 'none');
            path.setAttribute('stroke-width', String(element.strokeWidth));
            path.setAttribute('vector-effect', 'non-scaling-stroke');
            nodes.push(path);
            svg.appendChild(path);
            root.appendChild(svg);
          }
          container.appendChild(root);
          break;
        }
        // Expand only opted-in, point-edited paths. The layer's authored transform stays unchanged.
        let bounds = { x: 0, y: 0, width: element.viewBoxWidth, height: element.viewBoxHeight };
        if (element.overflow === 'visible') {
          try {
            bounds = editablePathBounds(element);
          } catch {
            /* Raw/imported SVG still renders normally. */
          }
        }
        const root = document.createElement('div');
        applyContentBaseStyle(root);
        Object.assign(root.style, {
          position: 'absolute',
          left: `${(bounds.x / element.viewBoxWidth) * 100}%`,
          top: `${(bounds.y / element.viewBoxHeight) * 100}%`,
          width: `${(bounds.width / element.viewBoxWidth) * 100}%`,
          height: `${(bounds.height / element.viewBoxHeight) * 100}%`,
        });
        container.appendChild(root);
        const SVG_NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(SVG_NS, 'svg');
        applyContentBaseStyle(svg);
        svg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        if (element.overflow === 'visible') svg.style.overflow = 'visible';
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', element.d);
        path.setAttribute('fill', typeof element.fill === 'string' ? element.fill : 'none');
        path.setAttribute('fill-rule', element.fillRule ?? 'nonzero');
        path.setAttribute('stroke', element.strokeWidth > 0 ? element.strokeColor : 'none');
        path.setAttribute('stroke-width', String(element.strokeWidth));
        pathStrokes.set(root, { nodes: [path], color: element.strokeColor });
        svg.appendChild(path);
        if (typeof element.fill === 'string') {
          root.appendChild(svg);
        } else {
          const host = document.createElement('div');
          applyContentBaseStyle(host);
          host.style.position = 'relative';
          const fill = document.createElement('div');
          applyContentBaseStyle(fill);
          fill.dataset.ografPathFill = 'true';
          fill.style.background = paintToCss(element.fill);
          const maskSvg = svg.cloneNode(true) as SVGSVGElement;
          const maskPath = maskSvg.querySelector('path')!;
          maskPath.setAttribute('fill', 'white');
          maskPath.setAttribute('stroke', 'none');
          maskSvg.setAttribute('xmlns', SVG_NS);
          fill.style.maskImage = `url("data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(maskSvg))}")`;
          fill.style.maskSize = '100% 100%';
          fill.style.maskRepeat = 'no-repeat';
          Object.assign(svg.style, { position: 'absolute', inset: '0' });
          host.append(fill, svg);
          root.appendChild(host);
          rememberPaint(container, element.fill);
        }
        break;
      }
      case 'image-sequence': {
        const src =
          element.frames.length > 0
            ? element.frames[frameIndex % element.frames.length]
            : undefined;
        if (src) {
          const img = document.createElement('img');
          // Paint backings await their sequence frames when updating the alpha mask.
          if (!options.requiresImageAlpha) img.setAttribute(IMAGE_SEQUENCE_FRAME_ATTRIBUTE, '');
          applyContentBaseStyle(img);
          img.style.background = 'transparent';
          img.style.objectFit = element.fit ?? 'contain';
          if (options.requiresImageAlpha && /^https?:/i.test(src)) img.crossOrigin = 'anonymous';
          img.src = src;
          img.alt = '';
          img.draggable = false;
          container.appendChild(img);
          if (element.crop)
            mountCroppedImage(container, img, element.crop, element.fit ?? 'contain');
        }
        break;
      }
      case 'lottie': {
        if (!element.animationData) break;
        const content = document.createElement('div');
        applyContentBaseStyle(content);
        Object.assign(content.style, { position: 'relative', overflow: 'hidden' });
        const canvas = document.createElement('canvas');
        const dpr = Math.max(1, container.ownerDocument.defaultView?.devicePixelRatio ?? 1);
        const requestedSize = lottieCanvasSize(
          container,
          element.animationData,
          options.lottieBackingSize,
        );
        const size = constrainLottieBackingSize(requestedSize, dpr);
        canvas.width = size.width;
        canvas.height = size.height;
        canvas.dataset.ografLottieCanvas = 'true';
        Object.assign(canvas.style, {
          position: 'absolute',
          display: 'block',
          pointerEvents: 'none',
          userSelect: 'none',
        });
        content.appendChild(canvas);
        container.appendChild(content);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Lottie Canvas rendering is unavailable in this browser.');
        // The light canvas build excludes the expression engine. Clone because lottie-web mutates
        // parts of animationData while preparing a composition, and project state is immutable input.
        // Supplying our own positive-sized context also keeps the player from deriving a 0x0 canvas
        // while a layer is detached/hidden. The canvas remains fixed after setup and CSS performs
        // presentation scaling; lottie-web resize() resets cached gradient/context state.
        const animationConfig = {
          container: undefined as unknown as HTMLElement,
          renderer: 'canvas',
          loop: false,
          autoplay: false,
          autoloadSegments: false,
          animationData: JSON.parse(
            JSON.stringify(element.animationData),
          ) as typeof element.animationData,
          rendererSettings: {
            clearCanvas: true,
            context,
            dpr,
            preserveAspectRatio: 'xMidYMid meet',
          },
        } as const;
        const animation = lottie.loadAnimation<'canvas'>(animationConfig);
        animation.setSubframe(true);
        let resolveReadiness = () => {};
        const readiness = new Promise<void>((resolve) => {
          resolveReadiness = resolve;
        });
        const mounted: MountedLottie = {
          container,
          element,
          animation,
          canvas,
          requestedWidth: requestedSize.width,
          requestedHeight: requestedSize.height,
          baseWidth: size.width,
          baseHeight: size.height,
          sourceWidth: element.animationData.w,
          sourceHeight: element.animationData.h,
          dpr,
          desiredFrame: 0,
          deterministic: false,
          ready: false,
          settled: false,
          readiness,
          resolveReadiness,
          removeListeners: [],
        };
        lottieAnimations.set(container, mounted);
        const embeddedImageReadiness = decodeEmbeddedLottieImages(
          element.animationData,
          container.ownerDocument,
        ).then(
          () => null,
          (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
        );
        void embeddedImageReadiness.then((error) => {
          if (error) failMountedLottie(mounted, error.message);
        });
        positionLottieCanvas(container, mounted);
        if (typeof ResizeObserver !== 'undefined') {
          mounted.observer = new ResizeObserver(() => {
            if (lottieAnimations.get(container) !== mounted) return;
            const currentDpr = Math.max(
              1,
              container.ownerDocument.defaultView?.devicePixelRatio ?? 1,
            );
            if (Math.abs(currentDpr - mounted.dpr) > 1e-6) remountMountedLottie(mounted);
            else positionLottieCanvas(container, mounted);
          });
          mounted.observer.observe(container);
        }
        const ownerWindow = container.ownerDocument.defaultView ?? undefined;
        if (ownerWindow) {
          mounted.ownerWindow = ownerWindow;
          mounted.onWindowResize = () => {
            if (lottieAnimations.get(container) !== mounted) return;
            const currentDpr = Math.max(1, ownerWindow.devicePixelRatio || 1);
            if (Math.abs(currentDpr - mounted.dpr) > 1e-6) remountMountedLottie(mounted);
            else positionLottieCanvas(container, mounted);
          };
          ownerWindow.addEventListener('resize', mounted.onWindowResize);
        }
        const onReady = () => {
          if (mounted.ready || mounted.error) return;
          void embeddedImageReadiness.then((imageError) => {
            if (imageError || mounted.error) return;
            mounted.ready = true;
            try {
              renderMountedLottieFrame(mounted);
              settleLottieReadiness(mounted);
            } catch (error) {
              failMountedLottie(
                mounted,
                `Lottie Canvas initialization failed: ${error instanceof Error ? error.message : String(error)}`,
              );
            }
          });
        };
        mounted.removeListeners.push(
          animation.addEventListener('DOMLoaded', onReady),
          animation.addEventListener('data_failed', () =>
            failMountedLottie(
              mounted,
              'Lottie data failed to load; use one complete self-contained JSON document.',
            ),
          ),
          animation.addEventListener('error', (event) => {
            const nativeError = (event as unknown as { nativeError?: unknown } | undefined)
              ?.nativeError;
            failMountedLottie(
              mounted,
              `Lottie Canvas playback failed while rendering a frame${nativeError ? `: ${nativeError instanceof Error ? nativeError.message : String(nativeError)}` : '.'}`,
            );
          }),
        );
        mounted.timeout = setTimeout(
          () =>
            failMountedLottie(
              mounted,
              `Lottie did not become ready within ${LOTTIE_READY_TIMEOUT_MS} ms.`,
            ),
          LOTTIE_READY_TIMEOUT_MS,
        );
        if (animation.isLoaded) queueMicrotask(onReady);
        break;
      }
    }
  const replacementContent = container.firstElementChild as HTMLElement | SVGElement | null;
  if (replacementContent && previousContentOpacity) {
    replacementContent.style.opacity = previousContentOpacity;
  }
  container.append(...auxiliaryChildren);
}

/** Updates self-animated content from an absolute clock; deterministic Lottie seeks may remount. */
export function renderAnimatedElementAtTime(
  container: HTMLElement,
  element: Element,
  elapsedMs: number,
  options: ImageSequenceFrameOptions & {
    playing?: boolean;
    chartMarkFrame?: number;
    imageSequenceElapsedMs?: number;
  } = {},
): void {
  if (element.type === 'ticker') {
    renderTickerAtTime(container, element, elapsedMs, options);
    return;
  }
  if (element.type === 'chart' && options.chartMarkFrame !== undefined)
    setChartMarkAnimationFrame(container, options.chartMarkFrame);
  if (element.type === 'text' && element.clock) {
    const frameRate = Math.max(1, Number(container.dataset.ografFrameRate) || 25);
    const resolved = resolveClockTimerText(
      element,
      clockTimerStateAtTime(normalizeClockTimerSettings(element.clock), elapsedMs).valueMs,
    );
    const { frame, previous } = clockTimerTextAnimationAtTime(element, elapsedMs, frameRate);
    if (container.dataset.ografRenderedElement !== JSON.stringify(resolved))
      renderElementContent(
        container,
        resolved,
        frame,
        clockContentOptions.get(container) ?? { frameRate },
      );
    container.dataset.ografTextAnimationFrame = String(frame);
    setTextAnimationPrevious(container, previous);
    renderTextAnimationAtFrame(container, resolved, frame);
    renderTextCrawlAtTime(container, elapsedMs);
    if (renderMediaPaintAtTime(container, elapsedMs, options.playing)) return;
    renderShaderPaintAtTime(container, elapsedMs);
    return;
  }
  const baseElapsedMs =
    element.type === 'image-sequence' ? (options.imageSequenceElapsedMs ?? elapsedMs) : elapsedMs;
  const sequenceFrameOptions =
    element.type === 'image-sequence'
      ? {
          imageSequenceSourceFrame: options.imageSequenceSourceFrame,
          imageSequenceFrameRate: options.imageSequenceFrameRate,
        }
      : undefined;
  if (
    renderMediaPaintAtTime(
      container,
      elapsedMs,
      options.playing,
      baseElapsedMs,
      sequenceFrameOptions,
    )
  )
    return;
  if (renderShaderPaintAtTime(container, elapsedMs, baseElapsedMs, sequenceFrameOptions)) return;
  if (element.type === 'chart') {
    const frameRate = Math.max(1, Number(container.dataset.ografFrameRate) || 25);
    renderChartAnimationAtFrame(container, element, (elapsedMs / 1000) * frameRate);
    return;
  }
  if (element.type === 'text') {
    renderTextCrawlAtTime(container, elapsedMs);
    const frameRate = Math.max(1, Number(container.dataset.ografFrameRate) || 25);
    // Data updates/custom actions own Text FX replay time, independently of continuous travel.
    // Match shader/media text: a crawl tick must not overwrite that explicitly sampled pose.
    const replayFrame = element.crawl ? Number(container.dataset.ografTextAnimationFrame) : NaN;
    renderTextAnimationAtFrame(
      container,
      element,
      Number.isFinite(replayFrame) ? replayFrame : (elapsedMs / 1000) * frameRate,
    );
    return;
  }
  if (element.type === 'shader') {
    renderShaderAtTime(container, elapsedMs);
    return;
  }
  if (element.type === 'image-sequence') {
    if (element.frames.length === 0) return;
    const frameIndex = imageSequenceFrameIndex(
      element,
      baseElapsedMs,
      options.imageSequenceFrameRate ?? (Number(container.dataset.ografFrameRate) || 25),
      options.imageSequenceSourceFrame,
    );
    const image = container.firstElementChild as HTMLImageElement | null;
    const src = element.frames[frameIndex];
    if (image?.tagName === 'IMG' && src) {
      if (image.getAttribute('src') === src) return;
      if (container.dataset.ografShaderBase === 'true' && /^https?:/i.test(src))
        image.crossOrigin = 'anonymous';
      image.src = src;
    } else
      renderElementContent(container, element, frameIndex, {
        requiresImageAlpha: container.dataset.ografShaderBase === 'true',
      });
    return;
  }
  if (element.type === 'audio') {
    const audio = container.querySelector<HTMLAudioElement>('audio[data-ograf-audio="true"]');
    if (!audio) return;
    audio.volume = element.volume;
    const position = resolveMediaTimelinePosition(elapsedMs, {
      timelineStartMs: element.timelineStartMs,
      trimStartMs: element.trimStartMs,
      trimEndMs: element.trimEndMs,
      loop: element.loop,
      durationMs: Number.isFinite(audio.duration) ? audio.duration * 1000 : null,
    });
    if (!position.active) {
      audio.pause();
      return;
    }
    const seconds = position.positionMs / 1000;
    if (audio.readyState >= 1 && Math.abs(audio.currentTime - seconds) > 0.08)
      audio.currentTime = seconds;
    void audio.play().catch(() => undefined);
    return;
  }
  if (element.type === 'lottie' && element.animationData) {
    let mounted = lottieAnimations.get(container);
    if (!mounted) return;
    const desiredFrame = lottiePlayerFrameAtTime(element, elapsedMs);
    const currentDpr = Math.max(1, container.ownerDocument.defaultView?.devicePixelRatio ?? 1);
    if (Math.abs(currentDpr - mounted.dpr) > 1e-6) {
      mounted.desiredFrame = desiredFrame;
      mounted = remountMountedLottie(mounted);
      if (!mounted) return;
    }
    // lottie-web's Canvas renderer retains history-dependent drawing state across arbitrary seeks.
    // A fresh player is the only reset that is pixel-exact across the regression corpus. Keep
    // realtime playback cheap, but rebuild whenever a non-realtime target frame changes.
    if (
      mounted.deterministic &&
      mounted.ready &&
      Math.abs(desiredFrame - mounted.desiredFrame) > 1e-6
    ) {
      mounted = remountMountedLottie(mounted);
      if (!mounted) return;
    }
    mounted.desiredFrame = desiredFrame;
    positionLottieCanvas(container, mounted);
    renderMountedLottieFrame(mounted);
  }
}

const validatedPathText = new WeakMap<CompiledLayer, string>();

/** Bindings, then visual rules: the element a compiled layer renders with for `data`. */
export function resolveBoundElement(
  layer: CompiledLayer,
  data: Record<string, unknown>,
  effect?: RuntimeVisualRuleEffect | null,
  imageNameSources?: RuntimeImageNameSources,
): Element {
  const resolved = prepareModifierTextElement(
    resolveVisualRuleElement(
      layer,
      data,
      resolveLayerBindingElement(layer, data, imageNameSources),
      effect,
      imageNameSources,
    ),
    layer.modifiers,
    !!layer.textPath,
  );
  if (layer.textPath && resolved.type === 'text') {
    const length = resolved.runs.length
      ? resolved.runs.reduce((sum, run) => sum + run.text.length, 0)
      : resolved.content.length;
    if (length > 4096)
      throw new Error(`Text on a path "${layer.name}" is limited to 4,096 characters.`);
    const key = JSON.stringify([
      resolved.content,
      resolved.runs.map((run) => run.text),
      resolved.direction,
      resolved.language,
      resolved.textTransform,
      resolved.letterSpacing,
      resolved.textAnimation,
      Boolean(resolved.strokePaint),
      Boolean(resolved.clock),
      Boolean(resolved.crawl),
    ]);
    if (validatedPathText.get(layer) !== key) {
      const errors = textPathCompatibilityErrors(resolved);
      if (errors.length) throw new Error(`Text on a path "${layer.name}": ${errors.join(' ')}`);
      validatedPathText.set(layer, key);
    }
  }
  return resolved;
}

/** Bindings, then visual rules, for effect parameters and the drop shadow colour. */
export function resolveBoundEffects(
  layer: CompiledLayer,
  data: Record<string, unknown>,
  effects: LayerEffects = layer.effects,
  effect?: RuntimeVisualRuleEffect | null,
): LayerEffects {
  return resolveVisualRuleEffects(
    layer,
    data,
    resolveLayerBindingEffects(layer, data, effects),
    effect,
  );
}
