import { categories } from '@/content/categories';
import { isToolError } from '@/lib/errors';
import { kindOfFile, routesFor, type RouteTool } from '@/lib/file-routes';
import { toolPath, type ResolvedTool } from '@/lib/tool';
import {
  dispatchTool,
  RemoteTierError,
  type RemoteFileInput,
  type RemoteFileOutput,
  type RemoteToolInput,
} from '@/oaw/dispatchers';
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
import { requiredScopeForTool, type OAuthScope } from '@/oaw/scopes';
import { isRemoteCallable, shortTierOf, tierOf } from '@/oaw/tiers';
import { absoluteUrl, siteConfig } from '@/site.config';
import { allTools, getToolById } from '@/site/registry';

export const DEFAULT_A2A_TASK_TTL_SECONDS = 300;
const TASK_KEY_PREFIX = 'a2a:task:';

export type A2aTaskStore = {
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
};

export type A2aRequestOptions = OawGatewayDeps & {
  taskStore?: A2aTaskStore;
  ttlSeconds?: number;
};

export type A2aTaskState = 'submitted' | 'working' | 'completed' | 'failed' | 'canceled';

export type A2aTaskRecord = {
  id: string;
  sessionId?: string;
  status: {
    state: A2aTaskState;
    timestamp: string;
    message?: {
      role: 'agent';
      parts: Array<{ type: 'text'; text: string }>;
    };
  };
  metadata: {
    toolId?: string;
    tier?: 'A' | 'B';
    textSummary?: string;
    error?: { code: string; status: number; message: string };
    routes?: Array<{ href: string; title: string; action: string }>;
    payloadPurged: boolean;
    purgedAt?: string;
  };
};

type JsonRpcId = string | number | null;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Authorization, DPoP, Signature, Signature-Input, Signature-Agent, Content-Digest, PAYMENT-SIGNATURE, X-PAYMENT, Last-Event-ID',
  'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, WWW-Authenticate',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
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

let cachedRouteTools: RouteTool[] | null = null;
function getRouteTools(): RouteTool[] {
  if (!cachedRouteTools) {
    cachedRouteTools = allTools
      .filter((t): t is ResolvedTool & { accepts: NonNullable<ResolvedTool['accepts']> } =>
        Boolean(t.accepts && !t.preset),
      )
      .map((t) => ({
        href: toolPath(t),
        title: t.title,
        action: t.accepts.action,
        relevance: t.accepts.relevance,
        accepts: t.accepts.kinds,
        produces: t.produces?.kinds ?? [],
      }));
  }
  return cachedRouteTools;
}

function computeNextRoutes(
  tool: ResolvedTool,
  outputs?: RemoteFileOutput[],
): Array<{ href: string; title: string; action: string }> {
  if (!outputs || outputs.length === 0) return [];
  const first = outputs[0];
  if (!first) return [];
  const kind = kindOfFile({ name: first.name, type: first.mimeType });
  if (!kind) return [];
  const suggestions = routesFor(
    kind,
    getRouteTools(),
    { href: toolPath(tool), accept: tool.accepts?.kinds ?? [] },
    2,
  );
  return suggestions.map((r) => ({ href: r.href, title: r.title, action: r.action }));
}

export function buildExtendedAgentCard() {
  const toolsByCategory = new Map<string, ResolvedTool[]>();
  for (const cat of categories) toolsByCategory.set(cat.id, []);
  for (const tool of allTools) toolsByCategory.get(tool.category)?.push(tool);

  const skills = categories.map((cat) => {
    const categoryTools = toolsByCategory.get(cat.id) ?? [];
    const primary = categoryTools.filter((t) => !t.preset);
    const hasFileInputs = categoryTools.some((t) => (t.accepts?.kinds.length ?? 0) > 0);
    const hasFileOutputs = categoryTools.some((t) => (t.produces?.kinds.length ?? 0) > 0);
    const hasRemote = categoryTools.some((t) => isRemoteCallable(t));

    return {
      id: cat.id,
      name: cat.name,
      description: cat.description,
      tags: [
        ...new Set([
          cat.id,
          cat.short.toLowerCase(),
          'browser-local',
          ...(hasRemote ? ['remote-api'] : []),
        ]),
      ],
      examples: primary.slice(0, 3).map((t) => t.title),
      inputModes: hasFileInputs
        ? ['text/plain', 'application/json', 'application/octet-stream']
        : ['text/plain', 'application/json'],
      outputModes: hasFileOutputs
        ? ['text/plain', 'application/json', 'application/octet-stream']
        : ['text/plain', 'application/json'],
    };
  });

  return {
    name: siteConfig.name,
    description: siteConfig.description,
    url: absoluteUrl('/a2a'),
    provider: {
      organization: siteConfig.teamName,
      url: siteConfig.sameAs[0] ?? siteConfig.url,
    },
    version: '1.0.0',
    documentationUrl: absoluteUrl('/llms.txt'),
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    supportsAuthenticatedExtendedCard: true,
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    authentication: {
      schemes: ['rfc9421', 'oauth2-dpop', 'x402'],
      credentials: absoluteUrl('/.well-known/oauth-protected-resource'),
    },
    skills,
  };
}

function parseA2aInvocation(params: Record<string, unknown>): {
  taskId: string;
  sessionId?: string;
  toolId?: string;
  input: RemoteToolInput;
} {
  const taskId =
    typeof params.id === 'string' && params.id.trim() ? params.id.trim() : crypto.randomUUID();
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;

  let toolId: string | undefined =
    isRecord(params.metadata) && typeof params.metadata.toolId === 'string'
      ? params.metadata.toolId
      : typeof params.skillId === 'string'
        ? params.skillId
        : undefined;

  const input: RemoteToolInput = {};
  const collectedFiles: RemoteFileInput[] = [];

  const message = params.message;
  if (isRecord(message) && Array.isArray(message.parts)) {
    for (const part of message.parts) {
      if (!isRecord(part)) continue;
      if (part.type === 'text' && typeof part.text === 'string') {
        const trimmed = part.text.trim();
        if (!toolId && trimmed.startsWith('{')) {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (isRecord(parsed) && typeof parsed.toolId === 'string') {
              toolId = parsed.toolId;
              if (typeof parsed.text === 'string') input.text = parsed.text;
              if (typeof parsed.count === 'number') input.count = parsed.count;
              if (isRecord(parsed.options)) input.options = parsed.options;
              continue;
            }
          } catch {
            // Treat as plain text input below.
          }
        }
        input.text = input.text ? `${input.text}\n${part.text}` : part.text;
      } else if (part.type === 'data' && isRecord(part.data)) {
        const d = part.data;
        if (!toolId && typeof d.toolId === 'string') toolId = d.toolId;
        const payload = isRecord(d.input) ? d.input : d;
        if (typeof payload.text === 'string') input.text = payload.text;
        if (typeof payload.count === 'number') input.count = payload.count;
        if (isRecord(payload.options)) input.options = payload.options;
        if (isRecord(payload.file) && typeof payload.file.base64 === 'string') {
          collectedFiles.push({
            name: typeof payload.file.name === 'string' ? payload.file.name : 'input.bin',
            ...(typeof payload.file.mimeType === 'string'
              ? { mimeType: payload.file.mimeType }
              : {}),
            base64: payload.file.base64,
          });
        }
        if (Array.isArray(payload.files)) {
          for (const f of payload.files) {
            if (isRecord(f) && typeof f.name === 'string' && typeof f.base64 === 'string') {
              collectedFiles.push({
                name: f.name,
                ...(typeof f.mimeType === 'string' ? { mimeType: f.mimeType } : {}),
                base64: f.base64,
              });
            }
          }
        }
      } else if (part.type === 'file' && isRecord(part.file)) {
        const fileObj = part.file;
        if (typeof fileObj.bytes === 'string') {
          collectedFiles.push({
            name: typeof fileObj.name === 'string' ? fileObj.name : 'input.bin',
            ...(typeof fileObj.mimeType === 'string' ? { mimeType: fileObj.mimeType } : {}),
            base64: fileObj.bytes,
          });
        }
      }
    }
  }

  if (collectedFiles.length === 1) {
    input.file = collectedFiles[0];
  } else if (collectedFiles.length > 1) {
    input.files = collectedFiles;
  }

  return { taskId, sessionId, toolId, input };
}

function formatErrorDetails(error: unknown): { code: string; status: number; message: string } {
  if (error instanceof RemoteTierError) {
    return { code: error.code, status: error.status, message: error.message };
  }
  if (isToolError(error)) {
    return { code: 'tool_error', status: 400, message: error.message };
  }
  return {
    code: 'execution_failed',
    status: 500,
    message: error instanceof Error ? error.message : 'Execution failed.',
  };
}

function buildTaskArtifacts(
  toolId: string,
  tier: 'A' | 'B',
  data: unknown,
  textSummary: string | undefined,
  outputs: RemoteFileOutput[] | undefined,
  routes: Array<{ href: string; title: string; action: string }>,
) {
  const parts: Array<Record<string, unknown>> = [
    {
      type: 'data',
      data: {
        ok: true,
        toolId,
        tier,
        result: data,
        ...(textSummary !== undefined ? { textSummary } : {}),
        ...(routes.length > 0 ? { nextRoutes: routes } : {}),
      },
    },
  ];
  if (textSummary) {
    parts.unshift({ type: 'text', text: textSummary });
  }
  if (outputs) {
    for (const out of outputs) {
      parts.push({
        type: 'file',
        file: {
          name: out.name,
          mimeType: out.mimeType,
          bytes: out.base64,
        },
      });
    }
  }
  return [{ name: `${toolId}-result`, index: 0, parts }];
}

function resolveA2aScopes(
  methodName: string,
  params: Record<string, unknown>,
): {
  requiredScope: OAuthScope;
  extraScopes: OAuthScope[];
  invocation?: ReturnType<typeof parseA2aInvocation>;
} {
  switch (methodName) {
    case 'agent/authenticatedExtendedCard':
      return { requiredScope: 'tools:discover', extraScopes: [] };
    case 'tasks/get':
      return { requiredScope: 'a2a:task:read', extraScopes: [] };
    case 'tasks/cancel':
      return { requiredScope: 'a2a:task:create', extraScopes: [] };
    case 'tasks/send':
    case 'tasks/sendSubscribe': {
      const invocation = parseA2aInvocation(params);
      const targetTool = invocation.toolId ? getToolById(invocation.toolId) : undefined;
      const extraScopes = targetTool ? [requiredScopeForTool(tierOf(targetTool))] : [];
      return { requiredScope: 'a2a:task:create', extraScopes, invocation };
    }
    default:
      return { requiredScope: 'a2a:task:create', extraScopes: [] };
  }
}

export async function handleA2aRequest(
  request: Request,
  options: A2aRequestOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const ctx = resolveGatewayContext(request, '/a2a', options);
  const taskStore = options.taskStore ?? ctx.replayStore;
  const ttlSeconds = options.ttlSeconds ?? DEFAULT_A2A_TASK_TTL_SECONDS;
  const rawBytes = await readRawRequestBody(request);

  const botAuth = await runBotAuthGuard(request, rawBytes, ctx, options);
  if (!botAuth.ok) {
    return authFailureResponse(botAuth, CORS_HEADERS);
  }

  if (method === 'GET') {
    const oauth = await runOAuthGuard(request, ctx, 'tools:discover', options);
    if (!oauth.ok) {
      return authFailureResponse(oauth, CORS_HEADERS);
    }
    return jsonResponse(buildExtendedAgentCard());
  }

  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, POST, OPTIONS', ...CORS_HEADERS },
    });
  }

  const decoded = decodeJsonBody(rawBytes);
  if (!decoded.ok) {
    const oauth = await runOAuthGuard(request, ctx, 'a2a:task:create', options);
    if (!oauth.ok) {
      return authFailureResponse(oauth, CORS_HEADERS);
    }
    return rpcError(null, -32700, 'Parse error: invalid JSON body.', 400);
  }
  const rawBody = decoded.value;

  if (!isRecord(rawBody) || rawBody.jsonrpc !== '2.0' || typeof rawBody.method !== 'string') {
    const oauth = await runOAuthGuard(request, ctx, 'a2a:task:create', options);
    if (!oauth.ok) {
      return authFailureResponse(oauth, CORS_HEADERS);
    }
    return rpcError(null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object.', 400);
  }

  const params = isRecord(rawBody.params) ? rawBody.params : {};
  const { requiredScope, extraScopes, invocation } = resolveA2aScopes(rawBody.method, params);
  const oauth = await runOAuthGuard(request, ctx, requiredScope, options, extraScopes);
  if (!oauth.ok) {
    return authFailureResponse(oauth, CORS_HEADERS);
  }

  const id: JsonRpcId =
    typeof rawBody.id === 'string' || typeof rawBody.id === 'number' || rawBody.id === null
      ? rawBody.id
      : null;

  if (rawBody.id === undefined) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }

  switch (rawBody.method) {
    case 'agent/authenticatedExtendedCard':
      return rpcResult(id, buildExtendedAgentCard());

    case 'tasks/get': {
      if (typeof params.id !== 'string' || !params.id.trim()) {
        return rpcError(id, -32602, 'Invalid params: "id" is required.');
      }
      const record = await taskStore.getJson<A2aTaskRecord>(
        `${TASK_KEY_PREFIX}${params.id.trim()}`,
      );
      if (!record) {
        return rpcError(id, -32001, `Task not found: ${params.id}`);
      }
      return rpcResult(id, record);
    }

    case 'tasks/cancel': {
      if (typeof params.id !== 'string' || !params.id.trim()) {
        return rpcError(id, -32602, 'Invalid params: "id" is required.');
      }
      const key = `${TASK_KEY_PREFIX}${params.id.trim()}`;
      const record = await taskStore.getJson<A2aTaskRecord>(key);
      if (!record) {
        return rpcError(id, -32001, `Task not found: ${params.id}`);
      }
      if (record.status.state === 'completed' || record.status.state === 'failed') {
        return rpcError(id, -32002, 'Task cannot be canceled after completion.');
      }
      const canceled: A2aTaskRecord = {
        ...record,
        status: {
          state: 'canceled',
          timestamp: new Date().toISOString(),
          message: { role: 'agent', parts: [{ type: 'text', text: 'Task canceled.' }] },
        },
        metadata: {
          ...record.metadata,
          payloadPurged: true,
          purgedAt: new Date().toISOString(),
        },
      };
      await taskStore.setJson(key, canceled, ttlSeconds);
      return rpcResult(id, canceled);
    }

    case 'tasks/send': {
      const { taskId, sessionId, toolId, input } = invocation ?? parseA2aInvocation(params);
      if (!toolId) {
        return rpcError(
          id,
          -32602,
          'Invalid params: specify "metadata.toolId" (e.g. "text/word-count") or include toolId in message data.',
        );
      }
      const tool = getToolById(toolId);

      let settlePayment:
        (() => Promise<{ settled: boolean; headerName: string; headerValue?: string }>) | undefined;
      if (tool && isRemoteCallable(tool)) {
        const x402 = await runX402Guard(
          request,
          ctx,
          tierOf(tool),
          `A2A task execution: ${toolId}`,
          options,
        );
        if (!x402.ok) {
          return x402FailureResponse(x402, CORS_HEADERS);
        }
        if (x402.required) {
          settlePayment = x402.settle;
        }
      }

      const taskKey = `${TASK_KEY_PREFIX}${taskId}`;
      const startedAt = new Date().toISOString();

      await taskStore.setJson(
        taskKey,
        {
          id: taskId,
          ...(sessionId ? { sessionId } : {}),
          status: { state: 'working', timestamp: startedAt },
          metadata: { toolId, payloadPurged: false },
        } satisfies A2aTaskRecord,
        ttlSeconds,
      );

      try {
        const result = await dispatchTool(toolId, input, request.signal);
        const tier = shortTierOf(result.tier) as 'A' | 'B';
        const routes = tool ? computeNextRoutes(tool, result.outputs) : [];
        const completedAt = new Date().toISOString();
        const summary = result.textSummary ?? `Completed ${toolId}`;

        // Store status-only transient metadata with TTL; raw input/output payloads are purged on completion.
        await taskStore.setJson(
          taskKey,
          {
            id: taskId,
            ...(sessionId ? { sessionId } : {}),
            status: {
              state: 'completed',
              timestamp: completedAt,
              message: { role: 'agent', parts: [{ type: 'text', text: summary }] },
            },
            metadata: {
              toolId,
              tier,
              textSummary: summary,
              ...(routes.length > 0 ? { routes } : {}),
              payloadPurged: true,
              purgedAt: completedAt,
            },
          } satisfies A2aTaskRecord,
          ttlSeconds,
        );

        let extraHeaders: Record<string, string> | undefined;
        if (settlePayment) {
          const settlement = await settlePayment();
          if (settlement.settled && settlement.headerValue) {
            extraHeaders = { [settlement.headerName]: settlement.headerValue };
          }
        }

        return rpcResult(
          id,
          {
            id: taskId,
            ...(sessionId ? { sessionId } : {}),
            status: {
              state: 'completed',
              timestamp: completedAt,
              message: { role: 'agent', parts: [{ type: 'text', text: summary }] },
            },
            artifacts: buildTaskArtifacts(
              toolId,
              tier,
              result.data,
              result.textSummary,
              result.outputs,
              routes,
            ),
            metadata: {
              toolId,
              tier,
              payloadPurged: true,
              ...(routes.length > 0 ? { routes } : {}),
            },
          },
          extraHeaders,
        );
      } catch (error) {
        const details = formatErrorDetails(error);
        const failedAt = new Date().toISOString();
        await taskStore.setJson(
          taskKey,
          {
            id: taskId,
            ...(sessionId ? { sessionId } : {}),
            status: {
              state: 'failed',
              timestamp: failedAt,
              message: { role: 'agent', parts: [{ type: 'text', text: details.message }] },
            },
            metadata: {
              toolId,
              error: details,
              payloadPurged: true,
              purgedAt: failedAt,
            },
          } satisfies A2aTaskRecord,
          ttlSeconds,
        );

        return rpcError(
          id,
          details.status === 403 ? -32003 : details.status === 501 ? -32004 : -32603,
          details.message,
          200,
          details,
        );
      }
    }

    case 'tasks/sendSubscribe': {
      const { taskId, sessionId, toolId, input } = invocation ?? parseA2aInvocation(params);
      if (!toolId) {
        return rpcError(
          id,
          -32602,
          'Invalid params: specify "metadata.toolId" (e.g. "text/word-count") or include toolId in message data.',
        );
      }

      const tool = getToolById(toolId);
      let settlePayment:
        (() => Promise<{ settled: boolean; headerName: string; headerValue?: string }>) | undefined;
      if (tool && isRemoteCallable(tool)) {
        const x402 = await runX402Guard(
          request,
          ctx,
          tierOf(tool),
          `A2A streaming task: ${toolId}`,
          options,
        );
        if (!x402.ok) {
          return x402FailureResponse(x402, CORS_HEADERS);
        }
        if (x402.required) {
          settlePayment = x402.settle;
        }
      }

      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const sendEvent = (result: unknown) => {
            const line = `data: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`;
            controller.enqueue(encoder.encode(line));
          };

          const taskKey = `${TASK_KEY_PREFIX}${taskId}`;
          const nowIso = () => new Date().toISOString();

          sendEvent({
            id: taskId,
            ...(sessionId ? { sessionId } : {}),
            status: { state: 'submitted', timestamp: nowIso() },
            final: false,
          });

          await taskStore.setJson(
            taskKey,
            {
              id: taskId,
              ...(sessionId ? { sessionId } : {}),
              status: { state: 'working', timestamp: nowIso() },
              metadata: { toolId, payloadPurged: false },
            } satisfies A2aTaskRecord,
            ttlSeconds,
          );

          sendEvent({
            id: taskId,
            ...(sessionId ? { sessionId } : {}),
            status: { state: 'working', timestamp: nowIso() },
            final: false,
          });

          try {
            const result = await dispatchTool(toolId, input, request.signal);
            const tier = shortTierOf(result.tier) as 'A' | 'B';
            const routes = tool ? computeNextRoutes(tool, result.outputs) : [];
            const completedAt = nowIso();
            const summary = result.textSummary ?? `Completed ${toolId}`;

            const artifacts = buildTaskArtifacts(
              toolId,
              tier,
              result.data,
              result.textSummary,
              result.outputs,
              routes,
            );
            for (const artifact of artifacts) {
              sendEvent({
                id: taskId,
                ...(sessionId ? { sessionId } : {}),
                artifact,
              });
            }

            if (settlePayment) {
              await settlePayment();
            }

            await taskStore.setJson(
              taskKey,
              {
                id: taskId,
                ...(sessionId ? { sessionId } : {}),
                status: {
                  state: 'completed',
                  timestamp: completedAt,
                  message: { role: 'agent', parts: [{ type: 'text', text: summary }] },
                },
                metadata: {
                  toolId,
                  tier,
                  textSummary: summary,
                  ...(routes.length > 0 ? { routes } : {}),
                  payloadPurged: true,
                  purgedAt: completedAt,
                },
              } satisfies A2aTaskRecord,
              ttlSeconds,
            );

            sendEvent({
              id: taskId,
              ...(sessionId ? { sessionId } : {}),
              status: {
                state: 'completed',
                timestamp: completedAt,
                message: { role: 'agent', parts: [{ type: 'text', text: summary }] },
              },
              final: true,
            });
          } catch (error) {
            const details = formatErrorDetails(error);
            const failedAt = nowIso();
            await taskStore.setJson(
              taskKey,
              {
                id: taskId,
                ...(sessionId ? { sessionId } : {}),
                status: {
                  state: 'failed',
                  timestamp: failedAt,
                  message: { role: 'agent', parts: [{ type: 'text', text: details.message }] },
                },
                metadata: {
                  toolId,
                  error: details,
                  payloadPurged: true,
                  purgedAt: failedAt,
                },
              } satisfies A2aTaskRecord,
              ttlSeconds,
            );
            sendEvent({
              id: taskId,
              ...(sessionId ? { sessionId } : {}),
              status: {
                state: 'failed',
                timestamp: failedAt,
                message: { role: 'agent', parts: [{ type: 'text', text: details.message }] },
              },
              final: true,
            });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
          Connection: 'keep-alive',
          ...CORS_HEADERS,
        },
      });
    }

    default:
      return rpcError(id, -32601, `Method not found: ${rawBody.method}`);
  }
}
