import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LiveInputControls } from './LiveInputControls';

vi.mock('../state/nodosTextureSlots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../state/nodosTextureSlots')>()),
  useNodosTextureSlotLabels: () => ({
    labels: { TextureInput12: 'Main Camera', textureinput3: 'Saved Camera' },
    setLabel: vi.fn(),
  }),
}));

vi.mock('./WebcamPreviewControls', () => ({
  WebcamPreviewControls: ({
    tag,
    disabled,
    onBeforeStart,
  }: {
    tag: string;
    disabled: boolean;
    onBeforeStart: () => boolean;
  }) =>
    createElement(
      'button',
      { disabled, 'data-direct-route': !!onBeforeStart, 'data-webcam-tag': tag },
      'Start webcam',
    ),
}));

const render = (props: Partial<Parameters<typeof LiveInputControls>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(LiveInputControls, {
      inputNames: ['TextureInput1', 'TextureInput2'],
      onUse: vi.fn(() => true),
      ...props,
    }),
  );

describe('live input and webcam source controls', () => {
  it('offers input and webcam actions for the same selected object without a target picker', () => {
    const html = render({ destination: 'Rectangle' });
    expect(html).toContain('Use input here</button>');
    expect(html).toContain('Use TextureInput1 on Rectangle.');
    expect(html).toContain('data-direct-route="true"');
    expect(html).toContain('Start webcam');
    expect(html).not.toContain('Paint layer');
    expect(html).not.toContain('Video target');
  });
  it('identifies an input already routed to the selected object', () => {
    const html = render({ destination: 'Rectangle', currentName: 'TextureInput1' });
    expect(html).toContain('disabled="">Using input here</button>');
    expect(html).toContain('TextureInput1 → Rectangle');
  });
  it('requires a selected destination before input or camera redirection', () => {
    const html = render({ disabled: true });
    expect(html).toContain('Select one object to use a live input.');
    expect(html).toContain('disabled="">Use input here</button>');
    expect(html).toContain('disabled="" data-direct-route="true"');
  });
  it('offers only the numbered slots for a new binding, in numeric order', () => {
    const html = render({ destination: 'Rectangle' });
    const values = [...html.matchAll(/<option value="([^"]+)"/g)].map((match) => match[1]);
    expect(values).toEqual(Array.from({ length: 16 }, (_, index) => `TextureInput${index + 1}`));
    expect(html).not.toContain('Other input');
  });
  it('shows the editable Studio label without changing the selected value or webcam route', () => {
    const html = render({ destination: 'Rectangle', currentName: 'TextureInput12' });
    expect(html).toContain(
      '<option value="TextureInput12" selected="">Main Camera (TextureInput12)',
    );
    expect(html).toContain('Studio label<input placeholder="TextureInput12" value="Main Camera"');
    expect(html).toContain('data-webcam-tag="TextureInput12"');
    expect(html).toContain('TextureInput12 → Rectangle');
  });
  it('keeps a case-sensitive custom binding selected alongside canonical slots', () => {
    const html = render({ destination: 'Rectangle', currentName: 'textureinput3' });
    expect(html).toContain('<option value="TextureInput3">TextureInput3</option>');
    expect(html).toContain('<optgroup label="Existing custom inputs">');
    expect(html).toContain(
      '<option value="textureinput3" selected="">Saved Camera (textureinput3)',
    );
    expect(html).toContain('data-webcam-tag="textureinput3"');
    expect(html).toContain('textureinput3 → Rectangle');
  });
});
