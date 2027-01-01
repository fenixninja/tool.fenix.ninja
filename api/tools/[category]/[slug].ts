import { isCategoryId } from '@/content/categories';
import { allToolFields } from '@/generated/all-fields';
import { isToolError } from '@/lib/errors';
import { toolId, toolPath } from '@/lib/tool';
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
import { requiredScopeForTool } from '@/oaw/scopes';
import {
  isRemoteCallable,
  resolveHostId,
  shortTierOf,
  TIER_B_SUPPORTED_IDS,
  tierOf,
} from '@/oaw/tiers';
import { absoluteUrl } from '@/site.config';
import { getTool } from '@/site/registry';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Authorization, DPoP, Signature, Signature-Input, Signature-Agent, Content-Digest, PAYMENT-SIGNATURE, X-PAYMENT',
  'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, WWW-Authenticate',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonResponse(
  body: unknown,
  status = 200,
  cache = 'no-store',
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function extractToolCoords(request: Request): { category: string; slug: string } | null {
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const toolsIndex = segments.indexOf('tools');
  const rawCategory =
    toolsIndex >= 0 && segments[toolsIndex + 1] && !segments[toolsIndex + 1]!.startsWith('[')
      ? segments[toolsIndex + 1]
      : (url.searchParams.get('category') ?? undefined);
  const rawSlug =
    toolsIndex >= 0 && segments[toolsIndex + 2] && !segments[toolsIndex + 2]!.startsWith('[')
      ? segments[toolsIndex + 2]
      : (url.searchParams.get('slug') ?? undefined);
  if (!rawCategory || !rawSlug) return null;
  let category: string;
  let slug: string;
  try {
    category = decodeURIComponent(rawCategory);
    slug = decodeURIComponent(rawSlug);
  } catch {
    return null;
  }
  if (!isCategoryId(category)) return null;
  return { category, slug };
}

function parseRemoteInput(raw: unknown): RemoteToolInput {
  if (!isPlainObject(raw)) {
    throw new RemoteTierError(400, 'invalid_input', 'Request body must be a JSON object.');
  }
  const source = isPlainObject(raw.input) ? raw.input : raw;

  if (source.text !== undefined && typeof source.text !== 'string') {
    throw new RemoteTierError(400, 'invalid_input', '"text" must be a string.');
  }
  if (
    source.count !== undefined &&
    (typeof source.count !== 'number' || !Number.isFinite(source.count) || source.count < 1)
  ) {
    throw new RemoteTierError(400, 'invalid_input', '"count" must be a positive number.');
  }
  if (source.options !== undefined && !isPlainObject(source.options)) {
    throw new RemoteTierError(400, 'invalid_input', '"options" must be an object.');
  }
  if (source.file !== undefined) {
    if (
      !isPlainObject(source.file) ||
      typeof source.file.name !== 'string' ||
      typeof source.file.base64 !== 'string'
    ) {
      throw new RemoteTierError(
        400,
        'invalid_input',
        '"file" must be an object with "name" and "base64" strings.',
      );
    }
  }
  if (source.files !== undefined) {
    if (!Array.isArray(source.files)) {
      throw new RemoteTierError(400, 'invalid_input', '"files" must be an array.');
    }
    for (const item of source.files) {
      if (
        !isPlainObject(item) ||
        typeof item.name !== 'string' ||
        typeof item.base64 !== 'string'
      ) {
        throw new RemoteTierError(
          400,
          'invalid_input',
          'Each item in "files" must be an object with "name" and "base64" strings.',
        );
      }
    }
  }

  return source as RemoteToolInput;
}

export async function handleRestToolRequest(
  request: Request,
  deps: OawGatewayDeps = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (method !== 'GET' && method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, POST, OPTIONS', ...CORS_HEADERS },
    });
  }

  const coords = extractToolCoords(request);
  const canonicalPath = coords
    ? `/api/tools/${coords.category}/${coords.slug}`
    : new URL(request.url).pathname;
  const ctx = resolveGatewayContext(request, canonicalPath, deps);
  const rawBytes = await readRawRequestBody(request);

  const botAuth = await runBotAuthGuard(request, rawBytes, ctx, deps);
  if (!botAuth.ok) {
    return authFailureResponse(botAuth, CORS_HEADERS);
  }

  if (method === 'GET') {
    const oauth = await runOAuthGuard(request, ctx, 'tools:read', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, CORS_HEADERS);
    }

    if (!coords) {
      return jsonResponse({ ok: false, error: 'tool_not_found', message: 'Tool not found.' }, 404);
    }
    const tool = getTool(coords.category, coords.slug);
    if (!tool) {
      return jsonResponse(
        {
          ok: false,
          error: 'tool_not_found',
          message: `Unknown tool: ${coords.category}/${coords.slug}`,
        },
        404,
      );
    }

    const id = toolId(tool);
    const href = toolPath(tool);
    const schemaUrl = absoluteUrl(`/schemas/tools/${tool.category}/${tool.slug}.json`);
    const fields = allToolFields[id] ?? allToolFields[tool.host ?? ''] ?? {};
    const tier = tierOf(tool);
    const schema = toolToInvocationSchema(tool, fields, {
      tier,
      schemaUrl,
    });

    return jsonResponse(
      {
        ok: true,
        id,
        title: tool.title,
        tagline: tool.description,
        category: tool.category,
        slug: tool.slug,
        tier: shortTierOf(tool),
        executionTier: tier,
        remoteCallable: isRemoteCallable(tool),
        endpoint: absoluteUrl(`/api/tools/${id}`),
        schemaUrl,
        browserUrl: absoluteUrl(href),
        schema,
      },
      200,
      'public, max-age=300',
    );
  }

  // POST
  if (!coords) {
    const oauth = await runOAuthGuard(request, ctx, 'tools:exec:pure', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, CORS_HEADERS);
    }
    return jsonResponse({ ok: false, error: 'tool_not_found', message: 'Tool not found.' }, 404);
  }

  const tool = getTool(coords.category, coords.slug);
  if (!tool) {
    const oauth = await runOAuthGuard(request, ctx, 'tools:exec:pure', deps);
    if (!oauth.ok) {
      return authFailureResponse(oauth, CORS_HEADERS);
    }
    return jsonResponse(
      {
        ok: false,
        error: 'tool_not_found',
        message: `Unknown tool: ${coords.category}/${coords.slug}`,
      },
      404,
    );
  }

  const id = toolId(tool);
  const href = toolPath(tool);
  const hostId = resolveHostId(tool);
  const tier = tierOf(tool);

  const oauth = await runOAuthGuard(request, ctx, requiredScopeForTool(tier), deps);
  if (!oauth.ok) {
    return authFailureResponse(oauth, CORS_HEADERS);
  }

  if (tier === 'browser-only') {
    return jsonResponse(
      {
        ok: false,
        error: 'browser_only_tier_c',
        message: `Tool "${id}" is browser-only (Tier C) and runs exclusively client-side.`,
        browserUrl: absoluteUrl(href),
      },
      403,
    );
  }
  if (tier === 'worker-wasm' && !TIER_B_SUPPORTED_IDS.has(hostId)) {
    return jsonResponse(
      {
        ok: false,
        error: 'remote_adapter_unsupported',
        message: `Tool "${id}" (Tier B) requires browser APIs unavailable in remote execution.`,
        browserUrl: absoluteUrl(href),
      },
      501,
    );
  }

  const decoded = decodeJsonBody(rawBytes);
  if (!decoded.ok) {
    return jsonResponse(
      { ok: false, error: 'invalid_json', message: 'Request body must be valid JSON.' },
      400,
    );
  }

  let input: RemoteToolInput;
  try {
    input = parseRemoteInput(decoded.value);
  } catch (error) {
    if (error instanceof RemoteTierError) {
      return jsonResponse(
        {
          ok: false,
          error: error.code,
          message: error.message,
          browserUrl: absoluteUrl(href),
        },
        error.status,
      );
    }
    throw error;
  }

  const x402 = await runX402Guard(request, ctx, tier, `REST tool execution: ${id}`, deps);
  if (!x402.ok) {
    return x402FailureResponse(x402, CORS_HEADERS);
  }

  try {
    const result = await dispatchTool(id, input, request.signal);
    let extraHeaders: Record<string, string> | undefined;
    if (x402.required) {
      const settlement = await x402.settle();
      if (settlement.settled && settlement.headerValue) {
        extraHeaders = { [settlement.headerName]: settlement.headerValue };
      }
    }

    return jsonResponse(
      {
        ok: true,
        toolId: id,
        tier: shortTierOf(result.tier),
        result: result.data,
        ...(result.outputs ? { outputs: result.outputs } : {}),
        ...(result.textSummary !== undefined ? { textSummary: result.textSummary } : {}),
      },
      200,
      'no-store',
      extraHeaders,
    );
  } catch (error) {
    if (error instanceof RemoteTierError) {
      return jsonResponse(
        {
          ok: false,
          error: error.code,
          message: error.message,
          browserUrl: absoluteUrl(href),
        },
        error.status,
      );
    }
    if (isToolError(error)) {
      return jsonResponse(
        {
          ok: false,
          error: 'tool_error',
          message: error.message,
          ...(error.detail ? { detail: error.detail } : {}),
        },
        400,
      );
    }
    return jsonResponse(
      {
        ok: false,
        error: 'internal_error',
        message: error instanceof Error ? error.message : 'Tool execution failed.',
      },
      500,
    );
  }
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleRestToolRequest(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleRestToolRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleRestToolRequest(request);
}
