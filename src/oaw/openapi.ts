import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { categories as defaultCategories, type Category } from '@/content/categories';
import { allToolFields as defaultAllToolFields } from '@/generated/all-fields';
import type { Fields } from '@/lib/fields';
import { toolId, type ResolvedTool } from '@/lib/tool';
import {
  toolToInvocationSchema as defaultToolToInvocationSchema,
  type ToolInvocationSchema,
  type ToolSchemaOptions,
} from '@/lib/tool-schema';
import {
  isRemoteCallable as defaultIsRemoteCallable,
  tierOf as defaultTierOf,
  type ExecutionTier,
  type ToolTierRef,
} from '@/oaw/tiers';
import { siteConfig as defaultSiteConfig } from '@/site.config';
import { allTools as defaultAllTools } from '@/site/registry';

export type OawArtifactResult = { written: number };

export type OpenApiBuildContext = {
  outDir?: string;
  siteConfig?: {
    name: string;
    url: string;
    description: string;
  };
  absoluteUrl?: (routePath?: string) => string;
  categories?: readonly Category[];
  allTools?: readonly ResolvedTool[];
  allToolFields?: Readonly<Record<string, Fields>>;
  tierOf?: (tool: ToolTierRef) => ExecutionTier;
  isRemoteCallable?: (tool: ToolTierRef) => boolean;
  toolToInvocationSchema?: (
    tool: ResolvedTool,
    fields: Fields,
    options?: ToolSchemaOptions,
  ) => ToolInvocationSchema;
};

export type OpenApiDocument = {
  openapi: '3.1.0';
  info: {
    title: string;
    version: string;
    description: string;
    license: { name: string };
  };
  servers: Array<{ url: string }>;
  tags: Array<{ name: string; description: string }>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<string, Record<string, unknown>>;
    securitySchemes: Record<string, Record<string, unknown>>;
  };
};

function resolveContext(ctx?: OpenApiBuildContext) {
  const siteConfig = ctx?.siteConfig ?? defaultSiteConfig;
  const absUrl =
    ctx?.absoluteUrl ??
    ((routePath = '/') => {
      const clean = routePath.startsWith('/') ? routePath : `/${routePath}`;
      return `${siteConfig.url.replace(/\/+$/, '')}${clean}`;
    });
  return {
    siteConfig,
    absoluteUrl: absUrl,
    categories: ctx?.categories ?? defaultCategories,
    allTools: ctx?.allTools ?? defaultAllTools,
    allToolFields: ctx?.allToolFields ?? defaultAllToolFields,
    tierOf: ctx?.tierOf ?? defaultTierOf,
    isRemoteCallable: ctx?.isRemoteCallable ?? defaultIsRemoteCallable,
    toolToInvocationSchema: ctx?.toolToInvocationSchema ?? defaultToolToInvocationSchema,
  };
}

function componentSchemaName(tool: ResolvedTool): string {
  return `ToolInput_${tool.category}_${tool.slug}`;
}

function operationIdForTool(tool: ResolvedTool): string {
  return `invoke_${tool.category}_${tool.slug.replace(/-/g, '_')}`;
}

function sharedComponentSchemas(): Record<string, Record<string, unknown>> {
  return {
    JsonRpcRequest: {
      type: 'object',
      required: ['jsonrpc', 'method'],
      properties: {
        jsonrpc: { type: 'string', const: '2.0' },
        id: { type: ['string', 'number', 'null'] },
        method: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
      },
      additionalProperties: false,
    },
    JsonRpcError: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'integer' },
        message: { type: 'string' },
        data: {},
      },
      additionalProperties: true,
    },
    JsonRpcResponse: {
      type: 'object',
      required: ['jsonrpc'],
      properties: {
        jsonrpc: { type: 'string', const: '2.0' },
        id: { type: ['string', 'number', 'null'] },
        result: {},
        error: { $ref: '#/components/schemas/JsonRpcError' },
      },
      additionalProperties: false,
    },
    ToolsCatalog: {
      type: 'object',
      required: [
        'version',
        'site',
        'toolCount',
        'primaryToolCount',
        'shortcutCount',
        'categories',
        'tools',
      ],
      properties: {
        version: { type: 'integer' },
        site: { type: 'object', additionalProperties: true },
        toolCount: { type: 'integer' },
        primaryToolCount: { type: 'integer' },
        shortcutCount: { type: 'integer' },
        categories: { type: 'array', items: { type: 'object', additionalProperties: true } },
        tools: { type: 'array', items: { type: 'object', additionalProperties: true } },
      },
      additionalProperties: true,
    },
    OAuthTokenRequest: {
      type: 'object',
      required: ['grant_type'],
      properties: {
        grant_type: { type: 'string', enum: ['client_credentials'] },
        client_id: { type: 'string' },
        client_secret: { type: 'string' },
        scope: { type: 'string' },
      },
      additionalProperties: true,
    },
    OAuthTokenResponse: {
      type: 'object',
      required: ['access_token', 'token_type', 'expires_in'],
      properties: {
        access_token: { type: 'string' },
        token_type: { type: 'string', enum: ['DPoP'] },
        expires_in: { type: 'integer' },
        scope: { type: 'string' },
      },
      additionalProperties: false,
    },
    OAuthErrorResponse: {
      type: 'object',
      required: ['error'],
      properties: {
        error: { type: 'string' },
        error_description: { type: 'string' },
      },
      additionalProperties: true,
    },
    RemoteFileOutput: {
      type: 'object',
      required: ['name', 'mimeType', 'size', 'base64'],
      properties: {
        name: { type: 'string' },
        mimeType: { type: 'string' },
        size: { type: 'integer', minimum: 0 },
        base64: { type: 'string' },
      },
      additionalProperties: false,
    },
    RemoteToolExecutionResult: {
      type: 'object',
      required: ['ok', 'toolId', 'tier', 'result'],
      properties: {
        ok: { type: 'boolean', const: true },
        toolId: { type: 'string' },
        tier: { type: 'string', enum: ['isomorphic', 'worker-wasm'] },
        result: {},
        outputs: {
          type: 'array',
          items: { $ref: '#/components/schemas/RemoteFileOutput' },
        },
        textSummary: { type: 'string' },
      },
      additionalProperties: true,
    },
    X402PaymentRequired: {
      type: 'object',
      required: ['x402Version', 'resource', 'accepts'],
      properties: {
        x402Version: { type: 'integer', const: 2 },
        resource: {
          type: 'object',
          required: ['url', 'description', 'mimeType'],
          properties: {
            url: { type: 'string', format: 'uri' },
            description: { type: 'string' },
            mimeType: { type: 'string' },
          },
          additionalProperties: true,
        },
        accepts: {
          type: 'array',
          items: {
            type: 'object',
            required: ['scheme', 'network', 'amount', 'asset', 'payTo', 'maxTimeoutSeconds'],
            properties: {
              scheme: { type: 'string' },
              network: { type: 'string' },
              amount: { type: 'string' },
              asset: { type: 'string' },
              payTo: { type: 'string' },
              maxTimeoutSeconds: { type: 'integer' },
            },
            additionalProperties: true,
          },
        },
      },
      additionalProperties: true,
    },
    ErrorResponse: {
      type: 'object',
      required: ['error'],
      properties: {
        ok: { type: 'boolean', const: false },
        error: { type: 'string' },
        message: { type: 'string' },
        code: { type: 'string' },
      },
      additionalProperties: true,
    },
  };
}

export function buildOpenApiDocument(ctx?: OpenApiBuildContext): OpenApiDocument {
  const h = resolveContext(ctx);
  const categoryIds = h.categories.map((c) => c.id);
  const schemas: Record<string, Record<string, unknown>> = sharedComponentSchemas();

  const jsonErrorResponse = (description: string) => ({
    description,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ErrorResponse' },
      },
    },
  });

  const paths: Record<string, Record<string, unknown>> = {
    '/mcp': {
      get: {
        operationId: 'mcpStream',
        summary: 'MCP Streamable HTTP SSE channel',
        description:
          'Opens an optional Server-Sent Events stream for MCP Streamable HTTP (2025-03-26).',
        tags: ['protocol'],
        responses: {
          '200': {
            description: 'Server-Sent Events stream',
            content: {
              'text/event-stream': {
                schema: { type: 'string' },
              },
            },
          },
          '405': jsonErrorResponse('Method not allowed when SSE is not requested'),
        },
      },
      post: {
        operationId: 'mcpRpc',
        summary: 'MCP Streamable HTTP JSON-RPC endpoint',
        description:
          'Handles MCP 2025-03-26 JSON-RPC 2.0 requests (initialize, tools/list, tools/call, resources/list, resources/read).',
        tags: ['protocol'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/JsonRpcRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'JSON-RPC 2.0 response',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/JsonRpcResponse' },
              },
            },
          },
          '202': { description: 'JSON-RPC notification accepted' },
          '401': jsonErrorResponse('Authentication required or signature verification failed'),
          '402': {
            description: 'Payment required (x402 v2)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/X402PaymentRequired' },
              },
            },
          },
          '403': jsonErrorResponse('Insufficient scope or browser-only tool'),
        },
      },
    },
    '/mcp/{category}': {
      parameters: [
        {
          name: 'category',
          in: 'path',
          required: true,
          description: 'Category identifier',
          schema: { type: 'string', enum: categoryIds },
        },
      ],
      get: {
        operationId: 'mcpCategoryStream',
        summary: 'Category-scoped MCP Streamable HTTP SSE channel',
        description:
          'Opens an optional Server-Sent Events stream for a category-scoped MCP endpoint.',
        tags: ['protocol'],
        responses: {
          '200': {
            description: 'Server-Sent Events stream',
            content: {
              'text/event-stream': {
                schema: { type: 'string' },
              },
            },
          },
          '404': jsonErrorResponse('Unknown category'),
          '405': jsonErrorResponse('Method not allowed when SSE is not requested'),
        },
      },
      post: {
        operationId: 'mcpCategoryRpc',
        summary: 'Category-scoped MCP Streamable HTTP JSON-RPC endpoint',
        description:
          'Lists and executes remote-callable Tier A and supported Tier B tools within a single category.',
        tags: ['protocol'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/JsonRpcRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'JSON-RPC 2.0 response',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/JsonRpcResponse' },
              },
            },
          },
          '202': { description: 'JSON-RPC notification accepted' },
          '401': jsonErrorResponse('Authentication required or signature verification failed'),
          '402': {
            description: 'Payment required (x402 v2)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/X402PaymentRequired' },
              },
            },
          },
          '403': jsonErrorResponse('Insufficient scope or browser-only tool'),
          '404': jsonErrorResponse('Unknown category'),
        },
      },
    },
    '/a2a': {
      post: {
        operationId: 'a2aRpc',
        summary: 'Agent2Agent (A2A) JSON-RPC 2.0 endpoint',
        description:
          'Supports tasks/send, tasks/sendSubscribe, tasks/get, tasks/cancel, and agent/authenticatedExtendedCard.',
        tags: ['protocol'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/JsonRpcRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'JSON-RPC 2.0 response or SSE task stream',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/JsonRpcResponse' },
              },
              'text/event-stream': {
                schema: { type: 'string' },
              },
            },
          },
          '401': jsonErrorResponse('Authentication required or signature verification failed'),
          '402': {
            description: 'Payment required (x402 v2)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/X402PaymentRequired' },
              },
            },
          },
          '403': jsonErrorResponse('Insufficient scope or browser-only tool'),
        },
      },
    },
    '/tools.json': {
      get: {
        operationId: 'getToolsCatalog',
        summary: 'Machine-readable tool catalog',
        description:
          'Returns the complete JSON catalog of all tools, shortcuts, categories, execution tiers, and schema links.',
        tags: ['discovery'],
        responses: {
          '200': {
            description: 'Complete tool catalog',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ToolsCatalog' },
              },
            },
          },
        },
      },
    },
    '/oauth/token': {
      post: {
        operationId: 'issueOAuthToken',
        summary: 'OAuth 2.1 + DPoP token endpoint',
        description:
          'Issues short-lived DPoP-bound access tokens using the client_credentials grant.',
        tags: ['auth'],
        requestBody: {
          required: true,
          content: {
            'application/x-www-form-urlencoded': {
              schema: { $ref: '#/components/schemas/OAuthTokenRequest' },
            },
            'application/json': {
              schema: { $ref: '#/components/schemas/OAuthTokenRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'DPoP-bound access token',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OAuthTokenResponse' },
              },
            },
          },
          '400': {
            description: 'Invalid request or disallowed scope',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OAuthErrorResponse' },
              },
            },
          },
          '401': {
            description: 'Invalid client credentials or DPoP proof',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OAuthErrorResponse' },
              },
            },
          },
        },
      },
    },
  };

  for (const tool of h.allTools) {
    if (!h.isRemoteCallable(tool)) continue;
    const id = toolId(tool);
    const tier = h.tierOf(tool);
    const fields = h.allToolFields[tool.host] ?? {};
    const schemaUrl = h.absoluteUrl(`/schemas/tools/${id}.json`);
    const invocationSchema = h.toolToInvocationSchema(tool, fields, { tier, schemaUrl });
    const schemaName = componentSchemaName(tool);

    const { $schema: _ignoredSchema, ...componentSchema } = invocationSchema;
    schemas[schemaName] = componentSchema;

    paths[`/api/tools/${tool.category}/${tool.slug}`] = {
      post: {
        operationId: operationIdForTool(tool),
        summary: tool.title,
        description: tool.description,
        tags: [tool.category],
        'x-tool-id': id,
        'x-host-id': tool.host,
        'x-execution-tier': tier,
        ...(tool.preset ? { 'x-preset-of': tool.host } : {}),
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: `#/components/schemas/${schemaName}` },
            },
          },
        },
        responses: {
          '200': {
            description: 'Stateless tool execution succeeded',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/RemoteToolExecutionResult' },
              },
            },
          },
          '400': jsonErrorResponse('Invalid tool input or options'),
          '401': jsonErrorResponse('Authentication required or signature verification failed'),
          ...(tier === 'worker-wasm'
            ? {
                '402': {
                  description: 'Payment required (x402 v2)',
                  content: {
                    'application/json': {
                      schema: { $ref: '#/components/schemas/X402PaymentRequired' },
                    },
                  },
                },
              }
            : {}),
          '403': jsonErrorResponse('Insufficient scope or browser-only tool'),
          '501': jsonErrorResponse('Remote adapter unsupported'),
        },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: `${h.siteConfig.name} Agent & Tool API`,
      version: '1.0.0',
      description: h.siteConfig.description,
      license: { name: 'MIT' },
    },
    servers: [{ url: h.siteConfig.url }],
    tags: [
      { name: 'discovery', description: 'Catalog and schema discovery endpoints' },
      { name: 'protocol', description: 'MCP and A2A agent protocol endpoints' },
      { name: 'auth', description: 'OAuth 2.1 + DPoP token issuance' },
      ...h.categories.map((category) => ({
        name: category.id,
        description: `${category.name}: ${category.blurb}`,
      })),
    ],
    paths,
    components: {
      schemas,
      securitySchemes: {
        rfc9421: {
          type: 'http',
          scheme: 'signature',
          description: 'RFC 9421 HTTP Message Signatures with RFC 9530 Content-Digest',
        },
        oauth2Dpop: {
          type: 'oauth2',
          flows: {
            clientCredentials: {
              tokenUrl: h.absoluteUrl('/oauth/token'),
              scopes: {
                'tools:discover': 'Discover tool catalog and schemas',
                'tools:read': 'Read tool metadata and documentation',
                'tools:exec:pure': 'Execute Tier A isomorphic tools remotely',
                'tools:exec:heavy': 'Execute supported Tier B worker/WASM tools remotely',
                'a2a:task:create': 'Create A2A tasks',
                'a2a:task:read': 'Read A2A task status and results',
              },
            },
          },
        },
        x402: {
          type: 'apiKey',
          in: 'header',
          name: 'PAYMENT-SIGNATURE',
          description: 'x402 v2 payment signature header',
        },
      },
    },
  };
}

export async function generateOpenApiArtifacts(
  ctx?: OpenApiBuildContext,
): Promise<OawArtifactResult> {
  const outDir = ctx?.outDir ?? path.resolve(process.cwd(), 'out');
  const document = buildOpenApiDocument(ctx);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    path.join(outDir, 'openapi.json'),
    `${JSON.stringify(document, null, 2)}\n`,
    'utf8',
  );
  return { written: 1 };
}
