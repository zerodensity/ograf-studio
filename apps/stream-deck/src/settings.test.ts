import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../plugin/settings.js', import.meta.url), 'utf8');

class OptionStub {
  constructor(
    readonly label: string,
    readonly value: string,
  ) {}
}

class Control extends EventTarget {
  hidden = false;
  disabled = true;
  textContent = '';
  options: OptionStub[] = [];

  constructor(public value = '') {
    super();
  }

  get valueAsNumber() {
    return Number(this.value);
  }

  reportValidity() {
    return /^\d+$/.test(this.value) && this.valueAsNumber > 0 && this.valueAsNumber <= 65535;
  }

  replaceChildren(...options: OptionStub[]) {
    this.options = options;
  }

  change(value: string) {
    this.value = value;
    this.dispatchEvent(new Event('change'));
  }
}

type Message = {
  event: string;
  payload?: {
    requestId?: string;
    port?: number;
    graphicId?: string;
    slotId?: string;
    stateId?: string;
  };
};

class Socket extends EventTarget {
  sent: Message[] = [];

  send(message: string) {
    this.sent.push(JSON.parse(message) as Message);
  }
}

const targets = {
  graphicId: 'signal-blue',
  graphicName: 'Signal Blue',
  lanes: [
    {
      id: 'headline',
      label: 'Headline',
      templates: [{ id: 'breaking', label: 'Breaking news' }],
    },
    {
      id: 'bug',
      label: 'Bug',
      templates: [{ id: 'logo', label: 'Channel logo' }],
    },
  ],
};

function connect(action: string, settings: Record<string, unknown> = {}) {
  const elements = new Map(
    [
      'port',
      'single-help',
      'transition-settings',
      'template-field',
      'lane',
      'template',
      'refresh-targets',
      'target-status',
    ].map((id) => [id, new Control(id === 'port' ? '4318' : '')]),
  );
  const control = (id: string) => elements.get(id)!;
  const socket = new Socket();
  const window = {} as { connectElgatoStreamDeckSocket: (...args: string[]) => void };
  runInNewContext(source, {
    window,
    document: { getElementById: control },
    Option: OptionStub,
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
    requests: () => socket.sent.filter(({ event }) => event === 'sendToPlugin'),
    saves: () =>
      socket.sent.filter(({ event }) => event === 'setSettings').map(({ payload }) => payload),
    respond(request: Message, result = targets) {
      socket.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({
            event: 'sendToPropertyInspector',
            payload: {
              type: 'transition-targets',
              requestId: request.payload?.requestId,
              targets: result,
            },
          }),
        }),
      );
    },
  };
}

describe('Stream Deck target settings', () => {
  it('keeps existing single-template keys on the port-only settings path', () => {
    const ui = connect('next', { port: 4344 });
    expect(ui.requests()).toEqual([]);
    expect(ui.control('port').value).toBe('4344');
    ui.control('port').change('4346');
    expect(ui.saves()).toEqual([{ port: 4346 }]);
  });

  it('ignores stale discovery and saves only deliberately chosen stable targets', () => {
    const ui = connect('take-template', {
      port: 4344,
      graphicId: 'previous-set',
      slotId: 'headline',
      stateId: 'breaking',
    });
    const original = ui.requests()[0]!;
    ui.control('refresh-targets').dispatchEvent(new Event('click'));
    ui.respond(original);
    expect(ui.control('lane').options.map(({ value }) => value)).toEqual(['']);

    ui.respond(ui.requests()[1]!);
    expect(ui.control('lane').value).toBe('');
    expect(ui.saves()).toEqual([]);
    expect(ui.control('lane').options.map(({ label }) => label)).toEqual([
      'Select a lane',
      'Headline',
      'Bug',
    ]);
    ui.control('lane').change('bug');
    ui.control('template').change('logo');
    expect(ui.saves()).toEqual([
      { port: 4344, graphicId: 'signal-blue', slotId: 'bug' },
      { port: 4344, graphicId: 'signal-blue', slotId: 'bug', stateId: 'logo' },
    ]);

    ui.control('refresh-targets').dispatchEvent(new Event('click'));
    ui.respond(ui.requests()[2]!);
    expect(ui.control('lane').value).toBe('bug');
    expect(ui.control('template').value).toBe('logo');
    expect(ui.saves()).toHaveLength(2);
  });

  it('clears a stale port target and configures a lane Out without a template', () => {
    const ui = connect('take-lane-out', {
      port: 4344,
      graphicId: 'signal-blue',
      slotId: 'headline',
    });
    const original = ui.requests()[0]!;
    expect(ui.control('template-field').hidden).toBe(true);
    ui.control('port').change('4346');
    expect(ui.saves()).toEqual([{ port: 4346 }]);
    expect(ui.requests()[1]?.payload?.port).toBe(4346);
    ui.respond(original);
    expect(ui.control('lane').disabled).toBe(true);
    ui.respond(ui.requests()[1]!);
    ui.control('lane').change('headline');
    expect(ui.saves()[1]).toEqual({ port: 4346, graphicId: 'signal-blue', slotId: 'headline' });

    ui.control('port').change('0');
    ui.control('lane').change('bug');
    expect(ui.saves()).toHaveLength(2);
  });
});
