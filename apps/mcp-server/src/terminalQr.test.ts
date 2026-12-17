import { PassThrough } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTerminalLinks, formatTerminalQr, showTerminalQr } from './terminalQr';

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
  const streams = [input as unknown as ReadStream, output as unknown as WriteStream] as const;
  const start = (urls = links) => showTerminalQr(urls, shutdown, ...streams);
  const summary = (urls = links) => formatTerminalLinks(urls, ...streams);
  return { input, output, frames, start, shutdown, summary };
}

describe('terminal QR selector', () => {
  beforeEach(() => {
    vi.stubEnv('TERM', 'xterm');
    vi.stubEnv('NO_COLOR', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('cycles through three destinations, keeps the Output option and restores stdin', () => {
    const { input, output, frames, start, shutdown, summary } = terminal();
    expect(summary().split('\n')).toEqual([
      `Output:     ${links.outputUrl}`,
      `Controller: ${links.operatorUrl}`,
      `Dock:       ${links.dockUrl}`,
    ]);
    const close = start();
    try {
      expect(input.setRawMode).toHaveBeenCalledWith(true);
      expect(frames[0]).toContain('[Output]  Controller  Dock');
      expect(frames[0]).toContain('[ ] Interactive preview');
      expect(frames[0]).toContain('Arrows select | Space toggles');
      expect(frames[0]).toContain(links.outputUrl);
      input.write(' ');
      expect(frames.at(-1)).toContain('[x] Interactive preview');
      input.write('\x1b[D'); // Left wraps to Dock
      expect(frames.at(-1)).toContain('Output  Controller  [Dock]');
      expect(frames.at(-1)).toContain('For OBS, vMix');
      expect(frames.at(-1)).not.toContain('Space');
      input.write(' ');
      expect(frames).toHaveLength(3);
      input.write('\x1b[A'); // Up to Controller
      expect(frames.at(-1)).toContain('Output  [Controller]  Dock');
      expect(frames.at(-1)).not.toContain('Compact dock');
      expect(frames.at(-1)).not.toContain('Space');
      input.write(' ');
      expect(frames).toHaveLength(4);
      input.write('\x1b[C'); // Right to Dock
      input.write('\x1b[B'); // Down wraps to Output
      expect(frames.at(-1)).toContain('[x] Interactive preview');
      input.write(' ');
      input.write('\x1b[C');
      const { outputUrl, viewerUrl, operatorUrl, dockUrl } = links;
      const urls = [
        outputUrl,
        viewerUrl,
        dockUrl,
        operatorUrl,
        dockUrl,
        viewerUrl,
        outputUrl,
        operatorUrl,
      ];
      expect(frames).toHaveLength(urls.length);
      urls.forEach((url, i) => {
        const frame = frames[i]!;
        if (i)
          expect(frame.startsWith(`\x1b[${frames[i - 1]!.split('\n').length - 1}F\x1b[J`)).toBe(
            true,
          );
        expect(frame.split('\n').length).toBeLessThanOrEqual(24);
        expect(frame).toContain(url);
        expect(frame).toContain(formatTerminalQr(url, 79, 19).text.replaceAll('\n', '\r\n'));
      });
      input.write('\x03');
      expect(shutdown).toHaveBeenCalledOnce();
    } finally {
      close?.();
    }
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.listenerCount('keypress')).toBe(0);
    expect(output.listenerCount('resize')).toBe(0);
  });

  it('keeps shortcuts and Ctrl+C working after a live address change', () => {
    const { input, frames, start, shutdown, summary } = terminal();
    start()?.(true);
    expect(frames.at(-1)).toContain('\x1b[J');
    const next = {
      ...links,
      viewerUrl: 'http://10.0.0.7:4320/preview/',
      dockUrl: 'http://10.0.0.7:4320/dock/',
    };
    const close = start(next);
    try {
      input.write(' ');
      expect(frames.at(-1)).toContain(next.viewerUrl);
      input.write('4');
      expect(frames.at(-1)).toContain(next.dockUrl);
      expect(summary(next)).toContain(`Dock:       ${next.dockUrl}`);
      input.write('\x03');
      expect(shutdown).toHaveBeenCalledOnce();
    } finally {
      close?.();
    }
    expect(input.listenerCount('keypress')).toBe(0);
  });

  it('keeps the original direct shortcuts for preview, output, controller and dock', () => {
    const { input, frames, start } = terminal();
    const close = start();
    try {
      input.write('1234');
      input.write('44x5');
      expect(frames).toHaveLength(5);
      [links.viewerUrl, links.outputUrl, links.operatorUrl, links.dockUrl].forEach((url, i) => {
        expect(frames[i + 1]).toContain(url);
      });
    } finally {
      close?.();
    }
  });

  it('keeps the selected target when resizing from too small to full height', () => {
    const { input, output, frames, start } = terminal();
    output.columns = 28;
    const close = start();
    try {
      input.write('4');
      expect(frames.at(-1)).toContain('Enlarge the terminal');
      output.columns = 40;
      output.emit('resize');
      expect(frames.at(-1)).toContain('Output  Controller  [Dock]');
      expect(frames.at(-1)).toContain('For OBS, vMix');
      expect(frames.at(-1)).toContain(
        formatTerminalQr(links.dockUrl, 39, 19).text.replaceAll('\n', '\r\n'),
      );
      output.columns = 80;
      output.rows = 48;
      output.emit('resize');
      expect(frames.at(-1)).toContain('Output  Controller  [Dock]');
      expect(frames.at(-1)).toContain(
        formatTerminalQr(links.dockUrl).text.replaceAll('\n', '\r\n'),
      );
    } finally {
      close?.();
    }
  });

  it('keeps a static Output code and lists alternate addresses when stdin is redirected', () => {
    const { input, frames, start, summary } = terminal();
    input.isTTY = false;
    const clear = start();
    expect(summary().split('\n')).toEqual([
      `Output:     ${links.outputUrl}`,
      `  Interactive preview: ${links.viewerUrl}`,
      `Controller: ${links.operatorUrl}`,
      `Dock:       ${links.dockUrl}`,
    ]);
    expect(frames[0]).toContain(links.outputUrl);
    expect(frames[0]).not.toContain('Arrows');
    clear?.(true);
    expect(frames.at(-1)).toContain('\x1b[J');
    expect(input.setRawMode).not.toHaveBeenCalled();
  });

  it('skips loopback, redirected output and terminals without colour', () => {
    const { input, output, frames, start, summary } = terminal();
    for (const host of ['127.0.0.1', '[::1]'])
      start({ ...links, outputUrl: `http://${host}:4320/output/` });
    output.isTTY = false;
    expect(summary().split('\n')).toContain(`Dock:       ${links.dockUrl}`);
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
