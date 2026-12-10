// Exports a graphic whose Function rejects data, then drives the exported package in headless
// Chrome through the OGraf lifecycle. Run with `npm run e2e:logic-reject` after building the runtime.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { test } from 'node:test';
import { AuthoringSession } from '../packages/authoring-core/src/session';
import { buildExportArtifactsWithRuntime, getExportProfile } from '../packages/codegen/src';
import { createProject } from '../packages/scene-model/src';
// @ts-expect-error The shared Chrome helper is untyped JavaScript.
import { Chrome } from './lib/chromeCdp.mjs';

const runtimePath = new URL('../packages/ograf-runtime/dist/graphic-runtime.js', import.meta.url);
const REJECT =
  '(ctx) => ctx.event.type === "validate" && String(ctx.data.label).length > 8 ? { reject: "label too long" } : {}';
const PLAIN = '(ctx) => ({ reject: "ignored without validate" })';

async function exportGraphic(source: string, validate: boolean) {
  const session = new AuthoringSession(createProject({ supportsNonRealTime: false }), 'e2e');
  const added = session.apply({
    expectedRevision: 0,
    operations: [
      { type: 'add_data_field', key: 'label', fieldType: 'text', defaultValue: 'hello' },
      { type: 'add_layer', kind: 'text', name: 'Label', id: 'label-layer' },
    ],
  });
  const field = added.project.compositions[0]!.dataFields[0]!;
  session.apply({
    expectedRevision: 1,
    operations: [
      {
        type: 'set_layer_binding',
        layerId: 'label-layer',
        binding: { fieldId: field.id, targetProperty: 'content' },
      },
      {
        type: 'set_logic_functions',
        functions: [
          {
            type: 'javascript',
            version: 1,
            id: 'fit',
            name: 'Fit',
            enabled: true,
            ...(validate ? { validate: true } : {}),
            source,
            inputs: { label: field.id },
            outputs: {},
            actions: [],
          },
        ],
      },
    ],
  });
  const { project } = session.snapshot();
  const result = buildExportArtifactsWithRuntime(
    project,
    project.compositions[0]!,
    await readFile(runtimePath, 'utf8'),
    getExportProfile('realtime'),
  );
  assert.equal(result.valid, true, result.errors.join('\n'));
  return result;
}

async function serve(files: Map<string, { body: string; type: string }>): Promise<Server> {
  const server = createServer((request, response) => {
    const file = files.get(new URL(request.url ?? '/', 'http://localhost').pathname);
    response.writeHead(file ? 200 : 404, { 'content-type': file?.type ?? 'text/plain' });
    response.end(file?.body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function withPage(
  source: string,
  validate: boolean,
  run: (evaluate: <T>(expression: string) => Promise<T>) => Promise<void>,
) {
  const artifacts = await exportGraphic(source, validate);
  const files = new Map([
    ['/', { body: '<!doctype html><body></body>', type: 'text/html' }],
    ['/main.js', { body: artifacts.mainJs, type: 'text/javascript' }],
    ...artifacts.resources.map(
      (resource) =>
        [
          `/${resource.path}`,
          { body: resource.data, type: resource.mimeType ?? 'application/octet-stream' },
        ] as const,
    ),
  ]);
  const server = await serve(files);
  const chrome = await Chrome.launch({ width: 640, height: 360 });
  try {
    const { targetId } = await chrome.send('Target.createTarget', {
      url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
    });
    const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async <T>(expression: string): Promise<T> => {
      const response = await chrome.send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (response.exceptionDetails)
        throw new Error(response.exceptionDetails.exception?.description ?? 'evaluation failed');
      return response.result.value as T;
    };
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await evaluate<string>('location.protocol')) === 'http:') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await evaluate(`(async () => {
      const module = await import('/main.js');
      customElements.define('reject-graphic', module.default);
      const graphic = document.createElement('reject-graphic');
      document.body.append(graphic);
      window.graphic = graphic;
      window.lifecycle = (method, params) => graphic[method](params);
      window.opacity = () => getComputedStyle(graphic).opacity;
      window.shown = () => JSON.stringify(graphic.shadowRoot.textContent) + graphic.shadowRoot.innerHTML.length;
    })()`);
    await run(evaluate);
  } finally {
    await chrome.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

const load = (data: string) =>
  `lifecycle('load', { renderType: 'realtime', data: ${data}, renderCharacteristics: { resolution: { width: 1920, height: 1080 }, frameRate: 50 } })`;
const update = (data: string) =>
  `lifecycle('updateAction', { data: ${data}, skipAnimation: true })`;
const play = `lifecycle('playAction', { skipAnimation: true })`;
// The rendered content is a canvas-free DOM text node; compare the serialized shadow tree.
const picture = `window.graphic.shadowRoot.innerHTML`;

const hasChrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].some((path) => path && existsSync(path));
const ready = existsSync(runtimePath) && hasChrome;
const skip = ready ? false : 'needs the built runtime bundle and Chrome (CHROME_PATH)';

test(
  'a rejected update answers 422 and keeps the previous frame; a valid update recovers',
  { skip },
  async () => {
    await withPage(REJECT, true, async (evaluate) => {
      assert.deepEqual(await evaluate(load(`{ label: 'first' }`)), { statusCode: 200 });
      const before = await evaluate<string>(picture);
      assert.match(before, /first/);
      assert.deepEqual(await evaluate(update(`{ label: 'far too long' }`)), {
        statusCode: 422,
        statusMessage: 'label too long',
      });
      assert.equal(await evaluate<string>(picture), before);
      assert.deepEqual(await evaluate(update(`{ label: 'second' }`)), { statusCode: 200 });
      assert.match(await evaluate<string>(picture), /second/);
      assert.equal(await evaluate<string>(`opacity()`), '1');
    });
  },
);

test(
  'a rejected load answers 422, renders transparent, refuses IN and recovers',
  { skip },
  async () => {
    await withPage(REJECT, true, async (evaluate) => {
      assert.deepEqual(await evaluate(load(`{ label: 'far too long' }`)), {
        statusCode: 422,
        statusMessage: 'label too long',
      });
      assert.equal(await evaluate<string>(`opacity()`), '0');
      const refused = await evaluate<{ statusCode: number }>(play);
      assert.equal(refused.statusCode, 422);
      assert.deepEqual(await evaluate(update(`{ label: 'fits' }`)), { statusCode: 200 });
      assert.equal(await evaluate<string>(`opacity()`), '1');
      const taken = await evaluate<{ statusCode: number }>(play);
      assert.equal(taken.statusCode, 200);
    });
  },
);

test('a Function that does not declare validate behaves as before', { skip }, async () => {
  await withPage(PLAIN, false, async (evaluate) => {
    assert.deepEqual(await evaluate(load(`{ label: 'far too long' }`)), { statusCode: 200 });
    assert.deepEqual(await evaluate(update(`{ label: 'any other text' }`)), { statusCode: 200 });
    assert.match(await evaluate<string>(picture), /any other text/);
    assert.equal(await evaluate<string>(`opacity()`), '1');
    assert.equal((await evaluate<{ statusCode: number }>(play)).statusCode, 200);
  });
});
