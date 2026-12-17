import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { OGRAF_CLIENT_SETUP } from '@ograf-editor/agent-tools';
import { loadAuthoringSkills } from './authoringSkills';
import { createStudioNetworkPreferences } from './studioNetworkPreferences';
import { createOGrafAuthoringHost } from './index';
import { assertStaticEditorRoot } from './staticEditor';
import { exportBundledAuthoringSkill, formatStandaloneSetupPrompt } from './standaloneSetup';
import { formatTerminalLinks, showTerminalQr } from './terminalQr';
import {
  createSharedPlayoutHost,
  loadSharedPlayoutAssets,
  type SharedPlayoutAssetPaths,
  type SharedPlayoutHost,
} from './sharedPlayout';
import { loadSharedPlayoutOperatorKey } from './sharedPlayoutOperatorKey';
import {
  OGRAF_STUDIO_REPOSITORY_URL,
  OGRAF_STUDIO_STANDALONE_VERSION,
  parseStandaloneServerOptions,
  STANDALONE_HELP,
  ZERO_DENSITY_ASCII_ART,
} from './standaloneConfig';

function resolveEmbeddedEditorAssets(): Readonly<Record<string, string>> | undefined {
  return (
    globalThis as {
      __OGRAF_STANDALONE_ASSETS__?: Readonly<Record<string, string>>;
    }
  ).__OGRAF_STANDALONE_ASSETS__;
}

function openDefaultBrowser(url: string): void {
  const command =
    process.platform === 'win32'
      ? 'rundll32.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

async function listen(server: Server, port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function warnPlayoutUnavailable(error: unknown): void {
  console.warn(
    `Live preview unavailable: ${error instanceof Error ? error.message : String(error)}`,
  );
}

async function main(): Promise<void> {
  const options = parseStandaloneServerOptions(process.argv.slice(2));
  if (options.help) {
    console.log(STANDALONE_HELP);
    return;
  }

  const embeddedSkillAsset = (globalThis as { __OGRAF_STANDALONE_SKILL__?: string })
    .__OGRAF_STANDALONE_SKILL__;
  if (options.printSetupPrompt || options.exportSkillPath) {
    if (!embeddedSkillAsset)
      throw new Error(
        'This command requires the packaged OGraf Studio executable. A source checkout has the archive at skills/ograf-authoring/ograf-authoring.zip.',
      );
    if (options.printSetupPrompt) {
      console.log(formatStandaloneSetupPrompt(process.execPath, options.port));
    } else if (options.exportSkillPath) {
      await exportBundledAuthoringSkill(embeddedSkillAsset, options.exportSkillPath);
      console.log(`Exported the authoring skill to ${options.exportSkillPath}`);
    }
    return;
  }

  const embeddedEditorAssets = resolveEmbeddedEditorAssets();
  const editorRoot = fileURLToPath(new URL('../../editor/dist/', import.meta.url));
  if (!embeddedEditorAssets) await assertStaticEditorRoot(editorRoot);
  await mkdir(options.workspaceRoot, { recursive: true });

  const embeddedPlayoutAssets = (
    globalThis as { __OGRAF_STANDALONE_PLAYOUT_ASSETS__?: SharedPlayoutAssetPaths }
  ).__OGRAF_STANDALONE_PLAYOUT_ASSETS__;
  let sharedPlayout: SharedPlayoutHost | undefined;
  if (options.playout) {
    try {
      const operatorKey = await loadSharedPlayoutOperatorKey().catch((error: unknown) => {
        console.warn(
          `The operator and dock links will change at the next start: ${error instanceof Error ? error.message : String(error)}`,
        );
        return undefined;
      });
      sharedPlayout = createSharedPlayoutHost(
        options.playout.host,
        await loadSharedPlayoutAssets(embeddedPlayoutAssets),
        {},
        operatorKey,
        { requireDockPairing: options.playout.requireDockPairing },
      );
    } catch (error) {
      warnPlayoutUnavailable(error);
    }
  }
  let closing = false;
  let closeQr: ((clear?: boolean) => void) | undefined;
  const refreshTerminal = () => {
    if (closing || !sharedPlayout) return;
    closeQr?.(true);
    const current = sharedPlayout.entryLinks();
    console.log(formatTerminalLinks(current));
    closeQr = showTerminalQr(current, shutdown);
  };
  const networkPreferences =
    sharedPlayout && options.playout
      ? createStudioNetworkPreferences(
          sharedPlayout,
          options.playout,
          Boolean(options.playoutHostOverride),
          refreshTerminal,
        )
      : undefined;
  const authoringSkills = await loadAuthoringSkills(embeddedSkillAsset);
  const { httpServer, workspace, closeMcp } = createOGrafAuthoringHost({
    ...(embeddedEditorAssets ? { embeddedEditorAssets } : { editorRoot }),
    workspaceRoot: options.workspaceRoot,
    bundledAuthoringSkill: Boolean(embeddedSkillAsset),
    authoringSkills,
    sharedPlayout,
    networkPreferences,
  });
  await listen(httpServer, options.port, '127.0.0.1');
  if (networkPreferences) {
    await networkPreferences.start().catch(warnPlayoutUnavailable);
    const notice = networkPreferences.status().notice;
    if (notice) console.warn(notice);
  }

  const baseUrl = `http://127.0.0.1:${options.port}`;
  console.log(ZERO_DENSITY_ASCII_ART);
  console.log('');
  console.log(`OGraf Studio ${OGRAF_STUDIO_STANDALONE_VERSION} standalone server`);
  console.log(`Repository: ${OGRAF_STUDIO_REPOSITORY_URL}`);
  console.log('');
  console.log(`Editor:    ${baseUrl}/`);
  console.log(`MCP:       ${baseUrl}/mcp`);
  console.log(`Health:    ${baseUrl}/health`);
  const links = sharedPlayout?.httpServer.listening ? sharedPlayout.entryLinks() : undefined;
  if (links) console.log(formatTerminalLinks(links));
  console.log(`Workspace: ${workspace.root}`);
  if (embeddedSkillAsset)
    console.log(
      `AI setup:  Run this executable with ${OGRAF_CLIENT_SETUP.promptFlag} --port ${options.port}`,
    );
  console.log('Press Ctrl+C to stop.');
  if (options.openBrowser) openDefaultBrowser(`${baseUrl}/`);

  function shutdown() {
    if (closing) return;
    closing = true;
    closeQr?.();
    sharedPlayout?.disconnectClients();
    const listeners = sharedPlayout?.httpServer.listening
      ? [httpServer, sharedPlayout.httpServer]
      : [httpServer];
    void closeMcp()
      .catch(() => undefined)
      .then(() => Promise.allSettled(listeners.map(closeServer)))
      .then(() => process.exit(0));
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  if (links) closeQr = showTerminalQr(links, shutdown);
}

// Keep the packaged entry point pending through skill loading and listener startup.
await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
