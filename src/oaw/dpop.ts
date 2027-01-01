import { createHash, timingSafeEqual } from 'node:crypto';
import {
  calculateJwkThumbprint,
  createLocalJWKSet,
  decodeProtectedHeader,
  importJWK,
  jwtVerify,
  type JWK,
  type JSONWebKeySet,
  type JWTPayload,
} from 'jose';
import { getDefaultReplayStore, type ReplayStore } from './replay-store';
import { hasRequiredScope, parseScopeTokens, type OAuthScope } from './scopes';

export type OAuthMode = 'off' | 'optional' | 'required';

export type DpopVerifyOptions = {
  publicUrl: string;
  requireAth: boolean;
  accessToken?: string;
  replayStore?: ReplayStore;
  nowSeconds?: number;
};

export type DpopVerifyResult =
  | {
      ok: true;
      jkt: string;
      jti: string;
      iat: number;
      htm: string;
      htu: string;
    }
  | {
      ok: false;
      status: 401;
      error: string;
      detail: string;
      wwwAuthenticate: string;
    };

export type OAuthVerifyOptions = {
  publicUrl: string;
  requiredScope?: OAuthScope;
  mode?: OAuthMode;
  replayStore?: ReplayStore;
  jwks?: JSONWebKeySet | JWK;
  issuer?: string;
  nowSeconds?: number;
  env?: Record<string, string | undefined>;
};

export type OAuthVerifyResult =
  | {
      ok: true;
      authenticated: boolean;
      mode: OAuthMode;
      subject?: string;
      scopes?: string[];
      jkt?: string;
      claims?: JWTPayload;
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
      detail: string;
      wwwAuthenticate: string;
    };

const SUPPORTED_DPOP_ALGS = new Set(['ES256', 'EdDSA']);
const MAX_DPOP_IAT_SKEW_SECONDS = 60;
const DPOP_JTI_TTL_SECONDS = 120;
const PRIVATE_JWK_FIELDS = new Set(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']);

export function getOAuthMode(env: Record<string, string | undefined> = process.env): OAuthMode {
  const raw = env.OAW_OAUTH_MODE?.trim().toLowerCase();
  if (raw === 'off' || raw === 'optional' || raw === 'required') return raw;
  return 'optional';
}

function invalidDpop(detail: string, error = 'invalid_dpop_proof'): DpopVerifyResult {
  return {
    ok: false,
    status: 401,
    error,
    detail,
    wwwAuthenticate: `DPoP error="${error}"`,
  };
}

function hasPrivateJwkMaterial(jwk: Record<string, unknown>): boolean {
  for (const field of PRIVATE_JWK_FIELDS) {
    if (field in jwk && jwk[field] !== undefined) return true;
  }
  return false;
}

export function toPublicJwk(jwk: JWK): JWK {
  const copy: Record<string, unknown> = { ...jwk };
  for (const field of PRIVATE_JWK_FIELDS) {
    delete copy[field];
  }
  return copy as JWK;
}

function computeAth(accessToken: string): string {
  return createHash('sha256').update(accessToken, 'utf8').digest('base64url');
}

function safeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function normalizeHttpUri(rawUrl: string): { origin: string; pathname: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return { origin: parsed.origin.toLowerCase(), pathname: parsed.pathname };
  } catch {
    return null;
  }
}

export async function verifyDpopProof(
  request: Request,
  opts: DpopVerifyOptions,
): Promise<DpopVerifyResult> {
  const proofHeader = request.headers.get('dpop');
  if (!proofHeader || !proofHeader.trim()) {
    return invalidDpop('Missing DPoP proof header.');
  }
  const proofJwt = proofHeader.trim();
  if (proofJwt.includes(',')) {
    return invalidDpop('Multiple DPoP headers are not permitted.');
  }

  let header: ReturnType<typeof decodeProtectedHeader>;
  try {
    header = decodeProtectedHeader(proofJwt);
  } catch {
    return invalidDpop('Malformed DPoP JWT header.');
  }

  if (typeof header.typ !== 'string' || header.typ.toLowerCase() !== 'dpop+jwt') {
    return invalidDpop('DPoP proof typ header must be dpop+jwt.');
  }
  if (typeof header.alg !== 'string' || !SUPPORTED_DPOP_ALGS.has(header.alg)) {
    return invalidDpop('Unsupported DPoP signing algorithm.');
  }
  if (!header.jwk || typeof header.jwk !== 'object' || Array.isArray(header.jwk)) {
    return invalidDpop('DPoP proof must embed a public JWK.');
  }
  const embeddedJwk = header.jwk as Record<string, unknown>;
  if (hasPrivateJwkMaterial(embeddedJwk)) {
    return invalidDpop('DPoP proof header JWK must not contain private key material.');
  }

  let payload: JWTPayload & { htm?: unknown; htu?: unknown; ath?: unknown; jti?: unknown };
  try {
    const publicKey = await importJWK(embeddedJwk as JWK, header.alg);
    const verified = await jwtVerify(proofJwt, publicKey, {
      algorithms: [header.alg],
      currentDate: opts.nowSeconds !== undefined ? new Date(opts.nowSeconds * 1000) : undefined,
    });
    payload = verified.payload as typeof payload;
  } catch {
    return invalidDpop('DPoP proof signature verification failed.');
  }

  const expectedMethod = request.method.toUpperCase();
  if (typeof payload.htm !== 'string' || payload.htm.toUpperCase() !== expectedMethod) {
    return invalidDpop('DPoP htm claim does not match HTTP method.');
  }

  if (typeof payload.htu !== 'string') {
    return invalidDpop('DPoP proof missing htu claim.');
  }
  const proofHtu = normalizeHttpUri(payload.htu);
  const expectedHtu = normalizeHttpUri(opts.publicUrl);
  if (
    !proofHtu ||
    !expectedHtu ||
    proofHtu.origin !== expectedHtu.origin ||
    proofHtu.pathname !== expectedHtu.pathname
  ) {
    return invalidDpop('DPoP htu claim does not match target URL.');
  }

  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    Math.abs(now - payload.iat) > MAX_DPOP_IAT_SKEW_SECONDS
  ) {
    return invalidDpop('DPoP iat claim is missing or outside allowed clock skew.');
  }

  if (typeof payload.jti !== 'string' || !payload.jti.trim()) {
    return invalidDpop('DPoP proof missing jti claim.');
  }

  if (opts.requireAth) {
    if (!opts.accessToken) {
      return invalidDpop('Missing access token for DPoP ath verification.');
    }
    if (typeof payload.ath !== 'string' || !payload.ath) {
      return invalidDpop('DPoP proof missing ath claim.');
    }
    const expectedAth = computeAth(opts.accessToken);
    if (!safeEqualUtf8(payload.ath, expectedAth)) {
      return invalidDpop('DPoP ath claim does not match access token hash.');
    }
  }

  let jkt: string;
  try {
    jkt = await calculateJwkThumbprint(embeddedJwk as JWK, 'sha256');
  } catch {
    return invalidDpop('Failed to compute JWK thumbprint from DPoP header.');
  }

  const replayStore = opts.replayStore ?? getDefaultReplayStore();
  const claimed = await replayStore.claimOnce(`dpop:${payload.jti}`, DPOP_JTI_TTL_SECONDS);
  if (!claimed) {
    return invalidDpop('DPoP proof jti has already been used.');
  }

  return {
    ok: true,
    jkt,
    jti: payload.jti,
    iat: payload.iat,
    htm: payload.htm,
    htu: payload.htu,
  };
}

function resolveVerificationJwks(
  override: JSONWebKeySet | JWK | undefined,
  env: Record<string, string | undefined>,
): JSONWebKeySet | null {
  if (override) {
    if ('keys' in override && Array.isArray(override.keys)) {
      return { keys: override.keys.map((k) => toPublicJwk(k)) };
    }
    return { keys: [toPublicJwk(override as JWK)] };
  }

  const rawJwks = env.OAW_OAUTH_JWKS_JSON?.trim();
  if (rawJwks) {
    try {
      const parsed = JSON.parse(rawJwks) as unknown;
      if (
        parsed &&
        typeof parsed === 'object' &&
        'keys' in parsed &&
        Array.isArray((parsed as JSONWebKeySet).keys)
      ) {
        return { keys: (parsed as JSONWebKeySet).keys.map((k) => toPublicJwk(k)) };
      }
      if (Array.isArray(parsed)) {
        return { keys: (parsed as JWK[]).map((k) => toPublicJwk(k)) };
      }
    } catch {
      return null;
    }
  }

  const rawPrivateJwk = env.OAW_OAUTH_SIGNING_PRIVATE_JWK?.trim();
  if (rawPrivateJwk) {
    try {
      const parsed = JSON.parse(rawPrivateJwk) as JWK;
      if (parsed && typeof parsed === 'object' && typeof parsed.kty === 'string') {
        return { keys: [toPublicJwk(parsed)] };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function verifyOAuthRequest(
  request: Request,
  opts: OAuthVerifyOptions,
): Promise<OAuthVerifyResult> {
  const env = opts.env ?? process.env;
  const mode = opts.mode ?? getOAuthMode(env);
  if (mode === 'off') {
    return { ok: true, authenticated: false, mode };
  }

  const authHeader = request.headers.get('authorization');
  const dpopHeader = request.headers.get('dpop');
  const hasAuthAttempt = Boolean(authHeader || dpopHeader);

  if (!hasAuthAttempt) {
    if (mode === 'optional') {
      return { ok: true, authenticated: false, mode };
    }
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: 'DPoP-bound OAuth 2.1 access token is required.',
      wwwAuthenticate: 'DPoP algs="ES256 EdDSA"',
    };
  }

  if (!authHeader) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: 'Missing Authorization: DPoP <token> header.',
      wwwAuthenticate: 'DPoP error="invalid_token"',
    };
  }

  const match = /^DPoP\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: 'Authorization header must use the DPoP scheme.',
      wwwAuthenticate: 'DPoP error="invalid_token"',
    };
  }

  const accessToken = match[1];
  const jwks = resolveVerificationJwks(opts.jwks, env);
  if (!jwks || jwks.keys.length === 0) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: 'OAuth verification keys are not configured.',
      wwwAuthenticate: 'DPoP error="invalid_token"',
    };
  }

  let claims: JWTPayload;
  try {
    const keySet = createLocalJWKSet(jwks);
    const issuer = opts.issuer ?? (env.OAW_OAUTH_ISSUER?.trim() || undefined);
    const verified = await jwtVerify(accessToken, keySet, {
      algorithms: ['ES256', 'EdDSA'],
      ...(issuer ? { issuer } : {}),
      currentDate: opts.nowSeconds !== undefined ? new Date(opts.nowSeconds * 1000) : undefined,
    });
    claims = verified.payload;
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: 'OAuth access token signature or claims verification failed.',
      wwwAuthenticate: 'DPoP error="invalid_token"',
    };
  }

  const cnf = claims.cnf as { jkt?: unknown } | undefined;
  const expectedJkt = typeof cnf?.jkt === 'string' ? cnf.jkt : '';
  if (!expectedJkt) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_dpop_proof',
      detail: 'Access token is missing cnf.jkt confirmation claim.',
      wwwAuthenticate: 'DPoP error="invalid_dpop_proof"',
    };
  }

  const dpopResult = await verifyDpopProof(request, {
    publicUrl: opts.publicUrl,
    requireAth: true,
    accessToken,
    replayStore: opts.replayStore,
    nowSeconds: opts.nowSeconds,
  });

  if (!dpopResult.ok) {
    return dpopResult;
  }

  if (!safeEqualUtf8(dpopResult.jkt, expectedJkt)) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_dpop_proof',
      detail: 'DPoP key thumbprint does not match token cnf.jkt.',
      wwwAuthenticate: 'DPoP error="invalid_dpop_proof"',
    };
  }

  const grantedScopes = parseScopeTokens(claims.scope);
  if (opts.requiredScope && !hasRequiredScope(grantedScopes, opts.requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: 'insufficient_scope',
      detail: `Missing required OAuth scope: ${opts.requiredScope}`,
      wwwAuthenticate: `DPoP error="insufficient_scope", scope="${opts.requiredScope}"`,
    };
  }

  return {
    ok: true,
    authenticated: true,
    mode,
    subject: typeof claims.sub === 'string' ? claims.sub : undefined,
    scopes: grantedScopes,
    jkt: dpopResult.jkt,
    claims,
  };
}
