import { GraphicElement } from '@ograf-editor/ograf-runtime';
import type { CompiledGraphicDescriptor, ReturnPayload } from '@ograf-editor/ograf-types';
import type { FieldValue } from '@ograf-editor/scene-model';
import { awaitExportOperation } from './exportAbort';

// Custom element registrations live for the lifetime of the document. Bind the descriptor
// to the instance so repeated captures do not retain each project's fonts, images and scripts.
class ReplayGraphic extends GraphicElement {
  snapshot!: CompiledGraphicDescriptor;
  protected override get descriptor() {
    return this.snapshot;
  }
}

function check(result: ReturnPayload | undefined) {
  if (result && result.statusCode >= 400)
    throw new Error(result.statusMessage || 'The replay graphic failed to load or play.');
}

/** Play a disposable copy of a single template. Never consult Preview, its controls or Program. */
export async function captureReplay<T>(
  descriptor: CompiledGraphicDescriptor,
  data: Record<string, FieldValue>,
  elapsedMs: number,
  root: HTMLElement,
  picture: (signal: AbortSignal, scene: ShadowRoot | null) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!Number.isInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 10_000)
    throw new Error('replayMs must be an integer between 0 and 10000.');
  if (!descriptor.stepCount) throw new Error('Replay capture needs a Step to take in.');
  signal?.throwIfAborted();
  const tag = 'ograf-studio-replay-capture';
  if (!customElements.get(tag)) customElements.define(tag, ReplayGraphic);
  const graphic = document.createElement(tag) as ReplayGraphic;
  // Media actions and Function commands must never play sound during a capture.
  graphic.snapshot = {
    ...descriptor,
    mediaCues: descriptor.mediaCues?.map((cue) => ({ ...cue, muted: true })),
  };
  const failure = new AbortController();
  const lifetime = AbortSignal.any(signal ? [failure.signal, signal] : [failure.signal]);
  const abort = (reason: unknown) => failure.abort(reason);
  graphic.addEventListener('ograf-function-error', (event) => {
    event.stopPropagation();
    abort(new Error((event as CustomEvent<{ message: string }>).detail.message));
  });
  root.inert = true;
  root.setAttribute('aria-hidden', 'true');
  let delay: ReturnType<typeof setTimeout> | undefined;
  try {
    root.append(graphic);
    document.body.append(root);
    check(
      await awaitExportOperation(
        graphic.load({
          data,
          renderType: 'realtime',
          renderCharacteristics: {
            resolution: { width: descriptor.width, height: descriptor.height },
            frameRate: descriptor.frameRate,
            accessToPublicInternet: false,
          },
        }),
        lifetime,
      ),
    );
    lifetime.throwIfAborted();
    // Play resolves at the first Step. Start the capture clock immediately so a caller
    // can also inspect a moment during the entrance, before the Step is reached.
    void graphic.playAction({ goto: 0 }).then(check).catch(abort);
    await awaitExportOperation(
      new Promise<void>((resolve) => {
        delay = setTimeout(resolve, elapsedMs);
      }),
      lifetime,
    );
    lifetime.throwIfAborted();
    return await awaitExportOperation(picture(lifetime, graphic.shadowRoot), lifetime);
  } finally {
    clearTimeout(delay);
    // Disconnect before disposing to cancel an unfinished entrance or pending content load.
    root.remove();
    const disposed = graphic.dispose();
    if (lifetime.aborted) void disposed.catch(() => undefined);
    else await disposed;
  }
}
