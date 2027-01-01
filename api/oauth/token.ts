import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { importJWK, SignJWT, type JWK } from 'jose';
import { verifyDpopProof } from '@/oaw/dpop';
import { getDefaultReplayStore, type ReplayStore } from '@/oaw/replay-store';
import { OAUTH_SCOPES, parseScopes, parseScopeTokens } from '@/oaw/scopes';
import { buildPublicRequestContext } from '@/oaw/web-bot-auth';
import { siteConfig } from '@/site.config';

export type OAuthTokenDeps = {
  env?: Record<string, string | undefined>;
  replayStore?: ReplayStore;
  publicUrl?: string;
  nowSeconds?: number;
};

const MAX_TOKEN_TTL_SECONDS = 300;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, DPoP',
  'Access-Control-Expose-Headers': 'WWW-Authenticate',
};

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function oauthError(
  status: number,
  error: string,
  description: string,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse(
    {
      error,
      error_description: description,
    },
    status,
    extraHeaders,
  );
}

function timingSafeSecretMatch(provided: string, expected: string): boolean {
  if (!expected) return false;
  const hashProvided = createHash('sha256').update(provided, 'utf8').digest();
  const hashExpected = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(hashProvided, hashExpected) && provided.length === expected.length;
}

function parseBasicAuthHeader(header: string): { clientId: string; clientSecret: string } | null {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header.trim());
  if (!match || !match[1]) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return null;
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx < 0) return null;
  const rawId = decoded.slice(0, colonIdx);
  const rawSecret = decoded.slice(colonIdx + 1);
  try {
    return {
      clientId: decodeURIComponent(rawId.replace(/\+/g, ' ')),
      clientSecret: decodeURIComponent(rawSecret.replace(/\+/g, ' ')),
    };
  } catch {
    return { clientId: rawId, clientSecret: rawSecret };
  }
}

async function parseTokenRequestBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
  const rawText = await request.text();

  if (contentType.includes('application/x-www-form-urlencoded') || !contentType) {
    const params = new URLSearchParams(rawText);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }

  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }

  return null;
}

function resolveSigningAlg(jwk: JWK): 'ES256' | 'EdDSA' | null {
  if (jwk.alg === 'ES256') return 'ES256';
  if (jwk.alg === 'EdDSA') return 'EdDSA';
  if (jwk.kty === 'EC' && jwk.crv === 'P-256') return 'ES256';
  if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') return 'EdDSA';
  return null;
}

export async function handleOAuthTokenRequest(
  request: Request,
  deps: OAuthTokenDeps = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (method !== 'POST') {
    return jsonResponse(
      { error: 'invalid_request', error_description: 'Only POST is supported.' },
      405,
      { Allow: 'POST, OPTIONS' },
    );
  }

  const env = deps.env ?? process.env;
  const body = await parseTokenRequestBody(request);
  if (!body) {
    return oauthError(
      400,
      'invalid_request',
      'Request body must be valid form-urlencoded or JSON.',
    );
  }

  const grantType = typeof body.grant_type === 'string' ? body.grant_type.trim() : '';
  if (grantType !== 'client_credentials') {
    return oauthError(
      400,
      'unsupported_grant_type',
      'Only grant_type=client_credentials is supported.',
    );
  }

  const expectedSecret = env.OAW_OAUTH_CLIENT_CREDENTIALS_SECRET?.trim() ?? '';
  if (!expectedSecret) {
    return oauthError(
      503,
      'server_error',
      'OAuth client credentials authentication is not configured.',
    );
  }

  const authHeader = request.headers.get('authorization');
  const basicCreds = authHeader ? parseBasicAuthHeader(authHeader) : null;
  if (authHeader && !basicCreds) {
    return oauthError(401, 'invalid_client', 'Malformed Authorization header.', {
      'WWW-Authenticate': 'Basic realm="oauth"',
    });
  }

  const bodyClientId = typeof body.client_id === 'string' ? body.client_id : undefined;
  const bodyClientSecret = typeof body.client_secret === 'string' ? body.client_secret : undefined;

  if (basicCreds && (bodyClientId !== undefined || bodyClientSecret !== undefined)) {
    return oauthError(
      400,
      'invalid_request',
      'Client credentials must not be sent in both Authorization header and request body.',
    );
  }

  const clientId = (basicCreds?.clientId ?? bodyClientId ?? '').trim();
  const clientSecret = basicCreds?.clientSecret ?? bodyClientSecret ?? '';

  if (!clientId || !clientSecret || !timingSafeSecretMatch(clientSecret, expectedSecret)) {
    return oauthError(401, 'invalid_client', 'Invalid client credentials.', {
      'WWW-Authenticate': 'Basic realm="oauth"',
    });
  }

  const { publicUrl } = buildPublicRequestContext(request, '/oauth/token');
  const dpopResult = await verifyDpopProof(request, {
    publicUrl: deps.publicUrl ?? publicUrl,
    requireAth: false,
    replayStore: deps.replayStore ?? getDefaultReplayStore(),
    nowSeconds: deps.nowSeconds,
  });

  if (!dpopResult.ok) {
    return oauthError(401, dpopResult.error, dpopResult.detail, {
      'WWW-Authenticate': dpopResult.wwwAuthenticate,
    });
  }

  const allowedScopes =
    env.OAW_OAUTH_ALLOWED_SCOPES !== undefined
      ? parseScopes(env.OAW_OAUTH_ALLOWED_SCOPES)
      : [...OAUTH_SCOPES];
  const allowedSet = new Set<string>(allowedScopes);

  let grantedScopes: string[];
  if (body.scope !== undefined) {
    if (typeof body.scope !== 'string' || !body.scope.trim()) {
      return oauthError(400, 'invalid_scope', 'Requested scope must be a non-empty string.');
    }
    const requestedTokens = parseScopeTokens(body.scope);
    if (requestedTokens.length === 0) {
      return oauthError(400, 'invalid_scope', 'No valid scope tokens were requested.');
    }
    const disallowed = requestedTokens.filter((token) => !allowedSet.has(token));
    if (disallowed.length > 0) {
      return oauthError(400, 'invalid_scope', `Disallowed scope(s): ${disallowed.join(', ')}`);
    }
    grantedScopes = requestedTokens;
  } else {
    grantedScopes = [...allowedScopes];
    if (grantedScopes.length === 0) {
      return oauthError(400, 'invalid_scope', 'No allowed OAuth scopes are configured.');
    }
  }

  const rawPrivateJwk = env.OAW_OAUTH_SIGNING_PRIVATE_JWK?.trim();
  if (!rawPrivateJwk) {
    return oauthError(503, 'server_error', 'OAuth signing key is not configured.');
  }

  let privateJwk: JWK;
  try {
    privateJwk = JSON.parse(rawPrivateJwk) as JWK;
  } catch {
    return oauthError(503, 'server_error', 'OAuth signing key JSON is malformed.');
  }

  const signingAlg = resolveSigningAlg(privateJwk);
  if (!signingAlg) {
    return oauthError(503, 'server_error', 'OAuth signing key must be ES256 or EdDSA.');
  }

  let signingKey: Awaited<ReturnType<typeof importJWK>>;
  try {
    signingKey = await importJWK(privateJwk, signingAlg);
  } catch {
    return oauthError(503, 'server_error', 'Failed to import OAuth signing private key.');
  }

  const now = deps.nowSeconds ?? Math.floor(Date.now() / 1000);
  const configuredTtl = Number(env.OAW_OAUTH_TOKEN_TTL_SECONDS);
  const expiresIn =
    Number.isFinite(configuredTtl) && configuredTtl > 0
      ? Math.min(MAX_TOKEN_TTL_SECONDS, Math.floor(configuredTtl))
      : MAX_TOKEN_TTL_SECONDS;

  const issuer = env.OAW_OAUTH_ISSUER?.trim() || siteConfig.url;
  const scopeString = grantedScopes.join(' ');

  const accessToken = await new SignJWT({
    scope: scopeString,
    cnf: { jkt: dpopResult.jkt },
    client_id: clientId,
  })
    .setProtectedHeader({
      alg: signingAlg,
      typ: 'at+jwt',
      ...(typeof privateJwk.kid === 'string' && privateJwk.kid ? { kid: privateJwk.kid } : {}),
    })
    .setIssuer(issuer)
    .setSubject(clientId)
    .setAudience(siteConfig.url)
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + expiresIn)
    .sign(signingKey);

  return jsonResponse(
    {
      access_token: accessToken,
      token_type: 'DPoP',
      expires_in: expiresIn,
      scope: scopeString,
    },
    200,
  );
}

export async function POST(request: Request): Promise<Response> {
  return handleOAuthTokenRequest(request);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleOAuthTokenRequest(request);
}
