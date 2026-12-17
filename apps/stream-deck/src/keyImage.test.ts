import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDeckNavigation } from './deckNavigation.mjs';
import { fitTitle, keyImage, type BrowserKeyKind } from './keyImage.mjs';

function svg(kind: BrowserKeyKind, title: string, thumbnail?: string) {
  const uri = keyImage(kind, title, thumbnail);
  expect(uri).toMatch(/^data:image\/svg\+xml;base64,/);
  return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('utf8');
}
const thumbnail = 'data:image/png;base64,iVBORw0KGgo=';
const labels = (image: string) =>
  [...image.matchAll(/<text [^>]+>(.*?)<\/text>/g)].map((m) => m[1]);

describe('Stream Deck key artwork', () => {
  it('wraps with margins, shrinks a single word before breaking it, and truncates only when necessary', () => {
    expect(fitTitle('Opening').lines).toEqual(['Opening']);
    expect(fitTitle('Open a set').lines.join(' ')).toBe('Open a set');
    expect(fitTitle('Host / Music').lines).toEqual(['Host /', 'Music']);
    expect(fitTitle('Audience / Topics').lines.join(' ')).toBe('Audience / Topics');
    expect(fitTitle('Backstage').lines).toEqual(['Backstage']);
    expect(fitTitle('Backstage').size).toBeLessThan(fitTitle('Guest').size);
    expect(fitTitle('W'.repeat(12)).lines.join('')).toBe('W'.repeat(12));
    const long = fitTitle('👩‍💻'.repeat(40));
    expect(long.lines).toHaveLength(2);
    expect(long.lines[1]).toMatch(/^(👩‍💻)+…$/u);
  });

  it('keeps artwork above the same two-line label on picture and fallback keys', () => {
    const picture = svg('browse-choice', 'Host / Music', thumbnail);
    const fallback = svg('browse-choice', 'Host / Music');
    expect(picture).toContain(`xlink:href="${thumbnail}"`);
    expect(picture).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(fallback).not.toContain('<image');
    expect(fallback).toContain('<path');
    expect(labels(picture)).toEqual(labels(fallback));
    expect(picture.match(/<text [^>]*>/g)).toEqual(fallback.match(/<text [^>]*>/g));
    expect(svg('browse-choice', '')).not.toMatch(/<(text|path|image)\b/);
  });

  it('treats incoming names as text and keeps unused image values out of the SVG', () => {
    const key = svg('browse-choice', '<a>&\u0000\ud800', 'data:image/png;base64,abc" onload="bad');
    expect(key).toContain('&lt;a&gt;&amp;');
    expect(key).not.toContain('<a>');
    expect(key).not.toContain('onload');
    expect(key).not.toContain('\u0000');
  });

  it('updates names independently of shared thumbnails and keeps both cue colors when idle', () => {
    expect(labels(svg('browse-choice', 'Opening', thumbnail))).toEqual(['Opening']);
    expect(labels(svg('browse-choice', 'Guest', thumbnail))).toEqual(['Guest']);
    expect(svg('take-template', 'Take')).toContain('fill="#60e58c"');
    expect(svg('take-lane-out', 'Out')).toContain('fill="#ff6470"');
    expect(svg('take-lane-out', 'Out\nOpening', thumbnail)).toContain(thumbnail);
    expect(labels(svg('browse-page', 'Templates\n12/13'))).toEqual(['Templates', '12/13']);
  });

  it('preserves navigation and cue identities across both lane pages and template selection', () => {
    const nav = createDeckNavigation();
    const names = ['Opening', 'Host / Music', 'Guest', 'Audience / Topics', 'Backstage'];
    nav.setTargets({
      graphicId: 'show',
      graphicName: 'Show',
      publicationId: 'published',
      manifestUrl: '/api/shared-playout/packages/show/manifest.ograf.json',
      lanes: names.map((label, index) => ({
        id: 'lane' + index,
        label,
        templates: ['One', 'Live Performance With A Long Name'].map((name, i) => ({
          id: 'template' + i,
          label: label + ' / ' + name,
          thumbnailUrl: '/picture.png',
        })),
      })),
    });
    const page = () => labels(svg('browse-page', nav.getView(4).pageTitle));
    expect(page()).toEqual(['Lanes', '1/2']);
    nav.nextPage(4);
    expect(page()).toEqual(['Lanes', '2/2']);
    expect(nav.getView(4).choices[1]).toBeNull();
    nav.choose(0, 4);
    expect(page()).toEqual(['Templates', '1/1']);
    expect(nav.targetFor('take-template')).toBeNull();
    nav.choose(1, 4);
    const view = nav.getView(4);
    const take = svg('take-template', view.takeTitle, thumbnail);
    const out = svg('take-lane-out', view.outTitle);
    expect(take).toMatch(/fill="#60e58c"[^>]*>Take<\/text>/);
    expect(out).toMatch(/fill="#ff6470"[^>]*>Out<\/text>/);
    expect(take).toContain(thumbnail);
    expect(labels(take).at(-1)).toMatch(/…$/);
    expect(labels(out)).toEqual(['Out', 'Backstage']);
    expect(nav.targetFor('take-template')).toMatchObject({ slotId: 'lane4', stateId: 'template1' });
    expect(nav.targetFor('take-lane-out')).not.toHaveProperty('stateId');
    expect(labels(svg('browse-back', view.backTitle))).toEqual(['Back', 'Lanes']);
    nav.back();
    expect(page()).toEqual(['Lanes', '2/2']);
    expect(labels(svg('take-template', nav.getView(4).takeTitle))).toEqual(['Take']);
    expect(labels(svg('take-lane-out', nav.getView(4).outTitle))).toEqual(['Out']);
  });

  it('suppresses native overlays on every browser key and retains independent transport actions', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../plugin/manifest.json', import.meta.url), 'utf8'),
    );
    const browser = manifest.Actions.filter((action: { UUID: string }) =>
      /\.(browse-.+|take-template|take-lane-out)$/.test(action.UUID),
    );
    expect(browser).toHaveLength(5);
    for (const action of browser) {
      expect(action.UserTitleEnabled).toBe(false);
      expect(action.States[0].ShowTitle).toBe(false);
    }
    expect(manifest.Actions).toHaveLength(8);
  });
});
