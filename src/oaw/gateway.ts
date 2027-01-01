import type { JWK, JSONWebKeySet } from 'jose';
import { getOAuthMode, verifyOAuthRequest, type OAuthMode, type OAuthVerifyResult } from './dpop';
import { getDefaultReplayStore, type ReplayStore } from './replay-store';
import { hasRequiredScope, type OAuthScope } from './scopes';
import type { ExecutionTier } from './tiers';
import {
  buildPublicRequestContext,
  getBotAuthMode,
  verifyWebBotAuth,
  type BotAuthMode,
  type DnsLookupFn,
  type SignatureAgentJwk,
  type WebBotAuthResult,
} from './web-bot-auth';
import { getX402Mode, verifyX402Payment, type VerifyX402Result, type X402Mode } from './x402';

export type OawGatewayDeps = {
  env?: Record<string, string | undefined>;
  replayStore?: ReplayStore;
  lookupDns?: DnsLookupFn;
  fetchImpl?: typeof fetch;
  botAuthMode?: BotAuthMode;
  oauthMode?: OAuthMode;
  x402Mode?: X402Mode;
  x402PayTo?: string;
  x402FacilitatorUrl?: string;
  jwks?: JSONWebKeySet | JWK;
  oauthIssuer?: string;
  localDirectoryJwks?: readonly SignatureAgentJwk[];
  nowSeconds?: number;
  publicAuthority?: string;
  publicPath?: string;
  publicUrl?: string;
};

export type GatewayRequestContext = {
  env: Record<string, string | undefined>;
  replayStore: ReplayStore;
  publicAuthority: string;
  publicPath: string;
  publicUrl: string;
};

function mergeGatewayEnv(deps: OawGatewayDeps): Record<string, string | undefined> {
  const base = deps.env ?? process.env;
  if (deps.x402PayTo === undefined && deps.x402FacilitatorUrl === undefined) {
    return base;
  }
  return {
    ...base,
    ...(deps.x402PayTo !== undefined ? { OAW_X402_PAY_TO: deps.x402PayTo } : {}),
    ...(deps.x402FacilitatorUrl !== undefined
      ? { OAW_X402_FACILITATOR_URL: deps.x402FacilitatorUrl }
      : {}),
  };
}

function parseDirectoryJwksFromEnv(
  env: Record<string, string | undefined>,
): SignatureAgentJwk[] | undefined {
  const raw = env.OAW_SIGNATURE_DIRECTORY_PUBLIC_JWK?.trim();
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed as SignatureAgentJwk[];
    if (
      parsed &&
      typeof parsed === 'object' &&
      'keys' in parsed &&
      Array.isArray((parsed as { keys?: unknown }).keys)
    ) {
      return (parsed as { keys: SignatureAgentJwk[] }).keys;
    }
    if (parsed && typeof parsed === 'object') return [parsed as SignatureAgentJwk];
  } catch {
    return [];
  }
  return [];
}

export function resolveGatewayContext(
  request: Request,
  canonicalPath: string,
  deps: OawGatewayDeps = {},
): GatewayRequestContext {
  const env = mergeGatewayEnv(deps);
  const replayStore = deps.replayStore ?? getDefaultReplayStore();
  const base = buildPublicRequestContext(request, canonicalPath);

  let publicAuthority = deps.publicAuthority ?? base.publicAuthority;
  let publicPath = deps.publicPath ?? base.publicPath;
  let publicUrl = deps.publicUrl ?? base.publicUrl;

  if (deps.publicUrl) {
    try {
      const parsed = new URL(deps.publicUrl);
      if (!deps.publicAuthority) publicAuthority = parsed.host;
      if (!deps.publicPath) publicPath = parsed.pathname;
      publicUrl = `${parsed.origin}${parsed.pathname}`;
    } catch {
      // Keep base values if override URL is malformed.
    }
  } else if (deps.publicAuthority || deps.publicPath) {
    const proto = new URL(base.publicUrl).protocol;
    const normalizedPath = publicPath.startsWith('/') ? publicPath : `/${publicPath}`;
    publicPath = normalizedPath;
    publicUrl = `${proto}//${publicAuthority}${normalizedPath}`;
  }

  return { env, replayStore, publicAuthority, publicPath, publicUrl };
}

export async function readRawRequestBody(request: Request): Promise<Uint8Array> {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return new Uint8Array(0);
  }
  return new Uint8Array(await request.arrayBuffer());
}

export function decodeJsonBody(rawBody: Uint8Array): { ok: true; value: unknown } | { ok: false } {
  try {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(rawBody);
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export async function runBotAuthGuard(
  request: Request,
  rawBody: Uint8Array,
  ctx: GatewayRequestContext,
  deps: OawGatewayDeps = {},
): Promise<WebBotAuthResult> {
  const mode = deps.botAuthMode ?? getBotAuthMode(ctx.env);
  const localDirectoryJwks =
    deps.localDirectoryJwks ?? (deps.env ? parseDirectoryJwksFromEnv(ctx.env) : undefined);

  return verifyWebBotAuth(request, {
    rawBody,
    publicPath: ctx.publicPath,
    publicAuthority: ctx.publicAuthority,
    mode,
    replayStore: ctx.replayStore,
    lookupDns: deps.lookupDns,
    fetchImpl: deps.fetchImpl,
    nowSeconds: deps.nowSeconds,
    localDirectoryJwks,
  });
}

export async function runOAuthGuard(
  request: Request,
  ctx: GatewayRequestContext,
  requiredScope: OAuthScope | undefined,
  deps: OawGatewayDeps = {},
  extraRequiredScopes: readonly OAuthScope[] = [],
): Promise<OAuthVerifyResult> {
  const mode = deps.oauthMode ?? getOAuthMode(ctx.env);
  const result = await verifyOAuthRequest(request, {
    publicUrl: ctx.publicUrl,
    requiredScope,
    mode,
    replayStore: ctx.replayStore,
    jwks: deps.jwks,
    issuer: deps.oauthIssuer,
    nowSeconds: deps.nowSeconds,
    env: ctx.env,
  });

  if (!result.ok || !result.authenticated || extraRequiredScopes.length === 0) {
    return result;
  }

  const granted = result.scopes ?? [];
  for (const extraScope of extraRequiredScopes) {
    if (!hasRequiredScope(granted, extraScope)) {
      return {
        ok: false,
        status: 403,
        error: 'insufficient_scope',
        detail: `Missing required OAuth scope: ${extraScope}`,
        wwwAuthenticate: `DPoP error="insufficient_scope", scope="${extraScope}"`,
      };
    }
  }

  return result;
}

export async function runX402Guard(
  request: Request,
  ctx: GatewayRequestContext,
  tier: ExecutionTier,
  description: string,
  deps: OawGatewayDeps = {},
): Promise<VerifyX402Result> {
  const mode = deps.x402Mode ?? getX402Mode(ctx.env);
  return verifyX402Payment(request, {
    publicUrl: ctx.publicUrl,
    tier,
    description,
    mimeType: 'application/json',
    mode,
    env: ctx.env,
    facilitatorUrl: deps.x402FacilitatorUrl,
    fetchImpl: deps.fetchImpl,
  });
}

export function authFailureResponse(
  result: Extract<WebBotAuthResult, { ok: false }> | Extract<OAuthVerifyResult, { ok: false }>,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error: result.error,
      message: result.detail,
    }),
    {
      status: result.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'WWW-Authenticate': result.wwwAuthenticate,
        ...corsHeaders,
      },
    },
  );
}

export function x402FailureResponse(
  result: Extract<VerifyX402Result, { ok: false }>,
  corsHeaders: Record<string, string>,
): Response {
  if (result.status === 503) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: result.error,
        message: result.detail,
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        },
      },
    );
  }

  return new Response(JSON.stringify(result.body), {
    status: 402,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...result.headers,
      ...corsHeaders,
    },
  });
}
