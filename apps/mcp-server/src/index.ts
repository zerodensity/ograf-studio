import { createServer } from 'node:http';
import { localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { SkillsExtension } from '@modelcontextprotocol/server/ext/skills';
import express, { type Request, type Response } from 'express';
import { agentToolUsageFromEnvironment } from './agentToolUsage';
import { EditorBridge } from './editorBridge';
import { createOGrafMcpServer } from './mcpServer';
import { AuthoringWorkspace } from './workspace';
import { createOGrafToolRecords } from '@ograf-editor/agent-tools';
import { ChatAgentController } from './agent/chatAgent';
import { installEmbeddedEditor, installStaticEditor } from './staticEditor';
import {
  installStudioNetworkPreferences,
  type StudioNetworkPreferences,
} from './studioNetworkPreferences';
import { installStudioWorkspacePreferences } from './studioWorkspacePreferences';
import { NodosPresetHost } from './nodos/nodosPresets';
import { installSharedPlayoutPublishing, type SharedPlayoutHost } from './sharedPlayout';

export interface OGrafAuthoringHostOptions {
  workspaceRoot?: string;
  editorRoot?: string;
  embeddedEditorAssets?: Readonly<Record<string, string>>;
  bundledAuthoringSkill?: boolean;
  authoringSkills?: SkillsExtension;
  sharedPlayout?: SharedPlayoutHost;
  networkPreferences?: StudioNetworkPreferences;
}

export function createOGrafAuthoringHost(options: OGrafAuthoringHostOptions = {}) {
  const app = express();
  app.use(localhostHostValidation());
  installSharedPlayoutPublishing(app, options.sharedPlayout);
  installStudioNetworkPreferences(app, options.networkPreferences);
  // Editable projects can legitimately include packaged fonts, images, Lottie JSON, and source
  // references. Keep this bounded but comfortably above the 100 kB Express default.
  app.use(express.json({ limit: '16mb' }));
  const httpServer = createServer(app);
  const workspace = new AuthoringWorkspace(options.workspaceRoot);
  const bridge = new EditorBridge(httpServer, workspace);
  const { bundledAuthoringSkill, authoringSkills } = options;
  const usage = agentToolUsageFromEnvironment();
  const chat = new ChatAgentController(
    createOGrafToolRecords(workspace, bridge, { inApp: true, bundledAuthoringSkill }),
    (event) => bridge.sendChatEvent(event),
    (sessionId, prompt) => {
      const prefix = 'editor:';
      const projectId = sessionId.startsWith(prefix) ? sessionId.slice(prefix.length) : '';
      const revision = workspace.get('editor').recordAuthoringPrompt(projectId, prompt);
      return { projectId, revision };
    },
    usage,
  );
  bridge.setChatController(chat);
  const nodosPresets = new NodosPresetHost(httpServer);
  nodosPresets.install(app);
  bridge.setNodosPresetHost(nodosPresets);
  const mcp = createMcpHandler(() =>
    createOGrafMcpServer(workspace, bridge, { bundledAuthoringSkill, authoringSkills, usage }),
  );
  const serveMcp = toNodeHandler(mcp);
  const closeMcp = () => mcp.close();
  httpServer.on('close', () => {
    nodosPresets.close();
    void closeMcp();
  });

  app.post('/mcp', localhostOriginValidation(), async (request: Request, response: Response) => {
    // Modern clients can keep a passive change-notification stream open while idle.
    if (request.body?.method !== 'subscriptions/listen') {
      const releaseExternal = chat.beginExternalRequest();
      if (!releaseExternal) {
        return response.status(423).json({
          jsonrpc: '2.0',
          error: {
            code: -32004,
            message: 'The in-app agent currently holds the exclusive authoring lock.',
          },
          id: request.body?.id ?? null,
        });
      }
      response.once('close', releaseExternal);
    }
    try {
      await serveMcp(request, response, request.body);
    } catch (error) {
      console.error('MCP request failed:', error);
      if (!response.headersSent) {
        response.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
          id: null,
        });
      }
    }
  });
  app.get('/mcp', (_request: Request, response: Response) =>
    response.status(405).json({ error: 'Method not allowed.' }),
  );
  app.delete('/mcp', (_request: Request, response: Response) =>
    response.status(405).json({ error: 'Method not allowed.' }),
  );
  app.get('/health', (_request: Request, response: Response) =>
    response.json({
      ok: true,
      editorConnected: bridge.connected,
      editor: bridge.health,
      workspaceRoot: workspace.root,
    }),
  );
  app.get('/captures/:token', (request: Request, response: Response) => {
    const token = request.params.token;
    const asset = bridge.getCaptureAsset(typeof token === 'string' ? token : '');
    if (!asset) return response.status(404).json({ error: 'Capture not found or expired.' });
    response.setHeader('Content-Type', asset.mimeType);
    response.setHeader('Content-Length', asset.data.length);
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    return response.send(asset.data);
  });
  if (options.embeddedEditorAssets || options.editorRoot) installStudioWorkspacePreferences(app);
  if (options.embeddedEditorAssets) installEmbeddedEditor(app, options.embeddedEditorAssets);
  else if (options.editorRoot) installStaticEditor(app, options.editorRoot);
  return { app, httpServer, workspace, bridge, chat, closeMcp };
}
