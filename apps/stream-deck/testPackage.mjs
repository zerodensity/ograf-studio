import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { WebSocketServer } from 'ws';
import metadata from './package.json' with { type: 'json' };

const uuid = 'com.zerodensity.ograf-studio';
const installer = new URL(`../../release/stream-deck/${uuid}.streamDeckPlugin`, import.meta.url);

test(
  'Marketplace installer runs on Node 24 and reads the saved port from Stream Deck 7.1',
  { timeout: 15000 },
  async (t) => {
    const archive = await JSZip.loadAsync(await readFile(installer), { checkCRC32: true });
    const plugin = archive.folder(`${uuid}.sdPlugin`);
    const manifest = JSON.parse(await plugin.file('manifest.json').async('string'));
    assert.equal(manifest.UUID, uuid);
    assert.equal(manifest.Version, metadata.version + '.0');
    assert.equal(manifest.SDKVersion, 3, 'Maker Console requires SDKVersion 3 for DRM processing');
    assert.equal(manifest.Nodejs.Version, '24');
    assert.equal(manifest.Software.MinimumVersion, '7.1');
    assert.equal(process.versions.node.split('.')[0], manifest.Nodejs.Version);
    assert.deepEqual(
      manifest.Profiles.map((profile) => profile.DeviceType).sort((a, b) => a - b),
      [7, 13],
    );
    const plusKey = await checkProfile(plugin, manifest, 7, '20GBD9901');
    await checkProfile(plugin, manifest, 13, '20GBX9901');

    const cwd = await mkdtemp(join(tmpdir(), 'ograf-deck-test-'));
    t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 3 }));
    for (const name of ['manifest.json', 'plugin.js', 'package.json']) {
      await writeFile(join(cwd, name), await plugin.file(name).async('nodebuffer'));
    }
    assert.equal(manifest.CodePath, 'plugin.js');

    await checkSavedPort(cwd, manifest.CodePath, plusKey, t.signal);
    // Maker Console protects the manifest after upload. Exercise the SDK's non-JSON
    // path in this disposable copy without changing the installer.
    await writeFile(join(cwd, 'manifest.json'), 'protected manifest');
    await checkSavedPort(cwd, manifest.CodePath, plusKey, t.signal);
  },
);

async function checkProfile(plugin, manifest, type, model) {
  const profile = manifest.Profiles.find((entry) => entry.DeviceType === type);
  assert.equal(profile.AutoInstall, true);
  assert.equal(profile.DontAutoSwitchWhenInstalled, true);
  assert.equal(profile.Readonly, false);
  const file = plugin.file(profile.Name + '.streamDeckProfile');
  assert.ok(file, 'Missing profile ' + profile.Name);
  const archive = await JSZip.loadAsync(await file.async('nodebuffer'), { checkCRC32: true });
  const read = async (path) => JSON.parse(await archive.file(path).async('string'));
  const info = await read('package.json');
  assert.equal(info.DeviceModel, model);
  assert.equal(info.OSType, 'Windows');
  assert.deepEqual(info.RequiredPlugins, [uuid]);
  const roots = archive.file(/^Profiles\/[^/]+\.sdProfile\/manifest\.json$/);
  assert.equal(roots.length, 1);
  const { Device, Pages, Version } = await read(roots[0].name);
  assert.equal(Version, '3.0');
  assert.equal(Device.Model, model);
  assert.equal(Pages.Pages.length, 2);
  const base = roots[0].name.slice(0, -'manifest.json'.length);
  const ids = new Set();
  async function checkPage(id, expected) {
    const page = await read(base + 'Profiles/' + id.toUpperCase() + '/manifest.json');
    const keys = page.Controllers.find((c) => c.Type === 'Keypad').Actions ?? {};
    assert.deepEqual(Object.keys(keys).sort(), Object.keys(expected).sort());
    for (const [position, kind] of Object.entries(expected)) {
      const key = keys[position];
      assert.equal(key.UUID, uuid + '.' + kind);
      assert.ok(manifest.Actions.some((action) => action.UUID === key.UUID));
      assert.equal(key.Plugin.UUID, uuid);
      assert.equal(key.Plugin.Version, manifest.Version);
      assert.ok(key.ActionID && !ids.has(key.ActionID));
      ids.add(key.ActionID);
      assert.deepEqual(key.Settings, {});
      assert.deepEqual(key.States, [{}]);
    }
    return keys;
  }
  await checkPage(Pages.Default, {});
  const browser = await checkPage(Pages.Pages[0], {
    '0,0': 'browse-choice',
    '1,0': 'browse-choice',
    '2,0': 'browse-choice',
    '3,0': 'browse-choice',
    '0,1': 'browse-page',
    '1,1': 'browse-back',
    '2,1': 'take-template',
    '3,1': 'take-lane-out',
  });
  await checkPage(Pages.Pages[1], { '0,0': 'previous', '1,0': 'next', '2,0': 'out' });
  return browser['0,0'];
}

async function checkSavedPort(cwd, codePath, key, signal) {
  // Share an ephemeral loopback port between the Stream Deck socket and a stub Studio.
  const server = createServer();
  const deck = new WebSocketServer({ server });
  const device = {
    id: 'test-device',
    name: 'Stream Deck +',
    type: 7,
    size: { columns: 4, rows: 2 },
  };
  let registration;
  let settingsRequestId;
  deck.on('connection', (socket) =>
    socket.on('message', (bytes) => {
      const message = JSON.parse(bytes.toString());
      if (message.event === 'registerPlugin') {
        registration = message.uuid;
        socket.send(
          JSON.stringify({
            event: 'willAppear',
            context: key.ActionID,
            action: key.UUID,
            device: device.id,
            payload: {
              controller: 'Keypad',
              coordinates: { column: 0, row: 0 },
              isInMultiAction: false,
              settings: key.Settings,
            },
          }),
        );
      } else if (message.event === 'getGlobalSettings') {
        settingsRequestId = message.id;
        socket.send(
          JSON.stringify({
            event: 'didReceiveGlobalSettings',
            id: message.id,
            payload: { settings: { browserPorts: { [device.id]: server.address().port } } },
          }),
        );
      }
    }),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const request = once(server, 'request', { signal });
  const child = spawn(
    process.execPath,
    [
      codePath,
      '-port',
      String(server.address().port),
      '-pluginUUID',
      'test-plugin',
      '-registerEvent',
      'registerPlugin',
      '-info',
      JSON.stringify({
        application: {
          version: '7.1.0.0',
          language: 'en',
          platform: 'windows',
          platformVersion: '11',
        },
        devices: [device],
      }),
    ],
    { cwd, stdio: 'inherit', windowsHide: true },
  );
  const exited = once(child, 'exit');
  try {
    const [req] = await Promise.race([
      request,
      exited.then(([code]) => {
        throw new Error('Plugin exited before connecting to Studio: ' + code);
      }),
    ]);
    assert.equal(registration, 'test-plugin');
    assert.ok(settingsRequestId, 'Expected a Stream Deck settings request ID');
    assert.equal(req.url, '/api/shared-playout/events');
    assert.equal(req.headers.accept, 'text/event-stream');
  } finally {
    child.kill();
    for (const socket of deck.clients) socket.terminate();
    deck.close();
    server.close();
    server.closeAllConnections();
    await exited;
  }
}
