import {
  McpServer,
  type CallToolRequest,
  type CallToolResult,
  type ListToolsResult,
} from '@modelcontextprotocol/server';
import type { SkillsExtension } from '@modelcontextprotocol/server/ext/skills';
import * as z from 'zod/v4';
import {
  createOGrafToolRecords,
  listedToolRecords,
  OGRAF_CLIENT_SETUP,
  type AgentToolRecord,
} from '@ograf-editor/agent-tools';
import type { AgentToolUsage } from './agentToolUsage';
import type { EditorBridge } from './editorBridge';
import type { AuthoringWorkspace } from './workspace';

/** Thin MCP transport renderer over the shared, provider-neutral agent-tool records. */
export function createOGrafMcpServer(
  workspace: AuthoringWorkspace,
  bridge: EditorBridge,
  {
    usage,
    authoringSkills,
    ...options
  }: {
    bundledAuthoringSkill?: boolean;
    authoringSkills?: SkillsExtension;
    usage?: AgentToolUsage;
  } = {},
): McpServer {
  const server = new McpServer({ name: OGRAF_CLIENT_SETUP.mcpServerName, version: '0.40.1' });
  const records = createOGrafToolRecords(workspace, bridge, options);
  wrapToolRequests(server, listedToolRecords(records), usage);
  for (const tool of records) {
    server.registerTool(
      tool.name,
      { ...tool.config, inputSchema: z.object(tool.config.inputSchema) },
      (args) => tool.handler(args) as CallToolResult | Promise<CallToolResult>,
    );
  }
  authoringSkills?.attach(server);
  return server;
}

type ToolHandler<Request, Result> = (
  request: Request,
  context: unknown,
) => Result | Promise<Result>;

/** The SDK installs these two handlers when the first tool is registered. */
function wrapToolRequests(
  server: McpServer,
  listed: readonly AgentToolRecord[],
  usage: AgentToolUsage | undefined,
): void {
  const protocol = server.server;
  const install = protocol.setRequestHandler.bind(protocol) as (
    method: string,
    ...registration: unknown[]
  ) => void;
  protocol.setRequestHandler = ((method: string, ...registration: unknown[]) => {
    if (registration.length === 1 && method === 'tools/list') {
      const list = registration[0] as ToolHandler<unknown, ListToolsResult>;
      return install(method, async (request: unknown, context: unknown) =>
        listOnly(listed, await list(request, context)),
      );
    }
    if (registration.length === 1 && method === 'tools/call' && usage) {
      const call = registration[0] as ToolHandler<CallToolRequest, CallToolResult>;
      return install(method, (request: CallToolRequest, context: unknown) =>
        counted(usage, request, () => call(request, context)),
      );
    }
    // Skills registers custom methods with the three-argument overload.
    return install(method, ...registration);
  }) as typeof protocol.setRequestHandler;
}

/**
 * Every record is registered with all it accepts, so an earlier tool or operation name still
 * answers a caller. The SDK lists whatever is registered; this narrows what it reports to the
 * given records and to the schema each one chooses to show.
 */
function listOnly(listed: readonly AgentToolRecord[], result: ListToolsResult): ListToolsResult {
  const byName = new Map(listed.map((record) => [record.name, record]));
  return {
    ...result,
    tools: result.tools.flatMap((tool) => {
      const record = byName.get(tool.name);
      if (!record) return [];
      const inputSchema = record.listSchema?.(tool.inputSchema) ?? tool.inputSchema;
      return [{ ...tool, inputSchema: inputSchema as typeof tool.inputSchema }];
    }),
  };
}

/** Counts the call, and a refusal when the SDK or the tool turns it down. */
async function counted(
  usage: AgentToolUsage,
  request: CallToolRequest,
  call: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  const { name, arguments: args } = request.params;
  usage.called('mcp', name, args);
  try {
    const result = await call();
    if (result.isError)
      usage.refused(
        'mcp',
        name,
        result.content.map((item) => (item.type === 'text' ? item.text : '')).join(' '),
      );
    return result;
  } catch (error) {
    usage.refused('mcp', name, error instanceof Error ? error.message : String(error));
    throw error;
  }
}
