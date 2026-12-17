function templateTitle(lane, template) {
  const lanePrefix = `${lane.label} / `;
  return template.label.startsWith(lanePrefix)
    ? template.label.slice(lanePrefix.length)
    : template.label;
}

export function createDeckNavigation() {
  let targets = null;
  let laneId = null;
  let templateId = null;
  let lanePage = 0;
  let templatePage = 0;

  function selectedLane() {
    return targets?.lanes.find(({ id }) => id === laneId);
  }

  function selectedTemplate(lane) {
    return lane?.templates.find(({ id }) => id === templateId);
  }

  function clearLane() {
    laneId = null;
    templateId = null;
    templatePage = 0;
  }

  function currentPage(choiceCount) {
    const lane = selectedLane();
    const entries = lane ? lane.templates : (targets?.lanes ?? []);
    const size = Number.isSafeInteger(choiceCount) && choiceCount > 0 ? choiceCount : 0;
    const pages = size ? Math.ceil(entries.length / size) : 0;
    const index = pages ? Math.min(lane ? templatePage : lanePage, pages - 1) : 0;
    return { lane, entries, size, pages, index };
  }

  return {
    setTargets(next) {
      if (!next?.graphicId || !next.publicationId || !next.manifestUrl) next = null;
      const samePublication =
        next &&
        targets?.graphicId === next.graphicId &&
        targets.publicationId === next.publicationId &&
        targets.manifestUrl === next.manifestUrl;
      targets = next;
      if (!samePublication) {
        lanePage = 0;
        clearLane();
        return;
      }
      const lane = selectedLane();
      if (!lane) clearLane();
      else if (!selectedTemplate(lane)) templateId = null;
    },

    getView(choiceCount) {
      const { lane, entries, size, pages, index } = currentPage(choiceCount);
      const template = selectedTemplate(lane);
      const choices = Array.from({ length: size }, (_, key) => {
        const entry = entries[index * size + key];
        return entry
          ? {
              title: lane ? templateTitle(lane, entry) : entry.label,
              thumbnailUrl: entry.thumbnailUrl,
            }
          : null;
      });
      return {
        choices,
        pageTitle: pages ? `${lane ? 'Templates' : 'Lanes'}\n${index + 1}/${pages}` : 'Page',
        backTitle: lane ? 'Back\nLanes' : 'Back',
        takeTitle: template ? `Take\n${templateTitle(lane, template)}` : 'Take',
        takeThumbnailUrl: template?.thumbnailUrl,
        outTitle: lane ? `Out\n${lane.label}` : 'Out',
        outThumbnailUrl: lane?.thumbnailUrl,
      };
    },

    choose(index, choiceCount) {
      const { lane, entries, size, index: page } = currentPage(choiceCount);
      if (!Number.isInteger(index) || index < 0 || index >= size) return;
      const entry = entries[page * size + index];
      if (!entry) return;
      if (lane) {
        templateId = entry.id;
        return;
      }
      laneId = entry.id;
      templateId = entry.templates.length === 1 ? entry.templates[0].id : null;
      templatePage = 0;
    },

    nextPage(choiceCount) {
      const { lane, pages, index } = currentPage(choiceCount);
      if (!pages) return;
      const next = (index + 1) % pages;
      if (lane) templatePage = next;
      else lanePage = next;
    },

    back() {
      clearLane();
    },

    targetFor(action) {
      const lane = selectedLane();
      if (!lane) return null;
      const target = {
        graphicId: targets.graphicId,
        publicationId: targets.publicationId,
        manifestUrl: targets.manifestUrl,
        slotId: lane.id,
      };
      if (action === 'take-lane-out') return target;
      if (action !== 'take-template') return null;
      const template = selectedTemplate(lane);
      return template ? { ...target, stateId: template.id } : null;
    },
  };
}
