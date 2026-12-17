import { emitKeypressEvents, type Key } from 'node:readline';
import type { ReadStream, WriteStream } from 'node:tty';
import qrcode from 'qrcode-generator';
import type { SharedPlayoutHost } from './sharedPlayout';

const WHITE = '\u001b[48;2;255;255;255m';
const BLACK = '\u001b[48;2;0;0;0m';
const BLACK_INK = '\u001b[38;2;0;0;0m';
const RESET = '\u001b[0m';
const QUIET_ZONE = 4;

/** Use two spaces per module, or pack two rows into each cell for a small terminal. */
export function formatTerminalQr(url: string, width = Infinity, height = Infinity) {
  const qr = qrcode(0, 'L');
  qr.addData(url, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  const side = size + 2 * QUIET_ZONE;
  const dark = (row: number, col: number) =>
    row >= 0 && row < size && col >= 0 && col < size && qr.isDark(row, col);
  const rows: string[] = [];
  if (width < side * 2 || height < side) {
    for (let row = -QUIET_ZONE; row < size + QUIET_ZONE; row += 2) {
      let line = WHITE + BLACK_INK;
      for (let col = -QUIET_ZONE; col < size + QUIET_ZONE; col++) {
        line += ' ▀▄█'[Number(dark(row, col)) + 2 * Number(dark(row + 1, col))];
      }
      rows.push(line + RESET);
    }
    return { columns: side, text: rows.join('\n') };
  }
  for (let row = -QUIET_ZONE; row < size + QUIET_ZONE; row++) {
    let line = '';
    let shade: string | undefined;
    for (let col = -QUIET_ZONE; col < size + QUIET_ZONE; col++) {
      const color = dark(row, col) ? BLACK : WHITE;
      if (shade !== color) {
        line += color;
        shade = color;
      }
      line += '  ';
    }
    rows.push(line + RESET);
  }
  return { columns: 2 * side, text: rows.join('\n') };
}

type PlayoutLinks = ReturnType<SharedPlayoutHost['entryLinks']>;
const PREVIEW = 'Interactive preview';
const destinations = ['Output', 'Controller', 'Dock'] as const;
type Destination = (typeof destinations)[number];

function qrMode(links: PlayoutLinks, input: ReadStream, output: WriteStream) {
  const { hostname } = new URL(links.outputUrl);
  if (
    hostname.startsWith('127.') ||
    hostname === '[::1]' ||
    !output.isTTY ||
    process.env.TERM === 'dumb' ||
    process.env.NO_COLOR !== undefined
  )
    return 'off';
  return input.isTTY && typeof input.setRawMode === 'function' ? 'interactive' : 'static';
}

/** Keep alternate addresses accessible even when no keyboard selector is available. */
export function formatTerminalLinks(
  links: PlayoutLinks,
  input: ReadStream = process.stdin,
  output: WriteStream = process.stdout,
) {
  const interactive = qrMode(links, input, output) === 'interactive';
  const lines = [`Output:     ${links.outputUrl}`];
  if (!interactive) lines.push(`  ${PREVIEW}: ${links.viewerUrl}`);
  lines.push(`Controller: ${links.operatorUrl}`, `Dock:       ${links.dockUrl}`);
  return lines.join('\n');
}

/** The selector is the last block printed by the standalone server. */
export function showTerminalQr(
  links: PlayoutLinks,
  shutdown: () => void,
  input: ReadStream = process.stdin,
  output: WriteStream = process.stdout,
) {
  const mode = qrMode(links, input, output);
  if (mode === 'off') return;
  const interactive = mode === 'interactive';
  let selected: Destination = 'Output';
  let preview = false;
  const selectedUrl = () => {
    if (selected === 'Output') return preview ? links.viewerUrl : links.outputUrl;
    return selected === 'Dock' ? links.dockUrl : links.operatorUrl;
  };
  let printed = 0;
  const draw = () => {
    const url = selectedUrl();
    // Reserve a cursor column so a line never auto-wraps during redraw.
    const width = (output.columns || 80) - 1;
    const height = output.rows || 24;
    const lines: string[] = [];
    if (interactive) {
      const menu = destinations.map((name) => (selected === name ? `[${name}]` : name)).join('  ');
      const hint =
        selected === 'Output'
          ? `[${preview ? 'x' : ' '}] ${PREVIEW}`
          : selected === 'Dock'
            ? 'For OBS, vMix and other mixers'
            : 'Full playout controls';
      lines.push(menu.slice(0, width), hint.slice(0, width));
      if (url.length <= width && height >= 24) lines.push(url);
    } else {
      const title = `Output QR: ${url}`;
      lines.push(title.length <= width ? title : 'Output QR'.slice(0, width));
    }
    const available = height - lines.length - (interactive ? 2 : 1);
    const qr = formatTerminalQr(url, width, available);
    const rows = qr.text.split('\n');
    if (qr.columns > width || rows.length > available)
      lines.push('Enlarge the terminal to scan.'.slice(0, width));
    else lines.push(...rows);
    if (interactive) {
      const keys =
        selected === 'Output'
          ? 'Arrows select | Space toggles | Ctrl+C'
          : 'Arrows select | Ctrl+C to stop';
      lines.push(keys.slice(0, width));
    }
    const rewind = printed ? `\u001b[${printed}F\u001b[J` : '';
    output.write(rewind + lines.join('\r\n') + '\r\n');
    printed = lines.length;
  };

  draw();
  const clearQr = (clear = false) => {
    if (clear) output.write(`\u001b[${printed}F\u001b[J`);
  };
  if (!interactive) return clearQr;
  const onKey = (_: unknown, key: Key) => {
    if (key.ctrl && key.name === 'c') return shutdown();
    const previous = selectedUrl();
    if (['left', 'right', 'up', 'down'].includes(key.name ?? '')) {
      const delta = key.name === 'left' || key.name === 'up' ? -1 : 1;
      const next = destinations.indexOf(selected) + delta;
      selected = destinations[(next + destinations.length) % destinations.length]!;
    } else if (key.name === 'space' && selected === 'Output') preview = !preview;
    // Keep the original direct shortcuts for operators who know them.
    else if (key.name === '1' || key.name === '2') {
      selected = 'Output';
      preview = key.name === '1';
    } else if (key.name === '3' || key.name === '4') {
      selected = key.name === '3' ? 'Controller' : 'Dock';
    }
    if (selectedUrl() !== previous) draw();
  };
  const wasRaw = input.isRaw;
  const flowing = input.readableFlowing;
  input.setRawMode(true);
  emitKeypressEvents(input);
  input.on('keypress', onKey);
  // Replacing the previous selector may have paused this same stream.
  input.resume();
  output.on('resize', draw);
  const close = () => {
    process.off('exit', close);
    output.off('resize', draw);
    input.off('keypress', onKey);
    input.setRawMode(wasRaw);
    if (!flowing) input.pause();
  };
  process.once('exit', close);
  return (clear = false) => {
    close();
    clearQr(clear);
  };
}
