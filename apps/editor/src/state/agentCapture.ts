import { measureTextPaint } from './textPaintMeasurement';
import { compareWithReference, type CaptureReference } from './captureComparison';
import type { BrowserCaptureResult as AgentCaptureResult } from '@ograf-editor/agent-tools/browser-capture-result';
import { declareFontFaces, usedFontFaceCss } from '@ograf-editor/ograf-runtime/src/fontEmbedding';
import {
  acquireProjectFonts,
  hasLoadedProjectFont,
  projectFontFaceCss,
  withProjectFonts,
} from './projectFonts';
import { picturesFromCopies, type FrameCopy } from './frameCopies';
import { createLiveElementCapture } from './liveElementCapture';
import { selfStyledCapture, selfStyledCaptureObstacle } from './selfStyledCapture';
import { awaitExportOperation } from './exportAbort';
import { captureViewportCanvas } from './viewportCapture';
import { captureMediaQuality, stripMediaQuality } from './captureMediaQuality';
import { resolvePreviewDataRecord } from './previewData';
import {
  assertStudioRendererPluginsAllowed,
  useRendererPluginSettingsStore,
  type InstalledRendererPlugin,
} from './pluginSettingsStore';
import { resolveStudioRendererComposition } from './studioRendererResolution';
import { compileDescriptor, type CompiledLayer } from '@ograf-editor/codegen';
import {
  applyAnimatedPaint,
  applyCompiledClipPaths,
  applyCompiledMasks,
  applyCompiledLayerVisualState,
  applyCompositionFrameLayout,
  createRuntimeVisualRuleEngine,
  disposeElementContent,
  expandRuntimeCollections,
  finishCompositionFrame,
  isRuntimeCollectionLayerActive,
  publishRuntimeVisualRuleEffect,
  renderAnimatedElementAtTime,
  renderElementContent,
  resolveBoundElement,
  setLottieDeterministicRendering,
  paintBackingSizeForLayer,
  shaderContextCounts,
  shaderStrokePaddingForLayer,
  sampleCompiledLayerVisualState,
  waitForElementContentReady,
  compiledLoopElapsedFrames,
  renderPatternAtElapsed,
  compositionHasBackdropBlur,
  setCompositionBackdropRoot,
  visualRuleLayerVisible,
} from '@ograf-editor/ograf-runtime';
import {
  collectVisualRuleStates,
  computeKeyframeFrames,
  getLayerTransformAtFrame,
  getCompositionOutputRect,
  getLayerPropertyValueAtFrame,
  getTotalFrames,
  imageSequenceFrameIndex,
  isTransformClippedBy,
  valueAtSourcePath,
  type Asset,
  type Composition,
  type Element,
  type FieldValue,
  type Project,
  type TextElement,
  type TextPaintMeasurement,
  resolveElementAssetReferences,
} from '@ograf-editor/scene-model';

/** Bindings can introduce asset: references after descriptor compilation has resolved the base image. */
export function resolveCaptureElement(
  layer: CompiledLayer,
  data: Record<string, unknown>,
  composition: Composition,
  imageNameSources?: Readonly<Record<string, string>>,
): Element {
  return resolveElementAssetReferences(
    resolveBoundElement(layer, data, undefined, imageNameSources),
    composition.assets,
  );
}

export interface AgentCaptureRequest {
  target: 'composition' | 'viewport';
  project: Project;
  compositionId?: string;
  frame: number;
  replayMs?: number;
  maxDimension: number;
  matte: string;
  dataOverrides?: Record<string, FieldValue>;
  /** A picture to compare the composition capture with. */
  reference?: CaptureReference;
}

export type { AgentCaptureResult };

export interface AgentStripRequest {
  project: Project;
  compositionId?: string;
  frames: number[];
  columns: number;
  maxDimension: number;
  labelFrames: boolean;
  matte: string;
}

export interface AgentStripResult extends AgentCaptureResult {
  frames: number[];
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  compositionWidth: number;
  compositionHeight: number;
}

export interface AgentMeasureTextRequest {
  project: Project;
  compositionId?: string;
  layerId: string;
  text?: string;
  frame: number;
}

export interface AgentMeasureTextResult extends Partial<TextPaintMeasurement> {
  layerId: string;
  layerName: string;
  frame: number;
  text: string;
  width: number;
  height: number;
  boxWidth: number;
  boxHeight: number;
  lines: number;
  overflowsParent: boolean;
  /** Distinguishes text-box overflow from intentional ancestor masking. */
  clippedBy: 'parent' | 'own-box' | null;
  appliedFontSize: number;
  appliedFitRatio: number;
  appliedShrinkRatio: number;
  degenerate: boolean;
  resolvedFont: {
    requestedFamily: string;
    resolvedFamily: string;
    resolution: 'inferred';
  };
  clippedAt: number | null;
}

function compositionFor(project: Project, compositionId?: string): Composition {
  const wanted = compositionId ?? project.mainCompositionId;
  const composition = project.compositions.find((item) => item.id === wanted);
  if (!composition) throw new Error(`Composition not found: ${wanted}`);
  return composition;
}

function captureDimensions(width: number, height: number, maxDimension: number) {
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function matteStyle(
  matte: string,
): Pick<CSSStyleDeclaration, 'backgroundColor' | 'backgroundImage' | 'backgroundSize'> {
  if (matte === 'transparent') {
    return { backgroundColor: 'transparent', backgroundImage: 'none', backgroundSize: 'auto' };
  }
  if (matte === 'checker') {
    return {
      backgroundColor: '#d4d7dc',
      backgroundImage: 'conic-gradient(#aeb3bb 25%, #d4d7dc 0 50%, #aeb3bb 0 75%, #d4d7dc 0)',
      backgroundSize: '32px 32px',
    };
  }
  if (/^#[0-9a-f]{6}$/i.test(matte)) {
    return { backgroundColor: matte, backgroundImage: 'none', backgroundSize: 'auto' };
  }
  throw new Error('matte must be "transparent", "checker", or a #RRGGBB colour.');
}

function splitFontFamilies(fontFamily: string): string[] {
  return fontFamily
    .split(',')
    .map((family) => family.trim().replace(/^(['"])(.*)\1$/, '$2'))
    .filter(Boolean);
}

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
]);

export async function inferResolvedFamily(element: TextElement): Promise<string> {
  const families = splitFontFamilies(element.fontFamily);
  for (const family of families) {
    if (GENERIC_FAMILIES.has(family.toLowerCase())) return family;
    const escaped = family.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    // A failed sidecar face from another preview can make check() false even when our
    // embedded face has loaded successfully. Prefer the capture's own registered source.
    if (hasLoadedProjectFont(document, family)) return family;
    // check() alone also returns true for an entirely missing family; require a registered face.
    const registered = [...document.fonts].some(
      (face) =>
        face.status === 'loaded' &&
        splitFontFamilies(face.family)[0]?.toLowerCase() === family.toLowerCase(),
    );
    if (
      registered &&
      document.fonts.check(
        `${element.fontWeight} ${element.fontSize}px "${escaped}"`,
        element.content,
      )
    )
      return family;
    try {
      await new FontFace('__ograf_capture_probe__', `local("${escaped}")`).load();
      return family;
    } catch {
      // Try the next family in the authored fallback stack.
    }
  }
  return families.at(-1) ?? 'sans-serif';
}

async function resolvedFonts(
  composition: Composition,
): Promise<AgentCaptureResult['resolvedFonts']> {
  const textLayers = composition.layers.filter(
    (layer) => layer.isVisible && !layer.isGuide && layer.element.type === 'text',
  );
  return Promise.all(
    textLayers.map(async (layer) => ({
      layerId: layer.id,
      layerName: layer.name,
      requestedFamily: (layer.element as TextElement).fontFamily,
      resolvedFamily: await inferResolvedFamily(layer.element as TextElement),
      resolution: 'inferred' as const,
    })),
  );
}

async function waitForRenderableDom(root: HTMLElement, signal?: AbortSignal): Promise<void> {
  // A certified package may reference sidecar font URLs that are intentionally unavailable while
  // its module is exercised from a temporary blob URL. Do not let one such pending face block all
  // subsequent editor captures forever; the editor's imported data-URI face is already available.
  signal?.throwIfAborted();
  await awaitExportOperation(
    Promise.race([
      document.fonts.ready,
      new Promise<void>((resolve) => window.setTimeout(resolve, 1_000)),
    ]),
    signal,
  );
  const images = [...root.querySelectorAll('img')];
  await awaitExportOperation(
    Promise.all(
      images.map((image) => {
        if (image.complete) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const options = { once: true, signal };
          image.addEventListener('load', () => resolve(), options);
          image.addEventListener('error', () => resolve(), options);
        });
      }),
    ),
    signal,
  );
  await awaitExportOperation(
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    ),
    signal,
  );
}

/** Time an export has spent waiting on Steps. Loops and on-air clocks keep running through it. */
export interface CaptureHold {
  /** Frames held so far, on every Step. */
  frames: number;
  /** Frames held so far on Steps at or after the given composition frame. */
  since(frame: number): number;
}

const captureFrameRenders = new WeakMap<
  HTMLElement,
  (frame?: number, hold?: CaptureHold) => void
>();

/** Layout/font settling may enqueue another shader frame; the PNG must use that completed draw. */
export async function settleCaptureContent(root: HTMLElement, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await awaitExportOperation(waitForElementContentReady(root), signal);
  await waitForRenderableDom(root, signal);
  // Font/image readiness can change intrinsic layout. Re-evaluate from authored samples so
  // repeated captures never accumulate a previous frame's modifier/path transforms.
  signal?.throwIfAborted();
  captureFrameRenders.get(root)?.();
  await awaitExportOperation(waitForElementContentReady(root), signal);
}

/** A static capture samples one settled data snapshot. Publish all targets before resolving
 * any element or pose, including rules hosted on a different layer or targeting a group. */
function prepareCaptureRules(
  descriptor: ReturnType<typeof compileDescriptor>,
  data: Record<string, unknown>,
): void {
  if (!descriptor.layers.some((layer) => layer.visualRules?.length)) return;
  const effects = collectVisualRuleStates(createRuntimeVisualRuleEngine(descriptor.layers), data);
  for (const layer of descriptor.layers)
    publishRuntimeVisualRuleEffect(layer, effects.get(layer.id) ?? null);
}

/** One-off samples may reuse the descriptor with different data. */
export function resolveCaptureFrameLayout(
  descriptor: ReturnType<typeof compileDescriptor>,
  frame: number,
  data: Record<string, unknown>,
  elements?: Map<string, HTMLElement>,
  hold?: CaptureHold,
) {
  prepareCaptureRules(descriptor, data);
  return sampleCaptureFrameLayout(descriptor, frame, data, elements, hold);
}

/** Mounted captures reuse the published rules through font settling and every movie frame. */
function sampleCaptureFrameLayout(
  descriptor: ReturnType<typeof compileDescriptor>,
  frame: number,
  data: Record<string, unknown>,
  elements?: Map<string, HTMLElement>,
  hold?: CaptureHold,
): Map<string, ReturnType<typeof sampleCompiledLayerVisualState>> {
  const states = new Map(
    descriptor.layers.map((layer) => {
      const state = sampleCompiledLayerVisualState(
        layer,
        frame,
        compiledLoopElapsedFrames(descriptor, layer, frame, hold ? (from) => hold.since(from) : 0),
        data,
      );
      state.isVisible =
        visualRuleLayerVisible(layer, data) && isRuntimeCollectionLayerActive(layer, data);
      return [layer.id, state] as const;
    }),
  );
  const context = { timestampMs: ((frame + (hold?.frames ?? 0)) / descriptor.frameRate) * 1000 };
  applyCompositionFrameLayout(descriptor, states, data, elements ?? new Map(), context);
  return states;
}

/** Apply the shared property/loop sample before requesting the exact shader/Lottie timestamp. */
export function renderCaptureElementFrame(
  host: HTMLElement,
  element: Element,
  state: ReturnType<typeof sampleCompiledLayerVisualState>,
  timestampMs: number,
  sequenceTiming?: { imageSequenceFrameRate: number; imageSequenceElapsedMs: number },
): void {
  setLottieDeterministicRendering(host, true);
  if (state.patternFrame !== undefined) renderPatternAtElapsed(host, state.patternFrame);
  applyAnimatedPaint(host, state.paintTracks, state.paintFrame);
  renderAnimatedElementAtTime(host, element, timestampMs, {
    ...sequenceTiming,
    imageSequenceSourceFrame: state.paintTracks.sourceFrame?.[0]?.value,
  });
  // Capture must use the same complete presentation sample as exported lifecycle playback.
  // Paint-only ticking does not apply native scale/wipe channels to ordinary solid objects.
  applyCompiledLayerVisualState(host, state, timestampMs);
}

function fitPrefixIndex(
  content: HTMLElement,
  text: string,
  width: number,
  height: number,
  strokeExpansion = 0,
): number {
  let lower = 0;
  let upper = text.length;
  while (lower < upper) {
    const candidate = Math.ceil((lower + upper) / 2);
    content.textContent = text.slice(0, candidate);
    const measured = renderedTextMetrics(content);
    if (
      measured.width + strokeExpansion <= width + 0.5 &&
      measured.height + strokeExpansion <= height + 0.5
    ) {
      lower = candidate;
    } else {
      upper = candidate - 1;
    }
  }
  content.textContent = text;
  return lower;
}

function renderedTextMetrics(content: HTMLElement): {
  width: number;
  height: number;
  lines: number;
} {
  const rectangles: DOMRect[] = [];
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    rectangles.push(...range.getClientRects());
    range.detach();
  }
  if (rectangles.length === 0) return { width: 0, height: 0, lines: 1 };
  const top = Math.min(...rectangles.map((rectangle) => rectangle.top));
  const bottom = Math.max(...rectangles.map((rectangle) => rectangle.bottom));
  const lineTops = new Set(rectangles.map((rectangle) => Math.round(rectangle.top * 10) / 10));
  return {
    width: Math.max(...rectangles.map((rectangle) => rectangle.width)),
    height: bottom - top,
    lines: Math.max(1, lineTops.size),
  };
}

let fontDeclarations = 0;

/**
 * The fonts a picture of a capture tree embeds: the faces its text is set in. They do not change
 * between frames of one mounted composition.
 */
async function captureFontCss(
  root: HTMLElement,
  fontAssets: readonly Asset[],
  signal?: AbortSignal,
  source?: 'computed',
): Promise<string> {
  // A project's faces are registered by script, so they are declared while this reads them.
  const withdraw = declareFontFaces(
    root.ownerDocument,
    `capture-${(fontDeclarations += 1)}`,
    projectFontFaceCss(fontAssets),
  );
  try {
    return await awaitExportOperation(
      source === 'computed'
        ? usedFontFaceCss(root, true, 'computed')
        : usedFontFaceCss(root, false),
      signal,
    );
  } finally {
    withdraw();
  }
}

const LAYER_MASK_CONTENT = '[data-ograf-layer-mask-id]';

/** A capture layer that is hidden or fully see-through paints nothing in this frame. */
function captureLayerPaints(node: HTMLElement): boolean {
  if (node.dataset?.agentCaptureLayer !== 'true') return true;
  return node.style.display !== 'none' && node.style.opacity !== '0';
}

/** What draws a capture tree, which the runtime built, from its own markup. */
function captureTreeDrawer(
  root: HTMLElement,
  originalWidth: number,
  originalHeight: number,
  output: { width: number; height: number },
  style: Partial<CSSStyleDeclaration> | undefined,
  fontEmbedCSS: string,
  /** Leave out layers that paint nothing. */
  skipUnseenLayers = false,
): (signal?: AbortSignal) => Promise<HTMLCanvasElement> {
  const draw = selfStyledCapture(root, {
    width: originalWidth,
    height: originalHeight,
    canvasWidth: output.width,
    canvasHeight: output.height,
    style: style ?? {},
    fontEmbedCSS,
    // A masked layer may draw from a source layer that is itself hidden, so those keep every layer.
    ...(skipUnseenLayers && !root.querySelector(LAYER_MASK_CONTENT)
      ? { filter: captureLayerPaints }
      : {}),
  });
  return async (signal) => {
    const obstacle = selfStyledCaptureObstacle(root);
    if (obstacle) throw new Error(`The composition cannot be pictured: it holds ${obstacle}.`);
    return draw(signal);
  };
}

/** PNG data of a canvas, without the `data:` prefix. */
function pngData(canvas: HTMLCanvasElement): string {
  const encoded = canvas.toDataURL('image/png');
  const separator = encoded.indexOf(',');
  if (separator < 0) throw new Error('Browser PNG encoder returned invalid data.');
  return encoded.slice(separator + 1);
}

/** A picture of a capture tree, no larger than `maxDimension` on its longer side. */
export async function rasterize(
  root: HTMLElement,
  originalWidth: number,
  originalHeight: number,
  maxDimension: number,
  style?: Partial<CSSStyleDeclaration>,
  fontAssets: readonly Asset[] = [],
  signal?: AbortSignal,
  fontSource?: 'computed',
) {
  signal?.throwIfAborted();
  const output = captureDimensions(originalWidth, originalHeight, maxDimension);
  const canvas = await captureTreeDrawer(
    root,
    originalWidth,
    originalHeight,
    output,
    style,
    await captureFontCss(root, fontAssets, signal, fontSource),
  )(signal);
  signal?.throwIfAborted();
  return { ...output, data: pngData(canvas) };
}

/**
 * A picture of Studio's own window. Its look comes from the application's stylesheets, not from
 * its markup, so its viewport adapter retains computed styles rather than the composition drawer.
 */
async function rasterizeViewport(
  root: HTMLElement,
  originalWidth: number,
  originalHeight: number,
  maxDimension: number,
  fontAssets: readonly Asset[],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const output = captureDimensions(originalWidth, originalHeight, maxDimension);
  const fontEmbedCSS = await captureFontCss(root, fontAssets, signal, 'computed');
  const canvas = await awaitExportOperation(
    captureViewportCanvas(
      root,
      {
        width: originalWidth,
        height: originalHeight,
        canvasWidth: output.width,
        canvasHeight: output.height,
        fontEmbedCSS,
      },
      signal,
    ),
    signal,
  );
  signal?.throwIfAborted();
  return { ...output, data: pngData(canvas) };
}

function captureRoot(composition: Composition, matte: string): HTMLDivElement {
  const root = document.createElement('div');
  const output = getCompositionOutputRect(composition);
  Object.assign(root.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    zIndex: '-2147483647',
    width: `${output.width}px`,
    height: `${output.height}px`,
    overflow: 'hidden',
    pointerEvents: 'none',
    ...matteStyle(matte),
  });
  return root;
}

function buildCompositionDom(
  composition: Composition,
  frame: number,
  matte: string,
  dataOverrides?: Record<string, FieldValue>,
  mediaOutputScale?: { width: number; height: number },
): HTMLDivElement {
  const data = {
    ...Object.fromEntries(composition.dataFields.map((field) => [field.key, field.defaultValue])),
    ...dataOverrides,
  };
  const descriptor = expandRuntimeCollections(compileDescriptor(composition));
  prepareCaptureRules(descriptor, data);
  const output = getCompositionOutputRect(composition);
  const root = captureRoot(composition, matte);
  const compositionRoot = document.createElement('div');
  Object.assign(compositionRoot.style, {
    position: 'absolute',
    left: `${-output.x}px`,
    top: `${-output.y}px`,
    width: `${composition.width}px`,
    height: `${composition.height}px`,
    overflow: 'hidden',
    backgroundColor: descriptor.backgroundColor,
    isolation: 'isolate',
  });
  root.appendChild(compositionRoot);
  setCompositionBackdropRoot(compositionRoot, compositionHasBackdropBlur(composition.layers));

  const rendered = new Map<string, HTMLElement>();
  const resolvedElements = new Map<string, Element>();
  try {
    for (const layer of descriptor.layers) {
      const state = sampleCompiledLayerVisualState(
        layer,
        frame,
        compiledLoopElapsedFrames(descriptor, layer, frame),
        data,
      );
      const transform = state.transform;
      const layerRoot = document.createElement('div');
      layerRoot.dataset.agentCaptureLayer = 'true';
      layerRoot.dataset.agentCaptureLayerId = layer.id;
      Object.assign(layerRoot.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        boxSizing: 'border-box',
        width: `${transform.width}px`,
        height: `${transform.height}px`,
        opacity: String(transform.opacity),
        mixBlendMode: layer.blendMode === 'normal' ? '' : layer.blendMode,
        transform: `translate(${transform.x}px, ${transform.y}px) rotate(${transform.rotation}deg)`,
        transformOrigin: `${transform.transformOriginX * 100}% ${transform.transformOriginY * 100}%`,
      });
      const element = resolveCaptureElement(layer, data, composition, descriptor.imageNameSources);
      compositionRoot.appendChild(layerRoot);
      renderElementContent(
        layerRoot,
        element,
        element.type === 'image-sequence'
          ? imageSequenceFrameIndex(
              element,
              (frame / composition.frameRate) * 1000,
              composition.frameRate,
              state.paintTracks.sourceFrame?.[0]?.value,
            )
          : 0,
        {
          frameRate: composition.frameRate,
          rendererPlugins: descriptor.rendererPlugins,
          chartMarkAnimations: layer.chartMarkAnimations,
          shaderBackingSize: paintBackingSizeForLayer(layer, element),
          mediaOutputScale,
          shaderStrokePadding: shaderStrokePaddingForLayer(layer),
        },
      );
      rendered.set(layer.id, layerRoot);
      resolvedElements.set(layer.id, element);
    }
    // The mounted tree can be sampled again at another frame: an export renders a whole timeline.
    const renderFrame = (at = frame, hold?: CaptureHold) => {
      const states = sampleCaptureFrameLayout(descriptor, at, data, rendered, hold);
      const timestampMs = ((at + (hold?.frames ?? 0)) / descriptor.frameRate) * 1000;
      for (const layer of descriptor.layers) {
        const host = rendered.get(layer.id),
          state = states.get(layer.id);
        const element = resolvedElements.get(layer.id);
        if (!host || !state || !element) continue;
        const start = element.type === 'image-sequence' ? (element.startFrame ?? 0) : 0;
        const heldSequenceFrames = at >= start ? (hold?.since(start) ?? 0) : 0;
        renderCaptureElementFrame(
          host,
          element,
          state,
          timestampMs,
          element.type === 'image-sequence'
            ? {
                imageSequenceFrameRate: descriptor.frameRate,
                imageSequenceElapsedMs: ((at + heldSequenceFrames) / descriptor.frameRate) * 1000,
              }
            : undefined,
        );
      }
      // The detached pass starts loading assets. Measure path glyphs only after mount,
      // when settleCaptureContent replays this frame with the actual font metrics.
      if (root.isConnected) {
        finishCompositionFrame(descriptor, states, data, rendered, (layer) =>
          resolvedElements.get(layer.id)!,
        );
      }
    };
    captureFrameRenders.set(root, renderFrame);
    renderFrame();
    return root;
  } catch (error) {
    // Shader compilation/drawing can fail before the detached capture tree is returned.
    // Release every context mounted so far, including the layer that failed to render.
    for (const layer of root.querySelectorAll<HTMLElement>('[data-agent-capture-layer]')) {
      disposeElementContent(layer);
    }
    throw error;
  }
}

async function captureComposition(
  request: AgentCaptureRequest,
  composition: Composition,
  signal?: AbortSignal,
): Promise<AgentCaptureResult> {
  signal?.throwIfAborted();
  if (request.replayMs !== undefined) {
    if (!request.project.supportsRealTime)
      throw new Error('Replay capture requires a template with real-time playback enabled.');
    const { captureReplay } = await import('./agentReplayCapture');
    const { width, height } = getCompositionOutputRect(composition);
    const wrapper = captureRoot(composition, request.matte);
    const raster = await captureReplay(
      compileDescriptor(composition),
      resolvePreviewDataRecord(composition, request.dataOverrides ?? {}),
      request.replayMs,
      wrapper,
      async (lifetime, scene) => ({
        ...captureMediaQuality(composition, scene, 'replay'),
        ...(await rasterize(
          wrapper,
          width,
          height,
          request.maxDimension,
          { zIndex: 'auto' },
          composition.assets,
          lifetime,
          // The running graphic's text is inside a shadow tree. Inline-only discovery
          // cannot see those faces when flattening that tree into the PNG's SVG.
          'computed',
        )),
      }),
      signal,
    );
    return {
      mimeType: 'image/png',
      ...raster,
      replayMs: request.replayMs,
      originalWidth: width,
      originalHeight: height,
      resolvedFonts: await awaitExportOperation(resolvedFonts(composition), signal),
    };
  }
  const totalFrames = getTotalFrames(composition);
  if (request.frame > totalFrames) {
    throw new Error(
      `Frame ${request.frame} is beyond the composition's final animated frame ${totalFrames}.`,
    );
  }

  const wrapper = buildCompositionDom(
    composition,
    request.frame,
    request.matte,
    request.dataOverrides,
  );
  document.body.appendChild(wrapper);
  const output = getCompositionOutputRect(composition);

  try {
    await settleCaptureContent(wrapper, signal);
    const media = captureMediaQuality(composition, wrapper, 'composition', request.frame);
    const raster = await rasterize(
      wrapper,
      output.width,
      output.height,
      request.maxDimension,
      { zIndex: 'auto' },
      composition.assets,
      signal,
    );
    signal?.throwIfAborted();
    return {
      mimeType: 'image/png',
      ...media,
      ...raster,
      originalWidth: output.width,
      originalHeight: output.height,
      resolvedFonts: await awaitExportOperation(resolvedFonts(composition), signal),
      runtimeCollections: composition.runtimeCollections.map((collection) => {
        const field = composition.dataFields.find(
          (candidate) => candidate.id === collection.fieldId,
        );
        const value = field ? (request.dataOverrides?.[field.key] ?? field.defaultValue) : [];
        const receivedCount = Array.isArray(value) ? value.length : 0;
        return {
          id: collection.id,
          name: collection.name,
          receivedCount,
          renderedCount: Math.min(receivedCount, collection.capacity),
          capacity: collection.capacity,
          truncated: receivedCount > collection.capacity,
        };
      }),
    };
  } finally {
    for (const layer of wrapper.querySelectorAll<HTMLElement>('[data-agent-capture-layer]')) {
      disposeElementContent(layer);
    }
    wrapper.remove();
  }
}

async function captureViewport(
  request: AgentCaptureRequest,
  signal?: AbortSignal,
): Promise<AgentCaptureResult> {
  const root = document.getElementById('root');
  if (!root) throw new Error('Editor root element is unavailable.');
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  await settleCaptureContent(root, signal);
  const composition = compositionFor(request.project, request.compositionId);
  const media = captureMediaQuality(composition, root, 'viewport');
  const raster = await rasterizeViewport(
    root,
    originalWidth,
    originalHeight,
    request.maxDimension,
    composition.assets,
    signal,
  );
  signal?.throwIfAborted();
  return {
    mimeType: 'image/png',
    ...media,
    ...raster,
    originalWidth,
    originalHeight,
    resolvedFonts: await awaitExportOperation(resolvedFonts(composition), signal),
  };
}

function imageFromPngBase64(data: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener(
      'error',
      () => reject(new Error('Could not decode captured PNG tile.')),
      {
        once: true,
      },
    );
    image.src = `data:image/png;base64,${data}`;
  });
}

/** Renders representative frames with the same capture path and composites one labeled PNG. */
export async function renderAgentStripPng(request: AgentStripRequest): Promise<AgentStripResult> {
  const composition = compositionFor(request.project, request.compositionId);
  const totalFrames = getTotalFrames(composition);
  const frames = [...new Set(request.frames)].sort((a, b) => a - b);
  if (frames.length === 0) throw new Error('At least one strip frame is required.');
  if (frames.length > 12) throw new Error('A frame strip supports at most 12 frames.');
  const invalidFrame = frames.find((frame) => frame < 0 || frame > totalFrames);
  if (invalidFrame !== undefined) {
    throw new Error(`Frame ${invalidFrame} is outside the composition range 0–${totalFrames}.`);
  }

  const tiles = [] as AgentCaptureResult[];
  for (const frame of frames) {
    tiles.push(
      await captureAgentPng({
        target: 'composition',
        project: request.project,
        compositionId: composition.id,
        frame,
        maxDimension: request.maxDimension,
        matte: request.matte,
      }),
    );
  }

  const tileWidth = tiles[0]!.width;
  const tileHeight = tiles[0]!.height;
  const columns = Math.max(1, Math.min(request.columns, frames.length));
  const rows = Math.ceil(frames.length / columns);
  const gutter = 8;
  const width = columns * tileWidth + (columns - 1) * gutter;
  const height = rows * tileHeight + (rows - 1) * gutter;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Browser canvas 2D context is unavailable.');
  context.fillStyle = '#15161a';
  context.fillRect(0, 0, width, height);

  for (let index = 0; index < tiles.length; index++) {
    const image = await imageFromPngBase64(tiles[index]!.data);
    const x = (index % columns) * (tileWidth + gutter);
    const y = Math.floor(index / columns) * (tileHeight + gutter);
    context.drawImage(image, x, y, tileWidth, tileHeight);
    if (request.labelFrames) {
      const label = `Frame ${frames[index]}`;
      context.font = '600 13px system-ui, sans-serif';
      const labelWidth = Math.ceil(context.measureText(label).width) + 14;
      context.fillStyle = 'rgba(0, 0, 0, 0.72)';
      context.fillRect(x + 6, y + 6, labelWidth, 24);
      context.fillStyle = '#ffffff';
      context.textBaseline = 'middle';
      context.fillText(label, x + 13, y + 18);
    }
  }

  const encoded = canvas.toDataURL('image/png');
  const separator = encoded.indexOf(',');
  if (separator < 0) throw new Error('Browser PNG encoder returned invalid strip data.');
  return {
    mimeType: 'image/png',
    data: encoded.slice(separator + 1),
    width,
    height,
    originalWidth: width,
    originalHeight: height,
    resolvedFonts: tiles[0]!.resolvedFonts,
    runtimeCollections: tiles[0]!.runtimeCollections,
    ...stripMediaQuality(tiles),
    frames,
    columns,
    rows,
    tileWidth,
    tileHeight,
    compositionWidth: composition.width,
    compositionHeight: composition.height,
  };
}

/** Text diagnostics accept authored IDs, including collection prototypes and editor-only guides. */
export function compileTextMeasurement(composition: Composition, sourceLayerId: string) {
  const descriptor = expandRuntimeCollections(
    compileDescriptor(composition, { includeGuides: true }),
  );
  const layer =
    descriptor.layers.find((candidate) => candidate.id === sourceLayerId) ??
    descriptor.layers.find(
      (candidate) => candidate.collectionItem?.prototypeLayerId === sourceLayerId,
    );
  if (!layer) throw new Error(`Text layer could not be compiled for measurement: ${sourceLayerId}`);
  const data = Object.fromEntries(
    composition.dataFields.map((field) => [field.key, field.defaultValue]),
  );
  prepareCaptureRules(descriptor, data);
  return { descriptor, layer, data };
}

/** Measures text with the real browser font and runtime text renderer without touching project state. */
async function measureTextWithRegisteredFonts(
  request: AgentMeasureTextRequest,
): Promise<AgentMeasureTextResult> {
  const composition = compositionFor(request.project, request.compositionId);
  const layer = composition.layers.find((candidate) => candidate.id === request.layerId);
  if (!layer) throw new Error(`Layer not found: ${request.layerId}`);
  if (layer.element.type !== 'text')
    throw new Error(`Layer ${request.layerId} is not a text layer.`);
  const frame = Math.max(0, Math.min(getTotalFrames(composition), Math.round(request.frame)));
  const contentBinding = layer.bindings.find((binding) => binding.targetProperty === 'content');
  const boundField = contentBinding
    ? composition.dataFields.find((field) => field.id === contentBinding.fieldId)
    : undefined;
  const rootDefault =
    boundField?.type === 'array' && Array.isArray(boundField.defaultValue)
      ? boundField.defaultValue[0]
      : boundField?.defaultValue;
  const defaultValue = valueAtSourcePath(rootDefault, contentBinding?.sourcePath);
  const text = request.text ?? String(defaultValue ?? layer.element.content);
  const element: TextElement = {
    ...layer.element,
    content: text,
    strokeWidth: getLayerPropertyValueAtFrame(layer, 'strokeWidth', frame),
  };
  const measuredComposition = {
    ...composition,
    layers: composition.layers.map((candidate) =>
      candidate.id === layer.id
        ? {
            ...candidate,
            element,
            bindings: candidate.bindings.filter((binding) => binding.targetProperty !== 'content'),
          }
        : candidate,
    ),
  };
  const {
    descriptor,
    layer: compiled,
    data,
  } = compileTextMeasurement(measuredComposition, layer.id);
  const transform = sampleCompiledLayerVisualState(
    compiled,
    frame,
    compiledLoopElapsedFrames(descriptor, compiled, frame),
    data,
  ).transform;
  const renderedElement = resolveCaptureElement(
    compiled,
    data,
    measuredComposition,
    descriptor.imageNameSources,
  );
  const host = document.createElement('div');
  Object.assign(host.style, {
    position: 'fixed',
    left: '-100000px',
    top: '0',
    width: `${transform.width}px`,
    height: `${transform.height}px`,
    boxSizing: 'border-box',
    pointerEvents: 'none',
  });
  renderElementContent(host, renderedElement);
  document.body.appendChild(host);
  try {
    await waitForElementContentReady(host);
    await waitForRenderableDom(host);
    const states = sampleCaptureFrameLayout(
      descriptor,
      frame,
      data,
      new Map([[compiled.id, host]]),
    );
    const resolvedState = states.get(compiled.id)!;
    renderCaptureElementFrame(
      host,
      renderedElement,
      resolvedState,
      (frame / descriptor.frameRate) * 1000,
    );
    await waitForElementContentReady(host);
    // Data/layout can resize the box; let native text fitting settle at its final dimensions.
    await waitForRenderableDom(host);
    const nativeHost = host.querySelector<HTMLElement>('[data-ograf-shader-base]') ?? host;
    const content = nativeHost.firstElementChild as HTMLElement | null;
    if (!content) throw new Error('Browser text renderer produced no measurable content.');
    const layout = renderedTextMetrics(content);
    const strokeExpansion = Math.max(0, element.strokeWidth);
    const measuredFit = content.dataset.ografFitOverflow;
    const layoutOverflow =
      measuredFit !== undefined
        ? measuredFit === 'true'
        : element.autoFit !== 'squeeze' &&
          (layout.width + strokeExpansion > host.clientWidth + 0.5 ||
            layout.height + strokeExpansion > host.clientHeight + 0.5);
    const appliedFontSize =
      resolvedState.textFit?.fontSize ??
      Number(content.dataset.ografAppliedFontSize ?? element.fontSize);
    const appliedFitRatio =
      Number(content.dataset.ografFitScaleX ?? content.dataset.ografFitRatio ?? 1) *
      (resolvedState.textFit?.scaleX ?? 1);
    const appliedShrinkRatio =
      Number(
        content.dataset.ografFitScaleY ??
          (element.autoFit === 'shrink-to-fit' ? (content.dataset.ografShrinkRatio ?? 1) : 1),
      ) * (resolvedState.textFit?.scaleY ?? 1);
    const degenerate =
      measuredFit !== undefined ||
      element.autoFit === 'fit-to-width' ||
      element.autoFit === 'squeeze'
        ? content.dataset.ografFitDegenerate === 'true'
        : content.dataset.ografShrinkDegenerate === 'true';
    const clippingParent = layer.parentId
      ? composition.layers.find(
          (candidate) => candidate.id === layer.parentId && candidate.clipChildren,
        )
      : undefined;
    const clippedByParent = clippingParent
      ? isTransformClippedBy(
          resolvedState.transform,
          states.get(compiled.clipParentId ?? clippingParent.id)?.transform ??
            getLayerTransformAtFrame(clippingParent, frame),
        )
      : false;
    const hosts = new Map([[compiled.id, host]]);
    applyCompiledClipPaths(descriptor, hosts, states);
    if (compiled.mask) {
      // Only the text is mounted here. Resolve bound and embedded mask artwork just as a
      // mounted source would before the runtime reads it, including nested masks.
      const seen = new Set<string>();
      let sourceId: string | undefined = compiled.mask.sourceLayerId;
      while (sourceId && !seen.has(sourceId)) {
        seen.add(sourceId);
        const source = descriptor.layers.find((candidate) => candidate.id === sourceId);
        if (!source) throw new Error('Text mask source is missing.');
        source.element = resolveCaptureElement(
          source,
          data,
          measuredComposition,
          descriptor.imageNameSources,
        );
        sourceId = source.mask?.sourceLayerId;
      }
      applyCompiledMasks(descriptor, hosts, states, data);
    }
    const holds = new Set(
      composition.keyframes.filter((key) => key.role === 'step').map((key) => key.id),
    );
    const atHold = computeKeyframeFrames(composition).some(
      (key) => holds.has(key.keyframeId) && key.frame === frame,
    );
    const paint = await measureTextPaint(
      host,
      content,
      parseFloat(host.style.left),
      Math.ceil(appliedFontSize * 0.6 + strokeExpansion),
      await captureFontCss(host, composition.assets),
      !!layer.crop,
      compiled.clipParentId ?? undefined,
      compiled.mask?.sourceLayerId,
    );
    const overflowsParent =
      paint.measurementStatus === 'measured'
        ? !!paint.clippingOwners?.includes('own-box')
        : layoutOverflow;
    return {
      ...paint,
      transitionClipping:
        !!paint.inkClipped &&
        !atHold &&
        !!paint.clippingOwners?.every((owner) => owner === 'mask' || owner === 'reveal'),
      layoutOverflow,
      layerId: layer.id,
      layerName: layer.name,
      frame,
      text,
      width: layout.width + strokeExpansion,
      height: layout.height + strokeExpansion,
      boxWidth: host.clientWidth,
      boxHeight: host.clientHeight,
      lines: layout.lines,
      overflowsParent,
      clippedBy: overflowsParent
        ? 'own-box'
        : (paint.clippingOwners?.includes('parent') ?? clippedByParent)
          ? 'parent'
          : null,
      appliedFontSize,
      appliedFitRatio,
      appliedShrinkRatio,
      degenerate,
      resolvedFont: {
        requestedFamily: element.fontFamily,
        resolvedFamily: await inferResolvedFamily(element),
        resolution: 'inferred',
      },
      clippedAt: overflowsParent
        ? fitPrefixIndex(content, text, host.clientWidth, host.clientHeight, strokeExpansion)
        : null,
    };
  } finally {
    disposeElementContent(host);
    host.remove();
  }
}

export async function measureAgentText(
  request: AgentMeasureTextRequest,
): Promise<AgentMeasureTextResult> {
  const composition = compositionFor(request.project, request.compositionId);
  return withProjectFonts(document, composition.assets, () =>
    measureTextWithRegisteredFonts(request),
  );
}

/** Preflight the same renderer snapshots the detached capture will mount. */
async function acquireCaptureResources(
  authored: Composition,
  signal?: AbortSignal,
  rendererSnapshot?: readonly InstalledRendererPlugin[],
) {
  if (!rendererSnapshot && authored.rendererPlugins?.length) {
    await awaitExportOperation(useRendererPluginSettingsStore.getState().initialize(), signal);
    signal?.throwIfAborted();
  }
  const composition = resolveStudioRendererComposition(
    authored,
    rendererSnapshot ?? useRendererPluginSettingsStore.getState().installed,
  );
  assertStudioRendererPluginsAllowed(compileDescriptor(composition).rendererPlugins ?? []);
  const lease = acquireProjectFonts(document, composition.assets);
  try {
    await awaitExportOperation(lease.ready, signal);
    signal?.throwIfAborted();
  } catch (error) {
    lease.dispose();
    throw error;
  }
  return { composition, lease };
}

/** A composition mounted once and sampled frame by frame. */
export interface MountedCompositionFrames {
  width: number;
  height: number;
  /** How many frames render at once. More may be asked for; they wait for their turn. */
  copies: number;
  /**
   * The picture at a composition frame. Pictures are handed out in the order they were asked
   * for, whichever is ready first. The caller closes it.
   */
  pictureAt(frame: number, hold?: CaptureHold): Promise<ImageBitmap>;
  dispose(): void;
}

/** One mounted tree of the composition, and whether the page hands over its picture of it. */
interface MountedFrameCopy extends FrameCopy<[frame: number, hold?: CaptureHold]> {
  paints: boolean;
  dispose(): void;
}

/**
 * A browser keeps about sixteen WebGL contexts for a page and drops the oldest beyond that. Each
 * shader of each copy holds one, so the copies together stay well inside the limit.
 */
const SHADER_CONTEXT_BUDGET = 12;

/**
 * Mounts a composition for an export that renders its whole timeline. Building the tree, loading
 * its images and embedding its fonts happen once; each frame only re-samples and takes a picture.
 *
 * Where the browser can draw a canvas's children, the picture is the one the page itself paints,
 * one per screen refresh for each mounted tree, so up to `copies` trees are mounted and render
 * different frames in the same refresh. Elsewhere, and from the moment the page is hidden, a
 * frame is drawn from a copy of the tree, one at a time, from the tree's own markup.
 */
export async function mountCompositionFrames(
  authored: Composition,
  matte: string,
  signal?: AbortSignal,
  rasterSize?: { width: number; height: number },
  copies = 1,
): Promise<MountedCompositionFrames> {
  signal?.throwIfAborted();
  const { composition, lease } = await acquireCaptureResources(authored, signal);
  const layout = getCompositionOutputRect(composition);
  const output = rasterSize ?? layout;
  // The fonts are the same for every copy of the tree.
  let fontCss: Promise<string> | undefined;

  const mountCopy = async (): Promise<MountedFrameCopy> => {
    let wrapper: HTMLDivElement | undefined;
    const live = createLiveElementCapture(layout, output);
    const unmount = () => {
      for (const layer of wrapper?.querySelectorAll<HTMLElement>('[data-agent-capture-layer]') ??
        [])
        disposeElementContent(layer);
      wrapper?.remove();
      wrapper = undefined;
    };
    const mount = async () => {
      wrapper = buildCompositionDom(composition, 0, matte, undefined, {
        width: output.width / layout.width,
        height: output.height / layout.height,
      });
      // The tree is mounted where it will be drawn from the start: moving it later would restart
      // what it is playing.
      if (live) live.adopt(wrapper);
      else document.body.appendChild(wrapper);
      await settleCaptureContent(wrapper, signal);
      return wrapper;
    };
    const dispose = () => {
      unmount();
      live?.dispose();
    };
    try {
      const root = await mount();
      const fontEmbedCSS = await (fontCss ??= captureFontCss(root, composition.assets, signal));
      const draw = captureTreeDrawer(
        root,
        layout.width,
        layout.height,
        output,
        { zIndex: 'auto' },
        fontEmbedCSS,
        true,
      );
      return {
        paints: live !== null,
        async painted(frame, hold) {
          if (!live) return null;
          captureFrameRenders.get(root)?.(frame, hold);
          await awaitExportOperation(waitForElementContentReady(root, 'submitted'), signal);
          // The GPU's word that the frame is done takes about as long as the page's next paint,
          // and that paint does not need it, so the two are waited for together.
          const completed = awaitExportOperation(waitForElementContentReady(root), signal);
          completed.catch(() => undefined);
          const picture = await live.pictureOf(root, signal);
          try {
            await completed;
          } catch (error) {
            picture?.close();
            throw error;
          }
          return picture;
        },
        async copied(frame, hold) {
          captureFrameRenders.get(root)?.(frame, hold);
          await awaitExportOperation(waitForElementContentReady(root), signal);
          const canvas = await draw(signal);
          try {
            return await awaitExportOperation(createImageBitmap(canvas), signal);
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        },
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  };

  const mounted: MountedFrameCopy[] = [];
  const dispose = () => {
    for (const copy of mounted.splice(0)) copy.dispose();
    lease.dispose();
  };
  try {
    const contextsBefore = shaderContextCounts().live;
    const first = await mountCopy();
    mounted.push(first);
    if (first.paints && copies > 1) {
      const contexts = shaderContextCounts().live;
      const each = contexts - contextsBefore;
      const room = each > 0 ? Math.floor((SHADER_CONTEXT_BUDGET - contexts) / each) : copies;
      const more = await Promise.allSettled(
        Array.from({ length: Math.max(0, Math.min(copies - 1, room)) }, mountCopy),
      );
      for (const copy of more) if (copy.status === 'fulfilled') mounted.push(copy.value);
      const failed = more.find((copy) => copy.status === 'rejected');
      if (failed) throw failed.reason;
    }

    const pictureOf = picturesFromCopies(mounted, first.paints);
    return {
      width: output.width,
      height: output.height,
      copies: mounted.length,
      async pictureAt(frame, hold) {
        signal?.throwIfAborted();
        return pictureOf(frame, hold);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Rasterizes the real browser renderer without changing editor state or the authoring revision. */
export async function captureAgentPng(
  request: AgentCaptureRequest,
  signal?: AbortSignal,
  rendererSnapshot?: readonly InstalledRendererPlugin[],
): Promise<AgentCaptureResult> {
  try {
    signal?.throwIfAborted();
    const authored = compositionFor(request.project, request.compositionId);
    const { composition, lease } = await acquireCaptureResources(
      authored,
      signal,
      rendererSnapshot,
    );
    try {
      const capture = await (request.target === 'viewport'
        ? captureViewport(request, signal)
        : captureComposition(request, composition, signal));
      if (!request.reference) return capture;
      signal?.throwIfAborted();
      return { ...capture, comparison: await compareWithReference(capture, request.reference) };
    } finally {
      lease.dispose();
    }
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof Error) throw cause;
    if (
      cause &&
      typeof cause === 'object' &&
      'message' in cause &&
      typeof cause.message === 'string'
    )
      throw new Error(cause.message);
    throw new Error(
      'An image could not be decoded for PNG capture. Check the template’s image assets and image URLs.',
    );
  }
}
