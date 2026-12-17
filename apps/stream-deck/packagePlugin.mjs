import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { writeProfiles } from './packageProfiles.mjs';
import manifest from './plugin/manifest.json' with { type: 'json' };

const fromHere = (path) => fileURLToPath(new URL(path, import.meta.url));
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('@elgato/cli/package.json')), 'bin', 'streamdeck.mjs');
const workspaceModules = dirname(dirname(dirname(cli)));
const output = fromHere('../../release/stream-deck/');
const staging = await mkdtemp(join(tmpdir(), 'ograf-stream-deck-'));

try {
  const plugin = join(staging, 'com.zerodensity.ograf-studio.sdPlugin');
  await cp(fromHere('./plugin/'), plugin, { recursive: true });
  await writeProfiles(plugin, manifest);
  await copyFile(
    fromHere('../editor/public/apple-touch-icon.png'),
    join(plugin, 'icons', 'plugin.png'),
  );
  await copyFile(
    fromHere('../editor/public/project-icon-512.png'),
    join(plugin, 'icons', 'plugin@2x.png'),
  );
  await writeFile(join(plugin, 'package.json'), '{"type":"module"}\n');
  await copyFile(fromHere('../../LICENSE'), join(plugin, 'LICENSE'));
  await mkdir(join(plugin, 'licenses'));
  for (const name of ['@elgato/streamdeck', '@elgato/utils', '@streamdeck/core', 'ws']) {
    await copyFile(
      join(workspaceModules, '..', name, 'LICENSE'),
      join(plugin, 'licenses', `${name.replace(/[/@]/g, '_')}.txt`),
    );
  }
  await build({
    entryPoints: [fromHere('./src/plugin.mjs')],
    outfile: join(plugin, 'plugin.js'),
    bundle: true,
    platform: 'node',
    target: `node${manifest.Nodejs.Version}`,
    format: 'esm',
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
    external: ['bufferutil', 'utf-8-validate'],
  });
  await mkdir(output, { recursive: true });
  execFileSync(
    process.execPath,
    [cli, 'pack', '--no-update-check', '--force', '-o', output, plugin],
    {
      stdio: 'inherit',
    },
  );
} finally {
  await rm(staging, { recursive: true, force: true });
}
