import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { CATEGORY_IDS, type CategoryId } from '@/content/categories';
import { allToolFields } from '@/generated/all-fields';
import { isToolError } from '@/lib/errors';
import {
  FILE_INDEX_VERSION,
  parseFileIndex,
  rankTextTools,
  rankTools,
  toIndexRow,
  type FileIndexRow,
  type RankTool,
} from '@/lib/file-rank';
import { kindOfFile } from '@/lib/file-routes';
import { classifyText } from '@/lib/paste-classify';
import { toolId as getToolId, toolPath, type ResolvedTool } from '@/lib/tool';
import { toolToInvocationSchema } from '@/lib/tool-schema';
import { dispatchTool, RemoteTierError, type RemoteToolInput } from '@/oaw/dispatchers';
import {
  authFailureResponse,
  decodeJsonBody,
  readRawRequestBody,
  resolveGatewayContext,
  runBotAuthGuard,
  runOAuthGuard,
  runX402Guard,
  x402FailureResponse,
  type OawGatewayDeps,
} from '@/oaw/gateway';
import { buildOpenApiDocument } from '@/oaw/openapi';
import { requiredScopeForTool, type OAuthScope } from '@/oaw/scopes';
import { isRemoteCallable, resolveHostId, shortTierOf, tierOf } from '@/oaw/tiers';
import { absoluteUrl, siteConfig } from '@/site.config';
import { allTools, getToolById, toolsInCategory } from '@/site/registry';
import { buildToolsCatalog } from '@/site/tools-catalog';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const CATEGORY_PAGE_SIZE = 30;
const CURSOR_PREFIX = 'offset:';

type JsonRpcId = string | number | null;

type McpToolDescriptor = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
};

type CallToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Authorization, DPoP, Signature, Signature-Input, Signature-Agent, Content-Digest, PAYMENT-SIGNATURE, X-PAYMENT, Last-Event-ID',
  'Access-Control-Expose-Headers':
    'Mcp-Session-Id, MCP-Protocol-Version, PAYMENT-REQUIRED, PAYMENT-RESPONSE, WWW-Authenticate',
};

export function mcpCorsHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers(BASE_CORS_HEADERS);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return headers;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toMcpName(toolId: string): string {
  return toolId.replace('/', '_');
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = mcpCorsHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    ...extraHeaders,
  });
  return new Response(JSON.stringify(body), { status, headers });
}

function rpcResult(
  id: JsonRpcId,
  result: unknown,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse({ jsonrpc: '2.0', id, result }, 200, extraHeaders);
}

function rpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status = 200,
  data?: unknown,
): Response {
  return jsonResponse(
    {
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    },
    status,
  );
}

function callToolJson(payload: unknown, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

const META_TOOLS: readonly McpToolDescriptor[] = [
  {
    name: 'search_tools',
    title: 'Search Tools',
    description:
      'Search all tools by keyword, capability, category, or execution tier (Tier A/B remote vs Tier C browser-only).',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query (tool name, task, format, or keyword).',
        },
        category: {
          type: 'string',
          description: 'Optional category filter (e.g. "text", "data", "pdf", "calc").',
        },
        remoteOnly: {
          type: 'boolean',
          default: false,
          description: 'When true, return only tools callable remotely over MCP/A2A/REST.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 10,
          description: 'Maximum results to return (1-50).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'find_tool_for_file',
    title: 'Find Tool for File',
    description:
      'Rank matching tools for a file given its filename, MIME type, and optional byte size.',
    inputSchema: {
      type: 'object',
      properties: {
        filename: {
          type: 'string',
          description: 'Filename with extension (e.g. "report.pdf", "data.csv", "photo.png").',
        },
        mimeType: {
          type: 'string',
          description: 'Optional MIME type (e.g. "application/pdf", "text/csv").',
        },
        size: {
          type: 'integer',
          minimum: 0,
          default: 0,
          description: 'Optional file size in bytes.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          default: 5,
          description: 'Maximum ranked tools to return.',
        },
      },
      required: ['filename'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_tool_schema',
    title: 'Get Tool Schema',
    description:
      'Return the full JSON Schema, execution tier, remote callability, and endpoints for a tool by ID (e.g. "data/csv-formatter").',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: {
          type: 'string',
          description: 'Tool identifier in "category/slug" format (or MCP name "category_slug").',
        },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'call_tool',
    title: 'Call Tool',
    description:
      'Execute any Tier A or Node-supported Tier B tool by toolId. Rejects browser-only Tier C tools with instructions for browser/WebMCP execution.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: {
          type: 'string',
          description: 'Tool identifier in "category/slug" format.',
        },
        input: {
          type: 'object',
          description: 'Tool invocation payload ({ text?, file?, files?, count?, options? }).',
        },
      },
      required: ['toolId'],
      additionalProperties: true,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
];

let cachedRankTools: RankTool[] | null = null;
function getRankTools(): RankTool[] {
  if (!cachedRankTools) {
    const rows = allTools
      .map((t) => toIndexRow(t))
      .filter((row): row is FileIndexRow => row !== null);
    cachedRankTools = parseFileIndex({ v: FILE_INDEX_VERSION, tools: rows }, CATEGORY_IDS) ?? [];
  }
  return cachedRankTools;
}

function resolveToolRef(rawId: string, category?: CategoryId): ResolvedTool | undefined {
  const direct = getToolById(rawId);
  if (direct && (!category || direct.category === category)) return direct;

  if (category) {
    const withSlash = `${category}/${rawId}`;
    const bySlug = getToolById(withSlash);
    if (bySlug) return bySlug;

    const categoryPrefix = `${category}_`;
    if (rawId.startsWith(categoryPrefix)) {
      const stripped = getToolById(`${category}/${rawId.slice(categoryPrefix.length)}`);
      if (stripped) return stripped;
    }
    const doublePrefix = `${category}__`;
    if (rawId.startsWith(doublePrefix)) {
      const stripped = getToolById(`${category}/${rawId.slice(doublePrefix.length)}`);
      if (stripped) return stripped;
    }
  }

  const underscore = rawId.indexOf('_');
  if (underscore > 0) {
    const cat = rawId.slice(0, underscore);
    const rest = rawId.slice(underscore + 1);
    const slug = rest.startsWith('_') ? rest.slice(1) : rest;
    const resolved = getToolById(`${cat}/${slug}`);
    if (resolved && (!category || resolved.category === category)) return resolved;
  }

  return undefined;
}

function buildCategoryToolDescriptor(tool: ResolvedTool): McpToolDescriptor {
  const id = getToolId(tool);
  const hostId = resolveHostId(tool);
  const fields = allToolFields[hostId] ?? allToolFields[id] ?? {};
  const tier = tierOf(tool);
  const schema = toolToInvocationSchema(tool, fields, {
    tier,
    schemaUrl: absoluteUrl(`/schemas/tools/${tool.category}/${tool.slug}.json`),
  });
  return {
    name: toMcpName(id),
    title: tool.title,
    description: `${tool.description} [Tier ${shortTierOf(tier)}, ID: ${id}]`,
    inputSchema: schema as unknown as Record<string, unknown>,
    annotations: { readOnlyHint: false, openWorldHint: false },
  };
}

function encodeCursor(offset: number): string {
  return Buffer.from(`${CURSOR_PREFIX}${offset}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): number | null {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    if (!decoded.startsWith(CURSOR_PREFIX)) return null;
    const num = Number(decoded.slice(CURSOR_PREFIX.length));
    if (!Number.isInteger(num) || num < 0) return null;
    return num;
  } catch {
    return null;
  }
}

function extractInvocationInput(args: Record<string, unknown>): RemoteToolInput {
  if (isPlainObject(args.input)) {
    return args.input as RemoteToolInput;
  }
  const hasStructuredKeys =
    args.text !== undefined ||
    args.file !== undefined ||
    args.files !== undefined ||
    args.count !== undefined ||
    args.options !== undefined;
  if (hasStructuredKeys) {
    const out: RemoteToolInput = {};
    if (typeof args.text === 'string') out.text = args.text;
    if (isPlainObject(args.file)) out.file = args.file as RemoteToolInput['file'];
    if (Array.isArray(args.files)) out.files = args.files as RemoteToolInput['files'];
    if (typeof args.count === 'number') out.count = args.count;
    if (isPlainObject(args.options)) out.options = args.options;
    return out;
  }
  // Treat flat tool arguments from MCP tool callers as option values unless empty.
  const rest = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'toolId'));
  return Object.keys(rest).length > 0 ? { options: rest } : {};
}

async function executeMetaSearchTools(args: Record<string, unknown>): Promise<CallToolResult> {
  if (typeof args.query !== 'string' || !args.query.trim()) {
    return callToolJson(
      { ok: false, error: 'invalid_params', message: '"query" is required.' },
      true,
    );
  }
  const q = args.query.trim().toLowerCase();
  const category = typeof args.category === 'string' ? args.category : undefined;
  const remoteOnly = args.remoteOnly === true;
  const limit =
    typeof args.limit === 'number' && Number.isFinite(args.limit)
      ? Math.min(50, Math.max(1, Math.floor(args.limit)))
      : 10;

  const terms = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ tool: ResolvedTool; score: number }> = [];

  for (const tool of allTools) {
    if (category && tool.category !== category) continue;
    if (remoteOnly && !isRemoteCallable(tool)) continue;

    const id = getToolId(tool);
    const hay = `${id} ${tool.title} ${tool.description} ${tool.keywords.join(' ')}`.toLowerCase();
    let score = 0;
    if (id.toLowerCase() === q || tool.slug.toLowerCase() === q) score += 100;
    if (tool.title.toLowerCase().includes(q)) score += 40;
    for (const term of terms) {
      if (tool.slug.toLowerCase().includes(term)) score += 15;
      if (tool.title.toLowerCase().includes(term)) score += 12;
      if (hay.includes(term)) score += 5;
    }
    if (score > 0) {
      if (!tool.preset) score += 4;
      if (isRemoteCallable(tool)) score += 2;
      scored.push({ tool, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const matches = scored.slice(0, limit).map(({ tool }) => {
    const id = getToolId(tool);
    const tier = tierOf(tool);
    return {
      toolId: id,
      mcpName: toMcpName(id),
      title: tool.title,
      tagline: tool.description,
      category: tool.category,
      tier: shortTierOf(tier),
      remoteCallable: isRemoteCallable(tool),
      schemaUrl: absoluteUrl(`/schemas/tools/${tool.category}/${tool.slug}.json`),
      browserUrl: absoluteUrl(toolPath(tool)),
    };
  });

  // Fallback to text signal ranking if keyword search returned empty
  const textSignals =
    matches.length === 0
      ? rankTextTools(classifyText(args.query), getRankTools()).slice(0, Math.min(limit, 5))
      : [];

  return callToolJson({
    ok: true,
    query: args.query,
    count: matches.length,
    tools: matches,
    ...(textSignals.length > 0
      ? {
          textMatches: textSignals.map((r) => ({
            toolId: r.id,
            title: r.title,
            action: r.action,
          })),
        }
      : {}),
  });
}

async function executeMetaFindToolForFile(args: Record<string, unknown>): Promise<CallToolResult> {
  if (typeof args.filename !== 'string' || !args.filename.trim()) {
    return callToolJson(
      { ok: false, error: 'invalid_params', message: '"filename" is required.' },
      true,
    );
  }
  const mimeType = typeof args.mimeType === 'string' ? args.mimeType : '';
  const size =
    typeof args.size === 'number' && Number.isFinite(args.size) ? Math.max(0, args.size) : 0;
  const limit =
    typeof args.limit === 'number' && Number.isFinite(args.limit)
      ? Math.min(20, Math.max(1, Math.floor(args.limit)))
      : 5;

  const detectedKind =
    kindOfFile({ name: args.filename, type: mimeType })?.id ?? 'application/octet-stream';
  const ranking = rankTools({
    items: [{ kind: detectedKind, signals: [], size }],
    tools: getRankTools(),
    picks: limit,
  });

  const ranked = ranking.top.map((item) => {
    const resolved = getToolById(item.tool.id);
    const tier = resolved ? tierOf(resolved) : 'browser-only';
    return {
      toolId: item.tool.id,
      title: item.tool.title,
      action: item.tool.action,
      score: item.score,
      oversize: item.oversize,
      tier: shortTierOf(tier),
      remoteCallable: resolved ? isRemoteCallable(resolved) : false,
      schemaUrl: resolved
        ? absoluteUrl(`/schemas/tools/${resolved.category}/${resolved.slug}.json`)
        : undefined,
    };
  });

  return callToolJson({
    ok: true,
    filename: args.filename,
    detectedKind,
    eligible: ranking.eligible,
    tools: ranked,
  });
}

async function executeMetaGetToolSchema(args: Record<string, unknown>): Promise<CallToolResult> {
  if (typeof args.toolId !== 'string' || !args.toolId.trim()) {
    return callToolJson(
      { ok: false, error: 'invalid_params', message: '"toolId" is required.' },
      true,
    );
  }
  const tool = resolveToolRef(args.toolId.trim());
  if (!tool) {
    return callToolJson(
      { ok: false, error: 'tool_not_found', message: `Unknown tool: ${args.toolId}` },
      true,
    );
  }

  const id = getToolId(tool);
  const hostId = resolveHostId(tool);
  const fields = allToolFields[hostId] ?? allToolFields[id] ?? {};
  const tier = tierOf(tool);
  const schema = toolToInvocationSchema(tool, fields, {
    tier,
    schemaUrl: absoluteUrl(`/schemas/tools/${tool.category}/${tool.slug}.json`),
  });

  return callToolJson({
    ok: true,
    toolId: id,
    hostId,
    title: tool.title,
    tagline: tool.description,
    tier: shortTierOf(tier),
    executionTier: tier,
    remoteCallable: isRemoteCallable(tool),
    endpoints: {
      mcpCategory: absoluteUrl(`/mcp/${tool.category}`),
      rest: isRemoteCallable(tool) ? absoluteUrl(`/api/tools/${id}`) : null,
      browser: absoluteUrl(toolPath(tool)),
    },
    schema,
  });
}

async function executeRemoteToolCall(
  toolId: string,
  input: RemoteToolInput,
  signal: AbortSignal,
): Promise<CallToolResult> {
  try {
    const res = await dispatchTool(toolId, input, signal);
    return callToolJson({
      ok: true,
      toolId,
      tier: shortTierOf(res.tier),
      executionTier: res.tier,
      result: res.data,
      ...(res.outputs ? { outputs: res.outputs } : {}),
      ...(res.textSummary !== undefined ? { textSummary: res.textSummary } : {}),
    });
  } catch (error) {
    const tool = getToolById(toolId);
    if (error instanceof RemoteTierError) {
      return callToolJson(
        {
          ok: false,
          toolId,
          error: error.code,
          status: error.status,
          message: error.message,
          ...(tool ? { browserUrl: absoluteUrl(toolPath(tool)) } : {}),
        },
        true,
      );
    }
    if (isToolError(error)) {
      return callToolJson(
        {
          ok: false,
          toolId,
          error: 'tool_error',
          message: error.message,
          ...(error.detail ? { detail: error.detail } : {}),
        },
        true,
      );
    }
    return callToolJson(
      {
        ok: false,
        toolId,
        error: 'execution_failed',
        message: error instanceof Error ? error.message : 'Tool execution failed.',
      },
      true,
    );
  }
}

const RESOURCES = [
  {
    uri: 'fenix://llms.txt',
    name: 'llms.txt',
    description: 'Human and agent discovery overview for the toolbox.',
    mimeType: 'text/plain',
  },
  {
    uri: 'fenix://tools.json',
    name: 'tools.json',
    description: 'Full machine-readable catalog of all tools, execution tiers, and schemas.',
    mimeType: 'application/json',
  },
  {
    uri: 'fenix://openapi.json',
    name: 'openapi.json',
    description: 'OpenAPI 3.1.0 specification covering REST, MCP, A2A, and OAuth endpoints.',
    mimeType: 'application/json',
  },
] as const;

function resolveMcpScopeAndTool(
  methodName: string,
  params: unknown,
  category?: CategoryId,
): { requiredScope: OAuthScope; targetTool?: ResolvedTool } {
  switch (methodName) {
    case 'initialize':
    case 'ping':
    case 'tools/list':
    case 'resources/list':
      return { requiredScope: 'tools:discover' };
    case 'resources/read':
      return { requiredScope: 'tools:read' };
    case 'tools/call': {
      if (!isPlainObject(params) || typeof params.name !== 'string') {
        return { requiredScope: 'tools:discover' };
      }
      const toolName = params.name.trim();
      if (toolName === 'search_tools' || toolName === 'find_tool_for_file') {
        return { requiredScope: 'tools:discover' };
      }
      if (toolName === 'get_tool_schema') {
        return { requiredScope: 'tools:read' };
      }
      const args = isPlainObject(params.arguments) ? params.arguments : {};
      const lookupName =
        toolName === 'call_tool'
          ? typeof args.toolId === 'string'
            ? args.toolId.trim()
            : ''
          : toolName;
      const targetTool = lookupName ? resolveToolRef(lookupName, category) : undefined;
      const scopeTool = targetTool ?? (lookupName ? resolveToolRef(lookupName) : undefined);
      const tier = scopeTool ? tierOf(scopeTool) : 'isomorphic';
      return { requiredScope: requiredScopeForTool(tier), targetTool };
    }
    default:
      return { requiredScope: 'tools:discover' };
  }
}

export async function handleMcpRequest(
  request: Request,
  category?: CategoryId,
  deps: OawGatewayDeps = {},
): Promise<Response> {
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: mcpCorsHeaders() });
  }

  const canonicalPath = category ? `/mcp/${category}` : '/mcp';
  const ctx = resolveGatewayContext(request, canonicalPath, deps);
  const rawBytes = await readRawRequestBody(request);

  const botAuth = await runBotAuthGuard(request, rawBytes, ctx, deps);
  if (!botAuth.ok) {
    return authFailureResponse(botAuth, BASE_CORS_HEADERS);
  }

  if (method === 'DELETE') {
    const oauth = await runOAuthGuard(request, ctx, 'tools:discover', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, BASE_CORS_HEADERS);
    }
    return jsonResponse({ ok: true, closed: true });
  }

  if (method === 'GET') {
    const oauth = await runOAuthGuard(request, ctx, 'tools:discover', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, BASE_CORS_HEADERS);
    }

    const accept = request.headers.get('accept') ?? '';
    const toolsCount = category
      ? toolsInCategory(category).filter((t) => isRemoteCallable(t)).length
      : META_TOOLS.length;

    if (accept.includes('text/event-stream')) {
      const headers = mcpCorsHeaders({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store',
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      });
      const body = `event: endpoint\ndata: ${JSON.stringify({
        endpoint: absoluteUrl(canonicalPath),
        protocolVersion: MCP_PROTOCOL_VERSION,
      })}\n\n`;
      return new Response(body, { status: 200, headers });
    }

    return jsonResponse({
      protocolVersion: MCP_PROTOCOL_VERSION,
      name: category ? `${siteConfig.name} (${category})` : siteConfig.name,
      transport: 'streamable-http',
      endpoint: absoluteUrl(canonicalPath),
      ...(category ? { category } : { mode: 'router-meta-tools' }),
      toolsCount,
    });
  }

  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: mcpCorsHeaders({ Allow: 'GET, POST, DELETE, OPTIONS' }),
    });
  }

  const decoded = decodeJsonBody(rawBytes);
  if (!decoded.ok) {
    const oauth = await runOAuthGuard(request, ctx, 'tools:discover', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, BASE_CORS_HEADERS);
    }
    return rpcError(null, -32700, 'Parse error: invalid JSON body.', 400);
  }
  const rawBody = decoded.value;

  if (!isPlainObject(rawBody) || rawBody.jsonrpc !== '2.0' || typeof rawBody.method !== 'string') {
    const oauth = await runOAuthGuard(request, ctx, 'tools:discover', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, BASE_CORS_HEADERS);
    }
    return rpcError(null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object.', 400);
  }

  const { requiredScope, targetTool } = resolveMcpScopeAndTool(
    rawBody.method,
    rawBody.params,
    category,
  );
  const oauth = await runOAuthGuard(request, ctx, requiredScope, deps);
  if (!oauth.ok) {
    return authFailureResponse(oauth, BASE_CORS_HEADERS);
  }

  // Any JSON-RPC notification (id === undefined), including notifications/initialized, returns 202 Accepted.
  if (rawBody.id === undefined) {
    return new Response(null, {
      status: 202,
      headers: mcpCorsHeaders({ 'MCP-Protocol-Version': MCP_PROTOCOL_VERSION }),
    });
  }

  const id: JsonRpcId =
    typeof rawBody.id === 'string' || typeof rawBody.id === 'number' || rawBody.id === null
      ? rawBody.id
      : null;

  const params = rawBody.params;

  switch (rawBody.method) {
    case 'initialize': {
      const sessionId = crypto.randomUUID();
      return rpcResult(
        id,
        {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: category ? `${siteConfig.name} (${category})` : siteConfig.name,
            version: '1.0.0',
          },
          instructions: category
            ? `Direct remote tools for the "${category}" category (Tier A and supported Tier B).`
            : 'Use search_tools, find_tool_for_file, get_tool_schema, and call_tool, or connect directly to /mcp/<category>.',
        },
        { 'Mcp-Session-Id': sessionId },
      );
    }

    case 'ping':
      return rpcResult(id, {});

    case 'tools/list': {
      // Strict MCP 2025-03-26 compliance: only { cursor?: string } is allowed in params.
      let cursor: string | undefined;
      if (params !== undefined) {
        if (!isPlainObject(params)) {
          return rpcError(id, -32602, 'Invalid params: expected an object.');
        }
        for (const key of Object.keys(params)) {
          if (key !== 'cursor') {
            return rpcError(id, -32602, `Invalid params: unexpected parameter "${key}".`);
          }
        }
        if (params.cursor !== undefined) {
          if (typeof params.cursor !== 'string') {
            return rpcError(id, -32602, 'Invalid params: "cursor" must be a string.');
          }
          cursor = params.cursor;
        }
      }

      if (!category) {
        if (cursor !== undefined) {
          const offset = decodeCursor(cursor);
          if (offset === null || offset >= META_TOOLS.length) {
            return rpcError(id, -32602, 'Invalid params: invalid cursor.');
          }
        }
        return rpcResult(id, { tools: META_TOOLS });
      }

      const categoryTools = toolsInCategory(category).filter((t) => isRemoteCallable(t));
      const offset = cursor !== undefined ? decodeCursor(cursor) : 0;
      if (offset === null || (offset > 0 && offset >= categoryTools.length)) {
        return rpcError(id, -32602, 'Invalid params: invalid cursor.');
      }

      const slice = categoryTools.slice(offset, offset + CATEGORY_PAGE_SIZE);
      const nextOffset = offset + CATEGORY_PAGE_SIZE;
      const hasMore = nextOffset < categoryTools.length;

      return rpcResult(id, {
        tools: slice.map(buildCategoryToolDescriptor),
        ...(hasMore ? { nextCursor: encodeCursor(nextOffset) } : {}),
      });
    }

    case 'tools/call': {
      if (!isPlainObject(params) || typeof params.name !== 'string' || !params.name.trim()) {
        return rpcError(id, -32602, 'Invalid params: "name" is required.');
      }
      if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
        return rpcError(id, -32602, 'Invalid params: "arguments" must be an object.');
      }

      const toolName = params.name.trim();
      const args = isPlainObject(params.arguments) ? params.arguments : {};

      if (toolName === 'search_tools') {
        return rpcResult(id, await executeMetaSearchTools(args));
      }
      if (toolName === 'find_tool_for_file') {
        return rpcResult(id, await executeMetaFindToolForFile(args));
      }
      if (toolName === 'get_tool_schema') {
        return rpcResult(id, await executeMetaGetToolSchema(args));
      }
      if (toolName === 'call_tool') {
        const rawToolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
        if (!rawToolId) {
          return rpcResult(
            id,
            callToolJson(
              { ok: false, error: 'invalid_params', message: '"toolId" is required.' },
              true,
            ),
          );
        }
        const resolved = targetTool ?? resolveToolRef(rawToolId, category);
        if (!resolved) {
          return rpcResult(
            id,
            callToolJson(
              {
                ok: false,
                error: 'tool_not_found',
                message: category
                  ? `Tool "${rawToolId}" was not found in category "${category}".`
                  : `Unknown tool "${rawToolId}".`,
              },
              true,
            ),
          );
        }
        const targetId = getToolId(resolved);
        const input = extractInvocationInput(args);

        let settlePayment:
          | (() => Promise<{ settled: boolean; headerName: string; headerValue?: string }>)
          | undefined;
        if (isRemoteCallable(resolved)) {
          const x402 = await runX402Guard(
            request,
            ctx,
            tierOf(resolved),
            `MCP tool execution: ${targetId}`,
            deps,
          );
          if (!x402.ok) {
            return x402FailureResponse(x402, BASE_CORS_HEADERS);
          }
          if (x402.required) {
            settlePayment = x402.settle;
          }
        }

        const callResult = await executeRemoteToolCall(targetId, input, request.signal);
        let extraHeaders: Record<string, string> | undefined;
        if (settlePayment && !callResult.isError) {
          const settlement = await settlePayment();
          if (settlement.settled && settlement.headerValue) {
            extraHeaders = { [settlement.headerName]: settlement.headerValue };
          }
        }
        return rpcResult(id, callResult, extraHeaders);
      }

      const resolved = targetTool ?? resolveToolRef(toolName, category);
      if (!resolved) {
        return rpcResult(
          id,
          callToolJson(
            {
              ok: false,
              error: 'tool_not_found',
              message: category
                ? `Tool "${toolName}" was not found in category "${category}".`
                : `Unknown tool "${toolName}".`,
            },
            true,
          ),
        );
      }

      const targetId = getToolId(resolved);
      let settlePayment:
        (() => Promise<{ settled: boolean; headerName: string; headerValue?: string }>) | undefined;
      if (isRemoteCallable(resolved)) {
        const x402 = await runX402Guard(
          request,
          ctx,
          tierOf(resolved),
          `MCP tool execution: ${targetId}`,
          deps,
        );
        if (!x402.ok) {
          return x402FailureResponse(x402, BASE_CORS_HEADERS);
        }
        if (x402.required) {
          settlePayment = x402.settle;
        }
      }

      const input = extractInvocationInput(args);
      const callResult = await executeRemoteToolCall(targetId, input, request.signal);
      let extraHeaders: Record<string, string> | undefined;
      if (settlePayment && !callResult.isError) {
        const settlement = await settlePayment();
        if (settlement.settled && settlement.headerValue) {
          extraHeaders = { [settlement.headerName]: settlement.headerValue };
        }
      }
      return rpcResult(id, callResult, extraHeaders);
    }

    case 'resources/list':
      return rpcResult(id, { resources: RESOURCES });

    case 'resources/read': {
      if (!isPlainObject(params) || typeof params.uri !== 'string') {
        return rpcError(id, -32602, 'Invalid params: "uri" is required.');
      }
      switch (params.uri) {
        case 'fenix://llms.txt': {
          const text = await getLlmsTxt().text();
          return rpcResult(id, {
            contents: [{ uri: params.uri, mimeType: 'text/plain', text }],
          });
        }
        case 'fenix://tools.json': {
          const text = JSON.stringify(buildToolsCatalog());
          return rpcResult(id, {
            contents: [{ uri: params.uri, mimeType: 'application/json', text }],
          });
        }
        case 'fenix://openapi.json': {
          const text = JSON.stringify(buildOpenApiDocument());
          return rpcResult(id, {
            contents: [{ uri: params.uri, mimeType: 'application/json', text }],
          });
        }
        default:
          return rpcError(id, -32002, `Resource not found: ${params.uri}`);
      }
    }

    default:
      return rpcError(id, -32601, `Method not found: ${rawBody.method}`);
  }
}
