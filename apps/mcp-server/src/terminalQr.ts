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

/** The selector is the last block printed by the standalone server. */
export function showTerminalQr(
  links: ReturnType<SharedPlayoutHost['entryLinks']>,
  shutdown: () => void,
  input: ReadStream = process.stdin,
  output: WriteStream = process.stdout,
) {
  const { hostname } = new URL(links.viewerUrl);
  if (
    hostname.startsWith('127.') ||
    hostname === '[::1]' ||
    !output.isTTY ||
    process.env.TERM === 'dumb' ||
    process.env.NO_COLOR !== undefined
  )
    return;

  const choices = [
    ['Viewer', links.viewerUrl],
    ['Output', links.outputUrl],
    ['Operator', links.operatorUrl],
    ['Dock', links.dockUrl],
  ] as const;
  let selected = 0;
  let printed = 0;
  const interactive = input.isTTY && typeof input.setRawMode === 'function';
  const draw = () => {
    const [name, url] = choices[selected]!;
    // Reserve a cursor column so a line never auto-wraps during redraw.
    const width = (output.columns || 80) - 1;
    const height = output.rows || 24;
    const menu = choices
      .map(([label], i) => (i === selected ? `[${i + 1} ${label}]` : `${i + 1} ${label}`))
      .join('  ');
    const title = `${name} QR: ${url}`;
    const lines = [title.length <= width ? title : `${name} QR`.slice(0, width)];
    if (interactive && menu.length <= width) lines.unshift(menu);
    const available = height - lines.length - (interactive ? 2 : 1);
    const qr = formatTerminalQr(url, width, available);
    const rows = qr.text.split('\n');
    if (qr.columns > width || rows.length > available)
      lines.push('Enlarge the terminal to scan.'.slice(0, width));
    else lines.push(...rows);
    if (interactive) lines.push('Arrows or 1-4 | Ctrl+C to stop'.slice(0, width));
    const rewind = printed ? `\u001b[${printed}F\u001b[J` : '';
    output.write(rewind + lines.join('\r\n') + '\r\n');
    printed = lines.length;
  };

  draw();
  if (!interactive) return;
  const onKey = (_: unknown, key: Key) => {
    if (key.ctrl && key.name === 'c') return shutdown();
    const previous = selected;
    if (key.name === 'left' || key.name === 'up')
      selected = (selected + choices.length - 1) % choices.length;
    else if (key.name === 'right' || key.name === 'down')
      selected = (selected + 1) % choices.length;
    else if (/^[1-4]$/.test(key.name ?? '')) selected = Number(key.name) - 1;
    if (selected !== previous) draw();
  };
  const wasRaw = input.isRaw;
  const flowing = input.readableFlowing;
  input.setRawMode(true);
  emitKeypressEvents(input);
  input.on('keypress', onKey);
  output.on('resize', draw);
  const close = () => {
    process.off('exit', close);
    output.off('resize', draw);
    input.off('keypress', onKey);
    input.setRawMode(wasRaw);
    if (!flowing) input.pause();
  };
  process.once('exit', close);
  return close;
}
