import { Buffer } from 'node:buffer';

const take = '#60e58c';
const out = '#ff6470';
const ink = '#f5f8fc';
const accent = '#91c8ff';
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Conservative advances for bold Arial in ems. The key host has no DOM or canvas.
// Keep whole graphemes together when a single word is wider than the label area.
function advance(char) {
  if (/^[ ilI.,:;!'|/]/.test(char)) return 0.31;
  if (/^[fjrt()-]/.test(char)) return 0.41;
  if (/^[MWmw@%]/.test(char)) return 0.97;
  if (/^[A-Z]/.test(char)) return 0.79;
  if (/^[a-z0-9]/.test(char)) return 0.62;
  return 1.06;
}

function wrap(chars, limit, maxLines) {
  const lines = [];
  let splitWord = false;
  let start = 0;
  while (start < chars.length && lines.length < maxLines) {
    let width = 0;
    let end = start;
    let space = start;
    while (end < chars.length && width + advance(chars[end]) <= limit) {
      if (chars[end] === ' ') space = end;
      width += advance(chars[end++]);
    }
    if (end < chars.length && chars[end] !== ' ' && lines.length + 1 < maxLines) {
      if (space > start) end = space;
      else splitWord = true;
    }
    lines.push(chars.slice(start, end).join('').trimEnd());
    start = end;
    if (chars[start] === ' ') start++;
  }
  if (start < chars.length) {
    const last = lines.pop();
    const pieces = [];
    let width = advance('…');
    for (const { segment } of graphemes.segment(last)) {
      if (width + advance(segment) > limit) break;
      width += advance(segment);
      pieces.push(segment);
    }
    lines.push(pieces.join('').trimEnd() + '…');
  }
  return { lines, complete: start === chars.length, splitWord };
}

export function fitTitle(title, maxSize = 26, minSize = 18, maxLines = 2) {
  const clean = title
    .toWellFormed()
    .replace(/\p{Cc}|\s/gu, ' ')
    .replace(/ +/g, ' ')
    .trim();
  const chars = [];
  for (const { segment } of graphemes.segment(clean)) {
    chars.push(segment);
    if (chars.length >= 64) break;
  }
  // Prefer a word break over splitting a name. Keep the largest complete
  // hard wrap as a fallback for a word that cannot fit even at minimum size.
  let hardWrap;
  for (let size = maxSize; size >= minSize; size--) {
    const { lines, complete, splitWord } = wrap(chars, 126 / size, maxLines);
    if (complete && !splitWord) return { lines, size };
    if (complete) hardWrap ??= { lines, size };
    if (size === minSize) return hardWrap ?? { lines, size };
  }
}

function label(value, center, color = ink, maxSize, minSize, maxLines) {
  const { lines, size } = fitTitle(value, maxSize, minSize, maxLines);
  return lines
    .map((line, i) => {
      const y = center + (i - (lines.length - 1) / 2) * (size + 1) + size * 0.34;
      const content = line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return `<text x="72" y="${y}" fill="${color}" font-size="${size}">${content}</text>`;
    })
    .join('');
}

function panel(height, fill) {
  return `<rect width="144" height="${height}" fill="${fill}"/>`;
}

function picture(image, height) {
  return `<image x="0" y="0" width="144" height="${height}" preserveAspectRatio="xMidYMid meet" xlink:href="${image}"/>`;
}

function choice(title, image) {
  if (!title) return '';
  const art = image
    ? picture(image, 76)
    : `<g stroke="${accent}" stroke-width="5" stroke-linecap="round" fill="none">
      <path d="M46 38a26 26 0 0 1 52 0M57 38a15 15 0 0 1 30 0"/>
      <path d="M63 58L72 38 81 58Z" fill="${accent}" stroke-linejoin="round"/></g>`;
  return panel(76, '#192e46') + art + label(title, 109);
}

function navigation(kind, title) {
  const [name, count] = title.split('\n');
  if (kind === 'browse-page')
    return count
      ? label(name, 42, accent, 26, 18, 1) + label(count, 94, ink, 46, 17, 1)
      : label(name, 72, accent, 32);
  return (
    `<path d="M100 45H44L63 26M44 45L63 64" stroke="${accent}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
    label(name, count ? 94 : 101, ink, 32) +
    (count ? label(count, 123, accent, 20) : '')
  );
}

function cue(kind, title, image) {
  const isTake = kind === 'take-template';
  const color = isTake ? take : out;
  const target = title.slice(title.indexOf('\n') + 1);
  const selected = title.includes('\n');
  const y = selected ? 28 : 43;
  const symbol = isTake
    ? `<path d="M-13 -18L17 0 -13 18Z"/>`
    : '<rect x="-16" y="-16" width="32" height="32" rx="4"/>';
  const art = image
    ? picture(image, 54)
    : `<g transform="translate(72 ${y})" fill="${color}">${symbol}</g>`;
  return (
    panel(144, isTake ? '#08271e' : '#32141d') +
    art +
    label(isTake ? 'Take' : 'Out', selected ? 73 : 98, color, selected ? 32 : 43, 24, 1) +
    (selected ? label(target, 115, ink, 22, 17) : '')
  );
}

/** A single image keeps desktop and hardware typography independent of native title positioning. */
export function keyImage(kind, title, image) {
  const thumbnail =
    image && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ? image : undefined;
  const content =
    kind === 'browse-choice'
      ? choice(title, thumbnail)
      : kind === 'browse-page' || kind === 'browse-back'
        ? navigation(kind, title)
        : cue(kind, title, thumbnail);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144" viewBox="0 0 144 144">
    ${panel(144, '#0b1420')}
    <g font-family="Arial" font-weight="bold" text-anchor="middle">${content}</g>
  </svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}
