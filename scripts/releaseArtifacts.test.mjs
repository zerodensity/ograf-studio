import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import plugin from '../apps/stream-deck/plugin/manifest.json' with { type: 'json' };
import studio from '../package.json' with { type: 'json' };
import { createReleaseMetadata, verifyReleaseFiles } from './releaseArtifacts.mjs';
import { selectedStandaloneTargets } from './standaloneTargets.mjs';

// Exercise the full release even when the local build selects a single platform.
delete process.env.OGRAF_STANDALONE_PLATFORMS;
const installer = `${plugin.UUID}.streamDeckPlugin`;
const manifest = 'RELEASE-MANIFEST.json';
const sums = 'SHA256SUMS.txt';
const files = [
  ...selectedStandaloneTargets().map(({ file }) => file),
  'ograf-authoring.zip',
  installer,
];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ograf-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, data) => writeFileSync(join(dir, name), data);
  const read = (name) => readFileSync(join(dir, name));
  for (const file of files) write(file, `fixture for ${file}`);
  const options = {
    tag: `v${studio.version}`,
    sourceCommit: 'a'.repeat(40),
    sourceTree: 'b'.repeat(40),
    pluginNode: '24.22.1',
    pluginSha256: sha256(read(installer)),
    repository: 'https://github.com/zerodensity/ograf-studio',
    workflow: 'https://github.com/zerodensity/ograf-studio/actions/runs/123',
  };
  write('SOURCE-COMMIT.txt', options.sourceCommit + '\r\n');
  return { dir, read, write, options };
}

function uploadedFiles(read) {
  return [...files, manifest, sums].map((name) => ({
    name,
    state: 'uploaded',
    size: read(name).length,
    digest: 'sha256:' + sha256(read(name)),
  }));
}

test('publishes the tested installer with Studio, skill, manifest and checksums', (t) => {
  const { dir, read, options } = fixture(t);
  createReleaseMetadata(dir, options);
  const data = JSON.parse(read(manifest));
  assert.deepEqual(data.streamDeckPlugin, {
    file: installer,
    version: plugin.Version,
    platform: plugin.OS[0].Platform,
    minimumStreamDeckVersion: plugin.Software.MinimumVersion,
    node: options.pluginNode,
    sourceCommit: options.sourceCommit,
    sourceTree: options.sourceTree,
    packageTestPassed: true,
  });
  assert.equal(data.artifacts.length, 7);
  for (const file of files) {
    const bytes = read(file);
    assert.deepEqual(
      data.artifacts.find((entry) => entry.file === file),
      {
        file,
        bytes: bytes.length,
        sha256: sha256(bytes),
      },
    );
  }
  const lines = read(sums).toString().trimEnd().split('\n');
  assert.deepEqual(
    lines.sort(),
    [...files, manifest].map((file) => `${sha256(read(file))}  ${file}`).sort(),
  );
  verifyReleaseFiles(dir, options.pluginSha256);
  const assets = uploadedFiles(read);
  assert.equal(assets.length, 9);
  verifyReleaseFiles(dir, options.pluginSha256, assets.reverse());
});

test('rejects a different source revision, release tag or Stream Deck runtime', (t) => {
  const { dir, options } = fixture(t);
  assert.throws(
    () => createReleaseMetadata(dir, { ...options, sourceCommit: 'c'.repeat(40) }),
    /source mismatch/i,
  );
  assert.throws(() => createReleaseMetadata(dir, { ...options, tag: 'v0.0.0-invalid' }), /tag/i);
  assert.throws(
    () => createReleaseMetadata(dir, { ...options, pluginNode: '0.0.0' }),
    /Node version/,
  );
});

test('missing or substituted installers cannot generate release metadata', (t) => {
  const { dir, read, write, options } = fixture(t);
  const size = read(installer).length;
  rmSync(join(dir, installer));
  assert.throws(() => createReleaseMetadata(dir, options), { code: 'ENOENT' });
  write(installer, Buffer.alloc(size));
  assert.throws(() => createReleaseMetadata(dir, options), /Stream Deck installer differs/);
});

test('rejects a manifest missing the installer even after rehashing the manifest', (t) => {
  const { dir, read, write, options } = fixture(t);
  createReleaseMetadata(dir, options);
  const data = JSON.parse(read(manifest));
  const oldDigest = sha256(read(manifest));
  data.artifacts = data.artifacts.filter(({ file }) => file !== installer);
  write(manifest, JSON.stringify(data, null, 2) + '\n');
  write(
    sums,
    read(sums)
      .toString()
      .replace(oldDigest, sha256(read(manifest))),
  );
  assert.throws(() => verifyReleaseFiles(dir, options.pluginSha256), /manifest/i);
});

test('rejects a checksum list missing the installer', (t) => {
  const { dir, read, write, options } = fixture(t);
  createReleaseMetadata(dir, options);
  write(sums, read(sums).toString().replace(`${options.pluginSha256}  ${installer}\n`, ''));
  assert.throws(() => verifyReleaseFiles(dir, options.pluginSha256), /checksums/i);
});

test('rejects incorrect GitHub uploads even when the asset count is correct', (t) => {
  const { dir, read, options } = fixture(t);
  createReleaseMetadata(dir, options);
  for (const wrong of [
    { name: 'unexpected.zip' },
    { state: 'starter' },
    { size: 0 },
    { digest: 'sha256:' + '0'.repeat(64) },
  ]) {
    const assets = uploadedFiles(read);
    Object.assign(
      assets.find(({ name }) => name === installer),
      wrong,
    );
    assert.throws(() => verifyReleaseFiles(dir, options.pluginSha256, assets), /streamDeckPlugin/);
  }
});
