import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Category } from '@/content/categories';
import type { ResolvedTool } from '@/lib/tool';
import type { SiteConfig } from '@/site.config';
import { OAUTH_SCOPES } from './scopes';
import type { ExecutionTier, ShortTier, ToolTierRef } from './tiers';

export type OawArtifactResult = { written: number };

export type ManifestContext = {
  outDir: string;
  siteConfig: SiteConfig;
  absoluteUrl: (path?: string) => string;
  categories: readonly Category[];
  allTools: readonly ResolvedTool[];
  tierOf: (tool: ToolTierRef) => ExecutionTier;
  shortTierOf: (input: ExecutionTier | ToolTierRef) => ShortTier;
  isRemoteCallable: (tool: ToolTierRef) => boolean;
};

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function parseSignatureDirectoryKeys(raw: string | undefined): unknown[] {
  const trimmed = raw?.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) return parsed;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'keys' in parsed &&
      Array.isArray((parsed as { keys?: unknown }).keys)
    ) {
      return (parsed as { keys: unknown[] }).keys;
    }
    if (parsed && typeof parsed === 'object') return [parsed];
  } catch {
    // Fall back to empty key directory when env var is malformed.
  }
  return [];
}

export async function generateManifestArtifacts(ctx: ManifestContext): Promise<OawArtifactResult> {
  const { outDir, siteConfig, absoluteUrl, categories, allTools, tierOf, isRemoteCallable } = ctx;

  const toolsByCategory = new Map<string, ResolvedTool[]>();
  for (const category of categories) toolsByCategory.set(category.id, []);
  for (const tool of allTools) {
    toolsByCategory.get(tool.category)?.push(tool);
  }

  const skills = categories.map((category) => {
    const categoryTools = toolsByCategory.get(category.id) ?? [];
    const primaryTools = categoryTools.filter((tool) => !tool.preset);
    const hasFileInputs = categoryTools.some((tool) => (tool.accepts?.kinds.length ?? 0) > 0);
    const hasFileOutputs = categoryTools.some((tool) => (tool.produces?.kinds.length ?? 0) > 0);
    const hasRemoteTools = categoryTools.some((tool) => isRemoteCallable(tool));

    return {
      id: category.id,
      name: category.name,
      description: category.description,
      tags: [
        ...new Set([
          category.id,
          category.short.toLowerCase(),
          'browser-local',
          ...(hasRemoteTools ? ['remote-api'] : []),
        ]),
      ],
      examples: primaryTools.slice(0, 3).map((tool) => tool.title),
      inputModes: hasFileInputs
        ? ['text/plain', 'application/json', 'application/octet-stream']
        : ['text/plain', 'application/json'],
      outputModes: hasFileOutputs
        ? ['text/plain', 'application/json', 'application/octet-stream']
        : ['text/plain', 'application/json'],
    };
  });

  const agentCard = {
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
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    authentication: {
      schemes: ['rfc9421', 'oauth2-dpop', 'x402'],
      credentials: absoluteUrl('/.well-known/oauth-protected-resource'),
    },
    skills,
  };

  const segmentedEndpoints = Object.fromEntries(
    categories.map((category) => [category.id, absoluteUrl(`/mcp/${category.id}`)]),
  );

  const mcpManifest = {
    protocolVersion: '2025-03-26',
    name: siteConfig.name,
    description: siteConfig.description,
    transport: {
      type: 'streamable-http',
      url: absoluteUrl('/mcp'),
    },
    segmentedEndpoints,
    browserRuntime: {
      webmcp: true,
      tiers: ['A', 'B', 'C'],
    },
    remoteTiers: ['A', 'B'],
    toolsCatalogUrl: absoluteUrl('/tools.json'),
    openapiUrl: absoluteUrl('/openapi.json'),
    capabilities: {
      tools: { listChanged: false },
      resources: { subscribe: false, listChanged: false },
    },
    auth: {
      httpMessageSignaturesDirectory: absoluteUrl('/.well-known/http-message-signatures-directory'),
      oauthProtectedResource: absoluteUrl('/.well-known/oauth-protected-resource'),
      oauthAuthorizationServer: absoluteUrl('/.well-known/oauth-authorization-server'),
    },
  };

  const agentManifest = {
    spec_version: 'wwaw-mvp-0.1',
    origin: siteConfig.url,
    name: siteConfig.name,
    description: siteConfig.description,
    runtime_mode: 'hybrid-browser-first',
    peer_policy: {
      allowed_origins: [siteConfig.url, ...siteConfig.sameAs],
      require_user_confirmation_for: ['download', 'heavy_wasm_remote', 'paid_x402'],
    },
    networks: {
      toolbox_router: {
        front_man: 'toolbox_coordinator',
        hocon: '/networks/toolbox-router.network.json',
      },
    },
    discovery: {
      llms_txt: absoluteUrl('/llms.txt'),
      llms_full_txt: absoluteUrl('/llms-full.txt'),
      tools_catalog: absoluteUrl('/tools.json'),
      openapi: absoluteUrl('/openapi.json'),
      a2a_agent_card: absoluteUrl('/.well-known/agent.json'),
      mcp_manifest: absoluteUrl('/.well-known/mcp.json'),
      markdown_index: absoluteUrl('/_md/index.md'),
    },
  };

  const specialistNodes = categories.map((category) => {
    const categoryTools = toolsByCategory.get(category.id) ?? [];
    let tierA = 0;
    let tierB = 0;
    let tierC = 0;
    let remoteCallable = 0;

    for (const tool of categoryTools) {
      const tier = tierOf(tool);
      if (tier === 'isomorphic') tierA += 1;
      else if (tier === 'worker-wasm') tierB += 1;
      else tierC += 1;
      if (isRemoteCallable(tool)) remoteCallable += 1;
    }

    return {
      id: `${category.id}_specialist`,
      role: 'specialist',
      category: category.id,
      name: category.name,
      description: category.description,
      endpoint: absoluteUrl(`/mcp/${category.id}`),
      catalog_url: absoluteUrl(`/${category.id}/`),
      tool_count: categoryTools.length,
      remote_tool_count: remoteCallable,
      tiers: { A: tierA, B: tierB, C: tierC },
    };
  });

  const routerNetwork = {
    spec_version: 'wwaw-mvp-0.1',
    network_id: 'toolbox_router',
    name: `${siteConfig.name} Router Network`,
    front_man: 'toolbox_coordinator',
    entry_point: absoluteUrl('/mcp'),
    nodes: [
      {
        id: 'toolbox_coordinator',
        role: 'coordinator',
        name: siteConfig.name,
        description: siteConfig.description,
        endpoint: absoluteUrl('/mcp'),
        a2a_endpoint: absoluteUrl('/a2a'),
        tools_catalog: absoluteUrl('/tools.json'),
        routes_to: specialistNodes.map((node) => node.id),
      },
      ...specialistNodes,
    ],
    edges: specialistNodes.map((node) => ({
      from: 'toolbox_coordinator',
      to: node.id,
      category: node.category,
    })),
  };

  const oauthIssuer = process.env.OAW_OAUTH_ISSUER?.trim() || siteConfig.url;
  const externalAuthServer = process.env.OAW_OAUTH_EXTERNAL_AUTHORIZATION_SERVER?.trim();

  const signatureDirectory = {
    keys: parseSignatureDirectoryKeys(process.env.OAW_SIGNATURE_DIRECTORY_PUBLIC_JWK),
    issuer: siteConfig.url,
  };

  const oauthProtectedResource = {
    resource: siteConfig.url,
    authorization_servers: [externalAuthServer || oauthIssuer],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ['dpop'],
    dpop_signing_alg_values_supported: ['ES256', 'EdDSA'],
    resource_documentation: absoluteUrl('/llms.txt'),
  };

  const oauthAuthorizationServer = {
    issuer: oauthIssuer,
    token_endpoint: absoluteUrl('/oauth/token'),
    grant_types_supported: ['client_credentials'],
    token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
    dpop_signing_alg_values_supported: ['ES256', 'EdDSA'],
    scopes_supported: [...OAUTH_SCOPES],
    service_documentation: absoluteUrl('/llms.txt'),
    ...(externalAuthServer ? { external_authorization_server: externalAuthServer } : {}),
  };

  const agentNetwork = {
    spec_version: '0.3',
    profile: 'open-agentic-web-mvp-0.3',
    network_id: 'toolbox_router',
    name: `${siteConfig.name} — Open Agentic Tool Network`,
    description: siteConfig.description,
    license: 'MIT',
    homepage: siteConfig.url,
    front_man: 'toolbox_coordinator',
    runtime: {
      entry_module: '/runtime/agent-runtime.js',
      module_type: 'browser-es-module',
      window_bridge: 'window.OpenAgenticWeb',
      supports_deterministic_local: true,
      supports_byok: true,
      supported_providers: [
        'deterministic',
        'openai',
        'gemini',
        'anthropic',
        'ollama',
        'openai-compatible',
      ],
    },
    llm_config: {
      model_name: 'deterministic-local-v1',
      credential_custody: 'browser-only-never-sent-to-peers',
      byok_recommended_models: {
        openai: 'gpt-4o-mini',
        gemini: 'gemini-3.5-flash-lite',
        anthropic: 'claude-3-5-haiku-latest',
        ollama: 'qwen2.5:7b',
        'openai-compatible': 'alibaba/qwen3.8-flash',
      },
    },
    limits: {
      max_steps: 12,
      max_depth: 4,
      max_remote_calls: 4,
      timeout_ms: 15000,
    },
    peer_policy: {
      mode: 'consent-required',
    },
    sly_data_policy: {
      default: 'deny-cross-site',
    },
    nodes: [
      {
        id: 'toolbox_coordinator',
        role: 'coordinator',
        name: 'Coordinator',
        description: 'Triages intent, enforces step bounds, and routes to specialist nodes.',
        endpoint: absoluteUrl('/mcp'),
        a2a_endpoint: absoluteUrl('/a2a'),
        routes_to: ['tool_researcher', 'schema_verifier', 'action_synthesizer'],
      },
      {
        id: 'tool_researcher',
        role: 'specialist',
        name: 'Tool Researcher',
        description: `Discovers matching tools across ${allTools.length} browser-local and remote tools.`,
        tools_catalog: absoluteUrl('/tools.json'),
        search_index: absoluteUrl('/search-index.json'),
      },
      {
        id: 'schema_verifier',
        role: 'verifier',
        name: 'Schema & Privacy Verifier',
        description:
          'Validates JSON Schema 2020-12 inputs, execution tier, and sly_data redaction.',
        openapi_url: absoluteUrl('/openapi.json'),
      },
      {
        id: 'action_synthesizer',
        role: 'synthesizer',
        name: 'Action Synthesizer',
        description: 'Builds verified execution plan via deterministic engine or visitor BYOK LLM.',
        webmcp_bridge: 'navigator.modelContext',
      },
      ...specialistNodes,
    ],
  };

  const artifacts: [string, unknown][] = [
    [path.join(outDir, '.well-known', 'agent.json'), agentCard],
    [path.join(outDir, '.well-known', 'mcp.json'), mcpManifest],
    [path.join(outDir, '.well-known', 'agent-network.json'), agentNetwork],
    [path.join(outDir, '.well-known', 'http-message-signatures-directory'), signatureDirectory],
    [path.join(outDir, '.well-known', 'oauth-protected-resource'), oauthProtectedResource],
    [path.join(outDir, '.well-known', 'oauth-authorization-server'), oauthAuthorizationServer],
    [path.join(outDir, 'agent-manifest.json'), agentManifest],
    [path.join(outDir, 'agent-network.json'), agentNetwork],
    [path.join(outDir, 'networks', 'toolbox-router.network.json'), routerNetwork],
  ];

  for (const [filePath, payload] of artifacts) {
    writeJsonFile(filePath, payload);
  }

  return { written: artifacts.length };
}
