import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, it } from 'vitest';
import { loadAuthoringSkills } from './authoringSkills';
import { createOGrafAuthoringHost } from './index';

interface SkillManifestEntry {
  uri: string;
  frontmatter: { name: string; description: string };
  resources: Array<{ uri: string; digest: string; size: number }>;
}

const skillUri = 'skill://ograf-authoring/SKILL.md';
const referenceUri = 'skill://ograf-authoring/references/setup.md';
const skillsExtension = 'io.modelcontextprotocol/skills';
const protocolVersion = '2026-07-28';
const clientInfo = { name: 'ograf-skills-test', version: '1.0.0' };

async function request<Result>(
  endpoint: URL,
  method: string,
  params: Record<string, unknown> = {},
) {
  const headers = new Headers({
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': protocolVersion,
    'Mcp-Method': method,
  });
  if (method === 'resources/read') headers.set('Mcp-Name', String(params.uri));
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': protocolVersion,
          'io.modelcontextprotocol/clientInfo': clientInfo,
          'io.modelcontextprotocol/clientCapabilities': { extensions: { [skillsExtension]: {} } },
        },
      },
    }),
    signal: AbortSignal.timeout(4000),
  });
  const body = await response.text();
  const event = body.split('\n').find((line) => line.startsWith('data: '));
  return JSON.parse(event?.slice('data: '.length) ?? body) as {
    result: Result;
    error?: { code: number; message: string };
  };
}

it('discovers and reads the bundled skill while continuing to serve older MCP clients', async () => {
  const authoringSkills = await loadAuthoringSkills();
  const { httpServer } = createOGrafAuthoringHost({ authoringSkills });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const endpoint = new URL(`http://127.0.0.1:${port}/mcp`);
  const legacy = new Client(clientInfo);
  try {
    const foreignOrigin = await fetch(endpoint, {
      method: 'POST',
      headers: { Origin: 'https://example.invalid' },
    });
    expect(foreignOrigin.status).toBe(403);

    const discovery = await request<{
      supportedVersions: string[];
      capabilities: object;
    }>(endpoint, 'server/discover');
    expect(discovery.error).toBeUndefined();
    expect(discovery.result.supportedVersions).toContain(protocolVersion);
    expect(discovery.result.capabilities).toMatchObject({
      resources: {},
      extensions: { [skillsExtension]: {} },
    });

    const list = await request<{ skills: SkillManifestEntry[] }>(endpoint, 'skills/list');
    expect(list.error).toBeUndefined();
    expect(list.result.skills).toHaveLength(1);
    const skill = list.result.skills[0];
    expect(skill?.uri).toBe(skillUri);
    expect(skill?.frontmatter.name).toBe('ograf-authoring');
    const entry = await request<{ skill: SkillManifestEntry }>(endpoint, 'skills/get', {
      uri: skillUri,
    });
    expect(entry.error).toBeUndefined();
    expect(entry.result.skill).toEqual(skill);

    for (const [uri, heading] of [
      [skillUri, '# OGraf Authoring'],
      [referenceUri, '# Local editor and MCP setup'],
    ]) {
      const read = await request<{ contents: Array<{ uri: string; text: string }> }>(
        endpoint,
        'resources/read',
        { uri },
      );
      expect(read.error).toBeUndefined();
      expect(read.result.contents).toHaveLength(1);
      const file = read.result.contents[0]!;
      expect(file.uri).toBe(uri);
      expect(file.text).toContain(heading);
      expect(skill?.resources.find((resource) => resource.uri === uri)).toEqual({
        uri,
        digest: `sha256:${createHash('sha256').update(file.text).digest('hex')}`,
        size: Buffer.byteLength(file.text),
      });
    }

    const missing = await request(endpoint, 'resources/read', {
      uri: 'skill://ograf-authoring/unknown.md',
    });
    expect(missing.error?.code).toBe(-32602);

    await legacy.connect(new StreamableHTTPClientTransport(endpoint));
    const tools = await legacy.listTools();
    expect(tools.tools.map((tool) => tool.name)).toContain('ograf_get_capabilities');
    const capabilities = await legacy.callTool({
      name: 'ograf_get_capabilities',
      arguments: { sections: ['editor'] },
    });
    expect(capabilities.isError).not.toBe(true);
  } finally {
    await legacy.close();
    await new Promise<void>((resolve, reject) =>
      httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
