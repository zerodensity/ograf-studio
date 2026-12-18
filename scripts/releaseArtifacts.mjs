import { deepStrictEqual } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import studio from '../package.json' with { type: 'json' };
import plugin from '../apps/stream-deck/plugin/manifest.json' with { type: 'json' };
import { selectedStandaloneTargets } from './standaloneTargets.mjs';

const installer = `${plugin.UUID}.streamDeckPlugin`;
const manifestName = 'RELEASE-MANIFEST.json';
const sumsName = 'SHA256SUMS.txt';

function artifact(dir, file) {
  const data = readFileSync(join(dir, file));
  if (!data.length) throw new Error(`Empty release file: ${file}`);
  return { file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}

// Always derive the required set from source, independently of the generated manifest.
function requiredArtifacts(dir, pluginSha256) {
  const deck = artifact(dir, installer);
  if (deck.sha256 !== pluginSha256)
    throw new Error('Stream Deck installer differs from the package tested on Windows');
  return [
    ...selectedStandaloneTargets().map(({ file }) => artifact(dir, file)),
    artifact(dir, 'ograf-authoring.zip'),
    deck,
  ];
}

function checksums(files) {
  return files.map(({ file, sha256 }) => `${sha256}  ${file}\n`).join('');
}

export function createReleaseMetadata(
  dir,
  { tag, sourceCommit, sourceTree, pluginNode, pluginSha256, repository, workflow },
) {
  if (tag !== 'v' + studio.version) throw new Error('Tag and package version differ');
  if (readFileSync(join(dir, 'SOURCE-COMMIT.txt'), 'utf8').trim() !== sourceCommit)
    throw new Error('Build source mismatch');
  if (pluginNode?.split('.')[0] !== plugin.Nodejs.Version)
    throw new Error('Stream Deck package tested with the wrong Node version');

  const manifest = {
    tag,
    packageVersion: studio.version,
    repository,
    sourceCommit,
    builtAt: new Date().toISOString(),
    build: {
      runner: 'windows-latest',
      node: '22',
      bun: '1.3.11',
      dependencies: 'npm ci from committed lockfile',
    },
    validation: {
      repositoryGate: process.env.GITHUB_EVENT_NAME !== 'pull_request',
      dependencyAudit: true,
      binaryFormatAndArchitecture: true,
      windowsStartupHttpMcpAndAssets: true,
      windowsPackagedPreview: true,
      linuxX64StartupAndHttp: true,
      linuxX64PackagedPreview: true,
      nativeArm64: true,
      linuxArm64StartupAndHttp: true,
      nativeMacOS: true,
      macOSIntelPackagedPreview: true,
      macOSArm64PackagedPreview: true,
    },
    signing: { windowsSigned: false, macOSSigned: false, macOSAdHoc: true, macOSNotarized: false },
    workflow,
    artifacts: requiredArtifacts(dir, pluginSha256),
    streamDeckPlugin: {
      file: installer,
      version: plugin.Version,
      platform: plugin.OS[0].Platform,
      minimumStreamDeckVersion: plugin.Software.MinimumVersion,
      node: pluginNode,
      sourceCommit,
      sourceTree,
      packageTestPassed: true,
    },
  };
  writeFileSync(join(dir, manifestName), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(
    join(dir, sumsName),
    checksums([...manifest.artifacts, artifact(dir, manifestName)]),
  );
}

export function verifyReleaseFiles(dir, pluginSha256, assets) {
  const files = requiredArtifacts(dir, pluginSha256);
  const manifest = JSON.parse(readFileSync(join(dir, manifestName), 'utf8'));
  deepStrictEqual(manifest.artifacts, files, 'Release manifest does not match required artifacts');
  if (
    manifest.streamDeckPlugin?.file !== installer ||
    manifest.streamDeckPlugin.version !== plugin.Version ||
    manifest.streamDeckPlugin.packageTestPassed !== true
  )
    throw new Error('Missing or incorrect Stream Deck plugin metadata');
  files.push(artifact(dir, manifestName));
  if (readFileSync(join(dir, sumsName), 'utf8') !== checksums(files))
    throw new Error('Release checksums are incomplete or incorrect');
  if (assets === undefined) return;
  files.push(artifact(dir, sumsName));
  if (!Array.isArray(assets) || assets.length !== files.length)
    throw new Error('Unexpected release assets');
  for (const { file, bytes, sha256 } of files) {
    const asset = assets.find((a) => a.name === file);
    if (
      !asset ||
      asset.state !== 'uploaded' ||
      asset.size !== bytes ||
      asset.digest !== 'sha256:' + sha256
    )
      throw new Error(`Upload verification failed: ${file}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const git = (ref) => execFileSync('git', ['rev-parse', ref], { encoding: 'utf8' }).trim();
  const dir = 'release';
  switch (process.argv[2]) {
    case 'create': {
      const repository = `https://github.com/${env.GITHUB_REPOSITORY}`;
      createReleaseMetadata(dir, {
        tag: env.GITHUB_EVENT_NAME === 'pull_request' ? 'v' + studio.version : env.RELEASE_TAG,
        sourceCommit: git('HEAD'),
        sourceTree: git('HEAD^{tree}'),
        pluginNode: env.PLUGIN_NODE,
        pluginSha256: env.PLUGIN_SHA256,
        repository,
        workflow: `${repository}/actions/runs/${env.GITHUB_RUN_ID}`,
      });
      break;
    }
    case 'verify':
      verifyReleaseFiles(dir, env.PLUGIN_SHA256);
      break;
    case 'verify-upload': {
      const { assets } = JSON.parse(readFileSync(join(dir, 'uploaded-assets.json'), 'utf8'));
      if (!Array.isArray(assets)) throw new Error('Missing GitHub asset list');
      verifyReleaseFiles(dir, env.PLUGIN_SHA256, assets);
      break;
    }
    default:
      throw new Error('Expected create, verify or verify-upload');
  }
}
