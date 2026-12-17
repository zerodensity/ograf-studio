import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../plugin/settings.js', import.meta.url), 'utf8');

class Control extends EventTarget {
  hidden = false;
  disabled = true;
  textContent = '';

  constructor(public value = '') {
    super();
  }

  get valueAsNumber() {
    return Number(this.value);
  }

  reportValidity() {
    return /^\d+$/.test(this.value) && this.valueAsNumber > 0 && this.valueAsNumber <= 65535;
  }

  change(value: string) {
    this.value = value;
    this.dispatchEvent(new Event('change'));
  }
}

type Message = { event: string; payload?: { type?: string; port?: number } };

class Socket extends EventTarget {
  sent: Message[] = [];

  send(message: string) {
    this.sent.push(JSON.parse(message) as Message);
  }
}

function connect(action: string, settings: Record<string, unknown> = {}) {
  const elements = new Map(
    ['port', 'single-help', 'browser-help', 'browser-status'].map((id) => [
      id,
      new Control(id === 'port' ? '4318' : ''),
    ]),
  );
  const control = (id: string) => elements.get(id)!;
  const socket = new Socket();
  const window = {} as { connectElgatoStreamDeckSocket: (...args: string[]) => void };
  runInNewContext(source, {
    window,
    document: { getElementById: control },
    WebSocket: class {
      constructor() {
        return socket;
      }
    },
  });
  window.connectElgatoStreamDeckSocket(
    '1234',
    'key-context',
    'registerPropertyInspector',
    '{}',
    JSON.stringify({ action: `com.zerodensity.ograf-studio.${action}`, payload: { settings } }),
  );
  socket.dispatchEvent(new Event('open'));
  return {
    control,
    socket,
    requests: () => socket.sent.filter(({ event }) => event === 'sendToPlugin'),
    saves: () => socket.sent.filter(({ event }) => event === 'setSettings'),
    respond(port: number, type = 'browser-port') {
      socket.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ event: 'sendToPropertyInspector', payload: { type, port } }),
        }),
      );
    },
  };
}

describe('Stream Deck port settings', () => {
  it('keeps standalone transport keys on their per-key settings path', () => {
    const ui = connect('next', { port: 4344 });
    expect(ui.requests()).toEqual([]);
    expect(ui.control('port').value).toBe('4344');
    ui.control('port').change('4346');
    expect(ui.saves()[0]?.payload).toEqual({ port: 4346 });
  });

  it.each(['browse-choice', 'browse-page', 'browse-back', 'take-template', 'take-lane-out'])(
    'shares the device port for %s',
    (action) => {
      const ui = connect(action, { port: 1111, slotId: 'old-target' });
      const input = ui.control('port');
      expect(input.disabled).toBe(true);
      expect(ui.control('browser-help').hidden).toBe(false);
      expect(ui.requests()[0]?.payload).toEqual({ type: 'get-browser-port' });
      ui.respond(9999, 'unrelated');
      expect(input.disabled).toBe(true);
      ui.respond(4344);
      expect(input.value).toBe('4344');
      input.change('0');
      expect(ui.requests()).toHaveLength(1);
      input.change('4346');
      expect(input.disabled).toBe(true);
      expect(ui.requests()[1]?.payload).toEqual({ type: 'set-browser-port', port: 4346 });
      expect(ui.saves()).toHaveLength(0);
      ui.respond(4346);
      expect(input.disabled).toBe(false);
      expect(input.value).toBe('4346');
      ui.socket.dispatchEvent(new Event('close'));
      expect(input.disabled).toBe(true);
    },
  );
});
