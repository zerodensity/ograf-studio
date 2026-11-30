import { expect, it, vi } from 'vitest';
import { createImageSequenceElement } from '@ograf-editor/scene-model';
import { renderAnimatedElementAtTime } from './renderElement';
import { waitForImageSequenceFramesReady } from './imageSequencePlayback';

vi.mock('lottie-web/build/player/lottie_light_canvas.js', () => ({ default: {} }));

it('draws the source image from the sequence clock or the Source Frame key', () => {
  const image = {
    tagName: 'IMG',
    src: 'first.png',
    getAttribute(name: string) {
      return name === 'src' ? this.src : null;
    },
  };
  const host = {
    firstElementChild: image,
    dataset: { ografFrameRate: '10' },
  } as unknown as HTMLElement;
  const sequence = createImageSequenceElement({
    frames: ['first.png', 'second.png', 'third.png'],
    startFrame: 10,
    fps: 2,
    loop: true,
  });

  renderAnimatedElementAtTime(host, sequence, 5000, { imageSequenceElapsedMs: 999 });
  expect(image.src).toBe('first.png');
  renderAnimatedElementAtTime(host, sequence, 5500, { imageSequenceElapsedMs: 1500 });
  expect(image.src).toBe('second.png');
  renderAnimatedElementAtTime(host, sequence, 6500, { imageSequenceElapsedMs: 2500 });
  expect(image.src).toBe('first.png');
  renderAnimatedElementAtTime(host, sequence, 0, { imageSequenceSourceFrame: 3 });
  expect(image.src).toBe('third.png');
});

it('waits for a cold sequence frame to decode before exact capture', async () => {
  let finishDecode!: () => void;
  const decode = vi.fn(() => new Promise<void>((resolve) => (finishDecode = resolve)));
  const querySelectorAll = vi.fn(() => [{ decode }]);
  const root = { querySelectorAll } as unknown as ParentNode;
  const settled = vi.fn();
  const ready = waitForImageSequenceFramesReady(root).then(settled);

  expect(querySelectorAll).toHaveBeenCalledWith('img[data-ograf-image-sequence-frame]');
  expect(decode).toHaveBeenCalledOnce();
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  finishDecode();
  await ready;
  expect(settled).toHaveBeenCalledOnce();
});
