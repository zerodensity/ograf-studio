import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DEFAULT_NODOS_PLAYBACK, resolveNodosPlaybackOptions } from '@ograf-editor/codegen';
import { createProject } from '@ograf-editor/scene-model';
import { addProjectSetTemplate, createProjectSet } from '../state/projectSet';
import { createDefaultTransitionLogic } from '../state/transitionLogicEditing';
import { NodosHtmlOptions } from './NodosHtmlOptions';

const options = { playback: true, selectors: true, actions: true, startOnAir: false };

function fixture() {
  return addProjectSetTemplate(
    createProjectSet('Example', createProject({ name: 'Scoreboard' })),
    createProject({ name: 'Replay' }),
  );
}

it.each(['single', 'independent', 'coordinated'] as const)(
  'defaults to automatic Nodos playback for %s exports',
  (mode) => {
    const set = mode === 'single' ? null : fixture();
    if (set && mode === 'coordinated') set.transitionLogic = createDefaultTransitionLogic(set);
    const html = renderToStaticMarkup(
      createElement(NodosHtmlOptions, {
        set,
        composition: undefined,
        options: resolveNodosPlaybackOptions(DEFAULT_NODOS_PLAYBACK, mode),
        onChange: () => {},
      }),
    );
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/disabled=""[^>]*checked=""[^>]*\/>Start on air/);
    expect(html).toContain('Playback starts automatically in Nodos');
    expect(html).not.toContain('Selector values');
  },
);

it('disables the template selector for one graphic and maps its steps from zero', () => {
  const composition = createProject().compositions[0]!;
  const step = composition.keyframes.find((k) => k.role === 'step')!;
  step.name = 'Summary';
  composition.keyframes.splice(2, 0, { ...step, id: 'second', name: 'Details' });
  const html = renderToStaticMarkup(
    createElement(NodosHtmlOptions, {
      options: resolveNodosPlaybackOptions(options, 'single'),
      set: null,
      composition,
      onChange: () => {},
    }),
  );
  expect(html).toMatch(/disabled=""[^>]*\/>Expose template \/ state selectors/);
  expect(html).toContain('<ol start="0"><li>Summary</li><li>Details</li></ol>');
  expect(html).toContain('Expose custom actions as triggers');
});

it('maps a plain template set in author order and cannot leave it off without a Show input', () => {
  const html = renderToStaticMarkup(
    createElement(NodosHtmlOptions, {
      options: resolveNodosPlaybackOptions({ ...options, playback: false }, 'independent'),
      set: fixture(),
      composition: undefined,
      onChange: () => {},
    }),
  );
  expect(html).toContain('<ol start="0"><li>Scoreboard</li><li>Replay</li></ol>');
  expect(html).toMatch(/disabled=""[^>]*checked=""[^>]*\/>Start on air/);
});

it('mentions Step only when a template includes multiple steps', () => {
  const set = fixture();
  const render = () =>
    renderToStaticMarkup(
      createElement(NodosHtmlOptions, {
        options: resolveNodosPlaybackOptions(options, 'independent'),
        set,
        composition: set.templates[0]!.project.compositions[0]!,
        onChange: () => {},
      }),
    );
  expect(render()).not.toContain('Step 0');
  const last = set.templates[1]!.project.compositions[0]!;
  last.keyframes.splice(2, 0, { id: 'extra', role: 'step', name: 'Scores' });
  expect(render()).toContain('Step 0');
});

it('shows the lane name, pin and Off value for coordinated controls', () => {
  const set = fixture();
  set.transitionLogic = createDefaultTransitionLogic(set);
  const html = renderToStaticMarkup(
    createElement(NodosHtmlOptions, {
      options: resolveNodosPlaybackOptions(options, 'coordinated'),
      set,
      composition: undefined,
      onChange: () => {},
    }),
  );
  expect(html).toMatch(/disabled=""[^>]*\/>Expose playback controls/);
  expect(html).toContain('Main');
  expect(html).toContain(set.transitionLogic.slots[0]!.id);
  expect(html).toContain('<ol start="0"><li>Off</li><li>Scoreboard</li><li>Replay</li></ol>');
});
