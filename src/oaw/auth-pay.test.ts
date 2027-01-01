import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from 'node:crypto';
import {
  calculateJwkThumbprint,
  decodeJwt,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
} from 'jose';
import { describe, expect, it, vi } from 'vitest';
import { handleOAuthTokenRequest } from '../../api/oauth/token';
import { handleRestToolRequest } from '../../api/tools/[category]/[slug]';
import { handleA2aRequest } from '@/oaw/a2a-server';
import type { OawGatewayDeps } from '@/oaw/gateway';
import { handleMcpRequest } from '@/oaw/mcp-server';
import { MemoryReplayStore } from '@/oaw/replay-store';
import type { DnsLookupFn, SignatureAgentJwk } from '@/oaw/web-bot-auth';

const PUBLIC_ORIGIN = 'https://agent-gateway.example';
const FIXED_NOW = 1_750_000_000;
const PAY_TO_ADDRESS = '0x1111111111111111111111111111111111111111';
const FACILITATOR_URL = 'https://facilitator.example';

function encodeContentDigest(bodyBytes: Uint8Array): string {
  const digest = createHash('sha256').update(bodyBytes).digest('base64');
  return `sha-256=:${digest}:`;
}

function buildSignedBotAuthRequest(opts: {
  requestUrl?: string;
  method?: string;
  bodyString: string;
  signedBodyString?: string;
  authority?: string;
  signedAuthority?: string;
  signedPath?: string;
  signatureAgent?: string;
  privateKey: KeyObject;
  keyId: string;
  created: number;
  expires: number;
  nonce?: string;
  extraHeaders?: Record<string, string>;
}): Request {
  const requestUrl = opts.requestUrl ?? `${PUBLIC_ORIGIN}/mcp`;
  const parsedUrl = new URL(requestUrl);
  const method = (opts.method ?? 'POST').toUpperCase();
  const bodyBytes = Buffer.from(opts.bodyString, 'utf8');
  const signedBodyBytes = Buffer.from(opts.signedBodyString ?? opts.bodyString, 'utf8');
  const contentDigest = encodeContentDigest(signedBodyBytes);

  const authority = opts.signedAuthority ?? opts.authority ?? parsedUrl.host;
  const signedPath = opts.signedPath ?? parsedUrl.pathname;

  const components = ['"@method"', '"@authority"', '"@path"', '"content-digest"'];
  const paramParts = [
    `created=${opts.created}`,
    `expires=${opts.expires}`,
    `keyid="${opts.keyId}"`,
    'alg="ed25519"',
  ];
  if (opts.nonce !== undefined) {
    paramParts.push(`nonce="${opts.nonce}"`);
  }
  const rawMemberValue = `(${components.join(' ')});${paramParts.join(';')}`;

  const signatureBase = [
    `"@method": ${method}`,
    `"@authority": ${authority}`,
    `"@path": ${signedPath}`,
    `"content-digest": ${contentDigest}`,
    `"@signature-params": ${rawMemberValue}`,
  ].join('\n');

  const sigBytes = cryptoSign(null, Buffer.from(signatureBase, 'utf8'), opts.privateKey);
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Content-Digest': contentDigest,
    'Signature-Input': `sig1=${rawMemberValue}`,
    Signature: `sig1=:${sigBytes.toString('base64')}:`,
    ...opts.extraHeaders,
  });
  if (opts.signatureAgent !== undefined) {
    headers.set('Signature-Agent', opts.signatureAgent);
  }

  return new Request(requestUrl, {
    method,
    headers,
    body: bodyBytes,
  });
}

function makeBotAuthKeypair(keyId = 'bot-ed25519-1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const exported = publicKey.export({ format: 'jwk' }) as SignatureAgentJwk;
  const publicJwk: SignatureAgentJwk = {
    ...exported,
    kid: keyId,
    alg: 'EdDSA',
  };
  return { publicJwk, privateKey, keyId };
}

function createDirectoryFetchMock(keys: readonly SignatureAgentJwk[]): typeof fetch {
  return vi.fn(async () => {
    return new Response(JSON.stringify({ keys }), {
      status: 200,
      headers: { 'Content-Type': 'application/http-message-signatures-directory+json' },
    });
  }) as unknown as typeof fetch;
}

async function createDpopProof(opts: {
  method: string;
  htu: string;
  jti: string;
  iat?: number;
  accessToken?: string;
  clientPrivateKey: CryptoKey;
  clientPublicJwk: JWK;
}): Promise<string> {
  const ath = opts.accessToken
    ? createHash('sha256').update(opts.accessToken, 'utf8').digest('base64url')
    : undefined;

  return new SignJWT({
    jti: opts.jti,
    htm: opts.method.toUpperCase(),
    htu: opts.htu,
    ...(ath !== undefined ? { ath } : {}),
  })
    .setProtectedHeader({
      typ: 'dpop+jwt',
      alg: 'ES256',
      jwk: opts.clientPublicJwk,
    })
    .setIssuedAt(opts.iat ?? FIXED_NOW)
    .sign(opts.clientPrivateKey);
}

describe('Fase 4A: Web Bot Auth (RFC 9421 + RFC 9530)', () => {
  const agentDirUrl = 'https://bot.example.com/.well-known/http-message-signatures-directory';
  const publicDns: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
  const mcpBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });

  it('accepts valid Ed25519-signed POST /mcp with Content-Digest and HTTPS Signature-Agent', async () => {
    const { publicJwk, privateKey, keyId } = makeBotAuthKeypair();
    const replayStore = new MemoryReplayStore();
    const fetchImpl = createDirectoryFetchMock([publicJwk]);

    const req = buildSignedBotAuthRequest({
      bodyString: mcpBody,
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 10,
      expires: FIXED_NOW + 60,
      nonce: 'nonce-valid-1',
    });

    const res = await handleMcpRequest(req, undefined, {
      botAuthMode: 'required',
      oauthMode: 'off',
      x402Mode: 'off',
      replayStore,
      lookupDns: publicDns,
      fetchImpl,
      nowSeconds: FIXED_NOW,
    });

    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const json = (await res.json()) as { result: Record<string, unknown> };
    expect(json.result).toEqual({});
  });

  it('rejects with 401 when 1 byte of the body is altered after signing (Content-Digest mismatch)', async () => {
    const { publicJwk, privateKey, keyId } = makeBotAuthKeypair();
    const replayStore = new MemoryReplayStore();
    const fetchImpl = createDirectoryFetchMock([publicJwk]);

    const tamperedBody = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' });
    const req = buildSignedBotAuthRequest({
      bodyString: tamperedBody,
      signedBodyString: mcpBody,
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 10,
      expires: FIXED_NOW + 60,
      nonce: 'nonce-tamper-1',
    });

    const res = await handleMcpRequest(req, undefined, {
      botAuthMode: 'required',
      oauthMode: 'off',
      x402Mode: 'off',
      replayStore,
      lookupDns: publicDns,
      fetchImpl,
      nowSeconds: FIXED_NOW,
    });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_content_digest');
  });

  it('rejects replayed nonce in ReplayStore with 401', async () => {
    const { publicJwk, privateKey, keyId } = makeBotAuthKeypair();
    const replayStore = new MemoryReplayStore();
    const fetchImpl = createDirectoryFetchMock([publicJwk]);
    const deps: OawGatewayDeps = {
      botAuthMode: 'required',
      oauthMode: 'off',
      x402Mode: 'off',
      replayStore,
      lookupDns: publicDns,
      fetchImpl,
      nowSeconds: FIXED_NOW,
    };

    const makeReq = () =>
      buildSignedBotAuthRequest({
        bodyString: mcpBody,
        signatureAgent: agentDirUrl,
        privateKey,
        keyId,
        created: FIXED_NOW - 5,
        expires: FIXED_NOW + 60,
        nonce: 'nonce-replay-shared',
      });

    const first = await handleMcpRequest(makeReq(), undefined, deps);
    expect(first.status).toBe(200);

    const second = await handleMcpRequest(makeReq(), undefined, deps);
    expect(second.status).toBe(401);
    const err = (await second.json()) as { error: string };
    expect(err.error).toBe('replayed_nonce');
  });

  it('rejects missing nonce, expired window, and expires - created > 300 with 401', async () => {
    const { publicJwk, privateKey, keyId } = makeBotAuthKeypair();
    const fetchImpl = createDirectoryFetchMock([publicJwk]);
    const baseDeps: OawGatewayDeps = {
      botAuthMode: 'required',
      oauthMode: 'off',
      x402Mode: 'off',
      lookupDns: publicDns,
      fetchImpl,
      nowSeconds: FIXED_NOW,
    };

    // Missing nonce
    const missingNonceReq = buildSignedBotAuthRequest({
      bodyString: mcpBody,
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 10,
      expires: FIXED_NOW + 60,
      nonce: undefined,
    });
    const missingNonceRes = await handleMcpRequest(missingNonceReq, undefined, {
      ...baseDeps,
      replayStore: new MemoryReplayStore(),
    });
    expect(missingNonceRes.status).toBe(401);
    expect(((await missingNonceRes.json()) as { error: string }).error).toBe('missing_nonce');

    // Expired window
    const expiredReq = buildSignedBotAuthRequest({
      bodyString: mcpBody,
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 120,
      expires: FIXED_NOW - 1,
      nonce: 'nonce-expired',
    });
    const expiredRes = await handleMcpRequest(expiredReq, undefined, {
      ...baseDeps,
      replayStore: new MemoryReplayStore(),
    });
    expect(expiredRes.status).toBe(401);
    expect(((await expiredRes.json()) as { error: string }).error).toBe('signature_expired');

    // Window > 300 seconds
    const wideWindowReq = buildSignedBotAuthRequest({
      bodyString: mcpBody,
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 10,
      expires: FIXED_NOW + 301,
      nonce: 'nonce-wide-window',
    });
    const wideWindowRes = await handleMcpRequest(wideWindowReq, undefined, {
      ...baseDeps,
      replayStore: new MemoryReplayStore(),
    });
    expect(wideWindowRes.status).toBe(401);
    expect(((await wideWindowRes.json()) as { error: string }).error).toBe(
      'invalid_signature_window',
    );
  });

  it('blocks SSRF via http://, restricted IP literals, private/metadata DNS results, and 3xx redirects', async () => {
    const { publicJwk, privateKey, keyId } = makeBotAuthKeypair();

    // 1. http:// and private/loopback/metadata IP literals never trigger fetchImpl
    const ssrfUrls = [
      'http://bot.example.com/.well-known/http-message-signatures-directory',
      'https://127.0.0.1/.well-known/http-message-signatures-directory',
      'https://10.0.0.1/.well-known/http-message-signatures-directory',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/.well-known/http-message-signatures-directory',
      'https://[::ffff:127.0.0.1]/.well-known/http-message-signatures-directory',
    ];

    for (let i = 0; i < ssrfUrls.length; i += 1) {
      const fetchSpy = createDirectoryFetchMock([publicJwk]);
      const req = buildSignedBotAuthRequest({
        bodyString: mcpBody,
        signatureAgent: ssrfUrls[i]!,
        privateKey,
        keyId,
        created: FIXED_NOW - 5,
        expires: FIXED_NOW + 60,
        nonce: `nonce-ssrf-literal-${i}`,
      });
      const res = await handleMcpRequest(req, undefined, {
        botAuthMode: 'required',
        oauthMode: 'off',
        x402Mode: 'off',
        replayStore: new MemoryReplayStore(),
        lookupDns: publicDns,
        fetchImpl: fetchSpy,
        nowSeconds: FIXED_NOW,
      });
      expect(res.status, ssrfUrls[i]).toBe(401);
      expect(fetchSpy).not.toHaveBeenCalled();
    }

    // 2. DNS lookup returning metadata or private IP blocks fetchImpl
    for (const restrictedIp of ['169.254.169.254', '10.0.0.5']) {
      const fetchSpy = createDirectoryFetchMock([publicJwk]);
      const req = buildSignedBotAuthRequest({
        bodyString: mcpBody,
        signatureAgent: agentDirUrl,
        privateKey,
        keyId,
        created: FIXED_NOW - 5,
        expires: FIXED_NOW + 60,
        nonce: `nonce-ssrf-dns-${restrictedIp}`,
      });
      const res = await handleMcpRequest(req, undefined, {
        botAuthMode: 'required',
        oauthMode: 'off',
        x402Mode: 'off',
        replayStore: new MemoryReplayStore(),
        lookupDns: async () => [{ address: restrictedIp, family: 4 }],
        fetchImpl: fetchSpy,
        nowSeconds: FIXED_NOW,
      });
      expect(res.status, restrictedIp).toBe(401);
      const err = (await res.json()) as { error: string };
      expect(err.error).toBe('ssrf_blocked');
      expect(fetchSpy).not.toHaveBeenCalled();
    }

    // 3. 3xx redirect from Signature-Agent is rejected
    const redirectFetch = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://169.254.169.254/secret' },
      });
    }) as unknown as typeof fetch;

    const redirectReq = buildSignedBotAuthRequest({
      bodyString: mcpBody,
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 5,
      expires: FIXED_NOW + 60,
      nonce: 'nonce-ssrf-redirect',
    });
    const redirectRes = await handleMcpRequest(redirectReq, undefined, {
      botAuthMode: 'required',
      oauthMode: 'off',
      x402Mode: 'off',
      replayStore: new MemoryReplayStore(),
      lookupDns: publicDns,
      fetchImpl: redirectFetch,
      nowSeconds: FIXED_NOW,
    });
    expect(redirectRes.status).toBe(401);
    expect(((await redirectRes.json()) as { error: string }).error).toBe('ssrf_redirect_blocked');
  });

  it('verifies against proxy-rewritten public authority and canonical path via x-forwarded-* headers', async () => {
    const { publicJwk, privateKey, keyId } = makeBotAuthKeypair();
    const fetchImpl = createDirectoryFetchMock([publicJwk]);

    // Internal Vercel serverless URL is /api/mcp/code on internal host,
    // while client signed public host via x-forwarded-host and canonical path /mcp/code.
    const req = buildSignedBotAuthRequest({
      requestUrl: 'http://internal-edge.local/api/mcp/code',
      bodyString: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' }),
      signedAuthority: 'public-edge.example',
      signedPath: '/mcp/code',
      signatureAgent: agentDirUrl,
      privateKey,
      keyId,
      created: FIXED_NOW - 5,
      expires: FIXED_NOW + 60,
      nonce: 'nonce-proxy-1',
      extraHeaders: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'public-edge.example',
      },
    });

    const res = await handleMcpRequest(req, 'code', {
      botAuthMode: 'required',
      oauthMode: 'off',
      x402Mode: 'off',
      replayStore: new MemoryReplayStore(),
      lookupDns: publicDns,
      fetchImpl,
      nowSeconds: FIXED_NOW,
    });

    expect(res.status).toBe(200);
  });
});

describe('Fase 4B: OAuth 2.1 + DPoP (RFC 9449)', () => {
  async function setupOAuthFixtures() {
    const authServerKeys = await generateKeyPair('ES256', { extractable: true });
    const authPrivateJwk = {
      ...(await exportJWK(authServerKeys.privateKey)),
      kid: 'oauth-as-1',
      alg: 'ES256',
    };
    const authPublicJwk = {
      ...(await exportJWK(authServerKeys.publicKey)),
      kid: 'oauth-as-1',
      alg: 'ES256',
    };

    const clientKeys = await generateKeyPair('ES256', { extractable: true });
    const clientPublicJwk = await exportJWK(clientKeys.publicKey);
    const clientJkt = await calculateJwkThumbprint(clientPublicJwk, 'sha256');

    const altClientKeys = await generateKeyPair('ES256', { extractable: true });
    const altClientPublicJwk = await exportJWK(altClientKeys.publicKey);

    const env = {
      OAW_OAUTH_CLIENT_CREDENTIALS_SECRET: 'super-secret-client-cred',
      OAW_OAUTH_SIGNING_PRIVATE_JWK: JSON.stringify(authPrivateJwk),
      OAW_OAUTH_JWKS_JSON: JSON.stringify({ keys: [authPublicJwk] }),
      OAW_OAUTH_ISSUER: PUBLIC_ORIGIN,
      OAW_OAUTH_ALLOWED_SCOPES:
        'tools:discover tools:read tools:exec:pure tools:exec:heavy a2a:task:create a2a:task:read',
    };

    return {
      authPublicJwk,
      clientPrivateKey: clientKeys.privateKey,
      clientPublicJwk,
      clientJkt,
      altClientPrivateKey: altClientKeys.privateKey,
      altClientPublicJwk,
      env,
    };
  }

  async function mintToken(
    fixtures: Awaited<ReturnType<typeof setupOAuthFixtures>>,
    replayStore: MemoryReplayStore,
    scope: string,
    jti = `token-dpop-${crypto.randomUUID()}`,
  ): Promise<string> {
    const dpop = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/oauth/token`,
      jti,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });

    const req = new Request(`${PUBLIC_ORIGIN}/oauth/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        DPoP: dpop,
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: 'agent-client-1',
        client_secret: fixtures.env.OAW_OAUTH_CLIENT_CREDENTIALS_SECRET,
        scope,
      }),
    });

    const res = await handleOAuthTokenRequest(req, {
      env: fixtures.env,
      replayStore,
      nowSeconds: FIXED_NOW,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { access_token: string };
    return json.access_token;
  }

  it('POST /oauth/token issues cnf.jkt-bound DPoP JWT and rejects bad secret, disallowed scope, and replayed jti', async () => {
    const fixtures = await setupOAuthFixtures();
    const replayStore = new MemoryReplayStore();

    // Valid token issuance
    const dpop = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/oauth/token`,
      jti: 'jti-token-1',
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const tokenRes = await handleOAuthTokenRequest(
      new Request(`${PUBLIC_ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          DPoP: dpop,
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: 'agent-client-1',
          client_secret: fixtures.env.OAW_OAUTH_CLIENT_CREDENTIALS_SECRET,
          scope: 'tools:discover tools:exec:pure',
        }),
      }),
      { env: fixtures.env, replayStore, nowSeconds: FIXED_NOW },
    );

    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get('Cache-Control')).toBe('no-store');
    const tokenBody = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
      scope: string;
    };
    expect(tokenBody.token_type).toBe('DPoP');
    expect(tokenBody.expires_in).toBeLessThanOrEqual(300);
    expect(tokenBody.scope).toBe('tools:discover tools:exec:pure');

    const decoded = decodeJwt(tokenBody.access_token) as { cnf?: { jkt?: string } };
    expect(decoded.cnf?.jkt).toBe(fixtures.clientJkt);

    // Replayed jti -> 401
    const replayRes = await handleOAuthTokenRequest(
      new Request(`${PUBLIC_ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          DPoP: dpop,
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: 'agent-client-1',
          client_secret: fixtures.env.OAW_OAUTH_CLIENT_CREDENTIALS_SECRET,
        }),
      }),
      { env: fixtures.env, replayStore, nowSeconds: FIXED_NOW },
    );
    expect(replayRes.status).toBe(401);

    // Bad client secret -> 401
    const badSecretRes = await handleOAuthTokenRequest(
      new Request(`${PUBLIC_ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          DPoP: await createDpopProof({
            method: 'POST',
            htu: `${PUBLIC_ORIGIN}/oauth/token`,
            jti: 'jti-bad-secret',
            clientPrivateKey: fixtures.clientPrivateKey,
            clientPublicJwk: fixtures.clientPublicJwk,
          }),
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: 'agent-client-1',
          client_secret: 'wrong-secret',
        }),
      }),
      { env: fixtures.env, replayStore, nowSeconds: FIXED_NOW },
    );
    expect(badSecretRes.status).toBe(401);

    // Disallowed scope -> 400 invalid_scope
    const badScopeRes = await handleOAuthTokenRequest(
      new Request(`${PUBLIC_ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          DPoP: await createDpopProof({
            method: 'POST',
            htu: `${PUBLIC_ORIGIN}/oauth/token`,
            jti: 'jti-bad-scope',
            clientPrivateKey: fixtures.clientPrivateKey,
            clientPublicJwk: fixtures.clientPublicJwk,
          }),
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: 'agent-client-1',
          client_secret: fixtures.env.OAW_OAUTH_CLIENT_CREDENTIALS_SECRET,
          scope: 'tools:exec:pure admin:superuser',
        }),
      }),
      {
        env: { ...fixtures.env, OAW_OAUTH_ALLOWED_SCOPES: 'tools:discover tools:exec:pure' },
        replayStore,
        nowSeconds: FIXED_NOW,
      },
    );
    expect(badScopeRes.status).toBe(400);
    expect(((await badScopeRes.json()) as { error: string }).error).toBe('invalid_scope');
  });

  it('authenticates POST /mcp, /a2a, and /api/tools/... with valid Authorization: DPoP + DPoP proof', async () => {
    const fixtures = await setupOAuthFixtures();
    const replayStore = new MemoryReplayStore();
    const accessToken = await mintToken(
      fixtures,
      replayStore,
      'tools:discover tools:exec:pure a2a:task:create',
    );

    const deps: OawGatewayDeps = {
      botAuthMode: 'off',
      oauthMode: 'required',
      x402Mode: 'off',
      replayStore,
      jwks: { keys: [fixtures.authPublicJwk] },
      oauthIssuer: PUBLIC_ORIGIN,
      nowSeconds: FIXED_NOW,
    };

    // 1. POST /mcp
    const mcpProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/mcp`,
      jti: 'res-mcp-1',
      accessToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const mcpRes = await handleMcpRequest(
      new Request(`${PUBLIC_ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DPoP ${accessToken}`,
          DPoP: mcpProof,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      undefined,
      deps,
    );
    expect(mcpRes.status).toBe(200);

    // 2. POST /a2a
    const a2aProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/a2a`,
      jti: 'res-a2a-1',
      accessToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const a2aRes = await handleA2aRequest(
      new Request(`${PUBLIC_ORIGIN}/a2a`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DPoP ${accessToken}`,
          DPoP: a2aProof,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tasks/send',
          params: {
            metadata: { toolId: 'code/json-formatter' },
            message: { role: 'user', parts: [{ type: 'text', text: '{"a":1}' }] },
          },
        }),
      }),
      { ...deps, taskStore: replayStore },
    );
    expect(a2aRes.status).toBe(200);

    // 3. POST /api/tools/code/json-formatter
    const restProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/api/tools/code/json-formatter`,
      jti: 'res-rest-1',
      accessToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const restRes = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/code/json-formatter`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DPoP ${accessToken}`,
          DPoP: restProof,
        },
        body: JSON.stringify({ text: '{"a":1}' }),
      }),
      deps,
    );
    expect(restRes.status).toBe(200);
  });

  it('rejects invalid DPoP proofs (htm, htu, ath, key thumbprint mismatch, replayed jti) with 401 WWW-Authenticate: DPoP', async () => {
    const fixtures = await setupOAuthFixtures();
    const replayStore = new MemoryReplayStore();
    const accessToken = await mintToken(fixtures, replayStore, 'tools:exec:pure');

    const deps: OawGatewayDeps = {
      botAuthMode: 'off',
      oauthMode: 'required',
      x402Mode: 'off',
      replayStore,
      jwks: { keys: [fixtures.authPublicJwk] },
      oauthIssuer: PUBLIC_ORIGIN,
      nowSeconds: FIXED_NOW,
    };

    const callRest = (proof: string) =>
      handleRestToolRequest(
        new Request(`${PUBLIC_ORIGIN}/api/tools/code/json-formatter`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `DPoP ${accessToken}`,
            DPoP: proof,
          },
          body: JSON.stringify({ text: '{"a":1}' }),
        }),
        deps,
      );

    // Wrong htm
    const wrongHtm = await callRest(
      await createDpopProof({
        method: 'GET',
        htu: `${PUBLIC_ORIGIN}/api/tools/code/json-formatter`,
        jti: 'bad-htm',
        accessToken,
        clientPrivateKey: fixtures.clientPrivateKey,
        clientPublicJwk: fixtures.clientPublicJwk,
      }),
    );
    expect(wrongHtm.status).toBe(401);
    expect(wrongHtm.headers.get('WWW-Authenticate')).toMatch(/^DPoP /);

    // Wrong htu
    const wrongHtu = await callRest(
      await createDpopProof({
        method: 'POST',
        htu: `${PUBLIC_ORIGIN}/mcp`,
        jti: 'bad-htu',
        accessToken,
        clientPrivateKey: fixtures.clientPrivateKey,
        clientPublicJwk: fixtures.clientPublicJwk,
      }),
    );
    expect(wrongHtu.status).toBe(401);
    expect(wrongHtu.headers.get('WWW-Authenticate')).toMatch(/^DPoP /);

    // Wrong ath
    const wrongAth = await callRest(
      await createDpopProof({
        method: 'POST',
        htu: `${PUBLIC_ORIGIN}/api/tools/code/json-formatter`,
        jti: 'bad-ath',
        accessToken: 'different-access-token',
        clientPrivateKey: fixtures.clientPrivateKey,
        clientPublicJwk: fixtures.clientPublicJwk,
      }),
    );
    expect(wrongAth.status).toBe(401);
    expect(wrongAth.headers.get('WWW-Authenticate')).toMatch(/^DPoP /);

    // Key thumbprint mismatch
    const wrongKey = await callRest(
      await createDpopProof({
        method: 'POST',
        htu: `${PUBLIC_ORIGIN}/api/tools/code/json-formatter`,
        jti: 'bad-jkt',
        accessToken,
        clientPrivateKey: fixtures.altClientPrivateKey,
        clientPublicJwk: fixtures.altClientPublicJwk,
      }),
    );
    expect(wrongKey.status).toBe(401);
    expect(wrongKey.headers.get('WWW-Authenticate')).toMatch(/^DPoP /);

    // Replayed jti on resource endpoint
    const freshProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/api/tools/code/json-formatter`,
      jti: 'replay-res-jti',
      accessToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const okRes = await callRest(freshProof);
    expect(okRes.status).toBe(200);

    const replayRes = await callRest(freshProof);
    expect(replayRes.status).toBe(401);
    expect(replayRes.headers.get('WWW-Authenticate')).toMatch(/^DPoP /);
  });

  it('rejects tools:exec:pure token calling Tier B tool requiring tools:exec:heavy with 403 insufficient_scope', async () => {
    const fixtures = await setupOAuthFixtures();
    const replayStore = new MemoryReplayStore();
    const pureOnlyToken = await mintToken(fixtures, replayStore, 'tools:exec:pure');

    const deps: OawGatewayDeps = {
      botAuthMode: 'off',
      oauthMode: 'required',
      x402Mode: 'off',
      replayStore,
      jwks: { keys: [fixtures.authPublicJwk] },
      oauthIssuer: PUBLIC_ORIGIN,
      nowSeconds: FIXED_NOW,
    };

    const restProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/api/tools/security/password-strength-checker`,
      jti: 'scope-err-rest',
      accessToken: pureOnlyToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const restRes = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/security/password-strength-checker`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DPoP ${pureOnlyToken}`,
          DPoP: restProof,
        },
        body: JSON.stringify({ text: 'correct-horse-battery-staple-99!' }),
      }),
      deps,
    );
    expect(restRes.status).toBe(403);
    const restBody = (await restRes.json()) as { error: string };
    expect(restBody.error).toBe('insufficient_scope');
    expect(restRes.headers.get('WWW-Authenticate')).toContain('insufficient_scope');

    // Also enforced on MCP tools/call
    const mcpProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/mcp`,
      jti: 'scope-err-mcp',
      accessToken: pureOnlyToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const mcpRes = await handleMcpRequest(
      new Request(`${PUBLIC_ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DPoP ${pureOnlyToken}`,
          DPoP: mcpProof,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 50,
          method: 'tools/call',
          params: {
            name: 'call_tool',
            arguments: {
              toolId: 'security/password-strength-checker',
              input: { text: 'correct-horse-battery-staple-99!' },
            },
          },
        }),
      }),
      undefined,
      deps,
    );
    expect(mcpRes.status).toBe(403);
    const mcpBody = (await mcpRes.json()) as { error: string };
    expect(mcpBody.error).toBe('insufficient_scope');

    // Cross-category call_tool on /mcp/code must not execute Tier B with tools:exec:pure
    const crossCategoryMcpProof = await createDpopProof({
      method: 'POST',
      htu: `${PUBLIC_ORIGIN}/mcp/code`,
      jti: 'scope-err-mcp-code-call-tool',
      accessToken: pureOnlyToken,
      clientPrivateKey: fixtures.clientPrivateKey,
      clientPublicJwk: fixtures.clientPublicJwk,
    });
    const crossCategoryMcpRes = await handleMcpRequest(
      new Request(`${PUBLIC_ORIGIN}/mcp/code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DPoP ${pureOnlyToken}`,
          DPoP: crossCategoryMcpProof,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 51,
          method: 'tools/call',
          params: {
            name: 'call_tool',
            arguments: {
              toolId: 'security/password-strength-checker',
              input: { text: 'correct-horse-battery-staple-99!' },
            },
          },
        }),
      }),
      'code',
      deps,
    );
    const crossBody = (await crossCategoryMcpRes.json()) as {
      error?: unknown;
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    const executedSuccessfully =
      crossCategoryMcpRes.status === 200 && !crossBody.error && crossBody.result?.isError !== true;
    expect(executedSuccessfully).toBe(false);
    if (crossCategoryMcpRes.status !== 200) {
      expect(crossCategoryMcpRes.status).toBe(403);
      expect((crossBody as { error: string }).error).toBe('insufficient_scope');
    }
  });
});

describe('Fase 4C: x402 v2 Payable Contracts', () => {
  it('returns 503 x402_not_configured when x402Mode is tier-b without x402PayTo', async () => {
    const res = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/security/password-strength-checker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'correct-horse-battery-staple-99!' }),
      }),
      {
        botAuthMode: 'off',
        oauthMode: 'off',
        x402Mode: 'tier-b',
        env: {},
      },
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('x402_not_configured');
  });

  it('requires PAYMENT-SIGNATURE (402 + PAYMENT-REQUIRED v2) for Tier B while Tier A passes free', async () => {
    const deps: OawGatewayDeps = {
      botAuthMode: 'off',
      oauthMode: 'off',
      x402Mode: 'tier-b',
      x402PayTo: PAY_TO_ADDRESS,
      x402FacilitatorUrl: FACILITATOR_URL,
    };

    // Tier A passes without payment
    const tierARes = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/code/json-formatter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '{"free":true}' }),
      }),
      deps,
    );
    expect(tierARes.status).toBe(200);

    // Tier B without PAYMENT-SIGNATURE -> 402 with PAYMENT-REQUIRED base64 JSON
    const tierBRes = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/security/password-strength-checker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'correct-horse-battery-staple-99!' }),
      }),
      deps,
    );
    expect(tierBRes.status).toBe(402);

    const paymentRequiredHeader = tierBRes.headers.get('PAYMENT-REQUIRED');
    expect(paymentRequiredHeader).toBeTruthy();
    const decodedHeader = JSON.parse(
      Buffer.from(paymentRequiredHeader!, 'base64').toString('utf8'),
    ) as {
      x402Version: number;
      resource: { url: string; description: string; mimeType: string };
      accepts: Array<{ amount: string; payTo: string; scheme: string }>;
    };
    expect(decodedHeader.x402Version).toBe(2);
    expect(decodedHeader.resource.url).toBe(
      `${PUBLIC_ORIGIN}/api/tools/security/password-strength-checker`,
    );
    expect(decodedHeader.accepts[0]?.amount).toBe('1000');
    expect(decodedHeader.accepts[0]?.payTo).toBe(PAY_TO_ADDRESS);
  });

  it('verifies and settles valid PAYMENT-SIGNATURE with mock facilitator and attaches PAYMENT-RESPONSE', async () => {
    const calls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/verify')) {
        return new Response(JSON.stringify({ isValid: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/settle')) {
        return new Response(JSON.stringify({ success: true, transaction: '0xsettled123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const paymentSig = Buffer.from(
      JSON.stringify({ x402Version: 2, payload: { signature: '0xmock-sig' } }),
      'utf8',
    ).toString('base64');

    const res = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/security/password-strength-checker`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'PAYMENT-SIGNATURE': paymentSig,
        },
        body: JSON.stringify({ text: 'correct-horse-battery-staple-99!' }),
      }),
      {
        botAuthMode: 'off',
        oauthMode: 'off',
        x402Mode: 'tier-b',
        x402PayTo: PAY_TO_ADDRESS,
        x402FacilitatorUrl: FACILITATOR_URL,
        fetchImpl: mockFetch,
      },
    );

    expect(res.status).toBe(200);
    expect(calls).toEqual([`${FACILITATOR_URL}/verify`, `${FACILITATOR_URL}/settle`]);
    const paymentResponse = res.headers.get('PAYMENT-RESPONSE');
    expect(paymentResponse).toBeTruthy();
    const receipt = JSON.parse(Buffer.from(paymentResponse!, 'base64').toString('utf8')) as {
      success: boolean;
      transaction: string;
    };
    expect(receipt.success).toBe(true);
    expect(receipt.transaction).toBe('0xsettled123');
  });

  it('never calls /settle when tool execution fails with ToolError after /verify succeeds', async () => {
    const calls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/verify')) {
        return new Response(JSON.stringify({ isValid: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/settle')) {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const paymentSig = Buffer.from(
      JSON.stringify({ x402Version: 2, payload: { signature: '0xmock-sig' } }),
      'utf8',
    ).toString('base64');

    const corruptPdfBase64 = Buffer.from('not-a-valid-pdf', 'utf8').toString('base64');
    const deps: OawGatewayDeps = {
      botAuthMode: 'off',
      oauthMode: 'off',
      x402Mode: 'tier-b',
      x402PayTo: PAY_TO_ADDRESS,
      x402FacilitatorUrl: FACILITATOR_URL,
      fetchImpl: mockFetch,
    };

    // REST failure -> 400 tool_error, /settle never called
    const restRes = await handleRestToolRequest(
      new Request(`${PUBLIC_ORIGIN}/api/tools/pdf/pdf-page-counter`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'PAYMENT-SIGNATURE': paymentSig,
        },
        body: JSON.stringify({
          file: { name: 'corrupt.pdf', mimeType: 'application/pdf', base64: corruptPdfBase64 },
        }),
      }),
      deps,
    );
    expect(restRes.status).toBe(400);
    expect(((await restRes.json()) as { error: string }).error).toBe('tool_error');
    expect(restRes.headers.get('PAYMENT-RESPONSE')).toBeNull();
    expect(calls).toEqual([`${FACILITATOR_URL}/verify`]);

    // MCP failure -> isError: true, /settle never called
    calls.length = 0;
    const mcpRes = await handleMcpRequest(
      new Request(`${PUBLIC_ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'PAYMENT-SIGNATURE': paymentSig,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'call_tool',
            arguments: {
              toolId: 'pdf/pdf-page-counter',
              input: {
                file: {
                  name: 'corrupt.pdf',
                  mimeType: 'application/pdf',
                  base64: corruptPdfBase64,
                },
              },
            },
          },
        }),
      }),
      undefined,
      deps,
    );
    expect(mcpRes.status).toBe(200);
    const mcpBody = (await mcpRes.json()) as { result: { isError?: boolean } };
    expect(mcpBody.result.isError).toBe(true);
    expect(mcpRes.headers.get('PAYMENT-RESPONSE')).toBeNull();
    expect(calls).toEqual([`${FACILITATOR_URL}/verify`]);
  });

  it('never executes a Tier B tool for free when call_tool is sent via /mcp/:category under x402 tier-b', async () => {
    const res = await handleMcpRequest(
      new Request(`${PUBLIC_ORIGIN}/mcp/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 100,
          method: 'tools/call',
          params: {
            name: 'call_tool',
            arguments: {
              toolId: 'security/password-strength-checker',
              input: { text: 'correct-horse-battery-staple-99!' },
            },
          },
        }),
      }),
      'code',
      {
        botAuthMode: 'off',
        oauthMode: 'off',
        x402Mode: 'tier-b',
        x402PayTo: PAY_TO_ADDRESS,
        x402FacilitatorUrl: FACILITATOR_URL,
      },
    );
    const body = (await res.json()) as {
      error?: unknown;
      result?: { isError?: boolean };
    };
    const executedForFree = res.status === 200 && !body.error && body.result?.isError !== true;
    expect(executedForFree).toBe(false);
    if (res.status !== 200) {
      expect(res.status).toBe(402);
      expect(res.headers.get('PAYMENT-REQUIRED')).toBeTruthy();
    }
  });
});
