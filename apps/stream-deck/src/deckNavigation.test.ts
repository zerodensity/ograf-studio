import { describe, expect, it } from 'vitest';
import { createDeckNavigation } from './deckNavigation.mjs';

const targets = {
  graphicId: 'signal-blue',
  graphicName: 'Signal Blue',
  publicationId: 'publication-1',
  manifestUrl: '/api/shared-playout/packages/signal-blue/manifest.json',
  lanes: [
    { id: 'bug', label: 'Bug', templates: [{ id: 'logo', label: 'Bug / Studio logo' }] },
    { id: 'clock', label: 'Clock', templates: [{ id: 'time', label: 'Clock / Local time' }] },
    {
      id: 'headline',
      label: 'Headline',
      templates: [
        { id: 'news', label: 'Headline / News' },
        { id: 'sport', label: 'Headline / Sport' },
        { id: 'weather', label: 'Headline / Weather' },
      ],
    },
  ],
};

const titles = (browser: ReturnType<typeof createDeckNavigation>) =>
  browser.getView(2).choices.map((choice) => choice?.title ?? null);

describe('Stream Deck navigation', () => {
  it('shows the Take template and Out lane thumbnails, clearing them on Back', () => {
    const locator = '/locator.png';
    const studio = '/studio.png';
    const browser = createDeckNavigation();
    browser.setTargets({
      ...targets,
      lanes: [
        {
          id: 'locator',
          label: 'Locator',
          thumbnailUrl: locator,
          templates: [{ id: 'location', label: 'Live location', thumbnailUrl: locator }],
        },
        {
          id: 'header',
          label: 'Header',
          templates: [
            { id: 'studio', label: 'Studio', thumbnailUrl: studio },
            { id: 'news', label: 'News' },
          ],
        },
      ],
    });

    expect(browser.getView(2).choices.map((choice) => choice?.thumbnailUrl)).toEqual([
      locator,
      undefined,
    ]);
    expect(browser.getView(2).takeThumbnailUrl).toBeUndefined();
    expect(browser.getView(2).outThumbnailUrl).toBeUndefined();
    browser.choose(0, 2);
    expect(browser.getView(2).takeThumbnailUrl).toBe(locator);
    expect(browser.getView(2).outThumbnailUrl).toBe(locator);
    browser.back();
    expect(browser.getView(2).takeThumbnailUrl).toBeUndefined();
    expect(browser.getView(2).outThumbnailUrl).toBeUndefined();
    browser.choose(1, 2);
    expect(browser.getView(2).choices[0]?.thumbnailUrl).toBe(studio);
    expect(browser.getView(2).takeThumbnailUrl).toBeUndefined();
    browser.choose(0, 2);
    expect(browser.getView(2).takeThumbnailUrl).toBe(studio);
    expect(browser.getView(2).outThumbnailUrl).toBeUndefined();
    browser.choose(1, 2);
    expect(browser.getView(2).takeThumbnailUrl).toBeUndefined();
  });

  it('shows shared Out art for a lane before a template is armed', () => {
    const headline = '/headline.png';
    const browser = createDeckNavigation();
    browser.setTargets({
      ...targets,
      lanes: [
        {
          id: 'headline',
          label: 'Headline',
          thumbnailUrl: headline,
          templates: [
            { id: 'news', label: 'News', thumbnailUrl: headline },
            { id: 'sport', label: 'Sport', thumbnailUrl: headline },
          ],
        },
      ],
    });
    browser.choose(0, 2);
    expect(browser.getView(2).takeThumbnailUrl).toBeUndefined();
    expect(browser.getView(2).outThumbnailUrl).toBe(headline);
    browser.setTargets({ ...targets, publicationId: 'replacement' });
    expect(browser.getView(2).outThumbnailUrl).toBeUndefined();
  });

  it('arms Take immediately when a selected lane has one template', () => {
    const browser = createDeckNavigation();
    browser.setTargets({
      ...targets,
      lanes: [
        {
          id: 'locator',
          label: 'locator',
          templates: [{ id: 'oa02', label: 'locator / OA02 • Live location' }],
        },
      ],
    });

    browser.choose(0, 2);
    expect(browser.getView(2).takeTitle).toBe('Take\nOA02 • Live location');
    expect(browser.getView(2).outTitle).toBe('Out\nlocator');
    expect(browser.targetFor('take-template')).toMatchObject({
      slotId: 'locator',
      stateId: 'oa02',
    });
    browser.back();
    expect(browser.targetFor('take-template')).toBeNull();
  });

  it('pages lanes and templates on two choice keys and waits for a choice in a multi-template lane', () => {
    const browser = createDeckNavigation();
    browser.setTargets(targets);

    expect(titles(browser)).toEqual(['Bug', 'Clock']);
    expect(browser.getView(2).pageTitle).toBe('Lanes\n1/2');
    expect(browser.targetFor('take-template')).toBeNull();
    expect(browser.targetFor('take-lane-out')).toBeNull();

    browser.nextPage(2);
    expect(titles(browser)).toEqual(['Headline', null]);
    browser.choose(1, 2);
    expect(browser.targetFor('take-lane-out')).toBeNull();
    browser.choose(0, 2);
    expect(titles(browser)).toEqual(['News', 'Sport']);
    expect(browser.getView(2).pageTitle).toBe('Templates\n1/2');
    expect(browser.targetFor('take-template')).toBeNull();
    expect(browser.targetFor('take-lane-out')).toEqual({
      graphicId: 'signal-blue',
      publicationId: 'publication-1',
      manifestUrl: targets.manifestUrl,
      slotId: 'headline',
    });

    browser.nextPage(2);
    expect(titles(browser)).toEqual(['Weather', null]);
    browser.choose(0, 2);
    expect(browser.getView(2).takeTitle).toBe('Take\nWeather');
    expect(browser.targetFor('take-template')).toMatchObject({
      slotId: 'headline',
      stateId: 'weather',
    });
    browser.nextPage(2);
    expect(titles(browser)).toEqual(['News', 'Sport']);
    browser.back();
    expect(titles(browser)).toEqual(['Headline', null]);
    expect(browser.targetFor('take-template')).toBeNull();
    expect(browser.targetFor('take-lane-out')).toBeNull();
    browser.nextPage(2);
    expect(titles(browser)).toEqual(['Bug', 'Clock']);
  });

  it('keeps the current page and valid target when the same publication is refreshed', () => {
    const browser = createDeckNavigation();
    browser.setTargets(targets);
    browser.nextPage(2);
    browser.choose(0, 2);
    browser.nextPage(2);
    browser.choose(0, 2);

    const refreshed = structuredClone(targets);
    const headline = refreshed.lanes[2]!;
    headline.templates[2]!.label = 'Headline / Local Weather';
    browser.setTargets(refreshed);
    expect(titles(browser)).toEqual(['Local Weather', null]);
    expect(browser.getView(2).pageTitle).toBe('Templates\n2/2');
    expect(browser.targetFor('take-template')).toMatchObject({ stateId: 'weather' });

    headline.templates.pop();
    browser.setTargets(refreshed);
    expect(titles(browser)).toEqual(['News', 'Sport']);
    expect(browser.targetFor('take-template')).toBeNull();
    expect(browser.targetFor('take-lane-out')).toMatchObject({ slotId: 'headline' });
  });

  it.each([
    ['graphic ID', { ...targets, graphicId: 'different-graphic' }],
    ['publication ID', { ...targets, publicationId: 'publication-2' }],
    ['manifest URL', { ...targets, manifestUrl: '/api/shared-playout/packages/new/manifest.json' }],
    ['publication unavailable', null],
  ] as const)('disarms the selected key when %s changes', (_, replacement) => {
    const browser = createDeckNavigation();
    browser.setTargets(targets);
    browser.nextPage(2);
    browser.choose(0, 2);
    browser.choose(0, 2);
    expect(browser.targetFor('take-template')).toMatchObject({ stateId: 'news' });

    browser.setTargets(replacement);
    expect(titles(browser)).toEqual(replacement ? ['Bug', 'Clock'] : [null, null]);
    expect(browser.targetFor('take-template')).toBeNull();
    expect(browser.targetFor('take-lane-out')).toBeNull();
  });

  it('handles unassigned choice keys and changes to the number of keys', () => {
    const browser = createDeckNavigation();
    browser.setTargets(targets);
    browser.choose(-1, 0);
    browser.nextPage(0);
    expect(browser.getView(0).choices).toEqual([]);
    browser.nextPage(2);
    expect(browser.getView(3).pageTitle).toBe('Lanes\n1/1');
    browser.choose(2, 3);
    expect(browser.targetFor('take-lane-out')).toMatchObject({ slotId: 'headline' });
    expect(browser.targetFor('take-template')).toBeNull();
    expect(browser.targetFor('unknown')).toBeNull();
  });
});
