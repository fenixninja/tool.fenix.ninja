import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as apiA2aGet, POST as apiA2aPost } from '../../api/a2a';
import {
  DELETE as apiMcpCategoryDelete,
  GET as apiMcpCategoryGet,
  POST as apiMcpCategoryPost,
} from '../../api/mcp/[category]';
import { GET as apiMcpGet, POST as apiMcpPost } from '../../api/mcp';
import { GET as apiRestToolGet, POST as apiRestToolPost } from '../../api/tools/[category]/[slug]';
import middleware from '../../middleware';
import { handleA2aRequest, type A2aTaskRecord } from '@/oaw/a2a-server';
import type { OawGatewayDeps } from '@/oaw/gateway';
import { handleMcpRequest, MCP_PROTOCOL_VERSION } from '@/oaw/mcp-server';
import { MemoryReplayStore } from '@/oaw/replay-store';
import { siteConfig } from '@/site.config';
import { handleRestToolRequest } from '../../api/tools/[category]/[slug]';

const ORIGIN = 'https://example.test';
const OFFLINE_GATEWAY_DEPS: OawGatewayDeps = {
  botAuthMode: 'off',
  oauthMode: 'off',
  x402Mode: 'off',
};

function makeJsonRpcRequest(
  path: string,
  method: string,
  params?: unknown,
  id: string | number | null = 1,
): Request {
  const payload: Record<string, unknown> = {
    jsonrpc: '2.0',
    id,
    method,
    ...(params !== undefined ? { params } : {}),
  };
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function makeJsonRpcNotification(path: string, method: string, params?: unknown): Request {
  const payload: Record<string, unknown> = {
    jsonrpc: '2.0',
    method,
    ...(params !== undefined ? { params } : {}),
  };
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function parseCallToolPayload(rpcResponseBody: {
  result?: { content?: Array<{ type: string; text: string }>; isError?: boolean };
}): { parsed: Record<string, unknown>; isError: boolean } {
  const content = rpcResponseBody.result?.content ?? [];
  expect(content.length).toBeGreaterThan(0);
  expect(content[0]?.type).toBe('text');
  return {
    parsed: JSON.parse(content[0]!.text) as Record<string, unknown>,
    isError: rpcResponseBody.result?.isError === true,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('middleware.ts (Markdown content negotiation)', () => {
  it('rewrites GET with Accept: text/markdown on /, /code/json-formatter, and /code/json-formatter/', () => {
    const cases = [
      { path: '/', expectedRewrite: `${ORIGIN}/_md/index.md` },
      {
        path: '/code/json-formatter',
        expectedRewrite: `${ORIGIN}/_md/code/json-formatter/index.md`,
      },
      {
        path: '/code/json-formatter/',
        expectedRewrite: `${ORIGIN}/_md/code/json-formatter/index.md`,
      },
    ];

    for (const item of cases) {
      const req = new Request(`${ORIGIN}${item.path}`, {
        method: 'GET',
        headers: { Accept: 'text/markdown' },
      });
      const res = middleware(req);
      expect(res, item.path).toBeInstanceOf(Response);
      expect(res!.headers.get('x-middleware-rewrite'), item.path).toBe(item.expectedRewrite);
      expect(res!.headers.get('Vary'), item.path).toBe('Accept');
      expect(res!.headers.get('Content-Signal'), item.path).toBe(
        'search=yes, ai-input=yes, ai-train=no',
      );
    }

    const equalQualityReq = new Request(`${ORIGIN}/code/json-formatter`, {
      method: 'GET',
      headers: { Accept: 'text/html;q=0.9, text/markdown;q=0.9' },
    });
    const equalQualityRes = middleware(equalQualityReq);
    expect(equalQualityRes?.headers.get('x-middleware-rewrite')).toBe(
      `${ORIGIN}/_md/code/json-formatter/index.md`,
    );
  });

  it('rejects text/markdown;q=0, */*, and lower-priority text/markdown than text/html', () => {
    const rejectedAcceptHeaders = [
      'text/markdown;q=0',
      '*/*',
      'text/html, text/markdown;q=0.8',
      null,
    ];

    for (const accept of rejectedAcceptHeaders) {
      const headers = new Headers();
      if (accept !== null) headers.set('Accept', accept);
      const req = new Request(`${ORIGIN}/code/json-formatter`, { method: 'GET', headers });
      expect(middleware(req), String(accept)).toBeUndefined();
    }
  });

  it('skips API, MCP, A2A, static machine assets, _next assets, and POST requests', () => {
    const skipPaths = [
      '/mcp',
      '/mcp/code',
      '/a2a',
      '/api/tools/code/json-formatter',
      '/_md/index.md',
      '/.well-known/agent.json',
      '/llms.txt',
      '/tools.json',
      '/robots.txt',
      '/_next/static/app.js',
    ];

    for (const pathname of skipPaths) {
      const req = new Request(`${ORIGIN}${pathname}`, {
        method: 'GET',
        headers: { Accept: 'text/markdown' },
      });
      expect(middleware(req), pathname).toBeUndefined();
    }

    const postReq = new Request(`${ORIGIN}/code/json-formatter`, {
      method: 'POST',
      headers: { Accept: 'text/markdown' },
      body: '{}',
    });
    expect(middleware(postReq)).toBeUndefined();
  });
});

describe('MCP Server (handleMcpRequest / api/mcp.ts / api/mcp/[category].ts)', () => {
  it('initialize returns protocolVersion 2025-03-26, Mcp-Session-Id header, and siteConfig.name', async () => {
    vi.stubEnv('OAW_BOT_AUTH_MODE', 'off');
    vi.stubEnv('OAW_OAUTH_MODE', 'off');
    vi.stubEnv('OAW_X402_MODE', 'off');

    const res = await apiMcpPost(makeJsonRpcRequest('/mcp', 'initialize', {}, 1));
    expect(res.status).toBe(200);
    expect(res.headers.get('Mcp-Session-Id')).toBeTruthy();
    expect(res.headers.get('MCP-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);

    const body = (await res.json()) as {
      result: {
        protocolVersion: string;
        serverInfo: { name: string; version: string };
      };
    };
    expect(body.result.protocolVersion).toBe('2025-03-26');
    expect(body.result.serverInfo.name).toBe(siteConfig.name);

    const getRes = await apiMcpGet(new Request(`${ORIGIN}/mcp`, { method: 'GET' }));
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { name: string; protocolVersion: string };
    expect(getBody.name).toBe(siteConfig.name);
    expect(getBody.protocolVersion).toBe('2025-03-26');
  });

  it('returns 202 Accepted for JSON-RPC notifications without id', async () => {
    const res = await handleMcpRequest(
      makeJsonRpcNotification('/mcp', 'notifications/initialized', {}),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
  });

  it('tools/list on /mcp returns the 4 meta-tools and strictly rejects non-cursor params with -32602', async () => {
    const listRes = await handleMcpRequest(
      makeJsonRpcRequest('/mcp', 'tools/list', {}, 2),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listBody.result.tools.map((t) => t.name)).toEqual([
      'search_tools',
      'find_tool_for_file',
      'get_tool_schema',
      'call_tool',
    ]);

    const invalidParamsCases = [{ category: 'code' }, { tier: 'A' }, { limit: 10 }];
    for (const badParams of invalidParamsCases) {
      const badRes = await handleMcpRequest(
        makeJsonRpcRequest('/mcp', 'tools/list', badParams, 3),
        undefined,
        OFFLINE_GATEWAY_DEPS,
      );
      expect(badRes.status).toBe(200);
      const errBody = (await badRes.json()) as { error?: { code: number } };
      expect(errBody.error?.code, JSON.stringify(badParams)).toBe(-32602);
    }
  });

  it('tools/list on /mcp/code supports cursor pagination, excludes Tier C, and /mcp/unknown returns 404', async () => {
    vi.stubEnv('OAW_BOT_AUTH_MODE', 'off');
    vi.stubEnv('OAW_OAUTH_MODE', 'off');
    vi.stubEnv('OAW_X402_MODE', 'off');

    const collectedNames: string[] = [];
    let cursor: string | undefined;
    let pages = 0;

    do {
      const res = await apiMcpCategoryPost(
        makeJsonRpcRequest('/mcp/code', 'tools/list', cursor ? { cursor } : {}, 10 + pages),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        result: { tools: Array<{ name: string }>; nextCursor?: string };
      };
      expect(body.result.tools.length).toBeGreaterThan(0);
      expect(body.result.tools.length).toBeLessThanOrEqual(30);
      for (const tool of body.result.tools) {
        collectedNames.push(tool.name);
      }
      cursor = body.result.nextCursor;
      pages += 1;
    } while (cursor);

    expect(pages).toBeGreaterThan(1);
    expect(collectedNames).toContain('code_json-formatter');
    expect(collectedNames).not.toContain('code_browser-info');
    expect(collectedNames).not.toContain('code/browser-info');

    for (const handler of [apiMcpCategoryGet, apiMcpCategoryPost, apiMcpCategoryDelete]) {
      const unknownRes = await handler(
        new Request(`${ORIGIN}/mcp/unknown`, {
          method:
            handler === apiMcpCategoryGet
              ? 'GET'
              : handler === apiMcpCategoryDelete
                ? 'DELETE'
                : 'POST',
          headers: { 'Content-Type': 'application/json' },
          ...(handler === apiMcpCategoryPost
            ? { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }
            : {}),
        }),
      );
      expect(unknownRes.status).toBe(404);
    }
  });

  it('tools/call executes meta-tools, Tier A, preset, and supported Tier B, and rejects Tier C / unsupported Tier B with isError: true', async () => {
    const searchRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        { name: 'search_tools', arguments: { query: 'json formatter', category: 'code' } },
        20,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const searchBody = parseCallToolPayload(await searchRes.json());
    expect(searchBody.isError).toBe(false);
    expect(searchBody.parsed.ok).toBe(true);
    expect(
      (searchBody.parsed.tools as Array<{ toolId: string }>).some(
        (t) => t.toolId === 'code/json-formatter',
      ),
    ).toBe(true);

    const fileRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        {
          name: 'find_tool_for_file',
          arguments: { filename: 'data.csv', mimeType: 'text/csv', size: 512 },
        },
        21,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const fileBody = parseCallToolPayload(await fileRes.json());
    expect(fileBody.isError).toBe(false);
    expect(fileBody.parsed.ok).toBe(true);
    expect((fileBody.parsed.tools as Array<unknown>).length).toBeGreaterThan(0);

    const schemaRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        { name: 'get_tool_schema', arguments: { toolId: 'code/json-formatter' } },
        22,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const schemaBody = parseCallToolPayload(await schemaRes.json());
    expect(schemaBody.isError).toBe(false);
    expect(schemaBody.parsed.ok).toBe(true);
    expect(schemaBody.parsed.toolId).toBe('code/json-formatter');
    expect(schemaBody.parsed.executionTier).toBe('isomorphic');
    expect(schemaBody.parsed.schema).toBeTruthy();

    // Tier A via call_tool
    const tierARes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        {
          name: 'call_tool',
          arguments: { toolId: 'code/json-formatter', input: { text: '{"b":2,"a":1}' } },
        },
        23,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const tierABody = parseCallToolPayload(await tierARes.json());
    expect(tierABody.isError).toBe(false);
    expect(tierABody.parsed.ok).toBe(true);
    expect(tierABody.parsed.tier).toBe('A');
    expect((tierABody.parsed.result as { output: string }).output).toBe(
      '{\n  "b": 2,\n  "a": 1\n}',
    );

    // Preset via call_tool
    const encoded = Buffer.from('hello-mcp', 'utf8').toString('base64');
    const presetRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        {
          name: 'call_tool',
          arguments: { toolId: 'code/base64-decoder', input: { text: encoded } },
        },
        24,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const presetBody = parseCallToolPayload(await presetRes.json());
    expect(presetBody.isError).toBe(false);
    expect(presetBody.parsed.ok).toBe(true);
    expect((presetBody.parsed.result as { output: string }).output).toBe('hello-mcp');

    // Supported Tier B via call_tool
    const tierBRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        {
          name: 'call_tool',
          arguments: {
            toolId: 'security/password-strength-checker',
            input: { text: 'correct-horse-battery-staple-99!' },
          },
        },
        25,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const tierBBody = parseCallToolPayload(await tierBRes.json());
    expect(tierBBody.isError).toBe(false);
    expect(tierBBody.parsed.ok).toBe(true);
    expect(tierBBody.parsed.tier).toBe('B');

    // Tier C rejection
    const tierCRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        { name: 'call_tool', arguments: { toolId: 'image/image-resizer', input: {} } },
        26,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const tierCBody = parseCallToolPayload(await tierCRes.json());
    expect(tierCBody.isError).toBe(true);
    expect(tierCBody.parsed.ok).toBe(false);
    expect(tierCBody.parsed.error).toBe('browser_only_tier_c');

    // Unsupported Tier B rejection
    const unsupportedRes = await handleMcpRequest(
      makeJsonRpcRequest(
        '/mcp',
        'tools/call',
        { name: 'call_tool', arguments: { toolId: 'pdf/protect-pdf', input: {} } },
        27,
      ),
      undefined,
      OFFLINE_GATEWAY_DEPS,
    );
    const unsupportedBody = parseCallToolPayload(await unsupportedRes.json());
    expect(unsupportedBody.isError).toBe(true);
    expect(unsupportedBody.parsed.ok).toBe(false);
    expect(unsupportedBody.parsed.error).toBe('remote_adapter_unsupported');
  });
});

describe('A2A Server (handleA2aRequest / api/a2a.ts)', () => {
  it('GET and agent/authenticatedExtendedCard return Agent Card with siteConfig.name', async () => {
    vi.stubEnv('OAW_BOT_AUTH_MODE', 'off');
    vi.stubEnv('OAW_OAUTH_MODE', 'off');
    vi.stubEnv('OAW_X402_MODE', 'off');

    const getRes = await apiA2aGet(new Request(`${ORIGIN}/a2a`, { method: 'GET' }));
    expect(getRes.status).toBe(200);
    const card = (await getRes.json()) as {
      name: string;
      capabilities: { streaming: boolean };
      skills: unknown[];
    };
    expect(card.name).toBe(siteConfig.name);
    expect(card.capabilities.streaming).toBe(true);
    expect(card.skills).toHaveLength(12);

    const postRes = await apiA2aPost(
      makeJsonRpcRequest('/a2a', 'agent/authenticatedExtendedCard', {}, 30),
    );
    expect(postRes.status).toBe(200);
    const rpcBody = (await postRes.json()) as { result: { name: string } };
    expect(rpcBody.result.name).toBe(siteConfig.name);
  });

  it('tasks/send persists purged metadata, tasks/get retrieves it, and tasks/cancel handles working vs completed', async () => {
    const store = new MemoryReplayStore();
    const taskId = 'task-json-1';

    const sendRes = await handleA2aRequest(
      makeJsonRpcRequest(
        '/a2a',
        'tasks/send',
        {
          id: taskId,
          metadata: { toolId: 'code/json-formatter' },
          message: { role: 'user', parts: [{ type: 'text', text: '{"k":"v"}' }] },
        },
        31,
      ),
      { ...OFFLINE_GATEWAY_DEPS, taskStore: store, replayStore: store },
    );
    expect(sendRes.status).toBe(200);
    const sendBody = (await sendRes.json()) as {
      result: {
        id: string;
        status: { state: string };
        metadata: { payloadPurged: boolean; toolId: string };
        artifacts: Array<{ parts: Array<{ type: string; data?: Record<string, unknown> }> }>;
      };
    };
    expect(sendBody.result.id).toBe(taskId);
    expect(sendBody.result.status.state).toBe('completed');
    expect(sendBody.result.metadata.payloadPurged).toBe(true);
    expect(sendBody.result.artifacts[0]?.parts.some((p) => p.type === 'data')).toBe(true);

    const stored = await store.getJson<A2aTaskRecord>(`a2a:task:${taskId}`);
    expect(stored).not.toBeNull();
    expect(stored!.status.state).toBe('completed');
    expect(stored!.metadata.payloadPurged).toBe(true);

    const getRes = await handleA2aRequest(
      makeJsonRpcRequest('/a2a', 'tasks/get', { id: taskId }, 32),
      { ...OFFLINE_GATEWAY_DEPS, taskStore: store, replayStore: store },
    );
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { result: A2aTaskRecord };
    expect(getBody.result.id).toBe(taskId);
    expect(getBody.result.status.state).toBe('completed');
    expect(getBody.result.metadata.payloadPurged).toBe(true);

    // Refuses canceling a completed task
    const cancelCompletedRes = await handleA2aRequest(
      makeJsonRpcRequest('/a2a', 'tasks/cancel', { id: taskId }, 33),
      { ...OFFLINE_GATEWAY_DEPS, taskStore: store, replayStore: store },
    );
    expect(cancelCompletedRes.status).toBe(200);
    const cancelCompletedBody = (await cancelCompletedRes.json()) as { error?: { code: number } };
    expect(cancelCompletedBody.error?.code).toBe(-32002);

    // Cancels a working task
    const workingId = 'task-working-1';
    await store.setJson(
      `a2a:task:${workingId}`,
      {
        id: workingId,
        status: { state: 'working', timestamp: new Date().toISOString() },
        metadata: { toolId: 'code/json-formatter', payloadPurged: false },
      } satisfies A2aTaskRecord,
      300,
    );

    const cancelWorkingRes = await handleA2aRequest(
      makeJsonRpcRequest('/a2a', 'tasks/cancel', { id: workingId }, 34),
      { ...OFFLINE_GATEWAY_DEPS, taskStore: store, replayStore: store },
    );
    expect(cancelWorkingRes.status).toBe(200);
    const cancelWorkingBody = (await cancelWorkingRes.json()) as { result: A2aTaskRecord };
    expect(cancelWorkingBody.result.status.state).toBe('canceled');
    expect(cancelWorkingBody.result.metadata.payloadPurged).toBe(true);
  });

  it('tasks/sendSubscribe streams submitted, working, artifact, and final completed SSE events', async () => {
    const store = new MemoryReplayStore();
    const res = await handleA2aRequest(
      makeJsonRpcRequest(
        '/a2a',
        'tasks/sendSubscribe',
        {
          id: 'task-stream-1',
          metadata: { toolId: 'code/json-formatter' },
          message: { role: 'user', parts: [{ type: 'text', text: '{"stream":true}' }] },
        },
        35,
      ),
      { ...OFFLINE_GATEWAY_DEPS, taskStore: store, replayStore: store },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');

    const raw = await res.text();
    const events = raw
      .split('\n\n')
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith('data:'))
      .map((chunk) => JSON.parse(chunk.slice(5).trim()) as { result: Record<string, unknown> });

    expect(events.length).toBeGreaterThanOrEqual(4);
    expect((events[0]!.result.status as { state: string }).state).toBe('submitted');
    expect(events[0]!.result.final).toBe(false);
    expect((events[1]!.result.status as { state: string }).state).toBe('working');
    expect(events[1]!.result.final).toBe(false);
    expect(events.some((ev) => 'artifact' in ev.result)).toBe(true);
    const last = events[events.length - 1]!;
    expect((last.result.status as { state: string }).state).toBe('completed');
    expect(last.result.final).toBe(true);
  });

  it('rejects Tier C tool on tasks/send with JSON-RPC error', async () => {
    const store = new MemoryReplayStore();
    const res = await handleA2aRequest(
      makeJsonRpcRequest(
        '/a2a',
        'tasks/send',
        {
          id: 'task-tier-c',
          metadata: { toolId: 'image/image-resizer' },
          message: { role: 'user', parts: [{ type: 'text', text: 'resize' }] },
        },
        36,
      ),
      { ...OFFLINE_GATEWAY_DEPS, taskStore: store, replayStore: store },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      error?: { code: number; data?: { code: string; status: number } };
    };
    expect(body.error?.code).toBe(-32003);
    expect(body.error?.data?.code).toBe('browser_only_tier_c');
    expect(body.error?.data?.status).toBe(403);
  });
});

describe('REST Tool Endpoint (handleRestToolRequest / api/tools/[category]/[slug].ts)', () => {
  it('GET /api/tools/code/json-formatter returns schemaUrl ending with /schemas/tools/code/json-formatter.json', async () => {
    vi.stubEnv('OAW_BOT_AUTH_MODE', 'off');
    vi.stubEnv('OAW_OAUTH_MODE', 'off');
    vi.stubEnv('OAW_X402_MODE', 'off');

    const res = await apiRestToolGet(
      new Request(`${ORIGIN}/api/tools/code/json-formatter`, { method: 'GET' }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      id: string;
      tier: string;
      schemaUrl: string;
      remoteCallable: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.id).toBe('code/json-formatter');
    expect(body.tier).toBe('A');
    expect(body.remoteCallable).toBe(true);
    expect(body.schemaUrl.endsWith('/schemas/tools/code/json-formatter.json')).toBe(true);
  });

  it('POST executes Tier A, preset, and supported Tier B tools', async () => {
    vi.stubEnv('OAW_BOT_AUTH_MODE', 'off');
    vi.stubEnv('OAW_OAUTH_MODE', 'off');
    vi.stubEnv('OAW_X402_MODE', 'off');

    // Tier A
    const tierARes = await apiRestToolPost(
      new Request(`${ORIGIN}/api/tools/code/json-formatter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '{"z":1,"a":2}' }),
      }),
    );
    expect(tierARes.status).toBe(200);
    const tierABody = (await tierARes.json()) as {
      ok: boolean;
      tier: string;
      result: { output: string };
    };
    expect(tierABody.ok).toBe(true);
    expect(tierABody.tier).toBe('A');
    expect(tierABody.result.output).toBe('{\n  "z": 1,\n  "a": 2\n}');

    // Preset
    const presetRes = await handleRestToolRequest(
      new Request(`${ORIGIN}/api/tools/code/base64-decoder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: Buffer.from('rest-preset', 'utf8').toString('base64') }),
      }),
      OFFLINE_GATEWAY_DEPS,
    );
    expect(presetRes.status).toBe(200);
    const presetBody = (await presetRes.json()) as {
      ok: boolean;
      result: { output: string };
    };
    expect(presetBody.ok).toBe(true);
    expect(presetBody.result.output).toBe('rest-preset');

    // Supported Tier B
    const tierBRes = await handleRestToolRequest(
      new Request(`${ORIGIN}/api/tools/security/password-strength-checker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'correct-horse-battery-staple-99!' }),
      }),
      OFFLINE_GATEWAY_DEPS,
    );
    expect(tierBRes.status).toBe(200);
    const tierBBody = (await tierBRes.json()) as { ok: boolean; tier: string };
    expect(tierBBody.ok).toBe(true);
    expect(tierBBody.tier).toBe('B');
  });

  it('POST rejects Tier C with 403 browser_only_tier_c and unsupported Tier B with 501 remote_adapter_unsupported', async () => {
    const tierCRes = await handleRestToolRequest(
      new Request(`${ORIGIN}/api/tools/image/image-resizer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      OFFLINE_GATEWAY_DEPS,
    );
    expect(tierCRes.status).toBe(403);
    const tierCBody = (await tierCRes.json()) as { ok: boolean; error: string };
    expect(tierCBody.ok).toBe(false);
    expect(tierCBody.error).toBe('browser_only_tier_c');

    const unsupportedRes = await handleRestToolRequest(
      new Request(`${ORIGIN}/api/tools/pdf/protect-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      OFFLINE_GATEWAY_DEPS,
    );
    expect(unsupportedRes.status).toBe(501);
    const unsupportedBody = (await unsupportedRes.json()) as { ok: boolean; error: string };
    expect(unsupportedBody.ok).toBe(false);
    expect(unsupportedBody.error).toBe('remote_adapter_unsupported');
  });

  it('handles malformed percent-encoding cleanly without throwing URIError', async () => {
    vi.stubEnv('OAW_BOT_AUTH_MODE', 'off');
    vi.stubEnv('OAW_OAUTH_MODE', 'off');
    vi.stubEnv('OAW_X402_MODE', 'off');

    const mcpBadRes = await apiMcpCategoryGet(new Request(`${ORIGIN}/mcp/%ZZ`, { method: 'GET' }));
    expect(mcpBadRes.status).toBe(404);

    const restBadRes = await apiRestToolGet(
      new Request(`${ORIGIN}/api/tools/code/%ZZ`, { method: 'GET' }),
    );
    expect(restBadRes.status).toBe(404);
  });
});
