import {
  getElementMediaPaint,
  sourceCropPixels,
  LIVE_MEDIA_ELEMENT_TAG,
  type Element,
  type FrameTransform,
  type MediaPaint,
  type MediaPaintQuality,
} from '@ograf-editor/scene-model';
import { growMediaSize, limitMediaSize, mediaProjection, type MediaSize } from './mediaResolution';
import { createShaderPaintMask } from './shaderPaintMask';
import type { DecodedImage } from './decodedImage';
import type { ImageSequenceFrameOptions } from './imageSequencePlayback';
import { textClipPadding } from './textClipMargins';
import { renderTextAnimationAtFrame } from './textAnimationRendering';
import { renderChartAnimationAtFrame } from './chartRendering';
import { resolveMediaTimelinePosition } from './mediaTimeline';

interface RenderOptions {
  shaderBackingSize?: { width: number; height: number };
  mediaOutputScale?: MediaSize;
  lottieBackingSize?: { width: number; height: number };
  requiresImageAlpha?: boolean;
  stagedImage?: DecodedImage | undefined;
  frameRate?: number;
}

interface NativeContent {
  render(host: HTMLElement, element: Element, options: RenderOptions): void;
  renderAtTime(
    host: HTMLElement,
    element: Element,
    elapsedMs: number,
    options?: ImageSequenceFrameOptions,
  ): void;
  ready(host: HTMLElement): Promise<void>;
  refreshLayout(host: HTMLElement): void;
  dispose(host: HTMLElement): void;
}

type LiveMediaElement = HTMLElement & {
  getFrame?: () => CanvasImageSource | Promise<CanvasImageSource | null> | null;
  ready?: Promise<void>;
};

interface MountedMediaPaint {
  container: HTMLElement;
  baseHost: HTMLElement;
  baseElement: Element;
  baseIdentity: string;
  paint: MediaPaint;
  element: Element;
  paintIdentity: string;
  canvas: HTMLCanvasElement;
  padding: number;
  layout: MediaSize;
  display: MediaSize;
  allocation: MediaSize;
  maskSize: MediaSize;
  quality?: MediaPaintQuality;
  context: CanvasRenderingContext2D;
  source: HTMLVideoElement | HTMLImageElement | LiveMediaElement;
  fallback?: HTMLImageElement;
  abort: AbortController;
  mask: ReturnType<typeof createShaderPaintMask>;
  coverage: CanvasImageSource | null;
  native: NativeContent;
  options: RenderOptions;
  ready: Promise<void>;
  time: number;
  baseTime: number;
  baseSequenceFrame?: ImageSequenceFrameOptions | undefined;
  playing: boolean;
  playPending: boolean;
  requested: number;
  completed: number;
  busy: boolean;
  disposed: boolean;
  error?: Error;
  waiters: Array<{ revision: number; resolve: () => void }>;
}

const mountedMediaPaints = new WeakMap<HTMLElement, MountedMediaPaint>();
const qualityListeners = new WeakMap<HTMLElement, Set<() => void>>();
const unitScale = { width: 1, height: 1 };

function contentHost(host: HTMLElement): HTMLElement {
  const child = host.firstElementChild;
  return child?.classList?.contains('layer-content-host') ? (child as HTMLElement) : host;
}

export function readMediaPaintQuality(host: HTMLElement): MediaPaintQuality | undefined {
  return mountedMediaPaints.get(contentHost(host))?.quality;
}

export function subscribeMediaPaintQuality(host: HTMLElement, listener: () => void): () => void {
  const key = contentHost(host);
  const listeners = qualityListeners.get(key) ?? new Set<() => void>();
  listeners.add(listener);
  qualityListeners.set(key, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) qualityListeners.delete(key);
  };
}

function notifyQuality(host: HTMLElement): void {
  qualityListeners.get(host)?.forEach((listener) => listener());
}

export function mediaPaintBaseHost(container: HTMLElement): HTMLElement | undefined {
  return mountedMediaPaints.get(container)?.baseHost;
}

export function mediaFitRect(
  source: { width: number; height: number },
  target: { width: number; height: number },
  fit: MediaPaint['fit'],
  positionX: number,
  positionY: number,
  inset?: { x: number; y: number },
) {
  if (source.width <= 0 || source.height <= 0)
    throw new Error('Media paint source has no decoded dimensions.');
  const x = inset?.x ?? 0;
  const y = inset?.y ?? 0;
  const width = target.width - x * 2;
  const height = target.height - y * 2;
  if (fit === 'fill') return { x, y, width, height };
  const scale =
    fit === 'cover'
      ? Math.max(width / source.width, height / source.height)
      : Math.min(width / source.width, height / source.height);
  const paintedWidth = source.width * scale;
  const paintedHeight = source.height * scale;
  return {
    x: x + (width - paintedWidth) * positionX,
    y: y + (height - paintedHeight) * positionY,
    width: paintedWidth,
    height: paintedHeight,
  };
}

function requestedSize(container: HTMLElement, options: RenderOptions) {
  const width =
    options.shaderBackingSize?.width ||
    container.clientWidth ||
    Number.parseFloat(container.style.width) ||
    1;
  const height =
    options.shaderBackingSize?.height ||
    container.clientHeight ||
    Number.parseFloat(container.style.height) ||
    1;
  return { width: Math.max(1, Math.ceil(width)), height: Math.max(1, Math.ceil(height)) };
}

function sameSize(a: MediaSize | null, b: MediaSize | null) {
  return a === b || (a?.width === b?.width && a?.height === b?.height);
}

function paddedSize(display: MediaSize, layout: MediaSize, padding: number): MediaSize {
  if (!padding) return display;
  return {
    width: Math.ceil(display.width * (1 + (2 * padding) / layout.width)),
    height: Math.ceil(display.height * (1 + (2 * padding) / layout.height)),
  };
}

function measureQuality(
  mounted: MountedMediaPaint,
  sourceKind: MediaPaintQuality['sourceKind'],
  source: MediaSize | null,
): void {
  const { canvas, layout, display, padding, paint, quality: last } = mounted;
  if (
    last &&
    last.display === display &&
    sameSize(last.backing, canvas) &&
    last.sourceKind === sourceKind &&
    sameSize(last.source, source)
  )
    return;
  const issues: MediaPaintQuality['issues'] = [];
  const crop = source && sourceCropPixels(source, paint.crop);
  if (!crop) issues.push('source-unavailable');
  else {
    const fit = mediaFitRect(crop, layout, paint.fit, paint.positionX, paint.positionY);
    if (
      (fit.width * display.width) / layout.width > crop.width + 1e-6 ||
      (fit.height * display.height) / layout.height > crop.height + 1e-6
    )
      issues.push('source-undersized');
  }
  const required = paddedSize(display, layout, padding);
  if (required.width > canvas.width || required.height > canvas.height) {
    issues.push('backing-undersized');
    if (!sameSize(required, limitMediaSize(required))) issues.push('backing-limited');
  }
  mounted.quality = {
    sourceKind,
    source,
    sourceCrop: crop && { width: crop.width, height: crop.height },
    backing: { width: canvas.width, height: canvas.height },
    display,
    issues,
  };
  notifyQuality(mounted.container);
}

/** The frame player has already resolved rules, bindings, loops and parent transforms.
 * Measure that pose, never the zoomed editor DOM or the browser device pixel ratio. */
export function updateMediaPaintGeometry(
  host: HTMLElement,
  pose: FrameTransform,
  scale: number,
): void {
  const mounted = mountedMediaPaints.get(host);
  if (!mounted) return;
  const display = mediaProjection(pose, scale, mounted.options.mediaOutputScale ?? unitScale);
  const width = Math.max(1, pose.width),
    height = Math.max(1, pose.height);
  if (
    mounted.layout.width === width &&
    mounted.layout.height === height &&
    sameSize(display, mounted.display)
  )
    return;
  mounted.layout = { width, height };
  mounted.display = display;
  mounted.allocation = growMediaSize(
    mounted.allocation,
    paddedSize(display, mounted.layout, mounted.padding),
  );
  requestFrame(mounted, mounted.time, mounted.playing, mounted.baseTime, mounted.baseSequenceFrame);
}

function mediaPaintBaseElement(element: Element): Element {
  if (element.type === 'image' || element.type === 'image-sequence' || element.type === 'lottie') {
    const { fill: _fill, ...base } = element;
    return base;
  }
  if (element.type === 'text')
    return {
      ...element,
      fill: 'transparent',
      color: 'transparent',
      runs: element.runs.map((run) => ({ ...run, color: 'transparent' })),
    };
  if ('fill' in element) return { ...element, fill: 'transparent' } as Element;
  return element;
}

export function waitForMediaClip(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  if (!video.src) return Promise.resolve();
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0)
    return Promise.resolve();
  return new Promise((resolve, reject) => {
    const clear = () => {
      video.removeEventListener('loadeddata', loaded);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      clearTimeout(timeout);
    };
    const loaded = () => {
      clear();
      resolve();
    };
    const failed = () => {
      clear();
      reject(new Error('Media clip could not be decoded by this browser.'));
    };
    const aborted = () => {
      clear();
      reject(new Error('Media paint was disposed before its clip became ready.'));
    };
    const timeout = setTimeout(() => {
      clear();
      reject(new Error('Media clip did not become ready within 10 seconds.'));
    }, 10_000);
    video.addEventListener('loadeddata', loaded, { once: true });
    video.addEventListener('error', failed, { once: true });
    signal.addEventListener('abort', aborted, { once: true });
  });
}

function waitForImage(image: HTMLImageElement, signal: AbortSignal): Promise<void> {
  if (!image.src) return Promise.resolve();
  if (image.complete && image.naturalWidth > 0 && image.naturalHeight > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const clear = () => {
      image.removeEventListener('load', loaded);
      image.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      clearTimeout(timeout);
    };
    const loaded = () => {
      clear();
      resolve();
    };
    const failed = () => {
      clear();
      reject(new Error('Live media fallback image could not be decoded.'));
    };
    const aborted = () => {
      clear();
      reject(new Error('Media paint was disposed before its fallback became ready.'));
    };
    const timeout = setTimeout(() => {
      clear();
      reject(new Error('Live media fallback did not become ready within 10 seconds.'));
    }, 10_000);
    image.addEventListener('load', loaded, { once: true });
    image.addEventListener('error', failed, { once: true });
    signal.addEventListener('abort', aborted, { once: true });
  });
}

async function mediaSource(mounted: MountedMediaPaint): Promise<CanvasImageSource | null> {
  if (mounted.paint.source.kind === 'clip') {
    const video = mounted.source as HTMLVideoElement;
    return video.readyState >= 2 && video.videoWidth > 0 ? video : null;
  }
  const live = mounted.source as LiveMediaElement;
  await live.ready?.catch(() => undefined);
  const frame = await live.getFrame?.();
  if (frame) return frame;
  const fallback = mounted.fallback;
  return fallback?.complete && fallback.naturalWidth > 0 ? fallback : null;
}

function waitForMediaSeek(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error('Media paint was disposed during a seek.'));
  if (!video.seeking && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const clear = () => {
      video.removeEventListener('seeked', loaded);
      video.removeEventListener('loadeddata', loaded);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      clearTimeout(timeout);
    };
    const loaded = () => {
      if (video.seeking || video.readyState < 2) return;
      clear();
      resolve();
    };
    const failed = () => {
      clear();
      reject(new Error('Media clip could not decode the requested frame.'));
    };
    const aborted = () => {
      clear();
      reject(new Error('Media paint was disposed during a seek.'));
    };
    const timeout = setTimeout(() => {
      clear();
      reject(new Error('Media clip seek did not finish within 10 seconds.'));
    }, 10_000);
    video.addEventListener('seeked', loaded);
    video.addEventListener('loadeddata', loaded);
    video.addEventListener('error', failed);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

async function syncClip(mounted: MountedMediaPaint, elapsedMs: number, playing: boolean) {
  if (mounted.paint.source.kind !== 'clip') return;
  const video = mounted.source as HTMLVideoElement;
  if (!video.src) return;
  const position = resolveMediaTimelinePosition(elapsedMs, {
    timelineStartMs: mounted.paint.timelineStartMs,
    trimStartMs: mounted.paint.offsetMs,
    trimEndMs: mounted.paint.trimEndMs,
    loop: mounted.paint.loop,
    speed: mounted.paint.speed,
    durationMs: Number.isFinite(video.duration) ? video.duration * 1000 : null,
  });
  if (!playing || !position.active) video.pause();
  if (!position.active) return;
  const seconds = position.positionMs / 1000;
  // Held frames must not drift forward and repeatedly seek back. Realtime playback allows a
  // small clock difference so normal decoder progress does not trigger a seek every frame.
  if (Math.abs(video.currentTime - seconds) > (playing ? 0.08 : 0.001)) video.currentTime = seconds;
  await waitForMediaSeek(video, mounted.abort.signal);
  if (mounted.disposed || !playing || !mounted.playing || mounted.playPending || !video.paused)
    return;
  mounted.playPending = true;
  void video
    .play()
    .catch(() => undefined)
    .finally(() => {
      mounted.playPending = false;
      if (mounted.disposed || !mounted.playing) video.pause();
    });
}

function sourceSize(source: CanvasImageSource): { width: number; height: number } {
  if (source instanceof HTMLVideoElement)
    return { width: source.videoWidth, height: source.videoHeight };
  if (source instanceof HTMLImageElement)
    return { width: source.naturalWidth, height: source.naturalHeight };
  if ('displayWidth' in source && 'displayHeight' in source)
    return { width: source.displayWidth, height: source.displayHeight };
  return {
    width: 'width' in source ? Number(source.width) : 0,
    height: 'height' in source ? Number(source.height) : 0,
  };
}

function settle(mounted: MountedMediaPaint): void {
  mounted.waiters = mounted.waiters.filter((waiter) => {
    if (mounted.disposed || mounted.error || waiter.revision <= mounted.completed) {
      waiter.resolve();
      return false;
    }
    return true;
  });
}

function reportFailure(mounted: MountedMediaPaint, cause: unknown): void {
  mounted.error = cause instanceof Error ? cause : new Error(String(cause));
  mounted.container.dataset.ografMediaError = mounted.error.message;
}

function drawRequestedFrame(mounted: MountedMediaPaint): void {
  if (mounted.busy || mounted.disposed || mounted.error) return;
  const revision = mounted.requested;
  const elapsedMs = mounted.time;
  const baseElapsedMs = mounted.baseTime;
  const playing = mounted.playing;
  mounted.busy = true;
  void (async () => {
    // Only the serialized draw owns the mask. A resize during async decoding is
    // picked up by the next request without destroying a mask still in use.
    const { allocation, layout } = mounted;
    if (!sameSize(mounted.maskSize, allocation)) {
      mounted.mask.dispose();
      mounted.mask = createShaderPaintMask(mounted.baseHost, mounted.element, allocation, {
        fitImageToLayout: true,
        padding: mounted.padding,
        refreshTextLayout: () => mounted.native.refreshLayout(mounted.baseHost),
      });
      mounted.maskSize = allocation;
      mounted.coverage = null;
    }
    mounted.native.renderAtTime(
      mounted.baseHost,
      mounted.baseElement,
      baseElapsedMs,
      mounted.baseSequenceFrame,
    );
    if (
      mounted.baseElement.type === 'chart' &&
      mounted.container.dataset.ografChartAnimationFrame !== undefined
    ) {
      mounted.baseHost.dataset.ografChartAnimationFrame =
        mounted.container.dataset.ografChartAnimationFrame;
      renderChartAnimationAtFrame(
        mounted.baseHost,
        mounted.baseElement,
        Number(mounted.container.dataset.ografChartAnimationFrame),
      );
    }
    const textFrame = Number(mounted.container.dataset.ografTextAnimationFrame);
    if (
      mounted.baseElement.type === 'text' &&
      mounted.container.dataset.ografTextAnimationFrame !== undefined &&
      Number.isFinite(textFrame)
    ) {
      renderTextAnimationAtFrame(mounted.baseHost, mounted.baseElement, textFrame);
    }
    await Promise.all([mounted.ready, mounted.native.ready(mounted.baseHost), mounted.mask.ready]);
    if (mounted.disposed) return;
    await syncClip(mounted, elapsedMs, playing);
    const nextCoverage = await mounted.mask.update(elapsedMs);
    const source = await mediaSource(mounted);
    if (mounted.disposed) return;
    // null means the mask is unchanged, not that the moving media should become unmasked.
    if (nextCoverage) mounted.coverage = nextCoverage;
    // A decoder or live source can temporarily have no frame. Keep the last complete output
    // instead of exposing a transparent canvas between decoded frames.
    if (!source) {
      measureQuality(mounted, 'unavailable', null);
      return;
    }
    const { canvas, context, padding, paint } = mounted;
    // Resizing clears the canvas. Defer it until a frame and its new coverage are ready.
    if (allocation.width !== canvas.width) canvas.width = allocation.width;
    if (allocation.height !== canvas.height) canvas.height = allocation.height;
    context.resetTransform();
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (mounted.coverage) {
      const sourcePixels = sourceSize(source);
      const crop = sourceCropPixels(sourcePixels, paint.crop);
      // Retained backing and current layout can have different aspect ratios.
      // Fit inside the visible box first, then map that rectangle into the raster.
      const rect = mediaFitRect(crop, layout, paint.fit, paint.positionX, paint.positionY);
      const sx = canvas.width / (layout.width + 2 * padding);
      const sy = canvas.height / (layout.height + 2 * padding);
      rect.x = (rect.x + padding) * sx;
      rect.y = (rect.y + padding) * sy;
      rect.width *= sx;
      rect.height *= sy;
      if (paint.crop)
        context.drawImage(
          source,
          crop.x,
          crop.y,
          crop.width,
          crop.height,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
        );
      else context.drawImage(source, rect.x, rect.y, rect.width, rect.height);
      context.globalCompositeOperation = 'destination-in';
      try {
        context.drawImage(mounted.coverage, 0, 0, canvas.width, canvas.height);
      } finally {
        context.globalCompositeOperation = 'source-over';
      }
      // A held clock leaves an effect stack's capture signature unchanged, so record which picture
      // this canvas now holds: a clip's decoded position, or each new frame of a live source.
      const frame =
        source instanceof HTMLVideoElement
          ? source.currentTime
          : source === mounted.fallback
            ? 'fallback'
            : revision;
      canvas.dataset.ografMediaFrame = String(frame);
      measureQuality(
        mounted,
        source === mounted.fallback ? 'fallback' : paint.source.kind,
        sourcePixels,
      );
    }
  })()
    .catch((error: unknown) => {
      if (!mounted.disposed) reportFailure(mounted, error);
    })
    .finally(() => {
      mounted.busy = false;
      mounted.completed = Math.max(mounted.completed, revision);
      settle(mounted);
      if (mounted.completed < mounted.requested) drawRequestedFrame(mounted);
    });
}

function requestFrame(
  mounted: MountedMediaPaint,
  elapsedMs: number,
  playing = false,
  baseElapsedMs = elapsedMs,
  baseSequenceFrame?: ImageSequenceFrameOptions,
): void {
  // Readiness reports the error to the caller/editor. Do not throw it through an animation frame,
  // which would unmount the surrounding React canvas instead of keeping the fault layer-local.
  if (mounted.error) return;
  mounted.time = elapsedMs;
  mounted.baseTime = baseElapsedMs;
  mounted.baseSequenceFrame = baseSequenceFrame;
  mounted.playing = playing;
  if (!playing && mounted.paint.source.kind === 'clip')
    (mounted.source as HTMLVideoElement).pause();
  mounted.requested += 1;
  drawRequestedFrame(mounted);
}

export function mountMediaPaintContent(
  container: HTMLElement,
  element: Element,
  options: RenderOptions,
  native: NativeContent,
): void {
  const paint = getElementMediaPaint(element);
  if (!paint) throw new Error('The element has no media paint.');
  const abort = new AbortController();
  const visualHost = container.ownerDocument.createElement('div');
  visualHost.dataset.ografMediaPaint = 'true';
  Object.assign(visualHost.style, {
    position: 'relative',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  });
  container.appendChild(visualHost);
  const baseHost = container.ownerDocument.createElement('div');
  baseHost.dataset.ografMediaBase = 'true';
  Object.assign(baseHost.style, {
    position: 'absolute',
    inset: '0',
    zIndex: element.type === 'chart' ? 'auto' : '1',
  });
  visualHost.appendChild(baseHost);
  const baseElement = mediaPaintBaseElement(element);
  if (['image', 'image-sequence', 'lottie'].includes(element.type)) baseHost.style.opacity = '0';
  native.render(baseHost, baseElement, { ...options, requiresImageAlpha: true });
  const size = requestedSize(container, options);
  const padding = textClipPadding(element);
  const layout = requestedSize(container, {});
  // Static captures can mount directly at a rule-resolved size, before any resize event.
  const canvasSize = growMediaSize(
    limitMediaSize({ width: size.width + padding * 2, height: size.height + padding * 2 }),
    paddedSize(layout, layout, padding),
  );
  const canvas = container.ownerDocument.createElement('canvas');
  canvas.width = canvasSize.width;
  canvas.height = canvasSize.height;
  canvas.dataset.ografMediaCanvas = 'true';
  Object.assign(canvas.style, {
    position: 'absolute',
    inset: padding ? `-${padding}px` : '0',
    width: padding ? `calc(100% + ${padding * 2}px)` : '100%',
    height: padding ? `calc(100% + ${padding * 2}px)` : '100%',
    zIndex: element.type === 'chart' ? '1' : '0',
  });
  visualHost.appendChild(canvas);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Media paint requires Canvas 2D rendering support.');
  let source: HTMLVideoElement | HTMLImageElement | LiveMediaElement;
  let fallback: HTMLImageElement | undefined;
  let ready: Promise<void>;
  if (paint.source.kind === 'clip') {
    const video = container.ownerDocument.createElement('video');
    video.dataset.ografMediaClip = 'true';
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.loop = paint.loop;
    video.playbackRate = paint.speed;
    const clipSource = paint.source.src.trim();
    Object.assign(video.style, {
      position: 'absolute',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
    });
    visualHost.appendChild(video);
    source = video;
    if (clipSource) {
      video.src = clipSource;
      video.load();
      ready = waitForMediaClip(video, abort.signal);
    } else {
      visualHost.dataset.ografMediaPending = 'true';
      ready = Promise.resolve();
    }
  } else {
    const live = container.ownerDocument.createElement(LIVE_MEDIA_ELEMENT_TAG) as LiveMediaElement;
    live.dataset.ografMediaLive = 'true';
    live.dataset.sourceTag = paint.source.tag;
    if (paint.source.inputType) live.dataset.inputType = paint.source.inputType;
    live.dataset.version = '1';
    Object.assign(live.style, {
      position: 'absolute',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
    });
    visualHost.appendChild(live);
    source = live;
    if (paint.source.fallback) {
      fallback = container.ownerDocument.createElement('img');
      fallback.src = paint.source.fallback;
      fallback.alt = '';
      Object.assign(fallback.style, {
        position: 'absolute',
        width: '1px',
        height: '1px',
        opacity: '0',
        pointerEvents: 'none',
      });
      visualHost.appendChild(fallback);
    }
    ready = fallback ? waitForImage(fallback, abort.signal) : Promise.resolve();
  }
  const mask = createShaderPaintMask(baseHost, element, canvasSize, {
    fitImageToLayout: true,
    padding,
    refreshTextLayout: () => native.refreshLayout(baseHost),
  });
  const mounted: MountedMediaPaint = {
    container,
    baseHost,
    baseElement,
    element,
    layout,
    display: layout,
    allocation: canvasSize,
    maskSize: canvasSize,
    baseIdentity: JSON.stringify(baseElement),
    paint,
    paintIdentity: JSON.stringify(paint),
    canvas,
    padding,
    context,
    source,
    ...(fallback ? { fallback } : {}),
    abort,
    mask,
    coverage: null,
    native,
    options,
    ready,
    time: 0,
    baseTime: 0,
    playing: false,
    playPending: false,
    requested: 0,
    completed: -1,
    busy: false,
    disposed: false,
    waiters: [],
  };
  mountedMediaPaints.set(container, mounted);
  measureQuality(mounted, 'unavailable', null);
  void ready.catch((error: unknown) => reportFailure(mounted, error));
  requestFrame(mounted, 0);
}

export function updateMediaPaintContent(
  container: HTMLElement,
  element: Element,
  options: RenderOptions,
): boolean {
  const mounted = mountedMediaPaints.get(container);
  const paint = getElementMediaPaint(element);
  if (!mounted || !paint) return false;
  if (mounted.paintIdentity !== JSON.stringify(paint)) return false;
  const baseElement = mediaPaintBaseElement(element);
  const identity = JSON.stringify(baseElement);
  if (mounted.baseIdentity !== identity) {
    if (element.type !== 'chart') return false;
    // Chart data edits must not restart their retained video/live decoder.
    mounted.native.render(mounted.baseHost, baseElement, {
      ...mounted.options,
      requiresImageAlpha: true,
    });
    mounted.baseElement = baseElement;
    mounted.baseIdentity = identity;
    mounted.element = element;
    mounted.maskSize = { width: 0, height: 0 };
  }
  mounted.options = options;
  const size = requestedSize(container, options);
  mounted.allocation = growMediaSize(mounted.allocation, {
    width: size.width + 2 * mounted.padding,
    height: size.height + 2 * mounted.padding,
  });
  requestFrame(mounted, mounted.time, mounted.playing, mounted.baseTime, mounted.baseSequenceFrame);
  return true;
}

export function renderMediaPaintAtTime(
  container: HTMLElement,
  elapsedMs: number,
  playing = false,
  baseElapsedMs = elapsedMs,
  baseSequenceFrame?: ImageSequenceFrameOptions,
): boolean {
  const mounted = mountedMediaPaints.get(container);
  if (!mounted) return false;
  requestFrame(mounted, elapsedMs, playing, baseElapsedMs, baseSequenceFrame);
  return true;
}

export async function waitForMediaPaintContentReady(root: ParentNode): Promise<void> {
  const entries = [root, ...root.querySelectorAll<HTMLElement>('*')]
    .map((element) => mountedMediaPaints.get(element as HTMLElement))
    .filter((entry): entry is MountedMediaPaint => !!entry);
  await Promise.all(
    entries.map((entry) => {
      if (entry.error || entry.disposed || entry.completed >= entry.requested)
        return Promise.resolve();
      return new Promise<void>((resolve) =>
        entry.waiters.push({ revision: entry.requested, resolve }),
      );
    }),
  );
  const failed = entries.find((entry) => entry.error || entry.disposed);
  if (failed) throw failed.error ?? new Error('Media paint was disposed before becoming ready.');
}

export function disposeMediaPaintContent(container: HTMLElement): void {
  const mounted = mountedMediaPaints.get(container);
  if (!mounted) return;
  mounted.disposed = true;
  mounted.abort.abort();
  mounted.mask.dispose();
  mounted.coverage = null;
  mounted.native.dispose(mounted.baseHost);
  if (mounted.source instanceof HTMLVideoElement) {
    mounted.source.pause();
    mounted.source.removeAttribute('src');
    mounted.source.load();
  }
  mounted.canvas.width = mounted.canvas.height = 1;
  settle(mounted);
  mountedMediaPaints.delete(container);
  notifyQuality(container);
}
