import type { ExecutionTier } from './tiers';

export const OAUTH_SCOPES = [
  'tools:discover',
  'tools:read',
  'tools:exec:pure',
  'tools:exec:heavy',
  'a2a:task:create',
  'a2a:task:read',
] as const;

export type OAuthScope = (typeof OAUTH_SCOPES)[number];

const OAUTH_SCOPE_SET: ReadonlySet<string> = new Set(OAUTH_SCOPES);

export function isOAuthScope(value: string): value is OAuthScope {
  return OAUTH_SCOPE_SET.has(value);
}

export function parseScopes(raw: unknown): OAuthScope[] {
  const tokens: string[] = [];
  if (typeof raw === 'string') {
    for (const part of raw.trim().split(/\s+/)) {
      if (part) tokens.push(part);
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        for (const part of item.trim().split(/\s+/)) {
          if (part) tokens.push(part);
        }
      }
    }
  }

  const out: OAuthScope[] = [];
  const seen = new Set<OAuthScope>();
  for (const token of tokens) {
    if (isOAuthScope(token) && !seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

export function parseScopeTokens(raw: unknown): string[] {
  const tokens: string[] = [];
  if (typeof raw === 'string') {
    for (const part of raw.trim().split(/\s+/)) {
      if (part) tokens.push(part);
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        for (const part of item.trim().split(/\s+/)) {
          if (part) tokens.push(part);
        }
      }
    }
  }
  return [...new Set(tokens)];
}

export function requiredScopeForTool(tier: ExecutionTier): OAuthScope {
  if (tier === 'worker-wasm') return 'tools:exec:heavy';
  return 'tools:exec:pure';
}

export function hasRequiredScope(
  grantedScopes: readonly string[],
  requiredScope: OAuthScope,
): boolean {
  return grantedScopes.includes(requiredScope);
}
