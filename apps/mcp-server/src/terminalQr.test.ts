import { PassThrough } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTerminalQr, showTerminalQr } from './terminalQr';

describe('terminal QR', () => {
  it('fits the longest IPv4 viewer URL in 80 columns with a quiet zone', () => {
    const url = 'http://255.255.255.254:65535/preview/';
    const { columns, text } = formatTerminalQr(url);
    const rows = text.split('\n');
    expect(columns).toBe(74);
    expect(rows).toHaveLength(37);
    const white = '\u001b[48;2;255;255;255m';
    const black = '\u001b[48;2;0;0;0m';
    const reset = '\u001b[0m';
    const whiteRow = white + ' '.repeat(columns) + reset;
    expect(rows.slice(0, 4)).toEqual(Array<string>(4).fill(whiteRow));
    expect(rows.slice(-4)).toEqual(Array<string>(4).fill(whiteRow));
    expect(text).toContain(black);
    for (const row of rows) {
      expect(row.replaceAll(white, '').replaceAll(black, '').replaceAll(reset, '')).toBe(
        ' '.repeat(columns),
      );
    }
  });
});

const links = {
  viewerUrl: 'http://192.168.1.9:4320/preview/',
  outputUrl: 'http://192.168.1.9:4320/output/',
  operatorUrl: 'http://192.168.1.9:4320/control/',
  dockUrl: 'http://192.168.1.9:4320/dock/',
  dockPairingRequired: true,
};

function terminal() {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode: vi.fn(),
  });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
  const frames: string[] = [];
  output.on('data', (chunk: Buffer) => frames.push(chunk.toString()));
  const shutdown = vi.fn();
  const start = (urls = links) =>
    showTerminalQr(
      urls,
      shutdown,
      input as unknown as ReadStream,
      output as unknown as WriteStream,
    );
  return { input, output, frames, start, shutdown };
}

describe('terminal QR selector', () => {
  beforeEach(() => {
    vi.stubEnv('TERM', 'xterm');
    vi.stubEnv('NO_COLOR', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('cycles the actual playout URLs in place, handles shortcuts and restores stdin', () => {
    const { input, output, frames, start, shutdown } = terminal();
    const close = start();
    try {
      expect(input.setRawMode).toHaveBeenCalledWith(true);
      expect(frames[0]).toContain('[1 Viewer]  2 Output  3 Operator  4 Dock');
      expect(frames[0]).toContain('Arrows or 1-4');
      expect(frames[0]).toContain(links.viewerUrl);
      expect(frames[0]!.split('\n').length).toBeLessThanOrEqual(24);
      input.write('\x1b[D'); // Left wraps to Dock
      input.write('\x1b[C'); // Right wraps to Viewer
      input.write('\x1b[B'); // Down
      input.write('\x1b[A'); // Up
      input.write('3241');
      const paths = [
        'dock',
        'preview',
        'output',
        'preview',
        'control',
        'output',
        'dock',
        'preview',
      ];
      expect(frames).toHaveLength(paths.length + 1);
      paths.forEach((path, i) => {
        const url = `http://192.168.1.9:4320/${path}/`;
        const frame = frames[i + 1]!;
        expect(frame.startsWith(`\x1b[${frames[i]!.split('\n').length - 1}F\x1b[J`)).toBe(true);
        expect(frame).toContain(url);
        expect(frame).toContain(formatTerminalQr(url, 79, 20).text.replaceAll('\n', '\r\n'));
      });
      input.write('11x5');
      expect(frames).toHaveLength(paths.length + 1);
      input.write('\x03');
      expect(shutdown).toHaveBeenCalledOnce();
    } finally {
      close?.();
    }
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.listenerCount('keypress')).toBe(0);
    expect(output.listenerCount('resize')).toBe(0);
  });

  it('keeps the selected target when resizing from too small to full height', () => {
    const { input, output, frames, start } = terminal();
    output.columns = 28;
    const close = start();
    try {
      input.write('3');
      expect(frames.at(-1)).toContain('Enlarge the terminal');
      output.columns = 80;
      output.rows = 48;
      output.emit('resize');
      expect(frames.at(-1)).toContain('[3 Operator]');
      expect(frames.at(-1)).toContain(
        formatTerminalQr(links.operatorUrl).text.replaceAll('\n', '\r\n'),
      );
    } finally {
      close?.();
    }
  });

  it('preserves the static Viewer code when stdin is redirected', () => {
    const { input, frames, start } = terminal();
    input.isTTY = false;
    expect(start()).toBeUndefined();
    expect(frames[0]).toContain(links.viewerUrl);
    expect(frames[0]).not.toContain('Arrows');
    expect(input.setRawMode).not.toHaveBeenCalled();
  });

  it('skips loopback, redirected output and terminals without colour', () => {
    const { input, output, frames, start } = terminal();
    for (const host of ['127.0.0.1', '[::1]'])
      start({ ...links, viewerUrl: `http://${host}:4320/preview/` });
    output.isTTY = false;
    start();
    output.isTTY = true;
    vi.stubEnv('TERM', 'dumb');
    start();
    vi.stubEnv('TERM', 'xterm');
    vi.stubEnv('NO_COLOR', '1');
    start();
    expect(frames).toHaveLength(0);
    expect(input.setRawMode).not.toHaveBeenCalled();
  });
});
