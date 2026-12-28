import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Chrome } from './lib/chromeCdp.mjs';

const viewport = { width: 1280, height: 720 };
const fullscreen = '.preview-stage-wrap:is(:fullscreen, [data-preview-overlay])';

async function waitFor(description, read, timeout = 15000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

async function reservePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function unusedPorts() {
  const editor = await reservePort();
  try {
    const playout = await reservePort();
    try {
      return [editor.address().port, playout.address().port];
    } finally {
      await new Promise((done) => playout.close(done));
    }
  } finally {
    await new Promise((done) => editor.close(done));
  }
}

async function readEndpoint(url) {
  const result = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null);
  return result?.ok ? result.json() : null;
}

async function checkBrowserPairing(chrome, { code, dockUrl, operatorUrl, origin }) {
  assert.equal(new URL(dockUrl).pathname, '/dock/');
  assert.equal(new URL(operatorUrl).pathname, '/control/');
  const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => chrome.send(method, params, sessionId);
    const evaluate = async (fn, ...args) => {
      const response = await send('Runtime.evaluate', {
        expression: `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(',')})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (response.exceptionDetails)
        throw new Error(
          response.exceptionDetails.exception?.description ?? response.exceptionDetails.text,
        );
      return response.result.value;
    };
    const authorized = (entry) =>
      waitFor(`the authorized ${new URL(entry).pathname} view`, () =>
        evaluate(async (expected) => {
          if (location.href !== expected || !document.querySelector('#layout')) return false;
          const response = await fetch('./state');
          return response.ok && (await response.json()).canControl === true;
        }, entry).catch(() => false),
      );
    await send('Page.enable');
    await send('Page.navigate', { url: dockUrl });
    await authorized(dockUrl);
    await waitFor('the Dock preview and shared controls', () =>
      evaluate(() => document.querySelectorAll('#dock-transport .deck-row').length === 2),
    );
    await evaluate(() => {
      const select = document.querySelector('#dock-workflow');
      select.value = 'single';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // CSS can hide the actual Program buttons even when both decks are mounted.
    for (const width of [960, 578, 960]) {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await waitFor(`Single monitor controls and fields at ${width}px`, () =>
        evaluate((wide) => {
          const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect();
          const preview = rect('#preview-stage');
          const local = rect('#dock-transport [data-deck="preview"] button');
          const program = rect('#dock-transport [data-deck="program"] button');
          const take = rect('#dock-program-take');
          const fields = rect('#operator-fields');
          return (
            preview?.width > 0 &&
            local?.width > 0 &&
            program?.width > 0 &&
            take?.width > 0 &&
            local.top >= preview.bottom &&
            program.top > local.top &&
            take.bottom <= innerHeight &&
            rect('#stage').width === 0 &&
            (wide ? fields.left >= preview.right - 1 : fields.top >= take.bottom)
          );
        }, width >= 660),
      );
    }
    await send('Emulation.clearDeviceMetricsOverride');
    console.log('Single monitor keeps Preview and Program controls visible across Dock widths.');
    await waitFor('the local Dock to follow playout before changing its access', () =>
      evaluate(() => !!document.querySelector('#layout[data-revision]')),
    );
    const requirePairing = async (requireDockPairing) => {
      const applied = await fetch(origin + '/api/studio/network', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-OGraf-Network-Preferences': '1',
          Origin: origin,
        },
        body: JSON.stringify({ mode: 'localhost', requireDockPairing }),
      });
      assert.equal(applied.status, 200);
      assert.equal((await applied.json()).activeHost, '127.0.0.1');
    };
    await requirePairing(true);
    await waitFor('the open local Dock to switch to the pairing form', () =>
      evaluate(
        () => location.pathname === '/dock/' && !!document.querySelector('form #code'),
      ).catch(() => false),
    );
    await requirePairing(false);
    await send('Page.reload');
    await authorized(dockUrl);
    await send('Page.navigate', { url: operatorUrl });
    await waitFor('the fixed Operator pairing form', () =>
      evaluate(
        () => location.pathname === '/control/' && !!document.querySelector('form #code'),
      ).catch(() => false),
    );
    assert.equal(
      await evaluate(async () => (await fetch('./state')).status),
      401,
      'The new browser was already authorized before pairing',
    );
    await evaluate((value) => {
      const input = document.querySelector('#code');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form.requestSubmit();
    }, code);
    await authorized(operatorUrl);
    const beforeReload = (await send('Page.getFrameTree')).frameTree.frame.loaderId;
    await send('Page.reload');
    await waitFor('the Operator document to reload', async () => {
      const frame = (await send('Page.getFrameTree')).frameTree.frame;
      return frame.url === operatorUrl && frame.loaderId !== beforeReload;
    });
    await authorized(operatorUrl);
    for (const entry of [dockUrl, operatorUrl]) {
      const parsed = new URL(entry);
      assert.equal(parsed.search, '', 'A fixed browser link exposed a query capability');
      assert.equal(parsed.hash, '', 'A fixed browser link exposed a fragment capability');
      assert(!entry.includes(code), 'A fixed browser link exposed the pairing code');
    }
    console.log('Local Dock opened directly and fixed Operator pairing survived refresh.');
  } finally {
    await chrome.send('Target.closeTarget', { targetId });
  }
}

async function checkPreview(chrome, origin) {
  const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => chrome.send(method, params, sessionId);
  const evaluate = async (fn, ...args) => {
    const response = await send('Runtime.evaluate', {
      expression: `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(',')})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      throw new Error(
        response.exceptionDetails.exception?.description ?? response.exceptionDetails.text,
      );
    }
    return response.result.value;
  };

  // Real input retains the user activation needed by the toolbar's fullscreen action.
  async function click(selector, label) {
    const point = await waitFor(label ?? selector, () =>
      evaluate(
        (query, text) => {
          const button = Array.from(document.querySelectorAll(query)).find(
            (element) =>
              !element.disabled &&
              element.getClientRects().length &&
              (!text || element.textContent.trim() === text),
          );
          if (!button) return null;
          button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          const { x, y, width, height } = button.getBoundingClientRect();
          const point = { x: x + width / 2, y: y + height / 2 };
          return button.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
        },
        selector,
        label ?? null,
      ),
    );
    await send('Input.dispatchMouseEvent', {
      ...point,
      type: 'mousePressed',
      button: 'left',
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      ...point,
      type: 'mouseReleased',
      button: 'left',
      clickCount: 1,
    });
  }

  async function enterPreview() {
    await click('button[title^="Open fullscreen preview"]');
    await waitFor('fullscreen Preview', () =>
      evaluate((selector) => Boolean(document.querySelector(selector)), fullscreen),
    );
  }

  async function exitPreview() {
    const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
    await send('Input.dispatchKeyEvent', { ...escape, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...escape, type: 'keyUp' });
    await waitFor('Preview to exit', () =>
      evaluate((selector) => !document.querySelector(selector), fullscreen),
    );
  }

  async function samplePreview(region) {
    const clip = await evaluate(
      (selector, [left, top, right, bottom]) => {
        const stage = document.querySelector(`${selector} .preview-stage`);
        if (!stage) return null;
        const { x, y, width, height } = stage.getBoundingClientRect();
        if (width < 100 || height < 100) return null;
        return {
          x: Math.round(x + left * width),
          y: Math.round(y + top * height),
          width: Math.max(1, Math.round((right - left) * width)),
          height: Math.max(1, Math.round((bottom - top) * height)),
          scale: 1,
        };
      },
      fullscreen,
      region,
    );
    if (!clip) return null;
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip });
    // Decode Chrome's screenshot to measure the rendered output.
    return evaluate(async (png) => {
      const bytes = Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      image.close();
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let white = 0;
      let ellipse = 0;
      let black = 0;
      for (let offset = 0; offset < data.length; offset += 4) {
        const r = data[offset];
        const g = data[offset + 1];
        const b = data[offset + 2];
        if (r > 220 && g > 220 && b > 220) white++;
        if (Math.abs(r - 59) <= 8 && Math.abs(g - 63) <= 8 && Math.abs(b - 74) <= 8) ellipse++;
        if (r < 10 && g < 10 && b < 10) black++;
      }
      return { white, ellipse, black, pixels: data.length / 4 };
    }, data);
  }

  const textRegion = [0.36, 0.42, 0.47, 0.58];
  const center = [0.495, 0.49, 0.505, 0.51];
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    ...viewport,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const navigated = new Promise((done) => chrome.on('Page.loadEventFired', done));
  const navigation = await send('Page.navigate', { url: origin });
  assert(!navigation.errorText, navigation.errorText);
  await Promise.race([
    navigated,
    delay(15000, false, { ref: false }).then(() => {
      throw new Error('Studio did not finish loading');
    }),
  ]);

  await click('button.project-explorer-primary', 'Create blank project');
  await click('button[aria-label="Add Text"]');
  await enterPreview();
  await waitFor('the newly added text to render in Preview', async () => {
    const sample = await samplePreview(textRegion);
    return sample && sample.white > 12;
  });
  const before = await samplePreview(center);
  assert(
    before && before.black === before.pixels,
    'Expected black at center before adding ellipse',
  );
  console.log('Preview rendered the first edit.');

  // The regression appears after Live has captured the first edit.
  await waitFor('the first Shared Live publication', async () => {
    const state = await readEndpoint(`${origin}/api/shared-playout/state`);
    return state?.publicationId;
  });
  await exitPreview();
  await click('button[aria-label="Add Ellipse"]');
  await enterPreview();
  await waitFor('the second edit to render in Preview without a reload', async () => {
    const sample = await samplePreview(center);
    return sample && sample.ellipse >= sample.pixels * 0.95;
  });
  console.log('Preview rendered the second edit without a reload.');

  await exitPreview();
  const stageCenter = await evaluate(() => {
    const stage = document.querySelector('.canvas-stage-frame');
    const { x, y, width, height } = stage.getBoundingClientRect();
    return { x: (x + width / 2) / innerWidth, y: (y + height / 2) / innerHeight };
  });
  const captureClient = new Client({ name: 'standalone-preview-smoke', version: '1' });
  try {
    await captureClient.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)));
    const capture = await captureClient.callTool({
      name: 'ograf_capture',
      arguments: { target: 'viewport', maxDimension: 640, enableBase64Response: true },
    });
    const picture = capture.content.find(({ type }) => type === 'image');
    assert(picture && picture.mimeType === 'image/png', 'Viewport capture must return a PNG');
    const viewportSample = await evaluate(
      async ({ png, point }) => {
        const bytes = Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const { width, height } = canvas;
        const { data } = context.getImageData(
          Math.floor(point.x * width) - 8,
          Math.floor(point.y * height) - 8,
          17,
          17,
        );
        let ellipse = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (
            Math.abs(data[i] - 59) <= 2 &&
            Math.abs(data[i + 1] - 63) <= 2 &&
            Math.abs(data[i + 2] - 74) <= 2
          )
            ellipse++;
        }
        return { width, height, ellipse };
      },
      { png: picture.data, point: stageCenter },
    );
    assert.deepEqual([viewportSample.width, viewportSample.height], [640, 360]);
    assert(
      viewportSample.ellipse > 20,
      `Viewport capture missed the ellipse inside the scrolled Studio canvas (${viewportSample.ellipse} matching pixels)`,
    );
  } finally {
    await captureClient.close();
  }
  console.log('Viewport capture retained the scrolled Studio canvas.');

  const playback = 'select[aria-label="Playback mode"]';
  const sharedLive = 'input[aria-label="Shared Live"]';
  const panelButton = '.preview-export-panel .preview-controls-row button';
  const sharedEndpoint = `${origin}/api/shared-playout`;
  const readShared = () => readEndpoint(`${sharedEndpoint}/state`);
  const publication = await readShared();
  assert(publication?.publicationId);
  const readToggle = () =>
    evaluate((selector) => {
      const toggle = document.querySelector(selector);
      return toggle && { checked: toggle.checked, disabled: toggle.disabled };
    }, sharedLive);
  const setPlayback = (value) =>
    evaluate(
      (selector, mode) => {
        const select = document.querySelector(selector);
        select.value = mode;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      },
      playback,
      value,
    );

  assert.deepEqual(
    await evaluate(
      (selector) => Array.from(document.querySelector(selector).options, (option) => option.text),
      playback,
    ),
    ['Live', 'Rendered'],
  );
  assert.deepEqual(await readToggle(), { checked: false, disabled: false });
  await click(panelButton, 'Take Out');
  await click(panelButton, 'Take In ▶');
  await waitFor('local take in', () =>
    evaluate(() =>
      [...document.querySelectorAll('.preview-export-panel .preview-step-indicator')].some((node) =>
        node.textContent.startsWith('On air'),
      ),
    ),
  );
  assert.equal((await readShared()).revision, publication.revision, 'Local Live sent a cue on air');

  await click(sharedLive);
  assert.deepEqual(await readToggle(), { checked: true, disabled: false });
  await click(panelButton, 'Take Out');
  const stopped = await waitFor('the shared Take Out', async () => {
    const state = await readShared();
    return state?.commands.at(-1)?.command.kind === 'stop' && state;
  });
  assert.equal(stopped.revision, publication.revision + 1);

  await setPlayback('non-realtime');
  await waitFor('Rendered to disarm Shared Live', async () => {
    const toggle = await readToggle();
    return toggle?.disabled && !toggle.checked;
  });
  const cue = await fetch(`${sharedEndpoint}/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publicationId: stopped.publicationId,
      expectedRevision: stopped.revision,
      requestId: crypto.randomUUID(),
      command: { kind: 'play', delta: 1 },
    }),
  });
  assert(cue.ok, 'The external Stream Deck transport failed with the pane toggle off');
  assert.equal((await readShared()).revision, stopped.revision + 1);
  await setPlayback('realtime');
  await waitFor('Live to stay local after returning from Rendered', async () => {
    const toggle = await readToggle();
    return toggle && !toggle.checked && !toggle.disabled;
  });
  console.log('Playback mode, Shared Live controls, and independent external transport verified.');
  const playoutLinks = 'section[aria-label="Shared LAN playout"]';
  const checkOutput = async () => {
    const clean = await evaluate((selector) => {
      const section = document.querySelector(selector);
      return (
        section?.querySelector('[aria-label="Select Output"]')?.checked &&
        !section.querySelector('[aria-label="Browser pairing code"]') &&
        !/pairing|copy code|enter the code/i.test(section.textContent)
      );
    }, playoutLinks);
    assert(clean, 'Output should be selected without any pairing controls');
  };
  await waitFor('the Controller selector', () =>
    evaluate((selector) => {
      const section = document.querySelector(selector);
      if (!section?.querySelector('[aria-label="Select Controller"]')) return false;
      const details = section.closest('details');
      if (details && !details.open) details.querySelector('summary')?.click();
      return true;
    }, playoutLinks),
  );
  await checkOutput();
  await click(`${playoutLinks} [aria-label="Select Controller"]`);
  await click(`${playoutLinks} button`, 'Create pairing code');
  const { code, operatorUrl, outputUrl, dockUrl } = await waitFor(
    'the pairing code and default links in Studio',
    () =>
      evaluate((selector) => {
        const section = document.querySelector(selector);
        const code = section?.querySelector('[aria-label="Browser pairing code"]')?.textContent;
        if (!code) return null;
        const links = Array.from(section.querySelectorAll('a'));
        const outputUrl = links.find((link) => link.textContent.trim() === 'Output')?.href;
        const operatorUrl = links.find((link) => link.textContent.trim() === 'Controller')?.href;
        const dockUrl = links.find((link) => link.textContent.trim() === 'Dock')?.href;
        return links.length === 3 && outputUrl && operatorUrl && dockUrl
          ? { code, outputUrl, operatorUrl, dockUrl }
          : null;
      }, playoutLinks),
  );
  assert.equal(new URL(outputUrl).pathname, '/output/');
  assert.equal(new URL(operatorUrl).pathname, '/control/');
  assert.equal(new URL(dockUrl).pathname, '/dock/');
  const togglePreview = async (path) => {
    await click(`${playoutLinks} input[type="checkbox"]`);
    return waitFor(path, () =>
      evaluate(
        (selector, pathname) => {
          const links = Array.from(document.querySelectorAll(`${selector} a`));
          return links.find((link) => link.pathname === pathname)?.href;
        },
        playoutLinks,
        path,
      ),
    );
  };
  await togglePreview('/preview/');
  await checkOutput();
  await click(`${playoutLinks} [aria-label="Select Dock"]`);
  const sameCode = () =>
    evaluate(
      (selector, expected) =>
        document.querySelector(`${selector} [aria-label="Browser pairing code"]`)?.textContent ===
        expected,
      playoutLinks,
      code,
    );
  assert(await sameCode(), 'Dock should retain the active Controller code');
  assert.equal(await togglePreview('/output/'), outputUrl);
  await checkOutput();
  await click(`${playoutLinks} [aria-label="Select Controller"]`);
  assert(await sameCode(), 'Returning to Controller should restore its unexpired code');
  await checkBrowserPairing(chrome, { code, dockUrl, operatorUrl, origin });
  await checkLocalFeed({ chrome, origin, send, evaluate, click, panelButton, readToggle });
}

async function checkLocalFeed({ chrome, origin, send, evaluate, click, panelButton, readToggle }) {
  // Hold each real poll until the previous response has reached the local graphic.
  const url = origin + '/preview-credit.json';
  const polls = [];
  chrome.on('Fetch.requestPaused', ({ requestId }) => polls.push(requestId));
  await send('Fetch.enable', { patterns: [{ urlPattern: url }] });
  const respond = async (credit) => {
    const requestId = await waitFor('the next credit poll', () => polls.shift());
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify({ credit })).toString('base64'),
    });
  };
  const client = new Client({ name: 'local-preview-feed-smoke', version: '1' });
  const tool = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: { sessionId: 'editor', ...args } });
    assert(!result.isError, result.content[0]?.text);
    return result.structuredContent;
  };
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)));
    const { project, revision } = await tool('ograf_get_project');
    const text = project.compositions[0].layers.find((layer) => layer.element.type === 'text');
    const fields = await tool('ograf_apply_operations', {
      expectedRevision: revision,
      operations: [
        {
          type: 'set_data_field',
          fieldType: 'text',
          key: 'credit',
          label: 'Credit',
          defaultValue: 'Sample',
          exposeToOgraf: false,
        },
        {
          type: 'set_data_field',
          fieldType: 'boolean',
          key: 'tour',
          label: 'Tour',
          defaultValue: false,
        },
        {
          type: 'set_layer_binding',
          layerId: text.id,
          binding: { fieldKey: 'credit', targetProperty: 'content' },
        },
      ],
    });
    await tool('ograf_apply_operations', {
      expectedRevision: fields.revision,
      operations: [
        {
          type: 'set_data_connection',
          connection: {
            url,
            target: 'editor-preview',
            refreshMs: 1000,
            mappings: [
              { fieldId: fields.results.find(({ index }) => index === 0).id, sourcePath: 'credit' },
            ],
          },
        },
      ],
    });
    const preview = () =>
      evaluate(() => {
        const panel = document.querySelector('.preview-export-panel');
        const credit = panel.querySelector('.preview-data-form [aria-label="Credit"]')?.value;
        const graphic = panel.querySelector('.preview-render-host:not([hidden]) > *');
        const calls = (method) =>
          [...panel.querySelectorAll('.preview-log-method')].filter(
            (item) => item.textContent === method,
          ).length;
        return {
          credit,
          rendered: !!credit && graphic?.shadowRoot?.textContent.includes(credit),
          tour: panel.querySelector('.preview-data-form [aria-label="Tour"]')?.checked,
          plays: calls('playAction'),
          updates: calls('updateAction'),
        };
      });
    const received = (credit) =>
      waitFor(`local preview to render ${credit}`, async () => {
        const state = await preview();
        return state.credit === credit && state.rendered && state.plays === 1 && state;
      });
    assert.equal((await readToggle()).checked, false);
    await waitFor('the initial sample', async () => (await preview()).credit === 'Sample');
    await respond('Probe A');
    await waitFor(
      'connected credit before Take In',
      async () => (await preview()).credit === 'Probe A',
    );
    // MCP may have activated Properties while setting up the test data.
    await click('[role="tab"][data-dock-pane="export"]');
    await click(panelButton, 'Take In ▶');
    const initial = await received('Probe A');
    await click('.preview-export-panel .preview-data-form [aria-label="Tour"]');
    const baseline = await waitFor('the manual operator update', async () => {
      const state = await preview();
      return state.tour && state.updates > initial.updates && state;
    });
    for (const credit of ['Probe B', 'Probe B', 'Probe C', 'Probe D']) {
      await respond(credit);
      assert.equal((await received(credit)).tour, true, 'A poll replaced the operator input');
    }
    await waitFor(
      'three changed snapshots in the call log',
      async () => (await preview()).updates >= baseline.updates + 3,
    );
    assert.equal(
      (await preview()).updates,
      baseline.updates + 3,
      'Unchanged poll produced another update',
    );
    assert.equal((await readToggle()).checked, false);
    console.log('Local Live followed three changed polls and preserved an operator edit.');
  } finally {
    await send('Fetch.disable');
    await client.close();
  }
}

const executable = process.argv[2];
if (!executable) throw new Error('Usage: node scripts/smokeStandalonePreview.mjs <executable>');
const workspace = await mkdtemp(join(tmpdir(), 'ograf-preview-smoke-'));
let server;
let chrome;
try {
  const [port, playoutPort] = await unusedPorts();
  const origin = `http://127.0.0.1:${port}`;
  server = spawn(
    resolve(executable),
    [
      '--port',
      String(port),
      '--playout-port',
      String(playoutPort),
      '--playout-host',
      '127.0.0.1',
      '--workspace',
      workspace,
      '--no-open',
    ],
    {
      // Start outside the checkout and preserve startup errors in the test log.
      cwd: workspace,
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
      // Apply writes per-user preferences. Never touch the developer's own Studio profile.
      env: { ...process.env, HOME: workspace, XDG_CONFIG_HOME: workspace, LOCALAPPDATA: workspace },
    },
  );
  let spawnError;
  server.on('error', (error) => (spawnError = error));
  await waitFor('the packaged Studio server', async () => {
    if (spawnError) throw spawnError;
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(
        `Studio exited before /health was ready (${server.signalCode ?? server.exitCode})`,
      );
    }
    return (await readEndpoint(`${origin}/health`))?.ok;
  });
  chrome = await Chrome.launch(viewport);
  await checkPreview(chrome, origin);
} finally {
  try {
    await chrome?.close();
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await Promise.race([exited, delay(3000, undefined, { ref: false })]);
    }
    await rm(workspace, { recursive: true, force: true, maxRetries: 5 });
  }
}
